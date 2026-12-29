const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const vm = require('node:vm');
const { createServer, createCompletion, checkGroq, planWithGroq, validateSnapshot, stockAccountConfig } = require('../dist/StokSiap-Server.cjs');

const source = fs.readFileSync('web/katalog.js', 'utf8').split('// Interface')[0];
const snapshot = JSON.parse(vm.runInNewContext(`${source}\nJSON.stringify({cart: scenarios[80], stock: starterStock})`));
const expected = ['ambil_pesanan', 'ambil_stok', 'ambil_resep', 'hitung_kebutuhan'];
const mockProvider = () => {
  const calls = [];
  const completion = async ({ model, messages, tools, tool_choice }) => {
    const name = expected[calls.length];
    assert.equal(model, 'openai/gpt-oss-20b');
    assert.equal(tool_choice, 'required');
    assert(tools.some((tool) => tool.function.name === name));
    if (calls.length) {
      const message = messages.at(-1);
      assert.equal(message.role, 'tool');
      assert.equal(message.tool_call_id, `mock-${calls.length}`);
      assert(Array.isArray(JSON.parse(message.content)));
    }
    calls.push(name);
    return { choices: [{ message: { content: null, tool_calls: [{ type: 'function', id: `mock-${calls.length}`, function: { name, arguments: '{}' } }] } }] };
  };
  return { calls, completion };
};

async function verifyRoutes() {
  assert.equal(stockAccountConfig({ STOKSIAP_SUPABASE_URL: 'https://stock-demo.supabase.co', STOKSIAP_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_invalid' }), null);
  assert.equal(stockAccountConfig({ STOKSIAP_SUPABASE_URL: 'https://other.example', STOKSIAP_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }), null);
  assert.deepEqual(stockAccountConfig({ STOKSIAP_SUPABASE_URL: 'https://stock-demo.supabase.co/', STOKSIAP_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' }), {
    url: 'https://stock-demo.supabase.co', key: 'sb_publishable_test'
  });
  const headers = { 'Content-Type': 'application/json' };
  for (const apiKey of ['', 'fake-local-test-key']) {
    const provider = mockProvider();
    const app = createServer({ apiKey, complete: provider.completion });
    await new Promise((resolve, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolve); });
    try {
      const address = `http://127.0.0.1:${app.address().port}`;
      assert.match(await (await fetch(address)).text(), /StokSiap-Katalog\.html/);
      for (const [file, section] of [['Mulai', 'mulai'], ['Cara-Kerja', 'alur'], ['FAQ', 'faq'], ['Tentang', 'tentang']]) {
        const page = await fetch(`${address}/StokSiap-${file}.html?lang=en`);
        assert.equal(page.status, 200);
        assert.match(await page.text(), new RegExp(`<section id="${section}"`));
      }
      assert.match(await (await fetch(address + '/StokSiap-Katalog.html')).text(), /agent-mode/);
      const androidManifest = await fetch(address + '/StokSiap.webmanifest');
      assert.match(androidManifest.headers.get('content-type'), /application\/manifest\+json/);
      const android = await androidManifest.json();
      assert.equal(android.display, 'standalone');
      assert.equal(android.start_url, './StokSiap-Katalog.html#tujuan');
      for (const icon of android.icons) {
        const asset = await fetch(`${address}/${icon.src}`);
        assert.equal(asset.status, 200);
        assert.equal(asset.headers.get('content-type'), 'image/png');
        const png = Buffer.from(await asset.arrayBuffer());
        assert.equal(icon.sizes, `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`);
      }
      const status = await (await fetch(address + '/api/status')).json();
      assert.equal(status.mode, apiKey ? 'groq' : 'simulasi');
      const request = (body) => fetch(address + '/api/plan', { method: 'POST', headers, body });
      if (apiKey) {
        assert.equal((await request('{}')).status, 400);
        const result = await request(JSON.stringify(snapshot));
        assert.equal(result.status, 200);
        const { rows, calls } = await result.json();
        assert.deepEqual(calls, expected);
        assert.equal(rows.find((row) => row.id === 'rice').buy, 2000);
        assert.equal(rows.find((row) => row.id === 'beef').buy, 750);
        const blocked = await fetch(address + '/api/plan', { method: 'POST', headers: { ...headers, Origin: 'https://example.org' }, body: JSON.stringify(snapshot) });
        assert.equal(blocked.status, 403);
      } else {
        assert.equal((await request(JSON.stringify(snapshot))).status, 503);
        assert.deepEqual(provider.calls, []);
      }
      assert.equal((await fetch(address + '/StokSiap-Server.cjs')).status, 404);
    } finally {
      await new Promise((resolve) => app.close(resolve));
    }
  }
}

async function verifyPublicRoutes() {
  const provider = mockProvider();
  const app = createServer({ apiKey: 'fake-local-test-key', complete: provider.completion, publicOrigin: 'https://stok-siap.example' });
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolve); });
  const request = (path, { host = 'stok-siap.example', origin, body } = {}) => new Promise((resolve, reject) => {
    const headers = { Host: host };
    if (origin) headers.Origin = origin;
    if (body) headers['Content-Type'] = 'application/json';
    const options = { host: '127.0.0.1', port: app.address().port, path, method: body ? 'POST' : 'GET', headers };
    const outgoing = http.request(options, (response) => {
      const data = [];
      response.on('data', (part) => data.push(part));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(data).toString('utf8') }));
      response.on('error', reject);
    });
    outgoing.on('error', reject);
    outgoing.end(body && JSON.stringify(body));
  });
  try {
    assert.equal((await request('/api/status', { host: 'wrong.example' })).status, 403);
    assert.match((await request('/')).body, /StokSiap-Katalog\.html/);
    assert.equal((await request('/api/plan', { origin: 'http://stok-siap.example', body: snapshot })).status, 403);
    const planned = await request('/api/plan', { origin: 'https://stok-siap.example', body: snapshot });
    assert.equal(planned.status, 200);
    assert.deepEqual(JSON.parse(planned.body).calls, expected);
  } finally {
    await new Promise((resolve) => app.close(resolve));
  }
}

