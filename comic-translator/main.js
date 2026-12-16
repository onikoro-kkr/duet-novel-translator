// Duet Comic Translator — Electron 메인 프로세스 (Duet 소설 번역 작업실에서 갈라져 나온 별도 프로그램)
const { app, BrowserWindow, ipcMain, dialog, net, shell, Menu, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs/promises');

let win = null;
let pendingOpen = null; // 더블클릭으로 연 .duet 파일 경로
let canClose = false;   // true면 저장 확인 없이 창을 닫는다 (렌더러가 저장을 마친 뒤)
const controllers = new Map();

const fileArg = argv => argv.slice(1).find(a => /\.(duet|pdf|jpe?g|png|webp|bmp|gif|avif)$/i.test(a) && !a.startsWith('--'));

if (!app.requestSingleInstanceLock()) { app.quit(); }
else {
  app.on('second-instance', (_e, argv) => {
    const f = fileArg(argv);
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); if (f) win.webContents.send('open-path', f); }
  });
}

function createWindow(){
  win = new BrowserWindow({
    width: 1400, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#f2eee6', title: 'Duet Comic Translator', show: false,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  // 외부 링크는 기본 브라우저로
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url); } });
  // 닫기 전에 저장 여부 확인 (렌더러가 응답)
  win.on('close', e => {
    if (canClose) return;
    e.preventDefault();
    win.webContents.send('request-close');
  });
  ipcMain.removeHandler('confirm-close');
  ipcMain.handle('confirm-close', () => { canClose = true; win.close(); });
  // 개발자 도구: Ctrl+Shift+I
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
  });
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  pendingOpen = fileArg(process.argv);
  createWindow();
  setupUpdater();
});

// ---- 자동 업데이트 (GitHub Releases) ----
// 설치판: 새 버전을 백그라운드에서 받아 두고, 사용자가 ‘다시 시작’을 누르거나 앱을 끌 때 설치
// 포터블판: 스스로 바꿀 수 없으므로 새 버전이 있다는 알림만 보낸다
const RELEASES_URL = 'https://github.com/onikoro-kkr/duet-translator/releases';
let updater = null, updState = null;
const portable = !!process.env.PORTABLE_EXECUTABLE_FILE;
const sendUpdate = info => { if (info.state !== 'error') updState = info; if (win && !win.isDestroyed()) win.webContents.send('update-status', info); };
ipcMain.on('app-version', e => { e.returnValue = app.getVersion(); });
function setupUpdater(){
  // 이 프로그램은 Duet과 같은 저장소에서 배포되어, Duet의 '최신 릴리스'를 받아 오면 안 되므로 자동 업데이트를 쓰지 않는다
  return;                       // 개발 모드(npm start)에서는 확인하지 않는다
  try { updater = require('electron-updater').autoUpdater; } catch { return; }
  updater.autoDownload = !portable;
  updater.autoInstallOnAppQuit = !portable;
  updater.on('update-available', i => sendUpdate({ state: portable ? 'available' : 'downloading', version: i.version, url: RELEASES_URL }));
  updater.on('download-progress', p => sendUpdate({ state: 'downloading', version: updState?.version, percent: Math.round(p.percent || 0) }));
  updater.on('update-downloaded', i => sendUpdate({ state: 'ready', version: i.version }));
  updater.on('error', e => sendUpdate({ state: 'error', message: String(e?.message || e) }));
  const check = () => updater.checkForUpdates().catch(e => sendUpdate({ state: 'error', message: String(e?.message || e) }));
  setTimeout(check, 8000);
  setInterval(check, 4 * 3600e3);                    // 켜 둔 채로 오래 써도 하루 몇 번 확인
}
// 설정의 ‘업데이트 확인’: 지금 바로 확인해서 결과를 돌려준다
// latest = 최신 버전 / downloading = 받는 중(설치판) / ready = 설치 준비됨 / available = 새 버전 있음(포터블) / dev = 개발 모드 / error
ipcMain.handle('update-check', async () => {
  const current = app.getVersion();
  if (!updater) return { state: 'dev', current };
  if (updState?.state === 'ready') return { ...updState, current };
  try {
    const r = await updater.checkForUpdates();
    const v = r?.updateInfo?.version;
    const newer = r && (r.isUpdateAvailable ?? (v && v !== current));
    if (!newer) return { state: 'latest', current };
    if (updState?.state === 'ready' && updState.version === v) return { ...updState, current };
    return portable ? { state: 'available', version: v, url: RELEASES_URL, current } : { state: 'downloading', version: v, percent: updState?.percent || 0, current };
  } catch (e) { return { state: 'error', message: String(e?.message || e), current }; }
});
// 렌더러가 작업을 저장한 뒤 호출: 바로 설치하고 앱을 다시 켠다
ipcMain.handle('update-install', () => {
  if (!updater) return false;
  canClose = true;
  setImmediate(() => updater.quitAndInstall(true, true));
  return true;
});
app.on('window-all-closed', () => app.quit());

