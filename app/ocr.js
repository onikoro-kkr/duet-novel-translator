/* =====================================================================
   Duet 추가 기능 — 스캔본·만화 뷰어 (글자 인식)
   ---------------------------------------------------------------------
   원본 앱(index.html)과 분리된 파일입니다. 앱은 사이드바의 메뉴 한 줄,
   ACT.ocr 한 줄, DuetOCR.init(…) 한 번으로만 이 파일과 이어집니다.
   이 파일이 없으면 메뉴가 보이지 않고 앱은 원래대로 동작합니다.
   원본 앱의 화면(작업 화면·창·스타일)은 건드리지 않습니다.

   ocr.js            이 파일. 메뉴에서 여는 창, 책·문서 글자 인식(Tesseract.js),
                     스캔 원본(PDF·그림 파일) 읽기
   ocr-manga.js      만화 글자 인식 (말풍선 검출 + manga-ocr) — 이 파일이 불러옴
   ocr-viewer.js     원본 쪽과 글·번역을 나란히 보는 전용 뷰어 — 이 파일이 불러옴

   글자 인식은 인터넷·AI·API 키를 쓰지 않습니다 (app/vendor/tesseract, ort, manga).
   인식이 끝나면 번역 프로젝트를 만들고 뷰어를 엽니다. AI 번역은 뷰어에서
   사용자가 누를 때 원본 앱의 번역 기능을 그대로 불러 씁니다.

   프로젝트(.duet)에는 p.scan(원본 파일 경로·줄/말풍선 위치)과 문장마다
   x.ln(줄 번호 범위)만 덧붙입니다. 원본 앱은 이 값을 읽지 않고 그대로 보존합니다.
   ===================================================================== */
(() => {
'use strict';

const BASE = new URL('vendor/tesseract/', document.baseURI).href;
// 앱의 언어 코드 → Tesseract 언어 [가로쓰기, 세로쓰기]
const TESS_LANG = {
  ja: ['jpn', 'jpn_vert'], zh: ['chi_sim', 'chi_sim_vert'], 'zh-Hant': ['chi_tra', 'chi_tra_vert'], ko: ['kor', 'kor_vert'],
  en: ['eng'], fr: ['fra'], de: ['deu'], es: ['spa'], ru: ['rus'], it: ['ita'], pt: ['por'], vi: ['vie'], th: ['tha'], id: ['ind'],
};
const CFG = { maxSide: 2600, maxScale: 4.2 };   // 페이지를 그릴 때 긴 변의 픽셀 수(A5 기준 약 300dpi)와 최대 배율
const GARBAGE_CONF = 30;    // 이보다 신뢰도가 낮으면 잘못 읽은 줄일 수 있다

let api = null;             // 앱이 넘겨주는 도구 (index.html의 DuetOCR.init 참고)
const L = (ko, en) => (api?.UI_LANG || 'ko') === 'ko' ? ko : en;
const $ = (s, el = document) => el.querySelector(s);

// ---------- Tesseract ----------
let libP = null;
function loadLib(){
  return libP ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = BASE + 'tesseract.min.js';
    s.onload = () => window.Tesseract ? res(window.Tesseract) : rej(new Error('Tesseract'));
    s.onerror = () => { libP = null; s.remove(); rej(new Error(L('글자 인식 엔진 파일이 없습니다. (app/vendor/tesseract — npm run vendor 로 다시 만들 수 있습니다)', 'OCR engine files are missing. (app/vendor/tesseract — run "npm run vendor")'))); };
    document.head.appendChild(s);
  });
}
async function makeWorker(code){
  const T = await loadLib();
  const w = await T.createWorker(code, 1 /* LSTM */, { workerPath: BASE + 'worker.min.js', corePath: BASE + 'core', langPath: BASE + 'lang', workerBlobURL: false, gzip: true, cacheMethod: 'none' });
  await w.setParameters({ tessedit_pageseg_mode: '3' });
  return w;
}

// ---------- PDF 페이지 → 그림 ----------
async function openPdf(buf){
  const pdfjs = await api.loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(buf), cMapUrl: api.pdfAsset('cmaps/'), cMapPacked: true, standardFontDataUrl: api.pdfAsset('standard_fonts/'), isEvalSupported: false });
  try { return { doc: await task.promise, task }; }
  catch (e) {
    if (e?.name === 'PasswordException') throw new Error(L('암호가 걸린 PDF는 열 수 없습니다. 암호를 해제한 뒤 다시 시도하세요.', 'Password-protected PDFs cannot be opened.'));
    throw new Error(L('PDF를 읽을 수 없습니다: ', 'Cannot read the PDF: ') + (e?.message || e));
  }
}
async function renderPage(doc, n, maxSide = CFG.maxSide){
  const page = await doc.getPage(n);
  const v0 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: Math.min(CFG.maxScale, maxSide / Math.max(v0.width, v0.height)) });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  page.cleanup();
  return c;
}
// 글자 정보가 이미 들어 있는 PDF인지 앞쪽 몇 페이지로 확인
async function hasTextLayer(doc){
  let chars = 0; const n = Math.min(doc.numPages, 5);
  for (let i = 1; i <= n; i++) { const p = await doc.getPage(i); chars += (await p.getTextContent()).items.reduce((m, x) => m + (x.str || '').trim().length, 0); p.cleanup(); }
  return chars >= Math.max(20, n * 15);
}

