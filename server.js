import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import webpush from 'web-push';

const root = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(root, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(root, 'data');
const FILE = path.join(DATA_DIR, 'entries.json');
const PORT = Number(process.env.PORT || 3000);
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const PHOTO = /^[a-f0-9]{32}\.jpg$/;
const PHOTOS = path.join(DATA_DIR, 'photos');

fs.mkdirSync(PHOTOS, { recursive: true });

// shortcut: one JSON file is plenty for two people; swap for SQLite if it ever grows
let entries = {};
try {
  entries = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch (e) {
  if (e.code !== 'ENOENT') throw new Error('Cannot read entries.json; original file preserved', { cause: e });
}
if (!entries || typeof entries !== 'object' || Array.isArray(entries)) throw new Error('Invalid entries store');
for (const entry of Object.values(entries)) validateEntry(entry);

function validateEntry(e) {
  const object = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const text = (v) => typeof v === 'string';
  if (!object(e) || !['sent', 'returned', 'revising', 'passed'].includes(e.status) ||
      !Array.isArray(e.rounds) || !e.rounds.length) throw new Error('Invalid entry');
  for (const k of ['title', 'draft', 'approvedBy']) if (e[k] !== undefined && !text(e[k])) throw new Error('Invalid ' + k);
  for (const k of ['createdAt', 'updatedAt', 'approvedAt']) if (e[k] !== undefined && !Number.isFinite(e[k])) throw new Error('Invalid ' + k);
  for (const r of e.rounds) {
    if (!object(r) || !text(r.text) || !r.text.trim() || !Array.isArray(r.marks)) throw new Error('Invalid round');
    for (const k of ['ask', 'overall']) if (r[k] !== undefined && !text(r[k])) throw new Error('Invalid round ' + k);
    if (r.photos !== undefined && (!Array.isArray(r.photos) || r.photos.length > 20 || !r.photos.every((p) => text(p) && PHOTO.test(p)))) throw new Error('Invalid photos');
    const ids = new Set();
    for (const m of r.marks) {
      if (!object(m) || !text(m.id) || !ID.test(m.id) || ids.has(m.id) || !Number.isInteger(m.start) || !Number.isInteger(m.end) ||
          !((m.start === -1 && m.end === -1) || (m.start >= 0 && m.end > m.start && m.end <= r.text.length))) throw new Error('Invalid mark');
      ids.add(m.id);
      if (m.verdict !== undefined && !['agree', 'keep'].includes(m.verdict)) throw new Error('Invalid verdict');
      if (m.resp !== undefined && !['accepted', 'declined', 'again'].includes(m.resp)) throw new Error('Invalid response');
      for (const k of ['quote', 'comment', 'replacement', 'reply', 'type', 'resp', 'verdict']) if (m[k] !== undefined && !text(m[k])) throw new Error('Invalid mark ' + k);
    }
  }
}

function persist() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(entries));
  fs.renameSync(tmp, FILE);
}

/* ---------- push notifications ---------- */
const VAPID_FILE = path.join(DATA_DIR, 'vapid.json');
const SUBS_FILE = path.join(DATA_DIR, 'subs.json');
let vapid;
try {
  vapid = JSON.parse(fs.readFileSync(VAPID_FILE, 'utf8'));
} catch {
  vapid = webpush.generateVAPIDKeys();
  fs.writeFileSync(VAPID_FILE, JSON.stringify(vapid));
}
webpush.setVapidDetails(process.env.PUSH_CONTACT || 'mailto:desk@example.com', vapid.publicKey, vapid.privateKey);
let subs = { wah: [], jason: [] };
try {
  subs = { ...subs, ...JSON.parse(fs.readFileSync(SUBS_FILE, 'utf8')) };
} catch {}
const saveSubs = () => fs.writeFileSync(SUBS_FILE, JSON.stringify(subs));

function countFor(who) {
  const list = Object.values(entries);
  if (who === 'jason') return list.filter((e) => e.status === 'sent').length;
  return list.filter((e) => e.status === 'returned').length;
}

async function notify(who, body) {
  const payload = JSON.stringify({ title: 'The Writing Desk', body, badge: countFor(who) });
  const keep = [];
  for (const sub of subs[who]) {
    try {
      await webpush.sendNotification(sub, payload);
      keep.push(sub);
    } catch (e) {
      if (e.statusCode !== 404 && e.statusCode !== 410) keep.push(sub);
    }
  }
  if (keep.length !== subs[who].length) {
    subs[who] = keep;
    saveSubs();
  }
}

/* Wait a few seconds before notifying, so an Undo cancels it. */
const pending = new Map();
const nudged = new Map();
function statusChanged(id, before, after) {
  if (!after || before === after.status) return;
  const byWah = after.status === 'passed' && after.approvedBy === 'wah';
  const target = byWah ? 'jason' : { sent: 'jason', returned: 'wah', passed: 'wah' }[after.status];
  if (!target) return;
  const words = (after.title || after.rounds?.[0]?.text || '').split(/\s+/).slice(0, 6).join(' ');
  const body = {
    sent: (after.rounds?.length > 1 ? 'Wah revised: ' : 'Wah sent: ') + words,
    returned: 'Jason sent notes on: ' + words,
    passed: (byWah ? 'Wah approved: ' : 'Jason approved: ') + words,
  }[after.status];
  clearTimeout(pending.get(id));
  pending.set(id, setTimeout(() => {
    pending.delete(id);
    if (entries[id]?.status === after.status) notify(target, body);
  }, 8000));
}

