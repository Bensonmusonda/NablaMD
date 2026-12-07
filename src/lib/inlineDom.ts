import {
  findNextInlineTagInLine,
  INLINE_TAG_CLASS,
  normalizeTag,
} from '../../shared/tags';
import {
  CompiledPlugin,
  formatMathText,
  PLUGIN_ACCENT_STYLES,
  sanitizeHref,
} from './pluginEngine';
import { renderMathHtml } from './mathRender';
import { SyntaxPlugin } from '../types/folio';

export interface InlineToken {
  kind: 'text' | 'bold' | 'italic' | 'code' | 'strike' | 'link' | 'plugin' | 'tag';
  raw: string;
  prefix: string;
  inner: string;
  suffix: string;
  url?: string;
  plugin?: SyntaxPlugin;
  groups?: string[];
}

interface RawMatchCandidate {
  index: number;
  length: number;
  kind: InlineToken['kind'];
  prefix: string;
  inner: string;
  suffix: string;
  url?: string;
  plugin?: SyntaxPlugin;
  groups?: string[];
  fullMatch: string;
}

function findNextInlineMatch(
  text: string,
  inlinePlugins: CompiledPlugin[],
  prevChar?: string
): RawMatchCandidate | null {
  let best: RawMatchCandidate | null = null;

  const consider = (cand: RawMatchCandidate) => {
    if (cand.length <= 0) return;
    if (!best || cand.index < best.index) {
      best = cand;
    }
  };

  const codeMatch = /`([^`\n]+)`/.exec(text);
  if (codeMatch) {
    consider({
      index: codeMatch.index,
      length: codeMatch[0].length,
      kind: 'code',
      prefix: '`',
      inner: codeMatch[1],
      suffix: '`',
      fullMatch: codeMatch[0],
    });
  }

  const linkMatch = /\[([^\]]+)\]\(([^)\n]+)\)/.exec(text);
  if (linkMatch) {
    consider({
      index: linkMatch.index,
      length: linkMatch[0].length,
      kind: 'link',
      prefix: '[',
      inner: linkMatch[1],
      suffix: `](${linkMatch[2]})`,
      url: linkMatch[2],
      fullMatch: linkMatch[0],
    });
  }

  const boldMatch = /\*\*([^\n*]+?)\*\*|__([^\n_]+?)__/.exec(text);
  if (boldMatch) {
    const marker = boldMatch[0].startsWith('__') ? '__' : '**';
    consider({
      index: boldMatch.index,
      length: boldMatch[0].length,
      kind: 'bold',
      prefix: marker,
      inner: boldMatch[1] || boldMatch[2] || '',
      suffix: marker,
      fullMatch: boldMatch[0],
    });
  }

  const italicMatch = /(?:^|[^*])\*([^\n*]+?)\*(?!\*)|(?:^|[^_])_([^\n_]+?)_(?!_)/.exec(text);
  if (italicMatch) {
    const lead = italicMatch[0].startsWith('*') || italicMatch[0].startsWith('_') ? 0 : 1;
    const full = italicMatch[0].slice(lead);
    const marker = full.startsWith('_') ? '_' : '*';
    consider({
      index: italicMatch.index + lead,
      length: full.length,
      kind: 'italic',
      prefix: marker,
      inner: italicMatch[1] || italicMatch[2] || '',
      suffix: marker,
      fullMatch: full,
    });
  }

  const strikeMatch = /~~([^\n~]+?)~~/.exec(text);
  if (strikeMatch) {
    consider({
      index: strikeMatch.index,
      length: strikeMatch[0].length,
      kind: 'strike',
      prefix: '~~',
      inner: strikeMatch[1],
      suffix: '~~',
      fullMatch: strikeMatch[0],
    });
  }

  for (const compiled of inlinePlugins) {
    compiled.regex.lastIndex = 0;
    const pMatch = compiled.regex.exec(text);
    if (pMatch && pMatch[0].length > 0) {
      const full = pMatch[0];
      const captured = pMatch[1] ?? full;
      const capPos = full.indexOf(captured);
      const prefix = capPos >= 0 ? full.slice(0, capPos) : '';
      const suffix = capPos >= 0 ? full.slice(capPos + captured.length) : '';
      consider({
        index: pMatch.index,
        length: full.length,
        kind: 'plugin',
        prefix,
        inner: captured,
        suffix,
        plugin: compiled.plugin,
        groups: pMatch.slice(1),
        fullMatch: full,
      });
    }
  }

  const tagMatch = findNextInlineTagInLine(text, prevChar);
  if (tagMatch) {
    consider({
      index: tagMatch.start,
      length: tagMatch.raw.length,
      kind: 'tag',
      prefix: '',
      inner: tagMatch.raw,
      suffix: '',
      fullMatch: tagMatch.raw,
    });
  }

  return best;
}

