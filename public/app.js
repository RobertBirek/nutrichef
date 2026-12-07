import { createRecipePagination, RECIPE_ROOT_MARGIN } from "./recipe-pagination.js";
import { renderIcon } from "./icons.js";
import { OFFLINE_KEY, readOfflineShopping, mergeOfflineShopping } from "./offline.js";
import { recipes as built } from "./recipes.js";
import { gramsPerPiece, weighMealIngredients, mealIngredientLabel, lastProductPurchase, scannedPurchaseHint, purchaseProduct, purchaseOptions, packageLabel, plannedPurchase, scannedCatalogPackage, normalizePurchase, readPurchase, purchaseLabel, availableLeftover, prepPortionBalance, cookFromStock, recipePreference, analyze, isoAdd, locations, amount, unitNames, normalizeBarcode, menuPriorities, defaultMenuWeights, menuWeightLabels, estimateRecipeNutrition, completeRecipeNutrition, receiptLineCents, nameKey, dashboardWidgets, dashboardLayout, recipeForMeal, customRecipeMeal, recipeTimeMeta, mealMorningTime, mealIngredientsAfterPrep, remainingTimerSeconds, plannerNotices, noticeKinds, searchTerms, matchesSearch, wasteReasons, mealConsumption, mealLocked, analyzeAcrossWeeks, availableForMeal, matchProduct, stockDeadline } from "./domain.js";
import { nav, slots, statuses, h, qty, pln, dayLabel, action, recipeArt, recipeBookRow, renderPage, validationPanel } from "./views.js";

import { mountMedications } from "./medications.js";
import { mountHydration } from "./hydration.js";

