// This store is scoped to the physical inventory page. Filter the raw pages
// before Skyline enriches ports or publishes rows for search, export and totals.
// Advance from the raw response even when an entire page is virtual.
function isPhysicalNode(node) {
  return node.resource_class!=='BMS_LAB'&&node.extra?.virtual_hardware!==true;
}
function physicalStore(IronicStore) {
  return class extends IronicStore {
    async requestList(params,originParams) {
      const rows=[],seen=new Set();
      let query=params;
      for(let page=0;page<100;page++){
        const data=await this.listFetchByClient(query,originParams);
        if(!Array.isArray(data?.nodes))throw new Error('无法读取物理服务器列表。');
        for(const node of data.nodes){
          if(!node?.uuid||seen.has(node.uuid))throw new Error('物理服务器分页异常，请刷新。');
          seen.add(node.uuid);
          if(isPhysicalNode(node))rows.push(node);
        }
        if(!data.next)return rows;
        const marker=data.nodes.at(-1)?.uuid;
        if(!marker)break;
        query={...params,marker};
      }
      throw new Error('物理服务器分页不完整，请刷新。');
    }
  };
}

function physicalServers(React,Link,Text,ironic) {
  const h=React.createElement;
  const symbols={
    server:'M3 3h18v7H3z M3 14h18v7H3z M6 6.5h2 M6 17.5h2',
    done:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6',
    warn:'M12 3 2 20h20L12 3Z M12 10v4 M12 17v.2',
    info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5 M12 8v.1'
  };
  const icon=(name,size=22)=>h('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'none',
    stroke:'currentColor',strokeWidth:1.75,strokeLinecap:'round',strokeLinejoin:'round',
    'aria-hidden':true},h('path',{d:symbols[name]}));
  const metric=(type,title,count)=>h('div',{className:'pf-stat pf-'+type},
    h('i',null,icon(type)),h('div',null,h('span',null,title),h('strong',null,count)));
  function header(list) {
    const rows=(list.data||[]).filter(isPhysicalNode);
    const busy=list.isLoading&&!rows.length;
    const uncertain=rows.some(n=>n.pxeCount==null);
    const deployed=rows.filter(n=>n.provision_state==='active').length;
    const noPort=rows.filter(n=>n.pxeCount===0).length;
    return h('section',{id:'pf-overview','aria-label':'物理服务器概览'},
      h('h1',null,'物理服务器'),
      h('div',{className:'pf-metrics'},
        metric('server','已登记设备',busy?'—':rows.length),
        metric('done','Ironic 已部署',busy?'—':deployed),
        metric('warn','未启用 PXE 的设备',busy?'—':uncertain?'待核对':noPort)),
      h('div',{className:'pf-notice'},icon('info',16),
        h('span',null,'仅展示已登记的物理服务器。「可用」是 Ironic 的装机状态，设备是否空闲需另行确认。由 Nova 管理的设备请到 ',h(Link,{to:'/compute/baremetal-instance'},'裸金属实例 BMS'),' 操作。'),
        uncertain&&h('b',null,'端口信息不完整，请刷新核对。')));
  }
  function text(value,fallback='—') {
    return typeof value==='string'&&value.trim()?value.trim():fallback;
  }
  function idCell(value,title) {
    if(!value)return null;
    return h(Text,{className:'pf-ident',copyable:{text:value,tooltips:['复制 ID','已复制']}},
      h('span',{title:title+' · '+value},value.slice(0,8)+(value.length>8?'…':'')));
  }
  function identity(_,node) {
    const id=node.uuid, name=text(node.name,id), serial=text(node.fleetSerial,'未采集');
    return h('div',{className:'pf-identity'},
      h('div',null,h(Link,{to:'/compute/baremetal-node-admin/detail/'+encodeURIComponent(id),
        title:name+' · '+id,onClick:event=>event.stopPropagation()},name),
        h(Text,{copyable:{text:id,tooltips:['复制节点 UUID','已复制']}})),
      h('small',{title:'设备序列号 · '+serial},(node.extra?.nova_managed?'Nova · ':'')+'SN '+serial));
  }
  function assignment(node,key,empty,title) {
    if(!Object.hasOwn(node,key)||node[key]===undefined)return h('span',{className:'pf-unknown'},'待核对');
    return idCell(text(node[key],''),title)||h('span',{className:'pf-muted',title},empty);
  }
  function ports(_,node) {
    if(node.pxeCount==null)return h('span',{className:'pf-unknown'},'待核对');
    const info=node.pxeCount?'已启用 PXE 的 Ironic 端口':
      (node.portCount?'端口已登记，但未启用 PXE':'未登记 Ironic 端口');
    return h('span',{title:info+'，共登记 '+node.portCount+' 个端口'},
      node.pxeCount?node.pxeCount+' 个':h('span',{className:'pf-missing'},node.portCount?'未启用':'未登记'));
  }
  function columns() {
    return [
      {title:'设备名称 / SN',dataIndex:'name',width:'clamp(156px,28vw - 200px,252px)',render:identity,
        stringify:(_,n)=>[text(n.name),text(n.fleetSerial),n.uuid].join(' / ')},
      {title:'型号 / 驱动',dataIndex:'driver',isHideable:true,render:(_,n)=>
        h('div',{className:'pf-model'},text(n.extra?.hardware_inventory?.model),h('small',null,text(n.driver))),
        stringify:(_,n)=>text(n.extra?.hardware_inventory?.model)+' / '+text(n.driver)},
      {title:'电源状态',dataIndex:'power_state',isStatus:false,render:ironic.powerBadge},
      {title:'装机状态',dataIndex:'provision_state',width:133,isStatus:false,
        render:(value,node)=>value==='available'?
          h('span',null,'Ironic ',ironic.provisionLabel(value,node,true)):ironic.provisionLabel(value,node,true)},
      {title:'PXE 网口',dataIndex:'pxeCount',render:ports,isHideable:true,
        stringify:(_,n)=>n.pxeCount==null?'待核对':String(n.pxeCount)},
      {title:'关联实例',dataIndex:'instance_uuid',isHideable:true,sorter:false,
        render:(_,n)=>assignment(n,'instance_uuid','未关联','Ironic 实例 UUID，需在 Nova 核对实例归属')},
      {title:'使用项目',dataIndex:'lessee',isHideable:true,sorter:false,
        render:(_,n)=>assignment(n,'lessee','未记录','Ironic 使用项目（lessee），未记录不代表设备空闲')},
      {title:'维护',dataIndex:'maintenance',valueRender:'yesNo',width:66,tip:(_,n)=>n.maintenance_reason},
      {title:'创建于',dataIndex:'created_at',isHideable:true,valueRender:'sinceTime'}
    ];
  }
  return {header,columns};
}
