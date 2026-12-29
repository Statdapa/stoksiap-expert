'use strict';

// Bahasa tampilan sudah dipilih skrip kecil di <head>. Server membacanya dari setiap permintaan.
const appLanguage = typeof document !== 'undefined' && document.documentElement?.lang === 'en' ? 'en' : 'id';
const isEnglish = () => appLanguage === 'en';
const say = (indonesian, english) => isEnglish() ? english : indonesian;

const pantry = {
  rice: { name: 'Beras', en: 'Rice', base: 'g', unit: 'kg', stock: 4000, factor: 1000 },
  chicken: { name: 'Ayam', en: 'Chicken', base: 'g', unit: 'kg', stock: 4500, factor: 1000 },
  beef: { name: 'Daging sapi', en: 'Beef', base: 'g', unit: 'kg', stock: 2000, factor: 1000 },
  beans: { name: 'Buncis', en: 'Green beans', base: 'g', unit: 'kg', stock: 3000, factor: 1000 },
  coconut: { name: 'Santan', en: 'Coconut milk', base: 'ml', unit: 'L', stock: 750, factor: 1000 },
  tempe: { name: 'Tempe', en: 'Tempeh', base: 'g', unit: 'kg', stock: 1500, factor: 1000 },
  oil: { name: 'Minyak', en: 'Cooking oil', base: 'ml', unit: 'L', stock: 1200, factor: 1000 },
  soy: { name: 'Kecap manis', en: 'Sweet soy sauce', base: 'ml', unit: 'L', stock: 450, factor: 1000 },
  egg: { name: 'Telur', en: 'Eggs', base: 'butir', unit: 'butir', stock: 45, factor: 1 },
  chili: { name: 'Sambal dasar', en: 'Chili paste', base: 'g', unit: 'kg', stock: 900, factor: 1000 },
  carrot: { name: 'Wortel', en: 'Carrots', base: 'g', unit: 'kg', stock: 1800, factor: 1000 },
  broccoli: { name: 'Brokoli', en: 'Broccoli', base: 'g', unit: 'kg', stock: 1100, factor: 1000 },
  potato: { name: 'Kentang', en: 'Potatoes', base: 'g', unit: 'kg', stock: 2600, factor: 1000 },
  wrap: { name: 'Kulit risoles', en: 'Roll wrappers', base: 'lembar', unit: 'lembar', stock: 40, factor: 1 },
  crumbs: { name: 'Tepung panir', en: 'Breadcrumbs', base: 'g', unit: 'kg', stock: 700, factor: 1000 },
  tea: { name: 'Teh seduh', en: 'Brewed tea', base: 'ml', unit: 'L', stock: 7000, factor: 1000 },
  lemon: { name: 'Sari lemon', en: 'Lemon juice', base: 'ml', unit: 'L', stock: 850, factor: 1000 },
  syrup: { name: 'Sirup gula', en: 'Sugar syrup', base: 'ml', unit: 'L', stock: 900, factor: 1000 }
};
const menus = [
  { id: 'ayam-kuning', name: 'Nasi Ayam Kuning', en: 'Turmeric Chicken Rice', category: 'Nasi kotak', description: 'Ayam bumbu kuning dan tumis buncis.', enDescription: 'Turmeric chicken with stir-fried green beans.', recipe: { rice: 75, chicken: 100, beans: 50, oil: 12 } },
  { id: 'nasi-rendang', name: 'Nasi Rendang', en: 'Beef Rendang Rice', category: 'Nasi kotak', description: 'Rendang daging sapi bersantan.', enDescription: 'Beef rendang cooked in coconut milk.', recipe: { rice: 75, beef: 110, coconut: 40, oil: 10 } },
  { id: 'nasi-tempe', name: 'Nasi Tempe Orek', en: 'Sweet Tempeh Rice', category: 'Nasi kotak', description: 'Tempe manis gurih dan buncis.', enDescription: 'Sweet and savory tempeh with green beans.', recipe: { rice: 75, tempe: 90, beans: 60, soy: 10, oil: 10 } },
  { id: 'ayam-kecap', name: 'Ayam Kecap', en: 'Sweet Soy Chicken', category: 'Lauk', description: 'Ayam berlapis kecap manis dan sambal.', enDescription: 'Chicken glazed with sweet soy sauce and chili.', recipe: { chicken: 125, soy: 15, chili: 10, oil: 12 } },
  { id: 'telur-balado', name: 'Telur Balado', en: 'Chili Eggs', category: 'Lauk', description: 'Telur rebus dengan sambal merah.', enDescription: 'Boiled eggs in red chili sauce.', recipe: { egg: 1, chili: 25, oil: 8 } },
  { id: 'capcay', name: 'Capcay Sayur', en: 'Stir-Fried Vegetables', category: 'Lauk', description: 'Wortel, brokoli, dan buncis renyah.', enDescription: 'Crisp carrots, broccoli, and green beans.', recipe: { carrot: 60, broccoli: 60, beans: 40, oil: 10 } },
  { id: 'risoles', name: 'Risoles Sayur', en: 'Vegetable Rolls', category: 'Kudapan', description: 'Risoles renyah isi wortel dan kentang.', enDescription: 'Crispy rolls filled with carrots and potatoes.', recipe: { wrap: 1, carrot: 20, potato: 25, crumbs: 12, oil: 8 } },
  { id: 'perkedel', name: 'Perkedel Kentang', en: 'Potato Fritters', category: 'Kudapan', description: 'Perkedel lembut dengan balutan telur.', enDescription: 'Soft potato fritters coated in egg.', recipe: { potato: 65, egg: .125, oil: 10 } },
  { id: 'es-teh', name: 'Es Teh Lemon', en: 'Iced Lemon Tea', category: 'Minuman', description: 'Teh seduh dingin dengan sari lemon.', enDescription: 'Chilled brewed tea with lemon juice.', recipe: { tea: 200, lemon: 20, syrup: 15 } }
].map((menu, photo) => ({ ...menu, photo }));

// Penulisan nama, angka, uang, dan jam menurut bahasa yang aktif.
const itemName = (item) => say(item.name, item.en);
const itemInText = (item) => itemName(item).toLowerCase();
const menuName = (menu) => say(menu.name, menu.en);
const unitName = (unit) => say(unit, { butir: 'pcs', lembar: 'sheets' }[unit] ?? unit);
const numberFormats = {
  id: new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }),
  en: new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })
};
const rupiahFormat = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const number = { format: (value) => say(numberFormats.id, numberFormats.en).format(value) };
const rupiah = { format: (value) => say(rupiahFormat.format(value), `Rp${number.format(value)}`) };
const countOf = (count, one, many = `${one}s`) => `${number.format(count)} ${count === 1 ? one : many}`;
const sizeText = (amount, item) => `${number.format(amount / item.factor)} ${unitName(item.unit)}`;
// "wortel 0,15 kg" menjadi "0.15 kg of carrots"; telur dan kulit risoles cukup dihitung jumlahnya.
const amountOf = (amount, item) => say(`${itemInText(item)} ${sizeText(amount, item)}`,
  item.factor === 1 ? `${number.format(amount)} ${itemInText(item)}` : `${sizeText(amount, item)} of ${itemInText(item)}`);
