const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('notesAPI', {
  load: () => ipcRenderer.invoke('notes:load'),
  save: (data) => ipcRenderer.invoke('notes:save', data),
  copyImage: (dataUrl) => ipcRenderer.invoke('clip:writeImage', dataUrl),
  readClipboard: () => ipcRenderer.invoke('clip:read'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  fetchPageTitle: (url) => ipcRenderer.invoke('page:title', url),
});

contextBridge.exposeInMainWorld('settingsAPI', {
  load: () => ipcRenderer.invoke('settings:load'),
  save: (patch) => ipcRenderer.invoke('settings:save', patch),
});

contextBridge.exposeInMainWorld('glassAPI', {
  // 主进程截好一张桌面就推过来，附带这张图属于哪块屏、实际多大。
  onSnapshot: (fn) => ipcRenderer.on('glass:snapshot', (_e, snap) => fn(snap)),
  // 窗口移动/缩放/跨屏时推送，shader 靠它知道自己该采样截图的哪一块。
  onGeometry: (fn) => ipcRenderer.on('glass:geometry', (_e, g) => fn(g)),
  geometry: () => ipcRenderer.invoke('glass:geometry'),
  refresh: () => ipcRenderer.invoke('glass:refresh'),
});

contextBridge.exposeInMainWorld('winAPI', {
  minimize: () => ipcRenderer.send('win:minimize'),
  toggleMaximize: () => ipcRenderer.send('win:toggleMaximize'),
  close: () => ipcRenderer.send('win:close'),
});

contextBridge.exposeInMainWorld('appAPI', {
  // 任务栏 / 桌面小家右键"新建笔记"：已开着时主进程推过来；刚启动带参数的那次用 takePendingNewNote 取
  onNewNote: (fn) => ipcRenderer.on('app:new-note', () => fn()),
  takePendingNewNote: () => ipcRenderer.invoke('app:takePendingNewNote'),
  onOpenFiles: (fn) => ipcRenderer.on('app:open-files', (_e, paths) => fn(paths)),
  takePendingOpenFiles: () => ipcRenderer.invoke('app:takePendingOpenFiles'),
});

contextBridge.exposeInMainWorld('filesAPI', {
  read: (filePath) => ipcRenderer.invoke('files:read', filePath),
  write: (filePath, text, encoding) => ipcRenderer.invoke('files:write', filePath, text, encoding),
  showInFolder: (filePath) => ipcRenderer.invoke('files:showInFolder', filePath),
});

contextBridge.exposeInMainWorld('assocAPI', {
  extensions: () => ipcRenderer.invoke('assoc:extensions'),
  status: () => ipcRenderer.invoke('assoc:status'),
  set: (on) => ipcRenderer.invoke('assoc:set', on),
  openDefaultApps: () => ipcRenderer.invoke('assoc:openDefaultApps'),
});