// ---------- 인식 ----------
async function recognize(worker, canvas){
  const { data } = await worker.recognize(canvas, {}, { text: false, blocks: true });
  const lines = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const text = (l.text || '').replace(/\s+/g, ' ').trim();
    if (text) lines.push({ text, conf: l.confidence || 0, x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1 });
  }
  // 같은 자리를 두 번 읽은 조각(다른 줄 안에 거의 포함되는 더 짧은 줄)은 버린다
  const area = l => Math.max(0, l.x1 - l.x0) * Math.max(0, l.y1 - l.y0);
  const inside = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const kept = lines.filter(a => !lines.some(b => b !== a && area(b) > area(a) && inside(a, b) >= area(a) * 0.6));
  return { lines: kept, conf: data.confidence || 0, w: canvas.width, h: canvas.height };
}
const freeCanvas = c => { c.width = c.height = 0; };

// 가로쓰기/세로쓰기 자동 판별: 본문 가운데 쪽을 두 모델로 읽어 신뢰도가 높은 쪽을 고른다
async function detectVertical(src, pageNos, hw, vw, isCancelled){
  const mid = Math.floor(pageNos.length / 2);
  const samples = [...new Set([pageNos[mid], pageNos[Math.min(pageNos.length - 1, mid + 1)], pageNos[Math.floor(pageNos.length / 4)]])];
  let h = 0, v = 0;
  for (const n of samples) {
    if (isCancelled()) break;
    const c = await src.canvas(n, BOOK_SIZE);
    const [a, b] = await Promise.all([recognize(hw, c), recognize(vw, c)]);
    freeCanvas(c);
    h += a.conf; v += b.conf;
    if (Math.abs(h - v) >= 25) break;      // 차이가 뚜렷하면 한 쪽으로 충분
  }
  return v > h;
}

const BOOK_SIZE = { get max(){ return CFG.maxSide; }, min: 1800 };   // 책 쪽 그림의 크기: PDF 는 max 로 그리고, 작은 그림 파일은 min 까지 키운다
/* 한 번의 인식 작업 (책·문서). src: pdfSource / imageSource
   opts: { lang, direction: 'auto'|'h'|'v', pages: [쪽 번호…], onProgress(done, total, phase), signal: { cancelled, stop } }
   반환: { pages: [{ no, lines, conf, w, h } | null …], vertical, done } */
async function recognizeBook(src, opts){
  const [hCode, vCode] = TESS_LANG[opts.lang] || [];
  if (!hCode) throw new Error(L('이 언어는 글자 인식을 지원하지 않습니다.', 'OCR is not available for this language.'));
  const sig = opts.signal || {};
  const halt = () => sig.cancelled || sig.stop;
  const workers = [];
  try {
    const pageNos = opts.pages?.length ? opts.pages : Array.from({ length: src.count }, (_, i) => i + 1);
    opts.onProgress?.(0, pageNos.length, 'init');
    let vertical = opts.direction === 'v' && !!vCode;
    if (opts.direction === 'auto' && vCode) {
      const [hw, vw] = await Promise.all([makeWorker(hCode), makeWorker(vCode)]);
      workers.push(hw, vw);
      opts.onProgress?.(0, pageNos.length, 'detect');
      vertical = await detectVertical(src, pageNos, hw, vw, halt);
      const drop = vertical ? hw : vw;
      workers.splice(workers.indexOf(drop), 1); await drop.terminate();
    }
    const code = vertical ? vCode : hCode;
    const want = Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2), pageNos.length));
    while (workers.length < want && !halt()) workers.push(await makeWorker(code));
    const out = new Array(pageNos.length).fill(null);
    let next = 0, done = 0;
    opts.onProgress?.(0, pageNos.length, 'ocr');
    await Promise.all(workers.map(async w => {
      while (!halt()) {
        const k = next++; if (k >= pageNos.length) break;
        const c = await src.canvas(pageNos[k], BOOK_SIZE);
        try { out[k] = { no: pageNos[k], ...(await recognize(w, c)) }; }
        finally { freeCanvas(c); }
        opts.onProgress?.(++done, pageNos.length, 'ocr');
      }
    }));
    // 중간에 멈췄으면 앞에서부터 빠짐없이 끝난 데까지만 쓴다
    const upto = out.findIndex(p => !p);
    return { pages: upto < 0 ? out : out.slice(0, upto), vertical, done: upto < 0 ? out.length : upto, total: pageNos.length };
  } finally {
    await Promise.all(workers.map(w => w.terminate().catch(() => {})));
  }
}

