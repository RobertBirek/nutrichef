import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

const rows=page=>page.locator('#recipe-results > li');
const action=page=>page.locator('#recipe-more button');
const query=page=>page.getByRole('searchbox',{name:'Szukaj przepisów'});
const ids=page=>rows(page).locator('button[data-action="recipe"]').evaluateAll(buttons=>buttons.map(button=>button.dataset.id));
const phase=(name,fn)=>test.step('PF_PHASE:'+name,fn);

const lifecycleMode=process.env.QA_PF_MODE==='PF03_ONLY';
const lifecycle=page=>page.evaluate(()=>window.__pf03Lifecycle??null);
async function dispose(page){
  if(lifecycleMode)await page.evaluate(()=>window.__td?.dispose?.());
}
async function observe(page){
  await page.evaluate(managed=>{
    const state=managed?(window.__pf03Lifecycle??={installed:0,disposed:0,active:0,maxActive:0,stale:0,missing:0,errors:0}):null;
    const controller=managed?new AbortController():null;
    const listAtInstall=document.querySelector('#recipe-results');
    const sentinelAtInstall=document.querySelector('#recipe-more button');
    let active=true;
    const bump=key=>{state[key]=Math.min(state[key]+1,1000);};
    if(managed){
      if(state.active!==0)throw new Error('PF03_OBSERVER_ALREADY_ACTIVE');
      if(!listAtInstall||!sentinelAtInstall){bump('missing');throw new Error('PF03_OBSERVER_TARGET_MISSING');}
      bump('installed');bump('active');state.maxActive=Math.max(state.maxActive,state.active);
    }
    const capture=()=>{
      const main=document.querySelector('.main'), nav=document.querySelector('#bottom-nav');
      const sentinel=document.querySelector('#recipe-more button');
      const doc=document.scrollingElement, list=document.querySelector('#recipe-results');
      if(managed&&(!active||!main||!nav||!doc||!list||!sentinel||list!==listAtInstall||sentinel!==sentinelAtInstall)){
        bump(active?'missing':'stale');
        throw new Error('PF03_OBSERVER_TARGET_UNAVAILABLE');
      }
      const rect=sentinel.getBoundingClientRect();
      const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
      return {y:window.scrollY,main:main.scrollTop,range:Math.max(doc.scrollHeight-doc.clientHeight,main.scrollHeight-main.clientHeight),
        top:rect.top,bottom:rect.bottom,hidden:rect.height===0,hit:!!hit&&sentinel.contains(hit),
        width:innerWidth,height:innerHeight,dpr:devicePixelRatio,topLevel:window===window.top,nav:nav.getClientRects().length>0,
        overflow:doc.scrollWidth-doc.clientWidth,mainOverflow:main.scrollWidth-main.clientWidth,count:list.childElementCount};
    };
    const proof={clicks:0,wheels:0,keys:0,taps:0,scrolls:0,focus:false,clickRows:null,scrollTop:null,trace:[]};
    const note=(kind)=>{
      if(proof.trace.length>=20)return;
      const s=capture();
      proof.trace.push([kind,s.count,s.y,s.main,s.top,s.hit]);
    };
    const guarded=fn=>managed?event=>{
      if(!active){bump('stale');return;}
      try{fn(event);}catch(error){bump('errors');throw error;}
    }:fn;
    const listen=(name,fn)=>document.addEventListener(name,guarded(fn),managed?{capture:true,signal:controller.signal}:true);
    window.__td={capture,proof};
    listen('scroll',event=>{
      if(!event.isTrusted)return;
      proof.scrolls++;proof.scrollTop=capture().top;note('SCROLL');
    });
    listen('wheel',event=>{if(event.isTrusted){proof.wheels++;note('WHEEL');}});
    listen('keydown',event=>{
      if(event.isTrusted&&event.key==='End'){
        proof.keys++;proof.focus=event.target===document.activeElement&&event.target.matches('#recipe-results button[data-action="recipe"]');
        note('END');
      }
    });
    listen('touchstart',event=>{
      if(event.isTrusted){proof.taps++;note('TOUCH');}
    });
    listen('click',event=>{
      if(event.isTrusted){proof.clicks++;proof.clickRows=capture().count;note('CLICK');}
    });
    const observer=new MutationObserver(guarded(()=>note('ROWS')));
    observer.observe(listAtInstall,{childList:true});
    if(managed)window.__td.dispose=()=>{
      if(!active)return;
      active=false;
      controller.abort();
      observer.disconnect();
      state.active--;bump('disposed');
    };
  },lifecycleMode);
}
const sample=page=>page.evaluate(()=>({geometry:window.__td.capture(),events:window.__td.proof}));
const note=async(page,x,label)=>x.observe(label,await sample(page));
const count=async(page,total,expected)=>{
  await expect(rows(page)).toHaveCount(expected.length);
  expect(await ids(page)).toEqual(expected);
  expect(new Set(expected).size).toBe(expected.length);
  await expect(page.locator('#recipe-count')).toHaveText('Wyświetlono '+expected.length+' z '+total);
};


