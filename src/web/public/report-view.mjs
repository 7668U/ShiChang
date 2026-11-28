const labels={verified:'已验证',partial:'部分完成',failed:'观察到失败',blocked:'受阻'};

export function reportMarkup(r,{esc,glyph,back,backLabel}){
  const base='/api/report/'+r.id;
  const highlights=r.priorities.map(id=>r.cases.find(c=>c.id===id)).filter(Boolean);
  const screenshotCount=r.cases.reduce((n,c)=>n+c.screenshots.length,0);
  const featured=[...highlights,...r.cases].find(c=>c.screenshots.length)?.id;
  const photoRank={issue:0,result:1,partial:2,step:3,detail:4};
  const gallery=c=>{
    const images=[...c.screenshots].filter(s=>/^[a-z]+-\d+$/.test(s.id))
      .sort((a,b)=>(photoRank[a.kind]??4)-(photoRank[b.kind]??4));
    const missing=c.missingPictures.map(s=>'<li>'+esc(s)+'</li>').join('');
    if(!images.length&&!missing)return '<p class="evidence-empty">这份记录没有截图，可查看下方操作证据。</p>';
    return '<section class="case-evidence"><h3>现场截图'+(images.length?' <small>'+images.length+' 张</small>':'')+'</h3>'+
      (images.length?'<div class="evidence-grid">'+images.map(s=>{
        const src=base+'/evidence/'+s.id+'.png';
        return '<figure class="evidence-photo">'+
          '<a class="evidence-preview" href="'+src+'" target="_blank" rel="noopener" aria-label="查看原图：'+esc(s.action)+'">'+
          '<img src="'+src+'" loading="lazy" alt="'+esc(s.action)+'">'+
          '<span class="evidence-open">'+glyph('arrow-up-right')+' 原图</span></a>'+
          '<figcaption><span class="capture-tag" data-kind="'+esc(s.kind)+'">'+esc(s.label)+'</span> <strong>'+esc(s.action)+'</strong>'+
          '<p>'+esc(s.observation)+'</p></figcaption></figure>';
      }).join('')+'</div>':'')+
      (missing?'<div class="evidence-empty">下列现场未能留图，仍保留了文字证据：<ul>'+missing+'</ul></div>':'')+'</section>';
  };
  const detail=(title,content)=>content?'<p><strong>'+title+'：</strong>'+esc(content)+'</p>':'';
  return '<article class="report-sheet">'+
    '<nav class="report-tools" aria-label="报告操作"><a class="secondary" href="'+esc(back)+'">'+glyph('back')+' '+esc(backLabel)+'</a>'+
    '<a class="primary" href="'+base+'/download" download>'+glyph('download')+' 下载带图报告</a></nav>'+
    '<header class="report-cover"><div class="edition"><span></span> 测评报告</div><h1 id="report-title" tabindex="-1">'+esc(r.title)+'</h1><p>'+esc(r.task)+'</p>'+
    '<div class="report-counts">'+Object.entries(labels).map(([id,title])=>'<span><strong>'+esc(r.counts[id])+'</strong> '+title+'</span>').join('')+
    '<span><strong>'+screenshotCount+'</strong> 张现场截图</span></div></header>'+
    '<section class="report-section"><h2>优先发现</h2><ul class="highlight-list">'+highlights.map(c=>
      '<li><a href="#case-'+esc(c.id)+'" data-case="'+esc(c.id)+'">'+esc(c.title)+'</a><span>'+esc(c.fact)+'</span></li>').join('')+'</ul></section>'+
    '<section class="report-section"><h2>逐项结果与截图 <span class="sr-only">（可展开）</span></h2>'+
    r.cases.map(c=>'<details class="report-case" id="case-'+esc(c.id)+'"'+(c.id===featured?' open':'')+'><summary>'+esc(c.title)+' <span class="verdict '+(Object.hasOwn(labels,c.status)?c.status:'')+'">'+esc(c.verdict)+'</span>'+
      (c.screenshots.length?'<span class="case-shot-count">'+c.screenshots.length+' 张截图</span>':'')+glyph('chevron')+'</summary>'+
      '<div class="case-body">'+detail('结论',c.fact)+gallery(c)+detail('独立复核',[c.review?.observed,c.review?.note].filter(Boolean).join(' '))+detail('可能原因（待验证）',c.review?.hypothesis)+detail('建议下一步',c.review?.next)+
      (c.steps?.length?'<details><summary>操作证据 · '+c.steps.length+' 步</summary><ol>'+c.steps.map(s=>'<li><strong>'+esc(s.action)+'</strong>：'+esc(s.observation)+'</li>').join('')+'</ol></details>':'')+
      (c.diagnostics.length?'<details><summary>浏览器诊断</summary><ul>'+c.diagnostics.map(d=>'<li>'+esc(d)+'</li>').join('')+'</ul></details>':'')+'</div></details>').join('')+'</section></article>';
}
