import React, { useEffect, useState } from 'react';
import { AlertTriangle, FileX2, Flag, Loader2 } from 'lucide-react';
import {
  fetchPublicShare,
  PublicShareFetchError,
  type PublicSharePayload,
} from '../lib/publicShare';
import { NablaBrandLockup } from './NablaBrand';
import { SharedMarkdownRenderer } from './SharedMarkdownRenderer';

const DEFAULT_REPORT_EMAIL = 'report@nablamd.app';

function getReportMailtoHref(): string {
  const raw =
    (typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env
        ?.VITE_SHARE_REPORT_EMAIL) ||
    DEFAULT_REPORT_EMAIL;
  const email = raw.trim() || DEFAULT_REPORT_EMAIL;
  const subject = encodeURIComponent('Report shared NablaMD note');
  const body = encodeURIComponent(
    'Please describe the issue with this shared note (do not include private credentials):\n\n'
  );
  return `mailto:${email}?subject=${subject}&body=${body}`;
}

export interface SharedNotePageProps {
  token: string | null;
}

export const SharedNotePage: React.FC<SharedNotePageProps> = ({ token }) => {
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'ready'; payload: PublicSharePayload }
    | { status: 'not-found' }
    | { status: 'error'; message: string }
  >(() => (token ? { status: 'loading' } : { status: 'not-found' }));

  // Defense-in-depth alongside server Referrer-Policy: no-referrer & X-Robots-Tag headers.
  useEffect(() => {
    const ensureMeta = (name: string, content: string) => {
      let el = document.querySelector(`meta[name="${name}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute('name', name);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };
    ensureMeta('referrer', 'no-referrer');
    ensureMeta('robots', 'noindex, nofollow');
  }, []);

  useEffect(() => {
    if (!token) {
      setState({ status: 'not-found' });
      return;
    }

    const controller = new AbortController();
    setState({ status: 'loading' });

    void fetchPublicShare(token, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        document.title = `${payload.title} — Shared Note · NablaMD`;
        setState({ status: 'ready', payload });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (err instanceof PublicShareFetchError && err.status === 404) {
          document.title = 'Shared Note Not Found · NablaMD';
          setState({ status: 'not-found' });
          return;
        }
        setState({
          status: 'error',
          message:
            err instanceof Error && err.message
              ? err.message
              : 'Unable to load this shared note right now.',
        });
      });

    return () => controller.abort();
  }, [token]);

  const reportHref = getReportMailtoHref();

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#FAFAFA] sepia:bg-[#F5EFE2] dark:bg-[#0E0F12] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
      {/* Minimal Header */}
      <header className="h-12 shrink-0 px-4 sm:px-6 border-b border-[#E5E5E2] sepia:border-[#DFD5C1] dark:border-[#262932] flex items-center justify-between gap-3">
        <a
          href="/"
          rel="noopener noreferrer"
          className="inline-flex items-center hover:opacity-85 transition-opacity"
          aria-label="NablaMD home"
        >
          <NablaBrandLockup />
        </a>
        <span className="text-xs font-mono text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
          Read-only snapshot
        </span>
      </header>

      {/* Unverified User Content Banner + Report Action */}
      <div
        role="note"
        className="shrink-0 px-4 sm:px-6 py-2.5 bg-amber-50/90 sepia:bg-[#EFE4CC] dark:bg-amber-950/35 border-b border-amber-200/80 sepia:border-[#DECBA6] dark:border-amber-800/40"
      >
        <div className="max-w-[740px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 sepia:text-[#4D3410] dark:text-amber-200">
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
            <span>Shared note. Content is provided by a user and is not verified.</span>
          </div>
          <a
            href={reportHref}
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80 shrink-0"
          >
            <Flag className="w-3 h-3" />
            <span>Report</span>
          </a>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[740px] mx-auto px-5 sm:px-8 py-8 sm:py-12">
        {state.status === 'loading' && (
          <div className="py-20 flex flex-col items-center justify-center gap-3 text-sm text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--folio-accent)]" />
            <span>Loading shared note…</span>
          </div>
        )}

        {state.status === 'not-found' && (
          <div className="py-20 flex flex-col items-center justify-center text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#1E2129] flex items-center justify-center text-[#737373] dark:text-[#A1A1AA]">
              <FileX2 className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-semibold text-[#111111] sepia:text-[#1C140C] dark:text-white">
              Shared note not found
            </h1>
            <p className="text-sm text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] max-w-sm">
              This link may be invalid, expired, or revoked by its owner.
            </p>
          </div>
        )}

        {state.status === 'error' && (
          <div className="py-20 flex flex-col items-center justify-center text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-rose-50 dark:bg-rose-950/40 flex items-center justify-center text-rose-600 dark:text-rose-400">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h1 className="text-lg font-semibold text-[#111111] sepia:text-[#1C140C] dark:text-white">
              Unable to load shared note
            </h1>
            <p className="text-sm text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] max-w-sm">
              {state.message}
            </p>
          </div>
        )}

        {state.status === 'ready' && (
          <article>
            <header className="mb-6 pb-4 border-b border-[#E5E5E2]/80 sepia:border-[#DDD2BE] dark:border-[#262932]">
              <h1 className="prose-serif text-2xl sm:text-3xl font-bold tracking-tight text-[#111111] sepia:text-[#1C140C] dark:text-white break-words">
                {state.payload.title}
              </h1>
            </header>
            <SharedMarkdownRenderer content={state.payload.content} />
          </article>
        )}
      </main>
    </div>
  );
};
