const recipesById = new Map(recipes.map(recipe => [recipe.id, recipe]));
const meals = ["sniadanie", "drugie_sniadanie", "obiad", "podwieczorek", "kolacja"];
const textField = maxLength => ({ type: "string", minLength: 1, maxLength });
const weekField = { type: "string", description: "Poniedziałek danego tygodnia w formacie RRRR-MM-DD. Daty planu dotyczą czasu polskiego." };
const revisionField = { type: "integer", minimum: 0, description: "Revision z ostatniego odczytu tego tygodnia." };
const schema = (properties, required = Object.keys(properties)) => ({
  type: "object", properties, required, additionalProperties: false
});
const priceField = { type: "number", minimum: 0, maximum: 100000 };
const purchaseShape = schema({
  quantity:{type:"number",exclusiveMinimum:0,maximum:10000000},
  unit:{type:"string",enum:purchaseUnits},
  packageSize:{type:"number",exclusiveMinimum:0,maximum:10000000},
  baseUnit:{type:"string",enum:unitNames}
},["quantity","unit"]);
const itemFields = {
  purchase:purchaseShape,
  name: textField(80), amount: { type: "string", maxLength: 35 },
  bought: { type: "boolean" }, price: { anyOf: [priceField, { type: "null" }] }
};
const tools = [
  {
    name: "get_week", title: "Odczytaj jadłospis i zakupy",
    description: "Odczytuje aktualny jadłospis, listę zakupów, wydatki i składniki na wskazany tydzień. Bez parametru zwraca bieżący tydzień w Polsce.",
    inputSchema: schema({ week: weekField }, []),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "list_recipes", title: "Pokaż przepisy planera",
    description: "Zwraca identyfikatory, składniki, alergeny i instrukcje wbudowanych przepisów NutriChef.",
    inputSchema: schema({}),
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: "update_meals", title: "Zapisz zmiany jadłospisu",
    description: "Zmienia wskazane posiłki w jednym tygodniu. Najpierw odczytaj get_week i użyj zwróconej revision. Do własnego dania można dołączyć składniki na jedną porcję. Do usunięcia podaj remove=true. W razie konfliktu odczytaj aktualny tydzień.",
    inputSchema: schema({
      week: weekField, expected_revision: revisionField,
      changes: { type: "array", minItems: 1, maxItems: 35, items: schema({
        date: { type: "string", description: "Data posiłku RRRR-MM-DD." },
        meal: { type: "string", enum: meals },
        recipe_id: { type: "string", description: "Identyfikator wbudowanego przepisu. Użyj recipe_id albo name." },
        name: textField(100),
        remove: { type: "boolean" },
        ingredients: { type: "array", maxItems: 20, items: schema({
          name: textField(80), quantity: { type: "number", exclusiveMinimum: 0, maximum: 100000 },
          unit: { enum: ["g", "ml", "szt."] }
        }) }
      }, ["date", "meal"]) }
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  },
  {
    name: "update_shopping", title: "Zapisz zmiany zakupów i budżetu",
    description: "Dodaje lub edytuje pozycję zakupów, usuwa ją albo zmienia limit wydatków. Odczytaj bieżącą revision i indeksy z get_week. Cena oznacza koszt całej kupionej ilości.",
    inputSchema: schema({
      week: weekField, expected_revision: revisionField,
      action: { enum: ["add", "edit", "remove", "set_budget"] },
      item_index: { type: "integer", minimum: 0 },
      item: schema(itemFields, []),
      budget: priceField
    }, ["week", "expected_revision", "action"]),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  }
];

class RequestError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function utcDay(value) {
  if (typeof value !== "string" || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) {
    throw new RequestError("Użyj daty w formacie RRRR-MM-DD.");
  }
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RequestError("Nieprawidłowa data.");
  }
  return date;
}

function weekDate(value) {
  const date = utcDay(value);
  if (date.getUTCDay() !== 1) throw new RequestError("Data tygodnia musi przypadać w poniedziałek.");
  return date;
}

function todayInPoland() {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw", dateStyle: "short" });
  return utcDay(format.format(new Date()));
}

function shiftDay(date, offset) {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + offset);
  return result.toISOString().slice(0, 10);
}

