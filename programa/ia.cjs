// IA de conversa al mateix ordinador, gratis: els personatges parlen amb un model de llenguatge gran que
// corre aquí (llama.cpp amb la targeta gràfica: Metal al Mac). El primer cop es baixen el motor (llama-server,
// de github.com/ggml-org/llama.cpp) i el model (Hugging Face) a la carpeta del programa. L'engega i l'atura
// la pàgina segons el «Mode IA dels NPC» (Configuració › Intel·ligència) i li parla per http://127.0.0.1:47830.
const { spawn, execFile } = require('child_process');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.SISCOM_IA_PORT) || 47830;
/**
 * El model, segons la memòria de l'ordinador. Provats amb les mateixes ordres i converses del joc (15-12-2026):
 * Gemma 3 12B les entén totes i parla un català natural; Qwen3 8B s'hi acosta i cap en 8 GB.
 * (Salamandra 7B, del BSC, parla bé però s'equivocava d'ordre massa sovint.)
 */
const MODELS = [
  { name: 'Gemma 3 12B', gb: 7.3, minRam: 15e9, file: 'gemma-3-12b-it-Q4_K_M.gguf', url: 'https://huggingface.co/unsloth/gemma-3-12b-it-GGUF/resolve/main/gemma-3-12b-it-Q4_K_M.gguf' },
  { name: 'Qwen3 8B', gb: 5.0, minRam: 0, file: 'Qwen3-8B-Q4_K_M.gguf', url: 'https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf' },
];
const MODEL = MODELS.find((m) => os.totalmem() >= m.minRam);

/**
 * Models que l'usuari ja té baixats (LM Studio, Hugging Face...): es fan servir des d'on són, sense copiar-los
 * ni tornar-los a baixar. Per ordre de preferència. Provats el 22-12-2026 en un M4 Pro de 24 GB amb 24 ordres
 * i converses del joc: Gemma 4 12B 23/24, Gemma 3 12B 19/24, Qwen3 4B 15/24; Gemma 4 i Gemma 3 van igual de ràpid.
 */
const PROPIS = [
  { name: 'Gemma 4 12B', gb: 6.9, minRam: 15e9, re: /^gemma-4-12b-it.*q4.*\.gguf$/i, minBytes: 6e9 },
];
const NOMS_CARPETA = ['Modelos IA', 'Models IA'];

/** Carpetes on mirar: la que ha triat l'usuari i, si no, les de nom conegut als discos externs i a casa seva. */
function carpetesModels(triada) {
  const out = triada ? [triada] : [];
  let discs = [];
  if (process.platform === 'darwin') { try { discs = fs.readdirSync('/Volumes').map((v) => path.join('/Volumes', v)); } catch { /* cap */ } }
  for (const d of [...discs, os.homedir()]) for (const n of NOMS_CARPETA) out.push(path.join(d, n));
  return [...new Set(out)];
}
/** Busca un model conegut i sencer dins d'una carpeta (fins a 4 nivells: editor/model/fitxer). */
function buscaPropi(dir, nivell = 0) {
  let es;
  try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const m of PROPIS) {
    if (os.totalmem() < m.minRam) continue;
    for (const e of es) {
      if (!e.isFile() || e.name.startsWith('.') || !m.re.test(e.name)) continue; // «._» són restes del Mac als discos externs
      const file = path.join(dir, e.name);
      try { if (fs.statSync(file).size >= m.minBytes) return { ...m, file }; } catch { /* no es pot llegir */ }
    }
  }
  if (nivell >= 3) return null;
  for (const e of es) if (e.isDirectory() && !e.name.startsWith('.')) { const f = buscaPropi(path.join(dir, e.name), nivell + 1); if (f) return f; }
  return null;
}

/** Quin paquet del motor toca segons l'ordinador. */
function assetPattern() {
  if (process.platform === 'darwin') return process.arch === 'arm64' ? /bin-macos-arm64\.(tar\.gz|zip)$/ : /bin-macos-x64\.(tar\.gz|zip)$/;
  if (process.platform === 'win32') return process.arch === 'arm64' ? /bin-win-cpu-arm64\.zip$/ : /bin-win-cpu-x64\.zip$/;
  return process.arch === 'arm64' ? /bin-ubuntu-arm64\.(tar\.gz|zip)$/ : /bin-ubuntu-x64\.(tar\.gz|zip)$/;
}