const $ = id => document.getElementById(id);
const view = $("view");
const modal = $("modal");
for (const button of document.querySelectorAll("button[data-compact-label]")) {
  button.outerHTML = action(button.dataset.compactLabel, button.dataset.action, {}, button.className);
}
installActionTooltips();
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", dateStyle: "short" }).format(new Date());
const dayOfWeek = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
const activeWeek = isoAdd(today, -dayOfWeek);
const weeks = new Map();
const modeKey = "nutrichef-theme";
const oldKey = "nutrichef-planner-v1";
const defaults = { week: activeWeek, day: dayOfWeek, stockFilter: "all", priceFilter: "all" };
let settings = { ...defaults };
let registry = null;
let loading = false;
let saving = false;
let opener = null;
let legacy = [];
try {
  const local = JSON.parse(localStorage.getItem(oldKey)) || {};
  legacy = Object.entries(local).filter(([date, row]) => /^20\d\d-\d\d-\d\d$/.test(date) && row &&
    (row.items?.length || Object.values(row.days || {}).some(day => Object.keys(day).length) || row.budget !== 400));
  document.documentElement.dataset.theme = localStorage.getItem(modeKey) ||
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
} catch {
  document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
$("import-button").hidden = !legacy.length;

function currentPage() {
  const id = location.hash.slice(1);
  return nav.some(([key]) => key === id) ? id : "pulpit";
}

function setStatus(message) { $("status").textContent = message; }

function showDialog(title, body) {
  if (!modal.open) opener = document.activeElement;
  modal.innerHTML = `<header class="dialog-head"><h2 id="modal-title">${h(title)}</h2>
    ${action("Zamknij", "close-icon")}</header>${body}
    <p class="form-error" id="form-error" role="alert" hidden></p>`;
  if (!modal.open) modal.showModal();
}

modal.addEventListener("close", () => { if (opener?.isConnected) opener.focus(); });
modal.addEventListener("cancel", event => { if (saving) event.preventDefault(); });

function dialogError(message) {
  const node = $("form-error");
  if (node) {
    node.hidden = false;
    node.textContent = message;
  }
}

async function request(path, method = "GET", data = null) {
  const response = await fetch(path, {
    method, cache: "no-store",
    ...(data ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {})
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || "Brak połączenia z planerem.");
    error.status = response.status;
    throw error;
  }
  return result;
}

const hydration=mountHydration({request,showDialog,modal,dialogError,setStatus,registry:()=>registry?.data});
const medications=mountMedications(request);
function hydrateView() {
  const page=currentPage();
  if (page==="leki") void medications.render();
  if (page==="pulpit") void medications.dashboard().catch(()=>{});
  if (page==="nawodnienie") void hydration.loadDashboard().then(()=>hydration.refreshHistory())
    .catch(error=>{ const node=$("hydration-screen"); if(node) node.textContent=error.message; });
  if (page==="pulpit") {
    hydration.updateWidget();
    if (!hydration.dashboard()) void hydration.loadDashboard().catch(error=>{
      const node=$("hydration-widget"); if(node) node.textContent=error.message;
    });
  }
}
setInterval(()=>{
  if(!document.hidden && registry && !registry.data.profile.noticeMuted?.includes("hydration"))
    void hydration.loadDashboard().catch(()=>{});
},30000);

function readWeek(week) { return request("/api/weeks/" + week); }

function active() {
  return registry && weeks.get(settings.week);
}

const noticeStorageKey="nutrichef-notice-status";
let noticeStates={};
try { noticeStates=JSON.parse(sessionStorage.getItem(noticeStorageKey)) || {}; } catch { /* Session storage is optional. */ }

let reservationCalendar=[];
function context() {
  const analysis=analyzeAcrossWeeks(settings.week,active().state,registry.data,built,today,reservationCalendar);
  const notices=plannerNotices(analysis,registry.data,today);
  if (!registry.data.profile.noticeMuted?.includes("hydration")) for(const reminder of hydration.dashboard()?.reminders ?? [])
    notices.push({id:reminder.id,kind:"hydration",title:reminder.message,detail:"Dziennik napojów",route:"nawodnienie"});
  const visibleNotices=notices.filter(item=>!noticeStates[item.id]?.until || noticeStates[item.id].until<=Date.now());
  return {...settings,today,plan:active().state,registry:registry.data,built,analysis,
    notices:visibleNotices,unreadNotices:visibleNotices.filter(item=>!noticeStates[item.id]?.read).length};

}

function navLink([key, label, icon], page, mobile = false) {
  return `<a href="#${key}" ${key === page ? 'aria-current="page"' : ""}>
    <span class="nav-icon">${renderIcon(icon)}</span><span>${mobile && key === "plan" ? "Plan" : label}</span></a>`;
}

let recipeMatches = [];
const recipeScrollport = $("content");
const recipeMobileLayout = window.matchMedia("(width < 1000px)");

const currentRecipeScrollport = () => recipeMobileLayout.matches ? recipeScrollport : document;

function recipeScrollMeasurement() {
  const port = currentRecipeScrollport();
  const scroller = port === document ? document.scrollingElement : port;
  const dimensions = [innerWidth, innerHeight, scroller?.clientHeight, scroller?.scrollHeight];
  return { port, offset: scroller?.scrollTop,
    geometry: dimensions.every(Number.isFinite) ? dimensions.join(":") : undefined };
}

function recipeObserverAdapter() {
  if (typeof IntersectionObserver !== "function") return undefined;
  try {
    new IntersectionObserver(() => {}).disconnect();
  } catch {
    return undefined;
  }
  return (sentinel, port, notify) => {
    const observer = new IntersectionObserver(notify, {
      root: port === document ? null : port, rootMargin: RECIPE_ROOT_MARGIN
    });
    try {
      observer.observe(sentinel);
    } catch (error) {
      observer.disconnect();
      throw error;
    }
    return () => { observer.takeRecords(); observer.disconnect(); };
  };
}

const recipePagination = createRecipePagination({
  observe: recipeObserverAdapter(),
  isCurrent: (sentinel, count, observedPort) => currentPage() === "przepisy" && active() &&
    $("recipe-sentinel") === sentinel && $("recipe-results")?.childElementCount === count &&
    (observedPort === undefined || observedPort === currentRecipeScrollport()),
  append: appendRecipeRows,
  onFallback: updateRecipeControls
});

function matchesRecipe(terms, recipe) {
  return matchesSearch(terms, recipe.name,
    recipe.ingredients.map(item => Array.isArray(item) ? item[0] : item.name).join(" "));
}

function updateRecipeBook(reset = false) {
  const query = $("recipe-query").value;
  const terms = searchTerms(query);
  const own = registry.data.recipes.map(recipe => ({ recipe, source: "custom" }));
  const builtIn = built.map(recipe => ({ recipe, source: "built" }));
  recipeMatches = [...own, ...builtIn].filter(({ recipe }) => !terms.length || matchesRecipe(terms, recipe));
  recipePagination.update({ query, total: recipeMatches.length, sentinel: $("recipe-sentinel") }, reset);
  const empty = $("recipe-empty");
  empty.hidden = recipeMatches.length > 0;
  empty.textContent = terms.length ? "Brak przepisów pasujących do wyszukiwania." : "Brak przepisów.";
  $("recipe-results").replaceChildren();
  appendRecipeRows(0, recipePagination.state().count);
}

function updateRecipeControls() {
  const { mode, count, total, supported } = recipePagination.state();
  const auto = $("recipe-mode-auto"), manual = $("recipe-mode-manual");
  auto.setAttribute("aria-pressed", String(mode === "AUTO"));
  auto.disabled = !supported;
  manual.setAttribute("aria-pressed", String(mode === "MANUAL"));
  $("recipe-auto-unavailable").hidden = supported;
  $("recipe-more").hidden = mode !== "MANUAL";
  $("recipe-more-button").disabled = count === total;
  $("recipe-sentinel").hidden = mode !== "AUTO" || count === total;
  $("recipe-count").textContent = count ? `Wyświetlono ${count} z ${total}` : "Brak wyników";
  recipePagination.layout(recipeScrollMeasurement());
}

function appendRecipeRows(start, end, manual = false) {
  const list = $("recipe-results");
  const rows = recipeMatches.slice(start, end).map(({ recipe, source }) => recipeBookRow(recipe, source));
  list.insertAdjacentHTML("beforeend", rows.join(""));
  if (manual) list.children[start]?.querySelector("button")?.focus({ preventScroll: true });
  updateRecipeControls();
}

function mountRecipeBook() {
  const query = $("recipe-query");
  query.value = recipePagination.state().query;
  query.addEventListener("input", () => updateRecipeBook(true));
}

function syncRecipeLayout() {
  if (recipePagination.state().active) recipePagination.layout(recipeScrollMeasurement());
}
function onRecipeScroll(event) {
  if (event.isTrusted && recipePagination.state().active) recipePagination.scroll(event.target, recipeScrollMeasurement());
}
window.addEventListener("scroll", onRecipeScroll, { passive: true });
recipeScrollport.addEventListener("scroll", onRecipeScroll, { passive: true });
window.addEventListener("resize", syncRecipeLayout, { passive: true });
recipeMobileLayout.addEventListener("change", syncRecipeLayout);

function render() {
  const page = currentPage();
  $("side-nav").innerHTML = nav.map(item => navLink(item, page)).join("");
  $("bottom-nav").innerHTML = nav.slice(0, 4).map(item => navLink(item, page, true)).join("") +
    `<button type="button" data-action="more" class="${nav.slice(4).some(([key]) => key === page) ? "selected" : ""}">
      <span class="nav-icon">${renderIcon("ellipsis")}</span><span>Więcej</span></button>`;
  if (page === "przepisy" && active()) {
    if (!$("recipe-query")) {
      view.innerHTML = renderPage(page);
      mountRecipeBook();
    }
    updateRecipeBook();
    return;
  }
  recipePagination.leave();
  recipeMatches = [];
  view.innerHTML = active() ? renderPage(page, context()) : '<p class="card">Pobieram dane planera…</p>';
  if(active()) hydrateView();
}

async function load(silent = false) {
  if (loading || saving || (silent && (document.hidden || modal.open || document.activeElement?.matches("input, select, textarea")))) return;
  const week = settings.week;
  const oldRegistry = registry?.revision;
  const oldWeek = weeks.get(week)?.revision;
  loading = true;
  try {
    const [nextRegistry, nextWeek, nextCalendar] = await Promise.all([request("/api/registry"), readWeek(week),request("/api/reservations")]);
    if (saving || (silent && modal.open)) return;
    if (nextRegistry.revision >= (registry?.revision || 0)) registry = nextRegistry;
    if (nextWeek.revision >= (weeks.get(week)?.revision || 0)) weeks.set(week, nextWeek);
    const calendarChanged=JSON.stringify(reservationCalendar)!==JSON.stringify(nextCalendar);
    reservationCalendar=nextCalendar;
    if (!silent || calendarChanged || registry.revision !== oldRegistry || nextWeek.revision !== oldWeek) {
      if (settings.week === week) render();
    }
    if (!silent || registry.revision !== oldRegistry || nextWeek.revision !== oldWeek) setStatus("Dane zsynchronizowane.");
  } catch (error) {
    if (!active()) view.innerHTML = `<p class="card">${h(error.message)}</p>`;
    if (!silent) setStatus(error.message);
  } finally {
    loading = false;
    if (week !== settings.week) void load();
  }
}

let keepDialog = false;
let pendingRestore=null;
let pendingReceipt=null;
modal.addEventListener("close",()=>{pendingRestore=null;pendingReceipt=null;});
async function perform(operation) {
  keepDialog = false;
  if (saving) return;
  saving = true;
  const formControls = [...modal.querySelectorAll("button[type=submit]")];
  formControls.forEach(control => { control.disabled = true; });
  setStatus("Zapisuję…");
  try {
    const beforeDays = active()?.state.days;
    const result = await operation();
    if (modal.open && !keepDialog) modal.close();
    render();
    setStatus(typeof result === "string" ? result : "Zapisano.");
    if (active() && JSON.stringify(beforeDays)!==JSON.stringify(active().state.days) && shoppingDiff(context()).length) {
      await openWorkflow("sync-shopping",{});
    }
  } catch (error) {
    if (error.status === 409) {
      try {
        const [current, plan] = await Promise.all([request("/api/registry"), readWeek(settings.week)]);
        registry = current;
        weeks.set(settings.week, plan);
      } catch {
        // Keep the conflict message and retain the user's dialog.
      }
    }
    dialogError(error.message);
    setStatus(error.message);
    if (!modal.open) render();
  } finally {
    saving = false;
    formControls.forEach(control => { control.disabled = false; });
  }
}

async function saveWeek(week, revision, state) {
  weeks.set(week, await request("/api/weeks/" + week, "PUT", { revision, state }));
}

function changeWeek(mutator) {
  const week = settings.week;
  const snapshot = weeks.get(week);
  const state = structuredClone(snapshot.state);
  mutator(state);
  return saveWeek(week, snapshot.revision, state);
}

async function saveRegistry(actionName, data) {
  const profileChanged = data.collection === "profile";
  const result = await request("/api/registry", "POST", { action: actionName,
    expected_revision: registry.revision, ...data });
  registry = { data: result.data, revision: result.revision };
  if (profileChanged) {
    for (const [week, plan] of weeks) {
      if (!plan.revision) weeks.set(week, { ...plan, state: { ...plan.state, budget: result.data.profile.weeklyBudget } });
    }
  }
  return result.changed;
}

const input = (label, name, val, opts = {}) => `<label>${h(label)}<input name="${h(name)}" type="${h(opts.type || "text")}"
  value="${h(val)}" ${opts.required ? "required" : ""} ${opts.maxLength ? 'maxlength="' + opts.maxLength + '"' : ""}
  ${opts.min != null ? 'min="' + opts.min + '"' : ""} ${opts.max != null ? 'max="' + opts.max + '"' : ""}
  ${opts.step ? 'step="' + opts.step + '"' : ""}></label>`;
const text = (label, name, val, maxLength, required = false) => input(label, name, val, { maxLength, required });
const num = (label, name, val, max, min = 0, step = "0.001", required = false) => input(label, name, val, { type: "number", min, max, step, required });
const date = (label, name, val, required = false) => input(label, name, val, { type: "date", required });
const area = (label, name, val, maxLength, required = false) => `<label>${h(label)}<textarea name="${h(name)}"
  maxlength="${maxLength}" ${required ? "required" : ""}>${h(val)}</textarea></label>`;
const select = (label, name, val, options, required = false) => `<label>${h(label)}<select name="${h(name)}" ${required ? "required" : ""}>
  ${options.map(([key, title]) => `<option value="${h(key)}" ${String(val ?? "") === String(key) ? "selected" : ""}>${h(title)}</option>`).join("")}</select></label>`;
const check = (label, name, checked) => `<label class="check"><input type="checkbox" name="${h(name)}" ${checked ? "checked" : ""}>${h(label)}</label>`;
const columns = (...fields) => '<div class="form-columns">' + fields.join("") + "</div>";
const units = unitNames.map(unit => [unit, unit]);
const places = Object.entries(locations);
const yesNo = [["", "Nieustalone"], ["true", "Tak"], ["false", "Nie"]];
const productOptions = () => registry.data.products.map(product => [product.id, product.name + " · " + product.unit]);
const customOptions = () => registry.data.recipes.map(recipe => [recipe.id, recipe.name]);
const nutritionFields = [["kcal", "kcal", 10000], ["protein", "Białko (g)", 500], ["fat", "Tłuszcz (g)", 500], ["carbs", "Węglowodany (g)", 1000], ["fiber", "Błonnik (g)", 300]];
const moneyInput = (label, name, val, required = false) => num(label, name, val, 100000, 0, "0.01", required);
const countInput = (label, name, val, max, min = 0, required = false) => num(label, name, val, max, min, "1", required);
const quantityInput = (label, name, val, required = false) => num(label, name, val, 100000, 0.001, "0.001", required);
const closeAction = () => action("Anuluj", "close");

function form(title, type, body, options = {}) {
  const params = Object.entries(options.data || {}).map(([key, value]) => `data-${key}="${h(value)}"`).join(" ");
  showDialog(title, `<form class="fields" data-form="${h(type)}" ${params}>${body}
    <div class="dialog-actions">${options.remove || ""}${closeAction()}<button type="submit">${h(options.submit || "Zapisz")}</button></div>
    </form>`);
}

function ingredientRow(item = {}) {
  return `<fieldset class="field-group" data-row="ingredient"><legend>Składnik</legend>
    <div class="toolbar">${action("Usuń składnik", "remove-row")}</div>
    ${text("Produkt", "ingredientName", item.name, 80, true)}
    ${columns(quantityInput("Ilość", "ingredientQuantity", item.quantity, true), select("Jednostka", "ingredientUnit", item.unit || "g", units))}
    </fieldset>`;
}

function receiptRow(line = {}, receiptId = "") {
  const product=registry.data.products.find(item=>item.id===line.productId) ?? shoppingProduct(line.name || "");
  const selected=line.purchase ? purchaseOption(line.purchase) : line.unit ?? product?.unit ?? "g";
  const options=purchaseOptions(product);
  addPurchaseOption(options,line.purchase);
  if (!options.some(([unit])=>unit===selected)) options.push([selected,selected]);
  return `<fieldset class="field-group" data-row="receipt" data-receipt-id="${h(receiptId)}" data-receipt-name="${h(line.receiptName)}"><legend>Pozycja paragonu</legend>
    <div class="toolbar">${action("Usuń pozycję", "remove-row")}</div>
    ${select("Powiąż z katalogiem", "receiptProduct", line.productId, [["", "Wpis ręczny"], ...productOptions()])}
    ${text("Produkt", "receiptName", line.name, 80, true)}
    ${columns(quantityInput("Ilość", "receiptQuantity", line.purchase?.quantity ?? line.quantity, true), select("Jednostka", "receiptUnit", selected, options))}
    ${line.historyHint ? "<p class='muted'>Sprawdź podpowiedzianą jednostkę i przelicznik przed zapisaniem paragonu.</p>" : ""}
    <div data-piece-count>${countInput("Policzone sztuki (opcjonalnie)", "receiptPieces", line.pieceCount, 10000, 1)}</div>
    <output class="muted" data-receipt-measure aria-live="polite"></output>
    ${columns(countInput("Liczba opakowań (opcjonalnie)", "receiptPackages", line.packages, 10000, 1),
      moneyInput("Za całą pozycję (zł)", "receiptTotal", line.total, true))}
    </fieldset>`;
}

function updateReceiptMeasure(row, productChanged=false) {
  const quantity=row.querySelector('[name="receiptQuantity"]');
  const unit=row.querySelector('[name="receiptUnit"]');
  if (productChanged) {
    const id=row.querySelector('[name="receiptProduct"]').value;
    const product=registry.data.products.find(item=>item.id===id) ?? shoppingProduct(row.querySelector('[name="receiptName"]').value);
    const previous=unit.value;
    const options=purchaseOptions(product);
    unit.replaceChildren(...options.map(([value,label])=>new Option(label,value)));
    unit.value=options.some(([value])=>value===previous) ? previous : product?.unit ?? "g";
    if (previous && unit.value!==previous) quantity.value="";
  }
  const normalized=normalizePurchase(purchaseFields(quantity.valueAsNumber,unit.value));
  const pieces=row.querySelector('[name="receiptPieces"]');
  pieces.disabled=normalized?.baseUnit!=="g";
  row.querySelector("[data-piece-count]").hidden=pieces.disabled;
  const average=!pieces.disabled ? gramsPerPiece(registry.data,row.querySelector('[name="receiptName"]').value,
    row.querySelector('[name="receiptProduct"]').value,row.dataset.receiptId) : null;
  const counted=pieces.valueAsNumber;
  const preview=!pieces.disabled && Number.isSafeInteger(counted) && counted>0 ?
    " · Ten zakup: "+qty(Math.round(normalized.baseQuantity/counted*10)/10)+" g/szt." :
    average ? " · Szacunkowo "+(normalized.baseQuantity<average/2 ? "mniej niż 1" : Math.round(normalized.baseQuantity/average))+" szt. (średnio "+qty(Math.round(average*10)/10)+" g/szt.)" : "";
  row.querySelector("[data-receipt-measure]").textContent=normalized ? "Po przeliczeniu: "+qty(normalized.baseQuantity)+" "+normalized.baseUnit+preview : "";
  const packages=row.querySelector('[name="receiptPackages"]');
  packages.disabled=unit.value.startsWith("opk.:");
  unit.setCustomValidity(quantity.value && !normalized ? "Sprawdź ilość i jednostkę." : "");
}

function repeated(type, items, renderRow, label) {
  return `<div data-rows="${type}">${items.map(renderRow).join("")}</div>${action(label, "add-row", { type })}`;
}

const collectionTitles = { products: "Produkt", stocks: "Partia zapasu", recipes: "Przepis", prep: "Zadanie meal prep",
  receipts: "Paragon", logs: "Wpis monitoringu", profile: "Profil i reguły" };

function recordForm(collection, id = "", seed = null) {
  const data = registry.data;
  const record = collection === "profile" ? data.profile : data[collection].find(item => item.id === id);
  const item = record || seed || {};
  let content = "";
  if (collection === "products") content =
    text("Nazwa produktu", "name", item.name, 80, true) +
    text("Kod EAN / GTIN","barcode",item.barcode,14) +
    area("Inne nazwy używane w przepisach (po jednej na wiersz)", "aliases", item.aliases?.join("\n"), 970) +
    columns(select("Jednostka bazowa", "unit", item.unit || "g", units),
      select("Rodzaj", "kind", item.kind || "durable", [["durable", "Trwały"], ["fresh", "Świeży"]])) +
    columns(quantityInput("Ilość w opakowaniu", "packSize", item.packSize), moneyInput("Cena opakowania (zł)", "packPrice", item.packPrice)) +
    area("Inne opakowania (ilość i opcjonalna cena w PLN, np. 250 = 4,99)", "packageVariants",(item.packageVariants||[]).map(v=>v.size+" = "+(v.price??"")).join("\n"),600) +
    columns(num("Stan MIN", "min", item.min, 100000), quantityInput("Stan MAX", "max", item.max)) +
    check("Zawiera dodany alkohol", "addedAlcohol", item.addedAlcohol)+
    '<details><summary>Wartości odżywcze</summary><p>Podaj wartości na 100 g, 100 ml lub 1 sztukę zgodnie z jednostką produktu.</p>'+
    columns(...nutritionFields.map(([key,label,max])=>num(label,key,item.nutrition?.[key],max)))+"</details>";
  if (collection === "stocks") {
    if (!data.products.length) {
      showDialog("Partia zapasu", '<p>Najpierw dodaj produkt do katalogu.</p><div class="dialog-actions">' +
        action("Dodaj produkt", "edit", { collection: "products" }, "") + "</div>");
      return;
    }
    content = select("Produkt", "productId", item.productId, [["", "Wybierz produkt"], ...productOptions()], true) +
      columns(select("Miejsce", "location", item.location || (settings.stockFilter === "all" ? "fridge" : settings.stockFilter), places),
        quantityInput("Ilość w jednostce produktu", "quantity", item.quantity, true)) +
      columns(date("Przyjęcie partii", "availableOn", item.availableOn || today, true), date("Otwarcie", "openedOn", item.openedOn)) +
      columns(date("Termin z etykiety", "expiresOn", item.expiresOn), date("Krótszy termin po otwarciu", "afterOpeningUntil", item.afterOpeningUntil)) +
      text("Oznaczenie partii", "label", item.label, 120) +
      '<p class="muted">Wpisz termin i warunki z etykiety. Limit planowania nie przedłuża przydatności produktu.</p>';
  }
  if (collection === "recipes") content = text("Nazwa", "name", item.name, 100, true) +
    columns(countInput("Porcje w przepisie", "servings", item.servings || 1, 100, 1, true),
      countInput("Czas przygotowania (min)", "minutes", item.minutes, 1000, 0, true)) +
    check("Stały posiłek na wynos", "portable", item.portable) +
    check("Zawiera dodany alkohol", "addedAlcohol", item.addedAlcohol) +
    area("Alergeny", "allergens", item.allergens, 220) +
    repeated("ingredient", item.ingredients || [{}], ingredientRow, "Dodaj składnik") +
    area("Instrukcje (jeden krok na wiersz)", "steps", item.steps?.join("\n"), 12100, true) +
    '<details><summary>Szacowane wartości odżywcze na porcję</summary>' +
    columns(...nutritionFields.map(([key, label, max]) => num(label, key, item.nutrition?.[key], max))) + "</details>" +
    select("Ocena", "rating", item.rating, [["", "Bez oceny"], ...[1, 2, 3, 4, 5].map(x => [x, x + " / 5"])]) +
    area("Notatki", "notes", item.notes, 800) +
    '<label>Zdjęcie potrawy<input name="recipePhoto" type="file" accept="image/*"></label>' +
    (item.photo ? check("Usuń zapisane zdjęcie","clearPhoto",false) : "") +
    countInput("Czas aktywny (min)","activeMinutes",item.activeMinutes,1000) +
    countInput("Czas rano po wykonaniu etapu wieczornego (min)","morningMinutes",item.morningMinutes,1000) +
    area("Co przygotować wieczorem i jak przechować","eveningInstructions",item.eveningInstructions,600) +
    '<details><summary>Półprodukty przygotowywane wcześniej</summary>' +
    customOptions().filter(([id])=>id!==item.id).map(([id,name])=>
      countInput(name+" · porcje na jedną porcję dania","prepDep-"+id,
        item.prepDependencies?.find(row=>row.recipeId===id)?.portions,20,1)).join("") + '</details>' +
    area("Wskazówki do kroków (jeden wiersz na krok)","stepTips",item.stepTips?.join("\n"),6019);
  if (collection === "prep") content = text("Potrawa lub zadanie", "name", item.name, 100, true) +
    select("Przepis", "recipeId", item.recipeId, [["", "Bez powiązania"], ...customOptions(),...built.map(recipe=>[recipe.id,recipe.name])]) +
    columns(date("Przygotowanie", "prepOn", item.prepOn || today, true), date("Planowane zużycie", "useOn", item.useOn || today, true)) +
    columns(date("Termin bezpiecznego wykorzystania", "deadline", item.deadline), select("Przechowywanie", "location", item.location || "fridge", places)) +
    columns(countInput("Porcje", "portions", item.portions || 1, 150, 1, true), countInput("Czas pracy (min)", "minutes", item.minutes, 1000, 0, true)) +
    select("Status", "status", item.status || "planned", Object.entries(statuses)) +
    area("Notatki", "notes", item.notes, 600);
  if (collection === "receipts") content = columns(date("Data zakupu", "date", seed?.text ? item.date : item.date || today, true),
    text("Sklep", "shop", item.shop, 100, true)) + text("Numer paragonu", "number", item.number, 80) +
    check("Ten wydatek jest już wprowadzony na liście zakupów", "alreadyCounted", item.alreadyCounted) +
    moneyInput("Kwota do zapłaty z paragonu (PLN)","declaredTotal",item.declaredTotal)+
    '<p role="status" id="receipt-balance"></p>'+
    check("Potwierdzam osobny zakup, jeśli planer wykryje podobny paragon","allowDuplicate",false)+
    repeated("receipt", item.lines?.length ? item.lines : [{}], line=>receiptRow(line,id), "Dodaj pozycję paragonu") + (seed?.unmatchedDiscounts?.length ? "<p role='alert'>Nie przypisano rabatu: "+h(seed.unmatchedDiscounts.map(pln).join(", "))+". Popraw kwotę odpowiedniej pozycji.</p>" : "") +
    (seed?.text ? "<details><summary>Odczyt ze zdjęcia · sprawdź rabaty i sumę</summary><pre style='white-space:pre-wrap'>"+h(seed.text)+"</pre></details>" : "");
  if (collection === "logs") content = date("Data", "date", item.date || today, true) +
    columns(num("Masa (kg)", "weight", item.weight, 700, 1, "0.01"), countInput("Kroki", "steps", item.steps, 200000)) +
    columns(text("Aktywność", "activity", item.activity, 100), countInput("Czas (min)", "minutes", item.minutes, 1440, 1)) +
    area("Notatki", "notes", item.notes, 300);
  if (collection === "profile") content = text("Nazwa", "name", item.name, 70) +
    columns(countInput("Posiłki dziennie", "mealsPerDay", item.mealsPerDay, 5, 1, true), moneyInput("Limit nowego tygodnia (zł)", "weeklyBudget", item.weeklyBudget, true)) +
    columns(countInput("Preferowany pierwszy cykl (dni)", "cycleDays", item.cycleDays, 3, 2, true),
      countInput("Lista zakupów wcześniej (dni)", "listLeadDays", item.listLeadDays, 2, 1, true)) +
    columns(countInput("Świeże i otwarte (maks. dni)", "freshDays", item.freshDays, 3, 1, true),
      countInput("Dwa śniadania rano (min)", "morningMinutes", item.morningMinutes, 180, 1, true)) +
    check("II śniadanie w dni robocze musi być stałe i na wynos", "portableWeekdays", item.portableWeekdays);
  form(collectionTitles[collection], "record", content, {
    data: { collection, id, revision: registry.revision },
    ...(collection==="receipts" && !id ? {submit:"Podgląd rozliczenia"} : {}),
    remove: id && collection !== "profile" ? action("Usuń", "delete-record", { collection, id }, "danger") : ""
  });
  if(collection==="receipts") {
    const node=modal.querySelector("form");
    node.receiptScan=seed?.text ? {text:seed.text,unmatchedDiscounts:seed.unmatchedDiscounts} : null;
    if (node.receiptScan?.unmatchedDiscounts?.length && seed?.declaredTotal==null) node.elements.declaredTotal.required=true;
    if (seed?.allowDuplicate) node.elements.allowDuplicate.checked=true;
    node.addEventListener("input",updateReceiptBalance);
    updateReceiptBalance();
    for (const row of modal.querySelectorAll('[data-row="receipt"]')) updateReceiptMeasure(row);
  }

}

function formValues(formNode) {
  const values = new FormData(formNode);
  return {
    s: key => String(values.get(key) || "").trim(),
    n: key => values.get(key) == null || values.get(key) === "" ? null : Number(values.get(key)),
    b: key => values.has(key),
    rows: type => [...formNode.querySelectorAll('[data-row="' + type + '"]')].map(row => {
      const field = key => row.querySelector('[name="' + key + '"]');
      const s = key => field(key).value.trim();
      const n = key => field(key).value === "" ? null : field(key).valueAsNumber;
      if (type==="ingredient") return {name:s("ingredientName"),quantity:n("ingredientQuantity"),unit:s("ingredientUnit")};
      const entered=purchaseFields(n("receiptQuantity"),s("receiptUnit"));
      const measure=normalizePurchase(entered);
      if (!measure) throw new Error("Sprawdź ilość i jednostkę na paragonie.");
      return {name:s("receiptName"),productId:s("receiptProduct") || null,quantity:measure.baseQuantity,
        unit:measure.baseUnit,packages:entered.unit==="opk." ? entered.quantity : n("receiptPackages"),total:n("receiptTotal"),
        purchase:entered,...(measure.baseUnit==="g" && n("receiptPieces")!=null ? {pieceCount:n("receiptPieces")} : {}),...(row.dataset.receiptName ? {receiptName:row.dataset.receiptName} : {})};

    })
  };
}

function getNutrition(values) {
  const entries = nutritionFields.map(([key]) => [key, values.n(key)]);
  if (entries.every(([, value]) => value == null)) return null;
  if (entries.some(([, value]) => value == null)) throw new Error("Uzupełnij wszystkie wartości odżywcze lub zostaw je puste.");
  return Object.fromEntries(entries);
}

function collectRecord(collection, values) {
  const { s, n, b, rows } = values;
  if (collection === "products") return { name: s("name"), aliases: s("aliases").split("\n").map(val => val.trim()).filter(Boolean),
    unit: s("unit"), kind: s("kind"), nutrition:getNutrition(values), barcode:s("barcode") || null, packageVariants:s("packageVariants").split("\n").filter(x=>x.trim()).map(line=>{
      const match=line.match(/^\s*(\d+(?:[.,]\d{1,3})?)\s*(?:=\s*(\d+(?:[.,]\d{1,2})?)?)?\s*$/);
      if(!match) throw new Error("Wpisz ilość i opcjonalną cenę opakowania, np. 250 = 4,99.");
      return {size:Number(match[1].replace(",",".")),price:match[2]?Number(match[2].replace(",",".")):null};
    }), packSize: n("packSize"), packPrice: n("packPrice"), min: n("min"), max: n("max"), addedAlcohol: b("addedAlcohol") };
  if (collection === "stocks") return { productId: s("productId"), location: s("location"), quantity: n("quantity"),
    availableOn: s("availableOn"), openedOn: s("openedOn") || null, expiresOn: s("expiresOn") || null,
    afterOpeningUntil: s("afterOpeningUntil") || null, label: s("label") };
  if (collection === "recipes") return {
    name: s("name"), servings: n("servings"), minutes: n("minutes"),
    activeMinutes:n("activeMinutes"), morningMinutes:n("morningMinutes"), eveningInstructions:s("eveningInstructions").trim() || null,
    prepDependencies:customOptions().flatMap(([recipeId])=>{
      const portions=n("prepDep-"+recipeId);
      return portions ? [{recipeId,portions}] : [];
    }), stepTips:s("stepTips").trim() ? s("stepTips").split("\n").map(line=>line.trim()) : null, portable: b("portable"), addedAlcohol: b("addedAlcohol"),
    ingredients: rows("ingredient"), steps: s("steps").split("\n").map(x => x.trim()).filter(Boolean),
    allergens: s("allergens"), notes: s("notes"), nutrition: getNutrition(values), rating: n("rating")
  };
  if (collection === "prep") return { name: s("name"), prepOn: s("prepOn"), useOn: s("useOn"), deadline: s("deadline") || null,
    portions: n("portions"), minutes: n("minutes"), location: s("location"), recipeId: s("recipeId") || null, status: s("status"), notes: s("notes") };
  if (collection === "receipts") return { declaredTotal:n("declaredTotal"), date: s("date"), shop: s("shop"), number: s("number"),
    alreadyCounted: b("alreadyCounted"), lines: rows("receipt") };
  if (collection === "logs") return { date: s("date"), weight: n("weight"), activity: s("activity"),
    minutes: n("minutes"), steps: n("steps"), notes: s("notes") };
  return { name: s("name"), mealsPerDay: n("mealsPerDay"), weeklyBudget: n("weeklyBudget"), cycleDays: n("cycleDays"),
    listLeadDays: n("listLeadDays"), freshDays: n("freshDays"), morningMinutes: n("morningMinutes"), portableWeekdays: b("portableWeekdays") };
}

function deleteDialog(title, message, type, data) {
  form(title, type, '<p>' + h(message) + "</p>", { submit: "Usuń", data });
}

async function previewRecipeLinks(week) {
  const preview = await request("/api/weeks/" + week + "/recipe-links");
  const rows = entries => "<ul>" + entries.map(row =>
    `<li>${h(row.date)} · ${h(slots[row.slot])} · ${h(row.name)} · porcje: ${h(row.portions)}</li>`).join("") + "</ul>";
  const body = '<h3>Do powiązania ('+preview.changes.length+')</h3>' + rows(preview.changes) +
    '<h3>Nierozpoznane ('+preview.unresolved.length+')</h3>' + rows(preview.unresolved);
  if (!preview.changes.length) {
    showDialog("Powiązania receptur", body + closeAction());
    return;
  }
  form("Powiązania receptur", "apply-recipe-links", body, {
    data:{week,revision:preview.week_revision,registry:preview.registry_revision}, submit:"Zatwierdź powiązania"
  });
}

function mealForm(index) {
  const day = settings.day;
  const planned = active();
  const entry = planned.state.days[day]?.[index];
  const options = [["", "Własne danie"], ...registry.data.recipes.map(recipe => ["custom:" + recipe.id, recipe.name]),
    ...built.map(recipe => ["built:" + recipe.id, recipe.name + " · wbudowany"])];
  const selected = entry?.recipe ? "built:" + entry.recipe : entry?.customRecipeId ? "custom:" + entry.customRecipeId : "";
  if (selected && !options.some(([value]) => value === selected)) options.push([selected, entry.name + " · zapisany posiłek"]);
  const manual = (entry?.ingredients || []).map(([name,quantity,unit],index)=>{
    const count=entry?.meta?.pieceMeasures?.find(row=>row.index===index)?.count;
    return {name,quantity:count ?? quantity,unit:count ? "szt." : unit};
  });
  form(slots[index] + " · " + dayLabel(isoAdd(settings.week, day)), "meal",
    select("Źródło posiłku", "source", selected, options) +
    countInput("Porcje w posiłku", "portions", entry?.meta?.portions || 1, 20, 1, true) +
    `<div class="fields" id="manual-meal" ${selected ? "hidden" : ""}>` +
      text("Nazwa dania", "name", entry?.name, 100, !selected) +
      columns(countInput("Czas przygotowania (min)", "minutes", entry?.meta?.minutes, 1000),
        select("Stały posiłek na wynos", "portable", entry?.meta?.portable, yesNo)) +
      repeated("ingredient", manual, ingredientRow, "Dodaj składnik") + "</div>", {
    data: { slot: index, day, week: settings.week, revision: planned.revision },
    remove: entry ? action("Usuń posiłek", "delete-meal", { slot: index, day, week: settings.week, revision: planned.revision }, "danger") : ""
  });
}

function mealValues(values, prior) {
  const { n, s, rows } = values;
  const portions = n("portions");
  const [type, recipeId] = s("source").split(":");
  if (prior && (prior.meta?.portions ?? 1) === portions &&
      ((type === "custom" && prior.customRecipeId === recipeId) || (type === "built" && prior.recipe === recipeId))) return prior;
  if (type === "built") {
    const recipe = built.find(value => value.id === recipeId);
    if (!recipe) throw new Error("Przepis już nie jest dostępny.");
    if (portions === 1) return { recipe: recipe.id, name: recipe.name, meta: { ...recipeTimeMeta(recipe), portions, portable: recipe.portable ?? null,nutrition:completeRecipeNutrition(recipe,registry.data.products,portions) } };
    return { recipe: recipe.id, name: recipe.name, ingredients: recipe.ingredients.map(([name, quantity, unit]) => [name, amount(quantity * portions), unit]),
      meta: { ...recipeTimeMeta(recipe), portions, portable: recipe.portable ?? null,nutrition:completeRecipeNutrition(recipe,registry.data.products,portions) } };
  }
  if (type === "custom") {
    const recipe = registry.data.recipes.find(value => value.id === recipeId);
    if (!recipe) throw new Error("Przepis już nie jest dostępny.");
    return customRecipeMeal(recipe, registry.data.products, portions);
  }
  const {ingredients:override,pieceMeasures}=weighMealIngredients(registry.data,rows("ingredient"),prior);
  const unchanged = prior?.name === s("name") && prior?.meta?.portions === portions &&
    JSON.stringify(prior?.ingredients || []) === JSON.stringify(override);
  return { recipe: "", manual: true, name: s("name"), ingredients: override, meta: { ...(pieceMeasures.length ? {pieceMeasures} : {}), minutes: n("minutes"), portions,
    portable: s("portable") ? s("portable") === "true" : null, nutrition: unchanged ? prior.meta.nutrition ?? null : null } };
}

function shoppingProduct(name) {
  return purchaseProduct(registry.data.products,name) ?? purchaseProduct(
    [...new Map(built.flatMap(recipe=>recipe.ingredients).map(([name,,unit])=>[name+"|"+unit,{name,unit}])).values()],name);
}

function purchaseOption(purchase) {
  return purchase.unit==="opk." ? ["opk.",purchase.baseUnit,purchase.packageSize].join(":") : purchase.unit;
}

function purchaseFields(quantity, selection) {
  const [unit,baseUnit,size]=selection.split(":");
  return unit==="opk." ? {quantity,unit,baseUnit,packageSize:Number(size)} : {quantity,unit};
}

function addPurchaseOption(options,purchase) {
  if (!purchase) return;
  const key=purchaseOption(purchase);
  if (!options.some(([value])=>value===key)) options.push([key,purchase.unit==="opk."
    ? packageLabel(purchase.packageSize,purchase.baseUnit) : purchase.unit]);
}

const shoppingHistory=new WeakMap();

function shoppingForm(index, seed = null) {
  const item = Number.isInteger(index) ? active().state.items[index] : seed || {};
  const purchase=readPurchase(item);
  const product=shoppingProduct(item.name || "");
  const options=purchaseOptions(product);
  const selected=purchase ? purchaseOption(purchase) : product?.unit ?? "";
  addPurchaseOption(options,purchase);
  form(item.name ? "Pozycja zakupów" : "Dodaj zakupy", "shopping",
    `<label>Produkt<input name="name" list="shopping-products" value="${h(item.name)}" maxlength="80" required></label>
    <datalist id="shopping-products">${[...new Set([...registry.data.products.map(row=>row.name),"Jajka","Orzechy włoskie"])].map(name=>`<option value="${h(name)}"></option>`).join("")}</datalist>`+
    columns(`<label>Ilość<input name="purchaseQuantity" inputmode="decimal" value="${h(purchase?.quantity)}" maxlength="18"></label>`,
      select("Jednostka miary", "purchaseUnit", selected, [["","Wybierz"],...options]))+
    `<output class="muted" data-purchase-preview aria-live="polite"></output><p class="muted" data-last-purchase hidden></p>`+
    (item.amount && !purchase ? `<p class="muted">Poprzednia ilość: ${h(item.amount)}</p>` : "")+
    moneyInput("Kwota za całą pozycję (zł)", "price", item.price) + check("Kupione", "bought", item.bought),
    { data: { index: index ?? "", revision: active().revision, week: settings.week, "cycle-start": item.cycleStart || "", generated:item.generated?"yes":"" },
      remove: Number.isInteger(index) ? action("Usuń z listy", "delete-shopping", {
        index, revision: active().revision, week: settings.week
      }, "danger") : "" });
  const formNode=modal.querySelector("form");
  updateShoppingMeasure(formNode);
  if (!Number.isInteger(index) && !seed) {
    const state={history:[],dirty:new Set()};
    shoppingHistory.set(formNode,state);
    void request("/api/purchase-history").then(items=>{
      if (!formNode.isConnected) return;
      state.history=items;
      updateShoppingMeasure(formNode,true);
    }).catch(()=>{ if (formNode.isConnected) updateShoppingMeasure(formNode,true); });
  }
}

function readPurchaseQuantity(value) {
  const clean=value.trim();
  if (!clean) return null;
  return /^\d+(?:[.,]\d{1,3})?$/.test(clean) ? Number(clean.replace(",",".")) : NaN;
}

function updateShoppingMeasure(formNode, productChanged=false) {
  const {name,purchaseQuantity,purchaseUnit}=formNode.elements;
  if (productChanged) {
    const product=shoppingProduct(name.value);
    const previous=purchaseUnit.value;
    const history=shoppingHistory.get(formNode);
    const last=history && name.value.trim() ? lastProductPurchase(history.history,registry.data.receipts,name.value,product) : undefined;
    const prior=last?.purchase;
    const validPrior=prior && normalizePurchase(prior);
    const options=purchaseOptions(product);
    if (validPrior && (!product || product.unit===validPrior.baseUnit)) addPurchaseOption(options,prior);
    purchaseUnit.replaceChildren(new Option("Wybierz",""), ...options.map(([value,label])=>new Option(label,value)));
    const historicalUnit=prior && purchaseOption(prior);
    const usePrior=options.some(([value])=>value===historicalUnit);
    purchaseUnit.value=(history?.dirty.has("purchaseUnit") && options.some(([value])=>value===previous))
      ? previous : usePrior ? historicalUnit : options.some(([value])=>value===previous) ? previous : product?.unit ?? "";
    if (history) {
      const sameUnit=usePrior && purchaseUnit.value===historicalUnit;
      const sameQuantity=!history.dirty.has("purchaseQuantity") || readPurchaseQuantity(purchaseQuantity.value)===prior?.quantity;
      const proposed={purchaseQuantity:sameUnit ? String(prior.quantity) : "",
        price:last?.price!=null && (!prior || (sameUnit && sameQuantity)) ? String(last.price) : ""};
      for (const [field,value] of Object.entries(proposed)) {
        if (history.dirty.has(field)) continue;
        formNode.elements[field].value=value;
      }
    }
    const label=formNode.querySelector("[data-last-purchase]");
    label.hidden=!last;
    label.textContent=last ? "Ostatni zakup · "+dayLabel(last.date)+(last.shop ? " · "+last.shop : "")+
      (last.price!=null ? " · "+pln(last.price) : "") : "";
  }
  const value=normalizePurchase(purchaseFields(readPurchaseQuantity(purchaseQuantity.value),purchaseUnit.value));
  const average=value?.baseUnit==="g" ? gramsPerPiece(registry.data,name.value) : null;
  formNode.querySelector("[data-purchase-preview]").textContent=value ?
    "Po przeliczeniu: "+qty(value.baseQuantity)+" "+value.baseUnit+(average ?
      " · Szacunkowo "+(value.baseQuantity<average/2 ? "mniej niż 1" : Math.round(value.baseQuantity/average))+" szt." : "") : "";
  purchaseUnit.setCustomValidity(purchaseQuantity.value && !value ? "Wybierz jednostkę i podaj prawidłową ilość." : "");
}

function recipeTimeDetails(timing) {
  const values = [["Całkowity",timing.total_minutes],["Aktywny",timing.active_minutes],
    ["Rano po przygotowaniu",timing.planned_morning_minutes]];
  return `<p class="muted">${values.map(([label,value])=>label+" · "+(value==null?"—":value+" min")).join(" / ")}</p>
    ${timing.evening_instructions ? `<p>Wieczorem · ${h(timing.evening_instructions)}</p>` : ""}`;
}

function recipeDetails(type, id) {
  const recipe = (type === "built" ? built : registry.data.recipes).find(item => item.id === id);
  const ingredients = recipe.ingredients.map(value => Array.isArray(value) ? { name: value[0], quantity: value[1], unit: value[2] } : value);
  const report=estimateRecipeNutrition(recipe,registry.data.products,1);
  const nutrition=report.total?"<p>Na porcję · "+h(Object.entries(report.total).map(([key,value])=>
    qty(value)+" "+nutritionFields.find(item=>item[0]===key)[1]).join(" · "))+"</p>":"<p>Brak danych odżywczych.</p>";
  const missing=report.missing.length?"<p>Brak danych dla: "+h(report.missing.map(item=>item.name+" ("+item.unit+")").join(", "))+"</p>":"";
  showDialog(recipe.name, recipeTimeDetails({total_minutes:recipe.minutes,active_minutes:recipe.activeMinutes,planned_morning_minutes:recipe.morningMinutes ?? (!recipe.eveningInstructions ? recipe.minutes : null),evening_instructions:recipe.eveningInstructions}) + `<div class="recipe-art-detail">${recipeArt(recipe,type)}</div><p class="muted">${recipe.minutes} min · ${recipe.servings || 1} porcji${recipe.rating ? " · ocena " + recipe.rating + "/5" : ""}</p>
    <h3 class="section-title">Składniki</h3><ul>${ingredients.map(item => `<li>${h(item.name)} · ${h(qty(item.quantity))} ${h(item.unit)}</li>`).join("")}</ul>
    <h3 class="section-title">Przygotowanie</h3><ol>${recipe.steps.map(step => '<li>' + h(step) + '</li>').join("")}</ol>
    ${recipe.allergens ? `<p class="muted">Alergeny · ${h(recipe.allergens)}</p>` : ""}${recipe.notes ? `<p>${h(recipe.notes)}</p>` : ""}
    ${report.missing.length && report.total?"<strong>Suma częściowa</strong>":""}${nutrition}${missing}
    <p class="muted">Preferencja: ${h(tasteLabels[recipePreference(registry.data.profile,recipe,type)] || "Brak")}</p>
    <div class="dialog-actions">${action("Preferencja","recipe-taste",{source:type,id})}${action("Tryb gotowania","cooking-recipe",{source:type,id},"")}${type === "custom" ? action("Wersje","recipe-versions",{id})+action("Edytuj przepis", "edit", { collection: "recipes", id }) : ""}${closeAction()}</div>`);
}

function importDialog() {
  form("Przenieś stare wpisy", "import", `<p>Tygodnie w tej przeglądarce: ${legacy.length}. Tygodnie już zapisane na koncie zostaną pominięte.</p>`,
    { submit: "Przenieś" });
}

function importWeeks() {
  return perform(async () => {
    let imported = 0;
    let skipped = 0;
    const remaining = [];
    for (const [week, state] of legacy) {
      try {
        await saveWeek(week, 0, state);
        imported++;
      } catch (error) {
        if (error.status === 409) skipped++;
        else remaining.push([week, state]);
      }
    }
    legacy = remaining;
    $("import-button").hidden = !legacy.length;
    return "Przeniesiono: " + imported + " · pominięto: " + skipped + " · błędy: " + remaining.length + ".";
  });
}

function fromWeekForm(dataset, change) {
  const current = weeks.get(dataset.week);
  if (!current || current.revision !== Number(dataset.revision)) {
    const error = new Error("Tydzień zmienił się. Otwórz ponownie aktualny wpis.");
    error.status = 409;
    throw error;
  }
  const state = structuredClone(current.state);
  change(state);
  return saveWeek(dataset.week, current.revision, state);
}

document.addEventListener("submit", event => {
  const formNode = event.target.closest("form[data-form]");
  if (!formNode) return;
  event.preventDefault();
  const data = formNode.dataset;
  const values = formValues(formNode);
  const { s, n, b } = values;
  if (data.form === "import") { void importWeeks(); return; }
  void perform(async () => {
    if (data.form === "apply-recipe-links") {
      const result = await request("/api/weeks/" + data.week + "/recipe-links", "POST", {
        apply:true, week_revision:Number(data.revision), registry_revision:Number(data.registry)
      });
      weeks.set(data.week, await readWeek(data.week));
      return result.applied ? "Zapisano powiązania receptur." : "Brak zmian do zapisania.";
    }
    if (data.form === "meal-lock") {
      const result=await callPlanning("set_meal_lock",{week:data.week,date:data.date,slot:Number(data.slot),
        week_revision:Number(data.weekRevision),expected_revision:Number(data.revision),locked:data.lock==="yes"});
      registry=await request("/api/registry");
      return result.locked?"Zablokowano posiłek.":"Odblokowano posiłek.";
    }
    if (data.form === "meal-consumption") {
      const result=await callPlanning("record_meal_consumption",{week:data.week,date:data.date,slot:Number(data.slot),
        week_revision:Number(data.weekRevision),expected_revision:Number(data.revision),
        portions:data.clear==="yes"?null:n("portions")});
      registry=await request("/api/registry");
      return result.consumed?"Zapisano spożycie.":"Cofnięto oznaczenie spożycia.";
    }
    if (data.form === "restore-recipe-version") {
      const result=await callPlanning("restore_recipe_version",{
        recipe_id:data.id,version_revision:Number(data.version),expected_revision:Number(data.revision)
      });
      registry=await request("/api/registry");
      return "Przywrócono przepis · "+result.record.name+".";
    }
    if (data.form==="open-package-preview") {
      const opening={lot_id:data.id,opened_on:s("opened"),after_opening_until:s("until")||null,expected_revision:Number(data.revision)};
      const preview=await callPlanning("preview_open_package",opening);
      const text="<p>Termin w planie · "+h((preview.before||"—")+" → "+(preview.after||"—"))+"</p>"+
        (preview.reservations.length?"<ul>"+preview.reservations.map(row=>"<li>"+
          h(dayLabel(row.date)+" · "+row.name+" · "+qty(row.before)+" → "+qty(row.after)+" "+row.unit)+"</li>").join("")+"</ul>":"<p>Rezerwacje bez zmian.</p>");
      keepDialog=true;
      form("Otwórz opakowanie","open-package",text,{data:{id:data.id,opened:opening.opened_on,until:opening.after_opening_until||"",
        revision:preview.revision,calendar:preview.calendar_revision,date:preview.date},submit:"Zapisz otwarcie"});
      return "Sprawdzono termin i rezerwacje.";
    }
    if (data.form==="open-package") {
      await callPlanning("open_package",{lot_id:data.id,opened_on:data.opened,after_opening_until:data.until||null,
        expected_revision:Number(data.revision),calendar_revision:Number(data.calendar),date:data.date});
      registry=await request("/api/registry");
      return "Zapisano otwarcie opakowania.";
    }
    if (data.form === "transfer-preview") {
      const transfer=await callPlanning("preview_stock_transfer",{lot_id:data.id,location:s("location"),expected_revision:Number(data.revision)});
      const text="<p>"+h(locations[transfer.from]+" → "+locations[transfer.to])+"</p><p>Termin w planie · "+
        h((transfer.before||"—")+" → "+(transfer.after||"—"))+"</p>"+
        (transfer.reservations.length?"<ul>"+transfer.reservations.map(row=>"<li>"+
          h(dayLabel(row.date)+" · "+row.name+" · "+qty(row.before)+" → "+qty(row.after)+" "+row.unit)+"</li>").join("")+"</ul>":"<p>Rezerwacje bez zmian.</p>");
      keepDialog=true;
      form("Przenieś partię","transfer-stock",text,{data:{id:transfer.lot_id,location:transfer.to,revision:transfer.revision,
        calendar:transfer.calendar_revision,date:transfer.date},submit:"Przenieś"});
      return "Sprawdzono zmianę lokalizacji.";
    }
    if (data.form === "transfer-stock") {
      await callPlanning("transfer_stock",{lot_id:data.id,location:data.location,expected_revision:Number(data.revision),
        calendar_revision:Number(data.calendar),date:data.date});
      registry=await request("/api/registry");
      return "Przeniesiono partię.";
    }
    if (data.form === "log-waste") {
      const result=await callPlanning("log_food_waste",{lot_id:data.id,quantity:n("quantity"),date:s("date"),
        cost:n("cost"),reason:s("reason"),preventable:s("preventable")===""?null:s("preventable")==="yes",
        notes:s("notes"),expected_revision:Number(data.revision)});
      registry=await request("/api/registry");
      return "Zapisano stratę · "+qty(result.record.quantity)+" "+result.record.unit+".";
    }
    if (data.form === "notice-settings") {
      const {id,...profile}=registry.data.profile;
      const noticeMuted=Object.keys(noticeKinds).filter(key=>!b("notice-"+key));
      await saveRegistry("write_registry",{collection:"profile",operation:"upsert",id,
        expected_revision:Number(data.revision),record:{...profile,noticeMuted}});
      return "Zapisano ustawienia powiadomień.";
    }
    if (data.form==="menu-weight-profile") {
      const {id,...profile}=registry.data.profile;
      const menuWeights=b("useDefaults")?null:Object.fromEntries(Object.keys(defaultMenuWeights).map(key=>[key,n(key+"Weight")]));
      await saveRegistry("write_registry",{collection:"profile",operation:"upsert",id,
        expected_revision:Number(data.revision),record:{...profile,menuWeights}});
      return "Zapisano ustawienia generatora.";
    }
    if (data.form === "dashboard-layout") {
      const dashboardLayout=[...formNode.querySelectorAll("[data-widget]")].map(row=>({
        key:row.dataset.widget,visible:row.querySelector("input").checked
      }));
      const {id,...profile}=registry.data.profile;
      await saveRegistry("write_registry",{collection:"profile",operation:"upsert",id,
        expected_revision:Number(data.revision),record:{...profile,dashboardLayout}});
      return "Zapisano układ pulpitu.";
    }
    if (data.form === "barcode") {
      const result=await callPlanning("lookup_barcode",{barcode:s("barcode")});
      keepDialog=true;
      if(result.product) {
        if(registry.revision!==result.revision) registry=await request("/api/registry");
        showDialog(result.product.name,"<p>EAN / GTIN · "+h(s("barcode"))+"</p>"+
          action("Edytuj produkt","edit",{collection:"products",id:result.product.id}));
      } else {
        recordForm("products","",{barcode:s("barcode")});
      }
      return "Sprawdzono katalog.";
    }
    if (data.form === "restore-preview") {
      const file=formNode.querySelector('[name="backupFile"]').files[0];
      if(!file || file.size>200000) throw new Error("Wybierz plik JSON do 200 KB.");
      const backup=JSON.parse(await file.text());
      const payload={backup,include_health:b("includeHealth")};
      const preview=await request("/api/backup/restore","POST",payload);
      keepDialog=true;
      const body="<p>Dodawane tygodnie · "+h(preview.weeks.length)+"</p><p>Dodawane rekordy · "+
        h(Object.values(preview.additions).reduce((a,b)=>a+b,0))+"</p>"+
        (preview.profile?"<p>Odtworzę ustawienia profilu.</p>":"")+
        preview.conflicts.map(c=>"<p>Konflikt · "+h(c)+"</p>").join("");
      if(preview.conflicts.length) { showDialog("Kopia zawiera konflikty",body); return "Sprawdzono kopię."; }
      pendingRestore={...payload,apply:true,registry_revision:preview.registry_revision,calendar_revision:preview.calendar_revision,hydration_revision:preview.hydration_revision};
      form("Odtwórz kopię","restore-apply",body,{submit:"Odtwórz brakujące dane"});
      return "Sprawdzono kopię.";
    }
    if(data.form==="restore-apply") {
      await request("/api/backup/restore","POST",pendingRestore);
      pendingRestore=null;
      registry=await request("/api/registry");
      weeks.set(settings.week,await readWeek(settings.week));
      reservationCalendar=await request("/api/reservations");
      return "Odtworzono brakujące dane.";
    }
    if (data.form==="monthly-budget") {
      const report=await callPlanning("get_monthly_budget",{month:s("month")});
      const rows=[
        ["Wydatki z zapisanych cen",pln(report.spent)],
        ["Paragony doliczone do budżetu",pln(report.receipts)],
        ["Ręczne pozycje zakupowe",pln(report.manual)],
        ["Kupione pozycje bez ceny",report.unpriced_purchases],
        ["Znany koszt gotowania",report.cooking==null?"Brak danych":pln(report.cooking)],
        ["Zużyte partie bez ceny",report.unpriced_lots],
        ["Znany koszt strat",report.waste==null?"Brak danych":pln(report.waste)],
        ["Wpisy strat bez kosztu",report.unpriced_losses]
      ];
      keepDialog=true;
      showDialog("Budżet · "+report.month,"<dl>"+rows.map(([key,value])=>"<dt>"+h(key)+"</dt><dd>"+h(value)+"</dd>").join("")+
        "</dl><p>Ręczne zakupy przypisano według poniedziałku ich tygodnia. Gotowanie i straty są pokazane osobno.</p>");
      return "Obliczono podsumowanie miesiąca.";
    }
    if (data.form === "recovery-create" || data.form === "recovery-verify") {
      const {encryptRecovery,decryptRecovery}=await import("./recovery.mjs");
      const password=formNode.querySelector('[name="recoveryPassword"]').value;
      let manifest, evidence;
      if(data.form==="recovery-create") {
        const bundle=await request("/api/backup/recovery","POST",{include_health:b("includeHealth")});
        const encrypted=await encryptRecovery(bundle,password);
        manifest=bundle.manifest;
        const url=URL.createObjectURL(new Blob([JSON.stringify(encrypted)],{type:"application/json"}));
        const link=document.createElement("a");
        link.href=url;
        link.download="nutrichef-recovery-"+today+".json";
        link.click();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      } else {
        const file=formNode.querySelector('[name="recoveryFile"]').files[0];
        if(!file || file.size>=16*1024*1024) throw new Error("Wybierz zaszyfrowaną kopię mniejszą niż 16 MiB.");
        manifest=(await decryptRecovery(JSON.parse(await file.text()),password)).manifest;
        const proof=formNode.querySelector('[name="recoveryProof"]').files[0];
        if(proof) {
          if(proof.size>32768) throw new Error("Raport odtworzenia przekracza limit.");
          const receipt=JSON.parse(await proof.text());
          if(receipt.id!==manifest.id || receipt.manifestSha256!==manifest.manifestSha256 ||
             receipt.target!=="isolated-memory" || receipt.status!=="restore-verified" || receipt.mcp!=="passed" ||
             Object.keys(manifest.tables).some(name=>receipt.counts?.[name]!==manifest.tables[name].count))
            throw new Error("Raport nie odpowiada sprawdzanej kopii.");
          evidence="Sprawdzona przez odtworzenie według dopasowanego lokalnego raportu.";
        }
      }
      keepDialog=true;
      showDialog("Manifest kopii","<p>"+(manifest.status==="logically-complete"?
        "Kompletna logicznie w zakresie konta.":"Niekompletna do odtworzenia. Pominięto dane zdrowotne i związane rekordy.")+
        "</p><p>Sumy SHA-256 sprawdzone. "+(evidence ?? "Odtworzenie tej kopii pozostaje niezweryfikowane.")+"</p><pre>"+
        h(JSON.stringify(manifest,null,2))+"</pre>");
      return "Sprawdzono integralność kopii.";
    }
    if (data.form === "backup") {
      const snapshot=await request("/api/backup","POST",{include_health:b("includeHealth")});
      const url=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)],{type:"application/json"}));
      const link=document.createElement("a");
      link.href=url;
      link.download="nutrichef-backup-"+today+".json";
      link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
      return "Przygotowano kopię JSON.";
    }
    if(data.form==="copy-week-preview") {
      const week=s("destination");
      const target=await readWeek(week);
      const result=await callPlanning("simulate_copy_week",{week,week_revision:target.revision,expected_revision:Number(data.reg),
        source_week:data.source,source_revision:Number(data.revision)});
      const menu="<ul>"+result.copied.map(row=>"<li>"+h(dayLabel(row.date)+" · "+slots[row.slot]+" · "+row.name)+"</li>").join("")+"</ul>";
      const messages=[...result.conflicts,...result.warnings.map(item=>item.text)];
      const body="<p>Posiłki do dodania: "+result.copied.length+"</p>"+menu+planChangesMarkup(result.changes)+mealPrepMarkup(result.meal_prep)+(result.validation?validationPanel(result.validation,result.week):"")+
        (messages.length?"<ul>"+messages.map(item=>"<li>"+h(item)+"</li>").join("")+"</ul>":"");
      keepDialog=true;
      if(result.simulation_id) form("Podgląd kopiowania tygodnia","plan-commit",body,{
        data:{simulation:result.simulation_id,key:crypto.randomUUID()},submit:"Zapisz w tygodniu docelowym"});
      else showDialog("Konflikt planu",body);
      return "Sprawdzono propozycję.";
    }
    if (["plan-preview","auto-preview","copy-preview","move-preview"].includes(data.form)) {
      const automatic=data.form==="auto-preview";
      const copying=data.form==="copy-preview";
      const moving=data.form==="move-preview";
      const weights=automatic && s("priority")==="weighted"
        ? Object.fromEntries(Object.keys(defaultMenuWeights).map(key=>[key,n(key+"Weight")])) : null;
      const savedWeights=registry.data.profile.menuWeights;
      const useSaved=weights && savedWeights && Object.keys(weights).every(key=>weights[key]===(savedWeights[key] ?? 0));
      const proposed = await callPlanning(automatic?"generate_menu":copying?"simulate_copy_day":moving?"simulate_move_meal":"simulate_plan", {
        week: data.week, week_revision: Number(data.revision), expected_revision: Number(data.reg),
        ...(automatic?{start:s("autoStart"),days:n("days"),priority:s("priority"),...(weights && !useSaved?{weights}:{})}:copying?{source:data.source,destination:s("destination")}:moving?{source:data.source,destination:s("destination"),source_slot:Number(data.slot),destination_slot:n("destinationSlot")}:{changes:[{date:s("date"),meal:s("meal"),recipe_id:s("recipe")}]})
      });
      const lines = [...proposed.conflicts, ...proposed.warnings.map(w=>w.text)];
      const dates=automatic?Array.from({length:n("days")},(_,i)=>isoAdd(s("autoStart"),i)):copying?[s("destination")]:moving?[...new Set([data.source,s("destination")])]:[];
      const menu = dates.map(day=>{
        const offset=shortPlanDays().findIndex(([value])=>value===day);
        const entries=proposed.plan.days[offset] || {};
        const existing=active().state.days[offset] || {};
        const reasons={budget:"limit budżetu",breakfast_rules:"reguły śniadań",no_recipe:"brak przepisu"};
        const rows=slots.flatMap((label,slot)=>{
          if(slot>=registry.data.profile.mealsPerDay && !existing[slot] && !entries[slot]) return [];
          const gap=proposed.unfilled.find(item=>item.date===day && item.slot===slot);
          const title=entries[slot]?.name ?? (reasons[gap?.reason] || "Brak propozycji");
          const pick=proposed.recommendations?.find(item=>item.date===day && item.slot===slot);
          const reason=pick?" · "+pick.minutes+" min · produkty z zapasów: "+pick.stock_products:"";
          return "<li>"+h(label)+" · "+h(title)+(existing[slot] && JSON.stringify(existing[slot])===JSON.stringify(entries[slot])?" · zachowany":"")+h(reason)+"</li>";
        });
        return "<details"+(automatic && proposed.unfilled.some(item=>item.date===day)?" open":"")+"><summary>"+h(dayLabel(day))+"</summary><ul>"+rows.join("")+"</ul></details>";
      }).join("");
      const weightSummary=proposed.weights
        ? "<p>"+h(proposed.weights_source==="profile"?"Wagi z profilu":"Wagi tej propozycji")+"</p><ul>"+
          Object.entries(menuWeightLabels).map(([key,label])=>"<li>"+h(label)+" · "+h(proposed.weights[key] ?? 0)+"</li>").join("")+"</ul>"
        : "";
      const coverage=proposed.coverage;
      const coverageMarkup=coverage?"<p>"+h("Nowe: "+coverage.added+" · zachowane: "+coverage.kept+
        " · puste: "+coverage.missing+" / "+coverage.target)+"</p>":"";
      const body = (automatic?"<p>Priorytet · "+h(menuPriorities[proposed.priority])+"</p>":"")+coverageMarkup+weightSummary+menu+
        planChangesMarkup(proposed.changes)+mealPrepMarkup(proposed.meal_prep)+(proposed.validation?validationPanel(proposed.validation,proposed.week):"")+
        (lines.length?"<ul>"+lines.map(l=>"<li>"+h(l)+"</li>").join("")+"</ul>":"");
      keepDialog = true;
      if (proposed.simulation_id) form("Wynik symulacji","plan-commit",body,{
        data:{simulation:proposed.simulation_id,key:crypto.randomUUID()},submit:"Zapisz plan"
      });
      else showDialog("Konflikt planu",body);
      return;
    }
    if (data.form === "plan-commit") {
      const meal_prep=[...formNode.querySelectorAll("[data-prep-choice]:checked")].map(input=>({
        key:input.value,location:s("prepLocation"+input.dataset.prepChoice)
      }));
      const saved = await callPlanning("commit_plan",{simulation_id:data.simulation,idempotency_key:data.key,
        ...(meal_prep.length ? {meal_prep,confirm_storage:b("confirmPrepStorage")} : {})});
      const [plan,currentRegistry]=await Promise.all([readWeek(saved.week),request("/api/registry")]);
      weeks.set(saved.week,plan);
      registry=currentRegistry;
      return "Zapisano plan.";
    }
    if (data.form==="settle-prep-batch") {
      await workflowRequest("cook_meal",{prep_id:data.id,expected_revision:Number(data.revision),idempotency_key:data.key});
      registry=await request("/api/registry");
      return "Rozliczono pełną partię FEFO.";
    }
    if (data.form === "receive" || data.form === "cook" || data.form === "undo" || data.form==="sync") return submitWorkflow(formNode,values);
    if (data.form==="settle-receipt") {
      const draft=pendingReceipt;
      if (!draft) throw new Error("Otwórz ponownie podgląd rozliczenia.");
      const lines=draft.receipt.lines.flatMap((_,i)=>{
        const use=b("use"+i), link=s("shop"+i);
        if (!use && !link) return [];
        return [{index:i,...(use ? {intake:{quantity:n("q"+i),location:s("loc"+i),kind:s("kind"+i),expiresOn:s("exp"+i)||null}} : {}),
          ...(link ? {shoppingIndex:Number(link)} : {})}];
      });
      const result=await workflowRequest("settle_receipt",{week:draft.week,week_revision:draft.weekRevision,
        expected_revision:draft.registryRevision,receipt:draft.receipt,allow_duplicate:draft.allowDuplicate,lines});
      pendingReceipt=null;
      const [updated,plan]=await Promise.all([request("/api/registry"),readWeek(draft.week)]);
      registry=updated;
      weeks.set(draft.week,plan);
      return result.receipt_id ? "Rozliczono paragon." : "Zapisano.";
    }
    if (data.form === "record") {
      const record=collectRecord(data.collection,values);
      if (data.collection==="receipts" && !data.id) {
        keepDialog=true;
        await openReceiptSettlement(record,Number(data.revision),b("allowDuplicate"),formNode.receiptScan);
        return "Sprawdzono rozliczenie.";
      }
      if (data.collection==="recipes") {
        const file=formNode.elements.recipePhoto.files[0];
        if (file) record.photo=await encodeRecipePhoto(file);
        else if (b("clearPhoto")) record.photo=null;
      }
      return saveRegistry("write_registry", {
        collection:data.collection, operation:"upsert", id:data.id || undefined, expected_revision:Number(data.revision),
        ...(data.collection==="receipts" ? {allow_duplicate:b("allowDuplicate")} : {}), record
      });
    }
    if (data.form==="recipe-taste") {
      const {id,...profile}=registry.data.profile;
      const key=data.source+":"+data.id;
      const preferences=(profile.recipePreferences ?? []).filter(row=>row.key!==key);
      if (s("taste")) preferences.push({key,value:s("taste")});
      await saveRegistry("write_registry",{collection:"profile",operation:"upsert",id,expected_revision:Number(data.revision),
        record:{...profile,recipePreferences:preferences}});
      return "Zapisano preferencję.";
    }
    if (data.form==="quick-plan") {
      const day=s("date"), slot=n("slot"), week=isoAdd(day,-((new Date(day+"T12:00Z").getUTCDay()+6)%7));
      const snapshot=await readWeek(week);
      const meal=["sniadanie","drugie_sniadanie","obiad","podwieczorek","kolacja"][slot];
      const recipe=(data.source==="built" ? built : registry.data.recipes).find(row=>row.id===data.id);
      if (data.id && !recipe) throw new Error("Przepis jest niedostępny.");
      const move=s("leftover")==="move";
      const destination=isoAdd(day,1);
      if (move && destination>isoAdd(week,6)) throw new Error("Przeniesienie przez granicę tygodnia wymaga edycji obu tygodni.");
      const payload=move ? {source:day,destination,source_slot:slot,destination_slot:slot} : s("leftover") ? {leftover:{id:s("leftover"),date:day,slot}}
        : data.source==="custom" ? {custom_recipe:{id:data.id,date:day,slot}}
        : {changes:[{date:day,meal,...(data.source==="built" ? {recipe_id:data.id} : {remove:true})}]};
      if (registry.data.cooks?.some(row=>row.id===day+"-"+slot) ||
          registry.data.mealConsumption?.some(row=>row.id===day+"-"+slot)) throw new Error("Posiłek już ugotowano lub zjedzono.");
      const index=(new Date(day+"T12:00Z").getUTCDay()+6)%7;
      const previous=snapshot.state.days[index]?.[slot];
      if (!data.id && !payload.leftover && !previous) throw new Error("Ten posiłek jest już pusty.");
      const proposed=await callPlanning(move?"simulate_move_meal":"simulate_plan",{week,week_revision:snapshot.revision,expected_revision:Number(data.revision),...payload});
      const replacement=proposed.plan.days[index]?.[slot];
      const summary="<p>"+h(move
        ? previous.name+" · "+dayLabel(day)+" → "+dayLabel(destination)
        : dayLabel(day)+" · "+slots[slot]+": "+(previous?.name || "puste miejsce")+" → "+(replacement?.name || "posiłek poza domem"))+"</p>";
      const messages=[...proposed.conflicts,...proposed.warnings.filter(row=>!row.day || row.day===day).map(row=>row.text)];
      const body=summary+planChangesMarkup(proposed.changes)+mealPrepMarkup(proposed.meal_prep)+(proposed.validation?validationPanel(proposed.validation,proposed.week):"")+(messages.length?"<ul>"+messages.map(item=>"<li>"+h(item)+"</li>").join("")+"</ul>":"");
      keepDialog=true;
      if (proposed.simulation_id && !proposed.warnings.some(row=>(row.day===day || (move && row.day===destination)) && ["morning","portable","unknown_time"].includes(row.code))) form("Podgląd zmiany","plan-commit",body,{data:{simulation:proposed.simulation_id,key:crypto.randomUUID()},submit:"Zatwierdź zmianę"});
      else showDialog("Sprawdź zmianę planu",body);
      return;
    }
    if (data.form === "delete-record") return saveRegistry("write_registry", {
      collection: data.collection, operation: "delete", id: data.id, expected_revision: Number(data.revision)
    });
    if (data.form === "consume") {
      const changed = await saveRegistry("consume_stock", { product_id: s("productId"), quantity: n("quantity"),
        date: s("date"), expected_revision: Number(data.revision) });
      return "Rozchodowano partie: " + changed.length + ".";
    }
    return fromWeekForm(data, state => {
      if (data.form === "meal") {
        const day = state.days[data.day] ??= {};
        day[data.slot] = mealValues(values, day[data.slot]);
      } else if (data.form === "delete-meal") {
        delete state.days[data.day][data.slot];
      } else if (data.form === "shopping") {
        const previous=state.items[Number(data.index)];
        const quantity=readPurchaseQuantity(s("purchaseQuantity"));
        const purchase=quantity==null ? null : purchaseFields(quantity,s("purchaseUnit"));
        if (purchase && !normalizePurchase(purchase)) throw new Error("Sprawdź ilość i jednostkę.");
        const item = { name: s("name"), amount:purchase ? purchaseLabel(purchase) : (readPurchase(previous ?? {}) ? "" : previous?.amount ?? ""),
          ...(purchase ? {purchase} : {}), price: n("price"), bought: b("bought"),
          ...(data.cycleStart ? { cycleStart: data.cycleStart } : {}), ...(data.generated?{generated:true}:{}) };
        if (data.index === "") state.items.push(item);
        else state.items[Number(data.index)] = item;
      } else if (data.form === "delete-shopping") {
        state.items.splice(Number(data.index), 1);
      } else if (data.form === "budget") {
        state.budget = n("budget");
      }
    });
  });
});

