/**
 * Pure, DOM-free tag normalization, deduplication, and extraction helpers
 * shared across editor, renderers, frontmatter, and AI edit validation.
 */

export const MAX_TAG_LENGTH = 64;
export const MAX_INLINE_TAGS_PER_NOTE = 50;

export const INLINE_TAG_CLASS =
  'inline-block rounded-md bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] px-1.5 py-[0.06em] text-[0.88em] font-medium leading-[1.35] align-baseline';

const TAG_BODY_STICKY_RE = /[\p{L}\p{N}\p{M}_/-]+/yu;
const NON_TAG_CHARS_RE = /[^\p{L}\p{N}_/-]+/gu;
const HAS_NON_DIGIT_RE = /[^\p{N}]/u;
const BARE_URL_STICKY_RE = /(?:https?:\/\/|mailto:)[^\s<>)\]]+/yi;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/;

export interface InlineTagMatch {
  start: number;
  end: number;
  raw: string;
  tag: string;
}

/**
 * Normalizes a raw tag string:
 * - trim
 * - strip leading '#'
 * - lowercase
 * - collapse inner whitespace to '-'
 * - keep only Unicode letters, digits, '_', '-', '/'
 * - collapse repeated '/'
 * - strip leading/trailing '/' and '-'
 * - max 64 chars
 * - must contain at least one non-digit (so #123 is not a tag)
 * - returns '' if invalid
 */
