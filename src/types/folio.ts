export type ThemeMode = 'light' | 'dark' | 'sepia' | 'system';
export type AccentPaletteId = 'cobalt' | 'pastel' | 'vibrant' | 'botanical' | 'amber';
export type ProseFont = 'roboto' | 'serif' | 'sans';
export type EditorMode = 'live' | 'raw' | 'read';

export type WorkspaceSourceType = 'cloud' | 'local-import';

export interface Workspace {
  id: string;
  ownerId: string;
  name: string;
  sourceType: WorkspaceSourceType;
  createdAt: number;
  updatedAt: number;
}

export interface Folder {
  id: string;
  ownerId: string;
  workspaceId: string;
  parentFolderId: string; // empty string '' when at workspace root
  name: string;
  createdAt: number;
  updatedAt: number;
}

export interface MarkdownDocument {
  id: string;
  ownerId: string;
  workspaceId: string;
  folderId: string; // empty string '' when at workspace root
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
}

export type PluginScope = 'inline' | 'block';
export type PluginTemplateType =
  | 'callout'
  | 'highlight'
  | 'badge'
  | 'wikilink'
  | 'math'
  | 'underline'
  | 'quote-card';

export type PluginAccentColor = 'blue' | 'emerald' | 'amber' | 'rose' | 'violet' | 'slate';

export interface SyntaxPlugin {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  scope: PluginScope;
  pattern: string;
  flags: string;
  templateType: PluginTemplateType;
  accentColor: PluginAccentColor;
  labelPrefix: string;
  enabled: boolean;
  isBuiltIn: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface UserPreferences {
  ownerId: string;
  theme: ThemeMode;
  proseFont: ProseFont;
  accentPalette?: AccentPaletteId;
  updatedAt: number;
}

export type SyncStatus = 'local' | 'syncing' | 'synced' | 'offline' | 'error';
