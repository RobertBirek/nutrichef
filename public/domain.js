export const collectionNames = ["products", "stocks", "recipes", "prep", "receipts", "logs", "profile"];
export const unitNames = ["g", "ml", "szt."];
export const locations = { fridge: "Lodówka", pantry: "Spiżarnia", freezer: "Zamrażarka" };
export const profileDefaults = {
  id: "profile", name: "", mealsPerDay: 5, weeklyBudget: 400, cycleDays: 2,
  listLeadDays: 1, freshDays: 3, morningMinutes: 15, portableWeekdays: true
};

export function isoAdd(day, offset) {
  const end = new Date(day + "T12:00:00Z");
  end.setUTCDate(end.getUTCDate() + offset);
  return end.toISOString().slice(0, 10);
}

export function nameKey(value) {
  return value.trim().toLocaleLowerCase("pl").replace(/\s+/g, " ");
}

export function amount(value) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function cents(value) {
  return Math.round(value * 100);
}

export function stockDeadline(lot, product, profile) {
  const dates = [lot.expiresOn, lot.afterOpeningUntil, lot.planningUntil].filter(Boolean);
  if (lot.location !== "freezer") {
    if (product.kind === "fresh") dates.push(isoAdd(lot.availableOn, profile.freshDays - 1));
    if (lot.openedOn) dates.push(isoAdd(lot.openedOn, profile.freshDays - 1));
  }
  return dates.sort()[0] || "";
}

export function matchProduct(products, name, unit) {
  const key = nameKey(name);
  return products.find(item => item.unit === unit &&
    [item.name, ...item.aliases].some(alias => nameKey(alias) === key));
}

function makeCycles(week, profile) {
  const spans = profile.cycleDays === 3 ? [3, 2, 2] : [2, 2, 3];
  let offset = 0;
  return spans.map(days => {
    const start = isoAdd(week, offset);
    offset += days;
    return { start, end: isoAdd(start, days - 1), prepareOn: isoAdd(start, -profile.listLeadDays), lines: new Map() };
  });
}

function mcpIngredient(source) {
  return Array.isArray(source) ? source : [source.name, source.quantity, source.unit];
}

export function comparePackages(quantity, product, observed) {
  const options = [...(product?.packageVariants || [])];
  if (product?.packSize) options.push({size:product.packSize,price:product.packPrice ?? null});
  return options.map(({size,price})=>{
    const count=Math.ceil(Math.round(quantity*1000)/Math.round(size*1000));
    const total=price ?? (observed!=null ? observed*size : null);
    return {size,count,quantity:amount(size*count),remaining:amount(size*count-quantity),
      cost:total==null ? null : count*cents(total)/100,
      source:price!=null ? "catalog" : total!=null ? "receipt" : null};
  }).sort((a,b)=>(a.cost??Infinity)-(b.cost??Infinity) || a.remaining-b.remaining || a.count-b.count || a.size-b.size);
}

export function settledPrepCoverage(task, ingredient, portions) {
  return amount(ingredient.full*portions/task.portions);
}

export function mealIngredientsAfterPrep(ingredients,meal,day,slot,registry,onSettled) {
    const key=(name,unit)=>matchProduct(registry.products,name,unit)?.id ?? nameKey(name)+"|"+unit;
    const credits=new Map(), settled=new Map();
    for (const task of registry.prep ?? []) {
      const target=task.targets?.find(row=>row.meal===day+"-"+slot && row.snapshot===prepMealSnapshot(meal));
      if (!target) continue;
      const assigned=task.targets.reduce((sum,row)=>sum+row.portions,0);
      if (task.stockSettlement && assigned+(task.consumedPortions ?? 0)>task.portions) continue;
      for (const row of task.batchIngredients ?? []) {
        const id=key(row.name,row.unit);
        // The settled batch records actual consumption. Its active targets determine current coverage.
        const coverage=task.stockSettlement ? settledPrepCoverage(task,row,target.portions) : row.covered*target.portions/assigned;
        credits.set(id,amount((credits.get(id) ?? 0)+amount(coverage)));
        if (task.stockSettlement) {
          const entries=settled.get(id) ?? [];
          entries.push({prepId:task.id,quantity:amount(coverage)});
          settled.set(id,entries);
        }
      }
    }
    return ingredients.flatMap(value=>{
      const [name,quantity,unit]=mcpIngredient(value), id=key(name,unit);
      const deduction=Math.min(quantity,credits.get(id) ?? 0);
      credits.set(id,amount((credits.get(id) ?? 0)-deduction));
      let covered=deduction;
      for (const entry of settled.get(id) ?? []) {
        const used=Math.min(covered,entry.quantity);
        if (used>0) onSettled?.({day,slot:Number(slot),prepId:entry.prepId,name,unit,quantity:used,
          productId:matchProduct(registry.products,name,unit)?.id ?? null});
        covered=amount(covered-used);
        entry.quantity=amount(entry.quantity-used);
      }
      return quantity>deduction ? [[name,amount(quantity-deduction),unit]] : [];
    });
  }

