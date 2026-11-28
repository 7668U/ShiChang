import {after,nav,pageText,sleep,visible} from './runtime.mjs';
import {clean,safePath} from './diagnostics.mjs';
import {answerText,controlledListeningAnswers,examCompleteness,playbackAdvanced} from './answer-policy.mjs';
export const CASES={
  plan:['备考计划','生成一份计划，再检查是否出现天数、任务和可用入口。','生成后能看到非零天数和具体任务；不能只凭请求成功。'],
  chat:['今日学习','在学习助手发起两轮有上下文的学习咨询。','两个问题各有新回复，第二轮能承接第一轮的约定。'],
  reading:['阅读','选择真实练习、阅读材料、逐题填写、交卷、检查答案与解析。','答案确已填写且提交后出现本次成绩或逐题校对。'],
  listening:['听力','播放听力材料、作答、交卷，核对听力结果。','分别验证音频推进、答案提交和评分；文本模型不冒充听懂音频。'],
  writing:['写作','按当前题目撰写作文、检查字数、提交，寻找评分和反馈。','作文满足当前字数要求，提交后的对应页面有分数或具体反馈。'],
  speaking:['口语','用合成英文录音体验口语连接、输入、结束和口语报告。','分别验证连接、实际音频交互和口语成绩；虚拟麦克风不代表真人。'],
  vocabulary:['基础训练','完成当天词汇挑战，观察逐题反馈与最终结果。','有实际选项被点击；区分逐题校对与整套成绩。'],
  sentence:['基础训练','完成长难句挑战，比较翻译选项和产品解释。','做完可用题目并验证结束状态、得分或解析。'],
  readingmock:['阅读','在成套模拟考试中实际进入各段、填写答题卡并检查交卷。','三段均有作答且出现本次整套评分才视为闭环。'],
  listeningmock:['听力','从成套模考进入各听力部分，核对播放、输入与结果。','四部分作答、音频推进与本次评分分别核对；受控答案并非语义听辨。'],
  writingmock:['写作','进入成套写作模考，分别完成可见的 Task 1、Task 2 并检查批改。','两篇作文实际输入并出现本次评分才视为闭环。']
};
const result=(status,fact,more={})=>({status,fact,...more});
export async function inventory(p,web,mod){
  await web.entry(p,mod);
  const tabs=p.locator('.t-tabs__nav-item:visible,.sub-tab:visible');
  const labels=[...new Set((await tabs.allInnerTexts()).map(x=>x.trim()).filter(x=>x&&x.length<25))];
  const known=[];
  const visit=async(label)=>{
    const controls=await p.evaluate(()=>[...document.querySelectorAll('main button,.page-content button,button,.start-task,.sub-tab,.book-pill,.t-tabs__nav-item')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden').map(e=>e.innerText?.trim()).filter(x=>x&&x.length<24&&/练习|考试|真题|训练|词汇|长难句|挑战|生成|助手|解析|记录|查询|题库|单词本|设置|去学习|反馈|向前|向后|模考|方案/.test(x)));
    known.push({view:label,path:safePath(p.url()),controls:[...new Set(controls)].slice(0,25)});
  };
  await visit('入口页');
  for(const l of labels){try{await p.getByText(l,{exact:true}).filter({visible:true}).first().click({timeout:2000});await sleep(380);await visit(l)}catch{}}
  if(mod==='今日学习')for(const l of ['我的单词本','我的长难句']){try{await web.entry(p,mod);await nav(p,l);await visit(l)}catch{}}
  return {module:mod,views:known};
}
const scores=s=>[...new Set((s.match(/(?:总分|得分|分数|成绩|准确率|正确率|正确题数|答对|Band(?:\s+score)?|Overall(?:\s+score)?|Score)\s*[:：]?\s*\d+(?:\.\d+)?(?:\s*[/／]\s*\d+|%|分)?|\b\d+(?:\.\d+)?%\s*(?:准确率|正确率)|\b[0-9](?:\.[05])?\s*\/\s*9(?!\d)|\b\d+(?:\.\d+)?\s*\/\s*\d+\s*(?:题|分)|\d+(?:\.\d+)?\s*分(?!钟)/gi)||[]))].map(x=>x.replace(/\s+/g,' ')).slice(0,10);
const evalTerms=s=>[...new Set(s.match(/正确答案|你的答案|您的答案|我的答案|参考答案|答题结果|答题解析|答案解析|评分详情|评分维度|改进建议|评分报告|作文批改|任务回应|连贯与衔接|词汇资源|语法范围|词汇丰富度|流利度|发音|正确率|得分|Band Score|Task Response|Coherence and Cohesion|Lexical Resource|Grammatical Range/gi)||[])];
export function gradeSignal(s,route,prior){
  const nums=scores(s),labels=evalTerms(s),changed=route!==prior;
  const resultView=/analys|analyse|report|result|score|feedback|evaluation/i.test(route)||/作答结果|评分详情|成绩报告/.test(s);
  const verified=changed&&resultView&&(nums.length>0||labels.filter(v=>/正确答案|你的答案|我的答案|参考答案|评分维度|Task Response|Lexical Resource|答案解析/.test(v)).length>=2);
  return {verified,numbers:nums,labels,changed};
}
export function gradeDetails(s){
  const accuracy=s.match(/(\d+(?:\.\d+)?)%\s*(?:准确率|正确率)/)?.[1]??null;
  const pairs=[...s.matchAll(/(?:我的答案|你的答案)\s*[:：]\s*([^\n]{1,85})\s*\n\s*(?:正确答案|参考答案)\s*[:：]\s*([^\n]{1,85})/g)];
  const dimensions={};
  for(const [k,rx] of Object.entries({TR:/Task (?:Response|Achievement)/i,CC:/Coherence (?:and|&) Cohesion/i,LR:/Lexical Resource/i,GRA:/Grammatical\s+(?:&\s*)?Range\s+(?:and|&)\s+Accuracy/i})){
    const matches=[...s.matchAll(new RegExp(rx.source,'gi'))];for(const m of matches){const v=s.slice(m.index+m[0].length,m.index+m[0].length+90).match(/^\s*([0-9](?:\.\d+)?)\s*\/\s*9/);if(v){dimensions[k]=Number(v[1]);break}}}
  return {accuracy,dimensions,matchedAnswerRows:pairs.length,examples:pairs.slice(0,3).map(m=>({submitted:m[1].trim().slice(0,50),expected:m[2].trim().slice(0,50)}))};
}
const errorLine=s=>s.split('\n').map(x=>x.trim()).filter(x=>x.length<160&&/失败|不兼容|出错|异常|不可用|未连接|超时|error|try again/i.test(x)&&!/^AI/.test(x)).slice(0,4);
export async function plan({p,web,tr}){
  await web.entry(p,'备考计划');const before=await pageText(p),bad=errorLine(before);
  await tr.point(p,'查看当前计划',bad.join('；')||'打开计划页',{progress:before.match(/已生成\s*\d+\s*\/\s*\d+\s*天/)?.[0]},bad[0]);
  const gen=await visible(p,/^(重新生成|生成备考计划|生成计划|开始生成)$/);
  if(!gen)return result('partial','当前页面未提供可用的生成按钮；未覆盖新的生成。',{reviewPath:p.url()});
  if(!bad.length&&/重新生成/.test(await gen.innerText()))return result('partial','检测到已有计划；没有用一次测试覆盖有效计划。',{reviewPath:p.url()});
  await tr.effect('open-generation',()=>gen.click());
  await sleep(450);
  const submitConfig=await visible(p,/^提交并重生成$/);
  if(submitConfig){
    const values=await p.locator('.t-input-number input:visible').evaluateAll(es=>es.map(e=>e.value));
    if(!values.length||values.some(v=>!v.trim()||!Number.isFinite(Number(v))))return result('blocked','计划配置缺少有效的预填值；未替用户虚构备考资料。',{reviewPath:p.url()});
    await tr.point(p,'核对生成配置',`检测到 ${values.length} 个已预填的数值项，沿用账号现有配置，不将具体分数发给模型。`,{fields:values.length},'提交并重生成');
    await tr.effect('submit-plan-config',()=>submitConfig.click());await sleep(450);
  }
  const dialog=p.locator('[role=dialog]:visible,.t-dialog:visible').last();
  if(await dialog.isVisible().catch(()=>false)){
    const s=await dialog.innerText();
    if(/删除|移除|清空/.test(s))return result('partial','出现破坏性替换提示，未覆盖已有数据。');
    const ok=dialog.getByRole('button',{name:/确定|确认|生成/}).last();
    if(await ok.isVisible())await tr.effect('confirm-generation',()=>ok.click());
  }
  let seen=new Set(),progress;
  const inspect=async()=>{const s=await pageText(p),m=s.match(/已生成\s*(\d+)\s*\/\s*(\d+)\s*天/);
    for(const l of [...errorLine(s),...(s.match(/正在生成|生成中|生成成功|已生成\s*\d+\s*\/\s*\d+\s*天/g)||[])])seen.add(l);
    progress=m?Number(m[1]):0;
    return (progress>0&&/任务|第\s*\d+\s*天|去练习/.test(s))||(/生成成功/.test(s)&&/任务|去练习/.test(s));};
  const ready=await after(p,inspect,55000);
  const s=await pageText(p),errors=errorLine(s);await tr.point(p,'观察生成结果',ready?'观察到生成后的任务':errors.join('；')||'等待窗口内未出现可用任务',{indicators:[...seen],days:progress},errors[0]||'备考计划');
  return result(ready?'verified':errors.length?'failed':'partial',ready?'生成后出现可用计划信号。':`已触发一次生成，未观察到可用任务。${errors.join('；')}`,{reviewPath:p.url()});
}
async function chatLines(p){const drawer=p.locator('.t-drawer--open').last();return clean(await drawer.innerText()).split('\n').map(x=>x.trim()).filter(x=>x.length>5)}
export async function chat({p,tr,resumeChat=false}){
  await p.getByRole('button',{name:'打开学习助手'}).click();
  const field=p.getByPlaceholder('向学习助手提问'),send=p.getByRole('button',{name:'发送',exact:true}).filter({visible:true}).last();
  const prompts=['我只有二十分钟复习雅思阅读。请用“晨读清单”作标题，给我两个具体步骤，每个步骤注明时间。','沿用刚才的小标题，把第二步改为五分钟，并说说第一步还剩几分钟。'];
  const replies=[];let firstRound=0;
  const readReply=(all,i)=>{
    const pos=all.lastIndexOf(prompts[i]);if(pos<0)return '';
    const end=all.findIndex((line,n)=>n>pos&&prompts.includes(line));
    return all.slice(pos+1,end<0?undefined:end)
      .filter(x=>!/Ctrl|发送中|思考中|连接中|完整会话|开始对话|刷新历史|^\d\d:\d\d/.test(x)).join(' ').trim();
  };
  if(resumeChat){
    const refresh=p.getByRole('button',{name:'刷新历史'}).filter({visible:true}).first();
    if(await refresh.isVisible())await refresh.click({timeout:5000});
    const lines=await after(p,async()=>{
      const seen=await chatLines(p);return seen.includes(prompts[0])?seen:false;
    },12000);
    if(!lines||!readReply(lines,0)){
      await tr.point(p,'核对原会话','未找到当前账号的第一轮问题与有效答复，未补发任何消息。');
      return result('blocked','未能定位原会话的首轮答复；为防止重发，未开始补测。',{reviewPath:p.url()});
    }
    const posA=lines.lastIndexOf(prompts[0]),posB=lines.lastIndexOf(prompts[1]);
    replies[0]=readReply(lines,0);firstRound=1;
    if(posB>posA){
      replies[1]=readReply(lines,1);firstRound=2;
      await tr.point(p,'核对原会话','历史已出现本轮第二条消息，不再发送。',{first:posA,second:posB,secondReply:!!replies[1]});
    }else await tr.point(p,'核对原会话','已找到第一轮问题与答复；之后未看到第二条问题。只补尚未发送的一轮。',{first:posA});
  }
  for(let i=firstRound;i<prompts.length;i++){
    await field.fill(prompts[i]);
    if(!await after(p,async()=>await send.isVisible()&&await send.isEnabled(),45000)){
      await tr.point(p,`等待第 ${i+1} 轮可发送`,'等待上一轮完成后，发送按钮仍不可用。本轮未点击发送。',{},'发送');
      return result('partial',`第 ${i+1} 轮发送按钮仍不可用，没有重发。`,{reviewPath:p.url()});
    }
    await tr.effect(`send-${i+1}`,()=>send.click({timeout:10000}));
    let last='',same=0;const r=await after(p,async()=>{
      const all=await chatLines(p),v=readReply(all,i);
      if(v===last)same++;else same=0;last=v;return v.length>15&&same>=3?v:false;
    },55000);
    await tr.point(p,`对话第 ${i+1} 轮`,r?`出现独立于输入的新文本：${r.slice(0,140)}`:'未收到可辨认的新回复。',{prompt:prompts[i],replyChars:r?.length||0},'发送');
    if(!r||errorLine(r).length)return result('partial',`第 ${i+1} 轮没有获得可验证的正常回复。`,{reviewPath:p.url()});replies.push(r);
  }
  const context=/晨读清单/.test(replies[1])&&/15|十五/.test(replies[1]);
  return result(context?'verified':'partial',context?'两轮均有新回复，第二轮保留约定标题并正确算出剩余十五分钟。':'两轮均有回复，但第二轮上下文约束未被完整验证。',{reviewPath:p.url()});
}
const menuOptions=p=>p.locator('[role=option]:visible,.t-select-option:visible,.t-select__option:visible,.el-select-dropdown__item:visible')
  .filter({visible:true});
async function optionTokens(options){
  return options.evaluateAll(nodes=>nodes.map(n=>{
    if(n.matches('[aria-disabled=true],.t-is-disabled,.is-disabled,[disabled]'))return '';
    return (n.getAttribute('aria-label')||n.innerText||n.textContent||'').replace(/[\u00a0\s]+/g,' ').trim();
  }));
}
async function closeMenu(p,loc,options){
  await p.keyboard.press('Escape').catch(()=>{});
  if(await options.first().waitFor({state:'hidden',timeout:700}).then(()=>true,()=>false))return;
  // Some TDesign overlays leave their options visible while closing. Toggling
  // the same trigger at this point can reopen that popup.
  const title=p.getByRole('heading').filter({visible:true}).first();
  if(await title.isVisible().catch(()=>false))await title.click({timeout:1100}).catch(()=>{});
  else await p.keyboard.press('Tab').catch(()=>{});
  await options.first().waitFor({state:'hidden',timeout:1300});
}
async function openMenu(p,loc,options){
  if(await options.first().isVisible().catch(()=>false))await closeMenu(p,loc,options);
  await loc.click({timeout:3000});
  await options.first().waitFor({timeout:2600});
  // Observe the newly opened menu after the short enter transition.
  await sleep(170);
}
async function optionSet(p,loc,native){
  if(native)return loc.evaluate(e=>Array.from(e.options).filter(o=>o.value&&!o.disabled).map(o=>o.label.trim()));
  const opts=menuOptions(p);
  try{
    await openMenu(p,loc,opts);
    return [...new Set((await optionTokens(opts)).filter(Boolean))];
  }finally{await closeMenu(p,loc,opts)}
}
async function selectChoice(p,loc,choice,native){
  if(native){
    const label=await loc.evaluate((e,key)=>Array.from(e.options).find(o=>o.value&&!o.disabled&&o.label.replace(/[\u00a0\s]+/g,' ').trim()===key)?.label,choice);
    if(label===undefined)return false;
    await loc.selectOption({label});return true;
  }
  const opts=menuOptions(p);
  try{
    await openMenu(p,loc,opts);
    const index=(await optionTokens(opts)).indexOf(choice);
    if(index<0)return false;
    await opts.nth(index).click();return true;
  }finally{await closeMenu(p,loc,opts)}
}
async function selectedText(loc,native){
  return loc.evaluate((e,isNative)=>{
    if(isNative)return [e.selectedOptions[0]?.label||''];
    const wrapper=e.closest('.t-select,[role=combobox],.el-select')||e.parentElement;
    const selection=wrapper?.querySelector('.t-select__single,.t-select__single-value,.el-select__selected-item,[aria-selected=true]');
    return [e.value,e.getAttribute('aria-valuetext'),selection?.innerText,wrapper?.innerText].filter(Boolean);
  },native);
}
async function questions(p) {
  const descriptors=[],ops=[];
  const inputs=p.locator('input[type=text]:visible,input:not([type]):visible,select:visible');
  for(let i=0;i<await inputs.count()&&i<50;i++){
    const loc=inputs.nth(i),meta=await loc.evaluate(e=>({hint:e.placeholder||'',readonly:e.readOnly,native:e.tagName==='SELECT',
      disabled:e.disabled||e.getAttribute('aria-disabled')==='true',menu:!!e.closest('.t-select,[role=combobox],.el-select'),
      context:(e.closest('[class*=question-item],[class*=blank-item],li')||e.parentElement?.parentElement?.parentElement)?.innerText?.slice(0,520)||''}));
    if(meta.disabled)continue;
    const menu=meta.native||meta.menu||meta.readonly;
    // Some actual free-text blanks have the same Chinese placeholder as dropdowns.
    const choices=menu?(await optionSet(p,loc,meta.native).catch(()=>[])).map(answerText):[];
    descriptors.push({id:'i'+i,type:menu?'select':'blank',choices,context:meta.context,hint:meta.hint});ops.push({loc,native:meta.native});
  }
  const labels=p.locator('label:visible').filter({has:p.locator('input[type=checkbox],input[type=radio]')});
  let group;
  for(let i=0;i<await labels.count()&&i<160;i++){
    const loc=labels.nth(i),s=answerText(await loc.innerText());if(!s)continue;
    if(!group||/^\s*(?:A|TRUE|YES)[ .:、\s]/i.test(s)||group.choices.includes(s)){
      group={id:'g'+i,type:'choice',choices:[],context:await loc.evaluate(e=>(e.closest('[class*=question-item],li')||e.parentElement?.parentElement)?.innerText?.slice(0,230)||'')};descriptors.push(group);ops.push({labels:[]});
    }
    group.choices.push(s);ops.at(-1).labels.push(loc);
  }return {descriptors,ops};
}

const partSelector='.part-item .head:visible,.test-bottom .answer > span:visible,[role=tab]:visible';
const sectionLabel=s=>s.trim().match(/^(?:part|passage|section|task)\s*([1-4])\s*[:：]?$/i)?.[1];
async function pickPart(p,n){
  const nodes=p.locator(partSelector);
  const labels=await nodes.allInnerTexts(),index=labels.findIndex(l=>sectionLabel(l)===n);
  if(index<0)return false;
  const node=nodes.nth(index);
  const isCurrent=()=>node.evaluate(e=>e.classList.contains('active')||e.getAttribute('aria-selected')==='true'||!!e.closest('.part-item.unfold'));
  if(!await isCurrent())await node.click();
  return await after(p,isCurrent,2800)?labels[index].trim():false;
}
async function practice(p,tr,module,sample=1,mock=false){
  const isListening=module==='听力';let btn=await visible(p,/^去练习$/);
  if(!btn&&isListening&&!mock){await nav(p,'听力真题');btn=await visible(p,/^去练习$/)}
  if(!btn)btn=await visible(p,/^(开始模考|开始考试|开始测试|进入考试)$/);
  if(!btn)throw Error('页面没有可用的「去练习」');
  if(sample>1){
    const buttons=p.getByRole('button',{name:'去练习',exact:true}).filter({visible:true});
    if(await buttons.count()>=sample)btn=buttons.nth(sample-1);
    else if(module==='口语')throw Error('没有其他可用口语样题，没有重开已测样题。');
  }
  if(module==='写作'&&!mock){
    const candidates=p.getByRole('button',{name:'去练习',exact:true}).filter({visible:true});
    const eligible=await candidates.evaluateAll(es=>es.map((e,index)=>{
      const card=e.closest('.content,tr,li,article,.card,.exercise-card')||e.parentElement?.parentElement;
      const prior=Array.from(card?.querySelectorAll('button')||[]).find(b=>/^查看\s*解析$/.test(b.innerText.trim()));
      return {index,fresh:!prior||prior.disabled||prior.getAttribute('aria-disabled')==='true',
        essay:/TASK\s*2|大作文|250\s+words/i.test(card?.innerText||'')};
    }).filter(c=>c.fresh));
    const pick=[...eligible.filter(a=>a.essay),...eligible.filter(a=>!a.essay)][Math.min(sample,eligible.length)-1];
    if(pick)btn=candidates.nth(pick.index);
    else {
      await nav(p,'写作真题');
      const truePapers=p.getByRole('button',{name:'去练习',exact:true}).filter({visible:true});
      const count=await truePapers.count();
      if(!count)throw Error('未找到可开始的写作练习。');
      btn=truePapers.nth(Math.min(count-1,sample));
    }
  }
  const previous=p.url(),newtab=p.waitForEvent('popup',{timeout:1400}).catch(()=>null);
  await tr.effect('open-practice',()=>btn.click());const q=await newtab||p;tr.usePage?.(q);await sleep(650);
  if(q.url()===previous){const dlg=q.locator('.t-dialog:visible,[role=dialog]:visible').last();
    if(await dlg.isVisible().catch(()=>false)){const ok=dlg.getByRole('button',{name:/^(确定|确认|开始练习|开始|进入练习|继续练习)$/}).last();
      if(await ok.isVisible())await tr.effect('confirm-start',()=>ok.click())}}
  await after(q,()=>Promise.resolve(q.url()!==previous),9000);return q;
}
async function submit(p,tr,baseline){
  const b=await visible(p,/^(Submit|交卷|提交|提交作答|提交答案)$/i);
  if(!b)return {verified:false,fact:'未出现可用的提交按钮。'};
  await tr.effect('submit',()=>b.click());await sleep(500);
  const dialog=p.locator('.t-dialog:visible,[role=dialog]:visible,.el-message-box:visible').last();
  if(await dialog.isVisible().catch(()=>false)){
    const ok=dialog.getByRole('button',{name:/^(确认提交|确定提交|提交|确定|确认|Submit|Yes|Confirm|OK)$/i}).last();
    if(await ok.isVisible())await tr.effect('confirm-submit',()=>ok.click());
  }
  let g;await after(p,async()=>{g=gradeSignal(await pageText(p),p.url(),baseline);return g.verified},22000);
  // A shelf can show results from other attempts. Without a direct navigation
  // from this submission, do not treat its first “查看解析” as this answer sheet.
  const s=await pageText(p);g=gradeSignal(s,p.url(),baseline);
  await tr.point(p,'提交后检查成绩与校对',g.verified?'新页面出现成绩或逐题校对信号。':'提交已点击，但未见足以归属本次作答的评分。',{...g,errors:errorLine(s),buttons:(await p.getByRole('button').allTextContents()).map(x=>x.trim()).filter(x=>/提交|报告|返回|解析|批改|确认|结果|confirm|submit|yes/i.test(x)&&x.length<30).slice(0,14)},g.labels[0]);
  return {...g,...gradeDetails(s),fact:g.verified?'观察到交卷后的评分或校对。':'没有确认本次交卷后的评分或校对。'};
}

const normalizedEssay=s=>answerText(s).toLowerCase().replace(/[“”"‘’']/g,'');
export async function writingMockRubrics(p,steps,onPart=()=>{}){
  const samples=steps.filter(s=>s.action==='完成并核对作文输入'&&s.details?.originalSample
    &&s.details.words>=s.details.minimum);
  if(samples.length!==2||new Set(samples.map(s=>s.details.part)).size!==2)return {};
  const rubric={};
  for(const sample of samples){
    const {part,originalSample}=sample.details;
    if(!await pickPart(p,part).catch(()=>false))continue;
    const fingerprints=normalizedEssay(originalSample).split(' ').slice(0,9).join(' ');
    if(fingerprints.length<30)continue;
    let opened=false;
    const found=await after(p,async()=>{
      const body=await pageText(p),details=gradeDetails(body);
      if(normalizedEssay(body).includes(fingerprints)&&Object.keys(details.dimensions).length>=3)return details.dimensions;
      if(!opened&&!normalizedEssay(body).includes(fingerprints)){
        const original=p.getByText(/^(原始文章|原文|我的作答|原始作答)$/).filter({visible:true}).first();
        if(await original.isVisible()){opened=true;await original.click().catch(()=>{})}
      }
      return false;
    },15000);
    if(found)rubric[part]=found;
    await onPart(part,found||null);
  }
  return rubric;
}
export async function exam({p,web,tr,h,sid,sample},id){
  const mock=id.endsWith('mock'),type=id.replace(/mock$/,''),mod=CASES[id][0];await web.entry(p,mod);
  if(mock){await nav(p,'成套模拟考试');await tr.point(p,'选择成套模拟考试','核对实际的套题入口。',{},'成套模拟考试')}
  p=await practice(p,tr,mod,sample,mock);const baseline=p.url();
  await tr.point(p,'进入一份练习','读取实际呈现的题面和作答控件。',{route:safePath(baseline)},'Submit');
  const pathname=new URL(baseline).pathname;
  if(!/practice|exam|test|mock/i.test(pathname)||/\/select\/|analys|report|result/i.test(pathname))return result('blocked','练习入口未进入可作答页面；未把已有解析当作新作答。',{reviewPath:p.url()});
  const expected=mock?{reading:3,listening:4,writing:2}[type]:1;
  const sections=mock?[...new Set((await p.locator(partSelector).allInnerTexts()).map(sectionLabel).filter(Boolean))].sort():['1'];
  if(sections.length!==expected||sections.some((n,i)=>Number(n)!==i+1)){
    await tr.point(p,'核对套题入口','未找到全部预期分段，没有交卷。',{recognizedSections:sections,expected});
    return result('partial',`预期 ${expected} 段，仅确认 ${sections.length} 个入口；没有交卷。`,{reviewPath:p.url()});
  }
  const work=[];
  for(const n of sections){
    if(mock){
      const label=await pickPart(p,n).catch(()=>false);
      if(!label){await tr.point(p,'分段切换',`未确认第 ${n} 段被选中，停止模考，不提交。`);return result('partial','无法确认分段切换状态。',{reviewPath:p.url()})}
      await tr.point(p,'切换套题分段',`题卡已选中 ${label}。`,{part:n,label},label);
    }
    work.push(await answerSheet({p,tr,h,sid,type,part:n}));
  }
  const coverage=examCompleteness(work,sections,expected);
  if(!coverage.ready){
    await tr.point(p,'交卷前核对完整性','有题目未成功写入，没有交卷。',coverage);
    return result(coverage.used?'partial':'blocked',`${coverage.used}/${coverage.total} 项已写入；未通过完整性核对，没有交卷。`,{reviewPath:p.url(),coverage});
  }
  // React/Vue rerenders can discard inputs when changing parts. Reopen and read
  // every sheet again immediately before committing the one external submission.
  for(const [i,n] of sections.entries()){
    const returned=!mock||await pickPart(p,n).catch(()=>false);
    const persisted=returned?await work[i].readBack():0;
    if(persisted!==work[i].total){
      await tr.point(p,'交卷前回读分段',`第 ${n} 段回读不足，没有交卷。`,{part:n,persisted,total:work[i].total});
      return result('partial',`第 ${n} 段回读 ${persisted}/${work[i].total} 项，未交卷。`,{reviewPath:p.url(),coverage});
    }
  }
  await tr.point(p,'交卷前回读全部答案',`已回读 ${coverage.used}/${coverage.total} 项，确认后只交一次。`,coverage);
  const g=await submit(p,tr,baseline);
  const audio=work.map(s=>s.audioEvidence).filter(Boolean);
  const mediaReady=type!=='listening'||audio.length===expected&&audio.every(a=>a.playback);
  const needsRubric=type==='writing';
  const rubricReady=!needsRubric||(!mock&&Object.keys(g.dimensions||{}).length>=3);
  const status=g.verified&&mediaReady&&rubricReady?'verified':'partial';
  return result(status,`${coverage.used}/${coverage.total} 项已作答并回读。${g.fact}`+
    (type==='listening'?` ${audio.filter(a=>a.playback).length}/${expected} 段观察到媒体时间推进；用受控答案，只验证业务流程。`:'')+
    (mock&&type==='writing'?' 等待逐篇核对本次作文评分。':''),
    {reviewPath:p.url(),grade:g,audio,parts:sections,coverage});
}
async function observePlayback(p){
  const audio=p.locator('audio').first();
  if(!await audio.count())return {playback:false,delta:0,method:'无媒体元素'};
  const read=()=>audio.evaluate(a=>({current:a.currentTime,paused:a.paused,source:a.currentSrc||a.getAttribute('src')}));
  let before=await read().catch(()=>null),method='已有播放';
  if(before?.paused){
    const play=await visible(p,/^(播放|Play|播放音频|播放录音)$/i);
    if(play)await play.click().then(()=>method='页面播放按钮').catch(()=>{});
    if((await read().catch(()=>null))?.paused){
      // A media element is an ordinary user playback control; keep this bounded.
      method='浏览器媒体控件';
      await audio.evaluate(a=>Promise.race([a.play(),new Promise(resolve=>setTimeout(resolve,1200))])).catch(()=>{});
    }
  }
  const end=await after(p,async()=>{
    const after=await read();
    if(playbackAdvanced(before,after))return {delta:Math.round((after.current-before.current)*100)/100};
    if(before?.source!==after.source||after.current<(before?.current??0))before=after;
    return false;
  },7000);
  return {playback:!!end,delta:end?.delta||0,method};
}
async function answerSheet({p,tr,h,sid,type,part}){
  const body=await pageText(p);
  if(type==='writing'){
    const field=p.locator('textarea:visible,[contenteditable=true]:visible').first();if(!await field.isVisible())return {used:0,total:1};
    const visibleRequirement=body.match(/at least\s+(150|250)\s+words/i);
    const min=visibleRequirement?Number(visibleRequirement[1]):/WRITING (?:PASSAGE|TASK)\s*2/i.test(body)?250:150;
    const a=await h.ask(sid,`作为学习者就屏幕上的写作题用英语原创一篇至少 ${min+15} 词的作文。图表无数据不要虚构精确数字。JSON {"essay":"..."}。`,{prompt:body.slice(0,5500)},o=>typeof o.essay==='string'&&o.essay.split(/\s+/).length>=min&&o.essay.length<8500);
    await field.fill(a.essay);const actual=await field.inputValue().catch(()=>field.innerText());
    const count=actual.trim().split(/\s+/).filter(Boolean).length;
    await tr.point(p,'完成并核对作文输入',`实际输入 ${count} 词，题面要求至少 ${min} 词。`,{part,minimum:min,words:count,originalSample:a.essay.split(/\s+/).slice(0,30).join(' ')},'Submit');
    const readBack=async()=>Number(answerText(await field.inputValue().catch(()=>field.innerText()).catch(()=>''))===answerText(a.essay)&&count>=min);
    return {used:await readBack(),total:1,readBack};
  }
  let audioEvidence=null;
  if(type==='listening'){
    audioEvidence=await observePlayback(p);
    await tr.point(p,'核对音频播放',audioEvidence.playback?'本段观察窗口内，媒体时间轴实际推进。':'未观察到媒体时间轴推进。',{part,...audioEvidence});
  }
  const {descriptors,ops}=await questions(p);if(!descriptors.length)return {used:0,total:0,audioEvidence};
  const answers=type==='listening'?controlledListeningAnswers(descriptors):(await h.ask(sid,`根据题面按顺序为每个控件提供一个答案。select/choice 只返回候选列表中从1开始的整数，不抄写选项。无可见选项时返回空字符串；blank 必须用题面与原文给出最合理的非空短答案。只返回 JSON {"answers":[1,"word"]}，恰好 ${descriptors.length} 项。`,
    {material:body.slice(0,23000),items:descriptors},o=>Array.isArray(o.answers)&&o.answers.length===descriptors.length&&o.answers.every((a,i)=>descriptors[i].type==='blank'?typeof a==='string'&&a.trim().length>0&&a.length<=250:descriptors[i].choices.length?Number.isInteger(a)&&a>=1&&a<=descriptors[i].choices.length:a===''))).answers;
  let used=0;const omissions=[],checks=[];
  for(let i=0;i<descriptors.length;i++){
    const q=descriptors[i],op=ops[i],a=answers[i],v=Number.isInteger(a)?q.choices[a-1]:answerText(a);
    if(!v){omissions.push({id:q.id,type:q.type,reason:'没有可用答案或选项'});continue}
    try{
      let check;
      if(q.type==='blank'){await op.loc.fill(v);check=async()=>answerText(await op.loc.inputValue())===v}
      if(q.type==='select'){
        if(!await selectChoice(p,op.loc,v,op.native))throw Error();
        check=async()=>(await selectedText(op.loc,op.native)).some(x=>answerText(x)===v);
      }
      if(q.type==='choice'){
        const label=op.labels[q.choices.indexOf(v)];if(!label)throw Error();
        const input=label.locator('input');
        if(!await input.isChecked())await label.click();
        check=()=>input.isChecked();
      }
      if(!await after(p,check,1700))throw Error();
      checks.push(check);used++;
    }catch{omissions.push({id:q.id,type:q.type,reason:'写入后未确认值'})}
  }
  await tr.point(p,'逐题填写并回读答案',`识别 ${descriptors.length} 个作答项，${used} 项写入成功。`,{part,total:descriptors.length,answered:used,omissions,mode:type==='listening'?'受控听力答案；未对音频做语义转写':'基于可见原文作答'},'Submit');
  const readBack=async()=>{
    const confirmed=await Promise.all(checks.map(check=>Promise.resolve().then(check).catch(()=>false)));
    return confirmed.filter(Boolean).length;
  };
  return {used,total:descriptors.length,audioEvidence,readBack};
}
export async function quiz({p,web,tr,h,sid},type){
  await web.entry(p,'基础训练');if(type==='sentence')await nav(p,'长难句练习');
  const card=p.locator('.start-task:visible').first(),cardAtStart=await card.innerText().catch(()=>'');
  if(/已完成/.test(cardAtStart)&&/再来一轮/.test(cardAtStart)){
    await tr.point(p,'核对已完成的挑战卡','卡片已显示“已完成／再来一轮”；未重新创建一轮。',{},'再来一轮');
    return result('partial','开始本次测试前该账号已完成当天挑战，本次只核实持久状态。',{reviewPath:p.url()});}
  const entry=p.getByText(/^(?:继续挑战|立即挑战|继续测试|查看成绩|查看测试结果)$/).filter({visible:true}).first();
  if(!await entry.isVisible())return result('blocked','没有可用的首次、续做或查看成绩入口。',{reviewPath:p.url()});
  const entryLabel=await entry.innerText();await tr.effect('start',()=>entry.click());await sleep(550);
  const first=p.url();let done=0,feedback=0;
  await tr.point(p,'打开当天的训练',`通过“${entryLabel}”进入，沿用页面提供的学习状态。`,{entry:entryLabel});
  const history=new Set();let resumes=0;
  for(let n=0;n<18;n++){
    const opts=p.locator('.option:visible');const found=await after(p,async()=>(await opts.count())>=2,3500);
    if(!found)break;
    const choices=(await opts.allInnerTexts()).map(x=>x.trim()),snapshot=await pageText(p);
    if(history.has(choices.join('|'))){
      if(resumes++>=2)break;
      await p.goto(web.site.origin+web.site.entryPath,{waitUntil:'domcontentloaded'});await web.entry(p,'基础训练');if(type==='sentence')await nav(p,'长难句练习');
      const resume=p.getByText('继续挑战',{exact:true}).filter({visible:true}).first();if(!await resume.isVisible())break;
      await resume.click();await sleep(650);continue;
    }history.add(choices.join('|'));
    const a=await h.ask(sid,'根据此学习题选择语义最合适的一项。JSON {"n":1}；n 是从 1 开始的选项编号。',{question:snapshot.slice(0,2800),choices},
      o=>Number.isInteger(o.n)&&o.n>=1&&o.n<=choices.length);
    await tr.effect('answer-'+(n+1),()=>opts.nth(a.n-1).click());done++;await sleep(420);
    const s=await pageText(p),sig=[...new Set(s.match(/正确|错误|答对|答错|解析|解释|下一题|完成测试|查看结果/g)||[])];
    if(sig.some(x=>x!=='下一题'))feedback++;
    await tr.point(p,`作答第 ${n+1} 题`,`选择第 ${a.n} 项；${sig.length?sig.join('、'):'未出现可识别的即时反馈'}`,{optionCount:choices.length,chosen:a.n,signals:sig},sig[0]);
    const next=p.getByText(/下一题|下一句|查看测试结果|^(?:继续|完成测试|查看结果|提交答案|结束测试|完成)(?:\s|[（(→>]|$)/).filter({visible:true}).last();
    if(await next.isVisible().catch(()=>false))await tr.effect('next-'+(n+1),()=>next.click());
    else if(/(?:Enter|回车).{0,14}下一题|下一题.{0,14}(?:Enter|回车)/i.test(s))await tr.effect('next-'+(n+1),()=>p.keyboard.press('Enter'));
    await after(p,async()=>{const values=await opts.allInnerTexts();return !values.length||values.map(x=>x.trim()).join('|')!==choices.join('|')},6500);
  }
  const end=await pageText(p),grade=scores(end);let terminal=/测试完成|完成测试！|挑战完成|练习完成|正确率|得分|答对了|测试结果|你的成绩|本次测试|测试报告/.test(end);
  if(!terminal&&done){
    await p.goto(web.site.origin+web.site.entryPath,{waitUntil:'domcontentloaded'});await web.entry(p,'基础训练');if(type==='sentence')await nav(p,'长难句练习');
    const card=p.locator('.start-task:visible').first();const label=await card.innerText().catch(()=>'');
    terminal=/已完成/.test(label)&&/再来一轮/.test(label);
    await tr.point(p,'回到挑战清单，核对持久状态',terminal?'卡片显示“已完成／再来一轮”。':'卡片未同时显示已完成与再来一轮。',{completed:terminal},terminal?'再来一轮':'继续挑战');
  }
  await tr.point(p,'检查整套结束状态',`实际选择 ${done} 道，${feedback} 道出现反馈信号；${terminal?'观察到结果界面':'未确认最终成绩'}。`,{grade,terminal,initialRoute:safePath(first)},grade[0]);
  return result(done&&terminal?'verified':done?'partial':'blocked',`完成 ${done} 次实际选择；${terminal?'观察到测试结果。':'未确认整套成绩。'}`,{reviewPath:p.url()});
}
export async function speaking({p,web,tr,sample}){
  await web.entry(p,'口语');if(!web.voice)return result('blocked','合成语音测试夹具不可用，未启用真实麦克风。');
  p=await practice(p,tr,'口语',sample);const start=p.url();
  await tr.point(p,'进入口语并等待连接','仅允许此站点使用合成英文音频。',{fixture:'本地英语声线合成独白，非真人声音',sample},'字幕');
  const connected=await after(p,async()=>{const s=await pageText(p);
    if(/连接.*失败|连接.*错误|异常问题/.test(s))return 'failed';
    const bidirectional=tr.d.rows.some(x=>x.kind==='ws-first-outbound')&&tr.d.rows.some(x=>x.kind==='ws-first-inbound');
    return (/LISTENING|SPEAKING|已连接|请开始|正在聆听|正在听|正在说|准备时间|倒计时|考官正在|你的回合|YOUR TURN|IN PROGRESS/i.test(s)||
      (bidirectional&&!/CONNECTING|连接中|连接失败/.test(s)))?'connected':false},35000);
  if(connected!=='connected'){const s=await pageText(p),errors=errorLine(s);
    const ui=s.split('\n').map(x=>x.trim()).filter(x=>x.length<55&&/连接|开始|暂停|结束|字幕|麦克风|录音|考官|练习|连接中|READY|WAIT|EXAM|TURN|CONNECT|SPEAK|LISTEN/i.test(x)).slice(0,15);
    await tr.point(p,'核对口语连接状态',errors.join('；')||'未看到已连接状态。',{errors,ui},errors[0]);
    return result(errors.length?'failed':'partial','未确认实时口语通话建立，不能声称音频送评。'+errors.join('；'),{reviewPath:p.url()})}
  const spoken=/one difficult task i completed|recorded a short draft|explaining a complicated idea/i;
  const inputConfirmed=!!await after(p,async()=>{
    const s=await pageText(p);
    return spoken.test(s)||(/practi[cs]ed with a classmate/i.test(s)&&/presentation in english/i.test(s));
  },75000);
  await tr.point(p,'等待口语转写',inputConfirmed?'页面转写出现合成朗读素材的特有词句。':'等待窗口内未出现可与合成素材匹配的转写。',{inputConfirmed});
  const hangup=p.locator('.control-item.hangup:visible').first();
  const end=await hangup.isVisible()?hangup:p.getByText('结束',{exact:true}).filter({visible:true}).first();
  if(await end.isVisible()){await tr.effect('finish-call',()=>end.click());await sleep(400);const ok=await visible(p,/^(确定|确认结束|结束练习)$/);if(ok)await tr.effect('confirm-finish',()=>ok.click())}
  let opened=false;
  const grade=await after(p,async()=>{
    const g=gradeSignal(await pageText(p),p.url(),start);
    if(g.verified)return g;
    if(!opened){
      const report=p.getByRole('button',{name:/^(查看口语报告|查看成绩|查看评估|查看报告)$/}).filter({visible:true}).first();
      if(await report.isVisible()&&await report.isEnabled()){opened=true;await report.click()}
    }
    return false;
  },45000);
  await tr.point(p,'核对口语送评',grade?'观察到评价页面信号。':'未观察到可核对的口语成绩。',{inputConfirmed,grade:grade||null});
  return result(grade&&inputConfirmed?'verified':'partial','通话连接已建立；'+(grade?'可见评估。':'未证实评分。')+(inputConfirmed?'识别到合成样本词句。':'未独立证实合成样本被识别。'),{reviewPath:p.url()});
}
export const executeCase=(id,env)=>id==='plan'?plan(env):id==='chat'?chat(env):id==='speaking'?speaking(env):
  ['vocabulary','sentence'].includes(id)?quiz(env,id):exam(env,id);
