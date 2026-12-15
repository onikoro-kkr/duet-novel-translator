/* =====================================================================
   Duet 추가 기능 — 만화 글자 인식 작업자 (Web Worker)
   ---------------------------------------------------------------------
   app/ocr-manga.js 가 띄운다. 화면이 멈추지 않도록 모델을 여기서 돌린다.
     · comic-text-detector : 쪽 그림에서 말풍선·글자 덩어리의 자리를 찾는다
     · manga-ocr           : 잘라 낸 덩어리 하나를 일본어 글로 읽는다
   실행은 ONNX Runtime Web (app/vendor/ort). WebGPU 가 되면 GPU 로, 안 되면 CPU 로.
   인터넷·AI·API 키를 쓰지 않는다. 모델 파일은 app/vendor/manga.
   ===================================================================== */
'use strict';
const V = new URL('vendor/', self.location.href).href;
const DET = 1024, REC = 224;            // 검출기·인식기의 입력 크기
const CONF = 0.4, NMS = 0.35;           // comic-text-detector 원본의 기본값
const MAX_TOKENS = 160;
let det = null, enc = null, dec = null, vocab = null, ep = '';

async function create(file, provider){
  return self.ort.InferenceSession.create(V + 'manga/' + file, { executionProviders: [provider], graphOptimizationLevel: 'all' });
}
async function init(){
  if (det) return { ep };
  let txt;
  try { txt = await (await fetch(V + 'manga/manga-ocr-vocab.txt')).text(); } catch { txt = ''; }
  if (!txt) throw new Error('MODELS_MISSING');
  vocab = txt.split(/\r?\n/);
  importScripts(V + 'ort/ort.webgpu.min.js');
  const ort = self.ort;
  ort.env.wasm.wasmPaths = V + 'ort/'; ort.env.wasm.numThreads = 1; ort.env.logLevel = 'error';
  let gpu = false;
  try { gpu = !!(self.navigator.gpu && await self.navigator.gpu.requestAdapter()); } catch {}
  let last = null;
  for (const p of gpu ? ['webgpu', 'wasm'] : ['wasm']) {
    try {
      det = await create('comic-text-detector.onnx', p);
      enc = await create('manga-ocr-encoder.onnx', p);
      dec = await create('manga-ocr-decoder.onnx', p);
      ep = p; return { ep };
    } catch (e) {
      last = e;
      for (const s of [det, enc, dec]) { try { await s?.release(); } catch {} }
      det = enc = dec = null;
    }
  }
  throw new Error(/fetch|load|not found|ERR_FILE|404/i.test(String(last)) ? 'MODELS_MISSING' : String(last?.message || last));
}

// 쪽 그림 → 글자 덩어리 상자들 (쪽 그림의 픽셀 좌표)
async function detect(bm, wantMask, rtl){
  const ort = self.ort, N = DET;
  const sc = Math.min(N / bm.width, N / bm.height), w = Math.round(bm.width * sc), h = Math.round(bm.height * sc);
  const c = new OffscreenCanvas(N, N), x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000'; x.fillRect(0, 0, N, N); x.imageSmoothingQuality = 'high'; x.drawImage(bm, 0, 0, w, h);
  const px = x.getImageData(0, 0, N, N).data, n = N * N, f = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { f[i] = px[i * 4] / 255; f[n + i] = px[i * 4 + 1] / 255; f[2 * n + i] = px[i * 4 + 2] / 255; }
  const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, N, N]) });
  const blk = out.blk || out[det.outputNames[0]], d = blk.data, cnt = blk.dims[1], dim = blk.dims[2];
  const boxes = [];
  for (let i = 0; i < cnt; i++) {
    const o = i * dim; if (d[o + 4] < CONF) continue;
    let cls = 0, cs = 0; for (let j = 5; j < dim; j++) if (d[o + j] > cs) { cs = d[o + j]; cls = j - 5; }
    const conf = d[o + 4] * cs; if (conf < CONF) continue;
    boxes.push({ x0: (d[o] - d[o + 2] / 2) / sc, y0: (d[o + 1] - d[o + 3] / 2) / sc, x1: (d[o] + d[o + 2] / 2) / sc, y1: (d[o + 1] + d[o + 3] / 2) / sc, conf, cls });
  }
  const mask = wantMask ? dilate((out.seg || out[det.outputNames[1]]).data, N, 5) : null;
  for (const s of Object.values(out)) { try { s.dispose?.(); } catch {} }
  boxes.sort((a, b) => b.conf - a.conf);
  const area = b => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
  const inter = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const keep = [];
  for (const b of boxes) if (!keep.some(k => { const i = inter(k, b); return i / (area(k) + area(b) - i) > NMS || i > area(b) * 0.8; })) keep.push(b);
  const blocks = keep.map(b => ({ ...b, x0: Math.max(0, b.x0), y0: Math.max(0, b.y0), x1: Math.min(bm.width, b.x1), y1: Math.min(bm.height, b.y1) })).filter(b => b.x1 - b.x0 >= 6 && b.y1 - b.y0 >= 6);
  const panels = findPanels(px, N, w, h, rtl).map(p => p.map(v => v / sc));
  return { blocks, mask, sc, panels };
}

