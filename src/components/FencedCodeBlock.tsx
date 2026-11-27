import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Layers,
  Pencil,
  Pilcrow,
  Trash2,
} from 'lucide-react';
import { useLongPressContextMenu } from '../hooks/useLongPressContextMenu';
import {
  CODE_TOKEN_CLASSES,
  getCodeDiagnostics,
  tokenizeCodeLines,
} from '../lib/codeHighlight';
import { MarkdownBlock } from '../lib/markdownEngine';
import { ContextMenu, ContextMenuItem } from './ContextMenu';

interface FencedCodeBlockProps {
  block: MarkdownBlock;
  isLiveMode: boolean;
  isEditing: boolean;
  onStartEditing: () => void;
  onStopEditing: () => void;
  onUpdateCode: (language: string, content: string) => void;
  onUnwrapBlock: () => void;
  onDuplicateBlock?: () => void;
  onDeleteBlock?: () => void;
  onSelectAll: () => void;
  onShowToast?: (msg: string) => void;
}

const CODE_LANGUAGES: Array<{ id: string; label: string }> = [
  { id: '', label: 'Plain text' },
  { id: 'typescript', label: 'TypeScript' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'tsx', label: 'TSX' },
  { id: 'python', label: 'Python' },
  { id: 'json', label: 'JSON' },
  { id: 'bash', label: 'Bash / Shell' },
  { id: 'css', label: 'CSS' },
  { id: 'html', label: 'HTML' },
  { id: 'sql', label: 'SQL' },
  { id: 'yaml', label: 'YAML' },
  { id: 'markdown', label: 'Markdown' },
];

