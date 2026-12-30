'use client';

import { useId, useRef } from 'react';
import { useReactFlow, useStore } from '@xyflow/react';
import { Cable, ChevronDown, Hand, MoreHorizontal, MousePointer2, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { arrowColors, canvasOptions, defaultCanvasView, type CanvasDirection, type CanvasView } from '@/lib/workflow-canvas-view';

export type CanvasTool = 'select' | 'pan' | 'connect';

export function ArrowPalette({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  const { t } = useLocale();
  return <div className="canvas-palette" role="group" aria-label={t('Arrow color', 'Warna panah')}>
    {arrowColors.map(color => <button key={color} type="button" aria-pressed={value === color} aria-label={color} title={color} data-color={color} onClick={() => onChange(color)} />)}
    <button type="button" title={t('Reset', 'Atur ulang')} aria-label={t('Reset', 'Atur ulang')} onClick={() => onChange('')}><RotateCcw size={12} /></button>
  </div>;
}

export function CanvasAppearance({ view, onChange, onArrange, disabled }: {
  view: CanvasView; onChange: (change: Partial<CanvasView>) => void; onArrange: (direction: CanvasDirection) => void; disabled: boolean;
}) {
  const { t } = useLocale(), panel = useId();
  const labels = {
    direction: t('Direction', 'Arah'), corners: t('Node corners', 'Sudut node'), surface: t('Node style', 'Gaya node'),
    path: t('Connector path', 'Jalur konektor'), stroke: t('Stroke', 'Garis'), color: t('Connection color', 'Warna koneksi'),
  };
  const names = {
    horizontal: 'Horizontal', vertical: t('Vertical', 'Vertikal'), timeline: t('Timeline', 'Urutan'),
    square: t('Square', 'Siku'), soft: t('Soft', 'Halus'), round: t('Round', 'Bulat'),
    filled: t('Filled', 'Isi'), outline: t('Outline', 'Bingkai'), compact: t('Compact', 'Ringkas'),
    elbow: t('Elbow', 'Siku'), straight: t('Straight', 'Lurus'), curve: t('Curve', 'Lengkung'),
    fine: t('Fine', 'Tipis'), bold: t('Bold', 'Tebal'), dashed: t('Dashed', 'Putus-putus'),
    output: t('From output', 'Dari keluaran'), neutral: t('Neutral', 'Netral'),
  };
  return <>
    <button type="button" className="v6-button" popoverTarget={panel} data-canvas-view><SlidersHorizontal size={14} />{t('View', 'Tampilan')}</button>
    <div popover="auto" role="dialog" id={panel} aria-label={t('Canvas appearance', 'Tampilan kanvas')} className="canvas-popover canvas-appearance">
      <header>{t('Canvas appearance', 'Tampilan kanvas')}<button popoverTarget={panel} popoverTargetAction="hide" aria-label={t('Close', 'Tutup')}><X size={14} /></button></header>
      {(Object.keys(canvasOptions) as (keyof typeof canvasOptions)[]).map(field => <fieldset key={field}>
        <legend>{labels[field]}</legend><div>
          {canvasOptions[field].map(value => <button type="button" className="v6-button" key={value} disabled={field === 'direction' && disabled}
            aria-pressed={value === view[field]} onClick={() => field === 'direction' ? onArrange(value as CanvasDirection) : onChange({ [field]: value })}>
            {names[value]}
          </button>)}
        </div>
      </fieldset>)}
      <footer>
        <button className="v6-button" type="button" onClick={() => onChange({ ...defaultCanvasView, direction: view.direction })}><RotateCcw size={14} />{t('Reset styles', 'Atur ulang gaya')}</button>
      </footer>
    </div>
  </>;
}

export function CanvasTools({ tool, choose, fit, selected, shortcuts, undo, redo, arrange, runs, transfer }: {
  tool: CanvasTool; choose: (mode: CanvasTool) => void; fit: (selected: boolean) => void; selected: boolean;
  shortcuts: () => void; undo?: () => void; redo?: () => void; arrange?: () => void; runs: () => void; transfer: React.ReactNode;
}) {
  const { t } = useLocale(), toolsId = useId(), zoomId = useId();
  const flow = useReactFlow();
  const zoom = useStore(s => Math.round(s.transform[2] * 100));
  const menu = useRef<HTMLDivElement>(null);
  const modes = [
    { mode: 'select', Icon: MousePointer2, title: t('Select', 'Pilih') },
    { mode: 'pan', Icon: Hand, title: t('Pan', 'Geser') },
    { mode: 'connect', Icon: Cable, title: t('Connect', 'Hubungkan') },
  ] as const;
  return <div className="canvas-dock">
    <div role="group" aria-label={t('Canvas tools', 'Alat kanvas')}>
      {modes.map(({ mode, Icon, title }) => <button key={mode} type="button" className="v6-button" aria-pressed={tool === mode} onClick={() => choose(mode)}><Icon size={14} />{title}</button>)}
      <button className="v6-button canvas-icon" type="button" aria-label={t('More tools', 'Alat lain')} popoverTarget={toolsId}><MoreHorizontal size={14} /></button>
    </div>
    <div className="canvas-popover canvas-tools" popover="auto" id={toolsId} ref={menu}>
      <button disabled={!undo} onClick={undo}>{t('Undo', 'Urungkan')}<kbd>⌘ Z</kbd></button>
      <button disabled={!redo} onClick={redo}>{t('Redo', 'Ulangi')}<kbd>⇧ ⌘ Z</kbd></button>
      <button disabled={!arrange} onClick={() => { menu.current?.hidePopover(); arrange?.(); }}>{t('Arrange selected', 'Tata pilihan')}</button>
      <button onClick={() => { menu.current?.hidePopover(); runs(); }}>{t('Run history', 'Riwayat eksekusi')}</button>
      <button onClick={() => { menu.current?.hidePopover(); shortcuts(); }}>{t('Keyboard shortcuts', 'Pintasan keyboard')}<kbd>?</kbd></button>
      {transfer}
    </div>
    <button type="button" className="v6-button" popoverTarget={zoomId} aria-label={t('Zoom options', 'Pengaturan zoom')}>{zoom}% <ChevronDown size={12} /></button>
    <div className="canvas-popover canvas-zoom" popover="auto" id={zoomId}>
      <button onClick={() => void flow.zoomIn()}>{t('Zoom in', 'Perbesar')}</button>
      <button onClick={() => void flow.zoomOut()}>{t('Zoom out', 'Perkecil')}</button>
      <button onClick={() => void flow.zoomTo(1)}>100%</button>
      <button onClick={() => fit(false)}>{t('Fit workflow', 'Pas ke kanvas')}<kbd>0</kbd></button>
      <button disabled={!selected} onClick={() => fit(true)}>{t('Fit selection', 'Pas ke pilihan')}<kbd>⇧ 0</kbd></button>
    </div>
  </div>;
}
