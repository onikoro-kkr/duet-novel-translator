// 화면 글꼴(Pretendard, JetBrains Mono)을 app/vendor/fonts 로 복사 — 인터넷에서 글꼴을 받지 않도록 앱에 넣어 둔다
const fs = require('fs'), path = require('path');
const dst = path.join(__dirname, '..', 'app', 'vendor', 'fonts');
const nm = p => require.resolve(p, { paths: [path.join(__dirname, '..')] });
fs.mkdirSync(dst, { recursive: true });
const pre = path.dirname(nm('pretendard/package.json')), jb = path.dirname(nm('@fontsource/jetbrains-mono/package.json'));
const copy = (from, to) => fs.copyFileSync(from, path.join(dst, to));
copy(path.join(pre, 'dist/web/variable/woff2/PretendardVariable.woff2'), 'PretendardVariable.woff2');
copy(path.join(pre, 'dist/LICENSE.txt'), 'Pretendard-LICENSE.txt');
for (const w of [400, 500]) copy(path.join(jb, `files/jetbrains-mono-latin-${w}-normal.woff2`), `jetbrains-mono-latin-${w}-normal.woff2`);
copy(path.join(jb, 'LICENSE'), 'JetBrainsMono-LICENSE.txt');
fs.writeFileSync(path.join(dst, 'fonts.css'), `/* 앱에 넣어 둔 글꼴 (인터넷에서 받지 않는다) — Pretendard (OFL-1.1), JetBrains Mono (OFL-1.1) */
@font-face{font-family:"Pretendard Variable";font-weight:45 920;font-style:normal;font-display:swap;src:url(PretendardVariable.woff2) format("woff2-variations")}
@font-face{font-family:Pretendard;font-weight:45 920;font-style:normal;font-display:swap;src:url(PretendardVariable.woff2) format("woff2-variations")}
@font-face{font-family:"JetBrains Mono";font-weight:400;font-style:normal;font-display:swap;src:url(jetbrains-mono-latin-400-normal.woff2) format("woff2")}
@font-face{font-family:"JetBrains Mono";font-weight:500;font-style:normal;font-display:swap;src:url(jetbrains-mono-latin-500-normal.woff2) format("woff2")}
`);
console.log('fonts →', dst);
