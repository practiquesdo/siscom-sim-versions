// SISCOM Sim, programa d'escriptori.
//
// Per què existeix: dins de claude.ai (al web i a l'app instal·lada des de Claude) el simulador no pot fer
// servir el micròfon ni connectar-se directament amb altres ordinadors. Aquí sí: veu real per l'emissora i en
// persona, i partides en xarxa local on els ordinadors es troben sols.
//
// Serveix el simulador compilat (la carpeta dist/) des d'un servidor local a 127.0.0.1 (així funcionen els
// fitxers que es carreguen a part i el micròfon, que només es pot fer servir en un origen segur).
const { app, BrowserWindow, ipcMain, session, shell, Menu, systemPreferences, dialog } = require('electron');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const hub = require('./hub.cjs');
const { Updater } = require('./updater.cjs');
const { IaLocal } = require('./ia.cjs');
let ia = null;

const BUNDLED = app.isPackaged ? path.join(process.resourcesPath, 'app') : path.join(__dirname, 'app');
let updater = null;
let contentDir = BUNDLED;
let win = null;

const PORT = 47820;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream', '.pak': 'application/octet-stream', '.mjs': 'text/javascript', '.onnx': 'application/octet-stream' };

function serve(dir) {
  return new Promise((res) => {
    const s = http.createServer((req, r) => {
      let rel;
      try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { r.writeHead(400); return r.end(); }
      if (rel.endsWith('/')) rel += 'index.html';
      const f = path.join(dir, path.normalize(rel).replace(/^([/\\])+/, ''));
      if (!f.startsWith(dir)) { r.writeHead(403); return r.end(); }
      fs.stat(f, (err, st) => {
        if (err || !st.isFile()) { r.writeHead(404); return r.end(); }
        r.writeHead(200, { 'content-type': MIME[path.extname(f).toLowerCase()] || 'application/octet-stream', 'content-length': st.size, 'cache-control': 'no-cache' });
        fs.createReadStream(f).pipe(r);
      });
    });
    // Sempre el mateix port: la pàgina és el mateix origen cada vegada i es conserven la configuració, la clau
    // de Claude, els escenaris i els models de veu baixats. Si està ocupat, un de lliure (aquella vegada no hi seran)
    s.once('error', () => s.listen(0, '127.0.0.1', () => res(s.address().port)));
    s.listen(PORT, '127.0.0.1', () => res(s.address().port));
  });
}

/** Baixa una adreça per a la pàgina (Replicar territori: ICGC, OpenStreetMap, relleu...). Només https i GET. */
function netFetch(url, opts = {}, redirects = 5) {
  return new Promise((res, rej) => {
    let u;
    try { u = new URL(url); } catch { return rej(new Error('Adreça no vàlida')); }
    if (u.protocol !== 'https:') return rej(new Error('Només https'));
    const headers = { 'user-agent': 'SISCOMSim/1.0 (formacio)', ...(opts.headers || {}) };
    // POST per a les API d'IA en línia (DeepSeek), que no deixen parlar-hi des de la pàgina (CORS)
    const method = opts.method === 'POST' ? 'POST' : 'GET';
    const req = https.request(u, { method, headers, timeout: Math.min(Number(opts.timeoutMs) || 30000, 120000) }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirects > 0) { r.resume(); return res(netFetch(new URL(r.headers.location, u).toString(), opts, redirects - 1)); }
      const parts = []; let n = 0;
      r.on('data', (c) => { n += c.length; if (n > 300 * 1024 * 1024) req.destroy(new Error('Massa gran')); else parts.push(c); });
      r.on('end', () => { const b = Buffer.concat(parts); res({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, contentType: r.headers['content-type'] || '', body: b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }); });
      r.on('error', rej);
    });
    req.on('timeout', () => req.destroy(new Error('Temps esgotat')));
    req.on('error', rej);
    req.end(method === 'POST' && typeof opts.body === 'string' ? opts.body : undefined);
  });
}

async function createWindow() {
  const cur = updater.current();
  contentDir = cur.dir;
  const port = await serve(contentDir);
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1000, minHeight: 640, show: false, backgroundColor: '#11151c',
    title: 'SISCOM Sim', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Els enllaços externs s'obren al navegador
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  await win.loadURL(`http://127.0.0.1:${port}/index.html${process.env.SISCOM_DEBUG ? '?radiodbg' : ''}`);
}

app.whenReady().then(async () => {
  // Mac: menú mínim (Cmd+Q, copiar i enganxar); a Windows i Linux, sense menú
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  // Micròfon, so i bloqueig del ratolí (mirar en primera persona sense límit): es permeten sense preguntar.
  // Sense 'pointerLock' a la llista, el programa denegava el bloqueig i el cap s'aturava a la vora de la pantalla.
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(['media', 'microphone', 'audioCapture', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => ['media', 'microphone', 'audioCapture', 'clipboard-sanitized-write', 'fullscreen', 'pointerLock'].includes(perm));
  // Mac: el sistema demana el permís del micròfon la primera vegada
  if (process.platform === 'darwin') { try { await systemPreferences.askForMediaAccess('microphone'); } catch { /* sense permís */ } }
  updater = new Updater(app.getPath('userData'), BUNDLED);
  ipcMain.on('siscom:version', (e) => { e.returnValue = `${app.getVersion()} · ${updater.current().version || 'inclosa'}`; });
  ipcMain.handle('lan:host', (_e, o) => hub.start(o || {}));
  ipcMain.on('lan:update', (_e, o) => hub.update(o));
  ipcMain.handle('lan:stop', () => hub.stop());
  ipcMain.handle('lan:scan', (_e, ms) => hub.scan(Math.min(Number(ms) || 1600, 6000)));
  ipcMain.handle('net:fetch', (_e, url, opts) => netFetch(String(url), opts || {}));
  ipcMain.handle('upd:state', () => updater.state);
  ipcMain.on('upd:restart', () => { app.relaunch(); app.exit(0); });
  // Sortir del programa i pantalla completa de la finestra (Esc no en surt, com als jocs)
  ipcMain.on('app:quit', () => app.quit());
  ipcMain.on('win:fullscreen', (_e, on) => { if (win) win.setFullScreen(!!on); });
  ipcMain.on('win:isfullscreen', (e) => { e.returnValue = !!win?.isFullScreen(); });
  // IA de conversa local (llama.cpp). No s'engega sola: ho demana la pàgina si el Mode IA està activat
  ia = new IaLocal(app.getPath('userData'), (st) => win?.webContents.send('ia:state', st));
  ipcMain.handle('ia:state', () => ia.consulta());
  ipcMain.handle('ia:prepara', () => ia.prepara());
  ipcMain.handle('ia:atura', () => ia.atura());
  ipcMain.handle('ia:carpeta', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Carpeta dels models d\'IA', buttonLabel: 'Triar', properties: ['openDirectory'] });
    return r.canceled ? ia.status() : ia.setCarpeta(r.filePaths[0]);
  });
  await createWindow();
  // Comprova si hi ha una versió nova (en segon pla, i cada 10 minuts); la pàgina reinicia sola si ets a l'inici
  updater.start((v) => win?.webContents.send('upd:ready', v));
});

app.on('window-all-closed', async () => { ia?.stop(); await hub.stop(); app.quit(); });
app.on('before-quit', () => ia?.stop());
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length && updater) void createWindow(); });
