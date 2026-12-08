import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Blocks,
  BookOpen,
  Check,
  ChevronRight,
  Cloud,
  Copy,
  Download,
  FileCode2,
  FileText,
  FolderOpen,
  Info,
  Layers,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Plus,
  Power,
  Printer,
  RefreshCw,
  Search,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useLongPressContextMenu } from '../hooks/useLongPressContextMenu';
import { usePlan } from '../hooks/usePlan';
import { CreatePluginInput, useFolio } from '../context/FolioContext';
import {
  downloadMarkdownFile,
  parseFileListDirectory,
  pickLocalDirectoryNative,
  supportsDirectoryPicker,
} from '../lib/localDirectory';
import {
  compileActivePlugins,
  PLUGIN_ACCENT_STYLES,
  validateRegexPattern,
} from '../lib/pluginEngine';
import { ACCENT_PALETTES, getAccentPalette } from '../lib/themePalettes';
import {
  EditorMode,
  PluginAccentColor,
  PluginScope,
  PluginTemplateType,
  ProseFont,
  SyntaxPlugin,
  ThemeMode,
} from '../types/folio';
import { ContextMenu, ContextMenuItem } from './ContextMenu';
import { InlineMarkdownRenderer } from './InlineMarkdownRenderer';
import { PWAInstallButton } from './PWAInstallButton';
import { SettingsAboutSection } from './SettingsAboutSection';

export type SettingsSectionId = 'appearance' | 'editor' | 'plugins' | 'sync' | 'about';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSection?: SettingsSectionId;
  initialMobileDetail?: boolean;
  onExportLatex?: () => void;
  onExportPdf?: () => void;
}

interface SettingsSectionConfig {
  id: SettingsSectionId;
  label: string;
  subtitle: string;
  group: 'Workspace' | 'Extensions' | 'Account' | 'App';
  keywords: string[];
  Icon: React.FC<{ className?: string }>;
}

const SETTINGS_SECTIONS: SettingsSectionConfig[] = [
  {
    id: 'appearance',
    label: 'Appearance',
    subtitle: 'Color theme, accent palette, and typeface',
    group: 'Workspace',
    keywords: [
      'theme',
      'dark',
      'light',
      'sepia',
      'system',
      'accent',
      'palette',
      'pastel',
      'vibrant',
      'color',
      'font',
      'typography',
      'roboto',
      'serif',
      'sans',
    ],
    Icon: Palette,
  },
  {
    id: 'editor',
    label: 'Editor',
    subtitle: 'Writing mode, note header, and shortcuts',
    group: 'Workspace',
    keywords: ['mode', 'live', 'raw', 'read', 'markdown', 'stats', 'words', 'header', 'shortcuts'],
    Icon: FileText,
  },
  {
    id: 'plugins',
    label: 'Plugins',
    subtitle: 'Inline syntax extensions and custom blocks',
    group: 'Extensions',
    keywords: ['regex', 'syntax', 'callout', 'highlight', 'wiki', 'math', 'custom', 'extension'],
    Icon: Blocks,
  },
  {
    id: 'sync',
    label: 'Sync & Storage',
    subtitle: 'Cloud account, plan limits, local folders, and exports',
    group: 'Account',
    keywords: [
      'cloud',
      'google',
      'account',
      'plan',
      'limits',
      'pro',
      'free',
      'credits',
      'quota',
      'sync',
      'folder',
      'import',
      'export',
      'backup',
      'pwa',
      'install',
      'offline',
      'app',
    ],
    Icon: Cloud,
  },
  {
    id: 'about',
    label: 'About',
    subtitle: 'App overview, version, and creator links',
    group: 'App',
    keywords: [
      'about',
      'version',
      'nablamd',
      'info',
      'overview',
      'creator',
      'author',
      'portfolio',
      'links',
      'social',
      'github',
      'linkedin',
      'email',
      'contact',
    ],
    Icon: Info,
  },
];

const SETTINGS_GROUPS: Array<SettingsSectionConfig['group']> = [
  'Workspace',
  'Extensions',
  'Account',
  'App',
];

const PRESET_RECIPES: Array<{
  label: string;
  input: CreatePluginInput;
  sample: string;
}> = [
  {
    label: 'Hashtag (#topic)',
    input: {
      name: 'Hashtags',
      description: 'Render #topic tags as subtle indexed markers.',
      scope: 'inline',
      pattern: '#([a-zA-Z0-9_-]+)',
      flags: 'g',
      templateType: 'badge',
      accentColor: 'blue',
      labelPrefix: '',
    },
    sample: 'Drafting notes for #architecture and #mobile-sync.',
  },
  {
    label: 'Keyboard (++Key++)',
    input: {
      name: 'Keycaps',
      description: 'Style keyboard shortcuts wrapped in ++...++.',
      scope: 'inline',
      pattern: '\\+\\+([^+\\n]+)\\+\\+',
      flags: 'g',
      templateType: 'badge',
      accentColor: 'slate',
      labelPrefix: 'Key',
    },
    sample: 'Press ++Cmd + K++ to jump between workspace notes.',
  },
  {
    label: 'Custom Callout (::tip)',
    input: {
      name: 'Tip Banner',
      description: 'Render lines starting with ::tip as a clean emerald card.',
      scope: 'block',
      pattern: '^::tip\\s+(.+)$',
      flags: 'i',
      templateType: 'callout',
      accentColor: 'emerald',
      labelPrefix: 'Tip',
    },
    sample: '::tip Keep custom regex patterns focused and readable.',
  },
];

const EMPTY_FORM: CreatePluginInput = {
  name: '',
  description: '',
  scope: 'inline',
  pattern: '',
  flags: 'g',
  templateType: 'highlight',
  accentColor: 'amber',
  labelPrefix: '',
};

const SettingSectionBlock: React.FC<{
  title: string;
  description?: string;
  children: React.ReactNode;
}> = ({ title, description, children }) => (
  <section className="space-y-2.5">
    <div className="px-0.5">
      <h3 className="text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
        {title}
      </h3>
      {description && (
        <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] mt-0.5">
          {description}
        </p>
      )}
    </div>
    <div className="rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
      {children}
    </div>
  </section>
);

