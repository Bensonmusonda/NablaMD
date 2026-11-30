import { FieldValue } from 'firebase-admin/firestore';
import { getLimit, type PlanId } from '../shared/plans.ts';
import { AI_LIMITS_CONFIG, type AiActionKind } from './aiLimits.ts';
import { parsePlanFromData } from './entitlements.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';

interface TokenBucketEntry {
  tokens: number;
  lastRefillMs: number;
  capacity: number;
}

const rateBuckets = new Map<string, TokenBucketEntry>();
let lastPruneMs = 0;

function pruneStaleBuckets(nowMs: number): void {
  const { pruneIntervalMs, pruneMapThreshold, staleEntryMs } = AI_LIMITS_CONFIG.rateLimit;
  if (nowMs - lastPruneMs < pruneIntervalMs && rateBuckets.size < pruneMapThreshold) return;
  lastPruneMs = nowMs;
  for (const [key, entry] of rateBuckets.entries()) {
    if (nowMs - entry.lastRefillMs > staleEntryMs) {
      rateBuckets.delete(key);
    }
  }
}

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * In-memory token bucket keyed by uid. Refills continuously at `perMinuteLimit` tokens/minute.
 * Uses lazy pruning so no background timers keep Cloud Run instances warm.
 */
export function consumePerMinuteToken(
  uid: string,
  perMinuteLimit = AI_LIMITS_CONFIG.perMinuteLimit
): RateLimitCheckResult {
  const nowMs = Date.now();
  pruneStaleBuckets(nowMs);

  const capacity = Math.max(1, perMinuteLimit);
  const refillPerMs = capacity / AI_LIMITS_CONFIG.rateLimit.windowMs;
  const existing = rateBuckets.get(uid);

  let tokens = capacity;
  if (existing) {
    const elapsedMs = Math.max(0, nowMs - existing.lastRefillMs);
    tokens = Math.min(capacity, existing.tokens + elapsedMs * refillPerMs);
  }

  if (tokens < 1) {
    const needed = 1 - tokens;
    const waitMs = Math.ceil(needed / refillPerMs);
    rateBuckets.set(uid, { tokens, lastRefillMs: nowMs, capacity });
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    };
  }

  rateBuckets.set(uid, {
    tokens: tokens - 1,
    lastRefillMs: nowMs,
    capacity,
  });

  return { allowed: true, retryAfterSeconds: 0 };
}

export function getUtcPeriodKeys(now = new Date()): {
  monthKey: string;
  dayKey: string;
  resetsAt: string;
  dailyResetsAt: string;
} {
  const year = now.getUTCFullYear();
  const monthIndex = now.getUTCMonth(); // 0..11
  const monthNum = String(monthIndex + 1).padStart(2, '0');
  const dayNum = String(now.getUTCDate()).padStart(2, '0');

  const nextMonthStart = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));
  const nextDayStart = new Date(Date.UTC(year, monthIndex, now.getUTCDate() + 1, 0, 0, 0, 0));

  return {
    monthKey: `${year}-${monthNum}`,
    dayKey: `${year}-${monthNum}-${dayNum}`,
    resetsAt: nextMonthStart.toISOString(),
    dailyResetsAt: nextDayStart.toISOString(),
  };
}

/**
 * Authoritatively computes action kind and credit cost on the server.
 * Never trusts client-supplied cost or mode labels.
 *
 * Vision cost scales linearly with attached images:
 *   1 image = visionCost (5), each additional image = +additionalImageCost (+2).
 */
