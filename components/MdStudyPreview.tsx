'use client';

import { useLocale } from '@/app/locale-provider';
import type { mdStudyCases } from '@/lib/md-parameter-study';
import '@/app/md-parameter-study.css';

export function MdStudyPreview({ cases, unit }: { cases: ReturnType<typeof mdStudyCases>; unit: string }) {
  const { t } = useLocale();
  const { workflow, stage } = cases[0];
  const { potential, output } = workflow;
  const stages = workflow.steps.filter(step => step.enabled);
  return <>
    <div className="study-table-scroll"><table>
      <thead><tr><th>{t('Case', 'Kasus')}</th><th>{t('Stage', 'Tahap')}</th><th>{t('Template', 'Template')}</th><th>{t('New value', 'Nilai baru')}</th></tr></thead>
      <tbody>{cases.map(({ value }, index) => <tr key={value}>
        <td>{index + 1}</td><td>{stage.kind.toUpperCase()}</td><td>{stage.original} {unit}</td><td>{value} {unit}</td>
      </tr>)}</tbody>
    </table></div>
    <dl className="md-study-summary">
      <dt>{t('Enabled stages', 'Tahap aktif')}</dt><dd>{stages.map(step => step.kind).join(' → ')}</dd>
      <dt>{t('Potential', 'Potensial')}</dt><dd>{potential.kind === 'project' ? potential.assetId :
        `LJ · ε ${potential.epsilonEv} eV · σ ${potential.sigmaAngstrom} Å · ${t('cutoff', 'cutoff')} ${potential.cutoffAngstrom} Å`}</dd>
      <dt>{t('Boundary', 'Batas')}</dt><dd>{workflow.boundaryType}</dd>
      <dt>{t('Sampling', 'Sampling')}</dt><dd>{t('Thermo every', 'Termo setiap')} {output.thermoFrequency} · {t('dump every', 'dump setiap')} {output.dumpFrequency} {t('steps', 'langkah')}</dd>
      {stages.map(step => 'totalSteps' in step.params && <div key={step.id}>
        <dt>{step.name}</dt><dd>{step.params.totalSteps} × {step.params.timestepFs} fs</dd>
      </div>)}
    </dl>
    {potential.kind === 'builtin' && <p>{t('The generic Lennard-Jones model needs independent validation for your material.', 'Model Lennard-Jones generik memerlukan validasi independen untuk material Anda.')}</p>}
  </>;
}
