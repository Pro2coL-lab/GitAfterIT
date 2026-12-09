"use strict";
// Narrative summaries at the top of Dashboard, History, Routine and Macrocycle (js/summary.js).
const fs = require("node:fs");
const path = require("node:path");
const { test, run, assert } = require("./harness.js");
const F = require("../js/format.js");
const S = require("../js/summary.js");
const UI = require("../js/ui.js");
const MC = require("../js/macro.js");
const Sample = require("../js/sample.js");

F.configure({ unit: "lb", timeZone: "UTC" });

const NOW = Date.UTC(2026, 11, 9, 18) / 1000; // Wednesday, December 9, 2026, 18:00 UTC
const at = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10), 17) / 1000;
let nextId = 0;
/** A session on `iso` with [id, name, sets] exercises; every set is 100 lb × 10. */
const sess = (iso, exercises, extra = {}) => ({
  local_id: ++nextId, date: at(iso), total_time: 3600, records_broken: 0, ...extra,
  logs: exercises.map(([id, name, sets = 3]) => ({ exercise_id: id, exercise_name: name, record_type: "weight_and_reps", date: at(iso),
    log_sets: Array.from({ length: sets }, () => ({ type: "default", weight: 100, reps: 10 })) })),
});
const newestFirst = (list) => [...list].sort((a, b) => b.date - a.date);
const BENCH = ["d_1", "Barbell Bench Press"], CURL = ["d_2", "Barbell Curl"], SQUAT = ["d_3", "Back Squat"];

// Last 30 days (from Nov 9, 18:00): 4 workouts. The 30 days before: 2.
const SESSIONS = newestFirst([
  sess("2026-12-07", [BENCH, CURL], { records_broken: 2 }),
  sess("2026-12-02", [BENCH]),
  sess("2026-11-30", [BENCH, SQUAT], { total_time: 5400 }),
  sess("2026-11-25", [BENCH]),
  sess("2026-11-02", [BENCH]),
  sess("2026-10-20", [BENCH]),
]);

test("list() reads like prose", () => {
  assert.equal(S.list([]), "");
  assert.equal(S.list(["a"]), "a");
  assert.equal(S.list(["a", "b"]), "a and b");
  assert.equal(S.list(["a", "b", "c"]), "a, b and c");
  assert.equal(S.list(["a", "b", "c", "d", "e", "f"]), "a, b, c, d and 2 more");
});

test("dashboard: last 30 days vs the 30 before, muscle zones, streak and favorites", () => {
  const p = S.dashboard({ sessions: SESSIONS, now: NOW });
  assert.equal(p.length, 3);
  assert.ok(p[0].startsWith("You've trained 4 times in the last 30 days, up from 2 in the 30 days before, which works out to about 0.9 workouts a week."), p[0]);
  assert.ok(p[0].includes("Those sessions moved 18,000 lb of working volume, 200% more than the month before."), p[0]);
  assert.ok(p[0].includes("You broke 2 personal records along the way."), p[0]);
  // Nov 9 – Dec 6 holds the Nov 25, Nov 30 and Dec 2 workouts.
  assert.ok(p[1].startsWith("Over the last four complete weeks (3 workouts),"), p[1]);
  assert.ok(/Chest[^.]* fell below MEV/.test(p[1]), p[1]);
  assert.ok(p[2].startsWith("Your last workout was on December 7 (2 days ago)."), p[2]);
  assert.ok(p[2].includes("for 3 weeks in a row"), p[2]);
  assert.ok(p[2].includes("Barbell Bench Press (4 sessions)"), p[2]);
});

