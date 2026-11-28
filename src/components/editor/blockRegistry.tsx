import React from 'react';
import { Check } from 'lucide-react';
import { MarkdownBlock } from '../../lib/markdownEngine';
import { PLUGIN_ACCENT_STYLES } from '../../lib/pluginEngine';
import { FencedCodeBlock } from '../FencedCodeBlock';
import { InlineMarkdownRenderer } from '../InlineMarkdownRenderer';
import { MarkdownTableBlock } from '../MarkdownTableBlock';
import { MathBlock } from '../MathBlock';
import { PropertiesBlock } from '../PropertiesBlock';
import { ImageBlock } from './ImageBlock';
import { RichInlineLine } from './RichInlineLine';
import { BlockRenderer, BlockRendererContext, RichInlineLineProps } from './types';

const READ_HEADING_SIZES: Record<number, string> = {
  1: 'text-2xl sm:text-[1.85rem] font-bold tracking-tight leading-tight pt-3 pb-1',
  2: 'text-xl sm:text-[1.4rem] font-semibold tracking-tight leading-snug pt-2.5 pb-0.5',
  3: 'text-lg font-semibold leading-snug pt-2',
  4: 'text-base font-semibold leading-snug pt-1.5',
  5: 'text-sm font-semibold pt-1',
  6: 'text-sm font-medium pt-1',
};

const LIVE_HEADING_SIZES: Record<number, string> = {
  1: 'text-2xl sm:text-[1.85rem] font-bold tracking-tight leading-tight text-[#111111] sepia:text-[#1C140C] dark:text-white pt-3 pb-1',
  2: 'text-xl sm:text-[1.4rem] font-semibold tracking-tight leading-snug text-[#171717] sepia:text-[#2C2218] dark:text-[#F4F4F5] pt-2.5 pb-0.5',
  3: 'text-lg font-semibold leading-snug text-[#171717] sepia:text-[#2C2218] dark:text-[#F4F4F5] pt-2',
  4: 'text-base font-semibold leading-snug text-[#262626] sepia:text-[#3A2D20] dark:text-[#E4E4E7] pt-1.5',
  5: 'text-sm font-semibold text-[#404040] sepia:text-[#4A3B2C] dark:text-[#D4D4D8] pt-1',
  6: 'text-sm font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] pt-1',
};

function getInlineLineProps(
  block: MarkdownBlock,
  idx: number,
  ctx: BlockRendererContext
): Omit<RichInlineLineProps, 'className' | 'placeholder'> {
  const isBlockFocused = ctx.focusedLine === block.startLine;
  const prefixLen = block.prefix?.length || 0;
  const isListSyntaxActive =
    isBlockFocused && ctx.focusedRawOffset !== null && ctx.focusedRawOffset <= prefixLen;
  const showEditablePrefix =
    block.type === 'task' || block.type === 'bullet' || block.type === 'ordered'
      ? isListSyntaxActive
      : isBlockFocused && prefixLen > 0;
  const pendingRawOffset =
    ctx.pendingCaret && ctx.pendingCaret.line === block.startLine
      ? ctx.pendingCaret.rawOffset
      : null;

  return {
    block,
    blockIndex: idx,
    isBlockFocused,
    showEditablePrefix,
    pendingCaretRawOffset: pendingRawOffset,
    onClearPendingCaret: () => ctx.setPendingCaret(null),
    inlinePlugins: ctx.inlinePlugins,
    onFocusBlock: ctx.setFocusedLine,
    onFocusBlockAt: ctx.focusBlockAt,
    onBlurBlock: ctx.handleBlurBlock,
    onCaretOffsetChange: ctx.handleCaretOffsetChange,
    onCommitInlineText: ctx.handleCommitInlineText,
    onConvertToMathBlock: ctx.convertLineToMathBlock,
    onOpenInlineMath: ctx.onOpenInlineMath,
    onKeyDownBlock: ctx.handleKeyDownBlock,
    onWikiLinkClick: ctx.onWikiLinkClick,
    registerElement: ctx.registerElement,
  };
}

function wrapBlockWithContextMenu(
  block: MarkdownBlock,
  ctx: BlockRendererContext,
  node: React.ReactNode
) {
  return (
    <div
      key={block.id}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.openBlockContextMenu(e.target as HTMLElement | null, block, {
          x: e.clientX,
          y: e.clientY,
        });
      }}
    >
      {node}
    </div>
  );
}

