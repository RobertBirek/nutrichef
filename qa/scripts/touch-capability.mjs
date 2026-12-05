// R2A-R2: independent diagnostic, not a replacement for the application smoke.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { webkit } from 'playwright';
const html=`<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Touch fixture</title><style>body{margin:0}button{position:absolute;left:40px;top:80px;width:220px;height:80px;touch-action:manipulation}</style></head><body><button id="probe" type="button">Tap probe</button><output id="result">0</output><script>
window.probeEvents=[];
const button=document.getElementById('probe');
for(const type of ['touchstart','touchend','pointerdown','pointerup','click']){
 button.addEventListener(type,e=>window.probeEvents.push({type:e.type,trusted:e.isTrusted,pointerType:typeof e.pointerType==='string'?e.pointerType:''}));
}
button.addEventListener('click',()=>{const out=document.getElementById('result');out.textContent=String(Number(out.textContent)+1);});
</script></body></html>`;
const kinds=['touchstart','touchend','pointerdown','pointerup','click'];
const pointerTypes=['','touch','mouse','pen'];
const bounded=(n,max=10000)=>typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<=max?n:null;
const bool=v=>typeof v==='boolean'?v:null;
const metricKeys=['width','height','screenWidth','screenHeight','visualWidth','visualHeight','dpr','maxTouchPoints'];
const server=createServer((req,res)=>{
 if(req.headers.host!=='127.0.0.1:'+server.address().port||req.method!=='GET'||req.url!=='/'){
  res.writeHead(404).end();return;
 }
 res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"}).end(html);
});
let browser,phase='LISTEN',rows=[],version=null,failed=false;
function emit(name,value){console.log('R2AR2_'+name+'='+value);}
async function measure(hasTouch,origin){
 let context,stage='CONTEXT',row={hasTouch,stage:'CONTEXT',complete:false,metrics:null,tap:'UNKNOWN',events:[],dom:null,mouseControl:null,cleanup:false,blocked:0};
 try{
  context=await browser.newContext({hasTouch,isMobile:true,viewport:{width:390,height:844},screen:{width:390,height:844},deviceScaleFactor:3,locale:'pl-PL',timezoneId:'Europe/Warsaw',serviceWorkers:'block',acceptDownloads:false});
  await context.route('**/*',async r=>{if(new URL(r.request().url()).origin!==origin){row.blocked++;await r.abort('blockedbyclient');}else await r.continue();});
  stage='PAGE';
  const page=await context.newPage();page.setDefaultTimeout(5000);
  await page.goto(origin+'/',{waitUntil:'load',timeout:10000});
  const m=await page.evaluate(()=>({width:innerWidth,height:innerHeight,screenWidth:screen.width,screenHeight:screen.height,visualWidth:visualViewport?.width??null,visualHeight:visualViewport?.height??null,dpr:devicePixelRatio,maxTouchPoints:navigator.maxTouchPoints,coarse:matchMedia('(pointer: coarse)').matches,hoverNone:matchMedia('(hover: none)').matches,topLevel:window===window.top}));
  const vp=page.viewportSize();
  row.metrics={...Object.fromEntries(metricKeys.map(k=>[k,bounded(m[k],k==='dpr'?16:k==='maxTouchPoints'?100:10000)])),viewportWidth:bounded(vp?.width),viewportHeight:bounded(vp?.height),coarse:bool(m.coarse),hoverNone:bool(m.hoverNone),topLevel:bool(m.topLevel)};
  stage='TARGET';
  const button=page.locator('#probe');await button.waitFor({state:'visible'});
  const box=await button.boundingBox();assert.ok(box&&box.width>0&&box.height>0);
  assert.equal(await page.locator('#result').textContent(),'0');
  const x=box.x+box.width/2,y=box.y+box.height/2;
  stage='TAP';
  try{await page.touchscreen.tap(x,y);row.tap='RESOLVED';}
  catch(e){row.tap=String(e?.message||'').includes('hasTouch')?'HAS_TOUCH_REJECTED':'OTHER_REJECTION';}
  stage='OBSERVE';
  // A bounded DOM wait only for enabled touch, never manufacture events.
  if(hasTouch&&row.tap==='RESOLVED'){
   try{await page.waitForFunction(()=>document.querySelector('#result').textContent==='1',null,{timeout:2000});}catch{}
  }
  const obs=await page.evaluate(()=>({events:window.probeEvents,dom:Number(document.querySelector('#result').textContent)}));
  assert.ok(Array.isArray(obs.events)&&obs.events.length<=50);
  row.events=obs.events.map(e=>{assert.ok(kinds.includes(e.type)&&typeof e.trusted==='boolean'&&pointerTypes.includes(e.pointerType));return {type:e.type,trusted:e.trusted,pointerType:e.pointerType};});
  row.dom=bounded(obs.dom,50);
  if(!hasTouch){
   stage='MOUSE_CONTROL';
   await page.mouse.click(x,y);
   await page.waitForFunction(n=>Number(document.querySelector('#result').textContent)===n+1,row.dom,{timeout:2000});
   row.mouseControl=Number(await page.locator('#result').textContent())===row.dom+1;
  }
  row.complete=true;row.stage='COMPLETE';
 }catch{row.stage=stage;failed=true;}
 finally{if(context){try{await context.close();row.cleanup=true;}catch{failed=true;}}}
 return row;
}
try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 phase='LAUNCH';
 browser=await webkit.launch({headless:true,timeout:20000});
 const v=browser.version();assert.match(v,/^\d{1,5}(?:\.\d{1,6}){1,3}$/);version=v;
 const origin='http://127.0.0.1:'+server.address().port;
 phase='CONTEXTS';
 for(const hasTouch of [true,false])rows.push(await measure(hasTouch,origin));
 phase='COMPLETE';
}catch{failed=true;}
finally{
 if(browser){try{await browser.close();}catch{failed=true;}}
 try{await new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});}catch{failed=true;}
}
emit('BROWSER_VERSION',version??'UNKNOWN');
emit('PHASE',phase);
for(const row of rows)emit('OBSERVATION',JSON.stringify(row));
const [on,off]=rows;
const validMetrics=r=>r?.metrics&&[r.metrics.viewportWidth,r.metrics.viewportHeight,r.metrics.width,r.metrics.height,r.metrics.screenWidth,r.metrics.screenHeight,r.metrics.dpr].join(',')==='390,844,390,844,390,844,3'&&r.metrics.topLevel===true&&r.metrics.visualWidth>0&&r.metrics.visualHeight>0&&r.metrics.maxTouchPoints!==null&&r.metrics.coarse!==null&&r.metrics.hoverNone!==null;
const observed=!failed&&rows.length===2&&rows.every(r=>r.complete&&r.cleanup&&r.blocked===0&&validMetrics(r)&&r.dom!==null);
const control=observed&&off.tap==='HAS_TOUCH_REJECTED'&&off.events.length===0&&off.dom===0&&off.mouseControl===true;
const event=(type,pt)=>on?.events.some(e=>e.type===type&&e.trusted&&(pt===undefined||e.pointerType===pt));
const touch=observed&&on.tap==='RESOLVED'&&event('touchstart')&&event('touchend')&&event('pointerdown','touch')&&event('pointerup','touch')&&event('click')&&on.dom===1;
const metadata=observed&&on.metrics.maxTouchPoints>0;
emit('CONTEXTS_OBSERVED',rows.filter(r=>r.complete).length);
emit('NEGATIVE_CONTROL',control?'PASS':'FAIL_OR_UNKNOWN');
emit('TOUCH_FUNCTIONAL',touch?'PASS':observed?'FAIL':'UNKNOWN');
emit('MAX_TOUCH_POINTS_CONTRACT',metadata?'PASS':observed?'FAIL':'UNKNOWN');
emit('DIAGNOSTIC',observed&&control?'PASS':'FAIL_OR_INCOMPLETE');
emit('CONCLUSION',!observed||!control?'INCOMPLETE':touch&&!metadata?'FUNCTIONAL_METADATA_MISMATCH':touch&&metadata?'FUNCTIONAL_AND_METADATA_PASS':'TOUCH_CAPABILITY_NOT_PROVEN');
if(!observed||!control||!touch||!metadata)process.exitCode=1;
