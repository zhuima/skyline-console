"""Install the site-specific Console adjustments against the original 8.0.0 wheel."""
from pathlib import Path
import gzip
import sys

root=Path(__file__).resolve().parent
source=Path(sys.argv[1])
target=Path(sys.argv[2])
home='/base/overview-admin'

def configure(bundle, changes):
    path=next(source.glob(bundle+'.bundle.*.js'))
    text=path.read_text()
    for before, after in changes:
        if text.count(before)!=1:
            raise RuntimeError(f'{bundle}: unexpected match count {text.count(before)} for {before[:65]}')
        text=text.replace(before,after)
    dst=target/path.name
    dst.write_text(text)
    (target/(path.name+'.gz')).write_bytes(gzip.compress(text.encode(), mtime=0))

# The release bundle requests the domain list before authentication. The
# public configuration provides the login domain without exposing that list.
configure('auth', [
    ('var t=yield e.client.domains();e.domains=t',
     'var t=yield fetch("/api/openstack/skyline/api/v1/config").then(r=>r.json());e.domains=[t.default_domain]'),
    ('return t?t.split("=")[1]:"/base/overview"', 'return t?t.split("=")[1]:"'+home+'"'),
])
# The admin route must wait for Keystone to return the authenticated roles.
configure('main', [
    ('e.routerClient.list(t),e.skylineExtensionClient.servers(),e.portClient.list(t)',
     'e.routerClient.list(t),{servers:[]},e.portClient.list(t)'),
    ('this.endpoints=n,this.updateUserRoles(e),this.setKeystoneToken(e)',
     'this.endpoints=n,this.setKeystoneToken(e);return this.updateUserRoles(e)'),
    ('getNeutronExtensions(){var e=this;', 'getNeutronExtensions(){if(!this.endpoints.neutron){this.neutronExtensions=[];return}var e=this;'),
    ('redirect:{from:"/",to:"/base/overview",exact:!0}', 'redirect:{from:"/",to:"'+home+'",exact:!0}'),
])

# Site: standalone Ironic + Neutron (ML2/OVN)
# Keep the native project actions and administrator scope separate. Both
# sets of routes need to be registered on the first render (deep links).
network_menu = '''
get originMenu(){
    const ep=this.rootStore.endpoints;
    if(!this.isUserCenterPage&&ep.ironic&&!ep.nova&&ep.neutron){
        const adminUI=!!this.hasAdminPageRole;
        const admin=adminUI?(0,j.default)(N.default.t):[];
        const project=(0,A.default)(N.default.t).find(item=>item.key==="/network");
        const titles={
            network:"私有网络（VPC）",port:"端口",router:"路由器",
            fip:"浮动 IP（EIP）",securityGroup:"安全组",networkTopo:"网络拓扑"
        };
        const network={...project,name:"网络管理",children:project.children
            .filter(item=>titles[item.key])
            .map(item=>({...item,name:titles[item.key]}))};
        if(!adminUI)return [network];
        const sections=[];
        for(const section of admin){
            if(["overviewAdmin","/identity"].includes(section.key))sections.push(section);
            if(section.key==="computeAdmin")sections.push({...section,
                children:section.children.filter(item=>item.key==="baremetalNodeAdmin")});
            if(section.key==="/networkAdmin"){
                sections.push(network);
                // In the wheel both project and admin port lists use "port".
                // Give the admin route the key expected by getRouteName().
                sections.push({...section,name:"全局网络",path:"/network-admin",
                    children:section.children
                        .filter(item=>["networkAdmin","port","routerAdmin","fipAdmin","securityGroupAdmin"].includes(item.key))
                        .map(item=>item.key==="port"?{...item,key:"portAdmin"}:item)});
            }
        }
        return sections;
    }
'''

# Keep the guide in the administrator header so it follows navigation and
# unmounts with the signed-in layout. It never submits a provisioning action.
help_component=(root/'skyline-help.js').read_text().strip()
example_component=(root/'skyline-config-example.js').read_text().strip()
help_factory=('const ReinstallGuide=(()=>{\n'+(root/'skyline-client.js').read_text()+
    '\nconst ConfigExample=('+example_component+')(c.default,skylineIronic);\n'+
    'return ('+help_component+')(c.default,ConfigExample)})();')
