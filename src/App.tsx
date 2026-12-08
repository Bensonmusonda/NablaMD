import React, { useEffect, useMemo, useRef, useState } from 'react';
import '@fontsource/roboto/latin-400.css';
import '@fontsource/roboto/latin-400-italic.css';
import '@fontsource/roboto/latin-500.css';
import '@fontsource/roboto/latin-700.css';
import {
  ArrowLeft,
  Bold,
  Bookmark,
  BookOpen,
  Check,
  Code,
  Code2,
  Copy,
  Download,
  Eye,
  FileCode2,
  FilePlus,
  Heading,
  Highlighter,
  History,
  ImagePlus,
  Italic,
  Maximize2,
  Minimize2,
  MoreVertical,
  PanelLeft,
  Plus,
  Printer,
  Quote,
  Redo2,
  RefreshCw,
  Sigma,
  SlidersHorizontal,
  SquareCheck,
  Table2,
  TextSelect,
  Trash2,
  Undo2,
  WifiOff,
} from 'lucide-react';
import { dedupeTags, extractAllTags } from '../shared/tags';
import { AiAssistantPane } from './components/AiAssistantPane';
import { ContextMenu, ContextMenuItem } from './components/ContextMenu';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  EditorSelectionSnapshot,
  LiveMarkdownEditor,
  LiveMarkdownEditorHandle,
} from './components/LiveMarkdownEditor';
import { NablaBrandLockup } from './components/NablaBrand';
import { ProFeaturePrompt } from './components/ProFeaturePrompt';
import { SettingsModal } from './components/SettingsModal';
import { SharedNotePage } from './components/SharedNotePage';
import { ShareNoteModal } from './components/ShareNoteModal';
import { VersionHistoryModal } from './components/VersionHistoryModal';
import { WorkspaceDrawer } from './components/WorkspaceDrawer';
import { FolioProvider, useFolio } from './context/FolioContext';
import { useAutoVersionSnapshot } from './hooks/useAutoVersionSnapshot';
import { usePlan } from './hooks/usePlan';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useVisualViewportKeyboard } from './hooks/useVisualViewportKeyboard';
import {
  applyEditToText,
  NOTE_CHANGED_ERROR_MESSAGE,
  validateEditResult,
  type AiNoteEdit,
  type TextRange,
} from './lib/aiEdits';
import { downloadLatexFile } from './lib/latexExport';
import { downloadMarkdownFile } from './lib/localDirectory';
import { createNoteVersionSnapshot, VersionApiError } from './lib/noteVersions';
import { extractShareTokenFromPath, isShareRoutePath } from './lib/publicShare';
import { EditorMode } from './types/folio';

