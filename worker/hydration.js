const hydrationCategories=["water","coffee","tea","herbal","dairy","juice","smoothie","plant","sport","other"];
const hydrationNutrients=["kcal","protein","fat","carbs","fiber"];
const hydrationClock=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",year:"numeric",month:"2-digit",
  day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
const hydrationDate=instant=>hydrationClock.format(new Date(instant)).slice(0,10);
const hydrationToday=()=>hydrationDate(Date.now());
const hydrationVolume=integer(1,20000);
const hydrationTime={type:"string",pattern:"^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\\.[0-9]{1,3})?)?(Z|[+-][0-9]{2}:[0-9]{2})$"};
const hydrationHour={type:"string",pattern:"^([01][0-9]|2[0-3]):[0-5][0-9]$"};
const hydrationNutrition=schema(Object.fromEntries(hydrationNutrients.map(key=>[key,number(0,10000)])),[]);
const hydrationCaffeine=schema({mg:number(0,10000),quality:choice(["known","estimated"]),source:string(160,1)},["mg","quality","source"]);
const hydrationCatalogShape=schema({name:string(100,1),category:choice(hydrationCategories),default_ml:hydrationVolume,
  product_id:idValue,nutrition_per_100_ml:hydrationNutrition,nutrition_source:string(160,1),verified_on:dateValue,
  caffeine_per_100_ml:hydrationCaffeine,alcohol_status:choice(["none","unknown","contains"]),
  active:bool,favorite:bool,sort:integer(0,9999)},["name","category","default_ml"]);
const hydrationAddOn=schema({product_id:idValue,quantity:number(0.001,20000),unit:choice(["g","ml"])});
const hydrationMeal=schema({day:dateValue,slot:integer(0,4),nutrition_in_meal:bool},["day","slot"]);
const hydrationEntryShape=schema({
  beverage_id:idValue,name:string(100,1),category:choice(hydrationCategories),volume_ml:hydrationVolume,at:hydrationTime,
  status:choice(["planned","drunk","zero"]),caffeine:hydrationCaffeine,notes:string(400),additions:array(hydrationAddOn,12),
  meal:hydrationMeal,activity_id:idValue,activity_phase:choice(["before","during","after"]),
  stock:bool,shopping:bool
},["at","status"]);
const hydrationSettingsShape=schema({effective_on:dateValue,target_ml:optional(hydrationVolume),max_ml:optional(hydrationVolume),
  source:choice(["user","clinician"]),weekday_targets:array(optional(hydrationVolume),7,7),
  caffeine_limit_mg:optional(number(0,10000)),caffeine_last:hydrationHour,notify_caffeine:bool,
  reminders_enabled:bool,reminder_times:array(hydrationHour,24),interval_minutes:integer(15,720),
  active_from:hydrationHour,active_until:hydrationHour,quiet_from:hydrationHour,quiet_until:hydrationHour,
  paused_until:hydrationTime,activity_reminders:bool},["effective_on","source"]);
const hydrationMutation={expected_revision:revisionField,idempotency_key:idValue};
const hydrationRange={start:dateValue,end:dateValue};
const hydrationTools=Object.entries({
  list_beverages:["Katalog napojów",schema({},[])],
  write_beverage:["Zapisz lub zarchiwizuj napój",schema({...hydrationMutation,id:idValue,beverage:hydrationCatalogShape},
    [...Object.keys(hydrationMutation),"beverage"])],
  record_beverage_intake:["Zapisz napoje z objętością w ml lub potwierdź dzień zerowy",
    schema({...hydrationMutation,entries:array(hydrationEntryShape,20,1)})],
  get_beverage_intake:["Odczytaj stronicowaną historię napojów",schema({...hydrationRange,limit:integer(1,100),offset:integer(0,1000000),
    category:choice(hydrationCategories),status:choice(["planned","drunk","zero"])},[])],
  update_beverage_intake:["Skoryguj albo potwierdź zaplanowany napój",schema({...hydrationMutation,id:idValue,
    changes:schema(hydrationEntryShape.properties,[]),replace:bool},[...Object.keys(hydrationMutation),"id","changes"])],
  delete_beverage_intake:["Usuń wpis z możliwością cofnięcia",schema({...hydrationMutation,id:idValue})],
  undo_hydration_change:["Cofnij operację w dzienniku napojów",schema({...hydrationMutation,event_id:idValue})],
  get_hydration_report:["Bilans objętości, kofeiny i odżywiania",schema(hydrationRange,[])],
  get_hydration_settings:["Cele i przypomnienia",schema({},[])],
  update_hydration_settings:["Zapisz ustawienia od wskazanego dnia",schema({...hydrationMutation,settings:hydrationSettingsShape})]
}).map(([name,[description,inputSchema]])=>({name,title:description,description,inputSchema,
  annotations:{readOnlyHint:name.startsWith("get_") || name==="list_beverages",openWorldHint:false}}));

