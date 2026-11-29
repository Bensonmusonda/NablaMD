export interface PublicSharePayload {
  title: string;
  content: string;
}

export class PublicShareFetchError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'PublicShareFetchError';
    this.status = status;
  }
}

export function isShareRoutePath(pathname: string): boolean {
  return pathname === '/s' || pathname.startsWith('/s/');
}

export function extractShareTokenFromPath(pathname: string): string | null {
  const match = pathname.match(/^\/s\/([^/?#]+)\/?$/);
  if (!match) return null;
  try {
    const decoded = decodeURIComponent(match[1]).trim();
    return decoded.length > 0 ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Unauthenticated fetch for a public read-only share snapshot.
 * Intentionally keeps zero Firebase / auth imports so visiting /s/:token
 * never triggers third-party Firebase network requests.
 */
export async function fetchPublicShare(
  token: string,
  signal?: AbortSignal
): Promise<PublicSharePayload> {
  const res = await fetch(`/api/public/shares/${encodeURIComponent(token)}`, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
    },
    signal,
  });

  if (!res.ok) {
    let message = 'Shared note not found.';
    try {
      const body = (await res.json()) as { error?: string };
      if (typeof body?.error === 'string' && body.error.trim().length > 0) {
        message = body.error;
      }
    } catch {
      // Ignore non-JSON bodies
    }
    throw new PublicShareFetchError(message, res.status);
  }

  const data = (await res.json()) as Partial<PublicSharePayload>;
  return {
    title: typeof data.title === 'string' && data.title.trim() ? data.title : 'Untitled Note',
    content: typeof data.content === 'string' ? data.content : '',
  };
}
