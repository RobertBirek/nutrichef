import { readFileSync, writeFileSync } from 'node:fs';
const allowed=new Set(['chromium-mobile','webkit-mobile','chromium-tablet','chromium-desktop','webkit-desktop','firefox-desktop']);
const touchProjects=new Set(['chromium-mobile','webkit-mobile','chromium-tablet']);
const checkpoints=new Set(["NONE","UNKNOWN","ENTRY","CLEANUP","REPORTER_GATE","PREVIEW_START","ROUTE_SETUP","HOST_GUARD","ORIGIN_REQUEST","ORIGIN_GUARD","REGISTRY_REQUEST","REGISTRY_STATUS","REGISTRY_JSON","EMPTY_PRODUCTS","EMPTY_STOCKS","NAVIGATE","TITLE","LANG_ATTRIBUTE","SYNC_STATUS","VIEW_VISIBLE","API_RESPONSES","MEASURE_VIEWPORT","VIEWPORT_CONFIG","INNER_WIDTH","INNER_HEIGHT","SCREEN_WIDTH","SCREEN_HEIGHT","DPR","TOP_LEVEL","TIMEZONE","LANGUAGE","VISUAL_WIDTH","VISUAL_HEIGHT","TOUCH","TOUCH_PROBE","UI_TOUCH_NAV","DESKTOP_NAV","DESKTOP_BOTTOM_HIDDEN","MOBILE_NAV","MOBILE_SIDE_HIDDEN","NO_UNEXPECTED_NETWORK","NO_PAGE_ERRORS","NO_HTTP_ERRORS","EXTERNAL_PROBE","EXTERNAL_REJECTED","EXTERNAL_COUNT","SERVER_FETCH_COUNT","BROWSER_VERSION","VERSION_FORMAT","SUCCESS_ANNOTATION","BODY_COMPLETE"]);
const errorClasses=new Set(['NONE','ASSERTION','TIMEOUT','TYPE_ERROR','ERROR','UNKNOWN']);
const statuses=new Set(['passed','failed','timedOut','skipped','interrupted']);
const finite=(v,max=10000)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max?v:null;
const version=v=>typeof v==='string'&&/^\d{1,5}(?:\.\d{1,6}){1,3}$/.test(v)?v:null;
const select=(set,v,fallback='UNKNOWN')=>set.has(v)?v:fallback;
function annotation(test,result,type){
  try{
    const a=result.annotations?.find(a=>a.type===type)||test.annotations?.find(a=>a.type===type);
    if(typeof a?.description!=='string'||a.description.length>4096)return null;
    return JSON.parse(a.description);
  }catch{return null;}
}
function diagnostics(p){
  const m=p?.metrics;
  return {
    checkpoint:select(checkpoints,p?.checkpoint),
    lastCompleted:select(checkpoints,p?.lastCompleted),
    failure:select(checkpoints,p?.failure),
    errorClass:select(errorClasses,p?.errorClass),
    cleanup:select(new Set(['PASS','FAIL','NOT_STARTED']),p?.cleanup),
    version:version(p?.version),
    viewport:{width:finite(p?.viewport?.width),height:finite(p?.viewport?.height)},
    metrics:m&&typeof m==='object'?{
      width:finite(m.width),height:finite(m.height),screenWidth:finite(m.screenWidth),screenHeight:finite(m.screenHeight),
      dpr:finite(m.dpr,16),visualWidth:finite(m.visualWidth),visualHeight:finite(m.visualHeight),touch:finite(m.touch,100),
      topLevel:typeof m.topLevel==='boolean'?m.topLevel:null,
      timezone:m.tz==='Europe/Warsaw'?'WARSAW':typeof m.tz==='string'?'OTHER':'UNKNOWN',
      language:m.lang==='pl-PL'?'PL_PL':typeof m.lang==='string'?'OTHER':'UNKNOWN'
    }:null
  };
}
const key=(project,id)=>project+':'+id;
const expectedRows=JSON.parse(readFileSync(new URL('../acceptance/r2.json',import.meta.url),'utf8'));
export function expectedKeys(negative=false){
  return new Set(negative?['chromium-desktop:F01']:expectedRows.map(r=>key(r.project,r.id)));
}

export class SuiteReporter {
  constructor(negative=false){
    this.rows=[];this.bad=false;this.negative=negative;this.expected=expectedKeys(negative);
  }
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title,k=key(project,id);
    if(!this.expected.has(k)||this.rows.some(row=>key(row.project,row.id)===k)||result.retry!==0){
      this.bad=true;return;
    }
    const p=annotation(test,result,'r2b-proof');
    const engineStatus=select(statuses,result.status);
    const check=select(new Set(['START','SCENARIO','COMPLETE']),p?.check);
    const cleanup=p?.cleanup===true;
    const metadata=select(new Set(['NOT_APPLICABLE','POSITIVE','WEBKIT_27_2_METADATA_MISMATCH']),p?.metadata);
    const browserVersion=version(p?.version);
    const elapsed=finite(result.duration,3600000);
    const gate=check==='COMPLETE'&&cleanup&&browserVersion!==null&&elapsed!==null;
    const status=engineStatus==='passed'&&gate?'PASS':engineStatus==='skipped'?'SKIP':'FAIL';
    this.rows.push({project,id,status,engineStatus,elapsed,browserVersion,check,cleanup,metadata});
  }
  onError(){this.bad=true;}
  onEnd(result){
    const actual=this.rows.length;
    const passed=this.rows.filter(r=>r.status==='PASS').length;
    const ok=!this.bad&&actual===this.expected.size&&actual===passed&&result.status==='passed';
    const report={schemaVersion:1,suite:this.negative?'R2B-NEGATIVE':'R2B',status:ok?'PASS':'FAIL',
      reporterError:this.bad,expected:this.expected.size,actual,passed,rows:this.rows,runnerStatus:select(statuses,result.status)};
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    return {status:ok?'passed':'failed'};
  }
}