function renderReadModeTextBlock(block: MarkdownBlock, ctx: BlockRendererContext): React.ReactNode {
  if (block.type === 'empty') {
    return (
      <div
        key={block.id}
        data-block-start={block.startLine}
        data-block-end={block.endLine}
        className="min-h-[24px]"
      />
    );
  }
  if (block.type === 'heading') {
    return (
      <div
        key={block.id}
        data-block-start={block.startLine}
        data-block-end={block.endLine}
        className={READ_HEADING_SIZES[block.level || 1] || READ_HEADING_SIZES[1]}
      >
        <InlineMarkdownRenderer
          text={block.content}
          inlinePlugins={ctx.inlinePlugins}
          onWikiLinkClick={ctx.onWikiLinkClick}
        />
      </div>
    );
  }
  return (
    <div
      key={block.id}
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      className={`${ctx.fontBodyClass} text-[16px] leading-[1.75]`}
    >
      <InlineMarkdownRenderer
        text={block.content}
        inlinePlugins={ctx.inlinePlugins}
        onWikiLinkClick={ctx.onWikiLinkClick}
      />
    </div>
  );
}

const renderFrontmatterBlock: BlockRenderer = (block, _idx, ctx) => (
  <PropertiesBlock
    key={block.id}
    docId={ctx.docId}
    frontmatterLines={block.frontmatterLines || []}
    isLiveMode={ctx.editorMode === 'live'}
    onChangeFrontmatter={(nextRaw) => {
      ctx.replaceLines(block.startLine, block.endLine, nextRaw);
    }}
    onRemoveFrontmatter={() => {
      const lines = ctx.docContent.split('\n');
      const remaining = lines.slice(block.endLine + 1);
      if (remaining[0] === '' && remaining.length > 1) remaining.shift();
      ctx.onChangeContent(ctx.docId, remaining.join('\n'));
    }}
    onWikiLinkClick={ctx.onWikiLinkClick}
    onShowToast={ctx.onShowToast}
  />
);

const renderHrBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'live' && ctx.focusedLine === block.startLine) {
    const commonProps = getInlineLineProps(block, idx, ctx);
    return wrapBlockWithContextMenu(
      block,
      ctx,
      <div data-block-start={block.startLine} data-block-end={block.endLine} className="py-1">
        <RichInlineLine
          {...commonProps}
          placeholder="---"
          className="font-mono text-sm leading-[1.7] text-[#737373] sepia:text-[#8A7560] dark:text-[#A1A1AA] py-0.5"
        />
      </div>
    );
  }

  return (
    <div
      key={block.id}
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      onClick={() => {
        if (ctx.editorMode !== 'live') return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().length > 0) return;
        ctx.focusBlockAt(block.startLine, block.raw.length);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.openBlockContextMenu(e.target as HTMLElement | null, block, {
          x: e.clientX,
          y: e.clientY,
        });
      }}
      onTouchStart={(e) => ctx.hrLongPress.onTouchStart(e, block)}
      onTouchMove={ctx.hrLongPress.onTouchMove}
      onTouchEnd={ctx.hrLongPress.onTouchEnd}
      onTouchCancel={ctx.hrLongPress.onTouchCancel}
      title={ctx.editorMode === 'live' ? 'Click to edit divider syntax (---)' : undefined}
      className={`py-3.5 -mx-1.5 px-1.5 rounded-lg transition-colors select-none ${
        ctx.editorMode === 'live'
          ? 'cursor-text hover:bg-black/[0.03] sepia:hover:bg-[#E5DBC7]/60 dark:hover:bg-white/[0.04]'
          : 'cursor-default'
      }`}
    >
      <hr className="border-t border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932]" />
    </div>
  );
};

const renderMathBlock: BlockRenderer = (block, _idx, ctx) => (
  <MathBlock
    key={block.id}
    block={block}
    isLiveMode={ctx.editorMode === 'live'}
    isEditing={ctx.editorMode === 'live' && ctx.editingMathLine === block.startLine}
    onStartEditing={() => ctx.setEditingMathLine(block.startLine)}
    onStopEditing={() =>
      ctx.setEditingMathLine((curr) => (curr === block.startLine ? null : curr))
    }
    onUpdateMath={(content) => {
      const wrapped = `$$\n${content}\n$$`;
      ctx.replaceLines(block.startLine, block.endLine, wrapped);
    }}
    onUnwrapBlock={() => {
      ctx.setEditingMathLine(null);
      ctx.replaceLines(block.startLine, block.endLine, '');
      ctx.focusBlockAt(block.startLine, 0);
    }}
    onConvertToInline={() => ctx.onConvertMathBlockToInline(block)}
    onDuplicateBlock={() => ctx.duplicateBlock(block)}
    onDeleteBlock={() => ctx.deleteBlock(block)}
    onSelectAll={ctx.selectAll}
    onShowToast={ctx.onShowToast}
  />
);

