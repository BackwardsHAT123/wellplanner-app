'use strict';
/* Owns: LOG, GEO, renderGeo, aheadOf. Uses: state, M, recalc, logsOf, css, paneOn (main); P2, draw2D (uncertainty); draw3D (3d); ACT, lineChart (charts). File map and load order: CLAUDE.md "Architecture". */
/* well logs, geosteering, actual survey entry (split from index.html; loaded in order, shares globals) */
/* ================= well logs ================= */
/* logsOf(state) = { curves: [{ name, unit, desc, src, trk, d0, dstep | md, v }] }; trk 0 = hidden, 1..6 = track (tracks are stacked, each with its own Y axis). */
const LOG = { pending: null };
const LOGT = { on: true };
try { LOGT.on = localStorage.getItem('wellplanner.logTops') !== '0'; } catch (e) {}
const LOGZ = { mode: 0, start: null, lo: null, hi: null, lat: false };   // lat: switch to Entire lateral at the next draw   // zoom: mode 0 off, 1 waiting for the start click, 2 waiting for the end click
const LOG_DEF = [[/^(gr|gamma|gamma_?ray|gam|gr_?[a-z0-9]*)$/i, 1], [/^(tg|total_?gas|tgas|gas_?total)$/i, 2], [/^rop[a-z0-9_]*$/i, 3], [/\bmse\b|^mse/i, 4]];
/* Colour bars for log fills: built in here, plus the ones saved from the Fill… editor (wellplanner.fillPresets). `auto` curves get one
 * when imported (and on Reset to default). */
const GR_STOPS = () => [{ v: 55, c: '#ff8040' }, { v: 68, c: '#ffe94d' }, { v: 90, c: '#a8e6a1' }, { v: 105, c: '#0080ff' }, { v: 115, c: '#8e44ad' }];
const FILL_BUILTIN = [
  { name: 'Gamma ray (current set-up)', stops: GR_STOPS },
  { name: 'Gamma ray (Dilts 21-12-13 set-up)', stops: () => [{ v: 55, c: '#ffc524' }, { v: 68, c: '#ffe94d' }, { v: 85, c: '#94e48b' }, { v: 95, c: '#0581f5' }, { v: 115, c: '#8e44ad' }] },
  { name: 'RockMSE colour index (10K to 180K psi)', auto: /rock_?mse/i, stops: () => [[10000, '#ff0000'], [24400, '#ff6500'], [41600, '#ffe800'], [59000, '#93c900'], [76300, '#0e8600'], [93600, '#00b770'], [110800, '#00faf6'], [128200, '#0086ff'], [145500, '#0000ff'], [162700, '#7b00ff'], [180000, '#ff00ff']].map(([v, c]) => ({ v, c })) },
  { name: 'Total gas (white to red)', stops: () => [{ v: 100, c: '#ffffff' }, { v: 1500, c: '#ff8080' }, { v: 3000, c: '#ff0000' }] },
  { name: 'Total gas (Dilts 21-12-13 set-up)', stops: () => [{ v: 100, c: '#fbacac' }, { v: 2500, c: '#fc0303' }] }];
const FILL_KEY = 'wellplanner.fillPresets';
const fillUser = () => { try { const l = JSON.parse(localStorage.getItem(FILL_KEY)); if (Array.isArray(l)) return l; } catch (e) {} return []; };
const fillAll = () => FILL_BUILTIN.map(p => ({ name: p.name, stops: p.stops(), builtin: true, auto: p.auto })).concat(fillUser());
const fillPresetFor = name => FILL_BUILTIN.find(p => p.auto && p.auto.test(String(name).trim()));
function defaultFill(c, g) {                  // gamma ray and RockMSE get their colour bars; other curves a plain two-colour ramp across their own range
  if (g === 0) return { on: true, alpha: 0.85, stops: GR_STOPS() };
  const p = fillPresetFor(c.name); if (p) return { on: true, alpha: 0.85, stops: p.stops() };
  const v = c.v.filter(x => x !== null).sort((a, b) => a - b), lo = v[Math.floor(v.length * 0.05)] || 0, hi = v[Math.floor(v.length * 0.95)] || lo + 1;
  return { on: true, alpha: 0.85, stops: [{ v: +lo.toFixed(2), c: '#ffe94d' }, { v: +(hi > lo ? hi : lo + 1).toFixed(2), c: '#8e44ad' }] };
}
const logGroup = name => LOG_DEF.findIndex(d => d[0].test(String(name).trim()));
/* Axis used when a curve has no scale of its own: gamma ray 0-200 API, total gas on a log scale from 100 units. */
function defaultScale(c) { const g = logGroup(c.name); return g === 0 ? { min: 0, max: 200 } : g === 1 ? { min: 100, max: null, log: true } : null; }
const LOG_RED = '#e53935';
function logColor(c, i) {                     // own colour if set; else GR follows the theme ink (black in light mode, white in dark), TG is red, the rest use the palette
  if (c.color === 'ink') return css('--ink');   // follows the theme, like gamma
  if (c.color) return c.color;
  const g = logGroup(c.name); if (g === 0) return css('--ink'); if (g === 1) return LOG_RED;
  const p = logColors(); return p[i % p.length];
}
const logColors = () => [css('--good'), css('--accent'), css('--blue'), css('--ink'), css('--amber'), css('--warn')];
const logMsg = t => { $('#logMsg').textContent = t || ''; };
function renderLogPick() {
  const box = $('#logPick'), p = LOG.pending; box.hidden = !p; if (!p) { box.innerHTML = ''; return; }
  const seen = new Set();
  box.innerHTML = `<div class="hint" style="margin:6px 0">${esc(p.src)}${p.r.well ? ' · ' + esc(p.r.well) : ''} · ${p.r.depth.length.toLocaleString()} depth rows, MD ${fmt(p.r.depth[0], 1)} to ${fmt(p.r.depth[p.r.depth.length - 1], 1)} ft${p.r.toFeet !== 1 ? ' (converted from metres)' : ''}. Tick the curves to import.</div>` +
    `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:6px 12px" class="chkcol">` +
    p.r.curves.map((c, i) => { const g = logGroup(c.mnem), on = g >= 0 && !seen.has(g); if (on) seen.add(g);
      return `<label class="chk"><input type="checkbox" data-lp="${i}"${on ? ' checked' : ''}><span><b>${esc(c.mnem)}</b>${c.unit ? ' (' + esc(c.unit) + ')' : ''}${c.desc ? ' <span class="mut">' + esc(c.desc) + '</span>' : ''}${c.depth ? ` <span class="mut">MD ${fmt(c.depth[0], 1)} to ${fmt(c.depth[c.depth.length - 1], 1)}</span>` : ''}</span></label>`; }).join('') +
    `</div><div class="toolbar" style="margin-top:8px"><button class="small primary" id="bLogGo">Import selected</button><button class="small" id="bLogAll">All</button><button class="small" id="bLogNone">None</button><button class="small" id="bLogCancel">Cancel</button></div>`;
}
function setLogOpen(open, save) {
  $('#logBody').hidden = !open; $('#logArrow').textContent = open ? '▾' : '▸'; $('#logHead').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (save) { try { localStorage.setItem('wellplanner.logOpen', open ? '1' : '0'); } catch (e) {} }
}
$('#logHead').onclick = () => setLogOpen($('#logBody').hidden, true);
$('#logHead').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setLogOpen($('#logBody').hidden, true); } };
{ let o = true; try { o = localStorage.getItem('wellplanner.logOpen') !== '0'; } catch (e) {} setLogOpen(o, false); }
function renderLogs() {
  { const L = logsOf(state), n = L ? L.curves.length : 0; $('#logCount').textContent = n ? n + ' curve' + (n === 1 ? '' : 's') : 'no logs'; }
  renderLogPick();
  $('#geoMap').checked = state.geoMap !== false;   // TVD chart map switch, kept in this panel
  { const v = geoCurveAlpha(); $('#geoCurveAlpha').value = v; $('#geoCurveAlphaV').textContent = Math.round(v * 100) + '%'; $('#geoCurveAlpha').disabled = !state.geoCurve; }
  renderTgt();
  if (typeof renderSeis === 'function') renderSeis();
  const L = logsOf(state), cs = L ? L.curves : [];
  $('#bLogClear').hidden = !cs.length;
  const opts = t => ['<option value="0">Hidden</option>'].concat([1, 2, 3, 4, 5, 6].map(k => `<option value="${k}"${k === t ? ' selected' : ''}>Track ${k}</option>`)).join('').replace('<option value="0">', `<option value="0"${t === 0 ? ' selected' : ''}>`);
  const col = logColors();
  $('#logCurves').innerHTML = cs.length ? `<div style="display:grid;grid-template-columns:auto 1fr auto auto auto auto;gap:6px 12px;align-items:center;margin-top:8px;font-size:14px">` +
    cs.map((c, i) => { const r = WP.logRange(c);
      return `<span style="display:inline-block;width:14px;height:3px;background:${logColor(c, i)}"></span><span><b>${esc(c.name)}</b>${c.unit ? ' (' + esc(c.unit) + ')' : ''} <span class="mut">MD ${fmt(r[0], 0)} to ${fmt(r[1], 0)} · ${c.v.length.toLocaleString()} samples · ${esc(c.src || '')}</span></span>` +
        `<select data-lt="${i}" style="width:auto">${opts(c.trk | 0)}</select><button class="small" data-ls="${i}" title="Axis range, direction, log scale and line colour">Scale…</button>` +
        `<button class="small" data-lf="${i}" title="Colour fill under the curve" style="display:flex;gap:6px;align-items:center">Fill…${c.fill && c.fill.on ? `<span style="display:inline-block;width:34px;height:10px;border-radius:2px;background:${fillCss(c.fill, 34)}"></span>` : ''}</button><button class="small ghost" data-ld="${i}" title="Remove this curve">×</button>`; }).join('') + `</div>` : '';
}
/* Right end of the Geosteering x axis when not zoomed: the logs, or the bit if that is deeper (last actual station or the end of its
 * projection), plus room past it for the target line to run on ahead of the bit: 5% of the span on screen, at least GEO_AHEAD ft.
 * With no actual survey, 2% past the logs. */
