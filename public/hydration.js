import { h, qty } from "./views.js";
import { isoAdd } from "./domain.js";

const types={water:"Woda",coffee:"Kawa",tea:"Herbata",herbal:"Napary",dairy:"Nabiał",juice:"Soki",
  smoothie:"Koktajle",plant:"Napoje roślinne",sport:"Izotoniki",other:"Inne"};
const datePL=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Warsaw",year:"numeric",month:"2-digit",day:"2-digit"});
const timePL=new Intl.DateTimeFormat("pl-PL",{timeZone:"Europe/Warsaw",hour:"2-digit",minute:"2-digit"});
const button=(text,action,value="")=>`<button type="button" class="button ghost" data-drink="${action}" data-id="${h(value)}">${h(text)}</button>`;
const option=(value,label,selected)=>`<option value="${h(value)}"${value===selected?" selected":""}>${h(label)}</option>`;
const options=(values,current)=>Object.entries(values).map(([id,title])=>option(id,title,current)).join("");
const input=(label,name,value="",type="text",attributes="")=>
  `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${h(value)}" ${attributes}></label>`;
const checkbox=(label,name,checked)=>`<label><input name="${name}" type="checkbox"${checked?" checked":""}> ${label}</label>`;
const selectDrink=(label,name,inner)=>`<label class="field"><span>${label}</span><select name="${name}">${inner}</select></label>`;

export function hydrationPanel(day,beverages,shortcuts=true) {
  if (!day) return "Pobieram bilans…";
  const target=day.target_ml!=null ? ` · cel ${qty(day.target_ml)} ml` : "";
  const remaining=day.remaining_ml!=null ? `<p>Do celu ${qty(day.remaining_ml)} ml · ${qty(Math.round(day.progress*100))}%</p>` : "";
  const caffeine=day.drunk_count ? `Kofeina · ${day.caffeine.known_mg||!day.caffeine.unknown_count ?
    qty(day.caffeine.known_mg)+" mg potwierdzone" : "brak potwierdzonej ilości"}${day.caffeine.estimated_mg?
    " + ok. "+qty(day.caffeine.estimated_mg)+" mg":""}${day.caffeine.unknown_count?
    " · brak danych w "+day.caffeine.unknown_count+" wpisach":""}` : "Brak zarejestrowanych napojów";
  const energy=day.nutrition.kcal;
  return `<p><strong>${qty(day.drunk_ml)} ml wypite</strong>${target}</p>${remaining}
    <p>Woda ${qty(day.water_ml)} ml · inne ${qty(day.other_ml)} ml · plan ${qty(day.planned_ml)} ml</p>
    <p>${caffeine}${day.caffeine.last_at?" · ostatnia "+timePL.format(new Date(day.caffeine.last_at)):""}</p>
    <p>Napoje · ${energy.beverages==null?"kalorie nieustalone":qty(energy.beverages)+" kcal"}
    · pokrycie ${energy.known}/${day.drunk_count}${day.last_entry?" · ostatnio "+h(day.last_entry.name):""}</p>
    ${shortcuts?`<div class="toolbar">${beverages.filter(row=>row.favorite && row.active!==false).map(row=>
      button(row.name+" "+row.default_ml+" ml","quick",row.id)).join("")}</div>`:""}`;
}

