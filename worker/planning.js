const planningInput = schema({
  ...motion,
  changes: tools.find(tool => tool.name === "update_meals").inputSchema.properties.changes,
  substitutions: array(schema({date:dateValue,slot:integer(0,4),ingredient_index:integer(0,19),
    product_id:optional(idValue),quantity:optional(measure)},["date","slot","ingredient_index"]),20,1)
}, Object.keys(motion));
const wasteInput = schema({lot_id:idValue,quantity:measure,date:dateValue,cost:optional(moneyValue),
  reason:choice(Object.keys(wasteReasons)),preventable:optional(bool),notes:string(600),expected_revision:revisionField},
  ["lot_id","quantity","date","reason","expected_revision"]);
const wasteRecord = schema({lotId:idValue,productId:idValue,name:string(80,1),unit:unitValue,quantity:measure,date:dateValue,
  cost:optional(moneyValue),reason:choice(Object.keys(wasteReasons)),preventable:optional(bool),notes:string(600)});

const recipeRevision = integer(1,Number.MAX_SAFE_INTEGER);
const searchInput=schema({query:string(80,2),limit:integer(1,25),offset:integer(0,100000)},["query"]);
const mealConsumptionRecord=schema({date:dateValue,slot:integer(0,4),meal:string(18000,1),
  portions:integer(1,20),recorded_at:string(30,20)});
const mealLockRecord=schema({date:dateValue,slot:integer(0,4)});
const openingInput={lot_id:idValue,opened_on:dateValue,after_opening_until:optional(dateValue),expected_revision:revisionField};
const cookingCostShape=schema({lotId:idValue,quantity:measure,costCents:optional(integer(0,Number.MAX_SAFE_INTEGER))});
const monthlyInput=schema({month:{type:"string",pattern:"^20[0-9]{2}-(0[1-9]|1[0-2])$"}},[]);
const planningTools = [
  ["estimate_recipe_nutrition","Oszacuj wartości odżywcze przepisu dla podanej liczby porcji",
    schema({recipe_id:idValue,source:choice(["built","custom"]),portions:integer(1,100)})],
  ["simulate_copy_week","Skopiuj posiłki na wolne miejsca innego tygodnia",
    schema({...motion,source_week:weekField,source_revision:revisionField})],
  ["get_monthly_calendar","Pokaż posiłki z dni wybranego miesiąca",monthlyInput],
  ["get_monthly_budget","Podsumuj wydatki zakupowe, zużycie składników i straty w miesiącu",
    monthlyInput],
  ["get_cooking_costs","Pokaż koszty zapisanego rozchodu składników w tygodniu",schema({week:weekField},[])],
  ["preview_open_package","Sprawdź wpływ otwarcia partii na termin i rezerwacje",schema(openingInput)],
  ["open_package","Zapisz otwarcie partii po sprawdzeniu podglądu",schema({...openingInput,calendar_revision:revisionField,date:dateValue})],
  ["compare_shop_prices","Porównaj zapisane ceny jednostkowe produktu między sklepami",schema({product_id:idValue})],
  ["preview_stock_transfer","Sprawdź wpływ przeniesienia całej partii na terminy i rezerwacje",
    schema({lot_id:idValue,location:choice(Object.keys(locations)),expected_revision:revisionField})],
  ["transfer_stock","Przenieś całą partię według sprawdzonego podglądu",
    schema({lot_id:idValue,location:choice(Object.keys(locations)),expected_revision:revisionField,calendar_revision:revisionField,date:dateValue})],
  ["simulate_move_meal","Przenieś posiłek na wolne miejsce w tym samym tygodniu",schema({...motion,source:dateValue,destination:dateValue,source_slot:integer(0,4),destination_slot:integer(0,4)})],
  ["simulate_copy_day","Skopiuj posiłki do pustych miejsc innego dnia tego samego tygodnia",schema({...motion,source:dateValue,destination:dateValue})],
  ["set_meal_lock","Zablokuj lub odblokuj zapisany posiłek",schema({...motion,date:dateValue,slot:integer(0,4),locked:bool})],
  ["get_meal_locks","Pokaż blokady posiłków w tygodniu",schema({week:weekField},[])],
  ["get_consumed_nutrition","Pokaż szacunkowe wartości odżywcze zapisanych porcji i pokrycie danych",schema({week:weekField},[])],
  ["record_meal_consumption","Zapisz lub usuń oznaczenie spożycia posiłku",schema({...motion,date:dateValue,slot:integer(0,4),portions:optional(integer(1,20))})],
  ["get_meal_consumption","Pokaż oznaczenia spożycia posiłków w tygodniu",schema({week:weekField},[])],
  ["search_products","Szukaj produktów według nazwy, aliasu lub kodu",searchInput],
  ["search_recipes","Szukaj przepisów według nazwy lub składnika",searchInput],
  ["get_recipe_versions","Pokaż wcześniejsze wersje przepisu",schema({recipe_id:idValue,limit:integer(1,25),before_revision:recipeRevision},["recipe_id"])],
  ["restore_recipe_version","Przywróć wersję istniejącego przepisu",schema({recipe_id:idValue,version_revision:recipeRevision,expected_revision:revisionField})],
  ["log_food_waste","Zapisz stratę i pomniejsz wskazaną partię",wasteInput],
  ["get_waste_report","Raport strat żywności za tydzień",schema({week:weekField},[])],
  ["lookup_barcode","Wyszukaj EAN lub GTIN w prywatnym katalogu NutriChef",schema({barcode:string(14,8)})],
  ["get_capabilities", "Wersje i dostępność funkcji planera", schema({})],
  ["health_check", "Stan połączenia z bazą", schema({})],
  ["get_schema_info", "Wersja schematu i schematy rejestrów", schema({})],
  ["validate_plan", "Oceń proponowane zmiany tygodnia i oblicz bilans", planningInput],
  ["simulate_plan", "Przelicz proponowane zmiany bez zapisu jadłospisu", planningInput],
  ["generate_menu", "Zaproponuj jadłospis na 2–7 dni. Przy przekroczeniu granicy tygodnia podaj next_week_revision.", schema({...motion,start:dateValue,days:integer(2,7),next_week_revision:revisionField,priority:choice(Object.keys(menuPriorities)),weights:menuWeightsShape},[...Object.keys(motion),"start","days"])],
  ["commit_plan", "Zapisz zaakceptowaną symulację z kontrolą rewizji", schema({
    simulation_id:idValue, idempotency_key:idValue
  })]
].map(([name,description,inputSchema])=>({
  name, title:description, description,inputSchema,
  annotations:{readOnlyHint:!["commit_plan","simulate_plan","generate_menu","log_food_waste","restore_recipe_version","record_meal_consumption","set_meal_lock","simulate_copy_day","simulate_move_meal","simulate_copy_week","transfer_stock","open_package"].includes(name),openWorldHint:false}
}));