// ---------- 인식한 줄 → 문단 텍스트 ----------
const CJK = '\\u3040-\\u30ff\\u3400-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\u3000-\\u303f';
const CJK_GAP = new RegExp(`(?<=[${CJK}])\\s+(?=[${CJK}])`, 'g');
const CJK_ANY = new RegExp(`[${CJK}\\uac00-\\ud7af]`, 'g');
const isCJK = t => (t.match(CJK_ANY)?.length || 0) > t.length * 0.3;
const quantile = (a, q) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * q))]; };
const PAGE_NO = /^[\s\-–—―·.•*\[\](){}〔〕（）]*\d{1,4}[\s\-–—―·.•*\[\](){}〔〕（）]*$/;
const TERMINAL = /[.!?。！？…‥"'”’」』）)\]》〉―─—]$/;
const OPENQ = /^[「『（(“‘〈《【〔―─]/;
const repeatKey = t => t.replace(/[\d\s\p{P}\p{S}]/gu, '');

// 엔진이 한 줄을 두세 조각으로 나눠 돌려줄 때가 있다: 같은 줄에 나란히 붙어 있는 조각은 다시 한 줄로 합친다
function mergeFragments(lines, vertical, spaceless){
  const c0 = l => vertical ? l.x0 : l.y0, c1 = l => vertical ? l.x1 : l.y1;   // 줄 굵기 방향
  const s0 = l => vertical ? l.y0 : l.x0, s1 = l => vertical ? l.y1 : l.x1;   // 글이 흐르는 방향
  const size = quantile(lines.map(l => c1(l) - c0(l)), 0.5);
  const groups = [];
  for (const l of lines) {
    const g = groups.find(g => {
      const over = Math.min(c1(g), c1(l)) - Math.max(c0(g), c0(l));
      const gap = Math.max(s0(g), s0(l)) - Math.min(s1(g), s1(l));
      return over >= Math.min(c1(g) - c0(g), c1(l) - c0(l)) * 0.5 && gap <= size * 1.5;
    });
    if (!g) { groups.push({ ...l, parts: [l] }); continue; }
    g.parts.push(l);
    g.x0 = Math.min(g.x0, l.x0); g.y0 = Math.min(g.y0, l.y0); g.x1 = Math.max(g.x1, l.x1); g.y1 = Math.max(g.y1, l.y1);
  }
  return groups.map(({ parts, ...g }) => {
    if (parts.length === 1) return g;
    parts.sort((a, b) => s0(a) - s0(b));
    const n = parts.reduce((m, p) => m + p.text.length, 0);
    return { ...g, text: parts.map(p => p.text).join(spaceless ? '' : ' '), conf: parts.reduce((m, p) => m + p.conf * p.text.length, 0) / n };
  });
}

function pagesToText(pages, { vertical = false, lang = '', dropEdges = true, dropSmall = true } = {}){
  const spaceless = /^(ja|zh)/.test(lang);
  let removed = 0, small = 0, chars = 0, confSum = 0, confN = 0;
  // 1) 줄 정리 + 줄마다 진행 방향 좌표 (가로쓰기: x, 세로쓰기: y)
  const P = pages.map(pg => {
    const lines = mergeFragments(pg.lines, vertical, spaceless).map(l => {
      const text = spaceless ? l.text.replace(CJK_GAP, '') : l.text;
      return { ...l, text, start: vertical ? l.y0 : l.x0, end: vertical ? l.y1 : l.x1, thick: vertical ? l.x1 - l.x0 : l.y1 - l.y0 };
    });
    const len = l => l.end - l.start;
    const maxLen = Math.max(0, ...lines.map(len));
    const main = lines.filter(l => len(l) >= maxLen * 0.5);
    const top = Math.min(...main.map(l => l.y0)), bottom = Math.max(...main.map(l => l.y1));
    for (const l of lines) l.edge = !main.includes(l) && ((l.y0 + l.y1) / 2 < top || (l.y0 + l.y1) / 2 > bottom);
    // 본문 글자 크기: 긴 줄들의 굵기 중 아래쪽 1/4 값 (루비가 붙어 두꺼워진 줄에 끌려가지 않게)
    return { no: pg.no, w: pg.w, h: pg.h, lines, size: quantile(lines.filter(l => l.text.length >= 6).map(l => l.thick), 0.25) || quantile(lines.map(l => l.thick), 0.5) };
  });
  // 2) 본문 바깥(위·아래)의 쪽번호, 여러 쪽에 반복되는 머리글, 잘못 읽은 짧은 줄 제거
  const seen = new Map();
  for (const pg of P) for (const k of new Set(pg.lines.filter(l => l.edge).map(l => repeatKey(l.text)).filter(k => k.length >= 2))) seen.set(k, (seen.get(k) || 0) + 1);
  const need = Math.max(2, Math.ceil(P.length * 0.2));
  for (const pg of P) pg.lines = pg.lines.filter(l => {
    const garbage = l.conf < GARBAGE_CONF && (l.edge || !/[\p{L}\p{N}]/u.test(l.text));   // 본문 바깥의 잘못 읽은 줄, 글자 없이 기호뿐인 줄
    const edge = dropEdges && l.edge && (PAGE_NO.test(l.text) || (seen.get(repeatKey(l.text)) || 0) >= need);
    if (garbage || edge) { removed++; return false; }
    if (dropSmall && pg.size && l.thick < pg.size * 0.6) { small++; return false; }   // 루비·각주 번호 같은 작은 글씨
    return true;
  });
  // 3) 줄을 문단으로 잇기: 들여쓴 줄·앞줄이 일찍 끝난 줄에서 문단을 나눈다 (쪽이 바뀌어도 이어진다)
  //    L: 남긴 줄마다 [쪽 번호, x0, y0, x1, y1] (쪽 크기를 1000으로 본 좌표) · pieces: 문단 안에서 각 줄이 시작하는 글자 위치
  const paras = [], L = []; let cur = '', pieces = [], curCJK = false, prev = null, prevM = null;
  const flush = () => { if (cur) paras.push({ text: cur, pieces }); cur = ''; pieces = []; };
  for (const pg of P) {
    if (!pg.lines.length) continue;
    const M = { start: Math.min(...pg.lines.map(l => l.start)), end: Math.max(...pg.lines.map(l => l.end)) };
    for (const l of pg.lines) {
      chars += l.text.length; confSum += l.conf * l.text.length; confN += l.text.length;
      const size = pg.size || l.thick, cjk = isCJK(l.text);
      let brk = !prev;
      if (prev) {
        const prevCJK = isCJK(prev.text), psize = prev.size, width = prevM.end - prevM.start;
        const short = prevCJK ? prev.end < prevM.end - psize * 1.2
          : prev.end < prevM.end - Math.max(psize * 2, width * 0.15) && TERMINAL.test(prev.text);
        const indent = l.start - M.start > size * 0.6;
        const quote = cjk && OPENQ.test(l.text) && (short || TERMINAL.test(prev.text));
        brk = short || indent || quote;
      }
      const li = L.push([pg.no, ...[l.x0 / pg.w, l.y0 / pg.h, l.x1 / pg.w, l.y1 / pg.h].map(v => Math.round(v * 1000))]) - 1;
      if (brk) { flush(); pieces.push({ li, off: 0 }); cur = l.text; curCJK = cjk; }
      else if (curCJK || cjk) { pieces.push({ li, off: cur.length }); cur += l.text; }
      else if (/[a-zA-ZÀ-ɏ]-$/.test(cur) && /^[a-zß-ÿ]/.test(l.text)) { pieces.push({ li, off: cur.length - 1 }); cur = cur.slice(0, -1) + l.text; }
      else { pieces.push({ li, off: cur.length + 1 }); cur += ' ' + l.text; }
      prev = { ...l, size }; prevM = M;
    }
  }
  flush();
  return { text: paras.map(p => p.text).join('\n'), paras: paras.length, paraList: paras, lines: L, chars, removed, small, conf: confN ? confSum / confN : 0 };
}

// ---------- 원본(스캔) 읽기: PDF 한 개 또는 그림 파일 여러 개 ----------
const IMG_EXT = /\.(jpe?g|png|webp|bmp|gif|avif)$/i;
const isPdf = f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
async function pdfSource(buf){
  const { doc, task } = await openPdf(buf);
  return { kind: 'pdf', count: doc.numPages, doc, canvas: (n, { max = CFG.maxSide } = {}) => renderPage(doc, n, max), close: () => task.destroy() };
}
// loaders: 쪽마다 그림(Blob)을 돌려주는 함수. 작은 그림은 min 까지 키우고 큰 그림은 max 까지 줄인다
function imageSource(loaders){
  return { kind: 'img', count: loaders.length, close(){},
    async canvas(n, { max = CFG.maxSide, min = 0 } = {}){
      const bm = await createImageBitmap(await loaders[n - 1]());
      const long = Math.max(bm.width, bm.height);
      const k = long > max ? max / long : (min && long < min ? Math.min(3, min / long) : 1);
      const c = document.createElement('canvas'); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
      x.imageSmoothingQuality = 'high'; x.drawImage(bm, 0, 0, c.width, c.height); bm.close();
      return c;
    } };
}
const held = new Map();   // 프로젝트 id → 이번 실행에서 고른 파일들 (경로를 알 수 없을 때 대신 쓴다)
// 저장된 프로젝트의 스캔 원본을 다시 연다. 파일을 찾지 못하면 Error('missing')
async function sourceOf(p){
  const sc = p.scan, mine = held.get(p.id), N = api.Native;
  const fromPath = async path => { const r = await N.readPath(path); if (!r?.data) throw new Error('missing'); return r.data; };
  if (sc.kind === 'img') {
    const get = i => async () => {
      if (mine?.[i]) return mine[i];
      if (sc.files[i] && N) { try { return new Blob([await fromPath(sc.files[i])]); } catch {} }
      throw new Error('missing');
    };
    await get(0)();
    return imageSource(sc.files.map((_, i) => get(i)));
  }
  let data = null;
  if (mine?.[0]) data = await mine[0].arrayBuffer();
  else if (sc.path && N) { try { data = await fromPath(sc.path); } catch {} }
  if (!data) throw new Error('missing');
  return pdfSource(data);
}

// ---------- 화면 ----------
function pickFiles(multiple = true){
  return new Promise(res => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.multiple = multiple; inp.accept = '.pdf,.jpg,.jpeg,.png,.webp,.bmp,.gif,.avif,application/pdf,image/*'; inp.style.display = 'none';
    inp.addEventListener('change', () => { res([...inp.files]); inp.remove(); });
    inp.addEventListener('cancel', () => { res([]); inp.remove(); });
    document.body.appendChild(inp); inp.click();
  });
}
const fmtTime = s => s < 60 ? `${Math.max(1, Math.round(s))}${L('초', 's')}` : `${Math.round(s / 60)}${L('분', ' min')}`;
const PREF = 'duet-scan-prefs';
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREF)) || {}; } catch { return {}; } };
const setPrefs = o => { try { localStorage.setItem(PREF, JSON.stringify({ ...prefs(), ...o })); } catch {} };

