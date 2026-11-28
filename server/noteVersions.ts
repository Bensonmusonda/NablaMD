import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { getLimit, PRO_FEATURE_MESSAGE, type PlanId } from '../shared/plans.ts';
import { AI_LIMITS_CONFIG } from './aiLimits.ts';
import { parsePlanFromData } from './entitlements.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';

export const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
export const SAFE_VERSION_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export type ClientVersionReason =
  | 'manual'
  | 'auto'
  | 'ai-replace-note'
  | 'ai-replace-selection';

export type StoredVersionReason = ClientVersionReason | 'pre-restore';

const ALLOWED_CLIENT_REASONS = new Set<ClientVersionReason>([
  'manual',
  'auto',
  'ai-replace-note',
  'ai-replace-selection',
]);

const DEFAULT_REASON_LABELS: Record<StoredVersionReason, string> = {
  manual: 'Saved version',
  auto: 'Auto snapshot',
  'ai-replace-note': 'Before AI replace note',
  'ai-replace-selection': 'Before AI replace selection',
  'pre-restore': 'Before restore',
};

export interface NoteDocumentRecord {
  id: string;
  ownerId: string;
  title: string;
  content: string;
}

export interface NoteVersionRecord {
  id: string;
  ownerId: string;
  docId: string;
  title: string;
  content: string;
  contentHash: string;
  reason: StoredVersionReason;
  label: string;
  pinned: boolean;
  createdAtMs: number;
}

export interface NoteVersionPublic {
  id: string;
  docId: string;
  title: string;
  content: string;
  contentHash: string;
  reason: StoredVersionReason;
  label: string;
  pinned: boolean;
  createdAtMs: number;
}

export class VersionValidationError extends Error {
  status = 400;
  constructor(message: string) {
    super(message);
    this.name = 'VersionValidationError';
  }
}

export class NoteNotFoundError extends Error {
  status = 404;
  constructor(message = 'Note not found.') {
    super(message);
    this.name = 'NoteNotFoundError';
  }
}

export class VersionNotFoundError extends Error {
  status = 404;
  constructor(message = 'Version snapshot not found.') {
    super(message);
    this.name = 'VersionNotFoundError';
  }
}

export class VersionCapReachedError extends Error {
  status = 409;
  code = 'VERSION_CAP_REACHED' as const;
  plan: PlanId;
  limit: number;
  pinnedCount: number;
  upgradeHint: boolean;

  constructor(params: { plan: PlanId; limit: number; pinnedCount: number }) {
    const base = `Version history limit reached (${params.pinnedCount}/${params.limit} pinned snapshots). Delete or unpin a version to make room.`;
    const message = params.plan === 'free' ? `${base} ${PRO_FEATURE_MESSAGE}` : base;
    super(message);
    this.name = 'VersionCapReachedError';
    this.plan = params.plan;
    this.limit = params.limit;
    this.pinnedCount = params.pinnedCount;
    this.upgradeHint = params.plan === 'free';
  }
}

// --- Per-user token bucket rate limiter for version mutations ---

interface VersionBucketEntry {
  tokens: number;
  lastRefillMs: number;
}

const versionRateBuckets = new Map<string, VersionBucketEntry>();
let lastVersionBucketPruneMs = 0;

function pruneVersionBuckets(nowMs: number): void {
  const { pruneIntervalMs, pruneMapThreshold, staleEntryMs } = AI_LIMITS_CONFIG.rateLimit;
  if (nowMs - lastVersionBucketPruneMs < pruneIntervalMs && versionRateBuckets.size < pruneMapThreshold) {
    return;
  }
  lastVersionBucketPruneMs = nowMs;
  for (const [uid, entry] of versionRateBuckets.entries()) {
    if (nowMs - entry.lastRefillMs > staleEntryMs) {
      versionRateBuckets.delete(uid);
    }
  }
}

export function consumeVersionRateToken(
  uid: string,
  perMinuteLimit = AI_LIMITS_CONFIG.versions.perMinuteLimit
): { allowed: boolean; retryAfterSeconds: number } {
  const nowMs = Date.now();
  pruneVersionBuckets(nowMs);

  const capacity = Math.max(1, perMinuteLimit);
  const refillPerMs = capacity / AI_LIMITS_CONFIG.rateLimit.windowMs;
  const existing = versionRateBuckets.get(uid);

  let tokens = capacity;
  if (existing) {
    const elapsedMs = Math.max(0, nowMs - existing.lastRefillMs);
    tokens = Math.min(capacity, existing.tokens + elapsedMs * refillPerMs);
  }

  if (tokens < 1) {
    const waitMs = Math.ceil((1 - tokens) / refillPerMs);
    versionRateBuckets.set(uid, { tokens, lastRefillMs: nowMs });
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    };
  }

  versionRateBuckets.set(uid, { tokens: tokens - 1, lastRefillMs: nowMs });
  return { allowed: true, retryAfterSeconds: 0 };
}

