// Servidor de la partida en xarxa local (a l'ordinador del Game Master) i anunci perquè els altres el trobin.
//
// Fa el mateix que la sala de claude.ai: cadascú té una presència (s'envia per canvis) i els missatges
// (emit) arriben a tots els altres. src/desklink.ts n'és el client.
const http = require('http');
const dgram = require('dgram');
const os = require('os');
const { WebSocketServer } = require('ws');

const WS_PORT = 47810;
const BEACON_PORT = 47811;

let server = null, wss = null, beacon = null, beaconTimer = null;
let info = { id: '', name: '', gm: '', players: 0, port: 0 };

const newId = () => Math.random().toString(36).slice(2, 10);

function localIps() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a);
  return out;
}
function broadcasts() {
  const set = new Set(['255.255.255.255']);
  for (const a of localIps()) {
    const ip = a.address.split('.').map(Number), m = (a.netmask || '255.255.255.0').split('.').map(Number);
    set.add(ip.map((v, i) => (v & m[i]) | (~m[i] & 255)).join('.'));
  }
  return [...set];
}

function listen(port) {
  return new Promise((res, rej) => {
    const s = http.createServer((_q, r) => { r.writeHead(200, { 'content-type': 'text/plain' }); r.end('SISCOM Sim'); });
    s.once('error', rej);
    s.listen(port, '0.0.0.0', () => res(s));
  });
}

async function start(o) {
  await stop();
  try { server = await listen(WS_PORT); } catch { server = await listen(0); }
  info = { id: newId(), name: String(o.name || 'Partida').slice(0, 60), gm: String(o.gm || 'Game Master').slice(0, 40), players: 0, port: server.address().port };
  wss = new WebSocketServer({ server, maxPayload: 8 * 1024 * 1024 });
  const peers = new Map(); // id -> { ws, presence }
  const sendTo = (ws, m) => { if (ws.readyState === 1) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
  const others = (id, m) => { const s = JSON.stringify(m); for (const [pid, p] of peers) if (pid !== id) sendTo(p.ws, s); };
  wss.on('connection', (ws) => {
    const id = newId();
    peers.set(id, { ws, presence: {} });
    sendTo(ws, { t: 'welcome', id, list: [...peers].filter(([pid]) => pid !== id).map(([peer, p]) => ({ peer, presence: p.presence })) });
    others(id, { t: 'join', peer: id, presence: {} });
    info.players = peers.size;
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(String(raw)); } catch { return; }
      const me = peers.get(id);
      if (!me) return;
      if (m.t === 'pres' && m.p && typeof m.p === 'object') {
        Object.assign(me.presence, m.p);
        others(id, { t: 'pres', peer: id, p: m.p });
      } else if (m.t === 'emit' && typeof m.topic === 'string') {
        others(id, { t: 'emit', topic: m.topic, data: m.data, peer: id });
      }
    });
    ws.on('close', () => { peers.delete(id); info.players = peers.size; others(id, { t: 'leave', peer: id }); });
    ws.on('error', () => undefined);
  });
  // Anunci a la xarxa cada segon
  beacon = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  beacon.on('error', () => undefined);
  beacon.bind(() => {
    try { beacon.setBroadcast(true); } catch { /* sense difusió */ }
    const tick = () => {
      const msg = Buffer.from(JSON.stringify({ siscom: 1, id: info.id, name: info.name, gm: info.gm, port: info.port, players: Math.max(0, info.players - 1) }));
      for (const b of broadcasts()) beacon.send(msg, BEACON_PORT, b, () => undefined);
    };
    tick();
    beaconTimer = setInterval(tick, 1000);
  });
  return { url: `ws://127.0.0.1:${info.port}`, port: info.port, ips: localIps().map((a) => a.address) };
}

function update(o) {
  if (o && typeof o.name === 'string') info.name = o.name.slice(0, 60);
}

async function stop() {
  clearInterval(beaconTimer); beaconTimer = null;
  try { beacon?.close(); } catch { /* fet */ }
  beacon = null;
  if (wss) { for (const c of wss.clients) { try { c.terminate(); } catch { /* fet */ } } wss.close(); wss = null; }
  if (server) { await new Promise((r) => server.close(() => r())); server = null; }
}

/** Escolta els anuncis de la xarxa durant `ms` i torna les partides trobades. */
function scan(ms = 1600) {
  return new Promise((res) => {
    const found = new Map();
    const s = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const done = () => { try { s.close(); } catch { /* fet */ } res([...found.values()]); };
    s.on('error', () => done());
    s.on('message', (buf, rinfo) => {
      try {
        const m = JSON.parse(String(buf));
        if (m.siscom !== 1 || typeof m.id !== 'string') return;
        const mine = localIps().some((a) => a.address === rinfo.address) || rinfo.address.startsWith('127.');
        found.set(m.id, { id: m.id, name: String(m.name), gm: String(m.gm), host: mine ? '127.0.0.1' : rinfo.address, port: Number(m.port) || WS_PORT, players: Number(m.players) || 0 });
      } catch { /* no és nostre */ }
    });
    s.bind(BEACON_PORT, () => setTimeout(done, ms));
  });
}

module.exports = { start, update, stop, scan };