const diagnosticPairs=new Map([
  ['chromium-mobile',['F04','F08','F09']], ['webkit-mobile',['F04']],
  ['chromium-tablet',['F08','F09']], ['chromium-desktop',['F08','F09','S02']],
  ['webkit-desktop',['F08','F09']], ['firefox-desktop',['F08','F09']]
]);
export const diagnosticKeys=()=>new Set([...diagnosticPairs].flatMap(([project,ids])=>ids.map(id=>key(project,id))));
export const diagnosticCheckpoints=new Set([
  'NONE','PREVIEW_START','INITIAL_OPEN','NETWORK_GUARD','COMPLETE','OPEN_GOTO','OPEN_SYNC_ASSERT',
  'LAYOUT_METRICS','VIEWPORT_CONFIG','VIEWPORT_GEOMETRY','TOP_LEVEL','TIMEZONE','VISUAL_WIDTH','VISUAL_HEIGHT',
  'NAV_PULPIT','NAV_PLAN','NAV_ZAKUPY','NAV_ZAPASY','OVERFLOW_PULPIT','OVERFLOW_PLAN','OVERFLOW_ZAKUPY',
  'OVERFLOW_ZAPASY','OVERFLOW_DIALOG','SCROLL_LAST_ACTION','LAST_ACTION_HIT_ASSERT','OPEN_SEARCH','SEARCH_VISIBLE_ASSERT',
  'SHOP_BEFORE','SHOP_NAV','SHOP_ACTIVATE','SHOP_PUT_RESPONSE','SHOP_SAVED_ASSERT','SHOP_UI_ASSERT',
  'SHOP_REVISION_ASSERT','SHOP_COUNT_ASSERT','SHOP_ITEM_ASSERT','SHOP_REVERSE_ACTIVATE','SHOP_REVERSE_RESPONSE',
  'SHOP_REVERSE_SAVED_ASSERT','SHOP_REVERSE_REVISION','SHOP_REVERSE_STATE',
  'DRINK_NAV','DRINK_OPEN_FORM','DRINK_FILL_NAME','DRINK_FILL_VOLUME','DRINK_ACTIVATE','DRINK_POST_RESPONSE','DRINK_DIALOG_ASSERT',
  'DRINK_UI_ASSERT','DRINK_COUNT_ASSERT','DRINK_VOLUME_ASSERT','DRINK_BALANCE_ASSERT',
  'ISOLATION_BEFORE','ISOLATION_SPOOF_PUT','ISOLATION_PUT_ASSERT','ISOLATION_READBACK','ISOLATION_START_B',
  'ISOLATION_START_ANONYMOUS','ISOLATION_PROCESSES_ASSERT','ISOLATION_B_READBACK','ISOLATION_NO_AUTH',
  'ISOLATION_CROSS_SITE','ISOLATION_HOST','ISOLATION_UI_ASSERT'
]);
const diagnosticNumbers=[
  'w','h','sw','sh','dpr','vw','vh','configWidth','configHeight','dialogScroll','actionX','actionY','actionBottom','navTop','scrollY',
  'documents','loaded','domReady','registry','weeks','reservations','beforeRevision','shopReadRevision','shopReadCount',
  'drinkRevision','drinkCount','drinkVolume','drinkBalance',
  ...['pulpit','plan','zakupy','zapasy','dialog'].flatMap(region=>['overflow_'+region,'scroll_'+region])
];
const diagnosticBooleans=['top','tz','dialogVisible','openResponse','newDocument','targetHash','shopReadBought','shopVisible',
  'drinkVisible','drinkDialogVisible','markerRead','separateProcess','separateState','markerVisible'];
const diagnosticHttp=['shopStatus','shopReverseStatus','drinkStatus','spoofStatus','anonymousStatus','crossSiteStatus','hostStatus'];
const openStatuses=['SYNC','SAVED','HYDRATION_SAVED','SAVING','OTHER'];
export function safeObservations(raw){
  const out={};
  if(!raw||typeof raw!=='object')return out;
  for(const key of diagnosticNumbers){
    const value=raw[key];
    if(typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=1000000)out[key]=Math.round(value*100)/100;
  }
  for(const key of diagnosticBooleans)if(typeof raw[key]==='boolean')out[key]=raw[key];
  for(const key of diagnosticHttp)if(Number.isInteger(raw[key])&&raw[key]>=100&&raw[key]<=599)out[key]=raw[key];
  for(const key of ['openBefore','openAfterGoto','openAfter'])if(openStatuses.includes(raw[key]))out[key]=raw[key];
  if(['ACTION','NAV','OTHER','NONE'].includes(raw.hit))out.hit=raw.hit;
  return out;
}

