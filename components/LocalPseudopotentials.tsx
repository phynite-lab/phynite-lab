'use client';

import { useLocale } from '@/app/locale-provider';
import { ssspLibraries, type PseudopotentialState } from '@/lib/research-modules';
import './local-pseudopotentials.css';

/** QE setup includes both libraries. The calculation still selects the exact UPFs. */
export function LocalPseudopotentials({ state }: { state: PseudopotentialState | null }) {
  const { t, intlLocale } = useLocale();
  return <section className="compute-pseudopotentials" aria-label={t('DFT pseudopotentials', 'Pseudopotential DFT')}>
    <p>{t('Quantum ESPRESSO includes both libraries. Your selected UPFs, model and cutoffs stay unchanged.', 'Quantum ESPRESSO menyertakan kedua pustaka. Pilihan UPF, model, dan cutoff Anda tetap sama.')}</p>
    {state ? ssspLibraries.map(library => {
      const item = state.libraries[library];
      return <div className="compute-pseudopotential-library" key={library}>
        <strong>SSSP PBE {library === 'precision' ? 'Precision' : 'Efficiency'} · {state.version}</strong>
        <small>{item.installed ? t(`${item.elements} elements verified`, `${item.elements} elemen terverifikasi`)
          : (item.downloadBytes / 1e6).toLocaleString(intlLocale, { maximumFractionDigits: 1 }) + ' MB'}</small>
        {item.error && <small role="alert">{item.error}</small>}
      </div>;
    }) : <p role="status">{t('Library status unavailable. Existing UPF uploads remain usable.', 'Status pustaka belum tersedia. UPF yang sudah diunggah tetap dapat digunakan.')}</p>}
    <p><a href="https://archive.materialscloud.org/records/rcyfm-68h65" target="_blank" rel="noreferrer">{t('SSSP source and licenses', 'Sumber dan lisensi SSSP')} ↗</a></p>
  </section>;
}
