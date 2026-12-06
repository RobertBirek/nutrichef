import { test, expect } from '@playwright/test';
import { withPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

const variant=process.env.QA_SP_VARIANT;
const rows=page=>page.locator('#recipe-results > li');
const action=page=>page.locator('#recipe-more button');
const query=page=>page.getByRole('searchbox',{name:'Szukaj przepisów'});
const ids=page=>rows(page).locator('button[data-action="recipe"]').evaluateAll(buttons=>buttons.map(button=>button.dataset.id));
const phase=(name,fn)=>test.step('TD_PHASE:'+name,fn);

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

async function manual(page,x,touch,expected){
  await phase('PRE_ACTION',async()=>{
    await expect(action(page)).toBeVisible();
    await note(page,x,'before');
    expect((await sample(page)).events.clicks).toBe(0);
  });
  await phase('ACTIVATE',async()=>{
    try{
      if(touch)await action(page).tap({timeout:4000});
      else await action(page).click({timeout:4000});
    }finally{await note(page,x,'activation');}
  });
  await phase('MANUAL_ASSERT',async()=>{
    const {events}=await sample(page);
    expect(events.clicks).toBe(1);
    expect(events.clickRows).toBe(6);
    if(touch)expect(events.taps).toBeGreaterThan(0);
    await count(page,expected.length,expected.slice(0,12));
  });
}

function diagnostic(id,run){
  test(id,async({page,context,browser},info)=>withPreview(page,context,browser,info,expect,async x=>{
    const own=await phase('LIBRARY',async()=>{
      const {data}=await x.api('/api/registry');
      const result=data.recipes.map(recipe=>recipe.id);
      expect(result).toEqual(Array.from({length:31},(_,i)=>'qa-scroll-'+String(i+1).padStart(2,'0')));
      return result;
    });
    const builtin=await phase('BUILTIN',async()=>{
      const payload=await x.api('/mcp',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_recipes',arguments:{}}})});
      return payload.result.structuredContent.recipes.map(recipe=>recipe.id);
    });
    await phase('NAVIGATE',()=>x.go('przepisy','Książka kucharska'));
    if(id==='TD01')await phase('QUERY',()=>query(page).fill('QA Scrollport'));
    const expected=id==='TD01'?own:[...own,...builtin];
    await phase('INITIAL_ROWS',()=>count(page,expected.length,expected.slice(0,6)));
    await observe(page);
    await run(page,x,expected,Boolean(info.project.use.hasTouch));
  },{clock,scrollport:variant,targeted:true,phase}));
}
diagnostic('TD01',(page,x,expected,touch)=>manual(page,x,touch,expected));
async function useInput(page,x,mode){
  const before=await sample(page);
  x.observe('beforeScroll',before);
  expect(before.geometry.range).toBeGreaterThan(0);
  if(mode==='END')await page.keyboard.press('End');
  else {
    await page.mouse.move(Math.floor(before.geometry.width/2),Math.floor(before.geometry.height/2));
    await page.mouse.wheel(0,mode==='DESKTOP_GEOMETRY'?330:80);
  }
  try{
    await expect.poll(async()=>{
      const {geometry:g,events:e}=await sample(page);
      const trusted=mode==='END'?e.keys===1&&e.focus:e.wheels===1;
      return trusted&&e.scrolls>before.events.scrolls&&(g.y>before.geometry.y||g.main>before.geometry.main);
    },{timeout:3500}).toBe(true);
  }finally{await note(page,x,'afterInput');}
}
async function auto(page,x,expected,mode){
  await phase('INPUT',()=>useInput(page,x,mode));
  await phase('AUTO_ASSERT',async()=>{
    try{
      const {geometry:g,events:e}=await sample(page);
      expect(e.clicks).toBe(0);
      expect(e.scrollTop).not.toBeNull();
      expect(e.scrollTop).toBeLessThanOrEqual(g.height+80);
      await count(page,expected.length,expected.slice(0,12));
    }finally{await note(page,x,'final');}
  });
}
diagnostic('TD02',async(page,x,expected)=>{
  await phase('FOCUS',async()=>{
    await note(page,x,'preFocus');
    await rows(page).first().locator('button[data-action="recipe"]').focus();
    await note(page,x,'postFocus');
  });
  await auto(page,x,expected,'END');
});
diagnostic('TD03',(page,x,expected)=>auto(page,x,expected,'WHEEL'));
diagnostic('TD04',async(page,x,expected)=>{
  await manual(page,x,false,expected);
  const target=rows(page).nth(4).locator('button[data-action="recipe"]');
  await phase('INPUT',()=>useInput(page,x,'DESKTOP_GEOMETRY'));
  await phase('GEOMETRY',async()=>{
    const {geometry:g,events:e}=await sample(page);
    const stable=await target.evaluate(button=>{
      const r=button.getBoundingClientRect();
      const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      return !!hit&&button.contains(hit);
    });
    x.observe('stableHit',stable);
    await note(page,x,'final');
    expect(e.clicks).toBe(1);
    expect([g.width,g.height,g.dpr,g.topLevel,g.nav]).toEqual([1440,900,1,true,false]);
    expect(g.overflow).toBeLessThanOrEqual(1);
    expect(g.mainOverflow).toBeLessThanOrEqual(1);
    await count(page,expected.length,expected.slice(0,g.count));
    expect(stable).toBe(true);
  });
});
