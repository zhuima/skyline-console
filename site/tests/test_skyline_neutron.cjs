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
for (const name of ['main','base','basic','network','common']) {
  const file = path.join(dir,name+'.bundle.1663167892.js');
  const text = bundles[name] = fs.readFileSync(file, 'utf8');
  assert.equal(zlib.gunzipSync(fs.readFileSync(file+'.gz')).toString('utf8'),text);
  const script = new vm.Script(text, {filename: file});
  if(name === 'main') continue;
  const window = {};
  script.runInNewContext({window,t:s=>s},{timeout:2000});
  Object.assign(modules,window.webpackJsonp[0][1]);
}
const identity = x=>x;
const mocked = {
  0: {createElement:()=>null, Component:class {constructor(props){this.props=props;}}},
  19: Object.defineProperty, 21: x=>({default:x}),
  25: Object.getOwnPropertyDescriptor, 27: ()=>Array.prototype.forEach,
  32: ()=>Array.prototype.filter, 33: Object.keys, 36: (obj,k,v)=>{obj[k]=v;},
  44: Object.getOwnPropertySymbols, 45: Object.getOwnPropertyDescriptors,
  46: Object.defineProperties, 51: identity, 57: ()=>Array.prototype.map,
  62: (obj,keys)=>Object.fromEntries(Object.entries(obj).filter(([k])=>!keys.includes(k))),
  65: Promise, 76:{qosEndpoint:()=>false}, 90: ()=>Array.prototype.indexOf,
  160: WeakMap, 228:{createAndMore:(network,subnet)=>({network,subnet})},
  336: {associateFip:identity,edit:(_id,edit)=>edit},
  406: {inject:()=>identity,observer:identity},407:{list:{data:[]}},
  556: {ipValidate:{},nameTypeValidate:{}},
  605: {physicalNetworkArray:['flat'],segmentationNetworkArray:[],segmentationNetworkRequireArray:[],
        getAllocationPools:identity,getHostRouters:identity},
  1193: {ModalAction:class{}},1203:{checkSystemAdmin:()=>true},
  1571:{availableZones:[]}
};
function load(id) {
  const exports = {};
  modules[id]({},exports,n=>mocked[n]||{});
  return exports;
}
const normalized = obj => JSON.parse(JSON.stringify(obj));
const body = bundles.basic;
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
assert.deepEqual(normalized(menu.originMenu.map(e=>e.key)),['overviewAdmin','computeAdmin','/identity']);
assert(!bundles.main.includes('e.skylineExtensionClient.servers(),e.portClient.list(t)'));
assert(!bundles.network.includes('t("Create Instance")'));
assert(!bundles.network.includes('t("Show Instance")'));
console.log('PASS: bundle syntax + gzip, project and admin routes, missing-service fallback, topology');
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
console.log('PASS: floating IP association to port, edit without QoS');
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
  const {Topology} = load(3780);
  const topo=new Topology({match:{params:{}}});
  topo.renderG6=()=>calls.push('render');
  await topo.initTopo();
  assert.deepEqual(calls, ['subnets','render','routers','render']);
  const pending=topo.initTopo();
  topo.componentWillUnmount();
  await pending;
  assert.deepEqual(calls, ['subnets','render','routers','render','subnets']);
  console.log('PASS: topology fetch order and navigation during fetch');
}
checkTopo().catch(err=>{console.error(err);process.exitCode=1;});
