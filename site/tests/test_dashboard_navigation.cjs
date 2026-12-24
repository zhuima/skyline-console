// Both presentations use the same Ironic, Nova, Glance and Neutron catalog.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.existsSync(path.join(__dirname, 'dashboard.js')) ? __dirname : path.join(__dirname, '../console');
const dashboard = fs.readFileSync(path.join(src, 'dashboard.js'), 'utf8');
const React = {
  Component:class { setState(patch) { Object.assign(this.state,patch); } },
  createElement:(tag,props,...children)=>({tag,props,children}),
};
async function check(show, glance, expected) {
  let queries=0;
  const endpoints={ironic:'/api/openstack/regionone/ironic',nova:'nova',neutron:'network'};
  if(glance) endpoints.glance='glance';
  const create = vm.runInNewContext(dashboard+'\ncreateDashboard;',{
    AbortController, setTimeout, clearTimeout,
    window:{siteVmCapacity:{async overview(){queries++;return null;}}},
    fetch:async url=>({ok:true,json:async()=>{
      if(url.endsWith('/profile'))return {endpoints,keystone_token:'test',roles:[{name:'admin'}]};
      if(url.endsWith('/site-events'))return {nodes:[],events:[],generated_at:new Date().toISOString()};
      if(url.includes('/v1/nodes?'))return {nodes:[]};
      throw Error('Unexpected request');
    }}),
  });
  const Dashboard=create(React,'a',show);
  const component=new Dashboard();
  component.running=true;
  await component.reload();
  assert.equal(component.state.error,'');
  assert.equal(queries,Number(expected));
  const rendered=JSON.stringify(component.render());
  for(const text of ['云主机 ECS','计算服务 → 云主机 ECS','/compute/instance-admin','创建云主机','镜像模板','资源规格','计算节点','项目配额余量']){
    assert.equal(rendered.includes(text),expected,text);
  }
  for(const text of ['Ironic 可用状态 0 台','基础设施 → 物理服务器','未核验网口和业务占用','不保证可交付','运行日志','VPC 网络与子网','安全组']){
    assert(rendered.includes(text),text);
  }
  assert(!/暂无空闲整机|可部署 [0-9]+ 台/.test(rendered));
  component.state.nodes=[
    {uuid:'n1',provision_state:'active'},
    {uuid:'n2',provision_state:'available',maintenance:true},
    {uuid:'n3',provision_state:'available',health:'warning'},
    {uuid:'n4',provision_state:'available',target_power_state:'power on'},
  ];
  const present=JSON.stringify(component.render());
  for(const text of ['Ironic 可用状态 3 台','2 台维护或执行任务中','1 台有硬件告警','Ironic 已部署','未核验网口和业务占用']){
    assert(present.includes(text),text);
  }
}
function physicalInventory() {
  const create = vm.runInNewContext(dashboard+'\ncreateDashboard;', {window:{}});
  const Dashboard=create(React,'a');
  const component=new Dashboard();
  const physical={uuid:'real-id',name:'real-nova',power_state:'power on',driver:'ipmi',
    provision_state:'active',health:'ok',extra:{nova_managed:true,hardware_inventory:{
      memory_gib:64,processors:[{core_count:12}],drives:[{}]}}};
  const trial={uuid:'test-id',name:'trial-only',provision_state:'available',target_power_state:'power on',
    power_state:'power on',health:'critical',extra:{nova_managed:true,virtual_hardware:true}};
  const byClass={...trial,uuid:'class-id',name:'lab-class-only',resource_class:'BMS_LAB',
    extra:{nova_managed:true}};
  const warning={uuid:'second-id',name:'real-standalone',provision_state:'available',health:'warning',
    extra:{hardware_inventory:{memory_gib:32,processors:[{core_count:4}],drives:[{}]}}};
  const events=['test-id','lab-class-only','real-id','real-standalone','retired-id']
    .map(node=>({node,level:'warn',message:'event-'+node}));
  Object.assign(component.state,{nodes:[physical,trial,byClass,warning],hasLogs:true,events,
    showWarnings:true,hasBms:true,pending:false});
  const tree=component.render();
  const all=JSON.stringify(tree);
  for(const text of ['real-nova','real-standalone','event-real-id','event-real-standalone',
    'Ironic 可用状态 1 台','1 台有硬件告警','Nova 纳管真机 1 台','另有 2 台虚拟实验节点',
    '/compute/baremetal-instance','/compute/baremetal-node-admin/detail/real-id']) {
    assert(all.includes(text),text);
  }
  for(const text of ['trial-only','test-id','lab-class-only','class-id','event-retired-id',
    '台维护或执行任务中','严重'])assert(!all.includes(text),text);
  const items=function* (value) {
    if(Array.isArray(value))for(const item of value)yield* items(item);
    else if(value?.tag){yield value;yield* items(value.children);}
  };
  const values=cls=>Array.from(items(tree)).filter(item=>item.props?.className===cls)
    .map(item=>item.children[0]);
  assert.deepEqual(values('dh-count'),['2','1','0','1']);
  assert.deepEqual(values('dh-denominator'),[' / 2',' / 2',' / 2']);
  const assets=Array.from(items(tree)).find(item=>item.props?.className==='dh-card dh-assets');
  assert.deepEqual(Array.from(items(assets)).filter(item=>item.tag==='strong')
    .map(item=>item.children[0]),['16','96','2']);
  component.state.nodes=[trial,byClass];
  const empty=JSON.stringify(component.render());
  assert(empty.includes('Nova 纳管真机 0 台'));
  assert(empty.includes('还没有已登记的物理服务器'));
  assert(empty.includes('Ironic 可用状态 0 台'));
  assert(!empty.includes('/detail/'));
  assert(!empty.includes('event-'));
}
physicalInventory();
Promise.all([check(false,true,false),check(true,true,true),check(true,false,false)])
  .then(()=>console.log('PASS: dashboard links, server capacity queries and catalog fallback'))
  .catch(error=>{console.error(error);process.exitCode=1;});
