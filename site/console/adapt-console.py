"""Install the site-specific Console adjustments against the original 8.0.0 wheel."""
from pathlib import Path
import gzip
import os
import sys

root=Path(__file__).resolve().parent
source=Path(sys.argv[1])
target=Path(sys.argv[2])
home='/base/overview-admin'
# Build-time presentation only. Keep the route map and policy checks intact.
# Keep explicit all-VM settings compatible. By default only show the ECS sidebar.
vm_setting = os.getenv('SKYLINE_VM_NAV_ENABLED')
vm_navigation = 'true' if vm_setting == '1' else 'false'
ecs_setting = os.getenv('SKYLINE_ECS_SIDEBAR_ENABLED', vm_setting)
ecs_sidebar = 'true' if ecs_setting in (None, '1') else 'false'

def configure(bundle, changes):
    path=next(source.glob(bundle+'.bundle.*.js'))
    text=path.read_text()
    for before, after in changes:
        if text.count(before)!=1:
            raise RuntimeError(f'{bundle}: unexpected match count {text.count(before)} for {before[:65]}')
        text=text.replace(before,after)
    if bundle=='common':
        import runpy
        text=runpy.run_path(str(root/'guest_create.py'))['transform'](text,root)
    if bundle=='network':
        import runpy
        text=runpy.run_path(str(root/'network_site.py'))['transform'](text,root)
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
     'e.routerClient.list(t),n(76).getOriginEndpoint("nova")&&n(76).getOriginEndpoint("glance")?e.skylineExtensionClient.servers():{servers:[]},e.portClient.list(t)'),
    ('this.endpoints=n,this.updateUserRoles(e),this.setKeystoneToken(e)',
     'this.endpoints=n,this.setKeystoneToken(e);return this.updateUserRoles(e)'),
    ('getNeutronExtensions(){var e=this;', 'getNeutronExtensions(){if(!this.endpoints.neutron){this.neutronExtensions=[];return}var e=this;'),
    ('redirect:{from:"/",to:"/base/overview",exact:!0}', 'redirect:{from:"/",to:"'+home+'",exact:!0}'),
])

