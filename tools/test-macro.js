// Macrocycle planner: dates, targets, baseline generator, caps, suggestion engine, check-ins, edits, import/export.
"use strict";
const fs = require("fs");
const path = require("path");
const { test, run, assert } = require("./harness.js");
const MC = require("../js/macro.js");

const TODAY = "2024-01-03"; // a Wednesday
const fresh = (extra = {}) => ({ ...MC.defaultState(TODAY), ...extra });
const lm = (mev, lo, hi, mrv) => ({ mev, mav: [lo, hi], mrv });
const exe = (id, day, sets, max, primary, secondary = [], kind = "cable", more = {}) =>
  ({ id, day, name: id, sets, max, primary, secondary, kind, iso: false, spine: false, ...more });

// ---------- dates ----------
test("start date snaps forward to the next Monday", () => {
  assert.equal(MC.snapToMonday("2024-01-01"), "2024-01-01"); // Monday stays
  assert.equal(MC.snapToMonday("2024-01-02"), "2024-01-08"); // Tuesday
  assert.equal(MC.snapToMonday("2024-01-07"), "2024-01-08"); // Sunday
  assert.equal(MC.snapToMonday("2024-12-31"), "2025-01-06"); // across a year
  assert.equal(MC.snapToMonday("2024-02-30"), null);
  assert.equal(MC.snapToMonday("nope"), null);
  assert.equal(MC.defaultState(TODAY).startDate, "2024-01-08");
});

test("12 calendar weeks, Monday to Sunday, across DST and month ends", () => {
  const w = MC.weekDates("2024-03-04");
  assert.equal(w.length, 12);
  assert.deepEqual(w[0], { week: 1, start: "2024-03-04", end: "2024-03-10" });
  assert.deepEqual(w[1], { week: 2, start: "2024-03-11", end: "2024-03-17" }); // US DST starts 2024-03-10
  assert.deepEqual(w[11], { week: 12, start: "2024-05-20", end: "2024-05-26" });
  for (const x of w) assert.equal(new Date(x.start + "T00:00:00Z").getUTCDay(), 1);
});

test("current week: before, during, and after the macrocycle", () => {
  const s = "2024-01-08";
  assert.equal(MC.currentWeek(s, "2024-01-07"), 0);
  assert.equal(MC.currentWeek(s, "2024-01-08"), 1);
  assert.equal(MC.currentWeek(s, "2024-01-14"), 1);
  assert.equal(MC.currentWeek(s, "2024-01-15"), 2);
  assert.equal(MC.currentWeek(s, "2024-03-31"), 12); // last Sunday
  assert.equal(MC.currentWeek(s, "2024-04-01"), 13); // complete
});

test("deload weeks are 4, 8 and 12 with RIR 3, 2, 1 then 4–5", () => {
  const info = Array.from({ length: 12 }, (_, i) => MC.weekInfo(i + 1));
  assert.deepEqual(info.filter((i) => i.deload).map((i) => i.week), [4, 8, 12]);
  assert.deepEqual(info.map((i) => i.rir), ["3", "2", "1", "4–5", "3", "2", "1", "4–5", "3", "2", "1", "4–5"]);
  assert.match(MC.weekInfo(8).load, /10% lighter/);
  assert.deepEqual(info.map((i) => i.meso), [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]);
});

// ---------- targets ----------
test("target curve: MEV→MAV low, MAV low→high, MAV high→MRV−1, deload = half the week before", () => {
  assert.deepEqual(MC.targetCurve(lm(8, 12, 20, 22)).slice(1), [8, 10, 12, 6, 12, 16, 20, 10, 20, 20.5, 21, 10.5]);
});

test("zones and statuses", () => {
  const l = lm(8, 12, 20, 22);
  assert.deepEqual([4, 8, 12, 20, 21, 23].map((v) => MC.zone(v, l)), ["under", "low", "mav", "mav", "near", "over"]);
  assert.equal(MC.statusFor(9, 10, l), "below");
  assert.equal(MC.statusFor(11, 10, l), "ontrack");
  assert.equal(MC.statusFor(11.5, 10, l), "ahead");
  assert.equal(MC.statusFor(23, 10, l), "above");
});

test("effective sets = primary + half of secondary", () => {
  const plan = [exe("a", "mon", 3, 5, ["chest"], ["triceps"]), exe("b", "mon", 2, 5, ["triceps"])];
  const v = MC.muscleVolumes(plan, (e) => e.sets);
  assert.equal(v.chest.effective, 3);
  assert.equal(v.triceps.effective, 3.5);
});