export function hashVersionContent(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function makeVersionId(): string {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(8).toString('hex');
  return `ver_${ts}_${rand}`;
}

function toPublicVersion(rec: NoteVersionRecord): NoteVersionPublic {
  return {
    id: rec.id,
    docId: rec.docId,
    title: rec.title,
    content: rec.content,
    contentHash: rec.contentHash,
    reason: rec.reason,
    label: rec.label,
    pinned: rec.pinned,
    createdAtMs: rec.createdAtMs,
  };
}

/**
 * Strictly validates the POST /api/notes/:docId/versions request body.
 * Only `{ reason, label? }` is accepted; content and title are NEVER accepted from the client.
 */
export function parseCreateVersionBody(raw: unknown): {
  reason: ClientVersionReason;
  label?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new VersionValidationError('Request body must be a JSON object with { reason, label? }.');
  }

  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== 'reason' && key !== 'label') {
      throw new VersionValidationError(`Unexpected field "${key}". Only "reason" and optional "label" are allowed.`);
    }
  }

  if (typeof obj.reason !== 'string' || !ALLOWED_CLIENT_REASONS.has(obj.reason as ClientVersionReason)) {
    throw new VersionValidationError(
      'Invalid version reason. Must be one of: manual, auto, ai-replace-note, ai-replace-selection.'
    );
  }
  const reason = obj.reason as ClientVersionReason;

  if (obj.label !== undefined) {
    if (typeof obj.label !== 'string') {
      throw new VersionValidationError('Field "label" must be a string.');
    }
    const trimmed = obj.label.trim();
    if (trimmed.length > AI_LIMITS_CONFIG.versions.maxLabelChars) {
      throw new VersionValidationError(
        `Label exceeds the ${AI_LIMITS_CONFIG.versions.maxLabelChars} character limit.`
      );
    }
    // Custom labels are only honored on manual snapshots so clients cannot spoof pinned status on auto snapshots
    if (reason === 'manual' && trimmed.length > 0) {
      return { reason, label: trimmed };
    }
  }

  return { reason };
}

/**
 * Strictly validates the PATCH /api/notes/:docId/versions/:versionId request body.
 * Only `{ pinned: boolean }` is accepted.
 */
export function parseUpdateVersionBody(raw: unknown): { pinned: boolean } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new VersionValidationError('Request body must be a JSON object with { pinned: boolean }.');
  }

  const obj = raw as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length !== 1 || keys[0] !== 'pinned') {
    throw new VersionValidationError('Only the boolean field "pinned" may be updated.');
  }
  if (typeof obj.pinned !== 'boolean') {
    throw new VersionValidationError('Field "pinned" must be a boolean.');
  }

  return { pinned: obj.pinned };
}

// --- Storage Adapter Abstraction (Firestore Admin SDK in prod, In-Memory Mutex in tests) ---

export interface VersionTransactionContext {
  getPlan(uid: string): Promise<PlanId>;
  getNote(uid: string, docId: string): Promise<NoteDocumentRecord | null>;
  listVersionsAsc(uid: string, docId: string): Promise<NoteVersionRecord[]>;
  createVersion(uid: string, docId: string, record: NoteVersionRecord): void;
  updateVersionPinned(uid: string, docId: string, versionId: string, pinned: boolean): void;
  deleteVersion(uid: string, docId: string, versionId: string): void;
  updateNoteContent(uid: string, docId: string, content: string): void;
}

export interface VersionStoreAdapter {
  runTransaction<T>(fn: (tx: VersionTransactionContext) => Promise<T>): Promise<T>;
  getPlan(uid: string): Promise<PlanId>;
  getNote(uid: string, docId: string): Promise<NoteDocumentRecord | null>;
  listVersionsDesc(uid: string, docId: string): Promise<NoteVersionRecord[]>;
  deleteNoteAndVersions(uid: string, docId: string): Promise<{ deletedNote: boolean; deletedVersions: number }>;
}

function parseTimestampMs(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw);
  if (raw instanceof Timestamp) return raw.toMillis();
  if (raw && typeof (raw as { toMillis?: () => number }).toMillis === 'function') {
    return (raw as { toMillis: () => number }).toMillis();
  }
  return fallback;
}

function parseStoredReason(raw: unknown): StoredVersionReason {
  if (
    raw === 'manual' ||
    raw === 'auto' ||
    raw === 'ai-replace-note' ||
    raw === 'ai-replace-selection' ||
    raw === 'pre-restore'
  ) {
    return raw;
  }
  return 'auto';
}

