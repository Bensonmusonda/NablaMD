import React, { useCallback, useEffect, useRef } from 'react';
import {
  buildCaretAwareDomFragment,
  findTokenIndexAtMarkdownOffset,
  getMarkdownCaretInfo,
  getMarkdownOffsetAtPoint,
  serializeInlineDomToMarkdown,
  setCaretAtMarkdownOffset,
  tokenizeInlineMarkdown,
} from '../../lib/inlineDom';
import { computeSmartAutoClose } from '../../lib/smartAutoClose';
import { getCaretPointFromCoords } from './editorUtils';
import { RichInlineLineProps } from './types';

export const RichInlineLine: React.FC<RichInlineLineProps> = ({
  block,
  blockIndex,
  isBlockFocused,
  showEditablePrefix,
  pendingCaretRawOffset,
  onClearPendingCaret,
  className,
  placeholder,
  inlinePlugins,
  onFocusBlock,
  onFocusBlockAt,
  onBlurBlock,
  onCaretOffsetChange,
  onCommitInlineText,
  onConvertToMathBlock,
  onOpenInlineMath,
  onKeyDownBlock,
  onWikiLinkClick,
  registerElement,
}) => {
  const elRef = useRef<HTMLDivElement | null>(null);
  const isComposingRef = useRef(false);
  const activeTokenIdxRef = useRef<number | null>(null);
  const pendingWikiOpenRef = useRef<string | null>(null);
  const lastAppliedContentRef = useRef<string | null>(null);
  const lastShowPrefixRef = useRef<boolean>(false);
  const lastPrefixLenRef = useRef<number>(0);
  const lastTokenCountRef = useRef<number>(0);
  const lastTagSignatureRef = useRef<string>('');
  const lastPluginSignatureRef = useRef<string>('');

  const pluginSig = inlinePlugins.map((p) => p.plugin.id + p.plugin.pattern).join('|');
  const blockPrefixLen = block.prefix?.length || 0;
  const activePrefixLen = showEditablePrefix ? blockPrefixLen : 0;
  const displayText = showEditablePrefix ? block.raw : block.content;

  const renderDom = useCallback(
    (
      markdownText: string,
      activeIdx: number | null,
      restoreOffset?: number | null,
      prefixLen = 0
    ) => {
      const el = elRef.current;
      if (!el) return;
      const { fragment, tokens } = buildCaretAwareDomFragment(
        el.ownerDocument,
        markdownText,
        inlinePlugins,
        activeIdx,
        prefixLen
      );
      el.replaceChildren(fragment);
      activeTokenIdxRef.current = activeIdx;
      lastAppliedContentRef.current = markdownText;
      lastShowPrefixRef.current = prefixLen > 0;
      lastPrefixLenRef.current = prefixLen;
      lastTokenCountRef.current = tokens.filter((t) => t.kind !== 'text').length;
      lastTagSignatureRef.current = tokens
        .filter((t) => t.kind === 'tag')
        .map((t) => t.raw)
        .join('\0');
      lastPluginSignatureRef.current = pluginSig;

      if (restoreOffset !== undefined && restoreOffset !== null) {
        setCaretAtMarkdownOffset(el, restoreOffset);
      }
    },
    [inlinePlugins, pluginSig]
  );

  // Checks if caret entered or exited a specific inline token and expands/collapses ONLY that token
  const syncActiveTokenToCaret = useCallback(() => {
    const el = elRef.current;
    if (!el || document.activeElement !== el || isComposingRef.current) return;

    const { mdOffset, activeTokenIdx: domIdx } = getMarkdownCaretInfo(el);
    const curText = serializeInlineDomToMarkdown(el);
    const curPrefixLen = lastShowPrefixRef.current ? lastPrefixLenRef.current : 0;
    const inlineText = curPrefixLen > 0 ? curText.slice(curPrefixLen) : curText;
    const tokens = tokenizeInlineMarkdown(inlineText, inlinePlugins);
    const inlineOffset = Math.max(0, mdOffset - curPrefixLen);

    let nextTokenIdx: number | null = null;
    let targetInlineOffset = inlineOffset;

    if (mdOffset < curPrefixLen) {
      nextTokenIdx = null;
    } else if (domIdx !== null && activeTokenIdxRef.current !== domIdx) {
      // User clicked or stepped directly into a collapsed token: expand that specific token
      nextTokenIdx = domIdx;
      const tok = tokens[domIdx];
      if (tok) {
        let tokStart = 0;
        for (let i = 0; i < domIdx; i++) tokStart += tokens[i].raw.length;
        const innerMin = tokStart + tok.prefix.length;
        const innerMax = tokStart + tok.raw.length - tok.suffix.length;
        targetInlineOffset = Math.max(
          innerMin,
          Math.min(inlineOffset, Math.max(innerMin, innerMax))
        );
      }
    } else {
      // Either caret is in plain text or inside the already-active token: use strict bounds
      nextTokenIdx = findTokenIndexAtMarkdownOffset(tokens, inlineOffset, true, true);
    }

    const targetDisplayOffset = curPrefixLen + targetInlineOffset;
    if (nextTokenIdx !== activeTokenIdxRef.current) {
      renderDom(curText, nextTokenIdx, targetDisplayOffset, curPrefixLen);
    }

    const rawOffset = lastShowPrefixRef.current
      ? targetDisplayOffset
      : blockPrefixLen + targetInlineOffset;
    onCaretOffsetChange(block.startLine, rawOffset);
  }, [block.startLine, blockPrefixLen, inlinePlugins, onCaretOffsetChange, renderDom]);

  const syncActiveTokenToCaretRef = useRef(syncActiveTokenToCaret);
  syncActiveTokenToCaretRef.current = syncActiveTokenToCaret;

  // Hydrate on mount, prefix transitions, external updates (Undo/Redo/sync), or pending caret placement
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const currentDomSerialized = serializeInlineDomToMarkdown(el);
    const prefixModeChanged =
      lastShowPrefixRef.current !== showEditablePrefix ||
      (showEditablePrefix && lastPrefixLenRef.current !== activePrefixLen);
    const isDomOutOfSync = currentDomSerialized !== displayText;
    const isFocused = document.activeElement === el;

    const shouldHydrate =
      lastAppliedContentRef.current === null ||
      lastPluginSignatureRef.current !== pluginSig ||
      prefixModeChanged ||
      isDomOutOfSync;

    const pendingDisplayOffset =
      pendingCaretRawOffset !== null
        ? showEditablePrefix
          ? pendingCaretRawOffset
          : Math.max(0, pendingCaretRawOffset - blockPrefixLen)
        : null;

    if (shouldHydrate) {
      let restoreOffset: number | null = isBlockFocused ? pendingDisplayOffset : null;
      if (isFocused && restoreOffset === null) {
        const { mdOffset: curDomOffset } = getMarkdownCaretInfo(el);
        if (
          !lastShowPrefixRef.current &&
          showEditablePrefix &&
          currentDomSerialized === block.content
        ) {
          restoreOffset = activePrefixLen + curDomOffset;
        } else if (
          lastShowPrefixRef.current &&
          !showEditablePrefix &&
          currentDomSerialized !== block.content
        ) {
          restoreOffset = Math.max(0, curDomOffset - lastPrefixLenRef.current);
        } else {
          restoreOffset = Math.min(curDomOffset, displayText.length);
        }
      }

      let targetToken: number | null = isFocused ? activeTokenIdxRef.current : null;
      if (restoreOffset !== null && targetToken === null) {
        const inlineStr =
          activePrefixLen > 0 ? displayText.slice(activePrefixLen) : displayText;
        const inlineOff = Math.max(0, restoreOffset - activePrefixLen);
        targetToken = findTokenIndexAtMarkdownOffset(
          tokenizeInlineMarkdown(inlineStr, inlinePlugins),
          inlineOff,
          true,
          true
        );
      }
      renderDom(displayText, targetToken, restoreOffset, activePrefixLen);

      if (isBlockFocused && pendingCaretRawOffset !== null) {
        el.focus({ preventScroll: true });
        onCaretOffsetChange(block.startLine, pendingCaretRawOffset);
        onClearPendingCaret();
        syncActiveTokenToCaretRef.current();
      }
    } else if (isBlockFocused && pendingDisplayOffset !== null && pendingCaretRawOffset !== null) {
      el.focus({ preventScroll: true });
      const inlineStr =
        activePrefixLen > 0 ? displayText.slice(activePrefixLen) : displayText;
      const inlineOff = Math.max(0, pendingDisplayOffset - activePrefixLen);
      const tokenAtPending = findTokenIndexAtMarkdownOffset(
        tokenizeInlineMarkdown(inlineStr, inlinePlugins),
        inlineOff,
        true,
        true
      );
      if (tokenAtPending !== null && tokenAtPending !== activeTokenIdxRef.current) {
        renderDom(displayText, tokenAtPending, pendingDisplayOffset, activePrefixLen);
      } else {
        setCaretAtMarkdownOffset(el, pendingDisplayOffset);
      }
      onCaretOffsetChange(block.startLine, pendingCaretRawOffset);
      onClearPendingCaret();
      syncActiveTokenToCaretRef.current();
    }
  }, [
    activePrefixLen,
    block.content,
    block.startLine,
    blockPrefixLen,
    displayText,
    inlinePlugins,
    isBlockFocused,
    onCaretOffsetChange,
    onClearPendingCaret,
    pendingCaretRawOffset,
    pluginSig,
    renderDom,
    showEditablePrefix,
  ]);

  const handleInput = () => {
    const el = elRef.current;
    if (!el) return;

    const curPrefixLen = lastShowPrefixRef.current ? lastPrefixLenRef.current : 0;

    if (!isComposingRef.current && curPrefixLen === 0 && block.type === 'paragraph') {
      // Check block-level markdown shortcuts at start of paragraph
      const plain = (el.textContent || '').replace(/\u200B/g, '');
      const headingShortcut = plain.match(/^(#{1,6})\s(.*)$/);
      const taskShortcut = plain.match(/^[-*+]\s\[([ xX])\]\s(.*)$/);
      const bulletShortcut = plain.match(/^[-*+]\s(.*)$/);
      const orderedShortcut = plain.match(/^(\d+\.)\s(.*)$/);
      const calloutShortcut = plain.match(/^>\s*\[!(NOTE|TIP|WARN|IDEA)\]\s(.*)$/i);
      const quoteShortcut = plain.match(/^>\s(.*)$/);

      if (headingShortcut) {
        onCommitInlineText(block, `${headingShortcut[1]} ${headingShortcut[2]}`, true);
        return;
      }
      if (taskShortcut) {
        onCommitInlineText(block, `- [${taskShortcut[1]}] ${taskShortcut[2]}`, true);
        return;
      }
      if (bulletShortcut) {
        onCommitInlineText(block, `- ${bulletShortcut[1]}`, true);
        return;
      }
      if (orderedShortcut) {
        onCommitInlineText(block, `${orderedShortcut[1]} ${orderedShortcut[2]}`, true);
        return;
      }
      if (calloutShortcut) {
        onCommitInlineText(
          block,
          `> [!${calloutShortcut[1].toUpperCase()}] ${calloutShortcut[2]}`,
          true
        );
        return;
      }
      if (quoteShortcut) {
        onCommitInlineText(block, `> ${quoteShortcut[1]}`, true);
        return;
      }
    }

    const { mdOffset } = getMarkdownCaretInfo(el);
    const nextText = serializeInlineDomToMarkdown(el);
    const inlineText = curPrefixLen > 0 ? nextText.slice(curPrefixLen) : nextText;
    const nextTokens = tokenizeInlineMarkdown(inlineText, inlinePlugins);
    const nextTokenCount = nextTokens.filter((t) => t.kind !== 'text').length;
    const nextTagSignature = nextTokens
      .filter((t) => t.kind === 'tag')
      .map((t) => t.raw)
      .join('\0');

    // If a new inline token was just completed in plain text (e.g. **bold** or ==mark==):
    // - If the caret is strictly inside the token (e.g. typing inside auto-closed **|** or $|$),
    //   keep that token expanded so the user can keep typing naturally inside it.
    // - If a #tag token was created, extended, or shortened, keep the caret inside that tag span
    //   when positioned inside or at its trailing edge so typing #physics flows seamlessly.
    // - Otherwise (caret at/past the closing delimiter), collapse it cleanly right away!
    if (!isComposingRef.current && nextTagSignature !== lastTagSignatureRef.current) {
      const inlineOff = Math.max(0, mdOffset - curPrefixLen);
      const inclusiveIdx = findTokenIndexAtMarkdownOffset(nextTokens, inlineOff, true, false);
      const activeIdx =
        inclusiveIdx !== null && nextTokens[inclusiveIdx]?.kind === 'tag'
          ? inclusiveIdx
          : findTokenIndexAtMarkdownOffset(nextTokens, inlineOff, true, true);
      renderDom(nextText, activeIdx, mdOffset, curPrefixLen);
    } else if (!isComposingRef.current && nextTokenCount > lastTokenCountRef.current) {
      const inlineOff = Math.max(0, mdOffset - curPrefixLen);
      const insideIdx = findTokenIndexAtMarkdownOffset(nextTokens, inlineOff, true, true);
      renderDom(nextText, insideIdx, mdOffset, curPrefixLen);
    } else if (!isComposingRef.current && nextTokenCount < lastTokenCountRef.current) {
      // User deleted a syntax delimiter inside an active token -> unformat to plain text
      renderDom(nextText, null, mdOffset, curPrefixLen);
    } else {
      lastAppliedContentRef.current = nextText;
      lastTokenCountRef.current = nextTokenCount;
      lastTagSignatureRef.current = nextTagSignature;
    }

    const rawOffset = lastShowPrefixRef.current ? mdOffset : blockPrefixLen + mdOffset;
    onCaretOffsetChange(block.startLine, rawOffset);
    onCommitInlineText(block, nextText, lastShowPrefixRef.current);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = elRef.current;
    if (
      el &&
      !isComposingRef.current &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      (e.key === '*' ||
        e.key === '$' ||
        e.key === '`' ||
        e.key === '~' ||
        e.key === '=' ||
        e.key === 'Backspace')
    ) {
      const curText = serializeInlineDomToMarkdown(el);
      const curPrefixLen = lastShowPrefixRef.current ? lastPrefixLenRef.current : 0;
      const sel = window.getSelection();
      let selStart = getMarkdownCaretInfo(el).mdOffset;
      let selEnd = selStart;

      if (
        sel &&
        sel.rangeCount > 0 &&
        !sel.isCollapsed &&
        el.contains(sel.anchorNode) &&
        el.contains(sel.focusNode)
      ) {
        const range = sel.getRangeAt(0);
        selStart = getMarkdownOffsetAtPoint(el, range.startContainer, range.startOffset).mdOffset;
        selEnd = getMarkdownOffsetAtPoint(el, range.endContainer, range.endOffset).mdOffset;
      }

      const smart = computeSmartAutoClose({
        key: e.key,
        lineText: curText,
        selStart,
        selEnd,
        isLiveMode: true,
        allowBlockMathPromotion:
          (block.type === 'paragraph' || block.type === 'empty') && curPrefixLen === 0,
      });

      if (smart) {
        e.preventDefault();
        e.stopPropagation();

        if (smart.kind === 'convert-to-math-block') {
          onConvertToMathBlock?.(block);
          return;
        }

        const inlineText = curPrefixLen > 0 ? smart.nextText.slice(curPrefixLen) : smart.nextText;
        const inlineOff = Math.max(0, smart.nextCaret - curPrefixLen);
        const tokens = tokenizeInlineMarkdown(inlineText, inlinePlugins);
        const targetTokenIdx = findTokenIndexAtMarkdownOffset(tokens, inlineOff, true, true);
        renderDom(smart.nextText, targetTokenIdx, smart.nextCaret, curPrefixLen);

        const rawOffset = lastShowPrefixRef.current
          ? smart.nextCaret
          : blockPrefixLen + smart.nextCaret;
        onCaretOffsetChange(block.startLine, rawOffset);
        if (smart.nextText !== curText) {
          onCommitInlineText(block, smart.nextText, lastShowPrefixRef.current);
        }
        return;
      }
    }

    onKeyDownBlock(e, block, blockIndex, showEditablePrefix);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const wikiOpenBtn = target?.closest('[data-wikilink-open]');
    if (wikiOpenBtn) {
      const targetName = wikiOpenBtn.getAttribute('data-wikilink-open') || '';
      if (targetName.trim()) {
        pendingWikiOpenRef.current = targetName.trim();
      }
      return;
    }
    pendingWikiOpenRef.current = null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-wikilink-open]')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (target?.closest('[data-link-open]')) {
      e.stopPropagation();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    const wikiOpenBtn = target?.closest('[data-wikilink-open]');
    if (wikiOpenBtn) {
      const targetName = wikiOpenBtn.getAttribute('data-wikilink-open') || '';
      pendingWikiOpenRef.current = null;
      if (targetName.trim()) {
        e.preventDefault();
        e.stopPropagation();
        onWikiLinkClick(targetName.trim());
        return;
      }
    }

    // Let the explicit "Open ↗" link chip open external URLs natively
    if (target?.closest('[data-link-open]')) {
      e.stopPropagation();
      return;
    }

    // Desktop Cmd/Ctrl+Click opens collapsed links or wiki-links directly
    if (e.metaKey || e.ctrlKey) {
      const linkEl = target?.closest('a[data-md="link"]');
      if (linkEl) {
        e.stopPropagation();
        return;
      }
      const wikiEl = target?.closest('[data-template="wikilink"]');
      const targetName = wikiEl?.getAttribute('data-target') || '';
      if (targetName.trim()) {
        e.preventDefault();
        e.stopPropagation();
        onWikiLinkClick(targetName.trim());
        return;
      }
    }

    // Prevent navigating away on regular tap/click so user can edit or tap "Open ↗"
    if (target?.closest('a[data-md="link"]')) {
      e.preventDefault();
    }

    const el = elRef.current;
    if (!el) return;

    // Preserve multi-character or cross-block text selections instead of collapsing into editing
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().length > 0) {
      return;
    }

    // Tapping a rendered inline math chip opens the interactive visual math editor directly
    if (!e.metaKey && !e.ctrlKey && !e.shiftKey && onOpenInlineMath) {
      const mathChip = target?.closest<HTMLElement>(
        '[data-md="plugin"][data-template="math"][data-token-idx]'
      );
      if (mathChip) {
        const idxAttr = mathChip.getAttribute('data-token-idx');
        const tokenIdx = idxAttr !== null ? Number(idxAttr) : NaN;
        if (!Number.isNaN(tokenIdx)) {
          e.preventDefault();
          e.stopPropagation();
          onOpenInlineMath(block.startLine, tokenIdx);
          return;
        }
      }
    }

    if (!isBlockFocused) {
      let clickedMdOffset = 0;
      if (sel && sel.rangeCount > 0 && sel.anchorNode && el.contains(sel.anchorNode)) {
        clickedMdOffset = getMarkdownOffsetAtPoint(el, sel.anchorNode, sel.anchorOffset).mdOffset;
      } else {
        const pt = getCaretPointFromCoords(el.ownerDocument, e.clientX, e.clientY);
        if (pt && el.contains(pt.node)) {
          clickedMdOffset = getMarkdownOffsetAtPoint(el, pt.node, pt.offset).mdOffset;
        }
      }
      const rawOffset = blockPrefixLen + clickedMdOffset;
      onFocusBlockAt(block.startLine, rawOffset);
      // Enable contentEditable & focus synchronously inside gesture so mobile keyboards open
      el.contentEditable = 'true';
      el.focus({ preventScroll: true });
      return;
    }

    // Sync token reveal on click (after browser places Selection caret)
    requestAnimationFrame(() => syncActiveTokenToCaret());
  };

  return (
    <div
      ref={(node) => {
        elRef.current = node;
        registerElement(block.startLine, node);
      }}
      contentEditable={isBlockFocused || undefined}
      suppressContentEditableWarning
      role="textbox"
      aria-multiline="false"
      data-placeholder={placeholder}
      onFocus={() => {
        onFocusBlock(block.startLine);
        requestAnimationFrame(() => syncActiveTokenToCaret());
      }}
      onBlur={() => {
        const pendingTarget = pendingWikiOpenRef.current;
        pendingWikiOpenRef.current = null;
        if (activeTokenIdxRef.current !== null || lastShowPrefixRef.current) {
          renderDom(block.content, null, undefined, 0);
        }
        onBlurBlock(block.startLine);
        if (pendingTarget) {
          onWikiLinkClick(pendingTarget);
        }
      }}
      onInput={handleInput}
      onKeyUp={() => {
        if (!isComposingRef.current) {
          syncActiveTokenToCaret();
        }
      }}
      onCompositionStart={() => {
        isComposingRef.current = true;
      }}
      onCompositionEnd={() => {
        isComposingRef.current = false;
        handleInput();
      }}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onMouseDown={handleMouseDown}
      onClick={handleClick}
      className={`outline-none min-h-[1.6em] break-words cursor-text empty:before:content-[attr(data-placeholder)] empty:before:text-[#A3A3A3] sepia:empty:before:text-[#9E8B74] dark:empty:before:text-[#52525B] ${className}`}
    />
  );
};
