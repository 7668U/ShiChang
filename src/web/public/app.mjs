import {icon} from './icons.mjs';
import {reportMarkup} from './report-view.mjs';

const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const glyph=n=>'<span data-icon="'+n+'">'+icon(n)+'</span>';
const date=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const formatDate=v=>v&&Number.isFinite(+new Date(v))?date.format(new Date(v)):'';
const timeline=[
  ['login','确认登录','进入你指定的测试账号'],
  ['discovery','整理功能与计划','梳理入口，明确怎样验证'],
  ['execution','实际体验功能','按计划走完已选业务路径'],
  ['review','独立复核','核对页面结果与证据'],
  ['report','交付报告','整理发现、截图和改进建议']
];
const statuses={idle:'待启动',running:'进行中',done:'已归档',failed:'未完成',interrupted:'已中断'};
const avatar='<div class="avatar" aria-hidden="true"><img src="/mark.svg" alt="" width="32" height="32"></div>';
const knownRun=/^v2-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z-[a-f0-9]{5}$/;
const projectHref=id=>'#/projects/'+id;
const chatHref=(id,c)=>projectHref(id)+'/chats/'+c;
const reportHref=(id,r)=>projectHref(id)+'/reports/'+r;
const projectApi=id=>'/api/projects/'+id;
const chatApi=(p,c)=>projectApi(p)+'/chats/'+c;
const drafts=new Map(),attempts=new Map();
const rendered={};
let state,route,routeTicket=0,loading=false,busy=false,setup=false,seen=[],toastTimer;

for(const el of document.querySelectorAll('[data-icon]'))el.innerHTML=icon(el.dataset.icon);

async function request(url,body){
  const options=body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
  let res;
  try{res=await fetch(url,options)}catch{throw Error('暂时连不上本地工作台。请确认启动窗口仍在运行。')}
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Object.assign(Error(data.error||'没能完成这个操作，请重试。'),{status:res.status});
  return data;
}
function updateMarkup(key,node,content){
  if(rendered[key]===content)return;
  rendered[key]=content;node.innerHTML=content;
}
function showToast(message){
  clearTimeout(toastTimer);
  $('toast').textContent=message;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,6200);
}
function connection(ok){
  const text=ok?(state?.configured?'本地已连接':'模型未配置'):'连接中断';
  $('online').dataset.state=ok&&state?.configured?'ready':'error';
  if($('online-text').textContent!==text)$('online-text').textContent=text;
}
function setMenu(open){
  document.querySelector('.shell').classList.toggle('sidebar-open',open);
  $('menu-scrim').hidden=!open;
  $('menu').setAttribute('aria-expanded',String(open));
  $('menu').setAttribute('aria-label',open?'收起导航':'显示导航');
}
const current=(yes)=>yes?' aria-current="page"':'';
const statusBadge=status=>'<span class="project-status" data-status="'+esc(status)+'">'+esc(statuses[status]||'待启动')+'</span>';
const href=v=>esc(v);

function renderChrome(){
  const p=state.project,c=state.chat;
  $('home-link').toggleAttribute('aria-current',route.kind==='home');
  if(route.kind==='home')$('home-link').setAttribute('aria-current','page');
  $('project-link').hidden=$('new-chat-side').hidden=!p;
  if(p){
    $('project-link').href=projectHref(p.id);
    $('project-link').toggleAttribute('aria-current',route.kind==='project');
    if(route.kind==='project')$('project-link').setAttribute('aria-current','page');
    updateMarkup('project-link',$('project-link'),glyph('folder')+'<span>'+esc(p.name)+'</span>');
  }
  const items=p?p.chats:state.projects;
  $('side-heading').textContent=p?'项目对话':'测评项目';
  $('side-count').textContent=items.length;
  updateMarkup('side-list',$('side-list'),items.length?items.map(item=>{
    const title=p?item.title:item.name;
    const destination=p?chatHref(p.id,item.id):projectHref(item.id);
    return '<a class="side-entry" href="'+href(destination)+'" title="'+esc(title)+'"'+current(Boolean(c&&item.id===c.id))+'>'+
      glyph(p?'message':'folder')+'<span>'+esc(title)+'</span>'+
      (item.status==='running'?'<i class="running-dot" aria-label="进行中"></i>':'')+'</a>';
  }).join(''):'<p class="side-empty">新建的对话会保存在这里。</p>');
  const crumb=p?'<a href="#/">项目首页</a>'+glyph('chevron-right')+
    (route.kind==='project'?'<strong aria-current="page">'+esc(p.name)+'</strong>':
      '<a href="'+href(projectHref(p.id))+'">'+esc(p.name)+'</a>'+glyph('chevron-right')+'<strong aria-current="page">'+
      esc(c?.title||'测评报告')+'</strong>'):'<strong aria-current="page">项目首页</strong>';
  updateMarkup('breadcrumb',$('breadcrumb'),crumb);
  document.title='试场 · '+(route.kind==='report'?'测评报告':c?.title||p?.name||'测评项目');
}

