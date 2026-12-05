import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, cp, readFile, writeFile, mkdir } from "node:fs/promises";
import { verifyMigrationIntegrity } from "./migration-integrity.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import worker from "../dist/server/index.js";
import { testBinding, testDatabase } from "./database.mjs";
import { decryptRecovery, encryptRecovery, recoveryBytes, recoveryDigest, verifyRecovery } from "../public/recovery.mjs";
import { restoreInMemory, smokeRecovery } from "../scripts/recovery-restore.mjs";

const owner="fixture-recovery";
const week="2026-11-30";
const recipeId="45ce1c4f-4d38-4698-b462-87ce3ef342e8";
const unicode="Łódź, żółć, € 🎂\n\\";
const photo="data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQ/R/ujwIAAA==";

function seed(db) {
  const definition={id:recipeId,name:unicode,photo,ingredients:[{name:"Ryż",quantity:20,unit:"g"}],
    servings:1,minutes:5,portable:false,steps:["Ugotuj."]};
  const registry={products:[],stocks:[],recipes:[definition],receipts:[],prep:[],logs:[{id:"private-log",date:week,weight:70}],
    profile:{id:"profile",name:unicode}};
  db.prepare("INSERT INTO nutrichef_registry VALUES (?,?,?)").run(owner,11,JSON.stringify(registry));
  db.prepare("INSERT INTO nutrichef_registry VALUES (?,?,?)").run("other",7,JSON.stringify({...registry,logs:[],profile:{name:"Other account secret"}}));
  const plan=JSON.stringify({budget:400,days:{0:{0:{recipe:"owsianka",name:unicode}}},items:[]});
  db.prepare("INSERT INTO nutrichef_weeks VALUES (?,?,?,?)").run(owner,week,10,plan);
  const changes=JSON.stringify([[["logs","private-log"],null,registry.logs[0]]]);
  db.prepare("INSERT INTO nutrichef_history (id,user_id,week,title,changes,undone) VALUES (?,?,?,?,?,?)")
    .run(71,owner,week,unicode,changes,0);
  db.prepare("INSERT INTO nutrichef_recipe_versions (user_id,recipe_id,revision,state) VALUES (?,?,?,?)")
    .run(owner,recipeId,9,JSON.stringify({...definition,notes:unicode.repeat(11000)}));
  db.prepare("INSERT INTO nutrichef_plan_runs VALUES (?,?,?,?,?,?,?,?)")
    .run(owner,"run-one",week,10,11,plan,Date.now()+10000,"commit-one");
  db.exec("CREATE TABLE platform_secrets (secret TEXT); INSERT INTO platform_secrets VALUES ('sensitive-test-token')");
}

async function makeRequest(env,path,body,user=owner) {
  const headers={"Content-Type":"application/json"};
  if(user) headers["oai-authenticated-user-id"]=user;
  return worker.fetch(new Request("https://nutrichef.local"+path,{method:"POST",headers,body:JSON.stringify(body)}),env);
}
const download=(env,include=true,user=owner)=>makeRequest(env,"/api/backup/recovery",{include_health:include},user);

