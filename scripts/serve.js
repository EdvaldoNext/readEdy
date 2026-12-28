#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.PORT) || 8765;

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function safeFile(urlPath) {
  const decoded = decodeURIComponent((urlPath || '/').split('?')[0]);
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const file = path.normalize(path.join(ROOT, relative));
  if (!file.startsWith(ROOT)) return null;
  return file;
}

function send(res, status, body, type) {
  res.writeHead(status, { 'Content-Type': type || 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = http.createServer(function (req, res) {
  const file = safeFile(req.url);
  if (!file) return send(res, 400, 'Pedido inválido');

  fs.stat(file, function (err, stat) {
    if (!err && stat.isFile()) {
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    if (!err && stat.isDirectory()) {
      const index = path.join(file, 'index.html');
      if (fs.existsSync(index)) {
        res.writeHead(200, { 'Content-Type': TYPES['.html'] });
        fs.createReadStream(index).pipe(res);
        return;
      }
    }
    const ext = path.extname(file).toLowerCase();
    if (ext && ext !== '.html') return send(res, 404, 'Arquivo não encontrado');
    res.writeHead(200, { 'Content-Type': TYPES['.html'] });
    fs.createReadStream(path.join(ROOT, 'index.html')).pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', function () {
  console.log('ReadEdy local: http://127.0.0.1:' + PORT + '/');
});
