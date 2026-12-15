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
  /** Tancar el programa (menú d'inici › Sortir). */
  quit: () => ipcRenderer.send('app:quit'),
  /** Pantalla completa de la finestra (Configuració › Gràfics). */
  setFullScreen: (on) => ipcRenderer.send('win:fullscreen', !!on),
  isFullScreen: () => ipcRenderer.sendSync('win:isfullscreen'),
  /** IA de conversa al mateix ordinador (llama.cpp): { estat: 'res'|'baixant'|'apagat'|'engegant'|'llest'|'error', what, loaded, total, msg, port, model, ram } */
  ia: {
    state: () => ipcRenderer.invoke('ia:state'),
    prepara: () => ipcRenderer.invoke('ia:prepara'),
    onState: (cb) => { const f = (_e, s) => cb(s); ipcRenderer.on('ia:state', f); return () => ipcRenderer.removeListener('ia:state', f); },
  },
});
