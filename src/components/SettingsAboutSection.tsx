import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { APP_INFO } from '../lib/appInfo';
import { NablaIcon } from './NablaBrand';

export const SettingsAboutSection: React.FC = () => {
  return (
    <>
      <section className="space-y-2.5" aria-label="About NablaMD">
        <div className="rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
          <div className="p-5 space-y-3.5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <NablaIcon className="h-7 w-auto translate-y-[1px]" />
                <div className="min-w-0">
                  <div className="inline-flex items-baseline whitespace-nowrap leading-none">
                    <span className="font-sans font-semibold text-lg tracking-[-0.025em] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                      Nabla
                    </span>
                    <span className="font-mono font-medium text-xs tracking-[0.02em] text-[#737373] sepia:text-[#8A7763] dark:text-[#A1A1AA] ml-[2px]">
                      MD
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                    <span className="truncate">{APP_INFO.tagline}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums shrink-0">{APP_INFO.version}</span>
                  </div>
                </div>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[#525252] sepia:text-[#5E4D3B] dark:text-[#A1A1AA] max-w-prose">
              {APP_INFO.description}
            </p>
          </div>
        </div>
      </section>

      <section className="space-y-2.5" aria-label="Creator and Links">
        <div className="px-0.5">
          <h3 className="text-sm font-semibold text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
            Creator &amp; Links
          </h3>
          <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] mt-0.5">
            Portfolio and social profiles for the creator of {APP_INFO.name}.
          </p>
        </div>

        <div className="rounded-2xl bg-[#F4F4F1] sepia:bg-[#ECE4D3] dark:bg-[#111318] divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden">
          <div className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-5">
            <div className="min-w-0 space-y-0.5">
              <div className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                Created by
              </div>
              <p className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                {APP_INFO.creator.role}
              </p>
            </div>
            <div className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] shrink-0">
              {APP_INFO.creator.name}
            </div>
          </div>

          {APP_INFO.links.map((link) => {
            const isExternal = link.href.startsWith('http://') || link.href.startsWith('https://');
            return (
              <a
                key={link.id}
                href={link.href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-4 text-left hover:bg-black/[0.03] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.03] active:bg-black/[0.05] dark:active:bg-white/[0.05] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--folio-accent)]/40"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="text-sm font-medium text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] truncate">
                    {link.label}
                  </div>
                  <div className="text-xs text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate">
                    {link.subtitle}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span className="hidden sm:inline text-xs font-mono text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] truncate max-w-[220px]">
                    {link.displayUrl}
                  </span>
                  <ArrowUpRight
                    className="w-4 h-4 text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A] shrink-0"
                    aria-hidden="true"
                  />
                </div>
              </a>
            );
          })}
        </div>
      </section>
    </>
  );
};
