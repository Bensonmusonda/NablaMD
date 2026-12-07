import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckSquare,
  ChevronDown,
  Code2,
  Copy,
  ExternalLink,
  Hash,
  Layers,
  Link2,
  List,
  Plus,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { dedupeTags, normalizeTag } from '../../shared/tags';
import { useLongPressContextMenu } from '../hooks/useLongPressContextMenu';
import { sanitizeLinkHref } from '../lib/safeUrl';
import {
  coerceValueForType,
  convertPropertyToTags,
  FrontmatterProperty,
  isTagsPropertyKey,
  parseYamlFrontmatter,
  PROPERTY_TYPE_OPTIONS,
  PropertyType,
  savePropertyTypeHint,
  serializeYamlFrontmatter,
} from '../lib/frontmatter';
import { ContextMenu, ContextMenuItem } from './ContextMenu';

export interface PropertiesBlockProps {
  docId: string;
  frontmatterLines: string[];
  isLiveMode: boolean;
  availableTags?: string[];
  onChangeFrontmatter: (nextRaw: string) => void;
  onRemoveFrontmatter: () => void;
  onWikiLinkClick: (target: string) => void;
  onShowToast?: (msg: string) => void;
}

export function renderPropertyTypeIcon(type: PropertyType, className = 'w-3.5 h-3.5') {
  switch (type) {
    case 'number':
      return <Hash className={className} />;
    case 'checkbox':
      return <CheckSquare className={className} />;
    case 'date':
      return <Calendar className={className} />;
    case 'list':
      return <List className={className} />;
    case 'tags':
      return <Tag className={className} />;
    case 'link':
      return <Link2 className={className} />;
    case 'text':
    default:
      return <AlignLeft className={className} />;
  }
}

function formatPropertyCopyValue(prop: FrontmatterProperty): string {
  if (prop.type === 'checkbox') return prop.value ? 'true' : 'false';
  if (Array.isArray(prop.value)) return prop.value.join(', ');
  return String(prop.value ?? '');
}

