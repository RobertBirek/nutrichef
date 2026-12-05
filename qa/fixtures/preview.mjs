import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const script=fileURLToPath(new URL('../preview/server.mjs',import.meta.url));
export async function startPreview({noAuth=false}={}){
  const child=fork(script,noAuth?['--no-auth']:[],{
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
