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

- 管理员从「基础设施 → 物理服务器」进入 `/compute/baremetal-node-admin`，登记、巡检和部署设备。保留原有详情地址及权限检查。直接通过 Ironic 部署不会创建 Nova 实例。已交给 Nova 管理的节点按下方约定标记，避免在物理服务器页绕过 Nova 操作。
- 服务目录同时提供 Nova 和 Glance 时，管理员可在「基础设施」查看「计算节点」和「主机聚合」。「计算服务 → 云主机 ECS」默认给管理员展示全部项目，普通用户查看当前项目。SSH 密钥对和云主机组仍在「计算服务」下。
- [物理服务器列表](console/physical-servers.js) 使用 Ironic API 微版本 `1.81` 读取节点详情，按返回的节点统计已登记、已部署（`active`）及没有启用 PXE 网口的设备。[端口汇总](console/physical-ports.js) 区分未登记、未启用及待核对。节点或端口信息须经授权读取，字段不可见或端口查询不完整时显示「待核对」。
- 「关联实例」取 `instance_uuid`，实例归属需在 Nova 核对。「使用项目」取 `lessee`。二者为空不能证明无人使用。首页的 Ironic 可用状态数量仅统计 `available`，仍须核验装机网口、业务占用及交付条件。

### 裸金属实例 BMS

「计算服务 → 裸金属实例 BMS」对应 `/compute/baremetal-instance`。默认展示当前项目的「物理整机」。切换到「虚拟实验」后，实例数量、列表、规格、镜像、网络、专用密钥对和写盘提示随之切换。管理员可以查看全部项目，创建始终使用当前项目。

前端按登录会话的服务目录访问 Nova 2.79、Glance v2 和 Neutron v2.0。管理员还使用 Placement 1.36 查看匹配库存，使用 Ironic 1.81 通过 `instance_uuid` 查询关联节点。创建和电源操作走 Nova，最终权限由各服务策略控制。服务端需另行[配置 Nova Ironic 驱动](https://docs.openstack.org/ironic/latest/install/configure-compute.html)。

| 资源 | 站点约定 |
| --- | --- |
| 节点 | Nova 管理的节点设置 `extra.nova_managed=true`。物理服务器页隐藏直接写盘和电源操作，仍需服务端策略约束。虚拟实验使用 `BMS_LAB` 资源类，建议同时设置 `extra.virtual_hardware=true`。物理服务器清单和首页硬件统计忽略这类节点，仍统计由 Nova 管理的真机。 |
| 规格 | 一个 `resources:CUSTOM_<资源类>=1`，并将 `resources:VCPU`、`resources:MEMORY_MB` 和 `resources:DISK_GB` 均设为 `0`。建议同时设置 `:architecture=bare_metal`。实验规格使用 `CUSTOM_BMS_LAB` 和 `bms.lab.` 名称前缀。真机使用其他整机资源类和 `bms.<型号>.` 名称前缀。实例查询缺少 extra specs 时按 Nova 的 `flavor.original_name` 回退分类，创建仍须核对资源类。 |
| 镜像 | Glance 系统镜像须为 `active` 且具有 `bms_image=true`。物理整机仅接受 `bms_scope=physical`，虚拟实验接受 `bms_scope=lab` 或缺少该属性的旧版整机镜像。空值及未知值均不可选。提交前重新核对镜像用途。ECS 创建向导排除此类镜像和整机规格。 |
| 网络 | 可见的启用中内部网络，状态 `ACTIVE`，包含子网，实验网络带 `bms-lab` 标签或使用 `bms-lab` 名称段。真机网络推荐使用 `bms-physical` 标签或同名段，兼容其他带 `bms` 标签或以 `bms-`、`bms.` 开头的网络。物理与实验标识冲突时不可选。提交前重新读取目录并核对资源类型，实际连通性仍需验证。 |
| 初始化 | 选择当前用户的 SSH 密钥对。`bms-physical-` 与 `bms-lab-` 前缀分别保留给物理整机与虚拟实验，其他用户公钥可在两类环境使用。初始化使用以 `#cloud-config` 开头的 user data 和 ConfigDrive。请勿写入密码、私钥或其他凭据。 |

查看确认页即可核对配置。输入完整实例名、确认写盘并提交后，Nova 异步调度整台设备，Placement 匹配数量不构成预留。实例详情可查状态、操作记录和错误。释放前核实设备所有磁盘的处理策略并完成备份。详情页根据 Ironic 节点级 `automated_clean` 提示清理风险，未显式设置时需另查控制器默认策略。关闭自动清理的节点可能保留原始数据，重新分配前需核实。Nova 实例消失后仍需核对磁盘状态和库存恢复。

#### 实例操作记录

详情抽屉显示最近 20 条 Nova 操作。打开时优先查询最近的操作、失败记录和后续同类操作，其余可点「查看步骤」。步骤来自 `GET /servers/{server_id}/os-instance-actions/{request_id}`，单次请求使用 Nova 2.84 读取授权范围内的 `events[].details`，遇到 HTTP 406 则回退 2.79。页面只显示有限的错误分类、阶段和请求 ID，不展示原始响应、调用栈和宿主机信息。无权访问或没有明确结果时不会推断成功。

失败记录保留原结果，只有同一实例后续同类操作的计算步骤明确成功，才标明后续成功。耗时从 Nova 接收请求算到步骤结束。系统能否登录仍需单独验证。详见 [Nova 实例操作 API](https://docs.openstack.org/api-ref/compute/#servers-actions-servers-os-instance-actions)。

#### 已有实例原机重建

该操作会中断业务并重写系统盘，部署步骤和初始化脚本也可能影响数据盘。务必先停业务并核验备份。

1. 以管理员身份切到目标项目，打开「裸金属实例 BMS → 查看详情」。仅允许当前项目中 Nova 状态为 `ACTIVE`、未锁定、无挂卷、无任务且有镜像和 SSH 密钥信息的实例。
2. 页面使用实例 UUID 向 Ironic 核对唯一关联节点。节点须处于 `active`、未维护、无目标状态，资源类与整机规格一致。查询不完整或绑定不符时隐藏「原机重建」。原镜像未通过用途校验时，仍显示已有实例和镜像 ID，可按原权限使用电源控制，禁止重建。
3. 点击「原机重建」，核对节点 UUID、原镜像和密钥名称。输入完整实例名并勾选确认后才能提交。提交前复查实例、节点和原镜像。Nova 请求为 `POST /servers/{id}/action`，正文为 `{"rebuild":{"imageRef":"<原镜像 UUID>"}}`，省略 `key_name` 沿用实例已有密钥。服务端策略和驱动必须支持该操作。
4. 从操作记录核对请求和任务结果，复查实例 ID、节点绑定、系统启动、初始化、网络和 SSH。请求受理不代表重建已完成。若请求超时，先查记录，避免重复提交。

主要实现见[实例页](console/bms.js)、[服务接口](console/bms-api.js)、[ECS 分页过滤](console/ecs-store.js)。[离线回归](tests/test_bms.cjs)覆盖资源过滤、归属核对、库存、创建参数、重建与释放保护。可单独执行 `node site/tests/test_bms.cjs`。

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
