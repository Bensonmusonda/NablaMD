import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { PRO_FEATURE_MESSAGE } from '../shared/plans.ts';
import {
  consumeShareRateToken,
  createInMemoryShareStore,
  createShareLink,
  generateShareToken,
  getPublicShareByToken,
  hashShareToken,
  isSharesEnabled,
  listUserShares,
  parseCreateShareBody,
  PUBLIC_SHARE_NOT_FOUND_MESSAGE,
  PublicShareNotFoundError,
  redactShareTokens,
  refreshShareLink,
  resetShareRateBucketsForTesting,
  revokeAndDeleteSharesForNote,
  revokeShareLink,
  sanitizeErrorForLogs,
  ShareLimitReachedError,
  ShareNotFoundError,
  ShareNoteNotFoundError,
  ShareProRequiredError,
  ShareStateConflictError,
  ShareValidationError,
} from './shares.ts';

function seedUserNote(
  store: ReturnType<typeof createInMemoryShareStore>,
  uid: string,
  docId: string,
  title = 'Maxwell Equations',
  content = '# Maxwell\n$$\\nabla \\cdot E = \\frac{\\rho}{\\varepsilon_0}$$'
) {
  store.setNote(uid, { id: docId, ownerId: uid, title, content });
}

test('kill switch SHARES_ENABLED defaults to OFF when unset and enables only for true/1', () => {
  assert.equal(isSharesEnabled({}), false);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: '' }), false);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: 'false' }), false);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: '0' }), false);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: 'yes' }), false);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: 'true' }), true);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: 'TRUE' }), true);
  assert.equal(isSharesEnabled({ SHARES_ENABLED: '1' }), true);
});

test('token has 128-bit entropy (base64url) and only SHA-256 hash is stored or listed', async () => {
  const tokens = new Set<string>();
  for (let i = 0; i < 100; i += 1) {
    const tok = generateShareToken();
    assert.match(tok, /^[A-Za-z0-9_-]{22}$/, '128-bit base64url token must be 22 chars');
    assert.equal(Buffer.from(tok, 'base64url').length, 16, 'Decoded token must be 16 bytes (128 bits)');
    tokens.add(tok);
  }
  assert.equal(tokens.size, 100, 'Generated tokens must be unique');

  const store = createInMemoryShareStore();
  store.setPlan('proUser', 'pro');
  seedUserNote(store, 'proUser', 'doc1', 'Linear Algebra', 'Eigenvalues & vectors');

  const created = await createShareLink(store, {
    uid: 'proUser',
    docId: 'doc1',
    expiryDays: 30,
  });

  const expectedHash = hashShareToken(created.token);
  assert.equal(created.share.id, expectedHash);
  assert.equal(created.url, `/s/${created.token}`);

  // Stored document is keyed by hash and contains zero occurrences of the raw token
  const rawStored = store.getRawShare(expectedHash);
  assert.ok(rawStored, 'Share snapshot must exist under SHA-256 hash id');
  assert.equal(store.getRawShare(created.token), null, 'Raw token must never be used as doc id');
  assert.equal(JSON.stringify(rawStored).includes(created.token), false);

  // Listing user shares never returns raw tokens or note body content
  const listed = await listUserShares(store, { uid: 'proUser' });
  assert.equal(listed.shares.length, 1);
  assert.equal(listed.shares[0].id, expectedHash);
  assert.equal(listed.shares[0].idSuffix, expectedHash.slice(-6));
  assert.equal(JSON.stringify(listed).includes(created.token), false);
  assert.equal(JSON.stringify(listed).includes('Eigenvalues'), false);
});

