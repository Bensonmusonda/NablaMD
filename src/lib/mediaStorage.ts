import { auth } from './firebase';

const DB_NAME = 'nablamd_media_v1';
const STORE_NAME = 'assets';
const MAX_IMAGE_EDGE = 1800;
const WEBP_QUALITY = 0.84;
const MAX_GIF_PASSTHROUGH_BYTES = 3 * 1024 * 1024;

export const LOCAL_ASSET_PREFIX = './assets/';
export const SAFE_ASSET_ID_RE = /^[a-zA-Z0-9_-]{6,80}\.(webp|png|jpg|jpeg|gif)$/;
export const MEDIA_SYNCED_EVENT = 'nablamd:media-synced';

export interface StoredMediaAsset {
  id: string;
  blob: Blob;
  mimeType: string;
  width?: number;
  height?: number;
  sizeBytes: number;
  createdAt: number;
  syncedToCloud: boolean;
}

export interface SaveImageResult {
  assetId: string;
  markdownUrl: string;
  objectUrl: string;
  altSuggestion: string;
  width?: number;
  height?: number;
  sizeBytes: number;
  syncedToCloud: boolean;
}

export interface ResolvedImageResult {
  src: string;
  isLocalAsset: boolean;
  syncedToCloud: boolean;
  source: 'external' | 'indexeddb' | 'cloud';
}

const objectUrlCache = new Map<string, string>();
const inFlightUploads = new Map<string, Promise<boolean>>();
const inFlightDownloads = new Map<string, Promise<StoredMediaAsset | null>>();
let inFlightBatchSync: Promise<{ attempted: number; synced: number; remaining: number }> | null =
  null;

let cloudStatusCache: { configured: boolean; checkedAt: number } | null = null;
let lastMediaUploadError: string | null = null;

function isNavigatorOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function getLastMediaUploadError(): string | null {
  return lastMediaUploadError;
}

export function isLocalAssetUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  return trimmed.startsWith(LOCAL_ASSET_PREFIX) || trimmed.startsWith('assets/');
}

export function extractAssetId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const stripped = trimmed.startsWith(LOCAL_ASSET_PREFIX)
    ? trimmed.slice(LOCAL_ASSET_PREFIX.length)
    : trimmed.startsWith('assets/')
      ? trimmed.slice('assets/'.length)
      : '';
  if (!stripped || !SAFE_ASSET_ID_RE.test(stripped)) return null;
  return stripped;
}

export function buildAssetMarkdownUrl(assetId: string): string {
  return `${LOCAL_ASSET_PREFIX}${assetId}`;
}

/**
 * Validates and normalizes any Markdown image source URL.
 * Allows only safe http(s) URLs or strict portable ./assets/<safeId> paths.
 */
export function sanitizeImageUrl(rawUrl: string): {
  valid: boolean;
  kind: 'external' | 'local' | 'invalid';
  normalized: string;
  assetId?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { valid: false, kind: 'invalid', normalized: '' };

  const assetId = extractAssetId(trimmed);
  if (assetId) {
    return {
      valid: true,
      kind: 'local',
      normalized: buildAssetMarkdownUrl(assetId),
      assetId,
    };
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return { valid: true, kind: 'external', normalized: parsed.toString() };
    }
  } catch {
    // Invalid URL
  }

  return { valid: false, kind: 'invalid', normalized: '' };
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open media database.'));
  });
}

async function getAssetFromDb(assetId: string): Promise<StoredMediaAsset | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<StoredMediaAsset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(assetId);
      req.onsuccess = () => resolve((req.result as StoredMediaAsset | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function putAssetInDb(asset: StoredMediaAsset): Promise<void> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(asset);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to write image to local storage.'));
  });
}

export async function getAllUnsyncedAssets(): Promise<StoredMediaAsset[]> {
  try {
    const db = await openMediaDb();
    const all = await new Promise<StoredMediaAsset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as StoredMediaAsset[] | undefined) ?? []);
      req.onerror = () => reject(req.error);
    });
    return all
      .filter((asset) => asset && !asset.syncedToCloud)
      .sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

function getCachedObjectUrl(assetId: string, blob: Blob): string {
  const existing = objectUrlCache.get(assetId);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  objectUrlCache.set(assetId, url);
  return url;
}

function generateAssetId(ext: 'webp' | 'png' | 'jpg' | 'gif'): string {
  const bytes = new Uint8Array(9);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `img_${Date.now().toString(36)}_${token}.${ext}`;
}

function sanitizeAltFromFileName(name?: string): string {
  if (!name) return 'Image';
  const stripped = name
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/[\[\]()]/g, '')
    .trim();
  return stripped ? stripped.slice(0, 80) : 'Image';
}

function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, quality);
  });
}

