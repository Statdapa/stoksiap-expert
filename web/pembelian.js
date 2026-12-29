const purchaseStorageKey = 'stok-siap.purchase.v1';
const purchaseCalls = {
  periksa_kebutuhan: say('Periksa kekurangan, anggaran, dan batas tiba', 'Check shortages, budget, and arrival deadline'),
  periksa_pemasok: say('Periksa kemasan, stok, ongkir, dan jadwal pemasok', 'Check supplier packs, stock, delivery fees, and schedules'),
  bandingkan_rencana: say('Bandingkan kombinasi pemasok yang memenuhi kebutuhan', 'Compare supplier combinations that cover the needs'),
  usulkan_draf: say('Siapkan draf untuk persetujuan pemilik dapur', 'Prepare a draft for the kitchen owner to approve'),
  laporkan_kendala: say('Laporkan batas yang belum terpenuhi', 'Report the limit that cannot be met')
};
const purchaseTime = (time) => say(time, clockTime(time));
let purchaseNeeds = purchaseExample;
let purchaseCurrent = null;
let purchasePrevious = null;
let purchaseApproved = false;
let purchaseBusy = false;
let purchaseVersion = 0;
let purchaseAdjustment = null;

function purchaseSupplier(id) {
  return purchaseSuppliers.find((supplier) => supplier.id === id);
}

function purchaseVendorNames(option) {
  return option.supplierIds.map((id) => purchaseSupplier(id).name).join(' + ');
}

function purchaseMessage(message = '') {
  get('purchase-message').textContent = message;
  get('purchase-message').hidden = !message;
}

function displayPurchaseNeeds() {
  get('purchase-needs').innerHTML = purchaseNeeds.map(({ ingredient, amount }) => `<li>${itemName(pantry[ingredient])} ${quantity(amount, pantry[ingredient])}</li>`).join('');
  get('purchase-supply').innerHTML = purchaseSuppliers.map((supplier) => {
    const offers = purchaseNeeds.flatMap(({ ingredient }) => {
      const offer = supplier.offers[ingredient];
      if (!offer) return [];
      const [packSize, price, packs] = offer;
      const pack = `${itemName(pantry[ingredient])} ${quantity(packSize, pantry[ingredient])}`;
      return [say(`${pack} per kemasan, ${rupiah.format(price)}, ${packs} kemasan tersedia`, `${pack} per pack, ${rupiah.format(price)}, ${countOf(packs, 'pack')} available`)];
    });
    return `<li><b>${supplier.name}</b> · ${say('tiba', 'arrives')} ${purchaseTime(supplier.arrival)}, ${say('ongkir', 'delivery fee')} ${rupiah.format(supplier.fee)}${offers.length ? `<ul>${offers.map((offer) => `<li>${offer}</li>`).join('')}</ul>` : say(' · bahan pilihan tidak tersedia', ' · selected ingredients not available')}</li>`;
  }).join('');
}

function invalidatePurchase(message = say('Batas pembelian berubah. Susun ulang untuk melihat rencana terbaru.', 'The purchase limits changed. Rebuild to see the latest plan.')) {
  purchaseVersion++;
  if (purchaseCurrent?.option) purchasePrevious = purchaseCurrent.option;
  purchaseCurrent = null;
  purchaseApproved = false;
  get('purchase-approve').hidden = true;
  get('purchase-download').hidden = true;
  get('purchase-result').hidden = true;
  get('purchase-empty').hidden = false;
  get('purchase-empty').textContent = message;
  get('purchase-run').textContent = purchasePrevious ? say('Susun ulang rencana', 'Rebuild plan') : say('Susun rencana pembelian', 'Build purchase plan');
  purchaseMessage();
}

function purchaseFormData() {
  return { needs: purchaseNeeds, deadline: get('purchase-deadline').value, budget: get('purchase-budget').valueAsNumber,
    priority: get('purchase-priority').value, unavailable: Array.from(get('purchase-switches').querySelectorAll('input:checked'), (input) => input.value) };
}

