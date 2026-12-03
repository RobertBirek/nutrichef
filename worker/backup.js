async function exportBackup(db, user, includeHealth) {
  const [weeks, registry, history, versions] = await db.batch([
    db.prepare("SELECT week,revision,state FROM nutrichef_weeks WHERE user_id=? ORDER BY week").bind(user),
    db.prepare("SELECT revision,state FROM nutrichef_registry WHERE user_id=?").bind(user),
    db.prepare("SELECT id,week,title,changes,at,undone FROM nutrichef_history WHERE user_id=? ORDER BY id").bind(user),
    db.prepare("SELECT recipe_id,revision,state,archived_at FROM nutrichef_recipe_versions WHERE user_id=? ORDER BY recipe_id,revision").bind(user)
  ]);
  const saved = registry.results[0];
  const data = saved ? JSON.parse(saved.state) : blankRegistry();
  if (!includeHealth) delete data.logs;
  return {
    format:"nutrichef-backup", schema_version:5,
    ...(includeHealth ? {hydration:await exportHydration(db,user)} : {}), exported_at:new Date().toISOString(), includes_health:includeHealth,
    weeks:weeks.results.map(row=>({...row,state:JSON.parse(row.state)})),
    registry:{revision:saved?.revision || 0,data},
    recipe_versions:versions.results.map(({state,...row})=>({...row,recipe:JSON.parse(state)})),
    history:history.results.flatMap(row=>{
      const changes=JSON.parse(row.changes);
      if (!includeHealth && changes.some(([path])=>path[0]==="logs")) return [];
      return [{...row,changes}];
    })
  };
}

async function readReservationCalendar(db,user,today) {
  const {results}=await db.prepare("SELECT week,revision,state FROM nutrichef_weeks WHERE user_id=? AND week>=? ORDER BY week")
    .bind(user,reservationStart(today)).all();
  return results.map(row=>({week:row.week,revision:row.revision,state:{...emptyWeek(),days:JSON.parse(row.state).days}}));
}

function reservationStart(today) {
  const weekday=(new Date(today+"T12:00Z").getUTCDay()+6)%7;
  return isoAdd(today,-weekday);
}

function guardReservationCalendar(db,user,today,calendar) {
  return db.prepare("SELECT CASE WHEN COALESCE((SELECT sum(revision) FROM nutrichef_weeks WHERE user_id=? AND week>=?),0)=? THEN 1 ELSE json('stale revision') END")
    .bind(user,reservationStart(today),calendar.reduce((sum,row)=>sum+row.revision,0));
}

function canonicalBackup(value) {
  if(Array.isArray(value)) return value.map(canonicalBackup);
  if(!record(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalBackup(value[key])]));
}

function sameBackup(a,b) { return same(canonicalBackup(a),canonicalBackup(b)); }

