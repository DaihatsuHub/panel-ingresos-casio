// Servidor local para probar el panel en tu computadora: node dev/server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host}`);
  if (u.pathname.startsWith('/api/')) {
    const file = path.join(root, u.pathname.replace(/\/+$/, '') + '.js');
    if (!file.startsWith(path.join(root, 'api')) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('{"error":"no existe"}'); }
    req.query = Object.fromEntries(u.searchParams);
    let raw = ''; for await (const c of req) raw += c;
    try { req.body = /json/.test(req.headers['content-type'] || '') && raw ? JSON.parse(raw) : raw; } catch { req.body = {}; }
    const mod = await import(pathToFileURL(file).href);
    return mod.default(req, res);
  }
  const rel = u.pathname === '/' ? '/index.html' : u.pathname;
  const file = path.join(root, 'public', rel);
  if (!file.startsWith(path.join(root, 'public')) || !fs.existsSync(file)) { res.statusCode = 404; return res.end('no existe'); }
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
}).listen(PORT, () => console.log(`Panel en http://localhost:${PORT}`));
