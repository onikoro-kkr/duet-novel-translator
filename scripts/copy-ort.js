// 만화 글자 인식(app/ocr-manga.js)이 쓰는 ONNX Runtime Web 을 app/vendor/ort 로 복사한다 (오프라인 동작).
// WebGPU 와 CPU(wasm) 를 모두 지원하는 빌드 하나만 가져온다. 모델 파일은 scripts/fetch-manga-models.js 로 따로 받는다.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist');
const dst = path.join(__dirname, '..', 'app', 'vendor', 'ort');
fs.mkdirSync(dst, { recursive: true });
for (const f of ['ort.webgpu.min.js', 'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm'])
  fs.copyFileSync(path.join(src, f), path.join(dst, f));
const lic = path.join(src, '..', 'LICENSE'); if (fs.existsSync(lic)) fs.copyFileSync(lic, path.join(dst, 'LICENSE'));
console.log('onnxruntime-web →', dst);
