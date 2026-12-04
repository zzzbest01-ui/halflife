// All data lives in this browser's localStorage. Nothing is sent anywhere.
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
    },
    shots: [],     // { id, t, med, doseMg, site, vialId, units, notes }
    weights: [],   // { id, t, kg }
    checkins: [],  // { id, date:'YYYY-MM-DD', t, scores:{...}, notes }
    vials: [],     // { id, name, med, conc, volume, opened, useBy, done }
    plan: [],      // { id, med, t, doseMg }  dose to use from date t onward
  };
}

function migrate(s) {
  const d = defaults();
  const out = { ...d, ...s, settings: { ...d.settings, ...(s.settings || {}) } };
  for (const k of ['shots', 'weights', 'checkins', 'vials', 'plan']) if (!Array.isArray(out[k])) out[k] = [];
  return out;
}

export function load() {
  const raw = localStorage.getItem(KEY);
  if (!raw) return defaults();
  try {
    return migrate(JSON.parse(raw));
  } catch (e) {
    // Keep the unreadable copy instead of overwriting it on the next save.
    localStorage.setItem(KEY + '.unreadable.' + Date.now(), raw);
    console.error('Halflife: saved data could not be read', e);
    return defaults();
  }
}

export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export function parseImport(text) {
  const obj = JSON.parse(text);
  if (!obj || typeof obj !== 'object' || !Array.isArray(obj.shots)) throw new Error('Not a Halflife backup file');
  return migrate(obj);
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