export function tokenizeInlineMarkdown(
  text: string,
  inlinePlugins: CompiledPlugin[]
): InlineToken[] {
  if (!text) return [];
  const tokens: InlineToken[] = [];
  let cursor = 0;
  let guard = 0;

  while (cursor < text.length && guard < 240) {
    guard += 1;
    const remaining = text.slice(cursor);
    const prevChar = cursor > 0 ? text[cursor - 1] : undefined;
    const chosen = findNextInlineMatch(remaining, inlinePlugins, prevChar);

    if (!chosen) {
      tokens.push({
        kind: 'text',
        raw: remaining,
        prefix: '',
        inner: remaining,
        suffix: '',
      });
      break;
    }

    if (chosen.index > 0) {
      const plain = remaining.slice(0, chosen.index);
      tokens.push({
        kind: 'text',
        raw: plain,
        prefix: '',
        inner: plain,
        suffix: '',
      });
    }

    tokens.push({
      kind: chosen.kind,
      raw: chosen.fullMatch,
      prefix: chosen.prefix,
      inner: chosen.inner,
      suffix: chosen.suffix,
      url: chosen.url,
      plugin: chosen.plugin,
      groups: chosen.groups,
    });

    cursor += chosen.index + chosen.length;
  }

  return tokens;
}

function getCollapsedTokenDisplayClass(token: InlineToken): string {
  if (token.kind === 'bold') return 'font-semibold text-[#111111] sepia:text-[#1C140C] dark:text-white';
  if (token.kind === 'italic') return 'italic';
  if (token.kind === 'strike') return 'line-through text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]';
  if (token.kind === 'code') {
    return 'font-mono text-[0.87em] px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7]';
  }
  if (token.kind === 'link') {
    return 'text-[var(--folio-accent-fg)] underline decoration-current/40 underline-offset-[3px] hover:decoration-current cursor-pointer';
  }
  if (token.kind === 'tag') {
    return INLINE_TAG_CLASS;
  }
  if (token.kind === 'plugin' && token.plugin) {
    const styles = PLUGIN_ACCENT_STYLES[token.plugin.accentColor] || PLUGIN_ACCENT_STYLES.blue;
    switch (token.plugin.templateType) {
      case 'wikilink':
        return 'inline font-medium underline decoration-current/45 underline-offset-[3px] hover:decoration-current text-[var(--folio-accent-fg)] cursor-pointer';
      case 'highlight':
        return `px-1 py-0.5 rounded-sm font-normal ${styles.highlightBg}`;
      case 'math':
        return 'nabla-inline-math px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]';
      case 'underline':
        return `underline decoration-2 underline-offset-4 ${styles.accentText}`;
      case 'badge':
        return `inline-block font-mono text-[0.82em] font-medium px-1.5 py-0.5 rounded ${styles.surface} ${styles.accentText}`;
      default:
        return `px-1.5 py-0.5 rounded ${styles.surface} ${styles.text}`;
    }
  }
  return '';
}

