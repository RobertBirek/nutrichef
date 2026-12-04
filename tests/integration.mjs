import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { test } from "node:test";
import worker from "../dist/server/index.js";
import { testDatabase } from "./database.mjs";
import { gramsPerPiece, validateMenu, validationChanges, prepPortionBalance, availableLeftover, prepMealSnapshot, plannedPurchase, scannedCatalogPackage, normalizePurchase, mealMorningTime, customRecipeMeal, plannerNotices, recipeForMeal, remainingTimerSeconds, comparePackages, analyze, isoAdd, profileDefaults, stockDeadline } from "../public/domain.js";

const week = "2026-11-30";
const apiWeek = "/api/weeks/" + week;
const user = "test_owner";
const existing = { budget: 390, days: { 0: { 0: { recipe: "owsianka", name: "Owsianka" } } }, items: [] };
let fixtureDatabase;
const sqlite = new DatabaseSync(":memory:");
const env = testDatabase(sqlite => {
  fixtureDatabase=sqlite;
  sqlite.prepare("INSERT INTO nutrichef_weeks (user_id, week, revision, state) VALUES (?, ?, ?, ?)")
    .run(user, week, 4, JSON.stringify(existing));
}, sqlite);
sqlite.exec(readFileSync(new URL("../drizzle/0005_nutrichef_hydration.sql",import.meta.url),"utf8"));

async function request(path, method = "GET", data, identity = user, extraHeaders = {}) {
  const headers = { "Content-Type": "application/json", ...extraHeaders };
  if (identity) headers["oai-authenticated-user-id"] = identity;
  const response = await worker.fetch(new Request("https://nutrichef.local" + path, { method, headers,
    body: data === undefined ? undefined : JSON.stringify(data) }), env);
  return { status: response.status, data: await response.json() };
}

async function rpc(method, params, identity) {
  return (await request("/mcp", "POST", { jsonrpc: "2.0", id: 1, method, params }, identity)).data.result;
}

async function tool(name, args, identity) {
  const result = await rpc("tools/call", { name, arguments: args }, identity);
  return result.isError ? result : result.structuredContent;
}

const blank = { products: [], stocks: [], recipes: [], prep: [], receipts: [], logs: [], profile: { ...profileDefaults } };
const product = { name: "Ryż", unit: "g", kind: "durable", aliases: ["ryż suchy"], packSize: 500, min: 100, max: 300 };
const ingredient = { name: "Ryż suchy", quantity: 240, unit: "g" };

test("migracja zachowuje dotychczasowe dane i cztery narzędzia MCP", async () => {
  assert.deepEqual((await request(apiWeek)).data, { revision: 4, state: existing });
  const result = await rpc("tools/list");
  assert.deepEqual(result.tools.slice(0, 4).map(entry => entry.name),
    ["get_week", "list_recipes", "update_meals", "update_shopping"]);
  assert.equal(result.tools.length, 70);
  assert.equal((await tool("get_capabilities",{})).data.app_version,"2.43.2");
  assert.equal((await tool("health_check",{})).data.database,"ok");
  const schemaInfo=(await tool("get_schema_info",{})).data;
  assert.equal(schemaInfo.schema_version,5);
  assert.equal(schemaInfo.physical_schema_variant,"hydration-0005");
  assert.deepEqual((await rpc("server/discover")).supportedVersions, ["2026-07-28"]);
  assert.equal((await tool("get_week", { week })).revision, 4);
  assert.ok((await tool("list_recipes", {})).recipes.length > 0);
});

test("izolacja danych, walidacja i konflikt równoległych operacji", async () => {
  assert.equal((await request("/api/registry", "GET", undefined, "")).status, 401);
  assert.equal((await request("/api/registry", "GET", undefined, user, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await tool("get_registry", { collection: "logs" }, "")).isError, true);
  assert.equal((await tool("get_week", { week }, "inna_osoba")).menu.length, 0);
  const create = { collection: "products", operation: "upsert", expected_revision: 0, record: product };
  const writes = await Promise.all([tool("write_registry", create), tool("write_registry", create)]);
  assert.equal(writes.filter(row => row.isError).length, 1);
  assert.equal(writes.find(row => !row.isError).revision, 1);
  assert.equal((await tool("get_registry", { collection: "products" }, "inna_osoba")).total, 0);
  const invalid = await tool("write_registry", { ...create, expected_revision: 1, record: { ...product, name: "Papryka", min: 9, max: 8 } });
  assert.equal(invalid.isError, true);
  assert.equal((await tool("get_registry", { collection: "products" })).revision, 1);
});

test("HTTP i MCP współdzielą dane, wszystkie rejestry przyjmują zapis, stary tydzień zachowuje budżet", async () => {
  let snapshot = (await request("/api/registry")).data;
  const rice = snapshot.data.products[0];
  const recipe = { name: "Ryż z warzywami", servings: 2, minutes: 12, portable: true, addedAlcohol: false,
    ingredients: [ingredient], steps: ["Ugotuj zgodnie z etykietą."], rating: 5,
    nutrition: { kcal: 400, protein: 12, fat: 10, carbs: 60, fiber: 5 } };
  async function add(collection, record) {
    const response = await request("/api/registry", "POST", { action: "write_registry", operation: "upsert",
      collection, record, expected_revision: snapshot.revision });
    assert.equal(response.status, 200, JSON.stringify(response.data));
    snapshot = response.data;
    const saved = await tool("get_registry", { collection, id: response.data.changed.id });
    assert.deepEqual(saved.records[0], response.data.changed);
    return response.data.changed.id;
  }
  const fixtureDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", dateStyle: "short" }).format(new Date());
  const firstLot = await add("stocks", { productId: rice.id, location: "pantry", quantity: 40, availableOn: fixtureDay, expiresOn: fixtureDay });
  const secondLot = await add("stocks", { productId: rice.id, location: "pantry", quantity: 80, availableOn: fixtureDay, expiresOn: isoAdd(fixtureDay, 2) });
  const recipeId = await add("recipes", recipe);
  await add("prep", { name: "Ryż", prepOn: week, useOn: isoAdd(week, 1), portions: 2, minutes: 12, location: "fridge", recipeId, status: "planned" });
  await add("receipts", { date: week, shop: "Test", alreadyCounted: false,
    lines: [{ name: "Ryż", productId: rice.id, unit: "g", quantity: 500, packages: 1, total: 6.5 }] });
  await add("logs", { date: week, weight: 99, minutes: 15, activity: "Spacer" });
  await add("profile", { name: "Test", mealsPerDay: 5, weeklyBudget: 450, cycleDays: 2, listLeadDays: 1, freshDays: 3,
    morningMinutes: 15, portableWeekdays: true });
  assert.equal((await request("/api/weeks/" + isoAdd(week, 7))).data.state.budget, 450);
  assert.equal((await request(apiWeek)).data.state.budget, 390);
  const consumed = await tool("consume_stock", { product_id: rice.id, quantity: 55, expected_revision: snapshot.revision });
  assert.deepEqual(consumed.record.map(item => [item.lotId, item.quantity]), [[firstLot, 40], [secondLot, 15]]);
  assert.equal((await tool("get_registry", { collection: "stocks" })).total, 1);
  const scheduled = await tool("schedule_recipe", { week, expected_revision: 4, date: isoAdd(week, 1), meal: "obiad", recipe_id: recipeId, servings: 1 });
  assert.equal(scheduled.revision, 5);
  assert.equal(scheduled.menu.find(item => item.meal === "obiad").ingredients[0].quantity, 120);
  const plan = (await request(apiWeek)).data;
  assert.equal(plan.state.days[1][2].meta.nutrition.kcal, 400);
  const legacy = await tool("update_shopping", { week, expected_revision: 5, action: "add", item: { name: "Jabłka", price: 4, bought: true } });
  assert.equal(legacy.spent_pln, 4);
  const budget = await tool("get_overview", { week, view: "budget" });
  assert.equal(budget.budget.actual, 10.5);
  const legacyMeals = await tool("update_meals", { week, expected_revision: 6,
    changes: [{ date: isoAdd(week, 2), meal: "kolacja", name: "Wpis z czatu" }] });
  assert.equal(legacyMeals.revision, 7);
  assert.equal((await request(apiWeek)).data.state.days[1][2].meta.nutrition.kcal, 400);
  assert.equal((await request(apiWeek, "PUT", { revision: 0, state: existing })).status, 409);
});

test("cykle, terminy po otwarciu, FEFO, opakowania, cena jednostkowa i MIN/MAX", () => {
  const rice = { ...product, id: "rice" };
  const milk = { id: "milk", name: "Mleko", aliases: [], unit: "ml", kind: "fresh", packSize: 1000, packPrice: 4 };
  const expiredMilk = { id: "old", productId: "milk", quantity: 500, location: "fridge", availableOn: "2026-11-28",
    openedOn: "2026-11-28", expiresOn: "2026-12-10", afterOpeningUntil: "2026-11-29" };
  assert.equal(stockDeadline(expiredMilk, milk, profileDefaults), "2026-11-29");
  const registry = { ...blank, products: [rice, milk], stocks: [
    { id: "a", productId: "rice", quantity: 100, location: "pantry", availableOn: week, expiresOn: isoAdd(week, 3) },
    { id: "b", productId: "rice", quantity: 50, location: "pantry", availableOn: week, expiresOn: isoAdd(week, 1) },
    expiredMilk
  ], receipts: [{ date: isoAdd(week, -1), shop: "Test", alreadyCounted: false, lines: [{ name: "Ryż", unit: "g", quantity: 1000, total: 12 }] }] };
  const state = { budget: 400, items: [], days: {
    0: { 0: { name: "Ryż", ingredients: [["Ryż suchy", 80, "g"], ["Mleko", 250, "ml"]], meta: { minutes: 10 } },
         1: { name: "Kanapka", ingredients: [], meta: { minutes: 10, portable: false } } },
    1: { 0: { name: "Ryż", ingredients: [["Ryż", 75, "g"]] } },
    4: { 0: { name: "Mleko", ingredients: [["Mleko", 200, "ml"]] } }
  } };
  const overview = analyze(week, state, registry, [], week);
  assert.deepEqual(overview.shopping.map(item => [item.start, item.end, item.prepareOn]),
    [[week, isoAdd(week, 1), isoAdd(week, -1)], [isoAdd(week, 2), isoAdd(week, 3), isoAdd(week, 1)],
      [isoAdd(week, 4), isoAdd(week, 6), isoAdd(week, 3)]]);
  const firstCycle = overview.shopping[0];
  assert.equal(firstCycle.lines.find(line => line.name === "Ryż").required, 5);
  assert.equal(firstCycle.lines.find(line => line.name === "Ryż").purchaseQuantity, 500);
  assert.equal(firstCycle.lines.find(line => line.name === "Ryż").cost, 6);
  assert.equal(overview.deadlines.find(lot => lot.id === "b").plannedUsed, 50);
  assert.equal(overview.deadlines.find(lot => lot.id === "old").plannedUsed, 0);
  assert.equal(overview.shopping[2].lines.find(line => line.name === "Mleko").purchaseQuantity, 1000);
  assert.equal(overview.priceHistory[0].perUnit, 12);
  assert.ok(overview.warnings.some(item => item.code === "morning"));
  assert.ok(overview.warnings.some(item => item.code === "portable"));
  const restock = analyze(week, { budget: 400, items: [], days: {} }, { ...registry, stocks: [] }, [], week);
  assert.equal(restock.inventory.find(item => item.name === "Ryż").plannedOverMax, true);
  assert.equal(restock.shopping[2].lines.find(item => item.name === "Ryż").packages, 1);
});

test("skan, przyjęcie, gotowanie, cofnięcie i odrębna późniejsza zmiana", async () => {
  const who="workflow_fixture";
  const call=(name,args)=>tool(name,args,who);
  const local=(path,method,body)=>request(path,method,body,who);
  const receipt=await call("write_registry",{collection:"receipts",operation:"upsert",expected_revision:0,record:{
    date:week,shop:"Test",alreadyCounted:false,lines:[{name:"Ryż",quantity:400,unit:"g",total:8}]}});
  const state={budget:400,days:{0:{2:{recipe:"",name:"Danie",ingredients:[["Ryż",100,"g"]]}}},items:[{name:"Ryż",bought:true,price:8}]};
  assert.equal((await local(apiWeek,"PUT",{revision:0,state})).status,200);
  const receive={week,week_revision:1,expected_revision:1,receipt_id:receipt.record.id,
    lines:[{index:0,quantity:400,location:"pantry",kind:"durable",shoppingIndex:0}]};
  const received=await call("receive_receipt",receive); assert.equal(received.revision,2,JSON.stringify(received));
  assert.equal((await call("receive_receipt",{...receive,week_revision:2,expected_revision:2})).isError,true);
  assert.equal((await call("get_overview",{week,view:"budget"})).budget.actual,8);
  const lot=(await call("get_registry",{collection:"stocks"})).records[0];
  const cook={week,week_revision:2,expected_revision:2,day:0,slot:2,portions:2,leftovers:1,lots:[{id:lot.id,quantity:200}]};
  assert.equal((await call("cook_meal",cook)).revision,3);
  assert.equal((await call("get_registry",{collection:"prep"})).records[0].portions,1);
  const event=(await call("get_history",{})).events[0];
  await call("write_registry",{expected_revision:3,collection:"products",operation:"upsert",record:{name:"Kasza",unit:"g",kind:"durable"}});
  assert.equal((await tool("undo_change",{id:event.id},"inny")).isError,true);
  assert.equal((await call("undo_change",{id:event.id})).undone,event.id);
  assert.equal((await call("get_registry",{collection:"stocks"})).records[0].quantity,400);
  assert.equal((await call("get_registry",{collection:"products"})).total,2);
  assert.equal((await call("get_registry",{collection:"prep"})).total,0);
  assert.equal((await call("undo_change",{id:event.id})).isError,true);
  const {parseReceiptText}=await import("../public/receipt-scan.mjs");
  const parsed=parseReceiptText("Kaufland\n2026-11-30\nPARAGON FISKALNY\nRYZ 2 szt x 4,00 8,00A\nSUMA PLN 8,00");
  assert.deepEqual(parsed.lines,[{name:"RYZ",unit:"szt",quantity:2,unitExplicit:true,total:8}]);
});

test("symulacja nie zapisuje tygodnia, a zatwierdzenie jest atomowe i idempotentne", async () => {
  const owner="planning_fixture";
  const args={week,week_revision:0,expected_revision:0,changes:[{date:week,meal:"obiad",name:"Plan testowy",ingredients:[]}]};
  const proposed=await tool("simulate_plan",args,owner);
  assert.equal(proposed.success,true,JSON.stringify(proposed));
  assert.equal((await request(apiWeek,"GET",undefined,owner)).data.revision,0);
  const commit={simulation_id:proposed.data.simulation_id,idempotency_key:"save-1"};
  assert.equal((await tool("commit_plan",commit,"other")).error.code,"NOT_FOUND");
  const result=await Promise.all([tool("commit_plan",commit,owner),tool("commit_plan",commit,owner)]);
  assert.deepEqual(result.map(r=>r.data.revision),[1,1]);
  assert.equal((await request(apiWeek,"GET",undefined,owner)).data.revision,1);
});

test("zmiana rejestru unieważnia symulację", async () => {
  const owner="planning_conflict";
  const proposed=await tool("simulate_plan",{week,week_revision:0,expected_revision:0,changes:[{
    date:week,meal:"obiad",name:"Plan testowy"
  }]},owner);
  assert.equal(proposed.success,true);
  await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},owner);
  const result=await tool("commit_plan",{simulation_id:proposed.data.simulation_id,idempotency_key:"save-2"},owner);
  assert.equal(result.error.code,"REVISION_CONFLICT");
  assert.equal((await request(apiWeek,"GET",undefined,owner)).data.revision,0);
});

test("prywatny eksport, wykluczenie monitoringu i odtworzenie identyfikatorów w osobnej bazie", async () => {
  const who="backup_fixture";
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},who);
  await tool("write_registry",{collection:"logs",operation:"upsert",expected_revision:1,record:{date:week,weight:98}},who);
  await request(apiWeek,"PUT",{revision:0,state:existing},who);
  const backupPath="/api/backup";
  assert.equal((await request(backupPath,"POST",{include_health:true},"")).status,401);
  assert.equal((await request(backupPath,"POST",{include_health:true},"other_backup")).data.weeks.length,0);
  const omitted=(await request(backupPath,"POST",{include_health:false},who)).data;
  assert.equal(omitted.registry.data.logs,undefined);
  assert.ok(omitted.history.every(event=>event.changes.every(([path])=>path[0]!=="logs")));
  const full=(await request(backupPath,"POST",{include_health:true},who)).data;
  assert.equal(full.registry.data.logs[0].weight,98);
  const sqlite=new DatabaseSync(":memory:");
  testDatabase(()=>{},sqlite);
  sqlite.prepare("INSERT INTO nutrichef_registry (user_id,revision,state) VALUES (?,?,?)")
    .run(who,full.registry.revision,JSON.stringify(full.registry.data));
  for (const row of full.weeks) sqlite.prepare("INSERT INTO nutrichef_weeks (user_id,week,revision,state) VALUES (?,?,?,?)")
    .run(who,row.week,row.revision,JSON.stringify(row.state));
  const recovered=sqlite.prepare("SELECT revision,state FROM nutrichef_registry WHERE user_id=?").get(who);
  assert.equal(recovered.revision,2);
  assert.equal(JSON.parse(recovered.state).products[0].id,created.record.id);
  assert.deepEqual(JSON.parse(sqlite.prepare("SELECT state FROM nutrichef_weeks WHERE user_id=?").get(who).state),full.weeks[0].state);
  sqlite.close();
});

test("paragon z powtórzonym numerem nie tworzy drugiego rekordu", async () => {
  const who="receipt_duplicate";
  const args={collection:"receipts",operation:"upsert",expected_revision:0,record:{
    date:week,shop:"Test",number:"R123",alreadyCounted:false,lines:[{name:"Ryż",quantity:400,unit:"g",total:8}]}};
  assert.ok((await tool("write_registry",args,who)).record.id);
  assert.equal((await tool("write_registry",{...args,expected_revision:1},who)).isError,true);
  assert.equal((await tool("get_registry",{collection:"receipts"},who)).total,1);
});

test("FEFO rozdziela partie między tygodnie i chroni rezerwacje przy rozchodzie", async () => {
  const who="reservation_fixture";
  const {week:current}=await tool("get_week",{},who);
  const later=isoAdd(current,7);
  const item=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},who);
  const stock=await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,record:{
    productId:item.record.id,quantity:400,location:"pantry",availableOn:current
  }},who);
  const entry={recipe:"",name:"Danie",ingredients:[["Ryż",300,"g"]]};
  for(const [date,day] of [[current,6],[later,0]]) {
    assert.equal((await request("/api/weeks/"+date,"PUT",{revision:0,state:{budget:400,items:[],days:{[day]:{2:entry}}}},who)).status,200);
  }
  const inventory=await tool("get_overview",{week:later,view:"inventory"},who);
  assert.deepEqual(inventory.reservations[0].allocations.map(row=>row.quantity),[300,100]);
  assert.equal(inventory.deadlines[0].quantity,400);
  const consume={product_id:item.record.id,quantity:1,expected_revision:stock.revision};
  assert.equal((await tool("consume_stock",consume,who)).isError,true);
  await tool("update_meals",{week:current,expected_revision:1,changes:[{date:isoAdd(current,6),meal:"obiad",remove:true}]},who);
  const available=await tool("get_overview",{week:later,view:"inventory"},who);
  assert.equal(available.reservations[0].free,100);
  assert.equal((await tool("consume_stock",consume,who)).revision,3);
});

test("warianty opakowań sortują pełne koszty, a brak ceny pozostaje widoczny", () => {
  const options=comparePackages(750,{packageVariants:[{size:250,price:4},{size:500,price:5},{size:1000,price:null}]});
  assert.deepEqual(options.map(row=>[row.size,row.count,row.cost,row.remaining]),[
    [500,2,10,250],[250,3,12,0],[1000,1,null,250]
  ]);
});

test("automatyczne menu tworzy symulację i zachowuje wpisane posiłki", async () => {
  const who="auto_menu_fixture";
  const {week:now}=await tool("get_week",{},who);
  const next=isoAdd(now,7);
  const state={days:{0:{2:{recipe:"",name:"Zostaje",ingredients:[]}}},items:[],budget:400};
  await request("/api/weeks/"+next,"PUT",{revision:0,state},who);
  const result=await tool("generate_menu",{week:next,week_revision:1,expected_revision:0,start:next,days:2},who);
  assert.equal(result.success,true,JSON.stringify(result));
  assert.equal(result.data.plan.days[0][2].name,"Zostaje");
  assert.ok(result.data.plan.days[1][2]);
  assert.ok(result.data.simulation_id);
  assert.deepEqual((await request("/api/weeks/"+next,"GET",undefined,who)).data.state,state);
});

test("przywracanie z podglądem zapisuje brakujące dane pod tymi samymi ID i blokuje konflikty",async()=>{
  const owner="restore_source";
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},owner);
  await request(apiWeek,"PUT",{revision:0,state:existing},owner);
  const backup=(await request("/api/backup","POST",{include_health:false},owner)).data;
  const target="restore_destination";
  const payload={backup,include_health:false};
  const path="/api/backup/restore";
  const preview=(await request(path,"POST",payload,target)).data;
  assert.deepEqual(preview.conflicts,[]);
  assert.equal(preview.additions.products,1);
  assert.equal((await tool("get_registry",{collection:"products"},target)).total,0);
  const apply={...payload,apply:true,registry_revision:preview.registry_revision,calendar_revision:preview.calendar_revision};
  assert.equal((await request(path,"POST",apply,target)).data.applied,true);
  assert.equal((await tool("get_registry",{collection:"products"},target)).records[0].id,created.record.id);
  assert.equal((await request(path,"POST",apply,target)).status,409);
  backup.weeks[0].state.budget=42;
  const conflict=(await request(path,"POST",payload,target)).data;
  assert.deepEqual(conflict.conflicts,["Tydzień "+week]);
  assert.equal((await request(apiWeek,"GET",undefined,target)).data.state.budget,390);
});

