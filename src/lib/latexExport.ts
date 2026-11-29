const LATEX_ESCAPE_MAP: Record<string, string> = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '$': '\\$',
  '&': '\\&',
  '#': '\\#',
  '_': '\\_',
  '%': '\\%',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

const VERB_DELIMITERS = ['|', '!', '+', '=', ':', ';', '/', '@', '?', '~', '"', '#'];

/**
 * Common Unicode symbols mapped to pdfLaTeX-safe representations outside math mode.
 */
const UNICODE_TEXT_MAP: Record<string, string> = {
  // Relations & math symbols
  '\u2260': '$\\neq$',       // ≠
  '\u2264': '$\\leq$',       // ≤
  '\u2265': '$\\geq$',       // ≥
  '\u2248': '$\\approx$',    // ≈
  '\u2261': '$\\equiv$',     // ≡
  '\u223C': '$\\sim$',       // ∼
  '\u221D': '$\\propto$',    // ∝
  '\u221E': '$\\infty$',     // ∞
  '\u00B1': '$\\pm$',        // ±
  '\u2213': '$\\mp$',        // ∓
  '\u00D7': '$\\times$',     // ×
  '\u00F7': '$\\div$',       // ÷
  '\u00B7': '$\\cdot$',      // ·
  '\u22C5': '$\\cdot$',      // ⋅
  '\u00B0': '$^\\circ$',     // °
  '\u2032': "$'$",           // ′
  '\u2033': "$''$",          // ″
  '\u2212': '$-$',           // −
  '\u221A': '$\\sqrt{}$',    // √
  '\u2211': '$\\sum$',       // ∑
  '\u220F': '$\\prod$',      // ∏
  '\u222B': '$\\int$',       // ∫
  '\u2202': '$\\partial$',   // ∂
  '\u2207': '$\\nabla$',     // ∇
  '\u2208': '$\\in$',        // ∈
  '\u2209': '$\\notin$',     // ∉
  '\u2282': '$\\subset$',    // ⊂
  '\u2283': '$\\supset$',    // ⊃
  '\u2286': '$\\subseteq$',  // ⊆
  '\u2287': '$\\supseteq$',  // ⊇
  '\u222A': '$\\cup$',       // ∪
  '\u2229': '$\\cap$',       // ∩
  '\u2205': '$\\emptyset$',  // ∅
  '\u2200': '$\\forall$',    // ∀
  '\u2203': '$\\exists$',    // ∃
  '\u00AC': '$\\neg$',       // ¬
  '\u2227': '$\\wedge$',     // ∧
  '\u2228': '$\\vee$',       // ∨
  '\u2295': '$\\oplus$',     // ⊕
  '\u2297': '$\\otimes$',    // ⊗
  '\u22A5': '$\\perp$',      // ⊥
  '\u2225': '$\\parallel$',  // ∥
  '\u2220': '$\\angle$',     // ∠
  '\u2234': '$\\therefore$', // ∴
  '\u2235': '$\\because$',   // ∵
  // Arrows
  '\u2192': '$\\rightarrow$',     // →
  '\u2190': '$\\leftarrow$',      // ←
  '\u2194': '$\\leftrightarrow$', // ↔
  '\u2191': '$\\uparrow$',        // ↑
  '\u2193': '$\\downarrow$',      // ↓
  '\u21D2': '$\\Rightarrow$',     // ⇒
  '\u21D0': '$\\Leftarrow$',      // ⇐
  '\u21D4': '$\\Leftrightarrow$', // ⇔
  '\u21A6': '$\\mapsto$',         // ↦
  // Greek letters outside math
  '\u03B1': '$\\alpha$',
  '\u03B2': '$\\beta$',
  '\u03B3': '$\\gamma$',
  '\u03B4': '$\\delta$',
  '\u03B5': '$\\varepsilon$',
  '\u03B6': '$\\zeta$',
  '\u03B7': '$\\eta$',
  '\u03B8': '$\\theta$',
  '\u03B9': '$\\iota$',
  '\u03BA': '$\\kappa$',
  '\u03BB': '$\\lambda$',
  '\u03BC': '$\\mu$',
  '\u00B5': '$\\mu$', // micro sign µ
  '\u03BD': '$\\nu$',
  '\u03BE': '$\\xi$',
  '\u03C0': '$\\pi$',
  '\u03C1': '$\\rho$',
  '\u03C3': '$\\sigma$',
  '\u03C4': '$\\tau$',
  '\u03C5': '$\\upsilon$',
  '\u03C6': '$\\phi$',
  '\u03C7': '$\\chi$',
  '\u03C8': '$\\psi$',
  '\u03C9': '$\\omega$',
  '\u0393': '$\\Gamma$',
  '\u0394': '$\\Delta$',
  '\u0398': '$\\Theta$',
  '\u039B': '$\\Lambda$',
  '\u039E': '$\\Xi$',
  '\u03A0': '$\\Pi$',
  '\u03A3': '$\\Sigma$',
  '\u03A6': '$\\Phi$',
  '\u03A8': '$\\Psi$',
  '\u03A9': '$\\Omega$',
  // Typography & punctuation
  '\u2014': '---',               // —
  '\u2013': '--',                // –
  '\u2026': '\\ldots{}',         // …
  '\u201C': '``',                // “
  '\u201D': "''",                // ”
  '\u2018': '`',                 // ‘
  '\u2019': "'",                 // ’
  '\u00AB': '<<',                // «
  '\u00BB': '>>',                // »
  '\u2022': '$\\bullet$',        // •
  '\u2020': '\\dag{}',           // †
  '\u2021': '\\ddag{}',          // ‡
  '\u00A7': '\\S{}',             // §
  '\u00B6': '\\P{}',             // ¶
  '\u00A9': '\\copyright{}',     // ©
  '\u00AE': '\\textregistered{}',// ®
  '\u2122': '\\texttrademark{}', // ™
  '\u00A3': '\\pounds{}',        // £
  '\u20AC': 'EUR',               // €
  '\u00A5': 'JPY',               // ¥
  '\u00A0': '~',                 // NBSP
  // Superscripts, subscripts, fractions, checkmarks
  '\u2070': '$^0$',
  '\u00B9': '$^1$',
  '\u00B2': '$^2$',
  '\u00B3': '$^3$',
  '\u2074': '$^4$',
  '\u2075': '$^5$',
  '\u2076': '$^6$',
  '\u2077': '$^7$',
  '\u2078': '$^8$',
  '\u2079': '$^9$',
  '\u2080': '$_0$',
  '\u2081': '$_1$',
  '\u2082': '$_2$',
  '\u2083': '$_3$',
  '\u2084': '$_4$',
  '\u2085': '$_5$',
  '\u2086': '$_6$',
  '\u2087': '$_7$',
  '\u2088': '$_8$',
  '\u2089': '$_9$',
  '\u00BD': '$\\frac{1}{2}$',
  '\u00BC': '$\\frac{1}{4}$',
  '\u00BE': '$\\frac{3}{4}$',
  '\u2713': '$\\checkmark$',
  '\u2714': '$\\checkmark$',
  '\u2717': '$\\times$',
  '\u2718': '$\\times$',
  '\u2610': '$\\square$',
  '\u2611': '$\\boxtimes$',
  '\u2612': '$\\boxtimes$',
};

/**
 * Common Unicode symbols mapped to raw math-mode LaTeX commands inside $...$ / $$...$$.
 */
