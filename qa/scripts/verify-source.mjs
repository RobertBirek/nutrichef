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
  const paths=['.github/workflows/qa-playwright-r2.yml','qa/package.json','qa/package-lock.json','qa/playwright.config.mjs','qa/preview/server.mjs','qa/fixtures/preview.mjs','qa/e2e/foundation.spec.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs','docs/qa/r2-runbook.md'].sort();
  assert.deepEqual(git('diff','--name-only',approved,'HEAD').toString().trim().split('\n').sort(),paths);
  const r2a='87cb781992ddad1d65386c971d2f50567eb1e1d9';
  const diagnostics=['qa/e2e/foundation.spec.mjs','qa/reporters/sanitized.mjs','qa/scripts/verify-source.mjs'];
  const diff=git('diff','--name-only',r2a,'HEAD').toString().trim().split('\n').sort();
  assert.deepEqual(diff,diagnostics.sort());
  const original=git('show',r2a+':qa/e2e/foundation.spec.mjs').toString();
  const actual=readFileSync('qa/e2e/foundation.spec.mjs','utf8');
  const assertions=s=>s.split('\n').filter(l=>l.trimStart().startsWith('expect(')||l.trimStart().startsWith('await expect')||l.trimStart().startsWith('if(info.project.use.hasTouch)expect('));
  assert.equal(assertions(original).length,33);
  assert.deepEqual(assertions(actual),assertions(original));
  console.log('R2AR1_ASSERTIONS_UNCHANGED=33/33');
  assert.equal(git('rev-parse',approved+'^{tree}').toString().trim(),'739f1be6c476d23d564542ef1e9b374ad9b6650f');
  assert.equal(git('rev-parse',baseline+'^{tree}').toString().trim(),'451847eba2bdca5a7871a24c5f7a2cd32fa1ac52');
  assert.equal(git('diff','--name-only',baseline,'HEAD','--','public','worker','drizzle','scripts','package.json','tests/preview.mjs').toString().trim(),'');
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
