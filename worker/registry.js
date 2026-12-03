const string = (maxLength, minLength = 0) => ({ type: "string", minLength, maxLength });
const number = (minimum, maximum) => ({ type: "number", minimum, maximum });
const integer = (minimum, maximum) => ({ type: "integer", minimum, maximum });
const choice = values => ({ type: "string", enum: values });
const bool = { type: "boolean" };
const optional = value => ({ anyOf: [value, { type: "null" }] });
const array = (items, maxItems, minItems = 0) => ({ type: "array", items, maxItems, minItems });
const dateValue = { type: "string", pattern: "^20[0-9]{2}-[0-9]{2}-[0-9]{2}$", format: "date" };
const idValue = { type: "string", pattern: "^[a-zA-Z0-9_-]{1,70}$" };
const measure = number(0.001, 10000000);
const moneyValue = number(0, 100000);
const unitValue = choice(unitNames);
const ingredientShape = schema({ name: string(80, 1), quantity: measure, unit: unitValue });
const nutritionShape = schema({
  kcal: number(0, 10000), protein: number(0, 500), fat: number(0, 500),
  carbs: number(0, 1000), fiber: number(0, 300)
});
const receiptLineShape = schema({
  name: string(80, 1), productId: optional(idValue), unit: unitValue, quantity: measure,
  packages: optional(integer(1, 10000)), total: moneyValue,
  purchase:purchaseShape, receiptName:string(80,1), pieceCount:optional(integer(1,10000))
}, ["name", "unit", "quantity", "total"]);

const menuWeightsShape=schema(Object.fromEntries(Object.keys(defaultMenuWeights).map(key=>[key,integer(0,100)])),["cost","time","stock"]);

const prepDependenciesShape = array(schema({recipeId:idValue,portions:integer(1,20)}),10);
const prepTargetsShape = array(schema({meal:string(12,12),recipeId:idValue,snapshot:string(20000,1),portions:integer(1,150)},["meal","recipeId","portions"]),35);
const prepSettlementShape=schema({key:idValue,date:dateValue,
  lots:array(schema({id:idValue,quantity:measure}),500)});
