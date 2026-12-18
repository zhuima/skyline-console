"""Ubuntu login options for the Skyline Console 8.0.0 Nova creation wizard."""
from pathlib import Path


# The image, system and confirmation steps use the same test. Do not infer the
# account for a snapshot, an existing volume, or an unrelated OS from its name.
_HELPERS = r'''
a.siteUbuntuImage = values => {
  if (values?.source?.value !== "image") return false;
  const row = values.image?.selectedRows?.[0];
  return String(row?.os_distro || row?.origin_data?.os_distro || "").toLowerCase() === "ubuntu";
};
a.siteUbuntuInit = async (pass, script) => {
  if (!pass || typeof pass !== "string" || guestBcrypt.truncates(pass)) throw new Error("Invalid password");
  const hashed = await guestBcrypt.hash(pass, 12);
  const config = "#cloud-config\n" + JSON.stringify({
    manage_etc_hosts: true,
    disable_root: true,
    ssh_pwauth: false,
    chpasswd: {expire: false, users: [{name: "ubuntu", type: "hash", password: hashed}]}
  }) + "\n";
  if (!script) return btoa(config);
  // Skyline 8 accepts a user-supplied ASCII shell script in Advanced Options.
  // Keep the original bytes in a separate MIME part, as cloud-init expects.
  const boundary = "====skyline_vm_init====";
  const part = (kind, body) => [
    "--" + boundary, "Content-Type: text/" + kind + "; charset=us-ascii",
    "Content-Transfer-Encoding: base64", "", btoa(body).match(/.{1,76}/g).join("\r\n")
  ].join("\r\n");
  return btoa([
    "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="' + boundary + '"', "",
    part("cloud-config", config), part("x-shellscript", script), "--" + boundary + "--", ""
  ].join("\r\n"));
};
'''

_CONTROLS = r'''
get guestUbuntu() { return A.siteUbuntuImage(this.props.context); }
get guestPasswordTools() {
  const h = _.default.createElement;
  const show = guestHint => this.setState({guestHint});
  const generate = () => {
    const form = this.formRef.current;
    try {
      // The pinned console accepts at most 16 characters. 64 symbols give
      // uniform sampling by masking, followed by rejection for complexity.
      const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
      let value;
      do {
        value = Array.from(window.crypto.getRandomValues(new Uint8Array(16)),
                           x => alphabet[x & 63]).join("");
      } while (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[_-]/.test(value));
      const fields = {password:value, confirmPassword:value};
      form.setFieldsValue(fields);
      this.onValuesChangeForm?.(fields, form.getFieldsValue());
      form.validateFields(["password", "confirmPassword"]).catch(() => {});
      show("已填入两次，请在创建前保存密码。");
    } catch { show("无法自动生成，请手动填写。"); }
  };
  const copy = async () => {
    const value = this.formRef.current?.getFieldValue("password");
    if (!value) return show("请先填写或生成密码。");
    try {
      await navigator.clipboard.writeText(value);
      show("密码已复制，请妥善保管。");
    } catch { show("浏览器未允许复制，请在密码框手动复制。"); }
  };
  const button = (label, onClick) => h("button", {
    type:"button", className:"ant-btn ant-btn-default ant-btn-sm", onClick
  }, label);
  return h("div", {style:{display:"flex", gap:8, alignItems:"center", flexWrap:"wrap", marginTop:5}},
    button("生成随机密码", generate), button("复制密码", copy),
    h("span", {role:"status"}, this.state.guestHint || "建议生成 16 位随机密码。"));
}
'''