export function analyze(week, state, registry, builtIns, today) {
  const profile = { ...profileDefaults, ...registry.profile };
  const cycles = makeCycles(week, profile);
  const products = new Map(registry.products.map(product => [product.id, product]));
  const built = new Map(builtIns.map(recipe => [recipe.id, recipe]));
  const stock = registry.stocks.flatMap(lot => {
    const product = products.get(lot.productId);
    if (!product || !lot.quantity) return [];
    return [{ ...lot, product, left: lot.quantity, deadline: stockDeadline(lot, product, profile) }];
  });
  const warnings = [];
  const daily = [];
  const used = new Map();
  const useDates = new Map();
  const allocations = new Map();
  const balances = new Map();
  const shortages=[], settledIngredients=[];
  const purchases = new Map();
  const budgetActual = state.items.reduce((sum, item) => sum + (item.bought && item.price != null ? cents(item.price) : 0), 0);
  const receipts = registry.receipts.filter(r => r.date >= week && r.date <= isoAdd(week, 6));
  const receiptTotal = r => r.lines.reduce((sum, line) => sum + cents(line.total), 0);
  const receiptExpenses = receipts.reduce((sum, r) => sum + (r.alreadyCounted ? 0 : receiptTotal(r)), 0);
  const receiptGross = receipts.reduce((sum, r) => sum + receiptTotal(r), 0);
  const active = week <= today && today <= isoAdd(week, 6);
  const historical = isoAdd(week, 6) < today;
  const firstActiveDate = active ? today : week;
  const lastPrices = new Map();
  for (const receipt of [...registry.receipts].filter(item => item.date <= today).sort((a, b) => b.date.localeCompare(a.date))) {
    for (const line of receipt.lines) {
      const product = (line.productId && products.get(line.productId)) || matchProduct(registry.products, line.name, line.unit);
      if (product && !lastPrices.has(product.id)) lastPrices.set(product.id, line.total / line.quantity);
    }
  }

  function useStock(pool, productId, day, needed, track, slot, prepId) {
    for (const lot of pool.filter(x => x.product.id === productId && x.availableOn <= day &&
        (!x.deadline || x.deadline >= day) && x.left > 0)
      .sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999") || a.availableOn.localeCompare(b.availableOn))) {
      const quantity = Math.min(needed, lot.left);
      lot.left = amount(lot.left - quantity);
      needed = amount(needed - quantity);
      if (track) useDates.set(lot.id, [...new Set([...(useDates.get(lot.id)||[]),day])]);
      if (track) {
        const entries=allocations.get(lot.id) || [];
        entries.push({day,slot:slot===null ? null : Number(slot),quantity,...(prepId ? {prepId} : {})});
        allocations.set(lot.id,entries);
      }
      if (track) used.set(lot.id, amount((used.get(lot.id) || 0) + quantity));
      if (!needed) break;
    }
    return needed;
  }

  function addToCycle(cycle, name, unit, quantity, day, product, reason = "need") {
    const key = product?.id || nameKey(name) + "|" + unit;
    const observed = product && lastPrices.get(product.id);
    const options = comparePackages(quantity,product,observed);
    const chosen = options[0];
    const line = cycle.lines.get(key) || {
      productId: product?.id || null, name: product?.name || name, unit, required: 0, packages: null,
      purchaseQuantity: 0, cost: null, days: [], reasons: [], packSize: product?.packSize || null,
      priceSource:null, packageOrders:[], priceIncomplete:false
    };
    if (!line.days.includes(day)) line.days.push(day);
    if (!line.reasons.includes(reason)) line.reasons.push(reason);
    if (reason === "need" || reason === "restock") line.required = amount(line.required + quantity);
    const purchased=chosen?.quantity ?? quantity;
    line.purchaseQuantity=amount(line.purchaseQuantity+purchased);
    if(chosen) {
      line.packages=(line.packages || 0)+chosen.count;
      line.packageOrders.push({day,required:quantity,options});
      if(chosen.cost!=null) line.cost=(cents(line.cost ?? 0)+cents(chosen.cost))/100;
      if(chosen.source==="receipt" || !line.priceSource) line.priceSource=chosen.source;
    }
    line.priceIncomplete ||= !chosen || options.some(option=>option.cost==null);
    cycle.lines.set(key,line);
    const remainder = amount(purchased - quantity);
    if (remainder > 0) {
      const current = purchases.get(product.id) || [];
      current.push({ product, availableOn: day, left: remainder, initial:remainder,
        deadline: product.kind === "fresh" ? isoAdd(day, profile.freshDays - 1) : "" });
      purchases.set(product.id, current);
    }
  }

  const bookedBatches=(registry.prep ?? []).filter(task=>task.status==="planned" &&
    task.prepOn>=today && task.targets?.length && task.batchIngredients?.length);
  function accountIngredient(value,day,slot,cycle,prepId) {
        const [name, quantity, unit] = mcpIngredient(value);
        if (!Number.isFinite(quantity) || quantity<=0 || !unitNames.includes(unit)) return;
        const product = matchProduct(registry.products, name, unit);
        const demand={day,slot:slot===null?null:Number(slot),prepId,name,unit,required:quantity,
          productId:product?.id ?? null};
        const key = product?.id || nameKey(name) + "|" + unit;
        const balance = balances.get(key) || { name: product?.name || name, unit, required: 0, stockUsed: 0,
          packageRemainderUsed: 0, toBuyForMeals: 0, excluded: false };
        balance.required = amount(balance.required + quantity);
        balances.set(key, balance);
        if (!product) {
          const wrongUnit = registry.products.some(item => [item.name, ...item.aliases].some(alias => nameKey(alias) === nameKey(name)));
          if (wrongUnit) warnings.push({ day, code: "unit", text: "Niezgodna jednostka katalogowa: " + name });
          addToCycle(cycle, name, unit, quantity, day, null);
          balance.toBuyForMeals = amount(balance.toBuyForMeals + quantity);
          shortages.push({...demand,missing:quantity,stockUsed:0,packageReused:0});
          return;
        }
        if (product.addedAlcohol) {
          balance.excluded = true;
          warnings.push({ day, code: "alcohol", text: "Sprawdź skład dania. Produkt z dodanym alkoholem: " + name });
          return;
        }
        let missing = useStock(stock, product.id, day, quantity, true, slot, prepId);
        const stockUsed=amount(quantity-missing);
        balance.stockUsed = amount(balance.stockUsed + stockUsed);
        if (missing > 0) {
          const beforePackageReuse = missing;
          missing = useStock(purchases.get(product.id) || [], product.id, day, missing, false);
          balance.packageRemainderUsed = amount(balance.packageRemainderUsed + beforePackageReuse - missing);
        }
        balance.toBuyForMeals = amount(balance.toBuyForMeals + missing);
        if (missing > 0) {
          addToCycle(cycle, name, unit, missing, day, product);
          shortages.push({...demand,missing,stockUsed,packageReused:amount(quantity-stockUsed-missing)});
        }
  }

  for (let index = 0; index < 7; index++) {
    const day = isoAdd(week, index);
    const slots = state.days[index] || {};
    const entries = Object.entries(slots).filter(([,entry])=>!entry.skipped);
    const cycle = cycles.find(item => item.start <= day && day <= item.end);
    const nutrition = { kcal: 0, protein: 0, fat: 0, carbs: 0, fiber: 0 };
    let nutritionCount = 0;
    let morning = 0;
    let morningUnknown = 0;
    const morningMeals = [];
    let missingIngredients = 0;

    for (const [slot, entry] of entries) {
      const base = built.get(entry.recipe);
      const meta = entry.meta || {};
      const ingredients = entry.ingredients || base?.ingredients || [];
      if (Number(slot) < 2) {
        const timing = mealMorningTime(entry,base,registry,day,slot,today,slots);
        morningMeals.push({slot:Number(slot),...timing});
        const minutes = timing.effective_morning_minutes;
        if (timing.morning_time_unknown && minutes!=null) morningUnknown++;
        if (timing.evening_prep_required && timing.evening_prep_status!=="ready")
          warnings.push({day, code:"evening_prep",text:"Czas poranny zależy od przygotowania wieczorem: "+entry.name+"."});
        if (minutes == null) morningUnknown++;
        else morning += minutes;
      }
      if (slot === "1" && index < 5 && profile.portableWeekdays && meta.portable !== true) {
        warnings.push({ day, code: "portable", text: meta.portable === false
          ? "II śniadanie nie spełnia reguły posiłku na wynos."
          : "Sprawdź, czy II śniadanie ma stałą formę i nadaje się na wynos." });
      }
      if (meta.nutrition) {
        nutritionCount++;
        for (const key of Object.keys(nutrition)) nutrition[key] += meta.nutrition[key] || 0;
      }
      if (!ingredients.length) missingIngredients++;
      if (registry.cooks?.some(c=>c.id===day+"-"+slot) || historical || day < firstActiveDate) continue;
      for (const value of mealIngredientsAfterPrep(ingredients,entry,day,slot,
        {...registry,prep:[...bookedBatches,...(registry.prep ?? []).filter(task=>task.stockSettlement)]},row=>settledIngredients.push(row))) accountIngredient(value,day,slot,cycle);
    }

    if (!historical && day>=firstActiveDate) {
      for (const task of bookedBatches) {
        if (task.prepOn!==day) continue;
        for (const row of task.batchIngredients)
          if (row.full>0) accountIngredient([row.name,row.full,row.unit],day,null,cycle,task.id);
      }
    }

    if (morning > profile.morningMinutes) warnings.push({ day, code: "morning", text: "Śniadania: " + morning + " min przy limicie " + profile.morningMinutes + " min." });
    if (morningUnknown) warnings.push({ day, code: "unknown_time", text: "Brak czasu przygotowania dla " + morningUnknown + " śniadań." });
    if (missingIngredients) warnings.push({ day, code: "ingredients", text: "Posiłki bez gramatur: " + missingIngredients + "." });
    daily.push({ day, meals: entries.length, target: profile.mealsPerDay, morningMinutes: morning, morningUnknown, morning_meals:morningMeals,
      planned_morning_minutes:morningMeals.every(row=>row.planned_morning_minutes!=null) ?
        morningMeals.reduce((sum,row)=>sum+row.planned_morning_minutes,0) : null,
      effective_morning_minutes:morningMeals.every(row=>row.effective_morning_minutes!=null) ? morning : null,
      morning_conditional:morningMeals.some(row=>row.evening_prep_required && row.evening_prep_status!=="ready"), nutritionCount, nutrition });
  }

  const end = isoAdd(week, 6);
  const inventory = registry.products.map(product => {
    const currentLots = stock.filter(lot => lot.product.id === product.id && lot.availableOn <= today && (!lot.deadline || lot.deadline >= today));
    const onHand = amount(currentLots.reduce((sum, lot) => sum + lot.quantity, 0));
    const eligible = stock.filter(lot => lot.product.id === product.id && lot.availableOn <= end && (!lot.deadline || lot.deadline >= end));
    const expected = purchases.get(product.id) || [];
    const projected = amount([...eligible, ...expected.filter(lot => !lot.deadline || lot.deadline >= end)].reduce((sum, lot) => sum + lot.left, 0));
    let afterRestock = projected;
    if (!historical && product.kind === "durable" && product.min != null && projected < product.min && !product.addedAlcohol) {
      const deficit = amount((product.max ?? product.min) - projected);
      addToCycle(cycles.at(-1), product.name, product.unit, deficit, end, product, "restock");
      afterRestock = amount(projected + (comparePackages(deficit,product,lastPrices.get(product.id))[0]?.quantity ?? deficit));
    }
    return { productId: product.id, name: product.name, unit: product.unit, onHand, projected, afterRestock,
      plannedOverMax: product.max != null && afterRestock > product.max && afterRestock > projected,
      min: product.min, max: product.max, status: product.min != null && onHand < product.min ? "low"
        : product.max != null && onHand > product.max ? "high" : "ok" };
  });
  const deadlines = stock.map(lot => ({
    id: lot.id, productId:lot.product.id, name: lot.product.name, quantity: lot.quantity, unit: lot.product.unit, location: lot.location,
    allocations:allocations.get(lot.id)||[], useDates:useDates.get(lot.id)||[], deadline: lot.deadline, availableOn: lot.availableOn, plannedUsed: used.get(lot.id) || 0, remaining: lot.left,
    label: lot.label || "", expiresOn: lot.expiresOn || "", openedOn: lot.openedOn || "", afterOpeningUntil: lot.afterOpeningUntil || "",
    status: !lot.deadline ? "none" : lot.deadline < today ? "expired" : lot.deadline <= isoAdd(today, 2) ? "soon" : "later"
  })).sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999") || a.availableOn.localeCompare(b.availableOn));
  const shopping = cycles.map(({ lines, ...cycle }) => {
    const rows = [...lines.values()].sort((a, b) => a.name.localeCompare(b.name, "pl"));
    for (const line of rows) {
      const spills = purchases.get(line.productId) || [];
      line.reusedQuantity = amount(spills.filter(lot=>lot.availableOn>=cycle.start && lot.availableOn<=cycle.end).reduce((sum,lot)=>sum+lot.initial-lot.left,0));
      line.remainingPackagesQuantity = amount(spills.filter(lot => lot.availableOn >= cycle.start && lot.availableOn <= cycle.end).reduce((sum, lot) => sum + lot.left, 0));
    }
    return { ...cycle, lines: rows, cost: rows.reduce((sum, line) => sum + (line.cost == null ? 0 : cents(line.cost)), 0) / 100,
      unknownCosts: rows.filter(line => line.priceIncomplete).length };
  });
  const estimatedPurchases = shopping.reduce((sum, cycle) => sum + cents(cycle.cost), 0) / 100;
  const spend = (budgetActual + receiptExpenses) / 100;
  const priceHistory = registry.receipts.flatMap(receipt => receipt.lines.filter(line => line.quantity > 0).map(line => ({
    date: receipt.date, shop: receipt.shop, name: line.name, productId: line.productId, unit: line.unit,
    quantity: line.quantity, total: line.total, perUnit: line.total / line.quantity * (line.unit === "szt." ? 1 : 1000)
  }))).sort((a, b) => b.date.localeCompare(a.date));
  const ingredientBalance = [...balances.values()].sort((a, b) => a.name.localeCompare(b.name, "pl"));
  return { week, today, historical, firstActiveDate, daily, warnings, shopping, inventory, deadlines, priceHistory, ingredientBalance, shortages, settledIngredients,
    budget: { limit: state.budget, legacy: budgetActual / 100, receiptExpenses: receiptExpenses / 100, receiptGross: receiptGross / 100,
      actual: spend, estimatedPurchases, remaining: (cents(state.budget) - cents(spend)) / 100,
      missingManualPrices: state.items.filter(item => item.bought && item.price == null).length,
      unknownCosts: shopping.reduce((sum, cycle) => sum + cycle.unknownCosts, 0) } };
}