const listText = (items) => new Intl.ListFormat(say('id', 'en')).format(items);

function clockTime(time) {
  const [hour, minute] = time.split(':');
  return say(`${hour}.${minute} WIB`, `${Number(hour) % 12 || 12}:${minute} ${Number(hour) < 12 ? 'a.m.' : 'p.m.'} WIB`);
}

const categories = ['Semua', 'Nasi kotak', 'Lauk', 'Kudapan', 'Minuman'];
const categoryName = (label) => say(label, { Semua: 'All', 'Nasi kotak': 'Rice boxes', Lauk: 'Main dishes', Kudapan: 'Snacks', Minuman: 'Drinks' }[label]);
const scenarios = { 50: { 'ayam-kuning': 30, 'nasi-rendang': 12, 'nasi-tempe': 8 }, 80: { 'ayam-kuning': 40, 'nasi-rendang': 25, 'nasi-tempe': 15 } };
const starterStock = Object.fromEntries(Object.entries(pantry).map(([id, item]) => [id, item.stock]));

function findMenus(category, query) {
  const search = query.toLocaleLowerCase('id-ID').trim();
  // Nama Indonesia tetap bisa dicari saat tampilan berbahasa Inggris.
  const words = (menu) => [menu.name, menu.description, ...Object.keys(menu.recipe).map((id) => pantry[id].name),
    ...(isEnglish() ? [menu.en, menu.enDescription, ...Object.keys(menu.recipe).map((id) => pantry[id].en)] : [])].join(' ');
  return menus.filter((menu) => (category === 'Semua' || menu.category === category) && words(menu).toLocaleLowerCase('id-ID').includes(search));
}

function planIngredients(cart, stock) {
  const needs = new Map();
  for (const menu of menus) {
    const portions = cart[menu.id] || 0;
    if (!portions) continue;
    for (const [id, perPortion] of Object.entries(menu.recipe)) {
      const contribution = { menu: menuName(menu), portions, amount: portions * perPortion };
      const contributions = needs.get(id) ?? [];
      contributions.push(contribution);
      needs.set(id, contributions);
    }
  }
  return [...needs].map(([id, contributions]) => {
    const exact = contributions.reduce((total, item) => total + item.amount, 0);
    const required = pantry[id].factor === 1 ? Math.ceil(exact) : exact;
    const available = stock[id] ?? null;
    const shortage = available === null ? null : Math.max(0, required - available);
    return { id, ...pantry[id], contributions, required, available, shortage, buy: shortage };
  }).sort((a, b) => Number(Boolean(b.shortage)) - Number(Boolean(a.shortage)) || a.name.localeCompare(b.name, 'id'));
}

function quantity(amount, ingredient) {
  return sizeText(amount, ingredient);
}

function makeCsv(rows) {
  return [say('Bahan,Jumlah,Satuan', 'Ingredient,Quantity,Unit'),
    ...rows.filter((row) => row.buy > 0).map((row) => `${itemName(row)},${row.buy / row.factor},${unitName(row.unit)}`)].join('\r\n');
}

// Revision data and calculations shared with the server.
const revisionExample = say('Tambahkan 20 risoles, kurangi 10 nasi rendang. Stok wortel belum dicek.',
  'Add 20 vegetable rolls, remove 10 beef rendang rice boxes. Carrot stock has not been checked.');
const menuAliases = {
  risoles: 'risoles', rendang: 'nasi-rendang', 'nasi tempe': 'nasi-tempe',
  'nasi ayam': 'ayam-kuning', 'ayam kuning': 'ayam-kuning', capcay: 'capcay', perkedel: 'perkedel', 'es teh': 'es-teh'
};

function reviseCart(cart, spec) {
  if (!Array.isArray(spec?.changes) || !Array.isArray(spec.unknownStock) || !spec.changes.length) {
    throw new Error(say('Sebutkan menu dan perubahan jumlah porsinya.', 'Name the dish and how its portions change.'));
  }
  const nextCart = { ...cart };
  const seen = new Set();
  const changes = spec.changes.map(({ menuId, operation, portions }) => {
    const menu = menus.find(({ id }) => id === menuId);
    if (!menu || seen.has(menuId) || !['add', 'subtract', 'set'].includes(operation) || !Number.isInteger(portions) || portions < 0 || portions > 2000 || (operation !== 'set' && portions === 0)) {
      throw new Error(say('Periksa perubahan pesanan. Sebutkan satu jumlah yang jelas untuk setiap menu.', 'Check the order change. Give one clear number for each dish.'));
    }
    seen.add(menuId);
    const before = cart[menuId] || 0;
    const after = operation === 'set' ? portions : before + (operation === 'add' ? portions : -portions);
    if (after < 0) throw new Error(say(`Tidak bisa mengurangi ${portions} porsi ${menu.name}. Pesanan saat ini ${before} porsi.`,
      `Cannot remove ${countOf(portions, 'portion')} of ${menu.en}. The order has ${countOf(before, 'portion')} now.`));
    if (after > 2000) throw new Error(say(`Maksimal 2.000 porsi untuk ${menu.name}.`, `The maximum is 2,000 portions of ${menu.en}.`));
    if (after) nextCart[menuId] = after;
    else delete nextCart[menuId];
    return { menuId, name: menuName(menu), before, after };
  }).filter(({ before, after }) => before !== after);
  if (!changes.length) throw new Error(say('Jumlah porsi sama dengan pesanan saat ini.', 'The portions are the same as in the current order.'));
  if (spec.unknownStock.some((id) => !Object.hasOwn(pantry, id))) throw new Error(say('Ada nama bahan yang belum dikenali.', 'One of the ingredient names is not recognized.'));
  const relevant = new Set(menus.filter(({ id }) => cart[id] || nextCart[id]).flatMap(({ recipe }) => Object.keys(recipe)));
  return { beforeCart: { ...cart }, nextCart, changes, unknownStock: [...new Set(spec.unknownStock)].filter((id) => relevant.has(id)) };
}

