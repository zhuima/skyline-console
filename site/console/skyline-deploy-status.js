// Native Ironic state plus the existing authenticated Skyline event feed.
// Neither a pending callback nor a completed HTTP transfer proves disk writes.
const deployReact=r(0), el=deployReact.createElement;
const runningStates=['deploying','wait call-back','deploy wait'];
const installSteps={
  deploy:['启动装机环境','等待目标机通过 PXE 加载装机代理。'],
  write_image:['写入系统镜像','装机代理已接单，正在等待系统盘写入结果。'],
  prepare_instance_boot:['配置本地启动','正在安装引导程序并设置系统盘启动。'],
  tear_down_agent:['退出装机环境','正在停止装机代理并切换到本地系统。'],
  switch_to_tenant_network:['切换网络','正在应用部署后的网络设置。'],
  boot_instance:['启动新系统','等待 Ironic 确认上电和启动操作。']
};
const isRunning=n=>runningStates.includes(n?.provision_state);
const hasFailed=n=>['deploy failed','error'].includes(n?.provision_state);
const stepKey=key=>key==='deploy.deploy'?'deploy':key==='deploy.write_image'?'write_image':key;
a.hasDeployment=n=>isRunning(n)||['active','deploy failed'].includes(n?.provision_state)||
  (n?.provision_state==='error' && !!n?.deploy_step?.step);
function deploymentPhase(n){
  const state=n.provision_state,step=stepKey(n.deploy_step?.step);
  if(state==='active')return ['done','Ironic 部署完成','首次初始化与 SSH 登录待核验。'];
  if(hasFailed(n))return ['fail','部署失败','请先检查失败原因和最后一条装机记录，再决定是否重试。'];
  if(state==='wait call-back' && (!step || step==='deploy'))
    return ['busy','等待代理回连','目标机正在启动临时装机环境。若长时间没有新事件，请查看 BMC 控制台和装机网络。'];
  if(Object.hasOwn(installSteps,step))return ['busy',...installSteps[step]];
  if(state==='wait call-back'||state==='deploy wait')return ['busy','等待步骤结果','等待装机代理报告当前步骤的执行结果。'];
  return ['busy','部署准备','Ironic 正在检查部署参数并准备启动环境。'];
}
const provisionHints={
  available:{
    meaning:'可申请装机，不代表系统已安装或能登录。',
    check:'请先核对镜像、系统盘和装机网卡。',
    next:'部署系统'
  },
  manageable:{
    meaning:'已纳入管理，可巡检和修改配置，暂不能装机。',
    check:'若启用自动清理，切换时可能擦除磁盘数据。',
    next:'设为可部署'
  }
};
a.provisionLabel=function(value,node,list){
  if(!a.hasDeployment(node)){
    const label=a.provisioningState[value]||value||'—';
    if(!Object.hasOwn(provisionHints,value))return label;
    const hint=provisionHints[value];
    const next=node?.maintenance?'节点处于维护模式，请先确认维护原因。':
      '下一步　管理状态 → '+hint.next;
    const title=el('div',null,el('strong',null,label+'（'+value+'）'),
      el('div',null,hint.meaning),!node?.maintenance&&el('div',null,hint.check),
      el('div',{className:'bm-provision-next'},next));
    // Use the existing Ant Design tooltip portal outside the scrollable table.
    return el(r(227).default,{title,trigger:['hover','focus'],color:'#21344e',overlayClassName:'bm-provision-tip'},
      el('span',{className:'bm-provision-hint',tabIndex:0},label));
  }
  const [status,title]=deploymentPhase(node);
  const props={className:'bm-install-state '+status};
  if(!list)return el('span',props,title);
  return el(r(201).Link,{...props,to:'/compute/baremetal-node-admin/detail/'+node.uuid,
    title:'查看装机进度与日志',onClick:event=>event.stopPropagation()},title);
};
const deployTime=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hourCycle:'h23',
  hour:'2-digit',minute:'2-digit',second:'2-digit'});
