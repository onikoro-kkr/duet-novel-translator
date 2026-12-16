// Tesseract.js(오프라인 글자 인식, 스캔 PDF OCR용)와 언어 데이터를 app/vendor/tesseract 로 복사
const fs = require('fs'), path = require('path');
const nm = path.join(__dirname, '..', 'node_modules');
const dst = path.join(__dirname, '..', 'app', 'vendor', 'tesseract');
fs.rmSync(dst, { recursive: true, force: true });
for (const d of ['core', 'lang']) fs.mkdirSync(path.join(dst, d), { recursive: true });

// 본체 + 워커
for (const f of ['tesseract.min.js', 'worker.min.js']) fs.copyFileSync(path.join(nm, 'tesseract.js', 'dist', f), path.join(dst, f));
fs.copyFileSync(path.join(nm, 'tesseract.js', 'LICENSE.md'), path.join(dst, 'LICENSE.md'));
// 인식 엔진(WASM): LSTM 전용 세 가지(CPU 기능에 따라 워커가 고른다)
for (const v of ['', '-simd', '-relaxedsimd']) {
  const f = `tesseract-core${v}-lstm.wasm.js`;
  fs.copyFileSync(path.join(nm, 'tesseract.js-core', f), path.join(dst, 'core', f));
}
// 언어 데이터: 설치된 @tesseract.js-data/* 전부 (4.0.0_best_int = LSTM 전용, 언어당 약 1~2MB)
const dataDir = path.join(nm, '@tesseract.js-data');
const langs = fs.readdirSync(dataDir).filter(l => fs.existsSync(path.join(dataDir, l, '4.0.0_best_int', l + '.traineddata.gz')));
for (const l of langs) fs.copyFileSync(path.join(dataDir, l, '4.0.0_best_int', l + '.traineddata.gz'), path.join(dst, 'lang', l + '.traineddata.gz'));
console.log(`tesseract copied (${langs.length} languages: ${langs.join(', ')})`);