async function restoreBackup(db,user,body) {
  check(record(body) && record(body.backup),"Wybierz kopię JSON.");
  const backup=body.backup;
  check(backup.format==="nutrichef-backup" && [4,5].includes(backup.schema_version),"Nieobsługiwana wersja kopii.");
  check(Array.isArray(backup.weeks) && backup.weeks.length<=90 && record(backup.registry?.data),"Nieprawidłowa kopia lub więcej niż 90 tygodni.");
  const [current,weekRows,versionRows]=await Promise.all([
    readRegistry(db,user),
    db.prepare("SELECT week,revision,state FROM nutrichef_weeks WHERE user_id=?").bind(user).all(),
    db.prepare("SELECT recipe_id,revision,state,archived_at FROM nutrichef_recipe_versions WHERE user_id=?").bind(user).all()
  ]);
  if(body.apply===true) {
    requireRevision(current,body.registry_revision);
    requireRevision({revision:weekRows.results.reduce((sum,row)=>sum+row.revision,0)},body.calendar_revision);
  }
  const snapshot=structuredClone(current.data), conflicts=[], newWeeks=[], additions={};
  const source=backup.registry.data;
  if(source.profile && !sameBackup(source.profile,snapshot.profile)) {
    if(sameBackup(snapshot.profile,profileDefaults)) {
      check(source.profile.id==="profile","Niepoprawny profil.");
      const {id,...value}=source.profile;
      snapshot.profile=cleanRegistryRecord(snapshot,"profile",value,id);
    } else conflicts.push("Profil zawiera inne ustawienia.");
  }
  for(const key of ["products","recipes","stocks","receipts","prep","logs","intakes","cooks","waste","mealConsumption","mealLocks"]) {
    if(source[key]===undefined || (key==="logs" && body.include_health!==true)) continue;
    check(Array.isArray(source[key]) && source[key].length<=5000,"Nieprawidłowy rejestr: "+key);
    const entries=snapshot[key] ??= [];
    const index=new Map(entries.map(row=>[row.id,row]));
    for(const row of source[key]) {
      check(record(row),"Nieprawidłowy rekord kopii.");
      validateShape(row.id,idValue,"id");
      const prior=index.get(row.id);
      if(prior) {
        if(!sameBackup(prior,row)) conflicts.push(key+" · "+row.id);
        continue;
      }
      const {id,...value}=row;
      if(key==="mealLocks") {
        validateShape(value,mealLockRecord,key);
        check(id===value.date+"-"+value.slot,"Nieprawidłowy identyfikator blokady.");
      }
      if(key==="mealConsumption") {
        validateShape(value,mealConsumptionRecord,key);
        check(id===value.date+"-"+value.slot,"Nieprawidłowy identyfikator spożycia.");
      }
      if(key==="waste") validateShape(value,wasteRecord,key);
      if(key==="intakes") {
        validateShape(value,schema({receiptId:idValue,index:integer(0,79),lotId:idValue}),key);
        check(snapshot.receipts.some(r=>r.id===value.receiptId && r.lines[value.index]),"Przyjęcie bez pozycji paragonu.");
      } else if(key==="cooks") {
        validateShape(value,schema({name:string(100,1),portions:integer(1,20),lots:array(schema({id:idValue,quantity:measure}),150),costs:array(cookingCostShape,150)},["name","portions","lots"]),key);
        check(/^20\d\d-\d\d-\d\d-[0-4]$/.test(id),"Nieprawidłowy identyfikator rozchodu.");
      }
      if (key==="receipts" && typeof value.number==="string" && nameKey(value.number) &&
          entries.some(r=>r.date===value.date && nameKey(r.shop)===nameKey(value.shop || "") &&
            nameKey(r.number || "")===nameKey(value.number))) {
        conflicts.push("Powtórzony numer paragonu · "+id);
        continue;
      }
      if (key==="intakes" && entries.some(r=>r.receiptId===value.receiptId && r.index===value.index)) {
        conflicts.push("Pozycja paragonu została już przyjęta · "+id);
        continue;
      }
      const parsed=["intakes","cooks","waste","mealConsumption","mealLocks"].includes(key)?row:cleanRegistryRecord(snapshot,key,value,id);
      entries.push(parsed);
      index.set(id,parsed);
      additions[key]=(additions[key]||0)+1;
    }
  }
  validatePrepDependencies(snapshot.recipes);
  const weeks=new Map(weekRows.results.map(row=>[row.week,JSON.parse(row.state)]));
  for(const row of backup.weeks) {
    check(record(row),"Nieprawidłowy tydzień kopii.");
    weekDate(row.week);
    const state=cleanWeek(row.state);
    if(weeks.has(row.week)) {
      if(!sameBackup(cleanWeek(weeks.get(row.week)),state)) conflicts.push("Tydzień "+row.week);
      continue;
    }
    weeks.set(row.week,state);
    newWeeks.push({week:row.week,state});
  }
  const newVersions=[];
  const archived=backup.schema_version===5?backup.recipe_versions:[];
  check(Array.isArray(archived) && archived.length<=500,"Kopia zawiera nieprawidłową historię lub ponad 500 wersji.");
  const versionKey=row=>JSON.stringify([row.recipe_id,row.revision]);
  const versions=new Map(versionRows.results.map(({state,...row})=>[versionKey(row),{...row,recipe:JSON.parse(state)}]));
  for(const entry of archived) {
    check(record(entry) && record(entry.recipe),"Nieprawidłowy wpis historii przepisu.");
    validateShape(entry.recipe_id,idValue,"recipe_id");
    validateShape(entry.revision,integer(1,1000000000),"revision");
    check(typeof entry.archived_at==="string" && /^20\d\d-\d\d-\d\d \d\d:\d\d:\d\d$/.test(entry.archived_at),"Nieprawidłowa data wersji przepisu.");
    const {id,...recipe}=entry.recipe;
    check(id===entry.recipe_id,"Niezgodny identyfikator przepisu.");
    validateShape(recipe,formSchemas.recipes,"recipe");
    const row={recipe_id:id,revision:entry.revision,archived_at:entry.archived_at,recipe:entry.recipe};
    const key=versionKey(row),prior=versions.get(key);
    if(prior) {
      if(!sameBackup(prior,row)) conflicts.push("Wersja przepisu · "+id+" · "+entry.revision);
      continue;
    }
    versions.set(key,row);
    newVersions.push(row);
  }
  const availableRecipes = new Set([...snapshot.recipes.map(recipe=>recipe.id), ...[...versions.values()].map(row=>row.recipe_id)]);
  const today=todayInPoland().toISOString().slice(0,10);
  for (const {week,state} of newWeeks) {
    for (const [index,day] of Object.entries(state.days)) {
      for (const meal of Object.values(day)) {
        check(!meal.customRecipeId || availableRecipes.has(meal.customRecipeId), "Kopia zawiera posiłek bez receptury lub jej historii.");
        if (meal.skipped || isoAdd(week,Number(index))<today) continue;
        const recipe=meal.recipe ? recipesById.get(meal.recipe) :
          snapshot.recipes.find(row=>row.id===meal.customRecipeId);
        for (const issue of mealSafetyIssues(snapshot,meal,recipe))
          conflicts.push(week+" · "+meal.name+" · "+issue.message);
      }
    }
  }
  if(newVersions.length) additions.recipe_versions=newVersions.length;
  const revision=weekRows.results.reduce((sum,row)=>sum+row.revision,0);
  const hydration=body.include_health===true ? await hydrationRestore(db,user,backup.hydration,body.apply===true,body.hydration_revision,conflicts,additions) : null;
  const preview={...(hydration?{hydration_revision:hydration.revision}:{}),conflicts:conflicts.slice(0,100),additions,weeks:newWeeks.map(row=>row.week),profile:!same(snapshot.profile,current.data.profile),
    registry_revision:current.revision,calendar_revision:revision};
  if(body.apply!==true) return preview;
  check(!conflicts.length,"Kopia zawiera konflikty. Odtwarzanie zostało przerwane.");
  const guards=[
    ...(hydration?.operations ?? []),
    db.prepare("SELECT CASE WHEN COALESCE((SELECT sum(revision) FROM nutrichef_weeks WHERE user_id=?),0)=? THEN 1 ELSE json('stale revision') END").bind(user,revision),
    ...newVersions.map(row=>db.prepare("INSERT INTO nutrichef_recipe_versions(user_id,recipe_id,revision,state,archived_at) VALUES(?,?,?,?,?)")
      .bind(user,row.recipe_id,row.revision,JSON.stringify(row.recipe),row.archived_at)),
    ...newWeeks.map(row=>db.prepare("INSERT INTO nutrichef_weeks(user_id,week,revision,state) VALUES(?,?,1,?)").bind(user,row.week,JSON.stringify(row.state)))
  ];
  if(newWeeks.length || Object.keys(additions).length || preview.profile) {
    await commitChanges(db,user,"","Odtworzenie kopii",null,{old:current,data:snapshot},null,guards);
  }
  return {...preview,applied:true};
}