test("pełny tydzień generuje i zapisuje 35 posiłków, z zachowaniem śniadań na wynos",async()=>{
  const who="full_week_fixture";
  const {week:now}=await tool("get_week",{},who);
  const target=isoAdd(now,7);
  const recipe={name:"Kanapka testowa",servings:1,minutes:3,portable:true,addedAlcohol:false,
    ingredients:[ingredient],steps:["Przygotuj."]};
  const created=await tool("write_registry",{collection:"recipes",operation:"upsert",expected_revision:0,record:recipe},who);
  const args={week:target,week_revision:0,expected_revision:created.revision,start:target,days:7};
  const generated=await tool("generate_menu",args,who);
  assert.equal(generated.success,true,JSON.stringify(generated));
  assert.deepEqual(generated.data.unfilled,[]);
  assert.deepEqual(generated.data.coverage,{target:35,kept:0,added:35,missing:0});
  assert.equal(Object.values(generated.data.plan.days).flatMap(Object.values).length,35);
  for(let i=0;i<5;i++) {
    const slots=generated.data.plan.days[i];
    assert.equal(slots[1].meta.portable,true);
    assert.ok(slots[0].meta.minutes+slots[1].meta.minutes<=15);
  }
  assert.equal((await tool("get_week",{week:target},who)).revision,0);
  assert.equal((await tool("commit_plan",{simulation_id:generated.data.simulation_id,idempotency_key:"full-week"},who)).success,true);
  assert.equal((await tool("get_week",{week:target},who)).menu.length,35);
  const crossing=await tool("generate_menu",{...args,week_revision:1,start:isoAdd(target,1)},who);
  assert.equal(crossing.error.code,"VALIDATION_ERROR");
});

test("katalog kodów sprawdza cyfrę kontrolną, odpowiedniki GTIN i izolację kont",async()=>{
  const who="barcode_fixture";
  const code="4006381333931";
  const create={collection:"products",operation:"upsert",expected_revision:0,record:{...product,barcode:code}};
  const created=await tool("write_registry",create,who);
  assert.ok(created.record?.id);
  const lookup=await tool("lookup_barcode",{barcode:"0"+code},who);
  assert.equal(lookup.data.product.id,created.record.id);
  assert.equal((await tool("lookup_barcode",{barcode:code},"barcode_other")).data.product,null);
  assert.equal((await tool("lookup_barcode",{barcode:"4006381333932"},who)).error.code,"VALIDATION_ERROR");
  const duplicate=await tool("write_registry",{...create,expected_revision:1,record:{
    ...create.record,name:"Inny produkt",aliases:[],barcode:"0"+code
  }},who);
  assert.equal(duplicate.isError,true);
  const edited=await tool("write_registry",{...create,expected_revision:1,id:created.record.id,record:product},who);
  assert.equal(edited.record.barcode,code);
});

test("układ pulpitu jest trwały, zachowuje zgodność ze starszą edycją profilu i odrzuca duplikaty",async()=>{
  const who="dashboard_fixture";
  const {id,...profile}=profileDefaults;
  const layout=[{key:"budget",visible:true},{key:"today",visible:false}];
  const args={operation:"upsert",collection:"profile",id,expected_revision:0,record:{...profile,dashboardLayout:layout}};
  assert.equal((await tool("write_registry",args,who)).revision,1);
  assert.equal((await tool("write_registry",{...args,expected_revision:1,record:{...profile,name:"Nowa nazwa"}},who)).revision,2);
  assert.deepEqual((await tool("get_registry",{collection:"profile"},who)).records[0].dashboardLayout,layout);
  assert.equal((await tool("write_registry",{...args,expected_revision:2,record:{...profile,dashboardLayout:[layout[0],layout[0]]}},who)).isError,true);
});

test("tryb gotowania dobiera jednoznaczny przepis i odlicza od rzeczywistej daty zakończenia",()=>{
  const ingredients=[["Jabłko",100,"g"]];
  const built=[{id:"a",name:"Danie",ingredients}],custom=[{id:"b",name:"Danie",ingredients,servings:1}];
  assert.equal(recipeForMeal({recipe:"a"},built,custom),built[0]);
  assert.equal(recipeForMeal({name:"Danie",ingredients},built,custom),null);
  assert.equal(recipeForMeal({name:"Danie",ingredients},built,[]),built[0]);
  assert.equal(remainingTimerSeconds(61000,1001),60);
  assert.equal(remainingTimerSeconds(61000,60999),1);
  assert.equal(remainingTimerSeconds(61000,62000),0);
});

test("centrum przypomnień grupuje duplikaty i respektuje ustawienia profilu",()=>{
  const today="2026-11-30";
  const issue={day:today,code:"morning",text:"Przekroczony limit"};
  const analysis={week:today,deadlines:[],shopping:[{start:"2026-12-01",end:"2026-12-03",prepareOn:today,lines:[{}]}],
    budget:{actual:0,estimatedPurchases:0,limit:400},inventory:[],warnings:[issue,issue]};
  const data={profile:profileDefaults,prep:[]};
  const items=plannerNotices(analysis,data,today);
  assert.deepEqual(items.map(item=>item.kind),["shopping","plan"]);
  assert.deepEqual(plannerNotices(analysis,{...data,profile:{...profileDefaults,noticeMuted:["plan"]}},today).map(item=>item.kind),["shopping"]);
});

test("strata pomniejsza partię, chroni rewizję i daje się cofnąć",async()=>{
  const who="waste_fixture";
  const {week:current}=await tool("get_week",{},who);
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},who);
  const lot=await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,record:{
    productId:created.record.id,quantity:400,location:"pantry",availableOn:current
  }},who);
  const payload={lot_id:lot.record.id,quantity:150,date:current,reason:"spoiled",expected_revision:2};
  assert.equal((await tool("log_food_waste",payload,"waste_other")).success,false);
  const saved=await tool("log_food_waste",payload,who);
  assert.equal(saved.data.revision,3);
  assert.equal((await tool("log_food_waste",payload,who)).error.code,"REVISION_CONFLICT");
  assert.equal((await tool("get_registry",{collection:"stocks"},who)).records[0].quantity,250);
  const report=await tool("get_waste_report",{week:current},who);
  assert.equal(report.data.reasons.spoiled,1);
  assert.equal(report.data.unknownCost,1);
  const event=(await tool("get_history",{},who)).events[0];
  assert.equal((await tool("undo_change",{id:event.id},who)).undone,event.id);
  assert.equal((await tool("get_registry",{collection:"stocks"},who)).records[0].quantity,400);
  assert.equal((await tool("get_waste_report",{week:current},who)).data.total,0);
});

test("offline zmienia wyłącznie odhaczenia i zatrzymuje synchronizację przy konflikcie",async()=>{
  const {mergeOfflineShopping}=await import("../public/offline.js");
  const plan={revision:2,state:{days:{},budget:400,items:[{name:"Ryż",amount:"500 g",price:6,bought:false}]}};
  const snapshot={revision:2,items:[{name:"Ryż",amount:"500 g",original:false,bought:true}]};
  assert.deepEqual(mergeOfflineShopping(plan,snapshot).items,[{name:"Ryż",amount:"500 g",price:6,bought:true}]);
  assert.equal(plan.state.items[0].bought,false);
  assert.equal(mergeOfflineShopping({...plan,revision:3},snapshot),null);
  assert.equal(mergeOfflineShopping(plan,{...snapshot,items:[{...snapshot.items[0],name:"Inny produkt"}]}),null);
  assert.equal((await request("/api/offline-owner","GET",undefined,"")).status,401);
  assert.notEqual((await request("/api/offline-owner","GET",undefined,"offline_a")).data.owner,
    (await request("/api/offline-owner","GET",undefined,"offline_b")).data.owner);
  const manifest=await request("/manifest.webmanifest");
  assert.equal(manifest.status,200);
  assert.equal(manifest.data.display,"standalone");
});

test("wersje przepisów są prywatne, a przywrócenie archiwizuje dotychczasową wersję",async()=>{
  const who="recipe_versions_fixture";
  const record={name:"Ryż",servings:1,minutes:12,portable:true,addedAlcohol:false,ingredients:[ingredient],steps:["Ugotuj."]};
  const args={collection:"recipes",operation:"upsert",expected_revision:0,record};
  const first=await tool("write_registry",args,who);
  const id=first.record.id;
  assert.equal((await tool("write_registry",{...args,id,expected_revision:1,record:{...record,minutes:10}},who)).revision,2);
  const versions=await tool("get_recipe_versions",{recipe_id:id},who);
  assert.equal(versions.data.versions[0].recipe.minutes,12);
  assert.deepEqual((await tool("get_recipe_versions",{recipe_id:id},"version_other")).data.versions,[]);
  const wrong=await tool("restore_recipe_version",{recipe_id:id,version_revision:1,expected_revision:1},who);
  assert.equal(wrong.error.code,"REVISION_CONFLICT");
  const restored=await tool("restore_recipe_version",{recipe_id:id,version_revision:1,expected_revision:2},who);
  assert.equal(restored.data.record.id,id);
  assert.equal(restored.data.record.minutes,12);
  assert.equal((await tool("get_recipe_versions",{recipe_id:id,limit:1},who)).data.versions[0].recipe.minutes,10);
});

test("wyszukiwarka obsługuje polskie znaki, aliasy, składniki i izolację kont",async()=>{
  const who="search_fixture";
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,
    record:{...product,name:"Żółty ryż",aliases:["Złoty długoziarnisty"]}},who);
  const hits=await tool("search_products",{query:"zloty dlugoziarnisty",limit:1},who);
  assert.equal(hits.data.items[0].id,created.record.id);
  assert.equal((await tool("search_products",{query:"zolty ryz"},who)).data.total,1);
  assert.equal((await tool("search_products",{query:"zolty ryz"},"search_other")).data.total,0);
  assert.equal((await tool("search_products",{query:"zolty ryz",offset:1},who)).data.items.length,0);
  const recipes=await tool("search_recipes",{query:"platki owsiane"},who);
  assert.ok(recipes.data.items.some(recipe=>recipe.id==="owsianka"));
});

test("spożycie i gotowanie mają osobne zapisy, a zmiana dania unieważnia oznaczenie",async()=>{
  const who="meal_consumption_fixture";
  const meal={recipe:"",name:"Danie",ingredients:[]};
  const state={days:{0:{2:meal}},items:[],budget:400};
  await request(apiWeek,"PUT",{revision:0,state},who);
  const cooked=await tool("cook_meal",{week,week_revision:1,expected_revision:0,day:0,slot:2,portions:1,leftovers:0,lots:[]},who);
  assert.equal(cooked.revision,1);
  assert.deepEqual((await tool("get_meal_consumption",{week},who)).data.records,[]);
  const args={week,date:week,slot:2,week_revision:2,expected_revision:1,portions:1};
  assert.equal((await tool("record_meal_consumption",args,who)).data.consumed,true);
  assert.equal((await tool("get_meal_consumption",{week},who)).data.records[0].portions,1);
  assert.equal((await tool("record_meal_consumption",{...args,portions:null},who)).error.code,"REVISION_CONFLICT");
  await request(apiWeek,"PUT",{revision:2,state:{...state,days:{0:{2:{...meal,name:"Inne danie"}}}}},who);
  assert.deepEqual((await tool("get_meal_consumption",{week},who)).data.records,[]);
});

test("bilans spożycia skaluje porcje i pokazuje pokrycie danych",async()=>{
  const who="nutrition_fixture";
  const meal={recipe:"",name:"Danie",ingredients:[],meta:{portions:2,nutrition:{kcal:600,protein:24,fat:20,carbs:80,fiber:8}}};
  await request(apiWeek,"PUT",{revision:0,state:{budget:400,items:[],days:{0:{2:meal,3:{name:"Bez danych",ingredients:[]}}}}},who);
  const base={week,date:week,week_revision:1,portions:1};
  assert.equal((await tool("record_meal_consumption",{...base,slot:2,expected_revision:0},who)).success,true);
  assert.equal((await tool("record_meal_consumption",{...base,slot:3,expected_revision:1},who)).success,true);
  const report=await tool("get_consumed_nutrition",{week},who);
  assert.deepEqual(report.data.days[0],{date:week,recorded_meals:2,meals_with_nutrition:1,
    subtotal:{kcal:300,protein:12,fat:10,carbs:40,fiber:4}});
  assert.equal(report.data.days[1].subtotal,null);
});

test("blokada chroni posiłek w HTTP, MCP i symulacji, a odblokowanie przywraca edycję",async()=>{
  const who="meal_lock_fixture";
  const meal={recipe:"",name:"Danie",ingredients:[]};
  const state={days:{0:{2:meal}},items:[],budget:400};
  await request(apiWeek,"PUT",{revision:0,state},who);
  const lock={week,date:week,slot:2,week_revision:1,expected_revision:0,locked:true};
  assert.equal((await tool("set_meal_lock",lock,who)).data.locked,true);
  const changes=[{date:week,meal:"obiad",remove:true}];
  assert.equal((await tool("update_meals",{week,expected_revision:1,changes},who)).isError,true);
  assert.equal((await request(apiWeek,"PUT",{revision:1,state:{...state,days:{}}},who)).status,409);
  const simulated=await tool("simulate_plan",{week,week_revision:1,expected_revision:1,changes},who);
  assert.equal(simulated.data.valid,false);
  assert.equal(simulated.data.simulation_id,undefined);
  assert.equal((await tool("get_meal_locks",{week},who)).data.locks.length,1);
  assert.equal((await tool("set_meal_lock",{...lock,locked:false,expected_revision:1},who)).data.locked,false);
  assert.equal((await tool("update_meals",{week,expected_revision:1,changes},who)).menu.length,0);
});

test("paragon bez numeru wymaga potwierdzenia podobnego zakupu i zgodnej sumy",async()=>{
  const who="receipt_review_fixture";
  const record={date:week,shop:"Test",alreadyCounted:false,declaredTotal:8,
    lines:[{name:"Ryż",quantity:400,unit:"g",total:8}]};
  const args={collection:"receipts",operation:"upsert",expected_revision:0,record};
  assert.equal((await tool("write_registry",{...args,record:{...record,declaredTotal:9}},who)).isError,true);
  assert.equal((await tool("write_registry",args,who)).revision,1);
  assert.equal((await tool("write_registry",{...args,expected_revision:1},who)).isError,true);
  assert.equal((await tool("write_registry",{...args,expected_revision:1,allow_duplicate:true},who)).revision,2);
  const {parseReceiptText}=await import("../public/receipt-scan.mjs");
  const parsed=parseReceiptText("Test\nPARAGON FISKALNY\nPOMIDORY 0,450 kg x 10,00 4,50 A\nSUMA PLN 4,50");
  assert.equal(parsed.declaredTotal,4.5);
  assert.equal(parsed.lines[0].quantity,0.45);
});

test("kopiowanie dnia wypełnia wolne miejsca, zachowuje blokady i wymaga zatwierdzenia",async()=>{
  const who="copy_day_fixture";
  const meal=name=>({recipe:"",name,ingredients:[]});
  const state={budget:400,items:[],days:{0:{0:meal("Śniadanie"),2:meal("Obiad")},1:{2:meal("Zostaje")}}};
  await request(apiWeek,"PUT",{revision:0,state},who);
  const destination=isoAdd(week,1);
  await tool("set_meal_lock",{week,date:destination,slot:2,locked:true,week_revision:1,expected_revision:0},who);
  const result=await tool("simulate_copy_day",{week,source:week,destination,week_revision:1,expected_revision:1},who);
  assert.deepEqual(result.data.plan.days[1],{0:meal("Śniadanie"),2:meal("Zostaje")});
  assert.deepEqual((await request(apiWeek,"GET",undefined,who)).data.state,state);
  assert.equal((await tool("commit_plan",{simulation_id:result.data.simulation_id,idempotency_key:"copy-day"},who)).success,true);
  assert.equal((await request(apiWeek,"GET",undefined,who)).data.state.days[1][0].name,"Śniadanie");
});

test("przeniesienie zachowuje gramaturę i porcje, a zapis respektuje blokadę",async()=>{
  const who="move_meal_fixture";
  const meal={recipe:"",name:"Danie",ingredients:[["Ryż",100,"g"]],meta:{portions:2}};
  await request(apiWeek,"PUT",{revision:0,state:{budget:400,items:[],days:{0:{2:meal},1:{2:meal}}}},who);
  const input={week,source:week,destination:isoAdd(week,1),source_slot:2,destination_slot:4,week_revision:1,expected_revision:0};
  assert.equal((await tool("simulate_move_meal",{...input,destination_slot:2},who)).error.code,"VALIDATION_ERROR");
  const proposed=await tool("simulate_move_meal",input,who);
  assert.deepEqual(proposed.data.plan.days[1][4],meal);
  assert.equal(proposed.data.plan.days[0],undefined);
  await tool("set_meal_lock",{week,date:week,slot:2,locked:true,week_revision:1,expected_revision:0},who);
  assert.equal((await tool("commit_plan",{simulation_id:proposed.data.simulation_id,idempotency_key:"move-meal"},who)).error.code,"REVISION_CONFLICT");
  assert.equal((await tool("simulate_move_meal",{...input,expected_revision:1},who)).data.valid,false);
});

test("generator menu respektuje priorytet czasu lub zapasów",async()=>{
  const who="menu_priority_fixture";
  const {week:current}=await tool("get_week",{},who);
  const target=isoAdd(current,7);
  const item=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},who);
  const lot=await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,record:{
    productId:item.record.id,quantity:10000,location:"pantry",availableOn:current}},who);
  assert.equal(lot.revision,2);
  const record={name:"Danie z zapasu",servings:1,minutes:10,portable:true,addedAlcohol:false,ingredients:[ingredient],steps:["Przygotuj."]};
  await tool("write_registry",{collection:"recipes",operation:"upsert",expected_revision:2,record},who);
  await tool("write_registry",{collection:"recipes",operation:"upsert",expected_revision:3,
    record:{...record,name:"Szybkie danie",minutes:1,ingredients:[{name:"Produkt spoza zapasu",quantity:20,unit:"g"}]}},who);
  const args={week:target,week_revision:0,expected_revision:4,start:target,days:2};
  for(const [priority,expected,count] of [["time","Szybkie danie",0],["stock","Danie z zapasu",1]]) {
    const result=await tool("generate_menu",{...args,priority},who);
    assert.equal(result.data.plan.days[0][2].name,expected);
    assert.equal(result.data.recommendations.find(row=>row.date===target && row.slot===2).stock_products,count);
  }
  assert.equal((await tool("generate_menu",args,who)).data.priority,"cost");
  const time={cost:0,time:100,stock:0}, stock={cost:0,time:0,stock:100};
  for(const [weights,expected] of [[time,"Szybkie danie"],[stock,"Danie z zapasu"]]) {
    const weighted=await tool("generate_menu",{...args,priority:"weighted",weights},who);
    assert.deepEqual(weighted.data.weights,weights);
    assert.equal(weighted.data.plan.days[0][2].name,expected);
  }
  assert.equal((await tool("generate_menu",{...args,priority:"weighted",weights:{cost:0,time:0,stock:0}},who)).error.code,"VALIDATION_ERROR");

});

test("podgląd pokazuje przeniesienie rezerwacji i zmianę zamówienia bez zapisu",async()=>{
  const who="plan_delta_fixture";
  const {week:now}=await tool("get_week",{},who);
  const target=isoAdd(now,7);
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,
    record:{...product,packSize:500,packPrice:8,min:null,max:null}},who);
  await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,record:{
    productId:created.record.id,quantity:100,location:"pantry",availableOn:now}},who);
  const initial={budget:400,items:[],days:{0:{2:{recipe:"",name:"Danie",ingredients:[["Ryż",200,"g"]]}}}};
  await request("/api/weeks/"+target,"PUT",{revision:0,state:initial},who);
  const destination=isoAdd(target,5);
  const result=await tool("simulate_move_meal",{week:target,source:target,destination,source_slot:2,destination_slot:2,
    expected_revision:2,week_revision:1},who);
  const diff=result.data.changes;
  assert.deepEqual(diff.reservations.map(row=>[row.date,row.before,row.after]),[[target,100,0],[destination,0,100]]);
  assert.deepEqual(diff.shopping.map(row=>[row.before,row.after,row.before_cost,row.after_cost]),[[500,0,8,0],[0,500,0,8]]);
  assert.deepEqual(diff.budget,{before:8,after:8,incomplete:false});
  assert.equal((await tool("get_week",{week:target},who)).revision,1);
});

