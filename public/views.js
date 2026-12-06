import { renderIcon } from "./icons.js";
import { mealIngredientLabel, validateMenu, previewMealPrep, preparedMealTask, plannedPurchase, purchaseDisplayLabel, prepPortionBalance, isoAdd, locations, cents, dashboardLayout, recipeForMeal, summarizeWaste, wasteReasons, mealConsumption, consumedNutrition, mealLocked, compareShopPrices, nameKey as casedName, cookingCostSummary } from "./domain.js";

export const nav = [
  ["pulpit", "Pulpit", "layout-dashboard"], ["plan", "Jadłospis", "calendar-days"], ["zakupy", "Zakupy", "shopping-basket"],
  ["zapasy", "Zapasy", "warehouse"], ["przepisy", "Przepisy", "book-open"], ["prep", "Meal prep", "timer"],
  ["paragony", "Paragony", "receipt-text"], ["budzet", "Budżet", "wallet"], ["monitoring", "Monitoring", "activity"],
  ["nawodnienie", "Nawodnienie", "droplet"], ["leki", "Leki i suplementy", "activity"], ["profil", "Profil", "circle-user-round"]
];
export const slots = ["Śniadanie", "II śniadanie", "Obiad", "Podwieczorek", "Kolacja"];
const slotObjects = ["śniadanie", "II śniadanie", "obiad", "podwieczorek", "kolację"];
export const shortDays = ["Pon", "Wt", "Śr", "Czw", "Pt", "Sob", "Nd"];
export const statuses = { planned: "Zaplanowane", ready: "Gotowe", used: "Zużyte" };
export const h = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[char]);
const moneyFormat = new Intl.NumberFormat("pl-PL", { style: "currency", currency: "PLN" });
const numberFormat = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 3 });
export const pln = value => value == null ? "—" : moneyFormat.format(value);
export const qty = value => value == null ? "—" : numberFormat.format(value);
export const dayLabel = value => value ? new Date(value + "T12:00:00Z").toLocaleDateString("pl-PL", { day: "numeric", month: "short", timeZone: "UTC" }) : "—";

const actionIcons = new Map(Object.entries({
  "global-search": "search",
  "theme": "sun-moon",
  "refresh": "refresh-cw",
  "close-icon": "x",
  "notices": "bell",
  "dashboard-layout": "panels-top-left",
  "history": "history",
  "month-view": "calendar-range",
  "copy-day": "copy",
  "copy-week": "copy-plus",
  "plan-simulation": "flask-conical",
  "menu-weight-profile": "sliders-horizontal",
  "recipe-versions": "book-copy",
  "meal-lock": "lock-keyhole",
  "meal-consumption": "utensils",
  "move-meal": "calendar-arrow-up",
  "transfer-stock": "truck",
  "swaps": "arrow-right-left",
  "cooking-meal": "chef-hat",
  "cook": "circle-check",
  "prepare-planned-meal": "package-check",
  "skip-meal": "circle-minus",
  "restore-meal": "undo-2",
  "open-package": "package-open",
  "package-options": "boxes",
  "remove-row": "minus",
  "delete-record": "trash-2",
  "delete-meal": "trash-2",
  "delete-shopping": "trash-2",
  "notice-settings": "settings",
  "notice-read": "check",
  "notice-snooze": "clock",
  "cycle-add": "list-plus",
  "export-csv": "file-spreadsheet",
  "backup": "database-backup",
  "widget-up": "arrow-up",
  "widget-down": "arrow-down"
}));

function actionIcon(label, name, data) {
  if (name === "edit" || name === "shopping-item") {
    if (label === "Na liście") return "list-checks";
    if (label === "Edytuj" || (data.id && label.startsWith("Edytuj"))) return "pencil";
    return "";
  }
  if (name === "meal") return label.startsWith("Dodaj") ? "plus" : "pencil";
  if (name === "week") return ({ "-1": "chevron-left", 0: "calendar-check", 1: "chevron-right" })[data.offset];
  if (name === "month-view" && label.startsWith("Poprzedni")) return "chevron-left";
  if (name === "month-view" && label.startsWith("Następny")) return "chevron-right";
  if (name === "meal-lock" && label.startsWith("Odblokuj")) return "lock-keyhole-open";
  if (name === "meal-consumption" && label.startsWith("Cofnij")) return "undo-2";
  return actionIcons.get(name);
}

export function action(label, name, data = {}, style = "ghost") {
  const icon = actionIcon(label, name, data);
  const unread = name === "notices" ? label.match(/\((\d+)\)$/)?.[1] : null;
  const attrs = icon ? ` aria-label="${h(label)}" data-tooltip="${h(label)}"` : "";
  const content = icon ? `${renderIcon(icon)}${unread
    ? `<span class="icon-count" aria-hidden="true">${h(unread)}</span>` : ""}` : h(label);
  const handler = name === "close-icon" ? "close" : name;
  return `<button type="button" class="${h(style)}${icon ? " icon-button" : ""}" data-action="${h(handler)}"${attrs} ${Object.entries(data).map(([key, val]) =>
    `data-${key}="${h(val)}"`).join(" ")}>${content}</button>`;
}

function head(title, tools = "", note = "") {
  return `<div class="page-head"><div>${note ? `<p class="overline">${h(note)}</p>` : ""}<h1>${h(title)}</h1></div><div class="toolbar">${tools}</div></div>`;
}

function card(title, body, tools = "") {
  return `<section class="card"><div class="card-head"><h2>${h(title)}</h2>${tools}</div>${body}</section>`;
}
const empty = text => `<p class="empty">${h(text)}</p>`;
const pill = (text, type = "") => `<span class="pill ${h(type)}">${h(text)}</span>`;
const metric = (label, value) => `<article class="metric"><span>${h(label)}</span><strong>${h(value)}</strong></article>`;
const link = (label, target) => `<a class="button ghost icon-button" href="#${h(target)}"
  aria-label="${h(label)}" data-tooltip="${h(label)}">${renderIcon("arrow-up-right")}</a>`;
