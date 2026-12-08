'use strict';
/* Owns: project, state (active well), M (its model), logs store, recalc/recalcSoon, modelFor, css, paneOn. Uses: ERR, SEC, STO, sepAll (uncertainty); ACT, computeActual (charts); renderGeo (logs); WALL, drawAll (wall); syncVer (versions); renderPad, drawPad (project), all at run time. File map and load order: CLAUDE.md "Architecture". */
/* state, inputs, plan, 2D views (split from index.html; loaded in order, shares globals) */
/* ================= state ================= */
const LS_KEY = 'wellplanner.v1', LS_LOGS = 'wellplanner.v1.logs';
/* ---- well logs store ----
 * Logs are large (hundreds of KB per well) and change rarely, so they are kept beside the well, not on it: copying,
 * comparing and undo snapshots of a well never touch them. A saved .wellplan.json still carries them as w.logs
 * (withLogs), and loading moves them back here (takeLogs). In the browser they are kept under their own key,
 * rewritten only when some well's logs change. Undo does not cover log edits. */
const LOGS = new WeakMap(), LOGREV = new WeakMap();      // well -> { curves: [...] }, well -> edit count
let logsRev = 0;                                          // any log edit in the project
const logsOf = w => LOGS.get(w) || null;
function setLogs(w, L) { if (L && Array.isArray(L.curves)) LOGS.set(w, L); else LOGS.delete(w); touchLogs(w); return logsOf(w); }
function touchLogs(w) { LOGREV.set(w, (LOGREV.get(w) || 0) + 1); logsRev++; }   // call after editing a well's logs in place
const logsStamp = w => LOGREV.get(w) || 0;
function takeLogs(w) { if (w && 'logs' in w) { const L = w.logs; delete w.logs; if (L) setLogs(w, L); } return w; }
const withLogs = w => logsOf(w) ? Object.assign({}, w, { logs: logsOf(w) }) : w;
/* deep copy of a well that keeps its logs (the copy shares the logs object: use only when the original is discarded) */
const cloneWellKeepLogs = w => { const c = JSON.parse(JSON.stringify(w)); if (logsOf(w)) setLogs(c, logsOf(w)); return c; };
const WALL_DEF = () => ({ plan: 'Design #1', foot: 'fnlfel', footText: '', secs: 'crossed', setback: true, scale: '', tvdMin: '', tvdMax: '', wellId: true, offOn: false, offPick: null, company: '', project: '', site: '', wellbore: '', dpStep: '' });
/* torque and drag inputs, per well (not per plan version: the same rig and string drill every version). Loads klbf / kft-lbf in the UI. */
const TD_DEF = () => ({
  comps: [{ name: 'BHA: bit, motor, MWD', len: 120, od: 4.75, id: 2.25, wt: 47, tj: 4.75 }, { name: 'Drill pipe 4in 14# S-135 XT39', len: 0, od: 4, id: 3.34, wt: 15.5, tj: 4.875 }],
  path: 'plan', shoe: '', csgId: 6.276, hole: 6.75, mw: 9.5, block: 40, ffC: 0.2, ffO: 0.3, ffList: '0.2, 0.4', wob: 20, tob: 3, tenLim: 350, tqLim: 20, tortAmp: 0, tortPer: 1000
});
const DEFAULT = () => {
  const s = WP.toGrid(43.70, -105.45, 'WY-E');            // sample surface location, Campbell Co. area
  return {
    name: 'Sample 1H', api: '', county: '', formation: '', trs: '', actual: null, wall: WALL_DEF(), crs: 'WY-E', slot: null,
    surface: { n: +s.n.toFixed(2), e: +s.e.toFixed(2) }, gl: 5080, kbOff: 27, kb: 5107, vsAzi: '',
    targets: [
      { name: 'Landing', n: +(s.n + 700).toFixed(2), e: +(s.e + 700).toFixed(2), tvd: 9800, tol: 10 },
      { name: 'Toe', n: +(s.n + 700 + 10000 * Math.SQRT1_2).toFixed(2), e: +(s.e + 700 + 10000 * Math.SQRT1_2).toFixed(2), tvd: 9800, tol: 25 }
    ],
    lat: { az: 45, len: 1000, dip: 0 },
    d: { type: 'hbh', solveFor: 'tangent', kop: 2250, tanInc: 30, bur1: 1, bur2: 8, latDls: 2, dropInc: 0, ext: 500 },
    maxDls: 15, minSep: 100, td: TD_DEF(),
    mode: 'auto', manual: [], tops: [], offsets: []
  };
};
/* older saves: single heel/toe, no coordinate system (treated as a local grid) */
function migrate(s) {
  if (!s || typeof s !== 'object') return s;
  if (!s.crs) s.crs = 'local';
  if (!Array.isArray(s.targets) && s.heel) {
    s.targets = [{ name: 'Landing', ...s.heel, tol: 10 }];
    if (s.toe) s.targets.push({ name: 'Toe', ...s.toe, tol: 25 });
  }
  delete s.heel; delete s.toe;
  if (!isFinite(s.kbOff) || s.kbOff < 0) s.kbOff = 27;                                // rig height; older saves only had KB elevation
  if (!isFinite(s.gl)) s.gl = (isFinite(s.kb) ? s.kb : 5107) - s.kbOff;
  s.kb = +(s.gl + s.kbOff).toFixed(2);
  if (s.d && !(s.d.latDls > 0)) s.d.latDls = 2;
  return s;
}
/* a project = one pad template + one or more wells */
const newPad = ref => ({ ref: { n: ref.n, e: ref.e }, refCol: 1, refRow: 1, cols: 3, rows: 2, dx: 30, dy: 30, rot: 0 });
function newProject() { const w = DEFAULT(); w.noSlot = true; return { v: 2, pad: newPad(w.surface), wells: [w], active: 0, refs: [] }; }
function migrateProject(p) {
  if (!p || typeof p !== 'object') return null;
  let proj;
  if (Array.isArray(p.wells) && p.wells.length) {
    proj = { v: 2, pad: merge(newPad({ n: 0, e: 0 }), p.pad || {}), wells: p.wells.map(w => merge(DEFAULT(), migrate(w))), active: Math.min(Math.max(0, p.active | 0), p.wells.length - 1),
      refs: Array.isArray(p.refs) ? p.refs.map(w => Object.assign(merge(DEFAULT(), migrate(w)), { refSrc: w.refSrc || '', refAdded: w.refAdded || '' })) : [] };
  } else {                                            // single-well file from before pads existed
    const w = merge(DEFAULT(), migrate(p));
    proj = { v: 2, pad: newPad(w.surface), wells: [w], active: 0, refs: [] };
  }
  proj.wells.forEach(takeLogs); proj.refs.forEach(takeLogs);   // logs move to the logs store
  return proj;
}
function merge(base, over) {
  for (const k in over) {
    if (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && base[k] && typeof base[k] === 'object') merge(base[k], over[k]);
    else base[k] = over[k];
  }
  return base;
}
function load() {
  try {
    const t = localStorage.getItem(LS_KEY); if (!t) return null;
    const p = migrateProject(JSON.parse(t)), lt = localStorage.getItem(LS_LOGS);   // older saves carry logs inside the project
    if (p && lt) { const o = JSON.parse(lt) || {}; ['wells', 'refs'].forEach(k => (p[k] || []).forEach((w, i) => { if (o[k] && o[k][i]) setLogs(w, o[k][i]); })); }
    return p;
  } catch (e) {}
  return null;
}
/* browser copy of the logs: {wells: [...], refs: [...]} in project order; rewritten only when a log or the well list changes */
let logsSaved = null;
function saveLogsLocal() {
  const wells = project.wells.map(logsOf), refs = (project.refs || []).map(logsOf), list = wells.concat([null], refs), sig = logsRev + '|' + wells.length + '|' + refs.length;
  if (logsSaved && logsSaved.sig === sig && list.every((L, i) => L === logsSaved.list[i])) return;
  localStorage.setItem(LS_LOGS, JSON.stringify({ wells, refs }));
  logsSaved = { sig, list };
}
let project = load() || newProject();
let state = project.wells[project.active];   // the well being edited
let M = { survey: null };                    // latest model of the active well
let lastSolved = { theta: null, kop: null };
let saveTimer = 0;
/* The pad rotation is stored counter-clockwise from grid east/north (saved files and core.js use that) but shown and typed as
 * degrees clockwise from north: the azimuth the pad's Y axis points. */
