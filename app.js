import { MEDS, model, levelAt, series, peakBetween, plateauPct } from './pk.js';
import { drawChart, niceMax } from './chart.js';
import * as store from './store.js';
import * as csvIn from './importcsv.js';

const HOUR = 36e5, DAY = 864e5;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

let state = store.load();
let tab = 'home';
let trendDays = 90;
let whatIf = null;   // dose (mg) to compare against the plan on the Trends chart

const SITES = [
  { id: 'abd-ul', name: 'Abdomen, upper left', x: 82, y: 128 },
  { id: 'abd-ur', name: 'Abdomen, upper right', x: 118, y: 128 },
  { id: 'abd-ll', name: 'Abdomen, lower left', x: 82, y: 160 },
  { id: 'abd-lr', name: 'Abdomen, lower right', x: 118, y: 160 },
  { id: 'thigh-l', name: 'Thigh, left', x: 82, y: 222 },
  { id: 'thigh-r', name: 'Thigh, right', x: 118, y: 222 },
  { id: 'arm-l', name: 'Upper arm, left', x: 47, y: 100 },
  { id: 'arm-r', name: 'Upper arm, right', x: 153, y: 100 },
];
const siteName = (id) => SITES.find((s) => s.id === id)?.name || id || 'Site not set';

const SYMPTOMS = [
  ['nausea', 'Nausea'],
  ['foodNoise', 'Food noise'],
  ['fatigue', 'Fatigue'],
  ['constipation', 'Constipation'],
  ['diarrhea', 'Diarrhea'],
  ['reflux', 'Heartburn'],
  ['siteReaction', 'Site reaction'],
];
const SEV = ['None', 'Mild', 'Mod', 'Severe'];

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtMg = (v) => (v < 10 ? v.toFixed(2) : v.toFixed(1));
const fmtDose = (v) => `${+(+v).toFixed(3)} mg`;
const fmtDate = (t, o = {}) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...o });
const fmtTime = (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtDT = (t) => `${new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtTime(t)}`;
const toLocalInput = (t) => new Date(t - new Date(t).getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
const toDateInput = (t) => toLocalInput(t).slice(0, 10);
const fromDateInput = (s, hour = 12) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, hour).getTime(); };
const startOfDay = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const calDays = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY);

// Theme colours, read from the CSS so charts and drawings follow light/dark.
const col = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function alpha(hex, a) {
  const m = hex.match(/^#([0-9a-f]{6})$/i);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

function applyTheme() {
  const pref = state.settings.theme || 'system';
  let t = pref === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : pref;
  if (document.body.classList.contains('reporting')) t = 'light';
  if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
  document.querySelector('meta[name=theme-color]').content = t === 'light' ? '#f3f5f8' : '#0f1115';
}

const LB = 2.20462;
const wUnit = () => state.settings.weightUnit;
const toDisp = (kg) => (wUnit() === 'lb' ? kg * LB : kg);
const fromDisp = (v) => (wUnit() === 'lb' ? v / LB : v);
const fmtW = (kg, digits = 1) => `${toDisp(kg).toFixed(digits)} ${wUnit()}`;

function relTime(ms) {
  const mins = Math.round(Math.abs(ms) / 60e3);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d >= 1) return `${d}d ${h}h`;
  if (h >= 1) return `${h}h ${m}m`;
  return `${m}m`;
}

const needsBackup = () => state.shots.length + state.weights.length >= 5 && (!state.settings.lastBackup || Date.now() - state.settings.lastBackup > 30 * DAY);

let saveWarned = false;
function save() {
  const ok = store.save(state);
  if (!ok && !saveWarned) {
    saveWarned = true;
    alert('Halflife could not save. The browser\'s storage for this site is full or blocked. Use Settings > Back up now so this entry isn\'t lost, then free some space.');
  }
  if (ok) saveWarned = false;
  updateReminderCache();
  return ok;
}

function toast(msg, action) {
  const el = $('#toast');
  ($('#sheet').open ? $('#sheet') : document.body).append(el);
  el.textContent = msg;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { el.classList.remove('show'); action.fn(); };
    el.append(b);
  }
  el.classList.toggle('has-action', !!action);
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), action ? 6000 : 2200);
}

// Deletes go through here: snapshot first, then offer Undo for a few seconds.
function changeWithUndo(msg, mutate) {
  const before = JSON.stringify(state);
  mutate();
  save(); closeSheet(); render();
  toast(msg, { label: 'Undo', fn: () => { state = JSON.parse(before); save(); render(); toast('Restored'); } });
}
const removeWithUndo = (label, mutate) => changeWithUndo(`${label} deleted`, mutate);

// ---------- model glue ----------
const medKey = () => state.settings.med;
function medCfg(key = medKey()) {
  return { ...MEDS[key], ...(state.settings.overrides[key] || {}), useF: state.settings.useF };
}
const params = () => model(medCfg());
const medShots = (key = medKey()) => state.shots.filter((s) => s.med === key).sort((a, b) => a.t - b.t);
// A shot dated in the future is a planned one: it counts once its time has passed.
const lastShot = () => medShots().filter((s) => s.t <= Date.now()).at(-1);
const tauMs = () => state.settings.intervalDays * DAY;

// Dose for a shot at time t: the latest plan change dated after your last logged
// shot (an older change has already been acted on, or skipped), else your last dose.
function activeStep(t, med = medKey()) {
  const lastT = medShots(med).at(-1)?.t ?? -Infinity;
  return state.plan.filter((p) => p.med === med && p.t <= t && p.t > lastT).sort((a, b) => a.t - b.t).at(-1) || null;
}
const plannedDose = (t, fallback, med = medKey()) => activeStep(t, med)?.doseMg ?? fallback;
function defaultDose(med) {
  const last = medShots(med).at(-1);
  return last ? plannedDose(Date.now(), last.doseMg, med) : MEDS[med].doses[0];
}

