import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

const rows=page=>page.locator('#recipe-results > li');
const action=page=>page.locator('#recipe-more button');
const query=page=>page.getByRole('searchbox',{name:'Szukaj przepisów'});
const ids=page=>rows(page).locator('button[data-action="recipe"]').evaluateAll(buttons=>buttons.map(button=>button.dataset.id));
const phase=(name,fn)=>test.step('PF_PHASE:'+name,fn);

async function observe(page){
  await page.evaluate(()=>{
    const capture=()=>{
      const main=document.querySelector('.main'), nav=document.querySelector('#bottom-nav');
      const sentinel=document.querySelector('#recipe-more button');
      const rect=sentinel.getBoundingClientRect();
      const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
      const doc=document.scrollingElement, list=document.querySelector('#recipe-results');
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
    window.__td={capture,proof};
    document.addEventListener('scroll',event=>{
      if(!event.isTrusted)return;
      proof.scrolls++;proof.scrollTop=capture().top;note('SCROLL');
    },true);
    document.addEventListener('wheel',event=>{if(event.isTrusted){proof.wheels++;note('WHEEL');}},true);
    document.addEventListener('keydown',event=>{
      if(event.isTrusted&&event.key==='End'){
        proof.keys++;proof.focus=event.target===document.activeElement&&event.target.matches('#recipe-results button[data-action="recipe"]');
        note('END');
      }
    },true);
    document.addEventListener('touchstart',event=>{
      if(event.isTrusted){proof.taps++;note('TOUCH');}
    },true);
    document.addEventListener('click',event=>{
      if(event.isTrusted){proof.clicks++;proof.clickRows=capture().count;note('CLICK');}
    },true);
    new MutationObserver(()=>note('ROWS')).observe(document.querySelector('#recipe-results'),{childList:true});
  });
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
  },{clock,scrollport:'P',pagination:true,phase}));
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
    await x.go('pulpit','Pulpit');
    await x.go('przepisy','Książka kucharska');
    await expect(query(page)).toHaveValue('');
    await count(page,all.length,all.slice(0,6));
  });
  await auto(page,x,all,12,true,'returned');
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