export function computeRequestCost(params: {
  hasImage?: boolean;
  imageCount?: number;
  reasoning?: string;
}): { action: AiActionKind; cost: number } {
  const count =
    typeof params.imageCount === 'number' && Number.isFinite(params.imageCount)
      ? Math.max(0, Math.floor(params.imageCount))
      : params.hasImage
        ? 1
        : 0;

  if (count >= 1) {
    const cost =
      AI_LIMITS_CONFIG.actionCosts.vision +
      AI_LIMITS_CONFIG.photoToNote.additionalImageCost * (count - 1);
    return { action: 'vision', cost };
  }
  if (params.reasoning === 'deep') {
    return { action: 'deepReasoning', cost: AI_LIMITS_CONFIG.actionCosts.deepReasoning };
  }
  return { action: 'chat', cost: AI_LIMITS_CONFIG.actionCosts.chat };
}

export interface UserUsageSummary {
  creditsUsed: number;
  creditsLimit: number;
  remaining: number;
  resetsAt: string;
  actionCosts: typeof AI_LIMITS_CONFIG.actionCosts;
  additionalImageCost: number;
  maxImagesPerRequest: number;
  maxInputChars: number;
  maxImageBytes: number;
  maxTotalImageBytes: number;
  noteContentChars: number;
}

export async function getUserUsageSummary(uid: string, plan: PlanId): Promise<UserUsageSummary> {
  const db = getAdminFirestore();
  const { monthKey, resetsAt } = getUtcPeriodKeys();

  const usageSnap = await db.collection('usage').doc(`${uid}_${monthKey}`).get();
  const rawUsed = usageSnap.exists ? Number(usageSnap.data()?.creditsUsed ?? 0) : 0;
  const creditsUsed = Number.isFinite(rawUsed) && rawUsed > 0 ? Math.floor(rawUsed) : 0;
  const creditsLimit = getLimit(plan, 'aiCredits');
  const remaining = Math.max(0, creditsLimit - creditsUsed);

  return {
    creditsUsed,
    creditsLimit,
    remaining,
    resetsAt,
    actionCosts: AI_LIMITS_CONFIG.actionCosts,
    additionalImageCost: AI_LIMITS_CONFIG.photoToNote.additionalImageCost,
    maxImagesPerRequest: AI_LIMITS_CONFIG.photoToNote.maxImagesPerRequest,
    maxInputChars: AI_LIMITS_CONFIG.maxInputChars,
    maxImageBytes: AI_LIMITS_CONFIG.maxImageBytes,
    maxTotalImageBytes: AI_LIMITS_CONFIG.photoToNote.maxTotalImageBytes,
    noteContentChars: AI_LIMITS_CONFIG.contextLimits.noteContentChars,
  };
}

export interface CreditReservation {
  uid: string;
  plan: PlanId;
  cost: number;
  monthKey: string;
  dayKey: string;
  creditsUsed: number;
  creditsLimit: number;
  remaining: number;
  resetsAt: string;
}

export type ReserveCreditsResult =
  | { ok: true; reservation: CreditReservation }
  | {
      ok: false;
      reason: 'monthly_quota_exceeded';
      plan: PlanId;
      creditsUsed: number;
      creditsLimit: number;
      resetsAt: string;
    }
  | {
      ok: false;
      reason: 'global_daily_cap_exceeded';
      plan: PlanId;
      creditsUsed: number;
      creditsLimit: number;
      resetsAt: string;
      dailyResetsAt: string;
    };

/**
 * Atomically reads the user's server-side plan entitlement (`entitlements/{uid}`),
 * checks the monthly credit allowance and the global daily kill switch inside ONE
 * Firestore transaction, and reserves the credits before calling Gemini.
 */