// 프로젝트의 문장마다 스캔 원본의 줄 범위(x.ln = [첫 줄, 끝 줄])를 붙인다 (책·문서)
function attachLines(p, res){
  let k = -1, pos = 0;
  p.segs.forEach((x, i) => {
    if (i === 0 || x.g > 0) { k++; pos = 0; }
    const para = res.paraList[k]; if (!para?.pieces.length) return;
    while (/\s/.test(para.text[pos] || '')) pos++;
    const a = Math.min(pos, para.text.length - 1), b = Math.min(para.text.length, pos + x.s.length); pos = b;
    let first = 0, last = 0;
    para.pieces.forEach((pc, j) => { if (pc.off <= a) first = j; if (pc.off < b) last = j; });
    x.ln = [para.pieces[first].li, para.pieces[Math.max(first, last)].li];
  });
}

// 번역 기록 가운데 스캔 원본이 딸린 작업 찾기: 처음 보는 기록만 한 번 읽어 보고 결과를 적어 둔다 ({ id: 'book' | 'manga' | 0 })
async function scanProjects(lib){
  const seen = { ...(prefs().seen || {}) }; let read = 0;
  for (const e of lib) {
    if (e.id in seen || !e.path || !api.Native || read >= 40) continue; read++;
    try {
      const { data } = await api.Native.readPath(e.path), u8 = new Uint8Array(data);
      const text = u8[0] === 0x1f && u8[1] === 0x8b ? await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(u8);
      const sc = JSON.parse(text).scan; seen[e.id] = sc?.L ? (sc.mode || 'book') : 0;
    } catch { seen[e.id] = 0; }
  }
  if (read) setPrefs({ seen });
  return seen;
}

