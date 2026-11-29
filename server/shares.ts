import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getLimit, PRO_FEATURE_MESSAGE, type PlanId } from '../shared/plans.ts';
import { AI_LIMITS_CONFIG } from './aiLimits.ts';
import { parsePlanFromData } from './entitlements.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';
import { SAFE_DOC_ID_RE } from './noteVersions.ts';

export const SAFE_SHARE_ID_RE = /^[a-f0-9]{64}$/;
export const SAFE_SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

export const PUBLIC_SHARE_NOT_FOUND_MESSAGE = 'Shared note not found.';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ALLOWED_EXPIRY_DAYS = new Set<number>(AI_LIMITS_CONFIG.shares.allowedExpiryDays);

export type ShareExpiryDays = 7 | 30 | 90 | null;
export type ShareStatus = 'active' | 'expired' | 'revoked';

export interface ShareNoteRecord {
  id: string;
  ownerId: string;
  title: string;
  content: string;
}

export interface ShareSnapshotRecord {
  id: string; // SHA-256 hex digest of the raw 128-bit token
  ownerUid: string;
  docId: string;
  title: string;
  content: string;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
  revoked: boolean;
}

export interface ShareSummary {
  id: string;
  idSuffix: string;
  docId: string;
  title: string;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
  status: ShareStatus;
}

export interface PublicSharePayload {
  title: string;
  content: string;
}

export class ShareValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ShareValidationError';
  }
}

export class ShareProRequiredError extends Error {
  status = 403;
  code = 'PRO_FEATURE_REQUIRED' as const;
  plan: PlanId;
  limit: number;

  constructor(plan: PlanId, limit: number) {
    super(PRO_FEATURE_MESSAGE);
    this.name = 'ShareProRequiredError';
    this.plan = plan;
    this.limit = limit;
  }
}

export class ShareNoteNotFoundError extends Error {
  status = 404;
  constructor(message = 'Note not found.') {
    super(message);
    this.name = 'ShareNoteNotFoundError';
  }
}

export class ShareNotFoundError extends Error {
  status = 404;
  constructor(message = 'Share link not found.') {
    super(message);
    this.name = 'ShareNotFoundError';
  }
}

export class ShareStateConflictError extends Error {
  status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'ShareStateConflictError';
  }
}

export class ShareLimitReachedError extends Error {
  status = 409;
  code = 'SHARE_LIMIT_REACHED' as const;
  plan: PlanId;
  limit: number;
  activeCount: number;

  constructor(params: { plan: PlanId; limit: number; activeCount: number }) {
    super(
      `Share link limit reached (${params.activeCount}/${params.limit} active links). Revoke an existing link to create a new one.`
    );
    this.name = 'ShareLimitReachedError';
    this.plan = params.plan;
    this.limit = params.limit;
    this.activeCount = params.activeCount;
  }
}

export class PublicShareNotFoundError extends Error {
  status = 404;
  constructor() {
    super(PUBLIC_SHARE_NOT_FOUND_MESSAGE);
    this.name = 'PublicShareNotFoundError';
  }
}

/**
 * Global kill switch for public share links.
 * Defaults to OFF whenever SHARES_ENABLED is unset or anything other than "true" / "1".
 */
export function isSharesEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.SHARES_ENABLED || '').trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

/**
 * Generates a 128-bit cryptographically random base64url token (22 chars).
 * Only returned once on creation and never stored in Firestore.
 */
export function generateShareToken(): string {
  return crypto.randomBytes(16).toString('base64url');
}

/**
 * Computes the SHA-256 hex digest of a share token, used as the Firestore doc id in `shares/{hash}`.
 */
export function hashShareToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Redacts `/s/<token>` and `/api/public/shares/<token>` segments so tokens are never logged.
 */