function parseVersionDoc(
  id: string,
  uid: string,
  docId: string,
  data: Record<string, unknown>
): NoteVersionRecord {
  const content = typeof data.content === 'string' ? data.content : '';
  const reason = parseStoredReason(data.reason);
  const createdAtMs = parseTimestampMs(data.createdAtMs ?? data.createdAt, 0);
  const pinned = typeof data.pinned === 'boolean' ? data.pinned : false;
  const label =
    typeof data.label === 'string' && data.label.trim().length > 0
      ? data.label.trim().slice(0, AI_LIMITS_CONFIG.versions.maxLabelChars)
      : DEFAULT_REASON_LABELS[reason];
  const contentHash =
    typeof data.contentHash === 'string' && data.contentHash.length === 64
      ? data.contentHash
      : hashVersionContent(content);

  return {
    id,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : uid,
    docId: typeof data.docId === 'string' ? data.docId : docId,
    title: typeof data.title === 'string' ? data.title : 'Untitled Note',
    content,
    contentHash,
    reason,
    label,
    pinned,
    createdAtMs,
  };
}

function sortVersionsAsc(versions: NoteVersionRecord[]): NoteVersionRecord[] {
  return [...versions].sort((a, b) => {
    if (a.createdAtMs !== b.createdAtMs) return a.createdAtMs - b.createdAtMs;
    return a.id.localeCompare(b.id);
  });
}

