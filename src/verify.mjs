import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {digest} from './browser.mjs';
import {MODEL} from './harness.mjs';
export function verify(dir) {
  const read=n=>JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));
  const intake=read('intake.json'),plans=read('plans.json'),inv=read('inventory.json'),results=read('results.json'),reviews=read('reviews.json');
  const evidence=read('evidence-index.json'), ids=new Set(evidence.map(x=>x.id)), sessions=new Set();
  const audit=fs.readFileSync(path.join(dir,'audit.ndjson'),'utf8').trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(intake.model,MODEL);assert.ok(audit.every(x=>x.model===MODEL));assert.equal(evidence.length,ids.size);
  for(const a of audit.filter(x=>x.outcome==='accepted'))sessions.add(a.sessionId);
  const dispatch=read('dispatch.json');assert.ok(sessions.has(dispatch.lead));
  assert.deepEqual(inv.map(i=>i.module),dispatch.order);assert.ok(plans.length>0);
  const board=read('assignments.json'),journey=read('journey.json');
  assert.deepEqual(board.tasks.map(x=>x.id).sort(),plans.map(x=>x.id).sort());
  if(journey.status==='observed'){assert.equal(journey.evidence.length,2);assert.ok(journey.evidence.every(id=>ids.has(id)))}
  assert.deepEqual(plans.flatMap(p=>p.tests.map(t=>t.id)).sort(),results.map(t=>t.id).sort());
  const owner=new Set([dispatch.lead]);
  for(const p of plans){assert.ok(sessions.has(p.scout)&&sessions.has(p.tester)&&ids.has(p.ev));for(const s of [p.scout,p.tester]){assert.ok(!owner.has(s));owner.add(s)}}
  for(const r of results){assert.ok(r.evidence.every(id=>ids.has(id)));if(r.status==='observed')assert.ok(r.evidence.length)}
  assert.equal(reviews.length,read('review-queue.json').length);
  for(const r of reviews){assert.ok(sessions.has(r.reviewer)&&!owner.has(r.reviewer));owner.add(r.reviewer);
    if(r.status!=='blocked'){assert.ok(ids.has(r.fresh));assert.notEqual(r.fresh,r.initial);assert.equal(evidence.find(e=>e.id===r.fresh)?.phase,'review')}
  }
  const report=read('summary.json');for(const x of report.highlights)assert.ok(x.refs.length&&x.refs.every(id=>ids.has(id)));
  let images=0;for(const e of evidence){
    assert.match(e.id,/^E\d+$/);assert.deepEqual(read(`evidence/${e.id}.json`),e);
    if(e.image){assert.equal(e.image,`evidence/${e.id}.png`);assert.equal(digest(fs.readFileSync(path.join(dir,e.image))),e.sha256);images++}
  }
  assert.ok(fs.statSync(path.join(dir,'report.md')).size>0);
  return {acceptedModelTurns:audit.filter(x=>x.outcome==='accepted').length,distinctSessions:sessions.size,
    inventory:inv.length,tests:results.length,reviews:reviews.length,evidence:evidence.length,verifiedImages:images};
}