function timestamp(ms){return Number.isFinite(ms)?deployTime.format(ms):'—'}
function duration(ms){
  const sec=Math.max(0,Math.floor(ms/1000));
  return (sec>=3600?Math.floor(sec/3600)+' 小时 ':'')+
    (sec>=60?Math.floor(sec/60)%60+' 分 ':'')+(sec%60)+' 秒';
}
function safeText(value){
  const s=String(value||'');
  if(/password|passwd|secret|token|private.?key|configdrive|user_data|authorization|https?:\/\/[^/\s]*@/i.test(s))
    return '原始信息含敏感字段，已隐藏。请在管控端核对。';
  return s.replace(/https?:\/\/\S+/gi,'[服务地址]').slice(0,500);
}
// Keep only the most recent attempt for this exact node. No cross-node
// correlation by IP, elapsed time or global messages.
const bootSources=['cloud-init','SSH'];
const bootSuccess={'cloud-init':'初始化完成，无报错',SSH:'公钥登录成功，已核对设备序列号'};
function bootOrigin(row){
  return ['历史人工核验','管控端自动核验'].find(text=>row.detail?.startsWith(text))||'外部核验';
}
function bootSummary(groups){
  const checks=bootSources.map(k=>groups.find(g=>g.key===k));
  const method=checks[0]?.proof?.origin;
  const same=method && checks.every(g=>g?.proof?.origin===method);
  return (same?method+'快照　':'')+checks.map((g,i)=>{
    const label=i?'SSH 登录':'首次初始化';
    if(!g?.proof)return label+(g?.state==='fail'?'核验失败':'待核验');
    return label+(i?'已验证':'完成')+' '+timestamp(g.proof.at)+(same?'':'（'+g.proof.origin+'）');
  }).join('　');
}
const stepTitles={request:'部署准备',...Object.fromEntries(Object.entries(installSteps).map(([k,v])=>[k,v[0]])),
  'cloud-init':'首次初始化',SSH:'登录验收',custom:'自定义部署步骤',erase_devices:'清理磁盘'};
const stepTitle=key=>Object.hasOwn(stepTitles,key)?stepTitles[key]:
  Object.hasOwn(stepTitles,key.replace(/^deploy\./,''))?stepTitles[key.replace(/^deploy\./,'')]:'部署步骤';
