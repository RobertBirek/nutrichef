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

  function more(manual) {
    const start = count();
    if (!active || !(start < total) || !isCurrent(sentinel, start)) return false;
    invalidate();
    limit = start + PAGE_SIZE;
    append(start, count(), manual);
    watch();
    return true;
  }

  function watch() {
    if (!active || !armed || mode !== "AUTO" || count() >= total) return;
    const token = epoch, target = sentinel, expected = count();
    try {
      disconnect = observe(target, baseline.port, entries => {
        if (token !== epoch || !active || mode !== "AUTO" || !armed || target !== sentinel || count() !== expected) return;
        if (entries.some(entry => entry.target === target && entry.isIntersecting)) more(false);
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
    baseline = undefined;
  }

  function layout(measurement) {
    const portChanged = baseline && baseline.port !== measurement.port;
    baseline = measurement;
    if (portChanged && armed) {
      invalidate();
      watch();
    }
  }

  function scroll(target, measurement) {
    if (!active || target !== measurement.port) return false;
    const previous = baseline;
    layout(measurement);
    if (!previous || previous.port !== target || previous.geometry !== measurement.geometry ||
        previous.offset === measurement.offset || armed || mode !== "AUTO" || count() === total) return false;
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
