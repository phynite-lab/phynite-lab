export const settingsSections = [
  { id: 'profile', href: '/account', group: 'personal', en: 'Research profile', idn: 'Profil riset', keywords: 'name institution role email username nama institusi peran' },
  { id: 'appearance', href: '/account/appearance', group: 'device', en: 'Appearance & language', idn: 'Tampilan & bahasa', keywords: 'theme light dark language tema terang gelap bahasa' },
  { id: 'keyboard', href: '/account/keyboard', group: 'device', en: 'Keyboard shortcuts', idn: 'Pintasan keyboard', keywords: 'keyboard shortcut hotkey keys pintasan tombol' },
  { id: 'notifications', href: '/account/notifications', group: 'device', en: 'Notifications', idn: 'Notifikasi', keywords: 'email results jobs inbox notifications hasil pemberitahuan' },
  { id: 'compute', href: '/account/compute', group: 'research', en: 'Compute', idn: 'Komputasi', keywords: 'computer core cpu ram gpu vram resources cloud hardware duration komputer memori durasi sumber daya' },
  { id: 'account', href: '/account/account', group: 'personal', en: 'Account', idn: 'Akun', keywords: 'account cloud login logout identity plan akun cloud masuk keluar identitas paket' },
  { id: 'ai-agents', href: '/account/ai-agents', group: 'connections', en: 'AI agents', idn: 'Agen AI', keywords: 'external codex claude antigravity eksternal' },
  { id: 'skills', href: '/account/skills', group: 'connections', en: 'Skills', idn: 'Skill', keywords: 'agent personal library create write instructions custom guide pribadi buat instruksi panduan' },
  { id: 'tools', href: '/workspace?view=modules', group: 'connections', en: 'Tools', idn: 'Alat', keywords: 'modules modul solver runtimes install pasang quantum espresso lammps ovito boltztrap2' },
  { id: 'usage', href: '/account/usage', group: 'research', en: 'Usage', idn: 'Pemakaian', keywords: 'hours time runs receipts charge refund history jam waktu kalkulasi biaya riwayat' },
  { id: 'storage', href: '/account/storage', group: 'research', en: 'Storage', idn: 'Penyimpanan', keywords: 'files capacity quota trajectory figures data berkas kapasitas kuota' },
  { id: 'billing', href: '/billing', group: 'account', en: 'Billing', idn: 'Tagihan', keywords: 'quanta balance top up payments plans saldo pembayaran paket' },
  { id: 'privacy', href: '/account/privacy', group: 'account', en: 'Privacy & session', idn: 'Privasi & sesi', keywords: 'cookies analytics logout sign out security sesi keluar keamanan' },
] as const;

export type SettingsSection = typeof settingsSections[number]['id'];
export type AccountSection = Exclude<SettingsSection, 'billing' | 'tools'>;
export const settingsControls = [
  { section: 'profile', anchor: 'profile-photo', en: 'Profile photo', idn: 'Foto profil', keywords: 'avatar crop zoom rotate gambar foto' },
  { section: 'profile', anchor: 'research-identity', hostedOnly: true, en: 'Research identity', idn: 'Identitas riset', keywords: 'display name institution role area nama institusi bidang peran' },
  { section: 'profile', anchor: 'research-identity', localOnly: true, en: 'Research details', idn: 'Detail riset', keywords: 'display name institution role area nama tampilan institusi bidang peran' },
  { section: 'profile', anchor: 'sign-in-details', hostedOnly: true, en: 'Username & email', idn: 'Username & email', keywords: 'login sign in masuk nama pengguna' },
  { section: 'appearance', anchor: 'device-appearance', en: 'Device appearance', idn: 'Tampilan perangkat', keywords: 'theme light dark browser local tema terang gelap lokal' },
  { section: 'appearance', anchor: 'interface-language', en: 'Interface language', idn: 'Bahasa antarmuka', keywords: 'english indonesia browser bahasa' },
  { section: 'keyboard', anchor: 'keyboard-shortcuts', en: 'Keyboard shortcuts', idn: 'Pintasan keyboard', keywords: 'keyboard shortcut hotkey keys pintasan tombol' },
  { section: 'notifications', anchor: 'notifications', en: 'Email notifications', idn: 'Notifikasi email', keywords: 'jobs results inbox product language hasil pesan bahasa' },
  { section: 'compute', anchor: 'compute-defaults', hostedOnly: true, en: 'CPU, RAM & duration', idn: 'CPU, RAM & durasi', keywords: 'cpu core ram gpu vram cloud resource funding duration minutes hours dft memori inti menit jam perkiraan' },
  { section: 'compute', anchor: 'compute-defaults', hostedOnly: true, query: '?workload=md-simulation', en: 'MD simulation resources', idn: 'Resource simulasi MD', keywords: 'lammps cpu ram local simulasi lokal' },
  { section: 'compute', anchor: 'compute-defaults', hostedOnly: true, query: '?workload=md-analysis', en: 'MD analysis resources', idn: 'Resource analisis MD', keywords: 'ovito analysis cpu ram local analisis lokal' },
  { section: 'compute', anchor: 'your-computer', hostedOnly: true, en: 'Worker connection', idn: 'Koneksi worker', keywords: 'computer connect pair install komputer hubungkan pemasangan' },
  { section: 'compute', anchor: 'compute-defaults', localOnly: true, en: 'CPU, RAM & parallel jobs', idn: 'CPU, RAM & job paralel', keywords: 'computer capacity budget cores memory hardware memori inti komputer anggaran' },
  { section: 'compute', anchor: 'hpc-clusters', en: 'HPC Clusters', idn: 'Kluster HPC', keywords: 'hpc supercomputer slurm pbs cluster remote ssh brin mahameru node queue partition scratch' },
  { section: 'ai-agents', anchor: 'external-skills', localOnly: true, en: 'External coding agents', idn: 'Agen pemrograman eksternal', keywords: 'ai skills codex antigravity claude code install external pasang' },
  { section: 'account', anchor: 'account-billing', localOnly: true, en: 'Billing', idn: 'Tagihan', keywords: 'payment quanta storage balance saldo pembayaran penyimpanan' },
  { section: 'account', anchor: 'monitoring', localOnly: true, en: 'Live monitoring', idn: 'Pemantauan langsung', keywords: 'projects workspace proyek' },
  { section: 'account', anchor: 'account-identity', en: 'Phynite Cloud account', idn: 'Akun Phynite Cloud', keywords: 'account cloud login logout sync connect akun masuk keluar sinkronisasi koneksi' },
  { section: 'usage', anchor: 'recorded-compute', en: 'Run time & CPU-hours', idn: 'Waktu run & jam CPU', keywords: 'solver wall time hours elapsed waktu jam durasi' },
  { section: 'usage', anchor: 'job-receipts', en: 'Job charges & refunds', idn: 'Biaya job & refund', keywords: 'history ledger cost quanta riwayat biaya' },
  { section: 'storage', anchor: 'cloud-storage', en: 'Cloud storage & quota', idn: 'Penyimpanan cloud & kuota', keywords: 'categories capacity upload reservations files kategori kapasitas reservasi berkas' },
  { section: 'billing', anchor: 'payments', hostedOnly: true, en: 'Top up Quanta & buy storage', idn: 'Top-up Quanta & beli storage', keywords: 'balance payment purchase saldo pembayaran pembelian' },
  { section: 'privacy', anchor: 'privacy', en: 'Cookies & analytics', idn: 'Cookie & analytics', keywords: 'consent privacy tracking persetujuan privasi' },
  { section: 'privacy', anchor: 'current-session', en: 'Current session', idn: 'Sesi saat ini', keywords: 'sign out logout security keluar keamanan' },
] as const;