/**
 * Compresses raster images client-side (max 1800px edge, WebP with JPEG fallback)
 * while keeping small animated GIFs intact.
 */
async function compressImageFile(file: File): Promise<{
  blob: Blob;
  ext: 'webp' | 'png' | 'jpg' | 'gif';
  mimeType: string;
  width?: number;
  height?: number;
}> {
  if (file.type === 'image/gif' && file.size <= MAX_GIF_PASSTHROUGH_BYTES) {
    return {
      blob: file,
      ext: 'gif',
      mimeType: 'image/gif',
    };
  }

  const img = await loadImageElement(file);
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(srcW, srcH));
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas context unavailable for image processing.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, outW, outH);

  // Prefer WebP for crisp whiteboard/diagram compression; fallback to JPEG/PNG
  const webpBlob = await canvasToBlob(canvas, 'image/webp', WEBP_QUALITY);
  if (webpBlob && webpBlob.type === 'image/webp') {
    return {
      blob: webpBlob,
      ext: 'webp',
      mimeType: 'image/webp',
      width: outW,
      height: outH,
    };
  }

  const jpgBlob = await canvasToBlob(canvas, 'image/jpeg', 0.86);
  if (jpgBlob) {
    return {
      blob: jpgBlob,
      ext: 'jpg',
      mimeType: 'image/jpeg',
      width: outW,
      height: outH,
    };
  }

  const pngBlob = await canvasToBlob(canvas, 'image/png', 1);
  if (pngBlob) {
    return {
      blob: pngBlob,
      ext: 'png',
      mimeType: 'image/png',
      width: outW,
      height: outH,
    };
  }

  throw new Error('Failed to encode image.');
}

async function getAuthBearerToken(): Promise<string | null> {
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken();
  } catch {
    return null;
  }
}

export async function checkCloudMediaStatus(force = false): Promise<boolean> {
  if (isNavigatorOffline()) {
    return cloudStatusCache?.configured ?? false;
  }
  const token = await getAuthBearerToken();
  if (!token) {
    return false;
  }
  const now = Date.now();
  if (!force && cloudStatusCache && now - cloudStatusCache.checkedAt < 60_000) {
    return cloudStatusCache.configured;
  }
  try {
    const res = await fetch('/api/media/status', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) {
      cloudStatusCache = { configured: false, checkedAt: now };
      return false;
    }
    const data = (await res.json()) as { configured?: boolean };
    const configured = Boolean(data.configured);
    cloudStatusCache = { configured, checkedAt: now };
    return configured;
  } catch {
    return false;
  }
}

async function uploadAssetToCloud(asset: StoredMediaAsset): Promise<boolean> {
  if (isNavigatorOffline()) return false;

  const existing = inFlightUploads.get(asset.id);
  if (existing) return existing;

  const task = (async () => {
    const token = await getAuthBearerToken();
    if (!token) return false;

    const configured = await checkCloudMediaStatus();
    if (!configured) return false;

    try {
      const res = await fetch(`/api/media/upload?assetId=${encodeURIComponent(asset.id)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': asset.mimeType,
        },
        body: asset.blob,
      });

      if (!res.ok) {
        if (res.status === 503) {
          cloudStatusCache = { configured: false, checkedAt: Date.now() };
        }
        let detail = `HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as {
            error?: string;
            code?: string;
            upstreamStatus?: number;
          };
          if (errJson?.error) {
            detail = errJson.error;
          }
          console.warn('[NablaMD Media] Cloud upload failed:', {
            status: res.status,
            code: errJson?.code,
            upstreamStatus: errJson?.upstreamStatus,
            error: errJson?.error,
          });
        } catch {
          console.warn('[NablaMD Media] Cloud upload failed with HTTP', res.status);
        }
        lastMediaUploadError = detail;
        return false;
      }

      lastMediaUploadError = null;
      const updated: StoredMediaAsset = { ...asset, syncedToCloud: true };
      await putAssetInDb(updated);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent(MEDIA_SYNCED_EVENT, { detail: { assetId: asset.id } })
        );
      }
      return true;
    } catch {
      return false;
    }
  })();

  inFlightUploads.set(asset.id, task);
  try {
    return await task;
  } finally {
    inFlightUploads.delete(asset.id);
  }
}

