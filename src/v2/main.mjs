import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {Harness,MODEL,ROOT} from '../harness.mjs';
import {FullBrowser,Ledger,Trail,save,pageText,sleep} from './runtime.mjs';
import {classify,clean,safePath} from './diagnostics.mjs';
import {CASES,executeCase,inventory,gradeDetails,gradeSignal,writingMockRubrics} from './journeys.mjs';
import {render,verifyFull,summaryOf} from './report.mjs';
import {fullIntake} from './intake.mjs';
import {canCapture} from './screenshots.mjs';
const rd=(d,n)=>JSON.parse(fs.readFileSync(path.join(d,n),'utf8'));
async function pool(list,n,fn){const out=[];let i=0;const s=await Promise.allSettled(Array.from({length:Math.min(n,list.length)},async()=>{while(i<list.length){const ix=i++;out[ix]=await fn(list[ix],ix)}}));
  const e=s.find(s=>s.status==='rejected');if(e)throw e.reason;return out}
const str=v=>typeof v==='string'&&v.length>0&&v.length<550;
async function main(){
  const args=process.argv.slice(2);
  if(args[0]==='verify'){console.log(verifyFull(path.resolve(args[1])));return}
  if(args[0]==='render'){const d=path.resolve(args[1]);render(d);console.log(verifyFull(d));return}
  const selected=args.find(x=>x.startsWith('--cases='))?.slice(8).split(',')||Object.keys(CASES);
  if(!selected.length||new Set(selected).size!==selected.length||selected.some(k=>!Object.hasOwn(CASES,k)))throw Error('未知或重复的场景');
  const sample=Number(args.find(x=>x.startsWith('--sample='))?.slice(9)||1);
  if(!Number.isInteger(sample)||sample<1||sample>5)throw Error('样本序号须为1到5');
  if(args.some(x=>x!=='--example'&&!x.startsWith('--cases=')&&!x.startsWith('--sample=')))throw Error('支持 --example, --sample=2 和 --cases=plan,chat,...');
  if(!process.env.HEPAI_API_KEY)throw Error('缺少 HEPAI_API_KEY');
  const {task,auth}=await fullIntake(args.includes('--example'));
  await runEvaluation({task,auth,selected,sample});
}

