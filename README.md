# NablaMD

Minimalist STEM and technical Markdown notebook with KaTeX math, MathLive equation editing, Firebase sync, and a server-hardened Gemini AI assistant.

## Environment Variables

Copy `.env.example` and configure secrets in your runtime environment:

- `GEMINI_API_KEY` (required for AI assistant): Server-side Gemini API key.
- `GEMINI_MODEL_ID` (optional): Overrides the default Gemini model configured in `server/aiLimits.ts`.
- `ALLOWED_ORIGINS` (optional): Comma-separated list of extra origins allowed on `/api/*` (for example, native app WebView origins). Defaults to same-origin only when unset.
- `S3_*` (optional): Backblaze B2 / S3-compatible media storage credentials for note image uploads.
- `SHARES_ENABLED` (optional, default **off**): Set to `true` (or `1`) to enable Stage 4 public read-only share links. When unset or false, all share endpoints return `404` and the Share UI is hidden.
- `VITE_SHARE_REPORT_EMAIL` (optional): Abuse-report `mailto:` address shown on `/s/:token` pages (defaults to `report@nablamd.app`).

Per-plan quotas and feature flags live in `shared/plans.ts` (shared between client and server). Server-wide operational limits (per-minute rate limits, action credit costs, payload sizes, timeouts, context caps, and IP rate limits) live in `server/aiLimits.ts`.

## Running Tests

### Unit Tests (No Emulator Required)

```bash
npm run test:latex     # Markdown-to-LaTeX security & formatting tests
npm run test:versions  # Server-side version cap, pinning, dedupe, concurrency & cascade delete tests
npm run test:photo     # Photo-to-note action whitelist, magic-byte validation, cost, refund & [unclear] tests
npm run test:headers   # Helmet Referrer-Policy, /s/* no-referrer/no-store/noindex & report-only CSP checks
npm run test:shares    # Public share link token entropy, Pro gating, concurrency, generic 404, cascade & rate limits
npm run test:xss       # SharedMarkdownRenderer XSS payload, KaTeX trust:false & non-clickable link checks
```

### Firestore Rules Tests (Requires Firestore Emulator)

Requires Java (JRE 11+) and the Firebase CLI (`firebase`) to launch the local Firestore emulator:

```bash
npm run test:rules
```

This runs all 12 "Dirty Dozen" adversarial cases from `security_spec.md`, the `aiChats` / `messages` rules suite, server-only `entitlements` / `usage` / `usageGlobal` / `shares` default-deny checks, and `users/{uid}/documents/{docId}/versions/{versionId}` read-only owner / server-only write checks in `firestore.rules.test.ts` against `firestore.rules`.

## Deployment Notes

### Cloud Run Scaling

Configure the Cloud Run service scaling settings in the Google Cloud Console:

- **Minimum instances: `0`** — Keeps idle costs at zero. The server uses lazy pruning for rate-limit state with no background timers so instances scale cleanly to zero.
- **Maximum instances: `1` or `2`** — Both the per-minute AI rate limiter (`server/aiQuota.ts`) and the IP rate limiters (`express-rate-limit`) are **in-memory per instance**. Keeping max instances low prevents users from multiplying their per-minute burst allowance across many instances.

### Proxy & Security Headers

- `app.set('trust proxy', 1)` is enabled so client IPs are resolved accurately behind Cloud Run's load balancer.
- `helmet` sets `referrerPolicy: { policy: 'strict-origin-when-cross-origin' }` (overriding Helmet's `no-referrer` default) so cross-origin requests from the browser to Google / Firebase APIs still send the page origin—required when the Firebase web API key is HTTP-referrer-restricted (otherwise sign-in fails with `auth/requests-from-referer-...-are-blocked`).
- `helmet` is active with `Content-Security-Policy-Report-Only` (with `upgradeInsecureRequests: null`, since browsers ignore that directive in report-only mode and log console warnings) so you can audit violation reports before switching `reportOnly: false`.
- Quick live header check against any local or deployed instance:
  ```bash
  curl -sI https://<your-domain>/ | grep -iE '^(referrer-policy|content-security-policy-report-only):'
  curl -sI https://<your-domain>/s/example-token | grep -iE '^(referrer-policy|cache-control|x-robots-tag):'
  ```
  Confirm `/` carries `referrer-policy: strict-origin-when-cross-origin` (with `upgrade-insecure-requests` absent from report-only CSP) and `/s/*` + `/api/public/shares/*` carry `referrer-policy: no-referrer`, `cache-control: no-store`, and `x-robots-tag: noindex, nofollow`.

### Firestore IAM Permissions (Least Privilege)

Server-side entitlement lookups read `entitlements/{uid}`, AI credit accounting writes to `usage/{uid}_{YYYY-MM}` and `usageGlobal/{YYYY-MM-DD}`, version history manages `users/{uid}/documents/{docId}/versions/{versionId}`, and public share links manage server-only `shares/{hash}` in the named Firestore database (`ai-studio-ae5aa94a-0f12-466e-8eea-7d5710205c0f`) using the Firebase Admin SDK, while `firestore.rules` keeps `entitlements`, `usage`, `usageGlobal`, and `shares` denied to clients and restricts `versions` to owner reads only.

Grant **only `roles/datastore.user` (Cloud Datastore User)** — no broader role — on Google Cloud project `gen-lang-client-0962604343` to:

1. **AI Studio preview service account:** `ais-sandbox@ais-europe-west2-b7546ad528ad4.iam.gserviceaccount.com`
   - Required so the AI Studio preview backend can read `entitlements/{uid}` and run server-side Firestore transactions (`GET /api/me`, `GET /api/ai/usage`, `POST /api/ai/chat`, `POST /api/media/upload`, `/api/notes/:docId/versions`, and `/api/shares`).
2. **Cloud Run runtime service account** (the service account configured on your deployed Cloud Run revision in `gen-lang-client-0962604343`)
   - Required so the deployed production service can read `entitlements/{uid}` and update `usage` / `usageGlobal` / note `versions` / `shares` in Firestore via Application Default Credentials.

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


