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
  x.mark(bought?'SHOP_ACTIVATE':'SHOP_REVERSE_ACTIVATE');
  const wait=weekResponse(page,'PUT');
  await x.activate(shoppingRow(page).getByRole('button',{name:bought?'Kupione':'Odznacz',exact:true}));
  x.mark(bought?'SHOP_PUT_RESPONSE':'SHOP_REVERSE_RESPONSE');
  const response=await wait;
  x.observe(bought?'shopStatus':'shopReverseStatus',response.status());
  expect(response.status()).toBe(200);
  x.mark(bought?'SHOP_SAVED_ASSERT':'SHOP_REVERSE_SAVED_ASSERT');
  await expect(page.locator('#status')).toHaveText('Zapisano.');
}
scenario('F08',async(page,x)=>{
  x.mark('SHOP_BEFORE');
  const before=await x.api(weekPath);
  x.observe('beforeRevision',before.revision);
  expect(before.state.items).toHaveLength(1);
  expect(before.state.items[0].bought).toBe(false);
  x.mark('SHOP_NAV');
  await x.go('zakupy','Zakupy');
  await setBought(page,x,true);
  try{
    await x.reloadAndSync('zakupy',weekPath);
    x.mark('SHOP_UI_ASSERT');
    await expect(shoppingRow(page).getByRole('button',{name:'Odznacz'})).toBeVisible();
  }finally{
    if(x.diagnostic){
      const db=await x.api(weekPath).catch(()=>null);
      if(db){
        x.observe('shopReadRevision',db.revision);
        x.observe('shopReadCount',db.state.items.length);
        x.observe('shopReadBought',db.state.items[0]?.bought===true);
      }
      const visible=await shoppingRow(page).getByRole('button',{name:'Odznacz'}).isVisible().catch(()=>null);
      x.observe('shopVisible',visible);
    }
  }
  x.mark('SHOP_REVISION_ASSERT');
  const bought=await x.api(weekPath);
  expect(bought.revision).toBe(before.revision+1);
  x.mark('SHOP_COUNT_ASSERT');
  expect(bought.state.items).toHaveLength(1);
  x.mark('SHOP_ITEM_ASSERT');
  expect(bought.state.items[0]).toMatchObject({name:names.item,bought:true});
  await setBought(page,x,false);
  x.mark('SHOP_REVERSE_REVISION');
  const after=await x.api(weekPath);
  expect(after.revision).toBe(before.revision+2);
  x.mark('SHOP_REVERSE_STATE');
  expect(after.state.items).toEqual(before.state.items);
});
scenario('F09',async(page,x)=>{
  x.mark('DRINK_NAV');
  await x.go('nawodnienie','Nawodnienie');
  x.mark('DRINK_OPEN_FORM');
  await x.activate(page.getByRole('button',{name:'Dodaj napój'}));
  const dialog=page.getByRole('dialog',{name:'Nowy napój'});
  x.mark('DRINK_FILL_NAME');
  await dialog.getByLabel('Nazwa własna',{exact:true}).fill(names.drink);
  x.mark('DRINK_FILL_VOLUME');
  await dialog.getByLabel('Objętość całkowita (ml)',{exact:true}).fill('200');
  const persisted=page.waitForResponse(async r=>r.ok()&&r.request().method()==='POST'&&
    new URL(r.url()).pathname==='/api/hydration'&&r.request().postDataJSON().tool==='record_beverage_intake');
  x.mark('DRINK_ACTIVATE');
  await x.activate(dialog.getByRole('button',{name:'Zapisz',exact:true}));
  x.mark('DRINK_POST_RESPONSE');
  const response=await persisted;
  x.observe('drinkStatus',response.status());
  x.mark('DRINK_DIALOG_ASSERT');
  await expect(dialog).toBeHidden();
  const get=tool=>x.api('/api/hydration',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({tool,args:{start:warsaw(clock).day,end:warsaw(clock).day}})});
  try{
    await x.reloadAndSync('nawodnienie',weekPath);
    x.mark('DRINK_UI_ASSERT');
    await expect(page.getByText('200 ml wypite',{exact:true})).toBeVisible();
  }finally{
    if(x.diagnostic){
      const row=await get('get_beverage_intake').catch(()=>null);
      if(row){
        x.observe('drinkRevision',row.revision);
        x.observe('drinkCount',row.entries.length);
        x.observe('drinkVolume',row.entries[0]?.volume_ml);
      }
      const report=await get('get_hydration_report').catch(()=>null);
      if(report)x.observe('drinkBalance',report.days[0]?.drunk_ml);
      x.observe('drinkVisible',await page.getByText('200 ml wypite',{exact:true}).isVisible().catch(()=>null));
      x.observe('drinkDialogVisible',await dialog.isVisible().catch(()=>null));
    }
  }
  x.mark('DRINK_COUNT_ASSERT');
  const result=await get('get_beverage_intake');
  expect(result.entries).toHaveLength(1);
  x.mark('DRINK_VOLUME_ASSERT');
  expect(result.entries[0]).toMatchObject({volume_ml:200,status:'drunk'});
  x.mark('DRINK_BALANCE_ASSERT');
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