const QUICK_SNIPPETS: Array<{
  id: string;
  title: string;
  prefix: string;
  suffix?: string;
  placeholder?: string;
  renderContent: () => React.ReactNode;
}> = [
  {
    id: 'heading',
    title: 'Heading',
    prefix: '## ',
    placeholder: 'Heading',
    renderContent: () => <Heading className="w-[17px] h-[17px] stroke-[2.4]" />,
  },
  {
    id: 'bold',
    title: 'Bold',
    prefix: '**',
    suffix: '**',
    placeholder: 'bold',
    renderContent: () => <Bold className="w-[16px] h-[16px] stroke-[2.6]" />,
  },
  {
    id: 'italic',
    title: 'Italic',
    prefix: '*',
    suffix: '*',
    placeholder: 'italic',
    renderContent: () => <Italic className="w-[16px] h-[16px] stroke-[2.4]" />,
  },
  {
    id: 'code',
    title: 'Inline code',
    prefix: '`',
    suffix: '`',
    placeholder: 'code',
    renderContent: () => <Code className="w-[17px] h-[17px] stroke-[2.4]" />,
  },
  {
    id: 'task',
    title: 'Task checkbox',
    prefix: '- [ ] ',
    placeholder: 'Task',
    renderContent: () => <SquareCheck className="w-[16px] h-[16px] stroke-[2.35]" />,
  },
  {
    id: 'quote',
    title: 'Quote or callout',
    prefix: '> ',
    placeholder: 'Quote',
    renderContent: () => <Quote className="w-[16px] h-[16px] stroke-[2.35]" />,
  },
  {
    id: 'wikilink',
    title: 'Wiki-link',
    prefix: '[[',
    suffix: ']]',
    placeholder: 'Note Title',
    renderContent: () => (
      <span className="inline-block font-sans font-bold text-[13px] tracking-[0.1em] scale-x-110 leading-none">
        [[ ]]
      </span>
    ),
  },
  {
    id: 'highlight',
    title: 'Highlight',
    prefix: '==',
    suffix: '==',
    placeholder: 'highlight',
    renderContent: () => <Highlighter className="w-[16px] h-[16px] stroke-[2.35]" />,
  },
  {
    id: 'image',
    title: 'Insert image',
    prefix: '',
    renderContent: () => <ImagePlus className="w-[16px] h-[16px] stroke-[2.35]" />,
  },
  {
    id: 'table',
    title: 'Insert table',
    prefix: '| Column 1 | Column 2 |',
    renderContent: () => <Table2 className="w-[16px] h-[16px] stroke-[2.35]" />,
  },
  {
    id: 'math',
    title: 'Insert math (block on empty line, inline in text)',
    prefix: '$',
    suffix: '$',
    placeholder: '',
    renderContent: () => <Sigma className="w-[16px] h-[16px] stroke-[2.4]" />,
  },
];

const MODE_LABELS: Record<EditorMode, string> = {
  live: 'Live',
  raw: 'Raw',
  read: 'Read',
};

