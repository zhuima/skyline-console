// Only use endpoints in the authenticated session. Never follow pagination
// URLs provided by services with a Keystone token attached.
function baremetalAPI(){
  const profilePath='/api/openstack/skyline/api/v1/profile';
  const base={nova:'/v2.1',glance:'/v2',neutron:'/v2.0',placement:'',ironic:'/v1'};
  const uuid=v=>/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v||'');
  const role=(p,name)=>p?.roles?.some(r=>r.name===name);
  const admin=p=>role(p,'admin');
  const writable=p=>['admin','manager','member'].some(r=>role(p,r));
  const spec=f=>f?.extra_specs||{};
  function resource(f){
    const rules=spec(f);
    const units=Object.keys(rules).filter(k=>/^resources:CUSTOM_[A-Z0-9_]+$/.test(k)&&Number(rules[k])===1);
    if(units.length!==1||!['VCPU','MEMORY_MB','DISK_GB'].every(k=>String(rules['resources:'+k])==='0'))return '';
    return units[0].slice(10);
  }
  const labName=name=>/^bms[._-]lab(?:[._-]|$)/i.test(name||'');
  const physicalName=name=>/^bms[._-]physical(?:[._-]|$)/i.test(name||'');
  const flavorName=f=>typeof f==='string'?f:f?.original_name||f?.name||'';
  // Nova may omit extra_specs from a server's embedded flavor for non-admins.
  function flavorScope(f){
    const type=resource(f);
    return (type?type==='CUSTOM_BMS_LAB':labName(flavorName(f)))?'lab':'physical';
  }
  const serverScope=s=>flavorScope(s.flavor_info||s.flavor);
  function isServer(s){
    const f=s.flavor_info||s.flavor;
    return spec(f)[':architecture']==='bare_metal'||!!resource(f)||
      /^bms[._-]/i.test(flavorName(f));
  }
  const enabled=f=>!f['OS-FLV-DISABLED:disabled']&&!!resource(f)&&
    (flavorScope(f)==='lab'?!physicalName(flavorName(f)):!labName(flavorName(f)));
  const image=i=>i.status==='active'&&String(i.bms_image).toLowerCase()==='true';
  // Older unscoped BMS images are allowed in the virtual lab only. Reject
  // malformed or unknown scope values in both environments.
  function imageAllowed(i,scope){
    if(!i||!image(i))return false;
    if(scope==='physical')return i.bms_scope==='physical';
    return scope==='lab'&&(i.bms_scope==='lab'||!Object.hasOwn(i,'bms_scope'));
  }
  function networkScope(n){
    const lab=n.tags?.includes('bms-lab')||labName(n.name);
    const physical=n.tags?.includes('bms-physical')||physicalName(n.name);
    if(lab&&physical)return null;
    if(lab)return 'lab';
    return physical||n.tags?.includes('bms')||/^bms[.-]/i.test(n.name)?'physical':null;
  }
  const network=n=>n.admin_state_up!==false&&n.status==='ACTIVE'&&!n['router:external']&&
    !!networkScope(n)&&!!n.subnets?.length;
  const keyAllowed=(k,scope)=>scope==='lab'?!physicalName(k.name):!labName(k.name);
  function scopedOptions(all,scope){
    if(!['physical','lab'].includes(scope))reject('请选择物理整机或虚拟实验。');
    return {...all,scope,
      flavors:all.flavors.filter(f=>enabled(f)&&flavorScope(f)===scope),
      images:all.images.filter(i=>imageAllowed(i,scope)),
      networks:all.networks.filter(n=>network(n)&&networkScope(n)===scope),
      keys:all.keys.filter(k=>keyAllowed(k,scope))};
  }
  // Nova 2.84 exposes a curated event detail to authorized users. Never store
  // raw faults, tracebacks, vendor messages, user IDs or host data in UI state.
  function failureHint(text){
    if(typeof text!=='string')return '';
    if(/redfish/i.test(text)){
      const stage=/prepare to deploy/i.test(text)?'部署准备阶段，':'';
      if(/object has no attribute ['"]get['"]/i.test(text))
        return stage+'Redfish 客户端无法解析带外控制器的错误响应。请核对 BMC 状态和 Ironic 日志。';
      return stage+'Redfish 带外操作失败。请检查 BMC 连通性、证书与权限。';
    }
    if(/no valid host|no allocation candidates|NoValidHost/i.test(text))
      return '没有匹配的计算节点。请核对整机规格、可用库存和调度条件。';
    if(/quota exceeded|exceed.*quota|overquota/i.test(text))
      return '项目配额不足，请核对实例、CPU 和内存配额。';
    if(/portbindingfailed|failed to bind.*port|binding failed/i.test(text))
      return '网络端口绑定失败。请核对 Neutron 端口、物理网络与网卡映射。';
    if(/checksum|hash mismatch/i.test(text))return '镜像校验异常，请核对镜像来源和校验值。';
    if(/failed to prepare to deploy/i.test(text))return '部署准备失败，请核对 Ironic 节点状态和引导配置。';
    if(/timed? out|timeout/i.test(text))return '操作超时，请先确认设备当前状态，再决定是否重试。';
    return '';
  }
  const actionId=id=>typeof id==='string'&&id.startsWith('req-')&&uuid(id.slice(4));
  const failed=value=>/^(error|failed|failure)$/i.test(value||'');
  function eventInfo(row,detail){
    if(!detail||row.instance_uuid!==detail.instance_uuid||row.request_id!==detail.request_id||
       row.action!==detail.action)reject('操作记录与实例不匹配。');
    const steps=(Array.isArray(detail.events)?detail.events:[]).filter(e=>e&&/^[a-z0-9_]{1,100}$/i.test(e.event||''))
      .map(e=>({name:e.event,start:e.start_time,end:e.finish_time,
        result:failed(e.result)?'failed':!e.finish_time?'pending':/^success$/i.test(e.result)?'ok':'unknown',
        reason:failed(e.result)?failureHint(e.details):''}))
      .sort((a,b)=>String(a.start).localeCompare(String(b.start)));
    const failure=steps.find(e=>e.result==='failed'&&e.reason)||steps.find(e=>e.result==='failed');
    const complete=steps.some(e=>/^compute_/.test(e.name))&&steps.every(e=>e.result==='ok');
    const state=failure||row.failed||failed(detail.message)?'failed':complete?'ok':
      steps.some(e=>e.result==='pending')?'pending':'unknown';
    const end=steps.map(e=>e.end).filter(Boolean).sort().at(-1);
    return {state,steps,end:['ok','failed'].includes(state)?end:null,
      reason:failure?.reason||failureHint(detail.message)||row.reason||''};
  }
  function clean(raw){
    if(typeof raw!=='string'||/password|passwd|secret|token|authorization|bearer|cookie|api[_-]?key|keypair.*[A-Za-z0-9+/]{40}|private.key|traceback|https?:\/\/\S+@/i.test(raw))return '';
    return raw.replace(/[\x00-\x1f]+/g,' ').slice(0,320);
  }
  function message(err){
    if(err.user)return err.message;
    return ({401:'登录状态已过期，请重新登录。',403:'当前项目无权执行此操作。',
      404:'资源不存在，请刷新后重试。',409:'资源状态已改变或已有操作，请刷新核对。',
      413:'请求超过项目配额或数据大小限制。',503:'服务暂时不可用，请检查控制节点。'})[err.status]||
      (err.status?'请求失败，HTTP '+err.status:'连接中断或超时，请核对服务状态。');
  }
  function reject(text){throw Object.assign(new Error(text),{user:true});}
  async function send(url,opts){
    const r=await fetch(url,{credentials:'same-origin',cache:'no-store',redirect:'error',...opts});
    const id=r.headers.get('x-openstack-request-id')||r.headers.get('x-compute-request-id');
    const data=r.status===204?null:await r.json().catch(()=>null);
    if(!r.ok){
      const err=Object.assign(new Error('HTTP '+r.status),{status:r.status});
      const detail=clean(Object.values(data||{}).find(v=>v?.message)?.message);
      if(r.status===400&&/No such resource class/i.test(data?.errors?.[0]?.detail||''))
        reject('Placement 尚未登记当前整机资源类，请检查 Nova 资源上报。');
      err.message=[message(err),r.status<500&&detail,id].filter(Boolean).join(' · ');
      err.user=true;throw err;
    }
    return {data,id};
  }
  async function profile(signal){
    const p=(await send(profilePath,{signal})).data;
    if(!p?.keystone_token||!p.project?.id)throw {status:401};
    return p;
  }
  function connect(p,signal){
    async function request(name,path,method='GET',body,version='2.79'){
      const root=p.endpoints?.[name];
      const match=/^\/api\/openstack\/([a-z0-9_.-]+)\/([a-z]+)$/i.exec(root);
      if(!match||match[2]!==name||['.','..'].includes(match[1])||
            !Object.hasOwn(base,name))reject('当前区域缺少有效的 '+name+' 接口。');
      const headers={'X-Auth-Token':p.keystone_token};
      if(name==='nova')headers['OpenStack-API-Version']='compute '+version;
      if(name==='placement')headers['OpenStack-API-Version']='placement 1.36';
      if(name==='ironic')headers['X-OpenStack-Ironic-API-Version']='1.81';
      if(body!==undefined)headers['Content-Type']='application/json';
      return send(root+base[name]+path,{headers,method,signal,body:body===undefined?undefined:JSON.stringify(body)});
    }
    async function pageList(name,path,key){
      const result=[],seen=new Set();
      let marker='';
      for(let page=0;page<100;page++){
        const query=marker?(path.includes('?')?'&':'?')+'marker='+encodeURIComponent(marker):'';
        const {data}=await request(name,path+query);
        const rows=data?.[key];
        if(!Array.isArray(rows))reject('无法读取 '+key+' 列表。');
        result.push(...rows);
        const more=data.next||data[key+'_links']?.some(link=>link.rel==='next');
        if(!more)return result;
        marker=rows.at(-1)?.id||rows.at(-1)?.keypair?.name;
        if(!marker||seen.has(marker))break;
        seen.add(marker);
      }
      reject('分页结果不完整，请刷新。');
    }
    async function servers(all){
      const path='/servers/detail?limit=200'+(admin(p)&&all?'&all_tenants=1':'');
      return (await pageList('nova',path,'servers')).filter(s=>isServer(s)&&
        (admin(p)&&all||s.tenant_id===p.project.id));
    }
    async function flavors(){
      const rows=await pageList('nova','/flavors/detail?limit=200','flavors');
      return rows.filter(enabled);
    }
    async function options(){
      const [f,i,n,k]=await Promise.all([
        flavors(),pageList('glance','/images?status=active&limit=200','images'),
        pageList('neutron','/networks?limit=200','networks'),
        pageList('nova','/os-keypairs?limit=200','keypairs')
      ]);
      return {flavors:f,images:i.filter(image),networks:n.filter(network),
        keys:k.map(entry=>entry.keypair).filter(key=>key?.name&&(!key.type||key.type==='ssh'))};
    }
    async function capacity(flavor){
      if(!admin(p)||!enabled(flavor))return null;
      const traits=Object.entries(spec(flavor)).filter(([k,v])=>/^trait:[A-Z0-9_]+$/.test(k)&&['required','forbidden'].includes(v))
        .map(([k,v])=>(v==='forbidden'?'!':'')+k.slice(6));
      const key=resource(flavor);
      const {data}=await request('placement','/allocation_candidates?resources='+key+':1'+
        (traits.length?'&required='+traits.join(','):''));
      if(!Array.isArray(data?.allocation_requests))return null;
      const ids=new Set();
      for(const row of data.allocation_requests){
        const id=Object.keys(row.allocations||{}).find(k=>row.allocations[k]?.resources?.[key]===1);
        if(!id)return null;
        ids.add(id);
      }
      return ids.size;
    }
    async function detail(id){
      if(!uuid(id))reject('实例 ID 无效。');
      const {data}=await request('nova','/servers/'+id);
      const s=data?.server;
      if(!s||s.id!==id||!isServer(s)||(!admin(p)&&s.tenant_id!==p.project.id))reject('无法确认整机实例归属。');
      return s;
    }
    async function history(id){
      if(!uuid(id))return [];
      // Only the most recent 20 actions fit the drawer. Do not fetch older pages.
      const {data}=await request('nova','/servers/'+id+'/os-instance-actions?limit=20');
      if(!Array.isArray(data?.instanceActions))reject('未获取到 Nova 操作记录。');
      return data.instanceActions.filter(x=>x?.instance_uuid===id&&actionId(x.request_id)&&
        /^[a-z0-9_ -]{1,80}$/i.test(x.action||'')).slice(0,20)
        .map(x=>({instance_uuid:id,request_id:x.request_id,action:x.action,start_time:x.start_time,
          updated_at:x.updated_at,failed:failed(x.message),reason:failureHint(x.message)}))
        .sort((a,b)=>String(b.start_time).localeCompare(String(a.start_time)));
    }
    async function actionDetail(row){
      if(!uuid(row?.instance_uuid)||!actionId(row.request_id))reject('操作记录标识无效。');
      const path='/servers/'+row.instance_uuid+'/os-instance-actions/'+row.request_id;
      let response;
      try{response=await request('nova',path,'GET',undefined,'2.84');}
      catch(e){
        if(e.status!==406)throw e;
        response=await request('nova',path);
      }
      return eventInfo(row,response.data?.instanceAction);
    }
    async function node(s){
      if(!admin(p)||!uuid(s.id))return null;
      const fields='name,uuid,instance_uuid,power_state,provision_state,target_provision_state,last_error,maintenance,resource_class,automated_clean,deploy_step';
      const {data}=await request('ironic','/nodes?instance_uuid='+s.id+'&fields='+fields);
      const rows=data?.nodes;
      return rows?.length===1&&rows[0].instance_uuid===s.id&&uuid(rows[0].uuid)?rows[0]:null;
    }
    async function originalImage(s){
      const id=s.image?.id;
      if(!uuid(id))return null;
      const {data}=await request('glance','/images/'+id);
      if(!data||data.id!==id)return null;
      return {id,name:data.name,allowed:imageAllowed(data,serverScope(s))};
    }
    async function create(form,previous){
      if(!writable(p))throw {status:403};
      payload(form,previous);
      const old=previous.flavors.find(f=>f.id===form.flavor);
      const current=scopedOptions(await options(),flavorScope(old));
      const f=current.flavors.find(f=>f.id===form.flavor);
      if(!f||resource(f)!==resource(old))reject('整机规格已变化，请重新检查。');
      const server=payload(form,current);
      const count=await capacity(f);
      if(admin(p)&&count==null)reject('库存尚未核实，请先核对资源上报。');
      if(count===0)reject('当前规格没有可用整机，请检查库存和资源上报。');
      return request('nova','/servers','POST',{server});
    }
    async function operate(action,old,confirmation,oldNode,ack){
      if(action==='rebuild'&&(!admin(p)||ack!==true||!canRebuild(old,oldNode,p.project.id)))
        reject('未确认当前项目、整机归属或写盘授权。');
      if(!writable(p))throw {status:403};
      const s=await detail(old.id);
      if(serverScope(s)!==serverScope(old)||s.name!==old.name||s.tenant_id!==old.tenant_id||s.status!==old.status||
          (action!=='rebuild'&&!actions(s).includes(action)))reject('目标身份或状态已变化，请刷新后核对。');
      if(action==='rebuild'){
        if(!confirmation||confirmation!==(s.name||s.id))reject('请输入完整的实例名称。');
        if(s.image?.id!==old.image.id||s.key_name!==old.key_name||s.updated!==old.updated||
           resource(s.flavor)!==resource(old.flavor))reject('镜像、密钥或实例信息已变化，请重新核对。');
        const bound=await node(s);
        if(!canRebuild(s,bound,p.project.id)||bound.uuid!==oldNode.uuid)
          reject('原机绑定或节点状态已变化，已阻止重建。');
        const img=await originalImage(s);
        if(!img?.allowed)reject('原镜像不可用或与实例类型不匹配，已阻止重建。');
        // Omitting key_name preserves the instance key, even if a same-named
        // keypair has since been replaced. Do not copy optional adminPass out.
        const result=await request('nova','/servers/'+s.id+'/action','POST',{rebuild:{imageRef:s.image.id}});
        return {id:result.id};
      }
      if(action==='release'){
        if(!confirmation||confirmation!==(s.name||s.id))reject('请输入完整的实例名称。');
        return request('nova','/servers/'+s.id,'DELETE');
      }
      const body={on:{'os-start':null},off:{'os-stop':null},reboot:{reboot:{type:'SOFT'}}}[action];
      return request('nova','/servers/'+s.id+'/action','POST',body);
    }
    return {servers,flavors,options,capacity,detail,history,actionDetail,node,originalImage,create,operate};
  }
  function canRebuild(s,n,projectId){
    const volumes=s?.['os-extended-volumes:volumes_attached'];
    return !!(projectId&&s?.tenant_id===projectId&&uuid(s.id)&&s.status==='ACTIVE'&&!s.locked&&
      !s['OS-EXT-STS:task_state']&&Array.isArray(volumes)&&!volumes.length&&s.key_name&&uuid(s.image?.id)&&
      uuid(n?.uuid)&&n.instance_uuid===s.id&&n.provision_state==='active'&&!n.target_provision_state&&
      n.maintenance===false&&n.resource_class&&
      resource(s.flavor)==='CUSTOM_'+n.resource_class.toUpperCase().replace(/[^A-Z0-9_]/g,'_'));
  }
  function actions(s){
    if(!s||s.locked||s['OS-EXT-STS:task_state'])return [];
    return {ACTIVE:['off','reboot','release'],SHUTOFF:['on','release'],ERROR:['release']}[s.status]||[];
  }
  function payload(form,choices){
    const {name,flavor,network:net,key,image:img,init}=form;
    if(!/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(name))reject('实例名为 1–63 位字母、数字或连字符，首尾应为字母或数字。');
    const f=choices.flavors.find(f=>f.id===flavor&&enabled(f));
    if(!f)reject('请选择可用的整机规格。');
    const scope=flavorScope(f);
    if(choices.scope&&choices.scope!==scope)reject('规格与当前资源类型不符。');
    if(!choices.images.some(i=>i.id===img&&imageAllowed(i,scope)))reject('请选择与整机规格匹配的系统镜像。');
    if(!choices.networks.some(n=>n.id===net&&network(n)&&networkScope(n)===scope))reject('请选择与整机规格匹配的网络。');
    if(!choices.keys.some(k=>k.name===key&&keyAllowed(k,scope)))reject('请选择当前用户在此环境可用的 SSH 密钥对。');
    const cloud=init.trim();
    if(!/^#cloud-config(?:\r?\n|$)/.test(cloud))reject('初始化内容应以 #cloud-config 开头。');
    if(/-----BEGIN [\w ]*PRIVATE KEY-----|^(?:\s*[- ]*)?(?:password|passwd|hashed_passwd|chpasswd)\s*:/im.test(cloud))
      reject('初始化内容不可包含私钥或密码。请使用 SSH 密钥对。');
    const bytes=new TextEncoder().encode(cloud+'\n');
    if(bytes.length>48000)reject('初始化内容超过 48 KB 限制。');
    return {name,flavorRef:flavor,imageRef:img,key_name:key,config_drive:true,networks:[{uuid:net}],
      user_data:btoa(String.fromCharCode(...bytes))};
  }
  return {admin,writable,resource,isServer,flavorName,flavorScope,serverScope,scopedOptions,enabled,image,imageAllowed,network,clean,message,profile,connect,actions,payload,canRebuild};
}