export async function runEvaluation({task,auth,selected=Object.keys(CASES),sample=1,resumeChat=false},onEvent=()=>{}){
  if(!process.env.HEPAI_API_KEY)throw Error('缺少 HEPAI_API_KEY');
  const site=rd(ROOT,'adapters/engenius.json');
  const run='v2-'+new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,5),dir=path.join(ROOT,'runs',run);
  for(const n of ['evidence','diagnostics','cases'])fs.mkdirSync(path.join(dir,n),{recursive:true});
  fs.writeFileSync(path.join(dir,'effects.ndjson'),'');const ledger=new Ledger(dir);
  console.log('运行目录：'+dir);
  const log=(phase,message,detail={})=>{
    const event={at:new Date().toISOString(),run,phase,message,...detail};
    console.log(message);fs.appendFileSync(path.join(dir,'progress.ndjson'),JSON.stringify(event)+'\n');onEvent(event);
  };
  let phase='login',h,loginStep='初始化 DeepSeek Harness';
  const web=new FullBrowser(site,dir);
  try{
    log(phase,auth.mode==='manual'?'请在新打开的浏览器窗口中登录。':'正在登录测试账号。',{kind:'stage'});
    h=new Harness(e=>fs.appendFileSync(path.join(dir,'audit.ndjson'),JSON.stringify({time:new Date().toISOString(),...e})+'\n'));
    const runtime=await h.init();loginStep='启动 Chrome';await web.open(auth.mode==='manual');
    loginStep='验证账号';const landing=await web.login(auth);delete auth.password;delete auth.email;
    save(dir,'intake.json',{version:2,task,cases:selected,sample,origin:site.origin,model:MODEL,landing,auth:auth.mode,scope:'本人测试账号；学习内容写入、AI对话、生成和评分；不支付、不删除、不修改账号。'});
    phase='discovery';log(phase,'登录成功，正在整理一级及二级功能入口。',{kind:'stage'});
    const lead=h.session('lead'),mods=selected.length===Object.keys(CASES).length?site.navigation:[...new Set(selected.map(k=>CASES[k][0]))];
    const inv=await pool(mods,2,async(mod,i)=>{
      const mapped=await web.scenario('map'+i,false,p=>inventory(p,web,mod)),sid=h.session('scout');
      const a=await h.ask(sid,'你是功能探查员，针对这些真实页面列出一至三个重要体验目标，不能把可见当成完成。JSON {"targets":["..."]}。',
        mapped,o=>Array.isArray(o.targets)&&o.targets.length>=1&&o.targets.length<=3&&o.targets.every(str));return {...mapped,sid,...a}});
    save(dir,'inventory.json',inv);
    phase='planning';log(phase,'功能清单已整理，正在为每条业务路径编写测试计划。',{kind:'stage'});
    const d=await h.ask(lead,'作为负责人，将所有可执行场景按价值排序。order 必须准确包含输入的每个英文 id 且不重复。JSON {"order":["id"],"focus":"本次重点"}。',
      {task,scenarios:selected.map(id=>({id,goal:CASES[id][1]})),inventory:inv.map(i=>({module:i.module,targets:i.targets}))},
      o=>Array.isArray(o.order)&&o.order.length===selected.length&&selected.every(k=>o.order.includes(k))&&str(o.focus));
    const plans=await pool(d.order,2,async id=>{const sid=h.session('tester');
      const a=await h.ask(sid,'为该业务设计2到4个可检验步骤，注明输入、操作、预期终态；不付款或重复提交。JSON {"plan":["..."]}。',
        {task,module:CASES[id][0],goal:CASES[id][1],accept:CASES[id][2],map:inv.find(i=>i.module===CASES[id][0])?.views},
        o=>Array.isArray(o.plan)&&o.plan.length>=2&&o.plan.length<=4&&o.plan.every(str));return {id,sid,...a}});
    save(dir,'plans.json',{lead,focus:d.focus,tasks:plans});
    phase='execution';log(phase,`已把 ${plans.length} 条业务路径派给体验员。`,{kind:'stage',total:plans.length});
    const rows=await pool(plans,2,async job=>{
      const {id,sid}=job;let tr;let outcome;let last;
      const failure=async(p,diag,e)=>{
        tr??=new Trail(id,dir,diag,ledger);
        const page=tr.page||p,issue=clean(e.message).split('\n')[0].slice(0,180);
        const body=canCapture(page)?await pageText(page).catch(()=>''):'';
        const terms=(body.match(/生成失败|请检查网络|获取数据出错|提交成功|提交失败|加载失败|未连接|评分中|查看解析/g)||[]).slice(-6);
        const failed={status:'blocked',fact:'未能完成本路径：'+issue,reviewPath:page?.url()};
        await tr.finish(page,failed,{visibleSignals:terms});return failed;
      };
      try{outcome=await web.scenario(id,true,async(p,diag)=>{
        tr=new Trail(id,dir,diag,ledger);await tr.point(p,'进入已登录测试环境','已验证学习首页可访问。',{},null,{picture:false});
        let result;
        try{result=await executeCase(id,{p,web,tr,h,sid,sample,resumeChat})}
        catch(e){return failure(p,diag,e)}
        await tr.finish(p,result);
        return result;
      },async(p,diag,e)=>{outcome=await failure(p,diag,e)})}catch(e){outcome??={status:'blocked',fact:clean(e.message).split('\n')[0].slice(0,180)}}
      last=outcome.reviewPath;delete outcome.reviewPath;
      // Only navigations observed on this product may become a non-mutating verification target.
      let revisit=null;if(last)try{const u=new URL(last);if(u.origin===site.origin&&!/\/(?:practice(?:-topic)?|exam|vocabulary-test|sentence-test)\//.test(u.pathname))revisit=u.origin+u.pathname}catch{}
      const row={id,...outcome,steps:tr?.steps||[],revisit};save(dir,'cases/'+id+'.json',row);
      log(phase,`${id}: ${row.status}，${row.steps.length} 条步骤证据`,{kind:'case',id,status:row.status});return row;
    });
    save(dir,'results.json',rows);
    phase='review';log(phase,'独立复核员正在核对页面结果与浏览器证据。',{kind:'stage'});
    const reviews=await pool(rows,2,async r=>{
      const sid=h.session('reviewer');let observed='无法独立重现；未重复触发业务动作。';
      try{observed=await web.scenario('review-'+r.id,false,async(p,diag)=>{
        if(r.revisit)await p.goto(r.revisit,{waitUntil:'domcontentloaded',timeout:18000});else await web.entry(p,CASES[r.id][0]);
        await sleep(1200);let s=await pageText(p);
        const trail=new Trail(r.id+'review',dir,diag,ledger),raw=web.diagnostics[r.id]?.rows||[];
        if(r.id==='plan'&&raw.some(e=>e.kind==='response'&&e.status===202&&e.method==='POST'&&e.path.endsWith('/regenerate'))){
          let m=s.match(/已生成\s*(\d+)\s*\/\s*(\d+)\s*天/);
          for(let i=0;i<6&&!Number(m?.[1])&&!/计划生成失败/.test(s);i++){await sleep(15000);await p.reload({waitUntil:'domcontentloaded'});await sleep(850);s=await pageText(p);m=s.match(/已生成\s*(\d+)\s*\/\s*(\d+)\s*天/)}
          const ready=Number(m?.[1])>0&&/任务|去练习/.test(s);await trail.point(p,'复核异步生成终态',ready?`首批学习任务已可见：${m[0]}。`:'HTTP 202 已受理，独立观察窗口内未证实任务就绪。',{progress:m?.[0]||null},ready?'查看任务':'备考计划',{kind:ready?'result':'partial'});
          if(ready){r.status='verified';r.fact=`HTTP 202 已受理；独立会话重开后显示“${m[0]}”，任务入口可见。`}
        }
        const reviewable=Boolean(r.revisit&&/(?:analyse|analysis|report|result)/i.test(new URL(r.revisit).pathname));
        if(r.id==='writingmock'&&r.coverage?.ready&&reviewable){
          const parts=await writingMockRubrics(p,r.steps,(part,rubric)=>trail.point(p,`复核写作模考第 ${part} 篇`,
            rubric?'已匹配本次作文原文和分项评分。':'本页未能同时确认本次原文和对应分项评分。',{part,rubric},null,{kind:rubric?'result':'partial'}));
          const count=Object.keys(parts).length;
          await trail.point(p,'逐篇匹配原作文与分项评分',`核对 ${count}/2 篇本次提交的原文与对应分项评分，没有重新交卷。`,{parts},null,{kind:count===2?'result':'partial',picture:!trail.steps.length});
          r.grade={...r.grade,parts};
          if(count===2){r.status='verified';r.fact='两篇作文均已写入并交卷；独立重开结果页后，逐篇以本次原文确认了对应的分项评分。'}
        }else if(reviewable&&gradeSignal(s,p.url(),'previous-practice').verified){
          const g=gradeDetails(s);await trail.point(p,'独立重开原答卷结果页','核对同一份结果，而非重新交卷。',g,g.accuracy?'准确率':'Lexical Resource',{kind:'result'});r.grade={...r.grade,...g};
          if(r.id==='writing'&&Object.keys(g.dimensions).length>=3&&r.steps.some(x=>x.details?.words>=x.details?.minimum)){r.status='verified';r.fact='提交的合规字数作文已在同一结果地址获得分项批改：'+Object.entries(g.dimensions).map(([k,v])=>`${k} ${v}/9`).join('、')+'。'}
          if(['reading','readingmock','listening','listeningmock'].includes(r.id)&&r.coverage?.ready&&
            (!r.id.startsWith('listening')||r.audio?.length===r.coverage.expectedParts&&r.audio.every(a=>a.playback))){
            r.status='verified';r.fact=`${r.coverage.used}/${r.coverage.total} 个作答项已写入并回读；独立重开该次交卷进入的结果页，观察到评分或逐题校对。`+
              (r.id.startsWith('listening')?' 已观察到各段播放时间推进；作答为受控输入，只验证交互流程。':'');
          }
        }
        if(trail.steps.length){r.steps.push(...trail.steps);r.extraDiagnostics=['review-'+r.id];save(dir,'cases/'+r.id+'.json',r)}
        const terms=[...new Set(s.match(/旧计划任务结构与 V3 不兼容|备考计划生成失败|计划生成失败|生成中|生成失败|加载失败|异常问题|成绩报告|正确答案|参考答案|作文批改|查看解析|得分|练习记录/g)||[])];
        return `独立只读上下文重新打开 ${safePath(p.url())}；可见：${terms.slice(0,8).join('、')||'未见可验证的结果标识'}。这不是再次提交。`;
      })}catch{}
      const di=classify(web.diagnostics[r.id]?.rows||[]);const a=await h.ask(sid,'你是前端开发者兼独立体验复核员。结合时间线，明确页面现象、可见技术信号及证据局限，严禁断言后端内部根因。给一个具体核查建议。完全没证据时 hypothesis 写“证据不足”。JSON {"note":"...","hypothesis":"...","next":"..."}，每项最多100字。',
        {goal:CASES[r.id][1],fact:r.fact,steps:r.steps.map(x=>({action:x.action,observation:x.observation})),observed,browser:summaryOf(di)},
        o=>str(o.note)&&str(o.hypothesis)&&str(o.next));return {id:r.id,sid,observed,...a}});
    save(dir,'reviews.json',reviews);save(dir,'results.json',rows);
    phase='report';log(phase,'正在汇总发现、建议和证据，生成最终报告。',{kind:'stage'});
    const summary=await h.ask(lead,'为用户排列值得优先阅读的结论，选择1至4个已有用例 id，不要发明标识。JSON {"priorities":["id"]}。',
      rows.map(r=>({id:r.id,status:r.status,fact:r.fact})),o=>Array.isArray(o.priorities)&&o.priorities.length>0&&o.priorities.length<=4&&new Set(o.priorities).size===o.priorities.length&&o.priorities.every(x=>selected.includes(x)));
    save(dir,'summary.json',summary);render(dir);const verification=verifyFull(dir);
    save(dir,'run.json',{run,version:2,state:'report-verified',model:MODEL,runtime,verification});console.log('报告已校验：',verification);
    return {run,verification};
  }catch(e){
    // Browser errors during form actions can include the filled value in their call log.
    const message=e.code==='TEST_LOGIN_FAILED'?e.message:phase==='login'?`启动未完成（${loginStep}）。没有开始业务用例。`:clean(e.message).slice(0,300);
    save(dir,'run.json',{run,version:2,state:'incomplete',phase,message});
    throw Object.assign(new Error(message),{code:e.code==='TEST_LOGIN_FAILED'?'TEST_LOGIN_FAILED':undefined});
  }
  finally{delete auth.password;delete auth.email;await Promise.allSettled([web.close(),h?.close()])}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(e=>{console.error(clean(e.message));process.exitCode=1});
}