export async function reserveCredits(uid: string, cost: number): Promise<ReserveCreditsResult> {
  const db = getAdminFirestore();
  const { monthKey, dayKey, resetsAt, dailyResetsAt } = getUtcPeriodKeys();

  const entitlementRef = db.collection('entitlements').doc(uid);
  const usageRef = db.collection('usage').doc(`${uid}_${monthKey}`);
  const globalRef = db.collection('usageGlobal').doc(dayKey);

  return db.runTransaction<ReserveCreditsResult>(async (tx) => {
    const [entitlementSnap, usageSnap, globalSnap] = await Promise.all([
      tx.get(entitlementRef),
      tx.get(usageRef),
      tx.get(globalRef),
    ]);

    const plan = parsePlanFromData(entitlementSnap.exists ? entitlementSnap.data() : undefined);
    const creditsLimit = getLimit(plan, 'aiCredits');

    const currentUserCredits = usageSnap.exists
      ? Math.max(0, Math.floor(Number(usageSnap.data()?.creditsUsed ?? 0) || 0))
      : 0;
    const currentUserRequests = usageSnap.exists
      ? Math.max(0, Math.floor(Number(usageSnap.data()?.requests ?? 0) || 0))
      : 0;
    const currentGlobalCredits = globalSnap.exists
      ? Math.max(0, Math.floor(Number(globalSnap.data()?.creditsUsed ?? 0) || 0))
      : 0;

    if (currentUserCredits + cost > creditsLimit) {
      return {
        ok: false,
        reason: 'monthly_quota_exceeded',
        plan,
        creditsUsed: currentUserCredits,
        creditsLimit,
        resetsAt,
      };
    }

    if (currentGlobalCredits + cost > AI_LIMITS_CONFIG.globalDailyCreditCap) {
      return {
        ok: false,
        reason: 'global_daily_cap_exceeded',
        plan,
        creditsUsed: currentUserCredits,
        creditsLimit,
        resetsAt,
        dailyResetsAt,
      };
    }

    const nextUserCredits = currentUserCredits + cost;
    const nextUserRequests = currentUserRequests + 1;
    const nextGlobalCredits = currentGlobalCredits + cost;

    tx.set(
      usageRef,
      {
        creditsUsed: nextUserCredits,
        requests: nextUserRequests,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    tx.set(
      globalRef,
      {
        creditsUsed: nextGlobalCredits,
      },
      { merge: true }
    );

    return {
      ok: true,
      reservation: {
        uid,
        plan,
        cost,
        monthKey,
        dayKey,
        creditsUsed: nextUserCredits,
        creditsLimit,
        remaining: Math.max(0, creditsLimit - nextUserCredits),
        resetsAt,
      },
    };
  });
}

/**
 * Refunds previously reserved credits in a second Firestore transaction when Gemini fails
 * or returns an empty response. Clamps counters at zero.
 */
export async function refundCredits(reservation: CreditReservation): Promise<void> {
  const db = getAdminFirestore();
  const usageRef = db.collection('usage').doc(`${reservation.uid}_${reservation.monthKey}`);
  const globalRef = db.collection('usageGlobal').doc(reservation.dayKey);

  await db.runTransaction(async (tx) => {
    const [usageSnap, globalSnap] = await Promise.all([tx.get(usageRef), tx.get(globalRef)]);

    if (usageSnap.exists) {
      const curCredits = Math.max(0, Math.floor(Number(usageSnap.data()?.creditsUsed ?? 0) || 0));
      const curRequests = Math.max(0, Math.floor(Number(usageSnap.data()?.requests ?? 0) || 0));
      tx.set(
        usageRef,
        {
          creditsUsed: Math.max(0, curCredits - reservation.cost),
          requests: Math.max(0, curRequests - 1),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    if (globalSnap.exists) {
      const curGlobal = Math.max(0, Math.floor(Number(globalSnap.data()?.creditsUsed ?? 0) || 0));
      tx.set(
        globalRef,
        {
          creditsUsed: Math.max(0, curGlobal - reservation.cost),
        },
        { merge: true }
      );
    }
  });
}

export function isFirestorePermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: number | string; message?: string };
  if (
    anyErr.code === 7 ||
    anyErr.code === 'permission-denied' ||
    anyErr.code === 'PERMISSION_DENIED'
  ) {
    return true;
  }
  const msg = String(anyErr.message || '').toLowerCase();
  return msg.includes('permission_denied') || msg.includes('missing or insufficient permissions');
}
