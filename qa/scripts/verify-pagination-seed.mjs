import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { startPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

const expected=Array.from({length:31},(_,i)=>'qa-scroll-'+String(i+1).padStart(2,'0'));

function validate(row){
  assert.equal(row.actualCount,31);
  assert.equal(row.exactOrder,true);
  assert.equal(row.unique,true);
  for(const key of ['ready','guard','cleanup','disjoint','provenance'])assert.equal(row[key],true);
  for(const key of ['readyHttp','registryHttp','mcpHttp'])assert.ok(row[key]>=200&&row[key]<300);
}
function inspect(recipes){
  const valid=Array.isArray(recipes)&&recipes.every(x=>typeof x?.id==='string');
  return {actualCount:Array.isArray(recipes)?recipes.length:'UNKNOWN',
    unique:valid&&new Set(recipes.map(x=>x.id)).size===recipes.length,
    exactOrder:valid&&recipes.length===expected.length&&recipes.every((x,i)=>x.id===expected[i])};
}
function portClosed(origin){
  return new Promise(resolve=>{
    const socket=createConnection({host:'127.0.0.1',port:Number(new URL(origin).port)});
    socket.setTimeout(1500);
    socket.once('connect',()=>{socket.destroy();resolve(false);});
    socket.once('timeout',()=>{socket.destroy();resolve(false);});
    socket.once('error',error=>resolve(error.code==='ECONNREFUSED'));
  });
}
async function run(variant){
  const row={variant,expectedCount:31,actualCount:'UNKNOWN',exactOrder:false,unique:false,
    ready:false,guard:false,cleanup:false,disjoint:false,provenance:false,browserLaunches:0};
  let preview,reason='PROVENANCE';
  try{
    assert.ok(['PF','PF03_ONLY'].includes(process.env.QA_PF_MODE));
    const dir='.';
    row.source=execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.match(row.source,/^[0-9a-f]{40}$/);
    assert.equal(row.source,process.env.QA_EXPECTED_REF);
    row.build=createHash('sha256').update(readFileSync(dir+'/dist/server/index.js')).digest('hex');
    row.provenance=true;
    reason='PREVIEW';
    preview=await startPreview({clock,scrollport:variant});
    const request=async(path,key,options)=>{
      const response=await fetch(preview.origin+path,{...options,signal:AbortSignal.timeout(3000)});
      row[key]=response.status;
      assert.ok(response.ok);
      return response.json();
    };
    reason='READY';
    const ready=await request('/__qa_ready','readyHttp');
    row.ready=ready.ready===true;
    reason='REGISTRY';
    Object.assign(row,inspect((await request('/api/registry','registryHttp'))?.data?.recipes));
    reason='MCP';
    const mcp=await request('/mcp','mcpHttp',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_recipes',arguments:{}}})});
    const builtin=mcp?.result?.structuredContent?.recipes;
    row.disjoint=Array.isArray(builtin)&&builtin.length>0&&builtin.every(x=>typeof x?.id==='string'&&!expected.includes(x.id));
    if(process.env.QA_PF_MODE==='PF03_ONLY'){row.builtinCount=Array.isArray(builtin)?builtin.length:'UNKNOWN';assert.equal(row.builtinCount,5);}
    reason='GUARD';
    row.guard=ready.blockedFetches===0&&(await request('/__qa_ready','readyHttp')).blockedFetches===0;
    reason='CONTRACT';
  }catch{
    row.reason=reason;
  }finally{
    if(preview)try{
      await preview.stop();
      let exited=false;
      try{process.kill(preview.pid,0);}catch(error){exited=error.code==='ESRCH';}
      row.cleanup=exited&&await portClosed(preview.origin);
    }catch{row.cleanup=false;}
  }
  try{
    assert.equal(row.reason,undefined);
    validate(row);
    row.status='PASS';row.reason='NONE';
  }catch{
    row.status='FAIL';row.reason=row.reason??(!row.cleanup?'CLEANUP':'CONTRACT');
  }
  console.log('PF_SEED_PREFLIGHT_ROW='+JSON.stringify(row));
  if(row.status!=='PASS')process.exitCode=1;
}
await run('P');
