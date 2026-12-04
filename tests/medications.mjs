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
    await expectOK(f.call("update_medication_settings",edit(2,"revoke",{settings:{mcp_enabled:false}})));
    assert.equal((await rpc()).data.result.isError,true);
    const denied=await f.request("/mcp",{jsonrpc:"2.0",id:2,method:"tools/call",
      params:{name:"write_medication",arguments:edit(3,"denied",{medication:product})}});
    assert.equal(denied.data.result.isError,true);
    assert.equal((await expectOK(f.call("list_medications"))).revision,3);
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
    const logs=[], log=console.error;
    let failure;
    try {
      console.error=(...args)=>logs.push(args.join(" "));
      failure=await f.call("record_medication_intake",payload);
    } finally {console.error=log;}
    assert.ok(!JSON.stringify(logs).includes("synthetic private data"));
    assert.ok(!JSON.stringify(logs).includes(product.name));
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

test("NC-004B-R2 B01/B08: dawka potwierdzona przed terminem, jawne mapowanie i konflikt równoległy",async()=>{
  const f=fixture();
  try {
    f.upgrade();
    const item=(await expectOK(f.call("write_medication",edit(0,"item-integrity",{medication:product})))).records[0];
    const tomorrow=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
    const plan={medication_id:item.id,start:tomorrow,mode:"scheduled",times:[{time:"18:00",amount:1}]};
    const saved=await expectOK(f.call("write_medication_schedule",edit(1,"initial-integrity",{schedule:plan})));
    const id=saved.records[0].id;
    const args={start:tomorrow,end:tomorrow};
    const original=(await expectOK(f.call("get_medication_schedule",args))).occurrences[0];
    const entry={occurrence_id:original.id,medication_id:item.id,status:"taken",
      at:new Date().toISOString(),amount:1,unit:"tablet"};
    const attempts=await Promise.all(["a","b"].map(key=>f.call("record_medication_intake",edit(2,key,{entries:[entry]}))));
    assert.deepEqual(attempts.map(row=>row.status).sort(),[200,409]);
    const key=attempts[0].status===200?"a":"b";
    assert.equal((await expectOK(f.call("record_medication_intake",edit(2,key,{entries:[entry]})))).replayed,true);
    assert.equal((await f.call("record_medication_intake",edit(2,key,{entries:[{...entry,amount:2}]}))).status,400);
    const moved={...plan,times:[{time:"19:00",amount:2}]};
    assert.equal((await f.call("write_medication_schedule",edit(3,"ambiguous",{id,schedule:moved}))).status,400);
    await expectOK(f.call("write_medication_schedule",edit(3,"mapped",{id,schedule:{...moved,replacements:[{from:"18:00",to:"19:00"}]}})));
    const result=(await expectOK(f.call("get_medication_schedule",args))).occurrences;
    assert.equal(result.length,1);
    assert.equal(result[0].id,original.id);
    assert.equal(result[0].scheduled_local,tomorrow+"T18:00");
    assert.equal(result[0].amount,1);
    await expectOK(f.call("write_medication_schedule",edit(4,"suspend",{id,schedule:{...moved,status:"suspended"}})));
    await expectOK(f.call("write_medication_schedule",edit(5,"finish",{id,schedule:{...moved,status:"ended"}})));
    await expectOK(f.call("write_medication",edit(6,"archive",{id:item.id,medication:{...product,archived:true}})));
    assert.deepEqual((await expectOK(f.call("get_medication_schedule",args))).occurrences,result);
  } finally {f.db.close();}
});