function FolioWorkspaceShell() {
  const {
    user,
    syncStatus,
    isRemoteSyncing,
    toastMessage,
    activeWorkspace,
    documents,
    activeDocument,
    plugins,
    proseFont,
    editorMode,
    showNoteMeta,
    setEditorMode,
    setShowNoteMeta,
    selectDocument,
    updateDocumentContent,
    flushDocumentNow,
    applyRestoredDocumentContent,
    canUndo,
    canRedo,
    undo,
    redo,
    canGoBack,
    goBack,
    canSync,
    syncActiveDocument,
    renameDocument,
    deleteDocument,
    openWikiLink,
    createDocument,
    showToast,
  } = useFolio();

  const [drawerOpen, setDrawerOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'appearance' | 'plugins' | 'sync'>(
    'appearance'
  );
  const [settingsDirectDetail, setSettingsDirectDetail] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [autoSnapshotResetTick, setAutoSnapshotResetTick] = useState(0);
  const [focusMode, setFocusMode] = useState(false);
  const [aiPaneOpen, setAiPaneOpen] = useState(false);
  const [pinnedAiSelection, setPinnedAiSelection] = useState<EditorSelectionSnapshot | null>(null);
  const [modeMenuAnchor, setModeMenuAnchor] = useState<HTMLElement | null>(null);
  const [docMenuAnchor, setDocMenuAnchor] = useState<HTMLElement | null>(null);
  const [proPromptFeature, setProPromptFeature] = useState<string | null>(null);
  const { isOnline } = usePWAInstall();
  const { canUse, getLimit, sharesEnabled } = usePlan();
  const { isKeyboardOpen, shellStyle } = useVisualViewportKeyboard();

  const handleOpenShare = React.useCallback(() => {
    if (!activeDocument || !sharesEnabled) return;
    if (getLimit('shareLinks') <= 0) {
      setProPromptFeature('Public Share Links');
      return;
    }
    setShareModalOpen(true);
  }, [activeDocument, getLimit, sharesEnabled]);

  const availableTags = React.useMemo(() => {
    const activeId = activeDocument?.id;
    const collected: string[] = [];
    for (const doc of documents) {
      if (doc.id === activeId) continue;
      for (const tag of extractAllTags(doc.content)) {
        collected.push(tag);
      }
    }
    return dedupeTags(collected);
  }, [activeDocument?.id, documents]);

  const editorRef = useRef<LiveMarkdownEditorHandle | null>(null);
  const activeDocRef = useRef(activeDocument);
  activeDocRef.current = activeDocument;
  const editorModeRef = useRef(editorMode);
  editorModeRef.current = editorMode;

  const { captureAutoSnapshotNow } = useAutoVersionSnapshot({
    enabled: Boolean(user?.emailVerified && isOnline),
    docId: activeDocument?.id,
    content: activeDocument?.content,
    flushDocumentNow,
    baselineResetTick: autoSnapshotResetTick,
  });

  const handleApplyAiEdit = React.useCallback(
    (
      targetDocId: string,
      edit: AiNoteEdit,
      allowedRange?: TextRange
    ):
      | { ok: true; nextAllowedRange?: TextRange; beforeContent: string; afterContent: string }
      | { ok: false; message: string } => {
      const currentDoc = activeDocRef.current;
      if (!currentDoc || currentDoc.id !== targetDocId) {
        return { ok: false, message: NOTE_CHANGED_ERROR_MESSAGE };
      }
      if (editorModeRef.current === 'read') {
        return { ok: false, message: 'Switch out of Read mode to apply edits' };
      }

      const beforeContent = currentDoc.content;
      const result = applyEditToText(beforeContent, edit, allowedRange);
      if (!result.ok) {
        return { ok: false, message: result.message };
      }

      const structural = validateEditResult(beforeContent, edit, result, allowedRange);
      if (!structural.ok) {
        return { ok: false, message: structural.reason };
      }

      const applied =
        editorRef.current?.replaceSelection(result.replacement, {
          docId: currentDoc.id,
          text: result.expectedText,
          mode: editorModeRef.current,
          rawRange: { start: result.spliceStart, end: result.spliceEnd },
        }) ?? false;

      if (!applied) {
        return { ok: false, message: NOTE_CHANGED_ERROR_MESSAGE };
      }

      return {
        ok: true,
        nextAllowedRange: result.nextAllowedRange,
        beforeContent,
        afterContent: result.content,
      };
    },
    []
  );

  const handleQuickSaveVersion = React.useCallback(async () => {
    if (!activeDocument) return;
    if (!user?.emailVerified) {
      setVersionHistoryOpen(true);
      return;
    }
    if (!isOnline) {
      showToast('Go online to save a version');
      return;
    }
    try {
      await flushDocumentNow(activeDocument.id);
      const res = await createNoteVersionSnapshot(activeDocument.id, 'manual');
      if (res.skipped) {
        showToast('No changes since the latest version');
      } else {
        showToast('Version saved');
      }
    } catch (err) {
      if (err instanceof VersionApiError && err.isCapReached) {
        setVersionHistoryOpen(true);
        showToast(err.message);
      } else {
        showToast(err instanceof Error ? err.message : 'Unable to save version');
      }
    }
  }, [activeDocument, flushDocumentNow, isOnline, showToast, user]);

  const handleExportLatex = React.useCallback(() => {
    if (!activeDocument) return;
    if (!canUse('texExport')) {
      setProPromptFeature('LaTeX (.tex) Export');
      return;
    }
    downloadLatexFile(activeDocument.title, activeDocument.content);
    showToast('Exported .tex file');
  }, [activeDocument, canUse, showToast]);

  const handleExportPdf = React.useCallback(() => {
    if (!activeDocument) return;
    if (!canUse('pdfExport')) {
      setProPromptFeature('PDF Export');
      return;
    }
    const previousTitle = document.title;
    const previousMode = editorMode;
    document.title = activeDocument.title.trim() || 'Untitled Note';

    let restored = false;
    const restoreAfterPrint = () => {
      if (restored) return;
      restored = true;
      document.title = previousTitle;
      if (previousMode !== 'read') {
        setEditorMode(previousMode);
      }
    };

    window.addEventListener('afterprint', restoreAfterPrint, { once: true });

    if (previousMode !== 'read') {
      setEditorMode('read');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          window.print();
        });
      });
    } else {
      requestAnimationFrame(() => {
        window.print();
      });
    }
  }, [activeDocument, canUse, editorMode, setEditorMode]);

  const openAiPaneWithCurrentSelection = () => {
    const snap = editorRef.current?.getSelectionSnapshot();
    if (snap && snap.text.trim()) {
      setPinnedAiSelection(snap);
    }
    setAiPaneOpen(true);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && focusMode) {
        setFocusMode(false);
        return;
      }

      if (settingsOpen || versionHistoryOpen || shareModalOpen || !activeDocument) return;
      const target = e.target as HTMLElement | null;
      const tagName = target?.tagName?.toLowerCase();
      if (tagName === 'input' || tagName === 'textarea' || tagName === 'math-field' || target?.closest('math-field')) {
        return;
      }

      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        editorRef.current?.selectAll();
        return;
      }

      if (editorMode === 'read') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeDocument, editorMode, focusMode, redo, settingsOpen, shareModalOpen, undo, versionHistoryOpen]);

  const openSettings = (
    section: 'appearance' | 'plugins' | 'sync' = 'appearance',
    directDetail = false
  ) => {
    setSettingsSection(section);
    setSettingsDirectDetail(directDetail);
    setSettingsOpen(true);
  };

  const editorModeMenuItems: ContextMenuItem[] = useMemo(
    () => [
      {
        id: 'mode-live',
        label: 'Live Inline',
        icon: <Eye className="w-3.5 h-3.5" />,
        active: editorMode === 'live',
        onSelect: () => setEditorMode('live'),
      },
      {
        id: 'mode-raw',
        label: 'Raw Markdown',
        icon: <Code2 className="w-3.5 h-3.5" />,
        active: editorMode === 'raw',
        onSelect: () => setEditorMode('raw'),
      },
      {
        id: 'mode-read',
        label: 'Clean Read',
        icon: <BookOpen className="w-3.5 h-3.5" />,
        active: editorMode === 'read',
        onSelect: () => setEditorMode('read'),
      },
    ],
    [editorMode, setEditorMode]
  );

  const docMenuItems: ContextMenuItem[] = useMemo(() => {
    const items: ContextMenuItem[] = [];

    if (activeDocument) {
      items.push(
        {
          id: 'select-all',
          label: 'Select All',
          icon: <TextSelect className="w-3.5 h-3.5" />,
          onSelect: () => {
            editorRef.current?.selectAll();
          },
        },
        {
          id: 'copy-markdown',
          label: 'Copy Markdown',
          icon: <Copy className="w-3.5 h-3.5" />,
          onSelect: () => {
            void navigator.clipboard?.writeText(activeDocument.content);
            showToast('Markdown copied');
          },
        },
        {
          id: 'export-markdown',
          label: 'Export Markdown (.md)',
          icon: <Download className="w-3.5 h-3.5" />,
          onSelect: () => {
            downloadMarkdownFile(activeDocument.title, activeDocument.content);
          },
        },
        {
          id: 'export-latex',
          label: 'Export LaTeX (.tex)',
          icon: <FileCode2 className="w-3.5 h-3.5" />,
          onSelect: handleExportLatex,
        },
        {
          id: 'export-pdf',
          label: 'Export PDF',
          icon: <Printer className="w-3.5 h-3.5" />,
          onSelect: handleExportPdf,
        },
        {
          id: 'save-version',
          label: 'Save Version',
          icon: <Bookmark className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: () => {
            void handleQuickSaveVersion();
          },
        },
        {
          id: 'version-history',
          label: 'Version History',
          icon: <History className="w-3.5 h-3.5" />,
          onSelect: () => {
            setVersionHistoryOpen(true);
          },
        }
      );
      if (editorMode !== 'read') {
        items.push(
          {
            id: 'insert-image',
            label: 'Insert Image',
            icon: <ImagePlus className="w-3.5 h-3.5" />,
            separatorBefore: true,
            onSelect: () => {
              editorRef.current?.insertImage();
            },
          },
          {
            id: 'insert-table',
            label: 'Insert Table',
            icon: <Table2 className="w-3.5 h-3.5" />,
            onSelect: () => {
              editorRef.current?.insertTable();
            },
          },
          {
            id: 'insert-math',
            label: 'Insert Math Block',
            icon: <Sigma className="w-3.5 h-3.5" />,
            onSelect: () => {
              editorRef.current?.insertMathBlock();
            },
          }
        );
        if (!activeDocument.content.startsWith('---\n')) {
          items.push({
            id: 'add-properties',
            label: 'Add Properties',
            icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
            onSelect: () => {
              editorRef.current?.insertProperties();
            },
          });
        }
      }
    }

    items.push({
      id: 'new-note',
      label: 'New Note',
      icon: <FilePlus className="w-3.5 h-3.5" />,
      separatorBefore: Boolean(activeDocument),
      onSelect: () => {
        void createDocument('Untitled Note');
      },
    });

    if (activeDocument) {
      items.push({
        id: 'delete-note',
        label: 'Delete Note',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        destructive: true,
        separatorBefore: true,
        onSelect: () => {
          void deleteDocument(activeDocument.id);
        },
      });
    }

    return items;
  }, [
    activeDocument,
    createDocument,
    deleteDocument,
    editorMode,
    handleExportLatex,
    handleExportPdf,
    handleQuickSaveVersion,
    showToast,
  ]);

  return (
    <div
      style={shellStyle}
      className="nabla-app-shell h-full w-full flex overflow-hidden bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]"
    >
      {/* Left Directory Sidebar / Mobile Slide-Over Drawer */}
      <WorkspaceDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        focusMode={focusMode}
        onOpenSettings={openSettings}
      />

      {/* Primary Writing Pane */}
      <div className="nabla-primary-pane flex-1 min-w-0 flex flex-col h-full relative">
        {/* Compact Minimalist Top Bar (48px) */}
        {!focusMode && (
          <header className="print:hidden h-12 shrink-0 px-2 sm:px-4 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] flex items-center justify-between gap-2">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={() => setDrawerOpen((v) => !v)}
                aria-label={drawerOpen ? 'Hide workspace sidebar' : 'Open workspace sidebar'}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer shrink-0"
              >
                <PanelLeft className="w-[18px] h-[18px] lg:w-4 lg:h-4" />
              </button>
              <NablaBrandLockup />
              {activeWorkspace && (
                <span className="hidden sm:inline text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] truncate ml-1.5">
                  / {activeWorkspace.name}
                </span>
              )}
            </div>

            {/* Center Operations: Undo, Sync, Redo */}
            <div className="flex items-center justify-center gap-0.5 sm:gap-1 shrink-0">
              <button
                type="button"
                disabled={!canUndo || editorMode === 'read'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={undo}
                aria-label="Undo"
                title="Undo (⌘Z)"
                className="min-w-[38px] min-h-[38px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/10 active:scale-95 disabled:opacity-35 disabled:pointer-events-none transition-all cursor-pointer"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!canSync && !isRemoteSyncing}
                aria-busy={syncStatus === 'syncing' || isRemoteSyncing}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (syncStatus !== 'syncing' && canSync) {
                    void syncActiveDocument();
                  }
                }}
                aria-label="Sync note"
                title={
                  !user
                    ? 'Sign in to sync'
                    : isRemoteSyncing
                      ? 'Syncing remote update…'
                      : syncStatus === 'syncing'
                        ? 'Syncing…'
                        : syncStatus === 'error'
                          ? 'Retry sync'
                          : canSync
                            ? 'Sync changes now'
                            : 'Note is synced'
                }
                className={`min-w-[38px] min-h-[38px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl active:scale-95 transition-all cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                  syncStatus === 'error'
                    ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'
                    : canSync || isRemoteSyncing
                      ? 'text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)]'
                      : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]'
                }`}
              >
                <RefreshCw
                  className={`w-4 h-4 ${
                    syncStatus === 'syncing' || isRemoteSyncing ? 'animate-spin' : ''
                  }`}
                />
              </button>
              <button
                type="button"
                disabled={!canRedo || editorMode === 'read'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={redo}
                aria-label="Redo"
                title="Redo (⇧⌘Z)"
                className="min-w-[38px] min-h-[38px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/10 active:scale-95 disabled:opacity-35 disabled:pointer-events-none transition-all cursor-pointer"
              >
                <Redo2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setFocusMode(true)}
                aria-label="Enter distraction-free focus mode"
                title="Focus mode"
                className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:px-3 sm:min-h-[36px] flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-4 h-4" />
                <span className="hidden sm:inline">Focus</span>
              </button>
              <button
                type="button"
                onClick={(e) =>
                  setDocMenuAnchor((prev) => (prev ? null : e.currentTarget))
                }
                aria-label="Document options"
                title="Document options"
                aria-haspopup="menu"
                aria-expanded={Boolean(docMenuAnchor)}
                className="min-w-[40px] min-h-[40px] sm:min-w-[36px] sm:min-h-[36px] flex items-center justify-center rounded-xl text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
              >
                <MoreVertical className="w-4 h-4" />
              </button>
              <ContextMenu
                isOpen={Boolean(docMenuAnchor)}
                anchorEl={docMenuAnchor}
                placement="bottom-end"
                items={docMenuItems}
                onClose={() => setDocMenuAnchor(null)}
                ariaLabel="Document options"
              />
            </div>
          </header>
        )}

        {/* Focus Mode Floating Exit Trigger */}
        {focusMode && (
          <div className="print:hidden absolute top-3 right-3 z-30">
            <button
              type="button"
              onClick={() => setFocusMode(false)}
              className="min-h-[40px] px-3 rounded-xl text-xs font-medium bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white active:scale-95 flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" />
              <span>Exit Focus</span>
            </button>
          </div>
        )}

        {/* Offline Status Notice */}
        {!focusMode && !isOnline && (
          <div
            role="status"
            aria-live="polite"
            className="print:hidden shrink-0 px-4 py-2 bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#16181D] text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] flex items-center justify-center gap-2"
          >
            <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>Offline — changes are saved locally and will sync when back online.</span>
          </div>
        )}

        {/* Scrollable Writing Canvas */}
        <main className="nabla-print-canvas flex-1 overflow-y-auto relative flex flex-col">
          {activeDocument ? (
            <LiveMarkdownEditor
              ref={editorRef}
              document={activeDocument}
              plugins={plugins}
              proseFont={proseFont}
              editorMode={editorMode}
              syncStatus={syncStatus}
              isCloudSignedIn={Boolean(user)}
              showNoteMeta={showNoteMeta}
              showShareButton={Boolean(user?.emailVerified && sharesEnabled)}
              onOpenShare={handleOpenShare}
              onToggleNoteMeta={() => setShowNoteMeta(!showNoteMeta)}
              onChangeContent={updateDocumentContent}
              onRenameTitle={(id, title) => void renameDocument(id, title)}
              onWikiLinkClick={(target) => void openWikiLink(target)}
              availableTags={availableTags}
              onShowToast={showToast}
              onAskAiSelection={(snapshot) => {
                setPinnedAiSelection(snapshot);
                setAiPaneOpen(true);
              }}
            />
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
              <p className="text-sm text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] max-w-xs">
                No note is currently open in this workspace.
              </p>
              <button
                type="button"
                onClick={() => void createDocument('Untitled Note')}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] active:scale-[0.98] text-white text-sm font-medium inline-flex items-center gap-2 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Note</span>
              </button>
            </div>
          )}
        </main>

        {/* Floating Action Stack: Back Button (when navigated via link) above Editor Mode Picker */}
        {!focusMode && activeDocument && (
          <div
            className={`print:hidden absolute right-4 z-30 flex flex-col items-center gap-2 ${
              editorMode !== 'read'
                ? isKeyboardOpen
                  ? 'bottom-14'
                  : 'bottom-[calc(3.5rem+env(safe-area-inset-bottom))] sm:bottom-14'
                : 'bottom-[max(1.25rem,env(safe-area-inset-bottom))]'
            }`}
          >
            {canGoBack && (
              <button
                type="button"
                onClick={goBack}
                aria-label="Back to previous note"
                title="Back to previous note"
                className="w-10 h-10 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] shadow-md hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#262932] hover:text-[#111111] dark:hover:text-white active:scale-95 flex items-center justify-center transition-all cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4 stroke-[2.2]" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) =>
                setModeMenuAnchor((prev) => (prev ? null : e.currentTarget))
              }
              aria-label={`Editor mode: ${MODE_LABELS[editorMode]}`}
              title={`Editor mode: ${MODE_LABELS[editorMode]}`}
              aria-haspopup="menu"
              aria-expanded={Boolean(modeMenuAnchor)}
              className="w-10 h-10 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] shadow-md hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#262932] hover:text-[#111111] dark:hover:text-white active:scale-95 flex items-center justify-center transition-all cursor-pointer"
            >
              {editorMode === 'live' && <Eye className="w-4 h-4" />}
              {editorMode === 'raw' && <Code2 className="w-4 h-4" />}
              {editorMode === 'read' && <BookOpen className="w-4 h-4" />}
            </button>

            <ContextMenu
              isOpen={Boolean(modeMenuAnchor)}
              anchorEl={modeMenuAnchor}
              placement="top-end"
              items={editorModeMenuItems.map((it) => ({
                ...it,
                icon: it.active ? (
                  <Check className="w-3.5 h-3.5 text-[var(--folio-accent)]" />
                ) : (
                  it.icon
                ),
              }))}
              onClose={() => setModeMenuAnchor(null)}
              ariaLabel="Editor mode options"
            />
          </div>
        )}

        {/* Compact Bottom Formatting Strip */}
        {!focusMode && editorMode !== 'read' && (
          <footer
            className={`print:hidden min-h-11 shrink-0 border-t border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] px-2 sm:px-4 pt-0.5 flex items-center ${
              isKeyboardOpen ? 'pb-1' : 'pb-[max(0.125rem,env(safe-area-inset-bottom))]'
            }`}
          >
            <div className="flex-1 min-w-0 flex items-center justify-start sm:justify-center gap-1 overflow-x-auto no-scrollbar">
              {QUICK_SNIPPETS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.title}
                  aria-label={item.title}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (item.id === 'image') {
                      editorRef.current?.insertImage();
                    } else if (item.id === 'table') {
                      editorRef.current?.insertTable();
                    } else if (item.id === 'math') {
                      editorRef.current?.insertSmartMath();
                    } else {
                      editorRef.current?.insertSnippet(item.prefix, item.suffix, item.placeholder);
                    }
                  }}
                  className="min-w-[42px] min-h-[38px] px-2.5 rounded-lg text-[#262626] sepia:text-[#4E3F30] dark:text-[#E4E4E7] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/5 sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/10 active:scale-95 flex items-center justify-center transition-all cursor-pointer shrink-0 whitespace-nowrap font-semibold"
                >
                  {item.renderContent()}
                </button>
              ))}
            </div>
          </footer>
        )}
      </div>

      {/* Collapsible Right AI Assistant Side Pane + Leaking Left-Arrow Trigger */}
      <AiAssistantPane
        isOpen={aiPaneOpen}
        onOpen={openAiPaneWithCurrentSelection}
        onClose={() => setAiPaneOpen(false)}
        focusMode={focusMode}
        pinnedSelection={pinnedAiSelection}
        onClearPinnedSelection={() => setPinnedAiSelection(null)}
        onInsertIntoNote={(md) => {
          if (!activeDocument) return;
          editorRef.current?.insertMarkdown(md);
          showToast('Inserted into note');
        }}
        onReplaceSelectionInNote={async (md, snap) => {
          if (!activeDocument) return false;
          if (user?.emailVerified && isOnline) {
            try {
              await flushDocumentNow(activeDocument.id);
              await createNoteVersionSnapshot(activeDocument.id, 'ai-replace-selection');
            } catch {
              // Best-effort pre-AI snapshot; never block applying the edit
            }
          }
          const ok = editorRef.current?.replaceSelection(md, snap) ?? false;
          if (ok) showToast('Selection replaced');
          return ok;
        }}
        onReplaceEntireNote={async (md) => {
          if (!activeDocument) return;
          if (user?.emailVerified && isOnline) {
            try {
              await flushDocumentNow(activeDocument.id);
              await createNoteVersionSnapshot(activeDocument.id, 'ai-replace-note');
            } catch {
              // Best-effort pre-AI snapshot; never block applying the edit
            }
          }
          updateDocumentContent(activeDocument.id, md);
          showToast('Applied to note');
        }}
        onPrependProperties={(fm) => {
          if (!activeDocument) return;
          const current = activeDocument.content;
          if (current.startsWith('---\n')) {
            const endIdx = current.indexOf('\n---', 4);
            if (endIdx !== -1) {
              const after = current.slice(endIdx + 4).replace(/^\n+/, '');
              updateDocumentContent(
                activeDocument.id,
                after ? `${fm}\n\n${after}` : `${fm}\n`
              );
              showToast('Properties updated');
              return;
            }
          }
          const next = current.trim() ? `${fm}\n\n${current}` : `${fm}\n`;
          updateDocumentContent(activeDocument.id, next);
          showToast('Properties added');
        }}
        onRollbackDocumentContent={(docId, previousContent) => {
          if (activeDocument?.id !== docId) {
            selectDocument(docId);
          }
          updateDocumentContent(docId, previousContent);
          showToast('Rolled back assistant change');
        }}
        onSnapshotBeforeAiEdit={captureAutoSnapshotNow}
        onApplyAiEdit={handleApplyAiEdit}
      />

      {/* Unified Settings Modal */}
      <SettingsModal
        key={`${settingsSection}-${settingsDirectDetail ? 'detail' : 'index'}`}
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initialSection={settingsSection}
        initialMobileDetail={settingsDirectDetail}
        onExportLatex={handleExportLatex}
        onExportPdf={() => {
          if (!canUse('pdfExport')) {
            setProPromptFeature('PDF Export');
            return;
          }
          setSettingsOpen(false);
          requestAnimationFrame(() => {
            handleExportPdf();
          });
        }}
      />

      {/* Version History Modal */}
      <VersionHistoryModal
        isOpen={versionHistoryOpen}
        onClose={() => setVersionHistoryOpen(false)}
        docId={activeDocument?.id ?? null}
        docTitle={activeDocument?.title ?? 'Untitled Note'}
        isSignedInVerified={Boolean(user?.emailVerified)}
        onFlushBeforeSnapshot={flushDocumentNow}
        onRestoredContent={(docId, content) => {
          setAutoSnapshotResetTick((t) => t + 1);
          applyRestoredDocumentContent(docId, content);
        }}
        onShowToast={showToast}
      />

      {/* Public Share Links Modal (Pro only; hidden when SHARES_ENABLED is off) */}
      <ShareNoteModal
        isOpen={shareModalOpen}
        onClose={() => setShareModalOpen(false)}
        docId={activeDocument?.id ?? null}
        docTitle={activeDocument?.title ?? 'Untitled Note'}
        onFlushBeforeShare={flushDocumentNow}
        onShowToast={showToast}
        onRequirePro={() => setProPromptFeature('Public Share Links')}
      />

      {/* Pro Feature Prompt (shown only when a gated action is attempted) */}
      <ProFeaturePrompt
        isOpen={Boolean(proPromptFeature)}
        featureName={proPromptFeature ?? undefined}
        onClose={() => setProPromptFeature(null)}
      />

      {/* Quiet Toast Feedback */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="print:hidden fixed bottom-[calc(3.5rem+var(--nabla-keyboard-offset,0px))] left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] text-xs font-medium shadow-lg whitespace-nowrap"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}

export default function App() {
  if (typeof window !== 'undefined' && isShareRoutePath(window.location.pathname)) {
    return (
      <ErrorBoundary>
        <SharedNotePage token={extractShareTokenFromPath(window.location.pathname)} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <FolioProvider>
        <FolioWorkspaceShell />
      </FolioProvider>
    </ErrorBoundary>
  );
}
