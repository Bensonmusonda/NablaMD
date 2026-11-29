import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function checkIsIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent;
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
}

function checkIsAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  return /Android/i.test(window.navigator.userAgent);
}

/**
 * Module-level singleton store so `beforeinstallprompt` is captured even if it fires
 * before a lazily mounted component (such as SettingsModal or WorkspaceDrawer) mounts,
 * and shared across every `usePWAInstall()` consumer.
 */
let sharedDeferredPrompt: BeforeInstallPromptEvent | null = null;
let sharedIsInstalled = checkIsStandalone();
let listenersAttached = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  for (const fn of subscribers) {
    fn();
  }
}

function ensureGlobalPwaListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    sharedDeferredPrompt = e as BeforeInstallPromptEvent;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    sharedIsInstalled = true;
    sharedDeferredPrompt = null;
    notifySubscribers();
  });

  const mediaQuery = window.matchMedia('(display-mode: standalone)');
  mediaQuery.addEventListener('change', (e: MediaQueryListEvent) => {
    if (e.matches) {
      sharedIsInstalled = true;
      sharedDeferredPrompt = null;
      notifySubscribers();
    }
  });
}

// Attach immediately at module import time so early beforeinstallprompt events are never missed.
ensureGlobalPwaListeners();

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(
    () => sharedDeferredPrompt
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => sharedIsInstalled);
  const [isIOS] = useState<boolean>(checkIsIOS);
  const [isAndroid] = useState<boolean>(checkIsAndroid);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    ensureGlobalPwaListeners();

    const sync = () => {
      setDeferredPrompt(sharedDeferredPrompt);
      setIsInstalled(sharedIsInstalled);
    };
    sync();
    subscribers.add(sync);

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      subscribers.delete(sync);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    const promptEvent = sharedDeferredPrompt;
    if (!promptEvent) return false;
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    sharedDeferredPrompt = null;
    if (outcome === 'accepted') {
      sharedIsInstalled = true;
      notifySubscribers();
      return true;
    }
    notifySubscribers();
    return false;
  }, []);

  return {
    isInstallable: Boolean(deferredPrompt) && !isInstalled,
    isInstalled,
    isIOS: isIOS && !isInstalled,
    isAndroid: isAndroid && !isInstalled,
    isOnline,
    install,
  };
}
