'use strict';

// Teks Indonesia di halaman menjadi kunci terjemahannya. Teks yang berubah-ubah memakai say() di tempatnya.
const englishText = {
  'StokSiap Expert | Agen Belanja': 'StokSiap Expert | Shopping Agent',
  'Susun dan sesuaikan rencana belanja katering dengan Agen Belanja StokSiap Expert.': 'Plan and adjust catering shopping with the StokSiap Expert shopping agent.',

  // Bilah atas dan navigasi
  'Ruang kerja StokSiap': 'StokSiap workspaces',
  'Agen Belanja': 'Shopping agent',
  Katalog: 'Catalog',
  Stok: 'Stock',
  Aktivitas: 'Activity',
  'Alur manual': 'Manual flow',
  'Tampilan': 'View',
  'Pilih bahasa': 'Choose a language',
  Akun: 'Account',
  'Ke Agen Belanja': 'Skip to the shopping agent',
  'Navigasi aplikasi': 'App navigation',
  Agen: 'Agent',
  Pesanan: 'Order',
  Revisi: 'Revision',
  Belanja: 'Buy',

  // Katalog, pesanan, dan stok
  'StokSiap, kembali ke halaman depan': 'StokSiap, back to the home page',
  'Cari menu atau bahan': 'Search dishes or ingredients',
  'Cari menu atau bahan…': 'Search dishes or ingredients…',
  'Katalog Dapur': 'Kitchen catalog',
  'Pilih menu dan jumlah porsi untuk besok. StokSiap akan menjumlahkan bahan dari seluruh pesanan dan mengecek stok dapur.': 'Choose dishes and portions for tomorrow. StokSiap adds up the ingredients for the whole order and checks your kitchen stock.',
  'Buka agen belanja': 'Open the shopping agent',
  'Buka pesanan 80 porsi': 'Open the 80-portion order',
  'Pilih menu': 'Choose dishes',
  'Kategori menu': 'Dish categories',
  'Menu tidak ditemukan. Pakai kata kunci atau kategori yang berbeda.': 'No dishes found. Use a different keyword or category.',
  'Pesanan dapur': 'Kitchen order',
  'Stok dapur': 'Kitchen stock',
  'Tambahkan menu untuk mulai.': 'Add a dish to get started.',
  'Buka pesanan 50 porsi': 'Open the 50-portion order',
  'Kosongkan pesanan': 'Clear order',
  'Susun daftar belanja': 'Build shopping list',
  'Lihat dan ubah stok dapur': 'View and edit kitchen stock',
  'Perubahan stok langsung disimpan di browser ini.': 'Stock changes are saved in this browser right away.',
  'StokSiap · Belanja katering': 'StokSiap · Catering shopping',
  'Mode lokal': 'Local mode',
  'Bahan untuk satu porsi': 'Ingredients for one portion',
  Tutup: 'Close',
  'Tambah ke pesanan': 'Add to order',

  // Agen belanja
  'Pesanan berubah? Belanja ikut menyesuaikan.': 'Order changed? Your shopping keeps up.',
  'Ubah porsi lewat chat. StokSiap cek stok, hitung kekurangan, dan susun draf belanja.': 'Change portions in the chat. StokSiap checks stock, works out what is missing, and drafts the shopping list.',
  'Progres belanja': 'Shopping progress',
  '1. Revisi pesanan': '1. Revise the order',
  '2. Cek stok dan biaya': '2. Check stock and cost',
  'Pesan masuk': 'Incoming message',
  'Besok · 11.30 WIB · 80 porsi': 'Tomorrow · 11:30 a.m. WIB · 80 portions',
  '“Tambahkan 20 risoles dan kurangi 10 nasi rendang.”': '“Add 20 vegetable rolls and remove 10 beef rendang rice boxes.”',
  'Anggaran Rp50.000, bahan tiba sebelum 07.00 WIB': 'Budget Rp50,000, ingredients arrive before 7:00 a.m. WIB',
  Klik: 'Click',
  ', atau tulis perubahan pesananmu di chat.': ', or write your order change in the chat.',
  'Jawab kalau agen bertanya soal stok, lalu periksa jumlah beli, biaya, dan jam tibanya.': 'Answer if the agent asks about stock, then check the amounts, cost, and arrival time.',
  'Kalau pemasoknya kehabisan stok, klik': 'If the supplier runs out of stock, click',
  '. Agen mencari penggantinya.': '. The agent finds a replacement.',
  '3. Setujui belanja': '3. Approve the shopping',
  'Proses revisi': 'Process revision',
  'Cara pakai': 'How to use',
  Pilih: 'Choose',
  '0,25 kg': '0.25 kg',
  'Pemasok habis': 'Supplier sold out',
  'Setujui draf. StokSiap membuat pesanan pembelian dan pesan yang tinggal kamu kirim ke pemasok.': 'Approve the draft, then download the shopping list as a CSV.',
  'Chat dengan StokSiap': 'Chat with StokSiap',
  'Lihat aktivitas': 'View activity',
  'Pesanan dan stok dapur saat ini': 'Current kitchen order and stock',
  'Chat dan jawaban cepat': 'Chat and quick replies',
  Percakapan: 'Conversation',
  'Ada perubahan pesanan? Ceritakan di sini, atau proses pesan yang masuk di atas.': 'Has an order changed? Tell me here, or process the incoming message above.',
  'Jawaban cepat untuk stok': 'Quick replies for stock',
  'Stok habis': 'None left',
  'Habis (0 kg)': 'None left (0 kg)',
  'Belum dicek': 'Not checked yet',
  'Pakai asumsi stok kosong. Kirim jumlah sebenarnya untuk hitung ulang.': 'This assumes there is none in stock. Send the real amount to recalculate.',
  'Lihat rincian': 'View details',
  Pesanmu: 'Your message',
  'Misalnya, tambah 20 risoles.': 'For example, add 20 vegetable rolls.',
  Kirim: 'Send',
  'Isi pesan KT-080': 'Fill in KT-080',
  'Chat baru': 'New chat',
  'Kirim ulang': 'Send again',
  'Kenapa jumlah belinya berbeda?': 'Why this quantity?',
  'Jumlah belinya?': 'Why this quantity?',
  'Pemasok lain?': 'Other suppliers?',
  'Rencana aktif': 'Active plan',
  'Kembali ke chat': 'Back to chat',
  Anggaran: 'Budget',
  'Batas tiba': 'Arrive by',
  'Kirim pesan atau proses revisi yang masuk untuk menyusun belanja.': 'Send a message or process the incoming revision to plan the shopping.',
  'Perlu disetujui ulang': 'Needs approval again',
  'Rencana berubah. Setujui draf baru untuk mengunduh CSV.': 'The plan changed. Approve the new draft to download the CSV.',
  Pemasok: 'Supplier',
  'Total belanja': 'Shopping total',
  'Jadwal tiba': 'Arrival',
  'Sisa anggaran': 'Budget left',
  'Rincian bahan': 'Ingredient details',
  'Kekurangan bahan': 'Missing ingredients',
  'Jumlah beli per pemasok': 'To buy from each supplier',
  'Setujui draf': 'Approve draft',
  'Unduh CSV': 'Download CSV',
  'Lihat perubahan': 'View changes',
  'Setelah disetujui, StokSiap membuat pesanan pembelian dan menyiapkan pesannya. Kamu yang mengirim ke pemasok.': 'After you approve, StokSiap creates a purchase order and prepares the message. You send it to the supplier.',
  'Kirim ke pemasok': 'Send to supplier',
  'Pesanan pembelian': 'Purchase orders',
  'Buat pesanan lagi': 'Create the order again',
  'Aktivitas agen': 'Agent activity',
  Siap: 'Ready',
  'Langkah agen muncul setelah pesan dikirim.': 'The agent’s steps appear after you send a message.',
  'Langkah agen': 'Agent steps',
  'Perubahan rencana': 'Plan change',
  'Persetujuan sebelumnya berlaku untuk rencana lama.': 'Your earlier approval was for the old plan.',
  'Rencana awal': 'Original plan',
  Tiba: 'Arrives',
  'Rencana baru': 'New plan',
  'Selisih biaya': 'Cost difference',
  'Perubahan jadwal': 'Schedule change',
  'Setujui rencana baru': 'Approve new plan',
  'Draf disetujui': 'Draft approved',
  'Proses ulang KT-080': 'Process KT-080 again',

  // Revisi pesanan
  'Bagian alur manual': 'Manual flow sections',
  'Revisi pesanan katering': 'Catering order revision',
  'Periksa pesan pelanggan, konfirmasi stok, lalu tinjau daftar belanja sebelum menerapkan revisi.': 'Check the customer’s message, confirm the stock, then review the shopping list before applying the revision.',
  'Pesanan KT-080': 'Order KT-080',
  'KT-080 · Katering rapat kantor': 'KT-080 · Office meeting catering',
  'Besok · 11.30 WIB ·': 'Tomorrow · 11:30 a.m. WIB ·',
  '80 porsi aktif': '80 active portions',
  'Tutup pesanan': 'Close order',
  'Progres revisi': 'Revision progress',
  'Pesan pelanggan': 'Customer message',
  'Misalnya: Tambah 20 Risoles Sayur. Stok wortel belum dicek.': 'For example: Add 20 vegetable rolls. Carrot stock has not been checked.',
  'Periksa revisi': 'Check revision',
  'Buka revisi pesanan 80 porsi': 'Open the 80-portion revision',
  'Pesanan menunggu revisi': 'Waiting for a revision',
  'untuk melihat perubahan porsi. Kalau stok bahan belum diketahui, isi jumlahnya saat diminta.': 'to see how the portions change. If a stock amount is unknown, enter it when asked.',
  'Revisi disetujui': 'Revision approved',
  'Lihat daftar yang disetujui': 'View the approved list',
  'Draf perubahan pesanan': 'Draft order changes',
  'Cek stok dapur': 'Check kitchen stock',
  'Konfirmasi stok': 'Confirm stock',
  'Dampak revisi': 'Revision impact',
  'Porsi awal → revisi': 'Portions before → after',
  'Bahan dibeli awal → revisi': 'Ingredients to buy before → after',
  'Bandingkan kebutuhan atau jumlah beli': 'Compare needs or amounts to buy',
  'Jumlah beli': 'To buy',
  'Kebutuhan resep': 'Recipe needs',
  'Perubahan jumlah belanja': 'Changes in the amounts to buy',
  Bahan: 'Ingredient',
  'Beli awal': 'Buy before',
  'Beli revisi': 'Buy after',
  Selisih: 'Difference',
  'Tinjau daftar belanja': 'Review shopping list',
  'Ubah jawaban stok': 'Change stock answers',
  'Buang draf': 'Discard draft',
  'Rencana belanja': 'Shopping plan',
  'Kebutuhan dan stok bahan': 'Ingredient needs and stock',
  Butuh: 'Needed',
  'Lihat langkah agen dan perhitungannya': 'See the agent’s steps and calculations',
  'Setujui dan simpan': 'Approve and save',
  'Susun pembelian dari daftar ini': 'Plan the purchase from this list',

  // Rencana pembelian
  'Rencana pembelian': 'Purchase plan',
  'Pilih pemasok yang bisa memenuhi kebutuhan sebelum dapur mulai masak.': 'Choose suppliers that can deliver before the kitchen starts cooking.',
  'Kebutuhan bahan': 'Ingredients needed',
  'Isi beras dan wortel': 'Fill in rice and carrots',
  'Anggaran (Rp)': 'Budget (Rp)',
  Prioritas: 'Priority',
  'Biaya terendah': 'Lowest cost',
  'Tiba paling awal': 'Earliest arrival',
  'Tandai pemasok kehabisan stok': 'Mark suppliers as sold out',
  'Lihat penawaran dan ongkir': 'View offers and delivery fees',
  'Susun rencana pembelian': 'Build purchase plan',
  'Usulan pembelian': 'Purchase proposal',
  'Ubah jam tiba, anggaran, atau stok pemasok untuk melihat rencana yang tersedia.': 'Change the arrival time, budget, or supplier stock to see the available plans.',
  'Rincian usulan pembelian': 'Purchase proposal details',
  'Bahan dan pemasok': 'Ingredient and supplier',
  Dibeli: 'Buying',
  Biaya: 'Cost',
  'Bandingkan rencana lain': 'Compare other plans',
  'Lihat langkah pengambilan keputusan': 'See the decision steps',
  'Setujui draf pembelian': 'Approve purchase draft',
  'Unduh draf CSV': 'Download draft CSV',

  // Akun
  'Akun StokSiap': 'StokSiap account',
  'Masuk agar stok tersedia di perangkat lain.': 'Sign in to use your stock on other devices.',
  'Masuk dengan Google': 'Sign in with Google',
  'Salin stok dari browser': 'Copy stock from this browser',
  'Sinkronkan stok': 'Sync stock',
  Keluar: 'Sign out'
};
const languageKey = 'stok-siap.home.language';
const carryKey = 'stok-siap.ganti-bahasa';

