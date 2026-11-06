import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(root, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(root, 'data');
const FILE = path.join(DATA_DIR, 'entries.json');
const PORT = Number(process.env.PORT || 3000);
const ID = /^[A-Za-z0-9_-]{1,64}$/;

fs.mkdirSync(DATA_DIR, { recursive: true });

// shortcut: one JSON file is plenty for two people; swap for SQLite if it ever grows
let entries = {};
try {
  entries = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}

function persist() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(entries));
  fs.renameSync(tmp, FILE);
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

  if (url.pathname === '/api/entries' && req.method === 'GET') {
    return send(res, 200, Object.entries(entries).map(([id, d]) => ({ id, ...d })));
  }

  const m = url.pathname.match(/^\/api\/entries\/([^/]+)$/);
  if (!m || !ID.test(m[1])) return send(res, 404, { error: 'not found' });
  const id = m[1];

  try {
    if (req.method === 'PUT') {
      entries[id] = await readBody(req);
    } else if (req.method === 'PATCH') {
      if (!entries[id]) return send(res, 404, { error: 'no such entry' });
      entries[id] = { ...entries[id], ...(await readBody(req)) };
    } else if (req.method === 'DELETE') {
      delete entries[id];
    } else {
      return send(res, 405, { error: 'method not allowed' });
    }
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
  persist();
  broadcast();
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