test("NC-004B-R2 B02/B03/B06/B07: filtry, opóźniona partia i rzeczywiste czasy",async()=>{
  const f=fixture();
  try {
    f.upgrade();
    const item=(await expectOK(f.call("write_medication",edit(0,"product-audit",{medication:product})))).records[0];
    const tomorrow=new Date(Date.parse(day)+86400000).toISOString().slice(0,10);
    const dayAfter=new Date(Date.parse(day)+2*86400000).toISOString().slice(0,10);
    const timing={time:"23:59",amount:2,meal_relation:"after",interval_minutes:15,beverage_relation:"before",beverage_interval_minutes:5};
    await expectOK(f.call("write_medication_schedule",edit(1,"audit-schedule",{schedule:{medication_id:item.id,start:tomorrow,
      mode:"scheduled",weekdays:[new Date(tomorrow+"T12:00:00Z").getUTCDay()||7],times:[timing]}})));
    await expectOK(f.call("write_medication_stock",edit(2,"future-lot",{lot:{medication_id:item.id,
      units:5,bought_on:dayAfter,expires_on:"2099-12-31",minimum:3}})));
    const stock=await expectOK(f.call("get_medication_stock"));
    assert.equal(stock.horizon_days,30);
    assert.equal(stock.totals[0].units,0);
    assert.equal(stock.totals[0].first_shortage,tomorrow);
    const id=(await expectOK(f.call("get_medication_schedule",{start:tomorrow}))).occurrences[0].id;
    const at=new Date( Date.parse(day+"T12:00:00Z")-86400000).toISOString();
    const mealDay=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date(at));
    const localDate=new Date(mealDay+"T12:00:00Z"),slot=(localDate.getUTCDay()+6)%7;
    const week=new Date(Date.parse(mealDay)-slot*86400000).toISOString().slice(0,10);
    f.db.prepare("INSERT INTO nutrichef_weeks VALUES (?,?,?,?)").run(f.owner,week,1,JSON.stringify({days:{[slot]:{0:{name:"Syntetyczny posiłek"}}}}));
    f.db.prepare("INSERT INTO nutrichef_hydration VALUES (?,?,?,?,?)").run(f.owner,"entry","drink-audit",mealDay,
      JSON.stringify({id:"drink-audit",at:new Date(Date.parse(at)+1000).toISOString(),status:"drunk"}));
    const context=await expectOK(f.request("/api/medications/context",{start:mealDay,end:mealDay}));
    assert.equal(context.meals[0].name,"Syntetyczny posiłek");
    assert.equal(context.drinks[0].id,"drink-audit");
    const entry={occurrence_id:id,medication_id:item.id,status:"taken",amount:2,unit:"tablet",at,meal:{day:mealDay,slot:0},beverage_id:"drink-audit"};
    const confirmed=(await expectOK(f.call("record_medication_intake",edit(3,"audit-intake",{entries:[entry]})))).records[0];
    assert.deepEqual(confirmed.adherence,{meal:"unknown",beverage:"noncompliant"});
    {
      const updated=(await expectOK(f.call("update_medication_intake",edit(4,"audit-timing",{
        id,entry:{...entry,meal_actual_at:new Date(Date.parse(at)-20*60000).toISOString()}
      })))).records[0];
      assert.equal(updated.adherence.meal,"compliant");
    }
    const found=await expectOK(f.call("get_medication_history",{history_type:"intakes",start:mealDay,end:mealDay,
      medication_id:item.id,status:"taken",limit:1}));
    assert.equal(found.entries[0].id,id);
    assert.equal((await expectOK(f.call("get_medication_history",{history_type:"intakes",start:tomorrow,status:"taken"}))).entries.length,0);
    const ops=await expectOK(f.call("get_medication_history",{history_type:"operations",start:day,end:day,limit:1}));
    assert.equal(ops.events.length,1);
    assert.equal(ops.next_offset,1);
    assert.equal((await expectOK(f.call("get_medication_history",{history_type:"operations",start:tomorrow,end:tomorrow}))).events.length,0);
    const report=await expectOK(f.call("get_medication_report",{start:tomorrow,end:tomorrow}));
    assert.equal(report.regularity,null);
  } finally {f.db.close();}
});

test("NC-004B-R2 B08: osiem niepustych tabel przed 0006, pełna kopia przy limicie i odrzucenie",async()=>{
  const f=fixture(),u=f.owner;
  const records=[
    ["nutrichef_weeks",[u,day,7,"{}"]],
    ["nutrichef_registry",[u,8,"{}"]],
    ["nutrichef_history",[51,u,day,"synthetic","[]","2026-01-01T10:00:00Z",0]],
    ["nutrichef_plan_runs",[u,"plan",day,7,8,"{}",876543,null]],
    ["nutrichef_recipe_versions",[u,"recipe",3,"{}","2026-01-01T10:00:00Z"]],
    ["nutrichef_hydration",[u,"entry","drink",day,"{}"]],
    ["nutrichef_hydration_events",[u,"event",4,"synthetic","[]",0]],
    ["nutrichef_hydration_revision",[u,4]]
  ];
  try {
    for(const [table,values] of records)f.db.prepare("INSERT INTO "+table+" VALUES ("+values.map(()=>"?").join(",")+")").run(...values);
    const dense=JSON.stringify({synthetic:"x".repeat(995000)});
    for(const [table] of records.filter(([name])=>["nutrichef_weeks","nutrichef_registry","nutrichef_plan_runs",
      "nutrichef_recipe_versions","nutrichef_hydration"].includes(name)))f.db.prepare("UPDATE "+table+" SET state=?").run(dense);
    const backup=()=>expectOK(f.request("/api/backup/recovery",{include_health:true}));
    const before=(await backup()).tables;
    f.upgrade();
    const after=await backup();
    for(const [table] of records) {
      assert.equal(before[table].length,1);
      assert.deepEqual(after.tables[table],before[table],table);
    }
    const restored=await restoreInMemory(after);
    try {assert.equal(restored.prepare("SELECT revision FROM nutrichef_hydration_revision").get().revision,4);}
    finally {restored.close();}
    f.db.prepare("UPDATE nutrichef_registry SET state=?").run(JSON.stringify({synthetic:"x".repeat(1048576)}));
    const failure=await f.request("/api/backup/recovery",{include_health:true});
    assert.equal(failure.status,400);
    assert.ok(!JSON.stringify(failure.data).includes("xxxxx"));
  } finally {f.db.close();}
});

