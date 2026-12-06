import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SuiteReporter, expectedKeys, diagnosticKeys, diagnosticCheckpoints, safeObservations, reloadKeys, safeReload, completeReload, mobileFixKeys, safeMobileGeometry, completeMobileGeometry, scrollKeys, scrollCheckpoints, safeScrollMetrics, readScrollRepairProof, tdKeys, tdProof, tdMetrics, pfKeys, pfMetrics, pf03Life, pf03Network, srKeys, srPhases, srMetrics, srTraceValid } from '../reporters/sanitized.mjs';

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
const diagnosticVersions={chromium:'159.0.8154.6',webkit:'27.2',firefox:'159.0'};
function validateDiagnosticRow(row){
  assert.deepEqual(Object.keys(row).sort(),[
    'project','id','engineStatus','elapsed','browserVersion','checkpoint','lastCompleted','error','cleanup','observations'
  ].sort());
  assert.ok(diagnosticKeys().has(row.project+':'+row.id));
  assert.equal(row.browserVersion,diagnosticVersions[row.project.split('-')[0]]);
  assert.ok(typeof row.elapsed==='number'&&Number.isFinite(row.elapsed)&&row.elapsed>=0&&row.elapsed<=3600000);
  assert.ok(diagnosticCheckpoints.has(row.checkpoint)&&diagnosticCheckpoints.has(row.lastCompleted));
  assert.ok(['passed','failed'].includes(row.engineStatus));
  assert.equal(row.cleanup,true);
  assert.deepEqual(row.observations,safeObservations(row.observations));
  if(row.engineStatus==='passed'){
    assert.equal(row.checkpoint,'COMPLETE');assert.equal(row.error,'NONE');
  }else{
    assert.notEqual(row.checkpoint,'COMPLETE');assert.ok(['ASSERTION','TIMEOUT','ERROR','TYPE_ERROR'].includes(row.error));
  }
}
function diagnosticGate(report,exit){
  const keys=diagnosticKeys();
  assert.equal(keys.size,13);
  assert.equal(report.schemaVersion,1);
  assert.equal(report.suite,'R2B-R1');
  assert.equal(report.reporterError,false);
  assert.equal(report.rows.length,keys.size);
  for(const row of report.rows){
    validateDiagnosticRow(row);
    assert.ok(keys.delete(row.project+':'+row.id));
  }
  assert.equal(keys.size,0);
  const failed=report.rows.filter(row=>row.engineStatus==='failed').length;
  assert.equal(report.runnerStatus,failed?'failed':'passed');
  assert.equal(exit,failed?1:0);
}
function diagnosticUnit(){
  const baseline={schemaVersion:1,suite:'R2B-R1',reporterError:false,runnerStatus:'failed',
    rows:[...diagnosticKeys()].map((key,i)=>{
      const [project,id]=key.split(':');
      return {project,id,engineStatus:i?'passed':'failed',elapsed:10,browserVersion:diagnosticVersions[project.split('-')[0]],
        checkpoint:i?'COMPLETE':'OPEN_SYNC_ASSERT',lastCompleted:'NETWORK_GUARD',error:i?'NONE':'ASSERTION',
        cleanup:true,observations:{newDocument:false}};
    })};
  diagnosticGate(baseline,1);
  for(const mutate of [
    r=>r.rows.pop(),r=>r.rows[1]=r.rows[0],r=>r.rows[0].id='UNKNOWN',
    r=>r.rows[0].engineStatus='skipped',r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].engineStatus='interrupted',
    r=>r.rows[0].observations.raw='QA_RAW',r=>r.rows[0].checkpoint='QA_RAW',r=>r.rows[0].cleanup=false,
    r=>r.rows[0].browserVersion='90.0',r=>r.reporterError=true,r=>r.runnerStatus='passed'
  ]){
    const copy=structuredClone(baseline);
    mutate(copy);assert.throws(()=>diagnosticGate(copy,1));
  }
  assert.throws(()=>diagnosticGate(baseline,0));
  assert.deepEqual(safeObservations({registry:0,openBefore:'QA_RAW',url:'QA_RAW'}),{registry:0});
  console.log('R2B_R1_VALIDATOR_UNIT=PASS');
}
function checkReloadRow(row){
  assert.deepEqual(Object.keys(row).sort(),[
    'project','id','engineStatus','elapsed','browserVersion','checkpoint','error','cleanup','reload','observations'
  ].sort());
  assert.ok(reloadKeys().has(row.project+':'+row.id));
  assert.equal(row.browserVersion,diagnosticVersions[row.project.split('-')[0]]);
  assert.ok(typeof row.elapsed==='number'&&Number.isFinite(row.elapsed)&&row.elapsed>=0&&row.elapsed<=3600000);
  assert.ok(['passed','failed','skipped','timedOut','interrupted'].includes(row.engineStatus));
  assert.ok(diagnosticCheckpoints.has(row.checkpoint)||row.checkpoint==='UNKNOWN');
  assert.ok(['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR','UNKNOWN'].includes(row.error));
  assert.equal(typeof row.cleanup,'boolean');
  assert.deepEqual(row.reload,safeReload(row.reload));
  assert.deepEqual(row.observations,safeObservations(row.observations));
}
function reloadGate(report,exit,ref){
  const keys=reloadKeys();
  assert.equal(keys.size,11);
  assert.equal(report.schemaVersion,1);
  assert.equal(report.suite,'R2B-R2A');
  assert.match(ref,/^[0-9a-f]{40}$/);
  assert.equal(report.source,ref);
  assert.equal(report.reporterError,false);
  assert.equal(report.rows.length,keys.size);
  assert.equal(report.runnerStatus,'passed');
  assert.equal(report.accepted,true);
  assert.equal(exit,0);
  for(const row of report.rows){
    checkReloadRow(row);
    assert.ok(keys.delete(row.project+':'+row.id));
    assert.equal(row.engineStatus,'passed');assert.equal(row.checkpoint,'COMPLETE');
    assert.equal(row.error,'NONE');assert.equal(row.cleanup,true);
    assert.ok(completeReload(row.reload,row.id));
  }
  assert.equal(keys.size,0);
}
function reloadUnit(){
  const ref='a'.repeat(40);
  const baseline={schemaVersion:1,suite:'R2B-R2A',source:ref,reporterError:false,runnerStatus:'passed',accepted:true,
    rows:[...reloadKeys()].map(value=>{
      const [project,id]=value.split(':');
      return {project,id,engineStatus:'passed',elapsed:100,browserVersion:diagnosticVersions[project.split('-')[0]],
        checkpoint:'COMPLETE',error:'NONE',cleanup:true,observations:{},
        reload:{route:id==='F09'?'HYDRATION':'SHOP',stage:'COMPLETE',documentRequest:true,
          ready:true,loaded:true,origin:true,hash:true,topLevel:true,timeOriginChanged:false,wrongWeek:false,synced:true,
          documentStatus:200,registry:200,week:200,reservations:200}};
    })};
  reloadGate(baseline,0,ref);
  const rejected=[
    r=>r.rows.pop(),r=>r.rows[1]=r.rows[0],r=>r.rows[0].id='F04',r=>r.source='b'.repeat(40),
    r=>r.rows[0].reload=null,r=>r.rows[0].reload.documentRequest=false,r=>r.rows[0].reload.documentStatus=null,
    r=>r.rows[0].reload.week=404,r=>r.rows[0].reload.wrongWeek=true,r=>r.rows[0].reload.origin=false,
    r=>r.rows[0].reload.registry=null,r=>r.rows[0].reload.reservations=503,r=>r.rows[0].reload.loaded=false,
    r=>r.rows[0].reload.synced=false,r=>r.rows[0].reload.hash=false,r=>r.rows[0].reload.topLevel=false,
    r=>r.rows[0].reload.stage='FRESH_GET',r=>r.rows[0].reload.raw='QA_RAW',
    r=>r.rows[0].engineStatus='skipped',r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].engineStatus='interrupted',
    r=>r.rows[0].cleanup=false,r=>r.runnerStatus='failed',r=>r.reporterError=true,r=>r.accepted=false
  ];
  for(const mutate of rejected){
    const copy=structuredClone(baseline);mutate(copy);assert.throws(()=>reloadGate(copy,0,ref));
  }
  assert.throws(()=>reloadGate(baseline,1,ref));
  console.log('R2B_R2A_VALIDATOR_UNIT='+JSON.stringify({positive:1,negative:rejected.length+1}));
}
function checkMobileRow(row){
  assert.deepEqual(Object.keys(row).sort(),[
    'project','id','engineStatus','elapsed','browserVersion','checkpoint','error','cleanup','geometry'
  ].sort());
  assert.ok(mobileFixKeys().has(row.project+':'+row.id));
  assert.equal(row.browserVersion,diagnosticVersions[row.project.split('-')[0]]);
  assert.ok(typeof row.elapsed==='number'&&Number.isFinite(row.elapsed)&&row.elapsed>=0&&row.elapsed<=3600000);
  assert.ok(['passed','failed','skipped','timedOut','interrupted'].includes(row.engineStatus));
  assert.ok(diagnosticCheckpoints.has(row.checkpoint)||row.checkpoint==='UNKNOWN');
  assert.ok(['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR','UNKNOWN'].includes(row.error));
  assert.equal(typeof row.cleanup,'boolean');
  assert.deepEqual(row.geometry,safeMobileGeometry(row.geometry));
}
function mobileFixGate(report,exit,ref){
  const keys=mobileFixKeys();
  assert.equal(keys.size,2);
  assert.equal(report.schemaVersion,1);
  assert.equal(report.suite,'R2B-R2B');
  assert.match(ref,/^[0-9a-f]{40}$/);
  assert.equal(report.source,ref);
  assert.equal(report.reporterError,false);
  assert.equal(report.rows.length,keys.size);
  assert.equal(report.runnerStatus,'passed');
  assert.equal(report.accepted,true);
  assert.equal(exit,0);
  for(const row of report.rows){
    checkMobileRow(row);
    assert.ok(keys.delete(row.project+':'+row.id));
    assert.equal(row.engineStatus,'passed');
    assert.equal(row.checkpoint,'COMPLETE');
    assert.equal(row.error,'NONE');
    assert.equal(row.cleanup,true);
    assert.ok(completeMobileGeometry(row.geometry));
  }
  assert.equal(keys.size,0);
}
function mobileFixUnit(){
  const ref='a'.repeat(40);
  const geometry={w:390,h:844,sw:390,sh:844,dpr:3,vw:390,vh:844,configWidth:390,configHeight:844,top:true,tz:true,
    actionX:354,actionY:755,actionBottom:781,navTop:782,scrollY:0,hit:'ACTION',dialogVisible:true,dialogScroll:0,
    ...Object.fromEntries(['pulpit','plan','zakupy','zapasy','dialog'].flatMap(region=>[
      ['overflow_'+region,0],['scroll_'+region,0]
    ]))};
  const baseline={schemaVersion:1,suite:'R2B-R2B',source:ref,reporterError:false,runnerStatus:'passed',accepted:true,
    rows:[...mobileFixKeys()].map(value=>{
      const [project,id]=value.split(':');
      return {project,id,engineStatus:'passed',elapsed:100,browserVersion:diagnosticVersions[project.split('-')[0]],
        checkpoint:'COMPLETE',error:'NONE',cleanup:true,geometry:{...geometry}};
    })};
  mobileFixGate(baseline,0,ref);
  const rejected=[
    r=>r.rows.pop(),r=>r.rows[1]=r.rows[0],r=>r.rows[0].id='F05',r=>r.source='b'.repeat(40),
    r=>r.rows[0].geometry.hit='NAV',r=>r.rows[0].geometry.actionBottom=784,r=>r.rows[0].geometry.navTop=0,
    r=>r.rows[0].geometry.vw=391,r=>r.rows[0].geometry.dialogVisible=false,r=>delete r.rows[0].geometry.dialogScroll,
    r=>delete r.rows[0].geometry.overflow_plan,r=>r.rows[0].geometry.overflow_dialog=2,
    r=>delete r.rows[0].geometry.scroll_zapasy,r=>r.rows[0].geometry.raw='QA_RAW',
    r=>r.rows[0].engineStatus='failed',r=>r.rows[0].engineStatus='skipped',
    r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].engineStatus='interrupted',
    r=>r.rows[0].cleanup=false,r=>r.runnerStatus='failed',r=>r.reporterError=true,r=>r.accepted=false
  ];
  for(const mutate of rejected){
    const copy=structuredClone(baseline);mutate(copy);assert.throws(()=>mobileFixGate(copy,0,ref));
  }
  assert.throws(()=>mobileFixGate(baseline,1,ref));
  console.log('R2B_R2B_VALIDATOR_UNIT='+JSON.stringify({positive:1,negative:rejected.length+1}));
}
const scrollSources={
  A:'35fd6af0bc977780757c73062b04fcbd64883f95',
  B:'13b41fe53764c4ccf79c036c230a55091ac96309'
};
function checkScrollRow(row,variant){
  assert.deepEqual(Object.keys(row).sort(),[
    'variant','project','id','engineStatus','elapsed','browserVersion','checkpoint','error','cleanup','metrics'
  ].sort());
  assert.equal(row.variant,variant);
  assert.ok(scrollKeys(variant).has(row.project+':'+row.id));
  assert.equal(row.browserVersion,diagnosticVersions[row.project.split('-')[0]]);
  assert.ok(typeof row.elapsed==='number'&&Number.isFinite(row.elapsed)&&row.elapsed>=0&&row.elapsed<=3600000);
  assert.ok(['passed','failed','skipped','timedOut','interrupted'].includes(row.engineStatus));
  assert.ok(scrollCheckpoints.has(row.checkpoint)||row.checkpoint==='UNKNOWN');
  assert.ok(['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR','UNKNOWN'].includes(row.error));
  assert.equal(typeof row.cleanup,'boolean');
  assert.deepEqual(row.metrics,safeScrollMetrics(row.metrics));
}
function checkScrollProof(row){
  const m=row.metrics;
  assert.ok(Number.isInteger(m.libraryTotal)&&m.libraryTotal>=13);
  assert.equal(m.initialCount,6);assert.equal(m.initialUnique,true);
  assert.equal(row.cleanup,true);
  if(row.engineStatus==='passed'){
    assert.equal(row.checkpoint,'COMPLETE');assert.equal(row.error,'NONE');
  }else{
    assert.equal(row.checkpoint,row.id);
    assert.ok(['ASSERTION','TIMEOUT','ERROR','TYPE_ERROR'].includes(row.error));
  }
  if(row.id==='SP02'||(row.id==='SP05'&&m.inputMode==='WHEEL')){
    assert.equal(m.inputMode,'WHEEL');
    assert.equal(m.trustedWheel,1);
    assert.equal(m.wheelTarget,'MAIN');
    assert.ok(m.wheelDelta>0);
    for(const key of ['deltaWindow','deltaMain','before_windowY','after_windowY','before_mainY','after_mainY',
      'before_documentHeight','before_documentClient','before_mainHeight','before_mainClient','before_sentinelTop',
      'after_sentinelTop','after_documentOverflow','after_mainOverflow']){
      assert.ok(Number.isFinite(m[key]),key);
    }
    assert.ok(['DOCUMENT','MAIN','NONE'].includes(m.scrollTarget));
    if(row.engineStatus==='passed')assert.ok(m.deltaWindow>0||m.deltaMain>0);
  }
  if(row.id==='SP02'){
    assert.equal(m.clicks,0);
    assert.ok(Number.isInteger(m.afterCount)&&typeof m.afterUnique==='boolean');
    if(row.engineStatus==='passed'){assert.equal(m.afterCount,12);assert.equal(m.afterUnique,true);}
  }
  if(['SP03','SP04','SP06'].includes(row.id)||row.id==='SP05'){
    assert.ok(Number.isInteger(m.beforeCount)&&Number.isInteger(m.afterCount));
    if(row.engineStatus==='passed'){
      assert.equal(m.beforeCount,6);assert.equal(m.afterCount,12);
      assert.equal(m.trustedClicks,row.id==='SP05'?0:1);
      assert.equal(m.afterUnique,true);
      if(row.id!=='SP05'){
        assert.equal(m.inputMode,row.project.endsWith('-desktop')?'CLICK':'TAP');
        if(m.inputMode==='TAP')assert.equal(m.touch,1);
      }
    }
  }
  if(row.id==='SP04'&&row.engineStatus==='passed'){
    assert.deepEqual([m.resetCount,m.emptyCount,m.clearedCount],[6,0,6]);
    assert.ok(m.resetUnique&&m.emptyUnique&&m.clearedUnique);
  }
  if(row.id==='SP05'&&row.engineStatus==='passed'){
    assert.ok(m.after_documentOverflow<=1&&m.after_mainOverflow<=1);
    assert.equal(m.after_hit,'ACTION');assert.equal(m.after_topLevel,true);
  }
  if(row.id==='SP06'&&row.engineStatus==='passed'){
    assert.equal(m.returnCount,6);assert.equal(m.returnUnique,true);
    for(const key of ['returnWindowBefore','returnMainBefore','returnWindowAfter','returnMainAfter'])assert.ok(Number.isFinite(m[key]));
  }
}
function scrollGate(report,exit,variant,proof=true){
  const keys=scrollKeys(variant);
  assert.equal(keys.size,24);
  assert.equal(report.schemaVersion,1);
  assert.equal(report.suite,'SCROLLPORT');
  assert.equal(report.variant,variant);
  assert.equal(report.source,scrollSources[variant]);
  assert.equal(report.reporterError,false);
  assert.equal(report.rows.length,keys.size);
  for(const row of report.rows){
    checkScrollRow(row,variant);
    assert.ok(keys.delete(row.project+':'+row.id));
    assert.ok(['passed','failed'].includes(row.engineStatus));
    if(proof)checkScrollProof(row);
  }
  assert.equal(keys.size,0);
  const failed=report.rows.filter(row=>row.engineStatus==='failed').length;
  assert.equal(report.runnerStatus,failed?'failed':'passed');
  assert.equal(exit,failed?1:0);
}
function scrollUnit(){
  const make=variant=>({schemaVersion:1,suite:'SCROLLPORT',source:scrollSources[variant],variant,
    reporterError:false,runnerStatus:'passed',rows:[...scrollKeys(variant)].map(value=>{
      const [project,id]=value.split(':');
      const metrics={libraryTotal:19,initialCount:6,initialUnique:true,beforeCount:6,afterCount:12,afterUnique:true,
        inputMode:project.endsWith('-desktop')?'CLICK':'TAP',trustedClicks:1,touch:1,
        resetCount:6,emptyCount:0,clearedCount:6,returnCount:6,resetUnique:true,emptyUnique:true,clearedUnique:true,returnUnique:true,
        returnWindowBefore:0,returnMainBefore:0,returnWindowAfter:0,returnMainAfter:0};
      if(id==='SP02'||id==='SP05')Object.assign(metrics,{inputMode:'WHEEL',trustedWheel:1,clicks:0,trustedClicks:0,
        wheelTarget:'MAIN',wheelDelta:100,deltaMain:100,deltaWindow:0,before_windowY:0,after_windowY:0,before_mainY:0,
        after_mainY:100,before_documentHeight:844,before_documentClient:844,before_mainHeight:1000,before_mainClient:700,
        before_sentinelTop:900,after_sentinelTop:700,after_documentOverflow:0,after_mainOverflow:0,
        scrollTarget:'MAIN',after_hit:'ACTION',after_topLevel:true});
      return {variant,project,id,engineStatus:'passed',elapsed:100,browserVersion:diagnosticVersions[project.split('-')[0]],
        checkpoint:'COMPLETE',error:'NONE',cleanup:true,metrics};
    })});
  const base=make('A');
  scrollGate(base,0,'A');scrollGate(make('B'),0,'B');
  const negative=[
    r=>r.rows.pop(),r=>r.rows[1]=r.rows[0],r=>r.rows[0].id='UNKNOWN',r=>r.rows[0].variant='B',
    r=>r.source=scrollSources.B,r=>r.rows[0].engineStatus='skipped',r=>r.rows[0].engineStatus='timedOut',
    r=>r.rows[0].engineStatus='interrupted',r=>r.rows[0].cleanup=false,r=>r.rows[0].metrics.initialCount=5,
    r=>delete r.rows.find(row=>row.id==='SP02').metrics.deltaMain,r=>r.rows[0].metrics.raw='QA_RAW',
    r=>r.rows.find(row=>row.id==='SP02').metrics.wheelTarget='OTHER',r=>r.reporterError=true
  ];
  for(const mutate of negative){const copy=structuredClone(base);mutate(copy);assert.throws(()=>scrollGate(copy,0,'A'));}
  assert.throws(()=>scrollGate(base,1,'A'));
  console.log('SP_VALIDATOR_UNIT='+JSON.stringify({positive:2,negative:negative.length+1}));
}
const repairReasons=new Set(['NONE','PROOF_MISSING','PROOF_LIMIT','PROOF_PARSE','PROOF_VERSION','PROOF_KEY',
  'PROOF_METRIC','CLEANUP','RESULT_MISSING','DUPLICATE_RESULT']);
