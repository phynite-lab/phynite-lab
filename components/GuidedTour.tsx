'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Pause } from 'lucide-react';
import './guided-tour.css';

type Step = { target: string; title: string; copy: string };
const visited = new Map<string, string>();

function saved(key: string) {
  try { return localStorage.getItem(key) ?? visited.get(key); }
  catch { return visited.get(key); }
}

export function useGuidedTour(key: string, eligible: boolean, setup = false) {
  const [index, setIndex] = useState<number | null>(null);
  const [paused, pause] = useState(false);
  useEffect(() => {
    if (!eligible || saved(key)) return;
    let active = true;
    queueMicrotask(() => { if (active) setIndex(setup ? -1 : 0); });
    return () => { active = false; };
  }, [eligible, key, setup]);

  function remember(value: string) {
    visited.set(key, value);
    try { localStorage.setItem(key, value); } catch { /* In-memory fallback. */ }
  }
  function close() { pause(false); setIndex(null); }
  function start() {
    const last = saved(key);
    const resume = last?.startsWith('paused:') ? Number(last.slice(7)) : 0;
    setIndex(Number.isSafeInteger(resume) && resume >= 0 && resume < 5 ? resume : 0);
    pause(false);
  }
  return {
    index, paused, start, close, move: setIndex, resume: () => pause(false),
    stop() { remember('done'); close(); },
    pause() { remember('paused:' + index); pause(true); },
  };
}

