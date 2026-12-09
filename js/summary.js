// Narrative summaries at the top of each page: two or three plain-language paragraphs written from the data.
// Pure functions that return an array of paragraph strings; the views escape and render them (UI.html).
// Dashboard, History and Routine read the JEFIT snapshot; Macrocycle reads the planner state (js/macro.js).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./format.js"), require("./metrics.js"), require("./muscles.js"));
  else root.Summary = factory(root.Format, root.Metrics, root.Muscles);
})(typeof globalThis !== "undefined" ? globalThis : this, function (F, M, MU) {
  const DAY = 86400;
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // ---------- wording helpers ----------
  /** "A", "A and B", "A, B and C", "A, B, C and 2 more". */
  function list(items, max = 4) {
    if (items.length > max) return `${items.slice(0, max).join(", ")} and ${items.length - max} more`;
    if (items.length <= 1) return items[0] ?? "";
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }
  const verb = (items, one, many) => (items.length === 1 ? one : many);
  /** Muscle names read lowercase mid-sentence; cap() restores the capital when a sentence starts with one. */
  const low = (name) => name.toLowerCase();
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const r1 = (x) => String(Number(x.toFixed(1)));
  // Whole minutes, rounded down like the tiles ("1h 4m", "47m").
  const minutes = (sec) => F.fmtDuration(Math.max(60, Math.floor(sec / 60) * 60));
  const ago = (days) => (days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`);
  const sum = (xs, f) => xs.reduce((t, x) => t + f(x), 0);

  const dayOf = (s) => M.dayKey(F.dateParts(s.date));
  /** A calendar day key (UTC midnight seconds) as "November 30", with the year when it isn't `thisYear`. */
  function dayText(key, thisYear) {
    const d = new Date(key * 1000);
    return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${d.getUTCFullYear() !== thisYear ? `, ${d.getUTCFullYear()}` : ""}`;
  }
  const sessionTime = (s) => s.total_time || s.workout_time || 0;

  /** Exercises by how many sessions they appear in, most first. */
  function exerciseCounts(sessions) {
    const by = new Map();
    for (const s of sessions) {
      for (const id of new Set(s.logs.map((l) => l.exercise_id))) {
        const name = s.logs.find((l) => l.exercise_id === id).exercise_name;
        const e = by.get(id) ?? { id, name, n: 0 };
        e.n++;
        by.set(id, e);
      }
    }
    return [...by.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  }

  /** The weekday (0 = Sunday) with the most sessions, and how many. */
  function topWeekday(sessions) {
    const n = Array(7).fill(0);
    for (const s of sessions) n[new Date(dayOf(s) * 1000).getUTCDay()]++;
    const max = Math.max(...n);
    return { day: n.indexOf(max), n: max };
  }

  /** One sentence per landmark zone that has muscles in it; muscles with MEV 0 and no sets are left out. */
  function zoneSentences(rows) {
    const by = (z) => rows.filter((r) => MU.zone(r, r.effective) === z).map((r) => low(r.name));
    const out = [];
    const opt = by("optimal"), mid = by("low"), high = by("high"), over = by("over");
    const under = [...by("under"), ...rows.filter((r) => r.effective <= 0 && r.mev > 0).map((r) => low(r.name))];
    out.push(opt.length ? `${list(opt)} ${verb(opt, "was", "were")} in the MAV range, where each set does the most for growth.`
      : "No muscle group averaged enough sets to reach its MAV range.");
    if (mid.length) out.push(`${list(mid)} ${verb(mid, "was", "were")} between MEV and MAV, so ${verb(mid, "it is", "they are")} growing with room for more sets.`);
    if (under.length) out.push(`${list(under)} fell below MEV, the fewest sets that still build muscle.`);
    if (high.length) out.push(`${list(high)} ${verb(high, "was", "were")} between MAV and MRV, which works for a week or two but is hard to recover from for long.`);
    if (over.length) out.push(`${list(over)} went above MRV, more than most people recover from week to week.`);
    return out.map(cap).join(" ");
  }

  // ---------- Dashboard ----------
  function dashboard({ sessions, now }) {
    if (!sessions.length) {
      return ["No workouts have synced yet. Once JEFIT has a logged workout, this page will summarize how often you train, how much volume you move and how each muscle's weekly sets compare with its volume landmarks."];
    }
    const today = M.dayKey(F.dateParts(now));
    const year = new Date(today * 1000).getUTCFullYear();
    const last30 = sessions.filter((s) => s.date >= now - 30 * DAY);
    const prev30 = sessions.filter((s) => s.date < now - 30 * DAY && s.date >= now - 60 * DAY);
    const latest = sessions[0];
    const out = [];

    // 1. The last 30 days against the 30 before.
    if (last30.length) {
      const cmp = prev30.length === last30.length ? "the same as the 30 days before"
        : `${prev30.length < last30.length ? "up" : "down"} from ${prev30.length} in the 30 days before`;
      let t = `You've trained ${F.plural(last30.length, "time")} in the last 30 days, ${cmp}, which works out to about ${r1(last30.length / 30 * 7)} workouts a week.`;
      const v = sum(last30, M.sessionVolume), pv = sum(prev30, M.sessionVolume);
      if (v > 0) {
        const d = pv > 0 ? Math.round((v - pv) / pv * 100) : null;
        t += ` Those sessions moved ${F.fmtWeight(v, 0)} of working volume${d == null ? "" : d === 0 ? ", level with the month before" : `, ${Math.abs(d)}% ${d > 0 ? "more" : "less"} than the month before`}.`;
      }
      const times = last30.map(sessionTime).filter((x) => x > 0);
      if (times.length) t += ` A typical session ran about ${minutes(sum(times, (x) => x) / times.length)}.`;
      const rec = sum(last30, (s) => s.records_broken ?? 0);
      if (rec) t += ` You broke ${F.plural(rec, "personal record")} along the way.`;
      out.push(t);
    } else {
      out.push(`You haven't logged a workout in the last 30 days. The most recent one was on ${dayText(dayOf(latest), year)}, ${ago(Math.round((today - dayOf(latest)) / DAY))}, so the charts below mostly show older training.`);
    }

    // 2. Weekly sets per muscle over the last four complete weeks.
    const thisWeek = M.periodStart(today, "week");
    const from = M.shiftPeriod(thisWeek, "week", -4);
    const in4 = sessions.filter((s) => { const k = dayOf(s); return k >= from && k < thisWeek; });
    if (in4.length) {
      const { rows } = MU.tally(in4, { weeks: 4 });
      const trained = rows.filter((r) => r.effective > 0).length;
      out.push(`Over the last four complete weeks (${F.plural(in4.length, "workout")}), ${trained} of ${rows.length} muscle groups got working sets, averaged per week. ${zoneSentences(rows)}`);
    } else {
      out.push("There were no workouts in the last four complete weeks, so there's no recent weekly volume per muscle to compare with the landmarks yet.");
    }

    // 3. Consistency and favorites.
    const weeks = new Set(sessions.map((s) => M.periodStart(dayOf(s), "week")));
    let w = weeks.has(thisWeek) ? thisWeek : M.shiftPeriod(thisWeek, "week", -1), streak = 0;
    while (weeks.has(w)) { streak++; w = M.shiftPeriod(w, "week", -1); }
    let t = `Your last workout was on ${dayText(dayOf(latest), year)} (${ago(Math.round((today - dayOf(latest)) / DAY))}).`;
    if (streak >= 2) t += ` You've trained at least once a week for ${streak} weeks in a row.`;
    const recent = last30.length ? last30 : sessions.slice(0, 10);
    const wd = topWeekday(recent);
    if (recent.length >= 3 && wd.n >= 2) t += ` ${WEEKDAYS[wd.day]} is your most common training day.`;
    const top = exerciseCounts(recent).slice(0, 3);
    if (top.length) {
      t += ` ${last30.length ? "In the last 30 days your" : "Lately your"} most frequent ${verb(top, "exercise was", "exercises were")} ${list(top.map((e) => `${e.name} (${F.plural(e.n, "session")})`))}.`;
    }
    out.push(t);
    return out;
  }

  // ---------- History ----------
  /** `days` is the range length in days, or "all". `sessions` are the ones in range, newest first. */
  function history({ sessions, all, days, now }) {
    const span = days === "all" ? "on record" : `in the last ${days} days`;
    if (!sessions.length) {
      return [`No workouts were logged ${span}. Pick a longer range above to see more of your history.`];
    }
    const year = new Date(M.dayKey(F.dateParts(now)) * 1000).getUTCFullYear();
    const oldest = sessions[sessions.length - 1];
    const spanDays = days === "all" ? Math.max(7, (now - oldest.date) / DAY) : days;
    const out = [];

    // 1. Totals.
    const sets = sum(sessions, M.sessionSets), vol = sum(sessions, M.sessionVolume);
    const times = sessions.map(sessionTime).filter((x) => x > 0);
    const total = sum(times, (x) => x);
    let t = days === "all"
      ? `You've logged ${F.plural(sessions.length, "workout")} since ${dayText(dayOf(oldest), year)}, about ${r1(sessions.length / spanDays * 7)} a week.`
      : `You logged ${F.plural(sessions.length, "workout")} ${span}, about ${r1(sessions.length / spanDays * 7)} a week.`;
    t += ` Together they add up to ${F.plural(sets, "working set")}${vol > 0 ? ` and ${F.fmtWeight(vol, 0)} of volume` : ""}${total > 0 ? `, over ${minutes(total)} of training` : ""}.`;
    if (times.length) t += ` The average workout lasted about ${minutes(total / times.length)} with ${Math.round(sets / sessions.length)} working sets.`;
    out.push(t);

    // 2. Patterns: weekday, busiest month, longest break.
    const parts = [];
    const wd = topWeekday(sessions);
    if (sessions.length >= 3) parts.push(`${WEEKDAYS[wd.day]} was your most common training day, with ${F.plural(wd.n, "workout")}.`);
    if (spanDays >= 60) {
      const months = new Map();
      for (const s of sessions) { const k = M.periodStart(dayOf(s), "month"); months.set(k, (months.get(k) ?? 0) + 1); }
      const [mk, mn] = [...months.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
      if (months.size > 1) parts.push(`Your busiest month was ${F.fmtMonth(mk)}, with ${F.plural(mn, "workout")}.`);
    }
    if (sessions.length >= 2) {
      let gap = 0, a = null, b = null;
      for (let i = 0; i < sessions.length - 1; i++) {
        const g = Math.round((dayOf(sessions[i]) - dayOf(sessions[i + 1])) / DAY);
        if (g > gap) { gap = g; a = sessions[i + 1]; b = sessions[i]; }
      }
      if (gap > 1) parts.push(`The longest break between workouts was ${gap} days, from ${dayText(dayOf(a), year)} to ${dayText(dayOf(b), year)}.`);
      else parts.push("You never went more than a day between workouts in this range.");
    }
    if (parts.length) out.push(parts.join(" "));

    // 3. Exercises, longest session and records.
    const counts = exerciseCounts(sessions);
    const top = counts.slice(0, 3);
    t = `You did ${F.plural(counts.length, "different exercise")}. The regulars were ${list(top.map((e) => `${e.name} (${F.plural(e.n, "workout")})`))}.`;
    const longest = sessions.reduce((m, s) => (sessionTime(s) > sessionTime(m) ? s : m), sessions[0]);
    if (sessionTime(longest) > 0 && sessions.length > 1) t += ` Your longest session was on ${dayText(dayOf(longest), year)} at ${minutes(sessionTime(longest))}.`;
    const rec = sum(sessions, (s) => s.records_broken ?? 0);
    if (rec) t += ` You broke ${F.plural(rec, "personal record")} ${days === "all" ? "in total" : "in this period"}.`;
    out.push(t);
    return out;
  }

  // ---------- Routine ----------
  function routine({ routine: r, sessions, now }) {
    if (!r) return [];
    const train = r.days.filter((d) => !d.rest_day);
    const rest = r.days.length - train.length;
    const des = train.flatMap((d) => d.day_exercises);
    const nSets = sum(des, (de) => de.sets.length);
    const est = train.map((d) => d.estimated_duration).filter((x) => x > 0);
    const out = [];

    // 1. Shape of the routine.
    let t = `${r.name} has ${F.plural(train.length, "training day")}${rest ? ` and ${F.plural(rest, "rest day")}` : ""}${train.length ? `: ${list(train.map((d) => d.name), 7)}` : ""}.`;
    t += ` One full rotation is ${F.plural(des.length, "exercise")} and ${F.plural(nSets, "set")}`;
    t += est.length ? `, and JEFIT estimates about ${minutes(sum(est, (x) => x) / est.length)} per training day.` : ".";
    out.push(t);

    // 2. Planned sets per muscle for one rotation, counted like the dashboard chart.
    const pseudo = [{ logs: des.filter((de) => de.exercise).map((de) => ({ exercise_id: de.exercise.id, exercise_name: de.exercise.name,
      record_type: "weight_and_reps", log_sets: de.sets.map(() => ({ type: "default" })) })) }];
    const { rows, unmapped } = MU.tally(pseudo, { weeks: 1 });
    const ranked = rows.filter((x) => x.effective > 0).sort((a, b) => b.effective - a.effective);
    if (ranked.length) {
      t = `Per rotation, the most sets go to ${list(ranked.slice(0, 3).map((x) => `${x.name.toLowerCase()} (${r1(x.effective)})`))}, counting a muscle that only assists as half a set.`;
      const none = rows.filter((x) => x.effective <= 0 && x.mev > 0).map((x) => x.name.toLowerCase());
      const under = rows.filter((x) => x.effective > 0 && x.effective < x.mev).map((x) => x.name.toLowerCase());
      if (none.length) t += ` ${cap(list(none))} ${verb(none, "gets", "get")} no sets at all.`;
      if (under.length) t += ` If you run it once a week, ${list(under)} would stay below MEV, the fewest sets that still build muscle.`;
      if (unmapped.length) t += ` ${F.plural(unmapped.length, "exercise")} couldn't be matched to a muscle and ${verb(unmapped, "isn't", "aren't")} counted.`;
      out.push(t);
    }

    // 3. How the last 30 days line up with the routine.
    const last30 = sessions.filter((s) => s.date >= now - 30 * DAY);
    const planned = new Map(des.filter((de) => de.exercise).map((de) => [de.exercise.id, de.exercise.name]));
    if (!last30.length) {
      out.push("You haven't logged a workout in the last 30 days, so there's nothing recent to compare with the routine yet.");
    } else if (planned.size) {
      const logged = new Set(last30.flatMap((s) => s.logs.map((l) => l.exercise_id)));
      const done = [...planned.keys()].filter((id) => logged.has(id));
      const missing = [...planned.entries()].filter(([id]) => !logged.has(id)).map(([, name]) => name);
      t = `In the last 30 days you logged ${done.length} of the routine's ${F.plural(planned.size, "exercise")} across ${F.plural(last30.length, "workout")}.`;
      if (missing.length) t += ` Not done lately: ${list(missing)}.`;
      const extras = exerciseCounts(last30).filter((e) => !planned.has(e.id)).slice(0, 3);
      if (extras.length) t += ` You also did ${list(extras.map((e) => e.name))}, which ${verb(extras, "isn't", "aren't")} in the routine.`;
      out.push(t);
    }
    return out;
  }

  // ---------- Macrocycle ----------
  /** `MC` is js/macro.js, `b` its build(state), `today` a "YYYY-MM-DD" string. */
  function macro({ MC, state, b, today }) {
    const dates = MC.weekDates(state.startDate);
    const cur = MC.currentWeek(state.startDate, today);
    const long = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `${MONTHS[m - 1]} ${d}${y !== Number(today.slice(0, 4)) ? `, ${y}` : ""}`; };
    const end = dates[MC.WEEKS - 1].end;
    const out = [];

    // 1. Where you are in the 12 weeks.
    if (cur === 0) {
      out.push(`Your 12-week macrocycle starts on Monday, ${long(state.startDate)} and runs through ${long(end)}. It's three 4-week blocks of three build weeks and a deload (weeks 4, 8 and 12). The first block starts each muscle near MEV with 3 reps in reserve (RIR), and each later block pushes volume higher, toward MRV in the last one.`);
    } else if (cur > MC.WEEKS) {
      out.push(`All 12 weeks finished on ${long(end)}. Before starting the next macrocycle, re-estimate your landmarks in Settings: raise MRV for muscles that kept progressing and recovered well, and lower it where you stalled, stayed sore or felt your joints.`);
    } else {
      const i = MC.weekInfo(cur);
      const meso = MC.MESOS[i.meso - 1];
      let t = i.deload
        ? `You're in week ${cur} of 12, the deload week that ends meso ${i.meso}: about half the sets of last week at ${i.rir} reps in reserve, with loads about 10% lighter.`
        : `You're in week ${cur} of 12, build week ${i.inMeso} of meso ${i.meso} (${meso.label}), training at ${i.rir} ${i.rir === "1" ? "rep" : "reps"} in reserve.`;
      const next = MESOS_DELOADS.find((w) => w > cur);
      if (next) t += ` The next deload is week ${next}, starting ${long(dates[next - 1].start)}.`;
      t += ` The macrocycle ends ${long(end)}.`;
      out.push(t);
    }

    // 2. The plan for this week (or week 1 before the start, week 12 after the end).
    const W = Math.min(MC.WEEKS, Math.max(1, cur));
    const r = MC.analyse(state, W, b);
    const daySets = Object.values(b.days(W)).map((d) => d.sets).filter((n) => n > 0);
    const total = sum(daySets, (n) => n);
    let t = `${cur >= 1 && cur <= MC.WEEKS ? "This week" : `Week ${W}`} plans ${F.plural(total, "set")} over ${F.plural(daySets.length, "lifting day")}${daySets.length ? ` (${Math.min(...daySets)} to ${Math.max(...daySets)} a session)` : ""}.`;
    if (r.deload) {
      t += " It's a deload, so every muscle drops to about half the sets of the week before.";
    } else {
      const names = (st) => r.rows.filter((x) => x.status === st).map((x) => low(x.name));
      const on = names("ontrack"), ahead = names("ahead"), below = names("below"), above = names("above");
      t += ` ${on.length} of ${r.rows.length} muscles are on target for the week.`;
      if (ahead.length) t += ` ${cap(list(ahead))} ${verb(ahead, "is", "are")} ahead of the curve.`;
      if (below.length) t += ` ${cap(list(below))} ${verb(below, "is", "are")} below target.`;
      if (above.length) t += ` ${cap(list(above))} ${verb(above, "is", "are")} planned above MRV.`;
      const changes = r.adds.length + r.removes.length;
      if (changes) t += ` The analysis at the bottom lists ${F.plural(changes, "suggested change")}.`;
    }
    const short = [...new Set(b.flags.map((f) => low(f.name)))];
    if (short.length) {
      const weeks = [...new Set(b.flags.map((f) => f.week))].sort((x, y) => x - y);
      t += ` Across the plan, ${list(short)} can't reach ${verb(short, "its", "their")} target in week${weeks.length > 1 ? "s" : ""} ${list(weeks.map(String))}; progress ${verb(short, "it", "them")} through load or fewer reps in reserve there.`;
    }
    out.push(t);

    // 3. Check-ins and hand edits.
    const edits = sum(Object.values(state.overrides), (o) => Object.keys(o).length);
    const editText = edits ? ` You've changed ${F.plural(edits, "planned cell")} by hand; the weeks after an edit build on it.`
      : " The plan is still the generated baseline; edit any cell to make it yours.";
    if (cur > MC.WEEKS) {
      const weeks = Object.values(state.checkins).filter((c) => Object.keys(c).length).length;
      const mrvHits = new Set();
      for (const c of Object.values(state.checkins)) {
        const { gates } = MC.checkinGates(c);
        for (const k of Object.keys(c)) if (gates[k].gate === "mrv") mrvHits.add(k);
      }
      const nameOf = new Map(MC.ALL_MUSCLES.map((m) => [m.key, low(m.name)]));
      let c = weeks ? `You recorded check-ins for ${F.plural(weeks, "week")} of the 12.` : "No weekly check-ins were recorded this time.";
      if (mrvHits.size) c += ` ${cap(list([...mrvHits].map((k) => nameOf.get(k))))} reached MRV at least once; start ${verb([...mrvHits], "that muscle", "those muscles")} a little lower next time.`;
      out.push(c + editText);
    } else if (cur <= 1) {
      out.push(`Each week, fill in a check-in for every muscle: performance, soreness and joints. It steers the next week. Muscles that improve and recover get the planned adds, "Same" holds them where they are, and a drop in performance, lingering soreness or an ache counts as reaching MRV and suggests an early deload.${editText}`);
    } else {
      const prev = cur - 1;
      const ci = state.checkins[prev] ?? {};
      const answered = Object.keys(ci).length;
      if (!answered) {
        out.push(`You haven't recorded a check-in for week ${prev} yet. Fill it in below; this week's adds follow it, and without it every muscle follows the curve.${editText}`);
      } else {
        const { gates, backAche } = MC.checkinGates(ci);
        const nameOf = new Map(MC.ALL_MUSCLES.map((m) => [m.key, low(m.name)]));
        const by = (g) => Object.keys(gates).filter((k) => ci[k] && gates[k].gate === g).map((k) => nameOf.get(k));
        const hold = by("hold"), mrv = by("mrv");
        let c = `Your week ${prev} check-in covers ${F.plural(answered, "muscle")}.`;
        if (!hold.length && !mrv.length) c += " Everything you answered is progressing and recovering, so this week follows the curve.";
        if (hold.length) c += ` ${cap(list(hold))} ${verb(hold, "holds", "hold")} at last week's sets because performance stayed the same.`;
        if (mrv.length) c += ` ${cap(list(mrv))} ${verb(mrv, "has", "have")} reached MRV, so no sets are added there and an early deload is worth considering.`;
        if (backAche) c += " The back ache also blocks adds on spine-loading exercises.";
        out.push(c + editText);
      }
    }
    return out;
  }
  const MESOS_DELOADS = [4, 8, 12];

  return { dashboard, history, routine, macro, list };
});
