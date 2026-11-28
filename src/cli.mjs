import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
import {Harness,MODEL,ROOT} from './harness.mjs';
import {ExperienceBrowser} from './browser.mjs';
import {runWorkflow,finishReport} from './workflow.mjs';
import {verify} from './verify.mjs';

async function intake(site,example) {
  let muted=false;
  const output=new Writable({write(data,enc,cb){if(!muted)process.stdout.write(data);cb()}});
  const rl=createInterface({input:process.stdin,output,terminal:!!process.stdin.isTTY});
  const read=async(label,secret=false)=>{
    if(!secret)return (await rl.question(label)).trim();
    if(!process.stdin.isTTY)throw Error('请在本地交互终端输入密码，或使用浏览器手动登录。');
    process.stdout.write(label);muted=true;
    try{return await rl.question('')}finally{muted=false;process.stdout.write('\n')}
  };
  try{
    console.log(`产品：${site.product} | ${site.origin}\n当前适配器仅支持只读操作；不会提交练习、生成计划、发送消息或付款。`);
    if(!example){
      const target=await read(`测评网址（默认 ${site.origin}）：`);
      if(target && new URL(target).origin!==site.origin)throw Error('第一版只支持 Engenius；其他产品须先配置并验证站点适配器。未收集账号信息。');
    }
    const task=example?site.defaultTask:(await read(`测评任务（回车采用默认任务：${site.defaultTask}）：`)||site.defaultTask);
    const mode=example?'email':(await read('登录配置：1 在专用浏览器亲自登录（默认），2 现有测试邮箱＋密码：')==='2'?'email':'manual');
    const auth={mode};
    if(mode==='email') {
      auth.email=await read('测试邮箱（输入不回显）：',true);
      auth.password=await read('测试密码（输入不回显）：',true);
      if(!auth.email.includes('@')||!auth.password)throw Error('登录配置不完整');
    }
    return {task,auth};
  }finally{rl.close()}
}
async function main() {
  const args=process.argv.slice(2);
  if(args[0]==='verify') {console.log(verify(path.resolve(args[1]||'.')));return}
  if(args[0]==='finish'){
    const dir=path.resolve(args[1]||'.'),read=n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));
    if(path.dirname(dir)!==path.resolve(ROOT,'runs'))throw Error('必须指定本项目的运行目录');
    const status=read('run.json'),intake=read('intake.json');
    if(status.stage!=='failed')throw Error('只能恢复已停止的失败运行');
    const [inventory,plans,results,journey,reviews]=['inventory.json','plans.json','results.json','journey.json','reviews.json'].map(read);
    if(reviews.length!==read('review-queue.json').length)throw Error('复核不完整，不能汇总');
    const evidence=fs.readdirSync(path.join(dir,'evidence')).filter(n=>/^E\d+\.json$/.test(n)).sort().map(n=>read('evidence/'+n));
    const h=new Harness(e=>fs.appendFileSync(path.join(dir,'audit.ndjson'),JSON.stringify({time:new Date().toISOString(),...e})+'\n'));
    try{
      const runtime=await h.init(),lead=h.session('lead-handoff');
      const outcome=await finishReport({h,site:{product:intake.product},dir,task:intake.task,landing:intake.landing,
        lead,inventory,plans,results,journey,reviews,evidence});
      const verification=verify(dir);
      fs.writeFileSync(path.join(dir,'run.json'),JSON.stringify({...status,stage:'completed',phase:'verified',reason:undefined,
        priorFailure:{phase:status.phase,reason:status.reason},landing:intake.landing,runtime,
        reportHandoff:{from:read('dispatch.json').lead,to:lead,mode:'stored-evidence-only'},...outcome,verification},null,2));
      console.log('已从现有证据完成汇总，没有登录或重测：',verification);
    }finally{await h.close()}return;
  }
  if(args.includes('--help')){
    console.log('npm start：交互任务与授权；npm start -- --example：Engenius 示例任务（交互输入凭据）；npm run doctor：真实模型自检；npm start -- verify <run-directory>：离线验证。');return;
  }
  if(args[0]==='doctor'){
    const h=new Harness(()=>{});try{console.log(await h.init(),MODEL);console.log(await h.ask(h.session('doctor'),'仅返回 JSON 对象，字段 ok 为 true。',{},o=>o.ok===true))}finally{await h.close()}return;
  }
  if(args.some(x=>x!=='--example'))throw Error('未知选项，使用 --help');
  const site=JSON.parse(fs.readFileSync(path.join(ROOT,'adapters/engenius.json'),'utf8'));
  if(!process.env.HEPAI_API_KEY)throw Error('缺少 HEPAI_API_KEY，尚未登录产品');
  const input=await intake(site,args.includes('--example'));
  const run=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,5);
  const dir=path.join(ROOT,'runs',run);
  fs.mkdirSync(path.join(dir,'evidence'),{recursive:true});
  console.log('运行目录：'+dir);
  const status=(stage,extra={})=>fs.writeFileSync(path.join(dir,'run.json'),JSON.stringify({run,model:MODEL,stage,...extra},null,2));
  status('starting');const web=new ExperienceBrowser(site,dir);
  let h,phase='model-init';
  try {
    h=new Harness(e=>fs.appendFileSync(path.join(dir,'audit.ndjson'),JSON.stringify({time:new Date().toISOString(),...e})+'\n'));
    const runtime=await h.init();
    phase='authentication';await web.open(input.auth.mode==='manual');
    const landing=await web.login(input.auth);delete input.auth.email;delete input.auth.password;
    console.log(`已验证产品登录，落点：${landing}`);phase='workflow';status('running',{landing,runtime});
    const result=await runWorkflow({h,web,site,dir,task:input.task,authMode:input.auth.mode,landing});
    phase='verification';const verification=verify(dir);
    status('completed',{runtime,landing,...result,verification});console.log('验收：',verification);
    console.log(path.join(dir,'report.md'));
  }catch(e){status('failed',{phase,reason:String(e.message).slice(0,480)});throw e}
  finally {delete input.auth.email;delete input.auth.password;await web.close();if(h)await h.close()}
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
