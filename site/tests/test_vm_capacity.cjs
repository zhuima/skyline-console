const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const window = {};
vm.runInNewContext(fs.readFileSync((fs.existsSync(__dirname + '/vm-capacity.js') ? __dirname : __dirname + '/../console') + '/vm-capacity.js', 'utf8'), {window});
const {calculate} = window.siteVmCapacity;
const q = (limit, in_use=0, reserved=0) => ({limit, in_use, reserved});
const quota = {instances:q(10,1,1), cores:q(20,2), ram:q(51200,4096)};
const spec = {count:1, az:'a', flavor:{vcpus:2, ram:4096, disk:40}};
const hosts = ['first','second'];
const services = hosts.map(host => ({host, binary:'nova-compute', status:'enabled',state:'up', zone:'a'}));
const hyp = hosts.map(id => ({id,hypervisor_hostname:id,service:{host:id},status:'enabled',state:'up'}));
function offers(rows) {
  const provider_summaries = {};
  const allocation_requests = rows.map(([id,cpu,mem,disk]) => {
    const pool = capacity => ({capacity:capacity+2,used:2});
    provider_summaries[id] = {resources:{VCPU:pool(cpu),MEMORY_MB:pool(mem),DISK_GB:pool(disk)}};
    return {allocations:{[id]:{}}};
  });
  return {allocation_requests,provider_summaries};
}
const single = offers([['first',94,108051,297]]);
const test = (opts={}, candidates=single, qs=quota) => calculate({...spec,...opts},qs,services,hyp,candidates);
assert.equal(test().capacity,7);
assert.equal(test().quotaMax,8);
assert.equal(test().remaining,7);
assert.equal(test({count:7}).failure,'');
assert.match(test({count:8}).failure,/最多可容纳 7 台/);
assert.match(test({count:9}).failure,/项目实例数配额不足/);
assert.match(test({az:'b'}).failure,/没有在线/);
assert.match(test({host:'second'}).failure,/宿主机资源不足/);
assert.match(test({},offers([])).failure,/最多可容纳 0 台/);
assert.equal(test({},null).capacity,null);
assert.equal(test({},null).failure,'');
assert.equal(test({},single,{instances:q(-1),cores:q(-1),ram:q(-1)}).remaining,7);
assert.equal(test({},single,null).quotaMax,null);
const separate=offers([['first',3,16384,160],['second',8,4096,160]]);
separate.allocation_requests.push(separate.allocation_requests[0]);
assert.equal(test({},separate).capacity,2); // Sum of per-host limits, never pool RAM and CPUs.
assert.equal(test({host:'first'}, separate).capacity,1);
services[0].forced_down=true;
assert.equal(test({},separate).capacity,1);
separate.allocation_requests.push({allocations:{first:{},second:{}}});
assert.equal(test({},separate).capacity,null); // Shared resources require scheduler evaluation.
console.log('PASS: quotas, per-host capacity, host selection and unsupported allocations');