const isAlert=row=>['error','warn'].includes(row.level);
const dateBJ=ms=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(ms);
const fullBJ=ms=>Number.isFinite(ms)?dateBJ(ms)+' '+timestamp(ms):'';
const fineTime=ms=>timestamp(ms)+'.'+String(ms%1000).padStart(3,'0');
const stepDuration=ms=>ms<1000?(ms===0?'< 1 毫秒':ms+' 毫秒'):duration(ms);
function deploymentEvents(doc,node){
  const rank=e=>e.outcome==='start'?-1:e.message==='初始化完成，无报错'?1:0;
  const scoped=doc.events.filter(e=>e && e.node && (e.node===node.uuid || e.node===node.name)
    && ['Ironic','Ironic API','IPA','IPA 归档','镜像服务',...bootSources].includes(e.source)
    && Number.isFinite(Date.parse(e.time))).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)||rank(a)-rank(b));
  const begin=[...scoped].reverse().find(e=>e.source==='Ironic' &&
    /^(available|active|deploy failed|error) → deploying$/.test(e.detail));
  const start=begin?Date.parse(begin.time):null;
  const updated=Date.parse(node.provision_updated_at);
  const rows=[];
  let end=null,agent=false,current='request',terminal='';
  for(const entry of scoped){
    const at=Date.parse(entry.time), post=bootSources.includes(entry.source);
    if(start===null ? (!isRunning(node)||!Number.isFinite(updated)||at<updated) : at<start)continue;
    if(post ? terminal!=='active'||at<end||at>Date.parse(doc.generated_at)+30000 : end!==null)continue;
    let label=entry.message||'',detail=entry.detail||'';
    if(entry.source==='Ironic API' && !/^PUT 配置状态/.test(label))continue;
    if(entry.source==='镜像服务' && !label.startsWith('GET '))continue;
    if(entry.source==='Ironic' && /硬件健康|巡检|Redfish · 运行告警|Ironic · 运行告警/.test(label))continue;
    const explicit=/^[a-z][a-z0-9_.]{0,63}$/.test(entry.step||'')?entry.step:'';
    if(!post&&bootSources.includes(explicit))continue;
    if(entry.outcome==='start' && explicit)current=explicit;
    const step=post?entry.source:explicit||current;
    const writing=step==='write_image'||step==='deploy.write_image';
    if(entry===begin)label=detail.startsWith('active')?'开始重装系统':'开始部署系统';
    else if(detail==='wait call-back → deploying'){
      label=writing?'收到镜像写入结果':agent?'代理返回步骤结果':'装机代理已回连';
      agent=true;
    }else if(detail==='deploying → wait call-back')label=writing?'等待镜像写入结果':agent?'等待代理返回执行结果':'等待装机代理回连';
    else if(entry.message==='执行装机步骤'&&!explicit)continue;
    else if(entry.message==='GET 部署内核 · HTTP 200'){label='装机内核下载成功';detail=entry.message;}
    else if(entry.message==='GET 部署内存盘 · HTTP 200'){label='装机内存盘下载成功';detail=entry.message;}
    const transition=entry.source==='Ironic' && detail.match(/^(?:deploying|wait call-back|deploy wait) → (active|deploy failed|error)$/);
    if(transition){end=at;terminal=transition[1];}
    rows.push({at,step,outcome:entry.outcome,label:safeText(label),source:entry.source,level:entry.level,
      detail:safeText(detail),req:/^req-[0-9a-f-]{36}$/i.test(entry.request_id)?entry.request_id:''});
  }
  // The node API can advance a few seconds ahead of the event collector.
  // Never replay a previous attempt as the outcome of a new one.
  const last=end??rows[rows.length-1]?.at;
  if((end!==null && (isRunning(node)||terminal!==node.provision_state)) ||
     (Number.isFinite(updated)&&Number.isFinite(last)&&updated>last+3000))
    return {start:null,end:null,rows:[]};
  return {start,end,rows};
}
// The site uses direct deployment over PXE. Planned rows have no events and
// cannot count as completed. Keep actual order if the driver adds/repeats steps.
const directPlan=['request',...Object.keys(installSteps),...bootSources];
const stateTitles={done:'完成',fail:'失败',busy:'进行中',pending:'待执行',blocked:'未执行',
  verify:'待核验',unknown:'待同步',missing:'无记录'};
