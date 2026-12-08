import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  createStarterDataset,
  createSyntaxBenchmarkDocument,
  createVectorCalculusShowcaseDocument,
  LEGACY_STARTER_DOC_IDS_FOR_MIGRATION,
  migrateLegacyStarterContent,
  migrateLegacyWelcomeTitle,
} from '../lib/defaults';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isTransientFirestoreError,
  OperationType,
} from '../lib/firebase';
import { ImportedDirectoryBundle } from '../lib/localDirectory';
import { syncAllPendingMediaAssets } from '../lib/mediaStorage';
import { deleteNoteCascadeOnServer } from '../lib/noteVersions';
import { isAccentPaletteId } from '../lib/themePalettes';
import { sortDocumentsAlphabetically, sortFoldersAlphabetically } from '../lib/workspaceSort';
import {
  AccentPaletteId,
  EditorMode,
  Folder,
  MarkdownDocument,
  PluginAccentColor,
  PluginScope,
  PluginTemplateType,
  ProseFont,
  SyncStatus,
  SyntaxPlugin,
  ThemeMode,
  Workspace,
} from '../types/folio';

const LOCAL_STORAGE_KEY = 'folio_local_state_v1';
const CLOUD_CACHE_STORAGE_KEY = 'folio_cloud_cache_v1';
const LAST_ACTIVE_STORAGE_KEY = 'folio_last_active_v1';
const THEME_STORAGE_KEY = 'folio_theme';
const ACCENT_STORAGE_KEY = 'folio_accent_palette';
const FONT_STORAGE_KEY = 'folio_prose_font';
const BENCHMARK_SEEDED_PREFIX = 'folio_benchmark_seeded_v1_';
const SHOWCASE_SEEDED_PREFIX = 'folio_nabla_showcase_seeded_v1_';
const WELCOME_RENAMED_PREFIX = 'folio_welcome_renamed_v1_';
const CONTENT_SYNC_DEBOUNCE_MS = 2500;
const CONTENT_SYNC_MAX_WAIT_MS = 12000;
const LOCAL_PERSIST_DEBOUNCE_MS = 450;

interface LocalSnapshot {
  workspaces: Workspace[];
  folders: Folder[];
  documents: MarkdownDocument[];
  plugins: SyntaxPlugin[];
  theme: ThemeMode;
  accentPalette: AccentPaletteId;
  proseFont: ProseFont;
  editorMode: EditorMode;
  activeWorkspaceId: string;
  activeDocumentId: string;
}

export interface CreatePluginInput {
  name: string;
  description: string;
  scope: PluginScope;
  pattern: string;
  flags: string;
  templateType: PluginTemplateType;
  accentColor: PluginAccentColor;
  labelPrefix: string;
}

interface FolioContextValue {
  user: User | null;
  authReady: boolean;
  authError: string | null;
  syncStatus: SyncStatus;
  isRemoteSyncing: boolean;
  toastMessage: string | null;
  showToast: (msg: string) => void;
  workspaces: Workspace[];
  folders: Folder[];
  documents: MarkdownDocument[];
  plugins: SyntaxPlugin[];
  activeWorkspaceId: string;
  activeDocumentId: string;
  activeWorkspace: Workspace | null;
  activeDocument: MarkdownDocument | null;
  theme: ThemeMode;
  resolvedDark: boolean;
  resolvedSepia: boolean;
  accentPalette: AccentPaletteId;
  proseFont: ProseFont;
  editorMode: EditorMode;
  showNoteMeta: boolean;
  setTheme: (mode: ThemeMode) => void;
  setAccentPalette: (palette: AccentPaletteId) => void;
  setProseFont: (font: ProseFont) => void;
  setEditorMode: (mode: EditorMode) => void;
  setShowNoteMeta: (show: boolean) => void;
  selectWorkspace: (workspaceId: string) => void;
  selectDocument: (docId: string) => void;
  canGoBack: boolean;
  goBack: () => void;
  canSync: boolean;
  syncActiveDocument: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  createWorkspace: (name: string) => Promise<void>;
  renameWorkspace: (workspaceId: string, name: string) => Promise<void>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  createFolder: (name: string, parentFolderId?: string) => Promise<void>;
  renameFolder: (folderId: string, name: string) => Promise<void>;
  moveFolder: (folderId: string, parentFolderId: string) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;
  createDocument: (title: string, folderId?: string, initialContent?: string) => Promise<string>;
  updateDocumentContent: (docId: string, content: string) => void;
  flushDocumentNow: (docId: string) => Promise<void>;
  applyRestoredDocumentContent: (docId: string, content: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
  renameDocument: (docId: string, title: string) => Promise<void>;
  moveDocument: (docId: string, folderId: string) => Promise<void>;
  deleteDocument: (docId: string) => Promise<void>;
  openWikiLink: (targetTitle: string) => Promise<void>;
  importDirectoryBundle: (bundle: ImportedDirectoryBundle) => Promise<void>;
  togglePlugin: (pluginId: string) => Promise<void>;
  saveCustomPlugin: (input: CreatePluginInput, editingId?: string) => Promise<void>;
  deletePlugin: (pluginId: string) => Promise<void>;
}

const FolioContext = createContext<FolioContextValue | null>(null);

function makeSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_\-]/g, '');
}