function describePurchaseBlock(plan) {
  if (plan.missing.length) {
    const items = plan.missing.map(({ ingredient, shortfall }) => amountOf(shortfall, pantry[ingredient])).join(', ');
    if (plan.earliest) {
      const affordable = plan.affordableLater;
      if (affordable) purchaseAdjustment = { field: 'purchase-deadline', value: affordable.arrival, label: say(`Pakai batas ${affordable.arrival}`, `Set the deadline to ${clockTime(affordable.arrival)}`) };
      const budgetNote = affordable ? say(` Semua bahan bisa dibeli sesuai anggaran jika batas tiba diubah ke ${affordable.arrival}.`, ` Every ingredient fits the budget if the deadline moves to ${clockTime(affordable.arrival)}.`)
        : say(' Anggaran saat ini juga perlu ditambah.', ' The current budget would also need to go up.');
      return say(`Pemasok yang bisa tiba sebelum atau pada ${plan.input.deadline} masih kurang ${items}. Waktu tiba paling awal untuk memenuhi semua bahan adalah ${plan.earliest.arrival}.${budgetNote}`,
        `Suppliers that can arrive by ${clockTime(plan.input.deadline)} are still short of ${items}. The earliest time that covers every ingredient is ${clockTime(plan.earliest.arrival)}.${budgetNote}`);
    }
    return say(`Penawaran yang tersedia belum bisa memenuhi ${items}. Cek kembali stok pemasok atau sesuaikan kebutuhan.`,
      `The available offers cannot cover ${items}. Check the supplier stock again or adjust the needs.`);
  }
  const minimum = plan.cheapestOnTime.total;
  purchaseAdjustment = { field: 'purchase-budget', value: minimum, label: say(`Pakai anggaran ${rupiah.format(minimum)}`, `Set the budget to ${rupiah.format(minimum)}`) };
  return say(`Pilihan yang tiba tepat waktu mulai ${rupiah.format(minimum)}. Anggaran masih kurang ${rupiah.format(minimum - plan.input.budget)}.`,
    `Options that arrive on time start at ${rupiah.format(minimum)}. The budget is ${rupiah.format(minimum - plan.input.budget)} short.`);
}

function showPurchaseResult() {
  const { plan, option, calls, model } = purchaseCurrent;
  const status = option ? say(`Tiba paling lambat ${option.arrival} WIB`, `Arrives by ${clockTime(option.arrival)}`) : '';
  purchaseAdjustment = null;
  get('purchase-empty').hidden = true;
  get('purchase-result').hidden = false;
  get('purchase-result-provider').textContent = model ? say('Agen AI', 'AI agent') : say('Mode lokal', 'Local mode');
  get('purchase-highlight').hidden = !option;
  get('purchase-total').textContent = option ? rupiah.format(option.total) : '';
  get('purchase-arrival').textContent = status;
  const previous = purchasePrevious && (purchasePrevious.id !== option?.id || purchasePrevious.total !== option?.total);
  get('purchase-previous').hidden = !previous;
  get('purchase-previous').textContent = previous ? `${say('Usulan sebelumnya', 'Previous proposal:')} ${purchaseVendorNames(purchasePrevious)} (${rupiah.format(purchasePrevious.total)}).` : '';
  const excluded = plan.suppliers.filter(({ status }) => status !== 'available');
  const exclusions = excluded.map((supplier) => supplier.status === 'late' ? say(`${supplier.name} tiba pukul ${supplier.arrival}`, `${supplier.name} arrives at ${clockTime(supplier.arrival)}`)
    : say(`${supplier.name} kehabisan stok`, `${supplier.name} is sold out`));
  const evidence = option ? say(`Usulan: ${purchaseVendorNames(option)}. ${rupiah.format(option.subtotal)} untuk bahan dan ${rupiah.format(option.delivery)} ongkir.`,
    `Proposal: ${purchaseVendorNames(option)}. ${rupiah.format(option.subtotal)} for ingredients and ${rupiah.format(option.delivery)} for delivery.`) : '';
  get('purchase-evidence').textContent = [evidence, exclusions.length ? `${say('Di luar kriteria:', 'Outside your limits:')} ${exclusions.join(', ')}.` : ''].filter(Boolean).join(' ');
  get('purchase-block').hidden = Boolean(option);
  get('purchase-block-text').textContent = option ? '' : describePurchaseBlock(plan);
  get('purchase-adjust').hidden = !purchaseAdjustment;
  get('purchase-adjust').textContent = purchaseAdjustment?.label || '';
  get('purchase-table').hidden = !option;
  get('purchase-lines').innerHTML = (option?.lines || []).map((line) => {
    const item = pantry[line.ingredient];
    return `<tr><td><b>${itemName(item)}</b><small>${purchaseSupplier(line.supplierId).name}</small></td><td>${quantity(line.amount, item)}<small>${line.packs} × ${quantity(line.packSize, item)}</small></td><td>${rupiah.format(line.cost)}</td></tr>`;
  }).join('');
  const alternatives = plan.options.filter(({ id }) => id !== option?.id).slice(0, 4);
  get('purchase-alternatives').hidden = !alternatives.length;
  get('purchase-options').innerHTML = alternatives.map((alternative) => `<li>${purchaseVendorNames(alternative)} · ${rupiah.format(alternative.total)} · ${say('tiba', 'arrives')} ${purchaseTime(alternative.arrival)}${alternative.total > plan.input.budget ? say(' · melebihi anggaran', ' · over budget') : ''}</li>`).join('');
  get('purchase-steps').innerHTML = calls.map((name) => `<li>${purchaseCalls[name]}</li>`).join('');
  get('purchase-approve').hidden = !option || purchaseApproved;
  get('purchase-download').hidden = !option || !purchaseApproved;
  purchaseMessage(model ? say('Dikerjakan agen AI dan dihitung StokSiap.', 'Handled by the AI agent and calculated by StokSiap.') : say('Dihitung StokSiap dari penawaran pemasok.', 'Calculated by StokSiap from the supplier offers.'));
}

