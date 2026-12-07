import { dedupeTags } from '../../shared/tags';

export type PropertyType = 'text' | 'number' | 'checkbox' | 'date' | 'list' | 'tags' | 'link';

export interface FrontmatterProperty {
  id: string;
  key: string;
  type: PropertyType;
  value: string | boolean | string[];
}

export function isTagsPropertyKey(key: string): boolean {
  return key.trim().toLowerCase() === 'tags';
}

const PROPERTY_TYPE_STORAGE_KEY = 'folio_prop_types_v1';

export const PROPERTY_TYPE_OPTIONS: Array<{
  type: PropertyType;
  label: string;
}> = [
  { type: 'text', label: 'Text' },
  { type: 'number', label: 'Number' },
  { type: 'checkbox', label: 'Checkbox' },
  { type: 'date', label: 'Date' },
  { type: 'list', label: 'List' },
  { type: 'tags', label: 'Tags' },
  { type: 'link', label: 'Link' },
];

function readTypeMap(): Record<string, PropertyType> {
  try {
    const raw = localStorage.getItem(PROPERTY_TYPE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PropertyType>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePropertyTypeHint(docId: string, key: string, type: PropertyType) {
  const normKey = key.trim().toLowerCase();
  if (!normKey || isTagsPropertyKey(normKey) || type === 'tags') return;
  try {
    const map = readTypeMap();
    map[`${docId}:${normKey}`] = type;
    localStorage.setItem(PROPERTY_TYPE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage restrictions
  }
}

export function getPropertyTypeHint(docId: string, key: string): PropertyType | null {
  const normKey = key.trim().toLowerCase();
  if (!normKey || isTagsPropertyKey(normKey)) return null;
  const map = readTypeMap();
  const hint = map[`${docId}:${normKey}`];
  if (hint === 'tags') return null;
  return PROPERTY_TYPE_OPTIONS.some((o) => o.type === hint) ? hint : null;
}

function unquoteYamlScalar(raw: string): { unquoted: string; wasQuoted: boolean } {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    const quote = trimmed[0];
    let inner = trimmed.slice(1, -1);
    if (quote === '"') {
      inner = inner.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    } else {
      inner = inner.replace(/''/g, "'");
    }
    return { unquoted: inner, wasQuoted: true };
  }
  return { unquoted: trimmed, wasQuoted: false };
}

export function inferPropertyType(
  key: string,
  rawValue: string | boolean | string[],
  wasQuoted = false,
  docId?: string
): PropertyType {
  // The 'tags' key (case-insensitive) is always type 'tags', derived strictly
  // from the key name so behavior is consistent across devices without hints.
  if (isTagsPropertyKey(key)) return 'tags';

  if (Array.isArray(rawValue)) return 'list';
  if (typeof rawValue === 'boolean') return 'checkbox';

  if (docId) {
    const hint = getPropertyTypeHint(docId, key);
    if (hint) return hint;
  }

  const trimmed = rawValue.trim();
  if (!wasQuoted) {
    if (trimmed === 'true' || trimmed === 'false') return 'checkbox';
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return 'number';
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return 'date';
  if (/^\[\[[^\]]+\]\]$/.test(trimmed) || /^https?:\/\/\S+$/i.test(trimmed)) return 'link';

  const lk = key.trim().toLowerCase();
  if (lk === 'aliases' || lk === 'categories') return 'list';
  if (lk === 'date' || lk === 'due' || lk === 'created' || lk === 'updated') return 'date';
  if (lk === 'done' || lk === 'published' || lk === 'completed' || lk === 'draft') {
    return trimmed === '' ? 'checkbox' : 'text';
  }
  return 'text';
}

export function coerceValueForType(
  value: string | boolean | string[],
  nextType: PropertyType
): string | boolean | string[] {
  if (nextType === 'checkbox') {
    if (typeof value === 'boolean') return value;
    const str = Array.isArray(value) ? value.join(', ') : value;
    return str.trim().toLowerCase() === 'true' || str.trim().toLowerCase() === 'yes';
  }
  if (nextType === 'list' || nextType === 'tags') {
    if (Array.isArray(value)) return value;
    if (typeof value === 'boolean') return [String(value)];
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (nextType === 'number') {
    if (Array.isArray(value)) return value[0] || '';
    if (typeof value === 'boolean') return value ? '1' : '0';
    return value.replace(/[^0-9.-]/g, '');
  }
  if (nextType === 'date') {
    if (Array.isArray(value)) return value[0] || '';
    if (typeof value === 'boolean') return '';
    return /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : '';
  }
  // text or link
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return value;
}

export type ConvertPropertyToTagsReason =
  | 'ok'
  | 'already_tags'
  | 'tags_exists'
  | 'out_of_range';

export interface ConvertPropertyToTagsResult {
  properties: FrontmatterProperty[];
  changed: boolean;
  reason: ConvertPropertyToTagsReason;
}

/**
 * Converts a non-tags property row at `index` into the canonical `tags` property:
 * renames its key to `"tags"` in place, sets type `'tags'`, coerces its value
 * using `coerceValueForType(..., 'tags')`, and normalizes + deduplicates entries.
 */
export function convertPropertyToTags(
  properties: readonly FrontmatterProperty[],
  index: number
): ConvertPropertyToTagsResult {
  if (!Number.isInteger(index) || index < 0 || index >= properties.length) {
    return { properties: [...properties], changed: false, reason: 'out_of_range' };
  }

  const target = properties[index];
  if (isTagsPropertyKey(target.key) || target.type === 'tags') {
    return { properties: [...properties], changed: false, reason: 'already_tags' };
  }

  const hasExistingTags = properties.some(
    (p, i) => i !== index && (isTagsPropertyKey(p.key) || p.type === 'tags')
  );
  if (hasExistingTags) {
    return { properties: [...properties], changed: false, reason: 'tags_exists' };
  }

  const coerced = coerceValueForType(target.value, 'tags');
  const rawList = Array.isArray(coerced) ? coerced : [];
  const normalizedTags = dedupeTags(rawList);

  const next = properties.map((p, i) =>
    i === index
      ? {
          ...p,
          key: 'tags',
          type: 'tags' as const,
          value: normalizedTags,
        }
      : p
  );

  return { properties: next, changed: true, reason: 'ok' };
}

export function parseYamlFrontmatter(
  innerLines: string[],
  docId?: string
): FrontmatterProperty[] {
  const props: FrontmatterProperty[] = [];
  let i = 0;

  while (i < innerLines.length) {
    const line = innerLines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i += 1;
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_.\- ]+?)\s*:\s*(.*)$/);
    if (!kvMatch) {
      i += 1;
      continue;
    }

    const key = kvMatch[1].trim();
    const rest = kvMatch[2].trim();
    const id = `prop_${i}_${key}`;

    // Multi-line YAML list
    if (rest === '' && i + 1 < innerLines.length && /^\s*-\s+/.test(innerLines[i + 1])) {
      const items: string[] = [];
      let j = i + 1;
      while (j < innerLines.length && /^\s*-\s*(.*)$/.test(innerLines[j])) {
        const itemMatch = innerLines[j].match(/^\s*-\s*(.*)$/);
        if (itemMatch) {
          const { unquoted } = unquoteYamlScalar(itemMatch[1]);
          if (unquoted) items.push(unquoted);
        }
        j += 1;
      }
      props.push({
        id,
        key,
        type: isTagsPropertyKey(key) ? 'tags' : 'list',
        value: items,
      });
      i = j;
      continue;
    }

    // Inline YAML array [a, b]
    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inside = rest.slice(1, -1).trim();
      const items = inside
        ? inside
            .split(',')
            .map((part) => unquoteYamlScalar(part).unquoted)
            .filter(Boolean)
        : [];
      props.push({
        id,
        key,
        type: isTagsPropertyKey(key) ? 'tags' : 'list',
        value: items,
      });
      i += 1;
      continue;
    }

    const { unquoted, wasQuoted } = unquoteYamlScalar(rest);
    const inferredType = inferPropertyType(key, unquoted, wasQuoted, docId);

    let typedValue: string | boolean | string[] = unquoted;
    if (inferredType === 'checkbox') {
      typedValue = unquoted.toLowerCase() === 'true';
    } else if (inferredType === 'list' || inferredType === 'tags') {
      typedValue = unquoted
        ? unquoted
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    }

    props.push({
      id,
      key,
      type: inferredType,
      value: typedValue,
    });
    i += 1;
  }

  return props;
}