const GEO_AHEAD = 300;
function geoHi(logHi, lo) {
  if (!ACT.rows) return logHi + Math.max(5, (logHi - (lo != null ? Math.min(lo, logHi) : 0)) * 0.02);
  const pj = aheadOf(), bit = pj ? pj.proj.rows[pj.proj.rows.length - 1].md : ACT.rows[ACT.rows.length - 1].md;
  const top = Math.max(logHi, bit), from = lo != null ? lo : ACT.rows[0].md;
  return top + Math.max(GEO_AHEAD, (top - Math.min(from, top)) * 0.05);
}
function drawLogs() {
  const wrap = $('#logPlot'), box = $('#logTracks'), L = logsOf(state), cs = L ? L.curves.filter(c => c.trk > 0) : [];
  if (!cs.length) return;
  const tr = [...new Set(cs.map(c => c.trk))].sort((a, b) => a - b), key = tr.join(',');
  if (box.dataset.key === key) tr.forEach((t, i) => { box.children[i].style.height = GEO.trackH(i, tr.length) + 'px'; });
  if (box.dataset.key !== key) { box.innerHTML = tr.map((t, i) => `<canvas class="ltk" id="cvLog${i}" style="height:${GEO.trackH(i, tr.length)}px;cursor:crosshair"></canvas>`).join(''); box.dataset.key = key; }
  const rg = cs.map(c => WP.logRange(c)), f0 = Math.min(...rg.map(r => r[0])); GEO.full = [f0, geoHi(Math.max(...rg.map(r => r[1])), f0)];   // unzoomed range (wheel zoom stops there)
  const lo = LOGZ.lo != null ? LOGZ.lo : f0, hi = LOGZ.hi != null ? LOGZ.hi : geoHi(Math.max(...rg.map(r => r[1])), lo), col = logColors();
  logZoomUi();   // x axis spans the displayed log data
  const topMarks = LOGT.on && state.tops ? WP.formationMds(topsEff(), ACT.rows || M.survey, state.surface).filter(t => t.md !== null && t.md >= lo && t.md <= hi).map(t => ({ x: t.md, name: t.name })) : [];
  const anyRight = tr.some(t => cs.filter(c => c.trk === t).length > 1);
  tr.forEach((t, i) => {
    const own = cs.filter(c => c.trk === t), stk = own.filter(c => c.stack > 0).sort((a, b) => a.stack - b.stack), rest = own.filter(c => !(c.stack > 0));
    const ss = [];
    if (stk.length) {          // stacked curves (gas composition) piled up from the left axis, the rest on the right axis
      const sb = WP.stackBands(stk, lo, hi, 1500), sc = (stk.find(c => c.scale) || {}).scale || { min: 0, max: 100 };
      stk.forEach((c, k) => { const pts = sb.md.map((m, j) => [m, sb.cum[k][j]]);
        ss.push({ name: c.name, label: c.name, color: css('--ink'), labelColor: logColor(c, L.curves.indexOf(c)), bandColor: logColor(c, L.curves.indexOf(c)), width: 1, noLegend: true, scale: sc, pts, band: k ? sb.md.map((m, j) => [m, sb.cum[k - 1][j]]) : sb.md.map(m => [m, 0]) }); });
    }
    rest.forEach((c, k) => ss.push({ name: c.name + (c.unit ? ' (' + c.unit + ')' : ''), label: c.name, color: logColor(c, L.curves.indexOf(c)), axis: stk.length || k === 1 ? 'right' : 'left', scale: c.scale || defaultScale(c), fill: c.fill && c.fill.on ? c.fill : null, pts: WP.logSeries(c, lo, hi, 1500) }));
    lineChart('cvLog' + i, { padRight: anyRight, tops: topMarks, topsBehind: hi - lo > GEO_TOPS_OVER, topLabels: i === 0, xl: 'Measured depth (ft)', hideX: i < tr.length - 1, right: rest.length > 1 || (stk.length > 0 && rest.length > 0), xrange: [lo, hi], vlines: LOGZ.mode === 2 ? [{ x: LOGZ.start, color: css('--accent') }] : [], dropLines: true, axisLabels: true, cursorTop: i === 0, cursor: ACT.hov ? ACT.hov.md : null,
      series: ss });
  });
  drawGeoTvd(lo, hi, anyRight);
}
function fillCss(f, w, lo, hi) {            // CSS gradient of a colour ramp, spanning lo..hi (default: the stops, padded)
  const st = f.stops; if (!st.length) return 'none';
  const a = lo == null ? st[0].v : lo, b = hi == null ? st[st.length - 1].v : hi, sp = b - a || 1;
  return 'linear-gradient(to right,' + st.map(s => `${s.c} ${Math.max(0, Math.min(100, (s.v - a) / sp * 100)).toFixed(1)}%`).join(',') + ')';
}
function openScaleEditor(idx) {
  const cv = logsOf(state).curves[idx], snap = JSON.stringify([cv.scale || null, cv.color || null, cv.stack || 0]), sc = cv.scale || (cv.scale = defaultScale(cv) || {});
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px';
  ov.innerHTML = `<div style="background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:16px 18px;max-width:420px;width:100%;box-shadow:0 10px 40px rgba(0,0,0,.4)">
    <h3 style="margin:0 0 4px">Scale · ${esc(cv.name)}${cv.unit ? ' (' + esc(cv.unit) + ')' : ''}</h3>
    <div class="hint" style="margin:0 0 8px">Leave a limit blank for automatic. If two curves share a track, the first sets the left axis and the second the right axis.</div>
    <div class="g2"><label class="f">Axis minimum<input type="number" step="any" id="scMin"></label><label class="f">Axis maximum<input type="number" step="any" id="scMax"></label></div>
    <div class="chkcol" style="margin-top:8px"><label class="chk"><input type="checkbox" id="scLog"><span>Logarithmic scale (values of zero or less sit at the bottom)</span></label><label class="chk"><input type="checkbox" id="scRev"><span>Reverse the axis (larger values lower down)</span></label></div>
    <label class="f" style="margin-top:8px">Stack position (0 = not stacked)<input type="number" min="0" step="1" id="scStk"></label><div class="hint" style="margin:2px 0 0">Curves on the same track with a stack position are drawn as bands piling up from the axis (gas fractions): 1 sits against the axis, then 2, 3 and so on, each in its line colour.</div>
    <div style="display:flex;gap:10px;align-items:center;margin-top:10px;font-size:14px"><span>Line colour</span><input type="color" id="scCol" style="width:44px;height:30px;padding:0"><button class="small" id="scColDef">Use default</button></div>
    <div class="toolbar" style="margin-top:12px"><span class="grow"></span><button id="scCancel">Cancel</button><button class="primary" id="scDone">Done</button></div></div>`;
  document.body.appendChild(ov);
  const $e = q => ov.querySelector(q), live = () => { touchLogs(state); autosave(); renderLogs(); drawGeo(); renderProfile(); };
  $e('#scMin').value = sc.min != null ? sc.min : ''; $e('#scMax').value = sc.max != null ? sc.max : ''; $e('#scLog').checked = !!sc.log; $e('#scRev').checked = !!sc.rev;
  const curCol = () => { const c = logColor(cv, idx); return /^#[0-9a-f]{6}$/i.test(c) ? c : '#' + (c.match(/\d+/g) || [128, 128, 128]).slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join(''); };
  $e('#scCol').value = curCol(); $e('#scStk').value = cv.stack || 0;
  $e('#scStk').oninput = e => { const n = Math.round(+e.target.value); if (n > 0) cv.stack = n; else delete cv.stack; live(); };
  const read = () => { const n = id => { const v = parseFloat($e(id).value); return isFinite(v) ? v : null; }; sc.min = n('#scMin'); sc.max = n('#scMax'); sc.log = $e('#scLog').checked; sc.rev = $e('#scRev').checked; live(); };
  ['#scMin', '#scMax'].forEach(q => $e(q).oninput = read); ['#scLog', '#scRev'].forEach(q => $e(q).onchange = read);
  $e('#scCol').oninput = e => { cv.color = e.target.value; live(); };
  $e('#scColDef').onclick = () => { delete cv.color; $e('#scCol').value = curCol(); live(); };
  $e('#scCancel').onclick = () => { const o = JSON.parse(snap); if (o[0]) cv.scale = o[0]; else delete cv.scale; if (o[1]) cv.color = o[1]; else delete cv.color; if (o[2]) cv.stack = o[2]; else delete cv.stack; ov.remove(); live(); };
  $e('#scDone').onclick = () => { if (sc.min == null && sc.max == null && !sc.log && !sc.rev && !defaultScale(cv)) delete cv.scale; ov.remove(); live(); };   // a curve with a default keeps an empty (automatic) scale, so clearing it does not snap back
}
function openFillEditor(idx) {
  const cv = logsOf(state).curves[idx], snap = JSON.stringify(cv.fill || null);
  if (!cv.fill) cv.fill = Object.assign(defaultFill(cv, logGroup(cv.name) === 0 ? 0 : -1), { on: false });
  const f = cv.fill, g = logGroup(cv.name) === 0 ? 0 : -1;
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:center;justify-content:center;padding:16px';
  ov.innerHTML = `<div style="background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:12px;padding:16px 18px;max-width:520px;width:100%;max-height:90vh;overflow:auto;box-shadow:0 10px 40px rgba(0,0,0,.4)">
    <h3 style="margin:0 0 8px">Colour fill · ${esc(cv.name)}${cv.unit ? ' (' + esc(cv.unit) + ')' : ''}</h3>
    <label class="chk"><input type="checkbox" id="feOn"><span>Fill under the curve</span></label>
    <div style="display:flex;gap:6px;align-items:center;margin-top:8px"><select id="fePre" style="flex:1;min-width:0"></select><button class="small" id="feSavePre" title="Keep this colour bar for other curves">Save as…</button><button class="small ghost" id="feDelPre">Delete</button></div>
    <div style="margin:10px 0 2px;font-size:14px;color:var(--muted)">Colour bar · click it to add a marker at that value</div>
    <div id="feBar" style="position:relative;height:30px;border-radius:6px;border:1px solid var(--line);cursor:copy"></div>
    <div id="feMarks" style="position:relative;height:16px"></div>
    <div id="feRows" style="display:grid;grid-template-columns:1fr auto auto;gap:6px 10px;align-items:center;margin-top:6px;font-size:14px"></div>
    <div style="margin-top:8px;display:flex;gap:10px;align-items:center;font-size:14px"><span>Opacity</span><input type="range" id="feAlpha" min="0.2" max="1" step="0.05" style="flex:1"><span id="feAlphaV" style="width:34px;text-align:right"></span></div>
    <div class="toolbar" style="margin-top:12px"><button class="small" id="feAdd">Add marker</button><button class="small" id="feReset">Reset to default</button><span class="grow"></span><button id="feCancel">Cancel</button><button class="primary" id="feDone">Done</button></div></div>`;
  document.body.appendChild(ov);
  const $e = q => ov.querySelector(q), span = () => { const a = f.stops[0].v, b = f.stops[f.stops.length - 1].v, p = (b - a) * 0.12 || 5; return [a - p, b + p]; };
  const live = () => { touchLogs(state); autosave(); renderLogs(); drawGeo(); renderProfile(); };
  function bar() {
    const [lo, hi] = span(); $e('#feBar').style.background = fillCss(f, 0, lo, hi);
    $e('#feMarks').innerHTML = f.stops.map(s => `<div title="${s.v}" style="position:absolute;left:${(s.v - lo) / (hi - lo) * 100}%;top:0;transform:translateX(-50%);width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:10px solid ${s.c};filter:drop-shadow(0 0 1px #000)"></div><div style="position:absolute;left:${(s.v - lo) / (hi - lo) * 100}%;top:0;transform:translateX(-50%);font-size:14px;color:var(--muted);padding-top:9px">${s.v}</div>`).join('');
  }
  function rows() {
    f.stops.sort((a, b) => a.v - b.v);
    $e('#feRows').innerHTML = f.stops.map((s, i) => `<label class="f" style="margin:0;font-size:14px">${i === 0 ? 'Start value (and below)' : i === f.stops.length - 1 ? 'End value (and above)' : 'Marker value'}<input type="number" step="any" data-sv="${i}" value="${s.v}"></label><input type="color" data-sc="${i}" value="${s.c}" style="width:44px;height:30px;padding:0;margin-top:14px"><button class="small ghost" data-sd="${i}" style="margin-top:14px"${f.stops.length < 2 ? ' disabled' : ''}>×</button>`).join('');
    bar();
  }
  const sync = () => { $e('#feOn').checked = !!f.on; $e('#feAlpha').value = f.alpha == null ? 0.85 : f.alpha; $e('#feAlphaV').textContent = Math.round((f.alpha == null ? 0.85 : f.alpha) * 100) + '%'; rows(); live(); };
  const pres = () => fillAll(), preFill = sel => { $e('#fePre').innerHTML = '<option value="">Colour bar presets…</option>' + pres().map((p, i) => `<option value="${i}">${esc(p.name)}${p.builtin ? '' : ' (mine)'}</option>`).join(''); if (sel != null) $e('#fePre').value = sel; $e('#feDelPre').disabled = !(sel != null && sel !== '' && !pres()[+sel].builtin); };
  preFill();
  $e('#fePre').onchange = e => { const p = pres()[+e.target.value]; preFill(e.target.value); if (!p) return; f.stops = JSON.parse(JSON.stringify(p.stops)); f.on = true; sync(); };
  $e('#feSavePre').onclick = () => { const name = (prompt('Name for this colour bar?') || '').trim(); if (!name) return; const u = fillUser().filter(p => p.name !== name); u.push({ name, stops: JSON.parse(JSON.stringify(f.stops)) });
    try { localStorage.setItem(FILL_KEY, JSON.stringify(u)); } catch (x) {} preFill(String(FILL_BUILTIN.length + u.length - 1)); };
  $e('#feDelPre').onclick = () => { const i = +$e('#fePre').value - FILL_BUILTIN.length, u = fillUser(); if (!(i >= 0 && i < u.length)) return; u.splice(i, 1); try { localStorage.setItem(FILL_KEY, JSON.stringify(u)); } catch (x) {} preFill(); };
  $e('#feOn').onchange = e => { f.on = e.target.checked; live(); };
  $e('#feAlpha').oninput = e => { f.alpha = +e.target.value; $e('#feAlphaV').textContent = Math.round(f.alpha * 100) + '%'; live(); };
  $e('#feRows').addEventListener('input', e => { const c = e.target.closest('[data-sc]'); if (c) { f.stops[+c.dataset.sc].c = c.value; f.on = true; $e('#feOn').checked = true; bar(); live(); } });
  $e('#feRows').addEventListener('change', e => { const v = e.target.closest('[data-sv]'); if (v && isFinite(parseFloat(v.value))) { f.stops[+v.dataset.sv].v = parseFloat(v.value); f.on = true; sync(); } });
  $e('#feRows').addEventListener('click', e => { const d = e.target.closest('[data-sd]'); if (d && f.stops.length > 1) { f.stops.splice(+d.dataset.sd, 1); sync(); } });
  $e('#feBar').onclick = e => {
    const r = e.currentTarget.getBoundingClientRect(), [lo, hi] = span(), v = +(lo + (e.clientX - r.left) / r.width * (hi - lo)).toFixed(1);
    const c = colorAt(f.stops, v), hx = c[0] === '#' ? c : '#' + c.match(/\d+/g).slice(0, 3).map(x => (+x).toString(16).padStart(2, '0')).join('');
    f.stops.push({ v, c: hx }); f.on = true; sync();
  };
  $e('#feAdd').onclick = () => { const a = f.stops[f.stops.length - 1]; f.stops.push({ v: +(a.v + 10).toFixed(1), c: a.c }); sync(); };
  $e('#feReset').onclick = () => { const d = defaultFill(cv, g); f.stops = d.stops; f.alpha = d.alpha; f.on = true; sync(); };
  $e('#feCancel').onclick = () => { const o = JSON.parse(snap); if (o) cv.fill = o; else delete cv.fill; ov.remove(); live(); };
  $e('#feDone').onclick = () => ov.remove();
  sync();
}
/* TVD (Y, increasing downward) against MD, on the same MD axis and margins as the log tracks */
function drawGeoTvd(lo, hi, anyRight) {
  const sv = ACT.rows, pl = M.survey;
  if (!sv && !pl) return;
  $('#cvGeoTvd').style.height = GEO.tvdH + 'px';
  const clip = rows => { const k = rows.filter(r => r.md >= lo && r.md <= hi), i0 = rows.findIndex(r => r.md >= lo), i1 = rows.length - 1 - [...rows].reverse().findIndex(r => r.md <= hi);
    return (i0 > 0 ? [rows[i0 - 1]] : []).concat(k, i1 >= 0 && i1 < rows.length - 1 ? [rows[i1 + 1]] : []).map(r => [r.md, r.tvd]); };
  const series = [];
  // plan first so the thicker actual path is drawn over it
  if (pl) series.push({ name: 'Plan TVD', color: css('--accent'), width: 3, scale: sv ? null : { rev: true, fit: true }, pts: clip(pl) });
  if (sv) series.push({ name: 'Actual TVD', color: css('--ink'), width: 3.5, scale: { rev: true, fit: true }, pts: clip(sv) });
  const pj = sv && aheadOf(); if (pj) series.push({ name: 'Projected TVD', color: css('--ink'), dash: [6, 4], width: 2, scale: null, pts: [[sv[sv.length - 1].md, sv[sv.length - 1].tvd]].concat(pj.proj.rows.map(r => [r.md, r.tvd])) });
  const tops = topsEff().filter(t => isFinite(t.tvd)).sort((x, y) => x.tvd - y.tvd), path = sv || pl;
  const zs = $('#geoZone'), want = state.geoZone && tops.some(t => t.name === state.geoZone) ? state.geoZone : '';
  if (zs.dataset.sig !== tops.map(t => t.name).join('|')) { zs.dataset.sig = tops.map(t => t.name).join('|'); zs.innerHTML = '<option value="">none</option>' + tops.map(t => `<option>${t.name.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</option>`).join(''); }
  zs.value = want; zs.disabled = !tops.length;
  geoCurvePick();
  const kmd = path.filter(r => r.md >= lo && r.md <= hi).map(r => r.md);
  tops.forEach(t => series.push({ name: t.name, tag: t.name, color: t.name === want ? css('--good') : css('--muted'), dash: t.name === want ? [8, 4] : [4, 3], width: t.name === want ? 2.5 : 1, noScale: true, noLegend: true,
    pts: (kmd.length ? kmd : [lo, hi]).map(md => { const r = WP.planAtMd(path, md); return [md, WP.topTvdAt(t, r.northing, r.easting, state.surface)]; }) }));
  const land = geoLandMd(path, !!sv), z = want ? WP.inZone(path, tops, state.surface, want, land, null) : null, ft = v => Math.round(v).toLocaleString();
  GEO.zone = want ? { name: want, z } : null; geoZoneKpi();
  $('#geoZoneStat').textContent = z && z.total ? `In zone ${(100 * z.inside / z.total).toFixed(1)}% · ${ft(z.inside)} ft  (above ${ft(z.above)} ft, below ${ft(z.below)} ft, ${land != null ? 'landing ' + ft(land) : 'MD ' + ft(path[0].md)} to TD ${ft(path[path.length - 1].md)})` : '';
  // the path the curve rides on and the map marker follows: actual survey plus its projection to the bit, else the plan
  const along = sv ? sv.concat(pj ? pj.proj.rows.filter(r => r.md > sv[sv.length - 1].md) : []) : pl;
  const band = geoTgtSeries(series, along, pl, lo, hi);
  { // room below the bit (or the bottom of the live target window, if deeper) so the legend along the bottom does not cover them:
    // a hidden point GEO_BELOW of the TVD span on screen (at least 10 ft) further down, when the bit is on screen
    const bit = along && along.length ? along[along.length - 1] : null, vis = (sv || pl).filter(r => r.md >= lo && r.md <= hi).map(r => r.tvd);
    if (bit && bit.md >= lo && bit.md <= hi && vis.length) {
      const deep = Math.max(bit.tvd, ...(band ? band.bot.map(p => p[1]) : [])), span = deep - Math.min(...vis, ...(band ? band.top.map(p => p[1]) : []));
      series.push({ name: '', color: 'transparent', noLegend: true, pts: [[bit.md, deep + Math.max(10, span * GEO_BELOW)]] });
    }
  }
  lineChart('cvGeoTvd', { xl: 'Measured depth (ft)', xrange: [lo, hi], padRight: anyRight, dropLines: true, cursor: ACT.hov ? ACT.hov.md : null, series,
    under: (g, P) => { if (typeof seisUnder === 'function') seisUnder(g, P); if (band) geoTgtBand(g, P, band); } });
  const cv = $('#cvGeoTvd'); if (!cv._lc || !cv.offsetParent) return;
  const g = cv.getContext('2d'); g.save(); g.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
  geoCurveOnPath(g, cv._lc, along, lo, hi);
  // series drawn again over the curve band (same dashes, colours and names as below)
  const over = list => { const lc = cv._lc; g.save(); g.beginPath(); g.rect(lc.m.l, lc.m.t, lc.iw, lc.ih); g.clip();
    list.forEach(s => { if (!s.pts.length) return; g.strokeStyle = s.color; g.lineWidth = s.width || 1; g.setLineDash(s.dash || []); g.beginPath();
      s.pts.forEach((p, i) => i ? g.lineTo(lc.X(p[0]), lc.Y(p[1])) : g.moveTo(lc.X(p[0]), lc.Y(p[1]))); g.stroke(); g.setLineDash([]);
      if (!s.tag) return;
      const y = lc.Y(s.pts[0][1]); g.fillStyle = s.color; g.textAlign = 'left'; g.font = '10px -apple-system,Segoe UI,system-ui,sans-serif'; g.fillText(s.tag, Math.max(lc.X(s.pts[0][0]), lc.m.l) + 4, y - 3); });
    g.restore(); };
  if (hi - lo <= GEO_TOPS_OVER && state.geoCurve) over(series.filter(s => s.tag && !s.tgt));   // zoomed in: tops back over the curve
  if (state.geoCurve) over(series.filter(s => s.tgt));                                          // target lines always on top of the log
  if (state.geoMap !== false) geoMapInset(g, cv._lc, sv, pl, along, lo, hi);
  g.restore();
}
/* Wellsite geologist's target lines (state.tgtLines, parsed by WP.parseTgtLines) as TVD chart series: each shown line at the vertical
 * section of the wellbore at each MD (actual plus projection, then the plan past its end), from the MD it was issued at. In MD order,
 * the deepest-issued shown line is the live target: thick magenta, named, window shaded with dashed edges, on to TD. Older shown
 * lines are thin dashed and stop where the next one takes over. Returns the live window's edges for geoTgtBand, or null. */
const TGT_COL = '#d946ef';
function geoTgtSeries(series, along, pl, lo, hi) {
  const ts = WP.tgtOrder(state.tgtLines);   // by issue MD; no MD: as pasted, first
  if (!ts.length || !along || !along.length) return null;
  // VS as the geologist measures it: from the surface location toward the plan's TD (BHL), so "TVD @ VS=0" is the TVD where
  // the wellbore passes the surface location in that direction (not at the MD the line was issued at; the MD only says from
  // where the line is drawn). This is independent of the well's own VS azimuth (on a hook well that
  // follows the build toward the heel and runs negative along the lateral). Past the actual's end the plan carries on, shifted to
  // meet it, so the line has no jump where the projection stops.
  const ref = pl && pl.length > 1 ? pl : along, o = ref[0], A = WP.tgtAzimuth(ref);
  const vsOf = r => (r.n - o.n) * Math.cos(A) + (r.e - o.e) * Math.sin(A);
  const end = along[along.length - 1].md, more = pl && pl.length && pl[pl.length - 1].md > end ? pl.filter(r => r.md > end) : [];
  const shift = more.length ? vsOf(along[along.length - 1]) - vsOf(WP.planAtMd(pl, end)) : 0;
  const path = along.map(r => ({ md: r.md, vs: vsOf(r) })).concat(more.map(r => ({ md: r.md, vs: vsOf(r) + shift })));
  const vsAt = md => { let i = path.findIndex(r => r.md >= md); if (i <= 0) return path[i < 0 ? path.length - 1 : 0].vs; const p = path[i - 1], q = path[i]; return p.vs + (md - p.md) / (q.md - p.md) * (q.vs - p.vs); };
  GEO.tgtAz = WP.norm360(A * 180 / Math.PI);
  const span = (a, b) => [a].concat(path.filter(r => r.md > a && r.md < b).map(r => r.md), [b]);
  let band = null;
  ts.forEach((t, k) => {
    const live = k === ts.length - 1, nx = ts[k + 1], a = Math.max(lo, t.md != null ? t.md : -Infinity), b = Math.min(hi, !live && nx.md != null ? nx.md : Infinity);
    if (!(b > a)) return;
    const mds = span(a, b), vs = mds.map(vsAt), line = d => mds.map((md, i) => [md, WP.tgtTvd(t, vs[i]) + d]);
    if (!live) { series.push({ name: t.name, tag: t.name, tgt: true, color: TGT_COL, dash: [3, 4], width: 1, noScale: true, noLegend: true, pts: line(0) }); return; }
    if (t.up != null && t.dn != null) {
      band = { top: line(-t.up), bot: line(t.dn) };
      series.push({ name: '', tgt: true, color: TGT_COL, dash: [5, 3], width: 1, noLegend: true, pts: band.top }, { name: '', tgt: true, color: TGT_COL, dash: [5, 3], width: 1, noLegend: true, pts: band.bot });   // the live window widens the TVD range so it is never cut off
    }
    series.push({ name: t.name, tag: t.name, tgt: true, color: TGT_COL, width: 2.5, pts: line(0) });
  });
  return band;
}
/* Shades the live target's window behind the curves (lineChart's under hook). */
function geoTgtBand(g, P, b) {
  g.save(); g.fillStyle = TGT_COL; g.globalAlpha = 0.13; g.beginPath();
  b.top.forEach((p, i) => i ? g.lineTo(P.X(p[0]), P.Y(p[1])) : g.moveTo(P.X(p[0]), P.Y(p[1])));
  [...b.bot].reverse().forEach(p => g.lineTo(P.X(p[0]), P.Y(p[1]))); g.closePath(); g.fill(); g.restore();
}
/* Target lines card in the Well logs panel: one row per line, newest last, with a show switch and remove. */
/* Vertical distance from the live target line at every foot of MD (WP.tgtDistance): actual survey plus projection to the bit, or
 * the plan when there is no actual survey. Cached on the path and the lines, since hovering redraws the charts every frame. */
let GEO_DIST = { key: '', rows: [] };
function geoDistRows(along, pl) {
  if (!along || along.length < 2 || !WP.tgtOrder(state.tgtLines).length) return [];
  const ref = pl && pl.length > 1 ? pl : along, A = WP.tgtAzimuth(ref), actEnd = ACT.rows ? ACT.rows[ACT.rows.length - 1].md : null, b = along[along.length - 1];
  const key = [along.length, along[0].md, b.md, b.tvd, b.n, b.e, A, actEnd, JSON.stringify(state.tgtLines)].join('|');
  if (GEO_DIST.key !== key) GEO_DIST = { key, rows: WP.tgtDistance(along, A, state.tgtLines, 1, actEnd), az: WP.norm360(A * 180 / Math.PI) };
  return GEO_DIST.rows;
}
/* The wellbore path the target distance is measured on: actual survey plus its projection to the bit, else the plan. */
function geoAlong() {
  const sv = ACT.rows, pj = sv && aheadOf();
  return sv ? sv.concat(pj ? pj.proj.rows.filter(r => r.md > sv[sv.length - 1].md) : []) : M.survey;
}
/* Distance to target line window, opened from its rail button on the Geosteering tab: a floating window (drag it by its title,
 * resize from the corner) with the chart and Export CSV. + above the live target line, - below; each line's window shaded; a dashed
 * magenta line where a newer line takes over. Own MD zoom (wheel, double-click for all), shared hover marker. */
const TDW = { lo: null, hi: null, full: null };
function tgtWinOpen(on) {
  const w = $('#tgtDistWin'); w.hidden = !on;
  const b = $('#rail .railbtn[data-view="tgtdist"]'); if (b) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); }
  if (on) drawTgtWin();
}
function drawTgtWin() {
  const w = $('#tgtDistWin'); if (w.hidden) return;
  const rows = geoDistRows(geoAlong(), M.survey), msg = $('#tgtWinMsg'), cv = $('#cvTgtDist');
  msg.hidden = rows.length > 0; cv.hidden = !rows.length; $('#bTgtWinCsv').disabled = !rows.length;
  if (!rows.length) { $('#tgtWinStat').textContent = ''; return; }
  const f0 = rows[0].md, f1 = rows[rows.length - 1].md; TDW.full = [f0, Math.max(f1, f0 + 10)];
  if (TDW.lo != null && (TDW.lo < f0 || TDW.hi > f1 || TDW.hi - TDW.lo < 10)) TDW.lo = TDW.hi = null;
  const lo = TDW.lo != null ? TDW.lo : TDW.full[0], hi = TDW.hi != null ? TDW.hi : TDW.full[1];
  const vis = rows.filter(r => r.md >= lo - 1 && r.md <= hi + 1), ink = css('--ink'), ft1 = v => (Math.abs(v) < 0.05 ? 0 : v).toFixed(1);
  const pts = src => vis.filter(r => r.src === src).map(r => [r.md, r.above]), lastAct = vis.filter(r => r.src === 'actual').pop();
  const series = [];
  ['plan', 'actual', 'projected'].forEach(src => { const p = pts(src); if (src === 'projected' && p.length && lastAct) p.unshift([lastAct.md, lastAct.above]);
    if (p.length > 1 || (src !== 'projected' && p.length)) series.push({ name: src === 'plan' ? 'Plan' : src === 'actual' ? 'Actual' : 'Projected', color: src === 'plan' ? css('--accent') : ink, width: src === 'projected' ? 2 : 2.5, dash: src === 'projected' ? [6, 4] : null, pts: p }); });
  if (series[0]) series[0].scale = { fit: true };
  const win = vis.filter(r => r.up != null && r.dn != null);
  if (win.length) series.push({ name: '', color: 'transparent', noLegend: true, pts: [[win[0].md, Math.max(...win.map(r => r.up))], [win[0].md, -Math.max(...win.map(r => r.dn))]] });   // window always in view
  const takes = []; for (let i = 1; i < rows.length; i++) if (rows[i].name !== rows[i - 1].name) takes.push({ x: rows[i].md, color: TGT_COL });
  lineChart('cvTgtDist', { xl: 'Measured depth (ft)', xrange: [lo, hi], dropLines: true, cursor: ACT.hov ? ACT.hov.md : null, series, vlines: takes,
    hlines: [{ y: 0, color: TGT_COL, label: 'Target line' }],
    under: (g, P) => { g.save(); g.fillStyle = TGT_COL; g.globalAlpha = 0.13;
      let i = 0; while (i < win.length) { let j = i; while (j + 1 < win.length && win[j + 1].name === win[i].name && win[j + 1].md - win[j].md < 1.5) j++;
        const a = win[i], b = win[j]; g.fillRect(P.X(a.md), P.Y(a.up), P.X(b.md) - P.X(a.md), P.Y(-a.dn) - P.Y(a.up)); i = j + 1; }   // one block per line: its window is fixed
      g.restore(); } });
  const act = rows.filter(r => r.src !== 'projected'), aw = act.filter(r => r.inWin != null), bit = rows[rows.length - 1];
  const at = r => `${ft1(Math.abs(r.above))} ft ${r.above >= 0.05 ? 'above' : r.above <= -0.05 ? 'below' : 'on'} ${r.name}`;
  const hv = ACT.hov && rows.find(r => r.md === Math.round(ACT.hov.md));
  $('#tgtWinStat').textContent = (hv ? `MD ${fmt(hv.md, 0)}: ${at(hv)} · ` : '') + `${bit.src === 'projected' ? 'At bit (projected)' : bit.src === 'plan' ? 'At plan TD' : 'At last survey'}: ${at(bit)}` +
    (bit.src === 'projected' && act.length ? ` · last survey ${at(act[act.length - 1])}` : '') +
    (aw.length ? ` · in window ${(100 * aw.filter(r => r.inWin).length / aw.length).toFixed(1)}% of ${aw.length.toLocaleString()} ft` : '');
  fitOneLine($('#tgtWinStat'), 13, 8);
}
/* Shrink a text line's font from maxPx until it fits its box on one line (stops at minPx; then it is clipped). */
function fitOneLine(el, maxPx, minPx) {
  el.style.fontSize = maxPx + 'px'; if (!el.clientWidth) return;
  const k = el.clientWidth / el.scrollWidth; if (k < 1) el.style.fontSize = Math.max(minPx, Math.floor(maxPx * k * 10) / 10) + 'px';
}
$('#bTgtWinCsv').onclick = () => {
  const rows = geoDistRows(geoAlong(), M.survey); if (!rows.length) return;
  download(safeName() + (apiTag() ? '_' + apiTag() : '') + '_target_distance.csv', WP.tgtDistanceCsv(rows, GEO_DIST.az), 'text/csv');
};
$('#tgtWinClose').onclick = () => tgtWinOpen(false);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#tgtDistWin').hidden && !e.defaultPrevented) { tgtWinOpen(false); e.preventDefault(); } });
{ // drag by the title bar, kept inside the window; redraw when resized from the corner
  const w = $('#tgtDistWin'), bar = w.querySelector('.twhead'); let d = null;
  bar.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; const r = w.getBoundingClientRect(); d = { x: e.clientX - r.left, y: e.clientY - r.top }; bar.setPointerCapture(e.pointerId); e.preventDefault(); });
  bar.addEventListener('pointermove', e => { if (!d) return; w.style.left = Math.max(0, Math.min(innerWidth - 120, e.clientX - d.x)) + 'px'; w.style.top = Math.max(0, Math.min(innerHeight - 40, e.clientY - d.y)) + 'px'; w.style.right = 'auto'; w.style.bottom = 'auto'; });
  const end = () => { d = null; }; bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
  let raf = 0; new ResizeObserver(() => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawTgtWin(); }); }).observe(w);
  const cv = $('#cvTgtDist');
  cv.addEventListener('wheel', e => {      // zoom about the cursor; sideways or Shift pans; out past everything shows all
    const L = cv._lc; if (!L || !TDW.full) return; const f = (e.clientX - cv.getBoundingClientRect().left - L.m.l) / L.iw; if (f < 0 || f > 1) return; e.preventDefault();
    const full = TDW.full, lo = L.xlo, hi = L.xhi, span = hi - lo, dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey ? 0 : e.deltaY;
    let a, b;
    if (Math.abs(dx) > Math.abs(dy)) { const s = dx / L.iw * span; a = lo + s; b = hi + s; if (a < full[0]) { b += full[0] - a; a = full[0]; } if (b > full[1]) { a -= b - full[1]; b = full[1]; } }
    else { const ns = Math.max(GEO_MINSPAN, span * Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015))), atx = lo + f * span;
      if (ns >= full[1] - full[0]) { TDW.lo = TDW.hi = null; } else { a = atx - f * ns; b = a + ns; if (a < full[0]) { b += full[0] - a; a = full[0]; } if (b > full[1]) { a -= b - full[1]; b = full[1]; } } }
    if (a != null) { TDW.lo = a; TDW.hi = b; }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawTgtWin(); });
  }, { passive: false });
  cv.addEventListener('dblclick', () => { TDW.lo = TDW.hi = null; drawTgtWin(); });
}
function renderTgt() {
  const ts = state.tgtLines || [], ft = v => fmt(v, v % 1 ? 1 : 0);
  ts.forEach(t => { if (t.md === undefined) { const m = /target\s*#?\s*([\d,]+(?:\.\d+)?)/i.exec(t.name || ''), v = m ? parseFloat(m[1].replace(/,/g, '')) : NaN; t.md = v >= 500 ? v : null; } });   // lines added before the MD was read
  const pl = M.survey, az = pl && pl.length > 1 ? WP.norm360(Math.atan2(pl[pl.length - 1].e - pl[0].e, pl[pl.length - 1].n - pl[0].n) * 180 / Math.PI) : null;
  $('#geoTgtList').innerHTML = (ts.length && az != null ? `<div class="mut" style="font-size:12px;margin-top:6px">VS measured toward plan TD, azimuth ${fmt(az, 1)}°</div>` : '') + (ts.length ? `<div style="display:grid;grid-template-columns:auto 1fr auto;gap:4px 10px;align-items:center;margin-top:8px;font-size:14px">` + ts.map((t, i) =>
    `<input type="checkbox" data-tgo="${i}"${t.on !== false ? ' checked' : ''} title="Show on the TVD vs MD chart"><span><b>${esc(t.name)}</b> <span class="mut">TVD ${ft(t.tvd0)} at VS ${ft(t.vs0)}${t.md != null ? ` · issued at MD ${ft(t.md)}` : ''} · dip ${t.dip}° (${(Math.tan((90 - t.dip) * Math.PI / 180) * 100).toFixed(2)} ft per 100 ft ${t.dip < 90 ? 'down' : t.dip > 90 ? 'up' : 'flat'})${t.up != null ? ` · window +${ft(t.up)}/−${ft(t.dn)}` : ''}</span></span><button class="small ghost" data-tgx="${i}" title="Remove this target line">×</button>`).join('') + '</div>' : '');
}
/* In-zone share in the KPI row (Geosteering tab): same numbers as the line in the TVD chart title. */
function geoZoneKpi() {
  const lk = $('#kpiLast'), last = ACT.rows && ACT.rows.length ? ACT.rows[ACT.rows.length - 1] : null;   // same card as on Plan vs actual, MD in bold rather than larger so the row fits
  if (lk) lk.innerHTML = `<div class="k">Last actual MD / TVD</div><div class="v">` + (last ? `<span class="num"><b>${fmt(last.md, 0)}</b> / ${fmt(last.tvd, 0)}</span> <small>ft</small>` : '– <small>no actual survey</small>') + `</div>`;
  const el = $('#kpiZone'); if (!el) return;
  const zz = GEO.zone, z = zz && zz.z, ft = v => Math.round(v).toLocaleString();
  el.innerHTML = `<div class="k">${zz ? 'In ' + esc(zz.name) : 'In zone'}</div><div class="v">` + (z && z.total ? `${(100 * z.inside / z.total).toFixed(1)} <small>%</small>`   // short, so it fits on the KPI row
    : `– <small>${zz ? 'no lateral' : 'none'}</small>`) + `</div>`;
  el.classList.toggle('bad', !!(z && z.total) && 100 * z.inside / z.total < GEO_ZONE_MIN);   // red, like the other KPIs that break a limit
  el.title = z && z.total ? `From the landing point to TD: inside ${ft(z.inside)} ft, above ${ft(z.above)} ft, below ${ft(z.below)} ft` : 'Pick a Target zone on the TVD vs MD chart';
}
/* Where the Target zone count starts, whatever the zoom: the plan's Landing point (or first target). On the actual survey it is the
 * first station that reaches the plan's landing inclination less 2°, so an early or late landing is measured as drilled; until the
 * actual gets there, the plan's landing MD. Null for a well with no landing (vertical): then the whole path counts. */
function geoLandMd(path, actual) {
  const L = landingRow(); if (!L) return null;
  if (!actual) return L.md;
  const r = path.find(q => q.inc >= L.inc - 2); return r ? r.md : L.md;
}
/* Picker for the curve drawn along the path: the loaded curves by name, remembered per well as state.geoCurve. */
function geoCurvePick() {
  const L = logsOf(state), cs = L ? L.curves : [], s = $('#geoCurve'), sig = cs.map(c => c.name).join('|');
  if (s.dataset.sig !== sig) { s.dataset.sig = sig; s.innerHTML = '<option value="">none</option>' + cs.map(c => `<option>${esc(c.name)}</option>`).join(''); }
  s.value = state.geoCurve && cs.some(c => c.name === state.geoCurve) ? state.geoCurve : ''; s.disabled = !cs.length;
  $('#geoMap').checked = state.geoMap !== false;
}
/* Draws the chosen log curve as a trace rising off the wellbore on the TVD chart, square to the path as drawn on screen: zero of the
 * curve's axis sits on the path, the top of its axis 22% of the chart height away. Range and log scale come from the curve's scale
 * (or its default), otherwise from the 5th to 95th percentile of the samples on screen. The fill uses the curve's colour fill when on.
 * Where the band overlaps itself (landing curve, porpoising) the deeper MD is drawn last, so it sits on top. */
/* Curve on path opacity (0.1-1, per well in state.geoCurveAlpha; 1 = solid, as before). */
const GEOLAYER = { cv: null };
const geoCurveAlpha = () => { const v = +state.geoCurveAlpha; return v >= 0.1 && v <= 1 ? v : 1; };
function geoCurveOnPath(g, lc, path, lo, hi) {
  const L = logsOf(state), c = L && state.geoCurve ? L.curves.find(x => x.name === state.geoCurve) : null;
  if (!c || !path || path.length < 2) return;
  const a = Math.max(lo, path[0].md), b = Math.min(hi, path[path.length - 1].md); if (b <= a) return;
  const pts = WP.logSeries(c, a, b, Math.max(200, Math.round(lc.iw))).filter(p => p[1] !== null && isFinite(p[1])); if (pts.length < 2) return;
  const sc = c.scale || defaultScale(c) || {}, lg = !!sc.log, num = v => v != null && v !== '' && isFinite(+v);
  const vs = pts.map(p => p[1]).filter(v => !lg || v > 0).sort((x, y) => x - y); if (!vs.length) return;
  let vlo = num(sc.min) ? +sc.min : vs[Math.floor(vs.length * 0.05)], vhi = num(sc.max) ? +sc.max : vs[Math.floor(vs.length * 0.95)];
  if (lg) { vlo = Math.log10(vlo > 0 ? vlo : vs[0]); vhi = num(sc.max) && +sc.max > 0 ? Math.log10(+sc.max) : Math.ceil(Math.log10(vs[vs.length - 1])); }
  if (!(vhi > vlo)) vhi = vlo + 1;
  const amp = lc.ih * 0.22, f = v => { const u = lg ? Math.log10(Math.max(v, 1e-9)) : v; return Math.max(0, Math.min(1, (u - vlo) / (vhi - vlo))); };
  const col = logColor(c, L.curves.indexOf(c)), fill = c.fill && c.fill.on ? c.fill : null;
  // the path on screen, then its direction from points about 6 px either side (smooths the kinks between survey stations)
  const base = pts.map(p => [lc.X(p[0]), lc.Y(WP.planAtMd(path, p[0]).tvd)]), n = base.length, span = Math.max(1, Math.round(6 * n / lc.iw));
  const xy = pts.map((p, i) => {
    const u = base[Math.max(0, i - span)], w = base[Math.min(n - 1, i + span)], dx = w[0] - u[0], dy = w[1] - u[1], len = Math.hypot(dx, dy) || 1;
    const nx = dy / len, ny = -dx / len, d = f(p[1]) * amp;       // MD always runs left to right, so (dy, -dx) is the upper side of the path
    return [base[i][0], base[i][1], base[i][0] + nx * d, base[i][1] + ny * d, p[1]];
  });
  // solid colours, mixed with the background as the old see-through fill looked, so a deeper part fully covers a shallower one
  const rgb = s => { s = String(s).trim(); if (s[0] === '#') { if (s.length === 4) s = '#' + [...s.slice(1)].map(ch => ch + ch).join(''); return [1, 3, 5].map(k => parseInt(s.slice(k, k + 2), 16)); } return (s.match(/[\d.]+/g) || [128, 128, 128]).slice(0, 3).map(Number); };
  const bg = rgb(css('--panel')), al = fill ? (fill.alpha == null ? 0.85 : fill.alpha) * 0.7 : 0.18;
  const mix = s => { const q = rgb(s); return `rgb(${q.map((v, k) => Math.round(v * al + bg[k] * (1 - al))).join(',')})`; }, flat = mix(col);
  // see-through (Curve on path opacity below 100%): drawn solid on a layer of its own, then laid on the chart at that opacity, so
  // overlapping pieces still cover each other but the seismic section behind shows through
  const op = geoCurveAlpha(), out = g;
  if (op < 0.999) { const cv = g.canvas, k = GEOLAYER.cv || (GEOLAYER.cv = document.createElement('canvas'));
    if (k.width !== cv.width || k.height !== cv.height) { k.width = cv.width; k.height = cv.height; }
    g = k.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, k.width, k.height); g.setTransform(out.getTransform()); }
  g.save(); g.beginPath(); g.rect(lc.m.l, lc.m.t, lc.iw, lc.ih); g.clip(); g.lineJoin = 'round';
  for (let i = 0; i < xy.length - 1; i++) {        // in MD order: band piece, then its stretch of curve, so deeper pieces land on top
    const p = xy[i], q = xy[i + 1], fc = fill ? mix(colorAt(fill.stops, p[4])) : flat;
    g.fillStyle = fc; g.strokeStyle = fc; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(p[2], p[3]); g.lineTo(q[2], q[3]); g.lineTo(q[0], q[1]); g.closePath(); g.fill(); g.stroke();
    g.strokeStyle = col; g.lineWidth = 1.2; g.beginPath(); g.moveTo(p[2], p[3]); g.lineTo(q[2], q[3]); g.stroke();
  }
  g.restore();
  if (g !== out) { out.save(); out.setTransform(1, 0, 0, 1, 0, 0); out.globalAlpha = op; out.drawImage(g.canvas, 0, 0); out.restore(); g = out; }
  const tv = v => fmt(v, v < 10 ? 1 : 0), tx = `${c.name} on path · ${tv(lg ? Math.pow(10, vlo) : vlo)} to ${tv(lg ? Math.pow(10, vhi) : vhi)}${lg ? ' (log)' : ''}`;
  g.font = '600 11px -apple-system,Segoe UI,system-ui,sans-serif'; g.textAlign = 'left'; const tw = g.measureText(tx).width + 10;
  g.fillStyle = css('--panel'); g.globalAlpha = 0.85; g.fillRect(lc.m.l + 4, lc.m.t + 4, tw, 16); g.globalAlpha = 1; g.fillStyle = col; g.fillText(tx, lc.m.l + 9, lc.m.t + 16);
}
/* Small plan view (north up, equal scale) in the upper right of the TVD chart: plan and actual paths, the MD range on screen drawn
 * thicker, and a dot at the MD under the cursor so you can see where along the well you are. */
function geoMapInset(g, lc, sv, pl, along, lo, hi, hov = ACT.hov && ACT.hov.md) {
  const all = [].concat(pl || [], sv || []); if (all.length < 2) return;
  const W = Math.round(Math.min(220, Math.max(120, lc.iw * 0.22))), H = Math.round(Math.min(170, Math.max(90, lc.ih * 0.42)));
  const x0 = lc.m.l + lc.iw - W - 6, y0 = lc.m.t + 6, pad = 12;
  const E = all.map(r => r.e), N = all.map(r => r.n), e0 = Math.min(...E), e1 = Math.max(...E), n0 = Math.min(...N), n1 = Math.max(...N);
  const k = Math.min((W - 2 * pad) / Math.max(e1 - e0, 1), (H - 2 * pad) / Math.max(n1 - n0, 1));
  const cx = x0 + W / 2 - (e0 + e1) / 2 * k, cy = y0 + H / 2 + (n0 + n1) / 2 * k, P = r => [cx + r.e * k, cy - r.n * k];
  g.save();
  g.fillStyle = css('--panel'); g.globalAlpha = 0.92; g.fillRect(x0, y0, W, H); g.globalAlpha = 1;
  g.strokeStyle = css('--line'); g.lineWidth = 1; g.strokeRect(x0 + .5, y0 + .5, W, H);
  g.beginPath(); g.rect(x0, y0, W, H); g.clip();
  const line = (rows, color, width, from, to) => { const r = rows.filter(q => q.md >= from && q.md <= to); if (r.length < 2) return;
    g.strokeStyle = color; g.lineWidth = width; g.beginPath(); r.forEach((q, i) => { const p = P(q); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); }); g.stroke(); };
  const onScreen = rows => rows.filter(q => q.md >= lo && q.md <= hi).length > 1 ? rows : [WP.planAtMd(rows, lo)].concat(rows.filter(q => q.md > lo && q.md < hi), [WP.planAtMd(rows, hi)]);
  if (pl) { line(pl, css('--accent'), 1, -Infinity, Infinity); line(onScreen(pl), css('--accent'), 2.5, lo, hi); }
  if (sv) { line(sv, css('--ink'), 1, -Infinity, Infinity); line(onScreen(sv), css('--ink'), 2.5, lo, hi); }
  const s0 = P({ e: 0, n: 0 }); g.fillStyle = css('--ink'); g.beginPath(); g.arc(s0[0], s0[1], 2.5, 0, 2 * Math.PI); g.fill();   // surface location
  if (hov != null && along && along.length > 1) {      // where the cursor is along the well
    const r = WP.planAtMd(along, Math.max(along[0].md, Math.min(along[along.length - 1].md, hov))), p = P(r);
    g.fillStyle = LOG_RED; g.strokeStyle = css('--panel'); g.lineWidth = 2; g.beginPath(); g.arc(p[0], p[1], 5, 0, 2 * Math.PI); g.fill(); g.stroke();
  }
  g.fillStyle = css('--muted'); g.font = '600 10px -apple-system,Segoe UI,system-ui,sans-serif'; g.textAlign = 'center';
  g.fillText('N', x0 + 10, y0 + 13); g.strokeStyle = css('--muted'); g.lineWidth = 1; g.beginPath(); g.moveTo(x0 + 10, y0 + 24); g.lineTo(x0 + 10, y0 + 16); g.stroke();
  g.restore();
}
const GEO_ZONE_MIN = 80;     // in-zone % below which the In zone KPI turns red
const GEO_TOPS_OVER = 2500;   // ft of MD on screen at or below which formation tops are drawn over the log curves rather than behind them
const GEO_BELOW = 0.15;     // room under the bit on the TVD chart, as a share of the TVD span on screen
/* The Geosteering tab fills the window: the height left is shared between the logs and the TVD chart, GEO.split to the logs
 * (dragged on the divider between them, kept in this browser and in display presets; default 40 / 60). */
const GEO_SPLIT = 0.4, GEO_SPLIT_KEY = 'wellplanner.geoSplit';
const GEO = { split: GEO_SPLIT, logH: 300, tvdH: 300, trackH: (i, n) => { const u = Math.max(44, (GEO.logH - 30) / n); return Math.round(i === n - 1 ? u + 30 : u); } };
/* Folding the Geosteering cards (Well logs, TVD vs MD): a click on a card's title bar folds it to
 * that bar and the open ones share the height. At least one shown card always stays open. Kept in this browser (GEO_FOLD_KEY). */
const GEO_CARDS = ['log', 'tvd'], GEO_CARD_ID = { log: 'logPlot', tvd: 'geoTvd' }, GEO_FOLD_KEY = 'wellplanner.geoFold';
GEO.fold = { log: false, tvd: false };
try { const f = JSON.parse(localStorage.getItem(GEO_FOLD_KEY)); if (f) GEO_CARDS.forEach(k => { GEO.fold[k] = !!f[k]; }); } catch (e) {}
/* Open cards among those shown; if every shown card is folded (a card was hidden since), the TVD chart (or the first) opens. */
function geoOpen(vis) {
  const op = vis.filter(k => !GEO.fold[k]);
  return op.length || !vis.length ? op : [vis.includes('tvd') ? 'tvd' : vis[0]];
}
GEO_CARDS.forEach(k => {
  const card = $('#' + GEO_CARD_ID[k]), h = card.querySelector('h4');
  h.classList.add('foldh'); h.title = 'Click the title bar to fold or unfold this card';
  h.insertAdjacentHTML('afterbegin', '<span class="foldi" aria-hidden="true">▾</span>');
  h.addEventListener('click', e => {
    if (e.target.closest('button, input, select, label, a, .zwrap, textarea')) return;   // the controls in the bar keep working
    const vis = GEO_CARDS.filter(c => !$('#' + GEO_CARD_ID[c]).hidden), op = geoOpen(vis);
    if (op.includes(k)) {
      if (op.length === 1) { h.classList.remove('nofold'); void h.offsetWidth; h.classList.add('nofold'); return; }   // the last open card stays open
      GEO.fold[k] = true;
    } else { GEO.fold[k] = false; }
    op.forEach(c => { GEO.fold[c] = c === k ? GEO.fold[c] : false; });   // a card opened only by geoOpen's fallback stays open
    try { localStorage.setItem(GEO_FOLD_KEY, JSON.stringify(GEO.fold)); } catch (x) {}
    drawGeo();
  });
});
function layoutGeo(hasLogs, hasTvd) {
  const main = $('main'), pane = $('#pane-geo'); pane.style.height = '';
  const top = pane.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
  const avail = Math.max(420, main.clientHeight - top - 24);       // main keeps 40px of padding at the bottom, less the pane's -20px margin, less a little slack
  pane.style.height = avail + 'px';
  $('#geoEmpty').hidden = hasLogs || hasTvd; if (!hasLogs && !hasTvd) return;
  const vis = GEO_CARDS.filter(k => ({ log: hasLogs, tvd: hasTvd })[k]), op = geoOpen(vis);
  GEO_CARDS.forEach(k => $('#' + GEO_CARD_ID[k]).classList.toggle('fold', !op.includes(k)));
  const hb = pane.querySelector('.pagehelp'), helpH = hb && hb.offsetParent ? hb.getBoundingClientRect().height + 8 : 0;   // page notes shown by ?
  const split = op.length === 2;
  $('#geoSplit').hidden = !split;
  // section heights, each less its title bar and padding; a folded card keeps only its title bar
  const foldH = vis.filter(k => !op.includes(k)).reduce((a, k) => a + $('#' + GEO_CARD_ID[k]).offsetHeight, 0);   // folded bars as drawn (a bar with controls may wrap)
  const room = avail - helpH - 5 * vis.length - foldH - (split ? 16 : 0);   // 16: the divider and the gaps either side
  const ls = !op.includes('log') ? 0 : split ? Math.max(180, Math.min(room - 180, room * GEO.split)) : room;   // neither below 180px
  const ov = k => $('#' + GEO_CARD_ID[k] + ' > h4').offsetHeight + 20;   // title bar (taller when its controls wrap) + margins, padding, border
  if (op.includes('log')) GEO.logH = ls - ov('log');
  if (op.includes('tvd')) GEO.tvdH = Math.max(100, room - ls - ov('tvd'));
  // an enlarged log or TVD chart (app_layout.js) takes the height of its box instead
  const mx = typeof PMAX !== 'undefined' && PMAX.el;          // PMAX loads after this file
  if (mx && mx.id === 'logPlot') GEO.logH = Math.max(150, mx.clientHeight - 50);
  if (mx && mx.id === 'geoTvd') GEO.tvdH = Math.max(150, mx.clientHeight - 50);
}
function drawGeo() {
  if (!paneOn('geo')) return;
  if (LOGZ.lat) { LOGZ.lat = false; if (LOGZ.lo == null && LOGZ.hi == null && M.survey) LOGZ.lo = geoLateralLo(); }   // well with a seismic section: opens on Entire lateral
  const L = logsOf(state), hasLogs = !!(L && L.curves.some(c => c.trk > 0)), hasTvd = !!(ACT.rows || M.survey);
  $('#logPlot').hidden = !hasLogs; $('#geoTvd').hidden = !hasTvd;
  layoutGeo(hasLogs, hasTvd); drawTgtWin();
  if (hasLogs) drawLogs();
  else if (hasTvd) {          // no logs: the TVD chart keeps its own zoom (wheel), same LOGZ
    const rows = ACT.rows || M.survey, lo0 = rows[0].md; GEO.full = [lo0, geoHi(rows[rows.length - 1].md, lo0)];
    const lo = LOGZ.lo != null ? LOGZ.lo : lo0; drawGeoTvd(lo, LOGZ.hi != null ? LOGZ.hi : geoHi(rows[rows.length - 1].md, lo), false);
  }
}
new ResizeObserver(() => drawGeo()).observe($('#logCard'));
function renderGeo() {
  if (!paneOn('geo')) return;
  renderLogs(); drawLogs();
}
function logZoomUi() {
  const b = $('#bLogZoom'); if (!b) return;
  b.textContent = LOGZ.mode === 1 ? 'Click the start point…' : LOGZ.mode === 2 ? 'Click the end point…' : 'Zoom ▾';
  b.classList.toggle('primary', LOGZ.mode > 0); $('#bLogZoomReset').hidden = LOGZ.lo == null;
}
const zmenu = $('#logZoomMenu'), zmShow = on => { zmenu.hidden = !on; zmenu.style.display = on ? 'flex' : 'none'; };
zmShow(false);
/* Surface casing point for the zoom preset: the last plan station still at 0° inclination before the hole leaves vertical (the KOP). */
function casingMd() {
  const sv = M.survey || [], k = sv.findIndex(r => r.inc > 0.01);
  return k > 0 ? sv[k - 1].md : null;
}
$('#bLogZoom').onclick = e => { e.stopPropagation(); if (LOGZ.mode) { LOGZ.mode = 0; LOGZ.start = null; zmShow(false); drawLogs(); return; }
  const c = casingMd(), cb = zmenu.querySelector('[data-zm="csg"]');
  cb.textContent = c != null ? `Below surface casing (${fmt(c, 0)} ft)` : 'Below surface casing'; cb.disabled = c == null;
  zmShow(zmenu.hidden); };
document.addEventListener('click', () => zmShow(false));
zmenu.onclick = e => {
  const b = e.target.closest('[data-zm]'); if (!b) return; zmShow(false);
  if (b.dataset.zm === 'int') { LOGZ.mode = 1; LOGZ.start = null; drawLogs(); return; }
  if (b.dataset.zm === 'd5k' || b.dataset.zm === 'csg') {
    const from = b.dataset.zm === 'd5k' ? 5000 : casingMd(); if (from == null) return;
    LOGZ.mode = 0; LOGZ.start = null; LOGZ.lo = from; LOGZ.hi = null; drawLogs(); return;
  }
  LOGZ.mode = 0; LOGZ.start = null; LOGZ.lo = geoLateralLo(); LOGZ.hi = null; drawLogs();
};
/* The plan station where the lateral starts: the Landing (or first target) marker. Manual-section plans have neither, so there it is
 * the first station within 2° of the well's highest inclination (capped at 80°). Null for a near-vertical well. */
function landingRow() {
  const L = M.markers && (M.markers.find(m => m.label === 'Landing') || M.markers.find(m => m.label === 'Target')); if (L) return L.row;
  const sv = M.survey || [], top = sv.reduce((a, r) => Math.max(a, r.inc), 0);
  return top >= 30 ? sv.find(r => r.inc >= Math.min(80, top - 2)) : null;
}
/* Left end of the Entire lateral zoom: 400 ft above the start of the lateral; a vertical well shows from surface. */
function geoLateralLo() { const r = landingRow(); return r ? Math.max(0, r.md - 400) : 0; }
$('#bLogZoomReset').onclick = () => { LOGZ.lo = LOGZ.hi = null; LOGZ.mode = 0; drawLogs(); };
$('#logTracks').addEventListener('click', e => {
  const c = e.target.closest('canvas'); if (!LOGZ.mode || !c || !c._lc) return;
  const L = c._lc, f = (e.clientX - c.getBoundingClientRect().left - L.m.l) / L.iw; if (f < 0 || f > 1) return;
  const md = L.xlo + f * (L.xhi - L.xlo);
  if (LOGZ.mode === 1) { LOGZ.start = md; LOGZ.mode = 2; drawLogs(); return; }
  const a = Math.min(LOGZ.start, md), b = Math.max(LOGZ.start, md);
  LOGZ.mode = 0; LOGZ.start = null; if (b - a >= 2) { LOGZ.lo = a; LOGZ.hi = b; } drawLogs();
});
/* Mouse wheel over the log tracks or the TVD chart zooms the shared MD axis about the cursor (wheel / trackpad up = in); a sideways
 * trackpad swipe or Shift + wheel pans. Zooming out past the full range goes back to Show all. Narrowest view GEO_MINSPAN ft. */
const GEO_MINSPAN = 50;
let geoWheelRaf = 0;
function geoWheel(e) {
  const c = e.target.closest('canvas'), L = c && c._lc; if (!L) return;
  const f = (e.clientX - c.getBoundingClientRect().left - L.m.l) / L.iw; if (f < 0 || f > 1) return;
  e.preventDefault();
  const full = GEO.full || [L.xlo, L.xhi], fs = full[1] - full[0], lo = LOGZ.lo != null ? LOGZ.lo : L.xlo, hi = LOGZ.hi != null ? LOGZ.hi : L.xhi, span = hi - lo;
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1, dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit, dy = e.shiftKey ? 0 : e.deltaY * unit;
  let a, b;
  if (Math.abs(dx) > Math.abs(dy)) {             // pan, kept inside the full range
    const d = dx / L.iw * span; a = lo + d; b = hi + d;
    if (a < full[0]) { b += full[0] - a; a = full[0]; } if (b > full[1]) { a -= b - full[1]; b = full[1]; }
  } else {
    const k = Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015)), ns = Math.max(GEO_MINSPAN, span * k), at = lo + f * span;   // ctrlKey: trackpad pinch
    if (ns >= fs) { LOGZ.lo = LOGZ.hi = null; } else { a = at - f * ns; b = a + ns; if (a < full[0]) { b += full[0] - a; a = full[0]; } if (b > full[1]) { a -= b - full[1]; b = full[1]; } }
  }
  if (a != null) { LOGZ.lo = a; LOGZ.hi = b; }
  LOGZ.mode = 0; LOGZ.start = null;
  if (!geoWheelRaf) geoWheelRaf = requestAnimationFrame(() => { geoWheelRaf = 0; drawGeo(); });
}
$('#logTracks').addEventListener('wheel', geoWheel, { passive: false });
$('#cvGeoTvd').addEventListener('wheel', geoWheel, { passive: false });
attachApHover($('#cvTgtDist'), e => e.currentTarget);
$('#logTopsOn').checked = LOGT.on;
$('#logTopsOn').onchange = e => { LOGT.on = e.target.checked; try { localStorage.setItem('wellplanner.logTops', LOGT.on ? '1' : '0'); } catch (x) {} drawLogs(); };
/* Gas composition: C1..C4+ and Other fractions as bands piling up from the left (Other against the axis, C1 outermost) in the reds, with
 * normalised total gas as a black line on its own axis, all on one track. Finds the curves by name (C1_FRACTION, C4_PLUS_FRACTION,
 * OTHER_GAS_FRACTION, TG_NORMALIZED, with or without "[%]" after them), sets them up and returns their names (stack first, then total
 * gas), or null when fewer than two fractions are loaded. */
