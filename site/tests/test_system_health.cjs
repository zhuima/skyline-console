// Local fixtures only. Do not query Keystone, systemd or the production API.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const src=fs.existsSync(path.join(__dirname,'system-health.js'))?__dirname:path.join(__dirname,'../console');
const script=fs.readFileSync(path.join(src,'system-health.js'),'utf8');
const React={
  Fragment:'fragment',
  Component:class{
    setState(patch,cb){
      Object.assign(this.state,typeof patch==='function'?patch(this.state):patch);
      cb?.();
    }
  },
  createElement:(tag,props,...children)=>({tag,props,children}),
};
const data={
  checked_at:'2026-01-01T04:30:00Z',host:'demo',region:'RegionOne',
  groups:[{key:'a',name:'A'},{key:'b',name:'B'}],
  components:['ok','unknown','error'].map((status,i)=>({
    id:'test'+i,name:'Demo '+i,status,group:i===2?'b':'a',summary:'Result',
    units:[{name:'example'+i+'.service',active:'active',sub:'running',active_seconds:500}],
  })),
};
const calls=[];
let mode='ok',poll;
let visible;
const screenContext={
  setTimeout,clearTimeout,AbortController,
  setInterval(fn,delay){assert.equal(delay,30000);poll=fn;return 12;},
  clearInterval(id){assert.equal(id,12);poll=null;},
  document:{
    hidden:false,
    addEventListener(event,cb){assert.equal(event,'visibilitychange');visible=cb;},
    removeEventListener(event,cb){assert.equal(event,'visibilitychange');assert.equal(visible,cb);visible=null;},
  },
  async fetch(url,options){
    calls.push(url);
    assert.equal(options.cache,'no-store');
    if(url.endsWith('/profile'))return {ok:true,json:async()=>({keystone_token:'test-secret'})};
    assert.equal(url,'/api/openstack/skyline/api/v1/system/health');
    assert.equal(options.headers['X-Auth-Token'],'test-secret');
    if(mode==='timeout')throw new Error('test-secret');
    if(typeof mode==='number')return {ok:false,status:mode};
    return {ok:true,json:async()=>mode==='empty'?{...data,components:[]}:data};
  },
};
const Health=vm.runInNewContext(script+'\ncreateSystemHealth',screenContext)(React);
const screen=new Health();
function nodes(tree=screen.render()){
  if(Array.isArray(tree))return tree.flatMap(item=>nodes(item));
  if(!tree||!tree.tag)return [];
  return [tree,...nodes(tree.children)];
}
function ids(){return nodes().map(n=>n.props?.['data-id']).filter(Boolean);}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  screen.componentDidMount();await tick();
  assert.equal(screen.state.error,'');
  assert.deepEqual(ids(),['test2','test1','test0']);
  assert(!JSON.stringify(screen.render()).includes('test-secret'));
  screen.setState({query:'ExAMple1.'});
  assert.deepEqual(ids(),['test1']);
  screen.setState({query:'',group:'a',status:'ok'});
  assert.deepEqual(ids(),['test0']);
  nodes().find(n=>n.props?.className==='sy-action').props.onClick();
  assert(JSON.stringify(screen.render()).includes('journalctl -u example0.service'));
  screenContext.document.hidden=true;
  const before=calls.length;
  poll();await tick();
  assert.equal(calls.length,before);
  screenContext.document.hidden=false;
  mode='timeout';visible();
  poll();await tick();
  assert.equal(calls.length,before+1);
  assert(screen.state.error);
  assert(JSON.stringify(screen.render()).includes('上次成功检查'));
  assert(!JSON.stringify(screen.render()).includes('test-secret'));
  mode='empty';await screen.load();
  assert(screen.state.error);
  assert.equal(screen.state.data,data);
  mode='ok';await screen.load();
  assert.equal(screen.state.error,'');
  assert.equal(screen.state.open,'test0');
  for(const status of [403,401]){
    mode=status;await screen.load();
    assert.equal(screen.state.data,null);
    assert.equal(screen.token,null);
    assert.equal(screen.state.auto,false);
    assert(screen.state.error);
    mode='ok';await screen.load();
    assert.equal(screen.state.data,data);
  }
  screen.componentWillUnmount();
  assert.equal(screen.token,null);
  assert.equal(visible,null);
  assert.equal(poll,null);
  console.log('PASS: health filters, stale responses, permissions, polling and cleanup');
})().catch(err=>{console.error(err);process.exitCode=1;});