async function runPurchase(event) {
  event.preventDefault();
  if (purchaseBusy) return;
  const version = purchaseVersion;
  purchaseBusy = true;
  get('purchase-run').disabled = true;
  get('purchase-approve').disabled = true;
  try {
    if (checkingAgent) {
      purchaseMessage(say('Sedang memeriksa koneksi agen…', 'Checking the agent connection…'));
      await agentReady;
      if (purchaseVersion !== version) return;
    }
    const plan = planPurchase(purchaseFormData());
    const simulated = plan.withinBudget[0];
    const calls = ['periksa_kebutuhan', 'periksa_pemasok', 'bandingkan_rencana', simulated ? 'usulkan_draf' : 'laporkan_kendala'];
    let result = { recommendedId: simulated?.id ?? null, calls, model: null };
    if (activeModel) {
      purchaseMessage(say('Agen sedang membandingkan stok, waktu tiba, dan biaya pemasok…', 'The agent is comparing supplier stock, arrival times, and costs…'));
      result = await requestAgent('/api/pembelian', plan.input);
      if (purchaseVersion !== version) return;
    }
    const option = plan.withinBudget.find(({ id }) => id === result.recommendedId) || null;
    if (Boolean(option) !== Boolean(simulated)) throw new Error(say('Usulan pembelian belum dapat diverifikasi.', 'The purchase proposal could not be verified.'));
    purchaseCurrent = { plan, option, calls: result.calls, model: result.model };
    purchaseApproved = false;
    showPurchaseResult();
    const compact = document.documentElement?.dataset?.view === 'android' || (typeof matchMedia === 'function' && matchMedia('(max-width: 740px)').matches);
    if (compact && location.hash === '#pemasok') {
      get('purchase-result-card').scrollIntoView({ block: 'start' });
    }
  } catch (error) {
    if (purchaseVersion === version) purchaseMessage(agentError(error));
  } finally {
    purchaseBusy = false;
    get('purchase-run').disabled = false;
    get('purchase-approve').disabled = false;
  }
}

function confirmPurchase() {
  if (!purchaseCurrent?.option || purchaseApproved || purchaseBusy) return;
  const { plan, option, model, calls } = purchaseCurrent;
  purchaseApproved = true;
  get('purchase-approve').hidden = true;
  get('purchase-download').hidden = false;
  try {
    localStorage.setItem(stockOwnerKey(purchaseStorageKey), JSON.stringify({ input: plan.input, id: option.id, model, calls }));
    purchaseMessage(say('Draf pembelian disetujui dan tersimpan di browser ini.', 'Purchase draft approved and saved in this browser.'));
  } catch {
    purchaseMessage(say('Draf pembelian disetujui untuk sesi ini. Unduh CSV untuk menyimpannya.', 'Purchase draft approved for this session. Download the CSV to keep it.'));
  }
  get('purchase-download').focus();
}