function activeWeek() {
  const today = todayInPoland();
  return shiftDay(today, -((today.getUTCDay() + 6) % 7));
}

function check(condition, message) {
  if (!condition) throw new RequestError(message);
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value, max, optional = false) {
  check(typeof value === "string" && value.length <= max, "Nieprawidłowa długość tekstu.");
  const result = value.trim();
  check(optional || result.length > 0, "Uzupełnij wymagane pole tekstowe.");
  return result;
}

function cleanPrice(value) {
  check(typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100000,
    "Podaj kwotę od 0 do 100 000 zł.");
  return Math.round(value * 100) / 100;
}

function cleanIngredient(entry) {
  check(Array.isArray(entry) && entry.length === 3, "Nieprawidłowy składnik.");
  const [name, quantity, unit] = entry;
  check(typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0 && quantity <= 100000,
    "Podaj dodatnią ilość składnika.");
  check(["g", "ml", "szt."].includes(unit), "Użyj jednostki g, ml lub szt.");
  return [cleanText(name, 80), quantity, unit];
}

function cleanMeal(entry) {
  check(record(entry), "Nieprawidłowy posiłek.");
  check(entry.skipped===undefined || typeof entry.skipped==="boolean","Nieprawidłowy status pominięcia.");
  const meta = {
    ...(entry.meta===undefined ? {} : {meta:cleanMealMeta(entry.meta)}),
    ...(entry.skipped===true ? {skipped:true} : {})
  };
  if (entry.recipe) {
    check(recipesById.has(entry.recipe), "Przepis nie istnieje.");
    check(!entry.customRecipeId && !entry.manual, "Sprzeczne źródło przepisu.");
    return { recipe: entry.recipe, name: recipesById.get(entry.recipe).name,
      ...(entry.ingredients === undefined ? {} : {ingredients: cleanMealIngredients(entry.ingredients)}), ...meta };
  }
  const reference = {};
  if (entry.customRecipeId !== undefined) {
    check(!entry.manual && typeof entry.customRecipeId === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(entry.customRecipeId), "Nieprawidłowy identyfikator receptury.");
    reference.customRecipeId = entry.customRecipeId;
    if (entry.recipeSteps !== undefined) {
      validateShape(entry.recipeSteps,array(string(600,1),20,1),"recipeSteps");
      reference.recipeSteps = entry.recipeSteps;
    }
    if (entry.recipeStepTips !== undefined) {
      validateShape(entry.recipeStepTips,array(string(300),20),"recipeStepTips");
      reference.recipeStepTips = entry.recipeStepTips;
    }
  } else if (entry.manual === true) reference.manual = true;
  const ingredients=cleanMealIngredients(entry.ingredients ?? []);
  const pieces=meta.meta?.pieceMeasures ?? [];
  check(new Set(pieces.map(row=>row.index)).size===pieces.length && pieces.every(row=>ingredients[row.index]?.[2]==="g"),
    "Liczba sztuk musi odpowiadać składnikowi zapisanemu w gramach.");
  return { recipe: "", ...reference, name: cleanText(entry.name, 100), ingredients, ...meta };
}

function cleanMealIngredients(ingredients) {
  check(Array.isArray(ingredients) && ingredients.length <= 20, "Danie może mieć do 20 składników.");
  return ingredients.map(cleanIngredient);
}

function cleanItem(entry) {
  check(record(entry), "Nieprawidłowa pozycja zakupów.");
  check(entry.bought === undefined || typeof entry.bought === "boolean", "Status zakupu musi być wartością logiczną.");
  if (entry.cycleStart != null) utcDay(entry.cycleStart);
  let measure={};
  if (entry.purchase !== undefined) {
    validateShape(entry.purchase,purchaseShape,"purchase");
    check(normalizePurchase(entry.purchase),"Sprawdź ilość, jednostkę i przelicznik opakowania.");
    measure={purchase:entry.purchase};
  }
  return {
    name: cleanText(entry.name, 80), amount: measure.purchase ? purchaseLabel(measure.purchase) : cleanText(entry.amount ?? "", 35, true),
    ...measure,
    bought: entry.bought ?? false, price: entry.price == null ? null : cleanPrice(entry.price),
    ...(entry.cycleStart ? { cycleStart: entry.cycleStart } : {}),
    ...(entry.bought && typeof entry.purchasedAt==="string" && /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.purchasedAt)
      ? {purchasedAt:entry.purchasedAt} : {}),
    ...(entry.generated === true ? {generated:true} : {})
  };
}

