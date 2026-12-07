import React from 'react';
import { INLINE_TAG_CLASS, matchInlineTagAt } from '../../shared/tags';
import { CODE_TOKEN_CLASSES, tokenizeCodeLines } from '../lib/codeHighlight';
import { MarkdownBlock, parseMarkdownBlocks } from '../lib/markdownEngine';
import { renderMathHtml } from '../lib/mathRender';
import { sanitizeLinkHref } from '../lib/safeUrl';

export const SHARED_IMAGE_PLACEHOLDER = '[image not included]';

const DANGEROUS_KATEX_HTML_RE =
  /<(?:script|iframe|object|embed|img|a|form|input|meta|link|base)\b|on[a-z]+\s*=|javascript:|data:text\/html|vbscript:/i;

/**
 * Validates whether a Markdown link URL uses an explicit safe scheme (http, https, or mailto)
 * solely for displaying it as inert plain text. Never emits javascript:, data:, file:, or vbscript:.
 */
export function extractSafeDisplayUrl(rawUrl: string): string | null {
  return sanitizeLinkHref(rawUrl, { allowRelative: false });
}

function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z0-9]/.test(ch);
}

function findClosingEmphasis(
  text: string,
  from: number,
  markerChar: '*' | '_',
  count: 1 | 2 | 3
): number {
  let j = from;
  while (j < text.length) {
    const c = text[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '`') {
      const codeEnd = text.indexOf('`', j + 1);
      if (codeEnd !== -1) {
        j = codeEnd + 1;
        continue;
      }
    }
    if (c === '$' && text[j + 1] !== '$') {
      let mathEnd = -1;
      for (let k = j + 1; k < text.length; k += 1) {
        if (text[k] === '\\') {
          k += 1;
          continue;
        }
        if (text[k] === '$') {
          mathEnd = k;
          break;
        }
      }
      if (mathEnd > j + 1) {
        j = mathEnd + 1;
        continue;
      }
    }
    if (c === markerChar) {
      let runEnd = j;
      while (runEnd < text.length && text[runEnd] === markerChar) {
        runEnd += 1;
      }
      const runLen = runEnd - j;
      const canCloseAt = (closeIdx: number) =>
        closeIdx > from &&
        text[closeIdx - 1] !== ' ' &&
        (markerChar !== '_' || !isWordChar(text[closeIdx + count]));

      if (count === 3) {
        if (runLen >= 3) {
          const closeIdx = runEnd - 3;
          if (canCloseAt(closeIdx)) return closeIdx;
        }
      } else if (count === 2) {
        if (runLen >= 2) {
          const closeIdx = runLen === 3 ? j + 1 : j;
          if (canCloseAt(closeIdx)) return closeIdx;
        }
      } else {
        if (runLen === 1 && canCloseAt(j)) {
          return j;
        }
        if (runLen === 3 && canCloseAt(runEnd - 1)) {
          return runEnd - 1;
        }
      }
      j = runEnd;
      continue;
    }
    j += 1;
  }
  return -1;
}