// 메뉴에서 들어오는 곳: 보던 스캔 작업이 있으면 이어서 볼지 먼저 묻고, 없으면 바로 파일을 고른다
async function open(files = null){
  if (!api) return;
  const { modal, esc } = api;
  if (files) return pickNew(files);
  const cur = api.state().proj?.scan ? api.state().proj : null;
  const lib = api.state().lib || [], seen = await scanProjects(lib);
  const last = new Map((prefs().recent || []).map(r => [r.id, r.ts]));
  const recent = lib.filter(e => seen[e.id] && e.id !== cur?.id).map(e => ({ id: e.id, e, mode: seen[e.id], ts: last.get(e.id) || e.modified || 0 })).sort((a, b) => b.ts - a.ts).slice(0, 8);
  if (!cur && !recent.length) return pickNew();
  const kind = m => m === 'manga' ? L('만화', 'Comic') : L('책·문서', 'Book');
  modal({
    title: L('스캔본·만화 뷰어', 'Scan & comic viewer'),
    body: `
      ${cur ? `<button class="btn primary" id="ocCur" style="width:100%;justify-content:center;margin-bottom:10px">${L('지금 열린 작업을 뷰어로 보기', 'View the open project')} — ${esc(cur.title)}</button>` : ''}
      ${recent.length ? `<div style="font-size:12px;color:var(--ink3);margin:6px 0 6px">${L('스캔 원본이 있는 작업', 'Projects with a scan')}</div>
        ${recent.map(r => `<button class="btn line" data-rec="${esc(r.id)}" style="width:100%;justify-content:space-between;margin-bottom:6px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(r.e.title)}</span><small style="color:var(--ink3);flex:none;margin-left:10px">${kind(r.mode)}</small></button>`).join('')}` : ''}`,
    foot: `<button class="btn line" data-close>${L('닫기', 'Close')}</button><button class="btn ${cur ? 'line' : 'primary'}" id="ocNew">${L('새 PDF·그림 파일 열기', 'Open a new PDF or images')}</button>`,
    onMount: (el, close) => {
      $('#ocNew', el).onclick = () => { close(); pickNew(); };
      if (cur) $('#ocCur', el).onclick = () => { close(); NS.Viewer?.show(); };
      el.querySelectorAll('[data-rec]').forEach(b => b.onclick = async () => { close(); await api.openLib(b.dataset.rec); if (api.state().proj?.id === b.dataset.rec) NS.Viewer?.show(); });
    },
  });
}