function emptyWeek() {
  return { days: {}, items: [], budget: 400 };
}

function cleanWeek(state) {
  check(record(state) && record(state.days) && Array.isArray(state.items) && state.items.length <= 300,
    "Nieprawidłowy zapis tygodnia lub więcej niż 300 pozycji zakupów.");
  const days = {};
  for (const [index, day] of Object.entries(state.days)) {
    check(/^[0-6]$/.test(index) && record(day), "Nieprawidłowy dzień jadłospisu.");
    const entries = {};
    for (const [slot, entry] of Object.entries(day)) {
      check(/^[0-4]$/.test(slot), "Nieprawidłowa pora posiłku.");
      entries[slot] = cleanMeal(entry);
    }
    if (Object.keys(entries).length) days[index] = entries;
  }
  const result = { days, items: state.items.map(cleanItem), budget: cleanPrice(state.budget) };
  check(new TextEncoder().encode(JSON.stringify(result)).length <= 180000, "Ten tydzień zawiera za dużo danych.");
  return result;
}

async function readWeek(db, user, week) {
  const row = await db.prepare("SELECT revision, state FROM nutrichef_weeks WHERE user_id = ? AND week = ?")
    .bind(user, week).first();
  if (row) return { revision: row.revision, state: JSON.parse(row.state) };
  const { data } = await readRegistry(db, user);
  return { revision: 0, state: { ...emptyWeek(), budget: data.profile.weeklyBudget } };
}

async function writeWeek(db, user, week, revision, input) {
  check(Number.isSafeInteger(revision) && revision >= 0, "Podaj aktualną wersję zapisu tygodnia.");
  const state = cleanWeek(input);
  const old = await readWeek(db,user,week);
  requireRevision(old,revision);
  const now=new Date().toISOString();
  const previous=new Map();
  for (const item of old.state.items) {
    if (!item.bought) continue;
    const key=purchaseIdentity(item);
    const matches=previous.get(key) ?? [];
    matches.push(item);
    previous.set(key,matches);
  }
  for (const item of state.items) {
    if (!item.bought) continue;
    const prior=previous.get(purchaseIdentity(item))?.shift();
    if (!prior || prior.purchasedAt) item.purchasedAt=prior?.purchasedAt ?? now;
    else delete item.purchasedAt;
  }
  await commitChanges(db,user,week,"Zmiana tygodnia", {old, state});
  return { revision: revision + 1, state };
}

function purchaseIdentity(item) {
  return JSON.stringify([nameKey(item.name),item.cycleStart ?? "",item.amount ?? "",item.price ?? null]);
}

async function listPurchasedItems(db,user) {
  const {results}=await db.prepare(`SELECT w.week, j.value AS item
    FROM nutrichef_weeks AS w, json_each(w.state, '$.items') AS j
    WHERE w.user_id=? AND json_extract(j.value, '$.bought')=1
    ORDER BY COALESCE(json_extract(j.value, '$.purchasedAt'), w.week) DESC, w.week DESC, CAST(j.key AS INTEGER) DESC
    LIMIT 3000`).bind(user).all();
  const items=new Map();
  const dateFormat=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Warsaw",dateStyle:"short"});
  for (const row of results) {
    const item=JSON.parse(row.item);
    const key=purchaseNameKey(item.name);
    if (!items.has(key)) items.set(key,{
      name:item.name,amount:item.amount, purchase:item.purchase, price:item.price,
      date:item.purchasedAt ? dateFormat.format(new Date(item.purchasedAt)) : row.week,
      order:item.purchasedAt ?? row.week
    });
  }
  return [...items.values()];
}