function renderHome(){
  const target=state.targets[0];
  $('form-product').textContent=target.name+' · '+new URL(target.url).hostname;
  $('project-count').textContent=state.projects.length+' 个项目';
  updateMarkup('home',$('projects'),state.projects.map(p=>{
    const at=formatDate(p.updatedAt);
    return '<a class="project-row" href="'+href(projectHref(p.id))+'">'+
      '<div class="folder-mark">'+glyph('folder')+'</div>'+
      '<div class="project-row-copy"><strong>'+esc(p.name)+'</strong>'+
      '<span>'+esc(p.description||new URL(p.target.url).hostname)+'</span></div>'+
      '<div class="project-row-state">'+statusBadge(p.status)+
      '<small>'+esc(p.chatCount)+' 条对话 <span>·</span> '+esc(p.reportCount)+' 份报告</small></div>'+
      '<div class="project-row-date"><small>最近更新</small><time datetime="'+esc(p.updatedAt)+'">'+esc(at||'暂无记录')+'</time></div>'+
      '<span class="row-arrow">'+glyph('arrow-right')+'</span></a>';
  }).join(''));
}
function reportsMarkup(p,compact=false){
  const reports=compact?p.reports.slice(0,2):p.reports;
  return reports.map(r=>{
    const title=compact?(r.chatTitle||'历史测评报告'):(r.chatTitle||r.title+' 测评');
    return '<a class="archive-row'+(compact?' compact-row':'')+'" href="'+href(reportHref(p.id,r.id))+'">'+
      '<span class="archive-icon">'+glyph('file')+'</span><span class="archive-cell"><strong>'+esc(title)+'</strong>'+
      '<small>'+(compact?esc(formatDate(r.when)):esc(r.task))+'</small></span>'+
      (!compact?'<time class="archive-date" datetime="'+esc(r.when)+'">'+esc(formatDate(r.when))+'</time>':'')+
      '<span class="archive-meta">'+esc(r.count)+' 项</span>'+glyph('chevron-right')+'</a>';
  }).join('');
}
function renderOverview(){
  const p=state.project, recent=p.chats[0];
  const chats=p.chats.map(c=>'<a class="archive-row" href="'+href(chatHref(p.id,c.id))+'"><span class="archive-icon">'+glyph('message')+'</span>'+
    '<span class="archive-cell"><strong>'+esc(c.title)+'</strong></span><time class="archive-date" datetime="'+esc(c.updatedAt)+'">'+
    esc(formatDate(c.updatedAt))+'</time>'+statusBadge(c.status)+glyph('chevron-right')+'</a>').join('');
  updateMarkup('overview',$('project-sheet'),
    '<header class="project-intro"><div class="folder-mark project-mark">'+glyph('folder')+'</div>'+
    '<div class="project-intro-copy"><div class="project-caption">'+glyph('globe')+' '+esc(new URL(p.target.url).hostname)+'</div>'+
    '<h1 id="project-title" tabindex="-1">'+esc(p.name)+'</h1>'+
    '<p>'+esc(p.description||'这个项目的对话、进度和报告都可以在这里回看。')+'</p></div></header>'+
    '<div class="project-actions">'+
    '<button class="primary" type="button" data-new-chat>'+glyph('plus')+' 新建对话</button>'+
    (recent?'<a class="secondary" href="'+href(chatHref(p.id,recent.id))+'">继续最近对话 '+glyph('arrow-right')+'</a>':'')+'</div>'+
    '<section class="archive-section"><div class="section-head"><h2>项目对话</h2><span class="section-count">'+p.chatCount+' 条</span></div>'+
    '<div class="archive-list">'+(chats||'<p class="archive-empty">还没有对话。新建后，先配置测试账号，也可以记下这轮想关注的体验。</p>')+'</div></section>'+
    '<section class="archive-section" id="project-reports"><div class="section-head"><h2>测评报告</h2><span class="section-count">'+p.reportCount+' 份</span></div>'+
    '<div class="archive-list">'+(reportsMarkup(p)||'<p class="archive-empty">第一轮体验完成后，报告和截图会出现在这里。</p>')+'</div></section>');
}

