import katex from 'katex';

export interface LatexHint {
  message: string;
  quickFix?: {
    label: string;
    apply: (source: string) => string;
  };
}

export interface LatexCatalogItem {
  id: string;
  label: string;
  snippet: string;
  /** MathLive template using #? (placeholder box) and #@ (wrap current selection or placeholder box) */
  visualSnippet?: string;
  previewLatex: string;
  /** Offset from start of snippet where caret should land, or [start, end] selection inside snippet */
  selectionRange?: [number, number];
}

export interface LatexCatalogCategory {
  id: string;
  label: string;
  items: LatexCatalogItem[];
}

export const LATEX_CATEGORIES: LatexCatalogCategory[] = [
  {
    id: 'common',
    label: 'Common',
    items: [
      {
        id: 'frac',
        label: 'Fraction',
        snippet: '\\frac{a}{b}',
        visualSnippet: '\\frac{#@}{#?}',
        previewLatex: '\\frac{a}{b}',
        selectionRange: [6, 7],
      },
      {
        id: 'sqrt',
        label: 'Square root',
        snippet: '\\sqrt{x}',
        visualSnippet: '\\sqrt{#@}',
        previewLatex: '\\sqrt{x}',
        selectionRange: [6, 7],
      },
      {
        id: 'nroot',
        label: 'Nth root',
        snippet: '\\sqrt[n]{x}',
        visualSnippet: '\\sqrt[#?]{#@}',
        previewLatex: '\\sqrt[n]{x}',
        selectionRange: [6, 7],
      },
      {
        id: 'pow',
        label: 'Power',
        snippet: 'x^{2}',
        visualSnippet: '{#@}^{#?}',
        previewLatex: 'x^{2}',
        selectionRange: [0, 1],
      },
      {
        id: 'sub',
        label: 'Subscript',
        snippet: 'x_{i}',
        visualSnippet: '{#@}_{#?}',
        previewLatex: 'x_{i}',
        selectionRange: [3, 4],
      },
      {
        id: 'pm',
        label: 'Plus / Minus',
        snippet: '\\pm ',
        previewLatex: '\\pm',
      },
      {
        id: 'times',
        label: 'Multiply',
        snippet: '\\times ',
        previewLatex: '\\times',
      },
      {
        id: 'cdot',
        label: 'Dot',
        snippet: '\\cdot ',
        previewLatex: 'a \\cdot b',
      },
      {
        id: 'approx',
        label: 'Approx',
        snippet: '\\approx ',
        previewLatex: '\\approx',
      },
      {
        id: 'neq',
        label: 'Not equal',
        snippet: '\\neq ',
        previewLatex: '\\neq',
      },
    ],
  },
  {
    id: 'calculus',
    label: 'Calculus',
    items: [
      {
        id: 'sum',
        label: 'Sum',
        snippet: '\\sum_{i=1}^{n} ',
        visualSnippet: '\\sum_{#?}^{#?}{#?}',
        previewLatex: '\\sum_{i=1}^{n}',
        selectionRange: [6, 9],
      },
      {
        id: 'prod',
        label: 'Product',
        snippet: '\\prod_{i=1}^{n} ',
        visualSnippet: '\\prod_{#?}^{#?}{#?}',
        previewLatex: '\\prod_{i=1}^{n}',
        selectionRange: [7, 10],
      },
      {
        id: 'int',
        label: 'Integral',
        snippet: '\\int_{a}^{b} ',
        visualSnippet: '\\int_{#?}^{#?}{#?}',
        previewLatex: '\\int_{a}^{b}',
        selectionRange: [6, 7],
      },
      {
        id: 'lim',
        label: 'Limit',
        snippet: '\\lim_{x \\to \\infty} ',
        visualSnippet: '\\lim_{#?\\to#?}{#?}',
        previewLatex: '\\lim_{x \\to \\infty}',
        selectionRange: [6, 7],
      },
      {
        id: 'partial',
        label: 'Partial',
        snippet: '\\frac{\\partial y}{\\partial x}',
        visualSnippet: '\\frac{\\partial #?}{\\partial #?}',
        previewLatex: '\\frac{\\partial y}{\\partial x}',
        selectionRange: [15, 16],
      },
      {
        id: 'infty',
        label: 'Infinity',
        snippet: '\\infty',
        previewLatex: '\\infty',
      },
      {
        id: 'to',
        label: 'Arrow',
        snippet: '\\to ',
        previewLatex: '\\to',
      },
      {
        id: 'cdots',
        label: 'Dots',
        snippet: '\\cdots ',
        previewLatex: '\\cdots',
      },
    ],
  },
  {
    id: 'greek',
    label: 'Greek',
    items: [
      { id: 'alpha', label: 'Alpha', snippet: '\\alpha ', previewLatex: '\\alpha' },
      { id: 'beta', label: 'Beta', snippet: '\\beta ', previewLatex: '\\beta' },
      { id: 'gamma', label: 'Gamma', snippet: '\\gamma ', previewLatex: '\\gamma' },
      { id: 'delta', label: 'Delta', snippet: '\\delta ', previewLatex: '\\delta' },
      { id: 'theta', label: 'Theta', snippet: '\\theta ', previewLatex: '\\theta' },
      { id: 'lambda', label: 'Lambda', snippet: '\\lambda ', previewLatex: '\\lambda' },
      { id: 'mu', label: 'Mu', snippet: '\\mu ', previewLatex: '\\mu' },
      { id: 'pi', label: 'Pi', snippet: '\\pi ', previewLatex: '\\pi' },
      { id: 'sigma', label: 'Sigma', snippet: '\\sigma ', previewLatex: '\\sigma' },
      { id: 'phi', label: 'Phi', snippet: '\\phi ', previewLatex: '\\phi' },
      { id: 'omega', label: 'Omega', snippet: '\\omega ', previewLatex: '\\omega' },
      { id: 'cap_delta', label: 'Cap Delta', snippet: '\\Delta ', previewLatex: '\\Delta' },
      { id: 'cap_sigma', label: 'Cap Sigma', snippet: '\\Sigma ', previewLatex: '\\Sigma' },
      { id: 'cap_omega', label: 'Cap Omega', snippet: '\\Omega ', previewLatex: '\\Omega' },
    ],
  },
  {
    id: 'logic',
    label: 'Logic & Sets',
    items: [
      { id: 'leq', label: 'Less/Eq', snippet: '\\leq ', previewLatex: '\\leq' },
      { id: 'geq', label: 'Greater/Eq', snippet: '\\geq ', previewLatex: '\\geq' },
      { id: 'in', label: 'In set', snippet: '\\in ', previewLatex: '\\in' },
      { id: 'notin', label: 'Not in', snippet: '\\notin ', previewLatex: '\\notin' },
      { id: 'subset', label: 'Subset', snippet: '\\subset ', previewLatex: '\\subset' },
      { id: 'cup', label: 'Union', snippet: '\\cup ', previewLatex: '\\cup' },
      { id: 'cap', label: 'Intersect', snippet: '\\cap ', previewLatex: '\\cap' },
      { id: 'forall', label: 'For all', snippet: '\\forall ', previewLatex: '\\forall' },
      { id: 'exists', label: 'Exists', snippet: '\\exists ', previewLatex: '\\exists' },
      { id: 'implies', label: 'Implies', snippet: '\\implies ', previewLatex: '\\implies' },
      { id: 'iff', label: 'If & only if', snippet: '\\iff ', previewLatex: '\\iff' },
      { id: 'neg', label: 'Not', snippet: '\\neg ', previewLatex: '\\neg' },
    ],
  },
  {
    id: 'structures',
    label: 'Structures',
    items: [
      {
        id: 'matrix',
        label: 'Matrix ( )',
        snippet: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
        visualSnippet: '\\begin{pmatrix} #? & #? \\\\ #? & #? \\end{pmatrix}',
        previewLatex: '\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}',
        selectionRange: [16, 17],
      },
      {
        id: 'bmatrix',
        label: 'Matrix [ ]',
        snippet: '\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}',
        visualSnippet: '\\begin{bmatrix} #? & #? \\\\ #? & #? \\end{bmatrix}',
        previewLatex: '\\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}',
        selectionRange: [16, 17],
      },
      {
        id: 'vmatrix',
        label: 'Det | |',
        snippet: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}',
        visualSnippet: '\\begin{vmatrix} #? & #? \\\\ #? & #? \\end{vmatrix}',
        previewLatex: '\\begin{vmatrix} a & b \\\\ c & d \\end{vmatrix}',
        selectionRange: [16, 17],
      },
      {
        id: 'cases',
        label: 'Cases',
        snippet: '\\begin{cases} a & x > 0 \\\\ b & x \\leq 0 \\end{cases}',
        visualSnippet: '\\begin{cases} #? & #? \\\\ #? & #? \\end{cases}',
        previewLatex: '\\begin{cases} a & x > 0 \\\\ b & x \\leq 0 \\end{cases}',
        selectionRange: [14, 15],
      },
      {
        id: 'aligned',
        label: 'Aligned',
        snippet: '\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}',
        visualSnippet: '\\begin{aligned} #? &= #? \\\\ #? &= #? \\end{aligned}',
        previewLatex: '\\begin{aligned} a &= b \\\\ c &= d \\end{aligned}',
        selectionRange: [16, 17],
      },
      {
        id: 'parens',
        label: 'Tall parens',
        snippet: '\\left( x \\right)',
        visualSnippet: '\\left(#@\\right)',
        previewLatex: '\\left( \\frac{a}{b} \\right)',
        selectionRange: [7, 8],
      },
      {
        id: 'vec',
        label: 'Vector',
        snippet: '\\vec{v}',
        visualSnippet: '\\vec{#@}',
        previewLatex: '\\vec{v}',
        selectionRange: [5, 6],
      },
      {
        id: 'bar',
        label: 'Mean / Bar',
        snippet: '\\bar{x}',
        visualSnippet: '\\bar{#@}',
        previewLatex: '\\bar{x}',
        selectionRange: [5, 6],
      },
      {
        id: 'hat',
        label: 'Hat',
        snippet: '\\hat{y}',
        visualSnippet: '\\hat{#@}',
        previewLatex: '\\hat{y}',
        selectionRange: [5, 6],
      },
      {
        id: 'text',
        label: 'Text note',
        snippet: '\\text{note}',
        visualSnippet: '\\text{#?}',
        previewLatex: '\\text{note}',
        selectionRange: [6, 10],
      },
    ],
  },
];

