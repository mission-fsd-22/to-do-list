# Handoff akun dan sesi untuk DAILY-M1-03

## Kontrak yang sudah tersedia

- `npm run migrate` membuat `accounts` dan `sessions` pada database MySQL yang dipilih lewat `DAILY_DB_*`. Jalankan migrasi sebelum membuka alur akun. Tidak ada akun awal. `accounts.email_normalized` unik; backend harus menormalisasi email sebelum menulis dan tetap menangani benturan unik dari DB.
- `accounts.password_hash` hanya untuk hash satu arah yang dibuat di server. `sessions.token_hash` menyimpan hash token acak, terikat pada `account_id`, `expires_at`, dan `revoked_at`. Browser tidak menerima ID akun sebagai otoritas.
- Server hanya bind ke `127.0.0.1` atau `localhost`. `DAILY_COOKIE_SECURE` adalah seam konfigurasi untuk sesi ticket 03. Akses LAN belum diaktifkan. CA MySQL yang dipercaya dapat dikonfigurasi melalui `DAILY_DB_SSL_CA_PATH`.

## Keputusan implementasi untuk ticket 03

- Hash kata sandi di server memakai algoritma adaptif dengan salt acak per akun. Node menyediakan `scrypt`; jika dipakai, targetkan parameter OWASP saat ini (`N=2^17`, `r=8`, `p=1`) dan simpan versi/parameter bersama hash agar dapat ditingkatkan. Validasi panjang dan batas biaya sebelum melakukan hash. Jangan memakai SHA-256 langsung untuk kata sandi. [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
- Buat token sesi baru yang acak secara kriptografis saat masuk; simpan hanya hash token di DB. Periksa expiry dan revocation di setiap permintaan terlindungi; revoke saat keluar. Cookie sesi `HttpOnly`, `SameSite=Lax` atau lebih ketat sesuai alur yang diuji, `Path=/`, tanpa `Domain`, dengan umur yang sama atau lebih pendek daripada sesi server. Tambahkan CSRF defense untuk mutasi; SameSite saja tidak cukup. [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html), [OWASP CSRF](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
- Pada localhost, uji HTTP dibatasi ke mesin sendiri. Sebelum akses perangkat kedua, putuskan terminasi HTTPS dan sertifikat yang dipercaya klien; aktifkan cookie `Secure` dan pastikan tidak ada jalur HTTP yang menerima login/sesi. Konfigurasi `trust proxy` Express hanya untuk proxy tepercaya yang menimpa `X-Forwarded-*`; jangan menyalakannya secara umum. [MDN Cookies](https://developer.mozilla.org/en-US/docs/Web/Security/Practical_implementation_guides/Cookies), [Express behind proxies](https://expressjs.com/en/5x/guide/behind-proxies/).
- Batasi percobaan login dan jangan bocorkan apakah email terdaftar. Kegagalan DB atau hash tidak boleh menghasilkan respons sukses. Kredensial, token mentah, hash, dan rincian koneksi tidak boleh muncul pada respons atau log.

## Gate operasi

Ticket 03 dapat menguji localhost dengan konfigurasi ini. D-04 tetap terbuka: tidak ada pilihan provider TLS, aturan sertifikat, atau bukti perangkat kedua dalam ticket 01. Jangan membuka `DAILY_BIND_HOST` ke LAN sebelum keputusan dan uji HTTPS tepercaya tercatat. Node yang dipakai saat ticket 01 adalah 24.19.0; Stack Context menargetkan pembaruan 24.24.0 sebelum pelayanan perangkat lain.
