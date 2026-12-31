'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ArrowLeft, ArrowRight, Braces, Check, CircleAlert, Download, FileUp, RotateCcw } from 'lucide-react';
import { useLocale } from '../locale-provider';
import example from '@/examples/tools/energy.json';
import pressure from '@/examples/tools/pressure.json';
import volume from '@/examples/tools/cell-volume.json';
import perAtom from '@/examples/tools/volume-per-atom.json';
import density from '@/examples/tools/number-density.json';
import scale from '@/examples/tools/volume-scale.json';
import { LocalToolRunner } from '@/components/LocalToolRunner';
import { ToolInstall } from '@/components/LocalTools';
import { downloadToolJson, readToolFile, useLocalTools, type ToolLibrary } from '@/components/use-local-tools';
import { toolKey } from '@/lib/tools-sdk-registry';
import { unitGroups, toolManifestLimit, validateToolManifest, type ManifestIssue, type ToolManifest } from '@/lib/tools-sdk';

const templates = [example, pressure, volume, perAtom, density, scale];
const initial = JSON.stringify(example, null, 2) + '\n';

function ToolNode({ manifest }: { manifest: ToolManifest }) {
  const { inputs: [input], outputs: [output] } = manifest;
  return <div className="sdk-graph">
    <article className="sdk-node">
      <header><Braces size={15} /><strong>{manifest.name}</strong><span>v{manifest.version}</span></header>
      <code>{manifest.id}</code>
      <div><span>{input.id}<small>{input.unit}</small></span>
        <ArrowRight size={15} /><span>{output.id}<small>{output.unit}</small></span></div>
    </article>
  </div>;
}

export function ToolPreview() {
  const { t } = useLocale();
  const library = useLocalTools();
  if (!library.key) return <main className="sdk-page"><div className="sdk-body">
    <p>{library.ready ? t('Open a local workspace to use the Tools SDK.', 'Buka ruang kerja lokal untuk menggunakan Tools SDK.') : t('Loading…', 'Memuat…')}</p>
    <Link href="/workspace">Workspace</Link>
  </div></main>;
  return <Editor key={library.key} library={library} />;
}

