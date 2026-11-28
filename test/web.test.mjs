import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {setImmediate} from 'node:timers/promises';
import {createWorkspace,workspaceServer} from '../src/web/server.mjs';
import {chatIntent} from '../src/web/intent.mjs';

const firstRun='v2-2026-11-25T02-58-35-875Z-9c5a0';
const secondRun='v2-2026-11-25T03-30-54-018Z-d0767';
const origin='https://engeniuslab.net';
const post=(workspace,p,c,text,extra={})=>workspace.message(p,c,{id:randomUUID(),text,...extra});
const newChat=(workspace,p='engenius')=>workspace.createChat(p).chat;
const manual=(workspace,p,c)=>workspace.prepare(p,c,{mode:'manual',accountReady:true});
const tick=()=>setImmediate();
function tempArchive(t){
  const parent=fs.realpathSync(os.tmpdir()),dir=fs.mkdtempSync(path.join(parent,'review-web-'));
  t.after(()=>{
    const resolved=fs.realpathSync(dir);
    assert.equal(path.dirname(resolved),parent);
    assert.match(path.basename(resolved),/^review-web-/);
    fs.rmSync(resolved,{recursive:true,force:true});
  });
  return dir;
}
function verifiedReport(dir,id,site=origin){
  const target=path.join(dir,id);
  fs.mkdirSync(target,{recursive:true});
  for(const [file,data] of Object.entries({
    'run.json':{state:'report-verified',verification:{cases:1}},'intake.json':{origin:site,task:'测试分项评分',cases:['writing']},
    'results.json':[{id:'writing',status:'verified',fact:'观察到分项评分',steps:[]}],'reviews.json':[],
    'summary.json':{priorities:['writing']}
  }))fs.writeFileSync(path.join(target,file),JSON.stringify(data));
  fs.writeFileSync(path.join(target,'report.md'),'# 测评报告');
}

test('clear commands start full scope; questions, quotes, conditions and refusals do not',()=>{
  for(const phrase of ['启动完整体验','请直接启动完整体验吧！','好，启动完整体验','现在就跑一遍全站测试','启动完整体验，重点关注写作评分','Start the full evaluation now'])
    assert.equal(chatIntent(phrase,true).kind,'full',phrase);
  for(const phrase of ['怎么启动完整体验','可以启动完整体验吗？','先不要启动完整体验','「启动完整体验」','如果能登录再启动完整体验','启动完整体验前先告诉我风险','启动完整体验，重点关注写作，如果能登录再启动'])
    assert.ok(!['full','selected'].includes(chatIntent(phrase,true).kind),phrase);
  assert.equal(chatIntent('可以',true).kind,'selected');
  assert.equal(chatIntent('可以',false).kind,'question');
});

test('unconfigured chats request login first, and setup alone never starts a run',async t=>{
  let calls=0;
  const workspace=createWorkspace({runsDir:tempArchive(t),isConfigured:()=>true,run:async()=>{calls++;return {run:firstRun}}});
  const p='engenius',newest=newChat(workspace),c=newest.id;
  assert.equal(newest.messages.at(-1).action,'setup');
  assert.match(newest.messages.at(-1).text,/请先配置可用的测试账号/);
  for(const text of ['重点关注写作评分','补测：阅读练习','启动完整体验','可以']){
    const {chat}=post(workspace,p,c,text);
    assert.equal(chat.mode,null);
    assert.equal(chat.job,null);
    assert.equal(chat.messages.at(-1).action,'setup');
    assert.equal(chat.messages.some(m=>m.action==='offer'),false);
  }
  assert.throws(()=>workspace.prepare(p,c,{mode:'manual'}),{status:400});
  assert.throws(()=>workspace.prepare(p,c,{mode:'manual',accountReady:'true'}),{status:400});
  assert.throws(()=>workspace.prepare(p,c,{mode:'email',email:'sandbox@example.com',password:'  '}),{status:400});
  assert.throws(()=>workspace.prepare(p,c,{mode:'email',password:'fixture-only'}),{status:400});
  assert.equal(calls,0);
  const ready=manual(workspace,p,c).chat;
  assert.equal(ready.mode,'manual');
  assert.match(ready.messages.at(-1).text,/要启动完整体验吗/);
  assert.equal(ready.messages.at(-1).action,'offer');
  assert.equal(ready.job,null);
  await tick();
  assert.equal(calls,0);
  const noAccount=post(workspace,p,c,'暂时没有体验账号').chat;
  assert.equal(noAccount.mode,null);
  assert.equal(noAccount.messages.at(-1).action,'setup');
  assert.equal(post(workspace,p,c,'启动完整体验',{offer:ready.messages.at(-1).id}).chat.job,null);
  await tick();
  assert.equal(calls,0);
});