function translatePage() {
  const translate = (text) => {
    const key = text.replace(/\s+/g, ' ').trim();
    return Object.hasOwn(englishText, key) ? text.replace(text.trim(), () => englishText[key]) : text;
  };
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode;
    if (!node.parentElement.closest('script, style')) node.data = translate(node.data);
  }
  for (const name of ['aria-label', 'placeholder']) {
    for (const element of document.querySelectorAll(`[${name}]`)) element.setAttribute(name, translate(element.getAttribute(name)));
  }
  document.title = translate(document.title);
  const description = document.querySelector('meta[name="description"]');
  description.content = translate(description.content);
}

function switchLanguage(language) {
  if (language === appLanguage) return;
  try { localStorage.setItem(languageKey, language); }
  catch { /* Alamat halaman tetap membawa pilihan bahasa. */ }
  const orNew = (id, example) => get(id).value === example ? true : get(id).value;
  try {
    sessionStorage.setItem(carryKey, JSON.stringify({
      cart, purchase: purchaseToCarry(), goal: goalToCarry(),
      revisionText: orNew('revision-text', revisionExample), goalText: orNew('goal-message', goalSample)
    }));
  } catch { /* Bahasa tetap berganti, tanpa pekerjaan yang belum disimpan. */ }
  const address = new URL(location.href);
  address.searchParams.set('lang', language);
  location.replace(address);
}

// Mengembalikan pekerjaan yang dibawa dari halaman sebelum bahasa diganti.
function prepareLanguage() {
  if (!document.querySelectorAll) return null;
  if (isEnglish()) translatePage();
  delete document.documentElement.dataset.translating;
  for (const button of document.querySelectorAll('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === appLanguage));
    button.addEventListener('click', () => switchLanguage(button.dataset.language));
  }
  let preferred = null;
  let carried = null;
  try {
    preferred = localStorage.getItem(languageKey);
    carried = JSON.parse(sessionStorage.getItem(carryKey));
    sessionStorage.removeItem(carryKey);
  } catch { /* Penyimpanan yang diblokir tidak menghalangi aplikasi. */ }
  if (isEnglish() || preferred === 'en') {
    for (const link of document.querySelectorAll('a[href^="StokSiap-"]')) {
      const [page, section] = link.getAttribute('href').split('#');
      link.setAttribute('href', `${page}?lang=${appLanguage}${section ? `#${section}` : ''}`);
    }
  }
  return carried;
}
