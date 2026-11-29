import type { PlanId } from '../../shared/plans';
import { auth } from './firebase';

export type ShareExpiryDays = 7 | 30 | 90 | null;
export type ShareStatus = 'active' | 'expired' | 'revoked';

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

export interface ListSharesResponse {
  plan: PlanId;
  limit: number;
  activeCount: number;
  shares: ShareSummary[];
}

export interface CreateShareResponse {
  share: ShareSummary;
  url: string;
  activeCount: number;
  limit: number;
  plan: PlanId;
}

export interface RefreshShareResponse {
  share: ShareSummary;
  plan: PlanId;
  limit: number;
}

export interface RevokeShareResponse {
  share: ShareSummary;
  activeCount: number;
  limit: number;
  plan: PlanId;
}

export class ShareApiError extends Error {
  status: number;
  code?: string;
  plan?: PlanId;
  limit?: number;
  activeCount?: number;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    params: {
      status: number;
      code?: string;
      plan?: PlanId;
      limit?: number;
      activeCount?: number;
      retryAfterSeconds?: number;
    }
  ) {
    super(message);
    this.name = 'ShareApiError';
    this.status = params.status;
    this.code = params.code;
    this.plan = params.plan;
    this.limit = params.limit;
    this.activeCount = params.activeCount;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }

  get isProRequired(): boolean {
    return this.status === 403 && this.code === 'PRO_FEATURE_REQUIRED';
  }

  get isLimitReached(): boolean {
    return this.status === 409 && this.code === 'SHARE_LIMIT_REACHED';
  }
}

async function getVerifiedAuthToken(): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new ShareApiError('Sign in with a verified email account to manage share links.', {
      status: 401,
    });
  }
  if (currentUser.emailVerified !== true) {
    throw new ShareApiError('Verify your email address to manage share links.', {
      status: 401,
    });
  }
  return currentUser.getIdToken();
}

async function parseErrorResponse(res: Response, fallback: string): Promise<ShareApiError> {
  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    // Ignore non-JSON error bodies
  }
  const message =
    typeof payload.error === 'string' && payload.error.trim().length > 0 ? payload.error : fallback;

  return new ShareApiError(message, {
    status: res.status,
    code: typeof payload.code === 'string' ? payload.code : undefined,
    plan: payload.plan === 'pro' || payload.plan === 'free' ? payload.plan : undefined,
    limit: typeof payload.limit === 'number' ? payload.limit : undefined,
    activeCount: typeof payload.activeCount === 'number' ? payload.activeCount : undefined,
    retryAfterSeconds:
      typeof payload.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined,
  });
}

export async function fetchUserShares(docId?: string): Promise<ListSharesResponse> {
  const token = await getVerifiedAuthToken();
  const qs = docId ? `?docId=${encodeURIComponent(docId)}` : '';
  const res = await fetch(`/api/shares${qs}`, {
    method: 'GET',
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to load share links.');
  }

  return (await res.json()) as ListSharesResponse;
}

export async function createUserShare(
  docId: string,
  expiryDays: ShareExpiryDays
): Promise<CreateShareResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch('/api/shares', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ docId, expiryDays }),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to create share link.');
  }

  return (await res.json()) as CreateShareResponse;
}

export async function refreshUserShare(shareId: string): Promise<RefreshShareResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(`/api/shares/${encodeURIComponent(shareId)}/refresh`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to update shared copy.');
  }

  return (await res.json()) as RefreshShareResponse;
}

export async function revokeUserShare(shareId: string): Promise<RevokeShareResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(`/api/shares/${encodeURIComponent(shareId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to revoke share link.');
  }

  return (await res.json()) as RevokeShareResponse;
}