test("kopia przenosi wersje przepisu i pozwala archiwizować po odtworzeniu",async()=>{
  const source="archive_source",target="archive_target";
  const recipe={name:"Danie",servings:1,minutes:12,portable:false,addedAlcohol:false,ingredients:[ingredient],steps:["Przygotuj."]};
  const args={collection:"recipes",operation:"upsert",expected_revision:0,record:recipe};
  const created=await tool("write_registry",args,source);
  const id=created.record.id;
  await tool("write_registry",{...args,id,expected_revision:1,record:{...recipe,minutes:20}},source);
  const backup=(await request("/api/backup","POST",{include_health:false},source)).data;
  assert.equal(backup.schema_version,5);
  assert.equal(backup.recipe_versions[0].recipe.minutes,12);
  const path="/api/backup/restore",input={backup,include_health:false};
  const preview=(await request(path,"POST",input,target)).data;
  assert.equal(preview.additions.recipe_versions,1);
  assert.equal((await request(path,"POST",{...input,apply:true,registry_revision:0,calendar_revision:0},target)).data.applied,true);
  const restored=await tool("restore_recipe_version",{recipe_id:id,version_revision:1,expected_revision:1},target);
  assert.equal(restored.data.record.minutes,12);
  const archive=await tool("get_recipe_versions",{recipe_id:id},target);
  assert.deepEqual(archive.data.versions.map(row=>[row.revision,row.recipe.minutes]),[[2,20],[1,12]]);
  const older={...backup,schema_version:4};
  delete older.recipe_versions;
  const legacy=(await request(path,"POST",{backup:older},"archive_legacy")).data;
  assert.equal(legacy.additions.recipes,1);
});

test("odbiór: tekst paragonu, przyjęcie przez HTTP, zmiana z MCP i rozliczenie posiłku",async()=>{
  const who="acceptance_receipt_to_meal";
  const {week}=await tool("get_week",{},who);
  const apiWeek="/api/weeks/"+week;
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const day=Math.round((Date.parse(today)-Date.parse(week))/86400000);
  const {parseReceiptText}=await import("../public/receipt-scan.mjs");
  const parsed=parseReceiptText("Kaufland\n"+today+"\nPARAGON FISKALNY\nPOMIDORY 0,450 kg x 10,00 4,50 A\nSUMA PLN 4,50");
  const lines=parsed.lines.map(row=>({name:"Pomidory",quantity:row.quantity*1000,unit:"g",total:row.total}));
  assert.equal((await request(apiWeek,"PUT",{revision:0,state:{budget:400,days:{[day]:{0:{recipe:"",name:"Zostaje",ingredients:[]},2:{recipe:"",name:"Obiad",ingredients:[["Pomidory",100,"g"]]}}},
    items:[{name:"Pomidory",amount:"450 g",bought:false,price:null}]}},who)).status,200);

  const receipt=(await request("/api/registry","POST",{action:"write_registry",collection:"receipts",operation:"upsert",
    expected_revision:0,record:{date:parsed.date,shop:parsed.shop,declaredTotal:parsed.declaredTotal,alreadyCounted:false,lines}},who)).data;
  assert.ok(receipt.changed.id);
  const intake={action:"receive_receipt",week,week_revision:1,expected_revision:1,receipt_id:receipt.changed.id,
    lines:[{index:0,quantity:450,kind:"fresh",location:"fridge",shoppingIndex:0}]};
  assert.equal((await request("/api/workflow","POST",intake,who)).status,200);
  assert.equal((await tool("get_week",{week},who)).shopping[0].bought,true);
  const locked=await tool("set_meal_lock",{week,date:today,slot:0,week_revision:2,expected_revision:2,locked:true},who);
  assert.equal(locked.data.locked,true);
  const updated=await tool("update_meals",{week,expected_revision:2,
    changes:[{date:today,meal:"obiad",name:"Nowy obiad",ingredients:[{name:"Pomidory",quantity:200,unit:"g"}]}]},who);
  assert.equal(updated.menu.map(item=>item.name).join(","),"Zostaje,Nowy obiad");

  const lot=(await tool("get_registry",{collection:"stocks"},who)).records[0];
  const inventory=await tool("get_overview",{week,view:"inventory"},who);
  assert.ok(inventory.reservations.find(row=>row.id===lot.id).allocations.some(row=>row.day===today && row.slot===2 && row.quantity===200));
  const cooked=await request("/api/workflow","POST",{action:"cook_meal",week,week_revision:3,expected_revision:3,
    day,slot:2,portions:1,leftovers:0,lots:[{id:lot.id,quantity:200}]},who);
  assert.equal(cooked.status,200);
  assert.equal((await tool("get_registry",{collection:"stocks"},who)).records[0].quantity,250);
  const budget=await tool("get_overview",{week,view:"budget"},who);
  assert.equal(budget.budget.actual,4.5);
  const costs=await tool("get_cooking_costs",{week},who);
  assert.deepEqual(costs.data.records[0].lots,[{lotId:lot.id,quantity:200,costCents:200}]);
  assert.equal(costs.data.records[0].known_cost,2);
  assert.equal(costs.data.records[0].unknown_lots,0);
  assert.deepEqual((await tool("get_cooking_costs",{week},"cooking_cost_other")).data.records,[]);
});

test("offline akceptuje równoległą zmianę jadłospisu i chroni nowszą listę zakupów",async()=>{
  const {mergeOfflineShopping}=await import("../public/offline.js");
  const who="offline_rebase_fixture";
  const initial={budget:400,days:{},items:[{name:"Ryż",amount:"500 g",price:6,bought:false}]};
  await request(apiWeek,"PUT",{revision:0,state:initial},who);
  const snapshot={format:2,revision:1,items:[{name:"Ryż",amount:"500 g",price:6,cycleStart:"",generated:false,original:false,bought:true}]};
  await tool("update_meals",{week,expected_revision:1,changes:[{date:week,meal:"obiad",name:"Nowy obiad"}]},who);
  const plan=(await request(apiWeek,"GET",undefined,who)).data;
  assert.equal(mergeOfflineShopping({...plan,state:{...plan.state,items:[{...plan.state.items[0],price:7}]}},snapshot),null);
  const merged=mergeOfflineShopping(plan,snapshot);
  assert.equal(merged.days[0][2].name,"Nowy obiad");
  assert.equal((await request(apiWeek,"PUT",{revision:plan.revision,state:merged},who)).status,200);
  assert.equal((await tool("get_week",{week},who)).shopping[0].bought,true);
  assert.equal((await request(apiWeek,"PUT",{revision:plan.revision,state:merged},who)).status,409);
});

test("prywatny CSV neutralizuje formuły, cytuje komórki i oddziela konta",async()=>{
  const who="csv_fixture";
  const record={...product,name:'=2+2; "próba"',packPrice:8.5};
  assert.equal((await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record},who)).revision,1);
  const get=identity=>worker.fetch(new Request("https://nutrichef.local/api/export/csv?type=products",
    {headers:identity?{"oai-authenticated-user-id":identity}:{}}),env);
  assert.equal((await get("")).status,401);
  const response=await get(who);
  assert.equal(response.status,200);
  assert.match(response.headers.get("content-disposition"),/nutrichef-products\.csv/);
  const body=await response.text();
  assert.ok(body.includes(`"'=2+2; ""próba"""`));
  assert.ok(body.includes('"8,5"'));
  assert.ok(!(await (await get("csv_other")).text()).includes("próba"));
});

test("przeniesienie partii zachowuje termin planistyczny, ilość i identyfikator",async()=>{
  const who="stock_transfer_fixture";
  const {week:now}=await tool("get_week",{},who);
  const item=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,
    record:{name:"Pomidor",unit:"g",kind:"fresh"}},who);
  const lot=await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,record:{
    productId:item.record.id,quantity:400,location:"fridge",availableOn:now}},who);
  const args={lot_id:lot.record.id,location:"freezer",expected_revision:2};
  const preview=await tool("preview_stock_transfer",args,who);
  assert.equal(preview.data.after,isoAdd(now,2));
  assert.equal((await tool("get_registry",{collection:"stocks"},who)).records[0].location,"fridge");
  const apply={...args,calendar_revision:preview.data.calendar_revision,date:preview.data.date};
  assert.equal((await tool("transfer_stock",{...apply,calendar_revision:1},who)).error.code,"REVISION_CONFLICT");
  assert.equal((await tool("transfer_stock",apply,who)).success,true);
  const stock=(await tool("get_registry",{collection:"stocks"},who)).records[0];
  assert.deepEqual([stock.id,stock.quantity,stock.location],[lot.record.id,400,"freezer"]);
  assert.equal(stockDeadline(stock,item.record,profileDefaults),isoAdd(now,2));
});

test("ceny sklepów biorą najnowszy dzień, właściwą jednostkę i alias",async()=>{
  const who="price_comparison_fixture";
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},who);
  const receipts=[
    {shop:"Sklep A",date:isoAdd(week,-7),lines:[{name:"Ryż",unit:"g",quantity:500,total:2}]},
    {shop:"Sklep A",date:week,lines:[{name:"ryż suchy",unit:"g",quantity:500,total:6}]},
    {shop:"Sklep B",date:week,lines:[{name:"Ryż",unit:"g",quantity:250,total:2},{name:"Ryż",unit:"g",quantity:750,total:7}]}
  ];
  for(const [index,entry] of receipts.entries()) {
    const saved=await tool("write_registry",{collection:"receipts",operation:"upsert",expected_revision:index+1,
      record:{...entry,alreadyCounted:false}},who);
    assert.ok(saved.record);
  }
  const args={product_id:created.record.id};
  const result=await tool("compare_shop_prices",args,who);
  assert.deepEqual(result.data.prices,[{shop:"Sklep B",date:week,unit:"kg",price:9},{shop:"Sklep A",date:week,unit:"kg",price:12}]);
  assert.equal((await tool("compare_shop_prices",args,"price_other")).success,false);
});

test("otwarcie partii skraca termin i zwalnia późniejszą rezerwację dopiero po zapisie",async()=>{
  const who="package_open_fixture";
  const {week:current}=await tool("get_week",{},who);
  const target=isoAdd(current,7);
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const item=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},who);
  const lot=await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,record:{
    productId:item.record.id,quantity:400,location:"pantry",availableOn:current}},who);
  await request("/api/weeks/"+target,"PUT",{revision:0,state:{budget:400,items:[],
    days:{0:{2:{recipe:"",name:"Danie",ingredients:[["Ryż",100,"g"]]}}}}},who);
  const args={lot_id:lot.record.id,expected_revision:2,opened_on:today,after_opening_until:today};
  const preview=await tool("preview_open_package",args,who);
  assert.equal(preview.data.after,today);
  assert.deepEqual(preview.data.reservations.map(row=>[row.date,row.before,row.after]),[[target,100,0]]);
  assert.ok(!(await tool("get_registry",{collection:"stocks"},who)).records[0].openedOn);
  assert.equal((await tool("open_package",{...args,calendar_revision:preview.data.calendar_revision,date:preview.data.date},who)).success,true);
  assert.equal((await tool("get_registry",{collection:"stocks"},who)).records[0].openedOn,today);
  assert.equal((await tool("preview_open_package",{...args,expected_revision:3},who)).success,false);
});

test("miesięczne wydatki używają dat paragonów i tygodni ręcznych zakupów bez dublowania",async()=>{
  const who="monthly_budget_fixture";
  await request(apiWeek,"PUT",{revision:0,state:{budget:400,days:{},items:[
    {name:"Ryż",bought:true,price:8},{name:"Makaron",bought:true,price:null}
  ]}},who);
  for(const [index,entry] of [{date:week,alreadyCounted:true},{date:isoAdd(week,1),alreadyCounted:false}].entries()){
    const saved=await tool("write_registry",{collection:"receipts",operation:"upsert",expected_revision:index,
      record:{shop:"Sklep",...entry,lines:[{name:"Ryż",quantity:400,unit:"g",total:8}]}},who);
    assert.ok(saved.record);
  }
  const nov=(await tool("get_monthly_budget",{month:"2026-11"},who)).data;
  assert.deepEqual([nov.spent,nov.manual,nov.receipts,nov.unpriced_purchases,nov.cooking],[8,8,0,1,null]);
  const dec=(await tool("get_monthly_budget",{month:"2026-12"},who)).data;
  assert.deepEqual([dec.spent,dec.manual,dec.receipts],[8,0,8]);
  assert.equal((await tool("get_monthly_budget",{month:"2026-12"},"other_budget")).data.spent,0);
});

test("widok miesiąca obejmuje tydzień z poprzedniego miesiąca i izoluje konta",async()=>{
  const who="calendar_month_fixture";
  const meal={recipe:"",name:"Danie",ingredients:[]};
  const state={budget:400,items:[],days:{0:{2:meal},1:{2:meal}}};
  await request(apiWeek,"PUT",{revision:0,state},who);
  const dec=await tool("get_monthly_calendar",{month:"2026-12"},who);
  assert.equal(dec.data.days.length,31);
  assert.deepEqual(dec.data.days[0],{date:"2026-12-01",week,day:1,meals:[{slot:2,name:"Danie",recipe_source:"manual",custom_recipe_id:null,recipe_link_status:"unresolved",locked:false}]});
  const leap=await tool("get_monthly_calendar",{month:"2028-02"},who);
  assert.equal(leap.data.days.length,29);
  assert.equal((await tool("get_monthly_calendar",{month:"2026-12"},"other_calendar")).data.days[0].meals.length,0);
});

test("kopiowanie tygodnia zachowuje zakupy i wpisane dania oraz sprawdza źródło",async()=>{
  const who="copy_week_fixture";
  const {week:current}=await tool("get_week",{},who);
  const source=isoAdd(current,-7), target=isoAdd(current,7);
  const meal=name=>({recipe:"",name,ingredients:[]});
  const save=(week,state)=>request("/api/weeks/"+week,"PUT",{revision:0,state},who);
  await save(source,{budget:100,items:[],days:{0:{0:meal("Kopia"),2:meal("Źródło")}}});
  await save(target,{budget:400,items:[{name:"Zakup",bought:true,price:8}],days:{0:{2:meal("Cel")}}});
  const args={week:target,week_revision:1,expected_revision:0,source_week:source,source_revision:1};
  const preview=await tool("simulate_copy_week",args,who);
  assert.deepEqual(preview.data.copied,[{date:target,slot:0,name:"Kopia"}]);
  assert.equal(preview.data.plan.days[0][2].name,"Cel");
  assert.equal(preview.data.plan.items[0].bought,true);
  assert.equal(preview.data.plan.budget,400);
  const commit=run=>tool("commit_plan",{simulation_id:run.data.simulation_id,idempotency_key:"copy-week"},who);
  await tool("update_meals",{week:source,expected_revision:1,changes:[{date:source,meal:"sniadanie",name:"Nowe"}]},who);
  assert.equal((await commit(preview)).error.code,"REVISION_CONFLICT");
  assert.equal((await commit(await tool("simulate_copy_week",{...args,source_revision:2},who))).success,true);
  assert.equal((await tool("get_week",{week:target},who)).menu[0].name,"Nowe");
});

test("wartości przepisu wynikają z katalogu, a niepełny wynik oznacza braki",async()=>{
  const who="recipe_nutrition_fixture";
  const nutrition={kcal:100,protein:7,fat:2,carbs:15,fiber:3};
  await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:{...product,nutrition}},who);
  const recipe={name:"Danie",servings:2,minutes:12,portable:false,addedAlcohol:false,
    ingredients:[{name:"ryż suchy",quantity:400,unit:"g"},{name:"Brak",quantity:50,unit:"g"}],steps:["Przygotuj."]};
  const created=await tool("write_registry",{collection:"recipes",operation:"upsert",expected_revision:1,record:recipe},who);
  const args={recipe_id:created.record.id,source:"custom",portions:1};
  const partial=(await tool("estimate_recipe_nutrition",args,who)).data;
  assert.equal(partial.total.kcal,200);
  assert.deepEqual(partial.missing,[{name:"Brak",unit:"g"}]);
  await tool("write_registry",{collection:"recipes",operation:"upsert",id:created.record.id,expected_revision:2,
    record:{...recipe,nutrition}},who);
  const complete=(await tool("estimate_recipe_nutrition",{...args,portions:3},who)).data;
  assert.equal(complete.source,"manual");
  assert.equal(complete.total.kcal,300);
  assert.deepEqual(complete.missing,[]);
});

test("wagi różnorodności i resztek zmieniają ocenę kandydatów",async()=>{
  const {menuWeightScores}=await import("../public/domain.js");
  const candidates=[
    {recipe:{minutes:10},estimatedPurchases:12,stockProductsUsed:1,unknownCosts:0,repeats:2,freshRemainder:0},
    {recipe:{minutes:10},estimatedPurchases:12,stockProductsUsed:1,unknownCosts:0,repeats:0,freshRemainder:0.5}
  ];
  assert.deepEqual(menuWeightScores(candidates,{cost:0,time:0,stock:0,variety:100}),[100,0]);
  assert.deepEqual(menuWeightScores(candidates,{cost:0,time:0,stock:0,leftovers:100}),[0,100]);
});

test("generator korzysta z zapisanych wag, a starsza edycja profilu je zachowuje",async()=>{
  const who="menu_profile_fixture";
  const {id,...profile}=profileDefaults;
  const menuWeights={cost:10,time:50,stock:20,variety:10,leftovers:10};
  const save={operation:"upsert",collection:"profile",id,expected_revision:0,record:{...profile,menuWeights}};
  assert.equal((await tool("write_registry",save,who)).revision,1);
  assert.equal((await tool("write_registry",{...save,expected_revision:1,record:{...profile,name:"Profil"}},who)).revision,2);
  const {week:now}=await tool("get_week",{},who);
  const target=isoAdd(now,7);
  const result=await tool("generate_menu",{week:target,week_revision:0,expected_revision:2,start:target,days:2,priority:"weighted"},who);
  assert.deepEqual(result.data.weights,menuWeights);
  assert.equal(result.data.weights_source,"profile");
  const override=await tool("generate_menu",{week:target,week_revision:0,expected_revision:2,start:target,days:2,priority:"weighted",weights:{...menuWeights,time:80}},who);
  assert.equal(override.data.weights_source,"request");
  assert.equal(override.data.weights.time,80);
  assert.equal((await tool("write_registry",{...save,expected_revision:2,record:{...profile,menuWeights:null}},who)).revision,3);
  assert.equal((await tool("get_registry",{collection:"profile"},who)).records[0].menuWeights,null);
});

test("przepis zachowuje zdjęcie po zmianie nazwy, a własny przepis można zaplanować z metadanymi", async()=>{
  const owner="photo_and_plan";
  const recipe={name:"Przepis",servings:2,minutes:10,portable:true,addedAlcohol:false,
    ingredients:[{name:"Ryż",quantity:200,unit:"g"}],steps:["Przygotuj."],stepTips:["Wskazówka."],
    photo:"data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA="};
  const save=(record,expected_revision,id)=>tool("write_registry",{collection:"recipes",operation:"upsert",record,expected_revision,id},owner);
  const added=await save(recipe,0);
  assert.equal(added.revision,1,JSON.stringify(added));
  const {photo,...record}=recipe;
  const renamed=await save({...record,name:"Nowa nazwa"},1,added.record.id);
  assert.equal(renamed.record.photo,photo);
  const {week:current}=await tool("get_week",{},owner);
  const target=isoAdd(current,7);
  const proposal=await tool("simulate_plan",{week:target,week_revision:0,expected_revision:2,
    custom_recipe:{id:added.record.id,date:target,slot:2}},owner);
  assert.equal(proposal.data.plan.days[0][2].meta.minutes,10);
  assert.deepEqual(proposal.data.plan.days[0][2].ingredients,[["Ryż",100,"g"]]);
});

test("planowanie gotowej porcji rozlicza ją atomowo, po zatwierdzeniu", async()=>{
  const owner="leftovers_into_menu";
  const {week:current}=await tool("get_week",{},owner);
  const target=isoAdd(current,7);
  const saved=await tool("write_registry",{collection:"prep",operation:"upsert",expected_revision:0,
    record:{name:"Gotowy obiad",prepOn:isoAdd(target,-1),useOn:target,deadline:target,portions:2,minutes:0,location:"fridge",status:"ready"}},owner);
  const args={week:target,week_revision:0,expected_revision:1,leftover:{id:saved.record.id,date:target,slot:2}};
  const proposal=await tool("simulate_plan",args,owner);
  assert.equal(proposal.data.leftover.remaining,1);
  assert.equal((await tool("get_registry",{collection:"prep"},owner)).records[0].portions,2);
  assert.equal((await tool("get_week",{week:target},owner)).menu.length,0);
  const commit={simulation_id:proposal.data.simulation_id,idempotency_key:"leftover"};
  assert.equal((await tool("commit_plan",commit,owner)).success,true);
  assert.equal((await tool("commit_plan",commit,owner)).success,true);
  assert.equal((await tool("get_registry",{collection:"prep"},owner)).records[0].portions,1);
  assert.equal((await tool("get_week",{week:target},owner)).menu[0].name,"Gotowy obiad");
});

test("propozycje z zapasów pomijają rezerwacje, przeterminowane partie i wykluczone przepisy", async()=>{
  const {cookFromStock}=await import("../public/domain.js");
  const ingredient={name:"Ryż",quantity:100,unit:"g"};
  const recipe={id:"rice",name:"Ryż",minutes:12,servings:1,ingredients:[ingredient]};
  const registry={profile:{...profileDefaults,recipePreferences:[{key:"custom:excluded",value:"exclude"}]},
    recipes:[recipe,{...recipe,id:"excluded",minutes:1}],products:[{id:"p",name:"Ryż",unit:"g",aliases:[],kind:"durable"}],
    stocks:[{id:"lot",productId:"p",availableOn:week,expiresOn:week,location:"pantry",quantity:120},
      {id:"expired",productId:"p",availableOn:isoAdd(week,-3),expiresOn:isoAdd(week,-1),location:"pantry",quantity:100}]};
  const picks=cookFromStock(registry,[],week,[{id:"lot",free:50}]);
  assert.equal(picks[0].pick.recipe.id,"rice");
  assert.deepEqual(picks[0].pick.missing,[{name:"Ryż",unit:"g",quantity:50}]);
  assert.equal(picks[1].pick,undefined);
  assert.equal(picks[2].pick.recipe.id,"rice");
});

