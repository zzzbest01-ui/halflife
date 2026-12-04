// Checks of the dose maths, the CSV importer and backup validation.
// Run with:  npm test   (or: node --test tests/unit.test.js). No browser needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MEDS, model, kaFromTmax, unitAmount, levelAt, peakBetween, steadyStateAt, plateauPct } from '../pk.js';
import { parseCSV, guessRoles, dateOrder, parseWhen, guessSite, guessMed, buildEntries, dedupe } from '../importcsv.js';
import { parseImport } from '../store.js';

const HOUR = 36e5, DAY = 864e5;
const tirz = model({ ...MEDS.tirzepatide, useF: true });
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
const local = (y, mo, d, h = 12, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();

test('single dose peaks at the label time and halves every half-life', () => {
  const shots = [{ t: 0, doseMg: 5 }];
  const peak = peakBetween(shots, 0, 10 * DAY, tirz);
  near(peak.t / HOUR, 24, 1);
  // Long after absorption has finished, 120 h later the amount has halved.
  near(levelAt(shots, 30 * DAY + 120 * HOUR, tirz) / levelAt(shots, 30 * DAY, tirz), 0.5, 0.001);
});

test('absorption rate solves back to the requested peak time', () => {
  for (const [hl, tmax] of [[120, 24], [168, 48], [120, 8], [120, 72]]) {
    const ke = Math.LN2 / hl, ka = kaFromTmax(ke, tmax);
    near(Math.log(ka / ke) / (ka - ke), tmax, 0.01);
  }
});

test('nothing is in the body before the shot, and never more than the dose', () => {
  assert.equal(unitAmount(tirz, 0), 0);
  assert.equal(unitAmount(tirz, -5), 0);
  for (let h = 1; h < 2000; h += 7) assert.ok(unitAmount(tirz, h) < 1);
});

test('5 mg weekly settles at about 5.7 mg high and 2.55 mg low', () => {
  const shots = Array.from({ length: 30 }, (_, i) => ({ t: i * 7 * DAY, doseMg: 5 }));
  const lastT = 29 * 7 * DAY;
  near(peakBetween(shots, lastT, lastT + 7 * DAY, tirz).v, 5.7, 0.1);
  near(levelAt(shots, lastT + 7 * DAY, tirz), 2.55, 0.05);
  // The closed-form plateau agrees with adding the shots up one by one.
  near(steadyStateAt(5, 168, 168, tirz), levelAt(shots, lastT + 7 * DAY, tirz), 0.01);
});

test('doubling the dose doubles the level', () => {
  const a = [{ t: 0, doseMg: 5 }, { t: 7 * DAY, doseMg: 5 }], b = a.map((s) => ({ ...s, doseMg: 10 }));
  near(levelAt(b, 9 * DAY, tirz), 2 * levelAt(a, 9 * DAY, tirz), 1e-9);
});

test('plateau share falls when a shot is late', () => {
  const steady = Array.from({ length: 30 }, (_, i) => ({ t: i * 7 * DAY, doseMg: 5 }));
  const lastT = 29 * 7 * DAY;
  const pct = (shots, since) => plateauPct(levelAt(shots, lastT + since * DAY, tirz), 5, 168, since * 24, tirz);
  assert.equal(pct(steady, 3), 100);          // on schedule at the plateau
  assert.equal(pct(steady, 7), 100);          // shot day
  assert.ok(pct(steady, 10) < 75);            // 3 days late
  assert.ok(pct([{ t: lastT, doseMg: 5 }], 30) < 10);   // one shot a month ago
  const first = pct([{ t: lastT, doseMg: 5 }], 3);       // first ever shot is well short of the plateau
  assert.ok(first > 30 && first < 80, String(first));
});

test('CSV: quotes, embedded commas and newlines, semicolons, BOM', () => {
  assert.deepEqual(parseCSV('﻿a,b\r\n"x, ""y""","line1\nline2"\r\n'), [['a', 'b'], ['x, "y"', 'line1\nline2']]);
  assert.deepEqual(parseCSV('Date;Dose\n04.12.2026;2,5\n'), [['Date', 'Dose'], ['04.12.2026', '2,5']]);
});

test('CSV: column roles from headers', () => {
  assert.deepEqual(guessRoles(['Date', 'Time', 'Medication', 'Dosage', 'Injection Site', 'Pain Level', 'Weight (lbs)', 'Notes']),
    ['date', 'time', 'med', 'dose', 'site', 'ignore', 'weight', 'notes']);
  // A weekday column must not take the date role from the real date column.
  assert.deepEqual(guessRoles(['Day of week', 'Date', 'Dose']), ['ignore', 'date', 'dose']);
  assert.deepEqual(guessRoles(['Date added', 'Date', 'Dose']), ['ignore', 'date', 'dose']);
  // Halflife's own export reads back in.
  assert.deepEqual(guessRoles(['type', 'datetime', 'medication', 'dose_mg', 'site', 'units', 'vial', 'weight_lb', 'nausea', 'notes']),
    ['type', 'datetime', 'med', 'dose', 'site', 'ignore', 'ignore', 'weight', 'ignore', 'notes']);
});

test('CSV: date formats', () => {
  assert.equal(parseWhen('12/4/2026', '8:30 PM'), local(2026, 12, 4, 20, 30));
  assert.equal(parseWhen('12/4/2026 8:30:00 PM', ''), local(2026, 12, 4, 20, 30));
  assert.equal(parseWhen('2026-12-04 20:15', ''), local(2026, 12, 4, 20, 15));
  assert.equal(parseWhen('2026-12-04', '20:15:00'), local(2026, 12, 4, 20, 15));
  assert.equal(parseWhen('12-04-26', ''), local(2026, 12, 4));
  assert.equal(parseWhen('12/4/2026', '12:05 AM'), local(2026, 12, 4, 0, 5));
  assert.equal(parseWhen('2026-12-04T08:00:00Z', ''), Date.UTC(2026, 11, 4, 8));
  assert.equal(parseWhen('1796378854', ''), 1796378854000);
  assert.equal(parseWhen('1796378854032', ''), 1796378854032);
  assert.equal(parseWhen('46360', ''), local(2026, 12, 4, 0));           // Excel day number
  assert.ok(Number.isNaN(parseWhen('', '')));
  assert.ok(Number.isNaN(parseWhen('not a date', '')));
});

test('CSV: day-first dates', () => {
  assert.equal(parseWhen('05/02/2026', '', false), local(2026, 5, 2));
  assert.equal(parseWhen('05/02/2026', '', true), local(2026, 2, 5));
  assert.equal(parseWhen('13/02/2026', '', false), local(2026, 2, 13));  // 13 can only be the day
  const roles = ['date', 'dose'];
  assert.deepEqual(dateOrder([['05/02/2026', '5'], ['25/02/2026', '5']], roles), { numeric: true, sure: true, dayFirst: true });
  assert.deepEqual(dateOrder([['05/02/2026', '5'], ['02/25/2026', '5']], roles), { numeric: true, sure: true, dayFirst: false });
  assert.deepEqual(dateOrder([['04.12.2026', '5']], roles), { numeric: true, sure: true, dayFirst: true });
  assert.equal(dateOrder([['05/02/2026', '5']], roles).sure, false);
  assert.equal(dateOrder([['2026-02-05', '5']], roles).numeric, false);
  // buildEntries works the order out from the whole column.
  const built = buildEntries([['04.12.2026', '2,5'], ['11.12.2026', '2,5']], roles);
  assert.deepEqual(built.shots.map((s) => s.t), [local(2026, 12, 4), local(2026, 12, 11)]);
  assert.equal(built.shots[0].doseMg, 2.5);
});

test('CSV: sites and drug names', () => {
  assert.equal(guessSite('Stomach - Upper Left'), 'abd-ul');
  assert.equal(guessSite('Left Thigh'), 'thigh-l');
  assert.equal(guessSite('Upper arm (R)'), 'arm-r');
  assert.equal(guessSite('Stomach'), null);
  assert.equal(guessMed('Zepbound', 'semaglutide'), 'tirzepatide');
  assert.equal(guessMed('', 'semaglutide'), 'semaglutide');
  assert.equal(guessMed('Retatrutide', 'tirzepatide'), null);
});

test('CSV: entries, weights and duplicates', () => {
  const roles = ['date', 'dose', 'weight', 'med'];
  const rows = [['12/1/2026', '5', '200', 'Mounjaro'], ['12/1/2026', '5', '200', 'Mounjaro'], ['12/2/2026', '', '199.4', ''], ['12/3/2026', '4', '', 'Retatrutide'], ['', '5', '', '']];
  const built = buildEntries(rows, roles, { weightUnit: 'lb' });
  assert.equal(built.shots.length, 2);
  assert.equal(built.weights.length, 3);
  assert.equal(built.otherMed, 1);
  assert.equal(built.skipped, 1);
  near(built.weights[0].kg, 90.72, 0.01);
  const fresh = dedupe(built, { shots: [], weights: [] });
  assert.equal(fresh.shots.length, 1, 'a row repeated in the file is imported once');
  assert.equal(fresh.weights.length, 2);
  const again = dedupe(built, { shots: fresh.shots, weights: fresh.weights });
  assert.equal(again.shots.length + again.weights.length, 0, 'importing the same file twice adds nothing');
});

test('backup files are validated before use', () => {
  assert.throws(() => parseImport('{"hello":1}'));
  assert.throws(() => parseImport('not json'));
  const s = parseImport(JSON.stringify({
    settings: { med: 'nope', intervalDays: '<b>7</b>', theme: 'pink', overrides: { tirzepatide: { halfLifeH: -5, tmaxH: 30 } } },
    shots: [{ id: '"><img src=x>', t: 1, med: 'tirzepatide', doseMg: 5, site: '<i>', notes: 7 }, { id: 'b', t: 'soon', med: 'tirzepatide', doseMg: 5 }, { id: 'c', t: 2, med: 'retatrutide', doseMg: 4 }, null],
    vials: [{ id: 'v', conc: '<img>', volume: 2 }, { id: 'p', kind: 'pen', doseMg: 5, doses: 4 }],
    weights: [{ id: 'w', t: 1, kg: 'heavy' }], checkins: [{ id: 'c', date: 'yesterday' }], plan: 'no',
  }));
  assert.equal(s.settings.med, 'tirzepatide');
  assert.equal(s.settings.intervalDays, 7);
  assert.equal(s.settings.theme, 'system');
  assert.deepEqual(s.settings.overrides, { tirzepatide: { tmaxH: 30 } });
  assert.equal(s.shots.length, 1);
  assert.match(s.shots[0].id, /^[\w-]+$/);
  assert.equal(s.shots[0].site, null);
  assert.equal(s.shots[0].notes, '');
  assert.equal(s.vials.length, 1);
  assert.equal(s.vials[0].kind, 'pen');
  assert.deepEqual([s.weights, s.checkins, s.plan], [[], [], []]);
});
