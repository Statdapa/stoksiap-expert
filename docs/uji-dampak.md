# Uji dampak StokSiap

Lembar [CSV kosong](lembar-uji-dampak.csv) disiapkan untuk pengukuran. Nilai dari skenario demo dipakai untuk memeriksa fungsi aplikasi. Klaim dampak memerlukan pesanan, penawaran, dan catatan dapur nyata.

## Rancang perbandingan

1. Pilih beberapa pesanan katering nyata yang direvisi. Samarkan identitas pelanggan dan beri kode per kasus. Simpan revisi menu, resep per porsi, stok terhitung, penawaran berstempel waktu, ukuran kemasan, ongkir, anggaran, dan tenggat sebagai masukan yang sama untuk kedua metode.
2. Jalankan **Manual** dengan cara dapur biasa, lalu **StokSiap** pada kasus yang sama. Bergantian memilih metode pertama antar kasus untuk mengurangi efek latihan. Catat operator, urutan, dan kendala seperti koneksi atau klarifikasi stok. Tahan perubahan penawaran antar metode dengan memakai salinan penawaran pada waktu yang sama.
3. Mulai waktu saat operator menerima revisi dan seluruh dokumen masukan yang disepakati. Akhiri saat daftar belanja akhir siap disetujui dan lolos pengecekan porsi, bahan, kemasan, total dengan ongkir, stok, dan tenggat. Masukkan jeda klarifikasi, percobaan ulang, dan koreksi dalam pengukuran. Catat percobaan yang gagal dan alasannya.
4. Untuk biaya, rekam total masing-masing rencana yang memenuhi semua batas, termasuk ongkir. Simpan bukti penawaran, atau nota saat terjadi pembelian nyata. Catat jenis buktinya karena biaya rencana dan biaya aktual menjawab pertanyaan yang berbeda.
5. Untuk limbah, catat sisa bahan yang masih bisa dipakai secara terpisah dari bahan yang benar-benar dibuang. Timbang bahan buang dengan satuan dan jendela observasi yang sama untuk kedua metode, misalnya sampai akhir hari produksi. Jika satu pesanan hanya dijalankan dengan satu metode, kolom limbah metode kedua dibiarkan kosong. Laporkan selisih rencana sisa bahan hanya sebagai perkiraan.

## Hitung dan laporkan

| Metrik | Cara menghitung |
| --- | --- |
| Selisih waktu | Detik Manual dikurangi detik StokSiap. Persentase menggunakan waktu Manual sebagai pembagi saat lebih dari nol. |
| Selisih biaya | Total Manual termasuk ongkir dikurangi total StokSiap termasuk ongkir, untuk rencana valid pada kasus dan basis bukti yang sama. |
| Selisih limbah | Kilogram bahan yang benar-benar dibuang pada Manual dikurangi hasil StokSiap, hanya jika kedua pengamatan tersedia dan layak dibandingkan. |

Gunakan satu baris per metode pada setiap kasus. Kosongkan nilai yang belum diamati dan catat alasannya. Isi nol hanya saat benar-benar terukur nol. Laporkan jumlah pasangan yang valid, median selisih tiap metrik, dan rentangnya. Laporkan juga jumlah percobaan gagal atau memerlukan koreksi. Nilai negatif berarti StokSiap lebih lama, lebih mahal, atau menghasilkan limbah lebih tinggi pada pasangan itu.

Untuk presentasi, sebutkan jenis bukti, jumlah kasus, dan batas perbandingan. Jika data limbah atau nota belum tersedia, tandai metrik tersebut sebagai belum diukur.
