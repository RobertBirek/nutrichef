function readValidationScope(week, scope) {
  if (!scope) return {};
  const start=scope.start ?? week;
  const end=scope.end ?? (scope.start ? start : isoAdd(week,6));
  check(start>=week && end<=isoAdd(week,6) && start<=end,"Zakres walidacji musi mieścić się w tygodniu.");
  check(scope.slot===undefined || start===end,"Pojedynczy slot wymaga jednego dnia.");
  return {...scope,start,end};
}

function hasNewBlockingIssues(changes) {
  return changes.introduced.some(issue=>issue.blocking) ||
    changes.changed.some(change=>change.worsened && change.after.blocking);
}

function changedBreakfastDates(week, before, after) {
  return Array.from({length:7},(_,index)=>index)
    .filter(index=>[0,1].some(slot=>!same(before.days[index]?.[slot],after.days[index]?.[slot])))
    .map(index=>isoAdd(week,index));
}

const planningInput = schema({
  ...motion,
  meal_prep_only:bool, validation_scope:validationScopeShape,
  changes: tools.find(tool => tool.name === "update_meals").inputSchema.properties.changes,
  leftover: schema({id:idValue,date:dateValue,slot:integer(0,4)}),
  custom_recipe: schema({id:idValue,date:dateValue,slot:integer(0,4)})
},Object.keys(motion));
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
  ["preview_recipe_links","Pokaż powiązania receptur do migracji i rekordy nierozpoznane",schema({week:weekField})],
  ["apply_recipe_links","Zapisz powiązania po zatwierdzeniu podglądu przez użytkownika",schema({
    week:weekField,week_revision:revisionField,registry_revision:revisionField
  })],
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
  ["generate_menu", "Zaproponuj jadłospis na 2–7 dni w obrębie tygodnia, zachowując istniejące posiłki", schema({...motion,start:dateValue,days:integer(2,7),priority:choice(Object.keys(menuPriorities)),weights:menuWeightsShape,validation_scope:validationScopeShape},[...Object.keys(motion),"start","days"])],
  ["commit_plan", "Zapisz zaakceptowaną symulację z kontrolą rewizji", schema({
    simulation_id:idValue, idempotency_key:idValue,
    meal_prep:array(schema({key:string(180,1),location:choice(Object.keys(locations))},["key"]),35),
    confirm_storage:bool
  },["simulation_id","idempotency_key"])]
].map(([name,description,inputSchema])=>({
  name, title:description, description,inputSchema,
  annotations:{readOnlyHint:!["apply_recipe_links","commit_plan","simulate_plan","generate_menu","log_food_waste","restore_recipe_version","record_meal_consumption","set_meal_lock","simulate_copy_day","simulate_move_meal","simulate_copy_week","transfer_stock","open_package"].includes(name),openWorldHint:false}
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

async function planningData(db,user,name,args) {
  if (name==="preview_recipe_links" || name==="apply_recipe_links") {
    return migrateMealRecipes(db,user,args.week,{...args,apply:name==="apply_recipe_links"});
  }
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
        slot:Number(slot),name:meal.name,...resolvedMealRecipeFields(meal,registry.data.recipes),...(meal.skipped ? {skipped:true} : {}),locked:mealLocked(registry.data,date,slot)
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
  if(name==="get_capabilities") return {app_version:"2.43.3",medications:true,hydration:true,weekly_menu:true,barcode_catalog:true,api_version:"3.0",schema_version:5,validation:true,simulation:true,atomic_commit:true,pwa:true,offline_shopping:true,external_catalog:false};
  if(name==="health_check") {
    await db.prepare("SELECT count(*) AS available FROM sqlite_master WHERE name='nutrichef_plan_runs'").bind().first()
      .then(row=>check(row.available===1,"Tabela symulacji jest niedostępna."));
    return {database:"ok"};
  }
  if(name==="get_schema_info") {
    const {variant}=await readRecoverySchema(await recoverySchemaQuery(db).all());
    return {schema_version:5,physical_schema_variant:variant ?? "unknown",collections:formSchemas,hydration:{version:1,beverage:hydrationCatalogShape,entry:hydrationEntryShape,settings:hydrationSettingsShape}};
  }
  if(name==="commit_plan") return commitSimulation(db,user,args);
  const week=args.week;
  weekDate(week);
  const [old,registry]=await Promise.all([readWeek(db,user,week),readRegistry(db,user)]);
  requireRevision(old,args.week_revision);
  requireRevision(registry,args.expected_revision);
  const proposed=structuredClone(old.state);

  const today=todayInPoland().toISOString().slice(0,10);
  const calendar=await readReservationCalendar(db,user,today);
  let source;
  const copied=[],copyWarnings=[];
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
        const copy=copyMealToSlot(meal,target,registry.data,date,slot,copyWarnings);
        if (copy) copied.push(copy);
      }
    }
    check(copied.length || copyWarnings.length,"Brak wolnych miejsc do skopiowania.");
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
      ? (copied.push(...copyPlanDay(proposed,registry.data,week,args.source,args.destination,copyWarnings)),[])
      : name==="simulate_move_meal"
        ? (movePlanMeal(proposed,registry.data,args),[])
        : source || !args.changes?[]:(applyMeals(proposed,week,args.changes,registry.data),[]);
  let leftover;
  if (["simulate_plan","validate_plan"].includes(name))
    check([args.changes,args.leftover,args.custom_recipe,args.meal_prep_only].filter(Boolean).length===1 ||
      (name==="validate_plan" && !args.changes && !args.leftover && !args.custom_recipe && !args.meal_prep_only),
      "Wybierz jedną zmianę planu.");
  const linked=args.leftover || args.custom_recipe;
  if (linked) {
    const {id,date,slot}=linked;
    const day=(utcDay(date)-weekDate(week))/86400000;
    check(day>=0 && day<7 && date>=today,"Wybierz bieżący lub przyszły dzień w tym tygodniu.");
    check(!registry.data.cooks?.some(row=>row.id===date+"-"+slot) &&
      !registry.data.mealConsumption?.some(row=>row.id===date+"-"+slot),"Posiłek już ugotowano lub zjedzono.");
    const entries=proposed.days[day] ??= {};
    if (args.leftover) {
      const task=registry.data.prep.find(item=>item.id===id);
      check(availableLeftover(task,date),"Porcja meal prep jest niedostępna w tym dniu.");
      check(slot>=2,"Porcję meal prep zaplanuj od obiadu do kolacji.");
      entries[slot]={name:task.name,recipe:"",manual:true,ingredients:[],meta:{portions:1,preparedPortion:id}};
      leftover={id,date,slot,name:task.name,remaining:prepPortionBalance(task).free-1};
    } else {
      const recipe=registry.data.recipes.find(item=>item.id===id);
      check(recipe && !recipe.addedAlcohol,"Przepis jest niedostępny.");
      entries[slot]=customRecipeMeal(recipe, registry.data.products, 1);
    }
  }
  const state=cleanWeek(proposed);
  const mealPrep=previewMealPrep(week,state,registry.data,recipes,today);
  const tentativePrep=registry.data.prep.filter(task=>!mealPrep.proposals.some(row=>row.id===task.id));
  const analysis=analyzeAcrossWeeks(week,state,registry.data,recipes,today,calendar);
  mealPrep.ingredients_to_check=analysis.ingredientBalance.filter(row=>row.toBuyForMeals>0)
    .map(({name,unit,toBuyForMeals})=>({name,unit,quantity:toBuyForMeals}));
  const previewAnalysis=mealPrep.proposals.length ? analyzeAcrossWeeks(week,state,
    {...registry.data,prep:[...tentativePrep,...mealPrep.proposals.map(row=>row.task)]},recipes,today,calendar) : analysis;
  const candidateRegistry={...registry.data,prep:[...tentativePrep,...mealPrep.proposals.map(row=>row.task)]};
  const prepWeeks=[...new Set(mealPrep.proposals.map(row=>reservationStart(row.task.prepOn)))].sort();
  const tentativeCalendar=[...calendar.filter(row=>row.week!==week),{week,state}];
  const balanceRows=prepWeeks.map(prepWeek=>{
    const prepPlan=tentativeCalendar.find(row=>row.week===prepWeek)?.state ?? emptyWeek();
    return {week:prepWeek,...prepAnalysisDelta(
      analyzeAcrossWeeks(prepWeek,prepPlan,registry.data,recipes,today,tentativeCalendar),
      analyzeAcrossWeeks(prepWeek,prepPlan,candidateRegistry,recipes,today,tentativeCalendar))};
  });
  mealPrep.batch_balance={ingredients:mealPrep.proposals.flatMap(row=>(row.task.batchIngredients ?? []).map(item=>({
    ...item,key:row.key,...(row.task.stockSettlement ? {
      covered:settledPrepCoverage(row.task,item,row.required),additional:0
    } : {})
  }))),
    weeks:balanceRows};
  mealPrep.assignment_changes=reconcilePrepAssignments(week,old.state,state,registry.data).changes;
  mealPrep.morning=previewAnalysis.daily.map(row=>({day:row.day,
    effective_morning_minutes:row.effective_morning_minutes,planned_morning_minutes:row.planned_morning_minutes,
    morning_conditional:row.morning_conditional}));
  const previous=analyzeAcrossWeeks(week,old.state,registry.data,recipes,today,calendar);
  const changes=comparePlanAnalysis(previous,analysis,registry.data);
  const conflicts=lockedMealChanges(week,old.state,state,registry.data);
  try { await verifyMealProducts(db,user,week,state); }
  catch(error) {
    if(!(error instanceof RequestError)) throw error;
    conflicts.push(error.message);
  }
  if(!args.meal_prep_only && analysis.budget.actual+analysis.budget.estimatedPurchases>state.budget) conflicts.push("Znane wydatki przekraczają limit budżetu.");
  if (copyWarnings.length && !copied.length) conflicts.push("Żaden posiłek nie ma danych wystarczających do skopiowania.");
  const warnings=[...analysis.warnings,...copyWarnings];
  if(analysis.budget.unknownCosts || analysis.budget.missingManualPrices) warnings.push({code:"unknown_prices",text:"Część zakupów nie ma znanej ceny."});
  if(unfilled.length) warnings.push({code:"unfilled",text:"Brak pasujących przepisów dla "+unfilled.length+" pozycji."});
  const coverage=name==="generate_menu"?menuCoverage(week,args.start,args.days,old.state,registry.data.profile.mealsPerDay,recommendations,unfilled):null;
  const defaults=args.meal_prep_only ? {mode:"prep_only"} :
    name==="generate_menu" ? {mode:"partial",start:args.start,end:isoAdd(args.start,args.days-1)} :
    linked ? {mode:"partial",start:linked.date,slot:linked.slot} :
    args.changes?.length===1 ? {mode:"partial",start:args.changes[0].date,slot:meals.indexOf(args.changes[0].meal)} :
    args.destination ? {mode:"partial",start:args.destination} : {mode:"draft"};
  const scope=readValidationScope(week,args.validation_scope ? {...defaults,...args.validation_scope,
    slot:args.validation_scope.slot,start:args.validation_scope.start,end:args.validation_scope.end} : null);
  const assessmentScope=args.validation_scope ? scope : defaults;
  const input={week,registry:registry.data,built:recipes,today,scope:assessmentScope,
    morningDates:changedBreakfastDates(week,old.state,state)};
  const earlierValidation=validateMenu({...input,plan:old.state,analysis:previous,
    mealPrep:previewMealPrep(week,old.state,registry.data,recipes,today)});
  const validation=validateMenu({...input,plan:state,analysis,mealPrep,conflicts,allowPrepared:leftover?.id});
  const validation_changes=validationChanges(earlierValidation,validation);
  // Existing out-of-scope issues do not prevent a partial correction.
  const proposesChange=name!=="validate_plan" || Boolean(linked || args.changes || args.meal_prep_only);
  if (proposesChange && assessmentScope.mode!=="complete") validation.ready_to_commit=!conflicts.length &&
    !hasNewBlockingIssues(validation_changes);
  const result={...(name==="generate_menu"?{priority,recommendations,coverage,...(weights?{weights,weights_source:args.weights?"request":"profile"}:{})}:{}),...(source?{source_week:source.week,copied}:{}),changes,unfilled,validation,validation_changes,meal_prep:mealPrep,...(leftover ? {leftover} : {}),valid:!conflicts.length,conflicts,warnings,week,week_revision:old.revision,registry_revision:registry.revision,plan:state,
    balance:analysis.ingredientBalance,shopping:analysis.shopping,budget:analysis.budget,daily:analysis.daily,inventory:analysis.inventory};
  if(["simulate_plan","generate_menu","simulate_copy_day","simulate_move_meal","simulate_copy_week"].includes(name) && result.valid && validation.ready_to_commit) {
    result.simulation_id=crypto.randomUUID();
    await db.batch([
      db.prepare("DELETE FROM nutrichef_plan_runs WHERE user_id=? AND expires_at <= unixepoch()").bind(user),
      db.prepare("INSERT INTO nutrichef_plan_runs (user_id,id,week,week_revision,registry_revision,state,expires_at) VALUES (?,?,?,?,?,?,unixepoch()+3600)")
        .bind(user,result.simulation_id,week,old.revision,registry.revision,JSON.stringify({plan:state,today,source,leftover,mealPrep,scope:assessmentScope,prepOnly:args.meal_prep_only===true,calendarRevision:calendar.reduce((sum,row)=>sum+row.revision,0)}))
    ]);
  }
  return result;
}

function prepAnalysisDelta(base, proposed) {
  const sums=(analysis,key)=>analysis.ingredientBalance.map(row=>({name:row.name,unit:row.unit,quantity:row[key]}));
  const extras=key=>sums(proposed,key).map(row=>({...row,quantity:amount(row.quantity-
    (sums(base,key).find(item=>item.name===row.name && item.unit===row.unit)?.quantity ?? 0))})).filter(row=>row.quantity!==0);
  return {additional_reservations:extras("stockUsed"),additional_purchases:extras("toBuyForMeals"),
    additional_cost:base.budget.unknownCosts || proposed.budget.unknownCosts ? null :
      amount(proposed.budget.estimatedPurchases-base.budget.estimatedPurchases)};
}

async function commitSimulation(db,user,args) {
  const find=()=>db.prepare("SELECT * FROM nutrichef_plan_runs WHERE user_id=? AND id=? AND expires_at>unixepoch()").bind(user,args.simulation_id).first();
  const run=await find();
  if(!run) throw Object.assign(new RequestError("Wykonaj nową symulację."),{code:"NOT_FOUND"});
  const replay=row=>{
    if(row.commit_key!==args.idempotency_key) throw new RequestError("Symulacja została już zapisana.",409);
    return {week:row.week,revision:row.week_revision+Number(!JSON.parse(row.state).prepOnly),simulation_id:row.id};
  };
  if(run.commit_key) return replay(run);
  const [old,registry]=await Promise.all([readWeek(db,user,run.week),readRegistry(db,user)]);
  try {
    requireRevision(old,run.week_revision);
    requireRevision(registry,run.registry_revision);
    const proposal=JSON.parse(run.state);
    const today=todayInPoland().toISOString().slice(0,10);
    if(proposal.today!==today) throw new RequestError("Wykonaj ponowną symulację dla bieżącej daty.",409);
    let reg = null;
    const selections=args.meal_prep ?? [];
    const data=structuredClone(registry.data);
    if (selections.length) {
      check(args.confirm_storage===true,"Potwierdź dostępność składników i bezpieczne przechowywanie.");
      check(new Set(selections.map(row=>row.key)).size===selections.length,"Powtórzony wybór przygotowania.");
      for (const selection of selections) {
        const row=proposal.mealPrep?.proposals.find(item=>item.key===selection.key);
        check(row,"Przygotowanie nie należy do tej symulacji.");
        const {id,...snapshot}=row.task;
        const task={...snapshot,...(selection.location ? {location:selection.location} : {})};
        editRegistry(data,"prep","upsert",row.id ?? undefined,task);
      }
      reg={old:registry,data};
    }
    if (proposal.leftover) {
      const task=data.prep.find(item=>item.id===proposal.leftover.id);
      check(availableLeftover(task,proposal.leftover.date),"Porcja meal prep jest niedostępna.");
      if (task.origin==="generated" || task.targets?.length) {
        task.consumedPortions=(task.consumedPortions ?? 0)+1;
        if (task.consumedPortions===task.portions) task.status="used";
      } else if (task.portions===1) task.status="used";
      else task.portions--;
      reg={old:registry,data};
    }
    if (selections.length) {
      const calendar=await readReservationCalendar(db,user,today);
      const affected=new Set([run.week,...selections.map(selection=>
        reservationStart(proposal.mealPrep.proposals.find(row=>row.key===selection.key).task.prepOn))]);
      const plans=[...calendar.filter(row=>row.week!==run.week),{week:run.week,state:proposal.plan}];
      for (const week of affected) {
        const state=week===run.week ? proposal.plan : (await readWeek(db,user,week)).state;
        const next=analyzeAcrossWeeks(week,state,data,recipes,today,plans);
        const previous=analyzeAcrossWeeks(week,state,registry.data,recipes,today,plans);
        check(next.budget.actual+next.budget.estimatedPurchases<=next.budget.limit ||
          next.budget.estimatedPurchases<=previous.budget.estimatedPurchases,
          "Zaakceptowane partie przekraczają budżet tygodnia "+week+".");
      }
    }
    await verifyMealProducts(db,user,run.week,proposal.plan);
    if (proposal.scope) {
      const calendar=await readReservationCalendar(db,user,today);
      const next=analyzeAcrossWeeks(run.week,proposal.plan,data,recipes,today,calendar);
      const previous=analyzeAcrossWeeks(run.week,old.state,registry.data,recipes,today,calendar);
      const evaluation={week:run.week,built:recipes,today,scope:proposal.scope,
        morningDates:changedBreakfastDates(run.week,old.state,proposal.plan)};
      const validation=validateMenu({...evaluation,plan:proposal.plan,registry:data,analysis:next,
        allowPrepared:proposal.leftover?.id,mealPrep:previewMealPrep(run.week,proposal.plan,data,recipes,today)});
      const baseline=validateMenu({...evaluation,plan:old.state,registry:registry.data,analysis:previous});
      check(proposal.scope.mode==="complete" ? validation.ready_to_commit :
        !hasNewBlockingIssues(validationChanges(baseline,validation)),
        "Plan wymaga ponownej walidacji przed zapisem.");
    }
    check(!proposal.prepOnly || selections.length,"Wybierz przygotowania do zapisania.");
    await commitChanges(db,user,run.week,"Zapis symulacji planu",proposal.prepOnly ? null : {old,state:proposal.plan},reg,null,[
      db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_weeks WHERE user_id=? AND week=?),0)=? THEN 1 ELSE json('stale revision') END")
        .bind(user,run.week,run.week_revision),
      guardReservationCalendar(db,user,today,[{revision:proposal.calendarRevision}]),
      ...(proposal.source?[db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_weeks WHERE user_id=? AND week=?),0)=? THEN 1 ELSE json('stale revision') END")
        .bind(user,proposal.source.week,proposal.source.revision)]:[]),
      db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_registry WHERE user_id=?),0)=? THEN 1 ELSE json('stale revision') END").bind(user,run.registry_revision),
      db.prepare("SELECT CASE WHEN EXISTS (SELECT 1 FROM nutrichef_plan_runs WHERE user_id=? AND id=? AND commit_key IS NULL AND expires_at>unixepoch()) THEN 1 ELSE json('stale revision') END").bind(user,run.id),
      db.prepare("UPDATE nutrichef_plan_runs SET commit_key=? WHERE user_id=? AND id=?").bind(args.idempotency_key,user,run.id)
    ]);
  } catch(error) {
    if(error.status===409) {
      const row=await find();
      if(row?.commit_key) return replay(row);
    }
    throw error;
  }
  return {week:run.week,revision:old.revision+Number(!JSON.parse(run.state).prepOnly),simulation_id:run.id};
}