const row = (title, subtitle, trail = "", slot = null) => `<li class="list-row"${slot==null?"":' tabindex="-1" data-validation-slot="'+slot+'"'}><div><strong>${h(title)}</strong>${subtitle ? `<small>${h(subtitle)}</small>` : ""}</div><div class="actions">${trail}</div></li>`;
const list = (rows, message) => rows.length ? `<ul class="list">${rows.join("")}</ul>` : empty(message);
const edit = (collection, id, label = "Edytuj") => action(label, "edit", { collection, id });
const tab = (label, name, value, current) => `<button class="ghost" type="button" data-action="${name}" data-value="${h(value)}" aria-pressed="${value === current}">${h(label)}</button>`;

function period(ctx) {
  return `<div class="period" role="group" aria-label="Wybór tygodnia">
    ${action("Poprzedni tydzień", "week", { offset: -1 })}
    <strong>${dayLabel(ctx.week)} – ${dayLabel(isoAdd(ctx.week, 6))}</strong>
    ${action("Następny tydzień", "week", { offset: 1 })}
    ${action("Bieżący tydzień", "week", { offset: 0 })}
  </div>`;
}

function warnings(ctx, day = "") {
  const values = [...new Map(ctx.analysis.warnings.filter(item => !day || item.day === day)
    .map(item => [item.day + item.text, item])).values()];
  return list(values.map(item => row(item.text, day ? "" : dayLabel(item.day), pill("Do sprawdzenia", "warn"))),
    "Brak ostrzeżeń dla wpisanych posiłków.");
}

export function validationPanel(report, week) {
  const title={BLOCKER:"Błędy blokujące",ERROR:"Błędy planu",WARNING:"Ostrzeżenia",INFO:"Informacje"};
  const labels={budget:"Budżet",prep:"Meal prep",stock:"Zapasy",ingredients:"Przepisy"};
  const targets={budget:"budzet",prep:"prep",stock:"zapasy",ingredients:"przepisy"};
  const range=dayLabel(report.validation_scope.start)+" – "+dayLabel(report.validation_scope.end);
  const groups=Object.entries(title).map(([level,label])=>{
    const all=report.issues.filter(row=>row.severity===level);
    return all.length ? `<details ${level==="BLOCKER"||level==="ERROR"?"open":""}>
      <summary>${label} · ${all.length}</summary>${list(all.map(row=>{
        const offset=row.date ? Math.round((Date.parse(row.date)-Date.parse(week))/86400000) : -1;
        const jump=offset>=0 && offset<7 ? action("Przejdź do dnia "+dayLabel(row.date),"validation-day",{day:offset,slot:row.slot ?? ""}) :
          targets[row.category] ? '<a class="button ghost" href="#'+targets[row.category]+'">'+labels[row.category]+'</a>' : "";
        return validationRow(row,jump);
      }),"")}</details>` : "";
  }).join("");
  const preparation=report.preparation_feasible===true ? "wykonalne" : report.preparation_feasible===false ? "wymaga zmiany" : "nieustalone";
  const budget=report.within_budget===false?"przekroczony":report.budget_verified?"zweryfikowany":"ceny niepełne";
  return card("Walidacja jadłospisu",`<p>${h(range)} · posiłki ${report.counts.active}/${report.counts.required}
    · braki ${report.counts.missing} · pominięte ${report.counts.skipped}</p>
    <p>Pełne dane odżywcze ${report.counts.nutrition}/${report.counts.active} · budżet ${budget} · przygotowania ${preparation}</p>`+groups);
}

function validationRow(issue,jump) {
  const shortage=issue.code==="purchases_required" ? [
    `Brakuje ${issue.missing_quantity} ${issue.unit}`,
    issue.reserved_quantity>0 && `Przydzielone wcześniej: ${issue.reserved_quantity} ${issue.unit}`,
    issue.expired_quantity>0 && `Po terminie: ${issue.expired_quantity} ${issue.unit}`,
    issue.later_quantity>0 && `Dostępne w magazynie później: ${issue.later_quantity} ${issue.unit}`
  ] : [];
  return row(issue.message,[issue.date?dayLabel(issue.date):"",issue.slot!=null?slots[issue.slot]:"",
    ...shortage,issue.suggested_action].filter(Boolean).join(" · "),jump);
}

function currentValidation(ctx, scope) {
  return validateMenu({week:ctx.week, plan:ctx.plan, registry:ctx.registry, built:ctx.built, analysis:ctx.analysis,
    today:ctx.today,scope,mealPrep:previewMealPrep(ctx.week,ctx.plan,ctx.registry,ctx.built,ctx.today)});
}

const nutritionLabels={kcal:"Energia",protein:"Białko",fat:"Tłuszcz",carbs:"Węglowodany",fiber:"Błonnik"};

function validationNutrition(day) {
  if (!day?.active) return empty("Brak danych odżywczych dla tego dnia.");
  return `<p class="muted">Pełne dane dla ${day.nutrition} z ${day.active} posiłków (${day.required} wymaganych).</p>`+
    list(Object.entries(day.nutrition_fields).map(([key,metric])=>row(nutritionLabels[key],
      metric.subtotal==null ? "Nieustalone" : qty(metric.subtotal)+(key==="kcal"?" kcal":" g")+
      (metric.total==null ? " · suma częściowa ("+metric.known+"/"+day.required+")" : ""))),"");
}