function mealRecipeFields(entry) {
  return {recipe_source: entry.recipe ? "built" : entry.customRecipeId ? "custom" : "manual",
    custom_recipe_id: entry.customRecipeId ?? null,
    recipe_link_status: entry.recipe || entry.customRecipeId ? "persisted" : entry.manual ? "not_applicable" : "unresolved"};
}

function resolvedMealRecipeFields(entry, custom) {
  const match = custom && legacyRecipeMatch(entry, recipes, custom);
  return match && custom.includes(match) ? {recipe_source:"custom", custom_recipe_id:match.id, recipe_link_status:"inferred"} : mealRecipeFields(entry);
}

function summarizeWeek(week, { revision, state }, registry) {
  const monday = weekDate(week);
  const totals = new Map();
  let mealsWithoutIngredients = 0;
  const menu = Object.entries(state.days).flatMap(([day, entries]) =>
    Object.entries(entries).map(([slot, entry]) => {
      const ingredients = entry.ingredients ?? recipesById.get(entry.recipe)?.ingredients ?? [];
      if (!entry.skipped && !ingredients.length) mealsWithoutIngredients++;
      for (const [name, quantity, unit] of entry.skipped ? [] : ingredients) {
        const key = name.toLocaleLowerCase("pl") + " " + unit;
        const item = totals.get(key) ?? { name, quantity: 0, unit };
        item.quantity = Math.round((item.quantity + quantity) * 1000) / 1000;
        totals.set(key, item);
      }
      return { date: shiftDay(monday, Number(day)), meal: meals[slot], name: entry.name,
        recipe_id: entry.recipe || null, ...resolvedMealRecipeFields(entry, registry?.recipes),
        ...(registry ? mealMorningTime(entry,recipesById.get(entry.recipe),registry,shiftDay(monday,Number(day)),slot,todayInPoland().toISOString().slice(0,10),entries) : {}), ...(entry.skipped ? {skipped:true} : {}), ingredients: ingredients.map(([name, quantity, unit],index) => {
          const count=entry.meta?.pieceMeasures?.find(row=>row.index===index)?.count;
          return {name,quantity,unit,...(count ? {piece_count:count,weight_estimated:true} : {})};
        }) };
    })
  );
  return {
    week, revision, menu, ingredients_needed: [...totals.values()],
    meals_without_ingredients: mealsWithoutIngredients,
    shopping: state.items.map((item, index) => ({ index, ...item })),
    budget_pln: state.budget,
    spent_pln: state.items.reduce((sum, item) => sum + (item.bought ? Math.round((item.price ?? 0) * 100) : 0), 0) / 100
  };
}

function applyMeals(state, week, changes, registry) {
  check(Array.isArray(changes) && changes.length >= 1 && changes.length <= 35, "Podaj od 1 do 35 zmian posiłków.");
  const monday = weekDate(week);
  for (const change of changes) {
    check(record(change), "Nieprawidłowa zmiana posiłku.");
    const day = Math.round((utcDay(change.date) - monday) / 86400000);
    const slot = meals.indexOf(change.meal);
    check(day >= 0 && day < 7 && slot >= 0, "Posiłek musi należeć do wskazanego tygodnia.");
    if (change.remove === true) {
      if (state.days[day]) delete state.days[day][slot];
      continue;
    }
    check(Boolean(change.recipe_id) !== Boolean(change.name), "Podaj identyfikator przepisu albo nazwę własnego dania.");
    const ingredients = change.ingredients ?? [];
    check(Array.isArray(ingredients) && ingredients.length <= 20 && ingredients.every(record), "Nieprawidłowe składniki.");
    const entries = state.days[day] ??= {};
    const weighed=change.recipe_id ? {ingredients:ingredients.map(({name,quantity,unit})=>[name,quantity,unit]),pieceMeasures:[]} :
      weighMealIngredients(registry,ingredients,entries[slot]);
    entries[slot] = cleanMeal({
      recipe: change.recipe_id, name: change.name, manual: !change.recipe_id,
      ingredients:weighed.ingredients,
      ...(weighed.pieceMeasures.length ? {meta:{portions:1,pieceMeasures:weighed.pieceMeasures}} : {})
    });
  }
}

