export type AiActionKind = 'chat' | 'deepReasoning' | 'vision';

/**
 * Server-wide operational limits and tuning knobs.
 * Per-plan limits (aiCredits, imageFiles, imageBytes, versionsPerNote,
 * shareLinks, texExport, pdfExport) live solely in `shared/plans.ts`.
 */
export interface AiLimitsConfig {
  perMinuteLimit: number;
  actionCosts: Record<AiActionKind, number>;
  maxOutputTokens: number;
  maxInputChars: number;
  maxImageBytes: number;
  globalDailyCreditCap: number;
  modelId: string;
  requestTimeoutMs: number;
  maxJsonBodyBytes: string;
  defaultJsonBodyLimit: string;
  maxRetryAttempts: number;
  retryBackoffMs: readonly [number, number];
  sseKeepAliveMs: number;
  maxHistoryMessages: number;
  minContextChars: number;
  contextLimits: {
    workspaceNameChars: number;
    maxWorkspaceTitles: number;
    workspaceTitleChars: number;
    noteTitleChars: number;
    noteContentChars: number;
    selectedTextChars: number;
    maxWorkspaceNotes: number;
    workspaceNoteLocationChars: number;
    workspaceNoteSnippetChars: number;
  };
  titleGeneration: {
    timeoutMs: number;
    maxOutputTokens: number;
    maxTitleChars: number;
    maxPromptChars: number;
    maxReplyExcerptChars: number;
    maxCapturedReplyChars: number;
    maxActionLabelChars: number;
    maxNoteTitleChars: number;
  };
  rateLimit: {
    windowMs: number;
    staleEntryMs: number;
    pruneIntervalMs: number;
    pruneMapThreshold: number;
  };
  ipRateLimits: {
    windowMs: number;
    apiDefaultMax: number;
    mediaUploadMax: number;
    mediaDeleteMax: number;
    versionsWriteMax: number;
    sharesWriteMax: number;
    publicShareReadMax: number;
  };
  media: {
    maxImageUploadBytes: number;
  };
  versions: {
    perMinuteLimit: number;
    maxLabelChars: number;
    deleteBatchSize: number;
  };
  shares: {
    perMinuteLimit: number;
    maxTitleChars: number;
    maxContentChars: number;
    allowedExpiryDays: readonly [7, 30, 90];
    deleteBatchSize: number;
  };
  photoToNote: {
    maxImagesPerRequest: number;
    additionalImageCost: number;
    maxTotalImageBytes: number;
    maxImageDimensionPx: number;
  };
  editNote: {
    maxOutputTokens: number;
    maxEdits: number;
    maxFindChars: number;
    maxReplaceChars: number;
    maxAnchorChars: number;
    maxInsertChars: number;
    maxNoteChars: number;
    maxMessageChars: number;
  };
}

const DEFAULT_MODEL_ID = 'gemini-4-hydrogen';

export const AI_LIMITS_CONFIG: AiLimitsConfig = {
  perMinuteLimit: 5,
  actionCosts: {
    chat: 1,
    deepReasoning: 3,
    vision: 5,
  },
  maxOutputTokens: 4096,
  maxInputChars: 48_000,
  maxImageBytes: 4 * 1024 * 1024, // 4 MiB decoded AI vision image payload
  globalDailyCreditCap: 10_000,
  modelId: process.env.GEMINI_MODEL_ID?.trim() || DEFAULT_MODEL_ID,
  requestTimeoutMs: 60_000,
  maxJsonBodyBytes: '8mb',
  defaultJsonBodyLimit: '16kb',
  maxRetryAttempts: 3,
  retryBackoffMs: [900, 2000],
  sseKeepAliveMs: 6_000,
  maxHistoryMessages: 24,
  minContextChars: 4_000,
  contextLimits: {
    workspaceNameChars: 120,
    maxWorkspaceTitles: 60,
    workspaceTitleChars: 160,
    noteTitleChars: 160,
    noteContentChars: 24_000,
    selectedTextChars: 6_000,
    maxWorkspaceNotes: 14,
    workspaceNoteLocationChars: 180,
    workspaceNoteSnippetChars: 1_200,
  },
  titleGeneration: {
    timeoutMs: 8_000,
    maxOutputTokens: 128,
    maxTitleChars: 120,
    maxPromptChars: 600,
    maxReplyExcerptChars: 1_200,
    maxCapturedReplyChars: 1_600,
    maxActionLabelChars: 80,
    maxNoteTitleChars: 120,
  },
  rateLimit: {
    windowMs: 60_000,
    staleEntryMs: 15 * 60_000,
    pruneIntervalMs: 5 * 60_000,
    pruneMapThreshold: 2_000,
  },
  ipRateLimits: {
    windowMs: 60_000,
    apiDefaultMax: 120,
    mediaUploadMax: 15,
    mediaDeleteMax: 20,
    versionsWriteMax: 30,
    sharesWriteMax: 20,
    publicShareReadMax: 30,
  },
  media: {
    maxImageUploadBytes: 6 * 1024 * 1024, // 6 MiB per note image upload
  },
  versions: {
    perMinuteLimit: 20,
    maxLabelChars: 80,
    deleteBatchSize: 400,
  },
  shares: {
    perMinuteLimit: 10,
    maxTitleChars: 160,
    maxContentChars: 250_000,
    allowedExpiryDays: [7, 30, 90],
    deleteBatchSize: 400,
  },
  photoToNote: {
    maxImagesPerRequest: 5,
    additionalImageCost: 2,
    maxTotalImageBytes: 5 * 1024 * 1024, // 5 MiB total decoded (~6.7 MB base64, safely under 8mb JSON body cap)
    maxImageDimensionPx: 1600,
  },
  editNote: {
    maxOutputTokens: 12_288,
    maxEdits: 20,
    maxFindChars: 2_000,
    maxReplaceChars: 4_000,
    maxAnchorChars: 2_000,
    maxInsertChars: 4_000,
    maxNoteChars: 120,
    maxMessageChars: 300,
  },
};
