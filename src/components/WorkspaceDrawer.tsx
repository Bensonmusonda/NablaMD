import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Cloud,
  CornerLeftUp,
  Download,
  FilePlus,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LogIn,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useLongPressContextMenu } from '../hooks/useLongPressContextMenu';
import { Folder, MarkdownDocument, Workspace } from '../types/folio';
import { useFolio } from '../context/FolioContext';
import {
  downloadMarkdownFile,
  parseFileListDirectory,
  pickLocalDirectoryNative,
  supportsDirectoryPicker,
} from '../lib/localDirectory';
import {
  compareNamesNatural,
  sortDocumentsAlphabetically,
  sortFoldersAlphabetically,
} from '../lib/workspaceSort';
import { ContextMenu, ContextMenuItem } from './ContextMenu';
import { PWAInstallButton } from './PWAInstallButton';

interface WorkspaceDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  focusMode: boolean;
  onOpenSettings: (
    section?: 'appearance' | 'plugins' | 'sync',
    directDetail?: boolean
  ) => void;
}

type DragPayload = {
  kind: 'doc' | 'folder';
  id: string;
  parentId: string;
};

type MoveTarget = {
  kind: 'doc' | 'folder';
  id: string;
  title: string;
  currentParentId: string;
};

const DRAWER_WIDTH_STORAGE_KEY = 'folio_drawer_width';
const DEFAULT_DRAWER_WIDTH = 276;
const MIN_DRAWER_WIDTH = 220;
const MAX_DRAWER_WIDTH = 480;