function dashboard(ctx) {
  const { analysis: a, registry } = ctx;
  const planned = a.daily.reduce((sum, day) => sum + day.meals, 0);
  const target = registry.profile.mealsPerDay * a.daily.length;
  const near = a.deadlines.filter(item => ["soon", "expired"].includes(item.status));
  const next = a.shopping.find(cycle => cycle.end >= ctx.today);
  const day = a.daily.find(item => item.day === ctx.today) || a.daily[ctx.day];
  const budget = a.budget;
  const validation=currentValidation(ctx);
  const widgets={
    today:()=>todayCard(ctx,day.day),
    plan:()=>card("Plan posiłków",`<div class="chart" role="list" aria-label="Posiłki w poszczególnych dniach">${a.daily.map((day,i)=>
      `<div role="listitem" class="chart-col"><strong>${day.meals}</strong><div class="bar-track"><div class="bar" style="--bar:${day.meals*20}%"></div></div><span>${shortDays[i]}</span></div>`
    ).join("")}</div>`),
    deadlines:()=>card("Wykorzystaj najpierw",list(near.slice(0,5).map(item=>row(item.name,locations[item.location]+" · "+dayLabel(item.deadline),
      pill(item.status==="expired"?"Po terminie":"Bliski termin",item.status==="expired"?"bad":"warn"))),"Brak bliskich terminów."),link("Zapasy","zapasy")),
    shopping:()=>card("Najbliższy cykl zakupów",next ? list(next.lines.slice(0,4).map(line=>row(line.name,qty(line.purchaseQuantity)+" "+line.unit)),"Brak wyliczonych zakupów.")+
      `<p class="muted">Lista na ${dayLabel(next.prepareOn)} · zakupy ${dayLabel(next.start)} – ${dayLabel(next.end)}</p>` : empty("Brak bieżącego cyklu."),link("Zakupy","zakupy")),
    warnings:()=>card("Reguły planowania",warnings(ctx)),
    budget:()=>card("Budżet tygodnia",list([
      row("Limit",pln(budget.limit)),row("Wydatki",pln(budget.actual)),row("Pozostało",pln(budget.remaining)),
      row("Szacowane zakupy",budget.unknownCosts ? pln(budget.estimatedPurchases)+" · część cen nieustalona" : pln(budget.estimatedPurchases))
    ],""),link("Budżet","budzet")),
    nutrition:()=>card("Wartości odżywcze · "+dayLabel(day.day),
      validationNutrition(validation.days.find(row=>row.date===day.day)),link("Jadłospis","plan")),
    restock:()=>card("Produkty poniżej MIN",list(a.inventory.filter(item=>item.status==="low").map(item=>
      row(item.name,qty(item.onHand)+" / "+qty(item.min)+" "+item.unit)),"Brak produktów poniżej MIN."),link("Zapasy","zapasy")),
    hydration:()=>card("Nawodnienie",'<div id="hydration-widget">Pobieram bilans…</div><div id="medication-widget"></div>'+link("Leki i suplementy","leki"),link("Dziennik","nawodnienie")),
    reserved:()=>card("Rezerwacje składników",list(a.deadlines.filter(lot=>lot.plannedUsed>0).map(lot=>
      row(lot.name,qty(lot.plannedUsed)+" "+lot.unit+" · "+lot.useDates.map(dayLabel).join(", "))),"Brak rezerwacji w tym tygodniu."),link("Zapasy","zapasy"))
  };
  const enabled=dashboardLayout(registry.profile).filter(item=>item.visible);
  return head("Pulpit",action("Powiadomienia"+(ctx.unreadNotices?" ("+ctx.unreadNotices+")":""),"notices")+action("Dostosuj","dashboard-layout")+action("Historia zmian","history"))+period(ctx)+
    `<section class="hero"><div><h2>${day.day===ctx.today?"Dzisiaj w kuchni":dayLabel(day.day)}</h2>
      <p>${planned} / ${target} posiłków w planie tygodnia</p></div><a class="button" href="#plan">Jadłospis</a></section>`+
    `<div class="toolbar kitchen-shortcuts">${action("Co ugotuję z tego, co mam?","cook-from-stock",{},"")}
      ${action("Zmieniły się plany","plans-changed")}${action("Plan gotowania na jutro","tomorrow-workflow")}</div>`+
    validationPanel(validation,ctx.week) + (enabled.length ? '<div class="grid two">'+enabled.map(item=>widgets[item.key]()).join("")+"</div>" : empty("Wybierz sekcje przyciskiem Dostosuj."));

}

function morningSummary(day, limit) {
  const effective = day.effective_morning_minutes;
  return `<p class="muted">Czas poranny · ${effective===null ? "nieustalony" : effective+" / "+limit+" min"}${day.morning_conditional ?
    " · warunkowo "+(day.planned_morning_minutes ?? "—")+" min po przygotowaniu wieczorem" :
    effective!==null && day.morning_meals.some(row=>row.evening_prep_status==="ready") ?
    " · przygotowanie wieczorne wykonane" : ""}</p>`;
}

function todayCard(ctx, date) {
  const day=ctx.analysis.daily.findIndex(d=>d.day===date);
  const entries=ctx.plan.days[day] || {};
  const meals=slots.map((label,i)=>{
    const meal=entries[i];
    if(!meal) return row(label,"Do zaplanowania");
    if(meal.skipped) return row(label,meal.name+" · Pominięte");
    const recipe=recipeForMeal(meal,ctx.built,ctx.registry.recipes);
    const ingredients=meal.ingredients || recipe?.ingredients || [];
    return `<li><details><summary>${h(label)} · <strong>${h(meal.name)}</strong></summary><ul>${ingredients.map(v=>Array.isArray(v)?v:[v.name,v.quantity,v.unit]).map(([n,q,u])=>"<li>"+h(n)+" · "+h(qty(q))+" "+h(u)+"</li>").join("")}</ul><ol>${(recipe?.steps||[]).map(t=>"<li>"+h(t)+"</li>").join("")}</ol></details></li>`;
  });
  const prep=ctx.registry.prep.filter(t=>t.status!=="used" && [t.prepOn,t.useOn].includes(date));
  return card(date===ctx.today?"Dzisiaj":dayLabel(date),morningSummary(ctx.analysis.daily[day],ctx.registry.profile.morningMinutes)+list(meals,"") + (prep.length?"<h3>Meal prep</h3>"+list(prep.map(t=>row(t.name,t.portions+" porcji")),""):""));
}

