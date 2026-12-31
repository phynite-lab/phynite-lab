'use client';

import { ArrowUpRight, Download, Plus } from 'lucide-react';
import { useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import type { useResearchModules } from '@/app/use-research-modules';
import { localRequest } from '@/lib/local-api';
import type { WorkflowKind } from '@/lib/project-workflow';
import { installableComponent, moduleIds, moduleNodes, moduleTitles, type ResearchModule } from '@/lib/research-modules';
import { installingTool, runtimeProgressDisplay, type RuntimeInstallProgress } from '@/lib/runtime-progress';
import { InstallationRing } from './InstallationRing';

export function ConnectionTools({ kinds, modules, onSeparate, onManage }: {
  kinds: WorkflowKind[];
  modules: ReturnType<typeof useResearchModules>;
  onSeparate: () => void;
  onManage: (id: ResearchModule) => void;
}) {
  const { t } = useLocale();
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState('');
  const { state, disabled, setEnabled, acceptProgress } = modules;
  const ids = moduleIds.filter(id => id !== 'phynite' && moduleNodes[id].some(kind => kinds.includes(kind)));
  const progress = state?.runtime.progress;
  const active = installingTool(progress);
  const { stage, downloadPercent } = runtimeProgressDisplay(progress ?? {});
  async function request(path: 'install' | 'cancel', payload: Record<string, string>) {
    if (posting) return;
    setPosting(true);
    setError('');
    try {
      const result = await localRequest<{ progress: RuntimeInstallProgress }>('runtime/tools/' + path, 'POST', payload);
      acceptProgress(result.progress);
    } catch (cause) { setError((cause as Error).message); }
    finally { setPosting(false); }
  }
  return <>
    {ids.length > 0 && <section>
      <h3>{t('Tools for this connection', 'Alat untuk koneksi ini')}</h3>
      {ids.map(id => {
        const title = moduleTitles[id];
        const needed = id === 'btp' && disabled.has('qe') ? 'qe' : id;
        const install = installableComponent(id, state);
        if (active && progress?.tool === id) return <div key={id} className="workflow-picker-install">
          <span>{title}</span>{downloadPercent !== undefined && <span>{downloadPercent}%</span>}
          <InstallationRing percent={downloadPercent === undefined ? undefined : Number(downloadPercent)} stage={stage}
            stop={stage === 'downloading' && progress.installationId && !posting
              ? () => void request('cancel', { installationId: progress.installationId! }) : undefined} />
        </div>;
        if (disabled.has(needed)) return <button key={id} type="button" data-picker-kind="enable"
          onClick={() => { if (!setEnabled(needed, true)) setError(t('Cannot update tool preferences.', 'Preferensi alat gagal disimpan.')); }}>
          <Plus size={14} /><span>{moduleTitles[needed]}</span>{t('Enable', 'Aktifkan')}</button>;
        return <button key={id} data-picker-kind={install ? 'install' : 'manage'} type="button" disabled={posting}
          onClick={() => install ? void request('install', { tool: id }) : onManage(id)}>
          {install ? <Download size={14} /> : <ArrowUpRight size={14} />}
          <span>{title}{install && id === 'qe' && ' + SSSP'}{install && id === 'lammps' && ' + OVITO'}</span>
          {install ? t('Install', 'Pasang') : t('View tool', 'Lihat alat')}</button>;
      })}
    </section>}
    {(error || (progress?.state === 'failed' && progress.tool && ids.includes(progress.tool) && progress.error)) &&
      <p role="alert" className="workflow-picker-error">{error || progress?.error}</p>}
    <button type="button" data-picker-kind="separate" onClick={onSeparate}>
      <Plus size={14} />{t('Add without connecting', 'Tambah tanpa koneksi')}
    </button>
  </>;
}
