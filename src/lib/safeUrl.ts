const ALLOWED_LINK_SCHEMES = new Set(['http:', 'https:', 'mailto:']);

export interface SanitizeLinkOptions {
  /**
   * When true, permits same-origin relative URLs (`/path`, `./path`, `../path`) and `#anchor`
   * fragments (used by the editor). Protocol-relative URLs (`//example.com`) are always rejected.
   * Defaults to false (strict absolute http/https/mailto only, used by public shared pages).
   */
  allowRelative?: boolean;
}

/**
 * Extracts the URL target from the inside of a Markdown link `(... )`, stripping an optional
 * trailing quoted title (`"..."` or `'...'`) without breaking control-character obfuscation detection.
 */
export function extractMarkdownLinkTarget(rawInsideParens: string): string {
  return rawInsideParens.trim().replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, '');
}

/**
 * Single shared link URL allowlist for both the editor and the public shared note renderer.
 * - Strips ASCII control characters (tabs, newlines, NUL, etc.) and trims surrounding whitespace
 *   so obfuscated schemes like `" javascript:"` or `"java\tscript:"` cannot bypass validation.
 * - Allows only `http:`, `https:`, and `mailto:` (case-insensitive).
 * - Optionally permits relative paths (`/`, `./`, `../`) and `#anchors` (never `//` protocol-relative).
 * - Returns `null` for any disallowed scheme (`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`, etc.).
 */
export function sanitizeLinkHref(
  rawUrl: string,
  options: SanitizeLinkOptions = {}
): string | null {
  if (typeof rawUrl !== 'string') return null;

  const allowRelative = options.allowRelative === true;

  // Strip ASCII control characters (C0 + DEL) and trim whitespace before checking scheme
  const cleaned = extractMarkdownLinkTarget(rawUrl)
    .replace(/[\u0000-\u001f\u007f]+/g, '')
    .trim();

  if (!cleaned) return null;

  if (allowRelative) {
    if (cleaned.startsWith('#')) {
      return cleaned;
    }
    if (
      (cleaned.startsWith('/') && !cleaned.startsWith('//') && !cleaned.startsWith('/\\')) ||
      cleaned.startsWith('./') ||
      cleaned.startsWith('../')
    ) {
      return cleaned;
    }
  }

  try {
    const parsed = new URL(cleaned);
    if (!ALLOWED_LINK_SCHEMES.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}
