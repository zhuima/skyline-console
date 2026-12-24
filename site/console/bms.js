function baremetalPage(React,Link,api){
  const h=React.createElement;
  const btn=(name,click,kind='',disabled=false,extra={})=>h('button',{type:'button',onClick:click,
    className:'bs-btn '+kind,disabled,...extra},name);
  const names={on:'开机',off:'关机',reboot:'重启',release:'释放',rebuild:'原机重建',create:'创建裸金属实例'};
  const destructive=action=>['release','rebuild'].includes(action);
  const statuses={ACTIVE:'运行中',BUILD:'创建中',ERROR:'错误',REBUILD:'重建中',SHUTOFF:'已关机',
    REBOOT:'重启中',HARD_REBOOT:'强制重启中',DELETED:'已释放',SOFT_DELETED:'回收中'};
  const tasks={scheduling:'正在调度',networking:'正在绑定网络',spawning:'部署中',block_device_mapping:'正在准备磁盘',
    rebooting:'重启中',reboot_started:'重启中',reboot_pending:'等待重启',powering_on:'开机中',
    powering_off:'关机中',rebuilding:'重建中',deleting:'释放中'};
  const taskName=t=>tasks[t]||t;
  const state=s=>s.status==='ERROR'?statuses.ERROR:taskName(s['OS-EXT-STS:task_state'])||statuses[s.status]||s.status;
  const provisioning={available:'可部署',manageable:'已纳管',active:'部署完成',deploying:'正在部署',
    'deploy failed':'部署失败','wait call-back':'等待装机程序回连',cleaning:'正在清理','clean wait':'等待清理回调',deleting:'正在释放'};
  const deploySteps={write_image:'写入系统镜像',prepare_instance_boot:'配置本地启动',tear_down_agent:'退出装机环境',
    switch_to_tenant_network:'切换网络',boot_instance:'启动新系统'};
  function nodeStage(node){
    const value=node.provision_state;
    const step=node.deploy_step?.step?.replace(/^deploy[.]/,'');
    if(['deploying','wait call-back','deploy wait'].includes(value)){
      if(Object.hasOwn(deploySteps,step))return deploySteps[step];
      if(value!=='deploying')return step&&step!=='deploy'?'等待部署步骤回调':'等待装机程序回连';
    }
    return provisioning[value]||value;
  }
  const power={'power on':'已开机','power off':'已关机'};
  const operations={create:'创建实例',rebuild:'原机重建',reboot:'重启',start:'开机',stop:'关机',delete:'释放'};
  const tone=s=>s.status==='ERROR'?'bad':s['OS-EXT-STS:task_state']?'busy':s.status==='ACTIVE'?'ok':s.status==='SHUTOFF'?'':'busy';
  const address=s=>Object.values(s?.addresses||{}).flat().map(x=>x.addr).join(' · ')||'—';
  function timestamp(t){
    if(!t)return NaN;
    // Some Nova deployments omit the UTC offset on action timestamps.
    return new Date(typeof t==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?$/.test(t)?t+'Z':t).valueOf();
  }
  function stamp(t){
    const value=timestamp(t);
    return Number.isFinite(value)?new Date(value).toLocaleString('zh-CN',{hour12:false}):'—';
  }
  function duration(start,end){
    const ms=timestamp(end)-timestamp(start);
    if(!Number.isFinite(ms)||ms<0)return '';
    const seconds=Math.round(ms/1000);
    return seconds>=60?Math.floor(seconds/60)+' 分 '+seconds%60+' 秒':seconds+' 秒';
  }
  const stepTitles={rebuild_server:'提交重建请求',compute_rebuild_instance:'执行整机重建',
    compute__do_build_and_run_instance:'创建并部署实例',compute_reboot_instance:'执行重启',
    compute_start_instance:'执行开机',compute_stop_instance:'执行关机',compute_terminate_instance:'释放实例',
    scheduler_select_destinations:'选择计算节点',conductor_build_instances:'准备创建实例'};
  const stepTitle=name=>Object.hasOwn(stepTitles,name)?stepTitles[name]:name;
  const badge=state=>h('span',{className:'bs-status '+({failed:'bad',ok:'ok',pending:'busy'}[state]||'')},
    {failed:'失败',ok:'成功',pending:'进行中',unknown:'待核实'}[state]);
  const meta=(label,value)=>h('div',{key:label},h('dt',null,label),h('dd',null,value??'—'));
  const emptyForm=()=>({name:'',key:'',flavor:'',image:'',network:'',init:'#cloud-config\ntimezone: Asia/Shanghai\ndisable_root: true\nssh_pwauth: false\n'});
  const choice=(items,id)=>items?.find(i=>i.id===id);
  const title=f=>f.name+' · '+f.vcpus+' 核 / '+(f.ram/1024)+' GiB / '+f.disk+' GiB';
  const scopes={physical:'物理整机',lab:'虚拟实验'};
  const createLabel=scope=>scope==='lab'?'创建实验实例':names.create;
  const cleaning=node=>node?.automated_clean===false?'自动清理已关闭，释放后数据可能保留，请核验所有磁盘再分配。':
    node?.automated_clean===true?'自动清理已启用，系统盘和数据盘均有被擦除的风险。':'清理策略待核实，请先确认所有磁盘的处理方式。';
  const msg=e=>api.message(e);
  const sort=(a,b)=>String(b.created).localeCompare(String(a.created));
  function status(s){return h('span',{className:'bs-status '+tone(s),title:[s.status,s['OS-EXT-STS:task_state']].filter(Boolean).join(' · ')},state(s));}
  function label(key,desc,child,note){
    return h('label',{className:'bs-field',key},h('b',null,desc),child,note&&h('small',null,note));
  }
  function warning(text){return text?h('div',{role:'alert',className:'bs-warn'},text):null;}
  return class BmsPage extends React.Component {
    constructor(props){
      super(props);
      this.state={scope:'physical',servers:null,flavors:null,options:null,all:false,filter:'',phase:'',detail:null,action:'',
        busy:false,saving:false,error:'',issue:'',notice:'',receipt:'',form:emptyForm(),confirm:'',ack:false};
      this.onVisible=()=>{if(!document.hidden)this.refresh();};
      this.close=this.close.bind(this);
    }
    componentDidMount(){
      this.running=true;
      this.refresh();
      document.addEventListener('visibilitychange',this.onVisible);
      this.timer=setInterval(this.onVisible,10000);
    }
    componentWillUnmount(){
      this.running=false;
      clearInterval(this.timer);
      document.removeEventListener('visibilitychange',this.onVisible);
      this.load?.abort();
      this.dialog?.close?.();
    }
    async session(signal){
      const p=await api.profile(signal);
      if(this.sessionID&&this.sessionID!==p.project.id+':'+p.user?.id)throw {status:401};
      this.sessionID=p.project.id+':'+p.user?.id;
      return {p,client:api.connect(p,signal)};
    }
    async refresh(manual=false){
      if(!this.running||this.state.saving||this.state.phase==='create'||this.state.phase==='review'||this.state.action)return;
      if(this.load&&!manual)return;
      this.load?.abort();
      const ctrl=this.load=new AbortController();
      const deadline=setTimeout(()=>ctrl.abort(),16000);
      const live=()=>this.running&&this.load===ctrl;
      const focus=this.state.focus;
      this.setState({busy:true});
      try{
        const {p,client}=await this.session(ctrl.signal);
        if(!live())return;
        const {all}=this.state;
        const [servers,flavors]=await Promise.all([client.servers(all),client.flavors().catch(()=>null)]);
        if(!live())return;
        this.setState({servers:servers.sort(sort),flavors,admin:api.admin(p),write:api.writable(p),
          project:p.project,updated:Date.now(),error:'',all:api.admin(p)&&all});
        if(focus){
          const server=await client.detail(focus);
          if(api.serverScope(server)!==this.state.scope){
            if(live()&&this.state.focus===focus)this.setState({phase:'',focus:null,detail:null,notice:'实例类型已变更，请刷新清单重新确认。'});
            return;
          }
          const [events,node,originalImage]=await Promise.all([client.history(focus).catch(()=>null),
            client.node(server).catch(()=>null),client.originalImage(server).catch(()=>null)]);
          if(live()&&this.state.focus===focus){
            this.setState({detail:server,node,events,originalImage,issue:''});
            await this.loadEvents(client,events,()=>live()&&this.state.focus===focus);
          }
        }
      }catch(e){
        if(!live())return;
        if(e.status===401||e.status===403){
          this.setState({servers:null,flavors:null,admin:false,all:false,project:null,write:false,detail:null,phase:'',error:msg(e)});
        }else if(focus&&e.status===404){
          this.setState({phase:'',focus:null,detail:null,notice:'Nova 已查不到该实例，重新分配前仍需确认清理结果。'});
        }else this.setState({[focus?'issue':'error']:msg(e)+' 已保留上次查询结果。'});
      }finally{
        clearTimeout(deadline);
        if(live()){this.load=null;this.setState({busy:false});}
      }
    }
    close(){
      if(this.state.saving)return;
      this.load?.abort();this.load=null;this.check=null;
      this.setState({phase:'',focus:null,detail:null,issue:'',options:null,action:'',busy:false,results:{},
        confirm:'',ack:false,form:emptyForm()},()=>this.refresh(true));
    }
    switchScope(scope){
      if(this.state.phase||this.state.saving||scope===this.state.scope)return;
      this.check=null;
      this.setState({scope,filter:'',notice:'',receipt:'',form:emptyForm(),options:null,
        issue:'',action:'',detail:null,focus:null,node:null,events:null,capacity:null,ack:false,confirm:''});
    }
    details(s){
      if(api.serverScope(s)!==this.state.scope)return;
      this.priority=null;
      this.setState({phase:'detail',focus:s.id,results:{},detail:s,node:null,originalImage:null,issue:'',action:'',events:null},()=>this.refresh(true));
    }
    async prepare(){
      this.load?.abort();
      const ctrl=this.load=new AbortController();
      const deadline=setTimeout(()=>ctrl.abort(),16000);
      const live=()=>this.running&&this.load===ctrl;
      this.setState({phase:'create',options:null,form:emptyForm(),busy:true,capacity:null,issue:'',ack:false,confirm:''});
      try{
        const {client}=await this.session(ctrl.signal);
        const opts=await client.options();
        if(live())this.setState({options:api.scopedOptions(opts,this.state.scope),flavors:opts.flavors});
      }catch(e){if(live())this.setState({issue:msg(e)});}
      finally{clearTimeout(deadline);if(live()){this.load=null;this.setState({busy:false});}}
    }
    async checkFlavor(id){
      const f=choice(this.state.options?.flavors,id);
      const seq=this.check={};
      this.setState({capacity:undefined});
      let capacity=null;
      try{
        if(f&&this.state.admin)capacity=await (await this.session(AbortSignal.timeout(9000))).client.capacity(f);
      }catch(e){if(this.running&&this.check===seq)this.setState({issue:msg(e)});}
      if(this.running&&this.check===seq)this.setState({capacity});
    }
    review(){
      try{
        api.payload(this.state.form,this.state.options);
        this.setState({phase:'review',confirm:'',ack:false,issue:''});
      }catch(e){this.setState({issue:msg(e)});}
    }
    confirmAction(action){
      this.load?.abort();this.load=null;
      this.setState({action,ack:false,confirm:'',busy:false,issue:''});
    }
    async submit(){
      const {form,phase,detail,action,options,confirm,ack}=this.state;
      const create=phase==='review';
      if(this.pending||!this.state.write||(!create&&!action)||!ack||(create&&this.state.admin&&!(this.state.capacity>0))||
        (create&&(!form.name||form.name!==confirm))||(destructive(action)&&confirm!==(detail.name||detail.id)))return;
      this.pending=true;
      this.setState({saving:true,issue:'',notice:'',receipt:''});
      let result;
      try{
        const {client}=await this.session(AbortSignal.timeout(30000));
        result=create?await client.create(form,options):await client.operate(action,detail,confirm,this.state.node,ack);
        if(!this.running)return;
        const id=create?result.data?.server?.id:detail.id;
        const receipt=[id&&'实例 '+id,result.id].filter(Boolean).join(' · ');
        this.setState({notice:(create?createLabel(this.state.scope):names[action])+'请求已受理。'+
          (action==='release'?'请核验回收结果和磁盘数据。':'请跟踪任务状态并核验操作系统。'),receipt});
      }catch(e){
        if(!this.running)return;
        if(!e.status&&!e.user)this.setState({notice:'请求结果未知，请先核对实例和操作日志，避免重复提交。'});
        else this.setState({issue:msg(e)});
      }finally{
        this.pending=false;
        if(this.running)this.setState({saving:false},()=>{if(result||!this.state.issue)this.close();});
      }
    }
    renderForm(){
      const {form,options:o,capacity,project,busy,admin,scope}=this.state;
      const lab=scope==='lab';
      if(!o)return h('div',{className:'bs-empty'},busy?'正在读取当前项目的整机规格、镜像、网络和密钥…':
        btn('重新读取',()=>this.prepare()));
      const change=key=>ev=>{
        const value=ev.target.value;
        this.setState({form:{...form,[key]:value},issue:''});
        if(key==='flavor')this.checkFlavor(value);
      };
      const select=(key,desc,list,empty,note,fmt=i=>i.name)=>{
        const id=i=>key==='key'?i.name:i.id;
        return label(key,desc,h('select',{value:form[key],onChange:change(key),disabled:!list.length,required:true},
          h('option',{value:''},list.length?'请选择'+desc:'暂无可用选项'),
          list.map(i=>h('option',{key:id(i),value:id(i)},fmt(i)))),!list.length?warning(empty):note);
      };
      const f=choice(o.flavors,form.flavor);
      return h(React.Fragment,null,
        h('div',{className:lab?'bs-lab':'bs-hint'},'当前项目 · '+project.name+'　'+
          (lab?'使用虚拟硬件模拟整机，提交后会写入实验盘。':'Nova 按规格调度一台物理服务器，提交后会写入系统盘。')),
        label('name','实例名称',h('input',{value:form.name,maxLength:63,onChange:change('name'),placeholder:'例如 training-01',autoComplete:'off'})),
        select('flavor',lab?'实验规格':'整机规格',o.flavors,'当前项目没有可选的'+scopes[scope]+'规格，请检查规格授权和资源类别。',
          f&&(api.resource(f)+' · '+(capacity===undefined?'正在核对库存':capacity===null?
           (admin?'无法核对库存，请稍后重试':'提交时由 Nova 调度'):'Placement 匹配 '+capacity+' 台，未预占')),title),
        select('image','系统镜像',o.images,'没有适用于'+scopes[scope]+'的系统镜像，请检查 Glance 镜像授权和 bms_scope 属性。',
          lab?'仅显示实验镜像和未标注用途的旧版整机镜像。':'仅显示已标注用于物理整机的镜像，请核实存储和网卡驱动。',i=>i.name+' · '+i.disk_format),
        select('network',lab?'实验网络':'业务网络',o.networks,'没有可用的'+scopes[scope]+'网络，请核对网络授权和子网。',
          lab?'仅限实验网络，不分配公网 IP。':'请核对物理网口、地址分配和登录路径。'),
        select('key','SSH 密钥对',o.keys,'请先在「计算服务 → SSH 密钥对」导入公钥。',
          h('span',null,'使用镜像默认用户及对应私钥登录。',h(Link,{to:'/compute/keypair'},'管理密钥对'))),
        h('details',null,h('summary',null,'系统初始化 · ConfigDrive / cloud-init'),
          label('init','用户数据',h('textarea',{rows:6,value:form.init,onChange:change('init'),spellCheck:false}),
            '请使用适配镜像的 #cloud-config。脚本可修改磁盘和系统账号，禁止填写密码或私钥。')),
        capacity===0&&warning('当前规格没有可用整机，请检查库存和资源上报。'));
    }
    renderReview(){
      const {form:f,options:o,project,capacity,admin}=this.state;
      const flavor=choice(o.flavors,f.flavor);
      return h(React.Fragment,null,
        warning(this.state.scope==='lab'?'虚拟实验会写入实验盘，释放时可能擦除实验盘数据。':
          'Ironic 将覆盖所选规格对应物理服务器的系统盘。请先核实备份及数据盘处理策略。释放实例后需另行核验磁盘数据。'),
        h('dl',{className:'bs-meta'},meta('资源类型',scopes[this.state.scope]),meta('项目',project.name),meta('实例名称',f.name),meta('规格',title(flavor)),
          meta('镜像',choice(o.images,f.image).name),meta('网络',choice(o.networks,f.network).name),meta('密钥对',f.key)),
        h('details',null,h('summary',null,'核对初始化内容'),h('pre',null,f.init)),
        admin&&!(capacity>0)?warning(capacity===0?'当前规格没有可用库存，暂不能提交。':'库存尚未核实，暂不能提交。请返回重新选择规格。'):
          this.confirmation(f.name,this.state.scope==='lab'?'我已确认允许写入虚拟实验盘。':'我已核实业务和备份，允许覆盖物理服务器的系统盘。'));
    }
    confirmation(name,note){
      const {ack,confirm,saving}=this.state;
      return h(React.Fragment,null,
        name&&label('confirm','输入完整实例名称 '+name,h('input',{value:confirm,onChange:e=>this.setState({confirm:e.target.value}),
          disabled:saving,autoComplete:'off'})),
        h('label',{className:'bs-agree'},h('input',{type:'checkbox',checked:ack,disabled:saving,
          onChange:e=>this.setState({ack:e.target.checked})}),note));
    }
    async loadEvents(client,rows,live){
      if(!rows?.length)return;
      // Use bounded reads, never one request per row on every polling tick.
      const saved=this.state.results||{};
      const priority=rows.find(e=>e.request_id===this.priority);
      this.priority=null;
      const failure=rows.find(e=>e.failed);
      const later=failure&&rows.find(e=>e.action===failure.action&&e.start_time>failure.start_time);
      const targets=new Set([priority,rows[0],failure,later,...rows.slice(0,4)].filter(Boolean));
      const pending=[...targets].filter(e=>{
        const prev=saved[e.request_id];
        return e===priority||!prev||prev.version!==e.updated_at||prev.state==='pending';
      }).slice(0,4);
      await Promise.all(pending.map(async row=>{
        let result;
        try{result=await client.actionDetail(row);}
        catch(err){
          if(err.name==='AbortError')return;
          result={state:row.failed?'failed':'unknown',steps:[],unavailable:
            err.status===403?'当前账号无权查看步骤。':err.status===404?'Nova 已无法提供该请求的步骤。':'步骤获取失败，请重新读取。'};
        }
        if(live())this.setState(prev=>({results:{...prev.results,[row.request_id]:{...result,version:row.updated_at}}}));
      }));
    }
    renderEvent(row,rows){
      const lookup=e=>{
        const item=this.state.results?.[e.request_id];
        return item?.version===e.updated_at?item:null;
      };
      const entry=lookup(row);
      const result=entry?.state||(row.failed?'failed':'unknown');
      const failed=result==='failed';
      const steps=entry?.steps||[];
      const broken=steps.find(x=>x.result==='failed');
      const later=failed&&rows.find(e=>e.action===row.action&&e.start_time>row.start_time&&lookup(e)?.state==='ok');
      const reason=entry?.reason||row.reason;
      const elapsed=duration(row.start_time,entry?.end);
      const show=()=>{this.priority=row.request_id;this.refresh(true);};
      const fetchable=!entry||entry.unavailable;
      return h('li',{key:row.request_id,className:'bs-entry '+result},
        h('div',{className:'bs-entry-title'},h('b',{title:row.action},operations[row.action]||row.action),
          h('time',null,stamp(row.start_time)),elapsed&&h('span',null,elapsed),badge(result)),
        failed&&h('div',{className:'bs-cause'},
          h('strong',null,broken?stepTitle(broken.name)+'失败':'此次操作失败'),
          h('div',null,reason||'未获得具体原因。请按下方请求 ID 查询 Nova 日志。'),
          later&&h('div',{className:'bs-followup'},'后续'+(operations[row.action]||row.action)+'已成功 · '+stamp(later.start_time)+' 发起')),
        entry?.unavailable&&h('small',null,entry.unavailable),
        steps.length?h('details',null,
          h('summary',null,'查看步骤（'+steps.length+'）'),
          steps.map((e,i)=>h('div',{className:'bs-step',key:i},
            h('div',{className:'bs-entry-title'},h('b',null,stepTitle(e.name)),badge(e.result)),
            h('small',null,e.name),
            h('small',null,stamp(e.start),' 至 ',e.end?stamp(e.end):'尚未结束')))):
          fetchable?btn(entry?'重新读取步骤':'查看步骤',show,'link',this.state.busy):
          h('small',null,'Nova 未返回可见的步骤明细。'),
        h('small',{className:'bs-request'},'请求 ID ',h('code',null,row.request_id)));
    }
    renderDetails(){
      const {detail:s,node,project,events,action,write,originalImage}=this.state;
      const img=originalImage?.id===s.image?.id?originalImage:null;
      const available=api.actions(s);
      if(this.state.admin&&img?.allowed&&api.canRebuild(s,node,project.id))available.splice(-1,0,'rebuild');
      if(action==='rebuild')return h(React.Fragment,null,
        h('h3',null,'原机重建 · '+(s.name||s.id)),
        warning('原机重建将中断业务并重新写入系统盘。其他磁盘也可能受部署步骤或初始化脚本影响，无法保证数据保留。'),
        h('dl',{className:'bs-meta'},meta('当前项目',project.name),meta('实例 ID',s.id),
          meta('原机',node?.name),meta('节点 ID',node?.uuid),meta('原镜像 ID',s.image?.id),meta('沿用 SSH 密钥',s.key_name)),
        h('p',null,'通过 Nova 在原节点重装，沿用实例 ID、镜像和原有密钥。完成后仍需验证系统初始化、网络和 SSH。'),
        this.confirmation(s.name||s.id,'我已核对原机、确认业务已停并完成备份，授权重建并写盘。'));
      if(action)return h(React.Fragment,null,
        h('h3',null,names[action]+' · '+s.name),
        h('p',null,'实例 ID　'+s.id),h('p',null,'项目 ID　'+s.tenant_id),
        warning(action==='release'?'释放会删除实例，请先迁移业务并核验备份。'+cleaning(node):
          action==='on'?'确认允许恢复供电及启动业务。':'操作将中断业务。Nova 的电源行为取决于底层驱动，操作前请先保存数据。'),
        this.confirmation(action==='release'?s.name||s.id:null,'我已核对项目和目标，确认执行'+names[action]+'。'));
      return h(React.Fragment,null,
        h('div',{className:'bs-bar'},h('h3',null,s.name||s.id),status(s)),
        h('dl',{className:'bs-meta'},meta('资源类型',scopes[this.state.scope]),meta('实例 ID',s.id),meta('所属项目',s.tenant_id===project.id?project.name:s.tenant_id),
          meta('整机规格',api.flavorName(s.flavor_info||s.flavor)||'—'),meta('内网地址',address(s)),
          img?.name&&meta('系统镜像',img.name),meta('镜像 ID',s.image?.id),
          meta('密钥对',s.key_name),meta('创建时间',stamp(s.created)),meta('最近更新',stamp(s.updated)),
          meta('Nova 状态',s.status),meta('当前任务',taskName(s['OS-EXT-STS:task_state'])||'无')),
        img&&!img.allowed&&warning('原镜像不可用或与当前实例类型不匹配，已禁用原机重建。'),
        s.status==='ERROR'&&warning(api.clean(s.fault?.message)||'Nova 报告错误，请检查调度、网络与部署日志。'),
        node&&h('div',{className:'bs-hint'},
          this.state.scope==='lab'?h('strong',null,'虚拟节点 · '+(node.name||node.uuid)):
            h(Link,{to:'/compute/baremetal-node-admin/detail/'+node.uuid},node.name||node.uuid),
          '　Ironic · '+nodeStage(node)+'　'+(power[node.power_state]||node.power_state||'电源待核对'),
          h('div',null,cleaning(node)),
          node.last_error&&warning(api.clean(node.last_error)||'请在节点详情核实部署异常。')),
        h('p',{className:'bs-muted'},'Nova 显示运行中后，还需单独验证初始化、网络和 SSH 登录。'),
        write&&h('div',{className:'bs-actions'},available.map(key=>btn(names[key],()=>this.confirmAction(key),destructive(key)?'danger':'',false,{key}))),
        write&&h('p',{className:'bs-muted'},available.includes('rebuild')?'原机重建会覆盖系统盘，请先核对镜像与数据备份。':
          this.state.admin&&s.image?.id&&!img?'尚未核实原镜像，暂不可重建。':
          '原机重建限管理员在当前项目操作。需确认整机绑定、运行中、无挂卷、无任务，镜像和密钥信息完整。'),
        h('h3',null,'实例操作记录'),
        h('small',null,'最近 20 条 Nova 操作。耗时截至操作结束，系统登录需单独验证。'),
        events?.length?h('ul',{className:'bs-events'},events.slice(0,20).map(e=>this.renderEvent(e,events))):
          h('span',{className:'bs-muted'},events?'暂无记录':'暂未获取操作记录'));
    }
    renderDialog(){
      const {phase,action,saving,ack,confirm,detail,form,options,capacity,issue,write}=this.state;
      if(!phase)return null;
      const target=phase==='review'?form.name:destructive(action)?detail.name||detail.id:'';
      const reviewable=write&&options&&form.name&&form.flavor&&form.network&&form.key&&form.image;
      const back=phase==='review'?()=>this.setState({phase:'create',confirm:'',ack:false,issue:''}):
        action?()=>this.setState({action:'',confirm:'',ack:false,issue:''},()=>this.refresh(true)):this.close;
      return h('dialog',{className:'bs-drawer','aria-labelledby':'bs-title',ref:d=>{this.dialog=d;if(d&&!d.open)d.showModal();},
        onCancel:e=>{e.preventDefault();this.close();}},
        h('header',null,h('h2',{id:'bs-title'},phase==='create'?createLabel(this.state.scope):phase==='review'?'确认开通':this.state.scope==='lab'?'实验实例详情':'裸金属实例详情'),
          btn('×',this.close,'link',saving,{'aria-label':'关闭'})),
        h('section',{key:phase+action},phase==='create'?this.renderForm():phase==='review'?this.renderReview():this.renderDetails()),
        warning(issue),
        h('footer',null,btn(back===this.close?'关闭':'返回',back,'',saving),
          phase==='create'?btn('下一步，核对配置',()=>this.review(),'primary',!reviewable):
          (action||phase==='review')&&btn(saving?'提交中…':'确认'+(action?names[action]:'创建并写盘'),
            ()=>this.submit(),destructive(action)?'danger':'primary',saving||!ack||!!target&&confirm!==target||phase==='review'&&this.state.admin&&!(capacity>0))));
    }
    render(){
      const {scope,filter,all,admin,write,error,notice,receipt,project,updated,busy}=this.state;
      const lab=scope==='lab';
      const servers=this.state.servers?.filter(s=>api.serverScope(s)===scope);
      const flavors=this.state.flavors?.filter(f=>api.flavorScope(f)===scope);
      const query=filter.trim().toLowerCase();
      const rows=(servers||[]).filter(s=>[s.name,s.id,api.flavorName(s.flavor_info||s.flavor),s.tenant_id,address(s),state(s)].join(' ').toLowerCase().includes(query));
      const metric=(title,val)=>h('div',null,h('span',null,title),h('strong',null,val??'—'));
      const canCreate=write&&project&&!error&&flavors?.length>0;
      return h('main',{id:'bms-page','data-scope':scope},
        h('div',{className:'bs-bar'},h('h1',null,'裸金属实例 BMS'),
          h('div',{className:'bs-actions'},h('small',null,(updated?stamp(updated)+' · ':'')+'每 10 秒刷新'),
           btn(busy?'读取中…':'刷新',()=>this.refresh(true),'',busy),
           btn(createLabel(scope),()=>this.prepare(),'primary',!canCreate))),
        h('div',{className:'bs-switch',role:'group','aria-label':'实例资源类型'},
          Object.entries(scopes).map(([id,label])=>btn(label,()=>this.switchScope(id),'',false,
            {key:id,'aria-pressed':scope===id}))),
        h('div',{className:'bs-metrics'},metric(lab?'实验实例总数':'裸金属实例总数',servers?.length),
          metric('运行中',servers?.filter(s=>s.status==='ACTIVE'&&!s['OS-EXT-STS:task_state']).length),
          metric('异常',servers?.filter(s=>s.status==='ERROR').length),metric(lab?'当前项目实验规格':'当前项目整机规格',flavors?.length)),
        warning(error),
        notice&&h('div',{className:'bs-hint',role:'status'},notice,h('small',null,receipt)),
        h('div',{className:lab?'bs-lab':'bs-hint'},
          h('strong',null,lab?'虚拟实验':'物理整机'),'　',
          lab?'使用虚拟硬件模拟整机。创建会写入实验盘。':'每个实例独占一台物理服务器。仅登记硬件或独立装机不会生成实例。',
          h('span',{className:'bs-project'},'当前项目 · '+(project?.name||'读取中…')),
          project&&!write&&h('div',null,'当前账号仅可查看。'),
          project&&write&&!error&&(!flavors||!flavors.length)&&h('div',null,
            flavors?'当前项目尚无可用的'+scopes[scope]+'规格，请核实规格配置及授权。':'暂时无法读取规格，请刷新后再试。')),
        h('section',{className:'bs-card'},
          h('div',{className:'bs-bar'},
            admin?h('div',{className:'bs-tabs'},[false,true].map(global=>btn(global?'全部项目':'当前项目',
              ()=>this.setState({all:global,servers:null,error:''},()=>this.refresh(true)),all===global?'chosen':'',false,
              {key:String(global),'aria-pressed':all===global}))):h('b',null,'当前项目'),
            h('input',{type:'search',placeholder:'搜索实例、规格、IP 或状态',value:filter,'aria-label':'搜索实例',
              onChange:e=>this.setState({filter:e.target.value})})),
          h('div',{className:'bs-scroll'},h('table',null,
            h('thead',null,h('tr',null,['实例名称 / ID','项目',lab?'实验规格':'整机规格','状态','IP 地址','创建时间','操作'].map(v=>h('th',{key:v},v)))),
            h('tbody',null,rows.map(s=>h('tr',{key:s.id},
              h('td',null,btn(s.name||s.id,()=>this.details(s),'link'),h('small',{title:s.id},s.id)),
              h('td',null,s.tenant_id===project.id?project.name:s.tenant_id),
              h('td',null,api.flavorName(s.flavor_info||s.flavor)||'—'),h('td',null,status(s)),
              h('td',null,address(s)),h('td',null,stamp(s.created)),h('td',null,btn('查看详情',()=>this.details(s),'link'))))))),
          !rows.length&&h('div',{className:'bs-empty'},h('strong',null,!servers?(error?'未取得实例清单':'正在读取实例…'):
            query?'没有符合条件的实例':lab?'暂无实验实例':'暂无裸金属实例'),
            servers&&!query&&canCreate&&h('p',null,'点击右上角「'+createLabel(scope)+'」，核对规格、镜像和网络后再提交。')),
          h('footer',null,servers?'共 '+rows.length+' 条':'等待实例清单',!lab&&admin&&h(Link,{to:'/compute/baremetal-node-admin'},'查看物理服务器 →'))),
        this.renderDialog());
    }
  };
}
