# NablaMD

**A fast, mobile-first STEM and technical Markdown workspace with live inline rendering, KaTeX math, cloud-synced workspaces, extensible syntax plugins, and a server-hardened AI writing assistant.**

**Live App:** [nablamd.onrender.com](https://nablamd.onrender.com) · **License:** [Non-Commercial Source-Available](./LICENSE)

---

## Overview

NablaMD is designed for students, researchers, and engineers who want distraction-free Markdown writing with first-class mathematical notation and portable `.md` files. Notes render inline as you type—combining structured frontmatter properties, tags, wiki-links, callouts, and LaTeX equations—backed by Firebase cloud sync, offline PWA support, and an AI assistant built around reviewable, reversible edits.

## Key Features

- **Live Inline Markdown & STEM Math**
  - Switch between **Live Inline**, **Raw Source**, and **Clean Read** editor modes.
  - Real-time inline (`$...$`) and display (`$$...$$`) **KaTeX** rendering paired with **MathLive** equation editing.
  - Start-of-note `---` shortcut for structured **YAML frontmatter properties**, first-class `tags`, inline `#tags`, callout blocks (`> [!NOTE]`), task checklists, GFM tables, and `[[Wiki-Links]]`.
- **AI Assistant (Chat, Safe Edit Mode & Photo-to-Note)**
  - **Chat Mode** for explanations, derivations, and Q&A grounded in the active note or text selection.
  - **Edit Mode** streams structured, schema-validated edit proposals as reviewable cards (**Accept**, **Reject**, **Accept All**) with **per-response Rollback** and an automatic repair pass when quotes drift—never silently overwriting user notes.
  - **Photo-to-Note** transcribes up to 5 ordered photos of handwritten notes or whiteboard equations into Markdown + KaTeX with explicit `[unclear]` markers.
- **Extensible Syntax Plugins & Themes**
  - Built-in and user-defined **inline and block regex syntax plugins** with a live sandbox preview inside Settings.
  - Three themes (**Light**, **Dark**, **Sepia**), customizable accent palettes, and editorial typography (**Lora Serif**, **Roboto**, **Plus Jakarta Sans**).
- **Cloud Sync, Offline PWA & Exports**
  - Multi-device workspace and nested folder sync via **Firebase Auth** and **Cloud Firestore**.
  - Installable **Progressive Web App (PWA)** with local-first editing and local `.md` folder import.
  - Export notes to **Markdown (`.md`)**, standalone **LaTeX (`.tex`)**, or print-styled **PDF**.
- **Version History & Public Share Links**
  - Server-enforced per-note version snapshots with deduplication, manual pinning, and non-destructive restore (reserved pre-restore undo slot).
  - Kill-switched (`SHARES_ENABLED`) static read-only share links backed by hashed 128-bit tokens and an XSS-hardened standalone renderer.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS, KaTeX, MathLive, Lucide Icons, `vite-plugin-pwa` |
| **Backend** | Node.js, Express, Server-Sent Events (SSE), Helmet, `express-rate-limit` |
| **Data & Auth** | Firebase Authentication, Cloud Firestore, Firebase Admin SDK |
| **AI & Media** | Google Gemini API (`@google/genai`), S3-compatible object storage (`@aws-sdk/client-s3`) |
| **Testing & Hosting** | Node Test Runner (`tsx --test`), `@firebase/rules-unit-testing`, Render |

## Getting Started

### Prerequisites

- **Node.js 20+** (or Bun)
- A **Firebase** project (Authentication + Firestore) for cloud sync
- A **Gemini API key** for AI features (optional if running editor-only locally)
- **Java (JRE 11+)** only if running the local Firestore Emulator rules tests

### Local Setup

```bash
# 1. Clone the repository
git clone https://github.com/Bensonmusonda/nablamd.git
cd nablamd

# 2. Install dependencies
npm install

# 3. Create your local environment file
cp .env.example .env

# 4. Start the full-stack development server (Express + Vite middleware on port 3000)
npm run dev
```

To build and run the production bundle locally:

```bash
npm run build
npm start
```

## Environment Variables

Copy `.env.example` and configure secrets in your runtime environment (never commit real credentials):

| Variable | Required | Description |
| --- | --- | --- |
| `GEMINI_API_KEY` | For AI | Server-side Gemini API key (never exposed to the client). |
| `GEMINI_MODEL_ID` | Optional | Overrides the default Gemini model configured in `server/aiLimits.ts`. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Production | Path to the Firebase Admin service-account JSON (e.g., Render Secret File). |
| `APP_URL` | Optional | Public base URL of the deployment (e.g., `https://nablamd.onrender.com`). |
| `ALLOWED_ORIGINS` | Optional | Comma-separated extra origins allowed on `/api/*` (defaults to same-origin). |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Optional | S3-compatible object storage (Backblaze B2, Cloudflare R2, AWS S3) for note media. When unset, images stay cached locally in IndexedDB. |
| `SHARES_ENABLED` | Optional | Kill switch for public share links (defaults **off**; set `"true"` or `"1"` to enable). |
| `VITE_SHARE_REPORT_EMAIL` | Optional | Abuse-report `mailto:` address displayed on `/s/:token` share pages. |

Per-plan quotas and feature flags live in `shared/plans.ts`. Operational limits (per-minute rate limits, action credit costs, payload caps, and timeouts) live in `server/aiLimits.ts`.

## Security & Architecture Highlights

- **Server-Enforced Entitlements & Quotas:** Account plans (`entitlements/{uid}`), monthly AI credit accounting, image storage caps, version limits, and share quotas are enforced transactionally on the server via Firebase Admin—never trusted from client state.
- **Hardened AI Pipeline:** Strict action whitelisting (`chat`, `editNote`, `photoToNote`), server-owned system instructions and credit costs, magic-byte validation on image uploads, automatic refunds on upstream/timeout errors, and structural validation on edit proposals.
- **Static, Hashed Share Links:** Public shares copy a point-in-time snapshot, store only the SHA-256 digest of a 128-bit token in server-only `shares/{hash}`, omit owner media URLs, return non-enumerable `404` responses, and isolate `/s/*` from Firebase/PWA scripts.
- **XSS & Header Hardening:** Shared notes escape raw HTML as text nodes, constrain KaTeX expansion, and strip unsafe URL schemes (`javascript:`, `data:`, `file:`). Helmet configures `Referrer-Policy`, `Content-Security-Policy-Report-Only`, and `no-referrer` / `no-store` / `noindex` overrides on `/s/*` routes.

## Running Tests

### Unit Tests (No Emulator Required)

```bash
npm run test:latex     # Markdown-to-LaTeX escaping, math protection & formatting
npm run test:versions  # Server-side version caps, pinning, dedupe, restore & cascade delete
npm run test:photo     # Photo-to-note action whitelist, magic-byte validation, credits & refunds
npm run test:edits     # Edit proposal schema, tolerant matching, repair, refunds & apply logic
npm run test:headers   # Helmet Referrer-Policy, /s/* privacy headers & CSP checks
npm run test:shares    # Share token entropy, Pro gating, concurrency, non-enumeration & rate limits
npm run test:xss       # SharedMarkdownRenderer XSS/emphasis safety & URL allowlist checks
npm run test:tags      # Start-of-note '---' shortcut, tag normalization/extraction & frontmatter coercion
```

### Firestore Security Rules Tests (Requires Firestore Emulator)

Requires Java (JRE 11+):

```bash
npm run test:rules
```

Executes the adversarial security suite in `firestore.rules.test.ts` against `firestore.rules`, including owner isolation, server-only `entitlements` / `usage` / `usageGlobal` / `shares` default-deny checks, `aiChats` / `messages` rules, and read-only owner access to note `versions`.

## Deployment Notes (Render)

NablaMD runs as a **single Node/Express instance** (`npm run build` → `npm start`):

- **Single-Instance Rate Limiting:** Per-minute AI burst limits (`server/aiQuota.ts`) and IP rate limiters (`express-rate-limit`) run in memory with lazy pruning, avoiding multi-replica quota multiplication.
- **Firebase Admin Credentials:** Mount the service-account JSON as a **Render Secret File** (never committed to Git) and point `GOOGLE_APPLICATION_CREDENTIALS` to its mounted path (e.g., `/etc/secrets/firebase-admin.json`) with least-privilege `roles/datastore.user` access.
- **Reverse Proxy & Health Check:** `app.set('trust proxy', 1)` resolves client IPs behind Render's proxy, and `GET /api/health` provides a lightweight health check endpoint.
- **Header Verification:**
  ```bash
  curl -sI https://<your-domain>/ | grep -iE '^(referrer-policy|content-security-policy-report-only):'
  curl -sI https://<your-domain>/s/example-token | grep -iE '^(referrer-policy|cache-control|x-robots-tag):'
  ```

## Author

**Benson Musonda**
- Portfolio: [bennieslab.github.io](https://bennieslab.github.io/)
- GitHub: [@Bensonmusonda](https://github.com/Bensonmusonda/)
- LinkedIn: [linkedin.com/in/bennieslab](https://www.linkedin.com/in/bennieslab/)
- X: [@Bennieslab](https://x.com/Bennieslab)
- Email: [bennieslab@gmail.com](mailto:bennieslab@gmail.com)

## License

Copyright (c) 2026 Benson Musonda. This repository is released under the **NablaMD Non-Commercial Source-Available License** — see [`LICENSE`](./LICENSE) for full terms. You are welcome to read, evaluate, and run the code for personal or educational use; commercial use, resale, or hosted redistribution requires prior written permission.