const renderCodeBlock: BlockRenderer = (block, _idx, ctx) => (
  <FencedCodeBlock
    key={block.id}
    block={block}
    isLiveMode={ctx.editorMode === 'live'}
    isEditing={ctx.editorMode === 'live' && ctx.editingCodeLine === block.startLine}
    onStartEditing={() => ctx.setEditingCodeLine(block.startLine)}
    onStopEditing={() =>
      ctx.setEditingCodeLine((curr) => (curr === block.startLine ? null : curr))
    }
    onUpdateCode={(lang, content) => {
      const wrapped = `\`\`\`${lang}\n${content}\n\`\`\``;
      ctx.replaceLines(block.startLine, block.endLine, wrapped);
    }}
    onUnwrapBlock={() => {
      ctx.setEditingCodeLine(null);
      ctx.replaceLines(block.startLine, block.endLine, '');
      ctx.focusBlockAt(block.startLine, 0);
    }}
    onDuplicateBlock={() => ctx.duplicateBlock(block)}
    onDeleteBlock={() => ctx.deleteBlock(block)}
    onSelectAll={ctx.selectAll}
    onShowToast={ctx.onShowToast}
  />
);

const renderTableBlock: BlockRenderer = (block, _idx, ctx) => (
  <MarkdownTableBlock
    key={block.id}
    block={block}
    isLiveMode={ctx.editorMode === 'live'}
    inlinePlugins={ctx.inlinePlugins}
    onUpdateTable={(nextMd) => {
      ctx.replaceLines(block.startLine, block.endLine, nextMd);
    }}
    onDeleteTable={() => {
      const lines = ctx.docContent.split('\n');
      lines.splice(block.startLine, block.endLine - block.startLine + 1);
      if (lines.length === 0) lines.push('');
      ctx.onChangeContent(ctx.docId, lines.join('\n'));
    }}
    onWikiLinkClick={ctx.onWikiLinkClick}
  />
);

const renderImageBlock: BlockRenderer = (block, _idx, ctx) => (
  <ImageBlock
    key={block.id}
    block={block}
    isLiveMode={ctx.editorMode === 'live'}
    isCloudSignedIn={ctx.isCloudSignedIn}
    onUpdateImage={(nextAlt, nextSrc) => {
      ctx.replaceLines(block.startLine, block.endLine, `![${nextAlt}](${nextSrc})`);
    }}
    onDuplicateBlock={() => ctx.duplicateBlock(block)}
    onDeleteBlock={() => ctx.deleteBlock(block)}
    onShowToast={ctx.onShowToast}
  />
);

const renderHeadingBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  return wrapBlockWithContextMenu(
    block,
    ctx,
    <div data-block-start={block.startLine} data-block-end={block.endLine}>
      <RichInlineLine
        {...commonProps}
        placeholder="Heading"
        className={LIVE_HEADING_SIZES[block.level || 1] || LIVE_HEADING_SIZES[1]}
      />
    </div>
  );
};

const renderTaskBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  return wrapBlockWithContextMenu(
    block,
    ctx,
    <div
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      className="flex items-start gap-2.5 py-0.5"
      style={{ paddingLeft: `${(block.indent || 0) * 20}px` }}
    >
      {!commonProps.showEditablePrefix && (
        <div className="h-[27px] flex items-center shrink-0 select-none">
          <button
            type="button"
            aria-label={block.checked ? 'Mark task incomplete' : 'Mark task complete'}
            onClick={() => ctx.toggleCheckbox(block)}
            className="w-8 h-8 -ml-1.5 -mr-1.5 flex items-center justify-center rounded-lg hover:bg-[#F2F2F0] sepia:hover:bg-[#E5DBC7] dark:hover:bg-[#1E2129] transition-colors cursor-pointer"
          >
            <span
              className={`w-[18px] h-[18px] rounded-[5px] border flex items-center justify-center transition-colors ${
                block.checked
                  ? 'bg-[var(--folio-accent)] border-[var(--folio-accent)] text-white'
                  : 'border-[#A3A3A3] sepia:border-[#9E8B74] dark:border-[#52525B] bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D]'
              }`}
            >
              {block.checked && <Check className="w-3 h-3 stroke-[2.75]" />}
            </span>
          </button>
        </div>
      )}
      <div className="flex-1 min-w-0">
        <RichInlineLine
          {...commonProps}
          placeholder="To-do item"
          className={`${ctx.fontBodyClass} text-[16px] leading-[1.7] ${
            block.checked
              ? 'line-through text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A]'
              : 'text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]'
          }`}
        />
      </div>
    </div>
  );
};

const renderBulletBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  return wrapBlockWithContextMenu(
    block,
    ctx,
    <div
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      className="flex items-start gap-2.5 py-0.5"
      style={{ paddingLeft: `${(block.indent || 0) * 20}px` }}
    >
      {!commonProps.showEditablePrefix && (
        <span
          className="h-[27px] inline-flex items-center shrink-0 select-none"
          aria-hidden="true"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-[#737373] sepia:bg-[#8A7560] dark:bg-[#71717A]" />
        </span>
      )}
      <div className="flex-1 min-w-0">
        <RichInlineLine
          {...commonProps}
          placeholder="List item"
          className={`${ctx.fontBodyClass} text-[16px] leading-[1.7] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]`}
        />
      </div>
    </div>
  );
};

const renderOrderedBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  return wrapBlockWithContextMenu(
    block,
    ctx,
    <div
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      className="flex items-start gap-2.5 py-0.5"
      style={{ paddingLeft: `${(block.indent || 0) * 20}px` }}
    >
      {!commonProps.showEditablePrefix && (
        <span className="h-[27px] inline-flex items-center font-mono text-sm tabular-nums min-w-[20px] text-[#737373] sepia:text-[#8A7560] dark:text-[#71717A] shrink-0 select-none">
          {block.orderedMarker}
        </span>
      )}
      <div className="flex-1 min-w-0">
        <RichInlineLine
          {...commonProps}
          placeholder="List item"
          className={`${ctx.fontBodyClass} text-[16px] leading-[1.7] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]`}
        />
      </div>
    </div>
  );
};

const renderBlockquoteBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  return wrapBlockWithContextMenu(
    block,
    ctx,
    <blockquote
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      className="my-2 rounded-xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] px-4 py-3"
    >
      <RichInlineLine
        {...commonProps}
        placeholder="Quote"
        className={`${ctx.fontBodyClass} text-[15.5px] leading-[1.7] italic text-[#404040] sepia:text-[#4A3B2C] dark:text-[#D4D4D8]`}
      />
    </blockquote>
  );
};

const renderPluginBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  if (!block.pluginMatch) return renderParagraphBlock(block, idx, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  const match = block.pluginMatch;
  const styles = PLUGIN_ACCENT_STYLES[match.plugin.accentColor] || PLUGIN_ACCENT_STYLES.blue;
  const headingGroup =
    match.groups.length > 1
      ? match.groups[0]
      : match.plugin.labelPrefix || match.plugin.name;

  return wrapBlockWithContextMenu(
    block,
    ctx,
    <div
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      className={`my-2 rounded-xl px-4 py-3 ${styles.surface} ${styles.text}`}
    >
      <div
        className={`text-xs font-semibold tracking-tight mb-1 select-none ${styles.accentText}`}
      >
        <span>{headingGroup}</span>
      </div>
      <RichInlineLine
        {...commonProps}
        placeholder="Callout text"
        className={`${ctx.fontBodyClass} text-[15.5px] leading-[1.65]`}
      />
    </div>
  );
};

const renderParagraphBlock: BlockRenderer = (block, idx, ctx) => {
  if (ctx.editorMode === 'read') return renderReadModeTextBlock(block, ctx);
  const commonProps = getInlineLineProps(block, idx, ctx);
  return wrapBlockWithContextMenu(
    block,
    ctx,
    <div data-block-start={block.startLine} data-block-end={block.endLine}>
      <RichInlineLine
        {...commonProps}
        placeholder={idx === 0 ? 'Start writing…' : undefined}
        className={`${ctx.fontBodyClass} text-[16px] leading-[1.75] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] py-0.5`}
      />
    </div>
  );
};

/**
 * Extensible block-type renderer registry.
 * Add new rich block renderers (e.g., table charts, function plots, callouts, diagrams)
 * by registering them here without modifying LiveMarkdownEditor.
 */
export const BLOCK_RENDERERS: Record<MarkdownBlock['type'], BlockRenderer> = {
  frontmatter: renderFrontmatterBlock,
  hr: renderHrBlock,
  image: renderImageBlock,
  'math-block': renderMathBlock,
  code: renderCodeBlock,
  table: renderTableBlock,
  heading: renderHeadingBlock,
  task: renderTaskBlock,
  bullet: renderBulletBlock,
  ordered: renderOrderedBlock,
  blockquote: renderBlockquoteBlock,
  'plugin-block': renderPluginBlock,
  paragraph: renderParagraphBlock,
  empty: renderParagraphBlock,
};

export function renderEditorBlock(
  block: MarkdownBlock,
  idx: number,
  ctx: BlockRendererContext
): React.ReactNode {
  const renderer = BLOCK_RENDERERS[block.type] || renderParagraphBlock;
  return renderer(block, idx, ctx);
}
