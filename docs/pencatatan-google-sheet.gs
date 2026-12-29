// Google Apps Script: mencatat setiap pesanan yang disetujui di StokSiap ke Google Sheet.
// Pasang: buka Google Sheet → Ekstensi → Apps Script → tempel kode ini → Terapkan → Deployment baru
// → Aplikasi web → Jalankan sebagai "Saya", Akses "Siapa saja" → salin URL-nya ke STOKSIAP_WEBHOOK_URL di Vercel.
const KOLOM = ['No. pesanan', 'Dibuat', 'Pemasok', 'Porsi', 'Total', 'Tiba', 'Batas tiba', 'Rincian'];

function doPost(event) {
  const pesanan = JSON.parse(event.postData.contents);
  if (!/^PO-\d{6}-[0-9A-F]{5}$/.test(pesanan.id)) throw new Error('Nomor pesanan tidak valid.');
  const kunci = LockService.getScriptLock();
  kunci.waitLock(5000);
  try {
    const lembar = SpreadsheetApp.getActive().getSheets()[0];
    if (!lembar.getLastRow()) lembar.appendRow(KOLOM);
    const sudahAda = lembar.getRange('A:A').createTextFinder(pesanan.id).matchEntireCell(true).findNext();
    const rincian = pesanan.lines.map((baris) => `${baris.ingredient} ${baris.amount}`).join('; ');
    // Tanda kutip di depan menjaga isi sel tetap teks, bukan rumus.
    const teks = (nilai) => `'${nilai}`;
    if (!sudahAda) lembar.appendRow([pesanan.id, new Date(pesanan.createdAt), teks(pesanan.suppliers), Number(pesanan.portions), Number(pesanan.total), teks(pesanan.arrival), teks(pesanan.deadline), teks(rincian)]);
  } finally { kunci.releaseLock(); }
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}
