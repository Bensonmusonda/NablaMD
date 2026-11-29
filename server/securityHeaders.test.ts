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