export class DiagnosticReporter{
  constructor(){this.rows=[];this.bad=false;this.keys=diagnosticKeys();}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title;
    if(!this.keys.has(key(project,id))||this.rows.some(row=>row.project===project&&row.id===id)||result.retry!==0){
      this.bad=true;return;
    }
    const proof=annotation(test,result,'r2b-r1-proof');
    this.rows.push({project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      browserVersion:version(proof?.version),checkpoint:select(diagnosticCheckpoints,proof?.checkpoint),
      lastCompleted:select(diagnosticCheckpoints,proof?.lastCompleted),error:select(errorClasses,proof?.error),
      cleanup:proof?.cleanup===true,observations:safeObservations(proof?.observations)});
  }
  onError(){this.bad=true;}
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const report={schemaVersion:1,suite:'R2B-R1',reporterError:this.bad,runnerStatus:select(statuses,result.status),rows:this.rows};
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    if(this.bad||this.rows.length!==this.keys.size)return {status:'failed'};
  }
}

export function reloadKeys(){
  return new Set([...diagnosticKeys()].filter(value=>!value.endsWith(':F04')));
}
const reloadStages=new Set(['RELOAD','DOCUMENT','FRESH_GET','SYNC','COMPLETE']);
const reloadBooleans=['documentRequest','ready','loaded','origin','hash','topLevel','timeOriginChanged','wrongWeek','synced'];
const reloadStatuses=['documentStatus','registry','week','reservations'];
export function safeReload(value){
  if(!value||typeof value!=='object')return null;
  const row={route:select(new Set(['SHOP','HYDRATION']),value.route),stage:select(reloadStages,value.stage)};
  for(const key of reloadBooleans)row[key]=typeof value[key]==='boolean'?value[key]:null;
  for(const key of reloadStatuses){
    const status=value[key];
    row[key]=Number.isInteger(status)&&status>=100&&status<=599?status:null;
  }
  return row;
}
export function completeReload(row,id){
  return row?.route===(id==='F09'?'HYDRATION':'SHOP')&&row.stage==='COMPLETE'&&row.wrongWeek===false&&
    reloadBooleans.filter(key=>!['timeOriginChanged','wrongWeek'].includes(key)).every(key=>row[key]===true)&&
    typeof row.timeOriginChanged==='boolean'&&
    reloadStatuses.every(key=>Number.isInteger(row[key])&&row[key]>=200&&row[key]<300);
}

class ReloadReporter{
  constructor(){this.rows=[];this.bad=false;this.keys=reloadKeys();}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title;
    if(!this.keys.has(key(project,id))||this.rows.some(row=>row.project===project&&row.id===id)||result.retry!==0){
      this.bad=true;return;
    }
    const proof=annotation(test,result,'r2b-r2a-proof');
    this.rows.push({project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      browserVersion:version(proof?.version),checkpoint:select(diagnosticCheckpoints,proof?.checkpoint),
      error:select(errorClasses,proof?.error),cleanup:proof?.cleanup===true,reload:safeReload(proof?.reload),
      observations:safeObservations(proof?.observations)});
  }
  onError(){this.bad=true;}
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const accepted=!this.bad&&this.rows.length===this.keys.size&&result.status==='passed'&&this.rows.every(row=>
      row.engineStatus==='passed'&&row.checkpoint==='COMPLETE'&&row.error==='NONE'&&row.cleanup&&completeReload(row.reload,row.id));
    const ref=process.env.QA_EXPECTED_REF;
    const source=/^[0-9a-f]{40}$/.test(ref??'')?ref:null;
    const report={schemaVersion:1,suite:'R2B-R2A',source,reporterError:this.bad,accepted:accepted&&source!==null,
      runnerStatus:select(statuses,result.status),rows:this.rows};
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    return {status:report.accepted?'passed':'failed'};
  }
}

const mobileRegions=['pulpit','plan','zakupy','zapasy','dialog'];
export const mobileFixKeys=()=>new Set(['chromium-mobile:F04','webkit-mobile:F04']);
export function safeMobileGeometry(raw){
  const values=safeObservations(raw);
  const fields=['w','h','sw','sh','dpr','vw','vh','configWidth','configHeight',
    'top','tz','actionX','actionY','actionBottom','navTop','scrollY','hit','dialogVisible','dialogScroll',
    ...mobileRegions.flatMap(region=>['overflow_'+region,'scroll_'+region])];
  return Object.fromEntries(fields.filter(field=>Object.hasOwn(values,field)).map(field=>[field,values[field]]));
}
export function completeMobileGeometry(m){
  if(!m||m.hit!=='ACTION'||m.top!==true||m.tz!==true||m.dialogVisible!==true)return false;
  if(!['w','sw','configWidth','vw'].every(k=>m[k]===390)||
    !['h','sh','configHeight'].every(k=>m[k]===844)||m.dpr!==3||!(m.vh>0&&m.vh<=m.h))return false;
  const has=(key,min,max)=>typeof m[key]==='number'&&Number.isFinite(m[key])&&m[key]>=min&&m[key]<=max;
  return has('actionX',0,m.w)&&has('navTop',1,m.h-1)&&has('actionY',0,m.navTop)&&
    has('actionBottom',m.actionY,m.navTop+1)&&has('scrollY',0,1000000)&&has('dialogScroll',0,1000000)&&
    mobileRegions.every(region=>has('overflow_'+region,0,1)&&has('scroll_'+region,0,1000000));
}
class MobileFixReporter{
  constructor(){this.rows=[];this.bad=false;this.keys=mobileFixKeys();}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title;
    if(!this.keys.has(key(project,id))||this.rows.some(row=>row.project===project&&row.id===id)||result.retry!==0){
      this.bad=true;return;
    }
    const proof=annotation(test,result,'r2b-r2b-proof');
    this.rows.push({project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      browserVersion:version(proof?.version),checkpoint:select(diagnosticCheckpoints,proof?.checkpoint),
      error:select(errorClasses,proof?.error),cleanup:proof?.cleanup===true,geometry:safeMobileGeometry(proof?.observations)});
  }
  onError(){this.bad=true;}
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const ref=process.env.QA_EXPECTED_REF;
    const source=/^[0-9a-f]{40}$/.test(ref??'')?ref:null;
    const accepted=source!==null&&!this.bad&&this.rows.length===this.keys.size&&result.status==='passed'&&
      this.rows.every(row=>row.engineStatus==='passed'&&row.checkpoint==='COMPLETE'&&row.error==='NONE'&&
        row.cleanup&&completeMobileGeometry(row.geometry));
    const report={schemaVersion:1,suite:'R2B-R2B',source,reporterError:this.bad,accepted,
      runnerStatus:select(statuses,result.status),rows:this.rows};
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    return {status:accepted?'passed':'failed'};
  }
}

