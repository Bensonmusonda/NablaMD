import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';
import { DEFAULT_PLAN, getLimit, type PlanId } from '../shared/plans.ts';
import { AI_LIMITS_CONFIG } from './aiLimits.ts';

export const SAFE_UID_RE = /^[A-Za-z0-9_-]{4,128}$/;
export const SAFE_ASSET_ID_RE = /^[a-zA-Z0-9_-]{6,80}\.(webp|png|jpg|jpeg|gif)$/;
export const MAX_IMAGE_UPLOAD_BYTES = AI_LIMITS_CONFIG.media.maxImageUploadBytes;

export type AllowedImageMime = 'image/webp' | 'image/png' | 'image/jpeg' | 'image/gif';

function formatByteLimit(bytes: number): string {
  const gib = 1024 * 1024 * 1024;
  if (bytes >= gib) {
    const val = bytes / gib;
    return `${Number.isInteger(val) ? val : val.toFixed(1)} GiB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

export class MediaQuotaExceededError extends Error {
  status = 413;
  reason: 'file_count' | 'total_bytes';
  currentFiles: number;
  maxFiles: number;
  currentBytes: number;
  maxBytes: number;

  constructor(params: {
    reason: 'file_count' | 'total_bytes';
    currentFiles: number;
    maxFiles: number;
    currentBytes: number;
    maxBytes: number;
  }) {
    super(
      params.reason === 'file_count'
        ? `Storage limit reached (${params.maxFiles} files maximum). Delete unused images to upload more.`
        : `Storage limit reached (${formatByteLimit(params.maxBytes)} maximum). Delete unused images to upload more.`
    );
    this.name = 'MediaQuotaExceededError';
    this.reason = params.reason;
    this.currentFiles = params.currentFiles;
    this.maxFiles = params.maxFiles;
    this.currentBytes = params.currentBytes;
    this.maxBytes = params.maxBytes;
  }
}

interface S3StorageConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

let cachedClient: { key: string; client: S3Client } | null = null;

function cleanEnv(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function normalizeEndpoint(raw: string): string {
  const cleaned = cleanEnv(raw).replace(/\/+$/, '');
  if (!cleaned) return '';
  const withProto = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(withProto);
    return parsed.origin;
  } catch {
    return withProto;
  }
}

function extractB2RegionFromEndpoint(endpoint: string): string | null {
  const match = endpoint.match(/^https?:\/\/s3\.([a-z0-9-]+)\.backblazeb2\.com/i);
  return match ? match[1].toLowerCase() : null;
}

export function getS3Config(): S3StorageConfig | null {
  const endpoint = normalizeEndpoint(process.env.S3_ENDPOINT || '');
  const envRegion = cleanEnv(process.env.S3_REGION);
  const b2Region = extractB2RegionFromEndpoint(endpoint);
  const region = b2Region || envRegion || 'us-east-1';
  const bucket = cleanEnv(process.env.S3_BUCKET).replace(/^\/+|\/+$/g, '');
  const accessKeyId = cleanEnv(process.env.S3_ACCESS_KEY_ID);
  const secretAccessKey = cleanEnv(process.env.S3_SECRET_ACCESS_KEY);

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return { endpoint, region, bucket, accessKeyId, secretAccessKey };
}

export function isMediaStorageConfigured(): boolean {
  return getS3Config() !== null;
}

function getS3Client(): { client: S3Client; bucket: string } | null {
  const cfg = getS3Config();
  if (!cfg) return null;

  const cacheKey = `${cfg.endpoint}|${cfg.region}|${cfg.bucket}|${cfg.accessKeyId}`;
  if (!cachedClient || cachedClient.key !== cacheKey) {
    cachedClient = {
      key: cacheKey,
      client: new S3Client({
        endpoint: cfg.endpoint,
        region: cfg.region,
        forcePathStyle: true,
        // Required for Backblaze B2 & Cloudflare R2 compatibility with @aws-sdk/client-s3 >= 3.729
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        credentials: {
          accessKeyId: cfg.accessKeyId,
          secretAccessKey: cfg.secretAccessKey,
        },
      }),
    };
  }

  return { client: cachedClient.client, bucket: cfg.bucket };
}

/**
 * Verifies the uploaded bytes actually begin with a valid raster image magic header.
 * Explicitly blocks SVG, HTML, and arbitrary non-image payloads.
 */
export function detectImageMimeFromMagicBytes(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;

  // WebP: "RIFF" .... "WEBP"
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }

  // GIF: "GIF87a" or "GIF89a"
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif';
  }

  return null;
}

export function buildUserAssetsPrefix(uid: string): string {
  if (!SAFE_UID_RE.test(uid)) {
    throw new Error('Invalid user identifier.');
  }
  return `users/${uid}/assets/`;
}

export function buildUserAssetObjectKey(uid: string, assetId: string): string {
  if (!SAFE_UID_RE.test(uid)) {
    throw new Error('Invalid user identifier.');
  }
  if (!SAFE_ASSET_ID_RE.test(assetId)) {
    throw new Error('Invalid asset identifier.');
  }
  return `users/${uid}/assets/${assetId}`;
}

/**
 * Computes current per-user storage totals directly from the S3/B2 prefix
 * `users/${uid}/assets/` and checks both file count and byte quotas for the
 * user's server-resolved plan before accepting an upload.
 */
async function enforceUserStorageQuota(
  s3: { client: S3Client; bucket: string },
  uid: string,
  targetKey: string,
  incomingBytes: number,
  plan: PlanId
): Promise<void> {
  const prefix = buildUserAssetsPrefix(uid);
  const maxFilesPerUser = getLimit(plan, 'imageFiles');
  const maxTotalBytesPerUser = getLimit(plan, 'imageBytes');

  let fileCount = 0;
  let totalBytes = 0;
  let existingTargetSize: number | null = null;
  let continuationToken: string | undefined;

  do {
    const page = await s3.client.send(
      new ListObjectsV2Command({
        Bucket: s3.bucket,
        Prefix: prefix,
        ContinuationToken: continuationToken,
      })
    );

    for (const item of page.Contents ?? []) {
      if (!item.Key) continue;
      const size = typeof item.Size === 'number' && item.Size > 0 ? item.Size : 0;
      fileCount += 1;
      totalBytes += size;
      if (item.Key === targetKey) {
        existingTargetSize = size;
      }
    }

    continuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
  } while (continuationToken);

  const projectedFiles = existingTargetSize === null ? fileCount + 1 : fileCount;
  const projectedBytes =
    existingTargetSize === null
      ? totalBytes + incomingBytes
      : totalBytes - existingTargetSize + incomingBytes;

  if (projectedFiles > maxFilesPerUser) {
    throw new MediaQuotaExceededError({
      reason: 'file_count',
      currentFiles: fileCount,
      maxFiles: maxFilesPerUser,
      currentBytes: totalBytes,
      maxBytes: maxTotalBytesPerUser,
    });
  }

  if (projectedBytes > maxTotalBytesPerUser) {
    throw new MediaQuotaExceededError({
      reason: 'total_bytes',
      currentFiles: fileCount,
      maxFiles: maxFilesPerUser,
      currentBytes: totalBytes,
      maxBytes: maxTotalBytesPerUser,
    });
  }
}

export async function uploadUserAsset(
  uid: string,
  assetId: string,
  body: Buffer,
  contentType: AllowedImageMime,
  plan: PlanId = DEFAULT_PLAN
): Promise<{ assetId: string; sizeBytes: number; contentType: AllowedImageMime }> {
  const s3 = getS3Client();
  if (!s3) {
    const err = new Error('Cloud media storage is not configured on the server.') as Error & {
      status?: number;
    };
    err.status = 503;
    throw err;
  }

  const key = buildUserAssetObjectKey(uid, assetId);
  await enforceUserStorageQuota(s3, uid, key, body.length, plan);

  await s3.client.send(
    new PutObjectCommand({
      Bucket: s3.bucket,
      Key: key,
      Body: body,
      ContentLength: body.length,
      ContentType: contentType,
    })
  );

  return { assetId, sizeBytes: body.length, contentType };
}

export async function getUserAsset(
  uid: string,
  assetId: string
): Promise<{ body: Buffer; contentType: AllowedImageMime } | null> {
  const s3 = getS3Client();
  if (!s3) {
    const err = new Error('Cloud media storage is not configured on the server.') as Error & {
      status?: number;
    };
    err.status = 503;
    throw err;
  }

  const key = buildUserAssetObjectKey(uid, assetId);
  try {
    const res = await s3.client.send(
      new GetObjectCommand({
        Bucket: s3.bucket,
        Key: key,
      })
    );

    if (!res.Body) return null;
    if (
      typeof res.ContentLength === 'number' &&
      res.ContentLength > AI_LIMITS_CONFIG.media.maxImageUploadBytes
    ) {
      return null;
    }

    let body: Buffer;
    if (
      typeof (res.Body as { transformToByteArray?: () => Promise<Uint8Array> })
        .transformToByteArray === 'function'
    ) {
      const bytes = await (
        res.Body as { transformToByteArray: () => Promise<Uint8Array> }
      ).transformToByteArray();
      body = Buffer.from(bytes);
    } else if (res.Body instanceof Readable) {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of res.Body) {
        const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        total += bufChunk.length;
        if (total > AI_LIMITS_CONFIG.media.maxImageUploadBytes) {
          return null;
        }
        chunks.push(bufChunk);
      }
      body = Buffer.concat(chunks);
    } else {
      return null;
    }

    if (body.length > AI_LIMITS_CONFIG.media.maxImageUploadBytes) {
      return null;
    }

    const detected = detectImageMimeFromMagicBytes(body);
    if (!detected) return null;

    return { body, contentType: detected };
  } catch (err: unknown) {
    const code =
      (err as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } })?.name ||
      (err as { Code?: string })?.Code;
    const status = (err as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
    if (code === 'NoSuchKey' || code === 'NotFound' || status === 404) {
      return null;
    }
    throw err;
  }
}

export async function deleteUserAsset(uid: string, assetId: string): Promise<void> {
  const s3 = getS3Client();
  if (!s3) {
    const err = new Error('Cloud media storage is not configured on the server.') as Error & {
      status?: number;
    };
    err.status = 503;
    throw err;
  }
  const key = buildUserAssetObjectKey(uid, assetId);
  await s3.client.send(
    new DeleteObjectCommand({
      Bucket: s3.bucket,
      Key: key,
    })
  );
}