// ---------- baseline generator ----------
const solo = (sets, max = 8) => fresh({ plan: [exe("x", "mon", sets, max, ["glutes"])],
  landmarks: { ...MC.DEFAULT_LANDMARKS, glutes: lm(0, 0, 0, 1) } }); // every target is 0, so no engine adds

test("baseline: meso 1, meso 2, meso 3 carry-over and deloads", () => {
  const b = MC.build(solo(3));
  assert.deepEqual(b.base.x.slice(1), [2, 3, 3, 2, 3, 3, 3, 2, 3, 3, 3, 2]);
  assert.deepEqual(MC.build(solo(2)).base.x.slice(1, 5), [2, 2, 2, 1]); // max(2, S−1) and ceil(2/2)
  assert.deepEqual(MC.build(solo(5)).base.x.slice(1, 5), [4, 5, 5, 3]); // ceil(5/2) = 3
  assert.deepEqual(MC.build(solo(1, 1)).base.x.slice(1, 5), [1, 1, 1, 1]); // never above the exercise max
});

test("baseline follows earlier edits: W9 = planned W7, deload = half the planned week before", () => {
  const s = solo(3);
  MC.setOverride(s, "x", 7, 6);
  MC.setOverride(s, "x", 3, 5);
  const b = MC.build(s);
  assert.equal(b.base.x[4], 3); // ceil(5/2)
  assert.equal(b.base.x[8], 3); // ceil(6/2)
  assert.equal(b.base.x[9], 6);
  assert.equal(b.base.x[12], 3);
  MC.setOverride(s, "x", 11, 0); // dropped exercise stays dropped in the deload
  assert.equal(MC.build(s).eff.x[12], 0);
});

test("engine: week 7 adds what the target needs, weeks 10 and 11 add one set per exercise", () => {
  const s = fresh({ plan: [exe("lat", "mon", 3, 10, ["sideDelts"])], landmarks: { ...MC.DEFAULT_LANDMARKS, sideDelts: lm(2, 4, 8, 12) } });
  const b = MC.build(s);
  assert.deepEqual(b.base.lat.slice(5, 13), [3, 3, 8, 4, 8, 9, 10, 5]);
  assert.equal(b.auto.lat[7], 5);
  assert.equal(b.auto.lat[10], 1);
  assert.equal(b.auto.lat[11], 1);
  // Week 10's target is 9.5; the one-set step leaves it 0.5 short, and that is flagged rather than hidden.
  const f10 = b.flags.find((f) => f.week === 10 && f.muscle === "sideDelts");
  assert.ok(f10 && f10.stepBlocked && f10.short === 0.5);
});

test("week 7 spreads a multi-set add across exercises", () => {
  const s = fresh({ plan: [exe("a", "mon", 3, 10, ["sideDelts"]), exe("b", "fri", 3, 10, ["sideDelts"])],
    landmarks: { ...MC.DEFAULT_LANDMARKS, sideDelts: lm(2, 4, 12, 20) } });
  const b = MC.build(s);
  assert.deepEqual([b.eff.a[7], b.eff.b[7]], [6, 6]);
});

test("default plan: no set cap by default, so volume follows the curve up to each exercise's max", () => {
  assert.equal(MC.DEFAULT_CAPS.sets, null);
  const s = fresh();
  const b = MC.build(s);
  for (let w = 1; w <= 12; w++) {
    for (const t of Object.values(b.days(w))) {
      assert.ok(t.exercises <= s.caps.exercises, `week ${w}`);
      assert.equal(t.overSets, false, `week ${w}`);
    }
    for (const e of b.plan) assert.ok(b.base[e.id][w] <= e.max, `${e.id} week ${w}`);
  }
  // Sessions grow across the macrocycle instead of flattening at a cap.
  const total = (w) => Object.values(b.days(w)).reduce((t, d) => t + d.sets, 0);
  assert.ok(total(3) > total(1) && total(7) > total(5) && total(11) > total(9));
  assert.ok(total(7) > 5 * 21, "week 7 needs more than the old 21-set cap allowed");
  // Every muscle reaches MAV low by week 3 and MAV high by weeks 7 and 9.
  for (const m of MC.MUSCLES) {
    for (const w of [3, 5, 7, 9]) assert.ok(b.volumes[w][m.key].effective >= b.targets[m.key][w], `${m.key} week ${w}`);
  }
  // Only the MRV-1 push falls short: side delts and abs (two exercises each, at 10 sets) and chest / mid-back
  // (another set would push front or rear delts past MRV). Flagged, never because of a day cap.
  assert.ok(b.flags.every((f) => [10, 11].includes(f.week)));
  assert.deepEqual([...new Set(b.flags.map((f) => f.muscle))].sort(), ["abs", "chest", "midBack", "sideDelts"]);
  assert.ok(b.flags.every((f) => f.blocked.every((x) => !x.dayFull)));
  for (const e of b.plan) assert.ok(e.max <= 10, e.id);
});

