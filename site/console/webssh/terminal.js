(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const state = byId('state');
  const notice = byId('notice');
  const root = byId('terminal');
  const copy = byId('copy'), paste = byId('paste');
  const connect = byId('connect'), disconnect = byId('disconnect');
  const apple = /Mac|iPhone|iPad/.test(navigator.platform);
  const shortcuts = apple ? '⌘ C 复制所选内容   ·   ⌘ V 粘贴' : 'Ctrl + C 复制所选内容   ·   Ctrl + V 粘贴';
  const api = '/api/openstack/skyline/api/v1';
  const uuid = location.hash.slice(1);
  const endpoint = api + '/compute/web-ssh/' + uuid;
  const encoder = new TextEncoder();
  let active, hintTimer, frame, resizeTimer, disposed = false;

  function status(kind, label, reason = '') {
    state.dataset.kind = kind;
    state.textContent = label;
    notice.hidden = !reason;
    notice.textContent = reason;
    connect.disabled = kind === 'busy';
    disconnect.disabled = !active;
    paste.disabled = kind !== 'ready';
  }
  function hint(value) {
    clearTimeout(hintTimer);
    byId('hint').textContent = value || shortcuts;
    if (value) hintTimer = setTimeout(() => hint(), 4000);
  }
  function failSetup(message) {
    status('error', '无法连接', message);
    connect.disabled = true;
  }
  if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(uuid)) {
    return failSetup('云主机标识无效，请从云主机列表重新打开终端。');
  }
  if (!window.Terminal || !window.FitAddon?.FitAddon) {
    return failSetup('终端组件未加载，请刷新页面。');
  }

  const term = new Terminal({
    fontFamily: '"Cascadia Mono", Consolas, Menlo, monospace',
    fontSize: 15, lineHeight: 1.18, scrollback: 3000, disableStdin: true,
    cursorBlink: true, cursorStyle: 'block', allowProposedApi: false,
    allowTransparency: false, logLevel: 'off', rightClickSelectsWord: true,
    theme: {
      background: '#0a111c', foreground: '#e3eaf5', cursor: '#78d6ff',
      selectionBackground: '#285583', black: '#243145', blue: '#80b4ff',
      green: '#6fddb0', cyan: '#66d7ea', yellow: '#f1cc86', red: '#ff9099'
    }
  });
  const fit = new FitAddon.FitAddon();
  term.loadAddon(fit);
  // Never let terminal output change the browser title, access the local
  // clipboard, generate hyperlinks, or issue browser notifications.
  for (const code of [0, 1, 2, 7, 8, 9, 52, 777, 1337]) {
    term.parser.registerOscHandler(code, () => true);
  }
  term.open(root);
  hint();

  function stop(session, reason = '', label = '已断开') {
    if (!session || active !== session) return;
    active = null;
    clearTimeout(session.timeout);
    session.controller.abort();
    const ws = session.socket;
    if (ws) {
      ws.onopen = ws.onclose = ws.onerror = ws.onmessage = null;
      ws.close();
    }
    term.options.disableStdin = true;
    status(reason ? 'error' : 'idle', reason ? '连接失败' : label, reason);
  }
  function size() { return {cols:term.cols, rows:term.rows}; }
  function refit() {
    if (disposed || !root.clientWidth || !root.clientHeight) return;
    fit.fit();
    byId('dimensions').textContent = term.cols + ' × ' + term.rows;
  }
  function queueFit() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(refit);
  }
  const observer = new ResizeObserver(queueFit);
  observer.observe(root);
  document.fonts?.ready.then(queueFit);
  term.onResize(() => {
    const session = active;
    clearTimeout(resizeTimer);
    if (!session?.authenticated) return;
    resizeTimer = setTimeout(() => {
      if (session === active && session.socket.readyState === WebSocket.OPEN) {
        session.socket.send(JSON.stringify({type:'resize', ...size()}));
      }
    }, 90);
  });
  function zoom(delta) {
    const value = Math.max(10, Math.min(28, term.options.fontSize + delta));
    term.options.fontSize = value;
    byId('size').textContent = value + ' px';
    byId('smaller').disabled = value === 10;
    byId('larger').disabled = value === 28;
    queueFit();
    term.focus();
  }
  byId('smaller').onclick = () => zoom(-1);
  byId('larger').onclick = () => zoom(1);
  byId('full').hidden = !document.fullscreenEnabled;
  byId('full').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { hint('浏览器未允许全屏。'); }
    term.focus();
  };
  document.addEventListener('fullscreenchange', () => {
    byId('full').textContent = document.fullscreenElement ? '退出全屏' : '全屏';
    queueFit();
  });

  function send(data) {
    const s = active;
    if (s?.ready && s.socket.readyState === WebSocket.OPEN) s.socket.send(data);
  }
  term.onData(data => send(encoder.encode(data)));
  term.onBinary(data => send(Uint8Array.from(data, c => c.charCodeAt(0))));
  term.onSelectionChange(() => { copy.disabled = !term.hasSelection(); });
  copy.onclick = async () => {
    if (!term.hasSelection()) return;
    try {
      await navigator.clipboard.writeText(term.getSelection());
      hint('已复制所选内容');
    } catch {
      term.focus();
      hint(apple ? '请按 ⌘ C 复制所选内容。' : '请按 Ctrl + C 复制所选内容。');
    }
  };
  function insert(value, session) {
    if (!value || !session?.ready || active !== session) return;
    if (/[\r\n\u0000-\u001f\u007f\u2028\u2029]/.test(value) &&
        !window.confirm('粘贴内容含换行或控制字符，可能立即执行命令。确认粘贴？')) return;
    term.focus();
    term.paste(value);
  }
  root.addEventListener('paste', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    insert(event.clipboardData?.getData('text/plain'), active);
  }, true);
  paste.onclick = async () => {
    const session = active;
    term.focus();
    try { insert(await navigator.clipboard.readText(), session); }
    catch { hint(apple ? '请按 ⌘ V 粘贴。' : '请按 Ctrl + V 粘贴。'); }
  };
  term.attachCustomKeyEventHandler(event => {
    if (event.altKey || !(apple ? event.metaKey : event.ctrlKey)) return true;
    const key = (event.key || '').toLowerCase();
    // With no selection, leave Ctrl+C to the shell as the interrupt key.
    if (key === 'c' && term.hasSelection()) {
      if (event.shiftKey && event.type === 'keydown') {
        event.preventDefault();
        copy.click();
      }
      return false;
    }
    // Let the browser generate a paste event even without the async Clipboard API.
    return key !== 'v';
  });

  function message(value, fallback) {
    if (typeof value !== 'string' || value.length > 200 ||
        /[\x00-\x1f]|token|ticket|password|secret|[A-Za-z0-9_=-]{32,}/i.test(value)) return fallback;
    return value || fallback;
  }
  function attach(session, ticket) {
    const url = new URL(endpoint + '/ws', location.origin);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = session.socket = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      if (session !== active) return;
      refit();
      ws.send(JSON.stringify({type:'auth',ticket,...size()}));
      ticket = null;
      session.authenticated = true;
    };
    ws.onmessage = event => {
      if (session !== active) return;
      if (event.data instanceof ArrayBuffer) {
        term.write(new Uint8Array(event.data));
        return;
      }
      let data;
      try { data = JSON.parse(event.data); }
      catch { return stop(session, '终端响应格式异常，请重连。'); }
      switch (data?.type) {
        case 'ready':
          clearTimeout(session.timeout);
          session.ready = true;
          term.options.disableStdin = false;
          status('ready','已连接');
          term.focus();
          break;
        case 'error':
          stop(session,message(data.message,'无法打开 SSH 连接，请重连。'));
          break;
        case 'exit':
          stop(session,'',Number.isInteger(data.status) ? '已退出 · ' + data.status : '已退出');
          break;
        default: stop(session,'终端响应格式异常，请重连。');
      }
    };
    ws.onerror = ws.onclose = () => stop(session,'连接已中断，请重连。');
  }
  async function createSession(signal) {
    const opts = {credentials:'same-origin',cache:'no-store',redirect:'error',signal};
    const profile = await fetch(api + '/profile',opts);
    if (!profile.ok) return null;
    const {keystone_token:token} = await profile.json();
    if (typeof token !== 'string' || !token) return null;
    return fetch(endpoint + '/sessions',{
      ...opts,method:'POST',
      headers:{'X-Auth-Token':token,'X-Skyline-Action':'open-web-ssh'}
    });
  }
  async function start() {
    if (disposed) return;
    stop(active);
    const session = active = {controller:new AbortController()};
    session.timeout = setTimeout(() => stop(session,'等待连接超时，请重连。'),35000);
    term.reset();
    term.clear();
    status('busy','连接中');
    refit();
    try {
      const response = await createSession(session.controller.signal);
      if (active !== session) return;
      if (!response || response.status === 401) {
        return stop(session,'登录已失效，请重新登录 Skyline 后重连。');
      }
      const result = await response.json();
      if (active !== session) return;
      if (!response.ok || typeof result.ticket !== 'string' || !result.ticket) {
        return stop(session,message(result.detail,'无法创建 SSH 会话，请检查云主机状态和访问权限。'));
      }
      byId('name').textContent = result.name || 'Web SSH';
      byId('address').textContent = [result.username,result.address].filter(Boolean).join('@');
      attach(session,result.ticket);
    } catch { stop(session,'无法访问终端服务，请检查连接后重试。'); }
  }
  connect.onclick = start;
  disconnect.onclick = () => stop(active);
  window.addEventListener('pagehide', () => {
    disposed = true;
    stop(active);
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(resizeTimer);
    clearTimeout(hintTimer);
    term.dispose();
  },{once:true});
  window.addEventListener('pageshow', event => {
    if (event.persisted && disposed) location.reload();
  });
  start();
})();
