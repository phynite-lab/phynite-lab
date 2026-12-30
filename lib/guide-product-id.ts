import type { GuideSection } from './guide-content.ts';

export const productGuideSectionsId: GuideSection[] = [
  {
    id: 'npm-local-app', group: 'Instal & perbarui', title: 'Instal, perbarui, dan diagnosis aplikasi npm',
    intro: 'Aplikasi npm menjalankan DFT, MD, dan analisis di komputer Anda. Profil utama Research memerlukan akun Phynite Lab. Gunakan phynite-lab --local untuk profil offline yang terpisah. Kedua profil dapat berjalan tanpa Docker, kode sumber, atau Python global.',
    blocks: [
      { title: 'Instal dan jalankan', visuals: [{ kind: 'screenshot', src: '/docs/guide/onboarding-workspace-desktop-dark.png', alt: 'Daftar proyek di profil offline', caption: 'Gunakan phynite-lab --local untuk membuka profil ini tanpa login.' }, { kind: 'icon', src: '/brand/phynite-mark-dark.png', alt: 'Logo Phynite Lab', caption: 'Launcher lokal membuka workspace di komputer Anda.' }], code: 'npm install -g phynite-lab@latest\nphynite-lab', paragraphs: [
        'Panduan ini membahas phynite-lab@{{LOCAL_NPM_VERSION}}. Gunakan Node.js dengan versi yang memenuhi {{NODE_REQUIREMENT}}. npm memasang launcher dan paket aplikasi native opsional yang sesuai dengan OS serta CPU.',
        'Pastikan optional dependencies npm tidak dinonaktifkan. Jika paket dipasang dengan --omit=optional atau paket platform dihapus, launcher menampilkan error runtime yang hilang dan tidak diam-diam memakai fixture development.',
        'Jalankan phynite-lab untuk membuka Research di port loopback 3024. Perintah phynite-lab --research adalah alias untuk profil yang sama di ~/.phynite-lab-research.',
        'Pilih Hubungkan ke Phynite Lab dan biarkan tab lokal tetap terbuka. Di browser, login dengan Google di phynitelab.com jika diminta. Masukkan kode dari aplikasi dalam lima menit dan setujui komputer ini dengan akun Phynite Lab Anda. Tur pengenalan menjelaskan workspace dan menawarkan panduan opsional untuk agen eksternal.',
        'Login tidak mengunggah proyek, mengaktifkan Cloud Sync, atau memulai pemantauan. Saat Anda keluar, Research terkunci sampai Anda login kembali dengan akun yang sama. Data tetap tersimpan di komputer.',
        'Jalankan phynite-lab --local untuk membuka profil offline lama di port loopback 3000. Proyek dan instalasi solver tetap di ~/.phynite-lab, terpisah dari Research. Kedua profil tidak saling mengimpor data secara otomatis.',
      ] },
      { title: 'Platform yang didukung', table: { headings: ['Platform', 'Paket/runtime', 'Catatan'], rows: [
        ['macOS Apple Silicon', 'darwin-arm64', 'Paket native arm64.'],
        ['Linux ARM64', 'linux-arm64', 'Memerlukan glibc >=2.39 dan user namespace yang tersedia.'],
        ['Linux x64', 'linux-x64', 'Memerlukan glibc >=2.39 (seperti Ubuntu 24.04+, Arch Linux) dan user namespace yang tersedia.'],
        ['Windows', 'WSL2 linux-x64', 'Jalankan npm dan phynite-lab di dalam WSL2; solver native Windows tidak dipasang.'],
      ] }, note: 'Paket mendeklarasikan target darwin/linux dan arm64/x64. Platform didukung setelah runtime native, probe isolasi, dan pemeriksaan scientific-nya lulus; tersedianya paket saja bukan bukti kualifikasi.' },
      { title: 'Perintah launcher dan identitas workspace', code: 'phynite-lab status\nphynite-lab doctor\nphynite-lab stop\nphynite-lab --local --no-open --port 3000 --data-dir /path/to/workspace', paragraphs: [
        'Perintah biasa menjalankan service di foreground. --no-open mencetak URL loopback tanpa membuka browser. --port meminta port tertentu; bila sudah dipakai, launcher memilih port loopback yang tersedia dan mencetak origin aktual. --data-dir memberi setiap workspace database, project, runtime, dan log sendiri.',
        'status melaporkan instance sehat untuk data directory tersebut. stop meminta instance workspace berhenti dengan tertib. doctor memeriksa identitas distribusi, kesiapan service, path data, dan diagnosis startup. Menjalankan workspace yang sama lagi memakai instance sehat yang ada, bukan membuat duplikat.',
        'Untuk profil offline, tambahkan --local pada setiap perintah, misalnya phynite-lab status --local. Gunakan --data-dir yang sama jika memilih lokasi khusus. Gunakan folder kosong untuk profil Research baru. Folder Research tidak dapat dibuka dengan --local.',
        'Untuk mengaktifkan pemantauan, buka Pengaturan → Akun di aplikasi. Pilih workspace tujuan dan proyek. Tinjau metadata yang dibagikan, lalu konfirmasi pilihan. Pemasangan skill tidak mengaktifkan pemantauan.',
      ] },
      { title: 'Perbarui tanpa menghapus project', code: 'npm install -g phynite-lab@latest\nphynite-lab --version', steps: [
        'Selesaikan atau batalkan job aktif lalu hentikan instance.',
        'Jalankan perintah update npm dari instalasi Node yang sama dengan pemilik paket global.',
        'Buka kembali aplikasi dan periksa kesiapan solver di Alat → Runtimes.',
        'Jika aplikasi gagal dibuka, jalankan phynite-lab doctor untuk Research atau phynite-lab doctor --local untuk profil offline. Periksa log di folder data yang dipilih. Instalasi ulang mempertahankan kedua profil.',
      ], paragraphs: [
        'Aplikasi lokal dapat menampilkan notifikasi update setelah memeriksa https://registry.npmjs.org/phynite-lab/latest. Pemeriksaan berhasil disimpan maksimal enam jam; response tidak tersedia atau tidak valid dicoba lagi sekitar lima menit. Pemeriksaan tidak mengirim data project atau kredensial, tidak memasang update otomatis, dan tidak memblokir pekerjaan lokal saat offline.',
      ] },
      { title: 'Perbaikan startup npm yang umum', table: { headings: ['Gejala', 'Periksa'], rows: [
        ['Versi Node ditolak', 'Jalankan node --version dan gunakan versi Node.js yang memenuhi {{NODE_REQUIREMENT}}.'],
        ['Paket runtime hilang', 'Pasang ulang dengan optional dependencies aktif dan cek target paket melalui doctor.'],
        ['Port sudah dipakai', 'Gunakan --no-open, ikuti port yang dicetak, atau pilih --port yang kosong.'],
        ['Project tidak terlihat', 'Gunakan phynite-lab --local untuk proyek offline lama. Jika memakai lokasi khusus, periksa profil dan --data-dir.'],
        ['Service berhenti saat startup', 'Jalankan status dan doctor lalu baca logs/<service>.log di data directory.'],
        ['Update tidak tersedia', 'Lanjutkan offline, cek npm/jaringan nanti, lalu coba lagi; notifikasi bersifat informatif.'],
      ] }, links: [{ label: 'Referensi distribusi lokal', href: '/id/guide/local-compute' }, { label: 'Pemecahan masalah dan pemulihan', href: '/id/guide/troubleshooting' }] },
    ],
  },
  {
    id: 'ai-providers', group: 'Skill eksternal', title: 'Menggunakan Phynite Lab dengan agen AI eksternal',
    intro: 'Skill phynite-lab berisi panduan teks opsional untuk Codex, Claude Code, atau Antigravity. Ajukan pertanyaan di agen eksternal. Semua alat ilmiah bisa digunakan tanpa memasang skill.',
    blocks: [
      { title: 'Pasang skill di komputer ini', steps: [
        'Buka tur pengenalan atau pilih Pengaturan → Agen AI. Di Pengaturan, baca panduan bawaan dan periksa lokasi tujuan untuk agen Anda.',
        'Di tur, pilih agen lalu tekan Pasang pilihan. Di Pengaturan, pilih Pasang di samping setiap agen. Phynite Lab menulis berkas SKILL.md di folder skill terpilih. Alat lain juga dapat membaca folder bersama Codex.',
        'Buka agen secara terpisah dan periksa apakah phynite-lab muncul di daftar skill. Kelola login dan izin di agen tersebut.',
      ], links: [{ label: 'Agen AI', href: '/account/ai-agents#external-skills' }] },
      { title: 'Tinjau rencana kalkulasi', paragraphs: [
        'Di agen eksternal, tanyakan kepada skill phynite-lab node Canvas apa saja yang dibutuhkan untuk menghitung density of states. Sebutkan alat yang tersedia dan uji konvergensi yang sudah dilakukan.',
        'Bandingkan saran tersebut dengan struktur, satuan input, dan pengaturan solver yang sebenarnya. Periksa target komputasi sebelum menjalankan kalkulasi di Phynite Lab.',
        'Pemasangan skill tidak mengonfigurasi MCP, memberi akses ke proyek atau eksekusi, maupun mengunggah berkas. Periksa izin yang sudah dimiliki agen sebelum membagikan data riset.',
      ] },
      { title: 'Periksa status pemasangan', bullets: [
        'Buka detail agen untuk menyalin lokasi berkas. Muat ulang status untuk memeriksa kembali foldernya.',
        'Anda dapat menonaktifkan panduan yang cocok dan mengaktifkannya kembali nanti. Phynite Lab membiarkan berkas yang telah disunting tetap utuh. Kelola izin akses data di agen eksternal.',
        'Terpasang berarti berkas panduan cocok dengan versi ini. Status ini tidak memverifikasi agen eksternal atau runtime ilmiah.',
        'Terpakai berarti folder atau berkas yang sudah ada dibiarkan utuh. Periksa isinya sebelum menentukan langkah berikutnya.',
        'Tak tersedia berarti pemasang tidak dapat menggunakan lokasi ini dengan aman. Anda dapat melewati langkah ini dan tetap bekerja secara lokal.',
      ] },
      { title: 'Kelola skill ilmu material', steps: [
        'Buka Pengaturan → Skill. Gunakan pencarian dan filter di pustaka lokal untuk menemukan skill bawaan seperti pemeriksaan konvergensi. Baca petunjuknya sebelum mengaktifkan skill.',
        'Untuk membuat skill pribadi, masukkan nama, deskripsi singkat, dan instruksi. Misalnya, minta agen memeriksa lintasan pengambilan sampel, acuan energi, dan checksum pseudopotensial untuk struktur pita. Jangan sertakan kredensial atau data pribadi.',
        'Skill yang Anda simpan tetap di pustaka lokal. Tiap skill memiliki satu sakelar untuk Codex, Claude Code, dan Antigravity sekaligus. Nyalakan sakelar untuk memasang instruksi yang sama di ketiga folder agen. Langkah ini tidak mengunggah proyek, membuka obrolan, atau menjalankan solver.',
        'Nonaktifkan skill pribadi untuk semua agen dengan sakelar yang sama sebelum mengedit atau menghapusnya. Nyalakan kembali sakelar untuk memasang versi baru. Salinan nonaktif tetap tersimpan di disk setelah penghapusan. Phynite Lab membiarkan berkas yang diubah di luar aplikasi tetap utuh.',
      ], links: [{ label: 'Skill', href: '/account/skills' }] },
    ],
  },
  {
    id: 'cloud-sync', group: 'Phynite Cloud', title: 'Phynite Cloud, Cloud Sync, dan compute online',
    intro: 'Research terbuka setelah Anda menghubungkan komputer ini ke akun Phynite Lab Anda. Pemantauan bersifat opsional. Login tidak mengunggah file, memulai Cloud Sync, atau memindahkan proyek offline lama.',
    blocks: [
      { title: 'Lokal, Cloud Sync, dan compute cloud', visuals: [{ kind: 'screenshot', src: '/docs/guide/cloud-account-desktop-dark.png', alt: 'Halaman pengaturan akun Phynite Cloud', caption: 'Login Cloud terpisah dari komputasi lokal.' }, { kind: 'diagram', src: '/brand/phynite-mark-light.png', alt: 'Logo koneksi Phynite Cloud', caption: 'Layanan Cloud adalah koneksi opsional di atas pekerjaan lokal.' }], table: { headings: ['Pilihan', 'Yang terjadi'], rows: [
        ['phynite-lab --local', 'Profil offline terbuka tanpa login. Proyek, input, hasil, dan runtime tersimpan di folder profil ini.'],
        ['Research', 'Setelah menghubungkan komputer ini, tinjau workspace dan proyek di Pengaturan → Akun sebelum mengaktifkan pemantauan. Keluar dari akun mengunci profil dan menjeda pelaporan.'],
        ['Cloud Sync', 'Diaktifkan per project setelah meninjau cakupan, ukuran, dan kuota. Revision serta artefak project yang diizinkan disinkronkan.'],
        ['Komputasi → Phynite Cloud', 'Komputasi cloud tidak tersedia di Research. Pada profil yang memiliki akses, tinjau input dan dependensi job sebelum transfer. Eksekusi cloud tidak mengubah pengaturan sinkronisasi proyek.'],
      ] } },
      { title: 'Siklus sync dan konflik', steps: [
        'Langkah ini berlaku untuk koneksi Cloud Sync yang sudah ada di Pengaturan → Akun. Membuka profil Research yang terpisah tidak mengaktifkan Cloud Sync.',
        'Buka kontrol sync project, tinjau file, ukuran, kuota, dan retensi yang ditampilkan, lalu aktifkan Cloud Sync secara eksplisit.',
        'Tunggu outbox persisten selesai. Transfer terputus dapat dilanjutkan dengan checksum; revision Cloud baru diterbitkan setelah seluruh artefak snapshot diverifikasi.',
        'Jika perangkat lain mengubah project, bandingkan revision lokal dan Cloud sebelum memilih pakai lokal, pakai Cloud, atau simpan sebagai salinan.',
        'Gunakan Trash untuk penghapusan Cloud. Tombstone dan masa retensi melindungi salinan Cloud; mematikan sync mempertahankan dua salinan, sedangkan logout menghentikan sync tanpa menghapus data lokal.',
      ] },
      { title: 'Batas akun dan billing', paragraphs: [
        'Antrean sync dan mapping akun terikat pada akun Cloud yang sedang login. Berganti akun tidak melanjutkan upload milik akun lain.',
        'Buka Pengaturan → Akun → Tagihan untuk melihat saldo Quanta dan penyimpanan di Research. Kuota dan retensi cloud terpisah dari ruang disk lokal. Pembelian tidak menjalankan job secara otomatis.',
        'MD Cloud belum tersedia sampai service yang didukung muncul di katalog aktif. Jangan menyimpulkan ketersediaannya dari runtime MD lokal.',
      ], links: [{ label: 'Pengaturan akun', href: '/account' }, { label: 'Pemakaian dan kuota', href: '/account/usage' }] },
    ],
  },
  {
    id: 'storage-backup', group: 'Storage & backup', title: 'Storage, ekspor, backup, dan state QE besar',
    intro: 'Storage lokal adalah disk yang tersedia untuk workspace terpilih. Storage Cloud adalah layanan akun dengan kuota dan retensi sendiri.',
    blocks: [
      { title: 'Yang diukur Storage lokal', table: { headings: ['Dihitung', 'Di luar inventaris project'], rows: [
        ['Struktur, input, konfigurasi, hasil selesai, trajectory, dan arsip project yang terinventarisasi.', 'Metadata SQLite, file instalasi solver/runtime, log worker, cache browser, dan file lain di disk.'],
        ['State intermediate yang dipertahankan sebagai artefak project.', 'Ruang kosong sistem operasi dan data aplikasi lain.'],
      ] }, paragraphs: ['Research menyimpan data di ~/.phynite-lab-research. Profil --local memakai ~/.phynite-lab. Gunakan --data-dir untuk memilih lokasi khusus. Mode lokal tidak memiliki kuota tetap 10 GiB dan tidak menghapus artefak otomatis setelah tujuh hari; ruang disk kosong adalah batas praktisnya.'] },
      { title: 'File intermediate dan wavefunction QE', bullets: [
        'Pengaturan disk_io dan state sementara dapat jauh lebih besar daripada ringkasan SCF akhir.',
        'Data wavefunction dan tmp mungkin diperlukan untuk band, DOS, fonon, workflow projected, checkpoint, atau interoperabilitas eksternal.',
        'Jangan menghapus state intermediate sebelum semua workflow lanjutan selesai. Simpan input eksak, identitas dan checksum pseudopotensial, provenance, serta artefak state bersama-sama.',
        'Wannier90 adalah workflow eksternal/manual kecuali ada integrasi native yang didokumentasikan terpisah; ikuti kebutuhan handoff resminya.',
      ], links: [{ label: 'Dokumentasi Quantum ESPRESSO', href: 'https://www.quantum-espresso.org/documentation/' }, { label: 'Dokumentasi Wannier90', href: 'https://wannier.org/documentation/' }] },
      { title: 'Ekspor, impor, dan backup', steps: [
        'Ekspor arsip project dari Pengaturan → Penyimpanan sebelum memindahkan workspace atau melakukan perubahan destruktif.',
        'Simpan cadangan kedua di luar folder data aktif, termasuk input eksak, identitas/checksum potential, provenance, dan state intermediate yang diperlukan workflow lanjutan.',
        'Impor ke data directory baru terlebih dahulu dan periksa struktur, konfigurasi, hasil, serta checksum sebelum mengganti salinan kerja.',
        'Gunakan Source package untuk figur; itu tidak menggantikan arsip project atau backup runtime solver.',
      ], links: [{ label: 'Pengaturan penyimpanan', href: '/account/storage' }] },
    ],
  },
  {
    id: 'settings-reference', group: 'Pengaturan & preferensi', title: 'Pengaturan, preferensi, akun, dan pemakaian',
    intro: 'Pengaturan memisahkan preferensi perangkat, compute scientific, status akun Cloud, pemakaian, storage, dan privasi.',
    blocks: [
      { title: 'Memilih halaman yang tepat', table: { headings: ['Halaman', 'Fungsi', 'Tempat tersimpan'], rows: [
        ['Tampilan & bahasa', 'Tema, aksen, kepadatan, ukuran teks, reduced motion, dan bahasa.', 'Browser/perangkat ini.'],
        ['Pintasan keyboard', 'Binding aplikasi yang didukung.', 'Browser/perangkat ini.'],
        ['Notifikasi', 'Alert job/runtime dan izin desktop.', 'Browser/perangkat ini; delivery hosted mengikuti akun.'],
        ['Pengaturan → Komputasi', 'Batas CPU, RAM, dan job paralel serta profil kluster HPC.', 'Workspace lokal.'],
        ['Alat', 'Pasang solver, periksa ketersediaan runtime, dan kelola pseudopotensial.', 'Workspace lokal.'],
        ['Material → Materials Project', 'Atur atau uji API key Materials Project.', 'Penyimpanan kredensial sistem operasi bila tersedia, atau sesi saat ini.'],
        ['Komputasi → Phynite Cloud', 'Periksa ketersediaan komputasi jarak jauh dan tinjau transfer job.', 'Akun Cloud bila tersedia.'],
        ['Agen AI', 'Pasang, nonaktifkan, atau aktifkan kembali panduan Phynite Lab.', 'Folder skill lokal yang dipilih.'],
        ['Skill', 'Telusuri atau buat skill, lalu aktifkan atau nonaktifkan tiap skill untuk semua agen sekaligus.', 'Pustaka lokal dan ketiga folder agen.'],
        ['Akun', 'Nama, foto, detail riset, pemantauan, tagihan, dan opsi keluar.', 'Foto dikelola di Research. Nama tampilan dan detail riset tetap di komputer ini.'],
        ['Pemakaian', 'Job ilmiah yang tercatat.', 'Catatan eksekusi.'],
        ['Penyimpanan / Privasi', 'Inventaris project, arsip, session, dan batas data lokal.', 'Workspace lokal dan browser.'],
      ] } },
      { title: 'Tema, notifikasi, dan pintasan', paragraphs: [
        'Perubahan Appearance langsung berlaku dan tetap device-only kecuali halaman secara eksplisit menawarkan default akun Cloud. Light, dark, system, aksen, kepadatan, ukuran teks kode, reduced motion, dan bahasa dapat diatur terpisah.',
        'Preferensi notifikasi mengatur alert job/runtime lokal dan izin browser. Preferensi itu tidak membuat session Cloud atau mengunggah project.',
        'Perubahan keyboard berlaku untuk binding aplikasi yang didukung pada browser ini. Shortcut browser dan sistem operasi dapat tetap mengambil alih.',
      ] },
      { title: 'Akun Anda di komputer ini', paragraphs: [
        'Buka Pengaturan → Akun dan pilih Edit di samping Detail riset. Nama tampilan awal mengikuti akun Google Anda. Ketik nama yang ingin Anda gunakan di aplikasi.',
        'Anda juga bisa mengubah institusi, peran, dan bidang riset. Pilih Simpan perubahan. Perubahan hanya berlaku di komputer ini. Profil Google dan Research Anda tetap sama.',
        'Di desktop, pilih Ganti foto untuk membuka Research dan memperbarui foto di menu akun dan workspace Pribadi.',
        'Di halaman yang sama, Anda dapat mengatur pemantauan, membuka Tagihan, atau memilih Keluar. Saat Anda keluar, Research terkunci dan proyek tetap tersimpan. Workspace --local yang terpisah dapat dibuka tanpa akun.',
        'Kelola akun agen eksternal di agen masing-masing.',
      ] },
    ],
  },
];
