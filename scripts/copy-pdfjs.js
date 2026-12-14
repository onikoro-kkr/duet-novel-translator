// pdf.js(오프라인 PDF 텍스트 추출)를 app/vendor/pdfjs 로 복사
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'node_modules', 'pdfjs-dist');
const dst = path.join(__dirname, '..', 'app', 'vendor', 'pdfjs');
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) fs.copyFileSync(path.join(src, 'build', f), path.join(dst, f));
for (const d of ['cmaps', 'standard_fonts']) fs.cpSync(path.join(src, d), path.join(dst, d), { recursive: true });
fs.copyFileSync(path.join(src, 'LICENSE'), path.join(dst, 'LICENSE'));
console.log('pdfjs copied');
