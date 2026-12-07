import React, { useEffect, useState } from 'react';
import { findNextInlineTagInLine, INLINE_TAG_CLASS } from '../../shared/tags';
import {
  CompiledPlugin,
  formatMathText,
  PLUGIN_ACCENT_STYLES,
  sanitizeHref,
} from '../lib/pluginEngine';
import { renderMathHtml } from '../lib/mathRender';
import { resolveNoteImage, sanitizeImageUrl } from '../lib/mediaStorage';
import { SyntaxPlugin } from '../types/folio';

interface InlineRendererProps {
  text: string;
  inlinePlugins: CompiledPlugin[];
  onWikiLinkClick?: (target: string) => void;
  onTagClick?: (tag: string) => void;
  highlightUnclear?: boolean;
  /** Internal: preceding character when recursing inside bold/italic so leading #tags respect boundary rules. */
  prevCharHint?: string;
}

interface MatchCandidate {
  index: number;
  length: number;
  kind: 'plugin' | 'code' | 'image' | 'link' | 'bold' | 'italic' | 'strike' | 'unclear' | 'tag';
  plugin?: SyntaxPlugin;
  groups: string[];
  fullMatch: string;
}

const ResolvedInlineImage: React.FC<{ alt: string; rawSrc: string }> = ({ alt, rawSrc }) => {
  const checked = sanitizeImageUrl(rawSrc);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(
    checked.valid && checked.kind === 'external' ? checked.normalized : null
  );
  const [failed, setFailed] = useState(!checked.valid);

  useEffect(() => {
    let cancelled = false;
    if (!checked.valid) {
      setResolvedSrc(null);
      setFailed(true);
      return;
    }
    if (checked.kind === 'external') {
      setResolvedSrc(checked.normalized);
      setFailed(false);
      return;
    }
    setFailed(false);
    void resolveNoteImage(rawSrc).then((res) => {
      if (cancelled) return;
      if (res) {
        setResolvedSrc(res.src);
      } else {
        setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [checked.kind, checked.normalized, checked.valid, rawSrc]);

  if (failed || !resolvedSrc) {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] text-xs font-mono text-[#737373] sepia:text-[#8A7560] dark:text-[#A1A1AA]">
        {alt || 'Image'}
      </span>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="inline-block max-h-[360px] max-w-full rounded-lg border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] my-1 align-middle object-contain"
    />
  );
};

function renderPluginNode(
  plugin: SyntaxPlugin,
  groups: string[],
  fullMatch: string,
  key: string,
  onWikiLinkClick?: (target: string) => void
): React.ReactNode {
  const captured = groups[0] ?? fullMatch;
  const capPos = fullMatch.indexOf(captured);
  const prefixLen = capPos >= 0 ? capPos : 0;
  const styles = PLUGIN_ACCENT_STYLES[plugin.accentColor] || PLUGIN_ACCENT_STYLES.blue;

  switch (plugin.templateType) {
    case 'wikilink':
      return (
        <button
          key={key}
          type="button"
          data-md="plugin"
          data-template="wikilink"
          data-raw={fullMatch}
          data-prefix-len={String(prefixLen)}
          onClick={(e) => {
            e.stopPropagation();
            onWikiLinkClick?.(captured);
          }}
          className="inline font-medium text-[var(--folio-accent-fg)] underline decoration-current/45 underline-offset-[3px] hover:decoration-current transition-colors cursor-pointer"
        >
          {plugin.labelPrefix ? `${plugin.labelPrefix} ` : ''}
          {captured}
        </button>
      );

    case 'highlight':
      return (
        <mark
          key={key}
          data-md="plugin"
          data-template="highlight"
          data-raw={fullMatch}
          data-prefix-len={String(prefixLen)}
          className={`px-1 py-0.5 rounded-sm font-normal ${styles.highlightBg}`}
        >
          {plugin.labelPrefix ? `${plugin.labelPrefix} ` : ''}
          {captured}
        </mark>
      );

    case 'math': {
      const { html } = renderMathHtml(captured, false);
      if (html) {
        return (
          <span
            key={key}
            data-md="plugin"
            data-template="math"
            data-raw={fullMatch}
            data-prefix-len={String(prefixLen)}
            className="nabla-inline-math px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      }
      return (
        <span
          key={key}
          data-md="plugin"
          data-template="math"
          data-raw={fullMatch}
          data-prefix-len={String(prefixLen)}
          className={`font-serif italic px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] ${styles.accentText}`}
        >
          {formatMathText(captured)}
        </span>
      );
    }

    case 'underline':
      return (
        <span
          key={key}
          data-md="plugin"
          data-template="underline"
          data-raw={fullMatch}
          data-prefix-len={String(prefixLen)}
          className={`underline decoration-2 underline-offset-4 ${styles.accentText}`}
        >
          {plugin.labelPrefix ? `${plugin.labelPrefix} ` : ''}
          {captured}
        </span>
      );

    case 'badge':
      return (
        <span
          key={key}
          data-md="plugin"
          data-template="badge"
          data-raw={fullMatch}
          data-prefix-len={String(prefixLen)}
          className={`inline-block font-mono text-[0.82em] font-medium px-1.5 py-0.5 rounded ${styles.surface} ${styles.accentText}`}
        >
          {plugin.labelPrefix ? `${plugin.labelPrefix}: ` : ''}
          {fullMatch}
        </span>
      );

    case 'callout':
    case 'quote-card':
    default:
      return (
        <span
          key={key}
          data-md="plugin"
          data-template={plugin.templateType}
          data-raw={fullMatch}
          data-prefix-len={String(prefixLen)}
          className={`px-1.5 py-0.5 rounded ${styles.surface} ${styles.text}`}
        >
          {plugin.labelPrefix ? `${plugin.labelPrefix}: ` : ''}
          {captured}
        </span>
      );
  }
}

export const InlineMarkdownRenderer: React.FC<InlineRendererProps> = ({
  text,
  inlinePlugins,
  onWikiLinkClick,
  onTagClick: _onTagClick,
  highlightUnclear = false,
  prevCharHint,
}) => {
  if (!text) return null;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  let guard = 0;

  while (cursor < text.length && guard < 240) {
    guard += 1;
    const remaining = text.slice(cursor);
    let best: MatchCandidate | null = null;

    const consider = (cand: MatchCandidate) => {
      if (cand.length <= 0) return;
      if (!best || cand.index < best.index) {
        best = cand;
      }
    };

    // Built-in markdown inline rules
    const codeMatch = /`([^`\n]+)`/.exec(remaining);
    if (codeMatch) {
      consider({
        index: codeMatch.index,
        length: codeMatch[0].length,
        kind: 'code',
        groups: [codeMatch[1]],
        fullMatch: codeMatch[0],
      });
    }

    const imageMatch = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(remaining);
    if (imageMatch) {
      consider({
        index: imageMatch.index,
        length: imageMatch[0].length,
        kind: 'image',
        groups: [imageMatch[1], imageMatch[2]],
        fullMatch: imageMatch[0],
      });
    }

    const linkMatch = /\[([^\]]+)\]\(([^)\n]+)\)/.exec(remaining);
    if (linkMatch) {
      consider({
        index: linkMatch.index,
        length: linkMatch[0].length,
        kind: 'link',
        groups: [linkMatch[1], linkMatch[2]],
        fullMatch: linkMatch[0],
      });
    }

    const boldMatch = /\*\*([^\n*]+?)\*\*|__([^\n_]+?)__/.exec(remaining);
    if (boldMatch) {
      consider({
        index: boldMatch.index,
        length: boldMatch[0].length,
        kind: 'bold',
        groups: [boldMatch[1] || boldMatch[2] || ''],
        fullMatch: boldMatch[0],
      });
    }

    const italicMatch = /(?:^|[^*])\*([^\n*]+?)\*(?!\*)|(?:^|[^_])_([^\n_]+?)_(?!_)/.exec(remaining);
    if (italicMatch) {
      const lead = italicMatch[0].startsWith('*') || italicMatch[0].startsWith('_') ? 0 : 1;
      consider({
        index: italicMatch.index + lead,
        length: italicMatch[0].length - lead,
        kind: 'italic',
        groups: [italicMatch[1] || italicMatch[2] || ''],
        fullMatch: italicMatch[0].slice(lead),
      });
    }

    const strikeMatch = /~~([^\n~]+?)~~/.exec(remaining);
    if (strikeMatch) {
      consider({
        index: strikeMatch.index,
        length: strikeMatch[0].length,
        kind: 'strike',
        groups: [strikeMatch[1]],
        fullMatch: strikeMatch[0],
      });
    }

    if (highlightUnclear) {
      const unclearMatch = /\[unclear(?::[^\]]*)?\]/i.exec(remaining);
      if (unclearMatch) {
        consider({
          index: unclearMatch.index,
          length: unclearMatch[0].length,
          kind: 'unclear',
          groups: [unclearMatch[0]],
          fullMatch: unclearMatch[0],
        });
      }
    }

    // Active inline plugins
    for (const compiled of inlinePlugins) {
      compiled.regex.lastIndex = 0;
      const pMatch = compiled.regex.exec(remaining);
      if (pMatch && pMatch[0].length > 0) {
        consider({
          index: pMatch.index,
          length: pMatch[0].length,
          kind: 'plugin',
          plugin: compiled.plugin,
          groups: pMatch.slice(1),
          fullMatch: pMatch[0],
        });
      }
    }

    const prevChar = cursor > 0 ? text[cursor - 1] : prevCharHint;
    const tagMatch = findNextInlineTagInLine(remaining, prevChar);
    if (tagMatch) {
      consider({
        index: tagMatch.start,
        length: tagMatch.raw.length,
        kind: 'tag',
        groups: [tagMatch.tag],
        fullMatch: tagMatch.raw,
      });
    }

    if (!best) {
      nodes.push(remaining);
      break;
    }

    const chosen: MatchCandidate = best;
    if (chosen.index > 0) {
      nodes.push(remaining.slice(0, chosen.index));
    }

    const key = `tok_${cursor}_${guard}`;
    if (chosen.kind === 'plugin' && chosen.plugin) {
      nodes.push(
        renderPluginNode(chosen.plugin, chosen.groups, chosen.fullMatch, key, onWikiLinkClick)
      );
    } else if (chosen.kind === 'code') {
      nodes.push(
        <code
          key={key}
          data-md="code"
          data-raw={chosen.fullMatch}
          data-prefix-len="1"
          className="font-mono text-[0.87em] px-1.5 py-0.5 rounded bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7]"
        >
          {chosen.groups[0]}
        </code>
      );
    } else if (chosen.kind === 'image') {
      nodes.push(
        <span key={key} data-md="image" data-raw={chosen.fullMatch} data-prefix-len="0">
          <ResolvedInlineImage alt={chosen.groups[0]} rawSrc={chosen.groups[1]} />
        </span>
      );
    } else if (chosen.kind === 'link') {
      const safeUrl = sanitizeHref(chosen.groups[1]);
      if (safeUrl) {
        nodes.push(
          <a
            key={key}
            data-md="link"
            data-raw={chosen.fullMatch}
            data-prefix-len="1"
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="text-[var(--folio-accent-fg)] underline decoration-current/40 underline-offset-[3px] hover:decoration-current cursor-pointer"
          >
            {chosen.groups[0]}
          </a>
        );
      } else {
        nodes.push(
          <span key={key} data-md="link" data-raw={chosen.fullMatch} data-prefix-len="1">
            {chosen.groups[0]}
          </span>
        );
      }
    } else if (chosen.kind === 'bold') {
      nodes.push(
        <strong
          key={key}
          data-md="bold"
          data-raw={chosen.fullMatch}
          data-prefix-len="2"
          className="font-semibold text-[#111111] sepia:text-[#1C140C] dark:text-white"
        >
          <InlineMarkdownRenderer
            text={chosen.groups[0]}
            inlinePlugins={inlinePlugins}
            onWikiLinkClick={onWikiLinkClick}
            onTagClick={_onTagClick}
            highlightUnclear={highlightUnclear}
            prevCharHint={chosen.fullMatch[0]}
          />
        </strong>
      );
    } else if (chosen.kind === 'italic') {
      nodes.push(
        <em
          key={key}
          data-md="italic"
          data-raw={chosen.fullMatch}
          data-prefix-len="1"
          className="italic"
        >
          <InlineMarkdownRenderer
            text={chosen.groups[0]}
            inlinePlugins={inlinePlugins}
            onWikiLinkClick={onWikiLinkClick}
            onTagClick={_onTagClick}
            highlightUnclear={highlightUnclear}
            prevCharHint={chosen.fullMatch[0]}
          />
        </em>
      );
    } else if (chosen.kind === 'strike') {
      nodes.push(
        <del
          key={key}
          data-md="strike"
          data-raw={chosen.fullMatch}
          data-prefix-len="2"
          className="line-through text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]"
        >
          {chosen.groups[0]}
        </del>
      );
    } else if (chosen.kind === 'unclear') {
      nodes.push(
        <mark
          key={key}
          data-unclear-marker="true"
          className="inline-block rounded px-1 py-0.5 font-mono text-[0.86em] font-medium bg-amber-500/20 text-amber-800 dark:bg-amber-400/20 dark:text-amber-300 border border-amber-500/35 transition-shadow"
        >
          {chosen.fullMatch}
        </mark>
      );
    } else if (chosen.kind === 'tag') {
      nodes.push(
        <span
          key={key}
          data-md="tag"
          data-tag={chosen.groups[0]}
          data-raw={chosen.fullMatch}
          data-prefix-len="0"
          className={INLINE_TAG_CLASS}
        >
          {chosen.fullMatch}
        </span>
      );
    }

    cursor += chosen.index + chosen.length;
  }

  return <>{nodes}</>;
};
