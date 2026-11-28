import 'dotenv/config';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getPlanLimits } from './shared/plans.ts';
import { AI_LIMITS_CONFIG } from './server/aiLimits.ts';
import {
  computeRequestCost,
  consumePerMinuteToken,
  type CreditReservation,
  getUserUsageSummary,
  isFirestorePermissionError,
  refundCredits,
  reserveCredits,
} from './server/aiQuota.ts';
import { getUserPlan } from './server/entitlements.ts';
import { verifyFirebaseIdToken } from './server/firebaseAuth.ts';
import {
  deleteUserAsset,
  detectImageMimeFromMagicBytes,
  getUserAsset,
  isMediaStorageConfigured,
  MAX_IMAGE_UPLOAD_BYTES,
  MediaQuotaExceededError,
  SAFE_ASSET_ID_RE,
  uploadUserAsset,
} from './server/mediaStorage.ts';
import {
  consumeVersionRateToken,
  createFirestoreVersionStore,
  createNoteVersion,
  deleteNoteCascade,
  deleteNoteVersion,
  listNoteVersions,
  NoteNotFoundError,
  parseCreateVersionBody,
  parseUpdateVersionBody,
  restoreNoteVersion,
  SAFE_DOC_ID_RE,
  SAFE_VERSION_ID_RE,
  setNoteVersionPinned,
  VersionCapReachedError,
  VersionNotFoundError,
  VersionValidationError,
} from './server/noteVersions.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

interface WorkspaceNoteSnippet {
  title: string;
  folder?: string;
  snippet: string;
}

interface AiImageAttachmentPayload {
  data?: string;
  mimeType?: string;
}

interface AiChatRequestBody {
  messages?: ChatTurn[];
  scope?: 'note' | 'selection' | 'workspace';
  reasoning?: 'quick' | 'deep';
  action?: string;
  image?: AiImageAttachmentPayload | null;
  note?: {
    id?: string;
    title?: string;
    content?: string;
  } | null;
  selectedText?: string;
  workspaceName?: string;
  workspaceTitles?: string[];
  workspaceNotes?: WorkspaceNoteSnippet[];
}

interface UsageMetadataSnapshot {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets and restart.'
    ) as Error & { status?: number };
    err.status = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildContextMarkdown(body: AiChatRequestBody, maxContextChars: number): string {
  const limits = AI_LIMITS_CONFIG.contextLimits;
  const sections: string[] = [];

  if (body.workspaceName) {
    sections.push(
      `Active Workspace: ${String(body.workspaceName).slice(0, limits.workspaceNameChars)}`
    );
  }

  if (Array.isArray(body.workspaceTitles) && body.workspaceTitles.length > 0) {
    const cappedTitles = body.workspaceTitles
      .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      .slice(0, limits.maxWorkspaceTitles)
      .map((t) => t.slice(0, limits.workspaceTitleChars));
    if (cappedTitles.length > 0) {
      sections.push(
        `Workspace Notes (valid [[Wiki-Link]] targets):\n${cappedTitles.map((t) => `- [[${t}]]`).join('\n')}`
      );
    }
  }

  if (body.note) {
    const title =
      typeof body.note.title === 'string'
        ? body.note.title.trim().slice(0, limits.noteTitleChars)
        : '';
    const content =
      typeof body.note.content === 'string'
        ? body.note.content.slice(0, limits.noteContentChars)
        : '';
    sections.push(
      `Active Note Title: ${title || 'Untitled Note'}\nActive Note Markdown:\n\`\`\`markdown\n${content}\n\`\`\``
    );
  } else {
    sections.push('Active Note: None currently open.');
  }

  if (typeof body.selectedText === 'string' && body.selectedText.trim()) {
    sections.push(
      `Focused Editor Selection:\n\`\`\`markdown\n${body.selectedText.slice(0, limits.selectedTextChars)}\n\`\`\``
    );
  }

  if (
    body.scope === 'workspace' &&
    Array.isArray(body.workspaceNotes) &&
    body.workspaceNotes.length > 0
  ) {
    const formatted = body.workspaceNotes
      .slice(0, limits.maxWorkspaceNotes)
      .filter((item) => item && typeof item.title === 'string' && typeof item.snippet === 'string')
      .map((item) => {
        const loc = item.folder ? `${item.folder}/${item.title}` : item.title;
        return `### ${loc.slice(0, limits.workspaceNoteLocationChars)}\n${item.snippet.slice(0, limits.workspaceNoteSnippetChars)}`;
      })
      .join('\n\n');
    if (formatted) {
      sections.push(`Other Notes in Workspace:\n${formatted}`);
    }
  }

  const joined = sections.join('\n\n---\n\n');
  return joined.length > maxContextChars ? joined.slice(0, maxContextChars) : joined;
}

function buildSystemInstruction(body: AiChatRequestBody): string {
  const scopeNote =
    body.scope === 'selection' && body.selectedText?.trim()
      ? 'Prioritize the user’s Focused Editor Selection, while keeping the rest of the active note as surrounding context.'
      : body.scope === 'workspace'
        ? 'Synthesize across the active note and the provided Workspace Notes when helpful, citing note names as [[Note Title]] wiki-links.'
        : 'Focus primarily on the user’s currently open note.';

  return [
    'You are the writing and thinking partner inside NablaMD, a minimalist STEM and technical markdown notebook.',
    scopeNote,
    'Follow these guidelines strictly:',
    '- Be crisp, practical, and respectful of the user’s voice. Never invent facts that are not in the user’s notes or general knowledge.',
    '- When producing prose, outlines, summaries, action items, tables, YAML properties, or LaTeX intended to go into the note, write clean NablaMD-compatible Markdown directly (GFM tables, task lists `- [ ]`, callouts `> [!note] ...`, highlights `==text==`, inline math `$...$`, block math `$$...$$`, YAML frontmatter `---`, and `[[Wiki-Links]]` matching existing workspace titles when relevant).',
    '- If the user asks for a rewrite or generated section/table/properties/formula that they will apply or insert into their note, put the ready-to-insert Markdown cleanly so they can insert or apply it in one click, avoiding unnecessary filler.',
    '- For explanatory questions, answer clearly with structured markdown headings/lists/math where appropriate.',
  ].join('\n');
}