// 칸 나누기: 쪽 그림을 ‘빈 띠’(칸 사이의 흰 여백)로 잘라 간다. 가로 띠가 있으면 위 → 아래 단으로,
// 없으면 세로 띠로 읽는 방향대로 나눈다. 돌려주는 칸의 순서가 곧 읽는 순서다. (여백 없이 붙은 칸은 나누지 못한다)
function findPanels(px, N, w, h, rtl){
  const W1 = w + 1, I = new Uint32Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { const o = (y * N + x) * 4; if (px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114 < 200) row++; I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + row; } }
  const ink = (x0, y0, x1, y1) => I[y1 * W1 + x1] - I[y0 * W1 + x1] - I[y1 * W1 + x0] + I[y0 * W1 + x0];
  const GAP = 5, out = [];
  const parts = (len, blank) => {
    const list = []; let s = 0, i = 0;
    while (i < len) { if (!blank(i)) { i++; continue; } let j = i; while (j < len && blank(j)) j++; if (j - i >= GAP && i > s && j < len) { list.push([s, i]); s = j; } i = j; }
    list.push([s, len]); return list;
  };
  const cut = (x0, y0, x1, y1, depth) => {
    const tolX = () => Math.max(1, Math.round((x1 - x0) * 0.0025)), tolY = () => Math.max(1, Math.round((y1 - y0) * 0.0025));
    while (y1 - y0 > 8 && ink(x0, y0, x1, y0 + 1) <= tolX()) y0++;
    while (y1 - y0 > 8 && ink(x0, y1 - 1, x1, y1) <= tolX()) y1--;
    while (x1 - x0 > 8 && ink(x0, y0, x0 + 1, y1) <= tolY()) x0++;
    while (x1 - x0 > 8 && ink(x1 - 1, y0, x1, y1) <= tolY()) x1--;
    if (x1 - x0 <= 8 || y1 - y0 <= 8) return;
    if (depth < 6) {
      const rows = parts(y1 - y0, i => ink(x0, y0 + i, x1, y0 + i + 1) <= tolX());
      if (rows.length > 1) return rows.forEach(([a, b]) => cut(x0, y0 + a, x1, y0 + b, depth + 1));
      const cols = parts(x1 - x0, i => ink(x0 + i, y0, x0 + i + 1, y1) <= tolY());
      if (cols.length > 1) return (rtl ? cols.reverse() : cols).forEach(([a, b]) => cut(x0 + a, y0, x0 + b, y1, depth + 1));
    }
    out.push([x0, y0, x1, y1]);
  };
  cut(0, 0, w, h, 0);
  return out;
}

// 검출기의 글자 영역 지도(seg)를 조금 부풀린 0/1 지도로 만든다 (획 끝·문장부호가 잘리지 않게)
function dilate(seg, N, r){
  const a = new Uint8Array(N * N), b = new Uint8Array(N * N), run = new Int32Array(N + 1);
  for (let i = 0; i < a.length; i++) a[i] = seg[i] > 0.3 ? 1 : 0;
  for (let y = 0; y < N; y++) {                                  // 가로로
    const o = y * N; for (let x = 0; x < N; x++) run[x + 1] = run[x] + a[o + x];
    for (let x = 0; x < N; x++) b[o + x] = run[Math.min(N, x + r + 1)] - run[Math.max(0, x - r)] > 0 ? 1 : 0;
  }
  for (let x = 0; x < N; x++) {                                  // 세로로
    for (let y = 0; y < N; y++) run[y + 1] = run[y] + b[y * N + x];
    for (let y = 0; y < N; y++) a[y * N + x] = run[Math.min(N, y + r + 1)] - run[Math.max(0, y - r)] > 0 ? 1 : 0;
  }
  return a;
}
// 덩어리 하나를 일반 글자 인식 엔진(Tesseract)이 읽기 좋게 잘라 낸다:
// 글자 영역 밖(말풍선 테두리·그림·망점)은 하얗게 지우고, 작은 글씨는 키우고, 흰 여백을 두른다
function cleanCrop(bm, b, mask, sc){
  const N = DET, pad = Math.round(Math.max(4, (b.y1 - b.y0) * 0.05));
  const sx = Math.max(0, Math.floor(b.x0 - pad)), sy = Math.max(0, Math.floor(b.y0 - pad));
  const sw = Math.min(bm.width, Math.ceil(b.x1 + pad)) - sx, sh = Math.min(bm.height, Math.ceil(b.y1 + pad)) - sy;
  const k = Math.min(3, Math.max(1, 900 / Math.max(sw, sh))), m = 16, W = Math.round(sw * k), H = Math.round(sh * k);
  const c = new OffscreenCanvas(W + m * 2, H + m * 2), x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.imageSmoothingQuality = 'high'; x.drawImage(bm, sx, sy, sw, sh, m, m, W, H);
  const img = x.getImageData(m, m, W, H), d = img.data; let ink = 0;
  for (let py = 0; py < H; py++) {
    const my = Math.min(N - 1, ((sy + py / k) * sc) | 0) * N;
    for (let px = 0; px < W; px++) {
      const o = (py * W + px) * 4;
      if (mask[my + Math.min(N - 1, ((sx + px / k) * sc) | 0)]) { if (d[o] + d[o + 1] + d[o + 2] < 384) ink++; }
      else d[o] = d[o + 1] = d[o + 2] = 255;
    }
  }
  x.putImageData(img, m, m);
  return { crop: c.transferToImageBitmap(), ink: ink / (W * H) };
}