document.addEventListener("input", event => {
  const field=event.target;
  if (field.form?.dataset.form==="shopping") {
    const history=shoppingHistory.get(field.form);
    if (history && ["purchaseQuantity","purchaseUnit","price"].includes(field.name)) history.dirty.add(field.name);
    if (["name","purchaseQuantity","purchaseUnit"].includes(field.name)) updateShoppingMeasure(field.form,field.name==="name");
  }
  if (["receiptName","receiptQuantity","receiptUnit","receiptPieces"].includes(field.name))
    updateReceiptMeasure(field.closest('[data-row="receipt"]'),field.name==="receiptName");
});

document.addEventListener("change", event => {
  const field = event.target;
  if (field.form?.dataset.form==="settle-receipt" && field.name.startsWith("use")) {
    const fields=field.closest("[data-settlement-line]").querySelector("[data-intake-fields]");
    fields.hidden=!field.checked;
    for (const control of fields.querySelectorAll("input,select")) control.disabled=!field.checked;
  }
  if (cooking && field.name==="cookingPortions" && field.validity.valid && field.valueAsNumber>=1) {
    cooking.portions=field.valueAsNumber;
    renderCookingIngredients();
  }
  if (cooking && field.matches("[data-ingredient-check]")) {
    const index=Number(field.dataset.ingredientCheck);
    if(field.checked) cooking.checked.add(index); else cooking.checked.delete(index);
  }
  if (field.name==="barcodeImage" && field.files?.[0]) void readBarcodePhoto(field);
  if(field.name==="priority" && field.form?.elements.menuWeights) {
    const group=field.form.elements.menuWeights;
    group.hidden=group.disabled=field.value!=="weighted";
  }
  if (field.name==="autoStart") {
    const duration=field.form.elements.days;
    const previous=Number(duration.value);
    duration.replaceChildren(...menuDurations(field.value).map(([count,label])=>new Option(label,count)));
    duration.value=String(Math.min(previous,Number(duration.options[duration.options.length-1].value)));
  }
  if (field.id === "price-filter") {
    settings.priceFilter = field.value;
    render();
    $("price-filter")?.focus();
  }
  if (field.name === "source") {
    const manual = $("manual-meal");
    manual.hidden = Boolean(field.value);
    for (const input of manual.querySelectorAll("input, select, button")) input.disabled = manual.hidden;
    manual.querySelector('[name="name"]').required = !manual.hidden;
  }
  if (field.name === "receiptProduct") {
    const product = registry.data.products.find(item => item.id === field.value);
    const row = field.closest("[data-row]");
    if (product) row.querySelector('[name="receiptName"]').value = product.name;
    updateReceiptMeasure(row,true);
  }
});

