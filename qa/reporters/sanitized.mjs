import { writeFileSync } from 'node:fs';
const allowed=new Set(['chromium-mobile','webkit-mobile','chromium-tablet','chromium-desktop','webkit-desktop','firefox-desktop']);
export default class SanitizedReporter {
  constructor(){this.rows=[];this.bad=false;}
  onTestEnd(test,result){
    const project=test.parent.project()?.name;
    if(!allowed.has(project)||test.title!=='R2A-SMOKE'||this.rows.some(r=>r.project===project)){this.bad=true;return;}
    let metrics=null;
    try{
      const a=result.annotations?.find(a=>a.type==='r2a-metrics')||test.annotations?.find(a=>a.type==='r2a-metrics');
      const p=JSON.parse(a?.description||'null');
      if(p&&/^\d+(?:\.\d+){1,3}$/.test(p.version)&&Number.isInteger(p.viewport?.width)&&Number.isInteger(p.viewport?.height)){
        const m=p.metrics;
        if(m&&['width','height','screenWidth','screenHeight','dpr','visualWidth','visualHeight','touch'].every(k=>Number.isFinite(m[k]))&&m.topLevel===true&&m.tz==='Europe/Warsaw'&&m.lang==='pl-PL'&&p.networkProbe===true&&p.hostProbe===true&&p.originProbe===true){
          metrics={version:p.version,width:m.width,height:m.height,screenWidth:m.screenWidth,screenHeight:m.screenHeight,dpr:m.dpr,touch:m.touch,visualWidth:m.visualWidth,visualHeight:m.visualHeight,topLevel:true,tz:m.tz,lang:m.lang,networkProbe:true,hostProbe:true,originProbe:true};
        }
      }
    }catch{}
    this.rows.push({project,status:result.status==='passed'&&metrics?'PASS':result.status==='skipped'?'SKIP':'FAIL',durationMs:Math.round(result.duration),metrics});
  }
  onError(){this.bad=true;}
  onEnd(result){
    const passed=this.rows.filter(r=>r.status==='PASS').length;
    const ok=!this.bad&&this.rows.length===6&&passed===6&&result.status==='passed';
    const report={schemaVersion:1,suite:'R2A-SMOKE',status:ok?'PASS':'FAIL',expected:6,passed,rows:this.rows};
    if(process.env.QA_REPORT_PATH)writeFileSync(process.env.QA_REPORT_PATH,JSON.stringify(report)+'\n',{mode:0o600});
    return {status:ok?'passed':'failed'};
  }
}