async function downloadAssetFromCloud(assetId: string): Promise<StoredMediaAsset | null> {
  if (isNavigatorOffline()) return null;

  const existing = inFlightDownloads.get(assetId);
  if (existing) return existing;

  const task = (async () => {
    const token = await getAuthBearerToken();
    if (!token) return null;

    try {
      const res = await fetch(`/api/media/${encodeURIComponent(assetId)}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) return null;

      const blob = await res.blob();
      const asset: StoredMediaAsset = {
        id: assetId,
        blob,
        mimeType: blob.type || 'image/webp',
        sizeBytes: blob.size,
        createdAt: Date.now(),
        syncedToCloud: true,
      };
      await putAssetInDb(asset);
      return asset;
    } catch {
      return null;
    }
  })();

  inFlightDownloads.set(assetId, task);
  try {
    return await task;
  } finally {
    inFlightDownloads.delete(assetId);
  }
}

/**
 * Compresses an image file, persists it immediately to IndexedDB for instant offline display,
 * and syncs it to S3/Backblaze B2 in the background when signed in & configured.
 */
export async function saveNoteImage(file: File): Promise<SaveImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (PNG, JPG, WebP, or GIF).');
  }
  if (file.type === 'image/svg+xml') {
    throw new Error('SVG uploads are disabled for security. Use PNG, JPG, WebP, or GIF.');
  }

  const compressed = await compressImageFile(file);
  const assetId = generateAssetId(compressed.ext);
  const record: StoredMediaAsset = {
    id: assetId,
    blob: compressed.blob,
    mimeType: compressed.mimeType,
    width: compressed.width,
    height: compressed.height,
    sizeBytes: compressed.blob.size,
    createdAt: Date.now(),
    syncedToCloud: false,
  };

  await putAssetInDb(record);
  const objectUrl = getCachedObjectUrl(assetId, compressed.blob);
  const syncedToCloud = await uploadAssetToCloud(record);

  return {
    assetId,
    markdownUrl: buildAssetMarkdownUrl(assetId),
    objectUrl,
    altSuggestion: sanitizeAltFromFileName(file.name),
    width: compressed.width,
    height: compressed.height,
    sizeBytes: compressed.blob.size,
    syncedToCloud,
  };
}

/**
 * Resolves either an external http(s) CDN URL or a portable `./assets/<id>` reference.
 * For local assets: checks IndexedDB first (syncing up in the background if not yet in cloud),
 * then falls back to fetching from S3/Backblaze B2 when signed in on another device.
 */
export async function resolveNoteImage(rawUrl: string): Promise<ResolvedImageResult | null> {
  const checked = sanitizeImageUrl(rawUrl);
  if (!checked.valid) return null;

  if (checked.kind === 'external') {
    return {
      src: checked.normalized,
      isLocalAsset: false,
      syncedToCloud: true,
      source: 'external',
    };
  }

  const assetId = checked.assetId!;
  const local = await getAssetFromDb(assetId);
  if (local) {
    const src = getCachedObjectUrl(assetId, local.blob);
    const synced = local.syncedToCloud;
    if (!synced && auth.currentUser && !isNavigatorOffline()) {
      // opportunistically sync unsynced local assets once online & configured
      void uploadAssetToCloud(local);
    }
    return {
      src,
      isLocalAsset: true,
      syncedToCloud: synced,
      source: 'indexeddb',
    };
  }

  const remote = await downloadAssetFromCloud(assetId);
  if (remote) {
    return {
      src: getCachedObjectUrl(assetId, remote.blob),
      isLocalAsset: true,
      syncedToCloud: true,
      source: 'cloud',
    };
  }

  return null;
}

export async function syncLocalAssetNow(rawUrl: string): Promise<boolean> {
  const assetId = extractAssetId(rawUrl);
  if (!assetId) return false;
  const local = await getAssetFromDb(assetId);
  if (!local) return false;
  if (local.syncedToCloud) return true;
  return uploadAssetToCloud(local);
}

/**
 * Finds all locally stored images in IndexedDB that haven't been uploaded to cloud storage yet
 * (e.g. captured while offline) and syncs them sequentially once online and signed in.
 */
export async function syncAllPendingMediaAssets(options?: {
  forceStatusCheck?: boolean;
}): Promise<{ attempted: number; synced: number; remaining: number }> {
  if (isNavigatorOffline() || !auth.currentUser) {
    return { attempted: 0, synced: 0, remaining: 0 };
  }

  if (inFlightBatchSync) {
    return inFlightBatchSync;
  }

  inFlightBatchSync = (async () => {
    const unsynced = await getAllUnsyncedAssets();
    if (unsynced.length === 0) {
      return { attempted: 0, synced: 0, remaining: 0 };
    }

    const configured = await checkCloudMediaStatus(options?.forceStatusCheck ?? true);
    if (!configured) {
      return { attempted: 0, synced: 0, remaining: unsynced.length };
    }

    let attempted = 0;
    let synced = 0;
    for (const asset of unsynced) {
      if (isNavigatorOffline() || !auth.currentUser) break;
      attempted += 1;
      const ok = await uploadAssetToCloud(asset);
      if (ok) synced += 1;
    }

    return {
      attempted,
      synced,
      remaining: Math.max(0, unsynced.length - synced),
    };
  })();

  try {
    return await inFlightBatchSync;
  } finally {
    inFlightBatchSync = null;
  }
}
