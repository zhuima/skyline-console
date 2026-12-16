// Exercise the shared list and detail renderer without an Ironic connection.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'skyline-deploy-status.js'),'utf8');
const api={provisioningState:{available:'可用',manageable:'可管理',enroll:'登记'}};
const modules={
  0:{createElement:(type,props,...children)=>({type,props,children})},
  201:{Link:'Link'},227:{default:'Tooltip'}
};
new Function('a','r',src)(api,id=>modules[id]);
const render=(state,list,maintenance=false)=>api.provisionLabel(state,
  {uuid:'test-node',provision_state:state,maintenance},list);
const text=el=>typeof el==='string'?el:el.children.filter(Boolean).map(text).join(' ');
for(const list of [true,false]){
  for(const state of ['available','manageable']){
    const tip=render(state,list);
    assert.equal(tip.type,'Tooltip');
    assert.deepEqual(tip.props.trigger,['hover','focus']);
    assert.equal(tip.children[0].props.tabIndex,0);
    assert.equal(text(tip),api.provisioningState[state]);
    const help=text(tip.props.title);
    assert.ok(help.includes(state));
    if(state==='available'){
      assert.match(help,/管理状态 → 部署系统/);
      assert.match(help,/不代表系统已安装/);
    }else{
      assert.match(help,/管理状态 → 设为可部署/);
      assert.match(help,/自动清理.*擦除/);
    }
    const maintenance=text(render(state,list,true).props.title);
    assert.match(maintenance,/维护模式/);
    assert.doesNotMatch(maintenance,/管理状态 →/);
  }
  assert.equal(render('enroll',list),'登记');
  assert.equal(render('other',list),'other');
  for(const state of ['active','deploying','deploy failed']){
    const label=render(state,list);
    assert.equal(label.type,list?'Link':'span');
    if(list)assert.equal(label.props.to,'/compute/baremetal-node-admin/detail/test-node');
  }
}
console.log('PASS provision state hints, maintenance guidance and deployment links');
