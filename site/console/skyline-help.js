(React, ConfigExample) => {
  const {createElement: h, useState, useRef, useEffect} = React;
  const anchor = '#help-reinstall';
  const sampleAnchor = '#help-configdrive';
  const helpHash = () => [anchor,sampleAnchor].includes(location.hash);
  const titles = ['装机前检查', '重装设置', '装机日志', '验收与排错'];
  const stages = [
    ['部署准备', '按本次提交时间找到「开始重装系统」，核对请求 ID。'],
    ['启动装机环境', '目标机通过 PXE 启动，临时装机代理（IPA）回连。'],
    ['写入系统镜像', '确认出现「镜像已写入目标磁盘」。仅下载完成还不够。'],
    ['配置本地启动', '检查引导程序安装结果和系统盘启动设置。'],
    ['退出装机环境', '查看装机代理退出和关机结果。'],
    ['切换网络', '检查该步骤是否结束。本例沿用原网卡和 DHCP。'],
    ['启动新系统', 'Ironic 完成部署，节点回到 active。还要核验后两步。'],
    ['首次初始化', '核实这次启动的 cloud-init 已完成且没有报错。'],
    ['登录验收', '用获准的账号登录，核对机器序列号和本次启动信息。']
  ];
  const book = h('svg', {width:17, height:17, viewBox:'0 0 24 24', fill:'none',
    stroke:'currentColor', strokeWidth:1.75, strokeLinejoin:'round', 'aria-hidden':true},
    h('path',{d:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1Zm0 0v14'}));
  const code = s => h('code',null,s);
  const strong = s => h('strong',null,s);
  const para = (...parts) => h('p',null,...parts);
  const row = (label,...parts) => h('div',null,h('dt',null,label),h('dd',null,...parts));
  const tip = (summary,...parts) => h('details',null,h('summary',null,summary),para(...parts));
  const link = (label,url) => h('a',{href:url,target:'_blank',rel:'noopener noreferrer'},label,' ↗');
  const section = (i,...body) => h('section', {id:'sh-part-'+i, 'aria-labelledby':'sh-title-'+i},
    h('h3',{id:'sh-title-'+i},h('span',{'aria-hidden':true},'0'+(i+1)),titles[i]),...body);

  const article = showExample => h('article',null,
    h('aside',null, strong('重装会停机并覆盖系统盘'),
      para('标准镜像只恢复操作系统。原来的文件、数据库和业务配置需要另外从备份恢复。请先迁移业务，验证备份可用。')),
    section(0,
      para('进入',strong('「基础设施 → 物理服务器」'),'，点击 ',code('examplelab-91002'),' 的设备名称。核对节点名称和序列号（SN），确认不在维护中、没有其他任务，并能打开「BMC 控制台」。'),
      para('如需管理虚拟机，请前往',strong('「计算服务 → 云主机 ECS」'),'。这里的重装流程会操作整台物理服务器。'),
      h('dl',{className:'sh-checks'},
        row('节点状态','本例为 ',code('active'),'，可选「重装系统」。',code('available'),' 仅表示 Ironic 可用状态。首次安装前须核对装机网口、业务占用和授权，再选「部署系统 · 写入系统盘」。'),
        row('系统盘','从「更多 → 编辑 → 硬件属性」核对系统盘 WWN。整盘写入会覆盖该盘的分区表，同一逻辑盘上的数据分区也可能丢失。'),
        row('独立数据盘','标准装机不主动格式化其他盘，也不恢复挂载点。请先确认 RAID 成员关系并备份。装机后按文件系统 UUID 核对挂载，切勿直接格式化。'),
        row('其他风险','自定义 ConfigDrive、镜像中的初始化脚本、RAID 重建和清理操作都可能改写其他盘。快照缺失或过期时，先从控制台核对。'),
        row('系统镜像','在「编辑 → 装机配置」核对系统镜像 URL 和校验值。示例镜像支持 UEFI。请按实际存储控制器选择驱动。',
          h('samp',null,'example-ubuntu-amd64-uefi.qcow2')),
        row('端口','对应一张已登记的物理网卡接口，按 MAC 识别。本例只启用一个 PXE 装机口，新系统沿用该网卡，通过 DHCP 获取地址。'),
        row('端口组','把多个物理口作为一组管理，用于主备或链路聚合。单口装机留空即可。建组后仍需配置系统绑定，使用 LACP 时还要配置交换机。'))),
    section(1,
      para('确认上述配置后，点节点右上角',strong('「管理状态」'),'。弹窗沿用已登记的系统盘和镜像，按下表填写。'),
      h('dl',{className:'sh-form'},
        row('操作',strong('重装系统 · 覆盖系统盘')),
        row('初始化方式','SSH 公钥'),
        row('系统账号',code('ubuntu'),'（新系统的 sudo 用户，与带外账号分开）'),
        row('SSH 公钥','粘贴一行获准使用的 OpenSSH ED25519 公钥，以 ',code('ssh-ed25519'),' 开头。不要粘贴私钥。'),
        row('确认目标',code('examplelab-91002'),'（本例的完整节点名）')),
      tip('如果需要设置初始密码','在「初始化方式」改选「初始密码」。通过 HTTPS 或本机管理隧道输入两次密码，至少 12 个字符，UTF-8 不超过 72 字节。默认「仅控制台」，不下发公钥。只有明确允许 SSH 密码登录时才选「控制台和 SSH」。'),
      para('公钥模式会关闭 SSH 密码登录。再次核对目标和备份，获准停机后只点一次',strong('「确定」'),'，记下提交时间。不要选「卸载部署」。')),
    section(2,
      para('回到「基本信息 → 装机进度」，点任一步或',strong('「查看装机日志」'),'。可搜索请求 ID 或勾选「仅看异常」。完成率按已确认的步骤数计算。'),
      h('ol',{className:'sh-stages'},stages.map(([label,desc],i)=>
        h('li',{key:label},h('span',{'aria-hidden':true},i+1),strong(label),h('div',null,desc)))),
      h('div',{className:'sh-history'},strong('如何读取时间线'),
        para('进入 active 后，还需查看本次初始化和登录验收记录。历史结果仅对应当次任务。'))),
    section(3,
      para(strong('怎样确认本次重装成功？'),' 重装前节点就可能是 active。先查本次写盘成功并回到 active 的记录，确认没有新的 ',code('last_error'),'。再从控制台确认从系统盘启动，用授权账号登录新系统检查以下结果。'),
      h('dl',{className:'sh-verify'},
        row(code('hostnamectl'),'主机名为 example-node-02，系统为 Ubuntu 24.04。'),
        row(code('ip -br addr'),'装机网卡已取得与 DHCP 租约一致的地址。'),
        row(code('cloud-init status --long'),'状态为 done，检查没有初始化错误。'),
        row(code('sudo dmidecode -s system-serial-number'),'输出的 SN 与目标节点一致。')),
      h('div',{className:'sh-history'},strong('恢复业务的例子'),
        para('假设原应用使用 /opt/app。新系统只会创建空目录。先部署与备份匹配的应用版本，再恢复配置和数据，核对文件属主与权限。启动服务，验证健康检查和一笔业务查询后再恢复流量。')),
      h('h4',null,'常见问题'),
      tip('长时间停在「等待代理回连」','从 BMC 控制台确认是否进入 PXE，检查 DHCP 租约、TFTP 引导文件和 HTTP 镜像访问。确认 IPA 能连接 Ironic。'),
      tip('写盘报错或系统无法启动','记录失败步骤、时间、请求 ID 和 last_error。检查系统盘 WWN、镜像校验值、阵列驱动和 UEFI 启动顺序。已经开始写盘时，原系统可能不再可启动，请使用已验证的救援介质或备份恢复。'),
      tip('第 8、9 步显示「待核验」','系统登录与平台验收分别授权。缺少专用验收凭证或主机身份未核实时，平台会保留「待核验」。请通过可信控制台核实主机身份和初始化结果，切勿因此重复重装。')),
    h('footer',null,h('button',{className:'sh-sample-link',type:'button',onClick:showExample},'ConfigDrive 示例'),
      link('Ironic 状态机','https://docs.openstack.org/ironic/2026.1/user/states.html'),
      link('ConfigDrive 官方文档','https://docs.openstack.org/ironic/2026.1/user/deploy.html#deploying-with-a-config-drive'),
      link('cloud-init 启动流程','https://docs.cloud-init.io/en/latest/explanation/boot.html'))
  );

  return function ReinstallGuide() {
    const modal = useRef(null), scroll = useRef(null), trigger = useRef(null);
    const openedByHash = useRef(false);
    const [active,setActive] = useState(0);
    const [visible,setVisible] = useState(false);
    const [sample,setSample] = useState(false);
    function switchView(show) {
      scroll.current.scrollTop = 0;
      setSample(show);
      setActive(0);
    }
    function open() {
      if (!modal.current) return;
      openedByHash.current = helpHash();
      if(!modal.current.open) modal.current.showModal();
      setVisible(true);
      switchView(location.hash===sampleAnchor);
    }
    function close() {
      // The browser queues the close event. A subsequent navigation may
      // already have re-opened the guide when that event is delivered.
      if (modal.current?.open) return;
      setVisible(false);
      if (openedByHash.current && helpHash())
        history.replaceState(history.state,'',location.pathname+location.search);
      trigger.current?.focus({preventScroll:true});
    }
    useEffect(() => {
      const byLink = () => { if (helpHash()) open(); };
      byLink();
      window.addEventListener('hashchange',byLink);
      return () => window.removeEventListener('hashchange',byLink);
    },[]);
    function move(index) {
      const box = scroll.current;
      box.scrollTop = index === 0 ? 0 : box.querySelectorAll('section')[index].offsetTop - 16;
    }
    function update(event) {
      const box = event.currentTarget;
      const parts = Array.from(box.querySelectorAll('section'));
      const bottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
      const current = parts.filter(s=>s.offsetTop <= box.scrollTop + 26).length - 1;
      setActive(bottom ? parts.length - 1 : Math.max(current,0));
    }
    return h(React.Fragment,null,
      h('button',{className:'sh-open',type:'button',ref:trigger,onClick:open,'aria-label':'帮助文档',
        'aria-haspopup':'dialog',title:'帮助文档'},book,h('span',null,'帮助文档')),
      h('dialog',{className:'sh-drawer',ref:modal,'aria-labelledby':'sh-title',onClose:close,
        onClick:e=>{if(e.target===modal.current && e.clientX<modal.current.getBoundingClientRect().left)modal.current.close();}},
        h('header',null,
          h('div',{className:'sh-kicker'},book,'帮助文档',h('span',null,'/'),'物理服务器'),
          h('button',{className:'sh-close',type:'button','aria-label':'关闭帮助文档',onClick:()=>modal.current.close()},
            h('svg',{width:20,height:20,viewBox:'0 0 24 24',stroke:'currentColor',strokeWidth:1.8,'aria-hidden':true},
              h('path',{d:'M5 5L19 19M19 5L5 19'}))),
          h('div',{className:'sh-title-line'},
            h('h2',{id:'sh-title'},sample?'ConfigDrive 示例':'系统还原安装'),
            h('button',{type:'button',className:'sh-example-switch',onClick:()=>switchView(!sample)},
              sample?'返回安装步骤':'ConfigDrive 示例')),
          !sample && para('将 examplelab-91002 从标准镜像重装为 Ubuntu 24.04 LTS')),
        !sample && h('nav',{'aria-label':'文档目录'},titles.map((title,i)=>h('button',{key:title,type:'button',
          'aria-current':active===i?'location':undefined,'aria-controls':'sh-part-'+i,onClick:()=>move(i)},title))),
        h('div',{className:'sh-scroll',ref:scroll,onScroll:sample?undefined:update,tabIndex:0,'aria-label':sample?'配置示例':'系统还原安装案例'},
          visible && (sample?h(ConfigExample):article(()=>switchView(true))))));
  };
}
