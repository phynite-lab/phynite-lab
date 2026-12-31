'use client';

import { Ellipsis, Download, FileUp, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useId, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { useLocale } from '@/app/locale-provider';
import { reviewToolSet, toolSetLimit, toolSetSchema } from '@/lib/tool-set';
import { validateToolManifest, type CurrentToolManifest, type ToolManifest } from '@/lib/tools-sdk';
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
    <details className="lt-identity">
      <summary>{t('Tool identity', 'Identitas alat')}</summary>
      {manifest.schema === 'phynite-tool-v2' && <p>{manifest.description}</p>}
      <small>{manifest.capability} · {manifest.publisher}</small>
      <code>SHA-256 {sourceHash(source)}</code>
    </details>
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

function SetReview({ library, source, close }: { library:ToolLibrary; source:string; close:()=>void }) {
  const { t } = useLocale();
  const [failed, fail] = useState(false);
  const error = useStorageError();
  const review = useMemo(() => library.tools && reviewToolSet(source, library.tools), [library.tools,source]);
  if (!review) return <p role="alert">{error}</p>;
  const labels = {
    conflict: t('Different source', 'Sumber berbeda'), missing: t('New', 'Baru'),
    incompatible: t('Update required', 'Perlu pembaruan'), enabled: t('Installed', 'Terpasang'),
    disabled: t('Stays disabled', 'Tetap nonaktif'),
  };
  return <section className="lt-entry lt-set">
    <strong>{t('Review tool set', 'Tinjau kumpulan alat')}</strong>
    <p>{t('Publishers are unverified. Compare the checksum with the sender before installing.',
      'Penerbit belum terverifikasi. Cocokkan checksum dengan pengirim sebelum memasang.')}</p>
    <code>SHA-256 {review.sha256}</code>
    <div className="lt-definitions">{review.entries.map(({manifest,sha256,state}) =>
      <details key={toolKey(manifest)}>
        <summary><ToolIdentity manifest={manifest} /><span>{labels[state]}</span></summary>
        <p>{manifest.description}</p>
        <small>{manifest.capability} · Phynite Lab ≥ {manifest.minAppVersion}</small>
        <code>SHA-256 {sha256}</code>
      </details>)}</div>
    {review.blocked && <p role="alert">{review.full
      ? t('This set exceeds the limit of 64 saved tools.', 'Kumpulan ini melebihi batas 64 alat tersimpan.')
      : t('Resolve version conflicts or update Phynite Lab before installing. No tools changed.',
        'Atasi konflik versi atau perbarui Phynite Lab sebelum memasang. Tidak ada alat yang berubah.')}</p>}
    {failed && <p role="alert">{error}</p>}
    <div className="lt-line">
      {!review.blocked && !!review.missing.length && <button type="button" className="v6-button" onClick={() => {
        try { library.change({action:'install-set', source}); close(); }
        catch { fail(true); }
      }}>{t('Install and enable missing', 'Pasang dan aktifkan yang baru')} ({review.missing.length})</button>}
      <button type="button" className="v6-button" onClick={close}>{t('Dismiss', 'Tutup')}</button>
    </div>
  </section>;
}

function ToolList({ library }: { library: ToolLibrary }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const { t } = useLocale();
  const file = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState('');
  const [bundle, setBundle] = useState('');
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
    setBundle('');
    try {
      const source = await readToolFile(selected, toolSetLimit);
      if (JSON.parse(source.replace(/^\uFEFF/, ''))?.schema === toolSetSchema) {
        try {
          reviewToolSet(source, library.tools ?? []);
          setBundle(source);
        } catch {
          setProblem(t('Invalid tool set. Check v2 definitions, versions and SHA-256.',
            'Kumpulan alat tidak valid. Periksa definisi v2, versi, dan SHA-256.'));
        }
        return;
      }
      const result = validateToolManifest(source);
      if (result.ok) setPending(source);
      else setProblem(result.issue === 'schema'
        ? t('Choose a v2 tool file.', 'Pilih berkas alat v2.')
        : t('Invalid tool file. Check ', 'Berkas alat tidak valid. Periksa ') + result.issue + '.');
    } catch { setProblem(t('Open a UTF-8 tool or tool set JSON file.', 'Buka berkas JSON alat atau kumpulan alat dalam UTF-8.')); }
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
    <dialog className="lt-list" aria-labelledby={id + '-title'} ref={dialog} onClose={() => { setPending(''); setBundle(''); setProblem(''); setQuery(''); }}>
      <div className="lt-line">
        <h2 id={id + '-title'}>{t('Imported tools', 'Alat impor')}</h2>
        <input type="file" accept="application/json,.json" hidden ref={file} onChange={load} />
        <button type="button" className="v6-button" disabled={loading || !library.tools} onClick={() => file.current?.click()}>
          <FileUp />{t('Import JSON', 'Impor JSON')}</button>
        <button type="button" className="v6-button" onClick={() => dialog.current?.close()}>{t('Done', 'Selesai')}</button>
      </div>
      {!!library.tools?.length && !bundle && !check.ok && <label className="rm-search">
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
    {bundle && <SetReview key={bundle} library={library} source={bundle} close={() => { setBundle(''); setQuery(''); }} />}
    {check.ok || bundle ? null : !matches ? <p role="alert">{error}</p> : matches.length ? <>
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
