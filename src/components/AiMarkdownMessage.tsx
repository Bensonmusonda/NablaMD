import React, { useMemo } from 'react';
import { Check } from 'lucide-react';
import { CODE_TOKEN_CLASSES, tokenizeCodeLines } from '../lib/codeHighlight';
import { parseMarkdownBlocks } from '../lib/markdownEngine';
import { renderMathHtml } from '../lib/mathRender';
import { compileActivePlugins, PLUGIN_ACCENT_STYLES } from '../lib/pluginEngine';
import { InlineMarkdownRenderer } from './InlineMarkdownRenderer';

export interface AiMarkdownMessageProps {
  markdown: string;
  inlinePlugins: ReturnType<typeof compileActivePlugins>['inlinePlugins'];
  blockPlugins: ReturnType<typeof compileActivePlugins>['blockPlugins'];
  canInsert: boolean;
  highlightUnclear?: boolean;
  onWikiLinkClick: (target: string) => void;
  onInsertSnippet: (snippet: string) => void;
  onCopySnippet: (snippet: string) => void;
}

export const AiMarkdownMessage: React.FC<AiMarkdownMessageProps> = ({
  markdown,
  inlinePlugins,
  blockPlugins,
  canInsert,
  highlightUnclear = false,
  onWikiLinkClick,
  onInsertSnippet,
  onCopySnippet,
}) => {
  const blocks = useMemo(
    () => parseMarkdownBlocks(markdown, blockPlugins),
    [markdown, blockPlugins]
  );

  return (
    <div className="space-y-2 text-[13.5px] leading-[1.62] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] break-words">
      {blocks.map((block) => {
        if (block.type === 'empty') {
          return <div key={block.id} className="h-1" />;
        }

        if (block.type === 'hr') {
          return (
            <hr
              key={block.id}
              className="my-2 border-t border-black/10 sepia:border-[#DDD2BE] dark:border-white/10"
            />
          );
        }

        if (block.type === 'frontmatter') {
          return (
            <div
              key={block.id}
              className="rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] overflow-hidden"
            >
              <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-[11px] font-mono text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                <span>yaml properties</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onCopySnippet(block.raw)}
                    className="px-1.5 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    Copy
                  </button>
                  {canInsert && (
                    <button
                      type="button"
                      onClick={() => onInsertSnippet(block.raw)}
                      className="px-1.5 py-0.5 rounded text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] cursor-pointer"
                    >
                      Insert
                    </button>
                  )}
                </div>
              </div>
              <pre className="p-2.5 text-xs font-mono overflow-x-auto leading-relaxed">
                {block.content}
              </pre>
            </div>
          );
        }

        if (block.type === 'code') {
          const tokenizedLines = tokenizeCodeLines(block.content, block.language);
          const hasUnclearInCode = highlightUnclear && /\[unclear(?::[^\]]*)?\]/i.test(block.content);
          return (
            <div
              key={block.id}
              data-unclear-marker={hasUnclearInCode ? 'true' : undefined}
              className="rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] overflow-hidden"
            >
              <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-[11px] font-mono text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                <span>{block.language || 'code'}</span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onCopySnippet(block.content)}
                    className="px-1.5 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                  >
                    Copy
                  </button>
                  {canInsert && (
                    <button
                      type="button"
                      onClick={() =>
                        onInsertSnippet(
                          block.language?.toLowerCase() === 'markdown' ||
                            block.language?.toLowerCase() === 'md'
                            ? block.content
                            : block.raw
                        )
                      }
                      className="px-1.5 py-0.5 rounded text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] cursor-pointer"
                    >
                      Insert
                    </button>
                  )}
                </div>
              </div>
              <pre className="p-2.5 text-xs font-mono overflow-x-auto leading-relaxed">
                {tokenizedLines.map((lineTokens, li) => (
                  <div key={li} className="min-h-[1.35em]">
                    {lineTokens.length === 0 ? (
                      ' '
                    ) : (
                      lineTokens.map((tok, ti) => (
                        <span key={ti} className={CODE_TOKEN_CLASSES[tok.kind]}>
                          {tok.text}
                        </span>
                      ))
                    )}
                  </div>
                ))}
              </pre>
            </div>
          );
        }

        if (block.type === 'math-block') {
          const { html, error } = renderMathHtml(block.content, true);
          const hasUnclearInMath = highlightUnclear && /\[unclear(?::[^\]]*)?\]/i.test(block.content);
          return (
            <div
              key={block.id}
              data-unclear-marker={hasUnclearInMath ? 'true' : undefined}
              className="rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] px-3 py-2.5 overflow-x-auto"
            >
              {html && !error ? (
                <div
                  className="katex-display-wrap"
                  dangerouslySetInnerHTML={{ __html: html }}
                />
              ) : (
                <pre className="text-xs font-mono">{block.content}</pre>
              )}
            </div>
          );
        }

        if (block.type === 'table') {
          const headers = block.tableHeaders || [];
          const rows = block.tableRows || [];
          const alignments = block.tableAlignments || [];
          return (
            <div
              key={block.id}
              className="rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] overflow-x-auto bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12]"
            >
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-black/[0.025] dark:bg-white/[0.03]">
                    {headers.map((h, ci) => (
                      <th
                        key={ci}
                        style={{ textAlign: alignments[ci] || 'left' }}
                        className="px-2.5 py-2 font-semibold whitespace-nowrap"
                      >
                        <InlineMarkdownRenderer
                          text={h}
                          inlinePlugins={inlinePlugins}
                          onWikiLinkClick={onWikiLinkClick}
                          highlightUnclear={highlightUnclear}
                        />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, ri) => (
                    <tr
                      key={ri}
                      className="border-t border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262932]/70"
                    >
                      {headers.map((_, ci) => (
                        <td
                          key={ci}
                          style={{ textAlign: alignments[ci] || 'left' }}
                          className="px-2.5 py-1.5 align-top min-w-[90px]"
                        >
                          <InlineMarkdownRenderer
                            text={row[ci] || ''}
                            inlinePlugins={inlinePlugins}
                            onWikiLinkClick={onWikiLinkClick}
                            highlightUnclear={highlightUnclear}
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }

        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-base font-semibold pt-1'
              : block.level === 2
                ? 'text-[14.5px] font-semibold pt-1'
                : 'text-[13.5px] font-semibold pt-0.5';
          return (
            <div key={block.id} className={`${sizeClass} tracking-tight`}>
              <InlineMarkdownRenderer
                text={block.content}
                inlinePlugins={inlinePlugins}
                onWikiLinkClick={onWikiLinkClick}
                highlightUnclear={highlightUnclear}
              />
            </div>
          );
        }

        if (block.type === 'task') {
          return (
            <div
              key={block.id}
              style={{ paddingLeft: `${(block.indent || 0) * 14}px` }}
              className="flex items-start gap-2"
            >
              <span
                aria-hidden="true"
                className={`mt-1 w-3.5 h-3.5 rounded-[4px] border shrink-0 flex items-center justify-center ${
                  block.checked
                    ? 'bg-[var(--folio-accent)] border-[var(--folio-accent)] text-white'
                    : 'border-[#A3A3A3] sepia:border-[#8A7763] dark:border-[#52525B]'
                }`}
              >
                {block.checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
              </span>
              <span className={block.checked ? 'line-through opacity-60' : ''}>
                <InlineMarkdownRenderer
                  text={block.content}
                  inlinePlugins={inlinePlugins}
                  onWikiLinkClick={onWikiLinkClick}
                  highlightUnclear={highlightUnclear}
                />
              </span>
            </div>
          );
        }

        if (block.type === 'bullet') {
          return (
            <div
              key={block.id}
              style={{ paddingLeft: `${(block.indent || 0) * 14}px` }}
              className="flex items-start gap-2"
            >
              <span
                aria-hidden="true"
                className="mt-[0.58em] w-1.5 h-1.5 rounded-full bg-[#737373] sepia:bg-[#8A7763] dark:bg-[#71717A] shrink-0"
              />
              <span className="flex-1 min-w-0">
                <InlineMarkdownRenderer
                  text={block.content}
                  inlinePlugins={inlinePlugins}
                  onWikiLinkClick={onWikiLinkClick}
                  highlightUnclear={highlightUnclear}
                />
              </span>
            </div>
          );
        }

        if (block.type === 'ordered') {
          return (
            <div
              key={block.id}
              style={{ paddingLeft: `${(block.indent || 0) * 14}px` }}
              className="flex items-start gap-2"
            >
              <span className="font-mono text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] tabular-nums shrink-0 mt-[0.15em]">
                {block.orderedMarker || '1.'}
              </span>
              <span className="flex-1 min-w-0">
                <InlineMarkdownRenderer
                  text={block.content}
                  inlinePlugins={inlinePlugins}
                  onWikiLinkClick={onWikiLinkClick}
                  highlightUnclear={highlightUnclear}
                />
              </span>
            </div>
          );
        }

        if (block.type === 'blockquote' || block.type === 'plugin-block') {
          const accent = block.pluginMatch?.plugin.accentColor || 'blue';
          const styles = PLUGIN_ACCENT_STYLES[accent] || PLUGIN_ACCENT_STYLES.blue;
          return (
            <div
              key={block.id}
              className={`rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] px-3 py-2 text-[13px] ${
                block.type === 'plugin-block'
                  ? `${styles.surface} ${styles.text}`
                  : 'bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] text-[#404040] sepia:text-[#4E3F30] dark:text-[#D4D4D8]'
              }`}
            >
              {block.pluginMatch?.plugin.labelPrefix && (
                <div className={`text-[11px] font-semibold mb-0.5 ${styles.accentText}`}>
                  {block.pluginMatch.plugin.labelPrefix}
                </div>
              )}
              <InlineMarkdownRenderer
                text={block.content}
                inlinePlugins={inlinePlugins}
                onWikiLinkClick={onWikiLinkClick}
                highlightUnclear={highlightUnclear}
              />
            </div>
          );
        }

        return (
          <p key={block.id}>
            <InlineMarkdownRenderer
              text={block.content}
              inlinePlugins={inlinePlugins}
              onWikiLinkClick={onWikiLinkClick}
              highlightUnclear={highlightUnclear}
            />
          </p>
        );
      })}
    </div>
  );
};
