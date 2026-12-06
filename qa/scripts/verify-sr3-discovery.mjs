import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import manifest from '../acceptance/scrollport-retest.json' with {type:'json'};

const plan={'chromium-mobile':7,'webkit-mobile':6,'chromium-tablet':6,'chromium-desktop':7};
const expected=Object.entries(plan).flatMap(([project,n])=>Array.from({length:n},(_,i)=>project+':SP0'+(i+1)));
const approvedReporter=fileURLToPath(new URL('../reporters/sanitized.mjs',import.meta.url));
function listing(raw,exit){
  const done=(json,matrix,extra={})=>({exit,json,matrix,expected:26,...extra});
  if(exit!==0)return done('NOT_RUN','CLI_EXIT');
  if(typeof raw!=='string'||!raw.length)return done('JSON_MISSING','NOT_RUN');
  let data;
  try{data=JSON.parse(raw);}catch{return done('JSON_PARSE','NOT_RUN');}
  const keys=[];
  function walk(suite){
    assert.ok(suite&&typeof suite==='object');
    for(const k of ['specs','suites'])assert.ok(suite[k]===undefined||Array.isArray(suite[k]));
    for(const spec of suite.specs??[]){
      assert.ok(typeof spec?.title==='string'&&spec.title.length&&Array.isArray(spec.tests)&&spec.tests.length);
      for(const test of spec.tests){
        assert.ok(typeof test?.projectName==='string'&&test.projectName.length);
        keys.push(test.projectName+':'+spec.title);
      }
    }
    for(const child of suite.suites??[])walk(child);
  }
  try{
    assert.ok(Array.isArray(data?.suites)&&Array.isArray(data.errors)&&data.errors.length===0);
    data.suites.forEach(walk);
  }catch{return done('JSON_SCHEMA','NOT_RUN');}
  const unique=new Set(keys), missing=expected.filter(key=>!unique.has(key)).length;
  const extra=[...unique].filter(key=>!expected.includes(key)).length, duplicate=keys.length-unique.size;
  return done('PASS',duplicate?'DUPLICATE':extra?'UNKNOWN_KEY':missing?'MISSING_KEY':keys.length!==26?'MATRIX_MISMATCH':'PASS',
    {actual:keys.length,unique:unique.size,missing,extra,duplicate});
}
function unit(){
  const specs=expected.map(key=>{const [projectName,title]=key.split(':');return {title,tests:[{projectName}]};});
  const sample=(items=specs)=>JSON.stringify({errors:[],suites:[{suites:[{specs:items}]}]});
  assert.equal(listing(sample(),0).matrix,'PASS');
  assert.equal(listing(null,0).json,'JSON_MISSING');
  assert.equal(listing('{',0).json,'JSON_PARSE');
  assert.equal(listing('{"suites":[]}',0).json,'JSON_SCHEMA');
  assert.equal(listing(sample([{title:1,tests:[]}]),0).json,'JSON_SCHEMA');
  assert.equal(listing(sample(),1).matrix,'CLI_EXIT');
  assert.equal(listing(sample([...specs.slice(1),specs[1]]),0).matrix,'DUPLICATE');
  assert.equal(listing(sample(specs.slice(1)),0).matrix,'MISSING_KEY');
  assert.equal(listing(sample([...specs.slice(1),{...specs[0],title:'unapproved'}]),0).matrix,'UNKNOWN_KEY');
  console.log('SR3_DISCOVERY_UNIT=PASS');
}
async function config(){
  let stage='CONFIG_IMPORT';
  try{
    const preview=(await import('../fixtures/scrollport-retest.mjs')).default;
    stage='REPORTER_PATH';
    assert.deepEqual(preview.reporter,[[approvedReporter]]);
    assert.equal(realpathSync(preview.reporter[0][0]),approvedReporter);
    stage='REPORTER_IMPORT';
    const {default:Reporter,srKeys}=await import(pathToFileURL(approvedReporter).href);
    assert.equal(typeof Reporter,'function');
    assert.equal(typeof Reporter.prototype.onTestEnd,'function');
    stage='CONFIG_CONTRACT';
    assert.deepEqual(srKeys().sort(),[...expected].sort());
    assert.deepEqual(Object.entries(manifest).flatMap(([project,ids])=>ids.map(id=>project+':'+id)).sort(),[...expected].sort());
    assert.deepEqual(preview.projects.map(p=>p.name).sort(),Object.keys(plan).sort());
    const sizes={'chromium-mobile':[390,844,3,'chromium',true],'webkit-mobile':[390,844,3,'webkit',true],
      'chromium-tablet':[768,1024,2,'chromium',true],'chromium-desktop':[1440,900,1,'chromium',false]};
    for(const p of preview.projects){
      const ids=manifest[p.name], u=p.use;
      assert.equal(p.grep.source,new RegExp('(?:'+ids.join('|')+')$').source);
      assert.equal(p.testMatch,'scrollport-retest.spec.mjs');
      assert.deepEqual([u.viewport.width,u.viewport.height,u.deviceScaleFactor,u.browserName,u.hasTouch],sizes[p.name]);
      assert.deepEqual(u.viewport,u.screen);
    }
    for(const [key,value] of Object.entries({workers:1,retries:0,repeatEach:1,fullyParallel:false,forbidOnly:true,timeout:30000,globalTimeout:1200000}))
      assert.equal(preview[key],value);
    assert.equal(preview.expect.timeout,8000);
    assert.equal(preview.testMatch,'scrollport-retest.spec.mjs');
    assert.equal(realpathSync(preview.testDir),fileURLToPath(new URL('../e2e',import.meta.url)));
    assert.equal(preview.use.serviceWorkers,'block');
    for(const k of ['trace','video','screenshot'])assert.equal(preview.use[k],'off');
    const source=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
    assert.match(source,/^[0-9a-f]{40}$/);
    assert.equal(source,process.env.QA_EXPECTED_REF);
    console.log('SR3_CONFIG=PASS');
  }catch{
    console.log('SR3_CONFIG=FAIL:'+stage);
    process.exitCode=1;
  }
}
if(process.argv[2]==='unit')unit();
else if(process.argv[2]==='config')await config();
else if(process.argv[2]==='listing'){
  const exit=Number(process.argv[3]);
  assert.ok(Number.isInteger(exit)&&exit>=0&&exit<=255);
  let raw;
  try{raw=readFileSync(process.argv[4],'utf8');}catch{}
  const r=listing(raw,exit);
  console.log('SR3_DISCOVERY_CLI_EXIT='+r.exit);
  console.log('SR3_DISCOVERY_JSON='+(r.json==='PASS'?'PASS':r.json==='NOT_RUN'?'NOT_RUN':'FAIL:'+r.json));
  console.log('SR3_DISCOVERY_MATRIX='+(r.matrix==='PASS'?'PASS':r.matrix==='NOT_RUN'?'NOT_RUN':'FAIL:'+r.matrix));
  console.log('SR3_DISCOVERY_COUNTS='+JSON.stringify(r));
  if(r.matrix!=='PASS')process.exitCode=1;
}else process.exitCode=1;
