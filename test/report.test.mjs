import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import {finishReport} from '../src/workflow.mjs';

test('offline report binds each claim to an observed packet and renders the actual journey',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'report-fixture-'));
  const evidence=['E001','E002'].map((id,i)=>({id,module:['A','B'][i],path:'/test',signals:['测试'],choices:[],issues:[],blocked:[]}));
  const h={async ask(_lead,_job,{packets},valid){assert.equal(packets.length,1);
    assert.equal(valid({findings:[{n:999,note:'unfounded'}],next:'test'}),false);
    const out={findings:[{n:1,note:'看到了两个页面'}],next:'验证业务流程'};assert.ok(valid(out));return out}};
  try{
    await finishReport({h,dir,site:{product:'离线测试'},task:'导航',landing:'/a',lead:'lead',
      inventory:[],plans:[],results:[],reviews:[],evidence,
      journey:{from:'A',to:'B',goal:'从 A 到 B',status:'observed',evidence:['E001','E002']}});
    const md=fs.readFileSync(path.join(dir,'report.md'),'utf8');
    assert.match(md,/从「A」导航至「B」/);assert.match(md,/evidence\/E002.json/);
  }finally{if(path.dirname(dir)===path.resolve(os.tmpdir())&&path.basename(dir).startsWith('report-fixture-'))fs.rmSync(dir,{recursive:true,force:true})}
});
