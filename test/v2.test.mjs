import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Ledger,permit,Trail} from '../src/v2/runtime.mjs';
import {classify,safePath,clean,frameLocations} from '../src/v2/diagnostics.mjs';
import {gradeSignal,gradeDetails} from '../src/v2/journeys.mjs';
import {controlledListeningAnswers,examCompleteness,playbackAdvanced} from '../src/v2/answer-policy.mjs';
import {esc} from '../src/v2/bundle.mjs';
const origin='https://engeniuslab.net';
test('a review cannot submit; learning writes cannot pay, delete, or leave the product',()=>{
  assert.ok(permit(origin+'/api/study-plan/generate','POST','xhr',origin,true));
  for(const [u,m,w] of [[origin+'/api/study-plan/generate','POST',false],[origin+'/api/chat/delete','POST',true],
    [origin+'/api/order/chat','POST',true],[origin+'/api/answer','DELETE',true],['https://other.invalid/chat','POST',true]])assert.equal(permit(u,m,'xhr',origin,w),false);
});
test('query, account identifiers and credentials do not enter diagnostic URLs',()=>{
  const s=safePath(origin+'/report/12345?token=SECRET#email');assert.equal(s,'engeniuslab.net/report/:id');
  assert.ok(!clean('user@example.org https://engeniuslab.net/a?token=SECRET').includes('SECRET'));
  assert.deepEqual(frameLocations('TypeError\n    at render (https://site.test/app.js?token=SECRET:5:17)'),[{source:'site.test/app.js',line:5,column:17}]);
});
test('policy, server status, background telemetry and actual transport failures stay separate',()=>{
  const base={path:'site/x',method:'POST'};const d=classify([{...base,kind:'response',status:503},{...base,kind:'failed',policy:true,message:'blocked'},
    {...base,kind:'policy'},{...base,kind:'failed',message:'net::ERR_CONNECTION_RESET'}, {...base,kind:'response',status:404,background:true}]);
  assert.deepEqual([d.http.length,d.transport.length,d.policy.length],[1,1,1]);assert.equal(d.http[0].status,503);
});
test('failed dispatch is not replayed after reopening the ledger',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'v2-ledger-'));
  try{let clicks=0;await assert.rejects(new Ledger(dir).once('reading:submit',async()=>{clicks++;throw Error('uncertain')}));
    await assert.rejects(new Ledger(dir).once('reading:submit',async()=>{clicks++}));assert.equal(clicks,1);
  }finally{fs.unlinkSync(path.join(dir,'effects.ndjson'));fs.rmdirSync(dir)}
});
test('a submit button, a successful HTTP call or an unchanged page is not a verified grade',()=>{
  assert.equal(gradeSignal('Submit 查看解析','/select','/practice').verified,false);
  assert.equal(gradeSignal('得分 7','/practice','/practice').verified,false);
  assert.equal(gradeSignal('得分 7 正确答案','/report','/practice').verified,true);
});
test('Engenius result layout preserves percent, answer comparison and rubric without guessing scores',()=>{
  const data='我的答案：A\n正确答案：B\n作答结果\n42.85%\n准确率\nGrammatical & Range & Accuracy\n8 / 9';
  const g=gradeDetails(data);assert.equal(g.accuracy,'42.85');assert.deepEqual(g.examples,[{submitted:'A',expected:'B'}]);assert.deepEqual(g.dimensions,{GRA:8});
  assert.ok(gradeSignal(data,'/reading/practice-analyse/id','/reading/practice/id').verified);
  assert.ok(!gradeSignal('得分 8','/dashboard','/exam').verified);
});
test('visible website or model text is data in the offline HTML artifact',()=>{
  assert.equal(esc('<script>alert("x")</script>'),'&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
});
test('later report enrichment does not mutate captured evidence',async()=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'v2-evidence-'));fs.mkdirSync(path.join(d,'evidence'));
  const data={scores:{TR:5}};try{
    const t=new Trail('writing',d,null,null),e=await t.point({url:()=>origin+'/writing/report'},'capture','observed',data);
    data.scores.TR=8;data.parts={};assert.deepEqual(e,JSON.parse(fs.readFileSync(path.join(d,'evidence/writing-01.json'))));assert.equal(e.details.scores.TR,5);
  }finally{fs.unlinkSync(path.join(d,'evidence/writing-01.json'));fs.rmdirSync(path.join(d,'evidence'));fs.rmdirSync(d)}
});
test('a set cannot be submitted if a section is duplicated, empty or has unwritten answers',()=>{
  const complete={used:2,total:2};
  assert.equal(examCompleteness([complete,complete],['1','2'],2).ready,true);
  assert.equal(examCompleteness([complete,complete],['1','1'],2).ready,false);
  assert.equal(examCompleteness([complete,{used:0,total:0}],['1','2'],2).ready,false);
  assert.equal(examCompleteness([complete,{used:1,total:2}],['1','2'],2).ready,false);
});
test('playing evidence requires fresh advancement on the same media, not a reused nonzero playhead',()=>{
  const before={source:'test-audio-1',current:8.4,paused:false};
  assert.equal(playbackAdvanced(before,{...before}),false);
  assert.equal(playbackAdvanced(before,{...before,current:9.1,paused:true}),false);
  assert.equal(playbackAdvanced(before,{...before,current:9.1,source:'test-audio-2'}),false);
  assert.equal(playbackAdvanced(before,{...before,current:9.1}),true);
  const [blank,choice,unavailable]=controlledListeningAnswers([{type:'blank',choices:[]},
    {type:'choice',choices:['first','second']},{type:'select',choices:[]}]);
  assert.match(blank,/^[a-z]+$/);
  assert.ok(choice>=1&&choice<=2);
  assert.equal(unavailable,'');
});
