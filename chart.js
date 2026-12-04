// Small canvas line chart with a left (and optional right) axis, dose markers,
// a "now" line, and touch/mouse scrubbing that reads values off the lines.

const DAY = 864e5;

export function drawChart(cv, opts) {
  cv._o = opts;
  if (!cv._bound) bind(cv);
  paint(cv);
}

function bind(cv) {
  cv._bound = true;
  let timer;
  const set = (e) => {
    const r = cv.getBoundingClientRect();
    cv._sx = e.clientX - r.left;
    clearTimeout(timer);
    paint(cv);
  };
  const clear = () => { cv._sx = null; paint(cv); };
  cv.addEventListener('pointerdown', set);
  cv.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) set(e); });
  cv.addEventListener('pointerup', () => { timer = setTimeout(clear, 2000); });
  cv.addEventListener('pointercancel', clear);
  cv.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') clear(); });
  new ResizeObserver(() => paint(cv)).observe(cv);
}

function niceTicks(min, max, n) {
  const raw = (max - min) / n || 1;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * mag;
  const out = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
  return out;
}

// Round v up so the axis top lands exactly on a labelled tick.
export function niceMax(v) {
  if (v <= 0) return 1;
  let m = v;
  for (let i = 0; i < 6; i++) {
    const t = niceTicks(0, m, 4);
    const step = t[1] - t[0];
    const next = Math.ceil(v / step - 1e-9) * step;
    if (Math.abs(next - m) < 1e-9) break;
    m = next;
  }
  return m;
}

function xTicks(x0, x1, maxLabels) {
  const spanD = (x1 - x0) / DAY;
  const steps = [1, 2, 3, 7, 14, 28, 61, 91, 182, 365];
  const stepD = steps.find((s) => spanD / s <= maxLabels) || 365;
  const out = [];
  if (stepD >= 28) {
    const monthStep = Math.round(stepD / 30.4);
    const d = new Date(x0);
    d.setDate(1); d.setHours(0, 0, 0, 0);
    while (d.getTime() <= x1) {
      if (d.getTime() >= x0) out.push({ t: d.getTime(), label: d.toLocaleDateString(undefined, { month: 'short', ...(stepD >= 182 ? { year: '2-digit' } : {}) }) });
      d.setMonth(d.getMonth() + monthStep);
    }
  } else {
    const d = new Date(x0);
    d.setHours(0, 0, 0, 0);
    if (d.getTime() < x0) d.setDate(d.getDate() + 1);
    while (d.getTime() <= x1) {
      out.push({ t: d.getTime(), label: d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) });
      d.setDate(d.getDate() + stepD);
    }
  }
  return out;
}

