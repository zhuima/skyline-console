// Standalone Ironic list and its port enrichment. No server or real credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const src = fs.existsSync(path.join(__dirname, 'physical-ports.js')) ?
  __dirname : path.join(__dirname, '../console');
const load = (file, name) => vm.runInNewContext(
  fs.readFileSync(path.join(src, file), 'utf8')+'\n'+name, {}, {filename:file});
const enrich = load('physical-ports.js', 'enrichPhysicalNodes');
const create = load('physical-servers.js', 'physicalServers');
const React = {createElement:(tag, props, ...children)=>({tag,props,children})};
const ui = create(React, 'Link', 'Text', {
  powerBadge:v=>'power:'+v, provisionLabel:(v,row,list)=>list?'provision:'+v:'detail'
});
const col = key => ui.columns().find(c=>c.dataIndex===key);
const cell = (key,n) => col(key).render(n[key],n);
function text(el) {
  if(typeof el==='string'||typeof el==='number')return String(el);
  return el?.children?.map(text).join('')||'';
}
const portsText = n => text(cell('pxeCount',n));
const node = uuid => ({uuid,name:'node-'+uuid,portCount:99,pxeCount:99});
const port = (uuid,node_uuid,pxe_enabled) => ({uuid,node_uuid,pxe_enabled});
const next = 'https://example.invalid/next-must-not-be-followed';
async function run(){
  const nodes=[node('a'),node('b'),node('c')];
  nodes[0].extra={hardware_inventory:{serial_number:'demo-sn'}};
  nodes[0].provision_state='active';
  const calls=[];
  const client={async listDetail(params) {
    calls.push({...params});
    if(!params.marker)return {ports:[port('p1','a',false),port('p2','b',false)],next};
    return {ports:[port('p3','other',true),port('p4','a',true),port('p5','a',true)]};
  }};
  await enrich([],client);
  assert.equal(calls.length,0);
  assert.equal(await enrich(nodes,client),nodes);
  assert.deepEqual(calls,[{},{marker:'p2'}]);
  assert.deepEqual(nodes.map(n=>[n.portCount,n.pxeCount]),[[3,2],[1,0],[0,0]]);
  assert.deepEqual(nodes.map(portsText),['2 个','未启用','未登记']);
  assert.match(text(cell('name',nodes[0])),/demo-sn/);
  assert.match(text(cell('name',nodes[1])),/未采集/);
  assert.equal(text(cell('provision_state',nodes[0])),'provision:active');
  assert.match(text(ui.header({data:nodes})),/Ironic 已部署1/);
  assert.match(text(ui.header({data:nodes})),/未启用 PXE 的设备2/);
  assert.match(text(ui.header({data:[],isLoading:true})),/已登记设备—/);

  // A complete empty response is distinct from a failed lookup.
  const fresh=node('a');
  await enrich([fresh],{listDetail:async()=>({ports:[]})});
  assert.equal(fresh.portCount,0);
  assert.equal(portsText(fresh),'未登记');
  const first={ports:[port('p1','a',true)],next};
  for(const broken of [
    null, {}, {ports:'invalid'}, {ports:[{}]}, {ports:[],next},
    {ports:[port(undefined,'a',true)],next}, first, new Error('offline')
  ]){
    const rows=[node('a'),node('b')];
    let count=0;
    await enrich(rows,{async listDetail(){
      if(++count===1)return first;
      if(broken instanceof Error)throw broken;
      return broken;
    }});
    assert.equal(count,2);
    assert.deepEqual(rows.map(n=>[n.portCount,n.pxeCount]),[[null,null],[null,null]]);
    assert.deepEqual(rows.map(portsText),['待核对','待核对']);
    assert.match(text(ui.header({data:rows})),/待核对/);
  }
  // Missing or malformed PXE flags only make the affected node uncertain.
  for(const flag of [undefined,null,'false',1]){
    const rows=[node('a'),node('b')];
    await enrich(rows,{listDetail:async()=>({ports:[
      port('p1','a',flag),port('p2','a',true),port('p3','b',true)
    ]})});
    assert.equal(rows[0].portCount,2);
    assert.deepEqual(rows.map(portsText),['待核对','1 个']);
  }

  // Missing permission or microversion fields must never imply an empty assignment.
  const bare={provision_state:'active',owner:'management-only'};
  for(const [field,empty] of [['instance_uuid','未关联'],['lessee','未记录']]){
    assert.equal(text(cell(field,bare)),'待核对');
    assert.equal(text(cell(field,{...bare,[field]:undefined})),'待核对');
    assert.equal(text(cell(field,{...bare,[field]:null})),empty);
    const value='project-or-instance-identifier';
    const assigned=cell(field,{...bare,[field]:value});
    assert.equal(assigned.props.copyable.text,value);
    assert.match(text(assigned),/^project-/);
  }
  console.log('PASS: standalone node list, paged ports, missing fields and assignment scope');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
