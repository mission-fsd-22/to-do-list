# Daily: operasi dan pemulihan MySQL lokal

Panduan ini berlaku untuk skema UUID setelah DAILY-M7-05. Gunakan Node.js 24, MySQL 8.4/InnoDB, `mysql` dan `mysqldump` dari instalasi MySQL yang sama, serta `npm ci`. Jalankan perintah dari akar repo. Simpan `.env`, kredensial MySQL, dan berkas dump di luar Git. Pilih direktori dump yang hanya dapat dibaca operator; dump memuat hash kata sandi, token sesi berbentuk hash, profil, dan isi tugas. Jangan gunakan database aktif sebagai target latihan restore.

## Menjalankan aplikasi

1. Minta administrator MySQL membuat database kosong dan akun aplikasi dengan hak migrasi serta baca/tulis pada database itu. Database yang pernah memakai migrasi awal dengan ID numerik harus dibuat ulang sesuai keputusan D-17; tidak tersedia migrasi konversi.
2. Salin `.env.example` ke `.env` lokal dan isi `DAILY_DB_HOST`, `DAILY_DB_PORT`, `DAILY_DB_NAME`, `DAILY_DB_USER`, `DAILY_DB_PASSWORD`. Isi `DAILY_DB_SSL_CA_PATH` bila server mensyaratkan TLS. Untuk MySQL loopback tanpa TLS yang memerlukan pengambilan public key, gunakan `DAILY_DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true` hanya pada host loopback. Pilih `DAILY_BIND_HOST`/`DAILY_PORT` sesuai [petunjuk LAN](../README.md#access-from-a-second-device-on-a-trusted-lan); localhost adalah nilai awal.
3. Jalankan `npm start`. Perintah ini menerapkan `001_accounts`, `002_tasks`, `003_account_theme`, lalu memulai server. Periksa `http://127.0.0.1:3000/health` jika memakai host/port awal: hasil siap ialah HTTP `200` dengan `{"status":"ready"}`. Pada DB baru, `accounts`, `sessions`, dan `tasks` kosong; health tidak membuat akun atau tugas.

Jika konfigurasi atau migrasi gagal, `npm start` berhenti sebelum server mendengar. Periksa nama database, hak migrasi, host/port, CA, dan status MySQL; baca kode kegagalan tanpa menyalin kredensial ke laporan. Jika DB berhenti sesudah server hidup, `/health` memberi HTTP `503` `{"status":"unavailable"}`; permintaan yang perlu data tidak boleh dianggap tersimpan. Jika bind gagal, periksa `DAILY_BIND_HOST`, port terpakai, dan aturan firewall. Sesudah DB tersedia lagi, jalankan ulang `npm start` dan periksa health serta login/read data sebelum melanjutkan penggunaan. Restore bukan perbaikan untuk salah konfigurasi atau gangguan sementara; tentukan dahulu apakah data memang perlu dipulihkan.

## Backup dan latihan restore pada database terpisah

1. Siapkan dua nama database berbeda pada **MySQL uji**: sumber yang sudah dimigrasi dan target kosong. Buat dua akun uji melalui aplikasi, login keduanya, buat tugas masing-masing dengan rincian Delta/checklist, lalu ubah salah satu tema. Jangan memakai database pengguna sebagai salah satu sisi latihan.
2. Atur akses MySQL CLI melalui file opsi lokal milik operator di luar repo, misalnya `C:\\private\\daily-mysql.cnf`. Isinya bagian `[client]` dengan `host`, `port`, `user`, `password`, dan opsi TLS bila dibutuhkan. Batasi izin file itu pada operator; jangan kirim file atau isinya bersama bukti. Akun CLI harus dapat membaca sumber dan membuat tabel serta menulis ke target. Pilih path executable dan dump lokal sendiri:

   ```powershell
   $mysql = 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe'
   $dumpTool = 'C:\Program Files\MySQL\MySQL Server 8.4\bin\mysqldump.exe'
   $clientFile = 'C:\private\daily-mysql.cnf'
   $dumpFile = 'C:\private\daily-backup.sql'
   $sourceDb = 'daily_recovery_source'
   $targetDb = 'daily_recovery_target'
   & $dumpTool "--defaults-extra-file=$clientFile" --single-transaction --set-gtid-purged=OFF --no-tablespaces "--result-file=$dumpFile" $sourceDb
   if ($LASTEXITCODE -ne 0) { throw 'mysqldump failed' }
   & $mysql "--defaults-extra-file=$clientFile" "--database=$targetDb" --execute="source $($dumpFile.Replace('\','/'))"
   if ($LASTEXITCODE -ne 0) { throw 'restore failed' }
   ```

   Pastikan path sumber dan target memang berbeda sebelum menjalankan restore. `--result-file` menulis dump langsung sebagai byte dari `mysqldump`, tanpa konversi encoding oleh PowerShell. Jangan menaruh password pada argumen CLI atau menyimpan dump dalam repo.
3. Bandingkan jumlah baris `accounts`, `sessions`, `tasks`, `schema_migrations` pada sumber/target, serta `accounts.id/theme`, `sessions.id/account_id`, `tasks.id/account_id/modified_by_account_id/content`. Pastikan tiga versi migrasi ada dan FK valid. Ubah hanya `DAILY_DB_NAME` pada konfigurasi aplikasi uji ke database target, jalankan `npm start`; migrator harus melaporkan semua versi sudah diterapkan. Periksa `/health`, login ulang kedua akun, baca profil dan masing-masing tugas/Delta; satu akun tidak boleh melihat tugas akun lain. Login baru membuat sesi tambahan pada target, jadi bandingkan hitungan sesi **sebelum** login ulang.
4. Hapus database sumber/target sementara, akun uji, file opsi, dan dump setelah bukti agregat dicatat. Jangan cantumkan email, token cookie, hash, Delta mentah, password, atau dump pada log/ticket.

Latihan terotomasi yang setara tersedia melalui `node tests/backup-restore-drill.js`. Harness ini membuat MySQL disposable, dua database terpisah, kredensial acak, dump sementara di direktori data disposable, membandingkan skema/data, menguji login/read serta outage, lalu membersihkan semuanya. Set `DAILY_MYSQLD_PATH` dan `DAILY_MYSQL_BIN` jika instalasi MySQL berada di lokasi lain. Ini adalah bukti latihan, bukan mekanisme backup aplikasi atau jadwal/SLA pemulihan.

## Versi dan advisory saat GO DAILY-M7-02

Pemeriksaan 2026-12-31: `node --version` = `24.19.0`; MySQL server `mysqld --version-with-update` = `8.4.13.1`, utilitas CLI `8.4.13`; `npm ls --depth=0` menunjukkan Express `5.3.0`, mysql2 `3.27.0`, Quill `2.0.3`, Playwright `1.66.1`, ESLint `10.17.0`, Prettier `3.10.3`. `npm audit --json` menemukan satu advisory low pada Quill dan keluar dengan kode 1. [Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0) adalah rilis keamanan; runtime lokal perlu diperbarui sebelum penyerahan operasional. [MySQL 8.4.13.1](https://dev.mysql.com/doc/relnotes/mysql/8.4/en/news-8-4-13-1.html) adalah pembaruan keamanan kritis dan sudah terpasang pada server uji. [Advisory Quill](https://github.com/advisories/GHSA-v3m3-f69x-jf25) menyebut XSS pada ekspor HTML versi `2.0.3`; aplikasi saat ini memakai `getContents()`/`setContents()` untuk Delta dan tidak memanggil ekspor HTML. Advisory tetap dicatat sebagai gap dependensi untuk keputusan pembaruan terpisah; jangan menganggap audit bersih.