const UNICODE_MATH_MAP: Record<string, string> = {
  '\u2260': '\\neq ',
  '\u2264': '\\leq ',
  '\u2265': '\\geq ',
  '\u2248': '\\approx ',
  '\u2261': '\\equiv ',
  '\u223C': '\\sim ',
  '\u221D': '\\propto ',
  '\u221E': '\\infty ',
  '\u00B1': '\\pm ',
  '\u2213': '\\mp ',
  '\u00D7': '\\times ',
  '\u00F7': '\\div ',
  '\u00B7': '\\cdot ',
  '\u22C5': '\\cdot ',
  '\u00B0': '^\\circ ',
  '\u2032': "'",
  '\u2033': "''",
  '\u2212': '-',
  '\u221A': '\\sqrt',
  '\u2211': '\\sum ',
  '\u220F': '\\prod ',
  '\u222B': '\\int ',
  '\u2202': '\\partial ',
  '\u2207': '\\nabla ',
  '\u2208': '\\in ',
  '\u2209': '\\notin ',
  '\u2282': '\\subset ',
  '\u2283': '\\supset ',
  '\u2286': '\\subseteq ',
  '\u2287': '\\supseteq ',
  '\u222A': '\\cup ',
  '\u2229': '\\cap ',
  '\u2205': '\\emptyset ',
  '\u2200': '\\forall ',
  '\u2203': '\\exists ',
  '\u00AC': '\\neg ',
  '\u2227': '\\wedge ',
  '\u2228': '\\vee ',
  '\u2295': '\\oplus ',
  '\u2297': '\\otimes ',
  '\u22A5': '\\perp ',
  '\u2225': '\\parallel ',
  '\u2220': '\\angle ',
  '\u2192': '\\rightarrow ',
  '\u2190': '\\leftarrow ',
  '\u2194': '\\leftrightarrow ',
  '\u2191': '\\uparrow ',
  '\u2193': '\\downarrow ',
  '\u21D2': '\\Rightarrow ',
  '\u21D0': '\\Leftarrow ',
  '\u21D4': '\\Leftrightarrow ',
  '\u21A6': '\\mapsto ',
  '\u03B1': '\\alpha ',
  '\u03B2': '\\beta ',
  '\u03B3': '\\gamma ',
  '\u03B4': '\\delta ',
  '\u03B5': '\\varepsilon ',
  '\u03B6': '\\zeta ',
  '\u03B7': '\\eta ',
  '\u03B8': '\\theta ',
  '\u03B9': '\\iota ',
  '\u03BA': '\\kappa ',
  '\u03BB': '\\lambda ',
  '\u03BC': '\\mu ',
  '\u00B5': '\\mu ',
  '\u03BD': '\\nu ',
  '\u03BE': '\\xi ',
  '\u03C0': '\\pi ',
  '\u03C1': '\\rho ',
  '\u03C3': '\\sigma ',
  '\u03C4': '\\tau ',
  '\u03C5': '\\upsilon ',
  '\u03C6': '\\phi ',
  '\u03C7': '\\chi ',
  '\u03C8': '\\psi ',
  '\u03C9': '\\omega ',
  '\u0393': '\\Gamma ',
  '\u0394': '\\Delta ',
  '\u0398': '\\Theta ',
  '\u039B': '\\Lambda ',
  '\u039E': '\\Xi ',
  '\u03A0': '\\Pi ',
  '\u03A3': '\\Sigma ',
  '\u03A6': '\\Phi ',
  '\u03A8': '\\Psi ',
  '\u03A9': '\\Omega ',
  '\u00A0': ' ',
};

const VERBATIM_ASCII_MAP: Record<string, string> = {
  '\u2014': '--',
  '\u2013': '-',
  '\u2212': '-',
  '\u2026': '...',
  '\u201C': '"',
  '\u201D': '"',
  '\u2018': "'",
  '\u2019': "'",
  '\u00A0': ' ',
};

/**
 * Strict allowlist of safe LaTeX math control words (no TeX primitives, no file I/O,
 * no macro definitions, no catcode/csname manipulation, and nothing containing '@').
 */
const ALLOWED_MATH_COMMANDS = new Set<string>([
  // Lowercase Greek
  'alpha', 'beta', 'gamma', 'delta', 'epsilon', 'varepsilon', 'zeta', 'eta',
  'theta', 'vartheta', 'iota', 'kappa', 'varkappa', 'lambda', 'mu', 'nu', 'xi',
  'pi', 'varpi', 'rho', 'varrho', 'sigma', 'varsigma', 'tau', 'upsilon', 'phi',
  'varphi', 'chi', 'psi', 'omega',
  // Uppercase Greek
  'Gamma', 'Delta', 'Theta', 'Lambda', 'Xi', 'Pi', 'Sigma', 'Upsilon', 'Phi',
  'Psi', 'Omega', 'varGamma', 'varDelta', 'varTheta', 'varLambda', 'varXi',
  'varPi', 'varSigma', 'varUpsilon', 'varPhi', 'varPsi', 'varOmega',
  // Letters & standard symbols
  'aleph', 'beth', 'gimel', 'daleth', 'hbar', 'hslash', 'imath', 'jmath', 'ell',
  'wp', 'Re', 'Im', 'partial', 'nabla', 'infty', 'emptyset', 'varnothing',
  'exists', 'nexists', 'forall', 'neg', 'lnot', 'top', 'bot', 'angle',
  'measuredangle', 'sphericalangle', 'triangle', 'triangledown', 'square',
  'blacksquare', 'lozenge', 'blacklozenge', 'diamond', 'Diamond', 'Box', 'surd',
  'prime', 'backprime', 'dag', 'ddag', 'checkmark', 'complement', 'eth', 'mho',
  'flat', 'natural', 'sharp', 'clubsuit', 'diamondsuit', 'heartsuit', 'spadesuit',
  // Fractions, roots, binomials, stacking
  'frac', 'dfrac', 'tfrac', 'cfrac', 'sqrt', 'binom', 'dbinom', 'tbinom',
  'stackrel', 'overset', 'underset', 'substack', 'sideset', 'xrightarrow',
  'xleftarrow', 'not',
  // Big operators
  'sum', 'prod', 'coprod', 'int', 'iint', 'iiint', 'iiiint', 'idotsint', 'oint',
  'bigcap', 'bigcup', 'bigsqcup', 'bigvee', 'bigwedge', 'bigodot', 'bigotimes',
  'bigoplus', 'biguplus', 'limits', 'nolimits', 'displaylimits', 'smallint',
  // Named operators & functions
  'lim', 'limsup', 'liminf', 'sup', 'inf', 'max', 'min', 'arg', 'argmin',
  'argmax', 'det', 'dim', 'exp', 'gcd', 'hom', 'ker', 'lg', 'ln', 'log', 'Pr',
  'sec', 'csc', 'sin', 'cos', 'tan', 'cot', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'coth', 'deg', 'mod', 'bmod', 'pmod', 'pod',
  'operatorname', 'injlim', 'projlim',
  // Binary operators
  'pm', 'mp', 'times', 'div', 'cdot', 'ast', 'star', 'dagger', 'ddagger',
  'amalg', 'cap', 'cup', 'uplus', 'sqcap', 'sqcup', 'vee', 'lor', 'wedge',
  'land', 'oplus', 'ominus', 'otimes', 'oslash', 'odot', 'circ', 'bullet',
  'setminus', 'smallsetminus', 'wr', 'bigcirc', 'bigtriangleup',
  'bigtriangledown', 'triangleleft', 'triangleright', 'lhd', 'rhd', 'unlhd',
  'unrhd', 'ltimes', 'rtimes', 'curlywedge', 'curlyvee', 'barwedge', 'veebar',
  'boxplus', 'boxminus', 'boxtimes', 'boxdot', 'circledast', 'circledcirc',
  'centerdot', 'divideontimes', 'dotplus', 'intercal',
  // Relations
  'le', 'leq', 'leqslant', 'leqq', 'ge', 'geq', 'geqslant', 'geqq', 'll', 'gg',
  'lll', 'ggg', 'equiv', 'sim', 'simeq', 'asymp', 'approx', 'approxeq', 'cong',
  'ncong', 'neq', 'ne', 'doteq', 'doteqdot', 'propto', 'models', 'perp', 'mid',
  'nmid', 'parallel', 'nparallel', 'shortmid', 'shortparallel', 'bowtie', 'Join',
  'smile', 'frown', 'subset', 'supset', 'subseteq', 'supseteq', 'subseteqq',
  'supseteqq', 'subsetneq', 'supsetneq', 'varsubsetneq', 'varsupsetneq',
  'nsubseteq', 'nsupseteq', 'sqsubset', 'sqsupset', 'sqsubseteq', 'sqsupseteq',
  'in', 'ni', 'owns', 'notin', 'vdash', 'dashv', 'vDash', 'Vdash', 'Vvdash',
  'nvdash', 'nvDash', 'nVdash', 'nVDash', 'prec', 'succ', 'preceq', 'succeq',
  'precsim', 'succsim', 'nprec', 'nsucc', 'lessdot', 'gtrdot', 'lesseqgtr',
  'gtreqless', 'lesssim', 'gtrsim', 'nless', 'ngtr', 'nleq', 'ngeq', 'between',
  'pitchfork', 'therefore', 'because', 'backsim', 'backsimeq', 'triangleq',
  'circeq', 'eqcirc', 'bumpeq', 'Bumpeq', 'multimap', 'vartriangleleft',
  'vartriangleright', 'trianglelefteq', 'trianglerighteq',
  // Arrows
  'leftarrow', 'Leftarrow', 'rightarrow', 'Rightarrow', 'leftrightarrow',
  'Leftrightarrow', 'mapsto', 'longmapsto', 'hookleftarrow', 'hookrightarrow',
  'leftharpoonup', 'leftharpoondown', 'rightharpoonup', 'rightharpoondown',
  'rightleftharpoons', 'leftrightharpoons', 'longleftarrow', 'Longleftarrow',
  'longrightarrow', 'Longrightarrow', 'longleftrightarrow', 'Longleftrightarrow',
  'uparrow', 'Uparrow', 'downarrow', 'Downarrow', 'updownarrow', 'Updownarrow',
  'nearrow', 'searrow', 'swarrow', 'nwarrow', 'to', 'gets', 'iff', 'implies',
  'impliedby', 'leadsto', 'twoheadrightarrow', 'twoheadleftarrow',
  'rightarrowtail', 'leftarrowtail', 'nleftarrow', 'nrightarrow', 'nLeftarrow',
  'nRightarrow', 'nleftrightarrow', 'nLeftrightarrow',
  // Delimiters & sizing
  'left', 'right', 'middle', 'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr',
  'bigm', 'Bigl', 'Bigr', 'Bigm', 'biggl', 'biggr', 'biggm', 'Biggl', 'Biggr',
  'Biggm', 'langle', 'rangle', 'lfloor', 'rfloor', 'lceil', 'rceil', 'lvert',
  'rvert', 'lVert', 'rVert', 'vert', 'Vert', 'backslash', 'ulcorner', 'urcorner',
  'llcorner', 'lrcorner',
  // Accents & over/under
  'hat', 'widehat', 'check', 'tilde', 'widetilde', 'acute', 'grave', 'dot',
  'ddot', 'dddot', 'ddddot', 'breve', 'bar', 'vec', 'mathring', 'overline',
  'underline', 'overbrace', 'underbrace', 'overleftarrow', 'overrightarrow',
  'overleftrightarrow', 'underleftarrow', 'underrightarrow', 'underleftrightarrow',
  // Dots & punctuation
  'dots', 'ldots', 'cdots', 'vdots', 'ddots', 'dotsb', 'dotsc', 'dotsi',
  'dotsm', 'dotso', 'hdots', 'colon',
  // Text, fonts, math styles
  'text', 'textrm', 'textbf', 'textit', 'textsf', 'texttt', 'textup',
  'textnormal', 'mathrm', 'mathbf', 'mathit', 'mathsf', 'mathtt', 'mathcal',
  'mathbb', 'mathfrak', 'mathscr', 'boldsymbol', 'displaystyle', 'textstyle',
  'scriptstyle', 'scriptscriptstyle', 'mathord', 'mathop', 'mathbin', 'mathrel',
  'mathopen', 'mathclose', 'mathpunct', 'mathinner', 'boxed', 'phantom',
  'hphantom', 'vphantom', 'smash',
  // Spacing & math array helpers
  'quad', 'qquad', 'enspace', 'thinspace', 'medspace', 'thickspace',
  'negthinspace', 'negmedspace', 'negthickspace', 'hline', 'notag', 'nonumber',
  'tag', 'strut', 'mathstrut',
]);

