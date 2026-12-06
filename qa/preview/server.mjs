// R2A only: local test adapter, not production authentication.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { mock } from 'node:test';
import { seed, warsaw } from '../fixtures/synthetic.mjs';
import { createServer } from 'node:http';
import { testDatabase } from '../../tests/database.mjs';
import { verifyMigrationIntegrity } from '../../tests/migration-integrity.mjs';
import { seedNames } from '../fixtures/scrollport-retest-observer.mjs';
const variant=process.argv.find(arg=>arg.startsWith('--scrollport='))?.slice(13);
const sources={P:'../../dist/server/index.js',A:'../../.qa-source-a/dist/server/index.js',B:'../../.qa-source-b/dist/server/index.js'};
if(variant!==undefined&&!Object.hasOwn(sources,variant))throw new Error('QA_BAD_VARIANT');
const {default:worker}=await import(variant===undefined?'../../dist/server/index.js':sources[variant]);

const unauthenticated=process.argv.includes('--no-auth');
const clockArg=process.argv.find(arg=>arg.startsWith('--clock='));
const frozen=clockArg?.slice(8);
if(frozen){
  if(!/^2026-[0-9T:Z-]{15}$/.test(frozen)||!Number.isFinite(Date.parse(frozen)))throw new Error('QA_BAD_CLOCK');
  mock.timers.enable({apis:['Date'],now:Date.parse(frozen)});
}
const seeded=process.argv.includes('--seed');
let failWrite=process.argv.includes('--fail-week-write');
const owner='qa-synthetic-'+randomUUID();
const sqlite=new DatabaseSync(':memory:');
verifyMigrationIntegrity();
const env=testDatabase(()=>{},sqlite);
for(const name of ['0005_nutrichef_hydration.sql','0006_nutrichef_medications.sql']){
  sqlite.exec(readFileSync(new URL('../../drizzle/'+name,import.meta.url),'utf8'));
}
if(seeded)seed(sqlite,owner,new Date());
if(variant){
  const profile=process.argv.find(arg=>arg.startsWith('--sr3-profile='))?.slice(14);
  if(profile!==undefined&&(variant!=='P'||!['LONG','MANUAL_MIXED'].includes(profile)))throw new Error('QA_BAD_SR3_PROFILE');
  const manual=profile==='MANUAL_MIXED'?seedNames(profile):null;
  const repair=process.argv.includes('--scrollport-repair');
  const recipes=Array.from({length:repair?31:13},(_,index)=>({
    id:'qa-scroll-'+String(index+1).padStart(2,'0'),name:manual?.[index]??'QA Scrollport '+(index<8?'Selekcja':'Pozostale')+' '+(index+1)+(repair?' – pieczone warzywa korzeniowe z rozmarynem, kaszą gryczaną, prażonymi pestkami i kremowym sosem jogurtowo-ziołowym podane z chrupiącą sałatką z kapusty i jabłek':''),
    servings:1,minutes:5,portable:false,addedAlcohol:false,allergens:'',
    ingredients:[{name:manual?['Marchew','Dynia','Kasza gryczana','Ryż','Pieczarki'][index%5]:'QA składnik testowy',quantity:50,unit:'g'}],steps:['QA krok testowy']
  }));
  sqlite.prepare('INSERT INTO nutrichef_registry VALUES(?,?,?)').run(owner,1,JSON.stringify({recipes}));
}
let blockedFetches=0;
globalThis.fetch=async()=>{blockedFetches++;throw new Error('QA_EXTERNAL_FETCH_DENIED');};
let stopping=false;
const server=createServer(async(req,res)=>{
  const reply=(status,message)=>res.writeHead(status,{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'}).end(message);
  try{
    const origin='http://127.0.0.1:'+server.address().port;
    if(req.headers.host!=='127.0.0.1:'+server.address().port) return reply(403,'QA_HOST_DENIED');
    if(!['GET','HEAD'].includes(req.method) && req.headers.origin && req.headers.origin!==origin) return reply(403,'QA_ORIGIN_DENIED');
    if(!req.url?.startsWith('/')||req.url.startsWith('//')) return reply(400,'QA_PATH_DENIED');
    if(req.url==='/__qa_ready'&&req.method==='GET'){
      return res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'}).end(JSON.stringify({ready:true,blockedFetches,...(frozen?warsaw(new Date()):{})}));
    }
    const parts=[];let size=0;
    for await(const part of req){size+=part.length;if(size>1024*1024)return reply(413,'QA_BODY_LIMIT');parts.push(part);}
    const headers=new Headers(req.headers);
    headers.delete('oai-authenticated-user-id');
    if(!unauthenticated)headers.set('oai-authenticated-user-id',owner);
    if(failWrite&&req.method==='PUT'&&/^\/api\/weeks\/\d{4}-\d{2}-\d{2}$/.test(req.url)){
      failWrite=false;
      return res.writeHead(503,{'content-type':'application/json'}).end(JSON.stringify({error:'QA zapis niedostępny'}));
    }
    const result=await worker.fetch(new Request(origin+req.url,{method:req.method,headers,body:parts.length?Buffer.concat(parts):undefined}),env);
    res.writeHead(result.status,Object.fromEntries(result.headers));
    res.end(Buffer.from(await result.arrayBuffer()));
  }catch{if(!res.headersSent)reply(500,'QA_PREVIEW_ERROR');else res.destroy();}
});
server.on('error',()=>{process.exitCode=1;});
server.listen(0,'127.0.0.1',()=>{if(process.send)process.send({type:'ready',port:server.address().port});});
const stop=()=>{
  if(stopping)return;stopping=true;
  server.close(()=>{sqlite.close();process.exit(0);});
  server.closeAllConnections();
};
process.on('SIGTERM',stop);
process.on('SIGINT',stop);
process.on('disconnect',stop);
