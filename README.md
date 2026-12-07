# NablaMD

Minimalist STEM and technical Markdown notebook with KaTeX math, MathLive equation editing, Firebase sync, and a server-hardened Gemini AI assistant.

## Environment Variables

Copy `.env.example` and configure secrets in your runtime environment (never commit real values):

- `GEMINI_API_KEY` (required for AI assistant): Server-side Gemini API key.
- `GEMINI_MODEL_ID` (optional): Overrides the default Gemini model configured in `server/aiLimits.ts`.
- `APP_URL` (optional): Public base URL where the app is hosted (for example, your Render service URL).
- `ALLOWED_ORIGINS` (optional): Comma-separated list of extra origins allowed on `/api/*` (for example, native app WebView origins). Defaults to same-origin only when unset.
- `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (optional): S3-compatible object storage credentials (Backblaze B2, Cloudflare R2, or AWS S3) for note image uploads. Keep all `S3_*` variables server-side only (never `VITE_` prefixed).
- `SHARES_ENABLED` (optional, default **off**): Kill switch for public share links. Only `"true"` or `"1"` enables creating and serving share links; when unset or any other value, all share endpoints respond with `404` and the Share UI is hidden.
- `VITE_SHARE_REPORT_EMAIL` (optional): Abuse-report `mailto:` address shown on `/s/:token` pages (defaults to `report@nablamd.app`).
- `GOOGLE_APPLICATION_CREDENTIALS` (required on Render): File path pointing to the Firebase Admin service-account JSON mounted as a Render Secret File.

Per-plan quotas and feature flags live in `shared/plans.ts` (shared between client and server). Server-wide operational limits (per-minute rate limits, action credit costs, payload sizes, timeouts, context caps, and IP rate limits) live in `server/aiLimits.ts`.

## Security Notes

- **Shares are static snapshots**: Creating a share link copies the note's current title and Markdown into a snapshot. Later note edits never leak unless the owner explicitly clicks **Update shared copy**.
- **Tokens are stored hashed**: Share URLs contain a 128-bit random token shown once on creation. Only the SHA-256 hash is stored in server-only `shares/{hash}` (`firestore.rules` denies all client access), so raw tokens cannot be read back from the database.
- **Images are not included in shares**: Shared notes render an inert `[image not included]` placeholder instead of exposing owner media URLs or generating signed URLs.
- **Kill switch (`SHARES_ENABLED`)**: Public share links are off by default and can be disabled immediately by unsetting `SHARES_ENABLED` (or setting it to anything other than `"true"` or `"1"`).
- **Server-side plan enforcement**: Plan limits and quotas (AI credits, image storage, version history caps, and Pro-only share link quotas) are enforced on the server against `entitlements/{uid}` inside Firestore transactions, never trusted from the client.

## Running Tests

### Unit Tests (No Emulator Required)

```bash
npm run test:latex     # Markdown-to-LaTeX security & formatting tests
npm run test:versions  # Server-side version cap, pinning, dedupe, concurrency & cascade delete tests
npm run test:photo     # Photo-to-note action whitelist, magic-byte validation, cost, refund & [unclear] tests
npm run test:edits     # AI edit proposals schema, server validation, refund matrix, prompt-injection & applyEditToText tests
npm run test:headers   # Helmet Referrer-Policy, /s/* no-referrer/no-store/noindex & report-only CSP checks
npm run test:shares    # Public share link token entropy, Pro gating, concurrency, generic 404, cascade & rate limits
npm run test:xss       # SharedMarkdownRenderer XSS/nested-emphasis & editor URL scheme allowlist checks
npm run test:tags      # Start-of-note '---' shortcut, tag normalization/extraction, frontmatter tags type & validator tests
```

### Firestore Rules Tests (Requires Firestore Emulator)

`firebase-tools` is included in `devDependencies`. Requires Java (JRE 11+) to run the local Firestore emulator:

```bash
bun run test:rules     # or: npm run test:rules
```

This runs all 12 "Dirty Dozen" adversarial cases from `security_spec.md`, the `aiChats` / `messages` rules suite, server-only `entitlements` / `usage` / `usageGlobal` / `shares` default-deny checks, and `users/{uid}/documents/{docId}/versions/{versionId}` read-only owner / server-only write checks in `firestore.rules.test.ts` against `firestore.rules`.

## Deployment Notes

### Hosting on Render

The app runs as a **single Node/Express instance** on Render (`npm run build` followed by `npm start`):

- **Single-instance rate limiting**: Both the per-minute AI rate limiter (`server/aiQuota.ts`) and the IP rate limiters (`express-rate-limit`) are **in-memory** with lazy pruning and no background timers. Running as a single instance ensures per-minute burst allowances cannot be multiplied across replicas.
- **Free tier cold starts**: Render's free tier spins the service down after about 15 minutes of inactivity, causing a cold start on the next request. A lightweight periodic ping to `GET /api/health` keeps the instance warm if needed.
- **Firebase credentials on Render**: Provide Firebase Admin credentials as a **Render Secret File** (never committed to git) and set the `GOOGLE_APPLICATION_CREDENTIALS` environment variable to that secret file's mounted path (for example, `/etc/secrets/<your-service-account-file>.json`). Grant the service account least-privilege Firestore access (`roles/datastore.user`) so the backend can read `entitlements/{uid}` and manage `usage`, `usageGlobal`, note `versions`, and `shares`.

### Proxy & Security Headers

- `app.set('trust proxy', 1)` is enabled so client IPs are resolved accurately behind Render's reverse proxy.
- `helmet` sets `referrerPolicy: { policy: 'strict-origin-when-cross-origin' }` (overriding Helmet's `no-referrer` default) so cross-origin requests from the browser to Google / Firebase APIs still send the page origin—required when the Firebase web API key is HTTP-referrer-restricted (otherwise sign-in fails with `auth/requests-from-referer-...-are-blocked`).
- `helmet` is active with `Content-Security-Policy-Report-Only` (with `upgradeInsecureRequests: null`, since browsers ignore that directive in report-only mode and log console warnings) so you can audit violation reports before switching `reportOnly: false`.
- Quick live header check against any local or deployed instance:
  ```bash
  curl -sI https://<your-domain>/ | grep -iE '^(referrer-policy|content-security-policy-report-only):'
  curl -sI https://<your-domain>/s/example-token | grep -iE '^(referrer-policy|cache-control|x-robots-tag):'
  ```
  Confirm `/` carries `referrer-policy: strict-origin-when-cross-origin` (with `upgrade-insecure-requests` absent from report-only CSP) and `/s/*` + `/api/public/shares/*` carry `referrer-policy: no-referrer`, `cache-control: no-store`, and `x-robots-tag: noindex, nofollow`.

## Design Decisions

### Stage 0 — Entitlements Foundation

- **Single shared plan config (`shared/plans.ts`)**: Both client and server import `PLANS`, `getLimit(plan, key)`, and `canUse(plan, feature)` from one file so plan numbers and feature flags never drift. Server-only operational knobs stay in `server/aiLimits.ts`.
- **Server-only `entitlements/{uid}`**: Plans (`'free' | 'pro'`) are stored in `entitlements/{uid}` with no client Firestore rules (default deny stays) and flipped manually in the Firestore console. A missing document or unrecognized value always resolves to `'free'`.
- **Enforcement boundary**: Everything that incurs server cost or exposes public resources (AI monthly credits, image storage file/byte quotas, and future share links) is hard-enforced on the server using the verified token's `uid` and server-side plan lookup (`reserveCredits` reads `entitlements/{uid}` inside the same Firestore transaction as usage accounting). Features that run purely in the browser (such as `.tex` and PDF exports) use soft client-side gating only; plain Markdown (`.md`) export is always free. Over-limit resources become read-only and never delete user notes.
- **Session-scoped client hook (`src/hooks/usePlan.ts`)**: Loads `GET /api/me` once per verified user session into an in-memory per-uid cache (never stored in `localStorage`) so components like the read-only Plan & Limits section in Settings share the same state without repeated requests.

### Stage 1 — Export

- **Soft client-side gating for browser-only exports**: Plain Markdown (`.md`) download is always free on every plan. LaTeX (`.tex`) and PDF exports run entirely in the browser and are soft-gated via `usePlan().canUse('texExport')` / `canUse('pdfExport')`; attempting a gated export on Free opens `ProFeaturePrompt` with `"This is a Pro feature. Billing isn't available yet."` (no passive upgrade banners).
- **Pure Markdown-to-LaTeX converter (`src/lib/latexExport.ts`)**: `markdownToLatex(markdown, title)` produces a standalone, compilable `.tex` document (`article`, `amsmath`/`amssymb`, `hyperref`, `ulem`) with single-pass escaping in prose only—never inside `$...$`/`$$...$$` math or code (`\verb|...|` in body prose, `\texttt{...}` fallback inside moving arguments like headings, and `verbatim` for fenced blocks). Images are emitted as `% Image omitted` comments + italic placeholders, `[[wiki-links]]` as plain escaped text, and GFM tables as aligned `tabular` environments with math-pipe awareness. Run unit tests via `npm run test:latex`.
- **Print-stylesheet PDF export (`src/index.css` + `window.print()`)**: PDF export temporarily switches the active note into clean read view and syncs `document.title` (restored on `afterprint`), while `@media print` hides app chrome, forces crisp dark-on-white paper contrast regardless of Dark/Sepia theme, unclips scroll containers for multi-page output, and applies page-break hygiene on headings, equations, code blocks, and tables.

### Stage 2 — Version History

- **Hard server-enforced per-plan cap (`server/noteVersions.ts`)**: Snapshots are stored under `users/{uid}/documents/{docId}/versions/{versionId}` and written exclusively by the server via the Firebase Admin SDK (`firestore.rules` permits verified owner `get`/`list` and hard-denies all client `create`/`update`/`delete`). `POST /api/notes/:docId/versions` accepts only `{ reason, label? }` and reads the note's content directly from Firestore so clients can never inject arbitrary or oversized snapshot payloads.
- **Single-transaction cap, label-based pinning & deduplication**: Inside one Firestore transaction, the server reads `entitlements/{uid}`, enforces `getLimit(plan, 'versionsPerNote')` (Free: 10, Pro: 100), skips creating a duplicate when the note's SHA-256 content hash matches the latest version, and evicts the oldest non-pinned (`pinned === false`) snapshot when at the cap. Only manual saves **with a non-empty label** are pinned by default; unlabeled manual saves and all auto/AI snapshots are unpinned and evictable (oldest first). Users can pin/unpin (`PATCH /api/notes/:docId/versions/:versionId`) or delete (`DELETE /api/notes/:docId/versions/:versionId`) snapshots transactionally; pinned snapshots are never auto-evicted. If every plan slot is pinned at the cap, saving returns `409 VERSION_CAP_REACHED` (`Delete or unpin a version to make room.` plus `PRO_FEATURE_MESSAGE` on Free).
- **Never-blocked restore (reserved undo slot) & cascade deletion**: `POST /api/notes/:docId/versions/:versionId/restore` keeps at most ONE unpinned `pre-restore` snapshot in a reserved undo slot outside the plan cap (replacing any previous unpinned `pre-restore` snapshot so total stored versions never exceed `limit + 1`), skipping creation if current content matches the latest snapshot, then writes the selected historical content back to the note. Signed-in note deletion routes through `DELETE /api/notes/:docId`, which batch-deletes the `versions` subcollection and the parent note (and still sweeps orphaned versions if the parent note was already deleted). Because `firestore.rules` still permits direct client `delete` on notes for offline Firestore SDK support, a modified client bypassing the API could leave orphaned version subcollections until cleaned by calling `DELETE /api/notes/:docId` or adding a future Firestore `onDocumentDeleted` Cloud Function.

### Stage 3 — Photo to Note

- **Server-owned action contract (`server/aiChatLogic.ts`)**: `POST /api/ai/chat` accepts a strictly whitelisted `action` (`'chat'` default or `'photoToNote'`); any unknown action is rejected with `400`. The server owns the transcription system instruction, output format, and credit cost—any client-supplied `systemPrompt`, `systemInstruction`, or `cost` is ignored.
- **Multi-image validation before spending credits**: Up to 5 ordered images (`images[]`) are accepted per request, labelled `Image 1 of N` through `Image N of N` in exact user order. Every image is verified by decoded magic bytes (`image/png`, `image/jpeg`, `image/webp` only—ignoring declared MIME type and rejecting GIF/SVG/renamed text files), per-image size (`<= 4 MiB`), and combined decoded size (`<= 5 MiB`, safely under the `8mb` JSON body cap). Any single invalid image rejects the whole request with `400` before rate-limit tokens or credits are touched.
- **Plan gating & credit pricing**: Available on both Free and Pro plans, governed by the existing server-enforced monthly `aiCredits` pool (`free: 50`, `pro: 500`) using `5 + 2 * (N - 1)` credits (`1→5, 2→7, 3→9, 4→11, 5→13`). Credits are reserved before calling Gemini and refunded only on upstream error, timeout, or empty output while the client remains connected (never refunded on client abort).
- **Transcription safeguards & review UX**: The server system instruction requires faithful Markdown + KaTeX (`$...$` / `$$...$$`), explicit `[unclear]` / `[unclear: best guess?]` markers for illegible text, and a data-only prompt-injection rule treating all text inside images strictly as content to transcribe rather than instructions. The browser downscales photos to max `1600px` JPEG (`src/lib/imageDownscale.ts`), supports drag-to-reorder thumbnails, shows a visible `[unclear]` count with a one-click `Next [unclear]` jump button, feeds into all existing apply modes, and automatically passes through `src/lib/latexExport.ts`'s `sanitizeLatexMath` on `.tex` export. Run unit tests via `npm run test:photo`.

### Stage 4 — Public Read-Only Share Links

- **Kill switch (`SHARES_ENABLED`)**: Defaults to **off** when unset. When off, `/api/shares*` and `/api/public/shares/:token` return `404` and the Share button in the note header is hidden.
- **Static snapshots & one-time 128-bit tokens (`server/shares.ts`)**: Creating a share link (`POST /api/shares`) snapshots the note's `title` and `content` (respecting the 250k char cap) from Firestore inside a transaction enforcing `getLimit(plan, 'shareLinks')` (`free: 0` → HTTP `403`, `pro: 20` → HTTP `409` when full). Tokens are 128 bits (`crypto.randomBytes(16).toString('base64url')`), returned once in `/s/<token>`, and stored only by their SHA-256 hex digest in server-only `shares/{hash}` (`firestore.rules` denies all client access). Later note edits never leak until the owner clicks **Update shared copy** (`POST /api/shares/:id/refresh`). Deleting a note via `DELETE /api/notes/:docId` revokes and deletes its share links even when `SHARES_ENABLED` is off.
- **Privacy & non-enumeration**: Invalid, unknown, revoked, expired, and kill-switched lookups to `GET /api/public/shares/:token` all return the exact same `404 { "error": "Shared note not found." }`. Success returns strictly `{ title, content }`. Both `/s/*` and `/api/public/shares/*` override the global `Referrer-Policy` to `no-referrer` and set `Cache-Control: no-store` and `X-Robots-Tag: noindex, nofollow`. `src/main.tsx` isolates `/s/*` so Firebase and the PWA service worker never load on shared pages, and server error handlers redact `/s/:token` and `/api/public/shares/:token`.
- **Conservative XSS-hardened renderer (`src/components/SharedMarkdownRenderer.tsx`)**: Raw HTML is escaped as React text nodes (zero `dangerouslySetInnerHTML` on user text), KaTeX runs with `trust: false, maxExpand: 200, maxSize: 20` plus output validation, images render as `[image not included]`, wiki-links render as plain text, and Markdown links render as **non-clickable plain text** (`label (url)` only for `http:`/`https:`/`mailto:`, dropping `javascript:`/`data:`/`file:`). Run unit tests via `npm run test:shares` and `npm run test:xss`.


