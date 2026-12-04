const medicationKinds=["prescription","otc","supplement","vitamin","mineral","other"];
const medicationForms=["tablet","capsule","drops","liquid","powder","sachet","other"];
const medicationUnits=["tablet","capsule","drop","ml","g","sachet","unit"];
const medicationAmount=number(0.001,100000);
const medicationProduct=schema({
  name:string(100,1),category:choice(medicationKinds),manufacturer:string(120),form:choice(medicationForms),
  unit:choice(medicationUnits),package_size:medicationAmount,
  ingredients:array(schema({name:string(100,1),strength:medicationAmount,unit:choice(["mg","µg","g","IU","mg/ml","%","other"])}),20),
  ean:{type:"string",pattern:"^(?:[0-9]{8}|[0-9]{12,14})$"},instructions:string(2000),source:string(500),verified_on:dateValue,
  notes:string(1000),archived:bool
},["name","category","form","unit","package_size","ingredients"]);
const medicationTiming=schema({time:hydrationHour,amount:medicationAmount,
  meal_relation:choice(["before","during","after","fasting","independent","unknown"]),interval_minutes:integer(0,1440),beverage_relation:choice(["before","during","after","independent","unknown"]),
  beverage_interval_minutes:integer(0,1440)},
  ["time","amount"]);
const medicationSchedule=schema({medication_id:idValue,start:dateValue,end:dateValue,
  weekdays:array(integer(1,7),7),repeat_days:integer(1,365),status:choice(["active","suspended","ended"]),
  mode:choice(["scheduled","as_needed"]),times:array(medicationTiming,24),
  replacements:array(schema({from:hydrationHour,to:hydrationHour}),24),accept_new_times:bool,accept_elapsed_replacements:bool},["medication_id","start","mode","times"]);
const clearable=field=>({anyOf:[field,{type:"null"}]});
const medicationIntake=schema({occurrence_id:string(250,1),medication_id:idValue,status:choice(["taken","taken_late","skipped","cancelled","unconfirmed"]),
  at:hydrationTime,amount:medicationAmount,unit:choice(medicationUnits),notes:string(1000),meal:clearable(schema({day:dateValue,slot:integer(0,4)})),beverage_id:clearable(idValue),meal_actual_at:clearable(hydrationTime),beverage_actual_at:{type:"null"}},["occurrence_id","medication_id","status"]);
const medicationLot=schema({medication_id:idValue,batch:string(100),packages:number(0,10000),
  units:number(0,100000),bought_on:dateValue,expires_on:dateValue,opened_on:dateValue,opened_until:dateValue,
  cost:number(0,100000),minimum:number(0,100000)},["medication_id","units","expires_on"]);
const medicationRule=schema({medication_id:idValue,related_medication_id:idValue,ingredient:string(100,1),
  scope:choice(["medication","supplement","food","drink","caffeine","timing"]),subject:string(150),
  source:string(500),verified_on:dateValue,description:string(1000,1),severity:choice(["info","caution","high"])},
  ["medication_id","scope","description","severity"]);
const medicationSettings=schema({mcp_enabled:bool,reminders:bool,quiet_from:hydrationHour,quiet_until:hydrationHour,
  disclose_on_lock_screen:bool,refill_on:dateValue,rules:array(medicationRule,50)},[]);
const medicationMutation={expected_revision:revisionField,idempotency_key:idValue};
const medicationRange={start:dateValue,end:dateValue};
const medicationTools=Object.entries({
  list_medications:schema({},[]),
  write_medication:schema({...medicationMutation,id:idValue,medication:medicationProduct},[...Object.keys(medicationMutation),"medication"]),
  get_medication_schedule:schema(medicationRange,[]),
  write_medication_schedule:schema({...medicationMutation,id:idValue,schedule:medicationSchedule},[...Object.keys(medicationMutation),"schedule"]),
  record_medication_intake:schema({...medicationMutation,entries:array(medicationIntake,20,1)}),
  update_medication_intake:schema({...medicationMutation,id:string(250,1),entry:medicationIntake}),
  get_medication_history:schema({...medicationRange,medication_id:idValue,history_type:choice(["intakes","operations"]),
    status:choice(["planned","taken","taken_late","skipped","cancelled","unconfirmed"]),limit:integer(1,100),offset:integer(0,100000)},[]),
  get_medication_stock:schema({},[]),
  write_medication_stock:schema({...medicationMutation,id:idValue,lot:medicationLot},[...Object.keys(medicationMutation),"lot"]),
  get_medication_report:schema(medicationRange,[]),
  check_medication_interactions:schema({medication_ids:array(idValue,30,1)}),
  get_medication_settings:schema({},[]),
  update_medication_settings:schema({...medicationMutation,settings:medicationSettings}),
  undo_medication_change:schema({...medicationMutation,event_id:idValue})
}).map(([name,inputSchema])=>({name,inputSchema,title:name,description:"Prywatny rejestr leków: "+name,
  annotations:{readOnlyHint:!Object.hasOwn(inputSchema.properties,"expected_revision"),openWorldHint:false}}));