configure('basic', [
    ('class g extends c.Component{get isAdminPage(){',
     help_factory+'class g extends c.Component{get isAdminPage(){'),
    # Keep avatar clicks in place. Only the explicit menu item changes routes.
    ('x=l(n(1297)),{getLocale:w,setLocale:k}=h.default;',
     'x=l(n(1297)),AvatarCenterLink=n(201).Link,{getLocale:w,setLocale:k}=h.default;'),
    ('(this,"onMenuClick",(e=>{var{key:t}=e}))',
     '(this,"onMenuClick",(()=>this.setState({menuOpen:false})))'),
    ('f.default.createElement(u.default.Item,{key:"language",',
     'f.default.createElement(u.default.Item,{key:"center",className:x.default["menu-item"]},f.default.createElement(AvatarCenterLink,{to:"/user/center"},t("User Center"))),f.default.createElement(u.default.Item,{key:"language",'),
    ('f.default.createElement(b.default,{overlay:p},f.default.createElement("div",{className:"".concat(x.default.action)}',
     'f.default.createElement(b.default,{overlay:p,trigger:["click"],overlayClassName:"sl-account-menu",visible:!!this.state?.menuOpen,onVisibleChange:menuOpen=>this.setState({menuOpen})},f.default.createElement("div",{className:"".concat(x.default.action),onKeyDown:e=>{if(e.key==="Escape")this.setState({menuOpen:false})}}'),
    ('className:x.default.avatar,href:"/user/center"',
     'className:x.default.avatar,htmlType:"button","aria-label":"用户菜单","aria-haspopup":"menu","aria-expanded":!!this.state?.menuOpen'),
    ('renderExtra(){return null}renderExtraLink(){return null}',
     'renderExtra(){return this.props.rootStore.hasAdminPageRole&&this.props.rootStore.endpoints.ironic?c.default.createElement(s.default,null,c.default.createElement(ReinstallGuide)):null}renderExtraLink(){return null}'),
    ('get originMenu(){return this.isUserCenterPage?',
     network_menu+'if(this.isAdminPage&&this.rootStore.endpoints.ironic&&!this.rootStore.endpoints.nova){return (0,j.default)(N.default.t).filter(item=>["overviewAdmin","computeAdmin","/identity"].includes(item.key)).map(section=>section.key!=="computeAdmin"?section:({...section,children:section.children.filter(item=>item.key==="baremetalNodeAdmin")}))}return this.isUserCenterPage?'),
    ('renderConsole(){return this.isAdminPage||this.isUserCenterPage?', 'renderConsole(){if(this.isAdminPage&&!this.props.rootStore.endpoints.nova)return null;return this.isAdminPage||this.isUserCenterPage?'),
])

# Retain Skyline's admin route, menu and role guard. Replace its cloud-only overview.
dashboard=(root/'dashboard.js').read_text().strip()
configure('base', [
    ('path:"".concat(t,"/overview"),component:T.default,exact:!0',
     'path:"".concat(t,"/overview"),redirect:{from:"/base/overview",to:"/network/networks",exact:!0}'),
    ('g=e(D(2015)),t="/base"', 'g={default:('+dashboard+')(D(0),D(201).Link)},t="/base"'),
])
(target/'baremetal-dashboard.css').write_bytes(b'\n'.join((root/file).read_bytes() for file in
    ('dashboard.css','skyline-power-history.css','skyline-help.css')))


