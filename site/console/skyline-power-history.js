// Power log for Skyline detail pages. The collector sanitizes and labels
// power facts. Never match a generic warning, a BMC health event or a GET.
// A reboot and power-on both have target_power_state == 'power on'.
;(()=>{
  const names={'power on':'开机','power off':'强制断电','soft power off':'正常关机',
    'soft rebooting':'正常重启','rebooting':'强制重启'};
  const expected=target=>target?.endsWith('off')?'power off':'power on';
  const phases=['request','accepted','observed','sent','ack','warning','failed','success','rejected'];
  const terminal=p=>['success','failed','rejected'].includes(p);
  const known=value=>Object.hasOwn(names,value)?value:'';
  const isReboot=value=>value?.endsWith('rebooting');
  const startsOS=action=>action==='power on'||isReboot(action);
  const bootWindow=10*60*1000;
  const phTime=at=>Number.isFinite(at)?dateBJ(at)+' '+timestamp(at):'—';
  const shortDuration=ms=>{
    const tenths=Math.round(Math.max(0,ms)/100);
    return (tenths>=600?Math.floor(tenths/600)+' 分 ':'')+(tenths%600/10).toFixed(1)+' 秒';
  };
  const phaseOf=row=>row.power_phase;
  // Match a manager RPC to the corresponding API response using request_id.
  // The conductor worker and Redfish have a *different* id. Only attach their
  // events within an accepted power operation on this UUID, in journal order.
  function operations(doc,node){
    const events=doc.events.filter(e=>e?.node && (e.node===node.uuid||e.node===node.name)
      && ['Ironic API','Ironic','Redfish'].includes(e.source) && phases.includes(phaseOf(e)))
      .map(e=>({at:Date.parse(e.time),phase:e.power_phase,action:known(e.power_action),archived:!!e.archived,
        label:safeText(e.message),desc:safeText(e.detail),source:e.source,
        id:/^req-[0-9a-f-]{36}$/i.test(e.request_id)?e.request_id:''}))
      .filter(e=>Number.isFinite(e.at)).sort((x,y)=>x.at-y.at||phases.indexOf(x.phase)-phases.indexOf(y.phase));
    const rpcs=new Map(),history=[];
    let active;
    for(const ev of events){
      const {phase,action,at,id}=ev;
      if(phase==='request'){
        if(id)rpcs.set(id,ev);
        continue;
      }
      if(phase==='accepted'||phase==='rejected'){
        const rpc=id && rpcs.get(id);
        if(id)rpcs.delete(id);
        const op={action:rpc?.action||action,start:rpc?.at??at,accepted:at,
          key:id+'@'+at,rows:rpc?[rpc,ev]:[ev],end:phase==='rejected'?at:null};
        history.unshift(op);
        // A 409 on a second request must not replace the first active job.
        if(phase==='accepted')active=op;
        continue;
      }
      if(!active||at-active.start>3600000)continue;
      if(action && active.action && action!==active.action)continue;
      if(!active.action && action)active.action=action;
      active.rows.push(ev);
      if(terminal(phase)){active.end=at;active=null;}
    }
    if(active && active!==history[0]){
      history.splice(history.indexOf(active),1);history.unshift(active);
    }
    return history;
  }

  // site-events may identify a node by its current name. The archive is
  // strictly scoped by UUID and must never be merged by a reusable name.
  function facts(doc,node,archived){
    const records=new Map();
    for(const row of doc.events){
      if(!row?.node || (row.node!==node.uuid && (archived||row.node!==node.name)))continue;
      if(!phases.includes(row.power_phase)||!Number.isFinite(Date.parse(row.time)))continue;
      const key=JSON.stringify([Date.parse(row.time),row.power_phase,row.source,row.request_id||'',
        row.power_action||'',row.message]);
      records.set(key,{...row,node:node.uuid,archived});
    }
    return records;
  }
  function rebuild(board,node){
    const all=new Map([...board.realtime,...board.archive]);
    board.history=operations({events:[...all.values()]},node);
    for(const op of board.history)if(startsOS(op.action))op.boot=board.boots.get(op.key);
    board.received=Math.max(board.liveAt,board.archiveAt);
    const last=board.history[0], receipt=board.receipt;
    if(receipt && last && last.key!==receipt.prev && last.start>=receipt.at-3000){
      if((last.action && last.action===receipt.action) || last.start>receipt.returned+3000)
        board.receipt=null;
    }
  }
  function acceptArchive(board,node,doc,before){
    if(!Array.isArray(doc?.events)||!Number.isFinite(Date.parse(doc.generated_at))||
      (doc.next!=null && (typeof doc.next!=='string'||!doc.next||doc.next===before)))throw Error();
    const accepted=new Set();
    for(const [key,row] of facts(doc,node,true)){
      board.archive.set(key,row);
      if(row.power_phase==='accepted'&&/^req-[0-9a-f-]{36}$/i.test(row.request_id))
        accepted.add(row.request_id+'@'+Date.parse(row.time));
    }
    // Both parts are required. The same request id can recur in the journal.
    for(const boot of Array.isArray(doc.boots)?doc.boots:[]){
      if(!boot||typeof boot.request_id!=='string'||(boot.node&&boot.node!==node.uuid))continue;
      const key=boot.request_id+'@'+Date.parse(boot.accepted_at);
      if(accepted.has(key))board.boots.set(key,boot);
    }
    // A refresh of page one must not reset pagination while reading older entries.
    if(before||!board.paged)board.next=doc.next||null;
    if(before)board.paged=true;
    const ts=Date.parse(doc.generated_at);
    if(ts>=board.archiveAt){
      board.archiveAt=ts;
      board.archiveIssue=doc.healthy===false?'电源日志归档有延迟，最新操作可能尚未保存。':'';
    }
    rebuild(board,node);
  }

  // The on-screen receipt bridges the gap between a PUT and journal ingestion.
  // It is never treated as proof of hardware or operating system readiness.
  const boards=new Map();
  function boardFor(uuid){
    if(!boards.has(uuid))boards.set(uuid,{
      listeners:new Set(),history:[],issue:'',open:false,received:0,
      realtime:new Map(),archive:new Map(),boots:new Map(),liveAt:0,archiveAt:0,archiveIssue:'',moreIssue:'',
      publish(){this.listeners.forEach(fn=>fn());},
      toggle(open){this.open=open;this.publish();if(open)this.read?.();}
    });
    return boards.get(uuid);
  }
  a.powerReceipt=(uuid,action,at,phase)=>{
    const board=boardFor(uuid);
    board.receipt={action,at,phase,returned:Date.now(),prev:board.history[0]?.key};
    board.open=!!board.read;
    board.publish();
    board.read?.();
  };
  function localOp(receipt){
    const {action,at,phase,returned}=receipt;
    const label={accepted:'电源请求已受理',uncertain:'提交结果未确认，请勿重复提交',rejected:'电源请求被拒绝'}[phase];
    return {start:at,action,local:true,key:'local-'+at,end:phase==='rejected'?returned:null,
      rows:[{at,phase:'request',label:'提交'+names[action]+'请求',source:'Skyline'},
        {at:returned,phase,label,source:'Skyline'}]};
  }
  function reconcile(board,node,now){
    const receipt=board.receipt,record=board.history[0];
    const pending=node.target_power_state;
    const target=known(pending);
    let op=record;
    // Do not mix in yesterday's outcome when a new request has just started.
    if(receipt && now-receipt.at<3600000){
      const match=record && record.key!==receipt.prev && record.start>=receipt.at-3000
        && (!record.action||receipt.action===record.action);
      if(!match)op=localOp(receipt);
      else if(!record.action)op={...record,action:receipt.action};
    }
    if(pending && (!op || (op.end && (!board.pendingAt||op.end<board.pendingAt-2000)) ||
        (op.action && target && expected(op.action)!==expected(target)) ||
        (!op.end && op.start<(board.pendingAt||now)-3600000))){
      // Direct entry or a CLI action; Ironic only exposes the target result.
      const act=target==='power on'&&node.power_state!=='power on'?target:
        ['rebooting','soft rebooting','soft power off'].includes(target)?target:'';
      op={key:'observed',action:act,observed:true,start:board.pendingAt||now,rows:[]};
    }
    if(!op)return null;
    const error=String(node.last_error||'');
    const changedError=!op.end && !pending && /power state|power (?:on|off)|reboot/i.test(error)
      && (board.sawPending||op.local||now-op.start<90000) && error!==board.priorError;
    return describe(op,now,!!pending,changedError?safeText(error):'',!!node.bmPowerStale);
  }

  // Keep the Ironic terminal event as the power boundary for grouping, even
  // when the OS starts much later. A still-powered host can be shutting down.
  function bootProgress(op,now){
    const {start,accepted,boot={}}=op;
    const afterRequest=value=>{
      const at=typeof value==='string'?Date.parse(value):NaN;
      return at>=accepted && at<=now+5000 ? at : null;
    };
    const shutdown=afterRequest(boot.shutdown_at);
    const listen=afterRequest(boot.ssh_listen_at);
    const multi=afterRequest(boot.multi_user_at);
    const offline=afterRequest(boot.unavailable_at);
    const online=afterRequest(boot.ssh_observed_at);
    const verified=boot.status==='verified' && listen && multi &&
      (!shutdown||shutdown<Math.min(listen,multi));
    const observed=boot.status==='observed' && offline && online>offline;
    const elapsed=Math.max(0,now-start);
    const waiting=elapsed<bootWindow && boot.status!=='timeout';
    const rows=op.rows.map(row=>row.phase!=='success'?row:{...row,phase:'power',
      label:'Ironic 读取到电源开启',
      desc:'电源确认用时 '+shortDuration(row.at-start)+'。这一读数无法确认操作系统已经启动。'});
    const log=(at,phase,label,source,desc)=>{
      if(at)rows.push({at,phase,label,source,desc,archived:true});
    };
    const state={step:3,rows,finishAt:null};
    if(verified){
      log(shutdown,'shutdown','旧系统进入关机流程','systemd','旧启动周期写入关机日志。');
      log(listen,'listen','新系统 SSH 开始监听','sshd',
        '距请求 '+shortDuration(listen-start)+'。服务已监听端口，未测试远程登录。');
      log(multi,'success','新系统进入多用户模式','systemd',
        '达到 multi-user.target，距请求 '+shortDuration(multi-start)+'。');
      Object.assign(state,{status:'done',step:4,stage:'已进入多用户模式',ms:multi-start,finishAt:multi,
        clock:'总耗时 '+shortDuration(multi-start),
        hint:'从提交请求计至新系统进入多用户模式。SSH 在 '+timestamp(listen)+' 开始监听，登录和业务可用性未验证。'});
    }else{
      log(offline,'offline','SSH 暂不可达','管控端','从管控端观测到 SSH 连接中断。');
      if(observed){
        log(online,'online','SSH 恢复可达','管控端','距请求 '+shortDuration(online-start)+'，未验证登录。');
        Object.assign(state,{status:'unknown',stage:'系统启动待核实',ms:online-start,finishAt:online,
          clock:'至 SSH 恢复 '+shortDuration(online-start),
          hint:'已观测到 SSH 中断后恢复，缺少新启动周期的系统日志，无法确认整机启动耗时。'});
      }else if(waiting){
        Object.assign(state,{status:'busy',ms:elapsed,stage:'等待系统启动证据',
          clock:'已等待 '+duration(elapsed),
          hint:(offline?'SSH 当前不可达。':'已读取电源状态。')+'系统启动尚未核实，将从提交请求起持续核对 10 分钟。'});
      }else{
        Object.assign(state,{status:'unknown',ms:null,stage:'系统启动待核实',
          clock:'总耗时未知',hint:'未取得新系统的启动记录。请核对带外控制台或系统日志，避免重复操作。'});
      }
    }
    rows.sort((a,b)=>a.at-b.at);
    return state;
  }
  function describe(op,now,pending=false,error='',stale=false){
    const {action,rows,start,end}=op,latest=rows[rows.length-1];
    const phase=latest?.phase;
    const ms=Math.max(0,(end||now)-start);
    const title=names[action]||'电源操作';
    const ack=rows.some(x=>x.phase==='ack');
    const sent=rows.some(x=>x.phase==='sent');
    const conflict=rows.some(x=>x.phase==='warning'&&/400|409/.test(x.label+' '+x.desc));
    const off=action && expected(action)==='power off';
    const blocked=phase==='failed'||phase==='rejected'||!!error;
    const success=phase==='success' && !blocked;
    const caution=success && isReboot(action) && conflict && !ack;
    if(success && startsOS(action)){
      const boot=bootProgress(op,now);
      if(!caution)return {...op,title,...boot};
      return {...op,title,rows:boot.rows.filter(row=>row.phase!=='success'),step:2,finishAt:null,
        status:'unknown',ms:null,stage:'重启结果待确认',clock:'总耗时未知',
        hint:'带外返回冲突，当前通电状态不能证明重启完成。'};
    }
    const unknown=!end && !pending && !blocked && (phase==='uncertain'||ms>(startsOS(action)?bootWindow:90000));
    const status=blocked?'fail':unknown?'unknown':success?'done':'busy';
    const stage=blocked?'操作失败':success?'电源已确认':unknown?'结果待核对':
      phase==='warning'?'等待后续结果':ack?'等待电源确认':sent?'等待带外应答':
      op.observed?'等待电源确认':pending?'正在执行':'等待执行记录';
    const hint=error||(
      blocked?latest.desc||latest.label:
      success?off?'Ironic 已确认设备断电。':'Ironic 已确认上电。操作系统和 SSH 是否就绪尚未验证。':
      unknown?'暂无本次操作的完成凭据。请核对带外控制台与运行日志，避免重复提交。':
      stale?'节点状态同步中断，正在重试。':
      ms>=90000?'等待时间较长，仍在自动核对。可检查带外控制台和运行日志，避免重复提交。':
      phase==='warning'?latest.desc||latest.label:
      ack?isReboot(action)?'带外已应答，等待 Ironic 确认重启结果。':
        off?'带外已应答，等待设备断电。':'带外已应答，等待设备上电。':
      sent?'已发送带外指令，等待 BMC 响应。':
      op.observed?'已检测到电源任务，正在核对本次操作日志。':'请求已受理，正在等待管控服务执行。');
    const clock=end?'耗时 '+shortDuration(ms):blocked?'见最近错误':unknown?'结果未确认':
      (op.observed?'已观察 ':'已等待 ')+duration(ms);
    const accepted=rows.some(x=>x.phase==='accepted');
    return {...op,title,status,stage,hint,clock,ms,finishAt:end,step:success?3:ack?2:sent||pending||accepted?1:0};
  }

  // Independent authenticated reads: a delayed archive cannot stall the live
  // progress display, and an unavailable collector cannot hide stored history.
  function useBoard(uuid){
    const b=boardFor(uuid),[,redraw]=deployReact.useReducer(n=>n+1,0);
    deployReact.useEffect(()=>{
      clearTimeout(b.dispose);
      b.listeners.add(redraw);
      return ()=>{
        b.listeners.delete(redraw);
        if(!b.listeners.size)b.dispose=setTimeout(()=>{
          if(!b.listeners.size&&boards.get(uuid)===b)boards.delete(uuid);
        },60000);
      };
    },[b]);
    return b;
  }
  function useProgressFeed(board,node){
    const current=deployReact.useRef(node);current.current=node;
    deployReact.useEffect(()=>{
      let live=true,timer,busy=false,again=false,failures=0,tick,archiving=false;
      const active=()=>{
        if(current.current.target_power_state)return true;
        const now=Date.now(),receipt=board.receipt,op=board.history[0];
        if(receipt&&receipt.phase!=='rejected'&&now-receipt.at<(startsOS(receipt.action)?bootWindow:90000))
          return true;
        if(!op||now-op.start>=(startsOS(op.action)?bootWindow:90000))return false;
        return !op.end||describe(op,now).status==='busy';
      };
      function schedule(delay){
        clearTimeout(timer);
        if(live&&!document.hidden)timer=setTimeout(read,delay);
      }
      async function archivePage(before){
        if(!live||document.hidden||(before?board.moreBusy:archiving))return;
        if(before){
          board.moreBusy=true;board.moreIssue='';board.publish();
        }else archiving=true;
        try{
          const doc=await window.readPowerHistory(current.current.uuid,before);
          if(!live)return;
          acceptArchive(board,current.current,doc,before);
        }catch(e){
          if(!live)return;
          const denied=[401,403].includes(e?.status);
          if(denied){
            board.archive.clear();board.boots.clear();board.archiveAt=0;board.next=null;board.paged=false;
            rebuild(board,current.current);
          }
          if(before)board.moreIssue='更早记录加载失败，请重试。';
          if(!before||denied)board.archiveIssue=denied?'暂无历史日志权限，请核对登录状态。':
            '历史归档暂时不可用，正在重试。';
        }finally{
          if(before)board.moreBusy=false;
          else archiving=false;
          if(live)board.publish();
        }
      }
      const older=()=>{if(board.next)archivePage(board.next);};
      async function read(){
        if(!live||document.hidden)return;
        archivePage();
        if(busy){again=true;return;}
        busy=true;
        clearTimeout(timer);
        try{
          const doc=await window.readBaremetalEvents();
          if(!live)return;
          if(!Array.isArray(doc?.events)||!Number.isFinite(Date.parse(doc.generated_at)))throw Error();
          const ts=Date.parse(doc.generated_at);
          if(ts>=board.liveAt){
            board.realtime=facts(doc,current.current,false);
            board.liveAt=ts;
            rebuild(board,current.current);
          }
          failures=0;
          board.issue=Date.now()-ts>30000?'实时日志采集有延迟，显示最近一次记录。':'';
        }catch(e){
          if(!live)return;
          failures++;
          const denied=[401,403].includes(e?.status);
          if(denied){board.realtime.clear();board.liveAt=0;rebuild(board,current.current);}
          board.issue=denied?'暂无实时日志权限，请核对登录状态。':'实时日志同步中断，正在自动重试。';
        }finally{
          busy=false;
          if(live){
            board.publish();
            schedule(again?250:failures?Math.min(30000,2000*2**failures):active()?2500:board.open?10000:30000);
            again=false;
          }
        }
      }
      function visibility(){clearTimeout(timer);if(!document.hidden)read();}
      board.read=read;board.older=older;
      document.addEventListener('visibilitychange',visibility);
      tick=setInterval(()=>{if(!document.hidden&&active())board.publish();},1000);
      return ()=>{
        live=false;clearInterval(tick);clearTimeout(timer);
        document.removeEventListener('visibilitychange',visibility);
        if(board.read===read)delete board.read;
        if(board.older===older)delete board.older;
        // Skyline replaces the header on tab switches and after an action.
        // Keep the board alive until both views have really gone away.
        setTimeout(()=>{if(!board.read)board.open=false;},250);
      };
    },[board]);
    deployReact.useEffect(()=>{
      if(node.target_power_state){
        if(!board.pendingAt)board.pendingAt=Date.now();
        board.sawPending=true;
      }else{
        board.pendingAt=0;
      }
      if(!board.sawPending)board.priorError=node.last_error;
      board.read?.();
    },[board,node.target_power_state,node.power_state]);
  }
  function Steps({op}){
    const labels=startsOS(op.action)?['请求受理','带外执行','电源读数','系统启动']:['请求受理','带外执行','电源确认'];
    return el('ol',{className:'bp-steps','aria-label':'电源操作步骤'},...labels.map((label,i)=>{
      const state=i<op.step?'done':i>op.step?'waiting':op.status;
      const isDone=state==='done';
      return el('li',{key:label,className:state,'aria-current':!isDone&&i===op.step?'step':undefined},
        el('span',{'aria-hidden':true},isDone?'✓':state==='fail'?'!':i+1),label);
    }));
  }
  function PowerDrawer({board,node,op}){
    const ref=deployReact.useRef(null);
    const [selected,select]=deployReact.useState('');
    const close=()=>{if(ref.current?.isConnected)board.toggle(false);};
    deployReact.useEffect(()=>{
      const dialog=ref.current,restore=document.body.style.overflow;
      dialog.showModal();document.body.style.overflow='hidden';
      return ()=>{document.body.style.overflow=restore;if(dialog.open)dialog.close();};
    },[]);
    const prior=board.history.filter(p=>p.key!==op?.key);
    const old=selected && prior.find(p=>p.key===selected);
    const shown=old?describe(old,Date.now()):op;
    const viewed=shown?.rows||[];
    const saved=viewed.length>0&&viewed.every(row=>row.archived);
    const count=prior.length+(op?1:0);
    return el('dialog',{className:'bp-drawer',ref,'aria-label':'电源操作日志',onCancel:close,
      onClick:e=>{if(e.target===ref.current && e.clientX<ref.current.getBoundingClientRect().left)close();}},
      el('header',null,el('div',null,el('h2',null,'电源操作日志'),
        el('span',null,node.name||node.uuid,' · ',node.driver==='redfish'?'Redfish':node.driver)),
        el('button',{type:'button','aria-label':'关闭电源日志',onClick:close},'×')),
      el('div',{className:'bp-scroll'},
        el('div',{className:'bp-history'},
          el('strong',null,'操作记录',count?' · 已载入 '+count+' 次':''),
          board.next&&el('button',{type:'button',disabled:!!board.moreBusy,onClick:board.older},
            board.moreBusy?'正在加载…':'加载更早记录')),
        prior.length>0&&el('select',{'aria-label':'选择电源操作',value:old?selected:'',onChange:e=>select(e.target.value)},
          el('option',{value:''},'最新操作 · '+(op?.title||'电源操作')+' · '+phTime(op?.start)),
          ...prior.map(p=>el('option',{key:p.key,value:p.key},phTime(p.start)+' · '+(names[p.action]||'电源操作')))),
        board.moreIssue&&el('div',{className:'bp-alert',role:'status'},board.moreIssue),
        board.archiveIssue&&el('div',{className:'bp-alert',role:'status'},board.archiveIssue),
        board.issue&&el('div',{className:'bp-alert',role:'status'},board.issue),
        node.bmPowerStale&&el('div',{className:'bp-alert'},'节点状态同步暂时中断，正在重试。'),
        shown&&el('section',{className:'bp-card '+shown.status},
          el('div',{className:'bp-caption'},el('strong',null,shown.title),' · ',shown.stage,el('time',null,shown.clock)),
          el(Steps,{op:shown}),
          el('p',null,shown.hint)),
        el('div',{className:'bp-section'},el('strong',null,'操作时间线'),
          el('span',null,shown?dateBJ(shown.start)+' · 北京时间':'北京时间')),
        viewed.length?el('ol',{className:'bp-logs'},...viewed.map((row,i)=>
          el('li',{key:row.phase+'-'+row.at+'-'+i,className:row.phase},
            el('time',null,dateBJ(row.at)!==dateBJ(shown.start)?phTime(row.at):fineTime(row.at)),
            el('div',null,
              el('div',{className:'bp-fact'},el('strong',null,row.label),el('span',null,row.source)),
              row.desc&&el('p',null,row.desc),
              row.id&&el('details',null,el('summary',null,'请求 ID'),el('code',null,row.id))
            )))):el('p',{className:'bp-empty'},shown?'等待本次操作记录。':
              board.issue||board.archiveIssue?'暂未取得电源操作记录。':
              !board.liveAt||!board.archiveAt?'正在读取日志…':'暂无该节点的独立电源操作记录。'),
        !old&&shown?.status==='busy'&&el('div',{className:'bp-next'},shown.stage,' · 自动更新')),
      el('footer',null,el('span',null,
        saved?'本次日志已归档':viewed.length?(board.archiveIssue?'归档状态待核对':'等待归档'):'电源操作日志',
        board.received?' · 更新于 '+timestamp(board.received):''),
        el('button',{type:'button',onClick:()=>{close();setTimeout(()=>window.openBaremetalLogs(node.name||node.uuid),0);}},'全部运行日志 ↗')));
  }
  function PowerHeader({node}){
    const board=useBoard(node.uuid);
    useProgressFeed(board,node);
    const op=reconcile(board,node,Date.now());
    return el(deployReact.Fragment,null,
      el('button',{className:'bp-open header',type:'button','aria-haspopup':'dialog',
        title:'查看电源操作进度与日志',onClick:()=>board.toggle(true)},
        powerPill(node.power_state,node,op?.action),
        el('span',{className:'bp-link'},op?.status==='busy'?op.clock+' ›':'电源日志')),
      board.open&&el(PowerDrawer,{board,node,op}));
  }
  function PowerRow({node}){
    const board=useBoard(node.uuid);
    const op=reconcile(board,node,Date.now());
    const live=op?.status==='busy';
    const short=op?.rows[op.rows.length-1];
    return el('div',{className:'bp-row'},
      el('button',{className:'bp-open',type:'button','aria-haspopup':'dialog',onClick:()=>board.toggle(true)},
        powerPill(node.power_state,node,op?.action),el('span',{className:'bp-link'},live?'查看进度与日志':'查看电源日志')),
      op&&el('div',{className:'bp-mini '+op.status},
        el('div',{className:'bp-caption'},el('strong',null,op.title+' · '+op.stage),
          el('time',null,op.clock)),
        (live||startsOS(op.action))&&el(Steps,{op}),
        live&&short&&el('div',{className:'bp-event'},timestamp(short.at)+'  '+short.label),
        !live&&op.finishAt&&el('div',{className:'bp-event'},phTime(op.finishAt)+' · 北京时间'),
        el('div',{role:'status'},op.hint)),
      board.issue&&el('div',{className:'bp-alert'},board.issue),
      board.archiveIssue&&el('div',{className:'bp-alert'},board.archiveIssue));
  }
  a.powerBadge=(value,node,placement)=>{
    if(node?.uuid && (placement==='header'||placement==='bmc'))
      return el(placement==='header'?PowerHeader:PowerRow,{node,key:node.uuid});
    const receipt=boards.get(node?.uuid)?.receipt;
    const badge=powerPill(value,node,receipt&&Date.now()-receipt.at<90000?receipt.action:'');
    if(!node?.target_power_state||!node.uuid)return badge;
    return el(r(201).Link,{to:'/compute/baremetal-node-admin/detail/'+node.uuid,
      title:'查看电源操作进度与日志',onClick:event=>event.stopPropagation()},badge);
  };
})();
