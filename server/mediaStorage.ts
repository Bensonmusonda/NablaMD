import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Readable } from 'stream';

export const SAFE_ASSET_ID_RE = /^[a-zA-Z0-9_-]{6,80}\.(webp|png|jpg|jpeg|gif)$/;
export const MAX_IMAGE_UPLOAD_BYTES = 6 * 1024 * 1024; // 6 MiB

export type AllowedImageMime = 'image/webp' | 'image/png' | 'image/jpeg' | 'image/gif';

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

export function buildUserAssetObjectKey(uid: string, assetId: string): string {
  if (!SAFE_ASSET_ID_RE.test(assetId)) {
    throw new Error('Invalid asset identifier.');
  }
  return `users/${uid}/assets/${assetId}`;
}

export async function uploadUserAsset(
  uid: string,
  assetId: string,
  body: Buffer,
  contentType: AllowedImageMime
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

    let body: Buffer;
    if (typeof (res.Body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === 'function') {
      const bytes = await (res.Body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray();
      body = Buffer.from(bytes);
    } else if (res.Body instanceof Readable) {
      const chunks: Buffer[] = [];
      for await (const chunk of res.Body) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      body = Buffer.concat(chunks);
    } else {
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
  if (!s3) return;
  const key = buildUserAssetObjectKey(uid, assetId);
  await s3.client.send(
    new DeleteObjectCommand({
      Bucket: s3.bucket,
      Key: key,
    })
  );
}
