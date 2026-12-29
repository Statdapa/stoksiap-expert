// Aksi setelah persetujuan. Server menghitung ulang rencana dari data mentahnya, jadi draf yang
// berubah, terlambat, atau melewati anggaran tidak bisa menjadi pesanan walau dikirim langsung ke API.
const { createHash } = require('node:crypto');

function orderWebhook(value = process.env.STOKSIAP_WEBHOOK_URL) {
  try {
    const url = new URL(value?.trim());
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

const orderAmount = (ingredient, amount) => {
  const item = pantry[ingredient];
  return `${number.format(amount / item.factor)} ${unitName(item.unit)}`;
};

function orderMessage(number, supplier, lines, deadline) {
  const goods = lines.reduce((sum, { cost }) => sum + cost, 0);
  const items = lines.map((line) => `- ${itemName(pantry[line.ingredient])}: ${line.packs} × ${orderAmount(line.ingredient, line.packSize)}`).join('\n');
  return say(`Halo ${supplier.name}, kami ingin memesan bahan untuk katering.\n\nNo. pesanan: ${number}\n${items}\n\nBahan ${rupiah.format(goods)}, ongkir ${rupiah.format(supplier.fee)}. Total ${rupiah.format(goods + supplier.fee)}.\nMohon tiba paling lambat ${clockTime(deadline)}.\n\nApakah semuanya tersedia?`,
    `Hello ${supplier.name}, we would like to order ingredients for our catering.\n\nOrder no.: ${number}\n${items}\n\nIngredients ${rupiah.format(goods)}, delivery ${rupiah.format(supplier.fee)}. Total ${rupiah.format(goods + supplier.fee)}.\nPlease deliver by ${clockTime(deadline)}.\n\nIs everything available?`).replace(/\u00a0/g, ' ');
}

function approvedOption(body) {
  if (body?.approved !== true) throw new RequestError(403, say('Pesanan hanya dibuat setelah kamu menyetujui drafnya.', 'An order is created only after you approve the draft.'));
  if (typeof body.requestId !== 'string' || !/^[\w-]{8,64}$/.test(body.requestId) || !isRecord(body.state)) throw new RequestError(400, say('Data persetujuan tidak lengkap.', 'The approval data is incomplete.'));
  const { state } = validateGoalInput({ message: 'setujui', state: body.state });
  const changed = () => new RequestError(409, say('Draf ini sudah tidak cocok dengan hitungan terbaru. Hitung ulang, lalu setujui lagi.', 'This draft no longer matches the latest calculation. Recalculate, then approve it again.'));
  if (state.estimateStock || state.budget === null || !state.deadline) throw changed();
  const rows = planIngredients(state.cart, state.stock);
  if (rows.some(({ available }) => available === null)) throw changed();
  const needs = rows.filter(({ buy }) => buy > 0).map(({ id, buy }) => ({ ingredient: id, amount: buy }));
  const option = needs.length ? planPurchase({ ...state, needs }).withinBudget.find(({ id }) => id === body.optionId) : null;
  if (!option || option.total !== body.total) throw changed();
  return { state, option };
}

async function recordOrder(order, webhook, send) {
  if (!webhook) return 'browser';
  try {
    const response = await send(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(order), signal: AbortSignal.timeout(8000) });
    if (response.ok) return 'webhook';
    console.warn('[StokSiap pesanan] webhook', response.status);
  } catch (error) { console.warn('[StokSiap pesanan] webhook', error.name); }
  return 'failed';
}

async function createApprovedOrder(body, { webhook = null, send = fetch, now = new Date() } = {}) {
  const { state, option } = approvedOption(body);
  const steps = [{ name: 'periksa_persetujuan', detail: say(`Hitungan ulang server cocok: ${rupiah.format(option.total)}, tiba ${clockTime(option.arrival)}.`, `The server recalculation matches: ${rupiah.format(option.total)}, arriving at ${clockTime(option.arrival)}.`) }];
  // Nomor yang sama untuk permintaan yang sama, supaya kirim ulang tidak membuat pesanan ganda.
  const day = new Date(now.getTime() + 7 * 3600000).toISOString().slice(2, 10).replaceAll('-', '');
  const code = createHash('sha256').update(`${body.requestId}|${option.id}|${option.total}|${option.lines.map(({ ingredient, packs }) => ingredient + packs)}`).digest('hex').slice(0, 5).toUpperCase();
  const id = `PO-${day}-${code}`;
  const suppliers = option.supplierIds.map((supplierId) => {
    const supplier = purchaseSuppliers.find((entry) => entry.id === supplierId);
    return { id: supplierId, name: supplier.name, message: orderMessage(id, supplier, option.lines.filter((line) => line.supplierId === supplierId), state.deadline) };
  });
  steps.push({ name: 'buat_pesanan', detail: say(`${id} dibuat untuk ${suppliers.map(({ name }) => name).join(' + ')}.`, `${id} created for ${suppliers.map(({ name }) => name).join(' + ')}.`) });
  const order = {
    id, createdAt: now.toISOString(), portions: Object.values(state.cart).reduce((sum, count) => sum + count, 0),
    total: option.total, arrival: option.arrival, deadline: state.deadline, suppliers: suppliers.map(({ name }) => name).join(' + '),
    lines: option.lines.map(({ supplierId, ingredient, packs, packSize, cost }) => ({ supplier: supplierId, ingredient: itemName(pantry[ingredient]), packs, amount: orderAmount(ingredient, packs * packSize), cost }))
  };
  const recorded = await recordOrder(order, webhook, send);
  if (recorded !== 'browser') steps.push(recorded === 'webhook' ? { name: 'catat_pesanan', detail: say('Pesanan tercatat di lembar pembelian.', 'The order was recorded in the purchase sheet.') }
    : { name: 'catat_pesanan', level: 'warning', detail: say('Lembar pembelian belum bisa dihubungi. Pesanan tetap tersimpan di browser ini.', 'The purchase sheet could not be reached. The order is still saved in this browser.') });
  steps.push({ name: 'siapkan_pesan', detail: say(`${suppliers.length} pesan siap dikirim olehmu.`, `${suppliers.length} ${suppliers.length === 1 ? 'message is' : 'messages are'} ready for you to send.`) });
  return { order: { ...order, suppliers }, recorded, steps };
}