function toMillis(val: unknown): number {
  if (typeof val === 'number') return val;
  if (val instanceof Timestamp) return val.toMillis();
  if (
    val &&
    typeof val === 'object' &&
    'toMillis' in val &&
    typeof (val as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function isValidThemeMode(val: unknown): val is ThemeMode {
  return val === 'light' || val === 'dark' || val === 'sepia' || val === 'system';
}

function isValidProseFont(val: unknown): val is ProseFont {
  return val === 'roboto' || val === 'serif' || val === 'sans';
}

function saveCachedPreferences(prefs: {
  theme?: ThemeMode;
  accentPalette?: AccentPaletteId;
  proseFont?: ProseFont;
}) {
  try {
    if (prefs.theme && isValidThemeMode(prefs.theme)) {
      localStorage.setItem(THEME_STORAGE_KEY, prefs.theme);
    }
    if (prefs.accentPalette && isAccentPaletteId(prefs.accentPalette)) {
      localStorage.setItem(ACCENT_STORAGE_KEY, prefs.accentPalette);
    }
    if (prefs.proseFont && isValidProseFont(prefs.proseFont)) {
      localStorage.setItem(FONT_STORAGE_KEY, prefs.proseFont);
    }
  } catch {
    // Ignore storage restrictions
  }
}

function loadCachedPreferences(): {
  theme: ThemeMode | null;
  accentPalette: AccentPaletteId | null;
  proseFont: ProseFont | null;
} {
  try {
    const rawTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const rawAccent = localStorage.getItem(ACCENT_STORAGE_KEY);
    const rawFont = localStorage.getItem(FONT_STORAGE_KEY);
    return {
      theme: isValidThemeMode(rawTheme) ? rawTheme : null,
      accentPalette: isAccentPaletteId(rawAccent) ? rawAccent : null,
      proseFont: isValidProseFont(rawFont) ? rawFont : null,
    };
  } catch {
    return { theme: null, accentPalette: null, proseFont: null };
  }
}

interface LastActiveSelection {
  workspaceId: string;
  documentId: string;
}

function saveLastActiveSelection(scope: string, sel: LastActiveSelection) {
  if (!sel.workspaceId && !sel.documentId) return;
  try {
    const payload = JSON.stringify(sel);
    localStorage.setItem(`${LAST_ACTIVE_STORAGE_KEY}_${scope}`, payload);
    localStorage.setItem(LAST_ACTIVE_STORAGE_KEY, payload);
  } catch {
    // Ignore storage restrictions
  }
}

function loadLastActiveSelection(scope?: string): LastActiveSelection | null {
  try {
    const raw =
      (scope ? localStorage.getItem(`${LAST_ACTIVE_STORAGE_KEY}_${scope}`) : null) ||
      localStorage.getItem(LAST_ACTIVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastActiveSelection>;
    if (typeof parsed.workspaceId === 'string' || typeof parsed.documentId === 'string') {
      return {
        workspaceId: typeof parsed.workspaceId === 'string' ? parsed.workspaceId : '',
        documentId: typeof parsed.documentId === 'string' ? parsed.documentId : '',
      };
    }
  } catch {
    // Ignore storage/parse restrictions
  }
  return null;
}

interface CloudBootCache {
  uid: string;
  workspaces: Workspace[];
  folders: Folder[];
  documents: MarkdownDocument[];
  plugins: SyntaxPlugin[];
  activeWorkspaceId: string;
  activeDocumentId: string;
}

function saveCloudBootCache(cache: CloudBootCache) {
  if (!cache.uid || cache.workspaces.length === 0 || cache.documents.length === 0) return;
  try {
    localStorage.setItem(CLOUD_CACHE_STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Fallback to caching only the active note if full notebook exceeds localStorage quota
    try {
      const activeDoc =
        cache.documents.find((d) => d.id === cache.activeDocumentId) || cache.documents[0];
      const compact: CloudBootCache = {
        ...cache,
        documents: activeDoc ? [activeDoc] : [],
      };
      localStorage.setItem(CLOUD_CACHE_STORAGE_KEY, JSON.stringify(compact));
    } catch {
      // Ignore storage quota restrictions
    }
  }
}

function loadCloudBootCache(): CloudBootCache | null {
  try {
    const raw = localStorage.getItem(CLOUD_CACHE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CloudBootCache>;
    if (!parsed.uid || !parsed.workspaces?.length || !parsed.documents?.length) return null;
    return {
      uid: parsed.uid,
      workspaces: parsed.workspaces,
      folders: sortFoldersAlphabetically(parsed.folders || []),
      documents: sortDocumentsAlphabetically(parsed.documents),
      plugins: parsed.plugins || [],
      activeWorkspaceId: parsed.activeWorkspaceId || parsed.workspaces[0].id,
      activeDocumentId: parsed.activeDocumentId || parsed.documents[0].id,
    };
  } catch {
    return null;
  }
}

function clearCloudBootCache() {
  try {
    localStorage.removeItem(CLOUD_CACHE_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

function loadLocalSnapshot(): LocalSnapshot {
  const starter = createStarterDataset('local');
  const cachedPrefs = loadCachedPreferences();
  const fallback: LocalSnapshot = {
    ...starter,
    folders: sortFoldersAlphabetically(starter.folders),
    documents: sortDocumentsAlphabetically(starter.documents),
    theme: cachedPrefs.theme || 'light',
    accentPalette: cachedPrefs.accentPalette || 'amber',
    proseFont: cachedPrefs.proseFont || 'serif',
    editorMode: 'live',
    activeWorkspaceId: starter.workspaces[0].id,
    activeDocumentId: starter.documents[0].id,
  };

  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) {
      try {
        localStorage.setItem(`${BENCHMARK_SEEDED_PREFIX}local`, '1');
        localStorage.setItem(`${SHOWCASE_SEEDED_PREFIX}local`, '1');
        localStorage.setItem(`${WELCOME_RENAMED_PREFIX}local`, '1');
      } catch {
        // Ignore storage restrictions
      }
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<LocalSnapshot>;
    if (!parsed.workspaces?.length || !parsed.documents?.length) return fallback;

    let docs = parsed.documents;
    try {
      const localMarker = `${BENCHMARK_SEEDED_PREFIX}local`;
      if (!localStorage.getItem(localMarker)) {
        if (!docs.some((d) => d.id === 'doc_syntax_benchmark')) {
          const fieldNotesWs =
            parsed.workspaces.find((w) => w.name.trim().toLowerCase() === 'field notes') ||
            parsed.workspaces[0];
          if (fieldNotesWs) {
            docs = [...docs, createSyntaxBenchmarkDocument('local', fieldNotesWs.id)];
          }
        }
        localStorage.setItem(localMarker, '1');
      }
      const showcaseMarker = `${SHOWCASE_SEEDED_PREFIX}local`;
      if (!localStorage.getItem(showcaseMarker)) {
        if (!docs.some((d) => d.id === 'doc_nabla_showcase')) {
          const fieldNotesWs =
            parsed.workspaces.find((w) => w.name.trim().toLowerCase() === 'field notes') ||
            parsed.workspaces[0];
          if (fieldNotesWs) {
            docs = [...docs, createVectorCalculusShowcaseDocument('local', fieldNotesWs.id)];
          }
        }
        localStorage.setItem(showcaseMarker, '1');
      }
      const welcomeMarker = `${WELCOME_RENAMED_PREFIX}local`;
      if (!localStorage.getItem(welcomeMarker)) {
        const starterIds = new Set<string>(LEGACY_STARTER_DOC_IDS_FOR_MIGRATION);
        docs = docs.map((d) => {
          if (!starterIds.has(d.id)) return d;
          const nextTitle =
            d.id === 'doc_welcome_folio' ? migrateLegacyWelcomeTitle(d.title) : null;
          const nextContent = migrateLegacyStarterContent(d.content);
          if (!nextTitle && !nextContent) return d;
          return {
            ...d,
            title: nextTitle ?? d.title,
            content: nextContent ?? d.content,
            updatedAt: Date.now(),
          };
        });
        localStorage.setItem(welcomeMarker, '1');
      }
    } catch {
      // Ignore storage restrictions
    }

    return {
      workspaces: parsed.workspaces,
      folders: sortFoldersAlphabetically(parsed.folders || []),
      documents: sortDocumentsAlphabetically(docs),
      plugins: parsed.plugins?.length ? parsed.plugins : starter.plugins,
      theme:
        cachedPrefs.theme ||
        (isValidThemeMode(parsed.theme) ? parsed.theme : 'light'),
      accentPalette:
        cachedPrefs.accentPalette ||
        (isAccentPaletteId(parsed.accentPalette) ? parsed.accentPalette : 'amber'),
      proseFont:
        cachedPrefs.proseFont ||
        (isValidProseFont(parsed.proseFont) ? parsed.proseFont : 'serif'),
      editorMode: parsed.editorMode || 'live',
      activeWorkspaceId: parsed.activeWorkspaceId || parsed.workspaces[0].id,
      activeDocumentId: parsed.activeDocumentId || docs[0].id,
    };
  } catch {
    return fallback;
  }
}

export const FolioProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialBootstrap = useMemo(() => {
    const localSnap = loadLocalSnapshot();
    const cloudCache = loadCloudBootCache();
    if (cloudCache) {
      return {
        fromCloudCache: true,
        snapshot: {
          ...localSnap,
          workspaces: cloudCache.workspaces,
          folders: cloudCache.folders,
          documents: cloudCache.documents,
          plugins: cloudCache.plugins.length ? cloudCache.plugins : localSnap.plugins,
          activeWorkspaceId: cloudCache.activeWorkspaceId,
          activeDocumentId: cloudCache.activeDocumentId,
        },
      };
    }
    return { fromCloudCache: false, snapshot: localSnap };
  }, []);
  const initialLocal = initialBootstrap.snapshot;
  const bootedFromCloudCacheRef = useRef<boolean>(initialBootstrap.fromCloudCache);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('local');
  const [isRemoteSyncing, setIsRemoteSyncing] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [workspaces, setWorkspaces] = useState<Workspace[]>(initialLocal.workspaces);
  const [folders, setFolders] = useState<Folder[]>(initialLocal.folders);
  const [documents, setDocuments] = useState<MarkdownDocument[]>(initialLocal.documents);
  const [plugins, setPlugins] = useState<SyntaxPlugin[]>(initialLocal.plugins);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(
    initialLocal.activeWorkspaceId
  );
  const [activeDocumentId, setActiveDocumentId] = useState<string>(initialLocal.activeDocumentId);

  const [theme, setThemeState] = useState<ThemeMode>(initialLocal.theme);
  const [accentPalette, setAccentPaletteState] = useState<AccentPaletteId>(
    initialLocal.accentPalette
  );
  const [proseFont, setProseFontState] = useState<ProseFont>(initialLocal.proseFont);
  const [editorMode, setEditorMode] = useState<EditorMode>(initialLocal.editorMode);
  const [showNoteMeta, setShowNoteMetaState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('folio_show_note_meta') === 'true';
    } catch {
      return false;
    }
  });
  const setShowNoteMeta = useCallback((show: boolean) => {
    setShowNoteMetaState(show);
    try {
      localStorage.setItem('folio_show_note_meta', String(show));
    } catch {
      // Ignore storage restrictions
    }
  }, []);
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches
  );

  const dirtyDocTimers = useRef<Map<string, number>>(new Map());
  const dirtyDocMaxWaitTimers = useRef<Map<string, number>>(new Map());
  const pendingContents = useRef<Map<string, string>>(new Map());
  const pendingCreatedWorkspacesRef = useRef<Map<string, Workspace>>(new Map());
  const pendingCreatedFoldersRef = useRef<Map<string, Folder>>(new Map());
  const pendingCreatedDocsRef = useRef<Map<string, MarkdownDocument>>(new Map());
  const pendingDocCreatePromisesRef = useRef<Map<string, Promise<void>>>(new Map());
  const [dirtyDocIds, setDirtyDocIds] = useState<Record<string, boolean>>({});
  const [linkBackStack, setLinkBackStack] = useState<Array<{ workspaceId: string; docId: string }>>(
    []
  );
  const toastTimerRef = useRef<number | null>(null);
  const remoteSyncTimerRef = useRef<number | null>(null);
  const latestCloudCacheRef = useRef<CloudBootCache | null>(null);
  const cloudCacheTimerRef = useRef<number | null>(null);
  const latestLocalSnapshotRef = useRef<LocalSnapshot | null>(null);
  const localSnapshotTimerRef = useRef<number | null>(null);
  const documentsRef = useRef<MarkdownDocument[]>(documents);
  documentsRef.current = documents;
  const prefsRef = useRef<{
    theme: ThemeMode;
    accentPalette: AccentPaletteId;
    proseFont: ProseFont;
  }>({
    theme,
    accentPalette,
    proseFont,
  });
  prefsRef.current = { theme, accentPalette, proseFont };
  const lastLocalPrefWriteAtRef = useRef<number>(0);
  const cloudDocsHydratedRef = useRef<boolean>(false);
  const docHistoryRef = useRef<
    Record<string, { past: string[]; future: string[]; lastPushAt: number }>
  >({});
  const [historyTick, setHistoryTick] = useState(0);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(null), 3200);
  }, []);

  const pulseRemoteSync = useCallback(() => {
    setIsRemoteSyncing(true);
    if (remoteSyncTimerRef.current) window.clearTimeout(remoteSyncTimerRef.current);
    remoteSyncTimerRef.current = window.setTimeout(() => {
      setIsRemoteSyncing(false);
    }, 850);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const resolvedDark = theme === 'dark' || (theme === 'system' && systemDark);
  const resolvedSepia = theme === 'sepia';

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolvedDark);
    root.classList.toggle('sepia', resolvedSepia);
    root.style.colorScheme = resolvedDark ? 'dark' : 'light';
    root.setAttribute('data-accent', accentPalette);
    saveCachedPreferences({ theme, accentPalette, proseFont });

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute(
        'content',
        resolvedDark ? '#0E0F12' : resolvedSepia ? '#F5EFE2' : '#FAFAFA'
      );
    }
  }, [accentPalette, proseFont, resolvedDark, resolvedSepia, theme]);

  // Persist last active workspace & note across refreshes (signed-in and signed-out)
  useEffect(() => {
    if (!authReady) return;
    if (user && !cloudDocsHydratedRef.current) return;
    if (!activeWorkspaceId && !activeDocumentId) return;
    saveLastActiveSelection(user ? user.uid : 'local', {
      workspaceId: activeWorkspaceId,
      documentId: activeDocumentId,
    });
  }, [authReady, user, activeWorkspaceId, activeDocumentId]);

  const flushLocalStorageCachesNow = useCallback(() => {
    if (cloudCacheTimerRef.current) {
      window.clearTimeout(cloudCacheTimerRef.current);
      cloudCacheTimerRef.current = null;
    }
    if (latestCloudCacheRef.current) {
      saveCloudBootCache(latestCloudCacheRef.current);
    }

    if (localSnapshotTimerRef.current) {
      window.clearTimeout(localSnapshotTimerRef.current);
      localSnapshotTimerRef.current = null;
    }
    if (latestLocalSnapshotRef.current) {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(latestLocalSnapshotRef.current));
      } catch {
        // Ignore quota errors on localStorage
      }
    }
  }, []);

  // Cache signed-in cloud workspace locally (debounced) for instant zero-flash reload onto the last note
  useEffect(() => {
    if (!authReady || !user || !cloudDocsHydratedRef.current) return;
    if (workspaces.length === 0 || documents.length === 0) return;
    const payload: CloudBootCache = {
      uid: user.uid,
      workspaces,
      folders,
      documents,
      plugins,
      activeWorkspaceId,
      activeDocumentId,
    };
    latestCloudCacheRef.current = payload;
    if (cloudCacheTimerRef.current) window.clearTimeout(cloudCacheTimerRef.current);
    cloudCacheTimerRef.current = window.setTimeout(() => {
      cloudCacheTimerRef.current = null;
      if (latestCloudCacheRef.current) {
        saveCloudBootCache(latestCloudCacheRef.current);
      }
    }, LOCAL_PERSIST_DEBOUNCE_MS);
  }, [
    authReady,
    user,
    workspaces,
    folders,
    documents,
    plugins,
    activeWorkspaceId,
    activeDocumentId,
  ]);

  // Persist local snapshot when signed out (debounced)
  useEffect(() => {
    if (!authReady || user) return;
    const snap: LocalSnapshot = {
      workspaces,
      folders,
      documents,
      plugins,
      theme,
      accentPalette,
      proseFont,
      editorMode,
      activeWorkspaceId,
      activeDocumentId,
    };
    latestLocalSnapshotRef.current = snap;
    if (localSnapshotTimerRef.current) window.clearTimeout(localSnapshotTimerRef.current);
    localSnapshotTimerRef.current = window.setTimeout(() => {
      localSnapshotTimerRef.current = null;
      if (!latestLocalSnapshotRef.current) return;
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(latestLocalSnapshotRef.current));
      } catch {
        // Ignore quota errors on localStorage
      }
    }, LOCAL_PERSIST_DEBOUNCE_MS);
  }, [
    authReady,
    user,
    workspaces,
    folders,
    documents,
    plugins,
    theme,
    accentPalette,
    proseFont,
    editorMode,
    activeWorkspaceId,
    activeDocumentId,
  ]);

  const ensureCloudSeeded = useCallback(async (uid: string): Promise<'seeded' | 'deferred'> => {
    const wsPath = `users/${uid}/workspaces`;
    const prefRef = doc(db, `users/${uid}/preferences`, 'default');
    try {
      const wsQuery = query(collection(db, wsPath), where('ownerId', '==', uid));
      let existingWs = await getDocs(wsQuery);
      if (existingWs.empty && existingWs.metadata.fromCache) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return 'deferred';
        }
        existingWs = await getDocsFromServer(wsQuery);
      }

      if (!existingWs.empty) {
        const existingPref = await getDoc(prefRef);
        if (!existingPref.exists()) {
          await setDoc(prefRef, {
            ownerId: uid,
            theme: prefsRef.current.theme,
            accentPalette: prefsRef.current.accentPalette,
            proseFont: prefsRef.current.proseFont,
            updatedAt: serverTimestamp(),
          });
        }

        const benchmarkMarker = `${BENCHMARK_SEEDED_PREFIX}${uid}`;
        let alreadySeededLocal = false;
        try {
          alreadySeededLocal = localStorage.getItem(benchmarkMarker) === '1';
        } catch {
          alreadySeededLocal = false;
        }

        if (!alreadySeededLocal) {
          const benchmarkRef = doc(db, `users/${uid}/documents`, 'doc_syntax_benchmark');
          const existingBenchmark = await getDoc(benchmarkRef);
          if (!existingBenchmark.exists()) {
            const fieldNotesWs =
              existingWs.docs.find(
                (w) => String(w.data().name || '').trim().toLowerCase() === 'field notes'
              ) || existingWs.docs[0];
            if (fieldNotesWs) {
              const benchDoc = createSyntaxBenchmarkDocument(uid, fieldNotesWs.id);
              await setDoc(benchmarkRef, {
                id: benchDoc.id,
                ownerId: uid,
                workspaceId: fieldNotesWs.id,
                folderId: '',
                title: benchDoc.title.slice(0, 160),
                content: benchDoc.content.slice(0, 250000),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
          try {
            localStorage.setItem(benchmarkMarker, '1');
          } catch {
            // Ignore storage restrictions
          }
        }

        const showcaseMarker = `${SHOWCASE_SEEDED_PREFIX}${uid}`;
        let showcaseSeededLocal = false;
        try {
          showcaseSeededLocal = localStorage.getItem(showcaseMarker) === '1';
        } catch {
          showcaseSeededLocal = false;
        }

        if (!showcaseSeededLocal) {
          const showcaseRef = doc(db, `users/${uid}/documents`, 'doc_nabla_showcase');
          const existingShowcase = await getDoc(showcaseRef);
          if (!existingShowcase.exists()) {
            const fieldNotesWs =
              existingWs.docs.find(
                (w) => String(w.data().name || '').trim().toLowerCase() === 'field notes'
              ) || existingWs.docs[0];
            if (fieldNotesWs) {
              const showcaseDoc = createVectorCalculusShowcaseDocument(uid, fieldNotesWs.id);
              await setDoc(showcaseRef, {
                id: showcaseDoc.id,
                ownerId: uid,
                workspaceId: fieldNotesWs.id,
                folderId: '',
                title: showcaseDoc.title.slice(0, 160),
                content: showcaseDoc.content.slice(0, 250000),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
          try {
            localStorage.setItem(showcaseMarker, '1');
          } catch {
            // Ignore storage restrictions
          }
        }

        const welcomeMarker = `${WELCOME_RENAMED_PREFIX}${uid}`;
        let welcomeMigratedLocal = false;
        try {
          welcomeMigratedLocal = localStorage.getItem(welcomeMarker) === '1';
        } catch {
          welcomeMigratedLocal = false;
        }

        if (!welcomeMigratedLocal) {
          for (const starterDocId of LEGACY_STARTER_DOC_IDS_FOR_MIGRATION) {
            const docRef = doc(db, `users/${uid}/documents`, starterDocId);
            const snap = await getDoc(docRef);
            if (!snap.exists()) continue;
            const data = snap.data();
            const curTitle = typeof data.title === 'string' ? data.title : '';
            const curContent = typeof data.content === 'string' ? data.content : '';
            const nextTitle =
              starterDocId === 'doc_welcome_folio' ? migrateLegacyWelcomeTitle(curTitle) : null;
            const nextContent = migrateLegacyStarterContent(curContent);
            if (!nextTitle && !nextContent) continue;
            const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
            if (nextTitle) patch.title = nextTitle.slice(0, 160);
            if (nextContent) patch.content = nextContent.slice(0, 250000);
            await updateDoc(docRef, patch);
          }
          try {
            localStorage.setItem(welcomeMarker, '1');
          } catch {
            // Ignore storage restrictions
          }
        }
        return 'seeded';
      }

      const starter = createStarterDataset(uid);
      const batch = writeBatch(db);

      for (const ws of starter.workspaces) {
        batch.set(doc(db, `users/${uid}/workspaces`, ws.id), {
          id: ws.id,
          ownerId: uid,
          name: ws.name.slice(0, 80),
          sourceType: ws.sourceType,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const fld of starter.folders) {
        batch.set(doc(db, `users/${uid}/folders`, fld.id), {
          id: fld.id,
          ownerId: uid,
          workspaceId: fld.workspaceId,
          parentFolderId: fld.parentFolderId,
          name: fld.name.slice(0, 80),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const d of starter.documents) {
        batch.set(doc(db, `users/${uid}/documents`, d.id), {
          id: d.id,
          ownerId: uid,
          workspaceId: d.workspaceId,
          folderId: d.folderId,
          title: d.title.slice(0, 160),
          content: d.content.slice(0, 250000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const p of starter.plugins) {
        batch.set(doc(db, `users/${uid}/plugins`, p.id), {
          id: p.id,
          ownerId: uid,
          name: p.name.slice(0, 60),
          description: p.description.slice(0, 200),
          scope: p.scope,
          pattern: p.pattern.slice(0, 300),
          flags: p.flags.slice(0, 10),
          templateType: p.templateType,
          accentColor: p.accentColor,
          labelPrefix: p.labelPrefix.slice(0, 40),
          enabled: p.enabled,
          isBuiltIn: p.isBuiltIn,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(prefRef, {
        ownerId: uid,
        theme: prefsRef.current.theme,
        accentPalette: prefsRef.current.accentPalette,
        proseFont: prefsRef.current.proseFont,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      try {
        localStorage.setItem(`${BENCHMARK_SEEDED_PREFIX}${uid}`, '1');
        localStorage.setItem(`${SHOWCASE_SEEDED_PREFIX}${uid}`, '1');
        localStorage.setItem(`${WELCOME_RENAMED_PREFIX}${uid}`, '1');
      } catch {
        // Ignore storage restrictions
      }
      return 'seeded';
    } catch (error) {
      if (isTransientFirestoreError(error)) {
        return 'deferred';
      }
      handleFirestoreError(error, OperationType.WRITE, wsPath);
    }
  }, []);

  useEffect(() => {
    let unsubWs: (() => void) | null = null;
    let unsubFolders: (() => void) | null = null;
    let unsubDocs: (() => void) | null = null;
    let unsubPlugins: (() => void) | null = null;
    let unsubPrefs: (() => void) | null = null;
    let removeOnlineRetry: (() => void) | null = null;

    const cleanupListeners = () => {
      unsubWs?.();
      unsubFolders?.();
      unsubDocs?.();
      unsubPlugins?.();
      unsubPrefs?.();
      removeOnlineRetry?.();
      unsubWs = null;
      unsubFolders = null;
      unsubDocs = null;
      unsubPlugins = null;
      unsubPrefs = null;
      removeOnlineRetry = null;
    };

    const unsubAuth = onAuthStateChanged(auth, async (nextUser) => {
      cleanupListeners();
      pendingCreatedWorkspacesRef.current.clear();
      pendingCreatedFoldersRef.current.clear();
      pendingCreatedDocsRef.current.clear();
      pendingDocCreatePromisesRef.current.clear();
      cloudDocsHydratedRef.current = false;
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        if (bootedFromCloudCacheRef.current) {
          bootedFromCloudCacheRef.current = false;
          clearCloudBootCache();
          const localSnap = loadLocalSnapshot();
          setWorkspaces(localSnap.workspaces);
          setFolders(localSnap.folders);
          setDocuments(localSnap.documents);
          setPlugins(localSnap.plugins);
          setActiveWorkspaceId(localSnap.activeWorkspaceId);
          setActiveDocumentId(localSnap.activeDocumentId);
        }
        setSyncStatus('local');
        setDirtyDocIds({});
        setLinkBackStack([]);
        return;
      }

      setAuthError(null);
      setSyncStatus('syncing');

      try {
        const seedResult = await ensureCloudSeeded(nextUser.uid);
        if (seedResult === 'deferred' && typeof window !== 'undefined') {
          const retrySeed = () => {
            void ensureCloudSeeded(nextUser.uid);
          };
          window.addEventListener('online', retrySeed, { once: true });
          removeOnlineRetry = () => window.removeEventListener('online', retrySeed);
        }
      } catch (err) {
        if (!isTransientFirestoreError(err)) {
          const msg = err instanceof Error ? err.message : 'Cloud initialization failed';
          setAuthError(msg);
          setSyncStatus('error');
          return;
        }
      }

      const uid = nextUser.uid;
      const wsPath = `users/${uid}/workspaces`;
      const foldersPath = `users/${uid}/folders`;
      const docsPath = `users/${uid}/documents`;
      const pluginsPath = `users/${uid}/plugins`;
      const prefsPath = `users/${uid}/preferences`;

      let wsInitialized = false;
      let foldersInitialized = false;
      let docsInitialized = false;
      let pluginsInitialized = false;
      let prefsInitialized = false;
      let wsRestoredFromStorage = false;
      let docRestoredFromStorage = false;
      const savedActive = loadLastActiveSelection(uid);

      unsubWs = onSnapshot(
        query(collection(db, wsPath), where('ownerId', '==', uid)),
        (snap) => {
          if (wsInitialized && !snap.metadata.hasPendingWrites && !snap.metadata.fromCache) {
            pulseRemoteSync();
          }
          wsInitialized = true;

          const seenWsIds = new Set<string>();
          const list: Workspace[] = snap.docs.map((d) => {
            seenWsIds.add(d.id);
            pendingCreatedWorkspacesRef.current.delete(d.id);
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || uid),
              name: String(data.name || 'Workspace'),
              sourceType: data.sourceType === 'local-import' ? 'local-import' : 'cloud',
              createdAt: toMillis(data.createdAt),
              updatedAt: toMillis(data.updatedAt),
            } as Workspace;
          });
          for (const pendingWs of pendingCreatedWorkspacesRef.current.values()) {
            if (!seenWsIds.has(pendingWs.id)) {
              list.push(pendingWs);
            }
          }
          list.sort((a, b) => a.createdAt - b.createdAt);

          setWorkspaces(list);
          setActiveWorkspaceId((prev) => {
            if (!wsRestoredFromStorage && list.length > 0) {
              wsRestoredFromStorage = true;
              if (savedActive?.workspaceId && list.some((w) => w.id === savedActive.workspaceId)) {
                return savedActive.workspaceId;
              }
            }
            return list.some((w) => w.id === prev) ? prev : list[0]?.id || '';
          });
          setSyncStatus('synced');
        },
        (error) => {
          if (isTransientFirestoreError(error)) {
            setSyncStatus('local');
            return;
          }
          setSyncStatus('error');
          setAuthError(error.message);
          handleFirestoreError(error, OperationType.LIST, wsPath);
        }
      );

      unsubFolders = onSnapshot(
        query(collection(db, foldersPath), where('ownerId', '==', uid)),
        (snap) => {
          if (foldersInitialized && !snap.metadata.hasPendingWrites && !snap.metadata.fromCache) {
            pulseRemoteSync();
          }
          foldersInitialized = true;

          const seenFolderIds = new Set<string>();
          const rawFolders: Folder[] = snap.docs.map((d) => {
            seenFolderIds.add(d.id);
            pendingCreatedFoldersRef.current.delete(d.id);
            const data = d.data();
            return {
              id: d.id,
              ownerId: String(data.ownerId || uid),
              workspaceId: String(data.workspaceId || ''),
              parentFolderId: String(data.parentFolderId || ''),
              name: String(data.name || 'Folder'),
              createdAt: toMillis(data.createdAt),
              updatedAt: toMillis(data.updatedAt),
            };
          });
          for (const pendingFolder of pendingCreatedFoldersRef.current.values()) {
            if (!seenFolderIds.has(pendingFolder.id)) {
              rawFolders.push(pendingFolder);
            }
          }
          setFolders(sortFoldersAlphabetically(rawFolders));
        },
        (error) => {
          if (isTransientFirestoreError(error)) return;
          setAuthError(error.message);
          handleFirestoreError(error, OperationType.LIST, foldersPath);
        }
      );

      unsubDocs = onSnapshot(
        query(collection(db, docsPath), where('ownerId', '==', uid)),
        (snap) => {
          if (docsInitialized && !snap.metadata.hasPendingWrites && !snap.metadata.fromCache) {
            pulseRemoteSync();
          }
          docsInitialized = true;

          const seenDocIds = new Set<string>();
          const rawDocs: MarkdownDocument[] = snap.docs.map((d) => {
            seenDocIds.add(d.id);
            pendingCreatedDocsRef.current.delete(d.id);
            const data = d.data();
            const pending = pendingContents.current.get(d.id);
            return {
              id: d.id,
              ownerId: String(data.ownerId || uid),
              workspaceId: String(data.workspaceId || ''),
              folderId: String(data.folderId || ''),
              title: String(data.title || 'Untitled'),
              content: pending !== undefined ? pending : String(data.content || ''),
              createdAt: toMillis(data.createdAt),
              updatedAt: toMillis(data.updatedAt),
            };
          });
          for (const pendingDoc of pendingCreatedDocsRef.current.values()) {
            if (!seenDocIds.has(pendingDoc.id)) {
              const pendingText = pendingContents.current.get(pendingDoc.id);
              rawDocs.push(
                pendingText !== undefined ? { ...pendingDoc, content: pendingText } : pendingDoc
              );
            }
          }
          const list = sortDocumentsAlphabetically(rawDocs);

          setDocuments(list);
          if (!docRestoredFromStorage && list.length > 0) {
            docRestoredFromStorage = true;
            cloudDocsHydratedRef.current = true;
            const restoredDoc = savedActive?.documentId
              ? list.find((docItem) => docItem.id === savedActive.documentId)
              : undefined;
            if (restoredDoc) {
              setActiveDocumentId(restoredDoc.id);
              if (restoredDoc.workspaceId) {
                setActiveWorkspaceId(restoredDoc.workspaceId);
              }
            } else {
              setActiveDocumentId((prev) =>
                list.some((docItem) => docItem.id === prev) ? prev : list[0]?.id || ''
              );
            }
          } else {
            if (list.length > 0) cloudDocsHydratedRef.current = true;
            setActiveDocumentId((prev) =>
              list.some((docItem) => docItem.id === prev) ? prev : list[0]?.id || ''
            );
          }
          setSyncStatus('synced');
        },
        (error) => {
          if (isTransientFirestoreError(error)) {
            setSyncStatus('local');
            return;
          }
          setSyncStatus('error');
          setAuthError(error.message);
          handleFirestoreError(error, OperationType.LIST, docsPath);
        }
      );

      unsubPlugins = onSnapshot(
        query(collection(db, pluginsPath), where('ownerId', '==', uid)),
        (snap) => {
          if (pluginsInitialized && !snap.metadata.hasPendingWrites && !snap.metadata.fromCache) {
            pulseRemoteSync();
          }
          pluginsInitialized = true;

          const list: SyntaxPlugin[] = snap.docs
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                ownerId: String(data.ownerId || uid),
                name: String(data.name || 'Plugin'),
                description: String(data.description || ''),
                scope: data.scope === 'block' ? 'block' : 'inline',
                pattern: String(data.pattern || ''),
                flags: String(data.flags || 'g'),
                templateType: data.templateType || 'badge',
                accentColor: data.accentColor || 'blue',
                labelPrefix: String(data.labelPrefix || ''),
                enabled: Boolean(data.enabled),
                isBuiltIn: Boolean(data.isBuiltIn),
                createdAt: toMillis(data.createdAt),
                updatedAt: toMillis(data.updatedAt),
              } as SyntaxPlugin;
            })
            .sort(
              (a, b) =>
                Number(b.isBuiltIn) - Number(a.isBuiltIn) || a.name.localeCompare(b.name)
            );
          if (list.length > 0) setPlugins(list);
        },
        (error) => {
          if (isTransientFirestoreError(error)) return;
          setAuthError(error.message);
          handleFirestoreError(error, OperationType.LIST, pluginsPath);
        }
      );

      unsubPrefs = onSnapshot(
        doc(db, prefsPath, 'default'),
        (snap) => {
          const isOwnRecentWrite = Date.now() - lastLocalPrefWriteAtRef.current < 2500;
          if (
            prefsInitialized &&
            !snap.metadata.hasPendingWrites &&
            !snap.metadata.fromCache &&
            !isOwnRecentWrite
          ) {
            pulseRemoteSync();
          }
          prefsInitialized = true;

          if (!snap.exists()) return;
          const data = snap.data();
          const nextPrefs = { ...prefsRef.current };

          if (isValidThemeMode(data.theme)) {
            nextPrefs.theme = data.theme;
            setThemeState(data.theme);
          }
          if (isAccentPaletteId(data.accentPalette)) {
            nextPrefs.accentPalette = data.accentPalette;
            setAccentPaletteState(data.accentPalette);
          }
          if (isValidProseFont(data.proseFont)) {
            nextPrefs.proseFont = data.proseFont;
            setProseFontState(data.proseFont);
          }

          prefsRef.current = nextPrefs;
          saveCachedPreferences(nextPrefs);
        },
        (error) => {
          if (isTransientFirestoreError(error)) {
            setSyncStatus('local');
            return;
          }
          console.error('Preferences listener error:', error);
          setSyncStatus('error');
          setAuthError(error.message);
        }
      );
    });

    return () => {
      cleanupListeners();
      unsubAuth();
    };
  }, [ensureCloudSeeded, pulseRemoteSync]);

  const persistPreferences = useCallback(
    async (
      patch: Partial<{
        theme: ThemeMode;
        accentPalette: AccentPaletteId;
        proseFont: ProseFont;
      }>
    ) => {
      const next = {
        theme: patch.theme ?? prefsRef.current.theme,
        accentPalette: patch.accentPalette ?? prefsRef.current.accentPalette,
        proseFont: patch.proseFont ?? prefsRef.current.proseFont,
      };
      prefsRef.current = next;
      if (patch.theme !== undefined) setThemeState(next.theme);
      if (patch.accentPalette !== undefined) setAccentPaletteState(next.accentPalette);
      if (patch.proseFont !== undefined) setProseFontState(next.proseFont);
      saveCachedPreferences(next);

      if (!user) return;

      lastLocalPrefWriteAtRef.current = Date.now();
      const ref = doc(db, `users/${user.uid}/preferences`, 'default');
      try {
        setSyncStatus('syncing');
        await setDoc(
          ref,
          {
            ownerId: user.uid,
            theme: next.theme,
            accentPalette: next.accentPalette,
            proseFont: next.proseFont,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        setSyncStatus('synced');
      } catch (err) {
        if (isTransientFirestoreError(err)) {
          setSyncStatus('local');
          return;
        }
        console.error('Failed to sync preferences:', err);
        setSyncStatus('error');
        setAuthError(err instanceof Error ? err.message : 'Could not sync appearance settings');
        showToast('Could not sync appearance settings');
      }
    },
    [showToast, user]
  );

  const setTheme = useCallback(
    (mode: ThemeMode) => {
      void persistPreferences({ theme: mode });
    },
    [persistPreferences]
  );

  const setAccentPalette = useCallback(
    (palette: AccentPaletteId) => {
      void persistPreferences({ accentPalette: palette });
    },
    [persistPreferences]
  );

  const setProseFont = useCallback(
    (font: ProseFont) => {
      void persistPreferences({ proseFont: font });
    },
    [persistPreferences]
  );

  const clearDocSyncTimers = useCallback((docId: string) => {
    const idleTimer = dirtyDocTimers.current.get(docId);
    if (idleTimer) {
      window.clearTimeout(idleTimer);
      dirtyDocTimers.current.delete(docId);
    }
    const maxWaitTimer = dirtyDocMaxWaitTimers.current.get(docId);
    if (maxWaitTimer) {
      window.clearTimeout(maxWaitTimer);
      dirtyDocMaxWaitTimers.current.delete(docId);
    }
  }, []);

  const flushPendingDoc = useCallback(
    async (docId: string): Promise<boolean> => {
      clearDocSyncTimers(docId);
      const pending = pendingContents.current.get(docId);
      if (pending === undefined) return false;

      if (!user) {
        pendingContents.current.delete(docId);
        setDirtyDocIds((prev) => {
          if (!prev[docId]) return prev;
          const next = { ...prev };
          delete next[docId];
          return next;
        });
        return false;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setDirtyDocIds((prev) => (prev[docId] ? prev : { ...prev, [docId]: true }));
        setSyncStatus('local');
        return false;
      }

      const pendingCreate = pendingDocCreatePromisesRef.current.get(docId);
      if (pendingCreate) {
        try {
          await pendingCreate;
        } catch {
          return false;
        }
      }

      pendingContents.current.delete(docId);
      const path = `users/${user.uid}/documents/${docId}`;
      try {
        setSyncStatus('syncing');
        await updateDoc(doc(db, `users/${user.uid}/documents`, docId), {
          content: pending.slice(0, 250000),
          updatedAt: serverTimestamp(),
        });
        if (!pendingContents.current.has(docId)) {
          setDirtyDocIds((prev) => {
            if (!prev[docId]) return prev;
            const next = { ...prev };
            delete next[docId];
            return next;
          });
        }
        if (pendingContents.current.size === 0) {
          setSyncStatus('synced');
        }
        return true;
      } catch (err) {
        if (!pendingContents.current.has(docId)) {
          pendingContents.current.set(docId, pending);
        }
        setDirtyDocIds((prev) => (prev[docId] ? prev : { ...prev, [docId]: true }));
        if (isTransientFirestoreError(err)) {
          setSyncStatus('local');
          return false;
        }
        setSyncStatus('error');
        handleFirestoreError(err, OperationType.UPDATE, path);
        return false;
      }
    },
    [clearDocSyncTimers, user]
  );

  const flushDocumentNow = useCallback(
    async (docId: string): Promise<void> => {
      await flushPendingDoc(docId);
    },
    [flushPendingDoc]
  );

  const applyRestoredDocumentContent = useCallback(
    (docId: string, content: string) => {
      const bounded = content.slice(0, 250000);
      clearDocSyncTimers(docId);
      pendingContents.current.delete(docId);
      setDirtyDocIds((prev) => {
        if (!prev[docId]) return prev;
        const next = { ...prev };
        delete next[docId];
        return next;
      });
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, content: bounded, updatedAt: Date.now() } : d))
      );
      if (pendingContents.current.size === 0 && user) {
        setSyncStatus('synced');
      }
    },
    [clearDocSyncTimers, user]
  );

  const flushAllPendingDocs = useCallback(async (): Promise<number> => {
    const ids = Array.from(pendingContents.current.keys());
    if (ids.length === 0) return 0;
    let flushed = 0;
    for (const id of ids) {
      const ok = await flushPendingDoc(id);
      if (ok) flushed += 1;
    }
    return flushed;
  }, [flushPendingDoc]);

  const runBackgroundMediaSync = useCallback(
    async (showNotification: boolean) => {
      if (!user) return;
      const result = await syncAllPendingMediaAssets({ forceStatusCheck: true });
      if (result.synced > 0 && showNotification) {
        showToast(
          result.synced === 1
            ? 'Synced 1 offline image to cloud'
            : `Synced ${result.synced} offline images to cloud`
        );
      }
    },
    [showToast, user]
  );

  // Persist caches on pagehide/visibilitychange and auto-sync queued notes + offline images when reconnecting
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handlePageHide = () => {
      flushLocalStorageCachesNow();
      if (user && (typeof navigator === 'undefined' || navigator.onLine)) {
        void flushAllPendingDocs();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLocalStorageCachesNow();
        if (user && (typeof navigator === 'undefined' || navigator.onLine)) {
          void flushAllPendingDocs();
        }
      } else if (document.visibilityState === 'visible') {
        if (user && (typeof navigator === 'undefined' || navigator.onLine)) {
          void flushAllPendingDocs();
          void runBackgroundMediaSync(true);
        }
      }
    };

    const handleOnline = () => {
      if (!user) return;
      void flushAllPendingDocs().then((count) => {
        if (count > 0) {
          showToast(count === 1 ? 'Synced offline note changes' : `Synced ${count} offline notes`);
        }
      });
      void runBackgroundMediaSync(true);
    };

    const handleOffline = () => {
      if (user) {
        setSyncStatus('local');
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (user && (typeof navigator === 'undefined' || navigator.onLine)) {
      void runBackgroundMediaSync(true);
    }

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [flushAllPendingDocs, flushLocalStorageCachesNow, runBackgroundMediaSync, showToast, user]);

  // Clean up debounce timers on unmount
  useEffect(() => {
    const idleTimers = dirtyDocTimers.current;
    const maxTimers = dirtyDocMaxWaitTimers.current;
    return () => {
      flushLocalStorageCachesNow();
      idleTimers.forEach((timerId) => window.clearTimeout(timerId));
      idleTimers.clear();
      maxTimers.forEach((timerId) => window.clearTimeout(timerId));
      maxTimers.clear();
    };
  }, [flushLocalStorageCachesNow]);

  const selectWorkspace = useCallback(
    (workspaceId: string) => {
      if (activeDocumentId) void flushPendingDoc(activeDocumentId);
      setLinkBackStack([]);
      setActiveWorkspaceId(workspaceId);
      const firstDoc = documents.find((d) => d.workspaceId === workspaceId);
      setActiveDocumentId(firstDoc?.id || '');
    },
    [activeDocumentId, documents, flushPendingDoc]
  );

  const selectDocument = useCallback(
    (docId: string) => {
      if (activeDocumentId && activeDocumentId !== docId) {
        void flushPendingDoc(activeDocumentId);
      }
      setLinkBackStack([]);
      setActiveDocumentId(docId);
    },
    [activeDocumentId, flushPendingDoc]
  );

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in · Cloud sync enabled');
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const rawMessage = err instanceof Error ? err.message : 'Sign-in failed';
      console.error('Google Sign-In error:', code, rawMessage);
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showToast('Sign-in cancelled');
      } else if (code === 'auth/popup-blocked') {
        const msg = 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
        setAuthError(msg);
        showToast(msg);
      } else if (code === 'auth/unauthorized-domain') {
        const msg = `Domain "${window.location.hostname}" is not authorized in Firebase Auth.`;
        setAuthError(msg);
        showToast(msg);
      } else {
        const msg = code ? `${code}: ${rawMessage}` : rawMessage;
        setAuthError(msg);
        showToast('Sign-in failed — check Settings → Syncing for details');
      }
    }
  }, [showToast]);

  const signOutUser = useCallback(async () => {
    await flushAllPendingDocs();
    if (cloudCacheTimerRef.current) {
      window.clearTimeout(cloudCacheTimerRef.current);
      cloudCacheTimerRef.current = null;
    }
    latestCloudCacheRef.current = null;
    clearCloudBootCache();
    bootedFromCloudCacheRef.current = false;
    await signOut(auth);
    setAuthError(null);
    const localSnap = loadLocalSnapshot();
    setWorkspaces(localSnap.workspaces);
    setFolders(localSnap.folders);
    setDocuments(localSnap.documents);
    setPlugins(localSnap.plugins);
    setActiveWorkspaceId(localSnap.activeWorkspaceId);
    setActiveDocumentId(localSnap.activeDocumentId);
    showToast('Signed out · Switched to local workspace');
  }, [flushAllPendingDocs, showToast]);

  const createWorkspace = useCallback(
    async (rawName: string) => {
      const name = rawName.trim().slice(0, 80);
      if (!name) return;
      const wsId = makeSafeId('ws');
      const docId = makeSafeId('doc');
      const now = Date.now();
      const ownerId = user?.uid || 'local';
      const initialContent = '';
      const newWs: Workspace = {
        id: wsId,
        ownerId,
        name,
        sourceType: 'cloud',
        createdAt: now,
        updatedAt: now,
      };
      const newDoc: MarkdownDocument = {
        id: docId,
        ownerId,
        workspaceId: wsId,
        folderId: '',
        title: 'Overview',
        content: initialContent,
        createdAt: now,
        updatedAt: now,
      };

      if (user) {
        pendingCreatedWorkspacesRef.current.set(wsId, newWs);
        pendingCreatedDocsRef.current.set(docId, newDoc);
      }

      setWorkspaces((prev) => [...prev, newWs]);
      setDocuments((prev) => sortDocumentsAlphabetically([...prev, newDoc]));
      setActiveWorkspaceId(wsId);
      setActiveDocumentId(docId);
      showToast(`Created workspace "${name}"`);

      if (!user) {
        return;
      }

      const batch = writeBatch(db);
      batch.set(doc(db, `users/${user.uid}/workspaces`, wsId), {
        id: wsId,
        ownerId: user.uid,
        name,
        sourceType: 'cloud',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, `users/${user.uid}/documents`, docId), {
        id: docId,
        ownerId: user.uid,
        workspaceId: wsId,
        folderId: '',
        title: 'Overview',
        content: initialContent,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const writePromise = (async () => {
        try {
          await batch.commit();
        } catch (err) {
          if (isTransientFirestoreError(err)) {
            setSyncStatus('local');
            return;
          }
          pendingCreatedWorkspacesRef.current.delete(wsId);
          pendingCreatedDocsRef.current.delete(docId);
          setWorkspaces((prev) => prev.filter((w) => w.id !== wsId));
          setDocuments((prev) => prev.filter((d) => d.id !== docId));
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/workspaces/${wsId}`);
        } finally {
          pendingDocCreatePromisesRef.current.delete(docId);
        }
      })();
      pendingDocCreatePromisesRef.current.set(docId, writePromise);
      await writePromise;
    },
    [showToast, user]
  );

  const renameWorkspace = useCallback(
    async (workspaceId: string, rawName: string) => {
      const name = rawName.trim().slice(0, 80);
      if (!name) return;
      if (!user) {
        setWorkspaces((prev) =>
          prev.map((w) => (w.id === workspaceId ? { ...w, name, updatedAt: Date.now() } : w))
        );
        return;
      }
      const path = `users/${user.uid}/workspaces/${workspaceId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/workspaces`, workspaceId), {
          name,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user]
  );

  const deleteWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaces.length <= 1) {
        showToast('Keep at least one workspace');
        return;
      }
      const wsFolders = folders.filter((f) => f.workspaceId === workspaceId);
      const wsDocs = documents.filter((d) => d.workspaceId === workspaceId);
      const nextWs = workspaces.find((w) => w.id !== workspaceId);

      if (!user) {
        setWorkspaces((prev) => prev.filter((w) => w.id !== workspaceId));
        setFolders((prev) => prev.filter((f) => f.workspaceId !== workspaceId));
        const remainingDocs = documents.filter((d) => d.workspaceId !== workspaceId);
        setDocuments(remainingDocs);
        if (activeWorkspaceId === workspaceId && nextWs) {
          setActiveWorkspaceId(nextWs.id);
          setActiveDocumentId(remainingDocs.find((d) => d.workspaceId === nextWs.id)?.id || '');
        }
        showToast('Workspace removed');
        return;
      }

      for (const d of wsDocs) {
        clearDocSyncTimers(d.id);
        pendingContents.current.delete(d.id);
      }

      if (user.emailVerified && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        await Promise.allSettled(wsDocs.map((d) => deleteNoteCascadeOnServer(d.id)));
      }

      const batch = writeBatch(db);
      for (const d of wsDocs) {
        batch.delete(doc(db, `users/${user.uid}/documents`, d.id));
      }
      for (const f of wsFolders) {
        batch.delete(doc(db, `users/${user.uid}/folders`, f.id));
      }
      batch.delete(doc(db, `users/${user.uid}/workspaces`, workspaceId));
      try {
        await batch.commit();
        if (activeWorkspaceId === workspaceId && nextWs) {
          setActiveWorkspaceId(nextWs.id);
        }
        showToast('Workspace removed');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/workspaces/${workspaceId}`);
      }
    },
    [activeWorkspaceId, clearDocSyncTimers, documents, folders, showToast, user, workspaces]
  );

  const createFolder = useCallback(
    async (rawName: string, parentFolderId = '') => {
      const name = rawName.trim().slice(0, 80);
      if (!name || !activeWorkspaceId) return;
      const folderId = makeSafeId('fld');
      const now = Date.now();
      const ownerId = user?.uid || 'local';
      const newFolder: Folder = {
        id: folderId,
        ownerId,
        workspaceId: activeWorkspaceId,
        parentFolderId,
        name,
        createdAt: now,
        updatedAt: now,
      };

      if (user) {
        pendingCreatedFoldersRef.current.set(folderId, newFolder);
      }
      setFolders((prev) => sortFoldersAlphabetically([...prev, newFolder]));

      if (!user) {
        return;
      }

      const path = `users/${user.uid}/folders/${folderId}`;
      try {
        await setDoc(doc(db, `users/${user.uid}/folders`, folderId), {
          id: folderId,
          ownerId: user.uid,
          workspaceId: activeWorkspaceId,
          parentFolderId,
          name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        if (isTransientFirestoreError(err)) {
          setSyncStatus('local');
          return;
        }
        pendingCreatedFoldersRef.current.delete(folderId);
        setFolders((prev) => prev.filter((f) => f.id !== folderId));
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [activeWorkspaceId, user]
  );

  const renameFolder = useCallback(
    async (folderId: string, rawName: string) => {
      const name = rawName.trim().slice(0, 80);
      if (!name) return;
      const pendingFolder = pendingCreatedFoldersRef.current.get(folderId);
      if (pendingFolder) {
        pendingCreatedFoldersRef.current.set(folderId, {
          ...pendingFolder,
          name,
          updatedAt: Date.now(),
        });
      }
      setFolders((prev) =>
        sortFoldersAlphabetically(
          prev.map((f) => (f.id === folderId ? { ...f, name, updatedAt: Date.now() } : f))
        )
      );
      if (!user) {
        return;
      }
      const path = `users/${user.uid}/folders/${folderId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/folders`, folderId), {
          name,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user]
  );

  const moveFolder = useCallback(
    async (folderId: string, parentFolderId: string) => {
      if (folderId === parentFolderId) return;

      // Prevent moving a folder inside itself or any of its descendants
      let cursor = parentFolderId;
      while (cursor) {
        if (cursor === folderId) {
          showToast('Cannot move a folder inside itself');
          return;
        }
        const parent = folders.find((f) => f.id === cursor);
        cursor = parent?.parentFolderId || '';
      }

      const targetFolder = folders.find((f) => f.id === folderId);
      if (!targetFolder || targetFolder.parentFolderId === parentFolderId) return;

      setFolders((prev) =>
        prev.map((f) =>
          f.id === folderId ? { ...f, parentFolderId, updatedAt: Date.now() } : f
        )
      );

      if (!user) {
        showToast('Folder moved');
        return;
      }

      const path = `users/${user.uid}/folders/${folderId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/folders`, folderId), {
          parentFolderId,
          updatedAt: serverTimestamp(),
        });
        showToast('Folder moved');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [folders, showToast, user]
  );

  const deleteFolder = useCallback(
    async (folderId: string) => {
      const folderIdsToDelete = new Set<string>([folderId]);
      let added = true;
      while (added) {
        added = false;
        for (const f of folders) {
          if (f.parentFolderId && folderIdsToDelete.has(f.parentFolderId) && !folderIdsToDelete.has(f.id)) {
            folderIdsToDelete.add(f.id);
            added = true;
          }
        }
      }
      const affectedDocs = documents.filter((d) => folderIdsToDelete.has(d.folderId));

      if (!user) {
        setFolders((prev) => prev.filter((f) => !folderIdsToDelete.has(f.id)));
        setDocuments((prev) =>
          prev.map((d) => (folderIdsToDelete.has(d.folderId) ? { ...d, folderId: '' } : d))
        );
        showToast('Folder deleted · Notes moved to workspace root');
        return;
      }

      const batch = writeBatch(db);
      for (const d of affectedDocs) {
        batch.update(doc(db, `users/${user.uid}/documents`, d.id), {
          folderId: '',
          updatedAt: serverTimestamp(),
        });
      }
      for (const fId of folderIdsToDelete) {
        batch.delete(doc(db, `users/${user.uid}/folders`, fId));
      }
      try {
        await batch.commit();
        showToast('Folder deleted · Notes moved to workspace root');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/folders/${folderId}`);
      }
    },
    [documents, folders, showToast, user]
  );

  const createDocument = useCallback(
    async (rawTitle: string, folderId = '', initialContent?: string): Promise<string> => {
      const title = rawTitle.trim().slice(0, 160) || 'Untitled Note';
      const docId = makeSafeId('doc');
      const now = Date.now();
      const ownerId = user?.uid || 'local';
      const content = (initialContent ?? '').slice(0, 250000);
      const newDoc: MarkdownDocument = {
        id: docId,
        ownerId,
        workspaceId: activeWorkspaceId,
        folderId,
        title,
        content,
        createdAt: now,
        updatedAt: now,
      };

      if (activeDocumentId) {
        void flushPendingDoc(activeDocumentId);
      }

      if (user) {
        pendingCreatedDocsRef.current.set(docId, newDoc);
      }

      setDocuments((prev) => sortDocumentsAlphabetically([...prev, newDoc]));
      setActiveDocumentId(docId);

      if (!user) {
        return docId;
      }

      const path = `users/${user.uid}/documents/${docId}`;
      const writePromise = (async () => {
        try {
          await setDoc(doc(db, `users/${user.uid}/documents`, docId), {
            id: docId,
            ownerId: user.uid,
            workspaceId: activeWorkspaceId,
            folderId,
            title,
            content,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          if (isTransientFirestoreError(err)) {
            setSyncStatus('local');
            return;
          }
          pendingCreatedDocsRef.current.delete(docId);
          setDocuments((prev) => prev.filter((d) => d.id !== docId));
          handleFirestoreError(err, OperationType.CREATE, path);
        } finally {
          pendingDocCreatePromisesRef.current.delete(docId);
        }
      })();
      pendingDocCreatePromisesRef.current.set(docId, writePromise);
      await writePromise;
      return docId;
    },
    [activeDocumentId, activeWorkspaceId, flushPendingDoc, user]
  );

  const applyContentSnapshot = useCallback(
    (docId: string, content: string) => {
      const bounded = content.slice(0, 250000);
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, content: bounded, updatedAt: Date.now() } : d))
      );

      if (!user) return;

      pendingContents.current.set(docId, bounded);
      setDirtyDocIds((prev) => (prev[docId] ? prev : { ...prev, [docId]: true }));

      const existingIdleTimer = dirtyDocTimers.current.get(docId);
      if (existingIdleTimer) window.clearTimeout(existingIdleTimer);

      const idleTimer = window.setTimeout(() => {
        void flushPendingDoc(docId);
      }, CONTENT_SYNC_DEBOUNCE_MS);
      dirtyDocTimers.current.set(docId, idleTimer);

      if (!dirtyDocMaxWaitTimers.current.has(docId)) {
        const maxWaitTimer = window.setTimeout(() => {
          void flushPendingDoc(docId);
        }, CONTENT_SYNC_MAX_WAIT_MS);
        dirtyDocMaxWaitTimers.current.set(docId, maxWaitTimer);
      }
    },
    [flushPendingDoc, user]
  );

  const updateDocumentContent = useCallback(
    (docId: string, content: string) => {
      const bounded = content.slice(0, 250000);
      const currentDoc = documentsRef.current.find((d) => d.id === docId);
      const prevContent = currentDoc?.content ?? '';

      if (bounded !== prevContent) {
        const now = Date.now();
        const entry = docHistoryRef.current[docId] || { past: [], future: [], lastPushAt: 0 };
        const isLineBoundary =
          bounded.split('\n').length !== prevContent.split('\n').length ||
          Math.abs(bounded.length - prevContent.length) > 8;
        if (entry.past.length === 0 || now - entry.lastPushAt > 650 || isLineBoundary) {
          if (entry.past[entry.past.length - 1] !== prevContent) {
            entry.past = [...entry.past.slice(-99), prevContent];
          }
          entry.lastPushAt = now;
        }
        entry.future = [];
        docHistoryRef.current[docId] = entry;
        setHistoryTick((t) => t + 1);
      }

      applyContentSnapshot(docId, bounded);
    },
    [applyContentSnapshot]
  );

  const undo = useCallback(() => {
    if (!activeDocumentId) return;
    const entry = docHistoryRef.current[activeDocumentId];
    if (!entry || entry.past.length === 0) return;
    const currentDoc = documentsRef.current.find((d) => d.id === activeDocumentId);
    if (!currentDoc) return;

    const prevContent = entry.past[entry.past.length - 1];
    entry.past = entry.past.slice(0, -1);
    entry.future = [...entry.future.slice(-99), currentDoc.content];
    entry.lastPushAt = 0;
    setHistoryTick((t) => t + 1);
    applyContentSnapshot(activeDocumentId, prevContent);
  }, [activeDocumentId, applyContentSnapshot]);

  const redo = useCallback(() => {
    if (!activeDocumentId) return;
    const entry = docHistoryRef.current[activeDocumentId];
    if (!entry || entry.future.length === 0) return;
    const currentDoc = documentsRef.current.find((d) => d.id === activeDocumentId);
    if (!currentDoc) return;

    const nextContent = entry.future[entry.future.length - 1];
    entry.future = entry.future.slice(0, -1);
    entry.past = [...entry.past.slice(-99), currentDoc.content];
    entry.lastPushAt = 0;
    setHistoryTick((t) => t + 1);
    applyContentSnapshot(activeDocumentId, nextContent);
  }, [activeDocumentId, applyContentSnapshot]);

  const renameDocument = useCallback(
    async (docId: string, rawTitle: string) => {
      const title = rawTitle.trim().slice(0, 160) || 'Untitled Note';
      const pendingDoc = pendingCreatedDocsRef.current.get(docId);
      if (pendingDoc) {
        pendingCreatedDocsRef.current.set(docId, {
          ...pendingDoc,
          title,
          updatedAt: Date.now(),
        });
      }
      setDocuments((prev) =>
        sortDocumentsAlphabetically(
          prev.map((d) => (d.id === docId ? { ...d, title, updatedAt: Date.now() } : d))
        )
      );
      if (!user) return;
      const pendingCreate = pendingDocCreatePromisesRef.current.get(docId);
      if (pendingCreate) {
        try {
          await pendingCreate;
        } catch {
          return;
        }
      }
      const path = `users/${user.uid}/documents/${docId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/documents`, docId), {
          title,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user]
  );

  const moveDocument = useCallback(
    async (docId: string, folderId: string) => {
      const target = documentsRef.current.find((d) => d.id === docId);
      if (!target || target.folderId === folderId) return;

      const pendingDoc = pendingCreatedDocsRef.current.get(docId);
      if (pendingDoc) {
        pendingCreatedDocsRef.current.set(docId, {
          ...pendingDoc,
          folderId,
          updatedAt: Date.now(),
        });
      }
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, folderId, updatedAt: Date.now() } : d))
      );
      if (!user) {
        showToast('Note moved');
        return;
      }
      const pendingCreate = pendingDocCreatePromisesRef.current.get(docId);
      if (pendingCreate) {
        try {
          await pendingCreate;
        } catch {
          return;
        }
      }
      const path = `users/${user.uid}/documents/${docId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/documents`, docId), {
          folderId,
          updatedAt: serverTimestamp(),
        });
        showToast('Note moved');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [showToast, user]
  );

  const deleteDocument = useCallback(
    async (docId: string) => {
      const wsDocs = documents.filter((d) => d.workspaceId === activeWorkspaceId && d.id !== docId);
      clearDocSyncTimers(docId);
      pendingContents.current.delete(docId);
      pendingCreatedDocsRef.current.delete(docId);
      setDirtyDocIds((prev) => {
        if (!prev[docId]) return prev;
        const next = { ...prev };
        delete next[docId];
        return next;
      });

      if (!user) {
        setDocuments((prev) => prev.filter((d) => d.id !== docId));
        if (activeDocumentId === docId) setActiveDocumentId(wsDocs[0]?.id || '');
        showToast('Note deleted');
        return;
      }

      const pendingCreate = pendingDocCreatePromisesRef.current.get(docId);
      if (pendingCreate) {
        try {
          await pendingCreate;
        } catch {
          // Proceed with delete attempt regardless
        }
      }

      const path = `users/${user.uid}/documents/${docId}`;
      const isOnlineNow = typeof navigator === 'undefined' || navigator.onLine !== false;

      if (user.emailVerified && isOnlineNow) {
        try {
          await deleteNoteCascadeOnServer(docId);
          setDocuments((prev) => prev.filter((d) => d.id !== docId));
          if (activeDocumentId === docId) setActiveDocumentId(wsDocs[0]?.id || '');
          showToast('Note deleted');
          return;
        } catch (err) {
          // Fall back to direct Firestore delete only on network failure so offline deletes still work.
          if (!(err instanceof TypeError)) {
            showToast(err instanceof Error ? err.message : 'Unable to delete note');
            return;
          }
        }
      }

      try {
        await deleteDoc(doc(db, `users/${user.uid}/documents`, docId));
        if (activeDocumentId === docId) setActiveDocumentId(wsDocs[0]?.id || '');
        showToast('Note deleted');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [activeDocumentId, activeWorkspaceId, clearDocSyncTimers, documents, showToast, user]
  );

  const openWikiLink = useCallback(
    async (targetTitle: string) => {
      const normalized = targetTitle.trim().toLowerCase();
      if (!normalized) return;

      const pushBackEntry = () => {
        if (!activeDocumentId) return;
        setLinkBackStack((prev) => [
          ...prev.slice(-19),
          { workspaceId: activeWorkspaceId, docId: activeDocumentId },
        ]);
      };

      const matchInWs = documents.find(
        (d) => d.workspaceId === activeWorkspaceId && d.title.trim().toLowerCase() === normalized
      );
      if (matchInWs) {
        if (matchInWs.id === activeDocumentId) return;
        pushBackEntry();
        if (activeDocumentId) void flushPendingDoc(activeDocumentId);
        setActiveDocumentId(matchInWs.id);
        return;
      }
      const matchGlobal = documents.find((d) => d.title.trim().toLowerCase() === normalized);
      if (matchGlobal) {
        if (matchGlobal.id === activeDocumentId) return;
        pushBackEntry();
        if (activeDocumentId) void flushPendingDoc(activeDocumentId);
        setActiveWorkspaceId(matchGlobal.workspaceId);
        setActiveDocumentId(matchGlobal.id);
        return;
      }
      pushBackEntry();
      if (activeDocumentId) void flushPendingDoc(activeDocumentId);
      await createDocument(targetTitle.trim(), '');
      showToast(`Created "${targetTitle.trim()}"`);
    },
    [activeDocumentId, activeWorkspaceId, createDocument, documents, flushPendingDoc, showToast]
  );

  const importDirectoryBundle = useCallback(
    async (bundle: ImportedDirectoryBundle) => {
      if (bundle.documents.length === 0 && bundle.folders.length === 0) {
        showToast('No markdown or text files found in that folder');
        return;
      }

      const wsId = makeSafeId('ws');
      const now = Date.now();
      const ownerId = user?.uid || 'local';

      const sortedFolders = [...bundle.folders].sort(
        (a, b) => a.relativePath.split('/').length - b.relativePath.split('/').length
      );
      const pathToFolderId = new Map<string, string>();
      const newFolders: Folder[] = sortedFolders.map((entry) => {
        const id = makeSafeId('fld');
        pathToFolderId.set(entry.relativePath, id);
        return {
          id,
          ownerId,
          workspaceId: wsId,
          parentFolderId: entry.parentRelativePath
            ? pathToFolderId.get(entry.parentRelativePath) || ''
            : '',
          name: entry.name.slice(0, 80),
          createdAt: now,
          updatedAt: now,
        };
      });

      const newDocs: MarkdownDocument[] = bundle.documents.map((docEntry) => ({
        id: makeSafeId('doc'),
        ownerId,
        workspaceId: wsId,
        folderId: docEntry.folderRelativePath
          ? pathToFolderId.get(docEntry.folderRelativePath) || ''
          : '',
        title: docEntry.title.slice(0, 160),
        content: docEntry.content.slice(0, 250000),
        createdAt: now,
        updatedAt: now,
      }));

      const newWs: Workspace = {
        id: wsId,
        ownerId,
        name: bundle.workspaceName.slice(0, 80),
        sourceType: 'local-import',
        createdAt: now,
        updatedAt: now,
      };

      const sortedNewDocs = sortDocumentsAlphabetically(newDocs);

      if (!user) {
        setWorkspaces((prev) => [...prev, newWs]);
        setFolders((prev) => sortFoldersAlphabetically([...prev, ...newFolders]));
        setDocuments((prev) => sortDocumentsAlphabetically([...prev, ...sortedNewDocs]));
        setActiveWorkspaceId(wsId);
        if (sortedNewDocs[0]) setActiveDocumentId(sortedNewDocs[0].id);
        showToast(`Imported "${newWs.name}" (${newDocs.length} notes)`);
        return;
      }

      const batch = writeBatch(db);
      batch.set(doc(db, `users/${user.uid}/workspaces`, wsId), {
        id: wsId,
        ownerId: user.uid,
        name: newWs.name,
        sourceType: 'local-import',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      for (const f of newFolders) {
        batch.set(doc(db, `users/${user.uid}/folders`, f.id), {
          id: f.id,
          ownerId: user.uid,
          workspaceId: wsId,
          parentFolderId: f.parentFolderId,
          name: f.name,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const d of newDocs) {
        batch.set(doc(db, `users/${user.uid}/documents`, d.id), {
          id: d.id,
          ownerId: user.uid,
          workspaceId: wsId,
          folderId: d.folderId,
          title: d.title,
          content: d.content,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      try {
        await batch.commit();
        setActiveWorkspaceId(wsId);
        if (sortedNewDocs[0]) setActiveDocumentId(sortedNewDocs[0].id);
        showToast(`Synced folder "${newWs.name}" (${newDocs.length} notes)`);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/workspaces/${wsId}`);
      }
    },
    [showToast, user]
  );

  const togglePlugin = useCallback(
    async (pluginId: string) => {
      const target = plugins.find((p) => p.id === pluginId);
      if (!target) return;
      const nextEnabled = !target.enabled;
      setPlugins((prev) =>
        prev.map((p) => (p.id === pluginId ? { ...p, enabled: nextEnabled, updatedAt: Date.now() } : p))
      );
      if (!user) return;
      const path = `users/${user.uid}/plugins/${pluginId}`;
      try {
        await updateDoc(doc(db, `users/${user.uid}/plugins`, pluginId), {
          enabled: nextEnabled,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [plugins, user]
  );

  const saveCustomPlugin = useCallback(
    async (input: CreatePluginInput, editingId?: string) => {
      const now = Date.now();
      const pluginId = editingId || makeSafeId('plg');
      const ownerId = user?.uid || 'local';

      const payload: SyntaxPlugin = {
        id: pluginId,
        ownerId,
        name: input.name.trim().slice(0, 60) || 'Custom Rule',
        description: input.description.trim().slice(0, 200),
        scope: input.scope,
        pattern: input.pattern.slice(0, 300),
        flags: input.flags.slice(0, 10),
        templateType: input.templateType,
        accentColor: input.accentColor,
        labelPrefix: input.labelPrefix.trim().slice(0, 40),
        enabled: true,
        isBuiltIn: false,
        createdAt: now,
        updatedAt: now,
      };

      if (!user) {
        setPlugins((prev) => {
          const exists = prev.some((p) => p.id === pluginId);
          return exists ? prev.map((p) => (p.id === pluginId ? payload : p)) : [...prev, payload];
        });
        showToast(editingId ? 'Plugin updated' : 'Plugin added');
        return;
      }

      const path = `users/${user.uid}/plugins/${pluginId}`;
      try {
        if (editingId) {
          await updateDoc(doc(db, `users/${user.uid}/plugins`, pluginId), {
            name: payload.name,
            description: payload.description,
            scope: payload.scope,
            pattern: payload.pattern,
            flags: payload.flags,
            templateType: payload.templateType,
            accentColor: payload.accentColor,
            labelPrefix: payload.labelPrefix,
            enabled: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, `users/${user.uid}/plugins`, pluginId), {
            id: pluginId,
            ownerId: user.uid,
            name: payload.name,
            description: payload.description,
            scope: payload.scope,
            pattern: payload.pattern,
            flags: payload.flags,
            templateType: payload.templateType,
            accentColor: payload.accentColor,
            labelPrefix: payload.labelPrefix,
            enabled: true,
            isBuiltIn: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        showToast(editingId ? 'Plugin synced' : 'Plugin created and synced');
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, path);
      }
    },
    [showToast, user]
  );

  const deletePlugin = useCallback(
    async (pluginId: string) => {
      const target = plugins.find((p) => p.id === pluginId);
      if (!target || target.isBuiltIn) return;
      if (!user) {
        setPlugins((prev) => prev.filter((p) => p.id !== pluginId));
        showToast('Plugin removed');
        return;
      }
      const path = `users/${user.uid}/plugins/${pluginId}`;
      try {
        await deleteDoc(doc(db, `users/${user.uid}/plugins`, pluginId));
        showToast('Plugin removed');
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [plugins, showToast, user]
  );

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) || workspaces[0] || null,
    [activeWorkspaceId, workspaces]
  );

  const activeDocument = useMemo(
    () => documents.find((d) => d.id === activeDocumentId) || null,
    [activeDocumentId, documents]
  );

  const canUndo = useMemo(() => {
    void historyTick;
    return Boolean(activeDocumentId && docHistoryRef.current[activeDocumentId]?.past.length);
  }, [activeDocumentId, historyTick]);

  const canRedo = useMemo(() => {
    void historyTick;
    return Boolean(activeDocumentId && docHistoryRef.current[activeDocumentId]?.future.length);
  }, [activeDocumentId, historyTick]);

  const validBackStack = useMemo(
    () => linkBackStack.filter((entry) => documents.some((d) => d.id === entry.docId)),
    [documents, linkBackStack]
  );

  const canGoBack = validBackStack.length > 0;

  const goBack = useCallback(() => {
    if (validBackStack.length === 0) return;
    const target = validBackStack[validBackStack.length - 1];
    setLinkBackStack(validBackStack.slice(0, -1));
    if (activeDocumentId && activeDocumentId !== target.docId) {
      void flushPendingDoc(activeDocumentId);
    }
    if (target.workspaceId && target.workspaceId !== activeWorkspaceId) {
      setActiveWorkspaceId(target.workspaceId);
    }
    setActiveDocumentId(target.docId);
  }, [activeDocumentId, activeWorkspaceId, flushPendingDoc, validBackStack]);

  const canSync = Boolean(
    user &&
      activeDocumentId &&
      (Boolean(dirtyDocIds[activeDocumentId]) || syncStatus === 'error')
  );

  const syncActiveDocument = useCallback(async () => {
    if (!user || !activeDocumentId) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setSyncStatus('local');
      showToast('Offline — changes and images will sync automatically when reconnected');
      return;
    }

    if (pendingContents.current.has(activeDocumentId)) {
      const [ok, mediaRes] = await Promise.all([
        flushPendingDoc(activeDocumentId),
        syncAllPendingMediaAssets({ forceStatusCheck: true }),
      ]);
      if (ok && mediaRes.synced > 0) {
        showToast(
          mediaRes.synced === 1
            ? 'Note and 1 image synced'
            : `Note and ${mediaRes.synced} images synced`
        );
      } else if (ok) {
        showToast('Note synced');
      } else if (mediaRes.synced > 0) {
        showToast(
          mediaRes.synced === 1
            ? 'Synced 1 offline image'
            : `Synced ${mediaRes.synced} offline images`
        );
      } else {
        showToast('Offline — changes queued for sync');
      }
      return;
    }

    const current = documentsRef.current.find((d) => d.id === activeDocumentId);
    if (!current) return;
    const path = `users/${user.uid}/documents/${activeDocumentId}`;
    try {
      setSyncStatus('syncing');
      const [, mediaRes] = await Promise.all([
        updateDoc(doc(db, `users/${user.uid}/documents`, activeDocumentId), {
          title: current.title.slice(0, 160),
          content: current.content.slice(0, 250000),
          updatedAt: serverTimestamp(),
        }),
        syncAllPendingMediaAssets({ forceStatusCheck: true }),
      ]);
      setDirtyDocIds((prev) => {
        if (!prev[activeDocumentId]) return prev;
        const next = { ...prev };
        delete next[activeDocumentId];
        return next;
      });
      setSyncStatus('synced');
      if (mediaRes.synced > 0) {
        showToast(
          mediaRes.synced === 1
            ? 'Note and 1 image synced'
            : `Note and ${mediaRes.synced} images synced`
        );
      } else {
        showToast('Note synced');
      }
    } catch (err) {
      if (isTransientFirestoreError(err)) {
        setSyncStatus('local');
        showToast('Offline — changes will sync automatically when reconnected');
        return;
      }
      setSyncStatus('error');
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }, [activeDocumentId, flushPendingDoc, showToast, user]);

  const value: FolioContextValue = {
    user,
    authReady,
    authError,
    syncStatus,
    isRemoteSyncing,
    toastMessage,
    showToast,
    workspaces,
    folders,
    documents,
    plugins,
    activeWorkspaceId: activeWorkspace?.id || '',
    activeDocumentId: activeDocument?.id || '',
    activeWorkspace,
    activeDocument,
    theme,
    resolvedDark,
    resolvedSepia,
    accentPalette,
    proseFont,
    editorMode,
    showNoteMeta,
    setTheme,
    setAccentPalette,
    setProseFont,
    setEditorMode,
    setShowNoteMeta,
    selectWorkspace,
    selectDocument,
    canGoBack,
    goBack,
    canSync,
    syncActiveDocument,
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
    updateDocumentContent,
    flushDocumentNow,
    applyRestoredDocumentContent,
    canUndo,
    canRedo,
    undo,
    redo,
    renameDocument,
    moveDocument,
    deleteDocument,
    openWikiLink,
    importDirectoryBundle,
    togglePlugin,
    saveCustomPlugin,
    deletePlugin,
  };

  return <FolioContext.Provider value={value}>{children}</FolioContext.Provider>;
};

export function useFolio() {
  const ctx = useContext(FolioContext);
  if (!ctx) throw new Error('useFolio must be used inside FolioProvider');
  return ctx;
}
