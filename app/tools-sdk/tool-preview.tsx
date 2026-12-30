'use client';

import Link from 'next/link';
import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import { ArrowLeft, ArrowRight, Braces, Check, CircleAlert, Download, FileUp, RotateCcw } from 'lucide-react';
import { useLocale } from '../locale-provider';
import example from '@/examples/tools/energy.json';
import { previewConversion, toolManifestLimit, validateToolManifest, type ManifestIssue, type ToolManifest } from '@/lib/tools-sdk';

const initial = JSON.stringify(example, null, 2) + '\n';

function ConversionNode({ manifest }: { manifest: ToolManifest }) {
  const { t } = useLocale();
  const { inputs: [input], outputs: [output] } = manifest;
  const [sample, setSample] = useState('0.125');
  const result = previewConversion(sample, input.unit, output.unit);
  return <>
    <div className="sdk-graph">
      <article className="sdk-node">
        <header><Braces size={15} /><strong>{manifest.name}</strong><span>v{manifest.version}</span></header>
        <code>{manifest.id}</code>
        <div><span>{input.id}<small>{input.unit}</small></span>
          <ArrowRight size={15} /><span>{output.id}<small>{output.unit}</small></span></div>
      </article>
    </div>
    <div className="sdk-sample">
      <label htmlFor="sample-value">{t('Sample input', 'Contoh input')} · {input.unit}</label>
      <input id="sample-value" value={sample} spellCheck={false} aria-invalid={result === null}
        aria-describedby={result === null ? 'sample-error' : undefined} onChange={event => setSample(event.target.value)} />
      {result === null ? <p id="sample-error" role="alert">{t('Enter a decimal, e.g. 0.125 or 1e-3.', 'Masukkan bilangan desimal, misalnya 0.125 atau 1e-3.')}</p>
        : <output htmlFor="sample-value">{result} <small>{output.unit}</small></output>}
    </div>
  </>;
}

export function ToolPreview() {
  const { t } = useLocale();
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
    target: t('Use local-preview.', 'Gunakan local-preview.'),
    capability: t('Only convert-units is supported.', 'Hanya convert-units yang didukung.'),
    inputs: t('Declare one scalar input with id, type and unit.', 'Tentukan satu input skalar dengan id, type, dan unit.'),
    outputs: t('Declare one scalar output with id, type and unit.', 'Tentukan satu output skalar dengan id, type, dan unit.'),
    ports: t('Give each port a different ID.', 'Gunakan ID yang berbeda untuk setiap port.'),
    units: t('Use eV ↔ meV or eV/atom ↔ meV/atom.', 'Gunakan eV ↔ meV atau eV/atom ↔ meV/atom.'),
  };
  function edit(next: string) {
    setFileError(false);
    setSource(next);
  }
  async function load(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected) return;
    try {
      if (selected.size > toolManifestLimit) throw Error();
      edit(new TextDecoder('utf-8', { fatal: true }).decode(await selected.arrayBuffer()));
    } catch { setFileError(true); }
  }
  function download() {
    if (!check.ok) return;
    const url = URL.createObjectURL(new Blob([source], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = check.manifest.id + '.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <main className="sdk-page">
    <header>
      <Link href="/workspace?view=modules"><ArrowLeft size={14} />Tools</Link>
      <h1>Tools SDK</h1><span>{t('Developer preview', 'Pratinjau pengembang')}</span>
    </header>
    <div className="sdk-body">
      <p>{t('Edit the manifest and test a conversion in this tab. The preview has no access to projects and cannot install or publish tools.',
        'Edit manifes dan uji konversi di tab ini. Pratinjau tidak dapat mengakses project, memasang, atau menerbitkan alat.')}</p>
      <div className="sdk-workbench">
        <section>
          <header>
            <h2><label htmlFor="tool-manifest">{t('Manifest', 'Manifes')}</label></h2>
            <input type="file" accept="application/json,.json" hidden ref={file} onChange={load} />
            <button type="button" className="v6-button" onClick={() => file.current?.click()}><FileUp />{t('Open', 'Buka')}</button>
            <button type="button" className="v6-button" disabled={source === initial && !fileError} onClick={() => edit(initial)}>
              <RotateCcw />{t('Reset example', 'Pulihkan contoh')}</button>
          </header>
          {fileError && <p role="alert">{t('Open a UTF-8 file up to 16 KiB.', 'Buka berkas UTF-8 hingga 16 KiB.')}</p>}
          <textarea id="tool-manifest" spellCheck={false} autoCapitalize="off" autoComplete="off" autoCorrect="off"
            value={source} aria-invalid={!check.ok} aria-describedby="manifest-status" onChange={event => edit(event.target.value)} />
          <footer>
            <div id="manifest-status" role="status" data-valid={check.ok}>
              {check.ok ? <><Check size={14} />{t('Valid manifest', 'Manifes valid')}</>
                : <><CircleAlert size={14} /><span><code>{check.issue}</code> · {issues[check.issue]}</span></>}
            </div>
            <button type="button" className="v6-button" disabled={!check.ok} onClick={download}><Download />{t('Save JSON', 'Simpan JSON')}</button>
          </footer>
        </section>
        <section>
          <header><h2>{t('Node preview', 'Pratinjau node')}</h2><code>local-preview</code></header>
          {check.ok ? <ConversionNode manifest={check.manifest} key={check.manifest.inputs[0].unit} />
            : <div className="sdk-graph"><p>{t('Fix the manifest to preview this node.', 'Perbaiki manifes untuk melihat pratinjau node.')}</p></div>}
        </section>
      </div>
      <details>
        <summary>{t('Manifest reference', 'Referensi manifes')} · phynite-tool-v1</summary>
        <dl>
          <dt>publisher · id</dt><dd>{t('Use lowercase letters, digits and hyphens. Start each ID with a letter. Prefix the tool ID with the publisher and a dot.',
            'Gunakan huruf kecil, angka, dan tanda hubung. Awali setiap ID dengan huruf. Tambahkan ID penerbit dan titik sebelum ID alat.')}</dd>
          <dt>name · version</dt><dd>{t('Choose a short label and a three-part version, e.g. 1.0.0. Publisher names are self-declared.',
            'Pilih nama pendek dan versi tiga bagian, misalnya 1.0.0. Nama penerbit diisi sendiri.')}</dd>
          <dt>target · capability</dt><dd>{t('Use local-preview and convert-units. The built-in converter only reads the two units. Arbitrary code and extra fields are rejected.',
            'Gunakan local-preview dan convert-units. Konverter bawaan hanya membaca dua satuan. Kode dan kolom tambahan ditolak.')}</dd>
          <dt>inputs · outputs</dt><dd>{t('Declare one scalar port on each side with distinct IDs. Convert eV ↔ meV or eV/atom ↔ meV/atom.',
            'Tentukan satu port skalar di tiap sisi dengan ID berbeda. Konversikan eV ↔ meV atau eV/atom ↔ meV/atom.')}</dd>
        </dl>
      </details>
    </div>
  </main>;
}