async function planningCall(db,user,name,args) {
  const requestId=crypto.randomUUID();
  try {
    const tool=planningTools.find(tool=>tool.name===name);
    validateShape(args,tool.inputSchema,name);
    const data=await planningData(db,user,name,args);
    return {success:true,api_version:"3.0",request_id:requestId,data,warnings:data.warnings || []};
  } catch(error) {
    const known=error instanceof RequestError;
    return {success:false,api_version:"3.0",request_id:requestId,error:{
      code:known?(error.code || (error.status===409?"REVISION_CONFLICT":"VALIDATION_ERROR")):"INTERNAL_ERROR",
      message:known?error.message:"Operacja jest niedostępna."
    }};
  }
}

async function planningData(db,user,name,args,context) {
  if(name==="estimate_recipe_nutrition") {
    const {revision,data}=await readRegistry(db,user);
    const recipe=args.source==="built"?recipesById.get(args.recipe_id):data.recipes.find(row=>row.id===args.recipe_id);
    check(recipe,"Przepis nie istnieje.");
    return {revision,portions:args.portions,...estimateRecipeNutrition(recipe,data.products,args.portions)};
  }
  if(name==="get_monthly_calendar") {
    const month=args.month ?? todayInPoland().toISOString().slice(0,7);
    const start=month+"-01";
    const [year,index]=month.split("-").map(Number);
    const length=new Date(Date.UTC(year,index,0)).getUTCDate();
    const [weeks,registry]=await Promise.all([
      db.prepare("SELECT week,state FROM nutrichef_weeks WHERE user_id=? AND week BETWEEN ? AND ?")
        .bind(user,reservationStart(start),month+"-31").all(),
      readRegistry(db,user)
    ]);
    const plans=new Map(weeks.results.map(row=>[row.week,JSON.parse(row.state)]));
    const days=Array.from({length},(_,index)=>{
      const date=isoAdd(start,index);
      const week=reservationStart(date);
      const day=(new Date(date+"T12:00Z").getUTCDay()+6)%7;
      const meals=Object.entries(plans.get(week)?.days[day] || {}).map(([slot,meal])=>({
        slot:Number(slot),name:meal.name,locked:mealLocked(registry.data,date,slot)
      }));
      return {date,week,day,meals};
    });
    return {month,days};
  }
  if(name==="get_monthly_budget") {
    const month=args.month ?? todayInPoland().toISOString().slice(0,7);
    const [registry,weeks]=await db.batch([
      db.prepare("SELECT state FROM nutrichef_registry WHERE user_id=?").bind(user),
      db.prepare("SELECT week,state FROM nutrichef_weeks WHERE user_id=? AND week BETWEEN ? AND ?")
        .bind(user,month+"-01",month+"-31")
    ]);
    const data=registry.results[0] ? {...blankRegistry(),...JSON.parse(registry.results[0].state)} : blankRegistry();
    return monthlyBudget(month,weeks.results.map(row=>({week:row.week,state:JSON.parse(row.state)})),data);
  }
  if(name==="get_cooking_costs") {
    const week=args.week ?? activeWeek();
    weekDate(week);
    const {revision,data}=await readRegistry(db,user);
    const end=isoAdd(week,6);
    const records=(data.cooks||[]).filter(row=>row.id.slice(0,10)>=week && row.id.slice(0,10)<=end)
      .map(row=>({id:row.id,name:row.name,portions:row.portions,...cookingCostSummary(row),lots:row.costs ?? null}));
    return {week,revision,records};
  }
  if(name==="compare_shop_prices") {
    const {revision,data}=await readRegistry(db,user);
    const product=productFor(data,args.product_id);
    const today=todayInPoland().toISOString().slice(0,10);
    return {revision,product:{id:product.id,name:product.name},prices:compareShopPrices(product,data.receipts,today)};
  }
  if(["preview_stock_transfer","transfer_stock","preview_open_package","open_package"].includes(name)) return changeStockLot(db,user,name,args);
  if(name==="set_meal_lock" || name==="get_meal_locks") return mealLocksAction(db,user,name,args);
  if(name==="get_consumed_nutrition") {
    const week=args.week ?? activeWeek();
    weekDate(week);
    const [plan,registry]=await Promise.all([readWeek(db,user,week),readRegistry(db,user)]);
    return {...consumedNutrition(week,plan.state,registry.data),week_revision:plan.revision,revision:registry.revision};
  }
  if(name==="record_meal_consumption" || name==="get_meal_consumption") return mealConsumptionAction(db,user,name,args);
  if(name==="search_products" || name==="search_recipes") {
    const {revision,data}=await readRegistry(db,user);
    const terms=searchTerms(args.query);
    const matches=name==="search_products"
      ? data.products.filter(item=>matchesSearch(terms,item.name,item.barcode,item.aliases.join(" ")))
      : [...data.recipes.map(recipe=>({...recipe,source:"custom"})),...recipes.map(recipe=>({...recipe,source:"built"}))]
        .filter(recipe=>matchesSearch(terms,recipe.name,recipe.ingredients.map(item=>Array.isArray(item)?item[0]:item.name).join(" ")));
    const offset=args.offset ?? 0;
    const limit=args.limit ?? 12;
    return {revision,total:matches.length,items:matches.slice(offset,offset+limit)};
  }
  if(name==="get_recipe_versions" || name==="restore_recipe_version") return recipeVersions(db,user,name,args);
  if(name==="log_food_waste") return logFoodWaste(db,user,args);
  if(name==="get_waste_report") {
    const week=args.week ?? activeWeek();
    weekDate(week);
    const {revision,data}=await readRegistry(db,user);
    const report=summarizeWaste(data.waste || [],week);
    return {week,revision,...report,total:report.items.length,items:report.items.slice(0,100)};
  }
  if(name==="lookup_barcode") {
    const code=normalizeBarcode(args.barcode);
    check(code,"Nieprawidłowy kod EAN/GTIN.");
    const {revision,data}=await readRegistry(db,user);
    const product=data.products.find(item=>normalizeBarcode(item.barcode)===code) || null;
    return {barcode:args.barcode,source:"catalog",revision,product};
  }
  if(name==="get_capabilities") return {app_version:"2.37.0",weekly_menu:true,rolling_menu:true,barcode_catalog:true,api_version:"3.0",schema_version:5,validation:true,simulation:true,atomic_commit:true,pwa:true,offline_shopping:true,external_catalog:false};
  if(name==="health_check") {
    await db.prepare("SELECT count(*) AS available FROM sqlite_master WHERE name='nutrichef_plan_runs'").bind().first()
      .then(row=>check(row.available===1,"Tabela symulacji jest niedostępna."));
    return {database:"ok"};
  }
  if(name==="get_schema_info") return {schema_version:5,collections:formSchemas};
  if(name==="commit_plan") return commitSimulation(db,user,args);
  const week=args.week;
  weekDate(week);
  if (!context && name === "generate_menu" && isoAdd(args.start,args.days-1) > isoAdd(week,6))
    return rollingMenu(db,user,args);
  const [old,registry]=await Promise.all([readWeek(db,user,week),readRegistry(db,user)]);
  requireRevision(old,args.week_revision);
  requireRevision(registry,args.expected_revision);
  const proposed=structuredClone(old.state);

  const today=todayInPoland().toISOString().slice(0,10);
  const calendar=context?.calendar ?? await readReservationCalendar(db,user,today);
  let source;
  const copied=[];
  if(name==="simulate_copy_week") {
    weekDate(args.source_week);
    check(args.source_week!==week,"Wybierz inny tydzień docelowy.");
    const original=await readWeek(db,user,args.source_week);
    requireRevision(original,args.source_revision);
    source={week:args.source_week,revision:original.revision};
    for(const [day,entries] of Object.entries(original.state.days)) {
      const date=isoAdd(week,Number(day));
      if(date<today) continue;
      const target=proposed.days[day] ??= {};
      for(const [slot,meal] of Object.entries(entries)) {
        const id=date+"-"+slot;
        if(target[slot] || mealLocked(registry.data,date,slot) ||
          registry.data.cooks?.some(row=>row.id===id) || registry.data.mealConsumption?.some(row=>row.id===id)) continue;
        target[slot]=structuredClone(meal);
        copied.push({date,slot:Number(slot),name:meal.name});
      }
    }
    check(copied.length,"Brak wolnych miejsc do skopiowania.");
  }
  const recommendations=[];
  const priority=args.priority ?? "cost";
  const weights=args.weights ?? (priority==="weighted"?registry.data.profile.menuWeights:null);
  if(name==="generate_menu") {
    check(priority!=="weighted" || (weights && Object.values(weights).some(weight=>weight>0)),"Podaj wagi i ustaw przynajmniej jedną powyżej zera.");
    check(!weights || priority==="weighted","Wagi wymagają trybu Własne wagi.");
  }
  const unfilled=name==="generate_menu"
    ? fillMenu(week,proposed,registry.data,today,calendar,args.start,args.days,priority,recommendations,weights)
    : name==="simulate_copy_day"
      ? (copyPlanDay(proposed,week,args.source,args.destination),[])
      : name==="simulate_move_meal"
        ? (movePlanMeal(proposed,registry.data,args),[])
        : source || !args.changes?[]:(applyMeals(proposed,week,args.changes),[]);
  if (name==="simulate_plan" || name==="validate_plan")
    check(args.changes || args.substitutions,"Podaj zmiany posiłków lub zamienniki.");
  const substitutionOptions = args.substitutions
    ? substituteMealIngredients(week,proposed,registry.data,args.substitutions) : undefined;
  const state=cleanWeek(proposed);
  const analysis=analyzeAcrossWeeks(week,state,registry.data,recipes,today,calendar);
  const previous=analyzeAcrossWeeks(week,old.state,registry.data,recipes,today,calendar);
  const changes=comparePlanAnalysis(previous,analysis,registry.data);
  const generated = name === "generate_menu";
  const dates = generated ? Array.from({length:args.days}, (_, index)=>isoAdd(args.start,index))
    : [...new Set([...Object.keys(old.state.days), ...Object.keys(state.days)]
      .filter(day=>JSON.stringify(old.state.days[day])!==JSON.stringify(state.days[day]))
      .map(day=>isoAdd(week,Number(day))))];
  const findings = [];
  const add = (level, code, text, date, slot) => findings.push({level, code, text,
    ...(date ? {date} : {}), ...(slot == null ? {} : {slot})});
  for (const text of lockedMealChanges(week,old.state,state,registry.data)) add("BLOCKER","meal_locked",text);
  try { await verifyMealProducts(db,user,week,state); }
  catch(error) {
    if(!(error instanceof RequestError)) throw error;
    add("BLOCKER","ingredient_policy",error.message);
  }
  const priced = !analysis.budget.unknownCosts && !analysis.budget.missingManualPrices;
  const withinBudget = cents(analysis.budget.actual) + cents(analysis.budget.estimatedPurchases) <= cents(state.budget);
  const budgetVerified = priced && withinBudget;
  if (!withinBudget)
    add("ERROR","budget_exceeded","Znane wydatki przekraczają limit budżetu.");
  if (!priced) add("WARNING","unknown_prices","Część zakupów nie ma znanej ceny.");
  const warnings = [...analysis.warnings];
  if (!priced) warnings.push({code:"unknown_prices",text:"Część zakupów nie ma znanej ceny."});
  if (unfilled.length) warnings.push({code:"unfilled",text:"Brak pasujących przepisów dla "+unfilled.length+" pozycji."});
  const relevant = [];
  let missing = 0;
  const repeats = new Map();
  for (const [day, entries] of Object.entries(state.days)) {
    for (const entry of Object.values(entries)) {
      const key = nameKey(entry.name);
      repeats.set(key, (repeats.get(key) ?? 0) + 1);
    }
  }
  for (const date of dates) {
    const day = (utcDay(date)-weekDate(week))/86400000;
    const entries = state.days[day] ?? {};
    if (generated || name === "validate_plan") {
      for (let slot=0;slot<registry.data.profile.mealsPerDay;slot++) if (!entries[slot]) missing++;
    }
    for (const notice of analysis.warnings.filter(row=>row.day===date && ["morning","portable","unknown_time","past_preparation","unit"].includes(row.code))) {
      add("ERROR",notice.code,notice.text,date);
    }
    for (const [key, entry] of Object.entries(entries)) {
      const slot = Number(key);
      const base = recipesById.get(entry.recipe);
      const policy = mealPolicy(entry, base);
      const nutrients = entry.meta?.nutrition ?? (base && completeRecipeNutrition(base,registry.data.products,1));
      relevant.push(nutrients && Object.keys(nutritionShape.properties).every(key=>Number.isFinite(nutrients[key])));
      if (policy.mealSlots && !policy.mealSlots.includes(slot))
        add("ERROR","meal_category","Przepis nie pasuje do kategorii posiłku.",date,slot);
      const repeatLimit = registry.data.profile.maxRecipeRepeats ?? 3;
      if ((generated || registry.data.profile.maxRecipeRepeats != null) && repeats.get(nameKey(entry.name)) > repeatLimit)
        add("ERROR","repeated_recipe","Przekroczono limit powtórzeń przepisu.",date,slot);
      for (const issue of mealIngredientIssues(registry.data,base?.ingredients ?? entry.ingredients ?? [],policy))
        add(issue.level,issue.code,issue.text,date,slot);
    }
  }
  const complete = missing === 0;
  const nutritionComplete = relevant.length > 0 && complete && relevant.every(Boolean);
  if (!complete) add("ERROR","unfilled","Brak posiłków w planowanym zakresie: "+missing+".");
  if (!nutritionComplete) add("INFO","incomplete_nutrition","Brak pełnych wartości odżywczych dla planowanego zakresu.");
  const conflicts = findings.filter(row=>["BLOCKER","ERROR"].includes(row.level) && row.code!=="unfilled").map(row=>row.text);
  const valid = conflicts.length === 0;
  const ready = valid && complete && (!(generated || substitutionOptions) || (nutritionComplete && budgetVerified)) &&
    (!substitutionOptions || (dates.length > 0 && substitutionOptions.every(row=>row.applied)));
  const coverage=name==="generate_menu"?menuCoverage(week,args.start,args.days,old.state,registry.data.profile.mealsPerDay,recommendations,unfilled):null;
  const result={...(name==="generate_menu"?{priority,recommendations,coverage,...(weights?{weights,weights_source:args.weights?"request":"profile"}:{})}:{}),...(source?{source_week:source.week,copied}:{}),changes,unfilled,valid,complete,nutrition_complete:nutritionComplete,budget_verified:budgetVerified,ready_to_commit:ready,
    scope:generated || name==="validate_plan" ? "days" : "changes", scope_dates:dates, ...(substitutionOptions ? {substitution_options:substitutionOptions} : {}), findings, conflicts,warnings,week,week_revision:old.revision,registry_revision:registry.revision,plan:state,
    balance:analysis.ingredientBalance,shopping:analysis.shopping,budget:analysis.budget,daily:analysis.daily,inventory:analysis.inventory};
  if (!context && ["simulate_plan","generate_menu","simulate_copy_day","simulate_move_meal","simulate_copy_week"].includes(name) && result.ready_to_commit)
    await savePlanSimulation(db,user,result,today,calendar,source);
  return result;
}