function parseOfflineRevision(text, allowMissingPortions = false) {
  const changes = [];
  const unknownStock = [];
  const clauses = text.toLocaleLowerCase('id-ID').split(/[,.;!\n]+|\s+dan\s+(?=(?:tambah|kurang|ubah|batal|stok))/u).map((value) => value.trim()).filter(Boolean);
  function resolveMenu(name) {
    return menus.find(({ name: label }) => label.toLocaleLowerCase('id-ID') === name)?.id || (Object.hasOwn(menuAliases, name) && menuAliases[name]);
  }
  for (const clause of clauses) {
    const relative = /^(tambah(?:kan)?|kurangi|kurangkan)\s+(\d+)\s+(?:porsi\s+)?(.+)$/u.exec(clause);
    const fixed = /^ubah\s+(.+?)\s+(?:jadi|menjadi)\s+(\d+)(?:\s+porsi)?$/u.exec(clause);
    const cancel = /^batal(?:kan)?\s+(.+)$/u.exec(clause);
    const incomplete = allowMissingPortions && !relative && /^(tambah(?:kan)?|kurangi|kurangkan)\s+(.+)$/u.exec(clause);
    const unknown = /^stok\s+(.+?)\s+belum\s+(?:dicek|dihitung|diketahui|pasti|diisi)$/u.exec(clause);
    if (relative || fixed || cancel || incomplete) {
      const menu = resolveMenu(relative ? relative[3] : fixed ? fixed[1] : cancel ? cancel[1] : incomplete[2]);
      if (!menu) throw new Error(say('Gunakan nama menu yang tersedia di katalog.', 'Use a dish name from the catalog.'));
      const verb = relative?.[1] || (incomplete ? incomplete[1] : null);
      const operation = verb ? (verb.startsWith('tambah') ? 'add' : 'subtract') : 'set';
      const portions = incomplete ? null : Number(relative ? relative[2] : fixed ? fixed[2] : 0);
      changes.push({ menuId: menu, operation, portions });
    } else if (unknown) {
      const item = Object.keys(pantry).find((id) => pantry[id].name.toLocaleLowerCase('id-ID') === unknown[1]);
      if (!item) throw new Error(say('Gunakan nama bahan yang tersedia di bagian stok.', 'Use an ingredient name from the stock list.'));
      unknownStock.push(item);
    } else {
      throw new Error(say('Mode lokal menerima instruksi seperti “Tambah 20 Risoles Sayur; kurangi 10 Nasi Rendang; stok Wortel belum dicek”.',
        'Local mode accepts instructions such as “Add 20 Vegetable Rolls; remove 10 Beef Rendang Rice; carrot stock not checked”.'));
    }
  }
  return { changes, unknownStock };
}

const stockExample = (item) => item.factor === 1 ? `10 ${unitName(item.base)}` : `1 ${item.unit} ${say('atau', 'or')} 100 ${item.base}`;

// Pertanyaan agen untuk data yang belum lengkap. Tampilan memakainya lagi saat bahasa diganti.
function questionFor(awaiting, cart) {
  if (awaiting?.kind === 'stock') {
    const name = itemInText(pantry[awaiting.ingredient]);
    return say(`Berapa stok ${name} yang tersedia?`, `What is the current stock of ${name}?`);
  }
  if (awaiting?.kind === 'budget') return say('Berapa anggaran maksimal untuk belanja bahan?', 'What is the maximum budget for ingredients?');
  if (awaiting?.kind === 'deadline') return say('Pukul berapa bahan harus sudah tiba?', 'By what time must the ingredients arrive?');
  if (awaiting?.kind !== 'portions') return '';
  const menu = menus.find(({ id }) => id === awaiting.menuId);
  const current = cart[menu.id] || 0;
  return awaiting.operation === 'subtract' ? say(`Mau kurangi berapa porsi ${menu.name}? Saat ini ada ${current} porsi.`, `How many portions of ${menu.en} do you want to remove? The order has ${countOf(current, 'portion')} now.`)
    : say(`Mau tambah berapa porsi ${menu.name}?`, `How many portions of ${menu.en} do you want to add?`);
}

function normalizeGoalMessage(value) {
  return value.trim().replace(/^(?:(?:kamu|you)\s*:\s*)+/i, '').trim();
}

function compareRevision(workflow) {
  const stock = { ...workflow.baseStock };
  for (const id of workflow.unknownStock) stock[id] = workflow.answers[id] ?? null;
  const before = new Map(planIngredients(workflow.beforeCart, stock).map((row) => [row.id, row]));
  const rows = planIngredients(workflow.nextCart, stock);
  const after = new Map(rows.map((row) => [row.id, row]));
  const differences = [...new Set([...before.keys(), ...after.keys()])].flatMap((id) => {
    const prior = before.get(id);
    const next = after.get(id);
    const beforeNeed = prior?.required || 0;
    const afterNeed = next?.required || 0;
    if (beforeNeed === afterNeed && stock[id] !== null) return [];
    return [{ id, ...pantry[id], beforeNeed, afterNeed, beforeBuy: prior ? prior.buy : 0, afterBuy: next ? next.buy : 0 }];
  });
  return {
    stock, rows, differences,
    beforePurchaseCount: [...before.values()].filter((row) => row.buy > 0).length,
    afterPurchaseCount: rows.filter((row) => row.buy > 0).length,
    missing: workflow.unknownStock.filter((id) => stock[id] === null)
  };
}

// Interface
const carriedOver = prepareLanguage();
const get = (id) => document.getElementById(id);
const isRevisionDemo = typeof location !== 'undefined' && (new URLSearchParams(location.search).get('revisi') === 'kt-080' || new URLSearchParams(location.search).get('contoh') === 'revisi');
const revisionCustomerMessage = say('Tambahkan 20 risoles, kurangi 10 nasi rendang.', 'Add 20 vegetable rolls, remove 10 beef rendang rice boxes.');
const storageKey = 'stok-siap.katalog.v1';
const stockStorageKey = isRevisionDemo ? 'stok-siap.stok.v1.demo-revisi' : 'stok-siap.stok.v1';
let guestStock = storedStock(stockStorageKey);
let legacyStock = {};
let stockAccount = null;
let cart = {};
let category = 'Semua';
let rows = null;
let approved = false;
let recipeMenu = null;
let activeModel = null;
let agentRun = null;
let busy = false;
let revision = 0;
let revisionWorkflow = null;
let reviewingRevision = false;
let revisionSaved = false;
let impactView = 'buy';
let evidenceId = null;
const hasServer = typeof location !== 'undefined' && /^https?:$/.test(location.protocol);
let checkingAgent = hasServer;
const actionLabels = {
  tafsirkan_revisi: say('Baca pesan perubahan', 'Read the change message'), ambil_pesanan: say('Baca pesanan', 'Read the order'),
  ambil_resep: say('Baca resep', 'Read the recipes'), ambil_stok: say('Cek stok', 'Check stock'), hitung_kebutuhan: say('Hitung kekurangan', 'Calculate shortages')
};

function renderCategories() {
  get('categories').innerHTML = categories.map((label) => `<button class="pill" type="button" data-category="${label}" aria-pressed="${label === category}">${categoryName(label)}</button>`).join('');
}

function renderMenus() {
  const matches = findMenus(category, get('search').value);
  get('menu-count').textContent = say(`${matches.length} menu`, countOf(matches.length, 'dish', 'dishes'));
  get('no-menus').hidden = Boolean(matches.length);
  get('menu-grid').innerHTML = matches.map((menu) => `<li class="dish">
    <div class="dish-photo" style="--photo:var(--photo-${menu.photo})" aria-hidden="true"></div>
    <div class="dish-body">
      <h3>${menuName(menu)}</h3>
      <p>${say(menu.description, menu.enDescription)}</p>
      <div class="dish-bottom"><button type="button" class="recipe-link" aria-label="${say('Lihat resep', 'View recipe')} ${menuName(menu)}" data-recipe="${menu.id}">${say('Lihat resep', 'View recipe')}</button>
      <button type="button" class="button outline add" aria-label="${say('Tambah', 'Add')} ${menuName(menu)}" data-add="${menu.id}">+ ${say('Tambah', 'Add')}</button></div>
      <span class="selected-count" data-count="${menu.id}" hidden></span>
    </div>
  </li>`).join('');
  updateMenuCounts();
}