// 덩어리 하나 → 일본어 글 (manga-ocr: 세로·가로, 여러 줄, 후리가나가 붙은 글자를 그대로 넣는다)
async function read(bm, b){
  const ort = self.ort, S = REC;
  const pad = Math.max(2, Math.round(Math.min(b.x1 - b.x0, b.y1 - b.y0) * 0.04));
  const sx = Math.max(0, b.x0 - pad), sy = Math.max(0, b.y0 - pad), sw = Math.min(bm.width, b.x1 + pad) - sx, sh = Math.min(bm.height, b.y1 + pad) - sy;
  const c = new OffscreenCanvas(S, S), x = c.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high'; x.drawImage(bm, sx, sy, sw, sh, 0, 0, S, S);
  const p = x.getImageData(0, 0, S, S).data, n = S * S, g = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { const v = (0.299 * p[i * 4] + 0.587 * p[i * 4 + 1] + 0.114 * p[i * 4 + 2]) / 127.5 - 1; g[i] = g[n + i] = g[2 * n + i] = v; }
  const e = await enc.run({ [enc.inputNames[0]]: new ort.Tensor('float32', g, [1, 3, S, S]) });
  const hs = e[enc.outputNames[0]];
  const ids = [2]; let logp = 0;                 // 2 = [CLS], 3 = [SEP]
  while (ids.length <= MAX_TOKENS) {
    const o = await dec.run({ input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]), encoder_hidden_states: hs });
    const lg = o[dec.outputNames[0]], Vn = lg.dims[2], off = (ids.length - 1) * Vn, data = lg.data;
    let best = 0, bv = -Infinity; for (let j = 0; j < Vn; j++) { const v = data[off + j]; if (v > bv) { bv = v; best = j; } }
    let sum = 0; for (let j = 0; j < Vn; j++) sum += Math.exp(data[off + j] - bv);
    try { lg.dispose?.(); } catch {}
    if (best === 3) break;
    logp += -Math.log(sum); ids.push(best);
  }
  try { hs.dispose?.(); } catch {}
  let text = ids.slice(1).filter(i => i > 4).map(i => vocab[i] || '').join('').replace(/\s+/g, '');
  text = text.replace(/[・.．]{2,}/g, m => '…'.repeat(Math.max(1, Math.round(m.length / 3)))).replace(/!/g, '！').replace(/\?/g, '？');
  return { text, conf: ids.length > 1 ? Math.exp(logp / (ids.length - 1)) : 0 };
}

self.onmessage = async ev => {
  const { id, op, bitmap, wantText, rtl } = ev.data;
  try {
    if (op === 'init') return self.postMessage({ id, ok: true, result: await init() });
    if (op === 'page') {
      const { blocks, mask, sc, panels } = await detect(bitmap, !wantText, !!rtl);
      const transfer = [];
      if (wantText) for (const b of blocks) Object.assign(b, await read(bitmap, b));
      else for (const b of blocks) { Object.assign(b, cleanCrop(bitmap, b, mask, sc)); transfer.push(b.crop); }
      bitmap.close?.();
      return self.postMessage({ id, ok: true, result: { blocks, panels, ep } }, transfer);
    }
    throw new Error('unknown op');
  } catch (e) { try { bitmap?.close?.(); } catch {} self.postMessage({ id, ok: false, error: String(e?.message || e) }); }
};