const hydrationDefaults=[
  ["still","Woda niegazowana","water",250,true],["sparkling","Woda gazowana","water",500,true],
  ["coffee","Kawa czarna","coffee",200,true],["espresso","Espresso","coffee",30,true],
  ["milk_coffee","Kawa z mlekiem","coffee",200],["decaf","Kawa bezkofeinowa","coffee",200],
  ["black_tea","Herbata czarna","tea",300,true],["green_tea","Herbata zielona","tea",300],
  ["herbal","Napar ziołowy","herbal",250],["milk","Mleko","dairy",200],["kefir","Kefir","dairy",250],
  ["buttermilk","Maślanka","dairy",250],["juice","Sok","juice",200],["smoothie","Koktajl","smoothie",250],
  ["plant","Napój roślinny","plant",200],["sport","Napój izotoniczny","sport",500]
].map(([id,name,category,default_ml,favorite],sort)=>({id,name,category,default_ml,favorite:!!favorite,sort,
  active:true,alcohol_status:category==="water"?"none":"unknown",...(category==="water"?{
    nutrition_per_100_ml:Object.fromEntries(hydrationNutrients.map(key=>[key,0])),nutrition_source:"woda",
    caffeine_per_100_ml:{mg:0,quality:"known",source:"woda"}
  }:{})}));

async function hydrationRead(db,user,kind,id) {
  const row=await db.prepare("SELECT state FROM nutrichef_hydration WHERE user_id=? AND kind=? AND id=?").bind(user,kind,id).first();
  return row ? JSON.parse(row.state) : null;
}

async function hydrationRevision(db,user) {
  return (await db.prepare("SELECT revision FROM nutrichef_hydration_revision WHERE user_id=?").bind(user).first())?.revision ?? 0;
}

async function hydrationRows(db,user,kind,start="2000-01-01",end="2099-12-31") {
  return (await db.prepare("SELECT state FROM nutrichef_hydration WHERE user_id=? AND kind=? AND day>=? AND day<=? ORDER BY day,id")
    .bind(user,kind,start,end).all()).results.map(row=>JSON.parse(row.state));
}

async function hydrationCatalog(db,user) {
  const custom=await hydrationRows(db,user,"beverage");
  return [...hydrationDefaults.filter(row=>!custom.some(item=>item.id===row.id)),...custom]
    .sort((a,b)=>(a.sort ?? 9999)-(b.sort ?? 9999) || a.name.localeCompare(b.name,"pl"));
}

function hydrationInstant(value) {
  utcDay(value.slice(0,10));
  const result=new Date(value);
  check(Number.isFinite(result.getTime()) && Number(value.slice(11,13))<24,"Podaj poprawny czas z przesunięciem UTC.");
  return result.toISOString();
}

function hydrationProfile(settings,day) {
  const profile=settings.filter(row=>row.effective_on<=day).at(-1);
  if (!profile) return {};
  const weekday=(new Date(day+"T12:00Z").getUTCDay()+6)%7;
  return {...profile,target_ml:profile.weekday_targets?.[weekday] ?? profile.target_ml ?? null};
}

function hydrationValidateSettings(settings) {
  const {max_ml:max}=settings;
  check(max==null || settings.source==="clinician","Limit płynów wymaga źródła „zalecenie lekarza”.");
  check(max==null || ![settings.target_ml,...(settings.weekday_targets ?? [])].some(value=>value!=null && value>max),
    "Cel nie może przekraczać limitu płynów.");
  if(settings.paused_until) hydrationInstant(settings.paused_until);
}

function hydrationCheckAlcohol(registry,name,status) {
  check(status!=="contains" && ingredientAllowed(registry,{name}),"Napój lub dodatek zawiera wykluczony alkohol.");
}

function hydrationCheckProduct(registry,id,unit,unitMessage) {
  const product=productFor(registry,id);
  check(product.unit===unit,unitMessage);
  hydrationCheckAlcohol(registry,product.name,product.addedAlcohol?"contains":"unknown");
  return product;
}

function hydrationMix(snapshot,volume,additions) {
  const remaining=volume-additions.reduce((sum,row)=>sum+(row.unit==="ml"?row.quantity:0),0);
  check(remaining>=0,"Objętość dodatków przekracza objętość napoju.");
  const nutrition=Object.fromEntries(hydrationNutrients.map(key=>{
    const values=[remaining===0?0:snapshot.nutrition_per_100_ml?.[key],...additions.map(row=>row.nutrition?.[key])];
    const total=values.every(Number.isFinite) ? amount(values[0]*remaining/100+
      additions.reduce((sum,row,index)=>sum+values[index+1]*row.quantity/100,0)) : null;
    return [key,total];
  }));
  const base=snapshot.caffeine_per_100_ml;
  return {nutrition,caffeine:base && !additions.length ? {...base,mg:amount(base.mg*remaining/100)} : null,
    base_ml:remaining};
}

