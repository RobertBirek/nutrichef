import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { startPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

import {seedContract,seedNames} from '../fixtures/scrollport-retest-observer.mjs';
function validate(row){
  assert.deepEqual(row.contract,{count:31,order:true,unique:true,names:true,lengths:true,all:31,subset:8,empty:0});
  assert.equal(row.builtinCount,5);
  for(const key of ['ready','guard','cleanup','disjoint','provenance'])assert.equal(row[key],true);
  for(const key of ['readyHttp','registryHttp','mcpHttp'])assert.ok(row[key]>=200&&row[key]<300);
}
function unit(){
  const good={ready:true,guard:true,cleanup:true,disjoint:true,provenance:true,builtinCount:5,
    readyHttp:200,registryHttp:200,mcpHttp:200};
  for(const profile of ['LONG','MANUAL_MIXED']){
    const own=seedNames(profile).map((name,i)=>({name,id:'qa-scroll-'+String(i+1).padStart(2,'0')}));
    const check=values=>validate({...good,contract:seedContract(profile,values)});
    check(own);
    for(const bad of [own.slice(0,13),[own[1],...own.slice(1)],[own[1],own[0],...own.slice(2)],
      [{...own[0],name:'inne'},...own.slice(1)],null])assert.throws(()=>check(bad));
    assert.throws(()=>validate({...good,contract:seedContract('UNKNOWN',own)}));
    for(const bad of [{cleanup:false},{guard:false},{builtinCount:4}])
      assert.throws(()=>validate({...good,...bad,contract:seedContract(profile,own)}));
  }
  console.log('SR3_SEED_UNIT=PASS');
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
async function run(profile){
  const row={variant:'P',profile,expectedCount:31,actualCount:'UNKNOWN',exactOrder:false,unique:false,
    ready:false,guard:false,cleanup:false,disjoint:false,provenance:false,browserLaunches:0};
  let preview,reason='PROVENANCE';
  try{
    assert.equal(process.env.QA_SR3,'1');
    const dir='.';
    row.source=execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.match(row.source,/^[0-9a-f]{40}$/);
    assert.equal(row.source,process.env.QA_EXPECTED_REF);
    row.build=createHash('sha256').update(readFileSync(dir+'/dist/server/index.js')).digest('hex');
    row.provenance=true;
    reason='PREVIEW';
    preview=await startPreview({clock,scrollport:'P',srProfile:profile});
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
    const own=(await request('/api/registry','registryHttp'))?.data?.recipes;
    row.contract=seedContract(profile,own);
    row.actualCount=row.contract.count;
    row.seedSha256=createHash('sha256').update(JSON.stringify(seedNames(profile))).digest('hex');
    reason='MCP';
    const mcp=await request('/mcp','mcpHttp',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'list_recipes',arguments:{}}})});
    const builtin=mcp?.result?.structuredContent?.recipes;
    row.builtinCount=Array.isArray(builtin)?builtin.length:'UNKNOWN';
    row.disjoint=Array.isArray(builtin)&&Array.isArray(own)&&new Set(builtin.map(x=>x?.id)).size===builtin.length&&
      builtin.every(x=>typeof x?.id==='string'&&!own.some(y=>y.id===x.id));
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
  console.log('SR3_SEED_PREFLIGHT_ROW='+JSON.stringify(row));
  if(row.status!=='PASS')process.exitCode=1;
}
const mode=process.argv[2];
if(mode==='unit'){
  try{unit();}catch{console.log('SR3_SEED_UNIT=FAIL');process.exitCode=1;}
}else if(['LONG','MANUAL_MIXED'].includes(mode))await run(mode);
else process.exitCode=1;
