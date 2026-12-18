"""Neutron project network shortcuts for Skyline Console 8.0.0."""
from pathlib import Path


# Extend only the Network list. Keep the original tabs, filters, policy-checked
# create/edit actions and network/subnet stores. No cross-project requests.
_PROJECT_NETWORK = r'''
renderHeader() {
  if (this.isAdminPage || !this.props.rootStore?.endpoints?.neutron) return null;
  const h = r(0).createElement;
  const destinations = [
    ["router", "路由器"],
    ["securityGroup", "安全组"],
    ["networkTopo", "网络拓扑"]
  ].filter(([key]) => this.getRoutePath(key) !== "/");
  return h("div", {className:"sl-network-guide"},
    h("div", {className:"sl-network-intro"},
      h("strong", null, "Neutron 网络"),
      h("span", null, "配置 VPC 时，先创建网络和子网，跨网段互通时按需接入路由器。")),
    destinations.length ? h("nav", {"aria-label":"项目网络配置"},
      destinations.map(([key, title]) =>
        h("span", {key}, this.getLinkRender(key, title)))) : null);
}
getColumns(){var e=(0,_.networkColumns)(this);
  if (!this.isAdminPage && this.props.rootStore?.endpoints?.neutron) {
    const column = e.find(item => item.dataIndex === "subnets");
    if (column) {
      // The stock count opens a CIDR popover. Keep it and add a direct link
      // to the actual subnet tab, including for networks with no subnets yet.
      const count = column.render;
      column.title = "子网";
      column.render = (value, row) => {
        const original = count(value, row);
        const params = {id:row.id}, query = {tab:"subnets"};
        if (!row.id || this.getRoutePath("networkDetail", params, query) === "/") return original;
        return r(0).createElement("span", {className:"sl-network-subnets"},
          original, this.getLinkRender("networkDetail", "查看子网", params, query));
      };
    }
  }
'''


def transform(source: str, root: Path) -> str:
    """Insert into the network list module, never shared list components."""
    anchor = 'getColumns(){var e=(0,_.networkColumns)(this);'
    if (
        source.count(anchor) != 1
        or 'key:"subnets",component:' not in source
        or 'className:"sl-network-guide"' in source
    ):
        raise RuntimeError("network: unexpected project network or subnet tab layout")
    return source.replace(anchor, _PROJECT_NETWORK, 1)