const GAS_STACK = [[/^other(_?gas)?(_?fraction)?$/i, '#5c0f0f'], [/^c4(_?plus|\+)?(_?fraction)?$/i, '#8b0000'], [/^c3(_?fraction)?$/i, '#e00000'], [/^c2(_?fraction)?$/i, '#ff6b6b'], [/^c1(_?fraction)?$/i, '#ffb8b8']];
function gasStackSetup() {
  const L = logsOf(state), cs = L ? L.curves : [], base = c => String(c.name).replace(/\s*[\[(].*$/, '').trim();
  const st = GAS_STACK.map(([re, col]) => ({ c: cs.find(c => re.test(base(c))), col })).filter(x => x.c), tg = cs.find(c => /^tg_?norm(alized)?$/i.test(base(c)));
  if (st.length < 2) return null;
  const trk = (st.map(x => x.c.trk).find(t => t > 0)) || (tg && tg.trk > 0 ? tg.trk : 2);
  GAS_STACK.forEach(([re], k) => { const x = st.find(s => s.c === cs.find(c => re.test(base(c)))); if (!x) return;
    Object.assign(x.c, { trk, stack: k + 1, color: x.col, scale: { min: 0, max: 100 } }); delete x.c.fill; });
  if (tg) { Object.assign(tg, { trk, color: 'ink', scale: { min: 0 } }); delete tg.stack; delete tg.fill; }
  logChanged();
  return st.sort((a, b) => a.c.stack - b.c.stack).map(x => x.c.name).concat(tg ? [tg.name] : []);
}
function logChanged() { touchLogs(state); autosave(); renderLogs(); drawGeo(); }
$('#bLogFile').onclick = () => $('#logFile').click();
$('#logFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const t = await f.text(), r = /^\s*~/m.test(t) ? WP.parseLAS(t) : WP.parseLogCSV(t);   // LAS has ~ section lines; anything else is read as CSV
  if (!r.ok) { LOG.pending = null; renderLogPick(); logMsg('Could not read ' + f.name + ': ' + r.error); return; }
  LOG.pending = { src: f.name, r }; logMsg(''); setLogOpen(true, false); renderLogPick();
};
$('#logCard').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.id === 'bLogGas') { logMsg(gasStackSetup() ? 'Gas composition set up on one track: fractions as bands (Other against the axis, C1 outermost), total gas as a line. Scale… on a curve changes its colour or stack position.' : 'Needs at least two of C1, C2, C3, C4 plus and Other fraction curves loaded (names like C1_FRACTION).'); return; }
  if (b.id === 'bLogCancel') { LOG.pending = null; renderLogPick(); return; }
  if (b.id === 'bLogAll' || b.id === 'bLogNone') { $$('#logPick [data-lp]').forEach(c => { c.checked = b.id === 'bLogAll'; }); return; }
  if (b.id === 'bLogClear') { if (confirm('Remove all well logs from this well?')) { const S = logsOf(state) && logsOf(state).seis; setLogs(state, S ? { curves: [], seis: S } : null); logChanged(); logMsg(''); } return; }   // the seismic section stays
  if (b.dataset.ls !== undefined) { openScaleEditor(+b.dataset.ls); return; }
  if (b.dataset.lf !== undefined) { openFillEditor(+b.dataset.lf); return; }
  if (b.dataset.ld !== undefined) { const L = logsOf(state); L.curves.splice(+b.dataset.ld, 1); if (!L.curves.length && !L.seis) setLogs(state, null); logChanged(); return; }
  if (b.id === 'bLogGo') {
    const p = LOG.pending, picks = $$('#logPick [data-lp]').filter(c => c.checked).map(c => +c.dataset.lp);
    if (!picks.length) { logMsg('Tick at least one curve to import.'); return; }
    const L = logsOf(state) || setLogs(state, { curves: [] }), nm = x => String(x).trim().toLowerCase(), pre = geoPreDefault(); let added = 0, repl = 0;
    picks.forEach(i => {
      const m = p.r.curves[i], c = WP.packLogCurve({ name: m.mnem, unit: m.unit, desc: m.desc, src: p.src, trk: 0 }, m.depth || p.r.depth, p.r.cols[i]);
      const k = L.curves.findIndex(x => nm(x.name) === nm(c.name));
      if (k >= 0) { const o = L.curves[k]; c.trk = o.trk; c.fill = o.fill; if (o.scale) c.scale = o.scale; if (o.color) c.color = o.color; L.curves[k] = c; repl++; }   // newer data, same look
      else {
        const m = pre && geoPreMatch(pre, c.name);       // the "Apply to new logs" preset, if it knows this curve
        if (m) geoPreSet(c, m);
        else { const g = logGroup(c.name), t = g >= 0 ? LOG_DEF[g][1] : 0; c.trk = t && !L.curves.some(x => x.trk === t) ? t : 0; if (g === 0) c.fill = defaultFill(c, 0); else if (fillPresetFor(c.name)) c.fill = defaultFill(c, -1); }
        L.curves.push(c); added++;
      }
    });
    LOG.pending = null; logChanged();
    logMsg(`Imported ${picks.length} curve${picks.length === 1 ? '' : 's'}${repl ? ` (${repl} replaced)` : ''}. Use the Track menus to choose what is shown and where.`);
  }
});
$('#logCard').addEventListener('change', e => {
  const s = e.target.closest('[data-lt]'); if (!s) return;
  logsOf(state).curves[+s.dataset.lt].trk = +s.value; logChanged();
});
function drawActual() {
  if (paneOn('geo')) drawGeo();
  drawTgtWin();
  if (!paneOn('actual') || !ACT.rows) return;
  draw2D('apPlan'); draw3D('cvAp3d'); drawApDist();
}
/* Projection to bit from the last two stations, and the constant-DLS arc that rejoins the plan. Null without an actual survey. */
function aheadOf() {
  if (!ACT.rows || ACT.rows.length < 2 || !M.survey) return null;
  const len = Math.max(10, +$('#actProj').value || 100), rd = Math.max(50, +$('#actRej').value || 300), last = ACT.rows[ACT.rows.length - 1];
  const proj = WP.projectAhead(ACT.rows, len, 30, M.vsAzi); if (!proj) return null;
  const end = proj.rows[proj.rows.length - 1], sep = WP.planVsActual([end], M.survey)[0], pm = WP.planVsActual([last], M.survey)[0].planMd;
  return { proj, dist: sep ? sep.dist : 0, rej: WP.rejoinPlan(last, M.survey, pm, rd), rejMd: pm + rd };
}
$('#actProj').oninput = $('#actRej').oninput = () => { renderActual(); renderOffsetResults(); };
function setActOpen(open, save) {
  $('#actCardBody').hidden = !open; $('#actArrow').textContent = open ? '▾' : '▸'; $('#actHead').setAttribute('aria-expanded', open ? 'true' : 'false');
  if (save) { try { localStorage.setItem('wellplanner.actOpen', open ? '1' : '0'); } catch (e) {} }
}
$('#actHead').onclick = () => setActOpen($('#actCardBody').hidden, true);
$('#actHead').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActOpen($('#actCardBody').hidden, true); } };
{ let o = true; try { o = localStorage.getItem('wellplanner.actOpen') !== '0'; } catch (e) {} setActOpen(o, false); }
function renderActual() {
  { const r = state.actual && state.actual.rows; $('#actCount').textContent = r && r.length ? `${r.length} stations, last MD ${fmt(r[r.length - 1].md, 0)}` : 'no survey'; }
  { const k = state.actual && state.actual.kind === 'plan'; $('#actTitle').textContent = k ? 'Other plan survey' : 'Actual survey'; }
  if (!paneOn('actual')) return;
  const a = state.actual, has = !!ACT.rows;
  $('#actBody').hidden = !has; $('#actEmpty').hidden = has; $('#bActClear').hidden = !a; $('#actOpts').hidden = !a;
  if (!has) $('#actStats').innerHTML = $('#actAhead').innerHTML = '';     // KPI row: nothing to show yet
  if (a) { $('#actTie').value = a.tie || 'auto'; $('#actTrue').checked = !!a.trueNorth; $('#actKind').value = a.kind === 'plan' ? 'plan' : 'drilled'; }
  if (!a) { if (!$('#actMsg').dataset.keep) $('#actMsg').textContent = 'Import the as-drilled survey (MD, inclination, azimuth), full or partial, to compare it with this well’s plan.'; return; }
  if (!M.survey) { $('#actMsg').textContent = 'The plan does not build right now, so there is nothing to compare with.'; return; }
  if (!has) { $('#actMsg').textContent = `${a.rows.length} station${a.rows.length === 1 ? '' : 's'} so far. Add at least two to draw the actual path.`; return; }
  const r = ACT.rows, last = r[r.length - 1], dv = ACT.dev, ld = dv[dv.length - 1];
  let mx = dv[0]; dv.forEach(d => { if (d.dist > mx.dist) mx = d; });
  let dl = r[0]; r.forEach(q => { if (q.dls > dl.dls) dl = q; });       // largest dogleg between survey stations
  const planEnd = M.survey[M.survey.length - 1];
  $('#actMsg').innerHTML = `${esc(a.src || 'Pasted survey')} · ${r.length} stations, MD ${fmt(r[0].md, 0)} to ${fmt(last.md, 0)} · ${ACT.tieHow}` +
    (a.trueNorth ? ` · azimuths converted from true north (${fmt(ACT.conv, 3)}° convergence)` : ' · azimuths taken as grid') +
    (last.md > planEnd.md + 1 ? ' · <b>the actual survey runs past the plan TD</b>' : '');
  $('#actMsg').dataset.keep = '';
  const st = (k, v, u, cls, note, mark) => `<div class="stat ${cls || ''}"${mark ? ` data-mark="${mark}" title="Hover to point it out on the plan view and 3D"` : ''}><div class="k">${k}</div><div class="v"><span class="num">${v}</span>${u ? ` <small>${u}</small>` : ''}</div>${note ? `<div class="n" title="${note}">${note}</div>` : ''}</div>`;
  $('#actStats').innerHTML =
    st('Last actual MD / TVD', `<span class="vbig">${fmt(last.md, 0)}</span> / ${fmt(last.tvd, 0)}`, 'ft', ACT.tvdChk && ACT.tvdChk.first ? 'bad' : '',
      !ACT.tvdChk ? '' : ACT.tvdChk.first ? `filed TVD off ${fmt(Math.abs(ACT.tvdChk.max.diff), 1)} ft from MD ${fmt(ACT.tvdChk.first.md, 0)}` : `filed TVD ✓ within ${fmt(Math.max(Math.abs(ACT.tvdChk.max.diff), 0.01), 2)} ft`) +
    st('Δ to plan at last station', fmt(ld.dist, 1), 'ft', ld.dist > 50 ? 'bad' : '') +
    st('Right / high of plan', `${fmt(ld.right, 1)} / ${fmt(ld.high, 1)}`, 'ft', '', 'left and low are negative') +
    st('Largest distance', fmt(mx.dist, 1), 'ft', '', `at MD ${fmt(mx.md, 0)}`) +
    st('Max DLS, actual', fmt(dl.dls, 2), '°/100', dl.dls > state.maxDls + 1e-6 ? 'bad' : '', `at MD ${fmt(dl.md, 0)} · alarm ${fmt(state.maxDls, 1)}`, 'maxdls');
  ACT.marks = { maxdls: { md: dl.md, label: `Max DLS ${fmt(dl.dls, 2)}°/100 ft · MD ${fmt(dl.md, 0)}` } };
  const pj = aheadOf(); let ah = '';
  if (pj) {
    const e = pj.proj.rows[pj.proj.rows.length - 1], rj = pj.rej, fm = (v, d) => (v >= 0 ? '+' : '−') + fmt(Math.abs(v), d);
    ah = st('Build / turn rate', `${fm(pj.proj.br, 2)} / ${fm(pj.proj.tr, 2)}`, '°/100') +
      st('Projected inc / azi', `${fmt(e.inc, 1)}° / ${fmt(e.azi, 1)}°`, '', '', `at MD ${fmt(e.md, 0)} · TVD ${fmt(e.tvd, 0)}`) +
      st('Projected Δ to plan', fmt(pj.dist, 1), 'ft', pj.dist > 50 ? 'bad' : '') +
      (rj.error ? st('To rejoin plan', 'n/a', '', '', rj.error) :
        st('DLS to rejoin plan', fmt(rj.dls, 2), '°/100', rj.dls > 6 ? 'bad' : '', `TF ${fm(rj.tf, 0)}° high side · ${fmt(rj.arc, 0)} ft · at plan MD ${fmt(pj.rejMd, 0)}`) +
        st('Arrives heading', `${fmt(rj.inc, 1)}° / ${fmt(rj.azi, 1)}°`, '', '', `plan ${fmt(rj.plan.inc, 1)}° / ${fmt(rj.plan.azi, 1)}°`));
  }
  $('#actAhead').innerHTML = ah;
  renderTvdCheck(a);
  const fz = !!ACT.tvdChk;                   // filed TVD columns only when the survey brought some
  let h = '<thead><tr><th>MD (ft)</th><th>Inc (°)</th><th>Azi (°, grid)</th><th>TVD (ft)</th>' + (fz ? '<th>Filed TVD (ft)</th><th>Ours − filed (ft)</th>' : '') + '<th>VS (ft)</th><th>Distance to plan (ft)</th><th>Right + / left − (ft)</th><th>High + / low − (ft)</th><th>Plan MD at closest (ft)</th></tr></thead><tbody>';
  let nextMd = -Infinity;
  r.forEach((q, i) => {
    if (!(q.md >= nextMd || i === r.length - 1 || i === 0)) return; nextMd = Math.floor(q.md / 100) * 100 + 100;
    const d = dv[i], ft = a.rows[i] && a.rows[i].tvd, hf = typeof ft === 'number';
    const fc = fz ? `<td>${hf ? fmt(ft, 2) : ''}</td><td${hf && Math.abs(q.tvd - ft) > 1 ? ' class="bad"' : ''}>${hf ? fmt(q.tvd - ft, 2) : ''}</td>` : '';
    h += `<tr><td>${fmt(q.md, 0)}</td><td>${fmt(q.inc, 2)}</td><td>${fmt(q.azi, 2)}</td><td>${fmt(q.tvd, hf ? 2 : 1)}</td>${fc}<td>${fmt(q.vs, 1)}</td><td>${fmt(d.dist, 1)}</td><td>${fmt(d.right, 1)}</td><td>${fmt(d.high, 1)}</td><td>${fmt(d.planMd, 0)}</td></tr>`;
  });
  $('#actTbl').innerHTML = h + '</tbody>';
  drawActual();
}
/* Filed TVD check above the Plan vs actual plots: says whether our minimum-curvature TVDs match the TVDs pasted with the survey
 * and, if not, between which stations they part (a station above there is missing, mistyped or revised). */