function createCollapsedTokenElement(
  doc: Document,
  token: InlineToken,
  tokenIdx: number
): HTMLElement {
  const cls = getCollapsedTokenDisplayClass(token);

  if (token.kind === 'plugin' && token.plugin) {
    const el = doc.createElement(token.plugin.templateType === 'highlight' ? 'mark' : 'span');
    el.setAttribute('data-token-idx', String(tokenIdx));
    el.setAttribute('data-md', 'plugin');
    el.setAttribute('data-plugin-id', token.plugin.id);
    el.setAttribute('data-template', token.plugin.templateType);
    el.setAttribute('data-raw', token.raw);
    el.setAttribute('data-prefix-len', String(token.prefix.length));
    el.className = cls;

    if (token.plugin.templateType === 'math') {
      const { html } = renderMathHtml(token.inner, false);
      if (html) {
        el.innerHTML = html;
      } else {
        el.textContent = formatMathText(token.inner);
      }
    } else if (token.plugin.templateType === 'badge') {
      el.textContent = token.plugin.labelPrefix
        ? `${token.plugin.labelPrefix}: ${token.raw}`
        : token.raw;
    } else if (token.plugin.templateType === 'wikilink') {
      el.setAttribute('data-target', token.inner);
      el.textContent = token.plugin.labelPrefix
        ? `${token.plugin.labelPrefix} ${token.inner}`
        : token.inner;
    } else {
      el.textContent = token.plugin.labelPrefix
        ? `${token.plugin.labelPrefix}: ${token.inner}`
        : token.inner;
    }
    return el;
  }

  if (token.kind === 'link') {
    const safeUrl = sanitizeHref(token.url || '');
    if (safeUrl) {
      const el = doc.createElement('a');
      el.setAttribute('data-token-idx', String(tokenIdx));
      el.setAttribute('data-md', 'link');
      el.setAttribute('data-raw', token.raw);
      el.setAttribute('data-prefix-len', String(token.prefix.length));
      el.setAttribute('data-href', safeUrl);
      el.href = safeUrl;
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
      el.title = `Click to edit · Cmd/Ctrl+Click to open ${safeUrl}`;
      el.className = cls;
      el.textContent = token.inner;
      return el;
    }
    const plainEl = doc.createElement('span');
    plainEl.setAttribute('data-token-idx', String(tokenIdx));
    plainEl.setAttribute('data-md', 'link');
    plainEl.setAttribute('data-raw', token.raw);
    plainEl.setAttribute('data-prefix-len', String(token.prefix.length));
    plainEl.textContent = token.inner;
    return plainEl;
  }

  if (token.kind === 'tag') {
    const el = doc.createElement('span');
    el.setAttribute('data-token-idx', String(tokenIdx));
    el.setAttribute('data-md', 'tag');
    el.setAttribute('data-tag', normalizeTag(token.raw));
    el.setAttribute('data-raw', token.raw);
    el.setAttribute('data-prefix-len', '0');
    el.className = cls;
    el.textContent = token.inner;
    return el;
  }

  const tagMap: Record<string, string> = {
    bold: 'strong',
    italic: 'em',
    code: 'code',
    strike: 'del',
  };
  const el = doc.createElement(tagMap[token.kind] || 'span');
  el.setAttribute('data-token-idx', String(tokenIdx));
  el.setAttribute('data-md', token.kind);
  el.setAttribute('data-raw', token.raw);
  el.setAttribute('data-prefix-len', String(token.prefix.length));
  el.className = cls;
  el.textContent = token.inner;
  return el;
}

function createExpandedTokenElement(
  doc: Document,
  token: InlineToken,
  tokenIdx: number
): HTMLElement {
  const wrapper = doc.createElement('span');
  wrapper.setAttribute('data-token-idx', String(tokenIdx));
  wrapper.setAttribute('data-md-active', 'true');
  wrapper.className = getCollapsedTokenDisplayClass(token);

  const syntaxClass =
    token.kind === 'code'
      ? 'text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] font-normal select-text'
      : 'text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] font-normal font-mono text-[0.9em]';

  if (token.prefix) {
    const pre = doc.createElement('span');
    pre.className = syntaxClass;
    pre.textContent = token.prefix;
    wrapper.appendChild(pre);
  }

  wrapper.appendChild(doc.createTextNode(token.inner));

  if (token.suffix) {
    const suf = doc.createElement('span');
    suf.className = syntaxClass;
    suf.textContent = token.suffix;
    wrapper.appendChild(suf);
  }

  // Attach a non-editable quick-open action chip for expanded wiki-links & external links
  if (token.kind === 'plugin' && token.plugin?.templateType === 'wikilink') {
    const openBtn = doc.createElement('button');
    openBtn.type = 'button';
    openBtn.setAttribute('contenteditable', 'false');
    openBtn.setAttribute('data-wikilink-open', token.inner);
    openBtn.title = `Open "${token.inner}"`;
    openBtn.className =
      'ml-1.5 inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-sans font-semibold bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] hover:opacity-85 active:scale-95 no-underline select-none cursor-pointer transition-all';
    openBtn.textContent = 'Open ↗';
    wrapper.appendChild(openBtn);
  } else if (token.kind === 'link') {
    const safeUrl = sanitizeHref(token.url || '');
    if (safeUrl) {
      const openLink = doc.createElement('a');
      openLink.href = safeUrl;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.setAttribute('contenteditable', 'false');
      openLink.setAttribute('data-link-open', 'true');
      openLink.title = `Open ${safeUrl}`;
      openLink.className =
        'ml-1.5 inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-sans font-semibold bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] hover:opacity-85 active:scale-95 no-underline select-none cursor-pointer transition-all';
      openLink.textContent = 'Open ↗';
      wrapper.appendChild(openLink);
    }
  }

  return wrapper;
}

