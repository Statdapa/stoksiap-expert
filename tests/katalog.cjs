const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const landing = fs.readFileSync('dist/StokSiap-Beranda.html', 'utf8');
const catalog = fs.readFileSync('dist/StokSiap-Katalog.html', 'utf8');
assert.match(landing, /href="StokSiap-Katalog\.html\?mulai=kt-080#tujuan"[^>]*>Lihat agen bekerja/);
assert.match(fs.readFileSync('dist/StokSiap-Mulai.html', 'utf8'), /href="StokSiap-Katalog\.html\?revisi=kt-080#revisi"[^>]*>Periksa revisi/);
// Halaman tidak boleh terdengar seperti demo. Keterangan soal data hanya ada di halaman Tentang.
const spoken = (page) => page.replace(/<(script|style)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, (tag) => ` ${[...tag.matchAll(/(?:aria-label|placeholder|title|content)="([^"]*)"/g)].map(([, text]) => text).join(' ')} `);
for (const name of ['Beranda', 'Mulai', 'Cara-Kerja', 'FAQ', 'Katalog']) assert.doesNotMatch(spoken(fs.readFileSync(`dist/StokSiap-${name}.html`, 'utf8')), /\b(?:coba|demo|contoh|simulasi|prototipe|juri)\b/i, name);
assert.match(fs.readFileSync('dist/StokSiap-Tentang.html', 'utf8'), /data simulasi yang kami siapkan\. StokSiap belum terhubung ke pemasok sungguhan/);
assert.match(landing, /href="StokSiap-Katalog\.html#katalog"[^>]*>Buka katalog/);
assert.match(catalog, /href="StokSiap-Beranda\.html"/);
assert.equal([...catalog.matchAll(/data:image\/jpeg;base64,/g)].length, 9);
assert(!catalog.includes('@@PHOTOS@@') && !catalog.includes('@@SCRIPT@@'));
const nodes = new Map();
const storage = new Map();
let csvBlob;
let filename;
function node(id, collection = nodes) {
  if (!collection.has(id)) collection.set(id, {
    value: '', dataset: {}, listeners: {}, style: { setProperty() {} }, validity: { valid: true },
    reportValidity: () => true, querySelectorAll: () => [], querySelector: () => null,
    addEventListener(name, fn) { this.listeners[name] = fn; },
    focus() {}, scrollIntoView() {}, showModal() { this.open = true; }, close() { this.open = false; }
  });
  return collection.get(id);
}
const context = vm.createContext({
  document: { getElementById: node, body: { append() {} }, createElement: () => ({ click() { filename = this.download; }, remove() {} }) },
  localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  Blob, URL: { createObjectURL: (blob) => { csvBlob = blob; return 'blob:demo'; }, revokeObjectURL() {} }, setTimeout: (callback) => callback()
});
const catalogSource = catalog.match(/<script>([\s\S]+)<\/script>/)[1];
vm.runInContext(catalogSource, context);
const evaluate = (script) => vm.runInContext(script, context);
const click = (id) => node(id).listeners.click();
for (const [id, value] of Object.entries(evaluate('starterStock'))) node(`stock-${id}`).valueAsNumber = value / evaluate(`pantry.${id}.factor`);

function openSample(saved = new Map()) {
  const page = new Map();
  vm.runInNewContext(catalogSource, {
    document: { getElementById: (id) => node(id, page) },
    localStorage: { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value), removeItem: (key) => saved.delete(key) },
    location: { protocol: 'file:', search: '?revisi=kt-080' },
    URLSearchParams
  });
  return page;
}