test('plan gating: Free plan (limit 0) is rejected with 403 PRO_FEATURE_MESSAGE; Pro plan allows 20 and rejects 21st', async () => {
  const store = createInMemoryShareStore();
  store.setPlan('freeUser', 'free');
  seedUserNote(store, 'freeUser', 'docFree');

  await assert.rejects(
    () =>
      createShareLink(store, {
        uid: 'freeUser',
        docId: 'docFree',
        expiryDays: null,
      }),
    (err: unknown) => {
      assert.ok(err instanceof ShareProRequiredError);
      assert.equal(err.status, 403);
      assert.equal(err.message, PRO_FEATURE_MESSAGE);
      assert.equal(err.limit, 0);
      return true;
    }
  );
  assert.equal(store.getAllRawShares().length, 0);

  store.setPlan('proUser', 'pro');
  seedUserNote(store, 'proUser', 'docPro');

  for (let i = 0; i < 20; i += 1) {
    const res = await createShareLink(store, {
      uid: 'proUser',
      docId: 'docPro',
      expiryDays: 7,
    });
    assert.equal(res.activeCount, i + 1);
    assert.equal(res.limit, 20);
  }

  await assert.rejects(
    () =>
      createShareLink(store, {
        uid: 'proUser',
        docId: 'docPro',
        expiryDays: 7,
      }),
    (err: unknown) => {
      assert.ok(err instanceof ShareLimitReachedError);
      assert.equal(err.status, 409);
      assert.equal(err.activeCount, 20);
      assert.equal(err.limit, 20);
      return true;
    }
  );
});

test('concurrent creates inside a transaction cannot exceed the Pro limit of 20', async () => {
  const store = createInMemoryShareStore({ yieldDelayMs: 4 });
  store.setPlan('proUser', 'pro');
  seedUserNote(store, 'proUser', 'docRace');

  const attempts = Array.from({ length: 30 }, () =>
    createShareLink(store, {
      uid: 'proUser',
      docId: 'docRace',
      expiryDays: null,
    })
  );

  const settled = await Promise.allSettled(attempts);
  const fulfilled = settled.filter((r) => r.status === 'fulfilled');
  const rejected = settled.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];

  assert.equal(fulfilled.length, 20, 'Exactly 20 concurrent creates should succeed');
  assert.equal(rejected.length, 10, 'Remaining 10 concurrent creates must fail');
  for (const rej of rejected) {
    assert.ok(rej.reason instanceof ShareLimitReachedError);
  }
  assert.equal(store.getAllRawShares().length, 20);
});

test('revoked, expired, unknown, invalid, and kill-switched tokens all produce the identical generic 404', async () => {
  const store = createInMemoryShareStore();
  store.setPlan('proUser', 'pro');
  seedUserNote(store, 'proUser', 'doc1', 'Shared Title', 'Hello world');

  const baseNow = 1_700_000_000_000;
  const activeShare = await createShareLink(store, {
    uid: 'proUser',
    docId: 'doc1',
    expiryDays: null,
    nowMs: baseNow,
  });
  const revokedShare = await createShareLink(store, {
    uid: 'proUser',
    docId: 'doc1',
    expiryDays: null,
    nowMs: baseNow,
  });
  await revokeShareLink(store, {
    uid: 'proUser',
    shareId: revokedShare.share.id,
    nowMs: baseNow + 1000,
  });
  const expiringShare = await createShareLink(store, {
    uid: 'proUser',
    docId: 'doc1',
    expiryDays: 7,
    nowMs: baseNow,
  });

  const captureError = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      assert.fail('Expected PublicShareNotFoundError');
    } catch (err) {
      assert.ok(err instanceof PublicShareNotFoundError);
      return { status: err.status, message: err.message };
    }
  };

  const invalidErr = await captureError(() =>
    getPublicShareByToken(store, { token: 'bad token!!!', sharesEnabled: true, nowMs: baseNow })
  );
  const unknownErr = await captureError(() =>
    getPublicShareByToken(store, {
      token: generateShareToken(),
      sharesEnabled: true,
      nowMs: baseNow,
    })
  );
  const revokedErr = await captureError(() =>
    getPublicShareByToken(store, {
      token: revokedShare.token,
      sharesEnabled: true,
      nowMs: baseNow + 2000,
    })
  );
  const expiredErr = await captureError(() =>
    getPublicShareByToken(store, {
      token: expiringShare.token,
      sharesEnabled: true,
      nowMs: baseNow + 7 * 24 * 60 * 60 * 1000 + 1,
    })
  );
  const killSwitchedErr = await captureError(() =>
    getPublicShareByToken(store, {
      token: activeShare.token,
      sharesEnabled: false,
      nowMs: baseNow + 1000,
    })
  );

  const expected = { status: 404, message: PUBLIC_SHARE_NOT_FOUND_MESSAGE };
  assert.deepEqual(invalidErr, expected);
  assert.deepEqual(unknownErr, expected);
  assert.deepEqual(revokedErr, expected);
  assert.deepEqual(expiredErr, expected);
  assert.deepEqual(killSwitchedErr, expected);
});

