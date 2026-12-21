// Offline Skyline form tests. No network or SSH client is available in the form's context.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {webcrypto} = require('node:crypto');
const vm = require('node:vm');
const bcrypt = require('./bcryptjs-3.0.3.js');
const script = new vm.Script(readFileSync(join(__dirname, 'skyline-states.js'), 'utf8') + '\n;f',
  {filename:'skyline-states.js'});
const node = {
  uuid:'10000000-0000-4000-8000-000000000002', name:'fixture-machine', provision_state:'active',
  target_provision_state:null, maintenance:false, instance_info:{image_source:'ubuntu-24.04.img'},
  properties:{root_device:{wwn:'test-disk'}}
};
const pxe = {node_uuid:node.uuid, address:'02:AB:CD:00:00:01', pxe_enabled:true};
// RFC 8032 public test vector, encoded in OpenSSH's wire format.
const publicKey = 'ssh-ed25519 ' + Buffer.concat([
  Buffer.from('\0\0\0\x0bssh-ed25519\0\0\0\x20'),
  Buffer.from('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a','hex')
]).toString('base64');
const password = 'Test Only: "密码" #1';
const keyValues = {siteMode:'key', osUser:'qa_user', osPublicKey:publicKey+' fixture comment'};
const passwordValues = {siteMode:'password', osUser:'qa_user', osPassword:password, osConfirm:password};
const plain = object => JSON.parse(JSON.stringify(object));

function fixture({item=node, fresh=item, ports=[pxe], secure=true, readError, writeError}={}) {
  const reads=[], writes=[], cleared=[];
  class ModalAction {
    constructor() { this.item=item; this.state={}; }
    setState(change) { Object.assign(this.state, change); }
    resetFormValue(names) { cleared.push(...names); }
  }
  const Action = script.runInNewContext({
    r:()=>({createElement:(tag,props,...children)=>({tag,props,children})}),
    u:{ModalAction}, t:text=>text, siteCrypt:bcrypt, isSecureContext:secure, crypto:webcrypto, atob,
    skylineIronic:async (method, path, body) => {
      reads.push({method,path,body});
      if (readError) throw readError;
      if (method==='GET' && path.startsWith('/nodes/'+item.uuid+'?')) return fresh;
      if (method==='GET' && path.startsWith('/ports?node='+item.uuid+'&')) return {ports};
      throw new Error('Unexpected mocked route');
    },
    s:{default:{changeProvision:async (uuid,body) => {
      writes.push({uuid,body:plain(body)});
      if (writeError) throw writeError;
      return 'mocked';
    }}}
  });
  const action=new Action();
  const submit=values=>{
    action.values={target:'rebuild',confirmation:item.name,...values};
    action.currentFormValue={...action.values};
    return action.onSubmit({...action.values});
  };
  return {action,submit,reads,writes,cleared};
}