function updateMenuCounts() {
  for (const badge of get('menu-grid').querySelectorAll('[data-count]')) {
    const portions = cart[badge.dataset.count] || 0;
    badge.textContent = `${number.format(portions)} ${say('di pesanan', 'in order')}`;
    badge.hidden = !portions;
  }
}

function updateTotals() {
  const selected = Object.values(cart);
  const count = selected.reduce((total, value) => total + value, 0);
  get('header-count').textContent = number.format(count);
  get('order-summary').textContent = count ? say(`${selected.length} menu · ${number.format(count)} porsi`, `${countOf(selected.length, 'dish', 'dishes')} · ${countOf(count, 'portion')}`)
    : say('Tambahkan menu untuk mulai.', 'Add a dish to get started.');
  get('calculate').disabled = !count || busy || checkingAgent;
  get('clear-basket').hidden = !count;
  get('inspect-revision').disabled = busy || checkingAgent;
  get('review-revision').disabled = busy || !revisionWorkflow?.comparison || Boolean(revisionWorkflow.comparison.missing.length);
  renderRevisionProgress();
  updateMenuCounts();
}

function renderRevisionProgress() {
  const steps = say(['Pesan revisi', 'Konfirmasi stok', 'Tinjau dampak', 'Persetujuan'], ['Revision message', 'Confirm stock', 'Review impact', 'Approval']);
  const current = revisionSaved ? steps.length : reviewingRevision ? 3 : !revisionWorkflow?.comparison ? 0 : revisionWorkflow.comparison.missing.length ? 1 : 2;
  get('revision-steps').innerHTML = steps.map((label, index) => {
    const complete = index < current;
    const status = complete ? say(', selesai', ', done') : index > current ? say(', berikutnya', ', next') : '';
    return `<li data-complete="${complete}"${current === index ? ' aria-current="step"' : ''}><span aria-hidden="true">${complete ? '✓' : index + 1}</span><b>${label}</b>${status ? `<small class="sr-only">${status}</small>` : ''}</li>`;
  }).join('');
  get('revision-empty').hidden = revisionSaved || Boolean(revisionWorkflow);
  get('revision-receipt').hidden = !revisionSaved;
  if (isRevisionDemo) {
    const portions = Object.values(cart).reduce((sum, value) => sum + value, 0);
    get('revision-case-portions').textContent = say(`${number.format(portions)} porsi aktif`, countOf(portions, 'active portion'));
  }
  if (revisionSaved) {
    const needed = rows.filter((row) => row.buy > 0).length;
    const portions = Object.values(cart).reduce((sum, value) => sum + value, 0);
    get('receipt-summary').textContent = say(`${number.format(portions)} porsi aktif · ${number.format(needed)} bahan di daftar belanja.`,
      `${countOf(portions, 'active portion')} · ${countOf(needed, 'ingredient')} on the shopping list.`);
  }
}

function renderBasket() {
  get('basket').innerHTML = menus.filter((menu) => cart[menu.id]).map((menu) => `<li>
    <span>${menuName(menu)}</span><div class="qty">
      <button type="button" data-delta="-1" data-id="${menu.id}" aria-label="${say('Kurangi', 'Remove one')} ${menuName(menu)}">−</button>
      <input type="number" min="0" max="2000" step="1" id="qty-${menu.id}" data-quantity="${menu.id}" aria-label="${say('Porsi', 'Portions of')} ${menuName(menu)}" value="${cart[menu.id]}" required>
      <button type="button" data-delta="1" data-id="${menu.id}" aria-label="${say('Tambah porsi', 'Add one')} ${menuName(menu)}">+</button>
    </div></li>`).join('');
  updateTotals();
}

function showMessage(message = '') {
  get('draft-message').textContent = message;
  get('draft-message').hidden = !message;
}

function invalidateDraft() {
  revision++;
  revisionSaved = false;
  if (rows) showMessage(say('Pesanan atau stok berubah. Susun ulang daftar belanja.', 'The order or stock changed. Build the shopping list again.'));
  if (revisionWorkflow) closeRevision(say('Pesanan atau stok berubah. Periksa ulang pesan revisi.', 'The order or stock changed. Check the revision message again.'));
  rows = null;
  agentRun = null;
  approved = false;
  get('hasil').hidden = true;
  updateTotals();
}

function setPortions(id, portions, redraw = false) {
  const included = Boolean(cart[id]);
  if (portions === (cart[id] || 0)) return;
  if (portions) cart[id] = portions;
  else delete cart[id];
  invalidateDraft();
  if (redraw || !included || !portions) renderBasket();
  else updateTotals();
}

function addPortion(id) {
  const portions = Math.min(2000, (cart[id] || 0) + 1);
  setPortions(id, portions, true);
  const name = menuName(menus.find((menu) => menu.id === id));
  showMessage(say(`${name} ditambahkan. ${number.format(portions)} porsi di pesanan.`, `${name} added. ${countOf(portions, 'portion')} in the order.`));
}

function setOrder(example) {
  cart = { ...example };
  invalidateDraft();
  renderBasket();
  showMessage(Object.keys(example).length ? say('Pesanan dibuka. Kamu bisa mengubah porsinya.', 'Order opened. You can change the portions.')
    : say('Pesanan dikosongkan.', 'Order cleared.'));
  get('pesanan').focus({ preventScroll: true });
  get('pesanan').scrollIntoView({ block: 'nearest' });
}

function renderStock(values) {
  get('stock-list').innerHTML = Object.entries(pantry).map(([id, item]) => `<li>
    <label for="stock-${id}">${itemName(item)}</label>
    <input type="number" min="0" max="5000" step="${1 / item.factor}" id="stock-${id}" aria-label="${say('Stok', 'Stock:')} ${itemName(item)} (${unitName(item.unit)})" required value="${values[id] === null ? '' : values[id] / item.factor}">
    <span aria-hidden="true">${unitName(item.unit)}</span></li>`).join('');
}

function validStockValues(source) {
  return Object.fromEntries(Object.entries(pantry).flatMap(([id, item]) => {
    if (!source || !Object.hasOwn(source, id)) return [];
    const value = source[id];
    return value === null || (Number.isInteger(value) && value >= 0 && value <= 5000 * item.factor) ? [[id, value]] : [];
  }));
}

function storedStock(key) {
  try { return validStockValues(JSON.parse(localStorage.getItem(key))); }
  catch { return {}; }
}

function saveStockToDevice(key, values) {
  try { localStorage.setItem(key, JSON.stringify(values)); return true; }
  catch { return false; }
}

function currentStock() {
  return stockAccount ? { ...starterStock, ...stockAccount.values } : { ...starterStock, ...legacyStock, ...guestStock };
}

function changedDeviceStock() {
  const previous = Object.fromEntries(Object.entries(legacyStock).filter(([id, quantity]) => quantity !== starterStock[id]));
  return { ...previous, ...guestStock };
}