async function medicationState(db,user) {
  const [rev,data]=await db.batch([
    db.prepare("SELECT revision FROM nutrichef_medications_revision WHERE user_id=?").bind(user),
    db.prepare("SELECT kind,id,state FROM nutrichef_medications WHERE user_id=? ORDER BY kind,id").bind(user)
  ]);
  return {revision:rev.results[0]?.revision ?? 0,rows:new Map(data.results.map(row=>[
    row.kind+":"+row.id,{kind:row.kind,id:row.id,value:JSON.parse(row.state)}
  ]))};
}

function medicationArchivedAt(product,local) {
  return Boolean(product?.archive_periods?.some(period=>local>period.from && local<period.until) ||
    product?.archived && (!product.archived_local || local>product.archived_local));
}

function medicationScheduleApplies(plan,day) {
  const weekday=new Date(day+"T12:00:00Z").getUTCDay()||7;
  const elapsed=(Date.parse(day)-Date.parse(plan.start))/86400000;
  return plan.status==="active" && (!plan.end||plan.end>=day) &&
    (!plan.weekdays?.length||plan.weekdays.includes(weekday)) && elapsed%(plan.repeat_days??1)===0;
}

function medicationEffectivePRN(schedules,productFor,local) {
  const [day,time]=local.split("T");
  const effective=new Map();
  for(const plan of [...schedules].sort((a,b)=>a.start.localeCompare(b.start)||a.revision-b.revision)) {
    if(plan.start<day || plan.start===day && (!plan.cutover||plan.cutover<=time))effective.set(plan.id,plan);
  }
  return [...effective.values()].filter(plan=>{
    const product=productFor(plan.medication.id);
    return product && !product.archived && !medicationArchivedAt(product,local) &&
      plan.mode==="as_needed" && medicationScheduleApplies(plan,day);
  });
}

function medicationOccurrences(rows,start,end,now=Date.now()) {
  const list=kind=>[...rows.values()].filter(row=>row.kind===kind).map(row=>row.value);
  const versions=list("schedule").sort((a,b)=>a.start.localeCompare(b.start)||a.revision-b.revision);
  const schedules=new Set(versions.map(row=>row.id)), occurrences=[];
  for(let day=start;day<=end;day=isoAdd(day,1)) for(const id of schedules) {
    const eligible=versions.filter(row=>row.id===id && row.start<=day);
    const times=new Set(eligible.flatMap(plan=>plan.times.map(timing=>timing.time)));
    for(const time of [...times].sort()) {
      const plan=eligible.filter(row=>row.start!==day || !row.cutover || (row.cutover_inclusive===false?row.cutover<time:row.cutover<=time)).at(-1);
      const timing=plan?.times.find(row=>row.time===time);
      if(!timing || plan.mode!=="scheduled" || !medicationScheduleApplies(plan,day))continue;
      const local=day+"T"+time;
      if(medicationArchivedAt(rows.get("product:"+plan.medication.id)?.value,local))continue;
      const slot=plan.slots?.[time]??{revision:plan.revision,time};
      const occurrenceId=[id,slot.revision,day,slot.time].join(".");
      if(occurrences.some(row=>row.id===occurrenceId))continue;
      const confirmed=rows.get("intake:"+occurrenceId)?.value;
      if(confirmed) {occurrences.push(confirmed);continue;}
      // Preserve the local time. A spring gap has no instant; an autumn fold uses the earlier instant.
      const nominal=Date.parse(local+"Z");
      const at=[2,1].map(offset=>nominal-offset*3600000).find(ms=>hydrationClock.format(new Date(ms)).replace(" ","T")===local);
      occurrences.push({id:occurrenceId,day,scheduled_local:local,scheduled_at:at===undefined?null:new Date(at).toISOString(),
        status:at===undefined || at<now?"unconfirmed":"planned",medication:plan.medication,amount:timing.amount,
        unit:plan.medication.unit,timing});
    }
  }
  const known=new Set(occurrences.map(row=>row.id));
  return [...occurrences,...list("intake").filter(row=>row.day>=start&&row.day<=end&&!known.has(row.id))];
}

