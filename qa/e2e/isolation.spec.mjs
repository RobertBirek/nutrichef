import { test, expect } from '@playwright/test';
import { request } from 'node:http';
import { startPreview, withPreview } from '../fixtures/preview.mjs';
import { clock, warsaw, names } from '../fixtures/synthetic.mjs';
const weekPath='/api/weeks/'+warsaw(clock).week;
function freshContext(browser,info){
  const {viewport,screen,deviceScaleFactor,hasTouch,isMobile}=info.project.use;
  return browser.newContext({viewport,screen,deviceScaleFactor,hasTouch,isMobile,locale:'pl-PL',
    timezoneId:'Europe/Warsaw',serviceWorkers:'block',colorScheme:'light'});
}
const marker='qa-isolation-marker';
const isolate=(id,run)=>test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,
  x=>run(x,page,browser,info),{clock,seeded:true}));
isolate('F10',async(x,page,browser,info)=>{
  expect(await page.evaluate(key=>localStorage.getItem(key),marker)).toBeNull();
  const seeded=await x.api(weekPath);
  expect(seeded.state.items).toHaveLength(1);
  expect(seeded.state.items[0]).toMatchObject({name:names.item,bought:false});
  await page.evaluate(key=>localStorage.setItem(key,'synthetic'),marker);
  await x.go('zakupy','Zakupy');
  const saved=page.waitForResponse(r=>r.ok()&&r.request().method()==='PUT'&&new URL(r.url()).pathname===weekPath);
  await x.activate(page.getByRole('button',{name:'Kupione',exact:true}));
  await saved;
  expect((await x.api(weekPath)).state.items[0].bought).toBe(true);
  const second=await freshContext(browser,info);
  try{
    await withPreview(await second.newPage(),second,browser,info,expect,async y=>{
      expect(y.preview.pid).not.toBe(x.preview.pid);
      expect((await y.api(weekPath)).state.items[0].bought).toBe(false);
      expect(await second.pages()[0].evaluate(key=>localStorage.getItem(key),marker)).toBeNull();
    },{clock,seeded:true});
  }finally{await second.close();}
});
isolate('S02',async(x,page)=>{
  const before=await x.api(weekPath);
  const response=await fetch(x.preview.origin+weekPath,{method:'PUT',headers:{'content-type':'application/json',
    'oai-authenticated-user-id':'qa-fake-owner'},body:JSON.stringify({revision:before.revision,
    state:{...before.state,items:[{name:marker,bought:false}]}})});
  expect(response.status).toBe(200);
  expect((await x.api(weekPath)).state.items[0].name).toBe(marker);
  const b=await startPreview({clock,seeded:true});
  let anonymous;
  try{
    anonymous=await startPreview({clock,noAuth:true});
    expect(b.pid).not.toBe(x.preview.pid);
    const item=await (await fetch(b.origin+weekPath)).json();
    expect(item.state.items[0].name).toBe(names.item);
    expect((await fetch(anonymous.origin+'/api/registry',{headers:{'oai-authenticated-user-id':'spoof'}})).status).toBe(401);
    expect((await fetch(x.preview.origin+'/api/registry',{headers:{'sec-fetch-site':'cross-site'}})).status).toBe(403);
    const rejected=await new Promise((resolve,reject)=>{
      const req=request(x.preview.origin+'/__qa_ready',{headers:{Host:'qa-denied.invalid'},timeout:3000},res=>{
        res.resume();resolve(res.statusCode);
      });
      req.on('timeout',()=>req.destroy(new Error('QA_HOST_TIMEOUT')));req.on('error',reject);req.end();
    });
    expect(rejected).toBe(403);
    await x.open('zakupy');
    await expect(page.getByText(marker,{exact:true})).toBeVisible();
  }finally{await Promise.all([b.stop(),anonymous?.stop()]);}
});
function dates(id,points){
  test(id,async({browser},info)=>{
    for(const [instant,day,week,hour] of points){
      const ctx=await freshContext(browser,info);
      try{
        const page=await ctx.newPage();
        await withPreview(page,ctx,browser,info,expect,async x=>{
          const client=await page.evaluate(()=>({
            day:new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Warsaw',dateStyle:'short'}).format(new Date()),
            hour:new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Warsaw',hour:'2-digit',minute:'2-digit'}).format(new Date())
          }));
          expect(client).toEqual({day,hour});
          const server=await x.api('/__qa_ready');
          expect([server.day,server.week]).toEqual([day,week]);
          expect(x.successful.has('/api/weeks/'+week)).toBe(true);
          await x.go('plan','Jadłospis');
          const pressed=page.getByRole('group',{name:'Dni tygodnia'}).locator('[aria-pressed="true"]');
          await expect(pressed).toHaveAttribute('data-value',String(warsaw(instant).index));
          await expect(page.getByText(names.meal,{exact:false}).first()).toBeVisible();
          expect((await x.api('/api/weeks/'+week)).revision).toBe(1);
        },{clock:instant,seeded:true});
      }finally{await ctx.close();}
    }
  });
}
dates('D01',[
  ['2026-03-29T21:59:00Z','2026-03-29','2026-03-23','23:59'],
  ['2026-03-29T22:00:00Z','2026-03-30','2026-03-30','00:00'],
  ['2026-03-29T00:59:00Z','2026-03-29','2026-03-23','01:59'],
  ['2026-03-29T01:00:00Z','2026-03-29','2026-03-23','03:00']
]);
dates('D02',[
  ['2026-10-25T00:30:00Z','2026-10-25','2026-10-19','02:30'],
  ['2026-10-25T01:30:00Z','2026-10-25','2026-10-19','02:30'],
  ['2026-10-25T22:59:00Z','2026-10-25','2026-10-19','23:59'],
  ['2026-10-25T23:00:00Z','2026-10-26','2026-10-26','00:00']
]);
