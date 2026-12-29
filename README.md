# StokSiap Expert v40

Agen belanja untuk pengelola katering. [Buka aplikasi web](https://stoksiap-expert.vercel.app/) · [PC](https://stoksiap-expert.vercel.app/StokSiap-Katalog.html?tampilan=pc) · [Simulasi Android](https://stoksiap-expert.vercel.app/StokSiap-Katalog.html?tampilan=android)

## Fitur utama

- Baca revisi per menu dan konfirmasi stok dalam percakapan Indonesia atau Inggris.
- Bedakan kekurangan resep dari jumlah kemasan yang harus dibeli.
- Susun ulang rencana saat pemasok habis dengan tetap memperhatikan anggaran dan tenggat.
- Tinjau draf, setujui rencana, lalu unduh CSV dan periksa teks WhatsApp. Penawaran pemasok adalah simulasi.

## Teknologi

HTML5, CSS, JavaScript, Node.js 20+ (uji lokal v24.15.0), fungsi HTTP Vercel dan Groq melalui API percakapan. Model GPT-OSS 20B untuk instruksi dan 120B untuk pertanyaan terbuka, dengan jalur cadangan. Supabase JS 2.120.1 untuk akun opsional. Aplikasi inti memakai modul bawaan Node.js. Panggilan fungsi dibatasi oleh keadaan saat ini. Lihat [alur agen dan pengujian](docs/agen-v40.md).

## Prasyarat sistem

Peramban modern, Node.js 20+ dan npm untuk menjalankan versi lokal. Tidak ada dependensi npm tambahan untuk uji bawaan. Untuk model langsung, operator server memerlukan koneksi internet dan kunci Groq.

## Variabel lingkungan

| Nama | Kegunaan |
| --- | --- |
| `GROQ_API_KEY` | Kunci privat pada server untuk jalur model. Tanpa kunci, gunakan contoh terstruktur pada mode cadangan. |
| `STOKSIAP_PUBLIC_ORIGIN` | Asal HTTPS situs publik jika dikonfigurasi sendiri. |
| `STOKSIAP_PORT` atau `PORT` | Port server lokal, bawaan 8787. |
| `STOKSIAP_SUPABASE_URL` dan `STOKSIAP_SUPABASE_PUBLISHABLE_KEY` | Koneksi akun opsional, hanya gunakan kunci yang diperuntukkan bagi klien. |
| `STOKSIAP_WEBHOOK_URL` | Alamat HTTPS pencatatan pesanan opsional. Biarkan kosong untuk uji lokal. |

Jangan menyimpan kunci, berkas lingkungan atau URL privat di repositori.

## Menjalankan aplikasi

Jalankan `npm test`, lalu `npm start` dari akar proyek. Buka [versi lokal](http://127.0.0.1:8787/StokSiap-Katalog.html?tampilan=pc). Uji model langsung secara terpisah melalui `npm run check:groq` hanya jika kunci telah disiapkan.

## Contoh penggunaan

Di ruang Agen Belanja, proses KT-080, pilih stok wortel 0,25 kg, simulasikan pemasok habis, lalu setujui rencana pengganti Rp45.000 dan unduh CSV. Periksa nomor pesanan internal yang muncul. Tidak ada transaksi ke pemasok.

## Kredensial demo

Gunakan mode tamu tanpa akun, kata sandi, atau kunci dari juri. Gunakan data sintetis. Tombol Android menampilkan simulasi perangkat di aplikasi web.

## Lisensi dan penghargaan

Hak kode khusus proyek tetap pada pemiliknya. Paket ini tidak menyertakan lisensi penggunaan ulang umum untuk kode tersebut. Lisensi MIT milik Supabase hanya berlaku pada komponen terkait. Lihat [atribusi lengkap](docs/atribusi.md) untuk pustaka, data, gambar sintetis, bantuan AI, dan referensi penyajian.


**Pesanan berubah. Belanja ikut menyesuaikan.**

StokSiap membantu dapur katering menerapkan revisi pesanan. Agen membaca pesan pelanggan, meminta konfirmasi stok, menghitung kebutuhan, dan membandingkan pemasok simulasi. Setelah pemilik dapur menyetujui draf, server memeriksa ulang rencana, menerbitkan nomor pesanan pembelian, dan menyiapkan pesan pemasok. Pemilik memilih sendiri apakah pesan akan dikirim.

![Halaman depan StokSiap](docs/halaman-depan.jpg)

## Alur 90 detik

Mulai dari ruang kerja **Agen Belanja** di server lokal. Di layar lebar, pilihan **PC** dan **Android** ada di bilah atas; di ponsel, tampilan ponsel langsung dipakai. Durasi berikut adalah alokasi presentasi.

| Waktu | Aksi | Yang ditunjukkan |
| --- | --- | --- |
| 0–15 detik | Klik **Proses revisi**. | Pesanan KT-080 berubah dari 80 ke 90 porsi setelah tambah 20 risoles dan kurangi 10 nasi rendang. Anggaran Rp50.000 dan batas tiba 07.00 WIB. |
| 15–35 detik | Pilih **0,25 kg** saat agen menanyakan wortel. | Stok 250 g, kekurangan wortel 150 g, dan kemasan yang dibeli. Tunjukkan **Rincian bahan** serta **Aktivitas agen** bila diperlukan. Draf Pasar Pagi Rp39.000, tiba 06.30 WIB. |
| 35–65 detik | Klik **Pemasok habis**. | Rencana berganti ke Gudang Dapur Rp45.000, tiba 06.50 WIB, dengan sisa anggaran Rp5.000. Android langsung membuka **Perubahan Rencana**. |
| 65–90 detik | Setujui rencana baru, lihat nomor pesanan, lalu unduh CSV. | Server memvalidasi rencana Rp45.000 sebelum membuat pesanan pembelian. Pesan WhatsApp siap dibuka dan pengirimannya tetap di tangan pemilik. |

Kalimat pembuka. “Pesanan katering berubah. Saya akan tunjukkan cara agen meminta satu konfirmasi stok, menghitung kekurangan, dan menyusun ulang draf saat pemasoknya habis.”

Jika Groq gagal atau belum dikonfigurasi, Agen Belanja memakai aturan terstruktur untuk skenario yang dikenali dan menampilkan **Mode cadangan** apabila penafsiran atau pemeriksaan berpindah ke jalur itu. Jika koneksi browser ke server putus, pulihkan koneksi lalu tekan **Kirim ulang**. Draf terakhir dan isi pesan tetap ada selama halaman terbuka.

## Alur lain

Pilih **Periksa revisi** di halaman **Mulai** untuk menjalankan perubahan porsi langkah demi langkah. Tautan membuka bagian revisi dan mengisi pesanan KT-080 pada sesi baru. Menu atas membuka halaman Mulai, Cara Kerja, FAQ, dan Tentang. Gunakan **ID** atau **EN** untuk memilih bahasa. Pilihan ini juga berlaku di ruang kerja, termasuk saat menulis pesan ke agen dalam bahasa Inggris. Rencana dan percakapan tetap terbawa saat bahasa diganti. [Panduan menjalankan aplikasi](#jalankan-di-komputer)

1. Baca pesanan 80 porsi. Pesan pelanggan menambah 20 risoles, mengurangi 10 nasi rendang, dan menyebutkan bahwa stok wortel belum dicek. Jika kamu sudah menyimpan pesanan, pilih **Buka revisi pesanan 80 porsi**.
2. Periksa revisi dan bandingkan dua pilihan stok wortel. Pada **0,25 kg** aplikasi menyarankan beli **0,15 kg**. Pada **0,5 kg** wortel mencukupi. Klik nama bahan untuk melihat perhitungannya.
3. Konfirmasi stok **0,25 kg**, tinjau daftar, lalu setujui revisi. Pesanan aktif menjadi **90 porsi** dan daftar CSV berisi **1,25 kg beras** serta **0,15 kg wortel**.

<details>
<summary>Lihat pratinjau interaktif revisi</summary>

![Draf revisi pesanan dan perbandingan belanja](docs/revisi-pesanan.jpg)

</details>

| Pesanan KT-080 | Sebelum revisi | Setelah revisi |
| --- | ---: | ---: |
| Porsi aktif | 80 | 90 |
| Beras yang dibeli | 2 kg | 1,25 kg |
| Daging sapi yang dibeli | 0,75 kg | 0 kg |
| Santan yang dibeli | 0,25 L | 0 L |
| Wortel yang dibeli | 0 kg | 0,15 kg |

### Uji keputusan pemasok

Pilih **Susun pembelian dari daftar ini** pada daftar belanja yang disetujui. Kamu juga bisa membukanya lewat **Mulai** lalu **Susun pembelian**. Penawaran, harga, dan stok pemasok memakai data simulasi.

1. Dengan anggaran **Rp50.000** dan batas tiba **07.00 WIB**, susun rencana. Draf mengusulkan **Pasar Pagi, Rp39.000** termasuk ongkir.
2. Tandai Pasar Pagi kehabisan stok dan susun ulang. Agen memilih **Gudang Dapur, Rp45.000**, lalu memperlihatkan usulan sebelumnya.
3. Turunkan anggaran di bawah Rp45.000 saat Pasar Pagi masih kehabisan stok. Lihat batas biaya yang dibutuhkan dan pakai saran penyesuaiannya. Pemilik menyetujui draf sebelum CSV tersedia.

![Draf pembelian setelah pemasok awal kehabisan stok](docs/rencana-pemasok.jpg)

## Cara kerja

```mermaid
flowchart LR
    A[Pesan revisi pelanggan] --> B[Groq menafsirkan perubahan]
    B --> C[Draf dan pertanyaan stok]
    C --> D[Pengguna mengonfirmasi stok]
    D --> E[StokSiap menghitung kebutuhan dan belanja]
    E --> F[Pengguna menyetujui revisi]
    F --> G[Pesanan diperbarui dan CSV tersedia]
    G --> H[Periksa pemasok, ongkir, anggaran, dan tenggat]
    H --> I{Ada rencana yang memenuhi batas?}
    I -->|Ya| J[Pemilik meninjau draf pembelian]
    I -->|Tidak| K[Agen menjelaskan kendala dan opsi penyesuaian]
```

Antarmuka dan backend memakai katalog, resep, dan fungsi perhitungan yang sama. Perintah yang jelas, misalnya “Gandakan risoles”, dan jawaban singkat atas pertanyaan agen, misalnya “di kulkas masih ada 500 gram”, dibaca langsung oleh aplikasi. Pertanyaan yang jawabannya bisa dihitung juga dijawab aplikasi: perbandingan pemasok, cara menghemat, bahan tiba lebih awal, tamu bertambah, risiko rencana, sisa anggaran, dan pesan untuk klien.

Perintah lain ditafsirkan Groq dengan GPT-OSS 20B, dan pertanyaan lain dijawab dengan GPT-OSS 120B. Groq menerima data pesanan beserta kesimpulan yang sudah dihitung aplikasi. Jawabannya ditolak dan diminta ulang satu kali jika mengaku sudah mengubah pesanan, bertentangan dengan kesimpulan itu, atau menyebut harga, jam, takaran, dan jumlah porsi di luar data. Jika masih salah, aplikasi yang menjawab. Perintah yang disarankan Groq dicoba dulu pada salinan rencana, dan kalimat yang perintahnya tidak berpengaruh dibuang.

StokSiap memvalidasi perubahan, menghitung kebutuhan, lalu memilih kemasan berdasarkan stok, biaya, dan tenggat. Pada alur revisi manual, persetujuan memperbarui pesanan yang disimpan di browser. Pada Agen Belanja, persetujuan juga meminta server memvalidasi draf dan menerbitkan nomor pesanan pembelian. Pengulangan permintaan yang sama memakai nomor yang sama. Tautan WhatsApp menyiapkan teks, lalu pemilik memilih penerima dan mengirimnya jika sesuai.

## Pesanan pembelian dan pengujian

Pesanan yang diterbitkan tersedia di browser. Untuk pencatatan terpusat, penyiapan terpisah dapat memakai [contoh Google Apps Script](docs/pencatatan-google-sheet.gs) dan variabel server `STOKSIAP_WEBHOOK_URL`. Apabila pencatatan gagal, aplikasi menampilkan statusnya. Pakai data simulasi untuk uji integrasi. Layanan penerima perlu mengamankan aksesnya sebelum data operasional digunakan.

`npm test` membangun aplikasi dan menguji validasi revisi, pemilihan pemasok, persetujuan, nomor pesanan yang konsisten saat dicoba ulang, draf pesan, kegagalan webhook, dan percakapan Indonesia serta Inggris. Skenario PC dan simulasi Android juga diuji secara lokal melalui browser, dengan data pemasok simulasi dan Groq tiruan atau mode cadangan.

## Sumber data, privasi, dan batas

- Katalog sembilan menu, takaran resep, dan stok serta pesanan awal contoh ada di [`web/katalog.js`](web/katalog.js). Harga, ukuran kemasan, ketersediaan, ongkir, dan jadwal penyedia ada di [`shared/pembelian.js`](shared/pembelian.js) sebagai data simulasi proyek.
- Stok tamu tersimpan di browser. Saat pesan dikirim, backend menerima pesan, sampai delapan entri chat terbaru, dan konteks pesanan serta stok. Saat Groq dipakai, backend mengirim konteks yang diperlukan untuk giliran itu. Gunakan data contoh atau samarkan informasi pelanggan. Jika akun dikonfigurasi dan pengguna masuk, stok terkait akun disimpan di Supabase.
- StokSiap menerbitkan pesanan pembelian internal, menyiapkan teks pemasok, dan menyediakan CSV. Data pemasok adalah simulasi. Pengiriman pesan, konfirmasi stok pemasok, pemenuhan, dan pembayaran ada di luar aplikasi.
- Sumber visual makanan dan teknologi dicatat pada [daftar atribusi](docs/atribusi.md).
- [Panduan uji dampak waktu, biaya, dan limbah](docs/uji-dampak.md) · [Lembar CSV kosong](docs/lembar-uji-dampak.csv). Angka di alur 90 detik berasal dari simulasi. Penghematan nyata masih perlu diukur.

| Bagian | Isi |
| --- | --- |
| [`web/`](web/) | Halaman depan, katalog, antarmuka revisi, dan aset menu |
| [`agent/`](agent/) | Backend HTTP dan pemanggilan fungsi Groq |
| [`shared/`](shared/) | Perhitungan kombinasi pemasok, kemasan, ongkir, dan tenggat, serta pembacaan pesan berbahasa Inggris |
| [`scripts/`](scripts/) | Build halaman dan backend yang dapat dijalankan |
| [`tests/`](tests/) | Pengujian katalog, revisi, pemasok, persetujuan, CSV, agen berbahasa Inggris, dan integrasi Groq tiruan |

## Jalankan di komputer

Gunakan Node.js 20 atau lebih baru. Jalankan perintah dari folder yang berisi README ini.

```sh
npm start
```

Buka [Agen Belanja secara lokal](http://127.0.0.1:8787/StokSiap-Katalog.html?tampilan=pc). Skenario juri berjalan lewat server lokal tanpa kunci Groq. Di Android, gunakan tautan [simulasi Android lokal](http://127.0.0.1:8787/StokSiap-Katalog.html?tampilan=android). Jika kunci tersedia dan kamu ingin menguji Groq langsung, masukkan kunci di PowerShell 7, uji agen, lalu jalankan aplikasi dalam sesi yang sama.

```powershell
$env:GROQ_API_KEY = Read-Host 'Tempel API key Groq' -MaskInput
npm run check:groq
if ($LASTEXITCODE -eq 0) { npm start }
```

Perintah `check:groq` menguji interpretasi pesan, hitung belanja, dan pemilihan pemasok pengganti. Kunci dibaca oleh backend. [Cara membuat API key Groq](https://console.groq.com/keys)

Jalankan `npm test` untuk menguji aplikasi dengan Groq tiruan. Untuk hosting, gunakan `npm start` dan atur `GROQ_API_KEY` serta `STOKSIAP_PUBLIC_ORIGIN` di lingkungan server. Isi `STOKSIAP_PUBLIC_ORIGIN` dengan URL HTTPS yang dibuka pengguna.

## Deploy ke Vercel

Gunakan folder proyek yang sudah ditautkan ke proyek StokSiap Expert. Konfigurasi `vercel.json` menyiapkan halaman statis dan fungsi API. Isi `GROQ_API_KEY` dan konfigurasi opsional lewat **Settings → Environment Variables** untuk lingkungan yang dipilih. Simpan kunci di lingkungan server. Setelah perubahan disetujui untuk produksi, jalankan `vercel deploy --prod` dari folder yang sudah ditautkan dan uji domain utama. Untuk domain tambahan, isi `STOKSIAP_PUBLIC_ORIGIN` dengan origin HTTPS domain tersebut. [Panduan lingkungan Vercel](https://vercel.com/docs/environment-variables/managing-environment-variables)

## Tampilan Android dan PC

Pilih **Android** untuk melihat aplikasi di dalam bingkai HP atau **PC** untuk tampilan lebar. Kedua pilihan ada di bilah atas aplikasi pada layar lebar. Isian dan hasil tetap bisa dilanjutkan saat berpindah tampilan.

## Stok tersimpan dan akun

Di panel **Lihat dan ubah stok dapur**, setiap perubahan valid langsung tersimpan di browser. Nilai `0` berarti stok habis. Nilai yang dikosongkan berarti stok belum diketahui. Skenario revisi KT-080 di halaman demo memiliki penyimpanan terpisah agar data kerja yang sudah ada tetap utuh.

Untuk mengaktifkan tombol **Akun**, siapkan proyek Supabase, jalankan `database/stoksiap-stock.sql` di SQL Editor, dan aktifkan Google sebagai penyedia login. Daftarkan `https://stoksiap-expert.vercel.app/StokSiap-Katalog.html` pada Redirect URLs di Supabase Auth. Tambahkan `STOKSIAP_SUPABASE_URL` dan `STOKSIAP_SUPABASE_PUBLISHABLE_KEY` ke lingkungan Vercel Production, lalu deploy ulang. Gunakan kunci yang diawali `sb_publishable_`. [Panduan masuk dengan Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)

Stok akun disimpan per bahan dan dibatasi oleh kebijakan akses per pengguna. Data stok tamu tetap di perangkat. Pengguna dapat memilih **Salin stok dari browser** saat akun baru masih kosong. SDK browser memuat `@supabase/supabase-js` versi 2.120.1 dari aset lokal saat akun dikonfigurasi. Lisensi SDK ada di `web/mobile/StokSiap-Supabase-LICENSE.txt`.

Format penyajian proyek terinspirasi oleh README CashDiff. [CashDiff](https://github.com/barisparlakk/Cashdiff)
