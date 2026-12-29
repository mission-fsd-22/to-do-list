# Aturan implementasi UI Daily

## Sumber dan batas keputusan

- Gunakan [`requirements/UI/daily-workspace-quill-v12.html`](requirements/UI/daily-workspace-quill-v12.html) sebagai **baseline source-faithfulness UI**. File ini adalah sumber acuan untuk tampilan, hierarki informasi, teks antarmuka, state interaksi, dan perilaku responsif yang terlihat. Pertahankan file sumber sebagai artefak referensi; jangan menjadikannya file aplikasi akhir atau mengubahnya untuk menyesuaikan hasil implementasi.
- Project Context yang aktif menentukan cakupan produk; Stack Context yang aktif menentukan batas teknologi dan penyimpanan. Ticket yang sudah disetujui menentukan pekerjaan yang boleh dikerjakan pada satu tahap. Bila detail prototipe bertentangan dengan keputusan tersebut, ikuti keputusan yang disetujui dan catat perbedaannya pada artefak perencanaan atau bukti ticket.
- Source-faithfulness berlaku pada bagian UI yang masuk scope ticket, bukan kewajiban menyalin seluruh isi prototipe pada ticket pertama. Mekanisme demo di HTML seperti `localStorage` bukan kontrak penyimpanan aplikasi akhir; implementasikan perilaku pengguna melalui arsitektur yang disetujui.

## Gerbang persetujuan database dan query

- Untuk setiap pekerjaan yang menyentuh database atau query, termasuk skema, migrasi, relasi, penyimpanan, pembacaan, filter, pengurutan, dan penghapusan data, periksa keadaan yang ada lalu **tampilkan kepada pengguna skema dan ERD terlebih dahulu**. Tunjukkan tabel/kolom dan tipe yang relevan, kunci serta relasi dan kardinalitas, perubahan yang diusulkan, dan bagaimana query yang terdampak memakai skema tersebut. Untuk pekerjaan query tanpa perubahan skema, tampilkan skema/ERD yang berlaku dan jelaskan bahwa tidak ada perubahan struktur.
- Tandai dengan jelas bagian yang sudah ada dan yang masih berupa usulan. Minta **konfirmasi eksplisit pengguna** atas skema dan ERD yang ditampilkan, lalu tunggu jawabannya sebelum melanjutkan pekerjaan database atau query yang bergantung padanya, termasuk membuat ticket final, menulis migrasi atau query, dan mengubah kode terkait. Persetujuan atas skema/ERD sebelumnya berlaku hanya selama cakupan dan rancangannya tidak berubah; tampilkan revisi dan tunggu konfirmasi lagi bila ada perubahan material.

## Saat menyusun ticket set

- Untuk setiap work scope yang menyentuh UI, tunjukkan bagian sumber yang relevan: halaman sambutan, daftar, masuk, kerangka My Tasks, daftar dan filter tugas, editor tugas, atau Settings, sesuai scope nyata. Cantumkan state yang perlu tampil, termasuk kosong, berisi data, validasi, dialog, tema, dan ukuran layar bila relevan.
- Tetapkan pemilik implementasi untuk setiap halaman atau area UI dan dependensi terhadap kerangka, token gaya, navigasi, atau komponen bersama. Buat halaman atau area hanya ketika work scope ticket mengharuskannya. Jangan memperluas satu ticket agar memuat seluruh layar dan fitur dari HTML standalone.
- Tulis kriteria penerimaan UI yang dapat diperiksa terhadap bagian sumber tersebut. Untuk area yang sama dipakai beberapa halaman, tentukan satu kontrak bersama beserta variasi per halaman sebelum memecah pekerjaan.

## Saat mengimplementasikan ticket

1. Baca bagian HTML, CSS, dan JavaScript sumber yang melayani scope ticket. Petakan struktur DOM, gaya, aset atau ikon, breakpoint, serta state dan interaksi yang relevan ke file aplikasi yang akan menjadi pemiliknya.
2. Reorganisasi HTML standalone menjadi halaman, komponen, stylesheet, dan modul perilaku sesuai batas kerja yang disetujui. Jaga hasil render dan alur pengguna tetap setia pada sumber untuk bagian yang dikerjakan; nama file, pembagian modul, dan mekanisme internal tidak harus sama dengan prototipe.
3. Pertahankan pola visual yang tampak pada sumber: tata letak, jarak, tipografi, warna dan tema, navigasi, formulir, tabel atau daftar, dialog, serta transformasi mobile yang termasuk scope. Jangan mengganti dengan desain baru atau menambah halaman, kontrol, dan fitur hanya karena prototipe memiliki bagian lain yang belum masuk ticket.
4. Hubungkan interaksi pada bagian yang dikerjakan ke data dan otorisasi aplikasi yang sebenarnya. Jangan membawa data contoh, akun demo, atau penyimpanan browser dari prototipe sebagai sumber data produksi.
5. Verifikasi bagian yang berubah dengan Playwright di Chromium sesuai kontrak ticket: uji alur dan state yang relevan, lalu bandingkan tampilan desktop dan mobile dengan sumber pada keadaan data yang sepadan. Catat perbedaan visual atau perilaku yang disengaja beserta dasar keputusannya. Bukti untuk bagian yang belum masuk scope tidak diperlukan pada ticket itu.

## Hasil yang harus dapat ditelusuri

Pada ticket dan checkpoint UI, catat hubungan **bagian HTML sumber → halaman/komponen pemilik → kriteria penerimaan → bukti pemeriksaan**. Jika pemecahan monolit memindahkan suatu bagian ke ticket berikutnya, sebutkan pemilik dan dependensinya sehingga bagian tersebut tidak hilang atau dikerjakan dua kali.
