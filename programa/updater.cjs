// Actualització del simulador sense reinstal·lar el programa.
//
// El programa porta una còpia del simulador (resources/app). Les versions noves es publiquen a un repositori
// públic (només el simulador compilat, sense el codi): un `versio.json` amb la llista de fitxers i el seu
// resum (sha256). En obrir, es comprova si n'hi ha una de nova; si n'hi ha, es baixen només els fitxers que
// han canviat a una carpeta nova i, la propera vegada que s'obri (o en clicar «Reiniciar»), es fa servir.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');

const REPO = 'practiquesdo/siscom-sim-versions';
const BASE = process.env.SISCOM_UPDATE_BASE || `https://raw.githubusercontent.com/${REPO}/main/`;

/**
 * Adreça de la versió publicada, fixada a la darrera revisió del repositori. raw.githubusercontent.com guarda
 * cada fitxer uns minuts a la memòria cau: just després de publicar, «main» pot donar el versio.json vell amb
 * un index.html nou (o al revés) i la baixada fallava («fitxer malmès») fins a la propera vegada. Amb la
 * revisió concreta, tots els fitxers són de la mateixa versió.
 */
async function pinnedBase() {
  if (process.env.SISCOM_UPDATE_BASE) return BASE;
  // La revisió de main es llegeix com ho fa git (sense el límit de consultes de l'API de GitHub)
  try {
    const refs = String(await get(`https://github.com/${REPO}.git/info/refs?service=git-upload-pack`, 1024 * 1024));
    const m = refs.match(/([0-9a-f]{40}) refs\/heads\/main/);
    if (m) return `https://raw.githubusercontent.com/${REPO}/${m[1]}/`;
  } catch { /* es prova amb l'API */ }
  try {
    const sha = String(await get(`https://api.github.com/repos/${REPO}/commits/main`, 4096, 4, { accept: 'application/vnd.github.sha' })).trim();
    if (/^[0-9a-f]{40}$/.test(sha)) return `https://raw.githubusercontent.com/${REPO}/${sha}/`;
  } catch { /* sense API: es fa servir main */ }
  return BASE;
}

function get(url, max = 200 * 1024 * 1024, redirects = 4, extra = {}) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: { 'user-agent': 'SISCOMSim/1.0 (formacio)', ...extra }, timeout: 60000 }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirects > 0) { r.resume(); return res(get(new URL(r.headers.location, url).toString(), max, redirects - 1, extra)); }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error(`HTTP ${r.statusCode}`)); }
      const parts = []; let n = 0;
      r.on('data', (c) => { n += c.length; if (n > max) { req.destroy(); rej(new Error('massa gran')); } else parts.push(c); });
      r.on('end', () => res(Buffer.concat(parts)));
      r.on('error', rej);
    });
    req.on('timeout', () => req.destroy(new Error('temps esgotat')));
    req.on('error', rej);
  });
}
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

class Updater {
  constructor(userData, bundled) {
    this.root = path.join(userData, 'versions');
    this.bundled = bundled;
    this.state = { state: 'al-dia', version: '', progress: 0 };
    fs.mkdirSync(this.root, { recursive: true });
  }
  /**
   * La carpeta amb la versió més nova que ja és completa al disc: la baixada o la que porta el programa (acabat
   * de reinstal·lar, la baixada pot ser més antiga). Les versions comencen per la data i l'hora: l'ordre
   * alfabètic és el de publicació.
   */
  current() {
    const b = readJson(path.join(this.bundled, 'versio.json'));
    const inclosa = { dir: this.bundled, version: b ? b.version : '' };
    const cur = readJson(path.join(this.root, 'actual.json'));
    if (cur && cur.dir && cur.version >= inclosa.version && fs.existsSync(path.join(this.root, cur.dir, 'index.html'))) return { dir: path.join(this.root, cur.dir), version: cur.version };
    return inclosa;
  }
  /** Comprova ara i, mentre el programa és obert, cada 10 minuts (si falla, ho torna a provar al cap de 2). */
  start(onReady) {
    const run = async () => {
      if (this.busy) return;
      this.busy = true;
      try { await this.check(onReady); } finally { this.busy = false; }
      clearTimeout(this.timer);
      this.timer = setTimeout(run, this.state.state === 'error' || this.state.state === 'sense-connexio' ? 2 * 60000 : 10 * 60000);
    };
    this.timer = setTimeout(run, 3000);
  }
  async check(onReady) {
    const cur = this.current();
    if (this.state.state === 'llesta') return; // ja n'hi ha una a punt: s'aplica en reiniciar
    this.state.version = cur.version;
    let remote;
    const base = await pinnedBase();
    try { remote = JSON.parse(String(await get(base + 'versio.json', 4 * 1024 * 1024))); } catch (e) { this.state = { ...this.state, state: 'sense-connexio' }; return; }
    // Una de més antiga (memòria cau de GitHub) no es baixa: current() no la triaria mai i es reiniciaria sense parar
    if (!remote || !remote.version || !Array.isArray(remote.files) || remote.version <= cur.version) { this.state = { state: 'al-dia', version: cur.version, progress: 0 }; return; }
    const dir = `v-${String(remote.version).replace(/[^\w.-]/g, '_')}`;
    const out = path.join(this.root, dir);
    this.state = { state: 'baixant', version: remote.version, progress: 0 };
    try {
      let done = 0;
      // Quatre fitxers alhora
      const queue = remote.files.slice();
      const one = async (f) => {
        const rel = String(f.path).replace(/\\/g, '/');
        if (rel.includes('..') || path.isAbsolute(rel)) throw new Error('camí no vàlid');
        const dst = path.join(out, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        // Si el fitxer ja el tenim igual (a la versió actual), es copia en lloc de baixar-lo
        const have = path.join(cur.dir, rel);
        let buf = null;
        if (fs.existsSync(dst)) { const b = fs.readFileSync(dst); if (sha(b) === f.sha256) buf = b; }
        if (!buf && fs.existsSync(have)) { const b = fs.readFileSync(have); if (sha(b) === f.sha256) buf = b; }
        if (!buf) {
          buf = await get(base + 'app/' + rel.split('/').map(encodeURIComponent).join('/'));
          if (sha(buf) !== f.sha256) throw new Error(`fitxer malmès: ${rel}`);
        }
        fs.writeFileSync(dst, buf);
        done++;
        this.state.progress = done / remote.files.length;
      };
      await Promise.all([0, 1, 2, 3].map(async () => { while (queue.length) await one(queue.shift()); }));
      fs.writeFileSync(path.join(out, 'versio.json'), JSON.stringify({ version: remote.version }));
      fs.writeFileSync(path.join(this.root, 'actual.json'), JSON.stringify({ dir, version: remote.version }));
      this.state = { state: 'llesta', version: remote.version, progress: 1 };
      // Neteja de versions velles
      for (const d of fs.readdirSync(this.root)) if (d.startsWith('v-') && d !== dir && path.join(this.root, d) !== cur.dir) fs.rmSync(path.join(this.root, d), { recursive: true, force: true });
      onReady?.(remote.version);
    } catch (e) {
      this.state = { ...this.state, state: 'error', error: String(e.message || e) };
    }
  }
}
module.exports = { Updater };