function unwrapErrorMessage(raw: string): { status?: number; message: string } {
  let current = raw.trim();
  let extractedStatus: number | undefined;

  for (let depth = 0; depth < 4; depth += 1) {
    if (!current.startsWith('{')) break;
    try {
      const parsed = JSON.parse(current) as {
        error?: { code?: number; status?: string; message?: string };
        message?: string;
        code?: number;
      };
      if (typeof parsed.error?.code === 'number') {
        extractedStatus = parsed.error.code;
      } else if (typeof parsed.code === 'number') {
        extractedStatus = parsed.code;
      }
      const nextMsg = parsed.error?.message || parsed.message;
      if (typeof nextMsg === 'string' && nextMsg.trim() && nextMsg.trim() !== current) {
        current = nextMsg.trim();
        continue;
      }
      break;
    } catch {
      break;
    }
  }

  return { status: extractedStatus, message: current };
}

function extractUpstreamError(err: unknown): {
  status: number;
  message: string;
  retryable: boolean;
} {
  const fallback = {
    status: 500,
    message: 'Unable to reach Gemini right now. Please try again.',
    retryable: true,
  };
  if (!err || typeof err !== 'object') return fallback;

  const anyErr = err as { status?: number; code?: number; message?: string; name?: string };
  if (anyErr.name === 'TimeoutError' || anyErr.message === 'AI_REQUEST_TIMEOUT') {
    return {
      status: 504,
      message: 'The assistant request timed out. Your credits were refunded — please try again.',
      retryable: false,
    };
  }

  let status =
    typeof anyErr.status === 'number' && anyErr.status >= 400 && anyErr.status < 600
      ? anyErr.status
      : typeof anyErr.code === 'number' && anyErr.code >= 400 && anyErr.code < 600
        ? anyErr.code
        : 500;

  let message =
    typeof anyErr.message === 'string' && anyErr.message.trim()
      ? anyErr.message.trim()
      : fallback.message;

  const unwrapped = unwrapErrorMessage(message);
  message = unwrapped.message || fallback.message;
  if (unwrapped.status && unwrapped.status >= 400 && unwrapped.status < 600) {
    status = unwrapped.status;
  }

  const lower = message.toLowerCase();
  if (status === 403 || lower.includes('permission_denied') || lower.includes('api_key_invalid')) {
    message = 'AI service authentication failed. Please try again later.';
  } else if (status === 429 || lower.includes('resource_exhausted')) {
    message = 'The AI service is temporarily busy. Please try again shortly.';
  }

  const retryable =
    status === 503 ||
    status === 500 ||
    status === 502 ||
    status === 504 ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('overloaded') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset');

  return { status, message, retryable };
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function sanitizeConversationTitle(raw: string): string | null {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;

  let cleaned = firstLine
    .replace(/^(?:conversation\s+title|title)\s*:\s*/i, '')
    .replace(/^[#>*\-•\s]+/, '')
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[.!?:;]+$/, '')
    .trim();

  if (!cleaned) return null;
  const maxChars = AI_LIMITS_CONFIG.titleGeneration.maxTitleChars;
  if (cleaned.length > maxChars) {
    cleaned = cleaned.slice(0, maxChars).trim();
  }
  return cleaned;
}

async function generateConversationTitle(
  ai: GoogleGenAI,
  opts: {
    userPrompt: string;
    assistantReply: string;
    noteTitle?: string;
    actionLabel?: string;
    parentSignal: AbortSignal;
  }
): Promise<string | null> {
  if (opts.parentSignal.aborted) return null;

  const titleCfg = AI_LIMITS_CONFIG.titleGeneration;
  const titleController = new AbortController();
  const onParentAbort = () => titleController.abort();
  opts.parentSignal.addEventListener('abort', onParentAbort, { once: true });
  const timer = setTimeout(() => {
    titleController.abort();
  }, titleCfg.timeoutMs);

  try {
    const contextLines: string[] = [];
    if (opts.noteTitle?.trim()) {
      contextLines.push(
        `Active note: ${opts.noteTitle.trim().slice(0, titleCfg.maxNoteTitleChars)}`
      );
    }
    if (opts.actionLabel?.trim()) {
      contextLines.push(
        `Action: ${opts.actionLabel.trim().slice(0, titleCfg.maxActionLabelChars)}`
      );
    }
    contextLines.push(`User message:\n${opts.userPrompt.trim().slice(0, titleCfg.maxPromptChars)}`);
    contextLines.push(
      `Assistant response excerpt:\n${opts.assistantReply.trim().slice(0, titleCfg.maxReplyExcerptChars)}`
    );

    const response = await ai.models.generateContent({
      model: AI_LIMITS_CONFIG.modelId,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `${contextLines.join('\n\n')}\n\nWrite a short, descriptive title (3 to 6 words) for this conversation.`,
            },
          ],
        },
      ],
      config: {
        systemInstruction:
          'You name chat conversations cleanly. Output ONLY a concise plain-text title of 3 to 6 words in sentence or title case. Never include quotation marks, markdown, numbering, prefixes, or a trailing period.',
        maxOutputTokens: titleCfg.maxOutputTokens,
        thinkingConfig: {
          thinkingLevel: ThinkingLevel.LOW,
        },
        abortSignal: titleController.signal,
      },
    });

    const rawText = typeof response.text === 'string' ? response.text : '';
    return sanitizeConversationTitle(rawText);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    opts.parentSignal.removeEventListener('abort', onParentAbort);
  }
}

