import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  BookOpenText,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CornerDownRight,
  FilePlus2,
  FileText,
  History,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  ListChecks,
  Lock,
  MailCheck,
  MoreHorizontal,
  PenLine,
  Pencil,
  Plus,
  RefreshCw,
  Replace,
  RotateCcw,
  Search,
  Sigma,
  SlidersHorizontal,
  Square,
  SquarePen,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import { countUnclearMarkers } from '../../shared/unclearMarkers';
import { useFolio } from '../context/FolioContext';
import type { AutoSnapshotCaptureResult } from '../hooks/useAutoVersionSnapshot';
import {
  AiChatSummary,
  deleteUserAiChat,
  deriveChatTitleFromPrompt,
  loadAiChatMessages,
  makeChatEntityId,
  persistAiChatTurn,
  PersistedApplyMode,
  persistMessageRollbackSnapshot,
  persistMessageRolledBackState,
  renameUserAiChat,
  subscribeUserAiChats,
} from '../lib/aiChats';
import {
  ALLOWED_EDIT_ACTION_TYPES,
  buildEditTurnSummaryText,
  decideRollbackAction,
  formatAppliedEditsNotice,
  resolvePinnedSelectionRange,
  ROLLBACK_CHANGED_CONFIRM_MESSAGE,
  type AiEditActionType,
  type AiNoteEdit,
  type DroppedEditDetail,
  type TextRange,
} from '../lib/aiEdits';
import { downscaleImageForVision } from '../lib/imageDownscale';
import { compileActivePlugins } from '../lib/pluginEngine';
import { AiAssistantIcon } from './AiAssistantIcon';
import {
  AiEditProposalCards,
  type EditProposalBatchState,
} from './AiEditProposalCards';
import { AiMarkdownMessage } from './AiMarkdownMessage';
import { ContextMenu, type ContextMenuItem } from './ContextMenu';
import { EditorSelectionSnapshot } from './LiveMarkdownEditor';

export type AiContextScope = 'note' | 'selection' | 'workspace';
export type AiReasoningMode = 'quick' | 'deep';
export type AiApplyMode = 'insert' | 'replace-selection' | 'replace-note' | 'prepend-properties';
export type AiServerAction = 'chat' | 'photoToNote' | 'editNote';

interface MessageRollbackState {
  docId: string;
  beforeContent: string;
  afterContent?: string;
  label: string;
  rolledBack: boolean;
}

interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  actionLabel?: string;
  requestAction?: AiServerAction;
  preferredApply?: AiApplyMode;
  selectionUsed?: EditorSelectionSnapshot | null;
  statusNotice?: string;
  error?: string;
  appliedNotice?: string;
  hasImage?: boolean;
  imagePreviewUrl?: string;
  imagePreviewUrls?: string[];
  retryImages?: AttachedImageDraft[];
  rollback?: MessageRollbackState;
  editProposal?: EditProposalBatchState;
  seq: number;
}

interface AiUsageState {
  creditsUsed: number;
  creditsLimit: number;
  remaining: number;
  resetsAt: string;
  actionCosts: {
    chat: number;
    deepReasoning: number;
    vision: number;
  };
  additionalImageCost?: number;
  maxImagesPerRequest?: number;
  maxInputChars: number;
  maxImageBytes: number;
  maxTotalImageBytes?: number;
  noteContentChars?: number;
}

interface AttachedImageDraft {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  sizeBytes: number;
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
  ) => boolean | Promise<boolean>;
  onReplaceEntireNote: (markdown: string) => void | Promise<void>;
  onPrependProperties: (frontmatter: string) => void;
  onRollbackDocumentContent: (docId: string, previousContent: string) => void;
  onSnapshotBeforeAiEdit: (docId: string) => Promise<AutoSnapshotCaptureResult>;
  onApplyAiEdit: (
    docId: string,
    edit: AiNoteEdit,
    allowedRange?: TextRange
  ) =>
    | { ok: true; nextAllowedRange?: TextRange; beforeContent: string; afterContent: string }
    | { ok: false; message: string };
}

const PANE_WIDTH_STORAGE_KEY = 'folio_ai_pane_width';
const DEFAULT_PANE_WIDTH = 388;
const MIN_PANE_WIDTH = 310;
const MAX_PANE_WIDTH = 560;
const DEFAULT_MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_TOTAL_IMAGE_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_IMAGES_PER_REQUEST = 5;
const DEFAULT_ADDITIONAL_IMAGE_COST = 2;
const DEFAULT_NOTE_CONTENT_CHARS = 24_000;
const DEFAULT_SELECTED_TEXT_CHARS = 6_000;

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

function formatResetDate(iso: string | undefined): string {
  if (!iso) return 'the next billing cycle';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'the next billing cycle';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function formatRelativeTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(ts)
  );
}

