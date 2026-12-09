'use strict';
/* Owns: PROF, renderProfile (the Profile tab: lateral side view with log tracks and frac stages). Uses: state, M, css, paneOn, autosave, topsEff (main); setupCanvas, niceStep (uncertainty); ACT, colorAt (charts); logGroup, defaultScale, logColor, geoAlong, geoLateralLo, openScaleEditor, openFillEditor (logs). File map and load order: CLAUDE.md "Architecture". */
/* Saved with the well: state.profile = { vs (ft per inch), x: 'md'|'vs', tops, strip: 'above'|'below', tracks: [{ curve, more: [curve], side, h (px) }] }
 * and state.stages = [{ n, plug, perfs: [MD] }]. The view (across scale and position) is not saved. */
const PROF = { key: null, hs: null, x0: null, yc: null, hov: null, g: null };   // hs null = fit the lateral, x0 / yc null = auto
const PPI = 96, PROF_DEPTH_H = 24, PROF_STRIP_H = 34, PROF_GAP = 3, PROF_TR_H = 12;
PROF.sel = [];     // selected stage numbers (app_stages.js)
const profCfg = () => Object.assign({ vs: 100, x: 'vs', tops: true, map: true, strip: 'above' }, state.profile);
/* Change a saved display setting. */
function profSet(k, v) { state.profile = Object.assign({}, state.profile, { [k]: v }); autosave(); renderProfile(); }
const profCurves = () => { const L = logsOf(state); return L ? L.curves : []; };
/* Default tracks: gamma below the wellbore, total gas then MSE above it; a curve shown on Geosteering wins over a hidden one. */
function profDefTracks() {
  const pick = g => profCurves().filter(c => logGroup(c.name) === g).sort((a, b) => (b.trk > 0) - (a.trk > 0) || b.v.length - a.v.length)[0];
  return [[0, 'below', 90], [1, 'above', 90], [3, 'above', 70]].map(([g, side, h]) => { const c = pick(g); return { curve: c ? c.name : '', side, h }; });
}
const profTracks = () => (state.profile && state.profile.tracks) || profDefTracks();
function profSetTracks(fn) { const t = profTracks().map(x => Object.assign({}, x, { more: (x.more || []).slice() })); fn(t); profSet('tracks', t); }
/* The curve names of a track: the first, then any added to it. */
const profNames = t => [t.curve].concat(t.more || []);
/* The path drawn, with x for each station: MD, or the distance along the lateral's own line (landing to TD) from surface. In vertical
 * section it starts just above the landing, so a hook in the curve cannot fold the picture back on itself. */