function purchaseCsv(option) {
  const lines = [say('Pemasok,Bahan,Kemasan,Jumlah,Satuan,Biaya,Tiba WIB', 'Supplier,Ingredient,Packs,Quantity,Unit,Cost,Arrival WIB')];
  for (const line of option.lines) {
    const supplier = purchaseSupplier(line.supplierId);
    const item = pantry[line.ingredient];
    lines.push(`${supplier.name},${itemName(item)},${line.packs},${line.amount / item.factor},${unitName(item.unit)},${line.cost},${supplier.arrival}`);
  }
  for (const id of option.supplierIds) {
    const supplier = purchaseSupplier(id);
    lines.push(`${supplier.name},${say('Ongkir', 'Delivery fee')},,,,${supplier.fee},${supplier.arrival}`);
  }
  lines.push(`,TOTAL,,,,${option.total},${option.arrival}`);
  return lines.join('\r\n');
}

function downloadPurchase() {
  if (!purchaseApproved || !purchaseCurrent?.option) return;
  const url = URL.createObjectURL(new Blob(['\uFEFF', purchaseCsv(purchaseCurrent.option)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = say('StokSiap-Draf-Pembelian.csv', 'StokSiap-Purchase-Draft.csv');
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function purchaseToCarry() {
  const { plan, option, model, calls } = purchaseCurrent ?? { plan: { input: purchaseFormData() }, calls: [] };
  return { input: plan.input, id: option?.id, model, calls, shown: Boolean(purchaseCurrent), approved: purchaseApproved };
}

function restorePurchase(carried) {
  try {
    const saved = carried ?? { ...JSON.parse(localStorage.getItem(stockOwnerKey(purchaseStorageKey))), shown: true, approved: true };
    const plan = planPurchase(saved.input);
    const option = plan.withinBudget.find(({ id }) => id === saved.id) || null;
    if ((!carried && !option) || !Array.isArray(saved.calls) || !saved.calls.every((name) => Object.hasOwn(purchaseCalls, name))) return;
    purchaseNeeds = plan.input.needs;
    get('purchase-deadline').value = plan.input.deadline;
    get('purchase-budget').value = plan.input.budget;
    get('purchase-priority').value = plan.input.priority;
    for (const control of get('purchase-switches').querySelectorAll('input')) control.checked = plan.input.unavailable.includes(control.value);
    displayPurchaseNeeds();
    if (!saved.shown) return;
    purchaseCurrent = { plan, option, calls: saved.calls, model: typeof saved.model === 'string' ? saved.model : null };
    purchaseApproved = Boolean(option && saved.approved);
    showPurchaseResult();
    if (purchaseApproved) purchaseMessage(say('Draf pembelian tersimpan di browser ini.', 'Purchase draft saved in this browser.'));
  } catch { /* An invalid or unavailable local draft leaves the example ready to use. */ }
}

get('purchase-switches').innerHTML = purchaseSuppliers.map((supplier) => `<label><input type="checkbox" name="purchase-unavailable" value="${supplier.id}">${supplier.name} (${purchaseTime(supplier.arrival)})</label>`).join('');
displayPurchaseNeeds();
restorePurchase(carriedOver?.purchase);
get('purchase-form').addEventListener('submit', runPurchase);
get('purchase-form').addEventListener('input', () => invalidatePurchase());
get('purchase-example').addEventListener('click', () => {
  purchaseNeeds = purchaseExample;
  displayPurchaseNeeds();
  invalidatePurchase(say('Bahan diisi. Susun rencana dengan batas yang kamu pilih.', 'Ingredients filled in. Build the plan with the limits you choose.'));
});
get('plan-to-purchase').addEventListener('click', () => {
  if (!approved || !rows?.some(({ buy }) => buy > 0)) return;
  purchaseNeeds = rows.filter(({ buy }) => buy > 0).map(({ id, buy }) => ({ ingredient: id, amount: buy }));
  displayPurchaseNeeds();
  invalidatePurchase(say('Kebutuhan diambil dari daftar belanja yang baru disetujui.', 'The needs come from the shopping list you just approved.'));
  if (typeof window !== 'undefined') window.stoksiapWorkspace?.show('pemasok');
  get('pemasok').focus();
});
get('purchase-adjust').addEventListener('click', () => {
  if (!purchaseAdjustment) return;
  get(purchaseAdjustment.field).value = purchaseAdjustment.value;
  invalidatePurchase(say('Batas pembelian diperbarui. Susun ulang untuk memeriksa hasilnya.', 'The purchase limits were updated. Rebuild to check the result.'));
});
get('purchase-approve').addEventListener('click', confirmPurchase);
get('purchase-download').addEventListener('click', downloadPurchase);