async function hydrationMealLink(db,user,registry,link,status) {
  if (!link) return null;
  const week=reservationStart(link.day), index=(utcDay(link.day)-utcDay(week))/86400000;
  const plan=await readWeek(db,user,week);
  const meal=plan.state.days[index]?.[link.slot];
  check(meal && !meal.skipped,"Brak powiązanego posiłku.");
  if(link.nutrition_in_meal && status==="drunk")
    check(mealConsumption(registry,link.day,link.slot,meal),"Najpierw potwierdź spożycie powiązanego posiłku.");
  return {...link,snapshot:JSON.stringify(canonicalBackup(meal))};
}

async function hydrationCreateEntry(db,user,registry,catalog,input,prior,id,source) {
  validateShape(input,hydrationEntryShape,"napój");
  check(input.status==="zero" ? !input.volume_ml && !input.beverage_id && !input.name :
    input.volume_ml && Boolean(input.beverage_id)!==Boolean(input.name),"Wybierz napój i podaj objętość w ml.");
  const at=hydrationInstant(input.at), day=hydrationDate(at);
  if (input.status!=="planned") check(Date.parse(at)<=Date.now()+60000,"Spożycie musi dotyczyć bieżącej lub wcześniejszej godziny.");
  if (input.activity_id) check(registry.logs.some(row=>row.id===input.activity_id && (row.activity || row.minutes)),"Nie znaleziono aktywności.");
  check(!input.activity_phase || input.activity_id,"Wskaż aktywność.");
  check(!(input.status==="planned" && input.stock),"Rozchód potwierdź dopiero przy rejestrowaniu wypicia.");
  if(input.meal?.nutrition_in_meal) check(input.meal.day===day,"Rozliczenie razem z posiłkiem wymaga tej samej daty.");
  if(input.status==="zero") return {id,day,at,status:"zero",source,recorded_at:prior?.recorded_at ?? new Date().toISOString()};
  const original=prior?.snapshot;
  let snapshot=original;
  if (!original || input.beverage_id!==prior.input.beverage_id || input.name!==prior.input.name || input.category!==prior.input.category) {
    const entry=input.beverage_id ? catalog.find(row=>row.id===input.beverage_id && row.active!==false) :
      {name:input.name,category:input.category ?? "other",alcohol_status:"unknown"};
    check(entry,"Nieznany lub nieaktywny napój.");
    const product=entry.product_id && hydrationCheckProduct(registry,entry.product_id,"ml","Napój wymaga produktu w ml.");
    snapshot={...entry,nutrition_per_100_ml:product ? product.nutrition : entry.nutrition_per_100_ml,
      nutrition_source:product ? "kartoteka" : entry.nutrition_source};
  } else if (snapshot.product_id) {
    hydrationCheckProduct(registry,snapshot.product_id,"ml","Napój wymaga produktu w ml.");
  }
  hydrationCheckAlcohol(registry,snapshot.name,snapshot.alcohol_status);
  const reuseAdditions=prior && same(input.additions,prior.input.additions);
  const additions=(input.additions ?? []).map((row,index)=>{
    const product=hydrationCheckProduct(registry,row.product_id,row.unit,"Dodatek ma inną jednostkę w kartotece.");
    return reuseAdditions ? prior.additions[index] : {...row,name:product.name,nutrition:product.nutrition ?? null};
  });
  const result=hydrationMix(snapshot,input.volume_ml,additions);
  if(input.caffeine) result.caffeine=input.caffeine;
  return {id,day,at,status:input.status,name:snapshot.name,category:snapshot.category,volume_ml:input.volume_ml,
    snapshot,additions,...result,input,source:prior?.source ?? source,recorded_at:prior?.recorded_at ?? new Date().toISOString(),
    ...(prior?{updated_at:new Date().toISOString()}:{}),
    ...(input.meal?{meal:await hydrationMealLink(db,user,registry,input.meal,input.status)}:{})};
}

