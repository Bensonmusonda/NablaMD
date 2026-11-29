import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import 'katex/dist/katex.min.css';
import App from './App.tsx';
import './index.css';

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

createRoot(document.getElementById('root')!).render(<App />);
