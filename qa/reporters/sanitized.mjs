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

export default class SanitizedReporter {
  constructor(){if(process.env.QA_SUITE==='R2B')return new SuiteReporter(process.env.QA_FORCE_FAILURE==='1');this.rows=[];this.bad=false;}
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