const formSchemas = {
  products: schema({
    name: string(80, 1), nutrition:optional(nutritionShape), barcode:optional(string(14,8)), aliases: array(string(80, 1), 12), unit: unitValue,
    kind: choice(["fresh", "durable"]), packageVariants:array(schema({size:measure,price:optional(moneyValue)}),12), packSize: optional(measure), packPrice: optional(moneyValue),
    min: optional(number(0, 10000000)), max: optional(measure), addedAlcohol: bool
  }, ["name", "unit", "kind"]),
  stocks: schema({
    productId: idValue, location: choice(Object.keys(locations)), quantity: measure,
    availableOn: dateValue, openedOn: optional(dateValue), expiresOn: optional(dateValue),
    afterOpeningUntil: optional(dateValue), planningUntil:optional(dateValue), label: string(120)
  }, ["productId", "location", "quantity", "availableOn"]),
  recipes: schema({
    name: string(100, 1), servings: integer(1, 100), minutes: integer(0, 1000),
    portable: bool, addedAlcohol: bool, allergens: string(220),
    ingredients: array(ingredientShape, 20, 1), steps: array(string(600, 1), 20, 1),
    photo: optional({type:"string",maxLength:60000,pattern:"^data:image/webp;base64,UklGR[A-Za-z0-9+/]+={0,2}$"}),
    activeMinutes: optional(integer(0,1000)), morningMinutes: optional(integer(0,1000)),
    eveningInstructions: optional(string(600,1)), prepDependencies:optional(prepDependenciesShape), stepTips: optional(array(string(300),20)),
    nutrition: optional(nutritionShape), rating: optional(integer(1, 5)), notes: string(800)
  }, ["name", "servings", "minutes", "portable", "addedAlcohol", "ingredients", "steps"]),
  prep: schema({
    name: string(100, 1), prepOn: dateValue, useOn: dateValue, deadline: optional(dateValue),
    portions: integer(1, 150), minutes: integer(0, 1000), location: choice(Object.keys(locations)),
    recipeId: optional(idValue), plannedMeal:string(12,12), origin:choice(["manual","generated"]),
    generationKey:string(180,1), targets:prepTargetsShape, batchSnapshot:string(20000,1), stockSettlement:prepSettlementShape, consumedPortions:integer(0,150),
    batchIngredients:array(schema({name:string(80,1),unit:unitValue,full:number(0,10000000),
      covered:number(0,10000000),additional:number(0,10000000)}),20), instructions:string(12000,1),
    activeMinutes:optional(integer(0,1000)), status: choice(["planned", "ready", "used"]), notes: string(600)
  }, ["name", "prepOn", "useOn", "portions", "minutes", "location", "status"]),
  receipts: schema({
    date: dateValue, shop: string(100, 1), number: string(80), settled:bool, declaredTotal:optional(moneyValue), alreadyCounted: bool,
    lines: array(receiptLineShape, 80, 1)
  }, ["date", "shop", "alreadyCounted", "lines"]),
  logs: schema({
    date: dateValue, weight: optional(number(1, 700)), activity: string(100),
    minutes: optional(integer(1, 1440)), steps: optional(integer(0, 200000)), notes: string(300)
  }, ["date"]),
  profile: schema({
    menuWeights:optional(menuWeightsShape),
    recipePreferences: array(schema({key:string(100,1), value:choice(["repeat","too_much_work","exclude"])}),100),
    noticeMuted:array(choice(Object.keys(noticeKinds)),Object.keys(noticeKinds).length),
    dashboardLayout:array(schema({key:choice(Object.keys(dashboardWidgets)),visible:bool}),Object.keys(dashboardWidgets).length),
    name: string(70), mealsPerDay: integer(1, 5), weeklyBudget: moneyValue,
    cycleDays: integer(2, 3), listLeadDays: integer(1, 2), freshDays: integer(1, 3),
    morningMinutes: integer(1, 180), portableWeekdays: bool
  }, Object.keys(profileDefaults).filter(key=>key!=="id"))
};

const labels = {
  products: "produkty oraz opakowania i MIN/MAX",
  stocks: "partie zapasów i terminy w lodówce, spiżarni i zamrażarce",
  recipes: "własne przepisy, gramatury i oceny",
  prep: "plan przygotowania, porcje i status meal prep",
  receipts: "paragony, ceny oraz historię wydatków",
  logs: "prywatny dziennik masy i aktywności, wyłącznie na wyraźne polecenie użytkownika",
  profile: "profil i reguły planowania. Profil ma stały identyfikator profile"
};

const validationScopeShape = schema({
  mode:choice(["draft","partial","complete","prep_only"]),start:dateValue,end:dateValue,slot:integer(0,4)
},[]);