test("INFRA-T01–T08, T10–T15: kopia właściciela, szyfrowanie, sumy, historia i odtworzenie MCP",async()=>{
  const db=new DatabaseSync(":memory:"), env=testDatabase(()=>{},db);
  const password="haslo-testowe-o-duzej-dlugosci";
  seed(db);
  try {
    assert.equal((await download(env,true,"")).status,401);
    const foreign=await (await download(env,true,"other")).json();
    assert.equal(foreign.tables.nutrichef_weeks.length,0);
    assert.ok(!JSON.stringify(foreign).includes("private-log"));
    const response=await download({...env,SECRET:"test-env-secret"});
    assert.equal(response.status,200);
    assert.match(response.headers.get("cache-control"),/no-store/);
    const bundle=await response.json();
    const manifest=await verifyRecovery(bundle);
    assert.equal(manifest.sourceSha,execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim());
    assert.equal(manifest.consistency,"single-d1-batch");
    assert.equal(manifest.status,"logically-complete");
    assert.equal(manifest.restoreTest,"unverified");
    assert.deepEqual(Object.keys(manifest.tables).sort(),[
      "nutrichef_history","nutrichef_plan_runs","nutrichef_recipe_versions","nutrichef_registry","nutrichef_weeks"
    ]);
    assert.ok(Object.values(manifest.tables).every(summary=>summary.count===1));
    assert.equal(JSON.parse(bundle.tables.nutrichef_recipe_versions[0].state).notes,unicode.repeat(11000));
    assert.equal(bundle.tables.nutrichef_weeks[0].revision,10);
    assert.equal(bundle.tables.nutrichef_registry[0].revision,11);
    assert.equal(bundle.tables.nutrichef_history[0].id,71);
    assert.equal(bundle.tables.nutrichef_plan_runs[0].commit_key,"commit-one");
    assert.deepEqual(manifest.files.map(item=>item.type),["image/webp"]);
    assert.equal(manifest.files[0].locations.length,2);
    assert.ok(!/sensitive-test-token|test-env-secret|Other account secret/.test(JSON.stringify(bundle)));
    const limited=await (await download(env,false)).json();
    assert.equal(limited.manifest.status,"incomplete");
    assert.equal(limited.tables.nutrichef_history.length,0);
    assert.equal(limited.tables.nutrichef_plan_runs.length,0);
    assert.ok(!JSON.stringify(limited).includes("private-log"));
    await assert.rejects(restoreInMemory(limited),/nie jest pełna/);
    const encrypted=await encryptRecovery(bundle,password);
    assert.equal(encrypted.format,"nutrichef-recovery-encrypted");
    assert.ok(!JSON.stringify(encrypted).includes(owner));
    assert.notEqual((await encryptRecovery(bundle,password)).iv,encrypted.iv);
    await assert.rejects(decryptRecovery(encrypted,"zupelnie-inne-haslo"));
    const first=encrypted.ciphertext[0]==="A"?"B":"A";
    await assert.rejects(decryptRecovery({...encrypted,ciphertext:first+encrypted.ciphertext.slice(1)},password));
    const decoded=await decryptRecovery(encrypted,password);
    const corrupt=structuredClone(decoded);
    corrupt.tables.nutrichef_weeks[0].revision++;
    await assert.rejects(verifyRecovery(corrupt),/Niezgodna liczba rekordów, rozmiar lub suma tabeli/);
    const isolated=await restoreInMemory(decoded);
    try {
      await smokeRecovery(isolated,decoded);
      assert.deepEqual(isolated.prepare("SELECT * FROM nutrichef_history").all(),db.prepare("SELECT * FROM nutrichef_history").all());
      assert.equal(isolated.prepare("SELECT recipe_id FROM nutrichef_recipe_versions").get().recipe_id,recipeId);
      assert.equal(JSON.parse(isolated.prepare("SELECT state FROM nutrichef_registry").get().state).recipes[0].photo,photo);
      const rpc=(binding,name,args)=>makeRequest(binding,"/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}})
        .then(r=>r.json()).then(r=>r.result.structuredContent);
      for(const [name,args] of [["get_week",{week}],["get_registry",{collection:"recipes"}],
        ["get_registry",{collection:"logs"}],["get_history",{}]]) {
        const first=await rpc(env,name,args), second=await rpc(testBinding(isolated),name,args);
        assert.ok(first,name);
        assert.deepEqual(second,first,name);
      }
    } finally { isolated.close(); }
    assert.equal(db.prepare("SELECT revision FROM nutrichef_registry WHERE user_id=?").get(owner).revision,11);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM nutrichef_history").get().n,1);
  } finally { db.close(); }
});

test("INFRA-T09: zapis z drugiego połączenia podczas batch pozostawia jeden punkt odczytu",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"nutrichef-recovery-"));
  const file=join(dir,"test.db");
  const reader=new DatabaseSync(file);
  let writer;
  try {
    reader.exec("PRAGMA journal_mode=WAL");
    testDatabase(()=>{},reader);
    seed(reader);
    writer=new DatabaseSync(file);
    let writes=0;
    const binding=testBinding(reader,index=>{
      if(index===1) {
        writer.exec("BEGIN");
        writer.prepare("UPDATE nutrichef_weeks SET revision=30 WHERE user_id=?").run(owner);
        writer.prepare("UPDATE nutrichef_registry SET revision=31 WHERE user_id=?").run(owner);
        writer.exec("COMMIT");
        writes++;
      }
    });
    const data=await download(binding);
    assert.equal(data.status,200);
    const snapshot=await data.json();
    await verifyRecovery(snapshot);
    assert.equal(writes,1);
    assert.equal(snapshot.tables.nutrichef_weeks[0].revision,10);
    assert.equal(snapshot.tables.nutrichef_registry[0].revision,11);
    assert.equal(reader.prepare("SELECT revision FROM nutrichef_registry WHERE user_id=?").get(owner).revision,31);
  } finally {writer?.close();reader.close();await rm(dir,{recursive:true,force:true});}
});