(async () => {
  const provider = mockProvider();
  const inputs = validateSnapshot(snapshot);
  const result = await planWithGroq(inputs.cart, inputs.stock, provider.completion);
  assert.deepEqual(result.calls, expected);
  assert.equal(result.rows.find((row) => row.id === 'coconut').buy, 250);
  await assert.rejects(planWithGroq(inputs.cart, inputs.stock, async () => ({ choices: [{ message: { content: 'no tools' } }] })), { status: 502 });
  assert.throws(() => validateSnapshot({ ...snapshot, cart: { 'ayam-kuning': -1 } }), { status: 400 });
  const callApi = createCompletion('fake-local-test-key', async (url, options) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer fake-local-test-key');
    assert.equal(JSON.parse(options.body).model, 'openai/gpt-oss-20b');
    assert.equal(JSON.parse(options.body).reasoning_format, 'hidden');
    return { status: 429, ok: false };
  });
  await assert.rejects(callApi({ model: 'openai/gpt-oss-20b' }), { status: 429 });
  const liveFixture = mockProvider();
  const checked = await checkGroq(async (input) => {
    if (input.tools[0].function.name !== 'tafsirkan_revisi') return liveFixture.completion(input);
    const parsed = {
      changes: [{ menuId: 'risoles', operation: 'add', portions: 20 }, { menuId: 'nasi-rendang', operation: 'subtract', portions: 10 }],
      unknownStock: ['carrot'], clarification: ''
    };
    return { choices: [{ message: { tool_calls: [{ function: { name: 'tafsirkan_revisi', arguments: JSON.stringify(parsed) } }] } }] };
  });
  assert.deepEqual(checked.calls, expected);
  await verifyRoutes();
  await verifyPublicRoutes();
  console.log('PASS: alur cek Groq, empat panggilan alat, endpoint lokal dan HTTPS dengan Groq tiruan, serta penanganan input gagal.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
