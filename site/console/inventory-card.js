get deploymentCard() {
  const node=this.detailData;
  return {title:'装机进度',className:'bm-install-card',labelCol:0,contentCol:24,
    options:[{label:'',content:v.default.createElement(r(1281).DeploymentProgress,{key:node.uuid,node})}]};
}
get bmcCard() {
  const node=this.detailData||{};
  const create=v.default.createElement;
  const driver=node.driver;
  const info=node.driver_info||{};
  const endpoint=driver==='redfish'?info.redfish_address:info.ipmi_address;
  let host='';
  if(typeof endpoint==='string' && endpoint.trim()){
    try { host=new URL(endpoint.includes('://')?endpoint:'https://'+endpoint).host; } catch (_) {}
  }
  const canLaunch=!node.extra?.nova_managed && this.isAdminPage && driver==='redfish' && host && /^[a-f0-9-]{36}$/.test(node.uuid);
  const button=canLaunch?create('a',{
    className:'ant-btn ant-btn-default bm-console-link',href:'/_skyline/bmc/'+node.uuid,
    target:'_blank',rel:'noopener',title:'打开带外控制台 · '+host+'（新标签页自动登录）',
    'aria-label':'BMC 控制台（在新标签页中打开）'
  },'BMC 控制台',create('svg',{viewBox:'0 0 16 16',width:14,height:14,fill:'none',
      stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round',
      focusable:'false','aria-hidden':true},
    create('path',{d:'M6 3H3.5A1.5 1.5 0 0 0 2 4.5v8A1.5 1.5 0 0 0 3.5 14h8a1.5 1.5 0 0 0 1.5-1.5V10M9 2h5v5M14 2 7 9'}))):null;
  const entries=[{label:'管理协议',content:driver==='redfish'?'Redfish':'IPMI'}];
  if(node.resource_class==='BMS_LAB'||node.extra?.virtual_hardware===true)entries.unshift({label:'设备类型',content:'实验虚拟硬件 · 供 Nova / Ironic 流程验证'});
  if(host)entries.push({label:'BMC 地址',content:host,copyable:true});
  const badge=r(1281).powerBadge(node.power_state,node,'bmc');
  entries.push({label:'当前电源',content:node.bmPowerStale
    ? create('span',null,badge,'　状态同步暂时中断，正在重试')
    : badge});
  if (node.uuid && this.isAdminPage && !node.extra?.nova_managed) {
    // Reuse the stock Skyline action renderer, including per-item permissions,
    // state guards, confirmation modals and refresh. No separate write path.
    const Buttons=r(1249).default;
    const items=r(1558).default.bmcActions||[];
    const props={item:node,containerProps:{isAdminPage:this.isAdminPage},isAdminPage:this.isAdminPage,
      onFinishAction:this.props.refreshDetail};
    entries.push({label:'电源与引导',content:create('div',{className:'bm-power-actions',
      style:{display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}},
      ...items.map((action,i)=>create(Buttons,{...props,key:node.uuid+'-'+i,actions:{moreActions:[{action}]}})))});
  }
  entries.push({label:'硬件健康',content:create('button',{
    type:'button',className:'ant-btn ant-btn-link ant-btn-sm bm-diag-link',style:{paddingLeft:0},
    onClick:()=>window.openBaremetalLogs(node.name||node.uuid,{hardware:true})
  },'硬件诊断与 BMC 事件')});
  if(node.extra?.nova_managed){entries.push({label:'系统装机',content:'此节点由 Nova 管理，请从「裸金属实例 BMS」操作。'});}
  else if(node.provision_state==='available'||node.provision_state==='active'){
    const first=node.provision_state==='available';
    entries.push({label:'系统装机',content:first?'右上角「管理状态」中选择「部署系统 · 写入系统盘」':'右上角「管理状态」中选择「重装系统 · 覆盖系统盘」'});
  }
  return {title:'带外管理',className:'bm-bmc-card',button,options:entries};
}
get provisionCard() {
  const node = this.detailData || {};
  const field = (label, text) => ({label, content: v.default.createElement('span', {
    style: {overflowWrap:'anywhere',whiteSpace:'pre-wrap'}
  }, String(text || '—'))});
  const lastError = String(node.last_error || '');
  const message = /password|secret|token|private.key|https?:\/\/[^/\s]+@/i.test(lastError)
    ? '错误详情含敏感字段，请在管控端查看 Ironic 日志。' : lastError;
  return {
    title: '部署与电源状态',
    options: [
      {label:'排查记录',content:v.default.createElement('button',{
        type:'button',className:'ant-btn ant-btn-link ant-btn-sm',style:{paddingLeft:0},
        onClick:()=>window.openBaremetalLogs(node.uuid || node.name)
      },'运行日志')},
      field('部署状态', node.provision_state),
      field('目标状态', node.target_provision_state),
      field('电源状态', node.power_state),
      field('目标电源', node.target_power_state),
      field('启动接口', node.boot_interface),
      field('部署接口', node.deploy_interface),
      field('巡检接口', node.inspect_interface),
      field('上次巡检完成', node.inspection_finished_at && new Date(node.inspection_finished_at).toLocaleString()),
      field('系统盘 WWN', node.properties?.root_device?.wwn),
      field('最近错误', message || '无')
    ]
  };
}
get inventoryCard() {
  const node = this.detailData || {};
  const hardware = node.extra?.hardware_inventory || {};
  const create = v.default.createElement;
  const {summaryBlockReason,SummaryInspect}=r(1558).default;
  const showAction=!node.extra?.nova_managed && this.isAdminPage && node.uuid && node.driver==='redfish';
  const blocked=showAction && summaryBlockReason(node);
  const reason=blocked && ['available','active'].includes(node.provision_state) &&
    !node.maintenance && !node.target_power_state && !node.target_provision_state
    ? '当前状态不支持手动巡检。后台定期采集独立运行，无需切换节点状态。' : blocked;
  const action=showAction && create('span',{className:'bm-inventory-action'},
    reason ? create('button',{className:'ant-btn ant-btn-link',type:'button',disabled:true,title:reason},
      node.provision_state==='inspecting'?'带外巡检中…':'Redfish 带外巡检') :
    create(r(1249).default,{
      key:[node.uuid,node.provision_state,node.inspect_interface].join(':'),
      item:node,containerProps:{isAdminPage:true},isAdminPage:true,
      actions:{moreActions:[{action:SummaryInspect}]},
      onFinishAction:this.props.refreshDetail
    }));
  const format = (value) => {
    if (value == null || value === '') return '—';
    if (typeof value !== 'object') return String(value);
    return Object.values(value).filter(Boolean).join(' · ');
  };
  const display = (label, value) => ({label, content: format(value)});
  const storageIncomplete = hardware.storage_status === 'controller_unavailable';
  const physical = storageIncomplete || !!hardware.detail_for_summary_at;
  const summaryOnly = !physical && !!hardware.redfish_summary_at && !hardware.memory_modules?.length &&
    !hardware.drives?.length && !hardware.volumes?.length && !hardware.nics?.length;
  const collected = Date.parse(hardware.collected_at);
  const summary = Date.parse(hardware.redfish_summary_at);
  const stamp = time => new Date(time).toLocaleString('zh-CN', {
    timeZone:'Asia/Shanghai', hour12:false, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit'
  });
  const positive = value => Number.isFinite(Number(value)) && Number(value) > 0;
  const quantity = (value, unit, prefix = '') => positive(value) ? prefix + value + ' ' + unit : '';
  const capacity = bytes => positive(bytes) ? (Number(bytes) / 1073741824).toFixed(1) + ' GiB' : '';
  const id = (label, value) => value && label + ' ' + value;
  const specs = (...parts) => parts.filter(Boolean).join(' · ');
  const components = (label, items, unit, describe, note) => {
    const rows = Array.isArray(items) ? items.filter(Boolean) : [];
    if (!rows.length) return display(label, null);
    return {
      label,
      content: create('details', {style:{minWidth:0,overflowWrap:'anywhere',whiteSpace:'normal'}},
        create('summary', {style:{cursor:'pointer',color:'#096dd9'}}, rows.length + ' ' + unit),
        note && create('div',{className:'bm-inspection-note'},note),
        ...rows.map((entry, index) => {
          const [title, ...lines] = describe(entry);
          return create('div', {key:index,style:{padding:'6px 0',lineHeight:1.55,
            borderTop:index ? '1px solid #f0f0f0' : undefined}},
            create('div',{style:{fontWeight:500}},title || label + ' ' + (index + 1)),
            ...lines.filter(Boolean).map((line,i) => create('div',{key:i,style:{fontSize:12}},line))
          );
        })
      )
    };
  };
  const describeDrive = item => [
    item.name || item.model, item.name && item.model !== item.name && item.model,
    specs(capacity(item.capacity_bytes), item.media_type, item.protocol),
    id('SN',item.serial_number), id('WWN',item.wwn)
  ];
  const describeVolume = item => [
    item.name, specs(item.raid_type, capacity(item.capacity_bytes) || '容量待核验', quantity(item.member_count,'块','成员盘 ')),
    ...(Array.isArray(item.member_serials) ? item.member_serials.map(sn => id('成员盘 SN',sn)) : []),
    id('SN',item.serial_number), id('WWN',item.wwn)
  ];
  // Old OS-visible disks may be logical devices. Never add them to the
  // chassis drive list or use the previous volumes as current evidence.
  const storageHistory = [];
  if (storageIncomplete && hardware.previous_storage) {
    const previous = hardware.previous_storage;
    const records = (items, label, describe) => Array.isArray(items) ? items.filter(Boolean).map((item,i) => {
      const [name, ...lines] = describe(item);
      return [specs(label+' '+(i+1),name), ...lines];
    }) : [];
    const rows = [...records(previous.drives,'历史磁盘',describeDrive),
      ...records(previous.volumes,'历史逻辑卷',describeVolume)];
    const time = Date.parse(previous.collected_at);
    if (rows.length) storageHistory.push(components('历史存储',rows,'条历史记录',row=>row,
      create('div',null,'仅供参考，不计入当前物理盘。',
        create('div',null,'来源　'+format(previous.source)),
        create('div',null,'时间　'+(Number.isFinite(time) ? stamp(time) : '—')))));
  }
  return {
    title: '硬件资产',button:action,
    options: [
      ...(reason ? [{label:'巡检提示',content:create('span',{className:'bm-inspection-note',role:'status'},reason)}] : []),
      ...(hardware.collection_status === 'waiting_for_power' ? [{label:'采集状态',content:create('span',{
        className:'bm-inspection-note',role:'status'
      },'关机时 BMC 未提供完整硬件明细。'+(hardware.collected_at?'当前显示历史快照。':'')+'检测到开机后自动补采。')}] : []),
      display('SN', hardware.serial_number),
      {label:'硬件 UUID',content:create('span',{style:{fontSize:12,overflowWrap:'anywhere'}},format(hardware.system_uuid))},
      display('厂商', hardware.manufacturer),
      display('型号', hardware.model),
      display('BIOS', hardware.bios_version),
      display('CPU', hardware.cpu_model),
      display('内存', hardware.memory_gib ? hardware.memory_gib + ' GiB' : null),
      !hardware.processors?.length && hardware.cpu_count ? display('处理器',hardware.cpu_count+' 颗（带外摘要）') : components('处理器', hardware.processors, '颗', item => [
        item.socket || item.name, item.model,
        specs(quantity(item.core_count,'核'), quantity(item.thread_count,'线程'), quantity(item.speed_mhz,'MHz','最高主频 ')),
        id('SN',item.serial_number)
      ]),
      ...(summaryOnly ? [display('硬件明细','本次摘要未采集内存条、磁盘和网卡明细。')] : [
      components('内存条', hardware.memory_modules, '条', item => [
        item.locator || item.name,
        specs(quantity(item.size_mib,'MiB'), item.memory_type, quantity(item.speed_mhz,'MHz')),
        specs(item.manufacturer, item.part_number), id('SN',item.serial_number)
      ]),
      ...(storageIncomplete ? [{label:'存储提示',content:create('span',{
        className:'bm-inspection-note',role:'status'
      },'RAID 控制器未返回明细，当前仅展示机箱能识别的物理盘，无法确认 RAID 卷和全部成员盘。')}] : []),
      components(physical ? '物理磁盘' : '磁盘', hardware.drives, '块', describeDrive),
      ...(!storageIncomplete && hardware.volumes?.length ?
        [components('RAID 逻辑卷', hardware.volumes, '个', describeVolume)] : []),
      ...storageHistory,
      components(physical ? '物理网口' : '网卡', hardware.nics, '个', item => [
        item.name, id('MAC',item.mac_address),
        specs(quantity(item.max_speed_mbps,'Mbps','端口上限 '), quantity(item.speed_mbps,'Mbps'), item.link_status)
      ], physical && '物理网口与 Ironic 已登记端口分别统计。')]),
      ...(Number.isFinite(summary) && (!Number.isFinite(collected) || summary > collected)
        ? [display('摘要更新', stamp(summary))] : []),
      ...(Number.isFinite(collected) ? [display('资产快照时间', stamp(collected))] : []),
      display('数据来源', hardware.source)
    ]
  };
}
