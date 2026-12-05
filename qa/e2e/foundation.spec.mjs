import { test, expect } from '@playwright/test';
import { startPreview } from '../fixtures/preview.mjs';
import { request as httpRequest } from 'node:http';
import { environment, probeTouch, touchGate, trustedTap } from '../fixtures/touch-contract.mjs';

function hostProbe(origin){
  return new Promise((resolve,reject)=>{
    const req=httpRequest(origin+'/__qa_ready',{headers:{Host:'qa-denied.invalid'},timeout:3000},res=>{
      res.resume();resolve(res.statusCode);
    });
    req.on('timeout',()=>req.destroy(new Error('QA_HOST_TIMEOUT')));
    req.on('error',reject);req.end();
  });
}
test('R2A-SMOKE',async({browser,page,context},info)=>{
  // R2A-R1: observe original checkpoints; no expected value or assertion changed.
  const diag={checkpoint:'ENTRY',lastCompleted:'NONE',failure:'NONE',errorClass:'NONE',cleanup:'NOT_STARTED',version:null,viewport:null,metrics:null};
  const mark=id=>{diag.lastCompleted=diag.checkpoint;diag.checkpoint=id;};
  const classify=e=>e?.name==='TimeoutError'?'TIMEOUT':e?.matcherResult||e?.name==='AssertionError'||String(e?.message||'').includes('expect(')?'ASSERTION':e?.name==='TypeError'?'TYPE_ERROR':'ERROR';
  let preview,primary;
  try{
    diag.version=browser.version();
    mark('PREVIEW_START');
    preview=await startPreview();
    const viewport=info.project.use.viewport;
    const expectedDpr=info.project.use.deviceScaleFactor;
    const errors=[],badResponses=[],blocked=[];
    page.on('pageerror',()=>errors.push('PAGE_ERROR'));
    page.on('response',r=>{if(r.status()>=400)badResponses.push(r.status());});
    mark('ROUTE_SETUP');
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==preview.origin){blocked.push('EXTERNAL');await route.abort('blockedbyclient');return;}
      await route.continue();
    });
    mark('HOST_GUARD');
    expect(await hostProbe(preview.origin)).toBe(403);
    mark('ORIGIN_REQUEST');
    const originProbe=await fetch(preview.origin+'/api/registry',{method:'POST',headers:{Origin:'https://qa-denied.invalid','Content-Type':'application/json'},body:'{}'});
    mark('ORIGIN_GUARD');
    expect(originProbe.status).toBe(403);
    mark('REGISTRY_REQUEST');
    const registry=await fetch(preview.origin+'/api/registry');
    mark('REGISTRY_STATUS');
    expect(registry.status).toBe(200);
    mark('REGISTRY_JSON');
    const synthetic=await registry.json();
    mark('EMPTY_PRODUCTS');
    expect(synthetic.data.products).toHaveLength(0);
    mark('EMPTY_STOCKS');
    expect(synthetic.data.stocks).toHaveLength(0);
    const responses=new Set();
    page.on('response',r=>{
      if(r.ok()&&new URL(r.url()).origin===preview.origin){
        const p=new URL(r.url()).pathname;
        if(p==='/api/registry')responses.add('registry');
        if(/^\/api\/weeks\/\d{4}-\d{2}-\d{2}$/.test(p))responses.add('week');
        if(p==='/api/reservations')responses.add('reservations');
      }
    });
    mark('NAVIGATE');
    await page.goto(preview.origin+'/#pulpit',{waitUntil:'domcontentloaded'});
    mark('TITLE');
    await expect(page).toHaveTitle('NutriChef · Planer kuchni');
    mark('LANG_ATTRIBUTE');
    await expect(page.locator('html')).toHaveAttribute('lang','pl');
    mark('SYNC_STATUS');
    await expect(page.locator('#status')).toHaveText('Dane zsynchronizowane.');
    mark('VIEW_VISIBLE');
    await expect(page.locator('#view')).toBeVisible();
    mark('API_RESPONSES');
    await expect.poll(()=>responses.size).toBe(3);
    mark('MEASURE_VIEWPORT');
    const metrics=await page.evaluate(()=>({
      width:innerWidth,height:innerHeight,screenWidth:screen.width,screenHeight:screen.height,
      dpr:devicePixelRatio,topLevel:window===window.top,tz:Intl.DateTimeFormat().resolvedOptions().timeZone,
      lang:navigator.language,visualWidth:visualViewport?.width??null,visualHeight:visualViewport?.height??null,
      touch:navigator.maxTouchPoints
    }));
    diag.metrics=metrics;
    diag.viewport=page.viewportSize();
    mark('VIEWPORT_CONFIG');
    expect(page.viewportSize()).toEqual(viewport);
    mark('INNER_WIDTH');
    expect(metrics.width).toBe(viewport.width);
    mark('INNER_HEIGHT');
    expect(metrics.height).toBe(viewport.height);
    mark('SCREEN_WIDTH');
    expect(metrics.screenWidth).toBe(viewport.width);
    mark('SCREEN_HEIGHT');
    expect(metrics.screenHeight).toBe(viewport.height);
    mark('DPR');
    expect(metrics.dpr).toBe(expectedDpr);
    mark('TOP_LEVEL');
    expect(metrics.topLevel).toBe(true);
    mark('TIMEZONE');
    expect(metrics.tz).toBe('Europe/Warsaw');
    mark('LANGUAGE');
    expect(metrics.lang).toBe('pl-PL');
    mark('VISUAL_WIDTH');
    expect(metrics.visualWidth).toBeGreaterThan(0);
    mark('VISUAL_HEIGHT');
    expect(metrics.visualHeight).toBeGreaterThan(0);
    mark('TOUCH');
    let touchProof=null;
    if(info.project.use.hasTouch){
      mark('TOUCH_PROBE');
      const env=environment(browser);
      const measured=await probeTouch(browser,info.project.use);
      const metadata=touchGate({env,viewport,dpr:expectedDpr,uiTouch:metrics.touch,...measured});
      if(env.engine==='chromium')expect(metrics.touch).toBeGreaterThan(0);
      touchProof={metadata,positive:true,negative:true,uiTap:false};
    }
    if(viewport.width>=1000){
      mark('DESKTOP_NAV');
      await expect(page.locator('#side-nav')).toBeVisible();
      mark('DESKTOP_BOTTOM_HIDDEN');
      await expect(page.locator('#bottom-nav')).toBeHidden();
    }else{
      mark('MOBILE_NAV');
      await expect(page.locator('#bottom-nav')).toBeVisible();
      mark('MOBILE_SIDE_HIDDEN');
      await expect(page.locator('#side-nav')).toBeHidden();
    }
    if(info.project.use.hasTouch){
      mark('UI_TOUCH_NAV');
      const writes=[];
      page.on('request',r=>{if(new URL(r.url()).origin===preview.origin&&!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push('WRITE');});
      const weekPath=await page.evaluate(()=>performance.getEntriesByType('resource').map(e=>new URL(e.name).pathname).find(p=>/^\/api\/weeks\/\d{4}-\d{2}-\d{2}$/.test(p))||null);
      // The app must have loaded an actual week before testing read-only navigation.
      if(!weekPath)throw new Error('QA_WEEK_PATH_MISSING');
      const getState=async path=>{const r=await fetch(preview.origin+path);if(!r.ok)throw new Error('QA_STATE_READ_FAILED');return r.json();};
      const snapshot=[await getState('/api/registry'),await getState(weekPath)];
      const target=page.locator('#bottom-nav a[href="#zakupy"]');
      await expect(target).toBeVisible();
      await page.evaluate(()=>{
        window.__qaTapEvents=[];
        for(const type of ['touchstart','touchend','pointerdown','pointerup','click']){
          document.addEventListener(type,e=>{
            if(e.target instanceof Element&&e.target.closest('#bottom-nav a[href="#zakupy"]')){
              window.__qaTapEvents.push({type:e.type,trusted:e.isTrusted,pointerType:typeof e.pointerType==='string'?e.pointerType:''});
            }
          },true);
        }
      });
      const box=await target.boundingBox();if(!box||box.width<=0||box.height<=0)throw new Error('QA_NAV_TARGET_MISSING');
      await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
      await expect(page).toHaveURL(/#zakupy$/);
      await expect(page.locator('#view').getByRole('heading',{name:'Zakupy',exact:true})).toBeVisible();
      await expect(target).toHaveAttribute('aria-current','page');
      const events=await page.evaluate(()=>window.__qaTapEvents);
      expect(trustedTap(events)).toBe(true);
      expect(writes).toHaveLength(0);
      expect([await getState('/api/registry'),await getState(weekPath)]).toEqual(snapshot);
      touchProof.uiTap=true;
      diag.touchProof=touchProof;
    }
    mark('NO_UNEXPECTED_NETWORK');
    expect(blocked).toHaveLength(0);
    mark('NO_PAGE_ERRORS');
    expect(errors).toHaveLength(0);
    mark('NO_HTTP_ERRORS');
    expect(badResponses).toHaveLength(0);
    // Explicit isolated negative probe; .invalid is reserved and never a production origin.
    mark('EXTERNAL_PROBE');
    const rejected=await page.evaluate(async()=>{try{await fetch('https://qa-denied.invalid/r2a');return false;}catch{return true;}});
    mark('EXTERNAL_REJECTED');
    expect(rejected).toBe(true);
    mark('EXTERNAL_COUNT');
    expect(blocked).toHaveLength(1);
    mark('SERVER_FETCH_COUNT');
    expect((await (await fetch(preview.origin+'/__qa_ready')).json()).blockedFetches).toBe(0);
    mark('BROWSER_VERSION');
    const version=browser.version();
    mark('VERSION_FORMAT');
    expect(version).toMatch(/^\d+(?:\.\d+){1,3}$/);
    mark('SUCCESS_ANNOTATION');
    info.annotations.push({type:'r2a-metrics',description:JSON.stringify({version,viewport:page.viewportSize(),metrics,networkProbe:true,hostProbe:true,originProbe:true,touchProof})});
    mark('BODY_COMPLETE');
  }catch(error){
    primary=error;diag.failure=diag.checkpoint;diag.errorClass=classify(error);throw error;
  }finally{
    try{
      // Best-effort observation after the original failure, never an assertion replacement.
      if(diag.viewport===null){try{diag.viewport=page.viewportSize();}catch{}}
      if(diag.metrics===null&&!page.isClosed()){
        let timer;
        try{
          diag.metrics=await Promise.race([page.evaluate(()=>({
            width:innerWidth,height:innerHeight,screenWidth:screen.width,screenHeight:screen.height,
            dpr:devicePixelRatio,topLevel:window===window.top,tz:Intl.DateTimeFormat().resolvedOptions().timeZone,
            lang:navigator.language,visualWidth:visualViewport?.width??null,visualHeight:visualViewport?.height??null,
            touch:navigator.maxTouchPoints
          })),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1000);})]);
        }catch{}finally{clearTimeout(timer);}
      }
      if(preview){
        try{await preview.stop();diag.cleanup='PASS';}
        catch(error){diag.cleanup='FAIL';if(!primary){diag.failure='CLEANUP';diag.errorClass=classify(error);throw error;}}
      }
    }finally{
      info.annotations.push({type:'r2a-r1-diagnostic',description:JSON.stringify(diag)});
    }
  }
});
