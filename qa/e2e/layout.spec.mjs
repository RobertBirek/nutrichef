import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock, warsaw } from '../fixtures/synthetic.mjs';
import { environment, probeTouch, touchGate, trustedTap } from '../fixtures/touch-contract.mjs';

const first=[['pulpit','Pulpit'],['plan','Jadłospis'],['zakupy','Zakupy'],['zapasy','Zapasy']];
const modules=[['przepisy','Książka kucharska'],['prep','Meal prep'],['paragony','Paragony'],['budzet','Budżet'],
  ['monitoring','Monitoring'],['nawodnienie','Nawodnienie'],['leki','Leki i suplementy'],['profil','Profil']];
const overflow=async page=>expect(await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
function scenario(id,run){
  test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,x=>run(page,x,browser,info),{clock}));
}
scenario('F01',async(page,x)=>{
  await expect(page).toHaveTitle(process.env.QA_FORCE_FAILURE==='1'?'QA intentional mismatch':'NutriChef · Planer kuchni');
  await expect(page.locator('html')).toHaveAttribute('lang','pl');
  await expect(page.locator('#view')).toBeVisible();
  expect([...x.successful]).toEqual(expect.arrayContaining(['/api/registry','/api/reservations','/api/weeks/'+warsaw(clock).week]));
});
scenario('F02',async(page,x,browser,info)=>{
  const mobile=info.project.use.hasTouch;
  await expect(page.locator(mobile?'#bottom-nav':'#side-nav')).toBeVisible();
  await expect(page.locator(mobile?'#side-nav':'#bottom-nav')).toBeHidden();
  const week='/api/weeks/'+warsaw(clock).week;
  const before=[await x.api('/api/registry'),await x.api(week)];
  const writes=[];
  if(mobile){
    const viewport=info.project.use.viewport;
    const touch=await page.evaluate(()=>navigator.maxTouchPoints);
    x.marks.metadata=touchGate({env:environment(browser),viewport,dpr:info.project.use.deviceScaleFactor,
      uiTouch:touch,...await probeTouch(browser,info.project.use)});
    if(info.project.name.startsWith('chromium'))expect(touch).toBeGreaterThan(0);
    await page.evaluate(()=>{
      window.qaTap=[];
      for(const type of ['touchstart','touchend','pointerdown','pointerup','click'])
        document.addEventListener(type,event=>{
          if(event.target instanceof Element&&event.target.closest('#bottom-nav a[href="#zakupy"]'))
            window.qaTap.push({type, trusted:event.isTrusted,pointerType:event.pointerType??''});
        },true);
    });
    page.on('request',r=>{if(!['GET','HEAD','OPTIONS'].includes(r.method()))writes.push(r.method());});
  }
  for(const [route,title] of first){
    await x.go(route,title);
    await expect(x.nav().locator('a[href="#'+route+'"]')).toHaveAttribute('aria-current','page');
  }
  if(mobile)expect(trustedTap(await page.evaluate(()=>window.qaTap))).toBe(true);
  expect(writes).toEqual([]);
  expect([await x.api('/api/registry'),await x.api(week)]).toEqual(before);
});
scenario('F03',async(page,x)=>{
  for(const [route,title] of modules){
    await x.go(route,title);
    if(route==='nawodnienie')await expect(page.locator('#hydration-screen').getByRole('heading',{name:'Wpisy'})).toBeVisible();
    if(route==='leki')await expect(page.locator('#medication-screen').getByRole('button',{name:'Dzisiaj',exact:true})).toBeVisible();
    await expect(page.getByRole('dialog')).toBeHidden();
  }
});
scenario('F04',async(page,x,_browser,info)=>{
  const viewport=info.project.use.viewport;
  const metrics=await page.evaluate(()=>({w:innerWidth,h:innerHeight,sw:screen.width,sh:screen.height,dpr:devicePixelRatio,
    top:window===window.top,vw:visualViewport.width,vh:visualViewport.height,tz:Intl.DateTimeFormat().resolvedOptions().timeZone}));
  expect(page.viewportSize()).toEqual(viewport);
  expect([metrics.w,metrics.h,metrics.sw,metrics.sh,metrics.dpr]).toEqual([viewport.width,viewport.height,viewport.width,viewport.height,info.project.use.deviceScaleFactor]);
  expect(metrics.top).toBe(true);expect(metrics.tz).toBe('Europe/Warsaw');
  expect(metrics.vw).toBeGreaterThan(0);expect(metrics.vh).toBeGreaterThan(0);
  for(const [route,title] of first){await x.go(route,title);await overflow(page);}
  const last=page.locator('#content').getByRole('button',{name:'Odśwież'});
  await last.scrollIntoViewIfNeeded();
  expect(await last.evaluate(el=>{
    const r=el.getBoundingClientRect();
    const target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return !!target&&el.contains(target);
  })).toBe(true);
  await x.activate(page.getByRole('button',{name:'Szukaj',exact:true}).filter({visible:true}));
  await expect(page.getByRole('dialog',{name:'Szukaj w planerze'})).toBeVisible();
  await overflow(page);
});
scenario('F05',async(page,x,_browser,info)=>{
  const opener=page.getByRole('button',{name:'Szukaj',exact:true}).filter({visible:true});
  if(info.project.use.hasTouch)await x.activate(opener);
  else {await opener.focus();await page.keyboard.press('Enter');}
  const dialog=page.getByRole('dialog',{name:'Szukaj w planerze'});
  await expect(dialog).toBeVisible();
  await x.activate(dialog.getByRole('button',{name:'Zamknij',exact:true}));
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});
scenario('F06',async(page,x)=>{
  const theme=page.getByRole('button',{name:'Zmień motyw'}).filter({visible:true});
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await x.activate(theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await x.open();
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await x.activate(theme);
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
});
scenario('S01',async(page,x)=>{
  for(const width of [999,1000,1440]){
    await page.setViewportSize({width,height:900});
    await expect(x.nav()).toBeVisible();
    await expect(page.locator(width<1000?'#side-nav':'#bottom-nav')).toBeHidden();
    await x.go('zakupy','Zakupy');await overflow(page);
    await x.go('pulpit','Pulpit');
  }
});
