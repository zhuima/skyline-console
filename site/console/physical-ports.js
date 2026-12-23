// Reuse the native authorized client. A failed or partial port lookup must not
// make a node look like it has zero PXE ports. Do not follow a server-supplied URL.
async function enrichPhysicalNodes(items,client) {
  if(!items.length)return items;
  const counters=new Map();
  const markers=new Set();
  for(const node of items){
    node.fleetSerial=node.extra?.hardware_inventory?.serial_number||'';
    node.pxeCount=null;
    node.portCount=null;
    counters.set(node.uuid,{total:0,pxe:0});
  }
  let marker;
  try {
    for(let page=0;page<100;page++){
      const data=await client.listDetail(marker?{marker}:{});
      if(!Array.isArray(data?.ports))return items;
      for(const port of data.ports){
        if(!port?.node_uuid)return items;
        const count=counters.get(port.node_uuid);
        if(!count)continue;
        count.total++;
        if(typeof port.pxe_enabled!=='boolean')count.pxe=null;
        else if(count.pxe!=null&&port.pxe_enabled)count.pxe++;
      }
      if(!data.next){
        for(const node of items){
          const count=counters.get(node.uuid);
          node.portCount=count.total;
          node.pxeCount=count.pxe;
        }
        break;
      }
      marker=data.ports.at(-1)?.uuid;
      if(!marker||markers.has(marker))return items;
      markers.add(marker);
    }
  } catch {
    // Skyline handles permission failures. The node list remains usable.
  }
  return items;
}