test('public response contains strictly { title, content } and zero owner metadata', async () => {
  const store = createInMemoryShareStore();
  store.setPlan('ownerUidSecret', 'pro');
  seedUserNote(store, 'ownerUidSecret', 'secretDocId', 'Quantum Mechanics', '$\\hat{H}\\psi = E\\psi$');

  const created = await createShareLink(store, {
    uid: 'ownerUidSecret',
    docId: 'secretDocId',
    expiryDays: 30,
  });

  const pub = await getPublicShareByToken(store, {
    token: created.token,
    sharesEnabled: true,
  });

  assert.deepEqual(Object.keys(pub).sort(), ['content', 'title']);
  assert.equal(pub.title, 'Quantum Mechanics');
  assert.equal(pub.content, '$\\hat{H}\\psi = E\\psi$');
  assert.equal(JSON.stringify(pub).includes('ownerUidSecret'), false);
  assert.equal(JSON.stringify(pub).includes('secretDocId'), false);
});

test('snapshot is static until owner refreshes; another user cannot refresh or revoke', async () => {
  const store = createInMemoryShareStore();
  store.setPlan('userA', 'pro');
  store.setPlan('userB', 'pro');
  seedUserNote(store, 'userA', 'docA', 'V1 Title', 'Version 1 body');

  const created = await createShareLink(store, {
    uid: 'userA',
    docId: 'docA',
    expiryDays: null,
    nowMs: 1_000_000,
  });

  // Owner edits note later -> shared snapshot must NOT leak the live edit
  seedUserNote(store, 'userA', 'docA', 'V2 Title', 'Private draft v2');
  const beforeRefresh = await getPublicShareByToken(store, {
    token: created.token,
    sharesEnabled: true,
    nowMs: 1_001_000,
  });
  assert.equal(beforeRefresh.title, 'V1 Title');
  assert.equal(beforeRefresh.content, 'Version 1 body');

  // User B cannot create a share for User A's note
  await assert.rejects(
    () =>
      createShareLink(store, {
        uid: 'userB',
        docId: 'docA',
        expiryDays: null,
      }),
    ShareNoteNotFoundError
  );

  // User B cannot refresh or revoke User A's share link
  await assert.rejects(
    () =>
      refreshShareLink(store, {
        uid: 'userB',
        shareId: created.share.id,
        nowMs: 1_002_000,
      }),
    ShareNotFoundError
  );
  await assert.rejects(
    () =>
      revokeShareLink(store, {
        uid: 'userB',
        shareId: created.share.id,
        nowMs: 1_002_000,
      }),
    ShareNotFoundError
  );

  // Owner refreshes -> public snapshot updates
  const refreshed = await refreshShareLink(store, {
    uid: 'userA',
    shareId: created.share.id,
    nowMs: 1_003_000,
  });
  assert.equal(refreshed.share.title, 'V2 Title');

  const afterRefresh = await getPublicShareByToken(store, {
    token: created.token,
    sharesEnabled: true,
    nowMs: 1_004_000,
  });
  assert.equal(afterRefresh.title, 'V2 Title');
  assert.equal(afterRefresh.content, 'Private draft v2');

  // Revoking immediately disables the link, cannot be refreshed afterward, and never touches the note
  const revoked = await revokeShareLink(store, {
    uid: 'userA',
    shareId: created.share.id,
    nowMs: 1_005_000,
  });
  assert.equal(revoked.share.status, 'revoked');
  assert.equal(revoked.activeCount, 0);

  await assert.rejects(
    () =>
      getPublicShareByToken(store, {
        token: created.token,
        sharesEnabled: true,
        nowMs: 1_005_001,
      }),
    PublicShareNotFoundError
  );
  await assert.rejects(
    () =>
      refreshShareLink(store, {
        uid: 'userA',
        shareId: created.share.id,
        nowMs: 1_005_002,
      }),
    ShareStateConflictError
  );

  // Note still exists intact after revoking share link
  const secondLink = await createShareLink(store, {
    uid: 'userA',
    docId: 'docA',
    expiryDays: null,
    nowMs: 1_006_000,
  });
  assert.equal(secondLink.share.title, 'V2 Title');
});

