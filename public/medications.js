import { h } from "./views.js";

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

export function mountMedications(request) {
  const call=(tool,args={})=>request("/api/medications","POST",{tool,args});
  let tab="Dzisiaj", productEdit=null, scheduleEdit=null;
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
    function form(markup,onSubmit) {
      content.insertAdjacentHTML("beforeend",'<form class="stack">'+markup+'<button class="button primary">Zapisz</button></form>');
      const element=content.querySelector("form:last-of-type");
      element.onsubmit=async event=>{
        event.preventDefault();
        const submit=element.querySelector('button');
        submit.disabled=true;
        try {await onSubmit(new FormData(element));await render();}
        catch {status.textContent=message;}
        finally {submit.disabled=false;}
      };
    }
    const showList=(items,renderRow)=>{content.innerHTML=items.length?'<ul>'+items.map(x=>'<li>'+renderRow(x)+'</li>').join("")+'</ul>':'<p>Brak wpisów.</p>';};
    if(tab==="Dzisiaj") {
      showList(schedule.occurrences,row=>h(row.scheduled_local?.slice(11)??"Doraźnie")+" · "+h(row.medication.name)+" · "+h(statuses[row.status]));
      const pending=schedule.occurrences.filter(row=>["planned","unconfirmed"].includes(row.status));
      if(pending.length)form(pending.map((row,index)=>'<fieldset><legend>'+h(row.medication.name)+" · "+h(row.scheduled_local?.slice(11))+
        '</legend><label><input type="checkbox" name="confirm" value="'+index+'"> Zapisz ten wpis</label>'+
        field("Ilość ("+h(units[row.unit]??row.unit)+")",num("amount-"+index,"0.001",row.amount))+
        field("Status",select("status-"+index,{taken:"Przyjęta",taken_late:"Przyjęta później",skipped:"Pominięta"}))+
        field("Dzień posiłku",'<input type="date" name="meal-day-'+index+'">')+
        field("Pozycja posiłku (1–5)",'<input type="number" min="1" max="5" name="meal-slot-'+index+'">')+
        field("Identyfikator wpisu napoju",'<input name="drink-'+index+'">')+'</fieldset>').join(""),data=>{
          const entries=data.getAll("confirm").map(index=>{
            const row=pending[Number(index)],mealDay=data.get("meal-day-"+index),mealSlot=data.get("meal-slot-"+index),drink=data.get("drink-"+index);
            return {occurrence_id:row.id,medication_id:row.medication.id,status:data.get("status-"+index),
              amount:Number(data.get("amount-"+index)),unit:row.unit,at:new Date().toISOString(),
              ...(mealDay?{meal:{day:mealDay,slot:Number(mealSlot)-1}}:{}),...(drink?{beverage_id:drink}:{})};
          });
          return mutate("record_medication_intake",schedule.revision,{entries});
        });
      const prn=Object.fromEntries(schedule.schedules.filter(item=>item.mode==="as_needed"&&item.status==="active"&&
        item.start<=date()&&(!item.end||item.end>=date())).map(row=>[row.medication.id,row.medication.name]));
      if(Object.keys(prn).length)form('<h3>Przyjęcie doraźne</h3>'+field("Preparat",select("medication_id",prn))+
        field("Rzeczywista ilość w jednostce preparatu",num("amount")),data=>{
          const item=catalog.medications.find(item=>item.id===data.get("medication_id"));
          return mutate("record_medication_intake",schedule.revision,{entries:[{occurrence_id:"prn-"+crypto.randomUUID(),
            medication_id:item.id,status:"taken",amount:Number(data.get("amount")),unit:item.unit,at:new Date().toISOString()}]});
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
        field("Terminy po jednym na wiersz (godzina | ilość | relacja | odstęp w min)",'<textarea name="times" rows="3">'+
          h(plan.times?.map(t=>[t.time,t.amount,t.meal_relation??"unknown",t.interval_minutes??""].join(" | ")).join("\n"))+'</textarea>')+
        field("Dni tygodnia (1=poniedziałek, 7=niedziela)",'<input name="weekdays" value="'+h(plan.weekdays?.join(","))+'">')+
        field("Cykl co ile dni",'<input type="number" min="1" name="repeat_days" value="'+h(plan.repeat_days??1)+'">')+
        field("Tryb",select("mode",{scheduled:"Planowy",as_needed:"Doraźny"},plan.mode))+
        field("Stan",select("status",{active:"Aktywny",suspended:"Zawieszony",ended:"Zakończony"},plan.status)),async data=>{
        await mutate("write_medication_schedule",schedule.revision,{...(plan.id?{id:plan.id}:{}),schedule:{medication_id:data.get("medication_id"),start:data.get("start"),
          ...(data.get("end")?{end:data.get("end")}:{ }),mode:data.get("mode"),status:data.get("status"),
          repeat_days:Number(data.get("repeat_days")||1),weekdays:String(data.get("weekdays")).split(",").filter(x=>x.trim()).map(Number),
          times:data.get("mode")==="as_needed"?[]:String(data.get("times")).split("\n").filter(x=>x.trim()).map(line=>{
            const [time,amount,meal_relation,interval]=line.split("|").map(x=>x.trim());
            return {time,amount:Number(amount),meal_relation:meal_relation||"unknown",...(interval?{interval_minutes:Number(interval)}:{})};
          })}});
        scheduleEdit=null;
      });
    } else if(tab==="Apteczka") {
      const inventory=await call("get_medication_stock");
      showList(inventory.lots,lot=>h(products[lot.medication_id]??"Preparat archiwalny")+" · "+h(lot.units)+" · ważność "+h(lot.expires_on));
      for(const row of inventory.totals)if(row.low || row.first_shortage)content.insertAdjacentHTML("beforeend","<p>"+h(products[row.medication_id])+" · "+(row.low?"Niski zapas. ":"")+h(row.first_shortage??"")+"</p>");
      for(const row of inventory.expiring)content.insertAdjacentHTML("beforeend","<p>Partia traci ważność "+h(row.on)+"</p>");
      if(Object.keys(products).length)form(productField+field("Partia",'<input name="batch">')+field("Liczba jednostek",num("units","0"))+
        field("Termin ważności",'<input type="date" name="expires_on" required>'),data=>
        mutate("write_medication_stock",inventory.revision,{lot:{medication_id:data.get("medication_id"),batch:data.get("batch"),
          units:Number(data.get("units")),expires_on:data.get("expires_on")}}));
    } else if(tab==="Historia") {
      const history=await call("get_medication_history");
      showList(history.events,event=>"Rewizja "+h(event.revision)+(event.undone?" · cofnięta":""));
      if(history.events[0]&&!history.events[0].undone)form("<p>Cofnij ostatnią operację.</p>",()=>
        mutate("undo_medication_change",history.revision,{event_id:history.events[0].id}));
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
        field("Godziny ciszy do",'<input type="time" name="quiet_until" value="'+h(config.settings.quiet_until)+'">'),data=>
        mutate("update_medication_settings",config.revision,{settings:{mcp_enabled:data.has("mcp_enabled"),reminders:data.has("reminders"),
          ...(data.get("quiet_from")?{quiet_from:data.get("quiet_from")}:{ }),...(data.get("quiet_until")?{quiet_until:data.get("quiet_until")}:{ })}}));
    }
  }
  function showError() {
    const node=document.getElementById("medication-screen");
    if(node)node.textContent=message;
  }
  async function dashboard() {
    const node=document.getElementById("medication-widget");
    if(!node)return;
    const {occurrences}=await call("get_medication_schedule");
    const count=status=>occurrences.filter(row=>status.includes(row.status)).length;
    if(node.isConnected)node.textContent="Potwierdzone "+count(["taken","taken_late"])+" · zaplanowane "+count(["planned"])+
      " · niepotwierdzone "+count(["unconfirmed"]);
  }
  return {render:()=>render().catch(showError),dashboard};
}
