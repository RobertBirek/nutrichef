import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../dist/server/index.js";
import { testDatabase } from "./database.mjs";
import { decryptRecovery, encryptRecovery, recoveryBytes, recoveryDigest } from "../public/recovery.mjs";
import { restoreInMemory } from "../scripts/recovery-restore.mjs";

const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
const product={name:"Preparat syntetyczny",category:"other",form:"tablet",unit:"tablet",package_size:10,
  ingredients:[{name:"Składnik testowy A",strength:100,unit:"mg"},{name:"Składnik testowy B",strength:20,unit:"µg"}]};
function fixture() {
  const db=new DatabaseSync(":memory:"),env=testDatabase(()=>{},db);
  const apply=id=>db.exec(readFileSync(new URL("../drizzle/"+id,import.meta.url),"utf8"));
  apply("0005_nutrichef_hydration.sql");
  const owner="synthetic-owner";
  const request=async(path,data,user=owner)=>{
    const response=await worker.fetch(new Request("https://local.test"+path,{method:"POST",
      headers:{"Content-Type":"application/json","oai-authenticated-user-id":user},body:JSON.stringify(data)}),env);
    return {status:response.status,data:await response.json()};
  };
  return {db,owner,request,upgrade:()=>apply("0006_nutrichef_medications.sql"),
    call:(tool,args={},user=owner)=>request("/api/medications",{tool,args},user)};
}
async function expectOK(result) {
  const {status,data}=await result;
  assert.equal(status,200,JSON.stringify(data));
  return data;
}
const edit=(revision,idempotency_key,values)=>({expected_revision:revision,idempotency_key,...values});

