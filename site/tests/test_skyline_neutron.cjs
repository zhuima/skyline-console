// Offline checks for this site's rebuilt Skyline 8.0.0 console.
// node test_skyline_neutron.cjs /path/to/console
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const zlib = require('node:zlib');
const dir = process.argv[2];
if (!dir) throw Error('Specify the built console directory.');
const bundles = {};
const modules = {};
for (const name of ['main','base','basic','network','common','compute']) {
  const file = path.join(dir,name+'.bundle.1663167892.js');
  const text = bundles[name] = fs.readFileSync(file, 'utf8');
  assert.equal(zlib.gunzipSync(fs.readFileSync(file+'.gz')).toString('utf8'),text);
  const script = new vm.Script(text, {filename: file});
  if(name === 'main') continue;
  const window = {};
  script.runInNewContext({window,t:s=>s,setTimeout},{timeout:2000});
  Object.assign(modules,window.webpackJsonp[0][1]);
}
const identity = x=>x;
const catalog = {};
const mocked = {
  0: {createElement:()=>null, Component:class {constructor(props){this.props=props;}}},
  19: Object.defineProperty, 21: x=>({default:x}),
  25: Object.getOwnPropertyDescriptor, 27: ()=>Array.prototype.forEach,
  32: ()=>Array.prototype.filter, 33: Object.keys, 36: (obj,k,v)=>{obj[k]=v;},
  44: Object.getOwnPropertySymbols, 45: Object.getOwnPropertyDescriptors,
  46: Object.defineProperties, 51: identity, 57: ()=>Array.prototype.map,
  62: (obj,keys)=>Object.fromEntries(Object.entries(obj).filter(([k])=>!keys.includes(k))),
  65: Promise, 76:{qosEndpoint:()=>false,getOriginEndpoint:key=>catalog[key]}, 90: ()=>Array.prototype.indexOf,
  160: WeakMap, 228:{createAndMore:(network,subnet)=>({network,subnet})},
  336: {associateFip:identity,edit:(_id,edit)=>edit},
  406: {inject:()=>identity,observer:identity},407:{list:{data:[]}},
  556: {ipValidate:{},nameTypeValidate:{}},
  605: {physicalNetworkArray:['flat'],segmentationNetworkArray:[],segmentationNetworkRequireArray:[],
        getAllocationPools:identity,getHostRouters:identity},
  1193: {ModalAction:class{},StepAction:class{}},1203:{checkSystemAdmin:()=>true},
  1571:{availableZones:[]}
};
function load(id) {
  const exports = {};
  modules[id]({},exports,n=>mocked[n]||{});
  return exports;
}
const normalized = obj => JSON.parse(JSON.stringify(obj));
const body = bundles.basic;
// Exercise the two compiled header methods, including the personal-center exit.
const headerStart=body.indexOf('renderConsole(){');
const headerEnd=body.indexOf('renderExtra(){',headerStart);
assert(headerStart>0 && headerEnd>headerStart);
const Header=vm.runInNewContext('(class {' + body.slice(headerStart,headerEnd) + '})',{
  c:{default:{createElement:(_,props,label)=>[props.href,label]}},
  d:{},h:{default:{}},t:identity,
});
function headerLinks(adminPage,personal,admin,services){
  const header=new Header();
  header.props={rootStore:{hasAdminPageRole:admin,endpoints:services}};
  header.isAdminPage=adminPage;
  header.isUserCenterPage=personal;
  return [header.renderConsole(),header.renderAdministrator()].filter(Boolean);
}
const serviceCatalog={ironic:true,nova:true,glance:true,neutron:true};
assert.deepEqual(headerLinks(true,false,true,serviceCatalog),[]);
assert.deepEqual(headerLinks(false,true,true,serviceCatalog),[['/base/overview-admin','返回首页']]);
assert.deepEqual(headerLinks(false,true,false,serviceCatalog),[['/network/networks','返回网络管理']]);
assert.deepEqual(headerLinks(false,false,false,serviceCatalog),[]);
assert.deepEqual(headerLinks(false,false,true,serviceCatalog),[['/base/overview-admin','Administrator']]);
assert.deepEqual(headerLinks(true,false,true,{nova:true}),[['/base/overview','Console']]);
console.log('PASS: standalone header and role-specific personal center links');
const begin = body.indexOf('get originMenu(){');
const menu = vm.runInNewContext('({'+body.slice(begin,body.indexOf('get menu(){',begin))+'})',
  {j:load(1978),A:load(1987),N:{default:{t:identity}},D:{default:()=>[]}});