const repairStatuses=new Set(['passed','failed','skipped','timedOut','interrupted','NOT_REPORTED','UNKNOWN']);
function repairEvidence(row){
  const m=row.metrics;
  const reason=row.reason;
  if(row.engineStatus==='NOT_REPORTED')return ['UNKNOWN','RESULT_MISSING'];
  if(['timedOut','skipped','interrupted','UNKNOWN'].includes(row.engineStatus))
    return ['INCOMPLETE',row.engineStatus==='timedOut'?'TIMEOUT':'ENGINE_INCOMPLETE'];
  if(reason!=='NONE')return ['INVALID',repairReasons.has(reason)?reason:'PROOF_METRIC'];
  if(!row.browserVersion||!row.cleanup)return ['INVALID',!row.browserVersion?'PROOF_VERSION':'CLEANUP'];
  if(!m||!(m.libraryTotal>=31)||m.initialCount!==6||m.initialUnique!==true)return ['INVALID','PROOF_METRIC'];
  if(row.id==='SP02'||row.id==='SP05'){
    if(!(m.preconditionRange>0)||m.sentinelBeyondViewport!==true)return ['BLOCKED','PRECONDITION'];
    const webkit=row.project==='webkit-mobile';
    const trusted=webkit?m.inputMode==='PAGE_DOWN'&&m.trustedPageDown===1&&m.keyFocus===true:
      m.inputMode==='WHEEL'&&m.trustedWheel===1&&m.wheelTarget==='MAIN'&&m.wheelDelta>0;
    const movement=[m.before_windowY,m.after_windowY,m.before_mainY,m.after_mainY,m.deltaWindow,m.deltaMain];
    if(!trusted||!movement.every(Number.isFinite)||!(m.trustedScroll>0)||m.clicks!==0||
      Math.abs(m.deltaWindow-(m.after_windowY-m.before_windowY))>0.02||Math.abs(m.deltaMain-(m.after_mainY-m.before_mainY))>0.02||
      !(m.deltaWindow>0||m.deltaMain>0))return ['BLOCKED','INPUT_UNAVAILABLE'];
    if(row.id==='SP02'){
      const limit=Math.min(m.after_height,m.after_navTop??Infinity,m.after_mainBottom)+80;
      if(!(m.after_sentinelTop<=limit||m.sentinelAtScroll<=limit)||!Number.isInteger(m.afterCount)||m.afterUnique!==true)
        return ['BLOCKED','SENTINEL_UNVERIFIED'];
      if(row.engineStatus==='passed'&&m.afterCount!==12)return ['INVALID','PROOF_METRIC'];
    }else{
      if(m.exhausted)return ['BLOCKED','EXHAUSTED'];
      const mobile=!row.project.endsWith('-desktop');
      if(m.manualCount!==12||m.manualUnique!==true||m.manualTrustedClicks!==1||(mobile&&m.manualTouch!==1)||
        !(m.geometryCount>=12)||m.geometryUnique!==true||m.after_hit!=='ACTION'||m.after_topLevel!==true||
        !(m.after_documentOverflow<=1&&m.after_mainOverflow<=1)||
        (mobile&&(!m.after_navHit||!(m.after_sentinelBottom<=m.after_navTop+1))))return ['INCOMPLETE','GEOMETRY'];
    }
  }else if(row.engineStatus==='passed'){
    try{checkScrollProof(row);}catch{return ['INVALID','PROOF_METRIC'];}
  }else return ['INCOMPLETE','CASE_ASSERTION'];
  return ['COMPLETE','NONE'];
}
function repairMatrix(report,exit,variant,emit=()=>{}){
  const keys=scrollKeys(variant), seen=new Map();
  let duplicates=0,unknown=0;
  for(const candidate of Array.isArray(report?.rows)?report.rows:[]){
    const key=candidate?.project+':'+candidate?.id;
    if(candidate?.variant!==variant||!keys.has(key)){unknown++;continue;}
    if(seen.has(key)){duplicates++;seen.get(key).reason='DUPLICATE_RESULT';continue;}
    seen.set(key,{variant,project:candidate.project,id:candidate.id,
      engineStatus:repairStatuses.has(candidate.engineStatus)?candidate.engineStatus:'UNKNOWN',
      reason:repairReasons.has(candidate.reason)?candidate.reason:'PROOF_METRIC',
      browserVersion:candidate.version===diagnosticVersions[candidate.project.split('-')[0]]?candidate.version:null,
      cleanup:candidate.cleanup===true,checkpoint:scrollCheckpoints.has(candidate.checkpoint)?candidate.checkpoint:'UNKNOWN',
      error:['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR'].includes(candidate.error)?candidate.error:'UNKNOWN',
      metrics:safeScrollMetrics(candidate.metrics,true)});
  }
  let complete=0,passed=0,failed=0,executed=0;
  for(const key of keys){
    const [project,id]=key.split(':');
    const row=seen.get(key)??{variant,project,id,engineStatus:'NOT_REPORTED',reason:'RESULT_MISSING'};
    const [evidenceStatus,reason]=repairEvidence(row);
    if(evidenceStatus==='COMPLETE')complete++;
    if(row.engineStatus==='passed')passed++;
    if(row.engineStatus==='failed')failed++;
    if(['passed','failed','timedOut','interrupted'].includes(row.engineStatus))executed++;
    emit({variant,project,id,engineStatus:row.engineStatus,evidenceStatus,reason,metrics:row.metrics??{}});
  }
  const reportErrors=['unknown','duplicate','retry','runner'].map(k=>{
    const value=report?.errors?.[k];
    return Number.isSafeInteger(value)&&value>=0?value:null;
  });
  const matrix=report?.schemaVersion===2&&report?.suite==='SCROLLPORT_REPAIR'&&report?.variant===variant&&
    report?.source===scrollSources[variant]&&keys.size===24&&passed+failed===24&&duplicates===0&&unknown===0&&
    reportErrors.every(value=>value===0)&&exit===(failed?1:0)&&report.runnerStatus===(failed?'failed':'passed');
  return {variant,executed,passed,failed,complete,duplicates,unknown,reportErrors,matrix,evidence:matrix&&complete===24};
}
function repairUnit(){
  const mkProof=(over={})=>({format:2,version:diagnosticVersions.chromium,variant:'A',project:'chromium-mobile',id:'SP01',
    cleanup:true,checkpoint:'COMPLETE',error:'NONE',observations:{libraryTotal:31,initialCount:6,initialUnique:true},...over});
  const read=(raw)=>readScrollRepairProof({}, {annotations:raw===null?[]:[{type:'scrollport-repair-proof',description:raw}]},
    'A','chromium-mobile','SP01');
  assert.equal(read(JSON.stringify(mkProof())).reason,'NONE');
  assert.equal(read(null).reason,'PROOF_MISSING');
  assert.equal(read('[').reason,'PROOF_PARSE');
  assert.equal(read('X'.repeat(4097)).reason,'PROOF_LIMIT');
  assert.equal(read(JSON.stringify(mkProof({format:1}))).reason,'PROOF_VERSION');
  assert.equal(read(JSON.stringify(mkProof({id:'SP03'}))).reason,'PROOF_KEY');
  assert.equal(read(JSON.stringify(mkProof({cleanup:false}))).reason,'CLEANUP');
  const metrics={libraryTotal:31,initialCount:6,initialUnique:true,beforeCount:6,afterCount:12,afterUnique:true,
    trustedClicks:1,touch:1,resetCount:6,resetUnique:true,emptyCount:0,emptyUnique:true,clearedCount:6,clearedUnique:true,
    returnCount:6,returnUnique:true,returnWindowBefore:0,returnWindowAfter:0,returnMainBefore:0,returnMainAfter:0,
    preconditionRange:300,sentinelBeyondViewport:true,trustedWheel:1,wheelTarget:'MAIN',wheelDelta:100,trustedPageDown:1,
    keyFocus:true,before_windowY:0,after_windowY:100,before_mainY:0,after_mainY:0,deltaWindow:100,deltaMain:0,
    trustedScroll:1,clicks:0,after_height:800,after_mainBottom:800,after_sentinelTop:740,manualCount:12,
    manualUnique:true,manualTrustedClicks:1,manualTouch:1,geometryCount:12,geometryUnique:true,after_hit:'ACTION',
    after_topLevel:true,after_documentOverflow:0,after_mainOverflow:0,after_navHit:true,after_navTop:780,after_sentinelBottom:760};
  const base={schemaVersion:2,suite:'SCROLLPORT_REPAIR',variant:'A',source:scrollSources.A,runnerStatus:'passed',
    errors:{unknown:0,duplicate:0,retry:0,runner:0},rows:[...scrollKeys('A')].map(key=>{
      const [project,id]=key.split(':');
      const mode=['SP02','SP05'].includes(id)?project==='webkit-mobile'?'PAGE_DOWN':'WHEEL':
        project.endsWith('-desktop')?'CLICK':'TAP';
      return {variant:'A',project,id,engineStatus:'passed',checkpoint:'COMPLETE',error:'NONE',cleanup:true,
        version:diagnosticVersions[project.split('-')[0]],reason:'NONE',metrics:{...metrics,inputMode:mode}};
    })};
  assert.equal(repairMatrix(base,0,'A').evidence,true);
  const knownFailure=structuredClone(base);
  const failed=knownFailure.rows.find(row=>row.id==='SP02');
  failed.engineStatus='failed';
  failed.metrics.afterCount=6;
  knownFailure.runnerStatus='failed';
  assert.equal(repairMatrix(knownFailure,1,'A').evidence,true);
  const corrupt=[
    r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),r=>r.rows[0].id='QA_RAW',r=>r.source='QA_RAW',
    r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].engineStatus='skipped',r=>r.rows[0].engineStatus='interrupted',
    r=>r.rows[0].cleanup=false,r=>r.rows[0].metrics.initialCount='QA_RAW',
    r=>r.rows.find(x=>x.id==='SP02').metrics.deltaWindow=0,
    r=>r.rows.find(x=>x.id==='SP02').metrics.preconditionRange=0,
    r=>r.rows.find(x=>x.id==='SP05').metrics.exhausted=true
  ];
  for(const mutate of corrupt){
    const r=structuredClone(base),out=[];
    mutate(r);
    assert.equal(repairMatrix(r,0,'A',row=>out.push(row)).evidence,false);
    assert.equal(out.length,24);
    assert.equal(JSON.stringify(out).includes('QA_RAW'),false);
  }
  assert.equal(repairMatrix(base,1,'A').evidence,false);
  console.log('SP_REPAIR_VALIDATOR=PASS');
}
const tdPhaseAllow=new Set(['PREVIEW','INITIAL_OPEN','LIBRARY','BUILTIN','NAVIGATE','QUERY','INITIAL_ROWS','PRE_ACTION',
  'ACTIVATE','MANUAL_ASSERT','FOCUS','INPUT','AUTO_ASSERT','GEOMETRY','CONTEXT_CLOSE','PREVIEW_CLOSE']);
