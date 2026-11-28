# NablaMD

Minimalist STEM and technical Markdown notebook with KaTeX math, MathLive equation editing, Firebase sync, and a server-hardened Gemini AI assistant.

## Environment Variables

Copy `.env.example` and configure secrets in your runtime environment:

- `GEMINI_API_KEY` (required for AI assistant): Server-side Gemini API key.
- `GEMINI_MODEL_ID` (optional): Overrides the default Gemini model configured in `server/aiLimits.ts`.
- `ALLOWED_ORIGINS` (optional): Comma-separated list of extra origins allowed on `/api/*` (for example, native app WebView origins). Defaults to same-origin only when unset.
- `S3_*` (optional): Backblaze B2 / S3-compatible media storage credentials for note image uploads.

All tunable AI quota, rate-limit, payload-size, timeout, context, and per-user media storage limits live in `server/aiLimits.ts`.

## Running Firestore Rules Tests

Requires Java (JRE 11+) and the Firebase CLI (`firebase`) to launch the local Firestore emulator:

```bash
npm run test:rules
```

This runs all 12 "Dirty Dozen" adversarial cases from `security_spec.md` in `firestore.rules.test.ts` against `firestore.rules`.

## Deployment Notes

### Cloud Run Scaling

Configure the Cloud Run service scaling settings in the Google Cloud Console:

- **Minimum instances: `0`** — Keeps idle costs at zero. The server uses lazy pruning for rate-limit state with no background timers so instances scale cleanly to zero.
- **Maximum instances: `1` or `2`** — Both the per-minute AI rate limiter (`server/aiQuota.ts`) and the IP rate limiters (`express-rate-limit`) are **in-memory per instance**. Keeping max instances low prevents users from multiplying their per-minute burst allowance across many instances.

### Proxy & Security Headers

- `app.set('trust proxy', 1)` is enabled so client IPs are resolved accurately behind Cloud Run's load balancer.
- `helmet` is active with `Content-Security-Policy-Report-Only` so you can audit browser violation reports before switching `reportOnly: false`.

### Firestore IAM Permissions (Least Privilege)

Server-side AI credit accounting writes to `usage/{uid}_{YYYY-MM}` and `usageGlobal/{YYYY-MM-DD}` in the named Firestore database (`ai-studio-ae5aa94a-0f12-466e-8eea-7d5710205c0f`) using the Firebase Admin SDK, while `firestore.rules` keeps both collections completely denied to client SDKs.

Grant **only `roles/datastore.user` (Cloud Datastore User)** — no broader role — on Google Cloud project `gen-lang-client-0962604343` to:

1. **AI Studio preview service account:** `ais-sandbox@ais-europe-west2-b7546ad528ad4.iam.gserviceaccount.com`
   - Required so the AI Studio preview backend can run server-side Firestore quota transactions (`GET /api/ai/usage` and `POST /api/ai/chat`).
2. **Cloud Run runtime service account** (the service account configured on your deployed Cloud Run revision in `gen-lang-client-0962604343`)
   - Required so the deployed production service can read and update `usage` and `usageGlobal` in Firestore via Application Default Credentials.
