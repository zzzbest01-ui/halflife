// All data lives in this browser's localStorage. Nothing is sent anywhere.
import { MEDS } from './pk.js';

const KEY = 'halflife.v1';

export function defaults() {
  return {
    version: 1,
    settings: {
      med: 'tirzepatide',
      intervalDays: 7,
      weightUnit: 'lb',
      useF: true,
      overrides: {},      // per-med { halfLifeH, tmaxH, F }
      goalKg: null,
      lastBackup: null,
      theme: 'system',   // system | dark | light
    },
    shots: [],     // { id, t, med, doseMg, site, vialId, notes }
    weights: [],   // { id, t, kg }
    checkins: [],  // { id, date:'YYYY-MM-DD', t, scores:{...}, notes }
    vials: [],     // supplies: { id, kind:'vial', name, med, conc, volume, opened, useBy, done } or { kind:'pen', doseMg, doses, ... }
    plan: [],      // { id, med, t, doseMg }  dose to use from date t onward
  };
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Records from storage or a backup file are checked before use: anything
// malformed is dropped rather than crashing the app or reaching the page as HTML.
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const pos = (v) => (num(v) > 0 ? v : null);
const id = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : uid());
const optId = (v) => (typeof v === 'string' && /^[\w-]{1,40}$/.test(v) ? v : null);
const med = (v) => (typeof v === 'string' && Object.hasOwn(MEDS, v) ? v : null);
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const arr = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

function clean(s) {
  const d = defaults();
  const st = s.settings && typeof s.settings === 'object' ? s.settings : {};
  const overrides = {};
  for (const [k, o] of Object.entries(st.overrides && typeof st.overrides === 'object' ? st.overrides : {})) {
    if (!med(k) || !o || typeof o !== 'object') continue;
    const c = {};
    if (num(o.halfLifeH) >= 12) c.halfLifeH = o.halfLifeH;
    if (num(o.tmaxH) >= 1) c.tmaxH = o.tmaxH;
    if (num(o.F) > 0 && o.F <= 1) c.F = o.F;
    overrides[k] = c;
  }
  const interval = Math.round(num(st.intervalDays) ?? 7);
  return {
    version: 1,
    settings: {
      med: med(st.med) || d.settings.med,
      intervalDays: Math.max(1, Math.min(31, interval)),
      weightUnit: st.weightUnit === 'kg' ? 'kg' : 'lb',
      useF: st.useF !== false,
      overrides,
      goalKg: pos(st.goalKg),
      lastBackup: pos(st.lastBackup),
      theme: ['system', 'dark', 'light'].includes(st.theme) ? st.theme : 'system',
    },
    shots: arr(s.shots).filter((x) => num(x.t) && pos(x.doseMg) && med(x.med))
      .map((x) => ({ id: id(x.id), t: x.t, med: x.med, doseMg: x.doseMg, site: optId(x.site), vialId: optId(x.vialId), notes: str(x.notes) })),
    weights: arr(s.weights).filter((x) => num(x.t) && pos(x.kg)).map((x) => ({ id: id(x.id), t: x.t, kg: x.kg })),
    checkins: arr(s.checkins).filter((x) => typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date)).map((x) => {
      const scores = {};
      for (const [k, v] of Object.entries(x.scores && typeof x.scores === 'object' ? x.scores : {})) {
        if (/^\w{1,30}$/.test(k) && [0, 1, 2, 3].includes(v)) scores[k] = v;
      }
      const [y, m, dd] = x.date.split('-').map(Number);
      return { id: id(x.id), date: x.date, t: num(x.t) ?? new Date(y, m - 1, dd, 12).getTime(), scores, notes: str(x.notes) };
    }),
    vials: arr(s.vials).filter((x) => (x.kind === 'pen' ? pos(x.doseMg) && Number.isInteger(x.doses) && x.doses >= 1 : pos(x.conc) && pos(x.volume))).map((x) => ({
      id: id(x.id), name: str(x.name, 80), med: med(x.med) || 'tirzepatide',
      ...(x.kind === 'pen' ? { kind: 'pen', doseMg: x.doseMg, doses: Math.min(x.doses, 100) } : { kind: 'vial', conc: x.conc, volume: x.volume }),
      opened: num(x.opened), useBy: num(x.useBy), done: !!x.done,
    })),
    plan: arr(s.plan).filter((x) => num(x.t) && pos(x.doseMg) && med(x.med)).map((x) => ({ id: id(x.id), med: x.med, t: x.t, doseMg: x.doseMg })),
  };
}

export function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return defaults();
  try {
    return clean(JSON.parse(raw));
  } catch (e) {
    // Keep the unreadable copy instead of overwriting it on the next save.
    localStorage.setItem(KEY + '.unreadable.' + Date.now(), raw);
    console.error('Halflife: saved data could not be read', e);
    return defaults();
  }
}

// Returns false when the browser refuses the write (storage full or blocked).
export function save(state) {
  const json = JSON.stringify(state);
  try {
    localStorage.setItem(KEY, json);
    return true;
  } catch (e) {
    // Safety copies are the only thing here that can be given up to make room.
    clearCopies();
    try { localStorage.setItem(KEY, json); return true; } catch (e2) { console.error('Halflife: save failed', e2); return false; }
  }
}

const copyKeys = () => Object.keys(localStorage).filter((k) => k.startsWith(KEY + '.'));
const keyTime = (k) => +k.slice(k.lastIndexOf('.') + 1) || 0;

// Keeps a copy of the current data under a side key (e.g. before a restore),
// and only the newest few of those copies.
export function keepCopy(tag, keep = 3) {
  const raw = localStorage.getItem(KEY);
  if (!raw) return;
  try { localStorage.setItem(`${KEY}.${tag}.${Date.now()}`, raw); } catch (e) { console.warn('Halflife: no room for a safety copy', e); }
  copyKeys().sort((a, b) => keyTime(b) - keyTime(a)).slice(keep).forEach((k) => localStorage.removeItem(k));
}

export function clearCopies() {
  copyKeys().forEach((k) => localStorage.removeItem(k));
}

// Removes the log and every safety copy of it.
export function eraseAll() {
  clearCopies();
  localStorage.removeItem(KEY);
}

export const STORAGE_KEY = KEY;

export function parseImport(text) {
  const obj = JSON.parse(text);
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.shots)) throw new Error('Not a Halflife backup file');
  return clean(obj);
}
