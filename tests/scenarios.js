// Edge-case harness: run in the browser console on the local dev server
// (await import('./tests/scenarios.js')).run()
// Loads each scenario into localStorage, opens the app in an iframe, visits every
// tab and reports text that looks broken (NaN, Infinity, undefined, Invalid Date).
const DAY = 864e5, H = 36e5;
const KEY = 'halflife.v1';
const base = () => ({ version: 1, settings: { med: 'tirzepatide', intervalDays: 7, weightUnit: 'lb', useF: true, overrides: {}, goalKg: null }, shots: [], weights: [], checkins: [], vials: [], plan: [] });
const shot = (id, t, dose = 5, extra = {}) => ({ id, t, med: 'tirzepatide', doseMg: dose, site: 'abd-ul', vialId: null, notes: '', ...extra });
const dstr = (t) => new Date(t - new Date(t).getTimezoneOffset() * 6e4).toISOString().slice(0, 10);

export function scenarios() {
  const now = Date.now();
  const S = {};
  S.empty = base();
  S.oneShotNow = { ...base(), shots: [shot('a', now - 60e3)] };
  S.longOverdue = { ...base(), shots: [shot('a', now - 30 * DAY)] };
  S.futureShot = { ...base(), shots: [shot('a', now - 7 * DAY), shot('b', now + 2 * DAY)] };
  S.weightsOnly = { ...base(), weights: [{ id: 'w1', t: now - 3 * DAY, kg: 100 }, { id: 'w2', t: now, kg: 99 }] };
  S.oldWeightsOnly = { ...base(), shots: [shot('a', now - 2 * DAY)], weights: [{ id: 'w1', t: now - 200 * DAY, kg: 100 }, { id: 'w2', t: now - 190 * DAY, kg: 99 }] };
  S.oneWeight = { ...base(), weights: [{ id: 'w1', t: now, kg: 90 }], settings: { ...base().settings, weightUnit: 'kg', goalKg: 80 } };
  S.sema14 = { ...base(), settings: { ...base().settings, med: 'semaglutide', intervalDays: 14 }, shots: [shot('a', now - 20 * DAY, 0.5, { med: 'semaglutide' }), shot('b', now - 6 * DAY, 1, { med: 'semaglutide' })] };
  S.daily = { ...base(), settings: { ...base().settings, intervalDays: 1 }, shots: [shot('a', now - 2 * H, 1)] };
  S.otherMedOnly = { ...base(), shots: [shot('a', now - DAY, 0.5, { med: 'semaglutide' })] };
  S.emptyVial = { ...base(), shots: [shot('a', now - DAY, 5, { vialId: 'v' })], vials: [{ id: 'v', name: '<b>x</b>', med: 'tirzepatide', conc: 5, volume: 1, opened: now - 9 * DAY, useBy: now - DAY, done: false }] };
  S.xssNotes = { ...base(), shots: [shot('a', now - DAY, 5, { notes: '<img src=x onerror=alert(1)>' })], checkins: [{ id: 'c', date: dstr(now), t: now, scores: { nausea: 2 }, notes: '<script>alert(2)</script>' }] };
  S.twoCheckins = { ...base(), shots: [shot('a', now - 3 * DAY)], checkins: [0, 1].map((i) => ({ id: 'c' + i, date: dstr(now - i * DAY), t: now - i * DAY, scores: { nausea: i }, notes: '' })) };
  S.flatCheckins = { ...base(), shots: [shot('a', now - 10 * DAY), shot('b', now - 3 * DAY)], checkins: Array.from({ length: 8 }, (_, i) => ({ id: 'c' + i, date: dstr(now - i * DAY), t: now - i * DAY, scores: {}, notes: '' })) };
  S.planPast = { ...base(), shots: [shot('a', now - 3 * DAY, 2.5)], plan: [{ id: 'p', med: 'tirzepatide', t: now - 10 * DAY, doseMg: 5 }] };
  S.manyShots = { ...base(), shots: Array.from({ length: 300 }, (_, i) => shot('s' + i, now - (300 - i) * 7 * DAY + DAY, 2.5 + (i % 6) * 2.5)) };
  S.missingFields = { version: 1, shots: [{ id: 'a', t: now - DAY, med: 'tirzepatide', doseMg: 5 }] };
  S.hostile = { version: 1, settings: { med: 'nope', intervalDays: '<b>7</b>', overrides: { x: 1, tirzepatide: { halfLifeH: -5 } } },
    shots: [shot('"><img src=x onerror=alert(1)>', now - DAY), { id: 'b', t: 'soon', med: 'tirzepatide', doseMg: 5 }, { id: 'c', t: now - 2 * DAY, med: 'retatrutide', doseMg: 4 }, null, 7],
    vials: [{ id: 'v', conc: '<img>', volume: 2, med: 'x' }, { id: 'v2', name: 'ok', conc: 10, volume: 2, med: 'zzz' }],
    weights: [{ id: 'w', t: now, kg: 'heavy' }], checkins: [{ id: 'c', date: 'yesterday' }], plan: 'no' };
  S.oldPlanStep = { ...base(), shots: [shot('a', now - 3 * DAY, 7.5)], plan: [{ id: 'p', med: 'tirzepatide', t: now - 60 * DAY, doseMg: 5 }] };
  S.penSupply = { ...base(), shots: [shot('a', now - 6 * DAY, 7.5, { vialId: 'p' })], vials: [{ id: 'p', kind: 'pen', name: 'KwikPen', med: 'tirzepatide', doseMg: 7.5, doses: 4, opened: now - 6 * DAY, useBy: null, done: false }] };
  S.outOfSupply = { ...base(), shots: [0, 1, 2, 3].map((i) => shot('s' + i, now - (4 - i) * 7 * DAY, 5, { vialId: 'p' })), vials: [{ id: 'p', kind: 'pen', name: 'Box', med: 'tirzepatide', doseMg: 5, doses: 4, opened: now - 30 * DAY, useBy: null, done: false }] };
  S.lightTheme = { ...base(), settings: { ...base().settings, theme: 'light' }, shots: [shot('a', now - 3 * DAY)], weights: [{ id: 'w', t: now, kg: 90 }] };
  S.futureOnly = { ...base(), shots: [shot('a', now + 2 * DAY)] };
  S.stepUpOldPen = { ...base(), shots: [shot('a', now - 7 * DAY, 5, { vialId: 'p' })], plan: [{ id: 'pl', med: 'tirzepatide', t: now - DAY, doseMg: 7.5 }],
    vials: [{ id: 'p', kind: 'pen', name: 'Pen5', med: 'tirzepatide', doseMg: 5, doses: 4, opened: now - 8 * DAY, useBy: null, done: false }] };
  S.goalAbove = { ...base(), weights: [{ id: 'w1', t: now - 10 * DAY, kg: 80 }, { id: 'w2', t: now, kg: 79 }], settings: { ...base().settings, goalKg: 90 } };
  return S;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function run({ only } = {}) {
  const saved = localStorage.getItem(KEY);
  const out = [];
  try {
    for (const [name, data] of Object.entries(scenarios())) {
      if (only && !only.includes(name)) continue;
      localStorage.setItem(KEY, JSON.stringify(data));
      const f = document.createElement('iframe');
      f.style.cssText = 'width:390px;height:844px;position:fixed;left:-2000px;top:0';
      const errors = [];
      document.body.appendChild(f);
      f.contentWindow.addEventListener('error', (e) => errors.push(e.message));
      f.src = '/index.html?t=' + Date.now();
      await new Promise((r) => (f.onload = r));
      f.contentWindow.addEventListener('error', (e) => errors.push(e.message));
      f.contentWindow.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason)));
      await sleep(400);
      const doc = f.contentDocument;
      const problems = [];
      for (const tab of ['home', 'history', 'trends', 'supplies', 'settings']) {
        const t0 = performance.now();
        doc.querySelector(`[data-tab=${tab}]`).click();
        await sleep(120);
        const ms = performance.now() - t0 - 120;
        const text = doc.querySelector('#view').innerText;
        const bad = text.match(/NaN|Infinity|undefined|Invalid Date|\bnull\b|-1\.00/g);
        if (bad) problems.push(`${tab}: ${[...new Set(bad)].join(',')}`);
        if (!text.trim()) problems.push(`${tab}: empty view`);
        if (doc.querySelector('#view img, #view script')) problems.push(`${tab}: injected element`);
        if (ms > 400) problems.push(`${tab}: slow ${Math.round(ms)}ms`);
        // every chart should have painted something in its plot area
        for (const cv of doc.querySelectorAll('#view canvas')) {
          const c = cv.getContext('2d');
          const d = c.getImageData(cv.width * 0.15, 0, cv.width * 0.8, cv.height * 0.85).data;
          let lit = 0;
          for (let i = 3; i < d.length; i += 4) if (d[i] > 0) lit++;
          if (lit < 50) problems.push(`${tab}: blank chart #${cv.id}`);
        }
      }
      // open each add sheet and close it
      for (const fn of ['aShot', 'aW', 'aC']) {
        doc.querySelector('#fab').click(); await sleep(50);
        doc.querySelector('#' + fn).click(); await sleep(80);
        const st = doc.querySelector('#sheetBody').innerText;
        if (/NaN|undefined|Infinity/.test(st)) problems.push(`sheet ${fn}: ${st.match(/NaN|undefined|Infinity/)[0]}`);
        doc.querySelector('#sheet').close();
      }
      out.push({ name, ok: !problems.length && !errors.length, problems, errors });
      f.remove();
    }
  } finally {
    if (saved == null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, saved);
    // This page is the app too: make it drop whatever scenario it picked up from the iframes.
    window.dispatchEvent(new StorageEvent('storage', { key: KEY }));
  }
  return out;
}
