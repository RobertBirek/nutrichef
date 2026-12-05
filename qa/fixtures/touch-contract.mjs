// R2A-R3 owner-approved functional touch contract. No production imports.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const fixture=`<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Touch fixture</title><style>body{margin:0}button{position:absolute;left:40px;top:80px;width:220px;height:80px;touch-action:manipulation}</style></head><body><button id="probe" type="button">Tap probe</button><output id="result">0</output><script>
window.probeEvents=[];
const button=document.getElementById('probe');
for(const type of ['touchstart','touchend','pointerdown','pointerup','click']){
 button.addEventListener(type,e=>window.probeEvents.push({type:e.type,trusted:e.isTrusted,pointerType:typeof e.pointerType==='string'?e.pointerType:''}));
}
button.addEventListener('click',()=>{const out=document.getElementById('result');out.textContent=String(Number(out.textContent)+1);});
</script></body></html>`;
export function environment(browser){
 const os=readFileSync('/etc/os-release','utf8');
 return {engine:browser.browserType().name(),version:browser.version(),playwright:require('playwright/package.json').version,platform:process.platform,ubuntu24:/^ID=ubuntu$/m.test(os)&&/^VERSION_ID="?24\.04"?$/m.test(os)};
}
export function trustedTap(events){
 if(!Array.isArray(events)||events.length>50||events.some(e=>!e||e.trusted!==true))return false;
 const required=[['touchstart'],['touchend'],['pointerdown','touch'],['pointerup','touch'],['click']];
 return required.every(([type,pointer])=>events.filter(e=>e.type===type&&(pointer===undefined||e.pointerType===pointer)).length===1)&&events.filter(e=>e.type==='click').length===1;
}
export function touchGate({env,viewport,dpr,uiTouch,on,off}){
 assert.ok(env&&['chromium','webkit'].includes(env.engine)&&env.platform==='linux'&&env.ubuntu24===true&&env.playwright==='1.65.2');
 assert.match(env.version,/^\d+(?:\.\d+){1,3}$/);
 assert.ok(Number.isInteger(uiTouch)&&uiTouch>=0);
 assert.ok(viewport&&Number.isInteger(viewport.width)&&Number.isInteger(viewport.height)&&viewport.width>0&&viewport.height>0&&Number.isFinite(dpr)&&dpr>0);
 function valid(r,enabled){
  const m=r?.metrics;
  return r?.hasTouch===enabled&&r.complete===true&&r.cleanup===true&&r.blocked===0&&m&&
    [m.viewportWidth,m.viewportHeight,m.width,m.height,m.screenWidth,m.screenHeight,m.dpr].join(',')===
    [viewport.width,viewport.height,viewport.width,viewport.height,viewport.width,viewport.height,dpr].join(',')&&
    m.topLevel===true&&m.visualWidth>0&&m.visualHeight>0&&Number.isInteger(m.maxTouchPoints)&&m.maxTouchPoints>=0&&m.coarse===enabled&&m.hoverNone===enabled;
 }
 assert.ok(valid(on,true)&&valid(off,false));
 assert.equal(on.tap,'RESOLVED');
 assert.ok(trustedTap(on.events));
 assert.equal(on.dom,1);
 assert.equal(off.tap,'HAS_TOUCH_REJECTED');
 assert.deepEqual(off.events,[]);
 assert.equal(off.dom,0);
 assert.equal(off.mouseControl,true);
 assert.equal(uiTouch,on.metrics.maxTouchPoints);
 assert.equal(off.metrics.maxTouchPoints,0);
 if(uiTouch>0)return 'POSITIVE';
 // The single approved metadata exception. Never generalize to other engines/versions.
 assert.equal(env.engine,'webkit');
 assert.equal(env.version,'27.2');
 return 'WEBKIT_27_2_METADATA_MISMATCH';
}
export async function probeTouch(browser,{viewport,deviceScaleFactor:dpr}){
 const server=createServer((req,res)=>{
  if(req.headers.host!=='127.0.0.1:'+server.address().port||req.method!=='GET'||req.url!=='/'){res.writeHead(404).end();return;}
  res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"}).end(fixture);
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin='http://127.0.0.1:'+server.address().port;
 async function measure(hasTouch){
  const row={hasTouch,complete:false,cleanup:false,blocked:0,metrics:null,tap:'UNKNOWN',events:[],dom:null,mouseControl:null};
  const context=await browser.newContext({hasTouch,isMobile:true,viewport,screen:viewport,deviceScaleFactor:dpr,locale:'pl-PL',timezoneId:'Europe/Warsaw',serviceWorkers:'block',acceptDownloads:false});
  try{
   await context.route('**/*',async r=>{if(new URL(r.request().url()).origin!==origin){row.blocked++;await r.abort('blockedbyclient');}else await r.continue();});
   const page=await context.newPage();page.setDefaultTimeout(5000);
   await page.goto(origin+'/',{waitUntil:'load',timeout:8000});
   row.metrics=await page.evaluate(()=>({width:innerWidth,height:innerHeight,screenWidth:screen.width,screenHeight:screen.height,visualWidth:visualViewport?.width??null,visualHeight:visualViewport?.height??null,dpr:devicePixelRatio,maxTouchPoints:navigator.maxTouchPoints,coarse:matchMedia('(pointer: coarse)').matches,hoverNone:matchMedia('(hover: none)').matches,topLevel:window===window.top}));
   const vp=page.viewportSize();row.metrics.viewportWidth=vp.width;row.metrics.viewportHeight=vp.height;
   const box=await page.locator('#probe').boundingBox();assert.ok(box&&box.width>0&&box.height>0);
   assert.equal(await page.locator('#result').textContent(),'0');
   const x=box.x+box.width/2,y=box.y+box.height/2;
   try{await page.touchscreen.tap(x,y);row.tap='RESOLVED';}catch(e){row.tap=String(e?.message||'').includes('hasTouch')?'HAS_TOUCH_REJECTED':'OTHER_REJECTION';}
   if(hasTouch&&row.tap==='RESOLVED')await page.waitForFunction(()=>document.querySelector('#result').textContent==='1',null,{timeout:2000});
   const obs=await page.evaluate(()=>({events:window.probeEvents,dom:Number(document.querySelector('#result').textContent)}));
   row.events=obs.events;row.dom=obs.dom;
   if(!hasTouch){
    await page.mouse.click(x,y);
    await page.waitForFunction(n=>Number(document.querySelector('#result').textContent)===n+1,row.dom,{timeout:2000});
    row.mouseControl=Number(await page.locator('#result').textContent())===row.dom+1;
   }
   row.complete=true;
  }finally{await context.close();row.cleanup=true;}
  return row;
 }
 try{return {on:await measure(true),off:await measure(false)};}
 finally{await new Promise((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});}
}
