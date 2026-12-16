// Exercise the real detail watcher with a fake clock and Ironic field projections.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'skyline-power-status.js'),'utf8');
const oldTime='2026-01-01T10:00:00Z',newTime='2026-01-01T11:00:00Z',later='2026-01-01T11:01:00Z';
const old={serial_number:'TEST',system_uuid:'test-id',source:'Redfish / Ubuntu',collected_at:oldTime};
const summary={...old,source:'Redfish',redfish_summary_at:newTime,collected_at:newTime};
const parts={...summary,detail_for_summary_at:newTime,drives:[{model:'Example'}]};
function watcher(overrides){
  let now=0;
  const calls=[],timers=new Set(),api={};
  const timer=(fn,delay)=>{const entry={fn,delay};timers.add(entry);return entry;};
  class Clock extends Date{static now(){return now;}}
  const events={hidden:false,addEventListener(){},removeEventListener(){}};
  new Function('a','r','document','window','Date','setTimeout','clearTimeout',src)(
    api,()=>({runInAction:fn=>fn()}),events,events,Clock,timer,id=>timers.delete(id));
  const remote={uuid:'first',driver:'redfish',provision_state:'active',inspect_interface:'agent',
    inspection_finished_at:null,maintenance:false,extra:{hardware_inventory:old,untouched:true},...overrides};
  const store={detail:{...remote},client:{show:async (id,{fields})=>{
    assert.equal(id,remote.uuid);
    const keys=fields.split(',');
    calls.push(keys);
    return Object.fromEntries(keys.map(k=>[k,remote[k]]));
  }}};
  const owner={id:remote.uuid,store};
  const watch=api.watchNodePower(owner);
  async function tick(){
    assert.equal(timers.size,1);
    const [next]=timers;
    timers.delete(next);
    now+=next.delay;
    await next.fn();
  }
  return {watch,owner,store,calls,remote,tick};
}

async function run(){
  for(const provision_state of ['active','available','manageable']){
    const {store,remote,tick,calls}=watcher({provision_state});
    remote.extra={hardware_inventory:parts,other:true};
    await tick();
    assert.equal(calls.length,1);
    assert.ok(calls[0].includes('extra'));
    assert.deepEqual(store.detail.extra,{hardware_inventory:parts,untouched:true});
    const snapshot=store.detail;
    for(const hardware_inventory of [
      undefined,{...parts},{...parts,collected_at:oldTime},{...parts,collected_at:later,redfish_summary_at:oldTime},
      {...parts,collected_at:later,system_uuid:'wrong'},{...parts,collected_at:later,serial_number:'wrong'}
    ]){
      remote.extra={hardware_inventory};
      await tick();
      assert.equal(store.detail,snapshot);
    }
    remote.extra={hardware_inventory:{...parts,collected_at:later}};
    await tick();
    assert.equal(store.detail.extra.hardware_inventory.collected_at,later);
  }
  const off=watcher({power_state:'power off'});
  off.remote.extra={hardware_inventory:{...old,collection_status:'waiting_for_power',last_attempted_at:newTime}};
  await off.tick();
  assert.equal(off.store.detail.extra.hardware_inventory.collection_status,'waiting_for_power');
  assert.equal(off.store.detail.extra.hardware_inventory.collected_at,oldTime);
  off.remote.extra={hardware_inventory:{...parts,last_attempted_at:later,collection_status:'complete'}};
  await off.tick();
  assert.equal(off.store.detail.extra.hardware_inventory.collection_status,'complete');
  const busy=watcher({target_power_state:'power on'});
  for(let n=0;n<16;n++)await busy.tick();
  assert.equal(busy.calls.length,16);
  assert.deepEqual(busy.calls.map((keys,i)=>keys.includes('extra')?i+1:null).filter(Boolean),[8,16]);
  const ipmi=watcher({driver:'ipmi'});
  await ipmi.tick();
  assert.ok(!ipmi.calls[0].includes('extra'));

  const inspect=watcher({provision_state:'inspecting',inspect_interface:'redfish-summary',extra:{}});
  Object.assign(inspect.remote,{provision_state:'manageable',inspection_finished_at:newTime,
    extra:{hardware_inventory:summary}});
  await inspect.tick();
  assert.equal(inspect.calls.length,2);
  assert.equal(inspect.store.detail.extra.hardware_inventory,summary);
  inspect.remote.extra={hardware_inventory:parts};
  await inspect.tick();
  assert.equal(inspect.store.detail.extra.hardware_inventory,parts);

  const changed=watcher({});
  changed.remote.extra={hardware_inventory:parts};
  const pending=changed.tick();
  const next=changed.store.detail={uuid:'second',driver:'redfish'};
  changed.owner.id=next.uuid;
  changed.watch.sync();
  await pending;
  assert.equal(changed.store.detail,next);
  changed.watch.stop();
  console.log('PASS Redfish snapshots, identity, freshness, busy polls, manual inspection and node switches');
}
run().catch(err=>{console.error(err);process.exitCode=1;});