const scrollMatrix=JSON.parse(readFileSync(new URL('../acceptance/scrollport.json',import.meta.url),'utf8'));
export const scrollKeys=variant=>new Set(scrollMatrix.filter(row=>row.variant===variant).map(row=>key(row.project,row.id)));
const scrollPhases=['initial','before','after','filtered','reset','empty','cleared','geometry','return'];
const scrollFields=['windowY','mainY','documentHeight','documentClient','mainHeight','mainClient','documentOverflow','mainOverflow',
  'width','height','dpr','mainTop','mainBottom','sentinelTop','sentinelBottom','navTop'];
const scrollNumbers=['libraryTotal','wheel','trustedWheel','scroll','trustedScroll','clicks','trustedClicks','touch','clickRows','wheelDelta',
  'sentinelAtScroll','deltaWindow','deltaMain','returnWindowBefore','returnMainBefore','returnWindowAfter','returnMainAfter',
  ...scrollPhases.map(phase=>phase+'Count'),...['before','after'].flatMap(phase=>scrollFields.map(field=>phase+'_'+field))];
const scrollBooleans=[...scrollPhases.map(phase=>phase+'Unique'),...['before','after'].flatMap(phase=>
  ['topLevel','navVisible','navHit'].map(field=>phase+'_'+field))];
export const scrollCheckpoints=new Set(['NONE','PREVIEW_START','INITIAL_OPEN','LIBRARY','NETWORK_GUARD','COMPLETE',
  'SP01','SP02','SP03','SP04','SP05','SP06']);
export function safeScrollMetrics(raw,repair=false){
  const out={};
  if(!raw||typeof raw!=='object')return out;
  for(const field of (repair?[...scrollNumbers,'preconditionRange','trustedPageDown','manualCount','manualTrustedClicks','manualTouch']:scrollNumbers)){
    const value=raw[field];
    if(typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=1000000)out[field]=Math.round(value*100)/100;
  }
  for(const field of (repair?[...scrollBooleans,'keyFocus','manualUnique','sentinelBeyondViewport','exhausted']:scrollBooleans))if(typeof raw[field]==='boolean')out[field]=raw[field];
  const enums={
    scrollTarget:['MAIN','DOCUMENT','NONE'],wheelTarget:['MAIN','OTHER'],inputMode:repair?['WHEEL','TAP','CLICK','PAGE_DOWN']:['WHEEL','TAP','CLICK'],
    before_hit:['ACTION','NAV','OTHER','NONE'],after_hit:['ACTION','NAV','OTHER','NONE']
  };
  for(const [field,options] of Object.entries(enums))if(options.includes(raw[field]))out[field]=raw[field];
  return out;
}
const repairVersions={chromium:'159.0.8154.6',webkit:'27.2'};
const repairSources={A:'35fd6af0bc977780757c73062b04fcbd64883f95',B:'13b41fe53764c4ccf79c036c230a55091ac96309'};

export function readScrollRepairProof(test,result,variant,project,id){
  const annotation=[...(result.annotations??[]),...(test.annotations??[])].find(a=>a.type==='scrollport-repair-proof');
  if(typeof annotation?.description!=='string')return {reason:'PROOF_MISSING'};
  if(annotation.description.length>4096)return {reason:'PROOF_LIMIT'};
  let proof;
  try{proof=JSON.parse(annotation.description);}catch{return {reason:'PROOF_PARSE'};}
  if(proof?.format!==2||proof.version!==repairVersions[project.split('-')[0]])return {reason:'PROOF_VERSION'};
  if(proof.variant!==variant||proof.project!==project||proof.id!==id)return {reason:'PROOF_KEY'};
  if(proof.cleanup!==true)return {reason:'CLEANUP'};
  const metrics=safeScrollMetrics(proof.observations,true);
  if(!proof.observations||Array.isArray(proof.observations)||typeof proof.observations!=='object')
    return {reason:'PROOF_METRIC'};
  return {reason:'NONE',metrics,version:proof.version,checkpoint:select(scrollCheckpoints,proof.checkpoint),
    error:select(errorClasses,proof.error),cleanup:true};
}