function verifyCleared({action,cleared}) {
  for (const key of ['osPassword','osConfirm']) {
    assert.ok(cleared.includes(key));
    assert.ok(!Object.hasOwn(action.values,key) && !Object.hasOwn(action.currentFormValue,key));
  }
}
function submitted(f,target='rebuild') {
  assert.equal(f.writes.length,1);
  assert.equal(f.reads.length,2);
  assert.ok(f.reads.every(r=>r.method==='GET' && r.body===undefined));
  const {uuid,body}=f.writes[0];
  assert.equal(uuid,node.uuid);
  assert.equal(body.target,target);
  assert.deepEqual(Object.keys(body).sort(),['configdrive','target']);
  const drive=body.configdrive;
  assert.match(drive.user_data,/^#cloud-config\n/);
  const cloud=JSON.parse(drive.user_data.slice('#cloud-config\n'.length));
  assert.equal(cloud.disable_root,true);
  assert.equal(cloud.users.length,1);
  assert.equal(cloud.users[0].name,'qa_user');
  assert.ok(!JSON.stringify(body).includes(JSON.stringify(password).slice(1,-1)));
  assert.ok(!drive.user_data.includes(JSON.stringify(password).slice(1,-1)));
  assert.doesNotMatch(JSON.stringify(body),/osPassword|osConfirm|passwordAccess|stale-input/);
  verifyCleared(f);
  return {drive,cloud,user:cloud.users[0]};
}

test('form exposes only the selected account mode and clears credentials on mode/target changes',async()=>{
  const f=fixture(), {action}=f;
  const field=name=>action.formItems.find(i=>i.name===name);
  assert.equal(action.defaultValue.siteMode,'key');
  assert.equal(action.defaultValue.passwordAccess,'console');
  field('target').onChange('rebuild');
  assert.equal(field('osUser').type,'input');
  assert.equal(field('osPublicKey').required,true);
  assert.equal(field('osPassword'),undefined);
  assert.equal(field('configdrive'),undefined);
  action.setState({siteMode:'password',passwordAccess:'ssh'});
  assert.equal(field('osPublicKey'),undefined);
  for (const key of ['osPassword','osConfirm']) {
    assert.equal(field(key).type,'input-password');
    assert.equal(field(key).autoComplete,'new-password');
  }
  await field('osPassword').validator({},password);
  await assert.rejects(field('osPassword').validator({},'short'),/12/);
  assert.deepEqual(Array.from(field('osConfirm').dependencies),['osPassword']);
  const rule=field('osConfirm').otherRule({getFieldValue:name=>name==='osPassword'?password:null});
  await rule.validator({},password);
  await assert.rejects(rule.validator({},'mismatch'));
  for (const change of [{siteMode:'key'},{target:'deleted'}]) {
    f.cleared.length=0;
    action.values={...passwordValues};
    action.currentFormValue={...passwordValues};
    action.onValuesChange(change);
    verifyCleared(f);
    assert.equal(action.state.passwordAccess,'console');
    for (const name of ['passwordAccess','osPublicKey','configdrive','confirmation']) {
      assert.ok(f.cleared.includes(name));
    }
  }
  assert.equal(field('siteMode'),undefined);
  assert.deepEqual(f.reads,[]);
  assert.deepEqual(f.writes,[]);
});

test('first deployment uses only the node’s enabled PXE MAC and the selected ED25519 public key',async()=>{
  const f=fixture({item:{...node,provision_state:'available'},ports:[
    {...pxe,node_uuid:'other'}, {...pxe,pxe_enabled:false}, pxe
  ]});
  await f.submit({...passwordValues,...keyValues,target:'active',passwordAccess:'ssh',configdrive:'stale-input'});
  const {cloud,user,drive}=submitted(f,'active');
  assert.equal(drive.meta_data.hostname,'example-node-02');
  assert.equal(drive.network_data.links[0].ethernet_mac_address,pxe.address.toLowerCase());
  assert.equal(drive.network_data.networks[0].type,'ipv4_dhcp');
  assert.equal(cloud.ssh_pwauth,false);
  assert.equal(user.lock_passwd,true);
  assert.deepEqual(user.ssh_authorized_keys,[publicKey]);
  assert.equal(user.hashed_passwd,undefined);
});

test('password access is console-only by default and requires explicit SSH selection',async()=>{
  const hashes=new Set();
  for (const access of [undefined,'console','ssh']) {
    const f=fixture();
    await f.submit({...keyValues,...passwordValues,passwordAccess:access,configdrive:'stale-input'});
    const {user,cloud}=submitted(f);
    assert.equal(cloud.ssh_pwauth,access==='ssh');
    assert.equal(user.lock_passwd,false);
    assert.equal(user.ssh_authorized_keys,undefined);
    assert.equal(user.passwd,undefined);
    assert.equal(user.plain_text_passwd,undefined);
    assert.equal(bcrypt.getRounds(user.hashed_passwd),12);
    assert.ok(await bcrypt.compare(password,user.hashed_passwd));
    hashes.add(user.hashed_passwd);
  }
  assert.equal(hashes.size,3,'each submission must use a fresh salt');
});

test('invalid usernames, keys, passwords, confirmation or insecure context never reach provisioning',async()=>{
  const invalid=[
    ...['root','sshd','-admin','Alice','bad;name','a'.repeat(33)].map(osUser=>[{...keyValues,osUser},/普通账号/]),
    ...['','ssh-rsa fixture','-----BEGIN PRIVATE KEY-----',publicKey+'\n'+publicKey,
      'ssh-ed25519 '+'A'.repeat(68)].map(osPublicKey=>[{...keyValues,osPublicKey},/ED25519/]),
    ...['short',' '.repeat(16),'a'.repeat(73),'密'.repeat(25),'invalid\npassword'].map(osPassword=>
      [{...passwordValues,osPassword,osConfirm:osPassword},/12|72/]),
    [{...passwordValues,osConfirm:'different'},/不一致/],
    [{...passwordValues,confirmation:'other-node'},/节点名称/],
    [{...passwordValues,siteMode:'unknown'},/初始化/],
    [passwordValues,/HTTPS/,{secure:false}]
  ];
  for (const [values,reason,options] of invalid) {
    const f=fixture(options);
    await assert.rejects(f.submit(values),reason);
    assert.deepEqual(f.writes,[]);
    verifyCleared(f);
  }
});

test('rejects missing, disabled, ambiguous, unrelated or malformed PXE ports',async()=>{
  for (const ports of [[],[{...pxe,pxe_enabled:false}],[{...pxe,node_uuid:'other'}],
    [pxe,{...pxe,address:'02:00:00:00:00:02'}],
    ...['invalid','00:00:00:00:00:00','01:00:00:00:00:01'].map(address=>[{...pxe,address}])]) {
    const f=fixture({ports});
    await assert.rejects(f.submit(keyValues),/PXE/);
    assert.deepEqual(f.writes,[]);
  }
});

test('rechecks identity, state, disk and image on submit before changing provision state',async()=>{
  for (const change of [{uuid:'other'},{name:'renamed'},{provision_state:'available'},
    {target_provision_state:'deploying'},{maintenance:true},{properties:{}},{properties:{root_device:{}}},
    {instance_info:{image_source:'other.img?file=ubuntu'}}]) {
    const f=fixture({fresh:{...node,...change}});
    await assert.rejects(f.submit(keyValues),/节点状态|系统盘|Ubuntu/);
    assert.deepEqual(f.writes,[]);
  }
});

test('read and write failures hide upstream payloads and clear both password copies',async()=>{
  const error=Object.assign(new Error('sensitive-fixture'),{response:{data:'sensitive-fixture'}});
  for (const failure of ['readError','writeError']) {
    const f=fixture({[failure]:error});
    await assert.rejects(f.submit({...passwordValues,...keyValues}),e=>
      !e.response && !e.message.includes('sensitive-fixture') && f.action.errorText===e.message);
    assert.equal(f.writes.length,failure==='readError'?0:1);
    verifyCleared(f);
  }
});

test('disk impact separates the write target, historical inventory and independent data disks',async()=>{
  const item={...node,instance_info:{...node.instance_info,image_type:'whole-disk'},
    extra:{hardware_inventory:{storage_status:'controller_unavailable',
      drives:[{name:'NVMe',capacity_bytes:3840000000000,serial_number:'NV-TEST'}],
      previous_storage:{collected_at:'2026-04-04T00:00:00Z',drives:[
        {wwn:'test-disk',name:'/dev/sda',capacity_bytes:480000000000},
        {wwn:'other',name:'ignored-previous'}]}}}};
  const {action,reads}=fixture({item});
  const impact=()=>JSON.stringify(action.formItems.find(i=>i.name==='diskImpact')?.content);
  assert.equal(impact(),undefined);
  action.setState({skylineTarget:'rebuild'});
  for(const s of ['系统盘将整盘覆盖','WWN test-disk','同盘','独立数据盘默认不格式化','不恢复挂载',
    '存储清单不完整','3.84 TB','NV-TEST','历史 WWN 匹配','2026-04-04','/dev/sda','480 GB'])assert(impact().includes(s),s);
  assert.doesNotMatch(impact(),/ignored-previous/);
  action.setState({siteMode:'custom'});
  assert.match(impact(),/自定义初始化脚本/);
  assert.doesNotMatch(impact(),/默认不格式化/);
  action.setState({skylineTarget:'deleted'});
  assert.equal(impact(),undefined);
  assert.match(action.formItems.find(i=>i.name==='warning').content,/数据盘都可能被擦除/);
  assert.deepEqual(reads,[]);
});

test('missing or changed disk selection never reaches Ironic in any initialization mode',async()=>{
  for (const mode of [keyValues,passwordValues,{siteMode:'custom',configdrive:'{"user_data":"#cloud-config"}'}]){
    for (const properties of [{},{root_device:{wwn:' '}},{root_device:{wwn:'other-disk'}}]){
      const f=fixture({fresh:{...node,properties}});
      await assert.rejects(f.submit(mode),/系统盘/);
      assert.equal(f.writes.length,0);
    }
  }
  const override={...node,instance_info:{...node.instance_info,root_device:{wwn:'instance-hint'}}};
  const f=fixture({item:override,fresh:node});
  f.action.setState({skylineTarget:'rebuild'});
  const notice=JSON.stringify(f.action.formItems.find(i=>i.name==='diskImpact').content);
  assert.match(notice,/instance-hint/);
  assert.doesNotMatch(notice,/test-disk/);
  await assert.rejects(f.submit(keyValues),/已变更/);
  assert.equal(f.writes.length,0);
  const missing=fixture({item:{...node,properties:{}}});
  missing.action.setState({skylineTarget:'rebuild'});
  const fields=missing.action.formItems;
  assert.match(JSON.stringify(fields.find(i=>i.name==='diskImpact').content),/未指定系统盘/);
  await assert.rejects(fields.find(i=>i.name==='confirmation').validator(null,node.name),/系统盘/);
});