function stockOwnerKey(key) {
  if (isRevisionDemo) return `${key}.demo-revisi`;
  return stockAccount ? `${key}.${stockAccount.id}` : key;
}

function stockMessage(text) {
  get('stock-save-status').textContent = text;
}

function rememberStock(changes) {
  const values = validStockValues(changes);
  if (!Object.keys(values).length) return;
  if (stockAccount) {
    Object.assign(stockAccount.values, values);
    stockAccount.save(values);
    return;
  }
  Object.assign(guestStock, storedStock(stockStorageKey), values);
  const saved = saveStockToDevice(stockStorageKey, guestStock);
  stockMessage(saved ? say('Stok terakhir tersimpan di browser ini.', 'Latest stock saved in this browser.')
    : say('Stok tersedia selama halaman ini terbuka.', 'Stock is kept while this page is open.'));
}

function readStock(allowUnknown = false) {
  const result = {};
  for (const [id, item] of Object.entries(pantry)) {
    const input = get(`stock-${id}`);
    if (!input.validity.valid) {
      if (allowUnknown && input.validity.valueMissing && !input.validity.badInput) {
        result[id] = null;
        continue;
      }
      get('stock').open = true;
      if (typeof window !== 'undefined') window.stoksiapWorkspace?.show('stock');
      input.reportValidity();
      return null;
    }
    result[id] = Math.round(input.valueAsNumber * item.factor);
  }
  return result;
}

function openRecipe(id) {
  recipeMenu = menus.find((menu) => menu.id === id);
  get('recipe-title').textContent = menuName(recipeMenu);
  get('recipe-photo').style.setProperty('--photo', `var(--photo-${recipeMenu.photo})`);
  get('recipe-list').innerHTML = Object.entries(recipeMenu.recipe).map(([ingredient, amount]) => `<li><span>${itemName(pantry[ingredient])}</span><strong>${number.format(amount)} ${unitName(pantry[ingredient].base)}</strong></li>`).join('');
  get('recipe').showModal();
}

function renderPlan(savedLocally = true) {
  const shortages = rows.filter((row) => row.shortage > 0);
  const chosen = rows.filter((row) => row.buy > 0);
  get('hasil').hidden = false;
  get('hasil').dataset.state = approved || !shortages.length ? 'ready' : 'review';
  get('plan-status').textContent = approved ? (savedLocally ? say('Tersimpan', 'Saved') : say('Disetujui', 'Approved'))
    : reviewingRevision || shortages.length ? say('Menunggu persetujuan', 'Waiting for approval') : say('Stok cukup', 'Enough stock');
  get('plan-summary').textContent = approved
    ? (chosen.length ? say(`${chosen.length} bahan masuk daftar belanja.${savedLocally ? '' : ' Unduh CSV untuk menyimpan daftar ini.'}`,
      `${countOf(chosen.length, 'ingredient')} on the shopping list.${savedLocally ? '' : ' Download the CSV to keep this list.'}`)
      : say('Revisi disetujui. Tidak ada bahan yang perlu dibeli.', 'Revision approved. Nothing needs to be bought.'))
    : shortages.length ? say(`${shortages.length} bahan perlu dibeli. Tinjau jumlahnya sebelum menyimpan.`, `${countOf(shortages.length, 'ingredient')} to buy. Review the amounts before saving.`)
      : say('Tidak ada bahan tambahan yang perlu dibeli.', 'No extra ingredients need to be bought.');
  if (isRevisionDemo && approved && revisionSaved) {
    const portions = Object.values(cart).reduce((sum, value) => sum + value, 0);
    get('plan-summary').prepend(say(`${number.format(portions)} porsi aktif. `, `${countOf(portions, 'active portion')}. `));
  }
  get('plan-table').hidden = !rows.length;
  get('plan-rows').innerHTML = rows.map((row) => `<tr class="${row.shortage ? 'needs' : ''}"><td>${itemName(row)}</td>
    <td>${quantity(row.required, row)}</td><td>${quantity(row.available, row)}</td>
    <td>${!row.shortage ? say('Cukup', 'Enough') : approved ? quantity(row.buy, row) : `<div class="buy-control"><input id="buy-${row.id}" aria-label="${say('Jumlah beli', 'Amount to buy:')} ${itemName(row)} (${unitName(row.unit)})" type="number" min="0" max="5000" step="${1 / row.factor}" required value="${row.buy / row.factor}"><span aria-hidden="true">${unitName(row.unit)}</span></div>`}</td></tr>`).join('');
  get('agent-trace').textContent = agentRun
    ? `${say('Agen AI', 'AI agent')}: ${agentRun.calls.map((name) => actionLabels[name]).join(' → ')}.`
    : say('Dihitung langsung di browser.', 'Calculated directly in the browser.');
  get('trace').innerHTML = rows.map((row) => `<li><b>${itemName(row)}:</b> ${row.contributions.map((item) => `${item.menu} (${say(`${item.portions} porsi`, countOf(item.portions, 'portion'))}, ${number.format(item.amount)} ${unitName(row.base)})`).join(' + ')}. ${say('Kebutuhan', 'Needed:')} ${quantity(row.required, row)}.</li>`).join('');
  get('approve').textContent = reviewingRevision ? say('Setujui revisi dan simpan', 'Approve revision and save') : say('Setujui dan simpan', 'Approve and save');
  get('approve').hidden = approved || (!reviewingRevision && !shortages.length);
  get('download').hidden = !approved || !chosen.length;
  get('plan-to-purchase').hidden = !approved || !chosen.length;
  get('plan-error').hidden = true;
}

function setAgentLabel(label) {
  get('agent-mode').textContent = label;
  get('revision-mode').textContent = isRevisionDemo ? say('Pesanan KT-080', 'Order KT-080') : label;
}

async function checkAgent() {
  if (!hasServer) return;
  try {
    const response = await fetch('/api/status', { signal: AbortSignal.timeout(4000) });
    const status = await response.json();
    if (response.ok && status.mode === 'groq') {
      activeModel = status.model;
      setAgentLabel(say('AI siap', 'AI ready'));
    }
    return response.ok ? status : null;
  } catch { /* Keep the local calculation available without a backend. */ }
  finally {
    checkingAgent = false;
    updateTotals();
  }
}

// Bahasa ikut di alamat supaya kesalahan yang terjadi sebelum pesan dibaca pun memakai bahasa yang sama.
const agentRoute = (route) => isEnglish() ? `${route}?lang=en` : route;

async function requestAgent(route, data) {
  const response = await fetch(agentRoute(route), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(55000)
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || say('Agen gagal memeriksa pesanan.', 'The agent could not check the order.'));
  setAgentLabel(say('AI aktif', 'AI on'));
  return result;
}

function agentError(error) {
  return error instanceof TypeError || error.name === 'TimeoutError' ? say('Koneksi ke server terputus. Coba lagi.', 'Lost connection to the server. Try again.') : error.message;
}

