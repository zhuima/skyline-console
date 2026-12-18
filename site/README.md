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

## 云主机入口

裸机管理界面默认隐藏「云主机」和「镜像与规格」。首页保留可部署裸机数量和网络快捷入口，跳过虚拟机容量查询。既有授权和直达地址继续生效。要恢复两个栏目，在构建前设置 `SKYLINE_VM_NAV_ENABLED=1`，并确认服务目录中同时有 Nova 和 Glance。构建与测试使用相同开关。

```bash
export SKYLINE_VM_NAV_ENABLED=1
python3 -B site/build.py --out site/build/with-vm
python3 -B site/test.py --out site/build/with-vm
```

[云主机操作](console/nova-actions.js)、[容量和配额](console/vm-capacity.js)、[控制台](console/novnc/vnc_lite.html) 和 [Web SSH](console/webssh/) 的实现保留在仓库中。Web SSH 仍由单独的 `SKYLINE_WEBSSH_ENABLED=1` 开关控制，需要[配套后端和授权配置](https://github.com/zhuima/skyline-apiserver/tree/master/site/webssh)。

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