async function savePlanSimulation(db,user,result,today,calendar,source,next) {
  result.simulation_id=crypto.randomUUID();
  await db.batch([
    db.prepare("DELETE FROM nutrichef_plan_runs WHERE user_id=? AND expires_at <= unixepoch()").bind(user),
    db.prepare("INSERT INTO nutrichef_plan_runs (user_id,id,week,week_revision,registry_revision,state,expires_at) VALUES (?,?,?,?,?,?,unixepoch()+3600)")
      .bind(user,result.simulation_id,result.week,result.week_revision,result.registry_revision,JSON.stringify({
        plan:result.plan,today,source,next,readyToCommit:true,calendarRevision:calendar.reduce((sum,row)=>sum+row.revision,0)
      }))
  ]);
}

async function rollingMenu(db,user,args) {
  const {week,start,days,next_week_revision} = args;
  const firstDays=(utcDay(isoAdd(week,7))-utcDay(start))/86400000;
  check(firstDays>0 && firstDays<days && firstDays<=7,"Początek musi znajdować się w pierwszym tygodniu.");
  check(next_week_revision!==undefined,"Dla planu przez granicę tygodnia podaj next_week_revision.");
  const today=todayInPoland().toISOString().slice(0,10);
  const calendar=await readReservationCalendar(db,user,today);
  const first=await planningData(db,user,"generate_menu",{...args,days:firstDays},{calendar});
  const nextWeek=isoAdd(week,7);
  const provisional=[...calendar.filter(row=>row.week!==week),{week,revision:first.week_revision,state:first.plan}];
  const next=await planningData(db,user,"generate_menu",{
    ...args,week:nextWeek,start:nextWeek,days:days-firstDays,week_revision:next_week_revision
  },{calendar:provisional});
  const result={...first,
    weeks:[first,next],
    scope_dates:[...first.scope_dates,...next.scope_dates],
    unfilled:[...first.unfilled,...next.unfilled],
    recommendations:[...first.recommendations,...next.recommendations],
    coverage:Object.fromEntries(Object.keys(first.coverage).map(key=>[key,first.coverage[key]+next.coverage[key]])),
    findings:[...first.findings,...next.findings],
    conflicts:[...first.conflicts,...next.conflicts],
    warnings:[...first.warnings,...next.warnings],
    ...Object.fromEntries(["valid","complete","nutrition_complete","budget_verified","ready_to_commit"]
      .map(key=>[key,first[key] && next[key]]))
  };
  if (result.ready_to_commit) await savePlanSimulation(db,user,result,today,calendar,undefined,
    {week:next.week,revision:next.week_revision,plan:next.plan});
  return result;
}