export function createFirestoreVersionStore(): VersionStoreAdapter {
  const db = getAdminFirestore();

  return {
    async runTransaction<T>(fn: (tx: VersionTransactionContext) => Promise<T>): Promise<T> {
      return db.runTransaction(async (fsTx) => {
        const ctx: VersionTransactionContext = {
          async getPlan(uid: string): Promise<PlanId> {
            const snap = await fsTx.get(db.collection('entitlements').doc(uid));
            return parsePlanFromData(snap.exists ? snap.data() : undefined);
          },
          async getNote(uid: string, docId: string): Promise<NoteDocumentRecord | null> {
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
          async listVersionsAsc(uid: string, docId: string): Promise<NoteVersionRecord[]> {
            const q = db
              .collection('users')
              .doc(uid)
              .collection('documents')
              .doc(docId)
              .collection('versions')
              .orderBy('createdAtMs', 'asc');
            const snap = await fsTx.get(q);
            return sortVersionsAsc(
              snap.docs.map((d) => parseVersionDoc(d.id, uid, docId, d.data() || {}))
            );
          },
          createVersion(uid: string, docId: string, record: NoteVersionRecord): void {
            const ref = db
              .collection('users')
              .doc(uid)
              .collection('documents')
              .doc(docId)
              .collection('versions')
              .doc(record.id);
            fsTx.create(ref, {
              id: record.id,
              ownerId: record.ownerId,
              docId: record.docId,
              title: record.title,
              content: record.content,
              contentHash: record.contentHash,
              reason: record.reason,
              label: record.label,
              pinned: record.pinned,
              createdAtMs: record.createdAtMs,
              createdAt: FieldValue.serverTimestamp(),
            });
          },
          updateVersionPinned(uid: string, docId: string, versionId: string, pinned: boolean): void {
            const ref = db
              .collection('users')
              .doc(uid)
              .collection('documents')
              .doc(docId)
              .collection('versions')
              .doc(versionId);
            fsTx.update(ref, { pinned });
          },
          deleteVersion(uid: string, docId: string, versionId: string): void {
            const ref = db
              .collection('users')
              .doc(uid)
              .collection('documents')
              .doc(docId)
              .collection('versions')
              .doc(versionId);
            fsTx.delete(ref);
          },
          updateNoteContent(uid: string, docId: string, content: string): void {
            const ref = db.collection('users').doc(uid).collection('documents').doc(docId);
            fsTx.update(ref, {
              content: content.slice(0, 250_000),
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

    async getNote(uid: string, docId: string): Promise<NoteDocumentRecord | null> {
      const snap = await db.collection('users').doc(uid).collection('documents').doc(docId).get();
      if (!snap.exists) return null;
      const d = snap.data() || {};
      return {
        id: snap.id,
        ownerId: typeof d.ownerId === 'string' ? d.ownerId : '',
        title: typeof d.title === 'string' ? d.title : 'Untitled Note',
        content: typeof d.content === 'string' ? d.content : '',
      };
    },

    async listVersionsDesc(uid: string, docId: string): Promise<NoteVersionRecord[]> {
      const snap = await db
        .collection('users')
        .doc(uid)
        .collection('documents')
        .doc(docId)
        .collection('versions')
        .orderBy('createdAtMs', 'desc')
        .get();
      return snap.docs.map((d) => parseVersionDoc(d.id, uid, docId, d.data() || {}));
    },

    async deleteNoteAndVersions(
      uid: string,
      docId: string
    ): Promise<{ deletedNote: boolean; deletedVersions: number }> {
      const docRef = db.collection('users').doc(uid).collection('documents').doc(docId);
      const versionsCol = docRef.collection('versions');
      const batchSize = AI_LIMITS_CONFIG.versions.deleteBatchSize;

      let deletedVersions = 0;
      while (true) {
        const snap = await versionsCol.limit(batchSize).get();
        if (snap.empty) break;
        const batch = db.batch();
        for (const vDoc of snap.docs) {
          batch.delete(vDoc.ref);
        }
        await batch.commit();
        deletedVersions += snap.size;
        if (snap.size < batchSize) break;
      }

      const noteSnap = await docRef.get();
      if (noteSnap.exists) {
        const ownerId = noteSnap.data()?.ownerId;
        if (ownerId && ownerId !== uid) {
          throw new NoteNotFoundError();
        }
        await docRef.delete();
        return { deletedNote: true, deletedVersions };
      }

      return { deletedNote: false, deletedVersions };
    },
  };
}

// --- Core Transactional Version Operations ---

export interface CreateVersionResult {
  skipped: boolean;
  skipReason?: 'duplicate';
  version: NoteVersionPublic;
  evictedCount: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export interface ListVersionsResult {
  plan: PlanId;
  limit: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  versions: NoteVersionPublic[];
}

export interface RestoreVersionResult {
  restoredVersionId: string;
  content: string;
  preRestoreVersion: NoteVersionPublic | null;
  skippedPreRestore: boolean;
  evictedCount: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export interface DeleteVersionResult {
  deletedVersionId: string;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export interface UpdateVersionPinnedResult {
  version: NoteVersionPublic;
  evictedCount: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

/**
 * Separates at most ONE newest unpinned 'pre-restore' snapshot into a reserved undo slot
 * outside the per-plan cap. All other snapshots belong to the plan-capped pool.
 * Guarantees total stored versions never exceed limit + 1.
 */
function partitionVersions(existingAsc: NoteVersionRecord[]): {
  reservedPreRestore: NoteVersionRecord | null;
  cappedAsc: NoteVersionRecord[];
} {
  let reservedIdx = -1;
  for (let i = existingAsc.length - 1; i >= 0; i -= 1) {
    if (existingAsc[i].reason === 'pre-restore' && !existingAsc[i].pinned) {
      reservedIdx = i;
      break;
    }
  }
  if (reservedIdx === -1) {
    return { reservedPreRestore: null, cappedAsc: existingAsc };
  }
  return {
    reservedPreRestore: existingAsc[reservedIdx],
    cappedAsc: existingAsc.filter((_, idx) => idx !== reservedIdx),
  };
}

function summarizeCounts(versionsAsc: NoteVersionRecord[]): {
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
} {
  const { reservedPreRestore, cappedAsc } = partitionVersions(versionsAsc);
  return {
    count: versionsAsc.length,
    cappedCount: cappedAsc.length,
    pinnedCount: cappedAsc.filter((v) => v.pinned).length,
    hasReservedPreRestore: reservedPreRestore !== null,
  };
}

function planEvictionAndCreate(params: {
  tx: VersionTransactionContext;
  uid: string;
  note: NoteDocumentRecord;
  existingAsc: NoteVersionRecord[];
  plan: PlanId;
  reason: ClientVersionReason;
  label?: string;
  nowMs: number;
}): {
  skipped: boolean;
  version: NoteVersionRecord;
  evictedCount: number;
  nextCount: number;
  nextCappedCount: number;
  nextPinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
} {
  const { tx, uid, note, existingAsc, plan, reason, label, nowMs } = params;
  const limit = getLimit(plan, 'versionsPerNote');
  const contentHash = hashVersionContent(note.content);
  const latest = existingAsc.length > 0 ? existingAsc[existingAsc.length - 1] : null;
  const { reservedPreRestore, cappedAsc } = partitionVersions(existingAsc);
  const currentPinnedCount = cappedAsc.filter((v) => v.pinned).length;

  // Skip identical content compared to the latest snapshot so spam cannot burn the cap
  if (latest && latest.contentHash === contentHash) {
    return {
      skipped: true,
      version: latest,
      evictedCount: 0,
      nextCount: existingAsc.length,
      nextCappedCount: cappedAsc.length,
      nextPinnedCount: currentPinnedCount,
      hasReservedPreRestore: reservedPreRestore !== null,
      limit,
    };
  }

  // Only manual saves WITH a non-empty label are pinned by default.
  // Unlabeled manual saves and all auto/AI snapshots are unpinned and evictable (oldest first).
  const trimmedLabel = reason === 'manual' && label ? label.trim() : '';
  const pinned = reason === 'manual' && trimmedLabel.length > 0;

  const neededEvictions = cappedAsc.length >= limit ? cappedAsc.length - limit + 1 : 0;
  const evictable = cappedAsc.filter((v) => !v.pinned);

  if (neededEvictions > 0 && evictable.length < neededEvictions) {
    throw new VersionCapReachedError({
      plan,
      limit,
      pinnedCount: currentPinnedCount,
    });
  }

  const toDelete = evictable.slice(0, neededEvictions);
  for (const old of toDelete) {
    tx.deleteVersion(uid, note.id, old.id);
  }

  // Ensure monotonic createdAtMs even if two saves occur in the same millisecond
  const monotonicCreatedAtMs = latest ? Math.max(nowMs, latest.createdAtMs + 1) : nowMs;
  const finalLabel =
    trimmedLabel.length > 0
      ? trimmedLabel.slice(0, AI_LIMITS_CONFIG.versions.maxLabelChars)
      : DEFAULT_REASON_LABELS[reason];

  const newRecord: NoteVersionRecord = {
    id: makeVersionId(),
    ownerId: uid,
    docId: note.id,
    title: note.title.slice(0, 160) || 'Untitled Note',
    content: note.content.slice(0, 250_000),
    contentHash,
    reason,
    label: finalLabel,
    pinned,
    createdAtMs: monotonicCreatedAtMs,
  };

  tx.createVersion(uid, note.id, newRecord);

  const nextCappedCount = cappedAsc.length - toDelete.length + 1;
  const nextCount = nextCappedCount + (reservedPreRestore ? 1 : 0);
  const nextPinnedCount = currentPinnedCount + (pinned ? 1 : 0);

  return {
    skipped: false,
    version: newRecord,
    evictedCount: toDelete.length,
    nextCount,
    nextCappedCount,
    nextPinnedCount,
    hasReservedPreRestore: reservedPreRestore !== null,
    limit,
  };
}

/**
 * Creates a snapshot of the note's current Firestore content inside ONE atomic transaction.
 */
export async function createNoteVersion(
  store: VersionStoreAdapter,
  params: {
    uid: string;
    docId: string;
    reason: ClientVersionReason;
    label?: string;
    nowMs?: number;
  }
): Promise<CreateVersionResult> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new VersionValidationError('Invalid note identifier.');
  }

  return store.runTransaction(async (tx) => {
    const [plan, note, existingAsc] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getNote(params.uid, params.docId),
      tx.listVersionsAsc(params.uid, params.docId),
    ]);

    if (!note || note.ownerId !== params.uid) {
      throw new NoteNotFoundError();
    }

    const result = planEvictionAndCreate({
      tx,
      uid: params.uid,
      note,
      existingAsc,
      plan,
      reason: params.reason,
      label: params.label,
      nowMs: params.nowMs ?? Date.now(),
    });

    return {
      skipped: result.skipped,
      ...(result.skipped ? { skipReason: 'duplicate' as const } : {}),
      version: toPublicVersion(result.version),
      evictedCount: result.evictedCount,
      count: result.nextCount,
      cappedCount: result.nextCappedCount,
      pinnedCount: result.nextPinnedCount,
      hasReservedPreRestore: result.hasReservedPreRestore,
      limit: result.limit,
      plan,
    };
  });
}

/**
 * Lists all snapshots for a note owned by the caller, newest first, along with plan limits.
 */
export async function listNoteVersions(
  store: VersionStoreAdapter,
  params: { uid: string; docId: string }
): Promise<ListVersionsResult> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new VersionValidationError('Invalid note identifier.');
  }

  const [plan, note, versionsDesc] = await Promise.all([
    store.getPlan(params.uid),
    store.getNote(params.uid, params.docId),
    store.listVersionsDesc(params.uid, params.docId),
  ]);

  if (!note || note.ownerId !== params.uid) {
    throw new NoteNotFoundError();
  }

  const limit = getLimit(plan, 'versionsPerNote');
  const summary = summarizeCounts(sortVersionsAsc(versionsDesc));

  return {
    plan,
    limit,
    count: summary.count,
    cappedCount: summary.cappedCount,
    pinnedCount: summary.pinnedCount,
    hasReservedPreRestore: summary.hasReservedPreRestore,
    versions: versionsDesc.map(toPublicVersion),
  };
}

/**
 * Atomically saves a 'pre-restore' snapshot in the reserved undo slot (outside the plan cap,
 * replacing any previous unpinned pre-restore snapshot so total never exceeds limit + 1),
 * then writes the chosen historical version's content back to the note.
 * Restore is NEVER blocked by the plan cap.
 */
export async function restoreNoteVersion(
  store: VersionStoreAdapter,
  params: {
    uid: string;
    docId: string;
    versionId: string;
    nowMs?: number;
  }
): Promise<RestoreVersionResult> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new VersionValidationError('Invalid note identifier.');
  }
  if (!SAFE_VERSION_ID_RE.test(params.versionId)) {
    throw new VersionValidationError('Invalid version identifier.');
  }

  return store.runTransaction(async (tx) => {
    const [plan, note, existingAsc] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getNote(params.uid, params.docId),
      tx.listVersionsAsc(params.uid, params.docId),
    ]);

    if (!note || note.ownerId !== params.uid) {
      throw new NoteNotFoundError();
    }

    const target = existingAsc.find((v) => v.id === params.versionId);
    if (!target || target.ownerId !== params.uid) {
      throw new VersionNotFoundError();
    }

    const limit = getLimit(plan, 'versionsPerNote');
    const contentHash = hashVersionContent(note.content);
    const latest = existingAsc.length > 0 ? existingAsc[existingAsc.length - 1] : null;
    const { reservedPreRestore, cappedAsc } = partitionVersions(existingAsc);

    // If current note content is already identical to the latest snapshot, skip creating a duplicate.
    if (latest && latest.contentHash === contentHash) {
      tx.updateNoteContent(params.uid, params.docId, target.content);
      return {
        restoredVersionId: target.id,
        content: target.content,
        preRestoreVersion: null,
        skippedPreRestore: true,
        evictedCount: 0,
        count: existingAsc.length,
        cappedCount: cappedAsc.length,
        pinnedCount: cappedAsc.filter((v) => v.pinned).length,
        hasReservedPreRestore: reservedPreRestore !== null,
        limit,
        plan,
      };
    }

    // Replace any existing unpinned 'pre-restore' snapshot(s) in the reserved undo slot.
    // Pinned versions (including a user-pinned pre-restore) are NEVER auto-deleted.
    const oldUnpinnedPreRestores = existingAsc.filter(
      (v) => v.reason === 'pre-restore' && !v.pinned
    );
    for (const old of oldUnpinnedPreRestores) {
      tx.deleteVersion(params.uid, params.docId, old.id);
    }

    const nowMs = params.nowMs ?? Date.now();
    const monotonicCreatedAtMs = latest ? Math.max(nowMs, latest.createdAtMs + 1) : nowMs;
    const preRestoreRecord: NoteVersionRecord = {
      id: makeVersionId(),
      ownerId: params.uid,
      docId: note.id,
      title: note.title.slice(0, 160) || 'Untitled Note',
      content: note.content.slice(0, 250_000),
      contentHash,
      reason: 'pre-restore',
      label: DEFAULT_REASON_LABELS['pre-restore'],
      pinned: false,
      createdAtMs: monotonicCreatedAtMs,
    };

    tx.createVersion(params.uid, params.docId, preRestoreRecord);
    tx.updateNoteContent(params.uid, params.docId, target.content);

    const remainingCapped = cappedAsc.filter(
      (v) => !(v.reason === 'pre-restore' && !v.pinned)
    );
    const nextCappedCount = remainingCapped.length;
    const nextCount = nextCappedCount + 1;
    const nextPinnedCount = remainingCapped.filter((v) => v.pinned).length;

    return {
      restoredVersionId: target.id,
      content: target.content,
      preRestoreVersion: toPublicVersion(preRestoreRecord),
      skippedPreRestore: false,
      evictedCount: oldUnpinnedPreRestores.length,
      count: nextCount,
      cappedCount: nextCappedCount,
      pinnedCount: nextPinnedCount,
      hasReservedPreRestore: true,
      limit,
      plan,
    };
  });
}

/**
 * Transactionally deletes a single version snapshot belonging to the caller.
 */
export async function deleteNoteVersion(
  store: VersionStoreAdapter,
  params: { uid: string; docId: string; versionId: string }
): Promise<DeleteVersionResult> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new VersionValidationError('Invalid note identifier.');
  }
  if (!SAFE_VERSION_ID_RE.test(params.versionId)) {
    throw new VersionValidationError('Invalid version identifier.');
  }

  return store.runTransaction(async (tx) => {
    const [plan, note, existingAsc] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getNote(params.uid, params.docId),
      tx.listVersionsAsc(params.uid, params.docId),
    ]);

    if (!note || note.ownerId !== params.uid) {
      throw new NoteNotFoundError();
    }

    const target = existingAsc.find((v) => v.id === params.versionId);
    if (!target || target.ownerId !== params.uid) {
      throw new VersionNotFoundError();
    }

    tx.deleteVersion(params.uid, params.docId, target.id);

    const remainingAsc = existingAsc.filter((v) => v.id !== target.id);
    const summary = summarizeCounts(remainingAsc);
    const limit = getLimit(plan, 'versionsPerNote');

    return {
      deletedVersionId: target.id,
      count: summary.count,
      cappedCount: summary.cappedCount,
      pinnedCount: summary.pinnedCount,
      hasReservedPreRestore: summary.hasReservedPreRestore,
      limit,
      plan,
    };
  });
}

