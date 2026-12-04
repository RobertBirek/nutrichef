import { h } from "./views.js";
import { isoAdd } from "./domain.js";

const actions=["Dzisiaj","Harmonogram","Preparaty","Apteczka","Historia","Interakcje","Ustawienia"];
const categories={prescription:"Na receptę",otc:"Bez recepty",supplement:"Suplement",vitamin:"Witamina",mineral:"Minerał",other:"Inne"};
const forms={tablet:"Tabletka",capsule:"Kapsułka",drops:"Krople",liquid:"Płyn",powder:"Proszek",sachet:"Saszetka",other:"Inna"};
const units={tablet:"tabletka",capsule:"kapsułka",drop:"kropla",ml:"ml",g:"g",sachet:"saszetka",unit:"jednostka"};
const statuses={planned:"Zaplanowana",taken:"Przyjęta",taken_late:"Przyjęta później",skipped:"Pominięta",
  unconfirmed:"Niepotwierdzona",cancelled:"Anulowana"};
const select=(name,values,selected)=>'<select name="'+name+'" required>'+Object.entries(values).map(([v,label])=>'<option value="'+h(v)+'"'+(v===selected?' selected':'')+'>'+h(label)+'</option>').join("")+'</select>';
const field=(label,content)=>'<label>'+label+content+'</label>';
const num=(name,min="0.001",value="")=>'<input type="number" step="0.001" min="'+min+'" name="'+name+'" value="'+h(value)+'" required>';
const date=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short"}).format(new Date());