document.addEventListener("click", event => {
  const target = event.target.closest("[data-action]");
  if (!target || saving) return;
  const data = target.dataset;
  const selected = data.action;
  if (selected==="recipe-more") { recipePagination.manual(); return; }
  if (selected==="recipe-mode") {
    if (recipePagination.setMode(data.mode)) updateRecipeControls();
    return;
  }
  if (selected==="cook-from-stock") { showStockSuggestions(); return; }
  if (selected==="plan-stock-recipe" || selected==="plans-changed") { openQuickPlan(data); return; }
  if (selected==="tomorrow-workflow") { void showTomorrowWorkflow().catch(error=>showDialog("Plan gotowania na jutro","<p>"+h(error.message)+"</p>")); return; }
  if (selected==="recipe-taste") {
    const recipe=(data.source==="built" ? built : registry.data.recipes).find(row=>row.id===data.id);
    if (!recipe) return;
    form(recipe.name,"recipe-taste",select("Preferencja","taste",recipePreference(registry.data.profile,recipe,data.source),
      [["","Brak preferencji"],...Object.entries(tasteLabels)]),{data:{id:data.id,source:data.source,revision:registry.revision}});
    return;
  }
  if (selected==="edit-settlement" && pendingReceipt) {
    const draft=pendingReceipt;
    pendingReceipt=null;
    recordForm("receipts","",{...draft.receipt,...draft.scan,allowDuplicate:draft.allowDuplicate});
    return;
  }
  if (selected === "theme") {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem(modeKey, next); } catch { /* Optional preference. */ }
    return;
  }
  if (selected === "close") { modal.close(); return; }
  if (selected === "more") {
    showDialog("Więcej", `<nav class="more-nav" aria-label="Pozostałe moduły">${nav.slice(4).map(item => navLink(item, currentPage())).join("")}</nav>`);
    return;
  }
  if (selected === "refresh") { void load(); return; }
  if (selected === "import") { importDialog(); return; }
  if (!active()) return;

  if (selected==="global-search") return openGlobalSearch();
  if (selected === "week") {
    const offset = Number(data.offset);
    settings.week = offset ? isoAdd(settings.week, offset * 7) : activeWeek;
    if (!offset) settings.day = dayOfWeek;
    render();
    void load();
  }
  if (selected === "day") {
    settings.day = Number(data.value);
    render();
    view.querySelector('[data-action="day"][data-value="' + settings.day + '"]')?.focus();
  }
  if (selected === "stock-filter") {
    settings.stockFilter = data.value;
    render();
    view.querySelector('[data-action="stock-filter"][data-value="' + data.value + '"]')?.focus();
  }
  if (["scan","history","undo","receive","cook","swaps","choose-swap","sync-shopping"].includes(selected)) { void openWorkflow(selected,data).catch(error=>{setStatus(error.message);dialogError(error.message)}); return; }
  if (selected === "restore-backup") {
    pendingRestore=null;
    form("Sprawdź kopię JSON","restore-preview",'<label>Kopia NutriChef (do 200 KB)<input type="file" name="backupFile" accept=".json,application/json" required></label>'+
      check("Dołącz pomiary i aktywność","includeHealth",false),{submit:"Sprawdź kopię"});
  }
  if(selected==="open-package") {
    const lot=registry.data.stocks.find(item=>item.id===data.id);
    if(!lot) return;
    form("Otwórz opakowanie","open-package-preview",date("Data otwarcia","opened",today,true)+
      date("Termin po otwarciu z etykiety (opcjonalnie)","until",""),
      {data:{id:lot.id,revision:registry.revision},submit:"Sprawdź wpływ"});
  }
  if(selected==="transfer-stock") {
    const lot=registry.data.stocks.find(item=>item.id===data.id);
    if(!lot) return;
    const product=registry.data.products.find(item=>item.id===lot.productId);
    const targets=places.filter(([key])=>key!==lot.location);
    form("Przenieś · "+product.name,"transfer-preview",select("Lokalizacja docelowa","location",targets[0][0],targets),
      {data:{id:lot.id,revision:registry.revision},submit:"Sprawdź wpływ"});
  }
  if (selected==="log-waste") {
    const lot=registry.data.stocks.find(item=>item.id===data.id);
    const product=registry.data.products.find(item=>item.id===lot?.productId);
    if(!lot || !product) return;
    const free=context().analysis.reservations.find(item=>item.id===lot.id)?.free ?? lot.quantity;
    form("Strata · "+product.name,"log-waste",
      (free<lot.quantity?"<p>Ta partia jest w planie. Zapis straty przeliczy rezerwacje i braki zakupowe.</p>":"")+
      num("Stracona ilość ("+product.unit+")","quantity",lot.quantity,lot.quantity,0.001,"0.001",true)+
      date("Data straty","date",today,true)+select("Powód","reason","expired",Object.entries(wasteReasons))+
      moneyInput("Koszt straty (PLN, opcjonalnie)","cost",null)+
      select("Czy można było zapobiec?","preventable","",[["","Nieustalone"],["yes","Tak"],["no","Nie"]])+
      area("Notatki","notes","",600),{data:{id:lot.id,revision:registry.revision},submit:"Zapisz stratę"});
  }
  if (selected==="notices") openNotices();
  if (selected==="notice-settings") {
    const muted=new Set(registry.data.profile.noticeMuted||[]);
    form("Typy powiadomień","notice-settings",Object.entries(noticeKinds).map(([key,title])=>
      check(title,"notice-"+key,!muted.has(key))).join(""),{data:{revision:registry.revision}});
  }
  if (selected==="notice-read" || selected==="notice-snooze") {
    const item=context().notices[Number(data.index)];
    if(!item) return;
    noticeStates[item.id]=selected==="notice-read"?{read:true}:{until:Date.now()+3600000};
    try {
      const entries=Object.entries(noticeStates).slice(-200);
      sessionStorage.setItem(noticeStorageKey,JSON.stringify(Object.fromEntries(entries)));
    } catch { /* Session storage is optional. */ }
    render();
    openNotices(selected==="notice-read"?Number(data.index):null);
  }
  if (selected === "dashboard-layout") {
    const rows=dashboardLayout(registry.data.profile).map(({key,visible})=>
      '<div class="list-row" data-widget="'+h(key)+'">'+check(dashboardWidgets[key],"widget-"+key,visible)+
      '<div class="actions">'+action("Przesuń wyżej · "+dashboardWidgets[key],"widget-up")+
      action("Przesuń niżej · "+dashboardWidgets[key],"widget-down")+"</div></div>").join("");
    form("Dostosuj pulpit","dashboard-layout",rows,{data:{revision:registry.revision}});
  }
  if (selected==="widget-up" || selected==="widget-down") {
    const row=target.closest("[data-widget]");
    if(selected==="widget-up" && row.previousElementSibling?.matches("[data-widget]")) row.previousElementSibling.before(row);
    if(selected==="widget-down" && row.nextElementSibling?.matches("[data-widget]")) row.nextElementSibling.after(row);
    target.focus();
  }
  if (selected === "barcode") {
    const supported=typeof window.BarcodeDetector==="function";
    form("Znajdź produkt","barcode",text("Kod EAN / GTIN","barcode","",14,true)+
      (supported?'<label>Zrób zdjęcie kodu<input type="file" name="barcodeImage" accept="image/*" capture="environment"></label>':""),
      {submit:"Szukaj"});
  }
  if (selected === "export-csv") {
    const choices={products:"Produkty",stocks:"Zapasy",shopping:"Zakupy",receipts:"Paragony i ceny",meals:"Jadłospis",statistics:"Statystyki tygodniowe"};
    showDialog("Eksport CSV",'<ul class="list">'+Object.entries(choices).map(([key,title])=>
      '<li><a class="button ghost" href="/api/export/csv?type='+key+'">'+h(title)+'</a></li>').join("")+"</ul>");
  }
  if(selected==="monthly-budget") {
    form("Podsumowanie miesiąca","monthly-budget",input("Miesiąc","month",today.slice(0,7),{type:"month",required:true}),{submit:"Pokaż"});
  }
  if(selected==="menu-weight-profile") {
    form("Wagi generatora","menu-weight-profile",menuWeightFields(registry.data.profile.menuWeights)+
      check("Wróć do trybów domyślnych przy otwieraniu generatora","useDefaults",false),{data:{revision:registry.revision}});
  }
  if (selected === "backup") {
    showDialog("Kopie zapasowe","<p>Zaszyfrowana kopia danych Twojego konta. Zachowaj hasło w bezpiecznym miejscu.</p>"+
      action("Utwórz i pobierz","recovery-create")+action("Sprawdź kopię","recovery-verify")+
      action("Eksport JSON do importu danych","backup-legacy"));
  }
  if (selected === "recovery-create" || selected === "recovery-verify") {
    const creating=selected==="recovery-create";
    const password='<label>Hasło szyfrowania (min. 16 znaków)<input name="recoveryPassword" type="password" minlength="16" maxlength="256" autocomplete="off" required></label>';
    form(creating?"Utwórz zaszyfrowaną kopię":"Sprawdź zaszyfrowaną kopię",selected,password+
      (creating ? check("Dołącz dane zdrowotne, ich historię i dane techniczne potrzebne do odtworzenia","includeHealth",false) :
        '<label>Plik kopii<input name="recoveryFile" type="file" accept=".json,application/json" required></label><label>Raport z lokalnego odtworzenia (opcjonalny)<input name="recoveryProof" type="file" accept=".json,application/json"></label>'),
      {submit:creating?"Utwórz i pobierz":"Sprawdź integralność"});
  }
  if (selected === "backup-legacy") {
    form("Eksport JSON do importu danych","backup",check("Dołącz prywatne pomiary i aktywność","includeHealth",false),
      {submit:"Pobierz plik"});
  }
  if (selected === "auto-menu") {
    const maxStart=isoAdd(settings.week,5);
    const starts=shortPlanDays().filter(([day])=>day>=today && day<=maxStart);
    if(!starts.length) { showDialog("Ułóż menu","<p>Wybierz tydzień, w którym pozostały co najmniej dwa dni.</p>"); return; }
    const start=starts.find(([day])=>day===isoAdd(settings.week,settings.day))?.[0] ?? starts[0][0];
    autoMenuForm(start,starts);

  }
  if(selected==="month-view") {
    void openMonthCalendar(data.month || isoAdd(settings.week,settings.day).slice(0,7)).catch(error=>dialogError(error.message));
  }
  if(selected==="open-month-day") {
    settings.week=data.week;
    settings.day=Number(data.day);
    settings.weekView=false;
    modal.close();
    render();
    void load();
  }
  if (selected==="validation-day") {
    if (modal.open) modal.close();
    settings.day=Number(data.day);
    settings.weekView=false;
    const focus=()=>document.querySelector(data.slot ? '[data-validation-slot="'+data.slot+'"]' : ".days .selected")?.focus();
    if (location.hash!=="#plan") {
      addEventListener("hashchange",focus,{once:true});
      location.hash="plan";
    } else {
      render();
      focus();
    }
    return;
  }
  if(selected==="week-view" || selected==="open-plan-day") {
    settings.weekView=selected==="week-view"?!settings.weekView:false;
    if(selected==="open-plan-day") settings.day=Number(data.value);
    render();
  }
  if(selected==="move-meal") {
    const slot=Number(data.slot),source=isoAdd(settings.week,settings.day);
    const meal=active().state.days[settings.day]?.[slot];
    if(!meal) return;
    form("Przenieś · "+meal.name,"move-preview",
      select("Dzień docelowy","destination",source,shortPlanDays())+
      select("Posiłek docelowy","destinationSlot",slot,slots.map((label,i)=>[i,label])),
      {data:{source,slot,week:settings.week,revision:active().revision,reg:registry.revision},submit:"Pokaż podgląd"});
  }
  if(selected==="copy-week") {
    const source=settings.week;
    const start=source<activeWeek?activeWeek:isoAdd(source,7);
    const targets=Array.from({length:8},(_,index)=>isoAdd(start,index*7)).map(week=>[week,dayLabel(week)+" – "+dayLabel(isoAdd(week,6))]);
    form("Kopiuj tydzień","copy-week-preview",
      select("Tydzień docelowy","destination",targets[0][0],targets)+
      "<p>Planer uzupełni wolne miejsca od dzisiaj.</p>",
      {data:{source,revision:active().revision,reg:registry.revision},submit:"Pokaż podgląd"});
  }
  if(selected==="copy-day") {
    const source=isoAdd(settings.week,settings.day);
    const options=shortPlanDays().filter(([day])=>day!==source);
    form("Kopiuj posiłki · "+dayLabel(source),"copy-preview",
      select("Dzień docelowy","destination",options[0][0],options)+
      "<p>Skopiowane zostaną posiłki pasujące do wolnych miejsc.</p>",
      {data:{source,week:settings.week,revision:active().revision,reg:registry.revision},submit:"Pokaż podgląd"});
  }
  if (selected === "recipe-links") {
    void previewRecipeLinks(settings.week).catch(error=>setStatus(error.message));
    return;
  }
  if (selected === "preview-meal-prep") {
    const week=settings.week;
    void perform(async()=>{
      const result=await callPlanning("simulate_plan",{week,week_revision:active().revision,
        expected_revision:registry.revision,meal_prep_only:true});
      const body=mealPrepMarkup(result.meal_prep);
      keepDialog=true;
      if (result.simulation_id && result.meal_prep.proposals.length)
        form("Podgląd Meal prep","plan-commit",body,{data:{simulation:result.simulation_id,key:crypto.randomUUID()},submit:"Zapisz wybrane zadania"});
      else showDialog("Podgląd Meal prep",body+closeAction());
      return "Przeliczono przygotowania.";
    });
    return;
  }
  if (selected === "plan-simulation") {
    const keys=["sniadanie","drugie_sniadanie","obiad","podwieczorek","kolacja"];
    form("Symuluj zmianę","plan-preview",
      select("Dzień","date",isoAdd(settings.week,settings.day),shortPlanDays())+
      select("Posiłek","meal",keys[0],keys.map((key,i)=>[key,slots[i]]))+
      select("Przepis","recipe",built[0]?.id,built.map(r=>[r.id,r.name])),
      {data:{week:settings.week,revision:active().revision,reg:registry.revision},submit:"Przelicz bilans"});
  }
  if (selected === "edit") recordForm(data.collection, data.id);
  if (selected==="meal-lock") {
    const slot=Number(data.slot), day=isoAdd(settings.week,settings.day);
    const entry=active().state.days[settings.day]?.[slot];
    if(!entry) return;
    const locked=mealLocked(registry.data,day,slot);
    const title=locked?"Odblokuj posiłek":"Zablokuj posiłek";
    form(title,"meal-lock","<p>"+h(entry.name)+" · "+h(dayLabel(day))+"</p>",
      {data:{week:settings.week,date:day,slot,"week-revision":active().revision,revision:registry.revision,lock:locked?"":"yes"},submit:title});
  }
  if (selected==="skip-meal" || selected==="restore-meal") {
    const week=settings.week;
    const skipped=selected==="skip-meal";
    const before=active();
    const day=isoAdd(week,settings.day);
    void perform(async ()=>{
      await workflowRequest("set_meal_skipped",{week,date:day,slot:Number(data.slot),skipped,
        week_revision:before.revision,expected_revision:registry.revision});
      const [plan,calendar]=await Promise.all([readWeek(week),request("/api/reservations")]);
      weeks.set(week,plan);
      reservationCalendar=calendar;
      return skipped?"Pominięto danie. Zwolniono jego rezerwacje składników.":"Przywrócono danie do planu.";
    });
    return;
  }
  if (selected==="prepare-planned-meal") {
    const week=settings.week;
    const plan=active();
    const day=isoAdd(week,settings.day);
    void perform(async ()=>{
      await workflowRequest("prepare_planned_meal",{week,date:day,slot:Number(data.slot),
        week_revision:plan.revision,expected_revision:registry.revision});
      registry=await request("/api/registry");
      return "Oznaczono jako przygotowane w Meal prep.";
    });
    return;
  }
  if (selected==="meal-consumption") {
    const slot=Number(data.slot), day=isoAdd(settings.week,settings.day);
    const entry=active().state.days[settings.day]?.[slot];
    if(!entry) return;
    const consumed=mealConsumption(registry.data,day,slot,entry);
    form(consumed?"Cofnij oznaczenie spożycia":"Oznacz jako zjedzone","meal-consumption",
      "<p>"+h(entry.name)+" · "+h(dayLabel(day))+"</p>"+(consumed?"":countInput("Zjedzone porcje","portions",entry.meta?.portions || 1,20,1,true)),
      {data:{week:settings.week,date:day,slot,"week-revision":active().revision,revision:registry.revision,clear:consumed?"yes":""},
        submit:consumed?"Cofnij oznaczenie":"Zapisz spożycie"});
  }
  if (selected === "meal-recipe") {
    const meal = active().state.days[settings.day]?.[Number(data.slot)];
    const recipe = recipeForMeal(meal, built, registry.data.recipes);
    const ingredients = meal?.ingredients ?? recipe?.ingredients ?? [];
    if (!meal) return;
    const timing = mealMorningTime(meal,built.find(row=>row.id===meal.recipe),registry.data,isoAdd(settings.week,settings.day),data.slot,today,active().state.days[settings.day]);
    const prepStatus = {ready:"wykonane",planned:"zaplanowane",unconfirmed:"niepotwierdzone",unlinked:"brak powiązania"};
    showDialog(meal.name, recipeTimeDetails(timing) +
      (timing.evening_prep_required ? "<p>Przygotowanie wieczorne · "+prepStatus[timing.evening_prep_status]+"</p>" : "") +
      `<div class="recipe-art-detail">${recipe ? recipeArt(recipe, meal.recipe ? "built" : "custom") : ""}</div>
      <h3>Składniki</h3><ul>${ingredients.map((item,index) => {
        const [name, quantity, unit] = Array.isArray(item) ? item : [item.name, item.quantity, item.unit];
        return `<li>${h(name)} · ${h(mealIngredientLabel(meal,index,quantity,unit))}</li>`;
      }).join("")}</ul>
      ${recipe?.steps?.length ? '<h3>Przygotowanie</h3><ol>'+recipe.steps.map(step=>'<li>'+h(step)+'</li>').join("")+'</ol>' : ""}
      <div class="dialog-actions">${recipe?.steps?.length ? action("Tryb gotowania","cooking-meal",{slot:data.slot},"") : ""}${closeAction()}</div>`);
    return;
  }
  if (selected === "recipe") recipeDetails(data.source, data.id);
  if (selected === "recipe-versions") void showRecipeVersions(data.id,data.before).catch(error=>dialogError(error.message));
  if (selected === "recipe-restore") form("Przywróć wersję","restore-recipe-version",
    "<p>Bieżący przepis trafi do historii wersji.</p>",{data:{id:data.id,version:data.version,revision:data.revision},submit:"Przywróć"});
  if (selected === "cooking-recipe") {
    const recipe=(data.source==="built"?built:registry.data.recipes).find(item=>item.id===data.id);
    startCooking(recipe);
  }
  if (selected === "cooking-meal") {
    const slot=Number(data.slot);
    const meal=active().state.days[settings.day]?.[slot];
    startCooking(recipeForMeal(meal,built,registry.data.recipes),meal,slot);
  }
  if (selected.startsWith("cooking-") && cooking && modal.querySelector("#cooking-mode")) {
    if(selected==="cooking-next" || selected==="cooking-prev") {
      cooking.step+=selected==="cooking-next"?1:-1;
      renderCookingStep(true);
    }
    if(selected==="cooking-timer") startCookingTimer();
    if(selected==="cooking-remove-timer") {
      cooking.timers=cooking.timers.filter(timer=>timer.id!==data.id);
      renderCookingTimers();
    }
    if(selected==="cooking-awake") void toggleCookingWake();
    if(selected==="cooking-finish") {
      const {slot,portions}=cooking;
      stopCooking();
      if(slot!=null) void openWorkflow("cook",{slot,portions});
      else modal.close();
    }
  }
  if (selected === "meal") mealForm(Number(data.slot));
  if (selected === "delete-meal") deleteDialog("Usunąć posiłek?", "Wybrany posiłek zostanie wykreślony z dnia.", "delete-meal", {
    week: data.week, revision: data.revision, day: data.day, slot: data.slot
  });
  if (selected === "delete-shopping") deleteDialog("Usunąć pozycję?", "Pozycja zostanie usunięta z tygodniowej listy.", "delete-shopping", {
    week: data.week, revision: data.revision, index: data.index
  });
  if (selected === "delete-record") deleteDialog("Usunąć wpis?", "Potwierdź usunięcie rekordu.", "delete-record", {
    collection: data.collection, id: data.id, revision: registry.revision
  });
  if (selected==="offline-save") void perform(saveOfflineShopping);
  if (selected==="offline-sync") void perform(syncOfflineShopping);
  if (selected==="offline-clear") void perform(async()=>{
    localStorage.removeItem(OFFLINE_KEY);
    return "Usunięto kopię z tego urządzenia.";
  });
  if (selected === "shopping-item") shoppingForm(data.index == null ? undefined : Number(data.index));
  if (selected === "package-options") {
    const line=context().analysis.shopping[Number(data.cycle)].lines[Number(data.line)];
    showDialog("Opakowania · "+line.name,line.packageOrders.map(order=>
      "<h3>"+h(dayLabel(order.day))+" · brak "+h(qty(order.required))+" "+h(line.unit)+"</h3><ul>"+
      order.options.map((option,i)=>"<li>"+h((i===0?"Wyliczony zakup · ":"")+option.count+" × "+qty(option.size)+" "+line.unit+" · "+pln(option.cost)+" · nadwyżka "+qty(option.remaining)+" "+line.unit)+"</li>").join("")+"</ul>").join(""));
  }
  if (selected === "cycle-add") {
    const cycle = context().analysis.shopping[Number(data.cycle)];
    const line = cycle.lines[Number(data.line)];
    shoppingForm(undefined, { name: line.name, purchase:plannedPurchase(line), cycleStart: cycle.start,generated:true });
  }
  if (selected === "bought") void perform(() => changeWeek(state => {
    const item = state.items[Number(data.index)];
    item.bought = !item.bought;
  }));
  if (selected === "budget") form("Limit tygodnia", "budget", moneyInput("Limit (zł)", "budget", active().state.budget, true), {
    data: { week: settings.week, revision: active().revision }
  });
  if (selected === "consume") {
    if (!registry.data.products.length) { recordForm("products"); return; }
    form("Rozchód FEFO", "consume",
      select("Produkt", "productId", "", [["", "Wybierz produkt"], ...productOptions()], true) +
      quantityInput("Zużyta ilość w jednostce produktu", "quantity", "", true) + date("Data użycia", "date", today, true),
      { data: { revision: registry.revision } });
  }
  if (selected === "prep-status") {
    const item = registry.data.prep.find(record => record.id === data.id);
    if (item?.status==="planned" && item.batchIngredients?.length) {
      form("Przygotowano · "+item.name,"settle-prep-batch",
        "<p>Potwierdź rozchód składników pełnej partii z Twoich zapasów.</p><ul>"+
        item.batchIngredients.map(row=>"<li>"+h(row.name)+" · "+h(qty(row.full))+" "+h(row.unit)+"</li>").join("")+"</ul>",
        {data:{id:item.id,revision:registry.revision,key:crypto.randomUUID()},submit:"Potwierdź rozchód"});
      return;
    }
    const { id, ...record } = item;
    record.status = item.status === "planned" ? "ready" : "used";
    void perform(() => saveRegistry("write_registry", { operation: "upsert", collection: "prep", id, record }));
  }
  if (selected === "add-row") {
    const container = modal.querySelector('[data-rows="' + data.type + '"]');
    container.insertAdjacentHTML("beforeend", data.type === "ingredient" ? ingredientRow() : receiptRow());
    if (data.type==="receipt") updateReceiptMeasure(container.lastElementChild);
    container.lastElementChild.querySelector("input")?.focus();
  }
  if (selected === "remove-row") { target.closest("[data-row]").remove(); updateReceiptBalance(); }
});

