export type PlanId = 'free' | 'pro';

export interface PlanLimits {
  aiCredits: number;
  imageFiles: number;
  imageBytes: number;
  versionsPerNote: number;
  shareLinks: number;
  texExport: boolean;
  pdfExport: boolean;
}

export type PlanNumericLimitKey =
  | 'aiCredits'
  | 'imageFiles'
  | 'imageBytes'
  | 'versionsPerNote'
  | 'shareLinks';

export type PlanFeatureKey = 'texExport' | 'pdfExport';

export const DEFAULT_PLAN: PlanId = 'free';

export const PRO_FEATURE_MESSAGE = "This is a Pro feature. Billing isn't available yet.";

const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

export const PLANS: Readonly<Record<PlanId, Readonly<PlanLimits>>> = {
  free: {
    aiCredits: 50,
    imageFiles: 200,
    imageBytes: 50 * MIB,
    versionsPerNote: 10,
    shareLinks: 0,
    texExport: false,
    pdfExport: false,
  },
  pro: {
    aiCredits: 500,
    imageFiles: 5000,
    imageBytes: 2 * GIB,
    versionsPerNote: 100,
    shareLinks: 20,
    texExport: true,
    pdfExport: true,
  },
};

export function isPlanId(value: unknown): value is PlanId {
  return value === 'free' || value === 'pro';
}

export function normalizePlanId(value: unknown): PlanId {
  return value === 'pro' ? 'pro' : DEFAULT_PLAN;
}

export function getPlanLimits(plan: PlanId): Readonly<PlanLimits> {
  return PLANS[normalizePlanId(plan)];
}

export function getLimit<K extends keyof PlanLimits>(plan: PlanId, key: K): PlanLimits[K] {
  return PLANS[normalizePlanId(plan)][key];
}

export function canUse(plan: PlanId, feature: PlanFeatureKey): boolean {
  return Boolean(PLANS[normalizePlanId(plan)][feature]);
}
