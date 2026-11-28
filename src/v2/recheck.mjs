import fs from 'node:fs';
import path from 'node:path';
import {Harness,ROOT,MODEL} from '../harness.mjs';
import {fullIntake} from './intake.mjs';
import {FullBrowser,Ledger,Trail,after,pageText,sleep,save} from './runtime.mjs';
import {CASES,gradeSignal,gradeDetails,plan,quiz} from './journeys.mjs';
import {render,verifyFull,diagnosticRows,summaryOf} from './report.mjs';
import {classify,safePath,clean} from './diagnostics.mjs';
const read=(d,n)=>JSON.parse(fs.readFileSync(path.join(d,n),'utf8'));
const dir=path.resolve(process.argv[2]||'.'),complete=process.argv.slice(3).includes('--complete-plan');
const continueTraining=process.argv.slice(3).includes('--continue-training');
const only=process.argv.slice(3).find(x=>x.startsWith('--only='))?.slice(7).split(',');
if(path.dirname(dir)!==path.resolve(ROOT,'runs')||!fs.existsSync(path.join(dir,'run.json')))throw Error('请选择已完成的本项目运行');
const orig=read(dir,'run.json');if(orig.state!=='report-verified')throw Error('先完成原报告验收');
const snapshot=path.join(dir,'first-pass');if(fs.existsSync(snapshot))throw Error('该运行已经启动过补证；为避免重复操作，本命令不重入。');
const {auth}=await fullIntake(true),site=read(ROOT,'adapters/engenius.json'),web=new FullBrowser(site,dir);
const h=new Harness(e=>fs.appendFileSync(path.join(dir,'audit.ndjson'),JSON.stringify({time:new Date().toISOString(),...e})+'\n'));
try{
  await h.init();await web.open();await web.login(auth);delete auth.password;delete auth.email;
  fs.mkdirSync(snapshot);for(const n of ['results.json','reviews.json','summary.json','run.json','report.md'])fs.copyFileSync(path.join(dir,n),path.join(snapshot,n));
  const ledger=new Ledger(dir),rows=read(dir,'results.json'),reviews=read(dir,'reviews.json'),lead=h.session('recheck-lead');
  async function one(r){
    const id=r.id+'check';let tr;let obs,updated;
    try{await web.scenario(id,r.id==='plan'&&complete||['vocabulary','sentence'].includes(r.id)&&continueTraining,async(p,d)=>{
      tr=new Trail(id,dir,d,ledger);
      if(['reading','listening','writing','writingmock'].includes(r.id)){
        if(!r.revisit||new URL(r.revisit).origin!==site.origin||!/(?:analyse|analysis|report|result)/.test(new URL(r.revisit).pathname))return;
        await p.goto(r.revisit,{waitUntil:'domcontentloaded'});let s='';
        const g=await after(p,async()=>{s=await pageText(p);const g=gradeSignal(s,p.url(),'submitted-work');return g.verified?g:false},30000);
        if(!g){obs='仅重开原结果页，尚未得到可读评分。';await tr.point(p,'复核原答卷',obs);return}
        const grade={...g,...gradeDetails(s)},dims=Object.entries(grade.dimensions).map(([k,v])=>`${k} ${v}/9`).join('、');
        obs=[`重新打开本次提交此前跳转的解析页。`,grade.accuracy?`页面准确率 ${grade.accuracy}%。`:'',
          grade.matchedAnswerRows?`找到 ${grade.matchedAnswerRows} 组“我的答案／正确答案”。`:'',dims?`写作分项：${dims}。`:''].join('');
        await tr.point(p,'只读核对原作答与评分',obs,grade,grade.accuracy?'准确率':'Lexical Resource');
        const ans=r.steps.find(x=>x.details.answered!==undefined)?.details;
        updated={grade,status:r.id==='writing'&&Object.keys(grade.dimensions).length>=3?'verified':r.id==='reading'&&ans?.answered===ans?.total?'verified':'partial',
          fact:`${ans?`${ans.answered}/${ans.total} 项成功写入。`:''}${obs}${r.id==='listening'?'只验证作答和批改链路，不证明听懂音频。':''}`};
        if(r.id==='writingmock'){
          const tabs=p.locator('.test-bottom .answer > span:visible,.t-tabs__nav-item:visible,[role=tab]:visible');
          const found=(await tabs.allInnerTexts()).map(s=>s.trim()),byPart={};const surfaces=new Set();
          for(const k of ['TASK 1','TASK 2']){
            const i=found.findIndex(x=>x.toUpperCase()===k);if(i<0)continue;
            await tabs.nth(i).click();await sleep(700);const body=await pageText(p),m=gradeDetails(body);
            if(Object.keys(m.dimensions).length>=3&&!surfaces.has(body)){byPart[k]=m.dimensions;surfaces.add(body)}
          }
          updated.grade={...grade,parts:byPart};updated.status=Object.keys(byPart).length===2?'verified':'partial';
          updated.fact=`两篇作文已输入并交卷。只读重开后可归属到独立题目的分项评分：${Object.keys(byPart).join('、')||'未逐篇确认'}。`;
          await tr.point(p,'分别核对两篇模考作文',updated.fact,{byPart});obs=updated.fact;
        }
      }else if(r.id==='plan'&&complete){
        const events=diagnosticRows(dir,r);
        if(events.some(e=>e.method==='POST'&&!e.background&&/generate|learning-plan.*(?:plan|submit)/i.test(e.path||''))||ledger.keys.has('plancheck:submit-plan-config'))throw Error('已经存在生成请求或不确定的意向；不重复发起');
        const ret=await plan({p,web,tr});updated={status:ret.status,fact:ret.fact};obs=ret.fact;
      }else if(['vocabulary','sentence'].includes(r.id)){
        await web.entry(p,'基础训练');if(r.id==='sentence')await p.getByText('长难句练习',{exact:true}).click();await sleep(550);
        const card=p.locator('.start-task:visible').first(),label=await card.innerText();
        if(/已完成/.test(label)&&/再来一轮/.test(label)){
          obs='独立重开后，训练卡显示“已完成／再来一轮”。没有开始新一轮。';await tr.point(p,'验证当天挑战的持久完成态',obs,{},'再来一轮');
          updated={status:r.steps.some(s=>/^作答第/.test(s.action))?'verified':'partial',fact:obs};
        }else if(continueTraining&&/继续挑战/.test(label)){
          const x=await quiz({p,web,tr,h,sid:h.session('continuation-tester')},r.id);obs=x.fact;updated={status:x.status,fact:'从已保存的挑战继续。'+x.fact};
        }else{obs='当前挑战尚未显示整套完成，未代为重新开始。';await tr.point(p,'回查训练入口',obs)}
      }else if(r.id==='chat'){
        await p.getByRole('button',{name:'打开学习助手'}).click();await sleep(1500);
        const drawer=p.locator('.t-drawer--open').last(),refresh=drawer.getByRole('button',{name:'刷新历史'});
        if(await refresh.isVisible())await refresh.click();await sleep(1300);
        const s=await drawer.innerText(),prompt='沿用刚才的小标题，把第二步改为五分钟，并说说第一步还剩几分钟。',pos=s.lastIndexOf(prompt);
        if(pos<0){obs='只读抽查未定位原测试会话；没有为了复核重发对话。';await tr.point(p,'回查已有聊天',obs);return}
        const reply=s.slice(pos+prompt.length).split('Ctrl + Enter')[0],math=/15|十五/.test(reply),title=reply.includes('晨读清单');
        obs=`已定位原测试的第二条消息及后续回复；正确时间：${math?'是':'未见'}，约定标题：${title?'是':'未见'}。`;
        await tr.point(p,'核对已有多轮对话',obs,{math,title},'刷新历史');updated={fact:obs,status:math&&title?'verified':'partial'};
      }
    })}catch(e){obs='补证受阻：'+clean(e.message).split('\n')[0].slice(0,160)}
    if(tr){r.steps.push(...tr.steps);r.extraDiagnostics=[...(r.extraDiagnostics||[]),id]}
    if(updated)Object.assign(r,updated);
    if(!obs)return;
    const sid=h.session('evidence-review'),d=classify(diagnosticRows(dir,r));
    const a=await h.ask(sid,'独立复核更新的产品证据。不要将HTTP 200等同于评分正确，避免想象服务端细节。写观察、可检验的假设、下一步；每项小于100字。JSON {"note":"...","hypothesis":"...","next":"..."}。',{goal:CASES[r.id][1],observed:obs,technical:summaryOf(d)},o=>['note','hypothesis','next'].every(k=>typeof o[k]==='string'&&o[k].length>0&&o[k].length<550));
    reviews[reviews.findIndex(x=>x.id===r.id)]={id:r.id,sid,observed:obs,...a};
    save(dir,'cases/'+r.id+'.json',r);save(dir,'results.json',rows);save(dir,'reviews.json',reviews);console.log(r.id,r.status,obs);
  }
  for(const r of [...rows].sort((a,b)=>Number(b.id==='plan')-Number(a.id==='plan')))if((!only||only.includes(r.id))&&['plan','reading','listening','writing','writingmock','chat','vocabulary','sentence'].includes(r.id))await one(r);
  const s=await h.ask(lead,'选择最重要的1至4个已有场景，JSON {"priorities":["id"]}。',rows.map(r=>({id:r.id,status:r.status,fact:r.fact})),o=>Array.isArray(o.priorities)&&o.priorities.length>0&&o.priorities.length<=4&&o.priorities.every(k=>rows.some(r=>r.id===k)));
  save(dir,'summary.json',s);render(dir);const verification=verifyFull(dir);save(dir,'run.json',{...orig,model:MODEL,verification,reconciliation:{lead,original:'first-pass/',completePlan:complete}});console.log(verification);
}finally{delete auth.password;delete auth.email;await web.close();await h.close()}