test('deleting a note revokes and deletes all its share links without touching other notes', async () => {
  const store = createInMemoryShareStore();
  store.setPlan('userA', 'pro');
  seedUserNote(store, 'userA', 'doc1', 'Note 1', 'Body 1');
  seedUserNote(store, 'userA', 'doc2', 'Note 2', 'Body 2');

  const link1a = await createShareLink(store, { uid: 'userA', docId: 'doc1', expiryDays: null });
  const link1b = await createShareLink(store, { uid: 'userA', docId: 'doc1', expiryDays: 30 });
  const link2 = await createShareLink(store, { uid: 'userA', docId: 'doc2', expiryDays: null });

  const removed = await revokeAndDeleteSharesForNote(store, { uid: 'userA', docId: 'doc1' });
  assert.equal(removed, 2);

  await assert.rejects(
    () => getPublicShareByToken(store, { token: link1a.token, sharesEnabled: true }),
    PublicShareNotFoundError
  );
  await assert.rejects(
    () => getPublicShareByToken(store, { token: link1b.token, sharesEnabled: true }),
    PublicShareNotFoundError
  );

  const stillAlive = await getPublicShareByToken(store, {
    token: link2.token,
    sharesEnabled: true,
  });
  assert.equal(stillAlive.title, 'Note 2');
});

test('per-user rate limiter and per-IP rate limiter enforce configured caps', async () => {
  resetShareRateBucketsForTesting();
  const baseNow = 2_000_000;
  for (let i = 0; i < 10; i += 1) {
    const r = consumeShareRateToken('userRate', 10, baseNow);
    assert.equal(r.allowed, true);
  }
  const blocked = consumeShareRateToken('userRate', 10, baseNow);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1);

  // Per-IP rate limiter verification with express-rate-limit
  const app = express();
  const ipLimiter = rateLimit({
    windowMs: 60_000,
    limit: 3,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests' },
  });
  app.get('/api/public/shares/:token', ipLimiter, (_req, res) => {
    res.status(404).json({ error: PUBLIC_SHARE_NOT_FOUND_MESSAGE });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert(addr && typeof addr === 'object');

  try {
    for (let i = 0; i < 3; i += 1) {
      const resp: Response = await fetch(
        `http://127.0.0.1:${addr.port}/api/public/shares/testtoken1234567890`
      );
      assert.equal(resp.status, 404);
    }
    const fourth = await fetch(`http://127.0.0.1:${addr.port}/api/public/shares/testtoken1234567890`);
    assert.equal(fourth.status, 429);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('parseCreateShareBody rejects spoofed content/title and invalid expiryDays', () => {
  assert.deepEqual(parseCreateShareBody({ docId: 'doc_123', expiryDays: 30 }), {
    docId: 'doc_123',
    expiryDays: 30,
  });
  assert.deepEqual(parseCreateShareBody({ docId: 'doc_123' }), {
    docId: 'doc_123',
    expiryDays: null,
  });

  assert.throws(
    () => parseCreateShareBody({ docId: 'doc_123', content: 'spoofed' }),
    ShareValidationError
  );
  assert.throws(
    () => parseCreateShareBody({ docId: 'doc_123', title: 'spoofed' }),
    ShareValidationError
  );
  assert.throws(
    () => parseCreateShareBody({ docId: 'doc_123', expiryDays: 14 }),
    ShareValidationError
  );
  assert.throws(
    () => parseCreateShareBody({ docId: '../evil', expiryDays: 7 }),
    ShareValidationError
  );
});

test('redactShareTokens and sanitizeErrorForLogs scrub share tokens from paths and errors', () => {
  const secretToken = 'AbCdEfGhIjKlMnOpQrStUv';
  assert.equal(
    redactShareTokens(`/s/${secretToken}?foo=bar`),
    '/s/[REDACTED]?foo=bar'
  );
  assert.equal(
    redactShareTokens(`/api/public/shares/${secretToken}`),
    '/api/public/shares/[REDACTED]'
  );

  const sanitized = sanitizeErrorForLogs(
    new Error(`Lookup failed for /api/public/shares/${secretToken} via /s/${secretToken}`)
  );
  assert.equal(sanitized.message.includes(secretToken), false);
  assert.ok(sanitized.message.includes('[REDACTED]'));
});
