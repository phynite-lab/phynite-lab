'use client';

import { Ellipsis, Download, FileUp, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { useLocale } from '@/app/locale-provider';
import { toolManifestLimit, validateToolManifest, type CurrentToolManifest, type ToolManifest } from '@/lib/tools-sdk';
import { latestToolVersions, localToolLimit, toolKey, type LocalTool } from '@/lib/tools-sdk-registry';
import { downloadToolJson, readToolFile, useLocalTools, type ToolLibrary } from './use-local-tools';
import { compatibleVersion, sourceHash } from '@/lib/tool-node';
import { ToolLogo } from './ToolFields';
import { LocalToolRunner } from './LocalToolRunner';
import './local-tools.css';

function useStorageError() {
  const { t } = useLocale();
  return t('Could not update the local tools. Check browser storage and reload.',
    'Gagal memperbarui alat lokal. Periksa penyimpanan browser dan muat ulang.');
}

function ToolInstall({ library, manifest, source, onInstall }: {
  library: ToolLibrary; manifest: CurrentToolManifest; source: string; onInstall?: () => void;
}) {
  const { t } = useLocale();
  const [failed, setFailed] = useState(false);
  const error = useStorageError();
  const existing = library.tools?.find(item => toolKey(item.manifest) === toolKey(manifest));
  if (!compatibleVersion(manifest)) return <span role="alert">{t('Update Phynite Lab before installing.', 'Perbarui Phynite Lab sebelum memasang.')}</span>;
  if (!library.tools) return <p role="alert">{error}</p>;
  if (existing) {
    if (existing.source !== source) return <p role="alert">{t('This version is already installed from a different file. Choose a newer version.',
      'Versi ini sudah terpasang dari berkas lain. Pilih versi yang lebih baru.')}</p>;
    return <span role="status">{existing.enabled ? t('Installed and enabled', 'Terpasang dan aktif') : t('Installed and disabled', 'Terpasang dan nonaktif')}</span>;
  }
  if (library.tools.length >= localToolLimit) return <p role="alert">{t('Uninstall a tool first. The limit is 64.', 'Copot satu alat dahulu. Batasnya 64.')}</p>;
  return <>
    <button type="button" className="v6-button" onClick={() => {
      try { library.change({ action: 'install', source }); setFailed(false); onInstall?.(); }
      catch { setFailed(true); }
    }}><Plus />{t('Install and enable', 'Pasang dan aktifkan')}</button>
    {failed && <p role="alert">{error}</p>}
  </>;
}

function ToolIdentity({ manifest }: { manifest: ToolManifest }) {
  return <div className="lt-title">
    <strong><ToolLogo manifest={manifest} />{manifest.name}</strong>
    <small>{toolKey(manifest)} · <span>{manifest.inputs[0].unit} → {manifest.outputs[0].unit}</span></small>
  </div>;
}

function InstalledTool({ item, library, current }: { item: LocalTool; library: ToolLibrary; current: boolean }) {
  const { t } = useLocale();
  const error = useStorageError();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [failed, setFailed] = useState(false);
  const { manifest, enabled, source } = item;
  function change(action: 'enable' | 'disable' | 'uninstall') {
    try { library.change({ action, source }); setFailed(false); setOpen(false); setConfirm(false); }
    catch { setFailed(true); }
  }
  return <article className="lt-entry">
    <div className="lt-line">
      <ToolIdentity manifest={manifest} />
      {!compatibleVersion(manifest) && <small>{t('Update Phynite Lab to use this version.', 'Perbarui Phynite Lab untuk versi ini.')}</small>}
      {current && <button type="button" className="v6-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('Close', 'Tutup') : t('Use tool', 'Gunakan alat')}</button>}
      <button type="button" className="v6-button" onClick={() => change(enabled ? 'disable' : 'enable')}>
        {enabled ? t('Disable', 'Nonaktifkan') : t('Enable', 'Aktifkan')}</button>
      <button type="button" className="v6-button" onClick={() => downloadToolJson(source, toolKey(manifest))}><Download />JSON</button>
      <button type="button" className="v6-button" aria-label={t('Uninstall ', 'Copot ') + toolKey(manifest)}
        aria-expanded={confirm} onClick={() => setConfirm(!confirm)}><Trash2 /></button>
    </div>
    {confirm && <div className="lt-line">
      <span>{t('Uninstall ', 'Copot ')}{toolKey(manifest)}?</span>
      {manifest.schema === 'phynite-tool-v1' && <p>{t(
        'This version cannot be imported again. Saved nodes that use it will stop running.',
        'Versi ini tidak bisa diimpor kembali. Node tersimpan yang memakai versi ini tidak bisa dijalankan lagi.',
      )}</p>}
      <button type="button" className="v6-button" onClick={() => setConfirm(false)}>{t('Cancel', 'Batal')}</button>
      <button type="button" className="v6-button" data-danger onClick={() => change('uninstall')}>{t('Uninstall', 'Copot')}</button>
    </div>}
    {failed && <p role="alert">{error}</p>}
    {open && current && <LocalToolRunner source={source} manifest={manifest} tools={library.tools ?? []} />}
  </article>;
}

function ToolList({ library }: { library: ToolLibrary }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const { t } = useLocale();
  const file = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState('');
  const [problem, setProblem] = useState('');
  const [loading, setLoading] = useState(false);
  const check = validateToolManifest(pending);
  const error = useStorageError();
  async function load(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected) return;
    setLoading(true);
    setProblem('');
    setPending('');
    try {
      const source = await readToolFile(selected, toolManifestLimit);
      const result = validateToolManifest(source);
      if (result.ok) setPending(source);
      else setProblem(result.issue === 'schema'
        ? t('Choose a v2 tool file.', 'Pilih berkas alat v2.')
        : t('Invalid tool file. Check ', 'Berkas alat tidak valid. Periksa ') + result.issue + '.');
    } catch { setProblem(t('Open a UTF-8 JSON file up to 16 KiB.', 'Buka JSON UTF-8 hingga 16 KiB.')); }
    finally { setLoading(false); }
  }
  const matches = library.tools?.filter(({ manifest }) => {
    const terms = [manifest.name, toolKey(manifest), manifest.capability, manifest.inputs[0].unit, manifest.outputs[0].unit].join(' ').toLocaleLowerCase();
    return query.toLocaleLowerCase().trim().split(/\s+/).every(word => terms.includes(word));
  });
  const latest = new Set(latestToolVersions(library.tools ?? [], 'manage'));
  const current = matches?.filter(item => latest.has(item));
  const previous = matches?.filter(item => !latest.has(item));
  return <div className="lt-options">
    <button className="rm-icon" type="button" popoverTarget={id} aria-label={t('Installed tool options', 'Opsi alat terpasang')}
      onClick={event => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (popup.current) {
          popup.current.style.top = (rect.bottom + 5) + 'px';
          popup.current.style.right = Math.max(10, window.innerWidth - rect.right) + 'px';
        }
      }}><Ellipsis size={16} /></button>
    <div className="lt-popup" ref={popup} id={id} popover="auto">
      <button type="button" disabled={!library.tools} onClick={() => {
        popup.current?.hidePopover(); dialog.current?.showModal(); file.current?.click();
      }}><FileUp size={14} />{t('Import JSON', 'Impor JSON')}</button>
      <button type="button" onClick={() => { popup.current?.hidePopover(); dialog.current?.showModal(); }}>
        <SlidersHorizontal size={14} />{t('Manage imported tools', 'Kelola alat impor')}</button>
    </div>
    <dialog className="lt-list" aria-labelledby={id + '-title'} ref={dialog} onClose={() => { setPending(''); setProblem(''); setQuery(''); }}>
      <div className="lt-line">
        <h2 id={id + '-title'}>{t('Imported tools', 'Alat impor')}</h2>
        <input type="file" accept="application/json,.json" hidden ref={file} onChange={load} />
        <button type="button" className="v6-button" disabled={loading || !library.tools} onClick={() => file.current?.click()}>
          <FileUp />{t('Import JSON', 'Impor JSON')}</button>
        <button type="button" className="v6-button" onClick={() => dialog.current?.close()}>{t('Done', 'Selesai')}</button>
      </div>
      {!!library.tools?.length && <label className="rm-search">
        <input type="search" aria-label={t('Search imported tools','Cari alat impor')} value={query}
          placeholder={t('Search imported tools','Cari alat impor')} onChange={e => setQuery(e.target.value)} /></label>}
    {problem && <p role="alert">{problem}</p>}
    {check.ok && <div className="lt-entry lt-line">
      <ToolIdentity manifest={check.manifest} />
      <div className="lt-review">
        <small>{check.manifest.capability}</small>
        <p>{check.manifest.description}</p>
        <small>{t('Unverified publisher. Saved in this browser for your profile.', 'Penerbit belum terverifikasi. Tersimpan di profil browser ini.')}</small>
        <small>SHA-256 {sourceHash(pending)}</small>
      </div>
      <ToolInstall library={library} key={pending} source={pending} manifest={check.manifest} onInstall={() => setPending('')} />
      <button className="v6-button" type="button" onClick={() => setPending('')}>{t('Dismiss', 'Tutup')}</button>
    </div>}
    {check.ok ? null : !matches ? <p role="alert">{error}</p> : matches.length ? <>
      {current?.map(item => <InstalledTool key={item.source} item={item} library={library} current={item.enabled && compatibleVersion(item.manifest)} />)}
      {!!previous?.length && <details className="lt-previous" open={query.trim() ? true : undefined}>
        <summary>{t('Other saved versions', 'Versi tersimpan lainnya')} ({previous.length})</summary>
        {previous.map(item => <InstalledTool key={item.source} item={item} library={library} current={false} />)}
      </details>}
    </>
      : <p>{query.trim() ? t('No matching local tools.', 'Tidak ada alat lokal yang cocok.')
        : t('Import a tool to use it on the Canvas.', 'Impor alat untuk digunakan di Kanvas.')}</p>}
    </dialog>
  </div>;
}

export function LocalTools() {
  const library = useLocalTools();
  return library.key ? <ToolList key={library.key} library={library} /> : null;
}
