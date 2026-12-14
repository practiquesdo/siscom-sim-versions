// El que el programa d'escriptori ofereix a la pàgina del simulador (window.siscomDesktop).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('siscomDesktop', {
  version: ipcRenderer.sendSync('siscom:version'),
  lanHost: (o) => ipcRenderer.invoke('lan:host', o),
  lanUpdate: (o) => ipcRenderer.send('lan:update', o),
  lanStop: () => ipcRenderer.invoke('lan:stop'),
  lanScan: (ms) => ipcRenderer.invoke('lan:scan', ms),
  /** Baixa una adreça (https, GET) des del programa, sense les limitacions del navegador. */
  fetch: (url, opts) => ipcRenderer.invoke('net:fetch', url, opts || {}),
  /** Estat de l'actualització: { state: 'al-dia'|'baixant'|'llesta'|'error', version, progress } */
  updateState: () => ipcRenderer.invoke('upd:state'),
  restart: () => ipcRenderer.send('upd:restart'),
});
