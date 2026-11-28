import { DEFAULT_PLAN, normalizePlanId, type PlanId } from '../shared/plans.ts';
import { getAdminFirestore } from './firebaseAdmin.ts';

/**
 * Extracts a validated PlanId from an entitlements/{uid} Firestore document.
 * Missing or unrecognized values always fall back to 'free'.
 */
export function parsePlanFromData(data: Record<string, unknown> | undefined): PlanId {
  if (!data || typeof data !== 'object') {
    return DEFAULT_PLAN;
  }
  return normalizePlanId(data.plan);
}

/**
 * Loads the server-authoritative plan for a verified uid from `entitlements/{uid}`
 * in the configured named Firestore database. A missing document means 'free'.
 */
export async function getUserPlan(uid: string): Promise<PlanId> {
  const db = getAdminFirestore();
  const snap = await db.collection('entitlements').doc(uid).get();
  if (!snap.exists) {
    return DEFAULT_PLAN;
  }
  return parsePlanFromData(snap.data());
}