test("zakupy przechowują jednostkę, liczbę i kwotę oraz akceptują starszy zapis tekstowy", async()=>{
  const {normalizePurchase,purchaseProduct,purchaseOptions,readPurchase}=await import("../public/domain.js");
  const owner="shopping_units";
  assert.deepEqual(normalizePurchase({quantity:0.3,unit:"kg"}),{baseQuantity:300,baseUnit:"g"});
  assert.deepEqual(normalizePurchase({quantity:0.75,unit:"l"}),{baseQuantity:750,baseUnit:"ml"});
  assert.deepEqual(readPurchase({amount:"0,3 kg"}),{quantity:0.3,unit:"kg"});
  const eggs=purchaseProduct([],"Jaja ekologiczne");
  assert.ok(purchaseOptions(eggs).some(([value])=>value==="opk.:szt.:10"));
  assert.equal(purchaseProduct([],"Orzechy włoskie").unit,"g");
  assert.equal(normalizePurchase({quantity:0.5,unit:"opk.",baseUnit:"szt.",packageSize:10}),null);
  const purchase={quantity:1,unit:"opk.",baseUnit:"szt.",packageSize:10};
  const item={name:"Jajka",purchase,price:12.99,bought:true};
  const added=await tool("update_shopping",{week,expected_revision:0,action:"add",item},owner);
  assert.equal(added.revision,1,JSON.stringify(added));
  assert.deepEqual(added.shopping[0].purchase,purchase);
  assert.equal(added.shopping[0].amount,"1 opk. × 10 szt.");
  assert.equal(added.spent_pln,12.99);
  assert.deepEqual(normalizePurchase(purchase),normalizePurchase({quantity:10,unit:"szt."}));
  const edited=await tool("update_shopping",{week,expected_revision:1,action:"edit",item_index:0,item:{amount:"10 szt."}},owner);
  assert.equal(edited.shopping[0].purchase,undefined);
  assert.equal(edited.shopping[0].amount,"10 szt.");
});

test("historia podpowiada ostatni zakup, pomija planowane wpisy i oddziela konta", async ()=>{
  const owner="last_purchase_history";
  const add=(expected_revision,item)=>tool("update_shopping",{week,expected_revision,action:"add",item},owner);
  const base={name:"Jajka",bought:true,price:11.99,purchase:{quantity:1,unit:"opk.",baseUnit:"szt.",packageSize:10}};
  const first=await add(0,base);
  const second=await add(first.revision,{...base,price:12.99,purchase:{...base.purchase,quantity:2}});
  await add(second.revision,{...base,bought:false,price:19.99});
  const result=await request("/api/purchase-history","GET",undefined,owner);
  assert.equal(result.status,200,JSON.stringify(result.data));
  assert.equal(result.data.length,1);
  assert.equal(result.data[0].price,12.99);
  assert.equal(result.data[0].purchase.quantity,2);
  assert.deepEqual((await request("/api/purchase-history","GET",undefined,"another_owner")).data,[]);
  assert.equal((await request("/api/purchase-history","GET",undefined,"")).status,401);
});

test("paragon podpowiada opakowanie z tego sklepu z zachowaniem nowej liczby opakowań", async ()=>{
  const {scannedPurchaseHint,lastProductPurchase}=await import("../public/domain.js");
  const owner="last_receipt_history";
  const line={name:"Jajka",receiptName:"JAJA EKOLOGICZNE",unit:"szt.",quantity:10,total:12.99,packages:1,
    purchase:{quantity:1,unit:"opk.",baseUnit:"szt.",packageSize:10}};
  const record={date:week,shop:"Delikatesy Centrum",alreadyCounted:false,lines:[line]};
  const saved=await tool("write_registry",{collection:"receipts",operation:"upsert",expected_revision:0,record},owner);
  assert.equal(saved.revision,1,JSON.stringify(saved));
  const history=(await tool("get_registry",{collection:"receipts"},owner)).records;
  const scan={name:"Jaja ekologiczne",unit:"szt",quantity:2,total:24.50};
  const hint=scannedPurchaseHint(history,"DELIKATESY CENTRUM",scan,week);
  assert.equal(hint.name,"Jajka");
  assert.equal(hint.purchase.quantity,2);
  assert.equal(hint.purchase.packageSize,10);
  assert.equal(scannedPurchaseHint(history,"Kaufland",scan,week),null);
  assert.equal(scannedPurchaseHint(history,record.shop,{...scan,unit:"kg"},week).purchase,null);
  assert.deepEqual(lastProductPurchase([],history,"Jajka").purchase,line.purchase);
  const wrong=await tool("write_registry",{collection:"receipts",operation:"upsert",expected_revision:1,
    record:{...record,lines:[{...line,quantity:20}]}},owner);
  assert.equal(wrong.isError,true);
});

test("rozliczenie paragonu jest atomowe, odporne na ponowny zapis i możliwe do cofnięcia", async()=>{
  const owner="receipt_settlement";
  const purchased={name:"Jajka",amount:"10 szt.",bought:false,price:13};
  const seed=await tool("update_shopping",{week,expected_revision:0,action:"add",item:purchased},owner);
  const draft={action:"settle_receipt",week,week_revision:seed.revision,expected_revision:0,
    receipt:{shop:"Sklep testowy",date:week,number:"R456",alreadyCounted:false,declaredTotal:12.99,
      lines:[{name:"Jajka",unit:"szt.",quantity:10,total:12.99}]},
    lines:[{index:0,shoppingIndex:0,intake:{quantity:10,location:"fridge",kind:"fresh"}}]};
  const post=payload=>request("/api/workflow","POST",payload,owner);
  const invalid=await post({...draft,lines:[...draft.lines,{index:0}]});
  assert.equal(invalid.status,400);
  assert.equal((await tool("get_registry",{collection:"receipts"},owner)).total,0);
  assert.equal((await tool("get_registry",{collection:"stocks"},owner)).total,0);
  assert.equal((await tool("get_week",{week},owner)).shopping[0].bought,false);

  const attempts=await Promise.all([post(draft),post(draft)]);
  assert.deepEqual(attempts.map(row=>row.status).sort(),[200,409]);
  assert.equal((await tool("get_registry",{collection:"receipts"},owner)).total,1);
  const stocks=await tool("get_registry",{collection:"stocks"},owner);
  assert.equal(stocks.records[0].quantity,10);
  assert.equal((await tool("get_week",{week},owner)).shopping[0].bought,true);
  assert.equal((await tool("get_overview",{week,view:"budget"},owner)).budget.actual,12.99);
  assert.equal((await post({...draft,week_revision:2,expected_revision:1})).status,409);

  const history=await tool("get_history",{},owner);
  assert.equal((await tool("undo_change",{id:history.events[0].id},owner)).undone,history.events[0].id);
  assert.equal((await tool("get_registry",{collection:"receipts"},owner)).total,0);
  assert.equal((await tool("get_registry",{collection:"stocks"},owner)).total,0);
  assert.equal((await tool("get_week",{week},owner)).shopping[0].bought,false);
});

test("OCR rozlicza jednoznaczny opust na produkcie, pomija podsumowanie i zachowuje nieprzypisany rabat", async()=>{
  const {parseReceiptText}=await import("../public/receipt-scan.mjs");
  const parsed=parseReceiptText("Delikatesy Centrum\nnr: 731\nPARAGON FISKALNY\nFILET Z PIERSI KURCZAKA 0,480 kg x21,99 10,56C\nOPUST FILET Z PIERSI -2,88C\nOPUSTY ŁĄCZNIE -2,88\nSUMA PLN 7,68");
  assert.equal(parsed.number,"731");
  assert.equal(parsed.lines[0].total,7.68);
  assert.equal(parsed.declaredTotal,7.68);
  assert.deepEqual(parsed.unmatchedDiscounts,[]);
  const unmatched=parseReceiptText("Sklep\nPARAGON FISKALNY\nPRODUKT 1 x10,00 10,00C\nRABAT KUPON -2,00\nSUMA PLN 8,00");
  assert.equal(unmatched.lines[0].total,10);
  assert.deepEqual(unmatched.unmatchedDiscounts,[2]);
});

test("przygotowanie z jadłospisu uzupełnia Meal prep i nie dubluje zadania", async()=>{
  const owner="prepare_planned_meal";
  const {week:current}=await tool("get_week",{},owner);
  const target=isoAdd(current,7);
  const menu=await tool("update_meals",{week:target,expected_revision:0,
    changes:[{date:target,meal:"drugie_sniadanie",name:"Batoniki owsiane"}]},owner);
  const args={action:"prepare_planned_meal",week:target,date:target,slot:1,expected_revision:0,week_revision:menu.revision};
  const post=payload=>request("/api/workflow","POST",payload,owner);
  assert.equal((await post({...args,week_revision:0})).status,409);
  const first=await post(args);
  assert.equal(first.status,200,JSON.stringify(first.data));
  const retry=await post(args);
  assert.equal(retry.data.id,first.data.id);
  const {records}=await tool("get_registry",{collection:"prep"},owner);
  assert.equal(records.length,1);
  assert.equal(records[0].name,"Batoniki owsiane");
  assert.equal(records[0].useOn,target);
  assert.equal(records[0].status,"ready");
  assert.equal(records[0].portions,1);
  assert.equal((await tool("get_week",{week:target},owner)).revision,menu.revision);
});

test("pominięcie kolacji zwalnia rezerwacje, zachowuje danie i pozwala je przywrócić", async()=>{
  const owner="skip_meal_workflow";
  const {week:current}=await tool("get_week",{},owner);
  const target=isoAdd(current,7);
  const meal={date:target,meal:"kolacja",name:"Ryż na kolację",ingredients:[{name:"Ryż",quantity:200,unit:"g"}]};
  const plan=await tool("update_meals",{week:target,expected_revision:0,changes:[meal]},owner);
  const product=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,
    record:{name:"Ryż",unit:"g",kind:"durable"}},owner);
  const stock=await tool("write_registry",{collection:"stocks",operation:"upsert",expected_revision:product.revision,
    record:{productId:product.record.id,location:"pantry",quantity:500,availableOn:current}},owner);
  const post=payload=>request("/api/workflow","POST",payload,owner);
  const data={action:"set_meal_skipped",week:target,week_revision:plan.revision,expected_revision:stock.revision,
    date:target,slot:4,skipped:true};
  const overview=async()=>tool("get_overview",{week:target,view:"shopping"},owner);
  assert.equal((await overview()).ingredientBalance.find(row=>row.name==="Ryż").stockUsed,200);
  const skipped=await post(data);
  assert.equal(skipped.status,200,JSON.stringify(skipped.data));
  const result=await tool("get_week",{week:target},owner);
  assert.equal(result.menu[0].skipped,true);
  assert.equal(result.menu[0].name,meal.name);
  assert.deepEqual(result.ingredients_needed,[]);
  assert.equal((await overview()).ingredientBalance.some(row=>row.name==="Ryż"),false);
  assert.equal((await tool("get_registry",{collection:"stocks"},owner)).records[0].quantity,500);
  assert.equal((await post(data)).data.week_revision,skipped.data.week_revision);
  const restored=await post({...data,week_revision:skipped.data.week_revision,skipped:false});
  assert.equal(restored.status,200);
  assert.equal((await overview()).ingredientBalance.find(row=>row.name==="Ryż").stockUsed,200);
});

test("NC-001: UUID przepisu, zmiana nazwy, izolacja, blokada i zachowany snapshot", async () => {
  const who = "nc001";
  const recipe = {name:"Danie testowe",servings:2,minutes:12,portable:true,addedAlcohol:false,
    ingredients:[{name:"Jabłko",quantity:200,unit:"g"}],steps:["Pokrój."]};
  const save = (record, expected_revision, id) => tool("write_registry",
    {collection:"recipes",operation:"upsert",expected_revision,record,...(id ? {id} : {})},who);
  const a = (await save(recipe,0)).record;
  const b = (await save(recipe,1)).record;
  const schedule = (id, expected_revision, meal, owner = who) => tool("schedule_recipe",
    {week,date:week,meal,recipe_id:id,servings:1,expected_revision},owner);
  await schedule(a.id,0,"obiad");
  await schedule(b.id,1,"kolacja");
  const original = (await request(apiWeek,"GET",undefined,who)).data.state;
  const entry = original.days[0][2];
  assert.equal(entry.customRecipeId,a.id);
  assert.deepEqual(entry.ingredients,[["Jabłko",100,"g"]]);
  assert.equal(original.days[0][4].customRecipeId,b.id);
  assert.equal((await request(apiWeek,"PUT",{revision:0,state:original},"nc001-other")).status,400);
  assert.equal((await schedule(a.id,0,"obiad","nc001-other")).isError,true);
  await save({...recipe,name:"Nowa nazwa",steps:["Zetrzyj."]},2,a.id);
  const read = await tool("get_week",{week},who);
  const lunch = read.menu.find(row=>row.meal==="obiad");
  assert.deepEqual([lunch.name,lunch.recipe_id,lunch.recipe_source,lunch.custom_recipe_id],[recipe.name,null,"custom",a.id]);
  assert.deepEqual(recipeForMeal(entry,[],[{...a,name:"Nowa nazwa"}]).steps,["Pokrój."]);
  await tool("set_meal_lock",{week,date:week,slot:2,locked:true,week_revision:2,expected_revision:3},who);
  assert.equal((await schedule(b.id,2,"obiad")).isError,true);
  const current = await tool("get_registry",{collection:"recipes"},who);
  await tool("write_registry",{collection:"recipes",operation:"delete",id:a.id,expected_revision:current.revision},who);
  assert.equal(recipeForMeal(entry,[],[]).id,a.id);
  assert.deepEqual((await request(apiWeek,"GET",undefined,who)).data.state,original);
});

test("NC-001: podgląd migracji, kontrola rewizji, jednoznaczność i kopia zapasowa", async () => {
  const who = "nc001_migration";
  const recipe = {name:"Danie historyczne",servings:2,minutes:12,portable:true,addedAlcohol:false,
    ingredients:[{name:"Jabłko",quantity:200,unit:"g"}],steps:["Pokrój."]};
  const created = await tool("write_registry",{collection:"recipes",operation:"upsert",expected_revision:0,record:recipe},who);
  const old = {recipe:"",name:recipe.name,ingredients:[["Jabłko",100,"g"]],meta:{portions:1},skipped:true};
  const unresolved = {...old,meta:{portions:2}};
  await request(apiWeek,"PUT",{revision:0,state:{budget:400,items:[],days:{0:{2:old,4:unresolved}}}},who);
  const path = apiWeek+"/recipe-links";
  const preview = (await request(path,"GET",undefined,who)).data;
  assert.equal(preview.changes[0].custom_recipe_id,created.record.id);
  assert.equal(preview.unresolved.length,1);
  const remote = (await tool("preview_recipe_links",{week},who)).data;
  assert.deepEqual(remote,preview);
  const readStatuses = async () => (await tool("get_week",{week},who)).menu.map(row=>row.recipe_link_status);
  assert.deepEqual(await readStatuses(),["inferred","unresolved"]);
  assert.equal((await request(apiWeek,"GET",undefined,who)).data.state.days[0][2].customRecipeId,undefined);
  assert.equal((await request(path,"POST",{apply:true,week_revision:0,registry_revision:1},who)).status,409);
  const revision = {week,week_revision:1,registry_revision:1};
  assert.equal((await tool("apply_recipe_links",revision,who)).data.applied,true);
  assert.deepEqual(await readStatuses(),["persisted","unresolved"]);
  const history = (await tool("get_history",{},who)).events;
  const again = (await tool("apply_recipe_links",{...revision,week_revision:2},who)).data;
  assert.equal(again.applied,false);
  assert.equal(again.week_revision,2);
  assert.deepEqual((await tool("get_history",{},who)).events,history);
  const backup = (await request("/api/backup","POST",{include_health:false},who)).data;
  assert.deepEqual(backup.weeks[0].state.days[0][2],{...old,customRecipeId:created.record.id});
  assert.equal(backup.weeks[0].state.days[0][4].customRecipeId,undefined);
  const restore = await request("/api/backup/restore","POST",{backup,include_health:false,apply:true,
    registry_revision:0,calendar_revision:0},"nc001_restore");
  assert.equal(restore.status,200);
  assert.equal((await request(apiWeek,"GET",undefined,"nc001_restore")).data.state.days[0][2].customRecipeId,created.record.id);
});

test("NC-002: poranny bilans, wykonane przygotowanie i pominięty posiłek", () => {
  const date="2026-12-03", id="recipe-bars";
  const recipe={id,name:"Batoniki",minutes:40,activeMinutes:10,morningMinutes:1,
    eveningInstructions:"Upiecz wieczorem.",ingredients:[],steps:["Upiecz."],servings:1,portable:true};
  const bars=customRecipeMeal(recipe,[],1);
  const breakfast=minutes=>({name:"Śniadanie",ingredients:[],meta:{portions:1,minutes,portable:true}});
  const prep={recipeId:id,prepOn:"2026-12-02",useOn:date,deadline:date,portions:1,status:"ready"};
  const registry={profile:profileDefaults,prep:[prep],products:[],stocks:[],receipts:[],recipes:[recipe]};
  const run=(a,b)=>analyze(week,{budget:400,items:[],days:{3:{0:a,1:b}}},registry,[],date);
  assert.equal(run(breakfast(5),breakfast(8)).daily[3].morningMinutes,13);
  const result=run(breakfast(10),bars);
  assert.equal(result.daily[3].effective_morning_minutes,11);
  assert.equal(result.warnings.some(w=>w.day===date && w.code==="morning"),false);
  assert.equal(run(breakfast(10),{...bars,skipped:true}).daily[3].morningMinutes,10);
  assert.equal(run(breakfast(10),{name:"Bez czasu"}).daily[3].effective_morning_minutes,null);
  assert.equal(mealMorningTime({...bars,meta:{...bars.meta,morningMinutes:0}},null,registry,date,1,date).effective_morning_minutes,0);
  recipe.morningMinutes=5;
  assert.equal(mealMorningTime(bars,null,registry,date,1,date).effective_morning_minutes,1);
});

test("NC-002: gotowość wymaga stabilnego powiązania, daty i dostępnej porcji", () => {
  const date="2026-12-03";
  const meal={name:"Batoniki",customRecipeId:"bars",meta:{portions:1,minutes:40,morningMinutes:1,eveningInstructions:"Upiecz."}};
  const prep={name:meal.name,recipeId:"bars",prepOn:"2026-12-02",useOn:date,deadline:date,portions:1,status:"ready"};
  const evaluate=(task,today=date)=>mealMorningTime(meal,null,{prep:[task]},date,1,today);
  for(const task of [{...prep,status:"used"},{...prep,deadline:"2026-12-02"},{...prep,portions:0},
    {...prep,recipeId:undefined},{...prep,useOn:"2026-12-04"}]) {
    const result=evaluate(task);
    assert.equal(result.planned_morning_minutes,1);
    assert.equal(result.effective_morning_minutes,40);
    assert.equal(result.evening_prep_status,"unconfirmed");
  }
  assert.equal(evaluate({...prep,status:"planned"},"2026-12-02").evening_prep_status,"planned");
  assert.equal(evaluate({...prep,recipeId:undefined,plannedMeal:date+"-1"}).effective_morning_minutes,1);
});

test("NC-002: get_week i get_overview zwracają spójne czasy bez zmian w Meal prep",async()=>{
  const who="nc002_mcp", date="2026-12-03";
  const recipe={name:"Batoniki testowe",servings:1,minutes:40,activeMinutes:10,morningMinutes:1,
    eveningInstructions:"Upiecz wieczorem.",portable:true,addedAlcohol:false,
    ingredients:[{name:"Owies",quantity:50,unit:"g"}],steps:["Upiecz."]};
  const save=(collection,record,expected_revision)=>tool("write_registry",
    {collection,record,expected_revision,operation:"upsert"},who);
  const created=await save("recipes",recipe,0);
  assert.ok(created.record?.id);
  await request(apiWeek,"PUT",{revision:0,state:{budget:400,items:[],
    days:{3:{0:{recipe:"",name:"Jajecznica",ingredients:[],meta:{portions:1,minutes:10}}}}}},who);
  await tool("schedule_recipe",{week,date,meal:"drugie_sniadanie",recipe_id:created.record.id,servings:1,expected_revision:1},who);
  await save("prep",{name:recipe.name,prepOn:"2026-12-02",useOn:date,deadline:date,portions:1,
    minutes:40,location:"fridge",status:"ready",recipeId:created.record.id},1);
  const before=await tool("get_registry",{collection:"prep"},who);
  const menu=(await tool("get_week",{week},who)).menu;
  assert.equal(menu.find(row=>row.meal==="drugie_sniadanie").effective_morning_minutes,1);
  const overview=await tool("get_overview",{week},who);
  assert.equal(overview.daily.find(row=>row.day===date).effective_morning_minutes,11);
  assert.deepEqual(await tool("get_registry",{collection:"prep"},who),before);
});

// These future-date regressions exercise compatibility with already-ready rows created by 2.40.2.
function seedLegacyReadyPrep(who,id) {
  const {revision,state}=fixtureDatabase.prepare("SELECT revision,state FROM nutrichef_registry WHERE user_id=?").get(who);
  const registry=JSON.parse(state);
  const task=registry.prep.find(row=>row.id===id);
  const before=structuredClone(task);
  task.status="ready";
  fixtureDatabase.prepare("UPDATE nutrichef_registry SET revision=?,state=? WHERE user_id=?").run(revision+1,JSON.stringify(registry),who);
  fixtureDatabase.prepare("INSERT INTO nutrichef_history(user_id,week,title,changes) VALUES(?,?,?,?)")
    .run(who,"","Gotowe (dane historyczne)",JSON.stringify([[["prep",id],before,task]]));
  return revision+1;
}

