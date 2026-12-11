'use strict';
// Servidor del Registro del Taller (versión compartida).
// Uso: npm install (opcional, solo para Supabase) && npm run dev
// Abre http://localhost:3000
// En local usa data/db.json + data/uploads/ (no compartido, solo pruebas).
// ESTE es el entrypoint en vivo en Vercel (preset Node): atiende TODAS
// las rutas /api/* con dispatch() de api/_lib/handlers.js. En Vercel la
// función serverless api/index.js reutiliza el manejador de este archivo.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { dispatch } = require('./api/_lib/handlers');
const { tokenFromReq } = require('./api/_lib/auth');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function readBodyRaw(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', c => {
      total += c.length;
      if (total > maxBytes) { req.destroy(); reject(new Error('El cuerpo es demasiado grande.')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readJsonBody(req) {
  return readBodyRaw(req, 2 * 1024 * 1024).then(raw => {
    if (!raw.length) return {};
    try { return JSON.parse(raw.toString('utf8')); } catch (_) { throw new Error('El cuerpo no es JSON válido.'); }
  });
}

// Multipart mínimo (sin dependencias): separa por boundary, lee los
// campos de texto y el archivo del campo `file`. Límite total 10 MB
// (la foto sola se valida a 8 MB en handlers.js).
function parseMultipart(req, contentType) {
  return readBodyRaw(req, 10 * 1024 * 1024).then(raw => {
    const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType || '');
    if (!m) throw new Error('Falta el boundary del formulario.');
    const boundary = Buffer.from('--' + (m[1] || m[2]).trim());
    const fields = {};
    let file = null;
    let start = 0;
    while (true) {
      const bIdx = raw.indexOf(boundary, start);
      if (bIdx === -1) break;
      let partStart = bIdx + boundary.length;
      if (raw[partStart] === 13 && raw[partStart + 1] === 10) partStart += 2;
      else if (raw[partStart] === 45 && raw[partStart + 1] === 45) break; // -- final
      const next = raw.indexOf(boundary, partStart);
      if (next === -1) break;
      let partEnd = next;
      if (raw[partEnd - 2] === 13 && raw[partEnd - 1] === 10) partEnd -= 2;
      const part = raw.slice(partStart, partEnd);
      const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
      if (headerEnd !== -1) {
        const headers = part.slice(0, headerEnd).toString('utf8');
        const body = part.slice(headerEnd + 4);
        const nameMatch = /name="([^"]+)"/.exec(headers);
        const fileMatch = /filename="([^"]*)"/.exec(headers);
        const typeMatch = /Content-Type:\s*([^\r\n]+)/i.exec(headers);
        if (nameMatch) {
          if (fileMatch && fileMatch[1]) {
            file = { field: nameMatch[1], filename: fileMatch[1], mimeType: (typeMatch ? typeMatch[1].trim() : 'application/octet-stream'), buffer: body };
          } else {
            fields[nameMatch[1]] = body.toString('utf8');
          }
        }
      }
      start = next;
    }
    return { fields, file };
  });
}

async function handleRequest(req, res) {
  try {
    const url = new URL(req.url, `http://localhost:${PORT}`);
    const query = Object.fromEntries(url.searchParams.entries());

    // Foto de un carro (archivo privado): el token va en la URL (?token=)
    // porque un <img> no manda el header Bearer. Sin caché: la misma URL
    // da 403 a quien no sea del taller.
    if (url.pathname === '/api/photo-file') {
      const result = await dispatch('photo-file', { body: {}, query, token: tokenFromReq({ ...req, query, headers: req.headers }) });
      // dispatch puede devolver un error (401 sin sesión, 403 otro
      // taller, 400 dueño de la app sin taller elegido): reenviarlo
      // como JSON en vez de romper con 500 por falta de result.file.
      if (!result.file) {
        res.writeHead(result.status || 500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(result.data || { ok: false, error: 'Error del servidor.' }));
      }
      res.writeHead(200, {
        'Content-Type': result.file.mimeType,
        'Content-Disposition': `inline; filename="${result.file.filename}"`,
        'Content-Length': result.file.bytes.length,
        'Cache-Control': 'private, max-age=0, no-store',
      });
      return res.end(result.file.bytes);
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5).replace(/\/$/, '').replace(/\//g, '-');
      const contentType = String(req.headers['content-type'] || '');
      let body = {};
      let file = null;
      if (req.method === 'POST') {
        if (contentType.startsWith('multipart/form-data')) {
          const parsed = await parseMultipart(req, contentType);
          body = parsed.fields;
          file = parsed.file;
        } else {
          body = await readJsonBody(req);
        }
      }
      const result = await dispatch(name, { body, query, file, token: tokenFromReq({ ...req, body, query, headers: req.headers }) });
      res.writeHead(result.status || 200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(result.data));
    }

    // Archivos estáticos (el frontend vive en public/).
    let file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    file = path.join(PUBLIC, path.normalize(file).replace(/^(\.\.[\/\\])+/, ''));
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Registro del Taller</title></head><body><h1>Registro del Taller</h1><p>Backend activo. El frontend aún no está publicado en public/.</p></body></html>');
      }
      file = path.join(PUBLIC, 'index.html');
      if (!fs.existsSync(file)) { res.writeHead(404, {'Content-Type': 'application/json'}); return res.end(JSON.stringify({ok:false, error:'Archivo no encontrado.'})); }
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  } catch (e) {
    res.writeHead(e.status || 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message || 'Error del servidor.' }));
  }
}

const server = http.createServer(handleRequest);
if (require.main === module) {
  server.listen(PORT, () => console.log(`Registro del Taller local en http://localhost:${PORT}`));
}
module.exports = handleRequest;