function validateAndDecodeImageAttachment(
  image: AiImageAttachmentPayload | null | undefined
):
  | { ok: true; value: { mimeType: string; base64Data: string; sizeBytes: number } | null }
  | { ok: false; status: number; error: string } {
  if (!image) return { ok: true, value: null };
  if (typeof image.data !== 'string' || !image.data.trim()) {
    return { ok: false, status: 400, error: 'Image attachment data is empty.' };
  }

  const rawData = image.data.trim();
  const commaIdx = rawData.startsWith('data:') ? rawData.indexOf(',') : -1;
  const base64Payload = (commaIdx >= 0 ? rawData.slice(commaIdx + 1) : rawData).replace(/\s+/g, '');

  if (!base64Payload || !/^[A-Za-z0-9+/=]+$/.test(base64Payload)) {
    return { ok: false, status: 400, error: 'Invalid base64 image encoding.' };
  }

  // Fast pre-check before decoding full buffer
  const estimatedBytes = Math.floor((base64Payload.length * 3) / 4);
  if (estimatedBytes > AI_LIMITS_CONFIG.maxImageBytes + 1024) {
    return {
      ok: false,
      status: 413,
      error: `Image exceeds the ${Math.round(AI_LIMITS_CONFIG.maxImageBytes / (1024 * 1024))} MB limit.`,
    };
  }

  const buf = Buffer.from(base64Payload, 'base64');
  if (buf.length === 0) {
    return { ok: false, status: 400, error: 'Image attachment is empty.' };
  }
  if (buf.length > AI_LIMITS_CONFIG.maxImageBytes) {
    return {
      ok: false,
      status: 413,
      error: `Image exceeds the ${Math.round(AI_LIMITS_CONFIG.maxImageBytes / (1024 * 1024))} MB limit.`,
    };
  }

  const detectedMime = detectImageMimeFromMagicBytes(buf);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported image format. Only PNG, JPEG, WebP, and GIF images are supported.',
    };
  }

  return {
    ok: true,
    value: {
      mimeType: detectedMime,
      base64Data: buf.toString('base64'),
      sizeBytes: buf.length,
    },
  };
}

function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '*') return null;
  try {
    const parsed = new URL(trimmed);
    if (!parsed.protocol || !parsed.host) return null;
    if (parsed.origin && parsed.origin !== 'null') {
      return parsed.origin.toLowerCase();
    }
    return `${parsed.protocol}//${parsed.host}`.toLowerCase();
  } catch {
    return null;
  }
}

function loadAllowedOrigins(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS || '';
  const allowed = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = normalizeOrigin(part);
    if (normalized) {
      allowed.add(normalized);
    }
  }
  return allowed;
}

const ALLOWED_ORIGINS = loadAllowedOrigins();

/**
 * Enforces same-origin requests on /api/* by default, while allowing explicitly
 * configured origins from the comma-separated ALLOWED_ORIGINS env var (e.g. native apps).
 * Never emits wildcard Access-Control-Allow-Origin headers.
 */