export function renderMathHtml(
  latex: string,
  displayMode: boolean
): { html: string; error: string | null } {
  const trimmed = latex.trim();
  if (!trimmed) {
    return { html: '', error: null };
  }

  let error: string | null = null;
  try {
    katex.renderToString(trimmed, {
      displayMode,
      throwOnError: true,
      strict: 'ignore',
      trust: false,
      maxExpand: 200,
      maxSize: 20,
      output: 'htmlAndMathml',
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Invalid LaTeX syntax';
    error = rawMsg.replace(/^KaTeX parse error:\s*/i, '');
  }

  try {
    const html = katex.renderToString(trimmed, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      maxExpand: 200,
      maxSize: 20,
      output: 'htmlAndMathml',
    });
    return { html, error };
  } catch {
    return { html: '', error: error || 'Unable to render LaTeX' };
  }
}

export function getLatexHints(latex: string, displayMode = true): LatexHint[] {
  const hints: LatexHint[] = [];
  const trimmed = latex.trim();
  if (!trimmed) return hints;

  // Check curly brace balance (ignoring escaped \{ and \})
  let braceDepth = 0;
  let extraClosing = false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && (trimmed[i + 1] === '{' || trimmed[i + 1] === '}')) {
      i += 1;
      continue;
    }
    if (trimmed[i] === '{') braceDepth += 1;
    else if (trimmed[i] === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) extraClosing = true;
    }
  }
  if (braceDepth > 0) {
    hints.push({
      message: `Missing ${braceDepth} closing "}" brace${braceDepth > 1 ? 's' : ''}.`,
    });
  } else if (extraClosing) {
    hints.push({
      message: 'Extra "}" closing brace without a matching "{".',
    });
  }

  if (/\\$/.test(trimmed)) {
    hints.push({
      message: 'Trailing "\\" — type a command like \\alpha or \\frac{a}{b}, or pick one below.',
    });
  }

  const leftCount = (trimmed.match(/\\left(?![a-zA-Z])/g) || []).length;
  const rightCount = (trimmed.match(/\\right(?![a-zA-Z])/g) || []).length;
  if (leftCount > rightCount) {
    hints.push({
      message: 'Each \\left delimiter needs a matching \\right delimiter (or \\right.).',
    });
  }

  // KaTeX parse check
  const { error } = renderMathHtml(trimmed, displayMode);
  if (error && hints.length === 0) {
    const friendly = error
      .replace(/Undefined control sequence:\s*/i, 'Unknown command: ')
      .replace(/Expected 'EOF', got '}'/i, 'Unexpected "}" brace')
      .replace(/ParseError:\s*/i, '');
    hints.push({ message: friendly });
  }

  // Gentle beginner tips (only when clean or complementary)
  const slashFractionMatch = trimmed.match(/(^|[^\\])([a-zA-Z0-9]+)\/([a-zA-Z0-9]+)/);
  if (slashFractionMatch && !trimmed.includes('\\frac')) {
    const num = slashFractionMatch[2];
    const den = slashFractionMatch[3];
    hints.push({
      message: `Tip: write \\frac{${num}}{${den}} for a stacked fraction.`,
      quickFix: {
        label: `Use \\frac{${num}}{${den}}`,
        apply: (src) =>
          src.replace(
            new RegExp(`(^|[^\\\\])${num}/${den}`),
            `$1\\\\frac{${num}}{${den}}`
          ),
      },
    });
  }

  const sqrtParenMatch = trimmed.match(/(^|[^\\])sqrt\(([^)]+)\)/);
  if (sqrtParenMatch) {
    const inner = sqrtParenMatch[2];
    hints.push({
      message: `Tip: use \\sqrt{${inner}} instead of sqrt(${inner}).`,
      quickFix: {
        label: `Use \\sqrt{${inner}}`,
        apply: (src) =>
          src.replace(new RegExp(`(^|[^\\\\])sqrt\\(${inner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)`), `$1\\\\sqrt{${inner}}`),
      },
    });
  }

  if (/(^|[^\\])<=/.test(trimmed)) {
    hints.push({
      message: 'Tip: use \\leq for ≤.',
      quickFix: {
        label: 'Use \\leq',
        apply: (src) => src.replace(/(^|[^\\])<=/g, '$1\\leq '),
      },
    });
  } else if (/(^|[^\\])>=/.test(trimmed)) {
    hints.push({
      message: 'Tip: use \\geq for ≥.',
      quickFix: {
        label: 'Use \\geq',
        apply: (src) => src.replace(/(^|[^\\])>=/g, '$1\\geq '),
      },
    });
  } else if (/!=/.test(trimmed)) {
    hints.push({
      message: 'Tip: use \\neq for ≠.',
      quickFix: {
        label: 'Use \\neq',
        apply: (src) => src.replace(/!=/g, '\\neq '),
      },
    });
  }

  return hints.slice(0, 2);
}