class ScrollRepairReporter{
  constructor(){
    this.variant=process.env.QA_SP_VARIANT;
    this.keys=scrollKeys(this.variant);
    this.results=new Map();
    this.errors={unknown:0,duplicate:0,retry:0,runner:0};
  }
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title,identity=key(project,id);
    if(!this.keys.has(identity)){this.errors.unknown++;return;}
    if(this.results.has(identity)){this.errors.duplicate++;return;}
    if(result.retry!==0)this.errors.retry++;
    const engineStatus=select(statuses,result.status);
    const proof=readScrollRepairProof(test,result,this.variant,project,id);
    this.results.set(identity,{variant:this.variant,project,id,engineStatus,elapsed:finite(result.duration,3600000),...proof});
  }
  onError(){this.errors.runner++;}
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const rows=[...this.keys].map(identity=>{
      const [project,id]=identity.split(':');
      return this.results.get(identity)??{variant:this.variant,project,id,engineStatus:'NOT_REPORTED',reason:'RESULT_MISSING'};
    });
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify({schemaVersion:2,suite:'SCROLLPORT_REPAIR',
      variant:this.variant,source:process.env.QA_SP_SOURCE===repairSources[this.variant]?repairSources[this.variant]:null,
      runnerStatus:select(statuses,result.status),errors:this.errors,rows})+'\n',{mode:0o600});
  }
}

class ScrollReporter{
  constructor(){this.variant=process.env.QA_SP_VARIANT;this.rows=[];this.bad=false;this.keys=scrollKeys(this.variant);}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title;
    if(!this.keys.has(key(project,id))||this.rows.some(row=>row.project===project&&row.id===id)||result.retry!==0){
      this.bad=true;return;
    }
    const proof=annotation(test,result,'scrollport-proof');
    this.rows.push({variant:this.variant,project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      browserVersion:version(proof?.version),checkpoint:select(scrollCheckpoints,proof?.checkpoint),
      error:select(errorClasses,proof?.error),cleanup:proof?.cleanup===true,metrics:safeScrollMetrics(proof?.observations)});
  }
  onError(){this.bad=true;}
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const ref=process.env.QA_SP_SOURCE;
    const source=/^[0-9a-f]{40}$/.test(ref??'')?ref:null;
    const report={schemaVersion:1,suite:'SCROLLPORT',variant:this.variant,source,reporterError:this.bad,
      runnerStatus:select(statuses,result.status),rows:this.rows};
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    if(this.bad||this.keys.size!==24||this.rows.length!==24||source===null)return {status:'failed'};
  }
}

export default class SanitizedReporter {
  constructor(){if(process.env.QA_SR3==='1')return new ScrollportRetestReporter();if(['PF','PF03_ONLY'].includes(process.env.QA_PF_MODE))return new PaginationFixReporter();if(process.env.QA_SP_TARGETED==='1')return new TargetedReporter();if(process.env.QA_SP_VARIANT&&process.env.QA_SP_REPAIR==='1')return new ScrollRepairReporter();if(process.env.QA_SP_VARIANT)return new ScrollReporter();if(process.env.QA_UI_FIX==='1')return new MobileFixReporter();if(process.env.QA_RELOAD_SUITE==='1')return new ReloadReporter();if(process.env.QA_DIAGNOSTIC==='1')return new DiagnosticReporter();if(process.env.QA_SUITE==='R2B')return new SuiteReporter(process.env.QA_FORCE_FAILURE==='1');this.rows=[];this.bad=false;}
  onTestEnd(test,result){
    const project=test.parent.project()?.name;
    if(!allowed.has(project)||test.title!=='R2A-SMOKE'||this.rows.some(r=>r.project===project)){this.bad=true;return;}
    let metrics=null;
    try{
      const p=annotation(test,result,'r2a-metrics');
      if(p&&/^\d+(?:\.\d+){1,3}$/.test(p.version)&&Number.isInteger(p.viewport?.width)&&Number.isInteger(p.viewport?.height)){
        const m=p.metrics;
        if(m&&['width','height','screenWidth','screenHeight','dpr','visualWidth','visualHeight','touch'].every(k=>Number.isFinite(m[k]))&&m.topLevel===true&&m.tz==='Europe/Warsaw'&&m.lang==='pl-PL'&&p.networkProbe===true&&p.hostProbe===true&&p.originProbe===true){
          metrics={version:p.version,width:m.width,height:m.height,screenWidth:m.screenWidth,screenHeight:m.screenHeight,dpr:m.dpr,touch:m.touch,visualWidth:m.visualWidth,visualHeight:m.visualHeight,topLevel:true,tz:m.tz,lang:m.lang,networkProbe:true,hostProbe:true,originProbe:true};
        }
      }
    }catch{}
    const d=diagnostics(annotation(test,result,'r2a-r1-diagnostic'));
    const engineStatus=select(statuses,result.status);
    const p=annotation(test,result,'r2a-metrics');
    const proof=p?.touchProof;
    const touch=touchProjects.has(project);
    let touchStatus='NOT_APPLICABLE';
    let touchGateOk=!touch;
    if(touch){
      const positive=proof?.metadata==='POSITIVE'&&Number.isInteger(metrics?.touch)&&metrics.touch>0;
      const mismatch=project==='webkit-mobile'&&proof?.metadata==='WEBKIT_27_2_METADATA_MISMATCH'&&metrics?.version==='27.2'&&metrics?.touch===0;
      touchGateOk=proof?.positive===true&&proof?.negative===true&&proof?.uiTap===true&&(positive||mismatch);
      touchStatus=touchGateOk?(mismatch?'WEBKIT_27_2_METADATA_MISMATCH':'POSITIVE'):'FAIL_OR_UNKNOWN';
    }
    const gate=metrics!==null&&touchGateOk;
    const complete=d.checkpoint==='BODY_COMPLETE'&&d.failure==='NONE'&&d.cleanup==='PASS';
    if(engineStatus==='passed'&&(!gate||!complete))d.failure='REPORTER_GATE';
    this.rows.push({project,status:engineStatus==='passed'&&gate&&complete?'PASS':engineStatus==='skipped'?'SKIP':'FAIL',engineStatus,gate,touchStatus,diagnostic:d});
  }
  onError(){this.bad=true;}
  onEnd(result){
    const passed=this.rows.filter(r=>r.status==='PASS').length;
    const ok=!this.bad&&this.rows.length===6&&passed===6&&result.status==='passed';
    const report={schemaVersion:3,suite:'R2A-R3-SMOKE',status:ok?'PASS':'FAIL',expected:6,passed,rows:this.rows,runnerStatus:select(statuses,result.status),reporterError:this.bad};
    if(process.env.QA_REPORT_PATH)writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    return {status:ok?'passed':'failed'};
  }
}