function renderRail(){
  const p=state.project,c=state.chat,projectProgress=p.progress;
  const inOtherChat=Boolean(c&&projectProgress?.job.status==='running'&&projectProgress.chatId!==c.id);
  const priorReport=p.reports[0];
  const archived=!c&&!projectProgress&&priorReport;
  const j=inOtherChat?projectProgress.job:c?c.job:projectProgress?.job??
    (archived?{status:'done',phase:'report',run:priorReport.id,done:priorReport.count,total:priorReport.count,note:'最近一次体验的报告已归档。'}:null);
  const at=j?timeline.findIndex(x=>x[0]===j.phase):-1;
  const done=j?.status==='done'?timeline.length:Math.max(0,at);
  const stopped=j?.status==='failed'||j?.status==='interrupted';
  const canOpen=j?.status==='done'&&p.reports.some(r=>r.id===j.run);
  $('progress-context').textContent=c&&!inOtherChat?'当前对话':inOtherChat?'项目中的另一条对话':j?'项目最近一次体验':'当前项目';
  $('progress').value=done;
  $('progress').setAttribute('aria-valuetext','完成 '+done+' 个阶段，共 '+timeline.length+' 个阶段');
  $('progress-count').textContent=done+' / '+timeline.length;
  $('progress-label').textContent=j?.status==='done'?'报告已归档':stopped?statuses[j.status]:at>=0?timeline[at][1]:
    c&&!c.mode?'待配置登录':'等待启动';
  updateMarkup('timeline',$('timeline'),timeline.map(([id,title,defaultText],i)=>{
    const stage=i<done?'done':i===at?(stopped?'failed':'active'):'pending';
    const detail=id==='execution'&&j?.total&&i<=at?'已完成 '+j.done+' / '+j.total+' 条路径':defaultText;
    return '<li class="step" data-state="'+stage+'"'+(stage==='active'?' aria-current="step"':'')+'>'+
      '<span class="step-index">'+(stage==='done'?glyph('check'):(i+1))+'</span><span><strong>'+title+'</strong><small>'+detail+'</small></span></li>';
  }).join(''));
  updateMarkup('rail-note',$('rail-note'),glyph(j?.status==='done'?'check':'info')+
    '<span>'+esc(j?.error||j?.note||(c&&!c.mode?'请先配置本轮使用的测试账号。':'启动体验后，进度会在这里更新。'))+'</span>');
  updateMarkup('run-link',$('rail-run-link'),inOtherChat||!c&&projectProgress?.job.status==='running'
    ?'<a class="rail-link" href="'+href(chatHref(p.id,projectProgress.chatId))+'">去查看运行中的对话 '+glyph('arrow-right')+'</a>'
    :canOpen?'<a class="rail-link" href="'+href(reportHref(p.id,j.run))+'">打开本轮报告 '+glyph('arrow-right')+'</a>':'');
  $('rail-reports').hidden=!c;
  if(c)updateMarkup('rail-reports',$('rail-reports'),
    '<h3>项目最近报告</h3>'+(p.reports.length?reportsMarkup(p,true):'<p class="rail-empty">本项目还没有报告。</p>')+
    '<a class="rail-link" href="'+href(projectHref(p.id))+'">查看项目概览 '+glyph('arrow-right')+'</a>');
}