addEventListener("hashchange", () => {
  if (modal.open && !saving) modal.close();
  render();
  if (!active()) void load();
});
addEventListener("focus", () => void load(true));
document.addEventListener("visibilitychange", () => void load(true));
setInterval(() => void load(true), 15000);
render();
void load();

const workflowRequest=(action,args={})=>request("/api/workflow","POST",{action,...args});
function shoppingDiff(ctx) {
  const planned=ctx.analysis.shopping.flatMap(c=>c.lines.map(l=>{
    const purchase=plannedPurchase(l);
    return {name:l.name,amount:purchaseLabel(purchase),purchase,cycleStart:c.start,generated:true,bought:false,price:null};
  }));
  const matches=(a,b)=>a.name===b.name && a.cycleStart===b.cycleStart;
  const items=ctx.plan.items;
  const changes=[];
  for(const item of planned) {
    const index=items.findIndex(i=>matches(i,item));
    if(index<0) changes.push({label:"Dodaj",item});
    else if(items[index].generated && !items[index].bought) {
      const current=normalizePurchase(readPurchase(items[index]) ?? {});
      const target=normalizePurchase(item.purchase);
      if (!current || !target || current.baseUnit!==target.baseUnit || current.baseQuantity!==target.baseQuantity || purchaseOption(readPurchase(items[index]))!==purchaseOption(item.purchase))
        changes.push({label:"Zmień",index,item:{...items[index],amount:item.amount,purchase:item.purchase}});
    }
  }
  items.forEach((item,index)=>{
    if(item.generated && item.cycleStart && !item.bought && !planned.some(p=>matches(item,p))) changes.push({label:"Usuń",index,item});
  });
  return changes;
}
function cookingRows(day,slot,portions) {
  const meal=active().state.days[day][slot];
  const recipe=built.find(r=>r.id===meal.recipe);
  const on=isoAdd(settings.week,day);
  const ingredients=mealIngredientsAfterPrep(meal.ingredients||recipe?.ingredients||[],meal,on,slot,
    {...registry.data,prep:registry.data.prep.filter(task=>task.stockSettlement)});
  const required=new Map(),notes=[];
  const {reservations}=context().analysis;
  for(const [name,q,unit] of ingredients) {
    const product=matchProduct(registry.data.products,name,unit);
    if(!product) {notes.push(name+" · brak powiązanej partii");continue;}
    required.set(product,amount((required.get(product)||0)+q*portions/(meal.meta?.portions||1)));
  }
  const rows=[];
  for(const [product,need] of required) {
    let remaining=need;
    const pool=registry.data.stocks.filter(l=>l.productId===product.id && l.availableOn<=on).map(l=>({...l,until:stockDeadline(l,product,registry.data.profile)}))
      .filter(l=>!l.until || l.until>=on).sort((a,b)=>(a.until||"9999").localeCompare(b.until||"9999") || a.availableOn.localeCompare(b.availableOn));
    for(const lot of pool) {
      const available=availableForMeal(reservations.find(row=>row.id===lot.id),on,slot);
      if(!available) continue;
      const proposed=amount(Math.min(remaining,available));
      remaining=amount(remaining-proposed);
      rows.push(num(product.name+" · "+locations[lot.location]+" · "+(lot.label || lot.availableOn)+(lot.until?" · do "+lot.until:"")+" · dostępne "+qty(available)+" "+product.unit,"lot-"+lot.id,proposed,available));
    }
    if(remaining) notes.push(product.name+" · poza zapasem "+qty(remaining)+" "+product.unit);
  }
  return rows.join("") + notes.map(n=>"<p>"+h(n)+"</p>").join("") + (!ingredients.length?"<p>Posiłek bez gramatur. Brak rozchodu z zapasów.</p>":"");
}
function swapOptions(slot) {
  const ctx=context(), day=settings.day, current=ctx.plan.days[day]?.[slot];
  const other=ctx.plan.days[day]?.[1-slot];
  const date=isoAdd(ctx.week,day);
  const otherMinutes=other && !other.skipped ? mealMorningTime(other,built.find(r=>r.id===other.recipe),ctx.registry,date,1-slot,today).planned_morning_minutes : 0;
  const candidates=[...registry.data.recipes.map(r=>({r,type:"custom"})),...built.map(r=>({r,type:"built"}))];
  const basePlan=structuredClone(ctx.plan);
  delete (basePlan.days[day]??={})[slot];
  const base=analyze(ctx.week,basePlan,ctx.registry,built,today);
  return candidates.filter(({r})=>r.name!==current?.name && !r.addedAlcohol &&
    !(day<5 && slot===1 && ctx.registry.profile.portableWeekdays && r.portable!==true) &&
    !(slot<2 && (otherMinutes==null || (r.eveningInstructions ? r.morningMinutes : r.minutes)==null ||
      (r.eveningInstructions ? r.morningMinutes : r.minutes)+otherMinutes>ctx.registry.profile.morningMinutes))).map(({r,type})=>{
      const ingredients=r.ingredients.map(v=>Array.isArray(v)?v:[v.name,amount(v.quantity/r.servings),v.unit]);
      const state=structuredClone(basePlan);
      state.days[day][slot]={name:r.name,recipe:"",ingredients};
      const next=analyze(ctx.week,state,ctx.registry,built,today);
      const stock=next.ingredientBalance.filter(i=>i.stockUsed>(base.ingredientBalance.find(b=>b.name===i.name && b.unit===i.unit)?.stockUsed||0)).map(i=>i.name);
      const unknown=next.shopping.some((c,j)=>c.lines.some(l=>l.cost==null && l.purchaseQuantity>(base.shopping[j].lines.find(v=>v.name===l.name && v.unit===l.unit)?.purchaseQuantity||0)));
      const excluded=next.warnings.some(w=>w.day===isoAdd(ctx.week,day) && w.code==="alcohol");
      return {r,type,stock,unknown,excluded,cost:amount(next.budget.estimatedPurchases-base.budget.estimatedPurchases),uncertainMorning:slot<2 && (!other || otherMinutes==null)};
    }).filter(v=>!v.excluded).sort((a,b)=>Number(a.unknown)-Number(b.unknown)||a.cost-b.cost||b.stock.length-a.stock.length||a.r.minutes-b.r.minutes).slice(0,3);
}

