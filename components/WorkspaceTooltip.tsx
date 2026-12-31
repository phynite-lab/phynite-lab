'use client';

import { useEffect, useRef } from 'react';
import './workspace-tooltip.css';

const selector = '[data-hint], [title], button[aria-label], a[aria-label], [role="button"][aria-label]';

/** One delegated tooltip covers portals, editors, dialogs and dynamically added controls. */
export function WorkspaceTooltip() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tip = ref.current!;
    let anchor: HTMLElement | undefined;
    let previousTitle: string | null = null;
    let timer: number | undefined;
    let leaveTimer: number | undefined;
    let y = 0;
    const observer = new MutationObserver(() => hide());
    const resize = new ResizeObserver(() => {
      if (anchor && !anchor.getClientRects().length) hide();
    });

    function hide() {
      clearTimeout(timer);
      clearTimeout(leaveTimer);
      observer.disconnect();
      resize.disconnect();
      if (!anchor) return;
      if (previousTitle && anchor.getAttribute('title') === '') anchor.title = previousTitle;
      const ids = anchor.getAttribute('aria-describedby')?.split(/\s+/).filter(id => id !== tip.id);
      if (ids?.length) anchor.setAttribute('aria-describedby', ids.join(' '));
      else anchor.removeAttribute('aria-describedby');
      anchor = undefined;
      tip.hidePopover?.();
      tip.hidden = true;
    }

    function show(element: HTMLElement, label: string) {
      if (!element.isConnected || !element.getClientRects().length) return hide();
      const bounds = element.getBoundingClientRect();
      const side = element.dataset.hintSide === 'right';
      const lines = [label, element.dataset.hintAction].filter(Boolean);
      const shortcut = element.dataset.hintKey || element.getAttribute('aria-keyshortcuts');
      tip.replaceChildren();
      for (const line of lines) {
        const row = document.createElement('div');
        row.textContent = line!;
        tip.appendChild(row);
      }
      if (shortcut) {
        const key = document.createElement('kbd');
        key.textContent = shortcut;
        tip.lastElementChild?.appendChild(key);
      }
      tip.hidden = false;
      tip.showPopover?.();
      const { offsetWidth: w, offsetHeight: h } = tip;
      const gutter = 8;
      let left = side ? bounds.right + gutter : bounds.left + (bounds.width - w) / 2;
      let top = side ? y - h / 2 : bounds.bottom + 6;
      if (side && left + w + gutter > innerWidth) left = bounds.left - w - gutter;
      if (!side && top + h + gutter > innerHeight) top = bounds.top - h - 6;
      tip.style.left = Math.round(Math.max(gutter, Math.min(innerWidth - w - gutter, left))) + 'px';
      tip.style.top = Math.round(Math.max(gutter, Math.min(innerHeight - h - gutter, top))) + 'px';
      if (label !== element.getAttribute('aria-label') || shortcut || lines.length > 1) {
        element.setAttribute('aria-describedby', [element.getAttribute('aria-describedby'), tip.id].filter(Boolean).join(' '));
      }
      resize.observe(element);
    }

    function enter(event: PointerEvent | FocusEvent) {
      if (!(event.target instanceof Element)) return;
      if (event instanceof PointerEvent && (event.pointerType === 'touch' || event.buttons)) return;
      if (event.type === 'focusin' && !event.target.matches(':focus-visible')) return;
      const element = event.target.closest(selector);
      if (!element && !tip.contains(event.target)) return;
      clearTimeout(leaveTimer);
      if (tip.contains(event.target)) return;
      if (anchor && anchor === element) return;
      hide();
      if (!(element instanceof HTMLElement) || element.closest('[inert]')) return;
      const label = element.dataset.hint || element.title ||
        (!element.textContent?.trim() && element.getAttribute('aria-label'));
      if (!label) return;
      anchor = element;
      previousTitle = element.getAttribute('title');
      // Suppress the browser bubble only while this control owns the hint.
      if (previousTitle) element.title = '';
      observer.observe(element, { attributes: true, attributeFilter: ['title', 'data-hint', 'data-hint-action', 'aria-label'] });
      const rect = element.getBoundingClientRect();
      y = event instanceof PointerEvent && element.getAttribute('role') === 'separator'
        ? event.clientY : rect.top + rect.height / 2;
      timer = window.setTimeout(() => show(element, label), event.type === 'focusin' ? 0 : 260);
    }
    function leave(event: PointerEvent | FocusEvent) {
      if (!anchor) return;
      if (!(event.target instanceof Node) || !(anchor.contains(event.target) || tip.contains(event.target))) return;
      clearTimeout(leaveTimer);
      const next = event.relatedTarget;
      if (next instanceof Node && (anchor.contains(next) || tip.contains(next))) return;
      if (tip.hidden || event.type === 'focusout') hide();
      else leaveTimer = window.setTimeout(hide, 100);
    }
    function key(event: KeyboardEvent) {
      if (anchor && event.key === 'Escape' && !tip.hidden) {
        event.preventDefault();
        event.stopPropagation();
      }
      hide();
    }
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    document.addEventListener('pointerover', enter, options);
    document.addEventListener('focusin', enter, options);
    document.addEventListener('pointerout', leave, options);
    document.addEventListener('focusout', leave, options);
    document.addEventListener('keydown', key, options);
    for (const event of ['scroll', 'pointerdown', 'pointercancel', 'resize']) window.addEventListener(event, hide, options);
    window.addEventListener('blur', hide, { signal: controller.signal });
    return () => { controller.abort(); hide(); };
  }, []);
  return <div ref={ref} id="workspace-hint" role="tooltip" popover="manual" hidden />;
}
