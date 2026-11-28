import type { PlanId } from '../../shared/plans';
import { auth } from './firebase';

export type ClientVersionReason =
  | 'manual'
  | 'auto'
  | 'ai-replace-note'
  | 'ai-replace-selection';

export type StoredVersionReason = ClientVersionReason | 'pre-restore';

export interface NoteVersion {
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

export interface ListNoteVersionsResponse {
  plan: PlanId;
  limit: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  versions: NoteVersion[];
}

export interface CreateNoteVersionResponse {
  skipped: boolean;
  skipReason?: 'duplicate';
  version: NoteVersion;
  evictedCount: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export interface RestoreNoteVersionResponse {
  restoredVersionId: string;
  content: string;
  preRestoreVersion: NoteVersion | null;
  skippedPreRestore: boolean;
  evictedCount: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export interface DeleteNoteVersionResponse {
  deletedVersionId: string;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export interface UpdateNoteVersionPinnedResponse {
  version: NoteVersion;
  evictedCount: number;
  count: number;
  cappedCount: number;
  pinnedCount: number;
  hasReservedPreRestore: boolean;
  limit: number;
  plan: PlanId;
}

export class VersionApiError extends Error {
  status: number;
  code?: string;
  plan?: PlanId;
  limit?: number;
  pinnedCount?: number;
  upgradeHint?: boolean;
  retryAfterSeconds?: number;

  constructor(
    message: string,
    params: {
      status: number;
      code?: string;
      plan?: PlanId;
      limit?: number;
      pinnedCount?: number;
      upgradeHint?: boolean;
      retryAfterSeconds?: number;
    }
  ) {
    super(message);
    this.name = 'VersionApiError';
    this.status = params.status;
    this.code = params.code;
    this.plan = params.plan;
    this.limit = params.limit;
    this.pinnedCount = params.pinnedCount;
    this.upgradeHint = params.upgradeHint;
    this.retryAfterSeconds = params.retryAfterSeconds;
  }

  get isCapReached(): boolean {
    return this.status === 409 && this.code === 'VERSION_CAP_REACHED';
  }
}

async function getVerifiedAuthToken(): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new VersionApiError('Sign in with a verified email account to use version history.', {
      status: 401,
    });
  }
  if (currentUser.emailVerified !== true) {
    throw new VersionApiError('Verify your email address to use version history.', {
      status: 401,
    });
  }
  return currentUser.getIdToken();
}

async function parseErrorResponse(res: Response, fallback: string): Promise<VersionApiError> {
  let payload: Record<string, unknown> = {};
  try {
    payload = (await res.json()) as Record<string, unknown>;
  } catch {
    // Ignore non-JSON error bodies
  }
  const message =
    typeof payload.error === 'string' && payload.error.trim().length > 0 ? payload.error : fallback;

  return new VersionApiError(message, {
    status: res.status,
    code: typeof payload.code === 'string' ? payload.code : undefined,
    plan: payload.plan === 'pro' || payload.plan === 'free' ? payload.plan : undefined,
    limit: typeof payload.limit === 'number' ? payload.limit : undefined,
    pinnedCount: typeof payload.pinnedCount === 'number' ? payload.pinnedCount : undefined,
    upgradeHint: typeof payload.upgradeHint === 'boolean' ? payload.upgradeHint : undefined,
    retryAfterSeconds:
      typeof payload.retryAfterSeconds === 'number' ? payload.retryAfterSeconds : undefined,
  });
}

export async function fetchNoteVersions(docId: string): Promise<ListNoteVersionsResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(`/api/notes/${encodeURIComponent(docId)}/versions`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to load version history.');
  }

  return (await res.json()) as ListNoteVersionsResponse;
}

export async function createNoteVersionSnapshot(
  docId: string,
  reason: ClientVersionReason,
  label?: string
): Promise<CreateNoteVersionResponse> {
  const token = await getVerifiedAuthToken();
  const body: { reason: ClientVersionReason; label?: string } = { reason };
  if (reason === 'manual' && label && label.trim().length > 0) {
    body.label = label.trim().slice(0, 80);
  }

  const res = await fetch(`/api/notes/${encodeURIComponent(docId)}/versions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to save version snapshot.');
  }

  return (await res.json()) as CreateNoteVersionResponse;
}

export async function restoreNoteVersionSnapshot(
  docId: string,
  versionId: string
): Promise<RestoreNoteVersionResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(
    `/api/notes/${encodeURIComponent(docId)}/versions/${encodeURIComponent(versionId)}/restore`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }
  );

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to restore version.');
  }

  return (await res.json()) as RestoreNoteVersionResponse;
}

export async function deleteNoteVersionSnapshot(
  docId: string,
  versionId: string
): Promise<DeleteNoteVersionResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(
    `/api/notes/${encodeURIComponent(docId)}/versions/${encodeURIComponent(versionId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    }
  );

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to delete version.');
  }

  return (await res.json()) as DeleteNoteVersionResponse;
}

export async function setNoteVersionPinnedSnapshot(
  docId: string,
  versionId: string,
  pinned: boolean
): Promise<UpdateNoteVersionPinnedResponse> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(
    `/api/notes/${encodeURIComponent(docId)}/versions/${encodeURIComponent(versionId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ pinned }),
    }
  );

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to update pin status.');
  }

  return (await res.json()) as UpdateNoteVersionPinnedResponse;
}

export async function deleteNoteCascadeOnServer(
  docId: string
): Promise<{ deletedNote: boolean; deletedVersions: number }> {
  const token = await getVerifiedAuthToken();
  const res = await fetch(`/api/notes/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    throw await parseErrorResponse(res, 'Unable to delete note.');
  }

  return (await res.json()) as { deletedNote: boolean; deletedVersions: number };
}