function consumedNutritionCard(ctx) {
  const day=consumedNutrition(ctx.week,ctx.plan,ctx.registry).days[ctx.day];
  if(!day.recorded_meals) return card("Zjedzone porcje",empty("Brak zapisanych posiłków."));
  const n=day.subtotal;
  const coverage=day.meals_with_nutrition+" z "+day.recorded_meals+" zapisanych posiłków ma dane.";
  return card("Zjedzone porcje","<p>"+h(coverage)+"</p>"+
    (n?list([row("Energia · szacunek",qty(n.kcal)+" kcal"),
      row("Białko, tłuszcz, węglowodany",[n.protein,n.fat,n.carbs].map(x=>qty(x)+" g").join(" · ")),
      row("Błonnik",qty(n.fiber)+" g")],""):empty("Brak wartości odżywczych dla zapisanych porcji.")));
}

function calendar(ctx) {
  const day = ctx.analysis.daily[ctx.day];
  const records = ctx.plan.days[ctx.day] || {};
  const data = ctx.registry.profile;
  const shownSlots = slots.map((slot, index) => ({ slot, index })).filter(({ index }) => index < data.mealsPerDay || records[index]);
  const validation=currentValidation(ctx,{start:day.day,end:day.day});
  const nutrition=validationNutrition(validation.days[0]);
  const heading=head("Jadłospis",action("Symuluj zmianę","plan-simulation")+action("Ułóż menu","auto-menu")+
    action(ctx.weekView?"Widok dnia":"Widok tygodnia","week-view")+action("Widok miesiąca","month-view")+
    (Object.values(ctx.plan.days).some(day=>Object.keys(day).length)?action("Kopiuj tydzień","copy-week")+action("Powiąż receptury","recipe-links"):"")+
    (!ctx.weekView && Object.keys(records).length?action("Kopiuj dzień","copy-day"):""))+period(ctx);
  if(ctx.weekView) return heading+'<div class="grid two">'+ctx.analysis.daily.map((item,index)=>
    card(shortDays[index]+" · "+dayLabel(item.day),list(slots.flatMap((label,slot)=>{
      const meal=ctx.plan.days[index]?.[slot];
      return meal?[row(label,meal.name+(meal.skipped?" · Pominięte":"")+(mealLocked(ctx.registry,item.day,slot)?" · Zablokowane":""))]:[];
    }),"Brak posiłków."),action("Otwórz dzień","open-plan-day",{value:index}))
  ).join("")+"</div>";
  return heading + validationPanel(validation,ctx.week) + morningSummary(day,data.morningMinutes) + `<div class="days" role="group" aria-label="Dni tygodnia">${ctx.analysis.daily.map((item, index) =>
    `<button class="day" type="button" data-action="day" data-value="${index}" aria-pressed="${index === ctx.day}" aria-label="${shortDays[index]} ${dayLabel(item.day)}">
      <span>${shortDays[index]}</span><b>${Number(item.day.slice(-2))}</b><small>${item.meals}/${item.target}</small></button>`).join("")}</div>` +
    `<div class="grid two">` + card(dayLabel(day.day), list(shownSlots.map(({ slot, index }) => {
      const entry = records[index];
      const consumed=entry && mealConsumption(ctx.registry,day.day,index,entry);
      const cooked=entry && ctx.registry.cooks?.find(row=>row.id===day.day+"-"+index);
      const cost=cooked?cookingCostSummary(cooked):null;
      const locked=entry && mealLocked(ctx.registry,day.day,index);
      const prep=entry && preparedMealTask(ctx.registry,entry,day.day,index);
      if (entry?.skipped) return row(slot,entry.name+" · Pominięte",
        locked ? "" : action("Cofnij pominięcie","restore-meal",{slot:index}),index);
      const skip=entry && !locked && !cooked && !consumed ? action("Pomiń danie","skip-meal",{slot:index}) : "";
      const prepare=entry && !consumed && day.day>=ctx.today && prep?.status!=="ready" && prep?.status!=="used"
        ? action("Oznacz jako przygotowane","prepare-planned-meal",{slot:index}) : "";
      const status=(prep?.status==="ready"?" · Przygotowane":"")+(locked?" · Zablokowane":"")+(cooked?" · Ugotowane"+(cost.known_cost==null?" · koszt nieustalony":" · składniki "+pln(cost.known_cost)+(cost.unknown_lots?" + braki cen":"")):"")+(consumed?" · Zjedzone ("+consumed.portions+")":"");
      const single=entry?.ingredients?.length===1 && entry.meta?.pieceMeasures?.length===1;
      const details=single ? " · "+mealIngredientLabel(entry,0,entry.ingredients[0][1],entry.ingredients[0][2]) :
        entry?.meta?.portions ? " · "+entry.meta.portions+" porcji" : "";
      return row(slot, entry ? entry.name + details + status : "Do zaplanowania",
        skip + prepare + (entry ? action("Szczegóły dania","meal-recipe",{slot:index}) + (day.day<=ctx.today?action(consumed?"Cofnij spożycie":"Oznacz jako zjedzone","meal-consumption",{slot:index}):"")+(recipeForMeal(entry,ctx.built,ctx.registry.recipes) ? action("Gotuj","cooking-meal",{slot:index}) : "")+ (locked?"":action("Zamienniki","swaps",{slot:index})+(!cooked && !consumed?action("Przenieś","move-meal",{slot:index}):"")) + (day.day <= ctx.today && !ctx.registry.cooks?.some(c=>c.id===day.day+"-"+index) ? action("Ugotowane","cook",{slot:index}) : "") : "") + (entry?action(locked?"Odblokuj":"Zablokuj","meal-lock",{slot:index}):"") + (locked?"":action((entry ? "Zmień " : "Dodaj ") + slotObjects[index], "meal", { slot: index })),index);
    }), "Brak posiłków.") + nutrition) + consumedNutritionCard(ctx) + card("Reguły dnia", warnings(ctx, day.day)) + "</div>";
}