async function commitSimulation(db,user,args) {
  const find=()=>db.prepare("SELECT * FROM nutrichef_plan_runs WHERE user_id=? AND id=? AND expires_at>unixepoch()").bind(user,args.simulation_id).first();
  const run=await find();
  if(!run) throw Object.assign(new RequestError("Wykonaj nową symulację."),{code:"NOT_FOUND"});
  const replay=row=>{
    if(row.commit_key!==args.idempotency_key) throw new RequestError("Symulacja została już zapisana.",409);
    return committedPlan(row);
  };
  if(run.commit_key) return replay(run);
  const [old,registry]=await Promise.all([readWeek(db,user,run.week),readRegistry(db,user)]);
  try {
    requireRevision(old,run.week_revision);
    requireRevision(registry,run.registry_revision);
    const proposal=JSON.parse(run.state);
    if (proposal.readyToCommit!==true) throw new RequestError("Wykonaj ponowną symulację według aktualnych reguł.",409);
    const today=todayInPoland().toISOString().slice(0,10);
    if(proposal.today!==today) throw new RequestError("Wykonaj ponowną symulację dla bieżącej daty.",409);
    let nextCommands = [];
    if (proposal.next) {
      const next = await readWeek(db,user,proposal.next.week);
      requireRevision(next,proposal.next.revision);
      nextCommands = await changeStatements(db,user,proposal.next.week,"Zapis symulacji planu",
        {old:next,state:proposal.next.plan},null,null);
    }
    await commitChanges(db,user,run.week,"Zapis symulacji planu",{old,state:proposal.plan},null,null,[
      guardReservationCalendar(db,user,today,[{revision:proposal.calendarRevision}]),
      ...(proposal.source?[db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_weeks WHERE user_id=? AND week=?),0)=? THEN 1 ELSE json('stale revision') END")
        .bind(user,proposal.source.week,proposal.source.revision)]:[]),
      db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_registry WHERE user_id=?),0)=? THEN 1 ELSE json('stale revision') END").bind(user,run.registry_revision),
      db.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM nutrichef_plan_runs WHERE user_id=? AND id=? AND commit_key IS NULL AND expires_at>unixepoch()) THEN 1 ELSE json('stale revision') END").bind(user,run.id),
      db.prepare("UPDATE nutrichef_plan_runs SET commit_key=? WHERE user_id=? AND id=?").bind(args.idempotency_key,user,run.id),
      ...nextCommands
    ]);
  } catch(error) {
    if(error.status===409) {
      const row=await find();
      if(row?.commit_key) return replay(row);
    }
    throw error;
  }
  return committedPlan(run);
}