const tdMatrix=JSON.parse(readFileSync(new URL('../acceptance/scrollport-targeted.json',import.meta.url),'utf8'));
export function tdKeys(variant){
  return Object.entries(tdMatrix[variant]??{}).flatMap(([project,ids])=>ids.map(id=>project+':'+id));
}
const tdPhases=new Set(['PREVIEW','INITIAL_OPEN','LIBRARY','BUILTIN','NAVIGATE','QUERY','INITIAL_ROWS','PRE_ACTION',
  'ACTIVATE','MANUAL_ASSERT','FOCUS','INPUT','AUTO_ASSERT','GEOMETRY','CONTEXT_CLOSE','PREVIEW_CLOSE']);
const tdKinds=new Set(['SCROLL','WHEEL','END','TOUCH','CLICK','ROWS']);
const bounded=value=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=1000000?Math.round(value*100)/100:null;
function tdFields(value,numbers,booleans){
  const out={};
  for(const field of numbers)if(bounded(value?.[field])!==null)out[field]=bounded(value[field]);
  for(const field of booleans)if(typeof value?.[field]==='boolean')out[field]=value[field];
  return out;
}
export function tdMetrics(observations){
  const result={};
  for(const name of ['before','activation','preFocus','postFocus','beforeScroll','afterInput','final']){
    const sample=observations?.[name];
    if(!sample||typeof sample!=='object')continue;
    const geo=tdFields(sample.geometry,['y','main','range','top','bottom','width','height','dpr','overflow','mainOverflow','count'],
      ['hidden','hit','topLevel','nav']);
    const events=tdFields(sample.events,['clicks','wheels','keys','taps','scrolls','clickRows','scrollTop'],['focus']);
    const trace=Array.isArray(sample.events?.trace)?sample.events.trace.slice(0,20):[];
    events.trace=trace.filter(row=>Array.isArray(row)&&row.length===6&&tdKinds.has(row[0])&&
      row.slice(1,5).every(value=>bounded(value)!==null)&&typeof row[5]==='boolean')
      .map(row=>[row[0],...row.slice(1,5).map(bounded),row[5]]);
    result[name]={geometry:geo,events};
  }
  if(typeof observations?.stableHit==='boolean')result.stableHit=observations.stableHit;
  return result;
}
export function tdProof(test,result,project){
  const item=[...(result.annotations??[]),...(test.annotations??[])].find(value=>value.type==='td-proof');
  if(typeof item?.description!=='string')return {reason:'PROOF_MISSING'};
  if(item.description.length>14000)return {reason:'PROOF_LIMIT'};
  let proof;
  try{proof=JSON.parse(item.description);}catch{return {reason:'PROOF_PARSE'};}
  if(proof?.version!==repairVersions[project.split('-')[0]])return {reason:'PROOF_VERSION'};
  if(typeof proof.cleanup!=='boolean')return {reason:'CLEANUP_UNKNOWN'};
  return {reason:'NONE',browserVersion:proof.version,cleanup:proof.cleanup,guard:proof.guard===true,
    errorClass:select(errorClasses,proof.error),metrics:tdMetrics(proof.metrics)};
}
class TargetedReporter{
  constructor(){
    this.variant=process.env.QA_SP_VARIANT;
    this.keys=tdKeys(this.variant);
    this.phaseByResult=new WeakMap();
    this.rows=new Map();
    this.rejected=0;
  }
  onStepBegin(test,result,step){this.record(result,step,false);}
  onStepEnd(test,result,step){this.record(result,step,true);}
  record(result,step,ending){
    if(!step.title.startsWith('TD_PHASE:'))return;
    const phase=step.title.slice(9);
    if(!tdPhases.has(phase))return;
    const state=this.phaseByResult.get(result)??{started:[],completed:[]};
    const list=ending?state.completed:state.started;
    if(list.length<24&&(!ending||!step.error))list.push(phase);
    this.phaseByResult.set(result,state);
  }
  onError(){this.rejected++;}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title,identity=project+':'+id;
    if(!this.keys.includes(identity)||this.rows.has(identity)||result.retry!==0){this.rejected++;return;}
    this.rows.set(identity,{project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      phases:this.phaseByResult.get(result),...tdProof(test,result,project)});
  }
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const rows=this.keys.map(identity=>{
      const [project,id]=identity.split(':');
      return this.rows.get(identity)??{project,id,engineStatus:'NOT_REPORTED',reason:'RESULT_MISSING'};
    });
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify({variant:this.variant,
      source:process.env.QA_SP_SOURCE===repairSources[this.variant]?repairSources[this.variant]:null,
      rejected:this.rejected,status:select(statuses,result.status),rows})+'\n',{mode:0o600});
  }
}

