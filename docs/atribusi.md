# Sumber dan batas penggunaan v40

| Komponen | Sumber dan pemakaian |
| --- | --- |
| Pesanan KT-080, resep, stok | Contoh sintetis proyek di `web/katalog.js` dan antarmuka agen. Takaran untuk simulasi. |
| Pemasok, ongkir, waktu, ukuran kemasan | Data sintetis di `shared/pembelian.js`. Tidak ada hubungan transaksi atau verifikasi harga pasar. |
| Gambar utama | Gambar buatan AI OpenAI untuk StokSiap, dipakai pada `web/assets/hero.jpg` dan pratinjau sosial. |
| Sembilan menu | Satu ilustrasi kisi 3 × 3 buatan AI OpenAI untuk StokSiap, diolah menjadi `web/assets/menu-0.jpg` sampai `menu-8.jpg`. |
| Dokumentasi | Tangkapan layar aplikasi StokSiap. Gambar di README merupakan ilustrasi fitur. Bukti pengumpulan mengacu pada rekaman publik v40. |
| Identitas visual | Ikon proyek digunakan di antarmuka dan manifest. Sampul proposal dan surat berasal dari panitia Tech League GDGoC IPB. |
| Supabase | [supabase-js](https://github.com/supabase/supabase-js) v2.120.1. Hak cipta 2020 Supabase. Salinan [lisensi MIT](../web/mobile/StokSiap-Supabase-LICENSE.txt) menyertai pustaka lokal. |
| Model | GPT-OSS 20B dan 120B diakses melalui [API Groq](https://console.groq.com/docs/api-reference). Bobot model tidak didistribusikan. |
| Dukungan pengembangan | ChatGPT/Codex dan Claude membantu ide, pengembangan kode, pemeriksaan, perbaikan, pengujian dan materi. Gambar makanan dibuat lewat pembangkitan gambar OpenAI. |
| Referensi | [CashDiff](https://github.com/barisparlakk/Cashdiff) sebagai acuan penyajian halaman dan README. |
| Layanan opsional | Vercel untuk hosting, Google Apps Script untuk contoh pencatatan dan WhatsApp untuk membuka teks secara manual. |

Urutan berkas menu dari indeks 0 sampai 8 ialah Nasi Ayam Kuning, Nasi Rendang, Nasi Tempe Orek, Ayam Kecap, Telur Balado, Capcay Sayur, Risoles Sayur, Perkedel Kentang dan Es Teh Lemon. Ilustrasi bersifat representatif. Gunakan data resep di aplikasi untuk perhitungan.