function committedPlan(run) {
  const next=JSON.parse(run.state).next;
  return {week:run.week,revision:run.week_revision+1,simulation_id:run.id,
    ...(next ? {weeks:[{week:run.week,revision:run.week_revision+1},{week:next.week,revision:next.revision+1}]} : {})};
}

function fillMenu(week,plan,registry,today,calendar,start,days,priority,recommendations,weights) {
  const offset=Math.round((utcDay(start)-weekDate(week))/86400000);
  check(start>=today && offset>=0 && offset+days<=7,"Wybierz przyszłe dni w obrębie tygodnia, włącznie z dzisiejszym.");
  const candidates = [...recipes, ...registry.recipes].filter(recipe => {
    const policy = recipeMealPolicy(recipe);
    return policy.mealSlots && !mealIngredientIssues(registry,recipe.ingredients,policy).some(issue=>issue.level==="BLOCKER");
  }).map(recipe => {
    const meta = {portions:1, minutes:recipe.minutes, portable:recipe.portable ?? null,
      nutrition:completeRecipeNutrition(recipe,registry.products,1), ...recipeMealPolicy(recipe)};
    const entry = recipesById.get(recipe.id) === recipe ? {recipe:recipe.id,name:recipe.name,meta}
      : {name:recipe.name,meta,ingredients:recipe.ingredients.map(i=>[i.name,amount(i.quantity/recipe.servings),i.unit])};
    return {...recipe,entry};
  });
  const profile=registry.profile;
  const stockProducts=new Map(registry.stocks.map(lot=>[lot.id,lot.productId]));
  const earlierWeeks=calendar.filter(row=>row.week<week);
  const repeated=new Map();
  const priorWeek=earlierWeeks.find(row=>row.week===isoAdd(week,-7));
  const lastDayNames=new Set(Object.values(priorWeek?.state.days[6] ?? {}).map(entry=>nameKey(entry.name)));
  const freshProducts=new Set(registry.products.filter(product=>product.kind==="fresh").map(product=>product.id));
  const countRecipe=name=>repeated.set(nameKey(name),(repeated.get(nameKey(name))||0)+1);
  for(const entries of Object.values(plan.days)) for(const meal of Object.values(entries)) countRecipe(meal.name);
  const unfilled=[];
  for(let day=offset;day<offset+days;day++) {
    const slots=plan.days[day] ??= {};
    const order=Array.from({length:profile.mealsPerDay},(_,slot)=>slot);
    if(day<5 && profile.portableWeekdays && order.length>1) [order[0],order[1]]=[1,0];
    for(const slot of order) {
      if(slots[slot]) continue;
      if (mealLocked(registry,isoAdd(week,day),slot)) {
        unfilled.push({date:isoAdd(week,day),slot,reason:"locked"});
        continue;
      }
      const budgetOptions=[];
      let eligible=0;
      for(const recipe of candidates) {
        if (!recipe.entry.meta.mealSlots.includes(slot) ||
            (repeated.get(nameKey(recipe.name)) ?? 0) >= (profile.maxRecipeRepeats ?? 3) ||
            Object.entries(slots).some(([key,entry])=>Number(key)!==slot && nameKey(entry.name)===nameKey(recipe.name))) continue;
        if(slot===1 && day<5 && profile.portableWeekdays && recipe.portable!==true) continue;
        if (slot < 2) {
          const schedule=morningSchedule({...slots,[slot]:recipe.entry},recipesById);
          if (schedule.unknown || schedule.morning > profile.morningMinutes ||
              (isoAdd(week,day)===today && schedule.evening)) continue;
        }
        eligible++;
        slots[slot]=recipe.entry;
        const result=analyzeAcrossWeeks(week,plan,registry,recipes,today,earlierWeeks);
        const {actual, estimatedPurchases, unknownCosts}=result.budget;
        if(actual+estimatedPurchases>plan.budget) continue;
        const gaps=result.ingredientBalance.filter(row=>row.toBuyForMeals>0).length;
        const date=isoAdd(week,day);
        const stockProductsUsed=new Set(result.reservations.filter(lot=>
          lot.allocations.some(row=>row.day===date && row.slot===slot)).map(lot=>stockProducts.get(lot.id))).size;
        const preferences=priority==="time"?[recipe.minutes]:priority==="stock"?[-stockProductsUsed]:[];
        const repeats=repeated.get(nameKey(recipe.name)) || 0;
        const freshRemainder=weights?.leftovers ? result.shopping.flatMap(cycle=>cycle.lines)
          .filter(line=>freshProducts.has(line.productId) && line.purchaseQuantity>0)
          .reduce((sum,line)=>sum+line.remainingPackagesQuantity/line.purchaseQuantity,0) : 0;
        budgetOptions.push({recipe,stockProductsUsed,unknownCosts,estimatedPurchases,repeats,freshRemainder,
          score:[...preferences,repeats,Number(day===0 && lastDayNames.has(nameKey(recipe.name))),unknownCosts,estimatedPurchases,gaps,recipe.minutes]});
      }
      delete slots[slot];
      if(weights && budgetOptions.length) {
        const scores=menuWeightScores(budgetOptions,weights);
        budgetOptions.forEach((row,index)=>row.score.unshift(scores[index]));
      }
      budgetOptions.sort((a,b)=>{
        for(let i=0;i<a.score.length;i++) if(a.score[i]!==b.score[i]) return a.score[i]-b.score[i];
        return a.recipe.name.localeCompare(b.recipe.name,"pl");
      });
      const chosen=budgetOptions[0];
      if(chosen) {
        slots[slot]=chosen.recipe.entry;
        countRecipe(chosen.recipe.name);
        recommendations.push({date:isoAdd(week,day),slot,minutes:chosen.recipe.minutes,stock_products:chosen.stockProductsUsed});
      }
      else unfilled.push({date:isoAdd(week,day),slot,
        reason:eligible ? "budget" : candidates.length && slot<2 ? "breakfast_rules" : "no_recipe"});
    }
  }
  return unfilled;
}