async function recordRows(page,x,label,expected){
  const found=await ids(page);
  const proof={count:found.length,exact:JSON.stringify(found)===JSON.stringify(expected.slice(0,found.length)),
    unique:new Set(found).size===found.length,hidden:!await action(page).isVisible(),
    counter:await page.locator('#recipe-count').textContent()==='Wyświetlono '+found.length+' z '+expected.length};
  x.observe(label,proof);
  return proof;
}
async function auto(page,x,expected,n,touch,label='auto'){
  await phase(label,async()=>{
    await dispose(page);
    await observe(page);
    const before=await sample(page);
    x.observe(label+'Before',before);
    const g=before.geometry;
    const below=g.bottom>g.height;
    expect(g.count).toBe(6);
    expect(g.range).toBeGreaterThan(0);
    if(label==='auto'&&touch)expect(below).toBe(true);
    const delta=touch?Math.max(80,Math.ceil(g.bottom-g.height+102)):80;
    const direction=g.main>0&&g.top<0?-1:1;
    await page.mouse.move(Math.floor(g.width/2),Math.floor(g.height/2));
    await page.mouse.wheel(0,direction*delta);
    try{
      await count(page,expected.length,expected.slice(0,n));
      const {geometry:a,events:e}=await sample(page);
      expect(e.clicks).toBe(0);
      expect(e.wheels).toBe(1);
      expect(e.scrolls).toBeGreaterThan(0);
      expect(Number.isFinite(e.scrollTop)&&e.scrollTop<=g.height+80).toBe(true);
      expect(touch?a.main!==g.main&&a.y===g.y:a.y>g.y&&a.main===g.main).toBe(true);
      expect(a.overflow).toBeLessThanOrEqual(1);
      expect(a.mainOverflow).toBeLessThanOrEqual(1);
      if(n===expected.length)await expect(action(page)).toBeHidden();
      else await expect(action(page)).toBeVisible();
    }finally{
      await note(page,x,label+'After');
      await recordRows(page,x,label+'Rows',expected);
    }
  });
}
async function recipes(x){
  const own=(await x.api('/api/registry')).data.recipes.map(recipe=>recipe.id);
  expect(own).toEqual(Array.from({length:31},(_,i)=>'qa-scroll-'+String(i+1).padStart(2,'0')));
  const result=await x.api('/mcp',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_recipes',arguments:{}}})});
  const builtin=result.result.structuredContent.recipes.map(recipe=>recipe.id);
  expect(builtin).toHaveLength(5);
  expect(new Set([...own,...builtin]).size).toBe(own.length+builtin.length);
  return {own,all:[...own,...builtin]};
}
function scenario(id,run){
  test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,async x=>{
    const seed=await phase('LIBRARY',()=>recipes(x));
    await phase('NAVIGATE',()=>x.go('przepisy','Książka kucharska'));
    await phase('INITIAL_ROWS',()=>count(page,seed.all.length,seed.all.slice(0,6)));
    await run(page,x,seed,Boolean(info.project.use.hasTouch));
  },{clock,scrollport:'P',pagination:true,phase,pf03:lifecycleMode}));
}
scenario('PF01',(page,x,{all},touch)=>auto(page,x,all,12,touch));
scenario('PF02',async(page,x,{all})=>{
  await phase('MANUAL',async()=>{
    await observe(page);
    const before=await sample(page);
    x.observe('before',before);
    expect(before.geometry.hit).toBe(true);
    expect(before.geometry.count).toBe(6);
    await action(page).click();
    try{
      await count(page,all.length,all.slice(0,12));
      const {geometry:g,events:e}=await sample(page);
      expect(e.clicks).toBe(1);
      expect(e.clickRows).toBe(6);
      expect(e.scrolls).toBe(0);
      expect(g.y).toBe(before.geometry.y);
      expect(g.main).toBe(before.geometry.main);
      const focus=await rows(page).nth(6).locator('button[data-action="recipe"]').evaluate(b=>b===document.activeElement);
      x.observe('focus',focus);
      expect(focus).toBe(true);
    }finally{
      await note(page,x,'activation');
      await recordRows(page,x,'manualRows',all);
    }
  });
});
scenario('PF03',async(page,x,{own,all})=>{
  try{
  await auto(page,x,all,12,true);
  await phase('FILTER',async()=>{
    await note(page,x,'preFocus');
    await query(page).fill('QA Scrollport Selekcja');
    await count(page,8,own.slice(0,6));
    await note(page,x,'postFocus');
  });
  await auto(page,x,own.slice(0,8),8,true,'filtered');
  await phase('RETURN',async()=>{
    await query(page).fill('');
    await count(page,all.length,all.slice(0,6));
    if(lifecycleMode){
      await note(page,x,'beforeLeave');
      await dispose(page);
      x.observe('beforeLeaveLifecycle',await lifecycle(page));
    }
    await x.go('pulpit','Pulpit');
    await x.go('przepisy','Książka kucharska');
    await expect(query(page)).toHaveValue('');
    await count(page,all.length,all.slice(0,6));
  });
  await auto(page,x,all,12,true,'returned');
  }finally{
    if(lifecycleMode)await phase('OBSERVER_DISPOSE',async()=>{
      await dispose(page);
      x.observe('lifecycle',await lifecycle(page));
    });
  }
});
scenario('PF04',async(page,x,{own})=>{
  await phase('QUERY',async()=>{
    await query(page).fill('QA Scrollport');
    await count(page,own.length,own.slice(0,6));
  });
  await observe(page);
  await note(page,x,'before');
  await phase('ACTIVATE',async()=>{
    try{await action(page).tap({timeout:4000});}
    finally{
      await note(page,x,'activation');
      await recordRows(page,x,'manualRows',own);
    }
  });
  await phase('MANUAL',async()=>{
    const s=await sample(page);
    expect(s.events.clicks).toBe(1);
    expect(s.events.clickRows).toBe(6);
    expect(s.events.taps).toBe(1);
    await count(page,own.length,own.slice(0,12));
  });
});