function renderTvdCheck(a) {
  const c = ACT.tvdChk, el = $('#actTvdChk');
  if (!c) { el.innerHTML = ''; return; }
  const n = `${c.n} station${c.n === 1 ? '' : 's'}`;
  if (!c.first) { el.innerHTML = `<div class="msg note">Filed TVD check: our TVDs agree with the filed TVDs within ${fmt(Math.max(Math.abs(c.max.diff), 0.01), 2)} ft at ${n}.</div>`; return; }
  const where = c.good ? `between MD ${fmt(c.good.md, 0)} (agrees) and MD ${fmt(c.first.md, 0)}` : `somewhere above MD ${fmt(c.first.md, 0)}`;
  el.innerHTML = `<div class="msg err"><b>Filed TVD check:</b> from MD ${fmt(c.first.md, 0)} our TVD is ${fmt(Math.abs(c.first.diff), 2)} ft ${c.first.diff > 0 ? 'deeper' : 'shallower'} than the filed TVD ` +
    `(largest ${fmt(Math.abs(c.max.diff), 2)} ft at MD ${fmt(c.max.md, 0)}, ${n} checked). The paths part ${where}: a station in that stretch is probably missing, mistyped or revised. ` +
    `Compare those stations with the survey company’s table, or paste their whole survey again with <b>Paste survey</b> (keep the TVD column).</div>`;
}
function actualMsg(t) { const m = $('#actMsg'); m.textContent = t; m.dataset.keep = '1'; }
function loadActualText(text, src) {
  const r = WP.parseActualText(text);
  if (r.rows.length < 2) { renderActual(); actualMsg(`Found ${r.rows.length} usable station${r.rows.length === 1 ? '' : 's'} in ${src || 'the pasted text'}. Each line needs MD, inclination and azimuth (a header line that names them is fine).` + (state.actual ? ' The existing actual survey was kept.' : '')); return; }
  const prev = state.actual;
  state.actual = { src: src || 'pasted survey', added: new Date().toISOString().slice(0, 10), trueNorth: prev ? !!prev.trueNorth : false, tie: prev ? prev.tie : 'auto', kind: prev && prev.kind === 'plan' ? 'plan' : undefined, rows: r.rows };
  P2.apPlan.view = null;
  recalc();
  actAddMsg(prev ? `Replaced the previous survey (${prev.rows.length} stations) with ${r.rows.length}.` : '');
  const extra = [r.skipped ? `${r.skipped} line${r.skipped === 1 ? '' : 's'} skipped` : '', r.dropped ? `${r.dropped} repeated MD dropped` : ''].filter(Boolean).join(', ');
  if (extra) { const m = $('#actMsg'); m.insertAdjacentHTML('beforeend', ` · ${extra}`); }
}
function mergeActual(rows) {
  if (!rows.length) return null;
  const a = state.actual || (state.actual = { src: 'entered by hand', added: new Date().toISOString().slice(0, 10), trueNorth: false, tie: 'auto', rows: [] });
  const key = md => Math.round(md * 100), map = new Map(a.rows.map(r => [key(r.md), r]));
  const lastMd = a.rows.length ? a.rows[a.rows.length - 1].md : -Infinity;
  let added = 0, replaced = 0, inserted = 0;
  rows.forEach(r => { const k = key(r.md); if (map.has(k)) replaced++; else { added++; if (r.md < lastMd) inserted++; } map.set(k, Object.assign({ md: r.md, inc: r.inc, azi: WP.norm360(r.azi) }, r.tvd !== undefined ? { tvd: r.tvd } : {})); });
  a.rows = [...map.values()].sort((x, y) => x.md - y.md);
  recalc();
  const L = a.rows[a.rows.length - 1];
  return `${added} added${replaced ? `, ${replaced} replaced` : ''}${inserted ? `, ${inserted} inserted above the last station` : ''}. Survey now has ${a.rows.length} station${a.rows.length === 1 ? '' : 's'} to MD ${fmt(L.md, 0)}.`;
}
const actAddMsg = t => { $('#actAddMsg').textContent = t; };
$('#bActAddPaste').onclick = () => {
  const r = WP.parseActualText($('#actAddPaste').value);
  if (!r.rows.length) { actAddMsg('No usable stations found. Each line needs MD, inclination and azimuth.'); return; }
  const t = mergeActual(r.rows); actAddMsg(t + (r.skipped ? ` ${r.skipped} line${r.skipped === 1 ? '' : 's'} skipped.` : '')); $('#actAddPaste').value = '';
};
$('#bActFile').onclick = () => $('#actFile').click();
$('#actFile').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { loadActualText(await f.text(), f.name); } catch (x) { actualMsg('Could not read that file: ' + x.message); } };
$('#bActPaste').onclick = () => { $('#actPasteBox').hidden = false; $('#actPaste').focus(); };
$('#bActPasteCancel').onclick = () => { $('#actPasteBox').hidden = true; };
$('#bActUse').onclick = () => { const t = $('#actPaste').value; loadActualText(t, 'pasted survey'); if (state.actual) { $('#actPasteBox').hidden = true; $('#actPaste').value = ''; } };
$('#bActClear').onclick = () => { if (!confirm('Remove the actual survey from this well?')) return; state.actual = null; $('#actMsg').dataset.keep = ''; recalc(); };
$('#actTie').onchange = e => { if (state.actual) { state.actual.tie = e.target.value; recalc(); } };
$('#actKind').onchange = e => { if (!state.actual) return; if (e.target.value === 'plan') { state.actual.kind = 'plan'; if ((state.actual.tie || 'auto') === 'auto') state.actual.tie = 'surface'; } else delete state.actual.kind; recalc(); };
$('#actTrue').onchange = e => { if (state.actual) { state.actual.trueNorth = e.target.checked; recalc(); } };

