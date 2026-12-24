// Dashboard factory for the existing Skyline admin overview route.
function createDashboard(React,Link,vmNavigation=false) {
  const h=React.createElement;
  const listPath='/compute/baremetal-node-admin';
  const base='/api/openstack/regionone/ironic';
  const isBusy=n=>!!(n.target_power_state || n.target_provision_state ||
    ['deploying','cleaning','inspecting','inspect wait','deploy wait','wait call-back','clean wait',
     'verifying','rescuing','servicing','deleting','service wait'].includes(n.provision_state));
  const alert=n=>['critical','warning','warn'].includes(String(n.health).toLowerCase());
  const criteria={
    all:['已登记物理机','server',()=>true],
    on:['已开机','power',n=>n.power_state==='power on'],
    busy:['执行任务中','activity',isBusy],
    alert:['硬件告警','warning',alert],
  };
  const labels={manageable:'可管理',available:'Ironic 可用',enroll:'已登记',active:'Ironic 已部署',
    verifying:'验证中',inspecting:'巡检中','inspect wait':'等待 IPA','inspect failed':'巡检失败',
    'deploy failed':'部署失败',deploying:'部署中','wait call-back':'等待回连',
    'clean failed':'清理失败',cleaning:'清理中',deleting:'卸载中',error:'异常'};
  const shapes={
    server:'M4 3h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM4 14h16q1 0 1 1v5q0 1-1 1H4q-1 0-1-1v-5q0-1 1-1ZM7 6.5h.2M7 17.5h.2M15 6.5h2M15 17.5h2',
    power:'M12 2v10 M6.5 5a9 9 0 1 0 11 0',
    activity:'M2 12h5l3-8 4 16 3-8h5',
    warning:'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3ZM12 9v5M12 17v.2',
    refresh:'M20 5v6h-6M4 19v-6h6M5 8a8 8 0 0 1 15 3M4 13a8 8 0 0 0 15 3',
    log:'M6 3h12q2 0 2 2v14q0 2-2 2H6q-2 0-2-2V5q0-2 2-2ZM8 8h8M8 12h8M8 16h4',
    arrow:'M4 12h15m-6-6 6 6-6 6',
    cpu:'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
    mem:'M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M6 17v2m4-2v2m4-2v2m4-2v2',
    disk:'M3 13l3-9h12l3 9v6H3zM3 13h18M6 16h1M10 16h1',
    check:'M5 12l4 4L19 6',
  };
  function icon(type,size=18){
    return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
      strokeWidth:1.75,strokeLinejoin:'round',strokeLinecap:'round','aria-hidden':true},h('path',{d:shapes[type]}));
  }
  const clock=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',
    minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  const timeStr=v=>Number.isFinite(Date.parse(v))?clock.format(new Date(v)):'—';
  const logs=name=>window.openBaremetalLogs(name);
  const number=v=>v==null?'—':v.toLocaleString('zh-CN');
  const nodename=n=>n.name||n.uuid;
  const trial=n=>n.resource_class==='BMS_LAB'||n.extra?.virtual_hardware===true;
  const hw=n=>n.extra?.hardware_inventory||{};
  function stateText(n){
    return n.maintenance?'维护中':labels[n.provision_state]||n.provision_state||'未知';
  }
  function dot(text,color){
    return h('span',{className:'dh-dot '+color},text);
  }
  function health(n){
    const value=String(n.health||'').toLowerCase();
    const [label,color]=value==='ok'?['正常','good']:value==='critical'?['严重','bad']:
      alert(n)?['警告','warn']:['未知','unknown'];
    const reading=n.diagnosis;
    const reason=reading?(Date.now()-Date.parse(reading.time)>420000?'快照已过期':reading.message):'查看诊断';
    const description=nodename(n)+' 整机健康 '+label+' · '+reason+'，查看硬件诊断';
    return h('button',{type:'button',className:'dh-health '+color,title:description,
      'aria-label':description,'aria-haspopup':'dialog',
      onClick:()=>window.openBaremetalLogs(nodename(n),{hardware:true})},
      h('span',null,label+' ›'),h('small',null,reason));
  }
  function head(title,action){
    return h('div',{className:'dh-head'},h('h2',null,title),action);
  }
  function safeLink(title,to,id){
    return h(Link,{to,id,className:'dh-link'},title,icon('arrow',15));
  }
  const btn=(children,onClick,props={})=>h('button',{type:'button',onClick,...props},children);
  async function get(url,options){
    const res=await fetch(url,options);
    if(!res.ok)throw Object.assign(new Error('HTTP '+res.status),{status:res.status});
    return res.json();
  }
  async function nodeData(options) {
    const fields='uuid,name,driver,provision_state,power_state,maintenance,health,inspect_interface,target_provision_state,target_power_state,extra,resource_class';
    const rows=[];
    let cursor='';
    for(let page=0;page<100;page++){
      const data=await get(base+'/v1/nodes?limit=100&fields='+fields+cursor,options);
      if(!Array.isArray(data.nodes)) throw new Error('Invalid list');
      rows.push(...data.nodes);
      if(!data.next)return rows.sort((a,b)=>nodename(a).localeCompare(nodename(b),'zh-CN',{numeric:true}));
      const marker=data.nodes[data.nodes.length-1]?.uuid;
      if(!marker || !/^[0-9a-f-]{36}$/i.test(marker))break;
      cursor='&marker='+marker;
    }
    throw new Error('Incomplete list');
  }
  return class SiteDashboard extends React.Component {
    constructor(props){
      super(props);
      this.state={nodes:null,events:[],hasLogs:false,filter:'all',page:0,stamp:null,pending:true,error:'',expired:false,showWarnings:false};
      this.reload=this.reload.bind(this);
      this.onVisibility=()=>{if(!document.hidden)this.reload();};
    }
    componentDidMount(){
      this.running=true;
      this.reload();
      this.poll=setInterval(()=>{if(!document.hidden && !this.state.expired)this.reload();},30000);
      document.addEventListener('visibilitychange',this.onVisibility);
    }
    componentWillUnmount(){
      this.running=false;
      clearInterval(this.poll);
      document.removeEventListener('visibilitychange',this.onVisibility);
      this.controller?.abort();
    }
    async reload(){
      if(this.controller || !this.running)return;
      const ctrl=new AbortController();
      this.controller=ctrl;
      const deadline=setTimeout(()=>ctrl.abort(),14000);
      this.setState({pending:true});
      const opts={credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal};
      try{
        const profile=await get('/api/openstack/skyline/api/v1/profile',opts);
        if(profile.endpoints?.ironic!==base || !profile.keystone_token)throw {status:403};
        const auth={'X-Auth-Token':profile.keystone_token};
        const hasNova=!!(vmNavigation&&profile.endpoints?.nova&&profile.endpoints?.glance);
        if(hasNova && window.siteVmCapacity){
          const seq=this.capacitySequence=(this.capacitySequence||0)+1;
          const ready=capacity=>{if(this.running&&this.capacitySequence===seq)this.setState({capacity});};
          window.siteVmCapacity.overview(profile).then(ready,()=>ready(null));
        }
        if(this.running)this.setState({hasNova,hasBms:!!(profile.endpoints?.nova&&profile.endpoints?.glance),hasNetwork:!!profile.endpoints?.neutron,
          canCreateVM:profile.roles?.some(role=>['admin','manager','member'].includes(role.name))});
        // The node list is authoritative for all four counters. Event enrichment
        // must never hold the node table and counters behind a slow log request.
        let batch=null;
        const logsReady=get(base+'/site-events',{...opts,headers:auth}).then(value=>{
          if(Array.isArray(value?.events) && Array.isArray(value?.nodes))batch=value;
        },()=>{});
        const nodes=await nodeData({...opts,headers:{...auth,'X-OpenStack-Ironic-API-Version':'1.111'}});
        if(!this.running)return;
        const stamp=new Date().toISOString();
        if(!batch){
          const previous=new Map((this.state.nodes||[]).map(n=>[n.uuid,n]));
          const partial=nodes.map(n=>({...n,image:previous.get(n.uuid)?.image,diagnosis:previous.get(n.uuid)?.diagnosis}));
          this.setState({nodes:partial,stamp,expired:false,error:''});
          await logsReady;
          if(!this.running)return;
        }
        const logData=!!batch;
        const info=new Map((batch?.nodes||[]).map(n=>[n.uuid,n]));
        const samples=new Map((batch?.events||[]).filter(e=>e.source==='硬件诊断').map(e=>[e.node,e]));
        const rows=nodes.map(n=>({...n,image:info.get(n.uuid)?.has_image,diagnosis:samples.get(nodename(n))}));
        const events=(batch?.events||[]).filter(e=>e.source==='Ironic' && e.node &&
          Date.parse(e.time)>=Date.now()-86400000).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
        const stale=logData && Date.now()-Date.parse(batch.generated_at)>60000;
        this.setState({nodes:rows,events,hasLogs:logData,stamp,pending:false,
          expired:false,error:!logData?'运行日志暂时不可用，节点状态已更新。':stale?'日志快照已超过 1 分钟，节点状态已更新。':''});
      }catch(e){
        ctrl.abort();
        if(!this.running)return;
        const expired=e?.status===401 || e?.status===403;
        this.setState({pending:false,expired,...(expired?{nodes:null,events:[],hasLogs:false,stamp:null}:{}),
          error:expired?'会话已过期或无管理员权限，请重新登录。':
            '刷新失败'+(e?.status?'（HTTP '+e.status+'）':'')+'。'+(this.state.stamp?'当前保留上次快照。':'请检查管控服务后重试。')});
      }finally{
        this.controller=null;
        clearTimeout(deadline);
      }
    }
    metrics(nodes){
      return h('div',{className:'dh-metrics'},Object.entries(criteria).map(([id,[label,glyph,test]])=>{
        const count=nodes?nodes.filter(test).length:null;
        const selected=this.state.filter===id;
        return btn([h('span',{key:'ico',className:'dh-glyph'},icon(glyph,27)),
          h('span',{key:'type',className:'dh-stat'},h('span',{className:'dh-label'},label),
          h('span',{className:'dh-value'},h('span',{className:'dh-count'},number(count)),h('small',null,'台')))],
          ()=>this.setState({filter:selected?'all':id,page:0}),
          {key:id,className:'dh-tile '+id,'aria-pressed':selected,'data-filter':id,
           title:'筛选节点 · '+label});
      }));
    }
    nodeTable(nodes){
      const filtered=(nodes||[]).filter(criteria[this.state.filter][2]);
      const max=Math.max(0,Math.ceil(filtered.length/5)-1);
      const page=Math.min(max,this.state.page);
      const row=n=>h('tr',{key:n.uuid},
        h('td',null,h(Link,{to:listPath+'/detail/'+encodeURIComponent(n.uuid),className:'dh-name'},nodename(n)),
          h('div',{className:'dh-model'},[hw(n).model,hw(n).serial_number].filter(Boolean).join(' · ')||n.driver)),
        h('td',null,n.power_state==='power on'?dot('开机','good'):n.power_state==='power off'?dot('关机','unknown'):dot('未知','unknown')),
        h('td',null,dot(stateText(n),/failed|error/.test(n.provision_state)?'bad':isBusy(n)?'warn':'blue')),
        h('td',null,health(n)),
        h('td',null,h('div',{style:{display:'flex',justifyContent:'flex-end',alignItems:'center',gap:12,whiteSpace:'nowrap'}},
          n.extra?.nova_managed?h(Link,{to:'/compute/baremetal-instance',className:'dh-link'},'裸金属实例'):['redfish','ipmi'].includes(n.driver)?h(Link,{
            to:listPath+'/detail/'+encodeURIComponent(n.uuid),className:'dh-link dh-bmc',
            title:nodename(n)+' · 带外电源、引导设备和硬件诊断'
          },'带外管理'):null,
          btn('日志',()=>logs(nodename(n)),{className:'dh-link','aria-label':nodename(n)+' 运行日志'}))));
      return h('section',{className:'dh-card dh-nodes'},
        head('物理服务器状态',safeLink('全部物理服务器',listPath,'bm-home-nodes')),
        h('div',{className:'dh-table-wrap'},h('table',null,
          h('thead',null,h('tr',null,['节点 / 型号与 SN','电源','装机状态','整机健康（BMC）','操作'].map(key=>h('th',{key},key)))),
          h('tbody',null,filtered.slice(page*5,page*5+5).map(row)))),
        filtered.length===0?h('div',{className:'dh-empty'},!nodes?(this.state.pending?'正在读取节点…':'节点数据不可用'):
          this.state.filter==='busy'?'当前没有进行中的任务':this.state.filter==='all'?'还没有已登记的物理服务器':'没有符合条件的节点'):null,
        max>0?h('div',{className:'dh-pages'},btn('上一页',()=>this.setState({page:page-1}),{disabled:page===0}),
          (page+1)+' / '+(max+1),btn('下一页',()=>this.setState({page:page+1}),{disabled:page===max})):null);
    }
    progress(nodes){
      const max=nodes?.length||0;
      const stats=[
        ['Redfish 纳管',n=>n.driver==='redfish' && !['enroll','verifying'].includes(n.provision_state),'#1677ed'],
        ['已设置系统镜像',n=>n.image===true,'#7355d9'],
        ['已配置带外巡检',n=>['redfish-summary','redfish'].includes(n.inspect_interface),'#07977e'],
      ];
      return h('section',{className:'dh-card dh-coverage'},
        head('装机配置',h('span',{className:'dh-note'},'按物理服务器统计')),
        h('div',{className:'dh-bars'},stats.map(([label,check,color],i)=>{
          const known=nodes && (i!==1 || nodes.every(n=>typeof n.image==='boolean'));
          const count=known?nodes.filter(check).length:null;
          return h('div',{key:label},h('div',{className:'dh-barlabel'},label,
            h('span',null,h('strong',null,number(count)),h('span',{className:'dh-denominator'},' / '+number(nodes?.length)))),
          h('div',{className:'dh-track'},h('div',{style:{backgroundColor:color,width:(known&&max?100*count/max:0)+'%'}})));
        })),
        h('div',{className:'dh-note dh-legend'},'仅统计配置情况，装机前仍需验证网络与启动介质。'));
    }
    hardware(nodes){
      const rows=(nodes||[]).map(hw);
      const sum=fn=>{
        const values=rows.map(fn);
        return (values.length&&values.every(v=>Number.isFinite(v)&&v>=0))?values.reduce((a,b)=>a+b,0):null;
      };
      const cpus=sum(n=>n.processors?.length?n.processors.reduce((v,p)=>v+Number(p.core_count),0):null);
      const ram=sum(n=>n.memory_gib);
      const disks=sum(n=>n.drives?.length);
      return h('section',{className:'dh-card dh-assets'},
        head('硬件资源',h('span',{className:'dh-note'},'物理服务器快照')),
        h('div',{className:'dh-resources'},[
          ['cpu','CPU 物理核',cpus,'核'],['mem','内存容量',ram,'GiB'],['disk','磁盘记录',disks,'块']
        ].map(([glyph,title,value,unit])=>h('div',{className:'dh-resource',key:title},
          h('span',{className:'dh-resource-label'},icon(glyph,20),title),
          h('span',null,h('strong',null,number(value)),h('small',null,unit))))));
    }
    recent(nodes){
      const {events,showWarnings,hasLogs}=this.state;
      // Log snapshots may lag behind the current inventory, including during a refresh.
      const ids=new Set((nodes||[]).flatMap(n=>[n.uuid,nodename(n)]).filter(Boolean));
      const visible=events.filter(e=>ids.has(e.node)&&(!showWarnings||e.level!=='info')).slice(0,5);
      return h('section',{className:'dh-card dh-events'},head('最近动态',
        h('div',{className:'dh-tabs'},[false,true].map(alertOnly=>btn(alertOnly?'异常':'全部',
          ()=>this.setState({showWarnings:alertOnly}),{key:String(alertOnly),'aria-pressed':showWarnings===alertOnly})))),
        h('div',{className:'dh-timeline'},visible.map((e,i)=>btn([
          h('time',{key:'time',dateTime:e.time},timeStr(e.time)),
          h('span',{key:'msg',className:'dh-eventtext'},e.message),
          h('span',{key:'node',className:'dh-eventnode'},e.node)
        ],()=>logs(e.node),{key:e.time+'-'+i,className:'dh-record '+e.level,title:'查看节点日志'}))),
        !visible.length?h('div',{className:'dh-empty'},this.state.pending?'正在读取…':!hasLogs?'运行日志暂不可用':
          (showWarnings?'近 24 小时没有节点异常记录':'近 24 小时没有节点动态')):null,
        h('div',{className:'dh-note dh-legend'},'近 24 小时 · 物理服务器事件 · 北京时间'));
    }
    capacitySummary(nodes){
      const {capacity:c,hasNova}=this.state;
      if(!hasNova && !nodes)return null;
      // Count the Ironic state only. It carries no guarantee of deployment readiness.
      const available=nodes?.filter(n=>n.provision_state==='available');
      const held=available?.filter(n=>n.maintenance||isBusy(n)).length;
      const alerts=available?.filter(alert).length;
      const fmt=window.siteVmCapacity?.fmt||String;
      const free=c?.free;
      const pending=c===undefined?'读取中…':'未获取到余量';
      const link=(text,to)=>h(Link,{to},text);
      const flags=[held&&held+' 台维护或执行任务中',alerts&&alerts+' 台有硬件告警'].filter(Boolean);
      const bareMetal=h('div',null,h(Link,{to:listPath,title:'基础设施 → 物理服务器'},'物理服务器'),
        h('strong',null,available?'Ironic 可用状态 '+available.length+' 台':'读取中…'),
        flags.length?h('small',{className:'c-warn'},flags.join(' · ')):null,
        h('small',null,'仅统计状态，未核验网口和业务占用，不保证可交付。'));
      const managed=nodes?.filter(n=>n.extra?.nova_managed===true);
      const lab=this.state.nodes?.filter(n=>trial(n)&&n.extra?.nova_managed===true).length;
      const bms=this.state.hasBms?h('div',null,link('裸金属实例 BMS','/compute/baremetal-instance'),
        h('strong',null,managed?'Nova 纳管真机 '+managed.length+' 台':'读取中…'),
        h('small',null,(lab?'另有 '+lab+' 台虚拟实验节点 · ':'')+'可用库存请按规格查询')):null;
      const network=this.state.hasNetwork?h('div',{className:'dh-hubs'},
        link('VPC 网络与子网','/network/networks'),link('安全组','/network/security-group')):null;
      if(!hasNova)return h('section',{className:'dh-capacity dh-bare-capacity','aria-label':'物理服务器 Ironic 状态统计'},
        bareMetal,bms,network);
      return h('section',{className:'dh-capacity','aria-label':'物理服务器状态与虚拟化资源余量'},
        bareMetal,
        h('div',null,link('计算节点','/compute/hypervisors-admin'),
          h('strong',null,free?(c.hosts?free[0]+' vCPU · '+fmt(free[1],1024)+' GiB 内存':'暂无匹配的宿主机'):pending),
          h('small',null,free?(c.hosts?'可用 '+c.hosts+' 台 · 本地盘剩余 '+free[2]+' GiB':'请检查计算服务和 '+c.flavor+' 所需资源'):'以 Placement 库存为准')),
        h('div',null,h('span',null,'项目配额余量'+(c?.project?' · '+c.project:'')),
          h('strong',null,c?.q?fmt(c.q.instances)+' 台 · '+fmt(c.q.cpu)+' vCPU · '+fmt(c.q.ram,1024)+' GiB':pending),
          h('small',null,c?.remaining!=null&&c.quotaMax!=null?'按 '+c.flavor+' 预计还可建 '+c.remaining+' 台':'以最终调度结果为准')),
        h('div',null,h('span',null,'常用配置'),
          h('div',{className:'dh-hubs'},link('镜像模板','/compute/image-admin'),link('资源规格','/compute/flavor-admin')),
          network));
    }
    render(){
      const {stamp,pending,error,expired}=this.state;
      // Real servers can be Nova-managed too. Scope all host widgets before
      // computing totals, pagination, alerts and links, even before logs load.
      const nodes=this.state.nodes?.filter(n=>!trial(n));
      // Keep localized counters in their own elements. Translator tools may
      // replace plain text nodes next to a unit or a numerator during loading.
      return h('main',{id:'bm-dashboard',lang:'zh-CN',translate:'no',className:'notranslate'},
        h('div',{className:'dh-toolbar'},h('h1',null,this.state.hasNova?'计算资源概览':'物理服务器概览'),
          h('div',{className:'dh-actions'},
            h('span',{className:'dh-note','aria-live':'polite'},stamp?'更新于 '+timeStr(stamp):pending?'正在更新…':'暂无快照'),
            btn(icon('refresh',17),this.reload,{className:'dh-refresh',disabled:pending,'aria-label':'刷新概览',title:'立即刷新 · 每 30 秒自动更新'}),
            btn([h('span',{key:'glyph'},icon('log',16)),h('span',{key:'txt'},'运行日志')],()=>logs(),
                {id:'bm-home-logs',className:'dh-openlogs','aria-haspopup':'dialog'}),
            this.state.hasNova?h(Link,{to:'/compute/instance-admin',className:'dh-vm-list',title:'计算服务 → 云主机 ECS'},'云主机 ECS'):null,
            this.state.hasNova&&this.state.canCreateVM?h(Link,{to:'/compute/instance/create',className:'dh-vm-create'},'创建云主机'):null)),
        error?h('div',{className:'dh-notice',role:'alert'},error,expired?h('a',{href:'/auth/login'},'前往登录'):null):null,
        this.capacitySummary(nodes),this.metrics(nodes),
        h('div',{className:'dh-grid'},this.nodeTable(nodes),this.progress(nodes),this.recent(nodes),this.hardware(nodes)));
    }
  };
}
