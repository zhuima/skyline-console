const assert=require('node:assert/strict');
const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'skyline-deploy-status.js'),'utf8');
const {deploymentGroups,flowSummary,deploymentEvents,logScope,scopedLog,newerLog}=
  new Function('a','r',src+'; return {deploymentGroups,flowSummary,deploymentEvents,logScope,scopedLog,newerLog}')({},()=>({createElement(){}}));
const keys=['request','deploy','write_image','prepare_instance_boot','tear_down_agent','switch_to_tenant_network','boot_instance','cloud-init','SSH'];
const node={name:'server',uuid:'node-id',deploy_interface:'direct',boot_interface:'ipxe',provision_state:'active'};
const rows=keys.slice(0,7).map((step,i)=>({step,at:(i+1)*100,label:'',level:'info',outcome:i?'start':''}));
const data={start:100,end:850,rows};
const groups=deploymentGroups(data,node);
assert.deepEqual(groups.map(g=>g.key),keys);
assert.deepEqual(groups.slice(7).map(g=>g.state),['verify','verify']);
assert.match(flowSummary(groups),/78%（7\/9）/);
const init={step:'cloud-init',label:'初始化完成，无报错',level:'info',at:911};
const login={step:'SSH',label:'公钥登录成功，已核对设备序列号',level:'info',at:950};
assert.match(flowSummary(deploymentGroups({...data,rows:rows.concat(init)},node)),/89%/);
assert.match(flowSummary(deploymentGroups({...data,rows:rows.concat(init,login)},node)),/100%/);
assert.match(flowSummary(deploymentGroups({...data,rows:rows.concat(init,{...login,label:'连接中'})},node)),/89%/);
const missing=deploymentGroups({...data,rows:rows.filter(r=>r.step!=='deploy')},node);
assert.equal(missing[1].state,'missing');assert.doesNotMatch(flowSummary(missing),/%/);
assert.equal(flowSummary(deploymentGroups(null,node)),'');
for(const provision_state of ['active','deploying','wait call-back','deploy wait','deploy failed']){
  for(const boot_interface of ['ipxe','pxe']){
    const empty={...node,boot_interface,provision_state};
    for(const input of [null,{rows:[]}]){
      const placeholders=deploymentGroups(input,empty);
      assert.deepEqual(placeholders.map(g=>g.key),keys);
      assert.deepEqual(placeholders.map(g=>g.id),groups.map(g=>g.id));
      assert.deepEqual(placeholders.map(g=>g.state),[...Array(7).fill('missing'),'verify','verify']);
      assert.ok(placeholders.every(g=>!g.rows.length&&!g.proof&&!g.alerts));
      assert.equal(flowSummary(placeholders),'');
    }
  }
}
assert.equal(deploymentGroups(null,{...node,boot_interface:'custom'}).length,0);
assert.equal(deploymentGroups(null,{...node,provision_state:'available'}).length,0);
const custom=deploymentGroups({...data,rows:[...rows.slice(0,3),{...rows[2],step:'custom'},...rows.slice(3)]},node);
assert.equal(custom[3].key,'custom');assert.equal(custom.length,10);
const reordered=deploymentGroups({...data,rows:[rows[0],rows[2],rows[1],...rows.slice(3)]},node);
assert.equal(new Set(reordered.map(g=>g.id)).size,reordered.length);
const alias=deploymentGroups({...data,rows:[rows[0],{...rows[1],step:'deploy.deploy'},...rows.slice(2)]},node);
assert.equal(alias.length,9);assert.equal(alias[1].raw,'deploy.deploy');
const waiting={...node,provision_state:'wait call-back',deploy_step:{step:'write_image'}};
assert.equal(deploymentGroups(null,waiting)[2].state,'busy');
assert.equal(deploymentGroups(null,{...waiting,provision_state:'deploy failed'})[2].state,'fail');
assert.equal(flowSummary(deploymentGroups(null,waiting)),'');
const atDeploy=deploymentGroups({start:100,rows:rows.slice(0,2)},waiting);
assert.equal(atDeploy[2].state,'busy');assert.equal(atDeploy[3].state,'pending');
assert.equal(atDeploy[2].id,groups[2].id);
assert.equal(deploymentGroups(data,{...node,deploy_interface:'custom'}).length,7);
const event=(sec,detail,source='Ironic',extra={})=>({node:'server',source,detail,message:'event',level:'info',time:new Date(1000*sec).toISOString(),...extra});
const old=[event(1,'available → deploying'),event(2,'deploying → active'),event(3,'','SSH',{message:login.label})];
assert.equal(deploymentEvents({events:old},waiting).rows.length,0);
const events=old.concat(event(4,'active → deploying'),event(5,'','Ironic',{node:'other'}),event(6,'','Ironic',{outcome:'start',step:'write_image'}),event(7,'deploying → wait call-back'));
const scoped=deploymentEvents({events},waiting);
assert.equal(scoped.rows.length,3);assert.equal(scoped.rows.at(-1).label,'等待镜像写入结果');
const archived=scopedLog({events:old,generated_at:new Date(100000000).toISOString(),
  deployment_archived:true},node,logScope(node));
assert.equal(archived.archived,true);
assert.equal(archived.start,1000);assert.equal(archived.end,2000);
assert.equal(archived.rows.length,3);
const later=scopedLog({events,generated_at:new Date(100000001).toISOString()},waiting,logScope(waiting));
assert.equal(later.archived,false);
assert.equal(later.start,4000);
assert.ok(later.rows.every(row=>row.at>=4000));
assert.equal(newerLog(archived,later),later);
assert.equal(newerLog(later,{...later,start:1000,ts:later.ts+1000}),later);
assert.equal(newerLog(later,{...later,ts:later.ts-1}),later);
const changed={...node,uuid:'other-id',name:'other-server'};
const other=scopedLog({events:old,deployment_archived:true},changed,logScope(changed));
assert.equal(other.archived,false);
assert.equal(other.rows.length,0);
assert.equal(newerLog(archived,other),other);
const newTask={...waiting,provision_updated_at:new Date(16000).toISOString()};
assert.notEqual(logScope(newTask),logScope(waiting));
assert.equal(deploymentEvents({events},newTask).rows.length,0);
console.log('PASS group order, custom and alias steps, missing events, acceptance evidence, no history, no stale receipts or cross-node data');