function profPath(cfg) {
  const sv = geoAlong(); if (!sv || sv.length < 2) return null;
  const from = geoLateralLo(), pl = M.survey && M.survey.length > 1 ? M.survey : sv;
  if (cfg.x !== 'vs') return { rows: sv, x: sv.map(r => r.md), from };
  const a = WP.planAtMd(pl, from + 400), b = pl[pl.length - 1], az = Math.atan2(b.e - a.e, b.n - a.n), o = pl[0];
  const rows = sv.filter(r => r.md >= from); if (rows.length < 2) return { rows: sv, x: sv.map(r => r.md), from };
  let max = -Infinity;
  const x = rows.map(r => (max = Math.max(max, (r.n - o.n) * Math.cos(az) + (r.e - o.e) * Math.sin(az))));
  return { rows, x, from };
}
/* Straight-line lookup in a rising array: the value of ys where xs equals v. */
function profAt(xs, ys, v) {
  let a = 0, b = xs.length - 1;
  if (v <= xs[0]) return ys[0]; if (v >= xs[b]) return ys[b];
  while (b - a > 1) { const k = (a + b) >> 1; if (xs[k] <= v) a = k; else b = k; }
  return ys[a] + (ys[b] - ys[a]) * (v - xs[a]) / (xs[b] - xs[a] || 1);
}
/* Axis range and value-to-fraction for a curve, from its Geosteering scale (else the 2nd to 98th percentile of all its samples). */
function profScale(c) {
  const sc = c.scale || defaultScale(c) || {}, lg = !!sc.log, num = v => v != null && v !== '' && isFinite(+v);
  const v = c.v.filter(x => x !== null && (!lg || x > 0)).sort((x, y) => x - y);
  let lo = num(sc.min) ? +sc.min : v.length ? v[Math.floor(v.length * 0.02)] : 0, hi = num(sc.max) ? +sc.max : v.length ? v[Math.floor(v.length * 0.98)] : 1;
  if (!num(sc.min) && !lg) lo = Math.min(lo, 0);
  if (lg) { if (!(lo > 0)) lo = v[0] || 1; if (!num(sc.max)) hi = Math.pow(10, Math.ceil(Math.log10(v[v.length - 1] || 10))); }
  if (!(hi > lo)) hi = lo + 1;
  const t = lg ? x => Math.log10(Math.max(x, 1e-9)) : x => x, a = t(lo), b = t(hi);
  return { lo, hi, log: lg, f: x => { let f = Math.max(0, Math.min(1, (t(x) - a) / (b - a))); return sc.rev ? 1 - f : f; } };
}
/* Offsets in px from the wellbore (negative = above) of the stage strip and each track, working outward from the depth track. */
function profBands(cfg) {
  const out = [], edge = { above: -PROF_DEPTH_H / 2, below: PROF_DEPTH_H / 2 };
  const add = (side, h, o) => { const up = side === 'above', a = edge[side] + (up ? -PROF_GAP : PROF_GAP), b = a + (up ? -h : h); edge[side] = b; out.push(Object.assign({ top: Math.min(a, b), bot: Math.max(a, b), base: up ? a : b }, o)); };
  add(cfg.strip, PROF_STRIP_H, { strip: true });
  const tr = state.tracers || []; if (tr.length) add(cfg.strip, tr.length * PROF_TR_H, { tracers: tr });
  profTracks().forEach((t, i) => { const cs = profNames(t).map(n => profCurves().find(x => x.name === n)).filter(Boolean); if (cs.length) add(t.side, t.h, { cs, first: i === 0 }); });   // gamma in track 1 is filled on its upper (right-hand) side
  return { bands: out, above: -edge.above, below: edge.below };
}
function drawProfile() {
  if (!paneOn('profile')) return;
  const cv = $('#cvProfile'); if (!cv.offsetParent) return;
  const cfg = profCfg(), P = profPath(cfg);
  const key = state.name + '|' + state.api + '|' + cfg.x;
  if (PROF.key !== key) { if (PROF.well !== state.name + '|' + state.api) PROF.sel = []; Object.assign(PROF, { key, well: state.name + '|' + state.api, hs: null, x0: null, yc: null, hov: null }); }
  const { g, w, h } = setupCanvas(cv), ink = css('--ink'), muted = css('--muted'), grid = css('--grid'), panel = css('--panel');
  PROF.g = null;
  if (!P) { g.fillStyle = muted; g.textAlign = 'center'; g.fillText('No plan or survey to draw yet.', w / 2, h / 2); return; }
  const m = { l: 56, r: 12, t: 8, b: 30 }, iw = w - m.l - m.r, ih = h - m.t - m.b;
  const mds = P.rows.map(r => r.md), tvds = P.rows.map(r => r.tvd), end = P.x[P.x.length - 1];
  // fit: from just above the landing to the end of the path (or the deepest plug)
  const S = state.stages || [], deep = S.reduce((a, s) => Math.max(a, s.plug || 0, ...s.perfs), 0);
  const fit0 = profAt(mds, P.x, Math.max(mds[0], P.from)), fit1 = Math.max(end, profAt(mds, P.x, deep)) + (end - fit0) * 0.01;
  const hs = PROF.hs || Math.max(1, (fit1 - fit0) / (iw / PPI)), kx = PPI / hs, ky = PPI / cfg.vs;
  const x0 = PROF.x0 != null ? PROF.x0 : fit0, x1 = x0 + iw / kx;
  const B = profBands(cfg);
  const latT = P.rows.filter(r => r.md >= P.from + 400).map(r => r.tvd), t = latT.length ? latT : tvds;
  // centre the whole stack (tracks above and below) on the middle of the lateral's TVD range
  const yc = PROF.yc != null ? PROF.yc : (Math.min(...t) + Math.max(...t)) / 2 + (B.below - B.above) / 2 / ky;
  const X = x => m.l + (x - x0) * kx, Y = tvd => m.t + ih / 2 + (tvd - yc) * ky;
  const XM = md => X(profAt(mds, P.x, md)), YM = md => Y(profAt(mds, tvds, md));
  const md0 = profAt(P.x, mds, x0), md1 = profAt(P.x, mds, x1);
  PROF.g = { m, iw, ih, x0, kx, hs, yc, ky, mds, tvds, xs: P.x, rows: P.rows, bands: B.bands };
  $('#profSub').textContent = `${ACT.rows ? 'actual survey' : 'plan'} · vertical exaggeration ${fmt(hs / cfg.vs, 1)}×`;
  if (document.activeElement !== $('#profVs')) $('#profVs').value = +cfg.vs.toFixed(1);
  if (document.activeElement !== $('#profHs')) $('#profHs').value = Math.round(hs);
  $('#profX').value = cfg.x;
  // grid and axes: a TVD line every half inch or so, across values along the bottom
  const sy = niceStep(ih / ky, ih / 60), sx = niceStep(x1 - x0, iw / 110);
  g.strokeStyle = grid; g.lineWidth = 1; g.fillStyle = muted; g.textAlign = 'right'; g.beginPath();
  for (let v = Math.ceil((yc - ih / 2 / ky) / sy) * sy; v <= yc + ih / 2 / ky; v += sy) { const y = Math.round(Y(v)) + 0.5; g.moveTo(m.l, y); g.lineTo(m.l + iw, y); g.fillText(fmt(v, 0), m.l - 6, y + 4); }
  g.textAlign = 'center';
  for (let v = Math.ceil(x0 / sx) * sx; v <= x1; v += sx) { const x = Math.round(X(v)) + 0.5; g.moveTo(x, m.t); g.lineTo(x, m.t + ih); g.fillText(fmt(v, 0), x, m.t + ih + 14); }
  g.stroke();
  g.fillText(cfg.x === 'vs' ? 'Vertical section along the lateral (ft)' : 'Measured depth (ft)', m.l + iw / 2, h - 3);
  g.save(); g.translate(11, m.t + ih / 2); g.rotate(-Math.PI / 2); g.fillText('TVD (ft)', 0, 0); g.restore();
  g.save(); g.beginPath(); g.rect(m.l, m.t, iw, ih); g.clip();
  // formation tops at their own TVD under each point of the path
  if (cfg.tops) topsEff().filter(tp => isFinite(tp.tvd)).forEach(tp => {
    g.strokeStyle = muted; g.setLineDash([4, 3]); g.beginPath(); let first = null;
    for (let px = 0; px <= iw; px += 8) { const r = WP.planAtMd(P.rows, profAt(P.x, mds, x0 + px / kx)), y = Y(WP.topTvdAt(tp, r.northing, r.easting, state.surface)); if (first === null) { first = y; g.moveTo(m.l + px, y); } else g.lineTo(m.l + px, y); }
    g.stroke(); g.setLineDash([]); g.fillStyle = muted; g.textAlign = 'left'; g.fillText(tp.name, m.l + 4, first - 3);
  });
  // a line following the wellbore at a fixed screen offset, from md a to md b
  const stepMd = Math.max(1, 3 / kx), along = (a, b) => { const out = [a]; for (let md = a + stepMd; md < b; md += stepMd) out.push(md); out.push(b); return out.map(md => [XM(md), YM(md)]); };
  const a = Math.max(mds[0], md0), b = Math.min(mds[mds.length - 1], md1);
  const trace = (pts, d, move) => pts.forEach((p, i) => i || !move ? g.lineTo(p[0], p[1] + d) : g.moveTo(p[0], p[1] + d));
  const base = b > a ? along(a, b) : [];
  const ribbon = (pts, top, bot) => { g.beginPath(); trace(pts, top, true); trace(pts.slice().reverse(), bot, false); g.closePath(); };
  B.bands.forEach(bd => {
    if (!base.length) return;
    g.fillStyle = panel; g.globalAlpha = 0.8; ribbon(base, bd.top, bd.bot); g.fill(); g.globalAlpha = 1;
    g.strokeStyle = grid; g.lineWidth = 1; ribbon(base, bd.top, bd.bot); g.stroke();
    if (bd.strip) { profStages(g, bd, along, ribbon, XM, YM, md0, md1, ink, muted); return; }
    if (bd.tracers) { profTracerRows(g, bd, along, ribbon, XM, YM, md0, md1); return; }
    const H = bd.bot - bd.top;
    const stk = bd.cs.filter(c => c.stack > 0).sort((p, q) => p.stack - q.stack);
    if (stk.length) {      // composition bands piled up from the lower edge of the track, each in its colour, outlined
      const sb = WP.stackBands(stk, a, b, Math.max(400, Math.round(iw * 1.5))), sc = (stk.find(c => c.scale) || {}).scale || {}, num = v => v != null && v !== '' && isFinite(+v);
      const lo = num(sc.min) ? +sc.min : 0, hi = num(sc.max) ? +sc.max : 100, f = v => { const u = Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))); return sc.rev ? 1 - u : u; };
      const yAt = (i, v) => YM(sb.md[i]) + bd.bot - f(v) * H;
      stk.forEach((c, k) => { if (sb.md.length < 2) return;
        g.fillStyle = logColor(c, profCurves().indexOf(c)); g.beginPath();
        sb.md.forEach((m, i) => i ? g.lineTo(XM(m), yAt(i, sb.cum[k][i])) : g.moveTo(XM(m), yAt(i, sb.cum[k][i])));
        for (let i = sb.md.length - 1; i >= 0; i--) g.lineTo(XM(sb.md[i]), yAt(i, k ? sb.cum[k - 1][i] : lo));
        g.closePath(); g.fill();
        g.strokeStyle = ink; g.lineWidth = 1; g.beginPath(); sb.md.forEach((m, i) => i ? g.lineTo(XM(m), yAt(i, sb.cum[k][i])) : g.moveTo(XM(m), yAt(i, sb.cum[k][i]))); g.stroke(); });
    }
    const drawn = bd.cs.filter(c => !(c.stack > 0)).map(c => {
      const sc = profScale(c), pts = WP.logSeries(c, a, b, Math.max(400, Math.round(iw * 1.5)));
      return { c, pts, xy: pts.map(p => [XM(p[0]), YM(p[0]) + bd.bot - sc.f(p[1]) * H, p[1]]) };      // values rise up the page on both sides of the wellbore
    }).filter(d => d.pts.length > 1);
    drawn.forEach(({ c, pts, xy }) => {
      const fill = c.fill && c.fill.on ? c.fill : null; if (!fill) return;
      const from = bd.first && logGroup(c.name) === 0 ? bd.top : bd.bot;       // gamma in track 1 is filled on its upper (right-hand) side
      g.save(); g.globalAlpha = fill.alpha == null ? 0.85 : fill.alpha;
      for (let i = 0; i + 1 < xy.length; i++) { const p = xy[i], q = xy[i + 1]; g.fillStyle = colorAt(fill.stops, (p[2] + q[2]) / 2); g.beginPath(); g.moveTo(p[0], YM(pts[i][0]) + from); g.lineTo(p[0], p[1]); g.lineTo(q[0] + 0.6, q[1]); g.lineTo(q[0] + 0.6, YM(pts[i + 1][0]) + from); g.fill(); }
      g.restore();
    });
    drawn.forEach(({ c, xy }) => { g.strokeStyle = logColor(c, profCurves().indexOf(c)); g.lineWidth = 1.2; g.beginPath(); xy.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); });
  });
  // the wellbore as a depth track: tick every 100 ft of MD, number every 1,000 (thinned when they would touch)
  if (base.length) {
    const r = PROF_DEPTH_H / 2;
    g.fillStyle = panel; ribbon(base, -r, r); g.fill(); g.strokeStyle = ink; g.lineWidth = 1.2; ribbon(base, -r, r); g.stroke();
    const px100 = (XM(b) - XM(a)) / (b - a) * 100, minor = px100 >= 4 ? 100 : 500;
    g.textAlign = 'center'; g.font = '600 11px -apple-system,Segoe UI,system-ui,sans-serif';
    for (let md = Math.ceil(a / minor) * minor; md <= b; md += minor) {
      const x = XM(md), y = YM(md), major = md % 1000 === 0, len = major ? r : 5;
      g.strokeStyle = ink; g.lineWidth = major ? 1.6 : 1; g.beginPath(); g.moveTo(x, y - r); g.lineTo(x, y - r + len); g.moveTo(x, y + r); g.lineTo(x, y + r - len); g.stroke();
      if (major) { const tx = fmt(md, 0), tw = g.measureText(tx).width + 6; g.fillStyle = panel; g.fillRect(x - tw / 2, y - 7, tw, 14); g.fillStyle = ink; g.fillText(tx, x, y + 4); }
    }
    g.font = '11px -apple-system,Segoe UI,system-ui,sans-serif';
  }
  // hover line
  if (PROF.hov != null && PROF.hov >= a && PROF.hov <= b) { const x = XM(PROF.hov); g.strokeStyle = css('--accent'); g.lineWidth = 1; g.beginPath(); g.moveTo(x, m.t); g.lineTo(x, m.t + ih); g.stroke(); }
  // track names and axis ranges just past the landing (or the left edge once past it), where the wellbore has flattened out
  if (base.length) B.bands.forEach(bd => {
    const tv = v => fmt(v, Math.abs(v) < 10 ? 1 : 0);
    const items = !bd.cs ? [[bd.strip ? 'Stages' : 'Tracers', ink]] : bd.cs.map(c => { const sc = profScale(c); return [c.stack > 0 ? c.name : `${c.name}  ${tv(sc.lo)}–${tv(sc.hi)}${sc.log ? ' log' : ''}`, logColor(c, profCurves().indexOf(c)), c.stack > 0]; });
    const md = Math.max(a, Math.min(b, Math.max(profAt(P.x, mds, x0 + 4 / kx), P.from + 500)));
    let x = Math.max(XM(md), m.l) + 4; const y = YM(md) + bd.top + 2;
    const dark = col => { const q = (col[0] === '#' ? [1, 3, 5].map(k => parseInt(col.slice(k, k + 2), 16)) : (col.match(/[\d.]+/g) || [128, 128, 128]).slice(0, 3).map(Number)); return q[0] * 0.3 + q[1] * 0.59 + q[2] * 0.11 < 140; };
    items.forEach(([tx, col, chip]) => { const tw = g.measureText(tx).width + 8;      // a stacked band names itself on a chip of its own colour
      g.fillStyle = chip ? col : panel; g.globalAlpha = chip ? 1 : 0.85; g.fillRect(x, y, tw, 14); g.globalAlpha = 1; g.fillStyle = chip ? (dark(col) ? '#fff' : '#222') : col; g.textAlign = 'left'; g.fillText(tx, x + 4, y + 11); x += tw + 6; });
  });
  g.restore();
  g.strokeStyle = css('--line'); g.strokeRect(m.l + 0.5, m.t + 0.5, iw, ih);
  if (cfg.map) geoMapInset(g, { m, iw, ih }, ACT.rows, M.survey, geoAlong(), md0, md1, PROF.hov);   // the Geosteering tab's map, following this view and cursor
  profReadout();
}
/* Stage strip: shaded interval and number per stage, perfs as ticks, the plug as a heavy bar at the bottom (deep) end. */
function profStages(g, bd, along, ribbon, XM, YM, md0, md1, ink, muted) {
  const S = state.stages || [];
  if (!S.length) { g.fillStyle = muted; g.textAlign = 'center'; const md = (md0 + md1) / 2; g.fillText('No stages yet: use Stages… to paste the perforation table', XM(md), YM(md) + (bd.top + bd.bot) / 2 + 4); return; }
  const accent = css('--accent'), blue = css('--blue'), H = bd.bot - bd.top;
  WP.stageIntervals(S).forEach(s => {
    if (s.bot < md0 || s.top > md1) return;
    const pts = along(s.top, s.bot);
    g.fillStyle = s.n % 2 ? accent : blue; g.globalAlpha = 0.2; ribbon(pts, bd.top, bd.bot); g.fill(); g.globalAlpha = 1;
    g.strokeStyle = ink; g.lineWidth = 1;
    s.perfs.forEach(md => { const x = XM(md), y = YM(md); g.beginPath(); g.moveTo(x, y + bd.top + H * 0.55); g.lineTo(x, y + bd.bot - 2); g.stroke(); });
    if (s.plug != null) { const x = XM(s.plug), y = YM(s.plug); g.lineWidth = 3; g.beginPath(); g.moveTo(x, y + bd.top + 1); g.lineTo(x, y + bd.bot - 1); g.stroke(); }
    const wpx = XM(s.bot) - XM(s.top), mid = (s.top + s.bot) / 2;
    if (PROF.sel.includes(s.n)) { g.strokeStyle = ink; g.lineWidth = 2.5; ribbon(pts, bd.top, bd.bot); g.stroke(); }
    if (wpx >= g.measureText(String(s.n)).width + 3) { g.fillStyle = ink; g.textAlign = 'center'; g.fillText(String(s.n), XM(mid), YM(mid) + bd.top + 12); }
  });
}
/* Line under the chart: depth, position, stage and the log values at the hover MD. */
function profReadout() {
  const G = PROF.g, md = PROF.hov, el = $('#profRd');
  if (!G || md == null) { el.textContent = 'Click a stage to edit it · drag a plug to move it · wheel zooms along the hole · Alt + wheel changes the vertical scale · drag moves · double-click fits'; return; }
  const parts = [`MD ${fmt(md, 0)}`, `TVD ${fmt(profAt(G.mds, G.tvds, md), 1)}`];
  const s = WP.stageIntervals(state.stages || []).find(x => md >= x.top && md <= x.bot);
  G.bands.flatMap(bd => bd.cs || []).forEach(c => { const p = WP.logSeries(c, md - 25, md + 25, 200); if (!p.length) return; const q = p.reduce((a, b) => Math.abs(b[0] - md) < Math.abs(a[0] - md) ? b : a); parts.push(`${c.name} ${fmt(q[1], Math.abs(q[1]) < 10 ? 2 : 0)}`); });
  if (s) { const st = state.stages.find(x => x.n === s.n), shots = WP.stageShots(st), tr = (state.tracers || []).filter(t => t.stages.includes(s.n));
    parts.unshift(`Stage ${s.n}: ${fmt(s.top, 0)}–${fmt(s.bot, 0)}, ${s.perfs.length} clusters${shots != null ? ', ' + shots + ' shots' : ''}${tr.length ? ', tracers ' + tr.map(t => `${t.name} (${t.phase})`).join(', ') : ''}`); }
  el.textContent = parts.join(' · '); el.title = el.textContent;
}
/* Tracer rows beside the stage strip: one row per tracer, a bar over each stage it went into. */
function profTracerRows(g, bd, along, ribbon, XM, YM, md0, md1) {
  const iv = WP.stageIntervals(state.stages || []);
  g.font = '9px -apple-system,Segoe UI,system-ui,sans-serif';
  bd.tracers.forEach((t, i) => {
    const top = bd.top + i * PROF_TR_H, col = tracerColor(i), label = `${t.name} · ${t.phase}`;
    // neighbouring stages draw as one bar
    const runs = []; iv.filter(s => t.stages.includes(s.n)).sort((a, b) => a.top - b.top).forEach(s => { const r = runs[runs.length - 1]; if (r && s.top - r[1] < 20) r[1] = s.bot; else runs.push([s.top, s.bot]); });
    runs.forEach(([a, b]) => {
      if (b < md0 || a > md1) return;
      g.fillStyle = col; g.globalAlpha = t.phase === 'water' ? 0.45 : 0.95; ribbon(along(a, b), top + 1, top + PROF_TR_H - 1); g.fill(); g.globalAlpha = 1;
      const mid = (Math.max(a, md0) + Math.min(b, md1)) / 2;
      if (XM(b) - XM(a) > g.measureText(label).width + 6) { g.fillStyle = t.phase === 'water' ? css('--ink') : '#fff'; g.textAlign = 'center'; g.fillText(label, XM(mid), YM(mid) + top + 9); }
    });
  });
  g.font = '11px -apple-system,Segoe UI,system-ui,sans-serif';
}
/* Stage number under the mouse, when it is over the wellbore, the stage strip or the tracer rows; else null. */
function profHit(e) {
  const G = PROF.g; if (!G) return null;
  const r = $('#cvProfile').getBoundingClientRect(), x = G.x0 + (e.clientX - r.left - G.m.l) / G.kx;
  if (x < G.xs[0] || x > G.xs[G.xs.length - 1]) return null;
  const md = profAt(G.xs, G.mds, x), dy = e.clientY - r.top - (G.m.t + G.ih / 2 + (profAt(G.mds, G.tvds, md) - G.yc) * G.ky);
  if (!(Math.abs(dy) <= PROF_DEPTH_H / 2 || G.bands.some(b => (b.strip || b.tracers) && dy >= b.top && dy <= b.bot))) return null;
  const s = WP.stageIntervals(state.stages || []).find(q => md >= q.top && md <= q.bot);
  return s ? s.n : null;
}
/* The stage whose plug bar is under the mouse (on the stage strip, within 5 px), or null. */
function profPlugAt(e) {
  const G = PROF.g, bd = G && G.bands.find(b => b.strip); if (!bd) return null;
  const r = $('#cvProfile').getBoundingClientRect(), px = e.clientX - r.left - G.m.l, py = e.clientY - r.top - G.m.t;
  let best = null, near = 5;
  (state.stages || []).forEach(s => {
    if (s.plug == null) return;
    const d = Math.abs((profAt(G.mds, G.xs, s.plug) - G.x0) * G.kx - px), dy = py - (G.ih / 2 + (profAt(G.mds, G.tvds, s.plug) - G.yc) * G.ky);
    if (d <= near && dy >= bd.top && dy <= bd.bot) { best = s; near = d; }
  });
  return best;
}
/* Drag a plug to a new depth, whole feet. It stays between its own deepest cluster and the next deeper stage's shallowest. */
function profMovePlug(s, md) {
  const deeper = (state.stages || []).find(x => x.n === s.n - 1);
  const lo = s.perfs.length ? s.perfs[s.perfs.length - 1] : -Infinity, hi = deeper && deeper.perfs.length ? deeper.perfs[0] : Infinity;
  s.plug = Math.round(lo <= hi ? Math.max(lo, Math.min(hi, md)) : md);
}
/* Display panel: one row per track, plus the stage summary. */
function renderProfilePanel() {
  const cfg = profCfg(), cs = profCurves(), tr = profTracks(), S = state.stages || [];
  $('#profTops').checked = cfg.tops; $('#profMap').checked = cfg.map; $('#profStrip').value = cfg.strip;
  $('#profStageInfo').textContent = S.length ? `${S.length} stages, ${S.reduce((a, s) => a + s.perfs.length, 0)} perfs, MD ${fmt(Math.min(...S.map(s => s.perfs[0] || s.plug)), 0)} to ${fmt(Math.max(...S.map(s => s.plug || s.perfs[s.perfs.length - 1])), 0)} ft.` : 'None yet.';
  if ($('#profTracks').contains(document.activeElement) && document.activeElement.type === 'number') return;
  $('#profTracks').innerHTML = !cs.length ? '<div class="hint">No logs on this well. Import LAS or CSV under Well logs on the Geosteering page.</div>' :
    tr.map((t, i) => `<div data-tr="${i}" style="display:grid;grid-template-columns:1fr auto auto auto;gap:4px 6px;align-items:center;margin-bottom:12px;font-size:14px">` +
      `<b style="grid-column:1/3">Track ${i + 1}</b><select data-k="side" style="width:auto"><option value="above"${t.side === 'above' ? ' selected' : ''}>Above</option><option value="below"${t.side === 'below' ? ' selected' : ''}>Below</option></select>` +
      `<input type="number" data-k="h" min="20" max="400" step="10" value="${t.h}" title="Track height on screen, pixels" style="width:62px">` +
      profNames(t).map((n, j) => `<select data-k="curve" data-j="${j}"><option value="">none</option>${cs.map(c => `<option${c.name === n ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>` +
        `<button class="small" data-b="scale" data-j="${j}"${n ? '' : ' disabled'}>Scale…</button><button class="small" data-b="fill" data-j="${j}"${n ? '' : ' disabled'}>Fill…</button>` +
        (j ? `<button class="small ghost" data-b="delc" data-j="${j}" title="Take this curve off the track">×</button>` : '<span></span>')).join('') +
      `<span style="grid-column:1/-1;display:flex;gap:6px"><button class="small" data-b="addc">+ Curve on this track</button><span class="grow" style="flex:1"></span>` +
      `<button class="small ghost" data-b="in" title="Move nearer the wellbore">↑ nearer</button><button class="small ghost" data-b="del" title="Remove this track">Remove track</button></span></div>`).join('');
}
/* Fills the window with the chart, then draws it. Skips itself while the tab is hidden. */
function renderProfile() {
  if (!paneOn('profile')) return;
  const main = $('main'), cv = $('#cvProfile'), mx = typeof PMAX !== 'undefined' && PMAX.el === $('#profPlot');
  const top = cv.getBoundingClientRect().top;
  const bottom = mx ? $('#profPlot').getBoundingClientRect().bottom - 30 : main.getBoundingClientRect().bottom - 52;
  cv.style.height = Math.max(300, Math.round(bottom - top - (mx ? 0 : main.scrollTop))) + 'px';
  renderProfilePanel(); renderStagePanel(); drawProfile(); if (PROF.hov == null) profReadout();
}
/* Paste dialog for the stage table. Replaces the whole table, or updates just the stage numbers pasted. */
function openStages() {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px';
  ov.innerHTML = `<div role="dialog" aria-label="Stages and perforations" style="background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:16px 18px;max-width:860px;width:100%;max-height:calc(100vh - 32px);display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.4)">
    <h3 style="margin:0 0 4px">Stages and perforations</h3>
    <div class="hint" style="margin:0 0 8px">Paste the table from the completion procedure or spreadsheet, header row included: one line per stage with the stage number, the perf depths and the plug depth.</div>
    <textarea id="stText" rows="14" style="width:100%;font-family:var(--mono);font-size:12px;white-space:pre" placeholder="Stage #&#9;Perf 2&#9;Perf 1&#9;Plug Depth&#10;1&#9;26,192'&#9;26,210'&#9;26,215'"></textarea>
    <div class="hint" id="stMsg" style="margin:6px 0;min-height:1.4em"></div>
    <div class="toolbar"><button class="ghost" id="stClear">Remove all stages</button><span class="grow" style="flex:1"></span><button id="stCancel">Cancel</button><button id="stMerge" title="Keep the other stages; replace or add the numbers pasted">Add / update</button><button class="primary" id="stSet">Replace all</button></div></div>`;
  document.body.appendChild(ov);
  const $e = q => ov.querySelector(q), read = () => WP.parseStages($e('#stText').value);
  const cur = state.stages || [];
  if (cur.length) {          // show what is loaded, so a depth can be fixed by hand
    const n = Math.max(...cur.map(s => s.perfs.length));
    $e('#stText').value = ['Stage #', ...Array.from({ length: n }, (_, i) => 'Perf ' + (n - i)), 'Plug Depth'].join('\t') + '\n' +
      cur.map(s => [s.n, ...Array(n - s.perfs.length).fill(''), ...s.perfs, s.plug != null ? s.plug : ''].join('\t')).join('\n');
  }
  const check = () => {
    const r = read(), c = r.stages.map(s => s.perfs.length);
    $e('#stMsg').textContent = !r.stages.length ? ($e('#stText').value.trim() ? 'No stage rows found. Each line needs a stage number followed by depths.' : '') :
      `Read ${r.stages.length} stage${r.stages.length === 1 ? '' : 's'}, ${Math.min(...c) === Math.max(...c) ? c[0] : Math.min(...c) + ' to ' + Math.max(...c)} perfs each.` +
      (r.skipped.length ? ` ${r.skipped.length} line${r.skipped.length === 1 ? '' : 's'} not read, first: "${r.skipped[0].slice(0, 50)}".` : '');
    $e('#stSet').disabled = $e('#stMerge').disabled = !r.stages.length;
  };
  const done = list => { const old = new Map(cur.map(s => [s.n, s])); list = list.map(s => { const o = old.get(s.n) || {}, keep = {}; if (o.gun != null) keep.gun = o.gun; if (o.spf != null) keep.spf = o.spf; return Object.assign(keep, s); });   // gun length and shots/ft stay with their stage number; a typed top does not outlive new depths
    if (list.length) state.stages = list; else delete state.stages; autosave(); ov.remove(); renderProfile(); };
  $e('#stText').oninput = check; check();
  $e('#stSet').onclick = () => done(read().stages);
  $e('#stMerge').onclick = () => { const by = new Map(cur.map(s => [s.n, s])); read().stages.forEach(s => by.set(s.n, s)); done([...by.values()].sort((a, b) => a.n - b.n)); };
  $e('#stClear').onclick = () => { if (confirm('Remove all stages and perforations from this well?')) done([]); };
  $e('#stCancel').onclick = () => ov.remove();
  $e('#stText').focus();
}
$('#bProfStages').onclick = $('#bProfStages2').onclick = openStages;
$('#profVs').onchange = e => { const v = +e.target.value; if (v >= 1) profSet('vs', v); };
$('#profHs').onchange = e => {      // keeps the middle of the picture where it is
  const v = +e.target.value, G = PROF.g; if (!(v >= 1) || !G) return;
  const mid = G.x0 + G.iw / 2 / G.kx; PROF.hs = v; PROF.x0 = mid - G.iw / 2 * v / PPI; drawProfile();
};
$('#profX').onchange = e => profSet('x', e.target.value);
$('#bProfFit').onclick = () => { PROF.hs = PROF.x0 = PROF.yc = null; drawProfile(); };
$('#profTops').onchange = e => profSet('tops', e.target.checked);
$('#profMap').onchange = e => profSet('map', e.target.checked);
$('#profStrip').onchange = e => profSet('strip', e.target.value);
$('#bProfAdd').onclick = () => profSetTracks(t => t.push({ curve: '', side: 'above', h: 70 }));
$('#bProfGas').onclick = () => { const n = gasStackSetup(); $('#profGasMsg').textContent = n ? '' : 'Needs at least two of C1, C2, C3, C4 plus and Other fraction curves loaded (names like C1_FRACTION).'; if (n) profSetTracks(t => t.push({ curve: n[0], more: n.slice(1), side: 'above', h: 90 })); };
$('#bProfReset').onclick = () => profSet('tracks', profDefTracks());
$('#profTracks').addEventListener('change', e => {
  const row = e.target.closest('[data-tr]'), k = e.target.dataset.k; if (!row || !k) return;
  const v = k === 'h' ? Math.max(20, Math.min(400, +e.target.value || 70)) : e.target.value;
  const j = +e.target.dataset.j;
  e.target.blur(); profSetTracks(t => { const tr = t[+row.dataset.tr]; if (k === 'curve' && j) tr.more[j - 1] = v; else tr[k] = v; });
});
$('#profTracks').addEventListener('click', e => {
  const b = e.target.closest('[data-b]'), row = e.target.closest('[data-tr]'); if (!b || !row) return;
  const i = +row.dataset.tr, k = b.dataset.b;
  const j = +b.dataset.j || 0;
  if (k === 'del') profSetTracks(t => t.splice(i, 1));
  else if (k === 'addc') profSetTracks(t => t[i].more.push(''));
  else if (k === 'delc') profSetTracks(t => t[i].more.splice(j - 1, 1));
  else if (k === 'in') profSetTracks(t => { for (let j = i - 1; j >= 0; j--) if (t[j].side === t[i].side) { [t[i], t[j]] = [t[j], t[i]]; break; } });
  else { const c = profCurves().findIndex(x => x.name === profNames(profTracks()[i])[j]); if (c >= 0) (k === 'scale' ? openScaleEditor : openFillEditor)(c); }
});
{ // wheel zoom, drag to move, hover readout
  const cv = $('#cvProfile'); let drag = null, raf = 0;
  const soon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawProfile(); }); };
  cv.addEventListener('wheel', e => {
    const G = PROF.g; if (!G) return; e.preventDefault();
    const r = cv.getBoundingClientRect(), px = e.clientX - r.left - G.m.l, py = e.clientY - r.top - G.m.t;
    const unit = e.deltaMode === 1 ? 16 : 1, d = (e.deltaY || e.deltaX) * unit, k = Math.exp(d * (e.ctrlKey ? 0.01 : 0.0015));
    if (e.altKey) {                      // vertical scale about the cursor
      const at = G.yc + (py - G.ih / 2) / G.ky, vs = Math.max(5, Math.min(5000, profCfg().vs * k));
      PROF.yc = at - (py - G.ih / 2) * vs / PPI; state.profile = Object.assign({}, state.profile, { vs }); autosave();
    } else if (!e.ctrlKey && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) { PROF.hs = G.hs; PROF.x0 = G.x0 + d / G.kx; }
    else { const at = G.x0 + px / G.kx, hs = Math.max(10, Math.min(20000, G.hs * k)); PROF.hs = hs; PROF.x0 = at - px * hs / PPI; }
    soon();
  }, { passive: false });
  cv.addEventListener('pointerdown', e => { const G = PROF.g; if (!G || e.button) return; const plug = profPlugAt(e); if (plug) { drag = { plug, at: e.clientX, moved: false }; cv.setPointerCapture(e.pointerId); return; } drag = { x: e.clientX, y: e.clientY, x0: G.x0, yc: G.yc, hs: G.hs, kx: G.kx, ky: G.ky }; cv.setPointerCapture(e.pointerId); });
  cv.addEventListener('pointermove', e => {
    const G = PROF.g; if (!G) return;
    const x = G.x0 + (e.clientX - cv.getBoundingClientRect().left - G.m.l) / G.kx;
    cv.style.cursor = (drag ? drag.plug : profPlugAt(e)) ? 'col-resize' : '';
    if (drag && drag.plug) {
      if (drag.moved || Math.abs(e.clientX - drag.at) > 3) { drag.moved = true; profMovePlug(drag.plug, profAt(G.xs, G.mds, x)); }
    } else if (drag) { PROF.hs = drag.hs; PROF.x0 = drag.x0 - (e.clientX - drag.x) / drag.kx; PROF.yc = drag.yc - (e.clientY - drag.y) / drag.ky; }
    PROF.hov = x >= G.xs[0] && x <= G.xs[G.xs.length - 1] ? profAt(G.xs, G.mds, x) : null;
    soon();
  });
  const up = () => {
    const d = drag; drag = null; if (!d || !d.plug || !d.moved) return;
    PROF.sel = [d.plug.n]; autosave(); renderProfile();
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { PROF.hov = null; soon(); profReadout(); });
  cv.addEventListener('dblclick', e => { if (profHit(e) == null) $('#bProfFit').click(); });
  let down = null;      // a click that did not drag picks the stage under it
  cv.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
  cv.addEventListener('click', e => { if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return; const n = profHit(e); if (n != null) pickStage(n, e.shiftKey, e.metaKey || e.ctrlKey); });
}
