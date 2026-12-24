// Limit this projection to the two ECS inventory routes. Server groups,
// network topology and Nova detail lookups retain their native data sources.
class EcsStore extends C.ServerStore {
  async listFetchByClient(params={}){
    const limit=Number(params.limit)||0;
    const servers=[];
    const seen=new Set();
    let marker=params.marker;
    for(let i=0;i<100;i++){
      const left=limit-servers.length;
      const response=await super.listFetchByClient({...params,marker,...(limit?{limit:left}:{})});
      const rows=response.servers;
      if(!Array.isArray(rows))throw Error('实例列表格式异常');
      for(const row of rows){
        const specs=row.flavor_info?.extra_specs||{};
        const custom=Object.keys(specs).some(k=>k.startsWith('resources:CUSTOM_')&&String(specs[k])==='1');
        const dedicated=custom&&['VCPU','MEMORY_MB','DISK_GB'].every(k=>String(specs['resources:'+k])==='0');
        if(!dedicated&&specs[':architecture']!=='bare_metal'&&!/^bms[._-]/i.test(row.flavor_info?.original_name||row.flavor||''))servers.push(row);
      }
      if(!limit||servers.length===limit||rows.length<left)return {...response,servers};
      marker=rows.at(-1)?.id;
      if(!marker||seen.has(marker))break;
      seen.add(marker);
    }
    throw Error('ECS 分页结果不完整，请刷新后重试。');
  }
}