test("NC-004B-R1 T01–T04, T29–T31, T37: kartoteka, jednostki, izolacja i kontrola dostępu",async()=>{
  const f=fixture();
  try {
    f.upgrade();
    const item=(await expectOK(f.call("write_medication",edit(0,"new",{medication:product})))).records[0];
    assert.deepEqual(item.ingredients,product.ingredients);
    assert.equal(item.unit,"tablet");
    assert.equal((await f.call("write_medication",edit(1,"bad",{medication:{...product,unit:"mg"}}))).status,400);
    assert.equal((await f.call("write_medication",edit(0,"outside",{id:item.id,medication:product}),"outsider")).status,400);
    assert.deepEqual((await expectOK(f.call("list_medications",{},"outsider"))).medications,[]);
    const rpc=()=>f.request("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"list_medications",arguments:{}}});
    assert.equal((await rpc()).data.result.isError,true);
    await expectOK(f.call("update_medication_settings",edit(1,"grant",{settings:{mcp_enabled:true}})));
    assert.equal((await rpc()).data.result.structuredContent.medications[0].id,item.id);
    const tools=await f.request("/mcp",{jsonrpc:"2.0",method:"tools/list"});
    assert.equal(new Set(tools.data.result.tools.map(tool=>tool.name)).size,70);
    const overview=await f.request("/mcp",{jsonrpc:"2.0",method:"tools/call",params:{name:"get_overview",arguments:{}}});
    assert.ok(!JSON.stringify(overview).includes(product.name));
  } finally {f.db.close();}
});

test("NC-004B-R1 T05–T07, T11–T20, T22, T32–T36: potwierdzenie grupowe, rollback, kopia i odtworzenie",async()=>{
  const f=fixture();
  try {
    f.db.prepare("INSERT INTO nutrichef_registry VALUES (?,?,?)").run(f.owner,7,"{}");
    const backup=async include_health=>expectOK(f.request("/api/backup/recovery",{include_health}));
    const original=await backup(true);
    const legacy={...original,manifest:{...original.manifest,appVersion:"2.42.1"}};
    const {manifestSha256,...fields}=legacy.manifest;
    legacy.manifest.manifestSha256=await recoveryDigest(recoveryBytes(fields));
    (await restoreInMemory(legacy)).close();
    f.upgrade();
    const after=await backup(true);
    assert.equal(Object.keys(original.tables).length,8);
    for(const [name,rows] of Object.entries(original.tables))assert.deepEqual(after.tables[name],rows,name);
    const item=(await expectOK(f.call("write_medication",edit(0,"create",{medication:product})))).records[0];
    const weekday=new Date(day+"T12:00:00Z").getUTCDay()||7;
    await expectOK(f.call("write_medication_schedule",edit(1,"schedule",{schedule:{medication_id:item.id,
      start:day,end:day,weekdays:[weekday],mode:"scheduled",times:[{time:"00:00",amount:1},{time:"00:01",amount:2}]}})));
    const schedule=await expectOK(f.call("get_medication_schedule"));
    const [first,second]=schedule.occurrences;
    assert.equal(schedule.occurrences.length,2);
    assert.equal(second.amount,2);
    const next=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
    assert.equal((await expectOK(f.call("get_medication_schedule",{start:next,end:next}))).occurrences.length,0);
    for(const [rev,key,expires_on,units] of [[2,"expired","2001-01-01",50],[3,"later","2099-12-31",5],[4,"earlier",day,1]])
      await expectOK(f.call("write_medication_stock",edit(rev,key,{lot:{medication_id:item.id,expires_on,units}})));
    const before=await expectOK(f.call("get_medication_stock"));
    const entry={occurrence_id:first.id,medication_id:item.id,status:"taken",
      at:new Date().toISOString(),amount:2,unit:"tablet"};
    const payload=edit(5,"taken",{entries:[entry,{occurrence_id:second.id,medication_id:item.id,status:"skipped"}]});
    f.db.exec("CREATE TRIGGER synthetic_abort BEFORE INSERT ON nutrichef_medications_events BEGIN SELECT RAISE(ABORT,'synthetic private data'); END");
    const failure=await f.call("record_medication_intake",payload);
    assert.equal(failure.status,409);
    assert.ok(!JSON.stringify(failure).includes("synthetic private data"));
    assert.deepEqual(await expectOK(f.call("get_medication_stock")),before);
    f.db.exec("DROP TRIGGER synthetic_abort");
    const saved=await expectOK(f.call("record_medication_intake",payload));
    const taken=saved.records.find(row=>row.id===first.id);
    assert.equal(taken.settlement[0].id,before.lots.find(row=>row.expires_on===day).id);
    assert.equal(taken.medication.ingredients[0].strength,100);
    assert.equal((await expectOK(f.call("record_medication_intake",payload))).replayed,true);
    assert.equal((await f.call("record_medication_intake",edit(6,"duplicate",{entries:[entry]}))).status,400);
    const report=await expectOK(f.call("get_medication_report"));
    assert.equal(report.regularity,0.5);
    const corrected=await expectOK(f.call("update_medication_intake",edit(6,"correct",{id:first.id,entry:{...entry,amount:20}})));
    assert.equal(corrected.records.find(row=>row.id===first.id).unsettled,14);
    await expectOK(f.call("undo_medication_change",edit(7,"undo",{event_id:"correct"})));
    assert.equal((await expectOK(f.call("get_medication_stock"))).lots.find(row=>row.expires_on==="2001-01-01").units,50);
    const arch=await backup(true);
    assert.equal(Object.keys(arch.tables).length,11);
    const password="synthetic-archive-password";
    const restored=await restoreInMemory(await decryptRecovery(await encryptRecovery(arch,password),password));
    try {
      for(const name of Object.keys(arch.tables).filter(name=>name.startsWith("nutrichef_medications")))
        assert.deepEqual(restored.prepare("SELECT * FROM "+name+" ORDER BY user_id,1").all(),f.db.prepare("SELECT * FROM "+name+" ORDER BY user_id,1").all());
    } finally {restored.close();}
    const limited=await backup(false);
    assert.equal(limited.manifest.status,"incomplete");
    assert.ok(!JSON.stringify(limited).includes(product.name));
    f.db.prepare("UPDATE nutrichef_medications SET state=? WHERE kind='product'").run(JSON.stringify({data:"x".repeat(1050000)}));
    assert.equal((await f.request("/api/backup/recovery",{include_health:true})).status,400);
  } finally {f.db.close();}
});

test("NC-004B-R1 T08–T10, T23–T27: doraźne, wersje, zmiana czasu i źródła reguł",async()=>{
  const f=fixture();
  try {
    f.upgrade();
    const a=(await expectOK(f.call("write_medication",edit(0,"a",{medication:product})))).records[0];
    const b=(await expectOK(f.call("write_medication",edit(1,"b",{medication:{...product,name:"Drugi syntetyczny"}})))).records[0];
    await expectOK(f.call("update_medication_settings",edit(2,"rules",{settings:{rules:[
      {medication_id:a.id,related_medication_id:b.id,scope:"medication",description:"Reguła testowa",severity:"info",source:"Syntetyczne źródło",verified_on:day},
      {medication_id:a.id,scope:"food",description:"Bez źródła",severity:"info"}
    ]}})));
    const analysis=await expectOK(f.call("check_medication_interactions",{medication_ids:[a.id,b.id]}));
    assert.deepEqual(analysis.duplicates,["składnik testowy a","składnik testowy b"]);
    assert.deepEqual(analysis.rules.map(rule=>rule.verification),["source-recorded","unverified"]);
    await expectOK(f.call("write_medication_schedule",edit(3,"prn",{schedule:{medication_id:a.id,start:day,mode:"as_needed",times:[]}})));
    assert.equal((await expectOK(f.call("get_medication_schedule"))).occurrences.length,0);
    const week=new Date(Date.parse(day)-((new Date(day+"T12:00:00Z").getUTCDay()+6)%7)*86400000).toISOString().slice(0,10);
    const slot=(new Date(day+"T12:00:00Z").getUTCDay()+6)%7;
    f.db.prepare("INSERT INTO nutrichef_weeks VALUES (?,?,?,?)").run(f.owner,week,1,JSON.stringify({days:{[slot]:{0:{name:"synthetic"}}}}));
    f.db.prepare("INSERT INTO nutrichef_hydration VALUES (?,?,?,?,?)").run(f.owner,"entry","drink",day,"{}");
    const saved=await expectOK(f.call("record_medication_intake",edit(4,"prn-entry",{entries:[{occurrence_id:"prn-synthetic",
      medication_id:a.id,status:"taken",amount:1,unit:"tablet",at:new Date().toISOString(),meal:{day,slot:0},beverage_id:"drink"}]})));
    assert.equal(saved.records[0].beverage_id,"drink");
    assert.deepEqual(saved.records[0].meal,{day,slot:0});
    assert.equal(saved.records[0].unsettled,1);
    const place=(id,config)=>f.db.prepare("INSERT INTO nutrichef_medications VALUES (?,?,?,?,?)")
      .run(f.owner,"schedule",id,config.start,JSON.stringify({id:"dst",medication:b,mode:"scheduled",status:"active",...config}));
    place("dst.1",{revision:1,start:"2026-03-29",times:[{time:"02:30",amount:1}]});
    place("dst.2",{revision:2,start:"2026-10-25",times:[{time:"02:30",amount:2}]});
    place("dst.3",{revision:3,start:"2026-10-25",cutover:"10:00",times:[{time:"22:00",amount:3}]});
    const spring=(await expectOK(f.call("get_medication_schedule",{start:"2026-03-29",end:"2026-03-29"}))).occurrences[0];
    assert.equal(spring.scheduled_at,null);
    assert.equal(spring.status,"unconfirmed");
    const autumn=(await expectOK(f.call("get_medication_schedule",{start:"2026-10-25",end:"2026-10-25"}))).occurrences;
    assert.equal(autumn[0].scheduled_at,"2026-10-25T00:30:00.000Z");
    assert.equal(autumn[0].id,"dst.2.2026-10-25.02:30");
    assert.equal(autumn[1].amount,3);
  } finally {f.db.close();}
});

test("NC-004B-R1 T21, T28, T39: prognoza, przypomnienie bez tekstu medycznego i odczyty bez mutacji",async()=>{
  const f=fixture();
  try {
    f.upgrade();
    const item=(await expectOK(f.call("write_medication",edit(0,"seed",{medication:product})))).records[0];
    const tomorrow=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
    await expectOK(f.call("write_medication_schedule",edit(1,"next",{schedule:{medication_id:item.id,
      start:tomorrow,end:tomorrow,mode:"scheduled",times:[{time:"18:00",amount:2}]}})));
    await expectOK(f.call("write_medication_stock",edit(2,"lot",{lot:{medication_id:item.id,minimum:3,expires_on:tomorrow,units:1}})));
    const stock=await expectOK(f.call("get_medication_stock"));
    assert.deepEqual(stock.totals[0],{medication_id:item.id,units:1,minimum:3,low:true,first_shortage:tomorrow,projected_through:tomorrow});
    assert.equal(stock.expiring.length,1);
    await expectOK(f.call("update_medication_settings",edit(3,"remind",{settings:{reminders:true}})));
    await expectOK(f.call("write_medication_schedule",edit(4,"past",{schedule:{medication_id:item.id,start:day,
      mode:"scheduled",times:[{time:"00:00",amount:1}]}})));
    const view=await expectOK(f.call("get_medication_schedule"));
    assert.equal(view.occurrences[0].status,"unconfirmed");
    assert.ok(view.reminders.length>0);
    assert.ok(!JSON.stringify(view.reminders).includes(product.name));
    assert.deepEqual(await expectOK(f.call("get_medication_schedule")),view);
    assert.equal((await expectOK(f.call("get_medication_stock"))).lots[0].units,1);
  } finally {f.db.close();}
});