function loadStoredDrawerWidth(): number {
  try {
    const raw = Number(localStorage.getItem(DRAWER_WIDTH_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_DRAWER_WIDTH && raw <= MAX_DRAWER_WIDTH) {
      return raw;
    }
  } catch {
    // Ignore storage restrictions
  }
  return DEFAULT_DRAWER_WIDTH;
}

export const WorkspaceDrawer: React.FC<WorkspaceDrawerProps> = ({
  isOpen,
  onClose,
  focusMode,
  onOpenSettings,
}) => {
  const {
    user,
    workspaces,
    folders,
    documents,
    activeWorkspaceId,
    activeDocumentId,
    activeWorkspace,
    syncStatus,
    selectWorkspace,
    selectDocument,
    signInWithGoogle,
    signOutUser,
    createWorkspace,
    renameWorkspace,
    deleteWorkspace,
    createFolder,
    renameFolder,
    moveFolder,
    deleteFolder,
    createDocument,
    renameDocument,
    moveDocument,
    deleteDocument,
    importDirectoryBundle,
    showToast,
  } = useFolio();

  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [wsDropdownOpen, setWsDropdownOpen] = useState(false);

  const [drawerWidth, setDrawerWidth] = useState<number>(() => loadStoredDrawerWidth());
  const [isResizingDrawer, setIsResizingDrawer] = useState(false);

  const [creatingType, setCreatingType] = useState<'workspace' | 'folder' | 'doc' | null>(null);
  const [creatingParentFolderId, setCreatingParentFolderId] = useState('');
  const [newItemName, setNewItemName] = useState('');

  const [renamingTarget, setRenamingTarget] = useState<{
    kind: 'folder' | 'doc' | 'workspace';
    id: string;
    value: string;
  } | null>(null);

  const [menuState, setMenuState] = useState<
    | {
        kind: 'folder' | 'doc';
        item: Folder | MarkdownDocument;
        anchorEl?: HTMLElement;
        position?: { x: number; y: number };
      }
    | {
        kind: 'workspace';
        item: Workspace;
        anchorEl?: HTMLElement;
        position?: { x: number; y: number };
      }
    | {
        kind: 'tree-root';
        position: { x: number; y: number };
      }
    | null
  >(null);

  const [moveTarget, setMoveTarget] = useState<MoveTarget | null>(null);

  const [dragItem, setDragItem] = useState<DragPayload | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);
  const dragExpandTimerRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const wsFolders = useMemo(
    () => sortFoldersAlphabetically(folders.filter((f) => f.workspaceId === activeWorkspaceId)),
    [activeWorkspaceId, folders]
  );

  const wsDocs = useMemo(
    () => sortDocumentsAlphabetically(documents.filter((d) => d.workspaceId === activeWorkspaceId)),
    [activeWorkspaceId, documents]
  );

  const filteredDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return null;
    return wsDocs.filter(
      (d) => d.title.toLowerCase().includes(q) || d.content.toLowerCase().includes(q)
    );
  }, [searchQuery, wsDocs]);

  const clearDragExpandTimer = () => {
    if (dragExpandTimerRef.current !== null) {
      window.clearTimeout(dragExpandTimerRef.current);
      dragExpandTimerRef.current = null;
    }
  };

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    touchStartPosRef.current = null;
  };

  useEffect(() => {
    return () => {
      clearDragExpandTimer();
      clearLongPressTimer();
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(DRAWER_WIDTH_STORAGE_KEY, String(drawerWidth));
    } catch {
      // Ignore storage restrictions
    }
  }, [drawerWidth]);

  useEffect(() => {
    if (!creatingType || creatingType === 'workspace') return;
    const raf = requestAnimationFrame(() => {
      const el = createInputRef.current;
      if (el) {
        el.focus({ preventScroll: false });
        el.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [creatingParentFolderId, creatingType]);

  const startDrawerResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = drawerWidth;
    const isMobileViewport = window.innerWidth < 1024;
    const maxWidth = isMobileViewport
      ? Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, Math.floor(window.innerWidth * 0.92)))
      : Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, window.innerWidth - 320));

    setIsResizingDrawer(true);
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onPointerMove = (moveEvent: PointerEvent) => {
      const next = Math.round(
        Math.min(maxWidth, Math.max(MIN_DRAWER_WIDTH, startWidth + (moveEvent.clientX - startX)))
      );
      setDrawerWidth(next);
    };

    const stopResize = () => {
      setIsResizingDrawer(false);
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

  useEffect(() => {
    if (!moveTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMoveTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [moveTarget]);

  const getDescendantFolderIds = (rootFolderId: string): Set<string> => {
    const blocked = new Set<string>([rootFolderId]);
    const queue = [rootFolderId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const f of wsFolders) {
        if (f.parentFolderId === current && !blocked.has(f.id)) {
          blocked.add(f.id);
          queue.push(f.id);
        }
      }
    }
    return blocked;
  };

  const isValidDropDestination = (
    payload: DragPayload | null,
    destinationFolderId: string
  ): boolean => {
    if (!payload) return false;
    if (payload.parentId === destinationFolderId) return false;
    if (payload.kind === 'folder') {
      if (!destinationFolderId) return true;
      return !getDescendantFolderIds(payload.id).has(destinationFolderId);
    }
    return true;
  };

  const performMove = async (
    kind: 'doc' | 'folder',
    itemId: string,
    destinationFolderId: string
  ) => {
    if (kind === 'doc') {
      await moveDocument(itemId, destinationFolderId);
    } else {
      await moveFolder(itemId, destinationFolderId);
    }
    if (destinationFolderId) {
      setExpandedFolders((prev) => new Set(prev).add(destinationFolderId));
    }
  };

  const toggleFolderExpand = (folderId: string) => {
    setExpandedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const handleOpenLocalFolder = async () => {
    if (supportsDirectoryPicker()) {
      try {
        const bundle = await pickLocalDirectoryNative();
        if (bundle) {
          await importDirectoryBundle(bundle);
          return;
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
      }
    }
    folderInputRef.current?.click();
  };

  const handleFolderInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const bundle = await parseFileListDirectory(files);
      await importDirectoryBundle(bundle);
    } catch {
      showToast('Could not read selected folder');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = newItemName.trim();
    if (!val) return;
    const typeToCreate = creatingType;
    const parentId = creatingParentFolderId;

    setCreatingType(null);
    setNewItemName('');
    setCreatingParentFolderId('');

    if (typeToCreate === 'workspace') {
      setWsDropdownOpen(false);
      void createWorkspace(val);
    } else if (typeToCreate === 'folder') {
      if (parentId) {
        setExpandedFolders((prev) => new Set(prev).add(parentId));
      }
      void createFolder(val, parentId);
    } else if (typeToCreate === 'doc') {
      if (parentId) {
        setExpandedFolders((prev) => new Set(prev).add(parentId));
      }
      if (window.innerWidth < 1024) onClose();
      void createDocument(val, parentId);
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingTarget) return;
    const val = renamingTarget.value.trim();
    if (!val) {
      setRenamingTarget(null);
      return;
    }
    if (renamingTarget.kind === 'folder') await renameFolder(renamingTarget.id, val);
    if (renamingTarget.kind === 'doc') await renameDocument(renamingTarget.id, val);
    if (renamingTarget.kind === 'workspace') await renameWorkspace(renamingTarget.id, val);
    setRenamingTarget(null);
  };

  const startLongPress = (
    e: React.TouchEvent,
    kind: 'folder' | 'doc',
    item: Folder | MarkdownDocument
  ) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-row-menu-btn]')) return;

    clearLongPressTimer();
    touchStartPosRef.current = { x: touch.clientX, y: touch.clientY };

    longPressTimerRef.current = window.setTimeout(() => {
      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 400);

      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(12);
      }

      setMenuState({
        kind,
        item,
        position: { x: touch.clientX, y: touch.clientY },
      });
      clearLongPressTimer();
    }, 480);
  };

  const moveLongPress = (e: React.TouchEvent) => {
    if (!touchStartPosRef.current || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartPosRef.current.x;
    const dy = touch.clientY - touchStartPosRef.current.y;
    if (dx * dx + dy * dy > 64) {
      clearLongPressTimer();
    }
  };

  const treeBgLongPress = useLongPressContextMenu<null>({
    shouldIgnore: (e) => {
      const target = e.target as HTMLElement | null;
      return Boolean(target?.closest('[data-tree-row], button, input, form'));
    },
    onLongPress: (_payload, position) => {
      setMenuState({ kind: 'tree-root', position });
    },
  });

  const wsLongPress = useLongPressContextMenu<Workspace>({
    shouldIgnore: (e) => {
      const target = e.target as HTMLElement | null;
      return Boolean(target?.closest('[data-row-menu-btn], input, form'));
    },
    onLongPress: (ws, position) => {
      setMenuState({ kind: 'workspace', item: ws, position });
    },
  });

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!menuState) return [];

    if (menuState.kind === 'tree-root') {
      const items: ContextMenuItem[] = [
        {
          id: 'root-new-note',
          label: 'New Note at Root',
          icon: <FilePlus className="w-3.5 h-3.5" />,
          onSelect: () => {
            setSearchOpen(false);
            setSearchQuery('');
            setCreatingType('doc');
            setCreatingParentFolderId('');
            setNewItemName('');
          },
        },
        {
          id: 'root-new-folder',
          label: 'New Folder at Root',
          icon: <FolderPlus className="w-3.5 h-3.5" />,
          onSelect: () => {
            setSearchOpen(false);
            setSearchQuery('');
            setCreatingType('folder');
            setCreatingParentFolderId('');
            setNewItemName('');
          },
        },
        {
          id: 'root-open-local',
          label: 'Open Local Folder',
          icon: <FolderOpen className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: () => {
            void handleOpenLocalFolder();
          },
        },
      ];

      if (wsFolders.length > 0) {
        items.push(
          {
            id: 'root-expand-all',
            label: 'Expand All Folders',
            icon: <ChevronsUpDown className="w-3.5 h-3.5" />,
            separatorBefore: true,
            disabled: expandedFolders.size >= wsFolders.length,
            onSelect: () => {
              setExpandedFolders(new Set(wsFolders.map((f) => f.id)));
            },
          },
          {
            id: 'root-collapse-all',
            label: 'Collapse All Folders',
            icon: <ChevronsDownUp className="w-3.5 h-3.5" />,
            disabled: expandedFolders.size === 0,
            onSelect: () => {
              setExpandedFolders(new Set());
            },
          }
        );
      }

      return items;
    }

    if (menuState.kind === 'workspace') {
      const ws = menuState.item;
      const items: ContextMenuItem[] = [];
      if (ws.id !== activeWorkspaceId) {
        items.push({
          id: 'ws-switch',
          label: 'Switch to Workspace',
          icon: <Check className="w-3.5 h-3.5" />,
          onSelect: () => {
            selectWorkspace(ws.id);
            setWsDropdownOpen(false);
          },
        });
      }
      items.push(
        {
          id: 'ws-new-note',
          label: 'New Note Here',
          icon: <FilePlus className="w-3.5 h-3.5" />,
          onSelect: () => {
            if (ws.id !== activeWorkspaceId) {
              selectWorkspace(ws.id);
            }
            setWsDropdownOpen(false);
            setSearchOpen(false);
            setSearchQuery('');
            setCreatingType('doc');
            setCreatingParentFolderId('');
            setNewItemName('');
          },
        },
        {
          id: 'ws-rename',
          label: 'Rename Workspace',
          icon: <Pencil className="w-3.5 h-3.5" />,
          onSelect: () => {
            setRenamingTarget({ kind: 'workspace', id: ws.id, value: ws.name });
          },
        }
      );
      if (workspaces.length > 1) {
        items.push({
          id: 'ws-delete',
          label: 'Delete Workspace',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: () => {
            void deleteWorkspace(ws.id);
          },
        });
      }
      return items;
    }

    if (menuState.kind === 'folder') {
      const folder = menuState.item as Folder;
      return [
        {
          id: 'new-note',
          label: 'New Note',
          icon: <FilePlus className="w-3.5 h-3.5" />,
          onSelect: () => {
            setSearchOpen(false);
            setSearchQuery('');
            setCreatingType('doc');
            setCreatingParentFolderId(folder.id);
            setNewItemName('');
            setExpandedFolders((prev) => new Set(prev).add(folder.id));
          },
        },
        {
          id: 'new-subfolder',
          label: 'New Subfolder',
          icon: <FolderPlus className="w-3.5 h-3.5" />,
          onSelect: () => {
            setSearchOpen(false);
            setSearchQuery('');
            setCreatingType('folder');
            setCreatingParentFolderId(folder.id);
            setNewItemName('');
            setExpandedFolders((prev) => new Set(prev).add(folder.id));
          },
        },
        {
          id: 'move-folder',
          label: 'Move to…',
          icon: <FolderInput className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: () => {
            setMoveTarget({
              kind: 'folder',
              id: folder.id,
              title: folder.name,
              currentParentId: folder.parentFolderId,
            });
          },
        },
        {
          id: 'rename-folder',
          label: 'Rename',
          icon: <Pencil className="w-3.5 h-3.5" />,
          onSelect: () => {
            setRenamingTarget({ kind: 'folder', id: folder.id, value: folder.name });
          },
        },
        {
          id: 'delete-folder',
          label: 'Delete Folder',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: () => {
            void deleteFolder(folder.id);
          },
        },
      ];
    }

    const docItem = menuState.item as MarkdownDocument;
    return [
      {
        id: 'move-doc',
        label: 'Move to…',
        icon: <FolderInput className="w-3.5 h-3.5" />,
        onSelect: () => {
          setMoveTarget({
            kind: 'doc',
            id: docItem.id,
            title: docItem.title,
            currentParentId: docItem.folderId,
          });
        },
      },
      {
        id: 'rename-doc',
        label: 'Rename',
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => {
          setRenamingTarget({ kind: 'doc', id: docItem.id, value: docItem.title });
        },
      },
      {
        id: 'export-doc',
        label: 'Export (.md)',
        icon: <Download className="w-3.5 h-3.5" />,
        onSelect: () => {
          downloadMarkdownFile(docItem.title, docItem.content);
        },
      },
      {
        id: 'delete-doc',
        label: 'Delete Note',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        destructive: true,
        separatorBefore: true,
        onSelect: () => {
          void deleteDocument(docItem.id);
        },
      },
    ];
  }, [
    activeWorkspaceId,
    deleteDocument,
    deleteFolder,
    deleteWorkspace,
    expandedFolders.size,
    menuState,
    selectWorkspace,
    workspaces.length,
    wsFolders,
  ]);

  const moveDestinations = useMemo(() => {
    if (!moveTarget) return [];
    const blocked =
      moveTarget.kind === 'folder' ? getDescendantFolderIds(moveTarget.id) : new Set<string>();

    const flattened: Array<{ id: string; name: string; depth: number }> = [];
    const walk = (parentId: string, depth: number) => {
      const children = wsFolders
        .filter((f) => f.parentFolderId === parentId && !blocked.has(f.id))
        .sort((a, b) => compareNamesNatural(a.name, b.name) || a.id.localeCompare(b.id));
      for (const child of children) {
        flattened.push({ id: child.id, name: child.name, depth });
        walk(child.id, depth + 1);
      }
    };
    walk('', 0);
    return flattened;
  }, [moveTarget, wsFolders]);

  const renderDocumentRow = (docItem: MarkdownDocument, depth: number) => {
    const isActive = docItem.id === activeDocumentId;
    const isRenaming = renamingTarget?.kind === 'doc' && renamingTarget.id === docItem.id;
    const isDraggingThis = dragItem?.kind === 'doc' && dragItem.id === docItem.id;

    if (isRenaming) {
      return (
        <form
          key={docItem.id}
          onSubmit={handleRenameSubmit}
          className="flex items-center gap-1.5 px-2 py-1"
          style={{ paddingLeft: `${12 + depth * 14}px` }}
        >
          <input
            autoFocus
            type="text"
            value={renamingTarget.value}
            onChange={(e) => setRenamingTarget({ ...renamingTarget, value: e.target.value })}
            onBlur={() => setRenamingTarget(null)}
            className="flex-1 min-w-0 px-2 py-1.5 text-sm rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] border border-[var(--folio-accent)] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] focus:outline-none"
          />
        </form>
      );
    }

    return (
      <div
        key={docItem.id}
        data-tree-row="doc"
        draggable
        onDragStart={(e) => {
          const payload: DragPayload = { kind: 'doc', id: docItem.id, parentId: docItem.folderId };
          setDragItem(payload);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', docItem.id);
        }}
        onDragEnd={() => {
          setDragItem(null);
          setDragOverTarget(null);
          clearDragExpandTimer();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenuState({
            kind: 'doc',
            item: docItem,
            position: { x: e.clientX, y: e.clientY },
          });
        }}
        onTouchStart={(e) => startLongPress(e, 'doc', docItem)}
        onTouchMove={moveLongPress}
        onTouchEnd={clearLongPressTimer}
        onTouchCancel={clearLongPressTimer}
        className={`group flex items-center justify-between rounded-xl transition-all min-h-[42px] pr-1 select-none ${
          isDraggingThis ? 'opacity-45' : ''
        } ${
          isActive
            ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-xs'
            : 'text-[#404040] sepia:text-[#4E3F30] dark:text-[#A1A1AA] hover:bg-black/[0.045] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.05] active:bg-black/[0.07] sepia:active:bg-[#DDD1BA]'
        }`}
        style={{ paddingLeft: `${10 + depth * 14}px` }}
      >
        <button
          type="button"
          onClick={() => {
            if (suppressNextClickRef.current) return;
            selectDocument(docItem.id);
            if (window.innerWidth < 1024) onClose();
          }}
          className="flex-1 min-w-0 flex items-center gap-2.5 py-2 text-left cursor-pointer"
        >
          <FileText
            className={`w-4 h-4 shrink-0 transition-colors ${
              isActive
                ? 'text-[var(--folio-accent)]'
                : 'text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] group-hover:text-[#525252] sepia:group-hover:text-[#6E5D4B] dark:group-hover:text-[#A1A1AA]'
            }`}
          />
          <span className="text-sm font-medium truncate">{docItem.title}</span>
        </button>

        <button
          type="button"
          data-row-menu-btn
          aria-label={`More options for ${docItem.title}`}
          onClick={(e) => {
            e.stopPropagation();
            setMenuState({
              kind: 'doc',
              item: docItem,
              anchorEl: e.currentTarget,
            });
          }}
          className={`min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus:opacity-100 transition-all cursor-pointer shrink-0 ${
            menuState?.kind === 'doc' && menuState.item.id === docItem.id
              ? 'opacity-100'
              : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100'
          }`}
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </div>
    );
  };

  const renderInlineCreateRow = (depth: number) => {
    if (!creatingType || creatingType === 'workspace') return null;
    return (
      <form
        onSubmit={handleCreateSubmit}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            setCreatingType(null);
            setNewItemName('');
            setCreatingParentFolderId('');
          }
        }}
        className="flex items-center gap-1.5 py-1 pr-1"
        style={{ paddingLeft: `${10 + depth * 14}px` }}
      >
        {creatingType === 'folder' ? (
          <FolderIcon className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
        ) : (
          <FileText className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
        )}
        <input
          ref={createInputRef}
          autoFocus
          type="text"
          value={newItemName}
          onChange={(e) => setNewItemName(e.target.value)}
          placeholder={creatingType === 'folder' ? 'Folder name…' : 'Note title…'}
          aria-label={creatingType === 'folder' ? 'New folder name' : 'New note title'}
          className="flex-1 min-w-0 min-h-[34px] px-2 rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] border border-[var(--folio-accent)] text-sm text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#8A7763] dark:placeholder:text-[#52525B] focus:outline-none"
        />
        <button
          type="submit"
          aria-label={creatingType === 'folder' ? 'Create folder' : 'Create note'}
          className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white cursor-pointer transition-colors shrink-0"
        >
          <Check className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            setCreatingType(null);
            setNewItemName('');
            setCreatingParentFolderId('');
          }}
          aria-label="Cancel creation"
          className="min-w-[30px] min-h-[34px] flex items-center justify-center rounded-lg text-[#737373] sepia:text-[#6E5D4B] hover:text-[#111111] dark:hover:text-white cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </form>
    );
  };

  const renderFolderBranch = (folder: Folder, depth: number): React.ReactNode => {
    const isExpanded = expandedFolders.has(folder.id);
    const childFolders = wsFolders.filter((f) => f.parentFolderId === folder.id);
    const childDocs = wsDocs.filter((d) => d.folderId === folder.id);
    const isRenaming = renamingTarget?.kind === 'folder' && renamingTarget.id === folder.id;
    const isDraggingThis = dragItem?.kind === 'folder' && dragItem.id === folder.id;
    const canDropHere = isValidDropDestination(dragItem, folder.id);
    const isDropHighlighted = dragOverTarget === folder.id && canDropHere;
    const isCreatingInsideHere =
      creatingType && creatingType !== 'workspace' && creatingParentFolderId === folder.id;

    return (
      <div key={folder.id}>
        {isRenaming ? (
          <form
            onSubmit={handleRenameSubmit}
            className="flex items-center gap-1.5 px-2 py-1"
            style={{ paddingLeft: `${8 + depth * 14}px` }}
          >
            <input
              autoFocus
              type="text"
              value={renamingTarget.value}
              onChange={(e) => setRenamingTarget({ ...renamingTarget, value: e.target.value })}
              onBlur={() => setRenamingTarget(null)}
              className="flex-1 min-w-0 px-2 py-1.5 text-sm rounded-lg bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] border border-[var(--folio-accent)] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] focus:outline-none"
            />
          </form>
        ) : (
          <div
            data-tree-row="folder"
            draggable
            onDragStart={(e) => {
              const payload: DragPayload = {
                kind: 'folder',
                id: folder.id,
                parentId: folder.parentFolderId,
              };
              setDragItem(payload);
              e.dataTransfer.effectAllowed = 'move';
              e.dataTransfer.setData('text/plain', folder.id);
            }}
            onDragEnd={() => {
              setDragItem(null);
              setDragOverTarget(null);
              clearDragExpandTimer();
            }}
            onDragOver={(e) => {
              if (!canDropHere) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverTarget !== folder.id) {
                setDragOverTarget(folder.id);
                clearDragExpandTimer();
                if (!isExpanded) {
                  dragExpandTimerRef.current = window.setTimeout(() => {
                    setExpandedFolders((prev) => new Set(prev).add(folder.id));
                  }, 520);
                }
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                if (dragOverTarget === folder.id) {
                  setDragOverTarget(null);
                  clearDragExpandTimer();
                }
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              clearDragExpandTimer();
              if (dragItem && canDropHere) {
                void performMove(dragItem.kind, dragItem.id, folder.id);
              }
              setDragItem(null);
              setDragOverTarget(null);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setMenuState({
                kind: 'folder',
                item: folder,
                position: { x: e.clientX, y: e.clientY },
              });
            }}
            onTouchStart={(e) => startLongPress(e, 'folder', folder)}
            onTouchMove={moveLongPress}
            onTouchEnd={clearLongPressTimer}
            onTouchCancel={clearLongPressTimer}
            className={`group flex items-center justify-between rounded-xl min-h-[42px] pr-1 transition-all select-none ${
              isDraggingThis ? 'opacity-45' : ''
            } ${
              isDropHighlighted
                ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] ring-1 ring-[var(--folio-accent)]/40'
                : 'text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-black/[0.045] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.05] active:bg-black/[0.07] sepia:active:bg-[#DDD1BA]'
            }`}
            style={{ paddingLeft: `${6 + depth * 14}px` }}
          >
            <button
              type="button"
              onClick={() => {
                if (suppressNextClickRef.current) return;
                toggleFolderExpand(folder.id);
              }}
              className="flex-1 min-w-0 flex items-center gap-1.5 py-2 text-left cursor-pointer"
            >
              {isExpanded ? (
                <ChevronDown className="w-4 h-4 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A] shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A] shrink-0" />
              )}
              {isExpanded || isDropHighlighted ? (
                <FolderOpen className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
              ) : (
                <FolderIcon className="w-4 h-4 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] shrink-0" />
              )}
              <span className="text-sm font-medium truncate">{folder.name}</span>
            </button>

            <button
              type="button"
              data-row-menu-btn
              aria-label={`More options for ${folder.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setMenuState({
                  kind: 'folder',
                  item: folder,
                  anchorEl: e.currentTarget,
                });
              }}
              className={`min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus:opacity-100 transition-all cursor-pointer shrink-0 ${
                menuState?.kind === 'folder' && menuState.item.id === folder.id
                  ? 'opacity-100'
                  : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        )}

        {isExpanded && (
          <div className="space-y-0.5">
            {isCreatingInsideHere && renderInlineCreateRow(depth + 1)}
            {childFolders.map((cf) => renderFolderBranch(cf, depth + 1))}
            {childDocs.map((cd) => renderDocumentRow(cd, depth + 1))}
            {childFolders.length === 0 && childDocs.length === 0 && !isCreatingInsideHere && (
              <div
                className="py-1.5 text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]"
                style={{ paddingLeft: `${26 + depth * 14}px` }}
              >
                Empty folder
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const rootFolders = wsFolders.filter((f) => !f.parentFolderId);
  const rootDocs = wsDocs.filter((d) => !d.folderId);
  const canDropToRoot = isValidDropDestination(dragItem, '');

  const moveModal =
    moveTarget && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[10000] flex items-end sm:items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
            onClick={() => setMoveTarget(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Move ${moveTarget.title}`}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
            >
              <div className="px-4 py-3.5 border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold truncate">
                    Move &ldquo;{moveTarget.title}&rdquo;
                  </div>
                  <div className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                    Choose a destination folder
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMoveTarget(null)}
                  aria-label="Close move dialog"
                  className="min-w-[36px] min-h-[36px] -mr-1 rounded-xl flex items-center justify-center text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                <button
                  type="button"
                  disabled={moveTarget.currentParentId === ''}
                  onClick={() => {
                    void performMove(moveTarget.kind, moveTarget.id, '');
                    setMoveTarget(null);
                  }}
                  className={`w-full min-h-[44px] px-3 rounded-xl flex items-center justify-between gap-2 text-left text-sm transition-colors cursor-pointer disabled:cursor-default ${
                    moveTarget.currentParentId === ''
                      ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] font-semibold'
                      : 'hover:bg-black/[0.04] sepia:hover:bg-[#ECE4D3] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CornerLeftUp className="w-4 h-4 shrink-0 text-[var(--folio-accent)]" />
                    <span className="truncate">
                      {activeWorkspace?.name || 'Workspace'} (Root)
                    </span>
                  </div>
                  {moveTarget.currentParentId === '' && (
                    <Check className="w-4 h-4 shrink-0 text-[var(--folio-accent)]" />
                  )}
                </button>

                {moveDestinations.map((dest) => {
                  const isCurrent = moveTarget.currentParentId === dest.id;
                  return (
                    <button
                      key={dest.id}
                      type="button"
                      disabled={isCurrent}
                      onClick={() => {
                        void performMove(moveTarget.kind, moveTarget.id, dest.id);
                        setMoveTarget(null);
                      }}
                      style={{ paddingLeft: `${12 + dest.depth * 16}px` }}
                      className={`w-full min-h-[44px] pr-3 rounded-xl flex items-center justify-between gap-2 text-left text-sm transition-colors cursor-pointer disabled:cursor-default ${
                        isCurrent
                          ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] font-semibold'
                          : 'hover:bg-black/[0.04] sepia:hover:bg-[#ECE4D3] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <FolderIcon className="w-4 h-4 shrink-0 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]" />
                        <span className="truncate">{dest.name}</span>
                      </div>
                      {isCurrent && (
                        <Check className="w-4 h-4 shrink-0 text-[var(--folio-accent)]" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const drawerBody = (
    <div className="flex flex-col h-full bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] border-r border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932]">
      <input
        ref={folderInputRef}
        type="file"
        webkitdirectory=""
        multiple
        onChange={handleFolderInputChange}
        className="hidden"
      />

      {/* Top Row */}
      <div className="px-3 py-2.5 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] space-y-2">
        <div className="flex items-center justify-between gap-2 min-h-[36px]">
          <span className="text-sm font-semibold tracking-tight truncate min-w-0">
            {activeWorkspace?.name || 'Workspace'}
          </span>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              aria-label="Search notes"
              title="Search notes"
              onClick={() => {
                setSearchOpen((prev) => {
                  if (prev) setSearchQuery('');
                  return !prev;
                });
              }}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg transition-all active:scale-95 cursor-pointer ${
                searchOpen
                  ? 'text-[var(--folio-accent-fg)] bg-[var(--folio-accent-soft)]'
                  : 'text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] sepia:hover:bg-[#DFD5C1]/70 dark:hover:bg-white/[0.08]'
              }`}
            >
              <Search className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label="New Note"
              title="New Note"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery('');
                setCreatingType('doc');
                setCreatingParentFolderId('');
                setNewItemName('');
              }}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg transition-all active:scale-95 cursor-pointer ${
                creatingType === 'doc' && creatingParentFolderId === ''
                  ? 'text-[var(--folio-accent-fg)] bg-[var(--folio-accent-soft)]'
                  : 'text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] sepia:hover:bg-[#DFD5C1]/70 dark:hover:bg-white/[0.08]'
              }`}
            >
              <FilePlus className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label="New Folder"
              title="New Folder"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery('');
                setCreatingType('folder');
                setCreatingParentFolderId('');
                setNewItemName('');
              }}
              className={`min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg transition-all active:scale-95 cursor-pointer ${
                creatingType === 'folder' && creatingParentFolderId === ''
                  ? 'text-[var(--folio-accent-fg)] bg-[var(--folio-accent-soft)]'
                  : 'text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] sepia:hover:bg-[#DFD5C1]/70 dark:hover:bg-white/[0.08]'
              }`}
            >
              <FolderPlus className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close workspace drawer"
              className="lg:hidden min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] active:scale-95 transition-all cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Inline Search Input */}
        {searchOpen && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              autoFocus
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter notes..."
              aria-label="Filter notes in workspace"
              className="w-full min-h-[38px] pl-8 pr-3 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#0E0F12] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-xs placeholder:text-[#A3A3A3] sepia:placeholder:text-[#8A7763] dark:placeholder:text-[#52525B] focus:outline-none focus:border-[var(--folio-accent)]"
            />
          </div>
        )}
      </div>

      {/* Middle: Directory Tree + Root Drop Target while dragging */}
      <div
        onContextMenu={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('[data-tree-row], input, form')) return;
          e.preventDefault();
          e.stopPropagation();
          setMenuState({ kind: 'tree-root', position: { x: e.clientX, y: e.clientY } });
        }}
        onTouchStart={(e) => treeBgLongPress.onTouchStart(e, null)}
        onTouchMove={treeBgLongPress.onTouchMove}
        onTouchEnd={treeBgLongPress.onTouchEnd}
        onTouchCancel={treeBgLongPress.onTouchCancel}
        className="flex-1 overflow-y-auto p-2 space-y-0.5"
      >
        {dragItem && canDropToRoot && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              if (dragOverTarget !== '__ROOT__') setDragOverTarget('__ROOT__');
            }}
            onDragLeave={() => {
              if (dragOverTarget === '__ROOT__') setDragOverTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void performMove(dragItem.kind, dragItem.id, '');
              setDragItem(null);
              setDragOverTarget(null);
            }}
            className={`mb-1 min-h-[36px] px-3 rounded-xl flex items-center gap-2 text-xs font-medium transition-colors ${
              dragOverTarget === '__ROOT__'
                ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] ring-1 ring-[var(--folio-accent)]/40'
                : 'bg-black/[0.04] sepia:bg-[#E4DAC6] dark:bg-white/[0.04] text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]'
            }`}
          >
            <CornerLeftUp className="w-3.5 h-3.5 shrink-0" />
            <span>Drop here to move to root</span>
          </div>
        )}

        {filteredDocs ? (
          filteredDocs.length > 0 ? (
            filteredDocs.map((d) => renderDocumentRow(d, 0))
          ) : (
            <div className="px-3 py-8 text-center text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]">
              No matching notes in {activeWorkspace?.name}
            </div>
          )
        ) : (
          <>
            {creatingType === 'folder' && creatingParentFolderId === '' && renderInlineCreateRow(0)}
            {rootFolders.map((f) => renderFolderBranch(f, 0))}
            {creatingType === 'doc' && creatingParentFolderId === '' && renderInlineCreateRow(0)}
            {rootDocs.map((d) => renderDocumentRow(d, 0))}
            {rootFolders.length === 0 &&
              rootDocs.length === 0 &&
              !(creatingType && creatingType !== 'workspace' && creatingParentFolderId === '') && (
                <div className="px-3 py-8 text-center text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]">
                  Workspace is empty. Create a note or open a local folder.
                </div>
              )}
          </>
        )}
      </div>

      {/* Bottom Footer: Workspace Dropdown -> Install -> Settings -> Account */}
      <div className="p-2.5 border-t border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] space-y-1.5 relative">
        {wsDropdownOpen && (
          <div className="absolute bottom-full left-2.5 right-2.5 mb-2 rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] shadow-xl p-1.5 space-y-1 z-20">
            <div className="px-2.5 py-1 text-[11px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
              Switch Workspace
            </div>
            <div className="max-h-48 overflow-y-auto space-y-0.5">
              {workspaces.map((ws) => {
                const isRenamingWs =
                  renamingTarget?.kind === 'workspace' && renamingTarget.id === ws.id;
                if (isRenamingWs) {
                  return (
                    <form
                      key={ws.id}
                      onSubmit={handleRenameSubmit}
                      className="flex items-center gap-1.5 px-1.5 py-1"
                    >
                      <input
                        autoFocus
                        type="text"
                        value={renamingTarget.value}
                        onChange={(e) =>
                          setRenamingTarget({ ...renamingTarget, value: e.target.value })
                        }
                        onBlur={() => setRenamingTarget(null)}
                        aria-label="Workspace name"
                        className="flex-1 min-w-0 px-2 py-1.5 text-sm rounded-lg bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] border border-[var(--folio-accent)] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] focus:outline-none"
                      />
                    </form>
                  );
                }

                return (
                  <div
                    key={ws.id}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setMenuState({
                        kind: 'workspace',
                        item: ws,
                        position: { x: e.clientX, y: e.clientY },
                      });
                    }}
                    onTouchStart={(e) => wsLongPress.onTouchStart(e, ws)}
                    onTouchMove={wsLongPress.onTouchMove}
                    onTouchEnd={wsLongPress.onTouchEnd}
                    onTouchCancel={wsLongPress.onTouchCancel}
                    className={`group flex items-center justify-between rounded-xl min-h-[40px] px-2 transition-colors select-none ${
                      ws.id === activeWorkspaceId
                        ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                        : 'hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#262932]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (wsLongPress.suppressNextClickRef.current) return;
                        selectWorkspace(ws.id);
                        setWsDropdownOpen(false);
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2 py-1.5 text-left text-sm font-medium truncate cursor-pointer"
                    >
                      {ws.id === activeWorkspaceId && <Check className="w-3.5 h-3.5 shrink-0" />}
                      <span className="truncate">{ws.name}</span>
                    </button>
                    <button
                      type="button"
                      data-row-menu-btn
                      aria-label={`More options for ${ws.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuState({
                          kind: 'workspace',
                          item: ws,
                          anchorEl: e.currentTarget,
                        });
                      }}
                      className={`min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] focus:opacity-100 transition-all cursor-pointer shrink-0 ${
                        menuState?.kind === 'workspace' && menuState.item.id === ws.id
                          ? 'opacity-100'
                          : 'opacity-100 lg:opacity-0 lg:group-hover:opacity-100'
                      }`}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>

            {creatingType === 'workspace' ? (
              <form onSubmit={handleCreateSubmit} className="flex items-center gap-1.5 pt-1">
                <input
                  autoFocus
                  type="text"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  placeholder="Workspace name..."
                  className="flex-1 min-w-0 min-h-[38px] px-2.5 rounded-lg bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] border border-[var(--folio-accent)] text-xs focus:outline-none"
                />
                <button
                  type="submit"
                  className="min-h-[38px] px-2.5 rounded-lg text-xs font-medium bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] text-white cursor-pointer"
                >
                  Add
                </button>
              </form>
            ) : (
              <div className="pt-1 mt-1 border-t border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#2C303A] grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreatingType('workspace');
                    setNewItemName('');
                  }}
                  className="min-h-[40px] px-2.5 rounded-xl text-xs font-medium bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#262932] hover:opacity-90 active:scale-[0.98] flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Workspace</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWsDropdownOpen(false);
                    void handleOpenLocalFolder();
                  }}
                  className="min-h-[40px] px-2.5 rounded-xl text-xs font-medium bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] hover:opacity-90 active:scale-[0.98] flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-all"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Open Folder</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Workspace Dropdown Trigger */}
        <button
          type="button"
          onClick={() => setWsDropdownOpen((v) => !v)}
          className="w-full min-h-[42px] px-3 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] flex items-center justify-between gap-2 text-left hover:bg-[#FAFAFA] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#242832] active:scale-[0.99] transition-all cursor-pointer"
        >
          <div className="min-w-0 flex items-center gap-2">
            <FolderIcon className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
            <span className="text-sm font-medium truncate">
              {activeWorkspace?.name || 'Workspace'}
            </span>
          </div>
          <ChevronsUpDown className="w-4 h-4 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] shrink-0" />
        </button>

        {/* Installable PWA Action */}
        <PWAInstallButton
          variant="row"
          onAfterTrigger={() => {
            if (window.innerWidth < 1024) onClose();
          }}
        />

        {/* Settings Row */}
        <button
          type="button"
          onClick={() => {
            onOpenSettings('appearance', false);
            if (window.innerWidth < 1024) onClose();
          }}
          className="w-full min-h-[42px] px-3 rounded-xl flex items-center justify-between gap-2 text-left text-sm font-medium text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-black/[0.045] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.05] active:scale-[0.99] transition-all cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <Settings className="w-4 h-4 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]" />
            <span>Settings</span>
          </div>
          <span className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A]">
            Plugins · Theme
          </span>
        </button>

        {/* Account Item (clicking account info opens Settings -> Sync & Storage) */}
        {user ? (
          <div className="flex items-center justify-between gap-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                onOpenSettings('sync', true);
                if (window.innerWidth < 1024) onClose();
              }}
              aria-label="Open Sync and Storage settings"
              title="Open Sync & Storage settings"
              className="flex-1 min-w-0 min-h-[44px] px-3 py-1.5 rounded-xl flex items-center gap-2.5 text-left hover:bg-black/[0.045] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.05] active:scale-[0.99] transition-all cursor-pointer"
            >
              <Cloud className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium truncate">
                  {user.displayName || user.email}
                </div>
                <div className="text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                  {syncStatus === 'syncing' ? 'Syncing changes…' : 'Cloud sync active'}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => void signOutUser()}
              aria-label="Sign out"
              title="Sign out"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl hover:bg-black/[0.05] sepia:hover:bg-[#E4DAC6] dark:hover:bg-white/10 active:scale-95 text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] sepia:hover:text-[#2C2218] dark:hover:text-white transition-all cursor-pointer shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            className="w-full min-h-[42px] px-3 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] active:scale-[0.99] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            <span>Sign in with Google</span>
          </button>
        )}
      </div>

      {/* Reusable Context Menu for Folder & Document actions */}
      <ContextMenu
        isOpen={Boolean(menuState)}
        anchorEl={menuState && 'anchorEl' in menuState ? menuState.anchorEl : undefined}
        position={menuState?.position}
        placement="bottom-end"
        items={contextMenuItems}
        onClose={() => setMenuState(null)}
        ariaLabel={
          menuState?.kind === 'workspace'
            ? 'Workspace options'
            : menuState?.kind === 'tree-root'
              ? 'Workspace tree options'
              : 'Directory item options'
        }
      />

      {moveModal}
    </div>
  );

  if (focusMode) {
    return null;
  }

  return (
    <>
      {isOpen && (
        <aside
          style={{ width: `${drawerWidth}px` }}
          className="hidden lg:block relative shrink-0 h-full overflow-visible"
        >
          <div className="h-full w-full overflow-hidden">{drawerBody}</div>
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Resize workspace sidebar"
            aria-valuemin={MIN_DRAWER_WIDTH}
            aria-valuemax={MAX_DRAWER_WIDTH}
            aria-valuenow={drawerWidth}
            title="Drag to resize sidebar (double-click to reset)"
            onPointerDown={startDrawerResize}
            onDoubleClick={() => setDrawerWidth(DEFAULT_DRAWER_WIDTH)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                setDrawerWidth((w) => Math.max(MIN_DRAWER_WIDTH, w - 16));
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                setDrawerWidth((w) => Math.min(MAX_DRAWER_WIDTH, w + 16));
              } else if (e.key === 'Home') {
                e.preventDefault();
                setDrawerWidth(DEFAULT_DRAWER_WIDTH);
              }
            }}
            className="group absolute top-0 -right-1.5 bottom-0 w-3 cursor-col-resize z-20 flex items-center justify-center touch-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--folio-accent)]"
          >
            <div
              className={`h-full w-[2px] transition-colors ${
                isResizingDrawer
                  ? 'bg-[var(--folio-accent)]'
                  : 'bg-transparent group-hover:bg-[var(--folio-accent)]/60 group-focus-visible:bg-[var(--folio-accent)]'
              }`}
            />
          </div>
        </aside>
      )}

      {isOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            onClick={onClose}
            className="fixed inset-0 bg-black/45 backdrop-blur-xs"
            aria-hidden="true"
          />
          <aside
            style={{ width: `${drawerWidth}px`, maxWidth: '92vw' }}
            className="relative z-10 h-full shadow-2xl"
          >
            <div className="h-full w-full overflow-hidden">{drawerBody}</div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize workspace drawer"
              aria-valuemin={MIN_DRAWER_WIDTH}
              aria-valuemax={MAX_DRAWER_WIDTH}
              aria-valuenow={drawerWidth}
              onPointerDown={startDrawerResize}
              onDoubleClick={() => setDrawerWidth(DEFAULT_DRAWER_WIDTH)}
              className="absolute top-0 -right-2 bottom-0 w-4 cursor-col-resize z-20 flex items-center justify-center touch-none"
            >
              <div
                className={`w-1 h-12 rounded-full transition-colors ${
                  isResizingDrawer
                    ? 'bg-[var(--folio-accent)]'
                    : 'bg-white/75 dark:bg-white/30'
                }`}
              />
            </div>
          </aside>
        </div>
      )}
    </>
  );
};
