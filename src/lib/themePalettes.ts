import { AccentPaletteId } from '../types/folio';

export interface AccentPaletteOption {
  id: AccentPaletteId;
  name: string;
  tagline: string;
  description: string;
  swatches: [string, string, string];
}

export const ACCENT_PALETTES: AccentPaletteOption[] = [
  {
    id: 'amber',
    name: 'Amber Ochre',
    tagline: 'Default',
    description: 'Warm burnt sienna and honey gold — pairs especially well with paper and sepia.',
    swatches: ['#B45309', '#F59E0B', '#FEF3C7'],
  },
  {
    id: 'cobalt',
    name: 'Cobalt Ink',
    tagline: 'Classic',
    description: 'Crisp editorial blue tuned for high contrast across paper and obsidian.',
    swatches: ['#2563EB', '#60A5FA', '#DBEAFE'],
  },
  {
    id: 'pastel',
    name: 'Pastel Mist',
    tagline: 'Soft',
    description: 'Low-glare dusty periwinkle and lavender tones for calm long-form sessions.',
    swatches: ['#6B82B8', '#A5B4FC', '#EAEFFD'],
  },
  {
    id: 'vibrant',
    name: 'Vibrant Berry',
    tagline: 'Bold',
    description: 'High-chroma coral-crimson accents that make active links and controls pop.',
    swatches: ['#E11D48', '#FB7185', '#FFE4E8'],
  },
  {
    id: 'botanical',
    name: 'Botanical Sage',
    tagline: 'Organic',
    description: 'Grounded eucalyptus and deep teal hues with quiet studio balance.',
    swatches: ['#0F766E', '#2DD4BF', '#CCFBF1'],
  },
];

export function isAccentPaletteId(val: unknown): val is AccentPaletteId {
  return ACCENT_PALETTES.some((p) => p.id === val);
}

export function getAccentPalette(id?: string): AccentPaletteOption {
  return ACCENT_PALETTES.find((p) => p.id === id) || ACCENT_PALETTES[0];
}
