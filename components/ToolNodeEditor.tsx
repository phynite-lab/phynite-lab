'use client';

import { useState } from 'react';
import { Download, Play } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { readNodeTool, type NodeConfiguration, type executeToolNode } from '@/lib/tool-node';
import type { ProjectWorkflow, WorkflowAttempt, WorkflowNode } from '@/lib/project-workflow';
import { previewConversion } from '@/lib/tools-sdk';
import { ToolFields, ToolLogo, formValues } from './ToolFields';
import { downloadToolJson, useLocalTools } from './use-local-tools';
import './local-tools.css';

export function ToolNodeEditor({ node, graph, attempt, onChange, onSave, onRun, runDisabled, onCanvas }: {
  node: WorkflowNode; graph: ProjectWorkflow; attempt?: WorkflowAttempt; onChange: (node: WorkflowNode) => void | boolean;
  onSave: () => Promise<void>; onRun: () => void; runDisabled: boolean; onCanvas: () => void;
}) {
  const { t } = useLocale();
  const config = node.configuration as NodeConfiguration;
  const manifest = readNodeTool(config);
  const library = useLocalTools();
  const installed = library.tools?.some(item => item.enabled && item.source === config.source);
  const [edits, setEdits] = useState<Partial<NodeConfiguration>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const incoming = graph.edges.find(edge => edge.target === node.id);
  const source = graph.nodes.find(n => n.id === incoming?.source);
  const scalar = edits.scalar ?? config.scalar ?? '';
  const values = edits.values ?? config.values;
  const input = manifest.inputs[0], output = manifest.outputs[0];
  const dirty = Object.keys(edits).length > 0;
  const result = attempt?.result?.scalar as ReturnType<typeof executeToolNode> | undefined;
  async function save() {
    setSaving(true);
    setError('');
    try {
      const next: NodeConfiguration = { source: config.source, sha256: config.sha256, values: formValues(manifest, values) };
      if (!incoming && input.type === 'scalar') {
        if (previewConversion(scalar, input.unit, output.unit) === null) throw Error(t('Enter a decimal input.', 'Masukkan angka desimal.'));
        next.scalar = scalar;
      }
      if (onChange({ ...node, configuration: next }) === false) throw Error(t('Unable to update this node.', 'Node tidak dapat diperbarui.'));
      await onSave();
      window.dispatchEvent(new Event('phynite:workflow-result-change'));
      setEdits({});
    } catch (e) { setError((e as Error).message); }
    finally { setSaving(false); }
  }
  return <div className="lt-editor">
    <div className="lt-run">
      <header className="lt-line">
        <ToolLogo manifest={manifest} /><h2>{manifest.name}</h2>
        <button type="button" className="v6-button" onClick={onCanvas}>Canvas</button>
      </header>
      <small>{manifest.id} / {manifest.version}</small>
      {manifest.schema === 'phynite-tool-v2' && <p>{manifest.description}</p>}
      {!installed && <p role="alert">{t('Enable this exact version in Installed to run it.', 'Aktifkan versi ini di Terpasang untuk menjalankannya.')}</p>}
      <label className="lt-param"><span>{input.id} ({input.unit})</span>
        {source ? <span>{source.name}</span> : input.type === 'scalar' ?
          <input type="text" inputMode="decimal" autoComplete="off" maxLength={48} disabled={saving} value={scalar}
            onChange={e => { setEdits({ ...edits, scalar: e.target.value }); setError(''); }} /> :
          <span>{t('Connect a structure on Canvas', 'Hubungkan struktur di Kanvas')}</span>}
      </label>
      <ToolFields manifest={manifest} raw={values} disabled={saving} onChange={raw => { setEdits({ ...edits, values: raw }); setError(''); }} />
      <div className="lt-line">
        <span>{output.id} ({output.unit})</span>
        {dirty && <button type="button" className="v6-button" disabled={saving} onClick={() => { setEdits({}); setError(''); }}>{t('Cancel', 'Batal')}</button>}
        {dirty ? <button type="button" className="v6-button" disabled={saving} onClick={save}>{t('Save', 'Simpan')}</button>
          : <button type="button" className="v6-button" disabled={runDisabled || !installed || !source && (input.type === 'structure' || !scalar)} onClick={onRun}>
            <Play size={13} />{t('Review run', 'Tinjau eksekusi')}</button>}
      </div>
      {error && <p role="alert">{error}</p>}
      {attempt?.error && !dirty && <p role="alert">{attempt.error}</p>}
      {result && !dirty && <div className="lt-result">
        <span>{t('Last run', 'Eksekusi terakhir')}<output>{result.display} {result.displayUnit}</output></span>
        {attempt?.outdated && <small>{t('Inputs have changed since this run.', 'Input berubah sejak eksekusi ini.')}</small>}
        {result.comparison && <span>{result.comparison.withinTolerance ? t('Within tolerance', 'Dalam toleransi') : t('Outside tolerance', 'Di luar toleransi')}
          {' ('}{result.comparison.reference} ± {result.comparison.tolerance} {result.comparison.unit})</span>}
        <div className="lt-line">
          <button type="button" className="v6-button" onClick={() => {
            const record = { schema: 'phynite-tool-result-v1', nodeId: node.id, fingerprint: attempt?.fingerprint, result,
              ...(result.manifestSha256 === config.sha256 ? { source: config.source } : {}) };
            downloadToolJson(JSON.stringify(record, null, 2) + '\n', result.toolId + '.result');
          }}><Download size={13} />{t('Export result', 'Ekspor hasil')}</button>
        </div>
      </div>}
      <details>
        <summary>{t('Tool identity', 'Identitas alat')}</summary>
        <small>SHA-256 {config.sha256}</small>
        {result && <small>{t('Run fingerprint', 'Sidik eksekusi')} {attempt?.fingerprint}</small>}
      </details>
    </div>
  </div>;
}
