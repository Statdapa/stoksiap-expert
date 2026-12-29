const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createServer, interpretRevision } = require('../dist/StokSiap-Server.cjs');

const html = fs.readFileSync('dist/StokSiap-Katalog.html', 'utf8');
const source = html.match(/<script>([\s\S]+)<\/script>/)[1];
const nodes = new Map();
const storage = new Map();
function node(id) {
  if (!nodes.has(id)) nodes.set(id, {
    value: '', dataset: {}, listeners: {}, validity: { valid: true },
    reportValidity: () => true, querySelectorAll: () => [], querySelector: () => null,
    addEventListener(name, fn) { this.listeners[name] = fn; }, focus() {}, scrollIntoView() {}
  });
  return nodes.get(id);
}
const context = vm.createContext({
  document: { getElementById: node },
  localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) }
});
vm.runInContext(source, context);
const evaluate = (script) => vm.runInContext(script, context);
const click = (id) => node(id).listeners.click();
const submit = (id) => node(id).listeners.submit({ preventDefault() {} });
function setInitialStock() {
  for (const [id, value] of Object.entries(evaluate('starterStock'))) {
    const input = node(`stock-${id}`);
    input.valueAsNumber = value / evaluate(`pantry.${id}.factor`);
    input.validity = { valid: true };
  }
}
setInitialStock();

const example = evaluate('revisionExample');
const initialCart = JSON.parse(evaluate('JSON.stringify(scenarios[80])'));
const exampleSpec = JSON.parse(evaluate('JSON.stringify(parseOfflineRevision(revisionExample))'));

async function testUi() {
  click('load-revision-example');
  assert.equal(node('header-count').textContent, '80');
  assert.equal(node('revision-text').value, example);
  await evaluate('inspectRevision()');
  assert.equal(node('header-count').textContent, '80');
  assert.equal(node('review-revision').disabled, true);
  assert.equal(node('revision-stock-form').hidden, false);
  assert.match(node('revision-diff-rows').innerHTML, /Wortel[\s\S]*Menunggu stok/);
  assert.equal(evaluate("revisionWorkflow.comparison.rows.find(({id}) => id === 'carrot').buy"), null);
  assert.equal(evaluate("revisionWorkflow.comparison.rows.find(({id}) => id === 'rice').buy"), 1250);
  assert.equal(node('impact-portions').textContent, '80 → 90 porsi');
  assert.match(node('revision-steps').innerHTML, /aria-current="step"[^\n]*Konfirmasi stok/);
  node('answer-carrot').valueAsNumber = 0.25;
  node('stock-answers').listeners.input();
  assert.equal(node('impact-count').textContent, '3 → 2 bahan');
  assert.match(node('revision-diff-rows').innerHTML, /0,15 kg/);
  assert.equal(node('review-revision').disabled, true);
  assert.equal(evaluate('revisionWorkflow.comparison.missing.length'), 1);
  node('answer-carrot').valueAsNumber = 0.5;
  node('stock-answers').listeners.input();
  assert.equal(node('impact-count').textContent, '3 → 1 bahan');
  assert.doesNotMatch(node('revision-diff-rows').innerHTML, /Wortel/);
  node('impact-switch').listeners.click({ target: { closest: () => ({ dataset: { impact: 'need' } }) } });
  assert.match(node('revision-diff-rows').innerHTML, /Wortel/);
  node('revision-diff-rows').listeners.click({ target: { closest: () => ({ dataset: { evidence: 'carrot' } }) } });
  assert.match(node('impact-evidence').textContent, /Dengan stok 0,5 kg/);
  node('impact-switch').listeners.click({ target: { closest: () => ({ dataset: { impact: 'buy' } }) } });
  node('answer-carrot').valueAsNumber = 0.25;
  submit('revision-stock-form');
  assert.equal(node('review-revision').disabled, false);
  assert.equal(evaluate("revisionWorkflow.comparison.rows.find(({id}) => id === 'carrot').buy"), 150);
  await evaluate('reviewRevision()');
  assert.equal(node('plan-status').textContent, 'Menunggu persetujuan');
  assert.equal(node('approve').textContent, 'Setujui revisi dan simpan');
  assert.equal(node('header-count').textContent, '80');
  assert.equal(storage.size, 0);
  click('edit-stock-answers');
  assert.equal(node('hasil').hidden, true);
  assert.equal(node('review-revision').disabled, true);
  node('answer-carrot').valueAsNumber = 0;
  submit('revision-stock-form');
  assert.equal(evaluate("revisionWorkflow.comparison.rows.find(({id}) => id === 'carrot').buy"), 400);
  click('discard-revision');
  assert.equal(node('header-count').textContent, '80');
  assert.equal(storage.size, 0);

  await evaluate('inspectRevision()');
  node('answer-carrot').valueAsNumber = 0.25;
  submit('revision-stock-form');
  await evaluate('reviewRevision()');
  node('buy-carrot').valueAsNumber = 0.16;
  node('buy-rice').valueAsNumber = 1.25;
  click('approve');
  assert.equal(node('header-count').textContent, '90');
  assert.equal(node('revision-receipt').hidden, false);
  assert.match(node('receipt-summary').textContent, /90 porsi aktif/);
  assert.equal(node('plan-status').textContent, 'Tersimpan');
  assert.match(evaluate('makeCsv(rows)'), /Wortel,0.16,kg/);
  assert.match(evaluate('makeCsv(rows)'), /Beras,1.25,kg/);
  const saved = JSON.parse(storage.get('stok-siap.katalog.v1'));
  assert.equal(saved.cart['nasi-rendang'], 15);
  assert.equal(saved.cart.risoles, 20);
  assert.equal(saved.stock.carrot, 250);
  assert.equal(saved.revised, true);

  assert.equal(node('plan-to-purchase').hidden, false);
  click('plan-to-purchase');
  assert.match(node('purchase-needs').innerHTML, /Wortel 0,16 kg/);
  node('purchase-deadline').value = '07:00';
  node('purchase-budget').valueAsNumber = 50000;
  node('purchase-priority').value = 'cost';
  await submit('purchase-form');
  assert.match(node('purchase-evidence').textContent, /Pasar Pagi/);
  assert.equal(node('purchase-download').hidden, true);
  node('purchase-switches').querySelectorAll = (selector) => selector === 'input:checked' ? [{ value: 'pasar-pagi' }] : [];
  node('purchase-form').listeners.input();
  assert.equal(node('purchase-approve').hidden, true);
  await submit('purchase-form');
  assert.match(node('purchase-evidence').textContent, /Gudang Dapur/);
  assert.match(node('purchase-previous').textContent, /Pasar Pagi/);
  click('purchase-approve');
  assert.equal(node('purchase-download').hidden, false);
  assert.match(evaluate('purchaseCsv(purchaseCurrent.option)'), /,TOTAL,,,,45000,06:50/);
  assert.equal(JSON.parse(storage.get('stok-siap.purchase.v1')).input.needs[1].amount, 160);

  node('revision-text').value = 'kurangi 2.500 nasi rendang';
  await evaluate('inspectRevision()');
  assert.equal(node('revision-preview').hidden, true);
  assert.equal(node('header-count').textContent, '90');
  node('revision-text').value = 'batalkan Nasi Ayam Kuning; batalkan Nasi Rendang; batalkan Nasi Tempe Orek; batalkan Risoles Sayur';
  await evaluate('inspectRevision()');
  await evaluate('reviewRevision()');
  assert.equal(node('approve').hidden, false);
  click('approve');
  assert.equal(node('header-count').textContent, '0');
  assert.equal(node('download').hidden, true);
  evaluate('invalidateDraft(); restore(); renderBasket();');
  assert.equal(node('plan-status').textContent, 'Tersimpan');
  assert.equal(node('header-count').textContent, '0');

  click('load-revision-example');
  node('stock-carrot').validity = { valid: false, valueMissing: true };
  node('stock-carrot').valueAsNumber = NaN;
  node('revision-text').value = 'Tambah 20 risoles';
  await evaluate('inspectRevision()');
  assert.equal(node('revision-stock-form').hidden, false);
  assert.match(node('stock-answers').innerHTML, /answer-carrot/);
}