let scanAttempt=0;
modal.addEventListener("close",()=>scanAttempt++);
document.addEventListener("change",async e=>{
  if(e.target.name==="cookedPortions" && e.target.validity.valid) {
    const form=e.target.form;
    $("cook-lots").innerHTML=cookingRows(settings.day,Number(form.dataset.slot),e.target.valueAsNumber);
  }
  if(!e.target.matches("[data-file]") || !e.target.files?.[0]) return;
  const file=e.target.files[0],attempt=++scanAttempt;
  showDialog("Odczyt paragonu","<p role='status'>Rozpoznaję tekst na urządzeniu…</p>");
  try {
    const {beginReceiptScan}=await import("./receipt-scan.mjs");
    const result=await beginReceiptScan(file);
    if(attempt!==scanAttempt || !modal.open) return;
    const lines=result.lines.map(line=>{
      const hint=scannedPurchaseHint(registry.data.receipts,result.shop,line,result.date);
      const catalog=registry.data.products.find(item=>item.id===hint?.productId) ??
        purchaseProduct(registry.data.products,hint?.name ?? line.name);
      const catalogHint=catalog?.id ? scannedCatalogPackage(line,catalog) : null;
      const entered=hint?.purchase ?? catalogHint ?? {quantity:line.quantity,unit:line.unit==="szt" ? "szt." : line.unit};
      const normalized=normalizePurchase(entered);
      const unit=normalized?.baseUnit ?? entered.unit;
      const name=hint?.name ?? line.name;
      const product=registry.data.products.find(item=>item.id===hint?.productId && item.unit===unit) ??
        matchProduct(registry.data.products,name,unit);
      return {...line,name,unit,receiptName:line.name.slice(0,80),quantity:normalized?.baseQuantity ?? line.quantity,
        purchase:normalized ? entered : undefined,productId:product?.id,historyHint:Boolean(hint?.purchase ?? catalogHint)};
    });
    recordForm("receipts","",{...result,lines});
  } catch(error) {if(attempt===scanAttempt && modal.open) {await openWorkflow("scan",{});dialogError(error.message);}}
});

async function openReceiptSettlement(receipt,registryRevision,allowDuplicate,scan) {
  const total=receiptLineCents(receipt.lines);
  if (receipt.declaredTotal!=null && Math.round(receipt.declaredTotal*100)!==total)
    throw new Error("Popraw kwoty pozycji. Ich suma różni się od kwoty na paragonie.");
  if (receipt.date>today) throw new Error("Data paragonu nie może być późniejsza niż dzisiejsza.");
  const week=isoAdd(receipt.date,-((new Date(receipt.date+"T12:00Z").getUTCDay()+6)%7));
  const plan=await readWeek(week);
  const links=new Set();
  const options=[["","Bez odhaczania"],...plan.state.items.flatMap((item,index)=>
    item.bought ? [] : [[index,item.name+(item.amount ? " · "+item.amount : "")]])];
  const rows=receipt.lines.map((line,i)=>{
    const product=registry.data.products.find(item=>item.id===line.productId) ||
      matchProduct(registry.data.products,line.name,line.unit);
    const names=new Set([line.name,product?.name,...(product?.aliases ?? [])].filter(Boolean).map(nameKey));
    const matches=plan.state.items.flatMap((item,index)=>{
      if (item.bought || !names.has(nameKey(item.name))) return [];
      const planned=normalizePurchase(readPurchase(item) ?? {});
      return !planned || (planned.baseUnit===line.unit && planned.baseQuantity<=line.quantity) ? [index] : [];
    });
    const link=matches.length===1 && !links.has(matches[0]) ? matches[0] : "";
    if(link!=="") links.add(link);
    const measured=line.unit!=="szt." || line.purchase?.unit==="opk.";
    return `<fieldset class="field-group" data-settlement-line><legend>${h(line.name)} · ${h(qty(line.quantity))} ${h(line.unit)} · ${h(pln(line.total))}</legend>
      ${select("Odhacz na liście","shop"+i,link,options)}
      ${check("Przyjmij do zapasów","use"+i,measured)}
      <div class="fields" data-intake-fields${measured?"":" hidden"}>
        ${columns(quantityInput("Przyjmowana ilość ("+line.unit+")","q"+i,line.quantity),
          select("Przechowywanie","loc"+i,product?.kind==="durable"?"pantry":"fridge",places))}
        ${columns(select("Rodzaj produktu","kind"+i,product?.kind || "fresh",[["fresh","Świeży"],["durable","Trwały"]]),
          date("Termin z etykiety","exp"+i,""))}
      </div>
    </fieldset>`;
  }).join("");
  const budget=receipt.alreadyCounted
    ? "Wydatek już rozliczony · budżet +0,00 zł"
    : "Do budżetu tygodnia "+dayLabel(week)+" · +"+pln(total/100);
  pendingReceipt={receipt,week,weekRevision:plan.revision,registryRevision,allowDuplicate,scan};
  form("Rozliczenie paragonu","settle-receipt",
    "<p>"+h(receipt.shop+" · "+dayLabel(receipt.date))+"</p><p><strong>"+h(budget)+"</strong></p>"+rows,
    {submit:"Zapisz i rozlicz",remove:action("Popraw paragon","edit-settlement")});
  for (const control of modal.querySelectorAll("[data-intake-fields][hidden] input,[data-intake-fields][hidden] select"))
    control.disabled=true;
}