function scrollEnd(){
  const ticket=routeTicket;
  requestAnimationFrame(()=>{if(routeTicket===ticket)$('scroll').scrollTop=$('scroll').scrollHeight});
}
function renderMessages(skipScroll=false){
  const c=state.chat,area=$('messages'),list=c.messages,scroll=$('scroll');
  const nearEnd=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<88;
  $('chat-title').textContent=c.title;
  $('message').placeholder=c.mode&&state.configured?'可发送「启动完整体验」，或补充本轮关注点…':'告诉我这轮体验想关注什么…';
  if(seen.length>list.length||seen.some((id,i)=>id!==list[i]?.id)){area.replaceChildren();seen=[]}
  const newMessages=list.slice(seen.length);
  for(const m of newMessages){
    const el=document.createElement('article');
    el.className=m.role==='user'?'user':'assistant';
    if(m.role==='user')el.textContent=m.text;
    else el.innerHTML=avatar+'<div class="message-copy"><div class="speaker">测评助手</div><p>'+esc(m.text)+'</p>'+
      (m.action==='report'&&knownRun.test(m.run)?'<a class="secondary action-link" href="'+href(reportHref(state.project.id,m.run))+'">'+
        glyph('file')+' 打开测评报告 '+glyph('arrow-right')+'</a>':'')+'</div>';
    area.append(el);seen.push(m.id);
  }
  renderAction();
  if(!skipScroll&&newMessages.length&&nearEnd)scrollEnd();
}
function renderAction(){
  const c=state.chat;
  if(c.job?.status==='running')setup=false;
  const last=c.messages.at(-1),offer=c.mode&&state.configured&&last?.action==='offer'?last.id:'';
  const needsLogin=!c.mode&&c.job?.status!=='running'&&(!c.job||last?.action==='setup'||last?.action==='offer');
  const key=setup?'setup':offer?'offer:'+offer+':'+c.mode:needsLogin?'login-required':'';
  if(rendered.action===key)return;
  rendered.action=key;
  const area=$('action');
  $('setup-shortcut').setAttribute('aria-expanded',String(setup));
  if(setup){
    area.innerHTML='<section class="action-card"><h2>配置测试账号</h2><p>'+glyph('globe')+' '+esc(state.project.target.name)+' · '+esc(new URL(state.project.target.url).hostname)+'</p>'+
      '<form class="setup-form" id="setup-form" autocomplete="off">'+
      '<fieldset><legend>登录方式</legend><label class="mode"><input type="radio" name="mode" value="manual"'+(c.mode==='email'?'':' checked')+'> 在新窗口自行登录</label>'+
      '<label class="mode"><input type="radio" name="mode" value="email"'+(c.mode==='email'?' checked':'')+'> 使用测试邮箱</label></fieldset>'+
      '<div id="manual-fields"><label class="account-confirm"><input type="checkbox" name="accountReady"> 我已有可用的测试账号，可以在新窗口登录</label></div>'+
      '<div id="email-fields"><label for="login-email">测试邮箱</label><input id="login-email" name="email" type="email" maxlength="254" autocomplete="off">'+
      '<label for="login-password">测试密码</label><input id="login-password" name="password" type="password" maxlength="1024" autocomplete="off"></div>'+
      '<p class="form-error" id="setup-error" role="alert" hidden></p>'+
      '<div class="actions"><button class="primary" type="submit">保存登录方式</button><button class="text-button" type="button" data-close-setup>取消</button></div></form></section>';
    const form=$('setup-form');
    const syncMode=()=>{
      const use=form.elements.mode.value==='email';
      $('email-fields').hidden=!use;
      $('manual-fields').hidden=use;
      form.elements.accountReady.required=!use;
      form.elements.accountReady.disabled=use;
      form.elements.email.required=form.elements.password.required=use;
      form.elements.email.disabled=form.elements.password.disabled=!use;
      if(use)form.elements.accountReady.checked=false;
      if(!use){form.elements.email.value='';form.elements.password.value=''}
    };
    syncMode();
    form.addEventListener('change',e=>{
      if(e.target.name==='mode'){syncMode();scrollEnd()}
    });
    form.addEventListener('submit',e=>{
      e.preventDefault();
      const payload=Object.fromEntries(new FormData(form));
      if(payload.mode==='manual')payload.accountReady=form.elements.accountReady.checked;
      mutate(chatApi(state.project.id,c.id)+'/setup',payload,{
        begin(){ $('setup-error').hidden=true },
        accept(){form.reset();setup=false;scrollEnd()},
        reject(e){$('setup-error').textContent=e.message;$('setup-error').hidden=false}
      });
    });
  }else if(offer){
    const phrase=c.focused?'开始补测':'启动完整体验';
    area.innerHTML='<section class="action-card proposal"><div class="proposal-top">'+glyph('route')+
      '<div><h2>'+esc(c.focused?'本轮补测':'完整体验')+'</h2><p>'+c.cases.length+' 条业务路径 <span>·</span> '+
      (c.mode==='email'?'使用已配置的测试账号':'开始后在新窗口登录')+'</p></div></div>'+
      '<div class="actions"><button class="primary" type="button" data-offer="'+esc(offer)+'" data-command="'+phrase+'">'+phrase+' '+glyph('arrow-right')+'</button>'+
      '<details class="plan-cases"><summary>查看范围</summary><p>'+esc(c.task)+'</p><ul>'+c.cases.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details></div>'+
      '<p class="proposal-note">体验期间会写入测试记录，可能消耗账号额度。</p></section>';
    area.querySelector('details').addEventListener('toggle',e=>{if(e.target.open)scrollEnd()});
  }else if(needsLogin){
    area.innerHTML='<div class="login-action"><button class="primary" type="button" data-open-setup>'+
      glyph('key')+' 配置测试账号</button></div>';
  }else area.replaceChildren();
}