const padRotShown = () => { const v = +WP.norm360(-(project.pad.rot || 0)).toFixed(6); return v === 360 ? 0 : v; };
function autosave() {
  if (typeof syncVer === 'function') syncVer(state);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { saveLogsLocal(); } catch (e) {} try { localStorage.setItem(LS_KEY, JSON.stringify(project)); } catch (e) {}   // a full logs key (big logs or seismic) must not stop the project saving
    if (typeof histPush === 'function') histPush(); if (typeof renderVers === 'function') renderVers(); }, 300);
}

/* ================= helpers ================= */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const fmt = (x, d = 1) => isFinite(x) ? (Math.abs(x) < 0.5 * Math.pow(10, -d) ? 0 : x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : '–';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const getp = (o, p) => p.split('.').reduce((a, k) => a && a[k], o);
const setp = (o, p, v) => { const ks = p.split('.'), l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; };
/* Theme colour token, e.g. css('--ink'). getComputedStyle forces a style pass, so values are cached per theme
 * (the chosen theme plus the system dark setting, which together decide every token). */
const darkMQ = matchMedia('(prefers-color-scheme: dark)'), cssCache = new Map();
let cssKey = '';
const css = n => {
  const k = (document.documentElement.dataset.theme || '') + '|' + darkMQ.matches;
  if (k !== cssKey) { cssKey = k; cssCache.clear(); }
  let v = cssCache.get(n);
  if (v === undefined) { v = getComputedStyle(document.documentElement).getPropertyValue(n).trim(); cssCache.set(n, v); }
  return v;
};
const paneOn = id => $('#pane-' + id).classList.contains('on');   // is that tab showing?
const D2R = Math.PI / 180;
const OFF_COLORS = ['#8a877d', '#6a9ada', '#79bc76', '#a78bdc', '#eaa945', '#4f7fc0'];   // TAH grey, blue, green, purple, amber (orange is the planned well)
let raf = 0;
const later = fn => { cancelAnimationFrame(raf); raf = requestAnimationFrame(fn); };
/* Typing fires 'input' per keystroke; recalcSoon() folds those into one recalc per frame.
 * A direct recalc() cancels a pending one, so callers that need the result at once still get it. */
let recalcRaf = 0;
const recalcSoon = () => { if (!recalcRaf) recalcRaf = requestAnimationFrame(() => { recalcRaf = 0; recalc(); }); };

/* ================= form binding ================= */
function writeInputs() {
  $$('[data-k]').forEach(el => {
    const v = getp(state, el.dataset.k);
    el.value = (v === undefined || v === null) ? '' : v;
  });
  $$('[data-pk]').forEach(el => { el.value = el.dataset.pk === 'pad.rot' ? padRotShown() : getp(project, el.dataset.pk); });
  applyVisibility();
}
function applyVisibility() {
  const t = state.d.type;
  $$('[data-show]').forEach(el => { el.style.display = el.dataset.show.split(',').includes(t) ? '' : 'none'; });
  $('#lblBur2').textContent = t === 'scurve' ? 'Drop rate (°/100 ft)' : 'Landing rate (°/100 ft)';
  $('#inKop').disabled = state.d.solveFor === 'kop';
  $('#inTan').disabled = state.d.solveFor !== 'kop';
  $('#designHint').textContent = ({
    hbh: 'Surface → vertical section (conductor, surface casing) to KOP → build → tangent → landing curve onto target 1 → lateral through the remaining targets.',
    slant: 'Surface → vertical section to KOP → build → tangent through the target, then held past it.',
    scurve: 'Surface → vertical section to KOP → build → tangent → drop to the entered inclination at the target.',
    vertical: 'Straight hole to heel TVD plus the extension.'
  })[t];
}
document.addEventListener('input', e => {
  const el = e.target.closest('[data-k]');
  if (!el) return;
  const k = el.dataset.k, t = el.dataset.t;
  let v;
  if (t === 'text') v = el.value;
  else if (el.tagName === 'SELECT') v = el.value;
  else if (t === 'opt') v = el.value.trim() === '' ? '' : parseFloat(el.value);
  else { v = parseFloat(el.value); if (!isFinite(v)) return; }
  if (k === 'd.solveFor') {
    if (v === 'kop' && lastSolved.theta != null) state.d.tanInc = +lastSolved.theta.toFixed(2);
    if (v === 'tangent' && lastSolved.kop != null) state.d.kop = +lastSolved.kop.toFixed(1);
    setp(state, k, v); writeInputs(); recalc(); return;
  }
  setp(state, k, v);
  if (k === 'd.type') { applyVisibility(); renderTargets(); }
  if (k === 'crs') { project.wells.forEach(w => { w.crs = v; }); cwFillAll(); }
  recalcSoon();
});

/* ================= coordinate entry: lat/long or X,Y ================= */
const isLL = () => state.crs !== 'local';
function cwObj(id) {
  const [k, i] = id.split(':');
  return k === 'surface' ? state.surface : k === 'pad' ? project.pad.ref : k === 'tgt' ? state.targets[+i] : state.offsets[+i];
}
function cwHtml(id) {
  return `<div class="cw" data-cw="${id}">
    <label class="f">X / Easting (ft)<input type="number" step="any" data-cf="e"></label>
    <label class="f">Y / Northing (ft)<input type="number" step="any" data-cf="n"></label>
    <label class="f ll">Latitude (° N)<input type="text" inputmode="decimal" autocomplete="off" data-cf="lat"></label>
    <label class="f ll">Longitude (° E, − west)<input type="text" inputmode="decimal" autocomplete="off" data-cf="lon"></label>
  </div>`;
}
function cwFill(root) {
  const o = cwObj(root.dataset.cw); if (!o) return;
  const q = f => root.querySelector(`[data-cf="${f}"]`);
  q('e').value = (+o.e).toFixed(2); q('n').value = (+o.n).toFixed(2);
  const lock = root.dataset.cw === 'surface' && !!state.slot;      // surface is set by the pad slot
  root.querySelectorAll('input').forEach(i => { i.disabled = lock; });
  root.querySelectorAll('.ll').forEach(l => l.classList.toggle('off', !isLL()));
  if (isLL()) { const ll = WP.toLatLon(o.n, o.e, state.crs); q('lat').value = ll.lat.toFixed(6); q('lon').value = ll.lon.toFixed(6); }
}
/* tabbing into a latitude / longitude box selects just the digits after the decimal point (typing then replaces them) */
let cwPointer = false;
document.addEventListener('pointerdown', () => { cwPointer = true; }, true);
document.addEventListener('keydown', () => { cwPointer = false; }, true);
document.addEventListener('focusin', e => {
  const el = e.target; if (cwPointer || !el.matches || !el.matches('[data-cf=lat],[data-cf=lon]')) return;
  const sel = () => { const v = el.value, i = v.indexOf('.'); if (i >= 0) el.setSelectionRange(i + 1, v.length); else el.select(); };
  sel(); setTimeout(sel, 0);
});
const cwFillAll = () => $$('[data-cw]').forEach(cwFill);
document.addEventListener('input', e => {
  const el = e.target.closest('[data-cf]'); if (!el) return;
  const root = el.closest('[data-cw]'), o = cwObj(root.dataset.cw), f = el.dataset.cf;
  const q = k => root.querySelector(`[data-cf="${k}"]`);
  if (f === 'e' || f === 'n') {
    const v = parseFloat(el.value); if (!isFinite(v)) return;
    o[f] = v;
    if (isLL()) { const ll = WP.toLatLon(o.n, o.e, state.crs); q('lat').value = ll.lat.toFixed(6); q('lon').value = ll.lon.toFixed(6); }
  } else {
    const la = parseFloat(q('lat').value), lo = parseFloat(q('lon').value);
    if (!isFinite(la) || !isFinite(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) return;
    const g = WP.toGrid(la, lo, state.crs); o.n = g.n; o.e = g.e;
    q('e').value = g.e.toFixed(2); q('n').value = g.n.toFixed(2);
  }
  recalcSoon();
});

/* ================= targets ================= */
const usedTargets = (w = state) => w.d.type === 'hbh' ? w.targets : w.targets.slice(0, 1);
function roleOf(i) {
  const n = state.targets.length, t = state.d.type;
  if (t === 'hbh') return i === 0 ? 'Landing point: end of the landing curve, start of the lateral' : i === n - 1 ? 'Toe (TD)' : 'Mid-lateral target';
  return i === 0 ? (t === 'vertical' ? 'Target depth' : 'Target') : 'Not used for this well type';
}
function renderTargets() {
  $('#tgtList').innerHTML = state.targets.map((t, i) => {
    const used = state.d.type === 'hbh' || i === 0;
    return `<div class="tgt${used ? '' : ' unused'}">
      <div class="top"><span class="badge">${i + 1}</span><input data-ti="${i}" data-tf="name" value="${esc(t.name)}" placeholder="Name">
        <button class="small ghost" data-tmv="${i}:-1" title="Move up">↑</button><button class="small ghost" data-tmv="${i}:1" title="Move down">↓</button><button class="small ghost" data-tmv="${i}:0" title="Delete">✕</button></div>
      <div class="role">${esc(roleOf(i))}</div>
      ${cwHtml('tgt:' + i)}
      <div class="g2" style="margin-top:6px">
        <label class="f">TVD from KB (ft)<input type="number" step="any" data-ti="${i}" data-tf="tvd" value="${t.tvd}"></label>
        <label class="f">Tolerance radius (ft)<input type="number" step="any" min="0" data-ti="${i}" data-tf="tol" value="${t.tol ?? 10}"></label>
      </div>${used && i > 0 && i < state.targets.length - 1 ? `<label style="display:flex;flex-direction:row;align-items:center;gap:7px;margin:6px 0 0;font-size:14px;cursor:pointer" title="Pass straight through this target (arriving along the line from the previous target), then turn after it at the lateral steering DLS. If another target follows the next one, the turn ends at the next target pointing at it (a U-turn from this target to that one); otherwise the path steers then holds straight to the next target."><input type="checkbox" data-ti="${i}" data-tf="turn"${t.turn ? ' checked' : ''}> Turn after this target</label>${t.turn ? `<label class="f" style="margin-top:6px" title="Curve rate for the turn that starts at this target. Both curves of the turn use it; the straight hold between them is worked out so the path reaches the next target pointing at the one after. Blank = the lateral steering DLS."><span>Turn DLS (°/100 ft)</span><input type="number" step="any" min="0.1" data-ti="${i}" data-tf="turnDls" value="${t.turnDls ?? ''}" placeholder="${state.d.latDls ?? ''}"></label>` : ''}` : ''}
      <div class="tmiss" id="tmiss${i}"></div></div>`;
  }).join('') || '<div class="hint" style="margin:0">No targets yet.</div>';
  $$('#tgtList [data-cw]').forEach(cwFill);
  const n = state.targets.length, t = state.d.type;
  $('#tgtHint').textContent = t === 'hbh'
    ? (n < 2 ? 'A horizontal well needs a landing point and a toe. Add the toe.' : 'Order matters: the path goes surface → target 1 (landing) → … → last target. It passes exactly through each target and arrives at each one pointing at the next. Tick “Turn after this target” on a target (such as the KOP of a U-turn) to pass straight through it and turn after it: the turn ends at the next target, pointing at the one after.')
    : 'Only target 1 is used for this well type.';
}
$('#tgtList').addEventListener('input', e => {
  const el = e.target.closest('[data-ti]'); if (!el) return;
  const t = state.targets[+el.dataset.ti], f = el.dataset.tf;
  if (f === 'turn') { if (el.checked) t.turn = true; else { delete t.turn; delete t.turnDls; } renderTargets(); }
  else if (f === 'turnDls') { const v = parseFloat(el.value); if (isFinite(v) && v > 0) t.turnDls = v; else delete t.turnDls; }
  else if (f === 'name') t.name = el.value; else { const v = parseFloat(el.value); if (!isFinite(v)) return; t[f] = v; }
  recalcSoon();
});
$('#tgtList').addEventListener('click', e => {
  const b = e.target.closest('[data-tmv]'); if (!b) return;
  const [i, d] = b.dataset.tmv.split(':').map(Number), a = state.targets;
  if (d === 0) a.splice(i, 1);
  else if (i + d >= 0 && i + d < a.length) [a[i], a[i + d]] = [a[i + d], a[i]];
  renderTargets(); recalc();
});
function addTargetFrom(az, len, dip) {
  const T = state.targets, last = T[T.length - 1] || { n: state.surface.n, e: state.surface.e, tvd: 0 };
  const hl = len * Math.cos(dip * D2R);
  T.push({ name: 'Target ' + (T.length + 1), n: last.n + hl * Math.cos(az * D2R), e: last.e + hl * Math.sin(az * D2R), tvd: last.tvd + len * Math.sin(dip * D2R), tol: 25 });
  renderTargets(); recalc();
}
$('#bAddTgt').onclick = () => {
  const T = state.targets;
  let az = state.lat.az;
  if (T.length >= 2) { const a = T[T.length - 2], b = T[T.length - 1]; az = WP.norm360(Math.atan2(b.e - a.e, b.n - a.n) / D2R); }
  addTargetFrom(az, 1000, 0);
};
$('#bExtend').onclick = () => addTargetFrom(state.lat.az, state.lat.len, state.lat.dip);

/* ================= tops ================= */
/* tops are shared by every well on the pad (they are TVD below the surface location, which barely changes across a pad):
 * an edit on a pad-slot well is copied to the other pad-slot wells */
/* a well is on the pad if it sits in a pad slot or its surface location is within PAD_NEAR ft of a slot position
 * (the known point is often an existing well that was never assigned a slot) */
const PAD_NEAR = 150;
function onPad(w) {
  if (w.slot) return true;
  const crs = w.crs || state.crs, P = project.pad;
  return WP.padSlots(P, P.cols, P.rows, crs).some(s => Math.hypot(s.n - w.surface.n, s.e - w.surface.e) <= PAD_NEAR);
}
const padMates = () => onPad(state) ? project.wells.filter(w => w !== state && onPad(w)) : [];
/* a well does not take tops more than TOP_BELOW ft (TVD) deeper than its own BHL (its last target) */
const TOP_BELOW = 100;
const bhlTvd = w => { const t = (w.targets || []).map(x => +x.tvd).filter(isFinite); return t.length ? t[t.length - 1] : Infinity; };
const topsFor = (w, tops) => JSON.parse(JSON.stringify(tops)).filter(t => !(+t.tvd > bhlTvd(w) + TOP_BELOW));
function shareTops() {
  const lim = bhlTvd(state) + TOP_BELOW;
  padMates().forEach(w => { const keep = (w.tops || []).filter(t => +t.tvd > lim); w.tops = topsFor(w, state.tops).concat(keep); });   // deeper tops this well could not have entered stay
}
function adoptPadTops() {                                  // a pad well with no tops of its own takes them from the pad
  if (state.tops && state.tops.length) return;
  const src = padMates().find(w => topsFor(state, w.tops || []).length);
  if (src) state.tops = topsFor(state, src.tops);
}
/* "Use pad tops": replace this well's tops with those of the other wells on the same pad (the first one that has any) */
function padTopsSource() { return padMates().find(w => topsFor(state, w.tops || []).length); }
function refreshPadTopsBtn() {
  const b = $('#bPadTops'); if (!b) return; const s = padTopsSource();
  b.disabled = !s; b.title = s ? 'Copy the ' + topsFor(state, s.tops).length + ' tops from ' + s.name + ' (same pad; tops more than ' + TOP_BELOW + ' ft below this well\'s BHL are skipped) into this well' : onPad(state) ? 'No other well on this pad has tops yet' : 'This well is not on the pad template (no slot, not at a slot position)';
}
$('#bPadTops').onclick = e => {
  e.stopPropagation(); const s = padTopsSource(); if (!s) return;
  state.tops = topsFor(state, s.tops);
  shareTops();
  renderTops(); recalc();
};
const topsEff = () => WP.resolveTops(state.tops);      // tops with blank dip / direction filled from the ones entered on this well
/* blank dip and direction boxes show the value they are inheriting */
function refreshTopHints() {
  const eff = topsEff();
  $$('#topsList [data-f=dip],#topsList [data-f=azi]').forEach(el => { const t = eff[+el.dataset.top], k = el.dataset.f; el.placeholder = el.value === '' && t && t[k] !== undefined ? String(+(+t[k]).toFixed(2)) : (k === 'dip' ? 'Dip°' : 'Dir°'); });
}
function renderTops() {
  $('#topsList').innerHTML = state.tops.map((t, i) =>
    `<div class="row"><input data-top="${i}" data-f="name" value="${esc(t.name)}" placeholder="Name"><input class="num" type="number" step="any" data-top="${i}" data-f="tvd" value="${t.tvd}" title="TVD at the surface location (ft)"><input class="num2" type="number" step="any" data-top="${i}" data-f="dip" value="${t.dip ?? ''}" placeholder="Dip°" title="Dip of the surface, degrees. Blank = the dip entered on another top of this well, or flat if none"><input class="num2" type="number" step="any" data-top="${i}" data-f="azi" value="${t.azi ?? ''}" placeholder="Dir°" title="Dip direction, grid azimuth (degrees). Blank = the direction entered on another top of this well"><button class="small ghost" data-deltop="${i}">✕</button></div>`).join('')
    || '<div class="hint" style="margin:0">None yet.</div>';
  refreshTopHints(); refreshPadTopsBtn();
}
$('#bAddTop').onclick = () => { state.tops.push({ name: 'Top ' + (state.tops.length + 1), tvd: Math.round((state.targets[0] || { tvd: 0 }).tvd) }); shareTops(); renderTops(); recalc(); };
$('#topsList').addEventListener('input', e => {
  const el = e.target.closest('[data-top]'); if (!el) return;
  const t = state.tops[+el.dataset.top];
  const f = el.dataset.f;
  if (f === 'name') t.name = el.value;
  else if (f === 'dip' || f === 'azi') { const v = parseFloat(el.value); if (isFinite(v)) t[f] = v; else delete t[f]; }
  else { const v = parseFloat(el.value); if (!isFinite(v)) return; t.tvd = v; }
  shareTops(); refreshTopHints(); recalcSoon();
});
$('#topsList').addEventListener('click', e => {
  const b = e.target.closest('[data-deltop]'); if (!b) return;
  state.tops.splice(+b.dataset.deltop, 1); shareTops(); renderTops(); recalc();
});

/* ---- paste tops from a spreadsheet: preview, then replace the list or add to it ---- */
function pasteTopsDialog(text) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px';
  ov.innerHTML = `<div role="dialog" aria-label="Paste formation tops" style="background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:16px 18px;max-width:560px;width:100%;max-height:calc(100vh - 32px);display:flex;flex-direction:column;gap:8px;box-shadow:0 10px 40px rgba(0,0,0,.35)">
    <h3 style="margin:0">Paste formation tops</h3>
    <div class="hint" style="margin:0">Copy the rows in Excel (name and TVD, plus dip and direction if you have them; a header row is fine) and paste them here. A <b>Subsea</b> column is converted with KB ${fmt(state.kb, 0)} ft: TVD = KB − subsea.</div>
    <textarea id="ptText" rows="6" style="width:100%;font-family:inherit;font-size:13px;resize:vertical" placeholder="Formation&#9;TVD&#10;Niobrara&#9;7,410&#10;Turner&#9;7,655"></textarea>
    <div id="ptPrev" style="overflow:auto;flex:1;min-height:60px;max-height:40vh"></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <label class="chk" title="Replace: the pasted list becomes the tops. Add: pasted tops are added, and a top with the same name is updated."><input type="checkbox" id="ptReplace" ${state.tops.length ? '' : 'checked'}><span>Replace the ${state.tops.length} existing top${state.tops.length === 1 ? '' : 's'}</span></label>
      <span class="grow" style="flex:1"></span><button id="ptCancel">Cancel</button><button class="primary" id="ptOk" disabled>Add tops</button>
    </div></div>`;
  const q = s => ov.querySelector(s); let res = { tops: [] };
  const show = () => {
    res = WP.parseTopsText(q('#ptText').value, state.kb);
    const n = res.tops.length, rep = q('#ptReplace').checked;
    q('#ptOk').disabled = !n; q('#ptOk').textContent = n ? (rep ? 'Replace with ' : 'Add ') + n + ' top' + (n === 1 ? '' : 's') : 'Add tops';
    const th = (t, r) => `<th style="padding:3px 8px;text-align:${r ? 'right' : 'left'};border-bottom:1px solid var(--line)">${t}</th>`, td = (v, r) => `<td style="padding:3px 8px;text-align:${r ? 'right' : 'left'}">${v}</td>`;
    q('#ptPrev').innerHTML = !q('#ptText').value.trim() ? '' : !n ? '<div class="hint" style="color:var(--warn)">No tops found: each line needs a name and a TVD.</div>' :
      `<table style="border-collapse:collapse;font-size:13px;width:100%"><thead><tr>${th('Name')}${th('TVD (ft)', 1)}${th('Dip°', 1)}${th('Dir°', 1)}</tr></thead><tbody>` +
      res.tops.map(t => `<tr>${td(esc(t.name))}${td(fmt(t.tvd, t.tvd % 1 ? 1 : 0), 1)}${td(t.dip ?? '', 1)}${td(t.azi ?? '', 1)}</tr>`).join('') + '</tbody></table>' +
      (res.subsea ? `<div class="hint">Subsea column read: TVD = ${fmt(state.kb, 0)} − subsea.</div>` : '') +
      (res.skipped.length ? `<div class="hint" style="color:var(--warn)">Skipped ${res.skipped.length} line${res.skipped.length === 1 ? '' : 's'}: ${res.skipped.slice(0, 3).map(esc).join(' · ')}${res.skipped.length > 3 ? ' …' : ''}</div>` : '');
  };
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  q('#ptText').addEventListener('input', show); q('#ptReplace').onchange = show;
  q('#ptCancel').onclick = close; ov.onclick = e => { if (e.target === ov) close(); };
  q('#ptOk').onclick = () => {
    if (!res.tops.length) return;
    if (q('#ptReplace').checked) state.tops = res.tops.map(t => Object.assign({}, t));
    else res.tops.forEach(t => { const k = state.tops.findIndex(x => normName(x.name) === normName(t.name)); if (k >= 0) state.tops[k] = Object.assign({}, state.tops[k], t); else state.tops.push(Object.assign({}, t)); });
    state.tops.sort((a, b) => a.tvd - b.tvd);
    close(); shareTops(); renderTops(); recalc();
  };
  document.body.appendChild(ov); q('#ptText').value = text || ''; show(); q('#ptText').focus();
}
$('#bPasteTops').onclick = e => { e.stopPropagation(); pasteTopsDialog(''); };
/* pasting several lines (or tab-separated cells) into any top's box opens the paste dialog with them */
$('#panel-tops').addEventListener('paste', e => {
  const t = (e.clipboardData || window.clipboardData).getData('text');
  if (!/\n.*\S/.test(t.trim()) && !/\t/.test(t)) return;          // a single value: normal paste
  e.preventDefault(); pasteTopsDialog(t);
});

/* ================= calculation ================= */
function showBanner(err, notes, warns) {
  showBanner.last = [err, notes, warns];          // renderViews shows it again once the actual survey's checks are known
  warns = (warns || []).concat(typeof actualWarns === 'function' ? actualWarns() : []);
  let h = '';
  if (err) h += `<div class="msg err"><b>Can’t build this plan.</b> ${esc(err)} Plots and tables are cleared until the plan builds.</div>`;
  $('#banner').innerHTML = h;                    // only a plan that fails to build takes the banner
  // alerts go to the chip at the end of the KPI row; its list opens on click
  const n = warns ? warns.length : 0, chip = $('#warnChip');
  chip.hidden = !n; chip.textContent = `⚠ ${n} alert${n === 1 ? '' : 's'}`;
  $('#warnList').innerHTML = n ? `<ul>${warns.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  if (!n) $('#warnList').hidden = true;
  $('#planNotes').innerHTML = notes && notes.length ? `<ul>${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
}

function minDistToPoint(rows, t) {
  let best = { d: Infinity, md: 0 };
  const P = r => ({ x: r.northing, y: r.easting, z: r.tvd });
  const p = { x: t.n, y: t.e, z: t.tvd };
  for (let i = 0; i + 1 < rows.length; i++) {
    const r = WP.ptSegDist(p, P(rows[i]), P(rows[i + 1]));
    if (r.d < best.d) best = { d: r.d, md: rows[i].md + r.t * (rows[i + 1].md - rows[i].md) };
  }
  return best;
}

/* Everything about one well that does not touch the page. Cached per well and invalidated when the well changes. */
const modelCache = new WeakMap();
function modelFor(w) {
  const sig = JSON.stringify(w), c = modelCache.get(w);
  if (c && c.sig === sig) return c.m;
  const m = buildModel(w);
  modelCache.set(w, { sig, m });
  return m;
}
function buildModel(w) {
  const surf = { n: w.surface.n, e: w.surface.e }, T = w.targets;
  if (!T.length) return { err: 'Add at least one target.' };
  const heel = T[0], disp = Math.hypot(heel.n - surf.n, heel.e - surf.e);
  const azHeel = disp > 0.01 ? WP.norm360(Math.atan2(heel.e - surf.e, heel.n - surf.n) / D2R) : 0;
  let sections, plan = null;
  if (w.mode === 'auto') {
    plan = WP.planFromTargets({ surface: surf, targets: T, type: w.d.type, solveFor: w.d.solveFor,
      kop: w.d.kop, bur1: w.d.bur1, bur2: w.d.bur2, latDls: w.d.latDls, tanInc: w.d.tanInc, ext: w.d.ext, dropInc: w.d.dropInc });
    if (!plan.ok) return { err: plan.msg };
    sections = plan.sections;
  } else sections = w.manual;
  const vsAzi = (w.vsAzi !== '' && isFinite(w.vsAzi)) ? +w.vsAzi : (plan && plan.plane != null && w.d.type !== 'vertical' ? plan.plane : azHeel);
  const survey = WP.computeSurvey(WP.buildStations(sections, 10), { n0: surf.n, e0: surf.e, kb: w.kb, vsAzi });
  const last = survey[survey.length - 1];
  const markers = [{ label: 'Surface', row: survey[0] }];
  const iK = survey.findIndex(r => r.inc > 0.05);
  if (iK > 0) markers.push({ label: 'KOP', row: survey[iK - 1] });
  if (plan && plan.heelIdx >= 0 && w.d.type !== 'vertical') markers.push({ label: w.d.type === 'hbh' ? 'Landing' : 'Target', row: WP.lastAtSection(survey, plan.heelIdx) });
  markers.push({ label: 'TD', row: last });
  const misses = usedTargets(w).map(t => ({ label: t.name, tol: t.tol ?? 10, ...minDistToPoint(survey, t) }));
  const secEnds = {};
  survey.forEach(r => { if (r.sec >= 0) secEnds[r.sec] = r; });
  let latLenOut = 0, hasLat = false, prevMd = 0;
  sections.forEach((sc, i) => {
    const en = secEnds[i]; if (!en) return;
    if (sc.name === 'Lateral' || sc.name === 'Steer') { latLenOut += en.md - prevMd; hasLat = true; }
    prevMd = en.md;
  });
  const kop = markers.find(m => m.label === 'KOP');
  // how far the path goes behind the landing point (against the lateral direction), e.g. north of a setback line
  let behind = null;
  if (plan && plan.lateral && w.d.type === 'hbh') {
    const L = markers.find(m => m.label === 'Landing'), az = plan.lateral.azi * D2R, hd = Math.hypot(T[1].n - T[0].n, T[1].e - T[0].e);
    if (L && hd > 1) {
      let best = { d: 0, md: 0 };
      survey.forEach(r => { if (r.md > L.row.md) return; const d = -((r.northing - T[0].n) * Math.cos(az) + (r.easting - T[0].e) * Math.sin(az)); if (d > best.d) best = { d, md: r.md }; });
      const d0 = -((survey[0].northing - T[0].n) * Math.cos(az) + (survey[0].easting - T[0].e) * Math.sin(az));
      if (d0 <= 0 && best.d > 1) behind = best;       // only a back-build well (surface already on the lateral side of the landing line)
    }
  }
  return { w, sections, plan, survey, vsAzi, azHeel, markers, misses, secEnds,
    latLenOut: hasLat ? latLenOut : null, maxDls: Math.max(0, ...survey.map(r => r.dls)), maxInc: Math.max(...survey.map(r => r.inc)),
    kopMd: kop ? kop.row.md : Infinity, behind, notes: plan ? plan.notes.concat(behind ? ['The path runs ' + Math.round(behind.d) + ' ft behind the landing point (opposite the lateral direction) at MD ' + Math.round(behind.md) + '. If the landing point is a setback line, the wellbore crosses it before landing.'] : []) : [] };
}

/* other wells on the pad plus any hand-entered outside offsets, all as survey rows */
/* Every other well in the project has kind 'pad', but a project can hold wells from several pads. An offset is on this well's
 * pad when both are on the pad template (onPad, the rule that shares tops) or their surfaces are within PAD_SHL ft
 * (wells opened from other files lose their slots; separate pads are a quarter mile or more apart). */
const PAD_SHL = 500;
const onThisPad = o => o.kind === 'pad' && !!o.w && ((onPad(state) && onPad(o.w)) ||
  Math.hypot(o.w.surface.n - state.surface.n, o.w.surface.e - state.surface.e) <= PAD_SHL);
/* a reference copy whose well is also open in this project (same name): checking it would compare a well with itself */
function refIsOpen(r) {
  const n = String(r.name || '').trim().toLowerCase();
  return !!n && project.wells.some(w => String(w.name || '').trim().toLowerCase() === n);
}
function buildOffs() {
  const list = [];
  project.wells.forEach((w, i) => {
    if (w === state || w.asOffset === false) return;
    const m = modelFor(w); if (m.err) return;
    list.push({ name: w.name || 'Unnamed', rows: m.survey, kind: 'pad', w, color: PAD_COLORS[i % PAD_COLORS.length], kopMd: m.kopMd });
  });
  (project.refs || []).forEach((r, i) => {
    if (r.asOffset === false || refIsOpen(r)) return;          // the live project well replaces its old frozen copy
    const m = refModel(r); if (!m) return;
    list.push({ name: (r.name || 'Reference') + ' (ref)', rows: m.rows, kind: 'ref', color: PAD_COLORS[(i + 3) % PAD_COLORS.length], kopMd: m.kopMd });
  });
  state.offsets.forEach((o, i) => list.push({ name: o.name, rows: offsetRows(o), kind: 'manual', color: OFF_COLORS[i % OFF_COLORS.length], kopMd: 0 }));
  return list;
}

/* a plan that fails must not leave the previous path on screen: it would look like the current design */
function failPlan(err) {
  ACT.rows = ACT.dev = null;
  M = { survey: null };
  ['cvPlan', 'cvSec', 'cv3d', 'cvDls', 'cvSep'].forEach(id => { const c = $('#' + id); if (c && c.width) c.getContext('2d').clearRect(0, 0, c.width, c.height); });
  $('#stats').innerHTML = '';
  ['surveyTbl', 'secTbl', 'sepTbl'].forEach(id => { const t = $('#' + id); if (t) t.innerHTML = ''; });
  state.targets.forEach((t, i) => { const el = $('#tmiss' + i); if (el) el.innerHTML = ''; });
  showBanner(err);
  renderWellBar(); renderPad(); drawPad();
}

/* recalc(): rebuild the active well's plan and every view of it. Called after any edit (typing goes through recalcSoon).
 * Steps: well housekeeping, header info, model (plan + offsets into M), then the views. A plan that fails clears the views. */
function recalc() {
  if (recalcRaf) { cancelAnimationFrame(recalcRaf); recalcRaf = 0; }
  syncWell();
  renderCrsInfo();
  if (!state.targets.length) { failPlan('Add at least one target.'); return; }
  renderDerived();
  const mm = modelFor(state);
  if (mm.err) { failPlan(mm.err); return; }
  setModel(mm);
  renderPlanSummary(mm);
  renderViews();
  if (typeof renderLibHints === "function") renderLibHints();   // app_library.js loads after the first recalc
}

/* derived values on the well, autosave, title and slot-driven surface location */
function syncWell() {
  if (typeof refreshPadTopsBtn === 'function') refreshPadTopsBtn();
  applyAllSlots();
  const s = state;
  if (isFinite(s.gl) && isFinite(s.kbOff)) s.kb = +(s.gl + s.kbOff).toFixed(2);           // KB elevation = ground + rig height
  $('#kbOut').value = s.kb;
  autosave();
  $('#wellTitle').textContent = s.name;
  document.title = (s.name ? s.name + ' · ' : '') + 'Well Path Planner';
  if (s.slot) { const sr = $('#surfCoord .cw'); if (sr) cwFill(sr); }
}

/* coordinate system info under the surface location */
function renderCrsInfo() {
  const s = state;
  if (isLL()) {
    const ll = WP.toLatLon(s.surface.n, s.surface.e, s.crs), cv = WP.convergence(ll.lat, ll.lon, s.crs), far = Math.abs(ll.lon - WP.CRS[s.crs].lon0) > 3;
    $('#crsInfo').innerHTML = `SHL: <b>${fmt(ll.lat, 6)}°, ${fmt(ll.lon, 6)}°</b><br>Grid convergence ≈ <b>${fmt(cv, 3)}°</b> (true az = grid az + γ). All azimuths here are <b>grid</b> azimuths.` +
      (far ? `<br><span style="color:var(--warn)">This location is more than 3° from the zone’s central meridian. Check the zone.</span>` : '');
  } else $('#crsInfo').innerHTML = 'Local grid: no lat/long. All azimuths are grid azimuths.';
}

/* surface → target 1 and target-to-target legs, straight lines (before any plan is built) */
function renderDerived() {
  const s = state, T = s.targets, heel = T[0];
  const dn = heel.n - s.surface.n, de = heel.e - s.surface.e, disp = Math.hypot(dn, de);
  const azHeel = disp > 0.01 ? WP.norm360(Math.atan2(de, dn) / D2R) : 0;
  let der = `Surface → target 1: <b>${fmt(disp, 0)} ft @ ${fmt(azHeel, 1)}°</b>`;
  if (s.d.type === 'hbh') for (let k = 0; k + 1 < T.length; k++) {
    const a = T[k], b = T[k + 1], l = Math.hypot(b.n - a.n, b.e - a.e, b.tvd - a.tvd);
    der += `<br>${k + 1} → ${k + 2}: <b>${fmt(l, 0)} ft</b>, inc ${fmt(Math.acos(Math.max(-1, Math.min(1, (b.tvd - a.tvd) / (l || 1)))) / D2R, 2)}°, az ${fmt(WP.norm360(Math.atan2(b.e - a.e, b.n - a.n) / D2R), 1)}°`;
  }
  $('#derived').innerHTML = der;
}

/* M = the built plan plus every other well it is checked against; writes back the solved KOP or tangent */
function setModel(mm) {
  const plan = mm.plan;
  if (plan) {
    lastSolved = { theta: plan.theta, kop: plan.kop };
    if (state.d.solveFor === 'kop') $('#inKop').value = fmt(plan.kop, 1).replace(/,/g, '');
    else $('#inTan').value = fmt(plan.theta, 2).replace(/,/g, '');
  }
  const offs = buildOffs();
  M = { ...mm, offs, sep: null };
  stoRefresh(); M.offs = offs.concat(stoOffs());
}

/* target misses, warning banner, mode badge and the stat tiles */
function renderPlanSummary(mm) {
  const s = state, { survey, misses, maxDls, maxInc, latLenOut, vsAzi, plan } = mm;
  const last = survey[survey.length - 1];

  s.targets.forEach((t, i) => {
    const el = $('#tmiss' + i); if (!el) return;
    const m = misses[i];
    el.innerHTML = m ? `Path passes <b>${fmt(m.d, 2)} ft</b> from this target at MD ${fmt(m.md, 0)} ` + `<span class="pill ${m.d <= m.tol ? 'ok' : 'warn'}">${m.d <= m.tol ? 'inside tolerance' : 'outside tolerance'}</span>` : 'Not used for this well type.';
  });

  const warn = [];
  if (maxDls > s.maxDls + 1e-6) warn.push(`Max DLS ${fmt(maxDls, 2)}°/100 ft exceeds the ${fmt(s.maxDls, 1)}° alarm.`);
  const padNotes = [];
  offsetWarnings(mm, M.offs, padNotes).forEach(x => warn.push(x));
  showBanner('', mm.notes.concat(padNotes), warn);

  $('#modeBadge').textContent = s.mode === 'auto' ? 'target-driven' : 'manual sections';
  $('#modeBadge').className = 'pill ' + (s.mode === 'auto' ? 'ok' : 'warn');
  $('#secLbl').textContent = `VS azimuth ${fmt(vsAzi, 1)}°`;

  const st = (k, v, sub, bad) => `<div class="stat${bad ? ' bad' : ''}"><div class="k">${k}</div><div class="v">${v}${sub ? ` <small>${sub}</small>` : ''}</div></div>`;
  const geoHid = typeof LAYOUT !== 'undefined' && LAYOUT.tab === 'geo' ? '' : ' hidden';   // Geosteering-only cards (Last actual first, In zone last), filled by geoZoneKpi
  let html = `<div class="stat" id="kpiLast" data-mods="geo"${geoHid}></div>` + st('Total MD', fmt(last.md, 0), 'ft') + st('TVD at TD', fmt(last.tvd, 0), 'ft');
  if (isFinite(mm.kopMd)) html += st('Vert. section', fmt(mm.kopMd, 0), 'ft to KOP');
  html += st('Max inc', fmt(maxInc, 1), '°') + st('Max DLS', fmt(maxDls, 2), '°/100', maxDls > s.maxDls + 1e-6) +
    st('VS at TD', fmt(last.vs, 0), 'ft');
  if (plan && plan.theta) html += st('Tangent inc', fmt(plan.theta, 2), '°');
  if (latLenOut) html += st('Lateral MD', fmt(latLenOut, 0), 'ft');
  if (misses.length) {
    const w = misses.reduce((a, b) => (b.d - b.tol > a.d - a.tol ? b : a));
    html += st('Target miss', fmt(w.d, 1), 'ft · ' + esc(w.label), w.d > w.tol);
  }
  html += `<div class="stat" id="kpiZone" data-mods="geo"${geoHid}></div>`;
  $('#stats').innerHTML = html;
  if (typeof geoZoneKpi === 'function') geoZoneKpi();
}

/* every tab and plot; each skips itself when its tab is hidden */
function renderViews() {
  if (typeof foldCounts === 'function') foldCounts();
  renderSurveySoon(); renderSections(); renderOffsetResults(); updateOffStats(); renderWellBar(); renderPad();
  drawAll();
  computeActual(); if (showBanner.last) showBanner(...showBanner.last);
  renderRef(); renderSto(); renderActual(); renderGeo(); if (typeof renderTDSoon === 'function') renderTDSoon();
  if (SEC.on || STO.on || WALL.on || ACT.rows) { updateSecInfo(); clearTimeout(SEC.timer); SEC.timer = setTimeout(ensureSections, 350); }
}

/* ================= survey table ================= */
const COLS = [
  ['md', 'MD', 1], ['inc', 'Inc °', 2], ['azi', 'Azi °', 2], ['tvd', 'TVD', 1], ['tvdss', 'TVDSS', 1],
  ['n', '+N/−S', 1], ['e', '+E/−W', 1], ['vs', 'VS', 1], ['dls', 'DLS °/100', 2], ['br', 'Build °/100', 2], ['tr', 'Turn °/100', 2],
  ['northing', 'Northing', 1], ['easting', 'Easting', 1]
];
function filteredRows() {
  const k = +$('#repInt').value, sv = M.survey || [];
  return sv.filter((r, i) => {
    if (i === 0 || i === sv.length - 1) return true;
    if (sv[i + 1].sec !== r.sec) return true;
    if (k > 0) { const q = r.md / k; return Math.abs(q - Math.round(q)) * k < 1e-6; }
    return false;
  });
}
function secName(r) {
  if (r.sec < 0) return 'Surface';
  const sc = M.sections[r.sec]; return sc ? (sc.name || (sc.type === 'hold' ? 'Hold' : 'Curve')) : '';
}
/* Survey and Sections tables are built only while their tab shows (the tab click builds them) or for printing (force). */
function renderSurvey(force) {
  if (!M.survey || !(force || paneOn('survey'))) return;
  const rows = filteredRows();
  const sv = M.survey;
  let h = '<thead><tr>' + COLS.map(c => `<th>${c[1]}</th>`).join('') + '<th class="l">Section</th></tr></thead><tbody>';
  const idx = new Map(sv.map((r, i) => [r, i]));
  rows.forEach(r => {
    const i = idx.get(r), bound = i === 0 || i === sv.length - 1 || sv[i + 1].sec !== r.sec;
    h += `<tr class="${bound ? 'bound' : ''}">` + COLS.map(c => {
      const bad = c[0] === 'dls' && r.dls > state.maxDls + 1e-6;
      return `<td class="${bad ? 'bad' : ''}">${fmt(r[c[0]], c[2])}</td>`;
    }).join('') + `<td class="l">${esc(secName(r))}</td></tr>`;
  });
  $('#surveyTbl').innerHTML = h + '</tbody>';
}
$('#repInt').onchange = () => renderSurvey();
/* After an edit the survey table (the slowest view) is rebuilt once typing pauses, not on every keystroke. */
let surveyTimer = 0;
function renderSurveySoon() { clearTimeout(surveyTimer); if (paneOn('survey')) surveyTimer = setTimeout(() => renderSurvey(), 150); }

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const safeName = () => (state.name || 'well').replace(/[^\w.-]+/g, '_');
const apiTag = () => String(state.api || '').trim().replace(/[^\w.-]+/g, '_');
function updatePrintId() { const e = $('#printId'); if (e) e.textContent = state.name + (String(state.api || '').trim() ? '   API # ' + String(state.api).trim() : ''); }
$('#bCsv').onclick = () => {
  if (!M.survey) return;
  const hdr = ['MD_ft', 'Inc_deg', 'Azi_deg', 'TVD_ft', 'TVDSS_ft', 'N_ft', 'E_ft', 'VS_ft', 'DLS_deg_per_100ft', 'Build_deg_per_100ft', 'Turn_deg_per_100ft', 'Northing_ft', 'Easting_ft', 'Section'];
  const lines = [hdr.join(',')];
  filteredRows().forEach(r => lines.push(COLS.map(c => (+r[c[0]]).toFixed(c[2] + 1)).concat('"' + secName(r) + '"').join(',')));
  download(safeName() + (apiTag() ? '_' + apiTag() : '') + '_plan_survey.csv', lines.join('\n') + '\n', 'text/csv');
};
const printPrep = () => { updatePrintId(); renderSurvey(true); renderSections(true); drawAll(); };   // print shows every tab
$('#bPrint').onclick = () => { printPrep(); window.print(); };
window.addEventListener('beforeprint', printPrep);

/* ================= sections tab ================= */
function renderSections(force) {
  if (!M.survey || !(force || paneOn('sections'))) return;
  const manual = state.mode === 'manual';
  $('#secBar').innerHTML = manual
    ? `<button id="bAddHold">+ Hold</button><button id="bAddCurve">+ Curve</button><button id="bBack" class="primary">Back to target-driven</button><span class="hint" style="margin:0">Manual mode: the targets no longer drive the path; target misses are shown above.</span>`
    : `<button id="bManual" class="primary">Edit as manual sections</button><span class="hint" style="margin:0">Currently solved from your targets.</span>`;
  let start = 0;
  const num = (i, f, v, w) => `<input class="w" type="number" step="any" data-si="${i}" data-sf="${f}" value="${+(+v).toFixed(2)}">`;
  let h = '<thead><tr><th class="l">#</th><th class="l">Name</th><th class="l">Type</th><th>Hold length</th><th>DLS °/100</th><th>Target inc °</th><th>Target azi °</th>' +
    '<th>Length</th><th>End MD</th><th>Inc °</th><th>Azi °</th><th>TVD</th><th>+N/−S</th><th>+E/−W</th><th>VS</th>' + (manual ? '<th></th>' : '') + '</tr></thead><tbody>';
  M.sections.forEach((sc, i) => {
    const end = M.secEnds[i];
    const len = end ? end.md - start : 0;
    if (end) start = end.md;
    const isH = sc.type === 'hold';
    const cell = (f, txt) => manual ? (txt) : '';
    const hv = isH ? (manual ? num(i, 'len', sc.len) : fmt(sc.len, 1)) : '';
    const dl = !isH ? (manual ? num(i, 'dls', sc.dls) : fmt(sc.dls, 2)) : '';
    const ti = !isH ? (manual ? num(i, 'inc', sc.inc) : fmt(sc.inc, 2)) : '';
    const ta = !isH ? (manual ? num(i, 'azi', sc.azi) : fmt(sc.azi, 2)) : '';
    h += `<tr><td class="l">${i + 1}</td><td class="l">${manual ? `<input data-si="${i}" data-sf="name" value="${esc(sc.name || '')}" style="width:100px">` : esc(sc.name || '')}</td>` +
      `<td class="l">${manual ? `<select data-si="${i}" data-sf="type"><option value="hold"${isH ? ' selected' : ''}>Hold</option><option value="curve"${!isH ? ' selected' : ''}>Curve</option></select>` : (isH ? 'Hold' : 'Curve')}</td>` +
      `<td>${hv}</td><td>${dl}</td><td>${ti}</td><td>${ta}</td>` +
      (end ? `<td>${fmt(len, 1)}</td><td>${fmt(end.md, 1)}</td><td>${fmt(end.inc, 2)}</td><td>${fmt(end.azi, 2)}</td><td>${fmt(end.tvd, 1)}</td><td>${fmt(end.n, 1)}</td><td>${fmt(end.e, 1)}</td><td>${fmt(end.vs, 1)}</td>`
        : '<td colspan="8" style="color:var(--muted)">zero length, skipped</td>') +
      (manual ? `<td><button class="small ghost" data-mv="${i}:-1">↑</button><button class="small ghost" data-mv="${i}:1">↓</button><button class="small ghost" data-mv="${i}:0">✕</button></td>` : '') + '</tr>';
  });
  $('#secTbl').innerHTML = h + '</tbody>';
  const on = (id, fn) => { const b = $(id); if (b) b.onclick = fn; };
  on('#bManual', () => { state.mode = 'manual'; state.manual = JSON.parse(JSON.stringify(M.sections)); recalc(); });
  on('#bBack', () => { state.mode = 'auto'; recalc(); });
  on('#bAddHold', () => { state.manual.push({ type: 'hold', len: 500, name: 'Hold' }); recalc(); });
  on('#bAddCurve', () => {
    const l = M.survey[M.survey.length - 1];
    state.manual.push({ type: 'curve', dls: 3, inc: +Math.min(90, l.inc + 10).toFixed(2), azi: +l.azi.toFixed(2), name: 'Curve' }); recalc();
  });
}
$('#secTbl').addEventListener('change', e => {
  const el = e.target.closest('[data-si]'); if (!el || state.mode !== 'manual') return;
  const sc = state.manual[+el.dataset.si], f = el.dataset.sf;
  if (f === 'name') sc.name = el.value;
  else if (f === 'type') {
    if (el.value === 'hold') { sc.type = 'hold'; sc.len = sc.len || 500; } else { sc.type = 'curve'; sc.dls = sc.dls || 3; sc.inc = sc.inc ?? 0; sc.azi = sc.azi ?? 0; }
  } else { const v = parseFloat(el.value); if (!isFinite(v)) return; sc[f] = v; }
  recalc();
});
$('#secTbl').addEventListener('click', e => {
  const b = e.target.closest('[data-mv]'); if (!b) return;
  const [i, d] = b.dataset.mv.split(':').map(Number), a = state.manual;
  if (d === 0) a.splice(i, 1);
  else if (i + d >= 0 && i + d < a.length) [a[i], a[i + d]] = [a[i + d], a[i]];
  recalc();
});

/* ================= offsets ================= */
function renderOffsetForms() {
  $('#offList').innerHTML = state.offsets.map((o, i) => `
    <div class="offcard">
      <div class="top"><b style="color:${OFF_COLORS[i % OFF_COLORS.length]}">●</b><input data-oi="${i}" data-of="name" value="${esc(o.name)}" placeholder="Offset well name"><span class="pill" id="offStat${i}"></span><button class="small ghost" data-deloff="${i}">✕</button></div>
      ${cwHtml('off:' + i)}
      <label class="f" style="margin-top:6px;max-width:200px">KB elev (ft ASL)<input type="number" step="any" data-oi="${i}" data-of="kb" value="${o.kb}"></label>
      <label class="f" style="margin-top:6px">Survey: MD, Inc, Azi per line (comma, space or tab; header ignored). Leave blank for a vertical well.
        <textarea data-oi="${i}" data-of="text" placeholder="0, 0, 0&#10;500, 1.2, 135&#10;...">${esc(o.text)}</textarea></label>
      <div class="g2" style="margin-top:6px"><label class="f">Vertical TD if no survey (ft MD)<input type="number" step="any" data-oi="${i}" data-of="td" value="${o.td}"></label>
        <label class="f">Or load a CSV / text file<input type="file" data-offfile="${i}" accept=".csv,.txt,.dat"></label></div>
    </div>`).join('') || '<div class="hint">No outside offset wells added. Other wells on the pad are compared automatically below.</div>';
  $$('#offList [data-cw]').forEach(cwFill);
}
$('#bAddOff').onclick = () => {
  state.offsets.push({ name: 'Offset ' + (state.offsets.length + 1), n: state.surface.n + 400, e: state.surface.e, kb: state.kb, td: 9000, text: '' });
  renderOffsetForms(); recalc();
};
$('#offList').addEventListener('input', e => {
  const el = e.target.closest('[data-oi]'); if (!el) return;
  const o = state.offsets[+el.dataset.oi], f = el.dataset.of;
  if (f === 'name' || f === 'text') o[f] = el.value; else { const v = parseFloat(el.value); if (!isFinite(v)) return; o[f] = v; }
  recalcSoon();
});
$('#offList').addEventListener('click', e => {
  const b = e.target.closest('[data-deloff]'); if (!b) return;
  state.offsets.splice(+b.dataset.deloff, 1); renderOffsetForms(); recalc();
});
$('#offList').addEventListener('change', e => {
  const el = e.target.closest('[data-offfile]'); if (!el || !el.files[0]) return;
  const i = +el.dataset.offfile, rd = new FileReader();
  rd.onload = () => { state.offsets[i].text = String(rd.result); renderOffsetForms(); recalc(); };
  rd.readAsText(el.files[0]);
});
$('#minSep').addEventListener('input', e => { const v = parseFloat(e.target.value); if (isFinite(v)) { state.minSep = v; recalcSoon(); } });

const PAD_COLORS = ['#6a9ada', '#79bc76', '#a78bdc', '#eaa945', '#8a877d', '#4f7fc0', '#5a9a57', '#8466c4'];   // TAH blue, green, purple, amber, grey and darker variants
function offsetRows(o) {
  let st = WP.parseSurveyText(o.text);
  if (!st.length) st = [{ md: 0, inc: 0, azi: 0 }, { md: Math.max(1, o.td), inc: 0, azi: 0 }];
  else if (st[0].md > 0) st.unshift({ md: 0, inc: 0, azi: 0 });
  return WP.computeSurvey(st, { n0: o.n, e0: o.e, kb: o.kb, vsAzi: 0 });
}
function updateOffStats() {
  state.offsets.forEach((o, i) => {
    const el = $('#offStat' + i); if (!el) return;
    const n = WP.parseSurveyText(o.text).length; el.textContent = n ? n + ' stations' : 'vertical to ' + fmt(o.td, 0);
  });
}
const minInRegion = (sp, start) => { let b = null; sp.forEach(x => { if (x.md >= start && (!b || x.d < b.d)) b = x; }); return b; };
/* Clearance verdict for one other well, shared by the alerts chip, the Offsets table and KPIs, and the drilled-path check.
 * Pad and reference wells start one slot apart (often 50 ft) and stay parallel in the vertical hole, so for them:
 *  - nothing above the shallower of the two kickoffs counts;
 *  - until the pair first gets farther apart than the alert distance (they are still fanning out from the pad), being closer
 *    than the alert distance is expected: it only alerts if they close in by more than ERR.padClose ft from their surface spacing;
 *  - after that the normal center-distance and separation-factor limits apply.
 * Outside offsets use the normal limits everywhere. sp = separation rows in plan-MD order; rows = the well's own survey rows.
 * Returns { pad, start, spacing, apartMd, dm (closest in the checked region), dBad (worst row breaking a distance limit),
 *           padClosing (dBad was the pad closing-in test), sm (lowest separation factor), sfBad } or null when nothing is checked. */
function clearanceVerdict(o, sp, kopMd, rows) {
  const pad = o.kind === 'pad' || o.kind === 'ref', start = pad ? Math.min(kopMd, o.kopMd) : -Infinity;
  if ((pad && !isFinite(start)) || !sp || !sp.length) return null;
  const dm = minInRegion(sp, start); if (!dm) return null;
  const lim = state.minSep, a = rows[0], b = o.rows[0];
  const spacing = pad && a && b ? Math.hypot(a.northing - b.northing, a.easting - b.easting) : null;
  let apartMd = -Infinity;
  if (pad) { const f = sp.find(x => x.md >= start && x.d > lim); apartMd = f ? f.md : Infinity; }
  let dBad = null, padClosing = false, sm = null;
  sp.forEach(x => {
    if (x.md < start) return;
    const fanning = pad && x.md < apartMd, bad = fanning ? x.d < spacing - ERR.padClose : x.d < lim;
    if (bad && (!dBad || x.d < dBad.d)) { dBad = x; padClosing = fanning; }
    if (x.sf !== undefined && (!sm || x.sf < sm.sf)) sm = x;
  });
  return { pad, start, spacing, apartMd, dm, dBad, padClosing, sm, sfBad: !!(sm && sm.sf < ERR.sf) };
}
/* "50 ft apart at surface, past 100 ft by MD 3,100" for a pad pair that starts inside the alert distance */
const padNote = v => v && v.pad && v.spacing < state.minSep ? `${fmt(v.spacing, 0)} ft apart at surface` + (isFinite(v.apartMd) ? `, more than ${fmt(state.minSep, 0)} ft apart from MD ${fmt(v.apartMd, 0)}` : '') : '';
/* Pad wells start one slot apart and stay parallel while both are vertical, so only distances from the
 * shallower of the two kickoffs down count toward the alert. */
function offsetWarnings(mm, offs, notes) {
  const out = [], seps = sepAll() || [], fan = [];
  offs.forEach((o, i) => {
    const v = clearanceVerdict(o, seps[i], mm.kopMd, mm.survey); if (!v) return;
    const { dBad, sm } = v;
    const label = o.kind === 'state' ? o.name + ' (state survey)' : o.name, parts = [];
    if (v.pad && v.spacing < state.minSep && isFinite(v.apartMd)) fan.push(label);
    if (dBad && v.padClosing) parts.push(`closes to ${fmt(dBad.d, 0)} ft at MD ${fmt(dBad.md, 0)}, more than ${fmt(ERR.padClose, 0)} ft inside the ${fmt(v.spacing, 0)} ft surface spacing`);
    else if (dBad) parts.push(`center distance ${fmt(dBad.d, 0)} ft at MD ${fmt(dBad.md, 0)} (alert ${fmt(state.minSep, 0)} ft)`);
    if (v.sfBad) parts.push(`separation factor ${fmt(sm.sf, 2)} at MD ${fmt(sm.md, 0)} with ${fmt(sm.d, 0)} ft between centers (alert below ${fmt(ERR.sf, 1)})` + (sm.sf < 1 ? ', error ellipses overlap' : ''));
    if (parts.length) out.push(`${state.name} vs ${label}: ${parts.join('; ')}. See Offsets & clearance.`);
  });
  if (notes && fan.length) notes.push(`Pad wells start inside the ${fmt(state.minSep, 0)} ft alert distance and fan out after kickoff (${fan.join(', ')}). ` +
    `That is not an alert unless they close in by more than ${fmt(ERR.padClose, 0)} ft from their surface spacing; the Offsets & clearance table shows where each passes ${fmt(state.minSep, 0)} ft.`);
  return out;
}
