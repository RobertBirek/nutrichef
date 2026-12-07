const PAGE_SIZE = 6;
export const RECIPE_ROOT_MARGIN = "0px 0px 80px 0px";

export function createRecipePagination({ observe, isCurrent, append, onFallback = () => {} }) {
  let supported = typeof observe === "function";
  let mode = supported ? "AUTO" : "MANUAL";
  let active = false;
  let armed = false;
  let query = "";
  let total = 0;
  let limit = PAGE_SIZE;
  let sentinel;
  let port;
  let baseline;
  let epoch = 0;
  let disconnect;
  const count = () => Math.min(total, limit);
  const state = () => ({ mode, supported, active, armed, query, total, count: count() });

  function invalidate() {
    epoch++;
    const stop = disconnect;
    disconnect = undefined;
    stop?.();
  }

  function more(manual, observedPort) {
    const start = count();
    if (!active || !(start < total) || !isCurrent(sentinel, start, observedPort)) return false;
    invalidate();
    limit = start + PAGE_SIZE;
    append(start, count(), manual);
    watch();
    return true;
  }

  function watch() {
    if (!active || !armed || mode !== "AUTO" || !port || disconnect || count() >= total) return;
    const token = epoch, target = sentinel, expected = count(), observedPort = port;
    try {
      disconnect = observe(target, observedPort, entries => {
        if (token !== epoch || !active || mode !== "AUTO" || !armed || target !== sentinel || count() !== expected) return;
        if (entries.some(entry => entry.target === target && entry.isIntersecting)) more(false, observedPort);
      });
    } catch {
      invalidate();
      supported = false;
      armed = false;
      mode = "MANUAL";
      onFallback();
    }
  }

  function update({ query: nextQuery, total: matches, sentinel: target }, reset = false) {
    invalidate();
    if (!active || reset || query !== nextQuery) limit = PAGE_SIZE;
    else if (limit > matches) limit = Math.max(PAGE_SIZE, matches);
    active = true;
    armed = false;
    query = nextQuery;
    total = matches;
    sentinel = target;
    port = undefined;
    baseline = undefined;
  }

  function leave() {
    if (!active) return;
    invalidate();
    active = false;
    armed = false;
    limit = PAGE_SIZE;
    total = 0;
    sentinel = undefined;
    port = undefined;
    baseline = undefined;
  }

  function layout(measurement) {
    if (!active) return;
    const portChanged = port !== measurement?.port;
    port = measurement?.port;
    const comparable = port && Number.isFinite(measurement.offset) &&
      typeof measurement.geometry === "string" && measurement.geometry.length > 0;
    baseline = comparable ? measurement : undefined;
    if (portChanged && armed) {
      invalidate();
      watch();
    }
  }

  function scroll(target, measurement) {
    if (!active || target !== measurement?.port || !isCurrent(sentinel, count(), target)) return false;
    const previous = baseline;
    layout(measurement);
    if (!baseline || !previous || previous.port !== target || previous.geometry !== baseline.geometry ||
        armed || mode !== "AUTO" || count() === total) return false;
    const delta = baseline.offset - previous.offset;
    if (!Number.isFinite(delta) || delta === 0) return false;
    armed = true;
    watch();
    return armed;
  }

  function setMode(next) {
    if (next === mode || (next !== "MANUAL" && (next !== "AUTO" || !supported))) return false;
    invalidate();
    armed = false;
    baseline = undefined;
    mode = next;
    return true;
  }

  return { state, update, leave, layout, scroll, setMode, manual: () => mode === "MANUAL" && more(true) };
}