function render(){
  renderChrome();connection(true);
  if(route.kind==='home')renderHome();
  if(route.kind==='project')renderOverview();
  if(route.kind==='chat')renderMessages();
  if(route.kind==='project'||route.kind==='chat')renderRail();
  updateControls();
}
function updateControls(){
  const currentChat=route?.kind==='chat'&&state?.chat&&!loading;
  $('send').disabled=!currentChat||busy||!$('message').value.trim();
  $('setup-shortcut').disabled=!currentChat||busy||state.chat.job?.status==='running';
  $('new-project').disabled=!state||busy||loading;
  for(const el of document.querySelectorAll('[data-new-chat],[data-offer],[data-open-setup],#project-form [type=submit],#setup-form [type=submit]'))
    el.disabled=busy||loading;
}
async function mutate(api,body,hooks={}){
  if(busy||loading)return;
  busy=true;
  const ticket=routeTicket;
  updateControls();hooks.begin?.();
  try{
    const next=await request(api,body);
    hooks.committed?.();
    if(ticket!==routeTicket)return;
    hooks.accept?.(next);
    if(!hooks.navigation){state=next;render()}
  }catch(e){
    if(ticket!==routeTicket)return;
    if(hooks.reject)hooks.reject(e);else showToast(e.message);
  }finally{busy=false;updateControls()}
}
function setProjectForm(open,focus=true){
  $('project-form-wrap').hidden=!open;
  $('new-project').setAttribute('aria-expanded',String(open));
  if(open){if(focus)$('project-name').focus()}
  else if(focus)$('new-project').focus();
}
function showSetup(open){
  if(busy||loading||!state?.chat||state.chat.job?.status==='running')return;
  setup=open;
  renderAction();updateControls();
  if(open){scrollEnd();$('setup-form').querySelector('[type=radio]:checked').focus({preventScroll:true})}
  else $('setup-shortcut').focus({preventScroll:true});
}
function sendChat(text,offer){
  if(busy||loading||!state?.chat||!text)return;
  const {project:p,chat:c}=state;
  const retry=attempts.get(c.id);
  const last=c.messages.at(-1);
  const payload=retry?.text===text&&retry.offer===offer?retry:{id:crypto.randomUUID(),text,
    ...(offer?{offer}:{replyTo:last?.action==='offer'?last.id:null})};
  attempts.set(c.id,payload);
  mutate(chatApi(p.id,c.id)+'/message',payload,{
    committed(){
      attempts.delete(c.id);
      if(!offer&&drafts.get(c.id)?.trim()===text)drafts.delete(c.id);
    },
    accept(){
      if(!offer&&$('message').value.trim()===text)$('message').value='';
      if(setup){$('setup-form')?.reset();setup=false}
      scrollEnd();
    },
    reject(e){showToast(e.message);if(e.status===409)setTimeout(refresh,0)}
  });
}
function createChat(){
  if(!state?.project)return;
  mutate(projectApi(state.project.id)+'/chats',{},{
    navigation:true,accept(next){location.hash=chatHref(next.project.id,next.chat.id)}
  });
}