test("NC-003: poniedziałkowy podgląd partii, atomowy zapis, deduplikacja, rewizje i cofnięcie",async()=>{
  const who="nc003";
  const {week:current}=await tool("get_week",{},who);
  const target=isoAdd(current,7), path="/api/weeks/"+target;
  const recipe={name:"Bułki",servings:3,minutes:40,activeMinutes:10,portable:true,addedAlcohol:false,
    ingredients:[{name:"Owies",quantity:150,unit:"g"}],steps:["Upiecz."]};
  const save=(record,expected_revision)=>tool("write_registry",
    {collection:"recipes",operation:"upsert",expected_revision,record},who);
  const batch=(await save(recipe,0)).record;
  const breakfast=(await save({...recipe,name:"Bułka ze skyrem",servings:1,minutes:10,
    morningMinutes:2,eveningInstructions:"Przygotuj bułki.",prepDependencies:[{recipeId:batch.id,portions:1}]},1)).record;
  const meal=customRecipeMeal(breakfast,[],1);
  const state={budget:400,items:[],days:{0:{0:meal,1:meal,4:{...meal,skipped:true}}}};
  assert.equal((await request(path,"PUT",{revision:0,state},who)).status,200);
  const before=(await request(path,"GET",undefined,who)).data;
  const overview=async()=>await tool("get_overview",{week:target,view:"shopping"},who);
  const shopping=await overview();
  const simulate=(expected_revision=2)=>tool("simulate_plan",
    {week:target,week_revision:1,expected_revision,meal_prep_only:true},who);
  const result=await simulate();
  assert.equal(result.success,true,JSON.stringify(result));
  assert.deepEqual((await request(path,"GET",undefined,who)).data,before);
  assert.equal((await tool("get_registry",{collection:"prep"},who)).total,0);
  const [proposal]=result.data.meal_prep.proposals;
  assert.equal(result.data.meal_prep.proposals.length,1);
  assert.deepEqual([proposal.task.prepOn,proposal.required,proposal.task.portions,proposal.surplus],
    [isoAdd(target,-1),2,3,1]);
  assert.equal(proposal.task.targets.length,2);
  const args={simulation_id:result.data.simulation_id,idempotency_key:"nc003",confirm_storage:true,meal_prep:[{key:proposal.key}]};
  assert.equal((await tool("commit_plan",args,"nc003_other")).success,false);
  assert.equal((await tool("commit_plan",{...args,confirm_storage:false},who)).success,false);
  const saved=await tool("commit_plan",args,who);
  assert.equal(saved.success,true,JSON.stringify(saved));
  assert.deepEqual((await tool("commit_plan",args,who)).data,saved.data);
  const prep=await tool("get_registry",{collection:"prep"},who);
  assert.equal(prep.total,1);
  assert.equal(prep.records[0].recipeId,batch.id);
  assert.equal(prep.records[0].status,"planned");
  const afterShopping=await overview();
  const sumNeeds=rows=>rows.ingredientBalance.find(row=>row.name==="Owies").required;
  assert.equal(sumNeeds(shopping)-sumNeeds(afterShopping),100);
  const preparationWeek=await tool("get_overview",{week:isoAdd(target,-7),view:"shopping"},who);
  assert.equal(sumNeeds(preparationWeek),150);
  assert.equal((await simulate(3)).data.meal_prep.proposals.length,0);
  const planned=(await tool("get_week",{week:target},who)).menu;
  assert.ok(planned.filter(row=>!row.skipped).every(row=>row.effective_morning_minutes===10));
  const {id,...record}=prep.records[0];
  assert.equal(seedLegacyReadyPrep(who,id),4);
  const linked=(await tool("get_week",{week:target},who)).menu;
  assert.ok(linked.filter(row=>!row.skipped).every(row=>row.effective_morning_minutes===2));
  const backup=(await request("/api/backup","POST",{include_health:false},who)).data;
  const restore=await request("/api/backup/restore","POST",{backup,apply:true,registry_revision:0,calendar_revision:0},"nc003_backup");
  assert.equal(restore.status,200,JSON.stringify(restore.data));
  assert.deepEqual((await tool("get_registry",{collection:"prep"},"nc003_backup")).records[0].targets,record.targets);
  assert.equal((await simulate(2)).error.code,"REVISION_CONFLICT");
  const history=await tool("get_history",{},who);
  await tool("undo_change",{id:history.events[0].id},who);
  assert.equal((await tool("get_registry",{collection:"prep"},who)).records[0].status,"planned");
  await tool("undo_change",{id:history.events[1].id},who);
  assert.equal((await tool("get_registry",{collection:"prep"},who)).total,0);
});

test("NC-003-R1: pełna partia, odrzucenie, wolna porcja i zwolnienie przydziału",async()=>{
  const who="nc003r1";
  const {week:now}=await tool("get_week",{},who);
  const target=isoAdd(now,7), day=isoAdd(target,1), path="/api/weeks/"+target;
  const save=(record,expected_revision)=>tool("write_registry",
    {collection:"recipes",operation:"upsert",expected_revision,record},who);
  const batch=(await save({name:"Chlebki",servings:3,minutes:40,portable:true,addedAlcohol:false,
    ingredients:[{name:"Twaróg",quantity:250,unit:"g"},{name:"Płatki",quantity:120,unit:"g"},
      {name:"Jaja",quantity:1,unit:"szt."}],steps:["Upiecz."]},0)).record;
  const mealRecipe=(await save({name:"Kanapka",servings:1,minutes:10,morningMinutes:2,eveningInstructions:"Upiecz chlebki.",
    prepDependencies:[{recipeId:batch.id,portions:1}],portable:true,addedAlcohol:false,
    ingredients:[{name:"Twaróg",quantity:83.333,unit:"g"},{name:"Płatki",quantity:40,unit:"g"},
      {name:"Jaja",quantity:0.333,unit:"szt."}],steps:["Złóż."]},1)).record;
  const meal=customRecipeMeal(mealRecipe,[],1);
  const state={budget:400,items:[],days:{1:{0:meal,1:meal}}};
  assert.equal((await request(path,"PUT",{revision:0,state},who)).status,200);
  const overview=async()=>tool("get_overview",{week:target,view:"shopping"},who);
  const baseline=await overview();
  const simulate=()=>tool("simulate_plan",{week:target,week_revision:1,expected_revision:2,meal_prep_only:true},who);
  const simulatedChange=await tool("simulate_plan",{week:target,week_revision:1,expected_revision:2,
    custom_recipe:{id:mealRecipe.id,date:day,slot:4}},who);
  const changes=simulatedChange.data.meal_prep.proposals;
  assert.equal(changes.length,1);
  fixtureDatabase.exec(`CREATE TRIGGER nc003r1_abort BEFORE UPDATE ON nutrichef_registry
    WHEN NEW.user_id='nc003r1' BEGIN SELECT RAISE(ABORT,'test'); END`);
  try {
    const failed=await tool("commit_plan",{simulation_id:simulatedChange.data.simulation_id,idempotency_key:"rollback-prep",
      confirm_storage:true,meal_prep:[{key:changes[0].key}]},who);
    assert.equal(failed.success,false);
    assert.equal((await request(path,"GET",undefined,who)).data.revision,1);
    assert.equal((await tool("get_registry",{collection:"prep"},who)).total,0);
  } finally { fixtureDatabase.exec("DROP TRIGGER nc003r1_abort"); }
  const preview=await simulate();
  assert.equal(preview.success,true,JSON.stringify(preview));
  const [proposal]=preview.data.meal_prep.proposals;
  assert.deepEqual(proposal.task.batchIngredients.map(({full,covered,additional})=>[full,covered,additional]),
    [[250,166.666,83.334],[120,80,40],[1,0.666,0.334]]);
  assert.equal((await tool("commit_plan",{simulation_id:preview.data.simulation_id,idempotency_key:"reject"},who)).success,false);
  assert.deepEqual(await overview(),baseline);
  const commit={simulation_id:preview.data.simulation_id,idempotency_key:"accept",
    confirm_storage:true,meal_prep:[{key:proposal.key}]};
  assert.equal((await tool("commit_plan",commit,who)).success,true);
  const shopping=await overview();
  assert.equal(shopping.ingredientBalance.find(row=>row.name==="Twaróg").required,250);
  const {records:[{id,...prep}]}=await tool("get_registry",{collection:"prep"},who);
  assert.equal(seedLegacyReadyPrep(who,id),4);
  const leftover=await tool("simulate_plan",{week:target,week_revision:1,expected_revision:4,
    leftover:{id,date:day,slot:2}},who);
  assert.equal(leftover.data.leftover.remaining,0);
  const consume={simulation_id:leftover.data.simulation_id,idempotency_key:"consume"};
  assert.equal((await tool("commit_plan",consume,who)).success,true);
  assert.equal((await tool("commit_plan",consume,who)).success,true);
  assert.equal((await tool("simulate_plan",{week:target,week_revision:2,expected_revision:5,
    leftover:{id,date:day,slot:4}},who)).success,false);
  const skip=await request("/api/workflow","POST",{action:"set_meal_skipped",week:target,date:day,slot:0,
    skipped:true,week_revision:2,expected_revision:5},who);
  assert.equal(skip.status,200,JSON.stringify(skip.data));
  const [current]=(await tool("get_registry",{collection:"prep"},who)).records;
  assert.deepEqual([current.portions,current.consumedPortions,current.targets.length],[3,1,1]);
  const move=await tool("simulate_move_meal",{week:target,week_revision:3,expected_revision:6,
    source:day,destination:isoAdd(day,1),source_slot:1,destination_slot:1},who);
  assert.equal(move.success,true,JSON.stringify(move));
  assert.equal(move.data.meal_prep.assignment_changes.some(row=>row.meal===day+"-1"),true);
  assert.equal(move.data.meal_prep.proposals.some(row=>row.task.useOn===isoAdd(day,1)),true);
  const replace=await tool("simulate_plan",{week:target,week_revision:3,expected_revision:6,
    changes:[{date:day,meal:"drugie_sniadanie",recipe_id:"owsianka"}]},who);
  assert.equal(replace.success,true,JSON.stringify(replace));
  assert.equal(replace.data.meal_prep.assignment_changes.some(row=>row.meal===day+"-1"),true);
  const history=await tool("get_history",{},who);
  assert.equal((await tool("undo_change",{id:history.events[0].id},who)).undone,history.events[0].id);
  const [restored]=(await tool("get_registry",{collection:"prep"},who)).records;
  assert.deepEqual([restored.portions,restored.consumedPortions,restored.targets.length],[3,1,2]);
});

test("Jednostki zakupów: przelicznik opk10 z katalogu, jawne sztuki z OCR i lista zakupów",async()=>{
  const {parseReceiptText}=await import("../public/receipt-scan.mjs");
  const scan=label=>parseReceiptText("PARAGON FISKALNY\n"+label+" x 12,99 12,99 A\nSUMA PLN 12,99").lines[0];
  const product={unit:"szt.",packSize:10};
  const fromReceipt=scannedCatalogPackage(scan("JAJA 1"),product);
  const fromPlan=plannedPurchase({unit:"szt.",purchaseQuantity:10,packageOrders:[{options:[{count:1,size:10}]}]});
  assert.deepEqual(fromPlan,fromReceipt);
  assert.deepEqual(normalizePurchase(fromPlan),normalizePurchase({quantity:10,unit:"szt."}));
  assert.equal(scannedCatalogPackage(scan("JAJA 1 szt."),product),null);
  assert.equal(scannedCatalogPackage(scan("JAJA 1"),{...product,packageVariants:[{size:6}]}),null);
  assert.deepEqual(plannedPurchase({unit:"szt.",purchaseQuantity:0.334}),{quantity:1,unit:"szt."});
  assert.deepEqual(normalizePurchase({quantity:0.3,unit:"kg"}),normalizePurchase({quantity:300,unit:"g"}));
});

test("R2 B04: starsze plannedMeal zachowuje przydział",()=>{
  const task={portions:3,status:"ready",location:"fridge",prepOn:"2026-12-02",useOn:"2026-12-03",
    deadline:"2026-12-03",plannedMeal:"2026-12-03-1"};
  assert.equal(prepPortionBalance(task).assigned,3);
  assert.equal(availableLeftover(task,task.useOn),false);
  assert.equal(availableLeftover({...task,plannedMeal:undefined},task.useOn),true);
});

test("R2 B04: plannedMeal i targets nie dublują przydziału",()=>{
  const task={portions:3,plannedMeal:"2026-12-03-1",targets:[{meal:"2026-12-03-1",portions:2}],status:"ready"};
  assert.deepEqual(prepPortionBalance(task),{total:3,assigned:2,consumed:0,free:1});
  assert.equal(prepPortionBalance({...task,status:"used"}).free,0);
});

test("R2 B05: atomowe przygotowanie, FEFO, ponowienie, zakaz drugiego rozchodu i cofnięcie",async t=>{
  const who="r2_stock", today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const {week:current}=await tool("get_week",{},who);
  const day=Math.round((Date.parse(today)-Date.parse(current))/86400000);
  const api="/api/weeks/"+current;
  const save=(collection,record,expected_revision,id)=>tool("write_registry",
    {collection,operation:"upsert",record,expected_revision,...(id?{id}:{})},who);
  const product=(await save("products",{name:"Mąka",unit:"g",kind:"durable"},0)).record;
  const lot=(quantity,expiresOn)=>({productId:product.id,quantity,location:"pantry",availableOn:today,expiresOn});
  const first=(await save("stocks",lot(60,today),1)).record;
  const second=(await save("stocks",lot(90,isoAdd(today,2)),2)).record;
  const recipe=(await save("recipes",{name:"Chlebki",servings:1,minutes:20,portable:true,addedAlcohol:false,
    ingredients:[{name:"Mąka",quantity:100,unit:"g"}],steps:["Upiecz."]},3)).record;
  const meal=customRecipeMeal(recipe,[],1);
  assert.equal((await request(api,"PUT",{revision:0,state:{budget:400,items:[],days:{[day]:{2:meal}}}},who)).status,200);
  const task=(await save("prep",{recipeId:recipe.id,name:"Chlebki",origin:"generated",prepOn:today,useOn:today,deadline:today,
    location:"fridge",minutes:20,portions:1,status:"planned",
    targets:[{meal:today+"-2",recipeId:recipe.id,portions:1,snapshot:prepMealSnapshot(meal)}],
    batchIngredients:[{name:"Mąka",unit:"g",full:100,covered:100,additional:0}]},4)).record;
  assert.ok(task);
  const {id,...record}=task;
  const payload={prep_id:id,expected_revision:5,idempotency_key:"r2-ready"};
  const stocks=async()=> (await tool("get_registry",{collection:"stocks"},who)).records;
  await t.test("odrzuca potwierdzenie obcego konta i nieaktualną rewizję",async()=>{
    assert.equal((await tool("cook_meal",payload,"r2_other")).isError,true);
    assert.equal((await tool("cook_meal",{...payload,expected_revision:4},who)).isError,true);
  });
  await t.test("ręczny status i usunięcie listy składników nie omijają rozchodu",async()=>{
    assert.equal((await save("prep",{...record,status:"ready",batchIngredients:[]},5,id)).isError,true);
    assert.equal((await stocks()).length,2);
  });
  await t.test("awaria historii cofa rejestr i surowce",async()=>{
    fixtureDatabase.exec(`CREATE TRIGGER reject_batch BEFORE INSERT ON nutrichef_history
      WHEN NEW.user_id='r2_stock' BEGIN SELECT RAISE(ABORT,'fixture batch failure'); END`);
    try {
      assert.equal((await tool("cook_meal",payload,who)).isError,true);
      assert.deepEqual((await stocks()).map(row=>row.quantity),[60,90]);
      assert.equal((await tool("get_registry",{collection:"prep"},who)).records[0].status,"planned");
    } finally { fixtureDatabase.exec("DROP TRIGGER reject_batch"); }
  });
  let result;
  await t.test("potwierdzenie zużywa pełne 100 g w kolejności FEFO",async()=>{
    result=await tool("cook_meal",payload,who);
    assert.deepEqual(result.lots,[{id:first.id,quantity:60},{id:second.id,quantity:40}]);
    assert.deepEqual((await stocks()).map(row=>row.quantity),[50]);
    assert.equal((await tool("get_registry",{collection:"prep"},who)).records[0].status,"ready");
  });
  await t.test("ponowienie tego samego klucza nie zmienia surowców",async()=>{
    assert.deepEqual(await tool("cook_meal",payload,who),result);
    assert.deepEqual((await stocks()).map(row=>row.quantity),[50]);
    assert.equal((await tool("cook_meal",{...payload,expected_revision:6,idempotency_key:"other"},who)).isError,true);
  });
  await t.test("gotowa porcja nie pobiera ponownie mąki",async()=>{
    const args={week:current,week_revision:1,expected_revision:6,day,slot:2,portions:1,leftovers:0};
    assert.equal((await tool("cook_meal",{...args,lots:[{id:second.id,quantity:1}]},who)).isError,true);
    assert.equal((await tool("cook_meal",{...args,lots:[]},who)).revision,7);
    assert.deepEqual((await stocks()).map(row=>row.quantity),[50]);
  });
  await t.test("cofnięcie przywraca surowce i status planned",async()=>{
    const {events}=await tool("get_history",{},who);
    await tool("undo_change",{id:events[0].id},who);
    await tool("undo_change",{id:events[1].id},who);
    assert.deepEqual((await stocks()).map(row=>row.quantity).sort((a,b)=>a-b),[60,90]);
    assert.equal((await tool("get_registry",{collection:"prep"},who)).records[0].status,"planned");
  });
});

test("R2 B05: niedobór w drugim składniku nie zmienia pierwszego zapasu",async()=>{
  const who="r2_short", today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const save=(collection,record,expected_revision)=>tool("write_registry",
    {collection,operation:"upsert",record,expected_revision},who);
  const a=(await save("products",{name:"Mąka",unit:"g",kind:"durable"},0)).record;
  await save("products",{name:"Sól",unit:"g",kind:"durable"},1);
  await save("stocks",{productId:a.id,quantity:100,location:"pantry",availableOn:today},2);
  const task=(await save("prep",{name:"Partia",prepOn:today,useOn:today,portions:1,minutes:20,location:"fridge",
    status:"planned",batchIngredients:[{name:"Mąka",unit:"g",full:100,covered:0,additional:100},
      {name:"Sól",unit:"g",full:5,covered:0,additional:5}]},3)).record;
  assert.equal((await tool("cook_meal",{prep_id:task.id,expected_revision:4,idempotency_key:"short"},who)).isError,true);
  assert.equal((await tool("get_registry",{collection:"stocks"},who)).records[0].quantity,100);
  assert.equal((await tool("get_registry",{collection:"prep"},who)).revision,4);
});

test("R2 B06: poniedziałkowa partia sprawdza niedzielny budżet",async()=>{
  const who="r2_budget";
  const {week:earlier}=await tool("get_week",{},who);
  const target=isoAdd(earlier,7);
  const earlierPath="/api/weeks/"+earlier, targetPath="/api/weeks/"+target;
  const save=(collection,record,expected_revision)=>tool("write_registry",
    {collection,operation:"upsert",record,expected_revision},who);
  assert.equal((await request(earlierPath,"PUT",{revision:0,state:{budget:10,items:[],days:{}}},who)).status,200);
  await save("products",{name:"Mąka",unit:"g",kind:"durable",packSize:100,packPrice:12},0);
  const batch=(await save("recipes",{name:"Partia",servings:3,minutes:40,portable:true,addedAlcohol:false,
    ingredients:[{name:"Mąka",unit:"g",quantity:90}],steps:["Upiecz."]},1)).record;
  const recipe=(await save("recipes",{name:"Śniadanie",servings:1,minutes:10,morningMinutes:1,
    eveningInstructions:"Upiecz wcześniej.",prepDependencies:[{recipeId:batch.id,portions:1}],
    portable:true,addedAlcohol:false,ingredients:[{name:"Mąka",unit:"g",quantity:30}],steps:["Podaj."]},2)).record;
  assert.equal((await request(targetPath,"PUT",{revision:0,state:{budget:100,items:[],days:{0:{0:customRecipeMeal(recipe,[],1)}}}},who)).status,200);
  const simulate=()=>tool("simulate_plan",{week:target,week_revision:1,expected_revision:3,meal_prep_only:true},who);
  const select=async(op)=>{
    const preview=await simulate();
    const [proposal]=preview.data.meal_prep.proposals;
    return tool("commit_plan",{simulation_id:preview.data.simulation_id,idempotency_key:op,
      confirm_storage:true,meal_prep:[{key:proposal.key}]},who);
  };
  const rejected=await select("low");
  assert.equal(rejected.success,false);
  assert.ok(rejected.error.message.includes(earlier));
  assert.equal((await tool("get_registry",{collection:"prep"},who)).total,0);
  assert.equal((await request(earlierPath,"PUT",{revision:1,state:{budget:12,items:[],days:{}}},who)).status,200);
  const accepted=await select("enough");
  assert.equal(accepted.success,true,JSON.stringify(accepted));
  assert.equal((await tool("get_registry",{collection:"prep"},who)).total,1);
});