/**
 * Strict allowlist of safe math environments permitted inside \begin{...}/\end{...}.
 */
const ALLOWED_MATH_ENVIRONMENTS = new Set<string>([
  'aligned', 'alignedat', 'align', 'align*', 'alignat', 'alignat*',
  'flalign', 'flalign*', 'gathered', 'gather', 'gather*', 'split',
  'multline', 'multline*', 'equation', 'equation*',
  'cases', 'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix',
  'smallmatrix', 'array', 'subarray',
]);

/**
 * Safe single-character control symbols inside math mode (e.g. \\, \,, \{, \}, \%).
 */
const ALLOWED_MATH_CONTROL_SYMBOLS = new Set<string>([
  '\\', ',', ';', ':', '!', ' ', '>', '{', '}', '|', '%', '$', '&', '#', '_',
]);

const REMOVED_MATH_PLACEHOLDER = '\\text{[removed]}';
const INVALID_MATH_PLACEHOLDER = '\\text{[invalid math]}';

interface ConversionState {
  hadUnsupportedUnicode: boolean;
  footnotes: Map<string, string>;
}

const graphemeSegmenter: Intl.Segmenter | null =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function splitGraphemes(text: string): string[] {
  const normalized = text.normalize('NFC');
  if (graphemeSegmenter) {
    const out: string[] = [];
    for (const seg of graphemeSegmenter.segment(normalized)) {
      out.push(seg.segment);
    }
    return out;
  }
  return Array.from(normalized);
}

/**
 * Returns true if the single character is safely renderable by pdfLaTeX
 * under [utf8]{inputenc} + [T1]{fontenc} without explicit mapping.
 */
function isSafePdflatexChar(ch: string): boolean {
  if (ch.length !== 1) return false;
  const cp = ch.charCodeAt(0);
  // Printable ASCII + standard whitespace
  if ((cp >= 0x20 && cp <= 0x7e) || cp === 0x0a || cp === 0x09) {
    return true;
  }
  // Latin-1 letters supported natively by utf8 + T1 fontenc (À-Ö, Ø-ö, ø-ÿ)
  if ((cp >= 0x00c0 && cp <= 0x00d6) || (cp >= 0x00d8 && cp <= 0x00f6) || (cp >= 0x00f8 && cp <= 0x00ff)) {
    return true;
  }
  return false;
}

function escapeLatexTextInternal(
  text: string,
  state?: ConversionState,
  inHeading = false
): string {
  let out = '';
  for (const grapheme of splitGraphemes(text)) {
    const escaped = LATEX_ESCAPE_MAP[grapheme];
    if (escaped !== undefined) {
      out += escaped;
      continue;
    }
    const mapped = UNICODE_TEXT_MAP[grapheme];
    if (mapped !== undefined) {
      if (inHeading && mapped.startsWith('$') && mapped.endsWith('$') && mapped.length > 2) {
        const innerMath = mapped.slice(1, -1);
        out += `\\texorpdfstring{${mapped}}{${mathToPdfBookmark(innerMath)}}`;
      } else {
        out += mapped;
      }
      continue;
    }
    if (isSafePdflatexChar(grapheme)) {
      out += grapheme;
      continue;
    }
    // Unsupported by pdfLaTeX (e.g. CJK, emoji, lone surrogates)
    if (state) state.hadUnsupportedUnicode = true;
    out += '?';
  }
  return out;
}

/**
 * Escapes LaTeX special characters and maps/sanitizes Unicode in normal prose text.
 * Never call this on raw math expressions or verbatim code blocks.
 */
export function escapeLatexText(text: string): string {
  return escapeLatexTextInternal(text);
}

function sanitizeVerbatimText(text: string, state?: ConversionState): string {
  let out = '';
  for (const grapheme of splitGraphemes(text)) {
    const asciiFallback = VERBATIM_ASCII_MAP[grapheme];
    if (asciiFallback !== undefined) {
      out += asciiFallback;
      continue;
    }
    if (isSafePdflatexChar(grapheme)) {
      out += grapheme;
      continue;
    }
    if (state) state.hadUnsupportedUnicode = true;
    out += '?';
  }
  return out;
}

const ALLOWED_URL_SCHEME_RE = /^(?:https?:|mailto:)/i;

/**
 * Validates and escapes a URL for LaTeX \href{...}{...}.
 * Allows ONLY http:, https:, and mailto: (case-insensitive after trimming).
 * Returns null for any other scheme (run:, file:, javascript:, data:, relative, etc.).
 */
export function escapeLatexUrl(url: string, state?: ConversionState): string | null {
  const trimmed = url.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return null;
  }
  if (!ALLOWED_URL_SCHEME_RE.test(trimmed)) {
    return null;
  }

  let out = '';
  for (const grapheme of splitGraphemes(trimmed)) {
    if (grapheme === '\\') out += '\\textbackslash{}';
    else if (grapheme === '%') out += '\\%';
    else if (grapheme === '#') out += '\\#';
    else if (grapheme === '{') out += '\\{';
    else if (grapheme === '}') out += '\\}';
    else if (isSafePdflatexChar(grapheme)) out += grapheme;
    else {
      if (state) state.hadUnsupportedUnicode = true;
      out += '?';
    }
  }
  return out;
}

/**
 * Converts a sanitized LaTeX math expression into a safe plain-text fallback
 * suitable as the second (PDF bookmark) argument of \texorpdfstring{...}{...}.
 */
