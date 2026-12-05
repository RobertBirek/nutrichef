import { test, expect } from '@playwright/test';
import { startPreview } from '../fixtures/preview.mjs';
import { request as httpRequest } from 'node:http';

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
  const preview=await startPreview();
  try{
    const viewport=info.project.use.viewport;
    const expectedDpr=info.project.use.deviceScaleFactor;
    const errors=[],badResponses=[],blocked=[];
    page.on('pageerror',()=>errors.push('PAGE_ERROR'));
    page.on('response',r=>{if(r.status()>=400)badResponses.push(r.status());});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==preview.origin){blocked.push('EXTERNAL');await route.abort('blockedbyclient');return;}
      await route.continue();
    });
    expect(await hostProbe(preview.origin)).toBe(403);
    const originProbe=await fetch(preview.origin+'/api/registry',{method:'POST',headers:{Origin:'https://qa-denied.invalid','Content-Type':'application/json'},body:'{}'});
    expect(originProbe.status).toBe(403);
    const registry=await fetch(preview.origin+'/api/registry');
    expect(registry.status).toBe(200);
    const synthetic=await registry.json();
    expect(synthetic.data.products).toHaveLength(0);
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
    await page.goto(preview.origin+'/#pulpit',{waitUntil:'domcontentloaded'});
    await expect(page).toHaveTitle('NutriChef · Planer kuchni');
    await expect(page.locator('html')).toHaveAttribute('lang','pl');
    await expect(page.locator('#status')).toHaveText('Dane zsynchronizowane.');
    await expect(page.locator('#view')).toBeVisible();
    await expect.poll(()=>responses.size).toBe(3);
    const metrics=await page.evaluate(()=>({
      width:innerWidth,height:innerHeight,screenWidth:screen.width,screenHeight:screen.height,
      dpr:devicePixelRatio,topLevel:window===window.top,tz:Intl.DateTimeFormat().resolvedOptions().timeZone,
      lang:navigator.language,visualWidth:visualViewport?.width??null,visualHeight:visualViewport?.height??null,
      touch:navigator.maxTouchPoints
    }));
    expect(page.viewportSize()).toEqual(viewport);
    expect(metrics.width).toBe(viewport.width);
    expect(metrics.height).toBe(viewport.height);
    expect(metrics.screenWidth).toBe(viewport.width);
    expect(metrics.screenHeight).toBe(viewport.height);
    expect(metrics.dpr).toBe(expectedDpr);
    expect(metrics.topLevel).toBe(true);
    expect(metrics.tz).toBe('Europe/Warsaw');
    expect(metrics.lang).toBe('pl-PL');
    expect(metrics.visualWidth).toBeGreaterThan(0);
    expect(metrics.visualHeight).toBeGreaterThan(0);
    if(info.project.use.hasTouch)expect(metrics.touch).toBeGreaterThan(0);
    if(viewport.width>=1000){
      await expect(page.locator('#side-nav')).toBeVisible();
      await expect(page.locator('#bottom-nav')).toBeHidden();
    }else{
      await expect(page.locator('#bottom-nav')).toBeVisible();
      await expect(page.locator('#side-nav')).toBeHidden();
    }
    expect(blocked).toHaveLength(0);
    expect(errors).toHaveLength(0);
    expect(badResponses).toHaveLength(0);
    // Explicit isolated negative probe; .invalid is reserved and never a production origin.
    const rejected=await page.evaluate(async()=>{try{await fetch('https://qa-denied.invalid/r2a');return false;}catch{return true;}});
    expect(rejected).toBe(true);
    expect(blocked).toHaveLength(1);
    expect((await (await fetch(preview.origin+'/__qa_ready')).json()).blockedFetches).toBe(0);
    const version=browser.version();
    expect(version).toMatch(/^\d+(?:\.\d+){1,3}$/);
    info.annotations.push({type:'r2a-metrics',description:JSON.stringify({version,viewport:page.viewportSize(),metrics,networkProbe:true,hostProbe:true,originProbe:true})});
  }finally{await preview.stop();}
});
