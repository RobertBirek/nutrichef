const regLists = [...collectionNames.filter(k=>k !== "profile"),"intakes","cooks","waste","mealConsumption","mealLocks"];
const itemKey = item => JSON.stringify([item.name,item.cycleStart || ""]);
function groups(state,data) {
  const values = new Map();
  const put = (path,value) => values.set(JSON.stringify(path),value);
  if (state) {
    put(["budget"],state.budget);
    for (const [d,slots] of Object.entries(state.days)) for (const [s,v] of Object.entries(slots)) put(["meal",d,s],v);
    for (const key of new Set(state.items.map(itemKey))) put(["items",key],state.items.filter(i=>itemKey(i)===key));
  }
  if (data) {
    put(["profile"],data.profile);
    for (const k of regLists) for (const v of data[k] || []) put([k,v.id],v);
  }
  return values;
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
async function changeStatements(db,user,week,title,plan,reg,undoId,extraStatements=[]) {
  const before = groups(plan?.old.state,reg?.old.data);
  const after = groups(plan?.state,reg?.data);
  const changes = [];
  for (const key of new Set([...before.keys(),...after.keys()])) {
    if (!same(before.get(key),after.get(key))) changes.push([JSON.parse(key),before.get(key) ?? null,after.get(key) ?? null]);
  }
  const commands = [...extraStatements];
  const add = (sql,...args) => commands.push(db.prepare(sql).bind(...args));
  function guard(query,args,expected) {
    add("SELECT CASE WHEN COALESCE(("+query+"),0)=? THEN 1 ELSE json('stale revision') END",...args,expected);
  }
  if (plan) {
    if(!same(plan.old.state.days,plan.state.days)) {
      const locks=reg?.old ?? await readRegistry(db,user);
      const issues=lockedMealChanges(week,plan.old.state,plan.state,locks.data);
      if(issues.length) throw Object.assign(new RequestError(issues[0],409),{code:"PLAN_CONFLICT"});
      guard("SELECT revision FROM nutrichef_registry WHERE user_id=?",[user],locks.revision);
    }
    guard("SELECT revision FROM nutrichef_weeks WHERE user_id=? AND week=?",[user,week],plan.old.revision);
    add("INSERT INTO nutrichef_weeks(user_id,week,revision,state) VALUES(?,?,?,?) ON CONFLICT(user_id,week) DO UPDATE SET revision=excluded.revision,state=excluded.state",user,week,plan.old.revision+1,JSON.stringify(plan.state));
  }
  if (reg) {
    const payload=JSON.stringify(reg.data);
    check(new TextEncoder().encode(payload).length<=1500000,"Rejestr osiągnął limit rozmiaru.");
    guard("SELECT revision FROM nutrichef_registry WHERE user_id=?",[user],reg.old.revision);
    add("INSERT INTO nutrichef_registry(user_id,revision,state) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,state=excluded.state",user,reg.old.revision+1,payload);
  }
  for(const [[key,id],previous] of changes) {
    if(key!=="recipes" || !previous) continue;
    add("INSERT INTO nutrichef_recipe_versions(user_id,recipe_id,revision,state) VALUES(?,?,MAX(?,COALESCE((SELECT MAX(revision)+1 FROM nutrichef_recipe_versions WHERE user_id=? AND recipe_id=?),1)),?)",
      user,id,reg.old.revision,user,id,JSON.stringify(previous));
  }
  if (undoId) {
    guard("SELECT 1-undone FROM nutrichef_history WHERE user_id=? AND id=?",[user,undoId],1);
    add("UPDATE nutrichef_history SET undone=1 WHERE user_id=? AND id=?",user,undoId);
  }
  if (changes.length && !undoId) {
    if (title.startsWith("Zmiana ")) {
      const area={products:"Katalog",stocks:"Zapasy",receipts:"Paragon",logs:"Monitoring",recipes:"Przepis",profile:"Profil",prep:"Meal prep",meal:"Posiłek",budget:"Budżet",items:"Zakupy"};
      const [[path,old,next]]=changes;
      const item=next || old;
      const label=Array.isArray(item)?item[0]?.name:item?.name || item?.shop;
      title=(area[path[0]] || title)+(label?" · "+label:"")+(changes.length>1?" (zmiany: "+changes.length+")":"");
    }
    add("INSERT INTO nutrichef_history(user_id,week,title,changes) VALUES(?,?,?,?)",user,week,title,JSON.stringify(changes));
    add("DELETE FROM nutrichef_history WHERE user_id=? AND id < COALESCE((SELECT id FROM nutrichef_history WHERE user_id=? ORDER BY id DESC LIMIT 1 OFFSET 99),0)",user,user);
  }
  return commands;
}
async function commitChanges(db,user,week,title,plan,reg,undoId,extraStatements=[]) {
  const commands = await changeStatements(db,user,week,title,plan,reg,undoId,extraStatements);
  try { await db.batch(commands); } catch(error) {
    if (/malformed JSON/i.test(error.message+" "+error.cause)) throw new RequestError("Dane zmieniły się podczas zapisu. Odśwież widok.",409);
    throw error;
  }
}
const selectedLine = schema({index:integer(0,79),quantity:measure,location:choice(Object.keys(locations)),expiresOn:optional(dateValue),kind:choice(["fresh","durable"]),shoppingIndex:optional(integer(0,299))},["index","quantity","location","kind"]);
const motion = {week:weekField,week_revision:revisionField,expected_revision:revisionField};
const workflowTools = Object.entries({
  get_history:["Historia zmian",schema({limit:integer(1,100)},[])],
  undo_change:["Cofnij wybraną zmianę bez nadpisywania późniejszych edycji",schema({id:integer(1,Number.MAX_SAFE_INTEGER)})],
  receive_receipt:["Przyjmij pozycje zapisanego paragonu do zapasów i powiąż zakupy",schema({...motion,receipt_id:idValue,lines:array(selectedLine,80,1)})],
  cook_meal:["Zapisz rzeczywiste zużycie wskazanych partii i pozostałe porcje",schema({...motion,day:integer(0,6),slot:integer(0,4),portions:integer(1,20),leftovers:integer(0,19),lots:array(schema({id:idValue,quantity:measure}),150)})]
}).map(([name,[description,inputSchema]])=>({name,title:description,description,inputSchema,annotations:{readOnlyHint:name==="get_history",openWorldHint:false}}));
async function undoChange(db,user,id) {
  const event=await db.prepare("SELECT * FROM nutrichef_history WHERE user_id=? AND id=?").bind(user,id).first();
  check(event && !event.undone,"Zmiana niedostępna lub już cofnięta.");
  const changes=JSON.parse(event.changes);
  const weekly=path=>["budget","items","meal"].includes(path[0]);
  const plan=changes.some(([p])=>weekly(p))?await readWeek(db,user,event.week):null;
  const reg=changes.some(([p])=>!weekly(p))?await readRegistry(db,user):null;
  const state=structuredClone(plan?.state),data=structuredClone(reg?.data);
  const current=groups(state,data);
  for (const [path,old,next] of changes) {
    check(same(current.get(JSON.stringify(path)) ?? null,next),"Ten wpis zmieniono później. Najpierw sprawdź nowszą zmianę.");
    const [key,a,b]=path;
    if (key==="budget") state.budget=old;
    else if (key==="meal") {
      const slots=state.days[a] ??= {};
      if(old) slots[b]=old; else delete slots[b];
    } else if (key==="items") {
      const idx=state.items.findIndex(i=>itemKey(i)===a);
      state.items=state.items.filter(i=>itemKey(i)!==a);
      state.items.splice(idx<0?state.items.length:idx,0,...(old||[]));
    } else if(key==="profile") data.profile=old;
    else {
      data[key]=(data[key]||[]).filter(v=>v.id!==a);
      if(old) data[key].push(old);
    }
  }
  if(data) {
    for(const k of collectionNames.filter(k=>k!=="profile")) for(const {id,...v} of data[k]) cleanRegistryRecord(data,k,v,id);
    for(const intake of data.intakes || []) check(data.receipts.some(r=>r.id===intake.receiptId),"Paragon ma powiązane przyjęcie.");
  }
  if(state) await verifyMealProducts(db,user,event.week,state);
  await commitChanges(db,user,event.week,"Cofnięcie",plan && {old:plan,state:cleanWeek(state)},reg && {old:reg,data},id);
  return {undone:id};
}
async function workflow(db,user,name,args) {
  const tool=workflowTools.find(t=>t.name===name);
  check(tool,"Nieznana operacja.");
  validateShape(args,tool.inputSchema,name);
  if(name==="get_history") {
    const {results}=await db.prepare("SELECT id,week,title,at,undone FROM nutrichef_history WHERE user_id=? ORDER BY id DESC LIMIT ?").bind(user,args.limit || 50).all();
    return {events:results};
  }
  if(name==="undo_change") return undoChange(db,user,args.id);
  weekDate(args.week);
  const [reg,plan]=await Promise.all([readRegistry(db,user),readWeek(db,user,args.week)]);
  requireRevision(reg,args.expected_revision);
  requireRevision(plan,args.week_revision);
  const data=structuredClone(reg.data),state=structuredClone(plan.state);
  const guards=[];
  const today=todayInPoland().toISOString().slice(0,10);
  let title;
  if(name==="receive_receipt") {
    const receipt=data.receipts.find(r=>r.id===args.receipt_id);
    check(receipt && receipt.date>=args.week && receipt.date<=isoAdd(args.week,6),"Wybierz tydzień zakupu.");
    title="Przyjęcie zakupów · "+receipt.shop;
    data.intakes ??= [];
    const linked=new Set();
    for(const row of args.lines) {
      const line=receipt.lines[row.index];
      check(line && row.quantity<=line.quantity,"Sprawdź pozycję i ilość.");
      check(!data.intakes.some(i=>i.receiptId===receipt.id && i.index===row.index),"Pozycja została już przyjęta.");
      const product=(line.productId && productFor(data,line.productId)) || matchProduct(data.products,line.name,line.unit) || editRegistry(data,"products","upsert",undefined,{name:line.name,unit:line.unit,kind:row.kind});
      const lot=editRegistry(data,"stocks","upsert",undefined,{productId:product.id,location:row.location,quantity:row.quantity,availableOn:receipt.date,expiresOn:row.expiresOn||null,label:receipt.shop});
      data.intakes.push({id:crypto.randomUUID(),receiptId:receipt.id,index:row.index,lotId:lot.id});
      if(row.shoppingIndex!=null) {
        const item=state.items[row.shoppingIndex];
        check(item && !linked.has(row.shoppingIndex),"Pozycja listy została powiązana więcej niż raz.");
        linked.add(row.shoppingIndex);
        item.bought=true;
        item.price=receipt.alreadyCounted ? line.total : null;
      }
    }
  } else {
    const meal=state.days[args.day]?.[args.slot];
    const day=isoAdd(args.week,args.day);
    check(meal && day<=today && args.leftovers<args.portions,"Sprawdź datę i liczbę porcji.");
    const key=day+"-"+args.slot;
    data.cooks ??= [];
    check(!data.cooks.some(c=>c.id===key),"Ten posiłek został już rozliczony.");
    const calendar=await readReservationCalendar(db,user,today);
    guards.push(guardReservationCalendar(db,user,today,calendar));
    const {reservations}=analyzeAcrossWeeks(args.week,state,reg.data,recipes,today,calendar);
    const available=new Map(reservations.map(row=>[row.id,availableForMeal(row,day,args.slot)]));
    const usedByLot=new Map();
    for(const used of args.lots) {
      const free=available.get(used.id) ?? 0;
      check(used.quantity<=free,"Ilość przekracza zapas dostępny dla tego posiłku. Sprawdź rezerwacje.");
      available.set(used.id,amount(free-used.quantity));
      const lot=data.stocks.find(l=>l.id===used.id);
      check(lot && lot.availableOn<=day && used.quantity<=lot.quantity,"Brak wybranej ilości w partii.");
      const deadline=stockDeadline(lot,productFor(data,lot.productId),data.profile);
      check(!deadline || deadline>=day,"Partia po terminie wykorzystania.");
      lot.quantity=amount(lot.quantity-used.quantity);
      const entry=usedByLot.get(lot.id) || {lotId:lot.id,quantity:0};
      entry.quantity=amount(entry.quantity+used.quantity);
      usedByLot.set(lot.id,entry);
    }
    data.stocks=data.stocks.filter(l=>l.quantity>0);
    const costs=[...usedByLot.values()].map(({lotId,quantity})=>{
      const intake=data.intakes?.find(row=>row.lotId===lotId);
      const line=intake && data.receipts.find(receipt=>receipt.id===intake.receiptId)?.lines[intake.index];
      const purchased=line?.quantity>0?BigInt(Math.round(line.quantity*1000)):0n;
      const used=BigInt(Math.round(quantity*1000));
      const costCents=purchased>0n
        ? Number((BigInt(cents(line.total))*used*2n+purchased)/(purchased*2n))
        : null;
      return {lotId,quantity,costCents};
    });
    data.cooks.push({id:key,name:meal.name,portions:args.portions,lots:args.lots,costs});
    if(args.leftovers) editRegistry(data,"prep","upsert",undefined,{name:meal.name,prepOn:day,useOn:isoAdd(day,1),portions:args.leftovers,minutes:0,location:"fridge",status:"ready"});
    title="Ugotowane · "+meal.name;
  }
  await commitChanges(db,user,args.week,title,{old:plan,state:cleanWeek(state)},{old:reg,data},null,guards);
  return {week_revision:plan.revision+1,revision:reg.revision+1};
}
