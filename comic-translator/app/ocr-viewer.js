/* =====================================================================
   Duet 추가 기능 — 스캔본·만화 뷰어
   ---------------------------------------------------------------------
   app/ocr.js 가 불러온다 (원본 앱은 이 파일을 모른다).
   글자 인식으로 만든 프로젝트를 ‘읽는 화면’으로 보여 준다: 왼쪽에 원본 쪽,
   오른쪽에 그 쪽의 글과 번역. 원본 앱의 작업 화면 위를 통째로 덮는 별도 화면이며,
   원본 앱의 화면·스타일은 바꾸지 않는다 (색 변수와 .btn 모양만 빌려 쓴다).
   번역·되돌리기·저장은 원본 앱의 기능을 그대로 부른다 (DuetOCR.init 으로 받은 도구).
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
let api = null;
const L = (ko, en) => (api?.UI_LANG || 'ko') === 'ko' ? ko : en;
const $ = (s, el = document) => el.querySelector(s);
const KEY = 'duet-scan-viewer';
const st = Object.assign({ side: 420, fit: 'page', zoom: 1, show: 'both', overlay: false }, (() => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } })());
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} };
const VIEW_SIDE = 2400;        // 쪽 그림을 그리는 긴 변 (확대해도 선명하도록 넉넉하게)

let el = null, open = false, projId = null, page = 0, sel = -1;
let srcP = null, srcFor = null, seq = 0, listKey = '', topKey = '', lastWheel = 0, cur = null;
const cache = new Map();       // 쪽 번호 → 그려 둔 그림 (앞뒤 쪽을 빨리 넘기려고 몇 장만 둔다)

const css = `
#scanView{position:fixed;inset:0;z-index:40;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);font-size:14px}
#scanView[hidden],#scanView [hidden]{display:none!important}
#scanView .sv-top{display:flex;align-items:center;gap:6px;height:54px;padding:0 12px;border-bottom:1px solid var(--line);background:var(--panel);flex:none;white-space:nowrap}
#scanView .sv-top .btn{height:32px;padding:0 10px;font-size:13px;flex:none}
#scanView .sv-top .btn.on{background:var(--hover);color:var(--accent)}
#scanView .sv-title{font-weight:600;font-size:14.5px;overflow:hidden;text-overflow:ellipsis;min-width:60px;margin:0 6px}
#scanView .sv-grow{flex:1;min-width:8px}
#scanView .sv-sep{width:1px;height:22px;background:var(--line);margin:0 4px;flex:none}
#scanView #svPage{width:52px;height:30px;text-align:center;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--ink);font:inherit;font-size:13px}
#scanView #svCount{color:var(--ink3);font-size:13px}
#scanView .sv-run{color:var(--ink2);font-size:13px}
#scanView .sv-body{flex:1;min-height:0;display:flex}
#scanView .sv-stage{flex:1;min-width:0;overflow:auto;background:var(--bg2);padding:14px;display:flex}
#scanView .sv-page{position:relative;margin:auto;flex:none;background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.22)}
#scanView .sv-page canvas{display:block;width:100%;height:100%}
#scanView .sv-layer{position:absolute;inset:0}
#scanView .sv-box{position:absolute;border-radius:6px;cursor:pointer;outline:1.5px solid transparent;transition:outline-color .12s,background .12s}
#scanView .sv-box:hover{outline-color:rgba(232,146,0,.55)}
#scanView .sv-box.on{outline-color:rgba(232,146,0,.95);background:rgba(255,186,48,.22)}
#scanView .sv-badge{position:absolute;top:-13px;min-width:18px;height:18px;padding:0 4px;border-radius:9px;background:var(--accent);color:#fff;font:600 11px/18px var(--sans,system-ui);text-align:center;box-shadow:0 1px 3px rgba(0,0,0,.3)}
#scanView .sv-hl{position:absolute;background:rgba(255,186,48,.30);outline:1.5px solid rgba(232,146,0,.85);border-radius:2px;pointer-events:none}
#scanView .sv-ov{position:absolute;display:flex;align-items:center;justify-content:center;text-align:center;overflow:hidden;background:#fff;color:#111;border-radius:14px;padding:3px;line-height:1.25;word-break:keep-all;overflow-wrap:anywhere;cursor:pointer;font-family:var(--sans,system-ui)}
#scanView .sv-ov.on{box-shadow:0 0 0 2px rgba(232,146,0,.95)}
#scanView .sv-msg{margin:auto;text-align:center;color:var(--ink3);font-size:13.5px;line-height:1.8}
#scanView .sv-grip{width:7px;margin:0 -3px;cursor:col-resize;z-index:2;flex:none}
#scanView .sv-side{flex:none;display:flex;flex-direction:column;border-left:1px solid var(--line);background:var(--panel);min-width:0}
#scanView .sv-tabs{display:flex;gap:4px;padding:8px 10px;border-bottom:1px solid var(--line);flex:none}
#scanView .sv-tabs .btn{flex:1;justify-content:center;height:30px;font-size:12.5px;padding:0 6px}
#scanView .sv-tabs .btn.on{background:var(--hover);color:var(--accent)}
#scanView .sv-list{flex:1;min-height:0;overflow:auto;padding:8px 10px 40px}
#scanView .sv-empty{padding:30px 10px;text-align:center;color:var(--ink3);font-size:13px;line-height:1.7}
#scanView .sv-item{display:flex;gap:8px;padding:9px 8px;margin-bottom:6px;border:1px solid transparent;border-radius:10px;background:var(--card)}
#scanView .sv-item.on{border-color:var(--accent)}
#scanView .sv-item.busy .sv-tr{opacity:.45}
#scanView .sv-no{flex:none;width:22px;height:20px;border-radius:10px;background:var(--hover);color:var(--ink2);font-size:11px;font-weight:600;line-height:20px;text-align:center;margin-top:3px;cursor:pointer}
#scanView .sv-item.on .sv-no{background:var(--accent);color:#fff}
#scanView .sv-txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
#scanView .sv-txt textarea{display:block;width:100%;box-sizing:border-box;resize:none;overflow:hidden;border:0;outline:0;background:transparent;color:var(--ink);font:inherit;line-height:1.55;padding:2px 4px;border-radius:6px}
#scanView .sv-txt textarea:focus{background:var(--hover)}
#scanView .sv-src{color:var(--ink2)!important;font-size:13px!important}
#scanView .sv-tr{font-size:14.5px!important}
#scanView .sv-list.only-tr .sv-src,#scanView .sv-list.only-src .sv-tr{display:none}
#scanView .sv-tools{flex:none;display:flex;flex-direction:column;gap:2px;opacity:0;transition:opacity .12s}
#scanView .sv-item:hover .sv-tools,#scanView .sv-item.on .sv-tools{opacity:1}
#scanView .sv-tools button{width:24px;height:22px;border-radius:6px;color:var(--ink3);font-size:13px;line-height:1}
#scanView .sv-tools button:hover{background:var(--hover);color:var(--ink)}`;

function build(){
  document.head.appendChild(Object.assign(document.createElement('style'), { textContent: css }));
  el = document.createElement('div'); el.id = 'scanView'; el.hidden = true;
  el.innerHTML = `
    <div class="sv-top">
      <button class="btn ghost" data-sv="close" title="${L('뷰어를 닫고 첫 화면으로', 'Close the viewer')}">← ${L('나가기', 'Exit')}</button>
      <span class="sv-title" id="svTitle"></span>
      <span class="sv-sep"></span>
      <button class="btn ghost" data-sv="prev" title="${L('이전 쪽 (PageUp)', 'Previous page (PageUp)')}">‹</button>
      <input id="svPage" type="number" min="1"><span id="svCount"></span>
      <button class="btn ghost" data-sv="next" title="${L('다음 쪽 (PageDown)', 'Next page (PageDown)')}">›</button>
      <span class="sv-sep"></span>
      <button class="btn ghost" data-sv="fit" id="svFit"></button>
      <button class="btn ghost" data-sv="out" title="${L('작게 (−)', 'Zoom out (−)')}">−</button>
      <button class="btn ghost" data-sv="in" title="${L('크게 (+)', 'Zoom in (+)')}">＋</button>
      <button class="btn ghost" data-sv="overlay" id="svOverlay" title="${L('번역문을 말풍선 자리에 얹어서 보기', 'Show translations over the speech bubbles')}">${L('말풍선에 번역 얹기', 'Translation in bubbles')}</button>
      <span class="sv-grow"></span>
      <span class="sv-run" id="svRun" hidden></span>
      <button class="btn line" data-sv="stop" id="svStop" hidden>${L('번역 중지', 'Stop')}</button>
      <button class="btn line" data-sv="trPage" id="svTrPage"></button>
      <button class="btn primary" data-sv="trAll" id="svTrAll"></button>
      <span class="sv-sep"></span>
      <button class="btn ghost" data-sv="editor" title="${L('이 작업을 원래의 교정 화면에서 열기', 'Open this project in the editing workspace')}">${L('교정 화면', 'Editor')}</button>
    </div>
    <div class="sv-body">
      <div class="sv-stage" id="svStage"></div>
      <div class="sv-grip"></div>
      <aside class="sv-side">
        <div class="sv-tabs">
          <button class="btn ghost" data-sv="show" data-v="both">${L('원문 + 번역', 'Both')}</button>
          <button class="btn ghost" data-sv="show" data-v="tr">${L('번역만', 'Translation')}</button>
          <button class="btn ghost" data-sv="show" data-v="src">${L('원문만', 'Source')}</button>
        </div>
        <div class="sv-list" id="svList"></div>
      </aside>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', onClick);
  el.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') grow(e.target); });
  el.addEventListener('change', e => {
    if (e.target.id === 'svPage') return goTo(pages()[Math.round(+e.target.value) - 1] ?? page);
    if (e.target.tagName === 'TEXTAREA') commitField(e.target);
  });
  el.addEventListener('focusin', e => { const it = e.target.closest?.('.sv-item'); if (it) select(+it.dataset.i, false); });
  $('#svStage', el).addEventListener('wheel', onWheel, { passive: false });
  $('.sv-grip', el).addEventListener('mousedown', e => {
    e.preventDefault();
    const move = ev => { st.side = Math.round(Math.min(innerWidth * 0.6, Math.max(260, innerWidth - ev.clientX))); layout(); };
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); save(); layout(true); };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  });
  addEventListener('resize', () => { if (open) layout(true); });
  addEventListener('keydown', onKey, true);
  setInterval(tick, 300);
}

// ---------- 프로젝트 읽기 ----------
const state = () => api.state();
const proj = () => state().proj;
const scan = () => proj()?.scan?.L ? proj().scan : null;
const segs = () => proj().segs;
const isManga = () => scan()?.mode === 'manga';
function pages(){
  const sc = scan(); if (!sc) return [];
  let [a, b] = sc.pages || [];
  if (!a) { const ns = sc.L.map(l => l[0]); a = Math.min(...ns); b = Math.max(...ns); }
  return Array.from({ length: Math.max(1, b - a + 1) }, (_, i) => a + i);
}
// 쪽 번호 → 그 쪽의 문장 번호들. 줄 정보가 없는 문장(교정 화면에서 나눈 문장 등)은 앞 문장의 쪽을 따른다
function index(){
  const sc = scan(), m = new Map(); let pg = pages()[0];
  segs().forEach((x, i) => { if (x.ln && sc.L[x.ln[0]]) pg = sc.L[x.ln[0]][0]; if (!m.has(pg)) m.set(pg, []); m.get(pg).push(i); });
  return m;
}
const itemsHere = () => index().get(page) || [];
const linesOf = i => segs()[i]?.ln || null;
const pageOfSeg = i => { for (const [pg, list] of index()) if (list.includes(i)) return pg; return 0; };

// ---------- 열기 · 닫기 ----------
function show(){
  if (!api || !scan()) return false;
  if (!el) build();
  const p = proj();
  if (projId !== p.id) { closeSrc(); projId = p.id; page = 0; sel = -1; }
  open = true; el.hidden = false; listKey = topKey = '';
  const rec = [{ id: p.id, mode: p.scan.mode || 'book', ts: Date.now() }, ...(NS._prefs().recent || []).filter(r => r.id !== p.id)].slice(0, 12);
  NS._setPrefs({ recent: rec, seen: { ...(NS._prefs().seen || {}), [p.id]: p.scan.mode || 'book' } });
  const a = state().active;
  if (!page) page = (a > 0 && pageOfSeg(a)) || pages()[0];
  layout(); draw();
  return true;
}
async function hide(then){
  if (!open) return;
  document.activeElement?.blur?.();               // 고치던 칸을 먼저 반영
  const keep = sel;
  open = false; el.hidden = true; cur = null;
  if (then === 'home') { closeSrc(); projId = null; await api.home(); }
  else if (then === 'editor') { api.render(); if (keep >= 0) api.focusSeg(keep, false); }
}
function closeSrc(){ srcP?.then(s => s.close()).catch(() => {}); srcP = srcFor = null; for (const c of cache.values()) c.width = c.height = 0; cache.clear(); }
function getSrc(){
  const p = proj();
  if (srcP && srcFor === p.id) return srcP;
  closeSrc(); srcFor = p.id;
  return srcP = NS._source(p);
}
async function pageCanvas(no){
  if (cache.has(no)) { const c = cache.get(no); cache.delete(no); cache.set(no, c); return c; }
  const sp = getSrc(), forId = srcFor, c = await (await sp).canvas(no, { max: VIEW_SIDE });
  if (srcFor !== forId) { c.width = c.height = 0; throw new Error('stale'); }
  cache.set(no, c);
  while (cache.size > 4) { const [k, old] = cache.entries().next().value; if (old !== cur) old.width = old.height = 0; cache.delete(k); }
  return c;
}

// ---------- 그리기 ----------
function layout(redraw){
  if (!el) return;
  $('.sv-side', el).style.width = st.side + 'px';
  $('#svFit', el).textContent = st.fit === 'page' ? L('쪽 맞춤', 'Fit page') : L('폭 맞춤', 'Fit width');
  $('#svOverlay', el).classList.toggle('on', !!st.overlay);
  $('#svOverlay', el).hidden = !isManga();
  el.querySelectorAll('[data-sv="show"]').forEach(b => b.classList.toggle('on', b.dataset.v === st.show));
  const list = $('#svList', el); list.classList.toggle('only-tr', st.show === 'tr'); list.classList.toggle('only-src', st.show === 'src');
  if (redraw) { sizePage(); drawBoxes(); list.querySelectorAll('textarea').forEach(grow); }
}
function sizePage(){
  const wrap = $('.sv-page', el), stage = $('#svStage', el); if (!wrap || !cur) return;
  const W = stage.clientWidth - 28, H = stage.clientHeight - 28, ar = cur.width / cur.height;
  let w, h;
  if (st.fit === 'width') { w = W * st.zoom; h = w / ar; }
  else { h = H; w = h * ar; if (w > W) { w = W; h = w / ar; } w *= st.zoom; h *= st.zoom; }
  wrap.style.width = Math.max(80, Math.round(w)) + 'px'; wrap.style.height = Math.max(80, Math.round(h)) + 'px';
}
async function draw(){
  const my = ++seq, stage = $('#svStage', el), sc = scan(); if (!sc) return;
  listKey = topKey = ''; syncTop(); syncList();
  let c;
  try { c = await pageCanvas(page); }
  catch (e) {
    if (my !== seq || e.message === 'stale') return;
    const what = sc.kind === 'img' ? L('원본 그림 파일을 찾을 수 없습니다.', 'The original images cannot be found.') : L('원본 PDF를 찾을 수 없습니다.', 'The original PDF cannot be found.');
    cur = null; closeSrc();
    stage.innerHTML = `<div class="sv-msg">${what}<br><small>${api.esc(sc.path || sc.files?.[0] || sc.name || '')}</small><br><br><button class="btn line" data-sv="relink">${L('원본 파일 다시 찾기', 'Locate the original')}</button><br><small>${L('글과 번역은 그대로 볼 수 있습니다.', 'Text and translations are still available.')}</small></div>`;
    return;
  }
  if (my !== seq) return;
  cur = c;
  const wrap = document.createElement('div'); wrap.className = 'sv-page';
  const layer = document.createElement('div'); layer.className = 'sv-layer';
  wrap.append(c, layer); stage.replaceChildren(wrap); stage.scrollTop = 0; stage.scrollLeft = sc.rtl ? stage.scrollWidth : 0;
  sizePage(); drawBoxes();
  // 다음 쪽을 미리 그려 둔다
  const ps = pages(), nx = ps[ps.indexOf(page) + 1];
  if (nx && !cache.has(nx)) setTimeout(() => { if (open && my === seq) pageCanvas(nx).catch(() => {}); }, 150);
}
const boxStyle = (b, grow = 0) => `left:${b[1] / 10 - grow}%;top:${b[2] / 10 - grow}%;width:${(b[3] - b[1]) / 10 + grow * 2}%;height:${(b[4] - b[2]) / 10 + grow * 2}%`;
function drawBoxes(){
  const layer = $('.sv-layer', el), sc = scan(); if (!layer || !sc) return;
  const items = itemsHere(), s = segs(); let html = '';
  if (isManga()) {
    items.forEach((i, k) => {
      const b = s[i].ln && sc.L[s[i].ln[0]]; if (!b || b[0] !== page) return;
      const on = i === sel ? ' on' : '';
      if (st.overlay && s[i].t.trim()) html += `<div class="sv-ov${on}" data-i="${i}" style="${boxStyle(b, 1.8)}">${api.esc(s[i].t)}</div>`;
      else html += `<div class="sv-box${on}" data-i="${i}" style="${boxStyle(b, 0.6)}"><span class="sv-badge" style="${sc.rtl ? 'right' : 'left'}:-13px">${k + 1}</span></div>`;
    });
  } else {
    const ln = sel >= 0 ? linesOf(sel) : null;
    if (ln) for (let j = ln[0]; j <= ln[1]; j++) { const b = sc.L[j]; if (b && b[0] === page) html += `<div class="sv-hl" style="${boxStyle(b, 0.35)}"></div>`; }
  }
  layer.innerHTML = html;
  // 얹은 번역문은 상자에 들어가도록 글자 크기를 줄인다
  layer.querySelectorAll('.sv-ov').forEach(o => {
    const top = Math.min(26, Math.max(10, o.clientHeight * 0.2)), over = () => o.scrollHeight > o.clientHeight + 1 || o.scrollWidth > o.clientWidth + 1;
    const fit = min => { let fs = top; o.style.fontSize = fs + 'px'; while (fs > min && over()) { fs -= 1; o.style.fontSize = fs + 'px'; } return !over(); };
    o.style.overflowWrap = 'normal';                       // 먼저 낱말을 쪼개지 않고 맞춰 보고, 안 되면 쪼갠다
    if (!fit(11)) { o.style.overflowWrap = 'anywhere'; fit(8); }
  });
}
function grow(ta){ if (!ta.offsetParent) return; ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; }
function drawList(items){
  const list = $('#svList', el), s = segs(), esc = api.esc;
  if (!items.length) { list.innerHTML = `<div class="sv-empty">${L('이 쪽에서는 글자를 찾지 못했습니다.', 'No text was found on this page.')}</div>`; return; }
  list.innerHTML = items.map((i, k) => `
    <div class="sv-item${i === sel ? ' on' : ''}" data-i="${i}">
      <div class="sv-no" data-sv="pick">${k + 1}</div>
      <div class="sv-txt">
        <textarea class="sv-src" rows="1" spellcheck="false" data-f="s" title="${L('읽은 원문 (잘못 읽은 글자는 여기서 고칩니다)', 'Recognized text (fix misread characters here)')}">${esc(s[i].s)}</textarea>
        <textarea class="sv-tr" rows="1" spellcheck="false" data-f="t" placeholder="${L('아직 번역하지 않았습니다', 'Not translated yet')}">${esc(s[i].t)}</textarea>
      </div>
      <div class="sv-tools">
        <button data-sv="re" title="${L('이 글만 다시 번역', 'Translate this again')}">↻</button>
        <button data-sv="del" title="${L('목록에서 빼기 (잘못 잡힌 글자 등)', 'Remove from the list')}">✕</button>
      </div>
    </div>`).join('');
  list.querySelectorAll('textarea').forEach(grow);
  list.scrollTop = 0;
}
// 번역이 들어오거나 교정 화면·되돌리기로 글이 바뀌면 따라 고친다 (고치고 있는 칸은 건드리지 않는다)
function syncList(){
  const items = itemsHere(), s = segs(), list = $('#svList', el);
  const key = page + ':' + items.map(i => s[i].id).join(',');
  if (key !== listKey) { listKey = key; drawList(items); drawBoxes(); return; }
  let changed = false; const busy = state().busy;
  list.querySelectorAll('.sv-item').forEach(it => {
    const i = +it.dataset.i, x = s[i]; if (!x) return;
    it.classList.toggle('busy', !!busy?.has?.(i));
    it.querySelectorAll('textarea').forEach(ta => {
      const v = x[ta.dataset.f] || '';
      if (ta !== document.activeElement && ta.value !== v) { ta.value = v; grow(ta); changed = true; }
    });
  });
  if (changed && st.overlay) drawBoxes();
}
function syncTop(){
  const p = proj(), s = segs(), ps = pages(), here = itemsHere(); let all = 0, mine = 0;
  for (let i = 0; i < s.length; i++) if (s[i].st === 0) all++;
  for (const i of here) if (s[i].st === 0) mine++;
  const run = state().running, info = state().runInfo;
  const key = [p.title, page, ps.length, all, mine, run, run ? info?.done : 0].join('|');
  if (key === topKey) return; topKey = key;
  $('#svTitle', el).textContent = p.title;
  const pi = $('#svPage', el); if (pi !== document.activeElement) pi.value = ps.indexOf(page) + 1; pi.max = ps.length;
  $('#svCount', el).textContent = `/ ${api.fmt(ps.length)}`;
  $('#svTrPage', el).textContent = `${L('이 쪽 번역', 'Translate page')} (${api.fmt(mine)})`;
  $('#svTrAll', el).textContent = `${L('전체 번역', 'Translate all')} (${api.fmt(all)})`;
  $('#svTrPage', el).hidden = $('#svTrAll', el).hidden = !!run;
  $('#svTrPage', el).disabled = !mine; $('#svTrAll', el).disabled = !all;
  $('#svStop', el).hidden = $('#svRun', el).hidden = !run;
  if (run) $('#svRun', el).textContent = `${L('번역 중', 'Translating')} ${api.fmt(info?.done || 0)} / ${api.fmt(info?.total || 0)}`;
}
// 300ms 마다 앱 상태를 보고 따라간다 (원본 앱의 그리기 함수를 건드리지 않기 위한 방식)
function tick(){
  if (!open) return;
  const p = proj();
  if (!p || p.id !== projId || !scan()) { open = false; el.hidden = true; cur = null; closeSrc(); projId = null; return; }
  syncList(); syncTop();
}

// ---------- 움직임 ----------
function goTo(no){
  const ps = pages(); if (!ps.includes(no) || no === page) { topKey = ''; return syncTop(); }
  document.activeElement?.blur?.();
  page = no; sel = -1; draw();
}
function step(d){ const ps = pages(), k = ps.indexOf(page) + d; if (k >= 0 && k < ps.length) goTo(ps[k]); }
function select(i, scroll = true){
  if (i === sel) return;
  sel = i;
  el.querySelectorAll('.sv-item').forEach(it => it.classList.toggle('on', +it.dataset.i === i));
  drawBoxes();
  if (scroll) $(`.sv-item[data-i="${i}"]`, el)?.scrollIntoView({ block: 'nearest' });
  else $('.sv-page .on, .sv-hl', el)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}
function focusItem(i){
  select(i);
  const it = $(`.sv-item[data-i="${i}"]`, el); if (!it) return;
  (st.show === 'src' ? $('.sv-src', it) : $('.sv-tr', it))?.focus({ preventScroll: true });
}
// 책·문서: 원본에서 누른 자리와 가장 가까운 줄 → 그 줄에 걸친 문장
function pickLine(x, y){
  const sc = scan(); let best = -1, bd = 1e9;
  sc.L.forEach((b, j) => { if (b[0] !== page) return; const dx = Math.max(b[1] - x, 0, x - b[3]), dy = Math.max(b[2] - y, 0, y - b[4]), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = j; } });
  if (best < 0 || bd > 30 * 30) return -1;
  return segs().findIndex(s => s.ln && s.ln[0] <= best && best <= s.ln[1]);
}
function commitField(ta){
  const it = ta.closest('.sv-item'), i = +it.dataset.i, x = segs()[i], f = ta.dataset.f, v = ta.value; if (!x) return;
  if (f === 't') { if (v !== x.t) api.commit(L('번역 수정', 'Edit translation'), tx => tx.set(i, { t: v, st: !v.trim() ? 0 : (v === x.a ? 1 : 2) }), x.id); }
  else if (!v.trim()) { ta.value = x.s; grow(ta); }
  else if (v !== x.s) api.commit(L('원문 수정', 'Edit source'), tx => tx.set(i, { s: v }), x.id);
  topKey = ''; if (st.overlay) drawBoxes();
}
async function relink(){
  const sc = scan(), p = proj(), img = sc.kind === 'img';
  let files = await NS._pickFiles(img); if (!files.length) return;
  if (img) {
    files = files.filter(f => !NS._isPdf(f)).sort((a, b) => NS._natural.compare(a.name, b.name));
    const byName = new Map(files.map(f => [f.name, f]));
    const got = (sc.names || []).map(n => byName.get(n));
    files = got.length && got.every(Boolean) ? got : files;
    if (files.length !== sc.files.length) return api.toast(`${L('그림 파일 수가 다릅니다. 처음에 쓴 파일을 모두 골라 주세요:', 'The number of images differs. Select all the original files:')} ${api.fmt(sc.files.length)}`, 'err', 6000);
    const paths = files.map(f => api.Native?.pathForFile?.(f) || '');
    if (paths.every(Boolean)) { sc.files = paths; sc.names = files.map(f => f.name); api.touch(); }
  } else {
    files = files.filter(NS._isPdf).slice(0, 1); if (!files.length) return;
    const path = api.Native?.pathForFile?.(files[0]); if (path) { sc.path = path; sc.name = files[0].name; api.touch(); }
  }
  NS._held.set(p.id, files); closeSrc(); draw();
}
function onClick(e){
  const b = e.target.closest('[data-sv]'), a = b?.dataset.sv;
  if (!a) {
    const hit = e.target.closest('.sv-box, .sv-ov'); if (hit) return focusItem(+hit.dataset.i);
    const own = e.target.closest('.sv-item'); if (own) return select(+own.dataset.i, false);
    const wrap = e.target.closest('.sv-page');
    if (wrap && !isManga()) { const r = wrap.getBoundingClientRect(), i = pickLine((e.clientX - r.left) / r.width * 1000, (e.clientY - r.top) / r.height * 1000); if (i >= 0) focusItem(i); }
    return;
  }
  const s = segs(), it = b.closest('.sv-item'), i = it ? +it.dataset.i : -1;
  if (a === 'close') return hide('home');
  if (a === 'editor') return hide('editor');
  if (a === 'prev') return step(-1);
  if (a === 'next') return step(1);
  if (a === 'fit') { st.fit = st.fit === 'page' ? 'width' : 'page'; st.zoom = 1; save(); return layout(true); }
  if (a === 'in' || a === 'out') { st.zoom = Math.min(4, Math.max(0.4, +(st.zoom * (a === 'in' ? 1.2 : 1 / 1.2)).toFixed(3))); save(); return layout(true); }
  if (a === 'overlay') { st.overlay = !st.overlay; save(); return layout(true); }
  if (a === 'show') { st.show = b.dataset.v; save(); return layout(true); }
  if (a === 'relink') return relink();
  if (a === 'pick') return select(i);
  if (a === 'stop') return api.stop();
  if (a === 're') { document.activeElement?.blur?.(); return api.retranslate([i]); }
  if (a === 'del') {
    if (state().running) return api.toast(L('번역이 진행 중일 때는 뺄 수 없습니다.', 'Cannot remove while translating.'));
    if (s.length <= 1) return;
    document.activeElement?.blur?.();
    if (api.commit(L('글 빼기', 'Remove text'), tx => tx.splice(i, 1))) { sel = -1; listKey = ''; syncList(); api.toast(L('목록에서 뺐습니다. Ctrl+Z로 되돌릴 수 있습니다.', 'Removed. Press Ctrl+Z to undo.')); }
    return;
  }
  // 번역: API 키가 없으면 원본 앱이 여기서 설정 창을 띄운다
  document.activeElement?.blur?.();
  const idx = (a === 'trAll' ? s.map((_, k) => k) : itemsHere()).filter(k => s[k].st === 0);
  if (idx.length) api.translate(idx);
}
function onWheel(e){
  if (e.ctrlKey) { e.preventDefault(); st.zoom = Math.min(4, Math.max(0.4, +(st.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)).toFixed(3))); save(); return layout(true); }
  // 쪽이 화면에 다 들어와 있으면 휠로 쪽을 넘긴다
  const stage = e.currentTarget;
  if (stage.scrollHeight > stage.clientHeight + 2 || Math.abs(e.deltaY) < 4) return;
  e.preventDefault();
  if (performance.now() - lastWheel < 260) return; lastWheel = performance.now();
  step(e.deltaY > 0 ? 1 : -1);
}
// 뷰어가 열려 있는 동안의 키. 원본 앱의 단축키(새 번역·검색 등)는 가려진 화면에 작용하므로 막고, 저장·되돌리기만 넘긴다
function onKey(e){
  if (!open || document.querySelector('.scrim, .pop')) return;
  const t = e.target, field = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''), ctrl = e.ctrlKey || e.metaKey, k = e.key;
  if (ctrl && k.toLowerCase() === 's') return;
  if (ctrl && !field && /^[zy]$/i.test(k)) return;
  e.stopPropagation();
  if (e.isComposing || e.keyCode === 229) return;
  if (field) {
    if (k === 'Escape') { e.preventDefault(); t.blur(); }
    else if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); step(k === 'PageDown' ? 1 : -1); }
    else if (k === 'Enter' && t.id === 'svPage') { e.preventDefault(); t.blur(); }
    else if (k === 'Enter' && ctrl) { e.preventDefault(); const it = itemsHere(), n = it[it.indexOf(sel) + 1]; if (n != null) focusItem(n); else t.blur(); }
    return;
  }
  if (ctrl || e.altKey) return;
  const rtl = !!scan()?.rtl;
  const d = k === 'PageDown' || k === ' ' ? 1 : k === 'PageUp' ? -1 : k === 'ArrowRight' ? (rtl ? -1 : 1) : k === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
  if (d) { e.preventDefault(); return step(d); }
  if (k === 'Home' || k === 'End') { e.preventDefault(); const ps = pages(); return goTo(k === 'Home' ? ps[0] : ps[ps.length - 1]); }
  if (k === '+' || k === '=' || k === '-') { e.preventDefault(); st.zoom = Math.min(4, Math.max(0.4, +(st.zoom * (k === '-' ? 1 / 1.2 : 1.2)).toFixed(3))); save(); layout(true); }
}

NS.Viewer = { init(){ api = NS._api(); }, show, hide, isOpen: () => open, _state: () => ({ page, sel, pages: pages() }) };
})();