function Editor({ library }: { library: ToolLibrary }) {
  const { t } = useLocale();
  const [loading, setLoading] = useState(false);
  const [source, setSource] = useState(initial);
  const [fileError, setFileError] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const check = useMemo(() => validateToolManifest(source), [source]);
  const issues: Record<ManifestIssue, string> = {
    json: t('Enter valid JSON.', 'Masukkan JSON yang valid.'),
    size: t('Keep the manifest within 16 KiB.', 'Batasi manifes hingga 16 KiB.'),
    fields: t('Match the example fields exactly. Each key must appear once.', 'Gunakan semua kolom pada contoh tepat satu kali.'),
    schema: t('Use phynite-tool-v1.', 'Gunakan phynite-tool-v1.'),
    publisher: t('Choose your own lowercase publisher ID, e.g. example-lab.', 'Pilih ID penerbit sendiri dalam huruf kecil, misalnya example-lab.'),
    id: t('Use publisher.tool-name with your publisher prefix.', 'Gunakan penerbit.nama-alat dengan awalan ID penerbit Anda.'),
    name: t('Use a plain name of 1–64 characters.', 'Gunakan nama biasa sepanjang 1–64 karakter.'),
    version: t('Use a version like 1.0.0.', 'Gunakan versi seperti 1.0.0.'),
    target: t('Use local for installation or local-preview for testing only.', 'Gunakan local untuk pemasangan atau local-preview untuk pengujian.'),
    capability: t('Choose a capability from the manifest reference.', 'Pilih kapabilitas dari referensi manifes.'),
    inputs: t('Declare one scalar or structure input with id, type and unit.', 'Tentukan satu input skalar atau struktur dengan id, type, dan unit.'),
    outputs: t('Declare one scalar output with id, type and unit.', 'Tentukan satu output skalar dengan id, type, dan unit.'),
    ports: t('Give each port a different ID.', 'Gunakan ID yang berbeda untuk setiap port.'),
    units: t('Match the port types and unit pairs in the reference.', 'Sesuaikan tipe port dan pasangan satuan dengan referensi.'),
  };
  function edit(next: string) {
    setFileError(false);
    setSource(next);
  }
  async function load(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected) return;
    setLoading(true);
    try { edit(await readToolFile(selected, toolManifestLimit)); }
    catch { setFileError(true); }
    finally { setLoading(false); }
  }
  function loadTemplate(value: string) {
    const template = templates.find(item => item.id === value);
    const installed = library.tools?.find(item => toolKey(item.manifest) === value);
    if (template) edit(JSON.stringify(template, null, 2) + '\n');
    else if (installed) edit(installed.source);
  }
  return <main className="sdk-page">
    <header>
      <Link href="/workspace?view=modules"><ArrowLeft size={14} />Tools</Link>
      <h1>Tools SDK</h1><span>{t('Local editor', 'Editor lokal')}</span>
    </header>
    <div className="sdk-body">
      <p>{t('Start with a template or open a JSON manifest. Test it on your own input, then install it in Tools for this browser profile. Publisher IDs are unverified.',
        'Mulai dari templat atau buka manifes JSON. Uji dengan input Anda, lalu pasang di Alat untuk profil browser ini. ID penerbit belum diverifikasi.')}</p>
      <div className="lt-line sdk-templates">
        <select value="" disabled={loading} aria-label={t('Load template or installed tool', 'Muat templat atau alat terpasang')}
          onChange={event => loadTemplate(event.target.value)}>
          <option value="">{t('Load template or installed tool', 'Muat templat atau alat terpasang')}</option>
          <optgroup label={t('Templates', 'Templat')}>
            {templates.map(item => <option key={item.id} value={item.id}>{item.name} · {item.inputs[0].unit} → {item.outputs[0].unit}</option>)}
          </optgroup>
          {!!library.tools?.length && <optgroup label={t('Installed', 'Terpasang')}>
            {library.tools.map(({ manifest }) => <option key={toolKey(manifest)} value={toolKey(manifest)}>{toolKey(manifest)}</option>)}
          </optgroup>}
        </select>
        <Link href="/workspace?view=modules#local-tools">{t('Manage local tools', 'Kelola alat lokal')} →</Link>
      </div>
      <div className="sdk-workbench">
        <section>
          <header>
            <h2><label htmlFor="tool-manifest">{t('Manifest', 'Manifes')}</label></h2>
            <input type="file" accept="application/json,.json" hidden ref={file} onChange={load} />
            <button type="button" className="v6-button" disabled={loading} onClick={() => file.current?.click()}><FileUp />{t('Open', 'Buka')}</button>
            <button type="button" className="v6-button" disabled={loading || (source === initial && !fileError)} onClick={() => edit(initial)}>
              <RotateCcw />{t('Reset example', 'Pulihkan contoh')}</button>
          </header>
          {fileError && <p role="alert">{t('Open a UTF-8 file up to 16 KiB.', 'Buka berkas UTF-8 hingga 16 KiB.')}</p>}
          <textarea id="tool-manifest" spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off"
            disabled={loading} value={source} aria-invalid={!check.ok} aria-describedby="manifest-status" onChange={event => edit(event.target.value)} />
          <footer>
            <div id="manifest-status" role="status" data-valid={check.ok}>
              {check.ok ? <><Check size={14} />{t('Valid manifest', 'Manifes valid')}</>
                : <><CircleAlert size={14} /><span><code>{check.issue}</code> · {issues[check.issue]}</span></>}
            </div>
            <button type="button" className="v6-button" disabled={loading || fileError || !check.ok} onClick={() => check.ok && downloadToolJson(source, check.manifest.id)}><Download />{t('Save JSON', 'Simpan JSON')}</button>
          </footer>
        </section>
        <section>
          <header><h2>{t('Node preview', 'Pratinjau node')}</h2><code>{check.ok && check.manifest.capability}</code></header>
          {check.ok && !loading && !fileError ? <>
            <ToolNode manifest={check.manifest} />
            <LocalToolRunner key={source} source={source} manifest={check.manifest} preview tools={library.tools ?? []} />
            <footer className="sdk-install">
              <ToolInstall key={source} library={library} manifest={check.manifest} source={source} />
            </footer>
          </> : <div className="sdk-graph"><p>{t('Open a valid manifest to preview this node.', 'Buka manifes valid untuk melihat pratinjau node.')}</p></div>}
        </section>
      </div>
      <details>
        <summary>{t('Manifest reference', 'Referensi manifes')} · phynite-tool-v1</summary>
        <dl>
          <dt>publisher · id</dt><dd>{t('Use lowercase letters, digits and hyphens. Start each ID with a letter. Prefix the tool ID with the publisher and a dot.',
            'Gunakan huruf kecil, angka, dan tanda hubung. Awali setiap ID dengan huruf. Tambahkan ID penerbit dan titik sebelum ID alat.')}</dd>
          <dt>name · version</dt><dd>{t('Choose a short label and a three-part version, e.g. 1.0.0. Publisher names are self-declared.',
            'Pilih nama pendek dan versi tiga bagian, misalnya 1.0.0. Nama penerbit diisi sendiri.')}</dd>
          <dt>target</dt><dd>{t('Use local to install or local-preview to test only. Tools cannot run scripts or access projects.',
            'Gunakan local untuk memasang atau local-preview untuk menguji saja. Alat tidak dapat menjalankan skrip atau mengakses project.')}</dd>
          <dt>inputs · outputs</dt><dd>{t('Use one input and one scalar output with distinct IDs. Each port needs id, type and unit.',
            'Gunakan satu input dan satu output skalar dengan ID berbeda. Setiap port memerlukan id, type, dan unit.')}</dd>
          <dt>convert-units</dt><dd>{t('Choose two different scalar units from one group.', 'Pilih dua satuan skalar berbeda dari satu grup.')}
            <div>{unitGroups.map(group => Object.keys(group).join(' ↔ ')).join(' · ')}</div></dd>
          <dt>structure · Å</dt><dd>{t('Use a POSCAR or single periodic extended XYZ with explicit lattice vectors.',
            'Gunakan POSCAR atau satu XYZ periodik dengan vektor kisi eksplisit.')}
            <div>cell-volume → Å³ · volume-per-atom → Å³/atom · number-density → atoms/Å³</div></dd>
        </dl>
      </details>
    </div>
  </main>;
}