menu.isAdminPage = menu.hasAdminPageRole = true;
menu.rootStore = {endpoints:{ironic:'test',neutron:'test'}};
const routes = new Map();
function visit(item) {
  if(item.key) {
    assert(!routes.has(item.key), 'Duplicate key '+item.key);
    routes.set(item.key,item.path);
  }
  for(const child of item.children||[]) visit(child);
}
menu.originMenu.forEach(visit);
assert.equal(routes.get('baremetalNodeAdmin'),'/compute/baremetal-node-admin');
// Check the actual route table for a direct visit, including the catch-all order.
const healthItem=menu.originMenu.find(item=>item.key==='systemHealthAdmin');
assert.equal(healthItem.name,'系统健康');
assert.equal(healthItem.level,0);
assert.equal(healthItem.hasChildren,false);
assert.equal(healthItem.path,'/base/system-health-admin');
const baseRoutes=load(2004).default.find(group=>group.path==='/base').routes;
const healthRoute=baseRoutes.find(item=>item.path===healthItem.path||item.path==='*');
assert.equal(healthRoute.path,healthItem.path);
assert.equal(healthRoute.exact,true);
assert.equal(typeof healthRoute.component,'function');
assert.notEqual(healthRoute.component,baseRoutes.find(item=>item.path==='/base/overview-admin').component);
assert(body.includes('this.isAdminPage&&!this.hasAdminPageRole&&(window.location.href="/base/overview")'));
assert.equal(routes.get('overviewAdmin'),'/base/overview-admin');
for (const [k,v] of Object.entries({network:'networks',router:'router',port:'port',fip:'floatingip',securityGroup:'security-group'})) {
  assert.equal(routes.get(k),'/network/'+v);
  assert.equal(routes.get(k+'Admin'),'/network/'+v+'-admin');
}
assert.equal(routes.get('networkTopo'),'/network/topo');
menu.hasAdminPageRole = false;
assert.deepEqual(normalized(menu.originMenu.map(e=>e.key)),['/network']);
menu.hasAdminPageRole = true;
delete menu.rootStore.endpoints.neutron;
assert.deepEqual(normalized(menu.originMenu.map(e=>e.key)),['overviewAdmin','computeAdmin','/identity','systemHealthAdmin']);
const endpoints=menu.rootStore.endpoints;
endpoints.neutron='test';
endpoints.nova='test';
assert(!menu.originMenu.some(item=>item.key==='compute'), 'Glance unavailable');
const section=key=>menu.originMenu.find(item=>item.key===key);
assert.equal(section('computeAdmin').name,'基础设施');
assert.deepEqual(normalized(section('computeAdmin').children.map(item=>item.name)),['物理服务器']);
endpoints.glance='test';
routes.clear();
menu.originMenu.forEach(visit);
assert.notEqual(routes.get('compute'),routes.get('computeAdmin'));
// Sidebar choices must leave all authorized deep links registered.
const showVM = process.env.SKYLINE_VM_NAV_ENABLED === '1';
const showECS = (process.env.SKYLINE_ECS_SIDEBAR_ENABLED ?? process.env.SKYLINE_VM_NAV_ENABLED ?? '1') === '1';
const vmKeys = [...(showECS ? ['compute'] : []), ...(showVM ? ['vmCatalog'] : [])];
const sidebarKeys=()=>normalized(menu.originMenu.filter(item=>!item.sidebarHidden).map(item=>item.key));
assert.deepEqual(sidebarKeys(),['overviewAdmin','computeAdmin',...vmKeys,'/network','/identity','systemHealthAdmin']);
assert(bundles.base.includes('(D(0),D(201).Link,'+showVM+')},t="/base"'));
const visibleKeys=key=>normalized(menu.originMenu.find(group=>group.key===key).children
  .filter(item=>!item.sidebarAlias&&!item.sidebarHidden).map(item=>item.key));
assert.deepEqual(normalized(menu.originMenu.map(e=>e.key)),
  ['overviewAdmin','computeAdmin','compute','vmCatalog','/network','/identity','systemHealthAdmin']);
