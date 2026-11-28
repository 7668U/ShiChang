import fs from 'node:fs';
import path from 'node:path';
import {MODEL} from './harness.mjs';

const text=(v,max=420)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
const list=(a,check,min=0,max=14)=>Array.isArray(a)&&a.length>=min&&a.length<=max&&a.every(check);
export const sameSet=(a,b)=>Array.isArray(a)&&a.length===b.length&&new Set(a).size===b.length&&b.every(x=>a.includes(x));
export function planValid(o,ev){
  return list(o.tests,t=>t&&text(t.goal)&&text(t.setup)&&text(t.steps)&&text(t.success)&&
    (t.view===null||ev.choices.includes(t.view))&&list(t.signals,s=>ev.signals.includes(s),0,4),1,2);
}
export function judge(test,ev,opened,baseline) {
  if(!opened)return 'blocked';
  if(test.signals.some(s=>!ev.signals.includes(s)))return 'not_observed';
  if(!test.signals.length && !test.view && ev.path===baseline.path)return 'insufficient';
  if(test.view && ev.path===baseline.path && JSON.stringify(ev.signals)===JSON.stringify(baseline.signals)
    && JSON.stringify(ev.choices)===JSON.stringify(baseline.choices))return 'insufficient';
  return 'observed';
}
export function reviewStatus(issue,ev) {
  return !ev?'blocked':ev.signals.includes(issue)?'reobserved':'not_reobserved';
}
const info=e=>({id:e.id,module:e.module,path:e.path,signals:e.signals,choices:e.choices,issues:e.issues,blocked:e.blocked});
const save=(dir,name,v)=>fs.writeFileSync(path.join(dir,name),JSON.stringify(v,null,2));
async function pool(items,limit,fn) {
  const results=Array(items.length);let idx=0;
  const workers=Array.from({length:Math.min(items.length,limit)},async()=>{while(idx<items.length){const i=idx++;results[i]=await fn(items[i],i)}});
  const settled=await Promise.allSettled(workers);const failed=settled.find(s=>s.status==='rejected');if(failed) throw failed.reason;return results;
}
const ms={
  observed:'已观察到约定的页面信号',not_observed:'预期信号未观察到',insufficient:'证据不足',blocked:'受阻',
  reobserved:'独立会话再次观察到提示',not_reobserved:'独立会话未再次观察到提示',sample:'抽查完成'
};
export async function runWorkflow({h,web,site,dir,task,authMode,landing}) {
  const write=(n,x)=>save(dir,n,x), progress=m=>{console.log(m);fs.appendFileSync(path.join(dir,'progress.ndjson'),JSON.stringify({at:new Date().toISOString(),stage:m})+'\n')};
  write('intake.json',{task,product:site.product,origin:site.origin,loginMode:authMode,landing,model:MODEL,
    scope:'只读页面体验，禁发消息、提交、生成与重试；只向 HEPAI 发送允许的界面词条和测评任务。'});
  const lead=h.session('lead');
  progress('主会话：识别入口与派单');
  const home=await web.withPage(async(p,g)=>{await web.settle(p);return web.capture(p,g,'entry','今日学习')});
  if(!home.entryLabels.length) throw Error('No authorized visible entry points');
  const dispatch=await h.ask(lead,'你是测评负责人。按用户任务决定入口探查顺序，必须将每个可见入口原样列一次。JSON: {"order":["入口"],"rationale":"分工理由"}。',
    {task,entries:home.entryLabels},o=>sameSet(o.order,home.entryLabels)&&text(o.rationale));
  write('dispatch.json',{lead,entries:home.entryLabels,...dispatch});
  progress(`探查：${dispatch.order.length} 个可见入口，最多双路并行`);
  const inventory=await pool(dispatch.order,2,async(module,i)=>{
    const sid=h.session('scout'),id='M'+(i+1);
    let ev;
    try{ev=await web.withPage(async(p,g)=>{await web.entry(p,module);return web.capture(p,g,'scout',module)})}
    catch{ return {id,module,scout:sid,status:'blocked',reason:'独立会话未能打开入口'} }
    const found=await h.ask(sid,'你是结构探查员，不下结论。仅从 signals 选取最多 6 个原样词条作为功能线索；按钮只说明入口可见，不说明行为成功。JSON: {"features":["原词"],"boundary":"尚未验证的实际用户任务，最多70字"}。',
      info(ev),o=>list(o.features,s=>ev.signals.includes(s),0,6)&&text(o.boundary));
    return {id,module,scout:sid,status:'mapped',ev:ev.id,found};
  });
  write('inventory.json',inventory);
  const lookup=id=>web.evidence.find(e=>e.id===id);
  const mapped=inventory.filter(i=>i.ev),mappedIds=mapped.map(i=>i.id);
  if(!mappedIds.length)throw Error('All authorized modules blocked; no experience can be claimed.');
  const board=await h.ask(lead,'你已收到全部探查员结果。将每个可测模块分别派给体验员，指定最有价值的具体检查目标；再选择两个不同模块组成同一用户的导航旅程（只有一个模块时用同一模块）。不要要求提交或生成内容。JSON: {"tasks":[{"id":"M1","brief":"具体目标"}],"journey":{"from":"M1","to":"M2","goal":"用户意图"}}。',
    {task,modules:mapped.map(i=>({id:i.id,module:i.module,found:i.found}))},
    o=>list(o.tasks,t=>mappedIds.includes(t.id)&&text(t.brief),1,mappedIds.length)&&sameSet(o.tasks.map(t=>t.id),mappedIds)&&
      mappedIds.includes(o.journey?.from)&&mappedIds.includes(o.journey?.to)&&(mappedIds.length===1||o.journey.from!==o.journey.to)&&text(o.journey.goal));
  write('assignments.json',board);
  progress('计划：体验员逐模块写测试条件、步骤、判据，全部计划写入后才开始执行');
  const plans=await pool(inventory.filter(i=>i.ev),2,async item=>{
    const sid=h.session('tester'),ev=lookup(item.ev);
    const plan=await h.ask(sid,`你是体验员。结合用户任务与探查证据设计1或2个可执行的只读测试。每条写用户目标、初始状态、操作和可观察成功条件。执行器会从首页打开该模块，view=null 代表只查看入口页，否则只可点击 choices 中一个原词。如果 choices 非空，至少有一个用例实际切入非空二级 view。signals 只能选该页观测清单中的词，最多4个；二级页内容未知时填空数组，让执行器验证页面或可见状态是否变化。只断言界面是否展示，不断言后端功能。避免重复。JSON: {"tests":[{"goal":"...","setup":"...","steps":"...","success":"...","view":null,"signals":["原词"]}]}。`,
      {task,assignment:board.tasks.find(t=>t.id===item.id).brief,inventory:item.found,...info(ev)},o=>planValid(o,ev)&&(!ev.choices.length||o.tests.some(t=>t.view)));
    return {...item,tester:sid,tests:plan.tests.map((t,i)=>({...t,id:`${item.id}-T${i+1}`}))};
  });
  write('plans.json',plans);
  progress('实测：新浏览器上下文执行计划，并核对页面状态');
  const results=(await pool(plans,2,async plan=>{
    const rows=[];
    for(const t of plan.tests){
      try {
        const row=await web.withPage(async(p,g)=>{
          await web.entry(p,plan.module);const before=await web.capture(p,g,'experience',plan.module);
          let ev=before,opened=true;
          if(t.view){opened=await web.checkView(p,t.view);if(opened)ev=await web.capture(p,g,'experience-view',plan.module)}
          return {id:t.id,module:plan.module,goal:t.goal,view:t.view,expected:t.signals,
            evidence:before.id===ev.id?[ev.id]:[before.id,ev.id],status:judge(t,ev,opened,t.view?before:home)};
        });rows.push(row);
      }catch{rows.push({id:t.id,module:plan.module,goal:t.goal,view:t.view,expected:t.signals,evidence:[],status:'blocked'})}
    }
    const note=await h.ask(plan.tester,'你是负责本模块的体验员。依据记录用一句话区分可见界面和未经验证的行为。JSON: {"note":"限80字"}。',
      rows.map(r=>({...r,observations:r.evidence.map(id=>info(lookup(id)))})),o=>text(o.note));
    return rows.map(r=>({...r,note:note.note}));
  })).flat();
  write('results.json',results);
  const from=mapped.find(i=>i.id===board.journey.from).module,to=mapped.find(i=>i.id===board.journey.to).module;
  let journey={...board.journey,from,to,status:'blocked',evidence:[]};
  try {journey=await web.withPage(async(p,g)=>{
    await web.entry(p,from);const a=await web.capture(p,g,'journey-from',from);
    await web.entry(p,to);const b=await web.capture(p,g,'journey-to',to);
    return {...journey,status:a.path!==b.path?'observed':'insufficient',evidence:[a.id,b.id]};
  })}catch{}
  write('journey.json',journey);
  // Use the strongest, most specific label per page (avoid "生成失败" and its longer equivalent).
  const reviewQueue=[];
  for(const e of [...web.evidence]) {
    for(const issue of e.issues.filter(s=>!e.issues.some(other=>other!==s&&other.includes(s)))) {
      if(!reviewQueue.some(i=>i.module===e.module&&i.issue===issue))
        reviewQueue.push({module:e.module,issue,initial:e.id,view:results.find(r=>r.evidence.at(-1)===e.id)?.view||null});
    }
  }
  for(const row of results.filter(r=>r.status!=='observed')){
    reviewQueue.push({module:row.module,initial:row.evidence.at(-1)||null,caseId:row.id,view:row.view,expected:row.expected});
  }
  if(!reviewQueue.length && plans.length)reviewQueue.push({module:plans[0].module,initial:plans[0].ev,sample:true});
  write('review-queue.json',reviewQueue);
  progress(`独立复核：${reviewQueue.length} 项，Reviewer 不继承体验员对话`);
  const reviews=await pool(reviewQueue,2,async issue=>{
    const reviewer=h.session('reviewer');let again=null,opened=true,baseline=home;
    try{again=await web.withPage(async(p,g)=>{await web.entry(p,issue.module);if(issue.view){baseline=await web.capture(p,g,'review-before',issue.module);opened=await web.checkView(p,issue.view)}return web.capture(p,g,'review',issue.module)})}catch{}
    const status=!again||!opened?'blocked':issue.sample?'sample':issue.issue?reviewStatus(issue.issue,again):
      judge({view:issue.view,signals:issue.expected},again,opened,baseline);
    const note=await h.ask(reviewer,'独立复核员：对照两次观察。区分“页面显示了提示”和“功能失效”，不推断根因。给出一个有区分力的下一步；若需写入或额度说明需另行授权。JSON: {"finding":"限90字","next":"限70字"}。',
      {subject:issue,status,initial:issue.initial?info(lookup(issue.initial)):null,fresh:again?info(again):null},o=>text(o.finding)&&text(o.next));
    return {...issue,reviewer,fresh:again?.id??null,status,...note};
  });
  write('reviews.json',reviews);
  progress('主会话：对照覆盖清单与复核证据形成报告');
  write('evidence-index.json',web.evidence);
  return finishReport({h,site,dir,task,landing,lead,inventory,plans,results,journey,reviews,evidence:web.evidence});
}
export async function finishReport({h,site,dir,task,landing,lead,inventory,plans,results,journey,reviews,evidence}){
  const write=(n,v)=>save(dir,n,v);
  // Bind each claim to a concrete packet up front. The writer must not invent evidence references.
  const packets=[
    ...reviews.map(r=>({subject:`${r.module} ${r.issue||r.view||'抽查'}`,status:r.status,refs:[r.initial,r.fresh].filter(Boolean),
      fact:r.issue?(r.status==='reobserved'?`「${r.module}」在初测和独立复核时都显示“${r.issue}”。这证实了可见提示，不代表已验证后台失败。`:
        `「${r.module}」初测出现“${r.issue}”；复核结果：${ms[r.status]||r.status}。`):
        `「${r.module}」${r.view?`的「${r.view}」操作`: '的界面抽查'}：${ms[r.status]||r.status}。不据此推断业务功能成败。`})),
    {subject:`导航：${journey.from} → ${journey.to}`,status:journey.status,refs:journey.evidence,
      fact:`在同一浏览器会话中从「${journey.from}」前往「${journey.to}」：${ms[journey.status]}。`},
    ...results.filter(r=>r.view&&r.status==='observed').map(r=>({subject:`${r.module} / ${r.view}`,status:r.status,refs:r.evidence,
      fact:`从「${r.module}」选择「${r.view}」后，实测观察到页面或内容信号变化。验证范围限于界面。`}))
  ].filter(p=>p.refs.length).map((p,i)=>({...p,key:i+1,observations:p.refs.map(id=>info(evidence.find(e=>e.id===id)))}));
  const result=await h.ask(lead,`你是测评总负责人，根据证据包选择并排序最有价值的发现，兼顾可完成的用户路径和摩擦。JSON 仅含 findings 数组和 next 字符串。findings 是2至4个对象，每个仅含 n（证据包数字编号）与 note（选择原因）。n 只能为以下数字之一：${packets.map(x=>x.key).join(',')}。不要返回证据ID、用例号、引用数组或 Markdown。next 只写建议下一步如何验证，不假设需要修复、不推断根因。`,
    {task,packets},o=>list(o.findings,x=>x&&Number.isInteger(x.n)&&packets.some(p=>p.key===x.n)&&text(x.note),1,4)
    &&new Set(o.findings.map(x=>x.n)).size===o.findings.length&&text(o.next));
  const report={highlights:result.findings.map(x=>{const p=packets.find(p=>p.key===x.n);
    return {claim:p.fact,refs:p.refs}}),next:result.next};
  write('summary.json',report);
  const link=id=>`[${id}](evidence/${id}.json)`;
  const lines=[`# ${site.product} · 产品体验测评`, '',`任务：${task}`,``, `模型：\`${MODEL}\`（HEPAI，经 DeepSeek Harness）  `,
    `登录后落点：\`${landing}\`。本次只验证页面可达性、界面线索与只读切换，不代表训练、提交、生成或后端功能已通过。`,'',
    '## 结论','',...report.highlights.map(x=>`- ${x.claim} ${x.refs.map(link).join('、')}`),'',
    `## 覆盖与证据`,'',`发现 ${inventory.length} 个获准入口，已探查 ${plans.length} 个；执行 ${results.length} 个界面用例，独立复核 ${reviews.length} 项。未列入只读范围的入口和页面只作为线索，不计入已测。`,'',
    ...inventory.map(i=>`- **${i.module}**：${i.found?.features.join('、')||'未观察到可分类的细项'}。${i.ev?link(i.ev):'受阻'}`),'',
    '## 体验记录','',...results.map(r=>`- **${r.id} · ${r.module}**：${r.goal}。${ms[r.status]}；检查项：${r.expected.join('、')||'页面变化'}。${r.evidence.map(link).join('、')}`),'',
    '## 跨模块旅程','',`${journey.goal}。同一会话从「${journey.from}」导航至「${journey.to}」：${ms[journey.status]}。只验证导航，不推断底层任务完成。${journey.evidence.map(link).join('、')}`,'',
    '## 独立复核','',...reviews.flatMap(r=>[`- **${r.module} · ${r.issue||r.caseId||'常规抽查'}**：${ms[r.status]||r.status}。${[r.initial,r.fresh].filter(Boolean).map(link).join('、')}`,`  ${r.finding} 下一步：${r.next}`]),'',
    '## 范围与局限','',`只用了一个账号和桌面 Chrome。独立会话使用同一测试身份，并非第二个独立用户。登录后的浏览器禁止非只读请求及 WebSocket；这些限制可能影响内容加载，错误提示不能单独证明服务故障。截图是经筛选的界面片段，不是整页视觉评审。`,'',
    `建议下一轮：${report.next}`,'',`[详细计划](plans.json) · [体验清单](inventory.json) · [实测结果](results.json) · [独立复核](reviews.json) · [证据索引](evidence-index.json) · [角色与模型调用](audit.ndjson)`];
  fs.writeFileSync(path.join(dir,'report.md'),lines.join('\n'));
  write('evidence-index.json',evidence);
  return {entries:inventory.length,plans:plans.length,tests:results.length,observed:results.filter(r=>r.status==='observed').length,
    reviews:reviews.length,reobserved:reviews.filter(r=>r.status==='reobserved').length,evidence:evidence.length};
}