test("version 1 files: the old 21-set default becomes no limit, a custom cap is kept", () => {
  assert.equal(MC.importState(JSON.stringify({ version: 1, caps: { exercises: 7, sets: 21 } }), TODAY).caps.sets, null);
  assert.equal(MC.importState(JSON.stringify({ version: 1, caps: { exercises: 7, sets: 24 } }), TODAY).caps.sets, 24);
  assert.equal(MC.importState(JSON.stringify({ version: 2, caps: { exercises: 7, sets: 21 } }), TODAY).caps.sets, 21);
  assert.equal(MC.importState(JSON.stringify({ version: 2, caps: { exercises: 7, sets: null } }), TODAY).caps.sets, null);
  assert.throws(() => MC.importState(JSON.stringify({ version: 2, caps: { exercises: 7, sets: 0 } }), TODAY), /caps/);
});

// ---------- caps ----------
test("a day at its set cap blocks adds and is flagged, not skipped silently", () => {
  const s = fresh({ caps: { exercises: 7, sets: 6 },
    plan: [exe("a", "mon", 3, 8, ["calves"]), exe("b", "mon", 3, 8, ["calves"])],
    landmarks: { ...MC.DEFAULT_LANDMARKS, calves: lm(4, 6, 12, 20) } });
  const b = MC.build(s);
  assert.equal(b.base.a[7], 3);
  assert.equal(b.base.b[7], 3);
  const f = b.flags.find((x) => x.week === 7 && x.muscle === "calves");
  assert.ok(f, "flag for week 7");
  assert.equal(f.short, 6);
  assert.ok(f.blocked.every((x) => x.dayFull));
});

test("an exercise at its max is skipped and flagged", () => {
  const s = fresh({ plan: [exe("a", "mon", 3, 3, ["calves"])], landmarks: { ...MC.DEFAULT_LANDMARKS, calves: lm(2, 4, 12, 20) } });
  const r = MC.suggest({ plan: s.plan, week: 6, sets: { a: 3 }, landmarks: s.landmarks, caps: s.caps });
  assert.equal(r.adds.length, 0);
  const row = r.rows.find((x) => x.key === "calves");
  assert.equal(row.capBlocked, true);
  assert.deepEqual(row.skips, ["max"]);
  assert.ok(MC.build(s).flags.some((f) => f.muscle === "calves" && f.week === 7));
});

// ---------- suggestion engine ----------
const engine = (plan, sets, opts = {}) => MC.suggest({ plan, week: 6, sets, landmarks: opts.landmarks ?? MC.DEFAULT_LANDMARKS,
  caps: opts.caps ?? MC.DEFAULT_CAPS, checkin: opts.checkin ?? null, prevSets: opts.prevSets ?? null });
// Side delts week 6 target = (16 + 22) / 2 = 19.

test("ranking: primary, then no spine caution, then cable/machine/isolation, then most spare day", () => {
  const firstPick = (plan, sets) => engine(plan, sets).adds.find((a) => a.muscle === "sideDelts").exId;
  assert.equal(firstPick([exe("sec", "mon", 2, 6, ["frontDelts"], ["sideDelts"]), exe("pri", "mon", 2, 6, ["sideDelts"])], { sec: 2, pri: 2 }), "pri");
  assert.equal(firstPick([exe("spine", "mon", 2, 6, ["sideDelts"], [], "cable", { spine: true }), exe("safe", "mon", 2, 6, ["sideDelts"], [], "free")], { spine: 2, safe: 2 }), "safe");
  assert.equal(firstPick([exe("free", "mon", 2, 6, ["sideDelts"], [], "free"), exe("cable", "mon", 2, 6, ["sideDelts"], [], "cable")], { free: 2, cable: 2 }), "cable");
  assert.equal(firstPick([exe("iso", "mon", 2, 6, ["sideDelts"], [], "free", { iso: true }), exe("free", "mon", 2, 6, ["sideDelts"], [], "free")], { iso: 2, free: 2 }), "iso");
  assert.equal(firstPick([exe("busy", "mon", 2, 6, ["sideDelts"]), exe("filler", "mon", 10, 10, ["abs"]), exe("quiet", "fri", 2, 6, ["sideDelts"])], { busy: 2, filler: 10, quiet: 2 }), "quiet");
});