export const FencedCodeBlock: React.FC<FencedCodeBlockProps> = ({
  block,
  isLiveMode,
  isEditing,
  onStartEditing,
  onStopEditing,
  onUpdateCode,
  onUnwrapBlock,
  onDuplicateBlock,
  onDeleteBlock,
  onSelectAll,
  onShowToast,
}) => {
  const [copied, setCopied] = useState(false);
  const [menuPosition, setMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const langInputRef = useRef<HTMLInputElement | null>(null);
  const wasEditingRef = useRef(false);

  const language = block.language || '';

  const tokenizedLines = useMemo(
    () => tokenizeCodeLines(block.content, language),
    [block.content, language]
  );

  const diagnostics = useMemo(
    () => getCodeDiagnostics(block.content, language),
    [block.content, language]
  );

  const diagnosticLines = useMemo(
    () => new Set(diagnostics.map((d) => d.line)),
    [diagnostics]
  );

  useEffect(() => {
    if (isEditing && !wasEditingRef.current) {
      const ta = textareaRef.current;
      const langEl = langInputRef.current;
      if (ta && document.activeElement !== langEl) {
        ta.focus({ preventScroll: true });
      }
    }
    wasEditingRef.current = isEditing;
  }, [isEditing]);

  const longPress = useLongPressContextMenu<null>({
    shouldIgnore: (e) => {
      const target = e.target as HTMLElement | null;
      if (isEditing && target?.closest('textarea, input, button')) return true;
      return Boolean(target?.closest('button'));
    },
    onLongPress: (_payload, pos) => {
      setMenuPosition(pos);
    },
  });

  const copyCode = () => {
    void navigator.clipboard?.writeText(block.content);
    setCopied(true);
    onShowToast?.('Code copied');
    window.setTimeout(() => setCopied(false), 1600);
  };

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    const items: ContextMenuItem[] = [];

    if (isLiveMode) {
      items.push(
        isEditing
          ? {
              id: 'code-done',
              label: 'Done Editing',
              icon: <Check className="w-3.5 h-3.5" />,
              onSelect: onStopEditing,
            }
          : {
              id: 'code-edit',
              label: 'Edit Code',
              icon: <Pencil className="w-3.5 h-3.5" />,
              onSelect: onStartEditing,
            }
      );
    }

    items.push({
      id: 'code-copy',
      label: 'Copy Code',
      icon: <Copy className="w-3.5 h-3.5" />,
      onSelect: copyCode,
    });

    if (isLiveMode) {
      items.push({
        id: 'code-language',
        label: 'Language',
        icon: <Code2 className="w-3.5 h-3.5" />,
        children: CODE_LANGUAGES.map((lang) => ({
          id: `lang-${lang.id || 'plain'}`,
          label: lang.label,
          active: language.toLowerCase() === lang.id,
          onSelect: () => onUpdateCode(lang.id, block.content),
        })),
      });

      if (onDuplicateBlock) {
        items.push({
          id: 'code-duplicate',
          label: 'Duplicate Block',
          icon: <Layers className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: onDuplicateBlock,
        });
      }

      items.push({
        id: 'code-unwrap',
        label: 'Unwrap to Plain Text',
        icon: <Pilcrow className="w-3.5 h-3.5" />,
        separatorBefore: !onDuplicateBlock,
        onSelect: onUnwrapBlock,
      });

      if (onDeleteBlock) {
        items.push({
          id: 'code-delete',
          label: 'Delete Code Block',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: onDeleteBlock,
        });
      }
    }

    return items;
  }, [
    block.content,
    isEditing,
    isLiveMode,
    language,
    onDeleteBlock,
    onDuplicateBlock,
    onStartEditing,
    onStopEditing,
    onUnwrapBlock,
    onUpdateCode,
  ]);

  const handleContainerBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!isEditing) return;
    const nextTarget = e.relatedTarget as Node | null;
    if (nextTarget && containerRef.current?.contains(nextTarget)) {
      return;
    }
    onStopEditing();
  };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = e.currentTarget;
    const val = ta.value;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? 0;

    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
      if (start === 0 && end === val.length) {
        e.preventDefault();
        e.stopPropagation();
        onSelectAll();
      }
      return;
    }

    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
      e.preventDefault();
      e.stopPropagation();
      onStopEditing();
      return;
    }

    if (e.key === 'Backspace' && val === '' && start === 0 && end === 0) {
      e.preventDefault();
      e.stopPropagation();
      onUnwrapBlock();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();

      if (start === end && !e.shiftKey) {
        const nextVal = val.slice(0, start) + '  ' + val.slice(end);
        onUpdateCode(language, nextVal);
        requestAnimationFrame(() => {
          ta.setSelectionRange(start + 2, start + 2);
        });
        return;
      }

      const lineStart = val.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const lineEndIdx = val.indexOf('\n', end);
      const blockEnd = lineEndIdx === -1 ? val.length : lineEndIdx;
      const selectedSlice = val.slice(lineStart, blockEnd);
      const selectedLines = selectedSlice.split('\n');

      let deltaStart = 0;
      let deltaTotal = 0;

      const updatedLines = selectedLines.map((line, idx) => {
        if (e.shiftKey) {
          const removeMatch = line.match(/^( {1,2}|\t)/);
          const removed = removeMatch ? removeMatch[0].length : 0;
          if (idx === 0) deltaStart = -removed;
          deltaTotal -= removed;
          return line.slice(removed);
        }
        if (idx === 0) deltaStart = 2;
        deltaTotal += 2;
        return `  ${line}`;
      });

      const nextVal = val.slice(0, lineStart) + updatedLines.join('\n') + val.slice(blockEnd);
      onUpdateCode(language, nextVal);
      requestAnimationFrame(() => {
        const nextStart = Math.max(lineStart, start + deltaStart);
        const nextEnd = Math.max(nextStart, end + deltaTotal);
        ta.setSelectionRange(nextStart, nextEnd);
      });
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const lineStart = val.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
      const currentLineBeforeCaret = val.slice(lineStart, start);
      const indentMatch = currentLineBeforeCaret.match(/^(\s*)/);
      let indent = indentMatch ? indentMatch[1] : '';
      const trimmedBefore = currentLineBeforeCaret.trimEnd();
      if (
        trimmedBefore.endsWith('{') ||
        trimmedBefore.endsWith('[') ||
        trimmedBefore.endsWith('(') ||
        trimmedBefore.endsWith(':')
      ) {
        indent += '  ';
      }
      const nextVal = val.slice(0, start) + '\n' + indent + val.slice(end);
      onUpdateCode(language, nextVal);
      requestAnimationFrame(() => {
        const caret = start + 1 + indent.length;
        ta.setSelectionRange(caret, caret);
      });
    }
  };

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      data-block-start={block.startLine}
      data-block-end={block.endLine}
      onBlur={handleContainerBlur}
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (isEditing && target?.closest('textarea, input')) return;
        e.preventDefault();
        e.stopPropagation();
        setMenuPosition({ x: e.clientX, y: e.clientY });
      }}
      onTouchStart={(e) => longPress.onTouchStart(e, null)}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      onClick={() => {
        if (longPress.suppressNextClickRef.current) return;
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().length > 0) return;
        if (isLiveMode && !isEditing) {
          onStartEditing();
        }
      }}
      className="group my-2.5 rounded-xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] overflow-hidden outline-none"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 bg-[#EAEAE6]/75 sepia:bg-[#E2D8C4] dark:bg-[#1B1E25] text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
        <div className="flex items-center gap-2 min-w-0">
          {isEditing ? (
            <label
              className="inline-flex items-center font-mono text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] select-none">
                ```
              </span>
              <input
                ref={langInputRef}
                type="text"
                value={language}
                onChange={(e) => {
                  const cleaned = e.target.value.replace(/[^a-zA-Z0-9_+-]/g, '').slice(0, 24);
                  onUpdateCode(cleaned, block.content);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    textareaRef.current?.focus();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    onStopEditing();
                  }
                }}
                placeholder="lang"
                aria-label="Code block language"
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                className="w-24 bg-transparent font-mono text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] focus:outline-none px-1 py-0.5 rounded hover:bg-black/5 dark:hover:bg-white/5 focus:bg-black/5 dark:focus:bg-white/10"
              />
            </label>
          ) : (
            <span className="font-mono select-none truncate">{language || 'code'}</span>
          )}

          {diagnostics.length > 0 && (
            <span
              title={diagnostics.map((d) => `Line ${d.line}: ${d.message}`).join('\n')}
              className="inline-flex items-center gap-1 text-[11px] text-amber-700 sepia:text-amber-800 dark:text-amber-400 truncate select-none"
            >
              <AlertTriangle className="w-3 h-3 shrink-0" />
              <span className="truncate">
                L{diagnostics[0].line}: {diagnostics[0].message}
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0 select-none">
          {isEditing && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onStopEditing();
              }}
              className="px-2 py-1 rounded-md text-xs font-medium text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] transition-colors cursor-pointer"
            >
              Done
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              copyCode();
            }}
            className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:bg-black/5 sepia:hover:bg-[#D7CCB5] dark:hover:bg-white/5 transition-all cursor-pointer ${
              isLiveMode && !isEditing
                ? 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus:opacity-100'
                : 'opacity-100'
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      {isEditing ? (
        <div>
          <textarea
            ref={textareaRef}
            rows={Math.max(2, block.content.split('\n').length)}
            value={block.content}
            onChange={(e) => onUpdateCode(language, e.target.value)}
            onKeyDown={handleTextareaKeyDown}
            placeholder="Write code…"
            aria-label="Code block editor"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="w-full p-3.5 bg-transparent font-mono text-[13px] leading-relaxed text-[#171717] sepia:text-[#2C2218] dark:text-[#E4E4E7] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] resize-y focus:outline-none"
          />
          {diagnostics.length > 0 && (
            <div className="px-3.5 pb-2.5 pt-1 border-t border-[#E2E2DD] sepia:border-[#DDD2BE] dark:border-[#242832] space-y-0.5 text-[11px] font-mono text-amber-700 sepia:text-amber-800 dark:text-amber-400">
              {diagnostics.slice(0, 3).map((d, idx) => (
                <div key={`${d.line}-${idx}`}>
                  Line {d.line}: {d.message}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <pre className="p-3.5 overflow-x-auto font-mono text-[13px] leading-relaxed cursor-text">
          <code>
            {tokenizedLines.map((tokens, lineIdx) => {
              const lineNum = lineIdx + 1;
              const hasIssue = diagnosticLines.has(lineNum);
              return (
                <div
                  key={lineIdx}
                  className={
                    hasIssue
                      ? '-mx-3.5 px-3.5 bg-amber-500/12 dark:bg-amber-400/10'
                      : undefined
                  }
                >
                  {tokens.length === 0
                    ? '\u00A0'
                    : tokens.map((tok, tokIdx) => (
                        <span key={tokIdx} className={CODE_TOKEN_CLASSES[tok.kind]}>
                          {tok.text}
                        </span>
                      ))}
                </div>
              );
            })}
          </code>
        </pre>
      )}

      <ContextMenu
        isOpen={Boolean(menuPosition)}
        position={menuPosition}
        items={contextMenuItems}
        onClose={() => setMenuPosition(null)}
        ariaLabel="Code block options"
      />
    </div>
  );
};
