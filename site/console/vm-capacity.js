// Advisory preflight for image-backed, unpinned Nova VMs. The scheduler owns allocation.
(()=>{
  'use strict';
  const base='/api/openstack/skyline/api/v1/profile';
  const round=n=>Math.floor(10*n)/10;
  const left=(q)=>{
    if(!q||![q.limit,q.in_use,q.reserved??0].every(Number.isFinite))return null;
    return q.limit<0?Infinity:Math.max(0,q.limit-q.in_use-(q.reserved??0));
  };
  const hostKey=s=>s?.service?.host;
  const fmt=(n,d=1)=>n===Infinity?'不限':n==null?'未知':String(round(n/d));
  async function get(url,token,version,signal){
    const headers=token?{'X-Auth-Token':token,'OpenStack-API-Version':version}:{};
    const r=await fetch(url,{headers,credentials:'same-origin',cache:'no-store',redirect:'error',signal});
    if(!r.ok)throw Error('HTTP '+r.status);return r.json();
  }
  function calculate({az,host,flavor,count},quota,services,hyp,candidates){
    const {vcpus,ram,disk}=flavor;
    const q={instances:left(quota?.instances),cpu:left(quota?.cores),ram:left(quota?.ram)};
    const check=[['实例数',q.instances,count],['vCPU',q.cpu,count*vcpus],['内存',q.ram,count*ram]].find(([,free,needed])=>free!==null&&free<needed);
    const quotaMax=Object.values(q).includes(null)?null:Math.min(q.instances,Math.floor(q.cpu/vcpus),Math.floor(q.ram/ram));
    let failure='';
    if(check) {
      const [type,available,need]=check,unit=type==='内存'?' MiB':type==='实例数'?' 台':' 核';
      failure='项目'+type+'配额不足，需要 '+need+unit+'，仅剩 '+available+unit+'。请减少数量、调整规格或申请配额。';
    }
    const result={q,quotaMax,failure,capacity:null,hosts:null,remaining:null};
    if(!Array.isArray(services)||!Array.isArray(hyp)||!Array.isArray(candidates?.allocation_requests))return result;
    const good=services.filter(s=>s.binary==='nova-compute'&&s.status==='enabled'&&s.state==='up'&&(!az||az===s.zone)&&!s.forced_down);
    const active=hyp.filter(h=>h.status==='enabled'&&h.state==='up'&&(!host||host===h.hypervisor_hostname)&&good.some(s=>s.host===hostKey(h)));
    const pools=new Map();
    for(const entry of candidates.allocation_requests){
      // A shared disk pool must not be added once per possible host.
      const ids=Object.keys(entry.allocations||{});
      if(ids.length!==1||!hyp.some(h=>h.id===ids[0]))return result;
      if(!active.some(h=>h.id===ids[0]))continue;
      const resources=candidates.provider_summaries?.[ids[0]]?.resources;
      const free=['VCPU','MEMORY_MB','DISK_GB'].map(k=>resources?.[k]?.capacity-resources?.[k]?.used);
      if(!free.every(Number.isFinite))return result;
      pools.set(ids[0],free.map(v=>Math.max(0,v)));
    }
    const sizes=[vcpus,ram,disk],slots=Array.from(pools.values()).map(free=>Math.min(...free.map((v,i)=>Math.floor(v/sizes[i]))));
    result.capacity=slots.reduce((a,n)=>a+n,0);
    result.hosts=pools.size;
    result.remaining=quotaMax==null?result.capacity:Math.min(quotaMax,result.capacity);
    result.free=Array.from(pools.values()).reduce((a,b)=>a.map((v,i)=>v+b[i]),[0,0,0]);
    if(!failure&&result.capacity<count){
      result.failure=active.length===0?'所选范围内没有在线且启用的计算节点。请切换可用域或检查计算服务。':
      '宿主机资源不足。所选规格每台需要 '+vcpus+' 核、'+ram+' MiB 内存和 '+disk+' GiB 系统盘，目前最多可容纳 '+result.capacity+' 台。请减少数量、调小规格或增加计算节点。';
    }
    return result;
  }
  function pick(values,volumes){
    const flavor=values?.flavor?.selectedRows?.[0], count=Number(values?.count||1);
    if(volumes || !flavor || !['image','instanceSnapshot'].includes(values.source?.value)||
       ![flavor.vcpus,flavor.ram,flavor.disk,count].every(v=>Number.isSafeInteger(v)&&v>0) ||
       Number(flavor['OS-FLV-EXT-DATA:ephemeral']||0)!==0 || Number(flavor.swap||0)!==0 ||
       Object.keys(flavor.extra_specs||{}).some(k=>![':architecture',':category'].includes(k)))return null;
    return {flavor,count,az:values.availableZone?.value||'',host:values.physicalNodeType?.value==='smart'?'':values.physicalNode?.selectedRows?.[0]?.hypervisor_hostname||''};
  }
  async function run(spec,provided){
    const signal=AbortSignal.timeout(7000);
    const p=provided||await get(base,null,null,signal);
    const key=p.keystone_token;
    if(!key||!/^\/api\/openstack\/[\w.-]+\/nova$/.test(p.endpoints?.nova)||!/^[a-f\d-]+$/i.test(p.project?.id||''))throw Error('Missing endpoint');
    const nova=path=>get(p.endpoints.nova+'/v2.1/'+path,key,'compute 2.79',signal);
    const tasks=[nova('os-quota-sets/'+p.project.id+'/detail')];
    if(p.roles.some(r=>r.name==='admin')&&/^\/api\/openstack\/[\w.-]+\/placement$/.test(p.endpoints.placement)){
      const {vcpus,ram,disk}=spec.flavor;
      tasks.push(nova('os-services?binary=nova-compute'),nova('os-hypervisors/detail'),get(p.endpoints.placement+
        '/allocation_candidates?resources=VCPU:'+vcpus+',MEMORY_MB:'+ram+',DISK_GB:'+disk,key,'placement 1.36',signal));
    }
    const [qs,sv,hyp,cand]=await Promise.all(tasks.map(t=>t.catch(()=>null)));
    if(!qs?.quota_set&&!cand)throw Error('Unavailable');
    return calculate(spec,qs?.quota_set,sv?.services,hyp?.hypervisors,cand);
  }
  async function before(values,volumes){
    const spec=pick(values,volumes);
    if(!spec)return '';
    try{return (await run(spec)).failure;}
    catch{return '';} // Stock Nova validation remains authoritative on timeout.
  }
  function createHint(React){
    const h=React.createElement;
    return class ResourceHint extends React.Component {
      constructor(props){super(props);this.state={};}
      componentDidMount(){this.update();}
      componentDidUpdate(prev){if(prev.query!==this.props.query)this.update();}
      componentWillUnmount(){this.ended=true;clearTimeout(this.timer);}
      update(){
        const {query,spec}=this.props;
        clearTimeout(this.timer); if(!spec)return;
        this.setState({query,result:null});
        this.timer=setTimeout(async()=>{
          let result; try{result=await run(spec);}catch{result={};}
          if(!this.ended&&query===this.props.query)this.setState({query,result});
        },350);
      }
      render(){
        const {query,spec,project}=this.props,{result}=this.state;
        let label='当前项目 · '+(project||'—'),tip='调度时以 Nova 最新资源为准。';
        if(spec){
          if(!result||query!==this.state.query)label+='　核对余量…';
          else if(result.failure){label+='　'+(result.failure.includes('配额')?'项目配额不足':'宿主机资源不足');tip=result.failure;}
          else if(result.remaining!=null&&result.quotaMax!=null){
            label+='　按此规格预计还可建 '+fmt(result.remaining)+' 台';
            tip='当前项目配额支持 '+fmt(result.quotaMax)+' 台，匹配 '+result.hosts+' 台宿主机，计算资源可容纳 '+result.capacity+' 台。以最终调度为准。';
          }else label+=result.quotaMax!=null?'　配额上限 '+fmt(result.quotaMax)+' 台 · 待调度':'　以 Nova 调度为准';
        }
        return h('span',{title:tip,className:'vm-quota-note'+(spec&&result?.failure?' warn':''),role:'status'},label);
      }
    };
  }
  let Hint;
  function hint(React,values,volumes,project){
    const spec=pick(values,volumes);
    if(!Hint)Hint=createHint(React);
    return React.createElement(Hint,{project,spec,query:spec&&JSON.stringify([spec.flavor.id,spec.flavor.vcpus,spec.flavor.ram,spec.flavor.disk,spec.host,spec.az,spec.count,project])});
  }
  async function overview(p){
    const endpoint=p.endpoints?.nova;
    if(!/^\/api\/openstack\/[\w.-]+\/nova$/.test(endpoint||''))return null;
    const list=await get(endpoint+'/v2.1/flavors/detail',p.keystone_token,'compute 2.79',AbortSignal.timeout(6000));
    const spec=list.flavors.filter(f=>!f['OS-FLV-DISABLED:disabled']).sort((a,b)=>a.vcpus-b.vcpus||a.ram-b.ram||a.disk-b.disk)
      .map(f=>pick({source:{value:'image'},flavor:{selectedRows:[f]}},false)).find(Boolean);
    if(!spec)return null;
    return {...await run(spec,p),flavor:spec.flavor.name,project:p.project.name};
  }
  window.siteVmCapacity={run,calculate,fmt,before,hint,overview};
})();