function hydrationReminders(profile,day,entries,caffeine,activities,now) {
  if (!profile.reminders_enabled || (profile.paused_until && Date.parse(profile.paused_until)>now)) return [];
  const clock=hydrationClock.format(new Date(now)).slice(11);
  const from=profile.active_from ?? "08:00",until=profile.active_until ?? "22:00";
  const inside=(value,start,end)=>start<end ? value>=start && value<end : value>=start || value<end;
  if (!inside(clock,from,until) || (profile.quiet_from && profile.quiet_until &&
      inside(clock,profile.quiet_from,profile.quiet_until))) return [];
  const reminders=[];
  if (profile.notify_caffeine && profile.caffeine_limit_mg!=null &&
      caffeine.known_mg+caffeine.estimated_mg>=profile.caffeine_limit_mg)
    reminders.push({id:"hydration-caffeine-"+day,severity:"INFO",message:"Zarejestrowana kofeina osiągnęła ustawiony próg."});
  const drunk=entries.filter(row=>row.status==="drunk").reduce((sum,row)=>sum+row.volume_ml,0);
  if ((profile.max_ml!=null && drunk>=profile.max_ml) || (profile.target_ml!=null && drunk>=profile.target_ml))
    return reminders;
  for (const time of profile.reminder_times ?? [])
    if (clock===time) reminders.push({id:"hydration-clock-"+day+"-"+time,severity:"INFO",message:"Pora sprawdzić dziennik napojów."});
  if (profile.interval_minutes) {
    const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3,5));
    const offset=(minutes(clock)-minutes(from)+1440)%1440;
    if (offset%profile.interval_minutes===0)
      reminders.push({id:"hydration-interval-"+day+"-"+clock,severity:"INFO",message:"Pora sprawdzić dziennik napojów."});
  }
  if(profile.activity_reminders) for (const entry of entries)
    if(entry.status==="planned" && entry.input.activity_id && activities.some(activity=>activity.id===entry.input.activity_id) &&
        Math.abs(Date.parse(entry.at)-now)<60000)
      reminders.push({id:"hydration-activity-"+entry.id,severity:"INFO",message:"W planie jest napój powiązany z aktywnością."});
  return reminders;
}

