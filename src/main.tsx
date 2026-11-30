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

if (isShareRoutePath(pathname)) {
  const token = extractShareTokenFromPath(pathname);
  void import('./components/SharedNotePage').then(({SharedNotePage}) => {
    createRoot(rootEl).render(<SharedNotePage token={token} />);
  });
} else {
  void Promise.all([import('virtual:pwa-register'), import('./App.tsx')]).then(
    ([{registerSW}, {default: App}]) => {
      registerSW({immediate: true});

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

      createRoot(rootEl).render(<App />);
    }
  );
}