async function openWorkflow(name,data) {
  const ctx=context();
  if(name==="scan") {
    showDialog("Skanuj paragon",'<label>Zrób zdjęcie<input data-file type="file" accept="image/*" capture="environment"></label><label>Wybierz z galerii<input data-file type="file" accept="image/*"></label>');
  } else if(name==="history") {
    const result=await workflowRequest("get_history");
    showDialog("Historia zmian",result.events.length?result.events.map(e=>'<div class="list-row"><div><strong>'+h(e.title)+'</strong><small>'+h(new Date(e.at.replace(" ","T")+"Z").toLocaleString("pl-PL"))+" · #"+e.id+'</small></div>'+(e.undone?"Cofnięto":action("Cofnij","undo",{id:e.id}))+"</div>").join(""):"<p>Historia jest pusta.</p>");
  } else if(name==="undo") {
    form("Cofnąć zmianę #"+data.id+"?","undo","<p>Przywrócisz poprzednie wartości wpisów objętych tą zmianą.</p>",{data:{id:data.id},submit:"Cofnij zmianę"});
  } else if(name==="sync-shopping") {
    const diff=shoppingDiff(ctx);
    form("Zmiany na liście","sync",diff.length?diff.map((v,i)=>check(v.label+" · "+v.item.name+" · "+v.item.amount+" · "+dayLabel(v.item.cycleStart),"diff"+i,true)).join(""):"<p>Lista jest zgodna z planem.</p>",{data:{revision:active().revision,reg:registry.revision},submit:"Zastosuj wybrane"});
  } else if(name==="receive") {
    const receipt=ctx.registry.receipts.find(r=>r.id===data.id);
    const week=isoAdd(receipt.date,-((new Date(receipt.date+"T12:00Z").getUTCDay()+6)%7));
    const regRevision=registry.revision;
    const plan=await readWeek(week);
    const autoLinks=new Set();
    const rows=receipt.lines.map((l,i)=>{
      if(registry.data.intakes?.some(v=>v.receiptId===data.id && v.index===i)) return "";
      const product=registry.data.products.find(item=>item.id===l.productId) || matchProduct(registry.data.products,l.name,l.unit);
      const opts=[["","Bez powiązania"],...plan.state.items.map((v,i)=>[i,v.name+" · "+v.amount])];
      const names=new Set([l.name,product?.name,...(product?.aliases||[])].filter(Boolean).map(nameKey));
      const matches=plan.state.items.flatMap((v,i)=>!v.bought && names.has(nameKey(v.name))?[i]:[]);
      const index=matches.length===1 && !autoLinks.has(matches[0])?matches[0]:-1;
      if(index>=0) autoLinks.add(index);
      return "<fieldset>"+check(l.name,"use"+i,true)+quantityInput("Przyjęta ilość ("+l.unit+")","q"+i,l.quantity,true)+select("Przechowywanie","loc"+i,product?.kind==="durable"?"pantry":"fridge",places)+select("Rodzaj nowego produktu","kind"+i,product?.kind||"fresh",[["fresh","Świeży"],["durable","Trwały"]])+date("Termin z etykiety","exp"+i,"")+select("Powiąż z pozycją zakupów","shop"+i,index<0?"":index,opts)+"</fieldset>";
    }).join("");
    if(!rows) return showDialog("Przyjęcie zakupów","<p>Wszystkie pozycje zostały już przyjęte.</p>");
    form("Przyjmij zakupy do zapasów","receive",rows,{data:{id:data.id,week,revision:plan.revision,reg:regRevision},submit:"Przyjmij wybrane"});
  } else if(name==="cook") {
    const slot=Number(data.slot),meal=ctx.plan.days[settings.day][slot],portions=data.portions || meal.meta?.portions || 1;
    form("Ugotowane · "+meal.name,"cook",countInput("Przygotowane porcje","cookedPortions",portions,20,1,true)+countInput("Porcje odłożone na jutro","leftovers",0,19,0,true)+'<h3>Rozchód partii FEFO</h3><div id="cook-lots">'+cookingRows(settings.day,slot,portions)+"</div>",{data:{slot,day:settings.day,week:ctx.week,revision:active().revision,reg:registry.revision},submit:"Potwierdź rozchód"});
  } else if(name==="swaps") {
    const slot=Number(data.slot),options=swapOptions(slot);
    showDialog("Porównaj zamienniki",options.length?options.map(({r,type,stock,unknown,cost,uncertainMorning})=>'<section class="card"><h3>'+h(r.name)+'</h3><p>'+r.minutes+" min · "+(unknown?"brak pełnej ceny opakowań":pln(cost)+" dodatkowych zakupów")+" · z zapasów: "+h(stock.join(", ")||"brak")+(uncertainMorning?" · sprawdź czas drugiego posiłku":"")+"</p>"+action("Wybierz","choose-swap",{slot,source:type+":"+r.id})+"</section>").join(""):"<p>Brak zamienników spełniających reguły dnia. Dodaj odpowiedni przepis w książce kucharskiej.</p>");
  } else if(name==="choose-swap") {
    mealForm(Number(data.slot));
    const source=modal.querySelector('[name="source"]');
    source.value=data.source;
    source.dispatchEvent(new Event("change",{bubbles:true}));
  }
}
async function submitWorkflow(node,v) {
  const d=node.dataset;
  if(d.form==="sync") {
    if(Number(d.revision)!==active().revision || Number(d.reg)!==registry.revision) throw new Error("Odśwież porównanie.");
    const chosen=shoppingDiff(context()).filter((_,i)=>v.b("diff"+i));
    if(!chosen.length) return "Lista bez zmian.";
    return changeWeek(state=>{
      for(const row of chosen.filter(x=>x.label==="Zmień")) state.items[row.index]=row.item;
      for(const row of chosen.filter(x=>x.label==="Usuń").sort((a,b)=>b.index-a.index)) state.items.splice(row.index,1);
      state.items.push(...chosen.filter(x=>x.label==="Dodaj").map(x=>x.item));
    });
  }
  const revisions={week:d.week,week_revision:Number(d.revision),expected_revision:Number(d.reg)};
  if(d.form==="undo") await workflowRequest("undo_change",{id:Number(d.id)});
  if(d.form==="cook") {
    const lots=[...node.querySelectorAll('[name^="lot-"]')].filter(el=>el.valueAsNumber>0).map(el=>({id:el.name.slice(4),quantity:el.valueAsNumber}));
    await workflowRequest("cook_meal",{...revisions,day:Number(d.day),slot:Number(d.slot),portions:v.n("cookedPortions"),leftovers:v.n("leftovers"),lots});
  }
  if(d.form==="receive") {
    const receipt=registry.data.receipts.find(r=>r.id===d.id);
    const lines=receipt.lines.flatMap((_,i)=>v.b("use"+i)?[{index:i,quantity:v.n("q"+i),location:v.s("loc"+i),kind:v.s("kind"+i),expiresOn:v.s("exp"+i)||null,shoppingIndex:v.s("shop"+i)===""?null:v.n("shop"+i)}]:[]);
    await workflowRequest("receive_receipt",{...revisions,receipt_id:d.id,lines});
  }
  registry=await request("/api/registry");
  weeks.set(settings.week,await readWeek(settings.week));
}


function shortPlanDays() {
  return Array.from({length:7},(_,i)=>isoAdd(settings.week,i)).map(day=>[day,dayLabel(day)]);
}
async function callPlanning(name,args) {
  const result=await request("/api/planning","POST",{name,arguments:args});
  if (!result.success) throw Object.assign(new Error(result.error.message), {status:result.error.code==="REVISION_CONFLICT"?409:400});
  return result.data;
}


function menuDurations(start) {
  const offset=shortPlanDays().findIndex(([day])=>day===start);
  return Array.from({length:6-offset},(_,index)=>{
    const count=index+2;
    return [count,count===7?"Pełny tydzień":count+" dni"];
  });
}

function menuWeightFields(saved) {
  const values=saved?{variety:0,leftovers:0,...saved}:defaultMenuWeights;
  return Object.entries(menuWeightLabels).map(([key,label])=>countInput(label,key+"Weight",values[key],100,0,true)).join("");
}

function autoMenuForm(start,starts) {
  const durations=menuDurations(start);
  const saved=registry.data.profile.menuWeights;
  form("Ułóż menu","auto-preview",select("Początek","autoStart",start,starts)+
    select("Liczba dni","days",durations.at(-1)[0],durations)+
    select("Priorytet","priority",saved?"weighted":"cost",Object.entries(menuPriorities))+
    '<fieldset name="menuWeights"'+(saved?"":" hidden disabled")+'><legend>Wagi od 0 do 100</legend>'+
    menuWeightFields(saved)+"</fieldset>",
    {data:{week:settings.week,revision:active().revision,reg:registry.revision},submit:"Ułóż propozycję"});
}


async function readBarcodePhoto(field) {
  const file=field.files[0];
  const codeInput=field.form.elements.barcode;
  const submit=field.form.querySelector('button[type="submit"]');
  submit.disabled=true;
  let picture;
  try {
    if(file.size>15*1024*1024) throw new Error("Zdjęcie kodu musi mieć maksymalnie 15 MB.");
    const allowed=["ean_8","ean_13","upc_a","itf"];
    const formats=(await BarcodeDetector.getSupportedFormats()).filter(format=>allowed.includes(format));
    if(!formats.length) throw new Error("Wpisz kod ręcznie.");
    picture=await createImageBitmap(file,{resizeWidth:1280});
    const detector=new BarcodeDetector({formats});
    const result=(await detector.detect(picture)).find(item=>normalizeBarcode(item.rawValue));
    if(!result) throw new Error("Brak czytelnego kodu. Spróbuj ponownie lub wpisz go ręcznie.");
    if(codeInput.isConnected) codeInput.value=result.rawValue;
  } catch(error) {
    if(codeInput.isConnected) dialogError(error.message);
  } finally {
    picture?.close();
    submit.disabled=false;
  }
}

let cooking=null;
modal.addEventListener("close",stopCooking);

function startCooking(recipe,meal,slot) {
  if(!recipe?.steps.length) return;
  stopCooking();
  const canRecord=slot!=null && isoAdd(settings.week,settings.day)<=today &&
    !registry.data.cooks?.some(row=>row.id===isoAdd(settings.week,settings.day)+"-"+slot);
  const basePortions=meal?.ingredients?.length ? meal.meta?.portions || 1 : recipe.servings || 1;
  cooking={recipe,slot:canRecord?slot:null,basePortions,portions:meal?.meta?.portions || basePortions,
    ingredients:meal?.ingredients?.length ? meal.ingredients : recipe.ingredients,
    checked:new Set(),timers:[],step:0,wake:null};
  showDialog(recipe.name,`<section class="fields" id="cooking-mode">
    <div id="cooking-step"></div>
    <details><summary>Składniki</summary>
      ${countInput("Porcje","cookingPortions",cooking.portions,canRecord?20:150,1,true)}
      <div id="cooking-ingredients"></div>
    </details>
    <section aria-label="Minutniki">
      <h3>Minutniki</h3>
      <div class="form-columns">
        ${countInput("Minuty","cookingMinutes",5,720,1,true)}
        ${action("Uruchom","cooking-timer")}
      </div>
      <div id="cooking-timers"></div>
      <p id="cooking-alert" role="status" aria-live="polite"></p>
    </section>
    <div class="dialog-actions">
      ${navigator.wakeLock?action("Nie wygaszaj ekranu","cooking-awake"):""}
      ${action(canRecord?"Rozlicz ugotowane":"Zakończ gotowanie","cooking-finish",{},"")}
    </div>
  </section>`);
  renderCookingStep();
  renderCookingIngredients();
  cooking.interval=setInterval(updateCookingTimers,250);
}

function stopCooking() {
  if(!cooking) return;
  clearInterval(cooking.interval);
  if(cooking.wake) void cooking.wake.release().catch(()=>{});
  cooking=null;
}

function renderCookingStep(focus=false) {
  const {recipe,step}=cooking;
  const node=$("cooking-step");
  node.innerHTML=`<h3 tabindex="-1">Krok ${step+1} z ${recipe.steps.length}</h3>
    <p class="cooking-instruction">${h(recipe.steps[step])}</p>
    ${cookingTip(recipe,step) ? `<details><summary>Wskazówka kucharska</summary><p>${h(cookingTip(recipe,step))}</p></details>` : ""}
    <div class="toolbar">
      ${step>0?action("Wstecz","cooking-prev"):""}
      ${step+1<recipe.steps.length?action("Dalej","cooking-next",{},""):""}
    </div>`;
  if(focus) node.querySelector("h3").focus();
}

function renderCookingIngredients() {
  $("cooking-ingredients").innerHTML=cooking.ingredients.map((value,index)=>{
    const [name,quantity,unit]=Array.isArray(value)?value:[value.name,value.quantity,value.unit];
    return `<label class="check"><input type="checkbox" data-ingredient-check="${index}" ${cooking.checked.has(index)?"checked":""}>
      ${h(name)} · ${h(qty(quantity*cooking.portions/cooking.basePortions))} ${h(unit)}</label>`;
  }).join("");
}

function startCookingTimer() {
  const input=modal.querySelector('[name="cookingMinutes"]');
  if(!input.reportValidity()) return;
  if(cooking.timers.length>=12) {dialogError("Usuń minutnik, aby dodać kolejny.");return;}
  cooking.timers.push({id:crypto.randomUUID(),label:"Krok "+(cooking.step+1),
    end:Date.now()+input.valueAsNumber*60000,announced:false});
  renderCookingTimers();
}

function renderCookingTimers() {
  $("cooking-timers").innerHTML=cooking.timers.map(timer=>`<div class="list-row">
    <span>${h(timer.label)} · <strong data-timer="${timer.id}"></strong></span>
    ${action("Usuń","cooking-remove-timer",{id:timer.id})}</div>`).join("");
  updateCookingTimers();
}

function updateCookingTimers() {
  if(!cooking || !$("cooking-mode")) {stopCooking();return;}
  const finished=[];
  for(const timer of cooking.timers) {
    const left=remainingTimerSeconds(timer.end);
    const value=left?Math.floor(left/60)+":"+String(left%60).padStart(2,"0"):"Koniec";
    const node=modal.querySelector('[data-timer="'+timer.id+'"]');
    if(node && node.textContent!==value) node.textContent=value;
    if(!left && !timer.announced) {timer.announced=true;finished.push(timer.label);}
  }
  if(finished.length) $("cooking-alert").textContent="Minął czas · "+finished.join(", ");
}

async function toggleCookingWake() {
  const current=cooking;
  const button=modal.querySelector('[data-action="cooking-awake"]');
  try {
    if(current.wake && !current.wake.released) await current.wake.release();
    else {
      const wake=await navigator.wakeLock.request("screen");
      if(cooking!==current) {await wake.release();return;}
      current.wake=wake;
      wake.addEventListener("release",()=>{button.textContent="Nie wygaszaj ekranu";});
    }
    button.textContent=current.wake?.released===false?"Zezwól na wygaszanie":"Nie wygaszaj ekranu";
  } catch {
    if(cooking===current) dialogError("Przeglądarka nie może teraz utrzymać włączonego ekranu.");
  }
}


function openNotices(focusIndex) {
  const {notices}=context();
  const grouped=Object.entries(noticeKinds).map(([key,label])=>{
    const rows=notices.flatMap((item,index)=>{
      if(item.kind!==key) return [];
      const read=noticeStates[item.id]?.read;
      return [`<li class="list-row"><div><a href="#${h(item.route)}" data-action="close">${h(item.title)}</a>
        <small>${h(item.detail)}${read?" · Przeczytane":""}</small></div><div class="actions">
        ${read?"":action("Przeczytane","notice-read",{index})}${action("Odłóż na godzinę","notice-snooze",{index})}
        </div></li>`];
    });
    return rows.length?"<h3>"+h(label)+"</h3><ul class='list'>"+rows.join("")+"</ul>":"";
  }).join("");
  showDialog("Powiadomienia",grouped || "<p>Brak aktywnych powiadomień.</p>");
  modal.insertAdjacentHTML("beforeend",'<div class="dialog-actions">'+action("Ustawienia","notice-settings")+"</div>");
  if(focusIndex!=null) modal.querySelector('[data-action="notice-snooze"][data-index="'+focusIndex+'"]')?.focus();
}

async function saveOfflineShopping() {
  if(!navigator.serviceWorker) throw new Error("Ta przeglądarka nie obsługuje trybu offline.");
  const old=readOfflineShopping();
  if(old?.items.some(item=>item.bought!==item.original))
    throw new Error("Kopia zawiera odhaczenia. Najpierw zsynchronizuj je lub usuń kopię.");
  const week=settings.week;
  const [{owner},plan]=await Promise.all([request("/api/offline-owner"),readWeek(week)]);
  await navigator.serviceWorker.register("/sw.js");
  const registration=await navigator.serviceWorker.getRegistration();
  if(!registration?.active) {
    await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>
      setTimeout(()=>reject(new Error("Tryb offline nie jest jeszcze gotowy. Odśwież stronę i spróbuj ponownie.")),5000))]);
  }
  localStorage.setItem(OFFLINE_KEY,JSON.stringify({format:2,owner,week,revision:plan.revision,expires:Date.now()+86400000,
    items:plan.state.items.map(item=>({name:item.name,amount:item.amount,cycleStart:item.cycleStart || "",price:item.price ?? null,generated:Boolean(item.generated),
      original:Boolean(item.bought),bought:Boolean(item.bought)}))}));
  showDialog("Kopia listy offline",'<p>Kopia zostanie na tym urządzeniu przez 24 godziny.</p><p><a class="button" href="/offline.html">Otwórz listę offline</a></p>');
  keepDialog=true;
  return "Zapisano listę offline.";
}

async function syncOfflineShopping() {
  const snapshot=readOfflineShopping();
  if(!snapshot) return "Brak aktywnej kopii offline.";
  const [{owner},plan]=await Promise.all([request("/api/offline-owner"),readWeek(snapshot.week)]);
  if(owner!==snapshot.owner) throw new Error("Kopia należy do innego konta.");
  if(!snapshot.items.some(item=>item.bought!==item.original)) return "Brak zmian do synchronizacji.";
  const state=mergeOfflineShopping(plan,snapshot);
  if(!state) {
    keepDialog=true;
    const pending=snapshot.items.filter(item=>item.bought!==item.original);
    showDialog("Lista zmieniła się na serwerze","<p>Sprawdź odhaczenia z kopii i wprowadź je na aktualnej liście:</p><ul>"+
      pending.map(item=>"<li>"+h(item.name)+" · "+h(item.amount)+" · "+(item.bought?"Kupione":"Odznaczone")+"</li>").join("")+"</ul>");
    return "Kopia offline została zachowana.";
  }
  await saveWeek(snapshot.week,plan.revision,state);
  localStorage.removeItem(OFFLINE_KEY);
  return "Zsynchronizowano odhaczenia.";
}

