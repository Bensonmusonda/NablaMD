import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  active?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  children?: ContextMenuItem[];
  onSelect?: () => void;
}

interface ContextMenuProps {
  isOpen: boolean;
  anchorEl?: HTMLElement | null;
  position?: { x: number; y: number } | null;
  placement?: 'bottom-start' | 'bottom-end' | 'top-start' | 'top-end';
  items: ContextMenuItem[];
  onClose: () => void;
  ariaLabel?: string;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  isOpen,
  anchorEl,
  position,
  placement = 'bottom-end',
  items,
  onClose,
  ariaLabel = 'Context menu',
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const [submenuPath, setSubmenuPath] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) {
      setSubmenuPath([]);
    }
  }, [isOpen, items]);

  const { currentItems, currentTitle } = useMemo(() => {
    let list = items;
    let title: string | null = null;
    for (const stepId of submenuPath) {
      const found = list.find((it) => it.id === stepId);
      if (found && found.children && found.children.length > 0) {
        title = found.label;
        list = found.children;
      } else {
        break;
      }
    }
    return { currentItems: list, currentTitle: title };
  }, [items, submenuPath]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setCoords(null);
      return;
    }

    const menuEl = menuRef.current;
    const menuWidth = menuEl?.offsetWidth || 204;
    const menuHeight = Math.min(
      menuEl?.offsetHeight || currentItems.length * 40 + 20,
      Math.min(window.innerHeight * 0.75, 420)
    );
    const pad = 8;

    let top = 0;
    let left = 0;

    if (position) {
      top = position.y;
      left = position.x;
    } else if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      if (placement.startsWith('top')) {
        top = rect.top - menuHeight - 6;
      } else {
        top = rect.bottom + 6;
      }
      if (placement.endsWith('end')) {
        left = rect.right - menuWidth;
      } else {
        left = rect.left;
      }
    }

    const maxLeft = Math.max(pad, window.innerWidth - menuWidth - pad);
    const maxTop = Math.max(pad, window.innerHeight - menuHeight - pad);
    left = Math.max(pad, Math.min(left, maxLeft));
    top = Math.max(pad, Math.min(top, maxTop));

    setCoords({ top, left });
  }, [isOpen, anchorEl, position, placement, currentItems.length, submenuPath.length]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current?.contains(target)) return;
      if (anchorEl && anchorEl.contains(target)) return;
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (submenuPath.length > 0) {
          setSubmenuPath((prev) => prev.slice(0, -1));
        } else {
          onClose();
        }
      }
    };

    const handleResize = () => {
      onClose();
    };

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [isOpen, anchorEl, onClose, submenuPath.length]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={currentTitle ? `${ariaLabel}: ${currentTitle}` : ariaLabel}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        position: 'fixed',
        top: coords ? `${coords.top}px` : '-9999px',
        left: coords ? `${coords.left}px` : '-9999px',
        visibility: coords ? 'visible' : 'hidden',
      }}
      className="z-[9999] min-w-[196px] max-w-[260px] max-h-[min(75vh,420px)] overflow-y-auto overscroll-contain rounded-xl bg-[#FFFFFF] sepia:bg-[#FAF5EB] dark:bg-[#1E2129] text-[#171717] sepia:text-[#2C2218] dark:text-[#EDEDEC] shadow-xl p-1.5"
    >
      {submenuPath.length > 0 && (
        <div className="mb-1 pb-1 border-b border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#2C303A]">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSubmenuPath((prev) => prev.slice(0, -1));
            }}
            className="w-full min-h-[36px] px-2 py-1 rounded-lg text-left text-xs font-semibold flex items-center gap-1.5 text-[#525252] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#262932] cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{currentTitle || 'Back'}</span>
          </button>
        </div>
      )}

      {currentItems.map((item) => {
        const hasChildren = Boolean(item.children && item.children.length > 0);
        return (
          <React.Fragment key={item.id}>
            {item.separatorBefore && (
              <div className="my-1 border-t border-[#E5E5E2] sepia:border-[#DDD2BE] dark:border-[#2C303A]" />
            )}
            <button
              type="button"
              role="menuitem"
              aria-haspopup={hasChildren ? 'menu' : undefined}
              disabled={item.disabled}
              onClick={(e) => {
                e.stopPropagation();
                if (item.disabled) return;
                if (hasChildren) {
                  setSubmenuPath((prev) => [...prev, item.id]);
                  return;
                }
                item.onSelect?.();
                onClose();
              }}
              className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-lg text-left text-xs font-medium flex items-center justify-between gap-3 transition-colors disabled:opacity-40 cursor-pointer ${
                item.destructive
                  ? 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 sepia:hover:bg-rose-950/10 dark:hover:bg-rose-950/50'
                  : item.active
                    ? 'bg-[var(--folio-accent-soft)] text-[var(--folio-accent-fg)]'
                    : 'text-[#262626] sepia:text-[#2C2218] dark:text-[#E4E4E7] hover:bg-[#F2F2F0] sepia:hover:bg-[#ECE4D3] dark:hover:bg-[#262932]'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {item.icon && <span className="shrink-0">{item.icon}</span>}
                <span className="truncate">{item.label}</span>
              </span>
              {hasChildren ? (
                <ChevronRight className="w-3.5 h-3.5 text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] shrink-0" />
              ) : item.shortcut ? (
                <span className="font-mono text-[10px] text-[#737373] sepia:text-[#6E5D4B] dark:text-[#A1A1AA] shrink-0">
                  {item.shortcut}
                </span>
              ) : null}
            </button>
          </React.Fragment>
        );
      })}
    </div>,
    document.body
  );
};