async function withMedicationClock(t,run) {
  t.mock.timers.enable({apis:["Date"],now:new Date("2026-12-04T08:59:00Z")});
  const f=fixture();
  const today="2026-12-04";
  let revision=0;
  try {
    f.upgrade();
    const write=async(tool,key,values)=>{
      const result=await expectOK(f.call(tool,edit(revision,key,values)));
      revision=result.revision;
      return result.records[0];
    };
    const med=await write("write_medication","synthetic-product",{medication:product});
    const clock=time=>t.mock.timers.setTime(Date.parse(today+"T"+time+":00Z"));
    await run({f,today,write,med,clock,revision:()=>revision});
  } finally {f.db.close();}
}

test("R3-T01–T03: minuta cutover, oba przesunięcia i zachowanie historii",async t=>{
  await withMedicationClock(t,async({f,today,write,med,clock,revision})=>{
    const plan={medication_id:med.id,start:today,mode:"scheduled",
      times:["08:00","10:00","12:00","14:00"].map(time=>({time,amount:1}))};
    const schedule=await write("write_medication_schedule","r3-plan",{schedule:plan});
    const id=schedule.id;
    const entries=async(start=today)=>(await expectOK(f.call("get_medication_schedule",{start}))).occurrences;
    const original=await entries();
    const early=original.find(row=>row.scheduled_local.endsWith("10:00"));
    const confirmed=await write("record_medication_intake","r3-early",{entries:[{
      occurrence_id:early.id,medication_id:med.id,status:"taken",amount:1,unit:"tablet",at:new Date().toISOString()
    }]});
    clock("09:00");
    const changed={...plan,times:["11:00","12:00","13:00","09:30"].map(time=>({time,amount:2})),
      replacements:[{from:"08:00",to:"11:00"},{from:"10:00",to:"13:00"},{from:"14:00",to:"09:30"}]};
    assert.equal((await f.call("write_medication_schedule",edit(revision(),"r3-back",{id,schedule:changed}))).status,400);
    assert.deepEqual((await entries()).map(row=>row.id),original.map(row=>row.id));
    await write("write_medication_schedule","r3-confirm-back",{id,schedule:{...changed,accept_elapsed_replacements:true}});
    const current=await entries();
    assert.deepEqual(current.map(row=>row.scheduled_local.slice(-5)),["08:00","10:00","12:00"]);
    assert.equal(current[0].status,"unconfirmed");
    assert.equal(current[0].amount,1);
    assert.deepEqual(current[1],confirmed);
    assert.equal(current[2].amount,2);
    assert.deepEqual((await entries("2026-12-05")).map(row=>row.scheduled_local.slice(-5)),["09:30","11:00","12:00","13:00"]);
    clock("11:30");
    await write("write_medication_schedule","r3-suspend",{id,schedule:{...changed,replacements:[],status:"suspended"}});
    const elapsed=current.map(row=>row===current[2]?{...row,status:"unconfirmed"}:row);
    assert.deepEqual(await entries(),elapsed);
    clock("11:45");
    await write("write_medication_schedule","r3-resume",{id,schedule:{...changed,replacements:[],status:"active"}});
    assert.deepEqual(await entries(),elapsed);
    await write("write_medication","r3-archive",{id:med.id,medication:{...product,archived:true}});
    clock("12:30");
    await write("write_medication","r3-unarchive",{id:med.id,medication:product});
    assert.deepEqual((await entries()).map(row=>row.id),current.map(row=>row.id));
  });
});