const tdStatusAllow=new Set(['passed','failed','timedOut','skipped','interrupted','NOT_REPORTED']);
const tdFunctional={
  TD01:['PREVIEW','INITIAL_OPEN','LIBRARY','BUILTIN','NAVIGATE','QUERY','INITIAL_ROWS','PRE_ACTION','ACTIVATE','MANUAL_ASSERT'],
  TD02:['PREVIEW','INITIAL_OPEN','LIBRARY','BUILTIN','NAVIGATE','INITIAL_ROWS','FOCUS','INPUT','AUTO_ASSERT'],
  TD03:['PREVIEW','INITIAL_OPEN','LIBRARY','BUILTIN','NAVIGATE','INITIAL_ROWS','INPUT','AUTO_ASSERT'],
  TD04:['PREVIEW','INITIAL_OPEN','LIBRARY','BUILTIN','NAVIGATE','INITIAL_ROWS','PRE_ACTION','ACTIVATE','MANUAL_ASSERT','INPUT','GEOMETRY']
};
function tdEvidence(row){
  const {id,project,phases,metrics:m,engineStatus:status}=row;
  const expected=tdFunctional[id], clean=['CONTEXT_CLOSE','PREVIEW_CLOSE'];
  const begun=phases.started.filter(x=>!clean.includes(x));
  const finished=phases.completed.filter(x=>!clean.includes(x));
  const first=begun.find(x=>!finished.includes(x))??'UNKNOWN';
  const last=finished.at(-1)??'UNKNOWN';
  const result=(reason,classification='UNKNOWN')=>({reason,classification,
    firstIncompletePhase:first,lastCompletedFunctionalPhase:last});
  if(status==='NOT_REPORTED')return result('RESULT_MISSING');
  if(status==='timedOut')return result('TIMEOUT');
  const prefix=(actual,pattern)=>actual.every((x,i)=>x===pattern[i]);
  if(!phases.valid||!prefix(begun,expected)||!prefix(finished,begun)||begun.length-finished.length>1)
    return result('PHASE_INVALID','QA');
  if(!['passed','failed'].includes(status))return result('ENGINE_INCOMPLETE');
  if(row.proofReason!=='NONE')return result(row.proofReason,'QA');
  if(!row.browserVersion||row.elapsed===null||row.cleanup!==true||
    !clean.every(x=>phases.started.includes(x)&&phases.completed.includes(x)))return result('METADATA_INCOMPLETE','QA');
  if(first!=='UNKNOWN'&&expected.indexOf(first)<expected.indexOf(id==='TD01'||id==='TD04'?'ACTIVATE':'INPUT'))
    return result('EARLY_PHASE');
  if(status==='passed'&&(finished.length!==expected.length||!row.guard))return result('PHASE_OR_GUARD','QA');
  const viewport={
    'chromium-mobile':[390,844,3],'webkit-mobile':[390,844,3],
    'chromium-tablet':[768,1024,2],'chromium-desktop':[1440,900,1]
  }[project];
  const geometry=g=>g&&[g.count,g.y,g.main,g.top,g.bottom,g.range].every(Number.isFinite)&&
    [g.width,g.height,g.dpr].every((x,i)=>x===viewport[i])&&typeof g.hit==='boolean';
  const trace=(events,kind)=>events?.trace?.some(x=>x[0]===kind);
  if(id==='TD01'||id==='TD04'){
    const pre=m.before, act=m.activation;
    if(!geometry(pre?.geometry)||!geometry(act?.geometry)||pre.geometry.count!==6||pre.events.clicks!==0||
      !begun.includes('ACTIVATE'))return result('ACTIVATION_UNOBSERVED');
    const manual=act.events.clicks===1&&act.events.clickRows===6&&trace(act.events,'CLICK')&&
      (id==='TD04'||(act.events.taps>0&&trace(act.events,'TOUCH')));
    if(!manual||!finished.includes('MANUAL_ASSERT')){
      const autoload=act.events.trace.findIndex(x=>x[0]==='ROWS'&&x[1]>6);
      const touch=act.events.trace.findIndex(x=>x[0]==='TOUCH'||x[0]==='CLICK');
      if(id==='TD01'&&status==='failed'&&['ACTIVATE','MANUAL_ASSERT'].includes(first)&&autoload>=0&&
        (touch<0||autoload<touch)&&act.events.trace.slice(0,autoload).some(x=>x[0]==='SCROLL')&&
        (act.geometry.y>pre.geometry.y||act.geometry.main>pre.geometry.main))return result('NONE','QA');
      return result('ACTIVATION_UNRESOLVED');
    }
    if(id==='TD01')return status==='passed'&&act.geometry.count===12?result('NONE','QA'):result('ACTIVATION_UNRESOLVED');
  }
  const b=m.beforeScroll,a=m.afterInput,f=m.final;
  if(!geometry(b?.geometry)||!geometry(a?.geometry)||!(b.geometry.range>0)||
    !begun.includes('INPUT')||!finished.includes('INPUT'))return result('INPUT_UNAVAILABLE');
  const key=id==='TD02';
  const clicks=id==='TD04'?1:0;
  if(b.events.clicks!==clicks||a.events.clicks!==clicks||
    (key?!(a.events.keys===1&&a.events.focus&&trace(a.events,'END')):!(a.events.wheels===1&&trace(a.events,'WHEEL')))||
    !trace(a.events,'SCROLL')||!(a.events.scrolls>b.events.scrolls)||
    !(a.geometry.y>b.geometry.y||a.geometry.main>b.geometry.main))return result('INPUT_UNAVAILABLE');
  if(id==='TD04'){
    const g=f?.geometry;
    if(status!=='passed'||!geometry(g)||b.geometry.count!==12||g.count<12||f.events.clicks!==1||!m.stableHit||
      !g.topLevel||g.nav!==false||!(g.overflow>=0&&g.overflow<=1&&g.mainOverflow>=0&&g.mainOverflow<=1))
      return result('GEOMETRY_UNRESOLVED');
    return result('NONE','QA');
  }
  if(b.geometry.count!==6||!Number.isFinite(a.events.scrollTop)||a.events.scrollTop>a.geometry.height+80||
    !geometry(f?.geometry)||f.events.clicks!==0)return result('SENTINEL_UNVERIFIED');
  if(status==='failed'&&first==='AUTO_ASSERT'&&f.geometry.count===6)return result('NONE','APP');
  if(status==='passed'&&f.geometry.count===12)return result('NONE','QA');
  return result('AUTO_UNRESOLVED');
}
function tdReport(report,exit,variant,emit=()=>{}){
  const keys=tdKeys(variant), byKey=new Map();
  let rejected=0;
  for(const candidate of Array.isArray(report?.rows)?report.rows:[]){
    const key=candidate?.project+':'+candidate?.id;
    if(!keys.includes(key)||byKey.has(key)){rejected++;continue;}
    byKey.set(key,candidate);
  }
  let complete=0,passed=0,failed=0,reported=0;
  for(const key of keys){
    const [project,id]=key.split(':');
    const r=byKey.get(key);
    const status=tdStatusAllow.has(r?.engineStatus)?r.engineStatus:'NOT_REPORTED';
    if(status!=='NOT_REPORTED')reported++;
    if(status==='passed')passed++;
    if(status==='failed')failed++;
    const phases={};
    for(const k of ['started','completed'])phases[k]=Array.isArray(r?.phases?.[k])?
      r.phases[k].slice(0,24).filter(p=>tdPhaseAllow.has(p)):[];
    const elapsed=Number.isFinite(r?.elapsed)&&r.elapsed>=0&&r.elapsed<=3600000?r.elapsed:null;
    const browserVersion=r?.browserVersion===diagnosticVersions[project.split('-')[0]]?r.browserVersion:null;
    const cleanup=typeof r?.cleanup==='boolean'?r.cleanup:null;
    const metrics=tdMetrics(r?.metrics);
    const allowedReasons=['PROOF_MISSING','PROOF_LIMIT','PROOF_PARSE','PROOF_VERSION','CLEANUP_UNKNOWN'];
    phases.valid=['started','completed'].every(k=>Array.isArray(r?.phases?.[k])&&
      phases[k].length===r.phases[k].length&&new Set(phases[k]).size===phases[k].length);
    const proofReason=r?.reason==='NONE'?'NONE':allowedReasons.includes(r?.reason)?r.reason:'PROOF_MISSING';
    const evidence=tdEvidence({id,project,phases,metrics,engineStatus:status,browserVersion,elapsed,cleanup,
      proofReason,guard:r?.guard===true});
    if(evidence.reason==='NONE')complete++;
    const errorClass=['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR'].includes(r?.errorClass)?r.errorClass:'UNKNOWN';
    emit({variant,project,id,engineStatus:status,elapsed,browserVersion,cleanup,errorClass,
      phases,evidenceStatus:evidence.reason==='NONE'?'COMPLETE':status==='NOT_REPORTED'?'UNKNOWN':'PARTIAL',
      ...evidence,metrics});

  }
  const matrix=report?.variant===variant&&report.source===scrollSources[variant]&&report.rejected===0&&rejected===0&&
    passed+failed===keys.length&&exit===(failed?1:0)&&report.status===(failed?'failed':'passed');
  return {variant,reported,passed,failed,complete,matrix,evidence:matrix&&complete===keys.length};
}
function tdUnit(){
  assert.equal(tdKeys('A').length+tdKeys('B').length,10);
  const proof={version:diagnosticVersions.chromium,cleanup:true,metrics:{raw:'NOT_SAFE'}};
  const parse=description=>tdProof({}, {annotations:[{type:'td-proof',description}]},'chromium-mobile');
  assert.equal(parse('[').reason,'PROOF_PARSE');
  assert.equal(parse('x'.repeat(14001)).reason,'PROOF_LIMIT');
  assert.equal(parse(JSON.stringify({version:'1'})).reason,'PROOF_VERSION');
  assert.equal(parse(JSON.stringify({version:proof.version})).reason,'CLEANUP_UNKNOWN');
  assert.deepEqual(parse(JSON.stringify(proof)).metrics,{});
  for(const variant of ['A','B']){
    const report={variant,source:scrollSources[variant],status:'passed',rejected:0,rows:tdKeys(variant).map(key=>{
      const [project,id]=key.split(':');
      const [width,height,dpr]={'chromium-mobile':[390,844,3],'webkit-mobile':[390,844,3],
        'chromium-tablet':[768,1024,2],'chromium-desktop':[1440,900,1]}[project];
      const phases=[...tdFunctional[id],'CONTEXT_CLOSE','PREVIEW_CLOSE'];
      const snap=(count,y,events)=>({geometry:{count,y,main:0,top:700,bottom:740,range:300,hit:true,
        width,height,dpr,topLevel:true,nav:false,overflow:0,mainOverflow:0},events});
      const trace=kind=>[kind,6,0,0,700,true];
      const clicks=id==='TD04'?1:0;
      return {project,id,engineStatus:'passed',reason:'NONE',elapsed:45,browserVersion:diagnosticVersions[project.split('-')[0]],
        phases:{started:phases,completed:[...phases]},cleanup:true,guard:true,metrics:{
          before:snap(6,0,{clicks:0}),activation:snap(12,0,{clicks:1,clickRows:6,taps:1,trace:[trace('TOUCH'),trace('CLICK')]}),
          beforeScroll:snap(id==='TD04'?12:6,0,{scrolls:0,clicks}),
          afterInput:snap(12,50,{scrolls:1,wheels:1,keys:1,focus:true,scrollTop:700,clicks,trace:[trace(id==='TD02'?'END':'WHEEL'),trace('SCROLL')]}),
          final:snap(12,50,{clicks}),stableHit:true}};

    })};
    assert.equal(tdReport(report,0,variant).evidence,true);
    const failed=structuredClone(report), row=failed.rows.find(r=>r.id==='TD03');
    row.engineStatus='failed';row.metrics.final.geometry.count=6;failed.status='failed';
    row.phases.completed=row.phases.completed.filter(x=>x!=='AUTO_ASSERT');
    assert.equal(tdReport(failed,1,variant).evidence,true);
    for(const mutate of [r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),r=>r.rows[0].id='UNKNOWN',r=>r.source='wrong',
      r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].cleanup=null,r=>r.rows[0].elapsed=-1,
      r=>r.rows[0].browserVersion='wrong',r=>r.rows.find(x=>x.id==='TD03').metrics.afterInput.geometry.y=0]){
      const copy=structuredClone(report),output=[];mutate(copy);
      assert.equal(tdReport(copy,0,variant,x=>output.push(x)).evidence,false);
      assert.equal(output.length,tdKeys(variant).length);
    }
    const early=structuredClone(report),earlyRows=[];
    early.status='failed';
    for(const row of early.rows){
      row.engineStatus='failed';
      row.phases={started:['PREVIEW','INITIAL_OPEN','LIBRARY','CONTEXT_CLOSE','PREVIEW_CLOSE'],
        completed:['PREVIEW','INITIAL_OPEN','CONTEXT_CLOSE','PREVIEW_CLOSE']};
      row.metrics={};row.guard=false;
    }
    assert.equal(tdReport(early,1,variant,x=>earlyRows.push(x)).complete,0);
    assert.ok(earlyRows.every(x=>x.reason==='EARLY_PHASE'&&x.firstIncompletePhase==='LIBRARY'&&x.lastCompletedFunctionalPhase==='INITIAL_OPEN'));
    for(const mutate of [r=>r.rows.find(x=>x.id==='TD01').metrics.activation={},
      r=>r.rows.find(x=>x.id==='TD01').metrics.activation.events.trace=[],
      r=>r.rows.find(x=>x.id==='TD03').metrics.afterInput.geometry.width=1,
      r=>r.rows.find(x=>x.id==='TD04').metrics.stableHit=false,
      r=>r.rows.find(x=>x.id==='TD04').metrics.final.events.clicks=2,
      r=>r.rows[0].phases.started.push('PREVIEW'),r=>r.rows[0].guard=false,
      r=>r.rows[0].engineStatus='skipped',r=>r.rows[0].engineStatus='interrupted']){
      const copy=structuredClone(report);mutate(copy);assert.equal(tdReport(copy,0,variant).evidence,false);
    }
    assert.equal(tdReport(report,1,variant).evidence,false);
  }
  console.log('TD_VALIDATOR=PASS');
}
const pfFunctional={
  PF01:['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL_ROWS','auto'],
  PF02:['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL_ROWS','MANUAL'],
  PF03:['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL_ROWS','auto','FILTER','filtered','RETURN','returned'],
  PF04:['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL_ROWS','QUERY','ACTIVATE','MANUAL']
};
const pfCleanup=['CONTEXT_CLOSE','PREVIEW_CLOSE'];
function pfGate(report,exit,ref,emit=()=>{},mode='PF'){
  const single=mode==='PF03_ONLY';
  const keys=pfKeys(mode), byKey=new Map();
  let bad=0;
  for(const item of Array.isArray(report?.rows)?report.rows:[]){
    const key=item?.project+':'+item?.id;
    if(!keys.includes(key)||byKey.has(key)){bad++;continue;}
    byKey.set(key,item);
  }
  let passed=0,failed=0,mandatory=0,diagnostic=false;
  for(const key of keys){
    const [project,id]=key.split(':');
    const item=byKey.get(key);
    const status=tdStatusAllow.has(item?.engineStatus)?item.engineStatus:'NOT_REPORTED';
    if(status==='passed')passed++;
    if(status==='failed')failed++;
    const expected=single?[...pfFunctional[id],'OBSERVER_DISPOSE','NETWORK_GUARD']:pfFunctional[id], allowed=[...expected,...pfCleanup];
    const rawPhases=item?.phases;
    const phases={};
    for(const k of ['started','completed'])phases[k]=Array.isArray(rawPhases?.[k])?
      rawPhases[k].slice(0,24).filter(p=>allowed.includes(p)):[];
    const functional=k=>phases[k].filter(p=>expected.includes(p));
    const started=functional('started'), completed=functional('completed');
    const first=started.find(p=>!completed.includes(p))??'UNKNOWN';
    const browserVersion=item?.browserVersion===diagnosticVersions[project.split('-')[0]]?item.browserVersion:null;
    const ms=Number.isFinite(item?.elapsed)&&item.elapsed>=0&&item.elapsed<=3600000?item.elapsed:null;
    const error=['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR'].includes(item?.errorClass)?item.errorClass:'UNKNOWN';
    const phaseValid=['started','completed'].every(k=>phases[k].length===rawPhases?.[k]?.length&&
      phases[k].length===new Set(phases[k]).size&&pfCleanup.every(p=>phases[k].includes(p)))&&
      started.every((p,i)=>p===expected[i])&&completed.every((p,i)=>p===started[i])&&started.length-completed.length<=1;
    const m=pfMetrics(item?.metrics), isDesktop=project==='chromium-desktop';
    const viewport=isDesktop?[1440,900,1]:project==='chromium-tablet'?[768,1024,2]:[390,844,3];
    const geo=g=>g&&[g.width,g.height,g.dpr].every((v,i)=>v===viewport[i])&&g.topLevel===true&&
      [g.count,g.y,g.main,g.top,g.bottom,g.range].every(Number.isFinite)&&g.overflow>=0&&g.overflow<=1&&g.mainOverflow>=0&&g.mainOverflow<=1;
    const rows=(r,n,hidden=false)=>r?.count===n&&r.exact===true&&r.unique===true&&r.counter===true&&r.hidden===hidden;
    const event=(sample,name)=>sample?.events?.trace?.some(x=>x[0]===name);
    const auto=(label,n)=>{
      const b=m[label+'Before'],a=m[label+'After'];
      return geo(b?.geometry)&&geo(a?.geometry)&&b.geometry.count===6&&b.geometry.range>0&&
        (!(!isDesktop&&label==='auto')||b.geometry.bottom>b.geometry.height)&&
        a.events.wheels===1&&event(a,'WHEEL')&&event(a,'SCROLL')&&a.events.scrolls>0&&a.events.clicks===0&&
        (isDesktop?a.geometry.y>b.geometry.y&&a.geometry.main===b.geometry.main:a.geometry.main!==b.geometry.main&&a.geometry.y===b.geometry.y)&&
        Number.isFinite(a.events.scrollTop)&&a.events.scrollTop<=a.geometry.height+80&&rows(m[label+'Rows'],n,n===8);
    };
    const manual=()=>{
      const b=m.before,a=m.activation;
      return geo(b?.geometry)&&geo(a?.geometry)&&b.geometry.count===6&&b.events.clicks===0&&
        a.events.clicks===1&&a.events.clickRows===6&&event(a,'CLICK')&&rows(m.manualRows,12)&&
        (id==='PF04'?a.events.taps===1&&event(a,'TOUCH'):
          b.geometry.hit===true&&a.events.scrolls===0&&a.geometry.y===b.geometry.y&&a.geometry.main===b.geometry.main&&m.focus===true);
    };
    let reason='UNRESOLVED',classification='UNKNOWN',complete=false;
    if(status==='NOT_REPORTED')reason='RESULT_MISSING';
    else if(!['passed','failed'].includes(status))reason='ENGINE_INCOMPLETE';
    else if(!browserVersion||ms===null||item?.cleanup!==true||item?.proofStatus!=='OK')reason='METADATA_INCOMPLETE';
    else if(!phaseValid)reason='PHASE_INVALID';
    else if(first!=='UNKNOWN'&&expected.indexOf(first)<5)reason='EARLY_PHASE';
    else if(status==='passed'&&(!item.guard||completed.length!==expected.length||error!=='NONE'))reason='PHASE_OR_GUARD';
    else if(status==='passed'){
      complete=id==='PF01'?auto('auto',12):id==='PF03'?auto('auto',12)&&auto('filtered',8)&&auto('returned',12):manual();
      reason=complete?'NONE':'PROOF_INCOMPLETE';
      if(complete&&id!=='PF04')mandatory++;
    }else if(id==='PF04'&&first==='ACTIVATE'&&error==='TIMEOUT'){
      const b=m.before,a=m.activation, trace=a?.events?.trace??[];
      const sequence=trace.filter(x=>x[0]==='ROWS').map(x=>x[1]);
      complete=geo(b?.geometry)&&geo(a?.geometry)&&b.geometry.count===6&&b.events.clicks===0&&
        a.events.clicks===0&&a.events.taps===0&&a.geometry.hidden===true&&a.geometry.main>b.geometry.main&&
        trace[0]?.[0]==='SCROLL'&&trace.every(x=>['SCROLL','ROWS'].includes(x[0]))&&
        JSON.stringify(sequence)===JSON.stringify([12,18,24,30,31])&&rows(m.manualRows,31,true);
      reason=complete?'AUTO_SCROLL_CONFLICT':'ACTIVATION_UNRESOLVED';
      if(complete)classification='QA';
    }
    const network=pf03Network(item?.network), lifecycle=pf03Life(item?.lifecycle), beforeLeaveLifecycle=pf03Life(item?.beforeLeaveLifecycle);
    if(single){
      const validLife=(value,n)=>value.installed===n&&value.disposed===n&&value.maxActive===1&&
        ['active','stale','missing','errors'].every(k=>value[k]===0);
      const lifecycleProof=validLife(lifecycle,3)&&validLife(beforeLeaveLifecycle,2);
      const guardProof=network.firstFailedGuard==='NONE'&&['server','client','page','http'].every(k=>network[k]===0);
      if(complete&&!lifecycleProof){complete=false;reason='LIFECYCLE';}
      if(complete&&!guardProof){complete=false;reason='NETWORK_GUARD';}
      if(first==='NETWORK_GUARD'&&reason==='UNRESOLVED'){
        reason=network.firstFailedGuard;
        if(lifecycle.errors>0||lifecycle.missing>0)classification='QA';
      }
      mandatory=complete&&status==='passed'?1:0;
    }
    if(id==='PF04')diagnostic=complete;
    emit({project,id,engineStatus:status,elapsed:ms,browserVersion,cleanup:typeof item?.cleanup==='boolean'?item.cleanup:null,
      phases,firstIncompletePhase:first,errorClass:error,reason,classification,evidenceStatus:complete?'COMPLETE':'PARTIAL',metrics:m,...(single?{
        lastCompletedFunctionalPhase:completed.filter(p=>p!=='OBSERVER_DISPOSE').at(-1)??'UNKNOWN',
        network,lifecycle,beforeLeaveLifecycle
      }:{})});
  }
  const matrix=keys.length===(single?1:6)&&(!single||report?.build===pf03Build)&&report?.source===ref&&/^[0-9a-f]{40}$/.test(ref)&&report?.rejected===0&&bad===0&&
    passed+failed===keys.length&&exit===(failed?1:0)&&report.runnerStatus===(failed?'failed':'passed');
  return {matrix,mandatory,diagnostic,passed,failed,ready:matrix&&(single?mandatory===1:mandatory===5&&diagnostic)};
}
const pf03Build='1fbec0cb335e50860e7794d5a6fd07c3c356d818e34db84fb85c4f139715a2e6';
function pfUnit(single=false){
  const ref='c'.repeat(40);
  assert.deepEqual(pfKeys('PF').sort(),['chromium-desktop:PF01','chromium-desktop:PF02','chromium-mobile:PF01',
    'chromium-mobile:PF03','chromium-mobile:PF04','chromium-tablet:PF01'].sort());
  assert.deepEqual(pfKeys('F04').sort(),[...mobileFixKeys()].sort());
  const proofRows=(count,hidden=false)=>({count,hidden,exact:true,unique:true,counter:true});
  const report={source:ref,rejected:0,runnerStatus:'passed',rows:pfKeys('PF').map(key=>{
    const [project,id]=key.split(':');
    const [width,height,dpr]=project.includes('desktop')?[1440,900,1]:project.includes('tablet')?[768,1024,2]:[390,844,3];
    const snap=(count,y,main,events,hidden=false)=>({geometry:{count,y,main,width,height,dpr,topLevel:true,
      overflow:0,mainOverflow:0,top:height+10,bottom:height+40,range:400,hit:true,hidden},events});
    const event=(name,count)=>[name,count,0,50,700,true];
    const before=snap(6,0,0,{clicks:0});
    const after=snap(12,project.includes('desktop')?55:0,project.includes('desktop')?0:50,
      {clicks:0,wheels:1,scrolls:1,scrollTop:700,trace:[event('WHEEL',6),event('SCROLL',6)]});
    const phases=[...pfFunctional[id],...pfCleanup];
    return {project,id,elapsed:50,browserVersion:diagnosticVersions.chromium,cleanup:true,proofStatus:'OK',
      engineStatus:'passed',guard:true,errorClass:'NONE',phases:{started:phases,completed:[...phases]},metrics:{
        before,activation:snap(12,0,0,{clicks:1,clickRows:6,scrolls:0,taps:1,trace:[event('CLICK',6),event('TOUCH',6)]}),
        manualRows:proofRows(12),focus:true,autoBefore:before,autoAfter:after,autoRows:proofRows(12),
        filteredBefore:before,filteredAfter:after,filteredRows:proofRows(8,true),
        returnedBefore:before,returnedAfter:after,returnedRows:proofRows(12)}};
  })};
  if(single){
    const row=report.rows.find(r=>r.id==='PF03');
    const phases=[...pfFunctional.PF03,'OBSERVER_DISPOSE','NETWORK_GUARD',...pfCleanup];
    const life=n=>({installed:n,disposed:n,maxActive:1,active:0,stale:0,missing:0,errors:0});
    row.phases={started:phases,completed:[...phases]};
    row.network={firstFailedGuard:'NONE',server:0,client:0,page:0,http:0};
    row.lifecycle=life(3);row.beforeLeaveLifecycle=life(2);
    report.rows=[row];report.build=pf03Build;
    const gate=(input,exit,emit)=>pfGate(input,exit,ref,emit,'PF03_ONLY');
    assert.equal(gate(report,0).ready,true);
    for(const [key,reason] of [['server','SERVER_BLOCKED'],['client','CLIENT_BLOCKED'],['page','PAGE'],['http','HTTP']]){
      const failure=structuredClone(report),records=[],r=failure.rows[0];
      failure.runnerStatus='failed';r.engineStatus='failed';r.guard=false;r.errorClass='ASSERTION';
      r.network[key]=1;r.network.firstFailedGuard=reason;
      r.phases.completed=r.phases.completed.filter(p=>p!=='NETWORK_GUARD');
      assert.equal(gate(failure,1,x=>records.push(x)).ready,false);
      assert.equal(records[0].reason,reason);
      assert.equal(records[0].firstIncompletePhase,'NETWORK_GUARD');
    }
    for(const mutate of [r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),r=>r.rows[0].id='other',r=>r.source='wrong',
      r=>r.build='wrong',r=>r.rows[0].network.server=null,r=>r.rows[0].network.firstFailedGuard='secret',
      r=>r.rows[0].network.page=1,r=>r.rows[0].lifecycle.errors=1,r=>r.rows[0].lifecycle.stale=1,
      r=>r.rows[0].lifecycle.disposed=2,r=>r.rows[0].cleanup=false,r=>r.rows[0].browserVersion='wrong',
      r=>r.rows[0].phases.started.push('PREVIEW'),r=>r.rows[0].metrics.autoAfter.geometry={},
      r=>r.rows[0].metrics.autoAfter.events.trace=[],r=>r.rows[0].metrics.autoRows={}]) {
      const bad=structuredClone(report),out=[];mutate(bad);
      assert.equal(gate(bad,0,x=>out.push(x)).ready,false);
      assert.ok(!JSON.stringify(out).includes('secret'));
    }
    assert.equal(gate(report,1).ready,false);
    console.log('PF03_VALIDATOR=PASS');
    return;
  }
  assert.equal(pfGate(report,0,ref).ready,true);
  const conflict=structuredClone(report), diagnostic=conflict.rows.find(r=>r.id==='PF04');
  conflict.runnerStatus='failed';
  diagnostic.engineStatus='failed';diagnostic.errorClass='TIMEOUT';diagnostic.guard=false;
  diagnostic.phases.started=diagnostic.phases.started.filter(p=>p!=='MANUAL');
  diagnostic.phases.completed=diagnostic.phases.completed.filter(p=>!['MANUAL','ACTIVATE'].includes(p));
  Object.assign(diagnostic.metrics.activation.geometry,{count:31,main:100,hidden:true});
  diagnostic.metrics.activation.events={clicks:0,taps:0,trace:[['SCROLL',6,0,20,700,true],
    ...[12,18,24,30,31].map(n=>['ROWS',n,0,80,700,true])]};
  diagnostic.metrics.manualRows=proofRows(31,true);
  assert.equal(pfGate(conflict,1,ref).ready,true);
  assert.equal(pfGate(conflict,0,ref).matrix,false);
  diagnostic.metrics.manualRows.exact=false;
  assert.equal(pfGate(conflict,1,ref).ready,false);
  for(const mutate of [r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),r=>r.rows[0].id='UNKNOWN',r=>r.source='wrong',
    r=>r.rows[0].cleanup=false,r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].browserVersion='wrong',
    r=>r.rows[0].phases.started.push('PREVIEW'),r=>r.rows[0].metrics.autoAfter.events.trace=[],
    r=>r.rows[0].metrics.autoAfter.geometry.main=0,r=>r.rows[0].metrics.autoRows.count=6,
    r=>r.rows.find(x=>x.id==='PF02').metrics.before.geometry.hit=false,
    r=>r.rows.find(x=>x.id==='PF02').metrics.activation.events.clicks=0]){
    const copy=structuredClone(report);mutate(copy);assert.equal(pfGate(copy,0,ref).ready,false);
  }
  console.log('PF_VALIDATOR=PASS');
}
const srScenario={
  SP01:[],SP02:['AUTO'],SP03:['MANUAL'],SP04:['MANUAL','RESET'],SP05:['MANUAL','GEOMETRY'],
  SP06:['MANUAL','RETURN','MANUAL_RETURN'],SP07:['AUTO','RESIZE','BREAKPOINT_AUTO']
};
const srStages=id=>['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL',...srScenario[id],'DISPOSE','NETWORK_GUARD',
  'CONTEXT_CLOSE','PREVIEW_CLOSE'];