export function normalizeTag(raw: string): string {
  if (typeof raw !== 'string') return '';
  let s = raw.normalize('NFC').trim();
  if (!s) return '';
  s = s.replace(/^#+/, '').trim();
  if (!s) return '';
  s = s.toLowerCase();
  s = s.replace(/\s+/g, '-');
  s = s.replace(NON_TAG_CHARS_RE, '');
  s = s.replace(/\/+/g, '/');
  s = s.replace(/^[-/]+|[-/]+$/g, '');
  if (!s || s.length > MAX_TAG_LENGTH) return '';
  if (!HAS_NON_DIGIT_RE.test(s)) return '';
  return s;
}

/**
 * Case-insensitively deduplicates tags, keeping the first occurrence's normalized form.
 */
export function dedupeTags(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const normalized = normalizeTag(item);
    if (!normalized) continue;
    if (!seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Checks whether a single whitespace-delimited token (e.g. `#physics`) is a valid
 * single-`#` inline tag (starts with exactly one `#`, followed solely by tag characters
 * that normalize to a valid tag).
 */
export function isValidSingleHashTagToken(token: string): boolean {
  if (!token || !token.startsWith('#') || token.startsWith('##')) return false;
  TAG_BODY_STICKY_RE.lastIndex = 1;
  const match = TAG_BODY_STICKY_RE.exec(token);
  if (!match || 1 + match[0].length !== token.length) return false;
  return normalizeTag(match[0]) !== '';
}

/**
 * Matches a valid inline `#tag` starting at `hashIndex` in `text`.
 * Requires `#` to be at line start or preceded by whitespace, not escaped (`\#`),
 * and immediately followed by valid tag characters that normalize to a valid tag.
 */
export function matchInlineTagAt(
  text: string,
  hashIndex: number,
  prevCharOverride?: string
): InlineTagMatch | null {
  if (hashIndex < 0 || hashIndex >= text.length || text[hashIndex] !== '#') {
    return null;
  }

  const prevChar = hashIndex > 0 ? text[hashIndex - 1] : prevCharOverride;
  if (prevChar !== undefined && !/\s/.test(prevChar)) {
    return null;
  }

  TAG_BODY_STICKY_RE.lastIndex = hashIndex + 1;
  const bodyMatch = TAG_BODY_STICKY_RE.exec(text);
  if (!bodyMatch || bodyMatch[0].length === 0) {
    return null;
  }

  const rawBody = bodyMatch[0];
  const normalized = normalizeTag(rawBody);
  if (!normalized) {
    return null;
  }

  const end = hashIndex + 1 + rawBody.length;
  return {
    start: hashIndex,
    end,
    raw: text.slice(hashIndex, end),
    tag: normalized,
  };
}

/**
 * Finds the next valid inline `#tag` within a single line/segment, skipping
 * escaped characters (`\#`), HTML comments (`<!-- ... -->`), and bare URLs.
 * Used by inline renderers alongside their own code/math/link/wiki-link tokenizers.
 */
export function findNextInlineTagInLine(
  text: string,
  prevChar?: string
): InlineTagMatch | null {
  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    // Escaped character
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }

    // HTML comment <!-- ... -->
    if (ch === '<' && text.startsWith('<!--', i)) {
      const closeIdx = text.indexOf('-->', i + 4);
      if (closeIdx !== -1) {
        i = closeIdx + 3;
        continue;
      }
      return null;
    }

    // Bare URL (http://, https://, mailto:)
    if (ch === 'h' || ch === 'H' || ch === 'm' || ch === 'M') {
      const before = i > 0 ? text[i - 1] : prevChar;
      if (before === undefined || /[\s(<[]/.test(before)) {
        BARE_URL_STICKY_RE.lastIndex = i;
        const urlMatch = BARE_URL_STICKY_RE.exec(text);
        if (urlMatch) {
          i += urlMatch[0].length;
          continue;
        }
      }
    }

    if (ch === '#') {
      const matched = matchInlineTagAt(text, i, i === 0 ? prevChar : undefined);
      if (matched) return matched;
    }

    i += 1;
  }

  return null;
}

function findFrontmatterEndLine(lines: string[]): number {
  if (lines.length < 2 || lines[0].trim() !== '---') return -1;
  for (let j = 1; j < lines.length; j += 1) {
    const trimmed = lines[j].trim();
    if (trimmed === '---' || trimmed === '...') {
      return j;
    }
    const looksLikeYaml =
      trimmed === '' ||
      trimmed.startsWith('#') ||
      /^[A-Za-z0-9_.\- ]+\s*:/.test(lines[j]) ||
      /^\s*-\s*/.test(lines[j]);
    if (!looksLikeYaml) return -1;
  }
  return -1;
}

function unquoteYamlScalar(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    const quote = trimmed[0];
    let inner = trimmed.slice(1, -1);
    if (quote === '"') {
      inner = inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else {
      inner = inner.replace(/''/g, "'");
    }
    return inner.trim();
  }
  return trimmed;
}

function splitCommaRespectingQuotes(input: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quote !== null) {
      if (quote === '"' && ch === '\\' && i + 1 < input.length) {
        current += ch + input[i + 1];
        i += 1;
        continue;
      }
      if (quote === "'" && ch === "'" && input[i + 1] === "'") {
        current += "''";
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      current += ch;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (ch === ',') {
      parts.push(current);
      current = '';
      continue;
    }

    current += ch;
  }

  parts.push(current);
  return parts;
}

function findClosingLinkDestination(line: string, openParenIdx: number): number {
  let j = openParenIdx + 1;
  while (j < line.length && (line[j] === ' ' || line[j] === '\t')) {
    j += 1;
  }
  if (j < line.length && line[j] === '<') {
    const closeAngle = line.indexOf('>', j + 1);
    if (closeAngle !== -1) {
      const closeParen = line.indexOf(')', closeAngle + 1);
      if (closeParen !== -1) return closeParen;
    }
  }
  let depth = 1;
  for (let k = openParenIdx + 1; k < line.length; k += 1) {
    const c = line[k];
    if (c === '\\') {
      k += 1;
      continue;
    }
    if (c === '(') {
      depth += 1;
    } else if (c === ')') {
      depth -= 1;
      if (depth === 0) return k;
    }
  }
  return -1;
}

/**
 * Extracts inline `#tags` from Markdown body, scanning strictly outside:
 * frontmatter, fenced code (``` and ~~~), inline code spans, $$ blocks,
 * inline $...$, HTML comments, link destinations, bare URLs, and [[wiki-links]].
 * Normalized, deduplicated, and capped at 50 per note.
 */
export function extractInlineTags(content: string): string[] {
  if (typeof content !== 'string' || !content) return [];

  const normalizedContent = content.replace(/\r\n?/g, '\n');
  const lines = normalizedContent.split('\n');

  let startLine = 0;
  const fmEnd = findFrontmatterEndLine(lines);
  if (fmEnd !== -1) {
    startLine = fmEnd + 1;
  }

  const seen = new Set<string>();
  const result: string[] = [];

  let openFenceChar: '`' | '~' | null = null;
  let openFenceLen = 0;
  let inMathBlock = false;
  let inHtmlComment = false;

  for (let lineIdx = startLine; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    const trimmed = line.trim();

    if (openFenceChar !== null) {
      if (
        trimmed.length >= openFenceLen &&
        trimmed.split('').every((c) => c === openFenceChar)
      ) {
        openFenceChar = null;
        openFenceLen = 0;
      }
      continue;
    }

    if (inMathBlock) {
      if (trimmed === '$$' || trimmed.endsWith('$$')) {
        inMathBlock = false;
      }
      continue;
    }

    if (!inHtmlComment) {
      const fenceMatch = line.match(FENCE_OPEN_RE);
      if (fenceMatch) {
        const fc = fenceMatch[1][0] as '`' | '~';
        const flen = fenceMatch[1].length;
        const info = line.slice((fenceMatch.index ?? 0) + fenceMatch[0].length);
        if (fc !== '`' || !info.includes('`')) {
          openFenceChar = fc;
          openFenceLen = flen;
          continue;
        }
      }

      if (trimmed === '$$') {
        inMathBlock = true;
        continue;
      }
      if (trimmed.startsWith('$$') && trimmed.length > 2) {
        const closingIdx = trimmed.indexOf('$$', 2);
        if (closingIdx === -1) {
          inMathBlock = true;
          continue;
        }
        // Single-line $$ ... $$ block on its own line
        if (closingIdx === trimmed.length - 2) {
          continue;
        }
      }
    }

    // Reference link definition: `[label]: destination` — skip destination
    let scanStart = 0;
    if (!inHtmlComment) {
      const refDefMatch = /^ {0,3}\[[^\]]+\]:\s*\S+/.exec(line);
      if (refDefMatch) {
        scanStart = refDefMatch[0].length;
      }
    }

    let i = scanStart;
    while (i < line.length) {
      if (inHtmlComment) {
        const closeIdx = line.indexOf('-->', i);
        if (closeIdx === -1) {
          i = line.length;
        } else {
          inHtmlComment = false;
          i = closeIdx + 3;
        }
        continue;
      }

      const ch = line[i];

      // HTML comment start
      if (ch === '<' && line.startsWith('<!--', i)) {
        const closeIdx = line.indexOf('-->', i + 4);
        if (closeIdx === -1) {
          inHtmlComment = true;
          i = line.length;
        } else {
          i = closeIdx + 3;
        }
        continue;
      }

      // Escaped character (including \#, \$, \`, \[)
      if (ch === '\\' && i + 1 < line.length) {
        i += 2;
        continue;
      }

      // Inline code span (`...` or ``...``)
      if (ch === '`') {
        let tickLen = 1;
        while (i + tickLen < line.length && line[i + tickLen] === '`') {
          tickLen += 1;
        }
        const closingFence = '`'.repeat(tickLen);
        let searchFrom = i + tickLen;
        let closeIdx = -1;
        while (searchFrom < line.length) {
          const cand = line.indexOf(closingFence, searchFrom);
          if (cand === -1) break;
          const beforeOk = cand === 0 || line[cand - 1] !== '`';
          const afterOk = cand + tickLen >= line.length || line[cand + tickLen] !== '`';
          if (beforeOk && afterOk) {
            closeIdx = cand;
            break;
          }
          searchFrom = cand + 1;
        }
        if (closeIdx !== -1) {
          i = closeIdx + tickLen;
          continue;
        }
        i += tickLen;
        continue;
      }

      // Inline display math $$...$$ on a line with surrounding text
      if (ch === '$' && line[i + 1] === '$') {
        const closeIdx = line.indexOf('$$', i + 2);
        if (closeIdx > i + 2) {
          i = closeIdx + 2;
          continue;
        }
      }

      // Inline math $...$
      if (ch === '$' && line[i + 1] !== '$') {
        let closeIdx = -1;
        for (let k = i + 1; k < line.length; k += 1) {
          if (line[k] === '\\') {
            k += 1;
            continue;
          }
          if (line[k] === '$') {
            closeIdx = k;
            break;
          }
        }
        if (closeIdx > i + 1 && line.slice(i + 1, closeIdx).trim().length > 0) {
          i = closeIdx + 1;
          continue;
        }
      }

      // Wiki-links [[...]]
      if (ch === '[' && line[i + 1] === '[') {
        const closeWiki = line.indexOf(']]', i + 2);
        if (closeWiki > i + 2) {
          i = closeWiki + 2;
          continue;
        }
      }

      // Markdown link/image destination: `](destination)`
      if (ch === ']' && line[i + 1] === '(') {
        const closeParen = findClosingLinkDestination(line, i + 1);
        if (closeParen !== -1) {
          i = closeParen + 1;
          continue;
        }
      }

      // Bare URLs (http://, https://, mailto:)
      if (ch === 'h' || ch === 'H' || ch === 'm' || ch === 'M') {
        const before = i > 0 ? line[i - 1] : undefined;
        if (before === undefined || /[\s(<[]/.test(before)) {
          BARE_URL_STICKY_RE.lastIndex = i;
          const urlMatch = BARE_URL_STICKY_RE.exec(line);
          if (urlMatch) {
            i += urlMatch[0].length;
            continue;
          }
        }
      }

      // Inline tag candidate
      if (ch === '#') {
        const matched = matchInlineTagAt(line, i);
        if (matched) {
          if (!seen.has(matched.tag)) {
            seen.add(matched.tag);
            result.push(matched.tag);
            if (result.length >= MAX_INLINE_TAGS_PER_NOTE) {
              return result;
            }
          }
          i = matched.end;
          continue;
        }
      }

      i += 1;
    }
  }

  return result;
}

/**
 * Extracts normalized, deduplicated tags from leading YAML frontmatter's `tags` key
 * (case-insensitive), accepting a YAML block list, flow list (`[a, b]`), or
 * comma-separated string.
 */
export function extractFrontmatterTags(content: string): string[] {
  if (typeof content !== 'string' || !content) return [];
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const fmEnd = findFrontmatterEndLine(lines);
  if (fmEnd === -1) return [];

  const innerLines = lines.slice(1, fmEnd);
  const collected: string[] = [];

  let i = 0;
  while (i < innerLines.length) {
    const line = innerLines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i += 1;
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_.\- ]+?)\s*:\s*(.*)$/);
    if (!kvMatch) {
      i += 1;
      continue;
    }

    const key = kvMatch[1].trim().toLowerCase();
    const rest = kvMatch[2].trim();

    if (key !== 'tags') {
      // Skip any block list belonging to a different key
      if (rest === '') {
        let j = i + 1;
        while (j < innerLines.length && /^\s*-\s*/.test(innerLines[j])) {
          j += 1;
        }
        i = j;
        continue;
      }
      i += 1;
      continue;
    }

    // Form 1: YAML block list
    if (rest === '' && i + 1 < innerLines.length && /^\s*-\s*/.test(innerLines[i + 1])) {
      let j = i + 1;
      while (j < innerLines.length && /^\s*-\s*(.*)$/.test(innerLines[j])) {
        const itemMatch = innerLines[j].match(/^\s*-\s*(.*)$/);
        if (itemMatch) {
          const val = unquoteYamlScalar(itemMatch[1]);
          if (val) collected.push(val);
        }
        j += 1;
      }
      i = j;
      continue;
    }

    // Form 2: YAML flow list `[a, b]`
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inside = rest.slice(1, -1).trim();
      if (inside) {
        for (const part of splitCommaRespectingQuotes(inside)) {
          const val = unquoteYamlScalar(part);
          if (val) collected.push(val);
        }
      }
      i += 1;
      continue;
    }

    // Form 3: comma-separated string (or single tag scalar)
    if (rest !== '') {
      const unquoted = unquoteYamlScalar(rest);
      for (const part of splitCommaRespectingQuotes(unquoted)) {
        const val = unquoteYamlScalar(part);
        if (val) collected.push(val);
      }
    }

    i += 1;
  }

  return dedupeTags(collected);
}

/**
 * Union of frontmatter tags and inline tags, normalized and deduplicated.
 */
export function extractAllTags(content: string): string[] {
  return dedupeTags([...extractFrontmatterTags(content), ...extractInlineTags(content)]);
}
