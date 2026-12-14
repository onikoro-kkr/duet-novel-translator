// kuromoji(일본어 형태소 분석기, 루비 표시용)와 사전을 app/vendor/kuromoji 로 복사
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', 'node_modules', 'kuromoji');
const dst = path.join(__dirname, '..', 'app', 'vendor', 'kuromoji');
fs.rmSync(dst, { recursive: true, force: true });
fs.mkdirSync(dst, { recursive: true });
fs.copyFileSync(path.join(src, 'build', 'kuromoji.js'), path.join(dst, 'kuromoji.js'));
fs.cpSync(path.join(src, 'dict'), path.join(dst, 'dict'), { recursive: true });
fs.copyFileSync(path.join(src, 'LICENSE-2.0.txt'), path.join(dst, "LICENSE"));
console.log('kuromoji copied');
