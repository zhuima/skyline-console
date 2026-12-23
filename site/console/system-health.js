function createSystemHealth(React) {
  const h=React.createElement;
  const api='/api/openstack/skyline/api/v1/';
  const labels={all:'全部组件',ok:'正常',error:'异常',unknown:'待确认'};
  const rank={error:0,unknown:1,ok:2};
  const paths={
    all:'M3 4h7v7H3z M14 4h7v7h-7z M3 15h7v6H3z M14 15h7v6h-7z',
    ok:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M8 12l3 3 5-6',
    error:'M11 4a1.2 1.2 0 0 1 2 0l9 15a1.2 1.2 0 0 1-1 1.8H3A1.2 1.2 0 0 1 2 19z M12 9v5 M12 17v.1',
    unknown:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9 9c0-4 6-4 6 0 0 2-3 2-3 5 M12 17v.1',
    refresh:'M20 5v5h-5 M20 10a8 8 0 1 0-.5 6',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
    down:'M6 9l6 6 6-6',
    host:'M3 4h18v6H3z M3 14h18v6H3z M6 7h1 M6 17h1',
    info:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5 M12 8v.1',
  };
  function icon(name,size=16) {
    return h('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor',
      strokeWidth:1.75,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
      h('path',{d:paths[name]}));
  }
  function stamp(value) {
    return new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,
      year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).replaceAll('/','-');
  }
  function duration(n) {
    if(n==null)return '—';
    if(n<60)return n+' 秒';
    if(n<3600)return Math.floor(n/60)+' 分钟';
    if(n<86400)return Math.floor(n/3600)+' 小时 '+Math.floor(n%3600/60)+' 分';
    return Math.floor(n/86400)+' 天 '+Math.floor(n%86400/3600)+' 小时';
  }
  function filterRows(data,status,group,query) {
    const term=query.trim().toLowerCase();
    return data.components.filter(row=>
      (status==='all'||row.status===status)&&(group==='all'||row.group===group)&&
      (!term||[row.name,row.id,row.summary,...row.units.map(unit=>unit.name)]
        .some(value=>value.toLowerCase().includes(term))))
      .sort((a,b)=>rank[a.status]-rank[b.status]);
  }
  function details(row,at) {
    const unit=row.units.find(u=>u.active==='failed')||row.units.at(-1);
    const command='journalctl -u '+unit.name+' -n 50 --no-pager';
    return h('div',{className:'sy-details',id:'sy-detail-'+row.id},
      h('div',{className:'sy-about'},
        h('div',null,h('strong',null,'组件作用'),row.purpose),
        h('div',null,h('strong',null,'检查方式'),row.method),
        h('div',null,h('strong',null,'日志查询'),h('code',{title:'在控制节点执行'},command))),
      h('div',{className:'sy-units'},
        row.units.map(u=>h('div',{key:u.name},
          h('code',null,u.name),
          h('span',null,(u.active||'未知')+' / '+(u.sub||'未知')),
          u.result&&h('span',null,'执行结果 ',u.result),
          u.last_exit_seconds!=null&&h('span',null,'最近结束于 ',stamp(Date.parse(at)-1000*u.last_exit_seconds)),
          u.active_seconds!=null&&h('span',null,'已激活 ',duration(u.active_seconds))))));
  }
  async function get(path,opts) {
    const r=await fetch(api+path,opts);
    if(!r.ok)throw Object.assign(new Error('Request failed'),{status:r.status});
    return r.json();
  }
  return class SystemHealth extends React.Component {
    constructor(props) {
      super(props);
      this.state={data:null,group:'all',status:'all',query:'',open:'',auto:true,busy:true,error:''};
      this.load=this.load.bind(this);
      this.onVisible=()=>{if(!document.hidden&&this.state.auto)this.load();};
    }
    componentDidMount() {
      this.mounted=true;
      this.load();
      document.addEventListener('visibilitychange',this.onVisible);
      this.timer=setInterval(this.onVisible,30000);
    }
    componentWillUnmount() {
      this.mounted=false;
      clearInterval(this.timer);
      document.removeEventListener('visibilitychange',this.onVisible);
      this.abort?.abort();
      this.token=null;
    }
    async load() {
      if(!this.mounted||this.abort)return;
      const ctrl=this.abort=new AbortController();
      const timeout=setTimeout(()=>ctrl.abort(),14500);
      const opts={credentials:'same-origin',cache:'no-store',redirect:'error',signal:ctrl.signal};
      this.setState({busy:true});
      try {
        if(!this.token) {
          const p=await get('profile',opts);
          if(!p.keystone_token)throw {status:401};
          if(!this.mounted)return;
          this.token=p.keystone_token;
        }
        const data=await get('system/health',{...opts,headers:{'X-Auth-Token':this.token}});
        if(!Array.isArray(data.components)||!data.components.length||!Array.isArray(data.groups)||
           !Number.isFinite(Date.parse(data.checked_at))||!data.components.every(row=>
             Object.hasOwn(rank,row.status)&&row.units?.length&&data.groups.some(g=>g.key===row.group)))throw Error();
        if(this.mounted)this.setState(state=>({data,busy:false,error:'',
          group:data.groups.some(g=>g.key===state.group)?state.group:'all'}));
      } catch(e) {
        if(!this.mounted)return;
        const denied=e.status===401||e.status===403;
        const error={
          401:'登录状态已失效，请重新登录 Skyline。',
          403:'当前账号需要管理项目的管理员权限。',
          503:'系统健康服务暂不可用，请检查 Skyline 的健康检查配置。',
        }[e.status]||(ctrl.signal.aborted?'本次检查超时，请重试。':'未能获取检查结果，请检查管控服务或网络连接。');
        if(denied)this.token=null;
        this.setState({busy:false,error,...(denied?{data:null,open:'',auto:false}:{})});
      } finally {
        clearTimeout(timeout);
        this.abort=null;
      }
    }
    render() {
      const {data,group,status,query,open,auto,busy,error}=this.state;
      const groupNames=new Map((data?.groups||[]).map(g=>[g.key,g.name]));
      const list=data?filterRows(data,status,group,query):[];
      const choose=patch=>this.setState({open:'',...patch});
      const rows=list.map(row=>{
        const active=row.id===open;
        const unit=row.units[0];
        return h(React.Fragment,{key:row.id},
          h('tr',{className:'sy-line'+(active?' sy-open':''),'data-id':row.id},
            h('th',{scope:'row','data-col':'组件'},h('b',null,row.name),h('small',null,unit.name)),
            h('td',{'data-col':'服务分组'},groupNames.get(row.group)),
            h('td',{'data-col':'状态'},h('span',{className:'sy-badge sy-'+row.status},labels[row.status])),
            h('td',{'data-col':'检查结果',className:'sy-result'},row.summary,
              row.probe_ms!=null&&h('small',null,(row.probe_ms||'<1')+' ms')),
            h('td',{'data-col':'已激活时长'},duration(unit.active_seconds)),
            h('td',null,h('button',{className:'sy-action',type:'button',
              'aria-expanded':active,'aria-label':(active?'收起':'查看')+row.name+'详情',
              'aria-controls':active?'sy-detail-'+row.id:undefined,
              onClick:()=>this.setState({open:active?'':row.id})},active?'收起':'详情',icon('down',14)))),
          active&&h('tr',{className:'sy-expand'},h('td',{colSpan:6},details(row,data.checked_at))));
      });
      return h('main',{id:'sy-health','aria-busy':busy},
        h('header',{className:'sy-head'},
          h('div',null,h('h1',null,'系统健康'),
            h('div',{className:'sy-source'},icon('host',15),
              data?'控制节点 '+data.host+' · '+data.region:'控制节点',
              data&&h('span',null,(error?'上次成功检查 ':'检查于 ')+stamp(data.checked_at)+'（北京时间）'))),
          h('div',{className:'sy-tools'},
            h('label',null,h('input',{type:'checkbox',role:'switch',checked:auto,
              'aria-label':'自动刷新',onChange:e=>this.setState({auto:e.target.checked},()=>this.onVisible())}),
              '自动刷新 · 30 秒'),
            h('button',{className:'sy-refresh',type:'button',onClick:this.load,disabled:busy},
              icon('refresh'),busy?'检查中':'立即检查'))),
        error&&h('div',{role:'alert',className:'sy-alert'},icon('error',18),
          error+(data?' 以下为上次成功检查的结果，可能已过期。':'')),
        !data&&busy&&h('div',{className:'sy-empty',role:'status'},'正在检查控制节点上的服务…'),
        data&&h(React.Fragment,null,
          h('section',{className:'sy-metrics','aria-label':'按健康状态筛选'},
            Object.entries(labels).map(([key,title])=>{
              const count=key==='all'?data.components.length:data.components.filter(c=>c.status===key).length;
              return h('button',{key,type:'button','aria-pressed':status===key,
                className:'sy-metric sy-'+key,onClick:()=>choose({status:key,group:'all',query:''})},
                h('span',{className:'sy-symbol'},icon(key,23)),
                h('span',null,h('span',{className:'sy-label'},title),h('strong',null,count)));
            })),
          h('section',{className:'sy-panel','aria-label':'组件检查结果'},
            h('div',{className:'sy-bar'},
              h('div',{role:'group','aria-label':'按服务分组筛选',className:'sy-groups'},
                [{name:'全部',key:'all'},...data.groups].map(g=>h('button',{type:'button',key:g.key,
                  'aria-pressed':group===g.key,onClick:()=>choose({group:g.key})},g.name))),
              h('label',{className:'sy-search'},icon('search',17),
                h('input',{type:'search',value:query,placeholder:'搜索组件或服务名','aria-label':'搜索组件或服务名',
                  onChange:e=>choose({query:e.target.value})}))),
            h('div',{className:'sy-table'},
              h('table',null,h('thead',null,h('tr',null,
                ['组件名称','服务分组','状态','检查结果','已激活时长','操作'].map(label=>h('th',{key:label,scope:'col'},label)))),
                h('tbody',null,rows))),
            !rows.length&&h('div',{className:'sy-empty'},status==='error'?'当前筛选下没有异常组件':'未找到符合条件的组件',
              h('button',{className:'sy-action',type:'button',onClick:()=>choose({status:'all',group:'all',query:''})},'清除筛选')),
            h('footer',null,h('span',null,icon('info',15),'检查范围为控制节点本机，端口和接口可用不代表业务全流程成功。'),
              h('strong',{'aria-live':'polite'},'共 '+list.length+' 项')))));
    }
  };
}