function shopping(ctx) {
  const a = ctx.analysis;
  const first = a.historical ? "Tydzień historyczny. Wydatki pozostają dostępne."
    : "Plan od " + dayLabel(a.firstActiveDate) + ". W dniu zakupu sprawdź terminy z etykiet.";
  const cycles = a.shopping.map((cycle, i) => card("Cykl " + (i + 1) + " · " + dayLabel(cycle.start) + " – " + dayLabel(cycle.end),
    `<p class="muted">Przygotuj listę ${dayLabel(cycle.prepareOn)} · ${pln(cycle.cost)}${cycle.unknownCosts ? " + brak cen: " + cycle.unknownCosts : ""}</p>` +
    list(cycle.lines.map((line, j) => {
      const saved = ctx.plan.items.findIndex(item => item.cycleStart === cycle.start && item.name === line.name);
      return row(line.name, [
      "Potrzeba " + qty(line.required) + " " + line.unit,
      "Kup " + purchaseDisplayLabel(plannedPurchase(line)) + (line.packages ? " · razem "+qty(line.purchaseQuantity)+" "+line.unit : ""),
      line.reusedQuantity ? "na kolejne posiłki " + qty(line.reusedQuantity) + " " + line.unit : "",
      line.remainingPackagesQuantity ? "pozostanie " + qty(line.remainingPackagesQuantity) + " " + line.unit : "",
      line.reasons.includes("restock") ? "MIN/MAX" : "", line.cost != null ? pln(line.cost) + (line.priceSource === "receipt" ? " wg paragonu" : "") : "brak ceny"
      ].filter(Boolean).join(" · "), (line.packageOrders?.length ? action("Opakowania","package-options",{cycle:i,line:j}) : "") + (saved < 0 ? action("Na listę", "cycle-add", { cycle: i, line: j })
        : action("Na liście", "shopping-item", { index: saved })));
    }), "Brak potrzeb zakupowych.")));
  return head("Zakupy",action("Porównaj z listą","sync-shopping")+action("Zapisz offline","offline-save")+action("Synchronizuj offline","offline-sync")+action("Usuń kopię offline","offline-clear")) + period(ctx) + `<p class="muted section-title">${h(first)}</p><div class="grid two">${cycles.join("")}` +
    card("Lista zakupów", list(ctx.plan.items.map((item, i) => row(item.name,
      [item.amount, item.cycleStart ? "cykl od " + dayLabel(item.cycleStart) : "", item.price != null ? pln(item.price) : "", item.bought ? "Kupione" : ""].filter(Boolean).join(" · "),
      action(item.bought ? "Odznacz" : "Kupione", "bought", { index: i }) + action("Edytuj", "shopping-item", { index: i }))),
    "Lista jest pusta."), action("Dodaj pozycję", "shopping-item", {}, "")) +
    card("Bilans składników", list(a.ingredientBalance.map(item => row(item.name, [
      "Potrzeba " + qty(item.required) + " " + item.unit, "z zapasu " + qty(item.stockUsed),
      "z reszt opakowań " + qty(item.packageRemainderUsed), "brak do pokrycia nowymi opakowaniami " + qty(item.toBuyForMeals)
    ].join(" · "), item.excluded ? pill("Składnik wykluczony", "bad") : "")), "Brak składników do rozliczenia.")) + "</div>";
}

