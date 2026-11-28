import {createInterface} from 'node:readline/promises';
import {Writable} from 'node:stream';
export const defaultTask='以备考学习者身份检查生成计划、学习助手连续对话、听说读写作答、提交、校对与评分，并盘点基础训练及各二级入口。';
export async function fullIntake(example=false) {
  let mute=false;
  const out=new Writable({write(b,e,cb){if(!mute)process.stdout.write(b);cb()}});
  const rl=createInterface({input:process.stdin,output:out,terminal:!!process.stdin.isTTY});
  const ask=async(s,secret=false)=>{if(!secret)return (await rl.question(s)).trim();
    if(!process.stdin.isTTY)throw Error('凭据需要交互终端');process.stdout.write(s);mute=true;
    try{return await rl.question('')}finally{mute=false;process.stdout.write('\n')}};
  try{
    console.log('Engenius · V2 学习业务测评。仅操作测试账号；允许使用已有额度，不付款、不删记录、不修改账号资料。');
    if(!example){const url=await ask('产品网址（回车使用 https://engeniuslab.net）：');
      if(url&&new URL(url).origin!=='https://engeniuslab.net')throw Error('当前适配器仅支持 Engenius；未收集凭据。');}
    const task=example?defaultTask:await ask(`任务（回车默认：${defaultTask}）：`)||defaultTask;
    if(!example && await ask('允许在此账号生成学习计划、给 AI 发测试消息、保存练习答案并送评？输入 YES：')!=='YES')throw Error('未授权写入，未登录。');
    const mode=example?'email':(await ask('登录方式：回车在浏览器亲自登录；输入 2 使用测试邮箱：')==='2'?'email':'manual');
    const auth={mode};
    if(mode==='email'){auth.email=await ask('邮箱（隐藏）：',true);auth.password=await ask('密码（隐藏）：',true);
      if(!auth.email.includes('@')||!auth.password)throw Error('登录配置不完整');}
    return {task,auth};
  }finally{rl.close()}
}
