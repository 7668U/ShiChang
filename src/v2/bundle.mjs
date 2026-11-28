import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {MODEL} from '../harness.mjs';
import {CASES} from './journeys.mjs';
import {classify} from './diagnostics.mjs';
import {verifyFull,render,diagnosticRows,summaryOf} from './report.mjs';
import {shotFor} from './screenshots.mjs';

const read=(d,n)=>JSON.parse(fs.readFileSync(path.join(d,n),'utf8'));
export const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const names={verified:'已验证',partial:'部分完成',failed:'观察到失败',blocked:'受阻'};
function copyRun(from,to){
  fs.mkdirSync(to);
  for(const f of fs.readdirSync(from,{withFileTypes:true})){
    const a=path.join(from,f.name),b=path.join(to,f.name);
    if(f.isDirectory())copyRun(a,b);else if(f.isFile()&&/\.(?:json|ndjson|png|md)$/i.test(f.name))fs.writeFileSync(b,fs.readFileSync(a));
  }
}
export function bundle(out,dirs,refresh=false){
  if(!dirs.length)throw Error('至少需要一个验收运行');
  if(fs.existsSync(out)&&!refresh)throw Error('请使用新的交付目录；不会覆盖已有交付');
  if(refresh&&JSON.stringify(read(out,'coverage.json').runs)!==JSON.stringify(dirs.map(d=>path.basename(d))))throw Error('刷新目标与已交付的运行清单不一致');
  for(const d of dirs)verifyFull(d);
  fs.mkdirSync(out,{recursive:true});let all=[],nav='',chapters='';const measured=[];
  const md=['# Engenius Bot · 产品体验与开发诊断总报告','',`模型：${MODEL}。以下按业务路径合并展示各次真实运行；不同样本不是同一次作答。`,''];
  dirs.forEach((src,i)=>{
    const sub='run-'+(i+1),d=path.join(out,sub);if(!refresh)copyRun(src,d);render(d);const v=verifyFull(d);
    const rows=read(d,'results.json'),reviews=read(d,'reviews.json'),board=read(d,'plans.json'),inv=read(d,'inventory.json'),intake=read(d,'intake.json');
    const runLabel=i?'补充验收 '+i:'全流程首测';
    md.push(`## ${runLabel}`,'',`[完整记录](${sub}/report.md) · [入口清单](${sub}/inventory.json) · [模型调用](${sub}/audit.ndjson)`,'');
    nav+=`<a href="#run${i}">${esc(runLabel)}</a>`;
    chapters+=`<section id="run${i}"><h2>${esc(runLabel)}</h2><p>${esc(intake.task)}</p><p>${v.cases} 条路径 · ${v.evidence} 条步骤证据 · ${v.reviewers} 个独立复核会话。<a href="${sub}/report.md">分报告</a> · <a href="${sub}/audit.ndjson">模型调用</a></p><details><summary>展开入口与二级页面清单</summary><ul>${inv.map(m=>`<li><b>${esc(m.module)}</b>：${esc(m.views.map(x=>x.view).join('、'))}</li>`).join('')}</ul></details>`;
    for(const r of rows){
      const review=reviews.find(x=>x.id===r.id),p=board.tasks.find(x=>x.id===r.id),ds=diagnosticRows(d,r),di=classify(ds),sec=sub+'-'+r.id;
      const post=ds.filter(x=>x.kind==='response'&&['POST','PUT','PATCH'].includes(x.method)&&!x.background);
      const operations=[...new Set(post.map(x=>`${x.method} ${x.path} → ${x.status}`))];
      const final=r.steps.at(-1),detail=final?.details||{},acc=r.grade?.accuracy;
      if(r.id==='plan'&&detail.progress){const accepted=post.find(x=>x.status===202&&x.path.endsWith('/regenerate')),delay=accepted?Math.round((Date.parse(final.at)-Date.parse(accepted.at))/1000):null;
        measured.push({sec,sub,text:`计划：${detail.progress}。${delay!==null?`在 HTTP 202 后约 ${Math.floor(delay/60)} 分 ${delay%60} 秒回访时看到此状态；这是观测间隔，不是后端生成耗时。`:''}`})}
      if(r.id==='chat'&&detail.math&&detail.title)measured.push({sec,sub,text:'对话：第二轮在历史记录中保留了第一轮约定的标题，并将 20 分钟减去 5 分钟正确调整为 15 分钟。'});
      if(acc)measured.push({sec,sub,text:`${CASES[r.id][0]}：本样本解析页显示准确率 ${acc}%。${r.grade.matchedAnswerRows?`找到 ${r.grade.matchedAnswerRows} 组作答与标准答案对照。`:''}${r.audio?.playback?'同时验证了音频时间轴推进；这不代表测试模型听懂了音频。':''}`});
      if(r.id==='writing'&&r.grade?.dimensions){const words=r.steps.find(s=>s.details?.words)?.details.words;
        measured.push({sec,sub,text:`写作：${words?`实际提交 ${words} 词；`:''}已提取的评分维度 ${Object.entries(r.grade.dimensions).map(([k,n])=>`${k} ${n}/9`).join('、')}。没有人工考官对照。`})}
      const sources=[r.id,...r.extraDiagnostics||[]].map(id=>`<a href="${sub}/diagnostics/${esc(id)}.json">${esc(id)} 时间线</a>`).join(' · ');
      const screenshots=r.steps.map(shotFor).filter(Boolean);
      const gallery=screenshots.length?`<h4>现场截图 · ${screenshots.length} 张</h4><div class="gallery">${screenshots.map(s=>
        `<figure><a href="${sub}/evidence/${s.id}.png"><img loading="lazy" src="${sub}/evidence/${s.id}.png" alt="${esc(s.action)}"></a><figcaption><b>${esc(s.label)} · ${esc(s.action)}</b><br>${esc(s.observation)}</figcaption></figure>`).join('')}</div>`:'';
      all.push({id:r.id,module:CASES[r.id][0],run:runLabel,sub,sec,status:r.status,fact:r.fact,steps:r.steps.length,operations});
      md.push(`- **${CASES[r.id][0]} / ${r.id} · ${names[r.status]}**：${r.fact}`);
      chapters+=`<article id="${sec}"><h3>${esc(CASES[r.id][0])} <small>${esc(r.id)}</small> <span class="${esc(r.status)}">${names[r.status]}</span></h3><p><b>结论：</b>${esc(r.fact)}</p>
      <dl><dt>目标</dt><dd>${esc(CASES[r.id][1])}</dd><dt>成功判据</dt><dd>${esc(CASES[r.id][2])}</dd><dt>测试计划</dt><dd>${p.plan.map(esc).join('；')}</dd></dl>
      <table><thead><tr><th>用户动作</th><th>实际观察</th><th>证据</th></tr></thead><tbody>${r.steps.map(s=>`<tr><td>${esc(s.action)}</td><td>${esc(s.observation)}${Object.keys(s.details||{}).length?`<details><summary>观测字段</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify(s.details,null,2))}</pre></details>`:''}</td><td><a href="${sub}/evidence/${esc(s.id)}.json">${esc(s.id)}</a>${s.png?` · <a href="${sub}/${esc(s.png)}">截图</a>`:''}</td></tr>`).join('')}</tbody></table>
      ${gallery}<h4>开发者工具</h4><ul>${operations.slice(0,9).map(x=>`<li><code>${esc(x)}</code></li>`).join('')}${summaryOf(di).map(x=>`<li>${esc(x)}</li>`).join('')}</ul><p>${sources}</p>
      <h4>独立复核</h4><p>${esc(review.observed)} ${esc(review.note)}</p><dl><dt>原因假设</dt><dd>${esc(review.hypothesis)}</dd><dt>下一步</dt><dd>${esc(review.next)}</dd></dl></article>`;
    }chapters+='</section>';md.push('');
  });
  const ids=[...new Set(all.map(r=>r.id))],counts=Object.fromEntries(Object.keys(names).map(k=>[k,all.filter(r=>r.status===k).length]));
  const latest=ids.map(id=>all.filter(r=>r.id===id).at(-1)),latestCounts=Object.fromEntries(Object.keys(names).map(k=>[k,latest.filter(r=>r.status===k).length]));
  const manifest={model:MODEL,runs:dirs.map(d=>path.basename(d)),distinctJourneys:ids.length,attempts:all.length,counts,latestCounts,measured,results:all};fs.writeFileSync(path.join(out,'coverage.json'),JSON.stringify(manifest,null,2));
  md.splice(4,0,`共 ${all.length} 次业务路径试验，覆盖 ${ids.length} 种不同路径。按试验计：${Object.entries(counts).map(([k,n])=>`${names[k]} ${n}`).join('、')}。`, '', '[打开可阅读的详细 HTML 报告](report.html) · [覆盖索引](coverage.json)','');
  md.push('## 解释边界','','已验证表示该样本满足列出的 UI 终态，不代表所有题目或所有账号皆通过。HTTP 202 表示受理而非完成；HTTP 200 也不证明评分正确。真人语言能力、个人账户设置、支付及破坏性操作不在本次范围。');
  fs.writeFileSync(path.join(out,'总报告.md'),md.join('\n'));
  const table=`<h3>每条路径的末次状态</h3><p>${Object.entries(latestCounts).map(([k,n])=>`${names[k]} ${n}`).join('，')}。下表另保留所有较早试验，不用后来的结果覆盖当时发生的问题。</p><h3>关键实测读数</h3><ul>${measured.map(m=>`<li>${esc(m.text)} <a href="#${m.sec}">依据</a></li>`).join('')}</ul><table><thead><tr><th>路径</th><th>批次</th><th>结果</th><th>直接结论</th></tr></thead><tbody>${all.map(r=>`<tr><td><a href="#${r.sec}">${esc(r.module)} / ${esc(r.id)}</a></td><td>${esc(r.run)}</td><td class="${r.status}">${names[r.status]}</td><td>${esc(r.fact)}</td></tr>`).join('')}</tbody></table>`;
  fs.writeFileSync(path.join(out,'report.html'),`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Engenius Bot · 产品体验与开发诊断</title><style>
  body,li,dd,pre{overflow-wrap:anywhere}pre{max-width:100%;white-space:pre-wrap}.gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,285px),1fr));gap:14px}.gallery figure{margin:0;padding:10px;border:1px solid #dbe1dd;border-radius:6px;break-inside:avoid}.gallery img{display:block;max-width:100%;max-height:320px;margin:auto}.gallery figcaption{font-size:14px;margin-top:7px}@media(max-width:650px){table{table-layout:fixed}article th:first-child{width:26%}article th:last-child{width:22%}}
  *{box-sizing:border-box}body{margin:0 auto;max-width:1080px;font:16px/1.65 system-ui,"Microsoft YaHei",sans-serif;color:#182825;padding:24px;background:#fff}a{color:#076750;text-underline-offset:3px}header{border-top:6px solid #167b60;padding:18px 0;border-bottom:1px solid #b4c5bc}nav{display:flex;gap:16px;flex-wrap:wrap}h1{font-size:30px;margin:.3em 0}h2{font-size:24px;margin:2em 0 .45em}h3{font-size:20px}h4{margin-bottom:4px}article{padding:16px 0;border-bottom:1px solid #bdcac4}table{border-collapse:collapse;width:100%;font-size:14px;margin:12px 0}th,td{padding:7px 10px;text-align:left;vertical-align:top;border-bottom:1px solid #dbe1dd;overflow-wrap:anywhere}th{background:#edf2ef}dl{display:grid;grid-template-columns:90px minmax(0,1fr);gap:4px}dt{font-weight:600}dd{margin:0}small{font:14px monospace;color:#56645d}code{overflow-wrap:anywhere}span.verified,span.partial,span.failed,span.blocked{font-size:13px;margin-left:8px}.verified{color:#076244}.partial{color:#795700}.failed,.blocked{color:#933b27}summary{cursor:pointer}footer{margin:36px 0;color:#47574d}@media(max-width:650px){body{padding:12px}th,td{padding:5px}dl{grid-template-columns:68px 1fr}}@media print{nav{display:none}article{break-before:auto}tr{break-inside:avoid}}</style>
  <header><h1>Engenius Bot · 产品体验与开发诊断</h1><p>${esc(MODEL)} / DeepSeek Harness · 桌面 Chrome · 授权测试账号</p><nav><a href="#coverage">覆盖总览</a>${nav}<a href="coverage.json">结构化索引</a></nav></header><main><section id="coverage"><h2>覆盖总览</h2><p>${ids.length} 种路径，${all.length} 次试验。${Object.entries(counts).map(([k,n])=>`${names[k]} ${n}`).join('，')}。下表保留不同样本间的差异，不将“部分完成”计为通过。</p>${table}</section>${chapters}</main><footer>仅基于本次账号、可见界面与浏览器观测。没有后端日志或人工考官对照时，不推定根因或分数准确性。</footer></html>`);
  return manifest;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const args=process.argv.slice(2),[out,...ds]=args.filter(x=>x!=='--refresh');console.log(bundle(path.resolve(out),ds.map(d=>path.resolve(d)),args.includes('--refresh')).counts)}