function toolReply(spec) {
  return { choices: [{ message: { tool_calls: [{ function: { name: 'tafsirkan_revisi', arguments: JSON.stringify(spec) } }] } }] };
}

async function testServer() {
  const mock = async ({ tools, messages }) => {
    assert.equal(tools[0].function.name, 'tafsirkan_revisi');
    assert.equal(JSON.parse(messages[1].content).pesan, example);
    return toolReply({ ...exampleSpec, clarification: '' });
  };
  const parsed = await interpretRevision(example, initialCart, mock);
  assert.deepEqual(parsed.changes, exampleSpec.changes);
  assert.deepEqual(parsed.unknownStock, ['carrot']);
  const unclear = await interpretRevision('tambah beberapa porsi', initialCart, async () => toolReply({ changes: [], unknownStock: [], clarification: 'Berapa porsi?' }));
  assert.equal(unclear.clarification, 'Berapa porsi?');
  const invalid = await interpretRevision('kurangi 26 rendang', initialCart, async () => toolReply({ changes: [{ menuId: 'nasi-rendang', operation: 'subtract', portions: 26 }], unknownStock: [], clarification: '' }));
  assert.match(invalid.clarification, /Pesanan saat ini 25 porsi/);

  const called = [];
  const app = createServer({ apiKey: 'mock-local-key', complete: async (payload) => {
    const name = payload.tools[0].function.name;
    called.push(name);
    if (name === 'tafsirkan_revisi') return mock(payload);
    return { choices: [{ message: { content: null, tool_calls: [{ type: 'function', id: `mock-${called.length}`, function: { name, arguments: '{}' } }] } }] };
  } });
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolve); });
  try {
    const request = (text) => fetch(`http://127.0.0.1:${app.address().port}/api/revision`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, cart: initialCart }) });
    assert.equal((await request('')).status, 400);
    const result = await request(example);
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).unknownStock, ['carrot']);

    context.AbortSignal = AbortSignal;
    context.fetch = (route, options) => fetch(`http://127.0.0.1:${app.address().port}${route}`, options);
    evaluate("activeModel = 'openai/gpt-oss-20b';");
    setInitialStock();
    node('stock-tea').validity = { valid: false, valueMissing: true };
    node('stock-tea').valueAsNumber = NaN;
    click('load-revision-example');
    await evaluate('inspectRevision()');
    assert.match(node('revision-message').textContent, /sudah dibaca agen/);
    node('answer-carrot').valueAsNumber = 0.25;
    submit('revision-stock-form');
    await evaluate('reviewRevision()');
    assert.equal(node('plan-status').textContent, 'Menunggu persetujuan');
    assert.match(node('agent-trace').textContent, /Baca pesan perubahan.*Hitung kekurangan/);
    assert.deepEqual(called.slice(-5), ['tafsirkan_revisi', 'ambil_pesanan', 'ambil_resep', 'ambil_stok', 'hitung_kebutuhan']);
  } finally {
    await new Promise((resolve) => app.close(resolve));
  }
}

(async () => {
  await testUi();
  await testServer();
  console.log('PASS: revisi 80→90, stok kosong berbeda dari nol, selisih belanja, buang draf, ubah stok, persetujuan, pembatalan semua menu, pemulihan, dan alur antarmuka sampai backend Groq tiruan.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
