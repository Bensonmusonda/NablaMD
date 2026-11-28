import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
const CERTS_FETCH_TIMEOUT_MS = 10_000;

const SAFE_UID_RE = /^[A-Za-z0-9_-]{4,128}$/;

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
  fetchedAt: number;
}

let certCache: CertCache | null = null;
let cachedProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;

  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) {
    cachedProjectId = envProjectId;
    return cachedProjectId;
  }

  const configPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: string };
    if (parsed.projectId?.trim()) {
      cachedProjectId = parsed.projectId.trim();
      return cachedProjectId;
    }
  }

  throw new Error('Firebase projectId is not configured on the server.');
}

async function getGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAt) {
    return certCache.certs;
  }

  const res = await fetch(FIREBASE_CERTS_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(CERTS_FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase public keys (${res.status})`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;

  certCache = {
    certs,
    fetchedAt: now,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const buf = Buffer.from(padded + '='.repeat(padLen), 'base64');
  return JSON.parse(buf.toString('utf8')) as T;
}

function decodeBase64UrlBuffer(segment: string): Buffer {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
  emailVerified: boolean;
}

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) against Google's
 * public X.509 signing certificates and checks issuer, audience, expiry, and UID.
 * `emailVerified` is true ONLY when `payload.email_verified` is strictly boolean `true`.
 */
export async function verifyFirebaseIdToken(
  authorizationHeader: string | undefined
): Promise<VerifiedFirebaseUser | null> {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authorizationHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: unknown;
    email_verified?: unknown;
  };

  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  let projectId: string;
  try {
    projectId = getFirebaseProjectId();
  } catch {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.sub !== 'string' || !SAFE_UID_RE.test(payload.sub)) return null;
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) return null;

  let certs: Record<string, string>;
  try {
    certs = await getGooglePublicCerts(false);
    let cert = certs[header.kid];
    if (!cert && (!certCache || Date.now() - certCache.fetchedAt > 60_000)) {
      certs = await getGooglePublicCerts(true);
      cert = certs[header.kid];
    }
    if (!cert) return null;

    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signature = decodeBase64UrlBuffer(sigB64);

    const isValid = crypto.verify('RSA-SHA256', signingInput, cert, signature);
    if (!isValid) return null;
  } catch {
    return null;
  }

  const emailVerified =
    typeof payload.email_verified === 'boolean' && payload.email_verified === true;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
    emailVerified,
  };
}