/**
 * Transactionally pins or unpins a single version snapshot belonging to the caller.
 * If pinning promotes a reserved 'pre-restore' snapshot into the plan-capped pool,
 * enforces the plan cap (evicting the oldest unpinned snapshot or returning 409 if all are pinned).
 */
export async function setNoteVersionPinned(
  store: VersionStoreAdapter,
  params: { uid: string; docId: string; versionId: string; pinned: boolean }
): Promise<UpdateVersionPinnedResult> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new VersionValidationError('Invalid note identifier.');
  }
  if (!SAFE_VERSION_ID_RE.test(params.versionId)) {
    throw new VersionValidationError('Invalid version identifier.');
  }

  return store.runTransaction(async (tx) => {
    const [plan, note, existingAsc] = await Promise.all([
      tx.getPlan(params.uid),
      tx.getNote(params.uid, params.docId),
      tx.listVersionsAsc(params.uid, params.docId),
    ]);

    if (!note || note.ownerId !== params.uid) {
      throw new NoteNotFoundError();
    }

    const target = existingAsc.find((v) => v.id === params.versionId);
    if (!target || target.ownerId !== params.uid) {
      throw new VersionNotFoundError();
    }

    const limit = getLimit(plan, 'versionsPerNote');
    if (target.pinned === params.pinned) {
      const summary = summarizeCounts(existingAsc);
      return {
        version: toPublicVersion(target),
        evictedCount: 0,
        count: summary.count,
        cappedCount: summary.cappedCount,
        pinnedCount: summary.pinnedCount,
        hasReservedPreRestore: summary.hasReservedPreRestore,
        limit,
        plan,
      };
    }

    const { reservedPreRestore, cappedAsc } = partitionVersions(existingAsc);
    let evictedIds = new Set<string>();

    // Pinning the reserved 'pre-restore' undo snapshot moves it into the plan-capped pool.
    if (params.pinned && reservedPreRestore && reservedPreRestore.id === target.id) {
      const neededEvictions = cappedAsc.length >= limit ? cappedAsc.length - limit + 1 : 0;
      const evictable = cappedAsc.filter((v) => !v.pinned);
      if (neededEvictions > 0 && evictable.length < neededEvictions) {
        throw new VersionCapReachedError({
          plan,
          limit,
          pinnedCount: cappedAsc.filter((v) => v.pinned).length,
        });
      }
      const toDelete = evictable.slice(0, neededEvictions);
      for (const old of toDelete) {
        tx.deleteVersion(params.uid, params.docId, old.id);
        evictedIds.add(old.id);
      }
    }

    tx.updateVersionPinned(params.uid, params.docId, target.id, params.pinned);

    const updatedRecord: NoteVersionRecord = { ...target, pinned: params.pinned };
    const nextAsc = existingAsc
      .filter((v) => !evictedIds.has(v.id))
      .map((v) => (v.id === target.id ? updatedRecord : v));
    const summary = summarizeCounts(nextAsc);

    return {
      version: toPublicVersion(updatedRecord),
      evictedCount: evictedIds.size,
      count: summary.count,
      cappedCount: summary.cappedCount,
      pinnedCount: summary.pinnedCount,
      hasReservedPreRestore: summary.hasReservedPreRestore,
      limit,
      plan,
    };
  });
}

