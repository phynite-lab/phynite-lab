'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Blocks, BookOpen, Database, Folder, Workflow } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { GoogleConnection } from '@/app/local/cloud-connection';
import type { PhyniteSession } from '@/app/auth-client';
import { ExternalSkills } from './ExternalSkills';
import { BrandLockup } from './BrandLockup';

export function ResearchWelcome({ cloud }: { cloud: NonNullable<PhyniteSession['cloud']> }) {
  const { t } = useLocale();
  return <main className="v6-welcome">
    <BrandLockup />
    <p>{t('Your research, on this computer.', 'Riset Anda, di komputer ini.')}</p>
    {cloud.configured ? <GoogleConnection configured reconnect={cloud.reconnectRequired} welcome /> :
      <p role="alert">{t('Google sign-in is unavailable in this build. Install the official Phynite Lab package to continue.', 'Login Google tidak tersedia di versi ini. Pasang paket resmi Phynite Lab untuk melanjutkan.')}</p>}
    <footer>{['terms', 'privacy', 'contact'].map((page, index) =>
      <a key={page} href={'https://phynitelab.com/' + page} target="_blank" rel="noopener noreferrer">{[t('Terms','Ketentuan'), t('Privacy','Privasi'), t('Contact','Kontak')][index]}</a>)}</footer>
  </main>;
}

const seen = new Set<string>();
export function ResearchTour({ owner, replay, onDismiss }: { owner: string; replay: boolean; onDismiss: () => void }) {
  const { t } = useLocale();
  const key = 'phynite:tour:v6:' + owner;
  const [step, setStep] = useState<number | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (!replay && seen.has(key)) return;
    try { if (!replay && localStorage.getItem(key) === 'done') return; } catch { /* Use session memory. */ }
    let active = true;
    queueMicrotask(() => { if (active) setStep(0); });
    return () => { active = false; dialog.close(); };
  }, [key, replay]);
  useEffect(() => {
    if (step === null) return;
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [step]);
  const finish = () => {
    seen.add(key);
    try { localStorage.setItem(key, 'done'); } catch { /* Can still dismiss the tour. */ }
    ref.current?.close();
    setStep(null);
    onDismiss();
  };
  const steps = [
    [Folder, t('Start with a project','Mulai dengan proyek'), t('Choose New project to open a blank Canvas. Your files stay on this computer until you explicitly share them.', 'Pilih Proyek baru untuk membuka Canvas kosong. Berkas tetap di komputer ini hingga Anda memilih untuk membagikannya.')],
    [Database, t('Check your structure','Periksa struktur'), t('In Materials, review atoms and cell parameters before using a structure in a calculation.', 'Di Material, periksa atom dan parameter sel sebelum melakukan kalkulasi.')],
    [Blocks, t('Choose your modules','Pilih modul'), t('Open Modules to check which solvers are ready. Existing work remains accessible even when a runtime is missing.', 'Buka Modul untuk memeriksa solver yang siap. Proyek lama tetap tersedia saat runtime belum ada.')],
    [Workflow, t('Connect nodes on Canvas','Hubungkan node di Canvas'), t('Add a node, drag between compatible ports, then review the run and its compute target.', 'Tambah node, tarik di antara port yang cocok, lalu tinjau eksekusi dan target komputasi.')],
    [BookOpen, t('Keep a Labbook','Catat di Labbook'), t('Record questions and decisions alongside your projects. Reopen this tour from the graduation cap in the sidebar.', 'Catat pertanyaan dan keputusan untuk proyek Anda. Ulangi tur lewat ikon topi wisuda di sidebar.')],
  ] as const;
  const [Icon, title, copy] = steps[step ? step - 1 : 0];
  return <dialog className="v6-tour" data-agents={step === 0} ref={ref} aria-labelledby="v6-tour-title" onCancel={finish}>
    {step !== null && <>
      {step > 0 && <header><Icon size={18} /><span>{step} / {steps.length}</span></header>}
      <section key={step}>
        {step === 0 && <span className="phynite-logo-mark" aria-hidden="true" />}
        <h2 ref={heading} tabIndex={-1} id="v6-tour-title" aria-describedby="v6-tour-copy">
          {step === 0 ? t('Choose your coding agents', 'Pilih agen pemrograman Anda') : title}
        </h2>
        <p id="v6-tour-copy">{step === 0 ?
          t('Optionally install the Phynite Lab skill for the agents you use. This text guide grants no access to your projects.',
            'Jika diinginkan, pasang skill Phynite Lab untuk agen Anda. Panduan teks ini tidak memberi akses ke proyek Anda.') : copy}</p>
        {step === 0 && <ExternalSkills onContinue={() => setStep(1)} />}
      </section>
      <footer>
        <button type="button" className="v6-button" onClick={finish}>{t('Skip tour', 'Lewati tur')}</button>
        {step > 0 && <>
          <button type="button" className="v6-button" onClick={() => setStep(step - 1)}><ArrowLeft/>{t('Back','Kembali')}</button>
          <button type="button" className="v6-button" onClick={() => step === steps.length ? finish() : setStep(step + 1)}>
            {step === steps.length ? t('Finish','Selesai') : t('Next','Lanjut')}<ArrowRight/>
          </button>
        </>}
      </footer>
    </>}
  </dialog>;
}
