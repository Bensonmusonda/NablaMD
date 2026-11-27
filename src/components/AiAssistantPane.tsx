import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  BookOpenText,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  ListChecks,
  PenLine,
  Replace,
  RotateCcw,
  Sigma,
  SlidersHorizontal,
  Sparkles,
  Square,
  Table2,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import { useFolio } from '../context/FolioContext';
import { CODE_TOKEN_CLASSES, tokenizeCodeLines } from '../lib/codeHighlight';
import { parseMarkdownBlocks } from '../lib/markdownEngine';
import { renderMathHtml } from '../lib/mathRender';
import { compileActivePlugins, PLUGIN_ACCENT_STYLES } from '../lib/pluginEngine';
import { InlineMarkdownRenderer } from './InlineMarkdownRenderer';
import { EditorSelectionSnapshot } from './LiveMarkdownEditor';

export type AiContextScope = 'note' | 'selection' | 'workspace';
export type AiReasoningMode = 'quick' | 'deep';
export type AiApplyMode = 'insert' | 'replace-selection' | 'replace-note' | 'prepend-properties';

interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actionLabel?: string;
  preferredApply?: AiApplyMode;
  selectionUsed?: EditorSelectionSnapshot | null;
  statusNotice?: string;
  error?: string;
  appliedNotice?: string;
}

interface QuickCapability {
  id: string;
  label: string;
  description: string;
  prompt: string;
  preferredApply: AiApplyMode;
  icon: React.ReactNode;
}

interface AiAssistantPaneProps {
  isOpen: boolean;
  onOpen: () => void;
  onClose: () => void;
  focusMode: boolean;
  pinnedSelection: EditorSelectionSnapshot | null;
  onClearPinnedSelection: () => void;
  onInsertIntoNote: (markdown: string) => void;
  onReplaceSelectionInNote: (
    markdown: string,
    snapshot?: EditorSelectionSnapshot | null
  ) => boolean;
  onReplaceEntireNote: (markdown: string) => void;
  onPrependProperties: (frontmatter: string) => void;
  onUndoLastEdit: () => void;
  canUndo: boolean;
}

const PANE_WIDTH_STORAGE_KEY = 'folio_ai_pane_width';
const DEFAULT_PANE_WIDTH = 368;
const MIN_PANE_WIDTH = 300;
const MAX_PANE_WIDTH = 560;

