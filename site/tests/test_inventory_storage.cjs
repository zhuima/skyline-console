// The same inventory card renders current chassis drives and historical OS records.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'inventory-card.js'),'utf8');
const react={createElement:(type,props,...children)=>({type,props,children})};
const Card=new Function('v','r','return class {'+src+'}')({default:react},id=>{
  if(id===1558)return {default:{summaryBlockReason:n=>n.blocked}};
  assert.equal(id,1249);
  return {default:'Action'};
});
const previous={collected_at:'2025-01-15T07:20:30Z',source:'Redfish / Ubuntu',
  drives:[{name:'OS disk',serial_number:'old-disk'}],
  volumes:[{name:'old-volume',raid_type:'RAID1',member_serials:['old-member']}]};
const partial={storage_status:'controller_unavailable',source:'Redfish',drives:[{name:'current-drive'}],
  volumes:[],previous_storage:previous};
function render(hw,overrides={}){
  const card=new Card();
  card.isAdminPage=true;
  card.props={};
  card.detailData={uuid:'demo',driver:'redfish',provision_state:'available',blocked:'受限。',
    extra:{hardware_inventory:hw},...overrides};
  const {options,button}=card.inventoryCard;
  return {button,...Object.fromEntries(options.map(row=>[row.label,row.content]))};
}
const text=el=>el?.children?el.children.filter(Boolean).map(text).join(' '):String(el);
const off=render({...previous,collection_status:'waiting_for_power'});
assert.match(text(off['采集状态']),/历史快照.*开机后自动补采/);
assert.equal(render(previous)['采集状态'],undefined);
const rows=render(partial);
assert.match(text(rows['存储提示']),/RAID 控制器未返回明细.*无法确认 RAID 卷和全部成员盘/);
assert.match(text(rows['物理磁盘']),/^1 块.*current-drive/);
assert.doesNotMatch(text(rows['物理磁盘']),/old-|OS disk/);
assert.equal(rows['RAID 逻辑卷'],undefined);
const history=rows['历史存储'];
assert.equal(history.type,'details');
assert.equal(history.children[0].type,'summary');
assert.ok(!history.props.open);
assert.match(text(history),/2 条历史记录.*不计入当前物理盘.*Redfish \/ Ubuntu.*2025.*15:20:30/);
assert.match(text(history),/历史磁盘.*old-disk.*历史逻辑卷.*old-volume.*RAID1.*old-member/);
assert.doesNotMatch(text(history),/current-drive/);
for(const previous_storage of [undefined,{}, {drives:[],volumes:[]}]){
  const current=render({...partial,previous_storage});
  assert.ok(current['存储提示']);
  assert.equal(current['历史存储'],undefined);
}
const restored=render({...partial,storage_status:undefined,detail_for_summary_at:'2026-02-01T10:00:00Z',
  volumes:[{name:'current-volume',member_serials:['new-member']}]});
assert.equal(restored['存储提示'],undefined);
assert.equal(restored['历史存储'],undefined);
assert.match(text(restored['RAID 逻辑卷']),/current-volume.*new-member/);
assert.doesNotMatch(JSON.stringify(restored),/old-volume|old-disk/);
assert.equal(render(previous)['物理磁盘'],undefined);
for(const provision_state of ['active','available']){
  const card=render(partial,{provision_state});
  assert.match(text(card['巡检提示']),/手动巡检.*后台定期采集/);
  assert.equal(card.button.children[0].props.title,text(card['巡检提示']));
  assert.ok(card.button.children[0].props.disabled);
}
assert.equal(render(partial,{driver:'ipmi'})['巡检提示'],undefined);
assert.equal(render(partial,{blocked:''})['巡检提示'],undefined);
assert.equal(text(render(partial,{provision_state:'enroll'})['巡检提示']),'受限。');
console.log('PASS partial storage, independent history, recovered volumes and manual inspection guidance');