const srViewport={'chromium-mobile':[390,844,3],'webkit-mobile':[390,844,3],
  'chromium-tablet':[768,1024,2],'chromium-desktop':[1440,900,1]};
function srProof(project,id,m,{strict=true}={}){
  const [width,height,dpr]=srViewport[project],touch=project!=='chromium-desktop',wk=project==='webkit-mobile';
  const geometry=(g,w=width)=>g&&g.w===w&&g.h===height&&g.dpr===dpr&&g.mobile===(w<1000)&&g.top===true&&
    g.docOverflow===0&&g.mainOverflow===0&&g.navVisible===g.mobile&&(!g.mobile||g.navHit===true)&&
    [g.win,g.main,g.clipTop,g.clipBottom,g.st,g.sb,g.range,g.count].every(Number.isFinite);
  const clip=g=>g?.hit===true&&g.hidden===false&&g.st>=g.clipTop&&g.sb<=g.clipBottom+1;
  const rows=(r,n,hidden=false)=>r?.count===n&&r.hidden===hidden&&r.exact===true&&r.unique===true&&r.counter===true;
  const trust=s=>s?.events.every((e,i)=>Number.isInteger(e.seq)&&(!i||e.seq>s.events[i-1].seq));
  if(!geometry(m.initial?.geometry)||!rows(m.initialRows,6)||!trust(m.initial))return false;
  const auto=(label,n,w=width,strict=false)=>{
    const a=m[label+'After'],b=m[label+'Before'],g=b?.geometry,after=a?.geometry;
    if(!geometry(g,w)||!geometry(after,w)||!trust(a)||g.count!==n||g.range<=0||(strict&&g.sb<=g.clipBottom)||
      !geometry(a.atScroll,w)||a.atScroll.hidden!==false||a.atScroll.sb>a.atScroll.clipBottom+80||
      a.events.some(e=>e.kind==='CLICK'))return false;
    const target=g.mobile?'MAIN':'DOCUMENT';
    const moved=g.mobile?after.main>g.main&&after.win===g.win:after.win>g.win&&after.main===g.main;
    const inputs=a.events.filter(e=>wk?e.kind==='PAGE_DOWN'&&e.focus===true:e.kind==='WHEEL'&&['MAIN','MAIN_DESCENDANT'].includes(e.target));
    const scroll=a.events.find(e=>e.kind==='SCROLL'&&e.target===target&&e.seq>inputs[0]?.seq&&
      (g.mobile?e.main>g.main&&e.win===g.win:e.win>g.win&&e.main===g.main)&&
      ['count','win','main','st','sb'].every(k=>e[k]===a.atScroll[k]));
    const finalRows=a.events.find(e=>e.kind==='ROWS'&&e.seq>scroll?.seq&&e.count===after.count);
    const focus=!wk||[m[label+'PreFocus'],m[label+'PostFocus']].every(f=>geometry(f?.geometry,w)&&f.geometry.count===n)&&
      ['win','main','count'].every(k=>m[label+'PostFocus']?.geometry[k]===g[k]);
    return moved&&focus&&inputs.length>=1&&inputs.length<=(wk?4:1)&&!!scroll&&
      (after.count===g.count||!!finalRows);
  };
  const manual=label=>{
    const b=m[label+'Before'],a=m[label+'After'],g=b?.geometry,h=a?.geometry;
    if(!geometry(g)||!geometry(h)||!clip(g)||!trust(a)||!rows(m[label+'Initial'],6)||!rows(m[label+'Rows'],12)||
      g.win!==h.win||g.main!==h.main||m[label+'Focus']!==true)return false;
    const clicks=a.events.filter(e=>e.kind==='CLICK');
    if(clicks.length!==1||clicks[0].target!=='ACTION'||clicks[0].count!==6)return false;
    const click=clicks[0];
    if(g.count!==6||h.count!==12||a.events.some(e=>e.kind==='ROWS'&&e.seq<click.seq&&e.count!==6))return false;
    if(!touch)return true;
    const find=kind=>a.events.filter(e=>e.target==='ACTION'&&e.kind===kind&&(!kind.startsWith('POINTER')||e.touch===true));
    const [ts,te,pd,pu]=['TOUCH_START','TOUCH_END','POINTER_DOWN','POINTER_UP'].map(find);
    return [ts,te,pd,pu].every(group=>group.length===1)&&ts[0].seq<te[0].seq&&pd[0].seq<pu[0].seq&&
      Math.max(te[0].seq,pu[0].seq)<click.seq;
  };
  switch(id){
    case 'SP01':return true;
    case 'SP02':return auto('AUTO',6,width,strict)&&m.AUTOAfter.geometry.count===12&&rows(m.autoRows,12);
    case 'SP03':return manual('MANUAL');
    case 'SP04':return manual('MANUAL')&&rows(m.subsetRows,6)&&rows(m.emptyRows,0,true)&&rows(m.clearedRows,6);
    case 'SP05':{
      const a=m.GEOMETRYAfter;
      return manual('MANUAL')&&auto('GEOMETRY',12,width,true)&&clip(a.atScroll)&&clip(a.geometry)&&
        (!a.geometry.mobile||a.geometry.navHit===true&&a.geometry.sb<=a.geometry.navTop+1)&&
        rows(m.geometryRows,a.geometry.count)&&a.geometry.count>=12&&a.geometry.count<36;
    }
    case 'SP06':return manual('MANUAL')&&geometry(m.leaveBefore?.geometry)&&geometry(m.returnAfter?.geometry)&&
      rows(m.returnRows,6)&&manual('SECOND');
    case 'SP07':{
      const widths=touch?[999,1000]:[1000,999];
      return auto('AUTO',6)&&m.AUTOAfter.geometry.count===12&&rows(m.autoRows,12)&&widths.every((w,i)=>{
        const g=m['resize'+i]?.geometry;
        return geometry(g,w)&&g.count>=12&&rows(m['resizeRows'+i],g.count,g.count===36);
      })&&rows(m.resetRows,6)&&rows(m.stableResetRows,6)&&auto('AFTER_RESIZE',6,widths[1])&&m.AFTER_RESIZEAfter.geometry.count===12&&rows(m.breakpointRows,12);
    }
    default:return false;
  }
}
function srGate(report,exit,ref,emit=()=>{}){
  const keys=srKeys(),seen=new Map();
  let duplicates=0;
  for(const item of Array.isArray(report?.rows)?report.rows:[]){
    const key=item?.project+':'+item?.id;
    if(!keys.includes(key)||seen.has(key)){duplicates++;continue;}
    seen.set(key,item);
  }
  let passed=0,failed=0,complete=0,diagnostic=0;
  const counts={timedOut:0,skipped:0,interrupted:0,NOT_REPORTED:0};
  for(const key of keys){
    const [project,id]=key.split(':');
    const r=seen.get(key),status=tdStatusAllow.has(r?.engineStatus)?r.engineStatus:'NOT_REPORTED';
    if(Object.hasOwn(counts,status))counts[status]++;
    if(status==='passed')passed++;
    if(status==='failed')failed++;
    const profile=['SP01','SP02','SP07'].includes(id)?'LONG':'MANUAL_MIXED';
    const elapsed=Number.isFinite(r?.elapsed)&&r.elapsed>=0&&r.elapsed<=3600000?r.elapsed:null;
    const browserVersion=r?.browserVersion===diagnosticVersions[project.split('-')[0]]?r.browserVersion:null;
    const cleanup=typeof r?.cleanup==='boolean'?r.cleanup:null;
    const errorClass=['NONE','ASSERTION','TIMEOUT','ERROR','TYPE_ERROR'].includes(r?.errorClass)?r.errorClass:'UNKNOWN';
    const m=srMetrics(r?.metrics),network=pf03Network(r?.network);
    const phases={};
    for(const k of ['started','completed'])phases[k]=Array.isArray(r?.phases?.[k])?
      r.phases[k].slice(0,24).filter(p=>srPhases.has(p)):[];
    const functional=phases.started.filter(x=>!['DISPOSE','CONTEXT_CLOSE','PREVIEW_CLOSE'].includes(x));
    const first=functional.find(x=>!phases.completed.includes(x))??'UNKNOWN';
    const last=phases.completed.filter(x=>!['DISPOSE','CONTEXT_CLOSE','PREVIEW_CLOSE'].includes(x)).at(-1)??'UNKNOWN';
    let reason='NONE',classification='QA';
    if(status==='NOT_REPORTED')reason='RESULT_MISSING';
    else if(!['passed','failed'].includes(status))reason='ENGINE_INCOMPLETE';
    else if(!browserVersion||elapsed===null||r?.profile!==profile||cleanup!==true||r?.proofStatus!=='OK')reason='METADATA_INCOMPLETE';
    else if(!srTraceValid(r.metrics))reason='INVALID_TRACE';
    else if(status==='failed'){
      reason=m.reason!=='NONE'?m.reason:first==='NETWORK_GUARD'?network.firstFailedGuard:'ASSERTION_UNRESOLVED';
      if(reason==='NONE')reason='ASSERTION_UNRESOLVED';
      classification='UNKNOWN';
    }else if(!['started','completed'].every(k=>JSON.stringify(phases[k])===JSON.stringify(srStages(id))&&
      r.phases[k].length===phases[k].length))reason='PHASE_INVALID';
    else if(!r.guard||network.firstFailedGuard!=='NONE'||!['server','client','page','http'].every(k=>network[k]===0))reason='GUARD';
    else if(!(m.lifecycle.installed>=1&&m.lifecycle.installed===m.lifecycle.disposed&&m.lifecycle.maxActive===1&&
      ['active','stale','missing','errors'].every(k=>m.lifecycle[k]===0)))reason='LIFECYCLE';
    else if(errorClass!=='NONE'||m.reason!=='NONE'||!srProof(project,id,m))reason='PROOF_INCOMPLETE';
    if(reason==='NONE')complete++;
    const strictAcceptance=reason==='NONE'&&status==='passed';
    const initialVisible=m.AUTOBefore?.geometry;
    const core=reason==='INITIAL_VISIBLE'&&id==='SP02'&&m.core===true&&
      initialVisible?.sb<=initialVisible?.clipBottom&&srProof(project,id,m,{strict:false});
    const diagnosticComplete=status==='failed'&&exit===1&&!!core&&first==='AUTO'&&cleanup===true&&r?.proofStatus==='OK';
    if(diagnosticComplete)diagnostic++;
    const knownBlock=['INITIAL_VISIBLE','NO_RANGE','INPUT_UNAVAILABLE','SENTINEL_UNVERIFIED','MANUAL_PRECONDITION',
      'MANUAL_INPUT_UNVERIFIED','MOVED_AFTER_AUTO','EXHAUSTED','AT_SCROLL_HIT_UNVERIFIED','AFTER_HIT_UNVERIFIED'].includes(reason);
    emit({variant:'P',project,id,profile,engineStatus:status,elapsed,browserVersion,cleanup,errorClass,
      proofStatus:['OK','MISSING','VERSION','LIMIT','PARSE','INVALID_TRACE'].includes(r?.proofStatus)?r.proofStatus:'UNKNOWN',
      phases,firstIncompletePhase:first,lastCompletedFunctionalPhase:last,network:{...network,...(!phases.started.includes('NETWORK_GUARD')?{server:null,firstFailedGuard:'UNKNOWN'}:{})},reason,classification,
      strictAcceptance,coreProof:strictAcceptance||!!core,diagnosticComplete,
      testability:knownBlock?'BLOCKED':reason==='NONE'?'READY':'UNKNOWN',
      evidenceStatus:reason==='NONE'?'COMPLETE':status==='NOT_REPORTED'?'UNKNOWN':'PARTIAL',metrics:m});
  }
  const matrix=keys.length===26&&seen.size===26&&duplicates===0&&report?.rejected===0&&
    /^[0-9a-f]{40}$/.test(ref)&&report?.source===ref&&report?.build===pf03Build&&
    passed+failed===26&&exit===(failed?1:0)&&report.runnerStatus===(failed?'failed':'passed');
  return {matrix,uniqueKeys:seen.size,reported:26-counts.NOT_REPORTED,passed,failed,...counts,complete,diagnostic,ready:matrix&&complete===26&&failed===0};
}
function srUnit(){
  const ref='c'.repeat(40);
  assert.equal(new Set(srKeys()).size,26);
  assert.deepEqual(srKeys().filter(k=>k.endsWith(':SP07')),['chromium-mobile:SP07','chromium-desktop:SP07']);
  const list=(count,hidden=false)=>({count,hidden,exact:true,unique:true,counter:true});
  const report={source:ref,build:pf03Build,rejected:0,runnerStatus:'passed',rows:srKeys().map(key=>{
    const [project,id]=key.split(':'),[w,h,dpr]=srViewport[project],touch=w<1000,wk=project==='webkit-mobile';
    const g=(count,width=w,shift=0)=>({w:width,h,dpr,mobile:width<1000,top:true,docOverflow:0,mainOverflow:0,navVisible:width<1000,
      navHit:true,navTop:h-40,win:width<1000?0:shift,main:width<1000?shift:0,range:300,count,clipTop:0,clipBottom:h-40,
      st:shift?500:h-20,sb:shift?530:h+10,hit:true,hidden:false});
    const sample=(geometry,events=[],atScroll=null)=>({geometry,events:events.map((e,i)=>({seq:i+1,count:geometry.count,win:geometry.win,main:geometry.main,st:geometry.st,sb:geometry.sb,focus:false,touch:false,...e})),atScroll});
    const phases=srStages(id);
    const m={initial:sample(g(6)),initialRows:list(6),lifecycle:{installed:2,disposed:2,active:0,maxActive:1,stale:0,missing:0,errors:0}};
    const auto=(label,start,end,width=w)=>{
      const final=g(end,width,100),kind=wk?'PAGE_DOWN':'WHEEL';
      m[label+'Before']=sample(g(start,width));
      const at=g(start,width,100);
      m[label+'After']=sample(final,[{kind,target:'MAIN_DESCENDANT',focus:true,count:start,win:0,main:0},
        {kind:'SCROLL',target:width<1000?'MAIN':'DOCUMENT',count:start,win:at.win,main:at.main,st:at.st,sb:at.sb},
        {kind:'ROWS',target:'OTHER'}],at);
      if(wk){m[label+'PreFocus']=sample(g(start,width));m[label+'PostFocus']=sample(g(start,width));}
    };
    const manual=label=>{
      m[label+'Before']=sample(g(6,w,100));
      m[label+'After']=sample(g(12,w,100),[...(touch?['TOUCH_START','TOUCH_END','POINTER_DOWN','POINTER_UP']:[]),'CLICK']
        .map(kind=>({kind,target:'ACTION',count:6,touch:true})));
      m[label+'Rows']=list(12);m[label+'Initial']=list(6);m[label+'Focus']=true;
    };
    if(['SP02','SP07'].includes(id)){auto('AUTO',6,12);m.autoRows=list(12);}
    if(['SP03','SP04','SP05','SP06'].includes(id))manual('MANUAL');
    if(id==='SP04'){m.subsetRows=list(6);m.emptyRows=list(0,true);m.clearedRows=list(6);}
    if(id==='SP05'){auto('GEOMETRY',12,18);m.geometryRows=list(18);}
    if(id==='SP06'){manual('SECOND');m.leaveBefore=sample(g(12));m.returnAfter=sample(g(6));m.returnRows=list(6);}
    if(id==='SP07'){
      const widths=touch?[999,1000]:[1000,999];
      widths.forEach((v,i)=>{m['resize'+i]=sample(g(12,v));m['resizeRows'+i]=list(12);});
      auto('AFTER_RESIZE',6,12,widths[1]);m.resetRows=list(6);m.stableResetRows=list(6);m.breakpointRows=list(12);
    }
    return {project,id,profile:['SP01','SP02','SP07'].includes(id)?'LONG':'MANUAL_MIXED',engineStatus:'passed',elapsed:50,
      browserVersion:diagnosticVersions[project.split('-')[0]],cleanup:true,proofStatus:'OK',guard:true,errorClass:'NONE',
      network:{firstFailedGuard:'NONE',server:0,client:0,page:0,http:0},metrics:m,phases:{started:phases,completed:[...phases]}};
  })};
  assert.equal(srGate(report,0,ref).ready,true);
  const fail=structuredClone(report);
  fail.runnerStatus='failed';fail.rows[0].engineStatus='failed';
  assert.equal(srGate(fail,1,ref).matrix,true);
  assert.equal(srGate(fail,1,ref).ready,false);
  const strict=structuredClone(report), results=[];
  strict.runnerStatus='failed';
  const desktop=strict.rows.find(r=>r.id==='SP02'&&r.project==='chromium-desktop');
  desktop.engineStatus='failed';desktop.metrics.reason='INITIAL_VISIBLE';desktop.metrics.core=true;
  desktop.metrics.AUTOBefore.geometry.sb=550;
  desktop.phases.completed=desktop.phases.completed.filter(p=>p!=='AUTO');
  assert.equal(srGate(strict,1,ref,r=>results.push(r)).ready,false);
  assert.ok(results.some(r=>r.project===desktop.project&&r.id==='SP02'&&r.diagnosticComplete&&!r.strictAcceptance));

  for(const mutate of [r=>r.rows.pop(),r=>r.rows.push(r.rows[0]),r=>r.rows[0].id='untrusted',r=>r.source='wrong',
    r=>r.build='wrong',r=>r.rows[0].profile='MANUAL_MIXED',r=>r.rows[0].network.page=1,r=>r.rows[0].cleanup=false,
    r=>r.rows[0].engineStatus='timedOut',r=>r.rows[0].engineStatus='interrupted',r=>r.rows[0].engineStatus='skipped',
    r=>r.rows[0].metrics.lifecycle.stale=1,r=>r.rows[0].metrics.initial.geometry.docOverflow=1,
    r=>r.rows[0].metrics.initial.geometry.mainOverflow=1,r=>r.rows[0].browserVersion='wrong',
    r=>r.rows.find(x=>x.id==='SP02').metrics.AUTOAfter.events[1].target='OTHER',
    r=>r.rows.find(x=>x.id==='SP02').metrics.AUTOAfter.atScroll.st=222,
    r=>r.rows.find(x=>x.id==='SP02').metrics.AUTOAfter.events[2].count=6,
    r=>r.rows.find(x=>x.id==='SP02'&&x.project==='chromium-desktop').metrics.AUTOBefore.geometry.sb=300,
    r=>r.rows.find(x=>x.id==='SP02'&&x.project==='webkit-mobile').metrics.AUTOAfter.events[0].focus=false,
    r=>r.rows.find(x=>x.id==='SP03').metrics.MANUALAfter.events.pop(),
    r=>r.rows.find(x=>x.id==='SP03').metrics.MANUALAfter.events.at(-1).count=12,
    r=>r.rows.find(x=>x.id==='SP05').metrics.GEOMETRYAfter.geometry.hit=false,
    r=>r.rows.find(x=>x.id==='SP05').metrics.GEOMETRYAfter.geometry.hidden=true,
    r=>r.rows.find(x=>x.id==='SP07').metrics.resize0.geometry.w=1001]){
    const copy=structuredClone(report),rows=[];mutate(copy);
    assert.equal(srGate(copy,0,ref,row=>rows.push(row)).ready,false);
    assert.equal(rows.length,26);
    assert.ok(!JSON.stringify(rows).includes('untrusted'));
  }
  assert.equal(srGate(report,1,ref).ready,false);
  console.log('SR3_VALIDATOR=PASS');
}
try{
  const mode=process.argv[2];
  if(mode==='sr3-unit')srUnit();
  else if(mode==='sr3'){
    let report;
    try{report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));}catch{}
    const status=srGate(report,Number(process.argv[3]),process.argv[4],row=>console.log('SR3_ROW='+JSON.stringify(row)));
    console.log('SR3_SUMMARY='+JSON.stringify(status));
    assert.ok(status.ready);
  }
  else if(mode==='pf03-unit')pfUnit(true);
  else if(mode==='pf-unit'){pfUnit();mobileFixUnit();}
  else if(mode==='pf'||mode==='pf03'){
    const exit=Number(process.argv[3]),ref=process.argv[4];
    let report;
    try{report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));}catch{}
    const status=pfGate(report,exit,ref,row=>console.log('PF_ROW='+JSON.stringify(row)),mode==='pf03'?'PF03_ONLY':'PF');
    console.log('PF_SUMMARY='+JSON.stringify(status));
    assert.ok(status.ready&&status.failed===0);
  }
  else if(mode==='td-unit')tdUnit();
  else if(mode==='td'){
    const variant=process.argv[4],exit=Number(process.argv[3]);
    let report;
    try{report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));}catch{}
    const status=tdReport(report,exit,variant,row=>console.log('TD_ROW='+JSON.stringify(row)));
    console.log('TD_SUMMARY='+JSON.stringify(status));
    assert.ok(status.evidence&&status.failed===0);
  }
  else if(mode==='scroll-repair-unit')repairUnit();
  else if(mode==='scroll-repair'){
    const variant=process.argv[4],exit=Number(process.argv[3]);
    assert.ok(['A','B'].includes(variant));
    let report;
    try{report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));}catch{}
    const status=repairMatrix(report,exit,variant,row=>console.log('SP_REPAIR_ROW='+JSON.stringify(row)));
    console.log('SP_REPAIR_SUMMARY='+JSON.stringify(status));
    assert.ok(status.evidence&&status.failed===0);
  }
  else if(mode==='scroll-unit')scrollUnit();
  else if(mode==='scroll'){
    const variant=process.argv[4], exit=Number(process.argv[3]);
    const report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));
    for(const row of Array.isArray(report.rows)?report.rows.slice(0,24):[]){
      try{checkScrollRow(row,variant);console.log('SP_ROW='+JSON.stringify(row));}catch{}
    }
    scrollGate(report,exit,variant,false);
    console.log('SP_MATRIX_RESULT='+JSON.stringify({variant,executed:report.rows.length,
      passed:report.rows.filter(row=>row.engineStatus==='passed').length}));
    scrollGate(report,exit,variant);
    console.log('SP_EVIDENCE_GATE='+variant+':PASS');
  }
  else if(mode==='mobile-fix-unit')mobileFixUnit();
  else if(mode==='mobile-fix'){
    const report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));
    for(const row of Array.isArray(report.rows)?report.rows.slice(0,2):[]){
      try{checkMobileRow(row);console.log('R2B_R2B_ROW='+JSON.stringify(row));}catch{}
    }
    mobileFixGate(report,Number(process.argv[3]),process.argv[4]);
    console.log('R2B_R2B_REPORT=PASS');
  }
  else if(mode==='reload-unit')reloadUnit();
  else if(mode==='reload'){
    const report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));
    for(const row of Array.isArray(report.rows)?report.rows.slice(0,11):[]){
      try{checkReloadRow(row);console.log('R2B_R2A_ROW='+JSON.stringify(row));}catch{}
    }
    reloadGate(report,Number(process.argv[3]),process.argv[4]);
    console.log('R2B_R2A_REPORT=PASS');
  }
  else if(mode==='diagnostic-unit')diagnosticUnit();
  else if(mode==='diagnostic'){
    const report=JSON.parse(readFileSync(process.env.QA_REPORT_PATH,'utf8'));
    for(const row of Array.isArray(report.rows)?report.rows.slice(0,13):[]){
      try{validateDiagnosticRow(row);console.log('R2B_R1_ROW='+JSON.stringify(row));}catch{}
    }
    diagnosticGate(report,Number(process.argv[3]));
    const passed=report.rows.filter(r=>r.engineStatus==='passed').length;
    console.log('R2B_R1_COUNTS='+JSON.stringify({executed:report.rows.length,passed,failed:report.rows.length-passed}));
    console.log('R2B_R1_REPORT_INTEGRITY=PASS');
  }
  else if(mode==='unit')negatives();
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