export function searchSettingsControls(query: string, mode: 'local' | 'hosted' = 'hosted') {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return settingsControls.filter(control => (mode === 'local' ? !('hostedOnly' in control) : !('localOnly' in control)) && terms.every(term => `${control.en} ${control.idn} ${control.keywords}`.toLocaleLowerCase().split(/[^a-z0-9]+/).some(word => word.startsWith(term)))).map(control => {
    const anchor = mode === 'local' && control.anchor === 'cloud-storage' ? 'local-storage' : control.anchor;
    const en = mode === 'local' && control.anchor === 'cloud-storage' ? 'Local storage & archives' : mode === 'local' && control.section === 'notifications' ? 'Device notifications' : control.en;
    const idn = mode === 'local' && control.anchor === 'cloud-storage' ? 'Penyimpanan lokal & arsip' : mode === 'local' && control.section === 'notifications' ? 'Notifikasi perangkat' : control.idn;
    const href = mode === 'local' && control.section === 'account'
      ? '/account' : settingsSections.find(section => section.id === control.section)!.href;
    return { ...control, en, idn, href: `${href}${mode !== 'local' && 'query' in control ? control.query : ''}#${anchor}` };
  });
}
export const accountLinks = [...settingsSections, { id: 'pricing', href: '/pricing', en: 'Pricing', idn: 'Harga' }, { id: 'guide', href: '/guide#account', en: 'Account guide', idn: 'Panduan akun' }] as const;
export function accountLinksFor() { return [...accountLinks]; }

const localSections = settingsSections.filter(section => section.id !== 'profile' && section.id !== 'billing')
  .map(section => section.id === 'account' ? {
    ...section, href: '/account', keywords: section.keywords + ' research profile profil riset display name email google photo foto institution role nama tampilan institusi peran',
  } : section);

export function searchSettingsSections(query: string, mode: 'local' | 'hosted' = 'hosted') {
  const terms = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
  const sections = mode === 'local' ? localSections : settingsSections.filter(section => !['ai-agents', 'skills', 'tools'].includes(section.id));
  return sections.filter(section => terms.every(term => `${section.en} ${section.idn} ${section.keywords}`.toLocaleLowerCase().includes(term)));
}

export function legacyAccountDestination(section: string, hash = '', mode: 'local' | 'hosted' = 'hosted') {
  if (mode === 'local') {
    if (section === 'account' || section === 'profile') return { pathname: '/account', hash };
    if (section === 'billing' || section === 'subscription') return { pathname: '/account', hash: '#account-billing' };
  }
  if (section === 'ai-providers' || (section === 'privacy' && hash === '#external-skills')) return { pathname: '/account/ai-agents', hash: '#external-skills' };
  if (section === 'computer') return { pathname: '/account/compute', hash: hash || '#your-computer' };
  if (section === 'preferences') return { pathname: hash === '#notifications' ? '/account/notifications' : hash === '#privacy' ? '/account/privacy' : '/account/appearance', hash };
  if (section === 'subscription') return { pathname: '/billing', hash };
  return null;
}

// Preserve bookmarks from the old local all-in-one Compute page.
export function localSetupDestination(hash: string) {
  switch (hash) {
    case '#materials-project': return '/workspace?view=materials&tab=materials-project';
    case '#pseudopotentials':
    case '#mlip': return '/workspace?view=modules&module=qe' + hash;
    case '#runtime':
    case '#your-computer': return '/workspace?view=modules&tab=runtimes';
    case '#cloud-compute': return '/workspace?view=compute&source=cloud';
    default: return null;
  }
}
