'use client';

import { useLocale } from '@/app/locale-provider';
import './installation-ring.css';

export function InstallationRing({ percent, stage, stop }: { percent?: number; stage?: string; stop?: () => void }) {
  const { t } = useLocale();
  const label = t('Stop download', 'Hentikan unduhan');
  return <span className="tool-ring">
    <svg viewBox="0 0 28 28" width="28" height="28" role="progressbar" aria-label={t('Tool installation', 'Pemasangan alat')}
      aria-valuenow={percent} aria-valuetext={stage} data-busy={percent === undefined} fill="none" stroke="currentColor">
      <circle cx="14" cy="14" r="12" opacity=".18" />
      <circle cx="14" cy="14" r="12" pathLength="100" strokeDasharray="100" strokeDashoffset={100 - (percent ?? 28)}
        strokeLinecap={percent === 0 ? 'butt' : 'round'} transform="rotate(-90 14 14)" />
    </svg>
    {stop && <button type="button" aria-label={label} onClick={stop} />}
  </span>;
}