function get(url, headers = {}, redirects = 8) {
  return new Promise((res, rej) => {
    const u = new URL(url);
    const req = https.get(u, { headers: { 'user-agent': 'SISCOMSim/1.0', ...headers } }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirects > 0) { r.resume(); return res(get(new URL(r.headers.location, u).toString(), headers, redirects - 1)); }
      res(r);
    });
    req.setTimeout(60000, () => req.destroy(new Error('Temps esgotat')));
    req.on('error', rej);
  });
}
async function getJson(url) {
  const r = await get(url, { accept: 'application/vnd.github+json' });
  const parts = [];
  for await (const c of r) parts.push(c);
  if (r.statusCode !== 200) throw new Error(`GitHub ${r.statusCode}`);
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
/** Baixa a un fitxer, continuant on s'havia quedat si es va tallar. */
async function download(url, dest, onProgress, signal) {
  const part = dest + '.part';
  let have = 0;
  try { have = fs.statSync(part).size; } catch { /* de zero */ }
  const r = await get(url, have ? { range: `bytes=${have}-` } : {});
  if (r.statusCode === 200) have = 0; // el servidor no continua: de zero
  else if (r.statusCode !== 206) { r.resume(); throw new Error(`HTTP ${r.statusCode}`); }
  const total = have + Number(r.headers['content-length'] || 0);
  const out = fs.createWriteStream(part, { flags: have ? 'a' : 'w' });
  let loaded = have, last = 0;
  await new Promise((ok, ko) => {
    if (signal.aborted) { r.destroy(); return ko(signal.reason); }
    signal.addEventListener('abort', () => { r.destroy(); out.end(); ko(signal.reason); }, { once: true });
    r.on('data', (c) => { loaded += c.length; if (loaded - last > 4e6) { last = loaded; onProgress(loaded, total); } });
    r.on('error', ko);
    out.on('error', ko);
    out.on('finish', ok);
    r.pipe(out);
  });
  onProgress(loaded, total);
  fs.renameSync(part, dest);
}
function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const f = findFile(p, name); if (f) return f; } else if (e.name === name) return p;
  }
  return null;
}
const sortida = (cmd, args) => new Promise((ok) => execFile(cmd, args, { windowsHide: true, maxBuffer: 16e6 }, (_e, o) => ok(String(o || ''))));
const run = (cmd, args) => new Promise((ok, ko) => execFile(cmd, args, { windowsHide: true }, (e) => (e ? ko(e) : ok())));