function formatLastDate(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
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
    icon: <PenLine className="w-4 h-4" />,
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
    icon: <FileText className="w-4 h-4" />,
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
  {
    id: 'shorter',
    label: 'Make shorter',
    prompt: 'Condense your previous response to half the length while keeping the core points.',
  },
  {
    id: 'examples',
    label: 'Add examples',
    prompt: 'Expand the previous answer with 2 concrete examples.',
  },
  {
    id: 'tasks',
    label: 'Convert to tasks',
    prompt: 'Convert your previous response into a clean `- [ ]` task checklist.',
  },
  {
    id: 'table',
    label: 'Format as table',
    prompt: 'Reformat your previous response into a clean Markdown table.',
  },
];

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
  onRollbackDocumentContent,
  onSnapshotBeforeAiEdit,
  onApplyAiEdit,
}) => {
  const {
    user,
    authReady,
    signInWithGoogle,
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

  const [paneView, setPaneView] = useState<'chat' | 'history'>('chat');
  const [scope, setScope] = useState<AiContextScope>('note');
  const [reasoning, setReasoning] = useState<AiReasoningMode>('quick');
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [activeChatTitle, setActiveChatTitle] = useState<string>('');
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [savedChats, setSavedChats] = useState<AiChatSummary[]>([]);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [historySearch, setHistorySearch] = useState('');
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editingChatTitle, setEditingChatTitle] = useState('');
  const [chatMenuState, setChatMenuState] = useState<{
    chat: AiChatSummary;
    anchorEl: HTMLElement;
  } | null>(null);

  const [promptInput, setPromptInput] = useState('');
  const [attachedImages, setAttachedImages] = useState<AttachedImageDraft[]>([]);
  const [composerAction, setComposerAction] = useState<AiServerAction>('chat');
  const [isProcessingImages, setIsProcessingImages] = useState(false);
  const [draggedImageIdx, setDraggedImageIdx] = useState<number | null>(null);
  const [unclearNavByMsgId, setUnclearNavByMsgId] = useState<Record<string, number>>({});
  const [isStreaming, setIsStreaming] = useState(false);
  const [isApplyingEdits, setIsApplyingEdits] = useState(false);
  const [confirmRollbackMsgId, setConfirmRollbackMsgId] = useState<string | null>(null);
  const [rollingBackMsgId, setRollingBackMsgId] = useState<string | null>(null);
  const [showActionsBar, setShowActionsBar] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [usage, setUsage] = useState<AiUsageState | null>(null);
  const [usageError, setUsageError] = useState<string | null>(null);
  const [quotaExhaustedNotice, setQuotaExhaustedNotice] = useState<{
    message: string;
    resetsAt?: string;
  } | null>(null);
  const [rateLimitUntilMs, setRateLimitUntilMs] = useState<number>(0);
  const [rateLimitRemainingSec, setRateLimitRemainingSec] = useState<number>(0);
  const [isRefreshingVerify, setIsRefreshingVerify] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const activeChatIdRef = useRef<string | null>(activeChatId);
  activeChatIdRef.current = activeChatId;
  const messageWriteQueueRef = useRef<Record<string, Promise<void>>>({});
  const messageChatIdRef = useRef<Record<string, string>>({});
  const editRollbackOriginRef = useRef<Record<string, { docId: string; beforeContent: string }>>({});
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingPickerModeRef = useRef<AiServerAction>('chat');
  const messageBodyRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const enqueueMessageWrite = useCallback((msgId: string, task: () => Promise<void>) => {
    const prev = messageWriteQueueRef.current[msgId] ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(task)
      .catch((err) => {
        console.warn('AI chat message update failed:', err);
      });
    messageWriteQueueRef.current[msgId] = next;
    return next;
  }, []);

  const isVerifiedUser = Boolean(user && user.emailVerified);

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

  // Countdown timer when rate-limited (429)
  useEffect(() => {
    if (!rateLimitUntilMs) {
      setRateLimitRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((rateLimitUntilMs - Date.now()) / 1000));
      setRateLimitRemainingSec(rem);
      if (rem === 0) {
        setRateLimitUntilMs(0);
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [rateLimitUntilMs]);

  // Clear local chat state when user signs out or switches accounts
  const lastUidRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = user?.uid ?? null;
    if (lastUidRef.current !== uid) {
      lastUidRef.current = uid;
      abortRef.current?.abort();
      setIsStreaming(false);
      setActiveChatId(null);
      setActiveChatTitle('');
      setMessages([]);
      setSavedChats([]);
      setUsage(null);
      setUsageError(null);
      setQuotaExhaustedNotice(null);
      setPaneView('chat');
      setAttachedImages([]);
      setComposerAction('chat');
      setUnclearNavByMsgId({});
      setConfirmRollbackMsgId(null);
      setRollingBackMsgId(null);
      messageWriteQueueRef.current = {};
      messageChatIdRef.current = {};
      editRollbackOriginRef.current = {};
    }
  }, [user?.uid]);

  // Subscribe to per-user persisted AI chat sessions in Firestore
  useEffect(() => {
    if (!user || !user.emailVerified) {
      setSavedChats([]);
      return;
    }
    const unsub = subscribeUserAiChats(
      user.uid,
      (chats) => {
        setSavedChats(chats);
      },
      (err) => {
        console.warn('AI chat history listener failed:', err);
      }
    );
    return unsub;
  }, [user]);

  const fetchUsageSummary = useCallback(async () => {
    if (!user || !user.emailVerified) return;
    try {
      const idToken = await user.getIdToken();
      const res = await fetch('/api/ai/usage', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${idToken}`,
          Accept: 'application/json',
        },
      });
      if (!res.ok) {
        let msg = `Unable to load usage (${res.status})`;
        try {
          const errJson = (await res.json()) as { error?: string };
          if (errJson?.error) msg = errJson.error;
        } catch {
          // Ignore parse failure
        }
        setUsageError(msg);
        return;
      }
      const data = (await res.json()) as AiUsageState;
      setUsage(data);
      setUsageError(null);
      if (data.remaining === 0) {
        setQuotaExhaustedNotice({
          message: `You've used all ${data.creditsLimit} monthly credits.`,
          resetsAt: data.resetsAt,
        });
      } else {
        setQuotaExhaustedNotice(null);
      }
    } catch {
      // Keep UI usable if offline
    }
  }, [user]);

  useEffect(() => {
    if (isOpen && isVerifiedUser) {
      void fetchUsageSummary();
    }
  }, [fetchUsageSummary, isOpen, isVerifiedUser]);

  const lastMessageTextLen = messages[messages.length - 1]?.text.length ?? 0;
  useEffect(() => {
    if (!isOpen || paneView !== 'chat') return;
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
  }, [isOpen, paneView, isStreaming, messages.length, lastMessageTextLen]);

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

  const maxImagesPerRequest = usage?.maxImagesPerRequest ?? DEFAULT_MAX_IMAGES_PER_REQUEST;
  const additionalImageCost = usage?.additionalImageCost ?? DEFAULT_ADDITIONAL_IMAGE_COST;
  const noteContentCharsLimit = usage?.noteContentChars ?? DEFAULT_NOTE_CONTENT_CHARS;
  const isEditMode = composerAction === 'editNote';
  const isNoteTooLongForEdit = Boolean(
    activeDocument && activeDocument.content.length > noteContentCharsLimit
  );
  const isSelectionTooLongForEdit = Boolean(
    scope === 'selection' &&
      pinnedSelection &&
      pinnedSelection.text.length > DEFAULT_SELECTED_TEXT_CHARS
  );
  const editBlockedReason = !activeDocument
    ? 'Open a note to propose AI edits'
    : isNoteTooLongForEdit
      ? 'Note too long for AI edits'
      : isSelectionTooLongForEdit
        ? 'Selection too long for AI edits'
        : null;

  const currentEstimatedCost = useMemo(() => {
    const costs = usage?.actionCosts ?? { chat: 1, deepReasoning: 3, vision: 5 };
    if (composerAction !== 'editNote' && attachedImages.length > 0) {
      return costs.vision + additionalImageCost * (attachedImages.length - 1);
    }
    if (reasoning === 'deep') return costs.deepReasoning;
    return costs.chat;
  }, [additionalImageCost, attachedImages.length, composerAction, reasoning, usage?.actionCosts]);

  const filteredChats = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return savedChats;
    return savedChats.filter((c) => c.title.toLowerCase().includes(q));
  }, [historySearch, savedChats]);

  useEffect(() => {
    if (!isOpen || paneView !== 'history') {
      setChatMenuState(null);
    }
  }, [isOpen, paneView]);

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

  const startNewChat = useCallback(() => {
    stopGeneration();
    setActiveChatId(null);
    setActiveChatTitle('');
    setMessages([]);
    setShowActionsBar(false);
    setPaneView('chat');
    setAttachedImages([]);
    setComposerAction('chat');
    setUnclearNavByMsgId({});
    setConfirmRollbackMsgId(null);
    setRollingBackMsgId(null);
    messageWriteQueueRef.current = {};
    messageChatIdRef.current = {};
    editRollbackOriginRef.current = {};
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [stopGeneration]);

  const handleOpenSavedChat = useCallback(
    async (chat: AiChatSummary) => {
      if (!user) return;
      stopGeneration();
      setLoadingChatId(chat.id);
      try {
        const persisted = await loadAiChatMessages(user.uid, chat.id);
        const hydrated: AiChatMessage[] = persisted.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          actionLabel: m.actionLabel || undefined,
          preferredApply: (m.preferredApply || undefined) as AiApplyMode | undefined,
          appliedNotice: m.appliedNotice || undefined,
          hasImage: m.hasImage,
          seq: m.seq,
          rollback: m.rollbackDocId
            ? {
                docId: m.rollbackDocId,
                beforeContent: m.rollbackBefore,
                label: m.rollbackLabel || m.appliedNotice || 'Applied change',
                rolledBack: m.rolledBack,
              }
            : undefined,
        }));
        messageWriteQueueRef.current = {};
        messageChatIdRef.current = {};
        editRollbackOriginRef.current = {};
        for (const m of hydrated) {
          messageChatIdRef.current[m.id] = chat.id;
        }
        setConfirmRollbackMsgId(null);
        setRollingBackMsgId(null);
        setActiveChatId(chat.id);
        setActiveChatTitle(chat.title);
        setMessages(hydrated);
        setShowActionsBar(false);
        setPaneView('chat');
      } catch {
        showToast('Could not load saved chat');
      } finally {
        setLoadingChatId(null);
      }
    },
    [showToast, stopGeneration, user]
  );

  const handleDeleteSavedChat = useCallback(
    async (chatId: string) => {
      if (!user) return;
      if (activeChatId === chatId) {
        startNewChat();
      }
      try {
        await deleteUserAiChat(user.uid, chatId);
        showToast('Chat deleted');
      } catch {
        showToast('Could not delete chat');
      }
    },
    [activeChatId, showToast, startNewChat, user]
  );

  const handleCommitRenameChat = useCallback(
    async (chatId: string) => {
      if (!user) return;
      const trimmed = editingChatTitle.trim();
      setEditingChatId(null);
      if (!trimmed) return;
      if (activeChatId === chatId) {
        setActiveChatTitle(trimmed);
      }
      try {
        await renameUserAiChat(user.uid, chatId, trimmed);
      } catch {
        showToast('Could not rename chat');
      }
    },
    [activeChatId, editingChatTitle, showToast, user]
  );

  const chatMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!chatMenuState) return [];
    const targetChat = chatMenuState.chat;
    return [
      {
        id: 'rename-chat',
        label: 'Rename',
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          setEditingChatId(targetChat.id);
          setEditingChatTitle(targetChat.title);
        },
      },
      {
        id: 'delete-chat',
        label: 'Delete',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        destructive: true,
        separatorBefore: true,
        onSelect: () => {
          void handleDeleteSavedChat(targetChat.id);
        },
      },
    ];
  }, [chatMenuState, handleDeleteSavedChat]);

  const openImagePicker = useCallback((mode: 'chat' | 'photoToNote') => {
    pendingPickerModeRef.current = mode;
    if (composerAction === 'editNote') {
      setComposerAction(mode);
    }
    imageInputRef.current?.click();
  }, [composerAction]);

  const toggleEditMode = useCallback(
    (enable: boolean) => {
      if (enable) {
        setAttachedImages([]);
        setComposerAction('editNote');
        if (scope === 'workspace') {
          setScope(pinnedSelection?.text.trim() ? 'selection' : 'note');
        }
      } else if (composerAction === 'editNote') {
        setComposerAction('chat');
      }
      requestAnimationFrame(() => inputRef.current?.focus());
    },
    [composerAction, pinnedSelection, scope]
  );

  const removeAttachedImage = useCallback((imageId: string) => {
    setAttachedImages((prev) => {
      const next = prev.filter((img) => img.id !== imageId);
      if (next.length === 0) {
        setComposerAction('chat');
      }
      return next;
    });
  }, []);

  const moveAttachedImage = useCallback((fromIdx: number, toIdx: number) => {
    setAttachedImages((prev) => {
      if (
        fromIdx === toIdx ||
        fromIdx < 0 ||
        toIdx < 0 ||
        fromIdx >= prev.length ||
        toIdx >= prev.length
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  }, []);

  const handlePickImageFiles = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const fileList = Array.from(e.target.files ?? []);
      e.target.value = '';
      if (fileList.length === 0) return;

      const requestedMode = pendingPickerModeRef.current;
      const maxImages = usage?.maxImagesPerRequest ?? DEFAULT_MAX_IMAGES_PER_REQUEST;
      const maxPerImageBytes = usage?.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES;
      const maxTotalBytes = usage?.maxTotalImageBytes ?? DEFAULT_MAX_TOTAL_IMAGE_BYTES;

      const remainingSlots = Math.max(0, maxImages - attachedImages.length);
      if (remainingSlots === 0) {
        showToast(`At most ${maxImages} images can be attached per request`);
        return;
      }

      const filesToProcess = fileList.slice(0, remainingSlots);
      if (fileList.length > remainingSlots) {
        showToast(`At most ${maxImages} images per request — extra images were skipped`);
      }

      setIsProcessingImages(true);
      try {
        const added: AttachedImageDraft[] = [];
        let runningTotalBytes = attachedImages.reduce((sum, img) => sum + img.sizeBytes, 0);
        let firstError: string | null = null;

        for (const file of filesToProcess) {
          try {
            const downscaled = await downscaleImageForVision(file, {
              maxDimensionPx: 1600,
              maxBytes: maxPerImageBytes,
            });
            if (runningTotalBytes + downscaled.sizeBytes > maxTotalBytes) {
              firstError =
                firstError ||
                `Combined image size exceeds the ${Math.round(maxTotalBytes / (1024 * 1024))} MB limit`;
              continue;
            }
            runningTotalBytes += downscaled.sizeBytes;
            added.push({
              id: downscaled.id,
              name: downscaled.name,
              mimeType: downscaled.mimeType,
              dataUrl: downscaled.dataUrl,
              sizeBytes: downscaled.sizeBytes,
            });
          } catch (err) {
            firstError =
              firstError ||
              (err instanceof Error && err.message
                ? err.message
                : 'Only PNG, JPEG, or WebP images are supported');
          }
        }

        if (added.length > 0) {
          setAttachedImages((prev) => [...prev, ...added].slice(0, maxImages));
          if (requestedMode === 'photoToNote') {
            setComposerAction('photoToNote');
          }
          requestAnimationFrame(() => inputRef.current?.focus());
        }
        if (firstError) {
          showToast(firstError);
        }
      } finally {
        setIsProcessingImages(false);
      }
    },
    [
      attachedImages,
      showToast,
      usage?.maxImageBytes,
      usage?.maxImagesPerRequest,
      usage?.maxTotalImageBytes,
    ]
  );

  const jumpToNextUnclear = useCallback((msgId: string) => {
    const container = messageBodyRefs.current[msgId];
    if (!container) return;
    const markers = Array.from(
      container.querySelectorAll<HTMLElement>('[data-unclear-marker="true"]')
    );
    if (markers.length === 0) return;

    setUnclearNavByMsgId((prev) => {
      const nextIdx = ((prev[msgId] ?? -1) + 1) % markers.length;
      for (const el of markers) {
        el.classList.remove(
          'ring-2',
          'ring-amber-500',
          'ring-offset-1',
          'dark:ring-offset-[#1B1E26]'
        );
      }
      const target = markers[nextIdx];
      target.classList.add(
        'ring-2',
        'ring-amber-500',
        'ring-offset-1',
        'dark:ring-offset-[#1B1E26]'
      );
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return { ...prev, [msgId]: nextIdx };
    });
  }, []);

  const sendPrompt = useCallback(
    async (
      userText: string,
      options?: {
        actionLabel?: string;
        preferredApply?: AiApplyMode;
        baseMessages?: AiChatMessage[];
        requestAction?: AiServerAction;
        imagesOverride?: AttachedImageDraft[];
      }
    ) => {
      const resolvedRequestAction: AiServerAction =
        options?.requestAction ??
        (composerAction === 'editNote'
          ? 'editNote'
          : (options?.imagesOverride ?? attachedImages).length > 0 &&
              composerAction === 'photoToNote'
            ? 'photoToNote'
            : 'chat');
      const pendingImages =
        resolvedRequestAction === 'editNote' ? [] : (options?.imagesOverride ?? attachedImages);

      const trimmed = userText.trim();
      const canSubmitEmptyText = resolvedRequestAction === 'photoToNote' && pendingImages.length > 0;
      if ((!trimmed && !canSubmitEmptyText) || isStreaming) return;

      if (!user || !user.emailVerified) {
        showToast('Sign in with a verified account to use Nabla Assistant');
        return;
      }

      if (rateLimitUntilMs > Date.now()) {
        const waitSec = Math.ceil((rateLimitUntilMs - Date.now()) / 1000);
        showToast(`Rate limit active — wait ${waitSec}s`);
        return;
      }

      if (resolvedRequestAction === 'editNote') {
        if (!activeDocument) {
          showToast('Open a note to propose AI edits');
          return;
        }
        if (activeDocument.content.length > noteContentCharsLimit) {
          showToast('Note too long for AI edits');
          return;
        }
        if (scope === 'workspace') {
          showToast('AI edits apply to the current note or selection');
          return;
        }
      }

      const selectionSnapshot =
        scope === 'selection' && pinnedSelection?.text.trim() ? pinnedSelection : null;

      if (resolvedRequestAction === 'editNote' && scope === 'selection') {
        if (!selectionSnapshot) {
          showToast('Select text in the note before requesting selection edits');
          return;
        }
        if (selectionSnapshot.text.length > DEFAULT_SELECTED_TEXT_CHARS) {
          showToast('Selection too long for AI edits');
          return;
        }
      }

      const editScope: 'note' | 'selection' =
        scope === 'selection' && selectionSnapshot ? 'selection' : 'note';
      const proposalDocId = activeDocument?.id ?? '';
      const proposalDocTitle = activeDocument?.title ?? 'Untitled Note';
      const pinnedAllowedRange =
        resolvedRequestAction === 'editNote' &&
        editScope === 'selection' &&
        activeDocument &&
        selectionSnapshot
          ? (resolvePinnedSelectionRange(activeDocument.content, selectionSnapshot) ?? undefined)
          : undefined;

      // Mark any prior edit proposals inactive as soon as a new request is sent
      const prior = (options?.baseMessages ?? messages).map((m) =>
        m.editProposal && !m.editProposal.superseded
          ? { ...m, editProposal: { ...m.editProposal, superseded: true } }
          : m
      );
      const nextSeq = prior.length > 0 ? Math.max(...prior.map((m) => m.seq)) + 1 : 0;

      const userMsgId = makeChatEntityId('u');
      const modelMsgId = makeChatEntityId('m');
      const resolvedActionLabel =
        options?.actionLabel ||
        (resolvedRequestAction === 'photoToNote'
          ? pendingImages.length > 1
            ? `Photo to note (${pendingImages.length} images)`
            : 'Photo to note'
          : resolvedRequestAction === 'editNote'
            ? editScope === 'selection'
              ? 'Propose edits (selection)'
              : 'Propose edits'
            : undefined);

      const displayPromptText =
        trimmed ||
        (resolvedRequestAction === 'photoToNote'
          ? pendingImages.length > 1
            ? `Transcribe ${pendingImages.length} photos to Markdown`
            : 'Transcribe photo to Markdown'
          : '');

      const userMessage: AiChatMessage = {
        id: userMsgId,
        role: 'user',
        text: displayPromptText,
        actionLabel: resolvedActionLabel,
        requestAction: resolvedRequestAction,
        hasImage: pendingImages.length > 0,
        imagePreviewUrl: pendingImages[0]?.dataUrl,
        imagePreviewUrls: pendingImages.map((img) => img.dataUrl),
        retryImages: pendingImages.length > 0 ? pendingImages : undefined,
        seq: nextSeq,
      };

      const resolvedPreferredApply: AiApplyMode =
        selectionSnapshot && options?.preferredApply === 'replace-note'
          ? 'replace-selection'
          : options?.preferredApply || (selectionSnapshot ? 'replace-selection' : 'insert');

      const modelPlaceholder: AiChatMessage = {
        id: modelMsgId,
        role: 'model',
        text: '',
        requestAction: resolvedRequestAction,
        preferredApply: resolvedPreferredApply,
        selectionUsed: selectionSnapshot,
        statusNotice:
          resolvedRequestAction === 'editNote'
            ? 'Drafting edit proposals…'
            : resolvedRequestAction === 'photoToNote'
              ? pendingImages.length > 1
                ? `Transcribing ${pendingImages.length} photos…`
                : 'Transcribing photo…'
              : undefined,
        seq: nextSeq + 1,
      };

      const historyForApi =
        resolvedRequestAction === 'photoToNote'
          ? trimmed
            ? [{ role: 'user' as const, text: trimmed }]
            : []
          : resolvedRequestAction === 'editNote'
            ? [{ role: 'user' as const, text: trimmed }]
            : [...prior, userMessage]
                .filter((m) => m.text.trim().length > 0 && !m.error && !m.editProposal)
                .map((m) => ({ role: m.role, text: m.text }));

      setMessages([...prior, userMessage, modelPlaceholder]);
      setPromptInput('');
      setAttachedImages([]);
      if (resolvedRequestAction !== 'editNote') {
        setComposerAction('chat');
      }
      if (inputRef.current) {
        inputRef.current.style.height = 'auto';
      }
      setShowActionsBar(false);
      setIsStreaming(true);

      const controller = new AbortController();
      abortRef.current = controller;

      const workspaceNotesPayload =
        resolvedRequestAction !== 'editNote' && scope === 'workspace'
          ? workspaceDocs
              .filter((d) => d.id !== activeDocument?.id && d.content.trim().length > 0)
              .slice(0, 14)
              .map((d) => ({
                title: d.title,
                folder: d.folderId ? folderNameMap.get(d.folderId) : undefined,
                snippet: d.content.slice(0, 1200),
              }))
          : undefined;

      let doneReceived = false;

      try {
        const requestBodyJson = JSON.stringify({
          messages: historyForApi,
          scope: resolvedRequestAction === 'editNote' ? editScope : scope,
          reasoning,
          action: resolvedRequestAction,
          actionLabel: resolvedActionLabel,
          images:
            pendingImages.length > 0
              ? pendingImages.map((img) => ({
                  data: img.dataUrl,
                  mimeType: img.mimeType,
                }))
              : undefined,
          note: activeDocument
            ? {
                id: activeDocument.id,
                title: activeDocument.title,
                content: activeDocument.content,
              }
            : null,
          selectedText: selectionSnapshot?.text,
          workspaceName: activeWorkspace?.name,
          workspaceTitles:
            resolvedRequestAction === 'editNote' ? undefined : workspaceDocs.map((d) => d.title),
          workspaceNotes: workspaceNotesPayload,
        });

        const WAKEUP_RETRY_BACKOFF_MS = [3_000, 8_000, 15_000] as const;

        const sleepWithSignal = (ms: number, signal: AbortSignal): Promise<void> =>
          new Promise((resolve, reject) => {
            if (signal.aborted) {
              reject(new DOMException('Aborted', 'AbortError'));
              return;
            }
            const onAbort = () => {
              window.clearTimeout(timerId);
              reject(new DOMException('Aborted', 'AbortError'));
            };
            const timerId = window.setTimeout(() => {
              signal.removeEventListener('abort', onAbort);
              resolve();
            }, ms);
            signal.addEventListener('abort', onAbort, { once: true });
          });

        const pollServerHealth = async (signal: AbortSignal): Promise<boolean> => {
          try {
            const healthRes = await fetch('/api/health', {
              method: 'GET',
              credentials: 'same-origin',
              cache: 'no-store',
              signal,
            });
            if (!healthRes.ok) return false;
            const healthType = (healthRes.headers.get('content-type') || '').toLowerCase();
            if (!healthType.includes('application/json')) return false;
            const healthBody = (await healthRes.json()) as { ok?: boolean };
            return healthBody?.ok === true;
          } catch (healthErr) {
            if ((healthErr as { name?: string })?.name === 'AbortError') {
              throw healthErr;
            }
            return false;
          }
        };

        let res: Response | null = null;
        let contentType = '';

        for (let attempt = 0; attempt <= WAKEUP_RETRY_BACKOFF_MS.length; attempt += 1) {
          if (controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const idToken = await user.getIdToken();
          if (controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          res = await fetch('/api/ai/chat', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'text/event-stream, application/json',
              Authorization: `Bearer ${idToken}`,
            },
            signal: controller.signal,
            body: requestBodyJson,
          });

          contentType = (res.headers.get('content-type') || '').toLowerCase();

          // Never retry after a 4xx response or once a valid SSE stream starts (credits reserved).
          const is4xx = res.status >= 400 && res.status < 500;
          const isEventStream = res.ok && contentType.includes('text/event-stream');
          if (is4xx || isEventStream) {
            break;
          }

          const isWakeupStatus = res.status === 502 || res.status === 503 || res.status === 504;
          const isNonStreamResponse =
            !contentType.includes('text/event-stream') &&
            (res.ok || !contentType.includes('application/json'));
          const shouldRetryWakeup = isWakeupStatus || isNonStreamResponse;

          if (!shouldRetryWakeup || attempt >= WAKEUP_RETRY_BACKOFF_MS.length) {
            break;
          }

          // Cancel/drain discarded non-stream body before sleeping
          try {
            await res.body?.cancel();
          } catch {
            // Ignore body cancel errors
          }

          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId
                ? { ...m, statusNotice: 'Server is waking up, retrying...' }
                : m
            )
          );

          const delayMs = WAKEUP_RETRY_BACKOFF_MS[attempt];
          const midpointMs = Math.floor(delayMs / 2);
          await sleepWithSignal(midpointMs, controller.signal);
          const awakeMidway = await pollServerHealth(controller.signal);
          if (!awakeMidway) {
            await sleepWithSignal(delayMs - midpointMs, controller.signal);
            await pollServerHealth(controller.signal);
          }
        }

        if (!res) {
          throw new Error('Network error communicating with assistant.');
        }

        if (!res.ok) {
          let errMessage = `Request failed (${res.status})`;
          if (contentType.includes('application/json')) {
            try {
              const data = (await res.json()) as {
                error?: string;
                creditsUsed?: number;
                creditsLimit?: number;
                resetsAt?: string;
                retryAfterSeconds?: number;
              };
              if (data?.error) errMessage = data.error;

              if (res.status === 402) {
                const resetsStr = formatResetDate(data.resetsAt);
                errMessage = `${data.error || 'Credit limit reached.'} Resets ${resetsStr}.`;
                setQuotaExhaustedNotice({
                  message: data.error || 'Monthly AI credit limit reached.',
                  resetsAt: data.resetsAt,
                });
                if (
                  typeof data.creditsUsed === 'number' &&
                  typeof data.creditsLimit === 'number'
                ) {
                  setUsage((prev) => ({
                    creditsUsed: data.creditsUsed!,
                    creditsLimit: data.creditsLimit!,
                    remaining: Math.max(0, data.creditsLimit! - data.creditsUsed!),
                    resetsAt: data.resetsAt || prev?.resetsAt || '',
                    actionCosts: prev?.actionCosts ?? { chat: 1, deepReasoning: 3, vision: 5 },
                    maxInputChars: prev?.maxInputChars ?? 48_000,
                    maxImageBytes: prev?.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES,
                    noteContentChars: prev?.noteContentChars ?? DEFAULT_NOTE_CONTENT_CHARS,
                  }));
                }
              } else if (res.status === 429) {
                const retryHeader = Number(res.headers.get('Retry-After'));
                const waitSec =
                  Number.isFinite(retryHeader) && retryHeader > 0
                    ? retryHeader
                    : data.retryAfterSeconds || 15;
                setRateLimitUntilMs(Date.now() + waitSec * 1000);
              }
            } catch {
              // Keep HTTP status fallback
            }
          } else if (res.status === 401 || res.status === 403) {
            errMessage =
              'Authentication required. Sign in with a verified account and try again.';
          } else if (res.status === 502 || res.status === 503 || res.status === 504) {
            errMessage = 'The server is still starting up. Wait a moment and retry.';
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId ? { ...m, error: errMessage, statusNotice: undefined } : m
            )
          );
          return;
        }

        if (!contentType.includes('text/event-stream')) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId
                ? {
                    ...m,
                    statusNotice: undefined,
                    error:
                      'Assistant could not connect to the backend stream. Refresh the page and try again.',
                  }
                : m
            )
          );
          return;
        }

        // Clear any wake-up retry notice once the SSE stream is connected
        setMessages((prev) =>
          prev.map((m) => (m.id === modelMsgId && m.statusNotice ? { ...m, statusNotice: undefined } : m))
        );

        const reader = res.body?.getReader();
        if (!reader) {
          throw new Error('Streaming response body is unavailable.');
        }

        const decoder = new TextDecoder();
        let buffer = '';
        let receivedText = '';
        let receivedEdits = false;
        let editTurnSummaryText = '';
        let generatedTitle = '';
        let receivedError: string | null = null;
        let persistedChatId: string | null = null;
        let persistPromise: Promise<void> | null = null;

        const persistTurnOnce = () => {
          if (persistPromise || receivedError) return;
          const isEditTurn = resolvedRequestAction === 'editNote';
          // Edit-mode turns persist text-only summaries (never edit payloads, note content,
          // find/replace text, drop reasons, or card statuses) and never touch notes/versions.
          if (isEditTurn) {
            if (!receivedEdits || !editTurnSummaryText.trim()) return;
          } else if (!receivedText.trim()) {
            return;
          }

          const currentChatId = activeChatIdRef.current || activeChatId;
          const isNewChat = !currentChatId;
          const chatId = currentChatId || makeChatEntityId('chat');
          const fallbackTitle = deriveChatTitleFromPrompt(
            displayPromptText,
            resolvedActionLabel,
            activeDocument?.title
          );
          const chatTitle = isNewChat
            ? generatedTitle || fallbackTitle
            : activeChatTitle || fallbackTitle;

          persistedChatId = chatId;
          messageChatIdRef.current[modelMsgId] = chatId;
          if (isNewChat) {
            activeChatIdRef.current = chatId;
            setActiveChatId(chatId);
            setActiveChatTitle(chatTitle);
          }

          const turnWrite = persistAiChatTurn(user.uid, {
            chatId,
            isNewChat,
            chatTitle,
            docId: activeDocument?.id || '',
            docTitle: activeDocument?.title || '',
            totalMessageCount: prior.length + 2,
            userMessage: {
              id: userMsgId,
              text: displayPromptText,
              actionLabel: isEditTurn
                ? resolvedActionLabel || 'Propose edits'
                : resolvedActionLabel,
              hasImage: pendingImages.length > 0,
              seq: nextSeq,
            },
            modelMessage: {
              id: modelMsgId,
              text: isEditTurn ? editTurnSummaryText : receivedText,
              preferredApply: isEditTurn
                ? ''
                : (resolvedPreferredApply as PersistedApplyMode),
              seq: nextSeq + 1,
            },
          });
          persistPromise = turnWrite;
          messageWriteQueueRef.current[modelMsgId] = turnWrite;
        };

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
              type: 'delta' | 'edits' | 'title' | 'done' | 'error' | 'status' | 'usage';
              text?: string;
              edits?: AiNoteEdit[];
              dropped?: number;
              dropReasons?: string[];
              droppedDetails?: unknown[];
              refunded?: boolean;
              title?: string;
              message?: string;
              remaining?: number;
              limit?: number;
              creditsUsed?: number;
              resetsAt?: string;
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
            } else if (evt.type === 'edits') {
              receivedEdits = true;
              const editsList = Array.isArray(evt.edits) ? evt.edits : [];
              const droppedCount = typeof evt.dropped === 'number' ? evt.dropped : 0;
              const dropReasons = Array.isArray(evt.dropReasons)
                ? evt.dropReasons.filter(
                    (r): r is string => typeof r === 'string' && r.trim().length > 0
                  )
                : [];
              const droppedDetails: DroppedEditDetail[] = Array.isArray(evt.droppedDetails)
                ? evt.droppedDetails
                    .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
                    .map((d): DroppedEditDetail | null => {
                      const actionType = d.type;
                      if (
                        typeof actionType !== 'string' ||
                        !(ALLOWED_EDIT_ACTION_TYPES as readonly string[]).includes(actionType)
                      ) {
                        return null;
                      }
                      const intendedText = typeof d.text === 'string' ? d.text : '';
                      const noteText =
                        typeof d.note === 'string' && d.note.trim().length > 0
                          ? d.note.trim()
                          : undefined;
                      const reasonText = typeof d.reason === 'string' ? d.reason.trim() : '';
                      if (intendedText.length === 0 && !noteText) return null;
                      return {
                        type: actionType as AiEditActionType,
                        ...(noteText ? { note: noteText } : {}),
                        text: intendedText,
                        reason: reasonText,
                      };
                    })
                    .filter((d): d is DroppedEditDetail => d !== null)
                : [];
              const modelMessageText = typeof evt.message === 'string' ? evt.message : undefined;
              editTurnSummaryText = buildEditTurnSummaryText({
                message: modelMessageText,
                validEditCount: editsList.length,
                droppedCount,
              });
              const proposalBatch: EditProposalBatchState = {
                docId: proposalDocId,
                docTitle: proposalDocTitle,
                scope: editScope,
                allowedRange: pinnedAllowedRange,
                edits: editsList,
                dropped: droppedCount,
                ...(dropReasons.length > 0 ? { dropReasons } : {}),
                ...(droppedDetails.length > 0 ? { droppedDetails } : {}),
                message: modelMessageText,
                refunded: Boolean(evt.refunded),
                statuses: editsList.map(() => 'pending'),
                cardErrors: {},
                snapshotTaken: false,
                superseded: false,
              };
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId
                    ? { ...m, editProposal: proposalBatch, statusNotice: undefined }
                    : m
                )
              );
            } else if (evt.type === 'status' && evt.message) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId ? { ...m, statusNotice: evt.message } : m
                )
              );
            } else if (evt.type === 'done') {
              doneReceived = true;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId ? { ...m, statusNotice: undefined } : m
                )
              );
              if (abortRef.current === controller) {
                abortRef.current = null;
              }
              setIsStreaming(false);
              persistTurnOnce();
            } else if (evt.type === 'title' && typeof evt.title === 'string' && evt.title.trim()) {
              const nextTitle = evt.title.trim();
              generatedTitle = nextTitle;
              if (persistedChatId && persistPromise) {
                const targetChatId = persistedChatId;
                if (activeChatIdRef.current === targetChatId) {
                  setActiveChatTitle(nextTitle);
                }
                void persistPromise
                  .then(() => renameUserAiChat(user.uid, targetChatId, nextTitle))
                  .catch(() => {
                    // Keep fallback title if post-done rename fails
                  });
              }
            } else if (evt.type === 'error') {
              receivedError = evt.message || 'Assistant failed to respond.';
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId
                    ? { ...m, error: receivedError || undefined, statusNotice: undefined }
                    : m
                )
              );
            } else if (
              evt.type === 'usage' &&
              typeof evt.remaining === 'number' &&
              typeof evt.limit === 'number'
            ) {
              const nextCreditsUsed =
                typeof evt.creditsUsed === 'number'
                  ? evt.creditsUsed
                  : Math.max(0, evt.limit - evt.remaining);
              setUsage((prev) => ({
                creditsUsed: nextCreditsUsed,
                creditsLimit: evt.limit!,
                remaining: evt.remaining!,
                resetsAt: evt.resetsAt || prev?.resetsAt || '',
                actionCosts: prev?.actionCosts ?? { chat: 1, deepReasoning: 3, vision: 5 },
                additionalImageCost: prev?.additionalImageCost,
                maxImagesPerRequest: prev?.maxImagesPerRequest,
                maxInputChars: prev?.maxInputChars ?? 48_000,
                maxImageBytes: prev?.maxImageBytes ?? DEFAULT_MAX_IMAGE_BYTES,
                maxTotalImageBytes: prev?.maxTotalImageBytes,
                noteContentChars: prev?.noteContentChars ?? DEFAULT_NOTE_CONTENT_CHARS,
              }));
              setUsageError(null);
              if (evt.remaining === 0) {
                setQuotaExhaustedNotice({
                  message: `You've used all ${evt.limit} credits for this month.`,
                  resetsAt: evt.resetsAt,
                });
              } else {
                setQuotaExhaustedNotice(null);
              }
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

        buffer += decoder.decode().replace(/\r\n/g, '\n');
        if (buffer.trim()) {
          processRawEventBlock(buffer.trim());
        }

        if (!receivedText.trim() && !receivedEdits && !receivedError && !controller.signal.aborted) {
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
          return;
        }

        // Persist completed turn if stream ended before a 'done' frame
        persistTurnOnce();
      } catch (err) {
        if (doneReceived) {
          // Answer already finished and persisted; ignore trailing title-stream abort/close
          return;
        }
        if ((err as Error)?.name === 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === modelMsgId && !m.text.trim() && !m.editProposal && !m.error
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
        if (!doneReceived) {
          setIsStreaming(false);
        }
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [
      activeChatId,
      activeChatTitle,
      activeDocument,
      activeWorkspace?.name,
      attachedImages,
      composerAction,
      folderNameMap,
      isStreaming,
      messages,
      noteContentCharsLimit,
      pinnedSelection,
      rateLimitUntilMs,
      reasoning,
      scope,
      showToast,
      user,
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

  const recordResponseChange = (
    msgId: string,
    notice: string,
    rollbackDocId?: string,
    beforeContent?: string
  ) => {
    const rollback: MessageRollbackState | undefined =
      rollbackDocId && beforeContent !== undefined
        ? {
            docId: rollbackDocId,
            beforeContent,
            label: notice,
            rolledBack: false,
          }
        : undefined;

    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              appliedNotice: notice,
              rollback: rollback ?? m.rollback,
            }
          : m
      )
    );

    if (user && rollback) {
      void enqueueMessageWrite(msgId, async () => {
        const targetChatId = messageChatIdRef.current[msgId] || activeChatIdRef.current;
        if (!targetChatId) return;
        await persistMessageRollbackSnapshot(user.uid, targetChatId, msgId, {
          appliedNotice: notice,
          rollbackDocId: rollback.docId,
          rollbackBefore: rollback.beforeContent,
          rollbackLabel: notice,
        });
      });
    }
  };

  const recordEditAcceptRollback = useCallback(
    (
      msgId: string,
      docId: string,
      beforeContent: string,
      afterContent: string,
      totalAcceptedCount: number
    ) => {
      const existingOrigin =
        editRollbackOriginRef.current[msgId] ??
        (() => {
          const existingRb = messages.find((m) => m.id === msgId)?.rollback;
          return existingRb
            ? { docId: existingRb.docId, beforeContent: existingRb.beforeContent }
            : undefined;
        })();

      const originDocId = existingOrigin ? existingOrigin.docId : docId;
      const originBeforeContent = existingOrigin ? existingOrigin.beforeContent : beforeContent;
      if (!editRollbackOriginRef.current[msgId]) {
        editRollbackOriginRef.current[msgId] = {
          docId: originDocId,
          beforeContent: originBeforeContent,
        };
      }

      const notice = formatAppliedEditsNotice(totalAcceptedCount);

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                appliedNotice: notice,
                rollback: {
                  docId: m.rollback?.docId ?? originDocId,
                  beforeContent: m.rollback ? m.rollback.beforeContent : originBeforeContent,
                  afterContent,
                  label: notice,
                  rolledBack: false,
                },
              }
            : m
        )
      );

      if (user) {
        void enqueueMessageWrite(msgId, async () => {
          const targetChatId = messageChatIdRef.current[msgId] || activeChatIdRef.current;
          if (!targetChatId) return;
          await persistMessageRollbackSnapshot(user.uid, targetChatId, msgId, {
            appliedNotice: notice,
            rollbackDocId: originDocId,
            rollbackBefore: originBeforeContent,
            rollbackLabel: notice,
          });
        });
      }
    },
    [enqueueMessageWrite, messages, user]
  );

  const handleInsertMessage = (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned || !activeDocument) return;
    const beforeContent = activeDocument.content;
    const docId = activeDocument.id;
    onInsertIntoNote(cleaned);
    recordResponseChange(msg.id, 'Inserted into note', docId, beforeContent);
  };

  const handleInsertSnippetForMessage = (msg: AiChatMessage, snippet: string) => {
    if (!snippet || !activeDocument) return;
    const beforeContent = activeDocument.content;
    const docId = activeDocument.id;
    onInsertIntoNote(snippet);
    recordResponseChange(msg.id, 'Inserted snippet', docId, beforeContent);
  };

  const handleReplaceSelection = async (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned || !activeDocument) return;
    const beforeContent = activeDocument.content;
    const docId = activeDocument.id;
    const snap = msg.selectionUsed || pinnedSelection;
    const ok = await onReplaceSelectionInNote(cleaned, snap);
    if (ok) {
      recordResponseChange(msg.id, 'Replaced selection', docId, beforeContent);
      onClearPinnedSelection();
    } else {
      showToast('Original selection moved — use Insert instead');
    }
  };

  const handleReplaceNote = async (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned || !activeDocument) return;
    const beforeContent = activeDocument.content;
    const docId = activeDocument.id;
    await onReplaceEntireNote(cleaned);
    recordResponseChange(msg.id, 'Applied to note', docId, beforeContent);
  };

  const handlePrependProps = (msg: AiChatMessage) => {
    const fm = extractYamlFrontmatter(msg.text);
    if (!fm) {
      handleInsertMessage(msg);
      return;
    }
    if (!activeDocument) return;
    const beforeContent = activeDocument.content;
    const docId = activeDocument.id;
    onPrependProperties(fm);
    recordResponseChange(msg.id, 'Properties added', docId, beforeContent);
  };

  const executeRollbackMessage = useCallback(
    async (msg: AiChatMessage, options?: { takeSnapshotFirst?: boolean }) => {
      const rb = msg.rollback;
      if (!rb || rb.rolledBack) return;
      const targetDoc = documents.find((d) => d.id === rb.docId);
      if (!targetDoc) {
        setConfirmRollbackMsgId((cur) => (cur === msg.id ? null : cur));
        showToast('Original note no longer exists');
        return;
      }

      if (options?.takeSnapshotFirst) {
        setRollingBackMsgId(msg.id);
        try {
          await onSnapshotBeforeAiEdit(rb.docId);
        } finally {
          setRollingBackMsgId((cur) => (cur === msg.id ? null : cur));
        }
      }

      setConfirmRollbackMsgId((cur) => (cur === msg.id ? null : cur));
      onRollbackDocumentContent(rb.docId, rb.beforeContent);
      const nextNotice = `Rolled back (${rb.label.toLowerCase()})`;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id && m.rollback
            ? {
                ...m,
                appliedNotice: nextNotice,
                rollback: { ...m.rollback, rolledBack: true },
                editProposal: m.editProposal
                  ? {
                      ...m.editProposal,
                      rolledBack: true,
                      statuses: m.editProposal.statuses.map((s) =>
                        s === 'accepted' ? 'rolled-back' : s
                      ),
                    }
                  : undefined,
              }
            : m
        )
      );
      if (user) {
        void enqueueMessageWrite(msg.id, async () => {
          const targetChatId = messageChatIdRef.current[msg.id] || activeChatIdRef.current;
          if (!targetChatId) return;
          await persistMessageRolledBackState(user.uid, targetChatId, msg.id, nextNotice);
        });
      }
    },
    [
      documents,
      enqueueMessageWrite,
      onRollbackDocumentContent,
      onSnapshotBeforeAiEdit,
      showToast,
      user,
    ]
  );

  const handleRollbackMessage = useCallback(
    (msg: AiChatMessage) => {
      const rb = msg.rollback;
      if (!rb || rb.rolledBack) return;
      const targetDoc = documents.find((d) => d.id === rb.docId);
      const decision = decideRollbackAction({
        noteExists: Boolean(targetDoc),
        currentContent: targetDoc?.content,
        expectedAfterContent: rb.afterContent,
      });
      if (decision === 'missing_note') {
        showToast('Original note no longer exists');
        return;
      }
      if (decision === 'confirm_and_snapshot') {
        setConfirmRollbackMsgId(msg.id);
        return;
      }
      void executeRollbackMessage(msg, { takeSnapshotFirst: false });
    },
    [documents, executeRollbackMessage, showToast]
  );

  const handleCreateNoteFromMessage = async (msg: AiChatMessage) => {
    const cleaned = extractApplicableMarkdown(msg.text);
    if (!cleaned) return;
    const fallbackTitle = activeDocument ? `${activeDocument.title} — Draft` : 'Assistant Note';
    const title = deriveNoteTitleFromMarkdown(cleaned, fallbackTitle);
    await createDocument(title, activeDocument?.folderId || '', `${cleaned}\n`);
    recordResponseChange(msg.id, `Created "${title}"`);
  };

  const updateEditProposal = useCallback(
    (msgId: string, updater: (proposal: EditProposalBatchState) => EditProposalBatchState) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId && m.editProposal ? { ...m, editProposal: updater(m.editProposal) } : m
        )
      );
    },
    []
  );

  const handleAcceptSingleEdit = useCallback(
    async (msgId: string, editIdx: number) => {
      if (isApplyingEdits || !canModifyActiveNote || !activeDocument) return;
      const msg = messages.find((m) => m.id === msgId);
      const proposal = msg?.editProposal;
      if (
        !proposal ||
        proposal.superseded ||
        proposal.rolledBack ||
        proposal.docId !== activeDocument.id ||
        proposal.statuses[editIdx] !== 'pending'
      ) {
        return;
      }

      const edit = proposal.edits[editIdx];
      if (!edit) return;

      const priorAcceptedCount = proposal.statuses.filter((s) => s === 'accepted').length;

      setIsApplyingEdits(true);
      try {
        if (!proposal.snapshotTaken) {
          const snapRes = await onSnapshotBeforeAiEdit(proposal.docId);
          updateEditProposal(msgId, (cur) => ({
            ...cur,
            snapshotTaken: true,
            snapshotWarning: snapRes.ok ? cur.snapshotWarning : snapRes.warning,
          }));
        }

        const applyRes = onApplyAiEdit(proposal.docId, edit, proposal.allowedRange);
        if (applyRes.ok) {
          updateEditProposal(msgId, (cur) => {
            const nextStatuses = [...cur.statuses];
            nextStatuses[editIdx] = 'accepted';
            return {
              ...cur,
              statuses: nextStatuses,
              allowedRange: applyRes.nextAllowedRange ?? cur.allowedRange,
            };
          });
          recordEditAcceptRollback(
            msgId,
            proposal.docId,
            applyRes.beforeContent,
            applyRes.afterContent,
            priorAcceptedCount + 1
          );
          showToast('Edit applied');
        } else {
          updateEditProposal(msgId, (cur) => {
            const nextStatuses = [...cur.statuses];
            nextStatuses[editIdx] = 'stale';
            return {
              ...cur,
              statuses: nextStatuses,
              cardErrors: { ...cur.cardErrors, [editIdx]: applyRes.message },
            };
          });
        }
      } finally {
        setIsApplyingEdits(false);
      }
    },
    [
      activeDocument,
      canModifyActiveNote,
      isApplyingEdits,
      messages,
      onApplyAiEdit,
      onSnapshotBeforeAiEdit,
      recordEditAcceptRollback,
      showToast,
      updateEditProposal,
    ]
  );

  const handleRejectSingleEdit = useCallback(
    (msgId: string, editIdx: number) => {
      updateEditProposal(msgId, (cur) => {
        if (cur.statuses[editIdx] !== 'pending') return cur;
        const nextStatuses = [...cur.statuses];
        nextStatuses[editIdx] = 'rejected';
        return { ...cur, statuses: nextStatuses };
      });
    },
    [updateEditProposal]
  );

  const handleAcceptAllEdits = useCallback(
    async (msgId: string) => {
      if (isApplyingEdits || !canModifyActiveNote || !activeDocument) return;
      const msg = messages.find((m) => m.id === msgId);
      const proposal = msg?.editProposal;
      if (
        !proposal ||
        proposal.superseded ||
        proposal.rolledBack ||
        proposal.docId !== activeDocument.id
      ) {
        return;
      }

      const pendingIndices: number[] = [];
      for (let i = 0; i < proposal.edits.length; i += 1) {
        if (proposal.statuses[i] === 'pending') pendingIndices.push(i);
      }
      if (pendingIndices.length === 0) return;

      const priorAcceptedCount = proposal.statuses.filter((s) => s === 'accepted').length;

      setIsApplyingEdits(true);
      try {
        if (!proposal.snapshotTaken) {
          const snapRes = await onSnapshotBeforeAiEdit(proposal.docId);
          updateEditProposal(msgId, (cur) => ({
            ...cur,
            snapshotTaken: true,
            snapshotWarning: snapRes.ok ? cur.snapshotWarning : snapRes.warning,
          }));
        }

        let runningAllowedRange = proposal.allowedRange;
        let appliedCount = 0;
        let staleCount = 0;
        let firstBeforeContent: string | undefined;
        let lastAfterContent: string | undefined;

        for (const idx of pendingIndices) {
          const edit = proposal.edits[idx];
          const applyRes = onApplyAiEdit(proposal.docId, edit, runningAllowedRange);
          if (applyRes.ok) {
            appliedCount += 1;
            if (firstBeforeContent === undefined) {
              firstBeforeContent = applyRes.beforeContent;
            }
            lastAfterContent = applyRes.afterContent;
            runningAllowedRange = applyRes.nextAllowedRange ?? runningAllowedRange;
            const nextRangeSnapshot = runningAllowedRange;
            updateEditProposal(msgId, (cur) => {
              const nextStatuses = [...cur.statuses];
              nextStatuses[idx] = 'accepted';
              return {
                ...cur,
                statuses: nextStatuses,
                allowedRange: nextRangeSnapshot,
              };
            });
            // Yield a macrotask so React commits live editor content before re-checking the next edit
            await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
          } else {
            staleCount += 1;
            updateEditProposal(msgId, (cur) => {
              const nextStatuses = [...cur.statuses];
              nextStatuses[idx] = 'stale';
              return {
                ...cur,
                statuses: nextStatuses,
                cardErrors: { ...cur.cardErrors, [idx]: applyRes.message },
              };
            });
          }
        }

        if (
          appliedCount > 0 &&
          firstBeforeContent !== undefined &&
          lastAfterContent !== undefined
        ) {
          recordEditAcceptRollback(
            msgId,
            proposal.docId,
            firstBeforeContent,
            lastAfterContent,
            priorAcceptedCount + appliedCount
          );
        }

        if (appliedCount > 0 && staleCount > 0) {
          showToast(
            `Applied ${appliedCount} ${appliedCount === 1 ? 'edit' : 'edits'} · ${staleCount} couldn't apply`
          );
        } else if (appliedCount > 0) {
          showToast(`Applied ${appliedCount} ${appliedCount === 1 ? 'edit' : 'edits'}`);
        } else if (staleCount > 0) {
          showToast("Note changed, edits couldn't be applied");
        }
      } finally {
        setIsApplyingEdits(false);
      }
    },
    [
      activeDocument,
      canModifyActiveNote,
      isApplyingEdits,
      messages,
      onApplyAiEdit,
      onSnapshotBeforeAiEdit,
      recordEditAcceptRollback,
      showToast,
      updateEditProposal,
    ]
  );

  const handleRejectAllEdits = useCallback(
    (msgId: string) => {
      updateEditProposal(msgId, (cur) => ({
        ...cur,
        statuses: cur.statuses.map((s) => (s === 'pending' ? 'rejected' : s)),
      }));
    },
    [updateEditProposal]
  );

  const lastMessage = messages[messages.length - 1];
  const showFollowUps =
    isVerifiedUser &&
    paneView === 'chat' &&
    !isStreaming &&
    lastMessage?.role === 'model' &&
    !lastMessage.editProposal &&
    lastMessage.text.trim().length > 0 &&
    !lastMessage.error;

  const usagePct = usage
    ? Math.min(100, Math.max(0, Math.round((usage.remaining / Math.max(1, usage.creditsLimit)) * 100)))
    : 100;

  const usageToneClass = !usage
    ? 'bg-[var(--folio-accent)]'
    : usage.remaining === 0
      ? 'bg-rose-500'
      : usagePct <= 20
        ? 'bg-amber-500'
        : 'bg-[var(--folio-accent)]';

  const paneBody = (
    <div className="flex flex-col h-full bg-[#F5F5F3] sepia:bg-[#EFE8D9] dark:bg-[#13151A] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] border-l border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#242730]">
      {/* Refined Header */}
      <div className="px-3.5 py-2.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#242730] flex items-center justify-between gap-2 shrink-0 bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#16181F]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center shrink-0">
            <AiAssistantIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-[13.5px] font-semibold tracking-tight truncate leading-tight">
              {paneView === 'history' ? 'Chat History' : 'Nabla Assistant'}
            </h2>
            <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] truncate tabular-nums">
              {paneView === 'history' ? (
                <span>
                  {savedChats.length} saved {savedChats.length === 1 ? 'conversation' : 'conversations'}
                </span>
              ) : activeDocument ? (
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
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {isVerifiedUser && (
            <>
              <button
                type="button"
                onClick={() => setPaneView((v) => (v === 'history' ? 'chat' : 'history'))}
                aria-label={paneView === 'history' ? 'Back to current chat' : 'Previous chats'}
                title={paneView === 'history' ? 'Back to chat' : 'Previous chats'}
                className={`min-w-[34px] min-h-[34px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                  paneView === 'history'
                    ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                    : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                }`}
              >
                {paneView === 'history' ? (
                  <ArrowLeft className="w-4 h-4" />
                ) : (
                  <History className="w-4 h-4" />
                )}
              </button>

              {paneView === 'chat' && messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowActionsBar((v) => !v)}
                  aria-label="Toggle quick actions"
                  title="Quick note actions"
                  className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                    showActionsBar
                      ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                      : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={startNewChat}
                aria-label="New conversation"
                title="New chat"
                className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              >
                <SquarePen className="w-4 h-4" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close assistant pane"
            title="Close assistant"
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Live Usage Meter Bar (unboxed tabular-nums strip for verified users) */}
      {isVerifiedUser && (
        <div className="px-3.5 py-2 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#242730] bg-[#FAFAFA]/75 sepia:bg-[#F5EFE2]/75 dark:bg-[#16181F]/70 shrink-0 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11.5px] tabular-nums">
            {usage ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={
                    usage.remaining === 0
                      ? 'text-rose-600 dark:text-rose-400 font-medium'
                      : usagePct <= 20
                        ? 'text-amber-700 dark:text-amber-400 font-medium'
                        : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]'
                  }
                >
                  {usage.remaining} / {usage.creditsLimit} credits left
                </span>
              </div>
            ) : usageError ? (
              <span className="text-amber-700 dark:text-amber-400 truncate" title={usageError}>
                Usage sync unavailable
              </span>
            ) : (
              <span className="text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                Loading credits…
              </span>
            )}

            <span
              className="text-[10.5px] font-mono text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A] shrink-0"
              title="Server credit costs: Chat = 1, Deep reasoning = 3, Vision / Photo to note = 5 (+2 per extra photo, up to 5)"
            >
              Chat 1 · Deep 3 · Img 5 (+2)
            </span>
          </div>

          {usage && (
            <div className="h-[2px] w-full rounded-full bg-black/[0.07] sepia:bg-[#DDD2BE] dark:bg-white/[0.08] overflow-hidden">
              <div
                className={`h-full transition-all duration-300 ${usageToneClass}`}
                style={{ width: `${usagePct}%` }}
              />
            </div>
          )}

          {quotaExhaustedNotice && (
            <div className="pt-1 flex items-start gap-2 text-[11.5px] text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <div className="leading-snug">
                <span className="font-medium">{quotaExhaustedNotice.message}</span>{' '}
                <span>Resets on {formatResetDate(quotaExhaustedNotice.resetsAt)} (UTC).</span>
              </div>
            </div>
          )}

          {usageError && !quotaExhaustedNotice && (
            <div className="pt-0.5 flex items-start justify-between gap-2 text-[11px] text-amber-700 dark:text-amber-400">
              <span className="leading-snug">{usageError}</span>
              <button
                type="button"
                onClick={() => void fetchUsageSummary()}
                className="shrink-0 underline underline-offset-2 cursor-pointer font-medium"
              >
                Retry
              </button>
            </div>
          )}

          {rateLimitRemainingSec > 0 && (
            <div className="pt-0.5 flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-400 tabular-nums">
              <Clock className="w-3 h-3 shrink-0" />
              <span>Rate limit reached — ready again in {rateLimitRemainingSec}s.</span>
            </div>
          )}
        </div>
      )}

      {/* Body Area: Auth Gate OR History View OR Active Chat */}
      {!authReady ? (
        <div className="flex-1 flex items-center justify-center p-6 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
          Checking account session…
        </div>
      ) : !user ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center mb-4">
            <Lock className="w-5 h-5" />
          </div>
          <h3 className="text-[15px] font-semibold tracking-tight mb-1.5">
            Sign in to use Nabla Assistant
          </h3>
          <p className="text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] max-w-[260px] leading-relaxed mb-5">
            Assistant chats sync privately to your account with per-response rollback and monthly credit allowances.
          </p>
          <button
            type="button"
            disabled={isSigningIn}
            onClick={async () => {
              setIsSigningIn(true);
              try {
                await signInWithGoogle();
              } finally {
                setIsSigningIn(false);
              }
            }}
            className="min-h-[42px] px-4 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white text-xs font-semibold inline-flex items-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer"
          >
            <AiAssistantIcon className="w-4 h-4" />
            <span>{isSigningIn ? 'Signing in…' : 'Sign in with Google'}</span>
          </button>
        </div>
      ) : !user.emailVerified ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center mb-4">
            <MailCheck className="w-5 h-5" />
          </div>
          <h3 className="text-[15px] font-semibold tracking-tight mb-1.5">
            Verify your email address
          </h3>
          <p className="text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] max-w-[270px] leading-relaxed mb-5">
            Nabla Assistant requires a verified email address ({user.email || 'your account'}). Verify your email and refresh below.
          </p>
          <button
            type="button"
            disabled={isRefreshingVerify}
            onClick={async () => {
              setIsRefreshingVerify(true);
              try {
                await user.reload();
                if (user.emailVerified) {
                  void fetchUsageSummary();
                } else {
                  showToast('Email is not verified yet');
                }
              } finally {
                setIsRefreshingVerify(false);
              }
            }}
            className="min-h-[40px] px-4 rounded-xl border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2B2F3A] bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#FAFAFA] dark:hover:bg-[#232733] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingVerify ? 'animate-spin' : ''}`} />
            <span>Check verification status</span>
          </button>
        </div>
      ) : paneView === 'history' ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="p-3 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#242730] space-y-2 shrink-0">
            <button
              type="button"
              onClick={startNewChat}
              className="w-full min-h-[38px] px-3 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <SquarePen className="w-3.5 h-3.5" />
              <span>Start New Chat</span>
            </button>

            {savedChats.length > 3 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#737373] dark:text-[#71717A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Filter past chats…"
                  aria-label="Filter past chats"
                  className="w-full h-8 pl-8 pr-2.5 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2A2E39] text-xs focus:outline-none focus:border-[var(--folio-accent)]"
                />
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {filteredChats.length === 0 ? (
              <div className="py-12 px-4 text-center space-y-2">
                <History className="w-6 h-6 mx-auto text-[#A3A3A3] sepia:text-[#8A7763] dark:text-[#52525B]" />
                <p className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                  {savedChats.length === 0
                    ? 'No saved conversations yet'
                    : 'No matching conversations'}
                </p>
                <p className="text-[11.5px] text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]">
                  {savedChats.length === 0
                    ? 'Your chats are saved automatically as you talk with Nabla Assistant.'
                    : 'Try a different search term.'}
                </p>
              </div>
            ) : (
              filteredChats.map((chat) => {
                const isActive = chat.id === activeChatId;
                const isEditing = editingChatId === chat.id;
                const isLoadingThis = loadingChatId === chat.id;
                const isMenuOpen = chatMenuState?.chat.id === chat.id;

                return (
                  <div
                    key={chat.id}
                    className={`group rounded-xl border transition-colors ${
                      isActive
                        ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] border-[var(--folio-accent)]/50'
                        : 'bg-white/75 sepia:bg-[#FAF5EB]/75 dark:bg-[#191C23]/80 border-[#E5E5E2]/80 sepia:border-[#DFD5C1]/80 dark:border-[#242730] hover:bg-white sepia:hover:bg-[#FAF5EB] dark:hover:bg-[#1C1F27]'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleCommitRenameChat(chat.id);
                        }}
                        className="p-2 flex items-center gap-1.5"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingChatTitle}
                          onChange={(e) => setEditingChatTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingChatId(null);
                          }}
                          className="flex-1 min-w-0 h-7 px-2 rounded-md bg-[#FAFAFA] dark:bg-[#111318] border border-[var(--folio-accent)] text-xs focus:outline-none"
                        />
                        <button
                          type="submit"
                          aria-label="Save chat title"
                          className="p-1.5 rounded-md bg-[var(--folio-accent)] text-white cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isLoadingThis}
                          onClick={() => void handleOpenSavedChat(chat)}
                          className="flex-1 min-w-0 px-3 py-2.5 text-left cursor-pointer"
                        >
                          <div className="text-[12.5px] font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate leading-snug">
                            {isLoadingThis ? 'Opening…' : chat.title}
                          </div>
                          <div className="text-[11px] text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] tabular-nums mt-0.5">
                            {formatLastDate(chat.updatedAt)}
                          </div>
                        </button>

                        <button
                          type="button"
                          aria-label={`Actions for ${chat.title}`}
                          aria-haspopup="menu"
                          aria-expanded={isMenuOpen}
                          title="Conversation options"
                          onClick={(e) => {
                            e.stopPropagation();
                            const anchor = e.currentTarget;
                            setChatMenuState((cur) =>
                              cur?.chat.id === chat.id ? null : { chat, anchorEl: anchor }
                            );
                          }}
                          className={`mr-2 w-7 h-7 rounded-lg flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                            isMenuOpen
                              ? 'bg-black/[0.08] sepia:bg-[#E4DAC6] dark:bg-white/[0.12] text-[#111111] sepia:text-[#2C2218] dark:text-white'
                              : 'text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                          }`}
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Scrollable Conversation / Capabilities Area */}
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5">
            {(messages.length === 0 || showActionsBar) && (
              <div className="space-y-2.5">
                {messages.length === 0 && savedChats.length > 0 && (
                  <div className="flex items-center justify-between pb-1">
                    <span className="text-[11.5px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                      Recent conversation
                    </span>
                    <button
                      type="button"
                      onClick={() => setPaneView('history')}
                      className="text-[11.5px] font-medium text-[var(--folio-accent-fg)] hover:underline cursor-pointer"
                    >
                      View all ({savedChats.length})
                    </button>
                  </div>
                )}

                {messages.length === 0 && savedChats.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleOpenSavedChat(savedChats[0])}
                    className="w-full px-3 py-2 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262A35] hover:border-[var(--folio-accent)]/40 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{savedChats[0].title}</div>
                      <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] truncate tabular-nums">
                        Resume · {formatRelativeTime(savedChats[0].updatedAt)}
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-[#737373] shrink-0" />
                  </button>
                )}

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11.5px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                    {scope === 'selection'
                      ? 'Actions on selection'
                      : scope === 'workspace'
                        ? `Actions across ${workspaceDocs.length} notes`
                        : 'Quick actions'}
                  </span>
                  {messages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowActionsBar(false)}
                      className="text-[11.5px] text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer"
                    >
                      Hide
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    disabled={isStreaming || isProcessingImages}
                    onClick={() => openImagePicker('photoToNote')}
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] hover:bg-[#FAFAFA] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#222631] border border-[var(--folio-accent)]/35 text-left flex items-center gap-2.5 transition-all active:scale-[0.99] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                  >
                    <span className="w-7 h-7 rounded-lg bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center shrink-0">
                      <Camera className="w-4 h-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate">
                        Photo to note
                      </span>
                      <span className="block text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] truncate">
                        Transcribe up to {maxImagesPerRequest} photos into Markdown + KaTeX
                      </span>
                    </span>
                  </button>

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
                          requestAction: 'chat',
                          imagesOverride: [],
                        })
                      }
                      className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] hover:bg-[#FAFAFA] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#222631] border border-[#E5E5E2]/80 sepia:border-[#DFD5C1]/80 dark:border-[#262A35] text-left flex items-center gap-2.5 transition-all active:scale-[0.99] disabled:opacity-45 disabled:pointer-events-none cursor-pointer"
                    >
                      <span className="w-7 h-7 rounded-lg bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] flex items-center justify-center shrink-0">
                        {cap.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate">
                          {cap.label}
                        </span>
                        <span className="block text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] truncate">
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
                const previews =
                  msg.imagePreviewUrls && msg.imagePreviewUrls.length > 0
                    ? msg.imagePreviewUrls
                    : msg.imagePreviewUrl
                      ? [msg.imagePreviewUrl]
                      : [];
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-[88%] rounded-2xl rounded-br-md px-3.5 py-2.5 bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#262B37] text-white dark:text-[#F4F4F5] text-[13px] leading-relaxed space-y-1.5">
                      {previews.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {previews.map((src, pIdx) => (
                            <div key={pIdx} className="relative">
                              <img
                                src={src}
                                alt={`Attached photo ${pIdx + 1}`}
                                className={`rounded-lg object-cover border border-white/15 ${
                                  previews.length === 1 ? 'max-h-36' : 'w-16 h-16'
                                }`}
                              />
                              {previews.length > 1 && (
                                <span className="absolute top-1 left-1 px-1 py-0.2 rounded bg-black/70 text-[10px] font-mono text-white leading-tight">
                                  {pIdx + 1}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : msg.hasImage ? (
                        <div className="flex items-center gap-1.5 text-[11px] opacity-80">
                          <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                          <span>Photo attached</span>
                        </div>
                      ) : null}

                      {msg.requestAction === 'editNote' ||
                      msg.actionLabel?.startsWith('Propose edits') ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium opacity-75">
                            <PenLine className="w-3 h-3 shrink-0" />
                            <span>{msg.actionLabel || 'Propose edits'}</span>
                          </div>
                          <span className="whitespace-pre-wrap block">{msg.text}</span>
                        </div>
                      ) : msg.actionLabel ? (
                        <div className="flex items-center gap-1.5 font-medium">
                          {msg.requestAction === 'photoToNote' ? (
                            <Camera className="w-3.5 h-3.5 opacity-80 shrink-0" />
                          ) : (
                            <CornerDownRight className="w-3.5 h-3.5 opacity-75 shrink-0" />
                          )}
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
              const isSavedEditTurn =
                !msg.editProposal &&
                !msg.preferredApply &&
                Boolean(idx > 0 && messages[idx - 1]?.actionLabel?.startsWith('Propose edits'));
              const hasYamlProperties = Boolean(extractYamlFrontmatter(msg.text));
              const unclearCount = hasText ? countUnclearMarkers(msg.text) : 0;
              const activeUnclearIdx = unclearNavByMsgId[msg.id];
              const hadSelection = Boolean(
                msg.selectionUsed?.text.trim() && msg.selectionUsed.docId === activeDocument?.id
              );

              const rollbackBarNode =
                msg.appliedNotice || msg.rollback ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                      <span className="truncate">{msg.appliedNotice}</span>
                      {msg.rollback && !msg.rollback.rolledBack && editorMode !== 'read' && (
                        <button
                          type="button"
                          disabled={rollingBackMsgId === msg.id}
                          onClick={() => handleRollbackMessage(msg)}
                          className="inline-flex items-center gap-1 font-medium text-[var(--folio-accent-fg)] hover:underline whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Rollback</span>
                        </button>
                      )}
                    </div>

                    {confirmRollbackMsgId === msg.id &&
                      msg.rollback &&
                      !msg.rollback.rolledBack && (
                        <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 space-y-2 text-[11.5px] text-amber-900 dark:text-amber-200">
                          <div className="flex items-start gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                            <p className="leading-snug">{ROLLBACK_CHANGED_CONFIRM_MESSAGE}</p>
                          </div>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={rollingBackMsgId === msg.id}
                              onClick={() => setConfirmRollbackMsgId(null)}
                              className="min-h-[26px] px-2.5 rounded-lg bg-black/[0.06] dark:bg-white/[0.08] hover:bg-black/[0.1] dark:hover:bg-white/[0.14] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-[11px] font-medium cursor-pointer disabled:opacity-50"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={rollingBackMsgId === msg.id}
                              onClick={() =>
                                void executeRollbackMessage(msg, { takeSnapshotFirst: true })
                              }
                              className="min-h-[26px] px-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>
                                {rollingBackMsgId === msg.id
                                  ? 'Saving backup…'
                                  : 'Snapshot & rollback'}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                ) : null;

              return (
                <div
                  key={msg.id}
                  className="rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1B1E26] border border-[#E5E5E2]/85 sepia:border-[#DFD5C1]/85 dark:border-[#262A35] p-3.5 space-y-2.5"
                >
                  {msg.editProposal ? (
                    <AiEditProposalCards
                      proposal={msg.editProposal}
                      activeDocId={activeDocument?.id}
                      canModifyActiveNote={canModifyActiveNote}
                      isApplying={isApplyingEdits}
                      onAcceptEdit={(editIdx) => void handleAcceptSingleEdit(msg.id, editIdx)}
                      onRejectEdit={(editIdx) => handleRejectSingleEdit(msg.id, editIdx)}
                      onAcceptAll={() => void handleAcceptAllEdits(msg.id)}
                      onRejectAll={() => handleRejectAllEdits(msg.id)}
                      onCopyDroppedText={() => showToast('Copied edit text')}
                    />
                  ) : hasText ? (
                    <div
                      ref={(el) => {
                        messageBodyRefs.current[msg.id] = el;
                      }}
                    >
                      <AiMarkdownMessage
                        markdown={msg.text}
                        inlinePlugins={inlinePlugins}
                        blockPlugins={blockPlugins}
                        canInsert={
                          canModifyActiveNote && !isActivelyStreamingThis && !isSavedEditTurn
                        }
                        highlightUnclear={unclearCount > 0}
                        onWikiLinkClick={(target) => void openWikiLink(target)}
                        onInsertSnippet={(snippet) => handleInsertSnippetForMessage(msg, snippet)}
                        onCopySnippet={(snippet) => {
                          void navigator.clipboard?.writeText(snippet);
                          showToast('Snippet copied');
                        }}
                      />
                    </div>
                  ) : isActivelyStreamingThis ? (
                    <div className="flex items-center gap-2 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] py-1">
                      <span>{msg.statusNotice || 'Working through your notes…'}</span>
                    </div>
                  ) : null}

                  {!isActivelyStreamingThis && hasText && !isSavedEditTurn && unclearCount > 0 && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 flex items-center justify-between gap-2 text-xs text-amber-800 dark:text-amber-300">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate font-medium tabular-nums">
                          {unclearCount} {unclearCount === 1 ? 'unclear item' : 'unclear items'} to review
                          {typeof activeUnclearIdx === 'number'
                            ? ` (${Math.min(activeUnclearIdx + 1, unclearCount)}/${unclearCount})`
                            : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => jumpToNextUnclear(msg.id)}
                        className="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-900 dark:text-amber-200 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        Next [unclear]
                      </button>
                    </div>
                  )}

                  {msg.error && (
                    <div className="rounded-xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-900/50 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 space-y-1.5">
                      <p>{msg.error}</p>
                      {idx > 0 && messages[idx - 1]?.role === 'user' && (
                        <button
                          type="button"
                          onClick={() => {
                            const prevUser = messages[idx - 1];
                            void sendPrompt(
                              prevUser.requestAction === 'photoToNote' ? '' : prevUser.text,
                              {
                                actionLabel: prevUser.actionLabel,
                                preferredApply: msg.preferredApply,
                                baseMessages: messages.slice(0, idx - 1),
                                requestAction: prevUser.requestAction,
                                imagesOverride: prevUser.retryImages ?? [],
                              }
                            );
                          }}
                          className="inline-flex items-center gap-1 font-medium underline underline-offset-2 cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Retry</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Per-Response Rollback Bar on Edit Proposal Cards or Reloaded Edit Summary */}
                  {!isActivelyStreamingThis &&
                    (msg.editProposal || isSavedEditTurn) &&
                    rollbackBarNode && (
                      <div className="pt-2.5 border-t border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262A35]/80">
                        {rollbackBarNode}
                      </div>
                    )}

                  {/* Direct Note Interaction & Per-Response Rollback Bar (Chat & Photo) */}
                  {!isActivelyStreamingThis && hasText && !msg.editProposal && !isSavedEditTurn && (
                    <div className="pt-2.5 border-t border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262A35]/80 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {canModifyActiveNote && hadSelection && (
                          <button
                            type="button"
                            onClick={() => handleReplaceSelection(msg)}
                            className="min-h-[30px] px-2.5 rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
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
                              className="min-h-[30px] px-2.5 rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                            >
                              <SlidersHorizontal className="w-3.5 h-3.5" />
                              <span>Apply Properties</span>
                            </button>
                          )}

                        {canModifyActiveNote && (
                          <button
                            type="button"
                            onClick={() => handleInsertMessage(msg)}
                            className={`min-h-[30px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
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
                            className={`min-h-[30px] px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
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
                          className="min-h-[30px] px-2.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          <FilePlus2 className="w-3.5 h-3.5" />
                          <span>New Note</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleCopyText(msg.id, msg.text)}
                          className="min-h-[30px] px-2.5 rounded-lg bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                        >
                          {copiedId === msg.id ? (
                            <Check className="w-3.5 h-3.5 text-[var(--folio-accent)]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>

                      {rollbackBarNode}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Follow-up Suggestions */}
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
                    className="min-h-[28px] px-2.5 rounded-lg border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262A35] bg-white sepia:bg-[#FAF5EB] dark:bg-[#1B1E26] hover:border-[var(--folio-accent)]/50 text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>

          {/* Grounded Unified Composer Dock */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendPrompt(promptInput);
            }}
            className="p-3 border-t border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#242730] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#16181F] shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              className="hidden"
              onChange={(e) => void handlePickImageFiles(e)}
            />

            <div className="rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1C1F27] border border-[#D8D8D4] sepia:border-[#D4C7AE] dark:border-[#2D313D] focus-within:border-[var(--folio-accent)] focus-within:ring-2 focus-within:ring-[var(--folio-accent-soft)] transition-all overflow-hidden">
              {/* Pinned Selection & Attached Photos Context Strip inside Composer */}
              {(pinnedSelection?.text.trim() || attachedImages.length > 0 || isProcessingImages) && (
                <div className="px-3 pt-2.5 pb-2 border-b border-[#E5E5E2]/70 sepia:border-[#DFD5C1]/70 dark:border-[#262A35] space-y-2">
                  {pinnedSelection?.text.trim() && (
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-medium text-[var(--folio-accent-fg)] tabular-nums">
                          Selection · {selectionWordCount} words
                        </div>
                        <p className="text-[11.5px] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] line-clamp-1">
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

                  {(attachedImages.length > 0 || isProcessingImages) && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div
                            role="group"
                            aria-label="Image mode"
                            className="flex items-center p-0.5 rounded-lg bg-black/[0.045] sepia:bg-[#E7DEC9] dark:bg-white/[0.06]"
                          >
                            <button
                              type="button"
                              onClick={() => setComposerAction('photoToNote')}
                              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                composerAction === 'photoToNote'
                                  ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#282C38] text-[var(--folio-accent-fg)] shadow-2xs'
                                  : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]'
                              }`}
                            >
                              Photo to note
                            </button>
                            <button
                              type="button"
                              onClick={() => setComposerAction('chat')}
                              className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                                composerAction === 'chat'
                                  ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#282C38] text-[#111111] dark:text-white shadow-2xs'
                                  : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]'
                              }`}
                            >
                              Ask with image
                            </button>
                          </div>
                          <span className="text-[10.5px] font-mono text-[#737373] dark:text-[#9CA3AF] tabular-nums">
                            {attachedImages.length}/{maxImagesPerRequest}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            setAttachedImages([]);
                            setComposerAction('chat');
                          }}
                          className="text-[11px] text-[#737373] hover:text-[#111111] dark:hover:text-white cursor-pointer shrink-0"
                        >
                          Clear
                        </button>
                      </div>

                      {isProcessingImages && (
                        <div className="text-[11px] text-[#737373] dark:text-[#9CA3AF]">
                          Optimizing photo(s)…
                        </div>
                      )}

                      {attachedImages.length > 0 && (
                        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                          {attachedImages.map((img, i) => (
                            <div
                              key={img.id}
                              draggable
                              onDragStart={() => setDraggedImageIdx(i)}
                              onDragOver={(ev) => {
                                ev.preventDefault();
                              }}
                              onDrop={(ev) => {
                                ev.preventDefault();
                                if (draggedImageIdx !== null && draggedImageIdx !== i) {
                                  moveAttachedImage(draggedImageIdx, i);
                                }
                                setDraggedImageIdx(null);
                              }}
                              onDragEnd={() => setDraggedImageIdx(null)}
                              title={`${img.name} — drag to reorder`}
                              className={`group relative w-14 h-14 rounded-lg border shrink-0 overflow-hidden bg-black/5 dark:bg-white/5 cursor-grab active:cursor-grabbing ${
                                draggedImageIdx === i
                                  ? 'opacity-50 border-[var(--folio-accent)]'
                                  : 'border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2D313D]'
                              }`}
                            >
                              <img
                                src={img.dataUrl}
                                alt={`Photo ${i + 1}: ${img.name}`}
                                className="w-full h-full object-cover pointer-events-none"
                              />
                              <span className="absolute top-0.5 left-0.5 px-1 rounded bg-black/75 text-[9.5px] font-mono text-white leading-tight">
                                {i + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeAttachedImage(img.id)}
                                aria-label={`Remove photo ${i + 1}`}
                                className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                              {attachedImages.length > 1 && (
                                <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-black/65 px-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                  <button
                                    type="button"
                                    disabled={i === 0}
                                    onClick={() => moveAttachedImage(i, i - 1)}
                                    aria-label={`Move photo ${i + 1} earlier`}
                                    className="p-0.5 text-white disabled:opacity-30 cursor-pointer"
                                  >
                                    <ChevronLeft className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={i === attachedImages.length - 1}
                                    onClick={() => moveAttachedImage(i, i + 1)}
                                    aria-label={`Move photo ${i + 1} later`}
                                    className="p-0.5 text-white disabled:opacity-30 cursor-pointer"
                                  >
                                    <ChevronRight className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          ))}

                          {attachedImages.length < maxImagesPerRequest && (
                            <button
                              type="button"
                              disabled={isStreaming || isProcessingImages}
                              onClick={() =>
                                openImagePicker(
                                  composerAction === 'photoToNote' ? 'photoToNote' : 'chat'
                                )
                              }
                              aria-label="Add another photo"
                              title={`Add another photo (${attachedImages.length}/${maxImagesPerRequest})`}
                              className="w-14 h-14 rounded-lg border border-dashed border-[#D4D4D0] sepia:border-[#CFC1A7] dark:border-[#343946] hover:border-[var(--folio-accent)] text-[#737373] hover:text-[var(--folio-accent-fg)] flex flex-col items-center justify-center gap-0.5 shrink-0 transition-colors cursor-pointer"
                            >
                              <Plus className="w-4 h-4" />
                              <span className="text-[9.5px] font-medium">Add</span>
                            </button>
                          )}
                        </div>
                      )}

                      {attachedImages.length > 1 && (
                        <div className="text-[10.5px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#9CA3AF]">
                          Drag thumbnails to set transcription order (1 → {attachedImages.length}).
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {isEditMode && editBlockedReason && (
                <div className="px-3 py-1.5 border-b border-amber-500/25 bg-amber-500/[0.08] flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{editBlockedReason}</span>
                </div>
              )}

              {/* Auto-Growing Textarea */}
              <div className="px-3 pt-2.5 pb-1">
                <textarea
                  ref={inputRef}
                  rows={2}
                  value={promptInput}
                  enterKeyHint={!isDesktop ? 'enter' : 'send'}
                  onChange={(e) => {
                    setPromptInput(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(144, Math.max(44, e.target.scrollHeight))}px`;
                  }}
                  onKeyDown={(e) => {
                    const isTouchOrMobile =
                      !isDesktop ||
                      (typeof window !== 'undefined' &&
                        window.matchMedia('(pointer: coarse)').matches);
                    if (isTouchOrMobile || e.nativeEvent.isComposing) {
                      return;
                    }
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      const canSendPhotoOnly =
                        composerAction === 'photoToNote' && attachedImages.length > 0;
                      const blockedByEditLimit = isEditMode && Boolean(editBlockedReason);
                      if (
                        !isStreaming &&
                        !isProcessingImages &&
                        !blockedByEditLimit &&
                        (promptInput.trim() || canSendPhotoOnly)
                      ) {
                        void sendPrompt(promptInput);
                      }
                    }
                  }}
                  placeholder={
                    isEditMode
                      ? editBlockedReason
                        ? editBlockedReason
                        : scope === 'selection' && pinnedSelection?.text.trim()
                          ? 'Describe edits to propose for the selected text…'
                          : activeDocument
                            ? `Describe edits to propose for "${activeDocument.title}"…`
                            : 'Open a note to propose edits…'
                      : composerAction === 'photoToNote' && attachedImages.length > 0
                        ? !isDesktop
                          ? 'Optional note (or tap Send to transcribe photos)…'
                          : 'Optional note (or press Enter to transcribe photos)…'
                        : scope === 'selection' && pinnedSelection?.text.trim()
                          ? 'Ask or edit the selected text…'
                          : scope === 'workspace'
                            ? `Ask across ${activeWorkspace?.name || 'workspace'}…`
                            : activeDocument
                              ? `Ask about "${activeDocument.title}"…`
                              : 'Ask Nabla Assistant…'
                  }
                  aria-label={isEditMode ? 'Describe note edits to propose' : 'Prompt Nabla Assistant'}
                  className="w-full min-h-[44px] max-h-36 bg-transparent text-[13.5px] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#9A9A96] sepia:placeholder:text-[#8A7763] dark:placeholder:text-[#6B7280] resize-none focus:outline-none leading-[1.45]"
                />
              </div>

              {/* Composer Bottom Controls Row */}
              <div className="px-2 pb-2 pt-1 flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1 min-w-0 flex-wrap">
                  {/* Chat / Edit Mode Toggle */}
                  <div
                    role="group"
                    aria-label="Assistant mode"
                    className="flex items-center p-0.5 rounded-lg bg-black/[0.045] sepia:bg-[#E7DEC9] dark:bg-white/[0.06]"
                  >
                    <button
                      type="button"
                      onClick={() => toggleEditMode(false)}
                      title="Chat mode"
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        !isEditMode
                          ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#282C38] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-2xs'
                          : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] hover:text-[#111111] dark:hover:text-white'
                      }`}
                    >
                      Chat
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleEditMode(true)}
                      title={
                        isNoteTooLongForEdit
                          ? 'Note too long for AI edits'
                          : 'Edit mode — propose reviewable diff cards for this note'
                      }
                      className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer inline-flex items-center gap-1 ${
                        isEditMode
                          ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#282C38] text-[var(--folio-accent-fg)] shadow-2xs'
                          : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] hover:text-[#111111] dark:hover:text-white'
                      }`}
                    >
                      <PenLine className="w-3 h-3" />
                      <span>Edit</span>
                    </button>
                  </div>

                  {/* Compact Scope Switcher */}
                  <div
                    role="group"
                    aria-label="Context scope"
                    className="flex items-center p-0.5 rounded-lg bg-black/[0.045] sepia:bg-[#E7DEC9] dark:bg-white/[0.06]"
                  >
                    {(
                      [
                        { id: 'note', label: 'Note' },
                        { id: 'selection', label: 'Sel', disabled: !pinnedSelection?.text.trim() },
                        { id: 'workspace', label: 'All', disabled: isEditMode },
                      ] as Array<{ id: AiContextScope; label: string; disabled?: boolean }>
                    ).map((opt) => {
                      const isActive = scope === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={opt.disabled}
                          title={
                            opt.id === 'note'
                              ? 'Active note context'
                              : opt.id === 'selection'
                                ? 'Pinned selection context'
                                : isEditMode
                                  ? 'AI edits only apply to the current note or selection'
                                  : 'Entire workspace context'
                          }
                          onClick={() => setScope(opt.id)}
                          className={`px-2 py-0.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                            isActive
                              ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#282C38] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-2xs'
                              : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] hover:text-[#111111] dark:hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Depth Toggle (Quick vs Deep) */}
                  <button
                    type="button"
                    onClick={() => setReasoning((r) => (r === 'quick' ? 'deep' : 'quick'))}
                    title={
                      reasoning === 'deep'
                        ? `Deep reasoning (${usage?.actionCosts.deepReasoning ?? 3} credits) — click for Quick`
                        : `Quick response (${usage?.actionCosts.chat ?? 1} credit) — click for Deep`
                    }
                    className={`h-6 px-2 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      reasoning === 'deep'
                        ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                        : 'bg-black/[0.045] sepia:bg-[#E7DEC9] dark:bg-white/[0.06] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    {reasoning === 'deep' ? 'Deep' : 'Quick'}
                  </button>

                  {/* Photo to Note Entry Button */}
                  <button
                    type="button"
                    disabled={isStreaming || isProcessingImages}
                    onClick={() => openImagePicker('photoToNote')}
                    aria-label="Photo to note"
                    title={`Photo to note — transcribe up to ${maxImagesPerRequest} photos (${usage?.actionCosts.vision ?? 5} credits, +${additionalImageCost} per extra photo)`}
                    className={`h-6 px-2 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                      composerAction === 'photoToNote' && attachedImages.length > 0
                        ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                        : 'bg-black/[0.045] sepia:bg-[#E7DEC9] dark:bg-white/[0.06] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] hover:text-[#111111] dark:hover:text-white'
                    }`}
                  >
                    <Camera className="w-3 h-3" />
                    <span>Photo</span>
                  </button>

                  {/* General Image Attachment for Chat */}
                  <button
                    type="button"
                    disabled={isStreaming || isProcessingImages}
                    onClick={() => openImagePicker('chat')}
                    aria-label="Attach image for vision chat"
                    title={`Attach image for chat (${usage?.actionCosts.vision ?? 5} credits, +${additionalImageCost} per extra)`}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 ${
                      composerAction === 'chat' && attachedImages.length > 0
                        ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                        : 'text-[#666666] sepia:text-[#6E5D4B] dark:text-[#9CA3AF] hover:text-[#111111] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10'
                    }`}
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!isStreaming && (
                    <span
                      className="text-[10.5px] font-mono text-[#8A8A85] sepia:text-[#8A7763] dark:text-[#71717A] tabular-nums"
                      title="Estimated credit cost for this message"
                    >
                      {currentEstimatedCost}cr
                    </span>
                  )}

                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={stopGeneration}
                      aria-label="Stop generating"
                      title="Stop generating"
                      className="relative w-9 h-9 rounded-full flex items-center justify-center shrink-0 active:scale-95 transition-transform cursor-pointer group"
                    >
                      {/* Smooth rotating orbital ring around Stop button */}
                      <svg
                        viewBox="0 0 36 36"
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full animate-nabla-stop-orbit pointer-events-none"
                      >
                        <circle
                          cx="18"
                          cy="18"
                          r="16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          className="text-[var(--folio-accent)] opacity-20"
                        />
                        <circle
                          cx="18"
                          cy="18"
                          r="16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeDasharray="34 68"
                          className="text-[var(--folio-accent)]"
                        />
                      </svg>
                      <span className="w-7 h-7 rounded-full bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] flex items-center justify-center shadow-2xs group-hover:scale-95 transition-transform">
                        <Square className="w-2.5 h-2.5 fill-current" />
                      </span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={
                        isProcessingImages ||
                        rateLimitRemainingSec > 0 ||
                        (isEditMode && Boolean(editBlockedReason)) ||
                        (!promptInput.trim() &&
                          !(composerAction === 'photoToNote' && attachedImages.length > 0))
                      }
                      aria-label={
                        isEditMode
                          ? 'Propose note edits'
                          : composerAction === 'photoToNote' && attachedImages.length > 0
                            ? 'Transcribe photo to note'
                            : 'Send prompt'
                      }
                      title={
                        isEditMode
                          ? editBlockedReason || 'Propose edits (Enter)'
                          : composerAction === 'photoToNote' && attachedImages.length > 0
                            ? 'Transcribe photo to note (Enter)'
                            : 'Send (Enter)'
                      }
                      className="w-9 h-9 rounded-full bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-35 disabled:pointer-events-none text-white flex items-center justify-center shrink-0 active:scale-95 transition-all cursor-pointer"
                    >
                      <ArrowUp className="w-4 h-4 stroke-[2.5]" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </form>
        </>
      )}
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
          title="Open Nabla Assistant"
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Collapse right assistant pane"
            title="Collapse Assistant"
            className="absolute -left-7 top-1/2 -translate-y-1/2 z-30 w-7 h-14 rounded-l-xl border border-r-0 border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-white/95 sepia:bg-[#FAF5EB]/95 dark:bg-[#1E2129]/95 backdrop-blur-md shadow-sm flex items-center justify-center text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[var(--folio-accent-fg)] active:scale-95 transition-all cursor-pointer"
          >
            <ChevronRight className="w-4 h-4 stroke-[2.3]" />
          </button>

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

      <ContextMenu
        isOpen={Boolean(chatMenuState)}
        anchorEl={chatMenuState?.anchorEl}
        placement="bottom-end"
        items={chatMenuItems}
        onClose={() => setChatMenuState(null)}
        ariaLabel="Conversation actions"
      />
    </>
  );
};