function loadStoredPaneWidth(): number {
  try {
    const raw = Number(localStorage.getItem(PANE_WIDTH_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_PANE_WIDTH && raw <= MAX_PANE_WIDTH) {
      return raw;
    }
  } catch {
    // Ignore storage restrictions
  }
  return DEFAULT_PANE_WIDTH;
}

function extractApplicableMarkdown(raw: string): string {
  const trimmed = raw.trim();
  const singleFence = trimmed.match(/^```(?:markdown|md|yaml|yml|latex|tex)?\s*\n([\s\S]*?)\n```$/i);
  if (singleFence) {
    return singleFence[1].trim();
  }
  return trimmed;
}

function extractYamlFrontmatter(raw: string): string | null {
  const cleaned = extractApplicableMarkdown(raw);
  const fmMatch = cleaned.match(/^---\s*\n[\s\S]*?\n---/m);
  if (fmMatch) return fmMatch[0].trim();
  if (/^[A-Za-z0-9_.\- ]+\s*:/.test(cleaned) && !cleaned.includes('\n\n#')) {
    return `---\n${cleaned}\n---`;
  }
  return null;
}

function deriveNoteTitleFromMarkdown(raw: string, fallback: string): string {
  const cleaned = extractApplicableMarkdown(raw);
  const hMatch = cleaned.match(/^#{1,3}\s+(.+)$/m);
  if (hMatch) {
    return hMatch[1].replace(/[*_`[\]]/g, '').trim().slice(0, 64) || fallback;
  }
  const firstLine = cleaned
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('---') && !l.startsWith('```'));
  if (firstLine) {
    return firstLine.replace(/[*_`[\]#>-]/g, '').trim().slice(0, 54) || fallback;
  }
  return fallback;
}

const QUICK_CAPABILITIES: QuickCapability[] = [
  {
    id: 'summarize',
    label: 'Summarize',
    description: 'Concise overview and key takeaways',
    prompt:
      'Summarize the active context cleanly with a brief overview and key bullet takeaways in NablaMD Markdown.',
    preferredApply: 'insert',
    icon: <BookOpenText className="w-4 h-4" />,
  },
  {
    id: 'polish',
    label: 'Polish Writing',
    description: 'Tighten clarity, flow, and grammar',
    prompt:
      'Rewrite and polish the text for clarity, flow, and precision while preserving its voice, Markdown formatting, math, and [[Wiki-Links]]. Output only the revised Markdown ready to apply.',
    preferredApply: 'replace-note',
    icon: <Wand2 className="w-4 h-4" />,
  },
  {
    id: 'tasks',
    label: 'Extract Tasks',
    description: 'Turn ideas into - [ ] action items',
    prompt:
      'Extract all actionable next steps and commitments as a clean Markdown task list (`- [ ] ...`). Group briefly if helpful.',
    preferredApply: 'insert',
    icon: <ListChecks className="w-4 h-4" />,
  },
  {
    id: 'continue',
    label: 'Continue Draft',
    description: 'Draft the next natural section',
    prompt:
      'Continue writing from where this note leaves off, matching the existing tone, structure, and Markdown style. Output only the continuation Markdown.',
    preferredApply: 'insert',
    icon: <PenLine className="w-4 h-4" />,
  },
  {
    id: 'explain',
    label: 'Explain Math / Code',
    description: 'Break down formulas, tables, or snippets',
    prompt:
      'Explain the equations, data tables, or code in this context step by step in clear, plain language.',
    preferredApply: 'insert',
    icon: <Sigma className="w-4 h-4" />,
  },
  {
    id: 'table',
    label: 'Structure as Table',
    description: 'Organize facts into a Markdown table',
    prompt:
      'Organize the key items, comparisons, or concepts into a crisp GFM Markdown table. Output the table cleanly.',
    preferredApply: 'insert',
    icon: <Table2 className="w-4 h-4" />,
  },
  {
    id: 'properties',
    label: 'Suggest Properties',
    description: 'Draft YAML frontmatter metadata',
    prompt:
      'Generate a concise YAML frontmatter block (`---` ... `---`) with sensible NablaMD properties (such as `status`, `tags`, `summary`, `updated`) tailored to this note. Output only the YAML frontmatter block.',
    preferredApply: 'prepend-properties',
    icon: <SlidersHorizontal className="w-4 h-4" />,
  },
];

const FOLLOW_UP_PROMPTS = [
  { id: 'shorter', label: 'Make shorter', prompt: 'Condense your previous response to half the length while keeping the core points.' },
  { id: 'examples', label: 'Add examples', prompt: 'Expand the previous answer with 2 concrete examples.' },
  { id: 'tasks', label: 'Convert to tasks', prompt: 'Convert your previous response into a clean `- [ ]` task checklist.' },
  { id: 'table', label: 'Format as table', prompt: 'Reformat your previous response into a clean Markdown table.' },
];

interface AiMarkdownMessageProps {
  markdown: string;
  inlinePlugins: ReturnType<typeof compileActivePlugins>['inlinePlugins'];
  blockPlugins: ReturnType<typeof compileActivePlugins>['blockPlugins'];
  canInsert: boolean;
  onWikiLinkClick: (target: string) => void;
  onInsertSnippet: (snippet: string) => void;
  onCopySnippet: (snippet: string) => void;
}

const AiMarkdownMessage: React.FC<AiMarkdownMessageProps> = ({
  markdown,
  inlinePlugins,
  blockPlugins,
  canInsert,
  onWikiLinkClick,
  onInsertSnippet,
  onCopySnippet,
}) => {
  const blocks = useMemo(
    () => parseMarkdownBlocks(markdown, blockPlugins),
    [markdown, blockPlugins]
  );

  return (
    <div className="space-y-2 text-[13.5px] leading-[1.6] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] break-words">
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
          return (
            <div
              key={block.id}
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
          return (
            <div
              key={block.id}
              className="rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] px-3 py-2.5 overflow-x-auto"
            >
              {html && !error ? (
                <div
                  className="text-center"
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
            />
          </p>
        );
      })}
    </div>
  );
};

export const AiAssistantPane: React.FC<AiAssistantPaneProps> = ({
  isOpen,
  onOpen,
  onClose,
  focusMode,
  pinnedSelection,
  onClearPinnedSelection,
  onInsertIntoNote,
  onReplaceSelectionInNote,
  onReplaceEntireNote,
  onPrependProperties,
  onUndoLastEdit,
  canUndo,
}) => {
  const {
    activeWorkspace,
    activeDocument,
    documents,
    folders,
    plugins,
    editorMode,
    openWikiLink,
    createDocument,
    showToast,
  } = useFolio();

  const [paneWidth, setPaneWidth] = useState<number>(() => loadStoredPaneWidth());
  const [isResizing, setIsResizing] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [scope, setScope] = useState<AiContextScope>('note');
  const [reasoning, setReasoning] = useState<AiReasoningMode>('quick');
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [promptInput, setPromptInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [showActionsBar, setShowActionsBar] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastAppliedDocIdRef = useRef<string | undefined>(activeDocument?.id);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const sync = () => setIsDesktop(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const { inlinePlugins, blockPlugins } = useMemo(
    () => compileActivePlugins(plugins),
    [plugins]
  );

  // Switch scope automatically when an editor selection is pinned
  useEffect(() => {
    if (pinnedSelection?.text.trim()) {
      setScope('selection');
    } else if (scope === 'selection') {
      setScope('note');
    }
  }, [pinnedSelection]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset applied badges when changing documents, abort any stale stream if unmounting
  useEffect(() => {
    if (lastAppliedDocIdRef.current !== activeDocument?.id) {
      lastAppliedDocIdRef.current = activeDocument?.id;
    }
  }, [activeDocument?.id]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PANE_WIDTH_STORAGE_KEY, String(paneWidth));
    } catch {
      // Ignore storage restrictions
    }
  }, [paneWidth]);

  const lastMessageTextLen = messages[messages.length - 1]?.text.length ?? 0;
  useEffect(() => {
    if (!isOpen) return;
    requestAnimationFrame(() => {
      const scroller = scrollContainerRef.current;
      if (scroller) {
        const distFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        if (distFromBottom < 180 || !isStreaming) {
          scroller.scrollTop = scroller.scrollHeight;
        }
      } else {
        scrollEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
      }
    });
  }, [isOpen, isStreaming, messages.length, lastMessageTextLen]);

  const workspaceDocs = useMemo(() => {
    if (!activeWorkspace) return [];
    return documents.filter((d) => d.workspaceId === activeWorkspace.id);
  }, [activeWorkspace, documents]);

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) {
      map.set(f.id, f.name);
    }
    return map;
  }, [folders]);

  const activeWordCount = useMemo(() => {
    if (!activeDocument?.content.trim()) return 0;
    return activeDocument.content.trim().split(/\s+/).length;
  }, [activeDocument?.content]);

  const selectionWordCount = useMemo(() => {
    if (!pinnedSelection?.text.trim()) return 0;
    return pinnedSelection.text.trim().split(/\s+/).length;
  }, [pinnedSelection?.text]);

  const canModifyActiveNote = Boolean(activeDocument) && editorMode !== 'read';

  const startPaneResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = paneWidth;
    const isMobileViewport = window.innerWidth < 1024;
    const maxWidth = isMobileViewport
      ? Math.max(MIN_PANE_WIDTH, Math.min(MAX_PANE_WIDTH, Math.floor(window.innerWidth * 0.92)))
      : Math.max(MIN_PANE_WIDTH, Math.min(MAX_PANE_WIDTH, window.innerWidth - 360));

    setIsResizing(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onPointerMove = (moveEvent: PointerEvent) => {
      // Dragging left edge: moving pointer left increases width
      const delta = startX - moveEvent.clientX;
      const next = Math.round(Math.min(maxWidth, Math.max(MIN_PANE_WIDTH, startWidth + delta)));
      setPaneWidth(next);
    };

    const stopResize = () => {
      setIsResizing(false);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
  };

  const stopGeneration = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsStreaming(false);
  }, []);

  const sendPrompt = useCallback(
    async (
      userText: string,
      options?: {
        actionLabel?: string;
        preferredApply?: AiApplyMode;
        baseMessages?: AiChatMessage[];
      }
    ) => {
      const trimmed = userText.trim();
      if (!trimmed || isStreaming) return;

      const selectionSnapshot =
        scope === 'selection' && pinnedSelection?.text.trim() ? pinnedSelection : null;

      const userMessage: AiChatMessage = {
        id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'user',
        text: trimmed,
        actionLabel: options?.actionLabel,
      };

      const modelMsgId = `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const modelPlaceholder: AiChatMessage = {
        id: modelMsgId,
        role: 'model',
        text: '',
        preferredApply:
          selectionSnapshot && options?.preferredApply === 'replace-note'
            ? 'replace-selection'
            : options?.preferredApply || (selectionSnapshot ? 'replace-selection' : 'insert'),
        selectionUsed: selectionSnapshot,
      };

      const prior = options?.baseMessages ?? messages;
      const historyForApi = [...prior, userMessage]
        .filter((m) => m.text.trim().length > 0 && !m.error)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages([...prior, userMessage, modelPlaceholder]);
      setPromptInput('');
      if (inputRef.current) {
        inputRef.current.style.height = 'auto';
      }
      setShowActionsBar(false);
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const workspaceNotesPayload =
        scope === 'workspace'
          ? workspaceDocs
              .filter((d) => d.id !== activeDocument?.id && d.content.trim().length > 0)
              .slice(0, 14)
              .map((d) => ({
                title: d.title,
                folder: d.folderId ? folderNameMap.get(d.folderId) : undefined,
                snippet: d.content.slice(0, 1200),
              }))
          : undefined;

      try {
        const res = await fetch('/api/ai/chat', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream, application/json',
          },
          signal: controller.signal,
          body: JSON.stringify({
            messages: historyForApi,
            scope,
            reasoning,
            note: activeDocument
              ? {
                  id: activeDocument.id,
                  title: activeDocument.title,
                  content: activeDocument.content,
                }
              : null,
            selectedText: selectionSnapshot?.text,
            workspaceName: activeWorkspace?.name,
            workspaceTitles: workspaceDocs.map((d) => d.title),
            workspaceNotes: workspaceNotesPayload,
          }),
        });

        const contentType = (res.headers.get('content-type') || '').toLowerCase();

        if (!res.ok) {
          let errMessage = `Request failed (${res.status})`;
          if (contentType.includes('application/json')) {
            try {
              const data = (await res.json()) as { error?: string };
              if (data?.error) errMessage = data.error;
            } catch {
              // Keep HTTP status fallback
            }
          } else if (res.status === 401 || res.status === 403) {
            errMessage =
              'Session expired or unauthorized. Reload the app to refresh your session and try again.';
          } else if (res.status === 502 || res.status === 503 || res.status === 504) {
            errMessage = 'The server is still starting up. Wait a moment and retry.';
          }
          setMessages((prev) =>
            prev.map((m) => (m.id === modelMsgId ? { ...m, error: errMessage } : m))
          );
          return;
        }

        // Guard against proxy/auth HTML redirects returning 200 OK instead of an SSE stream
        if (!contentType.includes('text/event-stream')) {
          if (contentType.includes('application/json')) {
            const data = (await res.json()) as { text?: string; error?: string };
            setMessages((prev) =>
              prev.map((m) =>
                m.id === modelMsgId
                  ? {
                      ...m,
                      text: data.text || '',
                      error: data.error || (!data.text ? 'Empty response from assistant.' : undefined),
                    }
                  : m
              )
            );
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === modelMsgId
                  ? {
                      ...m,
                      error:
                        'Assistant could not connect to the backend. Refresh the page (or reinstall/reload the desktop app) and try again.',
                    }
                  : m
              )
            );
          }
          return;
        }

        const reader = res.body?.getReader();
        if (!reader) {
          throw new Error('Streaming response body is unavailable.');
        }

        const decoder = new TextDecoder();
        let buffer = '';
        let receivedText = '';
        let receivedError: string | null = null;

        const processRawEventBlock = (rawBlock: string) => {
          const lines = rawBlock.split('\n');
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trimStart());
            }
          }
          if (dataLines.length === 0) return;
          const jsonStr = dataLines.join('\n').trim();
          if (!jsonStr) return;

          try {
            const evt = JSON.parse(jsonStr) as {
              type: 'delta' | 'done' | 'error' | 'status';
              text?: string;
              message?: string;
            };

            if (evt.type === 'delta' && evt.text) {
              receivedText += evt.text;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId
                    ? { ...m, text: m.text + evt.text, statusNotice: undefined }
                    : m
                )
              );
            } else if (evt.type === 'status' && evt.message) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId ? { ...m, statusNotice: evt.message } : m
                )
              );
            } else if (evt.type === 'error') {
              receivedError = evt.message || 'Assistant failed to respond.';
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId
                    ? { ...m, error: receivedError || undefined, statusNotice: undefined }
                    : m
                )
              );
            }
          } catch {
            // Ignore malformed SSE frame
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const rawBlock = buffer.slice(0, boundary).trim();
            buffer = buffer.slice(boundary + 2);
            boundary = buffer.indexOf('\n\n');
            if (rawBlock) {
              processRawEventBlock(rawBlock);
            }
          }
        }

        // Flush any remaining decoder bytes / final SSE event without trailing blank line
        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) {
          processRawEventBlock(buffer.trim());
        }

        if (!receivedText.trim() && !receivedError && !controller.signal.aborted) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId
                ? {
                    ...m,
                    statusNotice: undefined,
                    error: 'No response received from the assistant. Please try again.',
                  }
                : m
            )
          );
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId && !m.text.trim() && !m.error
                ? { ...m, statusNotice: undefined, error: 'Generation stopped.' }
                : m
            )
          );
        } else {
          const message =
            err instanceof Error && err.message
              ? err.message
              : 'Network error communicating with assistant.';
          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId ? { ...m, statusNotice: undefined, error: message } : m
            )
          );
        }
      } finally {
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [
      activeDocument,
      activeWorkspace?.name,
      folderNameMap,
      isStreaming,
      messages,
      pinnedSelection,
      reasoning,
      scope,
      workspaceDocs,
    ]
  );

  const handleCopyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(extractApplicableMarkdown(text));
    setCopiedId(id);
    showToast('Copied markdown');
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
  };

  const markMessageApplied = (msgId: string, notice: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, appliedNotice: notice } : m))
    );
  };

  const handleInsertMessage = (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned) return;
    onInsertIntoNote(cleaned);
    markMessageApplied(msg.id, 'Inserted into note');
  };

  const handleReplaceSelection = (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned) return;
    const snap = msg.selectionUsed || pinnedSelection;
    const ok = onReplaceSelectionInNote(cleaned, snap);
    if (ok) {
      markMessageApplied(msg.id, 'Replaced selection');
      onClearPinnedSelection();
    } else {
      showToast('Original selection moved — use Insert instead');
    }
  };

  const handleReplaceNote = (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned) return;
    onReplaceEntireNote(cleaned);
    markMessageApplied(msg.id, 'Applied to note');
  };

  const handlePrependProps = (msg: AiChatMessage) => {
    const fm = extractYamlFrontmatter(msg.text);
    if (!fm) {
      handleInsertMessage(msg);
      return;
    }
    onPrependProperties(fm);
    markMessageApplied(msg.id, 'Properties added');
  };

  const handleCreateNoteFromMessage = async (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned) return;
    const fallbackTitle = activeDocument
      ? `${activeDocument.title} — Draft`
      : 'Assistant Note';
    const title = deriveNoteTitleFromMarkdown(cleaned, fallbackTitle);
    await createDocument(title, activeDocument?.folderId || '', `${cleaned}\n`);
    markMessageApplied(msg.id, `Created "${title}"`);
  };

  const lastMessage = messages[messages.length - 1];
  const showFollowUps =
    !isStreaming &&
    lastMessage?.role === 'model' &&
    lastMessage.text.trim().length > 0 &&
    !lastMessage.error;

  const paneBody = (
    <div className="flex flex-col h-full bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] border-l border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932]">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
            <h2 className="text-sm font-semibold tracking-tight truncate">Assistant</h2>
          </div>
          <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate tabular-nums">
            {activeDocument ? (
              <>
                <span>{activeDocument.title}</span>
                <span aria-hidden="true"> · </span>
                <span>{activeWordCount} words</span>
              </>
            ) : (
              <span>No note open</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {messages.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => setShowActionsBar((v) => !v)}
                aria-label="Toggle quick actions"
                title="Quick actions"
                className={`min-w-[36px] min-h-[36px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1 transition-all cursor-pointer whitespace-nowrap ${
                  showActionsBar
                    ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                    : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Actions</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  stopGeneration();
                  setMessages([]);
                }}
                aria-label="Clear conversation"
                title="New conversation"
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-all cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close assistant pane"
            title="Close assistant"
            className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Scope & Reasoning Controls */}
      <div className="px-3.5 py-2 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Context scope"
            className="flex items-center p-0.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.06] min-w-0"
          >
            {(
              [
                { id: 'note', label: 'Note' },
                { id: 'selection', label: 'Selection', disabled: !pinnedSelection?.text.trim() },
                { id: 'workspace', label: 'Workspace' },
              ] as Array<{ id: AiContextScope; label: string; disabled?: boolean }>
            ).map((opt) => {
              const isActive = scope === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => setScope(opt.id)}
                  className={`px-2.5 py-1 text-[11.5px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                    isActive
                      ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-xs'
                      : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div
            role="group"
            aria-label="Thinking depth"
            className="flex items-center p-0.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.06] shrink-0"
          >
            {(
              [
                { id: 'quick', label: 'Quick' },
                { id: 'deep', label: 'Deep' },
              ] as Array<{ id: AiReasoningMode; label: string }>
            ).map((opt) => {
              const isActive = reasoning === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReasoning(opt.id)}
                  className={`px-2 py-1 text-[11.5px] font-medium rounded-md transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[var(--folio-accent-fg)] shadow-xs'
                      : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Pinned Selection Preview */}
        {pinnedSelection?.text.trim() && (
          <div className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932]">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-[var(--folio-accent-fg)] tabular-nums">
                Selected text · {selectionWordCount} words
              </div>
              <p className="text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] line-clamp-2 mt-0.5">
                {pinnedSelection.text}
              </p>
            </div>
            <button
              type="button"
              onClick={onClearPinnedSelection}
              aria-label="Clear selection scope"
              className="p-1 rounded-md text-[#737373] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Conversation / Capabilities Area */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-3.5 py-3 space-y-3">
        {(messages.length === 0 || showActionsBar) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                {scope === 'selection'
                  ? 'Actions on selection'
                  : scope === 'workspace'
                    ? `Actions across ${workspaceDocs.length} notes`
                    : 'Note actions'}
              </span>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowActionsBar(false)}
                  className="text-xs text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer"
                >
                  Hide
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {QUICK_CAPABILITIES.filter((cap) =>
                cap.id === 'properties' ? activeDocument !== null : true
              ).map((cap) => (
                <button
                  key={cap.id}
                  type="button"
                  disabled={!activeDocument || isStreaming}
                  onClick={() =>
                    void sendPrompt(cap.prompt, {
                      actionLabel: cap.label,
                      preferredApply: cap.preferredApply,
                    })
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] hover:bg-[#FAFAFA] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#242832] border border-[#E5E5E2]/80 sepia:border-[#DFD5C1]/80 dark:border-[#262932] text-left flex items-center gap-2.5 transition-all active:scale-[0.99] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                >
                  <span className="w-8 h-8 rounded-lg bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center shrink-0">
                    {cap.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate">
                      {cap.label}
                    </span>
                    <span className="block text-[11.5px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate">
                      {cap.description}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, idx) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[90%] rounded-2xl rounded-br-md px-3.5 py-2 bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#262932] text-white dark:text-[#EDEDEC] text-[13px] leading-relaxed">
                  {msg.actionLabel ? (
                    <div className="flex items-center gap-1.5 font-medium">
                      <Sparkles className="w-3.5 h-3.5 opacity-80 shrink-0" />
                      <span>{msg.actionLabel}</span>
                    </div>
                  ) : (
                    <span className="whitespace-pre-wrap">{msg.text}</span>
                  )}
                </div>
              </div>
            );
          }

          const isLastModel = idx === messages.length - 1;
          const isActivelyStreamingThis = isStreaming && isLastModel;
          const hasText = msg.text.trim().length > 0;
          const hasYamlProperties = Boolean(extractYamlFrontmatter(msg.text));
          const hadSelection = Boolean(
            msg.selectionUsed?.text.trim() &&
              msg.selectionUsed.docId === activeDocument?.id
          );

          return (
            <div
              key={msg.id}
              className="rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] border border-[#E5E5E2]/80 sepia:border-[#DFD5C1]/80 dark:border-[#262932] p-3.5 space-y-2.5"
            >
              {hasText ? (
                <AiMarkdownMessage
                  markdown={msg.text}
                  inlinePlugins={inlinePlugins}
                  blockPlugins={blockPlugins}
                  canInsert={canModifyActiveNote && !isActivelyStreamingThis}
                  onWikiLinkClick={(target) => void openWikiLink(target)}
                  onInsertSnippet={(snippet) => {
                    onInsertIntoNote(snippet);
                  }}
                  onCopySnippet={(snippet) => {
                    void navigator.clipboard?.writeText(snippet);
                    showToast('Snippet copied');
                  }}
                />
              ) : isActivelyStreamingThis ? (
                <div className="flex items-center gap-2 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] py-1">
                  <span>{msg.statusNotice || 'Thinking through your notes…'}</span>
                </div>
              ) : null}

              {msg.error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 space-y-1.5">
                  <p>{msg.error}</p>
                  {idx > 0 && messages[idx - 1]?.role === 'user' && (
                    <button
                      type="button"
                      onClick={() => {
                        const prevUser = messages[idx - 1];
                        void sendPrompt(prevUser.text, {
                          actionLabel: prevUser.actionLabel,
                          preferredApply: msg.preferredApply,
                          baseMessages: messages.slice(0, idx - 1),
                        });
                      }}
                      className="inline-flex items-center gap-1 font-medium underline underline-offset-2 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Retry</span>
                    </button>
                  )}
                </div>
              )}

              {/* Direct Note Interaction Bar */}
              {!isActivelyStreamingThis && hasText && (
                <div className="pt-2 border-t border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262932]/70 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canModifyActiveNote && hadSelection && (
                      <button
                        type="button"
                        onClick={() => handleReplaceSelection(msg)}
                        className="min-h-[32px] px-2.5 rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                      >
                        <Replace className="w-3.5 h-3.5" />
                        <span>Replace Selection</span>
                      </button>
                    )}

                    {canModifyActiveNote &&
                      msg.preferredApply === 'prepend-properties' &&
                      hasYamlProperties && (
                        <button
                          type="button"
                          onClick={() => handlePrependProps(msg)}
                          className="min-h-[32px] px-2.5 rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>Apply Properties</span>
                        </button>
                      )}

                    {canModifyActiveNote && (
                      <button
                        type="button"
                        onClick={() => handleInsertMessage(msg)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          !hadSelection && msg.preferredApply === 'insert'
                            ? 'bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white'
                            : 'bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]'
                        }`}
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Insert</span>
                      </button>
                    )}

                    {canModifyActiveNote && !hadSelection && (
                      <button
                        type="button"
                        onClick={() => handleReplaceNote(msg)}
                        className={`min-h-[32px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          msg.preferredApply === 'replace-note'
                            ? 'bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white'
                            : 'bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]'
                        }`}
                      >
                        <Replace className="w-3.5 h-3.5" />
                        <span>Replace Note</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleCreateNoteFromMessage(msg)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      <span>New Note</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyText(msg.id, msg.text)}
                      className="min-h-[32px] px-2.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                    >
                      {copiedId === msg.id ? (
                        <Check className="w-3.5 h-3.5 text-[var(--folio-accent)]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>

                  {msg.appliedNotice && (
                    <div className="flex items-center justify-between text-[11.5px] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                      <span>{msg.appliedNotice}</span>
                      {canUndo && (
                        <button
                          type="button"
                          onClick={onUndoLastEdit}
                          className="inline-flex items-center gap-1 font-medium text-[var(--folio-accent-fg)] hover:underline cursor-pointer"
                        >
                          <Undo2 className="w-3 h-3" />
                          <span>Undo</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {/* Quick Follow-Up Suggestions */}
        {showFollowUps && (
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {FOLLOW_UP_PROMPTS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  void sendPrompt(item.prompt, {
                    actionLabel: item.label,
                    preferredApply: lastMessage.preferredApply,
                  })
                }
                className="min-h-[30px] px-2.5 rounded-lg border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] hover:border-[var(--folio-accent)]/50 text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

        <div ref={scrollEndRef} />
      </div>

      {/* Bottom Prompt Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendPrompt(promptInput);
        }}
        className="p-3 border-t border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-end gap-2 rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] focus-within:border-[var(--folio-accent)] p-1.5 pl-3 transition-colors">
          <textarea
            ref={inputRef}
            rows={1}
            value={promptInput}
            onChange={(e) => {
              setPromptInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(128, e.target.scrollHeight)}px`;
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!isStreaming && promptInput.trim()) {
                  void sendPrompt(promptInput);
                }
              }
            }}
            placeholder={
              scope === 'selection' && pinnedSelection?.text.trim()
                ? 'Ask or edit selection…'
                : scope === 'workspace'
                  ? `Ask across ${activeWorkspace?.name || 'workspace'}…`
                  : activeDocument
                    ? `Ask about "${activeDocument.title}"…`
                    : 'Ask NablaMD Assistant…'
            }
            aria-label="Prompt NablaMD Assistant"
            className="flex-1 min-w-0 max-h-32 py-2 bg-transparent text-sm text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#8A7763] dark:placeholder:text-[#71717A] resize-none focus:outline-none leading-snug"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={stopGeneration}
              aria-label="Stop generating"
              title="Stop"
              className="w-10 h-10 rounded-xl bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!promptInput.trim()}
              aria-label="Send prompt"
              title="Send (Enter)"
              className="w-10 h-10 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-35 disabled:pointer-events-none text-white flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer"
            >
              <ArrowUp className="w-4 h-4 stroke-[2.5]" />
            </button>
          )}
        </div>
      </form>
    </div>
  );

  if (focusMode) {
    return null;
  }

  return (
    <>
      {/* Leaking Right-Edge Tab with Left-Pointing Arrow (when closed) */}
      {!isOpen && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onOpen}
          aria-label="Open right assistant pane"
          title="Open Assistant"
          className="fixed right-0 top-[44%] sm:top-1/2 -translate-y-1/2 z-30 min-w-[44px] min-h-[56px] flex items-center justify-end group cursor-pointer focus:outline-none"
        >
          <span className="w-7 h-14 group-hover:w-8 rounded-l-xl border border-r-0 border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-white/95 sepia:bg-[#FAF5EB]/95 dark:bg-[#1E2129]/95 backdrop-blur-md shadow-sm flex items-center justify-center text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] group-hover:text-[var(--folio-accent-fg)] group-hover:border-[var(--folio-accent)]/40 group-active:scale-95 transition-all">
            <ChevronLeft className="w-4 h-4 stroke-[2.3]" />
          </span>
        </button>
      )}

      {/* Desktop Docked Right Side Pane */}
      {isOpen && isDesktop && (
        <aside
          style={{ width: `${paneWidth}px` }}
          className="relative shrink-0 h-full overflow-visible"
        >
          {/* Tuck-in Edge Arrow Handle on Left Border */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Collapse right assistant pane"
            title="Collapse Assistant"
            className="absolute -left-7 top-1/2 -translate-y-1/2 z-30 w-7 h-14 rounded-l-xl border border-r-0 border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-white/95 sepia:bg-[#FAF5EB]/95 dark:bg-[#1E2129]/95 backdrop-blur-md shadow-sm flex items-center justify-center text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[var(--folio-accent-fg)] active:scale-95 transition-all cursor-pointer"
          >
            <ChevronRight className="w-4 h-4 stroke-[2.3]" />
          </button>

          {/* Left-Edge Drag Resize Handle */}
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize assistant pane"
            aria-valuemin={MIN_PANE_WIDTH}
            aria-valuemax={MAX_PANE_WIDTH}
            aria-valuenow={paneWidth}
            title="Drag to resize assistant (double-click to reset)"
            onPointerDown={startPaneResize}
            onDoubleClick={() => setPaneWidth(DEFAULT_PANE_WIDTH)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setPaneWidth((w) => Math.min(MAX_PANE_WIDTH, w + 16));
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                setPaneWidth((w) => Math.max(MIN_PANE_WIDTH, w - 16));
              } else if (e.key === 'Home') {
                e.preventDefault();
                setPaneWidth(DEFAULT_PANE_WIDTH);
              }
            }}
            className="group absolute top-0 -left-1.5 bottom-0 w-3 cursor-col-resize z-20 flex items-center justify-center touch-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--folio-accent)]"
          >
            <div
              className={`h-full w-[2px] transition-colors ${
                isResizing
                  ? 'bg-[var(--folio-accent)]'
                  : 'bg-transparent group-hover:bg-[var(--folio-accent)]/60 group-focus-visible:bg-[var(--folio-accent)]'
              }`}
            />
          </div>

          <div className="h-full w-full overflow-hidden">{paneBody}</div>
        </aside>
      )}

      {/* Mobile Slide-Over Right Drawer */}
      {isOpen && !isDesktop && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
            aria-hidden="true"
          />
          <aside
            style={{ width: `${paneWidth}px`, maxWidth: '92vw' }}
            className="relative z-10 h-full shadow-2xl"
          >
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize assistant drawer"
              aria-valuemin={MIN_PANE_WIDTH}
              aria-valuemax={MAX_PANE_WIDTH}
              aria-valuenow={paneWidth}
              onPointerDown={startPaneResize}
              onDoubleClick={() => setPaneWidth(DEFAULT_PANE_WIDTH)}
              className="absolute top-0 -left-2 bottom-0 w-4 cursor-col-resize z-20 flex items-center justify-center touch-none"
            >
              <div
                className={`w-1 h-12 rounded-full transition-colors ${
                  isResizing
                    ? 'bg-[var(--folio-accent)]'
                    : 'bg-white/75 dark:bg-white/30'
                }`}
              />
            </div>
            <div className="h-full w-full overflow-hidden">{paneBody}</div>
          </aside>
        </div>
      )}
    </>
  );
};
