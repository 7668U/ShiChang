import {chromium} from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const digest=b=>createHash('sha256').update(b).digest('hex');
export function allowedRequest(url,method,resource,origin,readOnly) {
  const u=new URL(url);
  if (u.protocol!=='https:'||u.origin!==origin) return false;
  if (!['GET','HEAD','OPTIONS'].includes(method)) return !readOnly && method==='POST';
  return !/\/(?:logout|signout|delete|purchase|checkout|retry|regenerate)(?:\/|$)/i.test(u.pathname);
}
export const issueTerms=a=>a.filter(t=>/失败|错误/.test(t));
export function relativeRoute(raw,origin) {
  const u=new URL(raw);if(u.origin!==origin) return '[outside scope]';
  return u.pathname.split('/').map(s=>/^\d+$|^[a-f\d-]{12,}$|@|%40/i.test(s)?':id':s).join('/');
}
export class ExperienceBrowser {
  constructor(site,dir) {this.site=site;this.dir=dir;this.serial=0;this.evidence=[]}
  async open(visible=false) {
    const options={headless:!visible,args:['--disable-background-networking']};
    const override=process.env.REVIEW_BROWSER_PATH;
    if(override) options.executablePath=override;else options.channel='chrome';
    this.browser=await chromium.launch(options);
  }
  async guard(context,readOnly) {
    const blocked=new Set(), origins=new Set();
    await context.route('**/*',async r=>{
      const req=r.request(), url=new URL(req.url());
      if(allowedRequest(url.href,req.method(),req.resourceType(),this.site.origin,readOnly())) return r.continue();
      if(url.origin===this.site.origin) blocked.add(`${req.method()} ${relativeRoute(url.href,this.site.origin)}`);
      else origins.add(url.hostname);
      return r.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*',ws=>ws.close());
    return {blocked,origins};
  }
  async login(auth) {
    const ctx=await this.browser.newContext({serviceWorkers:'block',acceptDownloads:false});
    let authorized=false;const guard=await this.guard(ctx,()=>authorized);
    let step='打开登录页';
    const status=[];
    ctx.on('response',r=>{
      if(r.request().method()!=='POST')return;
      try{const u=new URL(r.url());if(u.origin===this.site.origin&&/login|signin|session|auth/i.test(u.pathname))status.push(r.status())}catch{}
    });
    const safeFeedback=async p=>{
      const visible=await p.locator('body').innerText({timeout:2200}).catch(()=>'');
      return [
        [/邮箱或密码错误|密码错误|密码不正确|账号或密码|用户名或密码|incorrect password|invalid credentials/i,'页面提示账号或密码不匹配'],
        [/验证失败|安全验证|人机验证|captcha|验证码错误|验证码已过期/i,'页面要求额外验证或验证码未通过'],
        [/请求过于频繁|尝试次数过多|too many requests/i,'页面提示尝试次数受限'],
        [/网络错误|登录失败|服务不可用|服务异常|请求失败|network error/i,'页面提示登录或网络异常']
      ].find(([pattern])=>pattern.test(visible))?.[1];
    };
    let p;
    try{
      p=await ctx.newPage();
      await p.goto(this.site.origin+this.site.loginPath,{waitUntil:'domcontentloaded',timeout:40000});
      if(auth.mode==='email'){
        step='填写邮箱登录表单';
        await p.getByRole('button',{name:'邮箱登录',exact:true}).click({timeout:15000});
        const pw=p.locator('input[type=password]:visible');
        const email=p.locator('input[type=email]:visible, input[placeholder*=邮箱]:visible');
        await email.first().fill(auth.email,{timeout:8000});
        await pw.fill(auth.password,{timeout:8000});
        step='提交邮箱登录表单';
        await p.getByRole('button',{name:'立即登录',exact:true}).click();
      } else console.log('请在刚打开的专用浏览器内登录，不要把验证码交给模型。');
      step='等待登录跳转';
      await p.waitForURL(u=>u.origin===this.site.origin && !u.pathname.includes('login'),{timeout:auth.mode==='manual'?180000:22000});
      authorized=true;
      step='核对已登录首页';
      await p.getByText(this.site.navigation[0],{exact:true}).first().waitFor({timeout:12000});
      this.landing=relativeRoute(p.url(),this.site.origin);
      this.state=await ctx.storageState(); // In memory only; never serialize this into a run artifact.
      const sessionStore=await p.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage)));
      this.sessionStore=sessionStore;
      return this.landing;
    } catch {
      const feedback=p?await safeFeedback(p):null;
      const info=[feedback,status.length?'登录响应 HTTP '+status.slice(-4).join(' / '):null,
        guard.origins.size?'拦截跨域主机 '+[...guard.origins].slice(0,5).join('、'):null].filter(Boolean).join('；');
      throw Object.assign(Error(`登录未完成（${step}${info?'；'+info:''}）。未重复提交。`),{code:'TEST_LOGIN_FAILED'});
    } finally {await ctx.close()}
  }
  async withPage(fn) {
    const ctx=await this.browser.newContext({storageState:this.state,serviceWorkers:'block',acceptDownloads:false,viewport:{width:1390,height:930}});
    try{
      await ctx.addInitScript(({origin,values})=>{if(location.origin===origin)for(const [k,v] of Object.entries(values))sessionStorage.setItem(k,v)},
        {origin:this.site.origin,values:this.sessionStore||{}});
      const guard=await this.guard(ctx,()=>true);const p=await ctx.newPage();
      await p.goto(this.site.origin+this.site.entryPath,{waitUntil:'domcontentloaded',timeout:30000});
      await p.getByText(this.site.navigation[0],{exact:true}).first().waitFor({timeout:15000});
      if(new URL(p.url()).pathname.includes('/login')) throw Error('测试会话未获得登录态');
      return await fn(p,guard);
    } finally {await ctx.close()}
  }
  async entry(p,module) {
    if(!this.site.navigation.includes(module)) throw Error('Navigation outside approved menu');
    const node=p.getByText(module,{exact:true}).first();await node.click({timeout:8000});
    await this.settle(p);
  }
  async settle(p) {
    await p.waitForLoadState('domcontentloaded',{timeout:5000}).catch(()=>{});
    // SPA views may replace their placeholder after navigation; wait for bounded text stability.
    let prior='',same=0;
    for(let i=0;i<12;i++) {
      await new Promise(r=>setTimeout(r,230));
      const s=await p.locator('body').innerText({timeout:7000});
      if(s===prior && !/^\s*(加载中|Loading)[.…]*\s*$/im.test(s))same++;else same=0;
      if(i>=3&&same>=2)break;prior=s;
    }
  }
  async capture(p,guard,phase,module) {
    if(new URL(p.url()).origin!==this.site.origin || /\/login(?:\/|$)/.test(new URL(p.url()).pathname))throw Error('页面离开已授权会话');
    const seen=await p.evaluate(({terms,nav,views})=>{
      const visible=e=>!!(e.offsetWidth||e.offsetHeight||e.getClientRects().length)&&getComputedStyle(e).visibility!=='hidden';
      const elements=[...document.querySelectorAll('body *')].filter(e=>visible(e)&&!['SCRIPT','STYLE','INPUT','TEXTAREA'].includes(e.tagName));
      const texts=elements.filter(e=>e.children.length===0).map(e=>(e.innerText||e.textContent||'').trim()).filter(Boolean);
      const area=document.querySelector('main,[role=main],.main-content,.page-content');
      const body=area?area.innerText:texts.filter(t=>!nav.includes(t)).join('\n');
      const found=terms.filter(t=>body.includes(t));
      const choices=views.filter(t=>elements.some(e=>e.innerText?.trim()===t &&
        !e.closest('[aria-selected=true],.is-active,[aria-current=page]') &&
        (e.closest('a,button,[role=tab],[role=button]')||getComputedStyle(e).cursor==='pointer')));
      return {signals:found,entryLabels:nav.filter(n=>texts.includes(n)),choices};
    },{terms:[...new Set([...this.site.safeTerms,...this.site.viewOnly])],nav:this.site.navigation,views:this.site.viewOnly});
    const id='E'+String(++this.serial).padStart(3,'0');
    const ev={id,phase,module,path:relativeRoute(p.url(),this.site.origin),...seen,
      issues:issueTerms(seen.signals),blocked:[...guard.blocked].map(x=>x.split('?')[0]).slice(0,12),
      time:new Date().toISOString()};
    // Screenshot only a short, allowlisted UI fragment (never a profile or chat history).
    const screenshotLabels=[...ev.issues].sort((a,b)=>b.length-a.length).concat(seen.choices,seen.signals.filter(s=>!this.site.navigation.includes(s)),module);
    for(const label of screenshotLabels){
      const loc=p.getByText(label,{exact:true}).first();
      if(!await loc.isVisible().catch(()=>false))continue;
      const box=await loc.boundingBox().catch(()=>null);
      if(!box||box.height>80||box.width>650||box.width<8)continue;
      const png=await loc.screenshot({timeout:1800,animations:'disabled'}).catch(()=>null);
      if(png){ev.image=`evidence/${id}.png`;ev.imageLabel=label;ev.sha256=digest(png);fs.writeFileSync(path.join(this.dir,ev.image),png);break}
    }
    this.evidence.push(ev);fs.writeFileSync(path.join(this.dir,'evidence',`${id}.json`),JSON.stringify(ev,null,2));return ev;
  }
  async checkView(p,choice) {
    if(!this.site.viewOnly.includes(choice)) throw Error('Unapproved action');
    const loc=p.getByText(choice,{exact:true}).first();
    if(!await loc.isVisible())return false;
    await loc.click({timeout:4500});await this.settle(p);return true;
  }
  async close(){this.state=undefined;this.sessionStore=undefined;await this.browser?.close()}
}