const clients = new Set();
function broadcast() {
  for (const res of clients) res.write('data: changed\n\n');
}
setInterval(() => {
  for (const res of clients) res.write(': keepalive\n\n');
}, 25000).unref();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1_000_000) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('body must be an object');
        resolve(v);
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

async function api(req, res, url) {
  if (url.pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    res.write('retry: 3000\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }

  if (url.pathname === '/api/push/key' && req.method === 'GET') {
    return send(res, 200, { key: vapid.publicKey });
  }
  if (url.pathname === '/api/push/subscribe' && req.method === 'POST') {
    try {
      const { who, sub } = await readBody(req);
      if (!subs[who] || !sub?.endpoint) return send(res, 400, { error: 'bad subscription' });
      for (const k of Object.keys(subs)) subs[k] = subs[k].filter((s) => s.endpoint !== sub.endpoint);
      subs[who].push(sub);
      saveSubs();
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }

  if (url.pathname === '/api/push/test' && req.method === 'POST') {
    try {
      const { who } = await readBody(req);
      if (!subs[who]) return send(res, 400, { error: 'unknown person' });
      notify(who, 'Notifications are working.');
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }

  if (url.pathname === '/api/push/nudge' && req.method === 'POST') {
    try {
      const { id } = await readBody(req);
      const e = entries[id];
      if (!e || e.status !== 'sent') return send(res, 400, { error: 'nothing to nudge' });
      if (Date.now() - (nudged.get(id) || 0) < 10 * 60 * 1000) return send(res, 429, { error: 'nudged recently' });
      nudged.set(id, Date.now());
      const r = e.rounds[e.rounds.length - 1];
      const name = e.title || '“' + r.text.replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ') + '…”';
      notify('jason', `Wah is waiting on ${name}`);
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
  }

  if (url.pathname === '/api/photos' && req.method === 'POST') {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      size += c.length;
      if (size > 8_000_000) return send(res, 413, { error: 'Photo too large' });
      chunks.push(c);
    }
    const buf = Buffer.concat(chunks);
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return send(res, 400, { error: 'Not a JPEG' });
    const name = crypto.randomBytes(16).toString('hex') + '.jpg';
    try { fs.writeFileSync(path.join(PHOTOS, name), buf); } catch { return send(res, 500, { error: 'Could not save photo' }); }
    return send(res, 200, { name });
  }
  const pm = url.pathname.match(/^\/api\/photos\/([^/]+)$/);
  if (pm && req.method === 'GET') {
    if (!PHOTO.test(pm[1])) return send(res, 404, { error: 'not found' });
    return fs.readFile(path.join(PHOTOS, pm[1]), (err, data) => {
      if (err) return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' });
      res.end(data);
    });
  }

  if (url.pathname === '/api/entries' && req.method === 'GET') {
    return send(res, 200, Object.entries(entries).map(([id, d]) => ({ id, ...d })));
  }

  const m = url.pathname.match(/^\/api\/entries\/([^/]+)$/);
  if (!m || !ID.test(m[1])) return send(res, 404, { error: 'not found' });
  const id = m[1];
  let before;
  try {
    if (!['PUT', 'PATCH', 'DELETE'].includes(req.method)) return send(res, 405, { error: 'method not allowed' });
    const body = req.method === 'DELETE' ? {} : await readBody(req);
    const current = Object.hasOwn(entries, id) ? entries[id] : undefined;
    before = current?.status;
    if (req.method === 'PATCH' && !current) return send(res, 404, { error: 'no such entry' });
    if (Object.hasOwn(body, 'id')) return send(res, 400, { error: 'Entry ID belongs in the URL' });
    const base = body._base;
    if (base !== undefined && (!base || typeof base !== 'object' || Array.isArray(base))) return send(res, 400, { error: 'Invalid change precondition' });
    delete body._base;
    if (base && Object.entries(base).some(([k, v]) => JSON.stringify(current?.[k] ?? null) !== JSON.stringify(v))) {
      return send(res, 409, { error: 'This piece changed on another device. Your change is kept on this device; review it before retrying.' });
    }
    if (['__proto__', 'constructor', 'prototype'].includes(id)) return send(res, 400, { error: 'Invalid ID' });
    const candidate = req.method === 'PATCH' ? { ...current, ...body } : body;
    if (req.method !== 'DELETE') validateEntry(candidate);
    if (req.method === 'DELETE') delete entries[id];
    else entries[id] = candidate;
    try { persist(); } catch (e) {
      if (current === undefined) delete entries[id]; else entries[id] = current;
      return send(res, 500, { error: 'Could not save to disk. Your change has not been saved.' });
    }
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
  broadcast();
  statusChanged(id, before, entries[id]);
  send(res, 200, { ok: true });
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'forbidden', 'text/plain');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'not found', 'text/plain');
    send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream');
  });
}

http
  .createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return api(req, res, url);
    serveStatic(req, res, url);
  })
  .listen(PORT, () => console.log(`Writing Desk on http://localhost:${PORT}`));