function verifyLandingNavigation() {
  const makeElement = (data, textContent = '') => ({ dataset: data, textContent, attributes: {},
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return this.attributes[name]; },
    removeAttribute(name) { delete this.attributes[name]; },
    addEventListener(event, callback) { this[event] = callback; }
  });
  const saved = new Map();
  const pages = [
    ['home', 'Beranda', 'heroTitle', 'Order changed? An AI agent replans your shopping.'],
    ['start', 'Mulai', 'startTitle', 'Get started with StokSiap'],
    ['how', 'Cara-Kerja', 'navHow', 'How It Works'],
    ['faq', 'FAQ', 'faqTitle', 'Frequently asked questions'],
    ['about', 'Tentang', 'aboutTitle', 'About StokSiap']
  ];
  for (const [pageId, file, heading, expected] of pages) {
    const pageHtml = fs.readFileSync(`dist/StokSiap-${file}.html`, 'utf8');
    assert.equal([...pageHtml.matchAll(/<section\b/g)].length, 1);
    assert.match(pageHtml, new RegExp(`data-nav="${pageId}" aria-current="page"`));
    assert.match(pageHtml, new RegExp(`<h1[^>]+data-text="${heading}"`));
    const texts = [...pageHtml.matchAll(/data-text="([a-zA-Z]+)">([^<]+)</g)].map(([, key, content]) => makeElement({ text: key }, content));
    const labels = [...pageHtml.matchAll(/aria-label="([^"]+)" data-label="([a-zA-Z]+)"/g)].map(([, title, key]) => {
      const element = makeElement({ label: key });
      element.setAttribute('aria-label', title);
      return element;
    });
    const buttons = [...pageHtml.matchAll(/data-language="(id|en)"/g)].map(([, language]) => makeElement({ language }));
    const links = [...pageHtml.matchAll(/<a [^>]*href="([^"]+)" data-page-link/g)].map(([, href]) => {
      const element = makeElement({});
      element.setAttribute('href', href);
      return element;
    });
    const appLinks = [...pageHtml.matchAll(/<a [^>]*href="([^"]+)" data-app-link/g)].map(([, href]) => {
      const element = makeElement({});
      element.setAttribute('href', href);
      return element;
    });
    assert.equal([...pageHtml.matchAll(/href="StokSiap-Katalog\.html/g)].length, appLinks.length, 'Setiap tautan ke aplikasi membawa pilihan bahasa');
    const appPaths = appLinks.map((link) => link.getAttribute('href'));
    const pageDestinations = new Set(links.map((link) => link.getAttribute('href')));
    assert.deepEqual([...pageDestinations].sort(), pages.map(([, name]) => `StokSiap-${name}.html`).sort());
    const meta = { content: 'Deskripsi asli' };
    const selectors = { '[data-text]': texts, '[data-label]': labels, '[data-language]': buttons, '[data-page-link]': links, '[data-app-link]': appLinks };
    const page = { title: 'Judul asli', body: { dataset: { page: pageId } }, documentElement: {}, querySelector: () => meta, querySelectorAll: (key) => selectors[key] };
    const url = { href: `https://stok-siap.example/StokSiap-${file}.html?lang=en` };
    const history = { replaceState(_state, _title, address) { url.href = address.href; } };
    vm.runInNewContext(pageHtml.match(/<script>([\s\S]+)<\/script>/)[1], {
      document: page, location: url, history, URL,
      localStorage: { getItem: (key) => saved.get(key), setItem: (key, language) => saved.set(key, language) }
    });
    assert.equal(page.documentElement.lang, 'en');
    assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
    assert.equal(texts.find(({ dataset }) => dataset.text === heading).textContent, expected);
    assert(texts.every(({ textContent }) => typeof textContent === 'string' && textContent.length));
    assert(links.every((link) => link.getAttribute('href').endsWith('?lang=en')));
    appLinks.forEach((link, index) => {
      const target = new URL(link.getAttribute('href'), url.href);
      assert.equal(target.searchParams.get('lang'), 'en');
      target.searchParams.delete('lang');
      assert.equal(`${target.pathname.slice(1)}${target.search}${target.hash}`, appPaths[index]);
    });
    buttons[0].click();
    assert.equal(page.documentElement.lang, 'id');
    assert(new URL(url.href).searchParams.get('lang') === 'id');
    assert(links.every((link) => link.getAttribute('href').endsWith('?lang=id')));
    assert(appLinks.every((link) => new URL(link.getAttribute('href'), url.href).searchParams.get('lang') !== 'en'));
    buttons[1].click();
  }
  assert.equal(saved.get('stok-siap.home.language'), 'en');
}

(async () => {
  verifyLandingNavigation();
  const freshSample = openSample();
  assert.equal(freshSample.get('header-count').textContent, '80');
  assert.match(freshSample.get('revision-text').value, /Tambahkan 20 risoles/);
  assert.equal(freshSample.get('revision-case').hidden, false);
  assert.match(freshSample.get('stock-list').innerHTML, /id="stock-carrot"[^>]*value=""/);
  assert.equal(freshSample.get('hasil').hidden, true);
  assert.match(catalog, /id="revision-preview"[^>]* hidden>/);
  assert.equal(node('menu-count').textContent, '9 menu');
  assert.equal(evaluate("findMenus('Lauk', '').length"), 3);
  node('search').value = 'SANTAN';
  node('search').listeners.input();
  assert.equal(node('menu-count').textContent, '1 menu');
  assert.match(node('menu-grid').innerHTML, /Nasi Rendang/);
  evaluate("openRecipe('risoles')");
  assert.equal(node('recipe').open, true);
  assert.match(node('recipe-list').innerHTML, /Kulit risoles/);
  click('modal-add');
  assert.equal(node('header-count').textContent, '1');
  assert.equal(node('recipe').open, false);
  click('load-eighty');
  assert.equal(node('header-count').textContent, '80');
  click('calculate');
  assert.equal(node('plan-status').textContent, 'Menunggu persetujuan');
  assert.equal(node('download').hidden, true);
  assert.equal(evaluate("rows.find(({ id }) => id === 'rice').required"), 6000);
  assert.equal(evaluate("rows.find(({ id }) => id === 'rice').contributions.length"), 3);
  assert.equal(evaluate("rows.find(({ id }) => id === 'beef').shortage"), 750);
  assert.equal(evaluate("rows.find(({ id }) => id === 'coconut').shortage"), 250);
  click('load-fifty');
  assert.equal(node('hasil').hidden, true);
  click('calculate');
  assert.equal(node('plan-status').textContent, 'Stok cukup');
  assert.equal(node('approve').hidden, true);
  click('load-eighty');
  node('stock-rice').valueAsNumber = 4.5;
  click('calculate');
  assert.equal(evaluate("rows.find(({ id }) => id === 'rice').shortage"), 1500);
  node('buy-rice').valueAsNumber = 1.8;
  node('buy-beef').valueAsNumber = .75;
  node('buy-coconut').valueAsNumber = .25;
  click('approve');
  assert.equal(node('plan-status').textContent, 'Tersimpan');
  click('download');
  const contents = await csvBlob.text();
  assert.equal(filename, 'StokSiap-Daftar-Belanja.csv');
  assert.match(contents, /Beras,1.8,kg/);
  assert.match(contents, /Daging sapi,0.75,kg/);
  assert.match(contents, /Santan,0.25,L/);
  const realOrder = storage.get('stok-siap.katalog.v1');
  const separateSample = openSample(new Map([['stok-siap.katalog.v1', realOrder]]));
  assert.equal(separateSample.get('header-count').textContent, '80');
  assert.equal(separateSample.get('hasil').hidden, true);
  const reopenedSample = openSample(new Map([['stok-siap.katalog.v1.demo-revisi', realOrder]]));
  assert.equal(reopenedSample.get('plan-status').textContent, 'Tersimpan');
  assert.equal(reopenedSample.get('revision-text')?.value ?? '', '');
  evaluate('invalidateDraft(); restore();');
  assert.equal(node('plan-status').textContent, 'Tersimpan');
  assert.match(evaluate('makeCsv(rows)'), /Beras,1.8,kg/);
  console.log('PASS: lima tujuan navigasi dan ID/EN, demo revisi, sembilan foto, pencarian, kategori, resep, skenario 50/80, belanja tersimpan dan CSV.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
