import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const script=fileURLToPath(new URL('../preview/server.mjs',import.meta.url));
export function scrollportArgs(scrollport,env=process.env){
  if(!scrollport)return [];
  return ['--scrollport='+scrollport,...(env.QA_SP_REPAIR==='1'||env.QA_SP_TARGETED==='1'||scrollport==='P'?['--scrollport-repair']:[])];
}
export async function startPreview({noAuth=false,seeded=false,clock,failWrite=false,scrollport,srProfile}={}){
  const child=fork(script,[...(noAuth?['--no-auth']:[]),...(seeded?['--seed']:[]),...(clock?['--clock='+clock]:[]),...(failWrite?['--fail-week-write']:[]),...scrollportArgs(scrollport),...(srProfile?['--sr3-profile='+srProfile]:[])],{
    stdio:['ignore','ignore','ignore','ipc'],
    env:{PATH:process.env.PATH||'',HOME:process.env.HOME||'',TZ:'Europe/Warsaw',NODE_NO_WARNINGS:'1'}
  });
  const exited=once(child,'exit');
  let done=false;
  async function stop(){
    if(done)return;done=true;
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');
    const status=await Promise.race([exited.then(()=>true),delay(3000, false)]);
    if(!status){child.kill('SIGKILL');await Promise.race([exited,delay(3000)]);}
    if(child.exitCode===null&&child.signalCode===null)throw new Error('QA_CLEANUP_FAILED');
  }
  try{
    let timer;
    const port=await new Promise((resolve,reject)=>{
      timer=setTimeout(()=>reject(new Error('QA_START_TIMEOUT')),15000);
      child.once('error',()=>reject(new Error('QA_START_ERROR')));
      child.once('exit',()=>reject(new Error('QA_START_EXIT')));
      child.once('message',m=>{
        if(m?.type==='ready'&&Number.isInteger(m.port)&&m.port>0&&m.port<=65535)resolve(m.port);
        else reject(new Error('QA_BAD_HANDSHAKE'));
      });
    }).finally(()=>clearTimeout(timer));
    const origin='http://127.0.0.1:'+port;
    const r=await fetch(origin+'/__qa_ready',{signal:AbortSignal.timeout(3000)});
    if(!r.ok||!(await r.json()).ready)throw new Error('QA_READINESS_FAILED');
    return {origin,pid:child.pid,stop};
  }catch(e){await stop();throw e;}
}