$('#geoZone').onchange = e => { state.geoZone = e.target.value || null; autosave(); drawGeo(); };
$('#geoCurve').onchange = e => { state.geoCurve = e.target.value || null; $('#geoCurveAlpha').disabled = !state.geoCurve; autosave(); drawGeo(); };
$('#bGeoTgtAdd').onclick = () => {
  const r = WP.parseTgtLines($('#geoTgtText').value);
  if (r.lines.length) { state.tgtLines = (state.tgtLines || []).concat(r.lines.map(t => Object.assign(t, { on: true }))); autosave(); renderTgt(); drawGeo(); }
  $('#geoTgtText').value = r.errs.map(e => e.line).join('\n');     // keep only the lines that could not be read, to fix and add again
  $('#geoTgtMsg').textContent = r.errs.length ? r.errs.map(e => `Not added: "${e.line.slice(0, 60)}" (${e.msg}). Expected e.g. TVD @ VS=0' is 7,661 with a dip rate of 89.58°, window +5'/-5'.`).join(' ') : r.lines.length ? '' : 'Paste a target line first.';
};
$('#geoTgtList').addEventListener('change', e => { const c = e.target.closest('[data-tgo]'); if (!c) return; state.tgtLines[+c.dataset.tgo].on = c.checked; autosave(); drawGeo(); });
$('#geoTgtList').addEventListener('click', e => { const x = e.target.closest('[data-tgx]'); if (!x) return; state.tgtLines.splice(+x.dataset.tgx, 1); if (!state.tgtLines.length) delete state.tgtLines; autosave(); renderTgt(); drawGeo(); });
$('#geoMap').onchange = e => { state.geoMap = e.target.checked; autosave(); drawGeo(); };
$('#geoCurveAlpha').oninput = e => { state.geoCurveAlpha = +e.target.value; $('#geoCurveAlphaV').textContent = Math.round(state.geoCurveAlpha * 100) + '%'; autosave(); drawGeo(); };