const pfPlan=JSON.parse(readFileSync(new URL('../acceptance/recipe-pagination-fix.json',import.meta.url),'utf8'));
export function pfKeys(mode){
  return Object.entries(pfPlan[mode]??{}).flatMap(([project,ids])=>ids.map(id=>project+':'+id));
}
export function pfMetrics(raw){
  const result={};
  for(const key of ['before','activation','preFocus','postFocus','autoBefore','autoAfter','filteredBefore','filteredAfter','returnedBefore','returnedAfter']){
    const value=tdMetrics({before:raw?.[key]}).before;
    if(value)result[key]=value;
  }
  for(const key of ['manualRows','autoRows','filteredRows','returnedRows']){
    if(raw?.[key])result[key]=tdFields(raw[key],['count'],['exact','unique','hidden','counter']);
  }
  if(typeof raw?.focus==='boolean')result.focus=raw.focus;
  return result;
}
const pfGuardEnums=new Set(['UNKNOWN','NONE','READY_HTTP','READY_SCHEMA','SERVER_BLOCKED','CLIENT_BLOCKED','PAGE','HTTP','INSTRUMENTATION']);
export function pf03Network(raw){
  const safe={};
  for(const key of ['server','client','page','http'])safe[key]=Number.isSafeInteger(raw?.[key])&&raw[key]>=0&&raw[key]<=1000000?raw[key]:null;
  safe.firstFailedGuard=select(pfGuardEnums,raw?.firstFailedGuard);
  return safe;
}
export function pf03Life(raw){
  return tdFields(raw,['installed','disposed','active','maxActive','stale','missing','errors'],[]);
}
const pfPhases=new Set(['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL_ROWS','MANUAL','FILTER','RETURN',
  'QUERY','ACTIVATE','CONTEXT_CLOSE','PREVIEW_CLOSE','auto','filtered','returned']);
class PaginationFixReporter{
  constructor(){this.rows=new Map();this.steps=new WeakMap();this.bad=0;this.mode=process.env.QA_PF_MODE;}
  onStepBegin(test,result,step){this.step(result,step,'started');}
  onStepEnd(test,result,step){if(!step.error)this.step(result,step,'completed');}
  step(result,step,kind){
    if(!step.title.startsWith('PF_PHASE:'))return;
    const value=step.title.slice(9);
    if(!pfPhases.has(value)&&!(this.mode==='PF03_ONLY'&&['NETWORK_GUARD','OBSERVER_DISPOSE'].includes(value)))return;
    const record=this.steps.get(result)??{started:[],completed:[]};
    if(record[kind].length<24)record[kind].push(value);
    this.steps.set(result,record);
  }
  onError(){this.bad++;}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title,identity=key(project,id);
    if(!pfKeys(this.mode).includes(identity)||this.rows.has(identity)||result.retry!==0){this.bad++;return;}
    const raw=[...(result.annotations??[]),...(test.annotations??[])].find(x=>x.type==='pf-proof')?.description;
    let proof,proofStatus='MISSING';
    if(typeof raw==='string'){
      if(raw.length>20000)proofStatus='LIMIT';
      else try{proof=JSON.parse(raw);proofStatus=proof?.version===repairVersions[project.split('-')[0]]?'OK':'VERSION';}
      catch{proofStatus='PARSE';}
    }
    this.rows.set(identity,{project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      browserVersion:proofStatus==='OK'?proof.version:null,cleanup:typeof proof?.cleanup==='boolean'?proof.cleanup:null,
      phases:this.steps.get(result),guard:proof?.guard===true,errorClass:select(errorClasses,proof?.error),
      proofStatus,metrics:pfMetrics(proof?.metrics),...(this.mode==='PF03_ONLY'?{
        network:pf03Network(proof?.network),lifecycle:pf03Life(proof?.metrics?.lifecycle),
        beforeLeaveLifecycle:pf03Life(proof?.metrics?.beforeLeaveLifecycle),
        beforeLeave:pfMetrics({before:proof?.metrics?.beforeLeave}).before
      }:{})});
  }
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const rows=pfKeys(this.mode).map(identity=>{
      const [project,id]=identity.split(':');
      return this.rows.get(identity)??{project,id,engineStatus:'NOT_REPORTED'};
    });
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify({source:process.env.QA_EXPECTED_REF,
      runnerStatus:select(statuses,result.status),rejected:this.bad,rows,...(this.mode==='PF03_ONLY'?{build:process.env.QA_PF03_BUILD}:{})})+'\n',{mode:0o600});
  }
}

const srMatrix=JSON.parse(readFileSync(new URL('../acceptance/scrollport-retest.json',import.meta.url),'utf8'));
export const srKeys=()=>Object.entries(srMatrix).flatMap(([project,ids])=>ids.map(id=>project+':'+id));
export const srPhases=new Set(['PREVIEW','INITIAL_OPEN','LIBRARY','NAVIGATE','INITIAL','AUTO','MANUAL','RESET','GEOMETRY',
  'RETURN','MANUAL_RETURN','RESIZE','BREAKPOINT_AUTO','DISPOSE','NETWORK_GUARD','CONTEXT_CLOSE','PREVIEW_CLOSE']);
export const srReasons=new Set(['NONE','NO_RANGE','INITIAL_VISIBLE','INPUT_UNAVAILABLE','SENTINEL_UNVERIFIED','MANUAL_PRECONDITION',
  'MANUAL_INPUT_UNVERIFIED','EXHAUSTED','AT_SCROLL_HIT_UNVERIFIED','MOVED_AFTER_AUTO','AFTER_HIT_UNVERIFIED']);
