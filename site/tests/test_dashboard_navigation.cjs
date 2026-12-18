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
  for(const text of ['云主机列表','创建云主机','镜像模板','资源规格','虚拟化宿主机','项目配额余量']){
    assert.equal(rendered.includes(text),expected,text);
  }
  for(const text of ['可部署 0 台','裸金属服务器','运行日志','VPC 网络与子网','安全组']){
    assert(rendered.includes(text),text);
  }
}
Promise.all([check(false,true,false),check(true,true,true),check(true,false,false)])
  .then(()=>console.log('PASS: dashboard links, server capacity queries and catalog fallback'))
  .catch(error=>{console.error(error);process.exitCode=1;});