/* Exports: the station-by-station comparison, and a short text summary for the daily report. */
$('#bActCsv').onclick = () => { if (ACT.rows) download(safeName() + (apiTag() ? '_' + apiTag() : '') + '_actual_vs_plan.csv', WP.actualCsv(ACT.rows, ACT.dev), 'text/csv'); };
$('#bActSum').onclick = () => {
  if (!ACT.rows) return;
  const r = ACT.rows, l = r[r.length - 1], d = ACT.dev[ACT.dev.length - 1], pj = aheadOf(), f = fmt, sg = v => (v >= 0 ? '+' : '-') + f(Math.abs(v), 2);
  const L = [`${state.name}${String(state.api || '').trim() ? '  API ' + String(state.api).trim() : ''}`, `Actual vs plan summary, ${new Date().toISOString().slice(0, 10)}`, '',
    `Last survey: MD ${f(l.md, 0)} ft, inc ${f(l.inc, 2)}, azi ${f(l.azi, 2)}, TVD ${f(l.tvd, 1)} ft, VS ${f(l.vs, 1)} ft`,
    `Distance to plan: ${f(d.dist, 1)} ft (right + / left -: ${f(d.right, 1)} ft; high + / low -: ${f(d.high, 1)} ft)`,
    `Maximum distance to plan: ${f(Math.max(...ACT.dev.map(q => q.dist)), 1)} ft`];
  if (pj) { const e = pj.proj.rows[pj.proj.rows.length - 1];
    L.push('', `Build / turn rate at the last two stations: ${sg(pj.proj.br)} / ${sg(pj.proj.tr)} deg per 100 ft`,
      `Projected to MD ${f(e.md, 0)}: inc ${f(e.inc, 1)}, azi ${f(e.azi, 1)}, TVD ${f(e.tvd, 1)} ft, ${f(pj.dist, 1)} ft from plan`);
    if (!pj.rej.error) L.push(`To rejoin the plan at MD ${f(pj.rejMd, 0)}: ${f(pj.rej.dls, 2)} deg per 100 ft, toolface ${f(pj.rej.tf, 0)} from high side`); }
  const zn = $('#geoZoneStat').textContent; if (state.geoZone && zn) L.push('', `Target zone ${state.geoZone}: ${zn}`);
  download(safeName() + (apiTag() ? '_' + apiTag() : '') + '_actual_summary.txt', L.join('\n') + '\n', 'text/plain');
};