export const PropertiesBlock: React.FC<PropertiesBlockProps> = ({
  docId,
  frontmatterLines,
  isLiveMode,
  availableTags = [],
  onChangeFrontmatter,
  onRemoveFrontmatter,
  onWikiLinkClick,
  onShowToast,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const [sourceDraft, setSourceDraft] = useState('');
  const [typeMenuState, setTypeMenuState] = useState<{
    index: number;
    anchorEl: HTMLElement;
  } | null>(null);
  const [addMenuAnchor, setAddMenuAnchor] = useState<HTMLElement | null>(null);
  const [contextMenuState, setContextMenuState] = useState<
    | { kind: 'header'; position: { x: number; y: number } }
    | { kind: 'row'; index: number; position: { x: number; y: number } }
    | null
  >(null);
  const [listDrafts, setListDrafts] = useState<Record<number, string>>({});
  const [tagDrafts, setTagDrafts] = useState<Record<number, string>>({});
  const [openTagSuggestIdx, setOpenTagSuggestIdx] = useState<number | null>(null);
  const [activeTagSuggestIdx, setActiveTagSuggestIdx] = useState<number>(-1);
  const keyInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const tagInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const sourceTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const normalizedAvailableTags = useMemo(() => dedupeTags(availableTags), [availableTags]);

  const properties = useMemo(
    () => parseYamlFrontmatter(frontmatterLines, docId),
    [docId, frontmatterLines]
  );

  useEffect(() => {
    if (!isLiveMode && showSource) {
      setShowSource(false);
    }
  }, [isLiveMode, showSource]);

  useEffect(() => {
    if (!showSource) return;
    const raf = requestAnimationFrame(() => {
      const ta = sourceTextareaRef.current;
      if (ta) {
        ta.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [showSource]);

  const enterSourceMode = () => {
    setSourceDraft(frontmatterLines.join('\n'));
    setCollapsed(false);
    setShowSource(true);
  };

  const commitSourceMode = () => {
    const cleaned = sourceDraft
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => line.trim() !== '---')
      .join('\n');
    const wrapped = cleaned.trim() === '' ? '---\n---' : `---\n${cleaned}\n---`;
    onChangeFrontmatter(wrapped);
    setShowSource(false);
  };

  const commitProperties = (nextProps: FrontmatterProperty[]) => {
    for (const p of nextProps) {
      savePropertyTypeHint(docId, p.key, p.type);
    }
    onChangeFrontmatter(serializeYamlFrontmatter(nextProps));
  };

  const updatePropertyAt = (index: number, patch: Partial<FrontmatterProperty>) => {
    const next = properties.map((p, idx) => {
      if (idx !== index) return p;
      const merged: FrontmatterProperty = { ...p, ...patch };
      if (isTagsPropertyKey(merged.key)) {
        merged.type = 'tags';
        if (!Array.isArray(merged.value)) {
          merged.value = coerceValueForType(merged.value, 'tags');
        }
      } else if (merged.type === 'tags') {
        merged.type = 'list';
      }
      return merged;
    });
    commitProperties(next);
  };

  const commitTagsEdit = (index: number, nextTags: string[]) => {
    const normalized = dedupeTags(nextTags);
    updatePropertyAt(index, { type: 'tags', value: normalized });
  };

  const addTagsFromInput = (index: number, rawInput: string) => {
    const target = properties[index];
    if (!target) return;
    const current = Array.isArray(target.value) ? target.value : [];
    const existingNorm = new Set(current.map((t) => normalizeTag(t)).filter(Boolean));
    const parts = rawInput.split(',');
    const toAdd: string[] = [];
    for (const part of parts) {
      const norm = normalizeTag(part);
      if (!norm || existingNorm.has(norm)) continue;
      existingNorm.add(norm);
      toAdd.push(norm);
    }
    setTagDrafts((prev) => ({ ...prev, [index]: '' }));
    setActiveTagSuggestIdx(-1);
    if (toAdd.length > 0) {
      commitTagsEdit(index, [...current, ...toAdd]);
    }
  };

  const removeTagAt = (index: number, itemIdx: number) => {
    const target = properties[index];
    if (!target) return;
    const current = Array.isArray(target.value) ? target.value : [];
    const remaining = current.filter((_, i) => i !== itemIdx);
    commitTagsEdit(index, remaining);
  };

  const getTagSuggestionsForRow = (index: number, currentValues: string[]): string[] => {
    if (normalizedAvailableTags.length === 0) return [];
    const existingNorm = new Set(currentValues.map((t) => normalizeTag(t)).filter(Boolean));
    const rawDraft = (tagDrafts[index] || '').trim().replace(/^#+/, '').toLowerCase();
    const normQuery = normalizeTag(rawDraft) || rawDraft;

    const candidates = normalizedAvailableTags.filter((tag) => {
      if (existingNorm.has(tag)) return false;
      if (!normQuery) return true;
      return tag.includes(normQuery);
    });

    if (normQuery) {
      candidates.sort((a, b) => {
        const aStarts = a.startsWith(normQuery) ? 0 : 1;
        const bStarts = b.startsWith(normQuery) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.localeCompare(b);
      });
    } else {
      candidates.sort((a, b) => a.localeCompare(b));
    }

    return candidates.slice(0, 8);
  };

  const deletePropertyAt = (index: number) => {
    const next = properties.filter((_, idx) => idx !== index);
    commitProperties(next);
  };

  const duplicatePropertyAt = (index: number) => {
    const source = properties[index];
    if (!source) return;
    const existingKeys = new Set(properties.map((p) => p.key.toLowerCase()));
    const base = `${source.key || 'property'}_copy`;
    let candidate = base;
    let suffix = 2;
    while (existingKeys.has(candidate.toLowerCase())) {
      candidate = `${base}_${suffix}`;
      suffix += 1;
    }
    const copyProp: FrontmatterProperty = {
      id: `prop_dup_${Date.now()}_${index}`,
      key: candidate,
      type: isTagsPropertyKey(candidate) ? 'tags' : source.type === 'tags' ? 'list' : source.type,
      value: Array.isArray(source.value) ? [...source.value] : source.value,
    };
    const next = [...properties];
    next.splice(index + 1, 0, copyProp);
    commitProperties(next);
  };

  const moveProperty = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= properties.length) return;
    const next = [...properties];
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved);
    commitProperties(next);
  };

  const addProperty = (type: PropertyType = 'text') => {
    if (type === 'tags') {
      const existingTagsIdx = properties.findIndex((p) => isTagsPropertyKey(p.key));
      if (existingTagsIdx !== -1) {
        setCollapsed(false);
        setShowSource(false);
        requestAnimationFrame(() => {
          tagInputRefs.current[existingTagsIdx]?.focus();
        });
        return;
      }
      const nextIndex = properties.length;
      commitProperties([
        ...properties,
        {
          id: `prop_new_${nextIndex}`,
          key: 'tags',
          type: 'tags',
          value: [],
        },
      ]);
      setCollapsed(false);
      setShowSource(false);
      requestAnimationFrame(() => {
        tagInputRefs.current[nextIndex]?.focus();
      });
      return;
    }

    const existingKeys = new Set(properties.map((p) => p.key.toLowerCase()));
    const baseName =
      type === 'date'
        ? 'date'
        : type === 'list'
          ? 'list'
          : type === 'link'
            ? 'link'
            : type === 'checkbox'
              ? 'done'
              : type === 'number'
                ? 'priority'
                : 'property';
    let candidate = baseName;
    let suffix = 2;
    while (existingKeys.has(candidate.toLowerCase())) {
      candidate = `${baseName}_${suffix}`;
      suffix += 1;
    }

    const defaultValue = type === 'checkbox' ? false : type === 'list' ? [] : '';
    const nextProp: FrontmatterProperty = {
      id: `prop_new_${properties.length}`,
      key: candidate,
      type,
      value: defaultValue,
    };
    const nextIndex = properties.length;
    commitProperties([...properties, nextProp]);
    setCollapsed(false);
    setShowSource(false);
    requestAnimationFrame(() => {
      const el = keyInputRefs.current[nextIndex];
      if (el) {
        el.focus();
        el.select();
      }
    });
  };

  const longPress = useLongPressContextMenu<
    { kind: 'header' } | { kind: 'row'; index: number }
  >({
    shouldIgnore: (e) => {
      const target = e.target as HTMLElement | null;
      return Boolean(target?.closest('button, a, textarea, [data-no-longpress]'));
    },
    onLongPress: (payload, position) => {
      if (payload.kind === 'header') {
        setContextMenuState({ kind: 'header', position });
      } else {
        setContextMenuState({ kind: 'row', index: payload.index, position });
      }
    },
  });

  const buildTypeOptionItems = (rowIndex: number, idPrefix: string): ContextMenuItem[] => {
    const target = properties[rowIndex];
    if (!target) return [];

    const isTagsRow = isTagsPropertyKey(target.key) || target.type === 'tags';
    const hasOtherTagsRow = properties.some(
      (p, i) => i !== rowIndex && (isTagsPropertyKey(p.key) || p.type === 'tags')
    );

    const selectableOptions = isTagsRow
      ? PROPERTY_TYPE_OPTIONS.filter((o) => o.type === 'tags')
      : PROPERTY_TYPE_OPTIONS;

    return selectableOptions.map((opt) => {
      if (opt.type === 'tags' && !isTagsRow) {
        return {
          id: `${idPrefix}-${opt.type}`,
          label: hasOtherTagsRow ? 'Tags (already exists)' : opt.label,
          icon: renderPropertyTypeIcon(opt.type, 'w-3.5 h-3.5'),
          active: false,
          disabled: hasOtherTagsRow,
          onSelect: () => {
            if (hasOtherTagsRow) return;
            const result = convertPropertyToTags(properties, rowIndex);
            if (!result.changed) return;
            commitProperties(result.properties);
            onShowToast?.('Renamed to tags');
          },
        };
      }

      return {
        id: `${idPrefix}-${opt.type}`,
        label: opt.label,
        icon: renderPropertyTypeIcon(opt.type, 'w-3.5 h-3.5'),
        active: target.type === opt.type,
        disabled: isTagsRow,
        onSelect: () => {
          if (isTagsRow) return;
          const coerced = coerceValueForType(target.value, opt.type);
          updatePropertyAt(rowIndex, {
            type: opt.type,
            value: coerced,
          });
        },
      };
    });
  };

  const typeMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!typeMenuState) return [];
    const target = properties[typeMenuState.index];
    if (!target) return [];

    const items = buildTypeOptionItems(typeMenuState.index, 'type');

    items.push({
      id: 'delete-prop',
      label: 'Delete Property',
      icon: <Trash2 className="w-3.5 h-3.5" />,
      destructive: true,
      separatorBefore: true,
      onSelect: () => deletePropertyAt(typeMenuState.index),
    });

    return items;
  }, [onShowToast, properties, typeMenuState]);

  const addTypeMenuItems: ContextMenuItem[] = useMemo(
    () =>
      PROPERTY_TYPE_OPTIONS.map((opt) => ({
        id: `add-${opt.type}`,
        label: `New ${opt.label}`,
        icon: renderPropertyTypeIcon(opt.type, 'w-3.5 h-3.5'),
        onSelect: () => addProperty(opt.type),
      })),
    [properties]
  );

  const contextMenuItems: ContextMenuItem[] = useMemo(() => {
    if (!contextMenuState) return [];

    if (contextMenuState.kind === 'header') {
      const rawFrontmatter =
        frontmatterLines.length > 0 ? `---\n${frontmatterLines.join('\n')}\n---` : '---\n---';
      const items: ContextMenuItem[] = [];
      if (isLiveMode) {
        items.push({
          id: 'toggle-source',
          label: showSource ? 'Done Editing YAML' : 'Show Source',
          icon: <Code2 className="w-3.5 h-3.5" />,
          onSelect: () => {
            if (showSource) commitSourceMode();
            else enterSourceMode();
          },
        });
      }
      if (!showSource) {
        items.push({
          id: 'toggle-collapse',
          label: collapsed ? 'Expand Properties' : 'Collapse Properties',
          icon: <ChevronDown className="w-3.5 h-3.5" />,
          onSelect: () => setCollapsed((v) => !v),
        });
      }
      items.push({
        id: 'copy-frontmatter',
        label: 'Copy Frontmatter',
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void navigator.clipboard?.writeText(rawFrontmatter);
          onShowToast?.('Properties copied');
        },
      });
      if (isLiveMode) {
        items.push({
          id: 'remove-all-properties',
          label: 'Remove All Properties',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: onRemoveFrontmatter,
        });
      }
      return items;
    }

    const idx = contextMenuState.index;
    const target = properties[idx];
    if (!target) return [];

    const items: ContextMenuItem[] = [];
    const isTagsRow = isTagsPropertyKey(target.key) || target.type === 'tags';
    if (isLiveMode && !isTagsRow) {
      items.push({
        id: 'prop-type-submenu',
        label: 'Property Type',
        icon: renderPropertyTypeIcon(target.type, 'w-3.5 h-3.5'),
        children: buildTypeOptionItems(idx, 'ctx-type'),
      });
    }

    items.push(
      {
        id: 'copy-prop-name',
        label: 'Copy Name',
        icon: <Copy className="w-3.5 h-3.5" />,
        separatorBefore: isLiveMode,
        onSelect: () => {
          void navigator.clipboard?.writeText(target.key);
          onShowToast?.('Property name copied');
        },
      },
      {
        id: 'copy-prop-value',
        label: 'Copy Value',
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void navigator.clipboard?.writeText(formatPropertyCopyValue(target));
          onShowToast?.('Property value copied');
        },
      }
    );

    if (isLiveMode) {
      items.push(
        {
          id: 'duplicate-prop',
          label: 'Duplicate Property',
          icon: <Layers className="w-3.5 h-3.5" />,
          separatorBefore: true,
          onSelect: () => duplicatePropertyAt(idx),
        },
        {
          id: 'move-prop-up',
          label: 'Move Up',
          icon: <ArrowUp className="w-3.5 h-3.5" />,
          disabled: idx === 0,
          onSelect: () => moveProperty(idx, -1),
        },
        {
          id: 'move-prop-down',
          label: 'Move Down',
          icon: <ArrowDown className="w-3.5 h-3.5" />,
          disabled: idx >= properties.length - 1,
          onSelect: () => moveProperty(idx, 1),
        },
        {
          id: 'ctx-delete-prop',
          label: 'Delete Property',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          destructive: true,
          separatorBefore: true,
          onSelect: () => deletePropertyAt(idx),
        }
      );
    }

    return items;
  }, [collapsed, contextMenuState, frontmatterLines, isLiveMode, onRemoveFrontmatter, onShowToast, properties, showSource]);

  const renderLinkOpenButton = (rawVal: string) => {
    const trimmed = rawVal.trim();
    const wikiMatch = trimmed.match(/^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/);
    if (wikiMatch) {
      const target = wikiMatch[1].trim();
      return (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onWikiLinkClick(target);
          }}
          title={`Open "${target}"`}
          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] hover:opacity-85 cursor-pointer"
        >
          <span>Open</span>
          <ExternalLink className="w-3 h-3" />
        </button>
      );
    }
    const safeHref = sanitizeLinkHref(trimmed, { allowRelative: false });
    if (safeHref) {
      return (
        <a
          href={safeHref}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          title={`Open ${safeHref}`}
          className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] hover:opacity-85 cursor-pointer"
        >
          <span>Open</span>
          <ExternalLink className="w-3 h-3" />
        </a>
      );
    }
    return null;
  };

  return (
    <section
      aria-label="Note properties"
      data-block-start={0}
      data-block-end={frontmatterLines.length + 1}
      className="mb-5 pb-3 border-b border-[#E5E5E2]/80 sepia:border-[#DDD2BE] dark:border-[#262932]/85"
    >
      <div
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenuState({
            kind: 'header',
            position: { x: e.clientX, y: e.clientY },
          });
        }}
        onTouchStart={(e) => longPress.onTouchStart(e, { kind: 'header' })}
        onTouchMove={longPress.onTouchMove}
        onTouchEnd={longPress.onTouchEnd}
        onTouchCancel={longPress.onTouchCancel}
        className="flex items-center justify-between gap-2 min-h-[34px]"
      >
        <button
          type="button"
          onClick={() => {
            if (longPress.suppressNextClickRef.current) return;
            if (showSource) {
              commitSourceMode();
            } else {
              setCollapsed((v) => !v);
            }
          }}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1.5 py-1 text-xs font-medium text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white transition-colors cursor-pointer select-none"
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${
              collapsed && !showSource ? '-rotate-90' : 'rotate-0'
            }`}
          />
          <span>{showSource ? 'Properties Source' : 'Properties'}</span>
          {!showSource && (
            <span className="text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] tabular-nums">
              · {properties.length}
            </span>
          )}
        </button>

        {isLiveMode && (
          <div className="flex items-center gap-0.5">
            {showSource ? (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={commitSourceMode}
                className="min-h-[30px] px-2.5 rounded-lg text-xs font-medium text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] transition-colors cursor-pointer"
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  data-properties-add-btn="true"
                  onClick={() => addProperty('text')}
                  className="min-h-[32px] px-2 rounded-lg text-xs font-medium text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.045] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.06] inline-flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => setAddMenuAnchor((prev) => (prev ? null : e.currentTarget))}
                  aria-label="Add property with type"
                  title="Pick property type to add"
                  className="min-w-[30px] min-h-[32px] rounded-lg flex items-center justify-center text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[#171717] sepia:hover:text-[#2C2218] dark:hover:text-white hover:bg-black/[0.045] sepia:hover:bg-[#E4DAC6]/70 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {showSource && isLiveMode ? (
        <div className="mt-2 rounded-xl bg-[#F2F2F0] sepia:bg-[#ECE4D3] dark:bg-[#16181D] border border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] overflow-hidden">
          <div className="px-3 pt-2 text-[11px] font-mono text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] select-none">
            ---
          </div>
          <textarea
            ref={sourceTextareaRef}
            rows={Math.max(3, sourceDraft.split('\n').length)}
            value={sourceDraft}
            onChange={(e) => setSourceDraft(e.target.value)}
            onBlur={commitSourceMode}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
                e.preventDefault();
                e.stopPropagation();
                commitSourceMode();
              }
            }}
            placeholder="status: active&#10;tags: [design, notes]"
            aria-label="Raw YAML properties source"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="w-full px-3 py-1 bg-transparent font-mono text-xs leading-relaxed text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] resize-y focus:outline-none"
          />
          <div className="px-3 pb-2 text-[11px] font-mono text-[#A3A3A3] sepia:text-[#8A7560] dark:text-[#71717A] select-none">
            ---
          </div>
        </div>
      ) : (
        !collapsed && (
          <div className="mt-1.5 space-y-1">
            {properties.length === 0 ? (
              <div className="py-2 text-xs text-[#737373] sepia:text-[#8A7763] dark:text-[#71717A]">
                No properties yet.{isLiveMode ? ' Click Add to insert a property.' : ''}
              </div>
            ) : (
              properties.map((prop, idx) => (
                <div
                  key={idx}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setContextMenuState({
                      kind: 'row',
                      index: idx,
                      position: { x: e.clientX, y: e.clientY },
                    });
                  }}
                  onTouchStart={(e) => longPress.onTouchStart(e, { kind: 'row', index: idx })}
                  onTouchMove={longPress.onTouchMove}
                  onTouchEnd={longPress.onTouchEnd}
                  onTouchCancel={longPress.onTouchCancel}
                  className="group flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3 py-1 rounded-lg px-1.5 -mx-1.5 hover:bg-black/[0.025] sepia:hover:bg-[#E4DAC6]/45 dark:hover:bg-white/[0.025] transition-colors"
                >
                  {/* Key + Type Icon */}
                  <div className="flex items-center gap-1.5 sm:w-[170px] shrink-0 min-w-0">
                    {isLiveMode ? (
                      <button
                        type="button"
                        onClick={(e) =>
                          setTypeMenuState((prev) =>
                            prev?.index === idx ? null : { index: idx, anchorEl: e.currentTarget }
                          )
                        }
                        aria-label={`Change type for ${prop.key} (${prop.type})`}
                        title={`Type: ${prop.type} (click to change)`}
                        className="min-w-[30px] min-h-[30px] flex items-center justify-center rounded-md text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:text-[var(--folio-accent-fg)] hover:bg-[var(--folio-accent-soft)] transition-colors cursor-pointer shrink-0"
                      >
                        {renderPropertyTypeIcon(prop.type, 'w-3.5 h-3.5')}
                      </button>
                    ) : (
                      <span
                        className="w-[30px] h-[30px] flex items-center justify-center text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] shrink-0"
                        aria-hidden="true"
                      >
                        {renderPropertyTypeIcon(prop.type, 'w-3.5 h-3.5')}
                      </span>
                    )}

                    {isLiveMode ? (
                      <input
                        ref={(el) => {
                          keyInputRefs.current[idx] = el;
                        }}
                        type="text"
                        value={prop.key}
                        onChange={(e) => updatePropertyAt(idx, { key: e.target.value })}
                        placeholder="property"
                        aria-label="Property name"
                        className="flex-1 min-w-0 bg-transparent text-[13px] font-medium text-[#525252] sepia:text-[#4E3F30] dark:text-[#A1A1AA] focus:text-[#171717] sepia:focus:text-[#2C2218] dark:focus:text-white focus:outline-none truncate"
                      />
                    ) : (
                      <span className="text-[13px] font-medium text-[#525252] sepia:text-[#4E3F30] dark:text-[#A1A1AA] truncate">
                        {prop.key}
                      </span>
                    )}
                  </div>

                  {/* Value Editor / Display */}
                  <div className="flex-1 min-w-0 pl-[36px] sm:pl-0 flex items-center gap-2">
                    {prop.type === 'checkbox' && (
                      <button
                        type="button"
                        disabled={!isLiveMode}
                        onClick={() => updatePropertyAt(idx, { value: !Boolean(prop.value) })}
                        aria-label={`Toggle ${prop.key}`}
                        className={`inline-flex items-center gap-2 min-h-[32px] text-[13px] ${
                          isLiveMode ? 'cursor-pointer' : 'cursor-default'
                        }`}
                      >
                        <span
                          className={`w-[17px] h-[17px] rounded-[5px] border flex items-center justify-center transition-colors ${
                            Boolean(prop.value)
                              ? 'bg-[var(--folio-accent)] border-[var(--folio-accent)] text-white'
                              : 'border-[#A3A3A3] sepia:border-[#9E8B74] dark:border-[#52525B] bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D]'
                          }`}
                        >
                          {Boolean(prop.value) && <Check className="w-3 h-3 stroke-[2.75]" />}
                        </span>
                        <span className="text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA]">
                          {Boolean(prop.value) ? 'Yes' : 'No'}
                        </span>
                      </button>
                    )}

                    {prop.type === 'date' &&
                      (isLiveMode ? (
                        <input
                          type="date"
                          value={typeof prop.value === 'string' ? prop.value : ''}
                          onChange={(e) => updatePropertyAt(idx, { value: e.target.value })}
                          aria-label={`${prop.key} date`}
                          className="bg-transparent text-[13px] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] focus:outline-none min-h-[32px]"
                        />
                      ) : (
                        <span className="text-[13px] tabular-nums text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                          {String(prop.value || '—')}
                        </span>
                      ))}

                    {prop.type === 'number' &&
                      (isLiveMode ? (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={typeof prop.value === 'string' ? prop.value : String(prop.value ?? '')}
                          onChange={(e) =>
                            updatePropertyAt(idx, { value: e.target.value.replace(/[^0-9.-]/g, '') })
                          }
                          placeholder="0"
                          aria-label={`${prop.key} value`}
                          className="w-full bg-transparent text-[13px] tabular-nums text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] focus:outline-none min-h-[32px]"
                        />
                      ) : (
                        <span className="text-[13px] tabular-nums text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]">
                          {String(prop.value || '—')}
                        </span>
                      ))}

                    {prop.type === 'list' && (
                      <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                        {(Array.isArray(prop.value) ? prop.value : []).map((item, itemIdx) => (
                          <span
                            key={`${item}-${itemIdx}`}
                            className="inline-flex items-center gap-1 rounded-md bg-black/[0.045] sepia:bg-[#E4DAC6] dark:bg-white/[0.07] px-2 py-0.5 text-xs text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7]"
                          >
                            {item.startsWith('[[') && item.endsWith(']]') ? (
                              <button
                                type="button"
                                onClick={() => onWikiLinkClick(item.slice(2, -2).trim())}
                                className="text-[var(--folio-accent-fg)] underline decoration-current/40 underline-offset-2 cursor-pointer"
                              >
                                {item.slice(2, -2)}
                              </button>
                            ) : (
                              <span>{item}</span>
                            )}
                            {isLiveMode && (
                              <button
                                type="button"
                                aria-label={`Remove ${item}`}
                                onClick={() => {
                                  const current = Array.isArray(prop.value) ? prop.value : [];
                                  updatePropertyAt(idx, {
                                    value: current.filter((_, i) => i !== itemIdx),
                                  });
                                }}
                                className="text-[#737373] hover:text-[#171717] dark:text-[#A1A1AA] dark:hover:text-white cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </span>
                        ))}
                        {isLiveMode && (
                          <input
                            type="text"
                            value={listDrafts[idx] || ''}
                            onChange={(e) =>
                              setListDrafts((prev) => ({ ...prev, [idx]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              const draft = (listDrafts[idx] || '').trim();
                              if ((e.key === 'Enter' || e.key === ',') && draft) {
                                e.preventDefault();
                                const current = Array.isArray(prop.value) ? prop.value : [];
                                updatePropertyAt(idx, { value: [...current, draft] });
                                setListDrafts((prev) => ({ ...prev, [idx]: '' }));
                              } else if (e.key === 'Backspace' && !listDrafts[idx]) {
                                const current = Array.isArray(prop.value) ? prop.value : [];
                                if (current.length > 0) {
                                  updatePropertyAt(idx, { value: current.slice(0, -1) });
                                }
                              }
                            }}
                            onBlur={() => {
                              const draft = (listDrafts[idx] || '').trim();
                              if (draft) {
                                const current = Array.isArray(prop.value) ? prop.value : [];
                                updatePropertyAt(idx, { value: [...current, draft] });
                                setListDrafts((prev) => ({ ...prev, [idx]: '' }));
                              }
                            }}
                            placeholder="Add item…"
                            aria-label={`Add item to ${prop.key}`}
                            className="min-w-[84px] flex-1 bg-transparent text-[13px] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] focus:outline-none min-h-[28px]"
                          />
                        )}
                        {!isLiveMode && (!Array.isArray(prop.value) || prop.value.length === 0) && (
                          <span className="text-[13px] text-[#A3A3A3] dark:text-[#52525B]">—</span>
                        )}
                      </div>
                    )}

                    {prop.type === 'tags' && (() => {
                      const tagItems = Array.isArray(prop.value) ? prop.value : [];
                      const suggestions = isLiveMode
                        ? getTagSuggestionsForRow(idx, tagItems)
                        : [];
                      const isDropdownOpen =
                        isLiveMode && openTagSuggestIdx === idx && suggestions.length > 0;
                      const listboxId = `prop-tags-listbox-${docId}-${idx}`;
                      const activeOptionId =
                        isDropdownOpen &&
                        activeTagSuggestIdx >= 0 &&
                        activeTagSuggestIdx < suggestions.length
                          ? `${listboxId}-opt-${activeTagSuggestIdx}`
                          : undefined;

                      return (
                        <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1.5">
                          {tagItems.map((rawTag, itemIdx) => {
                            const displayLabel = rawTag.startsWith('#') ? rawTag : `#${rawTag}`;
                            return (
                              <span
                                key={`${rawTag}-${itemIdx}`}
                                data-tag-chip="true"
                                className="inline-flex items-center gap-1 rounded-md bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] px-2 py-0.5 text-xs font-medium"
                              >
                                <span>{displayLabel}</span>
                                {isLiveMode && (
                                  <button
                                    type="button"
                                    aria-label={`Remove tag ${rawTag}`}
                                    onClick={() => removeTagAt(idx, itemIdx)}
                                    className="opacity-70 hover:opacity-100 transition-opacity cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </span>
                            );
                          })}
                          {isLiveMode && (
                            <div className="relative flex-1 min-w-[96px]">
                              <input
                                ref={(el) => {
                                  tagInputRefs.current[idx] = el;
                                }}
                                type="text"
                                role="combobox"
                                aria-label={`Add tag to ${prop.key}`}
                                aria-expanded={isDropdownOpen}
                                aria-autocomplete="list"
                                aria-controls={isDropdownOpen ? listboxId : undefined}
                                aria-activedescendant={activeOptionId}
                                value={tagDrafts[idx] || ''}
                                onFocus={() => {
                                  setOpenTagSuggestIdx(idx);
                                  setActiveTagSuggestIdx(-1);
                                }}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val.includes(',')) {
                                    addTagsFromInput(idx, val);
                                  } else {
                                    setTagDrafts((prev) => ({ ...prev, [idx]: val }));
                                    setOpenTagSuggestIdx(idx);
                                    setActiveTagSuggestIdx(-1);
                                  }
                                }}
                                onKeyDown={(e) => {
                                  const draft = tagDrafts[idx] || '';
                                  if (e.key === 'ArrowDown') {
                                    if (suggestions.length > 0) {
                                      e.preventDefault();
                                      setOpenTagSuggestIdx(idx);
                                      setActiveTagSuggestIdx((prev) =>
                                        prev < suggestions.length - 1 ? prev + 1 : 0
                                      );
                                    }
                                    return;
                                  }
                                  if (e.key === 'ArrowUp') {
                                    if (isDropdownOpen && suggestions.length > 0) {
                                      e.preventDefault();
                                      setActiveTagSuggestIdx((prev) =>
                                        prev > 0 ? prev - 1 : suggestions.length - 1
                                      );
                                    }
                                    return;
                                  }
                                  if (e.key === 'Escape') {
                                    if (isDropdownOpen) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setOpenTagSuggestIdx(null);
                                      setActiveTagSuggestIdx(-1);
                                    }
                                    return;
                                  }
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    if (
                                      isDropdownOpen &&
                                      activeTagSuggestIdx >= 0 &&
                                      activeTagSuggestIdx < suggestions.length
                                    ) {
                                      addTagsFromInput(idx, suggestions[activeTagSuggestIdx]);
                                    } else if (draft.trim()) {
                                      addTagsFromInput(idx, draft);
                                    }
                                    return;
                                  }
                                  if (e.key === ',') {
                                    e.preventDefault();
                                    if (draft.trim()) {
                                      addTagsFromInput(idx, draft);
                                    }
                                    return;
                                  }
                                  if (e.key === 'Backspace' && !draft) {
                                    if (tagItems.length > 0) {
                                      removeTagAt(idx, tagItems.length - 1);
                                    }
                                  }
                                }}
                                onBlur={() => {
                                  const draft = tagDrafts[idx] || '';
                                  if (draft.trim()) {
                                    addTagsFromInput(idx, draft);
                                  }
                                  setOpenTagSuggestIdx((prev) => (prev === idx ? null : prev));
                                  setActiveTagSuggestIdx(-1);
                                }}
                                placeholder="Add tag…"
                                className="w-full bg-transparent text-[13px] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] focus:outline-none min-h-[28px]"
                              />
                              {isDropdownOpen && (
                                <div
                                  id={listboxId}
                                  role="listbox"
                                  aria-label="Tag suggestions"
                                  className="absolute left-0 top-full mt-1 z-30 min-w-[160px] max-w-[260px] max-h-48 overflow-y-auto rounded-lg border border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#262932] bg-white sepia:bg-[#FAF5EB] dark:bg-[#16181D] shadow-lg py-1"
                                >
                                  {suggestions.map((suggestion, sIdx) => {
                                    const isActive = sIdx === activeTagSuggestIdx;
                                    return (
                                      <button
                                        key={suggestion}
                                        id={`${listboxId}-opt-${sIdx}`}
                                        type="button"
                                        role="option"
                                        aria-selected={isActive}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onMouseEnter={() => setActiveTagSuggestIdx(sIdx)}
                                        onClick={() => addTagsFromInput(idx, suggestion)}
                                        className={`w-full text-left px-2.5 py-1.5 text-xs flex items-center gap-1.5 truncate cursor-pointer transition-colors ${
                                          isActive
                                            ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)] font-medium'
                                            : 'text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-black/[0.04] sepia:hover:bg-[#E4DAC6]/60 dark:hover:bg-white/[0.05]'
                                        }`}
                                      >
                                        <span>{`#${suggestion}`}</span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}
                          {!isLiveMode && tagItems.length === 0 && (
                            <span className="text-[13px] text-[#A3A3A3] dark:text-[#52525B]">—</span>
                          )}
                        </div>
                      );
                    })()}

                    {(prop.type === 'text' || prop.type === 'link') &&
                      (isLiveMode ? (
                        <div className="flex-1 min-w-0 flex items-center gap-2">
                          <input
                            type="text"
                            value={typeof prop.value === 'string' ? prop.value : String(prop.value ?? '')}
                            onChange={(e) => updatePropertyAt(idx, { value: e.target.value })}
                            placeholder={prop.type === 'link' ? 'https://… or [[Note]]' : 'Empty'}
                            aria-label={`${prop.key} value`}
                            className={`flex-1 min-w-0 bg-transparent text-[13px] focus:outline-none min-h-[32px] placeholder:text-[#A3A3A3] sepia:placeholder:text-[#9E8B74] dark:placeholder:text-[#52525B] ${
                              prop.type === 'link'
                                ? 'text-[var(--folio-accent-fg)]'
                                : 'text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC]'
                            }`}
                          />
                          {renderLinkOpenButton(String(prop.value || ''))}
                        </div>
                      ) : (
                        <div className="flex-1 min-w-0 flex items-center gap-2 text-[13px]">
                          {(() => {
                            const raw = String(prop.value || '').trim();
                            const wiki = raw.match(/^\[\[([^\]|]+)(?:\|[^\]]+)?\]\]$/);
                            if (wiki) {
                              const target = wiki[1].trim();
                              return (
                                <button
                                  type="button"
                                  onClick={() => onWikiLinkClick(target)}
                                  className="text-[var(--folio-accent-fg)] underline decoration-current/40 underline-offset-2 cursor-pointer truncate"
                                >
                                  {target}
                                </button>
                              );
                            }
                            const safeHref = sanitizeLinkHref(raw, { allowRelative: false });
                            if (safeHref) {
                              return (
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[var(--folio-accent-fg)] underline decoration-current/40 underline-offset-2 truncate"
                                >
                                  {raw}
                                </a>
                              );
                            }
                            return (
                              <span className="text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] break-words">
                                {raw || '—'}
                              </span>
                            );
                          })()}
                        </div>
                      ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )
      )}

      <ContextMenu
        isOpen={Boolean(typeMenuState)}
        anchorEl={typeMenuState?.anchorEl}
        placement="bottom-start"
        items={typeMenuItems}
        onClose={() => setTypeMenuState(null)}
        ariaLabel="Property type options"
      />

      <ContextMenu
        isOpen={Boolean(addMenuAnchor)}
        anchorEl={addMenuAnchor}
        placement="bottom-end"
        items={addTypeMenuItems}
        onClose={() => setAddMenuAnchor(null)}
        ariaLabel="Add property of type"
      />

      <ContextMenu
        isOpen={Boolean(contextMenuState)}
        position={contextMenuState?.position}
        items={contextMenuItems}
        onClose={() => setContextMenuState(null)}
        ariaLabel={
          contextMenuState?.kind === 'header' ? 'Properties options' : 'Property row options'
        }
      />
    </section>
  );
};
