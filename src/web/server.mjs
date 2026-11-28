import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {isEvidenceId} from '../v2/screenshots.mjs';
import {fail} from './archive.mjs';
import {createWorkspace} from './workspace.mjs';
import {offlineReport,offlineReportPolicy} from './report-export.mjs';

export {createWorkspace};
const publicDir=fileURLToPath(new URL('./public/',import.meta.url));
const staticFiles={'/':['index.html','text/html; charset=utf-8'],'/studio.css':['studio.css','text/css; charset=utf-8'],
  '/app.mjs':['app.mjs','text/javascript; charset=utf-8'],'/icons.mjs':['icons.mjs','text/javascript; charset=utf-8'],
  '/report-view.mjs':['report-view.mjs','text/javascript; charset=utf-8'],
  '/mark.svg':['mark.svg','image/svg+xml']};
function end(res,status,body,type='application/json; charset=utf-8',headers={}){
  res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",...headers});
  res.end(body);
}
const json=(res,body)=>end(res,200,JSON.stringify(body));
async function bodyOf(req){
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw fail(415,'请求格式不正确。');
  const buffers=[];let size=0;
  for await(const part of req){size+=part.length;if(size>12000)throw fail(413,'输入内容太长。');buffers.push(part)}
  let body;
  try{body=JSON.parse(Buffer.concat(buffers).toString('utf8'))}catch{throw fail(400,'请求格式不正确。')}
  if(body===null||typeof body!=='object'||Array.isArray(body))throw fail(400,'请求格式不正确。');
  return body;
}
export function workspaceServer(workspace){
  // A second invocation that fails to bind must not reconcile the live server's jobs.
  const getWorkspace=()=>workspace??=createWorkspace();
  return createServer(async(req,res)=>{
    try{
      const port=req.socket.localPort,hosts=['127.0.0.1:'+port,'localhost:'+port];
      if(!hosts.includes(req.headers.host)||req.headers['sec-fetch-site']==='cross-site'
        ||(req.headers.origin&&!hosts.some(host=>req.headers.origin==='http://'+host)))throw fail(403,'此测评工作台只接受本机访问。');
      if(req.method==='GET'&&Object.hasOwn(staticFiles,req.url)){
        const [file,type]=staticFiles[req.url];return end(res,200,fs.readFileSync(path.join(publicDir,file)),type);
      }
      const route=req.url.match(/^\/api\/projects\/([a-z\d-]+)(?:\/(chats|reports)(?:\/([a-zA-Z\d-]+)(?:\/(message|setup))?)?)?$/);
      if(req.method==='POST'){
        if(req.url==='/api/projects')return json(res,getWorkspace().createProject(await bodyOf(req)));
        if(route){
          const [,project,scope,id,action]=route;
          if(scope==='chats'&&!id){await bodyOf(req);return json(res,getWorkspace().createChat(project))}
          if(scope==='chats'&&action==='setup')return json(res,getWorkspace().prepare(project,id,await bodyOf(req)));
          if(scope==='chats'&&action==='message')return json(res,getWorkspace().message(project,id,await bodyOf(req)));
        }
      }
      if(req.method!=='GET')throw fail(404,'页面不存在。');
      if(req.url==='/api/workspace')return json(res,getWorkspace().snapshot());
      if(route){
        const [,project,scope,id,action]=route;
        if(!scope||scope==='chats'&&id&&!action)return json(res,getWorkspace().snapshot(project,id));
        if(scope==='reports'&&id&&!action)return json(res,getWorkspace().report(id,project));
      }
      const match=req.url.match(/^\/api\/report\/([a-zA-Z\d-]+)(?:\/(markdown|download|evidence\/([a-z]+-\d+)\.png))?$/);
      if(match){
        const [,id,action,asset]=match,app=getWorkspace();
        if(!action)return json(res,app.report(id));
        const d=app.reportDir(id);
        if(action==='download'){
          const html=offlineReport(app.report(id),key=>{
            if(!isEvidenceId(key))return null;
            try{return fs.readFileSync(path.join(d,'evidence',key+'.png'))}catch{return null}
          });
          return end(res,200,html,'text/html; charset=utf-8',{'Content-Disposition':'attachment; filename="evaluation-'+id+'.html"',
            'Content-Security-Policy':offlineReportPolicy+"; frame-ancestors 'none'"});
        }
        if(action==='markdown'){
          res.setHeader('Content-Disposition','attachment; filename="evaluation-'+id+'.md"');
          return end(res,200,fs.readFileSync(path.join(d,'report.md')),'text/plain; charset=utf-8');
        }
        const file=path.join(d,'evidence',asset+'.png');
        if(!fs.existsSync(file))throw fail(404,'未找到这张证据截图。');
        return end(res,200,fs.readFileSync(file),'image/png');
      }
      throw fail(404,'页面不存在。');
    }catch(e){end(res,e.status||500,JSON.stringify({error:e.status?e.message:'工作台暂时无法完成这个操作。'}))}
  });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.REVIEW_WEB_PORT||4317);
  const server=workspaceServer();
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`端口已占用。如果工作台已打开，请访问 http://127.0.0.1:${port}`:'无法启动本地测评工作台。');process.exitCode=1});
  server.listen(port,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port;
    console.log('试场 · '+url);
    if(process.argv.includes('--open')&&process.platform==='win32'){
      const browser=spawn('explorer.exe',[url],{stdio:'ignore',windowsHide:true});
      browser.on('error',()=>{});browser.unref();
    }
  });
}
