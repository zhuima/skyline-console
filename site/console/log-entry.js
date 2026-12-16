(() => {
  'use strict';
  const base = '/api/openstack/regionone/ironic';
  const fail = (status) => {
    const error = new Error('日志请求失败 · HTTP ' + status);
    error.status = status;
    throw error;
  };
  // The detail page reads both live events and archived operations. Share only
  // their in-flight profile lookup; never cache the token between refreshes.
  let profileRequest;
  async function getProfile() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 13000);
    try {
      const profile = await fetch('/api/openstack/skyline/api/v1/profile',{
        signal:controller.signal,credentials:'same-origin',cache:'no-store',redirect:'error'
      });
      if (!profile.ok) fail(profile.status);
      const user = await profile.json();
      if (user.endpoints?.ironic !== base || !user.keystone_token) fail(403);
      return user.keystone_token;
    } finally {clearTimeout(timer);}
  }
  async function readLog(path) {
    if (!profileRequest) profileRequest = getProfile().finally(() => {profileRequest = null;});
    const token = await profileRequest;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 13000);
    try {
      const options = {signal: controller.signal, credentials:'same-origin', cache:'no-store', redirect:'error'};
      const result = await fetch(base + path, {
        ...options,headers:{'X-Auth-Token':token}
      });
      if (!result.ok) fail(result.status);
      return await result.json();
    } finally {clearTimeout(timer);}
  }
  window.readBaremetalEvents = async (node) => {
    if (node == null) return readLog('/site-events');
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(node)) fail(400);
    return readLog('/site-events?deployment=' + node);
  };
  window.readPowerHistory = async (uuid, before) => {
    if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(uuid)) fail(400);
    const query = new URLSearchParams({limit:'20'});
    if (before) query.set('before',before);
    return readLog('/site-power-history/' + uuid + '?' + query);
  };

  function showButton() {
    const current=document.getElementById('skyline-bm-log-button');
    const page=(location.hash.startsWith('#/compute/') ? location.hash.slice(1).split('?')[0] : location.pathname).replace(/\/$/,'');
    if (page !== '/compute/baremetal-node-admin') {
      current?.remove();
      return;
    }
    const toolbar=document.querySelector('#sl-table-header-search .table-header-btns');
    if (!toolbar || current) return;
    const button=document.createElement('button');
    button.type='button';
    button.id='skyline-bm-log-button';
    button.className='ant-btn ant-btn-default';
    button.textContent='运行日志';
    button.setAttribute('aria-haspopup','dialog');
    button.onclick=()=>window.openBaremetalLogs();
    const create=toolbar.querySelector('.ant-btn-primary');
    if (create) create.after(button);
    else toolbar.append(button);
  }
  let scheduled=false;
  const observer = new MutationObserver(() => {
    if (scheduled) return;
    scheduled=true;
    requestAnimationFrame(()=>{ scheduled=false;showButton(); });
  });
  const app=document.getElementById('app');
  if (app) observer.observe(app,{childList:true,subtree:true});
  window.addEventListener('popstate',showButton);
  showButton();
})();
