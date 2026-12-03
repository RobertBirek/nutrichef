import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
    const changes=execFileSync("git",["diff","--name-only","a8461a4b87af04b523907db75b9e5fc66ea3a689","--","drizzle"],{encoding:"utf8"});
    assert.equal(changes.trim(),"");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'nutrichef_hydration%'").get().n,0);
    assert.equal(await recoveryDigest(recoveryBytes([])),"4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945");
  } finally { db.close(); }
});
