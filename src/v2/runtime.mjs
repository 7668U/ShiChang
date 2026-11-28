import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {chromium} from 'playwright-core';
import {ExperienceBrowser,digest} from '../browser.mjs';
import {Diagnostics,clean,safePath} from './diagnostics.mjs';
import {contextualShot,outcomeShot} from './screenshots.mjs';

export const save=(dir,n,v)=>fs.writeFileSync(path.join(dir,n),JSON.stringify(v,null,2),'utf8');
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export class Ledger {
  constructor(dir){this.file=path.join(dir,'effects.ndjson');this.keys=new Set();
    if(fs.existsSync(this.file))for(const l of fs.readFileSync(this.file,'utf8').trim().split('\n').filter(Boolean)){const e=JSON.parse(l);this.keys.add(e.key)}}
  append(key,state){fs.appendFileSync(this.file,JSON.stringify({key,state,at:new Date().toISOString()})+'\n',{flush:true})}
  async once(key,fn){if(this.keys.has(key))throw Error('该外部动作已记录；禁止自动重复：'+key);
    this.keys.add(key);this.append(key,'intent');await fn();this.append(key,'ui-dispatched')}
}
const scope=/study[-_/]?plan|chat|conversation|message|exercise|practice|exam|answer|record|report|assessment|analysis|evaluat|grade|scor|vocab|word|sentence|speaking|listening|reading|writing|learning|training|recommend|progress|session|task|agent|tts|audio|voice|realtime/i;
export function permit(raw,method,type,origin,writable) {
  const u=new URL(raw);if(u.protocol!=='https:')return false;
  if(u.origin!==origin){
    const iconScript=type==='script'&&((u.hostname==='tdesign.gtimg.com'&&/^\/icon\/[\d.]+\/fonts\/index\.js$/.test(u.pathname))||
      (u.hostname==='lf1-cdn-tos.bytegoofy.com'&&/^\/obj\/iconpark\/svg_[\w.]+\.js$/.test(u.pathname)));
    return method==='GET'&&(['image','media','font','stylesheet'].includes(type)||iconScript);
  }
  if(/(?:^|\/)(?:logout|signout|delete|remove|billing|order|payment|checkout|purchase|admin|account|password|invite)(?:\/|$)/i.test(u.pathname))return false;
  if(['GET','HEAD','OPTIONS'].includes(method))return true;
  return writable&&['POST','PATCH','PUT'].includes(method)&&!/(telemetry|analytics)/i.test(u.pathname)&&scope.test(u.pathname);
}
function voiceFixture(){
  if(process.platform!=='win32')return null;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'review-voice-')),file=path.join(dir,'learner.wav');
  const script=`Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; try { $english = $s.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1; if (!$english) { exit 3 }; $s.SelectVoice($english.VoiceInfo.Name); $s.Rate=-1; $s.SetOutputToWaveFile($env:REVIEW_VOICE_FILE); $s.Speak('One difficult task I completed was learning to give a clear presentation in English. I practiced with a classmate, recorded a short draft, and improved it each evening. The hardest part was explaining a complicated idea in simple words. After the presentation I felt much more confident because the audience could follow my examples.'); } finally { $s.Dispose() }`;
  const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{env:{...process.env,REVIEW_VOICE_FILE:file},windowsHide:true,timeout:20000});
  if(r.status!==0||!fs.existsSync(file)||fs.statSync(file).size<4000){if(fs.existsSync(file))fs.unlinkSync(file);fs.rmdirSync(dir);return null}return file;
}
export class FullBrowser extends ExperienceBrowser{
  async open(visible=false){
    this.voice=voiceFixture();const args=['--disable-background-networking','--autoplay-policy=no-user-gesture-required','--use-fake-device-for-media-stream'];
    if(this.voice)args.push('--use-file-for-fake-audio-capture='+this.voice);
    this.browser=await chromium.launch({headless:!visible,...(process.env.REVIEW_BROWSER_PATH?{executablePath:process.env.REVIEW_BROWSER_PATH}:{channel:'chrome'}),args});
  }
  async scenario(id,writable,fn,onFailure){
    const d=new Diagnostics();this.diagnostics??={};this.diagnostics[id]=d;
    let ctx,p;
    try{
      ctx=await this.browser.newContext({storageState:this.state,serviceWorkers:'block',acceptDownloads:false,viewport:{width:1440,height:1000}});
      d.bind(ctx);
      if(id==='speaking'&&this.voice&&writable)await ctx.grantPermissions(['microphone'],{origin:this.site.origin});
      await ctx.addInitScript(({o,s})=>{if(location.origin===o)for(const [k,v]of Object.entries(s))sessionStorage.setItem(k,v)},{o:this.site.origin,s:this.sessionStore||{}});
      await ctx.route('**/*',r=>{const q=r.request();if(permit(q.url(),q.method(),q.resourceType(),this.site.origin,writable))return r.continue();
        d.deny(q);return r.abort('blockedbyclient')});
      await ctx.routeWebSocket('**/*',ws=>{const u=new URL(ws.url());
        if(writable&&['speaking','chat'].includes(id)&&u.protocol==='wss:'&&(u.hostname===new URL(this.site.origin).hostname||u.hostname.endsWith('.engeniuslab.net')))ws.connectToServer();
        else {d.add('policy',{method:'WS',path:safePath(ws.url())});ws.close()}});
      p=await ctx.newPage();p.setDefaultTimeout(6500);
      await p.goto(this.site.origin+this.site.entryPath,{waitUntil:'domcontentloaded',timeout:30000});
      await p.getByText('今日学习',{exact:true}).first().waitFor({timeout:15000});
      return await fn(p,d);
    }catch(e){
      if(onFailure)await onFailure(p,d,e);
      throw e;
    }finally{if(ctx)await ctx.close().catch(()=>{});save(this.dir,'diagnostics/'+id+'.json',d.rows)}
  }
  async close(){try{await super.close()}finally{if(this.voice){fs.unlinkSync(this.voice);fs.rmdirSync(path.dirname(this.voice))}}}
}
export async function pageText(p){return clean(await p.locator('body').innerText({timeout:9000}))}
export async function nav(p,text){await p.getByText(text,{exact:true}).first().click();await sleep(550)}
export async function visible(p,pattern){const loc=p.getByRole('button',{name:pattern}).filter({visible:true});return await loc.count()?loc.first():null}
export async function after(p,fn,ms=14000){
  const end=Date.now()+ms;let val;
  do{val=await fn().catch(()=>false);if(val)return val;await sleep(650)}while(Date.now()<end&&!p.isClosed());return null;
}
export class Trail {
  constructor(id,dir,d,ledger){this.id=id;this.dir=dir;this.d=d;this.ledger=ledger;this.steps=[]}
  usePage(p){this.page=p;return p}
  async point(p,action,observation,details={},label=null,options={}){
    let inScope=false;
    try{inScope=new URL(p.url()).origin==='https://engeniuslab.net'}catch{}
    if(!inScope&&!options.terminal)throw Error('离开授权站点');
    if(inScope)this.usePage(p);
    if(label)this.anchor=label;
    const id=`${this.id}-${String(this.steps.length+1).padStart(2,'0')}`;
    const row={id,at:new Date().toISOString(),action,observation:clean(observation).slice(0,650),page:inScope?safePath(p.url()):null,details:structuredClone(details)};
    if(options.picture!==false){
      const kind=options.kind||'step',shot=await contextualShot(p,label);
      row.capture={kind,mode:'viewport',state:'unavailable'};
      if(shot.data){
        row.png=`evidence/${id}.png`;row.sha256=digest(shot.data);fs.writeFileSync(path.join(this.dir,row.png),shot.data);
        row.capture={kind,mode:'viewport',state:'saved',width:shot.width,height:shot.height};
      }else row.capture.reason=shot.reason;
    }
    this.steps.push(row);save(this.dir,'evidence/'+id+'.json',row);return row;
  }
  async finish(p,{status,fact},details={}){
    const kind=outcomeShot(status);
    const name=kind==='result'?'保留最终成功结果':kind==='partial'?'保留未闭环现场':'保留异常现场';
    return this.point(this.page||p,name,fact,{...details,status},
      this.anchor,{kind,terminal:true});
  }
  async effect(key,fn){this.d.phase=key;return this.ledger.once(this.id+':'+key,fn)}
}
