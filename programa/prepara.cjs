// Prepara el simulador compilat per al programa d'escriptori:
//   node prepara.cjs            → copia ../dist a app/ i hi escriu versio.json (fitxers i sha256)
//   node prepara.cjs <carpeta>  → a més, deixa a <carpeta> el que s'ha de publicar al repositori de versions
//                                 (versio.json a l'arrel i el simulador a app/)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const src = path.join(__dirname, '..', 'dist');
const out = path.join(__dirname, 'app');
if (!fs.existsSync(path.join(src, 'index.html'))) { console.error('Falta ../dist (npm run build)'); process.exit(1); }
fs.rmSync(out, { recursive: true, force: true });
const files = [];
(function walk(rel) {
  for (const e of fs.readdirSync(path.join(src, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) { walk(r); continue; }
    if (r === 'artifact.html') continue; // només per a claude.ai
    const b = fs.readFileSync(path.join(src, r));
    fs.mkdirSync(path.dirname(path.join(out, r)), { recursive: true });
    fs.writeFileSync(path.join(out, r), b);
    files.push({ path: r, sha256: crypto.createHash('sha256').update(b).digest('hex'), size: b.length });
  }
})('');
// Fitxers que van al costat del simulador però no són al repositori (models, mons de Catalunya): extres.json
const EXT = new Set(['.wasm', '.json', '.jpg', '.jpeg', '.png']);
const extres = JSON.parse(fs.readFileSync(path.join(__dirname, 'extres.json'), 'utf8'));
for (const [dest, o] of Object.entries(extres)) {
  if (dest === '_') continue;
  if (!fs.existsSync(o.from)) { console.warn(`Falta ${o.from}: ${dest} no s'inclou`); continue; }
  (function walk(rel) {
    for (const e of fs.readdirSync(path.join(o.from, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (!rel && o.only && !o.only.includes(e.name)) continue;
      if (o.skip && o.skip.includes(r)) continue;
      if (e.isDirectory()) { walk(r); continue; }
      if (!EXT.has(path.extname(e.name).toLowerCase())) continue;
      const to = `${dest}/${r}`;
      if (files.some((f) => f.path === to)) continue;
      const b = fs.readFileSync(path.join(o.from, r));
      fs.mkdirSync(path.dirname(path.join(out, to)), { recursive: true });
      fs.writeFileSync(path.join(out, to), b);
      files.push({ path: to, sha256: crypto.createHash('sha256').update(b).digest('hex'), size: b.length });
    }
  })('');
}
let sha = '';
try { sha = execSync('git rev-parse --short HEAD', { cwd: __dirname }).toString().trim(); } catch { /* sense git */ }
const d = new Date();
const version = `${d.toISOString().slice(0, 10)}.${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${sha ? '-' + sha : ''}`;
const manifest = { version, files };
fs.writeFileSync(path.join(out, 'versio.json'), JSON.stringify({ version }));
console.log(`app/: ${files.length} fitxers, versió ${version}`);
const pub = process.argv[2];
if (pub) {
  fs.rmSync(path.join(pub, 'app'), { recursive: true, force: true });
  fs.cpSync(out, path.join(pub, 'app'), { recursive: true });
  fs.rmSync(path.join(pub, 'app', 'versio.json'), { force: true });
  fs.writeFileSync(path.join(pub, 'versio.json'), JSON.stringify(manifest, null, 1));
  console.log(`publicació a ${pub}`);
}