export function mountHydration({request,showDialog,modal,dialogError,setStatus,registry}) {
  const today=()=>datePL.format(new Date());
  const shownReminders=new Set();
  let catalog=[], revision=0, dashboard=null, summary=null, entries=[], offset=null, lastEvent=null, pending=null;
  let start=today(),end=start,category="",kind="", busy=false, loading=null;
  const api=(tool,args={})=>request("/api/hydration","POST",{tool,args});
  const timeLocal=value=>{
    const date=new Date(value);
    return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  };

  function updateWidget() {
    const widget=document.querySelector("#hydration-widget");
    if (widget && dashboard) widget.innerHTML=hydrationPanel(dashboard,catalog)+
      (lastEvent?`<div class="toolbar">${button("Cofnij ostatnią zmianę","undo")}</div>`:"");
  }

  async function loadDashboard() {
    if (loading) return loading;
    loading=Promise.all([api("get_hydration_report"),api("list_beverages")]).then(([report,data])=>{
      catalog=data.beverages;
      revision=data.revision;
      dashboard=report.days[0];
      updateWidget();
      if (typeof Notification!=="undefined" && Notification.permission==="granted" &&
          !registry()?.profile.noticeMuted?.includes("hydration")) for(const reminder of dashboard.reminders) {
        if(shownReminders.has(reminder.id)) continue;
        shownReminders.add(reminder.id);
        if(shownReminders.size>100) shownReminders.delete(shownReminders.values().next().value);
        void navigator.serviceWorker?.getRegistration().then(registration=>registration?.showNotification("NutriChef",{
          body:"Sprawdź przypomnienie w aplikacji.",tag:reminder.id
        })).catch(()=>{});
      }
    }).finally(()=>{loading=null;});
    return loading;
  }

  function paint() {
    const body=document.querySelector("#hydration-screen");
    if(!body || !summary) return;
    const day=start===end?summary.days[0]:null;
    const metrics=`<section class="card"><h2>${day?"Bilans dnia":"Statystyki"}</h2>${day?
      hydrationPanel(day,catalog,start===today()):`<p>${qty(summary.total_ml)} ml · woda ${qty(summary.water_ml)} ml.
      Średnia ${summary.average_ml==null?"nieustalona":qty(summary.average_ml)+" ml"}
      (${summary.recorded_days} dni z danymi, ${summary.missing_days} bez danych).</p>
      <p>Kofeina ${qty(summary.caffeine.known_mg)} mg potwierdzone · ok. ${qty(summary.caffeine.estimated_mg)} mg
      · ${summary.caffeine.unknown_count} wpisów bez danych.</p>
      <p>Napoje · ${summary.nutrition.kcal.beverages==null?"kalorie nieustalone":qty(summary.nutrition.kcal.beverages)+" kcal"}
      · ${summary.nutrition.kcal.known_entries} wpisów z danymi o energii.</p><ul>${Object.entries(summary.categories)
        .filter(([,volume])=>volume>0).map(([key,volume])=>`<li>${types[key]} · ${qty(volume)} ml</li>`).join("")}</ul>
      <ul>${summary.days.map(row=>`<li>${h(row.date)} · ${row.recorded?`${qty(row.drunk_ml)} ml${row.target_ml?
        " / "+qty(row.target_ml)+" ml":""}`:"brak danych"}</li>`).join("")}</ul>`}</section>`;
    const requirements=summary.days.flatMap(row=>row.shopping_requirements.map(item=>({...item,date:row.date})));
    const food=day ? `<section class="card"><h2>Wartości odżywcze</h2><div class="table-scroll"><table>
      <thead><tr><th>Składnik</th><th>Plan posiłków</th><th>Zjedzone</th><th>Wypite</th><th>Razem*</th></tr></thead>
      <tbody>${Object.entries({kcal:"Energia, kcal",protein:"Białko, g",fat:"Tłuszcz, g",carbs:"Węglowodany, g",fiber:"Błonnik, g"})
        .map(([key,title])=>{const cell=day.nutrition[key];return `<tr><th>${title}</th>
          <td>${qty(cell.planned_meals)}</td><td>${qty(cell.actual_meals)}</td><td>${qty(cell.beverages)}</td>
          <td>${qty(cell.combined_subtotal)}${cell.combined_subtotal!=null&&!cell.combined_complete?" †":""}</td></tr>`;}).join("")}
      </tbody></table></div><p>* Bez podwójnego rozliczenia powiązanych posiłków. † Suma znanych wartości.</p></section>`:"";
    const needs=requirements.length ? `<section class="card"><h2>Zapotrzebowanie z planu napojów</h2>
      <ul>${requirements.map(item=>`<li>${h(item.date)} · ${h(registry().products.find(p=>p.id===item.product_id)?.name ?? "Produkt")}
        · ${qty(item.quantity)} ${h(item.unit)}</li>`).join("")}</ul><a href="#zakupy">Przejdź do zakupów</a></section>`:"";
    body.innerHTML=`<section class="card"><h2>Dzisiaj, historia i statystyki</h2><div class="toolbar">
      ${button("Dzisiaj","range","day")}${button("Tydzień","range","week")}${button("Miesiąc","range","month")}
      </div><form data-hydration-form="range" class="fields">
      ${input("Od","start",start,"date","required")}${input("Do","end",end,"date","required")}
      ${selectDrink("Kategoria","category",option("","Wszystkie",category)+options(types,category))}
      ${selectDrink("Rodzaj wpisu","kind",options({"":"Wszystkie",drunk:"Wypite",planned:"Planowane",zero:"Potwierdzone zero"},kind))}
      <button class="button">Pokaż zakres</button></form></section>${metrics}${food}${needs}
      <section class="card"><h2>Wpisy</h2><div class="toolbar">${button("Dodaj napój","add")}
      ${button("Zaplanuj napój","plan")}${button("Potwierdź dzień bez napojów","zero")}
      ${lastEvent?button("Cofnij ostatnią zmianę","undo"):""}</div><ul class="list">
      ${entries.map(entry=>`<li class="list-row"><div><strong>${h(entry.name ?? "Potwierdzone zero")}</strong><small>
        ${h(entry.day)} ${timePL.format(new Date(entry.at))}${entry.volume_ml?" · "+qty(entry.volume_ml)+" ml":""}
        ${entry.status==="planned"?" · Zaplanowany":""}</small></div><div class="actions">
        ${entry.status==="planned"?button("Wypiłem","confirm",entry.id):""}
        ${entry.status!=="zero"?button("Edytuj","edit",entry.id):""}${button("Usuń","remove",entry.id)}
      </div></li>`).join("") || "<li>Brak wpisów.</li>"}</ul>${offset!=null?button("Pokaż więcej","more"):""}</section>
      <section class="card"><h2>Katalog i ulubione</h2>${button("Dodaj do katalogu","catalog")}
      <ul class="list">${catalog.map(row=>`<li class="list-row"><div><strong>${h(row.name)}</strong>
        <small>${qty(row.default_ml)} ml${row.favorite?" · Ulubione":""}${row.active===false?" · Archiwum":""}</small></div>
        ${button("Edytuj","catalog",row.id)}</li>`).join("")}</ul></section>
      <section class="card"><h2>Ustawienia</h2>${button("Cele, kofeina i przypomnienia","settings")}${typeof Notification!=="undefined" && Notification.permission==="default"?button("Zezwól na powiadomienia systemowe","permission"):""}</section>`;
  }

  async function refreshHistory(append=false) {
    const data={start,end,...(category?{category}:{}),...(kind?{status:kind}:{})};
    const [report,page]=await Promise.all([api("get_hydration_report",{start,end}),
      api("get_beverage_intake",{...data,offset:append?offset:0})]);
    summary=report;
    revision=page.revision;
    entries=append?[...entries,...page.entries]:page.entries;
    offset=page.next_offset;
    paint();
  }

  async function change(tool,args) {
    const signature=JSON.stringify([tool,args]);
    if(pending?.signature!==signature)
      pending={signature,body:{...args,expected_revision:revision,idempotency_key:crypto.randomUUID()}};
    let result;
    try { result=await api(tool,pending.body); }
    catch(error) {
      if(error.status>=400 && error.status<500) pending=null;
      throw error;
    }
    pending=null;
    lastEvent=tool==="undo_hydration_change"?null:result.event_id;
    modal.close();
    setStatus(tool==="undo_hydration_change"?"Cofnięto zmianę.":"Zapisano zmianę nawodnienia.");
    await loadDashboard();
    if (document.querySelector("#hydration-screen")) await refreshHistory();
  }

  function form(title,kind,body,id="") {
    showDialog(title,`<form data-hydration-form="${kind}" data-id="${h(id)}" class="fields">${body}
      <div class="dialog-actions"><button class="button">Zapisz</button></div></form>`);
  }

  const ml=(label,name,value,required="")=>input(label,name,value,"number",`min="1" max="20000" ${required}`);

  function entryForm(entry,planned=false) {
    const saved=entry?.input ?? {}, status=entry?.status ?? (planned?"planned":"drunk"), additions=saved.additions ?? [];
    const products=registry().products.filter(row=>["g","ml"].includes(row.unit));
    form(entry?"Korekta napoju":"Nowy napój","entry",
      selectDrink("Napój","beverage_id",option("","Nazwa własna",saved.beverage_id)+catalog
        .filter(row=>row.active!==false || row.id===saved.beverage_id).map(row=>option(row.id,row.name,saved.beverage_id)).join(""))+
      input("Nazwa własna","name",saved.name)+ml("Objętość całkowita (ml)","volume_ml",entry?.volume_ml ?? 250,"required")+
      input("Data i godzina (lokalna przeglądarki)","at",timeLocal(entry?.at ?? new Date()),"datetime-local","required")+
      selectDrink("Stan","status",options({drunk:"Wypity",planned:"Zaplanowany"},status))+
      input("Kofeina całego napoju (mg, opcjonalnie)","caffeine",saved.caffeine?.mg,"number","min=0 max=10000 step=any")+
      checkbox("Kofeina to szacunek","estimated",saved.caffeine?.quality==="estimated")+
      `<details><summary>Dodatki i powiązania</summary>${Array.from({length:Math.max(3,additions.length)},(_,index)=>{
        const add=additions[index];
        return selectDrink("Dodatek "+(index+1),"product"+index,option("","Brak",add?.product_id)+
          products.map(row=>option(row.id,row.name+" · "+row.unit,add?.product_id)).join(""))+
          input("Ilość dodatku "+(index+1),"quantity"+index,add?.quantity,"number","min=0.001 max=20000 step=any");
      }).join("")}
      ${input("Data posiłku","meal_day",saved.meal?.day,"date")}
      ${selectDrink("Posiłek","meal_slot",options({0:"Śniadanie",1:"II śniadanie",2:"Obiad",3:"Podwieczorek",4:"Kolacja"},String(saved.meal?.slot??2)))}
      ${checkbox("Wartości napoju są już w tym posiłku","nutrition_in_meal",saved.meal?.nutrition_in_meal)}
      ${selectDrink("Aktywność","activity_id",option("","Brak",saved.activity_id)+registry().logs.filter(row=>row.activity)
        .map(row=>option(row.id,row.date+" · "+row.activity,saved.activity_id)).join(""))}
      ${selectDrink("Czas względem aktywności","activity_phase",options({"":"Nie określono",before:"Przed",during:"Podczas",after:"Po"},saved.activity_phase))}
      ${checkbox("Potwierdzam rozchód z zapasów przy zapisie wypicia","stock",false)}
      ${checkbox("Pokaż planowany napój jako zapotrzebowanie zakupowe","shopping",saved.shopping)}
      </details>${input("Uwagi","notes",saved.notes,"text","maxlength=400")}`,entry?.id);
  }

  function beverageForm(id) {
    const row=catalog.find(item=>item.id===id) ?? {};
    form("Napój w katalogu","beverage",input("Nazwa","name",row.name,"text","required maxlength=100")+
      selectDrink("Kategoria","category",options(types,row.category))+
      ml("Objętość skrótu (ml)","default_ml",row.default_ml ?? 250,"required")+
      input("Kolejność skrótu","sort",row.sort ?? 100,"number","min=0 max=9999")+
      selectDrink("Produkt w kartotece","product_id",option("","Brak",row.product_id)+registry().products.filter(p=>p.unit==="ml")
        .map(p=>option(p.id,p.name,row.product_id)).join(""))+
      input("Kofeina (mg / 100 ml)","caffeine",row.caffeine_per_100_ml?.mg,"number","min=0 max=10000 step=any")+
      checkbox("Kofeina to szacunek","estimated",row.caffeine_per_100_ml?.quality==="estimated")+
      input("Źródło danych o kofeinie","caffeine_source",row.caffeine_per_100_ml?.source)+
      `<details><summary>Wartości odżywcze na 100 ml</summary>${Object.entries({kcal:"Energia (kcal)",protein:"Białko (g)",fat:"Tłuszcz (g)",carbs:"Węglowodany (g)",fiber:"Błonnik (g)"})
        .map(([key,label])=>input(label,key,row.nutrition_per_100_ml?.[key],"number","step=any min=0 max=10000")).join("")}
      ${input("Źródło danych odżywczych","nutrition_source",row.nutrition_source)}
      ${input("Data weryfikacji","verified_on",row.verified_on,"date")}</details>`+
      selectDrink("Alkohol","alcohol_status",options({unknown:"Nieustalony",none:"Brak"},row.alcohol_status))+
      checkbox("Ulubiony","favorite",row.favorite)+checkbox("Aktywny","active",row.active!==false),id);
  }

  async function settingsForm() {
    const response=await api("get_hydration_settings");
    revision=response.revision;
    const row=response.settings.filter(item=>item.effective_on<=today()).at(-1) ?? {};
    form("Cele, kofeina i przypomnienia","settings",input("Obowiązuje od","effective_on",today(),"date","required")+
      selectDrink("Źródło","source",options({user:"Własny",clinician:"Zalecenie lekarza"},row.source))+
      ml("Cel dzienny (ml)","target_ml",row.target_ml)+ml("Limit zalecony przez lekarza (ml)","max_ml",row.max_ml)+
      `<details><summary>Cele według dni tygodnia</summary>${["Poniedziałek","Wtorek","Środa","Czwartek","Piątek","Sobota","Niedziela"]
        .map((label,index)=>ml(label+" (ml)","weekday"+index,row.weekday_targets?.[index])).join("")}</details>`+
      input("Indywidualny limit kofeiny (mg)","caffeine_limit_mg",row.caffeine_limit_mg,"number","min=0 max=10000 step=any")+
      input("Preferowana ostatnia godzina kofeiny","caffeine_last",row.caffeine_last,"time")+
      checkbox("Przypominaj o progu kofeiny","notify_caffeine",row.notify_caffeine)+
      checkbox("Włącz przypomnienia","reminders_enabled",row.reminders_enabled)+
      input("Godziny przypomnień (np. 09:00, 13:30)","reminder_times",row.reminder_times?.join(", "))+
      input("Odstęp (minuty)","interval_minutes",row.interval_minutes,"number","min=15 max=720")+
      input("Aktywne od","active_from",row.active_from,"time")+input("Aktywne do","active_until",row.active_until,"time")+
      input("Cisza od","quiet_from",row.quiet_from,"time")+input("Cisza do","quiet_until",row.quiet_until,"time")+
      input("Wstrzymaj do (czas przeglądarki)","paused_until",row.paused_until && timeLocal(row.paused_until),"datetime-local")+
      checkbox("Przypomnienia przy aktywności","activity_reminders",row.activity_reminders));
  }

  async function withPending(control,run) {
    if(busy) return;
    busy=true;
    if(control) control.disabled=true;
    try { await run(); }
    catch(error) {
      if(modal.open) dialogError(error.message);
      else setStatus(error.message);
      if(error.status===409) await loadDashboard().catch(()=>{});
    } finally {busy=false;if(control?.isConnected) control.disabled=false;}
  }

  document.addEventListener("click",event=>{
    const control=event.target.closest("[data-drink]");
    if(!control) return;
    const {drink,id}=control.dataset;
    void withPending(control,async()=>{
      if(drink==="quick") await change("record_beverage_intake",{entries:[{beverage_id:id,
        volume_ml:catalog.find(row=>row.id===id).default_ml,at:new Date().toISOString(),status:"drunk"}]});
      if(drink==="add" || drink==="plan") entryForm(undefined,drink==="plan");
      if(drink==="edit") entryForm(entries.find(row=>row.id===id));
      if(drink==="remove") form("Usunąć wpis?","remove","<p>Usunięcie można cofnąć.</p>",id);
      if(drink==="confirm") await change("update_beverage_intake",{id,changes:{status:"drunk",at:new Date().toISOString()}});
      if(drink==="zero") form("Potwierdź dzień bez napojów","zero",input("Data","day",start,"date","required"));
      if(drink==="undo") await change("undo_hydration_change",{event_id:lastEvent});
      if(drink==="catalog") beverageForm(id);
      if(drink==="settings") await settingsForm();
      if(drink==="permission") {
        const permission=await Notification.requestPermission();
        if(permission==="granted" && navigator.serviceWorker) await navigator.serviceWorker.register("/sw.js");
        setStatus(permission==="granted"?"Włączono uprawnienie do powiadomień.":"Powiadomienia pozostają w aplikacji.");
        paint();
      }
      if(drink==="more") await refreshHistory(true);
      if(drink==="range") {
        end=today();
        start=id==="week"?isoAdd(end,-6):id==="month"?end.slice(0,7)+"-01":end;
        await refreshHistory();
      }
    });
  });
  document.addEventListener("submit",event=>{
    const node=event.target,{hydrationForm:kindForm,id}=node.dataset;
    if(!kindForm) return;
    event.preventDefault();
    void withPending(event.submitter,async()=>{
      const values=new FormData(node), str=key=>String(values.get(key) ?? "").trim(), num=key=>str(key)?Number(str(key)):null;
      const filled=(keys)=>Object.fromEntries(keys.filter(key=>str(key)).map(key=>[key,str(key)]));
      const numeric=keys=>Object.fromEntries(keys.filter(key=>num(key)!=null).map(key=>[key,num(key)]));
      if(kindForm==="range") {
        start=str("start");end=str("end");category=str("category");kind=str("kind");
        await refreshHistory();return;
      }
      if(kindForm==="remove") await change("delete_beverage_intake",{id});
      if(kindForm==="zero") await change("record_beverage_intake",{entries:[{at:str("day")+"T00:00:00Z",status:"zero"}]});
      if(kindForm==="entry") {
        const beverage=str("beverage_id"), activity=str("activity_id");
        const additions=[...values.keys()].filter(key=>/^product\d+$/.test(key) && str(key)).map(key=>{
          const product=registry().products.find(row=>row.id===str(key));
          return {product_id:product.id,quantity:num("quantity"+key.slice(7)),unit:product.unit};
        });
        const entry={...(beverage?{beverage_id:beverage}:{name:str("name")}),
          volume_ml:num("volume_ml"),at:new Date(str("at")).toISOString(),status:str("status"),additions,
          ...(num("caffeine")!=null ? {caffeine:{mg:num("caffeine"),quality:values.has("estimated")?"estimated":"known",source:"wpis użytkownika"}}:{}),
          ...(str("meal_day")?{meal:{day:str("meal_day"),slot:num("meal_slot"),nutrition_in_meal:values.has("nutrition_in_meal")}}:{}),
          ...(activity?{activity_id:activity,...filled(["activity_phase"])}:{}),
          notes:str("notes"),stock:values.has("stock"),shopping:values.has("shopping")};
        if(id) await change("update_beverage_intake",{id,changes:entry,replace:true});
        else await change("record_beverage_intake",{entries:[entry]});
      }
      if(kindForm==="beverage") await change("write_beverage",{...(id?{id}:{}),beverage:{
        ...filled(["name","category","product_id","alcohol_status","nutrition_source","verified_on"]),...numeric(["default_ml","sort"]),
        nutrition_per_100_ml:numeric(["kcal","protein","fat","carbs","fiber"]),
        ...(num("caffeine")!=null ? {caffeine_per_100_ml:{mg:num("caffeine"),
          quality:values.has("estimated")?"estimated":"known",source:str("caffeine_source")||"wpis użytkownika"}}:{}),
        active:values.has("active"),favorite:values.has("favorite")}});
      if(kindForm==="settings") await change("update_hydration_settings",{settings:{
        ...filled(["effective_on","source","caffeine_last","active_from","active_until","quiet_from","quiet_until"]),
        ...numeric(["target_ml","max_ml","caffeine_limit_mg","interval_minutes"]),
        weekday_targets:Array.from({length:7},(_,index)=>num("weekday"+index)),
        reminder_times:str("reminder_times").split(",").map(value=>value.trim()).filter(Boolean),
        ...(str("paused_until")?{paused_until:new Date(str("paused_until")).toISOString()}:{}),
        ...Object.fromEntries(["notify_caffeine","reminders_enabled","activity_reminders"].map(key=>[key,values.has(key)]))}});
    });
  });
  return {dashboard:()=>dashboard,updateWidget,loadDashboard,refreshHistory};
}
