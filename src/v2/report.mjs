import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {MODEL} from '../harness.mjs';
import {digest} from '../browser.mjs';
import {classify} from './diagnostics.mjs';
import {CASES} from './journeys.mjs';
import {save} from './runtime.mjs';
import {shotFor,shotKinds} from './screenshots.mjs';
const status={verified:'已验证',partial:'部分完成',blocked:'受阻',failed:'观察到失败'};
const rd=(d,n)=>JSON.parse(fs.readFileSync(path.join(d,n),'utf8'));
export const diagnosticRows=(dir,r)=>[r.id,...r.extraDiagnostics||[]].flatMap(id=>rd(dir,`diagnostics/${id}.json`));
export function summaryOf(d){
  const symptoms=[];
  if(d.http.length)symptoms.push('HTTP 错误：'+d.http.map(x=>`[${x.phase}，+${(x.t/1000).toFixed(1)}s] ${x.method} ${x.path} → ${x.status}（${x.ms}ms）`).join('；'));
  if(d.js.length)symptoms.push('未捕获前端异常：'+d.js.map(x=>x.message).join('；'));
  if(d.transport.length)symptoms.push('网络传输失败：'+d.transport.map(x=>`${x.path} ${x.message}`).join('；'));
  if(d.policy.length)symptoms.push('测评器拦截：'+d.policy.map(x=>x.method+' '+x.path).join('；'));
  if(d.slow.length)symptoms.push('慢响应（≥3.5 秒，指响应头出现时间）：'+d.slow.map(x=>`${x.path} ${x.ms} ms`).join('；'));
  if(d.console.length)symptoms.push(`浏览器有 ${d.console.length} 类控制台错误；见原始诊断分类。`);
  return symptoms.length?symptoms:['未捕捉到能定位故障的 HTTP 错误、传输失败或未捕获 JS 异常；这不证明后端没有问题。'];
}
export function render(dir){
  const intake=rd(dir,'intake.json'),inventory=rd(dir,'inventory.json'),board=rd(dir,'plans.json'),rows=rd(dir,'results.json'),reviews=rd(dir,'reviews.json'),lead=rd(dir,'summary.json');
  const lines=['# Engenius Bot｜学习业务全流程测评','',`任务：${intake.task}`,'',`环境：桌面 Chrome、一个已授权测试账号；由 DeepSeek Harness 经 HEPAI 调用 \`${MODEL}\`。观察窗口为本次运行，不代表其他账号或时段。`,'','## 执行结论','',
    `本次发现 ${inventory.length} 个一级模块，实测 ${rows.length} 条业务路径。${Object.entries(status).map(([s,n])=>`${n} ${rows.filter(r=>r.status===s).length}`).join('，')}。各计数针对业务路径，不是网站全部功能的通过率。`,'',
    ...lead.priorities.map(k=>`- **${CASES[k][0]} / ${k}**：${rows.find(r=>r.id===k).fact}`),'',
    '## 功能覆盖地图','',...inventory.map(m=>`- **${m.module}**：${m.views.map(v=>v.view).join('、')}。可见操作包括：${[...new Set(m.views.flatMap(v=>v.controls))].slice(0,18).join('、')||'无可分类操作'}。`),'',
    '覆盖地图记载现场打开的页面，不把书册、日期、每一道题或整套模考计为已测试。各入口实际执行到哪一步，以下列证据为准。','',
    '## 逐项实测与开发者诊断',''];
  for(const r of rows){
    const p=board.tasks.find(t=>t.id===r.id),review=reviews.find(x=>x.id===r.id),di=classify(diagnosticRows(dir,r));
    lines.push(`### ${CASES[r.id][0]} · ${r.id}｜${status[r.status]}`,'',`**用户目标：** ${CASES[r.id][1]}`,`**成功判据：** ${CASES[r.id][2]}`,`**计划：** ${p.plan.join('；')}`,`**结论：** ${r.fact}`,'','| 步骤 | 实际观察 | 证据 |','|---|---|---|');
    for(const s of r.steps){const esc=v=>String(v).replaceAll('|','／').replaceAll('\n',' ');lines.push(`| ${esc(s.action)} | ${esc(s.observation)} | [${s.id}](evidence/${s.id}.json)${s.png?` · [截图](${s.png})`:''} |`)}
    const pictures=r.steps.map(shotFor).filter(Boolean);
    if(pictures.length){
      lines.push('','**现场截图**','');
      for(const shot of pictures){
        const title=`${shot.label} · ${shot.action}`.replace(/[\[\]\r\n]/g,' ');
        lines.push(`**${title}** · [${shot.id}](evidence/${shot.id}.json)`,'',
          `![${title}](evidence/${shot.id}.png)`,'',String(shot.observation).replaceAll('\n',' '),'');
      }
    }
    for(const s of r.steps.filter(s=>s.capture?.state==='unavailable'&&s.capture.kind!=='step')){
      lines.push('',`未能取得「${s.action}」的截图：${s.capture.reason}。见 [${s.id}](evidence/${s.id}.json)。`);
    }
    lines.push('','**开发者工具观察：**',...summaryOf(di).map(l=>'- '+l),[r.id,...r.extraDiagnostics||[]].map(id=>`[开发者时间线：${id}](diagnostics/${id}.json)`).join(' · '),'',
      `**独立复核：** ${review.observed} ${review.note}`,`**可能原因（非定论）：** ${review.hypothesis}`,`**下一步：** ${review.next}`,'');
  }
  lines.push('## 未验证与边界','','- 本报告没有进行支付、删除、修改账户资料、读取其他账号或安全渗透测试。不会把生产接口失败推断为具体数据库或源码缺陷。','- 没有测试教学评分与人工考官的一致性；听力受控答案与合成口语不等于真人测听或真人发音。','- 若提交后的页面没有显示可归属本次的成绩，即使请求返回 200，也不会记为评分通过。空状态、应用拦截和站点错误分别记录。','','[任务及授权](intake.json) · [体验清单](inventory.json) · [计划](plans.json) · [实测记录](results.json) · [独立复核](reviews.json) · [动作账本](effects.ndjson) · [模型调用](audit.ndjson)');
  lines.push('','## 开发者排查索引','','仅汇集真实操作中观察到的非后台错误。相同请求按路径和状态去重；层级只是排查起点。','','| 用例 | 操作阶段 | 浏览器证据 | 建议先查 |','|---|---|---|---|');
  let matched=0;
  for(const r of rows){const d=classify(diagnosticRows(dir,r));
    for(const e of [...d.http,...d.js,...d.transport].slice(0,6)){const layer=e.kind==='pageerror'?'前端运行时':e.kind==='response'?(e.status>=500?'服务端与上游服务日志':e.status===401||e.status===403?'会话与权限':'接口契约、资源地址或业务状态'):'网络传输与浏览器环境';
      lines.push(`| ${r.id} | ${e.phase}，+${(e.t/1000).toFixed(1)}s | ${(e.status?'HTTP '+e.status+' ':'')+(e.path||e.message||'')} | ${layer} |`);matched++}}
  if(!matched)lines.push('| 全部 | — | 未见足以归类的错误 | 结合 UI 终态排查，不能排除响应 200 但业务失败 |');
  fs.writeFileSync(path.join(dir,'report.md'),lines.join('\n'));
}
export function verifyFull(dir){
  const cases=rd(dir,'intake.json').cases,rows=rd(dir,'results.json'),plans=rd(dir,'plans.json'),rev=rd(dir,'reviews.json'),sum=rd(dir,'summary.json');
  assert.deepEqual([...cases].sort(),rows.map(r=>r.id).sort());assert.deepEqual([...cases].sort(),rev.map(r=>r.id).sort());
  const audit=fs.readFileSync(path.join(dir,'audit.ndjson'),'utf8').trim().split('\n').map(JSON.parse);
  const sessions=new Set(audit.filter(a=>a.outcome==='accepted'&&a.route?.model===MODEL&&a.route.provider==='hepai').map(a=>a.sessionId));
  assert.ok(sessions.has(plans.lead));const owners=[plans.lead,...plans.tasks.map(x=>x.sid),...rev.map(x=>x.sid)];assert.equal(owners.length,new Set(owners).size);
  for(const s of owners)assert.ok(sessions.has(s));assert.ok(sum.priorities.every(k=>cases.includes(k)));
  let evidence=0,images=0,events=0;
  for(const r of rows){assert.ok(status[r.status]);if(r.status==='verified')assert.ok(r.steps.length>=2);
    for(const s of r.steps){assert.match(s.id,/^[a-z]+-\d+$/);assert.deepEqual(rd(dir,`evidence/${s.id}.json`),s);evidence++;
      if(s.capture){
        assert.ok(Object.hasOwn(shotKinds,s.capture.kind));assert.equal(s.capture.mode,'viewport');
        if(s.capture.state==='saved')assert.ok(s.png&&s.sha256);
        else{assert.equal(s.capture.state,'unavailable');assert.ok(s.capture.reason&&!s.png)}
      }
      if(s.png){assert.equal(s.png,`evidence/${s.id}.png`);assert.equal(digest(fs.readFileSync(path.join(dir,s.png))),s.sha256);images++}}
    events+=diagnosticRows(dir,r).length;
  }
  const effects=fs.readFileSync(path.join(dir,'effects.ndjson'),'utf8').trim().split('\n').filter(Boolean).map(JSON.parse),intents=effects.filter(x=>x.state==='intent');
  assert.equal(intents.length,new Set(intents.map(x=>x.key)).size);
  assert.ok(fs.statSync(path.join(dir,'report.md')).size>500);
  return {cases:rows.length,verified:rows.filter(x=>x.status==='verified').length,reviewers:rev.length,sessions:sessions.size,evidence,images,events,actionIntents:intents.length};
}