async function calculate() {
  if (busy || checkingAgent || !Object.keys(cart).length) return;
  const stock = readStock();
  if (!stock) return;
  revisionSaved = false;
  if (revisionWorkflow) closeRevision(say('Draf revisi dibuang. Daftar ini memakai pesanan saat ini.', 'Revision draft discarded. This list uses the current order.'));
  if (activeModel) {
    const version = revision;
    busy = true;
    rows = null;
    agentRun = null;
    get('hasil').hidden = true;
    updateTotals();
    showMessage(say('Agen sedang memeriksa pesanan, resep, dan stok…', 'The agent is checking the order, recipes, and stock…'));
    try {
      const result = await requestAgent('/api/plan', { cart, stock });
      if (version !== revision) {
        showMessage(say('Data berubah saat agen bekerja. Susun ulang daftar belanja.', 'The data changed while the agent was working. Build the shopping list again.'));
        return;
      }
      rows = result.rows;
      agentRun = { model: result.model, calls: result.calls };
    } catch (error) {
      showMessage(agentError(error));
      return;
    } finally {
      busy = false;
      updateTotals();
    }
  } else {
    rows = planIngredients(cart, stock);
    agentRun = null;
  }
  approved = false;
  showMessage();
  renderPlan();
  updateTotals();
  if (typeof window !== 'undefined') window.stoksiapWorkspace?.show('hasil');
  get('hasil').focus({ preventScroll: true });
  get('hasil').scrollIntoView({ block: 'start' });
}

function revisionMessage(message = '') {
  get('revision-message').textContent = message;
  get('revision-message').hidden = !message;
}

function clearRevisionPlan() {
  if (!reviewingRevision) return;
  reviewingRevision = false;
  rows = null;
  agentRun = null;
  get('hasil').hidden = true;
}

function closeRevision(message = '') {
  clearRevisionPlan();
  revisionWorkflow = null;
  impactView = 'buy';
  evidenceId = null;
  get('revision-empty').hidden = false;
  get('revision-preview').hidden = true;
  revisionMessage(message);
  updateTotals();
}

function impactEvidence(comparison) {
  const detail = get('impact-evidence');
  const item = comparison.differences.find(({ id }) => id === evidenceId);
  detail.hidden = !item;
  if (!item) return;
  const available = comparison.stock[item.id];
  const requirement = say(`Kebutuhan ${itemInText(item)} berubah dari ${quantity(item.beforeNeed, item)} ke ${quantity(item.afterNeed, item)}.`,
    `The recipes go from ${quantity(item.beforeNeed, item)} to ${quantity(item.afterNeed, item)} of ${itemInText(item)}.`);
  if (available === null) {
    detail.textContent = `${requirement} ${say('Masukkan stok untuk menghitung jumlah beli.', 'Enter the stock to calculate the amount to buy.')}`;
    return;
  }
  detail.textContent = `${requirement} ${say(`Dengan stok ${quantity(available, item)}, saran beli berubah dari ${quantity(item.beforeBuy, item)} ke ${quantity(item.afterBuy, item)}.`,
    `With ${quantity(available, item)} in stock, the amount to buy goes from ${quantity(item.beforeBuy, item)} to ${quantity(item.afterBuy, item)}.`)}`;
}

function renderImpact(comparison, provisional = false) {
  const { differences, missing, beforePurchaseCount, afterPurchaseCount } = comparison;
  const comparingNeed = impactView === 'need';
  const items = differences.filter((item) => comparingNeed
    ? item.beforeNeed !== item.afterNeed
    : item.beforeBuy !== item.afterBuy || item.beforeBuy === null);
  const waiting = say('Menunggu stok', 'Waiting for stock');
  get('impact-count').textContent = missing.length ? waiting
    : say(`${number.format(beforePurchaseCount)} → ${number.format(afterPurchaseCount)} bahan`, `${number.format(beforePurchaseCount)} → ${countOf(afterPurchaseCount, 'ingredient')}`);
  get('revision-diff-note').textContent = missing.length ? say('Bahan dengan stok yang tersedia sudah dihitung.', 'Ingredients with known stock are already calculated.')
    : provisional ? say('Pratinjau dari angka yang baru dimasukkan. Konfirmasi stok untuk melanjutkan.', 'Preview based on the amount you just entered. Confirm the stock to continue.')
    : items.length ? say('Klik nama bahan untuk melihat perhitungannya.', 'Click an ingredient to see how it was calculated.')
      : say('Tidak ada perubahan pada tampilan ini.', 'Nothing changes in this view.');
  get('impact-before').textContent = comparingNeed ? say('Butuh awal', 'Needed before') : say('Beli awal', 'Buy before');
  get('impact-after').textContent = comparingNeed ? say('Butuh revisi', 'Needed after') : say('Beli revisi', 'Buy after');
  for (const button of get('impact-switch').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button.dataset.impact === impactView);
  }
  get('revision-diff').hidden = !items.length;
  get('revision-diff-rows').innerHTML = items.map((item) => {
    const before = comparingNeed ? item.beforeNeed : item.beforeBuy;
    const after = comparingNeed ? item.afterNeed : item.afterBuy;
    const valuesKnown = before !== null && after !== null;
    const delta = valuesKnown ? after - before : 0;
    const arrow = delta < 0 ? '−' : delta > 0 ? '+' : '';
    return `<tr><td><button type="button" class="text-button row-detail" data-evidence="${item.id}">${itemName(item)}</button></td>
      <td>${before === null ? `<span class="waiting">${waiting}</span>` : quantity(before, item)}</td>
      <td>${after === null ? `<span class="waiting">${waiting}</span>` : quantity(after, item)}</td>
      <td class="${delta < 0 ? 'lower' : delta > 0 ? 'higher' : ''}">${valuesKnown ? `${arrow}${quantity(Math.abs(delta), item)}` : '—'}</td></tr>`;
  }).join('');
  impactEvidence(comparison);
}

function previewStockAnswers() {
  const workflow = revisionWorkflow;
  const answers = { ...workflow.answers };
  for (const id of workflow.comparison.missing) {
    const input = get(`answer-${id}`);
    if (input.validity.valid && Number.isFinite(input.valueAsNumber)) answers[id] = Math.round(input.valueAsNumber * pantry[id].factor);
  }
  return compareRevision({ ...workflow, answers });
}

function renderRevision() {
  const workflow = revisionWorkflow;
  workflow.comparison = compareRevision(workflow);
  const { missing } = workflow.comparison;
  get('revision-empty').hidden = true;
  get('revision-preview').hidden = false;
  get('revision-changes').innerHTML = workflow.changes.map(({ name, before, after }) => `<li>${name}: ${number.format(before)} → ${say(`${number.format(after)} porsi`, countOf(after, 'portion'))}</li>`).join('');
  const before = Object.values(workflow.beforeCart).reduce((sum, value) => sum + value, 0);
  const after = Object.values(workflow.nextCart).reduce((sum, value) => sum + value, 0);
  get('impact-portions').textContent = `${number.format(before)} → ${say(`${number.format(after)} porsi`, countOf(after, 'portion'))}`;
  get('revision-stock-form').hidden = !missing.length;
  get('stock-answers').innerHTML = missing.map((id) => {
    const item = pantry[id];
    const { factor } = item;
    const presets = factor === 1 ? [0, 10, 30] : [0, 250, 500];
    return `<div class="stock-answer"><label for="answer-${id}">${say('Stok', 'Stock of')} ${itemInText(item)}</label><div><input id="answer-${id}" type="number" min="0" max="5000" step="${1 / factor}" required><span>${unitName(item.unit)}</span></div>
      <div class="stock-options" role="group" aria-label="${say('Pilihan stok', 'Stock options for')} ${itemName(item)}">${presets.map((value) => `<button class="pill" type="button" data-stock-id="${id}" data-stock-quantity="${value / factor}">${quantity(value, item)}</button>`).join('')}</div></div>`;
  }).join('');
  renderImpact(workflow.comparison);
  get('edit-stock-answers').hidden = !workflow.unknownStock.length || Boolean(missing.length);
  updateTotals();
}