test("INFRA: wykrycie obcięcia odpowiedzi, przekroczenia limitu i brak migracji",async()=>{
  const db=new DatabaseSync(":memory:"), env=testDatabase(()=>{},db);
  seed(db);
  try {
    const original=env.DB.batch.bind(env.DB);
    env.DB.batch=async commands=>{
      const results=await original(commands);
      results[2].results[0].state="{}";
      return results;
    };
    assert.equal((await download(env)).ok,false);
    env.DB.batch=original;
    db.prepare("UPDATE nutrichef_registry SET state=? WHERE user_id=?").run(JSON.stringify({data:"x".repeat(1050000)}),owner);
    assert.equal((await download(env)).ok,false);
    assert.deepEqual(verifyMigrationIntegrity(),{migrations:7,journalEntries:7});
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'nutrichef_hydration%'").get().n,0);
    assert.equal(await recoveryDigest(recoveryBytes([])),"4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945");
  } finally { db.close(); }
});

test("R4: pełna kopia i odtworzenie 0005 zachowują dane, historię, rewizje i izolację kont",async()=>{
  const db=new DatabaseSync(":memory:"), env=testDatabase(()=>{},db);
  try {
    seed(db);
    db.exec(readFileSync(new URL("../drizzle/0005_nutrichef_hydration.sql",import.meta.url),"utf8"));
    db.prepare("INSERT INTO nutrichef_hydration_revision VALUES (?,?)").run(owner,7);
    db.prepare("INSERT INTO nutrichef_hydration VALUES (?,?,?,?,?)").run(owner,"entry","water-one",week,'{"amount_ml":300}');
    db.prepare("INSERT INTO nutrichef_hydration VALUES (?,?,?,?,?)").run("other","entry","foreign-one",week,'{}');
    db.prepare("INSERT INTO nutrichef_hydration_events VALUES (?,?,?,?,?,?)").run(owner,"event-one",7,"request-one","[]",1);
    const response=await download(env);
    assert.equal(response.status,200);
    const bundle=await response.json();
    assert.equal((await verifyRecovery(bundle)).schemaVariant,"hydration-0005");
    assert.equal(Object.keys(bundle.tables).length,8);
    const decoded=await decryptRecovery(await encryptRecovery(bundle,"testowe-haslo-r4-bardzo-dlugie"),"testowe-haslo-r4-bardzo-dlugie");
    const restored=await restoreInMemory(decoded);
    try {
      for(const name of Object.keys(bundle.tables)) {
        const sql="SELECT * FROM "+name+" WHERE user_id=?";
        assert.deepEqual(restored.prepare(sql).all(owner),db.prepare(sql).all(owner),name);
      }
      assert.equal(restored.prepare("SELECT count(*) AS n FROM nutrichef_hydration").get().n,1);
      await smokeRecovery(restored,decoded);
    } finally { restored.close(); }
    const limited=await (await download(env,false)).json();
    assert.equal(limited.manifest.status,"incomplete");
    for(const name of Object.keys(limited.tables).filter(name=>name.startsWith("nutrichef_hydration")))
      assert.deepEqual(limited.tables[name],[]);
    const rpc=async(method,params)=> (await (await makeRequest(env,"/mcp",{jsonrpc:"2.0",id:1,method,params})).json()).result;
    const listed=await rpc("tools/list");
    assert.equal(listed.tools.length,70);
    assert.ok(listed.tools.some(tool=>tool.name==="get_hydration_report"));
    const schema=await rpc("tools/call",{name:"get_schema_info",arguments:{}});
    assert.equal(schema.structuredContent.data.physical_schema_variant,"hydration-0005");
  } finally {db.close();}
});