test('when a workbench restarts, the earlier offer becomes history and login is required again',async t=>{
  const runsDir=tempArchive(t),p='engenius';
  const original=createWorkspace({runsDir,isConfigured:()=>true});
  const c=newChat(original).id;
  post(original,p,c,'重点关注评分');
  const ready=manual(original,p,c).chat;
  let calls=0;
  const restored=createWorkspace({runsDir,isConfigured:()=>true,run:async()=>{calls++;return {run:firstRun}}});
  const current=restored.snapshot(p,c).chat;
  assert.equal(current.mode,null);
  assert.equal(current.messages.at(-1).action,'setup');
  assert.equal(current.task,'重点关注评分');
  assert.ok(current.messages.some(m=>m.id===ready.messages.at(-1).id));
  assert.equal(post(restored,p,c,'启动完整体验',{offer:ready.messages.at(-1).id}).chat.job,null);
  await tick();
  assert.equal(calls,0);
});

test('a typed full run uses the chosen login once, and no credentials enter responses or the archive',async t=>{
  const runsDir=tempArchive(t);
  let complete,calls=0;
  const workspace=createWorkspace({runsDir,isConfigured:()=>true,run:({auth,task,selected},emit)=>{
    calls++;
    assert.deepEqual(auth,{mode:'email',email:'sandbox@example.com',password:'fixture-only'});
    assert.equal(task,'重点关注写作评分');
    assert.equal(selected.length,11);
    emit({phase:'login',kind:'stage',run:firstRun,message:'正在登录测试账号。'});
    emit({phase:'discovery',kind:'stage',run:firstRun,message:'正在整理功能入口。'});
    emit({phase:'execution',kind:'stage',run:firstRun,message:'正在体验。',total:11});
    emit({phase:'execution',kind:'case',run:firstRun,id:'writing',status:'verified'});
    emit({phase:'execution',kind:'case',run:firstRun,id:'writing',status:'verified'});
    return new Promise(resolve=>{complete=resolve});
  }});
  const p='engenius',c=newChat(workspace).id;
  assert.equal(workspace.snapshot(p,c).chat.messages.at(-1).action,'setup');
  assert.throws(()=>post(workspace,p,c,'密码fixture-only'),{status:400});
  const prepared=workspace.prepare(p,c,{mode:'email',email:'sandbox@example.com',password:'fixture-only'});
  assert.equal(prepared.chat.messages.at(-1).action,'offer');
  assert.doesNotMatch(JSON.stringify(prepared),/sandbox@example\.com|fixture-only/);
  assert.doesNotMatch(fs.readFileSync(path.join(runsDir,'workspace.json'),'utf8'),/sandbox@example\.com|fixture-only/);
  const proposal=prepared.chat.messages.at(-1).id;
  const draft=post(workspace,p,c,'补测：阅读练习');
  assert.equal(draft.chat.focused,true);
  assert.throws(()=>post(workspace,p,c,'启动完整体验',{offer:proposal}),{status:409});
  assert.equal(post(workspace,p,c,'可以',{replyTo:proposal}).chat.job,null);
  assert.equal(calls,0);
  const body={id:randomUUID(),text:'请启动完整体验，重点关注写作评分'};
  assert.equal(workspace.message(p,c,body).chat.job.status,'running');
  workspace.message(p,c,body);
  await tick();
  assert.equal(calls,1);
  assert.equal(workspace.snapshot(p,c).chat.job.phase,'execution');
  assert.equal(workspace.snapshot(p,c).chat.job.done,1);
  verifiedReport(runsDir,firstRun);
  complete({run:firstRun});
  await tick();
  assert.equal(workspace.message(p,c,body).chat.job.status,'done');
  assert.equal(workspace.snapshot(p,c).chat.messages.at(-1).action,'report');
  assert.equal(calls,1);
  assert.equal(workspace.snapshot(p,c).chat.mode,null);
  const subsequent=post(workspace,p,c,'启动完整体验').chat;
  assert.equal(subsequent.job.status,'done');
  assert.equal(subsequent.messages.at(-1).action,'setup');
  await tick();
  assert.equal(calls,1);
});