# Keep both authorized scope routes in the route map. Only the preferred
# entry appears in the sidebar. Scope changes never change the user's roles.
network_menu = '''
get originMenu(){
    const ep=this.rootStore.endpoints;
    if(!this.isUserCenterPage&&ep.ironic){
        const adminUI=!!this.hasAdminPageRole;
        const admin=adminUI?(0,j.default)(N.default.t):[];
        const projects=(0,A.default)(N.default.t);
        const section=(items,key)=>items.find(item=>item.key===key);
        const projectCompute=section(projects,"compute");
        const adminCompute=section(admin,"computeAdmin");
        const projectNetwork=section(projects,"/network");
        const adminNetwork=section(admin,"/networkAdmin");
        const leaf=(group,key,name)=>{
            // In the pinned wheel both port lists use "port".
            const original=section(group.children,key==="portAdmin"?"port":key);
            const item={...original,key,name};
            if(key==="baremetalNodeAdmin"){
                const names={baremetalNodeDetailAdmin:"物理服务器详情",
                    baremetalNodeCreateAdmin:"登记物理服务器",baremetalNodeEditAdmin:"编辑物理服务器"};
                item.children=original.children.map(child=>({...child,name:names[child.key]||child.name}));
            }
            if(key==="instance")item.children=original.children.filter(child=>child.key!=="ironicCreate");
            return item;
        };
        // Do not set native hidden: the 8.0.0 router drops hidden paths.
        const paired=(project,global,preferAdmin)=>{
            if(!global)return [project];
            const selected=preferAdmin?global:project,alternate=preferAdmin?project:global;
            return [
                {...selected,scopeLink:alternate.path,scopeLabel:preferAdmin?"切换至当前项目":"查看全部项目"},
                {...alternate,sidebarAlias:selected.key,scopeLink:selected.path,
                    scopeLabel:preferAdmin?"查看全部项目":"切换至当前项目"}
            ];
        };
        const sections=[];
        const hasCompute=ep.nova&&ep.glance;
        const showECS=''' + ecs_sidebar + ''';
        if(adminUI){
            const infrastructure=[leaf(adminCompute,"baremetalNodeAdmin","物理服务器")];
            if(hasCompute){
                // Keep authorized deep links even when the VM sidebar is disabled.
                infrastructure.push(
                    {...leaf(adminCompute,"hypervisorAdmin","计算节点"),sidebarHidden:!showECS},
                    {...leaf(adminCompute,"aggregateAdmin","主机聚合"),sidebarHidden:!showECS}
                );
            }
            sections.push(section(admin,"overviewAdmin"),{
                ...adminCompute,name:"基础设施",path:"/compute-admin",
                icon:section(admin,"storageAdmin").icon,children:infrastructure
            });
        }
        if(hasCompute){
            const vm=(key,name,preferAdmin=true)=>paired(
                leaf(projectCompute,key,name),adminUI&&leaf(adminCompute,key+"Admin",name),preferAdmin);
            const guests=[...vm("instance","云主机 ECS"),
                {key:"baremetalInstance",path:"/compute/baremetal-instance",name:"裸金属实例 BMS",level:1},
                leaf(projectCompute,"keypair","SSH 密钥对"),
                ...vm("serverGroup","云主机组",false)];
            sections.push({...projectCompute,sidebarHidden:!showECS,name:"计算服务",children:guests},{
                ...projectCompute,sidebarHidden:!''' + vm_navigation + ''',key:"vmCatalog",name:"镜像与规格",path:"/compute-catalog",
                icon:section(projects,"storage").icon,
                children:[...vm("image","镜像模板"),...vm("flavor","资源规格"),
                    ...vm("instanceSnapshot","云主机快照")]
            });
        }
        if(ep.neutron){
            const net=(key,name)=>paired(leaf(projectNetwork,key,name),
                adminUI&&leaf(adminNetwork,key+"Admin",name),false);
            const children=[leaf(projectNetwork,"network","VPC 网络与子网"),
                ...net("securityGroup","安全组"),...net("router","路由器"),
                ...net("fip","弹性 IP"),...net("port","端口"),
                leaf(projectNetwork,"networkTopo","网络拓扑")];
            if(adminUI)children.push(leaf(adminNetwork,"networkAdmin","提供商网络"));
            sections.push({...projectNetwork,name:"网络管理",children});
        }
        if(adminUI){
            // A top-level leaf needs hasChildren:false to survive Skyline's menu filter.
            sections.push(section(admin,"/identity"),{
                ...section(admin,"overviewAdmin"),key:"systemHealthAdmin",name:"系统健康",
                path:"/base/system-health-admin",icon:section(admin,"/monitorCenterAdmin").icon
            });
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
    # Reuse the stock policy/state evaluation for both list and detail actions.
    ('isFirstAction:!0}))}var N=0,S=0,E=null;',
     'isFirstAction:!0}));if(b.action.renderNovaActions)p=b.action.renderNovaActions(I.default,w.default,l,y)}var N=0,S=0,E=null;'),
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
     network_menu+'return this.isUserCenterPage?'),
    ('"renderMenuItem",(e=>{var t,{collapsed:a,hover:n}=this.state;',
     '"renderMenuItem",(e=>{if(e.sidebarAlias||e.sidebarHidden)return null;var t,{collapsed:a,hover:n}=this.state;'),
    ('e.length>=2?[e[1].key]:[])),this.state={collapsed:!1,hover:!1,openKeys:[]}',
     'e.length>=2?[e[1].sidebarAlias||e[1].key]:[])),this.state={collapsed:!1,hover:!1,openKeys:[]}'),
    ('className:k.default["breadcrumb-item"]},e.name):h.default.createElement(c.default.Item,',
     'className:k.default["breadcrumb-item"]},e.name,e.scopeLink&&h.default.createElement(m.Link,'
     '{to:e.scopeLink,style:{marginLeft:16,color:"#0a63cf",fontSize:12}},e.scopeLabel)):h.default.createElement(c.default.Item,'),
    # The stock console link redirects to the project network list on this site.
    # Keep one role-appropriate way out of the separate personal-center layout.
    ('renderConsole(){return this.isAdminPage||this.isUserCenterPage?',
     '''renderConsole(){
        const {endpoints,hasAdminPageRole}=this.props.rootStore;
        if(endpoints.ironic){
            if(!this.isUserCenterPage||hasAdminPageRole||!endpoints.neutron)return null;
            return c.default.createElement(d.default,{type:"link",href:"/network/networks",
                className:h.default["single-link"]},"返回网络管理");
        }
        if(this.isAdminPage&&!endpoints.nova)return null;
        return this.isAdminPage||this.isUserCenterPage?'''),
    ('t("Administrator"))}renderExtra(){',
     'this.isUserCenterPage&&this.props.rootStore.endpoints.ironic?"返回首页":t("Administrator"))}renderExtra(){'),
])

# Retain Skyline's admin route, menu and role guard. Replace its cloud-only overview.
dashboard=(root/'dashboard.js').read_text().strip()
system_health=(root/'system-health.js').read_text().strip()
admin_overview_route='{path:"".concat(t,"/overview-admin"),component:g.default,exact:!0}'
configure('base', [
    (admin_overview_route, admin_overview_route+
     ',{path:"".concat(t,"/system-health-admin"),component:('+system_health+')(D(0)),exact:!0}'),
    ('path:"".concat(t,"/overview"),component:T.default,exact:!0',
     'path:"".concat(t,"/overview"),redirect:{from:"/base/overview",to:"/network/networks",exact:!0}'),
    ('g=e(D(2015)),t="/base"', 'g={default:('+dashboard+')(D(0),D(201).Link,'+vm_navigation+')},t="/base"'),
])
(target/'baremetal-dashboard.css').write_bytes(b'\n'.join((root/file).read_bytes() for file in
    ('dashboard.css','skyline-power-history.css','skyline-help.css','nova-actions.css','guest-login.css','network-site.css','vm-capacity.css','system-health.css','physical-servers.css','bms.css')))


# Follow the authenticated service catalog. Keep stock policy checks.
configure('common', [
    # Explicitly keep whole-machine flavors and opt-in images out of ECS.
    ('a.isBareMetalFlavor=e=>{var{extra_specs:t={}}=e.originData||e||{};return z(t[":architecture"])||"required"===t["trait:CUSTOM_GOLD"]};',
     'a.isBareMetalFlavor=e=>{var{extra_specs:t={}}=e.originData||e||{};return z(t[":architecture"])||"required"===t["trait:CUSTOM_GOLD"]||'
     '(Object.keys(t).some(k=>k.startsWith("resources:CUSTOM_")&&String(t[k])==="1")&&["VCPU","MEMORY_MB","DISK_GB"].every(k=>String(t["resources:"+k])==="0"))};'),
    ('(t=>!!(0,M.canImageCreateInstance)(t)&&(e?(0,M.getImageOS)(t)===e:t))',
     '(t=>String(t?.bms_image??t?.originData?.bms_image).toLowerCase()!=="true"&&!!(0,M.canImageCreateInstance)(t)&&(e?(0,M.getImageOS)(t)===e:t))'),
    ('renderExtra(){return null}renderFooterLeft(){var{data:e}=this.state,{count:a=1,source:{value:r}={}}=e,',
     'renderExtra(){return window.siteVmCapacity?.hint(R.default,this.state.data,this.enableCinder,this.props.rootStore?.projectName)||null}renderFooterLeft(){var{data:e}=this.state,{count:a=1,source:{value:r}={}}=e,'),
    # The same columns appear in the catalog and the flavor picker.
    ('{title:t("Internal Network Bandwidth(Gbps)"),dataIndex:"quota:vif_outbound_average",',
     '{title:"系统盘 (GiB)",dataIndex:"disk",isHideable:!0,render:v=>v===0?"随镜像":v??"—"},'
     '{title:t("Internal Network Bandwidth(Gbps)"),dataIndex:"quota:vif_outbound_average",'),
    # Keep the upstream Cinder-dependent Ironic wizard hidden. BMS has its own route.
    ('a.canCreateIronicByEndpoint=()=>(0,I.ironicOriginEndpoint)();',
     'a.canCreateIronicByEndpoint=()=>false;'),
    # The 8.0.0 wizard already supports imageRef but unconditionally fetches
    # volume quotas on mount. Local-disk instances need only the Nova quotas.
    ('e.projectStore.fetchProjectNovaQuota(),e.projectStore.fetchProjectCinderQuota()',
     'e.projectStore.fetchProjectNovaQuota(),e.enableCinder?e.projectStore.fetchProjectCinderQuota():null'),
    ('y=this.getServerGroupQuota(),b=[o,c,f,g,v];',
     'y=this.getServerGroupQuota(),b=this.enableCinder?[o,c,f,g,v]:[o,c,f];'),
    # Mark only the shared operation column, keeping ordinary cells and
    # their table layout intact.
    ('{title:t("Action"),key:"operation",width:150,render:',
     '{title:t("Action"),key:"operation",className:this.itemActions.firstAction?.prototype?.renderNovaActions?"sl-row-actions sl-vm-ops":"sl-row-actions",width:this.itemActions.firstAction?.prototype?.renderNovaActions?(window.siteWebSSHEnabled===true?"clamp(236px,17vw,282px)":"clamp(174px,13.2vw,220px)"):150,render:'),
    ('render:(e,t,a)=>L.default.createElement(X.default,{isAdminPage:s,actions:this.itemActions,',
     'render:(e,t,a)=>t?.uuid&&t.provision_state&&t.extra?.nova_managed===true?'
     'L.default.createElement("a",{href:"/compute/baremetal-instance",title:"由 Nova 统一管理"},"裸金属实例 →"):'
     'L.default.createElement(X.default,{isAdminPage:s,actions:this.itemActions,'),
    # Hold the port selection until Neutron has returned router interfaces.
    ('this.portStore=new T.PortStore,D.getCanReachSubnetIdsWithRouterIdInComponent.call(this,',
     'this.portStore=new T.PortStore,this.fipReachability=D.getCanReachSubnetIdsWithRouterIdInComponent.call(this,'),
    ('var{canReachSubnetIdsWithRouterId:a}=e.state,r=yield(0,R.getInterfaceWithReason)(t.selectedRows),n=(0,M.getPortsAndReasons)(r,a,!0)',
     'var a=yield e.fipReachability,r=yield(0,R.getInterfaceWithReason)(t.selectedRows),n=(0,M.getPortsAndReasons)(r,a,!0)'),
    ('(I,"allowed",(e=>m.default.resolve(""===e.device_id)))',
     '(I,"allowed",(e=>m.default.resolve(!!r(76).getOriginEndpoint("nova")&&""===e.device_id)))'),
    ('0===t.selectedRows.length)return e.setState({instanceFixedIPs:l,instanceLoading:!1}),h.default.resolve()',
     '0===t.selectedRows.length)return e.setState({instanceFixedIPs:[],instanceLoading:!1}),h.default.resolve()'),
    ('n=yield(0,R.getInterfaceWithReason)(r),{canReachSubnetIdsWithRouterId:i}=e.state,l=',
     'n=yield(0,R.getInterfaceWithReason)(r),i=yield e.fipReachability,l='),
    ('get resourceTypeMap(){return[{value:"instance",label:t("Instance")},{value:"port",label:t("Virtual Adapter")}]}',
     'get resourceTypeMap(){const port={value:"port",label:"网络端口"};return r(76).getOriginEndpoint("nova")&&r(76).getOriginEndpoint("glance")?[{value:"instance",label:t("Instance")},port]:[port]}'),
    ('return{floatingIp:e,resourceType:"instance"}}get portDeviceOwner()',
     'return{floatingIp:e,resourceType:this.resourceTypeMap[0].value}}get portDeviceOwner()'),
    ('var{resourceType:e="instance",instanceFixedIPs:a,instanceLoading:r}=this.state',
     'var{resourceType:e=this.resourceTypeMap[0].value,instanceFixedIPs:a,instanceLoading:r}=this.state'),
    ('{description:t,qos_policy_id:a.selectedRowKeys.length?a.selectedRowKeys[0]:null}',
     '{description:t,...(this.qosEndpoint?{qos_policy_id:a?.selectedRowKeys?.[0]||null}:{})}'),
])

# OVN supplies tenant DHCP. The provider network needs a separately configured
# uplink. Let Neutron assign Geneve VNIs.
configure('network', [
    # Site: load network graph before router edges
    ('E.default.createElement(R.default,{primaryActions:[q.default]},t("Create Instance")),',
     'this.enableNova&&E.default.createElement(R.default,{primaryActions:[q.default]},t("Create Instance")),'),
    (',E.default.createElement(S.default,{onChange:()=>this.onCheckChange(),checked:i},t("Show Instance"))',
     ',this.enableNova&&E.default.createElement(S.default,{onChange:()=>this.onCheckChange(),checked:i},t("Show Instance"))'),
    ('onClick:()=>this.updateGraph(),icon:E.default.createElement(x.default,null)',
     'disabled:r,onClick:()=>this.updateGraph(),icon:E.default.createElement(x.default,null)'),
    ('componentDidMount(){}get topoInfo(){return this.store.topology}',
     'get enableNova(){const ep=this.props.rootStore?.endpoints;return !!(ep?.nova&&ep.glance)}componentDidMount(){this.initTopo()}componentWillUnmount(){this.disposed=true;if(K){K.destroy();K=null}}get topoInfo(){return this.store.topology}'),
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
fleet_view=(root/'physical-servers.js').read_text()
fleet_ports=(root/'physical-ports.js').read_text()
# Ironic root_device can be a nested mapping. React needs display strings.
def safe_fields(title):
    original='render:()=>a[e]})));return{title:t("'+title+'")'
    replacement='render:()=>typeof a[e]==="object"?JSON.stringify(a[e]):String(a[e]??"—")})));return{title:t("'+title+'")'
    return original, replacement

nova_action=(root/'nova-actions.js').read_text()
bms_page=(root/'bms.js').read_text().strip()
bms_api=(root/'bms-api.js').read_text().strip()
configure('compute', [
    ('{path:"".concat(P,"/ironic-instance/create"),component:p.default,exact:!0}',
     '{path:"".concat(P,"/baremetal-instance"),component:('+bms_page+')(a(0),a(201).Link,('+bms_api+')()),exact:!0}'),
    # Preserve the stock pagination markers while skipping BMS rows in the ECS list.
    ('class z extends w.default{constructor(){super(...arguments),(0,M.default)(this,"updateFetchParamsByPage"',
     (root/'ecs-store.js').read_text()+'\nclass z extends w.default{constructor(){super(...arguments),(0,M.default)(this,"updateFetchParamsByPage"'),
    ('this.store=new C.ServerStore:this.store=C.default,this.downloadStore=new C.ServerStore',
     'this.store=new C.ServerStore:this.store=new EcsStore,this.downloadStore=new EcsStore'),
    ('(0,l.default)(this,"policy","baremetal:node:delete"),(0,l.default)(this,"getItemId",(e=>e.uuid)),(0,l.default)(this,"allowedCheckFunc",(()=>!0)),(0,l.default)(this,"onSubmit",(e=>{var{uuid:t}=e;return s.default.delete({id:t})',
     '(0,l.default)(this,"policy","baremetal:node:delete"),(0,l.default)(this,"getItemId",(e=>e.uuid)),(0,l.default)(this,"allowedCheckFunc",(e=>!e?.extra?.nova_managed)),(0,l.default)(this,"onSubmit",(e=>{var{uuid:t}=e;if(e.extra?.nova_managed)throw Error("请通过裸金属实例入口操作");return s.default.delete({id:t})'),
    # Change only the physical node list. 1.65+ exposes the Ironic lessee field.
    ('var k=(f=class extends C.default{constructor(){super(...arguments),(0,I.default)(this,"bootDevice"',
     fleet_ports+'\nvar k=(f=class extends C.default{constructor(){super(...arguments),(0,I.default)(this,"bootDevice"'),
    (snippet(1225,'listDidFetch(e){var t=this;', 'changeProvision(e,t){'),
     'listFetchByClient(params){return this.client.listDetail(params,{headers:{"X-Openstack-Ironic-Api-Version":"1.81"}})}'
     'listDidFetch(items){return enrichPhysicalNodes(items,this.portClient)}'),
    (snippet(3672,'class h extends u.default{constructor(){super(...arguments),','(0,o.default)(this,"updateFetchParams"'),
     fleet_view+'\nconst fleet=physicalServers(r(0),r(201).Link,r(1271).default.Text,c);'
     'class h extends u.default{get className(){return "pf-list"}'
     'renderHeader(){return fleet.header(this.list)}get tableWidth(){return 1090}'
     'getTableHeight(){return Math.max(212,super.getTableHeight()-(document.getElementById("pf-overview")?.offsetHeight||179)-18)}'
     'constructor(){super(...arguments);this.getColumns=fleet.columns;'),
    ('init(){this.store=d.default}get policy(){return"baremetal:node:get"}',
     'init(){const PhysicalStore=physicalStore(r(1225).IronicStore);'
     'this.store=new PhysicalStore();this.downloadStore=new PhysicalStore()}get policy(){return"baremetal:node:get"}'),
    ('get actionConfigs(){return m.default}get searchFilters(){return[{label:t("Name"),name:"name"},{label:t("Power State")',
     'getCheckboxProps(node){return {disabled:!!node.extra?.nova_managed,name:node.name}}'
     'get actionConfigs(){return m.default}get searchFilters(){return[{label:"设备名称",name:"name"},{label:"SN",name:"fleetSerial"},{label:t("Power State")'),
    ('(z,"title",t("Create Node"))','(z,"title","登记物理服务器")'),
    ('get title(){return t("Delete Node")}get name(){return t("Delete Node")}get isDanger(){return!0}get buttonText(){return t("Delete")}get actionName(){return t("Delete Node")}',
     'get title(){return "移除设备登记"}get name(){return "移除设备登记"}get isDanger(){return!0}get buttonText(){return "移除登记"}get actionName(){return "移除设备登记"}'),
    # Keep the existing Nova resource helpers, remote-console client and i18n.
    (snippet(3522,'class m extends u.ConfirmAction{','},3523:function'),
     nova_action+'\na.default=novaAction(u.ConfirmAction,c,d.default,r(1228).default,p)'),
    # Admin creation opens the project wizard under its original create policies.
    ('},batchActions:q,primaryActions:[]},batchActions:q,batchActionsForIronic:K,',
     '},batchActions:q,primaryActions:[{id:"instance-create",actionType:"link",'
     'title:t("Create Instance"),buttonType:"primary",buttonText:r(0).createElement("span",{title:"在当前登录项目中创建云主机"},t("Create Instance")),'
     'policy:f.default.policy||["os_compute_api:servers:create","os_compute_api:os-availability-zone:list"],'
     'path:"/compute/instance/create",allowed:()=>Promise.resolve(true)}]},batchActions:q,batchActionsForIronic:K,'),
    ('D(D({},k.default.adminActions),{},{batchActions:e}):this.inFlavorDetailPage?',
     'D(D({},k.default.adminActions),{},{batchActions:e,...(this.inDetailPage?{primaryActions:[]}:{})}):this.inFlavorDetailPage?'),
    (snippet(1332,'getColumns(){var e=[{title:t("ID/Name")','{title:t("Host"),dataIndex:"host"'),
     'getColumns(){const vm=r(3522).default,identity=(name,id,to)=>vm.identityCell(I.default,r(201).Link,r(1271).default.Text,name,id,to);'
     'var e=[{title:"云主机 / ID",dataIndex:"name",sortKey:"display_name",'
     'render:(name,row)=>identity(name,row.id,this.getRoutePath("instanceDetail",{id:row.id}))},'
     '{title:"项目 / ID",dataIndex:"project_name",isHideable:!0,hidden:!this.isAdminPage,sortKey:"project_id",'
     'render:(name,row)=>identity(name,row.project_id,r(140).default.hasAdminRole&&row.project_id?this.getRoutePath("projectDetail",{id:row.project_id}):null)},'),
    ('}];return this.inFlavorDetailPage?(0,_.default)(e).call(e,',
     '}];vm.layout(e);return this.inFlavorDetailPage?(0,_.default)(e).call(e,'),
    ('{title:t("Host"),dataIndex:"host",isHideable:!0,hidden:!this.isAdminPage}',
     '{title:"宿主机",dataIndex:"host",isHideable:!0,width:116,sorter:!1,'
     'render:(_,item)=>r(3522).default.host(item),stringify:(_,item)=>r(3522).default.host(item)}'),
    (snippet(1332,'{title:t("Flavor"),dataIndex:"flavor",','{title:t("Status"),dataIndex:"status"'),
     '{title:"规格",dataIndex:"flavor",width:204,sorter:!1,isHideable:!0,'
     'render:(_,item)=>r(3522).default.specCell(I.default,item),stringify:(_,item)=>r(3522).default.format(item)},'),
    ('{title:t("Host"),dataIndex:"OS-EXT-SRV-ATTR:host"}',
     '{title:"宿主机",dataIndex:"OS-EXT-SRV-ATTR:host",render:(_,item)=>r(3522).default.host(item)},'
     '{title:"规格",dataIndex:"flavor",render:(_,item)=>r(3522).default.format(item)}'),
    ('getActionData(){return this.detailData.itemInList||{}}',
     'getActionData(){const item=this.detailData;return item.itemInList || '
     '(item.id?{...item,flavor_info:item.flavor,vm_state:item["OS-EXT-STS:vm_state"]}:{});}'),
    ('{extra_specs:a={}}=e,r=[{label:t("Flavor Name"),content:e.original_name},{label:t("RAM"),content:"".concat(e.ram/1024," GiB")},{label:t("VCPUs"),content:e.vcpus}]',
     '{extra_specs:a={}}=e,spec=novaFlavor(this.detailData),r=[{label:"规格名称",content:spec.name},'
     '{label:"vCPU",content:spec.cpu},{label:"内存",content:spec.ram},{label:"系统盘",content:spec.disk}]'),
    ('a.default=a.BaseDetail=void 0;var l=n(r(562)),o=n(r(57)),s=n(r(27)),u=n(r(33)),',
     'a.default=a.BaseDetail=void 0;const novaFlavor=r(3522).default.flavor;var l=n(r(562)),o=n(r(57)),s=n(r(27)),u=n(r(33)),'),
    # A local instance has no Cinder volume list or volume snapshot quota.
    ('componentDidMount(){this.fetchVolumes(),this.fetchInterfaces(),this.detailData.server_groups[0]&&this.fetchSeverGroup()}',
     'componentDidMount(){this.props.rootStore.checkEndpoint("cinder")&&this.fetchVolumes(),this.fetchInterfaces(),this.detailData.server_groups?.[0]&&this.fetchSeverGroup()}'),
    ('var t=[P.default.fetchProjectCinderQuota(),e.isBootFromVolume?e.volumeStore.fetchList({serverId:e.item.id}):null]',
     'var t=e.isBootFromVolume?[P.default.fetchProjectCinderQuota(),e.volumeStore.fetchList({serverId:e.item.id})]:[{},null]'),
    ('a.powerState=f;var p={enroll:', 'a.powerState=f;\n'+power_status+'\nvar p={enroll:'),
    ('get actionConfigs(){return p.default}get detailInfos(){return[{title:t("Node Name")',
     'componentDidMount(){super.componentDidMount();this.powerWatch=u.watchNodePower(this)}'
     'componentDidUpdate(prev){super.componentDidUpdate(prev);this.powerWatch?.sync()}'
     'componentWillUnmount(){this.powerWatch?.stop();super.componentWillUnmount?.()}'
     'renderActions(){return this.detailData?.extra?.nova_managed?r(0).createElement(r(201).Link,{to:"/compute/baremetal-instance"},"由 Nova 管理 · 裸金属实例 →"):super.renderActions()}'
     'get className(){return "bm-node-detail"}get actionConfigs(){return p.default}get detailInfos(){return[{title:t("Node Name")'),
    ('dataIndex:"power_state",valueMap:u.powerState','dataIndex:"power_state",render:(value,node)=>u.powerBadge(value,node,"header")'),
    ('dataIndex:"provision_state",valueMap:u.provisioningState',
     'dataIndex:"provision_state",render:(value,node)=>u.provisionLabel(value,node,false)'),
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
    ('{title:t("Ironic Instance Name"),dataIndex:"instance_info.display_name"}',
     '{title:"SN",dataIndex:"extra.hardware_inventory.serial_number"}'),
    safe_fields('Properties'),
    safe_fields('Driver Info'),
    ('var e,{driver_info:a={}}=this.detailData||{},r=',
     'var e,{driver_info:raw={}}=this.detailData||{},a=Object.fromEntries(Object.entries(raw).filter(([key])=>!/password|secret|token|private_key/i.test(key))),r='),
    ('[r.getBootDevice(t),r.client.states.list(t)', '[e.provision_state==="enroll"?null:r.getBootDevice(t),r.client.states.list(t)'),
    ('get leftCards(){return[this.baseInfoCard,this.driverCard,this.bootDeviceCard,',
     inventory_card+'get leftCards(){return[this.inventoryCard,this.baseInfoCard,this.driverCard,this.bootDeviceCard,'),
    (snippet(1406,'class z extends A.StepAction{','a.Create=z,'),node_form),
    (snippet(3673,'class f extends u.ModalAction{','a.ManageState=f,'),state_form),
    ('(f,"allowed",(e=>(0,d.canChangeStatus)(e)))','(f,"allowed",(e=>!e.extra?.nova_managed&&!!transitions[e.provision_state]))'),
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
log_script=(root/'vm-capacity.js').read_text()+'\n'+(root/'guest-login.js').read_text()+'\n'+(root/'online-logs.js').read_text()+'\n'+(root/'log-entry.js').read_text()
# The terminal and its entry point require a matching explicitly enabled API.
import shutil
if os.getenv("SKYLINE_WEBSSH_ENABLED") == "1":
    terminal = root / 'webssh'
    if any(f.is_symlink() for f in terminal.rglob('*')):
        raise RuntimeError('Unexpected terminal asset symlink')
    files = ('index.html', 'terminal.js', 'terminal.css', 'vendor/xterm.js',
             'vendor/xterm.css', 'vendor/addon-fit.js', 'vendor/LICENSE-xterm.txt',
             'vendor/LICENSE-addon-fit.txt', 'vendor/VERSIONS.txt')
    for rel in files:
        dest = target / 'webssh' / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(terminal / rel, dest)
    log_script = 'window.siteWebSSHEnabled=true;\n' + log_script
(target/'baremetal-events.js').write_text(log_script)
index=index.replace('</body>','<script defer src="/baremetal-events.js"></script></body>')
(target/'index.html').write_text(index.replace('<title>Cloud</title>','<title>OpenStack Skyline · 算力管理</title>'))