// ---- 파일 ----
// 대화상자 문구: 렌더러가 화면 언어에 맞춰 보내 준다 (기본값은 한국어)
const L = { duet: 'Duet 번역 프로젝트', open: '스캔 PDF · 그림 · Duet 프로젝트', all: '모든 파일', txt: '텍스트 파일', epub: 'EPUB 전자책', chooseDir: '번역 기록을 저장할 폴더 선택', badUrl: '허용되지 않는 주소입니다.' };
ipcMain.on('set-labels', (_e, labels) => { for (const k of Object.keys(L)) if (typeof labels?.[k] === 'string') L[k] = labels[k]; });
const FILTERS = {
  get duet(){ return [{ name: L.duet, extensions: ['duet'] }]; },
  get open(){ return [{ name: L.open, extensions: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'avif', 'duet'] }, { name: L.all, extensions: ['*'] }]; },
  get txt(){ return [{ name: L.txt, extensions: ['txt'] }]; },
  get epub(){ return [{ name: L.epub, extensions: ['epub'] }]; },
};
async function readAsPayload(p){
  const buf = await fs.readFile(p);
  return { path: p, name: path.basename(p), data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
}
ipcMain.handle('open-file', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: FILTERS.open });
  if (r.canceled || !r.filePaths[0]) return null;
  return readAsPayload(r.filePaths[0]);
});
ipcMain.handle('read-path', async (_e, p) => readAsPayload(p));
ipcMain.handle('pending-open', () => { const p = pendingOpen; pendingOpen = null; return p; });
ipcMain.handle('save-file', async (_e, { path: p, suggestedName, kind, data }) => {
  let target = p;
  if (!target) {
    const r = await dialog.showSaveDialog(win, { defaultPath: suggestedName, filters: FILTERS[kind] || [] });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }
  await fs.writeFile(target, Buffer.from(data));
  return { path: target, name: path.basename(target) };
});
ipcMain.handle('show-in-folder', (_e, p) => shell.showItemInFolder(p));
ipcMain.handle('open-external', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });

// ---- 번역 기록 라이브러리 (사용자가 고른 폴더에 .duet 파일로 오프라인 저장) ----
const zlib = require('zlib');
const fss = require('fs');
const INDEX = '.duet-index.json';
async function readProject(p){
  const buf = await fs.readFile(p);
  const raw = buf[0] === 0x1f && buf[1] === 0x8b ? zlib.gunzipSync(buf) : buf;
  return JSON.parse(raw.toString('utf8'));
}
function metaOf(p, file, stat){
  const counts = [0, 0, 0, 0];
  for (const x of p.segs || []) counts[x.st || 0]++;
  return { id: p.id, title: p.title || path.basename(file, '.duet'), total: (p.segs || []).length, counts,
    modified: p.modified || stat.mtimeMs, srcLang: p.srcLang, tgtLang: p.tgtLang, path: file, name: path.basename(file) };
}
ipcMain.handle('lib-default-dir', () => path.join(app.getPath('documents'), 'Duet Comic'));
ipcMain.handle('lib-choose-dir', async (_e, current) => {
  const r = await dialog.showOpenDialog(win, { title: L.chooseDir, defaultPath: current || app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
// 폴더의 .duet 파일 목록 + 요약 정보 (바뀐 파일만 다시 읽도록 색인 캐시 사용)
ipcMain.handle('lib-list', async (_e, dir) => {
  if (!dir) return [];
  await fs.mkdir(dir, { recursive: true });
  let cache = {};
  try { cache = JSON.parse(await fs.readFile(path.join(dir, INDEX), 'utf8')); } catch {}
  const names = (await fs.readdir(dir)).filter(n => /\.duet$/i.test(n));
  const next = {}, out = [];
  for (const n of names) {
    const file = path.join(dir, n);
    try {
      const st = await fs.stat(file);
      const c = cache[n];
      const meta = c && c.mtime === st.mtimeMs && c.size === st.size ? { ...c.meta, path: file, name: n } : metaOf(await readProject(file), file, st);
      next[n] = { mtime: st.mtimeMs, size: st.size, meta }; out.push(meta);
    } catch { /* 손상된 파일은 건너뜀 */ }
  }
  fs.writeFile(path.join(dir, INDEX), JSON.stringify(next)).catch(() => {});
  return out.sort((a, b) => b.modified - a.modified);
});
// 안전한 저장: 임시 파일에 쓴 뒤 교체. 제목이 바뀌어 파일명이 달라지면 예전 파일을 정리
ipcMain.handle('lib-write', async (_e, dir, fileName, data, oldPath) => {
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, fileName), tmp = target + '.tmp';
  await fs.writeFile(tmp, Buffer.from(data));
  await fs.rename(tmp, target);
  if (oldPath && path.resolve(oldPath) !== path.resolve(target) && path.dirname(path.resolve(oldPath)) === path.resolve(dir)) {
    await fs.unlink(oldPath).catch(() => {});
  }
  return { path: target, name: fileName };
});
ipcMain.handle('lib-trash', async (_e, p) => { if (fss.existsSync(p)) await shell.trashItem(p); return true; });
ipcMain.handle('open-folder', (_e, p) => shell.openPath(p));

// ---- 설정 저장: %APPDATA%\Duet Comic Translator\settings.json (API 키는 Windows DPAPI로 암호화) ----
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
ipcMain.on('settings-load', e => {
  if (!fss.existsSync(settingsFile())) { e.returnValue = JSON.stringify({ json: null, path: settingsFile() }); return; }
  try {
    const s = JSON.parse(fss.readFileSync(settingsFile(), 'utf8'));
    if (s.keysEnc) {
      s.keys = {};
      for (const [k, v] of Object.entries(s.keysEnc)) {
        try { s.keys[k] = safeStorage.decryptString(Buffer.from(v, 'base64')); } catch { /* 다른 PC·계정에서 복사된 키는 풀 수 없음 */ }
      }
      delete s.keysEnc;
    }
    e.returnValue = JSON.stringify({ json: JSON.stringify(s), path: settingsFile() });
  } catch (err) { e.returnValue = JSON.stringify({ json: null, path: settingsFile(), error: String(err?.message || err) }); }
});
ipcMain.handle('settings-save', (_e, json) => {
  try {
    const s = JSON.parse(json);
    if (safeStorage.isEncryptionAvailable()) {
      s.keysEnc = {};
      for (const [k, v] of Object.entries(s.keys || {})) if (v) s.keysEnc[k] = safeStorage.encryptString(String(v)).toString('base64');
      delete s.keys;
    }
    const f = settingsFile(), tmp = f + '.tmp';
    fss.mkdirSync(path.dirname(f), { recursive: true });
    fss.writeFileSync(tmp, JSON.stringify(s, null, 1));
    try { fss.renameSync(tmp, f); }
    catch { fss.copyFileSync(tmp, f); fss.unlinkSync(tmp); }   // 다른 프로그램이 잠깐 잡고 있으면 덮어쓰기로
    return { ok: true, path: f };
  } catch (err) { console.error('settings-save failed', err); return { ok: false, path: settingsFile(), error: String(err?.message || err) }; }
});

// ---- 네트워크: 렌더러의 CORS 제약 없이 AI API 호출 ----
ipcMain.handle('net-fetch', async (_e, id, url, init) => {
  if (!/^https?:\/\//i.test(url)) return { error: L.badUrl };
  const ctrl = new AbortController(); controllers.set(id, ctrl);
  try {
    const res = await net.fetch(url, { method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? undefined, signal: ctrl.signal });
    const body = await res.text();
    return { status: res.status, statusText: res.statusText, headers: Object.fromEntries(res.headers.entries()), body };
  } catch (err) {
    if (ctrl.signal.aborted) return { aborted: true };
    return { error: err.message || String(err) };
  } finally { controllers.delete(id); }
});
// 스트리밍: 응답 머리(상태·헤더)를 먼저 돌려주고, 본문은 받는 대로 조각(net-chunk)으로 보낸다
ipcMain.handle('net-fetch-stream', async (e, id, url, init) => {
  if (!/^https?:\/\//i.test(url)) return { error: L.badUrl };
  const ctrl = new AbortController(); controllers.set(id, ctrl);
  const wc = e.sender;
  let res;
  try {
    res = await net.fetch(url, { method: init.method || 'GET', headers: init.headers || {}, body: init.body ?? undefined, signal: ctrl.signal });
  } catch (err) {
    controllers.delete(id);
    if (ctrl.signal.aborted) return { aborted: true };
    return { error: err.message || String(err) };
  }
  setImmediate(async () => {
    try {
      if (res.body) for await (const chunk of res.body) { if (wc.isDestroyed()) return; wc.send('net-chunk', id, chunk); }
      if (!wc.isDestroyed()) wc.send('net-end', id, null);
    } catch (err) {
      if (!wc.isDestroyed()) wc.send('net-end', id, ctrl.signal.aborted ? '__aborted' : (err.message || String(err)));
    } finally { controllers.delete(id); }
  });
  return { status: res.status, statusText: res.statusText, headers: Object.fromEntries(res.headers.entries()) };
});
ipcMain.on('net-abort', (_e, id) => controllers.get(id)?.abort());