test("R2 B06: zmiana budżetu tygodnia przygotowania unieważnia symulację",async()=>{
  const who="r2_budget_stale";
  const {week:earlier}=await tool("get_week",{},who);
  const target=isoAdd(earlier,7), path="/api/weeks/"+earlier;
  const save=(record,expected_revision)=>tool("write_registry",{collection:"recipes",operation:"upsert",record,expected_revision},who);
  const recipe=(await save({name:"Śniadanie",servings:1,minutes:10,morningMinutes:1,eveningInstructions:"Upiecz wcześniej.",
    portable:true,addedAlcohol:false,ingredients:[{name:"Mąka",unit:"g",quantity:30}],steps:["Podaj."]},0)).record;
  const preview=await tool("simulate_plan",{week:target,week_revision:0,expected_revision:1,
    custom_recipe:{id:recipe.id,date:target,slot:0}},who);
  assert.equal(preview.success,true,JSON.stringify(preview));
  const [proposal]=preview.data.meal_prep.proposals;
  assert.ok(proposal);
  assert.equal((await request(path,"PUT",{revision:0,state:{budget:12,items:[],days:{}}},who)).status,200);
  const result=await tool("commit_plan",{simulation_id:preview.data.simulation_id,idempotency_key:"stale",
    confirm_storage:true,meal_prep:[{key:proposal.key}]},who);
  assert.equal(result.success,false);
  assert.equal(result.error.code,"REVISION_CONFLICT");
  assert.equal((await tool("get_registry",{collection:"prep"},who)).total,0);
});

test("przekroczenie budżetu przez całe opakowanie blokuje zatwierdzenie planu", async () => {
  const owner = "over_budget_fixture";
  const { week: current } = await tool("get_week", {}, owner);
  const target = isoAdd(current, 7);
  const path = "/api/weeks/" + target;
  const initial = { budget: 10, days: {}, items: [{ name: "Zakup", bought: true, price: 4 }] };
  assert.equal((await request(path, "PUT", { revision: 0, state: initial }, owner)).status, 200);
  const saved = (await request(path, "GET", undefined, owner)).data;
  const created = await tool("write_registry", { collection: "products", operation: "upsert",
    expected_revision: 0, record: { ...product, packSize: 500, packPrice: 8, min: null, max: null } }, owner);
  assert.equal(created.revision, 1);

  const proposal = await tool("simulate_plan", { week: target, week_revision: saved.revision,
    expected_revision: 1, changes: [{ date: target, meal: "obiad", name: "Ryż",
      ingredients: [{ name: "Ryż", quantity: 100, unit: "g" }] }] }, owner);
  assert.equal(proposal.success, true, JSON.stringify(proposal));
  assert.equal(proposal.data.budget.actual, 4);
  assert.equal(proposal.data.budget.estimatedPurchases, 8);
  assert.equal(proposal.data.valid, false);
  assert.ok(proposal.data.conflicts.includes("Znane wydatki przekraczają limit budżetu."));
  assert.equal(proposal.data.simulation_id, undefined);
  assert.deepEqual((await request(path, "GET", undefined, owner)).data, saved);
});

test("awaria zapisu historii cofa plan i klucz zatwierdzenia", async () => {
  const owner = "rollback_fixture";
  const before = (await request(apiWeek, "GET", undefined, owner)).data;
  const proposal = await tool("simulate_plan", { week, week_revision: before.revision, expected_revision: 0,
    changes: [{ date: week, meal: "obiad", name: "Plan testowy" }] }, owner);
  assert.ok(proposal.data.simulation_id);
  const commit = { simulation_id: proposal.data.simulation_id, idempotency_key: "rollback-retry" };

  sqlite.exec(`
    CREATE TRIGGER reject_fixture_history BEFORE INSERT ON nutrichef_history
    WHEN NEW.user_id = 'rollback_fixture'
      AND (SELECT revision FROM nutrichef_weeks WHERE user_id = NEW.user_id AND week = NEW.week) = 1
      AND EXISTS (SELECT 1 FROM nutrichef_plan_runs WHERE user_id = NEW.user_id AND commit_key = 'rollback-retry')
    BEGIN SELECT RAISE(ABORT, 'fixture history failure'); END
  `);
  try {
    assert.equal((await tool("commit_plan", commit, owner)).success, false);
    assert.deepEqual((await request(apiWeek, "GET", undefined, owner)).data, before);
    assert.equal((await tool("get_history", {}, owner)).events.length, 0);
    const run = sqlite.prepare("SELECT commit_key FROM nutrichef_plan_runs WHERE user_id = ? AND id = ?")
      .get(owner, commit.simulation_id);
    assert.equal(run.commit_key, null);
  } finally {
    sqlite.exec("DROP TRIGGER reject_fixture_history");
  }

  assert.equal((await tool("commit_plan", commit, owner)).data.revision, 1);
  assert.equal((await request(apiWeek, "GET", undefined, owner)).data.revision, 1);
  assert.equal((await tool("get_history", {}, owner)).events.length, 1);
});

async function finalAuditFixture(owner, {withSpare=false, withUsed=false, withSnapshot=false, shared=false}={}) {
  const {week:current}=await tool("get_week",{},owner);
  const target=isoAdd(current,7), path="/api/weeks/"+target;
  const save=(record,expected_revision)=>tool("write_registry",
    {collection:"recipes",operation:"upsert",record,expected_revision},owner);
  const batch=(await save({name:"Partia testowa",servings:1,minutes:20,portable:true,addedAlcohol:false,
    ingredients:[{name:"Mąka",quantity:100,unit:"g"}],steps:["Upiecz."]},0)).record;
  const recipe=(await save({name:"Śniadanie testowe",servings:1,minutes:10,morningMinutes:1,eveningInstructions:"Upiecz wieczorem.",
    prepDependencies:[{recipeId:batch.id,portions:1}],portable:true,addedAlcohol:false,
    ingredients:[{name:"Mąka",quantity:100,unit:"g"}],steps:["Podaj."]},1)).record;
  const meal=customRecipeMeal(recipe,[],1);
  const extra=withSnapshot ? {2:{...meal,meta:{...meal.meta,preparedPortion:"audit-batch"}}} :
    withSpare ? {2:{recipe:"",manual:true,name:"Historyczna resztka",ingredients:[],meta:{portions:1,preparedPortion:"audit-batch"}}} : {};
  if (shared) extra[1]=meal;
  assert.equal((await request(path,"PUT",{revision:0,state:{budget:400,items:[],days:{0:{0:meal,...extra}}}},owner)).status,200);
  const {state}=fixtureDatabase.prepare("SELECT state FROM nutrichef_registry WHERE user_id=?").get(owner);
  const registry=JSON.parse(state);
  const task={id:"audit-batch",name:batch.name,origin:"generated",generationKey:"batch:"+target+":"+batch.id,recipeId:batch.id,
    status:"ready",portions:withSpare?3:shared?2:1,...(withSpare?{consumedPortions:1}:{}),location:"fridge",
    prepOn:isoAdd(target,-1),useOn:target,deadline:target,minutes:20,activeMinutes:null,instructions:"Upiecz.",
    batchSnapshot:JSON.stringify([batch.id,batch.servings,batch.ingredients,batch.steps]),
    stockSettlement:{key:"audit-preexisting",date:isoAdd(target,-1),lots:[{id:"old-lot",quantity:withSpare?300:shared?200:100}]},
    batchIngredients:[{name:"Mąka",unit:"g",full:withSpare?300:shared?200:100,covered:shared?200:100,additional:withSpare?200:0}],
    targets:[{meal:target+"-0",recipeId:recipe.id,portions:1,snapshot:prepMealSnapshot(meal)}]};
  if (shared) task.targets.push({meal:target+"-1",recipeId:recipe.id,portions:1,snapshot:prepMealSnapshot(meal)});
  registry.products.push({id:"audit-flour",name:"Mąka",unit:"g",kind:"durable",aliases:[]});
  registry.stocks.push({id:"audit-stock",productId:"audit-flour",quantity:75,location:"pantry",availableOn:current});
  registry.prep.push(task);
  if (withUsed) registry.prep.push({id:"audit-used",name:"Wykorzystana partia",status:"used",portions:1,
    location:"fridge",prepOn:isoAdd(target,-1),useOn:target,deadline:target,minutes:20});
  fixtureDatabase.prepare("UPDATE nutrichef_registry SET revision=3,state=? WHERE user_id=?").run(JSON.stringify(registry),owner);
  const getPrep=async()=>await tool("get_registry",{collection:"prep"},owner);
  const skip=(skipped,week_revision,expected_revision)=>request("/api/workflow","POST",
    {action:"set_meal_skipped",week:target,date:target,slot:0,skipped,week_revision,expected_revision},owner);
  return {owner,target,path,recipe,task,getPrep,skip};
}

test("R2-T10a: ponowny przydział zwolnionej, wolnej porcji zachowuje rozchód surowca",async()=>{
  const f=await finalAuditFixture("audit_restore_free");
  assert.equal((await f.skip(true,1,3)).status,200);
  assert.equal(prepPortionBalance((await f.getPrep()).records[0]).free,1);
  assert.equal((await f.skip(false,2,4)).status,200);
  const p=await tool("simulate_plan",{week:f.target,week_revision:3,expected_revision:4,meal_prep_only:true},f.owner);
  const proposal=p.data.meal_prep.proposals.find(row=>row.reallocate);
  assert.ok(proposal,JSON.stringify(p));
  const result=await tool("commit_plan",{simulation_id:p.data.simulation_id,idempotency_key:"reassign",
    confirm_storage:true,meal_prep:[{key:proposal.key}]},f.owner);
  assert.equal(result.success,true,JSON.stringify(result));
  const [task]=(await f.getPrep()).records;
  assert.equal(task.targets.length,1);
  assert.deepEqual(task.stockSettlement,f.task.stockSettlement);
  const overview=await tool("get_overview",{week:f.target,view:"shopping"},f.owner);
  assert.equal(overview.ingredientBalance.find(row=>row.name==="Mąka")?.required ?? 0,0,
    "Ponowny przydział ma zachować pokrycie surowców już rozliczonych.");
});

test("R2-T10b: przywrócenie nie odzyskuje porcji wykorzystanej w innym posiłku",async()=>{
  const f=await finalAuditFixture("audit_restore_taken");
  assert.equal((await f.skip(true,1,3)).status,200);
  const p=await tool("simulate_plan",{week:f.target,week_revision:2,expected_revision:4,
    leftover:{id:f.task.id,date:f.target,slot:2}},f.owner);
  assert.equal((await tool("commit_plan",{simulation_id:p.data.simulation_id,idempotency_key:"take"},f.owner)).success,true);
  assert.equal((await f.skip(false,3,5)).status,200);
  const overview=await tool("get_overview",{week:f.target},f.owner);
  const preview=await tool("simulate_plan",{week:f.target,week_revision:4,expected_revision:5,meal_prep_only:true},f.owner);
  assert.equal(preview.data.meal_prep.proposals.some(row=>row.reallocate),false);
  assert.equal(overview.daily[0].morning_meals[0].evening_prep_status==="ready",false);
  const [task]=(await f.getPrep()).records;
  assert.equal(prepPortionBalance(task).free,0);
  assert.equal(task.consumedPortions,1);
});

test("R2-T11a: przypisanie tej samej receptury na inny dzień nie kopiuje gotowości",async()=>{
  const f=await finalAuditFixture("audit_copy_single",{withUsed:true});
  const day=isoAdd(f.target,1);
  const before=await f.getPrep();
  const result=await tool("schedule_recipe",{week:f.target,date:day,meal:"sniadanie",recipe_id:f.recipe.id,servings:1,expected_revision:1},f.owner);
  assert.equal(result.menu.find(meal=>meal.date===day)?.custom_recipe_id,f.recipe.id);
  assert.deepEqual(await f.getPrep(),before);
  const read=await tool("get_week",{week:f.target},f.owner);
  assert.notEqual(read.menu.find(meal=>meal.date===day).evening_prep_status,"ready");
});

for (const mode of ["day","week"]) test("R2-T11b: kopia "+mode+" nie powiela ready, used ani identyfikatora wolnej porcji",async()=>{
  const f=await finalAuditFixture("audit_copy_"+mode,{withSpare:true,withUsed:true});
  const before=await f.getPrep();
  const destination=isoAdd(f.target, mode==="day"?1:7);
  const proposal=await tool("simulate_copy_"+mode,mode==="day" ?
    {week:f.target,week_revision:1,expected_revision:3,source:f.target,destination} :
    {week:destination,week_revision:0,expected_revision:3,source_week:f.target,source_revision:1},f.owner);
  assert.equal(proposal.success,true,JSON.stringify(proposal));
  const saved=await tool("commit_plan",{simulation_id:proposal.data.simulation_id,idempotency_key:"audit-copy"},f.owner);
  assert.equal(saved.success,true,JSON.stringify(saved));
  assert.deepEqual(await f.getPrep(),before);
  const copied=(await request("/api/weeks/"+saved.data.week,"GET",undefined,f.owner)).data.state.days[mode==="day"?1:0];
  assert.equal(copied[0]?.customRecipeId,f.recipe.id);
  assert.equal(proposal.data.daily[mode==="day"?1:0].morning_meals[0].evening_prep_status==="ready",false);
  assert.equal(copied[2]?.meta?.preparedPortion,undefined,"Kopia powiela trwałe wskazanie już zużytej porcji.");
  assert.equal(copied[2],undefined,"Brak gramatur ma pominąć resztkę.");
  assert.ok(proposal.warnings.some(row=>row.code==="copy_prepared_meal_missing_recipe" && row.day===destination));
});

test("R2-T12: eksport i import zachowują przydziały, zużycie i rozchód partii",async()=>{
  const f=await finalAuditFixture("audit_backup_src",{withSpare:true,withUsed:true});
  const exported=await request("/api/backup","POST",{include_health:false},f.owner);
  assert.equal(exported.status,200);
  const destination="audit_backup_dst";
  const restored=await request("/api/backup/restore","POST",
    {backup:exported.data,apply:true,registry_revision:0,calendar_revision:0},destination);
  assert.equal(restored.status,200,JSON.stringify(restored));
  const [task]=(await tool("get_registry",{collection:"prep"},destination)).records;
  assert.deepEqual(task,f.task);
  assert.deepEqual(prepPortionBalance(task),{total:3,assigned:1,consumed:1,free:1});
});

test("R3-T07–T09 i T13: częściowe zwolnienie, dwa cykle przydziału i cofnięcie zachowują bilans",async()=>{
  const f=await finalAuditFixture("audit_r3_shared",{shared:true});
  const stock=async()=> (await tool("get_registry",{collection:"stocks"},f.owner)).records;
  const before=await stock();
  const required=async()=> {
    const overview=await tool("get_overview",{week:f.target,view:"shopping"},f.owner);
    return overview.ingredientBalance.find(row=>row.name==="Mąka")?.required ?? 0;
  };
  assert.equal(await required(),0);
  let weekRevision=1, revision=3;
  for(let i=0;i<2;i++) {
    assert.equal((await f.skip(true,weekRevision++,revision++)).status,200);
    const [remaining]=(await f.getPrep()).records;
    assert.equal(remaining.targets.length,1);
    assert.deepEqual(remaining.batchIngredients,f.task.batchIngredients);
    assert.deepEqual(remaining.stockSettlement,f.task.stockSettlement);
    assert.equal(await required(),0,"Pozostała porcja nadal w całości pokrywa swoje 100 g.");
    assert.equal((await f.skip(false,weekRevision++,revision)).status,200);
    const preview=await tool("simulate_plan",{week:f.target,week_revision:weekRevision,expected_revision:revision,meal_prep_only:true},f.owner);
    const proposal=preview.data.meal_prep.proposals.find(row=>row.reallocate);
    assert.ok(proposal);
    assert.deepEqual(preview.data.meal_prep.batch_balance.ingredients.map(row=>[row.covered,row.additional]),[[200,0]]);
    const args={simulation_id:preview.data.simulation_id,idempotency_key:"r3-cycle-"+i,
      confirm_storage:true,meal_prep:[{key:proposal.key}]};
    assert.equal((await tool("commit_plan",args,f.owner)).success,true);
    assert.equal((await tool("commit_plan",args,f.owner)).success,true);
    revision++;
    assert.equal(await required(),0);
    assert.deepEqual(await stock(),before);
    assert.deepEqual((await f.getPrep()).records[0].stockSettlement,f.task.stockSettlement);
  }
  const {events}=await tool("get_history",{},f.owner);
  assert.equal((await tool("undo_change",{id:events[0].id},f.owner)).undone,events[0].id);
  const [unassigned]=(await f.getPrep()).records;
  assert.equal(unassigned.targets.length,1);
  assert.deepEqual(unassigned.stockSettlement,f.task.stockSettlement);
  assert.equal(await required(),100);
  assert.deepEqual(await stock(),before);
});

test("R3-T10 i T12: pełny snapshot resztki kopiuje gramatury bez referencji i zmiany źródła",async()=>{
  const f=await finalAuditFixture("audit_r3_snapshot",{withSpare:true,withSnapshot:true});
  const before=await f.getPrep();
  const original=(await request(f.path,"GET",undefined,f.owner)).data.state.days[0][2];
  const destination=isoAdd(f.target,1);
  const p=await tool("simulate_copy_day",{week:f.target,week_revision:1,expected_revision:3,source:f.target,destination},f.owner);
  assert.equal(p.success,true);
  const {preparedPortion,...meta}=original.meta;
  assert.ok(preparedPortion);
  assert.deepEqual(p.data.plan.days[1][2],{...original,meta});
  assert.ok(p.data.plan.days[1][2].ingredients.length>0);
  assert.equal((await tool("commit_plan",{simulation_id:p.data.simulation_id,idempotency_key:"r3-snapshot"},f.owner)).success,true);
  assert.deepEqual(await f.getPrep(),before);
  assert.deepEqual((await request(f.path,"GET",undefined,f.owner)).data.state.days[0][2],original);
});

test("NC-004: pusta i pełna ocena tygodnia, pominięcie, żywienie oraz budżet",()=>{
  const date="2026-11-30";
  const meal={name:"Posiłek",ingredients:[["Ryż",100,"g"]],meta:{portions:1,minutes:5,portable:true,nutrition:{kcal:100}}};
  const registry={...blank,products:[{...product,id:"rice",packPrice:8}]};
  const run=(days,scope={mode:"complete",start:date,end:isoAdd(date,6)},items=[])=>{
    const plan={budget:400,items,days};
    return validateMenu({week:date,plan,registry,built:[],today:date,scope,analysis:analyze(date,plan,registry,[],date)});
  };
  const empty=run({});
  assert.equal(empty.complete,false);
  assert.equal(empty.counts.required,35);
  assert.equal(empty.counts.missing,35);
  assert.equal(empty.ready_to_commit,false);
  assert.ok(empty.issues.some(row=>row.code==="missing_meal" && row.date===date && row.meal==="sniadanie"));
  const full=run(Object.fromEntries(Array.from({length:7},(_,i)=>[i,Object.fromEntries(Array.from({length:5},(_,j)=>[j,meal]))])));
  assert.equal(full.complete,true);
  assert.equal(full.counts.active,35);
  const partial=run({0:{0:meal,1:{...meal,skipped:true}}},{mode:"partial",start:date},[{name:"Zakup bez ceny",bought:true}]);
  assert.deepEqual([partial.counts.active,partial.counts.skipped,partial.counts.occupied],[1,1,2]);
  assert.equal(partial.nutrition_complete,false);
  assert.deepEqual(partial.days[0].nutrition_fields.protein,{known:0,subtotal:null,total:null});
  assert.deepEqual(partial.days[0].nutrition_fields.kcal,{known:1,subtotal:100,total:null});
  assert.equal(partial.budget_verified,false);
  assert.equal(partial.within_budget,null);
  assert.equal(partial.issues.some(row=>row.code==="purchases_required"),true);
  assert.equal(partial.ready_to_commit,true);
});

test("NC-004: MCP rozróżnia częściowy zapis, blokady, zmiany problemów i odczyt bez zapisu",async()=>{
  const who="nc004_partial";
  const {week:current}=await tool("get_week",{},who);
  const next=isoAdd(current,7), path="/api/weeks/"+next;
  const args={week:next,week_revision:0,expected_revision:0};
  const explicit={mode:"complete",start:next,end:isoAdd(next,6)};
  const before=await request(path,"GET",undefined,who);
  const empty=await tool("validate_plan",{...args,validation_scope:explicit},who);
  assert.equal(empty.data.valid,true);
  assert.equal(empty.data.validation.ready_to_commit,false);
  assert.equal(empty.data.validation.counts.required,35);
  const partialWeek=await tool("validate_plan",{...args,validation_scope:{...explicit,mode:"partial"},
    changes:[{date:next,meal:"obiad",name:"Obiad"}]},who);
  assert.equal(partialWeek.data.validation.complete,false);
  assert.equal(partialWeek.data.validation.ready_to_commit,true);
  assert.deepEqual(await request(path,"GET",undefined,who),before);
  const proposed=await tool("simulate_plan",{...args,changes:[{date:next,meal:"obiad",name:"Obiad"}]},who);
  assert.equal(proposed.data.validation.ready_to_commit,true);
  assert.equal(proposed.data.validation.complete,true);
  assert.equal(proposed.data.validation.counts.required,1);
  assert.ok(proposed.data.validation_changes.resolved.some(issue=>issue.code==="missing_meal"));
  assert.ok(proposed.data.validation_changes.introduced.some(issue=>issue.code==="ingredients_incomplete"));
  assert.equal((await tool("commit_plan",{simulation_id:proposed.data.simulation_id,idempotency_key:"nc004"},who)).success,true);
  const overview=await tool("get_overview",{week:next},who);
  assert.equal(overview.validation.counts.active,1);
  assert.equal(overview.validation.nutrition_complete,false);
  await tool("set_meal_lock",{week:next,week_revision:1,expected_revision:0,date:next,slot:2,locked:true},who);
  const blocked=await tool("validate_plan",{week:next,week_revision:1,expected_revision:1,
    changes:[{date:next,meal:"obiad",name:"Zmiana"}]},who);
  assert.equal(blocked.data.validation.ready_to_commit,false);
  assert.ok(blocked.data.validation.issues.some(row=>row.code==="meal_locked" && row.severity==="BLOCKER"));
  const fullOwner="nc004_full";
  const meal={recipe:"",manual:true,name:"Posiłek",ingredients:[["Ryż",100,"g"]],
    meta:{portions:1,minutes:5,portable:true,nutrition:{kcal:100,protein:3,fat:1,carbs:20,fiber:2}}};
  const days=Object.fromEntries(Array.from({length:7},(_,i)=>[i,Object.fromEntries(Array.from({length:5},(_,j)=>[j,meal]))]));
  assert.equal((await request(path,"PUT",{revision:0,state:{budget:400,items:[],days}},fullOwner)).status,200);
  const full=await tool("validate_plan",{...args,week_revision:1,validation_scope:explicit},fullOwner);
  assert.equal(full.data.validation.complete,true);
  assert.equal(full.data.validation.nutrition_complete,true);
  assert.equal(full.data.validation.counts.active,35);
  if (process.env.NC004_REPORT_EXAMPLES) {
    for (const [label,result] of Object.entries({empty,partial:partialWeek,full,blocked})) {
      const {validation:v,valid}=result.data;
      console.log("NC004_EXAMPLE "+JSON.stringify({label,valid,complete:v.complete,ready_to_commit:v.ready_to_commit,
        scope:v.validation_scope,counts:v.counts,budget_verified:v.budget_verified,within_budget:v.within_budget,
        issues:v.issues.filter(row=>row.severity==="BLOCKER" || row.severity==="ERROR").slice(0,2)}));
    }
  }
});

