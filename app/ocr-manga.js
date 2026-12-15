/* =====================================================================
   Duet 추가 기능 — 만화 글자 인식
   ---------------------------------------------------------------------
   app/ocr.js 가 불러온다 (원본 앱은 이 파일을 모른다).
   쪽마다 ① 글자 덩어리(말풍선·내레이션 상자)를 찾고 ② 덩어리별로 글을 읽는다.
     · 일본어      : manga-ocr (만화 글씨로 학습한 모델 — 세로쓰기·후리가나에 강하다)
     · 그 밖의 언어 : 잘라 낸 덩어리를 Tesseract 로 읽는다 (영어 만화의 대문자 손글씨체 등)
   모델은 작업자(app/ocr-manga-worker.js) 안에서 돈다. 인터넷·AI·API 키를 쓰지 않는다.
   ===================================================================== */
(() => {
'use strict';
const NS = window.DuetOCR; if (!NS) return;
const L = (ko, en) => (NS._api()?.UI_LANG || 'ko') === 'ko' ? ko : en;
const PAGE_SIDE = 2200;        // 쪽 그림의 긴 변 (덩어리를 잘라 읽을 때의 해상도)

function startWorker(){
  const w = new Worker(new URL('ocr-manga-worker.js', document.baseURI));
  let seq = 0; const wait = new Map();
  w.onmessage = ev => { const p = wait.get(ev.data.id); if (!p) return; wait.delete(ev.data.id); ev.data.ok ? p.res(ev.data.result) : p.rej(new Error(ev.data.error)); };
  w.onerror = ev => { for (const p of wait.values()) p.rej(new Error(ev.message || 'worker')); wait.clear(); };
  return {
    call: (op, data = {}, transfer = []) => new Promise((res, rej) => { const id = ++seq; wait.set(id, { res, rej }); w.postMessage({ id, op, ...data }, transfer); }),
    stop: () => { w.terminate(); for (const p of wait.values()) p.rej(new Error('stopped')); wait.clear(); },
  };
}
const explain = e => /MODELS_MISSING/.test(String(e?.message))
  ? new Error(L('만화 인식 모델 파일이 없습니다. 프로그램 폴더에서 「node scripts/fetch-manga-models.js」를 한 번 실행해 주세요. (app/vendor/manga, 약 560MB)',
               'The manga OCR models are missing. Run "node scripts/fetch-manga-models.js" once in the program folder. (app/vendor/manga, about 560MB)'))
  : e;

// 읽는 순서: 먼저 칸 순서(작업자가 쪽 그림의 흰 여백으로 나눈 것)대로 묶고, 한 칸 안에서는 덩어리들을
// 빈 띠로 나눠 간다 — 가로로 갈라지면 위 → 아래, 아니면 세로로 갈라 읽는 방향대로(일본 만화는 오른쪽 → 왼쪽).
function order(blocks, rtl, panels = []){
  const split = (list, lo, hi) => {            // lo~hi 구간이 서로 겹치지 않는 묶음들로 나눈다
    const groups = []; let end = -Infinity;
    for (const b of [...list].sort((a, c) => a[lo] - c[lo])) { if (b[lo] >= end) groups.push([]); groups[groups.length - 1].push(b); end = Math.max(end, b[hi]); }
    return groups;
  };
  const walk = list => {
    if (list.length < 2) return list;
    const rows = split(list, 'y0', 'y1'); if (rows.length > 1) return rows.flatMap(walk);
    const cols = split(list, 'x0', 'x1'); if (cols.length > 1) return (rtl ? cols.reverse() : cols).flatMap(walk);
    return [...list].sort((a, c) => (a.y0 - c.y0) || (rtl ? c.x1 - a.x1 : a.x0 - c.x0));   // 서로 얽혀 있으면 위에서부터
  };
  if (panels.length < 2) return walk(blocks);
  const groups = panels.map(() => []);
  for (const b of blocks) {
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; let best = 0, bd = Infinity;
    panels.forEach((p, i) => { const dx = Math.max(p[0] - cx, 0, cx - p[2]), dy = Math.max(p[1] - cy, 0, cy - p[3]), d = dx * dx + dy * dy; if (d < bd) { bd = d; best = i; } });
    groups[best].push(b);
  }
  return groups.flatMap(walk);
}

// 일반 글자 인식 엔진이 읽은 글 다듬기: 줄을 잇고, 지우다 남은 테두리 조각(| ~ " 등)이 줄 끝에 붙은 것을 뗀다
const STRAY = /^[\s|~_=\\/<>«»"“”'‘’`^*·•:;,.\-—–]+(?=[\p{L}\p{N}])|(?<=[\p{L}\p{N}.!?…])[\s|~_=\\/<>«»`^*·•\-—–]+$/gu;
function tidy(text, spaceless){
  const lines = (text || '').split(/\n+/).map(t => t.trim().replace(STRAY, '').replace(/\s*[|~]\s*/g, ' ').trim()).filter(t => /[\p{L}\p{N}]/u.test(t));
  return lines.join(spaceless ? '' : ' ').replace(/\s+/g, spaceless ? '' : ' ').trim();
}

/* opts: { lang, rtl, pages: [쪽 번호…], onProgress(done, total, phase), signal: { cancelled, stop } }
   반환: { pages: [{ no, w, h, blocks: [{ x0, y0, x1, y1, text, conf }] } …], done, total, ep } */
async function recognize(src, opts){
  const sig = opts.signal || {}, halt = () => sig.cancelled || sig.stop;
  const useTess = opts.lang !== 'ja';
  const code = useTess ? NS._tess.codes[opts.lang]?.[0] : null;
  if (useTess && !code) throw new Error(L('이 언어는 글자 인식을 지원하지 않습니다.', 'OCR is not available for this language.'));
  const spaceless = /^(ja|zh)/.test(opts.lang);
  const w = startWorker(); let tess = null, ep = '';
  try {
    opts.onProgress?.(0, opts.pages.length, 'init');
    try { ({ ep } = await w.call('init')); } catch (e) { throw explain(e); }
    if (useTess) { tess = await NS._tess.makeWorker(code); await tess.setParameters({ tessedit_pageseg_mode: '6' }); }
    const out = [];
    opts.onProgress?.(0, opts.pages.length, 'ocr', ep);
    for (const no of opts.pages) {
      if (halt()) break;
      const c = await src.canvas(no, { max: PAGE_SIDE });
      try {
        const bm = await createImageBitmap(c);
        let { blocks, panels } = await w.call('page', { bitmap: bm, wantText: !useTess, rtl: !!opts.rtl }, [bm]);
        if (useTess) for (const b of blocks) {
          const cc = document.createElement('canvas'); cc.width = b.crop.width; cc.height = b.crop.height;
          cc.getContext('2d').drawImage(b.crop, 0, 0); b.crop.close(); delete b.crop;
          if (opts.debug) (opts.debug.crops ||= []).push(cc.toDataURL('image/png'));
          if (sig.cancelled || b.ink < 0.004) { cc.width = cc.height = 0; b.text = ''; continue; }   // 글자 영역이 거의 없으면 그림을 잘못 잡은 것
          const { data } = await tess.recognize(cc);
          cc.width = cc.height = 0;
          b.text = tidy(data.text, spaceless); b.conf = (data.confidence || 0) / 100;
          if (opts.debug) (opts.debug.raw ||= []).push([data.text, b.conf, +b.ink.toFixed(4)]);
          if (b.conf < 0.6 && !/[\p{L}\p{N}]{3,}/u.test(b.text)) b.text = '';                       // 믿기 어렵고 낱말다운 것도 없는 조각
        }
        else for (const b of blocks) if (b.conf < 0.4) b.text = '';                                   // manga-ocr 가 자신 없어 하는 덩어리(그림을 잘못 잡은 것)
        blocks = order(blocks.filter(b => (b.text || '').trim()), !!opts.rtl, panels);
        if (opts.debug) (opts.debug.panels ||= []).push(panels.map(p => p.map(Math.round)));
        out.push({ no, w: c.width, h: c.height, blocks });
      } finally { c.width = c.height = 0; }
      opts.onProgress?.(out.length, opts.pages.length, 'ocr', ep);
    }
    return { pages: out, done: out.length, total: opts.pages.length, ep };
  } finally {
    w.stop();
    try { await tess?.terminate(); } catch {}
  }
}

// 인식 결과 → 프로젝트에 넣을 모양: 덩어리 하나가 문장 하나. L 은 덩어리마다 [쪽 번호, x0, y0, x1, y1] (쪽 크기를 1000 으로 본 좌표)
function toProject(pages){
  const lines = [], segs = []; let chars = 0, confSum = 0;
  for (const pg of pages) for (const b of pg.blocks) {
    const li = lines.push([pg.no, ...[b.x0 / pg.w, b.y0 / pg.h, b.x1 / pg.w, b.y1 / pg.h].map(v => Math.round(v * 1000))]) - 1;
    segs.push({ s: b.text, ln: [li, li] });
    chars += b.text.length; confSum += (b.conf || 0) * b.text.length;
  }
  return { text: segs.map(x => x.s).join('\n'), segs, lines, chars, conf: chars ? confSum / chars * 100 : 0 };
}

NS.Manga = { recognize, toProject, order };
})();