/**
 * Builds the DOM fragment for a line of markdown where:
 * - Every inactive token stays cleanly rendered (no syntax markers shown)
 * - Only `activeTokenIdx` (the specific token where the user clicked/placed caret)
 *   expands to reveal its raw markdown delimiters!
 */
export function buildCaretAwareDomFragment(
  doc: Document,
  text: string,
  inlinePlugins: CompiledPlugin[],
  activeTokenIdx: number | null,
  blockPrefixLen = 0
): { fragment: DocumentFragment; tokens: InlineToken[] } {
  const frag = doc.createDocumentFragment();
  const safePrefixLen = Math.max(0, Math.min(blockPrefixLen, text.length));

  if (safePrefixLen > 0) {
    const prefixSpan = doc.createElement('span');
    prefixSpan.setAttribute('data-block-prefix', 'true');
    prefixSpan.className =
      'font-mono text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] font-normal text-[0.85em]';
    prefixSpan.textContent = text.slice(0, safePrefixLen);
    frag.appendChild(prefixSpan);
  }

  const inlineText = safePrefixLen > 0 ? text.slice(safePrefixLen) : text;
  const tokens = tokenizeInlineMarkdown(inlineText, inlinePlugins);

  tokens.forEach((token, idx) => {
    if (token.kind === 'text') {
      frag.appendChild(doc.createTextNode(token.raw));
    } else if (activeTokenIdx === idx) {
      frag.appendChild(createExpandedTokenElement(doc, token, idx));
    } else {
      frag.appendChild(createCollapsedTokenElement(doc, token, idx));
    }
  });

  return { fragment: frag, tokens };
}

/**
 * Serializes the contentEditable DOM back to canonical markdown.
 * - Collapsed tokens read from their `data-raw` / formatted inner text.
 * - Expanded active tokens (`data-md-active="true"`) read their literal editable text
 *   (excluding any non-editable UI buttons like the wiki-link open arrow).
 */
export function serializeInlineDomToMarkdown(root: HTMLElement): string {
  function walk(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u200B/g, '');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = node as HTMLElement;
    if (
      el.getAttribute('data-wikilink-open') !== null ||
      el.getAttribute('data-link-open') !== null
    ) {
      return '';
    }
    if (el.getAttribute('data-md-active') === 'true') {
      return Array.from(el.childNodes).map(walk).join('');
    }

    const mdType = el.getAttribute('data-md');
    const rawAttr = el.getAttribute('data-raw');

    if (mdType === 'plugin') {
      return rawAttr || (el.textContent || '').replace(/\u200B/g, '');
    }
    if (mdType === 'bold') {
      const inner = Array.from(el.childNodes).map(walk).join('');
      const marker = rawAttr?.startsWith('__') ? '__' : '**';
      return inner ? `${marker}${inner}${marker}` : '';
    }
    if (mdType === 'italic') {
      const inner = Array.from(el.childNodes).map(walk).join('');
      const marker = rawAttr?.startsWith('_') ? '_' : '*';
      return inner ? `${marker}${inner}${marker}` : '';
    }
    if (mdType === 'code') {
      const inner = Array.from(el.childNodes).map(walk).join('');
      return inner ? `\`${inner}\`` : '';
    }
    if (mdType === 'strike') {
      const inner = Array.from(el.childNodes).map(walk).join('');
      return inner ? `~~${inner}~~` : '';
    }
    if (mdType === 'link') {
      const inner = Array.from(el.childNodes).map(walk).join('');
      let href = el.getAttribute('data-href') || el.getAttribute('href') || '';
      if (!href) {
        const raw = el.getAttribute('data-raw') || '';
        const rawMatch = /^\[[^\]]*\]\(([^)\n]*)\)$/.exec(raw);
        if (rawMatch) href = rawMatch[1];
      }
      return `[${inner}](${href})`;
    }
    if (mdType === 'tag') {
      return Array.from(el.childNodes).map(walk).join('');
    }
    if (el.tagName.toLowerCase() === 'br') {
      return '';
    }

    return Array.from(el.childNodes).map(walk).join('');
  }

  return Array.from(root.childNodes).map(walk).join('');
}

