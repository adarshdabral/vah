import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const publicRoot = resolve(fileURLToPath(new URL('./public/', import.meta.url)));
const port = Number(process.env.FRONTEND_PORT ?? 5500);
const host = process.env.FRONTEND_HOST ?? '127.0.0.1';
const backendUrl = process.env.BACKEND_URL ?? 'http://127.0.0.1:4000';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function resolvePublicFile(pathname) {
  const requested = pathname === '/' ? '/index.html' : pathname;
  const filePath = resolve(publicRoot, `.${requested}`);

  if (filePath !== publicRoot && !filePath.startsWith(publicRoot + sep)) {
    return null;
  }

  return filePath;
}

function proxyHeaders(headers) {
  const forwarded = {};
  for (const name of [
    'content-type',
    'cache-control',
    'x-request-id',
    'x-conversation-id',
    'x-accel-buffering'
  ]) {
    const value = headers.get(name);
    if (value) forwarded[name] = value;
  }
  return forwarded;
}

async function proxyApi(req, res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
    const headers = {};
    const contentType = req.headers['content-type'];
    if (contentType) headers['content-type'] = contentType;

    const upstream = await fetch(new URL(req.url ?? '/api', backendUrl), {
      method: req.method,
      headers,
      body,
      signal: controller.signal
    });

    if (res.writableEnded || res.destroyed) return;
    res.writeHead(upstream.status, proxyHeaders(upstream.headers));

    if (!upstream.body) {
      res.end();
      return;
    }

    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.destroyed && !res.writableEnded) res.write(Buffer.from(value));
    }
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    }
    if (!res.writableEnded) {
      res.end(JSON.stringify({
        error: {
          code: 'PROXY_ERROR',
          message: 'Could not reach the backend service'
        }
      }));
    }
    process.stderr.write(`${JSON.stringify({
      ts: new Date().toISOString(),
      level: 'error',
      service: 'frontend',
      error: String(error)
    })}\n`);
  } finally {
    res.off('close', onClose);
    if (!res.writableEnded) res.end();
  }
}

const server = createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`).pathname);
  } catch {
    res.writeHead(400).end('Bad request');
    return;
  }

  if (pathname === '/health' || pathname === '/api' || pathname.startsWith('/api/')) {
    await proxyApi(req, res);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }

  const filePath = resolvePublicFile(pathname);
  if (!filePath) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  try {
    const body = await readFile(filePath);
    res.writeHead(200, {
      'Content-Type': contentTypes[extname(filePath)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    const code = error?.code;
    const status = code === 'ENOENT' || code === 'EISDIR' ? 404 : 500;
    res.writeHead(status).end(status === 404 ? 'Not found' : 'Internal server error');
    if (status === 500) {
      process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'error', error: String(error) })}\n`);
    }
  }
});

server.listen(port, host, () => {
  process.stdout.write(`${JSON.stringify({
    ts: new Date().toISOString(),
    service: 'frontend',
    url: `http://${host}:${port}`,
    backendUrl
  })}\n`);
});