function SafeMath({ latex, displayMode }: { latex: string; displayMode: boolean }) {
  const { html, error } = renderMathHtml(latex, displayMode);
  const isSafe = !error && html.length > 0 && !DANGEROUS_KATEX_HTML_RE.test(html);

  if (!isSafe) {
    if (displayMode) {
      return (
        <pre className="my-4 px-4 py-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#16181D] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] font-mono text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] overflow-x-auto whitespace-pre-wrap break-words">
          <code>{latex}</code>
        </pre>
      );
    }
    return (
      <code className="px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] font-mono text-[0.875em] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        {latex}
      </code>
    );
  }

  if (displayMode) {
    return (
      <div
        className="my-4 py-2 overflow-x-auto text-center"
        // Safe: html is produced exclusively by KaTeX with trust: false, zero errors, and verified against DANGEROUS_KATEX_HTML_RE.
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <span
      className="inline-block align-baseline mx-0.5"
      // Safe: html is produced exclusively by KaTeX with trust: false, zero errors, and verified against DANGEROUS_KATEX_HTML_RE.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function ImagePlaceholder({ inline }: { inline?: boolean }) {
  if (inline) {
    return (
      <span className="inline-block px-1.5 py-0.5 mx-0.5 rounded-md bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] font-mono text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        {SHARED_IMAGE_PLACEHOLDER}
      </span>
    );
  }
  return (
    <div className="my-4 px-4 py-3 rounded-xl border border-dashed border-[#D4D4D0] sepia:border-[#D5C9B4] dark:border-[#2E323D] bg-[#F5F5F3] sepia:bg-[#EFE7D8] dark:bg-[#16181D] text-center font-mono text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
      {SHARED_IMAGE_PLACEHOLDER}
    </div>
  );
}

/**
 * Conservative inline Markdown tokenizer for untrusted shared snapshots.
 * - Never interprets or emits raw HTML (all text goes through React text nodes).
 * - Replaces images with `[image not included]`.
 * - Renders wiki-links `[[Target]]` as plain text.
 * - Renders Markdown links `[label](url)` as non-clickable plain text, dropping any non-http/https/mailto URL.
 * - Renders inline math `$...$` via KaTeX with `trust: false`.
 */
function renderSafeInline(text: string, depth = 0, prevCharHint?: string): React.ReactNode[] {
  if (!text) return [];
  if (depth > 4) return [text];

  const nodes: React.ReactNode[] = [];
  let plainBuf = '';
  let i = 0;
  let keyCounter = 0;
  const nextKey = () => `in_${depth}_${keyCounter++}`;

  const flushPlain = () => {
    if (plainBuf) {
      nodes.push(plainBuf);
      plainBuf = '';
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped character
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!$~=|]/.test(text[i + 1])) {
      plainBuf += text[i + 1];
      i += 2;
      continue;
    }

    // HTML comment <!-- ... --> -> keep as escaped plain text, never parse tags inside
    if (ch === '<' && text.startsWith('<!--', i)) {
      const closeComment = text.indexOf('-->', i + 4);
      if (closeComment !== -1) {
        plainBuf += text.slice(i, closeComment + 3);
        i = closeComment + 3;
        continue;
      }
    }

    // Bare URLs -> emit as plain text, never parse URL fragments as #tags
    if (ch === 'h' || ch === 'H' || ch === 'm' || ch === 'M') {
      const before = i > 0 ? text[i - 1] : prevCharHint;
      if (before === undefined || /[\s(<[]/.test(before)) {
        const urlMatch = /^(?:https?:\/\/|mailto:)[^\s<>)\]]+/i.exec(text.slice(i));
        if (urlMatch) {
          plainBuf += urlMatch[0];
          i += urlMatch[0].length;
          continue;
        }
      }
    }

    // Inline code `...`
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1) {
        flushPlain();
        nodes.push(
          <code
            key={nextKey()}
            className="px-1.5 py-0.5 rounded-md bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] font-mono text-[0.86em] text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7]"
          >
            {text.slice(i + 1, end)}
          </code>
        );
        i = end + 1;
        continue;
      }
    }

    // Inline math $...$ (skip $$)
    if (ch === '$' && text[i + 1] !== '$') {
      let end = -1;
      for (let j = i + 1; j < text.length; j += 1) {
        if (text[j] === '\\') {
          j += 1;
          continue;
        }
        if (text[j] === '$') {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        const inner = text.slice(i + 1, end);
        if (inner.trim().length > 0) {
          flushPlain();
          nodes.push(<SafeMath key={nextKey()} latex={inner} displayMode={false} />);
          i = end + 1;
          continue;
        }
      }
    }

    // Inline image ![alt](url) -> placeholder only, zero <img> tags
    if (ch === '!' && text[i + 1] === '[') {
      const closeBracket = text.indexOf(']', i + 2);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          flushPlain();
          nodes.push(<ImagePlaceholder key={nextKey()} inline />);
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Wiki-link [[Target]] or [[Target|Alias]] -> plain non-clickable text
    if (ch === '[' && text[i + 1] === '[') {
      const closeWiki = text.indexOf(']]', i + 2);
      if (closeWiki > i + 2) {
        const rawInner = text.slice(i + 2, closeWiki).trim();
        const pipeIdx = rawInner.indexOf('|');
        const display =
          pipeIdx !== -1 ? rawInner.slice(pipeIdx + 1).trim() || rawInner.slice(0, pipeIdx).trim() : rawInner;
        flushPlain();
        nodes.push(
          <span
            key={nextKey()}
            className="text-[#404040] sepia:text-[#574736] dark:text-[#D4D4D8] underline decoration-dotted underline-offset-4"
          >
            {display}
          </span>
        );
        i = closeWiki + 2;
        continue;
      }
    }

    // Markdown link [label](url) -> plain, non-clickable text (no <a> tag emitted)
    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 1) {
          const label = text.slice(i + 1, closeBracket);
          const rawHref = text.slice(closeBracket + 2, closeParen);
          const safeDisplayUrl = extractSafeDisplayUrl(rawHref);
          flushPlain();
          nodes.push(
            <span key={nextKey()} className="text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
              {renderSafeInline(label, depth + 1)}
              {safeDisplayUrl ? (
                <span className="ml-1 font-mono text-[0.82em] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] break-all">
                  ({safeDisplayUrl})
                </span>
              ) : null}
            </span>
          );
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold + italic ***...*** or ___...___
    if (
      (ch === '*' && text[i + 1] === '*' && text[i + 2] === '*') ||
      (ch === '_' && text[i + 1] === '_' && text[i + 2] === '_' && !isWordChar(text[i - 1]))
    ) {
      const markerChar = ch as '*' | '_';
      if (text[i + 3] && text[i + 3] !== ' ' && text[i + 3] !== markerChar) {
        const end = findClosingEmphasis(text, i + 3, markerChar, 3);
        if (end > i + 3) {
          flushPlain();
          nodes.push(
            <strong key={nextKey()} className="font-semibold">
              <em className="italic">{renderSafeInline(text.slice(i + 3, end), depth + 1, markerChar)}</em>
            </strong>
          );
          i = end + 3;
          continue;
        }
      }
    }

    // Bold **...** or __...__
    if (
      (ch === '*' && text[i + 1] === '*' && text[i + 2] !== '*') ||
      (ch === '_' && text[i + 1] === '_' && text[i + 2] !== '_' && !isWordChar(text[i - 1]))
    ) {
      const markerChar = ch as '*' | '_';
      if (text[i + 2] && text[i + 2] !== ' ') {
        const end = findClosingEmphasis(text, i + 2, markerChar, 2);
        if (end > i + 2) {
          flushPlain();
          nodes.push(
            <strong key={nextKey()} className="font-semibold">
              {renderSafeInline(text.slice(i + 2, end), depth + 1, markerChar)}
            </strong>
          );
          i = end + 2;
          continue;
        }
      }
    }

    // Strikethrough ~~...~~
    if (ch === '~' && text[i + 1] === '~') {
      const end = text.indexOf('~~', i + 2);
      if (end > i + 2) {
        flushPlain();
        nodes.push(
          <del key={nextKey()} className="opacity-75">
            {renderSafeInline(text.slice(i + 2, end), depth + 1, '~')}
          </del>
        );
        i = end + 2;
        continue;
      }
    }

    // Highlight ==...==
    if (ch === '=' && text[i + 1] === '=') {
      const end = text.indexOf('==', i + 2);
      if (end > i + 2) {
        flushPlain();
        nodes.push(
          <mark
            key={nextKey()}
            className="px-1 rounded bg-[var(--folio-accent-soft)] text-inherit"
          >
            {renderSafeInline(text.slice(i + 2, end), depth + 1, '=')}
          </mark>
        );
        i = end + 2;
        continue;
      }
    }

    // Italic *...* or _..._
    if (
      (ch === '*' && text[i + 1] !== '*' && text[i + 1] !== ' ') ||
      (ch === '_' && text[i + 1] !== '_' && text[i + 1] !== ' ' && !isWordChar(text[i - 1]))
    ) {
      const markerChar = ch as '*' | '_';
      const end = findClosingEmphasis(text, i + 1, markerChar, 1);
      if (end > i + 1) {
        flushPlain();
        nodes.push(
          <em key={nextKey()} className="italic">
            {renderSafeInline(text.slice(i + 1, end), depth + 1, markerChar)}
          </em>
        );
        i = end + 1;
        continue;
      }
    }

    // Inline #tag -> styled plain React text node, never a link or raw HTML
    if (ch === '#') {
      const tagMatch = matchInlineTagAt(text, i, i === 0 ? prevCharHint : undefined);
      if (tagMatch) {
        flushPlain();
        nodes.push(
          <span key={nextKey()} data-tag={tagMatch.tag} className={INLINE_TAG_CLASS}>
            {tagMatch.raw}
          </span>
        );
        i = tagMatch.end;
        continue;
      }
    }

    plainBuf += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
}

function renderBlock(block: MarkdownBlock): React.ReactNode {
  switch (block.type) {
    case 'empty':
      return <div key={block.id} className="h-3" aria-hidden="true" />;

    case 'frontmatter': {
      const entries = (block.frontmatterLines || [])
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'));
      if (entries.length === 0) return null;
      return (
        <div
          key={block.id}
          className="mb-5 px-4 py-3 rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#F5F5F3] sepia:bg-[#EFE7D8] dark:bg-[#16181D] font-mono text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] space-y-1"
        >
          {entries.map((line, idx) => (
            <div key={idx} className="break-words">
              {line}
            </div>
          ))}
        </div>
      );
    }

    case 'heading': {
      const level = Math.min(6, Math.max(1, block.level ?? 1));
      const sizeClasses: Record<number, string> = {
        1: 'text-2xl sm:text-[1.75rem] font-bold tracking-tight mt-7 mb-3',
        2: 'text-xl sm:text-[1.375rem] font-bold tracking-tight mt-6 mb-2.5',
        3: 'text-lg font-semibold tracking-tight mt-5 mb-2',
        4: 'text-base font-semibold mt-4 mb-1.5',
        5: 'text-sm font-semibold uppercase tracking-wide mt-4 mb-1',
        6: 'text-xs font-semibold uppercase tracking-wider mt-4 mb-1 text-[#737373] dark:text-[#A1A1AA]',
      };
      const cls = `${sizeClasses[level]} text-[#111111] sepia:text-[#1C140C] dark:text-white leading-snug`;
      const children = renderSafeInline(block.content);
      if (level === 1) return <h1 key={block.id} className={cls}>{children}</h1>;
      if (level === 2) return <h2 key={block.id} className={cls}>{children}</h2>;
      if (level === 3) return <h3 key={block.id} className={cls}>{children}</h3>;
      if (level === 4) return <h4 key={block.id} className={cls}>{children}</h4>;
      if (level === 5) return <h5 key={block.id} className={cls}>{children}</h5>;
      return <h6 key={block.id} className={cls}>{children}</h6>;
    }

    case 'math-block':
      return <SafeMath key={block.id} latex={block.content} displayMode={true} />;

    case 'image':
      return <ImagePlaceholder key={block.id} />;

    case 'code': {
      const lines = tokenizeCodeLines(block.content, block.language);
      return (
        <div
          key={block.id}
          className="my-4 rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#F5F5F3] sepia:bg-[#EFE7D8] dark:bg-[#14161B] overflow-hidden"
        >
          {block.language ? (
            <div className="px-3.5 py-1.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] font-mono text-[11px] uppercase tracking-wider text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
              {block.language}
            </div>
          ) : null}
          <pre className="p-4 overflow-x-auto font-mono text-[13px] leading-relaxed">
            <code>
              {lines.map((tokens, lineIdx) => (
                <div key={lineIdx} className="min-h-[1.35em]">
                  {tokens.length === 0
                    ? '\u00a0'
                    : tokens.map((tok, tokIdx) => (
                        <span key={tokIdx} className={CODE_TOKEN_CLASSES[tok.kind]}>
                          {tok.text}
                        </span>
                      ))}
                </div>
              ))}
            </code>
          </pre>
        </div>
      );
    }

    case 'table': {
      const headers = block.tableHeaders || [];
      const alignments = block.tableAlignments || [];
      const rows = block.tableRows || [];
      const alignClass = (idx: number) => {
        const a = alignments[idx];
        if (a === 'center') return 'text-center';
        if (a === 'right') return 'text-right';
        return 'text-left';
      };
      return (
        <div key={block.id} className="my-4 overflow-x-auto rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932]">
          <table className="w-full border-collapse text-sm">
            {headers.length > 0 && (
              <thead className="bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#16181D]">
                <tr>
                  {headers.map((cell, cIdx) => (
                    <th
                      key={cIdx}
                      className={`px-3.5 py-2 font-semibold border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] ${alignClass(cIdx)}`}
                    >
                      {renderSafeInline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className="border-b last:border-b-0 border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262932]/70"
                >
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className={`px-3.5 py-2 align-top ${alignClass(cIdx)}`}>
                      {renderSafeInline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }

    case 'blockquote':
      return (
        <blockquote
          key={block.id}
          className="my-2.5 pl-4 border-l-2 border-[var(--folio-accent)] text-[#404040] sepia:text-[#574736] dark:text-[#D4D4D8] italic leading-[1.75]"
        >
          {renderSafeInline(block.content)}
        </blockquote>
      );

    case 'task': {
      const indentPx = Math.min(6, Math.floor((block.indent ?? 0) / 2)) * 20;
      return (
        <div
          key={block.id}
          style={indentPx > 0 ? { paddingLeft: `${indentPx}px` } : undefined}
          className="my-1.5 flex items-start gap-2.5 leading-[1.75]"
        >
          <span
            aria-hidden="true"
            className={`mt-1.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 text-[10px] font-bold ${
              block.checked
                ? 'bg-[var(--folio-accent)] border-[var(--folio-accent)] text-white'
                : 'border-[#A3A3A3] dark:border-[#52525B]'
            }`}
          >
            {block.checked ? '✓' : ''}
          </span>
          <span className={block.checked ? 'line-through opacity-65' : ''}>
            {renderSafeInline(block.content)}
          </span>
        </div>
      );
    }

    case 'bullet': {
      const indentPx = Math.min(6, Math.floor((block.indent ?? 0) / 2)) * 20;
      return (
        <div
          key={block.id}
          style={indentPx > 0 ? { paddingLeft: `${indentPx}px` } : undefined}
          className="my-1 flex items-start gap-2.5 leading-[1.75]"
        >
          <span aria-hidden="true" className="select-none text-[#737373] dark:text-[#A1A1AA] mt-0.5">
            •
          </span>
          <div className="flex-1 min-w-0 break-words">{renderSafeInline(block.content)}</div>
        </div>
      );
    }

    case 'ordered': {
      const indentPx = Math.min(6, Math.floor((block.indent ?? 0) / 2)) * 20;
      return (
        <div
          key={block.id}
          style={indentPx > 0 ? { paddingLeft: `${indentPx}px` } : undefined}
          className="my-1 flex items-start gap-2.5 leading-[1.75]"
        >
          <span
            aria-hidden="true"
            className="select-none font-mono text-xs text-[#737373] dark:text-[#A1A1AA] mt-1.5 min-w-[1.25rem]"
          >
            {block.orderedMarker || '1.'}
          </span>
          <div className="flex-1 min-w-0 break-words">{renderSafeInline(block.content)}</div>
        </div>
      );
    }

    case 'hr':
      return (
        <hr
          key={block.id}
          className="my-6 border-t border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932]"
        />
      );

    case 'paragraph':
    default:
      return (
        <p key={block.id} className="my-2.5 leading-[1.8] break-words">
          {renderSafeInline(block.content)}
        </p>
      );
  }
}

function renderGroupedBlocks(blocks: MarkdownBlock[]): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  let i = 0;

  while (i < blocks.length) {
    if (blocks[i].type === 'blockquote') {
      const group: MarkdownBlock[] = [];
      while (i < blocks.length && blocks[i].type === 'blockquote') {
        group.push(blocks[i]);
        i += 1;
      }
      nodes.push(
        <blockquote
          key={`bq_group_${group[0].id}`}
          className="my-3 pl-4 border-l-2 border-[var(--folio-accent)] text-[#404040] sepia:text-[#574736] dark:text-[#D4D4D8] italic leading-[1.75] space-y-1"
        >
          {group.map((b) => (
            <div key={b.id} className="min-h-[1.2em] break-words">
              {b.content ? renderSafeInline(b.content) : '\u00a0'}
            </div>
          ))}
        </blockquote>
      );
      continue;
    }

    nodes.push(renderBlock(blocks[i]));
    i += 1;
  }

  return nodes;
}

export interface SharedMarkdownRendererProps {
  content: string;
}

export const SharedMarkdownRenderer: React.FC<SharedMarkdownRendererProps> = ({ content }) => {
  const blocks = React.useMemo(() => parseMarkdownBlocks(content || '', []), [content]);

  if (!content.trim()) {
    return (
      <p className="text-sm italic text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        This shared note is empty.
      </p>
    );
  }

  return (
    <div className="prose-serif text-[16px] sm:text-[17px] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
      {renderGroupedBlocks(blocks)}
    </div>
  );
};