test("adds stop at the target, give each exercise at most one set, and read clearly", () => {
  const plan = [exe("cableLat", "fri", 4, 6, ["sideDelts"], [], "cable", { name: "Cable Lateral Raises", iso: true }),
    exe("ohp", "mon", 3, 4, ["frontDelts"], ["sideDelts"], "free"), exe("dbLat", "mon", 6, 6, ["sideDelts"], [], "free")];
  const r = engine(plan, { cableLat: 4, ohp: 3, dbLat: 5 }); // side delts 4 + 1.5 + 5 = 10.5
  assert.equal(MC.describeAdd(r.adds[0]), "Add 1 set to Cable Lateral Raises (Upper): Side Delts 10.5 to 11.5, target 19");
  assert.deepEqual(r.adds.filter((a) => a.muscle === "sideDelts").map((a) => a.exId), ["cableLat", "dbLat", "ohp"]);
  const row = r.rows.find((x) => x.key === "sideDelts");
  assert.equal(row.after, 13);
  assert.equal(row.short, 6);
  assert.equal(row.capBlocked, false);
  assert.deepEqual(r.adds.find((a) => a.exId === "ohp").also.map((o) => o.key), ["frontDelts"]);
});

test("no adds that would push another muscle past its MRV", () => {
  const plan = [exe("press", "mon", 3, 8, ["chest"], ["triceps"])];
  const landmarks = { ...MC.DEFAULT_LANDMARKS, triceps: lm(0, 0, 1, 1.5) };
  const r = engine(plan, { press: 3 }, { landmarks });
  assert.equal(r.adds.length, 0);
  assert.ok(r.rows.find((x) => x.key === "chest").skips.includes("mrv"));
});

test("above MRV: remove one set from the lowest-priority exercise; ahead of curve: hold", () => {
  const plan = [exe("fly", "mon", 6, 10, ["chest"], [], "cable"), exe("bench", "mon", 10, 10, ["chest"], [], "free", { spine: true }),
    exe("dips", "tue", 10, 10, ["triceps"], ["chest"], "free")];
  const r = engine(plan, { fly: 6, bench: 10, dips: 10 }); // chest 21 vs MRV 22? 6 + 10 + 5 = 21 → raise fly
  assert.equal(r.rows.find((x) => x.key === "chest").status, "ahead");
  assert.equal(r.rows.find((x) => x.key === "chest").action, "hold");
  const r2 = engine(plan, { fly: 9, bench: 10, dips: 10 }); // 24 > 22
  assert.equal(r2.rows.find((x) => x.key === "chest").status, "above");
  assert.equal(r2.removes[0].exId, "dips");
  assert.equal(MC.describeRemove(r2.removes[0]), "Remove 1 set from dips (Pull): Chest 24 to 23.5, MRV 22");
});

test("deload weeks never suggest adds", () => {
  const plan = [exe("a", "mon", 2, 8, ["calves"])];
  const r = MC.suggest({ plan, week: 8, sets: { a: 1 }, landmarks: MC.DEFAULT_LANDMARKS, caps: MC.DEFAULT_CAPS });
  assert.equal(r.deload, true);
  assert.equal(r.adds.length, 0);
});

// ---------- check-ins ----------
test("check-in gates: Up + Recovered + Fine follows, Same holds, Down / Lingering / Ache = MRV reached", () => {
  assert.equal(MC.gateFor({ perf: "up", sore: "recovered", joint: "fine" }).gate, "follow");
  assert.equal(MC.gateFor(undefined).gate, "follow");
  assert.equal(MC.gateFor({ perf: "same", sore: "recovered", joint: "fine" }).gate, "hold");
  assert.equal(MC.gateFor({ perf: "down" }).gate, "mrv");
  assert.equal(MC.gateFor({ perf: "up", sore: "lingering" }).gate, "mrv");
  assert.equal(MC.gateFor({ perf: "same", joint: "ache" }).gate, "mrv");
});