/* ---- Divider between the logs and the TVD chart: drag to share the height, double-click for 40 / 60 ---- */
try { const v = parseFloat(localStorage.getItem(GEO_SPLIT_KEY)); if (v > 0 && v < 1) GEO.split = v; } catch (e) {}
function setGeoSplit(v, keep) {
  GEO.split = Math.min(0.85, Math.max(0.15, v));
  if (keep) try { localStorage.setItem(GEO_SPLIT_KEY, String(Math.round(GEO.split * 1000) / 1000)); } catch (e) {}
}
{
  const bar = $('#geoSplit'); let drag = null, raf = 0;
  bar.addEventListener('pointerdown', e => {
    const a = $('#logPlot').getBoundingClientRect(), b = [...$$('#pane-geo > .plot')].filter(p => !p.hidden).pop().getBoundingClientRect();   // logs top to the last card's bottom
    drag = { top: a.top, h: b.bottom - a.top }; bar.setPointerCapture(e.pointerId); bar.classList.add('drag'); e.preventDefault();
  });
  bar.addEventListener('pointermove', e => {
    if (!drag) return;
    setGeoSplit((e.clientY - drag.top) / drag.h, false);
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; drawGeo(); });
  });
  const end = () => { if (!drag) return; drag = null; bar.classList.remove('drag'); setGeoSplit(GEO.split, true); drawGeo(); };
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
  bar.addEventListener('dblclick', () => { setGeoSplit(GEO_SPLIT, true); drawGeo(); });
}

