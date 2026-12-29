'use strict';

// Pesanan pembelian hanya boleh terbit dari draf yang disetujui dan masih cocok dengan hitungan server.
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createServer } = require('../dist/StokSiap-Server.cjs');

const stock = { rice: 4000, chicken: 4500, beef: 2000, beans: 3000, coconut: 750, tempe: 1500, oil: 1200, soy: 450, egg: 45, chili: 900, carrot: 250, broccoli: 1100, potato: 2600, wrap: 40, crumbs: 700, tea: 7000, lemon: 850, syrup: 900 };
const state = { cart: { 'ayam-kuning': 40, 'nasi-rendang': 15, 'nasi-tempe': 15, risoles: 20 }, stock, budget: 50000, deadline: '07:00', priority: 'cost', unavailable: [] };
const listen = async (server) => { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; };
const post = async (origin, body, query = '', headers = {}) => {
  const response = await fetch(`${origin}/api/pesanan${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
};

(async () => {
  const received = [];
  let sheetStatus = 200;
  const sheet = http.createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    received.push(JSON.parse(text));
    response.writeHead(sheetStatus).end('{}');
  });
  const webhook = await listen(sheet);
  const plain = createServer({ apiKey: '', webhook: null });
  const linked = createServer({ apiKey: '', webhook });
  const [origin, linkedOrigin] = [await listen(plain), await listen(linked)];
  try {
    const goal = await (await fetch(`${origin}/api/tujuan`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Ubah anggaran jadi Rp50.000', state: { ...state, budget: 60000 }, history: [] }) })).text();
    const { option } = JSON.parse(goal.trim().split('\n').at(-1)).result;
    assert.equal(option.total, 39000);
    const approval = { approved: true, requestId: 'uji-pesanan-01', state, optionId: option.id, total: option.total };

    const created = await post(origin, approval);
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const { order, recorded, steps } = created.body;
    assert.match(order.id, /^PO-\d{6}-[0-9A-F]{5}$/);
    assert.deepEqual([order.total, order.arrival, order.portions, recorded], [39000, '06:30', 90, 'browser']);
    assert.deepEqual(steps.map(({ name }) => name), ['periksa_persetujuan', 'buat_pesanan', 'siapkan_pesan']);
    assert.equal(order.suppliers.length, 1);
    assert.match(order.suppliers[0].message, /^Halo Pasar Pagi,[\s\S]*PO-[\s\S]*- Beras: 2 × 1 kg\n- Wortel: 1 × 0,25 kg[\s\S]*Total Rp 39\.000[\s\S]*07\.00 WIB/);

    // Kirim ulang permintaan yang sama tidak membuat pesanan kedua.
    assert.equal((await post(origin, approval)).body.order.id, order.id);
    assert.notEqual((await post(origin, { ...approval, requestId: 'uji-pesanan-02' })).body.order.id, order.id);

    const english = await post(origin, approval, '?lang=en');
    assert.match(english.body.order.suppliers[0].message, /^Hello Pasar Pagi,[\s\S]*- Rice: 2 × 1 kg[\s\S]*Total Rp39,000[\s\S]*7:00 a\.m\. WIB/);
    assert.doesNotMatch(english.body.steps.map(({ detail }) => detail).join(' '), /pesanan|cocok|dibuat/);

    // Gerbang persetujuan: tanpa persetujuan, atau dengan angka dan batas yang tidak cocok, tidak ada pesanan.
    for (const [change, status] of [
      [{ approved: false }, 403], [{ approved: 'true' }, 403], [{ requestId: 'x' }, 400], [{ state: null }, 400], [{ total: 1000 }, 409], [{ optionId: '7' }, 409],
      [{ state: { ...state, budget: 30000 } }, 409], [{ state: { ...state, budget: null } }, 409], [{ state: { ...state, deadline: '06:00' } }, 409], [{ state: { ...state, deadline: null } }, 409],
      [{ state: { ...state, unavailable: ['pasar-pagi'] } }, 409], [{ state: { ...state, stock: { ...stock, carrot: null } } }, 409], [{ state: { ...state, estimateStock: true } }, 409],
      [{ state: { ...state, cart: { 'ayam-kuning': 1 } } }, 409]
    ]) {
      const refused = await post(linkedOrigin, { ...approval, ...change });
      assert.equal(refused.status, status, JSON.stringify(change).slice(0, 80));
      assert.equal(refused.body.order, undefined);
    }
    assert.equal((await post(origin, approval, '', { Origin: 'https://situs-lain.example' })).status, 403);
    assert.equal(received.length, 0);

    // Lembar pembelian menerima pesanan yang sama; kalau gagal, pesanan tetap dibuat dan kegagalannya terlihat.
    const logged = await post(linkedOrigin, approval);
    assert.equal(logged.body.recorded, 'webhook');
    assert.deepEqual([received[0].id, received[0].total, received[0].suppliers, received[0].lines.length], [logged.body.order.id, 39000, 'Pasar Pagi', 2]);
    assert.doesNotMatch(JSON.stringify(logged.body), new RegExp(webhook));
    sheetStatus = 500;
    const failed = await post(linkedOrigin, approval);
    assert.deepEqual([failed.status, failed.body.recorded, failed.body.steps.find(({ name }) => name === 'catat_pesanan').level], [200, 'failed', 'warning']);
    console.log('Pesanan pembelian: persetujuan, hitung ulang server, nomor tetap, pesan pemasok, dan pencatatan lembar lulus.');
  } finally { for (const server of [plain, linked, sheet]) server.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