# In this standalone deployment there is no Nova catalog entry. Use
# Neutron topology and port association directly; retain native RBAC.
configure('common', [
    # Mark only the shared operation column, keeping ordinary cells and
    # their table layout intact.
    ('{title:t("Action"),key:"operation",width:150,render:',
     '{title:t("Action"),key:"operation",className:"sl-row-actions",width:150,render:'),
    # Hold the port selection until Neutron has returned router interfaces.
    ('this.portStore=new T.PortStore,D.getCanReachSubnetIdsWithRouterIdInComponent.call(this,',
     'this.portStore=new T.PortStore,this.fipReachability=D.getCanReachSubnetIdsWithRouterIdInComponent.call(this,'),
    ('var{canReachSubnetIdsWithRouterId:a}=e.state,r=yield(0,R.getInterfaceWithReason)(t.selectedRows),n=(0,M.getPortsAndReasons)(r,a,!0)',
     'var a=yield e.fipReachability,r=yield(0,R.getInterfaceWithReason)(t.selectedRows),n=(0,M.getPortsAndReasons)(r,a,!0)'),
    ('moreActions:[{action:o.default},{action:c.default},{action:f.default},{action:u.default},{action:d.default},{action:p.default},{},{action:l.default}]',
     'moreActions:[{action:c.default},{action:f.default},{action:d.default},{action:p.default},{},{action:l.default}]'),
    ('get resourceTypeMap(){return[{value:"instance",label:t("Instance")},{value:"port",label:t("Virtual Adapter")}]}',
     'get resourceTypeMap(){return[{value:"port",label:"网络端口"}]}'),
    ('return{floatingIp:e,resourceType:"instance"}}get portDeviceOwner()',
     'return{floatingIp:e,resourceType:"port"}}get portDeviceOwner()'),
    ('var{resourceType:e="instance",instanceFixedIPs:a,instanceLoading:r}=this.state',
     'var{resourceType:e="port",instanceFixedIPs:a,instanceLoading:r}=this.state'),
    ('{description:t,qos_policy_id:a.selectedRowKeys.length?a.selectedRowKeys[0]:null}',
     '{description:t,...(this.qosEndpoint?{qos_policy_id:a?.selectedRowKeys?.[0]||null}:{})}'),
])

# OVN supplies tenant DHCP. The provider network needs a separately configured
# uplink. Let Neutron assign Geneve VNIs.
configure('network', [
    # Site: load network graph before router edges
    ('E.default.createElement(R.default,{primaryActions:[q.default]},t("Create Instance")),',''),
    (',E.default.createElement(S.default,{onChange:()=>this.onCheckChange(),checked:i},t("Show Instance"))',''),
    ('onClick:()=>this.updateGraph(),icon:E.default.createElement(x.default,null)',
     'disabled:r,onClick:()=>this.updateGraph(),icon:E.default.createElement(x.default,null)'),
    ('componentDidMount(){}get topoInfo(){return this.store.topology}',
     'componentDidMount(){this.initTopo()}componentWillUnmount(){this.disposed=true;if(K){K.destroy();K=null}}get topoInfo(){return this.store.topology}'),
    ('fetchTopoNetwork(G(G({},e.props.match.params),{},{metrics:!0})),e.renderG6()',
     'fetchTopoNetwork(G(G({},e.props.match.params),{},{metrics:!0})),!e.disposed&&e.renderG6()'),
    ('e.topoInfo.networks&&e.renderG6()','!e.disposed&&e.topoInfo.networks&&e.renderG6()'),
    ('initTopo(){this.initNetwork(),this.initAll()}init(){this.store=M.default,K=null,this.initTopo()}',
     'async initTopo(){try{await this.initNetwork();if(!this.disposed)await this.initAll()}catch(error){if(!this.disposed)this.setState({loading:false});console.error("Neutron topology",error)}}init(){this.store=new (r(228).NetworkStore)();K=null}'),
    ('availability_zone_hints:[s],port_security_enabled:p',
     '...(s?{availability_zone_hints:[s]}:{}),port_security_enabled:p'),
    ('required:!0,options:this.availableZones}',
     'required:!1,hidden:!this.availableZones.length,options:this.availableZones}'),
    ('name:"hints",label:t("Availability Zone Hints"),type:"select-table",data:this.aZones',
     'name:"hints",label:t("Availability Zone Hints"),type:"select-table",hidden:!this.aZones.length,data:this.aZones'),
    ('this.store.create(k(k(k({},i),n),{},{availability_zone_hints:l}))',
     'this.store.create(k(k(k({},i),n),{},l.length?{availability_zone_hints:l}:{}))'),
    ('enable_dhcp:!0,provider_network_type:"vxlan"',
     'enable_dhcp:!this.isAdminPage,provider_network_type:"geneve",provider_physical_network:"provider"'),
    ('create_subnet:r=!1,provider_network_type:i="vxlan"',
     'create_subnet:r=!1,provider_network_type:i="geneve"'),
    ('options:[{label:"vxlan",value:"vxlan"},{label:"flat",value:"flat"},{label:"vlan",value:"vlan"},{label:"gre",value:"gre"}]',
     'options:[{label:"geneve",value:"geneve"},{label:"flat",value:"flat"}]'),
    ('"provider:physical_network":i,"provider:segmentation_id":n',
     '...(r==="flat"?{"provider:physical_network":"provider"}:{})'),
    ('label:t("Provider Physical Network"),type:"input",hidden:!s,required:d',
     'label:t("Provider Physical Network"),type:"select",options:[{label:"provider",value:"provider"}],extra:"当前仅连接隔离测试网，未接入现网。",hidden:!s,required:d'),
    ('get defaultValue(){return{enable_dhcp:!0,ip_version:"ipv4",project_id:this.currentProjectId',
     'get defaultValue(){return{enable_dhcp:!this.network["router:external"]&&this.network["provider:network_type"]!=="flat",ip_version:"ipv4",project_id:this.currentProjectId'),
])

