import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock, names, warsaw } from '../fixtures/synthetic.mjs';
const {week}=warsaw(clock);
const weekPath='/api/weeks/'+week;
const weekResponse=(page,method,ok=true)=>page.waitForResponse(r=>
  new URL(r.url()).pathname===weekPath&&r.request().method()===method&&r.ok()===ok);
function scenario(id,run,options={}){
  test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,x=>run(page,x),
    {clock,seeded:true,...options}));
}
scenario('F07',async(page,x)=>{
  const before=await x.api(weekPath);
  await x.go('plan','Jadłospis');
  await expect(page.getByText(names.meal,{exact:false}).first()).toBeVisible();
  const period=page.getByRole('group',{name:'Wybór tygodnia'});
  const dates=await period.locator('strong').innerText();
  const read=page.waitForResponse(r=>r.ok()&&r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/weeks/2026-03-30');
  await x.activate(period.getByRole('button',{name:'Następny tydzień'}));
  const next=await (await read).json();
  expect(next.revision).toBe(0);
  await expect(period.locator('strong')).not.toHaveText(dates);
  await x.activate(period.getByRole('button',{name:'Poprzedni tydzień'}));
  await expect(period.locator('strong')).toHaveText(dates);
  await expect(page.getByText(names.meal,{exact:false}).first()).toBeVisible();
  expect(await x.api(weekPath)).toEqual(before);
  expect(await x.api('/api/weeks/2026-03-30')).toEqual(next);
});
const shoppingRow=page=>page.locator('li.list-row').filter({hasText:names.item});
async function setBought(page,x,bought){
  const wait=weekResponse(page,'PUT');
  await x.activate(shoppingRow(page).getByRole('button',{name:bought?'Kupione':'Odznacz',exact:true}));
  expect((await wait).status()).toBe(200);
  await expect(page.locator('#status')).toHaveText('Zapisano.');
}
scenario('F08',async(page,x)=>{
  const before=await x.api(weekPath);
  expect(before.state.items).toHaveLength(1);
  expect(before.state.items[0].bought).toBe(false);
  await x.go('zakupy','Zakupy');
  await setBought(page,x,true);
  await x.open('zakupy');
  await expect(shoppingRow(page).getByRole('button',{name:'Odznacz'})).toBeVisible();
  const bought=await x.api(weekPath);
  expect(bought.revision).toBe(before.revision+1);
  expect(bought.state.items).toHaveLength(1);
  expect(bought.state.items[0]).toMatchObject({name:names.item,bought:true});
  await setBought(page,x,false);
  const after=await x.api(weekPath);
  expect(after.revision).toBe(before.revision+2);
  expect(after.state.items).toEqual(before.state.items);
});
scenario('F09',async(page,x)=>{
  await x.go('nawodnienie','Nawodnienie');
  await x.activate(page.getByRole('button',{name:'Dodaj napój'}));
  const dialog=page.getByRole('dialog',{name:'Nowy napój'});
  await dialog.getByLabel('Nazwa własna',{exact:true}).fill(names.drink);
  await dialog.getByLabel('Objętość całkowita (ml)',{exact:true}).fill('200');
  const persisted=page.waitForResponse(async r=>r.ok()&&r.request().method()==='POST'&&
    new URL(r.url()).pathname==='/api/hydration'&&r.request().postDataJSON().tool==='record_beverage_intake');
  await x.activate(dialog.getByRole('button',{name:'Zapisz',exact:true}));
  await persisted;
  await expect(dialog).toBeHidden();
  await x.open('nawodnienie');
  await expect(page.getByText('200 ml wypite',{exact:true})).toBeVisible();
  const get=tool=>x.api('/api/hydration',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({tool,args:{start:warsaw(clock).day,end:warsaw(clock).day}})});
  const result=await get('get_beverage_intake');
  expect(result.entries).toHaveLength(1);
  expect(result.entries[0]).toMatchObject({volume_ml:200,status:'drunk'});
  const report=await get('get_hydration_report');
  expect(report.days[0].drunk_ml).toBe(200);
});
scenario('S03',async(page,x)=>{
  const before=await x.api(weekPath);
  await x.go('zakupy','Zakupy');
  const wait=weekResponse(page,'PUT',false);
  await x.activate(shoppingRow(page).getByRole('button',{name:'Kupione',exact:true}));
  expect((await wait).status()).toBe(503);
  await expect(page.locator('#status')).toHaveText('QA zapis niedostępny');
  expect(await x.api(weekPath)).toEqual(before);
  await expect(shoppingRow(page).getByRole('button',{name:'Kupione',exact:true})).toBeVisible();
  await setBought(page,x,true);
  expect((await x.api(weekPath)).revision).toBe(before.revision+1);
},{failWrite:true});
