# Skyline 裸机管理前端

本目录维护基于 OpenStack Skyline Console 的裸机管理界面。配套的 [Skyline APIServer 扩展](https://github.com/zhuima/skyline-apiserver/tree/master/site) 提供管理中继、开机状态、日志归档、资产采集和交付验收。

## 构建和回归

在本仓库根目录执行。构建仅需 Linux 和 Python 3.10+ 标准库，回归使用 Node.js 22。所有测试使用合成数据。

```bash
python3 -B site/build.py
python3 -B site/test.py
```

输出目录为 `site/build/console/`。重复构建时请给两个命令传入相同的新路径，例如 `--out /tmp/skyline-web-2`。构建器不会覆盖已有输出。官方 React 源码和静态文件保持原样。

当前扩展通过 [适配脚本](console/adapt-console.py) 将 JS 和 CSS 组合进 `skyline_console/static` 的副本。该目录的原始资源与 8.0.0 对应版本一致。构建前用 [SHA-256 清单](console-stock.json) 检查原始文件，随后校验压缩与未压缩内容。单独执行上游 `yarn build` 不会装配这些扩展。若升级上游资源，先复核适配位置和回归结果，再更新清单。

## 基础设施与计算服务

- 管理员从「基础设施 → 物理服务器」进入 `/compute/baremetal-node-admin`，登记、巡检和部署设备。保留原有详情地址及权限检查。独立 Ironic 环境未启用 Nova 裸金属调度，部署物理服务器不会创建 Nova 实例。
- 服务目录同时提供 Nova 和 Glance 时，管理员可在「基础设施」查看「计算节点」和「主机聚合」。「计算服务 → 云主机 ECS」默认给管理员展示全部项目，普通用户查看当前项目。SSH 密钥对和云主机组仍在「计算服务」下。
- [物理服务器列表](console/physical-servers.js) 使用 Ironic API 微版本 `1.81` 读取节点详情，按返回的节点统计已登记、已部署（`active`）及没有启用 PXE 网口的设备。[端口汇总](console/physical-ports.js) 区分未登记、未启用及待核对。节点或端口信息须经授权读取，字段不可见或端口查询不完整时显示「待核对」。
- 「关联实例」取 `instance_uuid`，实例归属需在 Nova 核对。「使用项目」取 `lessee`。二者为空不能证明无人使用。首页的 Ironic 可用状态数量仅统计 `available`，仍须核验装机网口、业务占用及交付条件。

### 云主机入口

默认隐藏「镜像与规格」，首页跳过虚拟机容量查询。菜单开关只控制展示，直达地址仍按原有权限访问。

| 构建设置 | 计算服务、计算节点与主机聚合 | 镜像与规格、首页虚拟机入口及容量 |
| --- | --- | --- |
| 不设置开关 | 显示 | 隐藏 |
| `SKYLINE_VM_NAV_ENABLED=0` | 隐藏 | 隐藏 |
| `SKYLINE_VM_NAV_ENABLED=1` | 显示 | 显示 |

`SKYLINE_ECS_SIDEBAR_ENABLED` 可单独覆盖表中第二列的显示设置，取值为 `1` 或 `0`。构建与测试使用相同开关。

[云主机操作](console/nova-actions.js)、[容量和配额](console/vm-capacity.js)、[控制台](console/novnc/vnc_lite.html) 和 [Web SSH](console/webssh/) 的实现保留在仓库中。Web SSH 仍由单独的 `SKYLINE_WEBSSH_ENABLED=1` 开关控制，需要[配套后端和授权配置](https://github.com/zhuima/skyline-apiserver/tree/master/site/webssh)。

## 系统健康

管理员从侧边栏进入 [系统健康](console/system-health.js)，页面路径为 `/base/system-health-admin`。需要启用配套的 [Skyline 组件检查接口](https://github.com/zhuima/skyline-apiserver/tree/master/site#系统健康)。列表仅展示控制节点的真实检查结果，不向页面注入站点凭据。

- 默认每 30 秒检查一次，隐藏标签页时暂停。可手动检查或关闭自动刷新。
- 按状态、服务分组或组件名定位问题。展开详情可核对具体检查方式、服务状态及对应的日志查询命令。
- 检查失败会标明上次成功检查时间。身份或权限失效时清空数据并停止自动刷新。页面无法用于 Skyline 本身完全不可访问时的独立告警。

## 功能入口

| 功能 | 主要实现 |
| --- | --- |
| 首页、导航、头像菜单、Neutron 网络与拓扑 | [dashboard.js](console/dashboard.js)、[adapt-console.py](console/adapt-console.py) |
| 节点录入、编辑、Redfish 系统标识 | [skyline-node-form.js](console/skyline-node-form.js)、[skyline-client.js](console/skyline-client.js) |
| 资产与巡检 | [inventory-card.js](console/inventory-card.js) |
| 部署、重装、初始化、ConfigDrive | [skyline-states.js](console/skyline-states.js)、[帮助](console/skyline-help.js)、[配置示例](console/skyline-config-example.js) |
| 电源操作、过程、持久化历史 | [操作](console/skyline-power.js)、[状态](console/skyline-power-status.js)、[历史](console/skyline-power-history.js) |
| 九步安装进度和装机日志抽屉 | [skyline-deploy-status.js](console/skyline-deploy-status.js)、[log-entry.js](console/log-entry.js)、[online-logs.js](console/online-logs.js) |

步骤完成率按已确认步骤数计算。目标机的 IPA 日志在归档到达后补充。详见[后端 IPA 解析流程](https://github.com/zhuima/skyline-apiserver/blob/master/site/ipa/README.md)。

## 对接后端

将两个仓库放在同级目录，进入 `skyline-apiserver`，执行 `python3 -B site/build.py --console ../skyline-console` 即可生成带管控服务的示例目录。真实站点参数与输出请留在两份仓库之外，见[配置说明](https://github.com/zhuima/skyline-apiserver/blob/master/site/README.md)。

默认示例只有虚构设备。前端静态文件会发送至浏览器，切勿在组件中嵌入密码、私钥、会话或管理员令牌。带外控制台由服务端管理凭据。首页、网络管理和硬件操作依赖后端权限及实际可用的服务。请先在隔离环境验证。

[第三方 bcrypt.js 许可证](console/bcryptjs-LICENSE.txt)
