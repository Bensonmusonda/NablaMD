import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_TS_PATH = path.resolve(__dirname, '..', 'server.ts');

test('server.ts configures strict-origin-when-cross-origin Referrer-Policy and disables upgradeInsecureRequests in report-only CSP', () => {
  const source = fs.readFileSync(SERVER_TS_PATH, 'utf8');
  assert.match(
    source,
    /referrerPolicy:\s*\{\s*policy:\s*['"]strict-origin-when-cross-origin['"]\s*\}/,
    'server.ts must configure Helmet referrerPolicy as strict-origin-when-cross-origin'
  );
  assert.match(
    source,
    /upgradeInsecureRequests:\s*null/,
    'server.ts must set upgradeInsecureRequests: null in report-only CSP directives'
  );
});

test('Helmet middleware emits Referrer-Policy: strict-origin-when-cross-origin and omits upgrade-insecure-requests from report-only CSP', async () => {
  const app = express();
  app.use(
    helmet({
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginEmbedderPolicy: false,
      frameguard: false,
      contentSecurityPolicy: {
        reportOnly: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          fontSrc: ["'self'"],
          imgSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'self'"],
          workerSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'self'"],
          upgradeInsecureRequests: null,
        },
      },
    })
  );
  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');

    const cspReportOnly = response.headers.get('content-security-policy-report-only') || '';
    assert(cspReportOnly.includes("default-src 'self'"), 'Expected report-only CSP header');
    assert(
      !cspReportOnly.includes('upgrade-insecure-requests'),
      'Report-only CSP must not emit ignored upgrade-insecure-requests directive'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('server.ts overrides Referrer-Policy to no-referrer and sets no-store + noindex on /s/* and /api/public/shares/*', async () => {
  const source = fs.readFileSync(SERVER_TS_PATH, 'utf8');
  assert.match(
    source,
    /req\.path\.startsWith\(['"]\/s\/['"]\)/,
    'server.ts must match /s/* paths for privacy header override'
  );
  assert.match(
    source,
    /req\.path\.startsWith\(['"]\/api\/public\/shares['"]\)/,
    'server.ts must match /api/public/shares* paths for privacy header override'
  );
  assert.match(source, /setHeader\(['"]Referrer-Policy['"],\s*['"]no-referrer['"]\)/);
  assert.match(source, /setHeader\(['"]Cache-Control['"],\s*['"]no-store['"]\)/);
  assert.match(source, /setHeader\(['"]X-Robots-Tag['"],\s*['"]noindex, nofollow['"]\)/);

  const app = express();
  app.use(
    helmet({
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );
  app.use((req, res, next) => {
    if (
      req.path === '/s' ||
      req.path.startsWith('/s/') ||
      req.path.startsWith('/api/public/shares')
    ) {
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    }
    next();
  });

  app.get('/', (_req, res) => res.send('app'));
  app.get('/s/:token', (_req, res) => res.send('shared page'));
  app.get('/api/public/shares/:token', (_req, res) => res.status(404).json({ error: 'Shared note not found.' }));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert(address && typeof address === 'object');

  try {
    const rootRes = await fetch(`http://127.0.0.1:${address.port}/`);
    assert.equal(rootRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(rootRes.headers.get('x-robots-tag'), null);

    const sharePageRes = await fetch(`http://127.0.0.1:${address.port}/s/secretToken1234567890`);
    assert.equal(sharePageRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(sharePageRes.headers.get('cache-control'), 'no-store');
    assert.equal(sharePageRes.headers.get('x-robots-tag'), 'noindex, nofollow');

    const shareApiRes = await fetch(
      `http://127.0.0.1:${address.port}/api/public/shares/secretToken1234567890`
    );
    assert.equal(shareApiRes.status, 404);
    assert.equal(shareApiRes.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(shareApiRes.headers.get('cache-control'), 'no-store');
    assert.equal(shareApiRes.headers.get('x-robots-tag'), 'noindex, nofollow');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