def transform(source: str, root: Path) -> str:
    """Patch the common bundle once, failing closed on unexpected upstream edits."""
    def substitute(old: str, new: str) -> None:
        nonlocal source
        if source.count(old) != 1:
            raise RuntimeError(f"Nova wizard: expected one match for {old[:80]}")
        source = source.replace(old, new)

    # Module 1195, shared Nova utilities. Scope the UMD module to this closure.
    bcrypt = (root / "bcryptjs-3.0.3.js").read_text(encoding="utf-8")
    helpers = (
        "const guestBcrypt=((globalThis,define,exports,module)=>{\n" + bcrypt +
        "\nreturn globalThis.bcrypt;})({crypto:window.crypto});\n" + _HELPERS
    )
    anchor = 'a.getUserData=(e,t)=>'
    substitute(anchor, helpers + anchor)

    # Module 3489, system configuration. Non-Ubuntu fields retain their original
    # hints, validation, and image-provided os_admin_user.
    anchor = 'get loginUserName(){return this.sourceInfo&&this.sourceInfo.os_admin_user}'
    substitute(anchor, _CONTROLS +
               'get loginUserName(){return this.guestUbuntu?"ubuntu":this.sourceInfo&&this.sourceInfo.os_admin_user}')
    anchor = 'content:this.loginUserName||"-",extra:this.loginUserName?"":'
    substitute(anchor, 'content:this.loginUserName||"-",extra:this.guestUbuntu?'
               '(n?"使用 ubuntu 登录网页控制台。SSH 密码登录已关闭。":'
               '"使用 ubuntu 和所选密钥通过 SSH 登录。密钥方式不设置控制台密码。"):this.loginUserName?"":')
    anchor = 'otherRule:(0,P.getPasswordOtherRule)("password","instance")'
    substitute(anchor, '...(this.guestUbuntu&&n?{extra:this.guestPasswordTools,autoComplete:"new-password"}:{}),' + anchor)
    anchor = 'this,"onValuesChange",(e=>{(0,b.default)(e,"serverGroup")'
    substitute(anchor, 'this,"onValuesChange",(e=>{if(this.state.guestHint&&'
               '("password" in e||"confirmPassword" in e||"loginType" in e))this.setState({guestHint:""});'
               '(0,b.default)(e,"serverGroup")')

    # Late server group options must not erase a password the operator just entered.
    substitute('yield e.serverGroupStore.fetchList(),e.updateDefaultValue();var{servergroup:t}=e.locationParams',
               'yield e.serverGroupStore.fetchList(),e.guestUbuntu&&e.formRef.current?.getFieldValue("password")?e.forceUpdate():e.updateDefaultValue();var{servergroup:t}=e.locationParams')

    # Module 3485, review. Never copy a password to the confirmation page.
    anchor = '{label:t("Login Type"),value:this.getLoginType()},{label:t("Physical Node"),value:this.getPhysicalNode()}'
    substitute(anchor, '{label:t("Login Type"),value:this.getLoginType()},'
               '...(y.siteUbuntuImage(r)?[{label:t("Login Name"),value:r.loginType?.value==="password"?'
               '"ubuntu · 网页控制台":"ubuntu · SSH 密钥"}]:[]),'
               '{label:t("Physical Node"),value:this.getPhysicalNode()}')

    # Module 1253. Only the Ubuntu password branch gets a new initialization
    # payload. Keep request construction synchronous for other modes.
    anchor = '"keypair"===s.value?b.key_name=l.selectedRowKeys[0]:b.adminPass=o'
    substitute(anchor, '"keypair"===s.value?b.key_name=l.selectedRowKeys[0]:'
               'O.siteUbuntuImage(e)||(b.adminPass=o)')
    anchor = '(b.adminPass||p)&&(b.user_data=btoa((0,O.getUserData)(b.adminPass,p)));var _={server:b};'
    substitute(anchor, '!("password"===s.value&&O.siteUbuntuImage(e))&&' + anchor)
    anchor = '(_["OS-SCH-HNT:scheduler_hints"]={group:h.selectedRowKeys[0]}),_}}a.StepCreate=Y'
    substitute(anchor, '(_["OS-SCH-HNT:scheduler_hints"]={group:h.selectedRowKeys[0]}),'
               '"password"===s.value&&O.siteUbuntuImage(e)?'
               'O.siteUbuntuInit(o,p).then(encoded=>{b.user_data=encoded;return _}):_}}a.StepCreate=Y')
    anchor = 'this,"onOk",(()=>{var{data:e}=this.state;this.values=e;var a=this.getSubmitData(e);a?this.onSubmit(a).then('
    substitute(anchor, 'this,"onOk",(async()=>{if(this.guestCreating)return;this.guestCreating=true;'
               'try{var{data:e}=this.state;this.values=e;var a;'
               'const warning=await window.siteVmCapacity?.before(e,this.enableCinder);'
               'if(warning){V.default.error(warning);return}'
               'try{a=await this.getSubmitData(e)}catch{V.default.error("无法生成初始化配置，请检查密码和用户数据。");return}'
               'a?await this.onSubmit(a).then(')
    anchor = ')):V.default.errorWithDetail(null,this.errorText)}))}init(){this.store=F.default,this.projectStore=L.default'
    substitute(anchor, ')):V.default.errorWithDetail(null,this.errorText)}finally{this.guestCreating=false}'
               '}))}init(){this.store=F.default,this.projectStore=L.default')
    return source