function stock(ctx) {
  const { registry, analysis } = ctx;
  const productMap = new Map(registry.products.map(product => [product.id, product]));
  const lots = analysis.deadlines.filter(item => ctx.stockFilter === "all" || ctx.stockFilter === item.location);
  const losses=summarizeWaste(registry.waste || [],ctx.week);
  return head("Zapasy", action("Dodaj partię", "edit", { collection: "stocks" }, "") +
    action("Dodaj produkt", "edit", { collection: "products" }) + action("Kod kreskowy","barcode")) + period(ctx) +
    `<div class="tab-strip" aria-label="Miejsce przechowywania">${tab("Wszystkie", "stock-filter", "all", ctx.stockFilter)}
    ${Object.entries(locations).map(([key, label]) => tab(label, "stock-filter", key, ctx.stockFilter)).join("")}</div><div class="grid two">` +
    card("Partie · FEFO", list(lots.map(lot => row(lot.name,
      [qty(lot.quantity) + " " + lot.unit, locations[lot.location], lot.expiresOn ? "etykieta " + dayLabel(lot.expiresOn) : "brak daty z etykiety", lot.useDates.length ? "zaplanowane na " + lot.useDates.map(dayLabel).join(", ") : "", lot.deadline ? "wykorzystaj do " + dayLabel(lot.deadline) : "bez terminu", lot.label,
        lot.openedOn ? "otwarte " + dayLabel(lot.openedOn) : "",
        lot.plannedUsed ? "w planie " + qty(lot.plannedUsed) + " " + lot.unit + " · wolne " + qty(analysis.reservations?.find(row=>row.id===lot.id)?.free ?? lot.remaining) + " " + lot.unit : ""].filter(Boolean).join(" · "),
      (["soon", "expired"].includes(lot.status) ? pill(lot.status === "soon" ? "Bliski termin" : "Po terminie", lot.status === "soon" ? "warn" : "bad") : "") +
      edit("stocks", lot.id)+(!lot.openedOn?action("Otwórz opakowanie","open-package",{id:lot.id}):"")+action("Przenieś","transfer-stock",{id:lot.id})+action("Zapisz stratę","log-waste",{id:lot.id}))), "Brak partii w tej lokalizacji."), action("Rozchód FEFO", "consume")) +
    card("Katalog · MIN/MAX", list(analysis.inventory.map(item => {
      const product = productMap.get(item.productId);
      return row(item.name, [qty(item.onHand) + " " + item.unit + " dostępne", "MIN " + qty(item.min) + " / MAX " + qty(item.max),
        product.barcode ? "EAN " + product.barcode : "", product.packSize ? "opak. " + qty(product.packSize) + " " + product.unit : "",
        product.packPrice != null ? pln(product.packPrice) : ""].filter(Boolean).join(" · "),
      (product.addedAlcohol ? pill("Dodany alkohol", "bad") : "") +
      (item.plannedOverMax ? pill("Opakowanie podniesie stan ponad MAX", "warn") : "") +
      (item.status === "low" ? pill("Poniżej MIN", "warn") : item.status === "high" ? pill("Powyżej MAX", "warn") : "") +
      edit("products", item.productId));
    }), "Dodaj produkt, aby zapisywać partie i opakowania.")) +
    card("Straty w tygodniu",losses.items.length?
      "<p>"+h(losses.items.length+" wpisów · "+pln(losses.cost)+(losses.unknownCost?" · bez kosztu: "+losses.unknownCost:""))+"</p>"+
      "<p>"+h(Object.entries(losses.reasons).sort((a,b)=>b[1]-a[1]).map(([key,count])=>wasteReasons[key]+" ("+count+")").join(" · "))+"</p>"+
      list(losses.items.map(item=>row(item.name,[dayLabel(item.date),qty(item.quantity)+" "+item.unit,wasteReasons[item.reason],
        item.preventable===true?"Można zapobiec":"",item.cost==null?"Koszt nieznany":pln(item.cost),item.notes].filter(Boolean).join(" · "))),"")
      : empty("Brak wpisów strat w tym tygodniu."))+ "</div>";
}

const recipeArtPositions = new Map([
  ["owsianka", "0% 0%"],
  ["skyr", "50% 0%"],
  ["kasza", "100% 0%"],
  ["gruszka", "0% 100%"],
  ["tosty", "50% 100%"]
]);

export function recipeArt(recipe, source) {
  if (source==="custom" && /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+={0,2}$/.test(recipe.photo || "")) {
    return `<img class="recipe-art recipe-art-photo" src="${h(recipe.photo)}" alt="" decoding="async" loading="lazy">`;
  }
  if (source === "custom" && casedName(recipe.name) === "chlebki twarogowo-owsiane bez mąki") {
    return '<img class="recipe-art recipe-art-photo" src="/chlebki-twarogowe.webp" width="720" height="480" alt="" decoding="async" loading="lazy">';
  }
  const position = (source === "built" && recipeArtPositions.get(recipe.id)) || "100% 100%";
  return `<span class="recipe-art" style="--recipe-position:${position}" aria-hidden="true"></span>`;
}

export function recipeBookRow(recipe, source) {
  const subtitle = source === "custom"
    ? [recipe.servings + " porcji", recipe.minutes + " min", recipe.portable ? "Na wynos" : "",
      recipe.rating ? "Ocena " + recipe.rating + "/5" : ""].filter(Boolean).join(" · ")
    : recipe.minutes + " min · Wbudowany";
  return `<li class="list-row illustrated-recipe">
    ${recipeArt(recipe, source)}<div><strong>${h(recipe.name)}</strong><small>${h(subtitle)}</small></div>
    <div class="actions">${action("Otwórz", "recipe", { id: recipe.id, source })}
    ${source === "custom" ? edit("recipes", recipe.id) : ""}</div></li>`;
}

function recipes() {
  return head("Książka kucharska", action("Dodaj przepis", "edit", { collection: "recipes" }, "")) +
    `<section class="card recipe-book">
      <label for="recipe-query">Szukaj przepisów</label>
      <input type="search" id="recipe-query" placeholder="Nazwa lub składnik" maxlength="80"
        autocomplete="off" aria-controls="recipe-results">
      <div class="recipe-toolbar">
        <div class="recipe-modes" role="group" aria-label="Tryb doładowania przepisów">
          <button type="button" id="recipe-mode-auto" data-action="recipe-mode" data-mode="AUTO"
            aria-pressed="true" aria-controls="recipe-results">Automatyczne</button>
          <button type="button" id="recipe-mode-manual" data-action="recipe-mode" data-mode="MANUAL"
            aria-pressed="false" aria-controls="recipe-results">Ręczne</button>
        </div>
        <p class="muted" id="recipe-count" role="status"></p>
        <div id="recipe-more" hidden>
          <button type="button" id="recipe-more-button" data-action="recipe-more" aria-controls="recipe-results">Pokaż więcej</button>
        </div>
      </div>
      <p id="recipe-auto-unavailable" class="muted" hidden>Automatyczne doładowanie jest niedostępne. Użyj przycisku Pokaż więcej.</p>
      <p class="empty" id="recipe-empty" hidden></p>
      <ul class="list" id="recipe-results"></ul>
      <p class="muted" id="recipe-sentinel" hidden>Więcej przepisów poniżej</p>
    </section>`;
}

