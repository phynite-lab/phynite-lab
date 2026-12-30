import type { GuideSection } from './guide-content.ts';
import type { Locale } from './locale.ts';
import { guidePath } from './guide-routing.ts';
import { personalComputeCommand, personalComputeLogs } from './personal-compute.ts';

export function localComputeGuide(locale: Locale): GuideSection {
  const t = (en: string, id: string) => locale === 'id' ? id : en;
  return {
    id: 'local-compute',
    group: t('Compute paths', 'Jalur compute'),
    title: t('Local npm compute and hosted workers', 'Compute npm lokal dan worker hosted'),
    intro: t(
      'The npm app runs DFT, MD and analysis through native runtimes. Connect this computer to your Phynite Lab account for Research or run phynite-lab --local for offline work. Install solvers in Tools and set resource limits in Settings → Compute. The Settings → Tools shortcut opens the same workspace catalog. The hosted worker has a separate setup.',
      'Aplikasi npm menjalankan DFT, MD, dan analisis melalui runtime native. Hubungkan komputer ini ke akun Phynite Lab Anda untuk membuka Research atau jalankan phynite-lab --local untuk bekerja offline. Pasang solver di Alat dan atur batas sumber daya di Pengaturan → Komputasi. Pintasan Pengaturan → Alat membuka katalog yang sama di workspace. Worker hosted memiliki alur penyiapan tersendiri.',
    ),
    blocks: [
      {
        title: t('Choose the execution path', 'Pilih jalur eksekusi'),
        table: {
          headings: [t('Path', 'Jalur'), t('Needs', 'Kebutuhan'), t('Data behavior', 'Perilaku data')],
          rows: [
            [t('Your computer / npm app', 'Komputer Anda / aplikasi npm'), t('Node.js, native runtime, potentials, and isolation probe.', 'Node.js, runtime native, potential, dan probe isolasi.'), t('Projects and results stay in the selected local data directory.', 'Project dan hasil tetap di data directory lokal yang dipilih.')],
            [t('Hosted personal worker', 'Personal worker hosted'), t('Cloud login, paired worker, and the hosted worker requirements.', 'Login Cloud, worker berpasangan, dan kebutuhan worker hosted.'), t('Submitted project/job artifacts follow the hosted account and retention rules.', 'Artefak project/job mengikuti akun dan aturan retensi hosted.')],
            [t('Phynite Cloud compute', 'Compute Phynite Cloud'), t('Cloud account, supported catalog, quota, and transfer review.', 'Akun Cloud, katalog yang didukung, kuota, dan review transfer.'), t('Only the reviewed job inputs are transferred; this does not enable Cloud Sync.', 'Hanya input job yang direview yang ditransfer; ini tidak mengaktifkan Cloud Sync.')],
          ],
        },
      },
      {
        title: t('Native app: install and open', 'Aplikasi native: instal dan buka'),
        code: 'npm install -g phynite-lab\nphynite-lab',
        paragraphs: [
          t('Use Node.js 22.13 or newer. The package includes the native core and needs no source checkout, global Python, Docker or AWS CLI. Run phynite-lab or its alias phynite-lab --research to open Research on loopback port 3024. Choose Connect to Phynite Lab. In the browser, enter the code from the app at phynitelab.com and approve this computer with your Phynite Lab account.', 'Gunakan Node.js 22.13 atau lebih baru. Paket menyertakan core native dan tidak memerlukan kode sumber, Python global, Docker, atau AWS CLI. Jalankan phynite-lab atau aliasnya phynite-lab --research untuk membuka Research di port loopback 3024. Pilih Hubungkan ke Phynite Lab. Di browser, masukkan kode dari aplikasi di phynitelab.com dan setujui komputer ini dengan akun Phynite Lab Anda.'),
          t('For the offline profile, use phynite-lab --local on port 3000. Follow the printed URL if the default port is busy. This profile keeps your original projects and solver installations separate from Research.', 'Untuk profil offline, gunakan phynite-lab --local di port 3000. Ikuti URL yang ditampilkan jika port bawaan terpakai. Profil ini menyimpan proyek lama dan instalasi solver terpisah dari Research.'),
          t('Check the platform and installed solvers under Tools → Runtimes. Open a tool to review its disk and download requirements. Initial downloads need internet. Once the required runtimes and potentials are installed, --local can run offline.', 'Periksa platform dan solver yang terpasang di Alat → Runtimes. Buka alat untuk melihat ukuran unduhan dan kebutuhan ruang disk. Unduhan awal memerlukan internet. Setelah runtime dan potensial terpasang, profil --local bisa berjalan offline.'),
          t('Downloads use pinned versions and checksums, staging, and atomic activation. A failed update retains the previous runtime. Select potential files according to their license, exact identity, checksum, and element mapping.', 'Unduhan memakai versi serta checksum terkunci, staging, dan aktivasi atomik. Pembaruan gagal mempertahankan runtime sebelumnya. Pilih file potensial sesuai lisensi, identitas eksak, checksum, dan pemetaan unsur.'),
        ],
        links: [{ label: t('Open Tools', 'Buka Alat'), href: '/workspace?view=modules' }],
      },
      {
        title: t('Native app: resources, jobs, and recovery', 'Aplikasi native: resource, job, dan pemulihan'),
        steps: [
          t('Set default CPU, RAM budget, and parallel jobs in Settings → Compute. Defaults start at one job, approximately half the logical cores, and at most half physical RAM. New defaults affect future jobs; an explicit job override does not resize an active job.', 'Atur default CPU, anggaran RAM, dan job paralel di Pengaturan → Komputasi. Default mulai dari satu job, sekitar setengah core logis, dan maksimum setengah RAM fisik. Default baru berlaku untuk job berikutnya; override job tidak mengubah job aktif.'),
          t('Begin with a small reference calculation. Select Your computer and inspect Log through the final state. Verify actual solver success, convergence, inputs, provenance, and numerical output before interpreting the result.', 'Mulai dengan kalkulasi referensi kecil. Pilih Komputer Anda dan periksa Log sampai status akhir. Verifikasi keberhasilan solver, konvergensi, input, provenance, dan output numerik sebelum menafsirkan hasil.'),
          t('Guided and manual LAMMPS preserve the chosen physical settings. Manual input also requires a successful native sandbox probe. If isolation is unavailable, follow the shown remediation; manual execution stays blocked.', 'LAMMPS Guided dan manual mempertahankan pengaturan fisik terpilih. Input manual juga memerlukan probe sandbox native berhasil. Bila isolasi tidak tersedia, ikuti perbaikan yang ditampilkan; eksekusi manual tetap diblokir.'),
          t('Keep the CLI running and the computer awake. Cancel in the job log and wait for the final state. After a crash or restart, inspect interrupted jobs; they are not automatically rerun. A monitored RAM budget is not advertised as an operating-system hard limit.', 'Pertahankan CLI berjalan dan komputer aktif. Batalkan melalui log job dan tunggu status akhir. Setelah crash atau restart, periksa job terinterupsi; job tidak dijalankan ulang otomatis. Anggaran RAM yang dipantau tidak disebut hard limit sistem operasi.'),
        ],
        code: 'phynite-lab status\nphynite-lab doctor\nphynite-lab stop',
        note: t('For offline work, add --local to each command, for example phynite-lab doctor --local.', 'Untuk profil offline, tambahkan --local pada setiap perintah, misalnya phynite-lab doctor --local.'),
      },
      {
        title: t('First local calculation: the shortest safe path', 'Kalkulasi lokal pertama: alur aman paling singkat'),
        steps: [
          t('Start the app. Open Tools → Quantum ESPRESSO for DFT, Tools → LAMMPS for molecular dynamics or Tools → OVITO for trajectory analysis.', 'Jalankan aplikasi. Buka Alat → Quantum ESPRESSO untuk DFT, Alat → LAMMPS untuk dinamika molekuler, atau Alat → OVITO untuk analisis trajectory.'),
          t('Review the selected package and disk requirements. Choose Install runtime and wait for checksum verification and activation to finish.', 'Tinjau paket yang dipilih dan kebutuhan ruang disk. Tekan Pasang runtime dan tunggu verifikasi checksum serta aktivasi selesai.'),
          t('Check Tools → Runtimes for solver readiness. Check the isolation probe under Tools → LAMMPS. Manual LAMMPS stays unavailable when the probe fails.', 'Periksa kesiapan solver di Alat → Runtimes. Periksa hasil probe isolasi di Alat → LAMMPS. LAMMPS manual tetap tidak tersedia bila probe gagal.'),
          t('Install the pseudopotential or potential files required by the selected elements and record their exact identity and checksum.', 'Instal file pseudopotensial atau potential yang diperlukan unsur terpilih dan catat identitas serta checksum eksaknya.'),
          t('In the run review choose Your computer, submit a small reference calculation, and wait for a final state.', 'Pada tinjauan run pilih Komputer Anda, kirim kalkulasi referensi kecil, dan tunggu status akhir.'),
          t('Read the queue and execution status, the first solver error when one exists, the convergence markers, provenance, checksums, and numerical result before scaling up.', 'Baca status antrean dan eksekusi, error solver pertama bila ada, penanda konvergensi, provenance, checksum, dan hasil numerik sebelum memperbesar kalkulasi.'),
        ],
        links: [
          { label: t('Check runtimes', 'Periksa runtime'), href: '/workspace?view=modules&tab=runtimes' },
          { label: t('Calculation diagnostics', 'Diagnosis kalkulasi'), href: guidePath(locale, 'diagnostics') },
        ],
      },
      {
        title: t('Native app: data, preferences, and optional connections', 'Aplikasi native: data, preferensi, dan koneksi opsional'),
        paragraphs: [
          t('SQLite and filesystem data are the primary local copy. Use Settings → Storage to export/import project archives, and keep independent backups. Browser storage holds recoverable drafts and device preferences, not the full native workspace.', 'Data SQLite dan filesystem adalah salinan lokal utama. Gunakan Pengaturan → Penyimpanan untuk ekspor/impor arsip project dan simpan backup terpisah. Storage browser menampung draft pemulihan serta preferensi perangkat, bukan seluruh workspace native.'),
          t('Appearance, language, keyboard shortcuts and notifications stay in this browser. Optional external skills are text files on this computer. Signing in to Research does not upload projects, enable Cloud Sync or start monitoring. Signing out locks Research. Cloud compute requires a separate eligible connection and input review.', 'Tampilan, bahasa, pintasan keyboard, dan notifikasi tersimpan di browser ini. Skill eksternal opsional berupa file teks di komputer ini. Login ke Research tidak mengunggah proyek, mengaktifkan Cloud Sync, atau memulai pemantauan. Saat Anda keluar, Research terkunci. Komputasi cloud memerlukan koneksi terpisah yang memiliki akses dan peninjauan input.'),
          t('Billing opens the Phynite website. Finish or cancel jobs, stop the app, update with npm install -g phynite-lab@latest, then reopen. Updating the package preserves data outside its installation directory.', 'Tagihan membuka website Phynite. Selesaikan atau batalkan job, hentikan aplikasi, perbarui dengan npm install -g phynite-lab@latest, lalu buka kembali. Pembaruan paket mempertahankan data di luar direktori instalasi.'),
        ],
      },
      {
        title: t('Local storage and large Quantum ESPRESSO state', 'Penyimpanan lokal dan state Quantum ESPRESSO yang besar'),
        paragraphs: [
          t('Research uses ~/.phynite-lab-research and --local uses ~/.phynite-lab. Choose a custom path with --data-dir. SQLite stores metadata and the filesystem stores project artifacts, runtime installations, and logs. The Storage page measures inventoried project artifacts only; database metadata, solver/runtime installations, logs, and unrelated files on the disk are outside that number.', 'Research memakai ~/.phynite-lab-research dan --local memakai ~/.phynite-lab. Gunakan --data-dir untuk memilih folder khusus. SQLite menyimpan metadata dan filesystem menyimpan artefak project, instalasi runtime, serta log. Halaman Penyimpanan hanya mengukur artefak project yang terinventarisasi; metadata database, instalasi solver/runtime, log, dan file lain di disk tidak termasuk angka itu.'),
          t('Local mode has no fixed 10 GiB quota and no automatic seven-day cleanup. Its practical limit is the free space on the selected disk; runtime installers and logs consume that disk even when excluded from the inventory. Export/import project archives and an independent backup are required for important work.', 'Mode lokal tidak memiliki kuota tetap 10 GiB dan tidak melakukan pembersihan otomatis tujuh hari. Batas praktisnya adalah ruang kosong pada disk yang dipilih; installer runtime dan log tetap memakai disk walau tidak masuk inventaris. Ekspor/impor arsip project dan backup terpisah wajib untuk data penting.'),
          t('Quantum ESPRESSO disk_io settings and intermediate state can be much larger than the final output. Wavefunction and tmp data may be required for bands, DOS, phonon, projected workflows, or external interoperability. Do not delete intermediate state until every downstream workflow is finished; keep the exact input, pseudopotential identity/checksum, provenance, and state artifacts together.', 'Pengaturan disk_io Quantum ESPRESSO dan state intermediate dapat jauh lebih besar daripada output akhir. Data wavefunction dan tmp mungkin diperlukan untuk band, DOS, phonon, workflow projected, atau interoperabilitas eksternal. Jangan menghapus state intermediate sebelum semua workflow lanjutan selesai; simpan input eksak, identitas/checksum pseudopotensial, provenance, dan artefak state bersama-sama.'),
          t('Wannier90 is an external/manual workflow unless a separately documented native integration is available. Export the required Quantum ESPRESSO state and follow the official Wannier90 documentation; Phynite does not claim to run that tool natively here.', 'Wannier90 adalah workflow eksternal/manual kecuali ada integrasi native yang didokumentasikan terpisah. Ekspor state Quantum ESPRESSO yang diperlukan dan ikuti dokumentasi resmi Wannier90; Phynite tidak menyatakan menjalankan tool itu secara native di sini.'),
        ],
        table: {
          headings: [t('Counted by local Storage', 'Dihitung oleh Penyimpanan lokal'), t('Not counted by local Storage', 'Tidak dihitung oleh Penyimpanan lokal')],
          rows: [
            [t('Inventoried project inputs, structures, configurations, results, trajectories, and exported artifacts.', 'Input project, struktur, konfigurasi, hasil, trajectory, dan artefak ekspor yang terinventarisasi.'), t('SQLite metadata, solver/runtime installation files, logs, browser cache, and unrelated files on the disk.', 'Metadata SQLite, file instalasi solver/runtime, log, cache browser, dan file lain yang tidak terkait project di disk.')],
            [t('Completed artifacts retained in the project, including large QE state when it is recorded there.', 'Artefak selesai yang dipertahankan di project, termasuk state QE besar bila direkam di sana.'), t('Free space used by the operating system or by another application.', 'Ruang kosong yang dipakai sistem operasi atau aplikasi lain.')],
          ],
        },
        links: [
          { label: t('Storage settings', 'Pengaturan penyimpanan'), href: '/account/storage' },
          { label: 'Quantum ESPRESSO documentation', href: 'https://www.quantum-espresso.org/documentation/' },
          { label: 'Wannier90 documentation', href: 'https://wannier.org/documentation/' },
        ],
      },
      {
        title: t('Hosted website: connect a personal worker', 'Website hosted: hubungkan worker pribadi'),
        paragraphs: [t('The following connection-code, downloadable-helper, and Docker instructions apply when using the hosted Phynite website. They are not required by the native npm app. This worker receives hosted jobs and uploads their results to the signed-in account.', 'Instruksi kode koneksi, aplikasi pendamping, dan Docker berikut berlaku saat memakai website Phynite hosted. Aplikasi npm native tidak memerlukannya. Worker ini menerima job hosted dan mengunggah hasil ke akun yang sedang masuk.')],
      },
      {
        title: t('Plan, review, monitor, compare', 'Rencanakan, tinjau, pantau, bandingkan'),
        steps: [
          t('Open Resources from the workspace sidebar, the collapsed rail, or Workspace options on a small screen. Check available Quanta after reservations, storage measured at its last inventory, CPU/RAM, and the estimated affordable Cloud time. That time describes capacity for one new job at the selected paid profile rate, including its minimum billable duration; it is not a completion ETA. Pilot grants have separate job/time limits.', 'Buka Resource dari sidebar workspace, rail saat sidebar ditutup, atau Pilihan workspace pada layar kecil. Periksa Quanta tersedia setelah reservasi, penyimpanan pada pengukuran inventaris terakhir, CPU/RAM, dan perkiraan jam Cloud yang dapat dibiayai. Angka ini adalah kapasitas satu job baru pada tarif profil berbayar terpilih, termasuk durasi minimum tagihan; bukan ETA selesai. Grant pilot memiliki batas job/waktu terpisah.'),
          t('Review the run before starting. A run override takes precedence over the account default for that workload, then the existing service default. Make default explicitly saves choices for future runs. Estimated duration helps quote a budget; it does not change the enforced runtime timeout.', 'Tinjau run sebelum mulai. Pilihan run mengungguli default akun workload tersebut, lalu default layanan yang berlaku. Jadikan default menyimpan pilihan untuk run berikutnya secara eksplisit. Perkiraan durasi membantu menghitung anggaran; tidak mengubah timeout eksekusi yang diberlakukan.'),
          t('Monitor the selected active job: queued, preparation, computing, and saving results. Elapsed time starts at the recorded start, and each job has its own clock. Finish includes uploading results. Resource data refreshes every 15 seconds with active jobs or every 60 seconds while idle; refresh errors retain the last available values.', 'Pantau job aktif terpilih: antre, persiapan, compute, dan penyimpanan hasil. Elapsed dimulai pada waktu mulai tercatat, dan setiap job memiliki waktunya sendiri. Penyelesaian mencakup unggah hasil. Data resource diperbarui setiap 15 detik saat ada job aktif atau 60 detik saat idle; kegagalan refresh mempertahankan nilai terakhir.'),
          t('Compare short representative runs with several CPU allocations before a large campaign. Keep the same scientific inputs when comparing performance. More cores do not always improve speed: Quantum ESPRESSO scaling depends on the system and parallel work distribution, and LAMMPS recommends measuring your actual workload. Phynite does not automatically start a paid benchmark.', 'Bandingkan run pendek yang representatif pada beberapa alokasi CPU sebelum kampanye besar. Pertahankan input ilmiah yang sama saat membandingkan performa. Lebih banyak core tidak selalu lebih cepat: skalabilitas Quantum ESPRESSO bergantung pada sistem dan pembagian kerja paralel, sementara LAMMPS menyarankan pengukuran workload aktual. Phynite tidak menjalankan benchmark berbayar secara otomatis.'),
        ],
        table: {
          headings: [t('Metric', 'Metrik'), t('Meaning', 'Arti')],
          rows: [
            [t('Run wall time', 'Wall time run'), t('Recorded completion minus recorded start, including preparation and result upload; queue waiting before start is excluded.', 'Waktu selesai dikurangi waktu mulai tercatat, mencakup persiapan dan unggah hasil; antre sebelum mulai tidak dihitung.')],
            [t('Solver / analysis time', 'Waktu solver / analisis'), t('Measured compute duration reported to the Phynite ledger. Paid charges follow that ledger and profile rate, with the per-job minimum; external HPC charging policies do not determine Phynite charges.', 'Durasi compute terukur yang dilaporkan ke ledger Phynite. Tagihan berbayar mengikuti ledger dan tarif profil, dengan minimum per job; kebijakan tagihan HPC lain tidak menentukan tagihan Phynite.')],
            ['CPU-hours', t('Recorded run wall hours multiplied by worker-reported vCPUs, or the Cloud grant when no worker report exists. Personal jobs without reported runtime allocation are excluded and marked partial, never assumed to use one core.', 'Jam wall time run tercatat dikalikan vCPU yang dilaporkan worker, atau grant Cloud bila laporan worker tidak tersedia. Job personal tanpa laporan alokasi runtime dikecualikan dan ditandai parsial, tidak diasumsikan satu core.')],
            ['GPU / VRAM', t('GPU is unsupported by this runtime. Missing VRAM telemetry is unreported. Missing historical duration, allocation, or charges appear as unavailable, rather than zero.', 'GPU belum didukung runtime ini. Telemetri VRAM yang tidak tersedia ditampilkan belum dilaporkan. Durasi, alokasi, atau biaya historis yang tidak tercatat ditampilkan tidak tersedia, bukan nol.')],
          ],
        },
        links: [
          { label: t('Compute defaults', 'Default compute'), href: '/account/compute' },
          { label: t('Usage and run receipts', 'Pemakaian dan catatan run'), href: '/account/usage' },
          { label: 'NERSC: resource accounting', href: 'https://docs.nersc.gov/policies/resource-usage/' },
          { label: 'Quantum ESPRESSO: parallelization', href: 'https://www.quantum-espresso.org/Doc/pw_user_guide/node18.html' },
          { label: 'LAMMPS: measure performance', href: 'https://docs.lammps.org/stable/Speed_measure.html' },
        ],
      },
      {
        title: t('Hosted worker: before you start', 'Worker website: sebelum memulai'),
        paragraphs: [
          t('Choose CPU and RAM per job in Compute settings or the workspace drawer, within the limits shown for DFT, MD simulation, or MD analysis. Allocation describes resources requested for the job. New workers also report the CPU/RAM allocation passed to the launched runtime; this is not hardware utilization. Required capacity depends on atoms, cutoffs, k-points, bands, and calculation type.', 'Pilih CPU dan RAM per job pada pengaturan Compute atau drawer workspace, sesuai batas DFT, simulasi MD, atau analisis MD yang ditampilkan. Alokasi adalah resource yang diminta job. Worker baru juga melaporkan alokasi CPU/RAM yang diteruskan ke runtime saat diluncurkan; ini bukan utilisasi perangkat. Kebutuhannya bergantung pada atom, cutoff, k-point, band, dan jenis kalkulasi.'),
          t('Keep several GB of disk space free for the verified runtime and scientific libraries, plus working space for results. Internet is needed to connect the account, receive calculations, and upload results.', 'Sediakan beberapa GB ruang disk untuk runtime terverifikasi dan pustaka ilmiah, serta ruang kerja hasil. Internet diperlukan untuk menghubungkan akun, menerima kalkulasi, dan mengunggah hasil.'),
        ],
        table: {
          headings: [t('Computer', 'Komputer'), t('Download', 'Unduhan'), t('Open', 'Buka')],
          rows: [
            ['macOS', 'Phynite Compute for macOS', 'Open Phynite Compute.command'],
            ['Windows 10 / 11', 'Phynite Compute for Windows', 'Open Phynite Compute.cmd'],
            ['Linux', 'Phynite Compute for Linux', './phynite-compute'],
          ],
        },
        links: [{ label: t('Download Phynite Compute', 'Unduh Phynite Compute'), href: '/account/compute#your-computer' }],
      },
      {
        title: t('1. Download and open', '1. Unduh dan buka'),
        steps: [
          t('Open Your computer from the avatar menu. The website recommends the correct download for your operating system; links for other supported systems remain available.', 'Buka Komputer Anda dari menu avatar. Website merekomendasikan unduhan yang sesuai dengan sistem operasi; tautan untuk sistem lain tetap tersedia.'),
          t('Extract the ZIP and open its launcher. The helper checks the local engine and opens its official installer page only when that prerequisite is missing.', 'Ekstrak ZIP lalu buka launchernya. Aplikasi pendamping memeriksa engine lokal dan hanya membuka halaman installer resminya ketika prasyarat tersebut belum tersedia.'),
          t('The first setup downloads a pinned, architecture-compatible scientific runtime. Later launches reuse it and preserve the private Phynite Compute volume.', 'Setup pertama mengunduh runtime ilmiah bertanda versi yang sesuai dengan arsitektur. Sesi berikutnya menggunakannya kembali dan mempertahankan volume privat Phynite Compute.'),
        ],
        links: [{ label: t('Open Your computer', 'Buka Komputer Anda'), href: '/account/compute#your-computer' }],
      },
      {
        title: t('2. Approve this computer', '2. Setujui komputer ini'),
        steps: [
          t('The launcher returns to Your computer with the 12-digit Connection code already filled in. Review the page and choose Connect computer.', 'Launcher kembali ke Komputer Anda dengan Kode koneksi 12 digit yang sudah terisi. Periksa halaman lalu pilih Hubungkan komputer.'),
          t('Each code works once and expires after 10 minutes. Only approve a computer you control.', 'Setiap kode hanya dapat dipakai sekali dan berlaku 10 menit. Setujui hanya komputer milik Anda.'),
          t('If another computer is linked, finish or cancel its active calculations before confirming replacement.', 'Jika komputer lain sudah terhubung, selesaikan atau batalkan kalkulasi aktif sebelum mengonfirmasi penggantian.'),
          t('After approval, Phynite Compute downloads and verifies the scientific libraries. Wait until the web status changes to Connected. That single connection enables both DFT Lab and MD Lab.', 'Setelah disetujui, Phynite Compute mengunduh dan memverifikasi pustaka ilmiah. Tunggu hingga status web berubah menjadi Terhubung. Satu koneksi tersebut mengaktifkan DFT Lab dan MD Lab.'),
        ],
        note: t('The short-lived code authorizes one computer without exposing its private credential.', 'Kode sementara memberi akses pada satu komputer tanpa mengekspos kredensial privatnya.'),
      },
      {
        title: t('3. Run your first calculation', '3. Jalankan kalkulasi pertama'),
        steps: [
          t('Open DFT Lab and begin with a small silicon Total energy calculation. Select Your computer as the compute destination.', 'Buka DFT Lab dan mulai dengan kalkulasi Total energy silikon kecil. Pilih Komputer Anda sebagai tujuan komputasi.'),
          t('Watch the execution log. A queued job waits for your connected computer and earlier dependencies. One calculation runs at a time on this computer.', 'Periksa log eksekusi. Job yang antre menunggu komputer terhubung dan dependensi sebelumnya. Satu kalkulasi berjalan pada satu waktu di komputer ini.'),
          t('For a successful SCF result, check convergence, JOB DONE, and the final Completed state. Completion also requires result upload.', 'Untuk hasil SCF yang berhasil, periksa konvergensi, JOB DONE, dan status akhir Completed. Penyelesaian juga memerlukan unggah hasil.'),
          t('Open Figure Lab from the completed result. Its data remains linked to the project, source calculation, and numerical settings.', 'Buka Figure Lab dari hasil selesai. Datanya tetap terhubung dengan project, kalkulasi sumber, dan pengaturan numerik.'),
          t('Open MD Lab and run a small Lennard-Jones equilibration. It uses the same connected computer and does not require a second pairing.', 'Buka MD Lab lalu jalankan equilibration Lennard-Jones kecil. MD memakai komputer terhubung yang sama dan tidak memerlukan pairing kedua.'),
        ],
        links: [
          { label: t('Silicon tutorial', 'Tutorial silikon'), href: guidePath(locale, 'quickstart-silicon') },
          { label: t('Read execution logs', 'Membaca log eksekusi'), href: guidePath(locale, 'execution') },
        ],
      },
      {
        title: t('Everyday use', 'Penggunaan harian'),
        table: {
          headings: [t('Action', 'Tindakan'), t('Location', 'Lokasi')],
          rows: [
            [t('Open or restart Phynite Compute', 'Buka atau mulai ulang Phynite Compute'), t('Open the downloaded launcher again', 'Buka kembali launcher yang diunduh')],
            [t('Check connection', 'Periksa koneksi'), t('Your computer in the account menu', 'Komputer Anda pada menu akun')],
            [t('View technical messages', 'Lihat pesan teknis'), t('Advanced manual setup → Show service logs', 'Setup manual lanjutan → Tampilkan log layanan')],
            [t('Cancel a calculation', 'Batalkan kalkulasi'), t('Use Cancel in the execution log and wait for its final state', 'Gunakan Cancel pada log eksekusi dan tunggu status akhirnya')],
          ],
        },
        paragraphs: [
          t('The private Phynite Compute volume remembers the connection and downloaded libraries. Keep the computer awake and internet available while a calculation is active; the website may be closed.', 'Volume privat Phynite Compute menyimpan koneksi dan pustaka yang diunduh. Pertahankan komputer aktif dan internet tersedia selama kalkulasi berjalan; website boleh ditutup.'),
          t('Stopping the local engine or putting the computer to sleep can interrupt a calculation. Restore connectivity and inspect the job state before sending a duplicate. Local project artifacts remain on the selected data disk until you delete or export them; hosted worker retention and Trash rules are separate.', 'Menghentikan engine lokal atau menidurkan komputer dapat menginterupsi kalkulasi. Pulihkan koneksi dan periksa status job sebelum mengirim duplikat. Artefak project lokal tetap berada di disk data terpilih sampai Anda menghapus atau mengekspornya; retensi dan Trash hosted worker adalah aturan terpisah.'),
        ],
      },
      {
        title: t('Update, disconnect, or move computers', 'Memperbarui, memutus, atau memindahkan komputer'),
        steps: [
          t('Finish or cancel active calculations before an update, replacement, or disconnection.', 'Selesaikan atau batalkan kalkulasi aktif sebelum pembaruan, penggantian, atau pemutusan.'),
          t('For an update, download and open the current launcher. It asks before replacing a changed runtime and preserves the private volume.', 'Untuk memperbarui, unduh dan buka launcher terbaru. Launcher meminta konfirmasi sebelum mengganti runtime dan mempertahankan volume privat.'),
          t('To move computers, disconnect the old one in Your computer, download Phynite Compute on the new machine, and approve its new code.', 'Untuk memindahkan komputer, putuskan komputer lama pada Komputer Anda, unduh Phynite Compute di perangkat baru, lalu setujui kode barunya.'),
        ],
        note: t('One active personal-computer credential is supported per account. Never copy or share the private runtime volume.', 'Satu kredensial komputer pribadi aktif didukung per akun. Jangan menyalin atau membagikan volume runtime privat.'),
      },
      {
        title: t('Troubleshooting', 'Pemecahan masalah'),
        table: {
          headings: [t('What you see', 'Yang terlihat'), t('What to do', 'Yang perlu dilakukan')],
          rows: [
            [t('The local engine is missing', 'Engine lokal belum tersedia'), t('The launcher opens its official installer page. Install it, wait until ready, then reopen Phynite Compute.', 'Launcher membuka halaman installer resmi. Instal, tunggu hingga siap, lalu buka kembali Phynite Compute.')],
            [t('No code appears', 'Kode belum muncul'), t('Allow the first runtime download to finish. Reopen the launcher, or use Show service logs under Advanced manual setup.', 'Tunggu unduhan runtime pertama selesai. Buka kembali launcher atau gunakan Tampilkan log layanan pada Setup manual lanjutan.')],
            [t('Code expired or was used', 'Kode kedaluwarsa atau telah digunakan'), t('Reopen the launcher to request and open the latest code.', 'Buka kembali launcher untuk meminta dan membuka kode terbaru.')],
            [t('Approved, but still Offline', 'Disetujui, tetapi masih Offline'), t('First-time library setup can take several minutes. Check service logs and refresh the connection afterward.', 'Setup pustaka pertama dapat memerlukan beberapa menit. Periksa log layanan lalu perbarui koneksi.')],
            [t('Job stays queued', 'Job tetap antre'), t('Check Connected status, Your computer destination, and completed dependencies. Do not submit a duplicate.', 'Periksa status Terhubung, tujuan Komputer Anda, dan dependensi selesai. Jangan kirim duplikat.')],
            [t('Setup/preflight rejected before solver start', 'Setup/preflight ditolak sebelum solver mulai'), t('No solver log exists because the runtime did not start. Read the visible capability, isolation, potential, or input validation message, fix that prerequisite, then submit once.', 'Tidak ada log solver karena runtime belum mulai. Baca pesan kemampuan, isolasi, potential, atau validasi input yang terlihat, perbaiki prasyarat, lalu kirim sekali.')],
            [t('Solver starts, then fails', 'Solver mulai lalu gagal'), t('Open the execution log and the first solver error, keep the failed provenance and artifacts, and check memory/disk/convergence before changing a scientific input.', 'Buka log eksekusi dan error solver pertama, pertahankan provenance serta artefak gagal, lalu periksa memori/disk/konvergensi sebelum mengubah input ilmiah.')],
            ['OOMKilled / exit 137', t('The calculation exceeded available memory. Reduce system size or bands only where scientifically appropriate.', 'Kalkulasi melebihi memori. Kurangi ukuran sistem atau jumlah band hanya jika sesuai secara ilmiah.')],
          ],
        },
        links: [
          { label: t('Contact support', 'Hubungi dukungan'), href: '/contact' },
          { label: t('Calculation diagnostics', 'Diagnosis kalkulasi'), href: guidePath(locale, 'diagnostics') },
        ],
      },
      {
        title: t('Hosted worker: advanced Docker diagnostics', 'Worker website: diagnostik Docker lanjutan'),
        paragraphs: [t('Normal setup does not require Terminal or PowerShell. Support may ask you to run the pinned command or read recent service logs. These commands use the same read-only, non-root Docker runtime as the launcher.', 'Setup normal tidak memerlukan Terminal atau PowerShell. Dukungan mungkin meminta Anda menjalankan perintah bertanda versi atau membaca log layanan terbaru. Perintah ini memakai runtime Docker read-only dan non-root yang sama dengan launcher.')],
        code: `${personalComputeCommand()}\n${personalComputeLogs}`,
        note: t('Do not change the image reference, share the private volume, or paste connection codes into support messages.', 'Jangan mengubah referensi image, membagikan volume privat, atau menempelkan kode koneksi dalam pesan dukungan.'),
      },
      {
        title: t('Access, data, and scientific checks', 'Akses, data, dan pemeriksaan ilmiah'),
        paragraphs: [
          t('The isolated service receives only calculations belonging to the account that approved its code. Disconnecting revokes access. No incoming port, Docker socket, or host home folder is shared.', 'Layanan terisolasi hanya menerima kalkulasi milik akun yang menyetujui kodenya. Pemutusan koneksi mencabut akses. Tidak ada port masuk, socket Docker, atau direktori home host yang dibagikan.'),
          t('The runtime uses a read-only image, dedicated storage volume, non-root user, and CPU, memory, and process limits. It requires outgoing internet access for Phynite and verified library downloads.', 'Runtime memakai image read-only, volume penyimpanan khusus, pengguna non-root, serta batas CPU, memori, dan proses. Runtime memerlukan akses internet keluar untuk Phynite dan unduhan pustaka terverifikasi.'),
          t('Local machine owners can modify their own software. Account binding protects access to other accounts; it does not certify a scientific result. Check convergence, numerical settings, solver versions, and pseudopotentials before publication.', 'Pemilik komputer dapat memodifikasi perangkat lunaknya sendiri. Ikatan akun melindungi akses ke akun lain; ini tidak mensertifikasi hasil ilmiah. Periksa konvergensi, pengaturan numerik, versi solver, dan pseudopotensial sebelum publikasi.'),
        ],
        links: [
          { label: t('Convergence studies', 'Studi konvergensi'), href: guidePath(locale, 'convergence') },
          { label: t('Prepare publication figures', 'Menyiapkan figur publikasi'), href: guidePath(locale, 'publication') },
        ],
      },
    ],
  };
}