function mathToPdfBookmark(sanitizedMath: string): string {
  let text = sanitizedMath;
  // Simplify common structural math macros for readable PDF bookmarks
  let prev = '';
  while (prev !== text) {
    prev = text;
    text = text
      .replace(/\\(?:text|textrm|textbf|textit|textsf|texttt|textup|textnormal|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathbb|mathfrak|mathscr|operatorname)\{([^{}]*)\}/g, '$1')
      .replace(/\\(?:frac|dfrac|tfrac|cfrac)\{([^{}]*)\}\{([^{}]*)\}/g, '$1/$2')
      .replace(/\\sqrt(?:\[[^\]]*\])?\{([^{}]*)\}/g, 'sqrt($1)');
  }
  // Remove remaining control sequence backslashes and grouping braces
  text = text
    .replace(/\\([A-Za-z]+)/g, '$1')
    .replace(/\\([^A-Za-z\s])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Escape any TeX-scanner-breaking characters for the second arg of \texorpdfstring
  let safe = '';
  for (const ch of Array.from(text)) {
    if (ch === '%') safe += '\\%';
    else if (ch === '#') safe += '\\#';
    else if (ch === '$') safe += '\\$';
    else if (ch === '&') safe += '\\&';
    else if (ch === '~') safe += ' ';
    else if (ch === '\\') safe += '';
    else if (isSafePdflatexChar(ch)) safe += ch;
    else safe += '?';
  }
  return safe;
}

function sanitizeCommentText(text: string, state?: ConversionState): string {
  const singleLine = text.replace(/[\r\n]+/g, ' ').trim();
  return sanitizeVerbatimText(singleLine, state);
}

/**
 * Sanitizes a raw LaTeX math body (without outer $ or $$ delimiters):
 * - Enforces an explicit allowlist of safe math control words and environments.
 * - Blocks all TeX I/O, macro definition, catcode, csname, and '@' sequences.
 * - Neutralizes TeX '^^' hex/character escapes.
 * - Escapes bare '%', '$', and '#' characters.
 * - Maps common math Unicode symbols and replaces unrenderable Unicode with '?'.
 * - Rejects unbalanced grouping braces or mismatched \begin/\end environments.
 */
export function sanitizeLatexMath(rawMath: string, state?: ConversionState): string {
  const chars = Array.from(rawMath.normalize('NFC'));
  let out = '';
  let i = 0;
  let braceDepth = 0;
  const envStack: string[] = [];

  while (i < chars.length) {
    const ch = chars[i];

    // Neutralize TeX active double-caret character synthesis (e.g. ^^5c -> \)
    if (ch === '^' && chars[i + 1] === '^') {
      out += REMOVED_MATH_PLACEHOLDER;
      i += 2;
      continue;
    }

    // Control sequence starting with '\'
    if (ch === '\\') {
      if (i + 1 >= chars.length) {
        out += REMOVED_MATH_PLACEHOLDER;
        i += 1;
        continue;
      }

      const next = chars[i + 1];

      // Control word: letters and '@' (capturing '@' guarantees any @-command is rejected)
      if (/^[A-Za-z@]$/.test(next)) {
        let end = i + 1;
        while (end < chars.length && /^[A-Za-z@]$/.test(chars[end])) {
          end += 1;
        }
        const cmd = chars.slice(i + 1, end).join('');

        if (cmd === 'begin' || cmd === 'end') {
          let j = end;
          while (j < chars.length && (chars[j] === ' ' || chars[j] === '\t')) {
            j += 1;
          }
          if (chars[j] === '{') {
            let envEnd = j + 1;
            while (envEnd < chars.length && chars[envEnd] !== '}' && chars[envEnd] !== '{') {
              envEnd += 1;
            }
            if (envEnd < chars.length && chars[envEnd] === '}') {
              const envName = chars.slice(j + 1, envEnd).join('').trim();
              if (ALLOWED_MATH_ENVIRONMENTS.has(envName)) {
                if (cmd === 'begin') {
                  envStack.push(envName);
                } else {
                  const top = envStack.pop();
                  if (top !== envName) {
                    return INVALID_MATH_PLACEHOLDER;
                  }
                }
                out += `\\${cmd}{${envName}}`;
                i = envEnd + 1;
                continue;
              }
              // Disallowed environment (e.g. \begin{filecontents}, \end{document})
              out += REMOVED_MATH_PLACEHOLDER;
              i = envEnd + 1;
              continue;
            }
            // Unclosed brace after \begin / \end -> unbalanced
            return INVALID_MATH_PLACEHOLDER;
          }
          // Bare \begin or \end without {env}
          out += REMOVED_MATH_PLACEHOLDER;
          i = end;
          continue;
        }

        if (!cmd.includes('@') && ALLOWED_MATH_COMMANDS.has(cmd)) {
          out += `\\${cmd}`;
        } else {
          out += REMOVED_MATH_PLACEHOLDER;
        }
        i = end;
        continue;
      }

      // Single-character control symbol (e.g. \\, \,, \{, \}, \%)
      if (ALLOWED_MATH_CONTROL_SYMBOLS.has(next)) {
        out += `\\${next}`;
      } else {
        out += REMOVED_MATH_PLACEHOLDER;
      }
      i += 2;
      continue;
    }

    // Grouping braces
    if (ch === '{') {
      braceDepth += 1;
      out += '{';
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) {
        return INVALID_MATH_PLACEHOLDER;
      }
      out += '}';
      i += 1;
      continue;
    }

    // Bare '%' comments out the rest of the line (including closing '$')
    if (ch === '%') {
      out += '\\%';
      i += 1;
      continue;
    }

    // Bare '$' inside math can prematurely exit math mode
    if (ch === '$') {
      out += '\\$';
      i += 1;
      continue;
    }

    // Bare '#' is invalid/dangerous as a macro parameter token
    if (ch === '#') {
      out += '\\#';
      i += 1;
      continue;
    }

    // Safe printable ASCII & whitespace
    if (isSafePdflatexChar(ch)) {
      out += ch;
      i += 1;
      continue;
    }

    // Map common Unicode math symbols (e.g. ≠, ≤, α, ∞)
    const mathMapped = UNICODE_MATH_MAP[ch];
    if (mathMapped !== undefined) {
      out += mathMapped;
      i += 1;
      continue;
    }

    // Unsupported Unicode in math (CJK, emoji, etc.) — consume full grapheme cluster so
    // ZWJ/skin-tone/variation sequences emit one '?' instead of multiple.
    let clusterEnd = i + 1;
    while (clusterEnd < chars.length) {
      const cp = chars[clusterEnd].codePointAt(0) ?? 0;
      const isModifier =
        cp === 0xfe0e ||
        cp === 0xfe0f ||
        cp === 0x200d ||
        (cp >= 0x1f3fb && cp <= 0x1f3ff);
      if (cp === 0x200d && clusterEnd + 1 < chars.length) {
        clusterEnd += 2;
        continue;
      }
      if (isModifier) {
        clusterEnd += 1;
        continue;
      }
      break;
    }
    if (state) state.hadUnsupportedUnicode = true;
    out += '?';
    i = clusterEnd;
  }

  if (braceDepth !== 0 || envStack.length !== 0) {
    return INVALID_MATH_PLACEHOLDER;
  }

  return out;
}

function isWhitespaceChar(ch: string | undefined): boolean {
  return !ch || /\s/.test(ch);
}

function isAsciiPunctuation(ch: string | undefined): boolean {
  return Boolean(ch && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(ch));
}

function isPurePrintableAscii(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code > 0x7e) return false;
  }
  return true;
}

function formatInlineCode(code: string, allowVerb: boolean, state?: ConversionState): string {
  if (allowVerb && isPurePrintableAscii(code)) {
    const delim = VERB_DELIMITERS.find((d) => !code.includes(d));
    if (delim) {
      return `\\verb${delim}${code}${delim}`;
    }
  }
  return `\\texttt{${escapeLatexTextInternal(code, state)}}`;
}

function parseLinkDestination(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('<')) {
    const end = trimmed.indexOf('>');
    if (end > 1) return trimmed.slice(1, end).trim();
  }
  const match = trimmed.match(/^(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?$/);
  return match ? match[1] : trimmed;
}

