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

const BASE = process.env.SISCOM_UPDATE_BASE || 'https://raw.githubusercontent.com/practiquesdo/siscom-sim-versions/main/';

function get(url, max = 200 * 1024 * 1024, redirects = 4) {
  return new Promise((res, rej) => {
    const req = https.get(url, { headers: { 'user-agent': 'SISCOMSim/1.0 (formacio)' }, timeout: 30000 }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location && redirects > 0) { r.resume(); return res(get(new URL(r.headers.location, url).toString(), max, redirects - 1)); }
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
  /** La carpeta amb la versió més nova que ja és completa al disc. */
  current() {
    const cur = readJson(path.join(this.root, 'actual.json'));
    if (cur && cur.dir && fs.existsSync(path.join(this.root, cur.dir, 'index.html'))) return { dir: path.join(this.root, cur.dir), version: cur.version };
    const b = readJson(path.join(this.bundled, 'versio.json'));
    return { dir: this.bundled, version: b ? b.version : '' };
  }
  async check(onReady) {
    const cur = this.current();
    this.state.version = cur.version;
    let remote;
    try { remote = JSON.parse(String(await get(BASE + 'versio.json', 4 * 1024 * 1024))); } catch (e) { this.state = { ...this.state, state: 'sense-connexio' }; return; }
    if (!remote || !remote.version || !Array.isArray(remote.files) || remote.version === cur.version) return;
    const dir = `v-${String(remote.version).replace(/[^\w.-]/g, '_')}`;
    const out = path.join(this.root, dir);
    this.state = { state: 'baixant', version: remote.version, progress: 0 };
    try {
      let done = 0;
      for (const f of remote.files) {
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
          buf = await get(BASE + 'app/' + rel.split('/').map(encodeURIComponent).join('/'));
          if (sha(buf) !== f.sha256) throw new Error(`fitxer malmès: ${rel}`);
        }
        fs.writeFileSync(dst, buf);
        done++;
        this.state.progress = done / remote.files.length;
      }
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