test("R4: nieznany schemat jest odrzucany przy eksporcie oraz w weryfikatorze mimo spójnych sum",async()=>{
  const db=new DatabaseSync(":memory:"),env=testDatabase(()=>{},db);
  try {
    const bundle=await (await download(env)).json();
    db.exec("CREATE TABLE nutrichef_unknown (user_id TEXT)");
    assert.equal((await download(env)).ok,false);
    bundle.schema.push({name:"nutrichef_unknown",tbl_name:"nutrichef_unknown",type:"table",sql:"CREATE TABLE nutrichef_unknown (user_id TEXT)"});
    bundle.manifest.schemaSha256=await recoveryDigest(recoveryBytes(bundle.schema));
    const {manifestSha256,...fields}=bundle.manifest;
    bundle.manifest.manifestSha256=await recoveryDigest(recoveryBytes(fields));
    await assert.rejects(verifyRecovery(bundle),/Nieznany schemat/);
    await assert.rejects(restoreInMemory(bundle),/Nieznany schemat/);
  } finally {db.close();}
});

test("R4: format kopii 2.41.3 bez identyfikatora wariantu nadal się odtwarza",async()=>{
  const db=new DatabaseSync(":memory:"),env=testDatabase(()=>{},db);
  try {
    seed(db);
    const bundle=await (await download(env)).json();
    const {schemaVariant,manifestSha256,...fields}=bundle.manifest;
    for(const version of ["2.41.3","2.41.4"]) {
    const legacy={...fields,appVersion:version,...(version==="2.41.4"?{schemaVariant}:{})};
    bundle.manifest={...legacy,manifestSha256:await recoveryDigest(recoveryBytes(legacy))};
    const restored=await restoreInMemory(bundle);
    try {
      assert.equal(restored.prepare("SELECT revision FROM nutrichef_registry").get().revision,11);
      await smokeRecovery(restored,bundle);
    } finally {restored.close();}
    }
  } finally {db.close();}
});

test("FINAL-T01–T05, T11: migracja, zapis Hydration Tracker i odtworzenie kompletnego konta",async()=>{
  const db=new DatabaseSync(":memory:"),env=testDatabase(()=>{},db);
  const rpc=async(binding,method,params)=>(await (await makeRequest(binding,"/mcp",{jsonrpc:"2.0",id:1,method,params})).json()).result;
  const call=async(binding,name,args={})=>{
    const reply=await rpc(binding,"tools/call",{name,arguments:args});
    assert.ok(!reply.isError, JSON.stringify(reply));
    return reply.structuredContent;
  };
  try {
    seed(db);
    const before=(await (await download(env)).json()).tables;
    db.exec(readFileSync(new URL("../drizzle/0005_nutrichef_hydration.sql",import.meta.url),"utf8"));
    const after=(await (await download(env)).json()).tables;
    for(const table of Object.keys(before)) assert.deepEqual(after[table],before[table]);
    const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
    const settings=await call(env,"update_hydration_settings",{expected_revision:0,idempotency_key:"goal-final",
      settings:{effective_on:today,target_ml:250,source:"user",reminders_enabled:false}});
    assert.equal(settings.revision,1);
    const intake=await call(env,"record_beverage_intake",{expected_revision:1,idempotency_key:"drink-final",
      entries:[{beverage_id:"still",volume_ml:250,at:new Date().toISOString(),status:"drunk"}]});
    assert.equal(intake.revision,2);
    const archive=await (await download(env)).json();
    assert.equal(archive.manifest.appVersion,"2.43.3");
    assert.equal(Object.keys(archive.tables).length,8);
    const restored=await restoreInMemory(archive);
    try {
      const isolated=testBinding(restored);
      const {tools}=await rpc(isolated,"tools/list");
      assert.equal(new Set(tools.map(tool=>tool.name)).size,70);
      for(const [name,args] of [["get_hydration_settings",{}],["get_hydration_report",{start:today,end:today}]])
        assert.deepEqual(await call(isolated,name,args),await call(env,name,args));
      for(const table of ["nutrichef_hydration","nutrichef_hydration_events","nutrichef_hydration_revision"]) {
        assert.ok(archive.tables[table].length>0);
        const sql="SELECT * FROM "+table+" WHERE user_id=?";
        assert.deepEqual(restored.prepare(sql).all(owner),db.prepare(sql).all(owner));
      }
    } finally {restored.close();}
    const limited=await (await download(env,false)).json();
    assert.ok(limited.manifest.exclusions.includes("hydration-and-its-history"));
    await assert.rejects(restoreInMemory(limited),/nie jest pełna/);
  } finally {db.close();}
});