export function redactShareTokens(input: string): string {
  return input
    .replace(/(\/api\/public\/shares\/)([^/?#\s]+)/gi, '$1[REDACTED]')
    .replace(/(\/s\/)([^/?#\s]+)/gi, '$1[REDACTED]');
}

export function sanitizeErrorForLogs(err: unknown): { name: string; message: string } {
  if (err instanceof Error) {
    return {
      name: err.name || 'Error',
      message: redactShareTokens(err.message || 'Unknown error').slice(0, 300),
    };
  }
  return {
    name: 'Error',
    message: redactShareTokens(String(err)).slice(0, 300),
  };
}

// --- Per-user token bucket rate limiter for authenticated share mutations ---

interface ShareBucketEntry {
  tokens: number;
  lastRefillMs: number;
}

const shareRateBuckets = new Map<string, ShareBucketEntry>();
let lastShareBucketPruneMs = 0;

function pruneShareBuckets(nowMs: number): void {
  const { pruneIntervalMs, pruneMapThreshold, staleEntryMs } = AI_LIMITS_CONFIG.rateLimit;
  if (nowMs - lastShareBucketPruneMs < pruneIntervalMs && shareRateBuckets.size < pruneMapThreshold) {
    return;
  }
  lastShareBucketPruneMs = nowMs;
  for (const [uid, entry] of shareRateBuckets.entries()) {
    if (nowMs - entry.lastRefillMs > staleEntryMs) {
      shareRateBuckets.delete(uid);
    }
  }
}

export function consumeShareRateToken(
  uid: string,
  perMinuteLimit = AI_LIMITS_CONFIG.shares.perMinuteLimit,
  nowMs = Date.now()
): { allowed: boolean; retryAfterSeconds: number } {
  pruneShareBuckets(nowMs);

  const capacity = Math.max(1, perMinuteLimit);
  const refillPerMs = capacity / AI_LIMITS_CONFIG.rateLimit.windowMs;
  const existing = shareRateBuckets.get(uid);

  let tokens = capacity;
  if (existing) {
    const elapsedMs = Math.max(0, nowMs - existing.lastRefillMs);
    tokens = Math.min(capacity, existing.tokens + elapsedMs * refillPerMs);
  }

  if (tokens < 1) {
    const waitMs = Math.ceil((1 - tokens) / refillPerMs);
    shareRateBuckets.set(uid, { tokens, lastRefillMs: nowMs });
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    };
  }

  shareRateBuckets.set(uid, { tokens: tokens - 1, lastRefillMs: nowMs });
  return { allowed: true, retryAfterSeconds: 0 };
}

export function resetShareRateBucketsForTesting(): void {
  shareRateBuckets.clear();
  lastShareBucketPruneMs = 0;
}

/**
 * Strictly validates POST /api/shares body: `{ docId, expiryDays? }`.
 * Client never submits note title or content; the server reads the note from Firestore.
 */
export function parseCreateShareBody(raw: unknown): {
  docId: string;
  expiryDays: ShareExpiryDays;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ShareValidationError('Request body must be a JSON object with { docId, expiryDays? }.');
  }

  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== 'docId' && key !== 'expiryDays') {
      throw new ShareValidationError(
        `Unexpected field "${key}". Only "docId" and optional "expiryDays" are allowed.`
      );
    }
  }

  if (typeof obj.docId !== 'string' || !SAFE_DOC_ID_RE.test(obj.docId.trim())) {
    throw new ShareValidationError('Invalid note identifier.');
  }
  const docId = obj.docId.trim();

  let expiryDays: ShareExpiryDays = null;
  if (obj.expiryDays !== undefined && obj.expiryDays !== null) {
    if (typeof obj.expiryDays !== 'number' || !ALLOWED_EXPIRY_DAYS.has(obj.expiryDays)) {
      throw new ShareValidationError('expiryDays must be null (never) or one of: 7, 30, 90.');
    }
    expiryDays = obj.expiryDays as 7 | 30 | 90;
  }

  return { docId, expiryDays };
}

export function computeShareStatus(rec: ShareSnapshotRecord, nowMs: number): ShareStatus {
  if (rec.revoked) return 'revoked';
  if (rec.expiresAtMs !== null && rec.expiresAtMs <= nowMs) return 'expired';
  return 'active';
}

function toShareSummary(rec: ShareSnapshotRecord, nowMs: number): ShareSummary {
  return {
    id: rec.id,
    idSuffix: rec.id.slice(-6),
    docId: rec.docId,
    title: rec.title,
    createdAtMs: rec.createdAtMs,
    updatedAtMs: rec.updatedAtMs,
    expiresAtMs: rec.expiresAtMs,
    status: computeShareStatus(rec, nowMs),
  };
}

function parseTimestampMs(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (raw instanceof Timestamp) return raw.toMillis();
  if (raw && typeof (raw as { toMillis?: () => number }).toMillis === 'function') {
    return (raw as { toMillis: () => number }).toMillis();
  }
  return fallback;
}

function parseNullableTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const parsed = parseTimestampMs(raw, 0);
  return parsed > 0 ? parsed : null;
}

function parseShareDoc(id: string, data: Record<string, unknown>): ShareSnapshotRecord {
  const createdAtMs = parseTimestampMs(data.createdAtMs ?? data.createdAt, 0);
  const updatedAtMs = parseTimestampMs(data.updatedAtMs ?? data.updatedAt, createdAtMs);
  const expiresAtMs = parseNullableTimestampMs(data.expiresAtMs ?? data.expiresAt);
  return {
    id,
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : '',
    docId: typeof data.docId === 'string' ? data.docId : '',
    title:
      typeof data.title === 'string' && data.title.trim().length > 0
        ? data.title.slice(0, AI_LIMITS_CONFIG.shares.maxTitleChars)
        : 'Untitled Note',
    content:
      typeof data.content === 'string'
        ? data.content.slice(0, AI_LIMITS_CONFIG.shares.maxContentChars)
        : '',
    createdAtMs,
    updatedAtMs,
    expiresAtMs,
    revoked: data.revoked === true,
  };
}

function sortSharesDesc(shares: ShareSnapshotRecord[]): ShareSnapshotRecord[] {
  return [...shares].sort((a, b) => {
    if (a.createdAtMs !== b.createdAtMs) return b.createdAtMs - a.createdAtMs;
    return b.id.localeCompare(a.id);
  });
}

// --- Storage Adapter Abstraction (Firestore Admin SDK in prod, In-Memory Mutex in tests) ---

export interface ShareTransactionContext {
  getPlan(uid: string): Promise<PlanId>;
  getNote(uid: string, docId: string): Promise<ShareNoteRecord | null>;
  getShareByHash(hash: string): Promise<ShareSnapshotRecord | null>;
  listSharesByOwner(uid: string): Promise<ShareSnapshotRecord[]>;
  createShare(record: ShareSnapshotRecord): void;
  updateShareSnapshot(
    hash: string,
    patch: { title: string; content: string; updatedAtMs: number }
  ): void;
  revokeShare(hash: string, updatedAtMs: number): void;
}

export interface ShareStoreAdapter {
  runTransaction<T>(fn: (tx: ShareTransactionContext) => Promise<T>): Promise<T>;
  getPlan(uid: string): Promise<PlanId>;
  getShareByHash(hash: string): Promise<ShareSnapshotRecord | null>;
  listSharesByOwner(uid: string): Promise<ShareSnapshotRecord[]>;
  revokeAndDeleteSharesForNote(uid: string, docId: string): Promise<number>;
}

export function createFirestoreShareStore(): ShareStoreAdapter {
  const db = getAdminFirestore();

  return {
    async runTransaction<T>(fn: (tx: ShareTransactionContext) => Promise<T>): Promise<T> {
      return db.runTransaction(async (fsTx) => {
        const ctx: ShareTransactionContext = {
          async getPlan(uid: string): Promise<PlanId> {
            const snap = await fsTx.get(db.collection('entitlements').doc(uid));
            return parsePlanFromData(snap.exists ? snap.data() : undefined);
          },
          async getNote(uid: string, docId: string): Promise<ShareNoteRecord | null> {
            const snap = await fsTx.get(
              db.collection('users').doc(uid).collection('documents').doc(docId)
            );
            if (!snap.exists) return null;
            const d = snap.data() || {};
            return {
              id: snap.id,
              ownerId: typeof d.ownerId === 'string' ? d.ownerId : '',
              title: typeof d.title === 'string' ? d.title : 'Untitled Note',
              content: typeof d.content === 'string' ? d.content : '',
            };
          },
          async getShareByHash(hash: string): Promise<ShareSnapshotRecord | null> {
            const snap = await fsTx.get(db.collection('shares').doc(hash));
            if (!snap.exists) return null;
            return parseShareDoc(snap.id, snap.data() || {});
          },
          async listSharesByOwner(uid: string): Promise<ShareSnapshotRecord[]> {
            // Single-field index on ownerUid only (no composite index required).
            const q = db.collection('shares').where('ownerUid', '==', uid);
            const snap = await fsTx.get(q);
            return sortSharesDesc(snap.docs.map((d) => parseShareDoc(d.id, d.data() || {})));
          },
          createShare(record: ShareSnapshotRecord): void {
            const ref = db.collection('shares').doc(record.id);
            fsTx.create(ref, {
              ownerUid: record.ownerUid,
              docId: record.docId,
              title: record.title,
              content: record.content,
              createdAtMs: record.createdAtMs,
              updatedAtMs: record.updatedAtMs,
              createdAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
              expiresAtMs: record.expiresAtMs,
              expiresAt:
                record.expiresAtMs !== null ? Timestamp.fromMillis(record.expiresAtMs) : null,
              revoked: false,
            });
          },
          updateShareSnapshot(
            hash: string,
            patch: { title: string; content: string; updatedAtMs: number }
          ): void {
            const ref = db.collection('shares').doc(hash);
            fsTx.update(ref, {
              title: patch.title,
              content: patch.content,
              updatedAtMs: patch.updatedAtMs,
              updatedAt: FieldValue.serverTimestamp(),
            });
          },
          revokeShare(hash: string, updatedAtMs: number): void {
            const ref = db.collection('shares').doc(hash);
            fsTx.update(ref, {
              revoked: true,
              updatedAtMs,
              updatedAt: FieldValue.serverTimestamp(),
            });
          },
        };
        return fn(ctx);
      });
    },

    async getPlan(uid: string): Promise<PlanId> {
      const snap = await db.collection('entitlements').doc(uid).get();
      return parsePlanFromData(snap.exists ? snap.data() : undefined);
    },

    async getShareByHash(hash: string): Promise<ShareSnapshotRecord | null> {
      const snap = await db.collection('shares').doc(hash).get();
      if (!snap.exists) return null;
      return parseShareDoc(snap.id, snap.data() || {});
    },

    async listSharesByOwner(uid: string): Promise<ShareSnapshotRecord[]> {
      const snap = await db.collection('shares').where('ownerUid', '==', uid).get();
      return sortSharesDesc(snap.docs.map((d) => parseShareDoc(d.id, d.data() || {})));
    },

    async revokeAndDeleteSharesForNote(uid: string, docId: string): Promise<number> {
      // Uses only the automatic single-field index on ownerUid.
      const snap = await db.collection('shares').where('ownerUid', '==', uid).get();
      const matching = snap.docs.filter((d) => d.data()?.docId === docId);
      if (matching.length === 0) return 0;

      const batchSize = AI_LIMITS_CONFIG.shares.deleteBatchSize;
      let removed = 0;

      // Mark revoked first, then delete in batches so any concurrent public read fails immediately.
      for (let i = 0; i < matching.length; i += batchSize) {
        const chunk = matching.slice(i, i + batchSize);
        const revokeBatch = db.batch();
        for (const docSnap of chunk) {
          revokeBatch.update(docSnap.ref, {
            revoked: true,
            updatedAtMs: Date.now(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        await revokeBatch.commit();

        const deleteBatch = db.batch();
        for (const docSnap of chunk) {
          deleteBatch.delete(docSnap.ref);
        }
        await deleteBatch.commit();
        removed += chunk.length;
      }

      return removed;
    },
  };
}

// --- Core Transactional Share Operations ---

export interface CreateShareResult {
  share: ShareSummary;
  url: string;
  token: string;
  activeCount: number;
  limit: number;
  plan: PlanId;
}

export interface ListSharesResult {
  plan: PlanId;
  limit: number;
  activeCount: number;
  shares: ShareSummary[];
}

export interface RefreshShareResult {
  share: ShareSummary;
  plan: PlanId;
  limit: number;
}

export interface RevokeShareResult {
  share: ShareSummary;
  activeCount: number;
  limit: number;
  plan: PlanId;
}

/**
 * Atomically enforces plan entitlements (`getLimit(plan, 'shareLinks')`) and creates a snapshot
 * in `shares/{sha256(token)}` inside ONE transaction. Returns the raw URL/token ONCE.
 */
export async function createShareLink(
  store: ShareStoreAdapter,
  params: {
    uid: string;
    docId: string;
    expiryDays: ShareExpiryDays;
    nowMs?: number;
    tokenGenerator?: () => string;
  }
): Promise<CreateShareResult> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new ShareValidationError('Invalid note identifier.');
  }

  const nowMs = params.nowMs ?? Date.now();
  const makeToken = params.tokenGenerator ?? generateShareToken;

  return store.runTransaction(async (tx) => {
    const [plan, note, existingShares] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getNote(params.uid, params.docId),
      tx.listSharesByOwner(params.uid),
    ]);

    const limit = getLimit(plan, 'shareLinks');
    if (limit <= 0) {
      throw new ShareProRequiredError(plan, limit);
    }

    if (!note || note.ownerId !== params.uid) {
      throw new ShareNoteNotFoundError();
    }

    const activeCount = existingShares.filter(
      (s) => computeShareStatus(s, nowMs) === 'active'
    ).length;

    if (activeCount >= limit) {
      throw new ShareLimitReachedError({ plan, limit, activeCount });
    }

    const token = makeToken();
    const hash = hashShareToken(token);
    const expiresAtMs =
      params.expiryDays !== null ? nowMs + params.expiryDays * MS_PER_DAY : null;

    const record: ShareSnapshotRecord = {
      id: hash,
      ownerUid: params.uid,
      docId: note.id,
      title: note.title.slice(0, AI_LIMITS_CONFIG.shares.maxTitleChars) || 'Untitled Note',
      content: note.content.slice(0, AI_LIMITS_CONFIG.shares.maxContentChars),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      expiresAtMs,
      revoked: false,
    };

    tx.createShare(record);

    return {
      share: toShareSummary(record, nowMs),
      url: `/s/${token}`,
      token,
      activeCount: activeCount + 1,
      limit,
      plan,
    };
  });
}

/**
 * Lists the caller's own share links (never returns tokens or full note contents).
 */
export async function listUserShares(
  store: ShareStoreAdapter,
  params: { uid: string; docId?: string; nowMs?: number }
): Promise<ListSharesResult> {
  if (params.docId !== undefined && !SAFE_DOC_ID_RE.test(params.docId)) {
    throw new ShareValidationError('Invalid note identifier.');
  }

  const nowMs = params.nowMs ?? Date.now();
  const [plan, allShares] = await Promise.all([
    store.getPlan(params.uid),
    store.listSharesByOwner(params.uid),
  ]);

  const limit = getLimit(plan, 'shareLinks');
  const activeCount = allShares.filter((s) => computeShareStatus(s, nowMs) === 'active').length;
  const filtered = params.docId ? allShares.filter((s) => s.docId === params.docId) : allShares;

  return {
    plan,
    limit,
    activeCount,
    shares: filtered.map((s) => toShareSummary(s, nowMs)),
  };
}

/**
 * Owner-only snapshot refresh: re-reads the current note from Firestore and overwrites the
 * shared snapshot's title and content inside a transaction.
 */
export async function refreshShareLink(
  store: ShareStoreAdapter,
  params: { uid: string; shareId: string; nowMs?: number }
): Promise<RefreshShareResult> {
  if (!SAFE_SHARE_ID_RE.test(params.shareId)) {
    throw new ShareValidationError('Invalid share identifier.');
  }

  const nowMs = params.nowMs ?? Date.now();

  return store.runTransaction(async (tx) => {
    const [plan, share] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getShareByHash(params.shareId),
    ]);

    if (!share || share.ownerUid !== params.uid) {
      throw new ShareNotFoundError();
    }

    const status = computeShareStatus(share, nowMs);
    if (status !== 'active') {
      throw new ShareStateConflictError(
        status === 'revoked'
          ? 'Cannot update a revoked share link.'
          : 'Cannot update an expired share link.'
      );
    }

    const note = await tx.getNote(params.uid, share.docId);
    if (!note || note.ownerId !== params.uid) {
      throw new ShareNoteNotFoundError('Original note no longer exists.');
    }

    const nextTitle =
      note.title.slice(0, AI_LIMITS_CONFIG.shares.maxTitleChars) || 'Untitled Note';
    const nextContent = note.content.slice(0, AI_LIMITS_CONFIG.shares.maxContentChars);

    tx.updateShareSnapshot(share.id, {
      title: nextTitle,
      content: nextContent,
      updatedAtMs: nowMs,
    });

    const updated: ShareSnapshotRecord = {
      ...share,
      title: nextTitle,
      content: nextContent,
      updatedAtMs: nowMs,
    };

    return {
      share: toShareSummary(updated, nowMs),
      plan,
      limit: getLimit(plan, 'shareLinks'),
    };
  });
}

