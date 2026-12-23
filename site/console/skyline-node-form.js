class z extends r(0).Component {
  static get actionType() { return 'link'; }
  static get buttonType() { return 'primary'; }
  static get isDanger() { return false; }

  static allowed() {
    return Promise.resolve(true);
  }

  constructor(props) {
    super(props);
    this.state = {
      drivers: [],
      capabilities: null,
      node: null,
      values: {},
      touched: {},
      loading: true,
      saving: false,
      loadError: '',
      interfaceError: '',
      feedback: '',
      errors: {},
    };
    this.loadVersion = 0;
    this.driverVersion = 0;
  }

  get id() {
    return this.props.match && this.props.match.params && this.props.match.params.id;
  }

  get isEdit() {
    return Boolean(this.id);
  }

  get name() {
    return this.isEdit ? '编辑物理服务器' : '登记物理服务器';
  }

  get listUrl() {
    return this.getRoutePath('baremetalNode');
  }

  getRoutePath() {
    return '/compute/baremetal-node-admin';
  }

  componentDidMount() {
    this.load();
  }

  componentDidUpdate(previousProps) {
    const previousId = previousProps.match && previousProps.match.params && previousProps.match.params.id;
    if (previousId !== this.id) {
      this.load();
    }
  }

  componentWillUnmount() {
    this.loadVersion += 1;
    this.driverVersion += 1;
  }

  interfaceKeys() {
    return ['boot', 'deploy', 'management', 'power', 'network', 'inspect'];
  }

  bmcFields(driver) {
    if (driver === 'ipmi') {
      return [
        { key: 'driver_info.ipmi_address', label: 'IPMI 地址', placeholder: 'IP 或主机名' },
        { key: 'driver_info.ipmi_port', label: 'IPMI 端口', type: 'number', min: 1, max: 65535 },
        { key: 'driver_info.ipmi_username', label: 'IPMI 用户名' },
        { key: 'driver_info.ipmi_password', label: 'IPMI 密码', type: 'password' },
      ];
    }
    if (driver === 'redfish') {
      return [
        { key: 'driver_info.redfish_address', label: 'Redfish 地址', placeholder: 'BMC 的 IP 或 HTTPS 地址' },
        { key: 'driver_info.redfish_system_id', label: 'Redfish 系统路径', placeholder: '可选，填写设备返回的系统资源路径' },
        { key: 'driver_info.redfish_username', label: 'Redfish 用户名' },
        { key: 'driver_info.redfish_password', label: 'Redfish 密码', type: 'password' },
        { key: 'driver_info.redfish_verify_ca', label: 'TLS 证书验证', placeholder: 'true、false 或控制端 CA 文件路径' },
      ];
    }
    return [];
  }

  hardwareFields() {
    return [
      { key: 'properties.cpu_arch', label: 'CPU 架构', placeholder: 'x86_64' },
      { key: 'properties.cpus', label: 'CPU 数', type: 'number', min: 1 },
      { key: 'properties.memory_mb', label: '内存（MiB）', type: 'number', min: 1 },
      { key: 'properties.local_gb', label: '本地存储（GiB）', type: 'number', min: 0 },
      { key: 'properties.root_device.wwn', label: '系统盘 WWN', placeholder: '填写后用于匹配目标磁盘' },
      { key: 'properties.capabilities', label: '节点能力', placeholder: 'boot_mode:uefi' },
    ];
  }

  imageFields() {
    return [
      { key: 'driver_info.deploy_kernel', label: 'IPA 内核 URL', type: 'url' },
      { key: 'driver_info.deploy_ramdisk', label: 'IPA Ramdisk URL', type: 'url' },
      { key: 'driver_info.deploy_iso', label: 'IPA 启动 ISO URL', type: 'url' },
      { key: 'driver_info.bootloader', label: 'EFI 启动分区镜像 URL', type: 'url' },
      { key: 'instance_info.image_source', label: '系统镜像 URL', type: 'url' },
      { key: 'instance_info.image_os_hash_algo', label: '镜像校验算法', options: ['sha256', 'sha512'] },
      { key: 'instance_info.image_os_hash_value', label: '镜像校验值', placeholder: '十六进制摘要' },
      { key: 'instance_info.root_gb', label: '系统分区大小（GiB）', type: 'number', min: 1 },
    ];
  }

  basicFields() {
    return [
      { key: 'name', label: '节点名称', required: !this.isEdit, placeholder: '例如 examplelab-91005' },
      { key: 'driver', label: '硬件驱动', required: true },
      { key: 'resource_class', label: '资源类别' },
    ];
  }

  enrollmentFields(driver) {
    const name = { key: 'name', label: '节点名称', required: true, placeholder: '输入唯一的节点名称' };
    const main = [name];
    const advanced = [{ key: 'driver', label: '硬件驱动', required: true }];
    for (const field of this.bmcFields(driver)) {
      if (field.key === 'driver_info.redfish_verify_ca') {
        advanced.push({ ...field, options: [
          { value: 'true', label: '验证证书（系统 CA）' },
          { value: 'custom', label: '指定 CA 文件' },
          { value: 'false', label: '不验证证书（仅测试）' },
        ], noEmpty: true });
        if (this.state.values[field.key] === 'custom') {
          advanced.push({ key: 'ca_path', label: 'CA 文件路径', required: true, placeholder: '管控端上的绝对路径' });
        }
      } else if (field.key.endsWith('_system_id') || field.key.endsWith('_port')) {
        advanced.push(field);
      } else {
        main.push({ ...field, required: true, placeholder: field.placeholder ||
          (field.type === 'password' ? '输入带外管理密码' : '输入带外管理用户名') });
      }
    }
    return { main, advanced };
  }

  redfishEndpoint(value) {
    // Only the BMC origin belongs here. A system path, if known, is a separate field.
    const host = value.replace(/^https:\/\//i, '').replace(/\/$/, '');
    if (!host || /[\s\\/@?#%]/.test(host)) throw new Error();
    const endpoint = new URL('https://' + host);
    if (!endpoint.hostname || endpoint.port === '0' || host.endsWith(':')) throw new Error();
    // Do not silently convert abbreviated, hexadecimal or octal IPv4 literals.
    if (/^\d+\.\d+\.\d+\.\d+$/.test(endpoint.hostname) && host.split(':')[0] !== endpoint.hostname) {
      throw new Error();
    }
    return endpoint.origin;
  }

  summaryValue(object, key) {
    return key.split('.').reduce((value, part) => value == null ? undefined : value[part], object);
  }

  masked(value) {
    return /^(\*{3,}|<?(?:redacted|masked|hidden)>?)$/i.test(value);
  }

  initialValues(node) {
    const values = {};
    if (!node) {
      return values;
    }
    const fields = [
      ...this.basicFields(),
      ...this.hardwareFields(),
      ...this.imageFields(),
      ...this.bmcFields('ipmi'),
      ...this.bmcFields('redfish'),
      ...this.interfaceKeys().map(key => ({ key: key + '_interface' })),
    ];
    for (const field of fields) {
      const current = this.summaryValue(node, field.key);
      if (field.type !== 'password' && current != null && !this.masked(String(current))) {
        values[field.key] = String(current);
      }
    }
    return values;
  }

  errorMessage(error) {
    let message = typeof error === 'string' ? error : error && error.message;
    message = message || '请求未完成，请重试。';
    for (const field of [...this.bmcFields('ipmi'), ...this.bmcFields('redfish')]) {
      const value = this.state.values[field.key];
      if (field.type === 'password' && value) {
        // A server error can include an escaped or truncated request body.
        const code = String(message).match(/^Ironic HTTP (\d{3})\b/);
        const reason = { '403': '当前账号没有管理此节点的权限。', '409': '节点名称或设备信息冲突，请核对已登记节点。' };
        return (code ? code[0] + ' · ' : '') + (reason[code?.[1]] || '保存失败，请检查节点信息、带外配置和当前登录状态。');
      }
    }
    return String(message);
  }

  async load() {
    const version = ++this.loadVersion;
    this.driverVersion += 1;
    const id = this.id;
    this.setState({ loading: true, saving: false, loadError: '', feedback: '', errors: {}, interfaceError: '', capabilities: null,
      node: null, drivers: [], values: {}, touched: {} });
    try {
      const [result, record] = await Promise.all([
        skylineIronic('GET', '/drivers'),
        id ? skylineIronic('GET', '/nodes/' + encodeURIComponent(id)) : Promise.resolve(null),
      ]);
      if (version !== this.loadVersion) {
        return;
      }
      if (!result || !Array.isArray(result.drivers)) {
        throw new Error('Ironic 未返回驱动列表。');
      }
      const node = record && (record.node || record);
      if (id && (!node || !node.uuid)) {
        throw new Error('Ironic 未返回节点详情。');
      }
      const values = this.initialValues(node);
      const drivers = result.drivers.filter(item => item && typeof item.name === 'string' && item.name && item.enabled !== false);
      if (!id) {
        if (!drivers.length) throw new Error('Ironic 未启用任何硬件驱动。');
        values.driver = ['redfish', 'ipmi', 'manual-management'].find(key => drivers.some(d => d.name === key)) || drivers[0].name;
        if (values.driver === 'redfish') values['driver_info.redfish_verify_ca'] = 'true';
      }
      this.setState({ drivers, node, values, touched: {}, loading: false });
      if (id && values.driver) {
        this.loadInterfaces(values.driver);
      }
    } catch (error) {
      if (version === this.loadVersion) {
        this.setState({ loading: false, loadError: this.errorMessage(error) });
      }
    }
  }

  async loadInterfaces(driver) {
    const version = ++this.driverVersion;
    this.setState({ capabilities: null, interfaceError: '' });
    if (!driver) {
      return;
    }
    try {
      const response = await skylineIronic('GET', '/drivers/' + encodeURIComponent(driver));
      if (version === this.driverVersion) {
        this.setState({ capabilities: response && typeof response.driver === 'object' ? response.driver : response });
      }
    } catch (error) {
      if (version === this.driverVersion) {
        this.setState({ interfaceError: '驱动接口选项加载失败。保留现值或使用默认值。' });
      }
    }
  }

  changeField(key, value) {
    this.setState(state => {
      const values = { ...state.values, [key]: value };
      const touched = { ...state.touched, [key]: true };
      const errors = { ...state.errors };
      delete errors[key];
      if (key === 'driver') {
        if (!this.isEdit) {
          const next = { name: values.name || '', driver: value };
          if (value === 'redfish') next['driver_info.redfish_verify_ca'] = 'true';
          return { values: next, touched: {}, errors: {}, feedback: '' };
        }
        const initial = this.initialValues(state.node);
        for (const name of this.interfaceKeys()) {
          const field = name + '_interface';
          values[field] = state.node && state.node.driver === value ? (initial[field] || '') : '';
          delete touched[field];
          delete errors[field];
        }
      }
      if (key === 'driver_info.redfish_verify_ca' && value !== 'custom') {
        delete values.ca_path;
        delete errors.ca_path;
      }
      return { values, touched, errors, feedback: '' };
    });
    if (key === 'driver' && this.isEdit) {
      this.loadInterfaces(value);
    }
  }

  setNested(object, key, value) {
    const parts = key.split('.');
    const leaf = parts.pop();
    let parent = object;
    for (const part of parts) {
      parent[part] = parent[part] || {};
      parent = parent[part];
    }
    parent[leaf] = value;
  }

  parsePayload() {
    const { values, touched, drivers, node } = this.state;
    const payload = {};
    const errors = {};
    const name = (values.name || '').trim();
    const driver = values.driver || '';
    if (!name && !this.isEdit) {
      errors.name = '请输入节点名称。';
    } else if (name && (!this.isEdit || touched.name) && !/^[A-Za-z0-9._-]{1,255}$/.test(name)) {
      errors.name = '名称可使用字母、数字、点、连字符和下划线，最多 255 个字符。';
    }
    if (!driver || (!drivers.some(item => item.name === driver) && !(node && node.driver === driver))) {
      errors.driver = '请选择 Ironic 已启用的硬件驱动。';
    }
    const enrollment = !this.isEdit && this.enrollmentFields(driver);
    const fields = this.isEdit ? [
      ...this.basicFields(),
      ...this.hardwareFields(),
      ...this.imageFields(),
      ...this.bmcFields(driver),
      ...this.interfaceKeys().map(key => ({ key: key + '_interface', label: key })),
    ] : [...enrollment.main, ...enrollment.advanced];
    for (const field of fields) {
      const key = field.key;
      if (key === 'ca_path') continue;
      if (this.isEdit && !touched[key]) {
        continue;
      }
      const raw = values[key] || '';
      let value = field.type === 'password' ? raw : raw.trim();
      if (!value) {
        if (!this.isEdit && field.required && !errors[key]) errors[key] = '请输入' + field.label + '。';
        continue;
      }
      if (key === 'driver_info.redfish_address' && (!this.isEdit || !value.includes('://'))) {
        try {
          value = this.redfishEndpoint(value);
        } catch (_) {
          errors[key] = '请输入 BMC 的 IP、主机名或 HTTPS 地址，勿附带账号、密码或路径。';
          continue;
        }
      }
      if (!this.isEdit && key === 'driver_info.redfish_system_id' &&
          !/^\/redfish\/v1\/Systems\/[^\s/?#\\]+\/?$/.test(value)) {
        errors[key] = '请填写 BMC 返回的 /redfish/v1/Systems/ 下的系统路径，或留空。';
        continue;
      }
      if (!this.isEdit && key === 'driver_info.redfish_verify_ca') {
        if (value === 'custom') {
          value = (values.ca_path || '').trim();
          if (!/^\/[^/\x00-\x1f]+(?:\/[^/\x00-\x1f]+)*$/.test(value)) {
            errors.ca_path = '请输入管控端上 CA 文件的绝对路径。';
            continue;
          }
        } else if (!['true','false'].includes(value)) {
          errors[key] = '请选择证书验证方式。';
          continue;
        }
      }
      if (field.type === 'password' && this.masked(value)) {
        errors[key] = '如需更换凭据，请输入实际的新值。';
        continue;
      }
      if (field.type === 'number') {
        const number = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(number) || number < field.min || (field.max && number > field.max)) {
          errors[key] = field.max ? `请输入 ${field.min} 至 ${field.max} 的整数。` : `请输入不小于 ${field.min} 的整数。`;
          continue;
        }
        value = number;
      }
      if (field.type === 'url') {
        try {
          const url = new URL(value);
          if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
            throw new Error('Unsupported URL');
          }
        } catch (error) {
          errors[key] = '请输入有效的 HTTP 或 HTTPS 地址。';
          continue;
        }
      }
      if (key === 'driver_info.redfish_verify_ca' && ['true', 'false'].includes(value.toLowerCase())) {
        value = value.toLowerCase() === 'true';
      }
      this.setNested(payload, key, value);
    }
    const instance = payload.instance_info;
    if (instance && (instance.image_os_hash_value || instance.image_os_hash_algo)) {
      const currentInfo = (node && node.instance_info) || {};
      const digest = instance.image_os_hash_value || currentInfo.image_os_hash_value || '';
      const algorithm = instance.image_os_hash_algo || currentInfo.image_os_hash_algo || 'sha256';
      const digestSize = { sha256: 64, sha512: 128 }[algorithm];
      if (!digestSize || digest.length !== digestSize || !/^[0-9a-f]+$/i.test(digest)) {
        errors['instance_info.image_os_hash_value'] = '请输入与校验算法相符的十六进制摘要。';
      } else if (instance.image_os_hash_value && !currentInfo.image_os_hash_algo) {
        instance.image_os_hash_algo = algorithm;
      }
    }
    return { payload, errors };
  }

  makePatch(changes, current, prefix = '') {
    const patch = [];
    for (const [key, value] of Object.entries(changes)) {
      const escapedKey = key.replace(/~/g, '~0').replace(/\//g, '~1');
      const path = prefix + '/' + escapedKey;
      const hasField = Object.prototype.hasOwnProperty.call(current, key);
      const oldValue = current[key];
      if (value !== null && typeof value === 'object' && oldValue !== null && typeof oldValue === 'object') {
        patch.push(...this.makePatch(value, oldValue, path));
      } else if (!hasField || value !== oldValue) {
        patch.push({ op: hasField ? 'replace' : 'add', path, value });
      }
    }
    return patch;
  }

  navigateToList() {
    const { history, rootStore } = this.props;
    if (history && typeof history.push === 'function') {
      history.push(this.listUrl);
    } else if (rootStore && rootStore.routing && typeof rootStore.routing.push === 'function') {
      rootStore.routing.push(this.listUrl);
    } else {
      window.location.assign(this.listUrl);
    }
  }

  async submit(event) {
    event.preventDefault();
    if (this.state.loading || this.state.saving) {
      return;
    }
    const { payload, errors } = this.parsePayload();
    if (Object.keys(errors).length) {
      this.setState({ errors, feedback: '请检查表单中的字段。' });
      return;
    }
    const version = this.loadVersion;
    const id = this.id;
    this.setState({ saving: true, feedback: '', errors: {} });
    try {
      if (id) {
        const path = '/nodes/' + encodeURIComponent(id);
        const record = await skylineIronic('GET', path);
        const current = record && (record.node || record);
        if (version !== this.loadVersion) {
          return;
        }
        if (!current || !current.uuid) {
          throw new Error('无法核对当前节点，请刷新页面。');
        }
        const patch = this.makePatch(payload, current);
        if (!patch.length) {
          this.setState({ saving: false, feedback: '没有需要保存的更改。' });
          return;
        }
        const changingDriver = payload.driver && payload.driver !== current.driver;
        await skylineIronic('PATCH', path + (changingDriver ? '?reset_interfaces=true' : ''), patch);
      } else {
        if (payload.driver === 'redfish') {
          // Prefer the out-of-band summary only when this conductor offers it.
          // Selecting an interface on enrollment does not request an inspection.
          const response = await skylineIronic('GET', '/drivers/redfish');
          if (version !== this.loadVersion) return;
          const driver = response && typeof response.driver === 'object' && response.driver || response;
          const options = driver?.enabled_inspect_interfaces;
          if (Array.isArray(options) && options.includes('redfish-summary')) {
            payload.inspect_interface = 'redfish-summary';
          }
        }
        await skylineIronic('POST', '/nodes', payload);
      }
      if (version === this.loadVersion) {
        this.navigateToList();
      }
    } catch (error) {
      if (version === this.loadVersion) {
        this.setState({ saving: false, feedback: this.errorMessage(error) });
      }
    }
  }

  interfaceFields() {
    const labels = { boot: '启动接口', deploy: '部署接口', management: '管理接口', power: '电源接口', network: '网络接口', inspect: '巡检接口' };
    const capabilities = this.state.capabilities || {};
    return this.interfaceKeys().map(name => {
      const key = name + '_interface';
      const values = capabilities['enabled_' + name + '_interfaces'];
      const defaultValue = capabilities['default_' + name + '_interface'];
      const options = Array.isArray(values) ? values.slice() : [];
      const current = this.state.values[key];
      if (current && !options.includes(current)) {
        options.push(current);
      }
      if (name === 'inspect') {
        const titles = {'agent':'agent · 带内巡检，会重启', 'redfish-summary':'redfish-summary · 带外摘要，不重启', 'no-inspect':'no-inspect · 禁用巡检'};
        if (!this.isEdit && options.includes('redfish-summary')) {
          options.splice(options.indexOf('redfish-summary'), 1);
          options.unshift('redfish-summary');
        }
        return {key, label: labels[name], options: options.map(value=>({value,label:titles[value]||value})), emptyLabel: '使用默认值（' + (defaultValue || '按驱动') + '）'};
      }
      return { key, label: labels[name], options, emptyLabel: defaultValue ? 'Ironic 默认（' + defaultValue + '）' : 'Ironic 默认' };
    });
  }

  renderField(field) {
    const h = r(0).createElement;
    const { key, label, required, min, max, placeholder, type, options, emptyLabel } = field;
    const id = 'baremetal-node-' + key.replace(/\./g, '-');
    const error = this.state.errors[key];
    const attrs = {
      id,
      name: key,
      className: 'ant-input',
      value: this.state.values[key] || '',
      disabled: this.state.saving,
      required: Boolean(required),
      'aria-invalid': Boolean(error),
      'aria-describedby': error ? id + '-error' : undefined,
      onChange: event => this.changeField(key, event.target.value),
    };
    return h('div', { key, className: 'ant-form-item' },
      h('div', { className: 'ant-form-item-label' },
        h('label', { htmlFor: id, className: required ? 'ant-form-item-required' : undefined }, label)),
      Array.isArray(options)
        ? h('select', attrs,
          !field.noEmpty && h('option', { value: '' }, emptyLabel || '请选择'),
          ...options.map(item => {
            const option = typeof item === 'string' ? { value: item, label: item } : item;
            return h('option', { key: option.value, value: option.value }, option.label);
          }))
        : h('input', { ...attrs, type: type || 'text', min, max, step: type === 'number' ? 1 : undefined, placeholder: type === 'password' && this.isEdit ? '留空保留现有密码' : placeholder, autoComplete: type === 'password' ? 'new-password' : 'off' }),
      error && h('div', { id: id + '-error', className: 'ant-form-item-explain-error', style: { color: '#cf1322', marginTop: 4 } }, error));
  }

  renderGrid(fields) {
    const min = this.isEdit ? '230px' : 'min(100%, 250px)';
    return r(0).createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(' + min + ', 1fr))', columnGap: 20 } },
      ...fields.map(field => this.renderField(field)));
  }

  renderEnrollment(options) {
    const h = r(0).createElement;
    const { values, errors } = this.state;
    const { main, advanced } = this.enrollmentFields(values.driver);
    const warning = values.driver === 'redfish' && values['driver_info.redfish_verify_ca'] === 'false';
    const noRedfish = !options.some(item => item.value === 'redfish');
    const hasErrors = advanced.some(field => errors[field.key]);
    const note = values.driver === 'manual-management'
      ? '手动管理模式下，电源和启动设备由操作员在控制台处理。'
      : main.length > 1 ? '密码仅用于带外管理，与操作系统登录无关。'
        : '请在高级设置中确认驱动。登记后可在节点编辑页补充配置。';
    return h('div', null,
      noRedfish && h('p', { role: 'status', style: { color: '#875800' } },
        'Ironic 未启用 Redfish，可在高级设置中选择已启用的驱动。'),
      this.renderGrid(main),
      h('p', { style: { color: '#586780', fontSize: 13, margin: '-4px 0 18px' } }, note),
      h('details', {
        id: 'baremetal-node-advanced', open: hasErrors || undefined,
        style: { padding: '15px 0', borderTop: '1px solid #eef0f4' },
      },
        h('summary', { style: { cursor: 'pointer', fontWeight: 600, color: '#225bbb' } }, '高级设置'),
        h('div', { style: { marginTop: 16 } },
          this.renderGrid(advanced.map(field => field.key === 'driver' ? { ...field, options, noEmpty: true } : field)),
          warning && h('p', { role: 'alert', style: { color: '#985900', marginBottom: 0 } },
            '关闭证书验证后无法确认对端身份。建议使用可信 CA 文件。'))));
  }

  renderSection(title, fields, note) {
    const h = r(0).createElement;
    const showErrors = fields.some(field => this.state.errors[field.key]);
    return h('details', { open: showErrors || undefined, style: { borderTop: '1px solid #f0f0f0', padding: '12px 0' } },
      h('summary', { style: { cursor: 'pointer', fontWeight: 600, fontSize: 15 } }, title),
      h('div', { style: { marginTop: 12 } },
        note && h('p', { style: { color: '#595959' } }, note),
        this.renderGrid(fields)));
  }

  render() {
    const h = r(0).createElement;
    const { drivers, node, values, loading, saving, loadError, interfaceError, feedback, errors } = this.state;
    const driverNames = { ipmi: 'IPMI', redfish: 'Redfish', 'manual-management': '手动管理' };
    const driverOptions = drivers.map(item => ({ value: item.name, label: driverNames[item.name] || item.name }));
    if (node && node.driver && !driverOptions.some(item => item.value === node.driver)) {
      driverOptions.push({ value: node.driver, label: (driverNames[node.driver] || node.driver) + '（当前）' });
    }
    const basicFields = this.basicFields().map(field => field.key === 'driver' ? { ...field, options: driverOptions } : field);
    const bmcFields = this.bmcFields(values.driver);
    const driverChanging = this.isEdit && node && values.driver && values.driver !== node.driver;
    const footer = h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, paddingTop: 14, borderTop: '1px solid #f0f0f0' } },
      h('button', { type: 'button', className: 'ant-btn ant-btn-default', onClick: () => this.navigateToList(), disabled: saving }, '取消'),
      h('button', { type: 'submit', className: 'ant-btn ant-btn-primary', disabled: saving || loading || Boolean(loadError) || !driverOptions.length },
        saving ? '正在保存…' : (this.isEdit ? '保存' : '登记节点')));
    const errorList = Object.entries(errors).map(([field, error]) => h('li', { key: field }, error));
    const status = feedback && h('div', {
      className: 'ant-alert ' + (feedback === '没有需要保存的更改。' ? 'ant-alert-info' : 'ant-alert-error'),
      role: 'alert',
      style: { margin: '12px 0' },
    }, h('div', { className: 'ant-alert-content' },
      h('div', { className: 'ant-alert-message' }, feedback),
      errorList.length > 0 && h('ul', { style: { paddingLeft: 20, margin: '6px 0 0' } }, ...errorList)));
    const formFields = !loading && !loadError && (!this.isEdit ? this.renderEnrollment(driverOptions) : h('div', null,
      this.renderGrid(basicFields),
      driverChanging && h('p', { role: 'status', style: { color: '#875800' } }, '更换驱动时，未指定的接口会使用新驱动的默认值。'),
      values.driver === 'manual-management' && h('p', { style: { color: '#595959' } }, '手动管理节点的电源和启动设备由操作员在控制台处理。'),
      bmcFields.length > 0 && this.renderSection('带外管理', bmcFields),
      values.driver && this.renderSection('驱动接口', this.interfaceFields(), interfaceError),
      this.renderSection('硬件属性', this.hardwareFields()),
      this.renderSection('装机配置', this.imageFields(), '已准备的 IPA 启动文件和系统镜像可用 HTTP 或 HTTPS 地址。')));
    const protocol = driverOptions.find(item => item.value === values.driver)?.label;
    return h('div', { lang: 'zh-CN', style: { maxWidth: this.isEdit ? 1020 : 784, margin: '0 auto', padding: 20 } },
      h('div', { className: 'ant-card ant-card-bordered' },
        h('div', { className: 'ant-card-body' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 } },
            h('h1', { style: { margin: 0, fontSize: 22 } }, this.name),
            !this.isEdit && protocol && h('span', { className: 'ant-tag ant-tag-blue' }, protocol)),
          h('p', { style: { color: '#586780', marginBottom: 22 } },
            this.isEdit ? '仅保存已填写的修改项。可选项留空时保留现值。' :
              values.driver === 'redfish' ? '填写设备的 BMC 地址和带外账号。直接输入 IP 时使用 HTTPS。' :
                '登记后可以在节点详情中查看管理状态。'),
          h('form', { id: this.isEdit ? 'baremetal-node-edit' : 'baremetal-node-enroll',
            className: 'ant-form ant-form-vertical', noValidate: true, onSubmit: event => this.submit(event) },
            loadError && h('div', { className: 'ant-alert ant-alert-error', role: 'alert', style: { marginBottom: 16 } },
              h('div', { className: 'ant-alert-content' }, h('div', { className: 'ant-alert-message' }, '加载失败，' + loadError)),
              h('button', { type: 'button', className: 'ant-btn ant-btn-sm', onClick: () => this.load() }, '重试')),
            loading && h('p', { role: 'status' }, '正在读取 Ironic 节点和驱动…'),
            formFields,
            status,
            footer))));
  }
}
