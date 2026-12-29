'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('./../dist/StokSiap-Server.cjs');

const base = {
  cart: { 'ayam-kuning': 40, 'nasi-rendang': 25, 'nasi-tempe': 15 },
  stock: { rice: 4000, chicken: 4500, beef: 2000, beans: 3000, coconut: 750, tempe: 1500, oil: 1200, soy: 450, carrot: 1800, potato: 2600, wrap: 40, crumbs: 700 }
};
const update = {
  changes: [{ menuId: 'risoles', operation: 'add', portions: 20 }, { menuId: 'nasi-rendang', operation: 'subtract', portions: 10 }],
  unknownStock: ['carrot'], budget: 50000, deadline: '07:00'
};

async function main() {
  let script;
  let callIndex = 0;
  const server = createServer({ apiKey: 'mock', complete: async ({ messages, tools, model, tool_choice }) => {
    if (!tools) {
      if (script[0]?.[0] === 'batas_model') {
        const [, limited] = script.shift();
        assert.equal(model, limited);
        throw Object.assign(new Error('Batas model.'), { groq: { providerStatus: 429 } });
      }
      if (script[0]?.[0] === 'jawab_ulang') {
        const [, content, check] = script.shift();
        check(messages, model);
        return { choices: [{ message: { content } }] };
      }
      if (script[0]?.[0] === 'jawab_bebas') {
        const [, content, check] = script.shift();
        if (check) check(JSON.parse(messages.at(-1).content), model, messages[0].content);
        return { choices: [{ message: { content } }] };
      }
      throw Object.assign(new Error('Groq sedang membatasi percakapan.'), { groq: { providerStatus: 429 } });
    }
    const next = script.shift();
    assert.ok(next);
    const [name, args = {}, check] = next;
    assert.equal(tool_choice.function.name, name);
    assert.deepEqual(tools.map((tool) => tool.function.name), [name]);
    if (check) check(messages);
    return { choices: [{ message: { tool_calls: [{ id: `call-${++callIndex}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] };
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}/api/tujuan`;

  async function execute(body, calls, expectedSteps) {
    script = calls;
    const response = await fetch(address, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /ndjson/);
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(events.shift().type, 'start');
    const end = events.pop();
    assert.equal(end.type, 'result', end.error);
    assert.deepEqual(events.map(({ type, step }) => { assert.equal(type, 'step'); return step.name; }), expectedSteps);
    assert.equal(script.length, 0);
    return end.result;
  }

  try {
    const question = await execute({ ...base, message: 'Tambah 20 risoles, kurangi 10 rendang, stok wortel belum dicek. Anggaran Rp50.000, tiba 07.00.' },
      [['minta_klarifikasi', { question: 'Berapa stok wortel?' }]], ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
    assert.equal(question.status, 'clarify');
    assert.match(question.question, /wortel/i);
    assert.deepEqual(question.state.awaiting, { kind: 'stock', ingredient: 'carrot' });
    assert.equal(question.state.stock.carrot, null);
    assert.deepEqual(question.state.cart, { 'ayam-kuning': 40, 'nasi-rendang': 15, 'nasi-tempe': 15, risoles: 20 });
    const negative = await execute({ state: question.state, message: 'Tidak' }, [], ['minta_klarifikasi']);
    assert.equal(negative.status, 'clarify');
    assert.equal(negative.provider, 'local');
    assert.equal(negative.stockChoices, true);
    assert.match(negative.question, /wortel habis.*belum dicek/i);
    assert.deepEqual(negative.state, question.state);
    const estimate = await execute({ state: negative.state, message: 'Belum dicek' }, [], ['estimasi_stok']);
    assert.equal(estimate.status, 'estimate');
    assert.equal(estimate.projectedStatus, 'draft');
    assert.equal(estimate.option.total, 43000);
    assert.deepEqual(estimate.assumptions, ['carrot']);
    assert.deepEqual(estimate.stockBreakdown, [{ ingredient: 'carrot', stock: 0, shortage: 400, assumed: true, packs: [{ packs: 2, packSize: 250 }] }]);
    assert.equal(estimate.state.stock.carrot, null);
    assert.equal(estimate.state.estimateStock, true);
    assert.deepEqual(estimate.state.awaiting, { kind: 'stock', ingredient: 'carrot' });
    const estimateCost = await execute({ state: estimate.state, message: 'Berapa totalnya?' }, [], ['jawab_percakapan']);
    assert.match(estimateCost.text, /43[.]000.*\n\n.*asumsi stok 0 untuk wortel/);
    const estimateConfirmation = await execute({ state: estimate.state, message: '0,25 kg' }, [],
      ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(estimateConfirmation.status, 'draft');
    assert.equal(estimateConfirmation.option.total, 39000);
    assert.equal(estimateConfirmation.state.estimateStock, false);
    assert.equal(estimateConfirmation.state.stock.carrot, 250);
    assert.equal(estimateConfirmation.state.budget, 50000);
    assert.deepEqual(estimateConfirmation.state.cart, question.state.cart);
    const noBudget = await execute({ state: { ...negative.state, budget: null }, message: 'Belum tahu' }, [], ['estimasi_stok']);
    assert.equal(noBudget.projectedStatus, 'clarify');
    assert.equal(noBudget.state.awaiting.kind, 'budget');
    assert.match(noBudget.question, /anggaran/);
    const addBudget = await execute({ state: noBudget.state, message: 'Rp50.000' }, [], ['atur_tujuan', 'hitung_kebutuhan', 'estimasi_stok']);
    assert.equal(addBudget.option.total, 43000);
    const combinedEstimate = await execute({ state: { ...question.state, stock: { ...question.state.stock, rice: null } }, message: 'Belum dicek' }, [], ['estimasi_stok']);
    assert.deepEqual(combinedEstimate.assumptions, ['rice', 'carrot']);
    const partial = await execute({ state: combinedEstimate.state, message: '4 kg' }, [], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'estimasi_stok']);
    assert.equal(partial.state.stock.rice, 4000);
    assert.deepEqual(partial.assumptions, ['carrot']);
    assert.equal(partial.option.total, 43000);
    const emptyStock = await execute({ state: negative.state, message: 'Habis' }, [['bandingkan_pemasok', { priority: 'cost' }]],
      ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(emptyStock.state.stock.carrot, 0);
    assert.equal(emptyStock.option.total, 43000);
    const limited = await execute({ ...base, message: 'Tambahkan 20 risoles dan kurangi 10 nasi rendang. Stok wortel belum dicek. Anggaran maksimal Rp50.000, semua bahan harus tiba paling lambat pukul 07.00.' },
      [],
      ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
    assert.deepEqual(limited.state, question.state);
    assert.equal(limited.provider, 'local');
    const pasted = await execute({ ...base, message: 'Kamu:Tambahkan 10 risoles dan kurangi 10 nasi rendang. Stok wortel belum dicek. Anggaran maksimal Rp30.000, semua bahan harus tiba paling lambat pukul 07.00.' }, [],
      ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
    assert.deepEqual(pasted.state.cart, { 'ayam-kuning': 40, 'nasi-rendang': 15, 'nasi-tempe': 15, risoles: 10 });
    assert.equal(pasted.state.budget, 30000);
    assert.equal(pasted.state.deadline, '07:00');
    assert.equal(pasted.state.awaiting.ingredient, 'carrot');
    const missingPortions = await execute({ ...base, message: 'Tambahkan 10 Nasi Tempe Orek dan kurangi Ayam Kuning. Stok wortel belum dicek. Anggaran maksimal Rp50.000, semua bahan harus tiba paling lambat pukul 07.00.' }, [], ['minta_klarifikasi']);
    assert.equal(missingPortions.provider, 'local');
    assert.match(missingPortions.question, /kurangi berapa porsi Nasi Ayam Kuning.*40 porsi/);
    assert.deepEqual(missingPortions.state.cart, base.cart);
    assert.equal(missingPortions.state.awaiting.kind, 'portions');
    const tooMany = await execute({ state: missingPortions.state, message: '41 porsi' }, [], ['minta_klarifikasi']);
    assert.match(tooMany.question, /0 sampai 40 porsi/);
    assert.deepEqual(tooMany.state.cart, base.cart);
    const wrongDirection = await execute({ state: missingPortions.state, message: 'Tambah 5' }, [], ['minta_klarifikasi']);
    assert.deepEqual(wrongDirection.state.cart, base.cart);
    const portionsConfirmed = await execute({ state: missingPortions.state, message: 'lima porsi' }, [], ['atur_tujuan', 'hitung_kebutuhan', 'bandingkan_pemasok', 'laporkan_kendala']);
    assert.deepEqual(portionsConfirmed.state.cart, { 'ayam-kuning': 35, 'nasi-rendang': 25, 'nasi-tempe': 25 });
    assert.equal(portionsConfirmed.state.budget, 50000);
    assert.equal(portionsConfirmed.state.deadline, '07:00');
    assert.equal(portionsConfirmed.state.awaiting, null);
    assert.equal(portionsConfirmed.cheapestOnTime.total, 189600);
    const pastedEstimate = await execute({ state: pasted.state, message: 'Belum dicek' }, [], ['estimasi_stok']);
    assert.equal(pastedEstimate.projectedStatus, 'blocked');
    assert.equal(pastedEstimate.cheapestOnTime.total, 39000);
    assert.equal(pastedEstimate.packBasis, 'overBudget');
    assert.deepEqual(pastedEstimate.stockBreakdown, [{ ingredient: 'carrot', stock: 0, shortage: 200, assumed: true, packs: [{ packs: 1, packSize: 250 }] }]);
    for (const [message, stock, shortage] of [['0', 0, 200], ['1gram', 1, 199]]) {
      const counted = await execute({ state: pasted.state, message }, [['bandingkan_pemasok', { priority: 'cost' }]],
        ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'laporkan_kendala']);
      assert.equal(counted.cheapestOnTime.total, 39000);
      assert.equal(counted.packBasis, 'overBudget');
      assert.deepEqual(counted.stockBreakdown, [{ ingredient: 'carrot', stock, shortage, assumed: false, packs: [{ packs: 1, packSize: 250 }] }]);
    }
    const pastedConfirmed = await execute({ state: pastedEstimate.state, message: '0,25 kg' }, [],
      ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'laporkan_kendala']);
    assert.equal(pastedConfirmed.status, 'blocked');
    assert.equal(pastedConfirmed.cheapestOnTime.total, 35000);
    assert.equal(pastedConfirmed.state.budget, 30000);
    assert.deepEqual(pastedConfirmed.stockBreakdown, [{ ingredient: 'carrot', stock: 250, shortage: 0, assumed: false, packs: [] }]);
    const first = await execute({ state: question.state, message: '0,25 kg' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(first.status, 'draft');
    assert.deepEqual(first.requirements, [{ ingredient: 'rice', amount: 1250 }, { ingredient: 'carrot', amount: 150 }]);
    assert.equal(first.option.total, 39000);
    assert.deepEqual(first.option.supplierIds, ['pasar-pagi']);
    assert.equal(first.state.stock.carrot, 250);
    const explanation = await execute({ state: first.state, message: 'Kenapa berasnya beli 2 kg?' },
      [], ['jawab_percakapan']);
    assert.equal(explanation.status, 'answer');
    assert.deepEqual(explanation.state, first.state);
    assert.match(explanation.text, /1,25 kg.*2 × 1 kg.*2 kg/);
    const alternatives = await execute({ state: explanation.state, message: 'Ada pemasok lain?', history: [{ role: 'assistant', content: explanation.text }] },
      [], ['jawab_percakapan']);
    assert.match(alternatives.text, /Gudang Dapur.*45[.]000/);
    assert.deepEqual(alternatives.state, first.state);
    const preview = await execute({ state: first.state, message: 'Kalau Pasar Pagi kehabisan stok dan anggarannya Rp40.000, gimana?', history: [{ role: 'assistant', content: alternatives.text }] },
      [], ['jawab_percakapan']);
    assert.match(preview.text, /belum ada pemasok.*45[.]000/);
    assert.deepEqual(preview.state, first.state);
    const greeting = await execute({ ...base, message: 'Halo, kamu bisa bantu apa?' },
      [], ['jawab_percakapan']);
    assert.match(greeting.text, /hitung bahan/);
    assert.deepEqual(greeting.state.cart, base.cart);
    const accountQuestion = await execute({ state: first.state, message: 'Kalau aku ganti laptop, stokku ikut kebawa atau harus aku isi lagi?' }, [], ['jawab_percakapan']);
    assert.match(accountQuestion.text, /Mode tamu.*browser perangkat yang sama/);
    assert.match(accountQuestion.text, /belum aktif/);
    assert.deepEqual(accountQuestion.state, first.state);
    const csvQuestion = await execute({ state: first.state, message: 'CSV-nya berisi apa saja, bisa dibuka di Excel?' }, [], ['jawab_percakapan']);
    assert.equal(csvQuestion.provider, 'local');
    assert.match(csvQuestion.text, /Excel/);
    assert.match(csvQuestion.text, /Ongkir dan total ditulis pada baris terpisah/);
    assert.deepEqual(csvQuestion.state, first.state);
    const recipeQuestion = await execute({ state: first.state, message: 'Di katalog, santan untuk Nasi Rendang butuh berapa per porsi?' }, [], ['jawab_percakapan']);
    assert.match(recipeQuestion.text, /40 ml santan per porsi/);
    const recipeBackup = await execute({ state: first.state, message: 'Takaran santan per porsi Nasi Rendang berapa?' }, [
      ['batas_model', 'openai/gpt-oss-120b'], ['jawab_bebas', 'Setiap porsi Nasi Rendang memakai 40 ml santan.', ({ fakta }, usedModel, system) => {
        assert.equal(usedModel, 'openai/gpt-oss-20b');
        assert.match(system, /Google Sheets/);
        assert.match(system, /Nasi Rendang = .*40 ml santan/);
        assert.equal(fakta.akunAktif, false);
      }]
    ], ['jawab_percakapan']);
    assert.equal(recipeBackup.provider, 'groq');
    assert.match(recipeBackup.text, /40 ml santan/);
    const indirectQuestion = await execute({ state: first.state, message: 'Aku masih bingung beda angka kebutuhan dan jumlah yang muncul di drafku.', history: [{ role: 'assistant', content: explanation.text }] }, [
      ['jawab_bebas', 'Kebutuhan bersih berasmu 1,25 kg. Draf berisi 2 kg karena beras dijual per 1 kg.', ({ fakta, percakapan }) => {
        assert.match(fakta.opsiDiDraf.total, /^Rp\s39[.]000$/);
        assert.equal(fakta.opsiDiDraf.rincianTotal.replaceAll('\u00a0', ' '), 'Rp 39.000 = bahan Rp 33.000 + ongkir Rp 6.000');
        assert.equal(percakapan.length, 1);
      }]
    ], ['jawab_percakapan']);
    assert.match(indirectQuestion.text, /1,25 kg.*2 kg/);
    assert.deepEqual(indirectQuestion.state, first.state);
    const readOnly = await execute({ state: first.state, message: 'Kenapa drafnya mahal?' },
      [], ['jawab_percakapan']);
    assert.match(readOnly.text, /ongkir/);
    assert.deepEqual(readOnly.state, first.state);
    const followUp = await execute({ state: first.state, message: 'Terus tadi bagaimana?', history: [{ role: 'assistant', content: explanation.text }] },
      [['jawab_bebas', 'Beras kurang 1,25 kg dan dibeli 2 × 1 kg.', ({ percakapan, fakta }) => {
        assert.match(percakapan[0].content, /1,25 kg/);
        assert.match(fakta.opsiDiDraf.total, /^Rp\s39[.]000$/);
      }]], ['jawab_percakapan']);
    assert.match(followUp.text, /1,25 kg.*2 × 1 kg/);
    const legacy = { ...question.state, stock: { ...question.state.stock, carrot: 0 }, awaiting: null, pending: 'Stok wortel belum dicek.', pendingQuestion: 'Berapa wortel yang tersedia?' };
    const recovered = await execute({ state: legacy, message: '0, 25\u00a0kg' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(recovered.state.stock.carrot, 250);
    assert.equal(recovered.option.total, 39000);
    const resumed = await execute({ state: { ...question.state, cart: base.cart, awaiting: null, pending: 'Tambah 20 risoles, kurangi 10 rendang, stok wortel belum dicek. Anggaran Rp50.000, tiba 07.00.', pendingQuestion: 'Berapa wortel yang tersedia?' }, message: '0,25 kg' },
      [['atur_tujuan', { ...update, stockUpdates: [{ ingredient: 'carrot', quantity: 0 }] }], ['bandingkan_pemasok', { priority: 'cost' }]],
      ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.deepEqual(resumed.state.cart, first.state.cart);
    assert.equal(resumed.state.stock.carrot, 250);
    assert.equal(resumed.option.total, 39000);
    const zero = await execute({ state: question.state, message: '0' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(zero.state.stock.carrot, 0);
    assert.equal(zero.option.total, 43000);

    const minimum = await execute({ state: zero.state, message: 'Pasar Pagi baru saja kehabisan stok. Susun ulang rencana dengan batas yang sama.' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'pemasok_terhenti', 'hitung_kebutuhan', 'bandingkan_pemasok', 'laporkan_kendala']);
    assert.equal(minimum.status, 'blocked');
    assert.equal(minimum.cheapestOnTime.total, 50500);
    const budgetCommands = [
      'Naikkan anggaran menjadi Rp51.000 dan susun ulang rencananya',
      'Naikkan anggaran menjadi Rp51.000 dan susun ulang rencananya ya.',
      'Naikkan budget ke Rp 51.000,-',
      'Budgetnya 51 ribu aja.',
      'Bisa tolong ubah anggaran belanja ke Rp 51.000, lalu hitung ulang belanjanya?',
      'Tetapkan batas anggaran jadi 51 rb.'
    ];
    const draftSteps = ['atur_tujuan', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf'];
    let recoveredBudget;
    for (const message of budgetCommands) {
      recoveredBudget = await execute({ state: minimum.state, message, history: [
        { role: 'user', content: 'Tambahkan 20 risoles dan kurangi 10 nasi rendang. Stok wortel belum dicek.' },
        { role: 'user', content: '0 kg' }
      ] }, [['bandingkan_pemasok', { priority: 'cost' }]], draftSteps);
      assert.equal(recoveredBudget.status, 'draft');
      assert.deepEqual(recoveredBudget.state, { ...minimum.state, budget: 51000 });
      assert.equal(recoveredBudget.option.total, 50500);
      assert.deepEqual(recoveredBudget.option.supplierIds, ['gudang-dapur']);
    }
    const scoped = recoveredBudget.state;
    for (const [message, expected, steps] of [
      ['Tambah 2 risoles saja.', { cart: { ...scoped.cart, risoles: 22 } }, draftSteps],
      ['Catat stok wortel jadi 250 gram, lalu hitung ulang belanjanya.', { stock: { ...scoped.stock, carrot: 250 } }, ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']],
      ['Geser batas waktu tiba ke pukul 07.30 WIB lalu hitung ulang.', { deadline: '07:30' }, draftSteps],
      ['Geser batas tiba ke pukul 07.30 WIB lalu hitung ulang ya.', { deadline: '07:30' }, draftSteps],
      ['Anggaran naik Rp1.000.', { budget: 52000 }, draftSteps],
      ['Tambah anggaran Rp1.000.', { budget: 52000 }, draftSteps],
      ['Turunkan anggaran sebesar Rp500.', { budget: 50500 }, draftSteps]
    ]) {
      const changed = await execute({ state: scoped, message }, [['bandingkan_pemasok', { priority: 'cost' }]], steps);
      assert.deepEqual(changed.state, { ...scoped, ...expected });
    }
    for (const message of [
      'Jangan ubah anggaran, tapi tambah 5 risoles',
      'Tolong pertahankan anggaran belanja, tetapi tambahkan 5 porsi risoles ya.',
      'Tambah 5 risoles, tapi jangan ganti budgetnya.'
    ]) {
      const changed = await execute({ state: scoped, message }, [], draftSteps);
      assert.equal(changed.status, 'draft');
      assert.deepEqual(changed.state, { ...scoped, cart: { ...scoped.cart, risoles: 25 } });
    }

    for (const [message, pattern, state] of [
      ['Berapa stok wortel sekarang?', /wortel.*0 kg.*habis/i, scoped],
      ['Porsinya sekarang berapa', /90 porsi/, scoped],
      ['Berapa sisa anggaran?', /500/, scoped],
      ['Apa batas tiba kita?', /07[.]00 WIB/, scoped],
      ['Apakah anggaran Rp51.000 cukup?', /50[.]500/, minimum.state],
      ['Anggaran 45 ribu cukup gak', /anggaran.*45[.]000.*50[.]500.*pesananmu belum berubah/, scoped],
      ['Batas tiba 07.30 masih aman gak', /07[.]30 WIB.*pesananmu belum berubah/, scoped],
      ['Anggarannya jangan diubah ke Rp51.000', /tetap seperti semula/, minimum.state],
      ['Naikkan anggaran ke Rp51.000 tapi jangan susun ulang dulu.', /tetap seperti semula/, minimum.state],
      ['Tolong tambah 5 risoles dan jangan ubah stok wortel jadi 250 g.', /tetap seperti semula/, scoped],
      ['Jangan ubah anggaran, tapi tambah 5 risoles?', /tetap seperti semula/, scoped],
      ['Jangan ubah anggaran, tapi tambah 5 risoles atau 10 risoles.', /tetap seperti semula/, scoped],
      ['Jangan ubah anggaran, tapi tambah 5 risoles dan jangan hitung ulang dulu.', /tetap seperti semula/, scoped],
      ['Tidak usah hitung ulang dulu', /tetap seperti semula/, scoped],
      ['Dengan anggaran Rp51.000 dan stok wortel 0,5 kg, berapa totalnya?', /51[.]000.*wortel 0,5 kg.*39[.]500.*pesananmu belum berubah/, minimum.state],
      ['Kalau tambah 10 porsi risoles dengan anggaran Rp55.000, totalnya berapa?', /55[.]000.*tambah 10 porsi Risoles.*pesananmu belum berubah/i, scoped],
      ['Kalau tambah 10 porsi risoles dengan ongkir gratis, berapa totalnya?', /belum bisa membaca semua angkanya/, scoped],
      ['Kenapa Pasar Pagi dikeluarkan?', /ditandai kehabisan stok dan dikeluarkan/, scoped],
      ['Kapan jadwal tiba Gudang Dapur?', /06[.]50 WIB/, scoped],
      ['Berapa stok wortel di Gudang Dapur?', /Gudang Dapur memiliki \d+ kemasan wortel/, scoped],
      ['Apa saja menu di katalog?', /Nasi Rendang.*Risoles/i, scoped],
      ['Nomor WA Gudang Dapur berapa?', /kontak.*tidak tersedia.*data simulasi/i, scoped],
      ['Harga wortel hari ini di Pasar Pagi berapa?', /menjual wortel Rp\s4[.]000 per 0,25 kg/i, scoped],
      ['Bisa setujui draf lewat chat?', /tombol Setujui draf/, scoped],
      ['Bagaimana data pelanggan dikirim ke Groq?', /Jangan tulis nama, nomor telepon, atau alamat pelanggan/, scoped]
    ]) {
      const answer = await execute({ state, message }, [], ['jawab_percakapan']);
      assert.equal(answer.status, 'answer');
      assert.deepEqual(answer.state, state);
      assert.match(answer.text, pattern);
    }
    for (const message of ['Naikkan anggarannya.', 'Ubah anggaran jadi Rp51.000 atau Rp55.000.', 'Geser batas tiba ke 07.75.', 'Naikkan anggaran menjadi Rp45.000.', 'Turunkan anggaran ke Rp55.000.']) {
      const unclear = await execute({ state: scoped, message }, [], ['minta_klarifikasi']);
      assert.equal(unclear.status, 'clarify');
      assert.deepEqual(unclear.state, scoped);
    }
    const earliest = await execute({ state: scoped, message: 'Tolong utamakan opsi yang tiba paling awal.' }, [['bandingkan_pemasok', { priority: 'arrival' }]], draftSteps);
    assert.deepEqual(earliest.state, { ...scoped, priority: 'arrival' });
    const reasoned = await execute({ state: scoped, message: 'Tolong utamakan opsi yang tiba paling awal, soalnya acaranya pagi sekali.' }, [['bandingkan_pemasok', { priority: 'arrival' }]], draftSteps);
    assert.deepEqual(reasoned.state, earliest.state);
    const defended = await execute({ state: scoped, message: 'Tolong dahulukan opsi yang tiba paling awal sesuai obrolan kita.' }, [
      ['atur_tujuan', { unknownStock: ['carrot'], priority: 'arrival' }],
      ['atur_tujuan', { priority: 'arrival' }, (messages) => assert.match(messages.at(-1).content, /sudah diketahui/)],
      ['bandingkan_pemasok', { priority: 'arrival' }]
    ], draftSteps);
    assert.deepEqual(defended.state, { ...scoped, priority: 'arrival' });
    // Pendapat tentang sebuah angka dihitung sebagai simulasi, tidak diterapkan.
    const unstatedChange = await execute({ state: scoped, message: 'Anggaran Rp45.000 kayaknya terlalu mepet.' }, [], ['jawab_percakapan']);
    assert.equal(unstatedChange.status, 'answer');
    assert.match(unstatedChange.text, /Rp\s45[.]000, belum ada pemasok yang memenuhi semua batas[.].*Rp\s50[.]500[.] Ini baru hitungan, pesananmu belum berubah[.]$/);
    assert.deepEqual(unstatedChange.state, scoped);
    const guess = await execute({ state: scoped, message: 'Tolong tambah beberapa risoles dan roti.' }, [
      ['atur_tujuan', { changes: [{ menuId: 'risoles', operation: 'add', portions: 5 }] }],
      ['atur_tujuan', { question: 'Mau tambah berapa porsi risoles?' }, (messages) => assert.match(messages.at(-1).content, /jumlah porsi yang disebutkan/)]
    ], ['minta_klarifikasi']);
    assert.equal(guess.state.cart.risoles, scoped.cart.risoles);
    assert.equal(guess.state.stock.carrot, 0);

    const lowerStockAlternatives = await execute({ state: zero.state, message: 'Ada pemasok lain yang memenuhi batasnya?' }, [], ['jawab_percakapan']);
    assert.match(lowerStockAlternatives.text, /Opsi 2.*44[.]000/);
    assert.match(lowerStockAlternatives.text, /Pasar Pagi — beras 1 kg, wortel 0,5 kg/);
    assert.match(lowerStockAlternatives.text, /Gudang Dapur — beras 0,5 kg/);
    const secondOption = await execute({ state: zero.state, message: 'Yang kedua ongkirnya berapa?' }, [], ['jawab_percakapan']);
    assert.match(secondOption.text, /Ongkir Opsi 2.*9[.]500/);
    assert.equal(secondOption.focus, '6');
    const supplierFollowUp = await execute({ state: zero.state, focus: secondOption.focus, message: 'Wortelnya dari mana?' },
      [['jawab_bebas', 'Di opsi kedua, wortelnya 0,5 kg dari Pasar Pagi.', ({ pertanyaan, fakta }) => {
        assert.match(pertanyaan, /wortelnya/i);
        assert.match(fakta.opsiDibahas.total, /^Rp\s44[.]000$/);
        assert.match(fakta.opsiDibahas.barang[0], /Pasar Pagi.*wortel 0,5 kg/);
      }]], ['jawab_percakapan']);
    assert.equal(supplierFollowUp.provider, 'groq');
    assert.match(supplierFollowUp.text, /0,5 kg dari Pasar Pagi/);
    assert.deepEqual(supplierFollowUp.state, zero.state);
    const betterStock = await execute({ state: zero.state, message: 'Kalau wortelnya ada 250 gram, jadi lebih murah?' }, [], ['jawab_percakapan']);
    assert.match(betterStock.text, /39[.]000.*4[.]000 lebih murah/);
    assert.deepEqual(betterStock.state, zero.state);
    const useSecond = await execute({ state: zero.state, focus: secondOption.focus, message: 'Oke, pakai opsi kedua.' }, [], ['usulkan_draf']);
    assert.equal(useSecond.option.total, 44000);
    const chosenTotal = await execute({ state: useSecond.state, message: 'Berapa totalnya?' }, [], ['jawab_percakapan']);
    assert.match(chosenTotal.text, /44[.]000/);
    const correction = await execute({ state: zero.state, message: '０，２５ｋｇ' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(correction.state.stock.carrot, 250);
    assert.equal(correction.option.total, 39000);
    const unreadable = await execute({ state: question.state, message: '0,2 5 kg' }, [], ['minta_klarifikasi']);
    assert.equal(unreadable.state.stock.carrot, null);
    assert.match(unreadable.question, /wortel/i);
    const second = await execute({ state: first.state, message: 'Tolong keluarkan Pasar Pagi dari opsi belanja kali ini.' },
      [['atur_tujuan', { stockUpdates: [{ ingredient: 'carrot', quantity: -10 }] }],
        ['atur_tujuan', { supplierChanges: [{ supplierId: 'pasar-pagi', available: false }] }, (messages) => assert.match(messages.at(-1).content, /jumlah stok yang disebutkan/)],
        ['bandingkan_pemasok', { priority: 'arrival' }]],
      ['atur_tujuan', 'pemasok_terhenti', 'hitung_kebutuhan', 'bandingkan_pemasok', 'susun_ulang_pembelian', 'usulkan_draf']);
    assert.equal(second.option.total, 45000);
    assert.deepEqual(second.replan.unavailable, ['pasar-pagi']);
    assert.equal(second.option.arrival, '06:50');
    assert.deepEqual(second.option.supplierIds, ['gudang-dapur']);
    assert.equal(second.provider, 'hybrid');
    assert.equal(second.state.priority, 'cost');
    const outage = await execute({ state: first.state, message: 'Pasar Pagi baru saja kehabisan stok. Susun ulang rencana dengan batas yang sama.' },
      [['bandingkan_pemasok', {}, () => { throw Object.assign(new Error('Groq tidak dapat dihubungi.'), { groq: { kind: 'http', providerStatus: 400 } }); }]],
      ['atur_tujuan', 'pemasok_terhenti', 'hitung_kebutuhan', 'bandingkan_pemasok', 'susun_ulang_pembelian', 'usulkan_draf']);
    assert.deepEqual(outage.option, second.option);
    assert.equal(outage.provider, 'local');
    assert.equal(outage.fallback, 'provider');
    assert.equal(first.provider, 'groq');
    const blocked = await execute({ state: second.state, message: 'Turunkan anggarannya menjadi Rp40.000.' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'hitung_kebutuhan', 'bandingkan_pemasok', 'laporkan_kendala']);
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.option, undefined);
    assert.equal(blocked.cheapestOnTime.total, 45000);
    assert.deepEqual(blocked.state.unavailable, ['pasar-pagi']);
    const sufficient = await execute({ ...base, cart: { 'nasi-tempe': 2 }, message: 'Cek stok untuk pesanan ini.' },
      [['atur_tujuan'], ['konfirmasi_stok_cukup', { portions: 2 }]], ['atur_tujuan', 'hitung_kebutuhan', 'konfirmasi_stok_cukup']);
    assert.equal(sufficient.status, 'sufficient');
    const ambiguous = await execute({ ...base, message: 'Kurangi beberapa nasi rendang dan roti.' },
      [['atur_tujuan', { question: 'Berapa porsi nasi rendang yang harus dikurangi?' }]], ['minta_klarifikasi']);
    assert.deepEqual(ambiguous.state.cart, base.cart);
    assert.match(ambiguous.state.pending, /Kurangi/);
    assert.match(ambiguous.state.pendingQuestion, /Berapa porsi/);

    const largerOrder = { cart: { 'ayam-kuning': 300 }, stock: { rice: 22000, chicken: 30000, beans: null, oil: 4000 } };
    const readBeans = await execute({ ...largerOrder, message: 'Tambah 10 porsi Nasi Ayam Kuning. Stok buncis belum dicek. Anggaran maksimal Rp120.000, tiba pukul 07.00.' },
      [['minta_klarifikasi', { question: 'Berapa stok buncis?' }]], ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
    const clarifyBeans = await execute({ ...largerOrder, message: 'Tambah 10 porsi Nasi Ayam Kuning sesuai obrolan kita tadi. Stok buncis belum dicek. Anggaran maksimal Rp120.000, tiba pukul 07.00.' },
      [['atur_tujuan', { question: 'Apakah stok buncis tersedia?' }],
        ['atur_tujuan', { changes: [{ menuId: 'ayam-kuning', operation: 'add', portions: 10 }], budget: 120000, deadline: '07:00' }],
        ['minta_klarifikasi', { question: 'Berapa stok buncis?' }]], ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
    assert.deepEqual(clarifyBeans.state.awaiting, { kind: 'stock', ingredient: 'beans' });
    assert.deepEqual(readBeans.state, clarifyBeans.state);
    const invalid = await execute({ state: clarifyBeans.state, message: '10' }, [], ['minta_klarifikasi']);
    assert.match(invalid.question, /buncis beserta satuannya/);
    assert.deepEqual(invalid.state, clarifyBeans.state);
    const tenGrams = await execute({ state: invalid.state, message: '10 gram' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'laporkan_kendala']);
    assert.equal(tenGrams.state.stock.beans, 10);
    assert.deepEqual(tenGrams.state.cart, { 'ayam-kuning': 310 });
    assert.equal(tenGrams.status, 'blocked');
    assert.equal(tenGrams.stockBreakdown[0].packs, null);
    const corrected = await execute({ state: tenGrams.state, message: 'Buncis 15 kg' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(corrected.state.stock.beans, 15000);
    assert.deepEqual(corrected.requirements.find(({ ingredient }) => ingredient === 'beans'), { ingredient: 'beans', amount: 500 });
    assert.equal(corrected.option.total, 88000);

    const askBudget = await execute({ ...largerOrder, message: 'Cek bahan dengan stok buncis 15 kg.' },
      [['atur_tujuan', { stockUpdates: [{ ingredient: 'beans', quantity: 15000 }] }], ['minta_klarifikasi', { question: 'Berapa anggarannya?' }]],
      ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'minta_klarifikasi']);
    assert.deepEqual(askBudget.state.awaiting, { kind: 'budget' });
    const askDeadline = await execute({ state: askBudget.state, message: 'Rp120.000' },
      [['minta_klarifikasi', { question: 'Kapan harus tiba?' }]], ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
    assert.deepEqual(askDeadline.state.awaiting, { kind: 'deadline' });
    const setDeadline = await execute({ state: askDeadline.state, message: '07.00' },
      [['bandingkan_pemasok', { priority: 'cost' }]], ['atur_tujuan', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf']);
    assert.equal(setDeadline.state.budget, 120000);
    assert.equal(setDeadline.state.deadline, '07:00');
    for (const [message, pattern] of [['1.000 g', /satu angka/], ['0,25 atau 0,5 kg', /jumlah pasti/], ['-1 kg', /satuan/]]) {
      const invalidStock = await execute({ state: question.state, message }, [], ['minta_klarifikasi']);
      assert.match(invalidStock.question, pattern);
      assert.deepEqual(invalidStock.state, question.state);
    }
    const budgetRange = await execute({ state: askBudget.state, message: 'Rp40.000 atau Rp50.000' }, [], ['minta_klarifikasi']);
    assert.equal(budgetRange.state.budget, null);
    const invalidTime = await execute({ state: askDeadline.state, message: '07.75' }, [], ['minta_klarifikasi']);
    assert.equal(invalidTime.state.deadline, null);
    const portionRange = await execute({ ...base, message: 'Tambah 10 atau 20 risoles.' }, [], ['minta_klarifikasi']);
    assert.deepEqual(portionRange.state.cart, base.cart);

    // Jawaban bebas tidak bisa mengaku mengubah pesanan, mengarang angka, atau keluar dari topik.
    const settled = first.state;
    const wish = 'Aku masih bingung dengan rencana ini.';
    const sent = [];
    const record = (payload, _model, system) => sent.push({ system, size: system.length + JSON.stringify(payload).length });
    for (const text of [
      'Beres, risoles sudah kugandakan jadi 40 porsi.', 'Sekarang pesananmu berisi 40 risoles.', 'Pesananmu sudah diperbarui.', 'Aku tambahkan 10 risoles ke pesananmu sekarang.', 'Tambahan risolesnya sekitar Rp14.500.', 'Makanannya siap pukul 09.15 WIB.',
      // Jawaban asli Groq yang pernah lolos: porsi dan total karangan, biaya kosong, ongkir ditambah lagi, dan total opsi lain.
      'Berikan 10 porsi tambahan Nasi Ayam Kuning dan 5 Risoles Sayur. Total porsi menjadi 110.', 'Total naik Rp 12.000 + Rp ? = Rp ? karena risoles bertambah.', 'Risoles memang enak, tapi kamu tidak bisa ubah pesanan lewat chat ini.',
      'Totalnya Rp39.000 ditambah ongkir Rp6.000.', 'Gudang Dapur: beras 1,5 kg, wortel 0,25 kg, total Rp40.000, tiba 06.50 WIB.', 'Beras dipakai di semua menu pesanan ini.', 'Tambah 10 risoles.', 'Draf membeli 3,5 kg beras.', 'Pasar Pagi tiba 45 menit sebelum batas waktu.'
    ]) {
      const refused = await execute({ state: settled, message: wish }, [['jawab_bebas', text, record]], ['jawab_percakapan']);
      assert.equal(refused.provider, 'local', text);
      assert.equal(refused.fallback, 'invalid-response', text);
      assert.deepEqual(refused.state, settled, text);
      assert.ok(!refused.text.includes(text), text);
      assert.doesNotMatch(refused.text, /kugandakan|diperbarui|tambahkan 10|14[.]500|09[.]15/, text);
    }
    for (const text of ['Sekarang ada 20 porsi Risoles Sayur. Kirim “Tambah 10 risoles” kalau mau menambahnya.', 'Draf membeli 2 kg beras, lebih 0,75 kg dari yang kurang, karena Pasar Pagi menjual beras per 1 kg.', 'Kalau kamu menambah 10 risoles, pesanannya menjadi 100 porsi dan perlu 0,2 kg wortel lagi.',
      'Total Rp39.000 sudah termasuk ongkir Rp6.000, dan Pasar Pagi tiba 30 menit sebelum batas waktu.']) {
      const suggested = await execute({ state: settled, message: wish }, [['jawab_bebas', text, record]], ['jawab_percakapan']);
      assert.equal(suggested.provider, 'groq', text);
    }
    // Jawaban yang ditolak diminta ulang satu kali ke model lain, disertai alasannya.
    const models = [];
    const corrected37 = await execute({ state: settled, message: wish }, [
      ['jawab_bebas', 'Beras dipakai di semua menu pesanan ini.', (_payload, used) => models.push(used)],
      ['jawab_ulang', 'Draf membeli 2 kg beras dan 0,25 kg wortel dari Pasar Pagi seharga Rp39.000.', (messages, used) => {
        models.push(used);
        assert.equal(messages.at(-2).content, 'Beras dipakai di semua menu pesanan ini.');
        assert.match(messages.at(-1).content, /^Jawaban itu ditolak: ada angka/);
      }]
    ], ['jawab_percakapan']);
    assert.equal(corrected37.provider, 'groq');
    assert.match(corrected37.text, /2 kg beras dan 0,25 kg wortel/);
    assert.deepEqual(models, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
    // Groq menerima kesimpulan yang sudah dihitung, dan perintah yang ia sarankan dicoba dulu pada salinan rencana.
    const read = [];
    const checked = await execute({ state: settled, message: wish }, [['jawab_bebas', 'Berasmu kurang 1,25 kg. Kamu bisa menulis “Beli beras 1,25 kg lagi dari Pasar Pagi”.', ({ fakta }) => read.push(...fakta.kesimpulan)]], ['jawab_percakapan']);
    assert.equal(checked.provider, 'groq');
    assert.equal(checked.text, 'Berasmu kurang 1,25 kg.');
    assert.match(read.join('\n'), /^Yang kurang hanya beras 1,25 kg dan wortel 0,15 kg[.] Draf sudah membeli semuanya/);
    assert.match(read.join('\n'), /termurah dan paling awal tiba/);
    const offered = await execute({ state: settled, message: wish }, [['jawab_bebas', 'Draf memakai Pasar Pagi. Kalau mau ganti, tulis “Ganti pemasok ke Gudang Dapur”.']], ['jawab_percakapan']);
    assert.match(offered.text, /“Ganti pemasok ke Gudang Dapur”/);
    // Peringkat dan kekurangan bahan yang salah diminta ulang.
    for (const [wrong, right] of [
      ['Hanya beras yang kurang, 1,25 kg.', 'Beras kurang 1,25 kg dan wortel kurang 0,15 kg.'], ['Setelah belanja di draf, beras masih kurang 1,25 kg.', 'Draf sudah menutup semua kekurangan.'],
      ['Gudang Dapur lebih murah daripada Pasar Pagi.', 'Pasar Pagi lebih murah daripada Gudang Dapur.'], ['Gudang Dapur tiba lebih cepat dari Pasar Pagi.', 'Pasar Pagi tiba lebih awal dari Gudang Dapur.']
    ]) {
      const repaired = await execute({ state: settled, message: wish }, [['jawab_bebas', wrong], ['jawab_ulang', right, (messages) => assert.match(messages.at(-1).content, /^Jawaban itu ditolak/)]], ['jawab_percakapan']);
      assert.equal(repaired.text, right, wrong);
    }
    // Pesan untuk klien tidak boleh memuat biaya belanja, pemasok, atau jam bahan tiba.
    const letter = await execute({ state: settled, message: 'Buatkan pesan ke klien kalau rendangnya diganti tempe' }, [
      ['jawab_bebas', '“Halo, rendang kami ganti tempe supaya total belanja tetap Rp39.000 dan bahan tiba 06.30 WIB dari Pasar Pagi. Apakah Anda setuju?”', ({ fakta }) => assert.doesNotMatch(JSON.stringify(fakta), /Rp|Pasar Pagi|06[.]30/)],
      ['jawab_ulang', '“Halo, Nasi Rendang di pesanan Anda akan kami ganti dengan Nasi Tempe Orek. Apakah Anda setuju?”', () => {}]
    ], ['jawab_percakapan']);
    assert.match(letter.text, /^“Halo, Nasi Rendang di pesanan Anda akan kami ganti[\s\S]*Periksa dulu sebelum dikirim/);
    assert.deepEqual(letter.state, settled);
    const away = await execute({ ...base, message: 'Kemarin tetanggaku mengecat pagar.' }, [['jawab_bebas', 'OUT_OF_SCOPE', record]], ['jawab_percakapan']);
    assert.match(away.text, /^Aku hanya membantu pesanan katering/);
    // Awalan yang selalu sama bisa disimpan Groq, dan permintaan yang kecil menjauhkan aplikasi dari batas per menit.
    assert.equal(new Set(sent.map(({ system }) => system)).size, 1);
    assert.ok(Math.max(...sent.map(({ size }) => size)) < 6500, `Permintaan terbesar ${Math.max(...sent.map(({ size }) => size))} karakter`);

    const local = createServer();
    local.listen(0, '127.0.0.1');
    await once(local, 'listening');
    try {
      async function withoutGroq(body) {
        const response = await fetch(`http://127.0.0.1:${local.address().port}/api/tujuan`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        });
        assert.equal(response.status, 200);
        const result = (await response.text()).trim().split('\n').map(JSON.parse).at(-1);
        assert.equal(result.type, 'result', result.error);
        return result.result;
      }
      const order = await withoutGroq({ ...base, message: 'Tambahkan 20 risoles dan kurangi 10 nasi rendang. Stok wortel belum dicek. Anggaran maksimal Rp50.000, semua bahan harus tiba paling lambat pukul 07.00.' });
      assert.equal(order.status, 'clarify');
      assert.equal(order.state.stock.carrot, null);
      const draft = await withoutGroq({ state: order.state, message: '0,25 kg' });
      assert.equal(draft.fallback, 'not-configured');
      assert.equal(draft.option.total, 39000);
      assert.equal(draft.state.stock.carrot, 250);
      const replacement = await withoutGroq({ state: draft.state, message: 'Pasar Pagi baru saja kehabisan stok. Susun ulang rencana dengan batas yang sama.' });
      assert.deepEqual(replacement.replan.unavailable, ['pasar-pagi']);
      assert.equal(replacement.option.total, 45000);
      const noModelPreview = await withoutGroq({ state: scoped, message: 'Kalau tambah 10 porsi risoles dengan anggaran Rp55.000, totalnya berapa?' });
      assert.equal(noModelPreview.status, 'answer');
      assert.match(noModelPreview.text, /tambah 10 porsi Risoles.*pesananmu belum berubah/i);
      assert.deepEqual(noModelPreview.state, scoped);

      // Perintah relatif dan penggantian menu dihitung aplikasi, lalu perubahan porsinya dilaporkan.
      const active = draft.state;
      const doubled = [{ menuId: 'risoles', before: 20, after: 40 }];
      for (const [message, changes, total] of [
        ['Gandakan risolesnya', doubled, 47000], ['Bisa gandakan risolesnya?', doubled, 47000], ['Risolesnya digandakan ya', doubled, 47000],
        ['Maaf, kurangi 5 rendang', [{ menuId: 'nasi-rendang', before: 15, after: 10 }], null], ['Setengahkan ayam kuning', [{ menuId: 'ayam-kuning', before: 40, after: 20 }], null],
        ['Ganti semua rendang dengan ayam', [{ menuId: 'ayam-kuning', before: 40, after: 55 }, { menuId: 'nasi-rendang', before: 15, after: 0 }], null],
        ['Gandakan risoles dan kurangi 5 rendang', [{ menuId: 'nasi-rendang', before: 15, after: 10 }, ...doubled], null]
      ]) {
        const changed = await withoutGroq({ state: active, message });
        assert.deepEqual(changed.orderChanges, changes, message);
        assert.deepEqual(changed.state.cart, Object.fromEntries(Object.entries({ ...active.cart, ...Object.fromEntries(changes.map(({ menuId, after }) => [menuId, after])) }).filter(([, count]) => count)), message);
        if (total) assert.equal(changed.option.total, total, message);
      }
      for (const [message, expected] of [['Gandakan anggaran', { budget: 100000 }], ['Turunkan anggaran 10%', { budget: 45000 }], ['Katanya Pasar Pagi tutup hari ini', { unavailable: ['pasar-pagi'] }], ['Kabar baik, Pasar Pagi sudah ada stok lagi', {}]]) {
        assert.deepEqual((await withoutGroq({ state: active, message })).state, { ...active, ...expected }, message);
      }
      const whichDish = await withoutGroq({ state: active, message: 'Gandakan' });
      assert.match(whichDish.question, /^Menu mana yang kamu maksud[?]/);
      assert.deepEqual((await withoutGroq({ state: whichDish.state, message: 'risoles dan rendang' })).state.cart, { ...active.cart, risoles: 40, 'nasi-rendang': 30 });
      const forgotten = await withoutGroq({ state: whichDish.state, message: 'nggak jadi' });
      assert.equal(forgotten.state.pending, '');
      assert.deepEqual(forgotten.state.cart, active.cart);

      // Alasan di sekitar perintah dilewati, sedangkan barang dan syarat yang tidak dikenal tetap menahan perubahan.
      const cartWith = (changes) => Object.fromEntries(Object.entries({ ...active.cart, ...changes }).filter(([, count]) => count));
      for (const [message, changes] of [
        ['Ada tamu tambahan, jadi tambah 5 risoles buat mereka', { risoles: 25 }], ['Tambah 5 risoles karena tamunya bertambah', { risoles: 25 }], ['Kurangi 5 rendang soalnya dua tamu batal', { 'nasi-rendang': 10 }],
        ['Tambah 10 porsi Nasi Ayam Kuning buat 10 tamu tambahan', { 'ayam-kuning': 50 }], ['Ganti rendang dengan ayam biar hemat', { 'ayam-kuning': 55, 'nasi-rendang': 0 }]
      ]) assert.deepEqual((await withoutGroq({ state: active, message })).state.cart, cartWith(changes), message);
      for (const message of ['Tambah 5 risoles tapi bukan buat besok', 'Jangan tambah 5 risoles karena tamunya batal']) {
        const kept = await withoutGroq({ state: active, message });
        assert.equal(kept.status, 'answer', message);
        assert.deepEqual(kept.state, active, message);
      }

      // Perubahan stok relatif dihitung dari stok yang tercatat. Hasil di bawah nol ditanyakan.
      for (const [message, stock] of [['Tambah stok ayam 5 kg', { chicken: 9500 }], ['Stok ayam bertambah 5 kg', { chicken: 9500 }], ['Kurangi stok ayam 1 kg', { chicken: 3500 }], ['Stok beras berkurang 500 gram', { rice: 3500 }]]) {
        assert.deepEqual((await withoutGroq({ state: active, message })).state.stock, { ...active.stock, ...stock }, message);
      }
      const below = await withoutGroq({ state: active, message: 'Kurangi stok ayam 9 kg' });
      assert.match(below.question, /^Stok ayam tercatat 4,5 kg/);
      assert.deepEqual(below.state.stock, active.stock);
      assert.deepEqual((await withoutGroq({ state: below.state, message: '1 kg' })).state.stock, { ...active.stock, chicken: 1000 });
      const low = await withoutGroq({ state: active, message: 'Beras hampir habis' });
      assert.match(low.question, /masih tercatat 4 kg.*perlu 5,25 kg/);
      assert.equal((await withoutGroq({ state: low.state, message: '1 kg' })).state.stock.rice, 1000);

      // Permintaan tanpa menu atau jumlah ditanyakan, lalu jawabannya langsung dipakai.
      for (const [message, question, answer, changes] of [
        ['Kayaknya enak kalau risolesnya lebih banyak buat tamu', /^Mau tambah berapa porsi Risoles Sayur[?]/, '10 buat tamu tambahan', { risoles: 30 }], ['Aku mau rendang', /^Mau tambah berapa porsi Nasi Rendang[?]/, '5', { 'nasi-rendang': 20 }],
        ['Tolong siapkan makanan sedikit lebih banyak buat tamu', /^Menu mana yang mau ditambah, dan berapa porsi[?]/, '10 risoles dan 5 rendang', { risoles: 30, 'nasi-rendang': 20 }], ['5 tamu batal datang', /^Menu mana yang dikurangi untuk 5 tamu itu[?]/, '5 rendang', { 'nasi-rendang': 10 }],
        ['Tamunya jadi dua kali lipat', /^Mau semua menu digandakan dari 90 menjadi 180 porsi[?]/, 'ya', { 'ayam-kuning': 80, 'nasi-rendang': 30, 'nasi-tempe': 30, risoles: 40 }], ['Kurangi 5', /^Menu mana yang kamu maksud[?]/, 'risoles', { risoles: 15 }]
      ]) {
        const asked = await withoutGroq({ state: active, message });
        assert.equal(asked.status, 'clarify', message);
        assert.match(asked.question, question, message);
        assert.deepEqual(asked.state.cart, active.cart, message);
        // Pertanyaan lain di tengah jalan tidak menghapus yang sedang ditanyakan, dan pembatalan menghapusnya.
        const aside = await withoutGroq({ state: asked.state, message: 'Berapa ongkirnya?' });
        assert.equal(aside.status, 'answer', message);
        assert.deepEqual((await withoutGroq({ state: aside.state, message: answer })).state.cart, cartWith(changes), `${message} → ${answer}`);
        const dropped = await withoutGroq({ state: asked.state, message: 'nggak jadi' });
        assert.deepEqual([dropped.state.pending, dropped.state.pendingQuestion, dropped.state.awaiting], ['', '', null], message);
        assert.deepEqual((await withoutGroq({ state: dropped.state, message: 'Tambah 5 rendang' })).state.cart, cartWith({ 'nasi-rendang': 20 }), message);
      }

      // Menu yang belum dipesan disebutkan apa adanya, dan pesanan tidak berubah.
      for (const message of ['Kurangi capcay', 'Kurangi 5 capcay', 'Hapus capcay', 'Ganti capcay dengan risoles', 'Tambah 5 risoles dan kurangi 5 capcay']) {
        const absent = await withoutGroq({ state: active, message });
        assert.match(absent.question, /^Capcay Sayur belum ada di pesanan[.] Pesanan sekarang Nasi Ayam Kuning 40 porsi/, message);
        assert.deepEqual(absent.state, active, message);
      }

      // Kecukupan stok, jumlah tamu, dan pemakaian bahan dijawab dari pesanan dan resep, tanpa mengubah rencana.
      const short = 'Stok dapur belum cukup untuk 90 porsi ini, kurang 1,25 kg beras dan 0,15 kg wortel. Belanja di draf dari Pasar Pagi sudah menutupnya.';
      for (const [message, expected] of [
        ['Apakah semua bahan cukup untuk 90 porsi?', short], ['Bahannya cukup untuk 90 porsi nggak?', short], ['Stok dapur cukup nggak?', short],
        ['Apakah beras cukup?', 'Belum cukup. Pesanan ini perlu 5,25 kg beras, sedangkan stoknya 4 kg, jadi masih kurang 1,25 kg. Belanja di draf dari Pasar Pagi sudah menutupnya.'],
        ['Apakah minyak cukup?', 'Cukup. Pesanan ini perlu 0,94 L minyak dan stoknya 1,2 L.'], ['Telur cukup nggak?', 'Pesanan ini tidak memakai telur.'],
        ['Cukup nggak buat 1.000 porsi?', `Pesanan sekarang 90 porsi, bukan 1.000. ${short.replace('porsi ini', 'porsi itu')} Untuk menambah porsi, sebutkan menunya, misalnya “Tambah 100 Risoles Sayur”.`],
        ['Apakah bahan cukup untuk 40 nasi ayam kuning?', 'Stok dapur cukup untuk 40 porsi Nasi Ayam Kuning kalau dihitung sendiri. Bersama menu lain di pesanan ini, kurang 1,25 kg beras. Belanja di draf dari Pasar Pagi sudah menutupnya.'],
        ['Stoknya cukup untuk 40 risoles?', 'Stok dapur belum cukup untuk 40 porsi Risoles Sayur, kurang 0,55 kg wortel. Ini baru hitungan, pesananmu belum berubah. Kirim “Ubah Risoles Sayur jadi 40” untuk menerapkannya.'],
        ['Kalau tamunya jadi 100 cukup nggak?', 'Pesanan sekarang 90 porsi (nasi kotak 70, kudapan 20), jadi untuk 100 orang kurang 10 porsi kalau setiap orang mendapat satu. Untuk menambah porsi, sebutkan menunya, misalnya “Tambah 10 Risoles Sayur”.'],
        ['Tamunya cuma 60 orang', 'Pesanan sekarang 90 porsi (nasi kotak 70, kudapan 20), cukup untuk 60 orang kalau setiap orang mendapat satu, dan lebih 30 porsi. Untuk mengurangi porsi, sebutkan menunya, misalnya “Kurangi 20 Risoles Sayur”.'],
        ['Menu mana yang paling banyak pakai beras?', 'Di pesanan ini, Nasi Ayam Kuning paling banyak memakai beras: 3 kg untuk 40 porsi. Sisanya untuk Nasi Rendang (1,125 kg) dan Nasi Tempe Orek (1,125 kg). Takaran per porsi di katalog: Nasi Ayam Kuning 75 g, Nasi Rendang 75 g, dan Nasi Tempe Orek 75 g.'],
        ['Menu apa saja yang pakai wortel?', 'Di pesanan ini hanya Risoles Sayur yang memakai wortel: 0,4 kg untuk 20 porsi. Takaran per porsi di katalog: Capcay Sayur 60 g dan Risoles Sayur 20 g.'],
        ['Oke, cukup', 'Oke! Kalau ada pesanan atau stok yang berubah, kabari aku di sini.']
      ]) {
        const answer = await withoutGroq({ state: active, message });
        assert.equal(answer.text?.replaceAll('\u00a0', ' '), expected, message);
        assert.deepEqual([answer.status, answer.state], ['answer', active], message);
      }
      // Rencana cadangan, penjelasan draf, dan asal data dijawab aplikasi tanpa model.
      const backup = /^Draf sekarang membeli dari Pasar Pagi[.] Cadangannya Gudang Dapur: Rp\s45[.]000, tiba 06[.]50 WIB, masih dalam anggaran[.] Itu Rp\s6[.]000 lebih mahal/;
      const explained = /^Pesanannya 90 porsi, dan stok dapurmu kurang beras 1,25 kg dan wortel 0,15 kg[.] Draf ini membeli beras 2 kg dan wortel 0,25 kg dari Pasar Pagi.*Rp\s39[.]000.*sisa Rp\s11[.]000[.] Semuanya tiba 06[.]30 WIB, 30 menit sebelum batas/;
      for (const [message, expected] of [
        ['Kalau Pasar Pagi tutup mendadak, rencana cadangannya apa?', backup], ['Apa rencana cadangannya?', backup], ['Ada rencana B?', backup], ['Kalau pemasoknya habis gimana?', backup], ['Pasar Pagi habis, ada cadangan?', backup],
        ['Kalau Gudang Dapur tutup, rencana cadangannya apa?', /^Drafmu tidak berubah, karena belanjanya dari Pasar Pagi/], ['Pasar Pagi habis nggak?', /^Pasar Pagi tidak sedang ditandai habis/],
        ['Jelaskan draf ini ke orang yang belum pernah pakai aplikasi', explained], ['Jelasin rencananya dong', explained], ['Maksud draf ini apa?', explained], ['Jelaskan opsi 3', /^Opsi 3 dari Gudang Dapur/],
        ['Harganya asli atau simulasi?', /masih data simulasi, belum terhubung ke pemasok sungguhan/]
      ]) {
        const answer = await withoutGroq({ state: active, message });
        assert.match(answer.text ?? '', expected, message);
        assert.deepEqual(answer.state.unavailable, active.unavailable, message);
      }
      assert.deepEqual((await withoutGroq({ state: active, message: 'Pasar Pagi habis, tolong carikan cadangan' })).state.unavailable, ['pasar-pagi']);
      const unchecked = { ...active, stock: { ...active.stock, carrot: null } };
      assert.equal((await withoutGroq({ state: unchecked, message: 'Apakah wortelnya cukup?' })).text, 'Stok wortel belum dicek, jadi belum bisa dipastikan.');
      // Tamu yang disebut bersama perintah tidak menahan perintahnya.
      assert.equal((await withoutGroq({ state: active, message: 'Tamunya jadi 100 orang, tambah 10 risoles' })).state.cart.risoles, 30);

      // Perubahan total dijelaskan dari riwayat perubahan yang sebenarnya.
      const grown = await withoutGroq({ state: active, message: 'Gandakan risolesnya' });
      const why = await withoutGroq({ state: grown.state, message: 'Jadi kenapa totalnya naik?', history: [{ role: 'user', content: 'Gandakan risolesnya' }, { role: 'assistant', content: 'Risoles Sayur 20 → 40 porsi.\nDrafnya sudah kususun ulang.' }] });
      assert.equal(why.text.replaceAll('\u00a0', ' '), 'Totalnya naik Rp 8.000, dari Rp 39.000 menjadi Rp 47.000, karena Risoles Sayur berubah dari 20 menjadi 40 porsi. Jumlah yang dibeli berubah: wortel dari 0,25 kg menjadi 0,75 kg.');

      // Pertanyaan tidak mengubah rencana, dan data yang tidak dimiliki StokSiap diakui apa adanya.
      for (const [message, pattern] of [
        ['Jangan gandakan risoles', /^Rencana tetap seperti semula/], ['Kalau risoles digandakan jadi berapa totalnya?', /tambah 20 porsi Risoles Sayur.*Rp 47[.]000.*pesananmu belum berubah/i], ['Sudah digandakan belum?', /^Pesanan yang aktif sekarang .*Risoles Sayur 20 porsi/],
        ['Kapan makanannya siap?', /belum menghitung waktu memasak.*tiba 06[.]30 WIB dari Pasar Pagi/], ['Pemasok mana yang lebih bisa diandalkan?', /tidak menyimpan data kualitas, keandalan/], ['Berapa harga jual yang pas buat risoles?', /belum menghitung harga jual/],
        ['Tulis puisi tentang hujan', /^Aku hanya membantu pesanan katering/], ['Apakah rendangnya halal?', /tidak tersedia di StokSiap/], ['Halo', /hitung bahan, bandingkan pemasok/],
        ['Kapan bahan tiba?', /tiba paling lambat 06[.]30 WIB dari Pasar Pagi, 30 menit sebelum batas tiba 07[.]00 WIB/], ['Kenapa nggak pakai Pasar Sore?', /Pasar Sore tiba 08[.]30 WIB, lewat dari batas tiba 07[.]00 WIB/],
        ['Ada tamu alergi telur, menu apa yang aman?', /Yang memakainya: Telur Balado dan Perkedel Kentang[.] Pesanan aktif tidak memakai bahan itu[.].*pastikan lagi di dapur/], ['Menu apa yang tidak pakai ayam?', /Di pesanan aktif, Nasi Ayam Kuning memakai bahan itu/],
        ['Stok beras cukup buat berapa porsi lagi?', /53 porsi Nasi Ayam Kuning, Nasi Rendang, atau Nasi Tempe Orek[.].*masih kurang 1,25 kg/], ['Berapa risoles lagi yang bisa ditambah dengan anggaran ini?', /paling banyak 20 porsi Risoles Sayur[.] Totalnya menjadi Rp 47[.]000/],
        ['Bisa bikin berapa porsi telur balado dari stok?', /stok telur dan sambal dasar belum dicek/],
        ['Ringkas rencana ini buat bosku dalam dua kalimat', /^Pesanan 90 porsi: .*2 kg beras dan 0,25 kg wortel dari Pasar Pagi, total Rp 39[.]000 termasuk ongkir/], ['Kenapa totalnya naik?', /^Total sekarang Rp 39[.]000, terdiri dari Rp 33[.]000 untuk bahan dan Rp 6[.]000 untuk ongkir/],
        ['Tamunya kebanyakan vegetarian, menunya sebaiknya gimana?', /menu tanpa daging atau ayam: Nasi Tempe Orek.*Nasi Ayam Kuning 40 porsi dan Nasi Rendang 15 porsi memakai daging atau ayam/], ['Pasar Pagi tutup?', /^Pasar Pagi tidak sedang ditandai habis/]
      ]) {
        const reply = await withoutGroq({ state: active, message });
        assert.equal(reply.status, 'answer', message);
        assert.match(reply.text.replaceAll('\u00a0', ' '), pattern, message);
        assert.deepEqual(reply.state, active, message);
      }

      // Pertanyaan umum dihitung aplikasi, jadi jawabannya sama dengan atau tanpa Groq.
      const spaced = (text) => (text || '').replaceAll('\u00a0', ' ');
      for (const [message, pattern] of [
        ['Bandingkan Pasar Pagi dan Gudang Dapur', /^Pasar Pagi lebih murah Rp 6[.]000 dan tiba 20 menit lebih awal daripada Gudang Dapur[.]\n.*Rp 39[.]000 \(bahan Rp 33[.]000 [+] ongkir Rp 6[.]000\).*\n.*Rp 45[.]000 \(bahan Rp 41[.]500 [+] ongkir Rp 3[.]500\)/],
        ['Gimana caranya biar lebih hemat?', /Pasar Sore: Rp 35[.]500, hemat Rp 3[.]500[.] Tulis “Batas tiba 08[.]30”[.]\n.*Kurangi 4 porsi Nasi Ayam Kuning.*Rp 24[.]500, hemat Rp 14[.]500/],
        ['Bisa nggak bahannya datang lebih awal?', /^Belum bisa[.] Pasar Pagi di draf ini sudah yang paling awal, tiba 06[.]30 WIB/],
        ['Kalau tamunya nambah 10 orang gimana?', /10 porsi lagi, jadi 100 porsi[\s\S]*10 Risoles Sayur: total Rp 43[.]000[\s\S]*10 Nasi Rendang: total Rp 158[.]500, Rp 108[.]500 di atas anggaran/],
        ['Apa risiko terbesar dari rencana ini?', /hanya 30 menit sebelum batas[\s\S]*Cadangannya Gudang Dapur: Rp 45[.]000/],
        ['Apa yang paling banyak makan biaya?', /terbesar beras 2 kg, Rp 29[.]000[.] Sisanya ongkir Rp 6[.]000 dan wortel 0,25 kg Rp 4[.]000, jadi totalnya Rp 39[.]000/],
        ['Berapa sisa uangku?', /^Sisa Rp 11[.]000: anggaran Rp 50[.]000 dikurangi total belanja Rp 39[.]000 dari Pasar Pagi[.]$/], ['Aku harus bayar berapa?', /^Rp 39[.]000 untuk belanja dari Pasar Pagi: bahan Rp 33[.]000 dan ongkir Rp 6[.]000/],
        ['Belanja apa aja?', /^Yang kurang beras 1,25 kg dan wortel 0,15 kg/], ['Klien bayar berapa?', /^StokSiap belum menghitung harga jual/], ['Biaya per porsinya berapa?', /^StokSiap belum menghitung harga jual/],
        ['Harga beras berapa?', /paling murah Pasar Pagi, Rp 14[.]500 per kg/], ['Bisa tambah menu sendiri?', /^Belum bisa[.] Menu, resep/], ['Rencana ini sudah bagus belum?', /^Sudah memenuhi batasmu: total Rp 39[.]000.*tombol Setujui draf/],
        ['Tulis pesan konfirmasi untuk klien', /Nasi Ayam Kuning: 40 porsi[\s\S]*Totalnya 90 porsi[.] Apakah daftar ini sudah sesuai[?]”/], ['Buatkan pesan untuk klien bahwa pesanannya sudah kami terima', /Pesanan Anda sudah kami catat:[\s\S]*Kalau ada yang ingin diubah, silakan kabari kami[.]”/],
        // Pendapat dan dugaan dihitung sebagai simulasi, tidak langsung diterapkan.
        ['Budget 45 ribu kayaknya mepet', /^Dengan anggaran Rp 45[.]000, opsinya Pasar Pagi.*Ini baru hitungan, pesananmu belum berubah[.] Kirim “Ubah anggaran jadi Rp 45[.]000” untuk menerapkannya[.]$/], ['30 risoles terlalu banyak', /^Dengan Risoles Sayur jadi 30 porsi.*Rp 43[.]000/], ['mungkin tambah 10 risoles', /^Dengan tambah 10 porsi Risoles Sayur.*Kirim “Tambah 10 risoles sayur”/],
        // Pembatalan sebuah tambahan tidak boleh malah menambah.
        ['klien nggak jadi nambah 10 risoles', /^Oke, tidak ada yang kutambah[.] Risoles Sayur sekarang 20 porsi/], ['Jangan tambah 20 risoles', /^Oke, tidak ada yang kutambah|^Rencana tetap seperti semula/], ['risolesnya nggak batal', /^Rencana tetap seperti semula/], ['acaranya batal', /tulis “Batalkan semua pesanan”/]
      ]) {
        const reply = await withoutGroq({ state: active, message });
        assert.equal(reply.status, 'answer', message);
        assert.match(spaced(reply.text), pattern, message);
        assert.deepEqual(reply.state, active, message);
        if (/klien/.test(message) && /pesan /i.test(message)) assert.doesNotMatch(reply.text.split('”')[0], /Rp|Pasar|beras|WIB/, message);
      }
      // Perintah yang ditulis di dalam jawaban itu benar-benar bisa dikirim.
      for (const [message, total, expected] of [
        ['Batas tiba 08.30', 35500, { deadline: '08:30' }], ['Kurangi 4 Nasi Ayam Kuning', 24500, { cart: cartWith({ 'ayam-kuning': 36 }) }], ['Tambah 10 Risoles Sayur', 43000, { cart: cartWith({ risoles: 30 }) }],
        ['Ubah anggaran jadi Rp\u00a045.000', 39000, { budget: 45000 }], ['Pakai opsi 3', 45000, null], ['Pakai Gudang Dapur', 45000, null]
      ]) {
        const applied = await withoutGroq({ state: active, message });
        assert.equal(applied.option?.total, total, message);
        if (expected) assert.deepEqual(applied.state, { ...active, ...expected }, message);
      }
      const tooLate = await withoutGroq({ state: active, message: 'Pakai Pasar Sore' });
      assert.match(spaced(tooLate.text || tooLate.question), /08[.]30 WIB/);
      assert.deepEqual(tooLate.state.cart, active.cart);

      // Pesanan pertama yang ditulis seperti obrolan terbaca tanpa Groq.
      const blank = { ...active, cart: {}, budget: null, deadline: null, lastStock: null };
      for (const [message, expected, notice] of [
        ['Besok ada pesanan 40 nasi ayam kuning, budget 1,5 juta, bahan sampai jam 7 pagi', { cart: { 'ayam-kuning': 40 }, budget: 1500000, deadline: '07:00' }],
        ['Klien pesan ayam kuning 40 kotak sama risoles 20 biji. Duitnya 50 ribu. Bahan mesti ada sebelum jam 7 pagi.', { cart: { 'ayam-kuning': 40, risoles: 20 }, budget: 50000, deadline: '07:00' }],
        ['Halo kak, aku mau pesan 40 nasi ayam kuning sama 20 risoles buat besok, uangnya 50 ribu, bahannya sampai jam 7 pagi ya', { cart: { 'ayam-kuning': 40, risoles: 20 }, budget: 50000, deadline: '07:00' }],
        ['40 nasi ayam kuning, berasnya cuma setengah kilo, anggaran 100 ribu, tiba 07.00', { cart: { 'ayam-kuning': 40 }, budget: 100000, deadline: '07:00', stock: { ...active.stock, rice: 500 } }],
        ['Bisa buatkan rencana 40 nasi ayam kuning dan 20 risoles, budget 50 ribu, tiba jam 7 pagi?', { cart: { 'ayam-kuning': 40, risoles: 20 }, budget: 50000, deadline: '07:00' }],
        ['40 nasi ayam kuning buat makan siang jam 12, budget 1 juta', { cart: { 'ayam-kuning': 40 }, budget: 1000000, deadline: null }],
        ['Katering 40 orang nasi ayam kuning, budget 100 ribu, jam 7 pagi', { cart: { 'ayam-kuning': 40 }, budget: 100000, deadline: '07:00' }, /^Untuk 40 orang, kuhitung satu porsi per orang[.]$/],
        ['40 nasi ayam kuning, budget 15 ribu per porsi, tiba 07.00', { cart: { 'ayam-kuning': 40 }, budget: 600000, deadline: '07:00' }, /^Anggaran Rp 15[.]000 per porsi untuk 40 porsi menjadi Rp 600[.]000[.]$/],
        ['40 nasi ayam kuning dan 10 nasi goreng, budget 1 juta, tiba jam 7 pagi', { cart: { 'ayam-kuning': 40 }, budget: 1000000, deadline: '07:00' }, /^“Nasi goreng” belum ada di katalog StokSiap[.] Bagian itu tidak kumasukkan[.]$/]
      ]) {
        const first = await withoutGroq({ state: blank, message });
        for (const [key, value] of Object.entries(expected)) assert.deepEqual(first.state[key], value, `${message}: ${key}`);
        if (notice) assert.match(spaced(first.notice), notice, message);
      }
      const which = await withoutGroq({ state: blank, message: '40 nasi kotak, budget 1 juta, tiba jam 7 pagi' });
      assert.match(which.question, /^Menu mana untuk 40 porsi itu[?] Pilihannya Nasi Ayam Kuning, Nasi Rendang, dan Nasi Tempe Orek[.]$/);
      const chosen = await withoutGroq({ state: which.state, message: 'ayam kuning' });
      assert.deepEqual([chosen.state.cart, chosen.state.budget, chosen.state.deadline], [{ 'ayam-kuning': 40 }, 1000000, '07:00']);
      assert.match((await withoutGroq({ state: blank, message: 'budget 45 ribu mepet banget' })).text, /^Pesanan masih kosong/);

      // Perubahan sehari-hari pada rencana yang sudah ada, dengan semua stok sudah dicek.
      const counted = { ...active, stock: { ...active.stock, egg: 45, chili: 900, broccoli: 1100, tea: 7000, lemon: 850, syrup: 900 } };
      for (const [message, expected] of [
        ['nggak jadi pesan risoles', { cart: cartWith({ risoles: 0 }) }], ['klien nggak mau rendang, maunya ayam kecap', { cart: cartWith({ 'nasi-rendang': 0, 'ayam-kecap': 15 }) }], ['klien nggak mau rendang, tambah 5 risoles', { cart: cartWith({ 'nasi-rendang': 0, risoles: 25 }) }],
        ['10 risoles lagi', { cart: cartWith({ risoles: 30 }) }], ['risolesnya 30 aja', { cart: cartWith({ risoles: 30 }) }], ['30 risoles, bukan 20', { cart: cartWith({ risoles: 30 }) }], ['tambah 10 perkedel, 20 risoles', { cart: cartWith({ perkedel: 10, risoles: 40 }) }],
        ['ubah risoles jadi 30, rendang 20', { cart: cartWith({ risoles: 30, 'nasi-rendang': 20 }) }], ['Halo, tambah 10 risoles dong', { cart: cartWith({ risoles: 30 }) }], ['naikkan anggaran dari 50 ribu ke 60 ribu', { budget: 60000 }], ['klien setuju budget 60 ribu', { budget: 60000 }],
        ['batas tiba jam 11 siang', { deadline: '11:00' }], ['batas tiba jam 12 siang', { deadline: '12:00' }], ['batas tiba jam 12 malam', { deadline: '00:00' }], ['batas tiba jam 1 malam', { deadline: '01:00' }]
      ]) assert.deepEqual((await withoutGroq({ state: counted, message })).state, { ...counted, ...expected }, message);
      const partly = await withoutGroq({ state: active, message: 'Tambah 5 risoles dan beberapa roti' });
      assert.deepEqual(partly.state.cart, cartWith({ risoles: 25 }));
      assert.match(partly.notice, /^“Roti” belum ada di katalog StokSiap[.] Bagian itu tidak kumasukkan[.]$/);
      const reopened = await withoutGroq({ state: { ...active, unavailable: ['pasar-pagi'] }, message: 'Pasar Pagi nggak jadi tutup' });
      assert.deepEqual(reopened.state.unavailable, []);

      // Yang masih bisa berarti dua hal ditanyakan sekali, lalu jawaban pendek menyelesaikannya.
      for (const [message, question, answers] of [
        ['klien mau 30 risoles', /^Risoles Sayur sudah ada 20 porsi di pesanan[.] Maksudmu totalnya jadi 30, atau ditambah 30 lagi[?]/, [['total', { cart: cartWith({ risoles: 30 }) }], ['tambah', { cart: cartWith({ risoles: 50 }) }]]],
        ['klien mau 30 risoles, budget jadi 60 ribu', /^Risoles Sayur sudah ada 20 porsi/, [['total', { cart: cartWith({ risoles: 30 }), budget: 60000 }]]],
        ['batas tiba jam 8', /^Maksudmu 08[.]00 atau 20[.]00[?]/, [['pagi', { deadline: '08:00' }]]], ['tambah minuman', /^Mau tambah berapa porsi Es Teh Lemon[?]/, [['10', { cart: cartWith({ 'es-teh': 10 }) }]]],
        ['Tambah 10 nasi goreng', /^“Nasi goreng” belum ada di katalog StokSiap[.] Mau pakai menu lain untuk 10 porsi itu[?]/, [['risoles', { cart: cartWith({ risoles: 30 }) }]]], ['budget antara 50 ribu dan 60 ribu', /^Ada lebih dari satu angka/, []]
      ]) {
        const asked = await withoutGroq({ state: counted, message });
        assert.equal(asked.status, 'clarify', message);
        assert.match(asked.question, question, message);
        assert.deepEqual([asked.state.cart, asked.state.budget, asked.state.deadline], [active.cart, active.budget, active.deadline], message);
        for (const [answer, expected] of answers) {
          const settledState = (await withoutGroq({ state: asked.state, message: answer })).state;
          for (const [key, value] of Object.entries(expected)) assert.deepEqual(settledState[key], value, `${message} → ${answer}: ${key}`);
        }
      }
      // Balasan atas pertanyaan agen dibaca sebagai jawabannya. Yang hanya mirip jawaban tidak mengubah apa pun.
      const waiting = {
        stock: { ...counted, stock: { ...counted.stock, carrot: null }, awaiting: { kind: 'stock', ingredient: 'carrot' }, pendingQuestion: 'Berapa stok wortel yang tersedia?' },
        budget: { ...counted, budget: null, awaiting: { kind: 'budget' }, pendingQuestion: 'Berapa anggaran maksimal untuk belanja bahan?' },
        deadline: { ...counted, deadline: null, awaiting: { kind: 'deadline' }, pendingQuestion: 'Pukul berapa bahan harus sudah tiba?' },
        portions: { ...counted, pending: 'tambah risoles', awaiting: { kind: 'portions', menuId: 'risoles', operation: 'add' }, pendingQuestion: 'Mau tambah berapa porsi Risoles Sayur?' }
      };
      const valueOf = { stock: ({ stock }) => stock.carrot, budget: ({ budget }) => budget, deadline: ({ deadline }) => deadline, portions: ({ cart }) => cart.risoles };
      for (const [kind, message, expected] of [
        ['stock', 'di kulkas masih ada 500 gram', 500], ['stock', 'aku punya 1 kg', 1000], ['stock', 'sudah kucek, 1 kg', 1000], ['stock', 'kurang lebih 1 kg', 1000], ['stock', 'cuma tinggal 2 ons', 200],
        ['stock', 'nggak punya wortel', 0], ['stock', 'gak ada stok wortel', 0], ['stock', 'belum beli', 0], ['stock', 'kurang 1 kg', null], ['stock', 'tidak ada masalah', null], ['stock', '$50', null],
        ['budget', 'jangan lebih dari 60 ribu', 60000], ['budget', 'di bawah 60 ribu', 60000], ['budget', 'cuma ada 60 ribu', 60000], ['budget', 'Bisa tolong ubah anggaran belanja ke Rp 60.000, lalu hitung ulang belanjanya?', 60000],
        ['budget', 'lebih dari 60 ribu', null], ['budget', '60 ribu per porsi', null], ['budget', 'nggak cukup 60 ribu', null], ['budget', 'pilih yang paling murah', null],
        ['deadline', 'jangan lewat jam 7 pagi', '07:00'], ['deadline', 'paling lambat jam 7 pagi', '07:00'], ['deadline', 'tamu datang jam 12 siang', null], ['deadline', 'jangan jam 7 pagi', null],
        ['portions', 'buat 20 orang', 40], ['portions', '20 biji', 40], ['portions', '$50', 20], ['portions', 'risolesnya 30 aja', 20]
      ]) assert.equal(valueOf[kind]((await withoutGroq({ state: waiting[kind], message })).state), expected, `${kind}: ${message}`);
      for (const message of ['Stok wortel belum dicek.', 'belum sempat kucek', 'nggak tau sisanya berapa', 'lupa berapa', 'nanti aku cek dulu', 'anggap habis', 'pakai estimasi aja', 'lewati dulu']) {
        const estimated = await withoutGroq({ state: waiting.stock, message });
        assert.deepEqual([estimated.status, estimated.assumptions, estimated.state.stock], ['estimate', ['carrot'], waiting.stock.stock], message);
      }
      // Jawaban untuk hal lain tetap dicatat, lalu pertanyaan yang sama diajukan lagi. Bahan yang mirip nama menu tidak mengubah menunya.
      for (const [kind, message, expected] of [
        ['stock', 'telurnya tinggal 12', { stock: { ...waiting.stock.stock, egg: 12 } }], ['stock', 'telur ayam habis', { stock: { ...waiting.stock.stock, egg: 0 } }], ['stock', 'sambalnya habis', { stock: { ...waiting.stock.stock, chili: 0 } }],
        ['stock', 'kulit risolesnya ada 20', { stock: { ...waiting.stock.stock, wrap: 20 } }], ['stock', '60 ribu aja', { budget: 60000 }], ['budget', 'jam 8 pagi aja', { deadline: '08:00' }], ['deadline', 'maksimal 60 ribu', { budget: 60000 }]
      ]) {
        const noted = await withoutGroq({ state: waiting[kind], message });
        assert.deepEqual([noted.status, noted.question], ['clarify', waiting[kind].pendingQuestion], `${kind}: ${message}`);
        for (const [key, value] of Object.entries(expected)) assert.deepEqual(noted.state[key], value, `${kind}: ${message}`);
        assert.deepEqual(noted.state.cart, waiting[kind].cart, `${kind}: ${message}`);
      }
      // Tanpa pertanyaan pun, stok yang disebut dengan bahasa sehari-hari langsung dicatat. Yang bukan stok dapur tidak.
      for (const [message, changes] of [
        ['nggak punya wortel', { carrot: 0 }], ['kecapnya habis', { soy: 0 }], ['kulitnya tinggal 10', { wrap: 10 }], ['masih ada 2 kg ayam', { chicken: 2000 }], ['minyak goreng tinggal 1 liter', { oil: 1000 }], ['nggak ada wortel sama kentang', { carrot: 0, potato: 0 }],
        ['klien nggak punya telur', {}], ['di pasar nggak ada wortel', {}], ['baru beli 2 kg ayam', {}], ['wortelnya kurang 1 kg', {}], ['wortelnya kayaknya habis', {}]
      ]) {
        const noted = (await withoutGroq({ state: counted, message })).state;
        assert.deepEqual([noted.stock, noted.cart], [{ ...counted.stock, ...changes }, counted.cart], message);
      }
      // "Jangan lebih dari 60 ribu" menyebut batas, sedangkan "jangan jam 8 pagi" tidak mengubah apa pun.
      for (const [message, budget, deadline] of [
        ['budgetnya jangan lebih dari 60 ribu', 60000, '07:00'], ['nggak boleh lebih dari 60 ribu', 60000, '07:00'], ['maksimal 60 ribu', 60000, '07:00'], ['di bawah 60 ribu', 60000, '07:00'],
        ['jangan lewat jam 8 pagi', 50000, '08:00'], ['bahannya jangan sampai telat dari jam 8 pagi', 50000, '08:00'], ['budget tidak boleh melebihi 60 ribu dan bahan jangan lewat jam 8 pagi', 60000, '08:00'],
        ['jangan jam 8 pagi', 50000, '07:00'], ['jangan 60 ribu', 50000, '07:00'], ['ongkirnya jangan lebih dari 5 ribu', 50000, '07:00'], ['harga risoles jangan lebih dari 60 ribu', 50000, '07:00'], ['jangan lebih dari 60 ribu per porsi', 50000, '07:00']
      ]) {
        const { state } = await withoutGroq({ state: counted, message });
        assert.deepEqual([state.budget, state.deadline, state.cart], [budget, deadline, counted.cart], message);
      }
      assert.match((await withoutGroq({ state: counted, message: 'jangan lewat jam 8' })).question, /^Maksudmu 08[.]00 atau 20[.]00[?]/);
      const both = await withoutGroq({ state: waiting.stock, message: 'wortel sama telur belum dicek' });
      assert.deepEqual([both.status, both.state.stock.carrot, both.state.stock.egg], ['estimate', null, null]);
      const sooner = await withoutGroq({ state: waiting.deadline, message: 'Prioritaskan tiba paling awal' });
      assert.deepEqual([sooner.status, sooner.state.priority, sooner.question], ['clarify', 'arrival', 'Pukul berapa bahan harus sudah tiba?']);
      assert.match((await withoutGroq({ state: waiting.deadline, message: 'acaranya jam 12 siang' })).question, /^Makanannya untuk pukul 12[.]00 WIB[.] Pukul berapa bahan harus sudah tiba di dapur[?]$/);
      assert.match((await withoutGroq({ state: waiting.budget, message: 'semurah mungkin' })).text, /^Belanjanya paling sedikit Rp/);
    } finally { local.close(); }
    console.log('Tujuan, klarifikasi stok, rencana ulang, validasi draf, dan jejak alat berhasil diuji.');
  } finally { server.close(); }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