test("NC-004: stan nieustalony składu, gramatury i wymóg śniadania na wynos",()=>{
  const date="2026-11-30";
  const entries={0:{name:"Brak katalogu",ingredients:[["Nowy produkt",30,"g"]]},
    1:{name:"Śniadanie",ingredients:[["Ryż",0,"g"]],meta:{portions:1,portable:false,minutes:8}}};
  const registry={...blank,products:[]};
  const plan={budget:400,items:[],days:{0:entries}};
  const report=validateMenu({week:date,plan,registry,built:[],today:date,scope:{mode:"complete",start:date},
    analysis:analyze(date,plan,registry,[],date)});
  assert.equal(report.safety_verified,null);
  assert.equal(report.days[0].morning.effective_minutes,null);
  assert.ok(report.issues.some(row=>row.code==="product_unverified"));
  assert.ok(report.issues.some(row=>row.code==="ingredients_incomplete" && row.severity==="ERROR"));
  assert.ok(report.issues.some(row=>row.code==="portable_breakfast" && row.blocking));
});

test("NC-004: alkohol i wykluczona receptura są blokowane w HTTP i MCP",async()=>{
  const who="nc004_excluded";
  const {week:current}=await tool("get_week",{},who);
  const date=isoAdd(current,7), path="/api/weeks/"+date;
  const save=(collection,record,expected_revision)=>tool("write_registry",
    {collection,operation:"upsert",record,expected_revision},who);
  const created=await save("products",{name:"Sos testowy",unit:"g",kind:"durable",addedAlcohol:true},0);
  assert.equal(created.revision,1);
  const changes=[{date,meal:"obiad",name:"Obiad",ingredients:[{name:"Sos testowy",quantity:20,unit:"g"}]}];
  const args={week:date,week_revision:0,expected_revision:1,changes};
  const result=await tool("validate_plan",args,who);
  assert.equal(result.data.valid,false);
  assert.ok(result.data.validation.issues.some(row=>row.code==="added_alcohol" && row.blocking));
  assert.equal((await tool("update_meals",{week:date,expected_revision:0,changes},who)).isError,true);
  const profile=(await tool("get_registry",{collection:"profile"},who)).records[0];
  const {id,...record}=profile;
  assert.equal((await save("profile",{...record,recipePreferences:[{key:"built:owsianka",value:"exclude"}]},1)).revision,2);
  assert.equal((await request(path,"PUT",{revision:0,state:{budget:400,items:[],days:{0:{0:{recipe:"owsianka"}}}}},who)).status,400);
  const excluded=await tool("validate_plan",{...args,expected_revision:2,
    changes:[{date,meal:"sniadanie",recipe_id:"owsianka"}]},who);
  assert.ok(excluded.data.validation.issues.some(row=>row.code==="recipe_excluded" && row.blocking));
  assert.equal((await tool("validate_plan",{...args,expected_revision:2,
    changes:[{date,meal:"obiad",name:"Błędna jednostka",ingredients:[{name:"Ryż",quantity:5,unit:"kg"}]}]},who)).success,false);
});

test("NC-004-R1 T18: zapis, kopie, ruch, przywrócenie, cofnięcie i import respektują wykluczenia",async()=>{
  const who="nc004_r1_excluded";
  const {week:current}=await tool("get_week",{},who);
  const date=isoAdd(current,7), path="/api/weeks/"+date, other=isoAdd(date,1);
  const edit=(collection,record,expected_revision)=>tool("write_registry",
    {collection,operation:"upsert",record,expected_revision},who);
  const recipe=await edit("recipes",{name:"Ryż testowy",servings:1,minutes:8,portable:true,addedAlcohol:false,ingredients:[ingredient],steps:["Ugotuj."]},0);
  assert.equal(recipe.revision,1,JSON.stringify(recipe));
  const schedule={week:date,expected_revision:0,date,meal:"obiad",recipe_id:recipe.record.id,servings:1};
  assert.equal((await tool("schedule_recipe",schedule,who)).revision,1);
  assert.equal((await tool("update_meals",{week:date,expected_revision:1,
    changes:[{date,meal:"kolacja",recipe_id:"owsianka"}]},who)).revision,2);
  const changeSkip=(skipped,week_revision,expected_revision)=>request("/api/workflow","POST",
    {action:"set_meal_skipped",week:date,date,slot:2,skipped,week_revision,expected_revision},who);
  assert.equal((await changeSkip(true,2,1)).status,200);
  assert.equal((await changeSkip(false,3,1)).status,200);
  assert.equal((await changeSkip(true,4,1)).status,200);
  const skipId=(await tool("get_history",{},who)).events[0].id;
  const {id,...profile}=(await tool("get_registry",{collection:"profile"},who)).records[0];
  const simulation=await tool("simulate_plan",{week:date,week_revision:5,expected_revision:1,
    changes:[{date:other,meal:"obiad",recipe_id:"owsianka"}]},who);
  assert.ok(simulation.data.simulation_id);
  const excluded=await edit("profile",{...profile,recipePreferences:[
    {key:"custom:"+recipe.record.id,value:"exclude"},{key:"built:owsianka",value:"exclude"}]},1);
  assert.equal(excluded.revision,2,JSON.stringify(excluded));
  const snapshot=async()=>Promise.all([request(path,"GET",undefined,who),request("/api/registry","GET",undefined,who),
    tool("get_history",{},who)]);
  const before=await snapshot(), [saved]=before;
  const rejected=await changeSkip(false,5,2);
  assert.equal(rejected.status,400,JSON.stringify(rejected));
  assert.match(JSON.stringify(rejected.data),/wykluczon/i);
  assert.equal((await tool("undo_change",{id:skipId},who)).isError,true);
  assert.equal((await tool("schedule_recipe",{...schedule,expected_revision:5,date:other},who)).isError,true);
  const changes=[{date:other,meal:"obiad",recipe_id:"owsianka"}];
  assert.equal((await tool("update_meals",{week:date,expected_revision:5,changes},who)).isError,true);
  assert.equal((await request(path,"PUT",{revision:5,state:{...saved.data.state,days:{...saved.data.state.days,
    1:{2:{recipe:"owsianka"}}}}},who)).status,400);
  const args={week:date,week_revision:5,expected_revision:2};
  for (const [name,extra] of [
    ["simulate_plan",{changes}],["simulate_copy_day",{source:date,destination:other}],
    ["simulate_move_meal",{source:date,destination:other,source_slot:4,destination_slot:4}],
    ["simulate_copy_week",{week:isoAdd(date,7),week_revision:0,source_week:date,source_revision:5}]
  ]) {
    const result=await tool(name,{...args,...extra},who);
    assert.ok(result.data.validation.issues.some(issue=>issue.code==="recipe_excluded" || /wykluczon/i.test(issue.message)),name);
    assert.equal(result.data.simulation_id,undefined,name);
  }
  assert.equal((await tool("commit_plan",{simulation_id:simulation.data.simulation_id,idempotency_key:"excluded"},who)).success,false);
  assert.deepEqual(await snapshot(),before);

  const backup={format:"nutrichef-backup",schema_version:5,registry:{data:{}},recipe_versions:[],
    weeks:[{week:isoAdd(date,7),state:{budget:400,items:[],days:{0:{4:{recipe:"owsianka"}}}}}]};
  const restore=async options=>request("/api/backup/restore","POST",{backup,...options},who);
  const preview=await restore({});
  assert.match(preview.data.conflicts.join(" "),/wykluczon/i);
  const approval={apply:true,registry_revision:preview.data.registry_revision,calendar_revision:preview.data.calendar_revision};
  assert.equal((await restore(approval)).status,400);
  assert.deepEqual(await snapshot(),before);
  backup.weeks[0].week=isoAdd(current,-140);
  assert.equal((await restore(approval)).status,200);
  assert.equal((await tool("get_week",{week:backup.weeks[0].week},who)).menu[0].recipe_id,"owsianka");
});

test("NC-004-R1 T20: schemat odrzuca złą ilość lub jednostkę; domena identyfikuje niedopasowanie",async()=>{
  const who="nc004_r1_units";
  const {week:current}=await tool("get_week",{},who);
  const date=isoAdd(current,7), path="/api/weeks/"+date;
  const stored=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,
    record:{name:"Ryż",kind:"durable",unit:"g"}},who);
  assert.equal(stored.revision,1);
  const state=(quantity,unit)=>({budget:400,items:[],days:{0:{2:{name:"Obiad",ingredients:[["Ryż",quantity,unit]]}}}});
  for (const [quantity,unit] of [[0,"g"],[-1,"g"],[10,"kg"]]) {
    const http=await request(path,"PUT",{revision:0,state:state(quantity,unit)},who);
    assert.equal(http.status,400);
    assert.match(JSON.stringify(http.data),quantity<=0?/dodatni/i:/jednostk/i);
    const rejected=await tool("validate_plan",{week:date,week_revision:0,expected_revision:1,
      changes:[{date,meal:"obiad",name:"Obiad",ingredients:[{name:"Ryż",quantity,unit}]}]},who);
    assert.equal(rejected.success,false);
    assert.equal(rejected.data?.validation,undefined);
    const plan=state(quantity,unit);
    const v=validateMenu({week:date,plan,registry:blank,built:[],today:date,
      analysis:analyze(date,plan,blank,[],date)});
    assert.ok(v.issues.some(row=>row.code==="ingredients_incomplete" && row.severity==="ERROR"));
  }
  const validation=await tool("validate_plan",{week:date,week_revision:0,expected_revision:1,
    validation_scope:{mode:"complete",start:date,slot:2},
    changes:[{date,meal:"obiad",name:"Obiad",ingredients:[{name:"Ryż",quantity:10,unit:"ml"}]}]},who);
  const mismatch=validation.data.validation.issues.find(row=>row.code==="ingredient_unit_mismatch");
  assert.deepEqual([mismatch.severity,mismatch.blocking,mismatch.expected,mismatch.actual,validation.data.validation.ingredients_complete],
    ["ERROR",true,"g","ml",false]);
  assert.equal((await request(path,"GET",undefined,who)).data.revision,0);
});

test("NC-004-R1 B02/T29: zależności poranne, pogorszenie i cztery kategorie zmian",async()=>{
  const who="nc004_r1_morning";
  const {week:current}=await tool("get_week",{},who);
  const date=isoAdd(current,7), path="/api/weeks/"+date;
  const recipe=minutes=>({name:"Śniadanie "+minutes,ingredients:[["Ryż",50,"g"]],
    meta:{portions:1,minutes,portable:true}});
  const seed=await request(path,"PUT",{revision:0,state:{budget:400,items:[],
    days:{0:{0:recipe(10),1:recipe(8),2:{name:"Obiad"}}}}},who);
  assert.equal(seed.status,200);
  const second=await tool("validate_plan",{week:date,week_revision:1,expected_revision:0,
    validation_scope:{mode:"partial",start:date,slot:1}},who);
  const limit=second.data.validation.issues.find(row=>row.code==="morning_limit");
  assert.deepEqual([second.data.validation.counts.required,limit.actual,limit.expected,limit.blocking],[1,18,15,true]);

  const created=await tool("write_registry",{collection:"recipes",operation:"upsert",expected_revision:0,
    record:{name:"Drugie śniadanie",ingredients:[ingredient],servings:1,addedAlcohol:false,minutes:45,activeMinutes:4,
      morningMinutes:9,eveningInstructions:"Przygotuj wieczorem.",portable:true,steps:["Ugotuj."]}},who);
  assert.equal(created.revision,1,JSON.stringify(created));
  const worse=await tool("simulate_plan",{week:date,week_revision:1,expected_revision:1,
    custom_recipe:{id:created.record.id,date,slot:1}},who);
  assert.equal(worse.data.validation.days[0].morning.planned_minutes,19);
  assert.equal(worse.data.validation.days[0].morning.conditional,true);
  assert.ok(worse.data.validation.issues.some(row=>row.code==="conditional_morning"));
  assert.equal(worse.data.validation.ready_to_commit,false);
  assert.equal(worse.data.simulation_id,undefined);
  const changed=worse.data.validation_changes.changed.find(row=>row.after.code==="morning_limit");
  assert.deepEqual([changed.before.actual,changed.after.actual,changed.worsened],[18,19,true]);
  const safe=await tool("simulate_plan",{week:date,week_revision:1,expected_revision:1,
    validation_scope:{mode:"partial",start:date},
    changes:[{date,meal:"podwieczorek",name:"Owoc"}]},who);
  const delta=safe.data.validation_changes;
  assert.ok(delta.existing.some(row=>row.code==="missing_meal" && row.slot===3));
  assert.ok(delta.resolved.some(row=>row.code==="missing_meal" && row.slot===3));
  assert.ok(delta.introduced.some(row=>row.code==="nutrition_incomplete" && row.slot===3));
  assert.ok(delta.remaining.some(row=>row.code==="morning_limit"));
  assert.equal(safe.data.validation.ready_to_commit,true);
  assert.equal((await tool("commit_plan",{simulation_id:safe.data.simulation_id,idempotency_key:"safe"},who)).success,true);

  const prior={code:"condition",category:"prep",message:"Warunek",severity:"WARNING",actual:1,blocking:false};
  for (const modified of [{severity:"ERROR"},{blocking:true},{actual:2}]) {
    const update=validationChanges({issues:[prior]},{issues:[{...prior,...modified}]});
    assert.equal(update.remaining.length,1);
    assert.equal(update.introduced.length,0);
    assert.equal(update.changed.length,1);
  }
  assert.equal(second.data.validation.ready_to_commit,false);
});

test("NC-004-R1 T23: FEFO wyjaśnia niedobór, rezerwację, termin partii i zakup",()=>{
  const date="2026-12-07";
  const meal=quantity=>({name:"Ryż",ingredients:[["Ryż",quantity,"g"]]});
  const lot=(id,quantity,availableOn,expiresOn)=>({id,productId:"rice",quantity,location:"pantry",availableOn,expiresOn});
  const registry={...blank,products:[{...product,id:"rice",min:null,max:null}],
    stocks:[lot("free",100,date,isoAdd(date,2)),lot("expired",80,isoAdd(date,-4),isoAdd(date,-1)),lot("late",30,isoAdd(date,2))]};
  const plan={budget:400,items:[],days:{0:{2:meal(60),4:meal(70)},1:{4:meal(20)}}};
  const report=validateMenu({week:date,plan,registry,built:[],today:date,
    scope:{mode:"partial",start:date,slot:4},analysis:analyze(date,plan,registry,[],date)});
  const line=report.issues.find(row=>row.code==="purchases_required");
  assert.deepEqual([line.date,line.slot,line.product_id,line.expected,line.actual,line.unit],[date,4,"rice",70,40,"g"]);
  assert.deepEqual([line.missing_quantity,line.reserved_quantity,line.expired_quantity,line.later_quantity],[30,60,80,30]);
  assert.deepEqual(line.reasons,["expired_lot","stock_not_available_by_date","reserved_for_other_meal","insufficient_free_stock"]);
  assert.deepEqual([line.severity,line.blocking,line.purchase_availability],["WARNING",false,"unknown"]);
  assert.equal(report.ready_to_commit,true);
});

test("NC-004-R1 T28: generator, symulacja, walidacja i pulpit oceniają ten sam plan",async()=>{
  const who="nc004_r1_equivalence";
  const {week:current}=await tool("get_week",{},who);
  const date=isoAdd(current,7), end=isoAdd(date,1);
  const args={week:date,week_revision:0,expected_revision:0,validation_scope:{mode:"partial",start:date,end}};
  const generated=await tool("generate_menu",{...args,start:date,days:2},who);
  assert.ok(generated.data.simulation_id,JSON.stringify(generated.data.validation.issues));
  assert.equal((await tool("commit_plan",{simulation_id:generated.data.simulation_id,idempotency_key:"equivalent"},who)).success,true);
  const saved={...args,week_revision:1};
  const simulated=await tool("simulate_plan",{...saved,meal_prep_only:true},who);
  const checked=await tool("validate_plan",saved,who);
  const overview=await tool("get_overview",{week:date,validation_scope:args.validation_scope},who);
  assert.deepEqual(simulated.data.plan,generated.data.plan);
  assert.ok(generated.data.validation.counts.active>0);
  for (const report of [simulated.data.validation,checked.data.validation,overview.validation])
    assert.deepEqual(report,generated.data.validation);
});

test("NC-004-R1: odrzucone przywrócenie chroni gotową partię, drugi przydział i stan zapasów",async()=>{
  const f=await finalAuditFixture("nc004_r1_allocations",{shared:true});
  assert.equal((await f.skip(true,1,3)).status,200);
  const {id,...profile}=(await tool("get_registry",{collection:"profile"},f.owner)).records[0];
  const excluded=await tool("write_registry",{collection:"profile",operation:"upsert",expected_revision:4,
    record:{...profile,recipePreferences:[{key:"custom:"+f.recipe.id,value:"exclude"}]}},f.owner);
  assert.equal(excluded.revision,5);
  const scope={mode:"partial",start:f.target,slot:1};
  const overview=await tool("get_overview",{week:f.target,validation_scope:scope},f.owner);
  const covered=overview.validation.issues.find(row=>row.code==="prep_ingredient_settled");
  assert.deepEqual([covered.severity,covered.actual,covered.unit,covered.prep_id],["INFO",100,"g",f.task.id]);
  assert.equal(overview.validation.issues.some(row=>row.code==="purchases_required"),false);
  const read=async()=>Promise.all([request(f.path,"GET",undefined,f.owner),f.getPrep(),
    tool("get_registry",{collection:"stocks"},f.owner),tool("get_history",{},f.owner)]);
  const before=await read();
  assert.equal(before[1].records[0].targets.length,1);
  assert.equal(before[2].records[0].quantity,75);
  assert.equal((await f.skip(false,2,5)).status,400);
  assert.deepEqual(await read(),before);
});

test("zakupy na wagę uczą wagi sztuki, zachowują koszt i zapisują stabilny przelicznik posiłku",async()=>{
  const who="weighed_bananas";
  const {week:current}=await tool("get_week",{},who);
  const date=isoAdd(current,7);
  const save=(collection, record, expected_revision)=>tool("write_registry",
    {collection,record,expected_revision,operation:"upsert"},who);
  const product=await save("products",{name:"Banan",aliases:["Banany"],unit:"g",kind:"fresh"},0);
  assert.equal(product.revision,1);
  const line={name:"Banany",productId:product.record.id,unit:"g",quantity:500,pieceCount:3,
    total:5.70,purchase:{quantity:0.5,unit:"kg"}};
  const receipt={shop:"Sklep testowy",date,lines:[line],alreadyCounted:false};
  const first=await save("receipts",receipt,1);
  assert.equal(first.revision,2,JSON.stringify(first));
  assert.deepEqual(first.record.lines[0],line);
  const changes=[{date,meal:"podwieczorek",name:"Banan",ingredients:[{name:"Banan",unit:"szt.",quantity:1}]}];
  const preview=await tool("simulate_plan",{week:date,week_revision:0,expected_revision:2,changes},who);
  assert.deepEqual(preview.data.plan.days[0][3].ingredients,[["Banan",166.667,"g"]]);
  assert.equal((await tool("update_meals",{week:date,expected_revision:0,changes},who)).revision,1);
  const second=await save("receipts",{...receipt,shop:"Inny sklep",lines:[{...line,quantity:300,total:3,pieceCount:1,
    purchase:{quantity:0.3,unit:"kg"}}]},2);
  assert.equal(second.revision,3);
  const uncounted=await save("receipts",{...receipt,shop:"Trzeci sklep",lines:[{...line,pieceCount:undefined}]},3);
  assert.equal(uncounted.revision,4);
  const {records}=await tool("get_registry",{collection:"receipts"},who);
  assert.equal(gramsPerPiece({products:[product.record],receipts:records},"Banan"),200);
  assert.equal(gramsPerPiece({products:[product.record],receipts:records},"Jabłko"),null);
  const later=[{...changes[0],date:isoAdd(date,1)}];
  assert.equal((await tool("update_meals",{week:date,expected_revision:1,changes:later},who)).revision,2);
  const {menu}=await tool("get_week",{week:date},who);
  assert.deepEqual(menu.map(row=>row.ingredients[0]),[
    {name:"Banan",quantity:166.667,unit:"g",piece_count:1,weight_estimated:true},
    {name:"Banan",quantity:200,unit:"g",piece_count:1,weight_estimated:true}]);
  const invalid=await save("receipts",{...receipt,shop:"Inny sklep",lines:[{...line,unit:"ml",productId:null,purchase:undefined}]},4);
  assert.equal(invalid.isError,true);
});

