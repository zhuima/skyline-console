// Offline form tests. No browser, real credentials or API endpoint.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const source = fs.readFileSync(path.join(__dirname, 'skyline-node-form.js'), 'utf8');
const react = {
  Component: class {
    constructor(props) { this.props = props; }
    setState(change) {
      const patch = typeof change === 'function' ? change(this.state) : change;
      this.state = { ...this.state, ...patch };
    }
  },
  createElement: (tag, attrs, ...children) => ({ tag, attrs: attrs || {}, children }),
};
const make = new Function('r', 'skylineIronic', source + ';return z;');
function elements(tree, hideDetails = false) {
  if (!tree || typeof tree !== 'object') return [];
  if (hideDetails && tree.tag === 'details' && !tree.attrs.open) return [tree];
  return [tree, ...tree.children.flatMap(item => elements(item, hideDetails))];
}
const inputs = (tree, visible = true) => elements(tree, visible)
  .filter(e => e.tag === 'input' || e.tag === 'select');
const names = (form, visible) => inputs(form.render(), visible).map(item => item.attrs.name);
const noDefault = { preventDefault() {} };
const configured = ['manual-management','ipmi','redfish'].map(name => ({ name }));
const fill = (form, entries) => Object.entries(entries).forEach(([key,value]) => form.changeField(key,value));
const credentials = {
  name: 'test-device',
  'driver_info.redfish_address': '192.0.2.30',
  'driver_info.redfish_username': 'operator',
  'driver_info.redfish_password': ' synthetic-only ',
};
async function setup(drivers = configured, node = null,
  redfish = {driver:{enabled_power_interfaces:['redfish'],enabled_inspect_interfaces:['agent','redfish-summary']}}) {
  const calls = [], routes = [];
  const Form = make(() => react, async (method, url, body) => {
    calls.push({ method, url, body });
    if (method === 'GET') {
      if (url === '/drivers') return { drivers };
      if (url === '/drivers/redfish') {
        if (redfish instanceof Error) throw redfish;
        return redfish;
      }
      if (node && url === '/nodes/' + node.uuid) return node;
      throw new Error('unexpected GET');
    }
    return {};
  });
  const form = new Form({ match: { params: { id: node?.uuid } }, history: { push: url => routes.push(url) } });
  await form.load();
  return { form, calls, routes };
}
async function run() {
  const { form, calls, routes } = await setup();
  assert.deepEqual(calls.map(c => c.url), ['/drivers']);
  assert.equal(form.state.values.driver, 'redfish');
  const tree = form.render();
  assert.equal(elements(tree).find(e => e.tag === 'form').attrs.id, 'baremetal-node-enroll');
  const advanced = elements(tree).find(e => e.tag === 'details');
  assert.equal(advanced.attrs.id, 'baremetal-node-advanced');
  assert.ok(!advanced.attrs.open);
  assert.deepEqual(names(form), Object.keys(credentials));
  assert.deepEqual(inputs(advanced, false).map(e => e.attrs.name),
    ['driver','driver_info.redfish_system_id','driver_info.redfish_verify_ca']);
  assert.ok(inputs(tree).every(e => e.attrs.required));
  assert.equal(inputs(tree).at(-1).attrs.type, 'password');
  assert.equal(inputs(tree).at(-1).attrs.autoComplete, 'new-password');
  assert.match(JSON.stringify(tree), /密码仅用于带外管理/);
  assert.doesNotMatch(JSON.stringify(tree), /装机配置|IPA|硬件属性|驱动接口|系统镜像|\/Systems\/1/);
  await form.submit(noDefault);
  assert.deepEqual(Object.keys(form.state.errors), Object.keys(credentials));
  assert.equal(calls.length, 1);
  fill(form, credentials);
  assert.ok(!form.errorMessage('Ironic HTTP 409 · synthetic-only').includes('synthetic-only'));
  for (const bad of ['https://u:p@bmc.invalid', 'http://bmc.invalid', 'bad host', '192.0.2.999',
    '0x7f000001','127.1','https://bmc.invalid/extra','bmc.invalid?x=1', 'bmc.invalid:99999']) {
    assert.throws(() => form.redfishEndpoint(bad));
  }
  assert.equal(form.redfishEndpoint('https://BMC.invalid:8443/'), 'https://bmc.invalid:8443');
  assert.equal(form.redfishEndpoint('[2001:db8::1]'), 'https://[2001:db8::1]');
  form.changeField('properties.cpus', '32');
  form.changeField('inspect_interface', 'agent');
  await form.submit(noDefault);
  assert.deepEqual(calls.map(c => [c.method,c.url]), [
    ['GET','/drivers'], ['GET','/drivers/redfish'], ['POST','/nodes'],
  ]);
  assert.deepEqual(calls.at(-1), {
    method:'POST', url:'/nodes', body: { driver:'redfish', name: credentials.name, inspect_interface:'redfish-summary', driver_info: {
      redfish_address:'https://192.0.2.30', redfish_username:'operator',
      redfish_password:' synthetic-only ', redfish_verify_ca:true,
    }},
  });
  assert.deepEqual(routes, ['/compute/baremetal-node-admin']);
  for (const [info, expected] of [
    [{enabled_inspect_interfaces:['redfish-summary']}, true],
    [{enabled_inspect_interfaces:['agent','no-inspect']}, false],
    [{driver:{enabled_inspect_interfaces:[]}}, false],
    [{default_inspect_interface:'redfish-summary'}, false],
  ]) {
    const probe = await setup(configured, null, info);
    fill(probe.form, credentials);
    await probe.form.submit(noDefault);
    assert.deepEqual(probe.calls.map(c => [c.method,c.url]), [
      ['GET','/drivers'], ['GET','/drivers/redfish'], ['POST','/nodes'],
    ]);
    const body = probe.calls.at(-1).body;
    if (expected) assert.equal(body.inspect_interface, 'redfish-summary');
    else assert.ok(!('inspect_interface' in body));
  }
  const unavailable = await setup(configured, null, new Error('test failure'));
  fill(unavailable.form, credentials);
  await unavailable.form.submit(noDefault);
  assert.deepEqual(unavailable.calls.map(c=>c.method), ['GET','GET']);
  assert.ok(unavailable.form.state.feedback);
  assert.ok(!unavailable.form.state.saving);
  const manual = await setup([{name:'manual-management'}]);
  manual.form.changeField('name', 'manual-node');
  await manual.form.submit(noDefault);
  assert.deepEqual(manual.calls.map(c => [c.method,c.url]), [['GET','/drivers'],['POST','/nodes']]);
  assert.ok(!('inspect_interface' in manual.calls.at(-1).body));
  const { form: options } = await setup();
  fill(options, credentials);
  options.changeField('driver_info.redfish_verify_ca','custom');
  await options.submit(noDefault);
  assert.ok(options.state.errors.ca_path);
  assert.ok(elements(options.render()).find(e => e.tag === 'details').attrs.open);
  options.changeField('ca_path','/etc/ssl/site-ca.pem');
  options.changeField('driver_info.redfish_system_id','/redfish/v1/Systems/ServiceTag');
  const withCA = options.parsePayload();
  assert.deepEqual(withCA.errors, {});
  assert.equal(withCA.payload.driver_info.redfish_verify_ca, '/etc/ssl/site-ca.pem');
  assert.equal(withCA.payload.driver_info.redfish_system_id, '/redfish/v1/Systems/ServiceTag');
  assert.ok(!('ca_path' in withCA.payload));
  options.changeField('driver_info.redfish_verify_ca','false');
  assert.equal(options.parsePayload().payload.driver_info.redfish_verify_ca, false);
  assert.match(JSON.stringify(options.render()), /无法确认对端身份/);
  options.changeField('driver','ipmi');
  assert.ok(!JSON.stringify(options.state).includes('synthetic-only'));
  assert.deepEqual(names(options), ['name','driver_info.ipmi_address','driver_info.ipmi_username','driver_info.ipmi_password']);
  fill(options, {'driver_info.ipmi_address':'192.0.2.44','driver_info.ipmi_username':'lab',
    'driver_info.ipmi_password':'example-value','driver_info.ipmi_port':'623'});
  const ipmi = options.parsePayload();
  assert.deepEqual(ipmi.errors, {});
  assert.equal(ipmi.payload.driver_info.ipmi_port,623);
  assert.ok(!JSON.stringify(ipmi).includes('redfish'));
  options.changeField('driver','manual-management');
  assert.deepEqual(names(options), ['name']);
  assert.deepEqual(options.parsePayload().payload, {name:credentials.name,driver:'manual-management'});
  options.changeField('driver','redfish');
  assert.equal(options.state.values['driver_info.redfish_verify_ca'], 'true');
  assert.ok(!options.state.values['driver_info.redfish_password']);
  const noRedfish = await setup([{name:'redfish',enabled:false},{name:'ipmi'}]);
  assert.equal(noRedfish.form.state.values.driver, 'ipmi');
  assert.match(JSON.stringify(noRedfish.form.render()), /未启用 Redfish/);
  const empty = await setup([]);
  assert.ok(empty.form.state.loadError);
  assert.ok(elements(empty.form.render()).find(e => e.attrs.type === 'submit').attrs.disabled);
  const edit = await setup(configured, {uuid:'test-uuid',name:'test-device',driver:'redfish',
    driver_info:{redfish_password:'never-render',redfish_address:'https://bmc.invalid'}});
  assert.ok(edit.calls.some(c => c.url === '/drivers/redfish'));
  assert.doesNotMatch(JSON.stringify(edit.form.render()), /never-render/);
  for (const field of ['driver_info.deploy_kernel','instance_info.image_source','properties.cpus','inspect_interface']) {
    assert.ok(names(edit.form,false).includes(field));
  }
  edit.form.changeField('properties.cpus','32');
  await edit.form.submit(noDefault);
  assert.deepEqual(edit.calls.at(-1), {method:'PATCH',url:'/nodes/test-uuid',
    body:[{op:'add',path:'/properties',value:{cpus:32}}]});
  console.log('PASS enrollment, enabled drivers, TLS, system ID, credential isolation and edit compatibility');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
