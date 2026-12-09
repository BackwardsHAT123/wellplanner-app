/* Well path planner core math. Units: feet, degrees, DLS in deg/100 ft.
 * Frames: N (north), E (east), TVD (down). Azimuth clockwise from grid north.
 * Works in browser (window.WP) and Node (module.exports). */
(function (root) {
  'use strict';
  const D2R = Math.PI / 180, R2D = 180 / Math.PI;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const norm360 = a => ((a % 360) + 360) % 360;
  const radius = bur => 18000 / (Math.PI * bur); // ft, bur in deg/100 ft

  function dirVec(inc, azi) {
    const i = inc * D2R, a = azi * D2R;
    return [Math.sin(i) * Math.cos(a), Math.sin(i) * Math.sin(a), Math.cos(i)];
  }
  function vecIncAzi(v, fallbackAzi) {
    const inc = Math.acos(clamp(v[2], -1, 1)) * R2D;
    const h = Math.hypot(v[0], v[1]);
    return { inc, azi: h < 1e-9 ? fallbackAzi : norm360(Math.atan2(v[1], v[0]) * R2D) };
  }

  /* ---- Stations from sections ----
   * section = {type:'hold', len}                     hold current inc/azi for len ft MD
   *         | {type:'curve', dls, inc, azi}          constant-dogleg arc to target inc/azi
   */
  function buildStations(sections, interval, start) {
    interval = interval > 1 ? interval : 30;
    let md = 0, inc = (start && start.inc) || 0, azi = (start && start.azi) || 0;
    const st = [{ md, inc, azi, sec: -1 }];
    // MDs for a section: multiples of interval strictly inside, then the exact end
    const grid = (md0, len) => {
      const out = [];
      for (let k = Math.floor(md0 / interval + 1e-9) + 1; k * interval < md0 + len - 1e-6; k++) out.push(k * interval);
      out.push(md0 + len);
      return out;
    };
    sections.forEach((s, idx) => {
      if (s.type === 'hold') {
        const len = Math.max(0, +s.len || 0);
        if (len <= 0) return;
        grid(md, len).forEach(m => st.push({ md: m, inc, azi, sec: idx }));
        md += len;
      } else if (s.type === 'curve') {
        const tInc = clamp(+s.inc || 0, 0, 180), tAzi = norm360(+s.azi || 0), dls = +s.dls;
        const d1 = dirVec(inc, azi), d2 = dirVec(tInc, tAzi);
        const beta = Math.acos(clamp(d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2], -1, 1));
        if (beta < 1e-9 || !(dls > 0)) return;
        const len = beta * R2D / dls * 100;
        const sb = Math.sin(beta), g = grid(md, len);
        g.forEach((m, k) => {
          if (k === g.length - 1) { st.push({ md: md + len, inc: tInc, azi: (tInc === 0 ? azi : tAzi), sec: idx }); return; }
          const t = (m - md) / len;
          const w1 = Math.sin((1 - t) * beta) / sb, w2 = Math.sin(t * beta) / sb;
          const v = [w1 * d1[0] + w2 * d2[0], w1 * d1[1] + w2 * d2[1], w1 * d1[2] + w2 * d2[2]];
          const ia = vecIncAzi(v, tAzi);
          st.push({ md: m, inc: ia.inc, azi: ia.azi, sec: idx });
        });
        md += len; inc = tInc; azi = tInc === 0 ? azi : tAzi;
      }
    });
    return st;
  }

  /* ---- Minimum curvature survey ----
   * o = {n0,e0 (surface grid), kb (KB elev ASL), vsAzi, tie:{md,tvd,n,e}} */
  function computeSurvey(stations, o) {
    o = o || {};
    const vsA = (o.vsAzi || 0) * D2R, kb = o.kb || 0, n0 = o.n0 || 0, e0 = o.e0 || 0;
    let n = 0, e = 0, t = 0;
    const out = [];
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      let dls = 0, br = 0, tr = 0;
      if (i > 0) {
        const p = stations[i - 1], dmd = s.md - p.md;
        const i1 = p.inc * D2R, i2 = s.inc * D2R, a1 = p.azi * D2R, a2 = s.azi * D2R;
        const cb = clamp(Math.cos(i2 - i1) - Math.sin(i1) * Math.sin(i2) * (1 - Math.cos(a2 - a1)), -1, 1);
        const b = Math.acos(cb);
        const rf = b < 1e-9 ? 1 : (2 / b) * Math.tan(b / 2);
        n += dmd / 2 * (Math.sin(i1) * Math.cos(a1) + Math.sin(i2) * Math.cos(a2)) * rf;
        e += dmd / 2 * (Math.sin(i1) * Math.sin(a1) + Math.sin(i2) * Math.sin(a2)) * rf;
        t += dmd / 2 * (Math.cos(i1) + Math.cos(i2)) * rf;
        if (dmd > 1e-9) {
          dls = b * R2D / dmd * 100;
          br = (s.inc - p.inc) / dmd * 100;
          let da = s.azi - p.azi; if (da > 180) da -= 360; if (da < -180) da += 360;
          tr = (p.inc < 0.5 && s.inc < 0.5) ? 0 : da / dmd * 100;
        }
      }
      out.push({
        md: s.md, inc: s.inc, azi: s.azi, sec: s.sec,
        tvd: t, tvdss: t - kb, n, e,
        vs: n * Math.cos(vsA) + e * Math.sin(vsA),
        dls, br, tr,
        northing: n0 + n, easting: e0 + e,
        cd: Math.hypot(n, e), ca: norm360(Math.atan2(e, n) * R2D)
      });
    }
    return out;
  }

  /* ---- 2D design geometry (vertical plane toward target) ----
   * build1: 0 -> theta at bur1;  tangent: lt at theta;  build2: theta -> phi at bur2 (optional) */
  function geom(bur1, bur2, phi, theta) {
    const t = theta * D2R, R1 = radius(bur1);
    const g = { dT1: R1 * Math.sin(t), dD1: R1 * (1 - Math.cos(t)), md1: R1 * t, dT2: 0, dD2: 0, md2: 0 };
    if (bur2 > 0) {
      const f = phi * D2R, R2 = radius(bur2), s = f >= t ? 1 : -1;
      g.dT2 = s * R2 * (Math.sin(f) - Math.sin(t));
      g.dD2 = s * R2 * (Math.cos(t) - Math.cos(f));
      g.md2 = R2 * Math.abs(f - t);
    }
    return g;
  }

  /* p = {solveFor:'tangent'|'kop', kop, theta, bur1, bur2, phi, tvd, disp} */
  function solve2D(p) {
    const { bur1, bur2, phi, tvd, disp } = p;
    if (!(bur1 > 0)) return { ok: false, msg: 'Build rate 1 must be > 0.' };
    if (p.solveFor === 'kop') {
      const th = p.theta;
      if (!(th > 0 && th < 90)) return { ok: false, msg: 'Tangent inclination must be between 0 and 90.' };
      const g = geom(bur1, bur2, phi, th), tn = Math.tan(th * D2R);
      const kop = tvd - g.dT1 - g.dT2 - (disp - g.dD1 - g.dD2) / tn;
      const lt = (tvd - kop - g.dT1 - g.dT2) / Math.cos(th * D2R);
      if (kop < 0) return { ok: false, msg: 'Solved KOP is above surface (' + kop.toFixed(0) + ' ft). Use a lower tangent inclination or higher build rate.' };
      if (lt < -1e-6) return { ok: false, msg: 'Tangent length is negative. Use a lower tangent inclination or a deeper target.' };
      return { ok: true, theta: th, kop, lt: Math.max(0, lt), md: kop + g.md1 + lt + g.md2, nsol: 1 };
    }
    const kop = p.kop;
    if (!(kop >= 0)) return { ok: false, msg: 'KOP must be >= 0.' };
    const f = th => {
      const g = geom(bur1, bur2, phi, th);
      const lt = (tvd - kop - g.dT1 - g.dT2) / Math.cos(th * D2R);
      return { th, lt, err: g.dD1 + lt * Math.sin(th * D2R) + g.dD2 - disp, g };
    };
    const roots = [];
    let prev = f(0.02);
    for (let th = 0.04; th <= 89.98; th += 0.02) {
      const cur = f(th);
      if (prev.lt >= 0 && cur.lt >= 0 && prev.err * cur.err <= 0 && !(prev.err === 0 && cur.err === 0)) {
        let lo = prev, hi = cur;
        for (let i = 0; i < 60; i++) {
          const mid = f((lo.th + hi.th) / 2);
          if (lo.err * mid.err <= 0) hi = mid; else lo = mid;
        }
        const r = f((lo.th + hi.th) / 2);
        if (r.lt >= -1e-6) roots.push({ theta: r.th, lt: Math.max(0, r.lt), md: kop + r.g.md1 + r.lt + r.g.md2 });
      }
      prev = cur;
    }
    if (!roots.length) {
      const room = tvd - kop;
      return { ok: false, msg: 'No build/hold solution reaches the target (' + room.toFixed(0) +
        ' ft of TVD below KOP for ' + disp.toFixed(0) + ' ft of displacement). Try a shallower KOP, higher build rates, or solve for KOP.' };
    }
    roots.sort((a, b) => a.md - b.md);
    const r = roots[0];
    return { ok: true, theta: r.theta, kop, lt: r.lt, md: r.md, nsol: roots.length };
  }

  function lastAtSection(survey, idx) {
    let r = survey[0];
    for (const s of survey) if (s.sec <= idx) r = s; else break;
    return r;
  }

  /* d = {surface:{n,e}, heel:{n,e,tvd}, toe:{n,e,tvd}, type:'hbh'|'slant'|'scurve'|'vertical',
   *      solveFor, kop, bur1, bur2, tanInc, ext, dropInc}
   * returns {ok, sections, heelIdx, theta, kop, notes, miss, plane, disp, lateral} */
  /* Curve - hold - curve between two fixed points with fixed end headings: leave along unit vector a, arrive along unit vector b
   * at displacement D, every curve at radius R. The first curve turns a -> c, then a straight hold of h along c, then the second
   * turns c -> b. A curve turning phi from t0 to t1 moves the path by R tan(phi/2) (t0 + t1), so D = R t1 a + s c + R t2 b with
   * t = tan(phi/2) and s = R (t1 + t2) + h, and c is the direction of D - R t1 a - R t2 b. The two angles are found by a coarse
   * scan plus Newton polishing; of the solutions with h >= 0 the one with the least total turning is used.
   * Returns {c, h, p1, p2} or null. */
  function twoArc(a, b, D, R) {
    const dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
    const ev = (p1, p2) => {
      const t1 = Math.tan(p1 / 2), t2 = Math.tan(p2 / 2);
      const W = [D[0] - R * t1 * a[0] - R * t2 * b[0], D[1] - R * t1 * a[1] - R * t2 * b[1], D[2] - R * t1 * a[2] - R * t2 * b[2]], m = Math.hypot(W[0], W[1], W[2]);
      if (!(m > 1e-9)) return null;
      const c = [W[0] / m, W[1] / m, W[2] / m];
      return { c, h: m - R * (t1 + t2), r: [dot(a, c) - Math.cos(p1), dot(b, c) - Math.cos(p2)] };
    };
    const N = 60, E = 1e-4, step = (Math.PI - 2 * E) / N, g = [];
    for (let i = 0; i <= N; i++) { g.push([]); for (let k = 0; k <= N; k++) { const q = ev(E + i * step, E + k * step); g[i].push(q ? Math.hypot(q.r[0], q.r[1]) : 1e9); } }
    const seeds = [];
    for (let i = 0; i <= N; i++) for (let k = 0; k <= N; k++) {
      let lm = true;
      for (let di = -1; di <= 1 && lm; di++) for (let dk = -1; dk <= 1; dk++) { const ii = i + di, kk = k + dk; if ((di || dk) && ii >= 0 && ii <= N && kk >= 0 && kk <= N && g[ii][kk] < g[i][k]) { lm = false; break; } }
      if (lm && g[i][k] < 0.5) seeds.push([g[i][k], E + i * step, E + k * step]);
    }
    seeds.sort((x, y) => x[0] - y[0]);
    let best = null;
    for (const s of seeds.slice(0, 8)) {
      let p1 = s[1], p2 = s[2], q = ev(p1, p2), ok = false;
      for (let it = 0; it < 60 && q; it++) {
        const n0 = Math.hypot(q.r[0], q.r[1]); if (n0 < 1e-12) { ok = true; break; }
        const d = 1e-7, qa = ev(p1 + d, p2), qb = ev(p1, p2 + d); if (!qa || !qb) break;
        const j11 = (qa.r[0] - q.r[0]) / d, j21 = (qa.r[1] - q.r[1]) / d, j12 = (qb.r[0] - q.r[0]) / d, j22 = (qb.r[1] - q.r[1]) / d, det = j11 * j22 - j12 * j21;
        if (Math.abs(det) < 1e-14) break;
        let d1 = -(j22 * q.r[0] - j12 * q.r[1]) / det, d2 = -(-j21 * q.r[0] + j11 * q.r[1]) / det, lam = 1, nq = null, n1 = 0;
        for (let k = 0; k < 20; k++) { const x1 = clamp(p1 + lam * d1, 0, Math.PI - 1e-6), x2 = clamp(p2 + lam * d2, 0, Math.PI - 1e-6); nq = ev(x1, x2); if (nq) { n1 = Math.hypot(nq.r[0], nq.r[1]); if (n1 < n0) { p1 = x1; p2 = x2; break; } } lam /= 2; nq = null; }
        if (!nq) break; q = nq;
      }
      if (q && ok === false && Math.hypot(q.r[0], q.r[1]) < 1e-10) ok = true;
      if (!(ok && q.h >= -1e-6 * Math.max(1, R) && p1 >= 0 && p2 >= 0 && p1 < Math.PI - 0.02 && p2 < Math.PI - 0.02)) continue;
      // check by rebuilding the path from the two curves and the hold (sin / cos form, not the tan form used to solve)
      const arcMove = (t0, t1, p) => { const sp = Math.sin(p), cp = Math.cos(p); if (sp < 1e-9) return [0, 0, 0]; return [0, 1, 2].map(i => R * (sp * t0[i] + (1 - cp) * (t1[i] - cp * t0[i]) / sp)); };
      const m1 = arcMove(a, q.c, p1), m2 = arcMove(q.c, b, p2), hs = Math.max(0, q.h);
      if (Math.hypot(m1[0] + m2[0] + hs * q.c[0] - D[0], m1[1] + m2[1] + hs * q.c[1] - D[1], m1[2] + m2[2] + hs * q.c[2] - D[2]) > 0.01) continue;
      if (!best || p1 + p2 < best.p1 + best.p2 - 1e-9) best = { c: q.c, h: hs, p1, p2 };
    }
    return best;
  }

  /* Lateral through an ordered list of targets (first = landing point, last = toe). The well passes EXACTLY through every
   * target. The landing curve ends at target 1 pointing at target 2. Between targets the path normally arrives at each target
   * already pointing at the next one: it leaves pointing at the next target, bows out and swings back (curve, optional hold,
   * curve, all in the plane of the two directions, each at the steering DLS). A target flagged `turn` ("turn after this target")
   * is instead reached straight along the line from the previous target, and the path steers AFTER it: an arc at the steering
   * DLS until it points at the next target, then a straight hold to it. That lets a sharp turn (a U-turn) happen without an
   * extra target. After such a leg the heading at the next target is the hold direction, so the following leg also steers
   * after its start. The last leg to the toe ends straight. When targets are too close for a turn at the given DLS, the DLS
   * that would work is reported. */
  function lateralSections(pts, latDls, notes) {
    const v = (a, b) => [b.n - a.n, b.e - a.e, b.tvd - a.tvd];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const norm = a => Math.hypot(a[0], a[1], a[2]);
    const n = pts.length, u = [], len = [];
    for (let k = 0; k + 1 < n; k++) {
      const w = v(pts[k], pts[k + 1]), L = norm(w);
      if (L < 1) return { ok: false, msg: 'Targets ' + (k + 1) + ' and ' + (k + 2) + ' are the same point.' };
      len.push(L); u.push([w[0] / L, w[1] / L, w[2] / L]);
    }
    const inc0 = Math.acos(clamp(u[0][2], -1, 1)) * R2D;
    const azi0 = Math.hypot(u[0][0], u[0][1]) < 1e-9 ? 0 : norm360(Math.atan2(u[0][1], u[0][0]) * R2D);
    const segs = [{ len: len[0], inc: inc0, azi: azi0 }];
    const out = [], R = radius(latDls);
    const total = len.reduce((a, b) => a + b, 0), fmt1 = x => (Math.ceil(x * 10) / 10).toFixed(1);
    // a steering arc in the plane of a and b (orthonormal): direction cos(p)a + sin(p)b from p0 to p1, in pieces of at most
    // 100 degrees so the survey (minimum curvature) never has to turn more than half a circle in one section
    const arc = (a, b, p0, p1, dls) => {
      const m = Math.max(1, Math.ceil(Math.abs(p1 - p0) / (100 * D2R)));
      for (let i = 1; i <= m; i++) {
        const p = p0 + (p1 - p0) * i / m, d = [Math.cos(p) * a[0] + Math.sin(p) * b[0], Math.cos(p) * a[1] + Math.sin(p) * b[1], Math.cos(p) * a[2] + Math.sin(p) * b[2]], ia = vecIncAzi(d, azi0);
        out.push({ type: 'curve', dls: dls || latDls, inc: ia.inc, azi: ia.azi, name: 'Steer' });
      }
    };
    let dir = u[0].slice();
    for (let j = 0; j + 1 < n; j++) {                 // leg from target j+1 to target j+2 (1-based names), leaving along dir
      const k = j + 1, L = len[j], free = j + 2 >= n || !!pts[j + 1].turn;     // free: arrive however the leg ends
      const c = clamp(dot(dir, u[j]), -1, 1);
      if (c > 1 - 1e-12) {                            // already pointing at the target
        if (free) { out.push({ type: 'hold', len: L, name: 'Lateral' }); dir = u[j]; continue; }
        const th = Math.acos(clamp(dot(u[j], u[j + 1]), -1, 1));
        if (th < 1e-6) { out.push({ type: 'hold', len: L, name: 'Lateral' }); dir = u[j]; continue; }
        if (Math.PI - th < 1e-6) return { ok: false, msg: 'Target ' + (k + 2) + ' is directly behind the path at target ' + (k + 1) + '; the lateral would have to reverse. Tick "Turn after this target" on target ' + (k + 1) + ' to steer after it instead.' };
        const amax = Math.acos((1 + Math.cos(th)) / 2), cmin = 2 * Math.sin(amax) + Math.sin(th);
        if (L < R * cmin - 1e-9) {
          const need = 18000 * cmin / (Math.PI * L);
          return { ok: false, msg: 'Target ' + (k + 1) + ' is too close to target ' + k + ' to arrive pointing at target ' + (k + 2) + ' at ' + latDls + '\u00b0/100 ft; it needs at least ' + fmt1(need) + '\u00b0/100 ft. Raise the lateral steering DLS, move the targets apart, reduce the turn, or tick "Turn after this target" on target ' + (k + 1) + ' to steer after it instead.' };
        }
        const cc = clamp(dot(u[j], u[j + 1]), -1, 1);
        const e2 = [u[j + 1][0] - cc * u[j][0], u[j + 1][1] - cc * u[j][1], u[j + 1][2] - cc * u[j][2]], el = norm(e2);
        const e = [e2[0] / el, e2[1] / el, e2[2] / el];
        // bow out by alpha (away from the turn), hold h, swing back through alpha + theta; end on the chord, heading u[j+1]
        const hOf = a => R * (2 * Math.cos(a) - 1 - Math.cos(th)) / Math.sin(a);
        const f = a => 2 * R * Math.sin(a) + R * Math.sin(th) + hOf(a) * Math.cos(a) - L;
        let lo = amax * 1e-6, hi = amax;
        for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (f(mid) > 0) lo = mid; else hi = mid; }
        const al = (lo + hi) / 2, h = Math.max(0, hOf(al));
        arc(u[j], e, 0, -al);
        if (h > 1e-6) out.push({ type: 'hold', len: h, name: 'Lateral' });
        arc(u[j], e, -al, th);
        notes.push('Between targets ' + k + ' and ' + (k + 1) + ' the path bows out and swings back (' + (th * R2D).toFixed(2) + '\u00b0 turn at up to ' + latDls + '\u00b0/100 ft) to arrive at target ' + (k + 1) + ' pointing at target ' + (k + 2) + '.');
        dir = u[j + 1];
      } else {                                        // not pointing at the target: steer, then hold straight to it
        const w = [u[j][0] * L, u[j][1] * L, u[j][2] * L];
        const dT = pts[j].turn && +pts[j].turnDls > 0 ? +pts[j].turnDls : latDls, RT = radius(dT);   // a flagged target can have its own turn DLS
        if (!free) {                                  // leave along dir, arrive at target k+1 pointing at target k+2: curve, hold, curve
          const sol = twoArc(dir, u[j + 1], w, RT);
          if (!sol) {
            let hi = RT, lo = 0, found = false;       // the radius that would work: shrink until a solution exists, then bisect
            for (let i = 0; i < 24 && !found; i++) { lo = hi * 0.88; if (lo < radius(40)) break; if (twoArc(dir, u[j + 1], w, lo)) found = true; else hi = lo; }
            let msg = 'Target ' + (k + 1) + ' is too close to target ' + k + ' to turn from the heading at target ' + k + ' and arrive pointing at target ' + (k + 2) + ' at ' + dT + '\u00b0/100 ft';
            if (found) { for (let i = 0; i < 20; i++) { const mid = (lo + hi) / 2; if (twoArc(dir, u[j + 1], w, mid)) lo = mid; else hi = mid; } msg += '; it needs at least ' + fmt1(18000 / (Math.PI * lo)) + '\u00b0/100 ft'; }
            return { ok: false, msg: msg + '. Raise the turn DLS (or the lateral steering DLS) or move the targets apart.' };
          }
          const cs = clamp(dot(dir, sol.c), -1, 1), ce = clamp(dot(sol.c, u[j + 1]), -1, 1);
          if (sol.p1 > 1e-9) arc(dir, [(sol.c[0] - cs * dir[0]) / Math.sin(sol.p1), (sol.c[1] - cs * dir[1]) / Math.sin(sol.p1), (sol.c[2] - cs * dir[2]) / Math.sin(sol.p1)], 0, sol.p1, dT);
          if (sol.h > 1e-6) out.push({ type: 'hold', len: sol.h, name: 'Lateral' });
          if (sol.p2 > 1e-9) arc(sol.c, [(u[j + 1][0] - ce * sol.c[0]) / Math.sin(sol.p2), (u[j + 1][1] - ce * sol.c[1]) / Math.sin(sol.p2), (u[j + 1][2] - ce * sol.c[2]) / Math.sin(sol.p2)], 0, sol.p2, dT);
          notes.push('After target ' + k + ' the path turns ' + ((sol.p1 + sol.p2) * R2D).toFixed(1) + '\u00b0 at up to ' + dT + '\u00b0/100 ft' + (sol.h > 1 ? ' (with a ' + sol.h.toFixed(0) + ' ft straight hold in the turn)' : '') + ' to arrive at target ' + (k + 1) + ' pointing at target ' + (k + 2) + '.');
          dir = u[j + 1]; continue;
        }
        const qx = dot(w, dir);
        const perp = [w[0] - qx * dir[0], w[1] - qx * dir[1], w[2] - qx * dir[2]], qy = norm(perp);
        if (qy < 1e-6 * L) return { ok: false, msg: 'Target ' + (k + 1) + ' is directly behind the path at target ' + k + '; the lateral would have to reverse.' };
        const ev = [perp[0] / qy, perp[1] / qy, perp[2] / qy], Lc = Math.hypot(qx, qy - RT);
        if (Lc < RT) {
          const need = 18000 * 2 * qy / (Math.PI * (qx * qx + qy * qy));
          return { ok: false, msg: 'Target ' + (k + 1) + ' cannot be reached from target ' + k + ' at ' + dT + '\u00b0/100 ft; it needs at least ' + fmt1(need) + '\u00b0/100 ft. Raise the turn DLS (or the lateral steering DLS) or move the targets apart.' };
        }
        const phi0 = Math.atan2(RT - qy, qx);
        let th = Math.asin(RT / Lc) - phi0;
        if (th < 0) th += 2 * Math.PI;
        const s = Math.sqrt(Lc * Lc - RT * RT);
        const nd = [Math.cos(th) * dir[0] + Math.sin(th) * ev[0], Math.cos(th) * dir[1] + Math.sin(th) * ev[1], Math.cos(th) * dir[2] + Math.sin(th) * ev[2]];
        arc(dir, ev, 0, th, dT);
        out.push({ type: 'hold', len: s, name: 'Lateral' });
        notes.push('After target ' + k + ' the path steers ' + (th * R2D).toFixed(2) + '\u00b0 at ' + latDls + '\u00b0/100 ft to reach target ' + (k + 1) + '.');
        dir = nd;
      }
    }
    return { ok: true, sections: out, segs, total };
  }

  function planFromTargets(d) {
    const notes = [];
    const pts = d.targets && d.targets.length ? d.targets : [d.heel, d.toe];
    const heel = pts[0];
    const dn = heel.n - d.surface.n, de = heel.e - d.surface.e;
    const disp = Math.hypot(dn, de);
    const az0 = disp > 0.01 ? norm360(Math.atan2(de, dn) * R2D) : 0;
    const ext = Math.max(0, +d.ext || 0);
    const type = d.type;

    if (type === 'vertical') {
      const sections = [{ type: 'hold', len: heel.tvd + ext, name: 'Vertical' }];
      return { ok: true, sections, heelIdx: 0, theta: 0, kop: 0, notes: disp > 5 ? ['Heel is ' + disp.toFixed(0) + ' ft off the surface location; a vertical well will miss it laterally.'] : [], plane: az0, disp };
    }

    let phi = 0, latAz = az0, latLen = 0, lateral = null, latSecs = [];
    if (type === 'hbh') {
      if (pts.length < 2) return { ok: false, msg: 'A horizontal well needs at least two targets: the landing point and a toe.', sections: [] };
      const lat = lateralSections(pts, d.latDls > 0 ? d.latDls : 2, notes);
      if (!lat.ok) return { ok: false, msg: lat.msg, sections: [] };
      latSecs = lat.sections; phi = lat.segs[0].inc; latAz = lat.segs[0].azi; latLen = lat.total;
      lateral = { inc: phi, azi: latAz, len: latLen, segs: lat.segs };
    } else if (type === 'scurve') {
      phi = clamp(+d.dropInc || 0, 0, 89);
    }
    const hasBuild2 = type === 'hbh' || type === 'scurve';
    const bur2 = hasBuild2 ? d.bur2 : 0;
    if (hasBuild2 && !(bur2 > 0)) return { ok: false, msg: 'Build/drop rate 2 must be > 0.', sections: [] };

    const mk = (ap, sol) => {
      const s = [];
      if (sol.kop > 0) s.push({ type: 'hold', len: sol.kop, name: 'Vertical' });
      s.push({ type: 'curve', dls: d.bur1, inc: sol.theta, azi: ap, name: 'Build' });
      if (sol.lt > 1e-6) s.push({ type: 'hold', len: sol.lt, name: 'Tangent' });
      if (type === 'hbh') {
        s.push({ type: 'curve', dls: bur2, inc: phi, azi: latAz, name: 'Landing' });
        latSecs.forEach(x => s.push({ ...x }));
      } else if (type === 'scurve') {
        s.push({ type: 'curve', dls: bur2, inc: phi, azi: ap, name: 'Drop' });
        if (ext > 0) s.push({ type: 'hold', len: ext, name: 'Extension' });
      } else if (ext > 0) s.push({ type: 'hold', len: ext, name: 'Extension' });
      return s;
    };
    const heelIdxOf = s => type === 'hbh' ? s.findIndex(x => x.name === 'Landing')
      : type === 'scurve' ? s.findIndex(x => x.name === 'Drop')
      : (s.some(x => x.name === 'Tangent') ? s.findIndex(x => x.name === 'Tangent') : s.findIndex(x => x.name === 'Build'));

    let ap = az0, tvdE = heel.tvd, dispE = disp, sol = null, sections = null, miss = null;
    const needIter = hasBuild2 && type === 'hbh' && Math.abs(((latAz - az0 + 540) % 360) - 180) > 0.01 && disp > 1;
    const iters = needIter ? 60 : 1;
    for (let it = 0; it < iters; it++) {
      sol = solve2D({ solveFor: d.solveFor, kop: d.kop, theta: d.tanInc, bur1: d.bur1, bur2, phi, tvd: tvdE, disp: dispE });
      if (!sol.ok) return { ok: false, msg: sol.msg, sections: [] };
      sections = mk(ap, sol);
      const hi = heelIdxOf(sections);
      const sv = computeSurvey(buildStations(sections, 60), { n0: d.surface.n, e0: d.surface.e });
      const h = lastAtSection(sv, hi);
      const eN = dn - h.n, eE = de - h.e, eT = heel.tvd - h.tvd;
      miss = { n: eN, e: eE, tvd: eT, dist: Math.hypot(eN, eE, eT) };
      if (!needIter || miss.dist < 0.0005) break;
      const along = eN * Math.cos(ap * D2R) + eE * Math.sin(ap * D2R);
      const cross = -eN * Math.sin(ap * D2R) + eE * Math.cos(ap * D2R);
      dispE += along; tvdE += eT;
      ap = norm360(ap + cross / Math.max(h.cd, 50) * R2D);
    }
    const heelIdx = heelIdxOf(sections);
    if (miss && miss.dist > 1) notes.push('Heel miss after turn correction: ' + miss.dist.toFixed(1) + ' ft. Try aligning lateral azimuth with the surface-to-heel azimuth.');
    if (needIter) notes.push('Lateral azimuth (' + latAz.toFixed(1) + '°) differs from surface-to-heel azimuth (' + az0.toFixed(1) + '°); the landing curve also turns, so its DLS is higher than the build rate.');
    if (sol.nsol > 1) notes.push(sol.nsol + ' tangent solutions found; the shortest-MD one is used.');
    return { ok: true, sections, heelIdx, theta: sol.theta, kop: sol.kop, lt: sol.lt, notes, miss, plane: ap, disp, lateral, az0 };
  }

  /* ---- Offsets and separation ---- */
  function parseSurveyText(text) {
    const rows = [];
    String(text || '').split(/\r?\n/).forEach(line => {
      const p = line.trim().split(/[\s,;\t]+/).map(Number);
      if (p.length >= 3 && p.slice(0, 3).every(isFinite)) rows.push({ md: p[0], inc: p[1], azi: p[2] });
    });
    rows.sort((a, b) => a.md - b.md);
    return rows;
  }

  function ptSegDist(p, a, b) {
    const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
    const l2 = abx * abx + aby * aby + abz * abz;
    let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2 : 0;
    t = clamp(t, 0, 1);
    return { d: Math.hypot(p.x - (a.x + t * abx), p.y - (a.y + t * aby), p.z - (a.z + t * abz)), t };
  }

  /* plan, off: surveys with easting/northing/tvdss. ps / os = sampling strides over the plan stations
   * and offset segments (1 = every station). Returns [{i, md, tvd, d, offMd}] for each sampled plan
   * station: d = centre-to-centre distance to the offset path, offMd = offset MD at the closest point. */
  function separation(plan, off, ps, os) {
    ps = ps > 1 ? ps : 1; os = os > 1 ? os : 1;
    const pick = (n, k) => { const out = []; for (let i = 0; i < n; i += k) out.push(i); if (out[out.length - 1] !== n - 1) out.push(n - 1); return out; };
    // sampled offset points in flat arrays (x = easting, y = northing, z = tvdss)
    const oi = pick(off.length, os), m = oi.length;
    const X = new Float64Array(m), Y = new Float64Array(m), Z = new Float64Array(m), OM = new Float64Array(m);
    oi.forEach((j, k) => { X[k] = off[j].easting; Y[k] = off[j].northing; Z[k] = off[j].tvdss; OM[k] = off[j].md; });
    // Segments grouped in runs of CH with a bounding box per run. A run whose box is no closer than the best
    // distance found so far cannot hold the closest point, so it is skipped. The answer is the same as checking every segment.
    const CH = 16, runs = [];
    for (let s = 0; s + 1 < m; s += CH) {
      const e = Math.min(m - 1, s + CH), b = { s, e, x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, z0: Infinity, z1: -Infinity };
      for (let k = s; k <= e; k++) {
        if (X[k] < b.x0) b.x0 = X[k]; if (X[k] > b.x1) b.x1 = X[k];
        if (Y[k] < b.y0) b.y0 = Y[k]; if (Y[k] > b.y1) b.y1 = Y[k];
        if (Z[k] < b.z0) b.z0 = Z[k]; if (Z[k] > b.z1) b.z1 = Z[k];
      }
      runs.push(b);
    }
    // Closest point on segment k; keeps the smallest distance, and on an exact tie the lowest k (as a scan from k = 0 would).
    let px = 0, py = 0, pz = 0, best = Infinity, bestK = -1, om = OM[0];
    const tryK = k => {
      const ax = X[k], ay = Y[k], az = Z[k], dx = X[k + 1] - ax, dy = Y[k + 1] - ay, dz = Z[k + 1] - az, l2 = dx * dx + dy * dy + dz * dz;
      let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = px - ax - t * dx, qy = py - ay - t * dy, qz = pz - az - t * dz, d = Math.sqrt(qx * qx + qy * qy + qz * qz);
      if (d < best || (d === best && k < bestK)) { best = d; bestK = k; om = OM[k] + t * (OM[k + 1] - OM[k]); }
    };
    const res = [];
    let seed = 0;                       // closest segment of the previous plan station: the next one is usually near it
    for (const i of pick(plan.length, ps)) {
      px = plan[i].easting; py = plan[i].northing; pz = plan[i].tvdss;
      best = Infinity; bestK = -1; om = OM[0];
      if (m === 1) best = Math.hypot(px - X[0], py - Y[0], pz - Z[0]);
      else {
        // a good first guess makes the box test below skip most runs
        for (let k = Math.max(0, seed - 2); k <= Math.min(m - 2, seed + 2); k++) tryK(k);
        for (const b of runs) {
          const bx = Math.max(b.x0 - px, 0, px - b.x1), by = Math.max(b.y0 - py, 0, py - b.y1), bz = Math.max(b.z0 - pz, 0, pz - b.z1);
          if (bx * bx + by * by + bz * bz > best * best) continue;
          for (let k = b.s; k < b.e; k++) tryK(k);
        }
        seed = bestK;
      }
      res.push({ i, md: plan[i].md, tvd: plan[i].tvd, d: best, offMd: om });
    }
    return res;
  }

  /* ---- Pad template ----
   * pad = {ref:{n,e}, refCol, refRow, dx, dy, rot}. Slot (c, r) sits (c-refCol)*dx along the pad X axis and
   * (r-refRow)*dy along the pad Y axis from the reference point. The axes are the grid E / N axes rotated
   * counter-clockwise by rot degrees: X points at azimuth 90-rot, Y at azimuth -rot. */
  function padSlot(pad, c, r, crs) {
    const di = (c - pad.refCol) * pad.dx, dj = (r - pad.refRow) * pad.dy, t = (pad.rot || 0) * D2R;
    const x = di * Math.cos(t) - dj * Math.sin(t), y = di * Math.sin(t) + dj * Math.cos(t);   // east, north of the known point
    if (crs && CRS[crs]) return offsetGround(pad.ref.n, pad.ref.e, x, y, crs);
    return { e: pad.ref.e + x, n: pad.ref.n + y };
  }
  /* Move a grid point by footages measured on the ground (east dE, north dN, true directions, US survey feet)
   * and return the new grid point. The lat/long of the known point is moved on the ellipsoid, so the new
   * lat/longs are right for the footages given; grid distances differ slightly (scale factor, convergence). */
  function offsetGround(n, e, dE, dN, crs) {
    const ll = toLatLon(n, e, crs), a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), ft = 1 / FT_PER_M;
    let ph = ll.lat * D2R, lat = ll.lat, lon = ll.lon;
    for (let i = 0; i < 3; i++) {                              // re-evaluate the radii at the mid latitude
      const s = Math.sin(ph), w = Math.sqrt(1 - e2 * s * s), M = a * (1 - e2) / (w * w * w), N = a / w;
      lat = ll.lat + dN * ft / M * R2D; ph = (ll.lat + lat) / 2 * D2R;
      lon = ll.lon + dE * ft / (N * Math.cos(ph)) * R2D;
    }
    return toGrid(lat, lon, crs);
  }
  function padSlots(pad, cols, rows, crs) {
    const out = [];
    for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) out.push({ c, r, id: 'C' + c + 'R' + r, ...padSlot(pad, c, r, crs) });
    return out;
  }

  /* ---- Coordinate systems: NAD83 / Wyoming State Plane, US survey feet ----
   * Transverse Mercator on GRS80 (Krueger n-series). Zone constants from the EPSG registry
   * (32155-32158; ftUS equivalents 3736-3739). All zones: lat0 40.5, k0 0.9999375. */
  const FT_PER_M = 3937 / 1200; // US survey foot
  const CRS = {
    'WY-E':  { name: 'NAD83 / Wyoming East (FIPS 4901)',         lon0: -(105 + 10 / 60), fe: 200000, fn: 0 },
    'WY-EC': { name: 'NAD83 / Wyoming East Central (FIPS 4902)', lon0: -(107 + 20 / 60), fe: 400000, fn: 100000 },
    'WY-WC': { name: 'NAD83 / Wyoming West Central (FIPS 4903)', lon0: -108.75,          fe: 600000, fn: 0 },
    'WY-W':  { name: 'NAD83 / Wyoming West (FIPS 4904)',         lon0: -(110 + 5 / 60),  fe: 800000, fn: 100000 }
  };
  const TM = (() => {
    const f = 1 / 298.257222101, a = 6378137, k0 = 0.9999375, lat0 = 40.5;
    const n = f / (2 - f), n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n;
    const e = Math.sqrt(f * (2 - f));
    const A = a / (1 + n) * (1 + n2 / 4 + n4 / 64 + n6 / 256);
    const alpha = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180 - 127 * n5 / 288 + 7891 * n6 / 37800,
      13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440 + 281 * n5 / 630 - 1983433 * n6 / 1935360,
      61 * n3 / 240 - 103 * n4 / 140 + 15061 * n5 / 26880 + 167603 * n6 / 181440,
      49561 * n4 / 161280 - 179 * n5 / 168 + 6601661 * n6 / 7257600,
      34729 * n5 / 80640 - 3418889 * n6 / 1995840,
      212378941 * n6 / 319334400];
    const beta = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360 - 81 * n5 / 512 + 96199 * n6 / 604800,
      n2 / 48 + n3 / 15 - 437 * n4 / 1440 + 46 * n5 / 105 - 1118711 * n6 / 3870720,
      17 * n3 / 480 - 37 * n4 / 840 - 209 * n5 / 4480 + 5569 * n6 / 90720,
      4397 * n4 / 161280 - 11 * n5 / 504 - 830251 * n6 / 7257600,
      4583 * n5 / 161280 - 108847 * n6 / 3991680,
      20648693 * n6 / 638668800];
    const delta = [2 * n - 2 * n2 / 3 - 2 * n3 + 116 * n4 / 45 + 26 * n5 / 45 - 2854 * n6 / 675,
      7 * n2 / 3 - 8 * n3 / 5 - 227 * n4 / 45 + 2704 * n5 / 315 + 2323 * n6 / 945,
      56 * n3 / 15 - 136 * n4 / 35 - 1262 * n5 / 105 + 73814 * n6 / 2835,
      4279 * n4 / 630 - 332 * n5 / 35 - 399572 * n6 / 14175,
      4174 * n5 / 315 - 144838 * n6 / 6237,
      601676 * n6 / 22275];
    // xi, eta (dimensionless) for latitude phi and longitude offset lam (radians)
    const xiEta = (phi, lam) => {
      const s = Math.sin(phi);
      const t = Math.sinh(Math.atanh(s) - e * Math.atanh(e * s));
      const xp = Math.atan2(t, Math.cos(lam)), ep = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
      let xi = xp, eta = ep;
      for (let j = 1; j <= 6; j++) {
        xi += alpha[j - 1] * Math.sin(2 * j * xp) * Math.cosh(2 * j * ep);
        eta += alpha[j - 1] * Math.cos(2 * j * xp) * Math.sinh(2 * j * ep);
      }
      return { xi, eta };
    };
    const xi0 = xiEta(lat0 * D2R, 0).xi;
    return { A, k0, alpha, beta, delta, xiEta, xi0 };
  })();

  /* lat/lon (decimal degrees, NAD83) -> {n, e} in US survey feet for the zone */
  function toGrid(lat, lon, key) {
    const c = CRS[key]; if (!c) throw new Error('Unknown coordinate system: ' + key);
    const r = TM.xiEta(lat * D2R, (lon - c.lon0) * D2R);
    return { e: (c.fe + TM.k0 * TM.A * r.eta) * FT_PER_M, n: (c.fn + TM.k0 * TM.A * (r.xi - TM.xi0)) * FT_PER_M };
  }
  /* {n, e} in US survey feet -> {lat, lon} decimal degrees */
  function toLatLon(n, e, key) {
    const c = CRS[key]; if (!c) throw new Error('Unknown coordinate system: ' + key);
    const xi = (n / FT_PER_M - c.fn) / (TM.k0 * TM.A) + TM.xi0, eta = (e / FT_PER_M - c.fe) / (TM.k0 * TM.A);
    let xp = xi, ep = eta;
    for (let j = 1; j <= 6; j++) {
      xp -= TM.beta[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
      ep -= TM.beta[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    }
    const chi = Math.asin(Math.sin(xp) / Math.cosh(ep));
    let phi = chi;
    for (let j = 1; j <= 6; j++) phi += TM.delta[j - 1] * Math.sin(2 * j * chi);
    const lam = Math.atan2(Math.sinh(ep), Math.cos(xp));
    return { lat: phi * R2D, lon: c.lon0 + lam * R2D };
  }
  /* approximate grid convergence in degrees (true azimuth = grid azimuth + convergence) */
  function convergence(lat, lon, key) {
    const c = CRS[key]; return Math.atan(Math.tan((lon - c.lon0) * D2R) * Math.sin(lat * D2R)) * R2D;
  }
  /* Parse "a, b" typed or pasted by a user. Returns {kind:'ll', lat, lon} | {kind:'xy', x, y} | null.
   * Decimal lat/long in either order is recognised when both numbers are in range and the first or
   * second is plausibly a latitude; anything else is X (easting), Y (northing). */
  function parsePair(text, allowLL) {
    const p = String(text || '').trim().split(/[\s,;\t]+/).filter(Boolean).map(Number);
    if (p.length !== 2 || !p.every(isFinite)) return null;
    const [a, b] = p;
    if (allowLL) {
      if (Math.abs(a) <= 90 && Math.abs(b) <= 180 && Math.abs(b) > 90) return { kind: 'll', lat: a, lon: b };
      if (Math.abs(a) <= 180 && Math.abs(a) > 90 && Math.abs(b) <= 90) return { kind: 'll', lat: b, lon: a };
      if (Math.abs(a) <= 90 && Math.abs(b) <= 90 && (a > 0 && b < 0)) return { kind: 'll', lat: a, lon: b };
      if (Math.abs(a) <= 90 && Math.abs(b) <= 90 && (a < 0 && b > 0)) return { kind: 'll', lat: b, lon: a };
    }
    return { kind: 'xy', x: a, y: b };
  }

  /* ---- Lateral spacing for a pad ----
   * Wells need {surface:{n,e}, targets:[{n,e,tvd}...], d:{type}}. The reference well keeps its targets.
   * Every other horizontal well gets a copy of the reference targets moved sideways (perpendicular to the
   * reference lateral's horizontal direction) by rank * spacing, where rank is the well's place in the
   * order of surface positions across that direction (so laterals fan out in the same order as the
   * surface locations and cannot cross). dir = -1 reverses the fan. stagger moves every other well
   * (odd rank) deeper by that many feet of TVD (negative = shallower). Positive offset = to the right
   * when looking from the landing point toward the toe.
   * Returns {ok, az, assignments:[{index, rank, offset, tvd}], skipped:[index]} */
  function spaceLaterals(wells, refIdx, o) {
    const ref = wells[refIdx];
    if (!ref || ref.d.type !== 'hbh' || ref.targets.length < 2) return { ok: false, msg: 'The reference well needs a horizontal design with at least two targets.' };
    const a = ref.targets[0], b = ref.targets[ref.targets.length - 1];
    const dn = b.n - a.n, de = b.e - a.e;
    if (Math.hypot(dn, de) < 1) return { ok: false, msg: 'The reference lateral has no horizontal direction to space from.' };
    const az = Math.atan2(de, dn), spacing = +o.spacing, dir = o.dir < 0 ? -1 : 1, stagger = +o.stagger || 0;
    if (!(spacing >= 0)) return { ok: false, msg: 'Spacing must be zero or more.' };
    const un = Math.cos(az + Math.PI / 2), ue = Math.sin(az + Math.PI / 2);
    const cross = w => (w.surface.n - ref.surface.n) * un + (w.surface.e - ref.surface.e) * ue;
    const along = w => (w.surface.n - ref.surface.n) * Math.cos(az) + (w.surface.e - ref.surface.e) * Math.sin(az);
    const skipped = [], cand = [];
    wells.forEach((w, i) => { if (i === refIdx || w.d.type === 'hbh') cand.push({ i, c: cross(w), l: along(w) }); else skipped.push(i); });
    cand.sort((x, y) => (Math.abs(x.c - y.c) > 1e-6 ? x.c - y.c : Math.abs(x.l - y.l) > 1e-6 ? x.l - y.l : x.i - y.i));
    const pRef = cand.findIndex(x => x.i === refIdx);
    const assignments = [];
    cand.forEach((x, p) => {
      if (x.i === refIdx) return;
      const rank = p - pRef;
      assignments.push({ index: x.i, rank, offset: rank * spacing * dir, tvd: Math.abs(rank) % 2 ? stagger : 0, n: un * rank * spacing * dir, e: ue * rank * spacing * dir });
    });
    return { ok: true, az: norm360(az / D2R), un, ue, assignments, skipped };
  }

  /* ---- PLSS sections ----
   * plssName('WY060420N0720W0', '18') -> '18 42N/72W' (PLSSID = state, principal meridian, township no.,
   * fraction code, N/S, range no., fraction code, E/W, duplicate). */
  function plssName(id, sec) {
    const m = /^[A-Z]{2}\d{2}(\d{3})(\d)([NS])(\d{3})(\d)([EW])\d$/.exec(String(id || ''));
    if (!m) return String(sec);
    const frac = c => ({ '0': '', '1': '¼', '2': '½', '3': '¾' }[c] || '');
    return parseInt(sec, 10) + ' ' + parseInt(m[1], 10) + frac(m[2]) + m[3] + '/' + parseInt(m[4], 10) + frac(m[5]) + m[6];
  }
  /* ring = [{n,e}...] (closed or not). Returns {d, inside}: d = 0 when the point is inside. */
  function ptRingDist(p, ring) {
    let inside = false, best = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if ((a.e > p.e) !== (b.e > p.e) && p.n < (b.n - a.n) * (p.e - a.e) / (b.e - a.e) + a.n) inside = !inside;
      const abn = b.n - a.n, abe = b.e - a.e, l2 = abn * abn + abe * abe;
      let t = l2 > 0 ? ((p.n - a.n) * abn + (p.e - a.e) * abe) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(p.n - (a.n + t * abn), p.e - (a.e + t * abe)); if (d < best) best = d;
    }
    return { d: inside ? 0 : best, inside };
  }
  function ptInRing(p, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[j], b = ring[i];
      if ((a.e > p.e) !== (b.e > p.e) && p.n < (b.n - a.n) * (p.e - a.e) / (b.e - a.e) + a.n) inside = !inside;
    }
    return inside;
  }
  /* Measured depth spent in each ring. rows = survey rows (md, northing, easting). Each interval between two
   * stations is assigned to the ring that holds its midpoint, so a boundary crossing is good to about one
   * station interval. Returns {foot:[ft per ring], spans:[[ [md0, md1] ...] per ring], none: ft in no ring}. */
  function pathFootage(rings, rows) {
    const foot = rings.map(() => 0), spans = rings.map(() => []); let none = 0, last = -1;
    for (let i = 0; i + 1 < rows.length; i++) {
      const a = rows[i], b = rows[i + 1], len = b.md - a.md; if (!(len > 0)) continue;
      const p = { n: (a.northing + b.northing) / 2, e: (a.easting + b.easting) / 2 };
      let hit = -1;
      if (last >= 0 && ptInRing(p, rings[last])) hit = last;
      else for (let k = 0; k < rings.length; k++) if (ptInRing(p, rings[k])) { hit = k; break; }
      if (hit >= 0) {
        foot[hit] += len; const s = spans[hit], t = s[s.length - 1];
        if (t && Math.abs(t[1] - a.md) < 1e-6) t[1] = b.md; else s.push([a.md, b.md]);
      } else none += len;
      last = hit;
    }
    return { foot, spans, none };
  }
  /* Ring moved inward by d (mitred corners; extra points along an edge are fine). ring = [{n,e}...]. */
  function insetRing(ring, d) {
    const k = ring.length; if (k < 3) return ring.slice();
    let area = 0; for (let i = 0; i < k; i++) { const a = ring[i], b = ring[(i + 1) % k]; area += a.e * b.n - b.e * a.n; }
    const sgn = area >= 0 ? 1 : -1;                       // +1 = counter-clockwise with e as x and n as y
    const nrm = (a, b) => { const de = b.e - a.e, dn = b.n - a.n, l = Math.hypot(de, dn) || 1; return { e: -dn / l * sgn, n: de / l * sgn }; };
    const out = [];
    for (let i = 0; i < k; i++) {
      let p = ring[(i + k - 1) % k], q = ring[i], r = ring[(i + 1) % k], guard = 0;
      while (Math.hypot(q.e - p.e, q.n - p.n) < 1e-9 && guard++ < k) p = ring[((i + k - 1 - guard) % k + k) % k];
      const n1 = nrm(p, q), n2 = nrm(q, r), dot = n1.e * n2.e + n1.n * n2.n, f = d / Math.max(1 + dot, 0.2);
      out.push({ n: q.n + (n1.n + n2.n) * f, e: q.e + (n1.e + n2.e) * f });
    }
    return out;
  }
  /* For each ring: shortest horizontal distance from any of the path points {n,e} to it. Returns
   * [{i, d, crossed}] for rings within dist; crossed = a path point lies inside the ring. */
  function sectionsNear(rings, pts, dist) {
    if (!pts.length) return [];
    let n0 = Infinity, n1 = -Infinity, e0 = Infinity, e1 = -Infinity;
    pts.forEach(p => { n0 = Math.min(n0, p.n); n1 = Math.max(n1, p.n); e0 = Math.min(e0, p.e); e1 = Math.max(e1, p.e); });
    const out = [];
    rings.forEach((ring, i) => {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      ring.forEach(q => { a0 = Math.min(a0, q.n); a1 = Math.max(a1, q.n); b0 = Math.min(b0, q.e); b1 = Math.max(b1, q.e); });
      if (a1 < n0 - dist || a0 > n1 + dist || b1 < e0 - dist || b0 > e1 + dist) return;
      let best = Infinity, crossed = false;
      for (const p of pts) {
        if (p.n < a0 - dist || p.n > a1 + dist || p.e < b0 - dist || p.e > b1 + dist) continue;
        const r = ptRingDist(p, ring); if (r.d < best) best = r.d;
        if (r.inside) { crossed = true; break; }
      }
      if (best <= dist) out.push({ i, d: best, crossed });
    });
    return out;
  }

  /* ---- Survey uncertainty (simplified screening model, NOT the ISCWSA tables) ----
   * Position covariance (N,E,V; ft^2) at every station of a survey from five error sources:
   *   random inclination / azimuth error at each station (independent between stations),
   *   systematic inclination / azimuth bias (the same at every station, so errors add coherently),
   *   depth scale error (fraction of measured depth, along the hole).
   * Position response uses d(tangent)/d(inc) and d(tangent)/d(azi) through minimum curvature with
   * the ratio factor taken as 1. Azimuth sigma is held up at low inclination: sigma_A * sin(I) / max(sin(I), 0.3).
   * Presets are rounded values recalled for typical MWD / gyro tools; they have not been checked against
   * a published tool code, so treat the output as a screening estimate. */
  const ERR_PRESETS = {
    mwd:  { label: 'MWD (typical)',  incRand: 0.10, aziRand: 0.30, incBias: 0.10, aziBias: 0.40, depthScale: 0.0005 },
    gyro: { label: 'Gyro (typical)', incRand: 0.05, aziRand: 0.15, incBias: 0.05, aziBias: 0.10, depthScale: 0.0005 }
  };
  function tanDer(inc, azi) {
    const i = inc * D2R, a = azi * D2R;
    return {
      t: [Math.sin(i) * Math.cos(a), Math.sin(i) * Math.sin(a), Math.cos(i)],       // N, E, V
      dI: [Math.cos(i) * Math.cos(a), Math.cos(i) * Math.sin(a), -Math.sin(i)],     // per radian
      dA: [-Math.sin(i) * Math.sin(a), Math.sin(i) * Math.cos(a), 0]                // per radian
    };
  }
  function errorModel(rows, prm) {
    prm = Object.assign({}, ERR_PRESETS.mwd, prm || {});
    const n = rows.length, td = rows.map(r => tanDer(r.inc, r.azi));
    const aziGain = rows.map(r => { const s = Math.sin(r.inc * D2R); return s / Math.max(s, 0.3); });
    const rI = prm.incRand * D2R, rA = prm.aziRand * D2R, bI = prm.incBias * D2R, bA = prm.aziBias * D2R;
    const add = (C, v, s) => { C[0] += s * v[0] * v[0]; C[1] += s * v[0] * v[1]; C[2] += s * v[0] * v[2]; C[3] += s * v[1] * v[1]; C[4] += s * v[1] * v[2]; C[5] += s * v[2] * v[2]; };
    const sysI = [0, 0, 0], sysA = [0, 0, 0], sysD = [0, 0, 0];
    const full = [0, 0, 0, 0, 0, 0];          // random contributions of stations already passed (complete)
    const out = [];
    for (let k = 0; k < n; k++) {
      const dB = k > 0 ? rows[k].md - rows[k - 1].md : 0, dA = k + 1 < n ? rows[k + 1].md - rows[k].md : 0;
      if (k > 0) {
        for (let c = 0; c < 3; c++) {
          sysI[c] += dB / 2 * (td[k - 1].dI[c] + td[k].dI[c]);
          sysA[c] += dB / 2 * (td[k - 1].dA[c] * aziGain[k - 1] + td[k].dA[c] * aziGain[k]);
          sysD[c] += dB / 2 * (td[k - 1].t[c] + td[k].t[c]);
        }
      }
      const C = full.slice();
      // station k itself: only the segment before it has been integrated so far
      add(C, td[k].dI.map(x => x * dB / 2), rI * rI);
      add(C, td[k].dA.map(x => x * aziGain[k] * dB / 2), rA * rA);
      add(C, sysI, bI * bI); add(C, sysA, bA * bA); add(C, sysD, prm.depthScale * prm.depthScale);
      out.push(C);
      // station k is now complete for every later station
      add(full, td[k].dI.map(x => x * (dB + dA) / 2), rI * rI);
      add(full, td[k].dA.map(x => x * aziGain[k] * (dB + dA) / 2), rA * rA);
    }
    return out;     // [cNN, cNE, cNV, cEE, cEV, cVV] per station
  }
  const covQuad = (C, u) => Math.max(0, C[0] * u[0] * u[0] + C[3] * u[1] * u[1] + C[5] * u[2] * u[2] + 2 * (C[1] * u[0] * u[1] + C[2] * u[0] * u[2] + C[4] * u[1] * u[2]));
  /* 1-sigma radius of the position error in direction u (unit N,E,V). */
  function sigmaAlong(C, u) { return Math.sqrt(covQuad(C, u)); }

  /* Separation factor along the line of closest approach, sampled like separation().
   * planCov / offCov = errorModel() output for plan / off. SF = d / (k * sqrt(u'(Cp + Co)u)), k = 2.79
   * (the usual "2.79 sigma" ellipse-edge convention). Adds sf, sigma (1-sigma combined ft), u to each row. */
  function separationSF(plan, off, planCov, offCov, ps, os, k) {
    k = k > 0 ? k : 2.79;
    const res = separation(plan, off, ps, os);
    const mds = off.map(r => r.md);
    res.forEach(r => {
      // offset position and covariance at the closest point
      let j = 0; { let lo = 0, hi = mds.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (mds[m] < r.offMd) lo = m + 1; else hi = m; } j = lo; }
      const j0 = Math.max(0, j - 1), a = off[j0], b = off[Math.min(off.length - 1, j)];
      const t = b.md > a.md ? clamp((r.offMd - a.md) / (b.md - a.md), 0, 1) : 0;
      const op = [a.northing + t * (b.northing - a.northing), a.easting + t * (b.easting - a.easting), a.tvdss + t * (b.tvdss - a.tvdss)];
      const pp = [plan[r.i].northing, plan[r.i].easting, plan[r.i].tvdss];
      let u = [op[0] - pp[0], op[1] - pp[1], op[2] - pp[2]]; const L = Math.hypot(u[0], u[1], u[2]);
      u = L > 1e-9 ? u.map(x => x / L) : [0, 0, 1];
      const Cp = planCov[r.i], Co = offCov[t < 0.5 ? j0 : Math.min(off.length - 1, j)];
      const C = Cp.map((x, q) => x + Co[q]);
      r.sigma = sigmaAlong(C, u); r.u = u;
      r.sf = r.sigma > 1e-9 ? r.d / (k * r.sigma) : Infinity;
    });
    return res;
  }

  /* ---- Actual (as-drilled) surveys: import, tie-in, comparison with the plan ---- */
  /* Reads MD / Inc / Azi from pasted or file text. If a header line names the columns (md|measured, inc|incl|inclination,
   * azi|azim|azimuth) those columns are used, otherwise the first three numbers on each line. Comma, tab, semicolon or
   * spaces. Rows are sorted by MD; repeated MDs are dropped. Returns {rows, skipped, byHeader}. */
  /* Formation tops pasted from a spreadsheet (tab separated) or typed (commas, semicolons or spaces): one top per line,
   * a name and a TVD, optionally dip and dip direction. A header row (no numbers) names the columns: TVD / depth, subsea /
   * SS (converted with kb: TVD = KB elevation - subsea, subsea positive above sea level), dip, dir / azimuth, and the name
   * (formation, top, name...). Without a header the text cell is the name and the numbers are TVD, dip, direction in order.
   * Returns {tops: [{name, tvd, dip?, azi?}] sorted by TVD, skipped: [lines not understood], subsea: bool}. */
  function parseTopsText(text, kb) {
    const lines = String(text || '').split(/\r?\n/).filter(l => l.trim());
    const num = x => { const t = String(x).trim().replace(/^\+/, ''); if (!/^-?[\d,]*\.?\d+$/.test(t)) return NaN; return parseFloat(t.replace(/,(?=\d{3}(\D|$))/g, '')); };
    const split = l => {
      if (/\t/.test(l)) return l.split('\t').map(x => x.trim().replace(/^"|"$/g, ''));
      if (/[;]/.test(l) || /,\s*\D/.test(l) || /\D\s*,/.test(l)) return l.split(/[;,]/).map(x => x.trim().replace(/^"|"$/g, ''));
      // spaces only: the trailing numbers are the values, everything before them the name ("Base of Coal 1079 -1.2")
      const w = l.trim().split(/\s+/); let k = w.length; while (k > 0 && isFinite(num(w[k - 1]))) k--;
      return k === 0 ? w : [w.slice(0, k).join(' ')].concat(w.slice(k));
    };
    let col = null, subsea = false; const tops = [], skipped = [];
    for (const l of lines) {
      const c = split(l), isNum = c.map(x => x !== '' && isFinite(num(x)));
      if (!isNum.some(Boolean)) {                              // a header row (or a title line): read column names if any match
        const m = {}; c.forEach((h, i) => {
          const t = h.toLowerCase();
          if (/\b(ss|sstvd|tvdss)\b|sub\s*-?\s*sea/.test(t)) { if (m.tvd === undefined || !m.ss) { m.tvd = i; m.ss = true; } }
          else if (/tvd|depth/.test(t)) { if (m.tvd === undefined) m.tvd = i; }
          else if (/dir|az/.test(t)) { if (m.azi === undefined) m.azi = i; }
          else if (/dip/.test(t)) { if (m.dip === undefined) m.dip = i; }
          else if (/name|formation|fm|top|horizon|zone|marker/.test(t)) { if (m.name === undefined) m.name = i; }
        });
        if (m.tvd !== undefined) { if (m.name === undefined) m.name = c.findIndex((_, i) => i !== m.tvd && i !== m.dip && i !== m.azi); col = m; subsea = !!m.ss; }
        else if (tops.length) skipped.push(l);
        continue;
      }
      let name, v, dip, azi;
      if (col) { name = c[col.name]; v = num(c[col.tvd]); if (col.dip !== undefined) dip = num(c[col.dip]); if (col.azi !== undefined) azi = num(c[col.azi]); }
      else { const ni = isNum.indexOf(false); name = ni >= 0 ? c[ni] : ''; const ns = c.filter((x, i) => isNum[i]).map(num); [v, dip, azi] = ns; }
      name = String(name || '').trim();
      if (!name || !isFinite(v)) { skipped.push(l); continue; }
      const tvd = col && col.ss ? (isFinite(kb) ? kb - v : NaN) : v;
      if (!isFinite(tvd)) { skipped.push(l); continue; }
      const t = { name, tvd: Math.round(tvd * 100) / 100 };
      if (isFinite(dip)) t.dip = dip; if (isFinite(azi)) t.azi = azi;
      tops.push(t);
    }
    tops.sort((a, b) => a.tvd - b.tvd);
    return { tops, skipped, subsea };
  }
  function parseActualText(text) {
    const lines = String(text || '').split(/\r?\n/);
    const split = l => (/\t/.test(l) ? l.replace(/(\d),(?=\d{3}(\D|$))/g, '$1').trim().split(/\t/) : /[,;]/.test(l) ? l.trim().split(/[,;]/) : l.trim().split(/\s+/)).map(x => x.trim().replace(/^"|"$/g, '')).filter(x => x !== '');
    let col = null, byHeader = false, tv = -1;
    for (const l of lines) {
      // units in brackets are dropped, also when space-separated text splits them into a word of their own ("Depth (usft)")
      const t = split(l).filter(x => !/^[([].*[)\]]$/.test(x)); if (t.length < 3 || t.some(x => isFinite(+x))) continue;
      const f = (re) => t.findIndex(x => re.test(x.replace(/[([].*?[)\]]/g, '').replace(/[^a-z]/gi, '').toLowerCase()));
      const m = f(/^(md|measureddepth|measured|mdft|depth)$/), i = f(/^(inc|incl|inclination|incdeg|inclinationdeg)$/), a = f(/^(azi|azim|azimuth|azideg|azimuthdeg)$/);
      if (m >= 0 && i >= 0 && a >= 0) { col = [m, i, a]; tv = f(/^(tvd|tvdft|tvdusft|truevertdepth|trueverticaldepth)$/); byHeader = true; break; }
    }
    col = col || [0, 1, 2];
    const rows = []; let skipped = 0;
    lines.forEach(l => {
      if (!l.trim()) return;
      const t = split(l), v = col.map(c => parseFloat(t[c]));
      if (t.length > Math.max(...col) && v.every(isFinite) && v[1] >= 0 && v[1] <= 180) {
        const r = { md: v[0], inc: v[1], azi: norm360(v[2]) }, z = tv >= 0 ? parseFloat(t[tv]) : NaN;
        if (isFinite(z)) r.tvd = z;              // TVD as filed by the survey company, kept to check ours against (tvdCheck)
        if (!byHeader) Object.defineProperty(r, '_t', { value: t });   // raw words, for guessing the TVD column below
        rows.push(r);
      } else skipped++;
    });
    rows.sort((x, y) => x.md - y.md);
    const out = rows.filter((r, k) => k === 0 || r.md - rows[k - 1].md > 1e-6);
    // No header: the 4th column is nearly always TVD, but some companies put DLS there and TVD 5th. Take the first of the two
    // whose values look like TVD: never below MD, and between most neighbouring stations rising as the inclinations say.
    if (!byHeader && out.length) {
      const sv = out.length > 1 ? computeSurvey(out, { n0: 0, e0: 0, kb: 0, vsAzi: 0 }) : null;
      for (const c of [3, 4]) {
        const z = out.map(r => parseFloat(r._t[c]));
        if (!z.every((x, k) => isFinite(x) && x >= -1 && x <= out[k].md + 1 && (out[k].md < 300 || x > 0.2 * out[k].md))) continue;
        if (sv) { let ok = 0; for (let k = 1; k < out.length; k++) if (Math.abs((z[k] - z[k - 1]) - (sv[k].tvd - sv[k - 1].tvd)) <= 0.5 + 0.01 * (out[k].md - out[k - 1].md)) ok++;
          if (ok < 0.8 * (out.length - 1)) continue; }
        out.forEach((r, k) => { r.tvd = z[k]; }); tv = c; break;
      }
    }
    return { rows: out, skipped: byHeader ? Math.max(0, skipped - 1) : skipped, dropped: rows.length - out.length, byHeader, hasTvd: tv >= 0 };
  }

  /* Compares the TVD filed with a survey (rows[i].tvd, where given) with our own minimum-curvature TVD (sv[i].tvd, same order).
   * An offset that appears between two stations means a station above is missing, mistyped or has since been revised.
   * Returns null when no station has a filed TVD, else {n, max, first, good}: max = largest difference; first = first station
   * off by more than tol ft (null if none); good = deepest station above first that agreed within tol / 5 ft. diff = ours - filed. */
  function tvdCheck(rows, sv, tol) {
    tol = tol > 0 ? tol : 1;
    let n = 0, max = null, first = null, good = null;
    rows.forEach((r, i) => {
      if (typeof r.tvd !== 'number' || !isFinite(r.tvd) || !sv[i]) return;
      const d = { md: r.md, diff: sv[i].tvd - r.tvd }; n++;
      if (!max || Math.abs(d.diff) > Math.abs(max.diff)) max = d;
      if (!first) { if (Math.abs(d.diff) > tol) first = d; else if (Math.abs(d.diff) <= tol / 5) good = d; }
    });
    return n ? { n, max, first, good: first ? good : null } : null;
  }

  /* Fits manual sections (holds, and constant-DLS curves to a target inc/azi) to a planned survey such as a COMPASS export, so a
   * well can be started from it. rows: [{md, inc, azi}] with grid azimuths, starting vertical. A hold is a run of stations
   * within tol degrees of one direction; a curve is the longest run that one constant-DLS arc reproduces within tol degrees.
   * Returns {sections, maxErr (ft, largest 3-D gap between the fitted path and the survey's own stations), endErr} or {err}. */
  function surveyToSections(rows, tol) {
    tol = tol > 0 ? tol : 0.1;
    const st = rows.map(r => ({ md: r.md, inc: r.inc, azi: norm360(r.azi) }));
    if (st.length < 2) return { err: 'The survey needs at least two stations.' };
    if (st[0].md > 0.01) st.unshift({ md: 0, inc: 0, azi: 0 });
    if (st[0].inc > 1) return { err: 'The survey starts at ' + st[0].inc.toFixed(1) + '° inclination (MD ' + st[0].md + '). Only surveys that start vertical from the surface can be fitted.' };
    const V = st.map(r => dirVec(r.inc, r.azi)), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const ang = (a, b) => Math.acos(clamp(dot(a, b), -1, 1)) * R2D;
    const slerp = (a, b, f) => { const be = Math.acos(clamp(dot(a, b), -1, 1)), sb = Math.sin(be); if (sb < 1e-12) return a; const w1 = Math.sin((1 - f) * be) / sb, w2 = Math.sin(f * be) / sb; return [w1 * a[0] + w2 * b[0], w1 * a[1] + w2 * b[1], w1 * a[2] + w2 * b[2]]; };
    const r4 = x => +x.toFixed(4), sections = []; let i = 0, cur = V[0];
    while (i < st.length - 1) {
      const len1 = st[i + 1].md - st[i].md;
      if (ang(cur, V[i + 1]) < tol || ang(cur, V[i + 1]) / len1 * 100 < 0.05) {                      // hold
        let j = i + 1; while (j + 1 < st.length && ang(cur, V[j + 1]) < tol) j++;
        const ia = vecIncAzi(cur, st[i].azi);
        sections.push({ type: 'hold', len: r4(st[j].md - st[i].md), name: 'Hold', _inc: ia.inc });
        i = j; continue;
      }
      let e = i + 1;
      for (let k = i + 2; k < st.length; k++) {
        if (ang(V[i], V[k]) > 175) break;
        let ok = true;
        for (let m = i + 1; m < k && ok; m++) ok = ang(slerp(cur, V[k], (st[m].md - st[i].md) / (st[k].md - st[i].md)), V[m]) < tol;
        if (!ok) break; e = k;
      }
      const be = ang(cur, V[e]), ia = vecIncAzi(V[e], st[e].azi);
      sections.push({ type: 'curve', dls: r4(be / (st[e].md - st[i].md) * 100), inc: r4(ia.inc), azi: r4(ia.azi), name: 'Curve' });
      cur = V[e]; i = e;
    }
    sections.forEach((sc, k) => {
      if (sc.type === 'hold') { sc.name = k === 0 && sc._inc < 1 ? 'Vertical' : (sc._inc >= 80 && k === sections.length - 1 ? 'Lateral' : 'Hold'); }
      else sc.name = k === 0 || (sections[k - 1].type === 'hold' && sections[k - 1].name === 'Vertical') ? 'Build' : 'Curve';
      delete sc._inc;
    });
    const raw = computeSurvey(st, { n0: 0, e0: 0, kb: 0, vsAzi: 0 }), fit = computeSurvey(buildStations(sections, 10), { n0: 0, e0: 0, kb: 0, vsAzi: 0 });
    let maxErr = 0;
    raw.forEach(r => { const q = planAtMd(fit, r.md); maxErr = Math.max(maxErr, Math.hypot(r.n - q.n, r.e - q.e, r.tvd - q.tvd)); });
    const a = raw[raw.length - 1], b = fit[fit.length - 1];
    return { sections, maxErr, endErr: Math.hypot(a.n - b.n, a.e - b.e, a.tvd - b.tvd), stations: st.length, endMd: b.md, rawEndMd: a.md };
  }
  /* Survey for an actual well. tie = {n, e, tvd} offsets (ft from the surface location) of its FIRST station, which
   * lets a partial survey start part-way down the hole; azimuths must already be grid. */
  function actualSurvey(rows, o) {
    o = o || {}; const tie = o.tie || { n: 0, e: 0, tvd: 0 };
    const sv = computeSurvey(rows.map(r => ({ md: r.md, inc: r.inc, azi: r.azi })), { n0: (o.n0 || 0) + tie.n, e0: (o.e0 || 0) + tie.e, kb: (o.kb || 0) - tie.tvd, vsAzi: 0 });
    const vA = (o.vsAzi || 0) * D2R;
    sv.forEach(r => { r.n += tie.n; r.e += tie.e; r.tvd += tie.tvd; r.vs = r.n * Math.cos(vA) + r.e * Math.sin(vA); r.cd = Math.hypot(r.n, r.e); r.ca = norm360(Math.atan2(r.e, r.n) * R2D); });
    return sv;
  }
  /* Plan station at a measured depth, interpolated between neighbours (angles the short way round). */
  function planAtMd(plan, md) {
    let lo = 0, hi = plan.length - 1;
    if (md <= plan[0].md) return Object.assign({}, plan[0]); if (md >= plan[hi].md) return Object.assign({}, plan[hi]);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (plan[m].md <= md) lo = m; else hi = m; }
    const a = plan[lo], b = plan[hi], t = (md - a.md) / (b.md - a.md), L = k => a[k] + t * (b[k] - a[k]);
    let da = b.azi - a.azi; if (da > 180) da -= 360; if (da < -180) da += 360;
    return { md, inc: L('inc'), azi: norm360(a.azi + t * da), tvd: L('tvd'), tvdss: L('tvdss'), n: L('n'), e: L('e'), vs: L('vs'), northing: L('northing'), easting: L('easting') };
  }
  /* How far each actual station is from the plan, measured at the closest point on the plan path:
   * dist (3-D), right (+) / left (-) of the plan heading, high (+) / low (-) of the plan inclination, and the plan
   * MD at that closest point. Both surveys need northing / easting / tvdss. */
  function planVsActual(actual, plan) {
    const sp = separation(actual, plan, 1, 1);
    return sp.map(s => {
      const a = actual[s.i], p = planAtMd(plan, s.offMd), i = p.inc * D2R, az = p.azi * D2R;
      const d = [a.northing - p.northing, a.easting - p.easting, a.tvdss - p.tvdss];                  // N, E, down
      const e1 = [Math.cos(i) * Math.cos(az), Math.cos(i) * Math.sin(az), -Math.sin(i)], e2 = [-Math.sin(az), Math.cos(az), 0];
      const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      return { i: s.i, md: a.md, dist: s.d, planMd: s.offMd, high: dot(d, e1), right: dot(d, e2), along: a.md - s.offMd };
    });
  }

  /* ---- Wall plot helpers ---- */
  /* Distances from point p {n,e} to the ring boundary straight north, south, east and west (null when the ray misses). */
  function ringFootage(ring, p) {
    const out = { n: null, s: null, e: null, w: null };
    const upd = (k, d) => { if (d >= -1e-9 && (out[k] === null || d < out[k])) out[k] = Math.max(0, d); };
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      // vertical line e = p.e crosses the segment? (north / south)
      if ((a.e - p.e) * (b.e - p.e) <= 0 && a.e !== b.e) { const t = (p.e - a.e) / (b.e - a.e), n = a.n + t * (b.n - a.n); if (n >= p.n) upd('n', n - p.n); if (n <= p.n) upd('s', p.n - n); }
      if ((a.n - p.n) * (b.n - p.n) <= 0 && a.n !== b.n) { const t = (p.n - a.n) / (b.n - a.n), e = a.e + t * (b.e - a.e); if (e >= p.e) upd('e', e - p.e); if (e <= p.e) upd('w', p.e - e); }
    }
    return out;
  }
  /* MD at which the path first reaches each formation top: tops [{name, tvd}], survey rows with md/tvd. Tops the
   * path never reaches get md null. Sorted by TVD. */
  /* TVD of a (possibly dipping) top at grid point (n, e). tvd is the depth at the reference point (the surface location);
   * dip (deg) goes down toward the dip direction azi (grid azimuth). No dip: a flat surface. */
  function topTvdAt(t, n, e, ref) {
    const dip = parseFloat(t.dip);
    if (!ref || !isFinite(dip) || dip === 0) return t.tvd;
    const az = (isFinite(parseFloat(t.azi)) ? parseFloat(t.azi) : 0) * D2R;
    return t.tvd + Math.tan(dip * D2R) * ((n - ref.n) * Math.cos(az) + (e - ref.e) * Math.sin(az));
  }
  /* Tops with a blank dip or dip direction take the first value entered on any top of the well (dip and direction separately),
   * so entering them once covers the rest. Returns copies; the stored tops are not changed. */
  function resolveTops(tops) {
    const first = k => { const t = (tops || []).find(x => x[k] !== undefined && x[k] !== null && x[k] !== '' && isFinite(parseFloat(x[k]))); return t ? parseFloat(t[k]) : undefined; };
    const dip = first('dip'), azi = first('azi'), has = (t, k) => t[k] !== undefined && t[k] !== null && t[k] !== '' && isFinite(parseFloat(t[k]));
    return (tops || []).map(t => { const o = Object.assign({}, t); if (!has(t, 'dip') && dip !== undefined) o.dip = dip; if (!has(t, 'azi') && azi !== undefined) o.azi = azi; return o; });
  }
  /* Where each top meets the wellbore: first point of the path at or below the surface. Returns name, tvd (path TVD there),
   * tvd0 (surface depth at the reference point), md (null if never reached), dip, azi; sorted by tvd. */
  function formationMds(tops, survey, ref) {
    return tops.filter(t => isFinite(t.tvd)).map(t => {
      const f = r => r.tvd - topTvdAt(t, r.northing, r.easting, ref);
      let md = null, tvd = t.tvd;
      if (f(survey[0]) >= 0) { md = survey[0].md; tvd = survey[0].tvd; }
      else for (let i = 1; i < survey.length; i++) {
        const fa = f(survey[i - 1]), fb = f(survey[i]);
        if (fb >= 0) { const k = fb > fa ? -fa / (fb - fa) : 1, a = survey[i - 1], b = survey[i]; md = a.md + k * (b.md - a.md); tvd = a.tvd + k * (b.tvd - a.tvd); break; }
      }
      return { name: t.name, tvd, tvd0: t.tvd, md, dip: parseFloat(t.dip) || 0, azi: parseFloat(t.azi) || 0, top: t };
    }).sort((a, b) => a.tvd - b.tvd);
  }
  /* Share of a survey inside one formation zone: between the top named `zone` and the next deeper top (open below when it
   * is the deepest). Dipping tops are evaluated at every point. Only the MD range [lo, hi] counts (default: all).
   * Returns { above, inside, below, total } in feet of measured depth, or null when the zone or survey is unusable. */
  function inZone(survey, tops, ref, zone, lo, hi) {
    const ts = tops.filter(t => isFinite(t.tvd)).sort((a, b) => a.tvd - b.tvd), i = ts.findIndex(t => t.name === zone);
    if (i < 0 || !survey || survey.length < 2) return null;
    const up = ts[i], dn = ts[i + 1] || null, out = { above: 0, inside: 0, below: 0, total: 0 };
    const L = (x, y, k) => x + k * (y - x);
    const g = (t, a, b, k) => L(a.tvd, b.tvd, k) - topTvdAt(t, L(a.northing, b.northing, k), L(a.easting, b.easting, k), ref);   // linear in k: >= 0 once at or below the top
    const lo0 = lo == null ? -Infinity : lo, hi0 = hi == null ? Infinity : hi;
    for (let j = 1; j < survey.length; j++) {
      const a = survey[j - 1], b = survey[j], len = b.md - a.md; if (!(len > 0)) continue;
      const ks = [0, 1];                                            // split where the path crosses either top
      [up, dn].forEach(t => { if (!t) return; const g0 = g(t, a, b, 0), g1 = g(t, a, b, 1); if (g0 * g1 < 0) ks.push(g0 / (g0 - g1)); });
      ks.sort((x, y) => x - y);
      for (let q = 1; q < ks.length; q++) {
        const m0 = a.md + ks[q - 1] * len, m1 = a.md + ks[q] * len, ov = Math.min(m1, hi0) - Math.max(m0, lo0); if (ov <= 0) continue;
        const km = (ks[q - 1] + ks[q]) / 2;
        out[g(up, a, b, km) < 0 ? 'above' : dn && g(dn, a, b, km) >= 0 ? 'below' : 'inside'] += ov; out.total += ov;
      }
    }
    return out;
  }

  /* Carry the last two actual stations forward at their own build and turn rates (per foot of MD), `len` ft in `step` ft
   * stations. rows: actual survey rows (md, inc, azi, n, e, tvd, tvdss, northing, easting). Returns { br, tr, rows } with
   * br / tr in deg per 100 ft; rows are the projected stations after the last one, in the same shape as the survey. */
  function projectAhead(rows, len, step, vsAzi) {
    if (!rows || rows.length < 2 || !(len > 0)) return null;
    const a = rows[rows.length - 2], b = rows[rows.length - 1], dmd = b.md - a.md; if (!(dmd > 1e-9)) return null;
    let da = b.azi - a.azi; if (da > 180) da -= 360; if (da < -180) da += 360;
    const bpf = (b.inc - a.inc) / dmd, tpf = (b.inc < 0.5 && a.inc < 0.5) ? 0 : da / dmd;
    const st = [{ md: b.md, inc: b.inc, azi: b.azi }], h = step > 0 ? step : 30, nst = Math.max(1, Math.ceil(len / h - 1e-9));
    for (let k = 1; k <= nst; k++) { const d = Math.min(k * h, len); st.push({ md: b.md + d, inc: clamp(b.inc + bpf * d, 0, 180), azi: norm360(b.azi + tpf * d) }); }
    const vA = (vsAzi || 0) * D2R;
    const out = computeSurvey(st, { n0: b.northing - b.n, e0: b.easting - b.e }).slice(1);
    out.forEach(r => { r.n += b.n; r.e += b.e; r.tvd += b.tvd; r.tvdss += b.tvdss; r.northing += b.n; r.easting += b.e;
      r.vs = r.n * Math.cos(vA) + r.e * Math.sin(vA); r.cd = Math.hypot(r.n, r.e); r.ca = norm360(Math.atan2(r.e, r.n) * R2D); });
    return { br: bpf * 100, tr: tpf * 100, rows: out };
  }
  /* Constant-curvature arc from station `from` (inc, azi, tvd, northing, easting) that meets the plan `dist` ft of plan MD
   * further along than the plan point closest to it. Returns { dls, tf (deg from the high side, -180..180), arc (ft of hole),
   * inc, azi (direction on arrival), target (plan station), plan (plan direction there) }, or { error }. */
  function rejoinPlan(from, plan, planMd, dist) {
    const tg = planAtMd(plan, planMd + dist), i0 = from.inc * D2R, a0 = from.azi * D2R;
    const t0 = [Math.sin(i0) * Math.cos(a0), Math.sin(i0) * Math.sin(a0), Math.cos(i0)];
    const c = [tg.northing - from.northing, tg.easting - from.easting, tg.tvd - from.tvd], C = Math.hypot(c[0], c[1], c[2]);
    if (C < 1e-6) return { error: 'The bit is already at that plan point.' };
    const u = c.map(x => x / C), dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], cp = clamp(dot(t0, u), -1, 1), phi = Math.acos(cp);
    if (phi > 85 * D2R) return { error: 'That plan point is behind or beside the bit; use a longer distance.' };
    const arc = phi < 1e-9 ? C : C * phi / Math.sin(phi), dls = phi < 1e-9 ? 0 : 2 * phi * R2D / arc * 100;
    const t1 = u.map((x, i) => 2 * cp * x - t0[i]);
    const n = u.map((x, i) => x - cp * t0[i]), nl = Math.hypot(n[0], n[1], n[2]);
    const e1 = [Math.cos(i0) * Math.cos(a0), Math.cos(i0) * Math.sin(a0), -Math.sin(i0)], e2 = [-Math.sin(a0), Math.cos(a0), 0];
    const tf = nl < 1e-12 ? 0 : Math.atan2(dot(n, e2), dot(n, e1)) * R2D;
    return { dls, tf, arc, inc: Math.acos(clamp(t1[2], -1, 1)) * R2D, azi: norm360(Math.atan2(t1[1], t1[0]) * R2D), target: tg, plan: { inc: tg.inc, azi: tg.azi } };
  }

  /* JSON.stringify with indent, but arrays of plain numbers (log curves, survey columns) stay on one line so a saved well
   * is a few hundred lines and diffs stay readable. Parses back to exactly the same value. */
  function compactJson(v) {
    const s = JSON.stringify(v, null, 2), num = '(?:-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?|null)';
    return s.replace(new RegExp('\\[\\s*(' + num + '(?:,\\s*' + num + ')*)\\s*\\]', 'g'), (m, body) => '[' + body.replace(/,\s*/g, ', ') + ']');
  }

  /* CSV of an actual survey against the plan: one line per station (rows from actualSurvey, dev from planVsActual). */
  function actualCsv(rows, dev) {
    const f = (v, d) => isFinite(v) ? (+v).toFixed(d) : '', L = ['MD_ft,Inc_deg,Azi_deg,TVD_ft,TVDSS_ft,VS_ft,DLS_deg_per_100ft,Northing_ft,Easting_ft,Dist_to_plan_ft,Right_ft,High_ft,Plan_MD_ft'];
    rows.forEach((r, i) => { const d = dev && dev[i] || {};
      L.push([f(r.md, 2), f(r.inc, 2), f(r.azi, 2), f(r.tvd, 2), f(r.tvdss, 2), f(r.vs, 2), f(r.dls, 2), f(r.northing, 2), f(r.easting, 2), f(d.dist, 2), f(d.right, 2), f(d.high, 2), f(d.planMd, 2)].join(',')); });
    return L.join('\n') + '\n';
  }

  /* Toolface (deg) of the curve from (inc1, azi1) to (inc2, azi2). From (near) vertical it is the target azimuth, 0..360;
   * otherwise -180..180 from the high side. */
  function toolFace(i1, a1, i2, a2) {
    if (i1 < 0.01) return norm360(a2);
    const I1 = i1 * D2R, I2 = i2 * D2R, dA = (a2 - a1) * D2R;
    const num = Math.sin(I2) * Math.sin(dA), den = Math.sin(I2) * Math.cos(I1) * Math.cos(dA) - Math.cos(I2) * Math.sin(I1);
    return Math.atan2(num, den) * R2D;
  }
  /* Rows of the wall plot "section details" table: the surface row, then the end of each design section, with dogleg,
   * toolface, vertical section and a note on the section that starts there. ends[i] = end row of sections[i] (or null). */
  function wallSectionRows(sections, ends, first) {
    const rows = [Object.assign({ dls: 0, tf: 0, note: '' }, first)];
    let prev = first;
    sections.forEach((sc, i) => {
      const e = ends[i]; if (!e) return;
      const curve = sc.type === 'curve';
      rows.push(Object.assign({}, e, { dls: curve ? sc.dls : 0, tf: curve ? toolFace(prev.inc, prev.azi, e.inc, e.azi) : 0, note: '', _sec: i }));
      prev = e;
    });
    for (let k = 1; k < rows.length; k++) {
      const r = rows[k], nx = rows[k + 1], sc = sections[nx ? nx._sec : -1];
      if (!nx) { r.note = 'TD at ' + r.md.toFixed(1); continue; }
      if (sc.type === 'hold') r.note = 'Start ' + (nx.md - r.md).toFixed(1) + ' hold at ' + r.md.toFixed(1) + ' MD';
      else if (r.inc < 0.5) r.note = 'Start Build ' + sc.dls.toFixed(2);
      else if (Math.abs(((nx.azi - r.azi + 540) % 360) - 180) < 0.01) r.note = 'Start ' + (nx.inc > r.inc ? 'Build ' : 'Drop ') + sc.dls.toFixed(2);
      else r.note = 'Start DLS ' + sc.dls.toFixed(2) + ' TFO ' + nx.tf.toFixed(2);
    }
    return rows;
  }


  /* ---- well logs (LAS 2.0 / 3.0) ---- */
  function parseLAS(text) {
    const lines = String(text).replace(/\r/g, '').split('\n');
    const out = { ok: false, error: '', version: '', wrap: false, nullVal: -999.25, well: '', depthUnit: '', toFeet: 1, curves: [], depth: [], cols: [] };
    let sec = '', dataLines = [], curves = [];
    const hdr = ln => { const m = /^\s*([^.:]+?)\s*\.(\S*)\s*(.*?)\s*:(.*)$/.exec(ln); return m ? { mnem: m[1].trim(), unit: m[2].trim(), val: m[3].trim(), desc: m[4].trim() } : null; };
    for (const raw of lines) {
      const ln = raw.trim(); if (!ln || ln[0] === '#') continue;
      if (ln[0] === '~') {
        const nm = ln.slice(1).trim().toLowerCase();
        sec = /^log_def|^c/.test(nm) ? 'C' : /^log_data|^a/.test(nm) ? 'A' : /^v/.test(nm) ? 'V' : /^w|^well/.test(nm) ? 'W' : 'X';
        continue;
      }
      if (sec === 'A') { dataLines.push(ln); continue; }
      const h = hdr(ln); if (!h) continue;
      const k = h.mnem.toUpperCase();
      if (sec === 'V') { if (k === 'VERS') out.version = h.val; if (k === 'WRAP') out.wrap = /^y/i.test(h.val); }
      else if (sec === 'W') { if (k === 'NULL') { const v = parseFloat(h.val); if (isFinite(v)) out.nullVal = v; } if (k === 'WELL') out.well = h.val; if (k === 'STRT' && !out.depthUnit) out.depthUnit = h.unit; }
      else if (sec === 'C') curves.push({ mnem: h.mnem, unit: h.unit, desc: h.desc });
    }
    if (!curves.length) { out.error = 'No curve information (~C section) found. Is this a LAS file?'; return out; }
    if (!dataLines.length) { out.error = 'No data (~A section) found.'; return out; }
    const nc = curves.length, tok = dataLines.join(' ').split(/[\s,]+/).filter(Boolean);
    const n = Math.floor(tok.length / nc);
    if (n < 2) { out.error = 'Fewer than two data rows found.'; return out; }
    const cols = curves.map(() => new Array(n));
    for (let i = 0; i < n; i++) for (let j = 0; j < nc; j++) {
      const v = parseFloat(tok[i * nc + j]);
      cols[j][i] = isFinite(v) && Math.abs(v - out.nullVal) > 1e-6 ? v : null;
    }
    const du = (curves[0].unit || out.depthUnit || '').toLowerCase();
    if (/^(m|meter|meters|metre|metres)$/.test(du)) out.toFeet = 3.280839895;
    out.depthUnit = out.toFeet === 1 ? 'ft' : 'm';
    const idx = []; for (let i = 0; i < n; i++) if (cols[0][i] !== null) idx.push(i);
    if (idx.length < 2) { out.error = 'The depth column is empty.'; return out; }
    if (cols[0][idx[0]] > cols[0][idx[idx.length - 1]]) idx.reverse();
    out.depth = idx.map(i => cols[0][i] * out.toFeet);
    out.curves = curves.slice(1);
    out.cols = cols.slice(1).map(c => idx.map(i => c[i]));
    out.ok = true; return out;
  }
  /* Log CSV, one table or several stacked one below another (vendor exports repeat "Title / name / blank / Measured Depth, curve"
   * for each log). A header row is one whose first cell mentions depth or MD and whose other cells are names; the numeric rows under
   * it belong to it until the next non-numeric row. Each curve keeps its own depths (curves[i].depth), since blocks are sampled
   * differently. A one-line title just above a header (the "Gamma Ray" under "Title") becomes the curve description.
   * Returns the parseLAS shape plus per-curve depth; out.depth is every depth in the file, for the summary line. */
  function parseLogCSV(text) {
    const out = { ok: false, error: '', well: '', depthUnit: 'ft', toFeet: 1, curves: [], depth: [], cols: [] };
    const split = ln => { const r = []; let cur = '', q = false;
      for (let i = 0; i < ln.length; i++) { const ch = ln[i];
        if (q) { if (ch === '"' && ln[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true; else if (ch === ',' || ch === '\t' || ch === ';') { r.push(cur.trim()); cur = ''; } else cur += ch; }
      r.push(cur.trim()); while (r.length && r[r.length - 1] === '') r.pop(); return r; };
    const rows = String(text).replace(/^﻿/, '').replace(/\r/g, '').split('\n').map(split);
    const num = s => s !== '' && isFinite(+s.replace(/,/g, ''));
    const unitOf = s => { const m = /[([]\s*([^)\]]+?)\s*[)\]]\s*$/.exec(s); return m ? m[1] : ''; };
    const nameOf = s => s.replace(/\s*[([][^)\]]*[)\]]\s*$/, '').trim() || s;
    let blk = null, lastTitle = '';
    const done = () => { if (!blk) return; blk.curves.forEach(c => { if (c.pts.length) out.curves.push(c); }); blk = null; };
    for (const r of rows) {
      if (!r.length) continue;
      if (r.length >= 2 && /depth|^md\b|^dept/i.test(r[0]) && !num(r[0]) && r.slice(1).some(s => s && !num(s))) {
        done(); const du = unitOf(r[0]).toLowerCase(), toFt = /^(m|meters?|metres?)$/.test(du) ? 3.280839895 : 1;
        const one = r.slice(1).filter(Boolean).length === 1;
        blk = { toFt, curves: r.slice(1).map((s, j) => s ? { mnem: nameOf(s), unit: unitOf(s), desc: one && lastTitle && lastTitle !== nameOf(s) ? lastTitle : '', j: j + 1, pts: [] } : null).filter(Boolean) };
        if (toFt !== 1) out.toFeet = toFt; continue;
      }
      if (blk && num(r[0])) {
        const d = +r[0].replace(/,/g, '') * blk.toFt;
        blk.curves.forEach(c => { const s = r[c.j] == null ? '' : r[c.j]; const v = num(s) ? +s.replace(/,/g, '') : null;
          c.pts.push([d, v !== null && Math.abs(v + 999.25) > 1e-6 ? v : null]); });
        continue;
      }
      done();
      if (r.length === 1 && !num(r[0])) { if (!/^title$/i.test(r[0])) lastTitle = r[0]; }
      else lastTitle = '';
    }
    done();
    if (!out.curves.length) { out.error = 'No "Measured Depth" header row with a curve name beside it and numbers below it was found.'; return out; }
    const all = new Set();
    out.curves = out.curves.map(c => {
      const p = c.pts.sort((a, b) => a[0] - b[0]).filter((x, i, a) => i === 0 || x[0] !== a[i - 1][0]);
      p.forEach(x => all.add(x[0]));
      return { mnem: c.mnem, unit: c.unit, desc: c.desc, depth: p.map(x => x[0]), v: p.map(x => x[1]) };
    }).filter(c => c.depth.length >= 2);
    if (!out.curves.length) { out.error = 'Each curve needs at least two depth rows.'; return out; }
    out.cols = out.curves.map(c => c.v); out.curves.forEach(c => delete c.v);
    out.depth = [...all].sort((a, b) => a - b); out.depthUnit = out.toFeet === 1 ? 'ft' : 'm';
    out.ok = true; return out;
  }
  /* compact stored form: uniform depth -> {d0, dstep}, else {md:[...]}; values rounded, null kept */
  function packLogCurve(meta, depth, vals) {
    const n = depth.length, step = (depth[n - 1] - depth[0]) / (n - 1);
    let uni = step > 0; for (let i = 0; i < n && uni; i++) if (Math.abs(depth[i] - (depth[0] + i * step)) > 0.005) uni = false;
    const v = vals.map(x => x === null ? null : Math.round(x * 1000) / 1000);
    const c = Object.assign({}, meta);
    if (uni) { c.d0 = Math.round(depth[0] * 1000) / 1000; c.dstep = Math.round(step * 10000) / 10000; } else c.md = depth.map(x => Math.round(x * 100) / 100);
    c.v = v; return c;
  }
  const logDepth = (c, i) => c.md ? c.md[i] : c.d0 + i * c.dstep;
  const logRange = c => c && c.v && c.v.length ? [logDepth(c, 0), logDepth(c, c.v.length - 1)] : null;
  /* points inside [lo, hi], thinned to about maxPts keeping each bucket's min and max so peaks survive */
  /* Value of a log curve at md: straight line between the two samples around it; null outside the curve or beside a gap. */
  function logValueAt(c, md) {
    const n = c.v.length; if (!n) return null;
    let i;
    if (c.md) { let a = 0, b = n - 1; if (md < c.md[0] || md > c.md[b]) return null; while (b - a > 1) { const k = (a + b) >> 1; if (c.md[k] <= md) a = k; else b = k; } i = a; }
    else { const f = (md - c.d0) / c.dstep; if (f < -1e-9 || f > n - 1 + 1e-9) return null; i = Math.max(0, Math.min(n - 2, Math.floor(f))); }
    const j = Math.min(n - 1, i + 1), v0 = c.v[i], v1 = c.v[j]; if (md === logDepth(c, j)) return v1; if (v0 === null) return null; if (v1 === null) return md === logDepth(c, i) ? v0 : null;
    const d0 = logDepth(c, i), d1 = logDepth(c, j); if (md === d0) return v0; return j === i || d1 === d0 ? v0 : v0 + (v1 - v0) * (md - d0) / (d1 - d0);
  }
  /* Composition bands (gas fractions piled up from the axis): curves given innermost first, sampled on one depth grid between lo and
   * hi (at most maxPts samples). cum[k][i] = sum of curves 0..k at md[i]; a gap in one curve counts as 0, and a depth where all
   * are missing is left out. */
  function stackBands(curves, lo, hi, maxPts) {
    const rg = curves.map(logRange).filter(Boolean); if (!rg.length) return { md: [], cum: curves.map(() => []) };
    const a = Math.max(lo, Math.min(...rg.map(r => r[0]))), b = Math.min(hi, Math.max(...rg.map(r => r[1])));
    const out = { md: [], cum: curves.map(() => []) }; if (!(b > a)) return out;
    const step = Math.max(1, (b - a) / (maxPts || 1500));
    for (let d = Math.ceil(a / step) * step; d <= b + 1e-9; d += step) {
      const v = curves.map(c => logValueAt(c, d)); if (v.every(x => x === null)) continue;
      let s = 0; out.md.push(d); v.forEach((x, k) => { s += x === null ? 0 : x; out.cum[k].push(s); });
    }
    return out;
  }
  function logSeries(c, lo, hi, maxPts) {
    const n = c.v.length, idx = [];
    for (let i = 0; i < n; i++) { if (c.v[i] === null) continue; const d = logDepth(c, i); if (d >= lo && d <= hi) idx.push(i); }
    const cap = maxPts || 1500;
    if (idx.length <= cap) return idx.map(i => [logDepth(c, i), c.v[i]]);
    const B = Math.ceil(idx.length / (cap / 2)), res = [];
    for (let b = 0; b < idx.length; b += B) {
      let mn = idx[b], mx = idx[b];
      for (let k = b; k < Math.min(b + B, idx.length); k++) { if (c.v[idx[k]] < c.v[mn]) mn = idx[k]; if (c.v[idx[k]] > c.v[mx]) mx = idx[k]; }
      (mn < mx ? [mn, mx] : mn > mx ? [mx, mn] : [mn]).forEach(i => res.push([logDepth(c, i), c.v[i]]));
    }
    return res;
  }

  /* colour ramp: stops [{v, c:'#rrggbb'}] sorted by v; values outside the first/last stop take that stop's colour */
  function colorAt(stops, v) {
    const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
    if (!stops.length) return '#888888';
    if (v <= stops[0].v) return stops[0].c; if (v >= stops[stops.length - 1].v) return stops[stops.length - 1].c;
    let k = 1; while (stops[k].v < v) k++;
    const a = stops[k - 1], b = stops[k], t = b.v === a.v ? 0 : (v - a.v) / (b.v - a.v), A = hex(a.c), B = hex(b.c);
    return 'rgb(' + A.map((x, i) => Math.round(x + t * (B[i] - x))).join(',') + ')';
  }

  /* ---- Torque and drag (soft-string, Johancsik et al. 1984, vector form) ----
   * The string is a cable that lies on the low or high side of the hole: no bending stiffness, so the wall force on each element
   * comes from the axial load turning the corner plus the element's buoyed weight. Worked from the bit up, element by element:
   *   N  = | F (t_bot - t_top) + W (k - (k.t) t) |        wall contact force (k = down, t = mean tangent)
   *   F' = F + W (k.t) + s mu N                           s = +1 pulling out, -1 running in / sliding, 0 rotating
   *   T' = T + mu N r                                     when rotating, r = tool joint (or body) radius
   * Compression beyond the helical (and sinusoidal) buckling load adds wall force r_c F^2 / (4 E I) (helical) or / (8 E I).
   * Units: ft, lbf, ft-lbf; pipe sizes in inches; weights in air lb/ft; mud weight ppg (buoyancy factor 1 - MW / 65.5).
   * path rows: [{md, inc, azi}] in increasing MD (a planned or actual survey). */
  const TD_E = 30e6, TD_OPS = ['pooh', 'rih', 'rob', 'drill', 'slide'];
  function tdPrep(path, o) {
    const step = o.step > 0 ? o.step : 30, end = path[path.length - 1].md, mds = [];
    for (let m = path[0].md; m < end - 1e-6; m += step) mds.push(m);
    mds.push(end);
    const amp = +(o.tort && o.tort.amp) || 0, per = +(o.tort && o.tort.period) || 1000, from = +(o.tort && o.tort.from) || 0;
    let j = 0;
    const t = mds.map(m => {
      while (j + 1 < path.length - 1 && path[j + 1].md < m) j++;
      const a = path[j], b = path[Math.min(j + 1, path.length - 1)], f = b.md > a.md ? clamp((m - a.md) / (b.md - a.md), 0, 1) : 0;
      const va = dirVec(a.inc, a.azi), vb = dirVec(b.inc, b.azi), v = [0, 1, 2].map(i => va[i] + f * (vb[i] - va[i])), L = Math.hypot(...v) || 1;
      let u = v.map(x => x / L);
      if (amp > 0 && m > from) {                                       // sine-wave tortuosity on inclination and azimuth
        const ia = vecIncAzi(u, a.azi), ph = 2 * Math.PI * (m - from) / per;
        u = dirVec(Math.max(0, ia.inc + amp * Math.sin(ph)), ia.azi + amp * Math.cos(ph));
      }
      return u;
    });
    return { mds, t };
  }
  function tdComp(comps, dist) {                                     // the component at this distance above the bit
    let top = 0;
    for (let i = 0; i < comps.length; i++) { top += comps[i].len > 0 && i < comps.length - 1 ? comps[i].len : Infinity; if (dist < top) return comps[i]; }
    return comps[comps.length - 1];
  }
  function tdPipe(c, bf) {
    const od = +c.od || 5, id = Math.min(+c.id || 0, od - 0.01), I = Math.PI / 64 * (Math.pow(od, 4) - Math.pow(id, 4));
    return { od, I, wb: (+c.wt || 0) * bf, r: (+(c.tj || od)) / 24 };   // r in ft (tool joint radius) for torque
  }
  /* one operation with the bit at node K of a tdPrep table. Returns surface hookload and torque, plus the profile up the string. */
  function tdRun(P, o, K, op, ffOpen, prof) {
    const bf = 1 - (+o.mw || 0) / 65.5, ffC = +o.ffC, ffO = ffOpen == null ? +o.ffO : ffOpen;
    const shoe = +o.shoe || 0, csgId = +o.csgId || 8, hole = +o.hole || 8.5;
    const s = op === 'pooh' ? 1 : (op === 'rih' || op === 'slide') ? -1 : 0, rot = op === 'rob' || op === 'drill';
    let F = (op === 'drill' || op === 'slide') ? -(+o.wob || 0) : 0, T = op === 'drill' ? (+o.tob || 0) : 0;
    const bit = P.mds[K], out = prof ? [{ md: bit, F, T, fs: null, fh: null }] : null, cache = new Map();
    let lock = false, buck = 0;
    for (let k = K - 1; k >= 0; k--) {
      const md0 = P.mds[k], md1 = P.mds[k + 1], L = md1 - md0, mid = (md0 + md1) / 2;
      const c = tdComp(o.comps, bit - mid); let p = cache.get(c); if (!p) { p = tdPipe(c, bf); cache.set(c, p); }
      const tb = P.t[k + 1], tt = P.t[k], tm0 = [tb[0] + tt[0], tb[1] + tt[1], tb[2] + tt[2]], tl = Math.hypot(...tm0) || 1, tm = tm0.map(x => x / tl);
      const W = p.wb * L, kt = tm[2];
      const cased = mid < shoe, dh = cased ? csgId : hole, mu = cased ? ffC : ffO, rc = Math.max((dh - p.od) / 2, 0.05);
      const sn = Math.sqrt(Math.max(0, 1 - kt * kt)), wi = p.wb / 12, v = Math.cbrt(TD_E * p.I * wi * wi);
      const fs = Math.max(2 * Math.sqrt(TD_E * p.I * wi * sn / rc), 2.55 * v), fh = Math.max(2 * Math.SQRT2 * Math.sqrt(TD_E * p.I * wi * sn / rc), 5.55 * v);
      let bk = 0;
      const wall = Fx => {
        let n = Math.hypot(Fx * (tb[0] - tt[0]) - W * kt * tm[0], Fx * (tb[1] - tt[1]) - W * kt * tm[1], Fx * (tb[2] - tt[2]) + W * (1 - kt * tm[2]));
        if (Fx < 0) {                                                    // buckled pipe pushes on the wall as well
          const C = -Fx;
          if (C > fh) { n += rc * C * C / (4 * TD_E * p.I) * L * 12; bk = 2; }
          else if (C > fs) { n += rc * C * C / (8 * TD_E * p.I) * L * 12; bk = Math.max(bk, 1); }
        }
        return n;
      };
      const F1 = F + W * kt + s * mu * wall(F);                         // predictor, then wall force at the element's mean load
      bk = 0; const N = wall((F + F1) / 2); buck = Math.max(buck, bk);
      F += W * kt + s * mu * N;
      if (rot) T += mu * N * p.r;
      if (!isFinite(F) || F < -1e7) { lock = true; F = -1e7; }
      if (out) out.push({ md: md0, F, T, fs, fh });
    }
    return { hook: F + (+o.block || 0), F, T, lock, buck, prof: out };
  }
  /* hookload and torque against bit depth for each operation and open-hole friction factor, plus profiles with the bit at TD */
  function torqueDrag(path, o) {
    if (!path || path.length < 2) return null;
    const P = tdPrep(path, o), n = P.mds.length, every = Math.max(1, Math.round((o.bitStep || 100) / (P.mds[1] - P.mds[0] || 30)));
    const ffs = (o.ffList && o.ffList.length ? o.ffList : [+o.ffO]).map(Number).filter(isFinite);
    const idx = []; for (let k = every; k < n - 1; k += every) idx.push(k); idx.push(n - 1);
    const sweep = ffs.map(ff => ({ ff, rows: idx.map(K => { const r = { md: P.mds[K] }; TD_OPS.forEach(op => { const x = tdRun(P, o, K, op, ff); r[op] = x.hook; r[op + 'T'] = x.T; r[op + 'Lock'] = x.lock; r[op + 'Buck'] = x.buck; }); return r; }) }));
    const atTd = {}; TD_OPS.forEach(op => { atTd[op] = tdRun(P, o, n - 1, op, null, true); });
    return { sweep, atTd, P };
  }
  /* the most weight on bit that can be slid at TD before the hook runs out of string weight (or the string locks up) */
  function maxSlideWob(P, o, ffOpen) {
    const K = P.mds.length - 1, ok = w => { const r = tdRun(P, Object.assign({}, o, { wob: w }), K, 'slide', ffOpen); return !r.lock && r.hook > 0; };
    if (!ok(0)) return 0;
    let lo = 0, hi = 100000; if (ok(hi)) return hi;
    for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    return lo;
  }

  /* ---- seismic section registration ----
   * A screen capture of a time section along the planned track: image x is distance along the track (constant scale), image y is
   * two-way time. hAlong gives the plan's horizontal distance along the track at every station (sum of the horizontal steps),
   * so a section that bends with the well is still a straight line in x. */
  function hAlong(survey) {
    const h = [0]; for (let i = 1; i < survey.length; i++) h.push(h[i - 1] + Math.hypot(survey[i].n - survey[i - 1].n, survey[i].e - survey[i - 1].e));
    return h;
  }
  /* horizontal distance along the track at a measured depth (beyond TD it keeps growing one for one, as in a lateral) */
  function hAtMd(survey, h, md) {
    const n = survey.length; if (md <= survey[0].md) return h[0];
    if (md >= survey[n - 1].md) { const a = survey[n - 1]; return h[n - 1] + (md - a.md) * Math.sin(a.inc * D2R); }
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (survey[m].md <= md) lo = m; else hi = m; }
    return h[lo] + (md - survey[lo].md) / (survey[hi].md - survey[lo].md) * (h[hi] - h[lo]);
  }
  /* Fits the picks {px, py, h, tvd} (image pixel, along-track ft, TVD ft). Sideways: least-squares px = a + b*h, with each pick's
   * miss in ft (needs two picks at different h). Down: TVD against image y, straight between neighbouring picks (constant
   * interval velocity) and carried on past the shallowest and deepest pick with the end intervals' slope. ys gives the
   * breakpoints [py, tvd] from image top (y0) to bottom (y1). Returns { err } when the picks cannot be used. */
  function seisFit(picks, y0, y1) {
    const P = picks.filter(p => [p.px, p.py, p.h, p.tvd].every(Number.isFinite));
    if (P.length < 2) return { err: 'Pick at least two points.' };
    const n = P.length, mh = P.reduce((s, p) => s + p.h, 0) / n, mx = P.reduce((s, p) => s + p.px, 0) / n;
    const sxx = P.reduce((s, p) => s + (p.h - mh) ** 2, 0), sxy = P.reduce((s, p) => s + (p.h - mh) * (p.px - mx), 0);
    if (!(sxx > 1)) return { err: 'The picks are at the same distance along the well: pick points further apart.' };
    const b = sxy / sxx, a = mx - b * mh; if (!(Math.abs(b) > 1e-9)) return { err: 'The picks do not spread across the image.' };
    const res = P.map(p => (p.px - (a + b * p.h)) / b);                   // ft along the track
    const Q = P.slice().sort((p, q) => p.py - q.py);
    for (let i = 1; i < Q.length; i++) if (!(Q[i].py > Q[i - 1].py + 0.5) || !(Q[i].tvd > Q[i - 1].tvd)) return { err: 'Each deeper pick must also be lower on the image: check ' + (Q[i].label || 'the picks') + '.' };
    const slope = (p, q) => (q.tvd - p.tvd) / (q.py - p.py), s0 = slope(Q[0], Q[1]), s1 = slope(Q[Q.length - 2], Q[Q.length - 1]);
    const ys = [[y0, Q[0].tvd + (y0 - Q[0].py) * s0]].concat(Q.map(p => [p.py, p.tvd]), [[y1, Q[Q.length - 1].tvd + (y1 - Q[Q.length - 1].py) * s1]]).filter((v, i, arr) => i === 0 || v[0] > arr[i - 1][0]);
    return { a, b, res, ys, ftPerPx: Q.slice(1).map((q, i) => slope(Q[i], q)) };
  }
  /* image y for a TVD on a fit's breakpoints (inverse of the straight pieces) */
  function seisPy(fit, tvd) {
    const ys = fit.ys; let i = 1; while (i < ys.length - 1 && ys[i][1] < tvd) i++;
    const p = ys[i - 1], q = ys[i]; return p[0] + (tvd - p[1]) / (q[1] - p[1]) * (q[0] - p[0]);
  }

  /* Target lines as the wellsite geologist sends them, one per line (or wrapped onto two, the second starting "TVD"), e.g.
   * "Lateral Target 8223. TVD @ VS=0' is 7,661 with a dip rate of 89.58°, window +5'/-5'".
   * The dip is an inclination-style dip: 90° = flat, below 90° the beds go down (TVD grows with VS), above 90° they come up.
   * The number after "Target" is the MD the line was issued at and applies from (null when under 500, i.e. a target number).
   * Returns { lines: [{ name, md, vs0, tvd0, dip, up, dn }], errs: [{ line, msg }] }; up and dn are the window above and below (ft). */
  function parseTgtLines(text) {
    const num = s => parseFloat(String(s).replace(/,/g, '')), out = { lines: [], errs: [] };
    const TV = /TVD\s*(?:@|at)?\s*VS\s*(?:=|of)?\s*(-?[\d,]*\.?\d+)\s*(?:'|ft)?\s*(?:is|=|:|of)?\s*([\d,]*\.?\d+)/i;
    // emails wrap one target onto two lines ("Lateral Target 8223." then "TVD @ VS=0' is ..."): a line with no TVD @ VS
    // joins the next line when that one starts with it
    const rows = String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean), joined = [];
    for (let i = 0; i < rows.length; i++) {
      if (!TV.test(rows[i]) && i + 1 < rows.length && /^\W*TVD\b/i.test(rows[i + 1]) && TV.test(rows[i + 1])) { joined.push(rows[i] + ' ' + rows[i + 1].replace(/^\W*/, '')); i++; }
      else joined.push(rows[i]);
    }
    joined.forEach(line => {
      const tv = line.match(TV);
      const dp = line.match(/dip(?:\s*rate)?\s*(?:of|=|:|is)?\s*([\d.]+)/i);
      if (!tv) { out.errs.push({ line, msg: "no \"TVD @ VS=… is …\" found" }); return; }
      if (!dp) { out.errs.push({ line, msg: 'no dip found' }); return; }
      const dip = num(dp[1]);
      if (!(dip > 45 && dip < 135)) { out.errs.push({ line, msg: `dip ${dp[1]}° is not an inclination-style dip (90° = flat)` }); return; }
      let up = null, dn = null;
      const w = line.match(/window\s*\+?\s*([\d.]+)\s*(?:'|ft)?\s*\/\s*-?\s*([\d.]+)/i), pm = line.match(/window\s*(?:\+\/-|±)\s*([\d.]+)/i);
      if (w) { up = num(w[1]); dn = num(w[2]); } else if (pm) up = dn = num(pm[1]);
      const nm = line.match(/^(.*?)(?:[.,;:]\s+|\s+(?=TVD))/i);
      const name = (nm && nm[1].trim().replace(/\s+/g, ' ')) || 'Target', mm = name.match(/target\s*#?\s*([\d,]+(?:\.\d+)?)/i), md = mm ? num(mm[1]) : NaN;
      out.lines.push({ name, md: md >= 500 ? md : null, vs0: num(tv[1]), tvd0: num(tv[2]), dip, up, dn });   // "Lateral Target 8223": issued at 8,223 ft MD (small numbers are target numbers)
    });
    return out;
  }
  /* TVD of a target line at a vertical section. */
  function tgtTvd(t, vs) { return t.tvd0 + (vs - (t.vs0 || 0)) * Math.tan((90 - t.dip) * D2R); }
  /* Shown target lines in the order they take over: by the MD they were issued at (lines with no MD first, as pasted). Each one
   * is live from its MD until the next one's. */
  function tgtOrder(lines) {
    return (lines || []).map((t, i) => ({ t, i })).filter(o => o.t.on !== false)
      .sort((a, b) => (a.t.md != null ? a.t.md : -Infinity) - (b.t.md != null ? b.t.md : -Infinity) || a.i - b.i).map(o => o.t);
  }
  /* Azimuth (radians, grid) target-line VS is measured along: surface location toward the last station of ref (plan TD / BHL). */
  function tgtAzimuth(ref) { const o = ref[0], b = ref[ref.length - 1]; return Math.atan2(b.e - o.e, b.n - o.n); }
  /* Vertical distance from the live target line at every step ft of MD along the wellbore path (actual survey plus projection),
   * from where the first shown line was issued to the end of the path. VS is from the path's first station (the surface
   * location) along azimuth A (radians). above = target TVD - wellbore TVD, so + is above the line, - below it.
   * actEnd: last actual survey MD (src 'actual' to there, 'projected' past it; null = the path is the plan, src 'plan').
   * Rows: { md, tvd, vs, name, ttvd, above, up, dn, inWin, src }. */
  function tgtDistance(path, A, lines, step, actEnd) {
    const ts = tgtOrder(lines); step = step > 0 ? step : 1;
    if (!ts.length || !path || path.length < 2) return [];
    const o = path[0], c = Math.cos(A), sn = Math.sin(A), end = path[path.length - 1].md;
    const from = Math.max(path[0].md, ts[0].md != null ? ts[0].md : -Infinity), out = [];
    let k = 0;
    for (let md = Math.ceil(from / step) * step; md <= end + 1e-9; md += step) {
      while (k + 1 < ts.length && (ts[k + 1].md == null || ts[k + 1].md <= md)) k++;
      const t = ts[k], r = planAtMd(path, md), vs = (r.n - o.n) * c + (r.e - o.e) * sn, ttvd = tgtTvd(t, vs), above = ttvd - r.tvd;
      out.push({ md, tvd: r.tvd, vs, name: t.name, ttvd, above, up: t.up, dn: t.dn,
        inWin: t.up != null && t.dn != null ? above <= t.up + 1e-9 && above >= -t.dn - 1e-9 : null, src: actEnd == null ? 'plan' : md > actEnd + 1e-9 ? 'projected' : 'actual' });
    }
    return out;
  }
  /* CSV of tgtDistance rows (one per ft), for a spreadsheet. */
  function tgtDistanceCsv(rows, azDeg) {
    const f = (v, d) => v == null || !isFinite(v) ? '' : v.toFixed(d), q = s => /[",]/.test(s) ? '"' + String(s).replace(/"/g, '""') + '"' : s;
    return `# Vertical distance from the wellsite geologist's target line; VS from the surface location along ${f(azDeg, 1)} deg grid; + = above the line, - = below\n` +
      'MD (ft),TVD (ft),VS (ft),Target line,Target TVD (ft),Above (+) / below (-) target (ft),Window above (ft),Window below (ft),In window,Source\n' +
      rows.map(r => [f(r.md, 1), f(r.tvd, 2), f(r.vs, 1), q(r.name), f(r.ttvd, 2), f(r.above, 2), f(r.up, 1), f(r.dn, 1), r.inWin == null ? '' : r.inWin ? 'yes' : 'no', r.src].join(',')).join('\n') + '\n';
  }

  /* Frac stage table as pasted from a completion procedure: a header naming "Stage", "Perf n" and "Plug Depth" columns, then one
   * row per stage (26,008' style depths; empty or blacked-out cells allowed). With tabs and a header the plug is read from its own
   * column; otherwise the deepest value of a row is the plug (it is set below that stage's perfs). Returns
   * { stages: [{ n, plug, perfs: [MD, shallow to deep] }] sorted by n, skipped: [lines] }. */
  function parseStages(text) {
    const clean = s => s.replace(/(\d),(?=\d{3}(\D|$))/g, '$1').replace(/['’′"]/g, '').replace(/\bft\b/gi, ' ');
    const depth = s => /^\d+(\.\d+)?$/.test(s) && +s >= 500 ? +s : null;
    const byN = new Map(), skipped = [];
    let plugCol = -1;
    String(text || '').split(/\r?\n/).forEach(raw => {
      if (!raw.trim()) return;
      if (/plug|perf|stage\s*(#|no)/i.test(raw) && !/\d{3}/.test(raw)) {       // header row
        if (raw.includes('\t')) { const c = raw.split('\t').findIndex(x => /plug/i.test(x)); if (c >= 0) plugCol = c; }
        return;
      }
      const tabbed = raw.includes('\t'), cells = tabbed ? raw.split('\t').map(x => clean(x).trim()) : clean(raw).trim().split(/[\s|;]+/);
      const first = cells.findIndex(x => x !== ''), n = first >= 0 && /^\d{1,3}$/.test(cells[first]) ? +cells[first] : null;
      const vals = cells.map((x, i) => ({ i, v: i > first ? depth(x) : null })).filter(x => x.v !== null);
      if (!n || !vals.length) { skipped.push(raw.trim()); return; }
      let plug = null, p = vals;
      if (tabbed && plugCol >= 0) { let hit = vals.find(x => x.i === plugCol); if (hit) { const d = vals.reduce((a, b) => b.v > a.v ? b : a); if (d.v > hit.v) hit = d; plug = hit.v; p = vals.filter(x => x !== hit); } }   // a header out of line with its rows: the plug is still the deepest
      else if (vals.length > 1) { const hit = vals.reduce((a, b) => b.v > a.v ? b : a); plug = hit.v; p = vals.filter(x => x !== hit); }
      byN.set(n, { n, plug, perfs: p.map(x => x.v).sort((a, b) => a - b) });
    });
    return { stages: [...byN.values()].sort((a, b) => a.n - b.n), skipped };
  }
  /* MD interval of each stage: bottom at its own plug (else its deepest perf), top at the next stage's plug (stage n + 1, set just
   * above this one) when that lies above its perfs, else 5 ft above its shallowest perf. A top typed by hand (s.top) wins. */
  function stageIntervals(stages) {
    const by = new Map(stages.map(s => [s.n, s]));
    return stages.map(s => {
      const bot = s.plug != null ? s.plug : s.perfs[s.perfs.length - 1], hiPerf = s.perfs.length ? s.perfs[0] : bot, nx = by.get(s.n + 1);
      const top = s.top != null && s.top < bot ? s.top : nx && nx.plug != null && nx.plug < bot && nx.plug <= hiPerf ? nx.plug : hiPerf - 5;
      return { n: s.n, top, bot, plug: s.plug, perfs: s.perfs };
    });
  }

  /* Shots in a stage: clusters x gun length (ft) x shots per foot; null until both are entered. */
  const stageShots = s => s && s.gun > 0 && s.spf > 0 ? Math.round(s.perfs.length * s.gun * s.spf * 10) / 10 : null;
  /* "1-5, 8" <-> [1, 2, 3, 4, 5, 8] (stage numbers a tracer went into). */
  function parseRanges(text) {
    const out = new Set();
    String(text || '').replace(/(\d+)(?:\s*(?:-|–|to)\s*(\d+))?/gi, (m, a, b) => { let x = +a, y = b ? +b : +a; if (y < x) [x, y] = [y, x]; for (let n = x; n <= Math.min(y, x + 999); n++) if (n > 0) out.add(n); return m; });
    return [...out].sort((a, b) => a - b);
  }
  function formatRanges(list) {
    const out = [];
    list.slice().sort((a, b) => a - b).forEach(n => { const r = out[out.length - 1]; if (r && n === r[1] + 1) r[1] = n; else out.push([n, n]); });
    return out.map(([a, b]) => a === b ? String(a) : a + '-' + b).join(', ');
  }
  /* One line per stage with its depths, guns and the tracers pumped into it. */
  function stageCsv(stages, tracers) {
    const q = v => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v;
    const names = (n, phase) => q((tracers || []).filter(t => t.phase === phase && t.stages.includes(n)).map(t => t.name).join('; '));
    const iv = stageIntervals(stages), deep = Math.max(0, ...stages.map(s => s.perfs.length));
    const head = ['Stage', 'Top MD', 'Bottom MD', 'Plug MD', 'Clusters', 'Gun length ft', 'Shots per ft', 'Shots', 'Oil tracers', 'Water tracers'].concat(Array.from({ length: deep }, (_, i) => 'Cluster ' + (i + 1) + ' MD'));
    return [head.join(',')].concat(stages.map((s, i) => [s.n, iv[i].top, iv[i].bot, s.plug != null ? s.plug : '', s.perfs.length, s.gun || '', s.spf || '', stageShots(s) != null ? stageShots(s) : '', names(s.n, 'oil'), names(s.n, 'water')]
      .concat(s.perfs.slice().reverse()).join(','))).join('\n') + '\n';      // cluster 1 is the deepest, as in the completion table
  }

  const api = { stageShots, parseRanges, formatRanges, stageCsv, parseStages, stageIntervals, parseTgtLines, tgtTvd, tgtOrder, tgtAzimuth, tgtDistance, tgtDistanceCsv, hAlong, hAtMd, seisFit, seisPy, parseTopsText, tdPrep, tdRun, torqueDrag, maxSlideWob, TD_OPS, resolveTops, actualCsv, compactJson, colorAt, inZone, projectAhead, rejoinPlan, parseLAS, parseLogCSV, packLogCurve, logDepth, logRange, logSeries, logValueAt, stackBands, ringFootage, formationMds, topTvdAt, toolFace, wallSectionRows, parseActualText, tvdCheck, surveyToSections, actualSurvey, planAtMd, planVsActual, ERR_PRESETS, errorModel, sigmaAlong, separationSF, D2R, R2D, norm360, radius, dirVec, buildStations, computeSurvey, geom, solve2D,
    plssName, ptRingDist, sectionsNear, insetRing, ptInRing, pathFootage,
    planFromTargets, lateralSections, offsetGround, lastAtSection, parseSurveyText, separation, ptSegDist, padSlot, padSlots, spaceLaterals,
    CRS, FT_PER_M, toGrid, toLatLon, convergence, parsePair };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WP = api;
})(typeof window !== 'undefined' ? window : globalThis);