/**
 * Maps a DOM caret position inside `root` to the exact character index inside
 * the canonical markdown string (`serializeInlineDomToMarkdown(root)`), AND
 * identifies which token index (if any) currently holds the caret.
 */
export function getMarkdownCaretInfo(root: HTMLElement): {
  mdOffset: number;
  activeTokenIdx: number | null;
} {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0 || !root.contains(sel.anchorNode)) {
    return { mdOffset: 0, activeTokenIdx: null };
  }

  const range = sel.getRangeAt(0);
  return getMarkdownOffsetAtPoint(root, range.startContainer, range.startOffset);
}

export function getMarkdownOffsetAtPoint(
  root: HTMLElement,
  targetNode: Node,
  targetOffset: number
): {
  mdOffset: number;
  activeTokenIdx: number | null;
} {
  if (!root.contains(targetNode)) {
    return { mdOffset: 0, activeTokenIdx: null };
  }

  // Determine which token element contains the caret
  let activeTokenIdx: number | null = null;
  const startEl =
    targetNode.nodeType === Node.ELEMENT_NODE
      ? (targetNode as HTMLElement)
      : targetNode.parentElement;
  const tokenHost = startEl?.closest('[data-token-idx]') as HTMLElement | null;
  if (tokenHost && root.contains(tokenHost)) {
    const parsed = Number(tokenHost.getAttribute('data-token-idx'));
    if (!Number.isNaN(parsed)) activeTokenIdx = parsed;
  }

  // Compute markdown character offset up to (targetNode, targetOffset)
  let mdOffset = 0;
  let found = false;

  function textLenBefore(node: Node): number {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u200B/g, '').length;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return 0;
    const el = node as HTMLElement;
    if (
      el.getAttribute('data-wikilink-open') !== null ||
      el.getAttribute('data-link-open') !== null
    ) {
      return 0;
    }
    return Array.from(el.childNodes).reduce((acc, ch) => acc + textLenBefore(ch), 0);
  }

  function walk(node: Node) {
    if (found) return;

    if (node === targetNode) {
      if (node.nodeType === Node.TEXT_NODE) {
        const slice = (node.textContent || '').slice(0, targetOffset).replace(/\u200B/g, '');
        mdOffset += slice.length;
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const children = Array.from(el.childNodes).slice(0, targetOffset);
        for (const ch of children) {
          mdOffset += walkFullTokenLength(ch);
        }
      }
      found = true;
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      mdOffset += (node.textContent || '').replace(/\u200B/g, '').length;
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (
      el.getAttribute('data-wikilink-open') !== null ||
      el.getAttribute('data-link-open') !== null
    ) {
      return;
    }

    // If caret is inside a collapsed token, account for its exact prefix length
    const mdType = el.getAttribute('data-md');
    const prefixLenAttr = el.getAttribute('data-prefix-len');
    if (mdType && !el.getAttribute('data-md-active') && el.contains(targetNode)) {
      if (el.getAttribute('data-template') === 'math') {
        mdOffset += Number(prefixLenAttr) || 1;
        found = true;
        return;
      }
      if (prefixLenAttr !== null) {
        mdOffset += Number(prefixLenAttr) || 0;
      } else if (mdType === 'bold' || mdType === 'strike') {
        mdOffset += 2;
      } else if (mdType === 'italic' || mdType === 'code' || mdType === 'link') {
        mdOffset += 1;
      }
    }

    if (!el.contains(targetNode)) {
      mdOffset += walkFullTokenLength(el);
      return;
    }

    for (const child of Array.from(el.childNodes)) {
      walk(child);
      if (found) break;
    }
  }

  function walkFullTokenLength(node: Node): number {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u200B/g, '').length;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return 0;
    const el = node as HTMLElement;
    if (
      el.getAttribute('data-wikilink-open') !== null ||
      el.getAttribute('data-link-open') !== null
    ) {
      return 0;
    }
    if (el.getAttribute('data-md-active') === 'true') {
      return textLenBefore(el);
    }
    const mdType = el.getAttribute('data-md');
    const rawAttr = el.getAttribute('data-raw');
    if (mdType && rawAttr) return rawAttr.length;
    return Array.from(el.childNodes).reduce((acc, ch) => acc + walkFullTokenLength(ch), 0);
  }

  for (const child of Array.from(root.childNodes)) {
    walk(child);
    if (found) break;
  }

  return { mdOffset, activeTokenIdx };
}

