import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

const variant=process.env.QA_SP_VARIANT;
if(!['A','B'].includes(variant))throw new Error('QA_BAD_VARIANT');
const repair=process.env.QA_SP_REPAIR==='1';
const ids=Array.from({length:repair?31:13},(_,i)=>'qa-scroll-'+String(i+1).padStart(2,'0'));
const queryAll='QA Scrollport',querySubset='QA Scrollport Selekcja';
const more=page=>page.locator('#recipe-more').getByRole('button',{name:'Pokaż więcej'});
const query=page=>page.getByRole('searchbox',{name:'Szukaj przepisów'});
const rows=page=>page.locator('#recipe-results > li');
const idList=page=>rows(page).locator('button[data-action="recipe"]').evaluateAll(buttons=>buttons.map(button=>button.dataset.id));
function count(x,phase,list){
  x.observe(phase+'Count',list.length);
  x.observe(phase+'Unique',new Set(list).size===list.length);
}
async function checkRows(page,x,phase,n,total,expected){
  const found=await idList(page);
  count(x,phase,found);
  expect(found).toHaveLength(n);
  expect(new Set(found).size).toBe(n);
  if(expected)expect(found).toEqual(expected.slice(0,n));
  await expect(page.locator('#recipe-count')).toHaveText(n?'Wyświetlono '+n+' z '+total:'');
  if(n<total)await expect(more(page)).toBeVisible();
  else await expect(more(page)).toBeHidden();
}
async function library(x){
  const payload=await x.api('/mcp',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_recipes',arguments:{}}})});
  const built=payload.result.structuredContent.recipes.map(recipe=>recipe.id);
  const registry=await x.api('/api/registry');
  expect(registry.data.recipes.map(recipe=>recipe.id)).toEqual(ids);
  expect(new Set([...ids,...built]).size).toBe(ids.length+built.length);
  x.observe('libraryTotal',ids.length+built.length);
  return [...ids,...built];
}
async function observeInput(page){
  await page.evaluate(()=>{
    const stats={wheel:0,trustedWheel:0,scroll:0,trustedScroll:0,clicks:0,trustedClicks:0,touch:0,clickRows:null,
      wheelTarget:'OTHER',wheelDelta:0,sentinelAtScroll:null,trustedPageDown:0,keyFocus:false};
    window.__qaSP=stats;
    document.addEventListener('keydown',event=>{
      if(event.isTrusted&&event.key==='PageDown'){
        stats.trustedPageDown++;
        stats.keyFocus=event.target===document.activeElement&&event.target instanceof Element&&Boolean(event.target.closest('.main'));
      }
    },true);
    document.addEventListener('wheel',event=>{
      stats.wheel++;
      if(event.isTrusted)stats.trustedWheel++;
      stats.wheelTarget=event.target instanceof Element&&event.target.closest('.main')?'MAIN':'OTHER';
      stats.wheelDelta=event.deltaY;
    },{capture:true,passive:true});
    document.addEventListener('scroll',event=>{
      stats.scroll++;
      if(event.isTrusted)stats.trustedScroll++;
      stats.sentinelAtScroll=document.querySelector('#recipe-more')?.getBoundingClientRect().top??null;
    },{capture:true,passive:true});
    document.addEventListener('touchstart',event=>{
      if(event.isTrusted&&event.target instanceof Element&&event.target.closest('#recipe-more'))stats.touch++;
    },{capture:true,passive:true});
    document.addEventListener('click',event=>{
      if(event.target instanceof Element&&event.target.closest('#recipe-more button')){
        stats.clickRows=document.querySelector('#recipe-results').childElementCount;
        stats.clicks++;if(event.isTrusted)stats.trustedClicks++;
      }
    },true);
  });
}
const inputStats=page=>page.evaluate(()=>({...window.__qaSP}));
async function geometry(page){
  return page.evaluate(()=>{
    const documentScroll=document.scrollingElement,m=document.querySelector('.main');
    const nav=document.querySelector('#bottom-nav'),b=document.querySelector('#recipe-more button');
    const r=b.getBoundingClientRect(), main=m.getBoundingClientRect(), n=nav.getBoundingClientRect();
    const cx=r.x+r.width/2,cy=r.y+r.height/2, hit=document.elementFromPoint(cx,cy);
    const navVisible=nav.getClientRects().length>0;
    const navHit=navVisible?document.elementFromPoint(n.x+n.width/2,n.y+n.height/2):null;
    return {windowY:window.scrollY,mainY:m.scrollTop,documentHeight:documentScroll.scrollHeight,
      documentClient:documentScroll.clientHeight,mainHeight:m.scrollHeight,mainClient:m.clientHeight,
      documentOverflow:documentScroll.scrollWidth-documentScroll.clientWidth,mainOverflow:m.scrollWidth-m.clientWidth,
      width:innerWidth,height:innerHeight,dpr:devicePixelRatio,topLevel:window===window.top,
      mainTop:main.top,mainBottom:main.bottom,sentinelTop:r.top,sentinelBottom:r.bottom,
      navTop:navVisible?n.top:null,navVisible,navHit:!!navHit&&nav.contains(navHit),
      hit:!hit?'NONE':b.contains(hit)?'ACTION':nav.contains(hit)?'NAV':'OTHER'};
  });
}
function noteGeometry(x,before,after,events){
  for(const [key,value] of Object.entries(before))x.observe('before_'+key,value);
  for(const [key,value] of Object.entries(after))x.observe('after_'+key,value);
  for(const [key,value] of Object.entries(events))x.observe(key,value);
  x.observe('deltaWindow',after.windowY-before.windowY);
  x.observe('deltaMain',after.mainY-before.mainY);
  x.observe('scrollTarget',after.mainY!==before.mainY?'MAIN':after.windowY!==before.windowY?'DOCUMENT':'NONE');
}
async function wheelToward(page,before){
  const viewportBottom=Math.min(before.height,before.navTop??before.height,before.mainBottom);
  const y=Math.max(1,Math.floor((Math.max(0,before.mainTop)+viewportBottom)/2));
  await page.mouse.move(Math.floor(before.width/2),y);
  const delta=Math.max(80,Math.ceil(before.sentinelBottom-viewportBottom+32));
  await page.mouse.wheel(0,delta);
}
async function scrollOnce(page,x,before,webkit){
  const cutoff=Math.min(before.height,before.navTop??before.height,before.mainBottom);
  const range=Math.max(before.documentHeight-before.documentClient-before.windowY,
    before.mainHeight-before.mainClient-before.mainY);
  x.observe('preconditionRange',range);
  x.observe('sentinelBeyondViewport',before.sentinelBottom>cutoff);
  expect(range).toBeGreaterThan(0);
  expect(before.sentinelBottom).toBeGreaterThan(cutoff);
  if(webkit){
    await query(page).focus();
    await page.keyboard.press('PageDown');
  }else await wheelToward(page,before);
  await expect.poll(async()=>{
    const [current,events]=await Promise.all([geometry(page),inputStats(page)]);
    return (webkit?events.trustedPageDown===1&&events.keyFocus:events.trustedWheel===1&&events.wheelTarget==='MAIN')&&
      events.trustedScroll>0&&(current.windowY>before.windowY||current.mainY>before.mainY);
  }).toBe(true);
}
async function manual(page,x,_,expected){
  const initial=await idList(page);
  count(x,'before',initial);
  expect(initial).toHaveLength(6);
  await observeInput(page);
  x.observe('inputMode',_?'TAP':'CLICK');
  try{
    await x.activate(more(page));
    await expect(rows(page)).toHaveCount(Math.min(12,expected.length));
  }finally{
    count(x,'after',await idList(page));
    for(const [key,value] of Object.entries(await inputStats(page)))x.observe(key,value);
  }
  const input=await inputStats(page);
  expect(input.clickRows).toBe(6);
  expect(input.trustedClicks).toBe(1);
  expect(input.clicks).toBe(1);
  if(_)expect(input.touch).toBe(1);
  await checkRows(page,x,'after',Math.min(12,expected.length),expected.length,expected);
}
function scenario(id,run){
  test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,async x=>{
    x.observe('variant',variant);
    x.mark('LIBRARY');
    const all=await library(x);
    await x.go('przepisy','Książka kucharska');
    await checkRows(page,x,'initial',6,all.length,all);
    x.mark(id);
    await run(page,x,all,Boolean(info.project.use.hasTouch));
  },{clock,scrollport:variant}));
}
scenario('SP01',async()=>{});
scenario('SP02',async(page,x,all)=>{
  await observeInput(page);
  const webkit=repair&&page.context().browser().browserType().name()==='webkit';
  x.observe('inputMode',webkit?'PAGE_DOWN':'WHEEL');
  const before=await geometry(page);
  count(x,'before',await idList(page));
  try{
    if(repair)await scrollOnce(page,x,before,webkit);
    else{
      await wheelToward(page,before);
      await expect.poll(async()=> (await inputStats(page)).trustedWheel).toBe(1);
    }
    await expect(rows(page)).toHaveCount(12);
  }finally{
    const after=await geometry(page);
    noteGeometry(x,before,after,await inputStats(page));
    count(x,'after',await idList(page));
  }
  const after=await geometry(page), input=await inputStats(page);
  expect(after.windowY>before.windowY||after.mainY>before.mainY).toBe(true);
  expect(input.trustedScroll).toBeGreaterThan(0);
  if(!webkit)expect(input.wheelTarget).toBe('MAIN');
  expect(input.clicks).toBe(0);
  await checkRows(page,x,'after',12,all.length,all);
});
scenario('SP03',async(page,x,all,touch)=>{
  await query(page).fill(queryAll);
  await checkRows(page,x,'filtered',6,ids.length,ids);
  await manual(page,x,touch,ids);
});
scenario('SP04',async(page,x,all,touch)=>{
  await query(page).fill(queryAll);
  await manual(page,x,touch,ids);
  await query(page).fill(querySubset);
  await checkRows(page,x,'reset',6,8,ids.slice(0,8));
  await query(page).fill('unmatchedqaunique');
  await checkRows(page,x,'empty',0,0,[]);
  await expect(page.locator('#recipe-empty')).toBeVisible();
  await query(page).fill('');
  await checkRows(page,x,'cleared',6,all.length,all);
});
scenario('SP05',async(page,x,all, touch)=>{
  // A real manual action makes the desktop two-column list long enough to scroll.
  await manual(page,x,touch,all);
  if(repair){
    count(x,'manual',await idList(page));
    const input=await inputStats(page);
    x.observe('manualTrustedClicks',input.trustedClicks);
    x.observe('manualTouch',input.touch);
  }
  await observeInput(page);
  const webkit=repair&&page.context().browser().browserType().name()==='webkit';
  x.observe('inputMode',webkit?'PAGE_DOWN':'WHEEL');
  const before=await geometry(page);
  try{
    if(repair)await scrollOnce(page,x,before,webkit);
    else{
      await wheelToward(page,before);
      await expect.poll(async()=> (await inputStats(page)).trustedWheel).toBe(1);
    }
    await expect.poll(async()=>{
      const next=await geometry(page);return next.windowY>before.windowY||next.mainY>before.mainY;
    }).toBe(true);
    if(repair){
      await expect.poll(async()=>{
        const current=await geometry(page);
        return (await idList(page)).length===all.length||current.hit==='ACTION';
      }).toBe(true);
      const found=await idList(page);
      x.observe('exhausted',found.length===all.length);
      expect(found.length).toBeLessThan(all.length);
      expect(found).toEqual(all.slice(0,found.length));
      expect((await inputStats(page)).clicks).toBe(0);
    }else await more(page).scrollIntoViewIfNeeded();
  }finally{
    const after=await geometry(page);
    noteGeometry(x,before,after,await inputStats(page));
    count(x,'geometry',await idList(page));
  }
  const after=await geometry(page);
  expect(after.topLevel).toBe(true);
  expect([after.width,after.height,after.dpr]).toEqual([page.viewportSize().width,page.viewportSize().height,touch?(after.width===390?3:2):1]);
  expect(after.documentOverflow).toBeLessThanOrEqual(1);
  expect(after.mainOverflow).toBeLessThanOrEqual(1);
  expect(after.hit).toBe('ACTION');
  expect(after.navVisible).toBe(touch);
  if(touch){
    expect(after.navHit).toBe(true);
    expect(after.sentinelBottom).toBeLessThanOrEqual(after.navTop+1);
  }
});
scenario('SP06',async(page,x,all,touch)=>{
  await query(page).fill(queryAll);
  await manual(page,x,touch,ids);
  const before=await geometry(page);
  x.observe('returnWindowBefore',before.windowY);x.observe('returnMainBefore',before.mainY);
  await x.go('pulpit','Pulpit');
  await x.go('przepisy','Książka kucharska');
  await expect(query(page)).toHaveValue(queryAll);
  await checkRows(page,x,'return',6,ids.length,ids);
  const after=await geometry(page);
  x.observe('returnWindowAfter',after.windowY);x.observe('returnMainAfter',after.mainY);
  await manual(page,x,touch,ids);
});