test("dashboard: no data and no recent workouts", () => {
  const empty = S.dashboard({ sessions: [], now: NOW });
  assert.equal(empty.length, 1);
  assert.match(empty[0], /No workouts have synced yet/);
  const old = S.dashboard({ sessions: newestFirst([sess("2026-09-01", [BENCH]), sess("2026-08-20", [BENCH])]), now: NOW });
  assert.equal(old.length, 3);
  assert.match(old[0], /haven't logged a workout in the last 30 days\. The most recent one was on September 1, 99 days ago/);
  assert.match(old[1], /no workouts in the last four complete weeks/i);
});

test("history: totals, patterns and regulars for the chosen range", () => {
  const inRange = SESSIONS.filter((s) => s.date >= NOW - 30 * 86400);
  const p = S.history({ sessions: inRange, all: SESSIONS, days: 30, now: NOW });
  assert.equal(p.length, 3);
  assert.ok(p[0].startsWith("You logged 4 workouts in the last 30 days, about 0.9 a week."), p[0]);
  assert.ok(p[0].includes("Together they add up to 18 working sets and 18,000 lb of volume, over 4h 30m of training."), p[0]);
  // Two 5-day breaks tie; the more recent one is named.
  assert.ok(p[1].includes("The longest break between workouts was 5 days, from December 2 to December 7."), p[1]);
  assert.ok(p[1].startsWith("Monday was your most common training day, with 2 workouts."), p[1]);
  assert.ok(p[2].startsWith("You did 3 different exercises. The regulars were Barbell Bench Press (4 workouts),"), p[2]);
  assert.ok(p[2].includes("Your longest session was on November 30 at 1h 30m."), p[2]);
  assert.ok(p[2].includes("You broke 2 personal records in this period."), p[2]);

  const all = S.history({ sessions: SESSIONS, all: SESSIONS, days: "all", now: NOW });
  assert.ok(all[0].startsWith("You've logged 6 workouts since October 20,"), all[0]);
  assert.ok(all[1].includes("The longest break between workouts was 23 days, from November 2 to November 25."), all[1]);
  assert.ok(!all[1].includes("busiest month"), "under 60 days of history: no busiest month"); // the span is only 50 days
  const august = ["2026-08-03", "2026-08-05", "2026-08-07", "2026-08-10"].map((d) => sess(d, [BENCH]));
  const long = S.history({ sessions: newestFirst([...SESSIONS, ...august]), all: SESSIONS, days: "all", now: NOW });
  assert.match(long[1], /Your busiest month was August 2026, with 4 workouts\./);

  const none = S.history({ sessions: [], all: SESSIONS, days: 30, now: NOW });
  assert.deepEqual(none, ["No workouts were logged in the last 30 days. Pick a longer range above to see more of your history."]);
});

test("routine: shape, planned sets per muscle and what was done lately", () => {
  const d = Sample.snapshot();
  const now = d.sessions[0].date + 3600;
  const p = S.routine({ routine: d.routine, sessions: d.sessions, now });
  assert.equal(p.length, 3);
  assert.ok(p[0].startsWith("Upper / Lower Strength has 2 training days: Upper and Lower. One full rotation is 5 exercises and 14 sets."), p[0]);
  assert.match(p[1], /^Per rotation, the most sets go to /);
  assert.match(p[2], /^In the last 30 days you logged \d of the routine's 5 exercises across \d+ workouts\./);
  assert.deepEqual(S.routine({ routine: null, sessions: d.sessions, now }), []);
  const stale = S.routine({ routine: d.routine, sessions: d.sessions, now: now + 90 * 86400 });
  assert.match(stale[2], /haven't logged a workout in the last 30 days/);
});

const macroAt = (start, today, edit) => {
  const st = MC.defaultState(today);
  st.startDate = start;
  if (edit) edit(st);
  return S.macro({ MC, state: st, b: MC.build(st), today });
};

test("macrocycle: before the start, during a block and after week 12", () => {
  const before = macroAt("2026-12-14", "2026-12-09");
  assert.equal(before.length, 3);
  assert.ok(before[0].startsWith("Your 12-week macrocycle starts on Monday, December 14 and runs through March 7, 2027."), before[0]);
  assert.match(before[1], /^Week 1 plans \d+ sets over 5 lifting days \(\d+ to \d+ a session\)\./);
  assert.match(before[2], /^Each week, fill in a check-in/);
  assert.match(before[2], /The plan is still the generated baseline/);

  const during = macroAt("2026-11-23", "2026-12-09");
  assert.ok(during[0].startsWith("You're in week 3 of 12, build week 3 of meso 1 (MEV to MAV build), training at 1 rep in reserve."), during[0]);
  assert.ok(during[0].includes("The next deload is week 4, starting December 14."), during[0]);
  assert.match(during[1], /^This week plans \d+ sets/);
  assert.match(during[1], /can't reach their target in weeks 10 and 11/);
  assert.match(during[2], /haven't recorded a check-in for week 2 yet/);

  const deload = macroAt("2026-11-16", "2026-12-09");
  assert.match(deload[0], /the deload week that ends meso 1/);
  assert.match(deload[1], /It's a deload/);

  const done = macroAt("2026-09-07", "2026-12-09");
  assert.ok(done[0].startsWith("All 12 weeks finished on November 29."), done[0]);
  assert.match(done[2], /No weekly check-ins were recorded/);
});

test("macrocycle: the previous week's check-in and hand edits are described", () => {
  const p = macroAt("2026-11-23", "2026-12-09", (st) => {
    st.checkins[2] = { chest: { perf: "same" }, quads: { perf: "down" }, coreLowerBack: { joint: "ache" }, biceps: { perf: "up" } };
    MC.setOverride(st, "benchPress", 2, 5);
  });
  assert.ok(p[2].startsWith("Your week 2 check-in covers 4 muscles."), p[2]);
  assert.ok(p[2].includes("Chest holds at last week's sets"), p[2]);
  assert.ok(p[2].includes("Quads and core/lower back have reached MRV"), p[2]);
  assert.ok(p[2].includes("The back ache also blocks adds on spine-loading exercises."), p[2]);
  assert.ok(p[2].includes("You've changed 1 planned cell by hand"), p[2]);
  const fine = macroAt("2026-11-23", "2026-12-09", (st) => { st.checkins[2] = { chest: { perf: "up", sore: "recovered", joint: "fine" } }; });
  assert.match(fine[2], /this week follows the curve/);
});

test("every page summary is 2 to 3 paragraphs with sample data", () => {
  const d = Sample.snapshot();
  const now = d.sessions[0].date + 3600;
  const pages = [
    S.dashboard({ sessions: d.sessions, now }),
    S.history({ sessions: d.sessions.filter((s) => s.date >= now - 90 * 86400), all: d.sessions, days: 90, now }),
    S.history({ sessions: d.sessions, all: d.sessions, days: "all", now }),
    S.routine({ routine: d.routine, sessions: d.sessions, now }),
    macroAt("2026-11-23", "2026-12-09"),
  ];
  for (const p of pages) {
    assert.ok(p.length >= 2 && p.length <= 3, p.join("\n"));
    for (const para of p) assert.ok(/^[A-Z]/.test(para) && /[.]$/.test(para), para);
  }
});

test("UI.summary escapes the text and renders nothing for no paragraphs", () => {
  const out = String(UI.summary(["Did <b>Curls</b> & more."]));
  assert.ok(out.includes('<section class="card summary" aria-label="Summary">'));
  assert.ok(out.includes("<p>Did &lt;b&gt;Curls&lt;/b&gt; &amp; more.</p>"));
  assert.equal(String(UI.summary([])), "");
});

test("page wiring: summary.js loads before the views, and each page renders its summary", () => {
  const root = path.join(__dirname, "..");
  const index = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const order = [...index.matchAll(/<script src="js\/([^"]+)"/g)].map((m) => m[1]);
  for (const dep of ["format.js", "metrics.js", "muscles.js"]) assert.ok(order.indexOf(dep) < order.indexOf("summary.js"), dep);
  assert.ok(order.indexOf("summary.js") < order.indexOf("macro-view.js"));
  assert.ok(order.indexOf("summary.js") < order.indexOf("app.js"));
  const app = fs.readFileSync(path.join(root, "js", "app.js"), "utf8");
  for (const v of ["S.dashboard(", "S.history(", "S.routine("]) assert.ok(app.includes(`summary(${v}`), v);
  assert.ok(fs.readFileSync(path.join(root, "js", "macro-view.js"), "utf8").includes("window.Summary.macro("));
});

run(__filename);
