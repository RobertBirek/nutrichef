import test from "node:test";
import assert from "node:assert/strict";
import { createRecipePagination, RECIPE_ROOT_MARGIN } from "../../public/recipe-pagination.js";

function fixture({ supported = true, total = 36, query = "", port = "main", observerFails = false } = {}) {
  const calls = [], batches = [];
  let visible = 0, current = true, fallback = 0;
  let currentPort = port;
  let sentinel = {};
  const measurement = (offset, p = currentPort, geometry = "unchanged") => ({ port: p, offset, geometry });
  const control = createRecipePagination({
    observe: supported ? (target, observedPort, deliver) => {
      if (observerFails) throw new Error("observer unavailable");
      const call = { target, port: observedPort, deliver, stopped: false };
      calls.push(call);
      return () => { call.stopped = true; };
    } : undefined,
    isCurrent: (target, count, observedPort) => current && target === sentinel && count === visible &&
      (observedPort === undefined || observedPort === currentPort),
    append: (start, end, manual) => {
      assert.equal(start, visible);
      visible = end;
      batches.push({ start, end, manual });
    },
    onFallback: () => { fallback++; }
  });
  const update = (q = query, n = total, reset = false, baselineOffset = 0) => {
    control.update({ query: q, total: n, sentinel }, reset);
    visible = control.state().count;
    if (baselineOffset !== null) control.layout(measurement(baselineOffset));
  };
  update();
  const fire = (index = calls.length - 1, intersect = true, target = calls[index].target) =>
    calls[index].deliver([{ target, isIntersecting: intersect }]);
  return { control, calls, batches, update, fire, measurement, state: control.state,
    scroll: (n, target = currentPort, geometry) => control.scroll(target, measurement(n, currentPort, geometry)),
    setPort: next => { currentPort = next; },
    replace: () => { sentinel = {}; }, leaveRoute: () => { current = false; }, fallback: () => fallback };
}

