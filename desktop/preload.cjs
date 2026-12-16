'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bigfishDesktop', {
  getOrbSvg: () => ipcRenderer.invoke('desktop:orb-svg'),
  onState: (cb) => { ipcRenderer.on('desktop:state', (_e, s) => cb(s)); },
  onLayout: (cb) => { ipcRenderer.on('desktop:layout', (_e, s) => cb(s)); },
  ready: () => ipcRenderer.send('desktop:ready'),
  setInteractive: (on) => ipcRenderer.send('desktop:set-interactive', !!on),
  dragBy: (dx, dy) => ipcRenderer.send('desktop:drag-by', Math.round(dx), Math.round(dy)),
  dragEnd: () => ipcRenderer.send('desktop:drag-end'),
  click: () => ipcRenderer.send('desktop:click'),
});
