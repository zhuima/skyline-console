(React, readIronic) => {
  const {createElement:h, useEffect, useRef, useState} = React;
  const hosts = {'examplelab-91002':'example-node-02','examplelab-91003':'example-node-03','examplelab-91004':'example-node-04'};
  const placeholder = 'REPLACE_WITH_ED25519_PUBLIC_KEY';
  const get = path => readIronic('GET',path);
  function example(hostname,mac,key) {
    return JSON.stringify({
      meta_data:{hostname},
      network_data:{
        links:[{id:'lan',type:'phy',ethernet_mac_address:mac}],
        networks:[{id:'lan-v4',type:'ipv4_dhcp',link:'lan'}],
        services:[]
      },
      user_data:[
        '#cloud-config',
        'timezone: Asia/Shanghai',
        'disable_root: true',
        'ssh_pwauth: false',
        'users:',
        '  - name: ubuntu',
        '    shell: /bin/bash',
        '    groups: [sudo]',
        '    sudo: ["ALL=(ALL) NOPASSWD:ALL"]',
        '    lock_passwd: true',
        '    ssh_authorized_keys:',
        '      - '+key,
        'runcmd:',
        '  - [mkdir, -p, /opt/app]',''
      ].join('\n')
    },null,2);
  }
  function parseKey(input) {
    if (!input.trim()) return placeholder;
    const match = input.trim().match(/^ssh-ed25519[ \t]+([A-Za-z0-9+/]{68})(?:[ \t]+[^\r\n]*)?$/);
    if (!match || !atob(match[1]).startsWith('\0\0\0\x0bssh-ed25519\0\0\0\x20')) return '';
    return 'ssh-ed25519 '+match[1];
  }
  function FieldGuide({hostname,mac,config}) {
    const row=(field,meaning)=>h('div',null,h('dt',null,h('code',null,field)),h('dd',null,meaning));
    const group=(title,...rows)=>h(React.Fragment,null,h('h4',null,title),h('dl',null,...rows));
    return h('details',{className:'sh-field-guide'},
      h('summary',null,'字段说明 · 主机名、网络和首次启动'),
      h('div',null,
        h('p',null,'Ironic 把这份配置交给新系统。Ubuntu 首次启动时由 cloud-init 读取，和 BMC 的证书、账号无关。'),
        group('meta_data · 机器叫什么',
          row('hostname',hostname?'新系统的主机名为 '+hostname+'。登录账号仍是 ubuntu。':'新系统的主机名，与登录账号分开设置。')),
        group('network_data · 用哪张网卡上网',
          row('links', '网卡列表。id 为 lan，是配置内部的名字。type 为 phy，表示物理网卡。'),
          row('ethernet_mac_address',mac?'按 '+mac+' 找到选中节点的装机网卡。':'按 MAC 匹配装机网卡。每台节点都要用自己的地址。'),
          row('networks','lan-v4 是这条 IPv4 配置的名字。link 为 lan，指向上面的网卡。'),
          row('ipv4_dhcp','从现网 DHCP 获取 IPv4 地址。需要固定地址时请另行配置地址保留。'),
          row('services: []','没有单独指定 DNS，可使用 DHCP 下发的 DNS。')),
        group('user_data · 第一次启动做什么',
          row('#cloud-config','下面是 cloud-init 配置。JSON 中的 \\n 表示换行。'),
          row('timezone','Asia/Shanghai 使用北京时间。'),
          row('disable_root: true','禁止通过 cloud-init 配置的 SSH 密钥直接登录 root。'),
          row('ssh_pwauth: false','关闭 SSH 密码登录。'),
          row('users / name / shell','创建或配置 ubuntu 用户，登录后使用 /bin/bash。'),
          row('groups / sudo','加入 sudo 组。NOPASSWD:ALL 允许免密码以管理员权限执行任意命令。'),
          row('lock_passwd: true','锁定 ubuntu 的密码登录，公钥登录仍可用。'),
          row('ssh_authorized_keys','填入获准登录的一整行 SSH 公钥。只有对应私钥的持有者才能用这把密钥登录。'),
          row('runcmd','首次启动执行 mkdir -p /opt/app，目录不存在就创建。不会自动部署应用。')),
        config && h('details',null,h('summary',null,'展开查看换行后的 user_data'),
          h('code',{className:'sh-cloud-lines'},config))));
  }
  return function ConfigExample() {
    const [nodes,setNodes] = useState([]);
    const [node,setNode] = useState(null);
    const [mac,setMac] = useState('');
    const [error,setError] = useState('');
    const [input,setInput] = useState('');
    const [status,setStatus] = useState('');
    const [retry,setRetry] = useState(0);
    const code = useRef(null);
    const key = parseKey(input);
    const json = node && mac ? example(hosts[node.name],mac,key || placeholder) : '';
    useEffect(()=>{
      let live=true;
      get('/nodes?fields=uuid,name').then(result=>{
        if (!live) return;
        const list=result.nodes.filter(n=>Object.hasOwn(hosts,n.name)).sort((a,b)=>a.name.localeCompare(b.name));
        if (!list.length) throw Error();
        setNodes(list);
        setNode(list.find(n=>location.pathname.split('/').includes(n.uuid)) || list[0]);
      }).catch(()=>{if(live)setError('未能读取示例节点。请检查登录状态。')});
      return ()=>{live=false};
    },[retry]);
    useEffect(()=>{
      if (!node) return;
      let live=true;
      get('/ports?node='+encodeURIComponent(node.uuid)+'&fields=node_uuid,address,pxe_enabled').then(result=>{
        if (!live) return;
        const ports=result.ports.filter(p=>p.node_uuid===node.uuid && p.pxe_enabled===true);
        const address=ports[0]?.address?.toLowerCase();
        if (ports.length!==1 || !/^([a-f0-9]{2}:){5}[a-f0-9]{2}$/.test(address) ||
            address==='00:00:00:00:00:00' || (parseInt(address,16)&1)) {
          setError('请在「端口」核对唯一启用 PXE 的装机网卡。');
          return;
        }
        setMac(address);
      }).catch(()=>{if(live)setError('未能读取装机网卡。请稍后重试。')});
      return ()=>{live=false};
    },[node]);
    async function copy() {
      if (!json || !key) return;
      try {
        await navigator.clipboard.writeText(json);
        setStatus(key===placeholder?'已复制模板，请替换公钥':'已复制 JSON');
      } catch {
        if(!code.current)return;
        code.current.focus();
        const range=document.createRange();
        range.selectNodeContents(code.current);
        const selection=window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        setStatus('已选中 JSON，请按 Ctrl+C 复制');
      }
    }
    function select(next) {
      setMac('');setError('');setInput('');setStatus('');setNode(next);
    }
    return h('div',{className:'sh-example'},
      h('p',null,'复制后粘贴到',h('strong',null,'「管理状态 → 选择操作 → 高级配置 → ConfigDrive」'),'。'),
      h(FieldGuide,{hostname:node && hosts[node.name],mac,config:json && JSON.parse(json).user_data}),
      h('div',{className:'sh-node'},
        h('select',{'aria-label':'示例节点',value:node?.uuid||'',disabled:!nodes.length,
          onChange:e=>select(nodes.find(n=>n.uuid===e.target.value))},
          nodes.map(n=>h('option',{key:n.uuid,value:n.uuid},n.name))),
        node && h('span',null,hosts[node.name],' · ubuntu · DHCP')),
      error?h('p',{role:'alert'},error,' ',h('button',{type:'button',onClick:()=>{select(null);setRetry(v=>v+1)}},'重新读取')):
      !json?h('p',{role:'status'},'正在读取装机网卡…'):
      h(React.Fragment,null,
        h('label',null,'SSH 公钥',h('input',{value:input,autoComplete:'off',spellCheck:false,maxLength:2048,
          placeholder:'粘贴 ssh-ed25519 公钥，或复制后再替换',onChange:e=>{setInput(e.target.value);setStatus('')}})),
        !key?h('p',{role:'alert'},'请填写一行有效的 OpenSSH ED25519 公钥。'):
        h('p',{className:'sh-key-note'},key===placeholder?'使用前将 REPLACE_WITH_ED25519_PUBLIC_KEY 换成完整公钥。':'公钥已填入。仅允许密钥登录，ubuntu 可免密使用 sudo。'),
        h('div',{className:'sh-code-head'},
          h('strong',null,'ConfigDrive JSON'),
          h('span',{role:'status'},status),
          h('button',{type:'button',disabled:!key,onClick:copy},'复制 JSON')),
        h('pre',{ref:code,tabIndex:0,'aria-label':'ConfigDrive JSON'},json)
      )
    );
  };
}