/**
 * Owner-only immediate revocation. Never modifies or deletes the underlying note.
 */
export async function revokeShareLink(
  store: ShareStoreAdapter,
  params: { uid: string; shareId: string; nowMs?: number }
): Promise<RevokeShareResult> {
  if (!SAFE_SHARE_ID_RE.test(params.shareId)) {
    throw new ShareValidationError('Invalid share identifier.');
  }

  const nowMs = params.nowMs ?? Date.now();

  return store.runTransaction(async (tx) => {
    const [plan, share, allShares] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getShareByHash(params.shareId),
      tx.listSharesByOwner(params.uid),
    ]);

    if (!share || share.ownerUid !== params.uid) {
      throw new ShareNotFoundError();
    }

    const updated: ShareSnapshotRecord = {
      ...share,
      revoked: true,
      updatedAtMs: nowMs,
    };

    if (!share.revoked) {
      tx.revokeShare(share.id, nowMs);
    }

    const remainingActive = allShares.filter((s) => {
      if (s.id === share.id) return false;
      return computeShareStatus(s, nowMs) === 'active';
    }).length;

    return {
      share: toShareSummary(updated, nowMs),
      activeCount: remainingActive,
      limit: getLimit(plan, 'shareLinks'),
      plan,
    };
  });
}