test("R3-T04: otwarty harmonogram tygodniowy uwzględnia dni aktywne i wykluczone",async t=>{
  await withMedicationClock(t,async({f,today,write,med})=>{
    await write("write_medication_schedule","weekly",{schedule:{medication_id:med.id,start:today,mode:"scheduled",
      weekdays:[1,5],times:[{time:"18:00",amount:1}]}});
    const {occurrences}=await expectOK(f.call("get_medication_schedule",{start:today,end:"2026-12-12"}));
    assert.deepEqual(occurrences.map(row=>row.day),["2026-12-04","2026-12-07","2026-12-11"]);
  });
});

test("R3-T05–T06: aktualna wersja doraźna, archiwizacja i korekta historyczna",async t=>{
  await withMedicationClock(t,async({f,today,write,med,clock,revision})=>{
    const plan={medication_id:med.id,start:today,mode:"as_needed",times:[]};
    const {id}=await write("write_medication_schedule","prn-active",{schedule:plan});
    const selectors=async()=>(await expectOK(f.call("get_medication_schedule"))).effective_as_needed.map(row=>row.medication.id);
    assert.deepEqual(await selectors(),[med.id]);
    const entry={occurrence_id:"prn-r3",medication_id:med.id,status:"taken",amount:1,unit:"tablet",at:new Date().toISOString()};
    await write("record_medication_intake","prn-confirm",{entries:[entry]});
    const rejected=async key=>assert.equal((await f.call("record_medication_intake",edit(revision(),key,{
      entries:[{...entry,occurrence_id:"prn-other",at:new Date().toISOString()}]
    }))).status,400);
    clock("09:00");
    for(const state of ["suspended","ended","active"]) {
      await write("write_medication_schedule","prn-state-"+state,{id,schedule:{...plan,status:state}});
      assert.deepEqual(await selectors(),state==="active"?[med.id]:[]);
      if(state!=="active")await rejected("rejected-"+state);
    }
    await write("write_medication","prn-archive",{id:med.id,medication:{...product,archived:true}});
    assert.deepEqual(await selectors(),[]);
    await rejected("rejected-archive");
    const corrected=await write("update_medication_intake","prn-history",{id:entry.occurrence_id,entry:{...entry,amount:2}});
    assert.equal(corrected.amount,2);
    await write("write_medication","prn-unarchive",{id:med.id,medication:product});
    assert.deepEqual(await selectors(),[med.id]);
  });
});

test("R3-T07: rozłączanie i ponowne przypisanie posiłku i napoju przez HTTP i MCP",async t=>{
  await withMedicationClock(t,async({f,today,write,med,revision})=>{
    const at=new Date().toISOString(),mealAt="2026-12-04T08:00:00Z",meal={day:today,slot:0};
    f.db.prepare("INSERT INTO nutrichef_weeks VALUES (?,?,?,?)").run(f.owner,"2026-11-30",1,JSON.stringify({days:{4:{0:{name:"QA"}}}}));
    f.db.prepare("INSERT INTO nutrichef_hydration VALUES (?,?,?,?,?)").run(f.owner,"entry","drink-r3",today,JSON.stringify({status:"drunk",at:mealAt}));
    await write("write_medication_schedule","links-plan",{schedule:{medication_id:med.id,start:today,mode:"scheduled",
      times:[{time:"10:00",amount:1,meal_relation:"after",beverage_relation:"after"}]}});
    const row=(await expectOK(f.call("get_medication_schedule"))).occurrences[0];
    const entry={occurrence_id:row.id,medication_id:med.id,status:"taken",amount:1,unit:"tablet",at};
    const links={meal,meal_actual_at:mealAt,beverage_id:"drink-r3"};
    const saved=await write("record_medication_intake","links-confirm",{entries:[{...entry,...links}]});
    assert.deepEqual(saved.adherence,{meal:"compliant",beverage:"compliant"});
    await write("update_medication_settings","links-mcp",{settings:{mcp_enabled:true}});
    const changes={id:row.id,entry:{...entry,meal_actual_at:null,beverage_actual_at:null}};
    const rpc=await f.request("/mcp",{jsonrpc:"2.0",id:1,method:"tools/call",
      params:{name:"update_medication_intake",arguments:edit(revision(),"links-clear-times",changes)}});
    assert.equal(rpc.data.result.isError??false,false);
    const cleared=rpc.data.result.structuredContent.records[0];
    assert.deepEqual(cleared.meal,meal);assert.equal(cleared.beverage_id,"drink-r3");
    assert.deepEqual(cleared.adherence,{meal:"unknown",beverage:"unknown"});
    assert.equal(cleared.meal_actual_at,null);assert.equal(cleared.beverage_actual_at,null);
    const update=async(key,patch)=>{
      const current=(await expectOK(f.call("get_medication_schedule"))).revision;
      return (await expectOK(f.call("update_medication_intake",edit(current,key,{id:row.id,entry:{...entry,...patch}})))).records[0];
    };
    const detached=await update("links-detach",{meal:null,beverage_id:null});
    assert.equal(detached.meal,undefined);assert.equal(detached.beverage_id,undefined);
    assert.equal(detached.meal_actual_at,null);assert.equal(detached.beverage_actual_at,null);
    assert.deepEqual((await update("links-restore",links)).adherence,saved.adherence);
    assert.deepEqual((await update("links-preserve",{})).adherence,saved.adherence);
  });
});

