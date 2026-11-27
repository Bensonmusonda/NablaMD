import { PluginAccentColor, SyntaxPlugin } from '../types/folio';

export interface CompiledPlugin {
  plugin: SyntaxPlugin;
  regex: RegExp;
}

export interface PluginStyleTokens {
  surface: string;
  border: string;
  text: string;
  accentText: string;
  highlightBg: string;
}

export const PLUGIN_ACCENT_STYLES: Record<PluginAccentColor, PluginStyleTokens> = {
  blue: {
    surface: 'bg-blue-50/70 dark:bg-blue-950/30',
    border: 'border-blue-200/80 dark:border-blue-800/60',
    text: 'text-blue-900 dark:text-blue-100',
    accentText: 'text-blue-700 dark:text-blue-300',
    highlightBg: 'bg-blue-100/80 dark:bg-blue-900/40 text-blue-950 dark:text-blue-100',
  },
  emerald: {
    surface: 'bg-emerald-50/70 dark:bg-emerald-950/30',
    border: 'border-emerald-200/80 dark:border-emerald-800/60',
    text: 'text-emerald-900 dark:text-emerald-100',
    accentText: 'text-emerald-700 dark:text-emerald-300',
    highlightBg: 'bg-emerald-100/80 dark:bg-emerald-900/40 text-emerald-950 dark:text-emerald-100',
  },
  amber: {
    surface: 'bg-amber-50/70 dark:bg-amber-950/30',
    border: 'border-amber-200/80 dark:border-amber-800/60',
    text: 'text-amber-950 dark:text-amber-100',
    accentText: 'text-amber-700 dark:text-amber-300',
    highlightBg: 'bg-amber-200/60 dark:bg-amber-500/25 text-neutral-900 dark:text-amber-100',
  },
  rose: {
    surface: 'bg-rose-50/70 dark:bg-rose-950/30',
    border: 'border-rose-200/80 dark:border-rose-800/60',
    text: 'text-rose-950 dark:text-rose-100',
    accentText: 'text-rose-700 dark:text-rose-300',
    highlightBg: 'bg-rose-100/80 dark:bg-rose-900/40 text-rose-950 dark:text-rose-100',
  },
  violet: {
    surface: 'bg-violet-50/70 dark:bg-violet-950/30',
    border: 'border-violet-200/80 dark:border-violet-800/60',
    text: 'text-violet-950 dark:text-violet-100',
    accentText: 'text-violet-700 dark:text-violet-300',
    highlightBg: 'bg-violet-100/80 dark:bg-violet-900/40 text-violet-950 dark:text-violet-100',
  },
  slate: {
    surface: 'bg-[#F2F2F0] dark:bg-[#16181D]',
    border: 'border-[#E5E5E2] dark:border-[#262932]',
    text: 'text-[#171717] dark:text-[#EDEDEC]',
    accentText: 'text-[#525252] dark:text-[#A1A1AA]',
    highlightBg: 'bg-neutral-200/80 dark:bg-neutral-800 text-neutral-900 dark:text-neutral-100',
  },
};

export function validateRegexPattern(
  pattern: string,
  flags: string
): { valid: boolean; error?: string; regex?: RegExp } {
  if (!pattern.trim()) {
    return { valid: false, error: 'Regex pattern cannot be empty.' };
  }
  const cleanFlags = Array.from(new Set(flags.replace(/[^gimsuy]/g, '').split(''))).join('');
  try {
    const regex = new RegExp(pattern, cleanFlags);
    // Guard against zero-length infinite match patterns
    if (regex.test('') && pattern === '.*') {
      return { valid: false, error: 'Pattern matches empty strings broadly; make it more specific.' };
    }
    return { valid: true, regex };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Invalid regular expression.',
    };
  }
}

export function compileActivePlugins(plugins: SyntaxPlugin[]): {
  inlinePlugins: CompiledPlugin[];
  blockPlugins: CompiledPlugin[];
} {
  const inlinePlugins: CompiledPlugin[] = [];
  const blockPlugins: CompiledPlugin[] = [];

  for (const plugin of plugins) {
    if (!plugin.enabled) continue;
    const baseFlags = plugin.scope === 'inline'
      ? (plugin.flags.includes('g') ? plugin.flags : `${plugin.flags}g`)
      : plugin.flags.replace(/g/g, '');

    const checked = validateRegexPattern(plugin.pattern, baseFlags);
    if (!checked.valid || !checked.regex) continue;

    if (plugin.scope === 'inline') {
      inlinePlugins.push({ plugin, regex: checked.regex });
    } else {
      blockPlugins.push({ plugin, regex: checked.regex });
    }
  }

  return { inlinePlugins, blockPlugins };
}

export function sanitizeHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatMathText(raw: string): string {
  return raw
    .replace(/\\alpha/g, 'α')
    .replace(/\\beta/g, 'β')
    .replace(/\\gamma/g, 'γ')
    .replace(/\\delta/g, 'δ')
    .replace(/\\theta/g, 'θ')
    .replace(/\\lambda/g, 'λ')
    .replace(/\\pi/g, 'π')
    .replace(/\\sigma/g, 'σ')
    .replace(/\\omega/g, 'ω')
    .replace(/\\sum/g, '∑')
    .replace(/\\prod/g, '∏')
    .replace(/\\int/g, '∫')
    .replace(/\\infty/g, '∞')
    .replace(/\\approx/g, '≈')
    .replace(/\\neq/g, '≠')
    .replace(/\\leq/g, '≤')
    .replace(/\\geq/g, '≥')
    .replace(/\\times/g, '×')
    .replace(/\\cdot/g, '·')
    .replace(/\\pm/g, '±')
    .replace(/\\to/g, '→')
    .replace(/\\sqrt\{([^}]+)\}/g, '√($1)')
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '($1 / $2)');
}
