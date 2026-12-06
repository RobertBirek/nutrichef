import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createConnection } from 'node:net';
import { scrollportArgs, startPreview } from '../fixtures/preview.mjs';
import { clock } from '../fixtures/synthetic.mjs';

const expected=Array.from({length:31},(_,i)=>'qa-scroll-'+String(i+1).padStart(2,'0'));
const sources={A:'35fd6af0bc977780757c73062b04fcbd64883f95',B:'13b41fe53764c4ccf79c036c230a55091ac96309'};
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
function units(){
  assert.deepEqual(scrollportArgs('A',{QA_SP_TARGETED:'1'}),['--scrollport=A','--scrollport-repair']);
  assert.deepEqual(scrollportArgs('A',{QA_SP_REPAIR:'1'}),['--scrollport=A','--scrollport-repair']);
  assert.deepEqual(scrollportArgs('A',{}),['--scrollport=A']);
  assert.deepEqual(scrollportArgs(undefined,{QA_SP_TARGETED:'1'}),[]);
  const valid=expected.map(id=>({id}));
  const good={ready:true,guard:true,cleanup:true,disjoint:true,provenance:true,readyHttp:200,registryHttp:200,mcpHttp:200};
  validate({...good,...inspect(valid)});
  for(const bad of [valid.slice(0,13),valid.slice(0,30),[...valid,{id:'extra'}],
    [valid[1],...valid.slice(1)],[valid[1],valid[0],...valid.slice(2)],[{id:'wrong'},...valid.slice(1)],null,[{}]])
    assert.throws(()=>validate({...good,...inspect(bad)}));
  for(const bad of [{guard:false},{cleanup:false},{ready:false},{provenance:false},{mcpHttp:500}])
    assert.throws(()=>validate({...good,...inspect(valid),...bad}));
  console.log('TD_SEED_UNIT=PASS');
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
    assert.equal(process.env.QA_SP_TARGETED,'1');
    assert.equal(process.env.QA_SP_VARIANT,variant);
    const dir='.qa-source-'+variant.toLowerCase();
    row.source=execFileSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.equal(row.source,sources[variant]);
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
  console.log('TD_SEED_PREFLIGHT_ROW='+JSON.stringify(row));
  if(row.status!=='PASS')process.exitCode=1;
}
if(process.argv[2]==='unit'){
  try{units();}catch{console.log('TD_SEED_UNIT=FAIL');process.exitCode=1;}
}else if(Object.hasOwn(sources,process.argv[2]))await run(process.argv[2]);
else process.exitCode=1;
