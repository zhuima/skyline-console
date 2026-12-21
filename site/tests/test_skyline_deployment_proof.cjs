// Offline regression tests. No browser, SSH connection or real API calls.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const source=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const {deploymentEvents,deploymentGroups,bootSummary,flowSummary,StepTrack,ConfirmedChecks}=
  new Function('a','r',source('skyline-deploy-status.js')+
    ';return {deploymentEvents,deploymentGroups,bootSummary,flowSummary,StepTrack,ConfirmedChecks}')(
    {},()=>({createElement:(type,props,...children)=>({type,props,children})}));
const node={name:'lab-node',uuid:'10000000-0000-4000-8000-000000000002',provision_state:'active',
  properties:{root_device:{wwn:'fixture-disk'}},deploy_interface:'direct',boot_interface:'ipxe',provision_updated_at:'2020-06-10T04:55:53Z'};
const end=Date.parse(node.provision_updated_at);
const stamp=offset=>new Date(end+offset*1000).toISOString();
const event=(seconds,source,message,detail,extra={})=>({
  node:node.name,source,message,detail,level:'info',time:stamp(seconds),...extra
});
const steps=['deploy','write_image','prepare_instance_boot','tear_down_agent','switch_to_tenant_network','boot_instance'];
const deploy=[
  event(-470,'Ironic','准备部署','available → deploying'),
  ...steps.map((step,i)=>event(-460+60*i,'Ironic','执行装机步骤','',{step,outcome:'start'})),
  event(0,'Ironic','部署完成','deploying → active')
];
const init=event(348,'cloud-init','初始化完成，无报错','历史人工核验 · 日志快照');
const login=event(531,'SSH','公钥登录成功，已核对设备序列号','历史人工核验 · 登录快照');
const extract=(events,server=node)=>deploymentGroups(
  deploymentEvents({generated_at:stamp(600),events:[...deploy,...events].reverse()},server),server);
const manual=extract([init,login]);
assert.match(flowSummary(manual),/100%（9\/9）/);
assert.match(bootSummary(manual),/^历史人工核验快照\s+首次初始化完成 13:01:41\s+SSH 登录已验证 13:04:44$/);
const buttons=StepTrack({groups:manual}).children[0].children.map(li=>li.children[0]);
assert.match(buttons[7].props.title,/历史人工核验 2020-06-10 13:01:41/);
assert.match(buttons[8].props.title,/历史人工核验 2020-06-10 13:04:44/);
const auto=[init,login].map(e=>({...e,detail:'管控端自动核验 · 由管控端执行'}));
assert.match(bootSummary(extract(auto)),/^管控端自动核验快照/);
assert.match(bootSummary(extract([init,{...login,detail:'首次启动快照'}])),/SSH 登录已验证 13:04:44（外部核验）/);
assert.match(bootSummary(extract([])),/首次初始化待核验\s+SSH 登录待核验/);
const expired=extract([init,login],{...node,provision_updated_at:stamp(560)});
assert.equal(expired.length,9);
assert.ok(expired.every(g=>!g.proof&&!g.rows.length&&['missing','verify'].includes(g.state)));
assert.equal(flowSummary(expired),'');
assert.equal(extract([init,login],{...node,provision_state:'deploying'}).some(g=>g.proof),false);
for(const patch of [
  {message:'SSH 开始监听'}, {message:'正在登录'}, {message:'公钥登录成功'}, {level:'warn'},
  {node:'other-node'}, {time:stamp(-1)}, {time:stamp(656)}, {source:'Ironic',step:'SSH'}
]){
  const groups=extract([init,{...login,...patch}]);
  assert.match(flowSummary(groups),/89%（8\/9）/);
  assert.equal(ConfirmedChecks({group:groups.at(-1)}),null);
  assert.match(bootSummary(groups),/SSH 登录待核验/);
}
const fail=extract([init,{...login,level:'error',message:'登录超时'}]);
assert.match(bootSummary(fail),/SSH 登录核验失败/);
assert.equal(fail.at(-1).state,'fail');
const retry=extract([init,login,event(550,'Ironic','开始重装系统','active → deploying'),
  event(595,'Ironic','部署完成','deploying → active')],{...node,provision_updated_at:stamp(595)});
assert.match(bootSummary(retry),/首次初始化待核验\s+SSH 登录待核验/);

const calls=[];
const {needsFreshDrive,readConfigDrive,Action}=new Function('u','s','r','skylineIronic',source('skyline-states.js')+
  ';return {needsFreshDrive,readConfigDrive,Action:f}')({ModalAction:class{constructor(){this.item=node;}}},
  {default:{changeProvision:async(uuid,body)=>calls.push({uuid,body})}},
  ()=>({createElement:(tag,props,...children)=>({tag,props,children})}),
  async(method,path)=>{
    assert.equal(method,'GET');
    assert(path.startsWith('/nodes/'+node.uuid+'?fields='));
    return node;
  });
assert.equal(needsFreshDrive(node,'rebuild'),true);
assert.equal(needsFreshDrive({...node,instance_info:{image_source:'Ubuntu.img?rev=1'}},'rebuild'),true);
assert.equal(needsFreshDrive({...node,uuid:'other-node'},'rebuild'),false);
assert.equal(needsFreshDrive({...node,instance_info:{image_source:'other.img?file=ubuntu'}},'rebuild'),false);
assert.equal(needsFreshDrive(node,'active'),false);
assert.equal(readConfigDrive('',false),undefined);
assert.throws(()=>readConfigDrive('{"user_data":"-----BEGIN PRIVATE KEY-----"}',true),/不可包含私钥/);
async function verifySubmission(){
  const action=new Action();
  action.item=node;
  action.state={skylineTarget:'rebuild',siteMode:'custom'};
  const field=action.formItems.find(item=>item.name==='configdrive');
  assert.equal(field.required,true);
  const submit=configdrive=>action.onSubmit({target:'rebuild',siteMode:'custom',configdrive,confirmation:node.name});
  for(const data of [undefined,'','  ','[]','{}','{"other":"value"}','{"meta_data":{}}','{"user_data":"  "}']){
    await assert.rejects(submit(data),/ConfigDrive/);
  }
  assert.equal(calls.length,0);
  const explicit={meta_data:{public_keys:{support:'ssh-ed25519 TEST'}}};
  await submit(JSON.stringify(explicit));
  assert.deepEqual(calls,[{uuid:node.uuid,body:{target:'rebuild',configdrive:explicit}}]);
  console.log('PASS deployment evidence, provenance, isolation, redaction-safe form and explicit ConfigDrive submission');
}
verifySubmission().catch(e=>{console.error(e.message);process.exitCode=1;});
