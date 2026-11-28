import {performance} from 'node:perf_hooks';
export function safePath(raw) {
  try {
    const u=new URL(raw);if(!['http:','https:','ws:','wss:'].includes(u.protocol))return '[local]';
    return u.hostname+u.pathname.split('/').map(s=>/^\d+$|[0-9a-f]{8}-[0-9a-f]{4}|@|%40|^[\w-]{28,}$|eyJ|token=/i.test(s)?':id':s.slice(0,70)).join('/');
  }catch{return '[unknown]'}
}
export const clean=s=>String(s??'').replace(/https?:\/\/[^\s"<>]+/gi,m=>safePath(m))
  .replace(/[\w.+-]+@[\w.-]+\.\w+/g,'[email]').replace(/\b(?:bearer\s+|sk-)[\w./+=-]+/gi,'[redacted]')
  .replace(/(?:cookie|password|authorization|access_token|refresh_token)\s*[:=]\s*\S+/gi,'[redacted]')
  .replace(/\b(?:eyJ[\w.-]+|\d{7,})\b/g,'[redacted]').replace(/\bchao\b/ig,'[profile]');
export function frameLocations(stack) {
  return String(stack||'').split('\n').slice(1,7).flatMap(line=>{
    const m=line.match(/(https?:\/\/[^\s)]+?):(\d+):(\d+)\)?\s*$/);
    return m?[{source:safePath(m[1]),line:Number(m[2]),column:Number(m[3])}]:[];
  }).slice(0,3);
}
export function classify(rows) {
  const unique=(a,fn)=>[...new Map(a.map(x=>[fn(x),x])).values()].slice(0,8);
  const relevant=rows.filter(r=>!r.background);
  const policyPaths=new Set(rows.filter(r=>r.kind==='policy').map(r=>r.path));
  return {
    http:unique(relevant.filter(r=>r.kind==='response'&&r.status>=400),r=>r.path+':'+r.status),
    js:unique(relevant.filter(r=>r.kind==='pageerror'),r=>r.message),
    transport:unique(relevant.filter(r=>['failed','ws-error'].includes(r.kind)&&!r.policy&&!/ERR_ABORTED/.test(r.message)),r=>r.path),
    console:unique(relevant.filter(r=>r.kind==='console-error'&&!policyPaths.has(r.path)),r=>r.message),
    policy:unique(rows.filter(r=>r.kind==='policy'&&!r.background),r=>r.path),
    slow:unique(relevant.filter(r=>r.kind==='response'&&r.ms>=3500),r=>r.path)
  };
}
export class Diagnostics{
  constructor(){this.rows=[];this.phase='open';this.started=performance.now();this.starts=new WeakMap();this.blocked=new WeakSet()}
  add(kind,extra){if(this.rows.length>=1600)return;this.rows.push({n:this.rows.length+1,at:new Date().toISOString(),
    t:Math.round(performance.now()-this.started),phase:this.phase,kind,...extra,background:/telemetry|analytics|favicon/i.test(extra.path||'')})}
  bind(ctx){
    ctx.on('request',r=>this.starts.set(r,performance.now()));
    ctx.on('response',r=>{const q=r.request(),type=q.resourceType();
      if(['xhr','fetch','document','media'].includes(type)||r.status()>=400)this.add('response',{method:q.method(),path:safePath(q.url()),status:r.status(),type,ms:Math.round(performance.now()-(this.starts.get(q)??performance.now()))})});
    ctx.on('requestfailed',r=>this.add('failed',{method:r.method(),path:safePath(r.url()),message:clean(r.failure()?.errorText).slice(0,120),policy:this.blocked.has(r)}));
    ctx.on('page',p=>{
      p.on('pageerror',e=>this.add('pageerror',{message:clean(e.name+': '+e.message).slice(0,190),frames:frameLocations(e.stack)}));
      p.on('console',m=>{if(m.type()!=='error'&&m.type()!=='warning')return;
        const msg=m.text();const safe=msg.match(/(?:net::ERR_[A-Z_]+|(?:TypeError|ReferenceError|NetworkError|NotAllowedError|NotFoundError|DOMException|Failed to (?:fetch|load resource)|WebSocket connection|CORS policy|Mixed Content|Content Security Policy)[^{}\n]{0,120})/i);
        this.add('console-'+m.type(),{message:safe?clean(safe[0]).slice(0,140):'[页面记录了一条诊断；原始参数未采集]',path:safePath(m.location().url||p.url()),
          line:m.location().lineNumber+1,column:m.location().columnNumber+1});
      });
      p.on('websocket',ws=>{this.add('ws-open',{path:safePath(ws.url())});
        let sent=0,received=0;
        ws.on('framesent',()=>{if(++sent===1)this.add('ws-first-outbound',{path:safePath(ws.url())})});
        ws.on('framereceived',()=>{if(++received===1)this.add('ws-first-inbound',{path:safePath(ws.url())})});
        ws.on('close',()=>this.add('ws-closed',{path:safePath(ws.url()),sent,received}));
        ws.on('socketerror',()=>this.add('ws-error',{path:safePath(ws.url()),message:'WebSocket socket error'}));});
    });
  }
  deny(req){this.blocked.add(req);this.add('policy',{method:req.method(),path:safePath(req.url())})}
}
