// Desxifra el simulador al mateix ordinador. Els fitxers publicats són a x/ xifrats (vegeu xifrat.cjs); quan
// s'ha posat la contrasenya, la clau queda desada en aquest ordinador i cada petició es respon ja desxifrada.
// Sense la clau, tot passa de llarg i es veu la pantalla de contrasenya (index.html).
const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', wasm: 'application/wasm', glb: 'model/gltf-binary' };
const OBERTS = new Set(['sw.js', 'clau.json']);
const MIDA_RSA = 384; // RSA de 3072 bits
let vigent = null; // promesa de clauVigent(); es refà cada vegada que s'obre la pàgina

function llegeixClau() {
  return new Promise((res) => {
    const r = indexedDB.open('siscom-clau', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('clau');
    r.onerror = () => res(null);
    r.onsuccess = () => {
      const q = r.result.transaction('clau').objectStore('clau').get('actual');
      q.onsuccess = () => { r.result.close(); res(q.result || null); };
      q.onerror = () => { r.result.close(); res(null); };
    };
  });
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== 'GET') return;
  const cami = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
  if (OBERTS.has(cami)) return;
  e.respondWith(respon(e.request, cami));
});

/**
 * La clau desada, si obre la versió que ara té el programa. No la obre si la contrasenya ha canviat (clau.json té
 * un altre id) o si la versió no va xifrada (no hi ha clau.json): llavors tot passa de llarg.
 */
async function clauVigent() {
  const [clau, r] = await Promise.all([llegeixClau(), fetch('/clau.json', { cache: 'no-store' })]);
  if (!clau || !r.ok) return null;
  return (await r.json()).id === clau.id ? clau : null;
}

async function respon(peticio, cami) {
  if (peticio.mode === 'navigate' || !vigent) vigent = clauVigent().catch(() => null);
  const desada = await vigent;
  if (!desada) return fetch(peticio);
  const r = await fetch('/x/' + cami.split('/').map(encodeURIComponent).join('/'), { cache: 'no-store' });
  if (!r.ok) return new Response(null, { status: r.status });
  const b = new Uint8Array(await r.arrayBuffer());
  let p = 3;
  const clau = await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, desada.privada, b.subarray(p, p += MIDA_RSA));
  const iv = b.subarray(p, p += 12);
  const k = await crypto.subtle.importKey('raw', clau, 'AES-GCM', false, ['decrypt']);
  const dades = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(cami) }, k, b.subarray(p));
  const ext = cami.split('.').pop().toLowerCase();
  return new Response(dades, { headers: { 'content-type': MIME[ext] || 'application/octet-stream', 'content-length': String(dades.byteLength), 'cache-control': 'no-cache' } });
}
