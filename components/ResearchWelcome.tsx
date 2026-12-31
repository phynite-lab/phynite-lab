'use client';

import { useEffect, useRef } from 'react';
import { GuidedTour, type useGuidedTour } from './GuidedTour';
import { useLocale } from '@/app/locale-provider';
import { DeviceConnection } from '@/app/local/cloud-connection';
import type { PhyniteSession } from '@/app/auth-client';
import { ExternalSkills } from './ExternalSkills';
import { BrandLockup } from './BrandLockup';

export function ResearchWelcome({ cloud }: { cloud: NonNullable<PhyniteSession['cloud']> }) {
  const { t } = useLocale();
  return <main className="v6-welcome">
    <BrandLockup />
    {cloud.configured ? <DeviceConnection configured reconnect={cloud.reconnectRequired} welcome /> :
      <p role="alert">{t('Device connection is unavailable in this build. Install the official Phynite Lab package to continue.', 'Koneksi perangkat tidak tersedia di versi ini. Pasang paket resmi Phynite Lab untuk melanjutkan.')}</p>}
    <footer>{['terms', 'privacy', 'contact'].map((page, index) =>
      <a key={page} href={'https://phynitelab.com/' + page} target="_blank" rel="noopener noreferrer">{[t('Terms','Ketentuan'), t('Privacy','Privasi'), t('Contact','Kontak')][index]}</a>)}</footer>
  </main>;
}

type Tour = ReturnType<typeof useGuidedTour>;

export function ResearchTour({ tour, connected }: { tour: Tour; connected: boolean }) {
  const { t } = useLocale();
  if (tour.index === -1) return <AgentSetup tour={tour} />;
  return <GuidedTour tour={tour} localize={t} steps={[
    { target: '.v6-switch > button', title: t('Choose a workspace', 'Pilih workspace'),
      copy: connected ? t('Switch workspaces here. Your team sees the project name, Canvas layout and verified results. Files stay local.',
        'Pilih workspace di sini. Tim melihat nama proyek, tata letak Canvas dan hasil terverifikasi. Berkas tetap lokal.')
        : t('Your local projects stay on this computer. Use this menu to open Research for personal or team workspaces.',
          'Proyek lokal tetap di komputer ini. Buka Research dari menu ini untuk menggunakan workspace pribadi atau tim.') },
    { target: '[data-tour="modules"]', title: t('Choose your tools', 'Pilih alat riset'),
      copy: t('Open Tools to install a solver and its dependencies. Canvas offers compatible nodes when their tools are ready.',
        'Buka Alat untuk memasang solver dan dependensinya. Canvas menampilkan node yang kompatibel setelah alat siap.') },
    { target: '[data-tour="create"], [data-tour="projects"]', title: t('Connect your first nodes', 'Hubungkan node pertama'),
      copy: t('Create or open a project. On Canvas, press N to add a node, then drag from an output to a compatible input.',
        'Buat atau buka proyek. Di Canvas, tekan N untuk menambah node, lalu tarik dari output ke input yang cocok.') },
    { target: '[data-tour="labbook"]', title: t('Trace a decision', 'Telusuri keputusan'),
      copy: t('Open Literature in Labbook to check a paper. Save a citation and your reason for using it alongside the local project.',
        'Buka Literatur di Labbook untuk memeriksa artikel. Simpan sitasi dan alasan pemilihannya bersama proyek lokal.') },
    { target: '.v6-account .lab-account-toggle, .v6-account .lab-local-connection-actions a', title: t('Control what leaves this device', 'Atur data yang dibagikan'),
      copy: connected ? t('Open Settings to select monitored projects. Review the workspace before sharing progress or new prompts.',
        'Buka Pengaturan untuk memilih proyek yang dipantau. Periksa workspace sebelum membagikan progres atau prompt baru.')
        : t('You can work offline. Sign in to Research to choose which projects to monitor. Sharing new prompts is optional.',
          'Anda dapat bekerja luring. Masuk ke Research untuk memilih proyek yang dipantau. Berbagi prompt baru bersifat opsional.') },
  ]} />;
}

function AgentSetup({ tour }: { tour: Tour }) {
  const { t } = useLocale();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="v6-tour" data-agents="true" ref={ref} aria-labelledby="v6-tour-title" onCancel={tour.stop}>
    <section>
      <span className="phynite-logo-mark" aria-hidden="true" />
      <h2 id="v6-tour-title">{t('Choose your coding agents', 'Pilih agen pemrograman Anda')}</h2>
      <p>{t('Optionally install the Phynite Lab skill for the agents you use. This text guide grants no access to your projects.',
        'Jika diinginkan, pasang skill Phynite Lab untuk agen Anda. Panduan teks ini tidak memberi akses ke proyek Anda.')}</p>
      <ExternalSkills onContinue={() => tour.move(0)} />
    </section>
    <footer><button type="button" className="v6-button" onClick={tour.stop}>{t('Skip tour', 'Lewati tur')}</button></footer>
  </dialog>;
}