test("held and MRV muscles get no adds; MRV offers current − 1 and an early deload", () => {
  const plan = [exe("curl", "tue", 3, 8, ["biceps"]), exe("lat", "fri", 3, 8, ["sideDelts"])];
  const checkin = { biceps: { perf: "same" }, sideDelts: { perf: "down" } };
  const r = engine(plan, { curl: 3, lat: 3 }, { checkin, prevSets: { curl: 3, lat: 5 } });
  assert.equal(r.adds.length, 0);
  assert.equal(r.rows.find((x) => x.key === "biceps").action, "hold-checkin");
  const sd = r.rows.find((x) => x.key === "sideDelts");
  assert.equal(sd.action, "mrv");
  assert.equal(sd.current, 5);
  assert.equal(sd.suggestedMrv, 4);
  assert.equal(r.earlyDeload, true);
});

test("a held muscle also blocks adds to exercises where it is primary", () => {
  const plan = [exe("press", "mon", 3, 8, ["chest"], ["triceps"]), exe("push", "mon", 2, 8, ["triceps"])];
  const r = engine(plan, { press: 3, push: 2 }, { checkin: { chest: { perf: "same" } } });
  assert.ok(r.adds.every((a) => a.exId !== "press"));
  assert.ok(r.adds.some((a) => a.exId === "push"));
});

test("a back ache blocks adds on spine-caution exercises", () => {
  const plan = [exe("squat", "wed", 3, 8, ["quads"], [], "free", { spine: true }), exe("ext", "sat", 3, 3, ["quads"], [], "machine")];
  const r = engine(plan, { squat: 3, ext: 3 }, { checkin: { coreLowerBack: { joint: "ache" } } });
  assert.equal(r.backAche, true);
  assert.equal(r.adds.length, 0);
  assert.ok(r.rows.find((x) => x.key === "quads").skips.includes("back"));
});

test("check-ins shape the generated engine weeks too", () => {
  const s = fresh({ plan: [exe("lat", "mon", 3, 10, ["sideDelts"])], landmarks: { ...MC.DEFAULT_LANDMARKS, sideDelts: lm(2, 4, 6, 12) } });
  assert.equal(MC.build(s).base.lat[10], 7);
  s.checkins[9] = { sideDelts: { perf: "same", sore: "recovered", joint: "fine" } };
  assert.equal(MC.build(s).base.lat[10], 6);
});

// ---------- edits ----------
test("overrides, baseline match, cell and week resets", () => {
  const s = solo(3);
  MC.setOverride(s, "x", 2, 5);
  assert.equal(MC.build(s).eff.x[2], 5);
  assert.ok(MC.isOverridden(s, "x", 2));
  MC.setOverride(s, "x", 2, 3); // same as baseline: not an override
  assert.ok(!MC.isOverridden(s, "x", 2));
  MC.setOverride(s, "x", 2, 99);
  assert.equal(s.overrides.x[2], 10); // clamped to 0–10
  MC.setOverride(s, "x", 3, 0);
  MC.resetCell(s, "x", 2);
  assert.deepEqual(s.overrides, { x: { 3: 0 } });
  MC.resetWeek(s, 3);
  assert.deepEqual(s.overrides, {});
});

test("apply this week only vs this week and onward (deloads follow, max respected)", () => {
  const one = solo(3, 5);
  MC.applyChange(one, "x", 5, 1, false);
  assert.deepEqual(MC.build(one).eff.x.slice(5, 13), [4, 3, 3, 2, 3, 3, 3, 2]);
  const on = solo(3, 5);
  MC.applyChange(on, "x", 5, 1, true);
  assert.deepEqual(MC.build(on).eff.x.slice(1, 13), [2, 3, 3, 2, 4, 4, 4, 2, 4, 4, 4, 2]);
  assert.deepEqual(Object.keys(on.overrides.x).map(Number), [5, 6, 7]); // W9–W11 follow W7 without overrides
  const capped = solo(5, 5);
  MC.applyChange(capped, "x", 5, 1, true);
  assert.equal(MC.build(capped).eff.x[5], 5);
  const removed = solo(3);
  MC.applyChange(removed, "x", 2, -1, true);
  assert.deepEqual(MC.build(removed).eff.x.slice(1, 5), [2, 2, 2, 1]);
});

test("setting MRV from a check-in keeps the landmarks in order", () => {
  const s = fresh();
  MC.setMrv(s, "chest", 13);
  assert.deepEqual(s.landmarks.chest, { mev: 8, mav: [12, 13], mrv: 13 });
  MC.setMrv(s, "chest", 5);
  assert.deepEqual(s.landmarks.chest, { mev: 5, mav: [5, 5], mrv: 5 });
  assert.equal(MC.validateLandmark(s.landmarks.chest), null);
});