class IaLocal {
  constructor(userData, notify) {
    this.dir = path.join(userData, 'ia');
    this.notify = notify;
    this.proc = null;
    this.busy = null;
    this.cfgFile = path.join(this.dir, 'config.json');
    this.cfg = {};
    fs.mkdirSync(this.dir, { recursive: true });
    try { this.cfg = JSON.parse(fs.readFileSync(this.cfgFile, 'utf8')) || {}; } catch { /* per defecte */ }
    this.state = { estat: 'res', what: '', loaded: 0, total: 0, msg: '', port: PORT, model: MODEL.name, gb: MODEL.gb, ram: Math.round(os.totalmem() / 1e9) };
  }
  set(s) { Object.assign(this.state, s); this.notify?.({ ...this.state }); }
  status() { return { ...this.state }; }
  /**
   * Mira quin model hi ha ara i torna l'estat. No es fa en obrir el programa sinó quan la pàgina ho demana: mirar
   * els discs externs els desperta (i el Mac hi demana permís), i amb el Mode IA desactivat no cal.
   */
  consulta() {
    if (!this.busy && !this.proc) { this.tria(); this.state.estat = this.installed() ? 'apagat' : 'res'; }
    return this.status();
  }
  /** Decideix quin model toca ara: el de la carpeta de l'usuari si hi és (disc connectat); si no, el baixat. */
  tria() {
    this.propi = null;
    for (const d of carpetesModels(this.cfg.carpeta)) { this.propi = buscaPropi(d); if (this.propi) break; }
    const m = this.propi || MODEL;
    Object.assign(this.state, { model: m.name, gb: m.gb, propi: !!this.propi, carpeta: this.propi ? path.dirname(this.propi.file) : '' });
  }
  /**
   * L'usuari tria una altra carpeta de models. Si no n'hi ha cap de conegut no canvia res (si no, es posaria a
   * baixar-ne un de 7 GB sense que ningú ho hagi demanat).
   */
  async setCarpeta(dir) {
    if (!buscaPropi(dir)) return { ...this.status(), avis: `En aquesta carpeta no hi ha cap model que el simulador conegui (${PROPIS.map((m) => m.name).join(', ')}, en format GGUF Q4).` };
    this.cfg.carpeta = dir;
    fs.writeFileSync(this.cfgFile, JSON.stringify(this.cfg));
    await this.atura();
    return this.prepara();
  }
  modelPath() { return this.propi ? this.propi.file : path.join(this.dir, MODEL.file); }
  binPath() {
    const d = path.join(this.dir, 'bin');
    if (!fs.existsSync(d)) return null;
    return findFile(d, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server');
  }
  installed() { return !!this.binPath() && fs.existsSync(this.modelPath()); }
  /** Baixa el que falti i l'engega. Es pot cridar diverses vegades: només ho fa un cop. */
  prepara() {
    if (this.state.estat === 'llest') return Promise.resolve(this.status());
    if (this.busy) return this.busy;
    this.cancel = new AbortController();
    const { signal } = this.cancel;
    this.busy = (async () => {
      try {
        this.tria(); // el disc extern es pot haver connectat o desconnectat
        if (!this.binPath()) await this.baixaMotor(signal);
        if (!fs.existsSync(this.modelPath())) {
          this.set({ estat: 'baixant', what: 'model', loaded: 0, total: 0, msg: '' });
          await download(MODEL.url, this.modelPath(), (loaded, total) => this.set({ loaded, total }), signal);
        }
        await this.engega(signal);
      } catch (e) {
        this.set({ estat: 'error', msg: String(e?.message || e) });
      } finally { this.busy = null; }
      return this.status();
    })();
    return this.busy;
  }
  async baixaMotor(signal) {
    this.set({ estat: 'baixant', what: 'motor', loaded: 0, total: 0, msg: '' });
    // llama.cpp publica versions sovint i cada paquet hi arriba al cap d'una estona: la més nova pot no
    // portar encara el del Mac. Agafem la primera de les recents que el tingui.
    const rels = await getJson('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=20');
    const pat = assetPattern();
    let a = null;
    for (const rel of Array.isArray(rels) ? rels : []) {
      a = (rel.assets || []).find((x) => pat.test(x.name) && (!x.state || x.state === 'uploaded'));
      if (a) break;
    }
    if (!a) throw new Error(Array.isArray(rels) ? `No hi ha el motor per a aquest ordinador (${process.platform} ${process.arch})` : 'GitHub no respon ara mateix; torna-ho a provar d\'aquí a una estona');
    const file = path.join(this.dir, a.name);
    await download(a.browser_download_url, file, (loaded, total) => this.set({ loaded, total }), signal);
    const bin = path.join(this.dir, 'bin');
    fs.rmSync(bin, { recursive: true, force: true });
    fs.mkdirSync(bin, { recursive: true });
    // tar ve amb el Mac, el Linux i el Windows 10 o més nou (també obre els .zip)
    await run('tar', ['-xf', file, '-C', bin]);
    fs.rmSync(file, { force: true });
    const exe = this.binPath();
    if (!exe) throw new Error('El paquet del motor no porta llama-server');
    if (process.platform !== 'win32') {
      for (const f of fs.readdirSync(path.dirname(exe))) { try { fs.chmodSync(path.join(path.dirname(exe), f), 0o755); } catch { /* res */ } }
      // Mac: per si de cas, que el sistema no el bloquegi per venir d'internet
      if (process.platform === 'darwin') { try { await run('xattr', ['-dr', 'com.apple.quarantine', bin]); } catch { /* no en tenia */ } }
    }
  }
  async engega(signal) {
    if (this.proc) return;
    const exe = this.binPath();
    if (!exe || !fs.existsSync(this.modelPath())) { this.set({ estat: 'res' }); return; }
    this.set({ estat: 'engegant', what: '', msg: '' });
    await this.treuOrfe();
    signal.throwIfAborted(); // han desactivat el Mode IA mentrestant
    const args = ['-m', this.modelPath(), '--host', '127.0.0.1', '--port', String(PORT), '-c', '8192', '-np', '1', '-ngl', '99', '--no-webui', '--jinja'];
    const p = spawn(exe, args, { cwd: path.dirname(exe), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    this.proc = p;
    try { fs.writeFileSync(this.pidFile(), String(p.pid)); } catch { /* només és per netejar després */ }
    let tail = '';
    p.stderr.on('data', (c) => { tail = (tail + c.toString()).slice(-2000); });
    p.on('exit', (code) => {
      if (this.proc !== p) return;
      this.proc = null;
      if (this.state.estat !== 'llest' || code) this.set({ estat: 'error', msg: `El motor s'ha aturat (${code}). ${tail.split('\n').filter(Boolean).slice(-2).join(' ')}` });
      else this.set({ estat: 'apagat' });
    });
    // Espera que hagi carregat el model (fins a 4 minuts la primera vegada)
    const t0 = Date.now();
    while (Date.now() - t0 < 240000 && this.proc === p) {
      if (await health()) { this.set({ estat: 'llest' }); return; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (this.proc === p) { this.stop(); throw new Error('El motor no ha arrencat'); }
  }
  pidFile() { return path.join(this.dir, 'motor.pid'); }
  /**
   * Si el programa es va tancar de cop, el motor antic es queda engegat ocupant el port i la memòria, i el nou no
   * pot arrencar: la pàgina continuaria parlant amb el model vell. Només atura processos que són el nostre motor.
   */
  async treuOrfe() {
    if (process.platform === 'win32') {
      let pid = 0;
      try { pid = Number(fs.readFileSync(this.pidFile(), 'utf8')); } catch { return; }
      const out = await sortida('tasklist', ['/FI', `PID eq ${pid}`, '/NH']);
      if (pid && /llama-server/i.test(out)) { try { process.kill(pid); } catch { /* ja no hi és */ } }
    } else {
      const bin = path.join(this.dir, 'bin') + path.sep;
      for (const l of (await sortida('ps', ['-axo', 'pid=,command='])).split('\n')) {
        const m = l.match(/^\s*(\d+)\s+(.*)$/);
        if (m && m[2].startsWith(bin) && m[2].includes('llama-server') && m[2].includes(`--port ${PORT} `)) { try { process.kill(Number(m[1])); } catch { /* ja no hi és */ } }
      }
    }
    for (let i = 0; i < 20 && await health(); i++) await new Promise((r) => setTimeout(r, 250));
  }
  /** Atura el motor (també el que hagi quedat d'una altra vegada) o la baixada i allibera la memòria. */
  async atura() {
    this.cancel?.abort(new Error('Aturat'));
    this.stop();
    await this.busy;
    await this.treuOrfe();
    this.set({ estat: this.installed() ? 'apagat' : 'res', msg: '' });
    return this.status();
  }
  stop() { const p = this.proc; this.proc = null; try { p?.kill(); } catch { /* ja era aturat */ } }
}
function health() {
  return new Promise((res) => {
    const req = http.get({ host: '127.0.0.1', port: PORT, path: '/health', timeout: 2000 }, (r) => { r.resume(); res(r.statusCode === 200); });
    req.on('error', () => res(false));
    req.on('timeout', () => { req.destroy(); res(false); });
  });
}

module.exports = { IaLocal, PORT, MODEL };