test("R3-T08/R3-T09: macierz regularności i cisza dla wszystkich przypomnień",async t=>{
  await withMedicationClock(t,async({f,today,write,med})=>{
    await write("write_medication_schedule","matrix",{schedule:{medication_id:med.id,start:today,mode:"scheduled",
      times:["06:00","06:30","07:00","07:30","08:00","18:00"].map(time=>({time,amount:1}))}});
    await write("write_medication_schedule","matrix-prn",{schedule:{medication_id:med.id,start:today,mode:"as_needed",times:[]}});
    const schedule=async()=>expectOK(f.call("get_medication_schedule"));
    const rows=(await schedule()).occurrences;
    const common={medication_id:med.id,unit:"tablet",amount:1,at:new Date().toISOString()};
    const statuses=["taken","taken_late","skipped","cancelled"];
    await write("record_medication_intake","matrix-intakes",{entries:[
      ...statuses.map((status,i)=>({...common,occurrence_id:rows[i].id,status})),
      {...common,occurrence_id:"prn-matrix",status:"taken"}
    ]});
    await write("write_medication_stock","matrix-lot",{lot:{medication_id:med.id,units:1,minimum:4,expires_on:today}});
    await write("update_medication_settings","matrix-remind",{settings:{reminders:true,refill_on:today}});
    const report=await expectOK(f.call("get_medication_report"));
    assert.deepEqual(report.occurrences.map(row=>row.status).sort(),[...statuses,"taken","planned","unconfirmed"].sort());
    assert.equal(report.due,4);assert.equal(report.confirmed,2);assert.equal(report.regularity,0.5);
    const reminders=(await schedule()).reminders;
    for(const prefix of ["low:","expiry:","upcoming:","refill:"])assert.ok(reminders.some(row=>row.id.startsWith(prefix)),prefix);
    assert.ok(reminders.some(row=>row.id===rows[4].id));
    assert.equal(reminders.length,5);
    await write("update_medication_settings","matrix-quiet",{settings:{quiet_from:"09:30",quiet_until:"10:30"}});
    assert.deepEqual((await schedule()).reminders,[]);
    await write("update_medication_settings","matrix-night",{settings:{quiet_from:"22:00",quiet_until:"10:00"}});
    assert.deepEqual((await schedule()).reminders,[]);
  });
});

test("R3-T11: kopia 2.43.3 i zgodność odtworzenia archiwów 2.43.x",async t=>{
  await withMedicationClock(t,async({f,med})=>{
    const archive=await expectOK(f.request("/api/backup/recovery",{include_health:true}));
    assert.equal(archive.manifest.appVersion,"2.43.3");
    assert.equal(Object.keys(archive.tables).length,11);
    for(const version of ["2.43.0","2.43.1","2.43.2","2.43.3"]) {
      const {manifestSha256,...fields}=archive.manifest;
      const manifest={...fields,appVersion:version};
      manifest.manifestSha256=await recoveryDigest(recoveryBytes(manifest));
      const restored=await restoreInMemory({...archive,manifest});
      try {
        const row=restored.prepare("SELECT id,state FROM nutrichef_medications WHERE kind='product'").get();
        assert.equal(row.id,med.id);assert.equal(JSON.parse(row.state).name,product.name);
      } finally {restored.close();}
    }
  });
});