/**
 * Public unauthenticated lookup by raw token.
 * Invalid, unknown, revoked, expired, and kill-switched requests ALL throw the exact same
 * generic PublicShareNotFoundError (HTTP 404) with no distinguishing signal.
 * On success, returns strictly `{ title, content }` with zero owner metadata.
 */
export async function getPublicShareByToken(
  store: ShareStoreAdapter,
  params: { token: string; sharesEnabled: boolean; nowMs?: number }
): Promise<PublicSharePayload> {
  if (!params.sharesEnabled) {
    throw new PublicShareNotFoundError();
  }

  const trimmed = (params.token || '').trim();
  if (!SAFE_SHARE_TOKEN_RE.test(trimmed)) {
    throw new PublicShareNotFoundError();
  }

  const hash = hashShareToken(trimmed);
  const share = await store.getShareByHash(hash);
  if (!share) {
    throw new PublicShareNotFoundError();
  }

  const nowMs = params.nowMs ?? Date.now();
  if (computeShareStatus(share, nowMs) !== 'active') {
    throw new PublicShareNotFoundError();
  }

  return {
    title: share.title,
    content: share.content,
  };
}

export async function revokeAndDeleteSharesForNote(
  store: ShareStoreAdapter,
  params: { uid: string; docId: string }
): Promise<number> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new ShareValidationError('Invalid note identifier.');
  }
  return store.revokeAndDeleteSharesForNote(params.uid, params.docId);
}