type Tour = ReturnType<typeof useGuidedTour>;
export function GuidedTour({ steps, tour, localize }: {
  steps: Step[]; tour: Tour; localize?: (en: string, id: string) => string;
}) {
  const t = localize ?? ((en: string) => en);
  const stage = useRef<HTMLDialogElement>(null);
  const focus = useRef<HTMLButtonElement>(null);
  const pointer = useRef<HTMLSpanElement>(null);
  const note = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const { paused, index } = tour;
  const current = index == null ? undefined : steps[index];
  const selector = current?.target;
  useLayoutEffect(() => {
    if (!selector) return;
    const dialog = stage.current!, mark = focus.current!, card = note.current!;
    dialog.showModal();
    title.current?.focus({ preventScroll: true });
    const pad = 12;
    let target: HTMLElement | undefined;
    let frame = 0;
    let movingUntil = 0;
    const observer = new ResizeObserver(() => schedule());
    function position() {
      const w = dialog.clientWidth, h = dialog.clientHeight;
      const candidates = selector!.split(',').flatMap(query => [...document.querySelectorAll<HTMLElement>(query)]);
      const node = candidates.find(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
      if (node !== target) {
        if (target) observer.unobserve(target);
        target = node;
        if (target) {
          observer.observe(target);
          target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
      }
      const bounds = target?.getBoundingClientRect();
      const onScreen = bounds && bounds.right > 0 && bounds.bottom > 0 && bounds.left < w && bounds.top < h;
      const x = Math.max(1, (bounds?.left ?? 0) - 3);
      const y = Math.max(1, (bounds?.top ?? 0) - 3);
      const right = Math.min(w - 1, (bounds?.right ?? w) + 3);
      const bottom = Math.min(h - 1, (bounds?.bottom ?? h) + 3);
      mark.hidden = !onScreen;
      dialog.dataset.dim = String(!onScreen);
      if (onScreen) Object.assign(mark.style, { left: x + 'px', top: y + 'px', width: right - x + 'px', height: bottom - y + 'px' });
      const width = card.offsetWidth;
      const desired = Math.min(card.scrollHeight, h - 2 * pad);
      const below = h - bottom - 2 * pad, above = y - 2 * pad;
      let left = Math.min(Math.max(pad, x + 8), w - width - pad);
      let top = bottom + pad;
      let limit = h - 2 * pad;
      if (!onScreen) { left = (w - width) / 2; top = (h - desired) / 2; }
      else if (below >= desired) { /* Place below the target first. */ }
      else if (above >= desired) top = y - desired - pad;
      else if (right + width + 2 * pad <= w || x >= width + 2 * pad) {
        left = right + width + 2 * pad <= w ? right + pad : x - width - pad;
        top = Math.max(pad, Math.min(y, h - desired - pad));
      } else {
        limit = Math.max(60, below, above);
        top = above > below ? pad : bottom + pad;
      }
      Object.assign(card.style, { left: left + 'px', top: top + 'px', maxHeight: limit + 'px' });
      // The caret follows the control even when the note is clamped to a
      // viewport edge, wrapped by localization, or placed to the side.
      const cue = pointer.current!;
      cue.hidden = !onScreen;
      if (onScreen) {
        const side = top >= bottom || top + card.offsetHeight <= y ? 'vertical' : 'horizontal';
        const center = (a: number, b: number, start: number, size: number) =>
          Math.max(start + 18, Math.min((a + b) / 2, start + size - 18));
        const px = side === 'vertical' ? center(x, right, left, width) : left >= right ? left : left + width;
        const py = side === 'horizontal' ? center(y, bottom, top, card.offsetHeight) : top >= bottom ? top : top + card.offsetHeight;
        cue.style.left = px + 'px';
        cue.style.top = py + 'px';
      }
      if (performance.now() < movingUntil) frame = requestAnimationFrame(position);
    }
    function schedule() {
      movingUntil = performance.now() + 260;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    }
    observer.observe(card);
    observer.observe(dialog);
    const changes = new MutationObserver(schedule);
    changes.observe(dialog.parentElement!, { childList: true, subtree: true });
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    movingUntil = performance.now() + 260;
    position();
    return () => {
      movingUntil = 0;
      observer.disconnect();
      changes.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      dialog.close();
    };
  }, [selector, paused]);

  if (!current || index == null) return null;
  const last = index + 1 === steps.length;
  const next = () => last ? tour.stop() : tour.move(index + 1);
  const back = () => tour.move(Math.max(0, index - 1));
  const suspend = () => paused ? tour.close() : tour.pause();
  return <dialog ref={stage} className="pl-tour" aria-labelledby="pl-tour-title" aria-describedby="pl-tour-copy"
    onCancel={event => { event.preventDefault(); suspend(); }}
    onClick={event => { if (event.target === stage.current) suspend(); }}
    onKeyDown={event => {
      if (paused || event.altKey || event.metaKey || event.ctrlKey || event.repeat) return;
      if (event.key === 'ArrowRight') { event.preventDefault(); next(); }
      if (event.key === 'ArrowLeft') { event.preventDefault(); back(); }
    }}>
    <button type="button" className="pl-spot" ref={focus} onClick={paused ? tour.resume : next}
      aria-label={paused ? t('Continue from this control', 'Lanjutkan dari kontrol ini')
        : last ? t('Complete this step', 'Selesaikan langkah ini') : t('Show next control', 'Tunjukkan kontrol berikutnya')} />
    <span ref={pointer} className="pl-cue" aria-hidden="true" />
    <section className="pl-note" ref={note} key={paused ? 'pause' : index}>
      <div className="pl-progress">
        <span>{t('Quick tour', 'Tur singkat')}　/　{index + 1} {t('of', 'dari')} {steps.length}</span>
        <span aria-hidden="true">{steps.map((step, i) => <i key={step.title} data-lit={i <= index} />)}</span>
      </div>
      <h2 id="pl-tour-title" ref={title} tabIndex={-1}>{paused ? t('Continue your tour?', 'Lanjutkan tur?') : current.title}</h2>
      <p id="pl-tour-copy">{paused
        ? t('Pick up where you stopped or return later using Replay product tour.', 'Lanjutkan dari langkah ini atau kembali nanti lewat Ulangi tur aplikasi.')
        : current.copy}</p>
      <footer>
        <button type="button" onClick={tour.stop}>{t('Skip tour', 'Lewati tur')}</button>
        {paused ? <button type="button" onClick={tour.close}>{t('Later', 'Nanti')}</button>
          : <button className="pl-pause" type="button" aria-label={t('Pause tour', 'Jeda tur')} title={t('Pause tour', 'Jeda tur')} onClick={tour.pause}><Pause size={13} /></button>}
        <span />
        {!paused && index > 0 && <button type="button" onClick={back}>{t('Back', 'Kembali')}</button>}
        <button type="button" onClick={paused ? tour.resume : next}>
          <ArrowRight size={14} />{paused ? t('Resume tour', 'Lanjutkan tur') : last ? t('Finish', 'Selesai') : t('Next', 'Lanjut')}
        </button>
      </footer>
    </section>
  </dialog>;
}