async function hydrationReport(db,user,start,end) {
  const [entries,settings,{data},revision]=await Promise.all([
    hydrationRows(db,user,"entry",start,end),hydrationRows(db,user,"settings"),readRegistry(db,user),hydrationRevision(db,user)]);
  const days=[], now=Date.now(), today=hydrationDate(now);
  const byDay=new Map(), reports=new Map(), mealKeys=new Set();
  for(const entry of entries) {
    const list=byDay.get(entry.day) ?? [];
    list.push(entry);
    byDay.set(entry.day,list);
  }
  for (let day=start;day<=end;day=isoAdd(day,1)) {
    const rows=(byDay.get(day) ?? []).sort((a,b)=>a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
    const drunk=rows.filter(row=>row.status==="drunk");
    const planned=rows.filter(row=>row.status==="planned");
    const profile=hydrationProfile(settings,day);
    const volume=drunk.reduce((sum,row)=>sum+row.volume_ml,0);
    const water=drunk.filter(row=>row.category==="water").reduce((sum,row)=>sum+row.volume_ml,0);
    const caffeine={known_mg:0,estimated_mg:0,unknown_count:0,last_at:null,limit_mg:profile.caffeine_limit_mg ?? null};
    for (const row of drunk) {
      if (!row.caffeine) caffeine.unknown_count++;
      else {
        const key=row.caffeine.quality==="estimated"?"estimated_mg":"known_mg";
        caffeine[key]=amount(caffeine[key]+row.caffeine.mg);
        if(row.caffeine.mg>0) caffeine.last_at=row.at;
      }
    }
    const reportedMg=caffeine.known_mg+caffeine.estimated_mg;
    caffeine.limit_reached=caffeine.limit_mg==null ? null : caffeine.known_mg>=caffeine.limit_mg ? true :
      caffeine.unknown_count || caffeine.estimated_mg>0 ? null : reportedMg>=caffeine.limit_mg;
    caffeine.after_preferred_time=profile.caffeine_last && caffeine.last_at ?
      hydrationClock.format(new Date(caffeine.last_at)).slice(11)>profile.caffeine_last : null;

    const week=reservationStart(day);
    if(!reports.has(week)) {
      const plan=(await readWeek(db,user,week)).state;
      reports.set(week,{plan,consumed:consumedNutrition(week,plan,data)});
    }
    const {plan,consumed}=reports.get(week), index=(utcDay(day)-utcDay(week))/86400000;
    const meals=consumed.days[index];
    const mealPlan=plan.days[index] || {};
    const extra=[];
    for (const row of drunk) {
      const link=row.meal;
      const linked=link && reports.get(reservationStart(link.day));
      const linkedPlan=link?.nutrition_in_meal ? linked?.plan ??
        (await readWeek(db,user,reservationStart(link.day))).state : null;
      const linkedIndex=link ? (utcDay(link.day)-utcDay(reservationStart(link.day)))/86400000 : null;
      const meal=linkedPlan?.days[linkedIndex]?.[link?.slot];
      if(!(meal && mealConsumption(data,link.day,link.slot,meal) && sameBackup(meal,JSON.parse(link.snapshot)))) extra.push(row);
      else mealKeys.add(row.id);
    }
    const categories=Object.fromEntries(hydrationCategories.map(key=>[key,
      drunk.filter(item=>item.category===key).reduce((sum,item)=>sum+item.volume_ml,0)]));
    const nutrition=Object.fromEntries(hydrationNutrients.map(key=>{
      const whole=drunk.filter(row=>Number.isFinite(row.nutrition?.[key]));
      const supplemental=extra.filter(row=>Number.isFinite(row.nutrition?.[key]));
      const plannedMeals=Object.values(mealPlan).filter(row=>!row.skipped);
      const knownPlanned=plannedMeals.filter(row=>Number.isFinite(row.meta?.nutrition?.[key]));
      const drinkSum=whole.length ? amount(whole.reduce((sum,row)=>sum+row.nutrition[key],0)) : null;
      const extraSum=supplemental.length ? amount(supplemental.reduce((sum,row)=>sum+row.nutrition[key],0)) : null;
      return [key,{beverages:drinkSum,known:whole.length,planned_meals:knownPlanned.length ?
        amount(knownPlanned.reduce((sum,row)=>sum+row.meta.nutrition[key],0)) : null,
        planned_meals_known:knownPlanned.length,actual_meals:meals.subtotal?.[key] ?? null,
        combined_subtotal:extraSum!=null || meals.subtotal ? amount((extraSum??0)+(meals.subtotal?.[key]??0)) : null,
        combined_complete:drunk.length+meals.recorded_meals>0 &&
          supplemental.length===extra.length && meals.meals_with_nutrition===meals.recorded_meals}];
    }));
    const hasData=drunk.length>0 || rows.some(row=>row.status==="zero");
    days.push({date:day,drunk_ml:volume,water_ml:water,other_ml:volume-water,planned_ml:planned.reduce((sum,row)=>sum+row.volume_ml,0),
      recorded:hasData,confirmed_zero:!drunk.length && hasData,drunk_count:drunk.length,last_entry:drunk.at(-1) ?? null,
      target_ml:profile.target_ml ?? null,max_ml:profile.max_ml ?? null,
      progress:profile.target_ml && hasData ? volume/profile.target_ml : null,
      remaining_ml:profile.target_ml && hasData ? Math.max(0,profile.target_ml-volume) : null,
      caffeine,nutrition,categories,meal_nutrition_excluded:drunk.filter(row=>mealKeys.has(row.id)).map(row=>row.id),
      shopping_requirements:planned.filter(row=>row.input.shopping && !row.meal?.nutrition_in_meal).flatMap(row=>[
        ...(row.snapshot.product_id && row.base_ml>0 ? [{product_id:row.snapshot.product_id,quantity:row.base_ml,unit:"ml"}] : []),
        ...row.additions.map(({product_id,quantity,unit})=>({product_id,quantity,unit}))]),
      reminders:day===today ? hydrationReminders(profile,day,rows,caffeine,data.logs,now) : [],
      messages:[...(caffeine.unknown_count?[{severity:"WARNING",code:"caffeine_unknown"}]:[]),
        ...(profile.max_ml!=null && volume>=profile.max_ml?[{severity:"INFO",code:"fluid_ceiling_reached"}]:[])]});
  }
  const recorded=days.filter(row=>row.recorded), total=recorded.reduce((sum,row)=>sum+row.drunk_ml,0);
  const sums=(source,key)=>days.reduce((sum,row)=>sum+(source ? row[source][key] : row[key]),0);
  const nutrition=Object.fromEntries(hydrationNutrients.map(key=>{
    const known=days.filter(row=>row.nutrition[key].beverages!=null);
    return [key,{beverages:known.length ? amount(known.reduce((sum,row)=>sum+row.nutrition[key].beverages,0)) : null,
      known_entries:days.reduce((sum,row)=>sum+row.nutrition[key].known,0)}];
  }));
  return {revision,start,end,days,nutrition,total_ml:total,water_ml:sums(null,"water_ml"),other_ml:sums(null,"other_ml"),
    caffeine:{known_mg:amount(sums("caffeine","known_mg")),estimated_mg:amount(sums("caffeine","estimated_mg")),
      unknown_count:sums("caffeine","unknown_count")},
    categories:Object.fromEntries(hydrationCategories.map(key=>[key,sums("categories",key)])),
    recorded_days:recorded.length,missing_days:days.length-recorded.length,
    average_ml:recorded.length ? amount(total/recorded.length) : null};
}

function hydrationStore(db,user,kind,id,value) {
  if (!value) return db.prepare("DELETE FROM nutrichef_hydration WHERE user_id=? AND kind=? AND id=?").bind(user,kind,id);
  return db.prepare("INSERT INTO nutrichef_hydration(user_id,kind,id,day,state) VALUES(?,?,?,?,?) "+
    "ON CONFLICT(user_id,kind,id) DO UPDATE SET day=excluded.day,state=excluded.state")
    .bind(user,kind,id,value.day ?? value.effective_on ?? "2000-01-01",JSON.stringify(value));
}

function hydrationGuard(db,user,revision) {
  return db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_hydration_revision WHERE user_id=?),0)=? "+
    "THEN 1 ELSE json('stale revision') END").bind(user,revision);
}

