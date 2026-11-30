import {createRoot} from 'react-dom/client';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-400-italic.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/lora/latin-400.css';
import '@fontsource/lora/latin-400-italic.css';
import '@fontsource/lora/latin-600.css';
import '@fontsource/lora/latin-700.css';
import '@fontsource/plus-jakarta-sans/latin-400.css';
import '@fontsource/plus-jakarta-sans/latin-500.css';
import '@fontsource/plus-jakarta-sans/latin-600.css';
import '@fontsource/plus-jakarta-sans/latin-700.css';
import 'katex/dist/katex.min.css';
import './index.css';
import {extractShareTokenFromPath, isShareRoutePath} from './lib/publicShare';

const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';
const rootEl = document.getElementById('root')!;
const CHUNK_RELOAD_KEY = 'nabla_dynamic_import_reload_ts';
const CHUNK_RELOAD_WINDOW_MS = 15_000;

function tryGuardedReload(): boolean {
  try {
    const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    const now = Date.now();
    if (!Number.isFinite(lastReload) || now - lastReload > CHUNK_RELOAD_WINDOW_MS) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    // Ignore storage restrictions
  }
  return false;
}

function clearReloadGuard(): void {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

async function importWithRetry<T>(loader: () => Promise<T>): Promise<T> {
  const retryDelaysMs = [350, 900];
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (attempt < retryDelaysMs.length) {
        await new Promise((resolve) => setTimeout(resolve, retryDelaysMs[attempt]));
      }
    }
  }
  throw lastError;
}

function renderBootstrapRecovery(): void {
  const container = document.createElement('div');
  container.className =
    'min-h-screen flex items-center justify-center p-6 bg-[#FAFAFA] dark:bg-[#0E0F12] text-[#171717] dark:text-[#EDEDEC]';
  const card = document.createElement('div');
  card.className =
    'max-w-sm w-full rounded-2xl border border-[#E5E5E2] dark:border-[#262932] bg-white dark:bg-[#181B22] p-5 text-center space-y-3 shadow-sm';
  const title = document.createElement('h1');
  title.className = 'text-sm font-semibold';
  title.textContent = 'App update in progress';
  const desc = document.createElement('p');
  desc.className = 'text-xs text-[#666666] dark:text-[#9CA3AF] leading-relaxed';
  desc.textContent = 'A required script failed to load. Reload to finish loading NablaMD.';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'inline-flex items-center justify-center px-4 py-2 rounded-lg bg-[#171717] dark:bg-[#EDEDEC] text-white dark:text-[#0E0F12] text-xs font-medium cursor-pointer';
  btn.textContent = 'Reload';
  btn.addEventListener('click', () => window.location.reload());
  card.append(title, desc, btn);
  container.append(card);
  rootEl.replaceChildren(container);
}

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    tryGuardedReload();
  });
}

if (isShareRoutePath(pathname)) {
  const token = extractShareTokenFromPath(pathname);
  void importWithRetry(() => import('./components/SharedNotePage'))
    .then(({SharedNotePage}) => {
      clearReloadGuard();
      createRoot(rootEl).render(<SharedNotePage token={token} />);
    })
    .catch(() => {
      if (!tryGuardedReload()) {
        renderBootstrapRecovery();
      }
    });
} else {
  void importWithRetry(() => import('./App.tsx'))
    .then(({default: App}) => {
      clearReloadGuard();
      createRoot(rootEl).render(<App />);

      void import('virtual:pwa-register')
        .then(({registerSW}) => {
          registerSW({immediate: true});
        })
        .catch(() => {
          // Ignore PWA virtual registration failures so the app stays mounted
        });

      if (import.meta.env.DEV && 'serviceWorker' in navigator) {
        window.addEventListener('load', () => {
          void navigator.serviceWorker
            .getRegistration('/')
            .then((existing) => {
              if (!existing) {
                return navigator.serviceWorker.register('/sw.js', {scope: '/'});
              }
            })
            .catch(() => {
              // Ignore service worker registration errors in restricted contexts
            });
        });
      }
    })
    .catch(() => {
      if (!tryGuardedReload()) {
        renderBootstrapRecovery();
      }
    });
}