function applyShopping(state, args) {
  if (args.action === "set_budget") {
    state.budget = cleanPrice(args.budget);
    return;
  }
  if (args.action === "add") {
    state.items.push(cleanItem(args.item));
    return;
  }
  const index = args.item_index;
  check(Number.isInteger(index) && index >= 0 && index < state.items.length, "Pozycja zakupów nie istnieje.");
  if (args.action === "remove") {
    state.items.splice(index, 1);
    return;
  }
  check(args.action === "edit" && record(args.item) && Object.keys(args.item).length, "Podaj pola do zmiany.");
  const edited={...state.items[index],...args.item};
  if (Object.hasOwn(args.item,"amount") && !Object.hasOwn(args.item,"purchase")) delete edited.purchase;
  state.items[index] = cleanItem(edited);
}

async function callTool(db, user, name, args) {
  if (medicationTools.some(tool=>tool.name===name)) return medicationCall(db,user,name,args);
  if (hydrationTools.some(tool=>tool.name===name)) return hydrationCall(db,user,name,args);
  if (planningTools.some(tool => tool.name === name)) return planningCall(db,user,name,args);
  if (workflowTools.some(tool => tool.name === name)) return workflow(db,user,name,args);
  if (registerTools.some(tool => tool.name === name)) return callRegistryTool(db, user, name, args);
  if (name === "list_recipes") return { recipes };
  check(["get_week", "update_meals", "update_shopping"].includes(name), "Nieznane narzędzie.");
  const week = name === "get_week" ? (args.week ?? activeWeek()) : args.week;
  weekDate(week);
  const result = await readWeek(db, user, week);
  if (name === "get_week") return summarizeWeek(week, result, (await readRegistry(db,user)).data);
  if (result.revision !== args.expected_revision) {
    throw new RequestError("Tydzień zmienił się od odczytu. Pobierz aktualną wersję przez get_week.", 409);
  }
  if (name === "update_meals") applyMeals(result.state, week, args.changes, (await readRegistry(db,user)).data);
  if (name === "update_shopping") applyShopping(result.state, args);
  return summarizeWeek(week, await writeWeek(db, user, week, result.revision, result.state));
}

async function readJson(request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new RequestError("Wymagany format application/json.", 415);
  }
  try {
    const body = await request.text();
    if (body.length > 200000) throw new RequestError("Żądanie jest za duże.", 413);
    return JSON.parse(body);
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("Nieprawidłowy JSON.");
  }
}