async function hydrationReplay(db,user,id,request) {
  const event=await db.prepare("SELECT revision,request,changes FROM nutrichef_hydration_events WHERE user_id=? AND id=?").bind(user,id).first();
  if (!event) return null;
  check(event.request===request,"Klucz ponowienia został już użyty dla innej operacji.");
  return {revision:event.revision,event_id:id,records:JSON.parse(event.changes).filter(row=>row.kind!=="stock").map(row=>row.after).filter(Boolean),replayed:true};
}

async function hydrationCommit(db,user,revision,id,request,changes,{undo,stock,guards=[]}={}) {
  const operations=[hydrationGuard(db,user,revision),...guards,
    ...changes.filter(row=>row.kind!=="stock").map(row=>hydrationStore(db,user,row.kind,row.id,row.after)),
    db.prepare("INSERT INTO nutrichef_hydration_revision(user_id,revision) VALUES(?,?) "+
      "ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision").bind(user,revision+1),
    db.prepare("INSERT INTO nutrichef_hydration_events(user_id,id,revision,request,changes) VALUES(?,?,?,?,?)")
      .bind(user,id,revision+1,request,JSON.stringify(changes))];
  if(undo) operations.push(db.prepare("UPDATE nutrichef_hydration_events SET undone=1 WHERE user_id=? AND id=?").bind(user,undo));
  try {
    if (stock) operations.push(db.prepare("INSERT INTO nutrichef_registry(user_id,revision,state) VALUES(?,?,?) "+
      "ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,state=excluded.state")
      .bind(user,stock.old.revision+1,JSON.stringify(stock.data)));
    await db.batch(operations);
  } catch(error) {
    const replay=await hydrationReplay(db,user,id,request);
    if(replay) return replay;
    if (/malformed JSON|stale revision/i.test(error.message+" "+error.cause) || error.status===409)
      throw new RequestError("Dziennik zmienił się podczas zapisu. Odśwież widok.",409);
    throw error;
  }
  return {revision:revision+1,event_id:id,records:changes.filter(row=>row.kind!=="stock").map(row=>row.after).filter(Boolean),replayed:false};
}

async function hydrationStock(db,user,registry,entries) {
  const today=hydrationToday(), calendar=await readReservationCalendar(db,user,today);
  const week=reservationStart(today), plan=calendar.find(row=>row.week===week)?.state ?? emptyWeek();
  const data=structuredClone(registry.data);
  const {reservations}=analyzeAcrossWeeks(week,plan,data,recipes,today,calendar);
  const free=new Map(reservations.map(row=>[row.id,row.free]));
  for(const entry of entries) {
    check(entry.status==="drunk" && !entry.meal,"Rozliczaj tylko wypity napój bez rozchodu powiązanego posiłku.");
    const products=[...(entry.snapshot.product_id && entry.base_ml>0 ?
      [{product_id:entry.snapshot.product_id,quantity:entry.base_ml}] : []),...entry.additions];
    check(products.length,"Powiąż napój lub dodatek z produktem magazynowym.");
    for(const product of products) {
      const spent=consumeRegistry(data,{...product,date:entry.day},free);
      for(const row of spent) free.set(row.lotId,amount(free.get(row.lotId)-row.quantity));
    }
  }
  const final=new Map(data.stocks.map(row=>[row.id,row]));
  const stockChanges=registry.data.stocks.flatMap(before=>{
    const after=final.get(before.id) ?? null;
    return same(before,after)?[]:[{kind:"stock",id:before.id,before,after}];
  });
  return {stock:{old:registry,data},guards:[guardReservationCalendar(db,user,today,calendar)],stockChanges};
}

