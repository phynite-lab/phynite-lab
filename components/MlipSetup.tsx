'use client';
import { useEffect, useState } from 'react';
import { InstallationRing } from './InstallationRing';
import { useLocale } from '@/app/locale-provider';
import { localRequest } from '@/lib/local-api';
import { browserEnvironment, startBrowserPoll } from '@/lib/browser-poll';

type State = { ready: boolean; freeBytes: number; requiredFreeBytes: number; supportedPlatform: boolean; reason?: string; progress: { state: string; error?: string } };

export function MlipSetup({ disabled = false }: { disabled?: boolean }) {
  const { t, intlLocale } = useLocale();
  const [state, setState] = useState<State>();
  const [loadError, setLoadError] = useState('');
  const [installError, setInstallError] = useState('');
  const [license, setLicense] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    const stop = startBrowserPoll(async () => {
      try {
        const value = await localRequest<State>('mlip');
        if (live) { setState(value); setLoadError(''); }
      } catch (failure) {
        if (live) setLoadError((failure as Error).message);
        throw failure;
      }
    }, 3000, { ...browserEnvironment, active: () => !document.hidden });
    return () => { live = false; stop(); };
  }, []);
  const installing = state?.progress.state === 'installing';
  const eligible = state && !state.ready && state.supportedPlatform && state.freeBytes >= state.requiredFreeBytes;
  const canInstall = eligible && !disabled && !loadError && !busy && !installing && license;
  async function install() {
    if (!canInstall) return;
    setBusy(true); setInstallError('');
    try {
      await localRequest('mlip/install', 'POST', { acceptModelLicense: license });
      setLicense(false);
      window.dispatchEvent(new Event('phynite:compute-target-change'));
    } catch (failure) { setInstallError((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <div className="compute-pseudopotentials">
    <p>{t('MACE-MP-0b3 medium estimates energies and forces on CPU with float64 precision. It cannot predict band gaps or replace DFT validation.', 'MACE-MP-0b3 medium memperkirakan energi dan gaya pada CPU dengan presisi float64. Model ini tidak memprediksi band gap atau menggantikan validasi DFT.')}</p>
    <p>{t('MACE requires Quantum ESPRESSO from Tools and at least 4 GiB free. Phynite Lab keeps the packages, model checksum and license, and checks forces, periodicity, relaxation and cancellation before activation.', 'MACE memerlukan Quantum ESPRESSO dari Alat dan ruang kosong minimal 4 GiB. Phynite Lab menyimpan paket, checksum model, dan lisensi serta menguji gaya, periodisitas, relaksasi, dan pembatalan sebelum aktivasi.')}</p>
    {loadError ? <p role="alert">{loadError}</p> : <p role="status">{state?.ready ? t('Qualified on this computer', 'Terkualifikasi di komputer ini')
      : installing ? t('Installing and qualifying…', 'Memasang dan menguji…')
      : state ? state.reason || t('MACE has not been qualified on this computer.', 'MACE belum diuji di komputer ini.')
      : t('Reading setup status…', 'Membaca status setup…')}</p>}
    {installing && <InstallationRing />}
    {state && !state.ready && !installing && <>
      <p>{(state.freeBytes / 1024 ** 3).toLocaleString(intlLocale, { maximumFractionDigits: 1 })} GiB {t('free', 'tersedia')}{!state.supportedPlatform && ' — ' + t('Platform lock unavailable', 'Lock platform belum tersedia')}</p>
      {eligible && <>
        <p><a href="https://github.com/ACEsuit/mace-foundations/blob/main/LICENSE" target="_blank" rel="noreferrer">{t('Model license and source', 'Lisensi dan sumber model')} ↗</a></p>
        <label><input type="checkbox" checked={license} disabled={busy || disabled} onChange={event => setLicense(event.target.checked)} /> {t('I have reviewed the model MIT license', 'Saya telah meninjau lisensi MIT model')}</label>
        <button type="button" className="v6-button" disabled={!canInstall} onClick={install}>{t('Install and qualify MACE', 'Pasang dan uji MACE')}</button>
      </>}
    </>}
    {state?.progress.error && <p role="alert">{state.progress.error}</p>}
    {installError && <p role="alert">{installError}</p>}
  </div>;
}