// ---------- persistence ----------
test("export → import round-trips exactly", () => {
  const s = fresh({ caps: { exercises: 6, sets: 18 } });
  s.landmarks.calves = lm(6, 10, 14, 18);
  MC.setOverride(s, "benchPress", 2, 5);
  MC.applyChange(s, "cableLateral", 5, 1, true);
  s.checkins[3] = { chest: { perf: "up", sore: "recovered", joint: "fine" }, coreLowerBack: { joint: "ache" } };
  const text = MC.exportState(s);
  const back = MC.importState(text, "2030-01-01");
  assert.deepEqual(back, JSON.parse(text));
  assert.equal(MC.exportState(back), text);
  const custom = fresh({ plan: [exe("only", "sat", 3, 5, ["glutes"], ["hamstrings"], "machine")] });
  assert.equal(MC.exportState(MC.importState(MC.exportState(custom), TODAY)), MC.exportState(custom));
});

test("import rejects bad files and drops bad entries", () => {
  assert.throws(() => MC.importState("{", TODAY), /valid JSON/);
  assert.throws(() => MC.importState("[]", TODAY), /macrocycle file/);
  assert.throws(() => MC.importState(JSON.stringify({ version: 9 }), TODAY), /version/);
  assert.throws(() => MC.importState(JSON.stringify({ version: 1, landmarks: { chest: lm(10, 8, 20, 22) } }), TODAY), /Chest/);
  assert.throws(() => MC.importState(JSON.stringify({ version: 1, caps: { exercises: 0, sets: 21 } }), TODAY), /caps/);
  assert.throws(() => MC.importState(JSON.stringify({ version: 1, plan: [{ id: "a", day: "thu", name: "x", sets: 3, max: 4, primary: ["chest"], kind: "free" }] }), TODAY), /day/);
  const s = MC.importState(JSON.stringify({ version: 1, startDate: "2024-01-03",
    overrides: { benchPress: { 2: 4, 13: 4, 3: 11 }, ghost: { 1: 3 } },
    checkins: { 2: { chest: { perf: "sideways", sore: "recovered" }, nope: { perf: "up" } } } }), TODAY);
  assert.equal(s.startDate, "2024-01-08");
  assert.deepEqual(s.overrides, { benchPress: { 2: 4 } });
  assert.deepEqual(s.checkins, { 2: { chest: { sore: "recovered" } } });
});

// ---------- config and page ----------
test("default plan and landmarks are consistent", () => {
  const ids = new Set();
  for (const e of MC.DEFAULT_PLAN) {
    assert.ok(!ids.has(e.id), e.id); ids.add(e.id);
    assert.ok(MC.LIFT_DAYS.includes(e.day));
    assert.ok(e.sets >= 1 && e.sets <= e.max && e.max <= 10, e.id);
  }
  assert.doesNotThrow(() => MC.normalizeState({ version: 1, plan: MC.DEFAULT_PLAN }, TODAY));
  for (const m of MC.MUSCLES) assert.equal(MC.validateLandmark(MC.DEFAULT_LANDMARKS[m.key]), null, m.key);
  for (const d of MC.LIFT_DAYS) {
    const day = MC.DEFAULT_PLAN.filter((e) => e.day === d);
    assert.ok(day.length <= MC.DEFAULT_CAPS.exercises, d);
  }
});

test("page wiring: scripts load in order, nav link exists, no inline styles or handlers", () => {
  const root = path.join(__dirname, "..");
  const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const order = [...index.matchAll(/<script src="js\/([^"]+)"/g)].map((m) => m[1]);
  const at = (f) => order.indexOf(f);
  assert.ok(at("ui.js") < at("macro-view.js") && at("charts.js") < at("macro-view.js"));
  assert.ok(at("macro.js") < at("macro-view.js") && at("macro-view.js") < at("app.js"));
  assert.match(index, /<a href="#\/macro" data-nav="macro">/);
  const view = fs.readFileSync(path.join(root, "js/macro-view.js"), "utf8");
  assert.ok(!/\sstyle="/.test(view) && !/\son[a-z]+="/.test(view));
  assert.match(view, /Training guidance only, not medical advice\./);
  assert.match(fs.readFileSync(path.join(root, "js/app.js"), "utf8"), /\/\^\\\/macro\$\/, "macro"/);
});

run(__filename);