assert.deepEqual(visibleKeys('computeAdmin'),showECS ?
  ['baremetalNodeAdmin','hypervisorAdmin','aggregateAdmin'] : ['baremetalNodeAdmin']);
assert.deepEqual(normalized(section('computeAdmin').children.map(item=>item.name)),
  ['物理服务器','计算节点','主机聚合']);
assert.equal(section('compute').name,'计算服务');
assert.deepEqual(visibleKeys('compute'),['instanceAdmin','baremetalInstance','keypair','serverGroup']);
assert.equal(section('compute').children.find(item=>item.key==='instanceAdmin').name,'云主机 ECS');
assert.deepEqual(visibleKeys('vmCatalog'),['imageAdmin','flavorAdmin','instanceSnapshotAdmin']);
assert.deepEqual(visibleKeys('/network'),['network','securityGroup','router','fip','port','networkTopo','networkAdmin']);
const scopeLinks=menu.originMenu.flatMap(group=>(group.children||[]).filter(item=>item.sidebarAlias));
assert.equal(scopeLinks.length,9);
for(const alias of scopeLinks) {
  const section=menu.originMenu.find(group=>group.children?.some(item=>item.key===alias.sidebarAlias));
  const main=section.children.find(item=>item.key===alias.sidebarAlias);
  assert(!main.sidebarAlias);
  assert.equal(alias.scopeLink,main.path);
  assert.equal(main.scopeLink,alias.path);
  assert(!alias.hidden,'route registration must include alternate scopes');
}
assert(body.includes('if(e.sidebarAlias||e.sidebarHidden)return null;'));
assert(body.includes('e[1].sidebarAlias||e[1].key'));
assert.equal(routes.get('instanceCreate'),'/compute/instance/create');
assert(routes.get('instanceDetail').test('/compute/instance/detail/id-1'));
assert(routes.get('instanceDetailAdmin').test('/compute/instance-admin/detail/id-1'));
assert.equal(routes.get('imageCreateAdmin'),'/compute/image-admin/create');
assert.equal(routes.get('imageCreate'),'/compute/image/create');
assert(!routes.has('ironicCreate'));
assert.equal(routes.get('overviewAdmin'),'/base/overview-admin');
assert.equal(routes.get('networkTopo'),'/network/topo');
assert.equal(routes.get('networkAdmin'),'/network/networks-admin');
for(const [key,route] of Object.entries({
  instance:'instance',instanceCreate:'instance/create',instanceAdmin:'instance-admin',
  image:'image',imageAdmin:'image-admin',flavor:'flavor',flavorAdmin:'flavor-admin',
  flavorCreateAdmin:'flavor-admin/create',keypair:'keypair',hypervisorAdmin:'hypervisors-admin',
  aggregateAdmin:'aggregates-admin',baremetalNodeAdmin:'baremetal-node-admin',
})) assert.equal(routes.get(key),'/compute/'+route);
menu.isAdminPage=false;
assert(menu.originMenu.some(item=>item.key==='computeAdmin'), 'admin can navigate back');
menu.hasAdminPageRole=false;
assert.deepEqual(normalized(menu.originMenu.map(e=>e.key)),['compute','vmCatalog','/network']);
assert.deepEqual(sidebarKeys(),[...vmKeys,'/network']);
assert.deepEqual(visibleKeys('compute'),['instance','baremetalInstance','keypair','serverGroup']);
assert.equal(section('compute').children.find(item=>item.key==='instance').name,'云主机 ECS');
assert.deepEqual(visibleKeys('vmCatalog'),['image','flavor','instanceSnapshot']);
assert.deepEqual(visibleKeys('/network'),['network','securityGroup','router','fip','port','networkTopo']);
assert(!menu.originMenu.some(group=>group.children?.some(item=>item.scopeLink)));
routes.clear();
menu.originMenu.forEach(visit);
assert(routes.has('instanceCreate'));
for(const key of ['computeAdmin','baremetalNodeAdmin','hypervisorAdmin','aggregateAdmin','flavorCreateAdmin','instanceAdmin','/identity','networkAdmin','systemHealthAdmin'])
  assert(!routes.has(key));
