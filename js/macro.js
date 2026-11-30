// 12-week hypertrophy macrocycle after Renaissance Periodization principles: calendar, weekly volume targets,
// the baseline set generator and the "where to add sets" engine. Pure functions with no DOM, so the
// Node tests run the same code as the page (js/macro-view.js renders it).
//
// Counting: effective sets for a muscle = primary sets + 0.5 × secondary sets.
// Edit DEFAULT_PLAN below to change exercises, or import a JSON file whose "plan" replaces it.
(function (root, factory) {
  const m = factory();
  if (typeof module === "object" && module.exports) module.exports = m;
  else root.Macro = m;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const VERSION = 2;
  const STORAGE_KEY = "gitafterit.macro";
  const WEEKS = 12;
  const DAY_MS = 86400000;
  const SECONDARY = 0.5;
  const EPS = 1e-9;

  // ---------- config ----------
  const DAYS = [
    { key: "mon", dow: "Mon", name: "Push" },
    { key: "tue", dow: "Tue", name: "Pull" },
    { key: "wed", dow: "Wed", name: "Legs" },
    { key: "thu", dow: "Thu", name: "Swim", swim: true },
    { key: "fri", dow: "Fri", name: "Upper" },
    { key: "sat", dow: "Sat", name: "Lower" },
    { key: "sun", dow: "Sun", name: "Swim", swim: true },
  ];
  const LIFT_DAYS = DAYS.filter((d) => !d.swim).map((d) => d.key);
  const dayName = (key) => DAYS.find((d) => d.key === key)?.name ?? key;

  // Muscles with volume targets, in display order.
  const MUSCLES = [
    { key: "chest", name: "Chest" }, { key: "frontDelts", name: "Front Delts" }, { key: "sideDelts", name: "Side Delts" },
    { key: "rearDelts", name: "Rear Delts" }, { key: "triceps", name: "Triceps" }, { key: "biceps", name: "Biceps" },
    { key: "lats", name: "Lats" }, { key: "midBack", name: "Mid-Back" }, { key: "quads", name: "Quads" },
    { key: "hamstrings", name: "Hamstrings" }, { key: "glutes", name: "Glutes" }, { key: "calves", name: "Calves" },
    { key: "abs", name: "Abs" },
  ];
  // Counted and shown, but no targets. An Ache on Core/Lower Back in a check-in counts as a back ache.
  const TRACKED = [
    { key: "upperTraps", name: "Upper Traps" }, { key: "coreLowerBack", name: "Core/Lower Back" },
    { key: "hipFlexors", name: "Hip Flexors" }, { key: "forearms", name: "Forearms" }, { key: "rotatorCuff", name: "Rotator Cuff" },
  ];
  const ALL_MUSCLES = [...MUSCLES, ...TRACKED];
  const MUSCLE_KEYS = new Set(ALL_MUSCLES.map((m) => m.key));
  const muscleName = (key) => ALL_MUSCLES.find((m) => m.key === key)?.name ?? key;
  const BACK = "coreLowerBack";

  // Starting estimates in effective sets per week, editable in Settings. Not quotes from the book.
  const DEFAULT_LANDMARKS = {
    chest: { mev: 8, mav: [12, 20], mrv: 22 },
    frontDelts: { mev: 0, mav: [6, 10], mrv: 14 },
    sideDelts: { mev: 8, mav: [16, 22], mrv: 26 },
    rearDelts: { mev: 8, mav: [16, 22], mrv: 26 },
    triceps: { mev: 6, mav: [10, 14], mrv: 18 },
    biceps: { mev: 8, mav: [14, 20], mrv: 26 },
    lats: { mev: 8, mav: [12, 18], mrv: 22 },
    midBack: { mev: 8, mav: [12, 18], mrv: 22 },
    quads: { mev: 8, mav: [12, 18], mrv: 20 },
    hamstrings: { mev: 6, mav: [10, 16], mrv: 20 },
    glutes: { mev: 0, mav: [4, 12], mrv: 16 },
    calves: { mev: 8, mav: [12, 16], mrv: 20 },
    abs: { mev: 0, mav: [12, 20], mrv: 25 },
  };
  // sets: null means no per-session set limit, so weekly volume follows the target curve and is held back
  // only by MRV and each exercise's max. Set a number in Settings to cap long sessions.
  const DEFAULT_CAPS = { exercises: 7, sets: null };
  const OLD_DEFAULT_SET_CAP = 21; // version 1 files stored this default; it's migrated to no limit
  const dayFull = (caps, sets) => caps.sets != null && sets >= caps.sets;

  // sets = S (the per-exercise base), max = the most sets the generator or engine will ever plan.
  // kind: free | machine | cable. iso = isolation. spine = spine-caution (axial loading or hinging).
  const ex = (id, day, name, sets, max, primary, secondary, kind, flags = "") =>
    ({ id, day, name, sets, max, primary, secondary, kind, iso: flags.includes("iso"), spine: flags.includes("spine") });
  const DEFAULT_PLAN = [
    ex("benchPress", "mon", "Barbell Bench Press", 3, 6, ["chest"], ["triceps", "frontDelts"], "free"),
    ex("inclineDbPress", "mon", "Incline DB Press", 3, 6, ["chest"], ["frontDelts", "triceps"], "free"),
    ex("seatedOhp", "mon", "Seated DB Overhead Press", 2, 5, ["frontDelts"], ["sideDelts", "triceps"], "free", "spine"),
    ex("dbLateral", "mon", "DB Lateral Raise", 8, 10, ["sideDelts"], [], "free", "iso"),
    ex("cableFly", "mon", "Low-to-High Cable Fly", 3, 6, ["chest"], ["frontDelts"], "cable", "iso"),
    ex("ropePushdown", "mon", "Rope Pushdown", 3, 5, ["triceps"], [], "cable", "iso"),
    ex("ohCableExt", "mon", "Overhead Cable Triceps Extension", 2, 4, ["triceps"], [], "cable", "iso"),

    ex("pullUp", "tue", "Weighted Pull-Up", 3, 5, ["lats"], ["biceps"], "free"),
    ex("csRow", "tue", "Chest-Supported Machine Row", 5, 9, ["midBack"], ["lats", "rearDelts", "biceps"], "machine"),
    ex("latPulldown", "tue", "Lat Pulldown", 3, 6, ["lats"], ["biceps"], "cable"),
    ex("bbRow", "tue", "Barbell Row", 2, 5, ["midBack"], ["lats", "rearDelts", "biceps", "coreLowerBack"], "free", "spine"),
    ex("revPecDeck", "tue", "Reverse Pec Deck", 5, 9, ["rearDelts"], ["upperTraps"], "machine", "iso"),
    ex("bbCurl", "tue", "Barbell Curl", 3, 7, ["biceps"], ["forearms"], "free", "iso"),
    ex("hammerCurl", "tue", "Hammer Curl", 2, 4, ["biceps"], ["forearms"], "free", "iso"),

    ex("backSquat", "wed", "Back Squat", 3, 5, ["quads"], ["glutes", "coreLowerBack"], "free", "spine"),
    ex("rdl", "wed", "Romanian Deadlift", 3, 6, ["hamstrings"], ["glutes", "coreLowerBack"], "free", "spine"),
    ex("legPress", "wed", "Leg Press", 3, 6, ["quads"], ["glutes"], "machine"),
    ex("lyingCurl", "wed", "Lying Leg Curl", 3, 8, ["hamstrings"], [], "machine", "iso"),
    ex("standingCalf", "wed", "Standing Calf Raise", 6, 10, ["calves"], [], "machine", "iso"),
    ex("cableCrunch", "wed", "Cable Crunch", 6, 10, ["abs"], [], "cable", "iso"),

    ex("inclineMachine", "fri", "Incline Machine Press", 3, 6, ["chest"], ["frontDelts", "triceps"], "machine"),
    ex("cableRow", "fri", "Seated Cable Row", 5, 9, ["midBack"], ["lats", "rearDelts", "biceps"], "cable"),
    ex("cableLateral", "fri", "Cable Lateral Raises", 7, 10, ["sideDelts"], [], "cable", "iso"),
    ex("cablePullover", "fri", "Cable Lat Pullover", 2, 4, ["lats"], [], "cable", "iso"),
    ex("facePull", "fri", "Face Pull", 5, 9, ["rearDelts"], ["upperTraps", "rotatorCuff"], "cable", "iso"),
    ex("inclineCurl", "fri", "Incline DB Curl", 2, 4, ["biceps"], [], "free", "iso"),
    ex("skullCrusher", "fri", "EZ-Bar Skull Crusher", 2, 4, ["triceps"], [], "free", "iso"),

    ex("hackSquat", "sat", "Hack Squat", 3, 6, ["quads"], ["glutes"], "machine"),
    ex("hipThrust", "sat", "Barbell Hip Thrust", 3, 5, ["glutes"], ["hamstrings"], "free"),
    ex("splitSquat", "sat", "Bulgarian Split Squat", 2, 4, ["quads"], ["glutes"], "free"),
    ex("seatedCurl", "sat", "Seated Leg Curl", 3, 7, ["hamstrings"], [], "machine", "iso"),
    ex("legExt", "sat", "Leg Extension", 2, 5, ["quads"], [], "machine", "iso"),
    ex("seatedCalf", "sat", "Seated Calf Raise", 6, 10, ["calves"], [], "machine", "iso"),
    ex("legRaise", "sat", "Hanging Leg Raise", 6, 10, ["abs"], ["hipFlexors"], "free", "iso"),
  ];

  // ---------- calendar ----------
  const MESOS = [
    { n: 1, label: "MEV to MAV build", weeks: [1, 2, 3, 4] },
    { n: 2, label: "MAV build", weeks: [5, 6, 7, 8] },
    { n: 3, label: "MAV to MRV build", weeks: [9, 10, 11, 12] },
  ];
  // Weeks whose baseline includes adds from the suggestion engine (at most +1 set per exercise per week).
  const AUTO_WEEKS = [7, 10, 11];
  const W7_ENGINE = 7; // the only engine week without a one-set-per-exercise step

  function weekInfo(w) {
    const inMeso = ((w - 1) % 4) + 1;
    const deload = inMeso === 4;
    return { week: w, meso: Math.ceil(w / 4), inMeso, deload, rir: deload ? "4–5" : String(4 - inMeso),
      load: deload ? "Loads about 10% lighter" : null };
  }

  /** "YYYY-MM-DD" → UTC ms, or null if it isn't a real date. */
  function parseDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ""));
    if (!m) return null;
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(t);
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? t : null;
  }
  const isoOf = (t) => new Date(t).toISOString().slice(0, 10);
  const addDays = (iso, n) => isoOf(parseDate(iso) + n * DAY_MS);

  /** The date itself if it's a Monday, otherwise the next Monday. null for an invalid date. */
  function snapToMonday(iso) {
    const t = parseDate(iso);
    if (t == null) return null;
    return isoOf(t + ((8 - new Date(t).getUTCDay()) % 7) * DAY_MS);
  }

  /** [{ week, start, end }] with ISO dates, Monday to Sunday. */
  const weekDates = (start) => Array.from({ length: WEEKS }, (_, i) => ({ week: i + 1, start: addDays(start, i * 7), end: addDays(start, i * 7 + 6) }));

  /** 0 before the start, 1–12 during, 13 once week 12 is over. */
  function currentWeek(start, today) {
    const days = Math.round((parseDate(today) - parseDate(start)) / DAY_MS);
    if (days < 0) return 0;
    return Math.min(WEEKS + 1, Math.floor(days / 7) + 1);
  }

  // ---------- landmarks and targets ----------
  function validateLandmark(lm) {
    const v = [lm?.mev, lm?.mav?.[0], lm?.mav?.[1], lm?.mrv];
    if (!v.every((x) => typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 60)) return "use numbers from 0 to 60";
    if (!(v[0] <= v[1] && v[1] <= v[2] && v[2] <= v[3])) return "needs MEV ≤ MAV low ≤ MAV high ≤ MRV";
    return null;
  }

  /** Target effective sets per week, index 1–12. Build weeks run linearly between each meso's anchors; deload = 50% of the week before. */
  function targetCurve(lm) {
    const [lo, hi] = lm.mav;
    const anchors = [[lm.mev, lo], [lo, hi], [hi, lm.mrv - 1]];
    const t = [null];
    for (const [a, b] of anchors) t.push(a, (a + b) / 2, b, b * 0.5);
    return t;
  }

  /** Heatmap zone: under (below MEV), low (MEV–MAV), mav, near (MAV–MRV), over (above MRV). */
  function zone(eff, lm) {
    if (eff > lm.mrv + EPS) return "over";
    if (eff > lm.mav[1] + EPS) return "near";
    if (eff >= lm.mav[0] - EPS) return "mav";
    if (eff >= lm.mev - EPS) return "low";
    return "under";
  }
  const ZONE_LABEL = { under: "Below MEV", low: "MEV to MAV", mav: "In MAV", near: "Near MRV", over: "Above MRV" };

  /** below | ontrack | ahead (more than 1 set over the curve) | above (over MRV). */
  function statusFor(eff, target, lm) {
    if (eff > lm.mrv + EPS) return "above";
    if (eff < target - EPS) return "below";
    if (eff > target + 1 + EPS) return "ahead";
    return "ontrack";
  }
  const STATUS_LABEL = { below: "Below target", ontrack: "On track", ahead: "Ahead of curve", above: "Above MRV" };

  // ---------- counting ----------
  function muscleVolumes(plan, setsOf) {
    const out = {};
    for (const m of ALL_MUSCLES) out[m.key] = { primary: 0, secondary: 0, effective: 0 };
    for (const e of plan) {
      const n = setsOf(e) || 0;
      for (const k of e.primary) out[k].primary += n;
      for (const k of e.secondary) out[k].secondary += n;
    }
    for (const v of Object.values(out)) v.effective = v.primary + SECONDARY * v.secondary;
    return out;
  }

  function dayTotals(plan, setsOf, caps) {
    const out = {};
    for (const d of LIFT_DAYS) out[d] = { sets: 0, exercises: 0 };
    for (const e of plan) {
      const n = setsOf(e) || 0;
      if (n > 0) { out[e.day].sets += n; out[e.day].exercises++; }
    }
    if (caps) for (const t of Object.values(out)) { t.overSets = caps.sets != null && t.sets > caps.sets; t.overExercises = t.exercises > caps.exercises; }
    return out;
  }

  // ---------- check-ins ----------
  const ANSWERS = { perf: ["up", "same", "down"], sore: ["recovered", "lingering"], joint: ["fine", "ache"] };

  /** follow (allow adds), hold (no adds), or mrv (treat as MRV reached). Unanswered = follow. */
  function gateFor(a) {
    if (!a) return { gate: "follow", why: [] };
    const why = [];
    if (a.perf === "down") why.push("performance down");
    if (a.sore === "lingering") why.push("soreness lingering");
    if (a.joint === "ache") why.push("joints/back ache");
    if (why.length) return { gate: "mrv", why };
    if (a.perf === "same") return { gate: "hold", why: ["performance the same"] };
    return { gate: "follow", why: [] };
  }
  function checkinGates(checkin) {
    const gates = {};
    for (const m of ALL_MUSCLES) gates[m.key] = gateFor(checkin?.[m.key]);
    return { gates, backAche: checkin?.[BACK]?.joint === "ache" };
  }

  // ---------- suggestion engine ----------
  const preferred = (e) => (e.kind === "cable" || e.kind === "machine" || e.iso ? 1 : 0);
  const roleOf = (e, k) => (e.primary.includes(k) ? 1 : e.secondary.includes(k) ? SECONDARY : 0);

  /** Primary first, then no spine caution, then cable/machine/isolation, then the day with most spare sets, then plan order. */
  function ranker(k, plan, spare) {
    const idx = new Map(plan.map((e, i) => [e.id, i]));
    return (a, b) => (roleOf(b, k) - roleOf(a, k)) || (+a.spine - +b.spine) || (preferred(b) - preferred(a))
      || (spare(b.day) - spare(a.day)) || (idx.get(a.id) - idx.get(b.id));
  }

  /**
   * What to change in `week`, given planned sets { exId: n }.
   * Adds go to muscles below the week's target, one set at a time, best-ranked exercise first; each exercise gets
   * at most `stepLimit` added sets per week. Skips exercises at their max, days at the set cap, spine-caution
   * exercises after a back ache, exercises whose primary muscle is on hold, and adds that would push any muscle past MRV.
   * `checkin` is the check-in of the week before; `prevSets` its planned sets (for the MRV re-estimate).
   */
  function suggest({ plan, week, sets, landmarks, caps, checkin = null, prevSets = null, stepLimit = 1 }) {
    const info = weekInfo(week);
    const sim = { ...sets };
    const n = (e) => sim[e.id] ?? 0;
    const vol = () => muscleVolumes(plan, n);
    const start = vol();
    const { gates, backAche } = checkinGates(checkin);
    const prevVol = prevSets ? muscleVolumes(plan, (e) => prevSets[e.id] ?? 0) : null;
    const daySets = (d) => plan.reduce((t, e) => t + (e.day === d ? n(e) : 0), 0);
    // With no set cap this still ranks the lightest day first.
    const spare = (d) => (caps.sets ?? 0) - daySets(d);

    const rows = MUSCLES.map((m) => {
      const lm = landmarks[m.key], target = targetCurve(lm)[week], planned = start[m.key].effective;
      return { key: m.key, name: m.name, planned, target, lm, gap: planned - target, status: statusFor(planned, target, lm),
        gate: gates[m.key].gate, why: gates[m.key].why, action: "ok" };
    });
    const tracked = TRACKED.map((m) => ({ key: m.key, name: m.name, planned: start[m.key].effective, tracked: true }));
    const result = { week, deload: info.deload, rows, tracked, adds: [], removes: [], backAche, earlyDeload: false };
    if (info.deload) { for (const r of rows) r.action = "deload"; return result; }

    const toAdd = [];
    for (const r of rows) {
      if (r.status === "above") {
        r.action = "remove";
        const hits = plan.filter((e) => roleOf(e, r.key) && n(e) > 0).sort(ranker(r.key, plan, spare));
        const e = hits[hits.length - 1];
        if (e) result.removes.push({ muscle: r.key, muscleName: r.name, exId: e.id, exName: e.name, day: e.day,
          from: n(e), to: n(e) - 1, muscleFrom: r.planned, muscleTo: r.planned - roleOf(e, r.key), mrv: r.lm.mrv });
      } else if (r.gate === "mrv") {
        r.action = "mrv";
        r.current = prevVol ? prevVol[r.key].effective : r.planned;
        r.suggestedMrv = Math.max(0, r.current - 1);
        result.earlyDeload = true;
      } else if (r.gate === "hold") r.action = "hold-checkin";
      else if (r.status === "ahead") r.action = "hold";
      else if (r.status === "below") { r.action = "add"; toAdd.push(r); }
    }

    const used = new Map();
    toAdd.sort((a, b) => (b.target - b.planned) - (a.target - a.planned));
    for (const r of toAdd) {
      const k = r.key;
      let skips = new Set();
      for (;;) {
        const v0 = vol();
        if (v0[k].effective >= r.target - EPS) break;
        skips = new Set();
        const ok = [];
        for (const e of plan) {
          if (!roleOf(e, k)) continue;
          const reason = n(e) <= 0 ? "dropped"
            : (used.get(e.id) ?? 0) >= stepLimit ? "step"
            : n(e) >= e.max ? "max"
            : dayFull(caps, daySets(e.day)) ? "cap"
            : backAche && e.spine ? "back"
            : e.primary.some((p) => p !== k && gates[p].gate !== "follow") ? "checkin"
            : [...e.primary.map((p) => [p, 1]), ...e.secondary.map((p) => [p, SECONDARY])]
              .some(([p, w]) => landmarks[p] && v0[p].effective + w > landmarks[p].mrv + EPS) ? "mrv"
            : null;
          if (reason) skips.add(reason); else ok.push(e);
        }
        if (!ok.length) break;
        // Primary before secondary, then the exercise with the fewest sets added so far, so a multi-set add spreads out.
        const rank = ranker(k, plan, spare);
        const e = ok.sort((a, b) => (roleOf(b, k) - roleOf(a, k)) || ((used.get(a.id) ?? 0) - (used.get(b.id) ?? 0)) || rank(a, b))[0];
        sim[e.id] = n(e) + 1;
        used.set(e.id, (used.get(e.id) ?? 0) + 1);
        const v1 = vol();
        const also = ALL_MUSCLES.filter((m) => m.key !== k && v1[m.key].effective > v0[m.key].effective)
          .map((m) => ({ key: m.key, name: m.name, from: v0[m.key].effective, to: v1[m.key].effective }));
        result.adds.push({ muscle: k, muscleName: r.name, exId: e.id, exName: e.name, day: e.day, from: sim[e.id] - 1, to: sim[e.id],
          muscleFrom: v0[k].effective, muscleTo: v1[k].effective, target: r.target, also });
      }
      r.after = vol()[k].effective;
      r.added = result.adds.filter((a) => a.muscle === k).length;
      if (r.after < r.target - EPS) {
        r.short = r.target - r.after;
        r.skips = [...skips];
        r.capBlocked = skips.has("cap") || skips.has("max");
        r.stepBlocked = skips.has("step");
        r.blockedExercises = plan.filter((e) => roleOf(e, k) && n(e) > 0 && (n(e) >= e.max || dayFull(caps, daySets(e.day))))
          .map((e) => ({ name: e.name, day: e.day, max: e.max, atMax: n(e) >= e.max, dayFull: dayFull(caps, daySets(e.day)) }));
      }
    }
    return result;
  }

  const num = (x) => String(Number(x.toFixed(1)));
  const describeAdd = (a) => `Add 1 set to ${a.exName} (${dayName(a.day)}): ${a.muscleName} ${num(a.muscleFrom)} to ${num(a.muscleTo)}, target ${num(a.target)}`;
  const describeRemove = (r) => `Remove 1 set from ${r.exName} (${dayName(r.day)}): ${r.muscleName} ${num(r.muscleFrom)} to ${num(r.muscleTo)}, MRV ${num(r.mrv)}`;

  // ---------- baseline generator ----------
  const planOf = (state) => state.plan || DEFAULT_PLAN;

  /**
   * Builds all 12 weeks. Meso 1: W1 = max(2, S−1), W2 = W3 = S. Meso 2: W5 = W6 = S, W7 = S + engine adds.
   * Meso 3: W9 = W7 as planned, W10 and W11 = previous week + engine adds. Deload = max(1, ceil(previous week / 2)),
   * or 0 if the exercise was dropped (0 sets) that week. Each week's baseline uses the previous weeks' planned
   * (override-applied) sets; overrides then replace single cells.
   * Week 7 adds as many sets as the MAV-high target needs; weeks 10 and 11 add at most one set per exercise.
   * flags: muscles still below target in an engine week (day cap, exercise max, the one-set step, MRV of another muscle, or a check-in).
   */
  function build(state) {
    const plan = planOf(state);
    const { landmarks, caps } = state;
    const base = {}, eff = {}, auto = {};
    for (const e of plan) { base[e.id] = Array(WEEKS + 1).fill(0); eff[e.id] = Array(WEEKS + 1).fill(0); auto[e.id] = Array(WEEKS + 1).fill(0); }
    const flags = [];
    const weekSets = (w) => Object.fromEntries(plan.map((e) => [e.id, eff[e.id][w]]));
    for (let w = 1; w <= WEEKS; w++) {
      const i = weekInfo(w);
      const pre = {};
      for (const e of plan) {
        let v;
        if (i.deload) { const p = eff[e.id][w - 1]; v = p > 0 ? Math.max(1, Math.ceil(p / 2)) : 0; }
        else if (i.meso === 1) v = Math.min(e.max, i.inMeso === 1 ? Math.max(2, e.sets - 1) : e.sets);
        else if (i.meso === 2) v = Math.min(e.max, e.sets);
        else v = eff[e.id][i.inMeso === 1 ? 7 : w - 1];
        pre[e.id] = v;
      }
      if (AUTO_WEEKS.includes(w)) {
        const r = suggest({ plan, week: w, sets: pre, landmarks, caps, checkin: state.checkins[w - 1], prevSets: weekSets(w - 1),
          stepLimit: w === W7_ENGINE ? Infinity : 1 });
        for (const a of r.adds) { pre[a.exId]++; auto[a.exId][w]++; }
        for (const row of r.rows) {
          if (row.short) flags.push({ week: w, muscle: row.key, name: row.name, short: row.short,
            target: row.target, blocked: row.blockedExercises, stepBlocked: !!row.stepBlocked, skips: row.skips });
        }
      }
      for (const e of plan) {
        base[e.id][w] = pre[e.id];
        const o = state.overrides[e.id]?.[w];
        eff[e.id][w] = o ?? pre[e.id];
      }
    }
    const volumes = [null];
    for (let w = 1; w <= WEEKS; w++) volumes.push(muscleVolumes(plan, (e) => eff[e.id][w]));
    const targets = Object.fromEntries(MUSCLES.map((m) => [m.key, targetCurve(landmarks[m.key])]));
    return { plan, base, eff, auto, flags, volumes, targets, weekSets,
      days: (w) => dayTotals(plan, (e) => eff[e.id][w], caps) };
  }

  /** The analysis for a week: the engine run on the planned sets, with the previous week's check-in. */
  function analyse(state, week, b = build(state)) {
    return suggest({ plan: b.plan, week, sets: b.weekSets(week), landmarks: state.landmarks, caps: state.caps,
      checkin: state.checkins[week - 1], prevSets: week > 1 ? b.weekSets(week - 1) : null });
  }

  // ---------- edits ----------
  const clampSets = (v) => Math.max(0, Math.min(10, Math.round(v)));
  const isOverridden = (state, id, w) => state.overrides[id]?.[w] != null;

  /** Sets one cell. A value equal to the baseline removes the override instead. */
  function setOverride(state, id, w, value) {
    const b = build(state);
    const v = clampSets(value);
    const o = state.overrides[id] ?? {};
    if (v === b.base[id][w]) delete o[w]; else o[w] = v;
    if (Object.keys(o).length) state.overrides[id] = o; else delete state.overrides[id];
    return state;
  }
  function resetCell(state, id, w) {
    if (state.overrides[id]) { delete state.overrides[id][w]; if (!Object.keys(state.overrides[id]).length) delete state.overrides[id]; }
    return state;
  }
  function resetWeek(state, w) {
    for (const id of Object.keys(state.overrides)) resetCell(state, id, w);
    return state;
  }

  /**
   * Adds `delta` sets to an exercise in `week`, and with `onward` also in every later build week
   * (deloads follow on their own). Adds never take an exercise past its max.
   */
  function applyChange(state, id, week, delta, onward = false) {
    const e = planOf(state).find((x) => x.id === id);
    if (!e) return state;
    const before = build(state).eff[id].slice();
    const desired = (w) => (delta > 0 ? Math.min(Math.max(e.max, before[w]), before[w] + delta) : Math.max(0, before[w] + delta));
    setOverride(state, id, week, desired(week));
    if (onward) {
      for (let w = week + 1; w <= WEEKS; w++) {
        if (weekInfo(w).deload) continue;
        if (build(state).eff[id][w] !== desired(w)) setOverride(state, id, w, desired(w));
      }
    }
    return state;
  }

  /** Sets a muscle's MRV, lowering MAV/MEV if needed so the order still holds. */
  function setMrv(state, key, value) {
    const lm = state.landmarks[key];
    const mrv = Math.max(0, Math.round(value * 2) / 2);
    const hi = Math.min(lm.mav[1], mrv), lo = Math.min(lm.mav[0], hi);
    state.landmarks[key] = { mev: Math.min(lm.mev, lo), mav: [lo, hi], mrv };
    return state;
  }

  // ---------- state, persistence, import/export ----------
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

  function defaultState(today) {
    return { version: VERSION, startDate: snapToMonday(today), landmarks: clone(DEFAULT_LANDMARKS),
      caps: { ...DEFAULT_CAPS }, plan: null, overrides: {}, checkins: {} };
  }

  function validatePlan(plan) {
    if (!Array.isArray(plan) || !plan.length) throw new Error("plan must be a non-empty list of exercises");
    const ids = new Set();
    return plan.map((e, i) => {
      const where = `plan[${i}]`;
      if (!e || typeof e !== "object") throw new Error(`${where} is not an exercise`);
      if (typeof e.id !== "string" || !/^[\w-]{1,40}$/.test(e.id) || ids.has(e.id)) throw new Error(`${where}: id must be unique letters/digits`);
      ids.add(e.id);
      if (!LIFT_DAYS.includes(e.day)) throw new Error(`${where}: day must be one of ${LIFT_DAYS.join(", ")}`);
      if (typeof e.name !== "string" || !e.name.trim() || e.name.length > 80) throw new Error(`${where}: name is required`);
      if (!isInt(e.sets, 1, 10) || !isInt(e.max, e.sets, 10)) throw new Error(`${where}: sets 1–10 and max from sets to 10`);
      const muscles = (list) => Array.isArray(list) && list.every((k) => MUSCLE_KEYS.has(k));
      if (!muscles(e.primary) || !e.primary.length || !muscles(e.secondary ?? [])) throw new Error(`${where}: unknown muscle`);
      if (!["free", "machine", "cable"].includes(e.kind)) throw new Error(`${where}: kind must be free, machine or cable`);
      return { id: e.id, day: e.day, name: e.name.trim(), sets: e.sets, max: e.max, primary: [...e.primary],
        secondary: [...(e.secondary ?? [])], kind: e.kind, iso: !!e.iso, spine: !!e.spine };
    });
  }

  /** Validates a stored or imported state. Throws with a readable message if it's unusable. */
  function normalizeState(raw, today) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("This isn't a macrocycle file.");
    if (raw.version !== VERSION && raw.version !== 1) throw new Error(`Unsupported file version (${raw.version}).`);
    const s = defaultState(today);
    if (raw.startDate != null) {
      const d = snapToMonday(raw.startDate);
      if (!d) throw new Error("startDate must be a date like 2026-12-07.");
      s.startDate = d;
    }
    if (raw.caps != null) {
      let sets = raw.caps.sets ?? null;
      if (raw.version === 1 && sets === OLD_DEFAULT_SET_CAP) sets = null;
      if (!isInt(raw.caps.exercises, 1, 20) || (sets !== null && !isInt(sets, 1, 60))) throw new Error("caps need whole numbers: exercises 1–20, sets 1–60 or no limit.");
      s.caps = { exercises: raw.caps.exercises, sets };
    }
    if (raw.landmarks != null) {
      for (const m of MUSCLES) {
        const l = raw.landmarks[m.key];
        if (l == null) continue;
        const lm = { mev: l.mev, mav: Array.isArray(l.mav) ? [l.mav[0], l.mav[1]] : [], mrv: l.mrv };
        const err = validateLandmark(lm);
        if (err) throw new Error(`${m.name} landmarks: ${err}.`);
        s.landmarks[m.key] = lm;
      }
    }
    if (raw.plan != null) s.plan = validatePlan(raw.plan);
    const ids = new Set(planOf(s).map((e) => e.id));
    for (const [id, weeks] of Object.entries(raw.overrides ?? {})) {
      if (!ids.has(id) || !weeks || typeof weeks !== "object") continue;
      const o = {};
      for (const [w, v] of Object.entries(weeks)) if (isInt(+w, 1, WEEKS) && isInt(v, 0, 10)) o[+w] = v;
      if (Object.keys(o).length) s.overrides[id] = o;
    }
    for (const [w, answers] of Object.entries(raw.checkins ?? {})) {
      if (!isInt(+w, 1, WEEKS) || !answers || typeof answers !== "object") continue;
      const week = {};
      for (const [k, a] of Object.entries(answers)) {
        if (!MUSCLE_KEYS.has(k) || !a || typeof a !== "object") continue;
        const clean = {};
        for (const [field, allowed] of Object.entries(ANSWERS)) if (allowed.includes(a[field])) clean[field] = a[field];
        if (Object.keys(clean).length) week[k] = clean;
      }
      if (Object.keys(week).length) s.checkins[+w] = week;
    }
    return s;
  }

  const exportState = (state) => JSON.stringify(state, null, 2);
  function importState(text, today) {
    let raw;
    try { raw = JSON.parse(text); } catch { throw new Error("The file isn't valid JSON."); }
    return normalizeState(raw, today);
  }

  return {
    VERSION, STORAGE_KEY, WEEKS, SECONDARY, DAYS, LIFT_DAYS, MUSCLES, TRACKED, ALL_MUSCLES, BACK, DEFAULT_LANDMARKS, DEFAULT_CAPS,
    DEFAULT_PLAN, MESOS, AUTO_WEEKS, ANSWERS, ZONE_LABEL, STATUS_LABEL,
    dayName, muscleName, weekInfo, parseDate, addDays, snapToMonday, weekDates, currentWeek,
    validateLandmark, targetCurve, zone, statusFor, muscleVolumes, dayTotals, gateFor, checkinGates,
    suggest, describeAdd, describeRemove, build, analyse, planOf,
    isOverridden, setOverride, resetCell, resetWeek, applyChange, setMrv,
    defaultState, normalizeState, exportState, importState, num,
  };
});