const SettingRow: React.FC<{
  title: string;
  description?: string;
  children: React.ReactNode;
  stacked?: boolean;
}> = ({ title, description, children, stacked = false }) => (
  <div
    className={`p-4 flex ${
      stacked
        ? 'flex-col gap-3'
        : 'flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-5'
    }`}
  >
    <div className="min-w-0 space-y-0.5">
      <div className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
        {title}
      </div>
      {description && (
        <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
          {description}
        </p>
      )}
    </div>
    <div className={stacked ? 'w-full' : 'shrink-0'}>{children}</div>
  </div>
);

function formatPlanBytes(bytes: number): string {
  const gib = 1024 * 1024 * 1024;
  if (bytes >= gib) {
    const val = bytes / gib;
    return `${Number.isInteger(val) ? val : val.toFixed(1)} GiB`;
  }
  return `${Math.round(bytes / (1024 * 1024))} MiB`;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  initialSection = 'appearance',
  initialMobileDetail = false,
  onExportLatex,
  onExportPdf,
}) => {
  const {
    user,
    authError,
    syncStatus,
    canSync,
    syncActiveDocument,
    theme,
    accentPalette,
    proseFont,
    editorMode,
    showNoteMeta,
    plugins,
    documents,
    workspaces,
    activeDocument,
    setTheme,
    setAccentPalette,
    setProseFont,
    setEditorMode,
    setShowNoteMeta,
    togglePlugin,
    saveCustomPlugin,
    deletePlugin,
    signInWithGoogle,
    signOutUser,
    importDirectoryBundle,
    showToast,
  } = useFolio();
  const { plan, limits, aiUsage, loading: planLoading, error: planError } = usePlan();

  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [mobileView, setMobileView] = useState<'index' | 'detail'>(
    initialMobileDetail ? 'detail' : 'index'
  );
  const [navSearch, setNavSearch] = useState('');
  const [appearanceSubView, setAppearanceSubView] = useState<'main' | 'accents'>('main');
  const [pluginFilter, setPluginFilter] = useState<'all' | 'builtin' | 'custom'>('all');
  const [pluginSubView, setPluginSubView] = useState<'list' | 'editor'>('list');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [form, setForm] = useState<CreatePluginInput>(EMPTY_FORM);
  const [sandboxText, setSandboxText] = useState(
    'Try writing your custom syntax here, e.g. #design or ==important==.'
  );
  const [pluginMenuState, setPluginMenuState] = useState<{
    plugin: SyntaxPlugin;
    position: { x: number; y: number };
  } | null>(null);

  const folderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
      setMobileView(initialMobileDetail ? 'detail' : 'index');
      setPluginSubView('list');
      setAppearanceSubView('main');
    }
  }, [initialMobileDetail, initialSection, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (section === 'appearance' && appearanceSubView === 'accents') {
        setAppearanceSubView('main');
      } else if (section === 'plugins' && pluginSubView === 'editor') {
        setPluginSubView('list');
      } else if (
        typeof window !== 'undefined' &&
        window.innerWidth < 768 &&
        mobileView === 'detail'
      ) {
        setMobileView('index');
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appearanceSubView, isOpen, mobileView, onClose, pluginSubView, section]);

  const filteredSections = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return SETTINGS_SECTIONS;
    return SETTINGS_SECTIONS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q))
    );
  }, [navSearch]);

  const activeSectionMeta =
    SETTINGS_SECTIONS.find((s) => s.id === section) || SETTINGS_SECTIONS[0];

  const activePaletteMeta = useMemo(() => getAccentPalette(accentPalette), [accentPalette]);

  const regexCheck = useMemo(
    () => validateRegexPattern(form.pattern, form.flags),
    [form.pattern, form.flags]
  );

  const previewPlugin: SyntaxPlugin = useMemo(
    () => ({
      id: 'preview_tmp',
      ownerId: 'local',
      ...form,
      name: form.name || 'Preview',
      enabled: true,
      isBuiltIn: false,
      createdAt: 0,
      updatedAt: 0,
    }),
    [form]
  );

  const compiledPreview = useMemo(
    () =>
      regexCheck.valid
        ? compileActivePlugins([previewPlugin])
        : { inlinePlugins: [], blockPlugins: [] },
    [previewPlugin, regexCheck.valid]
  );

  const filteredPlugins = useMemo(() => {
    if (pluginFilter === 'builtin') return plugins.filter((p) => p.isBuiltIn);
    if (pluginFilter === 'custom') return plugins.filter((p) => !p.isBuiltIn);
    return plugins;
  }, [pluginFilter, plugins]);

  const openNewPluginEditor = () => {
    setEditingId(undefined);
    setForm(EMPTY_FORM);
    setSandboxText('Test your custom pattern here.');
    setPluginSubView('editor');
  };

  const openEditPlugin = (plugin: SyntaxPlugin) => {
    setEditingId(plugin.id);
    setForm({
      name: plugin.name,
      description: plugin.description,
      scope: plugin.scope,
      pattern: plugin.pattern,
      flags: plugin.flags,
      templateType: plugin.templateType,
      accentColor: plugin.accentColor,
      labelPrefix: plugin.labelPrefix,
    });
    setSandboxText(`Sample line matching ${plugin.pattern}`);
    setPluginSubView('editor');
  };

  const openDuplicatePlugin = (plugin: SyntaxPlugin) => {
    setEditingId(undefined);
    setForm({
      name: `${plugin.name} Copy`.slice(0, 60),
      description: plugin.description,
      scope: plugin.scope,
      pattern: plugin.pattern,
      flags: plugin.flags,
      templateType: plugin.templateType,
      accentColor: plugin.accentColor,
      labelPrefix: plugin.labelPrefix,
    });
    setSandboxText(`Sample line matching ${plugin.pattern}`);
    setPluginSubView('editor');
  };

  const pluginLongPress = useLongPressContextMenu<SyntaxPlugin>({
    shouldIgnore: (e) => {
      const target = e.target as HTMLElement | null;
      return Boolean(target?.closest('button'));
    },
    onLongPress: (plugin, position) => {
      setPluginMenuState({ plugin, position });
    },
  });

  const pluginMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!pluginMenuState) return [];
    const { plugin } = pluginMenuState;
    const items: ContextMenuItem[] = [
      {
        id: 'plugin-toggle',
        label: plugin.enabled ? 'Disable Plugin' : 'Enable Plugin',
        icon: <Power className="w-3.5 h-3.5" />,
        onSelect: () => {
          void togglePlugin(plugin.id);
        },
      },
    ];

    if (!plugin.isBuiltIn) {
      items.push({
        id: 'plugin-edit',
        label: 'Edit Plugin',
        icon: <Pencil className="w-3.5 h-3.5" />,
        onSelect: () => openEditPlugin(plugin),
      });
    }

    items.push(
      {
        id: 'plugin-duplicate',
        label: 'Duplicate as Custom Plugin',
        icon: <Layers className="w-3.5 h-3.5" />,
        onSelect: () => openDuplicatePlugin(plugin),
      },
      {
        id: 'plugin-copy-regex',
        label: 'Copy Regex Pattern',
        icon: <Copy className="w-3.5 h-3.5" />,
        separatorBefore: true,
        onSelect: () => {
          void navigator.clipboard?.writeText(`/${plugin.pattern}/${plugin.flags}`);
          showToast('Regex pattern copied');
        },
      }
    );

    if (!plugin.isBuiltIn) {
      items.push({
        id: 'plugin-delete',
        label: 'Delete Plugin',
        icon: <Trash2 className="w-3.5 h-3.5" />,
        destructive: true,
        separatorBefore: true,
        onSelect: () => {
          void deletePlugin(plugin.id);
        },
      });
    }

    return items;
  }, [deletePlugin, pluginMenuState, showToast, togglePlugin]);

  if (!isOpen) return null;

  const handleSavePlugin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!regexCheck.valid || !form.name.trim()) return;
    await saveCustomPlugin(form, editingId);
    setPluginSubView('list');
    setEditingId(undefined);
    setForm(EMPTY_FORM);
  };

  const handleOpenLocalFolder = async () => {
    if (supportsDirectoryPicker()) {
      try {
        const bundle = await pickLocalDirectoryNative();
        if (bundle) {
          await importDirectoryBundle(bundle);
          onClose();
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
      onClose();
    } catch {
      showToast('Could not read selected folder');
    } finally {
      e.target.value = '';
    }
  };

  const renderSandboxPreview = () => {
    if (!form.pattern.trim()) {
      return (
        <span className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
          Enter a regex pattern to see a live preview.
        </span>
      );
    }
    if (!regexCheck.valid) {
      return <span className="text-xs text-rose-600 dark:text-rose-400">{regexCheck.error}</span>;
    }

    if (form.scope === 'block') {
      const compiled = compiledPreview.blockPlugins[0];
      if (!compiled) return null;
      compiled.regex.lastIndex = 0;
      const match = compiled.regex.exec(sandboxText);
      if (!match) {
        return (
          <span className="text-sm text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
            {sandboxText}
          </span>
        );
      }
      const styles = PLUGIN_ACCENT_STYLES[form.accentColor];
      const text = match[1] || match[0];
      return (
        <div className={`rounded-xl px-3.5 py-2.5 ${styles.surface} ${styles.text}`}>
          <div className={`text-xs font-semibold mb-1 ${styles.accentText}`}>
            {form.labelPrefix || form.name || 'Plugin'}
          </div>
          <div className="text-sm">{text}</div>
        </div>
      );
    }

    return (
      <div className="text-sm leading-relaxed text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
        <InlineMarkdownRenderer text={sandboxText} inlinePlugins={compiledPreview.inlinePlugins} />
      </div>
    );
  };

  const fontPreviewClass =
    proseFont === 'serif' ? 'font-serif' : proseFont === 'sans' ? 'font-sans' : 'font-editor';

  const selectSection = (id: SettingsSectionId, openDetailOnMobile = false) => {
    setSection(id);
    if (id !== 'plugins') setPluginSubView('list');
    if (id !== 'appearance') setAppearanceSubView('main');
    if (openDetailOnMobile) setMobileView('detail');
  };

  const isInSubView =
    (section === 'plugins' && pluginSubView === 'editor') ||
    (section === 'appearance' && appearanceSubView === 'accents');

  return (
    <div className="fixed inset-0 z-50 flex items-stretch md:items-center justify-center md:p-6">
      <div
        onClick={onClose}
        className="hidden md:block fixed inset-0 bg-black/50 backdrop-blur-xs"
        aria-hidden="true"
      />

      <input
        ref={folderInputRef}
        type="file"
        webkitdirectory=""
        multiple
        onChange={handleFolderInputChange}
        className="hidden"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="NablaMD Settings"
        className="relative z-10 w-full h-[100dvh] md:h-[min(660px,86vh)] md:max-w-4xl flex flex-col md:flex-row rounded-none md:rounded-2xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] md:shadow-2xl overflow-hidden"
      >
        {/* Mobile Page 1: Full-screen Vertical Settings Index */}
        {mobileView === 'index' && (
          <div className="flex md:hidden flex-col flex-1 min-h-0 bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D]">
            <header className="shrink-0 px-4 py-3 border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold tracking-tight">Settings</h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Settings"
                className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-xl text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#111111] dark:hover:text-white active:scale-95 transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
              <div className="relative">
                <Search className="w-4 h-4 text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={navSearch}
                  onChange={(e) => setNavSearch(e.target.value)}
                  placeholder="Filter settings..."
                  aria-label="Filter settings"
                  className="w-full min-h-[44px] pl-10 pr-3.5 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] text-sm text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#8A7763] dark:placeholder:text-[#52525B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/35"
                />
              </div>

              {SETTINGS_GROUPS.map((group) => {
                const items = filteredSections.filter((s) => s.group === group);
                if (items.length === 0) return null;
                return (
                  <div key={group} className="space-y-1.5">
                    <div className="px-1 text-xs font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A]">
                      {group}
                    </div>
                    <div className="rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
                      {items.map((item) => {
                        const Icon = item.Icon;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => selectSection(item.id, true)}
                            className="w-full min-h-[58px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] sepia:hover:bg-[#E4DAC6]/70 active:bg-black/[0.05] dark:active:bg-white/[0.05] transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <Icon className="w-4 h-4 text-[var(--folio-accent)] shrink-0" />
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate">
                                  {item.label}
                                </div>
                                <div className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate">
                                  {item.subtitle}
                                </div>
                              </div>
                            </div>
                            <ChevronRight className="w-4 h-4 text-[#A3A3A3] sepia:text-[#8A7763] dark:text-[#71717A] shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {filteredSections.length === 0 && (
                <p className="px-1 py-4 text-sm text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A]">
                  No settings match &ldquo;{navSearch}&rdquo;.
                </p>
              )}

              <div className="px-1 pt-2 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A] tabular-nums flex items-center gap-1.5">
                <span>{workspaces.length} workspaces</span>
                <span aria-hidden="true">·</span>
                <span>{documents.length} notes</span>
              </div>
            </div>
          </div>
        )}

        {/* Desktop Left Navigation Rail */}
        <aside className="hidden md:flex md:w-64 shrink-0 flex-col min-h-0 bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] p-3.5 justify-between">
          <div className="space-y-4 min-h-0 flex-1 overflow-y-auto">
            <div className="px-1.5 pt-1 flex items-center justify-between">
              <h2 className="text-base font-semibold tracking-tight">Settings</h2>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={navSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setNavSearch(val);
                  const q = val.trim().toLowerCase();
                  if (q) {
                    const firstMatch = SETTINGS_SECTIONS.find(
                      (s) =>
                        s.label.toLowerCase().includes(q) ||
                        s.subtitle.toLowerCase().includes(q) ||
                        s.keywords.some((kw) => kw.includes(q))
                    );
                    if (firstMatch) selectSection(firstMatch.id);
                  }
                }}
                placeholder="Filter settings..."
                aria-label="Filter settings"
                className="w-full min-h-[38px] pl-8 pr-3 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] text-xs text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#8A7763] dark:placeholder:text-[#52525B] focus:outline-none focus:ring-2 focus:ring-[var(--folio-accent)]/35"
              />
            </div>

            <nav aria-label="Settings sections" className="space-y-4">
              {SETTINGS_GROUPS.map((group) => {
                const items = filteredSections.filter((s) => s.group === group);
                if (items.length === 0) return null;
                return (
                  <div key={group} className="space-y-1">
                    <div className="px-2.5 pb-0.5 text-[11px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A]">
                      {group}
                    </div>
                    {items.map((item) => {
                      const Icon = item.Icon;
                      const isActive = section === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => selectSection(item.id)}
                          className={`w-full min-h-[40px] px-2.5 rounded-xl flex items-center gap-2.5 text-left text-sm transition-all cursor-pointer ${
                            isActive
                              ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] font-semibold text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-xs'
                              : 'font-medium text-[#525252] sepia:text-[#5E4D3B] dark:text-[#A1A1AA] hover:bg-black/[0.04] sepia:hover:bg-[#E4DAC6] dark:hover:bg-white/[0.04] hover:text-[#171717] dark:hover:text-white'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              isActive
                                ? 'text-[var(--folio-accent)]'
                                : 'text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}

              {filteredSections.length === 0 && (
                <p className="px-2.5 py-2 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A]">
                  No settings match &ldquo;{navSearch}&rdquo;.
                </p>
              )}
            </nav>
          </div>

          <div className="px-2.5 pt-3 border-t border-black/[0.06] dark:border-white/[0.06] text-[11px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A] tabular-nums flex items-center gap-1.5 shrink-0">
            <span>{workspaces.length} workspaces</span>
            <span aria-hidden="true">·</span>
            <span>{documents.length} notes</span>
          </div>
        </aside>

        {/* Main Content Pane */}
        <div
          className={`flex-1 min-w-0 min-h-0 flex-col bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] ${
            mobileView === 'detail' ? 'flex' : 'hidden md:flex'
          }`}
        >
          {/* Section Header */}
          <header className="shrink-0 px-4 sm:px-7 py-3.5 sm:py-4 border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between gap-3">
            <div className="min-w-0 flex items-center gap-2.5">
              {isInSubView ? (
                <button
                  type="button"
                  onClick={() => {
                    if (section === 'appearance') setAppearanceSubView('main');
                    if (section === 'plugins') setPluginSubView('list');
                  }}
                  aria-label={
                    section === 'appearance' ? 'Back to Appearance' : 'Back to plugins list'
                  }
                  className="min-w-[40px] min-h-[40px] -ml-1.5 rounded-xl flex items-center justify-center bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] hover:bg-[#EAEAE6] sepia:hover:bg-[#E4DAC6] dark:hover:bg-[#262932] active:scale-95 text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] transition-all cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setMobileView('index')}
                  aria-label="Back to settings categories"
                  className="md:hidden min-w-[40px] min-h-[40px] -ml-1.5 rounded-xl flex items-center justify-center bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] active:scale-95 text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] transition-all cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <div className="min-w-0">
                <h3 className="text-base font-semibold tracking-tight truncate">
                  {section === 'appearance' && appearanceSubView === 'accents'
                    ? 'Accent Palettes'
                    : section === 'plugins' && pluginSubView === 'editor'
                      ? editingId
                        ? 'Edit Plugin'
                        : 'New Syntax Plugin'
                      : activeSectionMeta.label}
                </h3>
                <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate">
                  {section === 'appearance' && appearanceSubView === 'accents'
                    ? 'Pick a palette for active links, highlights, and controls.'
                    : section === 'plugins' && pluginSubView === 'editor'
                      ? 'Match custom regex patterns and preview live rendering.'
                      : activeSectionMeta.subtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {section === 'plugins' && pluginSubView === 'list' && (
                <button
                  type="button"
                  onClick={openNewPluginEditor}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Create Plugin</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Settings"
                className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-[#F4F4F1] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#1E2129] active:scale-95 transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Scrollable Body */}
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-7 py-5 space-y-6">
            {section === 'appearance' &&
              (appearanceSubView === 'main' ? (
                <>
                  <SettingSectionBlock title="Theme & Colors">
                    <SettingRow
                      title="Color Theme"
                      description="Choose light paper, obsidian dark, warm sepia, or follow your device."
                      stacked
                    >
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#EAEAE6] sepia:bg-[#DFD5C1] dark:bg-[#1B1E25]">
                        {(
                          [
                            { id: 'light', label: 'Light', Icon: Sun },
                            { id: 'dark', label: 'Dark', Icon: Moon },
                            { id: 'sepia', label: 'Sepia', Icon: BookOpen },
                            { id: 'system', label: 'System', Icon: Monitor },
                          ] as Array<{
                            id: ThemeMode;
                            label: string;
                            Icon: React.FC<{ className?: string }>;
                          }>
                        ).map(({ id, label, Icon }) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => setTheme(id)}
                            className={`min-h-[38px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-all cursor-pointer ${
                              theme === id
                                ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#2A2F3A] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-xs'
                                : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{label}</span>
                          </button>
                        ))}
                      </div>
                    </SettingRow>

                    <button
                      type="button"
                      onClick={() => setAppearanceSubView('accents')}
                      className="w-full p-4 flex items-center justify-between gap-4 text-left hover:bg-black/[0.03] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.03] active:bg-black/[0.05] transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                          Accent Palette
                        </div>
                        <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
                          Choose Pastel, Vibrant, or editorial color accents.
                        </p>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <div className="flex items-center -space-x-1" aria-hidden="true">
                          {activePaletteMeta.swatches.map((hex) => (
                            <span
                              key={hex}
                              style={{ backgroundColor: hex }}
                              className="w-3.5 h-3.5 rounded-full ring-2 ring-[#F4F4F1] sepia:ring-[#ECE4D3] dark:ring-[#111318]"
                            />
                          ))}
                        </div>
                        <span className="text-xs font-medium text-[#525252] sepia:text-[#4E3F30] dark:text-[#D4D4D8] hidden sm:inline">
                          {activePaletteMeta.name}
                        </span>
                        <ChevronRight className="w-4 h-4 text-[#A3A3A3] sepia:text-[#8A7763] dark:text-[#71717A]" />
                      </div>
                    </button>
                  </SettingSectionBlock>

                  <SettingSectionBlock title="Reading Typeface">
                    <SettingRow
                      title="Prose Font"
                      description="Applies to body paragraphs, lists, and quotes inside the editor."
                      stacked
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        {(
                          [
                            {
                              id: 'serif',
                              label: 'Lora Serif',
                              tag: 'Default',
                              sampleClass: 'font-serif',
                            },
                            {
                              id: 'roboto',
                              label: 'Roboto',
                              tag: 'Clean',
                              sampleClass: 'font-editor',
                            },
                            {
                              id: 'sans',
                              label: 'Plus Jakarta',
                              tag: 'Geometric',
                              sampleClass: 'font-sans',
                            },
                          ] as Array<{
                            id: ProseFont;
                            label: string;
                            tag: string;
                            sampleClass: string;
                          }>
                        ).map((opt) => {
                          const active = proseFont === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setProseFont(opt.id)}
                              className={`min-h-[60px] px-3.5 py-2.5 rounded-xl text-left transition-all active:scale-[0.99] cursor-pointer ${
                                active
                                  ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                                  : 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] hover:bg-[#EAEAE6]/70 sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#1E2129]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className={`text-sm font-semibold ${opt.sampleClass}`}>
                                  {opt.label}
                                </span>
                                <span
                                  className={`text-[11px] ${
                                    active
                                      ? 'text-[var(--folio-accent-fg)] font-medium'
                                      : 'text-[#737373] sepia:text-[#6E5D4B] dark:text-[#71717A]'
                                  }`}
                                >
                                  {opt.tag}
                                </span>
                              </div>
                              <div
                                className={`text-xs mt-1 ${opt.sampleClass} ${
                                  active
                                    ? 'text-[var(--folio-accent-fg)] opacity-85'
                                    : 'text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]'
                                }`}
                              >
                                Calm writing in markdown.
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </SettingRow>
                  </SettingSectionBlock>

                  <SettingSectionBlock
                    title="Typeface Preview"
                    description="Live sample of how your notes render with the selected theme and font."
                  >
                    <div className={`p-4 space-y-1.5 ${fontPreviewClass}`}>
                      <div className="text-base font-bold text-[#111111] sepia:text-[#221911] dark:text-white tracking-tight">
                        Field Notes on Clarity
                      </div>
                      <p className="text-[15px] leading-[1.7] text-[#404040] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                        Inline markdown keeps formatting quiet until you step inside a{' '}
                        <strong className="font-semibold text-[#111111] sepia:text-[#221911] dark:text-white">
                          bold phrase
                        </strong>{' '}
                        or follow a{' '}
                        <span className="text-[var(--folio-accent-fg)] underline underline-offset-3">
                          linked note
                        </span>
                        .
                      </p>
                    </div>
                  </SettingSectionBlock>
                </>
              ) : (
                <div className="space-y-6">
                  <SettingSectionBlock
                    title="Color Palettes"
                    description="Your chosen accent adapts automatically to Light, Dark, and Sepia themes."
                  >
                    {ACCENT_PALETTES.map((palette) => {
                      const isActive = accentPalette === palette.id;
                      return (
                        <button
                          key={palette.id}
                          type="button"
                          onClick={() => setAccentPalette(palette.id)}
                          className={`w-full p-4 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-[var(--folio-accent-soft)]'
                              : 'hover:bg-black/[0.03] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-start gap-3.5 min-w-0">
                            <div
                              className="flex items-center -space-x-1.5 pt-0.5 shrink-0"
                              aria-hidden="true"
                            >
                              {palette.swatches.map((hex) => (
                                <span
                                  key={hex}
                                  style={{ backgroundColor: hex }}
                                  className="w-5 h-5 rounded-full ring-2 ring-[#F4F4F1] sepia:ring-[#ECE4D3] dark:ring-[#111318]"
                                />
                              ))}
                            </div>
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                                  {palette.name}
                                </span>
                                <span className="text-[11px] font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                                  {palette.tagline}
                                </span>
                              </div>
                              <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
                                {palette.description}
                              </p>
                            </div>
                          </div>

                          <div className="w-6 h-6 rounded-full flex items-center justify-center shrink-0">
                            {isActive && (
                              <Check className="w-4 h-4 text-[var(--folio-accent)] stroke-[2.5]" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </SettingSectionBlock>

                  <SettingSectionBlock
                    title="Palette Preview"
                    description="Live sample of wiki-links, interactive controls, and active surfaces."
                  >
                    <div className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                      <div className="space-y-1 text-sm text-[#404040] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                        <div>
                          Link to{' '}
                          <span className="font-medium text-[var(--folio-accent-fg)] underline underline-offset-3">
                            [[Architecture Notes]]
                          </span>{' '}
                          <span className="ml-1 inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]">
                            Open ↗
                          </span>
                        </div>
                        <div className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                          Sync indicators, sidebar selections, and switches inherit this palette.
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setAppearanceSubView('main')}
                        className="min-h-[38px] px-4 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] active:scale-[0.98] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer"
                      >
                        Done
                      </button>
                    </div>
                  </SettingSectionBlock>
                </div>
              ))}

            {section === 'editor' && (
              <>
                <SettingSectionBlock title="Writing Experience">
                  <SettingRow
                    title="Editor Mode"
                    description="Switch between inline rendering, raw source, or distraction-free reading."
                  >
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#EAEAE6] sepia:bg-[#DFD5C1] dark:bg-[#1B1E25]">
                      {(
                        [
                          { id: 'live', label: 'Live Inline' },
                          { id: 'raw', label: 'Raw Source' },
                          { id: 'read', label: 'Clean Read' },
                        ] as Array<{ id: EditorMode; label: string }>
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setEditorMode(m.id)}
                          className={`min-h-[38px] px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                            editorMode === m.id
                              ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#2A2F3A] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-xs'
                              : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </SettingRow>

                  <SettingRow
                    title="Show Note Stats Under Title"
                    description="Display word count, reading time, and sync status below the note name."
                  >
                    <button
                      type="button"
                      role="switch"
                      aria-checked={showNoteMeta}
                      aria-label="Show note stats under title"
                      onClick={() => setShowNoteMeta(!showNoteMeta)}
                      className="min-w-[48px] min-h-[44px] flex items-center justify-end cursor-pointer"
                    >
                      <span
                        className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                          showNoteMeta
                            ? 'bg-[var(--folio-accent)] justify-end'
                            : 'bg-[#D4D4D0] sepia:bg-[#D5C9B4] dark:bg-[#2C303A] justify-start'
                        }`}
                      >
                        <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                      </span>
                    </button>
                  </SettingRow>
                </SettingSectionBlock>

                <SettingSectionBlock
                  title="Inline Markdown Triggers"
                  description="Type these sequences directly on any line to format as you write."
                >
                  {[
                    { label: 'Heading 2', syntax: '## Heading' },
                    { label: 'Task Checkbox', syntax: '- [ ] Task item' },
                    { label: 'Callout Block', syntax: '> [!NOTE] Context' },
                    { label: 'Wiki-Link', syntax: '[[Note Title]]' },
                    { label: 'Highlight & Math', syntax: '==key== · $x^2$' },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="px-4 py-3 flex items-center justify-between gap-4 text-xs"
                    >
                      <span className="font-medium text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]">
                        {item.label}
                      </span>
                      <code className="font-mono text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                        {item.syntax}
                      </code>
                    </div>
                  ))}
                </SettingSectionBlock>
              </>
            )}

            {section === 'plugins' &&
              (pluginSubView === 'list' ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318]">
                      {(
                        [
                          { id: 'all', label: `All (${plugins.length})` },
                          {
                            id: 'builtin',
                            label: `Built-in (${plugins.filter((p) => p.isBuiltIn).length})`,
                          },
                          {
                            id: 'custom',
                            label: `Custom (${plugins.filter((p) => !p.isBuiltIn).length})`,
                          },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setPluginFilter(tab.id)}
                          className={`min-h-[34px] px-3 rounded-lg text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                            pluginFilter === tab.id
                              ? 'bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#111111] sepia:text-[#2C2218] dark:text-white shadow-xs'
                              : 'text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] dark:hover:text-white'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    <span className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] tabular-nums">
                      {plugins.filter((p) => p.enabled).length} enabled
                    </span>
                  </div>

                  {filteredPlugins.length === 0 ? (
                    <div className="rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] p-6 text-center space-y-3">
                      <p className="text-sm text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                        No custom plugins yet. Create one to style custom syntax or callouts.
                      </p>
                      <button
                        type="button"
                        onClick={openNewPluginEditor}
                        className="min-h-[40px] px-4 rounded-xl bg-[#171717] sepia:bg-[#2C2218] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Create Custom Plugin</span>
                      </button>
                    </div>
                  ) : (
                    <div className="rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
                      {filteredPlugins.map((plugin) => (
                        <div
                          key={plugin.id}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setPluginMenuState({
                              plugin,
                              position: { x: e.clientX, y: e.clientY },
                            });
                          }}
                          onTouchStart={(e) => pluginLongPress.onTouchStart(e, plugin)}
                          onTouchMove={pluginLongPress.onTouchMove}
                          onTouchEnd={pluginLongPress.onTouchEnd}
                          onTouchCancel={pluginLongPress.onTouchCancel}
                          className="p-4 flex items-start justify-between gap-4 hover:bg-black/[0.02] sepia:hover:bg-[#E4DAC6]/45 dark:hover:bg-white/[0.02] transition-colors"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-semibold">{plugin.name}</span>
                              <span className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                                {plugin.isBuiltIn ? 'Built-in' : 'Custom'}
                                {' · '}
                                {plugin.scope}
                                {' · '}
                                {plugin.templateType}
                              </span>
                            </div>
                            <p className="text-xs text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] leading-relaxed">
                              {plugin.description || 'Custom syntax extension'}
                            </p>
                            <div className="font-mono text-[11px] text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] truncate max-w-md">
                              /{plugin.pattern}/{plugin.flags}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {!plugin.isBuiltIn && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Edit ${plugin.name}`}
                                  onClick={() => openEditPlugin(plugin)}
                                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] transition-all cursor-pointer"
                                >
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Delete ${plugin.name}`}
                                  onClick={() => void deletePlugin(plugin.id)}
                                  className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl hover:bg-rose-500/10 active:scale-95 text-[#525252] sepia:text-[#6E5D4B] hover:text-rose-600 dark:text-[#A1A1AA] dark:hover:text-rose-400 transition-all cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              role="switch"
                              aria-checked={plugin.enabled}
                              aria-label={`Toggle ${plugin.name}`}
                              onClick={() => void togglePlugin(plugin.id)}
                              className="min-w-[48px] min-h-[44px] flex items-center justify-end cursor-pointer"
                            >
                              <span
                                className={`w-11 h-6 rounded-full p-0.5 transition-colors flex items-center ${
                                  plugin.enabled
                                    ? 'bg-[var(--folio-accent)] justify-end'
                                    : 'bg-[#D4D4D0] sepia:bg-[#D5C9B4] dark:bg-[#2C303A] justify-start'
                                }`}
                              >
                                <span className="w-5 h-5 rounded-full bg-white shadow-xs" />
                              </span>
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={handleSavePlugin} className="space-y-5">
                  {!editingId && (
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                        Starter Templates
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {PRESET_RECIPES.map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() => {
                              setForm(preset.input);
                              setSandboxText(preset.sample);
                            }}
                            className="min-h-[36px] px-3 rounded-xl text-xs font-medium bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] hover:bg-[#EAEAE6] sepia:hover:bg-[#E4DAC6] dark:hover:bg-[#1E2129] active:scale-[0.98] transition-all cursor-pointer"
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-start">
                    <div className="lg:col-span-3 space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Plugin Name
                          </span>
                          <input
                            required
                            maxLength={60}
                            type="text"
                            value={form.name}
                            onChange={(e) => setForm({ ...form, name: e.target.value })}
                            placeholder="e.g., Citations"
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-sm focus:outline-none focus:border-[var(--folio-accent)]"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Optional Label Prefix
                          </span>
                          <input
                            maxLength={40}
                            type="text"
                            value={form.labelPrefix}
                            onChange={(e) => setForm({ ...form, labelPrefix: e.target.value })}
                            placeholder="e.g., Note, Ref, Key"
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-sm focus:outline-none focus:border-[var(--folio-accent)]"
                          />
                        </label>
                      </div>

                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                          Description
                        </span>
                        <input
                          maxLength={200}
                          type="text"
                          value={form.description}
                          onChange={(e) => setForm({ ...form, description: e.target.value })}
                          placeholder="Describe what this syntax matches"
                          className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-sm focus:outline-none focus:border-[var(--folio-accent)]"
                        />
                      </label>

                      <div className="grid grid-cols-3 gap-3">
                        <label className="col-span-2 block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Regex Pattern
                          </span>
                          <input
                            required
                            maxLength={300}
                            type="text"
                            value={form.pattern}
                            onChange={(e) => setForm({ ...form, pattern: e.target.value })}
                            placeholder="#([a-zA-Z0-9_-]+)"
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] font-mono text-xs focus:outline-none focus:border-[var(--folio-accent)]"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Flags
                          </span>
                          <input
                            maxLength={10}
                            type="text"
                            value={form.flags}
                            onChange={(e) => setForm({ ...form, flags: e.target.value })}
                            placeholder="g"
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] font-mono text-xs focus:outline-none focus:border-[var(--folio-accent)]"
                          />
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Scope
                          </span>
                          <select
                            value={form.scope}
                            onChange={(e) =>
                              setForm({ ...form, scope: e.target.value as PluginScope })
                            }
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-sm focus:outline-none cursor-pointer"
                          >
                            <option value="inline">Inline span</option>
                            <option value="block">Full line block</option>
                          </select>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Template
                          </span>
                          <select
                            value={form.templateType}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                templateType: e.target.value as PluginTemplateType,
                              })
                            }
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-sm focus:outline-none cursor-pointer"
                          >
                            <option value="highlight">Highlight</option>
                            <option value="badge">Monospace Tag</option>
                            <option value="underline">Accent Underline</option>
                            <option value="callout">Callout Box</option>
                            <option value="math">Math Typography</option>
                            <option value="wikilink">Wiki-Link</option>
                          </select>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Accent
                          </span>
                          <select
                            value={form.accentColor}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                accentColor: e.target.value as PluginAccentColor,
                              })
                            }
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] text-sm focus:outline-none cursor-pointer"
                          >
                            <option value="blue">Cobalt Blue</option>
                            <option value="emerald">Emerald</option>
                            <option value="amber">Amber</option>
                            <option value="rose">Rose</option>
                            <option value="violet">Violet</option>
                            <option value="slate">Neutral Slate</option>
                          </select>
                        </label>
                      </div>
                    </div>

                    {/* Pinned Live Sandbox Preview Column */}
                    <div className="lg:col-span-2 rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] p-4 space-y-3 lg:sticky lg:top-0">
                      <div className="text-xs font-semibold text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]">
                        Live Sandbox Preview
                      </div>
                      <input
                        type="text"
                        value={sandboxText}
                        onChange={(e) => setSandboxText(e.target.value)}
                        placeholder="Type sample markdown to test..."
                        className="w-full min-h-[38px] px-3 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] border border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] font-mono text-xs focus:outline-none focus:border-[var(--folio-accent)]"
                      />
                      <div className="p-3 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] min-h-[68px] flex items-center">
                        <div className="w-full">{renderSandboxPreview()}</div>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]">
                    <button
                      type="button"
                      onClick={() => setPluginSubView('list')}
                      className="min-h-[42px] px-4 rounded-xl text-xs font-medium bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] hover:bg-[#EAEAE6] sepia:hover:bg-[#E4DAC6] dark:hover:bg-[#262932] transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!regexCheck.valid || !form.name.trim()}
                      className="min-h-[42px] px-5 rounded-xl text-xs font-semibold bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] disabled:opacity-40 text-white transition-colors cursor-pointer"
                    >
                      {editingId ? 'Save Changes' : 'Save Plugin'}
                    </button>
                  </div>
                </form>
              ))}

            {section === 'sync' && (
              <>
                <SettingSectionBlock
                  title="Cloud Account"
                  description="Sync workspaces, nested folders, notes, and custom syntax plugins across devices."
                >
                  <div className="p-4 space-y-3">
                    {user ? (
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-[var(--folio-accent)] text-white text-sm font-semibold flex items-center justify-center shrink-0">
                            {(user.displayName || user.email || 'F').charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold truncate">
                              {user.displayName || user.email}
                            </div>
                            <div className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate">
                              {user.email} ·{' '}
                              {syncStatus === 'syncing'
                                ? 'Syncing…'
                                : syncStatus === 'error'
                                  ? 'Sync issue'
                                  : 'Synced'}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={!canSync || syncStatus === 'syncing'}
                            onClick={() => void syncActiveDocument()}
                            className="min-h-[40px] px-3.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#EAEAE6] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#262932] active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${
                                syncStatus === 'syncing' ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Sync Now</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void signOutUser()}
                            className="min-h-[40px] px-3.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-[#EAEAE6] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#262932] active:scale-[0.98] transition-all cursor-pointer"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                            <span>Sign out</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="space-y-0.5">
                          <div className="text-sm font-medium">Local-Only Workspace</div>
                          <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                            Notes are saved in this browser. Sign in to enable multi-device cloud
                            sync.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void signInWithGoogle()}
                          className="min-h-[42px] px-4 rounded-xl bg-[var(--folio-accent)] hover:bg-[var(--folio-accent-hover)] active:scale-[0.98] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-all cursor-pointer"
                        >
                          <LogIn className="w-4 h-4" />
                          <span>Sign in with Google</span>
                        </button>
                      </div>
                    )}

                    {authError && (
                      <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200 break-words">
                        {authError}
                      </div>
                    )}
                  </div>
                </SettingSectionBlock>

                <SettingSectionBlock
                  title="Plan & Limits"
                  description={
                    user && user.emailVerified
                      ? 'Server-assigned account plan and resource allowances.'
                      : 'Default Free plan allowances. Sign in with a verified account to view your account plan and AI usage.'
                  }
                >
                  <SettingRow
                    title="Current Plan"
                    description={
                      planError
                        ? planError
                        : planLoading
                          ? 'Checking account plan…'
                          : 'Read-only. Plans are managed on the server.'
                    }
                  >
                    <span className="text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                      {plan === 'pro' ? 'Pro' : 'Free'}
                    </span>
                  </SettingRow>

                  <SettingRow
                    title="Monthly AI Credits"
                    description={
                      aiUsage
                        ? `${aiUsage.creditsUsed.toLocaleString()} used · ${aiUsage.remaining.toLocaleString()} remaining this month`
                        : 'Monthly server-enforced AI credit allowance'
                    }
                  >
                    <span className="text-xs font-medium tabular-nums text-[#525252] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                      {limits.aiCredits.toLocaleString()} / month
                    </span>
                  </SettingRow>

                  <SettingRow
                    title="Image Storage"
                    description="Per-account cloud media storage quota"
                  >
                    <span className="text-xs font-medium tabular-nums text-[#525252] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                      {limits.imageFiles.toLocaleString()} files ·{' '}
                      {formatPlanBytes(limits.imageBytes)}
                    </span>
                  </SettingRow>

                  <SettingRow
                    title="Version History"
                    description="Saved snapshots retained per note"
                  >
                    <span className="text-xs font-medium tabular-nums text-[#525252] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                      Up to {limits.versionsPerNote.toLocaleString()} / note
                    </span>
                  </SettingRow>

                  <SettingRow
                    title="Public Share Links"
                    description="Read-only snapshot share links"
                  >
                    <span className="text-xs font-medium tabular-nums text-[#525252] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                      {limits.shareLinks > 0
                        ? `Up to ${limits.shareLinks.toLocaleString()} active`
                        : 'Not included'}
                    </span>
                  </SettingRow>

                  <SettingRow
                    title="Exports"
                    description="Plain Markdown (.md) is always included on every plan"
                  >
                    <span className="text-xs font-medium text-[#525252] sepia:text-[#4E3F30] dark:text-[#D4D4D8]">
                      .md{limits.texExport ? ', .tex' : ''}
                      {limits.pdfExport ? ', PDF' : ''}
                    </span>
                  </SettingRow>
                </SettingSectionBlock>

                <SettingSectionBlock
                  title="Local Folders & Backup"
                  description="Bring existing markdown directories into NablaMD or export notes."
                >
                  <SettingRow
                    title="Import Local Folder"
                    description="Reads nested folders and .md files into a new workspace."
                  >
                    <button
                      type="button"
                      onClick={() => void handleOpenLocalFolder()}
                      className="min-h-[40px] px-3.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-xs font-medium inline-flex items-center gap-2 hover:bg-[#EAEAE6] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#262932] active:scale-[0.98] whitespace-nowrap transition-all cursor-pointer"
                    >
                      <FolderOpen className="w-4 h-4" />
                      <span>Open Local Folder</span>
                    </button>
                  </SettingRow>

                  <SettingRow
                    title="Export Active Note"
                    description={
                      activeDocument
                        ? `Export "${activeDocument.title}" as Markdown (.md), LaTeX (.tex), or PDF.`
                        : 'Open a note to export it.'
                    }
                    stacked
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={!activeDocument}
                        onClick={() => {
                          if (activeDocument) {
                            downloadMarkdownFile(activeDocument.title, activeDocument.content);
                          }
                        }}
                        className="min-h-[40px] px-3.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-xs font-medium inline-flex items-center gap-2 hover:bg-[#EAEAE6] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#262932] active:scale-[0.98] disabled:opacity-40 whitespace-nowrap transition-all cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                        <span>Markdown (.md)</span>
                      </button>

                      {onExportLatex && (
                        <button
                          type="button"
                          disabled={!activeDocument}
                          onClick={onExportLatex}
                          className="min-h-[40px] px-3.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-xs font-medium inline-flex items-center gap-2 hover:bg-[#EAEAE6] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#262932] active:scale-[0.98] disabled:opacity-40 whitespace-nowrap transition-all cursor-pointer"
                        >
                          <FileCode2 className="w-4 h-4" />
                          <span>LaTeX (.tex)</span>
                        </button>
                      )}

                      {onExportPdf && (
                        <button
                          type="button"
                          disabled={!activeDocument}
                          onClick={onExportPdf}
                          className="min-h-[40px] px-3.5 rounded-xl bg-white sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-xs font-medium inline-flex items-center gap-2 hover:bg-[#EAEAE6] sepia:hover:bg-[#FFFBF2] dark:hover:bg-[#262932] active:scale-[0.98] disabled:opacity-40 whitespace-nowrap transition-all cursor-pointer"
                        >
                          <Printer className="w-4 h-4" />
                          <span>PDF</span>
                        </button>
                      )}
                    </div>
                  </SettingRow>
                </SettingSectionBlock>

                <SettingSectionBlock
                  title="App & Offline Mode"
                  description="Install NablaMD on your device for instant launch and offline editing."
                >
                  <PWAInstallButton variant="settings" />
                </SettingSectionBlock>
              </>
            )}

            {section === 'about' && <SettingsAboutSection />}
          </div>
        </div>
      </div>

      <ContextMenu
        isOpen={Boolean(pluginMenuState)}
        position={pluginMenuState?.position}
        items={pluginMenuItems}
        onClose={() => setPluginMenuState(null)}
        ariaLabel="Plugin options"
      />
    </div>
  );
};
