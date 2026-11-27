import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { verifyFirebaseIdToken } from './server/firebaseAuth.ts';
import {
  deleteUserAsset,
  detectImageMimeFromMagicBytes,
  getUserAsset,
  isMediaStorageConfigured,
  MAX_IMAGE_UPLOAD_BYTES,
  SAFE_ASSET_ID_RE,
  uploadUserAsset,
} from './server/mediaStorage.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_ID = 'gemini-4-hydrogen';
const MAX_RETRY_ATTEMPTS = 3;

interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

interface WorkspaceNoteSnippet {
  title: string;
  folder?: string;
  snippet: string;
}

interface AiChatRequestBody {
  messages?: ChatTurn[];
  scope?: 'note' | 'selection' | 'workspace';
  reasoning?: 'quick' | 'deep';
  action?: string;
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

function buildContextMarkdown(body: AiChatRequestBody): string {
  const sections: string[] = [];

  if (body.workspaceName) {
    sections.push(`Active Workspace: ${body.workspaceName}`);
  }

  if (body.workspaceTitles && body.workspaceTitles.length > 0) {
    const cappedTitles = body.workspaceTitles.slice(0, 60);
    sections.push(
      `Workspace Notes (valid [[Wiki-Link]] targets):\n${cappedTitles.map((t) => `- [[${t}]]`).join('\n')}`
    );
  }

  if (body.note) {
    const title = body.note.title?.trim() || 'Untitled Note';
    const content = (body.note.content ?? '').slice(0, 24000);
    sections.push(
      `Active Note Title: ${title}\nActive Note Markdown:\n\`\`\`markdown\n${content}\n\`\`\``
    );
  } else {
    sections.push('Active Note: None currently open.');
  }

  if (body.selectedText && body.selectedText.trim()) {
    sections.push(
      `Focused Editor Selection:\n\`\`\`markdown\n${body.selectedText.slice(0, 6000)}\n\`\`\``
    );
  }

  if (body.scope === 'workspace' && body.workspaceNotes && body.workspaceNotes.length > 0) {
    const formatted = body.workspaceNotes
      .slice(0, 14)
      .map((item) => {
        const loc = item.folder ? `${item.folder}/${item.title}` : item.title;
        return `### ${loc}\n${item.snippet.slice(0, 1200)}`;
      })
      .join('\n\n');
    sections.push(`Other Notes in Workspace:\n${formatted}`);
  }

  return sections.join('\n\n---\n\n');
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

function extractUpstreamError(err: unknown): { status: number; message: string; retryable: boolean } {
  const fallback = {
    status: 500,
    message: 'Unable to reach Gemini right now. Please try again.',
    retryable: true,
  };
  if (!err || typeof err !== 'object') return fallback;

  const anyErr = err as { status?: number; code?: number; message?: string };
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
    message = `${message} Check your API key in Settings > Secrets.`;
  } else if (status === 429 || lower.includes('resource_exhausted')) {
    message = `${message} You can check your quota or select a billing-enabled API key in Settings > Secrets.`;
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      mediaConfigured: isMediaStorageConfigured(),
    });
  });

  app.get('/api/media/status', (_req, res) => {
    res.json({
      configured: isMediaStorageConfigured(),
    });
  });

  app.post(
    '/api/media/upload',
    express.raw({
      type: ['image/webp', 'image/png', 'image/jpeg', 'image/gif'],
      limit: MAX_IMAGE_UPLOAD_BYTES,
    }),
    async (req, res) => {
      try {
        const user = await verifyFirebaseIdToken(req.headers.authorization);
        if (!user) {
          res.status(401).json({ error: 'Authentication required to upload media.' });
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
          res.status(413).json({ error: 'Image exceeds the 6 MB upload limit.' });
          return;
        }

        const detectedMime = detectImageMimeFromMagicBytes(req.body);
        if (!detectedMime) {
          res.status(400).json({
            error: 'Unsupported image format. Only WebP, PNG, JPEG, and GIF are accepted.',
          });
          return;
        }

        const result = await uploadUserAsset(user.uid, rawAssetId, req.body, detectedMime);
        res.status(201).json({
          ok: true,
          assetId: result.assetId,
          sizeBytes: result.sizeBytes,
          contentType: result.contentType,
        });
      } catch (err) {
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
        const status =
          typeof anyErr?.status === 'number'
            ? anyErr.status
            : upstreamStatus && upstreamStatus >= 400 && upstreamStatus < 600
              ? 502
              : 500;
        const rawErrMsg = (err instanceof Error ? err.message : String(err))
          .replace(/[\r\n]+/g, ' ')
          .slice(0, 240);
        console.error(
          `Media upload failed: code=${code} upstream=${upstreamStatus ?? 'none'} msg=${rawErrMsg}`
        );
        let clientMessage = `Cloud storage upload failed (${code}).`;
        if (code === 'NoSuchBucket') {
          clientMessage = 'Storage bucket not found. Verify S3_BUCKET matches your B2 bucket name.';
        } else if (
          code === 'AccessDenied' ||
          code === 'InvalidAccessKeyId' ||
          code === 'SignatureDoesNotMatch' ||
          upstreamStatus === 403
        ) {
          clientMessage =
            'Storage credentials rejected. Verify S3_ACCESS_KEY_ID (keyID), S3_SECRET_ACCESS_KEY (applicationKey), and Read+Write bucket permissions.';
        } else if (code === 'AuthorizationHeaderMalformed') {
          clientMessage = 'Storage region mismatch. Verify S3_REGION matches S3_ENDPOINT.';
        } else if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ERR_INVALID_URL') {
          clientMessage = 'Could not reach S3_ENDPOINT. Verify the Backblaze endpoint hostname.';
        }
        res.status(status).json({
          error: clientMessage,
          code,
          upstreamStatus,
        });
      }
    }
  );

  app.get('/api/media/:assetId', async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user) {
        res.status(401).json({ error: 'Authentication required to access media.' });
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
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 500;
      console.error('Media fetch failed:', err);
      res.status(status).json({ error: 'Failed to load media asset.' });
    }
  });

  app.delete('/api/media/:assetId', async (req, res) => {
    try {
      const user = await verifyFirebaseIdToken(req.headers.authorization);
      if (!user) {
        res.status(401).json({ error: 'Authentication required to delete media.' });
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

  app.use(
    (
      err: { type?: string; status?: number },
      _req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (err?.type === 'entity.too.large') {
        res.status(413).json({ error: 'Uploaded payload exceeds size limit.' });
        return;
      }
      next(err);
    }
  );

  app.post('/api/ai/chat', async (req, res) => {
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
      .slice(-24);

    if (cleanedMessages.length === 0) {
      res.status(400).json({ error: 'A prompt message is required.' });
      return;
    }

    let ai: GoogleGenAI;
    try {
      ai = getAiClient();
    } catch (err) {
      const info = extractUpstreamError(err);
      res.status(info.status).json({ error: info.message });
      return;
    }

    const contextBlock = buildContextMarkdown(body);
    const systemInstruction = `${buildSystemInstruction(body)}\n\n## Current Notebook Context\n${contextBlock}`;
    const thinkingLevel =
      body.reasoning === 'deep' ? ThinkingLevel.HIGH : ThinkingLevel.LOW;

    const contents = cleanedMessages.map((turn) => ({
      role: turn.role,
      parts: [{ text: turn.text }],
    }));

    const abortController = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        abortController.abort();
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    // Write an immediate SSE comment so reverse proxies (nginx/Cloud Run) flush headers immediately
    res.write(': connected\n\n');

    const keepAliveTimer = setInterval(() => {
      if (!clientClosed && !res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 6000);

    const sendEvent = (payload: Record<string, unknown>) => {
      if (clientClosed || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    try {
      let streamedAnyText = false;
      let lastErr: unknown = null;

      for (let attempt = 1; attempt <= MAX_RETRY_ATTEMPTS; attempt += 1) {
        if (clientClosed) break;
        try {
          const stream = await ai.models.generateContentStream({
            model: MODEL_ID,
            contents,
            config: {
              systemInstruction,
              thinkingConfig: {
                thinkingLevel,
              },
              abortSignal: abortController.signal,
            },
          });

          for await (const chunk of stream) {
            if (clientClosed) break;
            const delta = typeof chunk.text === 'string' ? chunk.text : '';
            if (delta) {
              streamedAnyText = true;
              sendEvent({ type: 'delta', text: delta });
            }
          }

          lastErr = null;
          break;
        } catch (err) {
          if (clientClosed) break;
          lastErr = err;
          const info = extractUpstreamError(err);
          const canRetry = !streamedAnyText && info.retryable && attempt < MAX_RETRY_ATTEMPTS;
          if (canRetry) {
            const delayMs = attempt === 1 ? 900 : 2000;
            sendEvent({
              type: 'status',
              message: `High demand — retrying (${attempt + 1}/${MAX_RETRY_ATTEMPTS})…`,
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

      if (!clientClosed) {
        if (lastErr) {
          const info = extractUpstreamError(lastErr);
          sendEvent({ type: 'error', status: info.status, message: info.message });
        } else if (!streamedAnyText) {
          sendEvent({
            type: 'error',
            status: 502,
            message: 'The assistant returned an empty response. Please try again.',
          });
        } else {
          sendEvent({ type: 'done' });
        }
        res.end();
      }
    } finally {
      clearInterval(keepAliveTimer);
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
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
    app.use(vite.middlewares);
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
