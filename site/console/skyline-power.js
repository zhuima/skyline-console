// Module 3674 in Skyline Console 8.0.0. Keep writes on the native Ironic
// store, which sends microversion 1.58. Soft power changes require >=1.27.
const powerPolicy='baremetal:node:set_power_state';
const inFlight=new Set();
function ready(node, expected){
  return !!node?.uuid && node.driver!=='manual-management' && node.power_state===expected
    && !node.target_power_state && !node.target_provision_state && !node.maintenance;
}
async function submitPower(item, expected, target){
  const {uuid}=item;
  if(inFlight.has(uuid)) throw new Error('正在提交电源操作，请勿重复提交。');
  inFlight.add(uuid);
  try {
    const node=await skylineIronic('GET','/nodes/'+uuid);
    if(!ready(node,expected) || node.uuid!==uuid || node.name!==item.name ||
       node.driver!==item.driver || node.provision_state!==item.provision_state)
      throw new Error('节点状态已变化或有任务正在运行，本次未提交。');
    // Exactly one request. A rejection or timeout must never trigger a hard reset.
    const started=Date.now();
    let response;
    try {
      response=await s.default.changePower(uuid,{target});
    } catch (error) {
      const code=Number(error?.response?.status||error?.status);
      r(1281).powerReceipt(uuid,target,started,code>=400 && code<500?'rejected':'uncertain');
      throw error;
    }
    r(1281).powerReceipt(uuid,target,started,'accepted');
    return response;
  } finally {
    inFlight.delete(uuid);
    // A 202 can precede the conductor setting target_power_state. Also check
    // the actual state after ambiguous network failures. Never retry a PUT.
    window.dispatchEvent(new CustomEvent('skyline:power-check',{detail:uuid}));
  }
}
function powerAction(id, title, expected, target, description){
  return class extends o.ConfirmAction {
    constructor(){
      super(...arguments);
      this.policy=powerPolicy;
      this.getItemId=node=>node.uuid;
      this.allowedCheckFunc=node=>ready(node,expected);
      this.confirmContext=node=>'确认对 '+(node.name||node.uuid)+' 执行'+title+'？'+description;
      this.submitSuccessMsg=node=>(node.name||node.uuid)+' 的'+title+'请求已受理，电源状态将自动更新。';
      this.submitErrorMsg=node=>(node.name||node.uuid)+' 的'+title+'请求未确认成功，请核对电源状态和最近错误，避免重复提交。';
      this.onSubmit=()=>submitPower(this.item,expected,target);
    }
    get id(){return id}
    get title(){return title}
    get actionName(){return title}
    get okText(){return '确认'+title}
    get isAsyncAction(){return true}
  };
}
a.default=powerAction('power-off','正常关机','power on','soft power off',
  '将请求操作系统停止服务并关机，业务会中断。超时不会自动强制断电。');
a.Reboot=powerAction('reboot-node','正常重启','power on','soft rebooting',
  '将请求操作系统停止服务并重启，业务会短暂中断。超时不会自动强制重启。');
a.PowerOn=powerAction('power-on','开机','power off','power on','请确认启动设备设置正确。');

// Offered in the More menu only. There is deliberately no default selection.
const emergencyOptions=[
  {label:'强制断电',value:'power off'},
  {label:'强制重启',value:'rebooting'}
];
class EmergencyPower extends o.ModalAction {
  constructor(){
    super(...arguments);
    this.onSubmit=({operation,confirmation})=>{
      if(!emergencyOptions.some(option=>option.value===operation) || confirmation!==this.device)
        return Promise.reject(new Error('请选择强制操作并核对完整设备名。'));
      return submitPower(this.item,'power on',operation);
    };
  }
  get name(){return '强制电源操作'}
  get successText(){return this.device+' 的强制电源操作请求已受理，电源状态将自动更新。'}
  get device(){return this.item.name||this.item.uuid}
  get isAsyncAction(){return true}
  get defaultValue(){return {device:this.device}}
  get formItems(){
    return [
      {name:'device',label:'设备',type:'label',iconType:'host'},
      {name:'operation',label:'操作',type:'select',required:true,options:emergencyOptions,
       extra:'仅限系统无响应时使用。将跳过正常关机，可能丢失数据或损坏文件系统。'},
      {name:'confirmation',label:'确认目标',type:'input',required:true,placeholder:'请输入 '+this.device,
       validator:(_,value)=>value===this.device?Promise.resolve():Promise.reject('请输入完整设备名 '+this.device)}
    ];
  }
}
EmergencyPower.id='emergency-power';
EmergencyPower.title='强制电源操作';
EmergencyPower.policy=powerPolicy;
EmergencyPower.isDanger=true;
EmergencyPower.allowed=node=>Promise.resolve(ready(node,'power on'));
const mobxReact=r(406);
a.Emergency=mobxReact.inject('rootStore')(mobxReact.observer(EmergencyPower));
