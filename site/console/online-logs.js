(() => {
  'use strict';

  const date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  const levels = {info: '信息', warn: '告警', error: '错误'};
  const states = {
    enroll: '待纳管', manageable: '可管理', available: '可用', active: '已部署',
    deploying: '部署中', 'deploy wait': '等待执行结果', 'wait call-back': '等待代理响应', 'deploy failed': '部署失败',
    cleaning: '清理中', 'clean wait': '等待清理', 'clean failed': '清理失败',
    inspecting: '巡检中', 'inspect wait': '等待巡检', 'inspect failed': '巡检失败',
    deleting: '删除中', error: '异常',
  };
  const powerStates = {'power on': '已开机', 'power off': '已关机'};
  const healthLabels = {ok: '正常', warning: '告警', critical: '严重'};
  const nodePrefix = 'node:';
  const diagnosisSource = '硬件诊断';
  const oldSample = event => !event.stamp || Date.now() - event.stamp > 420000;
  const explanations = {
    PSU_Mismatch: '电源配置与固件预期不符。核对模块型号、额定功率与组合要求，结合上方 IPMI 的当前读数判断是否仍在触发。',
    PSU_Redundant: '电源冗余状态发生变化。查看 IPMI 的 PSU_Redundant 和 Redfish 的启用电源位，确认备用供电是否满足要求。',
    Sys_Health: '整机汇总状态变化。对照同一时段的电源、风扇和温度事件定位具体部件。',
    PWR_Drop: '检测到供电变化。核对同期机柜配电、供电线路和电源模块记录。',
    Intrusion: '机箱开盖传感器状态变化。可与现场维护时间核对。',
    BIOS_Boot_Up: '固件记录了启动过程。操作系统是否启动成功，还需查看控制台或系统登录结果。',
  };
  let active;

  const css = `
    #baremetal-logs{box-sizing:border-box;position:fixed;inset:0 0 0 auto;margin:0;
     padding:0;border:0;width:min(1088px,100%);height:100%;height:100dvh;
     max-width:100%;max-height:100%;overflow:hidden;color:#1f2937;background:#f5f7fa;
     font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;
     box-shadow:-12px 0 48px #172b4d2b}
    #baremetal-logs::backdrop{background:#091e42a1}
    #baremetal-logs *{box-sizing:border-box}
    #baremetal-logs .bm-shell{display:flex;flex-direction:column;height:100%;min-height:0}
    #baremetal-logs .bm-head{flex:none;padding:22px 24px 18px;background:#fff;border-bottom:1px solid #e4e9f1}
    #baremetal-logs .bm-titlebar,#baremetal-logs .bm-tools,#baremetal-logs .bm-foot{
     display:flex;align-items:center;justify-content:space-between;gap:12px}
    #baremetal-logs h2{margin:0;color:#17233c;font-size:23px;line-height:1.3;font-weight:650}
    #baremetal-logs .bm-close{font-size:24px;color:#526174;line-height:1;padding:0;width:36px}
    #baremetal-logs .bm-filters{display:grid;grid-template-columns:1.5fr 1fr 1fr 2fr;
     gap:12px;margin-top:18px}
    #baremetal-logs label{font-weight:550;color:#44546a}
    #baremetal-logs .bm-field label{display:block;margin-bottom:4px;font-size:12px}
    #baremetal-logs :is(select,input[type=search],button){font:inherit;border:1px solid #ccd5e2;
     border-radius:6px;min-height:36px;background:#fff;color:#1f2937}
    #baremetal-logs :is(select,input[type=search]){width:100%;padding:5px 8px;min-width:0}
    #baremetal-logs button{cursor:pointer;padding:4px 12px;white-space:nowrap}
    #baremetal-logs button:hover:not(:disabled){border-color:#1677d9;color:#095bb2}
    #baremetal-logs button:disabled{opacity:.55;cursor:default}
    #baremetal-logs :focus-visible{outline:2px solid #1677d9;outline-offset:2px}
    #baremetal-logs .bm-tools{margin-top:14px;flex-wrap:wrap}
    #baremetal-logs .bm-actions{display:flex;gap:8px;flex-wrap:wrap}
    #baremetal-logs #baremetal-logs-refresh{background:#096dd9;border-color:#096dd9;color:white}
    #baremetal-logs #baremetal-logs-refresh:hover:not(:disabled){background:#095bb2;color:white}
    #baremetal-logs .bm-auto{display:inline-flex;align-items:center;gap:5px;min-height:36px;font-size:13px}
    #baremetal-logs input[type=checkbox]{accent-color:#096dd9;width:15px;height:15px}
    #baremetal-logs .bm-current{margin-top:11px;padding-top:8px;border-top:1px solid #e8edf4}
    #baremetal-logs .bm-current-title{margin:0 0 5px;color:#425570;font-size:12px;font-weight:650}
    #baremetal-logs .bm-current[data-stale=true] .bm-current-title{color:#805400}
    #baremetal-logs .bm-node-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));
     gap:6px;max-height:119px;overflow:auto;overscroll-behavior:contain}
    #baremetal-logs button.bm-node-card{min-width:0;padding:7px 10px;border:1px solid #dfe7f3;
     border-radius:6px;background:#f7f9fd;color:#465b76;font-size:12px;line-height:1.6;
     white-space:normal;text-align:left}
    #baremetal-logs .bm-node-card:hover{background:#edf5ff}
    #baremetal-logs .bm-link{margin-left:auto;color:#1260b8;font-weight:600}
    #baremetal-logs .bm-node-hint{font-weight:550;color:#33465e}
    #baremetal-logs .bm-diagnosis{margin:12px 24px;padding:14px 18px;background:white;border-radius:8px;
     border:1px solid #dbe3ee;font-size:13px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
    #baremetal-logs .bm-diag-header{display:flex;align-items:center;gap:4px 12px;flex-wrap:wrap;margin-bottom:8px}
    #baremetal-logs .bm-diag-header strong{font-size:17px;font-weight:650;color:#223954}
    #baremetal-logs .bm-diag-header time{margin-left:auto;color:#52637d;font-size:12px}
    #baremetal-logs .bm-diag-body{display:grid;grid-template-columns:1fr 1fr;gap:0 12px}
    #baremetal-logs .bm-reading{grid-column:1/-1;display:grid;grid-template-columns:80px minmax(0,1fr);
     gap:6px;padding:4px 0;white-space:pre-wrap;align-items:baseline;color:#314158}
    #baremetal-logs .bm-reading b{font-weight:550;color:#60718a}
    #baremetal-logs .bm-reading.module{grid-column:auto}
    #baremetal-logs .bm-reading.caution,#baremetal-logs .bm-reading.caution b{color:#98500b;font-weight:550}
    #baremetal-logs .bm-reading.next{margin:6px 0 4px;padding:8px 10px;border-radius:4px;background:#eef5ff;
     color:#133f7b;grid-template-columns:70px minmax(0,1fr)}
    #baremetal-logs .bm-reading.next b{color:#185397}
    #baremetal-logs .bm-reading.stamps{font-size:12px;color:#60718a;padding-bottom:0}
    #baremetal-logs .bm-history-title{margin:12px 24px 8px;font-size:13px;font-weight:600;color:#40546f}
    @media(max-width:980px){
     #baremetal-logs .bm-diag-body{grid-template-columns:1fr}
     #baremetal-logs .bm-diagnosis{margin:8px 14px;padding:10px 12px}
     #baremetal-logs .bm-reading{grid-template-columns:64px minmax(0,1fr)}
    }
    #baremetal-logs .bm-node-card[data-health=critical]{border-inline-start:3px solid #c4453f}
    #baremetal-logs .bm-node-line{display:flex;align-items:baseline;gap:2px 8px;flex-wrap:wrap;overflow-wrap:anywhere}
    #baremetal-logs .bm-node-name{color:#223954;font-size:12px;font-weight:650}
    #baremetal-logs .bm-node-state{color:#155698;font-weight:650}
    #baremetal-logs .bm-node-health{font-weight:650;color:#37536c}
    #baremetal-logs .bm-node-card[data-health=ok] .bm-node-health{color:#1d6b46}
    #baremetal-logs .bm-node-card[data-health=critical] .bm-node-health,
    #baremetal-logs .bm-node-error{color:#a12722;font-weight:700}
    #baremetal-logs .bm-node-card[data-health=warning] .bm-node-health,
    #baremetal-logs .bm-node-image-missing{color:#805400;font-weight:650}
    #baremetal-logs .bm-status{flex:none;padding:8px 24px;color:#45556b;
     background:#f5f7fa;border-bottom:1px solid #e4e9f1;overflow-wrap:anywhere;font-size:13px}
    #baremetal-logs .bm-status[data-state=stale]{background:#fff7e6;color:#805400}
    #baremetal-logs .bm-status[data-state=error]{background:#fff1f0;color:#9e2520}
    #baremetal-logs .bm-viewport{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain}
    #baremetal-logs .bm-grid{display:grid;grid-template-columns:156px 57px minmax(85px,.75fr)
     minmax(110px,1fr) minmax(0,3fr);gap:10px;align-items:start}
    #baremetal-logs .bm-columns{position:sticky;top:0;z-index:1;padding:9px 24px;
     background:#eef2f8;color:#40546f;border-bottom:1px solid #dfe6f1;font-size:12px;font-weight:650}
    #baremetal-logs .bm-log-row{background:#fff;border-bottom:1px solid #e8edf4}
    #baremetal-logs .bm-log-row:hover{background:#f8fbff}
    #baremetal-logs .bm-line{padding:10px 24px;overflow-wrap:anywhere}
    #baremetal-logs details>summary{list-style:none;cursor:pointer}
    #baremetal-logs details>summary::-webkit-details-marker{display:none}
    #baremetal-logs .bm-message{min-width:0;white-space:pre-wrap}
    #baremetal-logs details .bm-message::after{content:"＋";color:#095bb2;font-weight:700;margin-left:8px}
    #baremetal-logs details[open] .bm-message::after{content:"－"}
    #baremetal-logs .bm-meta{color:#53647a}
    #baremetal-logs .bm-time{font-variant-numeric:tabular-nums;white-space:nowrap}
    #baremetal-logs .bm-level{justify-self:start;padding:1px 6px;border-radius:4px;
     color:#184b85;background:#e8f3ff;font-size:12px;font-weight:650;white-space:nowrap}
    #baremetal-logs [data-level=warn] .bm-level{color:#805000;background:#fff2d6}
    #baremetal-logs [data-level=error] .bm-level{color:#9e2520;background:#ffe8e6}
    #baremetal-logs .bm-detail{margin:0 24px 12px;padding:10px 12px;border:1px solid #dfe7f3;
     border-radius:6px;background:#f5f8fc;white-space:pre-wrap;overflow-wrap:anywhere;color:#33465e}
    #baremetal-logs .bm-empty{text-align:center;padding:56px 18px;color:#526174}
    #baremetal-logs .bm-foot{flex:none;padding:10px 24px;border-top:1px solid #dfe6f1;
     color:#53647a;background:#fff;font-size:12px;min-height:38px;flex-wrap:wrap}
    #baremetal-logs .bm-toast{color:#095bb2}
    @media(max-width:670px){
     #baremetal-logs .bm-head{padding:14px 14px 12px}
     #baremetal-logs h2{font-size:20px}
     #baremetal-logs .bm-filters{grid-template-columns:1fr 1fr;gap:8px;margin-top:10px}
     #baremetal-logs .bm-tools{margin-top:8px;gap:5px}
     #baremetal-logs .bm-current{margin-top:7px;padding-top:5px}
     #baremetal-logs .bm-node-cards{max-height:125px}
     #baremetal-logs .bm-node-card{padding:3px 6px}
     #baremetal-logs .bm-columns{display:none}
     #baremetal-logs .bm-grid{display:flex;align-items:center;flex-wrap:wrap;gap:3px 8px}
     #baremetal-logs .bm-line{padding:8px 14px}
     #baremetal-logs .bm-message{width:100%;padding-top:2px}
     #baremetal-logs .bm-time,#baremetal-logs .bm-line .bm-meta{font-size:12px}
     #baremetal-logs .bm-detail{margin:0 14px 8px}
     #baremetal-logs :is(.bm-status,.bm-foot){padding-left:14px;padding-right:14px}
    }
    @media(max-width:500px){
     #baremetal-logs .bm-node-cards{grid-template-columns:none;grid-auto-flow:column;
      grid-auto-columns:min(305px,calc(100% - 36px));max-height:110px;padding-bottom:3px;
      overflow-x:auto;scrollbar-width:thin;scroll-snap-type:x proximity}
     #baremetal-logs .bm-node-cards[data-count="1"]{grid-auto-columns:100%}
     #baremetal-logs .bm-node-card{scroll-snap-align:start}
    }
    @media(max-height:500px){
     #baremetal-logs .bm-head{padding-top:6px;padding-bottom:6px}
     #baremetal-logs .bm-filters,#baremetal-logs .bm-tools{margin-top:4px}
     #baremetal-logs .bm-node-cards{max-height:55px}
    }
  `;

  function scrub(value, limit = 16000) {
    if (typeof value !== 'string') return '';
    return value.slice(0, limit)
      .replace(/-----BEGIN [^\n-]*PRIVATE KEY-----[\s\S]*/gi, '[私钥已脱敏]')
      .replace(/(^|[\r\n])([ \t]*(?:authorization|proxy-authorization|cookie|set-cookie|x-auth-token|x-subject-token)[ \t]*:)[^\r\n]*/gi, '$1$2 [已脱敏]')
      .replace(/(https?:\/\/)[^\s/@]+@/gi, '$1[已脱敏]@')
      .replace(/\b(?:Bearer|Basic)\s+[a-z0-9._~+\/=-]+/gi, '[认证信息已脱敏]')
      .replace(/(["']?(?:redfish[_-]?)?(?:password|passwd|secret|(?:x[-_]?auth[-_]?)?token|authorization|cookie|api[-_]?key|private[-_]?key|client[-_]?secret|access[-_]?token|refresh[-_]?token)["']?|密码|口令|令牌)\s*[:=：]\s*(?!\[(?:认证信息)?已脱敏\])(?:"[^"\r\n]*"|'[^'\r\n]*'|\[[^\]\r\n]*\]|[^\s,;&}\]]+)/gi, '$1=[已脱敏]')
      .replace(/\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+\b/gi, '[令牌已脱敏]');
  }

  function formatTime(value) {
    const time = Date.parse(value);
    return Number.isFinite(time) ? date.format(time) : '—';
  }

  function onLoginPage() {
    return /(?:^|\/)(?:auth\/)?(?:login|signin|sign-in|logout|signout)(?:\/|[?#]|$)/i
      .test(location.pathname + location.hash);
  }

  function authenticationError(error) {
    const code = error?.status ?? error?.statusCode ?? error?.response?.status ?? error?.code;
    return Number(code) === 401 || Number(code) === 419 ||
      /\b(?:401|419|unauthorized|session expired)\b|登录超时|未登录|重新登录/i.test(String(error?.message ?? error));
  }

  function normalise(events) {
    const duplicates = new Map();
    return events.filter(event => event && typeof event === 'object')
      .map(event => {
        const time = scrub(event.time, 64);
        const level = Object.hasOwn(levels, event.level) ? event.level : 'info';
        const source = scrub(event.source, 120) || '未知来源';
        const node = scrub(event.node, 250);
        const message = scrub(event.message, 1000) || '—';
        let detail = scrub(event.detail);
        if (source === 'BMC') {
          const signal = message.split(' ')[0];
          const tip = Object.hasOwn(explanations, signal) ? explanations[signal] :
            /^PSU\d+_Status$/.test(signal) ? '这是 IPMI 传感器编号，与 Redfish 电源位显示编号可能不同。' : '';
          detail = [tip, detail].filter(Boolean).join('\n');
        }
        const requestId = scrub(event.request_id, 250);
        const signature = JSON.stringify([time, level, source, node, message, detail, requestId]);
        const count = (duplicates.get(signature) || 0) + 1;
        duplicates.set(signature, count);
        return {
          time, level, source, node, message, detail, requestId, key: signature + count,
          search: [source, node, message, detail, requestId].join(' ').toLowerCase(),
          stamp: Date.parse(time) || 0,
        };
      }).sort((a, b) => b.stamp - a.stamp).slice(0, 1000);
  }

  function element(tag, value, classes) {
    const result = document.createElement(tag);
    if (classes) result.className = classes;
    if (value) result.textContent = value;
    return result;
  }

  function makeRow(event) {
    const detailed = Boolean(event.detail || event.requestId);
    const row = element(detailed ? 'details' : 'article', '', 'bm-log-row');
    row.dataset.level = event.level;
    const line = element(detailed ? 'summary' : 'div', '', 'bm-grid bm-line');
    line.append(
      element('time', formatTime(event.time), 'bm-meta bm-time'),
      element('span', levels[event.level], 'bm-level'),
      element('span', event.source, 'bm-meta'),
      element('span', event.node || '全局', 'bm-meta'),
      element('span', event.message, 'bm-message')
    );
    if (detailed) {
      const request = event.requestId ? '请求 ID ' + event.requestId : '';
      row.append(line, element('div', [request, event.detail].filter(Boolean).join('\n'), 'bm-detail'));
    } else {
      row.append(line);
    }
    return row;
  }

  function powerHistory(events, node) {
    const records = events.filter(e => e.source === 'BMC' && e.node === node &&
      /^(PSU_Redundant|PSU_Mismatch|PWR_Drop) /.test(e.message));
    const event = records[0];
    if (!event) return '';
    const at = e => formatTime(e.time).slice(5);
    const signal = event.message.split(' ')[0];
    const trigger = records.find(e => e.message.startsWith(signal + ' ') &&
      e.message.endsWith('· 触发') && e.stamp < event.stamp);
    const prefix = '设备时间 ' + (event.detail.includes('时钟') ? '（有偏差）' : '');
    if (trigger && event.message.endsWith('· 已解除')) {
      return prefix + at(trigger) + '   ·   ' + signal + ' 触发，' + at(event) + ' 已解除';
    }
    return prefix + at(event) + '   ·   ' + event.message;
  }

  function makeDiagnosis(event) {
    const stale = oldSample(event);
    const section = element('section', '', 'bm-diagnosis');
    section.dataset.level = stale ? 'warn' : event.level;
    section.dataset.node = event.node;
    const heading = element('div', '', 'bm-diag-header');
    heading.append(
      element('span', stale ? '过期快照' : '硬件诊断', 'bm-level'),
      element('strong', event.message),
      element('span', event.node, 'bm-meta'),
      element('time', (stale ? '仅供参考 · ' : '采样完成 · ') + formatTime(event.time))
    );
    const body = element('div', '', 'bm-diag-body');
    for (const line of event.detail.split('\n')) {
      const [key, ...fields] = line.split('\t');
      const type = key === '建议核查' ? 'next' : key === '采集时间' ? 'stamps' :
        ['读数不一致','采集提示'].includes(key) ? 'caution' : /^电源 \d+$/.test(key) ? 'module' : '';
      const row = element('div', '', 'bm-reading ' + type);
      row.append(element('b', fields.length ? key : '说明'), element('span', fields.length ? fields.join(' ') : key));
      body.append(row);
    }
    section.append(heading, body);
    return section;
  }

  function makeNodeCard(node, sample, onSelect) {
    const health = node.health.toLowerCase();
    const signal = health === 'warn' ? 'warning' : health;
    const healthLabel = Object.hasOwn(healthLabels, signal) ? healthLabels[signal] : node.health || '未知';
    const card = element('button', '', 'bm-node-card');
    card.type = 'button';
    card.addEventListener('click', () => onSelect(node.name));
    card.dataset.node = node.name;
    card.dataset.health = signal;
    const overview = element('span', '', 'bm-node-line');
    const state = element('span', Object.hasOwn(states, node.state) ? states[node.state] : node.state || '状态未知', 'bm-node-state');
    if (node.state) state.title = node.state;
    overview.append(element('strong', node.name, 'bm-node-name'), state);
    if (node.power) overview.append(element('span', Object.hasOwn(powerStates, node.power) ? powerStates[node.power] : node.power));
    overview.append(element('span', '查看诊断 ›', 'bm-link'));
    const facts = element('span', '', 'bm-node-line');
    const healthText = element('span', '整机' + healthLabel, 'bm-node-health');
    healthText.title = 'BMC 上报的服务器整体健康状态 · ' + (node.health || '未知');
    const reason = sample ? (oldSample(sample) ? '采集已延迟 · ' : '') + sample.message : '暂无传感器快照';
    const diagnosis = element('span', reason, 'bm-node-hint');
    if (sample) diagnosis.title = '采样完成 ' + formatTime(sample.time);
    const signalLine = element('span', '', 'bm-node-line');
    signalLine.append(healthText, diagnosis);
    facts.append(
      element('span', node.has_image === true ? '已设置镜像' :
        node.has_image === false ? '未设置镜像' : '镜像状态未知',
      node.has_image === false ? 'bm-node-image-missing' : ''),
      element('span', '巡检 ' + (node.inspect || '未设置'))
    );
    if (node.has_error === true) facts.append(element('span', '节点有错误', 'bm-node-error'));
    card.append(overview, signalLine, facts);
    return card;
  }

  function setOptions(select, entries, value) {
    const values = [value, ...entries.map(entry => entry[0])].join('\0');
    if (select.dataset.options !== values) {
      select.replaceChildren(...entries.map(([key, label]) => new Option(label, key)));
      select.dataset.options = values;
    }
    select.value = value;
  }

  function open(nodeHint, options = {}) {
    if (onLoginPage()) {
      active?.close();
      return;
    }
    if (active) {
      if (nodeHint) active.selectNode(nodeHint, options.hardware);
      return;
    }
    const launch = document.activeElement;
    const dialog = element('dialog');
    dialog.id = 'baremetal-logs';
    dialog.setAttribute('aria-labelledby', 'baremetal-logs-title');
    dialog.innerHTML = `
      <div class="bm-shell">
        <header class="bm-head">
          <div class="bm-titlebar">
            <h2 id="baremetal-logs-title">运行日志</h2>
            <button type="button" class="bm-close" id="baremetal-logs-close"
              aria-label="关闭运行日志" autofocus>×</button>
          </div>
          <div class="bm-filters">
            <div class="bm-field"><label for="baremetal-logs-node">节点</label>
              <select id="baremetal-logs-node"></select></div>
            <div class="bm-field"><label for="baremetal-logs-level">级别</label>
              <select id="baremetal-logs-level"><option value="">全部级别</option>
                <option value="issue">错误和告警</option><option value="error">仅错误</option>
                <option value="warn">仅告警</option><option value="info">仅信息</option></select></div>
            <div class="bm-field"><label for="baremetal-logs-source">来源</label>
              <select id="baremetal-logs-source"></select></div>
            <div class="bm-field"><label for="baremetal-logs-search">搜索</label>
              <input id="baremetal-logs-search" type="search" placeholder="消息、节点或请求 ID"></div>
          </div>
          <div class="bm-tools">
            <div class="bm-actions">
              <button type="button" id="baremetal-logs-refresh">刷新</button>
              <button type="button" id="baremetal-logs-copy" disabled>复制筛选结果</button>
            </div>
            <label class="bm-auto"><input type="checkbox" id="baremetal-logs-auto" checked>每 5 秒刷新页面 · 硬件每 5 分钟采集</label>
          </div>
          <section class="bm-current" id="baremetal-logs-current" aria-labelledby="baremetal-logs-current-title" hidden>
            <h3 class="bm-current-title" id="baremetal-logs-current-title">节点当前状态</h3>
            <div class="bm-node-cards" id="baremetal-logs-node-states" tabindex="0" aria-label="节点状态列表"></div>
          </section>
        </header>
        <div class="bm-status" id="baremetal-logs-status" role="status">正在加载日志…</div>
        <main class="bm-viewport" id="baremetal-logs-list" tabindex="0" aria-label="日志列表">
          <div id="baremetal-logs-diagnoses"></div>
          <div class="bm-grid bm-columns" aria-hidden="true">
            <span>时间（北京时间）</span><span>级别</span><span>来源</span><span>节点</span><span>消息</span>
          </div>
          <div id="baremetal-logs-rows"></div>
        </main>
        <footer class="bm-foot">
          <span id="baremetal-logs-count">北京时间 UTC+8</span>
          <span class="bm-toast" id="baremetal-logs-feedback" role="status"></span>
        </footer>
      </div>`;
    const style = element('style', css);
    dialog.append(style);
    document.body.append(dialog);
    const byId = name => dialog.querySelector('#baremetal-logs-' + name);
    const node = byId('node');
    const level = byId('level');
    const source = byId('source');
    const search = byId('search');
    const refresh = byId('refresh');
    const copy = byId('copy');
    const auto = byId('auto');
    const current = byId('current');
    const currentTitle = byId('current-title');
    const nodeCards = byId('node-states');
    const status = byId('status');
    const viewport = byId('list');
    const list = byId('rows');
    const diagnoses = byId('diagnoses');
    const count = byId('count');
    const feedback = byId('feedback');
    const originalOverflow = document.body.style.overflow;
    let rows = new Map();
    let names = [];
    let nodeStates = [];
    let currentKey = '';
    let diagnosisKey = '';
    let samples = new Map();
    let ids = new Map();
    let sources = [];
    let events = [];
    let shown = [];
    let selectedRecords = [];
    let loaded = false;
    let closed = false;
    let pending = false;
    let generation = '—';
    let hadAuthError = false;
    let nodeValue = nodeHint ? nodePrefix + scrub(String(nodeHint), 250) : '';
    let sourceValue = options.hardware ? 'hardware' : '';

    function renderFilters() {
      if (nodeValue.startsWith(nodePrefix)) {
        const selected = nodeValue.slice(nodePrefix.length);
        nodeValue = nodePrefix + (ids.get(selected) || selected);
      }
      const nodeNames = new Set(names);
      if (nodeValue.startsWith(nodePrefix)) nodeNames.add(nodeValue.slice(nodePrefix.length));
      const usedSources = new Set(sources);
      if (sourceValue && sourceValue !== 'hardware') usedSources.add(sourceValue);
      usedSources.delete(diagnosisSource);
      setOptions(node, [['', '全部节点'], ['global', '全局记录'],
        ...[...nodeNames].sort().map(name => [nodePrefix + name, name])], nodeValue);
      setOptions(source, [['', '全部来源'], ['hardware','硬件诊断与历史'],
        ...[...usedSources].sort().map(name => [name, name === 'BMC' ? 'BMC 历史事件' : name])], sourceValue);
    }

    function render(resetScroll = false) {
      renderCurrent();
      const query = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const chosenLevel = level.value;
      const hardware = sourceValue === 'hardware';
      const matches = events.filter(event => {
        const matchingNode = !nodeValue || (nodeValue === 'global' ? !event.node :
          event.node === nodeValue.slice(nodePrefix.length));
        const matchingLevel = !chosenLevel || (chosenLevel === 'issue' ?
          event.level !== 'info' : chosenLevel === event.level);
        const sourceOk = hardware ? [diagnosisSource, 'BMC'].includes(event.source) : (!sourceValue || event.source === sourceValue);
        return matchingNode && matchingLevel && sourceOk &&
          query.every(word => event.search.includes(word));
      });
      const usePanel = hardware || (!sourceValue && (nodeValue.startsWith(nodePrefix) || query.length));
      const panels = usePanel ? matches.filter(event => event.source === diagnosisSource) : [];
      const filtered = matches.filter(event => event.source !== diagnosisSource);
      const panelKey = JSON.stringify([hardware, loaded, nodeValue, panels.map(e=>[e.key,oldSample(e)])]);
      if (panelKey !== diagnosisKey) {
        diagnosisKey = panelKey;
        const children = panels.map(makeDiagnosis);
        if (hardware && loaded && !panels.length) {
          children.push(element('div', query.length || chosenLevel ? '没有符合筛选条件的硬件快照' :
            '暂无当前传感器读数。请检查采集状态，历史事件不代表当前故障。', 'bm-history-title'));
        }
        if (hardware || panels.length) children.push(element('div',
          hardware ? 'BMC 历史事件 · 注意区分触发与解除' : '相关日志', 'bm-history-title'));
        diagnoses.replaceChildren(...children);
      }
      const scroll = resetScroll ? 0 : viewport.scrollTop;
      const previousFocus = dialog.contains(document.activeElement) ? document.activeElement : null;
      if (filtered.length === 0 || filtered.length !== shown.length ||
          filtered.some((event, index) => event.key !== shown[index].key)) {
        const top = viewport.getBoundingClientRect().top + (viewport.querySelector('.bm-columns')?.offsetHeight || 0);
        const anchor = scroll > 2 ? [...rows].find(([, row]) => row.getBoundingClientRect().bottom > top) : null;
        const offset = anchor?.[1].getBoundingClientRect().top;
        const nextRows = new Map();
        const fragment = document.createDocumentFragment();
        for (const event of filtered) {
          const row = rows.get(event.key) || makeRow(event);
          nextRows.set(event.key, row);
          fragment.append(row);
        }
        if (!filtered.length) {
          const message = !loaded ? (pending ? '正在载入日志…' : '暂无可显示的日志')
            : events.length ? '没有符合筛选条件的记录' : '暂无运行日志';
          fragment.append(element('p', message, 'bm-empty'));
        }
        list.replaceChildren(fragment);
        rows = nextRows;
        if (previousFocus?.isConnected && document.activeElement !== previousFocus) {
          previousFocus.focus({preventScroll: true});
        }
        viewport.scrollTop = scroll;
        const anchored = anchor && rows.get(anchor[0]);
        if (anchored) viewport.scrollTop += anchored.getBoundingClientRect().top - offset;
      } else if (resetScroll) {
        viewport.scrollTop = 0;
      }
      shown = filtered;
      copy.disabled = !shown.length && !panels.length;
      count.textContent = (panels.length ? '硬件快照 ' + panels.length + ' 台 · ' : '') +
        '日志 ' + shown.length + ' / ' + (events.length - samples.size) + ' 条 · 北京时间 UTC+8';
      selectedRecords = [...panels, ...shown];
    }

    function renderCurrent() {
      const visible = nodeValue === 'global' ? [] : nodeStates.filter(item =>
        !nodeValue || nodeValue === nodePrefix + item.name);
      current.hidden = !visible.length;
      const stale = ['stale', 'error'].includes(status.dataset.state);
      const key = JSON.stringify([stale, visible, [...samples.values()].map(e=>[e.key,oldSample(e)])]);
      if (key === currentKey) return;
      currentKey = key;
      current.dataset.stale = String(stale);
      currentTitle.textContent = (stale ? '节点状态 · 上次快照' : '节点当前状态') +
        (visible.length > 1 ? ' · ' + visible.length + ' 台' : '');
      nodeCards.dataset.count = String(visible.length);
      nodeCards.replaceChildren(...visible.map(item => makeNodeCard(item, samples.get(item.name), name => {
        selectNode(name, true);
        viewport.focus({preventScroll:true});
      })));
    }

    function setStatus(message, state) {
      status.dataset.state = state;
      if (status.textContent !== message) status.textContent = message;
    }

    async function load() {
      if (closed || pending) return;
      if (onLoginPage()) {
        close();
        return;
      }
      pending = true;
      refresh.disabled = true;
      refresh.textContent = '刷新中…';
      if (!loaded) render();
      try {
        if (typeof window.readBaremetalEvents !== 'function') throw new Error('日志接口不可用');
        const data = await window.readBaremetalEvents();
        if (closed) return;
        if (onLoginPage()) {
          close();
          return;
        }
        if (!data || !Array.isArray(data.events)) throw new Error('日志响应格式无效');
        events = normalise(data.events);
        for (const sample of events.filter(e=>e.source === diagnosisSource)) {
          const history = powerHistory(events, sample.node);
          if (history) {
            sample.detail = sample.detail.replace('\n建议核查\t', '\n近期电源事件\t' + history + '\n建议核查\t');
            sample.key += history;
          }
        }
        samples = new Map(events.filter(e=>e.source === diagnosisSource).map(e=>[e.node,e]));
        nodeStates = Array.isArray(data.nodes) ? data.nodes.filter(item => item && typeof item.name === 'string')
          .map(item => ({
            uuid: scrub(item.uuid, 250), name: scrub(item.name, 250), state: scrub(item.state, 80),
            power: scrub(item.power, 80), health: scrub(item.health, 80).trim(), inspect: scrub(item.inspect, 80),
            has_image: typeof item.has_image === 'boolean' ? item.has_image : undefined,
            has_error: item.has_error === true,
          })).filter(item => item.name) : [];
        ids = new Map(nodeStates.map(item => [item.uuid, item.name]));
        names = [...new Set([...nodeStates.map(item => item.name), ...events.map(event => event.node)].filter(Boolean))];
        sources = [...new Set(events.map(event => event.source))];
        generation = formatTime(data.generated_at);
        loaded = true;
        hadAuthError = false;
        auto.disabled = false;
        const health = scrub(data.health, 400).replace('，BMC 每 5 分钟更新', '');
        const generatedTime = Date.parse(data.generated_at);
        const stale = Number.isFinite(generatedTime) && Date.now() - generatedTime > 60000;
        setStatus((stale ? '日志数据可能过期 · ' : '') + '管控日志更新于 ' + generation +
          (health ? ' · ' + health : ''), stale ? 'stale' : 'ok');
        renderFilters();
      } catch (error) {
        if (closed) return;
        hadAuthError = authenticationError(error);
        auto.disabled = hadAuthError;
        if (hadAuthError) {
          setStatus('登录超时或会话已失效，请重新登录。' +
            (loaded ? ' 下方为过期快照 ' + generation + '。' : ''), 'error');
        } else {
          setStatus(loaded ? '刷新失败，显示过期快照 ' + generation + '。请重试。'
            : '日志加载失败，请检查连接后刷新。', loaded ? 'stale' : 'error');
        }
      } finally {
        pending = false;
        if (!closed) {
          refresh.disabled = false;
          refresh.textContent = '刷新';
          render();
        }
      }
    }

    async function copyShown() {
      if (!selectedRecords.length) return;
      const output = selectedRecords.map(event => [
        [formatTime(event.time), levels[event.level], event.source, event.node || '全局', event.message].join('\t'),
        event.requestId ? '请求 ID ' + event.requestId : '', event.detail,
      ].filter(Boolean).join('\n')).join('\n\n');
      try {
        try {
          await navigator.clipboard.writeText(output);
        } catch {
          if (closed) return;
          const input = element('textarea');
          input.value = output;
          input.setAttribute('readonly', '');
          input.style.cssText = 'position:fixed;left:0;top:0;opacity:0;pointer-events:none';
          dialog.append(input);
          try {
            input.select();
            if (!document.execCommand('copy')) throw new Error('copy failed');
          } finally {
            input.remove();
            copy.focus({preventScroll: true});
          }
        }
        feedback.textContent = '已复制脱敏日志';
      } catch {
        feedback.textContent = '复制失败，请检查浏览器剪贴板权限';
      }
    }

    function routeChange() {
      if (onLoginPage()) close();
    }

    function close() {
      if (closed) return;
      closed = true;
      window.clearInterval(timer);
      window.clearInterval(routeTimer);
      window.removeEventListener('hashchange', routeChange);
      window.removeEventListener('popstate', routeChange);
      window.removeEventListener('pagehide', close);
      document.removeEventListener('visibilitychange', routeChange);
      dialog.close();
      dialog.remove();
      document.body.style.overflow = originalOverflow;
      active = undefined;
      if (!onLoginPage() && launch?.isConnected) launch.focus({preventScroll: true});
    }

    function selectNode(hint, hardware = false) {
      nodeValue = nodePrefix + scrub(String(hint), 250);
      if (hardware) {
        sourceValue = 'hardware';
        level.value = '';
        search.value = '';
      }
      renderFilters();
      render(true);
    }

    const timer = window.setInterval(() => {
      if (auto.checked && !hadAuthError && !document.hidden) load();
    }, 5000);
    const routeTimer = window.setInterval(routeChange, 600);
    active = {close, selectNode};
    node.addEventListener('change', () => {nodeValue = node.value; render(true);});
    source.addEventListener('change', () => {sourceValue = source.value; render(true);});
    level.addEventListener('change', () => render(true));
    search.addEventListener('input', () => render(true));
    refresh.addEventListener('click', load);
    copy.addEventListener('click', copyShown);
    auto.addEventListener('change', () => { if (auto.checked && !hadAuthError) load(); });
    byId('close').addEventListener('click', close);
    dialog.addEventListener('cancel', event => {event.preventDefault(); close();});
    dialog.addEventListener('close', close);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const box = dialog.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right ||
          event.clientY < box.top || event.clientY > box.bottom) close();
    });
    window.addEventListener('hashchange', routeChange);
    window.addEventListener('popstate', routeChange);
    window.addEventListener('pagehide', close);
    document.addEventListener('visibilitychange', routeChange);
    renderFilters();
    document.body.style.overflow = 'hidden';
    dialog.showModal();
    load();
  }

  window.openBaremetalLogs = open;
})();