async function hydrationCall(db,user,name,args,source="mcp") {
  const tool=hydrationTools.find(row=>row.name===name);
  check(tool,"Nieznana operacja nawodnienia.");
  validateShape(args,tool.inputSchema,name);
  const today=hydrationToday(), revision=await hydrationRevision(db,user);
  if(name==="list_beverages") return {revision,beverages:await hydrationCatalog(db,user)};
  if(name==="get_hydration_settings") return {revision,settings:await hydrationRows(db,user,"settings")};
  if(name==="get_hydration_report" || name==="get_beverage_intake") {
    const start=args.start ?? today,end=args.end ?? start;
    check(start<=end && end<=isoAdd(start,365),"Zakres może obejmować do 366 dni.");
    if(name==="get_hydration_report") return hydrationReport(db,user,start,end);
    const offset=args.offset ?? 0,limit=args.limit ?? 30;
    const conditions=["user_id=?","kind='entry'","day>=?","day<=?"], bindings=[user,start,end];
    if(args.status) {conditions.push("json_extract(state,'$.status')=?"); bindings.push(args.status);}
    if(args.category) {conditions.push("json_extract(state,'$.category')=?"); bindings.push(args.category);}
    const {results}=await db.prepare("SELECT state FROM nutrichef_hydration WHERE "+conditions.join(" AND ")+
      " ORDER BY day DESC,json_extract(state,'$.at') DESC,id LIMIT ? OFFSET ?").bind(...bindings,limit+1,offset).all();
    return {revision,entries:results.slice(0,limit).map(row=>JSON.parse(row.state)),next_offset:results.length>limit?offset+limit:null};
  }
  const key=args.idempotency_key, request=JSON.stringify(canonicalBackup([name,args]));
  const replay=await hydrationReplay(db,user,key,request);
  if(replay) return replay;
  requireRevision({revision},args.expected_revision);
  const registry=await readRegistry(db,user), changes=[], options={};
  if(name==="write_beverage") {
    const item=args.beverage,id=args.id ?? crypto.randomUUID();
    hydrationCheckAlcohol(registry.data,item.name,item.alcohol_status);
    if(item.product_id) hydrationCheckProduct(registry.data,item.product_id,"ml","Napój wymaga produktu w ml.");
    changes.push({kind:"beverage",id,before:await hydrationRead(db,user,"beverage",id),after:{...item,id}});
  } else if(name==="update_hydration_settings") {
    const item=args.settings,id=item.effective_on;
    hydrationValidateSettings(item);
    check(id>=today,"Nowy cel może obowiązywać najwcześniej od dzisiaj.");
    changes.push({kind:"settings",id,before:await hydrationRead(db,user,"settings",id),after:{...item,id}});
  } else if(name==="undo_hydration_change") {
    const event=await db.prepare("SELECT changes,undone FROM nutrichef_hydration_events WHERE user_id=? AND id=?")
      .bind(user,args.event_id).first();
    check(event && !event.undone,"Zmiana jest niedostępna lub już cofnięta.");
    const previous=JSON.parse(event.changes);
    for(const row of previous) {
      if (row.kind==="stock") {
        options.stock ??= {old:registry,data:structuredClone(registry.data)};
        const lots=options.stock.data.stocks;
        const actual=lots.find(lot=>lot.id===row.id) ?? null;
        check(sameBackup(actual,row.after),"Partia została później zmieniona.");
        options.stock.data.stocks=lots.filter(lot=>lot.id!==row.id);
        if(row.before) {
          productFor(registry.data,row.before.productId);
          options.stock.data.stocks.push(row.before);
        }
      } else {
        check(sameBackup(await hydrationRead(db,user,row.kind,row.id),row.after),"Wpis został później zmieniony.");
      }
      changes.push({...row,before:row.after,after:row.before});
    }
    options.undo=args.event_id;
  } else {
    const catalog=await hydrationCatalog(db,user);
    if(name==="record_beverage_intake") {
      for(const input of args.entries) {
        const id=crypto.randomUUID();
        const after=await hydrationCreateEntry(db,user,registry.data,catalog,input,null,id,source);
        changes.push({kind:"entry",id,before:null,after});
      }
    } else {
      const id=args.id,before=await hydrationRead(db,user,"entry",id);
      check(before,"Nie znaleziono wpisu.");
      check(!before.stock_settled,"Rozliczony wpis wymaga wcześniej korekty magazynowej.");
      const after=name==="delete_beverage_intake" ? null : await hydrationCreateEntry(db,user,registry.data,catalog,
        args.replace ? args.changes : {...(before.input ?? {at:before.at,status:"zero"}),...args.changes},before,id,source);
      changes.push({kind:"entry",id,before,after});
    }
    const stockEntries=changes.map(row=>row.after).filter(row=>row?.input?.stock);
    if(stockEntries.length) {
      Object.assign(options,await hydrationStock(db,user,registry,stockEntries));
      for(const row of stockEntries) row.stock_settled=true;
      changes.push(...options.stockChanges);
    }
  }
  options.guards ??= [];
  options.guards.push(db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_registry WHERE user_id=?),0)=? "+
    "THEN 1 ELSE json('stale revision') END").bind(user,registry.revision));
  return hydrationCommit(db,user,revision,key,request,changes,options);
}

async function exportHydration(db,user) {
  const [records,events,revision]=await db.batch([
    db.prepare("SELECT kind,id,state FROM nutrichef_hydration WHERE user_id=? ORDER BY kind,day,id").bind(user),
    db.prepare("SELECT id,revision,request,changes,undone FROM nutrichef_hydration_events WHERE user_id=? ORDER BY revision").bind(user),
    db.prepare("SELECT revision FROM nutrichef_hydration_revision WHERE user_id=?").bind(user)
  ]);
  if(!revision.results.length) return undefined;
  return {version:1,revision:revision.results[0].revision,
    records:records.results.map(({state,...row})=>({...row,value:JSON.parse(state)})),
    events:events.results.map(row=>({...row,changes:JSON.parse(row.changes)}))};
}