async function logFoodWaste(db,user,args) {
  const snapshot=await readRegistry(db,user);
  requireRevision(snapshot,args.expected_revision);
  const data=structuredClone(snapshot.data);
  const index=data.stocks.findIndex(item=>item.id===args.lot_id);
  const lot=data.stocks[index];
  const today=todayInPoland().toISOString().slice(0,10);
  check(lot && args.date>=lot.availableOn && args.date<=today,"Sprawdź partię i datę straty.");
  const quantity=amount(args.quantity);
  check(quantity<=lot.quantity,"Strata przekracza ilość w partii.");
  const product=productFor(data,lot.productId);
  const entry={id:crypto.randomUUID(),lotId:lot.id,productId:product.id,name:product.name,unit:product.unit,
    quantity,date:args.date,cost:args.cost ?? null,reason:args.reason,preventable:args.preventable ?? null,notes:args.notes || ""};
  data.waste ??= [];
  check(data.waste.length<5000,"Osiągnięto limit wpisów strat.");
  data.waste.push(entry);
  lot.quantity=amount(lot.quantity-quantity);
  if(!lot.quantity) data.stocks.splice(index,1);
  await commitChanges(db,user,"","Strata · "+product.name,null,{old:snapshot,data});
  return {revision:snapshot.revision+1,record:entry};
}


