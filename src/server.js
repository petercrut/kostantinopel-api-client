/**
 * HTTP bridge untuk Kostantinopel API Client.
 * Menyediakan endpoint lokal /api/<path> yang diteruskan ke API Kostantinopel
 * memakai SDK yang sudah terautentikasi, plus /healthz untuk health check.
 *
 * Contoh:
 *   GET  http://localhost:3001/api/properties?perPage=5
 *   POST http://localhost:3001/api/properties   {"name":"Kost Baru","type":"kost"}
 */

import http from 'node:http';
import { ApiError } from './client.js';

const MAX_BODY_BYTES = 1024 * 1024;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PATCH', 'PUT', 'DELETE']);

function send(res, status, body, contentType = 'application/json; charset=utf-8') {
  const text = typeof body === 'string' || body === null || body === undefined ? body ?? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': contentType });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new ApiError('Body terlalu besar (maksimal 1 MB)', { status: 413, code: 'PAYLOAD_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sanitizeUpstreamPath(rawPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    throw new ApiError('Path tidak valid', { status: 400, code: 'INVALID_PATH' });
  }
  if (!decoded.startsWith('/') || decoded.includes('..') || decoded.includes('\\')) {
    throw new ApiError('Path tidak valid', { status: 400, code: 'INVALID_PATH' });
  }
  return decoded;
}

/** Buat server HTTP bridge (belum listen). */
export function createBridgeServer(client, options = {}) {
  const bridgeToken = options.bridgeToken || null;

  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const method = (req.method || 'GET').toUpperCase();

      if (method === 'GET' && url.pathname === '/healthz') {
        send(res, 200, {
          status: 'ok',
          time: new Date().toISOString(),
          authenticated: client.isAuthenticated,
        });
        return;
      }

      if (bridgeToken && req.headers.authorization !== `Bearer ${bridgeToken}`) {
        send(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Bridge token tidak valid.' } });
        return;
      }

      if (method === 'GET' && url.pathname === '/') {
        send(res, 200, {
          name: 'Kostantinopel API Client Bridge',
          version: '1.0.0',
          usage: 'GET|POST|PATCH|PUT|DELETE /api/<path>?query=...',
          health: 'GET /healthz',
        });
        return;
      }

      if (!url.pathname.startsWith('/api/')) {
        send(res, 404, { error: { code: 'NOT_FOUND', message: 'Endpoint tidak ditemukan.' } });
        return;
      }
      if (!ALLOWED_METHODS.has(method)) {
        send(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: `Method ${method} tidak didukung.` } });
        return;
      }

      const upstreamPath = sanitizeUpstreamPath(url.pathname.slice(4));
      const query = Object.fromEntries(url.searchParams.entries());
      let body;
      if (method === 'POST' || method === 'PATCH' || method === 'PUT') {
        const text = await readBody(req);
        if (text.trim()) {
          try {
            body = JSON.parse(text);
          } catch {
            throw new ApiError('Body harus berupa JSON yang valid', {
              status: 400,
              code: 'INVALID_JSON',
            });
          }
        }
      }

      const raw = await client.request(upstreamPath, { method, query, body });
      if (raw.status === 204) {
        res.writeHead(204);
        res.end();
        return;
      }
      const contentType = raw.headers.get('content-type') || 'application/json; charset=utf-8';
      send(res, raw.status, raw.body, contentType);
    } catch (error) {
      if (error instanceof ApiError) {
        send(res, error.status, {
          error: { code: error.code, message: error.message, details: error.details },
        });
      } else {
        send(res, 500, { error: { code: 'INTERNAL_ERROR', message: error.message } });
      }
    }
  });
}

/** Jalankan bridge dan tunggu hingga siap menerima koneksi. */
export async function startServer(client, options = {}) {
  const port = Number(options.port ?? process.env.PORT ?? 3001);
  const host = options.host || process.env.HOST || '0.0.0.0';
  const bridgeToken = options.bridgeToken ?? process.env.KOSTANTINOPEL_BRIDGE_TOKEN ?? null;

  const server = createBridgeServer(client, { bridgeToken });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });

  console.error(`Kostantinopel API bridge siap di http://${host}:${port}`);
  console.error(`Health check: GET http://127.0.0.1:${port}/healthz`);

  const shutdown = () => server.close(() => process.exit(0));
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return server;
}
