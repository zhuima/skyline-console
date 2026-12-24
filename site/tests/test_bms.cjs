// Public site contract with no network or private fixtures.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const src=fs.existsSync(path.join(__dirname,'bms.js'))?__dirname:path.join(__dirname,'../console');
const read=name=>fs.readFileSync(path.join(src,name),'utf8');
const specs={':architecture':'bare_metal','resources:CUSTOM_BMS_TEST':'1',
  'resources:VCPU':'0','resources:MEMORY_MB':'0','resources:DISK_GB':'0'};
const flavor={id:'f',name:'bms.example',extra_specs:specs};
const vmFlavor={id:'vm',name:'small',extra_specs:{}};
const config={name:'training',network:'net',image:'os',flavor:'f',key:'example',init:'#cloud-config\ntimezone: Asia/Shanghai\n'};
const options={flavors:[flavor],images:[{id:'os',name:'physical-image',status:'active',bms_image:'true',bms_scope:'physical'}],
  networks:[{id:'net',name:'bms-test',status:'ACTIVE',subnets:['subnet']}],keys:[{name:'example'}]};
const labRules={...specs,'resources:CUSTOM_BMS_LAB':'1'};
delete labRules['resources:CUSTOM_BMS_TEST'];
const labFlavor={id:'lab-flavor',name:'bms.lab.small',extra_specs:labRules};
const labNet={...options.networks[0],id:'lab-net',name:'bms-lab-example',tags:['bms']};
const physicalNet={...options.networks[0],id:'physical-net',name:'bms-physical-example'};
const labImage={...options.images[0],id:'lab-os',name:'lab-image',bms_scope:'lab'};
const legacyImage={id:'legacy',status:'active',name:'legacy-image',bms_image:true};
const mixed={...options,images:[...options.images,labImage,legacyImage],flavors:[flavor,labFlavor],networks:[physicalNet,labNet],
  keys:[...options.keys,{name:'bms-lab-demo'},{name:'bms-physical-demo'}]};
const sid='10000000-0000-4000-8000-000000000001';
const bms={id:sid,name:'training',flavor,tenant_id:'a',status:'ACTIVE'};
const profile={keystone_token:'test',project:{id:'a'},roles:[{name:'admin'}],
  endpoints:Object.fromEntries(['nova','glance','neutron','placement','ironic'].map(k=>[k,'/api/openstack/regionone/'+k]))};
const imageId='10000000-0000-4000-8000-000000000002';
const nodeId='10000000-0000-4000-8000-000000000003';
const assigned={...bms,image:{id:imageId},key_name:'example',updated:'v1',
  'os-extended-volumes:volumes_attached':[]};