export function analyzeAcrossWeeks(week, state, registry, builtIns, today, calendar) {
  const planByWeek = new Map(calendar.map(entry => [entry.week, entry.state]));
  planByWeek.set(week,state);
  const remaining = registry.stocks.map(lot => ({...lot}));
  const allocations = new Map();
  let selected;
  for (const [date, plan] of [...planByWeek].sort(([a],[b]) => a.localeCompare(b))) {
    const result = analyze(date,plan,{...registry,stocks:remaining},builtIns,today);
    if(date===week) selected=result;
    for(const entry of result.deadlines) {
      if(!entry.allocations.length) continue;
      allocations.set(entry.id,[...(allocations.get(entry.id)||[]),...entry.allocations]);
    }
    const used=new Map(result.deadlines.map(lot=>[lot.id,lot.remaining]));
    for(const lot of remaining) if(used.has(lot.id)) lot.quantity=used.get(lot.id);
  }
  if ([...planByWeek.keys()].some(date=>date<week && isoAdd(date,6)>=today)) {
    const physical=analyze(week,{...state,days:{}},registry,builtIns,today);
    const selectedLots=new Map(selected.deadlines.map(row=>[row.id,row]));
    selected.deadlines=physical.deadlines.map(row=>({
      ...row,...selectedLots.get(row.id),quantity:row.quantity
    }));
    const counts=new Map(physical.inventory.map(row=>[row.productId,row]));
    selected.inventory=selected.inventory.map(row=>({...row,onHand:counts.get(row.productId).onHand,status:counts.get(row.productId).status}));
  }
  selected.reservations=registry.stocks.map(lot=>{
    const entries=allocations.get(lot.id)||[];
    return {id:lot.id,allocations:entries,free:amount(lot.quantity-entries.reduce((sum,row)=>sum+row.quantity,0))};
  });
  return selected;
}

export function availableForMeal(reservation,day,slot) {
  return reservation ? amount(reservation.free+reservation.allocations
    .filter(row=>row.day===day && row.slot===slot).reduce((sum,row)=>sum+row.quantity,0)) : 0;
}

export function normalizeBarcode(input) {
  if(typeof input!=="string") return null;
  const code=input.trim();
  if(!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(code)) return null;
  const digits=code.padStart(14,"0");
  if(/^0+$/.test(digits)) return null;
  const sum=[...digits].reduce((total,digit,index)=>total+Number(digit)*(index%2===0?3:1),0);
  return sum%10===0 ? digits : null;
}

export const dashboardWidgets = {
  today:"Posiłki dnia",
  plan:"Plan posiłków",
  deadlines:"Terminy partii",
  shopping:"Najbliższy cykl zakupów",
  warnings:"Reguły planowania",
  budget:"Budżet tygodnia",
  nutrition:"Wartości odżywcze",
  restock:"Produkty poniżej MIN",
  reserved:"Rezerwacje składników", hydration:"Nawodnienie"
};

export function dashboardLayout(profile) {
  const saved=profile.dashboardLayout || [];
  const selected=new Set(saved.map(item=>item.key));
  return [...saved,...Object.keys(dashboardWidgets).filter(key=>!selected.has(key)).map(key=>({key,visible:true}))];
}

export function recipeTimeMeta(recipe) {
  return Object.fromEntries(["minutes","activeMinutes","morningMinutes","eveningInstructions"]
    .filter(key=>recipe[key]!=null).map(key=>[key,recipe[key]]));
}

const mealRecipeId = meal => meal.customRecipeId || meal.recipe;

export function prepMealSnapshot(meal) {
  const meta=meal.meta ?? {};
  return JSON.stringify([mealRecipeId(meal),meal.ingredients ?? null,meal.recipeSteps ?? null,
    meta.portions ?? 1,meta.eveningInstructions ?? null,meta.prepDependencies ?? null,
    meta.minutes ?? null,meta.activeMinutes ?? null,meta.morningMinutes ?? null]);
}

export function prepPortionBalance(task) {
  const assigned=task.targets?.length ? task.targets.reduce((sum,target)=>sum+target.portions,0) :
    task.plannedMeal ? task.portions : 0;
  const consumed=task.consumedPortions ?? 0;
  return {total:task.portions,assigned,consumed,free:task.status==="used" ? 0 : Math.max(0,task.portions-assigned-consumed)};
}

function prepIngredientRows(recipe, targets, plan, week, built, registry, batches, credited) {
  const rows=new Map();
  const keyFor=(name,unit)=>matchProduct(registry.products,name,unit)?.id ?? nameKey(name)+"|"+unit;
  for (const raw of recipe.ingredients) {
    const [name,quantity,unit]=mcpIngredient(raw), key=keyFor(name,unit);
    const row=rows.get(key) ?? {name,unit,full:0,covered:0,additional:0,perBatch:0};
    row.perBatch+=quantity;
    rows.set(key,row);
  }
  for (const row of rows.values()) row.full=amount(row.perBatch*batches);
  const deductions=[];
  for (const target of targets) {
    const [date,slot]=[target.meal.slice(0,10),target.meal.at(-1)];
    const day=Math.round((Date.parse(date)-Date.parse(week))/86400000);
    const meal=plan.days[day][slot];
    const raw=meal.ingredients ?? built.find(recipe=>recipe.id===meal.recipe)?.ingredients ?? [];
    const amounts=new Map();
    for (const item of raw) {
      const [name,q,unit]=mcpIngredient(item), key=keyFor(name,unit);
      amounts.set(key,(amounts.get(key) ?? 0)+q);
    }
    for (const [key,row] of rows) {
      const creditKey=target.meal+"|"+key;
      const wanted=amount(row.perBatch*target.portions/recipe.servings);
      if ((amounts.get(key) ?? 0)-(credited.get(creditKey) ?? 0)+0.001<wanted) return null;
      deductions.push([creditKey,wanted]);
      row.covered+=wanted;
    }
  }
  for (const [key,q] of deductions) credited.set(key,(credited.get(key) ?? 0)+q);
  return [...rows.values()].map(({perBatch,...row})=>({...row,covered:amount(row.covered),
    additional:amount(Math.max(0,row.full-row.covered))}));
}

function prepAvailable(task, date, portions) {
  return task.useOn===date && task.prepOn===isoAdd(date,-1) &&
    (task.deadline ?? task.useOn)>=date && task.portions-(task.consumedPortions ?? 0)>=portions &&
    ["ready","planned"].includes(task.status);
}

export function previewMealPrep(week, plan, registry, built, today) {
  const groups = new Map(), conflicts = [];
  const recipes = new Map([...built,...(registry.recipes ?? [])].map(recipe=>[recipe.id,recipe]));
  for (const [day, entries] of Object.entries(plan.days)) {
    const date=isoAdd(week,Number(day));
    if (date<today) continue;
    for (const [slot, meal] of Object.entries(entries)) {
      const key=date+"-"+slot, id=mealRecipeId(meal);
      if (meal.skipped || registry.cooks?.some(row=>row.id===key) || mealConsumption(registry,date,slot,meal)) continue;
      const base=built.find(recipe=>recipe.id===meal.recipe);
      const timing=mealMorningTime(meal,base,registry,date,slot,today,entries);
      const dependencies=meal.meta?.prepDependencies ?? base?.prepDependencies ?? [];
      if (!timing.evening_prep_required && !dependencies.length) continue;
      if (!id || (timing.time_source==="legacy_recipe_estimate" && timing.evening_prep_status!=="ready")) {
        conflicts.push({key,name:meal.name,reason:"Potwierdź recepturę i zapisz plan z bieżącymi instrukcjami."});
        continue;
      }
      const requirements=dependencies.length ? dependencies : [{recipeId:id,portions:1}];
      for (const dependency of requirements) {
        const shared=dependencies.length>0;
        const recipe=recipes.get(dependency.recipeId);
        if (!recipe || recipe.addedAlcohol || recipe.ingredients.some(value=>!ingredientAllowed(registry,
          Array.isArray(value)?{name:value[0],unit:value[2]}:value))) {
          conflicts.push({key,name:meal.name,reason:"Receptura przygotowania jest niedostępna lub wykluczona."});
          continue;
        }
        if ((shared ? recipe.minutes : timing.total_minutes)==null) {
          conflicts.push({key,name:meal.name,reason:"Brak czasu przygotowania."});
          continue;
        }
        const generationKey=shared ? "batch:"+date+":"+recipe.id : "meal:"+key+":"+id;
        const group=groups.get(generationKey) ?? {generationKey,recipeId:recipe.id,
          name:shared?recipe.name:meal.name, prepOn:isoAdd(date,-1),useOn:date,deadline:date,
          minutes:shared?recipe.minutes:timing.total_minutes,
          activeMinutes:shared?recipe.activeMinutes ?? null:timing.active_minutes,
          instructions:shared?recipe.steps.join("\n").slice(0,12000):timing.evening_instructions,
          batchSnapshot:JSON.stringify([recipe.id,recipe.servings,recipe.ingredients,recipe.steps]),
          location:"fridge",origin:"generated",status:"planned", targets:[], yield:shared?recipe.servings ?? 1:1,
          ...(!shared?{plannedMeal:key}:{})};
        group.targets.push({meal:key,recipeId:id,snapshot:prepMealSnapshot(meal),portions:dependency.portions*(meal.meta?.portions ?? 1)});
        groups.set(generationKey,group);
      }
    }
  }
  const proposals=[], reusable=[], obsolete=[];
  const claimed=new Set(), credited=new Map();
  for (const group of groups.values()) {
    const {yield:batchYield,...task}=group;
    const required=task.targets.reduce((sum,target)=>sum+target.portions,0);
    const batches=Math.ceil(required/batchYield);
    task.portions=batches*batchYield;
    if (!task.plannedMeal) {
      task.minutes*=batches;
      if (task.activeMinutes!=null) task.activeMinutes*=batches;
    }
    const balance=task.plannedMeal ? [] : prepIngredientRows(recipes.get(task.recipeId),task.targets,plan,week,built,registry,batches,credited);
    if (!balance) {
      conflicts.push({key:task.generationKey,name:task.name,reason:"Nie można rozliczyć składników półproduktu w gramaturach posiłków."});
      continue;
    }
    task.batchIngredients=balance;
    const prior=registry.prep.find(row=>row.generationKey===task.generationKey && row.status!=="used");
    const compatible=registry.prep.find(row=>!claimed.has(row.id) && row.recipeId===task.recipeId &&
      prepAvailable(row,task.useOn,required) &&
      (row.generationKey ? row.generationKey===task.generationKey &&
        JSON.stringify(row.targets)===JSON.stringify(task.targets) && row.instructions===task.instructions &&
        row.minutes===task.minutes && row.activeMinutes===task.activeMinutes :
        task.plannedMeal && row.plannedMeal===task.plannedMeal));
    if (compatible) {
      claimed.add(compatible.id);
      reusable.push({id:compatible.id,name:compatible.name,status:compatible.status,required,available:compatible.portions});
      continue;
    }
    if (required>0 && task.targets.some(target=>target.portions>150)) {
      conflicts.push({key:task.generationKey,name:task.name,reason:"Przydział przekracza limit rejestru."});
      continue;
    }
    if (prior?.status==="ready" && prior.batchSnapshot===task.batchSnapshot &&
      prepAvailable(prior,task.useOn,required) &&
      task.targets.every(target=>!prior.targets?.some(old=>old.meal===target.meal && old.snapshot!==target.snapshot))) {
      proposals.push({key:task.generationKey,id:prior.id,required,
        surplus:prior.portions-(prior.consumedPortions ?? 0)-required,batches,
        task:{...prior,targets:task.targets},reallocate:true});
      continue;
    }
    if (task.prepOn<today || task.portions>150 || task.minutes>1000 || task.activeMinutes>1000 || (prior && prior.status==="ready")) {
      conflicts.push({key:task.generationKey,name:task.name,reason:prior?.status==="ready" ?
        "Sprawdź istniejącą gotową partię." : task.prepOn<today ?
        "Termin przygotowania minął. Wybierz inny termin posiłku." : "Partia przekracza limit rejestru."});
      continue;
    }
    proposals.push({key:task.generationKey, id:prior?.id ?? null, required,
      surplus:task.portions-required, batches, task});
  }
  for (const task of registry.prep) {
    if (task.origin==="generated" && task.useOn>=week && task.useOn<=isoAdd(week,6) &&
      task.status!=="used" && !groups.has(task.generationKey))
      obsolete.push({id:task.id,name:task.name,status:task.status,portions:task.portions});
  }
  return {proposals,reusable,obsolete,conflicts,
    storage_confirmation_required:proposals.length>0};
}

