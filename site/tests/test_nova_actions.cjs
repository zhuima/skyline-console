// Test the source that is injected into the 8.0.0 Nova action module.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const calls=[], errors=[], launches=[];
let popup, reply, guest;
const window={
  location:{origin:'https://cloud.example'},
  open(...args){
    launches.push(args);
    calls.push('open');
    popup={document:{},opener:{},close(){this.closed=true;},location:{replace(href){popup.href=href;}}};
    return popup;
  },
  skylineGuestLogin:{open(info){guest=info;}}
};
class ConfirmAction {
  async perform(item) {
    calls.push('authorize');
    if(!this.allowedCheckFunc(item)) throw Error('not allowed');
  }
}
const context={window,URL};
const source=fs.existsSync(path.join(__dirname,'nova-actions.js')) ? __dirname : path.join(__dirname,'../console');
const load=vm.runInNewContext(fs.readFileSync(path.join(source,'nova-actions.js'),'utf8')+'\nnovaAction;',context);
const Action=load(ConfirmAction,{isActive:item=>item.active,isIronicInstance:item=>item.ironic},
  {async getConsole({id}){calls.push(id);return {remote_console:{url:reply}};}},
  {error(message){errors.push(message);}},()=> 'zh-hans');
const item={
  id:'vm-id',name:'test #1',active:true,host:null,fixed_addresses:['192.0.2.10'],
  origin_data:{'OS-EXT-SRV-ATTR:host':'compute-1',key_name:'demo',user_data:'unrelated'},
  flavor_info:{original_name:'small',ram:2048,disk:12,vcpus:1}
};
const action=new Action();
assert.equal(action.policy,'os_compute_api:os-remote-consoles');
assert.equal(Action.host(item),'compute-1');
assert.equal(Action.host({host:'admin-visible'}),'admin-visible');
assert.equal(Action.host({hostname:'guest-hostname',hostId:'opaque-hash'}),'—');
assert.equal(Action.host({itemInList:item}),'compute-1');
assert.equal(Action.format(item),'small · 1 核 · 2 GiB 内存 · 12 GiB 盘');
assert.equal(Action.flavor({flavor:{ram:512}}).ram,'512 MiB');
assert.equal(Action.flavor({flavor:{disk:0}}).disk,'随镜像');
assert.equal(Action.flavor({}).disk,'—');
async function main(){
  await action.openConsole(item,false);
  await action.openConsole({...item,active:false},true);
  assert.deepEqual(calls,[]);
  const valid='/novnc/vnc_lite.html?path=websockify%3Ftoken%3Ddemo-123';
  reply=valid;
  const opening=action.openConsole(item,true);
  assert.deepEqual(calls,['open','authorize']);
  await opening;
  assert.deepEqual(calls,['open','authorize','vm-id']);
  assert.equal(popup.opener,null);
  const target=new URL(popup.href);
  assert.equal(target.origin,window.location.origin);
  assert.equal(target.searchParams.get('name'),item.name);
  assert.equal(target.searchParams.get('path'),'websockify?token=demo-123');
  assert.equal(target.searchParams.get('language'),'zh-hans');
  for(reply of ['https://outside.example'+valid,'javascript:alert(1)',valid+'&path=x',
      valid+'&redirect=other','/novnc/vnc_lite.html?path=%2Fapi%2Fauth',valid+'#fragment']){
    const count=errors.length;
    await action.openConsole(item,true);
    assert.equal(popup.closed,true);
    assert(!popup.href);
    assert.equal(errors.length,count+1);
  }
  const react={createElement:(type,props,...children)=>({type,props,children})};
  const controls=action.renderNovaActions(react,'button',item,true);
  await controls.children[1].props.onClick();
  assert.equal(guest.id,item.id);
  assert.equal(guest.keyName,'demo');
  assert.equal(guest.addresses[0],'192.0.2.10');
  assert(!('origin_data' in guest));
  assert(!JSON.stringify(guest).includes('unrelated'));
  const server={...item,id:'5fcad79b-af09-4fa2-a74b-d79625a39f64'};
  const buttons=(row=server,allowed=true)=>action.renderNovaActions(react,'button',row,allowed).children;
  const labels=()=>buttons().map(b=>b.children[0]);
  calls.length=0;
  launches.length=0;
  for(const flag of [undefined,false,1,'true']){
    window.siteWebSSHEnabled=flag;
    assert.deepEqual(labels(),['控制台','登录信息']);
    await action.openWebSSH(server,true);
  }
  window.siteWebSSHEnabled=true;
  assert.deepEqual(labels(),['Web SSH','VNC','登录信息']);
  const [ssh,vnc,login]=buttons();
  assert.equal(ssh.props.disabled,false);
  for(const [row,allowed] of [[server,false],[{...server,active:false},true],[{...server,ironic:true},true],
      [item,true],[{...server,id:''},true],[{...server,id:server.id+'?token=unexpected'},true],
      [{...server,id:'//outside.invalid/'},true],[{...server,id:[server.id]},true]]){
    const first=buttons(row,allowed)[0];
    assert.equal(first.props.disabled,true);
    await first.props.onClick();
  }
  assert.deepEqual(launches,[]);
  assert.deepEqual(calls,[]);
  const denied=new Action();
  denied.perform=async()=>{throw Error('policy denied');};
  await denied.openWebSSH(server,true);
  assert.deepEqual(launches,[]);
  const toggled=ssh.props.onClick();
  window.siteWebSSHEnabled=false;
  await toggled;
  assert.deepEqual(launches,[]);
  window.siteWebSSHEnabled=true;
  calls.length=0;
  await ssh.props.onClick();
  assert.deepEqual(calls,['authorize','open']);
  assert.deepEqual(launches,[[window.location.origin+'/webssh/index.html#'+server.id,'_blank','noopener,noreferrer']]);
  reply=valid;
  await vnc.props.onClick();
  assert.equal(new URL(popup.href).pathname,'/novnc/vnc_lite.html');
  await login.props.onClick();
  assert.equal(guest.id,server.id);
  console.log('PASS: Nova host, flavor, login context, permissions, same-origin VNC and opt-in Web SSH');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
