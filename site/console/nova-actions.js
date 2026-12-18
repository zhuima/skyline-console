// Adapt the bundled console action without altering the stock policy resolver.
function novaAction(ConfirmAction, resources, servers, notify, locale) {
  const unknown = '—';
  const text = value => typeof value === 'string' && value.trim() ? value : null;
  const unit = (value, label) => Number.isFinite(value) ? value + ' ' + label : unknown;
  const host = item => text(item['OS-EXT-SRV-ATTR:host']) ||
    text(item.origin_data?.['OS-EXT-SRV-ATTR:host']) || text(item.host) ||
    text(item.itemInList?.origin_data?.['OS-EXT-SRV-ATTR:host']) || text(item.itemInList?.host) || unknown;
  function flavor(item) {
    const data = item.flavor_info || item.origin_data?.flavor ||
      (typeof item.flavor === 'object' && item.flavor) || item.itemInList?.flavor_info || {};
    const name = text(data.original_name) || text(data.name) || text(item.flavor) || unknown;
    const cpu = unit(data.vcpus, '核');
    const ram = data.ram > 0 && data.ram % 1024 === 0 ? unit(data.ram/1024, 'GiB') : unit(data.ram, 'MiB');
    const disk = data.disk === 0 ? '随镜像' : unit(data.disk, 'GiB');
    const summary = cpu + ' · ' + ram + ' 内存 · ' + disk + ' 盘';
    return {name, cpu, ram, disk, summary};
  }
  function loginInfo(item) {
    const raw = item.origin_data || item;
    return {
      id: item.id, name: item.name || raw.name || '',
      keyName: text(item.key_name) || text(raw.key_name) || '',
      imageName: text(item.image_name) || '',
      host: host(item) === unknown ? '' : host(item),
      addresses: Array.isArray(item.fixed_addresses) ? item.fixed_addresses.filter(text) :
        Object.values(raw.addresses || {}).flat().filter(a=>a?.['OS-EXT-IPS:type']==='fixed').map(a=>a.addr).filter(text)
    };
  }
  function consoleUrl(value, name) {
    const url = new URL(value, window.location.origin);
    const params = url.searchParams;
    if (url.origin !== window.location.origin || url.username || url.password || url.hash ||
        url.pathname !== '/novnc/vnc_lite.html' || params.getAll('path').length !== 1 ||
        !/^\/?websockify\?token=[\w.~-]+$/.test(params.get('path')) ||
        [...params.keys()].some(k=>!['path','language','name'].includes(k))) {
      throw new Error('Invalid console URL');
    }
    params.set('language', locale());
    params.set('name', name || '');
    return url.href;
  }
  const webSSHEnabled = () => window.siteWebSSHEnabled === true;
  const validServerId = id => typeof id === 'string' &&
    /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
  async function openGuest(item) {
    try {
      await window.skylineGuestLogin.open(loginInfo(item));
    } catch {
      notify.error('无法加载登录信息，请刷新后重试。');
    }
  }
  return class NovaConsole extends ConfirmAction {
    constructor(...args) {
      super(...args);
      this.policy = 'os_compute_api:os-remote-consoles';
      this.allowedCheckFunc = item => !item || (resources.isActive(item) && !resources.isIronicInstance(item));
      this.performErrorMsg = () => '当前云主机状态或权限不允许打开控制台。';
    }
    get id() { return 'console'; }
    get title() { return '控制台'; }
    get buttonText() { return '控制台'; }
    static host(item) { return host(item); }
    static flavor(item) { return flavor(item); }
    static format(item) {
      const spec = flavor(item);
      return spec.name + ' · ' + spec.summary;
    }
    static identityCell(React, Link, Text, name, id, to) {
      const h=React.createElement;
      const title=text(name) || unknown;
      const caption=to ? h(Link,{to,title,className:'sl-vm-label'},title) :
        h('span',{title,className:'sl-vm-label'},title);
      return h('div',{className:'sl-vm-identity'},caption,
        id && h(Text,{className:'sl-vm-ref',copyable:{text:id,tooltips:['复制 ID','已复制']}},
          h('span',{className:'sl-vm-id',title:id},id)));
    }
    static layout(columns) {
      // Let the name and project columns take the remaining space.
      const widths={
        host:'clamp(72px,6.1vw,122px)', image_os_distro:'clamp(43px,3.8vw,72px)',
        fixed_addresses:'clamp(92px,7vw,138px)', floating_addresses:'clamp(77px,6vw,120px)',
        flavor:'clamp(188px,13vw,245px)', status:'clamp(74px,5.6vw,104px)',
        tags:66, locked:'clamp(52px,4vw,82px)', created_at:'clamp(73px,5.8vw,114px)'
      };
      for(const col of columns) {
        if(widths[col.dataIndex]) col.width=widths[col.dataIndex];
        if(col.dataIndex==='tags')col.responsive=['xxl'];
        if(col.dataIndex==='locked')col.responsive=['xl','xxl'];
      }
    }
    static specCell(React, item) {
      const spec = flavor(item), h = React.createElement;
      return h('div', {className:'sl-vm-spec',title:this.format(item)},
        h('div', {className:'sl-vm-spec-name'},spec.name),
        h('div', {className:'sl-vm-spec-value'},spec.summary));
    }
    async openConsole(item, allowed) {
      if(!allowed || !item?.id || !this.allowedCheckFunc(item)) return notify.error(this.performErrorMsg());
      // Acquire the tab during the user gesture, before any asynchronous check.
      const tab = window.open('about:blank','_blank');
      if(!tab) return notify.error('浏览器拦截了新窗口，请允许本站弹出窗口后重试。');
      try {
        tab.opener = null;
        tab.document.title = '正在连接控制台…';
        await this.perform(item);
        if(tab.closed) return;
        const response = await servers.getConsole({id:item.id});
        if(!tab.closed) tab.location.replace(consoleUrl(response?.remote_console?.url, item.name));
      } catch (error) {
        if(!tab.closed) tab.close();
        notify.error(error?.response?.status===403 ? this.performErrorMsg() :
          '控制台连接失败，请检查实例状态和控制台服务后重试。');
      }
    }
    async openWebSSH(item, allowed) {
      const id=item?.id;
      if (!webSSHEnabled() || !allowed || !validServerId(id) || !this.allowedCheckFunc(item)) {
        return notify.error(this.performErrorMsg());
      }
      try {
        await this.perform(item);
        if (!webSSHEnabled() || id!==item.id || !this.allowedCheckFunc(item)) {
          return notify.error(this.performErrorMsg());
        }
        // Only a VM UUID crosses tabs. The terminal must authorize the session itself.
        const url=new URL('/webssh/index.html',window.location.origin);
        url.hash=id;
        window.open(url.href,'_blank','noopener,noreferrer');
      } catch {
        notify.error('无法打开 Web SSH，请检查云主机状态和访问权限。');
      }
    }
    renderNovaActions(React, Button, item, allowed) {
      const h=React.createElement;
      const enabled=webSSHEnabled();
      const disabled=!allowed || !item?.id || !this.allowedCheckFunc(item);
      const ssh=enabled ? [h(Button,{type:'link',disabled:disabled || !validServerId(item?.id),
        onClick:()=>this.openWebSSH(item,allowed)},'Web SSH')] : [];
      return h('span',{className:enabled?'sl-vm-actions sl-vm-with-ssh':'sl-vm-actions'},
        ...ssh,
        h(Button,{type:'link',disabled,
          onClick:()=>this.openConsole(item,allowed)},enabled?'VNC':'控制台'),
        h(Button,{type:'link',disabled:!item?.id || resources.isIronicInstance(item),
          onClick:()=>openGuest(item)},'登录信息'));
    }
  };
}
