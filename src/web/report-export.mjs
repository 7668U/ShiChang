const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const policy="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
export const offlineReportPolicy=policy;
export function offlineReport(report,readImage){
  const names={verified:'已验证',partial:'部分完成',failed:'观察到失败',blocked:'受阻'};
  const paragraph=(name,text)=>text?`<p><b>${name}：</b>${escape(text)}</p>`:'';
  const list=(xs,tag='ul')=>xs?.length?`<${tag}>${xs.map(s=>`<li>${escape(s)}</li>`).join('')}</${tag}>`:'';
  const n=report.cases.reduce((total,c)=>total+c.screenshots.length,0);
  const cases=report.cases.map((c,index)=>{
    const figures=c.screenshots.map(s=>{
      const picture=readImage(s.id);
      return `<figure>${picture?`<img src="data:image/png;base64,${picture.toString('base64')}" alt="${escape(s.action)}">`:'<p>截图文件不可用。</p>'}<figcaption><b>${escape(s.label)} · ${escape(s.action)}</b><br>${escape(s.observation)}<br><small>证据 ${escape(s.id)}</small></figcaption></figure>`;
    }).join('');
    return `<section id="case-${index}"><h2>${escape(c.title)} <small>${escape(c.verdict)}</small></h2>
    ${paragraph('结论',c.fact)}${paragraph('目标',c.goal)}${paragraph('成功判据',c.expected)}${paragraph('计划',c.plan?.join('；'))}
    ${figures?`<h3>现场截图 · ${c.screenshots.length} 张</h3><div class="gallery">${figures}</div>`:''}
    ${list(c.missingPictures)}
    ${paragraph('独立复核',[c.review?.observed,c.review?.note].filter(Boolean).join(' '))}
    ${paragraph('可能原因（待验证）',c.review?.hypothesis)}${paragraph('建议下一步',c.review?.next)}
    ${c.steps?.length?`<details open><summary>操作步骤 · ${c.steps.length} 步</summary>
      <ol>${c.steps.map(s=>`<li><b>${escape(s.action)}</b>：${escape(s.observation)} <small>${escape(s.id)}</small></li>`).join('')}</ol></details>`:''}
    ${c.diagnostics?.length?`<details open><summary>浏览器诊断</summary>${list(c.diagnostics)}</details>`:''}</section>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${policy}"><title>${escape(report.title)} · 带图测评报告</title><style>
  *{box-sizing:border-box}body{margin:0 auto;padding:24px;max-width:980px;font:16px/1.65 system-ui,sans-serif;color:#20332c;overflow-wrap:anywhere}
  header,section{border-bottom:1px solid #ccd9d3;padding:14px 0 22px;margin-bottom:16px}h1,h2,h3{line-height:1.3}a{color:#185a45}nav ol{columns:2}small{color:#465b52;font-size:.78em}
  .gallery{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,375px),1fr));gap:14px}figure{margin:0;border:1px solid #ccd9d3;padding:10px;border-radius:6px;break-inside:avoid}
  img{display:block;width:auto;max-width:100%;height:auto;max-height:400px;object-fit:contain;margin:auto}figcaption{font-size:14px;margin-top:9px}details{margin:12px 0}summary{cursor:pointer}
  @media(max-width:620px){body{padding:15px}nav ol{columns:1}}@media print{nav{display:none}.gallery{display:block}figure{margin-bottom:10px}}
  </style></head><body><header><p>试场 · 带图测评报告</p><h1>${escape(report.title)}</h1><p>${escape(report.task)}</p>
  <p>${Object.entries(names).map(([k,label])=>`${label} ${escape(report.counts[k])}`).join(' · ')} · ${n} 张截图</p></header>
  <nav aria-label="逐项结果"><h2>逐项结果</h2><ol>${report.cases.map((c,index)=>`<li><a href="#case-${index}">${escape(c.title)}</a></li>`).join('')}</ol></nav>
  ${report.inventory?.length?`<details><summary>功能覆盖范围</summary>${list(report.inventory)}</details>`:''}<main>${cases}</main>
  <footer><small>截图记录受测账号在该次运行中的可见现象。未覆盖的状态、评分准确性及服务端根因以各项结论为准。</small></footer></body></html>`;
}
