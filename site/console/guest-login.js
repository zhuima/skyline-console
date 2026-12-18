// Site login helper. No credentials in the list, browser storage or console URL.
(()=>{
  'use strict';
  const base='/api/openstack/skyline/api/v1';
  const el=(name, cls, text)=>{
    const node=document.createElement(name);
    if(cls)node.className=cls;
    if(text!=null)node.textContent=text;
    return node;
  };
  const button=(label,fn,cls='')=>{
    const b=el('button',cls,label);
    b.type='button'; b.onclick=fn; return b;
  };
  const request=async(path,opts)=>{
    const r=await fetch(path,{credentials:'same-origin',cache:'no-store',redirect:'error',...opts});
    if(!r.ok)throw Error(String(r.status));
    return r.json();
  };
  let closeLast;
  function open(vm){
    if (!/^[0-9a-f-]{36}$/i.test(vm?.id))throw Error('Missing instance ID');
    closeLast?.();
    const modal=el('dialog','vm-login');
    modal.setAttribute('aria-labelledby','vm-login-title');
    const head=el('header'), title=el('h2','', '登录信息'),close=button('×',()=>modal.close(),'vm-close');
    title.id='vm-login-title';close.setAttribute('aria-label','关闭登录信息');
    head.append(title,close);
    const main=el('div','vm-account'), summary=el('section','vm-summary');
    const ip=vm.addresses?.filter(x=>typeof x==='string' && /^[a-f0-9.:]+$/i.test(x)).find(x=>x.includes('.'))||vm.addresses?.[0]||'';
    const name=el('strong','',vm.name||vm.id);
    summary.append(name,el('span','',[vm.host&&'宿主机 '+vm.host,ip&&'内网 IP '+ip].filter(Boolean).join('   ·   ')));
    const fields=el('div','vm-fields'), msg=el('div','vm-msg','正在核对登录方式…');
    const actions=el('footer'), live=el('span','vm-live');live.setAttribute('role','status');
    actions.append(live,button('关闭',()=>modal.close(),'vm-primary'));
    main.append(summary, fields, msg);
    modal.append(head,main,actions);
    const ctrl=new AbortController(), signal=ctrl.signal;
    let timer, encoded, revealField, showButton, copyButton;
    const hide=()=>{
      if(revealField)revealField.value='';
      if(showButton)showButton.textContent='查看初始密码';
      if(copyButton)copyButton.hidden=true;
      clearTimeout(timer);
    };
    function dispose(){
      hide();ctrl.abort();encoded=null;modal.remove();
      window.removeEventListener('pagehide',dispose);
      window.removeEventListener('popstate',dispose);
      window.removeEventListener('hashchange',dispose);
      if(closeLast===dispose)closeLast=null;
    }
    window.addEventListener('pagehide',dispose);window.addEventListener('popstate',dispose);
    window.addEventListener('hashchange',dispose);
    modal.onclose=dispose;closeLast=dispose;
    modal.addEventListener('click',e=>{ if(e.target===modal)modal.close(); });
    document.body.append(modal);modal.showModal();close.focus();
    const copy=async value=>{
      try{await navigator.clipboard.writeText(value);live.textContent='已复制到剪贴板';}
      catch{live.textContent='浏览器未允许复制，请手动选择复制。';}
    };
    function add(label,value,canCopy=false){
      const line=el('div','vm-line');
      line.append(el('span','vm-label',label));
      if(typeof value==='string')line.append(el('span','vm-value',value));
      else line.append(value);
      if(canCopy)line.append(button('复制',()=>copy(value),'vm-plain'));
      fields.append(line);return line;
    }
    function initSecret(url){
      revealField=el('input','vm-reveal');revealField.readOnly=true;
      revealField.setAttribute('autocomplete','off');revealField.setAttribute('aria-label','初始密码');
      revealField.placeholder='••••••••••••••••';
      showButton=button('查看初始密码',async ()=>{
        if(revealField.value){hide();live.textContent='';return;}
        showButton.disabled=true;live.textContent='正在核验当前项目和权限…';
        try{
          const reply=await request(url+'/initial',{signal,method:'POST',headers:{...encoded,'X-Skyline-Action':'show-initial'}});
          if(!reply?.initial_password||signal.aborted)return;
          revealField.value=reply.initial_password;
          copyButton.hidden=false;showButton.textContent='隐藏';
          live.textContent='30 秒后自动隐藏';
          timer=setTimeout(()=>{hide();live.textContent='密码已隐藏';},30000);
        }catch{live.textContent='无法读取初始密码，请确认账号和项目权限。';}
        finally{showButton.disabled=false;}
      },'vm-plain');
      copyButton=button('复制',()=>copy(revealField.value),'vm-plain');copyButton.hidden=true;
      add('控制台密码',revealField).append(showButton,copyButton);
    }
    (async()=>{
      const profile=await request(base+'/profile',{signal});
      if(!profile.keystone_token)throw Error('no session');
      encoded={'X-Auth-Token':profile.keystone_token};
      const url=base+'/compute/guest-login/'+vm.id;
      const nova=profile.endpoints?.nova;
      const [login,detail]=await Promise.all([
        request(url,{headers:encoded,signal}).catch(()=>null),
        /^\/api\/openstack\/[a-z\d_.-]+\/nova$/i.test(nova||'')?
          request(nova+'/v2.1/servers/'+vm.id,{headers:{...encoded,'OpenStack-API-Version':'compute 2.79'},signal}).catch(()=>null):null
      ]);
      if(signal.aborted)return;
      const data=detail?.server;
      const imageID=data?.image?.id;
      let image;
      const glance=profile.endpoints?.glance;
      if(/^[a-f0-9-]{36}$/i.test(imageID||'') && /^\/api\/openstack\/[a-z\d_.-]+\/glance$/i.test(glance||''))
        image=await request(glance+'/v2/images/'+imageID,{headers:encoded,signal}).catch(()=>null);
      if(signal.aborted)return;
      const key=data?data.key_name:vm.keyName;
      const ubuntu=image?.os_distro?.toLowerCase()==='ubuntu';
      const user=login?.username||image?.os_admin_user||(ubuntu?'ubuntu':null);
      const addr=ip||Object.values(data?.addresses||{}).flat().find(v=>v.version===4&&v['OS-EXT-IPS:type']==='fixed')?.addr;
      const host=vm.host||data?.['OS-EXT-SRV-ATTR:host'];
      summary.lastChild.textContent=[host&&'宿主机 '+host,addr&&'内网 IP '+addr].filter(Boolean).join('   ·   ');
      if(image?.name||vm.imageName)add('系统镜像',image?.name||vm.imageName);
      add('系统账号',user||'请查看镜像的默认用户',!!user);
      if(login?.initial)initSecret(url);
      if(key)add('SSH 密钥对',key);
      if(user&&key&&/^[a-z_][a-z0-9_-]*$/i.test(user)&&/^[0-9a-f:.]+$/i.test(addr||''))add('内网 SSH','ssh '+user+'@'+addr,true);
      msg.textContent=login?.initial?'在控制台输入系统账号，回车后再输入密码。可使用「粘贴输入 → 密码」发送，随后按回车。这里仅显示初始密码，若已改密请使用新密码。':
        key?'使用匹配的私钥从可达内网登录。只选密钥对创建时，向导不会设置控制台密码。':
        '如创建时选择了密码，请用当时保存的密码登录控制台。平台无法从系统中读回密码。';
      if(!login)live.textContent='未能核验初始密码记录';
    })().catch(()=>{if(!signal.aborted)msg.textContent='登录信息加载失败，请重新登录后重试。';});
  }
  window.skylineGuestLogin={open};
})();
