// Shared by the node summary, BMC card and node list. Read the same Ironic
// snapshot everywhere. A target is a pending operation, never its result.
const powerStates={
  'power on':['on','已开机'],
  'power off':['off','已关机']
};
const powerTargets={
  'power on':'正在开机',
  'power off':'正在关机',
  'soft power off':'正在关机',
  'rebooting':'正在重启',
  'soft rebooting':'正在重启'
};
const powerIcons={
  on:'M7 4.9a8.6 8.6 0 1 0 10 0M12 2.5v9',
  off:'M7 4.9a8.6 8.6 0 1 0 10 0M12 2.5v9',
  pending:'M20.5 12a8.5 8.5 0 1 1-8.5-8.5',
  unknown:'M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0M9.5 9.5a2.5 2.5 0 1 1 4.4 1.6c-.8.8-1.9 1.1-1.9 2.5m0 3h.01'
};
function powerPill(value,node,action){
  const create=r(0).createElement;
  const target=node?.target_power_state;
  const [tone,label]=target
    ? ['pending',powerTargets[action]||(target==='power on' && value==='power on'?'电源切换中':powerTargets[target])||'操作中']
    : powerStates[value]||['unknown','状态未知'];
  return create('span',{className:'bm-power-badge bm-power-'+tone,role:'status',translate:'no'},
    create('svg',{viewBox:'0 0 24 24',width:15,height:15,fill:'none',stroke:'currentColor',
      strokeWidth:2.2,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
      create('path',{d:powerIcons[tone]})),
    label);
};

// One watcher per detail page, shared by its header, tabs and action menus.
// The full detail loader also runs validate, boot-device and port queries.
// Avoid it here. The native client supplies authentication and API version.
const nodeFields=['power_state','target_power_state','provision_state',
  'target_provision_state','maintenance','last_error','deploy_step','provision_updated_at',
  'inspect_interface','inspection_finished_at'];
const fields=['uuid',...nodeFields].join(',');
function newerHardwareInventory(previous,incoming){
  if(typeof incoming?.serial_number!=='string'||!incoming.serial_number.trim())return false;
  // Manual ComputerSystem summaries can lack a hardware UUID. Never discard an
  // established identity, even when the Ironic node UUID did not change.
  for(const key of ['serial_number','system_uuid']){
    if(previous?.[key] && String(previous[key]).toLowerCase()!==String(incoming[key]||'').toLowerCase())return false;
  }
  const stamp=value=>Date.parse(value)||0;
  const summary=stamp(incoming.redfish_summary_at),oldSummary=stamp(previous?.redfish_summary_at);
  const collected=stamp(incoming.collected_at),oldCollected=stamp(previous?.collected_at);
  const attempted=stamp(incoming.last_attempted_at),oldAttempted=stamp(previous?.last_attempted_at);
  if(summary<oldSummary || collected<oldCollected || attempted<oldAttempted)return false;
  if(attempted>oldAttempted)return true;
  // Parts can arrive in the same second as the summary.
  return summary>oldSummary || collected>oldCollected ||
    (summary>0 && incoming.detail_for_summary_at===incoming.redfish_summary_at &&
      incoming.detail_for_summary_at!==previous?.detail_for_summary_at);
}
a.watchNodePower=function(owner){
  let nextInventoryPoll=0;
  let timer,uuid,active=false,busy=false,stopped=false,failures=0,version=0,fastUntil=0;
  const current=()=>{
    const node=owner.store.detail;
    return node?.uuid && (node.uuid===owner.id || node.name===owner.id) ? node : null;
  };
  function schedule(delay){
    clearTimeout(timer);
    if(stopped||busy||!uuid||document.hidden)return;
    const interval=active||Date.now()<fastUntil?2000:15000;
    const retry=Math.min(30000,2000*2**Math.min(failures,4));
    timer=setTimeout(read,delay??(failures?retry:interval));
  }
  function sync(){
    const node=current();
    const pending=!!(node?.target_power_state||node?.target_provision_state||
      ['deploying','wait call-back','deploy wait','verifying','inspecting'].includes(node?.provision_state));
    if(uuid===node?.uuid && pending===active)return;
    if(uuid!==node?.uuid){
      uuid=node?.uuid; version++; failures=0; fastUntil=0;
      nextInventoryPoll=Date.now()+15000;
    }
    active=pending;
    if(active)fastUntil=0;
    schedule();
  }
  async function read(){
    const previous=current(), ticket=version;
    if(stopped||busy||document.hidden||!previous||previous.uuid!==uuid)return;
    busy=true;
    // Ignore late replies if a full node read, navigation or power request
    // superseded this snapshot. Only merge the fields we asked for.
    const valid=()=>!stopped && ticket===version && current()===previous;
    function query(requestFields){
      let timeout;
      return Promise.race([owner.store.client.show(uuid,{fields:requestFields}),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Node lookup timeout')),12000);})
      ]).finally(()=>clearTimeout(timeout));
    }
    try {
      // The controller can refresh any Redfish node independently of inspect.
      // Piggyback on the status read, keeping two-second power polls small.
      const withInventory=previous.driver==='redfish' && Date.now()>=nextInventoryPoll;
      const data=await query(withInventory?fields+',extra':fields);
      if(!valid())return;
      if(data?.uuid!==uuid || !nodeFields.every(key=>Object.hasOwn(data,key)))
        throw new Error('Incomplete node status');
      // Ironic finishes ComputerSystem first. The controller adds parts later.
      // A completion can arrive before extra was requested in this poll.
      const completed=data.inspection_finished_at && data.inspect_interface==='redfish-summary' &&
        previous.inspection_finished_at!==data.inspection_finished_at;
      if(completed && !withInventory){
        const inventory=await query('uuid,inspection_finished_at,extra');
        if(!valid())return;
        if(inventory?.uuid!==uuid || inventory.inspection_finished_at!==data.inspection_finished_at ||
            !inventory.extra?.hardware_inventory?.serial_number)throw new Error('Inventory not synchronized');
        data.extra=inventory.extra;
      }
      if(withInventory || completed)nextInventoryPoll=Date.now()+15000;
      const incoming=data.extra?.hardware_inventory;
      const fetchAssets=(withInventory || completed) && newerHardwareInventory(previous.extra?.hardware_inventory,incoming);
      failures=0;
      if(fetchAssets || previous.bmPowerStale || nodeFields.some(key=>key==='deploy_step'
          ? JSON.stringify(previous[key])!==JSON.stringify(data[key]) : previous[key]!==data[key])){
        r(34).runInAction(()=>{
          const next={...previous};
          delete next.bmPowerStale;
          for(const key of nodeFields)next[key]=data[key];
          if(fetchAssets)next.extra={...previous.extra,hardware_inventory:incoming};
          owner.store.detail=next;
        });
      }
    }catch(error){
      if(valid() && ++failures>=2 && !previous.bmPowerStale){
        r(34).runInAction(()=>{owner.store.detail={...previous,bmPowerStale:true};});
      }
    }finally{
      busy=false;
      if(!stopped){sync();schedule(ticket===version?undefined:250);}
    }
  }
  function afterAction(event){
    if(!uuid||event.detail!==uuid)return;
    version++; failures=0; fastUntil=Date.now()+12000;
    schedule(400);
  }
  function onVisibility(){version++;schedule(0);}
  document.addEventListener('visibilitychange',onVisibility);
  window.addEventListener('skyline:power-check',afterAction);
  sync();
  return {sync,stop(){
    stopped=true;clearTimeout(timer);
    document.removeEventListener('visibilitychange',onVisibility);
    window.removeEventListener('skyline:power-check',afterAction);
  }};
};
