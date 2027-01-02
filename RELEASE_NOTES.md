# Catatan Rilis Daily V.A.1.0.0

Milestone M7 menutup penerimaan alur akun, tugas, Settings, akses perangkat kedua, dan pemulihan database. Status `achieved` merujuk pada checkpoint penutupan M7 di repositori artefak.

## Sorotan

- **Akun dan ruang kerja:** Register, Login, sesi berbasis cookie, Logout, serta data tugas yang terpisah menurut akun.
- **Siklus tugas:** Buat, lihat, ubah, selesaikan, buka kembali, dan hapus tugas; konten terformat disimpan sebagai Quill Delta.
- **Penemuan tugas:** Ringkasan status, pencarian, filter, pengurutan, paginasi, dan tindakan untuk tugas terpilih.
- **Settings:** Perubahan profil dan tema, serta penghapusan seluruh tugas milik akun melalui konfirmasi.
- **Penerimaan M7:** Identitas UUID untuk akun, sesi, dan tugas; halaman kesalahan dokumen; Content Security Policy; akses HTTP pada LAN tepercaya; serta latihan backup dan restore database.

## Persyaratan menjalankan aplikasi

Gunakan Node.js 24 dan MySQL 8.4. Buat database dan akun MySQL lokal, salin `.env.example` menjadi `.env`, lalu isi kredensialnya. Jalankan `npm ci` dan `npm start` dari root repositori. Perintah start menerapkan migrasi sebelum menjalankan server. Lihat [README](README.md#menjalankan-secara-lokal) untuk langkah lokal, akses perangkat kedua, dan perintah pemeriksaan; lihat [panduan operasi MySQL](docs/mysql-operations.md) untuk backup, restore, dan pemulihan gangguan.

Akses dari perangkat kedua memakai HTTP pada LAN tepercaya. Login, cookie sesi, dan tugas dikirim tanpa enkripsi; jangan teruskan port ke internet.

## Artefak proyek

Konteks, tiket, checkpoint, hasil review, dan bukti pengujian tersedia di [repositori To-Do List Artifacts](https://github.com/mission-fsd-22/to-do-list_artifacts). Catatan ini merangkum status M7 yang tercatat pada commit kode `a34e7e7a59df67e35455b68841aa63aeed050aba`; gunakan checkpoint untuk rincian bukti dan batas penerimaannya.