const hardware={uuid:nodeId,instance_uuid:sid,resource_class:'BMS_TEST',maintenance:false,provision_state:'active'};
let current=bms,bound=hardware,active=true;
let count=1;
let activeNetworks=options.networks;
let activeImages=options.images;
let originalScope='physical';
const records=[];
const mock=async (url,opts)=>{
  records.push([url,opts]);
  assert.equal(opts.redirect,'error');
  assert.equal(opts.credentials,'same-origin');
  assert.equal(opts.headers['X-Auth-Token'],'test');
  const pages={
    '/servers/detail?limit=200':{servers:[bms,{...bms,id:'vm',flavor:vmFlavor},{...bms,id:'other',tenant_id:'b'}]},
    ['/servers/'+sid]:{server:current},
    ['/images/'+imageId]:{id:imageId,name:'source-image',status:active?'active':'deactivated',bms_image:true,bms_scope:originalScope},
    '/flavors/detail?limit=200':{flavors:[flavor,vmFlavor]},
    '/images?status=active&limit=200':{images:[...activeImages,{id:'iso',status:'active'}]},
    '/networks?limit=200':{networks:[...activeNetworks,{id:'virtual',name:'default',status:'ACTIVE',subnets:['sub']}]},
    '/os-keypairs?limit=200':{keypairs:[{keypair:options.keys[0]}]},
    '/allocation_candidates?resources=CUSTOM_BMS_TEST:1':{allocation_requests:count?
      [{allocations:{test:{resources:{CUSTOM_BMS_TEST:1}}}}]:[]}
  };
  if(url.includes('/ironic/v1/nodes?instance_uuid='+sid+'&fields='))pages[url]={nodes:[bound]};
  const page=Object.keys(pages).find(key=>url.endsWith(key));
  if(!page&&opts.method==='GET')throw Error('Unexpected request: '+url);
  return {ok:true,status:200,headers:{get:()=>null},json:async()=>pages[page]||{}};
};
const api=new Function('fetch',read('bms-api.js')+'\nreturn baremetalAPI();')(mock);
const client=api.connect(profile);
async function run(){
  assert.equal(api.resource(flavor),'CUSTOM_BMS_TEST');
  assert.equal(api.resource(vmFlavor),'');
  assert.equal(api.isServer(bms),true);
  assert(!api.enabled({...flavor,extra_specs:{...specs,'resources:VCPU':'4'}}));
  assert(!api.enabled({...flavor,'OS-FLV-DISABLED:disabled':true}));
  assert(!api.network({...options.networks[0],'router:external':true}));
  assert(!api.network({...options.networks[0],subnets:[]}));
  assert(!api.image({...options.images[0],bms_image:'false'}));
  assert(!api.writable({...profile,roles:[{name:'reader'}]}));
  assert.deepEqual(await client.options(),options);
  const production=api.scopedOptions(mixed,'physical');
  const lab=api.scopedOptions(mixed,'lab');
  assert.deepEqual(production.flavors,[flavor]);
  assert.deepEqual(production.networks,[physicalNet]);
  assert.deepEqual(production.keys.map(k=>k.name),['example','bms-physical-demo']);
  assert.deepEqual(lab.flavors,[labFlavor]);
  assert.deepEqual(lab.networks,[labNet]);
  assert.deepEqual(lab.images,[labImage,legacyImage]);
  assert.deepEqual(production.images,options.images);
  assert(!api.imageAllowed(legacyImage,'physical'));
  for(const scope of ['physical','lab']){
    for(const bad of [{bms_scope:'other'},{bms_scope:''},{bms_scope:null},{bms_image:false},{status:'deactivated'}])
      assert(!api.imageAllowed({...legacyImage,bms_scope:scope,...bad},scope));
  }
  assert.deepEqual(lab.keys.map(k=>k.name),['example','bms-lab-demo']);
  assert.equal(api.serverScope({flavor:{original_name:'bms.lab.legacy'}}),'lab');
  assert.equal(api.serverScope({flavor:{original_name:'bms.sku.legacy'}}),'physical');
  assert.equal(api.serverScope({flavor:labFlavor}),'lab');
  assert.equal(api.flavorScope({...labFlavor,name:'custom'}),'lab');
  assert(api.isServer({flavor:{original_name:'bms.lab.legacy'}}));
  assert(!api.enabled({...flavor,name:'bms.lab.mismatch'}));
  assert(!api.network({...physicalNet,tags:['bms-lab']}));
  assert.deepEqual(api.scopedOptions({...mixed,networks:[{...physicalNet,name:'isolated',tags:['bms-lab']}]},'physical').networks,[]);
  const trialForm={...config,image:labImage.id,flavor:labFlavor.id,network:labNet.id,key:'bms-lab-demo'};
  const realForm={...config,network:physicalNet.id,key:'bms-physical-demo'};
  assert.equal(api.payload(trialForm,lab).flavorRef,labFlavor.id);
  assert.equal(api.payload(realForm,production).flavorRef,flavor.id);
  for(const [a,b] of [[trialForm,realForm],[realForm,trialForm]]){
    assert.throws(()=>api.payload({...a,image:b.image},mixed),/镜像/);
    assert.throws(()=>api.payload({...a,network:b.network},mixed),/网络/);
    assert.throws(()=>api.payload({...a,key:b.key},mixed),/密钥/);
    assert.throws(()=>api.payload(a,{...mixed,scope:a===trialForm?'physical':'lab'}),/规格/);
  }
  assert.equal(api.payload({...trialForm,image:legacyImage.id},lab).imageRef,legacyImage.id);
  for(const changed of [{...options.images[0],bms_scope:'lab'},{...legacyImage,id:'os'}]){
    activeImages=[changed];
    await assert.rejects(client.create(config,options),/镜像/);
  }
  activeImages=options.images;
  activeNetworks=[{...options.networks[0],tags:['bms-lab']}];
  await assert.rejects(client.create(config,options),/网络/);
  activeNetworks=options.networks;
  await assert.rejects(client.operate('reboot',{...bms,flavor:{original_name:'bms.lab.legacy'}}),/状态已变化/);
  assert.deepEqual(await client.servers(false),[bms]);
  const tenant=api.connect({...profile,roles:[{name:'member'}]});
  assert.deepEqual(await tenant.servers(true),[bms]);
  await assert.rejects(api.connect({...profile,endpoints:{nova:'https://example.org'}}).flavors(),/有效/);
  assert.equal(await client.capacity(flavor),1);
  assert.equal(await tenant.capacity(flavor),null);
  for(const [key,value] of Object.entries({name:'/',network:'virtual',flavor:'vm',key:'other',image:'iso',init:'#cloud-config\npassword: hidden'})){
    assert.throws(()=>api.payload({...config,[key]:value},options));
  }
  count=0;
  await assert.rejects(client.create(config,options),/没有可用整机/);
  await assert.rejects(client.operate('release',bms,'wrong'),/实例名称/);
  await assert.rejects(client.operate('on',bms),/状态已变化/);
  await assert.rejects(client.operate('reboot',{...bms,name:'other'}),/状态已变化/);
  assert.equal(records.filter(([,o])=>o.method!=='GET').length,0);
  count=1;
  await client.create(config,options);
  const post=records.at(-1);
  assert(post[0].endsWith('/nova/v2.1/servers'));
  const server=JSON.parse(post[1].body).server;
  assert.equal(post[1].method,'POST');
  assert.equal(server.flavorRef,'f');
  assert(server.config_drive);
  assert.equal(server.key_name,'example');
  assert.equal(Buffer.from(server.user_data,'base64').toString(),config.init);
  assert.deepEqual(server.networks,[{uuid:'net'}]);
  await client.operate('reboot',bms);
  assert.deepEqual(JSON.parse(records.at(-1)[1].body),{reboot:{type:'SOFT'}});
  await client.operate('release',bms,bms.name);
  assert.equal(records.at(-1)[1].method,'DELETE');
  current=assigned;
  const before=records.filter(([,o])=>o.method!=='GET').length;
  const rebuild=(s=assigned,n=hardware,clientApi=client,name=s.name,ack=true)=>clientApi.operate('rebuild',s,name,n,ack);
  assert(api.canRebuild(assigned,hardware,'a'));
  for(const delta of [{tenant_id:'other'},{flavor:vmFlavor},{image:{}},{key_name:null},{status:'BUILD'},
    {locked:true},{'os-extended-volumes:volumes_attached':[{}]},{'OS-EXT-STS:task_state':'rebuilding'}]){
    await assert.rejects(rebuild({...assigned,...delta}));
  }
  await assert.rejects(rebuild(assigned,null));
  await assert.rejects(rebuild(assigned,hardware,tenant));
  await assert.rejects(rebuild(assigned,hardware,client,'wrong'));
  await assert.rejects(rebuild(assigned,hardware,client,assigned.name,false));
  for(const delta of [{tenant_id:'other'},{flavor:vmFlavor},{key_name:'different'},{updated:'changed'}]){
    current={...assigned,...delta};
    await assert.rejects(rebuild());
  }
  current=assigned;
  for(const delta of [{maintenance:true},{instance_uuid:imageId},{uuid:imageId},{resource_class:'OTHER'},{provision_state:'cleaning'}]){
    bound={...hardware,...delta};
    await assert.rejects(rebuild());
  }
  bound=hardware;
  originalScope='lab';
  const mismatch=await client.originalImage(assigned);
  assert.equal(mismatch.allowed,false);
  assert.equal((await client.originalImage({...assigned,flavor:labFlavor})).allowed,true);
  await assert.rejects(rebuild(),/原镜像/);
  originalScope='physical';
  active=false;
  await assert.rejects(rebuild(),/原镜像/);
  active=true;
  assert.equal(records.filter(([,o])=>o.method!=='GET').length,before);
  await rebuild();
  assert(records.at(-1)[0].endsWith('/nova/v2.1/servers/'+sid+'/action'));
  assert.equal(records.at(-1)[1].method,'POST');
  assert.deepEqual(JSON.parse(records.at(-1)[1].body),{rebuild:{imageRef:imageId}});
  const rows=[{id:'vm1',flavor:'small'},{id:'metal',flavor_info:flavor},{id:'vm2',flavor:'medium'}];
  const C={ServerStore:class{async listFetchByClient({marker,limit}){
    const start=marker?1+rows.findIndex(r=>r.id===marker):0;
    return {servers:rows.slice(start,start+limit)};
  }}};
  const Store=new Function('C',read('ecs-store.js')+'\nreturn EcsStore;')(C);
  assert.deepEqual((await new Store().listFetchByClient({limit:2})).servers.map(r=>r.id),['vm1','vm2']);
  const react={Component:class{},createElement:(tag,props,...children)=>({tag,props,children})};
  const Page=new Function(read('bms.js')+'\nreturn baremetalPage;')()(react,'a',api);
  const page=new Page();
  page.running=true;
  let submits=0;
  page.setState=patch=>Object.assign(page.state,patch);
  const physicalServer={...bms,name:'physical-server',flavor:{original_name:flavor.name}};
  const labServer={...bms,id:'lab-instance',name:'virtual-server',status:'ERROR',flavor:{original_name:labFlavor.name}};
  Object.assign(page.state,{write:true,admin:true,project:profile.project,servers:[physicalServer,labServer],
    flavors:mixed.flavors,filter:'',phase:''});
  const items=function* (value){
    if(Array.isArray(value))for(const item of value)yield* items(item);
    else if(value?.children){yield value;yield* items(value.children);}
  };
  const totals=()=>Array.from(items(page.render())).filter(item=>item.tag==='strong'&&typeof item.children[0]==='number')
    .map(item=>item.children[0]);
  const view=()=>JSON.stringify(page.render());
  assert.equal(page.state.scope,'physical');
  assert.deepEqual(totals(),[1,1,0,1]);
  assert(view().includes('physical-server')&&!view().includes('virtual-server'));
  assert(view().includes('创建裸金属实例')&&!view().includes('创建实验实例'));
  Object.assign(page.state,{filter:'physical',notice:'notice-physical',confirm:'confirmed',ack:true});
  page.switchScope('lab');
  assert.equal(page.state.filter,'');
  assert.equal(page.state.ack,false);
  assert.deepEqual(totals(),[1,0,1,1]);
  assert(view().includes('virtual-server')&&!view().includes('physical-server'));
  assert(view().includes('创建实验实例')&&!view().includes('创建裸金属实例'));
  assert(!view().includes('notice-physical'));
  assert(!view().includes('/compute/baremetal-node-admin'));
  page.details(physicalServer);
  assert.equal(page.state.phase,'');
  page.session=async()=>({client:{options:async()=>mixed}});
  await page.prepare();
  assert.equal(page.state.phase,'create');
  assert.deepEqual(page.state.options,lab);
  assert(view().includes(labNet.name)&&!view().includes(physicalNet.name));
  assert(view().includes(labImage.name)&&view().includes(legacyImage.name)&&!view().includes(options.images[0].name));
  page.switchScope('physical');
  assert.equal(page.state.scope,'lab');
  page.state.phase='';
  page.switchScope('physical');
  await page.prepare();
  assert.deepEqual(page.state.options,production);
  assert(view().includes(physicalNet.name)&&!view().includes(labNet.name));
  assert(!view().includes(labImage.name)&&!view().includes(legacyImage.name)&&view().includes(options.images[0].name));
  Object.assign(page.state,{phase:'detail',action:'',detail:assigned,node:hardware,originalImage:mismatch});
  const buttons=()=>Array.from(items(page.render())).filter(item=>item.tag==='button').map(item=>item.children[0]);
  assert(!buttons().includes('原机重建')&&buttons().includes('重启'));
  assert(view().includes(imageId)&&view().includes('source-image')&&view().includes('已禁用原机重建'));
  page.state.originalImage=null;
  assert(view().includes(imageId)&&!buttons().includes('原机重建'));
  page.state.originalImage=await client.originalImage(assigned);
  assert(buttons().includes('原机重建'));
  Object.assign(page.state,{phase:'detail',action:'',detail:{...physicalServer,status:'BUILD',
    'OS-EXT-STS:task_state':'spawning',created:'2026-03-04T06:25:00Z'},
    node:{...hardware,provision_state:'wait call-back',power_state:'power on'},
    events:[{action:'create',start_time:'2026-03-04T06:25:00.000000'}]});
  assert(view().includes('部署中')&&view().includes('等待装机程序回连')&&view().includes('创建实例'));
  const time=new Date('2026-03-04T06:25:00Z').toLocaleString('zh-CN',{hour12:false});
  assert.equal(view().split(time).length-1,2);
  page.state.node.deploy_step={step:'write_image'};
  assert(view().includes('写入系统镜像')&&!view().includes('等待装机程序回连'));
  page.state.node.provision_state='active';
  assert(view().includes('部署完成')&&!view().includes('写入系统镜像'));
  // Nova action lists contain only a generic failure. Expand via the same
  // instance and request, strip traces and require a finished compute job.
  const row={action:'rebuild',request_id:'req-'+nodeId,instance_uuid:sid,
    start_time:'2026-03-04T06:25:00.000000',updated_at:'2026-03-04T06:25:31.000000',message:'Error'};
  const newer={...row,request_id:'req-'+imageId,start_time:'2026-03-04T06:30:00.000000',message:null};
  const acceptance={event:'rebuild_server',start_time:row.start_time,finish_time:row.start_time,result:'Success'};
  const failure={event:'compute_rebuild_instance',start_time:row.start_time,finish_time:row.updated_at,
    result:'Error',details:"Failed to prepare to deploy: Redfish exception occurred. Error: 'str' object has no attribute 'get'",
    traceback:'private-trace',host:'private-host'};
  const complete={...failure,details:null,start_time:newer.start_time,finish_time:'2026-03-04T06:31:06.000000',result:'Success'};
  let events=[failure,acceptance],fallback=false,deny=false,wrong=false;
  const calls=[];
  const eventApi=new Function('fetch',read('bms-api.js')+'\nreturn baremetalAPI();')(async(url,opts)=>{
    const version=opts.headers['OpenStack-API-Version'];
    calls.push(version);
    assert.equal(opts.method,'GET');
    if(url.endsWith('/os-instance-actions?limit=20'))return {ok:true,status:200,headers:{get:()=>null},
      json:async()=>({instanceActions:[row,newer,{...row,instance_uuid:imageId},{...row,request_id:'../other'}]})};
    const item=url.endsWith(newer.request_id)?newer:row;
    const code=deny?403:fallback&&version==='compute 2.84'?406:200;
    return {ok:code===200,status:code,headers:{get:()=>null},
      json:async()=>({instanceAction:{...item,instance_uuid:wrong?imageId:sid,events}})};
  });
  const reader=eventApi.connect(profile);
  const history=await reader.history(sid);
  assert.deepEqual(history.map(e=>e.request_id),[newer.request_id,row.request_id]);
  const bad=await reader.actionDetail(history[1]);
  assert.equal(calls.at(-1),'compute 2.84');
  assert.equal(bad.state,'failed');
  assert(bad.reason.includes('部署准备')&&bad.reason.includes('Redfish'));
  assert(!JSON.stringify(bad).includes('private-'));
  assert.deepEqual(bad.steps.map(e=>e.name).sort(),['compute_rebuild_instance','rebuild_server']);
  await assert.rejects(reader.actionDetail({...row,request_id:'../x'}));
  wrong=true;
  await assert.rejects(reader.actionDetail(history[1]));
  wrong=false;
  deny=true;
  await assert.rejects(reader.actionDetail(history[1]),err=>err.status===403);
  deny=false;fallback=true;events=[{...failure,details:'sensitive payload'}];
  assert.equal((await reader.actionDetail(history[1])).reason,'');
  assert.deepEqual(calls.slice(-2),['compute 2.84','compute 2.79']);
  fallback=false;events=[acceptance];
  assert.equal((await reader.actionDetail(history[0])).state,'unknown');
  events=[{...complete,finish_time:null,result:null}];
  assert.equal((await reader.actionDetail(history[0])).state,'pending');
  events=[complete];
  const ok=await reader.actionDetail(history[0]);
  assert.equal(ok.state,'ok');
  page.state.events=history;
  page.state.results={[row.request_id]:{...bad,version:row.updated_at},[newer.request_id]:{...ok,version:newer.updated_at}};
  assert(view().includes('执行整机重建失败')&&view().includes('后续原机重建已成功'));
  assert(view().includes('31 秒')&&view().includes('1 分 6 秒'));
  assert(!view().includes('private-trace')&&!view().includes('private-host'));
  const seen=calls.length;
  await page.loadEvents(reader,history,()=>true);
  assert.equal(calls.length,seen);
  page.state.events=[history[1]];
  assert(!view().includes('后续原机重建已成功'));
  page.state.results={};
  Object.assign(page.state,{phase:'detail',action:'release',detail:physicalServer,node:{...hardware,automated_clean:false}});
  assert(view().includes('自动清理已关闭'));
  assert(!view().includes('自动清理已启用'));
  page.session=()=>{submits++;throw Error('unexpected submission');};
  Object.assign(page.state,{write:true,admin:true,phase:'review',action:'',form:config,options,capacity:0,ack:true,confirm:config.name});
  await page.submit();
  Object.assign(page.state,{capacity:1,ack:false});
  await page.submit();
  Object.assign(page.state,{ack:true,confirm:'wrong'});
  await page.submit();
  Object.assign(page.state,{phase:'detail',action:'rebuild',detail:assigned,node:hardware});
  await page.submit();
  Object.assign(page.state,{ack:false,confirm:assigned.name});
  await page.submit();
  assert.equal(submits,0);
  console.log('PASS: BMS catalog, scoped images, ownership, explicit review, release and rebuild guards, placement and ECS pagination');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