// Adds calendar days, so a 9 am shot stays at 9 am across daylight-saving changes.
function addDays(t, n) {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

// The next shot: one already logged ahead of time, else the last shot plus the
// interval. A late shot gets the dose that applies today, not on the missed date.
function nextShot() {
  const now = Date.now();
  const ahead = medShots().find((s) => s.t > now);
  if (ahead) return { t: ahead.t, doseMg: ahead.doseMg, logged: true };
  const last = lastShot();
  if (!last) return null;
  const t = addDays(last.t, state.settings.intervalDays);
  return { t, doseMg: plannedDose(Math.max(t, now), last.doseMg) };
}
const nextDue = () => nextShot()?.t ?? null;

// Planned shots up to `until`, for the projection. They follow the last logged
// shot, including one logged ahead of time. `dose` overrides the plan (what-if).
function futureShots(until, dose) {
  const anchor = medShots().at(-1);
  if (!anchor) return [];
  const now = Date.now();
  const out = [];
  let t = addDays(anchor.t, state.settings.intervalDays);
  if (anchor.t <= now) t = Math.max(t, now);
  while (t <= until) {
    out.push({ t, doseMg: dose ?? plannedDose(t, anchor.doseMg), med: medKey(), projected: true });
    t = addDays(t, state.settings.intervalDays);
  }
  return out;
}

function suggestSite() {
  const lastUse = Object.fromEntries(SITES.map((s) => [s.id, -Infinity]));
  const taken = state.shots.filter((s) => s.t <= Date.now());
  for (const s of taken) if (s.site in lastUse) lastUse[s.site] = Math.max(lastUse[s.site], s.t);
  const lastSide = taken.sort((a, b) => a.t - b.t).at(-1)?.site?.slice(-1);
  const sameSide = (s) => (s.id.slice(-1) === lastSide ? 1 : 0);
  // Least recently used first; on a tie, switch sides, then follow the list order.
  return SITES.map((s, i) => ({ ...s, i })).sort((a, b) =>
    (lastUse[a.id] === lastUse[b.id] ? 0 : lastUse[a.id] - lastUse[b.id]) || sameSide(a) - sameSide(b) || a.i - b.i)[0].id;
}

function vialUsedMl(v, exceptId) {
  if (isPen(v)) return 0;
  return state.shots.filter((s) => s.vialId === v.id && s.id !== exceptId).reduce((sum, s) => sum + s.doseMg / v.conc, 0);
}
const activeVials = () => state.vials.filter((v) => !v.done);
const isPen = (v) => v?.kind === 'pen';
const penUsed = (v, exceptId) => state.shots.filter((s) => s.vialId === v.id && s.id !== exceptId).length;

// Whole doses of `dose` mg left in a vial or pen.
function dosesLeft(v, dose, exceptId) {
  if (isPen(v)) return Math.max(0, v.doses - penUsed(v, exceptId));
  return Math.max(0, Math.floor((v.volume - vialUsedMl(v, exceptId)) * v.conc / dose + 1e-9));
}

// How many more shots the open supplies cover for the tracked drug, and the date of the last one.
function supplyStatus() {
  const items = state.vials.filter((v) => !v.done && v.med === medKey());
  if (!items.length) return null;
  const next = nextShot();
  const dose = next?.doseMg ?? medCfg().doses[0];
  // After a planned dose change, pens of the old strength no longer cover a shot.
  const usable = activeStep(Date.now()) ? items.filter((v) => !isPen(v) || Math.abs(v.doseMg - dose) < 1e-9) : items;
  const n = usable.reduce((sum, v) => sum + dosesLeft(v, dose), 0);
  const first = next ? Math.max(next.t, Date.now()) : Date.now();
  // Pens are open and not empty, but none is the strength the plan now calls for.
  const mismatch = !n && usable.length < items.length && items.some((v) => dosesLeft(v, dose) > 0);
  return { n, mismatch, nextDose: dose, dose: items.some((v) => !isPen(v)) ? dose : null, lastT: n ? addDays(first, (n - 1) * state.settings.intervalDays) : null };
}

// Which supply a new shot most likely comes from. `strict` (a planned dose change
// applies) leaves out pens of another strength instead of falling back to one.
function defaultSupply(med, dose, strict = false) {
  const open = state.vials.filter((v) => !v.done && v.med === med && dosesLeft(v, dose) > 0);
  return (open.find((v) => isPen(v) && v.doseMg === dose) || open.find((v) => !isPen(v)) || (strict ? null : open[0]))?.id || '';
}

// ---------- navigation ----------
function setTab(t) {
  tab = t;
  $$('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  render();
  window.scrollTo(0, 0);
}

function render() {
  applyTheme();
  const cfg = medCfg();
  $('#medBadge').textContent = `${cfg.name} · every ${state.settings.intervalDays}d`;
  const view = $('#view');
  ({ home: renderHome, history: renderHistory, trends: renderTrends, supplies: renderSupplies, settings: renderSettings })[tab](view);
}

// ---------- home ----------
function renderHome(view) {
  const shots = medShots();
  const now = Date.now();
  if (!shots.length) {
    view.innerHTML = `
      <div class="card empty">
        <h2>Welcome</h2>
        <p>Log your first shot to see an estimate of how much ${esc(medCfg().name.toLowerCase())} is in your system, and where it's heading.</p>
        <p class="small">You can log past shots too; the estimate gets better with each one you add.</p>
        <button class="primary" id="firstShot">Log a shot</button>
        <p class="small" style="margin-top:18px">Moving from another phone? <button class="link" id="goImport">Restore a backup</button></p>
      </div>`;
    $('#firstShot').onclick = () => shotSheet();
    $('#goImport').onclick = () => setTab('settings');
    return;
  }
  const p = params();
  const last = lastShot() || shots[0];   // only shots logged ahead of time: nothing taken yet
  const next = nextShot();
  const due = next.t;
  const fut = futureShots(now + 21 * DAY);
  const lvl = levelAt(shots, now, p);
  const rising = levelAt(shots, now + HOUR, p) > lvl;
  let sub;
  if (rising) {
    const pk = peakBetween(shots, now, Math.max(now + HOUR, Math.min(due, now + 7 * DAY)), p);
    sub = `<span class="up">▲ Rising</span>, peaks around ${fmtDT(pk.t)} at ${fmtMg(pk.v)} mg`;
  } else {
    const atDue = levelAt(shots, Math.max(due, now), p);
    sub = `<span class="down">▼ Falling</span>, about ${fmtMg(atDue)} mg by your next shot`;
  }
  const pctSS = plateauPct(lvl, last.doseMg, tauMs() / HOUR, (now - last.t) / HOUR, p);
  const overdue = due < now;
  const dueSoon = !overdue && due - now < DAY;
  const nextDose = next.doseMg;
  const weights = state.weights.slice().sort((a, b) => a.t - b.t);
  const lastW = weights.at(-1);
  const site = suggestSite();
  const today = toDateInput(now);
  const checkedIn = state.checkins.some((c) => c.date === today);
  const sup = supplyStatus();
  const supLow = sup && sup.n <= 2 ? sup : null;

  view.innerHTML = `
    ${overdue ? `<div class="card alert spread"><div><b>Shot due</b><div class="small muted">Was due ${fmtDT(due)} (${relTime(now - due)} ago)</div></div><button class="primary" id="dueLog">Log</button></div>` : ''}
    <div class="cols">
      <div class="card hero">
        <div class="label">Estimated in your system now</div>
        <div class="big">${fmtMg(lvl)} <span>mg</span></div>
        <div class="sub">${sub}</div>
        <canvas class="chart" id="homeChart"></canvas>
        <div class="legend"><span><i style="background:var(--accent)"></i>Estimate</span><span><i class="dash"></i>If you keep to plan</span><span>▲ shots</span></div>
      </div>
      <div>
        <div class="grid2">
          <div class="card stat ${dueSoon || overdue ? 'okline' : ''}">
            <h3>Next shot</h3>
            <div class="v">${overdue ? 'Now' : relTime(due - now)}</div>
            <div class="s">${fmtDT(due)}<br>${fmtDose(nextDose)}${nextDose > last.doseMg ? ' (step up)' : nextDose < last.doseMg ? ' (step down)' : ''}</div>
          </div>
          <div class="card stat">
            <h3>Plateau</h3>
            <div class="v">${pctSS}%</div>
            <div class="s">of where ${fmtDose(last.doseMg)} every ${state.settings.intervalDays}d levels off${overdue && due < now - DAY ? ', and dropping while the shot is late' : ''}</div>
          </div>
          <div class="card stat">
            <h3>Weight</h3>
            ${lastW ? `<div class="v">${fmtW(lastW.kg)}</div><div class="s">${weights.length > 1 ? `${toDisp(lastW.kg - weights[0].kg) <= 0 ? '' : '+'}${toDisp(lastW.kg - weights[0].kg).toFixed(1)} ${wUnit()} since ${fmtDate(weights[0].t)}` : 'First entry'}</div>` : `<div class="s">No weigh-ins yet</div><button class="link" id="addW">Add weight</button>`}
          </div>
          <div class="card stat">
            <h3>Next site</h3>
            <div class="v" style="font-size:17px">${esc(siteName(site))}</div>
            <div class="s">least recently used</div>
          </div>
        </div>
        ${!checkedIn ? `<div class="card spread" style="margin-top:12px"><div><b>How are you feeling today?</b><div class="small muted">A 10-second check-in builds your side-effect pattern.</div></div><button class="secondary" id="doCheck">Check in</button></div>` : ''}
        ${supLow ? `<div class="card alert spread" style="margin-top:12px"><div><b>${supLow.n ? `${supLow.n} shot${supLow.n === 1 ? '' : 's'} of supply left` : supLow.mismatch ? `No ${fmtDose(supLow.nextDose)} supply` : 'Out of supply'}</b><div class="small muted">${supLow.n ? `Enough through ${fmtDate(supLow.lastT, { weekday: 'short' })}. Time to reorder.` : supLow.mismatch ? 'Your plan steps up, and your open pens are another strength.' : 'Your open vials and pens are used up in the log.'}</div></div><button class="secondary" id="goSup">Supplies</button></div>` : ''}
        ${needsBackup() ? `<div class="card spread" style="margin-top:12px"><div><b>Back up your log</b><div class="small muted">${state.settings.lastBackup ? `Last backup ${fmtDate(state.settings.lastBackup)}` : 'No backup yet'}. Your entries live only on this phone.</div></div><button class="secondary" id="doBackup">Back up</button></div>` : ''}
        <button class="primary wide" id="logShot" style="margin-top:12px">Log shot</button>
      </div>
    </div>`;

  const x0 = now - 21 * DAY, x1 = now + 14 * DAY;
  levelChart($('#homeChart'), shots, fut, x0, x1, p);
  $('#logShot').onclick = () => shotSheet();
  $('#dueLog') && ($('#dueLog').onclick = () => shotSheet());
  $('#addW') && ($('#addW').onclick = () => weightSheet());
  $('#doCheck') && ($('#doCheck').onclick = () => checkinSheet());
  $('#doBackup') && ($('#doBackup').onclick = backupNow);
  $('#goSup') && ($('#goSup').onclick = () => setTab('supplies'));
}

function levelChart(cv, shots, fut, x0, x1, p, extra = {}) {
  const now = Date.now();
  const all = shots.concat(fut);
  const n = Math.min(600, Math.max(150, Math.round((x1 - x0) / (3 * HOUR))));
  const past = series(shots, x0, Math.min(now, x1), Math.max(2, Math.round(n * Math.max(0, Math.min(now, x1) - x0) / (x1 - x0))), p);
  const future = now < x1 ? series(all, Math.max(now, x0), x1, Math.max(2, Math.round(n * (x1 - Math.max(now, x0)) / (x1 - x0))), p) : [];
  const maxV = Math.max(0.1, ...past.map((d) => d[1]), ...future.map((d) => d[1]), ...(extra.yMax ? [extra.yMax] : []));
  const markers = all.filter((s) => s.t >= x0 && s.t <= x1).map((s) => ({ t: s.t, color: col('--accent'), faded: s.projected }));
  drawChart(cv, {
    x0, x1, nowT: now,
    yL: { min: 0, max: niceMax(maxV * 1.08), fmt: (v) => `${+v.toFixed(1)}` },
    yR: extra.yR,
    series: [
      ...(extra.before || []),
      { pts: past, color: col('--accent'), fill: alpha(col('--accent'), 0.3), width: 2.2 },
      { pts: future, color: col('--accent'), dash: [5, 5], alpha: 0.8, width: 2 },
      ...(extra.after || []),
    ],
    markers,
    scrub: (t) => {
      const v = levelAt(t <= now ? shots : all, t, p);
      const lines = [fmtDT(t), `${fmtMg(v)} mg${t > now ? ' (projected)' : ''}`];
      const near = all.find((s) => Math.abs(s.t - t) < (x1 - x0) / 80);
      if (near) lines.push(`${near.projected ? 'Planned' : 'Shot'}: ${fmtDose(near.doseMg)}`);
      if (extra.scrubExtra) lines.push(...extra.scrubExtra(t));
      return lines;
    },
  });
}

// ---------- history ----------
let histFilter = 'all';
function renderHistory(view) {
  const items = [
    ...state.shots.map((s) => ({ kind: 'shot', t: s.t, o: s })),
    ...state.weights.map((w) => ({ kind: 'weight', t: w.t, o: w })),
    ...state.checkins.map((c) => ({ kind: 'check', t: c.t, o: c })),
  ].filter((it) => histFilter === 'all' || it.kind === histFilter).sort((a, b) => b.t - a.t);
  const chips = `<div class="chips" style="margin:4px 0 4px" id="hf">${[['all', 'All'], ['shot', 'Shots'], ['weight', 'Weight'], ['check', 'Check-ins']].map(([k, l]) => `<button class="chip ${histFilter === k ? 'on' : ''}" data-k="${k}">${l}</button>`).join('')}</div>`;
  const bindChips = () => $$('#hf .chip', view).forEach((b) => (b.onclick = () => { histFilter = b.dataset.k; render(); }));
  if (!items.length) {
    view.innerHTML = chips + `<div class="card empty">Nothing logged yet. Tap + to add a shot, weight or check-in.</div>`;
    bindChips();
    return;
  }
  let html = chips, month = '';
  const shotsAsc = state.shots.slice().sort((a, b) => a.t - b.t);
  for (const it of items) {
    const m = new Date(it.t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    if (m !== month) { if (month) html += '</ul></div>'; html += `<div class="month">${m}</div><div class="card" style="padding:4px 12px"><ul class="list">`; month = m; }
    let ic, t1, t2;
    if (it.kind === 'shot') {
      const s = it.o, v = state.vials.find((x) => x.id === s.vialId);
      const prev = shotsAsc.filter((x) => x.med === s.med && x.t < s.t).at(-1);
      ic = '<div class="ic shot">💉</div>';
      t1 = `${fmtDose(s.doseMg)} ${MEDS[s.med]?.name.toLowerCase() || ''}${s.t > Date.now() ? ' <span class="muted small">· planned</span>' : ''}`;
      t2 = [siteName(s.site), v ? (isPen(v) ? (v.name || 'pen') : `${(s.doseMg / v.conc * 100).toFixed(1)} units`) : '', prev ? `${((s.t - prev.t) / DAY).toFixed(1)} days after last` : '', s.notes].filter(Boolean).map(esc).join(' · ');
    } else if (it.kind === 'weight') {
      ic = '<div class="ic weight">⚖</div>'; t1 = fmtW(it.o.kg); t2 = 'Weight';
    } else {
      const sc = it.o.scores || {};
      const hits = SYMPTOMS.filter(([k]) => sc[k] > 0).map(([k, n]) => `${n} ${SEV[sc[k]].toLowerCase()}`);
      ic = '<div class="ic check">✓</div>'; t1 = 'Check-in'; t2 = esc(hits.length ? hits.join(', ') : 'No side effects') + (it.o.notes ? ' · ' + esc(it.o.notes) : '');
    }
    html += `<li data-kind="${it.kind}" data-id="${it.o.id}">${ic}<div class="main"><div class="t1">${t1}</div><div class="t2">${t2}</div></div><div class="when">${fmtDate(it.t)}<br>${it.kind === 'check' ? new Date(it.t).toLocaleDateString(undefined, { weekday: 'short' }) : fmtTime(it.t)}</div></li>`;
  }
  html += '</ul></div>';
  view.innerHTML = html;
  bindChips();
  $$('.list li', view).forEach((li) => {
    li.onclick = () => {
      const { kind, id } = li.dataset;
      if (kind === 'shot') shotSheet(state.shots.find((x) => x.id === id));
      if (kind === 'weight') weightSheet(state.weights.find((x) => x.id === id));
      if (kind === 'check') checkinSheet(state.checkins.find((x) => x.id === id));
    };
  });
}

// ---------- trends ----------
function pearson(xs, ys) {
  const n = xs.length;
  if (n < 3) return null;
  const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

function renderTrends(view) {
  const shots = medShots();
  const now = Date.now();
  const p = params();
  const first = Math.min(shots[0]?.t ?? now, ...state.weights.map((w) => w.t));
  const x0 = Math.max(trendDays ? now - trendDays * DAY : -Infinity, Math.min(first - 3 * DAY, now - 7 * DAY));
  const x1 = now + 28 * DAY;
  const fut = futureShots(x1);
  const weights = state.weights.slice().sort((a, b) => a.t - b.t);
  const wIn = weights.filter((w) => w.t >= x0);

  // What-if: the same schedule with every coming shot at another dose.
  const doseOpts = MEDS[medKey()].doses;
  if (whatIf != null && !doseOpts.includes(whatIf)) whatIf = null;
  let extra = {}, whatIfNote = '';
  if (shots.length && whatIf != null && fut.length) {
    const alt = shots.concat(futureShots(x1, whatIf));
    const pts = series(alt, now, x1, 220, p);
    extra = {
      after: [{ pts, color: col('--weight'), dash: [2, 4], width: 2 }],
      yMax: Math.max(...pts.map((d) => d[1])),
      scrubExtra: (t) => (t > now ? [`At ${fmtDose(whatIf)}: ${fmtMg(levelAt(alt, t, p))} mg`] : []),
    };
    const onPlan = levelAt(shots.concat(fut), x1, p), onAlt = levelAt(alt, x1, p);
    whatIfNote = `In 4 weeks, ${fmtDate(x1)}: about <b>${fmtMg(onPlan)} mg</b> on your plan, <b>${fmtMg(onAlt)} mg</b> at ${fmtDose(whatIf)} from your next shot.`;
  }

  // weight stats
  let wStats = '';
  if (weights.length >= 2) {
    const total = weights.at(-1).kg - weights[0].kg;
    const recent = weights.filter((w) => w.t >= now - 28 * DAY);
    let rate = null;
    if (recent.length >= 2 && recent.at(-1).t - recent[0].t > 6 * DAY) {
      const xs = recent.map((w) => w.t / DAY), ys = recent.map((w) => w.kg);
      const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length;
      const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0);
      rate = slope * 7;
    }
    const goal = state.settings.goalKg;
    const toGo = goal ? weights.at(-1).kg - goal : null;
    const pct = (total / weights[0].kg) * 100;
    wStats = `<div class="grid2 grid4" style="margin-top:10px">
      <div class="stat"><div class="v">${toDisp(total) > 0 ? '+' : ''}${toDisp(total).toFixed(1)}</div><div class="s">${wUnit()} total (${pct.toFixed(1)}%)</div></div>
      <div class="stat"><div class="v">${rate == null ? '–' : (toDisp(rate) > 0 ? '+' : '') + toDisp(rate).toFixed(1)}</div><div class="s">${wUnit()}/week, last 4 wks</div></div>
      ${goal ? `<div class="stat"><div class="v">${toGo > 0 ? toDisp(toGo).toFixed(1) : '✓'}</div><div class="s">${toGo > 0 ? `${wUnit()} to goal` : 'goal reached'}</div></div>` : ''}
      ${goal && rate && rate < 0 && toGo > 0 ? `<div class="stat"><div class="v">${fmtDate(now + (toGo / -rate) * 7 * DAY, { year: '2-digit' })}</div><div class="s">goal at this pace</div></div>` : ''}
    </div>`;
  }

  view.innerHTML = `
    <div class="chips" style="margin:4px 0 12px" id="range">
      ${[[30, '1 month'], [90, '3 months'], [365, '1 year'], [0, 'All']].map(([d, l]) => `<button class="chip ${trendDays === d ? 'on' : ''}" data-d="${d}">${l}</button>`).join('')}
    </div>
    <div class="card">
      <h3>Medication level</h3>
      ${shots.length ? `<canvas class="chart tall" id="lvlChart"></canvas>
      <div class="legend"><span><i style="background:var(--accent)"></i>Estimate</span><span><i class="dash"></i>Next 4 weeks on plan</span>${whatIf != null ? `<span><i class="dots" style="background:var(--weight)"></i>If ${fmtDose(whatIf)} from next shot</span>` : ''}<span>Drag across the chart to read values</span></div>
      <label class="inline"><span>What if your coming shots were</span><select id="whatIf"><option value="">no comparison</option>${doseOpts.map((d) => `<option value="${d}" ${d === whatIf ? 'selected' : ''}>${fmtDose(d)}</option>`).join('')}</select></label>
      ${whatIfNote ? `<p class="note" style="margin:6px 0 0">${whatIfNote}</p>` : ''}` : '<p class="muted">Log shots to see this.</p>'}
    </div>
    <div class="card">
      <h3>Weight vs level</h3>
      ${weights.length ? `<canvas class="chart" id="wChart"></canvas>
      <div class="legend"><span><i style="background:var(--weight)"></i>Weight (${wUnit()})</span><span><i style="background:var(--accent);opacity:.5"></i>Level (mg)</span>${wIn.length ? '' : '<span>No weigh-ins in this range</span>'}</div>${wStats}` : '<p class="muted">Add weigh-ins to see this.</p>'}
    </div>
    <div class="card" id="symCard"></div>`;

  $$('#range .chip').forEach((b) => (b.onclick = () => { trendDays = +b.dataset.d; render(); }));
  if (shots.length) {
    levelChart($('#lvlChart'), shots, fut, x0, x1, p, extra);
    $('#whatIf').onchange = (e) => { whatIf = e.target.value ? +e.target.value : null; render(); };
  }

  if (weights.length) weightChart($('#wChart'), shots, p, x0);
  renderSymptoms($('#symCard'), shots, p);
}

// Weigh-ins as dots on the left axis, the level estimate faint on the right.
function weightChart(cv, shots, p, x0, x1 = Date.now() + DAY) {
  const weights = state.weights.slice().sort((a, b) => a.t - b.t);
  const wIn = weights.filter((w) => w.t >= x0 && w.t <= x1);
  const goalKg = state.settings.goalKg;
  const wv = wIn.map((w) => [w.t, toDisp(w.kg)]);
  const vals = (wIn.length ? wIn : weights).map((w) => toDisp(w.kg)).concat(goalKg ? [toDisp(goalKg)] : []);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(1, (hi - lo) * 0.15);
  const lv = shots.length ? series(shots, x0, Math.min(x1, Date.now()), 200, p) : [];
  const lvMax = niceMax(Math.max(0.1, ...lv.map((d) => d[1])) * 1.1);
  drawChart(cv, {
    x0, x1, nowT: null,
    yL: { min: Math.floor(lo - pad), max: Math.ceil(hi + pad), fmt: (v) => `${Math.round(v)}`, color: col('--weight') },
    yR: { min: 0, max: lvMax, fmt: (v) => `${+v.toFixed(1)}`, color: col('--accent') },
    series: [
      { pts: lv, axis: 'R', color: col('--accent'), alpha: 0.35, width: 1.5, noDot: true },
      ...(goalKg ? [{ pts: [[x0, toDisp(goalKg)], [x1, toDisp(goalKg)]], color: col('--ok'), dash: [3, 4], width: 1, noDot: true }] : []),
      { pts: wv, kind: 'dots', color: col('--weight'), r: 3.5, join: true },
    ],
    scrub: (t) => {
      const near = wIn.reduce((b, w) => (Math.abs(w.t - t) < Math.abs((b?.t ?? Infinity) - t) ? w : b), null);
      const lines = [fmtDate(t, { weekday: 'short' })];
      if (near && Math.abs(near.t - t) < 2 * DAY) lines.push(`Weight ${fmtW(near.kg)} (${fmtDate(near.t)})`);
      if (shots.length) lines.push(`Level ${fmtMg(levelAt(shots, t, p))} mg`);
      return lines;
    },
  });
}

function renderSymptoms(el, shots, p) {
  const cks = state.checkins.slice().sort((a, b) => a.t - b.t);
  if (cks.length < 3 || !shots.length) {
    el.innerHTML = `<h3>Side effects through the shot cycle</h3><p class="muted">After a few daily check-ins this shows which day after a shot each side effect hits hardest, and whether it moves with your medication level. You have ${cks.length} check-in${cks.length === 1 ? '' : 's'} so far.</p><button class="secondary" id="ckNow">Check in now</button>`;
    $('#ckNow').onclick = () => checkinSheet();
    return;
  }
  const allShots = state.shots.slice().sort((a, b) => a.t - b.t);
  const cols = Math.max(7, state.settings.intervalDays);
  const buckets = SYMPTOMS.map(() => Array.from({ length: cols }, () => []));
  const corr = SYMPTOMS.map(() => ({ x: [], y: [] }));
  for (const c of cks) {
    const prev = allShots.filter((s) => startOfDay(s.t) <= startOfDay(c.t)).at(-1);
    const lvl = levelAt(shots, c.t, p);
    SYMPTOMS.forEach(([k], i) => {
      const v = c.scores?.[k] ?? 0;
      corr[i].x.push(lvl); corr[i].y.push(v);
      if (prev) { const d = calDays(prev.t, c.t); if (d < cols) buckets[i][d].push(v); }
    });
  }
  const warn = col('--warn');
  const color = (avg) => (avg == null ? 'transparent' : alpha(warn, 0.08 + (avg / 3) * 0.6));
  const LINK_MIN = 14;   // fewer check-ins than this and a link is mostly chance
  let rows = '';
  SYMPTOMS.forEach(([k, name], i) => {
    const r = cks.length >= LINK_MIN ? pearson(corr[i].x, corr[i].y) : null;
    const link = r == null || isNaN(r) ? '–' : r > 0.4 ? 'tends to rise with level' : r < -0.4 ? 'tends to ease as level rises' : 'no clear link';
    rows += `<tr><td>${name}${r == null ? '' : `<div class="muted" style="font-size:11px">${link}</div>`}</td>${buckets[i].map((b) => {
      const avg = b.length ? b.reduce((a, x) => a + x, 0) / b.length : null;
      return `<td><div class="cell" style="background:${color(avg)}" title="${avg == null ? 'no data' : avg.toFixed(1)}">${avg ? avg.toFixed(1) : ''}</div></td>`;
    }).join('')}</tr>`;
  });
  el.innerHTML = `<h3>Side effects through the shot cycle</h3>
    <div style="overflow-x:auto"><table class="heat"><tr><th></th>${Array.from({ length: cols }, (_, d) => `<th>${d === 0 ? 'Shot' : '+' + d}</th>`).join('')}</tr>${rows}</table></div>
    <p class="note">Average severity (0 none to 3 severe) by days since your shot, from ${cks.length} check-ins. ${cks.length < LINK_MIN ? `After ${LINK_MIN} check-ins a note under each name will say whether it tends to move with your estimated level.` : 'The note under each name says whether it has tended to move with your estimated level. It is a pattern in your own log, not proof of cause.'}</p>`;
}

// ---------- supplies ----------
function syringeSVG(units) {
  const muted = col('--muted'), line = col('--grid'), acc = col('--accent');
  const u = Math.max(0, Math.min(100, units));
  const x0 = 20, x1 = 300, w = x1 - x0;
  let ticks = '';
  for (let i = 0; i <= 100; i += 5) {
    const x = x0 + (i / 100) * w;
    ticks += `<line x1="${x}" y1="14" x2="${x}" y2="${i % 10 ? 21 : 26}" stroke="${muted}" stroke-width="1"/>`;
    if (i % 20 === 0) ticks += `<text x="${x}" y="48" fill="${muted}" font-size="10" text-anchor="middle">${i}</text>`;
  }
  return `<svg class="syringe" viewBox="0 0 330 54"><rect x="${x0}" y="10" width="${w}" height="24" rx="4" fill="none" stroke="${line}" stroke-width="2"/>
    <rect x="${x0}" y="12" width="${(u / 100) * w}" height="20" fill="${alpha(acc, 0.4)}"/>
    ${ticks}<line x1="${x0 + (u / 100) * w}" y1="6" x2="${x0 + (u / 100) * w}" y2="38" stroke="${acc}" stroke-width="3"/>
    <rect x="${x1}" y="18" width="24" height="8" fill="${line}"/><line x1="4" y1="22" x2="${x0}" y2="22" stroke="${muted}" stroke-width="2"/></svg>`;
}

function drawInfo(dose, vial, exceptId, calcOnly = false) {
  if (!vial || !(dose > 0)) return '';
  if (isPen(vial)) {
    const left = vial.doses - penUsed(vial, exceptId);
    const off = Math.abs(dose - vial.doseMg) > 1e-9;
    return `<div class="draw ${left <= 0 || off ? 'warn' : ''}">
      <div class="spread"><div><div class="v">Dose ${Math.min(vial.doses, penUsed(vial, exceptId) + 1)} of ${vial.doses}</div><div class="small muted">from this ${fmtDose(vial.doseMg)} pen</div></div>
      <div class="small muted" style="text-align:right">${Math.max(0, left - 1)} left after</div></div>
      ${left <= 0 ? '<div class="small" style="color:var(--warn)">This pen is already used up by the log. Pick another pen, or mark this one finished.</div>' : ''}
      ${off ? `<div class="small" style="color:var(--warn)">This pen gives ${fmtDose(vial.doseMg)} per dose, not ${fmtDose(dose)}.</div>` : ''}
    </div>`;
  }
  const ml = dose / vial.conc, units = ml * 100;
  const left = vial.volume - vialUsedMl(vial, exceptId);
  const short = ml > left + 1e-9;
  return `<div class="draw ${short || units > 100 ? 'warn' : ''}">
    <div class="spread"><div><div class="v">${units.toFixed(1)} units</div><div class="small muted">${ml.toFixed(3)} mL on a U-100 insulin syringe</div></div>
    ${calcOnly ? '' : `<div class="small muted" style="text-align:right">${vial.conc} mg/mL<br>${Math.max(0, left - ml).toFixed(2)} mL left after</div>`}</div>
    ${syringeSVG(units)}
    ${units > 100 ? '<div class="small" style="color:var(--warn)">More than one 100-unit syringe holds.</div>' : ''}
    ${short ? '<div class="small" style="color:var(--warn)">The vial log says there isn\'t this much left. Check the vial, or start a new one.</div>' : ''}
  </div>`;
}

function siteMap(el, { selected, onPick } = {}) {
  const now = Date.now();
  const lastUse = {};
  for (const s of state.shots) if (s.t <= now && (!lastUse[s.site] || s.t > lastUse[s.site])) lastUse[s.site] = s.t;
  const sug = suggestSite();
  const siteCol = (id) => {
    const t = lastUse[id];
    if (!t) return col('--never');
    const d = (now - t) / DAY;
    return d < 7 ? col('--warn') : d < 14 ? col('--weight') : col('--ok');
  };
  const spots = SITES.map((s) => `
    ${s.id === sug ? `<circle class="ring" cx="${s.x}" cy="${s.y}" r="11"/>` : ''}
    <circle class="spot ${s.id === selected ? 'sel' : ''}" data-id="${s.id}" cx="${s.x}" cy="${s.y}" r="11" fill="${siteCol(s.id)}"><title>${s.name}</title></circle>`).join('');
  el.innerHTML = `<div class="sitemap">
    <svg viewBox="0 0 200 300" role="img" aria-label="Injection sites">
      <text x="30" y="16" fill="${col('--muted')}" font-size="13">L</text><text x="164" y="16" fill="${col('--muted')}" font-size="13">R</text>
      <g class="body">
        <circle cx="100" cy="30" r="18"/>
        <path d="M68 54 Q100 46 132 54 L140 120 L136 192 L64 192 L60 120 Z"/>
        <path d="M68 56 L46 62 L32 148 L44 151 L60 96 Z"/>
        <path d="M132 56 L154 62 L168 148 L156 151 L140 96 Z"/>
        <path d="M64 190 L98 190 L94 292 L70 292 Z"/>
        <path d="M102 190 L136 190 L130 292 L106 292 Z"/>
      </g>
      ${spots}
    </svg>
    <div class="key">
      <div id="siteLabel"><b>${esc(siteName(selected || sug))}</b></div>
      <div class="small muted" id="siteWhen"></div>
      <div style="margin-top:10px" class="small"><span class="dot" style="background:var(--warn)"></span>under 1 week</div>
      <div class="small"><span class="dot" style="background:var(--weight)"></span>1–2 weeks</div>
      <div class="small"><span class="dot" style="background:var(--ok)"></span>rested 2+ weeks</div>
      <div class="small"><span class="dot" style="background:var(--never)"></span>never used</div>
      <div class="small muted" style="margin-top:6px">Ring = suggested next. L/R are your left and right.</div>
    </div>
  </div>`;
  const showWhen = (id) => {
    $('#siteLabel', el).innerHTML = `<b>${esc(siteName(id))}</b>`;
    $('#siteWhen', el).textContent = lastUse[id] ? `Last used ${fmtDate(lastUse[id])} (${Math.floor((now - lastUse[id]) / DAY)} days ago)` : 'Not used yet';
  };
  showWhen(selected || sug);
  $$('.spot', el).forEach((c) => (c.onclick = () => {
    $$('.spot', el).forEach((x) => x.classList.remove('sel'));
    c.classList.add('sel');
    showWhen(c.dataset.id);
    onPick && onPick(c.dataset.id);
  }));
}

function renderSupplies(view) {
  const vials = state.vials.slice().sort((a, b) => (a.done - b.done) || (b.opened || 0) - (a.opened || 0));
  const nextDose = nextShot()?.doseMg ?? medCfg().doses[0];
  const sup = supplyStatus();
  const vialCards = vials.map((v) => {
    const vDose = v.med === medKey() ? nextDose : defaultDose(v.med);
    const expiredP = v.useBy && v.useBy < Date.now();
    if (isPen(v)) {
      const left = Math.max(0, v.doses - penUsed(v));
      return `<div class="card ${v.done ? '' : 'okline'}" data-vial="${v.id}" style="cursor:pointer;${v.done ? 'opacity:.55' : ''}">
        <div class="spread"><b>${esc(v.name || 'Pen')}</b><span class="small muted">${v.done ? 'Finished' : expiredP ? '<span style="color:var(--warn)">Past use-by</span>' : v.useBy ? 'Use by ' + fmtDate(v.useBy) : ''}</span></div>
        <div class="small muted">Pen · ${fmtDose(v.doseMg)} per dose · ${MEDS[v.med]?.name || ''}${v.opened ? ' · opened ' + fmtDate(v.opened) : ''}</div>
        <div class="vialbar"><div style="width:${(left / v.doses) * 100}%"></div></div>
        <div class="small"><b>${left}</b> of ${v.doses} dose${v.doses === 1 ? '' : 's'} left</div>
      </div>`;
    }
    const used = vialUsedMl(v), left = Math.max(0, v.volume - used);
    const leftMg = left * v.conc;
    const shotsLeft = Math.floor((leftMg + 1e-9) / vDose);
    const expired = v.useBy && v.useBy < Date.now();
    return `<div class="card ${v.done ? '' : 'okline'}" data-vial="${v.id}" style="cursor:pointer;${v.done ? 'opacity:.55' : ''}">
      <div class="spread"><b>${esc(v.name || 'Vial')}</b><span class="small muted">${v.done ? 'Finished' : expired ? '<span style="color:var(--warn)">Past use-by</span>' : v.useBy ? 'Use by ' + fmtDate(v.useBy) : ''}</span></div>
      <div class="small muted">${v.conc} mg/mL · ${v.volume} mL · ${MEDS[v.med]?.name || ''}${v.opened ? ' · opened ' + fmtDate(v.opened) : ''}</div>
      <div class="vialbar"><div style="width:${Math.min(100, (left / v.volume) * 100)}%"></div></div>
      <div class="small">${left.toFixed(2)} mL left (${leftMg.toFixed(1)} mg) · ${v.done ? '' : `about <b>${shotsLeft}</b> shot${shotsLeft === 1 ? '' : 's'} of ${fmtDose(vDose)} at ${(vDose / v.conc * 100).toFixed(1)} units`}</div>
    </div>`;
  }).join('');

  view.innerHTML = `
    <div class="cols">
      <div>
        ${sup ? `<div class="card ${sup.n <= 2 ? 'alert' : 'okline'}"><h3>Supply</h3><div class="stat"><div class="v">${sup.mismatch ? `No ${fmtDose(sup.nextDose)} supply` : `${sup.n} shot${sup.n === 1 ? '' : 's'} left`}</div>
          <div class="s">${sup.n ? `${sup.dose ? `at ${fmtDose(sup.dose)}, e` : 'E'}nough through ${fmtDate(sup.lastT, { weekday: 'short' })}` : sup.mismatch ? `Your plan steps up to ${fmtDose(sup.nextDose)}, and your open pens are another strength` : 'Nothing left in your open vials and pens'}${sup.n <= 2 ? '. Time to reorder.' : ''}</div></div></div>` : ''}
        <div class="spread" style="margin:4px 2px 8px"><b>Vials and pens</b><button class="link" id="addVial">+ Add</button></div>
        ${vialCards || '<div class="card muted small">Add a vial to get the units to draw on a syringe, or a pen (KwikPen, or a box of single-dose pens) to count doses left. Either way you\'ll see when you need to reorder.</div>'}
        <div class="card">
          <h3>Dose calculator</h3>
          <div class="row"><label><span>Dose (mg)</span><input type="number" id="cDose" step="0.05" min="0" value="${nextDose}"></label>
          <label><span>Strength (mg/mL)</span><input type="number" id="cConc" step="0.1" min="0" value="${activeVials().find((v) => !isPen(v))?.conc || 10}"></label></div>
          <div id="cOut"></div>
        </div>
      </div>
      <div class="card"><h3>Injection sites</h3><div id="siteBox"></div></div>
    </div>`;
  $('#addVial').onclick = () => vialSheet();
  $$('[data-vial]', view).forEach((c) => (c.onclick = () => vialSheet(state.vials.find((v) => v.id === c.dataset.vial))));
  const calc = () => {
    const d = +$('#cDose').value, c = +$('#cConc').value;
    $('#cOut').innerHTML = d > 0 && c > 0 ? drawInfo(d, { conc: c, volume: Infinity, id: '_' }, null, true) : '';
  };
  $('#cDose').oninput = calc; $('#cConc').oninput = calc; calc();
  siteMap($('#siteBox'));
}

// ---------- settings ----------
function renderSettings(view) {
  const s = state.settings, cfg = medCfg(), base = MEDS[s.med];
  const plan = state.plan.filter((p) => p.med === s.med).sort((a, b) => a.t - b.t);
  const lastLogged = medShots().at(-1);
  const stepUps = lastLogged ? base.titration.filter((d) => d > lastLogged.doseMg) : [];
  const notifState = !('Notification' in window) ? 'not supported in this browser' : Notification.permission;
  view.innerHTML = `
    <div class="cols"><div>
    <div class="card">
      <h3>Medication</h3>
      <label><span>Tracking</span><select id="sMed">${Object.entries(MEDS).map(([k, m]) => `<option value="${k}" ${k === s.med ? 'selected' : ''}>${m.name} (${m.brands})</option>`).join('')}</select></label>
      <label><span>Days between shots</span><input type="number" id="sInt" min="1" max="31" step="1" value="${s.intervalDays}"></label>
    </div>
    <div class="card">
      <h3>Dose plan</h3>
      <p class="note">Future doses in the projection use your last dose unless you add a change here, such as a step up after four weeks.</p>
      ${plan.map((p) => { const past = lastLogged && p.t <= lastLogged.t; return `<div class="planrow ${past ? 'past' : ''}"><span>From ${fmtDate(p.t, { year: 'numeric' })}: <b>${fmtDose(p.doseMg)}</b>${past ? ' <span class="small">· passed, no longer used</span>' : ''}</span><button class="icon-btn" data-delplan="${p.id}" aria-label="Remove">&times;</button></div>`; }).join('')}
      <div class="row" style="margin-top:8px"><label style="margin:0"><span>From date</span><input type="date" id="pDate" value="${toDateInput(Date.now() + 28 * DAY)}"></label>
      <label style="margin:0"><span>Dose (mg)</span><input type="number" id="pDose" step="0.05" min="0" value="${base.doses.find((d) => d > (lastShot()?.doseMg ?? 0)) ?? lastShot()?.doseMg ?? base.doses[0]}"></label></div>
      <button class="secondary wide" id="addPlan" style="margin-top:10px">Add dose change</button>
      ${stepUps.length ? `<div class="row" style="margin-top:16px;align-items:end"><label style="margin:0"><span>Or step up every 4 weeks to</span><select id="tTo">${stepUps.map((d) => `<option value="${d}" ${d === stepUps.at(-1) ? 'selected' : ''}>${fmtDose(d)}</option>`).join('')}</select></label>
      <button class="secondary" id="tFill">Fill in step-ups</button></div>
      <p class="note">Fills the plan with the label's usual schedule: at least 4 weeks on each dose before the next. Your prescriber decides your doses; this only draws the projection.</p>` : ''}
    </div>
    <div class="card">
      <h3>Body weight</h3>
      <div class="row"><label><span>Units</span><select id="sUnit"><option value="lb" ${s.weightUnit === 'lb' ? 'selected' : ''}>Pounds</option><option value="kg" ${s.weightUnit === 'kg' ? 'selected' : ''}>Kilograms</option></select></label>
      <label><span>Goal (${s.weightUnit})</span><input type="number" id="sGoal" step="0.1" value="${s.goalKg ? toDisp(s.goalKg).toFixed(1) : ''}" placeholder="optional"></label></div>
    </div>
    <div class="card">
      <h3>Appearance</h3>
      <div class="chips" id="themeChips">${[['system', 'Match phone'], ['dark', 'Dark'], ['light', 'Light']].map(([k, l]) => `<button class="chip ${(s.theme || 'system') === k ? 'on' : ''}" data-theme="${k}">${l}</button>`).join('')}</div>
    </div>
    <div class="card">
      <h3>Reminders</h3>
      <p class="note">A calendar event is the most reliable reminder on Android. App notifications work when Chrome allows background checks for installed apps, which it does at its own pace.</p>
      <div class="row" style="flex-wrap:wrap"><button class="secondary" id="gcal">Add to Google Calendar</button><button class="secondary" id="ics">Download .ics</button></div>
      <button class="secondary wide" id="notif" style="margin-top:10px">App notifications: ${esc(notifState)}</button>
    </div>
    </div><div>
    <div class="card">
      <h3>Level model</h3>
      <p class="note">Defaults come from the ${esc(base.name)} prescribing information: half-life about ${Math.round(base.halfLifeH / 24)} days, peak ${base.tmaxH} hours after a dose, ${Math.round(base.F * 100)}% absorbed. Your own body may differ, so treat the number as a guide.</p>
      <div class="row"><label><span>Half-life (hours)</span><input type="number" id="mHL" step="1" min="12" value="${cfg.halfLifeH}"></label>
      <label><span>Peak after (hours)</span><input type="number" id="mTmax" step="1" min="1" value="${cfg.tmaxH}"></label></div>
      <label><span>Bioavailability (%)</span><input type="number" id="mF" step="1" min="10" max="100" value="${Math.round(cfg.F * 100)}"></label>
      <div class="check"><input type="checkbox" id="mUseF" ${s.useF ? 'checked' : ''}><span>Count only the absorbed share</span></div>
      <button class="link" id="mReset">Reset to label values</button>
    </div>
    <div class="card">
      <h3>Your data</h3>
      <p class="note">Everything stays on this device. Back up now and then, and before you change phones or clear Chrome's data. Last backup: <b>${s.lastBackup ? fmtDate(s.lastBackup, { year: 'numeric' }) : 'never'}</b>.</p>
      <div class="row" style="flex-wrap:wrap"><button class="secondary" id="exp">Back up (.json)</button><button class="secondary" id="imp">Restore</button></div>
      <button class="secondary wide" id="csv" style="margin-top:10px">Export spreadsheet (.csv)</button>
      <button class="secondary wide" id="csvIn" style="margin-top:10px">Import from Shotsy or a spreadsheet (.csv)</button>
      <button class="secondary wide" id="summaryBtn" style="margin-top:10px">Summary for your prescriber</button>
      <button class="danger wide" id="wipe" style="margin-top:18px">Erase all data</button>
    </div>
    <p class="note" style="padding:0 6px">Halflife estimates drug levels from averages; it is not medical advice and can't tell you whether a dose is right for you. Talk to your prescriber about dosing.</p>
    </div></div>`;

  const set = (fn) => { fn(); save(); render(); };
  $('#sMed').onchange = (e) => set(() => (s.med = e.target.value));
  $('#sInt').onchange = (e) => set(() => { const n = Math.round(+e.target.value); s.intervalDays = Number.isFinite(n) ? Math.max(1, Math.min(31, n)) : 7; });
  $$('#themeChips .chip').forEach((b) => (b.onclick = () => set(() => { s.theme = b.dataset.theme; applyTheme(); })));
  $('#sUnit').onchange = (e) => set(() => (s.weightUnit = e.target.value));
  $('#sGoal').onchange = (e) => set(() => (s.goalKg = +e.target.value > 0 ? fromDisp(+e.target.value) : null));
  const ov = () => (s.overrides[s.med] = s.overrides[s.med] || {});
  $('#mHL').onchange = (e) => set(() => +e.target.value >= 12 && (ov().halfLifeH = +e.target.value));
  $('#mTmax').onchange = (e) => set(() => +e.target.value >= 1 && (ov().tmaxH = +e.target.value));
  $('#mF').onchange = (e) => set(() => +e.target.value >= 10 && (ov().F = Math.min(100, +e.target.value) / 100));
  $('#mUseF').onchange = (e) => set(() => (s.useF = e.target.checked));
  $('#mReset').onclick = () => set(() => delete s.overrides[s.med]);
  $('#addPlan').onclick = () => {
    const d = $('#pDate').value, dose = +$('#pDose').value;
    if (!d || !(dose > 0)) return toast('Pick a date and dose');
    set(() => state.plan.push({ id: store.uid(), med: s.med, t: fromDateInput(d, 0), doseMg: dose }));
  };
  $('#tFill') && ($('#tFill').onclick = () => fillStepUps(+$('#tTo').value));
  $('#summaryBtn').onclick = openReport;
  $$('[data-delplan]').forEach((b) => (b.onclick = () => set(() => (state.plan = state.plan.filter((p) => p.id !== b.dataset.delplan)))));
  $('#gcal').onclick = () => { const u = gcalUrl(); u ? window.open(u, '_blank') : toast('Log a shot first'); };
  $('#ics').onclick = () => { const t = icsText(); t ? download('halflife-reminder.ics', t, 'text/calendar') : toast('Log a shot first'); };
  $('#notif').onclick = enableNotifications;
  $('#exp').onclick = backupNow;
  $('#imp').onclick = () => $('#impFile').click();
  $('#csv').onclick = () => download(`halflife-${toDateInput(Date.now())}.csv`, csvText(), 'text/csv');
  $('#csvIn').onclick = () => $('#csvFile').click();
  $('#wipe').onclick = () => {
    if (!confirm('Erase every shot, weigh-in, check-in and vial on this device, along with the safety copies kept before imports and restores? This cannot be undone unless you have a backup file.')) return;
    if (prompt('Type ERASE to confirm') !== 'ERASE') return;
    store.eraseAll(); state = store.defaults(); save(); toast('All data erased'); setTab('home');
  };
}

// Step-ups every 4 weeks (or the first shot day after that) from the dose you are
// on now up to `target`. Replaces plan steps that are still ahead of you.
function fillStepUps(target) {
  const med = medKey(), all = medShots(), last = all.at(-1);
  if (!last) return;
  const ladder = MEDS[med].titration.filter((d) => d > last.doseMg && d <= target);
  if (!ladder.length) return;
  let i = all.length - 1;
  while (i > 0 && all[i - 1].doseMg === last.doseMg) i--;   // first shot of the current run at this dose
  const n = state.settings.intervalDays;
  const shotsPerStep = Math.ceil(28 / n);
  let k = 1;
  while (addDays(last.t, k * n) < addDays(all[i].t, 28) - HOUR) k++;
  changeWithUndo(`Added ${ladder.length} step-up${ladder.length === 1 ? '' : 's'}`, () => {
    state.plan = state.plan.filter((p) => p.med !== med || p.t <= last.t);
    for (const doseMg of ladder) {
      state.plan.push({ id: store.uid(), med, t: startOfDay(addDays(last.t, k * n)), doseMg });
      k += shotsPerStep;
    }
  });
}

// ---------- CSV import ----------
async function csvFileChosen(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let rows;
  try { rows = csvIn.parseCSV(await file.text()); } catch (err) { return alert('That file could not be read: ' + err.message); }
  if (rows.length < 2) return alert('That file has no rows to import.');
  const header = rows[0].map((h, i) => h.trim() || `Column ${i + 1}`);
  const data = rows.slice(1);
  const roles = csvIn.guessRoles(header);
  let unit = csvIn.guessWeightUnit(header, roles, data);
  let defMed = medKey();
  let order = csvIn.dateOrder(data, roles);
  const sample = (i) => data.map((r) => r[i]).find((v) => v && v.trim()) || '';
  openSheet('Import CSV', `
    <p class="note">${esc(file.name)}: ${data.length} rows. Check what each column holds; the guesses come from the column names.</p>
    ${header.map((h, i) => `<div class="maprow"><div><b>${esc(h)}</b><div class="small muted">${esc(sample(i).slice(0, 40)) || '(empty)'}</div></div>
      <select data-col="${i}">${csvIn.ROLES.map(([k, l]) => `<option value="${k}" ${roles[i] === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>`).join('')}
    <div class="row"><label><span>Weights are in</span><select id="ciUnit"><option value="lb">Pounds</option><option value="kg">Kilograms</option></select></label>
    <label><span>Drug if not named</span><select id="ciMed">${Object.entries(MEDS).map(([k, m]) => `<option value="${k}">${m.name}</option>`).join('')}</select></label></div>
    <label id="ciOrderRow"><span>Dates like 05/02/2026 are</span><select id="ciOrder"><option value="mdy">Month / day / year</option><option value="dmy">Day / month / year</option></select></label>
    <div class="card okline" id="ciSum" style="background:var(--bg)"></div>
    <button class="primary wide" id="ciGo">Import</button>`, (root) => {
    $('#ciUnit', root).value = unit;
    $('#ciMed', root).value = defMed;
    let result, orderPicked = false;
    $('#ciOrder', root).addEventListener('change', () => (orderPicked = true));
    const update = () => {
      $$('[data-col]', root).forEach((sel) => (roles[+sel.dataset.col] = sel.value));
      unit = $('#ciUnit', root).value; defMed = $('#ciMed', root).value;
      // Re-guess the date order when the date column changes, unless it was set by hand.
      order = csvIn.dateOrder(data, roles);
      if (order.sure || !orderPicked) $('#ciOrder', root).value = order.dayFirst ? 'dmy' : 'mdy';
      $('#ciOrderRow', root).style.display = order.numeric && !order.sure ? '' : 'none';
      const dayFirst = $('#ciOrder', root).value === 'dmy';
      const hasWhen = roles.includes('datetime') || roles.includes('date');
      const built = csvIn.buildEntries(data, roles, { weightUnit: unit, defaultMed: defMed, dayFirst });
      result = csvIn.dedupe(built, state);
      const parts = [`<b>${result.shots.length}</b> shot${result.shots.length === 1 ? '' : 's'} and <b>${result.weights.length}</b> weigh-in${result.weights.length === 1 ? '' : 's'} to add`];
      if (result.dupes) parts.push(`${result.dupes} already in your log or repeated in the file`);
      if (built.otherMed) parts.push(`${built.otherMed} shot${built.otherMed === 1 ? '' : 's'} of a drug Halflife doesn't model`);
      if (built.skipped) parts.push(`${built.skipped} row${built.skipped === 1 ? '' : 's'} with nothing usable`);
      const first = result.shots[0] || result.weights[0];
      $('#ciSum', root).innerHTML = hasWhen
        ? `${parts.join(' · ')}${first ? `<div class="small muted" style="margin-top:6px">First: ${fmtDT(first.t)}${first.doseMg ? `, ${fmtDose(first.doseMg)} ${esc(siteName(first.site))}` : `, ${fmtW(first.kg)}`}</div>` : ''}`
        : 'Pick which column holds the date.';
      $('#ciGo', root).disabled = !hasWhen || !(result.shots.length + result.weights.length);
    };
    $$('select', root).forEach((sel) => (sel.onchange = update));
    update();
    $('#ciGo', root).onclick = () => {
      const before = JSON.stringify(state);
      store.keepCopy('before-csv');
      for (const x of result.shots) state.shots.push({ id: store.uid(), vialId: null, ...x });
      for (const x of result.weights) state.weights.push({ id: store.uid(), ...x });
      save(); closeSheet(); setTab('home');
      toast(`Imported ${result.shots.length} shots, ${result.weights.length} weigh-ins`, { label: 'Undo', fn: () => { state = JSON.parse(before); save(); render(); toast('Import undone'); } });
    };
  });
}

async function restoreFile(e) {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const next = store.parseImport(await f.text());
    if (!confirm(`Replace what's on this device with the backup (${next.shots.length} shots, ${next.weights.length} weigh-ins, ${next.checkins.length} check-ins)?`)) return;
    store.keepCopy('before-restore');
    state = next; save(); toast('Backup restored'); setTab('home');
  } catch (err) { alert('That file could not be read: ' + err.message); }
}

// Share sheet on Android (save to Drive, email it), plain download elsewhere.
async function backupNow() {
  const name = `halflife-backup-${toDateInput(Date.now())}.json`;
  const json = JSON.stringify(state, null, 1);
  const done = () => { state.settings.lastBackup = Date.now(); save(); render(); };
  for (const type of ['application/json', 'text/plain']) {
    const file = new File([json], name, { type });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Halflife backup' }); done(); toast('Backup shared'); }
      catch (err) { if (err.name !== 'AbortError') { download(name, json, 'application/json'); done(); } }
      return;
    }
  }
  download(name, json, 'application/json');
  done();
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

const csvTime = (t) => toLocalInput(t).replace('T', ' ');
function csvText() {
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ['type', 'datetime', 'medication', 'dose_mg', 'site', 'units', 'vial', `weight_${wUnit()}`, ...SYMPTOMS.map(([k]) => k), 'notes'];
  const rows = [];
  for (const s of state.shots) {
    const v = state.vials.find((x) => x.id === s.vialId);
    rows.push(['shot', csvTime(s.t), s.med, s.doseMg, siteName(s.site), v && !isPen(v) ? (s.doseMg / v.conc * 100).toFixed(1) : '', v?.name || '', '', ...SYMPTOMS.map(() => ''), s.notes]);
  }
  for (const w of state.weights) rows.push(['weight', csvTime(w.t), '', '', '', '', '', toDisp(w.kg).toFixed(1), ...SYMPTOMS.map(() => ''), '']);
  for (const c of state.checkins) rows.push(['checkin', c.date, '', '', '', '', '', '', ...SYMPTOMS.map(([k]) => c.scores?.[k] ?? 0), c.notes]);
  rows.sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  return [head, ...rows].map((r) => r.map(q).join(',')).join('\r\n');
}

// ---------- reminders ----------
const icsStamp = (t) => new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
// Local wall-clock time with no zone, so a repeating reminder stays at the same hour all year.
const icsLocal = (t) => toLocalInput(t).replace(/[-:]/g, '') + '00';
function rrule() {
  const n = state.settings.intervalDays;
  return n % 7 === 0 ? `RRULE:FREQ=WEEKLY;INTERVAL=${n / 7}` : `RRULE:FREQ=DAILY;INTERVAL=${n}`;
}
function gcalUrl() {
  const due = nextDue();
  if (!due) return null;
  const q = new URLSearchParams({ action: 'TEMPLATE', text: 'Shot day', dates: `${icsLocal(due)}/${icsLocal(due + 15 * 60e3)}`, ctz: Intl.DateTimeFormat().resolvedOptions().timeZone, recur: rrule(), details: 'Log it in Halflife afterwards.' });
  return 'https://calendar.google.com/calendar/render?' + q.toString();
}
function icsText() {
  const due = nextDue();
  if (!due) return null;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Halflife//EN', 'BEGIN:VEVENT', // The same UID each time, so importing the file again moves the event instead of adding a second one.
    'UID:shot-day@halflife', `SEQUENCE:${Math.floor(Date.now() / 1000)}`, `DTSTAMP:${icsStamp(Date.now())}`,
    `DTSTART:${icsLocal(due)}`, 'DURATION:PT15M', rrule(), 'SUMMARY:Shot day', 'DESCRIPTION:Log it in Halflife afterwards.',
    'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', 'DESCRIPTION:Shot day', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

async function updateReminderCache() {
  if (!('caches' in window)) return;
  try {
    const c = await caches.open('halflife-meta');
    const url = new URL('__due', location.href).href;
    const old = await c.match(url).then((r) => r && r.json()).catch(() => null);
    const next = nextShot();
    const due = next?.t ?? null;
    const dose = next ? fmtDose(next.doseMg) : '';
    const body = { due, notified: old && old.due === due ? old.notified : null, dose, at: due ? fmtTime(due) : '', label: next ? `${dose} is due` : '' };
    await c.put(url, new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }));
  } catch (e) { console.warn('reminder cache', e); }
}

async function enableNotifications() {
  if (!('Notification' in window)) return toast('Notifications are not supported here');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { render(); return toast('Notifications are off'); }
  try {
    const reg = await navigator.serviceWorker.ready;
    if ('periodicSync' in reg) {
      await reg.periodicSync.register('dose-check', { minInterval: 6 * HOUR });
      toast('On. Chrome checks in the background a few times a day.');
    } else {
      toast('On, but this browser only checks when the app is opened. Use the calendar reminder too.');
    }
  } catch (e) {
    toast('Install the app to your home screen first, then try again.');
  }
  updateReminderCache();
  render();
}

// ---------- summary for the prescriber ----------
// A plain page of the log that prints (or saves as a PDF) cleanly. It takes over
// the screen like a separate page; Back, or the phone's back button, returns.
let reportDays = 84;
const reporting = () => document.body.classList.contains('reporting');

function openReport() {
  if (!reporting()) history.pushState({ report: 1 }, '');
  document.body.classList.add('reporting');
  applyTheme();
  renderReport();
  window.scrollTo(0, 0);
}
function closeReport() {
  document.body.classList.remove('reporting');
  $('#report').innerHTML = '';
  render();
}
window.addEventListener('popstate', () => { if (reporting()) closeReport(); });

function renderReport() {
  const el = $('#report');
  const now = Date.now();
  const cfg = medCfg(), p = params(), n = state.settings.intervalDays;
  const fmtDay = (t) => fmtDate(t, { year: 'numeric' });
  const taken = medShots().filter((s) => s.t <= now);
  const allTimes = [...state.shots, ...state.weights, ...state.checkins].map((x) => x.t).filter((t) => t <= now);
  const x0 = startOfDay(reportDays ? now - reportDays * DAY : Math.min(now, ...allTimes));
  const shots = taken.filter((s) => s.t >= x0);
  const weightsAll = state.weights.filter((w) => w.t <= now).sort((a, b) => a.t - b.t);
  const weights = weightsAll.filter((w) => w.t >= x0);
  const cks = state.checkins.filter((c) => c.t >= x0 && c.t <= now).sort((a, b) => a.t - b.t);

  // Runs of the same dose, over the whole log so "since" is right for the current one.
  const runs = [];
  for (const s of taken) {
    const r = runs.at(-1);
    if (r && r.doseMg === s.doseMg) { r.count++; r.to = s.t; } else runs.push({ doseMg: s.doseMg, from: s.t, to: s.t, count: 1 });
  }
  const runsIn = runs.filter((r) => r.to >= x0);
  const gaps = shots.map((s) => { const prev = taken.filter((x) => x.t < s.t).at(-1); return prev ? (s.t - prev.t) / DAY : null; });
  const realGaps = gaps.filter((g) => g != null);
  const late = realGaps.filter((g) => g > n + 1.5).length;
  const last = taken.at(-1);
  const lvl = taken.length ? levelAt(taken, now, p) : 0;

  let dosing = '<p class="muted">No shots logged in this period.</p>';
  if (shots.length) {
    dosing = `<div class="rfacts">
        <div><b>${fmtDose(last.doseMg)}</b><span>current dose, every ${n} day${n === 1 ? '' : 's'}, since ${fmtDay(runs.at(-1).from)}</span></div>
        <div><b>${shots.length}</b><span>shot${shots.length === 1 ? '' : 's'} logged${realGaps.length ? `, ${(realGaps.reduce((a, b) => a + b, 0) / realGaps.length).toFixed(1)} days apart on average` : ''}</span></div>
        <div><b>${late}</b><span>taken more than a day late${realGaps.length ? ` (longest gap ${Math.max(...realGaps).toFixed(1)} days)` : ''}</span></div>
        <div><b>${fmtMg(lvl)} mg</b><span>estimated in the body today, ${plateauPct(lvl, last.doseMg, tauMs() / HOUR, (now - last.t) / HOUR, p)}% of this dose's plateau</span></div>
      </div>
      <p><b>Dose steps:</b> ${runsIn.map((r) => `${fmtDose(r.doseMg)} from ${fmtDay(r.from)} (${r.count} shot${r.count === 1 ? '' : 's'})`).join('; ')}.</p>
      <canvas class="chart" id="rLvl"></canvas>
      <div class="rtable"><table><tr><th>Date</th><th>Dose</th><th>Site</th><th>Days since last</th><th>Notes</th></tr>
        ${shots.map((s, i) => `<tr><td>${fmtDay(s.t)}, ${fmtTime(s.t)}</td><td>${fmtDose(s.doseMg)}</td><td>${s.site ? esc(siteName(s.site)) : ''}</td><td>${gaps[i] == null ? '' : gaps[i].toFixed(1)}</td><td>${esc(s.notes)}</td></tr>`).reverse().join('')}
      </table></div>`;
  }

  let weight = '<p class="muted">No weigh-ins in this period.</p>';
  if (weights.length) {
    const a = weights[0], b = weights.at(-1), first = weightsAll[0];
    const d = b.kg - a.kg;
    const sign = (kg) => `${toDisp(kg) > 0 ? '+' : ''}${toDisp(kg).toFixed(1)} ${wUnit()}`;
    // The last weigh-in of each week keeps the table short when someone weighs daily.
    const byWeek = new Map();
    for (const w of weights) byWeek.set(Math.floor((startOfDay(w.t) - x0) / (7 * DAY)), w);
    const rows = [...byWeek.values()];
    weight = `<div class="rfacts">
        <div><b>${fmtW(b.kg)}</b><span>latest, ${fmtDay(b.t)}</span></div>
        <div><b>${weights.length > 1 ? sign(d) : '–'}</b><span>${weights.length > 1 ? `since ${fmtDay(a.t)} (${(d / a.kg * 100).toFixed(1)}%)` : 'only one weigh-in in this period'}</span></div>
        ${first.t < a.t ? `<div><b>${sign(b.kg - first.kg)}</b><span>since the first weigh-in, ${fmtW(first.kg)} on ${fmtDay(first.t)} (${((b.kg - first.kg) / first.kg * 100).toFixed(1)}%)</span></div>` : ''}
        ${state.settings.goalKg ? `<div><b>${fmtW(state.settings.goalKg)}</b><span>goal</span></div>` : ''}
      </div>
      ${weights.length > 1 ? '<canvas class="chart" id="rW"></canvas>' : ''}
      <div class="rtable"><table><tr><th>Week ending</th><th>Weight</th><th>Change</th></tr>
        ${rows.map((w, i) => `<tr><td>${fmtDay(w.t)}</td><td>${fmtW(w.kg)}</td><td>${i ? sign(w.kg - rows[i - 1].kg) : ''}</td></tr>`).reverse().join('')}
      </table></div>`;
  }

  let effects = '<p class="muted">No daily check-ins in this period.</p>';
  if (cks.length) {
    const notes = cks.filter((c) => c.notes).slice(-20).reverse();
    effects = `<p>${cks.length} daily check-in${cks.length === 1 ? '' : 's'}. Days each side effect was reported, by the worst level that day:</p>
      <div class="rtable"><table><tr><th>Side effect</th><th>Days reported</th><th>Mild</th><th>Moderate</th><th>Severe</th></tr>
        ${SYMPTOMS.map(([k, name]) => { const c = [1, 2, 3].map((v) => cks.filter((x) => x.scores?.[k] === v).length); const tot = c[0] + c[1] + c[2];
          return `<tr><td>${name}</td><td>${tot} of ${cks.length}</td><td>${c[0] || ''}</td><td>${c[1] || ''}</td><td>${c[2] || ''}</td></tr>`; }).join('')}
      </table></div>
      ${notes.length ? `<p><b>Notes from check-ins</b></p><ul class="rnotes">${notes.map((c) => `<li><b>${fmtDay(c.t)}:</b> ${esc(c.notes)}</li>`).join('')}</ul>` : ''}`;
  }

  el.innerHTML = `
    <div class="report-bar noprint">
      <button class="secondary" id="rClose">&larr; Back</button>
      <div class="chips" id="rRange">${[[28, '4 weeks'], [84, '12 weeks'], [182, '6 months'], [0, 'All']].map(([d, l]) => `<button class="chip ${reportDays === d ? 'on' : ''}" data-d="${d}">${l}</button>`).join('')}</div>
      <button class="primary" id="rPrint">Print or save as PDF</button>
    </div>
    <article class="report">
      <h1>${esc(cfg.name)} log summary</h1>
      <p class="rmeta">${fmtDay(x0)} to ${fmtDay(now)}</p>
      <h2>Dosing</h2>${dosing}
      <h2>Weight</h2>${weight}
      <h2>Side effects</h2>${effects}
      <p class="rfoot">Recorded by the patient in the Halflife app. Drug levels are estimates from a population-average model (half-life ${cfg.halfLifeH} h, peak ${cfg.tmaxH} h after a dose${state.settings.useF ? `, ${Math.round(cfg.F * 100)}% absorbed` : ''}), not measured values.</p>
    </article>`;
  $('#rClose').onclick = () => history.back();
  $('#rPrint').onclick = () => window.print();
  $$('#rRange .chip').forEach((b) => (b.onclick = () => { reportDays = +b.dataset.d; renderReport(); }));
  if ($('#rLvl')) levelChart($('#rLvl'), medShots(), [], x0, now, p);
  if ($('#rW')) weightChart($('#rW'), taken, p, x0, now);
}

// ---------- sheets ----------
function openSheet(title, html, mount) {
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  const dlg = $('#sheet');
  if (!dlg.open) dlg.showModal();
  mount && mount($('#sheetBody'));
}
const closeSheet = () => $('#sheet').close();

function shotSheet(shot) {
  const now = Date.now();
  const last = lastShot();
  const med = shot?.med || medKey();
  const doses = MEDS[med].doses;
  // A new shot from an open pen takes that pen's dose.
  const want = defaultDose(med);
  const supply0 = shot ? null : state.vials.find((v) => v.id === defaultSupply(med, want, !!activeStep(now, med)));
  const dose = shot?.doseMg ?? (isPen(supply0) ? supply0.doseMg : want);
  let site = shot?.site ?? suggestSite();
  const vialOpts = (m, sel) => `<option value="">Not tracking supply</option>` + state.vials
    .filter((v) => v.id === shot?.vialId || (v.med === m && !v.done))
    .map((v) => `<option value="${esc(v.id)}" ${v.id === sel ? 'selected' : ''}>${esc(v.name || (isPen(v) ? 'Pen' : 'Vial'))} (${isPen(v) ? `${fmtDose(v.doseMg)} pen, ${v.doses - penUsed(v, shot?.id)} left` : `${v.conc} mg/mL`})</option>`).join('');
  const vialId = shot ? shot.vialId || '' : supply0?.id || '';
  openSheet(shot ? 'Edit shot' : 'Log shot', `
    <form id="f">
      <label><span>When</span><input type="datetime-local" name="t" value="${toLocalInput(shot?.t ?? now)}" required></label>
      <label><span>Medication</span><select name="med">${Object.entries(MEDS).map(([k, m]) => `<option value="${k}" ${k === med ? 'selected' : ''}>${m.name}</option>`).join('')}</select></label>
      <div class="field"><span>Dose (mg)</span>
        <div class="chips" id="doseChips">${doses.map((d) => `<button type="button" class="chip ${d === dose ? 'on' : ''}" data-d="${d}">${d}</button>`).join('')}</div>
        <input type="number" name="dose" step="any" min="0.001" inputmode="decimal" value="${dose}" style="margin-top:8px" required>
      </div>
      <label><span>Drawn from</span><select name="vial">${vialOpts(med, vialId)}</select></label>
      <div id="draw"></div>
      <div class="field"><span>Site</span><div id="sites"></div></div>
      <label><span>Notes</span><textarea name="notes" placeholder="optional">${esc(shot?.notes || '')}</textarea></label>
      <div class="row"><button type="submit" class="primary">${shot ? 'Save' : 'Log shot'}</button>${shot ? '<button type="button" class="danger" id="del">Delete</button>' : ''}</div>
    </form>`, (root) => {
    const f = $('#f', root);
    const upd = () => { $('#draw', root).innerHTML = drawInfo(+f.dose.value, state.vials.find((v) => v.id === f.vial.value), shot?.id); };
    $$('#doseChips .chip', root).forEach((b) => (b.onclick = () => {
      $$('#doseChips .chip', root).forEach((x) => x.classList.remove('on'));
      b.classList.add('on'); f.dose.value = b.dataset.d; upd();
    }));
    f.dose.oninput = () => { $$('#doseChips .chip', root).forEach((x) => x.classList.toggle('on', +x.dataset.d === +f.dose.value)); upd(); };
    f.vial.onchange = () => {
      const v = state.vials.find((x) => x.id === f.vial.value);
      if (isPen(v)) { f.dose.value = v.doseMg; f.dose.oninput(); } else upd();
    };
    f.med.onchange = () => {
      const m = f.med.value, d0 = defaultDose(m);
      $('#doseChips', root).innerHTML = MEDS[m].doses.map((d) => `<button type="button" class="chip ${d === d0 ? 'on' : ''}" data-d="${d}">${d}</button>`).join('');
      $$('#doseChips .chip', root).forEach((b) => (b.onclick = () => { $$('#doseChips .chip', root).forEach((x) => x.classList.remove('on')); b.classList.add('on'); f.dose.value = b.dataset.d; upd(); }));
      f.dose.value = d0;
      f.vial.innerHTML = vialOpts(m, defaultSupply(m, d0, !!activeStep(Date.now(), m)));
      upd();
    };
    upd();
    siteMap($('#sites', root), { selected: site, onPick: (id) => (site = id) });
    f.onsubmit = (e) => {
      e.preventDefault();
      const t = new Date(f.t.value).getTime();
      const doseMg = +f.dose.value;
      if (!t || !(doseMg > 0)) return toast('Check the date and dose');
      if (t > Date.now() + HOUR && !confirm(`That time is ${relTime(t - Date.now())} from now. Log it anyway?`)) return;
      const near = state.shots.find((x) => x.id !== shot?.id && x.med === f.med.value && Math.abs(x.t - t) < 36 * HOUR);
      if (near && !confirm(`You already logged ${fmtDose(near.doseMg)} at ${fmtDT(near.t)}. Log another shot this close to it?`)) return;
      if (doseMg > MEDS[f.med.value].doses.at(-1) && !confirm(`${fmtDose(doseMg)} is above the usual top dose of ${fmtDose(MEDS[f.med.value].doses.at(-1))}. Is that right?`)) return;
      const rec = { id: shot?.id || store.uid(), t, med: f.med.value, doseMg, site, vialId: f.vial.value || null, notes: f.notes.value.trim() };
      if (shot) Object.assign(shot, rec); else state.shots.push(rec);
      if (f.med.value !== state.settings.med && !shot) state.settings.med = f.med.value;
      save(); closeSheet(); render();
      toast(shot ? 'Shot updated' : `Logged ${fmtDose(doseMg)}`);
    };
    $('#del', root) && ($('#del', root).onclick = () => {
      removeWithUndo('Shot', () => (state.shots = state.shots.filter((x) => x.id !== shot.id)));
    });
  });
}

function weightSheet(w) {
  const lastW = state.weights.slice().sort((a, b) => a.t - b.t).at(-1);
  const val = w ? toDisp(w.kg).toFixed(1) : lastW ? toDisp(lastW.kg).toFixed(1) : '';
  openSheet(w ? 'Edit weight' : 'Log weight', `
    <form id="f">
      <label><span>When</span><input type="datetime-local" name="t" value="${toLocalInput(w?.t ?? Date.now())}" required></label>
      <label><span>Weight (${wUnit()})</span><input type="number" name="v" step="0.1" min="20" inputmode="decimal" value="${val}" required></label>
      <div class="row"><button type="submit" class="primary">Save</button>${w ? '<button type="button" class="danger" id="del">Delete</button>' : ''}</div>
    </form>`, (root) => {
    const f = $('#f', root);
    f.v.select();
    f.onsubmit = (e) => {
      e.preventDefault();
      const t = new Date(f.t.value).getTime(), kg = fromDisp(+f.v.value);
      if (!t) return toast('Check the date');
      if (!(kg >= 25 && kg <= 350)) return toast(`Enter a weight between ${fmtW(25, 0)} and ${fmtW(350, 0)}`);
      const ref = state.weights.filter((x) => x.id !== w?.id).sort((a, b) => Math.abs(a.t - t) - Math.abs(b.t - t))[0];
      if (ref && Math.abs(kg - ref.kg) / ref.kg > 0.1 && !confirm(`${fmtW(kg)} is a big jump from ${fmtW(ref.kg)} on ${fmtDate(ref.t)}. Save it anyway?`)) return;
      const rec = { id: w?.id || store.uid(), t, kg };
      if (w) Object.assign(w, rec); else state.weights.push(rec);
      save(); closeSheet(); render(); toast('Weight saved');
    };
    $('#del', root) && ($('#del', root).onclick = () => {
      removeWithUndo('Weigh-in', () => (state.weights = state.weights.filter((x) => x.id !== w.id)));
    });
  });
}

// One check-in per day. Picking another day loads that day's entry (or a blank one)
// instead of moving the entry that was open.
function checkinSheet(c, day) {
  const date = day || c?.date || toDateInput(Date.now());
  c = state.checkins.find((x) => x.date === date);
  const sc = c?.scores || {};
  openSheet(c ? 'Edit check-in' : 'Daily check-in', `
    <form id="f">
      <label><span>Day</span><input type="date" name="date" value="${date}" max="${toDateInput(Date.now())}" required></label>
      ${SYMPTOMS.map(([k, n]) => `<div class="symrow"><span>${n}</span><div class="seg">${SEV.map((l, i) => `<label><input type="radio" name="${k}" value="${i}" ${(sc[k] ?? 0) === i ? 'checked' : ''}><span class="s${i}">${l}</span></label>`).join('')}</div></div>`).join('')}
      <label><span>Notes</span><textarea name="notes" placeholder="Meals, sleep, anything that stood out">${esc(c?.notes || '')}</textarea></label>
      <div class="row"><button type="submit" class="primary">Save</button>${c ? '<button type="button" class="danger" id="del">Delete</button>' : ''}</div>
    </form>`, (root) => {
    const f = $('#f', root);
    f.date.onchange = () => { if (f.date.value && f.date.value !== date) checkinSheet(null, f.date.value); };
    f.onsubmit = (e) => {
      e.preventDefault();
      const scores = Object.fromEntries(SYMPTOMS.map(([k]) => [k, +f[k].value]));
      const existing = state.checkins.find((x) => x.date === date);
      const rec = { id: existing?.id || store.uid(), date, t: fromDateInput(date), scores, notes: f.notes.value.trim() };
      if (existing) Object.assign(existing, rec); else state.checkins.push(rec);
      save(); closeSheet(); render(); toast('Check-in saved');
    };
    $('#del', root) && ($('#del', root).onclick = () => {
      removeWithUndo('Check-in', () => (state.checkins = state.checkins.filter((x) => x.id !== c.id)));
    });
  });
}

function vialSheet(v) {
  const kind = v ? (isPen(v) ? 'pen' : 'vial') : 'vial';
  openSheet(v ? (isPen(v) ? 'Edit pen' : 'Edit vial') : 'Add vial or pen', `
    <form id="f">
      ${v ? '' : `<div class="seg" style="margin-top:6px"><label><input type="radio" name="kind" value="vial" checked><span>Vial</span></label><label><input type="radio" name="kind" value="pen"><span>Pen</span></label></div>`}
      <label><span>Name</span><input type="text" name="name" value="${esc(v?.name || '')}" placeholder="e.g. Pharmacy vial #3, or KwikPen 7.5"></label>
      <label><span>Medication</span><select name="med">${Object.entries(MEDS).map(([k, m]) => `<option value="${k}" ${k === (v?.med || medKey()) ? 'selected' : ''}>${m.name}</option>`).join('')}</select></label>
      <div class="row" data-for="vial"><label><span>Strength (mg/mL)</span><input type="number" name="conc" step="any" min="0.01" value="${v?.conc ?? ''}"></label>
      <label><span>Volume (mL)</span><input type="number" name="volume" step="any" min="0.01" value="${v?.volume ?? ''}"></label></div>
      <div class="row" data-for="pen"><label><span>Dose per injection (mg)</span><input type="number" name="penDose" step="any" min="0.01" value="${v?.doseMg ?? defaultDose(v?.med || medKey())}"></label>
      <label><span>Doses in it</span><input type="number" name="penDoses" step="1" min="1" max="20" value="${v?.doses ?? 4}"></label></div>
      <p class="note" data-for="pen">A KwikPen holds 4 doses. For a box of single-dose pens, enter one item with the number of pens in the box.</p>
      <div class="row"><label><span>Opened</span><input type="date" name="opened" value="${toDateInput(v?.opened ?? Date.now())}"></label>
      <label><span>Use by</span><input type="date" name="useBy" value="${v?.useBy ? toDateInput(v.useBy) : ''}"></label></div>
      <div class="check"><input type="checkbox" name="done" ${v?.done ? 'checked' : ''}><span>Finished or thrown away</span></div>
      <div class="row"><button type="submit" class="primary">Save</button>${v ? '<button type="button" class="danger" id="del">Delete</button>' : ''}</div>
    </form>`, (root) => {
    const f = $('#f', root);
    const getKind = () => (v ? kind : f.querySelector('input[name=kind]:checked').value);
    const show = () => {
      const k = getKind();
      $$('[data-for]', root).forEach((el) => (el.style.display = el.dataset.for === k ? '' : 'none'));
      f.conc.required = f.volume.required = k === 'vial';
      f.penDose.required = f.penDoses.required = k === 'pen';
    };
    $$('input[name=kind]', root).forEach((r) => (r.onchange = show));
    show();
    f.onsubmit = (e) => {
      e.preventDefault();
      const k = getKind();
      const common = { id: v?.id || store.uid(), name: f.name.value.trim(), med: f.med.value,
        opened: f.opened.value ? fromDateInput(f.opened.value) : null, useBy: f.useBy.value ? fromDateInput(f.useBy.value, 0) + DAY - 60e3 : null, done: f.done.checked };
      const rec = k === 'pen'
        ? { ...common, kind: 'pen', doseMg: +f.penDose.value, doses: Math.max(1, Math.round(+f.penDoses.value)) }
        : { ...common, kind: 'vial', conc: +f.conc.value, volume: +f.volume.value };
      if (v) { for (const key of ['conc', 'volume', 'doseMg', 'doses']) delete v[key]; Object.assign(v, rec); } else state.vials.push(rec);
      save(); closeSheet(); render(); toast(k === 'pen' ? 'Pen saved' : 'Vial saved');
    };
    $('#del', root) && ($('#del', root).onclick = () => {
      const n = state.shots.filter((s) => s.vialId === v.id).length;
      const what = isPen(v) ? 'pen' : 'vial';
      if (!confirm(n ? `Delete this ${what}? ${n} logged shot${n === 1 ? '' : 's'} will keep their dose but lose the link to it.` : `Delete this ${what}?`)) return;
      removeWithUndo(isPen(v) ? 'Pen' : 'Vial', () => {
        state.shots.forEach((s) => { if (s.vialId === v.id) s.vialId = null; });
        state.vials = state.vials.filter((x) => x.id !== v.id);
      });
    });
  });
}

function addMenu() {
  openSheet('Add', `
    <div style="display:grid;gap:10px;padding-top:6px">
      <button class="primary" id="aShot">💉 Shot</button>
      <button class="secondary" id="aW">⚖ Weight</button>
      <button class="secondary" id="aC">✓ Daily check-in</button>
    </div>`, (root) => {
    $('#aShot', root).onclick = () => shotSheet();
    $('#aW', root).onclick = () => weightSheet();
    $('#aC', root).onclick = () => checkinSheet();
  });
}

// ---------- boot ----------
applyTheme();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { applyTheme(); render(); });
$$('#tabs button').forEach((b) => (b.onclick = () => setTab(b.dataset.tab)));
$('#fab').onclick = addMenu;
$('#sheetClose').onclick = closeSheet;
$('#impFile').onchange = restoreFile;
$('#csvFile').onchange = csvFileChosen;
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
const hashTab = location.hash.slice(1);
setTab(['home', 'history', 'trends', 'supplies', 'settings'].includes(hashTab) ? hashTab : 'home');

// App-icon shortcuts open straight into a form (?add=shot, weight or checkin).
const addParam = new URLSearchParams(location.search).get('add');
if (addParam) {
  history.replaceState(null, '', location.pathname + location.hash);
  ({ shot: shotSheet, weight: weightSheet, checkin: checkinSheet })[addParam]?.();
}

// Another window or the installed app changed the log: take its copy, so this
// one can't save over it with what it loaded earlier.
window.addEventListener('storage', (e) => {
  if (e.key !== null && e.key !== store.STORAGE_KEY) return;
  state = store.load();
  if ($('#sheet').open) closeSheet();
  if (reporting()) renderReport(); else render();
  toast('Updated from another window');
});
// Refresh the countdown each minute, but not while someone is reading the chart.
setInterval(() => { if (tab === 'home' && !reporting() && !$('#sheet').open && $('#homeChart')?._sx == null) render(); }, 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !reporting() && !$('#sheet').open) render(); });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  // The app opens from its saved copy and checks for a newer one in the background.
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'updated') toast('New version ready', { label: 'Reload', fn: () => location.reload() });
  });
}
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
updateReminderCache();