export async function withPreview(page, context, browser, info, expect, run, options={}){
  const marks={version:browser.version(),cleanup:false,check:'START',metadata:'NOT_APPLICABLE'};
  const reloadSuite=process.env.QA_RELOAD_SUITE==='1';
  const mobileFix=process.env.QA_UI_FIX==='1';
  const sp=options.scrollport;
  const diagnostic=process.env.QA_DIAGNOSTIC==='1'||reloadSuite||mobileFix||Boolean(sp);
  const proof={checkpoint:'PREVIEW_START',lastCompleted:'NONE',error:'NONE',observations:{}};
  const mark=checkpoint=>{
    if(diagnostic){proof.lastCompleted=proof.checkpoint;proof.checkpoint=checkpoint;}
  };
  const observe=(key,value)=>{if(diagnostic)proof.observations[key]=value;};
  let preview;
  const unexpected=[];
  const blocked=[];
  const guard={firstFailedGuard:'UNKNOWN',server:null,client:0,page:0,http:0};
  const updateGuard=()=>{
    guard.client=blocked.length;
    guard.page=unexpected.filter(value=>value==='PAGE').length;
    guard.http=unexpected.filter(value=>value==='HTTP').length;
  };
  try{
    preview=options.phase?await options.phase('PREVIEW',()=>startPreview(options)):await startPreview(options);
    if(options.clock)await page.clock.setFixedTime(new Date(options.clock));
    let expectedFailure=Boolean(options.failWrite);
    await context.route('**/*',async route=>{
      if(new URL(route.request().url()).origin!==preview.origin){
        blocked.push(true);await route.abort();return;
      }
      await route.continue();
    });
    page.on('pageerror',()=>unexpected.push('PAGE'));
    page.on('response',response=>{
      if(response.status()<400)return;
      if(expectedFailure&&response.status()===503&&response.request().method()==='PUT'&&
        new URL(response.url()).pathname.startsWith('/api/weeks/')){expectedFailure=false;return;}
      unexpected.push('HTTP');
    });
    const successful=new Set();
    page.on('response',r=>{
      if(r.ok()&&r.request().method()==='GET')successful.add(new URL(r.url()).pathname);
    });
    const api=async(path,init)=>{
      const r=await fetch(preview.origin+path,{...init,signal:AbortSignal.timeout(5000)});
      expect(r.ok).toBe(true);return r.json();
    };
    const activate=async locator=>{
      await expect(locator).toBeVisible();
      if(info.project.use.hasTouch)await locator.tap();
      else await locator.click();
    };
    const open=async(route='pulpit')=>{
      if(!diagnostic || route==='pulpit'){
        await page.goto(preview.origin+'/#'+route,{waitUntil:'domcontentloaded'});
        await expect(page.locator('#status')).toHaveText('Dane zsynchronizowane.');
        return;
      }
      const state=()=>page.evaluate(()=>{
        const value=document.querySelector('#status')?.textContent;
        const status={'Dane zsynchronizowane.':'SYNC','Zapisano.':'SAVED',
          'Zapisano zmianę nawodnienia.':'HYDRATION_SAVED','Zapisuję…':'SAVING'}[value]??'OTHER';
        return {stamp:performance.timeOrigin,status};
      });
      const before=await state();
      const seen={documents:0,loaded:0,domReady:0,registry:0,weeks:0,reservations:0};
      const requests=req=>{
        const url=new URL(req.url());
        if(url.origin!==preview.origin||req.method()!=='GET')return;
        if(req.isNavigationRequest()&&req.resourceType()==='document')seen.documents++;
        if(url.pathname==='/api/registry')seen.registry++;
        if(/^\/api\/weeks\/\d{4}-\d{2}-\d{2}$/.test(url.pathname))seen.weeks++;
        if(url.pathname==='/api/reservations')seen.reservations++;
      };
      const loaded=()=>seen.loaded++;
      const domReady=()=>seen.domReady++;
      page.on('request',requests);page.on('load',loaded);page.on('domcontentloaded',domReady);
      observe('openBefore',before.status);
      try{
        mark('OPEN_GOTO');
        const response=await page.goto(preview.origin+'/#'+route,{waitUntil:'domcontentloaded'});
        observe('openResponse',response!==null);
        const after=await state();
        observe('newDocument',after.stamp!==before.stamp);
        observe('openAfterGoto',after.status);
        observe('targetHash',new URL(page.url()).hash==='#'+route);
        mark('OPEN_SYNC_ASSERT');
        await expect(page.locator('#status')).toHaveText('Dane zsynchronizowane.');
      }finally{
        page.off('request',requests);page.off('load',loaded);page.off('domcontentloaded',domReady);
        for(const [key,value] of Object.entries(seen))observe(key,value);
        const after=await state().catch(()=>null);
        if(after)observe('openAfter',after.status);
      }
    };
    const reloadAndSync=async(route,weekPath)=>{
      const target=preview.origin+'/#'+route;
      if(page.url()!==target)await page.goto(target,{waitUntil:'domcontentloaded'});
      const before=await page.evaluate(()=>performance.timeOrigin);
      const reload={route:route==='zakupy'?'SHOP':'HYDRATION',stage:'RELOAD',documentRequest:false,
        documentStatus:null,ready:false,loaded:false,origin:false,hash:false,topLevel:false,timeOriginChanged:false,
        registry:null,week:null,reservations:null,wrongWeek:false,synced:false};
      proof.reload=reload;
      let mainRequest;
      const fresh=new Map();
      const requestListener=request=>{
        if(request.method()!=='GET'||request.frame()!==page.mainFrame())return;
        const url=new URL(request.url());
        if(url.origin!==preview.origin)return;
        if(request.isNavigationRequest()&&request.resourceType()==='document'&&url.pathname==='/'){
          mainRequest=request;reload.documentRequest=true;return;
        }
        if(!mainRequest)return;
        if(url.pathname==='/api/registry')fresh.set(request,'registry');
        if(url.pathname===weekPath)fresh.set(request,'week');
        else if(/^\/api\/weeks\/\d{4}-\d{2}-\d{2}$/.test(url.pathname))reload.wrongWeek=true;
        if(url.pathname==='/api/reservations')fresh.set(request,'reservations');
      };
      const responseListener=response=>{
        if(response.request()===mainRequest)reload.documentStatus=response.status();
        const category=fresh.get(response.request());
        if(category)reload[category]=response.status();
      };
      const readyListener=()=>{if(mainRequest)reload.ready=true;};
      const loadListener=()=>{if(mainRequest)reload.loaded=true;};
      page.on('request',requestListener);page.on('response',responseListener);
      page.on('domcontentloaded',readyListener);page.on('load',loadListener);
      const ok=status=>Number.isInteger(status)&&status>=200&&status<300;
      try{
        mark('OPEN_GOTO');
        const response=await page.reload({waitUntil:'load'});
        reload.stage='DOCUMENT';
        const url=new URL(page.url());
        reload.origin=url.origin===preview.origin;
        reload.hash=url.hash==='#'+route;
        const measured=await page.evaluate(()=>({top:window===window.top,stamp:performance.timeOrigin}));
        reload.topLevel=measured.top;
        reload.timeOriginChanged=measured.stamp!==before;
        expect(response?.request()).toBe(mainRequest);
        expect([reload.documentRequest,ok(reload.documentStatus),reload.ready,reload.loaded,
          reload.origin,reload.hash,reload.topLevel]).toEqual([true,true,true,true,true,true,true]);
        reload.stage='FRESH_GET';
        await expect.poll(()=>[ok(reload.registry),ok(reload.week),ok(reload.reservations),reload.wrongWeek])
          .toEqual([true,true,true,false]);
        reload.stage='SYNC';
        mark('OPEN_SYNC_ASSERT');
        await expect(page.locator('#status')).toHaveText('Dane zsynchronizowane.');
        reload.synced=true;
        reload.stage='COMPLETE';
      }finally{
        page.off('request',requestListener);page.off('response',responseListener);
        page.off('domcontentloaded',readyListener);page.off('load',loadListener);
      }
    };
    const heading=name=>page.locator('#view').getByRole('heading',{name,level:1,exact:true});
    const nav=()=>page.locator(page.viewportSize().width<1000?'#bottom-nav':'#side-nav');
    const go=async(route,title)=>{
      let link=nav().locator('a[href="#'+route+'"]');
      if(await link.count()===0){
        await activate(nav().getByRole('button',{name:'Więcej'}));
        link=page.getByRole('dialog').locator('a[href="#'+route+'"]');
      }
      await activate(link);
      await expect(page).toHaveURL(new RegExp('#'+route+'$'));
      await expect(heading(title)).toBeVisible();
    };
    mark('INITIAL_OPEN');
    if(options.phase)await options.phase('INITIAL_OPEN',open);
    else await open();
    marks.check='SCENARIO';
    await run({preview,api,activate,open,reloadAndSync,go,heading,nav,successful,marks,observe,mark,diagnostic});
    mark('NETWORK_GUARD');
    if(options.pf03||options.sr3)await options.phase('NETWORK_GUARD',async()=>{
      updateGuard();
      guard.firstFailedGuard='READY_HTTP';
      const response=await fetch(preview.origin+'/__qa_ready',{signal:AbortSignal.timeout(5000)});
      expect(response.ok).toBe(true);
      guard.firstFailedGuard='READY_SCHEMA';
      const ready=await response.json();
      expect(ready?.ready).toBe(true);
      expect(Number.isInteger(ready.blockedFetches)&&ready.blockedFetches>=0).toBe(true);
      guard.server=ready.blockedFetches;
      updateGuard();
      guard.firstFailedGuard='SERVER_BLOCKED';
      expect(ready.blockedFetches).toBe(0);
      guard.firstFailedGuard='CLIENT_BLOCKED';
      expect(blocked).toEqual([]);
      guard.firstFailedGuard=unexpected[0]??'NONE';
      expect(unexpected).toEqual([]);
      guard.firstFailedGuard='INSTRUMENTATION';
      const life=proof.observations.lifecycle;
      if(options.sr3){
        expect(life?.installed).toBeGreaterThan(0);
        expect(life?.disposed).toBe(life?.installed);
        expect(life?.maxActive).toBe(1);
        for(const key of ['active','stale','missing','errors'])expect(life?.[key]).toBe(0);
      }else{
        expect(life).toEqual({installed:3,disposed:3,active:0,maxActive:1,stale:0,missing:0,errors:0});
        expect(proof.observations.beforeLeaveLifecycle).toEqual({
          installed:2,disposed:2,active:0,maxActive:1,stale:0,missing:0,errors:0
        });
      }
      guard.firstFailedGuard='NONE';
    });else{
      const ready=await api('/__qa_ready');
      expect(ready.blockedFetches).toBe(0);
      expect(blocked).toEqual([]);
      expect(unexpected).toEqual([]);
    }
    marks.check='COMPLETE';
    mark('COMPLETE');
  }catch(error){
    if(diagnostic){
      proof.error=error?.name==='TimeoutError'?'TIMEOUT':
        error?.matcherResult||error?.name==='AssertionError'||String(error?.message??'').includes('expect(')?'ASSERTION':
        error?.name==='TypeError'?'TYPE_ERROR':'ERROR';
    }
    throw error;
  }finally{
    let contextClosed=false;
    try{await (options.phase?options.phase('CONTEXT_CLOSE',()=>context.close()):context.close());contextClosed=true;}
    finally{
      try{if(preview){await (options.phase?options.phase('PREVIEW_CLOSE',()=>preview.stop()):preview.stop());marks.cleanup=contextClosed;}}
      finally{
        info.annotations.push({type:'r2b-proof',description:JSON.stringify(marks)});
        if(options.pf03||options.sr3)updateGuard();
        if(options.sr3)info.annotations.push({type:'sr3-proof',description:JSON.stringify({
          version:marks.version,profile:options.srProfile,cleanup:marks.cleanup,error:proof.error,
          guard:marks.check==='COMPLETE',network:guard,metrics:proof.observations
        })});
        if(options.pagination)info.annotations.push({type:'pf-proof',description:JSON.stringify({version:marks.version,cleanup:marks.cleanup,error:proof.error,guard:marks.check==='COMPLETE',metrics:proof.observations,...(options.pf03?{network:guard}:{})})});
        if(options.targeted)info.annotations.push({type:'td-proof',description:JSON.stringify({
          version:marks.version,cleanup:marks.cleanup,error:proof.error,guard:marks.check==='COMPLETE',metrics:proof.observations
        })});
        if(sp&&process.env.QA_SP_REPAIR==='1'){
          info.annotations.push({type:'scrollport-repair-proof',description:JSON.stringify({
            format:2,variant:sp,id:info.title,project:info.project.name,...proof,...marks
          })});
        }
        if(diagnostic)info.annotations.push({type:sp?'scrollport-proof':mobileFix?'r2b-r2b-proof':reloadSuite?'r2b-r2a-proof':'r2b-r1-proof',description:JSON.stringify({...proof,...marks})});
      }
    }
  }
}