async function mcp(request, env, user) {
  const body = await readJson(request);
  if (!record(body) || body.jsonrpc !== "2.0") {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
  }
  const id = body.id ?? null;
  const reply = result => json({ jsonrpc: "2.0", id, result });
  if (body.method === "server/discover") {
    return reply({ supportedVersions: ["2026-07-28"], capabilities: { tools: {} },
      serverInfo: { name: "NutriChef", version: "2.43.2" } });
  }
  if (body.method === "initialize") {
    return reply({ protocolVersion: "2026-07-28", capabilities: { tools: {} },
      serverInfo: { name: "NutriChef", version: "2.43.2" } });
  }
  if (body.method === "ping") return reply({});
  if (typeof body.method === "string" && body.method.startsWith("notifications/")) {
    return new Response(null, { status: 202 });
  }
  if (body.method === "tools/list") return reply({ tools: [...tools, ...registerTools, ...workflowTools, ...planningTools, ...hydrationTools,...medicationTools] });
  if (body.method !== "tools/call") {
    return json({ jsonrpc: "2.0", id, error: { code: -32601, message: "Method not found" } });
  }
  try {
    if (!user) throw new RequestError("Zaloguj się i połącz wtyczkę NutriChef ze swoim kontem.", 401);
    if (!env.DB) throw new RequestError("Baza NutriChef jest niedostępna.", 503);
    const args = body.params?.arguments ?? {};
    check(record(args), "Nieprawidłowe argumenty narzędzia.");
    const result = await callTool(env.DB, user, body.params?.name, args);
    return reply({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error.message);
    return reply({ isError: true, content: [{ type: "text",
      text: error instanceof RequestError ? error.message : "Błąd zapisu lub odczytu danych NutriChef." }] });
  }
}

async function migrateMealRecipes(db, user, week, input) {
  weekDate(week);
  const [plan, registry] = await Promise.all([readWeek(db,user,week), readRegistry(db,user)]);
  const state = structuredClone(plan.state);
  const changes = [], unresolved = [];
  for (const [day, entries] of Object.entries(state.days)) {
    for (const [slot, entry] of Object.entries(entries)) {
      if (entry.recipe || entry.customRecipeId || entry.manual) continue;
      const match = legacyRecipeMatch(entry, recipes, registry.data.recipes);
      const location = {date:isoAdd(week,Number(day)), slot:Number(slot), name:entry.name, portions:entry.meta?.portions ?? 1};
      if (!match || !registry.data.recipes.includes(match)) {
        unresolved.push(location);
        continue;
      }
      entry.customRecipeId = match.id;
      // The historical meal has no instruction snapshot. Do not copy today's version into its history.
      changes.push({...location, custom_recipe_id:match.id});
    }
  }
  if (input?.apply === true) {
    requireRevision(plan,input.week_revision);
    requireRevision(registry,input.registry_revision);
    if (changes.length) await commitChanges(db,user,week,"Powiązano receptury zapisanych posiłków",
      {old:plan,state,recipeBackfill:registry});
  }
  const applied = input?.apply === true && changes.length > 0;
  return {week, week_revision:plan.revision + Number(applied), registry_revision:registry.revision, applied, changes, unresolved};
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const user = request.headers.get("oai-authenticated-user-id");
    try {
      if (url.pathname === "/mcp" && request.method === "POST") return await mcp(request, env, user);
      if (url.pathname === "/docs/mcp.json" && request.method === "GET") {
        return user ? json({ version: "2.43.2", tools: [...tools, ...registerTools, ...workflowTools, ...planningTools, ...hydrationTools,...medicationTools] }) : json({ error: "Wymagane zalogowanie." }, 401);
      }
      if (url.pathname.startsWith("/api/")) {
        if (!user) return json({ error: "Zaloguj się do prywatnego planera NutriChef." }, 401);
        if (!env.DB) return json({ error: "Baza NutriChef jest niedostępna." }, 503);
        if (request.headers.get("sec-fetch-site") === "cross-site") {
          return json({ error: "Żądanie spoza planera." }, 403);
        }
        if (url.pathname==="/api/medications/context" && request.method==="POST") {
          try {return json(await medicationContext(env.DB,user,await readJson(request)));}
          catch(error) {
            if(error instanceof RequestError) throw error;
            throw new RequestError("Nie udało się odczytać powiązań.",503);
          }
        }
        if (url.pathname==="/api/medications" && request.method==="POST") {
          const {tool,args}=await readJson(request);
          return json(await medicationCall(env.DB,user,tool,args ?? {},"ui"));
        }
        if (url.pathname==="/api/hydration" && request.method==="POST") {
          const {tool,args}=await readJson(request);
          return json(await hydrationCall(env.DB,user,tool,args ?? {},"ui"));
        }
        const recipeMigration = url.pathname.match(/^\/api\/weeks\/(20\d\d-\d\d-\d\d)\/recipe-links$/);
        if (recipeMigration && ["GET","POST"].includes(request.method)) {
          const input = request.method === "POST" ? await request.json() : null;
          return json(await migrateMealRecipes(env.DB,user,recipeMigration[1],input));
        }
        if (url.pathname === "/api/offline-owner" && request.method === "GET") {
          const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode("nutrichef-offline:"+user));
          return json({owner:Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("")});
        }
        if (url.pathname === "/api/purchase-history" && request.method === "GET") {
          return json(await listPurchasedItems(env.DB,user));
        }
        if (url.pathname === "/api/reservations" && request.method === "GET") {
          const today=todayInPoland().toISOString().slice(0,10);
          return json(await readReservationCalendar(env.DB,user,today));
        }
        if (url.pathname === "/api/export/csv" && request.method === "GET") {
          const kind=url.searchParams.get("type");
          check(Object.hasOwn(csvCollections,kind),"Nieznany rodzaj eksportu.");
          return new Response(await plannerCsv(env.DB,user,kind),{headers:{
            "Content-Type":"text/csv; charset=utf-8","Cache-Control":"no-store",
            "Content-Disposition":'attachment; filename="nutrichef-'+kind+'.csv"'
          }});
        }
        if (url.pathname === "/api/backup/restore" && request.method === "POST") {
          return json(await restoreBackup(env.DB,user,await readJson(request)));
        }
        if (url.pathname === "/api/backup/recovery" && request.method === "POST") {
          const body=await readJson(request);
          validateShape(body,schema({include_health:bool}),"backup");
          try {
            return json(await exportRecovery(env.DB,user,body.include_health));
          } catch(error) {
            if(error instanceof RequestError) throw error;
            // Do not log errors from the recovery pipeline, including malformed stored JSON.
            throw new RequestError("Nie udało się potwierdzić kompletności i integralności kopii.",503);
          }
        }
        if (url.pathname === "/api/backup" && request.method === "POST") {
          const body=await readJson(request);
          validateShape(body,schema({include_health:bool}),"backup");
          const snapshot=await exportBackup(env.DB,user,body.include_health);
          return Response.json(snapshot,{headers:{"Cache-Control":"no-store","Content-Disposition":"attachment; filename=nutrichef-backup.json"}});
        }
        if (url.pathname === "/api/planning" && request.method === "POST") {
          const body = await readJson(request);
          check(record(body) && planningTools.some(tool=>tool.name===body.name),"Nieznana operacja planowania.");
          return json(await planningCall(env.DB,user,body.name,body.arguments));
        }
        if (url.pathname === "/api/workflow" && request.method === "POST") {
          const {action, ...args} = await readJson(request);
          if (action==="set_meal_skipped") return json(await setMealSkipped(env.DB,user,args));
          if (action==="prepare_planned_meal") return json(await preparePlannedMeal(env.DB,user,args));
          return json(await (action==="settle_receipt" ? settleReceipt(env.DB,user,args) : workflow(env.DB,user,action,args)));
        }
        if (url.pathname === "/api/registry" && request.method === "GET") return json(await readRegistry(env.DB, user));
        if (url.pathname === "/api/registry" && request.method === "POST") {
          const body = await readJson(request);
          check(record(body) && ["write_registry", "consume_stock"].includes(body.action), "Nieprawidłowa operacja rejestru.");
          return json(await registryAction(env.DB, user, body.action, body));
        }
        if (!url.pathname.startsWith("/api/weeks/")) return json({ error: "Nieobsługiwany adres lub metoda." }, 404);
        const week = url.pathname.slice("/api/weeks/".length);
        weekDate(week);
        if (request.method === "GET") return json(await readWeek(env.DB, user, week));
        if (request.method === "PUT") {
          const body = await readJson(request);
          check(record(body), "Nieprawidłowy zapis tygodnia.");
          return json(await writeWeek(env.DB, user, week, body.revision, body.state));
        }
        return json({ error: "Nieobsługiwana metoda." }, 405);
      }
      const assetPath = url.pathname === "/" ? "/index.html" : url.pathname;
      const asset = Object.hasOwn(assets, assetPath) ? assets[assetPath] : undefined;
      if (asset && request.method === "GET") {
        return new Response(asset.binary ? Uint8Array.from(atob(asset.body), c=>c.charCodeAt(0)) : asset.body, { headers: { "Content-Type": asset.type,
          "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" } });
      }
      if (url.pathname === "/favicon.ico") return new Response(null, { status: 204 });
      return new Response("Nie znaleziono strony.", { status: 404 });
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      console.error(error.message);
      return json({ error: "Błąd zapisu lub odczytu danych NutriChef." }, 500);
    }
  }
};