function formatYamlString(val: string, forceQuote = false): string {
  const safe = val.replace(/\r?\n/g, ' ');
  const needsQuote =
    forceQuote ||
    safe === '' ||
    safe !== safe.trim() ||
    /[:#[\]{}&*!|>'"%@`]/.test(safe) ||
    /^(?:true|false|null|~|-?\d+(?:\.\d+)?)$/i.test(safe);
  if (!needsQuote) return safe;
  return `"${safe.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function serializeYamlFrontmatter(properties: FrontmatterProperty[]): string {
  const lines: string[] = ['---'];

  for (const prop of properties) {
    const cleanKey = prop.key.trim().replace(/[:\r\n]/g, '') || 'property';

    if (prop.type === 'list' || prop.type === 'tags') {
      const items = Array.isArray(prop.value)
        ? prop.value.map((v) => v.trim()).filter(Boolean)
        : String(prop.value)
            .split(',')
            .map((v) => v.trim())
            .filter(Boolean);
      if (items.length === 0) {
        lines.push(`${cleanKey}: []`);
      } else {
        lines.push(`${cleanKey}:`);
        for (const item of items) {
          lines.push(`  - ${formatYamlString(item)}`);
        }
      }
      continue;
    }

    if (prop.type === 'checkbox') {
      lines.push(`${cleanKey}: ${Boolean(prop.value) ? 'true' : 'false'}`);
      continue;
    }

    if (prop.type === 'number') {
      const str = String(prop.value).trim();
      if (str === '') {
        lines.push(`${cleanKey}: ""`);
      } else if (/^-?\d+(?:\.\d+)?$/.test(str)) {
        lines.push(`${cleanKey}: ${str}`);
      } else {
        lines.push(`${cleanKey}: ${formatYamlString(str, true)}`);
      }
      continue;
    }

    if (prop.type === 'date') {
      const str = String(prop.value).trim();
      lines.push(`${cleanKey}: ${str || '""'}`);
      continue;
    }

    const strVal = String(prop.value ?? '');
    const forceQuote =
      strVal === '' ||
      (prop.type === 'text' &&
        /^(?:true|false|-?\d+(?:\.\d+)?)$/i.test(strVal.trim()));
    lines.push(`${cleanKey}: ${formatYamlString(strVal, forceQuote)}`);
  }

  lines.push('---');
  return lines.join('\n');
}
