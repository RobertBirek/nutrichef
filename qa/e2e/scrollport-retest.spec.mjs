import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';
import { trustedTap } from '../fixtures/touch-contract.mjs';
import { seedContract, srProfile, startObservation } from '../fixtures/scrollport-retest-observer.mjs';

const phase=(name,fn)=>test.step('SR_PHASE:'+name,fn);
const query=page=>page.getByRole('searchbox',{name:'Szukaj przepisów'});
const more=page=>page.locator('#recipe-more button');
const rows=page=>page.locator('#recipe-results > li button[data-action="recipe"]');
const read=page=>page.evaluate(()=>window.__sr.read());
const dispose=page=>page.evaluate(()=>window.__sr?.dispose());
const observe=page=>page.evaluate(startObservation);
const note=async(page,x,key)=>x.observe(key,await read(page));
const blocked=(x,reason)=>{x.observe('reason',reason);throw new Error('SR3_'+reason);};

async function expectedLibrary(x,profile){
  const registry=await x.api('/api/registry');
  const own=registry.data.recipes;
  expect(seedContract(profile,own)).toEqual({count:31,order:true,unique:true,names:true,lengths:true,all:31,subset:8,empty:0});
  const payload=await x.api('/mcp',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_recipes',arguments:{}}})});
  const builtin=payload.result.structuredContent.recipes.map(recipe=>recipe.id);
  const ownIds=own.map(r=>r.id), all=[...ownIds,...builtin];
  expect(builtin).toHaveLength(5);
  expect(new Set(all).size).toBe(36);
  return {own:ownIds,all};
}
async function check(page,x,label,expected,n){
  const found=await rows(page).evaluateAll(buttons=>buttons.map(b=>b.dataset.id));
  const evidence={count:found.length,exact:JSON.stringify(found)===JSON.stringify(expected.slice(0,found.length)),
    unique:new Set(found).size===found.length,hidden:!await more(page).isVisible(),
    counter:await page.locator('#recipe-count').textContent()===(n?'Wyświetlono '+n+' z '+expected.length:'')};
  x.observe(label,evidence);
  expect(evidence).toEqual({count:n,exact:true,unique:true,hidden:n===expected.length,counter:true});
}
function viewport(g){
  expect(g.top).toBe(true);
  expect([g.docOverflow,g.mainOverflow]).toEqual([0,0]);
  expect(g.navVisible).toBe(g.mobile);
  if(g.mobile)expect(g.navHit).toBe(true);
}
const inClip=g=>!g.hidden&&g.hit&&g.st>=g.clipTop&&g.sb<=g.clipBottom+1;
function moved(before,after){
  return before.mobile?after.main>before.main&&after.win===before.win:after.win>before.win&&after.main===before.main;
}
async function stable(page,baseline,timeout=2400){
  let prior,frames=0;
  await expect.poll(async()=>{
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>resolve())));
    const g=(await read(page)).geometry;
    const signature=[g.win,g.main,g.count,g.st].join(':');
    frames=prior===signature?frames+1:0;
    prior=signature;
    return frames>=3&&(!baseline||moved(baseline,g)||g.count!==baseline.count);
  },{timeout,intervals:[16,32,48]}).toBe(true);
}
function inputProof(before,after,key){
  const target=before.mobile?'MAIN':'DOCUMENT';
  const input=after.events.filter(e=>key?e.kind==='PAGE_DOWN'&&e.focus:e.kind==='WHEEL'&&['MAIN','MAIN_DESCENDANT'].includes(e.target));
  return input.length>0&&input.length<=(key?4:1)&&moved(before,after.geometry)&&
    after.events.some(e=>e.kind==='SCROLL'&&e.target===target&&
      (before.mobile?e.main>before.main:e.win>before.win))&&!after.events.some(e=>e.kind==='CLICK');
}
async function scroll(page,x,label,{keyboard=false,start=6,strictOutside=false,geometry=false}={}){
  if(keyboard){
    await note(page,x,label+'PreFocus');
    const button=rows(page).first();
    await expect(button).toBeInViewport();
    await button.focus();
    await stable(page);
    await note(page,x,label+'PostFocus');
  }
  await observe(page);
  const initial=await read(page),g=initial.geometry;
  x.observe(label+'Before',initial);
  const outside=g.sb>g.clipBottom;
  if(label==='AUTO'||label==='GEOMETRY')x.observe('strictOutside',outside);
  expect(g.count).toBe(start);
  viewport(g);
  if(g.range<=0)blocked(x,'NO_RANGE');
  if(strictOutside&&!outside&&g.mobile)blocked(x,'INITIAL_VISIBLE');
  if(keyboard){
    for(let i=0;i<4;i++){
      const before=(await read(page)).geometry;
      await page.keyboard.press('PageDown');
      try{await stable(page,before,1100);}catch(error){
        if(!error?.matcherResult)throw error;
        break;
      }
      const after=await read(page);
      if(after.geometry.count!==start||after.atScroll)break;
    }
  }else{
    const delta=Math.max(80,Math.ceil(g.sb-g.clipBottom+32));
    await page.mouse.move(Math.floor(g.w/2),Math.floor((g.clipTop+g.clipBottom)/2));
    await page.mouse.wheel(0,delta);
    try{await stable(page,g);}catch(error){
      if(!error?.matcherResult)throw error;
    }
  }
  const after=await read(page);
  x.observe(label+'After',after);
  if(!inputProof(g,after,keyboard))blocked(x,'INPUT_UNAVAILABLE');
  if(!after.atScroll)blocked(x,'SENTINEL_UNVERIFIED');
  viewport(after.geometry);
  if(geometry){
    x.observe('atScrollHit',inClip(after.atScroll));
    x.observe('afterHit',inClip(after.geometry));
  }
  return {after,outside};
}
async function manual(page,x,label,expected,touch){
  await observe(page);
  const before=await read(page),g=before.geometry;
  x.observe(label+'Before',before);
  await check(page,x,label+'Initial',expected,6);
  viewport(g);
  if(!inClip(g))blocked(x,'MANUAL_PRECONDITION');
  if(touch)await page.touchscreen.tap(g.x,g.y);
  else await page.mouse.click(g.x,g.y);
  try{await expect(rows(page)).toHaveCount(12,{timeout:3500});}
  finally{await note(page,x,label+'After');}
  const after=await read(page);
  const action=after.events.filter(e=>e.target==='ACTION');
  const clicks=after.events.filter(e=>e.kind==='CLICK');
  if(clicks.length!==1||clicks[0].target!=='ACTION'||clicks[0].count!==6)blocked(x,'MANUAL_INPUT_UNVERIFIED');
  if(touch){
    const type={TOUCH_START:'touchstart',TOUCH_END:'touchend',POINTER_DOWN:'pointerdown',POINTER_UP:'pointerup',CLICK:'click'};
    expect(trustedTap(action.filter(e=>type[e.kind]).map(e=>({type:type[e.kind],trusted:true,pointerType:e.touch?'touch':''})))).toBe(true);
  }
  expect(after.geometry.win).toBe(g.win);
  expect(after.geometry.main).toBe(g.main);
  const focus=await rows(page).nth(6).evaluate(b=>b===document.activeElement);
  x.observe(label+'Focus',focus);
  expect(focus).toBe(true);
  await check(page,x,label+'Rows',expected,12);
}
function scenario(id,run){
  const profile=srProfile(id);
  test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,async x=>{
    try{
      const data=await phase('LIBRARY',()=>expectedLibrary(x,profile));
      await phase('NAVIGATE',()=>x.go('przepisy','Książka kucharska'));
      await phase('INITIAL',async()=>{
        await observe(page);
        await check(page,x,'initialRows',data.all,6);
        const initial=await read(page);
        x.observe('initial',initial);
        const vp=info.project.use.viewport;
        expect([initial.geometry.w,initial.geometry.h,initial.geometry.dpr]).toEqual([vp.width,vp.height,info.project.use.deviceScaleFactor]);
        viewport(initial.geometry);
      });
      await run(page,x,data,{touch:!!info.project.use.hasTouch,keyboard:info.project.use.browserName==='webkit'});
    }finally{
      await phase('DISPOSE',async()=>{
        await dispose(page);
        x.observe('lifecycle',await page.evaluate(()=>window.__srState??null));
      });
    }
  },{clock,scrollport:'P',srProfile:profile,sr3:true,phase}));
}
scenario('SP01',async()=>{});
scenario('SP02',(page,x,{all},{keyboard})=>phase('AUTO',async()=>{
  const {outside}=await scroll(page,x,'AUTO',{keyboard,strictOutside:true});
  await check(page,x,'autoRows',all,12);
  x.observe('core',true);
  if(!outside)blocked(x,'INITIAL_VISIBLE');
}));
scenario('SP03',(page,x,{own},{touch})=>phase('MANUAL',async()=>{
  await query(page).fill('QA Scrollport');
  await manual(page,x,'MANUAL',own,touch);
}));
scenario('SP04',async(page,x,{own,all},{touch})=>{
  await phase('MANUAL',async()=>{await query(page).fill('QA Scrollport');await manual(page,x,'MANUAL',own,touch);});
  await phase('RESET',async()=>{
    await note(page,x,'resetBefore');
    await query(page).fill('QA Scrollport Selekcja');
    await check(page,x,'subsetRows',own.slice(0,8),6);
    await note(page,x,'resetAfter');
    await query(page).fill('SR3 brak dopasowań');
    await check(page,x,'emptyRows',[],0);
    await expect(page.locator('#recipe-empty')).toBeVisible();
    await query(page).fill('');
    await check(page,x,'clearedRows',all,6);
  });
});
scenario('SP05',async(page,x,{all},{touch,keyboard})=>{
  await phase('MANUAL',()=>manual(page,x,'MANUAL',all,touch));
  await phase('GEOMETRY',async()=>{
    const {after,outside}=await scroll(page,x,'GEOMETRY',{keyboard,start:12,strictOutside:true,geometry:true});
    const n=after.geometry.count;
    await check(page,x,'geometryRows',all,n);
    if(!outside)blocked(x,'INITIAL_VISIBLE');
    if(n===all.length)blocked(x,'EXHAUSTED');
    if(!inClip(after.atScroll))blocked(x,'AT_SCROLL_HIT_UNVERIFIED');
    if(!inClip(after.geometry))blocked(x,n>12?'MOVED_AFTER_AUTO':'AFTER_HIT_UNVERIFIED');
  });
});
scenario('SP06',async(page,x,{own},{touch})=>{
  await phase('MANUAL',async()=>{await query(page).fill('QA Scrollport');await manual(page,x,'MANUAL',own,touch);});
  await phase('RETURN',async()=>{
    await note(page,x,'leaveBefore');
    await dispose(page);
    await x.go('pulpit','Pulpit');
    await x.go('przepisy','Książka kucharska');
    await observe(page);
    await note(page,x,'returnAfter');
    await expect(query(page)).toHaveValue('QA Scrollport');
    await check(page,x,'returnRows',own,6);
  });
  await phase('MANUAL_RETURN',()=>manual(page,x,'SECOND',own,touch));
});
scenario('SP07',async(page,x,{own,all})=>{
  await phase('AUTO',async()=>{
    await scroll(page,x,'AUTO');
    await check(page,x,'autoRows',all,12);
  });
  await phase('RESIZE',async()=>{
    const g=(await read(page)).geometry;
    const widths=g.mobile?[999,1000]:[1000,999];
    for(const [i,width] of widths.entries()){
      await observe(page);
      await page.setViewportSize({width,height:g.h});
      await expect.poll(async()=>(await read(page)).geometry.w).toBe(width);
      await stable(page);
      const current=await read(page);
      x.observe('resize'+i,current);
      expect(current.geometry.mobile).toBe(width<1000);
      expect(current.geometry.dpr).toBe(g.dpr);
      viewport(current.geometry);
      expect(current.geometry.count).toBeGreaterThanOrEqual(12);
      await check(page,x,'resizeRows'+i,all,current.geometry.count);
      await expect(query(page)).toHaveValue('');
    }
  });
  await phase('BREAKPOINT_AUTO',async()=>{
    await query(page).fill('QA Scrollport');
    await check(page,x,'resetRows',own,6);
    await stable(page);
    await check(page,x,'stableResetRows',own,6);
    await scroll(page,x,'AFTER_RESIZE');
    await check(page,x,'breakpointRows',own,12);
  });
});