const srEvents=new Set(['SCROLL','WHEEL','TOUCH_START','TOUCH_END','POINTER_DOWN','POINTER_UP','CLICK','PAGE_DOWN','ROWS']);
const srTargets=new Set(['MAIN','DOCUMENT','ACTION','MAIN_DESCENDANT','OTHER']);
const srGeometry=g=>tdFields(g,['w','h','dpr','touch','win','main','range','height','client','clipTop','clipBottom','st','sb','x','y',
  'navTop','docOverflow','mainOverflow','count'],['mobile','top','hidden','hit','navVisible','navHit']);
export function srMetrics(raw){
  const out={};
  for(const name of ['initial','AUTOBefore','AUTOAfter','AUTOPreFocus','AUTOPostFocus','MANUALBefore','MANUALAfter',
    'SECONDBefore','SECONDAfter','resetBefore','resetAfter','GEOMETRYBefore','GEOMETRYAfter',
    'GEOMETRYPreFocus','GEOMETRYPostFocus','leaveBefore','returnAfter','resize0','resize1','AFTER_RESIZEBefore','AFTER_RESIZEAfter']){
    const s=raw?.[name];
    if(!s||typeof s!=='object')continue;
    out[name]={geometry:srGeometry(s.geometry),atScroll:s.atScroll?srGeometry(s.atScroll):null,
      events:Array.isArray(s.events)?s.events.slice(0,60).filter(e=>srEvents.has(e?.kind)&&srTargets.has(e?.target)).map(e=>({
        kind:e.kind,target:e.target,...tdFields(e,['seq','count','win','main','st','sb'],['focus','touch'])
      })):[]};
  }
  for(const name of ['initialRows','autoRows','MANUALInitial','MANUALRows','SECONDInitial','SECONDRows','subsetRows','emptyRows',
    'clearedRows','geometryRows','returnRows','resizeRows0','resizeRows1','resetRows','stableResetRows','breakpointRows'])
    if(raw?.[name])out[name]=tdFields(raw[name],['count'],['exact','unique','hidden','counter']);
  for(const name of ['core','strictOutside','atScrollHit','afterHit','MANUALFocus','SECONDFocus'])
    if(typeof raw?.[name]==='boolean')out[name]=raw[name];
  out.lifecycle=pf03Life(raw?.lifecycle);
  out.reason=select(srReasons,raw?.reason,'NONE');
  return out;
}
export function srTraceValid(metrics){
  if(!metrics||typeof metrics!=='object')return false;
  return Object.values(metrics).filter(value=>value&&typeof value==='object'&&Object.hasOwn(value,'events')).every(sample=>
    Array.isArray(sample.events)&&sample.events.length<=60&&sample.events.every((e,index)=>
      srEvents.has(e?.kind)&&srTargets.has(e?.target)&&e.seq===index+1&&
      ['count','win','main','st','sb'].every(k=>bounded(e[k])!==null)&&
      typeof e.focus==='boolean'&&typeof e.touch==='boolean'));
}
class ScrollportRetestReporter{
  constructor(){this.rows=new Map();this.steps=new WeakMap();this.bad=0;}
  onStepBegin(test,result,step){this.step(result,step,'started');}
  onStepEnd(test,result,step){if(!step.error)this.step(result,step,'completed');}
  step(result,step,kind){
    if(!step.title.startsWith('SR_PHASE:'))return;
    const value=step.title.slice(9);
    if(!srPhases.has(value))return;
    const current=this.steps.get(result)??{started:[],completed:[]};
    if(current[kind].length<24)current[kind].push(value);
    this.steps.set(result,current);
  }
  onError(){this.bad++;}
  onTestEnd(test,result){
    const project=test.parent.project()?.name,id=test.title,identity=key(project,id);
    if(!srKeys().includes(identity)||this.rows.has(identity)||result.retry!==0){this.bad++;return;}
    const raw=[...(result.annotations??[]),...(test.annotations??[])].find(x=>x.type==='sr3-proof')?.description;
    let proof,status='MISSING';
    if(typeof raw==='string'){
      if(raw.length>64000)status='LIMIT';
      else try{proof=JSON.parse(raw);status=proof?.version===repairVersions[project.split('-')[0]]?'OK':'VERSION';}
      catch{status='PARSE';}
    }
    if(status==='OK'&&!srTraceValid(proof?.metrics))status='INVALID_TRACE';
    this.rows.set(identity,{project,id,engineStatus:select(statuses,result.status),elapsed:finite(result.duration,3600000),
      browserVersion:status==='OK'?proof.version:null,cleanup:typeof proof?.cleanup==='boolean'?proof.cleanup:null,
      phases:this.steps.get(result),guard:proof?.guard===true,errorClass:select(errorClasses,proof?.error),
      profile:['LONG','MANUAL_MIXED'].includes(proof?.profile)?proof.profile:null,proofStatus:status,
      network:pf03Network(proof?.network),metrics:srMetrics(proof?.metrics)});
  }
  onEnd(result){
    if(!process.env.QA_REPORT_PATH)return {status:'failed'};
    const rows=srKeys().map(identity=>{
      const [project,id]=identity.split(':');
      return this.rows.get(identity)??{project,id,engineStatus:'NOT_REPORTED'};
    });
    writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify({source:process.env.QA_EXPECTED_REF,
      build:process.env.QA_SR3_BUILD,runnerStatus:select(statuses,result.status),rejected:this.bad,rows})+'\n',{mode:0o600});
  }
}