function medicationEventChanges(value) {
  const payload=JSON.parse(value);
  return payload.changes??payload;
}

function medicationScheduleSlots(rows,previous,plan,cutover) {
  const active=previous.filter(row=>row.start<=plan.start).sort((a,b)=>a.start.localeCompare(b.start)||a.revision-b.revision).at(-1);
  if(!active)return {};
  const old=Object.fromEntries(active.times.map(timing=>[timing.time,active.slots?.[timing.time]??{time:timing.time,revision:active.revision}]));
  const slots=Object.fromEntries(plan.times.filter(row=>old[row.time]).map(row=>[row.time,old[row.time]]));
  const unassignedFrom=new Set(Object.keys(old).filter(time=>!slots[time]));
  const unassignedTo=new Set(plan.times.filter(row=>!slots[row.time]).map(row=>row.time));
  for(const {from,to} of plan.replacements??[]) {
    check(unassignedFrom.has(from)&&unassignedTo.has(to),"Wskaż różne istniejące terminy źródłowe i nowe godziny.");
    check(!cutover || to>cutover || plan.accept_elapsed_replacements,
      "Docelowa godzina już minęła. Potwierdź zmianę od następnego dnia bez dopisywania dawki dzisiaj.");
    slots[to]=old[from];unassignedFrom.delete(from);unassignedTo.delete(to);
  }
  if(unassignedTo.size && unassignedFrom.size && plan.status!=="ended" && plan.status!=="suspended") {
    const detected=[...rows.values()].some(row=>row.kind==="intake" && row.value.day>=plan.start &&
      [...unassignedFrom].some(time=>{
        const slot=old[time];
        return row.id===[active.id,slot.revision,row.value.day,slot.time].join(".");
      }));
    check(!detected && !cutover || plan.accept_new_times,
      "Rozstrzygnij przesunięcie terminu albo potwierdź, że dodajesz nową dawkę.");
  }
  return slots;
}

function medicationAdherence(at,relatedAt,relation,interval=0) {
  if(!relation || relation==="independent")return "not_applicable";
  if(!at||!relatedAt||relation==="unknown"||relation==="fasting")return "unknown";
  const delta=(Date.parse(at)-Date.parse(relatedAt))/60000;
  if(!Number.isFinite(delta))return "unknown";
  if(relation==="during")return delta===0?"compliant":"unknown";
  return (relation==="before"?-delta:delta)>=interval && delta!==0?"compliant":"noncompliant";
}

function medicationInventory(rows,lots,products,today) {
  const through=isoAdd(today,30);
  const expiry=lot=>[lot.expires_on,lot.opened_until].filter(Boolean).sort()[0];
  const available=(lot,day)=>expiry(lot)>=day&&(!lot.bought_on||lot.bought_on<=day);
  const planned=medicationOccurrences(rows,today,through).filter(row=>row.status==="planned"&&row.scheduled_at);
  const totals=products.filter(item=>!item.archived).map(item=>{
    const all=lots.filter(lot=>lot.medication_id===item.id),usable=all.filter(lot=>available(lot,today));
    const units=usable.reduce((n,lot)=>n+lot.units,0);
    const minimum=Math.max(0,...all.map(lot=>lot.minimum??0));
    const schedule=planned.filter(row=>row.medication.id===item.id).sort((a,b)=>a.scheduled_at.localeCompare(b.scheduled_at));
    let first_shortage=null;
    const supply=all.map(lot=>({...lot})).sort((a,b)=>expiry(a).localeCompare(expiry(b))||a.id.localeCompare(b.id));
    for(const row of schedule) {
      let missing=row.amount;
      for(const lot of supply.filter(lot=>available(lot,row.day))) {
        const used=Math.min(lot.units,missing);
        lot.units-=used;missing-=used;
        if(missing<1e-8)break;
      }
      if(missing>=1e-8) {first_shortage=row.day;break;}
    }
    return {medication_id:item.id,units,minimum,low:units<minimum,first_shortage,projected_through:schedule.at(-1)?.day??null};
  });
  return {lots,totals,horizon_days:30,expiring:lots.filter(lot=>lot.units>0&&available(lot,today)&&expiry(lot)<=through)
    .map(lot=>({id:lot.id,on:expiry(lot)}))};
}