function prep(ctx) {
  const ordered=[...ctx.registry.prep].sort((a,b)=>a.prepOn.localeCompare(b.prepOn));
  const tomorrow=isoAdd(ctx.today,1);
  const listFor=records=>list(records.map(item=>{
    const recipe=ctx.registry.recipes.find(row=>row.id===item.recipeId) || ctx.built.find(row=>row.id===item.recipeId);
    return `<li class="list-row illustrated-recipe">${recipe ? recipeArt(recipe,ctx.built.includes(recipe)?"built":"custom") : ""}<div>
      <strong>${h(item.name)}</strong><small>${h([dayLabel(item.prepOn)+" → "+dayLabel(item.useOn),
        item.portions+" porcji",item.targets ? prepPortionBalance(item).free+" wolnych" : "",item.minutes+" min",item.activeMinutes!=null ? item.activeMinutes+" min aktywnie" : "",
        locations[item.location],item.deadline ? "termin "+dayLabel(item.deadline) : "brak terminu",
        item.origin==="generated" ? "Automatyczne" : "Ręczne"].filter(Boolean).join(" · "))}</small>
      ${item.targets ? '<small>'+h(item.targets.map(target=>target.meal.slice(0,10)+" · "+slots[Number(target.meal.at(-1))]+" · "+target.portions+" porcji").join(", "))+'</small>' : ""}
      ${item.instructions ? '<details><summary>Instrukcje</summary><p>'+h(item.instructions)+'</p></details>' : ""}</div>
      <div class="actions">${pill(statuses[item.status])}
      ${item.status!=="used" ? action(item.status==="planned"?"Gotowe":"Zużyte","prep-status",{id:item.id}) : ""}
      ${edit("prep",item.id)}</div></li>`;
  }),"Brak zadań.");
  const planned=ordered.filter(item=>item.status==="planned");
  return head("Meal prep",action("Podgląd z jadłospisu","preview-meal-prep")+action("Dodaj zadanie","edit",{collection:"prep"},""))+
    period(ctx)+'<div class="grid two">'+[
      ["Do przygotowania dzisiaj",planned.filter(row=>row.prepOn===ctx.today)],
      ["Do przygotowania jutro",planned.filter(row=>row.prepOn===tomorrow)],
      ["Kolejne dni",planned.filter(row=>row.prepOn>tomorrow)],
      ["Gotowe porcje",ordered.filter(row=>row.status==="ready" && (!row.deadline || row.deadline>=ctx.today))],
      ["Wykorzystane",ordered.filter(row=>row.status==="used")],
      ["Wymagają decyzji",ordered.filter(row=>row.status==="planned" && row.prepOn<ctx.today ||
        row.status==="ready" && row.deadline && row.deadline<ctx.today)]
    ].map(([label,rows])=>card(label,listFor(rows))).join("")+"</div>";
}

function receipts(ctx) {
  const sorted = [...ctx.registry.receipts].sort((a, b) => b.date.localeCompare(a.date));
  const productIds = new Set(ctx.analysis.priceHistory.filter(item => item.productId).map(item => item.productId));
  const products = ctx.registry.products.filter(item => productIds.has(item.id) || compareShopPrices(item,sorted,ctx.today).length);
  const selectedProduct=products.find(item=>item.id===ctx.priceFilter);
  const history = ctx.analysis.priceHistory.filter(row => ctx.priceFilter === "all" || row.productId === ctx.priceFilter ||
    (!row.productId && selectedProduct?.unit===row.unit &&
      [selectedProduct.name,...selectedProduct.aliases].some(alias=>casedName(alias)===casedName(row.name))));
  const ranked=selectedProduct?compareShopPrices(selectedProduct,sorted,ctx.today):[];
  return head("Paragony", action("Skanuj paragon","scan",{},"") + action("Dodaj paragon", "edit", { collection: "receipts" }, "")) +
    card("Rejestr", list(sorted.map(receipt => {
      const received=new Set((ctx.registry.intakes || []).filter(entry=>entry.receiptId===receipt.id).map(entry=>entry.index));
      const total=receipt.lines.length;
      const progress=received.size ? "Przyjęte pozycje: "+received.size+" / "+total : "Do przyjęcia";
      return row(receipt.shop,[dayLabel(receipt.date),receipt.number,
        pln(receipt.lines.reduce((sum,line)=>sum+cents(line.total),0)/100),progress,
        receipt.alreadyCounted?"Ujęty na liście zakupów":""].filter(Boolean).join(" · "),
        (received.size<total?action(received.size?"Przyjmij pozostałe":"Przyjmij do zapasów","receive",{id:receipt.id}):"")+
        (received.size?pill(received.size===total?"Przyjęto":"Częściowo przyjęto"):edit("receipts",receipt.id)));
    }),"Brak zapisanych paragonów.")) + `<h2 class="section-title">Historia cen jednostkowych</h2><section class="card">
      <label>Produkt<select id="price-filter"><option value="all">Wszystkie</option>${products.map(item =>
        `<option value="${h(item.id)}" ${item.id === ctx.priceFilter ? "selected" : ""}>${h(item.name)}</option>`).join("")}</select></label>` +
      (selectedProduct?card("Ostatnie ceny według sklepu",list(ranked.map(entry=>
        row(entry.shop,dayLabel(entry.date)+" · "+pln(entry.price)+" / "+entry.unit)),"Brak zapisanych cen.")):"")+
      (history.length ? `<div class="table-scroll"><table><thead><tr><th>Data</th><th>Produkt</th><th>Sklep</th><th>Cena jednostkowa</th></tr></thead>
      <tbody>${history.map(item => `<tr><td>${h(dayLabel(item.date))}</td><td>${h(item.name)}</td><td>${h(item.shop)}</td>
        <td>${pln(item.perUnit)} / ${item.unit === "g" ? "kg" : item.unit === "ml" ? "l" : "szt."}</td></tr>`).join("")}</tbody></table></div>`
        : empty("Dodaj paragon, aby zobaczyć ceny jednostkowe.")) + "</section>";
}