function enforceAllowedOriginApi(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const originHeader = req.headers.origin;
  if (!originHeader) {
    next();
    return;
  }

  const normalizedOrigin = normalizeOrigin(originHeader);
  if (!normalizedOrigin) {
    res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    return;
  }

  const rawHost = (req.get('x-forwarded-host') || req.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  let isSameOrigin = false;
  try {
    const parsedOrigin = new URL(originHeader);
    if (rawHost && parsedOrigin.host.toLowerCase() === rawHost) {
      isSameOrigin = true;
    }
  } catch {
    isSameOrigin = false;
  }

  if (isSameOrigin) {
    next();
    return;
  }

  if (ALLOWED_ORIGINS.has(normalizedOrigin)) {
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
}

async function startServer() {
  const app = express();

  // Trust exactly 1 proxy hop (Cloud Run load balancer) so req.ip reflects the real client IP.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Security headers via Helmet; CSP starts in report-only mode so violations can be audited first.
  app.use(
    helmet({
      // Allow Firebase Google signInWithPopup to communicate with window.opener.
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      // Do not block Google Fonts or Firebase subresources via COEP.
      crossOriginEmbedderPolicy: false,
      // Leave framing to report-only CSP frame-ancestors so preview iframes remain usable while auditing.
      frameguard: false,
      contentSecurityPolicy: {
        reportOnly: true,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          fontSrc: ["'self'"],
          imgSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'self'"],
          workerSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'self'"],
        },
      },
    })
  );

  // Strict same-origin guard and IP-keyed rate limits on all /api/* routes.
  const apiDefaultLimiter = rateLimit({
    windowMs: AI_LIMITS_CONFIG.ipRateLimits.windowMs,
    limit: AI_LIMITS_CONFIG.ipRateLimits.apiDefaultMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests from this IP. Please slow down and try again shortly.' },
  });

  const mediaUploadLimiter = rateLimit({
    windowMs: AI_LIMITS_CONFIG.ipRateLimits.windowMs,
    limit: AI_LIMITS_CONFIG.ipRateLimits.mediaUploadMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many image uploads. Please wait a minute before uploading again.' },
  });

  const mediaDeleteLimiter = rateLimit({
    windowMs: AI_LIMITS_CONFIG.ipRateLimits.windowMs,
    limit: AI_LIMITS_CONFIG.ipRateLimits.mediaDeleteMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many delete requests. Please wait a minute and try again.' },
  });

  const versionsWriteLimiter = rateLimit({
    windowMs: AI_LIMITS_CONFIG.ipRateLimits.windowMs,
    limit: AI_LIMITS_CONFIG.ipRateLimits.versionsWriteMax,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many version history requests. Please wait a minute and try again.' },
  });

  app.use('/api', enforceAllowedOriginApi, apiDefaultLimiter);

  // Separate, tight JSON parsers: 16kb default for standard API routes, 8mb only for /api/ai/chat.
  const aiChatJsonParser = express.json({ limit: AI_LIMITS_CONFIG.maxJsonBodyBytes });
  const defaultApiJsonParser = express.json({ limit: AI_LIMITS_CONFIG.defaultJsonBodyLimit });

  app.use('/api', (req, res, next) => {
    if (req.path === '/ai/chat' || req.path === '/media/upload') {
      next();
      return;
    }
    defaultApiJsonParser(req, res, next);
  });

  app.get('/api/health', async (req, res) => {
    const user = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user || user.emailVerified !== true) {
      res.json({ ok: true });
      return;
    }
    res.json({
      ok: true,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      mediaConfigured: isMediaStorageConfigured(),
    });
  });

  app.get('/api/media/status', async (req, res) => {
    const user = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user || user.emailVerified !== true) {
      res.json({ ok: true });
      return;
    }
    res.json({
      ok: true,
      configured: isMediaStorageConfigured(),
    });
  });

  app.get('/api/me', async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required.' });
        return;
      }

      const plan = await getUserPlan(user.uid);
      const limits = getPlanLimits(plan);
      const aiUsage = await getUserUsageSummary(user.uid, plan);
      res.json({ plan, limits, aiUsage });
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        console.error('Account plan Firestore permission error:', err);
        res.status(503).json({
          error: 'Account plan information is temporarily unavailable.',
        });
        return;
      }
      console.error('Failed to load account plan:', err);
      res.status(500).json({ error: 'Unable to load account plan right now.' });
    }
  });

  app.post(
    '/api/media/upload',
    mediaUploadLimiter,
    express.raw({
      type: ['image/webp', 'image/png', 'image/jpeg', 'image/gif'],
      limit: MAX_IMAGE_UPLOAD_BYTES,
    }),
    async (req, res) => {
      try {
        const user = await verifyFirebaseIdToken(req.headers.authorization);
        if (!user || user.emailVerified !== true) {
          res.status(401).json({ error: 'Verified account required to upload media.' });
          return;
        }

        if (!isMediaStorageConfigured()) {
          res.status(503).json({ error: 'Cloud media storage is not configured.' });
          return;
        }

        const rawAssetId = typeof req.query.assetId === 'string' ? req.query.assetId.trim() : '';
        if (!rawAssetId || !SAFE_ASSET_ID_RE.test(rawAssetId)) {
          res.status(400).json({ error: 'Invalid asset identifier.' });
          return;
        }

        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          res.status(400).json({ error: 'Empty or unsupported image payload.' });
          return;
        }

        if (req.body.length > MAX_IMAGE_UPLOAD_BYTES) {
          res.status(413).json({
            error: `Image exceeds the ${Math.round(MAX_IMAGE_UPLOAD_BYTES / (1024 * 1024))} MB upload limit.`,
          });
          return;
        }

        const detectedMime = detectImageMimeFromMagicBytes(req.body);
        if (!detectedMime) {
          res.status(400).json({
            error: 'Unsupported image format. Only WebP, PNG, JPEG, and GIF are accepted.',
          });
          return;
        }

        const plan = await getUserPlan(user.uid);
        const result = await uploadUserAsset(user.uid, rawAssetId, req.body, detectedMime, plan);
        res.status(201).json({
          ok: true,
          assetId: result.assetId,
          sizeBytes: result.sizeBytes,
          contentType: result.contentType,
        });
      } catch (err) {
        if (err instanceof MediaQuotaExceededError) {
          res.status(413).json({ error: err.message });
          return;
        }
        if (isFirestorePermissionError(err)) {
          console.error('Media upload entitlement Firestore permission error:', err);
          res.status(503).json({ error: 'Unable to verify account storage limits right now.' });
          return;
        }

        const anyErr = err as {
          status?: number;
          name?: string;
          Code?: string;
          code?: string;
          $metadata?: { httpStatusCode?: number };
        };
        const code = String(anyErr?.Code || anyErr?.code || anyErr?.name || 'StorageError').slice(
          0,
          64
        );
        const upstreamStatus =
          typeof anyErr?.$metadata?.httpStatusCode === 'number'
            ? anyErr.$metadata.httpStatusCode
            : undefined;
        const rawErrMsg = (err instanceof Error ? err.message : String(err))
          .replace(/[\r\n]+/g, ' ')
          .slice(0, 240);
        console.error(
          `Media upload failed: code=${code} upstream=${upstreamStatus ?? 'none'} msg=${rawErrMsg}`
        );

        const clientStatus = anyErr?.status === 503 ? 503 : 502;
        const clientMessage =
          clientStatus === 503
            ? 'Cloud media storage is not configured.'
            : 'Unable to upload image right now. Please try again.';

        res.status(clientStatus).json({ error: clientMessage });
      }
    }
  );

  app.get('/api/media/:assetId', async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to access media.' });
        return;
      }

      const assetId = (req.params.assetId || '').trim();
      if (!assetId || !SAFE_ASSET_ID_RE.test(assetId)) {
        res.status(400).json({ error: 'Invalid asset identifier.' });
        return;
      }

      if (!isMediaStorageConfigured()) {
        res.status(503).json({ error: 'Cloud media storage is not configured.' });
        return;
      }

      const asset = await getUserAsset(user.uid, assetId);
      if (!asset) {
        res.status(404).json({ error: 'Media asset not found.' });
        return;
      }

      res.setHeader('Content-Type', asset.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', 'inline');
      res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
      res.status(200).send(asset.body);
    } catch (err) {
      const status =
        typeof (err as { status?: number })?.status === 'number' &&
        (err as { status: number }).status === 503
          ? 503
          : 500;
      console.error('Media fetch failed:', err);
      res.status(status).json({ error: 'Failed to load media asset.' });
    }
  });

  app.delete('/api/media/:assetId', mediaDeleteLimiter, async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to delete media.' });
        return;
      }

      if (!isMediaStorageConfigured()) {
        res.status(503).json({ error: 'Cloud media storage is not configured.' });
        return;
      }

      const assetId = (req.params.assetId || '').trim();
      if (!assetId || !SAFE_ASSET_ID_RE.test(assetId)) {
        res.status(400).json({ error: 'Invalid asset identifier.' });
        return;
      }

      await deleteUserAsset(user.uid, assetId);
      res.json({ ok: true });
    } catch (err) {
      console.error('Media delete failed:', err);
      res.status(500).json({ error: 'Failed to delete media asset.' });
    }
  });

  // --- Authenticated, Server-Enforced Note Version History Endpoints ---
  app.get('/api/notes/:docId/versions', async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to view version history.' });
        return;
      }

      const docId = (req.params.docId || '').trim();
      if (!SAFE_DOC_ID_RE.test(docId)) {
        res.status(400).json({ error: 'Invalid note identifier.' });
        return;
      }

      const store = createFirestoreVersionStore();
      const result = await listNoteVersions(store, { uid: user.uid, docId });
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VersionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof NoteNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (isFirestorePermissionError(err)) {
        console.error('Version list Firestore permission error:', err);
        res.status(503).json({ error: 'Version history is temporarily unavailable.' });
        return;
      }
      console.error('Failed to list note versions:', err);
      res.status(500).json({ error: 'Unable to load version history right now.' });
    }
  });

  app.post('/api/notes/:docId/versions', versionsWriteLimiter, async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to save versions.' });
        return;
      }

      const docId = (req.params.docId || '').trim();
      if (!SAFE_DOC_ID_RE.test(docId)) {
        res.status(400).json({ error: 'Invalid note identifier.' });
        return;
      }

      const parsed = parseCreateVersionBody(req.body);

      const rateCheck = consumeVersionRateToken(user.uid);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        res.status(429).json({
          error: `Too many version saves. Please wait ${rateCheck.retryAfterSeconds}s before trying again.`,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        });
        return;
      }

      const store = createFirestoreVersionStore();
      const result = await createNoteVersion(store, {
        uid: user.uid,
        docId,
        reason: parsed.reason,
        label: parsed.label,
      });

      res.status(result.skipped ? 200 : 201).json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VersionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof NoteNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof VersionCapReachedError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          plan: err.plan,
          limit: err.limit,
          pinnedCount: err.pinnedCount,
          upgradeHint: err.upgradeHint,
        });
        return;
      }
      if (isFirestorePermissionError(err)) {
        console.error('Version create Firestore permission error:', err);
        res.status(503).json({ error: 'Version history is temporarily unavailable.' });
        return;
      }
      console.error('Failed to create note version:', err);
      res.status(500).json({ error: 'Unable to save version snapshot right now.' });
    }
  });

  app.post('/api/notes/:docId/versions/:versionId/restore', versionsWriteLimiter, async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to restore versions.' });
        return;
      }

      const docId = (req.params.docId || '').trim();
      const versionId = (req.params.versionId || '').trim();
      if (!SAFE_DOC_ID_RE.test(docId) || !SAFE_VERSION_ID_RE.test(versionId)) {
        res.status(400).json({ error: 'Invalid note or version identifier.' });
        return;
      }

      const rateCheck = consumeVersionRateToken(user.uid);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        res.status(429).json({
          error: `Too many version requests. Please wait ${rateCheck.retryAfterSeconds}s before trying again.`,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        });
        return;
      }

      const store = createFirestoreVersionStore();
      const result = await restoreNoteVersion(store, {
        uid: user.uid,
        docId,
        versionId,
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VersionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof NoteNotFoundError || err instanceof VersionNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof VersionCapReachedError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          plan: err.plan,
          limit: err.limit,
          pinnedCount: err.pinnedCount,
          upgradeHint: err.upgradeHint,
        });
        return;
      }
      if (isFirestorePermissionError(err)) {
        console.error('Version restore Firestore permission error:', err);
        res.status(503).json({ error: 'Version history is temporarily unavailable.' });
        return;
      }
      console.error('Failed to restore note version:', err);
      res.status(500).json({ error: 'Unable to restore version right now.' });
    }
  });

  app.patch('/api/notes/:docId/versions/:versionId', versionsWriteLimiter, async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to update versions.' });
        return;
      }

      const docId = (req.params.docId || '').trim();
      const versionId = (req.params.versionId || '').trim();
      if (!SAFE_DOC_ID_RE.test(docId) || !SAFE_VERSION_ID_RE.test(versionId)) {
        res.status(400).json({ error: 'Invalid note or version identifier.' });
        return;
      }

      const { pinned } = parseUpdateVersionBody(req.body);

      const rateCheck = consumeVersionRateToken(user.uid);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        res.status(429).json({
          error: `Too many version requests. Please wait ${rateCheck.retryAfterSeconds}s before trying again.`,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        });
        return;
      }

      const store = createFirestoreVersionStore();
      const result = await setNoteVersionPinned(store, {
        uid: user.uid,
        docId,
        versionId,
        pinned,
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VersionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof NoteNotFoundError || err instanceof VersionNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof VersionCapReachedError) {
        res.status(409).json({
          error: err.message,
          code: err.code,
          plan: err.plan,
          limit: err.limit,
          pinnedCount: err.pinnedCount,
          upgradeHint: err.upgradeHint,
        });
        return;
      }
      if (isFirestorePermissionError(err)) {
        console.error('Version pin update Firestore permission error:', err);
        res.status(503).json({ error: 'Version history is temporarily unavailable.' });
        return;
      }
      console.error('Failed to update note version pin state:', err);
      res.status(500).json({ error: 'Unable to update version right now.' });
    }
  });

  app.delete('/api/notes/:docId/versions/:versionId', versionsWriteLimiter, async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to delete versions.' });
        return;
      }

      const docId = (req.params.docId || '').trim();
      const versionId = (req.params.versionId || '').trim();
      if (!SAFE_DOC_ID_RE.test(docId) || !SAFE_VERSION_ID_RE.test(versionId)) {
        res.status(400).json({ error: 'Invalid note or version identifier.' });
        return;
      }

      const rateCheck = consumeVersionRateToken(user.uid);
      if (!rateCheck.allowed) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
        res.status(429).json({
          error: `Too many version requests. Please wait ${rateCheck.retryAfterSeconds}s before trying again.`,
          retryAfterSeconds: rateCheck.retryAfterSeconds,
        });
        return;
      }

      const store = createFirestoreVersionStore();
      const result = await deleteNoteVersion(store, {
        uid: user.uid,
        docId,
        versionId,
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof VersionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof NoteNotFoundError || err instanceof VersionNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (isFirestorePermissionError(err)) {
        console.error('Version delete Firestore permission error:', err);
        res.status(503).json({ error: 'Version history is temporarily unavailable.' });
        return;
      }
      console.error('Failed to delete note version:', err);
      res.status(500).json({ error: 'Unable to delete version right now.' });
    }
  });

  app.delete('/api/notes/:docId', mediaDeleteLimiter, async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({ error: 'Verified account required to delete notes.' });
        return;
      }

      const docId = (req.params.docId || '').trim();
      if (!SAFE_DOC_ID_RE.test(docId)) {
        res.status(400).json({ error: 'Invalid note identifier.' });
        return;
      }

      const store = createFirestoreVersionStore();
      const result = await deleteNoteCascade(store, { uid: user.uid, docId });
      res.json({ ok: true, deletedDocId: docId, ...result });
    } catch (err) {
      if (err instanceof VersionValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof NoteNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (isFirestorePermissionError(err)) {
        console.error('Cascade delete Firestore permission error:', err);
        res.status(503).json({ error: 'Unable to delete note right now.' });
        return;
      }
      console.error('Failed to cascade-delete note:', err);
      res.status(500).json({ error: 'Unable to delete note right now.' });
    }
  });

  // --- Authenticated AI Usage Summary Endpoint ---
  app.get('/api/ai/usage', async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user || user.emailVerified !== true) {
        res.status(401).json({
          error: 'Sign in with a verified email account to use Nabla Assistant.',
        });
        return;
      }

      const plan = await getUserPlan(user.uid);
      const summary = await getUserUsageSummary(user.uid, plan);
      res.json(summary);
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        console.error('AI usage Firestore permission error:', err);
        res.status(503).json({
          error: 'AI credit tracking is temporarily unavailable.',
        });
        return;
      }
      console.error('Failed to load AI usage summary:', err);
      res.status(500).json({ error: 'Unable to load AI credit usage right now.' });
    }
  });

  // --- Authenticated, Quota-Enforced AI Chat Streaming Endpoint ---
  app.post('/api/ai/chat', aiChatJsonParser, async (req, res) => {
    const requestStartedAt = Date.now();

    // 1. AUTH: Require verified Firebase ID token with emailVerified === true
    const user = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user || user.emailVerified !== true) {
      res.status(401).json({
        error: 'Sign in with a verified email account to use Nabla Assistant.',
      });
      return;
    }

    // 2. INPUT & IMAGE VALIDATION BEFORE SPENDING CREDITS (never trust client size or MIME claims)
    const body = (req.body || {}) as AiChatRequestBody;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const cleanedMessages = rawMessages
      .filter(
        (m): m is ChatTurn =>
          Boolean(m) &&
          (m.role === 'user' || m.role === 'model') &&
          typeof m.text === 'string' &&
          m.text.trim().length > 0
      )
      .slice(-AI_LIMITS_CONFIG.maxHistoryMessages);

    if (
      cleanedMessages.length === 0 ||
      cleanedMessages[cleanedMessages.length - 1].role !== 'user'
    ) {
      res.status(400).json({ error: 'A user prompt message is required.' });
      return;
    }

    const totalMessageChars = cleanedMessages.reduce((sum, m) => sum + m.text.length, 0);
    if (totalMessageChars > AI_LIMITS_CONFIG.maxInputChars) {
      res.status(413).json({
        error: `Prompt history exceeds the ${AI_LIMITS_CONFIG.maxInputChars.toLocaleString()} character limit.`,
      });
      return;
    }

    const imageCheck = validateAndDecodeImageAttachment(body.image);
    if (!imageCheck.ok) {
      res.status(imageCheck.status).json({ error: imageCheck.error });
      return;
    }
    const validatedImage = imageCheck.value;

    // Ensure Gemini API key is configured before consuming rate-limit tokens or credits
    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch (err) {
      console.error('AI client configuration error:', err);
      res.status(503).json({ error: 'AI assistant is not configured on the server.' });
      return;
    }

    // 3. ENFORCE IN-MEMORY PER-MINUTE TOKEN BUCKET KEYED BY UID
    const rateLimitResult = consumePerMinuteToken(user.uid, AI_LIMITS_CONFIG.perMinuteLimit);
    if (!rateLimitResult.allowed) {
      res.setHeader('Retry-After', String(rateLimitResult.retryAfterSeconds));
      res.status(429).json({
        error: `Too many requests. Please wait ${rateLimitResult.retryAfterSeconds}s before trying again.`,
        retryAfterSeconds: rateLimitResult.retryAfterSeconds,
      });
      return;
    }

    // 4. COMPUTE COST SERVER-SIDE & RESERVE CREDITS IN ONE FIRESTORE TRANSACTION
    const { action, cost } = computeRequestCost({
      hasImage: Boolean(validatedImage),
      reasoning: body.reasoning,
    });

    let reservation: CreditReservation;
    try {
      const reserveResult = await reserveCredits(user.uid, cost);
      if (!reserveResult.ok) {
        if (reserveResult.reason === 'monthly_quota_exceeded') {
          res.status(402).json({
            error: `Monthly credit limit reached (${reserveResult.creditsUsed}/${reserveResult.creditsLimit} credits used).`,
            creditsUsed: reserveResult.creditsUsed,
            creditsLimit: reserveResult.creditsLimit,
            resetsAt: reserveResult.resetsAt,
          });
          return;
        }
        res.status(402).json({
          error:
            'Daily service AI credit cap reached. Please try again after the daily UTC reset.',
          creditsUsed: reserveResult.creditsUsed,
          creditsLimit: reserveResult.creditsLimit,
          resetsAt: reserveResult.dailyResetsAt,
          globalCapReached: true,
        });
        return;
      }
      reservation = reserveResult.reservation;
    } catch (err) {
      if (isFirestorePermissionError(err)) {
        console.error('AI chat Firestore permission error (reserveCredits):', err);
        res.status(503).json({
          error: 'AI credit tracking is temporarily unavailable.',
        });
        return;
      }
      console.error('Failed to reserve AI credits:', err);
      res.status(500).json({ error: 'Unable to reserve AI credits right now.' });
      return;
    }

    // 5. PREPARE GEMINI REQUEST WITH SERVER-SIDE LIMITS & TIMEOUT
    const remainingContextBudget = Math.max(
      AI_LIMITS_CONFIG.minContextChars,
      AI_LIMITS_CONFIG.maxInputChars - totalMessageChars
    );
    const contextBlock = buildContextMarkdown(body, remainingContextBudget);
    const systemInstruction = `${buildSystemInstruction(body)}\n\n## Current Notebook Context\n${contextBlock}`;
    const thinkingLevel = body.reasoning === 'deep' ? ThinkingLevel.HIGH : ThinkingLevel.LOW;

    const contents = cleanedMessages.map((turn, idx) => {
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        { text: turn.text },
      ];
      if (validatedImage && idx === cleanedMessages.length - 1 && turn.role === 'user') {
        parts.push({
          inlineData: {
            mimeType: validatedImage.mimeType,
            data: validatedImage.base64Data,
          },
        });
      }
      return {
        role: turn.role,
        parts,
      };
    });

    const abortController = new AbortController();
    const clientAbortController = new AbortController();
    let clientClosed = false;
    let timedOut = false;

    const requestTimeout = setTimeout(() => {
      timedOut = true;
      abortController.abort(new Error('AI_REQUEST_TIMEOUT'));
    }, AI_LIMITS_CONFIG.requestTimeoutMs);

    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        clientAbortController.abort();
        abortController.abort();
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    res.write(': connected\n\n');

    const keepAliveTimer = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, AI_LIMITS_CONFIG.sseKeepAliveMs);

    const sendEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    let streamedAnyText = false;
    let assistantTextForTitle = '';
    let lastErr: unknown = null;
    let usageMeta: UsageMetadataSnapshot | undefined;
    const isFirstTurn = cleanedMessages.length === 1;
    const maxCapturedReplyChars = AI_LIMITS_CONFIG.titleGeneration.maxCapturedReplyChars;

    try {
      for (let attempt = 1; attempt <= AI_LIMITS_CONFIG.maxRetryAttempts; attempt += 1) {
        if (clientClosed || timedOut) break;
        try {
          const stream = await ai.models.generateContentStream({
            model: AI_LIMITS_CONFIG.modelId,
            contents,
            config: {
              systemInstruction,
              maxOutputTokens: AI_LIMITS_CONFIG.maxOutputTokens,
              thinkingConfig: {
                thinkingLevel,
              },
              abortSignal: abortController.signal,
            },
          });

          for await (const chunk of stream) {
            if (clientClosed || timedOut) break;
            if (chunk.usageMetadata) {
              usageMeta = {
                promptTokenCount: chunk.usageMetadata.promptTokenCount,
                candidatesTokenCount: chunk.usageMetadata.candidatesTokenCount,
                thoughtsTokenCount: chunk.usageMetadata.thoughtsTokenCount,
                totalTokenCount: chunk.usageMetadata.totalTokenCount,
              };
            }
            const delta = typeof chunk.text === 'string' ? chunk.text : '';
            if (delta) {
              streamedAnyText = true;
              if (isFirstTurn && assistantTextForTitle.length < maxCapturedReplyChars) {
                assistantTextForTitle += delta.slice(
                  0,
                  maxCapturedReplyChars - assistantTextForTitle.length
                );
              }
              sendEvent({ type: 'delta', text: delta });
            }
          }

          lastErr = null;
          break;
        } catch (err) {
          if (clientClosed) break;
          lastErr = timedOut
            ? Object.assign(new Error('AI_REQUEST_TIMEOUT'), { name: 'TimeoutError' })
            : err;
          if (timedOut) break;
          const info = extractUpstreamError(err);
          const canRetry =
            !streamedAnyText && info.retryable && attempt < AI_LIMITS_CONFIG.maxRetryAttempts;
          if (canRetry) {
            const delayMs =
              attempt === 1
                ? AI_LIMITS_CONFIG.retryBackoffMs[0]
                : AI_LIMITS_CONFIG.retryBackoffMs[1];
            sendEvent({
              type: 'status',
              message: `High demand — retrying (${attempt + 1}/${AI_LIMITS_CONFIG.maxRetryAttempts})…`,
            });
            try {
              await sleepWithAbort(delayMs, abortController.signal);
            } catch {
              break;
            }
            continue;
          }
          break;
        }
      }

      // Refund only on upstream error, timeout, or empty response while the client is still connected.
      // Never refund when the client disconnects.
      const shouldRefund = !clientClosed && (Boolean(lastErr) || timedOut || !streamedAnyText);
      let refunded = false;

      if (shouldRefund) {
        try {
          await refundCredits(reservation);
          refunded = true;
        } catch (refundErr) {
          console.error('Failed to refund AI credits:', refundErr);
        }
      }

      const logStatus = clientClosed
        ? 'client_disconnected'
        : timedOut
          ? 'timeout'
          : lastErr
            ? 'error'
            : !streamedAnyText
              ? 'empty'
              : 'ok';

      // Log usageMetadata token counts per request for cost calibration
      console.log(
        JSON.stringify({
          event: 'ai_chat_usage',
          uid: user.uid,
          plan: reservation.plan,
          action,
          cost,
          refunded,
          model: AI_LIMITS_CONFIG.modelId,
          durationMs: Date.now() - requestStartedAt,
          promptTokenCount: usageMeta?.promptTokenCount ?? null,
          candidatesTokenCount: usageMeta?.candidatesTokenCount ?? null,
          thoughtsTokenCount: usageMeta?.thoughtsTokenCount ?? null,
          totalTokenCount: usageMeta?.totalTokenCount ?? null,
          status: logStatus,
        })
      );

      if (!clientClosed) {
        if (timedOut) {
          sendEvent({
            type: 'error',
            status: 504,
            message:
              'The assistant request timed out. Your credits were refunded — please try again.',
          });
        } else if (lastErr) {
          console.error('AI upstream error:', lastErr);
          const info = extractUpstreamError(lastErr);
          sendEvent({ type: 'error', status: info.status, message: info.message });
        } else if (!streamedAnyText) {
          sendEvent({
            type: 'error',
            status: 502,
            message:
              'The assistant returned an empty response. Your credits were refunded — please try again.',
          });
        } else {
          clearTimeout(requestTimeout);
          // Emit 'done' and 'usage' immediately so the UI never waits on title generation.
          sendEvent({ type: 'done' });
          sendEvent({
            type: 'usage',
            remaining: reservation.remaining,
            limit: reservation.creditsLimit,
            creditsUsed: reservation.creditsUsed,
            resetsAt: reservation.resetsAt,
          });
          if (isFirstTurn && !clientClosed) {
            const generatedTitle = await generateConversationTitle(ai, {
              userPrompt: cleanedMessages[0].text,
              assistantReply: assistantTextForTitle,
              noteTitle: typeof body.note?.title === 'string' ? body.note.title : undefined,
              actionLabel: typeof body.action === 'string' ? body.action : undefined,
              parentSignal: clientAbortController.signal,
            });
            if (generatedTitle && !clientClosed) {
              sendEvent({ type: 'title', title: generatedTitle });
            }
          }
        }
        res.end();
      }
    } finally {
      clearTimeout(requestTimeout);
      clearInterval(keepAliveTimer);
    }
  });

  // Sanitized error handler for body-parser and unexpected /api/* failures.
  app.use(
    (
      err: { type?: string; status?: number; message?: string },
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ error: 'Uploaded payload exceeds size limit.' });
        return;
      }
      if (err?.type === 'entity.parse.failed' || err?.status === 400) {
        res.status(400).json({ error: 'Malformed request body.' });
        return;
      }
      if (req.path.startsWith('/api')) {
        console.error('Unhandled API error:', err);
        res.status(500).json({ error: 'Internal server error.' });
        return;
      }
      next(err);
    }
  );

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    let viteServer: Awaited<ReturnType<typeof import('vite').createServer>> | null = null;

    const viteReady = (async () => {
      const { createServer: createViteServer } = await import('vite');
      const hmrDisabled = process.env.DISABLE_HMR === 'true';
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: hmrDisabled ? false : { server: httpServer },
          ws: { server: httpServer },
        },
        appType: 'spa',
      });
      viteServer = vite;
      return vite;
    })();

    viteReady.catch((err) => {
      console.error('Failed to initialize Vite dev server:', err);
      process.exit(1);
    });

    app.use((req, res, next) => {
      if (viteServer) {
        viteServer.middlewares(req, res, next);
        return;
      }
      viteReady
        .then((vite) => {
          if (res.writableEnded || res.destroyed) return;
          vite.middlewares(req, res, next);
        })
        .catch(next);
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`NablaMD server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NablaMD server:', err);
  process.exit(1);
});
