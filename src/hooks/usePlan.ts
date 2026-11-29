import { useCallback, useEffect, useState } from 'react';
import {
  canUse as canUseFeature,
  DEFAULT_PLAN,
  getLimit as getPlanLimit,
  getPlanLimits,
  normalizePlanId,
  type PlanFeatureKey,
  type PlanId,
  type PlanLimits,
} from '../../shared/plans';
import { useFolio } from '../context/FolioContext';

export interface MeAiUsage {
  creditsUsed: number;
  creditsLimit: number;
  remaining: number;
  resetsAt: string;
  actionCosts: {
    chat: number;
    deepReasoning: number;
    vision: number;
  };
  maxInputChars: number;
  maxImageBytes: number;
}

export interface MeResponse {
  plan: PlanId;
  limits: PlanLimits;
  aiUsage: MeAiUsage | null;
  sharesEnabled: boolean;
}

export interface UsePlanResult {
  plan: PlanId;
  limits: Readonly<PlanLimits>;
  aiUsage: MeAiUsage | null;
  sharesEnabled: boolean;
  loading: boolean;
  loaded: boolean;
  error: string | null;
  canUse: (feature: PlanFeatureKey) => boolean;
  getLimit: <K extends keyof PlanLimits>(key: K) => PlanLimits[K];
  refresh: () => Promise<void>;
}

interface PlanCacheState {
  uid: string | null;
  plan: PlanId;
  limits: Readonly<PlanLimits>;
  aiUsage: MeAiUsage | null;
  sharesEnabled: boolean;
  loaded: boolean;
  loading: boolean;
  error: string | null;
}

const DEFAULT_STATE: PlanCacheState = {
  uid: null,
  plan: DEFAULT_PLAN,
  limits: getPlanLimits(DEFAULT_PLAN),
  aiUsage: null,
  sharesEnabled: false,
  loaded: false,
  loading: false,
  error: null,
};

let cacheState: PlanCacheState = { ...DEFAULT_STATE };
let inFlightFetch: { uid: string; promise: Promise<void> } | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function resetCache(): void {
  cacheState = { ...DEFAULT_STATE };
  inFlightFetch = null;
  notifyListeners();
}

async function loadMeForUser(
  uid: string,
  getIdToken: () => Promise<string>,
  force = false
): Promise<void> {
  if (!force && cacheState.uid === uid && cacheState.loaded) {
    return;
  }
  if (!force && inFlightFetch && inFlightFetch.uid === uid) {
    return inFlightFetch.promise;
  }

  cacheState = {
    uid,
    plan: cacheState.uid === uid ? cacheState.plan : DEFAULT_PLAN,
    limits: cacheState.uid === uid ? cacheState.limits : getPlanLimits(DEFAULT_PLAN),
    aiUsage: cacheState.uid === uid ? cacheState.aiUsage : null,
    sharesEnabled: cacheState.uid === uid ? cacheState.sharesEnabled : false,
    loaded: cacheState.uid === uid ? cacheState.loaded : false,
    loading: true,
    error: null,
  };
  notifyListeners();

  const promise = (async () => {
    try {
      const idToken = await getIdToken();
      const res = await fetch('/api/me', {
        method: 'GET',
        credentials: 'same-origin',
        headers: {
          Authorization: `Bearer ${idToken}`,
          Accept: 'application/json',
        },
      });

      if (cacheState.uid !== uid) return;

      if (!res.ok) {
        let message = `Unable to load plan (${res.status})`;
        try {
          const body = (await res.json()) as { error?: string };
          if (body?.error) message = body.error;
        } catch {
          // Ignore non-JSON error body
        }
        cacheState = {
          uid,
          plan: DEFAULT_PLAN,
          limits: getPlanLimits(DEFAULT_PLAN),
          aiUsage: null,
          sharesEnabled: false,
          loaded: true,
          loading: false,
          error: message,
        };
        notifyListeners();
        return;
      }

      const data = (await res.json()) as Partial<MeResponse>;
      const resolvedPlan = normalizePlanId(data.plan);
      const resolvedLimits = getPlanLimits(resolvedPlan);

      cacheState = {
        uid,
        plan: resolvedPlan,
        limits: resolvedLimits,
        aiUsage: data.aiUsage ?? null,
        sharesEnabled: data.sharesEnabled === true,
        loaded: true,
        loading: false,
        error: null,
      };
      notifyListeners();
    } catch {
      if (cacheState.uid !== uid) return;
      cacheState = {
        uid,
        plan: DEFAULT_PLAN,
        limits: getPlanLimits(DEFAULT_PLAN),
        aiUsage: null,
        sharesEnabled: false,
        loaded: true,
        loading: false,
        error: 'Unable to load account plan right now.',
      };
      notifyListeners();
    } finally {
      if (inFlightFetch?.uid === uid) {
        inFlightFetch = null;
      }
    }
  })();

  inFlightFetch = { uid, promise };
  return promise;
}

/**
 * Loads server-authoritative plan & limits from GET /api/me once per verified
 * user session and shares the in-memory result across components.
 */
export function usePlan(): UsePlanResult {
  const { user } = useFolio();
  const verifiedUid = user && user.emailVerified ? user.uid : null;

  const [, setVersion] = useState(0);

  useEffect(() => {
    const onChange = () => setVersion((v) => v + 1);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  useEffect(() => {
    if (!verifiedUid || !user) {
      if (cacheState.uid !== null || cacheState.loaded || cacheState.loading) {
        resetCache();
      }
      return;
    }

    if (cacheState.uid !== verifiedUid || (!cacheState.loaded && !cacheState.loading)) {
      void loadMeForUser(verifiedUid, () => user.getIdToken());
    }
  }, [user, verifiedUid]);

  const activeState =
    verifiedUid && cacheState.uid === verifiedUid ? cacheState : DEFAULT_STATE;

  const canUse = useCallback(
    (feature: PlanFeatureKey) => canUseFeature(activeState.plan, feature),
    [activeState.plan]
  );

  const getLimit = useCallback(
    <K extends keyof PlanLimits>(key: K) => getPlanLimit(activeState.plan, key),
    [activeState.plan]
  );

  const refresh = useCallback(async () => {
    if (!verifiedUid || !user) return;
    await loadMeForUser(verifiedUid, () => user.getIdToken(), true);
  }, [user, verifiedUid]);

  return {
    plan: activeState.plan,
    limits: activeState.limits,
    aiUsage: activeState.aiUsage,
    sharesEnabled: activeState.sharesEnabled,
    loading: activeState.loading,
    loaded: activeState.loaded,
    error: activeState.error,
    canUse,
    getLimit,
    refresh,
  };
}