/**
 * Given a canonical markdown character offset, finds which token index in `tokens`
 * contains that offset (so clicking or arrowing into a token expands only that token).
 */
export function findTokenIndexAtMarkdownOffset(
  tokens: InlineToken[],
  mdOffset: number,
  preferExpand = true,
  strictBounds = false
): number | null {
  let pos = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const start = pos;
    const end = pos + t.raw.length;
    if (t.kind !== 'text' && preferExpand) {
      const matched = strictBounds
        ? mdOffset > start && mdOffset < end
        : mdOffset >= start && mdOffset <= end;
      if (matched) {
        return i;
      }
    }
    pos = end;
  }
  return null;
}

/**
 * Places the DOM Selection caret at the position corresponding to `targetMdOffset`
 * inside `root` (accounting for expanded vs collapsed token syntax lengths).
 */
export function setCaretAtMarkdownOffset(root: HTMLElement, targetMdOffset: number) {
  const doc = root.ownerDocument;
  const sel = window.getSelection();
  if (!sel) return;

  let remaining = Math.max(0, targetMdOffset);

  function placeBeforeOrAfter(target: HTMLElement, after: boolean): boolean {
    const r = doc.createRange();
    if (after) {
      if (!target.nextSibling || target.nextSibling.nodeType !== Node.TEXT_NODE) {
        const zwsp = doc.createTextNode('\u200B');
        target.after(zwsp);
        r.setStart(zwsp, 1);
      } else {
        r.setStart(target.nextSibling, 0);
      }
    } else if (target.previousSibling && target.previousSibling.nodeType === Node.TEXT_NODE) {
      const prevLen = (target.previousSibling.textContent || '').length;
      r.setStart(target.previousSibling, prevLen);
    } else {
      r.setStartBefore(target);
    }
    r.collapse(true);
    sel?.removeAllRanges();
    sel?.addRange(r);
    return true;
  }

  function placeInside(node: Node): boolean {
    if (node.nodeType === Node.TEXT_NODE) {
      const rawText = node.textContent || '';
      const len = rawText.replace(/\u200B/g, '').length;
      if (remaining <= len) {
        const r = doc.createRange();
        const safePos = Math.max(0, Math.min(remaining, rawText.length));
        r.setStart(node, safePos);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
        return true;
      }
      remaining = Math.max(0, remaining - len);
      return false;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const el = node as HTMLElement;
    if (
      el.getAttribute('data-wikilink-open') !== null ||
      el.getAttribute('data-link-open') !== null
    ) {
      return false;
    }

    const mdType = el.getAttribute('data-md');
    const rawAttr = el.getAttribute('data-raw');

    // Collapsed non-active token
    if (mdType && rawAttr && el.getAttribute('data-md-active') !== 'true') {
      if (remaining < rawAttr.length) {
        if (el.getAttribute('data-template') === 'math') {
          return placeBeforeOrAfter(el, remaining > 0);
        }
        const prefixLen = Number(el.getAttribute('data-prefix-len') || '0') || 0;
        const textNode = el.firstChild;
        if (textNode && textNode.nodeType === Node.TEXT_NODE) {
          const r = doc.createRange();
          const innerPos = Math.max(
            0,
            Math.min(remaining - prefixLen, (textNode.textContent || '').length)
          );
          r.setStart(textNode, innerPos);
          r.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(r);
          return true;
        }
        return placeBeforeOrAfter(el, remaining > prefixLen);
      }
      if (remaining === rawAttr.length && (!el.nextSibling || el.nextSibling.nodeType !== Node.TEXT_NODE)) {
        const zwsp = doc.createTextNode('\u200B');
        el.after(zwsp);
        const r = doc.createRange();
        r.setStart(zwsp, 1);
        r.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(r);
        return true;
      }
      remaining = Math.max(0, remaining - rawAttr.length);
      return false;
    }

    for (const child of Array.from(el.childNodes)) {
      if (placeInside(child)) return true;
    }
    return false;
  }

  for (const child of Array.from(root.childNodes)) {
    if (placeInside(child)) return;
  }

  const fallback = doc.createRange();
  fallback.selectNodeContents(root);
  fallback.collapse(false);
  sel.removeAllRanges();
  sel.addRange(fallback);
}

/**
 * Read-only lookup mapping a canonical markdown offset inside `root` to a DOM
 * `(node, offset)` pair without mutating the DOM (used for programmatic selections
 * like Shift+Arrow crossing block boundaries).
 */
export function getDomPointAtMarkdownOffset(
  root: HTMLElement,
  targetMdOffset: number
): { node: Node; offset: number } {
  let remaining = Math.max(0, targetMdOffset);

  function findInside(node: Node): { node: Node; offset: number } | null {
    if (node.nodeType === Node.TEXT_NODE) {
      const rawText = node.textContent || '';
      const len = rawText.replace(/\u200B/g, '').length;
      if (remaining <= len) {
        let seen = 0;
        let idx = 0;
        while (idx < rawText.length && seen < remaining) {
          if (rawText[idx] !== '\u200B') seen += 1;
          idx += 1;
        }
        return { node, offset: idx };
      }
      remaining = Math.max(0, remaining - len);
      return null;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return null;
    const el = node as HTMLElement;
    if (
      el.getAttribute('data-wikilink-open') !== null ||
      el.getAttribute('data-link-open') !== null
    ) {
      return null;
    }

    const mdType = el.getAttribute('data-md');
    const rawAttr = el.getAttribute('data-raw');

    if (mdType && rawAttr && el.getAttribute('data-md-active') !== 'true') {
      if (remaining < rawAttr.length) {
        if (el.getAttribute('data-template') === 'math') {
          const parent = el.parentNode || root;
          const idx = Array.from(parent.childNodes).indexOf(el);
          return { node: parent, offset: remaining > 0 ? idx + 1 : Math.max(0, idx) };
        }
        const prefixLen = Number(el.getAttribute('data-prefix-len') || '0') || 0;
        const textNode = el.firstChild;
        if (textNode && textNode.nodeType === Node.TEXT_NODE) {
          const innerPos = Math.max(
            0,
            Math.min(remaining - prefixLen, (textNode.textContent || '').length)
          );
          return { node: textNode, offset: innerPos };
        }
        const parent = el.parentNode || root;
        const idx = Array.from(parent.childNodes).indexOf(el);
        return { node: parent, offset: remaining > prefixLen ? idx + 1 : Math.max(0, idx) };
      }
      if (remaining === rawAttr.length) {
        const parent = el.parentNode || root;
        const idx = Array.from(parent.childNodes).indexOf(el);
        return { node: parent, offset: idx + 1 };
      }
      remaining = Math.max(0, remaining - rawAttr.length);
      return null;
    }

    for (const child of Array.from(el.childNodes)) {
      const hit = findInside(child);
      if (hit) return hit;
    }
    return null;
  }

  for (const child of Array.from(root.childNodes)) {
    const hit = findInside(child);
    if (hit) return hit;
  }

  return { node: root, offset: root.childNodes.length };
}