function paint(cv) {
  const o = cv._o;
  if (!o) return;
  const dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w || !h) return;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
  }
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);

  const css = getComputedStyle(document.documentElement);
  const gridCol = css.getPropertyValue('--grid').trim() || '#2a2f3a';
  const mutedCol = css.getPropertyValue('--muted').trim() || '#8b93a3';
  const textCol = css.getPropertyValue('--text').trim() || '#e8ebf0';

  const pl = 38, pr = o.yR ? 40 : 10, pt = 10, pb = 22;
  const W = w - pl - pr, H = h - pt - pb;
  const X = (t) => pl + ((t - o.x0) / (o.x1 - o.x0)) * W;
  const axes = { L: o.yL, R: o.yR };
  const Y = (v, a = 'L') => { const ax = axes[a]; return pt + H - ((v - ax.min) / (ax.max - ax.min)) * H; };

  c.font = '11px system-ui, sans-serif';
  c.lineWidth = 1;

  // Future region
  if (o.nowT && o.nowT < o.x1) {
    const nx = Math.max(pl, X(o.nowT));
    c.fillStyle = css.getPropertyValue('--shade').trim() || 'rgba(255,255,255,0.03)';
    c.fillRect(nx, pt, pl + W - nx, H);
  }

  // Horizontal grid + left labels
  for (const v of niceTicks(o.yL.min, o.yL.max, 4)) {
    const y = Math.round(Y(v)) + 0.5;
    c.strokeStyle = gridCol;
    c.beginPath(); c.moveTo(pl, y); c.lineTo(pl + W, y); c.stroke();
    c.fillStyle = o.yL.color || mutedCol;
    c.textAlign = 'right';
    c.fillText(o.yL.fmt(v), pl - 6, y + 4);
  }
  if (o.yR) {
    for (const v of niceTicks(o.yR.min, o.yR.max, 4)) {
      c.fillStyle = o.yR.color || mutedCol;
      c.textAlign = 'left';
      c.fillText(o.yR.fmt(v), pl + W + 6, Y(v, 'R') + 4);
    }
  }

  // X labels
  c.fillStyle = mutedCol;
  c.textAlign = 'center';
  for (const tk of xTicks(o.x0, o.x1, Math.max(2, Math.floor(W / 50)))) {
    const x = X(tk.t);
    c.strokeStyle = gridCol;
    c.beginPath(); c.moveTo(x + 0.5, pt + H); c.lineTo(x + 0.5, pt + H + 4); c.stroke();
    c.fillText(tk.label, x, h - 6);
  }

  c.save();
  c.beginPath(); c.rect(pl, pt - 2, W, H + 4); c.clip();

  for (const s of o.series) {
    if (!s.pts.length) continue;
    const ax = s.axis || 'L';
    if (s.kind === 'dots') {
      c.fillStyle = s.color;
      for (const [t, v] of s.pts) { c.beginPath(); c.arc(X(t), Y(v, ax), s.r || 3, 0, Math.PI * 2); c.fill(); }
      if (s.join) {
        c.strokeStyle = s.color; c.globalAlpha = 0.5; c.lineWidth = 1.5;
        c.beginPath(); s.pts.forEach(([t, v], i) => (i ? c.lineTo(X(t), Y(v, ax)) : c.moveTo(X(t), Y(v, ax)))); c.stroke();
        c.globalAlpha = 1;
      }
      continue;
    }
    c.beginPath();
    s.pts.forEach(([t, v], i) => (i ? c.lineTo(X(t), Y(v, ax)) : c.moveTo(X(t), Y(v, ax))));
    if (s.fill) {
      c.save();
      c.lineTo(X(s.pts[s.pts.length - 1][0]), pt + H);
      c.lineTo(X(s.pts[0][0]), pt + H);
      c.closePath();
      const g = c.createLinearGradient(0, pt, 0, pt + H);
      g.addColorStop(0, s.fill); g.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = g; c.fill();
      c.restore();
      c.beginPath();
      s.pts.forEach(([t, v], i) => (i ? c.lineTo(X(t), Y(v, ax)) : c.moveTo(X(t), Y(v, ax))));
    }
    c.strokeStyle = s.color;
    c.lineWidth = s.width || 2;
    c.setLineDash(s.dash || []);
    c.globalAlpha = s.alpha ?? 1;
    c.stroke();
    c.setLineDash([]);
    c.globalAlpha = 1;
  }

  // Dose markers along the bottom
  for (const m of o.markers || []) {
    const x = X(m.t);
    c.fillStyle = m.color;
    c.globalAlpha = m.faded ? 0.45 : 1;
    c.beginPath(); c.moveTo(x, pt + H - 7); c.lineTo(x - 4, pt + H); c.lineTo(x + 4, pt + H); c.closePath(); c.fill();
    c.globalAlpha = 1;
  }
  c.restore();

  // Now line
  if (o.nowT && o.nowT >= o.x0 && o.nowT <= o.x1) {
    const x = Math.round(X(o.nowT)) + 0.5;
    c.strokeStyle = textCol; c.globalAlpha = 0.5; c.setLineDash([2, 3]);
    c.beginPath(); c.moveTo(x, pt); c.lineTo(x, pt + H); c.stroke();
    c.setLineDash([]); c.globalAlpha = 1;
  }

  // Scrub readout
  if (cv._sx != null && o.scrub && cv._sx >= pl && cv._sx <= pl + W) {
    const t = o.x0 + ((cv._sx - pl) / W) * (o.x1 - o.x0);
    const lines = o.scrub(t);
    const x = Math.round(cv._sx) + 0.5;
    c.strokeStyle = textCol; c.globalAlpha = 0.8;
    c.beginPath(); c.moveTo(x, pt); c.lineTo(x, pt + H); c.stroke();
    c.globalAlpha = 1;
    for (const s of o.series) {
      if (s.kind === 'dots' || !s.pts.length || s.noDot) continue;
      const v = interp(s.pts, t);
      if (v == null) continue;
      c.fillStyle = s.color; c.beginPath(); c.arc(x, Y(v, s.axis || 'L'), 4, 0, Math.PI * 2); c.fill();
    }
    c.font = '12px system-ui, sans-serif';
    const bw = Math.max(...lines.map((l) => c.measureText(l).width)) + 14;
    const bh = lines.length * 16 + 8;
    let bx = x + 8; if (bx + bw > w - 2) bx = x - 8 - bw;
    c.fillStyle = css.getPropertyValue('--card').trim() || '#181b22';
    c.strokeStyle = gridCol;
    roundRect(c, bx, pt + 2, bw, bh, 6); c.fill(); c.stroke();
    c.fillStyle = textCol; c.textAlign = 'left';
    lines.forEach((l, i) => c.fillText(l, bx + 7, pt + 18 + i * 16));
  }
}

function interp(pts, t) {
  if (t < pts[0][0] || t > pts[pts.length - 1][0]) return null;
  for (let i = 1; i < pts.length; i++) {
    if (pts[i][0] >= t) {
      const [t0, v0] = pts[i - 1], [t1, v1] = pts[i];
      return t1 === t0 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return null;
}

function roundRect(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