function fillMenu(week,plan,registry,today,calendar,start,days,priority,recommendations,weights) {
  const offset=Math.round((utcDay(start)-weekDate(week))/86400000);
  check(start>=today && offset>=0 && offset+days<=7,"Wybierz przyszłe dni w obrębie tygodnia, włącznie z dzisiejszym.");
  const candidates=[
    ...recipes.map(recipe=>({...recipe, entry:{recipe:recipe.id,name:recipe.name,
      meta:{portions:1,...recipeTimeMeta(recipe),portable:recipe.portable ?? null,nutrition:completeRecipeNutrition(recipe,registry.products,1)}}})),
    ...registry.recipes.filter(recipe=>!recipe.addedAlcohol).slice(0,40).map(recipe=>({...recipe,
      entry:customRecipeMeal(recipe, registry.products, 1)}))
  ].filter(recipe=> recipePreference(registry.profile,recipe,recipesById.get(recipe.id)?.name===recipe.name ? "built" : "custom")!=="exclude" && (recipe.ingredients||[]).every(value=>ingredientAllowed(registry,Array.isArray(value)?{name:value[0]}:value)));
  const profile=registry.profile;
  const stockProducts=new Map(registry.stocks.map(lot=>[lot.id,lot.productId]));
  const earlierWeeks=calendar.filter(row=>row.week<week);
  const repeated=new Map();
  const freshProducts=new Set(registry.products.filter(product=>product.kind==="fresh").map(product=>product.id));
  const countRecipe=name=>repeated.set(nameKey(name),(repeated.get(nameKey(name))||0)+1);
  for(const entries of Object.values(plan.days)) for(const meal of Object.values(entries)) if (!meal.skipped) countRecipe(meal.name);
  const unfilled=[];
  for(let day=offset;day<offset+days;day++) {
    const slots=plan.days[day] ??= {};
    const order=Array.from({length:profile.mealsPerDay},(_,slot)=>slot);
    if(day<5 && profile.portableWeekdays && order.length>1) [order[0],order[1]]=[1,0];
    for(const slot of order) {
      if(slots[slot]) continue;
      const other=slots[1-slot];
      const date=isoAdd(week,day);
      const otherMinutes=other && !other.skipped ? mealMorningTime(other,recipesById.get(other.recipe),registry,date,1-slot,today).planned_morning_minutes : 0;
      const budgetOptions=[];
      let eligible=0;
      for(const recipe of candidates) {
        if(slot===1 && day<5 && profile.portableWeekdays && recipe.portable!==true) continue;
        const timing=mealMorningTime(recipe.entry,recipesById.get(recipe.entry.recipe),registry,date,slot,today);
        if(slot<2 && (otherMinutes==null || timing.planned_morning_minutes==null ||
          timing.planned_morning_minutes+otherMinutes>profile.morningMinutes)) continue;
        eligible++;
        slots[slot]=recipe.entry;
        const result=analyzeAcrossWeeks(week,plan,registry,recipes,today,earlierWeeks);
        const {actual, estimatedPurchases, unknownCosts}=result.budget;
        if(actual+estimatedPurchases>plan.budget) continue;
        const gaps=result.ingredientBalance.filter(row=>row.toBuyForMeals>0).length;
        const stockProductsUsed=new Set(result.reservations.filter(lot=>
          lot.allocations.some(row=>row.day===date && row.slot===slot)).map(lot=>stockProducts.get(lot.id))).size;
        const preferences=priority==="time"?[recipe.minutes]:priority==="stock"?[-stockProductsUsed]:[];
        const repeats=repeated.get(nameKey(recipe.name)) || 0;
        const freshRemainder=weights?.leftovers ? result.shopping.flatMap(cycle=>cycle.lines)
          .filter(line=>freshProducts.has(line.productId) && line.purchaseQuantity>0)
          .reduce((sum,line)=>sum+line.remainingPackagesQuantity/line.purchaseQuantity,0) : 0;
        budgetOptions.push({recipe,stockProductsUsed,unknownCosts,estimatedPurchases,repeats,freshRemainder,
          score:[...preferences,unknownCosts,estimatedPurchases,gaps,Number(repeats>0),Number(recipe.slot!==undefined && recipe.slot!==slot),
            ({repeat:-1,too_much_work:1})[recipePreference(profile,recipe,recipe.slot!==undefined ? "built" : "custom")] ?? 0,recipe.minutes]});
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
        recommendations.push({date:isoAdd(week,day),slot,...mealRecipeFields(chosen.recipe.entry),minutes:chosen.recipe.minutes,...mealMorningTime(chosen.recipe.entry,recipesById.get(chosen.recipe.entry.recipe),registry,date,slot,today),stock_products:chosen.stockProductsUsed});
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
  check(entry && !entry.skipped && args.date<=todayInPoland().toISOString().slice(0,10),"Wybierz zapisany posiłek z dzisiejszą lub wcześniejszą datą.");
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
    if(!before || sameBackup(before,proposed.days[day]?.[slot])) return [];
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

function copyMealToSlot(meal, target, registry, date, slot, warnings) {
  const key=date+"-"+slot;
  if (meal.skipped || target[slot] || mealLocked(registry,date,slot) ||
      registry.cooks?.some(row=>row.id===key) || registry.mealConsumption?.some(row=>row.id===key)) return null;
  if (meal.meta?.preparedPortion &&
      (!(meal.ingredients?.length || recipesById.get(meal.recipe)?.ingredients?.length) ||
        (!meal.recipeSteps?.length && !recipesById.has(meal.recipe)))) {
    warnings.push({code:"copy_prepared_meal_missing_recipe",day:date,slot:Number(slot),
      text:"Pominięto „"+meal.name+"”: brak pełnego zapisu receptury i gramatur gotowej porcji."});
    return null;
  }
  const copy=structuredClone(meal);
  if (copy.meta) delete copy.meta.preparedPortion;
  target[slot]=copy;
  return {date,slot:Number(slot),name:meal.name};
}

function copyPlanDay(plan,registry,week,source,destination,warnings) {
  const monday=weekDate(week);
  const included=date=>Math.round((utcDay(date)-monday)/86400000);
  const from=included(source),to=included(destination);
  check(from>=0 && from<7 && to>=0 && to<7 && from!==to,"Wskaż dwa różne dni tego tygodnia.");
  const sourceMeals=plan.days[from] || {};
  const targetMeals=plan.days[to] ??= {};
  const copied=Object.entries(sourceMeals).flatMap(([slot,entry])=>{
    const copy=copyMealToSlot(entry,targetMeals,registry,destination,slot,warnings);
    return copy ? [copy] : [];
  });
  check(copied.length || warnings.length,"Brak posiłków do skopiowania na wolne miejsca.");
  return copied;
}

function movePlanMeal(plan,registry,args) {
  const monday=weekDate(args.week);
  const from=Math.round((utcDay(args.source)-monday)/86400000);
  const to=Math.round((utcDay(args.destination)-monday)/86400000);
  check(from>=0 && from<7 && to>=0 && to<7,"Wskaż dni tego samego tygodnia.");
  const source=plan.days[from];
  const meal=source?.[args.source_slot];
  check(meal && !meal.skipped,"Wybierz aktywny posiłek źródłowy.");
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