function findMatchingBracket(chars: string[], openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === '\\' && i + 1 < chars.length) {
      i += 1;
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findMatchingParen(chars: string[], openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === '\\' && i + 1 < chars.length) {
      i += 1;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingInlineMath(chars: string[], openIndex: number): number {
  const afterOpen = chars[openIndex + 1];
  if (!afterOpen || afterOpen === ' ' || afterOpen === '\t' || afterOpen === '$') {
    return -1;
  }
  for (let i = openIndex + 1; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === '\\' && i + 1 < chars.length) {
      i += 1;
      continue;
    }
    if (ch === '$') {
      const prev = chars[i - 1];
      const next = chars[i + 1];
      if (prev === ' ' || prev === '\t') continue;
      // Avoid mis-parsing currency pairs like "$5 and $10" when closing $ is followed by a digit
      if (next && /^[0-9]$/.test(next)) continue;
      return i;
    }
  }
  return -1;
}

function findClosingDoubleDollar(chars: string[], openIndex: number): number {
  for (let i = openIndex + 2; i < chars.length - 1; i += 1) {
    if (chars[i] === '\\' && i + 1 < chars.length) {
      i += 1;
      continue;
    }
    if (chars[i] === '$' && chars[i + 1] === '$') {
      return i;
    }
  }
  return -1;
}

function findClosingBackticks(chars: string[], startIndex: number, tickLen: number): number {
  let i = startIndex;
  while (i <= chars.length - tickLen) {
    if (chars[i] === '`') {
      let runEnd = i;
      while (runEnd < chars.length && chars[runEnd] === '`') runEnd += 1;
      if (runEnd - i === tickLen) {
        return i;
      }
      i = runEnd;
      continue;
    }
    i += 1;
  }
  return -1;
}

function findSequence(chars: string[], startIndex: number, target: string[]): number {
  outer: for (let i = startIndex; i <= chars.length - target.length; i += 1) {
    for (let j = 0; j < target.length; j += 1) {
      if (chars[i + j] !== target[j]) continue outer;
    }
    return i;
  }
  return -1;
}

// --- Proper nested inline AST & CommonMark delimiter-stack emphasis parser ---

type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'raw'; value: string }
  | { type: 'code'; value: string }
  | { type: 'math'; display: boolean; value: string }
  | { type: 'image'; alt: string; dest: string; hasTrailing: boolean }
  | { type: 'link'; children: InlineNode[]; url: string }
  | { type: 'footnoteRef'; id: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; children: InlineNode[] }
  | { type: 'strike'; children: InlineNode[] }
  | { type: 'highlight'; children: InlineNode[] }
  | {
      type: 'delim';
      char: '*' | '_' | '~' | '=';
      count: number;
      origCount: number;
      canOpen: boolean;
      canClose: boolean;
    };