function routeFromHash(){
  const hash=location.hash;
  if(!hash||hash==='#/')return {kind:'home'};
  if(hash.startsWith('#report=')&&knownRun.test(hash.slice(8)))return {kind:'legacy',id:hash.slice(8)};
  const path=hash.match(/^#\/projects\/([a-z\d-]+)(?:\/(chats|reports)\/([a-zA-Z\d-]+))?$/);
  if(!path)return {kind:'missing'};
  const [,project,scope,id]=path;
  return {kind:scope==='chats'?'chat':scope==='reports'?'report':'project',project,id};
}
function snapshotEndpoint(view){
  if(view.kind==='home')return '/api/workspace';
  return view.kind==='chat'?chatApi(view.project,view.id):projectApi(view.project);
}
function showView(kind){
  $('home').hidden=kind!=='home';
  $('workspace').hidden=kind!=='project'&&kind!=='chat';
  $('project-overview').hidden=kind!=='project';
  $('conversation').hidden=kind!=='chat';
  $('report-view').hidden=kind!=='report';
  $('pending-view').hidden=kind!=='pending';
}
function toggleRail(open){
  const button=$('rail-toggle');
  button.setAttribute('aria-expanded',String(open));
  button.setAttribute('aria-label',open?'收起体验进度':'展开体验进度');
  $('rail').classList.toggle('expanded',open);
}
async function navigate(focus=true){
  const ticket=++routeTicket,previous=route;
  const view=routeFromHash();
  route=view;loading=true;setup=false;seen=[];rendered.action=undefined;
  setMenu(false);toggleRail(false);
  $('action').replaceChildren();$('messages').replaceChildren();
  $('pending-text').textContent='正在打开工作台…';
  $('pending-home').hidden=$('pending-retry').hidden=true;
  showView('pending');updateControls();
  try{
    let next,report;
    if(view.kind==='missing')throw Object.assign(Error('这个工作台链接不存在。'),{status:404});
    if(view.kind==='legacy'){
      report=await request('/api/report/'+view.id);
      if(ticket!==routeTicket)return;
      view.kind='report';view.project=report.projectId;
      history.replaceState(null,'',reportHref(view.project,view.id));
      next=await request(snapshotEndpoint(view));
    }else if(view.kind==='report'){
      [next,report]=await Promise.all([request(snapshotEndpoint(view)),request(projectApi(view.project)+'/reports/'+view.id)]);
    }else next=await request(snapshotEndpoint(view));
    if(ticket!==routeTicket)return;
    state=next;loading=false;showView(view.kind);
    if(view.kind==='chat')$('message').value=drafts.get(state.chat.id)||'';
    if(view.kind==='home')$('home').scrollTop=0;
    if(view.kind==='project')$('project-overview').scrollTop=0;
    if(view.kind==='report'){
      const fromChat=previous?.kind==='chat'&&previous.project===view.project;
      const back=fromChat?chatHref(view.project,previous.id):projectHref(view.project);
      $('report-view').innerHTML=reportMarkup(report,{esc,glyph,back,backLabel:fromChat?'返回对话':'返回项目'});
      $('report-view').scrollTop=0;
    }
    render();
    if(view.kind==='chat')scrollEnd();
    if(focus)$(({home:'home-title',project:'project-title',chat:'chat-title',report:'report-title'})[view.kind])?.focus({preventScroll:true});
  }catch(e){
    if(ticket!==routeTicket)return;
    loading=false;
    showView('pending');
    $('pending-text').textContent=e.message;
    $('pending-retry').hidden=e.status===404;
    $('pending-home').hidden=false;
    if(!e.status)connection(false);
  }
}
async function refresh(){
  if(loading||busy||!state||document.hidden||$('pending-view').hidden===false)return;
  const ticket=routeTicket,previous=state;
  try{
    const next=await request(snapshotEndpoint(route));
    if(ticket!==routeTicket||busy||state!==previous)return;
    if(JSON.stringify(next)!==JSON.stringify(previous)){state=next;render()}
    else connection(true);
  }catch{if(ticket===routeTicket)connection(false)}
}

$('new-project').addEventListener('click',()=>setProjectForm($('project-form-wrap').hidden));
$('close-project-form').addEventListener('click',()=>{
  $('project-form').reset();$('project-error').hidden=true;setProjectForm(false);
});
$('project-form').addEventListener('submit',e=>{
  e.preventDefault();
  const body=Object.fromEntries(new FormData(e.currentTarget));
  mutate('/api/projects',{...body,target:state.targets[0].id},{
    navigation:true,
    begin(){$('project-error').hidden=true},
    accept(next){$('project-form').reset();setProjectForm(false,false);location.hash=projectHref(next.project.id)},
    reject(e){$('project-error').textContent=e.message;$('project-error').hidden=false}
  });
});
$('message').addEventListener('input',()=>{
  if(state?.chat)drafts.set(state.chat.id,$('message').value);
  updateControls();
});
$('message').addEventListener('keydown',e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault();if(!$('send').disabled)$('composer').requestSubmit();
  }
});
$('composer').addEventListener('submit',e=>{e.preventDefault();sendChat($('message').value.trim())});
$('setup-shortcut').addEventListener('click',()=>showSetup(!setup));
$('pending-retry').addEventListener('click',()=>navigate());
$('menu').addEventListener('click',()=>{
  const open=$('menu').getAttribute('aria-expanded')!=='true';
  setMenu(open);if(open)$('home-link').focus();
});
$('menu-scrim').addEventListener('click',()=>{setMenu(false);$('menu').focus()});
$('rail-toggle').addEventListener('click',e=>toggleRail(e.currentTarget.getAttribute('aria-expanded')!=='true'));
document.addEventListener('click',e=>{
  const target=e.target.closest('button,a');
  if(target?.hasAttribute('data-new-chat')){setMenu(false);createChat()}
  if(target?.hasAttribute('data-open-setup'))showSetup(true);
  if(target?.dataset.offer)sendChat(target.dataset.command,target.dataset.offer);
  if(target?.hasAttribute('data-close-setup'))showSetup(false);
  if(target?.dataset.case){
    e.preventDefault();
    const item=$('case-'+target.dataset.case);
    if(item){item.open=true;item.scrollIntoView({block:'start'});item.querySelector('summary').focus({preventScroll:true})}
  }
  if(target?.matches('.sidebar a'))setMenu(false);
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&document.querySelector('.shell.sidebar-open')){setMenu(false);$('menu').focus()}
});
window.addEventListener('hashchange',()=>navigate());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
await navigate(false);
setInterval(refresh,1750);
