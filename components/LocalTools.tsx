'use client';

import { Braces, Download, FileUp, Plus, Trash2 } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { useLocale } from '@/app/locale-provider';
import { toolManifestLimit, validateToolManifest, type ToolManifest } from '@/lib/tools-sdk';
import { localToolLimit, toolKey, type LocalTool } from '@/lib/tools-sdk-registry';
import { downloadToolJson, readToolFile, useLocalTools, type ToolLibrary } from './use-local-tools';
import { LocalToolRunner } from './LocalToolRunner';
import './local-tools.css';

function useStorageError() {
  const { t } = useLocale();
  return t('Could not update the local tools. Check browser storage and reload.',
    'Gagal memperbarui alat lokal. Periksa penyimpanan browser dan muat ulang.');
}

export function ToolInstall({ library, manifest, source, onInstall }: {
  library: ToolLibrary; manifest: ToolManifest; source: string; onInstall?: () => void;
}) {
  const { t } = useLocale();
  const [failed, setFailed] = useState(false);
  const error = useStorageError();
  const existing = library.tools?.find(item => toolKey(item.manifest) === toolKey(manifest));
  if (manifest.target !== 'local') return <small>{t('Set target to local to install.', 'Ubah target menjadi local untuk memasang.')}</small>;
  if (!library.tools) return <p role="alert">{error}</p>;
  if (existing) {
    if (existing.source !== source) return <p role="alert">{t('This version already exists. Change the ID or version.',
      'Versi ini sudah ada. Ubah ID atau versi.')}</p>;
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
    <strong>{manifest.name}</strong>
    <small>{toolKey(manifest)} · {manifest.capability} · {manifest.inputs[0].unit} → {manifest.outputs[0].unit}</small>
  </div>;
}

function InstalledTool({ item, library }: { item: LocalTool; library: ToolLibrary }) {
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
      {enabled && <button type="button" className="v6-button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t('Close', 'Tutup') : t('Use tool', 'Gunakan alat')}</button>}
      <button type="button" className="v6-button" onClick={() => change(enabled ? 'disable' : 'enable')}>
        {enabled ? t('Disable', 'Nonaktifkan') : t('Enable', 'Aktifkan')}</button>
      <button type="button" className="v6-button" onClick={() => downloadToolJson(source, toolKey(manifest))}><Download />JSON</button>
      <button type="button" className="v6-button" aria-label={t('Uninstall ', 'Copot ') + toolKey(manifest)}
        aria-expanded={confirm} onClick={() => setConfirm(!confirm)}><Trash2 /></button>
    </div>
    {confirm && <div className="lt-line">
      <span>{t('Uninstall ', 'Copot ')}{toolKey(manifest)}?</span>
      <button type="button" className="v6-button" onClick={() => setConfirm(false)}>{t('Cancel', 'Batal')}</button>
      <button type="button" className="v6-button" data-danger onClick={() => change('uninstall')}>{t('Uninstall', 'Copot')}</button>
    </div>}
    {failed && <p role="alert">{error}</p>}
    {open && enabled && <LocalToolRunner source={source} manifest={manifest} tools={library.tools ?? []} />}
  </article>;
}

function ToolList({ query, library }: { query: string; library: ToolLibrary }) {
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
      else setProblem(t('Invalid manifest. Check this field in Tools SDK', 'Manifes tidak valid. Periksa kolom ini di Tools SDK') + ' · ' + result.issue);
    } catch { setProblem(t('Open a UTF-8 JSON file up to 16 KiB.', 'Buka JSON UTF-8 hingga 16 KiB.')); }
    finally { setLoading(false); }
  }
  const matches = library.tools?.filter(({ manifest }) => {
    const terms = [manifest.name, toolKey(manifest), manifest.capability, manifest.inputs[0].unit, manifest.outputs[0].unit].join(' ').toLocaleLowerCase();
    return query.toLocaleLowerCase().trim().split(/\s+/).every(word => terms.includes(word));
  });
  return <section id="local-tools" className="rm-section lt-list">
    <div className="lt-line">
      <h2>{t('Local tools', 'Alat lokal')}</h2>
      <a className="v6-button" href="/tools-sdk"><Braces />Tools SDK</a>
      <input type="file" accept="application/json,.json" hidden ref={file} onChange={load} />
      <button type="button" className="v6-button" disabled={loading || !library.tools} onClick={() => file.current?.click()}>
        <FileUp />{t('Import JSON', 'Impor JSON')}</button>
    </div>
    <p className="rm-caption">{t('Publisher IDs are unverified. This browser saves definitions for your profile. Inputs and results stay in this tab.',
      'ID penerbit belum diverifikasi. Definisi alat tersimpan di profil browser ini. Input dan hasil tetap di tab ini.')}</p>
    {problem && <p role="alert">{problem}</p>}
    {check.ok && <div className="lt-entry lt-line">
      <ToolIdentity manifest={check.manifest} />
      <ToolInstall library={library} key={pending} source={pending} manifest={check.manifest} onInstall={() => setPending('')} />
      <button className="v6-button" type="button" onClick={() => setPending('')}>{t('Dismiss', 'Tutup')}</button>
    </div>}
    {!matches ? <p role="alert">{error}</p> : matches.length ? matches.map(item =>
      <InstalledTool key={item.source} item={item} library={library} />)
      : <p>{query.trim() ? t('No matching local tools.', 'Tidak ada alat lokal yang cocok.')
        : t('Start with a template in Tools SDK or import a manifest.', 'Mulai dari templat di Tools SDK atau impor manifes.')}</p>}
  </section>;
}

export function LocalTools({ query }: { query: string }) {
  const library = useLocalTools();
  return library.key ? <ToolList key={library.key} library={library} query={query} /> : null;
}
