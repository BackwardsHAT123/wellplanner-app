'use strict';
/* Owns: seismic section behind the Geosteering TVD vs MD chart (seisOf, seisUnder, openSeisPicker), actual formation top depths
 * (state.topsAct, actTopTvd). Uses: state, M, logsOf, setLogs, touchLogs, autosave, topsEff, esc, fmt, css (main); ACT (charts);
 * drawGeo, aheadOf (logs). File map and load order: CLAUDE.md "Architecture".
 *
 * A time section along the planned track, captured from the screen, is tied to the plan by picking points on it: where the
 * planned path crosses formation tops, plan targets, plan TD or a typed plan MD. Sideways each pick's distance along the track
 * fits one straight scale (WP.seisFit); down, time maps to TVD in straight pieces between picks (constant interval velocity).
 * A top's depth is the actual depth the wellsite geologist gave (state.topsAct) when there is one, else the prognosis.
 * The image and picks are kept with the well's logs (L.seis) so they are saved in the well file but stay out of undo. */

/* ---- actual formation tops ---- */
/* state.topsAct = { name: { md } or { tvd } }, whichever was typed. MD is on the actual wellbore (survey and projection,
 * else the plan). */
function actTopTvd(name) {
  const a = state.topsAct && state.topsAct[name]; if (!a) return null;
  if (isFinite(a.tvd)) return +a.tvd;
  if (!isFinite(a.md)) return null;
  const path = seisActualPath(); return path ? WP.planAtMd(path, +a.md).tvd : null;
}
function actTopMd(name) {
  const a = state.topsAct && state.topsAct[name]; if (!a) return null;
  if (isFinite(a.md)) return +a.md;
  const path = seisActualPath(); if (!path || !isFinite(a.tvd)) return null;
  const k = path.findIndex(r => r.tvd >= +a.tvd); if (k < 0) return null; if (k === 0) return path[0].md;
  const p = path[k - 1], q = path[k]; return p.md + (+a.tvd - p.tvd) / (q.tvd - p.tvd) * (q.md - p.md);
}
function seisActualPath() {
  const sv = ACT.rows; if (!sv) return M.survey || null;
  const pj = typeof aheadOf === 'function' && aheadOf();
  return sv.concat(pj ? pj.proj.rows.filter(r => r.md > sv[sv.length - 1].md) : []);
}

/* ---- storage ---- */
const seisOf = w => (logsOf(w) && logsOf(w).seis) || null;
function setSeis(w, S) {
  const L = logsOf(w) || setLogs(w, { curves: [] });
  if (S) L.seis = S; else { delete L.seis; if (!L.curves.length) setLogs(w, null); }
  touchLogs(w); autosave();
}
const SEISIMG = { src: null, img: null };   // decoded picture of the active well's section
function seisImg(S) {
  if (!S || !S.img) return null;
  if (SEISIMG.src !== S.img) { SEISIMG.src = S.img; SEISIMG.img = new Image(); SEISIMG.img.onload = () => { SEISCACHE.key = ''; drawGeo(); }; SEISIMG.img.src = S.img; }
  return SEISIMG.img.complete && SEISIMG.img.naturalWidth ? SEISIMG.img : null;
}

