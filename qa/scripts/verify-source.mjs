import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifyMigrationIntegrity } from '../../tests/migration-integrity.mjs';
const approved='e3edf07e88c9ead49c74328a2c3ede6e93286a16';
const baseline='cb9b1a3f594fe81abf73ab5f7e6a03f68d5f0b86';
const git=(...args)=>execFileSync('git',args,{stdio:['ignore','pipe','pipe']});
const hash=data=>createHash('sha256').update(data).digest('hex');
try{
  const parent='d0429881b5cd01f0bce8cf5f7bfd1b7e3ac4a423';
  const paths=['qa/e2e/foundation.spec.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','qa/fixtures/touch-contract.mjs','qa/scripts/touch-contract.test.mjs'].sort();
  const r2aHarness='0efd51e16773b8c1b40596fd8f3d9b492ac055ba';
  const base='e03d3248f0ef5b0b8bc10f662e877eb5c714a485';
  const r2b=process.env.QA_SUITE==='R2B';
  const r1=process.env.QA_DIAGNOSTIC==='1';
  const r2bHead='aba293fbb49e10fd3d952849af827e8e80d89fe0';
  const reload=process.env.QA_RELOAD_SUITE==='1';
  const r1Head='bed36be51782c0ec435c840d4c847adea61c0faa';
  const ui=process.env.QA_UI_FIX==='1';
  const sp=process.env.QA_SCROLLPORT==='1';
  const pf=process.env.QA_PF_MODE==='PF';
  const pf03=process.env.QA_PF_MODE==='PF03_ONLY';
  const sr3=process.env.QA_SR3==='1';
  const sr3a=sr3&&process.env.QA_SR3A==='1';
  if(sr3a){
    const base='22b49151971cb3a32a8641da55e4e5cffc62bf64';
    const read=(...args)=>git(...args).toString().trim();
    assert.equal(read('rev-parse','HEAD^'),base);
    assert.equal(read('rev-parse',base+'^{tree}'),'61179562fce722dbc792588ded43060c2fd6522e');
    const allowed=['qa/fixtures/scrollport-retest.mjs','qa/scripts/verify-scrollport-retest-seed.mjs','qa/reporters/sanitized.mjs',
      'qa/scripts/verify-report.mjs','qa/scripts/verify-source.mjs','qa/scripts/verify-sr3-discovery.mjs'];
    assert.deepEqual(read('diff','--name-only',base,'HEAD').split('\n').sort(),allowed.sort());
    console.log('SR3A_SCOPE=PASS');
  }
  if(sr3&&!sr3a){
    const base='9b5395b572700cf49b198fb93a1ba700ecae4b4c';
    const read=(...args)=>git(...args).toString().trim();
    assert.equal(read('rev-parse','HEAD^'),base);
    assert.equal(read('rev-parse',base+'^{tree}'),'3a2246f0f8c949ca8dc04292ce61771044f94ab9');
    const allowed=['qa/e2e/scrollport-retest.spec.mjs','qa/acceptance/scrollport-retest.json','qa/fixtures/scrollport-retest.mjs',
      'qa/fixtures/scrollport-retest-observer.mjs','qa/scripts/verify-scrollport-retest-seed.mjs','qa/fixtures/preview.mjs',
      'qa/preview/server.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs'];
    assert.deepEqual(read('diff','--name-only',base,'HEAD').split('\n').sort(),allowed.sort());
    assert.equal(read('rev-parse','HEAD:qa/e2e/scrollport.spec.mjs'),'aab158a4c3e1441c104b9e2786e48fb37f3a0f06');
    assert.equal(read('rev-parse','HEAD:qa/acceptance/scrollport.json'),'bec9fdbc493fd83e18ad7184ff0ced671e5b2201');
    console.log('SR3_SCOPE=PASS');
  }
  if(pf03){
    const base='af6b7315109097cdb6762cd9df84dba231744d52';
    const read=(...args)=>git(...args).toString().trim();
    assert.equal(read('rev-parse','HEAD^'),base);
    assert.equal(read('rev-parse',base+'^{tree}'),'ab38c5dd58cb1cb0abbf5f799295a153955d2f29');
    const allowed=['qa/e2e/recipe-pagination-fix.spec.mjs','qa/acceptance/recipe-pagination-fix.json',
      'qa/fixtures/preview.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs',
      'qa/scripts/verify-report.mjs','qa/scripts/verify-pagination-seed.mjs'];
    assert.deepEqual(read('diff','--name-only',base,'HEAD').split('\n').sort(),allowed.sort());
    for(const [path,blob] of Object.entries({'public/app.js':'4d1f337c24e91f51931c4b4abadb582fa2898b4b',
      'public/style.css':'261b253897fc1a350a3e33c5557e928b4ded8201','qa/e2e/layout.spec.mjs':'87bca964ae447638d0b14c10d8db311962991f87'}))
      assert.equal(read('rev-parse','HEAD:'+path),blob);
    console.log('PF03_SCOPE=PASS');
  }
  if(pf){
    const base='2468792c9968c93d6f3bf403c5668f2908674aff';
    const b='13b41fe53764c4ccf79c036c230a55091ac96309';
    const read=(...args)=>git(...args).toString().trim();
    assert.equal(read('rev-parse',base+'^{tree}'),'74bb288a9b0278fd6668455bbe885cc91c912d03');
    assert.equal(read('rev-parse',b+'^{tree}'),'1b7609660306179e5e4ab559152850ba37f26aec');
    assert.equal(read('rev-parse','HEAD^^'),base);
    assert.equal(read('diff','--name-only',base,'HEAD^'),'public/app.js');
    assert.equal(read('rev-parse','HEAD:public/style.css'),'261b253897fc1a350a3e33c5557e928b4ded8201');
    assert.equal(read('rev-parse','HEAD:qa/e2e/layout.spec.mjs'),'87bca964ae447638d0b14c10d8db311962991f87');
    for(const ref of [b,base])assert.equal(read('diff','--name-only',ref,'HEAD','--','public','worker','drizzle','scripts','package.json'),'public/app.js');
    const allowed=['qa/e2e/recipe-pagination-fix.spec.mjs','qa/acceptance/recipe-pagination-fix.json',
      'qa/fixtures/recipe-pagination-fix.mjs','qa/fixtures/preview.mjs','qa/preview/server.mjs','qa/reporters/sanitized.mjs',
      'qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs','qa/scripts/verify-pagination-seed.mjs'];
    assert.deepEqual(read('diff','--name-only','HEAD^','HEAD').split('\n').sort(),allowed.sort());
    console.log('PF_SCOPE=PASS');
    console.log('PF_APP_BLOB='+read('rev-parse','HEAD:public/app.js'));
  }
  if(sp){
    assert.ok(r2b&&!ui&&!reload&&!r1);
    const a='35fd6af0bc977780757c73062b04fcbd64883f95';
    const b='13b41fe53764c4ccf79c036c230a55091ac96309';
    assert.equal(git('rev-parse',a+'^{tree}').toString().trim(),'184ae93bafca915b95d81ce0daa5052e5251db66');
    assert.equal(git('rev-parse',b+'^{tree}').toString().trim(),'1b7609660306179e5e4ab559152850ba37f26aec');
    const repair=process.env.QA_SP_REPAIR==='1';
    const historical='c32d52e0021489fd554cf4c4b1e7ac0d6a21798b';
    const targeted=process.env.QA_SP_TARGETED==='1';
    if(targeted&&process.env.QA_TD_R1A==='1'){
      const base='ab9680a2636f4d8bd3bf7649037cc1b3495dae33';
      assert.equal(git('rev-parse','HEAD^').toString().trim(),base);
      assert.equal(git('rev-parse',base+'^{tree}').toString().trim(),'4c54829935112e256620b70a3ce666455a15f8c5');
      const allowed=['qa/fixtures/preview.mjs','qa/scripts/verify-report.mjs',
        'qa/scripts/verify-source.mjs','qa/scripts/verify-td-seed.mjs'];
      assert.deepEqual(git('diff','--name-only',base,'HEAD').toString().trim().split('\n').sort(),allowed.sort());
    }else if(targeted){
      const base='5f2d65dc786ee72095dc52323a87ff901277dbbf';
      assert.equal(git('rev-parse','HEAD^').toString().trim(),base);
      assert.equal(git('rev-parse',base+'^{tree}').toString().trim(),'58b0e3a859154df6dee46d301f81a68fae508284');
      const allowed=['qa/e2e/scrollport-targeted.spec.mjs','qa/acceptance/scrollport-targeted.json',
        'qa/fixtures/scrollport-targeted.mjs','qa/fixtures/preview.mjs','qa/reporters/sanitized.mjs',
        'qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs'];
      assert.deepEqual(git('diff','--name-only',base,'HEAD').toString().trim().split('\n').sort(),allowed.sort());
    }else if(repair){
      assert.equal(git('rev-parse','HEAD^').toString().trim(),historical);
      assert.equal(git('rev-parse',historical+'^{tree}').toString().trim(),'a82ffe9f0b86f860bfbdf9e2df258d78e70800b5');
      const repairPaths=['qa/e2e/scrollport.spec.mjs','qa/fixtures/preview.mjs','qa/preview/server.mjs',
        'qa/reporters/sanitized.mjs','qa/scripts/verify-report.mjs','qa/scripts/verify-source.mjs'];
      assert.deepEqual(git('diff','--name-only',historical,'HEAD').toString().trim().split('\n').sort(),repairPaths.sort());
    }else assert.equal(git('rev-parse','HEAD^').toString().trim(),b);
    const expected=[
      'qa/e2e/scrollport.spec.mjs','qa/fixtures/scrollport.mjs','qa/acceptance/scrollport.json',
      'qa/fixtures/preview.mjs','qa/preview/server.mjs','qa/reporters/sanitized.mjs',
      'qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs'
    ];
    if(repair)expected.push('.github/workflows/qa-playwright-scrollport.yml');
    if(!targeted)assert.deepEqual(git('diff','--name-only',b,'HEAD').toString().trim().split('\n').sort(),expected.sort());
    const application=['public','worker','drizzle','scripts','package.json','tests'];
    assert.equal(git('diff','--name-only',a,b,'--',...application).toString().trim(),'public/style.css');
    assert.equal(git('diff','--name-only',b,'HEAD','--',...application).toString().trim(),'');
    for(const [dir,ref,blob] of [
      ['.qa-source-a',a,'609e88934f6c809a4fbf015e84a8189793c79127'],
      ['.qa-source-b',b,'261b253897fc1a350a3e33c5557e928b4ded8201']
    ]){
      assert.equal(git('-C',dir,'rev-parse','HEAD').toString().trim(),ref);
      assert.equal(git('-C',dir,'rev-parse','HEAD:public/style.css').toString().trim(),blob);
      assert.equal(git('-C',dir,'status','--porcelain','--untracked-files=no').toString().trim(),'');
      console.log('SP_CHECKOUT='+ref+' '+git('-C',dir,'rev-parse','HEAD^{tree}').toString().trim()+' '+blob);
    }
    console.log('SP_HARNESS_SCOPE=PASS');
  }
  if(ui){
    assert.ok(r2b&&!reload&&!r1);
    const r2a='35fd6af0bc977780757c73062b04fcbd64883f95';
    const candidate=process.env.QA_CSS_REF;
    const css='public/style.css';
    assert.match(candidate,/^[0-9a-f]{40}$/);
    assert.equal(git('rev-parse',r2a+'^{tree}').toString().trim(),'184ae93bafca915b95d81ce0daa5052e5251db66');
    assert.equal(git('rev-parse',candidate+'^{tree}').toString().trim(),'fea10e235ebf98d68d3ae1c3a23d7c932d630051');
    assert.equal(git('rev-parse',candidate+'^').toString().trim(),r2a);
    assert.equal(git('rev-parse','HEAD^').toString().trim(),candidate);
    assert.equal(git('rev-parse',r2a+':'+css).toString().trim(),'609e88934f6c809a4fbf015e84a8189793c79127');
    assert.equal(git('rev-parse',candidate+':'+css).toString().trim(),'261b253897fc1a350a3e33c5557e928b4ded8201');
    assert.equal(hash(readFileSync(css)),'3e870aa36f72b525b7ae7ade942df21e24201beee9bbabc8353438ea990bae9f');
    assert.equal(git('diff','--name-only',r2a,candidate).toString().trim(),css);
    const allowed=['qa/fixtures/preview.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs'];
    assert.deepEqual(git('diff','--name-only',candidate,'HEAD').toString().trim().split('\n').sort(),allowed.sort());
    assert.equal(git('diff','--name-only',baseline,'HEAD','--','public','worker','drizzle','scripts','package.json','tests/preview.mjs').toString().trim(),css);
    console.log('R2B_R2B_CSS_SCOPE=PASS');
    console.log('R2B_R2B_CSS_BLOB=261b253897fc1a350a3e33c5557e928b4ded8201');
    console.log('R2B_R2B_LAYOUT_BLOB='+git('rev-parse','HEAD:qa/e2e/layout.spec.mjs').toString().trim());
  }
  if(reload){
    assert.ok(r2b&&!r1);
    assert.equal(git('rev-parse',r1Head+'^{tree}').toString().trim(),'b425b433fca6bfc2a66357d467d8c88c32064c5f');
    assert.equal(git('rev-parse','HEAD^').toString().trim(),r1Head);
    const allowed=['qa/e2e/isolation.spec.mjs','qa/e2e/persistence.spec.mjs','qa/fixtures/preview.mjs',
      'qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs'];
    assert.deepEqual(git('diff','--name-only',r1Head,'HEAD').toString().trim().split('\n').sort(),allowed.sort());
    for(const spec of ['qa/e2e/persistence.spec.mjs','qa/e2e/isolation.spec.mjs']){
      const original=git('show',r1Head+':'+spec).toString();
      const expected=original.replaceAll("x.open('zakupy')","x.reloadAndSync('zakupy',weekPath)")
        .replaceAll("x.open('nawodnienie')","x.reloadAndSync('nawodnienie',weekPath)");
      assert.equal(readFileSync(spec,'utf8'),expected);
    }
    console.log('R2B_R2A_HARNESS_SCOPE=PASS');
    console.log('R2B_R2A_ORIGINAL_ASSERTIONS=RETAINED');
  }
  if(r1){
    assert.ok(r2b);
    assert.equal(git('rev-parse',r2bHead+'^{tree}').toString().trim(),'bba196475031a44001d5dab4021c371ee56dd113');
    assert.equal(git('rev-parse','HEAD^').toString().trim(),r2bHead);
    const allowed=['qa/e2e/isolation.spec.mjs','qa/e2e/layout.spec.mjs','qa/e2e/persistence.spec.mjs',
      'qa/fixtures/preview.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs'];
    assert.deepEqual(git('diff','--name-only',r2bHead,'HEAD').toString().trim().split('\n').sort(),allowed.sort());
    console.log('R2B_R1_HARNESS_SCOPE=PASS');
  }
  assert.deepEqual(git('diff','--name-only',parent,r2b?r2aHarness:'HEAD').toString().trim().split('\n').sort(),paths);
  if(r2b&&!r1&&!reload&&!ui&&!sp&&!pf&&!pf03&&!sr3){
    assert.equal(git('rev-parse',base+'^{tree}').toString().trim(),'5b9fcd33f902b7f32228440b3b0bab3389335d9a');
    assert.equal(git('rev-parse','HEAD^').toString().trim(),base);
    const allowed=[
      'qa/playwright.config.mjs','qa/preview/server.mjs','qa/fixtures/preview.mjs','qa/fixtures/synthetic.mjs',
      'qa/e2e/layout.spec.mjs','qa/e2e/persistence.spec.mjs','qa/e2e/isolation.spec.mjs','qa/acceptance/r2.json',
      'qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','qa/scripts/verify-report.mjs','docs/qa/r2-runbook.md'
    ];
    const changed=git('diff','--name-only',base,'HEAD').toString().trim().split('\n').sort();
    assert.deepEqual(changed,allowed.sort());
    assert.deepEqual(git('diff',base,'HEAD','--','tests','public','worker','drizzle','scripts','package.json','qa/package-lock.json'),Buffer.alloc(0));
    console.log('R2B_HARNESS_SCOPE=PASS');
  }
  const original=git('show','87cb781992ddad1d65386c971d2f50567eb1e1d9:qa/e2e/foundation.spec.mjs').toString();
  const actual=readFileSync('qa/e2e/foundation.spec.mjs','utf8');
  const assertions=s=>s.split('\n').filter(l=>l.trimStart().startsWith('expect(')||l.trimStart().startsWith('await expect')||l.trimStart().startsWith('if(info.project.use.hasTouch)expect('));
  const originalAssertions=assertions(original);
  assert.equal(originalAssertions.length,33);
  const retained=originalAssertions.filter(l=>l.trim()!=='if(info.project.use.hasTouch)expect(metrics.touch).toBeGreaterThan(0);');
  assert.equal(retained.length,32);
  let index=0;
  for(const l of actual.split('\n'))if(l===retained[index])index++;
  assert.equal(index,32);
  assert.ok(actual.includes("if(env.engine==='chromium')expect(metrics.touch).toBeGreaterThan(0);"));
  console.log('R2AR3_ORIGINAL_ASSERTIONS_RETAINED=32/32');
  console.log('R2AR3_TOUCH_CONTRACT=V2');
  assert.equal(git('rev-parse',approved+'^{tree}').toString().trim(),'739f1be6c476d23d564542ef1e9b374ad9b6650f');
  assert.equal(git('rev-parse',baseline+'^{tree}').toString().trim(),'451847eba2bdca5a7871a24c5f7a2cd32fa1ac52');
  if(!ui&&!sp&&!pf&&!pf03&&!sr3)assert.equal(git('diff','--name-only',baseline,'HEAD','--','public','worker','drizzle','scripts','package.json','tests/preview.mjs').toString().trim(),'');
  assert.equal(JSON.parse(readFileSync('package.json','utf8')).version,'2.43.3');
  assert.equal(hash(readFileSync('qa/package-lock.json')),'2423bb463dd38ca5865b33cac7b25d4e6f48d509ce5092b03df0cc66c3da87be');
  assert.deepEqual(verifyMigrationIntegrity(),{migrations:7,journalEntries:7});
  const m=JSON.parse(readFileSync('tests/fixtures/migration-integrity-v1.json','utf8'));
  const sources=[
    [2,'219a205fd89e8da1b5ded34618a1a0e4ffd21de1','23e01e65001b52a807879c6dec7d04a40a69f809',5],
    [7,'c76f0df8b5318f8131d7ae76138ac509856c852b','79b9142cef420d6d3972edcb607763955f2bb87f',6],
    [8,baseline,'451847eba2bdca5a7871a24c5f7a2cd32fa1ac52',7]
  ];
  assert.deepEqual(m.sources.map(s=>[s.issue,s.commit,s.tree,s.entryCount]),sources);
  for(const s of m.sources){
    assert.equal(git('rev-parse',s.commit+'^{tree}').toString().trim(),s.tree);
    const jr=git('show',s.commit+':drizzle/meta/_journal.json');
    assert.equal(hash(jr),s.journalSha256);
    assert.deepEqual(JSON.parse(jr),{...m.journal.value,entries:m.journal.value.entries.slice(0,s.entryCount)});
    for(const f of m.migrations.slice(0,s.entryCount))assert.equal(hash(git('show',s.commit+':drizzle/'+f.path)),f.sha256);
    assert.deepEqual(git('ls-tree','-r','--name-only',s.commit,'--','drizzle').toString().trim().split('\n').sort(),[...m.migrations.slice(0,s.entryCount).map(f=>'drizzle/'+f.path),'drizzle/meta/_journal.json'].sort());
  }
  console.log('R2A_SOURCE_DIFF=PASS');
  console.log('R2A_LOCK_INTEGRITY=PASS');
  console.log('R2A_MIGRATION_PROVENANCE=3/3');
  console.log('R2A_SOURCE_VERIFY=PASS');
}catch{console.log('R2A_SOURCE_VERIFY=FAIL');process.exitCode=1;}