if(navigator.serviceWorker) navigator.serviceWorker.register("/sw.js").catch(()=>{});


async function showRecipeVersions(id,before) {
  showDialog("Wersje przepisu","<p role='status'>Wczytuję wersje…</p>");
  const marker=modal.querySelector("[role=status]");
  const args={recipe_id:id};
  if(before) args.before_revision=Number(before);
  const result=await callPlanning("get_recipe_versions",args);
  if(!modal.open || !marker.isConnected) return;
  const rows=result.versions.map(({recipe,revision,archived_at})=>{
    const archived=new Date(archived_at.replace(" ","T")+"Z").toLocaleString("pl-PL");
    return `<details><summary>${h(recipe.name)} · ${h(archived)}</summary>
      <p>${h(recipe.servings+" porcji · "+recipe.minutes+" min")}</p>
      <ul>${recipe.ingredients.map(item=>"<li>"+h(item.name+" · "+qty(item.quantity)+" "+item.unit)+"</li>").join("")}</ul>
      <ol>${recipe.steps.map(step=>"<li>"+h(step)+"</li>").join("")}</ol>
      ${action("Przywróć tę wersję","recipe-restore",{id,version:revision,revision:result.revision})}
    </details>`;
  }).join("");
  showDialog("Wersje przepisu",(rows || "<p>Brak wcześniejszych wersji.</p>")+
    (result.next_before_revision?action("Starsze wersje","recipe-versions",{id,before:result.next_before_revision}):""));
}


function openGlobalSearch() {
  showDialog("Szukaj w planerze",
    '<label>Przepis, produkt, partia lub zakupy<input type="search" id="global-query" maxlength="80" autocomplete="off"></label>'+
    '<p id="global-count" role="status">Wpisz co najmniej 2 znaki.</p><div id="global-results"></div>');
  const field=$("global-query");
  field.addEventListener("input",()=>renderGlobalResults(field.value));
  field.focus();
}

function renderGlobalResults(value) {
  const node=$("global-results");
  const count=$("global-count");
  node.innerHTML="";
  const query=value.trim();
  if(query.length<2) {count.textContent="Wpisz co najmniej 2 znaki.";return;}
  const terms=searchTerms(query),data=registry.data;
  const recipeRows=(items,source)=>items.filter(recipe=>matchesRecipe(terms,recipe))
    .map(recipe=>action(recipe.name,"recipe",{id:recipe.id,source}));
  const products=new Map(data.products.map(item=>[item.id,item]));
  const results=[
    ["Przepisy",[...recipeRows(data.recipes,"custom"),...recipeRows(built,"built")]],
    ["Produkty",data.products.filter(item=>matchesSearch(terms,item.name,item.barcode,item.aliases.join(" ")))
      .map(item=>action(item.name,"edit",{collection:"products",id:item.id}))],
    ["Partie",data.stocks.flatMap(lot=>{
      const product=products.get(lot.productId);
      if(!product || !matchesSearch(terms,product.name,lot.label,locations[lot.location],product.barcode)) return [];
      return [action(product.name+" · "+locations[lot.location]+" · "+qty(lot.quantity)+" "+product.unit,"edit",{collection:"stocks",id:lot.id})];
    })],
    ["Zakupy od "+dayLabel(settings.week),active().state.items.flatMap((item,index)=>
      matchesSearch(terms,item.name,item.amount)?[action(item.name+(item.amount?" · "+item.amount:""),"shopping-item",{index})]:[])]
  ];
  const total=results.reduce((sum,[,items])=>sum+items.length,0);
  count.textContent=total?total+" pozycji"+(results.some(([,items])=>items.length>12)?" · zawęź wyszukiwanie, aby zobaczyć resztę":""):"Brak wyników.";
  node.innerHTML=results.filter(([,items])=>items.length).map(([title,items])=>
    "<h3>"+h(title)+"</h3><ul class='list'>"+items.slice(0,12).map(button=>"<li>"+button+"</li>").join("")+"</ul>").join("");
}


function updateReceiptBalance() {
  const node=$("receipt-balance");
  if(!node) return;
  const form=node.closest("form");
  const sum=receiptLineCents([...form.querySelectorAll('[name="receiptTotal"]')]
    .map(field=>({total:field.valueAsNumber || 0})));
  const total=form.elements.declaredTotal.valueAsNumber;
  const gap=Number.isFinite(total)?Math.round(total*100)-sum:0;
  node.textContent="Suma pozycji: "+pln(sum/100)+(gap?" · różnica względem paragonu: "+pln(gap/100):"");
}


function mealPrepMarkup(preview) {
  if (!preview) return "";
  const proposals=preview.proposals.map(({key,id,required,surplus,task},i)=>
    '<section class="card stacked"><label class="check"><input type="checkbox" data-prep-choice="'+i+'" value="'+h(key)+'">'+
    h((id?"Zaktualizuj · ":"Dodaj · ")+task.name)+'</label><p>'+
    h(task.prepOn+" → "+task.useOn+" · potrzebne "+required+" · nadwyżka "+surplus+" · "+task.minutes+" min")+
    '</p><p>'+h(task.instructions)+'</p><p>'+h(task.targets.map(target=>target.meal+" · "+target.portions+" porcji").join(", "))+'</p>'+
    select("Przechowywanie","prepLocation"+i,task.location,places)+'</section>').join("");
  const lists=[...preview.reusable.map(row=>"Do wykorzystania · "+row.name+" · "+row.status),
    ...preview.obsolete.map(row=>"Poza bieżącym planem · "+row.name+" · "+row.portions+" porcji"),
    ...preview.conflicts.map(row=>row.name+" · "+row.reason)];
  for (const change of preview.assignment_changes ?? [])
    lists.push("Zwolnienie przydziału · "+change.meal+" · "+change.portions+" porcji");
  for (const row of preview.batch_balance?.ingredients ?? [])
    lists.push(row.name+" · pełna partia "+row.full+" "+row.unit+" · dodatkowo "+row.additional+" "+row.unit);
  if (preview.proposals.length && preview.ingredients_to_check?.length)
    lists.push("Do sprawdzenia na liście zakupów: "+preview.ingredients_to_check.map(row=>row.name+" "+row.quantity+" "+row.unit).join(", "));
  const morning=(preview.morning ?? []).filter(row=>row.morning_conditional && row.planned_morning_minutes!=null)
    .map(row=>row.day+" · rano "+row.planned_morning_minutes+" min po przygotowaniu");
  return '<h3>Meal prep</h3>'+(morning.length?'<p>'+h(morning.join(" / "))+'</p>':"")+(lists.length?'<ul>'+lists.map(line=>'<li>'+h(line)+'</li>').join("")+'</ul>':"")+
    (proposals ? proposals + check("Potwierdzam dostępność składników i bezpieczne przechowywanie do podanej daty","confirmPrepStorage",false) :
      "<p>Brak nowych zadań do zapisu.</p>");
}

function planChangesMarkup(changes) {
  const {budget,shopping,reservations}=changes;
  const list=rows=>rows.length?"<ul>"+rows.map(row=>"<li>"+h(row)+"</li>").join("")+"</ul>":"<p>Bez zmian.</p>";
  const quantity=row=>qty(row.before)+" → "+qty(row.after)+" "+row.unit;
  const price=(cost,incomplete)=>incomplete?(cost==null?"brak ceny":pln(cost)+" i brakujące ceny"):pln(cost);
  return "<p>Szacowane zakupy · "+h(pln(budget.before)+" → "+pln(budget.after))+
    (budget.incomplete?" · część cen nieustalona":"")+"</p>"+
    "<details open><summary>Zmiany zakupów ("+shopping.length+")</summary>"+
    list(shopping.map(row=>dayLabel(row.cycle)+" · "+row.name+" · "+quantity(row)+" · "+
      price(row.before_cost,row.before_incomplete)+" → "+price(row.after_cost,row.after_incomplete)))+"</details>"+
    "<details><summary>Zmiany rezerwacji ("+reservations.length+")</summary>"+
    list(reservations.map(row=>dayLabel(row.date)+" · "+slots[row.slot]+" · "+row.name+(row.label?" · "+row.label:"")+" · "+quantity(row)))+"</details>";
}


async function openMonthCalendar(month) {
  showDialog("Widok miesiąca","<p id='month-loading' role='status'>Wczytuję jadłospis…</p>");
  const marker=$("month-loading");
  const report=await callPlanning("get_monthly_calendar",{month});
  if(!modal.open || !marker.isConnected) return;
  const [year,index]=month.split("-").map(Number);
  const shift=step=>new Date(Date.UTC(year,index-1+step,1)).toISOString().slice(0,7);
  const title=new Intl.DateTimeFormat("pl-PL",{month:"long",year:"numeric",timeZone:"UTC"})
    .format(new Date(month+"-01T12:00Z"));
  const navigation='<div class="toolbar">'+
    (shift(-1).startsWith("20")?action("Poprzedni miesiąc","month-view",{month:shift(-1)}):"")+
    (shift(1).startsWith("20")?action("Następny miesiąc","month-view",{month:shift(1)}):"")+"</div>";
  const weekdays=["Pon","Wt","Śr","Czw","Pt","Sob","Nd"].map(day=>"<span>"+day+"</span>").join("");
  const offset='<span aria-hidden="true"></span>'.repeat(report.days[0].day);
  const cells=report.days.map(row=>{
    const names=row.meals.map(meal=>slots[meal.slot]+" "+meal.name+(meal.skipped?" (pominięte)":"")+(meal.locked?" (zablokowane)":"")).join(", ");
    const label=row.date+(names?" · "+names:" · Brak posiłków");
    return `<button class="day" type="button" data-action="open-month-day" data-week="${h(row.week)}"
      data-day="${row.day}" aria-label="${h(label)}"${row.date===today?' aria-current="date"':""}>
      <b>${Number(row.date.slice(-2))}</b><small>${row.meals.length || "–"}</small></button>`;
  }).join("");
  showDialog(title,navigation+'<div class="month-calendar">'+weekdays+offset+cells+"</div>");
}


function installActionTooltips() {
  const bubble = document.createElement("span");
  bubble.className = "action-tooltip";
  bubble.setAttribute("aria-hidden", "true");
  let anchor;
  let hold;
  let held;
  let gesture;
  const control = event => event.target.closest("[data-tooltip]");

  function hide() {
    anchor = null;
    bubble.remove();
  }

  function show(button) {
    if (!button.isConnected || button.disabled) return;
    anchor = button;
    bubble.textContent = button.dataset.tooltip;
    (button.closest("dialog[open]") || document.body).append(bubble);
    const rect = button.getBoundingClientRect();
    const width = bubble.offsetWidth;
    const height = bubble.offsetHeight;
    bubble.style.left = Math.max(8, Math.min(rect.left + (rect.width - width) / 2, innerWidth - width - 8)) + "px";
    const top = rect.top >= height + 12 ? rect.top - height - 8 : rect.bottom + 8;
    bubble.style.top = Math.max(8, Math.min(top, innerHeight - height - 8)) + "px";
  }

  function cancelHold() {
    clearTimeout(hold);
    gesture = null;
  }

  document.addEventListener("pointerover", event => {
    const button = control(event);
    if (event.pointerType === "mouse" && button && !button.contains(event.relatedTarget)) show(button);
  });
  document.addEventListener("pointerout", event => {
    if (event.pointerType === "mouse" && anchor && !anchor.contains(event.relatedTarget)) hide();
  });
  document.addEventListener("focusin", event => {
    const button = control(event);
    if (button?.matches(":focus-visible")) show(button);
  });
  document.addEventListener("focusout", event => { if (control(event) === anchor) hide(); });
  document.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse") return;
    held = null;
    hide();
    const button = control(event);
    if (!button || button.disabled) return;
    gesture = {x:event.clientX, y:event.clientY};
    hold = setTimeout(() => {
      held = button;
      show(button);
    }, 500);
  });
  document.addEventListener("pointermove", event => {
    if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 10) cancelHold();
  });
  document.addEventListener("pointerup", cancelHold);
  document.addEventListener("pointercancel", cancelHold);
  document.addEventListener("contextmenu", event => {
    if (gesture && control(event)) event.preventDefault();
  });
  document.addEventListener("click", event => {
    if (held && control(event) === held && event.detail > 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      held = null;
      return;
    }
    hide();
  }, true);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && bubble.isConnected) {
      hide();
      event.preventDefault();
    }
  });
  window.addEventListener("scroll", hide, {capture:true, passive:true});
  window.addEventListener("resize", hide);
}

const tasteLabels={repeat:"Chcę powtórzyć",too_much_work:"Za dużo pracy",exclude:"Nie proponuj ponownie"};

async function encodeRecipePhoto(file) {
  if (file.size>25*1024*1024) throw new Error("Wybierz zdjęcie do 25 MB.");
  const url=URL.createObjectURL(file);
  const img=new Image();
  try {
    img.src=url;
    try { await img.decode(); } catch { throw new Error("Nie udało się odczytać zdjęcia. Spróbuj pliku JPEG lub PNG."); }
    const canvas=document.createElement("canvas");
    for (const limit of [600,480,360,240]) {
      const scale=Math.min(1,limit/Math.max(img.naturalWidth,img.naturalHeight));
      canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
      canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
      canvas.getContext("2d").drawImage(img,0,0,canvas.width,canvas.height);
      const photo=canvas.toDataURL("image/webp",0.76);
      if (photo.startsWith("data:image/webp;") && photo.length<=60000) return photo;
    }
    throw new Error("Nie udało się przygotować zdjęcia. Użyj mniejszego pliku w aktualnej przeglądarce.");
  } finally { URL.revokeObjectURL(url); }
}

function showStockSuggestions() {
  const options=cookFromStock(registry.data,built,today,context().analysis.reservations);
  showDialog("Co ugotuję z tego, co mam?",options.map(({label,pick})=>{
    if (!pick) return "<section class='card stacked'><h3>"+h(label)+"</h3><p>Brak dopasowania w zapisanych zapasach.</p></section>";
    const {recipe,source,missing}=pick;
    const time=recipe.activeMinutes==null ? recipe.minutes+" min łącznie" : recipe.activeMinutes+" min aktywnie";
    return "<section class='card stacked'><h3>"+h(label+" · "+recipe.name)+"</h3><p>"+h(time)+"</p>"+
      "<p>"+h(missing.length ? "Brakuje: "+missing.map(item=>item.name+" "+qty(item.quantity)+" "+item.unit).join(", ") : "Składniki pokrywają niezarezerwowane zapasy.")+"</p>"+
      action("Zaplanuj","plan-stock-recipe",{id:recipe.id,source})+"</section>";
  }).join(""));
}

function openQuickPlan(data) {
  const suggested=Boolean(data.id);
  const tomorrow=isoAdd(today,1);
  const leftovers=registry.data.prep.filter(task=>availableLeftover(task,today) || availableLeftover(task,tomorrow));
  const options=[["","Posiłek poza domem"],["move","Przenieś posiłek na następny dzień"],...leftovers.map(task=>[task.id,task.name+" · "+dayLabel(task.useOn)+" · "+prepPortionBalance(task).free+" wolnych porcji"])];
  form(suggested?"Zaplanuj danie":"Zmieniły się plany","quick-plan",
    select("Dzień","date",suggested?today:tomorrow,[[today,"Dzisiaj"],[tomorrow,"Jutro"]],true) +
    select("Posiłek","slot",built.find(recipe=>data.source==="built" && recipe.id===data.id)?.slot ?? 2,slots.map((label,index)=>[index,label]),true) +
    (suggested?"":select("Zmiana","leftover","",options)+
      "<p class='muted'>Gotowe porcje pojawiają się po podaniu terminu w Meal prep.</p>"),
    {data:{id:data.id || "",source:data.source || "",revision:registry.revision},submit:"Przelicz plan"});
}

async function showTomorrowWorkflow() {
  const tomorrow=isoAdd(today,1);
  const day=(new Date(tomorrow+"T12:00Z").getUTCDay()+6)%7;
  const snapshot=await readWeek(isoAdd(tomorrow,-day));
  const evening=[], morning=[], later=[];
  let minutes=0, unknown=0;
  for (const [slot,entry] of Object.entries(snapshot.state.days[day] ?? {})) {
    if (entry.skipped) continue;
    const timing=mealMorningTime(entry,built.find(row=>row.id===entry.recipe),registry.data,tomorrow,slot,today,snapshot.state.days[day]);
    const task=timing.evening_instructions;
    const time=timing.effective_morning_minutes;
    if (task) evening.push(entry.name+" · "+task);
    const line=slots[slot]+" · "+entry.name+(time==null?" · czas nieustalony":" · "+time+" min");
    if (Number(slot)<2) {
      morning.push(line);
      if (time==null) unknown++;
      else minutes+=time;
    } else later.push(line);
  }
  for (const task of registry.data.prep.filter(row=>row.prepOn===today && row.useOn===tomorrow && row.status==="planned")) {
    evening.push(task.name+" · "+task.minutes+" min"+(task.notes ? " · "+task.notes : ""));
  }
  const section=(title,rows)=>"<section class='card stacked'><h3>"+h(title)+"</h3>"+
    (rows.length?"<ol>"+rows.map(row=>"<li>"+h(row)+"</li>").join("")+"</ol>":"<p>Brak zaplanowanych czynności.</p>")+"</section>";
  const limit=registry.data.profile.morningMinutes;
  showDialog("Plan gotowania · "+dayLabel(tomorrow),section("Dziś wieczorem",evening)+
    section("Jutro rano · "+minutes+" / "+limit+" min"+(unknown?" · brak części czasów":""),morning)+
    (minutes>limit?"<p role='alert'>Poranne czynności przekraczają limit.</p>":"")+section("Później",later));
}

function cookingTip(recipe,step) {
  if (recipe.stepTips?.[step]) return recipe.stepTips[step];
  const instruction=recipe.steps[step];
  if (/^Chlebki twarogowo-owsiane bez mąki$/i.test(recipe.name) && step===2)
    return "Jeśli brzegi są zarumienione, sprawdź też środek. Surowe, lepkie ciasto na patyczku oznacza, że chlebki potrzebują jeszcze chwili.";
  if (/cukini/i.test(instruction) && /smaż|patelni/i.test(instruction))
    return "Osusz cukinię przed smażeniem i nie przepełniaj patelni. Dzięki temu plasterki się zrumienią.";
  if (/odsącz/i.test(instruction)) return "Wstrząśnij sitkiem i daj składnikom chwilę na odcieknięcie przed dodaniem do reszty.";
  return "";
}