function budget(ctx) {
  const values = ctx.analysis.budget;
  return head("Budżet", action("Zmień limit tygodnia", "budget", {}, "")+action("Podsumowanie miesiąca","monthly-budget")) + period(ctx) + `<div class="metrics">
    ${metric("Limit", pln(values.limit))}${metric("Wydano", pln(values.actual))}
    ${metric("Pozostało", pln(values.remaining))}${metric("Szacunek zakupów", pln(values.estimatedPurchases))}
    </div><div class="grid two">` +
    card("Wydatki tygodnia", `<progress value="${Math.min(values.actual, values.limit || 1)}" max="${values.limit || 1}" aria-label="Wykorzystanie budżetu"></progress>` +
      list([row("Paragony doliczone", pln(values.receiptExpenses)), row("Kupione pozycje z listy", pln(values.legacy)),
        row("Paragony łącznie", pln(values.receiptGross)),
        ...(values.missingManualPrices ? [row("Kupione pozycje bez ceny", String(values.missingManualPrices))] : [])], "")) +
    card("Koszt planowanych zakupów", list(ctx.analysis.shopping.map(cycle => row(
      dayLabel(cycle.start) + " – " + dayLabel(cycle.end),
      pln(cycle.cost) + (cycle.unknownCosts ? " · pozycji bez ceny: " + cycle.unknownCosts : "")
    )), "") + (values.unknownCosts ? `<p class="muted">Pozycje bez oszacowanej ceny: ${values.unknownCosts}.</p>` : ""),
    link("Cykle zakupów", "zakupy")) + "</div>";
}

function monitoring(ctx) {
  const ordered = [...ctx.registry.logs].sort((a, b) => b.date.localeCompare(a.date));
  const weights = ordered.filter(item => item.weight != null);
  const prior = weights.length > 1 ? weights[0].weight - weights.at(-1).weight : null;
  const activity = ordered.filter(item => item.date >= ctx.week && item.date <= isoAdd(ctx.week, 6));
  const totalMinutes = activity.reduce((sum, entry) => sum + (entry.minutes || 0), 0);
  const stepCount = activity.reduce((sum, entry) => sum + (entry.steps || 0), 0);
  const minutesByDay = Array.from({ length: 7 }, (_, index) => activity.filter(entry => entry.date === isoAdd(ctx.week, index))
    .reduce((sum, item) => sum + (item.minutes || 0), 0));
  const chartMax = Math.max(1, ...minutesByDay);
  return head("Monitoring", action("Dodaj wpis", "edit", { collection: "logs" }, "")) + period(ctx) +
    `<div class="metrics">${metric("Ostatnia masa", weights.length ? qty(weights[0].weight) + " kg" : "—")}
    ${metric("Zmiana od pierwszego wpisu", prior === null ? "—" : (prior > 0 ? "+" : "") + qty(prior) + " kg")}
    ${metric("Aktywność w tygodniu", qty(totalMinutes) + " min")}${metric("Kroki w tygodniu", qty(stepCount))}</div>` +
    '<div class="grid two">' + card("Dziennik", list(ordered.map(item => row(dayLabel(item.date), [
      item.weight != null ? qty(item.weight) + " kg" : "", item.activity, item.minutes ? item.minutes + " min" : "",
      item.steps != null ? qty(item.steps) + " kroków" : "", item.notes
    ].filter(Boolean).join(" · "), edit("logs", item.id))), "Brak wpisów.")) +
    card("Minuty aktywności", `<div class="chart" role="list" aria-label="Minuty w poszczególnych dniach">${minutesByDay.map((value, i) =>
      `<div role="listitem" class="chart-col"><strong>${value}</strong><div class="bar-track"><div class="bar" style="--bar:${100 * value / chartMax}%"></div></div><span>${shortDays[i]}</span></div>`
    ).join("")}</div>`) + "</div>";
}

function profile(ctx) {
  const value = ctx.registry.profile;
  return head("Profil", edit("profile", "profile", "Edytuj profil i reguły") + action("Wagi generatora","menu-weight-profile") + action("Kopie zapasowe","backup") + action("Eksport CSV","export-csv") + action("Odtwórz kopię","restore-backup")) + card("Reguły planowania", list([
    row("Nazwa", value.name || "Nie ustawiono"), row("Posiłki dziennie", value.mealsPerDay),
    row("Domyślny budżet nowego tygodnia", pln(value.weeklyBudget)),
    row("Cykle i wyprzedzenie listy", "2–3 dni · preferowany pierwszy cykl " + value.cycleDays + " dni · lista " + value.listLeadDays + " dni wcześniej"),
    row("Limit planistyczny dla świeżych i otwartych", "Do " + value.freshDays + " dni. Krótszy termin z etykiety ma pierwszeństwo."),
    row("Przygotowanie dwóch śniadań", value.morningMinutes + " min"),
    row("II śniadanie w dni robocze", value.portableWeekdays ? "Stałe, na wynos" : "Reguła wyłączona"),
    row("Dodany alkohol", "Wykluczony z przepisów i nowych posiłków ze składnikami oznaczonymi w katalogu")
  ], ""));
}

const views = { pulpit: dashboard, plan: calendar, zakupy: shopping, zapasy: stock, przepisy: recipes, prep, paragony: receipts,
  leki:()=>head("Leki i suplementy")+'<div id="medication-screen" aria-live="polite">Ładowanie…</div>',
  budzet: budget, monitoring, nawodnienie:()=>head("Nawodnienie")+'<div id="hydration-screen" aria-live="polite">Pobieram dziennik…</div>', profil: profile };

export function renderPage(page, ctx) {
  return (views[page] || dashboard)(ctx);
}
