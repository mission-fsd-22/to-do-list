# Daily

Daily adalah aplikasi web pengelolaan tugas pribadi dengan akun, ruang kerja My Tasks, dan Settings. Antarmukanya responsif untuk desktop dan perangkat seluler. Data akun, sesi, dan tugas disimpan di MySQL.

Versi saat ini: **V.A.1.0.0** — lihat [catatan rilis](RELEASE_NOTES.md). Milestone M1–M7 telah diterima. Konteks proyek, tiket, checkpoint, dan bukti verifikasi tersedia di [repositori artefak](https://github.com/mission-fsd-22/to-do-list_artifacts).

## Fitur yang sudah dibuat

- **Akun dan sesi:** Register, Login, Logout, dan akses tugas berdasarkan akun yang sedang masuk.
- **My Tasks:** Membuat, melihat, mengubah, menandai selesai, membuka kembali, dan menghapus tugas. Editor mendukung konten terformat dengan Quill.
- **Menemukan tugas:** Ringkasan Today, Upcoming, To Do, Completed, dan Overdue; pencarian, filter prioritas dan tanggal, pengurutan, serta paginasi. Tugas yang dipilih dapat ditandai selesai atau dihapus bersama.
- **Settings:** Mengubah profil dan tema terang/gelap, serta menghapus semua tugas milik akun melalui konfirmasi.
- **Akses dan respons server:** Rute tugas yang dapat dibuka langsung, halaman kesalahan dokumen, Content Security Policy, dan endpoint pemeriksaan kesehatan database.

## Menjalankan secara lokal

Gunakan Node.js 24 dan MySQL 8.4. Buat database kosong serta akun MySQL yang dapat membuat tabel dan membaca atau menulis data di database itu. Salin `.env.example` menjadi `.env`, lalu isi `DAILY_DB_USER` dan `DAILY_DB_PASSWORD` sesuai akun lokal tersebut. Sesuaikan `DAILY_DB_NAME`, host, port, atau CA TLS bila diperlukan. `.env` diabaikan oleh Git.

Jalankan dari root repositori:

```sh
npm ci
npm start
```

`npm start` menerapkan migrasi lalu menjalankan server. Buka `http://127.0.0.1:3000/` dan buat akun melalui halaman Register. `GET /health` mengembalikan `{"status":"ready"}` saat database dapat diakses; gangguan database menghasilkan `503 {"status":"unavailable"}`.

## Access from a second device on a trusted LAN

1. Hubungkan laptop dan perangkat kedua ke LAN tepercaya yang sama. Cari alamat IPv4 laptop pada jaringan itu dengan `Get-NetIPAddress -AddressFamily IPv4` atau `ipconfig`; jangan gunakan alamat adaptor virtual.
2. Isi `DAILY_BIND_HOST` di `.env` dengan alamat IPv4 privat tersebut, `DAILY_PORT` dengan port yang bebas (default `3000`), dan `DAILY_COOKIE_SECURE=false`. Jalankan `npm start`, lalu pastikan `http://<IPv4>:<port>/health` menampilkan `ready` pada laptop. Untuk kembali ke localhost, gunakan `DAILY_BIND_HOST=127.0.0.1`.
3. Jika perangkat kedua tidak dapat terhubung, izinkan TCP masuk ke alamat dan port itu dari subnet lokal pada profil jaringan Private. Di Windows, administrator dapat menjalankan `New-NetFirewallRule -DisplayName 'Daily trusted LAN' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress <IPv4> -LocalPort <port> -RemoteAddress LocalSubnet -Profile Private`. Ganti placeholder dengan alamat dan port sebenarnya; hapus aturan ketika akses LAN tidak lagi diperlukan.
4. Buka `http://<IPv4>:<port>` di browser perangkat kedua. Masuk, muat ulang, periksa profil dan tugas tersimpan, lalu keluar. Gunakan alamat IPv4 yang sama agar cookie sesi tetap berlaku.

HTTP mengirim login, cookie sesi, dan tugas tanpa enkripsi. Gunakan hanya pada LAN tepercaya; jangan teruskan port router ke internet.

## Struktur utama

| Lokasi | Isi |
| --- | --- |
| `src/ui/` | Halaman akun, shell, daftar dan editor tugas, Settings, gaya, serta interaksi browser |
| `src/account/`, `src/task/` | Kontrak, rute API, dan akses data akun serta tugas |
| `src/platform/`, `src/http/`, `src/migrations/` | Konfigurasi, koneksi database, respons HTTP, dan migrasi |
| `requirements/UI/` | Prototipe HTML acuan untuk tampilan dan perilaku UI |
| `docs/` | Panduan operasi, kontrak, dan handoff teknis |
| `tests/` | Pengujian browser, API, database, dan pemulihan |

## Pemeriksaan pengembangan

- `npm run lint` memeriksa JavaScript dengan ESLint.
- `npm run format:check` memeriksa format source dengan Prettier; `npm run format` memformatnya.
- `npm test` menjalankan pengujian Playwright di Chromium. Pasang browser dengan `npx playwright install chromium` bila belum tersedia.
- `npm run test:db` menjalankan pemeriksaan integrasi database dan API pada instance MySQL lokal sementara. Set `DAILY_MYSQLD_PATH` bila `mysqld` terpasang di lokasi lain.

Lihat [panduan operasi MySQL](docs/mysql-operations.md) untuk startup, backup, restore, dan pemulihan gangguan. Latihan pemulihan disposable tersedia lewat `node tests/backup-restore-drill.js`.
