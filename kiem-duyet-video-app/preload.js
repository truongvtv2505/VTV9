const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', { pick: () => ipcRenderer.invoke('pick'), run: (f, o) => ipcRenderer.invoke('run', f, o), stop: () => ipcRenderer.invoke('stop'), save: s => ipcRenderer.invoke('save', s), on: cb => ipcRenderer.on('ev', (_, e) => cb(e)) });
