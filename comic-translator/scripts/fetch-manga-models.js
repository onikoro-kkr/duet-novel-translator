// 만화 글자 인식(app/ocr-manga.js)에 쓰는 모델 파일을 app/vendor/manga 로 내려받는다.
// 용량이 커서(약 560MB) `npm run vendor` 에는 넣지 않았다. 필요할 때 한 번만 실행:  node scripts/fetch-manga-models.js
//   · comic-text-detector  말풍선·글자 영역 검출   (Hugging Face: mayocream/comic-text-detector-onnx, Apache-2.0 표기)
//   · manga-ocr            일본어 만화 글자 인식   (Hugging Face: onnx-community/manga-ocr-base-ONNX ← kha-white/manga-ocr-base, Apache-2.0)
// 버전(revision)과 SHA-256 을 고정해 두고, 받은 파일이 다르면 지운다. 받다가 끊기면 다시 실행하면 이어 받는다.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const OUT = path.join(__dirname, '..', 'app', 'vendor', 'manga');
const HF = 'https://huggingface.co';
const FILES = [
  { as: 'comic-text-detector.onnx', repo: 'mayocream/comic-text-detector-onnx', rev: 'a5d67ec772adef819ef5b0e7aa701fcf4c8bf74a', file: 'comic-text-detector.onnx',
    size: 94669756, sha: '1a86ace74961413cbd650002e7bb4dcec4980ffa21b2f19b86933372071d718f' },
  { as: 'manga-ocr-encoder.onnx', repo: 'onnx-community/manga-ocr-base-ONNX', rev: 'f9023406bb2f6b17df67bc4a327c56ecd20611f0', file: 'onnx/encoder_model.onnx',
    size: 343377067, sha: 'df35f64c2400ea860c70a2d06f2a1f99892374a78c89fcf35308076557a3863f' },
  { as: 'manga-ocr-decoder.onnx', repo: 'onnx-community/manga-ocr-base-ONNX', rev: 'f9023406bb2f6b17df67bc4a327c56ecd20611f0', file: 'onnx/decoder_model.onnx',
    size: 117445718, sha: '31ca14d6dee6b3966144e128d0481d5a91f5083cbced81fe7a9571713fa50cd4' },
  { as: 'manga-ocr-vocab.txt', repo: 'kha-white/manga-ocr-base', rev: 'aa6573bd10b0d446cbf622e29c3e084914df9741', file: 'vocab.txt', size: 24072 },
];
const sha256 = f => new Promise((res, rej) => { const h = crypto.createHash('sha256'); fs.createReadStream(f).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))).on('error', rej); });
const mb = n => (n / 1048576).toFixed(1) + 'MB';

async function fetchOne(f) {
  const dst = path.join(OUT, f.as), part = dst + '.part';
  if (fs.existsSync(dst) && fs.statSync(dst).size === f.size) { console.log(`  있음   ${f.as} (${mb(f.size)})`); return; }
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (have > f.size) { fs.rmSync(part); have = 0; }
  if (have < f.size) {
    const url = `${HF}/${f.repo}/resolve/${f.rev}/${f.file}`;
    const res = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, redirect: 'follow' });
    if (!res.ok) throw new Error(`${f.as}: HTTP ${res.status}`);
    if (have && res.status !== 206) { have = 0; fs.rmSync(part, { force: true }); }
    const ws = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
    let got = have, last = 0;
    for await (const chunk of res.body) {
      if (!ws.write(chunk)) await new Promise(r => ws.once('drain', r));
      got += chunk.length;
      if (got - last > 32 * 1048576) { last = got; console.log(`  받는 중 ${f.as} ${mb(got)} / ${mb(f.size)}`); }
    }
    await new Promise((r, j) => ws.end(e => e ? j(e) : r()));
  }
  if (fs.statSync(part).size !== f.size) throw new Error(`${f.as}: 크기가 다릅니다 (${fs.statSync(part).size} ≠ ${f.size}). 다시 실행하면 이어 받습니다.`);
  if (f.sha && await sha256(part) !== f.sha) { fs.rmSync(part); throw new Error(`${f.as}: SHA-256 이 다릅니다. 파일을 지웠습니다.`); }
  fs.renameSync(part, dst);
  console.log(`  받음   ${f.as} (${mb(f.size)})`);
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of FILES) await fetchOne(f);
  console.log('manga models →', OUT);
})().catch(e => { console.error(String(e.message || e)); process.exit(1); });
