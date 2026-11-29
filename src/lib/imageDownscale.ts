export interface DownscaledImageResult {
  id: string;
  name: string;
  mimeType: 'image/jpeg';
  dataUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
}

const DEFAULT_MAX_DIMENSION_PX = 1600;
const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_INPUT_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function makeImageDraftId(): string {
  return `img_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

async function hasValidRasterMagicBytes(file: File): Promise<boolean> {
  try {
    const slice = await file.slice(0, 12).arrayBuffer();
    const bytes = new Uint8Array(slice);
    if (bytes.length < 12) return false;

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return true;
    }

    // JPEG: FF D8 FF
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return true;
    }

    // WebP: RIFF....WEBP
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function loadFileAsHtmlImage(file: File): Promise<{
  source: HTMLImageElement;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        cleanup: () => URL.revokeObjectURL(objectUrl),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode image file.'));
    };
    img.src = objectUrl;
  });
}

async function decodeImageSource(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall through to HTMLImageElement
    }
  }
  return loadFileAsHtmlImage(file);
}

function estimateBase64Bytes(dataUrl: string): number {
  const idx = dataUrl.indexOf(',');
  const b64 = idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

/**
 * Downscales a user-selected photo in the browser to at most `maxDimensionPx` (default 1600px)
 * on its longest edge and encodes it as JPEG so multi-photo requests stay fast and well under
 * the server's 8 MB JSON payload limit.
 *
 * Also checks raster magic bytes client-side so invalid/renamed non-image files fail immediately
 * with a clear message (the server independently re-verifies magic bytes before spending credits).
 */
export async function downscaleImageForVision(
  file: File,
  options?: { maxDimensionPx?: number; maxBytes?: number }
): Promise<DownscaledImageResult> {
  const maxDim = options?.maxDimensionPx ?? DEFAULT_MAX_DIMENSION_PX;
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_BYTES;

  const magicValid = await hasValidRasterMagicBytes(file);
  if (!magicValid) {
    throw new Error(
      `"${file.name}" is not a valid PNG, JPEG, or WebP image.`
    );
  }

  if (file.type && !ALLOWED_INPUT_MIMES.has(file.type.toLowerCase())) {
    // Magic bytes passed, so allow even if browser omitted or mislabelled MIME,
    // except explicitly unsupported types like image/gif caught above by magic check.
  }

  const decoded = await decodeImageSource(file);
  try {
    const { width: srcW, height: srcH, source } = decoded;
    if (!srcW || !srcH) {
      throw new Error(`"${file.name}" has invalid image dimensions.`);
    }

    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image processing.');
    }

    // Fill white background before drawing so transparent PNGs/WebPs render cleanly as JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(source, 0, 0, targetW, targetH);

    let quality = 0.85;
    let dataUrl = canvas.toDataURL('image/jpeg', quality);
    let sizeBytes = estimateBase64Bytes(dataUrl);

    if (sizeBytes > maxBytes) {
      quality = 0.72;
      dataUrl = canvas.toDataURL('image/jpeg', quality);
      sizeBytes = estimateBase64Bytes(dataUrl);
    }

    if (sizeBytes > maxBytes) {
      throw new Error(
        `"${file.name}" still exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit after resizing.`
      );
    }

    return {
      id: makeImageDraftId(),
      name: file.name,
      mimeType: 'image/jpeg',
      dataUrl,
      sizeBytes,
      width: targetW,
      height: targetH,
    };
  } finally {
    decoded.cleanup();
  }
}