test('separate projects retain their chats and reports across a restart while a different chat can track the active run',async t=>{
  const runsDir=tempArchive(t);
  verifiedReport(runsDir,firstRun);
  verifiedReport(runsDir,'v2-2026-11-25T04-30-54-018Z-d0767','https://another.invalid');
  let complete,calls=0;
  const workspace=createWorkspace({runsDir,isConfigured:()=>true,run:({auth},emit)=>{
    calls++;
    assert.deepEqual(auth,{mode:'manual'});
    emit({phase:'execution',kind:'stage',run:secondRun,message:'正在执行体验。',total:11});
    return new Promise(resolve=>{complete=resolve});
  }});
  const p=workspace.createProject({name:'写作回归',description:'关注评分'}).project.id;
  const one=newChat(workspace,p).id,two=newChat(workspace,p).id,foreign=newChat(workspace).id;
  assert.throws(()=>workspace.snapshot(p,foreign),{status:404});
  workspace.prepare(p,two,{mode:'email',email:'other@example.com',password:'fixture-only'});
  const question=post(workspace,p,one,'可以启动完整体验吗？');
  assert.equal(question.chat.job,null);
  assert.equal(question.chat.messages.at(-1).action,'setup');
  assert.equal(post(workspace,p,one,'先不要启动完整体验').chat.job,null);
  assert.equal(post(workspace,p,one,'可以').chat.job,null);
  manual(workspace,p,one);
  assert.equal(post(workspace,p,one,'启动完整体验').chat.job.status,'running');
  await tick();
  const inOtherChat=workspace.snapshot(p,two);
  assert.equal(inOtherChat.chat.job,null);
  assert.equal(inOtherChat.project.progress.chatId,one);
  assert.equal(inOtherChat.project.progress.job.phase,'execution');
  assert.equal(post(workspace,'engenius',foreign,'启动完整体验').chat.messages.at(-1).action,'setup');
  manual(workspace,'engenius',foreign);
  const blocked=post(workspace,'engenius',foreign,'启动完整体验');
  assert.equal(blocked.chat.job,null);
  assert.match(blocked.chat.messages.at(-1).text,/另一条对话正在进行/);
  assert.equal(calls,1);
  verifiedReport(runsDir,secondRun);
  complete({run:secondRun});
  await tick();
  const restored=createWorkspace({runsDir,isConfigured:()=>true});
  assert.deepEqual(restored.snapshot('engenius').project.reports.map(r=>r.id),[firstRun]);
  assert.equal(restored.snapshot(p).project.chats.length,2);
  assert.equal(restored.snapshot(p,two).chat.mode,null);
  assert.match(restored.snapshot(p,one).chat.messages.at(-1).text,/报告已就绪/);
  assert.deepEqual(restored.snapshot(p).project.reports.map(r=>r.id),[secondRun]);
  assert.equal(restored.report(secondRun,p).chatId,one);
  assert.throws(()=>restored.report(secondRun,'engenius'),{status:404});
});

test('a lost connection can mark a run interrupted on restart without launching it again',async t=>{
  const runsDir=tempArchive(t);
  const runner=({auth},emit)=>{
    assert.equal(auth.mode,'manual');
    emit({phase:'execution',kind:'stage',run:secondRun,message:'正在执行体验。',total:11});
    return new Promise(()=>{});
  };
  const workspace=createWorkspace({runsDir,isConfigured:()=>true,run:runner});
  const c=newChat(workspace).id;
  manual(workspace,'engenius',c);
  const body={id:randomUUID(),text:'启动完整体验'};
  workspace.message('engenius',c,body);
  await tick();
  let started=0;
  const restored=createWorkspace({runsDir,isConfigured:()=>true,run:async()=>{started++}});
  const state=restored.message('engenius',c,body);
  assert.equal(state.chat.job.status,'interrupted');
  assert.equal(state.chat.job.phase,'execution');
  assert.equal(state.chat.job.run,secondRun);
  assert.match(state.chat.messages.at(-1).text,/工作台关闭/);
  await tick();
  assert.equal(started,0);
});