test("R4: produkcyjny format eksportu JSON odtwarza dane konta w izolacji, z ograniczeniami importu",async()=>{
  const source="r4_partial_source", target="r4_partial_destination";
  const created=await tool("write_registry",{collection:"products",operation:"upsert",expected_revision:0,record:product},source);
  await tool("write_registry",{collection:"logs",operation:"upsert",expected_revision:1,record:{date:week,weight:98}},source);
  for(const budget of [390,380]) {
    const {revision}=await tool("get_week",{week},source);
    assert.equal((await request(apiWeek,"PUT",{revision,state:{...existing,budget}},source)).status,200);
  }
  const {status,data:backup}=await request("/api/backup","POST",{include_health:true},source);
  assert.equal(status,200);
  assert.equal(backup.includes_health,true);
  assert.ok(backup.history.length>0);
  assert.equal(backup.weeks[0].revision,2);
  assert.ok(!Object.hasOwn(backup,"plan_runs") && !Object.hasOwn(backup,"hydration"));
  const path="/api/backup/restore", payload={backup,include_health:true};
  const {data:preview}=await request(path,"POST",payload,target);
  assert.deepEqual(preview.conflicts,[]);
  const applied=await request(path,"POST",{...payload,apply:true,
    registry_revision:preview.registry_revision,calendar_revision:preview.calendar_revision},target);
  assert.equal(applied.data.applied,true);
  assert.equal((await tool("get_registry",{collection:"products"},target)).records[0].id,created.record.id);
  assert.equal((await tool("get_registry",{collection:"logs"},target)).records[0].weight,98);
  const plan=await request(apiWeek,"GET",undefined,target);
  assert.equal(plan.data.state.budget,380);
  assert.equal(plan.data.revision,1);
  assert.deepEqual((await tool("get_history",{},target)).events.map(event=>event.title),["Odtworzenie kopii"]);
});

const hydrationPast="2026-10-25", hydrationAt=hydrationPast+"T10:00:00+01:00";
function hydrationFixture(who) {
  const call=(name,args={})=>tool(name,args,who);
  const input=(beverage_id,volume_ml,fields={})=>({beverage_id,volume_ml,at:hydrationAt,status:"drunk",...fields});
  const mutate=(name,expected_revision,idempotency_key,args)=>call(name,{expected_revision,idempotency_key,...args});
  return {call,input,mutate,record:(revision,key,entries)=>mutate("record_beverage_intake",revision,key,{entries}),
    report:(start=hydrationPast,end=start)=>call("get_hydration_report",{start,end})};
}

test("NC-004A dziennik: objętość, grupa, ponowienie, korekta, cofnięcie, plan, zakresy, strefa",async()=>{
  const f=hydrationFixture("hydration_core");
  const water=await f.record(0,"water",[f.input("still",250)]);
  assert.equal(water.revision,1,JSON.stringify(water));
  assert.equal((await f.report()).total_ml,250);
  const group=[f.input("coffee",200,{at:hydrationPast+"T02:30:00+02:00"}),
    f.input("coffee",200,{at:hydrationPast+"T02:30:00+01:00"}),f.input("still",500)];
  const saved=await f.record(1,"group",group);
  assert.equal(saved.records.reduce((sum,row)=>sum+row.volume_ml,0),900);
  assert.equal(saved.records[0].day,saved.records[1].day);
  assert.notEqual(saved.records[0].at,saved.records[1].at);
  const repeat=await f.record(1,"group",group);
  assert.equal(repeat.replayed,true);
  assert.deepEqual(repeat.records,saved.records);
  assert.equal((await f.record(1,"group",[f.input("coffee",300)])).isError,true);
  let report=await f.report();
  assert.equal(report.total_ml,1150);
  assert.equal(report.days[0].other_ml,400);
  assert.equal(report.days[0].target_ml,null);
  assert.equal(report.days[0].progress,null);
  assert.equal(report.days[0].caffeine.unknown_count,2);
  assert.equal(report.days[0].nutrition.kcal.combined_complete,false);
  const updated=await f.mutate("update_beverage_intake",2,"edit",{id:water.records[0].id,changes:{volume_ml:300}});
  assert.equal(updated.records[0].volume_ml,300);
  assert.equal((await f.report()).total_ml,1200);
  await f.mutate("delete_beverage_intake",3,"delete",{id:water.records[0].id});
  assert.equal((await f.report()).total_ml,900);
  await f.mutate("undo_hydration_change",4,"undo",{event_id:"delete"});
  assert.equal((await f.report()).total_ml,1200);
  for (const volume of [0,-5,1.2,Infinity]) assert.equal((await f.record(5,"invalid",[f.input("still",volume)])).isError,true);
  const planned=await f.record(5,"plan",[f.input("still",200,{status:"planned"})]);
  report=await f.report();
  assert.equal(report.total_ml,1200);
  assert.equal(report.days[0].planned_ml,200);
  const confirmed=await f.mutate("update_beverage_intake",6,"confirm",{id:planned.records[0].id,changes:{status:"drunk"}});
  assert.equal(confirmed.records[0].id,planned.records[0].id);
  assert.equal((await f.report()).total_ml,1400);
  assert.equal((await f.report()).days[0].planned_ml,0);
  const zero=await f.record(7,"zero",[{at:"2026-10-26T14:00:00Z",status:"zero"}]);
  assert.equal(zero.revision,8);
  const daily=await f.report(), weekly=await f.report("2026-10-23","2026-10-29"), monthly=await f.report("2026-10-01","2026-10-31");
  assert.deepEqual([daily.total_ml,weekly.total_ml,monthly.total_ml],[1400,1400,1400]);
  assert.equal(weekly.days.find(row=>row.date==="2026-10-26").confirmed_zero,true);
  assert.equal(weekly.days.find(row=>row.date==="2026-10-27").recorded,false);
  assert.deepEqual([weekly.recorded_days,weekly.missing_days,weekly.average_ml],[2,5,700]);
  const page=await f.call("get_beverage_intake",{start:hydrationPast,limit:2,status:"drunk",category:"coffee"});
  assert.equal(page.entries.length,2);
  if(process.env.NC42_EXAMPLES) console.log("NC42_EXAMPLE "+JSON.stringify({batch:saved,report:daily}));
});

test("NC-004A snapshot katalogu, dodatki, kofeina szacunkowa i koszt magazynowy FEFO",async()=>{
  const who="hydration_stock",f=hydrationFixture(who);
  const save=(collection, record, expected_revision)=>f.call("write_registry",
    {collection,record,expected_revision,operation:"upsert"});
  const milk=await save("products",{name:"Mleko",unit:"ml",kind:"durable",nutrition:{kcal:60,protein:3,
    fat:3,carbs:4,fiber:0}},0);
  assert.equal(milk.revision,1,JSON.stringify(milk));
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const lot=(quantity,expiresOn)=>({productId:milk.record.id,location:"fridge",quantity,availableOn:today,expiresOn});
  const first=await save("stocks",lot(20,isoAdd(today,2)),1);
  const second=await save("stocks",lot(70,isoAdd(today,5)),2);
  const receipt=await save("receipts",{date:today,shop:"Test",lines:[{name:"Mleko",unit:"ml",quantity:90,total:4}],alreadyCounted:false},3);
  assert.equal(receipt.revision,4);
  const recipe=await f.mutate("write_beverage",0,"define",{beverage:{name:"Kawa testowa",category:"coffee",default_ml:200,
    nutrition_per_100_ml:{kcal:0,protein:0,fat:0,carbs:0,fiber:0},alcohol_status:"none"}});
  const coffee=recipe.records[0].id;
  const drink=f.input(coffee,200,{at:new Date().toISOString(),additions:[{product_id:milk.record.id,quantity:30,unit:"ml"}],
    caffeine:{mg:67,quality:"estimated",source:"dane testowe"}});
  const saved=await f.record(1,"coffee",[drink]);
  assert.deepEqual([saved.records[0].volume_ml,saved.records[0].base_ml,saved.records[0].nutrition.kcal],[200,170,18]);
  let stocks=(await f.call("get_registry",{collection:"stocks"})).records;
  assert.equal(stocks.reduce((sum,row)=>sum+row.quantity,0),90);
  assert.equal((await f.report(today)).days[0].caffeine.estimated_mg,67);
  const redefined=await f.mutate("write_beverage",2,"rename",{id:coffee,beverage:{name:"Inna kawa",category:"coffee",default_ml:250}});
  assert.equal(redefined.revision,3);
  assert.equal((await f.report(today)).days[0].last_entry.name,"Kawa testowa");
  const stock=await f.record(3,"settle",[{...drink,stock:true}]);
  assert.equal(stock.revision,4,JSON.stringify(stock));
  stocks=(await f.call("get_registry",{collection:"stocks"})).records;
  assert.equal(stocks.find(row=>row.id===first.record.id),undefined);
  assert.equal(stocks.find(row=>row.id===second.record.id).quantity,60);
  const {week:current}=await f.call("get_week");
  assert.equal((await f.call("get_overview",{week:current,view:"budget"})).budget.actual,4);
  const undone=await f.mutate("undo_hydration_change",4,"undo-stock",{event_id:"settle"});
  assert.equal(undone.revision,5);
  assert.equal((await f.call("get_registry",{collection:"stocks"})).records.reduce((sum,row)=>sum+row.quantity,0),90);
});

test("NC-004A cele datowane, aktywność, prywatność kopii, izolacja, rewizja i awaria transakcji",async()=>{
  const who="hydration_goals",f=hydrationFixture(who), outsider=hydrationFixture("hydration_other");
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const tomorrow=isoAdd(today,1);
  const goal=await f.mutate("update_hydration_settings",0,"goal",{settings:{effective_on:today,
    target_ml:250,max_ml:250,source:"clinician",reminders_enabled:true,interval_minutes:15}});
  assert.equal(goal.revision,1);
  const scheduled=await f.mutate("update_hydration_settings",1,"tomorrow",{settings:{effective_on:tomorrow,
    target_ml:500,source:"user",reminders_enabled:false}});
  assert.equal(scheduled.revision,2);
  const activity=await f.call("write_registry",{collection:"logs",operation:"upsert",expected_revision:0,
    record:{date:today,activity:"Spacer",minutes:30}});
  assert.equal(activity.revision,1,JSON.stringify(activity));
  const drink={...f.input("still",250,{activity_id:activity.record.id,activity_phase:"after"}),at:new Date().toISOString()};
  const entry=await f.record(2,"after_walk",[drink]);
  assert.equal(entry.revision,3,JSON.stringify(entry));
  const period=await f.report(today,tomorrow);
  assert.deepEqual(period.days.map(row=>row.target_ml),[250,500]);
  assert.deepEqual(period.days[0].reminders,[]);
  assert.equal(period.days[0].messages[0].code,"fluid_ceiling_reached");
  assert.equal(period.days[1].progress,null);
  assert.equal((await outsider.report(today)).total_ml,0);
  assert.equal((await outsider.mutate("delete_beverage_intake",0,"other",{id:entry.records[0].id})).isError,true);
  assert.equal((await f.record(2,"stale",[drink])).isError,true);
  fixtureDatabase.exec("CREATE TRIGGER hydration_failure BEFORE INSERT ON nutrichef_hydration_events "+
    "WHEN NEW.id='force_rollback' BEGIN SELECT RAISE(ABORT,'Test rollback'); END");
  try { assert.equal((await f.record(3,"force_rollback",[drink,drink])).isError,true); }
  finally { fixtureDatabase.exec("DROP TRIGGER hydration_failure"); }
  assert.equal((await f.report(today)).total_ml,250);
  const redacted=await request("/api/backup","POST",{include_health:false},who);
  assert.equal(redacted.data.hydration,undefined);
  const backup=(await request("/api/backup","POST",{include_health:true},who)).data;
  assert.equal(backup.hydration.events.length,3);
  const target="hydration_restored", payload={backup,include_health:true};
  const preview=await request("/api/backup/restore","POST",payload,target);
  assert.deepEqual(preview.data.conflicts,[]);
  const applied=await request("/api/backup/restore","POST",{...payload,apply:true,
    hydration_revision:preview.data.hydration_revision,registry_revision:preview.data.registry_revision,
    calendar_revision:preview.data.calendar_revision},target);
  assert.equal(applied.status,200,JSON.stringify(applied));
  const restored=(await request("/api/backup","POST",{include_health:true},target)).data;
  assert.deepEqual(restored.hydration,backup.hydration);
});

test("NC-004A nie dubluje spożycia powiązanego posiłku i korzysta z raportu w HTTP oraz MCP",async()=>{
  const who="hydration_link",f=hydrationFixture(who), date="2026-10-26";
  const meal={name:"Śniadanie z mlekiem",ingredients:[["Mleko",200,"ml"]],
    meta:{portions:1,minutes:5,nutrition:{kcal:120,protein:6,fat:6,carbs:8,fiber:0}}};
  assert.equal((await request("/api/weeks/"+date,"PUT",{revision:0,state:{budget:400,items:[],
    days:{0:{0:meal}}}},who)).status,200);
  const eaten=await f.call("record_meal_consumption",{week:date,week_revision:1,expected_revision:0,
    date,slot:0,portions:1});
  assert.equal(eaten.data?.revision,1,JSON.stringify(eaten));
  const b=await f.mutate("write_beverage",0,"milk",{beverage:{name:"Mleko",category:"dairy",default_ml:200,
    nutrition_per_100_ml:{kcal:60,protein:3,fat:3,carbs:4,fiber:0}}});
  const linked=await f.record(1,"linked",[f.input(b.records[0].id,200,{at:date+"T09:30:00Z",
    meal:{day:date,slot:0,nutrition_in_meal:true}})]);
  assert.equal(linked.revision,2,JSON.stringify(linked));
  const report=await f.report(date);
  assert.equal(report.total_ml,200);
  assert.deepEqual(report.days[0].nutrition.kcal,{beverages:120,known:1,planned_meals:120,
    planned_meals_known:1,actual_meals:120,combined_subtotal:120,combined_complete:true});
  const http=await request("/api/hydration","POST",{tool:"get_hydration_report",args:{start:date,end:date}},who);
  assert.deepEqual(http.data,report);
});

test("NC-004A przypomnienia respektują limit, ciszę, pauzę i brak danych nie blokuje planu", async t=>{
  const who="hydration_reminders", f=hydrationFixture(who);
  const today=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const noon=today+"T12:00:00+01:00";
  t.mock.method(Date,"now",()=>Date.parse(noon));
  const setting={effective_on:today,source:"clinician",target_ml:250,max_ml:250,reminders_enabled:true,
    active_from:"00:00",active_until:"23:59",reminder_times:[new Intl.DateTimeFormat("sv-SE",{
      timeZone:"Europe/Warsaw",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(noon))]};
  const set=(revision,fields)=>f.mutate("update_hydration_settings",revision,"s"+revision,{settings:{...setting,...fields}});
  assert.equal((await set(0,{})).revision,1);
  assert.equal((await f.report(today)).days[0].reminders.length,1);
  assert.equal((await set(1,{quiet_from:"00:00",quiet_until:"23:59"})).revision,2);
  assert.deepEqual((await f.report(today)).days[0].reminders,[]);
  assert.equal((await set(2,{paused_until:today+"T23:59:00Z"})).revision,3);
  assert.deepEqual((await f.report(today)).days[0].reminders,[]);
  assert.equal((await set(3,{reminders_enabled:false})).revision,4);
  assert.deepEqual((await f.report(today)).days[0].reminders,[]);
  assert.equal((await set(4,{})).revision,5);
  assert.equal((await f.record(5,"finish",[f.input("still",250,{at:noon})])).revision,6);
  assert.deepEqual((await f.report(today)).days[0].reminders,[]);

  const unrelated=hydrationFixture("hydration_no_data");
  const {week:current}=await unrelated.call("get_week");
  const date=isoAdd(current,7);
  const proposal=await unrelated.call("simulate_plan",{week:date,week_revision:0,expected_revision:0,
    changes:[{date,meal:"obiad",name:"Danie"}]});
  assert.equal(proposal.data.validation.ready_to_commit,true);
  assert.equal((await unrelated.call("commit_plan",{simulation_id:proposal.data.simulation_id,idempotency_key:"no_hydration"})).success,true);
});

test("NC-004A potwierdzony rozchód napoju chroni zarezerwowaną partię",async()=>{
  const who="hydration_reservations", f=hydrationFixture(who);
  const local=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());
  const tomorrow=isoAdd(local,1), monday=isoAdd(tomorrow,-((new Date(tomorrow+"T12:00Z").getUTCDay()+6)%7));
  const index=(Date.parse(tomorrow)-Date.parse(monday))/86400000;
  const product=await f.call("write_registry",{collection:"products",operation:"upsert",expected_revision:0,
    record:{name:"Sok testowy",unit:"ml",kind:"durable"}});
  const lot=await f.call("write_registry",{collection:"stocks",operation:"upsert",expected_revision:1,
    record:{productId:product.record.id,location:"pantry",quantity:100,availableOn:local}});
  const path="/api/weeks/"+monday, meal={name:"Danie",ingredients:[["Sok testowy",80,"ml"]]};
  assert.equal((await request(path,"PUT",{revision:0,state:{budget:400,items:[],days:{[index]:{2:meal}}}},who)).status,200);
  const catalog=await f.mutate("write_beverage",0,"juice",{beverage:{name:"Sok testowy",category:"juice",
    default_ml:100,product_id:product.record.id}});
  const input=f.input(catalog.records[0].id,30,{at:new Date().toISOString(),stock:true});
  assert.equal((await f.record(1,"overlap",[input])).isError,true);
  assert.equal((await f.report(local)).total_ml,0);
  assert.equal((await f.call("get_registry",{collection:"stocks"})).records.find(row=>row.id===lot.record.id).quantity,100);
  assert.equal((await f.record(1,"available",[{...input,volume_ml:20}])).revision,2);
  assert.equal((await f.call("get_registry",{collection:"stocks"})).records.find(row=>row.id===lot.record.id).quantity,80);
});

test("NC-004A-R1: powiązany produkt i dodatki są sprawdzane bez zmiany historii",async()=>{
  const f=hydrationFixture("hydration_alcohol_audit");
  const save=(name,addedAlcohol,expected_revision,id)=>f.call("write_registry",{
    collection:"products",operation:"upsert",expected_revision,...(id?{id}:{}),
    record:{name,unit:"ml",kind:"durable",addedAlcohol}
  });
  const blocked=(await save("Produkt X",true,0)).record;
  const base=(await save("Produkt Y",false,1)).record;
  const addition=(await save("Produkt Z",false,2)).record;
  const definition={name:"Napój testowy",category:"other",default_ml:200,alcohol_status:"none"};
  const define=(version,key,product_id)=>f.mutate("write_beverage",version,key,{beverage:{...definition,product_id}});
  const before=await f.call("list_beverages");
  const refusedDefine=await define(0,"blocked_base",blocked.id);
  const afterRefusal=await f.call("list_beverages");
  const allowed=await define(afterRefusal.revision,"allowed_base",base.id);
  const beverage=allowed.records[0].id;
  const add=product=>[{product_id:product.id,quantity:30,unit:"ml"}];
  const normal=f.input(beverage,200,{additions:add(addition)});
  const historical=await f.record(allowed.revision,"history",[normal]);
  const planned=await f.record(historical.revision,"plan",[{...normal,status:"planned"}]);
  const journal=()=>f.call("get_beverage_intake",{start:hydrationPast});
  const checkpoint=await journal();
  const refusedAdd=await f.record((await journal()).revision,"blocked_add",[{...normal,additions:add(blocked)}]);
  assert.equal((await save(base.name,true,3,base.id)).revision,4);
  const refusedRecord=await f.record((await journal()).revision,"blocked_record",[normal]);
  const refusedConfirmation=await f.mutate("update_beverage_intake",(await journal()).revision,"blocked_confirmation",{
    id:planned.records[0].id,changes:{status:"drunk"}
  });
  assert.equal((await save(base.name,false,4,base.id)).revision,5);
  assert.equal((await save(addition.name,true,5,addition.id)).revision,6);
  const refusedChangedAdd=await f.record((await journal()).revision,"changed_add",[normal]);
  const refusedCachedAdd=await f.mutate("update_beverage_intake",(await journal()).revision,"cached_add",{
    id:planned.records[0].id,changes:{status:"drunk"}
  });
  assert.deepEqual([refusedDefine,refusedAdd,refusedRecord,refusedConfirmation,refusedChangedAdd,refusedCachedAdd]
    .map(result=>result.isError===true),[true,true,true,true,true,true]);
  for(const rejected of [refusedDefine,refusedAdd,refusedRecord,refusedConfirmation,refusedChangedAdd,refusedCachedAdd])
    assert.match(rejected.content[0].text,/alkohol/i);
  assert.deepEqual(afterRefusal,before);
  assert.deepEqual(await journal(),checkpoint);
  const history=await f.call("get_hydration_report",{start:hydrationPast});
  assert.equal(history.total_ml,200);
  assert.deepEqual(history.days[0].last_entry,historical.records[0]);
});
