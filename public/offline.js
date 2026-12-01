export const OFFLINE_KEY="nutrichef-offline-shopping";

export function readOfflineShopping() {
  try {
    const snapshot=JSON.parse(localStorage.getItem(OFFLINE_KEY));
    if(snapshot && snapshot.expires<=Date.now()) localStorage.removeItem(OFFLINE_KEY);
    return snapshot && snapshot.expires>Date.now() ? snapshot : null;
  } catch {
    return null;
  }
}

export function mergeOfflineShopping(plan,snapshot) {
  if(plan.state.items.length!==snapshot.items.length) return null;
  if(plan.revision!==snapshot.revision && snapshot.format!==2) return null;
  const state=structuredClone(plan.state);
  for(const [index,item] of state.items.entries()) {
    const original=snapshot.items[index];
    if(item.name!==original.name || item.amount!==original.amount || Boolean(item.bought)!==original.original) return null;
    if(snapshot.format===2 && ((item.cycleStart || "")!==original.cycleStart ||
      (item.price ?? null)!==original.price || Boolean(item.generated)!==original.generated)) return null;
    item.bought=original.bought;
  }
  return state;
}

function renderOfflineList() {
  const snapshot=readOfflineShopping();
  const status=document.getElementById("offline-status");
  if(!snapshot) {
    status.textContent="Brak listy zapisanej offline. W planerze wybierz Zakupy → Zapisz offline.";
    return;
  }
  status.textContent="Tydzień od "+snapshot.week+". Odhaczenia możesz zsynchronizować po powrocie do planera.";
  const list=document.getElementById("offline-items");
  for(const item of snapshot.items) {
    const row=document.createElement("li");
    const label=document.createElement("label");
    label.className="check";
    const field=document.createElement("input");
    field.type="checkbox";
    field.checked=item.bought;
    field.addEventListener("change",()=>{
      const previous=item.bought;
      item.bought=field.checked;
      try {
        localStorage.setItem(OFFLINE_KEY,JSON.stringify(snapshot));
      } catch {
        item.bought=previous;
        field.checked=previous;
        status.textContent="Urządzenie nie zapisało zmiany.";
      }
    });
    label.append(field, item.name+(item.amount?" · "+item.amount:""));
    row.append(label);
    list.append(row);
  }
}

if(typeof document!=="undefined" && document.getElementById("offline-items")) renderOfflineList();