test("FINAL-T10: diagnostyka nie ujawnia prywatnej wiadomości wyjątku",async()=>{
  const {recoveryStage}=await import("../scripts/recovery-restore.mjs");
  await assert.rejects(recoveryStage("odszyfrowanie",()=>{throw new Error("prywatny-wpis-lub-hasło");}),
    {message:"Błąd odtworzenia — odszyfrowanie."});
});

/* R1B: independent temporary copies; never mutate tracked migrations or the reference. */
const integrityFixture = async (fn) => {
  const temp = await mkdtemp(join(tmpdir(),"nc-migration-integrity-"));
  const drizzleDir = join(temp,"drizzle");
  const manifestPath = join(temp,"manifest.json");
  try {
    await cp(new URL("../drizzle/",import.meta.url),drizzleDir,{recursive:true});
    await cp(new URL("./fixtures/migration-integrity-v1.json",import.meta.url),manifestPath);
    await fn({drizzleDir,manifestPath});
  } finally { await rm(temp,{recursive:true,force:true}); }
};
const integrityCase = (id,mutate,code) => test(id,async()=>{
  await integrityFixture(async opts=>{
    await mutate(opts);
    assert.throws(()=>verifyMigrationIntegrity(opts),{code});
  });
});
const mutateSql = name => async ({drizzleDir}) => {
  const path = join(drizzleDir,name);
  const bytes = await readFile(path);
  bytes[0] ^= 1;
  await writeFile(path,bytes);
};
const mutateJournal = fn => async ({drizzleDir}) => {
  const path=join(drizzleDir,"meta","_journal.json");
  const value=JSON.parse(await readFile(path,"utf8"));
  fn(value);
  await writeFile(path,JSON.stringify(value,null,2)+"\n");
};
test("R1B-M01 portable manifest with no Git metadata",async()=>{
  await integrityFixture(async opts=>{
    assert.deepEqual(verifyMigrationIntegrity(opts),{migrations:7,journalEntries:7});
  });
});
integrityCase("R1B-M02 old SQL byte mutation",mutateSql("0000_nutrichef_weeks.sql"),"MIGRATION_HASH");
integrityCase("R1B-M03 hydration SQL byte mutation",mutateSql("0005_nutrichef_hydration.sql"),"MIGRATION_HASH");
integrityCase("R1B-M04 medications SQL byte mutation",mutateSql("0006_nutrichef_medications.sql"),"MIGRATION_HASH");
integrityCase("R1B-M05 missing SQL",async ({drizzleDir})=>rm(join(drizzleDir,"0001_nutrichef_registry.sql")),"MIGRATION_FILE_SET");
integrityCase("R1B-M06 unexpected SQL",async ({drizzleDir})=>writeFile(join(drizzleDir,"0007_unapproved.sql"),"SELECT 1;\n"),"MIGRATION_FILE_SET");
integrityCase("R1B-M07 unexpected directory",async ({drizzleDir})=>mkdir(join(drizzleDir,"unexpected")),"MIGRATION_FILE_SET");
integrityCase("R1B-M08 historical journal mutation",mutateJournal(j=>{j.entries[0].when++;}),"JOURNAL_ENTRIES");
integrityCase("R1B-M09 new journal mutation",mutateJournal(j=>{j.entries[6].when++;}),"JOURNAL_ENTRIES");
integrityCase("R1B-M10 reordered journal",mutateJournal(j=>{[j.entries[0],j.entries[1]]=[j.entries[1],j.entries[0]];}),"JOURNAL_ENTRIES");
integrityCase("R1B-M11 missing manifest",async ({manifestPath})=>rm(manifestPath),"MANIFEST_MISSING");
integrityCase("R1B-M12 invalid manifest",async ({manifestPath})=>writeFile(manifestPath,'{"schemaVersion":2}'),"MANIFEST_INVALID");