const stepNumber=i=>String(i+1).padStart(2,'0');
function deploymentGroups(log,node){
  const running=isRunning(node),failed=hasFailed(node),active=node.provision_state==='active';
  const planned=node.deploy_interface==='direct'&&['ipxe','pxe'].includes(node.boot_interface);
  const step=node.deploy_step?.step;
  function placeholder(key,state){
    return {key,state,raw:key,title:stepTitle(key),id:key+'-1',rows:[],alerts:0,post:bootSources.includes(key)};
  }
  // The direct plan remains navigable before the first poll, on a read
  // failure, or after a log gap. Only Ironic can identify the current step.
  if(planned&&(running||failed||active)&&!log?.rows?.length){
    return directPlan.map(key=>{
      const current=key===stepKey(step)&&!bootSources.includes(key);
      return placeholder(key,current&&running?'busy':current&&failed?'fail':bootSources.includes(key)?'verify':'missing');
    });
  }
  const observed=[],latest=new Map(),counts=new Map();
  function add(raw){
    const key=stepKey(raw),count=(counts.get(key)||0)+1;
    counts.set(key,count);
    const group={key,raw,id:key+'-'+count,rows:[],start:null,finish:null};
    observed.push(group);latest.set(key,group);return group;
  }
  for(const row of log?.rows||[]){
    let g=latest.get(stepKey(row.step));
    if(!g||row.outcome==='start'&&g.explicit)g=add(row.step);
    if(row.outcome==='start'){g.start=row.at;g.explicit=true;g.raw=row.step;}
    if(row.outcome==='end')g.finish=row.at;
    g.rows.push(row);
  }
  if((running||failed)&&/^[a-z][a-z0-9_.]{0,63}$/.test(step||'')&&!latest.has(stepKey(step)))add(step);
  if(!observed.length&&(running||failed))add(node.provision_state==='wait call-back'?'deploy':'request');
  const actual=observed.map((g,i)=>{
    const after=observed[i+1], post=bootSources.includes(g.key);
    const first=g.start??g.rows[0]?.at,last=g.rows[g.rows.length-1]?.at;
    const nextStart=after?.start??after?.rows[0]?.at;
    const finish=g.finish??(post?last:after&&!bootSources.includes(after.key)?nextStart:log?.end);
    // Transport reachability, a check in progress and an Ironic active state
    // are not login evidence. Require the collector's exact terminal fact.
    const receipt=post&&active&&Number.isFinite(log?.end)&&g.rows.find(row=>
      row.level==='info'&&row.at>=log.end&&row.label===bootSuccess[g.key]);
    const confirmed=post?!!receipt:
      !!after||!!log?.end&&active||!!g.finish&&g.key!=='boot_instance';
    const state=(failed&&!after)||(post&&g.rows.some(row=>row.level==='error'))?'fail':
      confirmed?'done':post?'verify':running?'busy':'unknown';
    const proof=receipt&&state==='done'?{at:receipt.at,origin:bootOrigin(receipt)}:null;
    return {...g,first,finish,finishFromEvent:!!g.finish,state,post,proof,title:stepTitle(g.key),alerts:g.rows.filter(isAlert).length};
  });
  if(!planned||!actual.length)return actual;
  const groups=[];
  let cursor=0;
  for(const g of actual){
    const pos=directPlan.indexOf(g.key);
    if(pos>=cursor){
      while(cursor<pos){
        const key=directPlan[cursor++];
        if(!latest.has(key))groups.push({key,state:bootSources.includes(key)?'verify':'missing'});
      }
      cursor=pos+1;
    }
    groups.push(g);
  }
  while(cursor<directPlan.length){
    const key=directPlan[cursor++],post=bootSources.includes(key);
    groups.push({key,state:failed?'blocked':active?(post?'verify':'missing'):'pending'});
  }
  return groups.map(g=>g.rows?g:placeholder(g.key,g.state));
}
function groupDuration(g){
  if(g.key==='SSH'||!Number.isFinite(g.first)||!Number.isFinite(g.finish)||g.finish<g.first)return '';
  return (!g.post&&!g.finishFromEvent?'约 ':'')+stepDuration(g.finish-g.first);
}
function flowSummary(groups){
  if(!groups.some(g=>g.rows.length))return '';
  const count=groups.filter(g=>g.state==='done').length;
  if(!directPlan.every(key=>groups.some(g=>g.key===key)))return '已完成 '+count+' 步';
  if(groups.some(g=>g.state==='missing'))return '已确认 '+count+' / '+groups.length+' 步 · 部分记录缺失';
  return '步骤完成率 '+Math.round(count/groups.length*100)+'%（'+count+'/'+groups.length+'）';
}
function StepMeter({groups}){
  const text=flowSummary(groups);
  return text&&el('span',{className:'bi-ratio',title:'按确认完成的步骤数计算，含首次初始化和登录验收。'},text);
}
// These checks are a count of logged milestones, never a timer or an estimate
// of bytes written. Do not assign a percentage to an opaque running command.
const stepChecks={
  request:[['请求受理',/配置状态 · HTTP 202/],['步骤就绪',/已整理可用部署步骤/]],
  deploy:[['内核下载',/装机内核下载成功/],['内存盘下载',/装机内存盘下载成功/],['代理回连',/装机代理已回连/]],
  write_image:[['指令下发',/向装机代理下发部署步骤/],['写盘确认',/镜像已写入目标磁盘|代理返回成功/],['结果接收',/收到镜像写入结果/]],
  prepare_instance_boot:[['读取分区',/读取系统盘分区标识/],['引导安装结果',/安装引导程序 · 已返回结果|IPA 安装引导命令已完成/]],
  tear_down_agent:[['日志采集请求',/采集临时系统日志/],['关机请求',/发送关机请求/],['关机确认',/电源操作成功 · 关机/]],
  switch_to_tenant_network:[['网络步骤完成',/^切换网络$/]],
  boot_instance:[['开机确认',/电源操作成功 · 开机/],['部署完成',/^部署完成$/]],
  'cloud-init':[['本地初始化',/开始首次初始化/],['网络初始化',/开始网络初始化/],['配置',/执行系统配置/],['脚本',/执行初始化脚本/],['完成',/初始化完成，无报错/]],
  SSH:[['公钥登录和序列号',/^公钥登录成功，已核对设备序列号$/]]
};
function ConfirmedChecks({group}){
  if(!group||!Object.hasOwn(stepChecks,group.key))return null;
  const checks=stepChecks[group.key].map(([label,pattern],i,list)=>({label,ok:group.post&&i===list.length-1?
    !!group.proof:group.rows.some(row=>row.level==='info'&&pattern.test(row.label))}));
  const count=checks.filter(c=>c.ok).length;
  if(!count)return null;
  return el('div',{className:'bi-checks',title:'仅统计已收到的关键事件，下载与写盘字节进度未上报。'},
    el('b',null,'检查项确认率 '+Math.round(count/checks.length*100)+'%（'+count+'/'+checks.length+'）'),
    ...checks.map(c=>el('span',{key:c.label,className:c.ok?'ok':''},(c.ok?'✓ ':'○ ')+c.label)));
}
function StepTrack({groups,openDrawer,paused}){
  if(!groups.length)return null;
  const focus=groups.find(g=>['busy','fail'].includes(g.state));
  return el('div',{className:'bi-track'+(paused?' paused':'')},
    el('ol',{className:'bi-steps','aria-label':'装机步骤'},...groups.map((g,i)=>{
      const number=stepNumber(i),summary=stateTitles[g.state],elapsed=groupDuration(g);
      const note=g.state==='done'?'✓ '+(elapsed||'完成'):summary;
      const title=[number+' '+g.title,g.key==='request'?'Ironic API':g.raw,summary,elapsed,
        g.proof&&g.proof.origin+' '+dateBJ(g.proof.at)+' '+timestamp(g.proof.at),'查看步骤日志'].filter(Boolean).join(' · ');
      return el('li',{key:g.id,className:g.state},
        el('button',{type:'button','data-step':g.key,'data-state':g.state,
          'aria-label':title,title,'aria-current':g.state==='busy'?'step':undefined,
          'aria-haspopup':'dialog',onClick:()=>openDrawer(g.id)},
          el('span',{className:'bi-index'},number),
          el('span',{className:'bi-name'},g.title),
          el('span',{className:'bi-sub'},g.proof?g.proof.origin:note,
            g.proof&&el('time',{style:{display:'block'}},timestamp(g.proof.at)))));
    })),
    focus&&el(ConfirmedChecks,{group:focus}));
}
function InstallDrawer({node,log,groups,issue,label,status,total,close,initial}){
  const dialog=deployReact.useRef(null),body=deployReact.useRef(null);
  const [picked,pick]=deployReact.useState(initial||'');
  const [alertsOnly,filterAlerts]=deployReact.useState(false);
  const [folded,fold]=deployReact.useState({});
  const [search,query]=deployReact.useState('');
  const selected=groups.find(g=>g.id===picked);
  const alerts=groups.reduce((sum,g)=>sum+g.alerts,0);
  const term=search.trim().toLowerCase();
  const shown=groups.filter(g=>!selected||g===selected).map(g=>({...g,rows:g.rows.filter(row=>
    (!alertsOnly||isAlert(row))&&(!term||[g.title,g.key,row.label,row.source,row.req,row.detail,fineTime(row.at)].join(' ').toLowerCase().includes(term)))
  })).filter(g=>g.rows.length||!term&&!alertsOnly);
  deployReact.useEffect(()=>{
    const d=dialog.current;
    d.showModal();
    const previous=document.body.style.overflow;
    document.body.style.overflow='hidden';
    return ()=>{document.body.style.overflow=previous;if(d.open)d.close()};
  },[]);
  const resetScroll=()=>{if(body.current)body.current.scrollTop=0;fold({})};
  function select(id){
    pick(id);filterAlerts(false);query('');resetScroll();
  }
  const clock=log?.start?dateBJ(log.start)+'　'+timestamp(log.start)+' – '+(log.end?
    (dateBJ(log.end)===dateBJ(log.start)?'':dateBJ(log.end)+' ')+timestamp(log.end):isRunning(node)?'进行中':'待同步'):'';
  function stepContent(g){
    const summary=stateTitles[g.state],elapsed=groupDuration(g);
    const empty={pending:'等待前序步骤完成。',blocked:'部署已停止，未执行此步骤。',missing:'本次部署未采集到该步骤的独立记录。',
      verify:'尚未收到本次部署的验收记录。',fail:'请核对本次部署的错误信息。'}[g.state]||'正在等待采集对应日志。';
    const raw=g.post?g.key:g.key==='request'?'Ironic API':'step = '+g.raw;
    return el('section',{key:g.id,className:'bd-group','data-step':g.key},
      el('button',{type:'button',className:'bd-summary','aria-expanded':!folded[g.id],
          title:Number.isFinite(g.first)?'开始 '+fineTime(g.first)+(Number.isFinite(g.finish)?'　结束 '+fineTime(g.finish):''):'',
          onClick:()=>fold(old=>({...old,[g.id]:!old[g.id]}))},
        el('span',{className:'bd-chevron','aria-hidden':true},'›'),
        el('span',{className:'bd-step-name'},el('strong',null,g.title),el('code',null,raw)),
        el('span',{className:'bd-sub'},(elapsed?elapsed+' · ':'')+g.rows.length+' 条'),
        el('span',{className:'bm-install-state '+g.state},summary)),
      !folded[g.id] && el('div',{className:'bd-records'},
        selected?.id===g.id&&!term&&!alertsOnly&&el(ConfirmedChecks,{group:g}),
        g.post&&g.proof&&el('div',{className:'bd-note'},
          g.proof.origin+'快照 · '+dateBJ(g.proof.at)+' '+timestamp(g.proof.at)+'（北京时间）',
          g.key==='SSH'?'　公钥登录并核对了设备序列号。仅代表当时的登录结果。':'　时间取自目标机 cloud-init 日志。'),
        ...g.rows.map((row,j)=>el('div',{key:j,className:'bd-row '+row.level},
          el('time',{title:dateBJ(row.at)+' '+fineTime(row.at)},fineTime(row.at)),
          el('span',{className:'bd-origin'},row.source),
          el('div',{className:'bd-message'},
            row.req&&el('details',null,el('summary',null,'请求 ID'),el('code',null,row.req)),
            isAlert(row)&&el('b',null,row.level==='warn'?'告警':'错误'),
            row.label,
            row.detail&&(!g.post||!g.proof)&&el('div',{className:'bd-detail'},row.detail)))),
        !g.rows.length&&el('div',{className:'bd-note'},empty)));
  }
  return el('dialog',{className:'bm-deploy-drawer',ref:dialog,'aria-label':'装机步骤与日志',onClose:close,
    onClick:e=>{if(e.target===dialog.current && e.clientX<dialog.current.getBoundingClientRect().left)close()}},
    el('header',{className:'bd-head'},
      el('div',null,el('h2',null,'装机步骤与日志'),el('strong',null,node.name||node.uuid),
        el('span',{className:'bm-install-state '+status},label),el(StepMeter,{groups}),
        el('button',{type:'button','aria-label':'关闭装机日志',className:'bd-close',onClick:close},'×')),
      el('p',null,log?.archived&&'含归档记录 · ',clock,total&&'　Ironic 用时 '+total,
        el('span',null,isRunning(node)?'每 5 秒更新 · 北京时间':'北京时间'))),
    el('div',{className:'bd-layout'},
      el('nav',{'aria-label':'安装步骤'},
        el('button',{type:'button','aria-pressed':!selected,onClick:()=>select('')},'全部步骤',
          el('small',null,(log?.rows?.length||0)+' 条')),
        ...groups.map((g,i)=>el('button',{key:g.id,type:'button','data-step':g.key,'aria-pressed':g===selected,
          'data-state':g.state,title:g.title+' · '+stateTitles[g.state],onClick:()=>select(g.id)},
          el('span',{className:'bd-index '+g.state},stepNumber(i)),
          el('span',null,el('span',{className:'bd-name'},g.title),el('code',null,g.key==='request'?'Ironic API':g.raw)),
          g.alerts>0&&el('small',{className:'bd-alert-count',title:g.alerts+' 条告警或错误'},g.alerts)))),
      el('div',{className:'bd-main'},
        el('div',{className:'bd-tools'},
          el('input',{type:'search',placeholder:'搜索步骤、日志或请求 ID','aria-label':'搜索装机日志',value:search,
            onChange:e=>{query(e.target.value);resetScroll()}}),
          el('button',{type:'button','aria-pressed':alertsOnly,onClick:()=>{pick('');filterAlerts(!alertsOnly);resetScroll()}},
            '仅看异常 ('+alerts+')'),
          el('button',{type:'button',onClick:()=>fold(Object.keys(folded).some(k=>folded[k])?{}:Object.fromEntries(shown.map(g=>[g.id,true])))},
            Object.values(folded).some(Boolean)?'全部展开':'全部收起')),
        el('div',{className:'bd-scroll',ref:body},
          issue&&el('div',{className:'bi-warn'},issue),
          status==='fail'&&node.last_error&&el('div',{className:'bi-error'},safeText(node.last_error)),
          ...shown.map(stepContent),
          !shown.length&&el('div',{className:'bd-note'},!log?(issue?'尚未取得日志':'正在加载装机日志…'):term||alertsOnly?'没有符合条件的日志。':'未找到可归属本次装机的记录。')))),
    el('footer',null,'仅展示本次装机的记录。Ironic 用时截至部署完成，不含首次初始化和登录验收。验收快照仅代表当时的结果。'));
}
function logScope(node){
  return JSON.stringify([node.uuid,node.name,node.provision_state,node.provision_updated_at,node.deploy_step?.step]);
}
function scopedLog(doc,node,scope){
  if(!Array.isArray(doc?.events))throw Error();
  const data=deploymentEvents(doc,node);
  return {...data,scope,ts:Date.parse(doc.generated_at),archived:doc.deployment_archived===true&&data.rows.length>0};
}
function newerLog(previous,next){
  if(previous?.scope!==next.scope)return next;
  if(Number.isFinite(previous.start)&&Number.isFinite(next.start)&&previous.start!==next.start)
    return previous.start>next.start?previous:next;
  return previous.ts>next.ts?previous:next;
}
function DeploymentProgress({node}){
  const [log,setLog]=deployReact.useState(null), [error,setError]=deployReact.useState(null);
  const [drawer,setDrawer]=deployReact.useState(null);
  const scope=logScope(node),issue=error?.scope===scope?error.text:'';
  const openDrawer=id=>setDrawer({uuid:node.uuid,id});
  const active=isRunning(node);
  const [status,label,help]=deploymentPhase(node);
  const state=node.provision_state;
  deployReact.useEffect(()=>{
    let live=true,timer,busy=false;
    const load=async()=>{
      if(!live||busy||document.hidden||!node.uuid)return;
      busy=true;clearTimeout(timer);
      try{
        const doc=await window.readBaremetalEvents(node.uuid);
        if(!live)return;
        const data=scopedLog(doc,node,scope);
        setLog(last=>newerLog(last,data));
        setError({scope,text:doc.archive_unavailable?'装机归档暂不可用，仅展示实时记录。':
          !Number.isFinite(data.ts)||Date.now()-data.ts>60000?'日志采集有延迟，以下为最近一次记录。':''});
      }catch(e){
        if(live)setError({scope,text:[401,403].includes(e?.status)?'日志访问未授权，请重新登录。':'日志暂时不可用，正在重试。'});
      }finally{
        busy=false;
        if(live)timer=setTimeout(load,active?5000:30000);
      }
    };
    const visibility=()=>{clearTimeout(timer);if(!document.hidden)load()};
    document.addEventListener('visibilitychange',visibility);
    load();
    return ()=>{live=false;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility)};
  },[scope]);
  // Effects run after render. Reject any previous node or operation now,
  // including when a new request is pending or fails.
  const currentLog=log?.scope===scope?log:null;
  const groups=deploymentGroups(currentLog,node);
  const rows=currentLog?.rows||[];
  const elapsed=currentLog?.start && (currentLog.end || (active && currentLog.ts));
  const total=elapsed?duration(elapsed-currentLog.start):'';
  const step=node.deploy_step?.step;
  const image=String(node.instance_info?.image_source||'').split(/[?#]/)[0].split('/').pop();
  const alert=rows.find(row=>row.level==='error')||rows.find(row=>row.label.includes('软关机超时'))||rows.find(isAlert);
  const overview=status==='done'&&groups.length?bootSummary(groups):help;
  const latest=[...rows].reverse().slice(0,3);
  return el('section',{className:'bm-install',translate:'no'},
    el('div',{className:'bi-top'},
      el('strong',{className:'bm-install-state '+status,role:'status'},label),
      el(StepMeter,{groups}),
      total && el('span',null,(active?'已用时 ':'Ironic 用时 ')+total),
      el('span',{className:'bi-time'},currentLog?.archived?'含归档记录 · '+(currentLog.start?'开始于 ':'首条记录 ')+fullBJ(currentLog.start??rows[0].at)+'（北京时间）':
        rows.length?'最近事件 '+fullBJ(rows[rows.length-1].at)+' · 北京时间':''),
      el('button',{type:'button',className:'bi-open','aria-haspopup':'dialog',onClick:()=>openDrawer('')},'查看装机日志')),
    el(StepTrack,{groups,openDrawer,paused:!!issue||!!node.bmPowerStale}),
    el('div',{className:'bi-facts'},
      el('span',null,overview),
      el('code',null,[state,step].filter(Boolean).join(' / '))),
    image && /^[\w.-]{1,140}$/.test(image) && el('div',{className:'bi-image'},'系统镜像　',image),
    (status==='fail'||active)&&node.last_error && el('div',{role:'alert',className:'bi-error'},safeText(node.last_error)),
    node.bmPowerStale&&el('div',{className:'bi-warn'},'节点状态同步中断，正在重试。'),
    issue&&el('div',{className:'bi-warn'},issue),
    alert&&el('div',{className:alert.level==='error'?'bi-error':'bi-warn'},
      timestamp(alert.at)+'　'+alert.label+'　',el('button',{type:'button',onClick:()=>openDrawer(groups.find(g=>g.rows.includes(alert))?.id||'')},'查看该步骤')),
    el('div',{className:'bi-title'},'最近记录',
      el('button',{type:'button',onClick:()=>window.openBaremetalLogs(node.name||node.uuid)},'全部运行日志 ↗')),
    latest.length ? el('div',{className:'bi-events'},...latest.map((row,i)=>
      el('div',{key:row.at+'-'+i,className:'bi-event '+(row.level==='error'?'err':row.level==='warn'?'warn':''),
        title:[row.detail,row.req].filter(Boolean).join(' · ')},
        el('time',{title:fullBJ(row.at)},timestamp(row.at)),el('span',null,row.source),el('b',null,row.label))))
      : el('div',{className:'bi-empty'},!currentLog?(issue?'尚未取得日志':'正在加载日志…'):'未找到本次部署的事件。步骤仅展示流程，尚无日志可供核对。'),
    drawer && drawer.uuid===node.uuid && el(InstallDrawer,{key:node.uuid,node,log:currentLog,groups,issue,label,status,total,initial:drawer.id,close:()=>setDrawer(null)}));
}
a.DeploymentProgress=DeploymentProgress;
