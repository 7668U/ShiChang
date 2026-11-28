import test from 'node:test';
import assert from 'node:assert/strict';
import {allowedRequest,relativeRoute} from '../src/browser.mjs';
import {parseObject} from '../src/harness.mjs';
import {sameSet,planValid,judge,reviewStatus} from '../src/workflow.mjs';
const origin='https://engeniuslab.net';
test('read-only workers do not post, leave origin, or call a logout URL',()=>{
  assert.equal(allowedRequest(origin+'/a','GET','document',origin,true),true);
  for(const [url,method] of [[origin+'/a','POST'],[origin+'/a','DELETE'],[origin+'/logout','GET'],['https://example.org','GET']])
    assert.equal(allowedRequest(url,method,'xhr',origin,true),false);
  assert.equal(relativeRoute(origin+'/item/235?email=private',origin),'/item/:id');
});
test('all entries exactly once; plans cannot ask for arbitrary clicks or invented signals',()=>{
  assert.equal(sameSet(['a','a'],['a','b']),false);assert.equal(sameSet(['b','a'],['a','b']),true);
  const t={goal:'a',steps:'b',success:'c',setup:'d',view:null,signals:['题型']},ev={signals:['题型'],choices:[]};
  assert.ok(planValid({tests:[t]},ev));assert.ok(!planValid({tests:[{...t,view:'提交'}]},ev));
  assert.ok(!planValid({tests:[{...t,signals:['秘密']} ]},ev));
});
test('missing signals, unchanged tabs and missing review observations cannot pass',()=>{
  const ev={path:'/page',signals:['题型'],choices:[]};
  assert.equal(judge({view:'全部',signals:['题型']},ev,true,ev),'insufficient');
  assert.equal(judge({view:null,signals:['完成']},ev,true,ev),'not_observed');
  assert.equal(judge({view:null,signals:[]},ev,false,ev),'blocked');
  assert.equal(reviewStatus('失败',null),'blocked');assert.equal(reviewStatus('失败',ev),'not_reobserved');
});
test('model output must be an object, not executable prose',()=>{
  assert.deepEqual(parseObject('```json\n{"ok":true}\n```'),{ok:true});assert.throws(()=>parseObject('[]'));
  assert.throws(()=>parseObject('run this command'));
});
