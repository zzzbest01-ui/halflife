// CSV import for other trackers (Shotsy and the like) and spreadsheets.
// Column layouts differ between apps, so each column gets a guessed role that
// the person can change before anything is imported.

export const ROLES = [
  ['ignore', 'Ignore'],
  ['datetime', 'Date and time'],
  ['date', 'Date'],
  ['time', 'Time'],
  ['dose', 'Dose (mg)'],
  ['med', 'Medication'],
  ['site', 'Injection site'],
  ['weight', 'Weight'],
  ['notes', 'Notes'],
  ['type', 'Entry type'],
];

// RFC 4180-ish: quoted fields, doubled quotes, commas/semicolons/tabs, CRLF.
export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t'].map((d) => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

export function guessRoles(header) {
  const used = new Set();
  return header.map((h) => {
    const s = h.toLowerCase().trim();
    let r = 'ignore';
    if (/^(type|kind|entry|category|record)/.test(s)) r = 'type';
    else if (/date.*time|time.*date|timestamp|datetime|logged|when/.test(s)) r = 'datetime';
    else if (/date|day/.test(s)) r = 'date';
    else if (/time|hour/.test(s)) r = 'time';
    else if (/weight|lbs?\b|\bkg\b|body ?mass/.test(s)) r = 'weight';
    else if (/dose|dosage|\bmg\b|amount|strength/.test(s)) r = 'dose';
    else if (/med|drug|brand|compound|product|shot name|peptide/.test(s)) r = 'med';
    else if (/site|location|area|spot|placement/.test(s)) r = 'site';
    else if (/note|comment|memo|description/.test(s)) r = 'notes';
    if (r !== 'ignore' && r !== 'notes' && used.has(r)) r = 'ignore';
    used.add(r);
    return r;
  });
}

export function guessWeightUnit(header, roles, rows) {
  const i = roles.indexOf('weight');
  if (i < 0) return 'lb';
  if (/kg|kilo/i.test(header[i])) return 'kg';
  if (/lb|pound/i.test(header[i])) return 'lb';
  const sample = rows.map((r) => r[i]).find((v) => /kg|lb/i.test(v || ''));
  if (sample) return /kg/i.test(sample) ? 'kg' : 'lb';
  return 'lb';
}

const number = (v) => {
  const m = String(v ?? '').replace(',', '.').match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : NaN;
};

// Dates as Shotsy, Sheets or Excel are likely to write them.
export function parseWhen(dateStr, timeStr) {
  let s = String(dateStr ?? '').trim();
  const t = String(timeStr ?? '').trim();
  if (!s) return NaN;
  if (/^\d{5}(\.\d+)?$/.test(s)) {           // Excel serial day number
    const v = parseFloat(s);
    const d = new Date(Math.round((v - 25569) * 864e5));
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()).getTime();
  }
  let y, mo, d, rest = '';
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](.*))?$/);
  if (m) { [, y, mo, d, rest = ''] = m; }
  else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:,?\s+(.*))?$/))) {
    [, mo, d, y, rest = ''] = m;                // US order: month/day/year
    if (+mo > 12 && +d <= 12) [mo, d] = [d, mo]; // clearly day/month
    if (y.length === 2) y = '20' + y;
  } else {
    const p = Date.parse(t ? `${s} ${t}` : s);
    return Number.isNaN(p) ? NaN : p;
  }
  // An ISO string with a zone (Z or +hh:mm) is an exact instant.
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(rest)) return Date.parse(s);
  const clock = (t || rest).trim();
  let hh = 12, mm = 0;
  const c = clock.match(/^(\d{1,2})(?::(\d{2}))?(?::\d{2}(?:\.\d+)?)?\s*([ap]\.?m\.?)?/i);
  if (c && clock) {
    hh = +c[1]; mm = +(c[2] || 0);
    const ap = c[3]?.[0]?.toLowerCase();
    if (ap === 'p' && hh < 12) hh += 12;
    if (ap === 'a' && hh === 12) hh = 0;
  }
  const out = new Date(+y, +mo - 1, +d, hh, mm).getTime();
  return +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? out : NaN;
}

export function guessMed(text, fallback) {
  const s = String(text || '').toLowerCase();
  if (/tirz|mounjaro|zepbound/.test(s)) return 'tirzepatide';
  if (/sema|ozempic|wegovy|rybelsus/.test(s)) return 'semaglutide';
  return s.trim() ? null : fallback;   // a named drug we don't model is skipped
}

export function guessSite(text) {
  const s = String(text || '').toLowerCase();
  if (!s.trim()) return null;
  const side = /\bleft\b|\bl\b|\(l\)/.test(s) ? 'l' : /\bright\b|\br\b|\(r\)/.test(s) ? 'r' : null;
  if (/thigh|leg/.test(s)) return side ? `thigh-${side}` : null;
  if (/arm|tricep/.test(s)) return side ? `arm-${side}` : null;
  if (/abd|stomach|belly|tummy|navel|waist/.test(s)) {
    const v = /upper|top|above/.test(s) ? 'u' : /lower|bottom|below/.test(s) ? 'l' : 'l';
    return side ? `abd-${v}${side}` : null;
  }
  return null;
}

// rows: data rows (no header). Returns entries plus counts for the preview.
export function buildEntries(rows, roles, { weightUnit = 'lb', defaultMed = 'tirzepatide' } = {}) {
  const col = (r, role) => { const i = roles.indexOf(role); return i < 0 ? '' : (r[i] ?? ''); };
  const shots = [], weights = [];
  let skipped = 0, otherMed = 0;
  for (const r of rows) {
    const t = roles.includes('datetime') ? parseWhen(col(r, 'datetime'), col(r, 'time')) : parseWhen(col(r, 'date'), col(r, 'time'));
    if (!Number.isFinite(t)) { skipped++; continue; }
    const type = col(r, 'type').toLowerCase();
    const notes = roles.map((role, i) => (role === 'notes' ? (r[i] || '').trim() : '')).filter(Boolean).join(' · ');
    let used = false, other = false;
    const dose = number(col(r, 'dose'));
    if (dose > 0 && !/weight|check|symptom|meal/.test(type)) {
      const med = guessMed(col(r, 'med'), defaultMed);
      if (med) { shots.push({ t, med, doseMg: dose, site: guessSite(col(r, 'site')), notes: notes.slice(0, 500) }); used = true; }
      else { otherMed++; other = true; }
    }
    const w = number(col(r, 'weight'));
    if (w > 0 && !/shot|injection|dose/.test(type)) {
      const kg = weightUnit === 'kg' ? w : w / 2.20462;
      if (kg > 20 && kg < 400) { weights.push({ t, kg }); used = true; }
    }
    if (!used && !other) skipped++;
  }
  return { shots, weights, skipped, otherMed };
}

// Drop entries that are already in the log (same drug within 2 h; same weight same day).
export function dedupe(entries, state) {
  const shots = entries.shots.filter((s) => !state.shots.some((x) => x.med === s.med && Math.abs(x.t - s.t) < 2 * 36e5));
  const day = (t) => new Date(t).toDateString();
  const weights = entries.weights.filter((w) => !state.weights.some((x) => day(x.t) === day(w.t) && Math.abs(x.kg - w.kg) < 0.1));
  return { shots, weights, dupes: entries.shots.length - shots.length + entries.weights.length - weights.length };
}