async function recipeVersions(db,user,name,args) {
  const snapshot=await readRegistry(db,user);
  if(name==="get_recipe_versions") {
    const limit=args.limit ?? 12;
    const {results}=await db.prepare("SELECT revision,state,archived_at FROM nutrichef_recipe_versions WHERE user_id=? AND recipe_id=? AND revision<? ORDER BY revision DESC LIMIT ?")
      .bind(user,args.recipe_id,args.before_revision ?? Number.MAX_SAFE_INTEGER,limit+1).all();
    const versions=results.slice(0,limit).map(({revision,state,archived_at})=>({revision,archived_at,recipe:JSON.parse(state)}));
    return {revision:snapshot.revision,versions,next_before_revision:results.length>limit?versions.at(-1).revision:null};
  }
  requireRevision(snapshot,args.expected_revision);
  const old=await db.prepare("SELECT state FROM nutrichef_recipe_versions WHERE user_id=? AND recipe_id=? AND revision=?")
    .bind(user,args.recipe_id,args.version_revision).first();
  if(!old) throw Object.assign(new RequestError("Wersja przepisu nie istnieje."),{code:"NOT_FOUND"});
  const data=structuredClone(snapshot.data);
  const {id,...record}=JSON.parse(old.state);
  const restored=editRegistry(data,"recipes","upsert",args.recipe_id,record);
  await commitChanges(db,user,"","Przywrócono przepis · "+restored.name,null,{old:snapshot,data});
  return {revision:snapshot.revision+1,record:restored};
}


async function mealConsumptionAction(db,user,name,args) {
  const week=args.week ?? activeWeek();
  const monday=weekDate(week);
  const [snapshot,plan]=await Promise.all([readRegistry(db,user),readWeek(db,user,week)]);
  if(name==="get_meal_consumption") {
    const records=Object.entries(plan.state.days).flatMap(([day,slots])=>Object.entries(slots).flatMap(([slot,entry])=>{
      const row=mealConsumption(snapshot.data,isoAdd(week,Number(day)),slot,entry);
      return row?[{date:row.date,slot:row.slot,portions:row.portions,recorded_at:row.recorded_at}]:[];
    }));
    return {week,week_revision:plan.revision,revision:snapshot.revision,records};
  }
  requireRevision(snapshot,args.expected_revision);
  requireRevision(plan,args.week_revision);
  const day=Math.round((utcDay(args.date)-monday)/86400000);
  const entry=plan.state.days[day]?.[args.slot];
  check(entry && args.date<=todayInPoland().toISOString().slice(0,10),"Wybierz zapisany posiłek z dzisiejszą lub wcześniejszą datą.");
  const data=structuredClone(snapshot.data);
  const id=args.date+"-"+args.slot;
  data.mealConsumption=(data.mealConsumption||[]).filter(row=>row.id!==id);
  if(args.portions!==null) {
    check(data.mealConsumption.length<5000,"Osiągnięto limit wpisów spożycia.");
    data.mealConsumption.push({id,date:args.date,slot:args.slot,meal:JSON.stringify(entry),portions:args.portions,recorded_at:new Date().toISOString()});
  }
  const guard=db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_weeks WHERE user_id=? AND week=?),0)=? THEN 1 ELSE json('stale revision') END").bind(user,week,plan.revision);
  await commitChanges(db,user,"","Spożycie · "+entry.name,null,{old:snapshot,data},null,[guard]);
  return {week,week_revision:plan.revision,revision:snapshot.revision+1,consumed:args.portions!==null};
}


function lockedMealChanges(week,previous,proposed,data) {
  return (data.mealLocks || []).flatMap(({date,slot})=>{
    if(date<week || date>isoAdd(week,6)) return [];
    const day=Math.round((utcDay(date)-utcDay(week))/86400000);
    const before=previous.days[day]?.[slot];
    if(!before || same(before,proposed.days[day]?.[slot])) return [];
    return ["Zablokowany posiłek · "+date+" · "+before.name];
  });
}

async function mealLocksAction(db,user,name,args) {
  const week=args.week ?? activeWeek();
  const monday=weekDate(week);
  const [snapshot,plan]=await Promise.all([readRegistry(db,user),readWeek(db,user,week)]);
  if(name==="get_meal_locks") return {week,week_revision:plan.revision,revision:snapshot.revision,
    locks:(snapshot.data.mealLocks||[]).filter(lock=>lock.date>=week && lock.date<=isoAdd(week,6))};
  requireRevision(snapshot,args.expected_revision);
  requireRevision(plan,args.week_revision);
  const day=Math.round((utcDay(args.date)-monday)/86400000);
  check(plan.state.days[day]?.[args.slot],"Wskaż zapisany posiłek w tym tygodniu.");
  if(mealLocked(snapshot.data,args.date,args.slot)===args.locked)
    return {revision:snapshot.revision,week_revision:plan.revision,locked:args.locked};
  const data=structuredClone(snapshot.data);
  const id=args.date+"-"+args.slot;
  data.mealLocks=(data.mealLocks||[]).filter(lock=>lock.id!==id);
  if(args.locked) {
    check(data.mealLocks.length<5000,"Osiągnięto limit blokad.");
    data.mealLocks.push({id,date:args.date,slot:args.slot});
  }
  const guard=db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_weeks WHERE user_id=? AND week=?),0)=? THEN 1 ELSE json('stale revision') END").bind(user,week,plan.revision);
  await commitChanges(db,user,week,args.locked?"Zablokowano posiłek":"Odblokowano posiłek",null,{old:snapshot,data},null,[guard]);
  return {revision:snapshot.revision+1,week_revision:plan.revision,locked:args.locked};
}

function copyPlanDay(plan,week,source,destination) {
  const monday=weekDate(week);
  const included=date=>Math.round((utcDay(date)-monday)/86400000);
  const from=included(source),to=included(destination);
  check(from>=0 && from<7 && to>=0 && to<7 && from!==to,"Wskaż dwa różne dni tego tygodnia.");
  const sourceMeals=plan.days[from] || {};
  const targetMeals=plan.days[to] ??= {};
  const copied=Object.entries(sourceMeals).filter(([slot])=>!targetMeals[slot]);
  check(copied.length,"Brak posiłków do skopiowania na wolne miejsca.");
  for(const [slot,entry] of copied) targetMeals[slot]=structuredClone(entry);
}