const csvCollections={
  products:["Produkt","EAN","Jednostka","Rodzaj","MIN","MAX","Rozmiar opakowania","Cena opakowania PLN"],
  stocks:["Produkt","Lokalizacja","Ilość","Jednostka","Data przyjęcia","Termin z etykiety","Data otwarcia"],
  shopping:["Tydzień","Nazwa","Ilość","Cykl od","Kupione","Kwota PLN"],
  receipts:["Data","Sklep","Numer","Pozycja","Ilość","Jednostka","Kwota PLN","Cena PLN za kg, l lub szt."],
  meals:["Data","Posiłek","Danie","Planowane porcje"],
  statistics:["Tydzień","Liczba zaplanowanych posiłków","Limit PLN","Zakupy ręczne PLN","Paragony doliczone PLN","Łącznie PLN"]
};

function csvCell(value) {
  if(value==null) return '""';
  let text=typeof value==="number"?String(value).replace(".",","):String(value);
  if(typeof value==="string" && (/^[\s\uFEFF]*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) text="'"+text;
  return '"'+text.replaceAll('"','""')+'"';
}

async function plannerCsv(db,user,kind) {
  const [registryResult,weekResult]=await db.batch([
    db.prepare("SELECT state FROM nutrichef_registry WHERE user_id=?").bind(user),
    db.prepare("SELECT week,state FROM nutrichef_weeks WHERE user_id=? ORDER BY week").bind(user)
  ]);
  const saved=registryResult.results[0];
  const data=saved?{...blankRegistry(),...JSON.parse(saved.state)}:blankRegistry();
  const weeks=weekResult.results.map(row=>({week:row.week,state:JSON.parse(row.state)}));
  const products=new Map(data.products.map(item=>[item.id,item]));
  const mealNames=["Śniadanie","II śniadanie","Obiad","Podwieczorek","Kolacja"];
  const rows={
    products:()=>data.products.map(item=>[item.name,item.barcode,item.unit,item.kind==="fresh"?"Świeży":"Trwały",item.min,item.max,item.packSize,item.packPrice]),
    stocks:()=>data.stocks.map(item=>[products.get(item.productId)?.name,locations[item.location],item.quantity,products.get(item.productId)?.unit,
      item.availableOn,item.expiresOn,item.openedOn]),
    shopping:()=>weeks.flatMap(({week,state})=>state.items.map(item=>[week,item.name,item.amount,item.cycleStart,item.bought?"Tak":"Nie",item.price])),
    receipts:()=>data.receipts.flatMap(receipt=>receipt.lines.map(line=>[receipt.date,receipt.shop,receipt.number,line.name,line.quantity,line.unit,line.total,
      amount(line.total/line.quantity*(line.unit==="szt."?1:1000))])),
    meals:()=>weeks.flatMap(({week,state})=>Object.entries(state.days).flatMap(([day,slots])=>
      Object.entries(slots).map(([slot,meal])=>[isoAdd(week,Number(day)),mealNames[slot],meal.name,meal.meta?.portions || 1]))),
    statistics:()=>{
      const periods=new Map(weeks.map(({week,state})=>[week,state]));
      for(const receipt of data.receipts) {
        const week=reservationStart(receipt.date);
        if(!periods.has(week)) periods.set(week,{...emptyWeek(),budget:null});
      }
      return [...periods].sort(([a],[b])=>a.localeCompare(b)).map(([week,state])=>{
      const actual=analyze(week,{...state,days:{}},data,[],isoAdd(week,7)).budget;
      const count=Object.values(state.days).reduce((sum,day)=>sum+Object.keys(day).length,0);
      return [week,count,state.budget,actual.legacy,actual.receiptExpenses,actual.actual];
      });
    }
  };
  return "\uFEFF"+[csvCollections[kind],...rows[kind]()].map(row=>row.map(csvCell).join(";")).join("\r\n")+"\r\n";
}
