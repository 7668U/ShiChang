import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {ROOT} from '../harness.mjs';
import {CASES} from '../v2/journeys.mjs';
import {defaultTask} from '../v2/intake.mjs';
import {runEvaluation} from '../v2/main.mjs';
import {diagnosticRows,summaryOf} from '../v2/report.mjs';
import {classify} from '../v2/diagnostics.mjs';
import {shotFor} from '../v2/screenshots.mjs';
import {fail,openArchive,read,runId,uuid} from './archive.mjs';
import {chatIntent} from './intent.mjs';

const site=JSON.parse(fs.readFileSync(path.join(ROOT,'adapters/engenius.json'),'utf8'));
const target={id:'engenius',name:site.product,url:site.origin};
const cases={
  plan:'备考计划',chat:'学习助手对话',reading:'阅读练习',listening:'听力练习',writing:'写作练习',
  speaking:'口语练习',vocabulary:'词汇挑战',sentence:'长难句挑战',
  readingmock:'阅读模考',listeningmock:'听力模考',writingmock:'写作模考'
};
const all=Object.keys(CASES);
const stages=['login','discovery','execution','review','report'];
const verdicts={verified:'已验证',partial:'部分完成',blocked:'受阻',failed:'观察到失败'};
const countVerdicts=rows=>Object.fromEntries(Object.keys(verdicts).map(k=>[k,rows.filter(x=>x.status===k).length]));
const productUrl=value=>{
  try{const u=new URL(value);return u.origin===site.origin&&!u.username&&!u.password}catch{return false}
};
const blockSecret=/(?:密码|验证码|密钥|password|api.?key|token)\s*(?:(?:是|为|[:：=])\s*\S|[\d\w!@#$%^&*]{4,})|\bsk-[\w-]{10,}|https?:\/\/[^\s/]+:[^\s/]+@/i;
const emailOnly=/^\S+@\S+\.\S+$/;
const redact=s=>String(s??'').replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[邮箱已隐藏]');
const safeText=value=>{
  if(blockSecret.test(value)||emailOnly.test(value))throw fail(400,'账号信息请填在「配置登录」里，这段内容没有保存。');
  return redact(value);
};
const now=()=>new Date().toISOString();
const msg=(chat,role,text,extra={})=>chat.messages.push({id:randomUUID(),role,text,at:now(),...extra});
const touch=(p,c)=>p.updatedAt=c.updatedAt=now();
const modelError='还没有配置模型连接。请配置 HEPAI_API_KEY，重启测评工作台后再试。';
const humanError=(phase,e)=>{
  if(String(e?.message).includes('HEPAI_API_KEY'))return modelError;
  if(phase==='login'&&e?.code==='TEST_LOGIN_FAILED')return redact(e.message)+' 本次没有开始执行业务用例。';
  if(phase==='login')return '未能进入测试账号。请确认登录方式和账号可用；本次没有开始执行业务用例。';
  return '这一阶段未能完成。请先核对测试账号里的记录，再决定是否重新发起测评。';
};
const interruption='上次工作台关闭时，这轮测评仍在进行。请先核对测试账号里的记录，再决定是否重新发起测评。';
const reportReady='测评报告已就绪。可以先看优先发现，再展开每条路径的复核和截图。';
const latest=chat=>chat?.jobs.at(-1)??null;
const publicJob=job=>job&&{
  status:job.status,phase:job.phase,note:job.note,total:job.total,done:job.caseIds.length,run:job.run,error:job.error
};
const sortRecent=(a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''));
const pendingOffer=chat=>chat.messages.at(-1)?.action==='offer'?chat.messages.at(-1):null;
const accountMissing=/^(?:(?:我(?:们|这边)?\s*)?(?:目前|现在|暂时|暂|还)?(?:没有|没准备好|没|不具备|缺少)\s*(?:可用的?)?\s*(?:测试|体验)?账[号户]|(?:测试|体验)账[号户]\s*(?:暂时|目前|现在)?\s*(?:不可用|失效|不能登录|登不上))(?:了|呢|[。！!\s])*$/;

function requestLogin(chat,context=''){
  msg(chat,'assistant',[context,'请先配置可用的测试账号：填入测试邮箱和密码，或确认你已有可自行登录的测试账号。']
    .filter(Boolean).join(' '),{action:'setup'});
}

function offer(chat,context=''){
  const scoped=chat.selected.length<all.length;
  msg(chat,'assistant',[
    context,scoped?'要开始这轮补测吗？':'要启动完整体验吗？',
    scoped?`我会体验已选的 ${chat.selected.length} 条路径。`:`我会走完已支持的 ${all.length} 条业务路径，复核结果，再整理带截图的报告。`
  ].filter(Boolean).join(' '),{action:'offer'});
}

export function createWorkspace({
  run=runEvaluation,runsDir=path.join(ROOT,'runs'),stateFile=path.join(runsDir,'workspace.json'),
  isConfigured=()=>Boolean(process.env.HEPAI_API_KEY)
}={}){
  const archive=openArchive(stateFile,{
    id:target.id,name:site.product,description:'备考学习产品的功能体验与测评记录。',chats:[],updatedAt:null
  });
  // Passwords and pending login choices are deliberately outside the archive.
  const credentials=new Map();
  const findProject=(id,projects=archive.projects)=>{
    const p=projects.find(p=>p.id===id);
    if(!p)throw fail(404,'找不到这个项目。');
    return p;
  };
  const findChat=(p,id)=>{
    const c=p.chats.find(c=>c.id===id);
    if(!c)throw fail(404,'这个项目里没有该对话。');
    return c;
  };
  const jobs=projects=>projects.flatMap(p=>p.chats.flatMap(c=>c.jobs.map(job=>({p,c,job}))));
  const active=(projects=archive.projects)=>jobs(projects).find(x=>x.job.status==='running');
  const reportFiles=id=>{
    if(!runId.test(id||''))return null;
    const dir=path.join(runsDir,id),meta=read(path.join(dir,'run.json'));
    if(meta?.state!=='report-verified'||!fs.existsSync(path.join(dir,'report.md')))return null;
    const intake=read(path.join(dir,'intake.json'));
    return intake?.origin===site.origin?{dir,meta,intake}:null;
  };
  // Reconcile completed artefacts and expire invitations whose login choices were kept in memory.
  if(active()||archive.projects.some(p=>p.chats.some(pendingOffer)))archive.change(projects=>{
    for(const {p,c,job} of jobs(projects)){
      if(job.status!=='running')continue;
      if(reportFiles(job.run)){
        job.status='done';job.phase='report';job.note='已生成并核对报告。';
        msg(c,'assistant',reportReady,{action:'report',run:job.run});
      }else{
        job.status='interrupted';job.error=interruption;
        msg(c,'assistant',interruption);
      }
      touch(p,c);
    }
    for(const p of projects)for(const c of p.chats){
      if(pendingOffer(c))requestLogin(c,'工作台重启后，需要重新确认这轮的登录配置。');
    }
  });
  function nextStep(chat,auth,context=''){
    if(!auth)requestLogin(chat,context);
    else if(!isConfigured())msg(chat,'assistant',[context,modelError].filter(Boolean).join(' '));
    else offer(chat,context);
  }

  function reportSummary(id,files,owner){
    const {meta,intake}=files;
    return {id,projectId:owner?.p.id??target.id,chatId:owner?.c.id??null,chatTitle:owner?.c.title??null,
      when:id.slice(3,13)+'T'+id.slice(14,22).replaceAll('-',':')+'Z',title:site.product,
      task:redact(intake.task),count:meta.verification?.cases??intake.cases?.length??0};
  }
  function history(){
    const owners=new Map(jobs(archive.projects).filter(({job})=>job.run).map(x=>[x.job.run,x]));
    const names=fs.existsSync(runsDir)?fs.readdirSync(runsDir,{withFileTypes:true}):[];
    return names.filter(d=>d.isDirectory()&&runId.test(d.name)).flatMap(({name})=>{
      const files=reportFiles(name);
      return files?[reportSummary(name,files,owners.get(name))]:[];
    }).sort((a,b)=>b.id.localeCompare(a.id));
  }
  function snapshot(projectId,chatId){
    const p=projectId?findProject(projectId):null;
    const c=p&&chatId?findChat(p,chatId):null;
    const historyRows=history(),running=active();
    const projectData=project=>{
      const chatList=project.chats.toSorted(sortRecent);
      const reports=historyRows.filter(r=>r.projectId===project.id);
      const progress=running?.p.id===project.id?running:jobs([project])
        .sort((a,b)=>b.job.startedAt.localeCompare(a.job.startedAt))[0];
      const summary={id:project.id,name:project.name,description:project.description,target,
        updatedAt:[project.updatedAt,reports[0]?.when].filter(Boolean).sort().at(-1)??null,
        chatCount:chatList.length,reportCount:reports.length,
        status:progress?.job.status??(reports.length?'done':'idle')};
      const detail={...summary,reports,chats:chatList.map(x=>({
        id:x.id,title:x.title,updatedAt:x.updatedAt,status:latest(x)?.status??'idle'
      })),progress:progress?{chatId:progress.c.id,chatTitle:progress.c.title,job:publicJob(progress.job)}:null};
      return {summary,detail};
    };
    const allProjects=archive.projects.map(projectData);
    return {configured:isConfigured(),targets:[target],projects:allProjects.map(x=>x.summary).sort(sortRecent),
      project:p?allProjects.find(x=>x.summary.id===p.id).detail:null,
      chat:c?{id:c.id,title:c.title,task:c.task,messages:c.messages,job:publicJob(latest(c)),
        mode:credentials.get(c.id)?.mode??null,cases:c.selected.map(id=>cases[id]),focused:c.selected.length<all.length}:null
    };
  }
  function createProject(body){
    const name=typeof body.name==='string'?body.name.trim():'',description=typeof body.description==='string'?body.description.trim():'';
    if(!name||name.length>60||description.length>180)throw fail(400,'请填写 1–60 字的项目名称；项目备注最多 180 字。');
    if(body.target&&body.target!==target.id)throw fail(400,'当前只接入了 Engenius Bot。');
    const id=randomUUID();
    archive.change(projects=>projects.push({id,name:safeText(name),description:safeText(description),chats:[],updatedAt:now()}));
    return snapshot(id);
  }
  function createChat(projectId){
    const id=randomUUID();
    archive.change(projects=>{
      const p=findProject(projectId,projects);
      const c={id,title:'新对话 '+(p.chats.length+1),task:defaultTask,selected:[...all],messages:[],jobs:[]};
      requestLogin(c,'你好。');
      touch(p,c);p.chats.push(c);
    });
    return snapshot(projectId,id);
  }
  function prepare(projectId,chatId,body){
    const {mode,email,password,accountReady}=body;
    if(mode!=='manual'&&mode!=='email')throw fail(400,'请选择登录方式。');
    if(mode==='manual'&&accountReady!==true)throw fail(400,'请确认你已有可在新窗口登录的测试账号。');
    if(mode==='email'&&(!(typeof email==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=254)
      ||!(typeof password==='string'&&password.trim()&&password.length<=1024)))throw fail(400,'请填齐测试邮箱和密码。');
    const auth={mode,...(mode==='email'?{email,password}:{})};
    archive.change(projects=>{
      const p=findProject(projectId,projects),c=findChat(p,chatId);
      if(latest(c)?.status==='running')throw fail(409,'本轮测评进行中，结束后可以重新配置登录。');
      nextStep(c,auth,mode==='manual'?'已确认你有测试账号。启动后，请在新窗口自行登录。':'测试账号的登录信息已填齐。启动后，我会先验证登录。');
      touch(p,c);
    });
    credentials.set(chatId,auth);
    return snapshot(projectId,chatId);
  }
  function message(projectId,chatId,body){
    if(!uuid.test(body.id||''))throw fail(400,'消息标识无效，请重新发送。');
    const chat=findChat(findProject(projectId),chatId);
    if(chat.messages.some(m=>m.role==='user'&&m.id===body.id))return snapshot(projectId,chatId);
    if(typeof body.text!=='string'||!body.text.trim()||body.text.length>1600)throw fail(400,'请把这条消息控制在 1,600 字以内。');
    const text=safeText(body.text.trim());
    const auth=credentials.get(chatId);
    const proposed=auth?pendingOffer(chat):null;
    if(auth&&body.offer&&body.offer!==proposed?.id)throw fail(409,'这份测评邀请已更新，请查看当前对话。');
    const offered=proposed&&(!Object.hasOwn(body,'replyTo')||body.replyTo===proposed.id);
    const intent=chatIntent(text,Boolean(offered));
    let revokeLogin=false;
    const launch=archive.change(projects=>{
      const p=findProject(projectId,projects),c=findChat(p,chatId),job=latest(c);
      if(!c.messages.some(m=>m.role==='user'))c.title=text.replace(/\s+/g,' ').slice(0,32);
      msg(c,'user',text,{id:body.id});touch(p,c);
      if(job?.status==='running'){
        msg(c,'assistant',job.note||'这轮测评仍在进行，进度会在项目里更新。');return;
      }
      if(accountMissing.test(text)){
        revokeLogin=true;
        requestLogin(c,'好，等测试账号准备好再继续。');return;
      }
      if(intent.kind==='decline'){
        if(auth)msg(c,'assistant','好，先暂停在这里。准备好后，可以说「启动完整体验」。');
        else requestLogin(c,'好，先保留这轮测评计划。');
        return;
      }
      const urls=[...text.matchAll(/https?:\/\/[^\s，。！？、；)）]+/g)].map(m=>m[0]);
      if(urls.some(u=>!productUrl(u))){
        msg(c,'assistant','这个项目接入的是 Engenius Bot。其他网址还没有可执行的体验路径。');return;
      }
      if(intent.kind==='full'||intent.kind==='selected'){
        if(intent.kind==='full')c.selected=[...all];
        if(intent.focus)c.task=intent.focus;
        if(!auth){requestLogin(c,'这轮还没有启动。');return;}
        if(!isConfigured()){msg(c,'assistant',modelError);return;}
        if(active(projects)){
          msg(c,'assistant','另一条对话正在进行测评。这条没有排入队列，等前一轮结束后可以再发送启动指令。');return;
        }
        const entry={id:body.id,status:'running',phase:'login',note:'正在准备登录。',total:c.selected.length,
          caseIds:[],startedAt:now()};
        c.jobs.push(entry);
        msg(c,'assistant',`${c.selected.length===all.length?'完整体验':'补测'}已启动。${auth.mode==='manual'
          ?'请在即将打开的浏览器里登录测试账号。':'我会先验证测试账号。'}进度和报告都会留在这个项目里。`);
        return {id:entry.id,selected:[...c.selected],task:runTask(c),auth};
      }
      if(/^补测\s*[:：]/.test(text)){
        const selected=text.replace(/^补测\s*[:：]\s*/,'').split(/[、,，\s]+/).filter(Boolean)
          .map(name=>Object.keys(cases).find(id=>cases[id]===name));
        if(!selected.length||selected.some(id=>!id)){
          msg(c,'assistant','请写具体路径，例如「补测：阅读练习、写作练习」。本次范围没有改变。');return;
        }
        c.selected=[...new Set(selected)];c.task=defaultTask;
        nextStep(c,auth,'已选定补测范围：'+c.selected.map(id=>cases[id]).join('、')+'。');return;
      }
      if(intent.kind==='question'||/^(?:查看|打开|看看?)\s*(?:上次|历史|测评|本次)?报告/.test(text)){
        if(/报告|历史/.test(text)){
          const finished=c.jobs.findLast(j=>j.status==='done');
          if(finished?.run)msg(c,'assistant','可以打开这轮报告，查看优先发现、逐项结论和现场截图。',{action:'report',run:finished.run});
          else msg(c,'assistant','项目概览里可以看其他对话的报告。这条对话的报告会在测评完成后出现。');
        }else if(/复核|诊断|排查|报错/.test(text)){
          msg(c,'assistant','复核员会重新打开结果页面，核对可见结果和浏览器证据。复核时不会再次交卷或发送消息。');
        }else if(/密码|登录|凭证|测试账号|体验账号/.test(text)){
          if(!auth)requestLogin(c);
          else msg(c,'assistant',auth.mode==='manual'?'已确认自行登录。启动体验后，请在新窗口登录测试账号。':'登录信息已配置。启动体验后，我会先验证登录。');
        }else{
          const scope=`完整体验覆盖已接入的 ${all.length} 条业务路径，可能写入练习记录并消耗测试账号的额度。`;
          if(!auth)requestLogin(c,scope);
          else msg(c,'assistant',scope+' 准备好时，可以说「启动完整体验」。');
        }
        return;
      }
      const focus=text.replace(/^https?:\/\/[^\s，。！？、；)）]+[\s，。！？、；]*/,'').trim();
      if(focus){
        if(c.task!==defaultTask&&/^(?:另外|还要|也(?:想|请|要|关注)|再(?:加|看|关注)|同时|顺便)/.test(focus)
          &&c.task.length+focus.length<1600)c.task+='；'+focus;
        else c.task=focus;
      }
      nextStep(c,auth,focus?'我会把这个关注点带进测评。':'已选定 Engenius Bot。');
    });
    if(revokeLogin)credentials.delete(chatId);
    if(launch)dispatch(projectId,chatId,launch);
    return snapshot(projectId,chatId);
  }

  function runTask(c){
    if(c.selected.length===all.length)return c.task;
    return '补测 '+c.selected.map(id=>cases[id]).join('、')+'。逐项验证实际操作、读回结果与证据。'+(c.task===defaultTask?'':' '+c.task);
  }
  function dispatch(projectId,chatId,{id,task,auth,selected}){
    credentials.delete(chatId);
    const update=edit=>archive.change(projects=>{
      const p=findProject(projectId,projects),c=findChat(p,chatId);
      const job=c.jobs.find(x=>x.id===id);
      if(job?.status==='running'){edit(c,job);touch(p,c)}
    });
    const full=selected.length===all.length;
    Promise.resolve().then(()=>run({task,auth,selected,
      sample:selected.length===1&&selected[0]==='speaking'?2:1,resumeChat:!full&&selected.includes('chat')},event=>{
      const phase=event.phase==='planning'?'discovery':event.phase;
      if(!stages.includes(phase))return;
      update((c,job)=>{
        if(runId.test(event.run||''))job.run=event.run;
        if(event.kind==='case'&&selected.includes(event.id)&&Object.hasOwn(verdicts,event.status)){
          if(!job.caseIds.includes(event.id))job.caseIds.push(event.id);
          job.note=cases[event.id]+' · '+verdicts[event.status];
        }else{
          const changed=job.phase!==phase;
          job.phase=phase;job.note=redact(event.message);
          if(Number.isInteger(event.total))job.total=event.total;
          if((changed||event.phase==='planning')&&job.note)msg(c,'assistant',job.note);
        }
      });
    })).then(result=>{
      update((c,job)=>{
        job.status='done';job.phase='report';job.run=result.run;job.note='已生成并核对报告。';
        msg(c,'assistant',reportReady,{action:'report',run:job.run});
      });
    },e=>update((c,job)=>{
      job.status='failed';job.error=humanError(job.phase,e);
      if(job.phase==='login')requestLogin(c,job.error);
      else msg(c,'assistant',job.error);
    })).catch(()=>{
      // Keep the durable running marker if the archive cannot be updated. Restart can reconcile it.
      console.error('测评状态无法写入项目档案。请检查磁盘并重启工作台。');
    }).finally(()=>{delete auth.email;delete auth.password});
  }

  function reportRecord(id,projectId){
    const files=reportFiles(id);
    if(!files)throw fail(404,'找不到已完成的这份报告。');
    const owner=jobs(archive.projects).find(x=>x.job.run===id);
    const summary=reportSummary(id,files,owner);
    if(projectId&&projectId!==summary.projectId)throw fail(404,'这个项目里没有该报告。');
    return {dir:files.dir,summary};
  }
  function report(id,projectId){
    const {dir:d,summary}=reportRecord(id,projectId),rows=read(path.join(d,'results.json')),review=read(path.join(d,'reviews.json')),
      priorities=read(path.join(d,'summary.json'));
    const inventory=read(path.join(d,'inventory.json'))||[],plans=read(path.join(d,'plans.json'));
    if(!rows||!review||!priorities)throw fail(404,'报告文件不完整。');
    return {...summary,counts:countVerdicts(rows),priorities:priorities.priorities,
      inventory:inventory.map(m=>m.module+'：'+m.views.map(x=>x.view).join('、')),
      cases:rows.map(r=>{
        const checked=review.find(x=>x.id===r.id);
        let diagnostics=[];
        try{diagnostics=summaryOf(classify(diagnosticRows(d,r)))}catch{}
        return {id:r.id,title:cases[r.id]||r.id,status:r.status,verdict:verdicts[r.status],fact:r.fact,
          goal:CASES[r.id]?.[1],expected:CASES[r.id]?.[2],plan:plans?.tasks?.find(t=>t.id===r.id)?.plan,
          review:checked&&{observed:checked.observed,note:checked.note,hypothesis:checked.hypothesis,next:checked.next},
          steps:r.steps?.map(s=>({id:s.id,action:s.action,observation:s.observation})),diagnostics,
          screenshots:(r.steps||[]).map(shotFor).filter(Boolean),
          missingPictures:(r.steps||[]).filter(s=>s.capture?.state==='unavailable'&&s.capture.kind!=='step')
            .map(s=>s.action+'：'+s.capture.reason)};
      })};
  }
  return {snapshot,createProject,createChat,prepare,message,report,reportDir:id=>reportRecord(id).dir};
}