test('a missing model or a failed login can be addressed without retrying on its own',async t=>{
  let configured=false,calls=0;
  const workspace=createWorkspace({runsDir:tempArchive(t),isConfigured:()=>configured,
    run:async()=>{calls++;throw Object.assign(Error('登录未完成（登录响应 HTTP 401）。'),{code:'TEST_LOGIN_FAILED'})}});
  const p='engenius',c=newChat(workspace).id;
  post(workspace,p,c,'重点关注阅读');
  assert.equal(post(workspace,p,c,'启动完整体验').chat.messages.at(-1).action,'setup');
  const waiting=manual(workspace,p,c).chat;
  assert.notEqual(waiting.messages.at(-1).action,'offer');
  assert.match(waiting.messages.at(-1).text,/没有配置模型/);
  const unconfigured=post(workspace,p,c,'启动完整体验');
  assert.equal(unconfigured.chat.job,null);
  assert.match(unconfigured.chat.messages.at(-1).text,/没有配置模型/);
  assert.equal(calls,0);
  configured=true;
  post(workspace,p,c,'启动完整体验');
  await tick();
  assert.equal(workspace.snapshot(p,c).chat.job.status,'failed');
  assert.match(workspace.snapshot(p,c).chat.job.error,/401/);
  assert.equal(workspace.snapshot(p,c).chat.messages.at(-1).action,'setup');
  assert.equal(post(workspace,p,c,'启动完整体验').chat.messages.at(-1).action,'setup');
  const retry=manual(workspace,p,c);
  assert.equal(retry.chat.task,'重点关注阅读');
  assert.equal(retry.chat.job.status,'failed');
  assert.equal(calls,1);
  post(workspace,p,c,'启动完整体验');
  await tick();
  assert.equal(calls,2);
});

test('an explicit reply to a focused proposal runs only those paths and retains the existing special cases',async t=>{
  const called=[],p='engenius';
  const workspace=createWorkspace({runsDir:tempArchive(t),isConfigured:()=>true,
    run:async({selected,sample,resumeChat})=>{called.push({selected,sample,resumeChat});return {run:secondRun}}});
  const c=newChat(workspace).id;
  const draft=post(workspace,p,c,'补测：阅读练习、学习助手对话、阅读练习');
  assert.deepEqual(draft.chat.cases,['阅读练习','学习助手对话']);
  assert.equal(draft.chat.focused,true);
  assert.equal(draft.chat.messages.at(-1).action,'setup');
  assert.equal(called.length,0);
  const ready=manual(workspace,p,c);
  post(workspace,p,c,'开始补测',{offer:ready.chat.messages.at(-1).id});
  await tick();
  post(workspace,p,c,'补测：口语练习');
  manual(workspace,p,c);
  post(workspace,p,c,'可以');
  await tick();
  assert.deepEqual(called,[{selected:['reading','chat'],sample:1,resumeChat:true},{selected:['speaking'],sample:2,resumeChat:false}]);
});

test('foreign origins cannot change the workspace and legacy report endpoints remain valid',async t=>{
  const runsDir=tempArchive(t);
  verifiedReport(runsDir,firstRun);
  const server=workspaceServer(createWorkspace({runsDir}));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port;
  const result=await fetch(url+'/api/projects',{method:'POST',headers:{Origin:'https://example.invalid','Content-Type':'application/json'},
    body:JSON.stringify({name:'外部来源'})});
  assert.equal(result.status,403);
  await result.json();
  assert.equal((await (await fetch(url+'/api/workspace')).json()).projects.length,1);
  assert.equal((await (await fetch(url+'/api/report/'+firstRun)).json()).projectId,'engenius');
  assert.equal((await fetch(url+'/api/report/'+firstRun+'/download')).status,200);
  assert.equal((await fetch(url+'/api/projects/other/reports/'+firstRun)).status,404);
  assert.equal((await fetch(url+'/api/report/invalid/markdown')).status,404);
});