export function mealMorningTime(meal, base, registry, date, slot, today, siblings = {}) {
  const meta = meal.meta ?? {};
  const current = !meal.recipeSteps && meal.customRecipeId &&
    registry.recipes?.find(recipe=>recipe.id===meal.customRecipeId);
  const legacy = current && meta.minutes===current.minutes &&
    legacyRecipeMatch({...meal, customRecipeId:undefined}, [], [current]);
  const timing = {...recipeTimeMeta(base ?? legacy ?? {}), ...meta};
  const total = timing.minutes ?? null;
  const evening = timing.eveningInstructions ?? null;
  const planned = evening ? timing.morningMinutes ?? null : total;
  const portions = meta.portions ?? 1;
  const recipeId = meal.customRecipeId || meal.recipe;
  const sharedRecipe = recipeId && Object.entries(siblings).some(([index, other])=>
    String(index)!==String(slot) && !other.skipped && (other.customRecipeId || other.recipe)===recipeId);
  const key=date+"-"+slot;
  const dependencies=meta.prepDependencies ?? base?.prepDependencies ?? [];
  const requirements=dependencies.length ? dependencies : [{recipeId,portions:1}];
  const tasks=evening ? requirements.map(requirement=>(registry.prep ?? [])
    .filter(task=>prepAvailable(task,date,requirement.portions*portions) &&
      (task.targets ? task.recipeId===requirement.recipeId && (dependencies.length || task.instructions===evening) && task.targets.some(target=>
        target.meal===key && target.recipeId===recipeId && (!target.snapshot || target.snapshot===prepMealSnapshot(meal)) && target.portions>=requirement.portions*portions) :
        !dependencies.length && (task.plannedMeal ? task.plannedMeal===key && (!task.recipeId || task.recipeId===recipeId) :
          recipeId && !sharedRecipe && task.recipeId===recipeId)))
    .sort((a,b)=>Number(b.status==="ready")-Number(a.status==="ready"))[0]) : [];
  const task=tasks.every(Boolean) && tasks.length ? {status:tasks.every(row=>row.status==="ready")?"ready":"planned"} : null;
  const status = !evening ? "not_required" : task?.status==="ready" ? "ready" :
    today>=date ? "unconfirmed" : task?.status==="planned" ? "planned" : "unlinked";
  const effective = status==="ready" ? planned ?? total : total;
  return {total_minutes:total, active_minutes:timing.activeMinutes ?? null,
    morning_minutes:planned, planned_morning_minutes:planned, effective_morning_minutes:effective,
    evening_prep_required:Boolean(evening), evening_instructions:evening, evening_prep_status:status,
    morning_time_unknown:effective===null || planned===null,
    time_source:legacy ? "legacy_recipe_estimate" : base && meta.minutes==null ? "built" : total===null ? "unknown" : "snapshot"};
}

export function customRecipeMeal(recipe, products, portions) {
  return {
    recipe: "", customRecipeId: recipe.id, name: recipe.name,
    ingredients: recipe.ingredients.map(({name, quantity, unit}) => [name, amount(quantity * portions / recipe.servings), unit]),
    recipeSteps: recipe.steps, ...(recipe.stepTips ? {recipeStepTips: recipe.stepTips} : {}),
    meta: {portions, ...recipeTimeMeta(recipe), ...(recipe.prepDependencies?.length ? {prepDependencies:recipe.prepDependencies} : {}), portable: recipe.portable,
      nutrition: completeRecipeNutrition(recipe, products, portions)}
  };
}

export function legacyRecipeMatch(meal, built, custom) {
  if (meal.manual || meal.recipe || meal.customRecipeId || !meal.ingredients?.length) return null;
  const portions = meal.meta?.portions ?? 1;
  const fingerprint = ingredients => JSON.stringify(ingredients.map(([name, quantity, unit]) =>
    JSON.stringify([nameKey(name), quantity, unit])).sort());
  const expected = fingerprint(meal.ingredients);
  const matches = [...custom, ...built].filter(recipe => recipe.ingredients?.length && nameKey(recipe.name) === nameKey(meal.name) &&
    fingerprint(recipe.ingredients.map(value => Array.isArray(value) ?
      [value[0], amount(value[1] * portions), value[2]] :
      [value.name, amount(value.quantity * portions / recipe.servings), value.unit])) === expected);
  return matches.length === 1 ? matches[0] : null;
}

export function recipeForMeal(meal, built, custom) {
  if (!meal) return null;
  if (meal.recipe) return built.find(recipe => recipe.id === meal.recipe) || null;
  if (!meal.customRecipeId) return legacyRecipeMatch(meal, built, custom);
  const current = custom.find(recipe => recipe.id === meal.customRecipeId);
  if (!meal.recipeSteps) return current || null;
  return {id: meal.customRecipeId, name: meal.name, photo: current?.photo,
    ingredients: meal.ingredients, servings: meal.meta?.portions ?? 1, minutes: meal.meta?.minutes,
    steps: meal.recipeSteps, stepTips: meal.recipeStepTips};
}

export function remainingTimerSeconds(end, now=Date.now()) {
  return Math.max(0,Math.ceil((end-now)/1000));
}

export const noticeKinds = {
  deadlines:"Terminy zapasów", shopping:"Zakupy", prep:"Meal prep",
  budget:"Budżet", restock:"Zapasy poniżej MIN", plan:"Konflikty planu", hydration:"Nawodnienie"
};

export function plannerNotices(analysis,registry,today) {
  const muted=new Set(registry.profile.noticeMuted || []);
  const notices=[];
  const add=(kind,key,title,detail,route)=>{
    if(!muted.has(kind)) notices.push({kind,id:kind+":"+key,title,detail,route});
  };
  for(const lot of analysis.deadlines) if(lot.status==="expired" || lot.status==="soon")
    add("deadlines",lot.id+":"+lot.deadline+":"+lot.status,lot.name,
      (lot.status==="expired"?"Termin minął · ":"Termin · ")+lot.deadline,"zapasy");
  for(const cycle of analysis.shopping) if(cycle.lines.length && cycle.prepareOn<=today && cycle.end>=today) {
    const active=cycle.start<=today;
    add("shopping",cycle.start+":"+active,active?"Zaplanowane zakupy":"Przygotuj listę zakupów",
      cycle.start+" – "+cycle.end,"zakupy");
  }
  for(const task of registry.prep) {
    if(task.status==="planned" && task.prepOn<=today && task.useOn>=today)
      add("prep",task.id+":"+task.prepOn,task.name,"Przygotowanie · "+task.prepOn,"prep");
    if(task.status==="ready" && task.useOn===today)
      add("prep",task.id+":"+task.useOn+":use",task.name,"Porcje zaplanowane dziś · "+task.portions,"prep");
  }
  if(analysis.budget.actual+analysis.budget.estimatedPurchases>analysis.budget.limit)
    add("budget",analysis.week,"Przekroczenie budżetu tygodnia","Limit "+analysis.budget.limit+" PLN","budzet");
  for(const product of analysis.inventory) if(product.status==="low")
    add("restock",product.productId,product.name,"Stan poniżej MIN","zapasy");
  for(const issue of analysis.warnings) if(issue.day>=today && ["portable","morning","alcohol","unit"].includes(issue.code))
    add("plan",issue.day+":"+issue.code,issue.text,issue.day,"plan");
  return [...new Map(notices.map(item=>[item.id,item])).values()];
}

export const wasteReasons = {
  expired:"Przeterminowanie", spoiled:"Zepsucie", storage:"Niewłaściwe przechowywanie",
  surplus:"Nadmierny zakup", leftovers:"Niewykorzystana porcja", changed:"Zmiana planów", other:"Inne"
};