const displayTime=value=>value?new Intl.DateTimeFormat("pl-PL",{timeZone:"Europe/Warsaw",dateStyle:"short",timeStyle:"short"}).format(new Date(value)):"—";
const adherenceLabels={compliant:"Zgodne",noncompliant:"Niezgodne",unknown:"Nieustalone",not_applicable:"Nie dotyczy"};
const localInput=value=>value?new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",dateStyle:"short",timeStyle:"short"}).format(new Date(value)).replace(" ","T"):"";
const inputTime=(name,value)=>'<input name="'+name+'" type="datetime-local" value="'+h(localInput(value))+'">';
function actualInstant(value,offset) {
  if(!value)return undefined;
  const local=value.slice(0,16), nominal=Date.parse(local+"Z");
  const matches=(offset?[Number(offset)]:[2,1]).map(offset=>new Date(nominal-offset*3600000)).filter(date=>localInput(date)===local);
  if(matches.length!==1)throw Error("Wybierz jednoznaczny czas lokalny.");
  return matches[0].toISOString();
}
export function mountMedications(request) {
  const call=(tool,args={})=>request("/api/medications","POST",{tool,args});
  let tab="Dzisiaj", productEdit=null, scheduleEdit=null, lotEdit=null, intakeEdit=null, historyFilter={};
  const mutate=(tool,revision,args)=>call(tool,{...args,expected_revision:revision,idempotency_key:crypto.randomUUID()});
  const message="Sprawdź dane i odśwież widok przed ponowieniem.";
  async function render() {
    const node=document.getElementById("medication-screen");
    if(!node)return;
    const target=tab;
    node.querySelector("[data-medication-status]")?.remove();
    const [catalog,schedule]=await Promise.all([call("list_medications"),call("get_medication_schedule")]);
    if(!node.isConnected || target!==tab)return;
    node.innerHTML='<nav class="card filters" aria-label="Leki i suplementy">'+actions.map(name=>
      '<button type="button" class="button '+(tab===name?'primary':'')+'" data-med-tab="'+name+'">'+name+'</button>').join("")+'</nav><div data-medication-status role="status"></div><section class="card" data-med-content></section>';
    node.querySelectorAll("[data-med-tab]").forEach(button=>button.onclick=()=>{tab=button.dataset.medTab;void render().catch(showError);});
    const content=node.querySelector("[data-med-content]");
    const products=Object.fromEntries(catalog.medications.filter(item=>!item.archived).map(item=>[item.id,item.name]));
    const productField=field("Preparat",select("medication_id",products));
    const status=node.querySelector("[data-medication-status]");
    let context={meals:[],drinks:[]};
    if(tab==="Dzisiaj" || tab==="Historia") {
      const end=historyFilter.end&&historyFilter.end<date()?historyFilter.end:date();
      context=await request("/api/medications/context","POST",{start:isoAdd(end,-30),end});
    }
    const links=(suffix,row={})=>field("Posiłek",select("meal-"+suffix,{"":"—",
      ...(row.meal?{[row.meal.day+"."+row.meal.slot]:"Zapisany posiłek · "+row.meal.day}:{}),...Object.fromEntries(context.meals.map(meal=>[
      meal.day+"."+meal.slot,meal.day+" · "+meal.name]))},row.meal?row.meal.day+"."+row.meal.slot:"").replace(" required",""))+
      field("Rzeczywisty czas posiłku",inputTime("meal-time-"+suffix,row.meal_actual_at))+
      field("Napój",select("drink-"+suffix,{"":"—",...(row.beverage_id?{[row.beverage_id]:"Zapisany napój"}:{}),...Object.fromEntries(context.drinks.map(drink=>[drink.id,displayTime(drink.at)+" · "+drink.name]))},
        row.beverage_id??"").replace(" required",""))+
      (row.beverage_id?'<label><input type="checkbox" name="clear-drink-time-'+suffix+'"> Usuń zapisany czas napoju</label>':"");
    function intakeValues(data,suffix,row) {
      const [mealDay,slot]=String(data.get("meal-"+suffix)??"").split(".");
      const drink=data.get("drink-"+suffix);
      const mealTime=data.get("meal-time-"+suffix);
      const oldMeal=row.meal?row.meal.day+"."+row.meal.slot:"";
      const mealChanged=(data.get("meal-"+suffix)??"")!==oldMeal;
      const drinkChanged=(drink??"")!==(row.beverage_id??"");
      const picked=data.get("status-"+suffix);
      const actual=data.get("at-"+suffix),offset=data.get("offset-"+suffix);
      const at=["taken","taken_late"].includes(picked)?
        (!offset&&row.at&&actual===localInput(row.at)?row.at:actualInstant(actual,offset)):undefined;
      const timeEdited=mealDay&&(mealTime??"")!==localInput(row.meal_actual_at);
      return {occurrence_id:row.id,medication_id:row.medication.id,status:picked,...(at?{amount:Number(data.get("amount-"+suffix))}:{}),
        unit:row.unit,notes:String(data.get("notes-"+suffix)??""),...(at?{at}:{}),
        ...(mealChanged?{meal:mealDay?{day:mealDay,slot:Number(slot)}:null}:{}),
        ...(timeEdited?{meal_actual_at:actualInstant(mealTime)??null}:{}),
        ...(drinkChanged?{beverage_id:drink||null}:{}),
        ...(data.has("clear-drink-time-"+suffix)?{beverage_actual_at:null}:{})};
    }
    const intakeFields=(suffix,row)=>field("Ilość ("+h(units[row.unit]??row.unit)+")",num("amount-"+suffix,"0.001",row.amount??row.planned_amount).replace(" required",""))+
      field("Status",select("status-"+suffix,{taken:"Przyjęta",taken_late:"Przyjęta później",skipped:"Pominięta",
        cancelled:"Anulowana",unconfirmed:"Niepotwierdzona"},Object.hasOwn(row,"settlement")?row.status:undefined))+
      field("Rzeczywisty czas przyjęcia",inputTime("at-"+suffix,row.at))+
      field("Strefa dla powtórzonej godziny",select("offset-"+suffix,{"":"Automatycznie","2":"UTC+02:00","1":"UTC+01:00"}).replace(" required",""))+
      field("Notatki",'<input name="notes-'+suffix+'" maxlength="1000" value="'+h(row.notes)+'">')+links(suffix,row);

    function form(markup,onSubmit) {
      content.insertAdjacentHTML("beforeend",'<form class="stack">'+markup+'<button class="button primary">Zapisz</button></form>');
      const element=content.querySelector("form:last-of-type");
      element.onsubmit=async event=>{
        event.preventDefault();
        const submit=element.querySelector('button');
        submit.disabled=true;
        try {await onSubmit(new FormData(element));await render();}
        catch(error) {status.textContent=error.message||message;}
        finally {submit.disabled=false;}
      };
    }
    const showList=(items,renderRow)=>{content.innerHTML=items.length?'<ul>'+items.map(x=>'<li>'+renderRow(x)+'</li>').join("")+'</ul>':'<p>Brak wpisów.</p>';};
    if(tab==="Dzisiaj") {
      showList(schedule.occurrences,row=>h(row.scheduled_local?.slice(11)??"Doraźnie")+" · "+h(row.medication.name)+" · "+h(statuses[row.status]));
      const pending=schedule.occurrences.filter(row=>["planned","unconfirmed"].includes(row.status));
      if(pending.length)form(pending.map((row,index)=>'<fieldset><legend>'+h(row.medication.name)+" · "+h(row.scheduled_local?.slice(11))+
        '</legend><label><input type="checkbox" name="confirm" value="'+index+'"> Zapisz ten wpis</label>'+
        intakeFields(index,row)+'</fieldset>').join(""),data=>{
          const entries=data.getAll("confirm").map(index=>intakeValues(data,index,pending[Number(index)]));
          return mutate("record_medication_intake",schedule.revision,{entries});
        });
      const prn=Object.fromEntries(schedule.effective_as_needed.map(row=>[row.medication.id,products[row.medication.id]]));
      if(Object.keys(prn).length)form('<h3>Przyjęcie doraźne</h3>'+field("Preparat",select("medication_id",prn))+
        field("Rzeczywista ilość w jednostce preparatu",num("amount"))+field("Rzeczywisty czas przyjęcia",inputTime("at")),data=>{
          const item=catalog.medications.find(item=>item.id===data.get("medication_id"));
          return mutate("record_medication_intake",schedule.revision,{entries:[{occurrence_id:"prn-"+crypto.randomUUID(),
            medication_id:item.id,status:"taken",amount:Number(data.get("amount")),unit:item.unit,at:actualInstant(data.get("at"))}]});
        });
      for(const reminder of schedule.reminders??[])content.insertAdjacentHTML("beforeend","<p>"+h(reminder.message)+"</p>");
    } else if(tab==="Preparaty") {
      showList(catalog.medications,item=>h(item.name)+" · "+h(categories[item.category])+
        '<button type="button" class="button" data-edit-product="'+h(item.id)+'">Edytuj</button>');
      content.querySelectorAll("[data-edit-product]").forEach(b=>b.onclick=()=>{productEdit=b.dataset.editProduct;void render().catch(showError);});
      const item=catalog.medications.find(item=>item.id===productEdit)??{};
      const input=(key,kind="text")=>'<input type="'+kind+'" name="'+key+'" value="'+h(item[key]??"")+'">';
      form(field("Nazwa",input("name"))+field("Kategoria",select("category",categories,item.category))+
        field("Producent",input("manufacturer"))+field("Postać",select("form",forms,item.form))+
        field("Jednostka dawkowania",select("unit",units,item.unit))+field("Wielkość opakowania",num("package_size","0.001",item.package_size))+
        field("Kod EAN",input("ean"))+field("Substancje czynne i moc (nazwa | liczba | jednostka, po jednej na wiersz)",
          '<textarea name="ingredients" rows="3">'+h(item.ingredients?.map(x=>[x.name,x.strength,x.unit].join(" | ")).join("\n"))+'</textarea>')+
        field("Instrukcja",input("instructions"))+field("Źródło",input("source"))+field("Data weryfikacji",input("verified_on","date"))+
        field("Notatki",input("notes"))+'<label><input type="checkbox" name="archived" '+(item.archived?'checked':'')+'> Zarchiwizowany</label>',async data=>{
        const values=Object.fromEntries([...data].filter(([,v])=>v!==""));
        delete values.archived;
        await mutate("write_medication",catalog.revision,{...(item.id?{id:item.id}:{}),medication:{...values,
          archived:data.has("archived"),package_size:Number(data.get("package_size")),
          ingredients:String(data.get("ingredients")).split("\n").filter(x=>x.trim()).map(line=>{
            const [name,strength,unit]=line.split("|").map(x=>x.trim());
            return {name,strength:Number(strength),unit};
          })}});
        productEdit=null;
      });
    } else if(tab==="Harmonogram") {
      const current=[...new Map([...schedule.schedules].sort((a,b)=>a.revision-b.revision).map(item=>[item.id,item])).values()];
      showList(current,item=>h(item.start)+" · "+h(item.medication.name)+" · "+h(item.times.map(time=>time.time).join(", "))+
        '<button type="button" class="button" data-edit-schedule="'+h(item.id)+'">Edytuj</button>');
      content.querySelectorAll("[data-edit-schedule]").forEach(b=>b.onclick=()=>{scheduleEdit=b.dataset.editSchedule;void render().catch(showError);});
      const plan=current.find(item=>item.id===scheduleEdit)??{};
      if(Object.keys(products).length)form(field("Preparat",select("medication_id",products,plan.medication_id))+
        field("Początek wersji",'<input name="start" type="date" required value="'+date()+'">')+
        field("Koniec",'<input name="end" type="date" value="'+h(plan.end)+'">')+
        field("Terminy po jednym na wiersz (godzina | ilość | relacja posiłku | min | relacja napoju | min)",'<textarea name="times" rows="3">'+
          h(plan.times?.map(t=>[t.time,t.amount,t.meal_relation??"unknown",t.interval_minutes??"",t.beverage_relation??"",t.beverage_interval_minutes??""].join(" | ")).join("\n"))+'</textarea>')+
        field("Dni tygodnia (1=poniedziałek, 7=niedziela)",'<input name="weekdays" value="'+h(plan.weekdays?.join(","))+'">')+
        field("Cykl co ile dni",'<input type="number" min="1" name="repeat_days" value="'+h(plan.repeat_days??1)+'">')+
        (plan.id?field("Przesunięcia: poprzednia godzina | nowa godzina, po jednym na wiersz",'<textarea name="replacements" rows="2"></textarea>')+
          '<label><input type="checkbox" name="accept_new_times"> Niesparowane nowe terminy to dodatkowe dawki</label>'+
          '<label><input type="checkbox" name="accept_elapsed_replacements"> Minione przesunięcia od następnego dnia</label>':"")+
        field("Tryb",select("mode",{scheduled:"Planowy",as_needed:"Doraźny"},plan.mode))+
        field("Stan",select("status",{active:"Aktywny",suspended:"Zawieszony",ended:"Zakończony"},plan.status)),async data=>{
        await mutate("write_medication_schedule",schedule.revision,{...(plan.id?{id:plan.id}:{}),schedule:{medication_id:data.get("medication_id"),start:data.get("start"),
          ...(data.get("end")?{end:data.get("end")}:{ }),mode:data.get("mode"),status:data.get("status"),
          ...(plan.id?{accept_new_times:data.has("accept_new_times"),accept_elapsed_replacements:data.has("accept_elapsed_replacements"),replacements:String(data.get("replacements")??"").split("\n").filter(x=>x.trim()).map(line=>{
            const [from,to]=line.split("|").map(x=>x.trim());return {from,to};
          })}:{}),
          repeat_days:Number(data.get("repeat_days")||1),weekdays:String(data.get("weekdays")).split(",").filter(x=>x.trim()).map(Number),
          times:data.get("mode")==="as_needed"?[]:String(data.get("times")).split("\n").filter(x=>x.trim()).map(line=>{
            const [time,amount,meal_relation,interval,beverage_relation,beverageInterval]=line.split("|").map(x=>x.trim());
            return {time,amount:Number(amount),meal_relation:meal_relation||"unknown",...(interval?{interval_minutes:Number(interval)}:{}),
              ...(beverage_relation?{beverage_relation}:{}),...(beverageInterval?{beverage_interval_minutes:Number(beverageInterval)}:{})};
          })}});
        scheduleEdit=null;
      });
    } else if(tab==="Apteczka") {
      const inventory=await call("get_medication_stock");
      const catalogById=Object.fromEntries(catalog.medications.map(item=>[item.id,item]));
      showList(inventory.lots,lot=>h(catalogById[lot.medication_id]?.name??"Preparat archiwalny")+" · "+h(lot.units)+" "+
        h(units[catalogById[lot.medication_id]?.unit])+" · ważność "+h(lot.expires_on)+
        ' <button type="button" class="button" data-edit-lot="'+h(lot.id)+'">Edytuj partię</button>');
      content.querySelectorAll("[data-edit-lot]").forEach(b=>b.onclick=()=>{lotEdit=b.dataset.editLot;void render().catch(showError);});
      content.insertAdjacentHTML("beforeend","<p>Horyzont prognozy: "+h(inventory.horizon_days)+" dni. Brak wskazanego niedoboru dotyczy wyłącznie zaplanowanych terminów.</p>");
      for(const row of inventory.totals)if(row.low || row.first_shortage)content.insertAdjacentHTML("beforeend","<p>"+h(products[row.medication_id])+" · "+(row.low?"Niski zapas. ":"")+h(row.first_shortage??"")+"</p>");
      for(const row of inventory.expiring)content.insertAdjacentHTML("beforeend","<p>Partia traci ważność "+h(row.on)+"</p>");
      const lot=inventory.lots.find(row=>row.id===lotEdit)??{};
      const input=(key,type="text",extra="")=>'<input type="'+type+'" name="'+key+'" value="'+h(lot[key])+'" '+extra+'>';
      const allowedProducts=lot.id?{[lot.medication_id]:catalogById[lot.medication_id]?.name??"Preparat"}:products;
      if(Object.keys(allowedProducts).length)form(field("Preparat",select("medication_id",allowedProducts,lot.medication_id))+
        field("Numer partii",input("batch"))+field("Opakowania",input("packages","number",'min="0" step="0.001"'))+
        field("Liczba jednostek",input("units","number",'min="0" step="0.001" required'))+field("Data zakupu",input("bought_on","date"))+
        field("Termin ważności",input("expires_on","date","required"))+field("Data otwarcia",input("opened_on","date"))+
        field("Ważność po otwarciu",input("opened_until","date"))+field("Koszt",input("cost","number",'min="0" step="0.01"'))+
        field("Minimalny zapas",input("minimum","number",'min="0" step="0.001"')),async data=>{
        const values=Object.fromEntries([...data].filter(([,v])=>v!=="").map(([key,v])=>
          [key,["packages","units","cost","minimum"].includes(key)?Number(v):v]));
        await mutate("write_medication_stock",inventory.revision,{...(lot.id?{id:lot.id}:{}),lot:values});
        lotEdit=null;
      });
    } else if(tab==="Historia") {
      const range={start:isoAdd(date(),-7),end:date(),...historyFilter};
      const [history,operations]=await Promise.all([call("get_medication_history",{...range,history_type:"intakes"}),
        call("get_medication_history",{history_type:"operations",limit:1})]);
      showList(history.entries,row=>'<strong>'+h(row.medication.name)+'</strong> · '+h(statuses[row.status])+
        '<br>Plan: '+h(row.scheduled_local??"—")+' · '+h(row.planned_amount??row.timing?.amount??(row.status==="planned"?row.amount:null)??"—")+
        '<br>Wykonanie: '+h(displayTime(row.at))+' · '+h(row.at?row.amount:"—")+' '+h(units[row.unit]??row.unit)+
        '<br>'+h(row.notes??"")+'<br>Rozliczone: '+h(row.settlement?.reduce((sum,item)=>sum+item.units,0)??"—")+
        ' · nierozliczone: '+h(row.unsettled??"—")+
        '<br>Posiłek: '+h(adherenceLabels[row.adherence?.meal]??"Nieustalone")+' · napój: '+h(adherenceLabels[row.adherence?.beverage]??"Nieustalone")+
        ' <button type="button" class="button" data-edit-intake="'+h(row.id)+'">Uzupełnij lub skoryguj</button>');
      content.querySelectorAll("[data-edit-intake]").forEach(b=>b.onclick=()=>{intakeEdit=b.dataset.editIntake;void render().catch(showError);});
      const row=history.entries.find(x=>x.id===intakeEdit);
      if(row)form(intakeFields("edit",row),async data=>{
        const entry=intakeValues(data,"edit",row);
        if(Object.hasOwn(row,"settlement"))await mutate("update_medication_intake",history.revision,{id:row.id,entry});
        else await mutate("record_medication_intake",history.revision,{entries:[entry]});
        intakeEdit=null;
      });
      form(field("Historia od",'<input type="date" name="start" value="'+h(range.start)+'" required>')+
        field("Historia do",'<input type="date" name="end" value="'+h(range.end)+'" required>')+
        field("Preparat",select("medication_id",{"":"Wszystkie",...products},range.medication_id).replace(" required",""))+
        field("Status",select("status",{"":"Wszystkie",...statuses},range.status).replace(" required","")),async data=>{
          historyFilter=Object.fromEntries([...data].filter(([,v])=>v!==""));
          intakeEdit=null;
        });
      if(history.next_offset!==null || range.offset) {
        content.insertAdjacentHTML("beforeend",'<button type="button" data-history-prev>Poprzednia strona</button> <button type="button" data-history-next>Następna strona</button>');
        const previous=content.querySelector("[data-history-prev]"),next=content.querySelector("[data-history-next]");
        previous.disabled=!range.offset;next.disabled=history.next_offset===null;
        previous.onclick=()=>{historyFilter.offset=Math.max(0,(range.offset??0)-30);void render().catch(showError);};
        next.onclick=()=>{historyFilter.offset=history.next_offset;void render().catch(showError);};
      }
      if(operations.events[0]&&!operations.events[0].undone)form("<p>Cofnij ostatnią operację.</p>",()=>
        mutate("undo_medication_change",operations.revision,{event_id:operations.events[0].id}));
    } else if(tab==="Interakcje") {
      content.innerHTML="<p>Ocena niezweryfikowana. Wynik opiera się wyłącznie na zapisanych informacjach.</p>";
      if(Object.keys(products).length) {
        const result=await call("check_medication_interactions",{medication_ids:Object.keys(products).slice(0,30)});
        content.insertAdjacentHTML("beforeend",'<ul>'+result.duplicates.map(x=>'<li>Powtórzona substancja: '+h(x)+'</li>').join("")+
          result.rules.map(x=>'<li>'+h(x.description)+' · '+h(x.source??"Niezweryfikowana")+'</li>').join("")+'</ul>');
        const config=await call("get_medication_settings");
        form(productField+field("Zakres",select("scope",{medication:"Lek",supplement:"Suplement",food:"Żywność",drink:"Napój",caffeine:"Kofeina",timing:"Sposób przyjmowania"}))+
          field("Opis udokumentowanej reguły",'<textarea name="description" required maxlength="1000"></textarea>')+
          field("Źródło",'<input name="source">')+field("Data weryfikacji",'<input name="verified_on" type="date">')+
          field("Istotność",select("severity",{info:"Informacja",caution:"Uwaga",high:"Wysoka"})),data=>
          mutate("update_medication_settings",config.revision,{settings:{rules:[...config.settings.rules,
            Object.fromEntries([...data].filter(([,value])=>value!==""))]}}));
      }
    } else {
      const config=await call("get_medication_settings");
      content.innerHTML="<p>Dostęp MCP jest domyślnie wyłączony.</p>";
      form('<label><input type="checkbox" name="mcp_enabled" '+(config.settings.mcp_enabled?'checked':'')+'> Zezwól MCP na dostęp do rejestru</label>'+
        '<label><input type="checkbox" name="reminders" '+(config.settings.reminders?'checked':'')+'> Przypomnienia w aplikacji</label>'+
        field("Godziny ciszy od",'<input type="time" name="quiet_from" value="'+h(config.settings.quiet_from)+'">')+
        field("Godziny ciszy do",'<input type="time" name="quiet_until" value="'+h(config.settings.quiet_until)+'">')+
        field("Termin uzupełnienia zapasu lub recepty",'<input type="date" name="refill_on" value="'+h(config.settings.refill_on)+'">'),data=>
        mutate("update_medication_settings",config.revision,{settings:{mcp_enabled:data.has("mcp_enabled"),reminders:data.has("reminders"),
          ...(data.get("refill_on")?{refill_on:data.get("refill_on")}:{ }),...(data.get("quiet_from")?{quiet_from:data.get("quiet_from")}:{ }),...(data.get("quiet_until")?{quiet_until:data.get("quiet_until")}:{ })}}));
    }
  }
  function showError() {
    const node=document.getElementById("medication-screen");
    if(node)node.textContent=message;
  }
  async function dashboard() {
    const node=document.getElementById("medication-widget");
    if(!node)return;
    const {occurrences,next,inventory}=await call("get_medication_schedule");
    const count=status=>occurrences.filter(row=>status.includes(row.status)).length;
    if(node.isConnected)node.textContent="Potwierdzone "+count(["taken","taken_late"])+" · zaplanowane "+count(["planned"])+
      " · niepotwierdzone "+count(["unconfirmed"])+(next?" · następna dawka "+displayTime(next.scheduled_at):"")+
      " · niski zapas: "+inventory.low.length+" · wygasające partie: "+inventory.expiring.length;
  }
  return {render:()=>render().catch(showError),dashboard};
}