# Preserve native actions. Adapt creation and power/lifecycle operations for standalone Ironic.
compute=next(source.glob("compute.bundle.*.js")).read_text()
def snippet(module, start, end):
    a=compute.index(start,compute.index(str(module)+':function('))
    b=compute.index(end,a)
    return compute[a:b]
node_form=(root/'skyline-client.js').read_text()+'\n'+(root/'skyline-node-form.js').read_text()
# Pinned BSD-3-Clause bcryptjs UMD build, bundled locally with its license.
# Isolate the UMD module from webpack and the global window.
bcrypt_source=(root/'bcryptjs-3.0.3.js').read_text()
state_form=((root/'skyline-client.js').read_text() + '\n' +
            'const siteCrypt=((globalThis,define,exports,module)=>{\n'+bcrypt_source+
            '\nreturn globalThis.bcrypt;})({crypto:window.crypto});\n' +
            (root/'skyline-states.js').read_text())
power_actions=(root/'skyline-client.js').read_text()+'\n'+(root/'skyline-power.js').read_text()
power_status=(root/'skyline-power-status.js').read_text()+'\n'+(root/'skyline-deploy-status.js').read_text()
power_status+='\n'+(root/'skyline-power-history.js').read_text()
node_actions="""v=i(a(3684));
""" + (root/'skyline-client.js').read_text() + """
function summaryBlockReason(node) {
    if(node.driver!=='redfish')return '仅支持 Redfish 节点。';
    if(node.maintenance)return '维护模式下暂停巡检。';
    if(node.provision_state==='verifying')return '正在验证带外连接，纳管成功后可巡检。';
    if(node.provision_state==='inspecting')return '正在读取硬件摘要，完成后自动更新。';
    if(node.target_provision_state || node.target_power_state)return '当前有任务执行中，请等待任务结束。';
    if(node.provision_state==='enroll')return (node.last_error?'纳管失败，请查看「最近错误」。':'')+'先在「管理状态」中选择「纳入管理」。';
    if(node.inspect_interface!=='redfish-summary')return '当前巡检接口为 '+(node.inspect_interface||'未配置')+'。带外摘要需使用 redfish-summary。';
    if(!['manageable','inspect failed'].includes(node.provision_state))return '仅在可管理（manageable）或巡检失败时允许带外巡检。';
    return '';
}
class SummaryInspect extends a(1193).ConfirmAction {
    constructor(){
        super(...arguments);
        this.policy='baremetal:node:set_provision_state';
        this.getItemId=e=>e.uuid;
        this.allowedCheckFunc=e=>!summaryBlockReason(e);
        this.confirmContext=e=>'从 '+(e.name||e.uuid)+' 的 BMC 读取序列号、硬件 UUID、型号、BIOS、处理器和内存摘要。已启用明细采集的设备会随后更新硬件明细。全程不重启服务器。';
        this.onSubmit=async()=>{
            const node=await skylineIronic('GET','/nodes/'+this.item.uuid);
            if (node.uuid!==this.item.uuid || !this.allowedCheckFunc(node)) throw new Error('巡检接口或节点状态已改变，请刷新。');
            try {
                return await i(a(1225)).default.changeProvision(node.uuid,{target:'inspect'});
            } finally {
                window.dispatchEvent(new CustomEvent('skyline:power-check',{detail:node.uuid}));
            }
        };
    }
    get id(){return 'redfish-summary-inspect'}
    get title(){return 'Redfish 带外巡检'}
    get actionName(){return this.title}
    get isAsyncAction(){return true}
}
var g={summaryBlockReason,SummaryInspect,bmcActions:[s.default,u.default,s.Reboot,f.default,SummaryInspect],rowActions:{firstAction:o.default,moreActions:[{action:h.default},{action:s.default},{action:u.default},{action:s.Reboot},{action:s.Emergency},{action:SummaryInspect},"""
inventory_card=(root/'inventory-card.js').read_text()
columns="""
{title:"SN",dataIndex:"extra.hardware_inventory.serial_number",
 render:(value, row)=>row?.extra?.hardware_inventory?.serial_number || value || "—"},
{title:"型号",dataIndex:"extra.hardware_inventory.model",
 render:(value, row)=>row?.extra?.hardware_inventory?.model || value || "—"}
"""
# Ironic root_device can be a nested mapping. React needs display strings.
def safe_fields(title):
    original='render:()=>a[e]})));return{title:t("'+title+'")'
    replacement='render:()=>typeof a[e]==="object"?JSON.stringify(a[e]):String(a[e]??"—")})));return{title:t("'+title+'")'
    return original, replacement