export function summarizeWaste(entries,week) {
  const end=isoAdd(week,6);
  const items=entries.filter(item=>item.date>=week && item.date<=end).sort((a,b)=>b.date.localeCompare(a.date));
  const reasons={};
  let cost=0, unknownCost=0;
  for(const item of items) {
    reasons[item.reason]=(reasons[item.reason] || 0)+1;
    if(item.cost==null) unknownCost++;
    else cost+=cents(item.cost);
  }
  return {items,reasons,cost:cost/100,unknownCost};
}

export function searchTerms(value) {
  return String(value ?? "").toLocaleLowerCase("pl").replace(/ł/g,"l")
    .normalize("NFD").replace(/\p{M}/gu,"").trim().split(/\s+/).filter(Boolean);
}

export function matchesSearch(terms,...fields) {
  const searchable=searchTerms(fields.filter(Boolean).join(" ")).join(" ");
  return terms.length>0 && terms.every(term=>searchable.includes(term));
}

export function mealConsumption(registry,date,slot,entry) {
  if (!entry) return null;
  const snapshot = JSON.stringify(entry);
  const {customRecipeId, ...withoutLink} = entry;
  const legacy = customRecipeId && !entry.recipeSteps ? JSON.stringify(withoutLink) : null;
  return registry.mealConsumption?.find(row=>row.id===date+"-"+slot && (row.meal===snapshot || row.meal===legacy)) || null;
}

export function consumedNutrition(week,plan,registry) {
  const keys=["kcal","protein","fat","carbs","fiber"];
  const days=Array.from({length:7},(_,offset)=>{
    const date=isoAdd(week,offset);
    const entries=[];
    for(const [slot,meal] of Object.entries(plan.days[offset] || {})) {
      const eaten=mealConsumption(registry,date,slot,meal);
      if(!eaten) continue;
      const source=meal.meta?.nutrition;
      const nutrition=source && keys.every(key=>Number.isFinite(source[key]))
        ? Object.fromEntries(keys.map(key=>[key,source[key]*eaten.portions/(meal.meta.portions || 1)]))
        : null;
      entries.push({slot:Number(slot),portions:eaten.portions,nutrition});
    }
    const known=entries.filter(item=>item.nutrition);
    return {date,recorded_meals:entries.length,meals_with_nutrition:known.length,
      subtotal:known.length?Object.fromEntries(keys.map(key=>[key,amount(known.reduce((sum,item)=>sum+item.nutrition[key],0))])):null};
  });
  return {week,days};
}

export function mealLocked(registry,date,slot) {
  return registry.mealLocks?.some(lock=>lock.id===date+"-"+slot) ?? false;
}

export function receiptLineCents(lines) {
  return lines.reduce((sum,line)=>sum+cents(line.total),0);
}

export function similarReceipt(receipts,receipt) {
  const fingerprint=lines=>JSON.stringify(lines.map(line=>JSON.stringify([
    nameKey(line.name),line.unit,amount(line.quantity),cents(line.total)
  ])).sort());
  const key=fingerprint(receipt.lines);
  return receipts.some(other=>other.id!==receipt.id && other.date===receipt.date &&
    nameKey(other.shop)===nameKey(receipt.shop) &&
    (!nameKey(other.number || "") || !nameKey(receipt.number || "")) && fingerprint(other.lines)===key);
}

export const menuPriorities={
  cost:"Koszt zakupów", time:"Czas przygotowania", stock:"Wykorzystanie zapasów", weighted:"Własne wagi"
};

export function comparePlanAnalysis(before,after,registry) {
  function flattenPurchases(analysis) {
    return new Map(analysis.shopping.flatMap(cycle=>cycle.lines.map(line=>[
      JSON.stringify([cycle.start,line.productId || nameKey(line.name),line.unit]),
      {cycle:cycle.start,name:line.name,unit:line.unit,quantity:line.purchaseQuantity,cost:line.cost,incomplete:line.priceIncomplete}
    ])));
  }
  function flattenReservations(analysis) {
    const lots=new Map(registry.stocks.map(lot=>[lot.id,lot]));
    const products=new Map(registry.products.map(product=>[product.id,product]));
    const rows=new Map();
    for(const lot of analysis.reservations) {
      const inventory=lots.get(lot.id);
      const product=products.get(inventory?.productId);
      if(!product) continue;
      for(const allocation of lot.allocations) {
        const key=JSON.stringify([lot.id,allocation.day,allocation.slot]);
        const quantity=amount((rows.get(key)?.quantity || 0)+allocation.quantity);
        rows.set(key,{lot_id:lot.id,label:inventory.label || "",name:product.name,unit:product.unit,date:allocation.day,
          slot:allocation.slot,quantity});
      }
    }
    return rows;
  }
  function differences(previous,next,includeCost=false) {
    return [...new Set([...previous.keys(),...next.keys()])].flatMap(key=>{
      const left=previous.get(key),right=next.get(key);
      const {quantity,cost,incomplete,...identity}=right || left;
      const from=left?.quantity ?? 0,to=right?.quantity ?? 0;
      const oldCost=left ? left.cost : 0,newCost=right ? right.cost : 0;
      const oldIncomplete=Boolean(left?.incomplete),newIncomplete=Boolean(right?.incomplete);
      if(from===to && (!includeCost || (oldCost===newCost && oldIncomplete===newIncomplete))) return [];
      return [{...identity,before:from,after:to,...(includeCost?{before_cost:oldCost,after_cost:newCost,
        before_incomplete:oldIncomplete,after_incomplete:newIncomplete}:{})}];
    });
  }
  return {
    shopping:differences(flattenPurchases(before),flattenPurchases(after),true),
    reservations:differences(flattenReservations(before),flattenReservations(after)),
    budget:{before:before.budget.estimatedPurchases,after:after.budget.estimatedPurchases,
      incomplete:Boolean(before.budget.unknownCosts || after.budget.unknownCosts)}
  };
}

export function compareShopPrices(product,receipts,today) {
  const aliases=new Set([product.name,...(product.aliases || [])].map(nameKey));
  const shops=new Map();
  for(const receipt of receipts) {
    if(receipt.date>today) continue;
    const matched=receipt.lines.filter(line=>line.quantity>0 && line.unit===product.unit &&
      (line.productId ? line.productId===product.id : aliases.has(nameKey(line.name))));
    if(!matched.length) continue;
    const key=nameKey(receipt.shop);
    let shop=shops.get(key);
    if(shop && shop.date>receipt.date) continue;
    if(!shop || shop.date<receipt.date) {
      shop={shop:receipt.shop,date:receipt.date,quantity:0,totalCents:0};
      shops.set(key,shop);
    }
    for(const line of matched) {
      shop.quantity+=line.quantity;
      shop.totalCents+=cents(line.total);
    }
  }
  const unit=product.unit==="g"?"kg":product.unit==="ml"?"l":"szt.";
  return [...shops.values()].map(({shop,date,totalCents,quantity})=>({
    shop,date,unit,price:amount(totalCents/100/quantity*(unit==="szt."?1:1000))
  })).sort((a,b)=>a.price-b.price || b.date.localeCompare(a.date) || a.shop.localeCompare(b.shop,"pl"));
}

export function cookingCostSummary(record) {
  const costs=record.costs || [];
  const known=costs.filter(row=>row.costCents!=null);
  const knownCost=known.reduce((sum,row)=>sum+row.costCents,0);
  return {known_cost:known.length?knownCost/100:null,unknown_lots:record.costs
    ? costs.length-known.length : new Set(record.lots.map(row=>row.id)).size};
}

export function monthlyBudget(month,weeks,data) {
  const within=date=>date.slice(0,7)===month;
  const manual=weeks.filter(row=>within(row.week)).flatMap(row=>row.state.items).filter(item=>item.bought);
  const receipts=data.receipts.filter(row=>within(row.date) && !row.alreadyCounted);
  const cooked=(data.cooks||[]).filter(row=>within(row.id)).map(cookingCostSummary);
  const waste=(data.waste||[]).filter(row=>within(row.date));
  const manualCents=manual.reduce((sum,row)=>sum+cents(row.price ?? 0),0);
  const receiptCents=receipts.reduce((sum,row)=>sum+receiptLineCents(row.lines),0);
  const knownCooking=cooked.filter(row=>row.known_cost!=null);
  const knownWaste=waste.filter(row=>row.cost!=null);
  return {month,spent:(manualCents+receiptCents)/100,manual:manualCents/100,receipts:receiptCents/100,
    unpriced_purchases:manual.filter(row=>row.price==null).length,
    cooking:knownCooking.length?knownCooking.reduce((sum,row)=>sum+cents(row.known_cost),0)/100:null,
    unpriced_lots:cooked.reduce((sum,row)=>sum+row.unknown_lots,0),
    waste:knownWaste.length?knownWaste.reduce((sum,row)=>sum+cents(row.cost),0)/100:null,
    unpriced_losses:waste.length-knownWaste.length};
}

export function estimateRecipeNutrition(recipe,products,portions=recipe.servings || 1) {
  const keys=["kcal","protein","fat","carbs","fiber"];
  if(recipe.nutrition) return {source:"manual",missing:[],total:Object.fromEntries(keys.map(key=>[key,amount(recipe.nutrition[key]*portions)]))};
  const subtotal=Object.fromEntries(keys.map(key=>[key,0]));
  const missing=[];
  let covered=0;
  for(const raw of recipe.ingredients) {
    const [name,quantity,unit]=Array.isArray(raw)?raw:[raw.name,raw.quantity,raw.unit];
    const product=matchProduct(products,name,unit);
    if(!product?.nutrition) {missing.push({name,unit});continue;}
    covered++;
    const scale=quantity/(unit==="szt."?1:100)*portions/(recipe.servings || 1);
    for(const key of keys) subtotal[key]+=product.nutrition[key]*scale;
  }
  return {source:"catalog",missing,total:covered?Object.fromEntries(keys.map(key=>[key,amount(subtotal[key])])):null};
}

export function completeRecipeNutrition(recipe,products,portions) {
  const report=estimateRecipeNutrition(recipe,products,portions);
  return report.missing.length || !report.total || Object.values(report.total).some(value=>value>200000)?null:report.total;
}