/* ---- picks to fit ---- */
/* Every pick with its plan MD, along-track distance h and TVD; label and src (actual or prognosis) for the lists. */
function seisPicks(S) {
  const sv = M.survey; if (!sv || !S) return [];
  const H = WP.hAlong(sv), fms = WP.formationMds(topsEff(), sv, state.surface), last = sv[sv.length - 1];
  return S.picks.map(p => {
    let md = null, tvd = null, label = '', src = 'plan';
    if (p.k === 'top') { const f = fms.find(t => t.name === p.name); label = p.name || 'pick a top'; if (f && f.md !== null) { md = f.md; tvd = f.tvd; const a = actTopTvd(p.name); if (a !== null) { tvd = a; src = 'actual'; } else src = 'prognosis'; } }
    else if (p.k === 'tgt') { const t = (M.misses || []).find(x => x.label === p.name); label = p.name || 'pick a target'; if (t) { md = t.md; tvd = WP.planAtMd(sv, md).tvd; } }
    else if (p.k === 'td') { label = 'Plan TD'; md = last.md; tvd = last.tvd; }
    else { label = 'MD ' + (isFinite(p.md) ? fmt(+p.md, 0) : '?'); if (isFinite(p.md)) { md = +p.md; tvd = WP.planAtMd(sv, md).tvd; } }
    return { label, src, md, tvd, h: md !== null ? WP.hAtMd(sv, H, md) : NaN, px: p.px, py: p.py };
  });
}
function seisFitNow(S) {
  if (!S || !M.survey) return null;
  const P = seisPicks(S).filter(p => Number.isFinite(p.px) && Number.isFinite(p.tvd) && Number.isFinite(p.h)); if (!P.length) return { err: 'No tie points picked yet.' };
  return WP.seisFit(P, 0, S.h);
}

/* ---- drawing behind the TVD chart ---- */
/* Called by lineChart inside the plot area, before the grid curves are drawn. Each screen column is one MD: its distance along the
 * track picks the image column, and the time-depth pieces stretch that column onto the chart's TVD axis. The warped picture is
 * kept until the zoom, the chart size or the tie changes, so hovering only re-blits it. */
const SEISCACHE = { key: '', cv: null };
function seisUnder(g, P) {
  const S = seisOf(state); if (!S || S.on === false || !M.survey) return;
  const img = seisImg(S), fit = img && seisFitNow(S); if (!fit || fit.err) return;
  const dpr = window.devicePixelRatio || 1, iw = Math.round(P.iw), ih = Math.round(P.ih), ys = fit.ys;
  const yy = ys.map(v => P.Y(v[1]) - P.m.t);
  const key = [S.img.length, S.img.slice(-40), JSON.stringify(fit.ys), fit.a, fit.b, P.xlo, P.xhi, iw, ih, dpr, yy[0], yy[yy.length - 1], M.survey.length, M.survey[M.survey.length - 1].md].join('|');
  if (SEISCACHE.key !== key) {
    const cv = SEISCACHE.cv || (SEISCACHE.cv = document.createElement('canvas'));
    cv.width = Math.max(1, iw * dpr); cv.height = Math.max(1, ih * dpr);
    const o = cv.getContext('2d'); o.setTransform(dpr, 0, 0, dpr, 0, 0); o.clearRect(0, 0, iw, ih); o.imageSmoothingEnabled = true;
    const H = WP.hAlong(M.survey);
    for (let cx = 0; cx < iw; cx++) {
      const md = P.xlo + (cx + 0.5) / iw * (P.xhi - P.xlo), px = fit.a + fit.b * WP.hAtMd(M.survey, H, md);
      if (!(px >= 0 && px < S.w - 1)) continue;
      for (let j = 0; j + 1 < ys.length; j++) {
        const y0 = yy[j], y1 = yy[j + 1], sy = ys[j][0], sh = ys[j + 1][0] - ys[j][0];
        if ((y0 < 0 && y1 < 0) || (y0 > ih && y1 > ih) || !(sh > 0)) continue;
        o.drawImage(img, px, sy, 1, sh, cx, y0, 1.6, y1 - y0);    // 1.6 px wide so neighbouring columns leave no seams
      }
    }
    SEISCACHE.key = key;
  }
  g.save(); g.globalAlpha = S.alpha == null ? 0.7 : S.alpha; g.drawImage(SEISCACHE.cv, P.m.l, P.m.t, iw, ih); g.restore();
}

