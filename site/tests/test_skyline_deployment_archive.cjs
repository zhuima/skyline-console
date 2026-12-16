// Offline rendering checks. Polls are promises resolved explicitly by each test.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const src=fs.readFileSync(path.join(__dirname,'skyline-deploy-status.js'),'utf8');
const hooks=[],requests=[];
let index=0,flush=[];
const react={
  createElement(type,props,...children){
    if(typeof type==='function'&&type.name!=='InstallDrawer')return type(props);
    return {type,props,children};
  },
  useState(initial){
    const id=index++;
    if(!(id in hooks))hooks[id]=initial;
    return [hooks[id],v=>{hooks[id]=typeof v==='function'?v(hooks[id]):v;}];
  },
  useRef:initial=>({current:initial}),
  useEffect(fn,deps){
    const id=index++;
    if(hooks[id]?.value===JSON.stringify(deps))return;
    flush.push(()=>{
      hooks[id]?.unsubscribe?.();
      hooks[id]={value:JSON.stringify(deps),unsubscribe:fn()};
    });
  },
};
const fakeWindow={readBaremetalEvents:uuid=>new Promise(resolve=>requests.push({uuid,resolve}))};
const fakeDocument={hidden:false,addEventListener(){},removeEventListener(){}};
const {DeploymentProgress,InstallDrawer}=new Function('a','r','window','document','setTimeout','clearTimeout',
  src+';return {DeploymentProgress,InstallDrawer}')({},()=>react,fakeWindow,fakeDocument,()=>0,()=>{});
function render(node){
  index=0;flush=[];
  const tree=DeploymentProgress({node});
  flush.forEach(fn=>fn());
  return tree;
}
function find(tree,select){
  if(!tree||typeof tree!=='object')return [];
  return [...(select(tree)?[tree]:[]),...tree.children.flatMap(e=>find(e,select))];
}
function drawer(tree){
  const props=find(tree,e=>e.type===InstallDrawer)[0].props;
  // The actual dialog mount effect opens a native modal; leave it unrun.
  return InstallDrawer(props);
}
const buttons=tree=>find(tree,e=>e.type==='button'&&e.props?.['data-step']);
const lab={uuid:'first',name:'test-1',deploy_interface:'direct',boot_interface:'ipxe',
  provision_state:'active',provision_updated_at:'2020-06-10T04:55:53Z'};
const other={...lab,uuid:'second',name:'test-2'};
const example={deployment_archived:true,generated_at:new Date().toISOString(),events:[
  {node:lab.uuid,time:'2020-06-10T04:48:03Z',source:'Ironic',detail:'available → deploying',level:'info'},
  {node:lab.uuid,time:lab.provision_updated_at,source:'Ironic',detail:'deploying → active',level:'info',message:'部署完成'},
]};
async function run(){
  const first=render(lab);
  assert.equal(requests[0].uuid,lab.uuid);
  assert.equal(buttons(first).length,9);
  assert.doesNotMatch(JSON.stringify(first),/步骤完成率/);
  buttons(first)[8].props.onClick();
  const empty=drawer(render(lab));
  assert.equal(buttons(empty).length,9);
  assert.match(JSON.stringify(empty),/尚未收到本次部署的验收记录/);
  requests[0].resolve(example);await Promise.resolve();
  const archived=render(lab);
  assert.match(JSON.stringify(archived),/含归档记录 · 开始于 2020-06-10 12:48:03/);
  assert.match(JSON.stringify(drawer(archived)),/含归档记录/);
  assert.doesNotMatch(JSON.stringify(drawer(render(lab))),/近 24 小时/);
  const changed=render(other);
  assert.equal(requests[1].uuid,other.uuid);
  assert.equal(buttons(changed).length,9);
  assert.equal(find(changed,e=>e.type===InstallDrawer).length,0);
  assert.doesNotMatch(JSON.stringify(changed),/含归档记录|2020-06-10 12:48:03/);
  const ongoing={...lab,provision_state:'deploying',provision_updated_at:'2026-12-16T04:01:00Z'};
  render(ongoing);
  requests[1].resolve(example);await Promise.resolve();
  requests[2].resolve(example);await Promise.resolve();
  const pending=render(ongoing);
  assert.doesNotMatch(JSON.stringify(pending),/含归档记录|步骤完成率|2020-06-10 12:48:03/);
  assert.equal(buttons(pending).length,9);
  console.log('PASS empty detail and drawer, real archive times, node switch and delayed responses');
}
run().catch(error=>{console.error(error.message.slice(0,480));process.exitCode=1;});