configure('compute', [
    ('a.powerState=f;var p={enroll:', 'a.powerState=f;\n'+power_status+'\nvar p={enroll:'),
    ('get actionConfigs(){return p.default}get detailInfos(){return[{title:t("Node Name")',
     'componentDidMount(){super.componentDidMount();this.powerWatch=u.watchNodePower(this)}'
     'componentDidUpdate(prev){super.componentDidUpdate(prev);this.powerWatch?.sync()}'
     'componentWillUnmount(){this.powerWatch?.stop();super.componentWillUnmount?.()}'
     'get className(){return "bm-node-detail"}get actionConfigs(){return p.default}get detailInfos(){return[{title:t("Node Name")'),
    ('dataIndex:"power_state",valueMap:u.powerState','dataIndex:"power_state",render:(value,node)=>u.powerBadge(value,node,"header")'),
    ('dataIndex:"power_state",valueMap:c.powerState','dataIndex:"power_state",isStatus:false,render:c.powerBadge'),
    ('dataIndex:"provision_state",valueMap:u.provisioningState',
     'dataIndex:"provision_state",render:(value,node)=>u.provisionLabel(value,node,false)'),
    ('dataIndex:"provision_state",valueMap:c.provisioningState',
     'dataIndex:"provision_state",isStatus:false,render:(value,node)=>c.provisionLabel(value,node,true)'),
    ('get rightCards(){return[this.validateCard]}get baseInfoCard(){var e=[{label:t("Chassis ID")',
     'get rightCards(){return[...(r(1281).hasDeployment(this.detailData)?[this.deploymentCard]:[]),...(["redfish","ipmi"].includes(this.detailData?.driver)?[this.bmcCard]:[]),this.provisionCard,this.validateCard]}get baseInfoCard(){var e=[{label:t("Chassis ID")'),
    # Share the same guarded actions between the detail card, node menu and list.
    (snippet(3674,'class u extends o.ConfirmAction{','},3675:function'),power_actions),
    (snippet(3675,'class u extends o.ConfirmAction{','},3676:function'),'a.default=r(3674).PowerOn'),
    ('(m,"allowed",(()=>o.default.resolve(!0)));var h=(0,d.inject)("rootStore")((0,d.observer)(m));a.default=h},3679:',
     '(m,"allowed",(e=>o.default.resolve(e.driver!=="manual-management")));var h=(0,d.inject)("rootStore")((0,d.observer)(m));a.default=h},3679:'),
    # Only the list is nested under a node. Writes go to /v1/portgroups/{uuid}.
    ('get client(){return u.default.ironic.nodes.portgroups}listFetchByClient(e,t){var{id:a}=t;return this.client.listDetail(a,e)}',
     'get client(){return u.default.ironic.portgroups}listFetchByClient(e,t){var{id:a}=t;return u.default.ironic.nodes.portgroups.listDetail(a,e)}'),
    ('dataIndex:"name",routeName:"baremetalNodeDetailAdmin"',
     'dataIndex:"name",routeName:"baremetalNodeDetailAdmin",width:"clamp(162px, 100vw - 1130px, 298px)"'),
    ('{title:t("Ironic Instance Name"),dataIndex:"instance_info.display_name"}',
     '{title:"SN",dataIndex:"extra.hardware_inventory.serial_number"}'),
    safe_fields('Properties'),
    safe_fields('Driver Info'),
    ('var e,{driver_info:a={}}=this.detailData||{},r=',
     'var e,{driver_info:raw={}}=this.detailData||{},a=Object.fromEntries(Object.entries(raw).filter(([key])=>!/password|secret|token|private_key/i.test(key))),r='),
    ('[r.getBootDevice(t),r.client.states.list(t)', '[e.provision_state==="enroll"?null:r.getBootDevice(t),r.client.states.list(t)'),
    ('{title:t("Ironic Instance Name"),dataIndex:"instance_info",render:e=>{var{display_name:t=""}=e||{};return t||"-"}}', columns),
    ('get leftCards(){return[this.baseInfoCard,this.driverCard,this.bootDeviceCard,',
     inventory_card+'get leftCards(){return[this.inventoryCard,this.baseInfoCard,this.driverCard,this.bootDeviceCard,'),
    (snippet(1406,'class z extends A.StepAction{','a.Create=z,'),node_form),
    (snippet(3673,'class f extends u.ModalAction{','a.ManageState=f,'),state_form),
    ('(f,"allowed",(e=>(0,d.canChangeStatus)(e)))','(f,"allowed",(e=>!!transitions[e.provision_state]))'),
    ('v=i(a(3684)),g={rowActions:{firstAction:o.default,moreActions:[{action:h.default},{action:s.default},{action:u.default},',node_actions),
    ('"manageable"===e.provision_state&&"ipmi"!==e.driver','["manageable","inspect failed"].includes(e.provision_state)&&e.inspect_interface==="agent"&&e.driver!=="manual-management"&&!e.maintenance'),
    ('get title(){return t("Auto Inspect")}get actionName(){return t("Auto Inspect")}',
     'get title(){return "IPA 带内巡检（会重启）"}get actionName(){return this.title}get isDanger(){return true}'),
    (snippet(3684,'o.default.createElement("ul"','})),(0,l.default)(this,"onSubmit"'),
     'o.default.createElement("p",null,"此操作会重启物理机。若 IPA 无法启动，节点会停在 inspect wait，超时后可能关机。日常盘点请先在编辑 → 驱动接口中选择 redfish-summary。"))'),
])
index=(source/'index.html').read_text()
index=index.replace('<html lang="en">','<html lang="zh-CN">')
index=index.replace('</head>','<link rel="stylesheet" href="/baremetal-dashboard.css"></head>')
log_script=(root/'online-logs.js').read_text()+'\n'+(root/'log-entry.js').read_text()
(target/'baremetal-events.js').write_text(log_script)
index=index.replace('</body>','<script defer src="/baremetal-events.js"></script></body>')
(target/'index.html').write_text(index.replace('<title>Cloud</title>','<title>OpenStack Skyline · 裸机管理</title>'))