async function inspectRevision() {
  if (busy || checkingAgent) return;
  const message = get('revision-text').value.trim();
  if (!message) {
    revisionMessage(say('Isi pesan perubahan pesanan terlebih dahulu.', 'Enter the order change message first.'));
    return;
  }
  const stock = readStock(true);
  if (!stock) return;
  revisionSaved = false;
  closeRevision();
  const version = revision;
  try {
    let spec;
    if (activeModel && !(isRevisionDemo && message === revisionCustomerMessage)) {
      busy = true;
      updateTotals();
      revisionMessage(say('Agen sedang membaca pesan revisi…', 'The agent is reading the revision message…'));
      spec = await requestAgent('/api/revision', { text: message, cart });
      if (version !== revision) {
        revisionMessage(say('Pesan atau pesanan berubah. Periksa ulang revisi.', 'The message or order changed. Check the revision again.'));
        return;
      }
    } else {
      spec = parseOfflineRevision(isEnglish() ? englishToCommand(message) : message);
    }
    if (spec.clarification) {
      revisionMessage(spec.clarification);
      return;
    }
    const unknownStock = [...spec.unknownStock, ...Object.keys(stock).filter((id) => stock[id] === null)];
    revisionWorkflow = { ...reviseCart(cart, { ...spec, unknownStock }), baseStock: stock, answers: {}, model: spec.model || null };
    revisionMessage(revisionWorkflow.model ? say('Pesan sudah dibaca agen. Tinjau draf sebelum menerapkan.', 'The agent read the message. Review the draft before applying it.')
      : say('Draf revisi siap diperiksa. Pesanan aktif masih sama.', 'The revision draft is ready to review. The active order has not changed.'));
    renderRevision();
    get('revision-preview').focus();
  } catch (error) {
    revisionMessage(agentError(error));
  } finally {
    busy = false;
    updateTotals();
  }
}

async function reviewRevision() {
  const workflow = revisionWorkflow;
  if (busy || !workflow || workflow.comparison.missing.length) return;
  const comparison = workflow.comparison;
  const { stock, rows: simulatedRows } = comparison;
  try {
    let result = { rows: simulatedRows, model: workflow.model, calls: [] };
    if (workflow.model && Object.keys(workflow.nextCart).length) {
      busy = true;
      updateTotals();
      revisionMessage(say('Agen sedang menghitung ulang belanja…', 'The agent is recalculating the shopping…'));
      result = await requestAgent('/api/plan', { cart: workflow.nextCart, stock });
      if (workflow !== revisionWorkflow || comparison !== workflow.comparison) return;
    }
    rows = result.rows;
    agentRun = result.model ? { model: result.model, calls: ['tafsirkan_revisi', ...result.calls] } : null;
    reviewingRevision = true;
    approved = false;
    revisionMessage(say('Draf siap. Pesanan baru diterapkan setelah kamu menyetujui daftar.', 'Draft ready. The new order applies after you approve the list.'));
    renderPlan();
    if (typeof window !== 'undefined') window.stoksiapWorkspace?.show('hasil');
    get('hasil').focus({ preventScroll: true });
    get('hasil').scrollIntoView({ block: 'start' });
  } catch (error) {
    revisionMessage(agentError(error));
  } finally {
    busy = false;
    updateTotals();
  }
}

function approve() {
  if (approved || !rows) return;
  const buys = {};
  for (const row of rows.filter((item) => item.shortage > 0)) {
    const input = get(`buy-${row.id}`);
    if (!input.reportValidity()) return;
    buys[row.id] = Math.round(input.valueAsNumber * row.factor);
  }
  if (!Object.values(buys).some(Boolean) && !reviewingRevision) {
    get('plan-error').textContent = say('Isi jumlah beli untuk setidaknya satu bahan.', 'Enter an amount to buy for at least one ingredient.');
    get('plan-error').hidden = false;
    return;
  }
  const revised = reviewingRevision;
  const stock = revised ? revisionWorkflow.comparison.stock : readStock();
  if (!stock) return;
  rows = rows.map((row) => ({ ...row, buy: buys[row.id] || 0 }));
  approved = true;
  if (revised) {
    rememberStock(revisionWorkflow.answers);
    cart = revisionWorkflow.nextCart;
    reviewingRevision = false;
    revisionSaved = true;
    get('revision-text').value = '';
    closeRevision(say('Revisi disetujui. Pesanan dan daftar belanja sudah diperbarui.', 'Revision approved. The order and shopping list are updated.'));
    renderStock(stock);
    renderBasket();
  }
  let savedLocally = false;
  try {
    localStorage.setItem(stockOwnerKey(storageKey), JSON.stringify({ cart, stock, buys, agentRun, revised }));
    savedLocally = true;
  } catch { /* The CSV remains available if local storage is blocked. */ }
  renderPlan(savedLocally);
  if (!get('download').hidden) get('download').focus();
  else get('hasil').focus();
}

function validCart(source) {
  return Object.fromEntries(menus.flatMap(({ id }) => {
    const value = source[id];
    return Number.isInteger(value) && value > 0 && value <= 2000 ? [[id, value]] : [];
  }));
}

function restore() {
  try {
    const saved = JSON.parse(localStorage.getItem(stockOwnerKey(storageKey)));
    if (!saved?.cart || !saved?.stock || !saved?.buys) return;
    const restoredCart = validCart(saved.cart);
    const restoredStock = Object.fromEntries(Object.entries(pantry).map(([id, item]) => {
      const value = saved.stock[id];
      return [id, value === null || (Number.isInteger(value) && value >= 0 && value <= 5000 * item.factor) ? value : item.stock];
    }));
    const restoredRows = planIngredients(restoredCart, restoredStock).map((row) => {
      const buy = saved.buys[row.id];
      return { ...row, buy: row.shortage && Number.isInteger(buy) && buy >= 0 && buy <= 5000 * row.factor ? buy : 0 };
    });
    if (!restoredRows.some((row) => row.buy > 0) && saved.revised !== true) return;
    cart = restoredCart;
    rows = restoredRows;
    approved = true;
    revisionSaved = saved.revised === true;
    const previousRun = saved.agentRun;
    if (typeof previousRun?.model === 'string' && Array.isArray(previousRun.calls) && previousRun.calls.length > 0 && previousRun.calls.length <= 5 && previousRun.calls.every((name) => Object.hasOwn(actionLabels, name))) {
      agentRun = previousRun;
    }
    if (!stockAccount) legacyStock = validStockValues(saved.stock);
    renderPlan();
  } catch { /* Incomplete or blocked storage does not affect the catalog. */ }
}

