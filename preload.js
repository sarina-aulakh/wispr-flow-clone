'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('wispr', {
  onStateChange:  (cb) => ipcRenderer.on('state-change', (_e, d) => cb(d)),
  onModeChange:   (cb) => ipcRenderer.on('mode-change',  (_e, d) => cb(d)),
  dismissPreview: ()   => ipcRenderer.send('dismiss-preview'),
  toggleCodeMode: ()   => ipcRenderer.send('toggle-code-mode'),
});
