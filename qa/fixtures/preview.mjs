import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const script=fileURLToPath(new URL('../preview/server.mjs',import.meta.url));
export async function startPreview({noAuth=false,seeded=false,clock,failWrite=false}={}){
  const child=fork(script,[...(noAuth?['--no-auth']:[]),...(seeded?['--seed']:[]),...(clock?['--clock='+clock]:[]),...(failWrite?['--fail-week-write']:[])],{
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
  let preview;
  const unexpected=[];
  try{
    preview=await startPreview(options);
    if(options.clock)await page.clock.setFixedTime(new Date(options.clock));
    const blocked=[];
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
      await page.goto(preview.origin+'/#'+route,{waitUntil:'domcontentloaded'});
      await expect(page.locator('#status')).toHaveText('Dane zsynchronizowane.');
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
    await open();
    marks.check='SCENARIO';
    await run({preview,api,activate,open,go,heading,nav,successful,marks});
    const ready=await api('/__qa_ready');
    expect(ready.blockedFetches).toBe(0);
    expect(blocked).toEqual([]);
    expect(unexpected).toEqual([]);
    marks.check='COMPLETE';
  }finally{
    let contextClosed=false;
    try{await context.close();contextClosed=true;}
    finally{
      try{if(preview){await preview.stop();marks.cleanup=contextClosed;}}
      finally{info.annotations.push({type:'r2b-proof',description:JSON.stringify(marks)});}
    }
  }
}