function hydrationCheckBackupValue(kind,id,value) {
  validateShape(id,idValue,"identyfikator nawodnienia");
  if(value===null) return;
  check(record(value) && value.id===id,"Niezgodny identyfikator wpisu.");
  if(kind==="beverage" || kind==="settings") {
    const {id,...body}=value;
    validateShape(body,kind==="beverage"?hydrationCatalogShape:hydrationSettingsShape,kind);
    if(kind==="settings") {check(id===body.effective_on,"Niezgodna data ustawień.");hydrationValidateSettings(body);}
  } else if (kind==="entry") {
    validateShape(value.at,hydrationTime,"at");
    validateShape(value.recorded_at,hydrationTime,"recorded_at");
    check(value.day===hydrationDate(hydrationInstant(value.at)),"Niezgodna data wpisu.");
    if(value.status!=="zero") {
      validateShape(value.input,hydrationEntryShape,"napój");
      check(value.status===value.input.status && value.volume_ml===value.input.volume_ml &&
        value.category && record(value.snapshot) && value.snapshot.name===value.name,"Niezgodne dane wpisu.");
      validateShape(value.category,choice(hydrationCategories),"category");
      validateShape(value.volume_ml,hydrationVolume,"volume_ml");
      validateShape(value.name,string(100,1),"name");
      if(value.caffeine!=null) validateShape(value.caffeine,hydrationCaffeine,"caffeine");
      validateShape(value.nutrition,schema(Object.fromEntries(hydrationNutrients.map(key=>[key,optional(number(0,10000000))]))),"nutrition");
      if(value.meal) check(typeof value.meal.snapshot==="string" && record(JSON.parse(value.meal.snapshot)) &&
        value.meal.day===value.input.meal?.day && value.meal.slot===value.input.meal?.slot &&
        value.meal.nutrition_in_meal===value.input.meal?.nutrition_in_meal,"Niezgodne powiązanie posiłku.");
    }
  } else if(kind==="stock") {
    const {id,...lot}=value;
    validateShape(lot,formSchemas.stocks,"partia zapasów");
  }
}

async function hydrationRestore(db,user,backup,apply,expected,conflicts,additions) {
  if(!backup) return null;
  check(backup.version===1 && Array.isArray(backup.records) && Array.isArray(backup.events) &&
    backup.records.length<=10000 && backup.events.length<=10000,"Nieprawidłowa kopia nawodnienia.");
  validateShape(backup.revision,revisionField,"hydration.revision");
  const current=await exportHydration(db,user), revision=current?.revision ?? 0;
  if(apply) requireRevision({revision},expected);
  if(current && !sameBackup(current,backup)) {
    conflicts.push("Dziennik nawodnienia zawiera inne dane. Odtwórz go na pustym koncie.");
    return {revision,operations:[]};
  }
  if(current) return {revision,operations:[]};
  const seen=new Set(), events=new Set(), operations=[hydrationGuard(db,user,revision)];
  for(const row of backup.records) {
    check(record(row) && ["beverage","settings","entry"].includes(row.kind) && row.value,"Nieprawidłowy rejestr nawodnienia.");
    hydrationCheckBackupValue(row.kind,row.id,row.value);
    const key=row.kind+":"+row.id;
    check(!seen.has(key),"Powtórzony identyfikator nawodnienia.");
    seen.add(key);
    operations.push(hydrationStore(db,user,row.kind,row.id,row.value));
  }
  for(const row of backup.events) {
    validateShape(row.id,idValue,"hydration.events.id");
    validateShape(row.revision,integer(1,backup.revision),"hydration.events.revision");
    check(!events.has(row.id) && [0,1].includes(row.undone) && typeof row.request==="string" &&
      Array.isArray(row.changes) && row.changes.length<=100,"Nieprawidłowa historia nawodnienia.");
    events.add(row.id);
    for(const entry of row.changes) {
      check(["beverage","entry","settings","stock"].includes(entry.kind),"Nieprawidłowy rodzaj wpisu historii.");
      hydrationCheckBackupValue(entry.kind,entry.id,entry.before);
      hydrationCheckBackupValue(entry.kind,entry.id,entry.after);
    }
    operations.push(db.prepare("INSERT INTO nutrichef_hydration_events(user_id,id,revision,request,changes,undone) VALUES(?,?,?,?,?,?)")
      .bind(user,row.id,row.revision,row.request,JSON.stringify(row.changes),row.undone));
  }
  operations.push(db.prepare("INSERT INTO nutrichef_hydration_revision(user_id,revision) VALUES(?,?)").bind(user,backup.revision));
  additions.hydration=backup.records.length;
  additions.hydration_history=backup.events.length;
  return {revision,operations};
}