/* ---- panel card ---- */
function renderSeis() {
  const S = seisOf(state), fit = S ? seisFitNow(S) : null;
  $('#bSeisPick').disabled = !S; $('#bSeisDel').hidden = !S;
  $('#seisOn').checked = !!S && S.on !== false; $('#seisOn').disabled = !S;
  const al = S && S.alpha != null ? S.alpha : 0.7; $('#seisAlpha').value = al; $('#seisAlphaV').textContent = Math.round(al * 100) + '%'; $('#seisAlpha').disabled = !S;
  $('#seisMsg').textContent = !S ? 'No seismic section on this well.' : !M.survey ? 'The plan is needed to place the section.'
    : fit && fit.err ? fit.err + ' Use Pick tie points… to finish.' : `Tied with ${S.picks.filter(p => isFinite(p.px)).length} points (${S.w} × ${S.h} px image).`;
}
$('#bSeisFile').onclick = () => $('#seisFile').click();
$('#seisFile').onchange = e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    const im = new Image();
    im.onload = () => {   // shrink big captures and store as JPEG so well files stay a manageable size
      const k = Math.min(1, 2400 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const o = cv.getContext('2d'); o.fillStyle = '#fff'; o.fillRect(0, 0, w, h); o.drawImage(im, 0, 0, w, h);
      const old = seisOf(state);
      setSeis(state, { img: cv.toDataURL('image/jpeg', 0.85), w, h, name: f.name, on: true, alpha: old && old.alpha != null ? old.alpha : 0.7,
        picks: [{ k: 'top', name: '' }, { k: 'top', name: '' }, { k: 'td' }] });
      SEISCACHE.key = ''; LOGZ.lo = LOGZ.hi = null; LOGZ.lat = true; renderSeis(); drawGeo(); openSeisPicker();   // a new section: zoom to Entire lateral
    };
    im.onerror = () => { $('#seisMsg').textContent = 'That file could not be read as a picture. Use a PNG or JPG screen capture.'; };
    im.src = rd.result;
  };
  rd.readAsDataURL(f);
};
$('#bSeisDel').onclick = () => { if (!confirm('Remove the seismic section (picture and tie points) from this well?')) return; setSeis(state, null); SEISCACHE.key = ''; renderSeis(); drawGeo(); };
$('#seisOn').onchange = e => { const S = seisOf(state); if (!S) return; S.on = e.target.checked; touchLogs(state); autosave(); drawGeo(); };
$('#seisAlpha').oninput = e => { const S = seisOf(state); if (!S) return; S.alpha = +e.target.value; $('#seisAlphaV').textContent = Math.round(S.alpha * 100) + '%'; touchLogs(state); autosave(); drawGeo(); };
$('#bSeisPick').onclick = () => openSeisPicker();

/* ---- tie point picker ---- */
/* Full-window view of the picture (wheel zooms at the pointer, drag pans, a click places the active pick) beside the list of tie
 * points and the formation tops with their actual depths. Once two points are tied, the plan is drawn on the picture in orange
 * so it can be compared with the planned path on the capture. */
