// The only bridge between the page and the desktop shell: update controls.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('penny', {
  info: () => ipcRenderer.invoke('penny:info'),
  check: () => ipcRenderer.invoke('penny:check'),
  apply: () => ipcRenderer.invoke('penny:apply'),
  installer: () => ipcRenderer.invoke('penny:installer'),
  onOpenFile: (fn) => ipcRenderer.on('penny:openfile', (_e, file) => fn(file)),
  onUpdate: (fn) => ipcRenderer.on('penny:update', (_e, state) => fn(state)),
});
