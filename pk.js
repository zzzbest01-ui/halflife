// Drug-level model: one compartment, first-order absorption from the injection
// site, first-order elimination (the Bateman function), summed over every dose.
// Numbers are population averages from the prescribing information, so the
// output is an estimate of a typical body, not a measurement of yours.

export const MEDS = {
  tirzepatide: {
    name: 'Tirzepatide',
    brands: 'Mounjaro, Zepbound, compounded',
    halfLifeH: 120,   // label: "approximately 5 days"
    tmaxH: 24,        // label: peak 8 to 72 hours after the dose
    F: 0.8,           // label: 80% absolute bioavailability
    doses: [2.5, 5, 7.5, 10, 12.5, 15],
    titration: [2.5, 5, 7.5, 10, 12.5, 15],   // label: up 2.5 mg after at least 4 weeks
  },
  semaglutide: {
    name: 'Semaglutide',
    brands: 'Ozempic, Wegovy, compounded',
    halfLifeH: 168,   // about 1 week
    tmaxH: 48,        // label: peak 1 to 3 days after the dose
    F: 0.89,
    doses: [0.25, 0.5, 1, 1.7, 2, 2.4],
    titration: [0.25, 0.5, 1, 1.7, 2.4],      // Wegovy label: each step for 4 weeks
  },
};

const HOUR = 3600e3;

// Absorption rate that puts the single-dose peak at tmaxH.
// tmax = ln(ka/ke) / (ka - ke) falls as ka grows, so bisect.
export function kaFromTmax(ke, tmaxH) {
  const t = Math.min(Math.max(tmaxH, 0.5), 0.98 / ke);
  let lo = ke * (1 + 1e-9), hi = 100;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const tm = Math.log(mid / ke) / (mid - ke);
    if (tm > t) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

export function model(cfg) {
  const ke = Math.LN2 / cfg.halfLifeH;
  return { ke, ka: kaFromTmax(ke, cfg.tmaxH), F: cfg.useF ? cfg.F : 1 };
}

// Amount in the body per 1 mg injected, dtH hours after the injection.
export function unitAmount(p, dtH) {
  if (dtH <= 0) return 0;
  return (p.F * p.ka / (p.ka - p.ke)) * (Math.exp(-p.ke * dtH) - Math.exp(-p.ka * dtH));
}

export function levelAt(shots, t, p) {
  let sum = 0;
  for (const s of shots) if (s.t < t) sum += s.doseMg * unitAmount(p, (t - s.t) / HOUR);
  return sum;
}

export function series(shots, t0, t1, n, p) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * (i / n);
    out.push([t, levelAt(shots, t, p)]);
  }
  return out;
}

// Highest level between t0 and t1, scanned hourly.
export function peakBetween(shots, t0, t1, p) {
  let best = { t: t0, v: -1 };
  for (let t = t0; t <= t1; t += HOUR) {
    const v = levelAt(shots, t, p);
    if (v > best.v) best = { t, v };
  }
  return best;
}

// Level you would have at `sinceH` hours after a dose if you had taken `dose`
// every `tauH` hours forever (the plateau the current dose is heading for).
export function steadyStateAt(dose, tauH, sinceH, p) {
  let sum = 0;
  for (let k = 0; k < 400; k++) {
    const dt = sinceH + k * tauH;
    if (dt * p.ke > 40) break;
    sum += dose * unitAmount(p, dt);
  }
  return sum;
}

// How far along the current level is, as a share of the plateau for `dose` every
// `tauH` hours. The comparison point is the plateau at the same time since the
// last shot, but never later than one interval: once a shot is late the level is
// measured against the plateau's low point, so a missed dose shows as a drop.
export function plateauPct(level, dose, tauH, sinceH, p) {
  const ss = steadyStateAt(dose, tauH, Math.min(Math.max(sinceH, 0), tauH), p);
  return ss > 0 ? Math.max(0, Math.min(100, Math.round((level / ss) * 100))) : 0;
}