export function menuWeightScores(candidates,weights) {
  const criteria={
    cost:row=>row.estimatedPurchases,
    time:row=>row.recipe.minutes,
    stock:row=>-row.stockProductsUsed,
    variety:row=>row.repeats,
    leftovers:row=>row.freshRemainder
  };
  const costs=Math.min(...candidates.map(row=>row.unknownCosts));
  const bounds=Object.fromEntries(Object.entries(criteria).map(([key,get])=>{
    const values=candidates.filter(row=>key!=="cost" || row.unknownCosts===costs).map(get);
    return [key,[Math.min(...values),Math.max(...values)]];
  }));
  return candidates.map(row=>Object.entries(criteria).reduce((sum,[key,get])=>{
    if(key==="cost" && row.unknownCosts>costs) return sum+weights.cost;
    const [min,max]=bounds[key];
    return sum+(weights[key] ?? 0)*(max>min?(get(row)-min)/(max-min):0);
  },0));
}

export const defaultMenuWeights={cost:40,time:20,stock:20,variety:10,leftovers:10};
export const menuWeightLabels={cost:"Koszt zakupów",time:"Czas przygotowania",stock:"Wykorzystanie zapasów",
  variety:"Różnorodność dań",leftovers:"Mniej resztek świeżych produktów"};

export function ingredientAllowed(data, { name }) {
  const alcoholName = /(?:^|[^\p{L}])(?:wino|wina|winem|winie|piwo|piwa|piwem|wódk[ąaię]|rum(?:u|em)?|likier(?:u|em)?|whisk(?:y|ey)|koniak(?:u|iem)?|brandy|tequil[aiąę]|cydr(?:u|em)?|prosecco|sherry|marsala|sake|mirin|spirytus(?:u|em)?|szampan(?:a|em)?|gin(?:u|em)?)(?=$|[^\p{L}])/iu;
  if (alcoholName.test(name)) return false;
  return !data.products.some(item => item.addedAlcohol &&
    [item.name, ...item.aliases].some(alias => nameKey(alias) === nameKey(name)));
}

export function recipePreference(profile, recipe, source) {
  return profile.recipePreferences?.find(row=>row.key===source+":"+recipe.id)?.value;
}

export function mealSafetyIssues(data, meal, recipe) {
  const issues=[];
  const recipeId=meal.recipe || meal.customRecipeId;
  if (recipeId && recipePreference(data.profile,{id:recipeId},meal.recipe?"built":"custom")==="exclude")
    issues.push({code:"recipe_excluded",message:"Przepis jest wykluczony w profilu."});
  const ingredients=meal.ingredients ?? recipe?.ingredients ?? [];
  if (recipe?.addedAlcohol || ingredients.some(raw=>!ingredientAllowed(data,{name:mcpIngredient(raw)[0]})))
    issues.push({code:"added_alcohol",message:"Posiłek zawiera składnik z dodanym alkoholem."});
  return issues;
}

export function availableLeftover(task, day) {
  return Boolean(task && task.status==="ready" && task.location==="fridge" && prepPortionBalance(task).free>0 &&
    (task.origin==="generated" ? task.useOn<=day : task.useOn===day) && task.prepOn<=day && task.deadline && task.deadline>=day);
}

export function cookFromStock(registry, built, day, reservations) {
  const allocations = new Map(reservations.map(row=>[row.id,row]));
  const recipes = [...built.map(recipe=>({recipe,source:"built"})),
    ...registry.recipes.map(recipe=>({recipe,source:"custom"}))];
  const candidates = recipes.flatMap(({recipe,source})=>{
    if (recipe.addedAlcohol || recipePreference(registry.profile,recipe,source)==="exclude") return [];
    const needs = new Map();
    for (const raw of recipe.ingredients) {
      const [name, quantity, unit] = Array.isArray(raw) ? raw : [raw.name,raw.quantity,raw.unit];
      const key = nameKey(name)+"|"+unit;
      const product = matchProduct(registry.products,name,unit);
      if (!ingredientAllowed(registry,{name})) return [];
      const need = needs.get(product?.id ?? key) ?? {name,unit,product,quantity:0};
      need.quantity += quantity/(recipe.servings || 1);
      needs.set(product?.id ?? key,need);
    }
    const missing = [];
    let urgent = 0;
    for (const {name,unit,product,quantity} of needs.values()) {
      let remaining = amount(quantity);
      const lots = registry.stocks.flatMap(lot=>{
        if (!product || lot.productId!==product.id || lot.location==="freezer" || lot.availableOn>day) return [];
        const deadline = stockDeadline(lot, product, registry.profile);
        return deadline && deadline<day ? [] : [{lot,deadline}];
      }).sort((a,b)=>(a.deadline || "9999").localeCompare(b.deadline || "9999"));
      for (const {lot,deadline} of lots) {
        const used=Math.min(remaining,Math.max(0,allocations.get(lot.id)?.free ?? lot.quantity));
        if (used && deadline && deadline<=isoAdd(day,1)) urgent++;
        remaining=amount(remaining-used);
        if (!remaining) break;
      }
      if (remaining) missing.push({name,unit,quantity:remaining});
    }
    return [{recipe,source,missing,urgent}];
  });
  const byTime = (a,b)=>(a.recipe.activeMinutes ?? a.recipe.minutes)-(b.recipe.activeMinutes ?? b.recipe.minutes);
  return [
    {label:"Najszybsze", pick:[...candidates].sort((a,b)=>byTime(a,b) || a.missing.length-b.missing.length)[0]},
    {label:"Bez zakupów", pick:candidates.filter(row=>!row.missing.length).sort(byTime)[0]},
    {label:"Zużyj najpierw", pick:candidates.filter(row=>row.urgent).sort((a,b)=>b.urgent-a.urgent || a.missing.length-b.missing.length || byTime(a,b))[0]}
  ];
}

export const purchaseUnits = ["g", "kg", "ml", "l", "szt.", "opk."];
const unitsPerThousand = {kg:"g", l:"ml"};

export function purchaseProduct(products, name) {
  const key=nameKey(name);
  const exact=products.filter(product=>[product.name,...(product.aliases ?? [])].some(alias=>nameKey(alias)===key));
  if (exact.length===1) {
    const product=exact[0];
    const eggs=[product.name,...(product.aliases ?? [])].some(alias=>/^(jaja|jajka|jajko)( |$)/u.test(nameKey(alias)));
    return eggs && product.unit==="szt." && product.packSize==null && !product.packageVariants?.length
      ? {...product,packSize:10} : product;
  }
  if (exact.length) return undefined;
  if (/^(jaja|jajka|jajko)( |$)/u.test(key)) return {unit:"szt.",packSize:10};
  if (/^(orzechy|orzech)( |$)/u.test(key)) return {unit:"g"};
}

export function packageLabel(size, unit) {
  const count=String(size).replace(".",",");
  return unit==="szt." ? "opk"+count : "opakowanie "+count+" "+unit;
}

export function purchaseDisplayLabel(purchase) {
  return purchase.unit==="opk." ? String(purchase.quantity)+" "+packageLabel(purchase.packageSize,purchase.baseUnit) :
    purchaseLabel(purchase);
}

export function plannedPurchase(line) {
  const orders=(line.packageOrders ?? []).map(order=>order.options[0]).filter(Boolean);
  if (orders.length && orders.every(row=>row.size===orders[0].size)) {
    const purchase={quantity:orders.reduce((sum,row)=>sum+row.count,0),unit:"opk.",
      baseUnit:line.unit,packageSize:orders[0].size};
    if (normalizePurchase(purchase)?.baseQuantity===line.purchaseQuantity) return purchase;
  }
  return {quantity:line.unit==="szt." ? Math.ceil(line.purchaseQuantity) : line.purchaseQuantity,unit:line.unit};
}

export function scannedCatalogPackage(line, product) {
  if (!product || line.unit!=="szt" || line.unitExplicit) return null;
  const options=purchaseOptions(product).filter(([key])=>key.startsWith("opk.:"));
  if (options.length!==1) return null;
  const [,baseUnit,size]=options[0][0].split(":");
  const purchase={quantity:line.quantity,unit:"opk.",baseUnit,packageSize:Number(size)};
  return normalizePurchase(purchase) ? purchase : null;
}

export function purchaseOptions(product) {
  const list = product ? purchaseUnits.filter(unit=>unit===product.unit || unitsPerThousand[unit]===product.unit) :
    purchaseUnits.filter(unit=>unit!=="opk.");
  const sizes=[product?.packSize,...(product?.packageVariants ?? []).map(row=>row.size)]
    .filter(size=>Number.isFinite(size) && size>0);
  return [...list.map(unit=>[unit,unit]),...[...new Set(sizes)].sort((a,b)=>a-b)
    .map(size=>["opk.:"+product.unit+":"+size,packageLabel(size,product.unit)])];
}

export function normalizePurchase({quantity,unit,packageSize,baseUnit}) {
  if (!Number.isFinite(quantity) || quantity<=0 || !purchaseUnits.includes(unit)) return null;
  if (unit==="opk.") {
    if (!Number.isSafeInteger(quantity) || !unitNames.includes(baseUnit) || !Number.isFinite(packageSize) || packageSize<=0) return null;
  } else {
    if (packageSize!=null || baseUnit!=null) return null;
    baseUnit=unitsPerThousand[unit] || unit;
  }
  const baseQuantity=amount(quantity*(packageSize ?? (Object.hasOwn(unitsPerThousand,unit)?1000:1)));
  if (!Number.isFinite(baseQuantity) || baseQuantity<0.001 || baseQuantity>10000000 ||
      (baseUnit==="szt." && !Number.isSafeInteger(baseQuantity))) return null;
  return {baseUnit,baseQuantity};
}

export function readPurchase(item) {
  if (item.purchase) return item.purchase;
  const match=/^\s*(\d+(?:[.,]\d+)?)\s*(kg|g|ml|l|szt\.?)\s*$/i.exec(item.amount ?? "");
  if (!match) return null;
  const purchase={quantity:Number(match[1].replace(",",".")),unit:match[2].toLowerCase().replace(/^szt$/,"szt.")};
  return normalizePurchase(purchase) ? purchase : null;
}