/* ---- Display presets: how the Geosteering page looks (per-curve track, Scale…, Fill…, curve on path, tops and map switches,
 * height split), kept in this browser under wellplanner.geoPresets and carried by work/home packages. Never any log values,
 * depths, surveys or tops: only curve names and display settings. ---- */
const GEO_PRE_KEY = 'wellplanner.geoPresets';
const geoPreLoad = () => { try { const o = JSON.parse(localStorage.getItem(GEO_PRE_KEY)); if (o && Array.isArray(o.list)) return o; } catch (e) {} return { list: [], def: null }; };
const geoPreStore = o => { try { localStorage.setItem(GEO_PRE_KEY, JSON.stringify(o)); } catch (e) {} };
const geoClone = v => v == null ? null : JSON.parse(JSON.stringify(v));
/* The current page's look as a preset (no data). */
function geoPreTake(name) {
  const L = logsOf(state), cs = L ? L.curves : [];
  return { name, split: Math.round(GEO.split * 1000) / 1000, fold: Object.assign({}, GEO.fold), logTops: LOGT.on, geoMap: state.geoMap !== false, geoCurve: state.geoCurve || null, curveAlpha: geoCurveAlpha(),
    curves: cs.map(c => ({ name: c.name, trk: c.trk | 0, scale: geoClone(c.scale), color: c.color || null, fill: geoClone(c.fill), stack: c.stack || 0 })) };
}
/* The preset entry for a curve: same name (any case), else the same kind (gamma, total gas, ROP, MSE). */
function geoPreMatch(p, name) {
  const nm = x => String(x).trim().toLowerCase(), g = logGroup(name);
  return p.curves.find(x => nm(x.name) === nm(name)) || (g >= 0 ? p.curves.find(x => logGroup(x.name) === g) : null) || null;
}
/* Copies a preset entry's display settings onto a curve. */
function geoPreSet(c, m) {
  c.trk = m.trk | 0;
  if (m.scale) c.scale = geoClone(m.scale); else delete c.scale;
  if (m.color) c.color = m.color; else delete c.color;
  if (m.stack > 0) c.stack = m.stack; else delete c.stack;
  if (m.fill) c.fill = geoClone(m.fill); else delete c.fill;
}
/* Applies a preset to the open well: every curve (unknown ones hidden), the curve on path, switches and the height split. */
function geoPreApply(p) {
  const L = logsOf(state), cs = L ? L.curves : [];
  cs.forEach(c => { const m = geoPreMatch(p, c.name); if (m) geoPreSet(c, m); else c.trk = 0; });
  if (p.geoCurve) { const g = logGroup(p.geoCurve), nm = x => String(x).trim().toLowerCase();
    const c = cs.find(x => nm(x.name) === nm(p.geoCurve)) || (g >= 0 ? cs.find(x => logGroup(x.name) === g) : null);
    state.geoCurve = c ? c.name : null; } else state.geoCurve = null;
  state.geoMap = p.geoMap !== false;
  if (p.curveAlpha) state.geoCurveAlpha = p.curveAlpha;
  if (p.logTops != null) { LOGT.on = !!p.logTops; $('#logTopsOn').checked = LOGT.on; try { localStorage.setItem('wellplanner.logTops', LOGT.on ? '1' : '0'); } catch (e) {} }
  if (p.split) setGeoSplit(p.split, true);
  if (p.fold) { GEO_CARDS.forEach(k => { GEO.fold[k] = !!p.fold[k]; }); try { localStorage.setItem(GEO_FOLD_KEY, JSON.stringify(GEO.fold)); } catch (e) {} }
  if (L) logChanged(); else { autosave(); renderLogs(); drawGeo(); }
}
function renderGeoPre(msg) {
  const o = geoPreLoad(), sel = $('#geoPreSel'), cur = sel.value;
  sel.innerHTML = o.list.length ? o.list.map(p => `<option>${esc(p.name)}</option>`).join('') : '<option value="">no presets yet</option>';
  if (o.list.some(p => p.name === cur)) sel.value = cur; else if (o.def && o.list.some(p => p.name === o.def)) sel.value = o.def;
  sel.disabled = $('#bGeoPreApply').disabled = $('#bGeoPreDel').disabled = $('#geoPreDef').disabled = !o.list.length;
  $('#geoPreDef').checked = !!o.def && o.def === sel.value;
  if (msg !== undefined) $('#geoPreMsg').textContent = msg;
}
$('#geoPreSel').onchange = () => renderGeoPre('');
$('#bGeoPreSave').onclick = () => {
  const name = $('#geoPreName').value.trim() || $('#geoPreSel').value;
  if (!name) { renderGeoPre('Type a name for the preset first.'); return; }
  const o = geoPreLoad(), i = o.list.findIndex(p => p.name === name), p = geoPreTake(name);
  if (!p.curves.length) { renderGeoPre('Import logs and set them up first: a preset saves each curve\'s track, scale and fill.'); return; }
  if (i >= 0) o.list[i] = p; else o.list.push(p);
  geoPreStore(o); $('#geoPreName').value = ''; renderGeoPre(); $('#geoPreSel').value = name; renderGeoPre(`${i >= 0 ? 'Updated' : 'Saved'} preset "${name}" (${p.curves.length} curve${p.curves.length === 1 ? '' : 's'}, logs ${Math.round(p.split * 100)}% of the height).`);
};
$('#bGeoPreApply').onclick = () => { const o = geoPreLoad(), p = o.list.find(x => x.name === $('#geoPreSel').value); if (!p) return; geoPreApply(p); renderGeoPre(`Applied "${p.name}".`); };
$('#bGeoPreDel').onclick = () => {
  const o = geoPreLoad(), name = $('#geoPreSel').value, i = o.list.findIndex(p => p.name === name); if (i < 0) return;
  o.list.splice(i, 1); if (o.def === name) o.def = null; geoPreStore(o); renderGeoPre(`Deleted "${name}". Saving the current set-up under that name brings it back.`);
};
$('#geoPreDef').onchange = e => { const o = geoPreLoad(); o.def = e.target.checked ? $('#geoPreSel').value : null; geoPreStore(o); renderGeoPre(e.target.checked ? `New logs will be set up with "${o.def}".` : 'New logs get the built-in defaults.'); };
/* The preset ticked "Apply to new logs", or null. */
const geoPreDefault = () => { const o = geoPreLoad(); return o.def ? o.list.find(p => p.name === o.def) || null : null; };
renderGeoPre();