async function pickNew(files = null){
  const { modal, toast, esc, fmt } = api;
  files ||= await pickFiles();
  if (!files.length) return;
  const pdfs = files.filter(isPdf), imgs = files.filter(f => !isPdf(f) && (IMG_EXT.test(f.name) || /^image\//.test(f.type))).sort((a, b) => natural.compare(a.name, b.name));
  if (!pdfs.length && !imgs.length) { toast(L('PDF 파일이나 그림 파일(JPG·PNG·WEBP 등)만 열 수 있습니다.', 'Only PDF files or images (JPG, PNG, WEBP…) can be opened.'), 'err'); return; }
  if (pdfs.length > 1 || (pdfs.length && imgs.length)) { toast(L('PDF는 한 번에 한 개만, 그림은 그림끼리만 고를 수 있습니다.', 'Choose a single PDF, or images only.'), 'err'); return; }
  const kind = pdfs.length ? 'pdf' : 'img';
  files = kind === 'pdf' ? pdfs : imgs;
  let src, texty = false;
  try {
    if (kind === 'pdf') { src = await pdfSource(await files[0].arrayBuffer()); texty = await hasTextLayer(src.doc); }
    else src = imageSource(files.map(f => async () => f));
  } catch (e) { toast(esc(e.message), 'err', 6000); return; }
  const numPages = src.count;

  const base = files[0].name.replace(/\.[^.]+$/, '');
  const langs = api.LANGS.filter(([c]) => TESS_LANG[c]);
  const defLang = TESS_LANG[api.settings.srcLang] ? api.settings.srcLang : langs[0][0];
  const opt = (list, sel) => list.map(([c, n]) => `<option value="${c}" ${c === sel ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const hasManga = !!NS.Manga;
  const mode0 = hasManga && (prefs().mode || (kind === 'img' ? 'manga' : 'book')) === 'manga' ? 'manga' : 'book';
  let started = false;
  const m = modal({
    title: L('스캔본·만화 글자 인식', 'Scan & comic text recognition'),
    body: `
      <p style="margin:0 0 12px;color:var(--ink2)"><b>${esc(files[0].name)}</b>${files.length > 1 ? ` ${L('외', '+')} ${fmt(files.length - 1)}${L('개', '')}` : ''} · ${fmt(numPages)} ${L('쪽', 'pages')}</p>
      ${texty ? `<div class="note" style="margin-bottom:12px">${L('이 PDF에는 이미 글자 정보가 들어 있습니다. 소설·문서라면 글자 인식 없이 그냥 여는 편이 빠르고 정확합니다.', 'This PDF already contains text. For books, opening it normally is usually faster and more accurate than OCR.')}</div>` : ''}
      <div class="fld"><span>${L('종류', 'Type')}</span><div style="display:flex;gap:8px">
        <label class="chk" style="flex:1;margin:0"><input type="radio" name="ocMode" value="book" ${mode0 === 'book' ? 'checked' : ''}> ${L('책·문서 (줄글)', 'Book / document')}</label>
        <label class="chk" style="flex:1;margin:0"><input type="radio" name="ocMode" value="manga" ${mode0 === 'manga' ? 'checked' : ''} ${hasManga ? '' : 'disabled'}> ${L('만화 (말풍선)', 'Comic (speech bubbles)')}</label></div></div>
      <label class="fld"><span>${L('프로젝트 이름', 'Project name')}</span><input class="inp" id="ocTitle" value="${esc(base)}"></label>
      <div class="grid2">
        <label class="fld"><span>${L('원문 언어', 'Source language')}</span><select class="inp" id="ocLang">${opt(langs, defLang)}</select></label>
        <label class="fld"><span>${L('번역할 언어', 'Target language')}</span><select class="inp" id="ocTgt">${opt(api.LANGS, api.settings.tgtLang)}</select></label>
        <label class="fld" id="ocDirWrap"><span>${L('글 방향', 'Text direction')}</span><select class="inp" id="ocDir">
          <option value="auto">${L('자동 판별', 'Detect automatically')}</option><option value="h">${L('가로쓰기', 'Horizontal')}</option><option value="v">${L('세로쓰기', 'Vertical')}</option></select></label>
        <label class="fld" id="ocRtlWrap"><span>${L('읽는 순서', 'Reading order')}</span><select class="inp" id="ocRtl">
          <option value="1">${L('오른쪽 → 왼쪽 (일본 만화)', 'Right to left (manga)')}</option><option value="0">${L('왼쪽 → 오른쪽 (미국·한국 만화)', 'Left to right')}</option></select></label>
        <div class="fld"><span>${L('쪽 범위', 'Page range')}</span><div style="display:flex;align-items:center;gap:8px">
          <input class="inp" id="ocFrom" type="number" min="1" max="${numPages}" value="1" style="min-width:0;flex:1">~<input class="inp" id="ocTo" type="number" min="1" max="${numPages}" value="${numPages}" style="min-width:0;flex:1"></div></div>
      </div>
      <div id="ocBookOpts">
        <label class="chk"><input type="checkbox" id="ocEdges" checked> ${L('머리글·바닥글·쪽번호 제거', 'Remove headers, footers and page numbers')}</label>
        <label class="chk"><input type="checkbox" id="ocSmall" checked> ${L('작은 글씨(루비·각주 번호) 제거', 'Remove small print (ruby, footnote marks)')}</label>
      </div>
      <div class="note" id="ocNote" style="margin-top:12px"></div>`,
    foot: `<button class="btn line" data-close>${L('취소', 'Cancel')}</button><button class="btn primary" id="ocGo">${L('글자 인식 시작', 'Start recognition')}</button>`,
    onMount: (el, close) => {
      const mode = () => el.querySelector('input[name="ocMode"]:checked').value;
      const sync = touchRtl => {
        const manga = mode() === 'manga', lang = $('#ocLang', el).value;
        $('#ocDirWrap', el).style.display = manga ? 'none' : ''; $('#ocDirWrap', el).style.visibility = TESS_LANG[lang]?.[1] ? '' : 'hidden';
        $('#ocRtlWrap', el).style.display = manga ? '' : 'none'; $('#ocBookOpts', el).style.display = manga ? 'none' : '';
        if (touchRtl) $('#ocRtl', el).value = /^(ja|zh-Hant)$/.test(lang) ? '1' : '0';
        $('#ocNote', el).innerHTML = (manga
          ? (lang === 'ja' ? L('말풍선을 찾아 하나씩 읽습니다. 일본어는 만화 글씨로 학습한 manga-ocr 모델을 씁니다.', 'Finds each speech bubble and reads it. Japanese uses the manga-ocr model, trained on manga lettering.')
                           : L('말풍선을 찾아 하나씩 읽습니다. 일본어가 아닌 언어는 잘라 낸 말풍선을 일반 글자 인식 엔진으로 읽습니다.', 'Finds each speech bubble and reads it. Languages other than Japanese are read with the general OCR engine.'))
          : L('쪽 전체를 줄글로 읽습니다.', 'Reads each page as running text.'))
          + ' ' + L('인터넷·AI·API 키 없이 이 PC에서 처리합니다. 끝나면 원본 쪽과 읽은 글을 나란히 보는 뷰어가 열리고, 번역은 거기서 원할 때 시작합니다.', 'Everything runs on this PC — no internet, AI or API key. When it finishes, a viewer opens with each page beside its text; start translating there whenever you like.');
      };
      el.querySelectorAll('input[name="ocMode"]').forEach(r => r.addEventListener('change', () => sync(false)));
      $('#ocLang', el).addEventListener('change', () => sync(true)); sync(true);
      $('#ocGo', el).onclick = () => {
        const clamp = v => Math.min(numPages, Math.max(1, Math.round(+v) || 1));
        let from = clamp($('#ocFrom', el).value), to = clamp($('#ocTo', el).value);
        if (from > to) [from, to] = [to, from];
        const o = { mode: mode(), title: $('#ocTitle', el).value.trim() || base, lang: $('#ocLang', el).value, tgt: $('#ocTgt', el).value, direction: $('#ocDir', el).value, rtl: $('#ocRtl', el).value === '1',
          dropEdges: $('#ocEdges', el).checked, dropSmall: $('#ocSmall', el).checked, pages: Array.from({ length: to - from + 1 }, (_, i) => from + i) };
        setPrefs({ mode: o.mode });
        started = true; close(); run(files, kind, src, o);
      };
    },
  });
  // 시작하지 않고 닫으면 열어 둔 원본을 놓아 준다
  const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!started) src.close(); } });
  obs.observe(document.body, { childList: true });
}

async function run(files, kind, src, o){
  const { modal, toast, esc, fmt } = api;
  const signal = { cancelled: false, stop: false };
  const manga = o.mode === 'manga';
  let setP = () => {}, finished = false;
  const m = modal({
    title: L('글자 인식 중', 'Recognizing text'),
    body: `<p style="margin:0 0 12px;color:var(--ink2)"><b>${esc(o.title)}</b></p>
      <div class="progress-bar" style="height:6px"><span class="p3" id="ocBar" style="width:0%"></span></div>
      <p id="ocTxt" style="margin:10px 0 0;font-size:12.5px;color:var(--ink3)">${manga ? L('만화 인식 모델을 준비하는 중… (처음에는 수십 초 걸릴 수 있습니다)', 'Preparing the comic OCR models… (the first time can take a while)') : L('글자 인식 엔진을 준비하는 중…', 'Preparing the OCR engine…')}</p>`,
    foot: `<button class="btn line" id="ocCancel">${L('취소', 'Cancel')}</button><button class="btn line" id="ocStop" disabled>${L('여기까지만 가져오기', 'Import what is done')}</button>`,
    onMount: el => {
      let tOcr = 0;
      setP = (n, N, phase, note) => {
        if (phase === 'detect') { $('#ocTxt', el).textContent = L('가로쓰기·세로쓰기를 판별하는 중…', 'Detecting the text direction…'); return; }
        if (phase !== 'ocr') return;
        tOcr ||= performance.now();
        $('#ocBar', el).style.width = (n / N * 100) + '%';
        const left = n ? (performance.now() - tOcr) / n * (N - n) / 1000 : 0;
        const how = note === 'webgpu' ? L('GPU 사용', 'GPU') : note === 'wasm' ? L('CPU 사용 — 느릴 수 있습니다', 'CPU — may be slow') : L('인터넷·AI 사용 안 함', 'no internet or AI');
        $('#ocTxt', el).textContent = `${fmt(n)} / ${fmt(N)} ${L('쪽 읽는 중…', 'pages read…')} (${how})` + (n && n < N ? ` · ${L('남은 시간 약', 'about')} ${fmtTime(left)}${L('', ' left')}` : '');
        $('#ocStop', el).disabled = n < 1 || n >= N;
      };
      $('#ocCancel', el).onclick = () => { signal.cancelled = true; m.close(); };
      $('#ocStop', el).onclick = () => { signal.stop = true; $('#ocStop', el).disabled = true; $('#ocTxt', el).textContent = L('읽던 쪽을 마무리하는 중…', 'Finishing the current pages…'); };
    },
  });
  // Esc·바깥 클릭으로 닫아도 취소로 처리
  const obs = new MutationObserver(() => { if (!document.body.contains(m.el)) { obs.disconnect(); if (!finished) signal.cancelled = true; } });
  obs.observe(document.body, { childList: true });

  let r, res;
  try {
    r = manga ? await NS.Manga.recognize(src, { ...o, signal, onProgress: (...a) => setP(...a) })
              : await recognizeBook(src, { ...o, signal, onProgress: (...a) => setP(...a) });
  }
  catch (e) { finished = true; m.close(); if (!signal.cancelled) toast(esc(e?.message || String(e)), 'err', 12000); return; }
  finally { obs.disconnect(); src.close(); }
  finished = true; m.close();
  if (signal.cancelled) return;

  res = manga ? NS.Manga.toProject(r.pages) : pagesToText(r.pages, { vertical: r.vertical, lang: o.lang, dropEdges: o.dropEdges, dropSmall: o.dropSmall });
  if (!res.text.trim()) { toast(manga ? L('글자를 찾지 못했습니다. 원문 언어가 맞는지 확인해 주세요.', 'No text was found. Check the source language.') : L('글자를 찾지 못했습니다. 원문 언어와 글 방향이 맞는지 확인해 주세요.', 'No text was found. Check the source language and text direction.'), 'err', 7000); return; }

  // AI·API 키를 묻지 않고 바로 프로젝트를 만든 뒤 뷰어를 연다. 번역은 뷰어에서 사용자가 시작한다.
  const paths = files.map(f => api.Native?.pathForFile?.(f) || '');
  const scan = { v: 2, mode: o.mode, kind, name: files[0].name, vertical: !!r.vertical, rtl: manga && o.rtl, pages: [o.pages[0], o.pages[Math.max(0, r.done - 1)]], L: res.lines,
    ...(kind === 'pdf' ? { path: paths[0] } : { files: paths, names: files.map(f => f.name) }) };
  let p;
  try {
    api.settings.srcLang = o.lang; api.settings.tgtLang = o.tgt; api.saveSettings();
    p = await api.createProject({ title: o.title, text: res.text, srcLang: o.lang, tgtLang: o.tgt, sourceName: files[0].name }, proj => {
      proj.repairV = 1;            // 원본 앱의 ‘예전 PDF 기록 고치기’는 이 프로젝트에 해당하지 않는다
      proj.scan = scan;
      if (manga) proj.segs = res.segs.map(x => ({ s: x.s, t: '', a: '', st: 0, g: 1, h: false, ln: x.ln }));   // 말풍선 하나가 문장 하나
      else attachLines(proj, res);
      held.set(proj.id, files);
    });
  } catch (e) { toast(esc(e?.message || String(e)), 'err', 7000); return; }
  NS.Viewer?.show();

  const low = res.conf < 65;
  toast([
    `${fmt(r.done)}${r.done < r.total ? ` / ${fmt(r.total)}` : ''} ${L('쪽', 'pages')} · ${fmt(p.segs.length)}${manga ? L('개 말풍선', ' bubbles') : L('문장', ' sentences')}`,
    !manga && TESS_LANG[o.lang]?.[1] ? (r.vertical ? L('세로쓰기', 'vertical') : L('가로쓰기', 'horizontal')) : '',
    `${L('인식 신뢰도', 'confidence')} ${Math.round(res.conf)}%`,
    res.removed + res.small ? `${fmt(res.removed + res.small)}${L('줄 제거', ' lines removed')}` : '',
  ].filter(Boolean).join(' · ') + '<br>' + (low
    ? L('신뢰도가 낮습니다. 원문 언어가 맞는지, 스캔이 선명한지 확인해 주세요.', 'Confidence is low. Check the language and scan quality.')
    : L('원본과 대조해 잘못 읽은 글자를 고친 뒤, 위쪽의 번역 버튼으로 번역을 시작하세요.', 'Compare with the page, fix misread characters, then start translating with the buttons at the top.')), low ? 'err' : 'ok', 9000);
}

// ---------- 다른 추가 파일 불러오기 (원본 앱의 index.html 을 더 고치지 않으려고 여기서 불러온다) ----------
function loadExtra(name){
  return new Promise(res => { const s = document.createElement('script'); s.src = new URL(name, document.baseURI).href; s.onload = () => res(true); s.onerror = () => { s.remove(); res(false); }; document.head.appendChild(s); });
}

function init(a){
  if (api) return;
  api = a;
  ready.then(() => NS.Viewer?.init());
}

const NS = window.DuetOCR = {
  init, open,
  label: ui => ui === 'ko' ? '스캔본·만화 뷰어' : 'Scan & comic viewer',
  hint: ui => ui === 'ko' ? '글자 인식 → 원본 옆에서 번역' : 'OCR, then translate beside the page',
  // 추가 파일(ocr-manga.js · ocr-viewer.js)과 나눠 쓰는 것
  _api: () => api,
  _tess: { codes: TESS_LANG, makeWorker },
  _source: sourceOf, _held: held, _pickFiles: pickFiles, _prefs: prefs, _setPrefs: setPrefs, _isPdf: isPdf, _natural: natural,
  // 화면 없이 쓰는 부분 (테스트용)
  _recognizePdf: async (a, buf, opts) => { api ||= a; const src = await pdfSource(buf); try { return await recognizeBook(src, opts); } finally { src.close(); } },
  _pagesToText: pagesToText,
  _cfg: CFG,
};
const ready = Promise.all([loadExtra('ocr-manga.js'), loadExtra('ocr-viewer.js')]);
NS._ready = ready;
})();