export function purchaseLabel(purchase) {
  const format=value=>String(value).replace(".",",");
  const {quantity,unit,packageSize,baseUnit}=purchase;
  return format(quantity)+" "+unit+(unit==="opk." ? " × "+format(packageSize)+" "+baseUnit : "");
}

export function purchaseNameKey(name) {
  return nameKey(name ?? "").normalize("NFD").replace(/\p{M}/gu,"").replace(/ł/g,"l");
}

export function receiptPurchase(line) {
  if (line.purchase) return line.purchase;
  if (line.packages) {
    const purchase={quantity:line.packages,unit:"opk.",baseUnit:line.unit,packageSize:amount(line.quantity/line.packages)};
    if (normalizePurchase(purchase)?.baseQuantity===line.quantity) return purchase;
  }
  return {quantity:line.quantity,unit:line.unit};
}

// Only counts confirmed on receipts contribute to the weighted average.
export function gramsPerPiece(data, name, productId, excludedReceiptId) {
  const product=productId ? data.products.find(row=>row.id===productId) : purchaseProduct(data.products,name);
  if (product && product.unit!=="g") return null;
  const labels=new Set([name,product?.name,...(product?.aliases ?? [])].filter(Boolean).map(purchaseNameKey));
  let grams=0, pieces=0;
  for (const receipt of data.receipts ?? []) {
    if (excludedReceiptId && receipt.id===excludedReceiptId) continue;
    for (const line of receipt.lines) {
      if (line.unit!=="g" || !(line.quantity>0) || !Number.isSafeInteger(line.pieceCount) || line.pieceCount<1) continue;
      if (line.productId && product?.id ? line.productId!==product.id : !labels.has(purchaseNameKey(line.name))) continue;
      grams+=line.quantity;
      pieces+=line.pieceCount;
    }
  }
  return pieces ? grams/pieces : null;
}

export function weighMealIngredients(data, ingredients, prior) {
  const pieceMeasures=[];
  const converted=ingredients.map(({name,quantity,unit},index)=>{
    if (unit!=="szt." || !Number.isSafeInteger(quantity) || quantity<=0 || quantity>10000) return [name,quantity,unit];
    const saved=prior?.ingredients?.[index];
    const recorded=prior?.meta?.pieceMeasures?.find(row=>row.index===index);
    const average=gramsPerPiece(data,name);
    const grams=recorded?.count===quantity && saved?.[0]===name && saved[2]==="g" ? saved[1] :
      average==null ? null : amount(average*quantity);
    if (!(grams>0)) return [name,quantity,unit];
    pieceMeasures.push({index,count:quantity});
    return [name,grams,"g"];
  });
  return {ingredients:converted,pieceMeasures};
}

export function mealIngredientLabel(meal,index,quantity,unit) {
  const piece=meal.meta?.pieceMeasures?.find(row=>row.index===index);
  const measured=String(quantity).replace(".",",")+" "+unit;
  return piece && unit==="g" ? piece.count+" szt. (szac. "+measured+")" : measured;
}

export function lastProductPurchase(history, receipts, name, product) {
  const keys=new Set([name,product?.name,...(product?.aliases ?? [])].filter(Boolean).map(purchaseNameKey));
  const sources=history.filter(item=>keys.has(purchaseNameKey(item.name))).map(item=>({...item,purchase:readPurchase(item)}));
  for (const receipt of [...receipts].reverse()) {
    for (const line of [...receipt.lines].reverse()) {
      if (!(product?.id && product.id===line.productId) && ![line.name,line.receiptName].some(label=>keys.has(purchaseNameKey(label)))) continue;
      sources.push({name:line.name,date:receipt.date,order:receipt.date,shop:receipt.shop,purchase:receiptPurchase(line),price:line.total});
    }
  }
  // With the same date and no reliable time, prefer the receipt over legacy weekly entries.
  return sources.sort((a,b)=>b.date.localeCompare(a.date) || b.order.localeCompare(a.order) || Number(Boolean(b.shop))-Number(Boolean(a.shop))).at(0);
}

export function scannedPurchaseHint(receipts, shop, line, scanDate) {
  if (!shop) return null;
  const key=purchaseNameKey(line.name);
  const known=[...receipts].reverse().filter(row=>purchaseNameKey(row.shop)===purchaseNameKey(shop) &&
    (!scanDate || row.date<=scanDate)).sort((a,b)=>b.date.localeCompare(a.date))
    .flatMap(row=>[...row.lines].reverse()).find(row=>[row.receiptName,row.name].some(name=>purchaseNameKey(name)===key));
  if (!known) return null;
  const purchase=receiptPurchase(known);
  const mapped=line.unit==="szt" && !line.unitExplicit && purchase.unit==="opk." && Number.isSafeInteger(line.quantity)
    ? {...purchase,quantity:line.quantity} : null;
  return {name:known.name,productId:known.productId, purchase:mapped};
}

export function preparedMealTask(registry, meal, date, slot) {
  const matching=registry.prep.filter(task=>task.origin!=="generated" && task.useOn===date && nameKey(task.name)===nameKey(meal.name));
  return matching.find(task=>task.plannedMeal===date+"-"+slot) ??
    matching.find(task=>!task.plannedMeal && task.status!=="used");
}