function movePlanMeal(plan,registry,args) {
  const monday=weekDate(args.week);
  const from=Math.round((utcDay(args.source)-monday)/86400000);
  const to=Math.round((utcDay(args.destination)-monday)/86400000);
  check(from>=0 && from<7 && to>=0 && to<7,"Wskaż dni tego samego tygodnia.");
  const source=plan.days[from];
  const meal=source?.[args.source_slot];
  check(meal,"Posiłek źródłowy nie istnieje.");
  const target=plan.days[to] ??= {};
  check(!target[args.destination_slot],"Miejsce docelowe jest zajęte.");
  for(const [date,slot] of [[args.source,args.source_slot],[args.destination,args.destination_slot]]) {
    const id=date+"-"+slot;
    check(!registry.cooks?.some(row=>row.id===id) && !registry.mealConsumption?.some(row=>row.id===id),
      "Wybrana pora ma zapis gotowania lub spożycia.");
  }
  target[args.destination_slot]=meal;
  delete source[args.source_slot];
}


async function changeStockLot(db,user,name,args) {
  const snapshot=await readRegistry(db,user);
  requireRevision(snapshot,args.expected_revision);
  const old=snapshot.data.stocks.find(lot=>lot.id===args.lot_id);
  check(old,"Partia nie istnieje.");
  const opening=name==="preview_open_package" || name==="open_package";
  const today=todayInPoland().toISOString().slice(0,10);
  if(opening) {
    check(!old.openedOn,"Ta partia ma już datę otwarcia.");
    check(args.opened_on>=old.availableOn && args.opened_on<=today,"Data otwarcia musi mieścić się między przyjęciem a dzisiejszą datą.");
    check(!args.after_opening_until || args.after_opening_until>=args.opened_on,"Termin po otwarciu nie może poprzedzać otwarcia.");
  } else check(old.location!==args.location,"Wybierz inną lokalizację.");
  const product=productFor(snapshot.data,old.productId);
  const before=stockDeadline(old,product,snapshot.data.profile);
  const updated=opening?{...old,openedOn:args.opened_on,afterOpeningUntil:args.after_opening_until}:{...old,location:args.location};
  const movedDeadline=stockDeadline(updated,product,snapshot.data.profile);
  if(before && (!movedDeadline || movedDeadline>before)) updated.planningUntil=before;
  const after=stockDeadline(updated,product,snapshot.data.profile);
  const data={...snapshot.data,stocks:snapshot.data.stocks.map(lot=>lot.id===old.id?updated:lot)};
  const week=reservationStart(today);
  const calendar=await readReservationCalendar(db,user,today);
  const revision=calendar.reduce((sum,row)=>sum+row.revision,0);
  const state=calendar.find(row=>row.week===week)?.state || emptyWeek();
  const earlier=analyzeAcrossWeeks(week,state,snapshot.data,recipes,today,calendar);
  const later=analyzeAcrossWeeks(week,state,data,recipes,today,calendar);
  const {reservations}=comparePlanAnalysis(earlier,later,data);
  const preview={lot_id:old.id,from:old.location,to:updated.location,before:before||null,after:after||null,
    reservations,revision:snapshot.revision,calendar_revision:revision,date:today};
  if(name.startsWith("preview_")) return preview;
  requireRevision({revision},args.calendar_revision);
  if(args.date!==today) throw new RequestError("Podgląd pochodzi z innego dnia. Przelicz zmianę.",409);
  await commitChanges(db,user,"",(opening?"Otwarto partię · ":"Przeniesiono partię · ")+product.name,null,{old:snapshot,data},null,
    [guardReservationCalendar(db,user,today,calendar)]);
  return {...preview,revision:snapshot.revision+1};
}

function menuCoverage(week,start,days,state,mealsPerDay,recommendations,unfilled) {
  const offset=(utcDay(start)-weekDate(week))/86400000;
  let kept=0;
  for(let day=offset;day<offset+days;day++) {
    for(let slot=0;slot<mealsPerDay;slot++) if(state.days[day]?.[slot]) kept++;
  }
  return {target:days*mealsPerDay,kept,added:recommendations.length,missing:unfilled.length};
}

function substituteMealIngredients(week,plan,registry,substitutions) {
  return substitutions.map(({date,slot,ingredient_index,product_id,quantity})=>{
    const day=(utcDay(date)-weekDate(week))/86400000;
    const entry=plan.days[day]?.[slot];
    check(entry,"Wybierz zapisany lub proponowany posiłek.");
    const base=recipesById.get(entry.recipe);
    const ingredients=structuredClone(base?.ingredients ?? entry.ingredients ?? []);
    const original=ingredients[ingredient_index];
    check(original,"Wybierz składnik dania.");
    const [name,oldQuantity,unit]=original;
    const source=matchProduct(registry.products,name,unit);
    check(source?.substitutionGroup,"Składnik nie ma grupy zamienników w katalogu.");
    const policy=mealPolicy(entry,base);
    const matches=registry.products.filter(product=>product.id!==source.id && product.unit===unit &&
      product.substitutionGroup===source.substitutionGroup &&
      !mealIngredientIssues(registry,[[product.name,oldQuantity,unit]],policy).some(issue=>issue.level==="BLOCKER"));
    const options=matches.map(product=>({id:product.id,name:product.name,unit,
      nutrition_known:Boolean(product.nutrition),price_known:comparePackages(oldQuantity,product)[0]?.cost!=null}));
    if (product_id==null) return {date,slot,ingredient_index,options,applied:false};
    const target=matches.find(product=>product.id===product_id);
    check(target && quantity!=null && quantity<=100000,"Wybierz zgodny zamiennik i podaj ilość do 100 000 jednostek.");
    ingredients[ingredient_index]=[target.name,quantity,unit];
    const meta={...(entry.meta ?? {portions:1}), ...policy,
      nutrition:completeRecipeNutrition({ingredients},registry.products,1)};
    for (const key of ["minutes","portable"]) if (meta[key]===undefined) delete meta[key];
    plan.days[day][slot]={name:entry.name,recipe:"",ingredients,meta};
    return {date,slot,ingredient_index,options,applied:true};
  });
}