/**
 * Deletes a note and its entire versions subcollection server-side.
 * Still sweeps any orphaned version documents if the parent note was already deleted.
 */
export async function deleteNoteCascade(
  store: VersionStoreAdapter,
  params: { uid: string; docId: string }
): Promise<{ deletedNote: boolean; deletedVersions: number }> {
  if (!SAFE_DOC_ID_RE.test(params.docId)) {
    throw new VersionValidationError('Invalid note identifier.');
  }
  return store.deleteNoteAndVersions(params.uid, params.docId);
}

// --- In-Memory Transactional Adapter for Unit Testing (no emulator required) ---

export interface InMemoryVersionStore extends VersionStoreAdapter {
  setPlan(uid: string, plan: PlanId): void;
  setNote(uid: string, note: NoteDocumentRecord): void;
  deleteNoteOnly(uid: string, docId: string): void;
  getRawVersions(uid: string, docId: string): NoteVersionRecord[];
}

export function createInMemoryVersionStore(options?: { yieldDelayMs?: number }): InMemoryVersionStore {
  const plans = new Map<string, PlanId>();
  const notes = new Map<string, NoteDocumentRecord>();
  const versionsByDoc = new Map<string, Map<string, NoteVersionRecord>>();
  const yieldDelayMs = options?.yieldDelayMs ?? 0;

  // Per-store async mutex simulates Firestore transaction serialization/retry behavior
  let txTail: Promise<void> = Promise.resolve();

  const noteKey = (uid: string, docId: string) => `${uid}/${docId}`;

  const getVersionMap = (uid: string, docId: string): Map<string, NoteVersionRecord> => {
    const key = noteKey(uid, docId);
    let map = versionsByDoc.get(key);
    if (!map) {
      map = new Map<string, NoteVersionRecord>();
      versionsByDoc.set(key, map);
    }
    return map;
  };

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
    setNote(uid: string, note: NoteDocumentRecord) {
      notes.set(noteKey(uid, note.id), { ...note });
    },
    deleteNoteOnly(uid: string, docId: string) {
      notes.delete(noteKey(uid, docId));
    },
    getRawVersions(uid: string, docId: string): NoteVersionRecord[] {
      return sortVersionsAsc(Array.from(getVersionMap(uid, docId).values()));
    },

    async runTransaction<T>(fn: (tx: VersionTransactionContext) => Promise<T>): Promise<T> {
      const prev = txTail;
      let release!: () => void;
      txTail = new Promise<void>((resolve) => {
        release = resolve;
      });

      await prev;
      try {
        const pendingCreates: Array<{ uid: string; docId: string; rec: NoteVersionRecord }> = [];
        const pendingPinUpdates: Array<{
          uid: string;
          docId: string;
          versionId: string;
          pinned: boolean;
        }> = [];
        const pendingDeletes: Array<{ uid: string; docId: string; versionId: string }> = [];
        const pendingNoteUpdates: Array<{ uid: string; docId: string; content: string }> = [];

        const ctx: VersionTransactionContext = {
          async getPlan(uid: string): Promise<PlanId> {
            await maybeYield();
            return plans.get(uid) ?? 'free';
          },
          async getNote(uid: string, docId: string): Promise<NoteDocumentRecord | null> {
            await maybeYield();
            const found = notes.get(noteKey(uid, docId));
            return found ? { ...found } : null;
          },
          async listVersionsAsc(uid: string, docId: string): Promise<NoteVersionRecord[]> {
            await maybeYield();
            return sortVersionsAsc(Array.from(getVersionMap(uid, docId).values()));
          },
          createVersion(uid: string, docId: string, record: NoteVersionRecord): void {
            pendingCreates.push({ uid, docId, rec: { ...record } });
          },
          updateVersionPinned(uid: string, docId: string, versionId: string, pinned: boolean): void {
            pendingPinUpdates.push({ uid, docId, versionId, pinned });
          },
          deleteVersion(uid: string, docId: string, versionId: string): void {
            pendingDeletes.push({ uid, docId, versionId });
          },
          updateNoteContent(uid: string, docId: string, content: string): void {
            pendingNoteUpdates.push({ uid, docId, content });
          },
        };

        const result = await fn(ctx);

        // Commit buffered writes atomically
        for (const del of pendingDeletes) {
          getVersionMap(del.uid, del.docId).delete(del.versionId);
        }
        for (const cr of pendingCreates) {
          getVersionMap(cr.uid, cr.docId).set(cr.rec.id, cr.rec);
        }
        for (const pinUpd of pendingPinUpdates) {
          const map = getVersionMap(pinUpd.uid, pinUpd.docId);
          const existing = map.get(pinUpd.versionId);
          if (existing) {
            map.set(pinUpd.versionId, { ...existing, pinned: pinUpd.pinned });
          }
        }
        for (const upd of pendingNoteUpdates) {
          const existing = notes.get(noteKey(upd.uid, upd.docId));
          if (existing) {
            notes.set(noteKey(upd.uid, upd.docId), { ...existing, content: upd.content });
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

    async getNote(uid: string, docId: string): Promise<NoteDocumentRecord | null> {
      const found = notes.get(noteKey(uid, docId));
      return found ? { ...found } : null;
    },

    async listVersionsDesc(uid: string, docId: string): Promise<NoteVersionRecord[]> {
      return sortVersionsAsc(Array.from(getVersionMap(uid, docId).values())).reverse();
    },

    async deleteNoteAndVersions(
      uid: string,
      docId: string
    ): Promise<{ deletedNote: boolean; deletedVersions: number }> {
      const key = noteKey(uid, docId);
      const map = versionsByDoc.get(key);
      const deletedVersions = map ? map.size : 0;
      versionsByDoc.delete(key);

      const existing = notes.get(key);
      if (existing) {
        if (existing.ownerId !== uid) {
          throw new NoteNotFoundError();
        }
        notes.delete(key);
        return { deletedNote: true, deletedVersions };
      }

      return { deletedNote: false, deletedVersions };
    },
  };
}
