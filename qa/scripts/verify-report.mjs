import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SuiteReporter, expectedKeys, diagnosticKeys, diagnosticCheckpoints, safeObservations, reloadKeys, safeReload, completeReload, mobileFixKeys, safeMobileGeometry, completeMobileGeometry, scrollKeys, scrollCheckpoints, safeScrollMetrics } from '../reporters/sanitized.mjs';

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
try{
  const mode=process.argv[2];
  if(mode==='scroll-unit')scrollUnit();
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
