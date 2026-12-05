import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SuiteReporter, expectedKeys } from '../reporters/sanitized.mjs';

export function gate(report,exit,negative=false){
  const keys=expectedKeys(negative);
  assert.equal(keys.size,negative?1:65);
  assert.equal(report.schemaVersion,1);
  assert.equal(report.suite,negative?'R2B-NEGATIVE':'R2B');
  assert.equal(report.reporterError,false);
  assert.equal(report.expected,keys.size);
  assert.equal(report.actual,report.rows.length);
  assert.equal(report.rows.length,keys.size);
  assert.equal(report.runnerStatus,negative?'failed':'passed');
  assert.equal(report.status,negative?'FAIL':'PASS');
  assert.equal(exit,negative?1:0);
  assert.equal(report.passed,negative?0:keys.size);
  for(const row of report.rows){
    assert.ok(keys.delete(row.project+':'+row.id));
    assert.deepEqual(Object.keys(row).sort(),
      ['project','id','status','engineStatus','elapsed','browserVersion','check','cleanup','metadata'].sort());
    assert.equal(row.status,negative?'FAIL':'PASS');
    assert.equal(row.engineStatus,negative?'failed':'passed');
    assert.equal(row.check,negative?'SCENARIO':'COMPLETE');
    assert.equal(row.cleanup,true);
    assert.ok(typeof row.elapsed==='number'&&row.elapsed>=0&&row.elapsed<=3600000);
    assert.match(row.browserVersion,/^\d{1,5}(?:\.\d{1,6}){1,3}$/);
    if(row.id==='F02'&&['chromium-mobile','chromium-tablet','webkit-mobile'].includes(row.project)){
      assert.ok(row.metadata==='POSITIVE'||(row.project==='webkit-mobile'&&row.browserVersion==='27.2'&&
        row.metadata==='WEBKIT_27_2_METADATA_MISMATCH'));
    }else assert.equal(row.metadata,'NOT_APPLICABLE');
  }
  assert.equal(keys.size,0);
}

function negatives(){
  const temp=mkdtempSync(join(tmpdir(),'nc-reporter-'));
  const previous=process.env.QA_REPORT_PATH;
  process.env.QA_REPORT_PATH=join(temp,'report');
  try{
    const report=new SuiteReporter(true);
    function result(){
      return {duration:100,retry:0,status:'failed',error:{message:'QA_RAW_MARKER'},
        annotations:[{type:'r2b-proof',description:JSON.stringify({version:'145.0',check:'SCENARIO',cleanup:true,metadata:'NOT_APPLICABLE',raw:'QA_RAW_MARKER'})}]};
    }
    const known={title:'F01',parent:{project:()=>({name:'chromium-desktop'})}};
    report.onTestEnd(known,result());
    report.onEnd({status:'failed'});
    const serialized=readFileSync(process.env.QA_REPORT_PATH,'utf8');
    assert.ok(!serialized.includes('QA_RAW_MARKER'));
    const snapshot=JSON.parse(serialized);
    gate(snapshot,1,true);
    const mutate=[
      r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),r=>r.rows[0].id='UNKNOWN',
      r=>r.rows[0].engineStatus='skipped',r=>r.rows[0].engineStatus='timedOut',
      r=>r.rows[0].engineStatus='interrupted',r=>r.rows[0].cleanup=false,r=>r.reporterError=true
    ];
    for(const apply of mutate){
      const altered=structuredClone(snapshot);apply(altered);assert.throws(()=>gate(altered,1,true));
    }
    assert.throws(()=>gate(snapshot,0,true));
    for(const probe of ['duplicate','unknown','retry','global-error']){
      const rejected=new SuiteReporter(true);
      rejected.onTestEnd(known,result());
      if(probe==='duplicate')rejected.onTestEnd(known,result());
      if(probe==='unknown')rejected.onTestEnd({...known,title:'QA_RAW_MARKER'},result());
      if(probe==='retry')rejected.onTestEnd(known,{...result(),retry:1});
      if(probe==='global-error')rejected.onError(new Error('QA_RAW_MARKER'));
      rejected.onEnd({status:'failed'});
      assert.throws(()=>gate(JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8')),1,true));
    }
    console.log('R2B_NEGATIVE_REPORTER_GATE=PASS');
  }finally{
    if(previous===undefined)delete process.env.QA_REPORT_PATH;
    else process.env.QA_REPORT_PATH=previous;
    rmSync(temp,{recursive:true,force:true});
  }
}
try{
  const mode=process.argv[2];
  if(mode==='unit')negatives();
  else{
    const neg=mode==='negative';
    assert.ok(neg||mode==='matrix');
    const r=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));
    const allowed=expectedKeys(neg);
    if(Array.isArray(r.rows)){
      for(const row of r.rows.slice(0,allowed.size)){
        if(!allowed.has(row.project+':'+row.id))continue;
        const safe=(v,allowed)=>allowed.includes(v)?v:'UNKNOWN';
        const elapsed=Number.isFinite(row.elapsed)&&row.elapsed>=0&&row.elapsed<=3600000?row.elapsed:'UNKNOWN';
        const version=typeof row.browserVersion==='string'&&/^\d{1,5}(?:\.\d{1,6}){1,3}$/.test(row.browserVersion)?row.browserVersion:'UNKNOWN';
        console.log(['R2B_ROW',row.project,row.id,safe(row.status,['PASS','FAIL','SKIP']),elapsed,version,
          safe(row.metadata,['NOT_APPLICABLE','POSITIVE','WEBKIT_27_2_METADATA_MISMATCH']),
          safe(row.check,['START','SCENARIO','COMPLETE']),row.cleanup===true?'CLEAN':'NOT_CLEAN'].join(' '));
      }
    }
    gate(r,Number(process.argv[3]),neg);
    console.log('R2B_REPORT_'+mode.toUpperCase()+'=PASS');
  }
}catch{console.log('R2B_REPORT_GATE=FAIL');process.exitCode=1;}