function openSeisPicker() {
  const S = seisOf(state); if (!S) return;
  const snap = JSON.stringify({ picks: S.picks, act: state.topsAct || null });
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:1000;display:flex;padding:14px;gap:12px';
  ov.innerHTML = `<div style="flex:1;min-width:0;position:relative;background:#111;border-radius:10px;overflow:hidden"><canvas id="spCv" style="width:100%;height:100%;display:block;cursor:crosshair"></canvas>
      <div id="spTip" style="position:absolute;left:10px;top:8px;background:rgba(0,0,0,.65);color:#fff;font-size:13px;padding:4px 8px;border-radius:6px">Wheel zooms · drag pans · click places the highlighted point</div></div>
    <div style="width:430px;flex:0 0 auto;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:12px 14px;overflow:auto;display:flex;flex-direction:column;gap:10px">
      <h3 style="margin:0">Seismic tie points</h3>
      <div class="hint" style="margin:0">Pick at least two points on the planned path, far apart in depth: for example where it crosses two tops in the curve, and plan TD. Click a row's <b>Pick</b>, then the spot on the picture. A top uses its actual depth when you have given one below.</div>
      <div id="spRows" style="display:flex;flex-direction:column;gap:6px"></div>
      <div class="toolbar" style="margin:0"><button class="small" id="spAdd">Add tie point</button></div>
      <div id="spFit" class="hint" style="margin:0"></div>
      <h3 style="margin:6px 0 0">Formation tops</h3>
      <div class="hint" style="margin:0">Prognosis depths are where the plan crosses each top. Type the actual MD or TVD the wellsite geologist gives you; the other is worked out from the actual survey (or the plan where it has not been drilled).</div>
      <div id="spTops" style="display:grid;grid-template-columns:1fr auto auto auto auto;gap:4px 8px;align-items:center;font-size:13px"></div>
      <span class="grow"></span>
      <div class="toolbar" style="margin:0"><span class="grow"></span><button id="spCancel">Cancel</button><button class="primary" id="spDone">Done</button></div>
    </div>`;
  document.body.appendChild(ov);
  const $e = q => ov.querySelector(q), cv = $e('#spCv'), img = new Image(); img.src = S.img;
  let active = S.picks.findIndex(p => !isFinite(p.px)); if (active < 0) active = -1;
  const view = { k: 1, ox: 0, oy: 0, fitted: false };
  const changed = () => { touchLogs(state); autosave(); SEISCACHE.key = ''; rows(); drawPic(); drawGeo(); renderSeis(); };

  function opts(p) {
    const fms = M.survey ? WP.formationMds(topsEff(), M.survey, state.surface).filter(t => t.md !== null) : [];
    const o = [].concat(fms.map(t => ['top:' + t.name, 'Top: ' + t.name]), (M.misses || []).map(t => ['tgt:' + t.label, 'Target: ' + t.label]), [['td:', 'Plan TD'], ['md:', 'Typed plan MD']]);
    const cur = p.k + ':' + (p.k === 'top' || p.k === 'tgt' ? p.name || '' : '');
    return (p.k === 'top' && !p.name ? '<option value="top:" selected>Choose…</option>' : '') + o.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(t)}</option>`).join('');
  }
  function rows() {
    const R = seisPicks(S), fit = seisFitNow(S), ok = fit && !fit.err; let ri = 0;
    $e('#spRows').innerHTML = S.picks.map((p, i) => {
      const r = R[i], placed = isFinite(p.px), res = ok && placed && Number.isFinite(r.tvd) && Number.isFinite(r.h) ? fit.res[ri++] : null;
      return `<div style="display:grid;grid-template-columns:1fr auto auto;gap:6px;align-items:center;padding:6px;border:1px solid ${i === active ? 'var(--accent)' : 'var(--line)'};border-radius:8px">
        <select data-sk="${i}" style="width:100%">${opts(p)}</select>
        <button class="small${i === active ? ' primary' : ''}" data-sp="${i}">${placed ? 'Re-pick' : 'Pick'}</button><button class="small ghost" data-sx="${i}" title="Remove this tie point">×</button>
        ${p.k === 'md' ? `<label class="f" style="margin:0;grid-column:1/-1">Plan MD (ft)<input type="number" step="any" data-sm="${i}" value="${isFinite(p.md) ? p.md : ''}"></label>` : ''}
        <div class="mut" style="grid-column:1/-1;font-size:12px">${r && r.md !== null ? `MD ${fmt(r.md, 0)} · TVD ${fmt(r.tvd, 1)} ft${r.src === 'actual' ? ' <b>(actual top)</b>' : r.src === 'prognosis' ? ' (prognosis)' : ''}` : 'Not on the plan'}${placed ? ` · picked at ${Math.round(p.px)}, ${Math.round(p.py)} px` : ' · not picked'}${res !== null ? ` · off the sideways fit by ${fmt(res, 0)} ft` : ''}</div></div>`;
    }).join('');
    $e('#spFit').innerHTML = !fit ? '' : fit.err ? `<span style="color:var(--warn)">${esc(fit.err)}</span>`
      : `Sideways scale ${fmt(1 / Math.abs(fit.b), 2)} ft per pixel. Depth scale between picks, top down: ${fit.ftPerPx.map(v => fmt(v, 2)).join(', ')} ft per pixel` +
        (fit.ftPerPx.length > 1 ? ` (ratio ${fit.ftPerPx.slice(1).map((v, i) => fmt(v / fit.ftPerPx[i], 2)).join(', ')}: a ratio far from 1 means a fast or slow interval, or a mispick).` : '.') +
        (fit.res.length > 2 ? '' : ' With only two points the sideways fit cannot be checked; a third point (such as plan TD) shows any mispick.');
    tops();
  }
  function tops() {
    const fms = M.survey ? WP.formationMds(topsEff(), M.survey, state.surface) : [];
    const cell = (name, k, v, ph) => `<input type="number" step="any" data-ta="${esc(name)}" data-tk="${k}" value="${v}" placeholder="${ph}" style="width:84px;padding:2px 6px">`;
    $e('#spTops').innerHTML = '<b>Top</b><b>Prog MD</b><b>Prog TVD</b><b>Actual MD</b><b>Actual TVD</b>' + fms.map(t => {
      const a = (state.topsAct || {})[t.name] || {}, am = actTopMd(t.name), at = actTopTvd(t.name);
      return `<span>${esc(t.name)}</span><span>${t.md !== null ? fmt(t.md, 0) : '–'}</span><span>${fmt(t.tvd, 0)}</span>` +
        cell(t.name, 'md', isFinite(a.md) ? a.md : '', !isFinite(a.md) && am !== null ? fmt(am, 0) : '') + cell(t.name, 'tvd', isFinite(a.tvd) ? a.tvd : '', !isFinite(a.tvd) && at !== null ? fmt(at, 0) : '');
    }).join('');
  }
  $e('#spTops').addEventListener('change', e => {
    const c = e.target.closest('[data-ta]'); if (!c) return; const n = c.dataset.ta, v = parseFloat(c.value);
    state.topsAct = state.topsAct || {};
    if (isFinite(v)) state.topsAct[n] = { [c.dataset.tk]: v }; else delete state.topsAct[n];   // one depth per top: the one last typed
    changed();
  });
  $e('#spRows').addEventListener('change', e => {
    const s = e.target.closest('[data-sk]'), m = e.target.closest('[data-sm]');
    if (s) { const p = S.picks[+s.dataset.sk], [k, name] = s.value.split(/:(.*)/s); p.k = k; if (k === 'top' || k === 'tgt') p.name = name; else delete p.name; if (k !== 'md') delete p.md; changed(); }
    if (m) { const v = parseFloat(m.value); if (isFinite(v)) S.picks[+m.dataset.sm].md = v; else delete S.picks[+m.dataset.sm].md; changed(); }
  });
  $e('#spRows').addEventListener('click', e => {
    const b = e.target.closest('[data-sp]'), x = e.target.closest('[data-sx]');
    if (b) { active = +b.dataset.sp; rows(); drawPic(); }
    if (x) { S.picks.splice(+x.dataset.sx, 1); if (active >= S.picks.length) active = -1; changed(); }
  });
  $e('#spAdd').onclick = () => { S.picks.push({ k: 'top', name: '' }); active = S.picks.length - 1; changed(); };
  $e('#spCancel').onclick = () => { const o = JSON.parse(snap); S.picks = o.picks; if (o.act) state.topsAct = o.act; else delete state.topsAct; close(); };
  $e('#spDone').onclick = () => close();
  const onKey = e => { if (e.key === 'Escape') $e('#spCancel').click(); };
  document.addEventListener('keydown', onKey);
  function close() { document.removeEventListener('keydown', onKey); ro.disconnect(); ov.remove(); touchLogs(state); autosave(); SEISCACHE.key = ''; renderSeis(); drawGeo(); }

  // picture view
  function drawPic() {
    const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(r.width * dpr) || cv.height !== Math.round(r.height * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, r.width, r.height);
    if (!img.complete || !img.naturalWidth) return;
    if (!view.fitted) { view.k = Math.min(r.width / S.w, r.height / S.h); view.ox = (r.width - S.w * view.k) / 2; view.oy = (r.height - S.h * view.k) / 2; view.fitted = true; }
    const T = (x, y) => [view.ox + x * view.k, view.oy + y * view.k];
    g.imageSmoothingEnabled = view.k < 2; g.drawImage(img, view.ox, view.oy, S.w * view.k, S.h * view.k);
    const fit = seisFitNow(S);
    if (fit && !fit.err && M.survey) {          // the plan as this tie puts it on the picture
      const H = WP.hAlong(M.survey); g.strokeStyle = '#ff8a00'; g.lineWidth = 2; g.setLineDash([8, 5]); g.beginPath();
      M.survey.forEach((q, i) => { const p = T(fit.a + fit.b * H[i], WP.seisPy(fit, q.tvd)); i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]); }); g.stroke(); g.setLineDash([]);
    }
    const R = seisPicks(S);
    S.picks.forEach((p, i) => {
      if (!isFinite(p.px)) return; const [x, y] = T(p.px, p.py), on = i === active;
      g.strokeStyle = on ? '#ffeb3b' : '#00e5ff'; g.lineWidth = 2; g.beginPath(); g.moveTo(x - 10, y); g.lineTo(x + 10, y); g.moveTo(x, y - 10); g.lineTo(x, y + 10); g.stroke();
      g.font = '600 12px -apple-system,Segoe UI,system-ui,sans-serif'; const t = R[i] ? R[i].label : '', tw = g.measureText(t).width;
      g.fillStyle = 'rgba(0,0,0,.7)'; g.fillRect(x + 8, y - 22, tw + 8, 16); g.fillStyle = on ? '#ffeb3b' : '#00e5ff'; g.fillText(t, x + 12, y - 10);
    });
  }
  img.onload = drawPic;
  const ro = new ResizeObserver(() => drawPic()); ro.observe(cv);
  cv.addEventListener('wheel', e => {
    e.preventDefault(); const r = cv.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, f = Math.exp(-e.deltaY * 0.0015);
    const k = Math.max(0.05, Math.min(40, view.k * f)); view.ox = mx - (mx - view.ox) * k / view.k; view.oy = my - (my - view.oy) * k / view.k; view.k = k; drawPic();
  }, { passive: false });
  let drag = null;
  cv.addEventListener('mousedown', e => { drag = { x: e.clientX, y: e.clientY, ox: view.ox, oy: view.oy, moved: false }; });
  window.addEventListener('mousemove', function mv(e) {
    if (!document.body.contains(ov)) { window.removeEventListener('mousemove', mv); return; }
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 3) drag.moved = true;
    if (drag.moved) { view.ox = drag.ox + dx; view.oy = drag.oy + dy; drawPic(); }
  });
  window.addEventListener('mouseup', function up(e) {
    if (!document.body.contains(ov)) { window.removeEventListener('mouseup', up); return; }
    const d = drag; drag = null; if (!d || d.moved || e.target !== cv || active < 0) return;
    const r = cv.getBoundingClientRect(), px = (e.clientX - r.left - view.ox) / view.k, py = (e.clientY - r.top - view.oy) / view.k;
    if (px < 0 || py < 0 || px > S.w || py > S.h) return;
    S.picks[active].px = +px.toFixed(1); S.picks[active].py = +py.toFixed(1);
    const nx = S.picks.findIndex((p, i) => i > active && !isFinite(p.px)); active = nx;   // on to the next point still to pick
    changed();
  });
  rows();
}
