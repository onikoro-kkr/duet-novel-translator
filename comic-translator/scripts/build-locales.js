// locales-src/*.tsv (번호<TAB>번역) + keys.json(한국어 원문) → app/locales/<lang>.js
const fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '..', 'locales-src'), out = path.join(__dirname, '..', 'app', 'locales');
const keys = JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8'));
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.tsv'))) {
  const lang = f.replace(/\.tsv$/, ''), dict = {}, seen = new Set();
  for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const t = line.indexOf('\t'); const i = +line.slice(0, t);
    if (t < 0 || !Number.isInteger(i) || !keys[i]) throw new Error(`${f}: bad line "${line}"`);
    dict[keys[i]] = line.slice(t + 1); seen.add(i);
  }
  const missing = keys.map((_, i) => i).filter(i => !seen.has(i));
  fs.writeFileSync(path.join(out, lang + '.js'), `(window.DUET_LOCALES ||= {})[${JSON.stringify(lang)}] = ${JSON.stringify(dict)};\n`);
  console.log(`${lang}: ${seen.size}/${keys.length}` + (missing.length ? ` missing ${missing.join(',')}` : ''));
}