export function validateMenu({week, plan, registry, built, analysis, today, scope = {}, mealPrep, conflicts = [], allowPrepared, morningDates = []}) {
  const endOfWeek=isoAdd(week,6), mode=scope.mode ?? "draft";
  const start=scope.start ?? (today>week && today<=endOfWeek ? today : week);
  const end=scope.end ?? (scope.start ? start : endOfWeek);
  const slots=["sniadanie","drugie_sniadanie","obiad","podwieczorek","kolacja"];
  const days=[], issues=[];
  const add=(code,severity,category,message,details={})=>issues.push({code,severity,category,message,
    blocking:severity==="BLOCKER",...details});
  const fields=["kcal","protein","fat","carbs","fiber"];
  const byId=new Map(built.map(row=>[row.id,row]));
  const custom=new Map((registry.recipes ?? []).map(row=>[row.id,row]));
  const prep=new Map((registry.prep ?? []).map(row=>[row.id,row]));
  const counts={required:0,active:0,occupied:0,skipped:0,missing:0,cooked:0,consumed:0,
    ingredients:0,nutrition:0};
  const strict=mode==="complete";
  const historical=end<today;
  function morningForDay(day, report) {
    const meals=day.morning_meals;
    const total=key=>meals.every(row=>row[key]!=null) ? meals.reduce((sum,row)=>sum+row[key],0) : null;
    const morning={planned_minutes:total("planned_morning_minutes"),effective_minutes:total("effective_morning_minutes"),
      limit:registry.profile.morningMinutes,conditional:meals.some(row=>row.evening_prep_required && row.evening_prep_status!=="ready")};
    if (!report) return morning;
    const details={date:day.day,unit:"min",expected:morning.limit};
    if (meals.some(row=>row.morning_time_unknown)) add("unknown_time","WARNING","time","Czas śniadań jest nieustalony.",details);
    if (morning.conditional) add("conditional_morning","WARNING","prep","Czas poranny zależy od przygotowania.",
      {...details,suggested_action:"Sprawdź termin i status przygotowania."});
    const minutes=morning.conditional && day.day>today ? morning.planned_minutes : morning.effective_minutes;
    if (minutes!=null && minutes>morning.limit) add("morning_limit","ERROR","time","Śniadania przekraczają limit poranny.",
      {...details,actual:minutes,blocking:mode!=="prep_only" && day.day>=today});
    return morning;
  }
  for (const [index,day] of analysis.daily.entries()) {
    if (day.day<start || day.day>end || (day.day<today && !scope.start)) {
      if (morningDates.includes(day.day)) morningForDay(day,true);
      continue;
    }
    const entries=plan.days[index] ?? {};
    const expected=scope.slot===undefined ? Array.from({length:registry.profile.mealsPerDay},(_,slot)=>slot) : [scope.slot];
    const assessment={date:day.day,required:mode==="prep_only"?0:expected.length,active:0,nutrition:0,
      missing:[],skipped:[],occupied:[],cooked:[],consumed:[],
      nutrition_fields:Object.fromEntries(fields.map(key=>[key,{known:0,subtotal:null,total:null}]))};
    counts.required+=assessment.required;
    for (const slot of expected) {
      const meal=entries[slot];
      const details={date:day.day,slot,meal:slots[slot],recipe_id:meal?.customRecipeId || meal?.recipe || undefined};
      if (meal) { assessment.occupied.push(slot); counts.occupied++; }
      if (!meal || meal.skipped) {
        if (meal?.skipped) { assessment.skipped.push(slot); counts.skipped++; }
        else { assessment.missing.push(slot); counts.missing++; }
        if (mode!=="prep_only" && day.day>=today && (strict || !meal))
          add(meal?"skipped_meal":"missing_meal",strict?"ERROR":"INFO","coverage",
            meal?"Posiłek pominięty.":"Brakuje posiłku w tym slocie.",
            {...details,expected:1,actual:0,blocking:strict,suggested_action:"Uzupełnij wskazany slot."});
        continue;
      }
      counts.active++; assessment.active++;
      if (registry.cooks?.some(row=>row.id===day.day+"-"+slot)) { counts.cooked++; assessment.cooked.push(slot); }
      if (mealConsumption(registry,day.day,slot,meal)) { counts.consumed++; assessment.consumed.push(slot); }
      const recipe=meal.recipe ? byId.get(meal.recipe) : custom.get(meal.customRecipeId);
      const ingredients=meal.ingredients ?? (meal.recipe ? recipe?.ingredients : null) ?? [];
      const portions=meal.meta?.portions ?? 1;
      const snapshot=meal.recipeSteps?.length && ingredients.length;
      const prepared=meal.meta?.preparedPortion;
      const preparedTask=prep.get(prepared);
      const confirmed=prepared && (allowPrepared===prepared || (preparedTask && preparedTask.prepOn<=day.day &&
        preparedTask.useOn<=day.day && preparedTask.deadline>=day.day &&
        (preparedTask.consumedPortions>0 || !preparedTask.targets?.length)));
      if ((meal.recipe || meal.customRecipeId) && !recipe && !snapshot)
        add("recipe_unavailable","ERROR","ingredients","Brak przepisu i pełnego zapisu receptury.",
          {...details,blocking:strict,suggested_action:"Wybierz istniejącą recepturę."});
      if (prepared && !confirmed)
        add("prepared_portion_unverified","WARNING","prep","Nie można potwierdzić powiązania gotowej porcji.",
          {...details,prep_id:prepared,suggested_action:"Sprawdź przygotowanie w Meal prep."});
      const measures=ingredients.length>0 && ingredients.every(raw=>{
        const [,quantity,unit]=mcpIngredient(raw);
        return Number.isFinite(quantity) && quantity>0 && unitNames.includes(unit);
      });
      const mismatches=ingredients.flatMap(raw=>{
        const [name,quantity,unit]=mcpIngredient(raw);
        if (!unitNames.includes(unit) || matchProduct(registry.products,name,unit)) return [];
        const product=registry.products.find(item=>[item.name,...item.aliases].some(alias=>nameKey(alias)===nameKey(name)));
        return product ? [{product,quantity,unit}] : [];
      });
      for (const {product,quantity,unit} of mismatches)
        add("ingredient_unit_mismatch","ERROR","ingredients","Jednostka składnika jest niezgodna z katalogiem.",
          {...details,product_id:product.id,actual:unit,expected:product.unit,quantity,blocking:strict && !confirmed,
            suggested_action:"Wybierz jednostkę katalogową i przelicz ilość."});
      if (measures && Number.isInteger(portions) && portions>0) {
        if (!mismatches.length) counts.ingredients++;
      }
      else add("ingredients_incomplete",ingredients.length?"ERROR":"WARNING","ingredients",
        ingredients.length?"Nieprawidłowa gramatura, jednostka lub liczba porcji.":"Brak kompletnych danych surowców.",
        {...details,blocking:strict && !confirmed,suggested_action:"Sprawdź składniki, jednostki i porcje."});
      const nutrition=meal.meta?.nutrition;
      const known=fields.filter(key=>Number.isFinite(nutrition?.[key]));
      for (const key of known) {
        const metric=assessment.nutrition_fields[key];
        metric.known++;
        metric.subtotal=amount((metric.subtotal ?? 0)+nutrition[key]);
      }
      if (known.length===fields.length) { counts.nutrition++; assessment.nutrition++; }
      else add("nutrition_incomplete","WARNING","nutrition","Brak pełnego bilansu odżywczego.",
        {...details,expected:fields,actual:known,suggested_action:"Uzupełnij dane receptury lub katalogu."});
      for (const issue of mealSafetyIssues(registry,meal,recipe))
        add(issue.code,"BLOCKER","safety",issue.message,details);
      if (ingredients.some(raw=>{const [name,,unit]=mcpIngredient(raw);return !matchProduct(registry.products,name,unit);}))
        add("product_unverified","WARNING","safety","Nie potwierdzono identyfikacji lub jednostki produktu.",
          {...details,suggested_action:"Sprawdź produkt i jednostkę w katalogu."});
      if (slot===1 && index<5 && registry.profile.portableWeekdays && meal.meta?.portable!==true)
        add("portable_breakfast",meal.meta?.portable===false?"ERROR":"WARNING","time",
          "Sprawdź możliwość zabrania drugiego śniadania.",
          {...details,expected:true,actual:meal.meta?.portable ?? null,blocking:strict && day.day>=today});
    }
    assessment.morning=morningForDay(day, scope.slot===undefined || scope.slot<2 || morningDates.includes(day.day));
    for (const metric of Object.values(assessment.nutrition_fields)) {
      if (assessment.active && metric.known===assessment.active && assessment.active===assessment.required) metric.total=metric.subtotal;
    }
    days.push(assessment);
  }
  for (const conflict of conflicts) add(
    conflict.includes("budżet")?"budget_conflict":conflict.includes("Zablokowany")?"meal_locked":"operation_conflict",
    conflict.includes("budżet")?"ERROR":"BLOCKER","operation",conflict,{blocking:true});
  for (const proposal of mealPrep?.conflicts ?? []) {
    const date=String(proposal.key ?? "").match(/20\d\d-\d\d-\d\d/)?.[0];
    if (date && (date<start || date>end || date<today)) continue;
    add("prep_conflict","ERROR","prep",proposal.reason,{date,blocking:strict,suggested_action:"Sprawdź podgląd Meal prep."});
  }
  const budget=analysis.budget;
  const unknown=budget.unknownCosts+budget.missingManualPrices;
  const over=cents(budget.actual)+cents(budget.estimatedPurchases)>cents(budget.limit);
  if (unknown) add("unknown_prices","WARNING","budget","Część zakupów nie ma znanej ceny.",
    {actual:unknown,suggested_action:"Uzupełnij ceny zakupów i opakowań."});
  if (over) add("budget_limit","ERROR","budget","Znany koszt przekracza limit tygodnia.",
    {actual:amount(budget.actual+budget.estimatedPurchases),expected:budget.limit,unit:"PLN",blocking:mode!=="prep_only"});
  const stockScope=row=>row.day>=start && row.day<=end && (scope.slot===undefined || row.slot===scope.slot);
  const reserves=new Map((analysis.reservations ?? []).map(row=>[row.id,row.allocations]));
  for (const row of analysis.shortages.filter(stockScope)) {
    const {day,slot,prepId,name,unit,required,missing,stockUsed,packageReused,productId}=row;
    const reasons=[];
    const lots=analysis.deadlines.filter(lot=>productId && lot.productId===productId);
    let expired=0, later=0, reserved=0;
    for (const lot of lots) {
      const allocations=reserves.get(lot.id) ?? lot.allocations;
      const usedElsewhere=allocations.filter(entry=>entry.day<day ||
        (entry.day===day && entry.slot!==null && (slot===null || entry.slot<slot)))
        .reduce((sum,entry)=>sum+entry.quantity,0);
      if (lot.availableOn>day) later+=lot.quantity;
      else if (lot.deadline && lot.deadline<day) expired+=Math.max(0,lot.quantity-usedElsewhere);
      else reserved+=usedElsewhere;
    }
    if (expired) reasons.push("expired_lot");
    if (later) reasons.push("stock_not_available_by_date");
    if (reserved) reasons.push("reserved_for_other_meal");
    if (missing) reasons.push("insufficient_free_stock");
    add("purchases_required","WARNING","stock","Zakup wymagany: "+name+".",
      {date:day,slot,prep_id:prepId,product_id:productId,unit,expected:required,actual:stockUsed+packageReused,
        missing_quantity:missing,stock_used:stockUsed,package_reused:packageReused,
        expired_quantity:amount(expired),later_quantity:amount(later),reserved_quantity:amount(reserved),
        reasons,purchase_availability:"unknown",suggested_action:"Sprawdź, czy produkt można kupić przed terminem."});
  }
  for (const row of analysis.settledIngredients.filter(stockScope))
    add("prep_ingredient_settled","INFO","stock","Surowiec rozliczono w partii: "+row.name+".",
      {date:row.day,slot:row.slot,prep_id:row.prepId,product_id:row.productId,actual:row.quantity,unit:row.unit});
  if (analysis.ingredientBalance.some(row=>row.stockUsed>0))
    add("stock_reused","INFO","stock","Plan wykorzystuje istniejące zapasy.");
  const counter=severity=>issues.filter(row=>row.severity===severity).length;
  return {valid:!conflicts.length,complete:counts.required ? counts.active===counts.required : null,
    ingredients_complete:counts.active ? counts.ingredients===counts.active : null,
    nutrition_complete:counts.active ? counts.nutrition===counts.active : null,
    budget_verified:unknown===0,within_budget:over?false:unknown?null:true,
    safety_verified:issues.some(row=>row.category==="safety" && row.blocking) ? false : null,
    preparation_feasible:issues.some(row=>row.code==="prep_conflict" || row.code==="morning_limit")?false:
      issues.some(row=>["conditional_morning","unknown_time"].includes(row.code)) || !counts.active ? null : true,
    ready_to_commit:!historical && !issues.some(row=>row.blocking),
    blockers_count:counter("BLOCKER"),errors_count:counter("ERROR"),warnings_count:counter("WARNING"),info_count:counter("INFO"),
    validation_scope:{mode,start,end,...(scope.slot===undefined?{}:{slot:scope.slot}),historical},counts,days,budget,issues};
}

export function validationChanges(before, after) {
  const key=row=>JSON.stringify([row.code,row.category,row.date,row.slot,row.recipe_id,row.product_id,row.prep_id,row.message]);
  const prior=new Map(before.issues.map(row=>[key(row),row]));
  const afterKeys=new Set(after.issues.map(key));
  const remaining=after.issues.filter(row=>prior.has(key(row)));
  const severity=["INFO","WARNING","ERROR","BLOCKER"];
  const changed=remaining.flatMap(row=>{
    const previous=prior.get(key(row));
    if (row.severity===previous.severity && row.blocking===previous.blocking &&
        JSON.stringify(row.actual)===JSON.stringify(previous.actual) &&
        JSON.stringify(row.expected)===JSON.stringify(previous.expected)) return [];
    const excess=value=>typeof value.actual==="number" && typeof value.expected==="number" ?
      value.actual-value.expected : null;
    const previousExcess=excess(previous), nextExcess=excess(row);
    const worsened=(!previous.blocking && row.blocking) ||
      severity.indexOf(row.severity)>severity.indexOf(previous.severity) ||
      (previousExcess!==null && nextExcess!==null && nextExcess>previousExcess &&
        ["morning_limit","budget_limit"].includes(row.code));
    return [{before:previous,after:row,worsened}];
  });
  return {existing:before.issues, resolved:before.issues.filter(row=>!afterKeys.has(key(row))),
    introduced:after.issues.filter(row=>!prior.has(key(row))),remaining,changed};
}
