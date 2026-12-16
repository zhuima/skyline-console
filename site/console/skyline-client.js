async function skylineIronic(method, path, body) {
  const res = await fetch('/api/openstack/skyline/api/v1/profile', {credentials:'same-origin', cache:'no-store'});
  if (!res.ok) throw new Error('登录已过期，请重新登录 Skyline。');
  const profile = await res.json();
  const endpoint = profile.endpoints?.ironic;
  if (endpoint !== '/api/openstack/regionone/ironic' || !profile.keystone_token)
    throw new Error('当前区域未提供已认证的 Ironic 入口。');
  const headers = {'X-Auth-Token':profile.keystone_token, 'X-OpenStack-Ironic-API-Version':'1.58'};
  if (body !== undefined) headers['Content-Type']='application/json';
  const reply = await fetch(endpoint+'/v1'+path, {
    method, headers, credentials:'same-origin', redirect:'error', cache:'no-store',
    body:body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await reply.json().catch(()=>null);
  if (!reply.ok) {
    let details = result?.error_message || result?.faultstring || result?.error?.message;
    try { details = JSON.parse(details).faultstring || details; } catch (_) {}
    if (typeof details !== 'string' || /password|secret|token|private.key|traceback/i.test(details))
      details = '请检查输入、授权范围和节点当前状态。';
    throw new Error('Ironic HTTP '+reply.status+' · '+details.slice(0,320));
  }
  return result;
}
