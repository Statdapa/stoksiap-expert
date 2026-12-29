# Jejak agen pada KT-080

1. `web/tujuan.js` mengirim pesan dan keadaan aktif ke `/api/tujuan`. `agent/tujuan.js` dapat menangani perintah yang dikenali secara langsung. Pada jalur model, kode membatasi fungsi yang boleh dipanggil dan memeriksa hasilnya sebelum menerapkan perubahan.
2. `atur_tujuan` menampung revisi. Jika perlu, `minta_klarifikasi` meminta data. Nilai nol adalah stok yang sudah diketahui. Estimasi perlu dikonfirmasi sebelum draf final. Fungsi `konfirmasi_stok_cukup` menangani stok memadai.
3. `bandingkan_pemasok` menggunakan perhitungan di `shared/pembelian.js`. Pasar Pagi dikeluarkan saat dinyatakan habis. Lihat panel Aktivitas agen untuk hasil per langkah, bukan transkrip mentah model.
4. Pemilik menekan tombol persetujuan. `/api/pesanan` memanggil `agent/pesanan.js`. Validasi menolak permintaan tanpa persetujuan atau hitungan yang sudah tidak sesuai. Nomor pesanan internal dibuat setelah validasi. Pengiriman pesan dan pembayaran berada di luar alur.
5. Hasil contoh v40 adalah 90 porsi, kekurangan beras 1,25 kg dan wortel 150 g. Pengganti menawarkan 3 kemasan beras 0,5 kg dan 1 kemasan wortel 250 g. Bahan Rp41.500 ditambah ongkir Rp3.500. Tiba pukul 06.50 WIB.

## Verifikasi yang dapat diulang

`npm test` menjalankan build dan tujuh rangkaian uji. Berkas di `tests/` meliputi katalog, agen, revisi, pembelian, tujuan, pesanan dan bahasa Inggris. Respons Groq dan kegagalan pencatatan dapat disimulasikan. Uji ini tidak mengukur ketersediaan jaringan produksi.

Pada rekaman 95,943 detik, lihat detik 24 (klarifikasi), 41 (stok dan kemasan), 58 (aktivitas dan perencanaan ulang), serta 90 (nomor pesanan dan CSV). Nomor pesanan berbeda untuk percobaan baru.