function medicationStockChanges(lots,previous,entry,day) {
  const state=new Map(lots.map(lot=>[lot.id,{...lot}]));
  for(const item of previous?.settlement??[]) {
    const lot=state.get(item.id);
    check(lot,"Nie można skorygować dawki bez jej partii.");
    lot.units+=item.units;
  }
  let remaining=entry.amount;
  const settlement=[];
  if(["taken","taken_late"].includes(entry.status)) {
    const expiry=lot=>[lot.expires_on,lot.opened_until].filter(Boolean).sort()[0];
    const eligible=[...state.values()].filter(lot=>lot.medication_id===entry.medication.id &&
      expiry(lot)>=day && (!lot.bought_on || lot.bought_on<=day) && lot.units>0)
      .sort((a,b)=>expiry(a).localeCompare(expiry(b))||a.id.localeCompare(b.id));
    for(const lot of eligible) {
      const units=Math.min(lot.units,remaining);
      lot.units-=units;
      remaining-=units;
      if(units)settlement.push({id:lot.id,units});
      if(!remaining)break;
    }
  }
  return {settlement,unsettled:["taken","taken_late"].includes(entry.status)?remaining:0,
    lots:[...state.values()].filter(lot=>lots.find(original=>original.id===lot.id).units!==lot.units)};
}

async function medicationCall(db,user,name,args,source="mcp") {
  try {return await medicationOperation(db,user,name,args,source);}
  catch(error) {
    if(error instanceof RequestError) throw error;
    throw new RequestError("Nie udało się odczytać prywatnego rejestru leków.",503);
  }
}

