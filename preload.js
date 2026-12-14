// Duet — 렌더러에 노출하는 최소한의 네이티브 기능
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('duetNative', {
  isApp: true,
  pathForFile: f => { try { return webUtils.getPathForFile(f) || null; } catch { return null; } },
  openFile: () => ipcRenderer.invoke('open-file'),
  readPath: p => ipcRenderer.invoke('read-path', p),
  pendingOpen: () => ipcRenderer.invoke('pending-open'),
  saveFile: opts => ipcRenderer.invoke('save-file', opts),
  showInFolder: p => ipcRenderer.invoke('show-in-folder', p),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  fetch: (id, url, init) => ipcRenderer.invoke('net-fetch', id, url, init),
  abortFetch: id => ipcRenderer.send('net-abort', id),
  settingsLoad: () => ipcRenderer.sendSync('settings-load'),
  settingsSave: json => ipcRenderer.invoke('settings-save', json),
  setLabels: labels => ipcRenderer.send('set-labels', labels),
  libDefaultDir: () => ipcRenderer.invoke('lib-default-dir'),
  libChooseDir: cur => ipcRenderer.invoke('lib-choose-dir', cur),
  libList: dir => ipcRenderer.invoke('lib-list', dir),
  libWrite: (dir, name, data, oldPath) => ipcRenderer.invoke('lib-write', dir, name, data, oldPath),
  libTrash: p => ipcRenderer.invoke('lib-trash', p),
  openFolder: p => ipcRenderer.invoke('open-folder', p),
  onOpenPath: cb => ipcRenderer.on('open-path', (_e, p) => cb(p)),
  onRequestClose: cb => ipcRenderer.on('request-close', () => cb()),
  confirmClose: () => ipcRenderer.invoke('confirm-close'),
});