// --- In-Memory Transactional Adapter for Unit Testing (no emulator required) ---

export interface InMemoryShareStore extends ShareStoreAdapter {
  setPlan(uid: string, plan: PlanId): void;
  setNote(uid: string, note: ShareNoteRecord): void;
  deleteNote(uid: string, docId: string): void;
  getRawShare(hash: string): ShareSnapshotRecord | null;
  getAllRawShares(): ShareSnapshotRecord[];
}

export function createInMemoryShareStore(options?: { yieldDelayMs?: number }): InMemoryShareStore {
  const plans = new Map<string, PlanId>();
  const notes = new Map<string, ShareNoteRecord>();
  const shares = new Map<string, ShareSnapshotRecord>();
  const yieldDelayMs = options?.yieldDelayMs ?? 0;

  let txTail: Promise<void> = Promise.resolve();
  const noteKey = (uid: string, docId: string) => `${uid}/${docId}`;

  const maybeYield = async () => {
    if (yieldDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, yieldDelayMs));
    } else {
      await Promise.resolve();
    }
  };

  return {
    setPlan(uid: string, plan: PlanId) {
      plans.set(uid, plan);
    },
    setNote(uid: string, note: ShareNoteRecord) {
      notes.set(noteKey(uid, note.id), { ...note });
    },
    deleteNote(uid: string, docId: string) {
      notes.delete(noteKey(uid, docId));
    },
    getRawShare(hash: string): ShareSnapshotRecord | null {
      const found = shares.get(hash);
      return found ? { ...found } : null;
    },
    getAllRawShares(): ShareSnapshotRecord[] {
      return sortSharesDesc(Array.from(shares.values()).map((s) => ({ ...s })));
    },

    async runTransaction<T>(fn: (tx: ShareTransactionContext) => Promise<T>): Promise<T> {
      const prev = txTail;
      let release!: () => void;
      txTail = new Promise<void>((resolve) => {
        release = resolve;
      });

      await prev;
      try {
        const pendingCreates: ShareSnapshotRecord[] = [];
        const pendingUpdates: Array<{
          hash: string;
          patch: { title: string; content: string; updatedAtMs: number };
        }> = [];
        const pendingRevokes: Array<{ hash: string; updatedAtMs: number }> = [];

        const ctx: ShareTransactionContext = {
          async getPlan(uid: string): Promise<PlanId> {
            await maybeYield();
            return plans.get(uid) ?? 'free';
          },
          async getNote(uid: string, docId: string): Promise<ShareNoteRecord | null> {
            await maybeYield();
            const found = notes.get(noteKey(uid, docId));
            return found ? { ...found } : null;
          },
          async getShareByHash(hash: string): Promise<ShareSnapshotRecord | null> {
            await maybeYield();
            const found = shares.get(hash);
            return found ? { ...found } : null;
          },
          async listSharesByOwner(uid: string): Promise<ShareSnapshotRecord[]> {
            await maybeYield();
            return sortSharesDesc(
              Array.from(shares.values())
                .filter((s) => s.ownerUid === uid)
                .map((s) => ({ ...s }))
            );
          },
          createShare(record: ShareSnapshotRecord): void {
            pendingCreates.push({ ...record });
          },
          updateShareSnapshot(
            hash: string,
            patch: { title: string; content: string; updatedAtMs: number }
          ): void {
            pendingUpdates.push({ hash, patch: { ...patch } });
          },
          revokeShare(hash: string, updatedAtMs: number): void {
            pendingRevokes.push({ hash, updatedAtMs });
          },
        };

        const result = await fn(ctx);

        for (const rec of pendingCreates) {
          shares.set(rec.id, rec);
        }
        for (const upd of pendingUpdates) {
          const existing = shares.get(upd.hash);
          if (existing) {
            shares.set(upd.hash, {
              ...existing,
              title: upd.patch.title,
              content: upd.patch.content,
              updatedAtMs: upd.patch.updatedAtMs,
            });
          }
        }
        for (const rev of pendingRevokes) {
          const existing = shares.get(rev.hash);
          if (existing) {
            shares.set(rev.hash, {
              ...existing,
              revoked: true,
              updatedAtMs: rev.updatedAtMs,
            });
          }
        }

        return result;
      } finally {
        release();
      }
    },

    async getPlan(uid: string): Promise<PlanId> {
      return plans.get(uid) ?? 'free';
    },

    async getShareByHash(hash: string): Promise<ShareSnapshotRecord | null> {
      const found = shares.get(hash);
      return found ? { ...found } : null;
    },

    async listSharesByOwner(uid: string): Promise<ShareSnapshotRecord[]> {
      return sortSharesDesc(
        Array.from(shares.values())
          .filter((s) => s.ownerUid === uid)
          .map((s) => ({ ...s }))
      );
    },

    async revokeAndDeleteSharesForNote(uid: string, docId: string): Promise<number> {
      let removed = 0;
      for (const [hash, rec] of shares.entries()) {
        if (rec.ownerUid === uid && rec.docId === docId) {
          rec.revoked = true;
          shares.delete(hash);
          removed += 1;
        }
      }
      return removed;
    },
  };
}
