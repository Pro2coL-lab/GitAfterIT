// Macrocycle planner page (#/macro). The rules live in js/macro.js; this file renders them and handles input.
// Everything you change (start date, settings, edited sets, check-ins) is saved in this browser's localStorage.
// app.js calls MacroView.view() for the route. Edits redraw only the #macro element.
(function () {
  const { html, raw } = window.UI;
  const MC = window.Macro;
  const { niceTicks } = window.Charts;
  const num = MC.num;

  // ---------- state ----------
  const pad = (n) => String(n).padStart(2, "0");
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

  function load() {
    try {
      const text = localStorage.getItem(MC.STORAGE_KEY);
      if (text) return MC.importState(text, todayISO());
    } catch (e) { console.warn("Macrocycle: saved plan ignored:", e.message); }
    return MC.defaultState(todayISO());
  }
  let state = load();
  // View-only choices; not saved.
  const ui = { checkinWeek: null, analysisWeek: null, muscle: "chest", settingsOpen: false, settingsErrors: [], notice: null };

  function save() {
    try { localStorage.setItem(MC.STORAGE_KEY, MC.exportState(state)); }
    catch { ui.notice = { error: true, text: "Couldn't save on this device (storage is blocked or full). Use Export JSON to keep a copy." }; }
  }

  // ---------- formatting ----------
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const parts = (iso) => { const d = new Date(MC.parseDate(iso)); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay() }; };
  const fmtDay = (iso) => { const p = parts(iso); return `${MONTHS[p.m]} ${p.d}`; };
  const fmtLong = (iso) => { const p = parts(iso); return `${WEEKDAYS[p.wd]} ${MONTHS[p.m]} ${p.d}, ${p.y}`; };
  const fmtRange = (a, b) => (parts(a).m === parts(b).m ? `${fmtDay(a)}–${parts(b).d}` : `${fmtDay(a)} – ${fmtDay(b)}`);
  const weekLabel = (w, dates) => `Week ${w} · ${fmtRange(dates[w - 1].start, dates[w - 1].end)}`;
  const muscleList = (keys) => keys.map(MC.muscleName).join(", ");
  const STATUS_GLYPH = { below: "▼", ontrack: "✓", ahead: "▲", above: "‼" };
  const ZONE_GLYPH = { under: "↓", low: "·", mav: "✓", near: "!", over: "‼" };
  const GATE_TEXT = { follow: "Follow the curve", hold: "Hold (no adds)", mrv: "MRV reached: no adds" };
  const BLOCK_TEXT = { cap: "day at its set cap", max: "exercise at its max", back: "spine caution after a back ache",
    checkin: "a held muscle on the same exercise", mrv: "would push another muscle past MRV", step: "already +1 set this week", dropped: "exercise set to 0" };

  // ---------- sections ----------
  function header(dates, cur) {
    const start = state.startDate, end = dates[11].end;
    const where = cur === 0 ? `Starts ${fmtLong(start)}.`
      : cur > MC.WEEKS ? "All 12 weeks are done."
      : (() => { const i = MC.weekInfo(cur); return `This is week ${cur}: meso ${i.meso}, ${i.deload ? "deload week" : `build week ${i.inMeso}`}, RIR ${i.rir}${i.load ? `, ${i.load.toLowerCase()}` : ""}.`; })();
    return html`
      <div class="card mc-head">
        <div class="mc-start">
          <label for="mc-start"><strong>Start date</strong></label>
          <input type="date" id="mc-start" data-mc="start" value="${start}" aria-describedby="mc-range">
          <p class="small" id="mc-range"><strong>${fmtLong(start)} – ${fmtLong(end)}</strong> <span class="muted">· ${where}</span></p>
        </div>
        ${ui.snapNote ? html`<p class="small callout" role="status">${ui.snapNote}</p>` : ""}
        <div class="mc-tools" role="group" aria-label="Plan file">
          <button type="button" class="btn" data-mc="export">Export JSON</button>
          <button type="button" class="btn" data-mc="import">Import JSON</button>
          <input type="file" id="mc-import" class="sr-only" accept="application/json,.json" tabindex="-1" aria-hidden="true">
          <button type="button" class="btn danger" data-mc="reset">Reset</button>
        </div>
        ${ui.notice ? html`<p class="small ${ui.notice.error ? "error-text" : "muted"}" role="status">${ui.notice.text}</p>` : ""}
        ${settings()}
      </div>`;
  }

  function settings() {
    const lmInput = (k, field, value, label) => html`<input type="number" id="lm-${k}-${field}" min="0" max="60" step="0.5" value="${value}" aria-label="${MC.muscleName(k)} ${label}">`;
    return html`
      <details id="mc-settings" class="mc-settings"${ui.settingsOpen ? raw(" open") : ""}>
        <summary>Settings: volume landmarks and day cap</summary>
        <fieldset class="mt-s">
          <legend>Day cap (per session)</legend>
          <label>Max exercises <input type="number" id="mc-cap-ex" min="1" max="20" step="1" value="${state.caps.exercises}"></label>
          <label>Max sets <input type="number" id="mc-cap-sets" min="1" max="60" step="1" placeholder="No limit" aria-describedby="mc-cap-sets-help" value="${state.caps.sets ?? ""}"></label>
          <p id="mc-cap-sets-help" class="small muted">Leave Max sets blank for no limit (the default), so sessions grow with the target curve. Set a number if long sessions are a problem.</p>
        </fieldset>
        <p class="small mt">Volume landmarks are <strong>starting estimates</strong> in effective sets per week (primary sets + ½ × secondary sets), not quotes from the book. Adjust them as you learn how you recover.</p>
        <div class="scroll-x"><table class="small mc-lm">
          <thead><tr><th scope="col">Muscle</th><th scope="col">MEV</th><th scope="col">MAV low</th><th scope="col">MAV high</th><th scope="col">MRV</th></tr></thead>
          <tbody>${MC.MUSCLES.map((m) => { const lm = state.landmarks[m.key]; return html`
            <tr><th scope="row">${m.name}</th><td>${lmInput(m.key, "mev", lm.mev, "MEV")}</td><td>${lmInput(m.key, "lo", lm.mav[0], "MAV low")}</td>
              <td>${lmInput(m.key, "hi", lm.mav[1], "MAV high")}</td><td>${lmInput(m.key, "mrv", lm.mrv, "MRV")}</td></tr>`; })}
          </tbody>
        </table></div>
        <p class="small muted">Tracked without targets: ${MC.TRACKED.map((m) => m.name).join(", ")}.</p>
        ${ui.settingsErrors.length ? html`<ul class="small error-text" role="alert">${ui.settingsErrors.map((e) => html`<li>${e}</li>`)}</ul>` : ""}
        <div class="mc-tools mt-s">
          <button type="button" class="btn primary" data-mc="save-settings">Save settings</button>
          <button type="button" class="btn" data-mc="default-landmarks">Restore default estimates</button>
        </div>
      </details>`;
  }

  function exerciseMeta(e) {
    const bits = [`P: ${muscleList(e.primary)}`];
    if (e.secondary.length) bits.push(`S: ${muscleList(e.secondary)}`);
    bits.push(`max ${e.max}`);
    if (e.spine) bits.push("spine caution");
    return bits.join(" · ");
  }

  function mesoSection(meso, b, dates, cur) {
    const weeks = meso.weeks;
    const first = dates[weeks[0] - 1].start, last = dates[weeks[3] - 1].end;
    const caps = state.caps;
    const dayTotals = Object.fromEntries(weeks.map((w) => [w, b.days(w)]));
    const weekHasOv = (w) => b.plan.some((e) => MC.isOverridden(state, e.id, w));
    const flags = b.flags.filter((f) => weeks.includes(f.week));
    const cols = weeks.length + 1;

    const head = html`<tr><th scope="col" class="ex-col">Exercise</th>${weeks.map((w) => {
      const i = MC.weekInfo(w);
      return html`<th scope="col" class="wk${w === cur ? " now" : ""}${i.deload ? " deload" : ""}">
        <div><strong>Week ${w}</strong>${w === cur ? html` <span class="now-tag">This week</span>` : ""}</div>
        <div class="small muted">${fmtRange(dates[w - 1].start, dates[w - 1].end)}</div>
        <div class="small">${i.deload ? html`<span class="deload-tag">Deload</span> RIR 4–5 · loads ~10% lighter` : `Build ${i.inMeso} · RIR ${i.rir}`}</div>
        ${weekHasOv(w) ? html`<button type="button" class="link small" data-mc="reset-week" data-week="${w}">Reset week ${w}</button>` : ""}
      </th>`;
    })}</tr>`;

    const body = MC.DAYS.map((d) => {
      if (d.swim) return html`<tr class="day-row swim"><th scope="rowgroup" colspan="${cols}">${d.dow} · ${d.name} <span class="muted small">· not counted toward lifting volume</span></th></tr>`;
      const exs = b.plan.filter((e) => e.day === d.key);
      return html`
        <tr class="day-row"><th scope="rowgroup" colspan="${cols}">${d.dow} · ${d.name}</th></tr>
        ${exs.map((e) => html`
          <tr>
            <th scope="row" class="ex">${e.name}<span class="meta">${exerciseMeta(e)}</span></th>
            ${weeks.map((w) => {
              const v = b.eff[e.id][w], base = b.base[e.id][w], ov = MC.isOverridden(state, e.id, w), add = b.auto[e.id][w];
              const label = `${e.name}, week ${w} sets${ov ? `, edited (baseline ${base})` : ""}`;
              return html`<td class="cell${ov ? " ov" : ""}${w === cur ? " now" : ""}">
                <input type="number" id="c-${e.id}-${w}" data-mc="cell" data-ex="${e.id}" data-week="${w}" min="0" max="10" step="1" inputmode="numeric" value="${v}" aria-label="${label}">
                ${ov ? html`<span class="ov-tag" title="Edited. Baseline is ${base}.">edited</span><button type="button" class="cell-reset" data-mc="reset-cell" data-ex="${e.id}" data-week="${w}" aria-label="Reset ${e.name} week ${w} to baseline ${base}" title="Reset to baseline (${base})">↺</button>`
                  : add ? html`<span class="auto-tag" title="Added by the suggestion engine">+${add} auto</span>` : ""}
                ${v > e.max ? html`<span class="warn-tag">over max ${e.max}</span>` : ""}
              </td>`;
            })}
          </tr>`)}
        <tr class="day-total"><th scope="row">${d.dow} total</th>${weeks.map((w) => {
          const t = dayTotals[w][d.key];
          const over = [t.overSets && `over ${caps.sets}-set cap`, t.overExercises && `over ${caps.exercises}-exercise cap`].filter(Boolean);
          return html`<td class="${over.length ? "warn" : ""}${w === cur ? " now" : ""}">${caps.sets == null ? t.sets : `${t.sets}/${caps.sets}`} sets · ${t.exercises}/${caps.exercises} ex${over.length ? html`<br><span>⚠ ${over.join(", ")}</span>` : ""}</td>`;
        })}</tr>`;
    });

    return html`
      <section class="mc-meso" aria-labelledby="meso-${meso.n}-h">
        <h2 id="meso-${meso.n}-h">Meso ${meso.n} · ${meso.label} <span class="muted small">· weeks ${weeks[0]}–${weeks[3]} · ${fmtDay(first)} – ${fmtDay(last)}</span></h2>
        ${flags.length ? capFlags(flags) : ""}
        <div class="card scroll-x">
          <table class="mc-grid">
            <caption class="sr-only">Planned sets per exercise for meso ${meso.n}, grouped by training day. Edit any number from 0 to 10.</caption>
            <thead>${head}</thead>
            <tbody>${body}</tbody>
          </table>
        </div>
      </section>`;
  }

  // What to do when adds are blocked: a full day needs a higher set cap, an exercise at its max needs a higher max or another exercise.
  function limitAdvice(blocked, skips = [], notes = true) {
    const day = blocked.some((b) => b.dayFull), max = !skips.includes("mrv") && blocked.some((b) => b.atMax && b.max < 10);
    const said = !notes ? [] : [skips.includes("mrv") && "More sets here would push a secondary muscle past its MRV.",
      skips.includes("step") && "Weeks 10 and 11 add at most one set per exercise."].filter(Boolean);
    const fixes = [day && "raise the day set cap in Settings", max && "raise those exercises' max sets"].filter(Boolean);
    const first = fixes.length ? fixes.join(", or ") : "";
    return [...said, (first ? first[0].toUpperCase() + first.slice(1) + ", or progress" : "Progress") + " through load or fewer RIR instead."].join(" ");
  }

  function capFlags(flags) {
    const byWeek = new Map();
    for (const f of flags) { if (!byWeek.has(f.week)) byWeek.set(f.week, []); byWeek.get(f.week).push(f); }
    return html`<div class="callout small mb-s" role="note">
      <strong>⚠ Limits blocked planned adds.</strong>
      <ul>${[...byWeek].map(([w, list]) => html`<li>Week ${w}: ${list.map((f) => `${f.name} ${num(f.short)} below ${num(f.target)}`).join("; ")}.</li>`)}</ul>
      ${limitAdvice(flags.flatMap((f) => f.blocked || []), flags.flatMap((f) => f.skips || []))}
    </div>`;
  }

  function completeCard(cur, dates) {
    if (cur <= MC.WEEKS) return html`<p class="small muted mt">After week 12 (ends ${fmtLong(dates[11].end)}) this page will remind you to re-estimate your landmarks.</p>`;
    return html`
      <div class="card mc-done mt" role="status">
        <h2>Macrocycle complete: re-estimate landmarks</h2>
        <p>You've finished all 12 weeks. Before you start the next macrocycle, update your landmarks in Settings:</p>
        <ul>
          <li>Muscles that kept progressing at their highest volume: raise MAV and MRV by 1–2 sets.</li>
          <li>Muscles that stalled, stayed sore or ached: lower MRV to the volume where that started.</li>
          <li>Start the next meso near your new MEV, then pick a new start date.</li>
        </ul>
      </div>`;
  }

  // ---------- heatmap and chart ----------
  function heatmap(b, cur) {
    const weeks = Array.from({ length: MC.WEEKS }, (_, i) => i + 1);
    const row = (m, tracked) => html`<tr><th scope="row">${m.name}${tracked ? html` <span class="muted small">(tracked)</span>` : ""}</th>${weeks.map((w) => {
      const v = b.volumes[w][m.key].effective;
      if (tracked) return html`<td class="hz z-tracked${w === cur ? " now" : ""}" title="${m.name} · week ${w}: ${num(v)} effective sets (no target)">${num(v)}</td>`;
      const lm = state.landmarks[m.key], z = MC.zone(v, lm), t = b.targets[m.key][w];
      const tip = `${m.name} · week ${w}: ${num(v)} effective sets · target ${num(t)} · ${MC.ZONE_LABEL[z]} (MEV ${num(lm.mev)}, MAV ${num(lm.mav[0])}–${num(lm.mav[1])}, MRV ${num(lm.mrv)})`;
      return html`<td class="hz z-${z}${w === cur ? " now" : ""}" title="${tip}">${num(v)}<span class="zg" aria-hidden="true">${ZONE_GLYPH[z]}</span><span class="sr-only">, ${MC.ZONE_LABEL[z]}, target ${num(t)}</span></td>`;
    })}</tr>`;
    return html`
      <h2 id="mc-heat-h">Muscle volume by week</h2>
      <div class="card">
        <p class="small muted">Effective sets per week (primary + ½ × secondary) from the plan above. Hover a cell for that week's target.</p>
        <div class="scroll-x"><table class="mc-heat" aria-labelledby="mc-heat-h">
          <thead><tr><th scope="col">Muscle</th>${weeks.map((w) => html`<th scope="col" class="${w === cur ? "now" : ""}${MC.weekInfo(w).deload ? " deload" : ""}">W${w}${MC.weekInfo(w).deload ? html`<span class="sr-only"> (deload)</span><span aria-hidden="true">ᴰ</span>` : ""}</th>`)}</tr></thead>
          <tbody>${MC.MUSCLES.map((m) => row(m, false))}${MC.TRACKED.map((m) => row(m, true))}</tbody>
        </table></div>
        <div class="legend small muted">
          ${Object.entries(MC.ZONE_LABEL).map(([z, l]) => html`<span><i class="sw hz z-${z}">${ZONE_GLYPH[z]}</i>${l}</span>`)}
          <span>ᴰ = deload week</span>
        </div>
        ${muscleChart(b)}
      </div>`;
  }

  function muscleChart(b) {
    const k = ui.muscle;
    const lm = state.landmarks[k];
    const W = 600, H = 260, P = { top: 10, right: 12, bottom: 28, left: 40 };
    const vals = Array.from({ length: MC.WEEKS }, (_, i) => b.volumes[i + 1][k].effective);
    const tg = b.targets[k].slice(1);
    const ticks = niceTicks(0, Math.max(lm.mrv + 2, ...vals, ...tg), 5);
    const top = ticks[ticks.length - 1];
    const iw = W - P.left - P.right, ih = H - P.top - P.bottom;
    const x = (i) => P.left + (iw * (i + 0.5)) / MC.WEEKS;
    const y = (v) => P.top + ih - (Math.min(v, top) / top) * ih;
    const band = (cls, a, bb) => (bb > a ? html`<rect class="band ${cls}" x="${P.left}" width="${iw}" y="${y(bb)}" height="${y(a) - y(bb)}"/>` : "");
    const path = (arr) => arr.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const name = MC.muscleName(k);
    const summary = `${name}: planned effective sets by week ${vals.map((v, i) => `W${i + 1} ${num(v)}`).join(", ")}. MEV ${lm.mev}, MAV ${lm.mav[0]} to ${lm.mav[1]}, MRV ${lm.mrv}.`;
    return html`
      <div class="row mt">
        <strong>One muscle across the macrocycle</strong>
        <label class="small">Muscle <select id="mc-muscle" data-mc="muscle">${MC.MUSCLES.map((m) => html`<option value="${m.key}"${m.key === k ? raw(" selected") : ""}>${m.name}</option>`)}</select></label>
      </div>
      <div class="chart mc-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${summary}">
        ${band("b-under", 0, lm.mev)}${band("b-low", lm.mev, lm.mav[0])}${band("b-mav", lm.mav[0], lm.mav[1])}${band("b-high", lm.mav[1], lm.mrv)}${band("b-over", lm.mrv, top)}
        ${ticks.map((t) => html`<line class="grid" x1="${P.left}" x2="${W - P.right}" y1="${y(t)}" y2="${y(t)}"/><text class="tick" x="${P.left - 6}" y="${y(t) + 4}" text-anchor="end">${t}</text>`)}
        <line class="mrv" x1="${P.left}" x2="${W - P.right}" y1="${y(lm.mrv)}" y2="${y(lm.mrv)}"/>
        ${vals.map((_, i) => html`<text class="tick" x="${x(i)}" y="${H - 8}" text-anchor="middle">W${i + 1}</text>`)}
        <path class="target" d="${path(tg)}"/>
        <path class="line" d="${path(vals)}"/>
        ${vals.map((v, i) => html`<circle class="dot" r="4" cx="${x(i)}" cy="${y(v)}"><title>Week ${i + 1}: ${num(v)} sets, target ${num(tg[i])}</title></circle>`)}
      </svg></div>
      <div class="legend small muted">
        <span><i class="sw line-sw"></i>Planned</span><span><i class="sw target-sw"></i>Target curve (dashed)</span>
        <span><i class="sw b-under"></i>Below MEV</span><span><i class="sw b-low"></i>MEV–MAV</span><span><i class="sw b-mav"></i>MAV</span>
        <span><i class="sw b-high"></i>MAV–MRV</span><span><i class="sw mrv"></i>MRV</span>
      </div>`;
  }

  // ---------- check-in ----------
  function weekSelect(id, action, selected, dates, label) {
    return html`<label class="small" for="${id}">${label}</label>
      <select id="${id}" data-mc="${action}">${dates.map((d) => html`<option value="${d.week}"${d.week === selected ? raw(" selected") : ""}>${weekLabel(d.week, dates)}${MC.weekInfo(d.week).deload ? " (deload)" : ""}</option>`)}</select>`;
  }

  function checkin(dates, w) {
    const answers = state.checkins[w] ?? {};
    const QUESTIONS = [
      ["perf", "Performance vs last week", [["up", "Up"], ["same", "Same"], ["down", "Down"]]],
      ["sore", "Soreness", [["recovered", "Recovered"], ["lingering", "Lingering"]]],
      ["joint", "Joints/back", [["fine", "Fine"], ["ache", "Ache"]]],
    ];
    const row = (m) => {
      const a = answers[m.key] ?? {};
      const g = MC.gateFor(answers[m.key]);
      const tracked = !state.landmarks[m.key];
      return html`<tr>
        <th scope="row">${m.name}${m.key === MC.BACK ? html`<span class="meta">Ache here also blocks adds on spine-caution exercises</span>` : ""}</th>
        ${QUESTIONS.map(([field, q, opts]) => html`<td><fieldset class="seg"><legend class="sr-only">${m.name}: ${q}</legend>
          ${opts.map(([v, l]) => html`<label><input type="radio" id="ci-${m.key}-${field}-${v}" name="ci-${m.key}-${field}" data-mc="ci" data-muscle="${m.key}" data-field="${field}" value="${v}"${a[field] === v ? raw(" checked") : ""}>${l}</label>`)}
        </fieldset></td>`)}
        <td class="small nowrap gate-${g.gate}">${tracked && g.gate !== "follow" ? "Noted" : tracked ? "—" : GATE_TEXT[g.gate]}</td>
      </tr>`;
    };
    return html`
      <h2 id="mc-ci-h">Weekly check-in</h2>
      <div class="card">
        <div class="row">
          <div>${weekSelect("mc-ci-week", "ci-week", w, dates, "Check-in for ")}</div>
          ${Object.keys(answers).length ? html`<button type="button" class="link small" data-mc="ci-clear" data-week="${w}">Clear week ${w} answers</button>` : ""}
        </div>
        <p class="small muted">How did each muscle do this week? Your answers decide what week ${w < MC.WEEKS ? w + 1 : "12+"} recommends:
          Up + Recovered + Fine follows the curve; Same holds; Down, Lingering or Ache means MRV is reached (no adds, consider an early deload).</p>
        <div class="scroll-x"><table class="mc-ci small" aria-labelledby="mc-ci-h">
          <thead><tr><th scope="col">Muscle</th>${QUESTIONS.map(([, q]) => html`<th scope="col">${q}</th>`)}<th scope="col">Next week</th></tr></thead>
          <tbody>${MC.MUSCLES.map(row)}${MC.TRACKED.map(row)}</tbody>
        </table></div>
      </div>`;
  }

  // ---------- analysis ----------
  function analysis(b, dates, w) {
    const r = MC.analyse(state, w, b);
    const i = MC.weekInfo(w);
    const prev = state.checkins[w - 1];
    const gap = (row) => (row.gap > 0 ? `+${num(row.gap)}` : num(row.gap));
    const applyBtns = (exId, delta, verb) => html`<span class="apply">
      <button type="button" class="btn small" data-mc="apply" data-ex="${exId}" data-week="${w}" data-delta="${delta}" data-onward="0">${verb} week ${w} only</button>
      <button type="button" class="btn small" data-mc="apply" data-ex="${exId}" data-week="${w}" data-delta="${delta}" data-onward="1">${verb} week ${w} and onward</button></span>`;

    const items = [];
    if (r.deload) items.push(html`<li>Deload week: no adds. Keep the planned sets at RIR 4–5 with loads about 10% lighter.</li>`);
    if (r.earlyDeload) {
      const names = r.rows.filter((x) => x.action === "mrv").map((x) => x.name).join(", ");
      items.push(html`<li class="callout"><strong>Consider an early deload.</strong> Week ${w - 1}'s check-in shows MRV reached for ${names}. Rather than pushing on, you can run this week as a deload (about half the sets, RIR 4–5, ~10% lighter).</li>`);
    }
    for (const a of r.adds) {
      items.push(html`<li><span>${MC.describeAdd(a)}.${a.also.length ? html` <span class="muted">Also ${a.also.map((o) => `${o.name} ${num(o.from)} to ${num(o.to)}`).join(", ")}.</span>` : ""}</span>${applyBtns(a.exId, 1, "Add to")}</li>`);
    }
    for (const row of r.rows.filter((x) => x.short)) {
      if (!row.added) {
        const why = row.skips.map((s) => BLOCK_TEXT[s]).filter(Boolean).join("; ");
        items.push(html`<li><strong>${row.name}</strong> is ${num(row.short)} below target ${num(row.target)}, but nothing can be added${why ? ` (${why})` : ""}.
          ${limitAdvice(row.capBlocked ? row.blockedExercises || [] : [], row.skips || [], false)}</li>`);
      } else {
        items.push(html`<li class="muted">${row.name} would still be ${num(row.short)} below target after these adds (each exercise gets at most one extra set per week${row.capBlocked ? "; some are at a limit" : ""}). Close the rest next week or through load.</li>`);
      }
    }
    for (const x of r.removes) items.push(html`<li><span>${MC.describeRemove(x)}.</span>${applyBtns(x.exId, -1, "Remove from")}</li>`);
    for (const row of r.rows.filter((x) => x.action === "mrv")) {
      items.push(html`<li><strong>${row.name}</strong>: check-in (${row.why.join(", ")}). Treat as MRV reached: no adds.
        <button type="button" class="btn small" data-mc="set-mrv" data-muscle="${row.key}" data-value="${row.suggestedMrv}">Set ${row.name} MRV to ${num(row.suggestedMrv)}</button>
        <span class="muted small">(week ${w - 1} had ${num(row.current)} sets; current MRV ${num(row.lm.mrv)})</span></li>`);
    }
    for (const row of r.rows.filter((x) => x.action === "hold-checkin")) items.push(html`<li>Hold ${row.name}: ${row.why.join(", ")} last week, so no adds.</li>`);
    for (const row of r.rows.filter((x) => x.action === "hold")) items.push(html`<li>Hold ${row.name}: ahead of curve (${num(row.planned)} vs target ${num(row.target)}).</li>`);
    const ok = r.rows.filter((x) => x.action === "ok");
    if (ok.length && !r.deload) items.push(html`<li class="muted">On track: ${ok.map((x) => x.name).join(", ")}.</li>`);
    if (r.backAche && !r.deload) items.push(html`<li>Back ache reported: no adds to spine-caution exercises this week.</li>`);

    return html`
      <h2 id="mc-an-h">Analysis and where to add sets</h2>
      <div class="card">
        <div>${weekSelect("mc-an-week", "an-week", w, dates, "Analyse ")}</div>
        <p class="small muted mt-s">Meso ${i.meso}, ${i.deload ? "deload week" : `build week ${i.inMeso}`} · RIR ${i.rir}${i.load ? ` · ${i.load}` : ""}.
          ${w > 1 ? (prev && Object.keys(prev).length ? `Uses the week ${w - 1} check-in.` : `No check-in for week ${w - 1}, so every muscle follows the curve.`) : "Week 1 has no earlier check-in."}</p>
        <div class="scroll-x"><table class="small mc-an" aria-labelledby="mc-an-h">
          <thead><tr><th scope="col">Muscle</th><th scope="col" class="num">Planned</th><th scope="col" class="num">Target</th><th scope="col" class="num">MEV · MAV · MRV</th><th scope="col" class="num">Gap</th><th scope="col">Status</th></tr></thead>
          <tbody>
            ${r.rows.map((row) => html`<tr><th scope="row">${row.name}</th><td class="num"><strong>${num(row.planned)}</strong></td><td class="num">${num(row.target)}</td>
              <td class="num nowrap muted">${num(row.lm.mev)} · ${num(row.lm.mav[0])}–${num(row.lm.mav[1])} · ${num(row.lm.mrv)}</td><td class="num">${gap(row)}</td>
              <td><span class="status-chip st-${row.status}"><span aria-hidden="true">${STATUS_GLYPH[row.status]} </span>${MC.STATUS_LABEL[row.status]}</span></td></tr>`)}
            ${r.tracked.map((row) => html`<tr class="muted"><th scope="row">${row.name}</th><td class="num">${num(row.planned)}</td><td class="num">—</td><td class="num">—</td><td class="num">—</td><td><span class="status-chip st-tracked">Tracked</span></td></tr>`)}
          </tbody>
        </table></div>
        <h3>Recommended changes</h3>
        <ul class="mc-recs">${items.length ? items : html`<li class="muted">Nothing to change this week.</li>`}</ul>
      </div>`;
  }

  // ---------- page ----------
  function view() {
    const today = todayISO();
    const dates = MC.weekDates(state.startDate);
    const cur = MC.currentWeek(state.startDate, today);
    const def = Math.min(MC.WEEKS, Math.max(1, cur));
    const ciWeek = ui.checkinWeek ?? def, anWeek = ui.analysisWeek ?? def;
    let b;
    try { b = MC.build(state); } catch (e) {
      console.error(e);
      return html`<div id="macro" class="macro"><h1>Macrocycle</h1><div class="error" role="alert">The saved plan couldn't be built. Use Reset or import a valid file.</div>
        <button type="button" class="btn danger mt" data-mc="reset">Reset</button></div>`;
    }
    return html`
      <div id="macro" class="macro">
        <h1>Macrocycle</h1>
        <p class="sub">12 weeks in 3 mesocycles (3 build weeks + 1 deload), progressing each muscle from MEV toward MRV. Renaissance Periodization-style volume.</p>
        <p id="mc-live" class="sr-only" role="status" aria-live="polite"></p>
        ${window.UI.summary(window.Summary.macro({ MC, state, b, today }))}
        ${header(dates, cur)}
        ${MC.MESOS.map((m) => mesoSection(m, b, dates, cur))}
        ${completeCard(cur, dates)}
        ${heatmap(b, cur)}
        ${checkin(dates, ciWeek)}
        ${analysis(b, dates, anWeek)}
        <p class="mc-foot small muted">Training guidance only, not medical advice.</p>
      </div>`;
  }

  // ---------- redraw ----------
  function refresh(message, focusId) {
    const el = document.getElementById("macro");
    if (!el) return;
    const keep = focusId || document.activeElement?.id;
    const y = window.scrollY;
    el.outerHTML = String(view());
    const f = keep && document.getElementById(keep);
    if (f) f.focus({ preventScroll: true });
    window.scrollTo(0, y);
    if (message) { const live = document.getElementById("mc-live"); if (live) live.textContent = message; }
  }
  // Wait for focus to move (Tab out of a cell fires "change" first) before redrawing.
  const later = (fn) => setTimeout(fn, 0);
  const inMacro = (el) => !!el?.closest?.("#macro");

  function readSettings() {
    const val = (id) => { const s = document.getElementById(id)?.value; return s === "" || s == null ? NaN : Number(s); };
    const errors = [];
    const setsText = document.getElementById("mc-cap-sets")?.value.trim() ?? "";
    const caps = { exercises: val("mc-cap-ex"), sets: setsText === "" ? null : val("mc-cap-sets") };
    if (!Number.isInteger(caps.exercises) || caps.exercises < 1 || caps.exercises > 20) errors.push("Max exercises must be a whole number from 1 to 20.");
    if (caps.sets !== null && (!Number.isInteger(caps.sets) || caps.sets < 1 || caps.sets > 60)) errors.push("Max sets must be blank (no limit) or a whole number from 1 to 60.");
    const landmarks = {};
    for (const m of MC.MUSCLES) {
      const lm = { mev: val(`lm-${m.key}-mev`), mav: [val(`lm-${m.key}-lo`), val(`lm-${m.key}-hi`)], mrv: val(`lm-${m.key}-mrv`) };
      const err = MC.validateLandmark(lm);
      if (err) errors.push(`${m.name}: ${err}.`);
      landmarks[m.key] = lm;
    }
    return { caps, landmarks, errors };
  }

  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---------- events ----------
  document.addEventListener("change", (ev) => {
    const t = ev.target;
    if (!inMacro(t)) return;
    if (t.id === "mc-import") {
      const file = t.files?.[0];
      if (!file) return;
      file.text().then((text) => {
        const next = MC.importState(text, todayISO());
        if (!confirm("Replace your current macrocycle (settings, edited sets and check-ins) with this file?")) return;
        state = next; save();
        ui.notice = { text: `Imported ${file.name}.` };
        refresh("Plan imported.");
      }).catch((e) => { ui.notice = { error: true, text: `Couldn't import ${file.name}: ${e.message}` }; refresh(); });
      return;
    }
    const a = t.dataset.mc;
    if (a === "start") {
      if (!t.value) return;
      const snapped = MC.snapToMonday(t.value);
      if (!snapped) return;
      ui.snapNote = snapped !== t.value ? `${fmtLong(t.value)} isn't a Monday, so week 1 starts on the next Monday, ${fmtLong(snapped)}.` : null;
      state.startDate = snapped; save();
      ui.checkinWeek = ui.analysisWeek = null;
      later(() => refresh(`Start date set to ${fmtLong(snapped)}.`));
    } else if (a === "cell") {
      const id = t.dataset.ex, w = Number(t.dataset.week);
      const v = Number.parseInt(t.value, 10);
      if (Number.isNaN(v)) { later(() => refresh("Enter a whole number from 0 to 10.")); return; }
      MC.setOverride(state, id, w, v); save();
      later(() => refresh());
    } else if (a === "ci") {
      const w = ui.checkinWeek ?? Math.min(MC.WEEKS, Math.max(1, MC.currentWeek(state.startDate, todayISO())));
      const week = state.checkins[w] ?? (state.checkins[w] = {});
      const m = week[t.dataset.muscle] ?? (week[t.dataset.muscle] = {});
      m[t.dataset.field] = t.value; save();
      later(() => refresh());
    } else if (a === "ci-week") { ui.checkinWeek = Number(t.value); later(() => refresh()); }
    else if (a === "an-week") { ui.analysisWeek = Number(t.value); later(() => refresh()); }
    else if (a === "muscle") { ui.muscle = t.value; later(() => refresh()); }
  });

  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest?.("button[data-mc]");
    if (!btn || !inMacro(btn)) return;
    const a = btn.dataset.mc, w = Number(btn.dataset.week);
    if (a === "export") { download(`macrocycle-${state.startDate}.json`, MC.exportState(state)); return; }
    if (a === "import") { document.getElementById("mc-import")?.click(); return; }
    if (a === "reset") {
      if (!confirm("Reset the whole macrocycle? This clears your start date, settings, edited sets and check-ins on this device.")) return;
      state = MC.defaultState(todayISO()); save();
      Object.assign(ui, { checkinWeek: null, analysisWeek: null, settingsErrors: [], snapNote: null, notice: { text: "Macrocycle reset." } });
      refresh("Macrocycle reset.");
    } else if (a === "reset-cell") {
      MC.resetCell(state, btn.dataset.ex, w); save();
      refresh("Cell reset to baseline.", `c-${btn.dataset.ex}-${w}`);
    } else if (a === "reset-week") {
      MC.resetWeek(state, w); save();
      refresh(`Week ${w} reset to baseline.`, `meso-${Math.ceil(w / 4)}-h`);
    } else if (a === "apply") {
      const onward = btn.dataset.onward === "1";
      MC.applyChange(state, btn.dataset.ex, w, Number(btn.dataset.delta), onward); save();
      refresh(`Applied to week ${w}${onward ? " and onward" : ""}.`, "mc-an-week");
    } else if (a === "set-mrv") {
      const k = btn.dataset.muscle, v = Number(btn.dataset.value), lm = state.landmarks[k];
      const lower = v < lm.mav[1] ? ` MAV${v < lm.mav[0] ? " and MEV" : ""} will be lowered to fit under it.` : "";
      if (!confirm(`Set ${MC.muscleName(k)} MRV from ${num(lm.mrv)} to ${num(v)}?${lower}`)) return;
      MC.setMrv(state, k, v); save();
      refresh(`${MC.muscleName(k)} MRV set to ${num(v)}.`, "mc-an-week");
    } else if (a === "ci-clear") {
      delete state.checkins[w]; save();
      refresh(`Week ${w} check-in cleared.`, "mc-ci-week");
    } else if (a === "save-settings") {
      const s = readSettings();
      ui.settingsErrors = s.errors;
      if (!s.errors.length) { state.caps = s.caps; state.landmarks = s.landmarks; save(); }
      refresh(s.errors.length ? "Settings not saved. Fix the errors listed." : "Settings saved.");
    } else if (a === "default-landmarks") {
      if (!confirm("Restore the default landmark estimates for every muscle?")) return;
      state.landmarks = JSON.parse(JSON.stringify(MC.DEFAULT_LANDMARKS)); ui.settingsErrors = []; save();
      refresh("Default landmarks restored.");
    }
  });

  // "toggle" doesn't bubble, so listen in the capture phase to remember whether Settings is open.
  document.addEventListener("toggle", (ev) => { if (ev.target.id === "mc-settings") ui.settingsOpen = ev.target.open; }, true);

  window.MacroView = { view };
})();
