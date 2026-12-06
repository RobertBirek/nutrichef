export const srProfile=id=>['SP01','SP02','SP07'].includes(id)?'LONG':'MANUAL_MIXED';
export const shortTitles=['Krem z dyni','Kasza z grzybami','Ryż z jabłkiem','Makaron z serem','Zupa z pora','Pieczone buraki'];
const dishes=['Pieczona dynia','Kasza gryczana','Czerwona soczewica','Pieczone ziemniaki','Ryż pełnoziarnisty'];
const sides=['z porem i ziołowym jogurtem','ze szpinakiem i kremowym twarożkiem','z pieczarkami i prażonymi pestkami',
  'z marchewką i sosem koperkowym','z fasolą i chrupiącymi orzechami'];
const longTitle='pieczone warzywa korzeniowe z rozmarynem, kaszą gryczaną, prażonymi pestkami i kremowym sosem jogurtowo-ziołowym podane z chrupiącą sałatką z kapusty i jabłek';
export const seedNames=profile=>Array.from({length:31},(_,i)=>{
  const prefix='QA Scrollport '+(i<8?'Selekcja':'Pozostale')+' '+(i+1)+' – ';
  return prefix+(profile==='LONG'?longTitle:shortTitles[i]??(dishes[i%5]+' '+sides[Math.floor((i-6)/5)]));
});
export function seedContract(profile,recipes){
  const names=seedNames(profile);
  const own=Array.isArray(recipes)?recipes:[];
  const count=term=>own.filter(r=>typeof r?.name==='string'&&r.name.toLowerCase().includes(term)).length;
  return {count:own.length,order:own.every((r,i)=>r?.id==='qa-scroll-'+String(i+1).padStart(2,'0')),
    unique:new Set(own.map(r=>r?.id)).size===own.length,
    names:own.every((r,i)=>r?.name===names[i])&&['LONG','MANUAL_MIXED'].includes(profile),
    lengths:profile==='LONG'||own.every(r=>typeof r?.name==='string'&&r.name.length<=100),
    all:count('qa scrollport'),subset:count('qa scrollport selekcja'),empty:count('sr3 brak dopasowań')};
}

export function startObservation(){
  const state=window.__srState??={installed:0,disposed:0,active:0,maxActive:0,stale:0,missing:0,errors:0};
  window.__sr?.dispose();
  const controller=new AbortController(),list=document.querySelector('#recipe-results');
  let active=true;
  const bump=k=>{state[k]=Math.min(state[k]+1,1000);};
  if(!list){bump('missing');throw new Error('SR3_LIST_MISSING');}
  bump('active');bump('installed');state.maxActive=Math.max(state.active,state.maxActive);
  const events=[];
  let atScroll=null,sequence=0;
  const snapshot=()=>{
    const m=document.querySelector('.main'),nav=document.querySelector('#bottom-nav');
    const more=document.querySelector('#recipe-more button'),doc=document.scrollingElement;
    if(!active||!m||!nav||!more||!doc||document.querySelector('#recipe-results')!==list){
      bump(active?'missing':'stale');throw new Error('SR3_OBSERVATION_TARGET_MISSING');
    }
    const mobile=matchMedia('(width < 1000px)').matches,r=more.getBoundingClientRect(), mr=m.getBoundingClientRect(), n=nav.getBoundingClientRect();
    const cx=r.x+r.width/2,cy=r.y+r.height/2,hit=document.elementFromPoint(cx,cy);
    const navVisible=nav.getClientRects().length>0;
    const navHit=navVisible&&nav.contains(document.elementFromPoint(n.x+n.width/2,n.y+n.height/2));
    return {mobile,w:innerWidth,h:innerHeight,dpr:devicePixelRatio,touch:navigator.maxTouchPoints,top:window===window.top,
      win:scrollY,main:m.scrollTop,range:mobile?m.scrollHeight-m.clientHeight:doc.scrollHeight-doc.clientHeight,
      height:mobile?m.scrollHeight:doc.scrollHeight,client:mobile?m.clientHeight:doc.clientHeight,
      clipTop:mobile?Math.max(0,mr.top):0,clipBottom:mobile?Math.min(innerHeight,mr.bottom,navVisible?n.top:innerHeight):innerHeight,
      st:r.top,sb:r.bottom,x:cx,y:cy,hidden:r.height===0,hit:!!hit&&more.contains(hit), navVisible,navHit,navTop:navVisible?n.top:null,
      docOverflow:doc.scrollWidth-doc.clientWidth,mainOverflow:m.scrollWidth-m.clientWidth,count:list.childElementCount};
  };
  const record=(kind,e)=>{
    if(!active){bump('stale');return;}
    if(e&&!e.isTrusted)return;
    try{
      const s=snapshot();
      const target=e?.target===document?'DOCUMENT':e?.target===document.querySelector('.main')?'MAIN':
        e?.target?.closest?.('#recipe-more')?'ACTION':e?.target?.closest?.('.main')?'MAIN_DESCENDANT':'OTHER';
      if(kind==='SCROLL'&&target===(s.mobile?'MAIN':'DOCUMENT')&&!s.hidden&&s.sb<=s.clipBottom+80&&s.sb>=s.clipTop)
        atScroll=s;
      if(events.length<60)events.push({seq:++sequence,kind,target,count:s.count,win:s.win,main:s.main,st:s.st,sb:s.sb,
        focus:e?.target===document.activeElement&&Boolean(e?.target?.matches?.('#recipe-results button[data-action="recipe"]')),
        touch:e?.pointerType==='touch'});
    }catch(error){bump('errors');throw error;}
  };
  for(const [type,kind] of [['scroll','SCROLL'],['wheel','WHEEL'],['touchstart','TOUCH_START'],['touchend','TOUCH_END'],
    ['pointerdown','POINTER_DOWN'],['pointerup','POINTER_UP'],['click','CLICK'],['keydown','PAGE_DOWN']])
    document.addEventListener(type,e=>{if(type!=='keydown'||e.key==='PageDown')record(kind,e);},{capture:true,signal:controller.signal});
  const observer=new MutationObserver(()=>record('ROWS'));
  observer.observe(list,{childList:true});
  window.__sr={read:()=>({geometry:snapshot(),events,atScroll}),dispose:()=>{
    if(!active)return;
    active=false;controller.abort();observer.disconnect();state.active--;bump('disposed');
  }};
}