async function medicationOperation(db,user,name,args,source) {
  const tool=medicationTools.find(item=>item.name===name);
  check(tool,"Nieznana operacja rejestru leków.");
  validateShape(args,tool.inputSchema,name);
  const {revision,rows}=await medicationState(db,user),today=hydrationToday();
  const get=(kind,id)=>rows.get(kind+":"+id)?.value;
  const list=kind=>[...rows.values()].filter(row=>row.kind===kind).map(row=>row.value);
  const settings=get("settings","settings")??{mcp_enabled:false,reminders:false,disclose_on_lock_screen:false,rules:[]};
  if(source==="mcp" && (!settings.mcp_enabled || name==="update_medication_settings" && Object.hasOwn(args.settings,"mcp_enabled")))
    throw new RequestError("Dostęp do rejestru leków konfiguruje się w aplikacji.",403);
  const start=args.start??today,end=args.end??start;
  check(start<=end && end<=isoAdd(start,90),"Zakres może obejmować do 91 dni.");
  if(name==="get_medication_settings") return {revision,settings};
  if(name==="list_medications") return {revision,medications:list("product")};
  if(name==="get_medication_stock")return {revision,...medicationInventory(rows,list("stock"),list("product"),today)};
  if(name==="get_medication_history") {
    const limit=args.limit??30,offset=args.offset??0;
    if(args.history_type==="operations" || args.history_type===undefined && !args.start && !args.end && !args.status && !args.medication_id) {
      const conditions=["user_id=?"], values=[user];
      if(args.start || args.end) {
        conditions.push("json_extract(changes,'$.day') BETWEEN ? AND ?");
        values.push(start,end);
      }
      if(args.medication_id || args.status) {
        const match=[], prefix="json_extract(change.value,";
        if(args.medication_id) {
          match.push("COALESCE("+prefix+"'$.after.medication.id'),"+prefix+"'$.after.medication_id'),"+
            prefix+"'$.before.medication.id'),"+prefix+"'$.before.medication_id'),CASE WHEN "+prefix+"'$.kind')='product' THEN "+
            prefix+"'$.id') END)=?");
          values.push(args.medication_id);
        }
        if(args.status) {
          match.push("COALESCE("+prefix+"'$.after.status'),"+prefix+"'$.before.status'))=?");
          values.push(args.status);
        }
        conditions.push("EXISTS (SELECT 1 FROM json_each(CASE WHEN json_type(changes)='array' THEN changes ELSE json_extract(changes,'$.changes') END) AS change WHERE "+match.join(" AND ")+")");
      }
      const {results}=await db.prepare("SELECT id,revision,changes,undone FROM nutrichef_medications_events WHERE "+conditions.join(" AND ")+
        " ORDER BY revision DESC LIMIT ? OFFSET ?").bind(...values,limit+1,offset).all();
      return {revision,events:results.slice(0,limit).map(row=>{
        const payload=JSON.parse(row.changes);
        return {...row,at:payload.at??null,changes:payload.changes??payload};
      }),next_offset:results.length>limit?offset+limit:null};
    }
    const byId=new Map([...medicationOccurrences(rows,start,end),...list("intake")].map(row=>[row.id,row]));
    const relevant=[...byId.values()].filter(row=>{
      const day=row.at?hydrationDate(row.at):row.day;
      return day>=start && day<=end && (!args.medication_id||row.medication.id===args.medication_id) &&
        (!args.status||row.status===args.status);
    }).sort((a,b)=>(b.at??b.scheduled_at??b.scheduled_local??b.day).localeCompare(a.at??a.scheduled_at??a.scheduled_local??a.day)
      ||a.id.localeCompare(b.id));
    return {revision,entries:relevant.slice(offset,offset+limit),next_offset:relevant.length>offset+limit?offset+limit:null};
  }
  if(name==="get_medication_schedule" || name==="get_medication_report") {
    const occurrences=medicationOccurrences(rows,start,end);
    if(name==="get_medication_schedule") {
      const hour=hydrationClock.format(new Date()).slice(-5),from=settings.quiet_from,to=settings.quiet_until;
      const quiet=from&&to&&(from<to?hour>=from&&hour<to:from!==to&&(hour>=from||hour<to));
      const inventory=medicationInventory(rows,list("stock"),list("product"),today);
      const next=medicationOccurrences(rows,today,isoAdd(today,30))
        .filter(row=>row.status==="planned"&&row.scheduled_at).sort((a,b)=>a.scheduled_at.localeCompare(b.scheduled_at))[0]??null;
      const due=occurrences.filter(row=>row.day===today&&row.status==="unconfirmed")
        .map(row=>({id:row.id,message:"Sprawdź niepotwierdzone pozycje w organizerze."}));
      const notices=[...due,...inventory.totals.filter(row=>row.low).map(row=>({id:"low:"+row.medication_id,message:"Sprawdź niski zapas w apteczce."})),
        ...inventory.expiring.map(row=>({id:"expiry:"+row.id,message:"Sprawdź zbliżającą się ważność partii."}))];
      if(next?.day===today)notices.push({id:"upcoming:"+next.id,message:"Zbliża się zaplanowany termin."});
      if(settings.refill_on&&settings.refill_on<=today)notices.push({id:"refill:"+settings.refill_on,message:"Sprawdź zapisany termin uzupełnienia zapasu lub recepty."});
      const reminders=!settings.reminders||quiet?[]:[...new Map(notices.map(row=>[row.id,row])).values()];
      const schedules=list("schedule");
      const effective_as_needed=medicationEffectivePRN(schedules,id=>get("product",id),
        hydrationClock.format(new Date()).replace(" ","T"));
      return {revision,schedules,effective_as_needed,occurrences,reminders,next,inventory:{low:inventory.totals.filter(row=>row.low),expiring:inventory.expiring}};

    }
    const due=occurrences.filter(row=>row.scheduled_local && row.status!=="cancelled" &&
      (row.scheduled_at ? Date.parse(row.scheduled_at)<=Date.now() : row.day<today));
    const taken=due.filter(row=>["taken","taken_late"].includes(row.status)).length;
    return {revision,occurrences,confirmed:taken,due:due.length,regularity:due.length?taken/due.length:null};
  }
  if(name==="check_medication_interactions") {
    const selected=[...new Set(args.medication_ids)].map(id=>get("product",id));
    check(selected.every(Boolean),"Nieznany preparat.");
    const normalize=name=>name.normalize("NFKC").trim().toLocaleLowerCase("pl");
    const ingredients=selected.flatMap(item=>[...new Set(item.ingredients.map(part=>normalize(part.name)))]);
    const duplicates=[...new Set(ingredients.filter((part,i)=>ingredients.indexOf(part)!==i))];
    const rules=(settings.rules??[]).filter(rule=>args.medication_ids.includes(rule.medication_id) &&
      (!rule.related_medication_id || args.medication_ids.includes(rule.related_medication_id)))
      .map(rule=>({...rule,verification:rule.source&&rule.verified_on&&rule.verified_on<=today?"source-recorded":"unverified"}));
    return {revision,duplicates,rules,safety_status:"unverified"};
  }

  const key=args.idempotency_key, request=await recoveryDigest(recoveryBytes(canonicalBackup([name,args])));
  const replay=async()=>{
    const event=await db.prepare("SELECT request,revision FROM nutrichef_medications_events WHERE user_id=? AND id=?").bind(user,key).first();
    if(!event)return null;
    check(event.request===request,"Klucz operacji jest już używany.");
    return {revision:event.revision,event_id:key,replayed:true};
  };
  const existing=await replay();
  if(existing)return existing;
  requireRevision({revision},args.expected_revision);
  const changes=new Map();
  const set=(kind,id,after)=>{
    const mapKey=kind+":"+id;
    const before=changes.has(mapKey)?changes.get(mapKey).before:get(kind,id)??null;
    changes.set(mapKey,{kind,id,before,after});
    if(after)rows.set(mapKey,{kind,id,value:after});else rows.delete(mapKey);
  };
  let undo=null;
  if(name==="write_medication") {
    const id=args.id??crypto.randomUUID();
    check(!args.id || get("product",id),"Nieznany preparat.");
    check(!get("product",id) || get("product",id).unit===args.medication.unit,"Jednostka istniejącego preparatu jest stała.");
    const previous=get("product",id);
    const archivedLocal=args.medication.archived?(previous?.archived_local??hydrationClock.format(new Date()).replace(" ","T")):null;
    const archivePeriods=[...(previous?.archive_periods??[])];
    if(previous?.archived_local && !archivedLocal) {
      archivePeriods.push({from:previous.archived_local,until:hydrationClock.format(new Date()).replace(" ","T")});
    }
    set("product",id,{...args.medication,id,archived_local:archivedLocal,
      ...(archivePeriods.length?{archive_periods:archivePeriods}:{})});
  } else if(name==="write_medication_schedule") {
    const plan=args.schedule,medication=get("product",plan.medication_id),id=args.id??crypto.randomUUID();
    const previous=list("schedule").filter(row=>row.id===id);
    check(medication && (!args.id || previous.some(row=>row.medication.id===medication.id)),"Nieznany preparat lub harmonogram.");
    check(plan.start>=today && (!plan.end||plan.end>=plan.start),"Nowa wersja wymaga bieżącej lub przyszłej daty.");
    check(plan.mode==="as_needed"?plan.times.length===0:plan.times.length>0,"Uzupełnij wyłącznie terminy zaplanowanego dawkowania.");
    check(new Set(plan.times.map(time=>time.time)).size===plan.times.length,"Godziny nie mogą się powtarzać.");
    for(const time of plan.times)check(time.interval_minutes===undefined || ["before","after"].includes(time.meal_relation),"Odstęp wymaga relacji przed lub po posiłku.");
    const cutover=previous.length && plan.start===today ? hydrationClock.format(new Date()).slice(-5) : null;
    const slots=medicationScheduleSlots(rows,previous,plan,cutover);
    const {replacements,accept_new_times,accept_elapsed_replacements,...record}=plan;
    set("schedule",id+"."+(revision+1),{status:"active",...record,id,revision:revision+1,medication,cutover,cutover_inclusive:false,slots});
  } else if(name==="write_medication_stock") {
    const lot=args.lot,id=args.id??crypto.randomUUID(),old=get("stock",id);
    check(get("product",lot.medication_id) && (!args.id||old?.medication_id===lot.medication_id),"Nieznana partia lub preparat.");
    check(!lot.opened_until || lot.opened_on && lot.opened_until>=lot.opened_on,"Nieprawidłowa ważność po otwarciu.");
    set("stock",id,{...lot,id});
  } else if(name==="update_medication_settings") {
    set("settings","settings",{...settings,...args.settings});
  } else if(name==="undo_medication_change") {
    const event=await db.prepare("SELECT revision,changes,undone FROM nutrichef_medications_events WHERE user_id=? AND id=?")
      .bind(user,args.event_id).first();
    check(event && !event.undone && event.revision===revision,"Można cofnąć ostatnią aktywną operację.");
    for(const change of medicationEventChanges(event.changes))set(change.kind,change.id,change.before);
    undo=args.event_id;
  } else {
    const update=name==="update_medication_intake", entries=update?[args.entry]:args.entries;
    for(const input of entries) {
      const prior=get("intake",input.occurrence_id);
      check(update ? args.id===input.occurrence_id && prior : !prior,"Wpis już istnieje lub nie można go skorygować.");
      const parts=input.occurrence_id.split("."),day=prior?.day??parts.at(-2);
      const planned=/^20\d\d-\d\d-\d\d$/.test(day??"") && medicationOccurrences(rows,day,day).find(row=>row.id===input.occurrence_id);
      const at=input.at?hydrationInstant(input.at):null;
      const currentLocal=hydrationClock.format(new Date()).replace(" ","T");
      const schedules=list("schedule"),productFor=id=>get("product",id);
      const asNeeded=input.occurrence_id.startsWith("prn-") && at && hydrationDate(at)===today &&
        medicationEffectivePRN(schedules,productFor,currentLocal).some(row=>row.medication.id===input.medication_id) &&
        medicationEffectivePRN(schedules,productFor,hydrationClock.format(new Date(at)).replace(" ","T"))
          .find(row=>row.medication.id===input.medication_id);
      const medication=prior?.medication??planned?.medication??asNeeded?.medication;
      check(medication?.id===input.medication_id && (prior||planned||asNeeded),"Nieznane lub nieaktywne wystąpienie albo preparat.");
      const taken=["taken","taken_late"].includes(input.status);
      check(!taken || at && Date.parse(at)<=Date.now() && input.amount!==undefined && input.unit===medication.unit,
        "Potwierdzenie wymaga rzeczywistego czasu, ilości i jednostki preparatu.");
      const meal=Object.hasOwn(input,"meal")?input.meal:prior?.meal;
      const beverageId=Object.hasOwn(input,"beverage_id")?input.beverage_id:prior?.beverage_id;
      const sameMeal=meal?.day===prior?.meal?.day&&meal?.slot===prior?.meal?.slot;
      const mealAt=Object.hasOwn(input,"meal_actual_at")?(input.meal_actual_at?hydrationInstant(input.meal_actual_at):null):
        meal&&sameMeal?prior?.meal_actual_at??null:null;
      check(!mealAt||meal&&hydrationDate(mealAt)===meal.day&&Date.parse(mealAt)<=Date.now(),"Rzeczywisty czas posiłku musi odpowiadać wskazanemu dniu.");
      let beverageAt=beverageId?prior?.beverage_actual_at??null:null;
      if(input.meal) {
        const date=new Date(input.meal.day+"T12:00:00Z");
        const weekday=(date.getUTCDay()+6)%7,week=isoAdd(input.meal.day,-weekday);
        const plan=await db.prepare("SELECT state FROM nutrichef_weeks WHERE user_id=? AND week=?").bind(user,week).first();
        const mealState=plan && JSON.parse(plan.state).days?.[weekday]?.[input.meal.slot];
        check(mealState,"Nie znaleziono wskazanego posiłku na tym koncie.");
      }
      if(input.beverage_id) {
        const drink=await hydrationRead(db,user,"entry",input.beverage_id);
        check(drink,"Nie znaleziono wpisu napoju na tym koncie.");
        beverageAt=drink.status==="drunk"&&drink.at&&Date.parse(drink.at)<=Date.now()?drink.at:null;
      }
      if(input.beverage_actual_at===null)beverageAt=null;
      const entry={id:input.occurrence_id,day:prior?.day??planned?.day??hydrationDate(at),medication,
        scheduled_local:prior?.scheduled_local??planned?.scheduled_local??null,
        scheduled_at:prior?.scheduled_at??planned?.scheduled_at??null,timing:prior?.timing??planned?.timing??null,
        ...(meal?{meal}:{}),...(beverageId?{beverage_id:beverageId}:{}),
        status:input.status,at:taken?at:null,amount:taken?input.amount:null,unit:medication.unit,notes:input.notes??prior?.notes??""};
      entry.planned_amount=prior?.planned_amount??planned?.timing?.amount??null;
      entry.meal_actual_at=mealAt;
      entry.beverage_actual_at=beverageAt;
      entry.adherence={
        meal:medicationAdherence(entry.at,mealAt,entry.timing?.meal_relation,entry.timing?.interval_minutes),
        beverage:medicationAdherence(entry.at,beverageAt,entry.timing?.beverage_relation,entry.timing?.beverage_interval_minutes)
      };
      const {lots,settlement,unsettled}=medicationStockChanges(list("stock"),prior,entry,taken?hydrationDate(at):entry.day);
      for(const lot of lots)set("stock",lot.id,lot);
      set("intake",entry.id,{...entry,settlement,unsettled});
    }
  }

  const operations=[db.prepare("SELECT CASE WHEN COALESCE((SELECT revision FROM nutrichef_medications_revision WHERE user_id=?),0)=? THEN 1 ELSE json('stale revision') END").bind(user,revision)];
  for(const {kind,id,after} of changes.values()) {
    operations.push(after?db.prepare("INSERT INTO nutrichef_medications(user_id,kind,id,day,state) VALUES(?,?,?,?,?) ON CONFLICT(user_id,kind,id) DO UPDATE SET day=excluded.day,state=excluded.state")
      .bind(user,kind,id,after.day??after.start??"2000-01-01",JSON.stringify(after)):
      db.prepare("DELETE FROM nutrichef_medications WHERE user_id=? AND kind=? AND id=?").bind(user,kind,id));
  }
  operations.push(db.prepare("INSERT INTO nutrichef_medications_revision(user_id,revision) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision").bind(user,revision+1),
    db.prepare("INSERT INTO nutrichef_medications_events(user_id,id,revision,request,changes) VALUES(?,?,?,?,?)")
      .bind(user,key,revision+1,request,JSON.stringify({day:today,at:new Date().toISOString(),changes:[...changes.values()]})));
  if(undo)operations.push(db.prepare("UPDATE nutrichef_medications_events SET undone=1 WHERE user_id=? AND id=?").bind(user,undo));
  try {await db.batch(operations);}
  catch {
    const prior=await replay();
    if(prior)return prior;
    throw new RequestError("Nie udało się zapisać rejestru. Odśwież widok przed ponowieniem.",409);
  }
  return {revision:revision+1,event_id:key,records:[...changes.values()].map(item=>item.after).filter(Boolean)};
}


async function medicationContext(db,user,args) {
  validateShape(args,schema(medicationRange),"medication_context");
  check(args.start<=args.end && args.end<=isoAdd(args.start,30),"Zakres wyboru obejmuje do 31 dni.");
  const monday=day=>isoAdd(day,-((new Date(day+"T12:00:00Z").getUTCDay()+6)%7));
  const {results}=await db.prepare("SELECT week,state FROM nutrichef_weeks WHERE user_id=? AND week BETWEEN ? AND ? ORDER BY week")
    .bind(user,monday(args.start),monday(args.end)).all();
  const meals=[];
  for(const row of results)for(const [index,slots] of Object.entries(JSON.parse(row.state).days??{})) {
    const day=isoAdd(row.week,Number(index));
    if(day<args.start||day>args.end)continue;
    for(const [slot,meal] of Object.entries(slots))if(meal&&!meal.skipped)meals.push({day,slot:Number(slot),name:meal.name});
  }
  const drinks=(await hydrationRows(db,user,"entry",args.start,args.end)).filter(row=>row.status==="drunk")
    .map(row=>({id:row.id,at:row.at,name:row.snapshot?.name??row.name??"Napój"}));
  return {meals,drinks};
}