function tokenizeInline(text: string): InlineNode[] {
  const chars = Array.from(text);
  const nodes: InlineNode[] = [];
  let textBuf = '';
  let i = 0;

  const flushText = () => {
    if (textBuf.length > 0) {
      nodes.push({ type: 'text', value: textBuf });
      textBuf = '';
    }
  };

  while (i < chars.length) {
    const ch = chars[i];

    // 1. Inline code span (`...` or ``...``) — highest precedence
    if (ch === '`') {
      let tickEnd = i;
      while (tickEnd < chars.length && chars[tickEnd] === '`') tickEnd += 1;
      const tickLen = tickEnd - i;
      const closeIdx = findClosingBackticks(chars, tickEnd, tickLen);
      if (closeIdx !== -1) {
        flushText();
        let code = chars.slice(tickEnd, closeIdx).join('');
        if (
          code.length >= 2 &&
          code.startsWith(' ') &&
          code.endsWith(' ') &&
          code.trim().length > 0
        ) {
          code = code.slice(1, -1);
        }
        nodes.push({ type: 'code', value: code });
        i = closeIdx + tickLen;
        continue;
      }
      textBuf += '`'.repeat(tickLen);
      i = tickEnd;
      continue;
    }

    // 2. Math spans ($$...$$ and $...$)
    if (ch === '$') {
      if (chars[i + 1] === '$') {
        const closeDD = findClosingDoubleDollar(chars, i);
        if (closeDD !== -1) {
          flushText();
          nodes.push({
            type: 'math',
            display: true,
            value: chars.slice(i + 2, closeDD).join(''),
          });
          i = closeDD + 2;
          continue;
        }
      } else {
        const closeD = findClosingInlineMath(chars, i);
        if (closeD !== -1) {
          flushText();
          nodes.push({
            type: 'math',
            display: false,
            value: chars.slice(i + 1, closeD).join(''),
          });
          i = closeD + 1;
          continue;
        }
      }
      flushText();
      nodes.push({ type: 'raw', value: '\\$' });
      i += 1;
      continue;
    }

    // 3. Markdown backslash escapes
    if (ch === '\\' && isAsciiPunctuation(chars[i + 1])) {
      flushText();
      nodes.push({ type: 'text', value: chars[i + 1] });
      i += 2;
      continue;
    }

    // 4. Images: ![alt](src)
    if (ch === '!' && chars[i + 1] === '[') {
      const closeBracket = findMatchingBracket(chars, i + 1);
      if (closeBracket !== -1 && chars[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(chars, closeBracket + 1);
        if (closeParen !== -1) {
          flushText();
          const alt = chars.slice(i + 2, closeBracket).join('').trim();
          const dest = parseLinkDestination(chars.slice(closeBracket + 2, closeParen).join(''));
          nodes.push({
            type: 'image',
            alt,
            dest,
            hasTrailing: closeParen + 1 < chars.length,
          });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 5. Wiki-links: [[Target]] or [[Target|Alias]]
    if (ch === '[' && chars[i + 1] === '[') {
      const closeWiki = findSequence(chars, i + 2, [']', ']']);
      if (closeWiki !== -1) {
        flushText();
        const inner = chars.slice(i + 2, closeWiki).join('');
        const pipeIdx = inner.indexOf('|');
        const display = (pipeIdx !== -1 ? inner.slice(pipeIdx + 1) : inner).trim();
        nodes.push({ type: 'text', value: display });
        i = closeWiki + 2;
        continue;
      }
    }

    // 6. Footnote references: [^label]
    if (ch === '[' && chars[i + 1] === '^') {
      let closeIdx = i + 2;
      while (closeIdx < chars.length && chars[closeIdx] !== ']' && !/\s/.test(chars[closeIdx])) {
        closeIdx += 1;
      }
      if (closeIdx > i + 2 && closeIdx < chars.length && chars[closeIdx] === ']') {
        flushText();
        const id = chars.slice(i + 2, closeIdx).join('');
        nodes.push({ type: 'footnoteRef', id });
        i = closeIdx + 1;
        continue;
      }
    }

    // 7. Standard links: [label](url)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(chars, i);
      if (closeBracket !== -1 && chars[closeBracket + 1] === '(') {
        const closeParen = findMatchingParen(chars, closeBracket + 1);
        if (closeParen !== -1) {
          flushText();
          const labelRaw = chars.slice(i + 1, closeBracket).join('');
          const dest = parseLinkDestination(chars.slice(closeBracket + 2, closeParen).join(''));
          nodes.push({
            type: 'link',
            children: parseInlineAst(labelRaw),
            url: dest,
          });
          i = closeParen + 1;
          continue;
        }
      }
    }

    // 8. Emphasis delimiter runs (* and _)
    if (ch === '*' || ch === '_') {
      let runEnd = i;
      while (runEnd < chars.length && chars[runEnd] === ch) runEnd += 1;
      const count = runEnd - i;
      const before = i > 0 ? chars[i - 1] : undefined;
      const after = runEnd < chars.length ? chars[runEnd] : undefined;

      const beforeSpace = isWhitespaceChar(before);
      const afterSpace = isWhitespaceChar(after);
      const beforePunct = isAsciiPunctuation(before);
      const afterPunct = isAsciiPunctuation(after);

      const leftFlanking = !afterSpace && (!afterPunct || beforeSpace || beforePunct);
      const rightFlanking = !beforeSpace && (!beforePunct || afterSpace || afterPunct);

      let canOpen: boolean;
      let canClose: boolean;
      if (ch === '_') {
        canOpen = leftFlanking && (!rightFlanking || beforePunct);
        canClose = rightFlanking && (!leftFlanking || afterPunct);
      } else {
        canOpen = leftFlanking;
        canClose = rightFlanking;
      }

      if (canOpen || canClose) {
        flushText();
        nodes.push({
          type: 'delim',
          char: ch,
          count,
          origCount: count,
          canOpen,
          canClose,
        });
      } else {
        textBuf += ch.repeat(count);
      }
      i = runEnd;
      continue;
    }

    // 9. Strikethrough (~~) and Highlight (==) delimiter runs
    if ((ch === '~' || ch === '=') && chars[i + 1] === ch && chars[i + 2] !== ch) {
      const before = i > 0 ? chars[i - 1] : undefined;
      const after = i + 2 < chars.length ? chars[i + 2] : undefined;
      const canOpen = !isWhitespaceChar(after);
      const canClose = !isWhitespaceChar(before);
      if (canOpen || canClose) {
        flushText();
        nodes.push({
          type: 'delim',
          char: ch,
          count: 2,
          origCount: 2,
          canOpen,
          canClose,
        });
      } else {
        textBuf += ch + ch;
      }
      i += 2;
      continue;
    }

    textBuf += ch;
    i += 1;
  }

  flushText();
  return nodes;
}

function parseInlineAst(text: string): InlineNode[] {
  const nodes = tokenizeInline(text);

  // CommonMark-style delimiter resolution pass
  let closerIdx = 0;
  while (closerIdx < nodes.length) {
    const closer = nodes[closerIdx];
    if (closer.type !== 'delim' || !closer.canClose || closer.count <= 0) {
      closerIdx += 1;
      continue;
    }

    // Search backwards for the nearest matching opener
    let openerIdx = -1;
    for (let j = closerIdx - 1; j >= 0; j -= 1) {
      const candidate = nodes[j];
      if (
        candidate.type !== 'delim' ||
        !candidate.canOpen ||
        candidate.count <= 0 ||
        candidate.char !== closer.char
      ) {
        continue;
      }

      // CommonMark rule of 3 for intraword/both-flanking '*' / '_' runs
      if (
        (candidate.char === '*' || candidate.char === '_') &&
        (candidate.canClose || closer.canOpen) &&
        (candidate.origCount + closer.origCount) % 3 === 0 &&
        (candidate.origCount % 3 !== 0 || closer.origCount % 3 !== 0)
      ) {
        continue;
      }

      // ~~ and == require exact 2-char pairs
      if ((candidate.char === '~' || candidate.char === '=') && (candidate.count < 2 || closer.count < 2)) {
        continue;
      }

      openerIdx = j;
      break;
    }

    if (openerIdx === -1) {
      closerIdx += 1;
      continue;
    }

    const opener = nodes[openerIdx] as Extract<InlineNode, { type: 'delim' }>;
    let useDelims: number;
    let wrapperType: 'strong' | 'em' | 'strike' | 'highlight';

    if (opener.char === '~') {
      useDelims = 2;
      wrapperType = 'strike';
    } else if (opener.char === '=') {
      useDelims = 2;
      wrapperType = 'highlight';
    } else if (opener.count === 3 && closer.count === 3) {
      // Match inner \emph first so ***text*** nests cleanly as \textbf{\emph{text}}
      useDelims = 1;
      wrapperType = 'em';
    } else if (opener.count >= 2 && closer.count >= 2) {
      useDelims = 2;
      wrapperType = 'strong';
    } else {
      useDelims = 1;
      wrapperType = 'em';
    }

    // Freeze any unmatched delimiters strictly between opener and closer into plain text
    const innerNodes = nodes.slice(openerIdx + 1, closerIdx).map((n): InlineNode => {
      if (n.type === 'delim') {
        return { type: 'text', value: n.char.repeat(n.count) };
      }
      return n;
    });

    const wrapped: InlineNode = { type: wrapperType, children: innerNodes };

    opener.count -= useDelims;
    closer.count -= useDelims;

    // Replace everything strictly between opener and closer with the wrapped node
    const deleteCount = closerIdx - openerIdx - 1;
    nodes.splice(openerIdx + 1, deleteCount, wrapped);
    closerIdx = openerIdx + 2;

    if (opener.count === 0) {
      nodes.splice(openerIdx, 1);
      closerIdx -= 1;
    }

    if (closer.count === 0) {
      nodes.splice(closerIdx, 1);
    }
    // If closer still has remaining delimiters (e.g. *** closing * then **), keep closerIdx here!
  }

  // Convert any remaining unmatched delimiters to plain text
  return nodes.map((n): InlineNode =>
    n.type === 'delim' ? { type: 'text', value: n.char.repeat(n.count) } : n
  );
}

interface InlineOptions {
  allowVerb: boolean;
  state: ConversionState;
  inHeading?: boolean;
  activeFootnotes?: Set<string>;
}

function renderInlineNodes(nodes: InlineNode[], opts: InlineOptions): string {
  let out = '';

  for (const node of nodes) {
    switch (node.type) {
      case 'text':
        out += escapeLatexTextInternal(node.value, opts.state, Boolean(opts.inHeading));
        break;
      case 'raw':
        out += node.value;
        break;
      case 'code':
        out += formatInlineCode(node.value, opts.allowVerb, opts.state);
        break;
      case 'math': {
        const sanitized = sanitizeLatexMath(node.value, opts.state);
        if (opts.inHeading) {
          const mathTex = `$${sanitized}$`;
          out += `\\texorpdfstring{${mathTex}}{${mathToPdfBookmark(sanitized)}}`;
        } else {
          out += node.display ? `$$${sanitized}$$` : `$${sanitized}$`;
        }
        break;
      }
      case 'image': {
        const label = node.alt || node.dest || 'image';
        const commentTarget = sanitizeCommentText(
          node.alt && node.dest ? `${node.alt} (${node.dest})` : label,
          opts.state
        );
        out += `\\textit{[Image: ${escapeLatexTextInternal(label, opts.state)}]}`;
        out += node.hasTrailing
          ? `\n% Image omitted: ${commentTarget}\n`
          : `\n% Image omitted: ${commentTarget}`;
        break;
      }
      case 'link': {
        const renderedLabel = renderInlineNodes(node.children, { ...opts, allowVerb: false });
        const safeUrl = node.url ? escapeLatexUrl(node.url, opts.state) : null;
        if (safeUrl) {
          out += `\\href{${safeUrl}}{${renderedLabel}}`;
        } else {
          out += renderedLabel;
        }
        break;
      }
      case 'footnoteRef': {
        const def = opts.state.footnotes.get(node.id);
        const active = opts.activeFootnotes ?? new Set<string>();
        if (def !== undefined && !active.has(node.id)) {
          const nextActive = new Set(active);
          nextActive.add(node.id);
          const renderedDef = convertInlineMarkdown(def, {
            allowVerb: false,
            state: opts.state,
            activeFootnotes: nextActive,
          });
          out += `\\footnote{${renderedDef}}`;
        }
        // Undefined or circular footnote references are cleanly omitted (never emit literal [^id])
        break;
      }
      case 'strong': {
        const inner = renderInlineNodes(node.children, { ...opts, allowVerb: false });
        out += `\\textbf{${inner}}`;
        break;
      }
      case 'em': {
        const inner = renderInlineNodes(node.children, { ...opts, allowVerb: false });
        out += `\\emph{${inner}}`;
        break;
      }
      case 'strike': {
        const inner = renderInlineNodes(node.children, { ...opts, allowVerb: false });
        out += `\\sout{${inner}}`;
        break;
      }
      case 'highlight': {
        const inner = renderInlineNodes(node.children, { ...opts, allowVerb: false });
        out += `\\emph{${inner}}`;
        break;
      }
    }
  }

  return out;
}

function convertInlineMarkdown(text: string, opts: InlineOptions): string {
  const ast = parseInlineAst(text);
  return renderInlineNodes(ast, opts);
}

function stripYamlFrontmatter(markdown: string): string {
  const match = markdown.match(/^---\n[\s\S]*?\n---(?:\n|$)/);
  if (!match) return markdown;
  return markdown.slice(match[0].length);
}

function isHorizontalRule(line: string): boolean {
  return /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})\s*$/.test(line);
}

function matchFenceOpen(line: string): { char: '`' | '~'; length: number } | null {
  const match = line.match(/^\s*(`{3,}|~{3,})/);
  if (!match) return null;
  const seq = match[1];
  const char = seq[0] as '`' | '~';
  if (char === '`' && line.slice(line.indexOf(seq) + seq.length).includes('`')) {
    return null;
  }
  return { char, length: seq.length };
}

function isFenceClose(line: string, char: '`' | '~', minLength: number): boolean {
  const re = new RegExp(`^\\s*${char}{${minLength},}\\s*$`);
  return re.test(line);
}

/**
 * Extracts footnote definitions (`[^id]: text` + indented continuations) outside
 * fenced code blocks and display math blocks, returning the definitions map and
 * cleaned body markdown.
 */
function extractFootnoteDefinitions(markdown: string): {
  body: string;
  footnotes: Map<string, string>;
} {
  const lines = markdown.split('\n');
  const footnotes = new Map<string, string>();
  const keptLines: string[] = [];

  let i = 0;
  let inFence: { char: '`' | '~'; length: number } | null = null;
  let inDisplayMath = false;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (inFence) {
      keptLines.push(line);
      if (isFenceClose(line, inFence.char, inFence.length)) {
        inFence = null;
      }
      i += 1;
      continue;
    }

    if (inDisplayMath) {
      keptLines.push(line);
      if (trimmed.endsWith('$$')) {
        inDisplayMath = false;
      }
      i += 1;
      continue;
    }

    const fence = matchFenceOpen(line);
    if (fence) {
      inFence = fence;
      keptLines.push(line);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('$$')) {
      keptLines.push(line);
      if (!(trimmed.length > 2 && trimmed.endsWith('$$'))) {
        inDisplayMath = true;
      }
      i += 1;
      continue;
    }

    const defMatch = line.match(/^ {0,3}\[\^([^\s\]]+)\]:[ \t]*(.*)$/);
    if (defMatch) {
      const id = defMatch[1];
      const parts: string[] = [];
      if (defMatch[2].trim()) {
        parts.push(defMatch[2].trim());
      }
      i += 1;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (/^(?: {2,}|\t+)\S/.test(nextLine)) {
          parts.push(nextLine.trim());
          i += 1;
          continue;
        }
        // Blank line followed by an indented continuation line belongs to this footnote
        if (!nextLine.trim() && i + 1 < lines.length && /^(?: {2,}|\t+)\S/.test(lines[i + 1])) {
          i += 1;
          continue;
        }
        break;
      }
      footnotes.set(id, parts.join(' '));
      continue;
    }

    keptLines.push(line);
    i += 1;
  }

  return { body: keptLines.join('\n'), footnotes };
}