console.log('PASS: bundle syntax + gzip, project and admin routes, missing-service fallback, Nova and standalone Ironic');
const {CreateNetwork} = load(1570);
const net = new CreateNetwork();
net.state={}; net.currentProjectId='tenant';
const project = net.onSubmit({...net.defaultValue,name:'vpc'});
assert.equal(project.network['provider:network_type'],undefined);
assert.equal(project.network.availability_zone_hints, undefined);
assert.equal(project.subnet.enable_dhcp,true);
net.isAdminPage=true;
assert(net.formItems.find(it=>it.name==='availableZone').hidden);
const admin = net.onSubmit({...net.defaultValue,name:'geneve'});
assert.equal(admin.network['provider:network_type'],'geneve');
assert(!('provider:physical_network' in admin.network));
const flat = net.onSubmit({...net.defaultValue,provider_network_type:'flat',name:'external'});
assert.equal(flat.network['provider:physical_network'],'provider');
assert.equal(flat.subnet.enable_dhcp,false);
const {Create} = load(1575);
const router = new Create();
router.store = {create:identity};
assert.deepEqual(normalized(router.onSubmit({name:'r1',openExternalNetwork:true,externalNetwork:{selectedRows:[{id:'ext'}]}})),
  {name:'r1',external_gateway_info:{network_id:'ext'}});
console.log('PASS: tenant network, OVN provider networks, router gateway, no AZ hints');
const {Associate} = load(3566);
const fip = new Associate();
fip.item = {id:'fip1',floating_ip_address:'198.51.100.15'};
assert.equal(fip.defaultValue.resourceType,'port');
assert.equal(fip.resourceTypeMap.length,1);
const request=fip.onSubmit({...fip.defaultValue,virtual_adapter:{selectedRows:[{id:'eth'}]},
  fixed_ip_address:{selectedRows:[{fixed_ip_address:'10.0.0.2'}]}});