const registerTools = [
  {
    name: "get_registry", title: "Odczytaj rejestr NutriChef",
    description: "Odczytuje " + Object.values(labels).join("; ") + ". Użyj revision przy zapisie. Własne przepisy są w recipes, wbudowane w list_recipes.",
    inputSchema: schema({ collection: choice(collectionNames), id: idValue, limit: integer(1, 100), offset: integer(0, 100000) }, ["collection"]),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "write_registry", title: "Zapisz rekord NutriChef",
    description: "Tworzy, edytuje lub usuwa jeden rekord kolekcji. Odczytaj aktualną revision przez get_registry. Upsert przesyła pełny rekord; bez id tworzy nowy. Do usunięcia podaj operation=delete i id. Zapisuj dane masy lub aktywności wyłącznie na wyraźną prośbę użytkownika.",
    inputSchema: schema({
      collection: choice(collectionNames), expected_revision: revisionField,
      operation: choice(["upsert", "delete"]), id: idValue, allow_duplicate:bool,
      record: { type: "object", anyOf: Object.values(formSchemas) }
    }, ["collection", "expected_revision", "operation"]),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  },
  {
    name: "get_overview", title: "Przelicz bilans tygodnia",
    description: "Zwraca jadłospis, analizę reguł, cykle zakupów, koszty, wykorzystanie partii FEFO i stany MIN/MAX. Opcjonalne view ogranicza rozmiar odpowiedzi. Historię cen odczytaj przez view=prices. Rejestr aktywności pozostaje w get_registry.",
    inputSchema: schema({ week: weekField, validation_scope:validationScopeShape, view: choice(["dashboard", "shopping", "inventory", "budget", "prices"]) }, []),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "consume_stock", title: "Rozchoduj zapasy według FEFO",
    description: "Zmniejsza ilość w najwcześniej kończących się dostępnych partiach produktu. Pomija partie po terminie i nie wykonuje częściowego rozchodu. Podaj revision z get_registry.",
    inputSchema: schema({ product_id: idValue, quantity: measure, expected_revision: revisionField, date: dateValue }, ["product_id", "quantity", "expected_revision"]),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  },
  {
    name: "schedule_recipe", title: "Zaplanuj własny przepis",
    description: "Zapisuje porcje własnego przepisu w kalendarzu wraz z gramaturami. Odczytaj revision przez get_week, a ID przepisu przez get_registry. Posiłek obejmuje podaną liczbę porcji.",
    inputSchema: schema({
      week: weekField, expected_revision: revisionField, date: dateValue,
      meal: choice(meals), recipe_id: idValue, servings: integer(1, 20)
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  }
];

function validateShape(value, shape, path) {
  function ensure(condition) {
    check(condition, "Nieprawidłowe pole: " + path + ".");
  }
  if (shape.anyOf) {
    ensure(shape.anyOf.some(option => {
      try { validateShape(value, option, path); return true; } catch (error) {
        if (error instanceof RequestError) return false;
        throw error;
      }
    }));
    return;
  }
  if (shape.enum) ensure(shape.enum.includes(value));
  switch (shape.type) {
    case "null": ensure(value === null); break;
    case "object":
      ensure(record(value));
      for (const key of shape.required || []) ensure(Object.hasOwn(value, key));
      for (const [key, val] of Object.entries(value)) {
        const rule = Object.hasOwn(shape.properties || {}, key) && shape.properties[key];
        ensure(rule);
        validateShape(val, rule, path + "." + key);
      }
      break;
    case "array":
      ensure(Array.isArray(value) && value.length >= (shape.minItems ?? 0) && value.length <= (shape.maxItems ?? Infinity));
      value.forEach((row, i) => validateShape(row, shape.items, path + "[" + i + "]"));
      break;
    case "string":
      ensure(typeof value === "string" && value.trim().length >= (shape.minLength || 0) &&
        value.length <= (shape.maxLength ?? Infinity));
      if (shape.pattern) ensure(new RegExp(shape.pattern).test(value));
      if (shape.format === "date") utcDay(value);
      break;
    case "integer":
    case "number":
      ensure(typeof value === "number" && Number.isFinite(value) &&
        value >= (shape.minimum ?? -Infinity) && value <= (shape.maximum ?? Infinity) &&
        (shape.exclusiveMinimum === undefined || value > shape.exclusiveMinimum));
      if (shape.type === "integer") ensure(Number.isSafeInteger(value));
      break;
    case "boolean": ensure(typeof value === "boolean"); break;
  }
}

function blankRegistry() {
  return { products: [], stocks: [], recipes: [], prep: [], receipts: [], logs: [], profile: { ...profileDefaults } };
}

async function readRegistry(db, user) {
  const row = await db.prepare("SELECT revision, state FROM nutrichef_registry WHERE user_id = ?").bind(user).first();
  return row ? { revision: row.revision, data: { ...blankRegistry(), ...JSON.parse(row.state) } }
    : { revision: 0, data: blankRegistry() };
}

function requireRevision(value, expected) {
  check(Number.isSafeInteger(expected) && expected >= 0, "Podaj bieżącą rewizję danych.");
  if (value.revision !== expected) throw new RequestError("Zapis zmienił się od odczytu. Odśwież i ponów zmianę.", 409);
}

async function writeRegistry(db, user, snapshot, guards=[]) {
  const { revision, data } = snapshot;
  const old = await readRegistry(db,user);
  requireRevision(old,revision);
  await commitChanges(db,user,"","Zmiana rejestru",null,{old,data},null,guards);
  return { revision: revision + 1, data };
}

function productFor(data, id) {
  const product = data.products.find(item => item.id === id);
  check(product, "Wybierz istniejący produkt.");
  return product;
}


function cleanRegistryRecord(data, collection, input, id) {
  validateShape(input, formSchemas[collection], "record");
  const value = { ...input, id };
  if (collection === "profile" && value.menuWeights) {
    check(Object.values(value.menuWeights).some(weight=>weight>0),"Ustaw przynajmniej jedną wagę powyżej zera.");
  }
  if (collection === "profile" && value.dashboardLayout) {
    check(new Set(value.dashboardLayout.map(item=>item.key)).size===value.dashboardLayout.length,
      "Sekcja pulpitu może wystąpić tylko raz.");
  }
  if (collection === "products") {
    value.name = value.name.trim();
    value.aliases = (value.aliases || []).map(alias => alias.trim());
    value.addedAlcohol ??= false;
    check(value.min == null || value.max == null || value.min <= value.max, "MIN musi być mniejsze lub równe MAX.");
    check(value.packPrice == null || value.packSize != null, "Cena opakowania wymaga jego gramatury lub ilości.");
    const keys = [value.name, ...value.aliases].map(nameKey);
    check(!data.products.some(item => item.id !== id && item.unit === value.unit &&
      [item.name, ...item.aliases].some(alias => keys.includes(nameKey(alias)))), "Nazwa lub alias są już zajęte w tej jednostce.");
    const old = data.products.find(item => item.id === id);
    if(old?.nutrition && !Object.hasOwn(input,"nutrition")) {
      check(old.unit===value.unit,"Przy zmianie jednostki podaj nowe wartości odżywcze lub usuń poprzednie.");
      value.nutrition=old.nutrition;
    }
    if(old?.barcode && !Object.hasOwn(input,"barcode")) value.barcode=old.barcode;
    if(old?.packageVariants && !Object.hasOwn(input,"packageVariants")) value.packageVariants=old.packageVariants;
    if(value.barcode!=null) {
      const code=normalizeBarcode(value.barcode);
      check(code,"Nieprawidłowy kod EAN/GTIN.");
      check(!data.products.some(item=>item.id!==id && normalizeBarcode(item.barcode)===code),"Kod jest już przypisany do innego produktu.");
      value.barcode=value.barcode.trim();
    }

    if (old && old.unit !== value.unit) check(!data.stocks.some(lot => lot.productId === id) &&
      !data.receipts.some(receipt => receipt.lines.some(line => line.productId === id)), "Jednostka jest używana przez zapasy lub paragony.");
  }
  if (collection === "stocks") {
    const previous=data.stocks.find(lot=>lot.id===id);
    if(previous?.planningUntil && !Object.hasOwn(input,"planningUntil")) value.planningUntil=previous.planningUntil;
    productFor(data, value.productId);
    check(!value.openedOn || value.openedOn >= value.availableOn, "Otwarcie nie może poprzedzać przyjęcia partii.");
    check(!value.afterOpeningUntil || (value.openedOn && value.afterOpeningUntil >= value.openedOn),
      "Termin po otwarciu wymaga daty otwarcia i nie może jej poprzedzać.");
  }
  if (collection === "recipes") {
    const old = data.recipes.find(recipe=>recipe.id===id);
    for (const field of ["photo","activeMinutes","morningMinutes","eveningInstructions","stepTips","prepDependencies"]) {
      if (old && Object.hasOwn(old,field) && !Object.hasOwn(input,field)) value[field]=old[field];
    }
    if (value.photo) {
      let bytes="";
      try { bytes=atob(value.photo.split(",")[1]); } catch { /* Invalid Base64 is rejected below. */ }
      check(bytes.startsWith("RIFF") && bytes.slice(8,12)==="WEBP","Nieprawidłowe zdjęcie WebP.");
    }
    check(value.activeMinutes == null || value.activeMinutes <= value.minutes,"Czas aktywny przekracza czas całkowity.");
    check(value.morningMinutes == null || (value.eveningInstructions && value.morningMinutes <= value.minutes),
      "Krótszy etap poranny wymaga instrukcji przygotowania wieczorem.");
    check(!value.stepTips || value.stepTips.length<=value.steps.length,"Dopasuj wskazówki do kroków przepisu.");
    if (value.prepDependencies) {
      check(new Set(value.prepDependencies.map(row=>row.recipeId)).size===value.prepDependencies.length &&
        value.prepDependencies.every(row=>row.recipeId!==id),
        "Wybierz odrębne, istniejące receptury półproduktów.");
    }
    check(!value.addedAlcohol && value.ingredients.every(ingredient => ingredientAllowed(data, ingredient)), "Przepis zawiera produkt z dodanym alkoholem.");
  }
  if (collection === "prep") {
    const old=data.prep.find(task=>task.id===id);
    if (old?.origin==="generated") {
      for (const field of ["origin","generationKey","targets","instructions","activeMinutes","consumedPortions","batchIngredients","batchSnapshot"]) {
        if (!Object.hasOwn(value,field)) value[field]=old[field];
      }
    }
    if (value.targets) {
      check(new Set(value.targets.map(row=>row.meal)).size===value.targets.length &&
        value.targets.every(row=>new RegExp("^"+value.useOn+"-[0-4]$").test(row.meal)) &&
        value.targets.reduce((sum,row)=>sum+row.portions,0)+(value.consumedPortions ?? 0)<=value.portions,
        "Sprawdź przydział porcji i datę wykorzystania.");
    }
    if (!value.plannedMeal && old?.plannedMeal && old.useOn===value.useOn && old.name===value.name) value.plannedMeal=old.plannedMeal;
    if (value.plannedMeal) check(new RegExp("^"+value.useOn+"-[0-4]$").test(value.plannedMeal),"Nieprawidłowe powiązanie z posiłkiem.");
    check(value.useOn >= value.prepOn && (!value.deadline || value.deadline >= value.prepOn),
      "Sprawdź kolejność dat przygotowania, wykorzystania i terminu.");
    check(!value.recipeId || recipesById.has(value.recipeId) || data.recipes.some(recipe => recipe.id === value.recipeId), "Przepis nie istnieje.");
  }
  if (collection === "receipts") {
    check(value.declaredTotal==null || cents(value.declaredTotal)===receiptLineCents(value.lines),"Suma pozycji różni się od kwoty na paragonie. Sprawdź rabaty i ceny.");
    for (const line of value.lines) {
      check(line.pieceCount==null || line.unit==="g","Liczbę sztuk można podać dla pozycji kupowanej na wagę.");
      if (line.productId) check(productFor(data, line.productId).unit === line.unit, "Jednostka na paragonie różni się od jednostki katalogowej.");
      if (line.purchase) {
        const normalized=normalizePurchase(line.purchase);
        check(normalized?.baseUnit===line.unit && normalized.baseQuantity===line.quantity,
          "Przelicznik pozycji paragonu nie odpowiada zapisanej ilości.");
        check(line.purchase.unit!=="opk." || line.purchase.quantity===line.packages,
          "Liczba opakowań na paragonie nie odpowiada przelicznikowi.");
      }
    }
  }
  if (collection === "logs") {
    check(value.weight != null || value.minutes != null || value.steps != null || value.activity?.trim(), "Wpisz masę, kroki lub aktywność.");
  }
  return value;
}

function validatePrepDependencies(recipes) {
  const byId=new Map(recipes.map(row=>[row.id,row]));
  const visiting=new Set(), visited=new Set();
  function visit(recipe) {
    check(!visiting.has(recipe.id),"Zależności półproduktów tworzą cykl.");
    if (visited.has(recipe.id)) return;
    visiting.add(recipe.id);
    for (const dependency of recipe.prepDependencies ?? []) {
      const next=byId.get(dependency.recipeId);
      check(next,"Receptura półproduktu nie istnieje.");
      visit(next);
    }
    visiting.delete(recipe.id);
    visited.add(recipe.id);
  }
  for (const recipe of recipes) visit(recipe);
}

function editRegistry(data, collection, operation, id, input, allowDuplicate=false) {
  check(collectionNames.includes(collection), "Nieznany rejestr.");
  check(["upsert", "delete"].includes(operation), "Nieznana operacja.");
  if (id !== undefined) validateShape(id, idValue, "id");
  if (collection === "profile") {
    check(operation === "upsert" && (!id || id === "profile"), "Profil ma stały identyfikator.");
    const preferences=data.profile.recipePreferences;
    const layout=data.profile.dashboardLayout;
    const noticeMuted=data.profile.noticeMuted;
    const menuWeights=data.profile.menuWeights;
    data.profile = cleanRegistryRecord(data, collection, input, "profile");
    if(preferences && !Object.hasOwn(input,"recipePreferences")) data.profile.recipePreferences=preferences;
    if(layout && !Object.hasOwn(input,"dashboardLayout")) data.profile.dashboardLayout=layout;
    if(menuWeights && !Object.hasOwn(input,"menuWeights")) data.profile.menuWeights=menuWeights;
    if(noticeMuted && !Object.hasOwn(input,"noticeMuted")) data.profile.noticeMuted=noticeMuted;
    return data.profile;
  }
  if (collection === "receipts" && id) check(!data.receipts.some(row=>row.id===id && row.settled) && !data.intakes?.some(i => i.receiptId === id), "Aby zmienić przyjęty paragon, najpierw cofnij przyjęcie w historii.");
  const entries = data[collection];
  const index = entries.findIndex(item => item.id === id);
  if (operation === "delete") {
    check(index >= 0, "Rekord nie istnieje.");
    if (collection==="prep") check(!entries[index].stockSettlement,"Cofnij rozchód partii w historii przed usunięciem.");
    if (collection === "products") check(!data.stocks.some(lot => lot.productId === id) && !data.receipts.some(receipt => receipt.lines.some(line => line.productId === id)),
      "Produkt jest powiązany z zapasem lub paragonem.");
    if (collection === "recipes") check(!data.recipes.some(row=>row.prepDependencies?.some(dep=>dep.recipeId===id)) && !data.prep.some(task => task.recipeId === id), "Przepis jest powiązany z meal prep.");
    return entries.splice(index, 1)[0];
  }
  if (id) check(index >= 0, "Edytowany rekord nie istnieje.");
  check(index >= 0 || entries.length < 5000, "Osiągnięto limit rejestru.");
  const value = cleanRegistryRecord(data, collection, input, id || crypto.randomUUID());
  if (collection==="prep") {
    const old=entries[index];
    check(!Object.hasOwn(input,"stockSettlement") || (old?.stockSettlement && same(input.stockSettlement,old.stockSettlement)),
      "Rozchód partii można zapisać tylko podczas przygotowania.");
    if (old?.stockSettlement) {
      check(value.status!=="planned" && value.recipeId===old.recipeId && value.portions===old.portions &&
        same(value.batchIngredients,old.batchIngredients),"Cofnij rozchód w historii przed zmianą partii.");
      value.stockSettlement=old.stockSettlement;
    }
    check(!(value.batchIngredients?.length || old?.batchIngredients?.length) || value.status==="planned" || old?.status==="ready" || old?.status==="used",
      "Potwierdź przygotowanie przez rozchód surowców.");
  }
  if (collection==="recipes") validatePrepDependencies([...entries.filter(row=>row.id!==value.id),value]);
  if (collection === "receipts") {
    const shop = nameKey(value.shop);
    const number = nameKey(value.number || "");
    if (number && entries.some(other => other.id !== value.id && other.date === value.date &&
        nameKey(other.shop) === shop && nameKey(other.number || "") === number)) {
      throw new RequestError("Paragon z tym samym numerem, datą i sklepem jest już zapisany.",409);
    }
  }
  if(collection==="receipts" && !allowDuplicate && similarReceipt(entries,value))
    throw new RequestError("Możliwy duplikat paragonu. Potwierdź, jeśli to osobny zakup.",409);
  if (index >= 0) entries[index] = value;
  else entries.push(value);
  return value;
}

function consumeRegistry(data, input, freeStock) {
  validateShape(input.product_id, idValue, "product_id");
  validateShape(input.quantity, measure, "quantity");
  const product = productFor(data, input.product_id);
  check(!product.addedAlcohol, "Produkt z dodanym alkoholem jest wykluczony z planowania.");
  const today = todayInPoland().toISOString().slice(0, 10);
  const day = input.date ?? today;
  utcDay(day);
  check(day <= today, "Nie można rozchodować zapasu z przyszłą datą.");
  const lots = data.stocks.filter(lot => lot.productId === product.id && lot.availableOn <= day)
    .map(lot => ({ lot, free:freeStock.get(lot.id) || 0, deadline: stockDeadline(lot, product, data.profile) }))
    .filter(({ deadline }) => !deadline || deadline >= day)
    .sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999") || a.lot.availableOn.localeCompare(b.lot.availableOn));
  const quantity = amount(input.quantity);
  check(amount(lots.reduce((sum, entry) => sum + entry.free, 0)) >= quantity, "Brak wystarczającego wolnego zapasu w terminie.");
  let left = quantity;
  const used = [];
  for (const { lot,free } of lots) {
    if (!left) break;
    const take = amount(Math.min(free, left));
    if (!take) continue;
    lot.quantity = amount(lot.quantity - take);
    left = amount(left - take);
    used.push({ lotId: lot.id, quantity: take, remaining: lot.quantity });
  }
  data.stocks = data.stocks.filter(lot => lot.quantity > 0);
  return used;
}

async function registryAction(db, user, operation, input) {
  const snapshot = await readRegistry(db, user);
  requireRevision(snapshot, input.expected_revision);
  let changed;
  const guards=[];
  if(operation==="consume_stock") {
    const today=todayInPoland().toISOString().slice(0,10);
    const calendar=await readReservationCalendar(db,user,today);
    const week=reservationStart(today);
    const current=calendar.find(row=>row.week===week)?.state || emptyWeek();
    const {reservations}=analyzeAcrossWeeks(week,current,snapshot.data,recipes,today,calendar);
    guards.push(guardReservationCalendar(db,user,today,calendar));
    changed=consumeRegistry(snapshot.data,input,new Map(reservations.map(row=>[row.id,row.free])));
  } else {
    if (input.collection==="prep" && input.operation==="upsert" && input.id) {
      const current=snapshot.data.prep.find(task=>task.id===input.id);
      if (current?.batchIngredients?.length && Object.hasOwn(input.record ?? {},"batchIngredients"))
        check(same(current.batchIngredients,input.record.batchIngredients),
          "Gramatury planowanej partii zmieniaj przez podgląd jadłospisu.");
    }
    changed=editRegistry(snapshot.data,input.collection,input.operation,input.id,input.record,input.allow_duplicate===true);
  }
  const saved = await writeRegistry(db,user,snapshot,guards);
  return { ...saved, changed };
}

async function callRegistryTool(db, user, name, args) {
  if (name === "write_registry" || name === "consume_stock") {
    const saved = await registryAction(db, user, name, args);
    return { revision: saved.revision, record: saved.changed };
  }
  if (name === "get_registry") {
    check(collectionNames.includes(args.collection), "Nieznany rejestr.");
    const { revision, data } = await readRegistry(db, user);
    const all = args.collection === "profile" ? [data.profile] : data[args.collection];
    if (args.id !== undefined) validateShape(args.id, idValue, "id");
    const result = args.id ? all.filter(item => item.id === args.id) : all;
    const offset = args.offset ?? 0;
    const limit = args.limit ?? 50;
    validateShape(offset, integer(0, 100000), "offset");
    validateShape(limit, integer(1, 100), "limit");
    return { revision, collection: args.collection, total: result.length, records: result.slice(offset, offset + limit) };
  }
  if (name === "get_overview") {
    const week = args.week ?? activeWeek();
    weekDate(week);
    const [plan, registry] = await Promise.all([readWeek(db, user, week), readRegistry(db, user)]);
    const today=todayInPoland().toISOString().slice(0,10);
    const result = analyzeAcrossWeeks(week,plan.state,registry.data,recipes,today,await readReservationCalendar(db,user,today));
    const views = {
      dashboard: ["daily", "warnings", "budget"], shopping: ["shopping", "ingredientBalance", "warnings", "budget"],
      inventory: ["inventory", "deadlines", "reservations"], budget: ["budget", "shopping"], prices: ["priceHistory"]
    };
    const view = args.view ?? "dashboard";
    check(Object.hasOwn(views, view), "Nieznany zakres analizy.");
    const mealPrep=view==="dashboard" ? previewMealPrep(week,plan.state,registry.data,recipes,today) : null;
    const validation=mealPrep ? validateMenu({week,plan:plan.state,registry:registry.data,built:recipes,analysis:result,today,mealPrep,scope:readValidationScope(week,args.validation_scope)}) : null;
    return { week, week_revision: plan.revision, registry_revision: registry.revision,
      ...Object.fromEntries(views[view].map(key => [key, result[key]])),
      ...(view==="dashboard" ? {meal_prep:mealPrep,validation} : {}) };
  }
  if (name === "schedule_recipe") {
    const week = args.week;
    const monday = weekDate(week);
    const day = Math.round((utcDay(args.date) - monday) / 86400000);
    const slot = meals.indexOf(args.meal);
    check(day >= 0 && day < 7 && slot >= 0, "Posiłek musi należeć do wskazanego tygodnia.");
    validateShape(args.servings, integer(1, 20), "servings");
    const [plan, registry] = await Promise.all([readWeek(db, user, week), readRegistry(db, user)]);
    requireRevision(plan, args.expected_revision);
    const recipe = registry.data.recipes.find(item => item.id === args.recipe_id);
    check(recipe && recipe.ingredients.every(ingredient => ingredientAllowed(registry.data, ingredient)), "Przepis nie istnieje lub zawiera produkt wykluczony.");
    const entry = plan.state.days[day] ??= {};
    check(!recipe.addedAlcohol, "Przepis zawiera dodany alkohol.");
    entry[slot] = customRecipeMeal(recipe, registry.data.products, args.servings);
    return summarizeWeek(week, await writeWeek(db, user, week, plan.revision, plan.state));
  }
}

function cleanMealMeta(meta) {
  const shape = schema({
    minutes: optional(integer(0, 1000)), activeMinutes:optional(integer(0,1000)),
    morningMinutes:optional(integer(0,1000)), eveningInstructions:optional(string(600,1)), prepDependencies:prepDependenciesShape, preparedPortion:idValue, portable: optional(bool), portions: integer(1, 20),
    pieceMeasures:array(schema({index:integer(0,19),count:integer(1,10000)}),20),
    nutrition: optional(schema(Object.fromEntries(Object.keys(nutritionShape.properties).map(key => [key, number(0, 200000)]))))
  }, ["portions"]);
  validateShape(meta, shape, "meal.meta");
  return meta;
}

async function verifyMealProducts(db, user, week, state, data, existing) {
  data ??= (await readRegistry(db,user)).data;
  existing ??= await readWeek(db,user,week);
  const own = new Set(data.recipes.map(recipe => recipe.id));
  let savedMeals;
  for (const [index, slots] of Object.entries(state.days)) {
    for (const [slot, entry] of Object.entries(slots)) {
      if (same(entry, existing.state.days[index]?.[slot])) continue;
      if (entry.customRecipeId && !own.has(entry.customRecipeId)) {
        savedMeals ??= (await db.prepare("SELECT state FROM nutrichef_weeks WHERE user_id=?").bind(user).all()).results
          .flatMap(row => Object.values(JSON.parse(row.state).days).flatMap(Object.values));
        check(savedMeals.some(meal => meal.customRecipeId === entry.customRecipeId &&
            sameBackup({...cleanMeal(meal), skipped:undefined},{...entry, skipped:undefined})), "Przepis jest niedostępny.");
      }
      if (entry.skipped) continue;
      const recipe=entry.recipe ? recipesById.get(entry.recipe) : data.recipes.find(row=>row.id===entry.customRecipeId);
      const [issue]=mealSafetyIssues(data,entry,recipe);
      check(!issue,issue?.message);
    }
  }
}