function download() {
  if (!approved) return;
  const url = URL.createObjectURL(new Blob(['\uFEFF', makeCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = say('StokSiap-Daftar-Belanja.csv', 'StokSiap-Shopping-List.csv');
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

renderCategories();
restore();
if (carriedOver?.cart && !isRevisionDemo) {
  // Pesanan yang belum disimpan ikut terbawa saat halaman dimuat ulang untuk mengganti bahasa.
  const carriedCart = validCart(carriedOver.cart);
  if (JSON.stringify(carriedCart) !== JSON.stringify(validCart(cart))) {
    cart = carriedCart;
    if (rows) invalidateDraft();
  }
}
renderStock(currentStock());
if (Object.keys(guestStock).length || Object.keys(legacyStock).length) stockMessage(say('Stok terakhir dimuat dari browser ini.', 'Latest stock loaded from this browser.'));
renderBasket();
renderMenus();
get('search').addEventListener('input', renderMenus);
get('categories').addEventListener('click', (event) => {
  const button = event.target.closest('[data-category]');
  if (!button) return;
  category = button.dataset.category;
  for (const item of get('categories').querySelectorAll('button')) item.setAttribute('aria-pressed', item === button);
  renderMenus();
});
get('menu-grid').addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (button?.dataset.add) addPortion(button.dataset.add);
  if (button?.dataset.recipe) openRecipe(button.dataset.recipe);
});
get('modal-add').addEventListener('click', () => { addPortion(recipeMenu.id); get('recipe').close(); });
get('load-eighty').addEventListener('click', () => setOrder(scenarios[80]));
get('load-fifty').addEventListener('click', () => setOrder(scenarios[50]));
get('clear-basket').addEventListener('click', () => setOrder({}));
get('basket').addEventListener('click', (event) => {
  const button = event.target.closest('[data-delta]');
  if (!button) return;
  const { id, delta } = button.dataset;
  setPortions(id, Math.min(2000, (cart[id] || 0) + Number(delta)), true);
  get('basket').querySelector(`[data-id="${id}"][data-delta="${delta}"]`)?.focus();
});
get('basket').addEventListener('change', (event) => {
  const input = event.target;
  const id = input.dataset.quantity;
  if (!id) return;
  if (input.reportValidity()) setPortions(id, input.valueAsNumber);
  else input.value = cart[id];
});
get('stock-list').addEventListener('input', (event) => {
  invalidateDraft();
  const input = event.target;
  const id = input.id.slice('stock-'.length);
  if (Object.hasOwn(pantry, id) && input.validity.valid) rememberStock({ [id]: Math.round(input.valueAsNumber * pantry[id].factor) });
});
get('stock-list').addEventListener('change', (event) => {
  const input = event.target;
  const id = input.id.slice('stock-'.length);
  if (Object.hasOwn(pantry, id) && input.validity.valueMissing && !input.validity.badInput) rememberStock({ [id]: null });
});
get('calculate').addEventListener('click', calculate);
get('approve').addEventListener('click', approve);
get('download').addEventListener('click', download);
function loadRevisionExample() {
  if (isRevisionDemo) {
    guestStock = { carrot: null };
    legacyStock = {};
    saveStockToDevice(stockStorageKey, guestStock);
    try { localStorage.removeItem(stockOwnerKey(storageKey)); }
    catch { /* The current demo can still run in memory. */ }
  }
  cart = { ...scenarios[80] };
  invalidateDraft();
  renderStock(currentStock());
  renderBasket();
  get('revision-text').value = isRevisionDemo ? revisionCustomerMessage : revisionExample;
  revisionMessage(isRevisionDemo ? say('Pesan revisi masuk. Stok wortel belum dicatat.', 'A revision message came in. The carrot stock has not been recorded.')
    : say('Pesanan 80 porsi dan pesan revisinya dibuka.', 'The 80-portion order and its revision message are open.'));
}

get('load-revision-example').addEventListener('click', () => {
  loadRevisionExample();
  if (isRevisionDemo && typeof window !== 'undefined') window.stoksiapWorkspace?.show('revisi');
});
get('revision-form').addEventListener('submit', (event) => { event.preventDefault(); inspectRevision(); });
get('revision-text').addEventListener('input', () => { revision++; revisionSaved = false; closeRevision(); });
get('stock-answers').addEventListener('input', () => {
  if (revisionWorkflow) renderImpact(previewStockAnswers(), true);
});
get('stock-answers').addEventListener('click', (event) => {
  const button = event.target.closest('[data-stock-id]');
  if (!button || !revisionWorkflow) return;
  get(`answer-${button.dataset.stockId}`).value = button.dataset.stockQuantity;
  renderImpact(previewStockAnswers(), true);
});
get('impact-switch').addEventListener('click', (event) => {
  const button = event.target.closest('[data-impact]');
  if (!button || !revisionWorkflow) return;
  impactView = button.dataset.impact;
  evidenceId = null;
  const provisional = Boolean(revisionWorkflow.comparison.missing.length);
  renderImpact(provisional ? previewStockAnswers() : revisionWorkflow.comparison, provisional);
});
get('revision-diff-rows').addEventListener('click', (event) => {
  const button = event.target.closest('[data-evidence]');
  if (!button || !revisionWorkflow) return;
  evidenceId = button.dataset.evidence;
  impactEvidence(revisionWorkflow.comparison.missing.length ? previewStockAnswers() : revisionWorkflow.comparison);
});
get('revision-stock-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!revisionWorkflow) return;
  for (const id of revisionWorkflow.comparison.missing) {
    const input = get(`answer-${id}`);
    if (!input.reportValidity()) return;
  }
  for (const id of revisionWorkflow.comparison.missing) revisionWorkflow.answers[id] = Math.round(get(`answer-${id}`).valueAsNumber * pantry[id].factor);
  renderRevision();
  get('review-revision').focus();
});
get('edit-stock-answers').addEventListener('click', () => {
  clearRevisionPlan();
  revisionWorkflow.answers = {};
  renderRevision();
  get(`answer-${revisionWorkflow.comparison.missing[0]}`).focus();
});
get('discard-revision').addEventListener('click', () => { revision++; closeRevision(say('Draf dibuang. Pesanan tetap seperti sebelumnya.', 'Draft discarded. The order stays as it was.')); });
get('review-revision').addEventListener('click', reviewRevision);
if (carriedOver?.revisionText && !isRevisionDemo) get('revision-text').value = carriedOver.revisionText === true ? revisionExample : carriedOver.revisionText;
if (isRevisionDemo) {
  get('revision-case').hidden = false;
  get('revision-mode').textContent = say('Pesanan KT-080', 'Order KT-080');
  get('load-revision-example').textContent = say('Ulangi dari pesan awal', 'Start over from the message');
  if (!approved && !Object.keys(cart).length) loadRevisionExample();
}
const agentReady = checkAgent();