assert.deepEqual(normalized(request),{id:'fip1',port_id:'eth',fixed_ip_address:'10.0.0.2'});
const {Edit} = load(3569);
const edit = new Edit();
edit.item = fip.item;
assert.deepEqual(normalized(edit.onSubmit({description:'test'})),{description:'test'});
Object.assign(catalog,{nova:'test',glance:'test'});
assert.equal(fip.defaultValue.resourceType,'instance');
assert.deepEqual(normalized(fip.resourceTypeMap.map(option=>option.value)),['instance','port']);
const instanceFip=fip.onSubmit({...fip.defaultValue,port:{selectedRows:[
  {port_id:'vm-port',fixed_ip_address:'10.0.0.3'}
]}});
assert.deepEqual(normalized(instanceFip),{id:'fip1',port_id:'vm-port',fixed_ip_address:'10.0.0.3'});
console.log('PASS: floating IP association to port or instance, edit without QoS');
async function checkTopo() {
  const calls = [];
  mocked[228].NetworkStore = class {
    constructor(){this.topology={};}
    async fetchTopoNetwork(){calls.push('subnets');this.topology.networks=[];}
    async fetchTopo(){calls.push('routers');}
  };
  mocked[51] = gen=>async function(...args) {
    const iterator=gen.apply(this,args);
    let result=iterator.next();
    while(!result.done) result=iterator.next(await result.value);
    return result.value;
  };
  const {Attach} = load(3573);
  assert(await Attach.allowed({device_id:''}));
  assert(!await Attach.allowed({device_id:'vm1'}));
  delete catalog.nova;
  assert(!await Attach.allowed({device_id:''}));
  // Exercise the emitted topology service selection with and without Nova.
  const source=bundles.main;
  const start=source.indexOf('e.routerClient.list(t),',source.indexOf('fetchTopo(){'));
  const serverExpr=source.slice(start+'e.routerClient.list(t),'.length,
    source.indexOf(',e.portClient.list(t)',start));
  const selectServers=vm.runInNewContext('(e,n)=>'+serverExpr);
  let queries=0;
  const servers=()=>{queries++;return {servers:[{id:'vm1'}]};};
  const getServers=()=>selectServers({skylineExtensionClient:{servers}},id=>mocked[id]);
  assert.equal(getServers().servers.length,0);
  assert.equal(queries,0);
  catalog.nova='test';
  assert.equal(getServers().servers[0].id,'vm1');
  assert.equal(queries,1);
  const {Topology} = load(3780);
  const topo=new Topology({match:{params:{}}});
  assert.equal(topo.enableNova,false);
  topo.props.rootStore={endpoints:catalog};
  assert.equal(topo.enableNova,true);
  topo.renderG6=()=>calls.push('render');
  await topo.initTopo();
  assert.deepEqual(calls, ['subnets','render','routers','render']);
  const pending=topo.initTopo();
  topo.componentWillUnmount();
  await pending;
  assert.deepEqual(calls, ['subnets','render','routers','render','subnets']);
  console.log('PASS: topology, Nova instance query and port attachment, navigation during fetch');
  const {StepCreate}=load(1253);
  const create=new StepCreate();
  create.props={rootStore:{checkEndpoint:key=>!!catalog[key]}};
  create.state={data:{}};
  create.setState=data=>Object.assign(create.state,data);
  const requests=[];
  create.projectStore={
    fetchProjectNovaQuota:async()=>requests.push('nova'),
    fetchProjectCinderQuota:async()=>requests.push('cinder')
  };
  assert(await StepCreate.allowed(null,{isAdminPage:false}));
  assert(!await StepCreate.allowed(null,{isAdminPage:true}));
  assert.equal(StepCreate.path(),'/compute/instance/create');
  assert.equal(load(1195).canCreateIronicByEndpoint(),false);
  await create.getQuota();
  assert.equal(create.state.quotaLoading,false);
  assert.deepEqual(requests,['nova']);
  const data={source:{value:'image'},image:{selectedRowKeys:['img-id']}};
  assert.deepEqual(normalized(create.getVolumeAndImageData(data)),{imageRef:'img-id'});
  catalog.cinder='test';
  await create.getQuota();
  assert.deepEqual(requests,['nova','nova','cinder']);
  console.log('PASS: project VM wizard, local image boot, optional Cinder quotas');
}
// Load the actual compiled Ironic list and test its page-local store.
async function checkPhysicalScope(){
  const view={};
  const real={uuid:'physical',driver:'ipmi',name:'lab-hardware',pxeCount:0};
  const nova={uuid:'nova-real',extra:{nova_managed:true},provision_state:'active',pxeCount:1};
  const vm={uuid:'vm',extra:{virtual_hardware:true},provision_state:'active'};
  const trial={uuid:'trial',resource_class:'BMS_LAB',pxeCount:0};
  const mixed=[real,nova,vm,trial];
  const next='https://invalid.example/ignored';
  const pages={first:{nodes:[vm],next},vm:{nodes:[real,trial],next},trial:{nodes:[nova]}};
  class IronicStore {
    calls=[];
    async listFetchByClient(params){
      this.calls.push(params);
      return pages[params.marker||'first'];
    }
  }
  const deps={...mocked,1194:class{},1225:{IronicStore},201:{Link:'Link'},
    1271:{default:{Text:'Text'}},0:{createElement:(type,props,...children)=>({type,props,children})}};
  modules[3672]({},view,id=>deps[id]||{});
  const list=new view.BareMetalNode();
  list.init();
  for(const store of [list.store,list.downloadStore]){
    assert.deepEqual(normalized(await store.requestList({driver:'filter'})),[real,nova]);
    assert.deepEqual(normalized(store.calls),[
      {driver:'filter'},{driver:'filter',marker:'vm'},{driver:'filter',marker:'trial'}]);
  }
  assert.equal(IronicStore.prototype.requestList,undefined);
  assert.equal(list.getCheckboxProps(real).disabled,false);
  assert.equal(list.getCheckboxProps(nova).disabled,true);
  list.list={data:mixed};
  const metrics=list.renderHeader().children[1].children;
  assert.deepEqual(normalized(metrics.map(m=>m.children[1].children[1].children[0])),[2,1,1]);
  pages.first={nodes:[vm,trial]};
  assert.equal((await list.store.requestList({})).length,0);
  pages.first={nodes:[vm],next};
  pages.vm=pages.first;
  await assert.rejects(list.store.requestList({}),/分页异常/);
  pages.first={nodes:[],next};
  await assert.rejects(list.store.requestList({}),/分页不完整/);
  console.log('PASS: physical inventory, export, raw markers, isolated store and real Nova nodes');
}
checkTopo().then(checkPhysicalScope).catch(err=>{console.error(err);process.exitCode=1;});
