'use client';

import { Download, FileUp, Play } from 'lucide-react';
import { useId, useRef, useState, type ChangeEvent } from 'react';
import { useLocale } from '@/app/locale-provider';
import { compatibleTools, type ToolManifest } from '@/lib/tools-sdk';
import { compatibleVersion } from '@/lib/tool-node';
import { ToolFields, formValues } from './ToolFields';
import type { ToolValues } from '@/lib/tool-fields';
import { latestToolVersions, toolKey, type LocalTool } from '@/lib/tools-sdk-registry';
import { runLocalTools, toolChainLimit, toolInputLimit, type ToolInput, type ToolRun } from '@/lib/tools-sdk-run';
import { downloadToolJson, readToolFile } from './use-local-tools';
import './local-tools.css';

export function LocalToolRunner({ source, manifest, tools }: {
  source: string; manifest: ToolManifest; tools: LocalTool[];
}) {
  const { t } = useLocale();
  const id = useId();
  const port = manifest.inputs[0];
  const scalar = port.type === 'scalar';
  const [input, setInput] = useState<ToolInput>({ format: scalar ? 'scalar' : 'POSCAR', text: '' });
  const [fields, setFields] = useState<Record<string, ToolValues>>({});
  const [chain, setChain] = useState<LocalTool[]>([]);
  const [result, setResult] = useState<ToolRun>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const last = chain.at(-1)?.manifest ?? manifest;
  const enabled = tools.filter(item => item.enabled && compatibleVersion(item.manifest));
  const missing = chain.some(item => !enabled.some(tool => tool.source === item.source));
  const choices = latestToolVersions(enabled.filter(item => compatibleTools(last, item.manifest)
    && item.manifest.id !== manifest.id && !chain.some(tool => tool.manifest.id === item.manifest.id)));

  function reset() { setResult(undefined); setProblem(''); }
  function edit(next: ToolInput) { reset(); setInput(next); }
  async function open(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected) return;
    setBusy(true);
    reset();
    try {
      const text = await readToolFile(selected, toolInputLimit);
      const format = /\.(ext)?xyz$/i.test(selected.name) ? 'EXTXYZ' : /^(POSCAR|CONTCAR)$|\.(vasp|poscar|contcar)$/i.test(selected.name) ? 'POSCAR' : input.format;
      edit({ text, format, fileName: selected.name });
    } catch {
      setInput({ text: '', format: input.format });
      setProblem(t('Open a UTF-8 structure file up to 1 MiB.', 'Buka berkas struktur UTF-8 hingga 1 MiB.'));
    } finally { setBusy(false); }
  }
  async function run() {
    if (busy || missing) return;
    setBusy(true);
    reset();
    try {
      const steps = [{ source, manifest }, ...chain];
      const settings = steps.map(step => formValues(step.manifest, fields[toolKey(step.manifest)] ?? {}));
      setResult(await runLocalTools(steps.map(item => item.source), input, settings));
    } catch (error) {
      setProblem(error instanceof Error && /parameter|tolerance|number/.test(error.message) ? error.message : error instanceof Error && error.message === 'decimal'
        ? t('Use a decimal of up to 48 characters, e.g. 0.125 or 1e-3.', 'Gunakan desimal hingga 48 karakter, misalnya 0.125 atau 1e-3.')
        : t('Check the format, cell and coordinates. Use one periodic structure with 1–5,000 atoms and explicit cell vectors (up to 1 MiB).',
          'Periksa format, sel, dan koordinat. Gunakan satu struktur periodik dengan 1–5.000 atom dan vektor sel eksplisit (hingga 1 MiB).'));
    } finally { setBusy(false); }
  }

  return <div className="lt-run">
    <div className="lt-line">
      <label htmlFor={id}>{port.id} · {port.unit}</label>
      {!scalar && <>
        <select aria-label={t('Input format', 'Format input')} value={input.format} disabled={busy}
          onChange={event => edit({ ...input, format: event.target.value as ToolInput['format'] })}>
          <option>POSCAR</option><option>EXTXYZ</option>
        </select>
        <input type="file" hidden ref={file} onChange={open} />
        <button className="v6-button" type="button" disabled={busy} onClick={() => file.current?.click()}>
          <FileUp />{t('Open structure', 'Buka struktur')}</button>
      </>}
    </div>
    {scalar ? <input id={id} type="text" spellCheck={false} autoComplete="off" value={input.text} disabled={busy}
      placeholder="0.125" onChange={event => edit({ format: 'scalar', text: event.target.value })} /> :
      <>
        {input.fileName && <small>{input.fileName}</small>}
        <textarea id={id} rows={6} spellCheck={false} autoComplete="off" disabled={busy} value={input.text}
          placeholder={t('Paste a POSCAR or periodic extended XYZ with Lattice="…".', 'Tempel POSCAR atau XYZ periodik dengan Lattice="…".')}
          onChange={event => edit({ format: input.format, text: event.target.value })} />
      </>}
    {chain.map((item, index) => <div className="lt-line" key={toolKey(item.manifest)}>
      <span>→ {toolKey(item.manifest)} · {item.manifest.outputs[0].unit}</span>
      <button className="v6-button" type="button" disabled={busy} onClick={() => { reset(); setChain(chain.slice(0, index)); }}>
        {t('Remove from here', 'Hapus mulai di sini')}</button>
    </div>)}
    {[manifest, ...chain.map(step => step.manifest)].map(item => <ToolFields key={toolKey(item)} manifest={item}
      raw={fields[toolKey(item)] ?? {}} disabled={busy}
      onChange={values => { reset(); setFields({ ...fields, [toolKey(item)]: values }); }} />)}
    {missing ? <p role="alert">{t('A selected tool is unavailable. Remove that step or enable the tool.', 'Alat tidak tersedia. Hapus langkah tersebut atau aktifkan alat.')}</p>
      : choices.length > 0 && chain.length < toolChainLimit && <select value="" disabled={busy} aria-label={t('Next tool', 'Alat berikutnya')}
        onChange={event => {
          const item = choices.find(tool => toolKey(tool.manifest) === event.target.value);
          if (item) { reset(); setChain([...chain, item]); }
        }}>
        <option value="">{t('Add a compatible tool', 'Tambahkan alat yang sesuai')} · {last.outputs[0].unit}</option>
        {choices.map(({ manifest: next }) => <option key={toolKey(next)} value={toolKey(next)}>
          {toolKey(next)} → {next.outputs[0].unit}</option>)}
      </select>}
    <div className="lt-line">
      <button type="button" className="v6-button" disabled={busy || missing || !input.text.trim()} onClick={run}>
        <Play />{t('Run locally', 'Jalankan lokal')}</button>
      {result && !missing && <button type="button" className="v6-button"
        onClick={() => downloadToolJson(JSON.stringify(result, null, 2) + '\n', manifest.id + '.run')}>
        <Download />{t('Save run with input', 'Simpan hasil dan input')}</button>}
    </div>
    {problem && <p role="alert">{problem}</p>}
    {result && !missing && <div className="lt-result" aria-live="polite">
      {result.cell && <small>{result.cell.atomCount} {t('atoms', 'atom')} · {result.cell.volumeAngstrom3} Å³</small>}
      {result.steps.map(step => <div key={toolKey(step.manifest)}>
        <span>{step.manifest.name} · {step.method}</span>
        <output htmlFor={id}>{step.display} {step.displayUnit}</output>
        {step.comparison && <small> {step.comparison.withinTolerance ? t('Within tolerance', 'Dalam toleransi') : t('Outside tolerance', 'Di luar toleransi')}</small>}
      </div>)}
      <details><summary>Input SHA-256</summary><small>{result.input.sha256}</small></details>
    </div>}
  </div>;
}
