'use strict';
/* Owns: pickStage, renderStagePanel, tracerColor (Stages and tracers panel of the Profile tab). Uses: state, autosave (main); download, safeName, apiTag (project); PROF, renderProfile (profile); openPanel (layout). File map and load order: CLAUDE.md "Architecture". */
/* state.stages = [{ n, plug, perfs: [cluster MDs, shallow to deep], gun (ft per cluster), spf, top (typed; else automatic) }]
 * state.tracers = [{ name, phase: 'oil'|'water', stages: [n] }] */
const TRACER_COLS = ['#8e44ad', '#0b7a75', '#c0392b', '#1f6fb2', '#b7791f', '#2e7d32', '#ad1457', '#455a64'];
const tracerColor = i => TRACER_COLS[i % TRACER_COLS.length];
/* Select a stage: shift takes everything from the last one picked, cmd / ctrl adds or drops one. The last picked is the one edited. */
function pickStage(n, range, toggle) {
  const sel = PROF.sel, last = sel[sel.length - 1];
  if (range && last != null) PROF.sel = (state.stages || []).map(s => s.n).filter(k => k >= Math.min(last, n) && k <= Math.max(last, n) && k !== n).concat(n);
  else if (toggle) PROF.sel = sel.includes(n) ? sel.filter(k => k !== n) : sel.concat(n);
  else PROF.sel = [n];
  if (LAYOUT.panel !== 'stages') openPanel('stages'); else renderProfile();
}
const stageCur = () => (state.stages || []).find(s => s.n === PROF.sel[PROF.sel.length - 1]) || null;
function stageChanged() { autosave(); renderProfile(); }
function renderStagePanel() {
  const box = $('#stgEdit'); if (!box || LAYOUT.panel !== 'stages') return;
  const S = state.stages || [], s = stageCur(), T = state.tracers || [];
  if (!S.length) box.innerHTML = '<div class="hint">No stages yet. Paste the table with Stages… above the chart.</div>';
  else {
    const num = (k, v, extra) => `<input type="number" step="any" data-s="${k}" value="${v != null ? v : ''}" ${extra || ''}>`;
    let h = `<label class="f">Stage<select data-s="pick"><option value="">click one on the chart</option>${S.map(x => `<option value="${x.n}"${s && x.n === s.n ? ' selected' : ''}>Stage ${x.n}</option>`).join('')}</select></label>`;
    if (PROF.sel.length > 1) h += `<div class="hint">${PROF.sel.length} stages selected: ${WP.formatRanges(PROF.sel)}. Editing stage ${s.n}.</div>`;
    if (s) {
      const iv = WP.stageIntervals(S).find(x => x.n === s.n), shots = WP.stageShots(s), c = s.perfs.length;
      h += `<div class="hint" style="margin:4px 0">Interval ${fmt(iv.top, 0)} to ${fmt(iv.bot, 0)} ft (${fmt(iv.bot - iv.top, 0)} ft)</div>` +
        `<div class="g2"><label class="f">Stage top (MD)${num('top', s.top, `placeholder="auto ${Math.round(iv.top)}"`)}</label><label class="f">Plug depth (MD)${num('plug', s.plug)}</label><label class="f">Clusters${num('count', c, 'min="1" max="40" step="1"')}</label><span></span>` +
        `<label class="f">Gun length (ft)${num('gun', s.gun, 'min="0"')}</label><label class="f">Shots per ft${num('spf', s.spf, 'min="0"')}</label></div>` +
        `<div style="margin:6px 0;font-size:14px">${shots != null ? `<b>${shots} shots</b> in the stage (${Math.round(s.gun * s.spf * 10) / 10} per cluster)` : 'Enter gun length and shots per ft to count shots.'}</div>` +
        `<div class="toolbar"><button class="small" data-sb="gunsel"${PROF.sel.length > 1 ? '' : ' disabled'}>Guns to selected</button><button class="small" data-sb="gunall">Guns to all stages</button></div>` +
        `<div style="display:grid;grid-template-columns:auto 1fr auto;gap:4px 8px;align-items:center;margin-top:8px;font-size:14px">` +
        s.perfs.map((md, i) => [md, i]).reverse().map(([md, i]) => `<span>Cluster ${c - i}</span><input type="number" step="any" data-s="perf" data-i="${i}" value="${md}"><button class="small ghost" data-sb="delperf" data-i="${i}" title="Remove this cluster">×</button>`).join('') + `</div>` +
        `<div class="toolbar" style="margin-top:8px"><button class="small ghost" data-sb="delstage">Delete stage ${s.n}</button></div>`;
    }
    box.innerHTML = h;
  }
  $('#trList').innerHTML = T.length ? T.map((t, i) => `<div data-t="${i}" style="display:grid;grid-template-columns:14px 1fr auto auto;gap:4px 6px;align-items:center;margin-bottom:10px;font-size:14px">` +
    `<span style="width:12px;height:12px;border-radius:3px;background:${tracerColor(i)}"></span><input type="text" data-k="name" value="${esc(t.name)}" placeholder="Tracer name">` +
    `<select data-k="phase" style="width:auto"><option value="oil"${t.phase === 'oil' ? ' selected' : ''}>Oil</option><option value="water"${t.phase === 'water' ? ' selected' : ''}>Water</option></select><button class="small ghost" data-tb="del" title="Remove this tracer">×</button>` +
    `<span></span><input type="text" data-k="stages" value="${WP.formatRanges(t.stages)}" placeholder="Stages, e.g. 1-5, 8"><button class="small" data-tb="use" style="grid-column:3/-1"${PROF.sel.length ? '' : ' disabled'}>Use selected</button></div>`).join('') : '<div class="hint">No tracers yet.</div>';
}
$('#stgEdit').addEventListener('change', e => {
  const k = e.target.dataset.s; if (!k) return;
  if (k === 'pick') { PROF.sel = e.target.value ? [+e.target.value] : []; renderProfile(); return; }
  const s = stageCur(); if (!s) return;
  const v = parseFloat(e.target.value), ok = isFinite(v) && v > 0;
  if (k === 'plug') s.plug = ok ? v : null;
  else if (k === 'gun' || k === 'spf' || k === 'top') { if (ok) s[k] = v; else delete s[k]; }
  else if (k === 'perf') { if (ok) s.perfs[+e.target.dataset.i] = v; s.perfs.sort((a, b) => a - b); }
  else if (k === 'count') {
    const n = Math.round(v); if (!(n >= 1 && n <= 40) || n === s.perfs.length) { renderStagePanel(); return; }
    const hi = s.perfs.length ? s.perfs[0] : s.plug - 100, lo = s.perfs.length > 1 ? s.perfs[s.perfs.length - 1] : s.plug - 5;
    s.perfs = n === 1 ? [Math.round((hi + lo) / 2)] : Array.from({ length: n }, (_, i) => Math.round(hi + (lo - hi) * i / (n - 1)));
  }
  stageChanged();
});
$('#stgEdit').addEventListener('click', e => {
  const b = e.target.closest('[data-sb]'), s = stageCur(); if (!b || !s) return;
  const k = b.dataset.sb;
  if (k === 'delperf') { if (s.perfs.length < 2) return; s.perfs.splice(+b.dataset.i, 1); }
  else if (k === 'gunsel' || k === 'gunall') (state.stages || []).filter(x => k === 'gunall' || PROF.sel.includes(x.n)).forEach(x => { ['gun', 'spf'].forEach(f => { if (s[f] != null) x[f] = s[f]; else delete x[f]; }); });
  else if (k === 'delstage') { if (!confirm(`Delete stage ${s.n} from this well?`)) return; state.stages = state.stages.filter(x => x !== s); PROF.sel = []; if (!state.stages.length) delete state.stages; }
  stageChanged();
});
$('#trList').addEventListener('change', e => {
  const row = e.target.closest('[data-t]'), k = e.target.dataset.k; if (!row || !k) return;
  state.tracers[+row.dataset.t][k] = k === 'stages' ? WP.parseRanges(e.target.value) : e.target.value.trim();
  autosave();
  setTimeout(renderProfile);      // after the focus has moved on, so tabbing between boxes works
});
$('#trList').addEventListener('click', e => {
  const b = e.target.closest('[data-tb]'), row = e.target.closest('[data-t]'); if (!b || !row) return;
  const i = +row.dataset.t;
  if (b.dataset.tb === 'del') { state.tracers.splice(i, 1); if (!state.tracers.length) delete state.tracers; }
  else state.tracers[i].stages = PROF.sel.slice().sort((a, c) => a - c);
  stageChanged();
});
$('#bTrAdd').onclick = () => {
  const T = state.tracers || (state.tracers = []);
  T.push({ name: 'Tracer ' + (T.length + 1), phase: 'oil', stages: PROF.sel.slice().sort((a, b) => a - b) });
  stageChanged();
};
$('#bStgCsv').onclick = () => {
  if (state.stages) download(safeName() + (apiTag() ? '_' + apiTag() : '') + '_stages.csv', WP.stageCsv(state.stages, state.tracers), 'text/csv');
};
