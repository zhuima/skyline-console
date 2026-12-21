const transitions = {
  enroll: ['manage'], manageable: ['provide'], available: ['manage','active'],
  active: ['rebuild','deleted'], 'deploy failed': ['active','rebuild','deleted'],
  'inspect failed': ['manage'], 'clean failed': ['manage'], 'adopt failed': ['manage'],
  'clean wait': ['abort'], 'inspect wait': ['abort'], 'wait call-back': ['deleted'],
  error: ['rebuild','deleted']
};
const labels = {
  manage:'纳入管理（manageable）', provide:'设为可部署（available）',
  active:'部署系统 · 写入系统盘', rebuild:'重装系统 · 覆盖系统盘',
  deleted:'卸载部署 · 可能清除数据', abort:'中止当前任务'
};
// Require an explicit ConfigDrive when rebuilding the configured Ubuntu profiles.
// The list action may omit instance_info, so identify those nodes by UUID.
const managedUbuntuIds=new Set([
  '10000000-0000-4000-8000-000000000002',
  '10000000-0000-4000-8000-000000000003',
  '10000000-0000-4000-8000-000000000004'
]);
function needsFreshDrive(node,target){
  if(target!=='rebuild'||!managedUbuntuIds.has(node.uuid))return false;
  const image=node.instance_info?.image_source;
  return !image||/ubuntu/i.test(String(image).split(/[?#]/)[0]);
}
function readConfigDrive(input,required){
  const missing='请明确填写本次重装的 ConfigDrive，避免沿用上次的公钥。';
  if(!input?.trim()){
    if(required)throw new Error(missing);
    return;
  }
  let data;
  try {data=JSON.parse(input);} catch(_){throw new Error('请输入有效的 ConfigDrive JSON 对象。');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('ConfigDrive 必须是 JSON 对象。');
  if(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/i.test(JSON.stringify(data)))
    throw new Error('ConfigDrive 不可包含私钥。请仅填写获准下发的公钥。');
  if(JSON.stringify(data).includes('REPLACE_WITH_ED25519_PUBLIC_KEY'))
    throw new Error('请先把示例中的 REPLACE_WITH_ED25519_PUBLIC_KEY 替换为完整的 SSH 公钥。');
  if(required&&!['meta_data','network_data','user_data'].some(k=>{
    const part=data[k];
    return typeof part==='string'?k==='user_data'&&part.trim().length>0:
      part&&typeof part==='object'&&!Array.isArray(part)&&Object.keys(part).length>0;
  }))throw new Error(missing);
  return data;
}

const siteHostnames={
  '10000000-0000-4000-8000-000000000002':'example-node-02',
  '10000000-0000-4000-8000-000000000003':'example-node-03',
  '10000000-0000-4000-8000-000000000004':'example-node-04'
};
const isSiteImage=node=>/ubuntu/i.test((node.instance_info?.image_source||'').split(/[?#]/)[0]);
class InstallInputError extends Error {}
function siteUser(name){
  if(typeof name!=='string'||!/^[a-z][a-z0-9_-]{0,31}$/.test(name)||
    /^(root|daemon|bin|sys|sync|games|man|lp|mail|news|uucp|proxy|www-data|backup|list|irc|gnats|nobody|systemd-.*|sshd|messagebus|syslog|pollinate|landscape|lxd|uuidd|tcpdump|tss|usbmux|fwupd.*|skyline-.*)$/.test(name))
    throw new InstallInputError('请使用普通账号，小写字母开头，最多 32 位，可含数字、下划线和短横线。');
  return name;
}
function sitePassword(value){
  if(!globalThis.isSecureContext||!globalThis.crypto?.getRandomValues)
    throw new InstallInputError('设置初始密码请通过 HTTPS 或本机管理隧道访问。');
  if(typeof value!=='string'||Array.from(value).length<12||!value.trim()||/[\0\r\n]/.test(value)||siteCrypt.truncates(value))
    throw new InstallInputError('请使用至少 12 个字符且不超过 72 字节的密码，不可包含换行符。');
}
function siteEdKey(value){
  const [type,body]=String(value||'').trim().split(/\s+/);
  if(type==='ssh-ed25519'&&/^[A-Za-z0-9+/]{68}$/.test(body||'')&&!/[\r\n]/.test(value.trim())&&
    atob(body).startsWith('\0\0\0\x0bssh-ed25519\0\0\0\x20'))return type+' '+body;
  throw new InstallInputError('请输入一行有效的 OpenSSH ED25519 公钥。');
}
function siteValidator(check){
  return async (_,value)=>{try {check(value);}catch(e){throw new Error(e.message);}};
}
async function siteConfig(node,ports,values){
  if(!isSiteImage(node))throw new InstallInputError('请先在节点编辑页配置 Ubuntu 系统镜像，其他镜像请使用高级配置。');
  const choices=ports.filter(p=>p.node_uuid===node.uuid&&p.pxe_enabled===true);
  const mac=choices[0]?.address?.toLowerCase();
  if(choices.length!==1||!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac)||mac==='00:00:00:00:00:00'||(parseInt(mac,16)&1))
    throw new InstallInputError('请核对该节点的装机端口。自动配置需要唯一启用 PXE 的网卡，多网卡可使用高级配置。');
  const hostname=siteHostnames[node.uuid]||(node.name||'').toLowerCase().replace(/_/g,'-');
  if(!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(hostname))
    throw new InstallInputError('节点名称无法用作主机名，请在高级配置中指定主机名。');
  const password=values.siteMode==='password';
  const user={name:siteUser(values.osUser),shell:'/bin/bash',groups:['sudo'],lock_passwd:!password};
  if(password){
    sitePassword(values.osPassword);
    if(values.osPassword!==values.osConfirm)throw new InstallInputError('两次输入的密码不一致。');
    user.hashed_passwd=await siteCrypt.hash(values.osPassword,12);
    if(!/^\$2[aby]\$12\$[./0-9A-Za-z]{53}$/.test(user.hashed_passwd))throw new InstallInputError('生成密码摘要失败。');
  }else if(values.siteMode==='key'){
    user.ssh_authorized_keys=[siteEdKey(values.osPublicKey)];
    user.sudo=['ALL=(ALL) NOPASSWD:ALL'];
  }else throw new InstallInputError('请选择登录方式。');
  // JSON is a YAML subset. Never interpolate user input into shell commands or YAML.
  const cloud={preserve_hostname:false,manage_etc_hosts:true,timezone:'Asia/Shanghai',
    ssh_pwauth:password&&values.passwordAccess==='ssh',disable_root:true,users:[user],
    write_files:[{path:'/etc/ironic-image-profile',owner:'root:root',permissions:'0644',
      content:'profile=ubuntu-24.04-baremetal\nrevision=1\n'}],
    runcmd:[['install','-d','-m','0755','/opt/app'],['logger','-t','ironic-first-boot','Application directory prepared']]};
  return {meta_data:{hostname},network_data:{
    links:[{id:'lan',type:'phy',mtu:1500,ethernet_mac_address:mac}],
    networks:[{id:'lan-v4',type:'ipv4_dhcp',link:'lan'}],services:[]},
    user_data:'#cloud-config\n'+JSON.stringify(cloud)+'\n'};
}
// Ironic can override the node's root-device hint for one instance. A hint
// is a selection rule, not evidence that the hardware currently matches.
function diskHints(node){
  const override=node?.instance_info?.root_device;
  const hints=override&&Object.keys(override).length?override:node?.properties?.root_device;
  if(!hints||typeof hints!=='object'||Array.isArray(hints))return [];
  const keys=Object.keys(hints).sort();
  if(!keys.length||keys.some(k=>!['string','number','boolean'].includes(typeof hints[k])||
    !String(hints[k]).trim()))return [];
  return keys.map(k=>[k,hints[k]]);
}
function diskImpact(node,custom){
  const h=r(0).createElement;
  const hints=diskHints(node);
  const hardware=node.extra?.hardware_inventory||{};
  const rows=v=>Array.isArray(v)?v.filter(e=>e&&typeof e==='object'):[];
  const wwn=hints.find(([key])=>key==='wwn')?.[1];
  const matches=d=>typeof wwn==='string'&&typeof d.wwn==='string'&&
    d.wwn.toLowerCase()===wwn.toLowerCase();
  const previous=hardware.previous_storage;
  const current=[...rows(hardware.volumes),...rows(hardware.drives)];
  const history=[...rows(previous?.volumes),...rows(previous?.drives)];
  const old=history.filter(matches);
  const incomplete=hardware.storage_status==='controller_unavailable'||hardware.collection_status==='partial';
  const describe=d=>{
    const bytes=Number(d.capacity_bytes);
    const capacity=bytes>=1e12?+(bytes/1e12).toFixed(2)+' TB':bytes>=1e9?+(bytes/1e9).toFixed(1)+' GB':'';
    const title=[d.name,capacity,d.raid_type||d.protocol].filter(Boolean).join(' · ');
    return h('div',null,title,d.serial_number&&h('div',null,'SN '+d.serial_number));
  };
  const labels={wwn:'WWN',serial:'序列号',name:'设备名',model:'型号',size:'容量 (GiB)'};
  const image=node.instance_info?.image_type;
  const caution=!hints.length?'未指定系统盘，无法提交。请先在「编辑 → 硬件属性」配置系统盘 WWN。':
    rows(node.target_raid_config?.logical_disks).some(d=>d.is_root_volume)?
      'RAID 根卷可能优先于系统盘选择条件，请先核对阵列配置。':
    incomplete?'存储清单不完整，请先核对 RAID 逻辑盘与系统盘的对应关系。':
    !wwn||current.filter(matches).length!==1?'当前资产未能唯一匹配系统盘，写入前请核对目标磁盘。':'';
  return h('div',{className:'bm-disk-impact','aria-live':'polite'},
    h('div',{className:'bm-disk-system'},
      h('strong',null,!hints.length?'系统盘未指定':image==='whole-disk'?'系统盘将整盘覆盖':'系统盘将写入镜像'),
      hints.map(([k,v])=>h('code',{key:k},(labels[k]||k)+' '+String(v))),
      hints.length>0&&h('div',null,'同盘的数据分区也有丢失风险，请先备份。')),
    h('div',null,
      h('strong',null,custom?'独立数据盘需核对脚本':'独立数据盘默认不格式化'),
      h('div',null,custom?'自定义初始化脚本可分区、格式化或挂载其他磁盘。请核对 ConfigDrive 和镜像。':
        '标准初始化不分区、不恢复挂载。装机后请核对挂载点。')),
    caution&&h('div',{className:'bm-disk-caution'},caution),
    !!(current.length||old.length)&&h('details',null,
      h('summary',null,'查看磁盘快照'),
      h('div',null,'仅供核对，RAID 成员盘不能视为独立数据盘。'),
      current.length>0&&h('div',null,h('strong',null,'资产快照'),
        ...current.map((d,i)=>h('div',{key:'now'+i},describe(d),matches(d)?'WWN 匹配':''))),
      old.length===1&&h('div',null,h('strong',null,'历史 WWN 匹配',previous.collected_at?' · '+String(previous.collected_at).slice(0,10):''),describe(old[0]))));
}
async function checkedInstallNode(item,reviewed){
  const node=await skylineIronic('GET','/nodes/'+encodeURIComponent(item.uuid)+'?fields=uuid,name,provision_state,target_provision_state,maintenance,instance_info,properties');
  if(!node||node.uuid!==item.uuid||node.name!==item.name||node.provision_state!==item.provision_state||
    node.target_provision_state||node.maintenance)throw new InstallInputError('节点状态或名称已改变，请刷新后重新核对。');
  const current=diskHints(node);
  if(!current.length||!reviewed.length)throw new InstallInputError('请先在节点编辑页指定系统盘，避免误覆盖其他磁盘。');
  if(JSON.stringify(current)!==JSON.stringify(reviewed))
    throw new InstallInputError('系统盘选择条件已变更，请关闭窗口并刷新后重新核对。');
  return node;
}
async function prepareAccount(item,values,reviewed){
  const [node,result]=await Promise.all([
    checkedInstallNode(item,reviewed),
    skylineIronic('GET','/ports?node='+encodeURIComponent(item.uuid)+'&fields=node_uuid,address,pxe_enabled')
  ]);
  return siteConfig(node,result?.ports||[],values);
}

class f extends u.ModalAction {
  constructor() {
    super(...arguments);
    this.reviewedDisk=diskHints(this.item);
    this.onValuesChange=change=>{
      if(Object.hasOwn(change,'target'))this.reviewedDisk=diskHints(this.item);
      if(Object.hasOwn(change,'siteMode')||Object.hasOwn(change,'target')){
        this.clearPasswords();
        this.resetFormValue?.(['passwordAccess','osPublicKey','configdrive','confirmation']);
        this.setState({passwordAccess:'console',...(Object.hasOwn(change,'target')?{skylineTarget:change.target}:{})});
      }
    };
    this.onSubmit=async values=>{
      const {target,configdrive,confirmation,siteMode}=values;
      const {name,uuid,provision_state}=this.item;
      const body={target};
      this.siteError='';
      try{
        if(!transitions[provision_state]?.includes(target))throw new InstallInputError('请刷新节点状态。');
        if(['active','rebuild','deleted'].includes(target)&&confirmation!==(name||uuid))
          throw new InstallInputError('节点名称不匹配。');
        if(['active','rebuild'].includes(target)){
          const reviewed=this.reviewedDisk;
          if(siteMode==='key'||siteMode==='password'){
            body.configdrive=await prepareAccount(this.item,values,reviewed);
          }else if(siteMode==='custom'){
            let drive;
            try {drive=readConfigDrive(configdrive,needsFreshDrive(this.item,target));}
            catch(err){throw new InstallInputError(err.message);}
            await checkedInstallNode(this.item,reviewed);
            if(drive)body.configdrive=drive;
          }else throw new InstallInputError('请选择初始化方式。');
        }
        // Never forward the form itself. Ironic only receives target and ConfigDrive.
        return await s.default.changeProvision(uuid,body);
      }catch(err){
        if(!['active','rebuild'].includes(target))throw err;
        this.siteError=err instanceof InstallInputError?err.message:'请核对镜像、装机端口、权限和节点任务状态。';
        throw new Error(this.siteError);
      }finally{
        this.clearPasswords();
      }
    };
  }
  clearPasswords(){
    const keys=['osPassword','osConfirm'];
    this.resetFormValue?.(keys);
    for(const obj of [this.currentFormValue,this.values])if(obj)for(const key of keys)delete obj[key];
  }
  get errorText(){return this.siteError||super.errorText}
  get name(){return t("Manage State")}
  get initialMode(){return this.item.instance_info?.image_source&&!isSiteImage(this.item)?'custom':'key'}
  get defaultValue(){const {name,uuid,provision_state}=this.item;return {name:name||uuid,stage:provision_state,
    siteMode:this.initialMode,osUser:'ubuntu',passwordAccess:'console',warning:'若启用自动清理，系统盘和数据盘都可能被擦除。请先核对清理策略。'}}
  get stateOptions(){return (transitions[this.item.provision_state]||[]).map(value=>({value,label:labels[value]}))}
  get formItems(){
    const node=this.item.name||this.item.uuid;
    const target=this.state?.skylineTarget;
    const items=[
      {name:'name',label:'节点',type:'label',iconType:'host'},
      {name:'stage',label:'当前状态',type:'label'},
      {name:'target',label:'操作',type:'select',required:true,options:this.stateOptions,
       onChange:value=>this.setState({skylineTarget:value})}
    ];
    if (['provide','deleted'].includes(target)) items.push({
      name:'warning',label:'磁盘处理',type:'label',content:this.defaultValue.warning
    });
    if (['active','rebuild'].includes(target)) {
      const mode=this.state?.siteMode||this.initialMode;
      items.push({name:'siteMode',label:'初始化方式',type:'radio',required:true,options:[
        {value:'key',label:'SSH 公钥'},{value:'password',label:'初始密码'},{value:'custom',label:'高级配置'}]});
      items.push({name:'diskImpact',label:'磁盘处理',type:'label',content:diskImpact(this.item,mode==='custom')});
      if(mode==='custom'){
        const required=needsFreshDrive(this.item,target);
        items.push({name:'configdrive',label:'ConfigDrive',type:'textarea',maxLength:1048576,required,rows:5,
          placeholder:(required?'本次重装必填':'可选')+'，粘贴包含 meta_data、network_data 或 user_data 的 JSON 对象',
          extra:'请勿填写明文密码、私钥或令牌。使用受限验收账号时，请粘贴已生成的配置。',
          validator:siteValidator(v=>readConfigDrive(v,required))});
      }else{
        items.push({name:'osUser',label:'系统账号',type:'input',required:true,autoComplete:'off',
          placeholder:'Ubuntu 用户名',maxLength:32,validator:siteValidator(siteUser),
          extra:'新系统的 sudo 用户，与带外账号独立。'});
        if(mode==='password'){
          items.push({name:'osPassword',label:'初始密码',type:'input-password',required:true,
            autoComplete:'new-password',placeholder:'至少 12 个字符，不超过 72 字节',validator:siteValidator(sitePassword)},
            {name:'osConfirm',label:'确认密码',type:'input-password',required:true,autoComplete:'new-password',
             placeholder:'请再次输入初始密码',dependencies:['osPassword'],
             otherRule:({getFieldValue})=>({validator:(_,v)=>v===getFieldValue('osPassword')?Promise.resolve():Promise.reject('两次输入的密码不一致。')})},
            {name:'passwordAccess',label:'密码登录',type:'radio',required:true,options:[
              {value:'console',label:'仅控制台'},{value:'ssh',label:'控制台和 SSH'}],
             extra:this.state?.passwordAccess==='ssh'?'将为新系统开启 SSH 密码登录，请确认网络访问范围。':'不下发公钥，关闭 SSH 密码登录。请确认可以使用本地或带外控制台。'});
        }else items.push({name:'osPublicKey',label:'SSH 公钥',type:'textarea',required:true,rows:3,maxLength:8192,
          autoComplete:'off',placeholder:'ssh-ed25519 …',validator:siteValidator(siteEdKey),
          extra:'使用对应私钥登录，禁用 SSH 密码登录。'});
      }
    }
    if (['active','rebuild','deleted'].includes(target)) items.push({
      name:'confirmation', label:'确认目标',type:'input',required:true,
      placeholder:'请输入 '+node, extra:target==='deleted'?'卸载会回收部署，请核对备份和清理策略。':'确认已核对系统盘和备份后，输入完整节点名。',
      validator:(_,v)=>target!=='deleted'&&!diskHints(this.item).length?Promise.reject('请先指定系统盘 WWN。'):
        v===node?Promise.resolve():Promise.reject('请输入完整节点名称 '+node)
    });
    return items;
  }
}