function renderVerbatimBlock(codeLines: string[], state: ConversionState): string {
  const safeChunks: string[] = [];
  let current: string[] = [];

  for (const rawLine of codeLines) {
    const line = sanitizeVerbatimText(rawLine, state);
    if (line.includes('\\end{verbatim}')) {
      if (current.length > 0) {
        safeChunks.push(`\\begin{verbatim}\n${current.join('\n')}\n\\end{verbatim}`);
        current = [];
      }
      safeChunks.push(`\\noindent\\texttt{${escapeLatexTextInternal(line, state)}}`);
    } else {
      current.push(line);
    }
  }

  if (current.length > 0 || safeChunks.length === 0) {
    safeChunks.push(`\\begin{verbatim}\n${current.join('\n')}\n\\end{verbatim}`);
  }

  return safeChunks.join('\n');
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?$/.test(trimmed);
}

function splitTableRow(line: string): string[] {
  let working = line.trim();
  if (working.startsWith('|')) working = working.slice(1);
  if (working.endsWith('|') && !working.endsWith('\\|')) {
    working = working.slice(0, -1);
  }

  const chars = Array.from(working);
  const cells: string[] = [];
  let current = '';
  let inCodeTicks = 0;
  let inInlineMath = false;

  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];

    if (ch === '\\' && chars[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }

    if (ch === '`') {
      let end = i;
      while (end < chars.length && chars[end] === '`') end += 1;
      const runLen = end - i;
      if (inCodeTicks === 0) inCodeTicks = runLen;
      else if (inCodeTicks === runLen) inCodeTicks = 0;
      current += chars.slice(i, end).join('');
      i = end - 1;
      continue;
    }

    if (inCodeTicks === 0 && ch === '$' && chars[i - 1] !== '\\') {
      inInlineMath = !inInlineMath;
      current += ch;
      continue;
    }

    if (inCodeTicks === 0 && !inInlineMath && ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }

    current += ch;
  }

  cells.push(current.trim());
  return cells;
}

function parseTableAlignments(separatorLine: string): Array<'l' | 'c' | 'r'> {
  return splitTableRow(separatorLine).map((spec) => {
    const s = spec.trim();
    const left = s.startsWith(':');
    const right = s.endsWith(':');
    if (left && right) return 'c';
    if (right) return 'r';
    return 'l';
  });
}

function renderGfmTable(
  headerLine: string,
  separatorLine: string,
  bodyLines: string[],
  state: ConversionState
): string {
  const alignments = parseTableAlignments(separatorLine);
  const colCount = alignments.length;
  const headerCells = splitTableRow(headerLine);

  const normalizeRow = (cells: string[]): string[] => {
    const out = cells.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  };

  // Never allow \verb inside table cells (header or body)
  const renderedHeader = normalizeRow(headerCells)
    .map((cell) => `\\textbf{${convertInlineMarkdown(cell, { allowVerb: false, state })}}`)
    .join(' & ');

  const renderedBody = bodyLines.map((rowLine) => {
    const rowCells = normalizeRow(splitTableRow(rowLine));
    return `${rowCells.map((cell) => convertInlineMarkdown(cell, { allowVerb: false, state })).join(' & ')} \\\\`;
  });

  const colSpec = alignments.join(' ');
  const lines = [
    '\\begin{center}',
    `\\begin{tabular}{${colSpec}}`,
    '\\hline',
    `${renderedHeader} \\\\`,
    '\\hline',
    ...renderedBody,
    '\\hline',
    '\\end{tabular}',
    '\\end{center}',
  ];

  return lines.join('\n');
}

interface ParsedListLine {
  indent: number;
  kind: 'itemize' | 'enumerate';
  task?: 'checked' | 'unchecked';
  content: string;
}

interface ListItemNode {
  text: string;
  task?: 'checked' | 'unchecked';
  children: ListNode[];
}

interface ListNode {
  kind: 'itemize' | 'enumerate';
  indent: number;
  items: ListItemNode[];
}

function measureIndent(prefix: string): number {
  let count = 0;
  for (const ch of prefix) {
    count += ch === '\t' ? 2 : 1;
  }
  return count;
}

function parseListLine(line: string): ParsedListLine | null {
  const unordered = line.match(/^([ \t]*)[-*+]\s+(.*)$/);
  if (unordered) {
    const indent = measureIndent(unordered[1]);
    const rest = unordered[2];
    const taskMatch = rest.match(/^\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      return {
        indent,
        kind: 'itemize',
        task: taskMatch[1].toLowerCase() === 'x' ? 'checked' : 'unchecked',
        content: taskMatch[2],
      };
    }
    return {
      indent,
      kind: 'itemize',
      content: rest,
    };
  }

  const ordered = line.match(/^([ \t]*)\d+[.)]\s+(.*)$/);
  if (ordered) {
    return {
      indent: measureIndent(ordered[1]),
      kind: 'enumerate',
      content: ordered[2],
    };
  }

  return null;
}

function renderListNode(node: ListNode, state: ConversionState, depth = 0): string {
  const pad = '  '.repeat(depth);
  const innerPad = '  '.repeat(depth + 1);
  const out: string[] = [`${pad}\\begin{${node.kind}}`];

  for (const item of node.items) {
    const renderedText = convertInlineMarkdown(item.text, { allowVerb: true, state });
    const itemPrefix =
      item.task === 'checked'
        ? '\\item[$\\boxtimes$]'
        : item.task === 'unchecked'
          ? '\\item[$\\square$]'
          : '\\item';

    out.push(`${innerPad}${itemPrefix} ${renderedText}`);

    for (const child of item.children) {
      out.push(renderListNode(child, state, depth + 1));
    }
  }

  out.push(`${pad}\\end{${node.kind}}`);
  return out.join('\n');
}

function parseAndRenderListBlock(
  lines: string[],
  startIndex: number,
  state: ConversionState
): { latex: string; nextIndex: number } {
  const rootLists: ListNode[] = [];
  const stack: ListNode[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      let lookAhead = i + 1;
      while (lookAhead < lines.length && !lines[lookAhead].trim()) {
        lookAhead += 1;
      }
      if (lookAhead < lines.length && parseListLine(lines[lookAhead])) {
        i = lookAhead;
        continue;
      }
      break;
    }

    const parsed = parseListLine(line);
    if (!parsed) {
      const indentMatch = line.match(/^([ \t]+)(.+)$/);
      if (indentMatch && stack.length > 0) {
        const currentList = stack[stack.length - 1];
        const lastItem = currentList.items[currentList.items.length - 1];
        if (lastItem && measureIndent(indentMatch[1]) > currentList.indent) {
          lastItem.text = `${lastItem.text} ${indentMatch[2].trim()}`;
          i += 1;
          continue;
        }
      }
      break;
    }

    const newItem: ListItemNode = {
      text: parsed.content,
      task: parsed.task,
      children: [],
    };

    if (stack.length === 0) {
      const root: ListNode = { kind: parsed.kind, indent: parsed.indent, items: [newItem] };
      rootLists.push(root);
      stack.push(root);
      i += 1;
      continue;
    }

    while (stack.length > 1 && stack[stack.length - 1].indent > parsed.indent) {
      stack.pop();
    }

    const top = stack[stack.length - 1];
    if (parsed.indent > top.indent) {
      const parentItem = top.items[top.items.length - 1];
      const childList: ListNode = { kind: parsed.kind, indent: parsed.indent, items: [newItem] };
      if (parentItem) {
        parentItem.children.push(childList);
      } else {
        rootLists.push(childList);
      }
      stack.push(childList);
    } else if (parsed.kind !== top.kind) {
      stack.pop();
      const siblingList: ListNode = { kind: parsed.kind, indent: parsed.indent, items: [newItem] };
      if (stack.length > 0) {
        const parentList = stack[stack.length - 1];
        const parentItem = parentList.items[parentList.items.length - 1];
        if (parentItem) {
          parentItem.children.push(siblingList);
        } else {
          rootLists.push(siblingList);
        }
      } else {
        rootLists.push(siblingList);
      }
      stack.push(siblingList);
    } else {
      top.items.push(newItem);
    }

    i += 1;
  }

  return {
    latex: rootLists.map((list) => renderListNode(list, state, 0)).join('\n\n'),
    nextIndex: i,
  };
}