test("U01 supported AUTO starts at six, unarmed", () => {
  const f = fixture();
  assert.equal(f.state().mode, "AUTO");
  assert.equal(f.state().count, 6);
  assert.equal(f.state().armed, false);
  assert.equal(f.calls.length, 0);
});
test("U02 unavailable IO and construction failure fall back to MANUAL", () => {
  const absent = fixture({ supported: false });
  assert.equal(absent.state().mode, "MANUAL");
  assert.equal(absent.control.setMode("AUTO"), false);
  assert.equal(absent.control.manual(), true);
  const broken = fixture({ observerFails: true });
  assert.equal(broken.scroll(12), false);
  assert.equal(broken.state().mode, "MANUAL");
  assert.equal(broken.fallback(), 1);
});
test("U03 mount and rerender never append automatically", () => {
  const f = fixture();
  f.update();
  assert.equal(f.state().count, 6);
  assert.deepEqual(f.batches, []);
  assert.deepEqual(f.calls, []);
});
test("U04 mobile movement arms the main port", () => {
  const f = fixture();
  assert.equal(f.scroll(102), true);
  assert.equal(f.calls[0].port, "main");
  assert.equal(RECIPE_ROOT_MARGIN, "0px 0px 80px 0px");
});
test("U05 desktop movement arms the document", () => {
  const f = fixture({ port: "document" });
  assert.equal(f.scroll(11), true);
  assert.equal(f.calls[0].port, "document");
});
test("U06 foreign target, unchanged offset and layout shift cannot arm", () => {
  const f = fixture();
  assert.equal(f.scroll(90, "document"), false);
  assert.equal(f.scroll(0), false);
  assert.equal(f.scroll(100, "main", "resized"), false);
  assert.equal(f.calls.length, 0);

  function assertUnarmed(f, expectedObservations = 0, expectedBatches = 0) {
    assert.equal(f.state().armed, false);
    assert.equal(f.calls.length, expectedObservations);
    assert.equal(f.batches.length, expectedBatches);
  }

  const missing = fixture();
  missing.update("", 36, true, null);
  assert.equal(missing.scroll(25), false);
  assert.equal(missing.scroll(25), false);
  assertUnarmed(missing);

  for (const invalid of [{ offset: NaN }, { offset: Infinity }, { geometry: "" }, { geometry: undefined }]) {
    const f = fixture();
    assert.equal(f.control.scroll("main", { ...f.measurement(20), ...invalid }), false);
    assert.equal(f.scroll(35), false);
    assertUnarmed(f);
  }
  const overflow = fixture();
  overflow.control.layout(overflow.measurement(-Number.MAX_VALUE));
  assert.equal(overflow.scroll(Number.MAX_VALUE), false);
  assertUnarmed(overflow);

  const query = fixture({ query: "ryż" });
  query.update("dynia", 18, true, 30);
  assert.equal(query.scroll(30), false);
  query.update("", 36, true, 45);
  assert.equal(query.scroll(45), false);
  assertUnarmed(query);

  const toggle = fixture();
  assert.equal(toggle.control.setMode("MANUAL"), true);
  toggle.control.layout(toggle.measurement(35));
  assert.equal(toggle.scroll(45), false);
  assert.equal(toggle.control.setMode("AUTO"), true);
  toggle.control.layout(toggle.measurement(45));
  assert.equal(toggle.scroll(45), false);
  assertUnarmed(toggle);

  const route = fixture();
  route.control.leave();
  assert.equal(route.scroll(20), false);
  route.replace();
  route.update("", 36, false, 70);
  assert.equal(route.scroll(70), false);
  assertUnarmed(route);

  const refresh = fixture();
  assert.equal(refresh.scroll(10), true);
  refresh.fire();
  const before = refresh.batches.length;
  refresh.update("", 9, false, 60);
  assert.equal(refresh.calls[1].stopped, true);
  refresh.fire(1);
  assert.equal(refresh.state().count, 9);
  assert.equal(refresh.scroll(60), false);
  assertUnarmed(refresh, 2, before);

  const resize = fixture();
  resize.control.layout(resize.measurement(20, "main", "resized"));
  assert.equal(resize.scroll(20, "main", "resized"), false);
  assert.equal(resize.scroll(40, "main", "new-geometry"), false);
  resize.setPort("document");
  assert.equal(resize.scroll(75, "document", "wide"), false);
  assert.equal(resize.scroll(75, "document", "wide"), false);
  assertUnarmed(resize);

  // UNKNOWN_SOURCE: deterministic offset samples carry no input or DOM trust evidence.
  for (const offset of [75, 25]) {
    const movement = fixture();
    movement.control.layout(movement.measurement(50));
    assertUnarmed(movement);
    assert.equal(movement.scroll(offset), true);
    assert.equal(movement.state().armed, true);
    assert.equal(movement.state().count, 6);
    assert.equal(movement.calls.length, 1);
    assert.deepEqual(movement.batches, []);
    movement.fire();
    assert.equal(movement.state().count, 12);
    assert.deepEqual(movement.batches, [{ start: 6, end: 12, manual: false }]);
  }
});
test("U07 intersecting AUTO sentinel appends exactly one page", () => {
  const f = fixture();
  f.scroll(70); f.fire();
  assert.deepEqual(f.batches, [{ start: 6, end: 12, manual: false }]);
});
test("U08 nonintersection, wrong target and obsolete token are ignored", () => {
  const f = fixture();
  f.scroll(70);
  f.fire(0, false); f.fire(0, true, {});
  f.update(); f.fire(0);
  assert.deepEqual(f.batches, []);
});
test("U09 duplicate delivery from an observation cannot duplicate a page", () => {
  const f = fixture();
  f.scroll(70); f.fire(0); f.fire(0);
  assert.equal(f.state().count, 12);
  assert.equal(f.calls[0].stopped, true);
});
test("U10 a new current observation can deliver the next page", () => {
  const f = fixture();
  f.scroll(70); f.fire(0); f.fire(1);
  assert.equal(f.state().count, 18);
  assert.deepEqual(f.batches.map(x => x.end), [12, 18]);
});
test("U11 AUTO to MANUAL preserves query and count and disconnects", () => {
  const f = fixture({ query: "kasza" });
  f.scroll(70); f.fire(0);
  assert.equal(f.control.setMode("MANUAL"), true);
  assert.deepEqual([f.state().count, f.state().query, f.state().armed], [12, "kasza", false]);
  assert.equal(f.calls[1].stopped, true);
});
test("U12 pending AUTO callback in MANUAL never appends", () => {
  const f = fixture();
  f.scroll(70); f.control.setMode("MANUAL"); f.fire();
  assert.deepEqual(f.batches, []);
});
test("U13 forward and reverse movement in MANUAL do not append", () => {
  const f = fixture();
  f.control.setMode("MANUAL");
  assert.equal(f.scroll(100), false);
  assert.equal(f.scroll(10), false);
  assert.equal(f.state().count, 6);
});
test("U14 one manual action appends six only in the current MANUAL route", () => {
  const f = fixture();
  assert.equal(f.control.manual(), false);
  f.control.setMode("MANUAL");
  assert.equal(f.control.manual(), true);
  f.leaveRoute();
  assert.equal(f.control.manual(), false);
  assert.deepEqual(f.batches, [{ start: 6, end: 12, manual: true }]);
});
test("U15 subset of eight stops at eight after a two-row append", () => {
  const f = fixture({ total: 8 });
  f.control.setMode("MANUAL"); f.control.manual();
  assert.equal(f.state().count, 8);
  assert.equal(f.control.manual(), false);
});
test("U16 own library exhausts at 31 and last page adds one", () => {
  const f = fixture({ total: 31 });
  f.control.setMode("MANUAL");
  for (let i = 0; i < 5; i++) assert.equal(f.control.manual(), true);
  assert.deepEqual(f.batches.map(x => x.end), [12, 18, 24, 30, 31]);
  assert.equal(f.batches.at(-1).start, 30);
  assert.equal(f.control.manual(), false);
});
test("U17 empty results never append", () => {
  const f = fixture({ total: 0 });
  assert.equal(f.scroll(50), false);
  f.control.setMode("MANUAL");
  assert.equal(f.control.manual(), false);
  assert.equal(f.state().count, 0);
});
test("U18 MANUAL to AUTO preserves state and waits for fresh movement", () => {
  const f = fixture({ query: "ryż" });
  f.control.setMode("MANUAL"); f.control.manual(); f.control.setMode("AUTO");
  f.control.layout(f.measurement(20));
  assert.equal(f.scroll(20), false);
  assert.equal(f.calls.length, 0);
  assert.deepEqual([f.state().count, f.state().query], [12, "ryż"]);
  assert.equal(f.scroll(50), true);
});
test("U19 old AUTO delivery after re-arming remains invalid", () => {
  const f = fixture();
  f.scroll(70); f.control.setMode("MANUAL"); f.control.setMode("AUTO");
  f.control.layout(f.measurement(0));
  f.scroll(80); f.fire(0);
  assert.equal(f.state().count, 6);
  f.fire(1);
  assert.equal(f.state().count, 12);
});
test("U20 filter and clear reset six and invalidate the old query", () => {
  const f = fixture();
  f.scroll(70); f.fire();
  f.update("dynia", 8, true);
  f.fire(1);
  assert.deepEqual([f.state().query, f.state().count], ["dynia", 6]);
  f.update("", 36, true);
  assert.deepEqual([f.state().query, f.state().count], ["", 6]);
});
test("U21 route leave and return reset six and preserve session mode and query", () => {
  const f = fixture({ query: "dynia" });
  f.scroll(70); f.fire();
  f.control.setMode("MANUAL");
  f.control.leave();
  f.fire(1);
  assert.equal(f.control.manual(), false);
  f.replace(); f.update();
  assert.deepEqual([f.state().mode, f.state().query, f.state().count], ["MANUAL", "dynia", 6]);

  const auto = fixture({ query: "dynia" });
  assert.equal(auto.scroll(70), true);
  assert.equal(auto.calls[0].stopped, false);
  auto.control.leave();
  assert.equal(auto.calls[0].stopped, true);
  auto.fire(0);
  assert.equal(auto.state().active, false);
  assert.deepEqual(auto.batches, []);
  // Reuse the target and count to test epoch invalidation independently of sentinel identity.
  auto.update("dynia", 36, false, 20);
  assert.deepEqual([auto.state().mode, auto.state().query, auto.state().count, auto.state().armed],
    ["AUTO", "dynia", 6, false]);
  assert.equal(auto.scroll(20), false);
  assert.equal(auto.scroll(45), true);
  auto.fire(0);
  assert.equal(auto.state().count, 6);
  assert.deepEqual(auto.batches, []);
  auto.fire(1);
  assert.equal(auto.state().count, 12);
  assert.deepEqual(auto.batches.at(-1), { start: 6, end: 12, manual: false });
});
test("U22 breakpoint keeps state and waits for the correct new port", () => {
  const f = fixture();
  f.setPort("document");
  f.control.layout(f.measurement(0, "document", "wide"));
  assert.equal(f.control.scroll("main", f.measurement(30, "document", "wide")), false);
  assert.equal(f.control.scroll("document", f.measurement(0, "document", "wide")), false);
  assert.equal(f.state().count, 6);
  assert.equal(f.control.scroll("document", f.measurement(35, "document", "wide")), true);
  assert.equal(f.calls.at(-1).port, "document");
  f.control.setMode("MANUAL"); f.control.manual();
  f.setPort("main");
  f.control.layout(f.measurement(0, "main"));
  assert.deepEqual([f.state().mode, f.state().count], ["MANUAL", 12]);
  f.fire(0);
  assert.deepEqual(f.batches, [{ start: 6, end: 12, manual: true }]);

  for (const [oldPort, newPort] of [["main", "document"], ["document", "main"]]) {
    const auto = fixture({ query: "kasza", port: oldPort });
    assert.equal(auto.scroll(70), true);
    auto.fire(0);
    const pending = auto.calls[1];
    assert.equal(pending.port, oldPort);
    assert.equal(pending.stopped, false);
    assert.equal(auto.state().count, 12);
    auto.setPort(newPort);
    auto.fire(1);
    assert.equal(auto.state().count, 12);
    assert.equal(auto.calls.length, 2);
    assert.equal(pending.stopped, false);
    auto.control.layout(auto.measurement(15, newPort, "new-root"));
    assert.equal(pending.stopped, true);
    assert.equal(auto.calls.length, 3);
    assert.equal(auto.calls[2].port, newPort);
    assert.deepEqual([auto.state().mode, auto.state().query, auto.state().count, auto.state().armed],
      ["AUTO", "kasza", 12, true]);
    auto.fire(1);
    assert.equal(auto.state().count, 12);
    assert.equal(auto.batches.length, 1);
    auto.fire(2);
    auto.fire(2);
    assert.equal(auto.state().count, 18);
    assert.deepEqual(auto.batches, [{ start: 6, end: 12, manual: false }, { start: 12, end: 18, manual: false }]);
    assert.equal(auto.calls[2].stopped, true);
    assert.equal(auto.calls[3].port, newPort);
  }
});
test("U23 in-route data refresh clamps the count and invalidates queued delivery", () => {
  const f = fixture();
  f.scroll(70); f.fire();
  f.update("", 8);
  f.fire(1);
  assert.deepEqual([f.state().count, f.state().mode], [8, "AUTO"]);
  f.update("", 36);
  assert.equal(f.state().count, 8);
});
test("U24 new instance defaults to AUTO and same-mode selection is idempotent", () => {
  const f = fixture();
  assert.equal(f.control.setMode("MANUAL"), true);
  assert.equal(f.control.setMode("MANUAL"), false);
  const fresh = fixture();
  assert.equal(fresh.control.setMode("AUTO"), false);
  assert.deepEqual([fresh.state().mode, fresh.state().count], ["AUTO", 6]);
});