function matchStandaloneImage(line: string): { alt: string; src: string } | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('![')) return null;
  const chars = Array.from(trimmed);
  const closeBracket = findMatchingBracket(chars, 1);
  if (closeBracket === -1 || chars[closeBracket + 1] !== '(') return null;
  const closeParen = findMatchingParen(chars, closeBracket + 1);
  if (closeParen !== chars.length - 1) return null;

  const alt = chars.slice(2, closeBracket).join('').trim();
  const src = parseLinkDestination(chars.slice(closeBracket + 2, closeParen).join(''));
  return { alt, src };
}

function startsSpecialBlock(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (matchFenceOpen(line)) return true;
  if (/^\s*\$\$/.test(line)) return true;
  if (/^#{1,6}\s+/.test(line)) return true;
  if (isHorizontalRule(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (parseListLine(line)) return true;
  if (matchStandaloneImage(line)) return true;
  if (line.includes('|') && idx + 1 < lines.length && isTableSeparatorLine(lines[idx + 1])) {
    return true;
  }
  return false;
}

function convertBlocks(markdown: string, state: ConversionState): string {
  const lines = markdown.split('\n');
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Display math block ($$...$$) — sanitized through strict allowlist
    const trimmed = line.trim();
    if (trimmed.startsWith('$$')) {
      if (trimmed.length >= 4 && trimmed.endsWith('$$')) {
        const inner = trimmed.slice(2, -2);
        blocks.push(`$$${sanitizeLatexMath(inner, state)}$$`);
        i += 1;
        continue;
      }
      const mathLines: string[] = [line];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        mathLines.push(lines[i]);
        if (lines[i].trim().endsWith('$$')) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      const joined = mathLines.join('\n');
      const openPos = joined.indexOf('$$');
      const closePos = closed ? joined.lastIndexOf('$$') : joined.length;
      const inner = joined.slice(openPos + 2, closePos);
      const sanitized = sanitizeLatexMath(inner, state);
      blocks.push(
        sanitized === INVALID_MATH_PLACEHOLDER
          ? `$$${sanitized}$$`
          : `$$${sanitized}${closed ? '' : '\n'}$$`
      );
      continue;
    }

    // 2. Fenced code block (``` or ~~~) -> verbatim
    const fence = matchFenceOpen(line);
    if (fence) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !isFenceClose(lines[i], fence.char, fence.length)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(renderVerbatimBlock(codeLines, state));
      continue;
    }

    // 3. ATX Heading (# .. ######) — never allow \verb inside heading arguments,
    // and wrap math in \texorpdfstring{...}{...} for clean hyperref PDF bookmarks
    const headingMatch = line.match(/^(#{1,6})\s+(.*?)(?:\s+#+\s*)?$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = convertInlineMarkdown(headingMatch[2].trim(), {
        allowVerb: false,
        inHeading: true,
        state,
      });
      const cmd =
        level === 1
          ? '\\section'
          : level === 2
            ? '\\subsection'
            : level === 3
              ? '\\subsubsection'
              : level === 4
                ? '\\paragraph'
                : '\\subparagraph';
      blocks.push(`${cmd}{${content}}`);
      i += 1;
      continue;
    }

    // 4. Horizontal rule
    if (isHorizontalRule(line)) {
      blocks.push('\\noindent\\rule{\\textwidth}{0.4pt}');
      i += 1;
      continue;
    }

    // 5. GFM Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1])) {
      const headerLine = line;
      const separatorLine = lines[i + 1];
      const bodyLines: string[] = [];
      i += 2;
      while (
        i < lines.length &&
        lines[i].trim().length > 0 &&
        lines[i].includes('|') &&
        !matchFenceOpen(lines[i])
      ) {
        bodyLines.push(lines[i]);
        i += 1;
      }
      blocks.push(renderGfmTable(headerLine, separatorLine, bodyLines, state));
      continue;
    }

    // 6. Blockquote & Callouts (> ...)
    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }

      const calloutMatch = quoteLines[0]?.match(/^\[!([A-Za-z0-9_-]+)\][+-]?(?:\s+(.*))?$/);
      if (calloutMatch) {
        const rawType = calloutMatch[1];
        const explicitTitle = (calloutMatch[2] || '').trim();
        const defaultTitle = rawType.charAt(0).toUpperCase() + rawType.slice(1).toLowerCase();
        const headingText = explicitTitle
          ? convertInlineMarkdown(explicitTitle, { allowVerb: false, state })
          : escapeLatexTextInternal(defaultTitle, state);
        const innerBody = convertBlocks(quoteLines.slice(1).join('\n'), state);
        if (innerBody) {
          blocks.push(`\\begin{quote}\n\\textbf{${headingText}}\\par\n${innerBody}\n\\end{quote}`);
        } else {
          blocks.push(`\\begin{quote}\n\\textbf{${headingText}}\n\\end{quote}`);
        }
      } else {
        const innerBody = convertBlocks(quoteLines.join('\n'), state);
        blocks.push(`\\begin{quote}\n${innerBody}\n\\end{quote}`);
      }
      continue;
    }

    // 7. Lists (unordered, ordered, task lists, nested lists)
    if (parseListLine(line)) {
      const { latex, nextIndex } = parseAndRenderListBlock(lines, i, state);
      if (latex) blocks.push(latex);
      i = nextIndex;
      continue;
    }

    // 8. Standalone image line -> LaTeX comment + italic placeholder
    const standaloneImg = matchStandaloneImage(line);
    if (standaloneImg) {
      const label = standaloneImg.alt || standaloneImg.src || 'image';
      const commentTarget = sanitizeCommentText(
        standaloneImg.alt && standaloneImg.src
          ? `${standaloneImg.alt} (${standaloneImg.src})`
          : label,
        state
      );
      blocks.push(
        `% Image omitted: ${commentTarget}\n\\textit{[Image: ${escapeLatexTextInternal(label, state)}]}`
      );
      i += 1;
      continue;
    }

    // 9. Paragraph
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !startsSpecialBlock(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }

    const renderedPara = paraLines
      .map((pl, idx) => {
        const hasHardBreak = idx < paraLines.length - 1 && / {2,}$/.test(pl);
        const converted = convertInlineMarkdown(pl.trimEnd(), { allowVerb: true, state });
        return hasHardBreak ? `${converted} \\\\` : converted;
      })
      .join('\n');

    blocks.push(renderedPara);
  }

  return blocks.join('\n\n');
}

/**
 * Pure converter that turns NablaMD Markdown into a complete, compilable LaTeX (.tex) document.
 */
export function markdownToLatex(markdown: string, title = ''): string {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const withoutFrontmatter = stripYamlFrontmatter(normalized);
  const { body: bodyMarkdown, footnotes } = extractFootnoteDefinitions(withoutFrontmatter);

  const state: ConversionState = {
    hadUnsupportedUnicode: false,
    footnotes,
  };

  const bodyLatex = convertBlocks(bodyMarkdown, state).trim();
  const cleanTitle = title.trim();
  const escapedTitle = cleanTitle ? escapeLatexTextInternal(cleanTitle, state) : '';

  const headerLines = [
    '\\documentclass[11pt]{article}',
    '\\usepackage[utf8]{inputenc}',
    '\\usepackage[T1]{fontenc}',
    '\\usepackage{lmodern}',
    '\\usepackage[margin=1in]{geometry}',
    '\\usepackage{amsmath,amssymb}',
    '\\usepackage[hidelinks]{hyperref}',
    '\\usepackage[normalem]{ulem}',
  ];

  if (state.hadUnsupportedUnicode) {
    headerLines.push(
      "% Note: Characters unsupported by pdfLaTeX (e.g. CJK, emoji) were replaced with '?'."
    );
  }

  if (escapedTitle) {
    headerLines.push('', `\\title{${escapedTitle}}`, '\\author{}', '\\date{}');
  }

  const docLines = [
    ...headerLines,
    '',
    '\\begin{document}',
    ...(escapedTitle ? ['\\maketitle', ''] : []),
    ...(bodyLatex ? [bodyLatex, ''] : []),
    '\\end{document}',
    '',
  ];

  return docLines.join('\n');
}

/**
 * Downloads the current note as a standalone compilable .tex file.
 */
export function downloadLatexFile(title: string, markdown: string): void {
  const safeName = (title.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim() || 'note') + '.tex';
  const texSource = markdownToLatex(markdown, title);
  const blob = new Blob([texSource], { type: 'application/x-tex;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
