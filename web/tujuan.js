const goalSample = say('Tambahkan 20 risoles dan kurangi 10 nasi rendang. Stok wortel belum dicek. Anggaran maksimal Rp50.000, semua bahan harus tiba paling lambat pukul 07.00.',
  'Add 20 vegetable rolls and remove 10 beef rendang rice boxes. Carrot stock has not been checked. Maximum budget Rp50,000, and all ingredients must arrive by 7:00 a.m.');
const goalHello = say('Ada perubahan pesanan? Ceritakan di sini, atau proses pesan yang masuk di atas.', 'Has an order changed? Tell me here, or process the incoming message above.');
const goalPlaceholder = say('Misalnya, tambah 20 risoles.', 'For example, add 20 vegetable rolls.');
let activeGoal = null;
let goalOption = null;
let goalPrevious = null;
let goalPreviousEstimate = false;
let goalApproved = false;
let goalReapprovalRequired = false;
let goalRunning = false;
let goalSampleLoaded = false;
let goalTurn = 0;
let goalHistory = [];
let goalFocus = null;
let goalPendingMessage = null;
let goalBasePortions = null;
let goalDraftSnapshot = null;
let goalShown = null;
let goalOrderId = null;
let goalOrderRequest = null;
const goalOrdersKey = 'stok-siap.pesanan-pembelian.v1';

function goalStatus(message, retry = false) {
  const output = get('goal-status');
  output.textContent = message;
  output.hidden = !message;
  get('goal-retry').hidden = !retry;
}

const goalFallbackNotes = {
  'not-configured': say('Mode cadangan aktif. AI belum disiapkan pada server ini.', 'Backup mode is on. AI is not set up on this server.'),
  provider: say('Mode cadangan aktif. AI sedang tidak tersedia. Periksa hasil dari data StokSiap.', 'Backup mode is on. AI is unavailable right now. Check the result, which uses StokSiap data.'),
  'invalid-response': say('Mode cadangan aktif. Respons AI tidak bisa dipakai. Periksa hasil dari data StokSiap.', 'Backup mode is on. The AI response could not be used. Check the result, which uses StokSiap data.')
};

function goalRequestError(message, retryable = true) {
  return Object.assign(new Error(message), { retryable });
}

const goalActivityNames = {
  atur_tujuan: say('Periksa pesanan', 'Check the order'),
  perbarui_stok: say('Catat stok', 'Record stock'),
  hitung_kebutuhan: say('Hitung kebutuhan', 'Calculate needs'),
  minta_klarifikasi: say('Minta klarifikasi', 'Ask for details'),
  bandingkan_pemasok: say('Bandingkan pemasok', 'Compare suppliers'),
  pemasok_terhenti: say('Stok pemasok habis', 'Supplier sold out'),
  susun_ulang_pembelian: say('Susun ulang rencana', 'Rebuild the plan'),
  usulkan_draf: say('Validasi draf', 'Validate the draft'),
  laporkan_kendala: say('Periksa kendala', 'Check the limits'),
  konfirmasi_stok_cukup: say('Cek stok', 'Check stock'),
  estimasi_stok: say('Perkirakan belanja', 'Estimate the shopping'),
  jawab_percakapan: say('Jawab pertanyaan', 'Answer the question'),
  periksa_persetujuan: say('Periksa persetujuan', 'Check the approval'),
  buat_pesanan: say('Buat pesanan pembelian', 'Create the purchase order'),
  catat_pesanan: say('Catat pesanan', 'Record the order'),
  siapkan_pesan: say('Siapkan pesan pemasok', 'Prepare the supplier message'),
  mode_cadangan: say('Mode cadangan', 'Backup mode')
};

function goalLog(entry) {
  const list = get('goal-activity');
  const item = document.createElement('li');
  if (typeof entry === 'string') {
    item.textContent = entry;
    item.dataset.turn = '';
  } else {
    const title = document.createElement('strong');
    title.textContent = goalActivityNames[entry.name] || say('Aktivitas agen', 'Agent activity');
    const detail = document.createElement('span');
    detail.textContent = entry.detail;
    item.dataset.level = entry.level || 'done';
    item.append(title, detail);
  }
  list.append(item);
  while (list.children.length > 22) list.firstElementChild.remove();
  list.hidden = false;
  list.scrollTop = list.scrollHeight;
  get('goal-activity-idle').hidden = true;
}

const portionCount = (count) => say(`${number.format(count)} porsi`, countOf(count, 'portion'));

function goalMetrics(order, budget = null, deadline = null) {
  const count = Object.values(order).reduce((total, portions) => total + portions, 0);
  const before = goalBasePortions && count !== goalBasePortions ? `${number.format(goalBasePortions)} → ` : '';
  get('goal-metric-portions').textContent = count ? `${before}${portionCount(count)}` : '—';
  get('goal-metric-budget').textContent = budget == null ? '—' : rupiah.format(budget);
  get('goal-metric-deadline').textContent = deadline ? clockTime(deadline) : '—';
}

function sameGoalPlanInputs(left, right) {
  return left && left.budget === right.budget && left.deadline === right.deadline && left.priority === right.priority
    && left.unavailable.length === right.unavailable.length && left.unavailable.every((id) => right.unavailable.includes(id))
    && menus.every(({ id }) => left.cart[id] === right.cart[id])
    && Object.keys(pantry).every((id) => left.stock[id] === right.stock[id]);
}

function renderGoalReplan(result) {
  const panel = get('goal-replan');
  const jump = get('goal-replan-jump');
  panel.hidden = true;
  jump.hidden = true;
  const before = goalDraftSnapshot;
  if (result.status !== 'draft') return;
  const after = result.option;
  goalDraftSnapshot = after;
  const disabled = result.state.unavailable.filter((id) => before?.supplierIds.includes(id));
  if (!disabled.length) return;

  const suppliers = (option) => option.supplierIds.map((id) => purchaseSupplier(id).name).join(' + ');
  const removed = listText(disabled.map((id) => purchaseSupplier(id).name));
  get('goal-replan-note').textContent = say(`${removed} kehabisan stok. Agen menyusun ulang belanjanya.`, `${removed} ${disabled.length > 1 ? 'are' : 'is'} sold out. The agent replanned the shopping.`);
  for (const [key, option] of [['old', before], ['new', after]]) {
    get(`goal-replan-${key}-supplier`).textContent = suppliers(option);
    get(`goal-replan-${key}-total`).textContent = rupiah.format(option.total);
    get(`goal-replan-${key}-time`).textContent = clockTime(option.arrival);
  }

  const price = after.total - before.total;
  const costDelta = get('goal-replan-price-delta');
  costDelta.dataset.change = price > 0 ? 'up' : price < 0 ? 'down' : 'same';
  const difference = rupiah.format(Math.abs(price));
  costDelta.textContent = price ? say(`${price > 0 ? 'Lebih mahal' : 'Lebih murah'} ${difference}`, `${difference} ${price > 0 ? 'more' : 'less'}`) : say('Biaya tetap', 'Same cost');
  const toMinutes = (time) => {
    const [hour, minute] = time.split(':').map(Number);
    return hour * 60 + minute;
  };
  const minutes = toMinutes(after.arrival) - toMinutes(before.arrival);
  get('goal-replan-time-delta').textContent = minutes ? say(`${number.format(Math.abs(minutes))} menit lebih ${minutes > 0 ? 'lambat' : 'awal'}`, `${countOf(Math.abs(minutes), 'minute')} ${minutes > 0 ? 'later' : 'earlier'}`)
    : say('Jadwal tetap', 'Same schedule');
  const { budget, deadline } = result.state;
  get('goal-replan-limits').textContent = `${say('Sisa anggaran', 'Budget left')} ${rupiah.format(budget - after.total)} · ${say('Batas tiba', 'Arrive by')} ${clockTime(deadline)}`;
  panel.hidden = false;
  jump.hidden = false;
}

const goalOutcomeLabels = {
  draft: say('Draf siap', 'Draft ready'), estimate: say('Estimasi', 'Estimate'), sufficient: say('Stok cukup', 'Enough stock'),
  blocked: say('Perlu penyesuaian', 'Needs a change'), clarify: say('Menunggu jawaban', 'Waiting for your answer')
};

// Layar ponsel, tegak (satu kolom) atau mendatar (pendek), tidak memuat chat dan rencana sekaligus.
function goalSmallScreen() {
  return get('device-viewport').clientWidth <= 740 || window.innerHeight <= 500;
}

function revealGoalResult(status, simulateDisruption) {
  if (!goalSmallScreen()) return;
  window.stoksiapWorkspace?.cancelAlignment?.();
  if (status === 'clarify') {
    get('goal-chat').scrollIntoView({ block: 'start', behavior: 'instant' });
    revealGoalReply();
    return;
  }
  const replanned = simulateDisruption && !get('goal-replan').hidden;
  if (replanned) showGoalReplan('instant');
  else showGoalPlan('instant');
  // Jika kartunya lebih tinggi dari layar, utamakan tombol persetujuan.
  const approve = get(replanned ? 'goal-replan-approve' : 'goal-approve');
  if (!approve.hidden) approve.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

// Di ponsel, chat digeser seperlunya supaya jawaban baru tidak tertutup header atau menu bawah.
function revealGoalReply() {
  if (goalSmallScreen()) get('goal-thread').scrollIntoView({ block: 'nearest', behavior: 'instant' });
}

function showGoalPlan(behavior = 'auto') {
  const plan = get('goal-plan');
  plan.focus({ preventScroll: true });
  plan.scrollIntoView({ block: 'start', behavior });
}

// Kemajuan ditandai dari keadaan rencana: pesan, lalu stok dan biaya, lalu persetujuan.
function renderGoalProgress() {
  const finished = goalApproved || (activeGoal && goalShown?.result.status === 'sufficient');
  const stage = finished ? 3 : goalOption ? 2 : activeGoal ? 1 : 0;
  [...(get('goal-steps').children ?? [])].forEach((item, index) => {
    item.toggleAttribute('data-done', index < stage);
    if (index === stage) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });
  const inbox = !goalSampleLoaded || !activeGoal ? 'new' : finished ? 'done' : 'active';
  get('goal-inbox').dataset.state = inbox;
  get('goal-example').hidden = inbox !== 'new';
  get('goal-inbox-label').textContent = { new: say('Pesan masuk', 'Incoming message'), active: say('Sedang diproses', 'In progress'), done: goalApproved ? say('Disetujui', 'Approved') : say('Selesai', 'Done') }[inbox];
}

function renderGoalApproval() {
  renderGoalProgress();
  const canApprove = Boolean(goalOption && !goalApproved);
  const replanVisible = !get('goal-replan').hidden;
  const reviewing = canApprove && goalReapprovalRequired;
  const status = get('goal-plan-status');
  const summary = get('goal-chat-result');
  const state = reviewing ? 'review' : summary.dataset.outcome;
  const label = goalApproved ? say('Draf disetujui', 'Draft approved') : reviewing ? say('Perlu disetujui ulang', 'Needs approval again') : (goalOutcomeLabels[state] || '');
  status.hidden = !label || reviewing;
  status.textContent = label;
  summary.dataset.state = state || '';
  get('goal-chat-result-status').textContent = label;
  const summaryLink = get('goal-chat-result-link');
  summaryLink.setAttribute('href', replanVisible ? '#goal-replan' : '#goal-plan');
  summaryLink.textContent = replanVisible ? say('Lihat perubahan', 'View changes') : say('Lihat rincian', 'View details');
  get('goal-plan-review').hidden = !reviewing;
  get('goal-replan-review').hidden = !replanVisible || !reviewing;
  get('goal-approve').hidden = !canApprove;
  get('goal-approve').textContent = reviewing ? say('Setujui draf baru', 'Approve new draft') : say('Setujui draf', 'Approve draft');
  get('goal-download').hidden = !goalApproved;
  get('goal-plan-approval-note').hidden = !canApprove || replanVisible;
  get('goal-replan-approve').hidden = !replanVisible || !canApprove;
  get('goal-replan-approval-note').hidden = !replanVisible || !canApprove;
  get('goal-replan-approved').hidden = !replanVisible || !goalApproved;
  get('goal-replan-download').hidden = !replanVisible || !goalApproved;
  for (const id of ['goal-order-open', 'goal-replan-order-open']) get(id).hidden = !goalApproved || !goalOrderId || (id === 'goal-replan-order-open' && !replanVisible);
  if (!replanVisible || !goalApproved) {
    get('goal-replan-download-status').textContent = '';
    get('goal-replan-restart').hidden = true;
  }
}

function goalChatLine(role, content, remember = true) {
  const chat = get('goal-dialogue');
  const bubble = document.createElement('p');
  bubble.className = 'goal-bubble';
  bubble.dataset.role = role;
  const speaker = document.createElement('span');
  speaker.className = 'sr-only';
  speaker.textContent = role === 'user' ? say('Kamu: ', 'You: ') : 'StokSiap: ';
  bubble.append(speaker, content);
  chat.append(bubble);
  const thread = get('goal-thread');
  // Jawaban yang lebih tinggi dari ruang chat ditampilkan dari awalnya, karena intinya ada di kalimat pertama.
  const tall = role === 'assistant' && get('goal-stock-choices').hidden && bubble.offsetHeight > thread.clientHeight - 20;
  thread.scrollTop = tall ? bubble.offsetTop - 10 : thread.scrollHeight;
  if (remember) goalHistory = [...goalHistory.slice(-7), { role, content }];
  return bubble;
}

function clearGoal() {
  activeGoal = null;
  goalOption = null;
  goalPrevious = null;
  goalPreviousEstimate = false;
  goalApproved = false;
  goalReapprovalRequired = false;
  goalSampleLoaded = false;
  goalTurn = 0;
  goalHistory = [];
  goalFocus = null;
  goalPendingMessage = null;
  goalBasePortions = null;
  goalDraftSnapshot = null;
  goalShown = null;
  goalOrderId = null;
  goalOrderRequest = null;
  get('goal-orders-status').hidden = true;
  get('goal-orders-retry').hidden = true;
  renderGoalOrders();
  get('goal-stock-choices').hidden = true;
  get('goal-dialogue').replaceChildren();
  goalChatLine('assistant', goalHello, false);
  get('goal-activity').replaceChildren();
  get('goal-activity').hidden = true;
  get('goal-activity-idle').hidden = false;
  get('goal-activity-state').textContent = say('Siap', 'Ready');
  get('goal-replan').hidden = true;
  get('goal-replan-jump').hidden = true;
  get('goal-chat-result').hidden = true;
  delete get('goal-chat-result').dataset.outcome;
  renderGoalApproval();
  goalMetrics(cart);
  get('goal-idle').hidden = false;
  get('goal-outcome').hidden = true;
  get('goal-provider').hidden = true;
  get('goal-materials').open = false;
  get('goal-chat-suggestions').hidden = true;
  get('goal-reset').hidden = true;
  get('goal-base').textContent = say('Pesanan dan stok dapur saat ini', 'Current kitchen order and stock');
  get('goal-message').value = '';
  get('goal-message').placeholder = goalPlaceholder;
  get('goal-input-label').textContent = say('Pesanmu', 'Your message');
  goalStatus('');
}

const goalCutOff = say('Respons agen terputus atau tidak lengkap.', 'The agent response was cut off or incomplete.');

async function readGoalEvents(response, onEvent) {
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw goalRequestError(error?.error || say('Server belum bisa menerima pesan.', 'The server cannot take messages right now.'), response.status === 429 || response.status >= 500);
  }
  const reader = response.body?.getReader();
  if (!reader) throw goalRequestError(say('Respons server belum diterima.', 'The server has not responded yet.'));
  const decoder = new TextDecoder();
  let pending = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      pending += decoder.decode(value, { stream: !done });
      const lines = pending.split('\n');
      pending = lines.pop();
      if (done && pending.trim()) lines.push(pending);
      for (const line of lines) {
        if (!line.trim()) continue;
        let event;
        try { event = JSON.parse(line); }
        catch { throw goalRequestError(goalCutOff); }
        if (!event || typeof event.type !== 'string') throw goalRequestError(say('Format respons agen tidak lengkap.', 'The agent sent an incomplete response.'));
        onEvent(event);
      }
      if (done) break;
    }
  } finally { reader.releaseLock(); }
}

function goalStockChat(result) {
  const packLabel = result.packBasis === 'overBudget' ? say('Opsi di atas anggaran', 'Over-budget option:')
    : result.packBasis === 'late' ? say('Opsi lewat tenggat', 'Late option:') : say('Perlu beli', 'To buy:');
  return (result.stockBreakdown ?? []).map(({ ingredient, stock, shortage, assumed, packs }) => {
    const item = pantry[ingredient];
    const measure = (amount) => `${number.format(amount)} ${unitName(item.base)}`;
    let packageLine = say('Jumlah kemasan belum diketahui.', 'The number of packs is not known yet.');
    if (packs?.length === 0) packageLine = say('Tidak perlu beli.', 'Nothing to buy.');
    else if (packs?.length) {
      const sizes = new Map();
      for (const { packs: count, packSize } of packs) sizes.set(packSize, (sizes.get(packSize) || 0) + count);
      const labels = [...sizes].map(([size, count]) => `${number.format(count)} × ${measure(size)}`);
      packageLine = `${packLabel} ${labels.join(' + ')}.`;
    }
    const stockLine = `${assumed ? say('asumsi stok', 'assumed stock') : say('stok', 'stock')} ${measure(stock)}`;
    const shortageLine = shortage > 0 ? `${say('kurang', 'short')} ${measure(shortage)}` : say('stok cukup', 'enough stock');
    return `${itemName(item)}: ${stockLine}, ${shortageLine}. ${packageLine}`;
  }).join('\n\n');
}

function renderGoal(result) {
  goalShown = { result, previous: goalPrevious, previousEstimate: goalPreviousEstimate, snapshot: goalDraftSnapshot };
  activeGoal = result.state;
  goalMetrics(activeGoal.cart, activeGoal.budget, activeGoal.deadline);
  renderGoalReplan(result);
  const estimated = result.status === 'estimate';
  const outcome = estimated ? result.projectedStatus : result.status;
  const draft = outcome === 'draft';
  const provider = get('goal-provider');
  provider.textContent = estimated ? say('Estimasi belanja', 'Shopping estimate') : result.provider === 'groq' ? say('Dikerjakan agen AI', 'Handled by the AI agent')
    : result.provider === 'hybrid' ? say('Dibaca AI · dihitung StokSiap', 'Read by AI · calculated by StokSiap') : say('Perhitungan StokSiap', 'Calculated by StokSiap');
  provider.hidden = false;
  const chatResult = get('goal-chat-result');
  chatResult.dataset.outcome = result.status;
  chatResult.hidden = result.status === 'clarify';
  get('goal-receipt').toggleAttribute('data-draft', draft);
  for (const id of ['goal-vendor-label', 'goal-total-block', 'goal-receipt-meta']) get(id).hidden = !draft;
  const title = get('goal-result-title');
  const detail = get('goal-result-detail');
  const assumedStock = get('goal-stock-assumption');
  const confirmedStock = get('goal-stock-confirmed');
  const lastStock = activeGoal.lastStock;
  const lastAmount = lastStock ? activeGoal.stock[lastStock] : null;
  assumedStock.hidden = !estimated;
  if (estimated) {
    const assumed = listText(result.assumptions.map((id) => amountOf(0, pantry[id])));
    assumedStock.textContent = say(`Asumsi stok ${assumed}.`, `Assumes ${assumed} in stock.`);
  }
  confirmedStock.hidden = estimated || outcome === 'clarify' || lastAmount == null;
  if (!confirmedStock.hidden) {
    const item = pantry[lastStock];
    confirmedStock.textContent = `${say(`Stok ${itemInText(item)} yang dipakai`, `Stock used for ${itemInText(item)}:`)} ${quantity(lastAmount, item)}${item.factor > 1 && lastAmount > 0 ? ` (${number.format(lastAmount)} ${item.base})` : ''}.`;
  }
  const items = get('goal-result-items');
  items.replaceChildren();
  const needs = get('goal-need-items');
  needs.replaceChildren();
  for (const { ingredient: id, amount } of result.requirements ?? []) {
    const item = document.createElement('li');
    item.textContent = `${itemName(pantry[id])} ${quantity(amount, pantry[id])}`;
    needs.append(item);
  }
  get('goal-need').hidden = !needs.childElementCount;
  const portions = Object.values(activeGoal.cart).reduce((sum, count) => sum + count, 0);
  const awaiting = activeGoal.awaiting;
  const ingredient = awaiting?.kind === 'stock' ? pantry[awaiting.ingredient] : null;
  const portionMenu = awaiting?.kind === 'portions' ? menus.find(({ id }) => id === awaiting.menuId) : null;
  const carrotQuestion = (result.status === 'clarify' || estimated) && awaiting?.kind === 'stock' && awaiting.ingredient === 'carrot';
  if (portions) get('goal-base').textContent = `${portionCount(portions)}${goalSampleLoaded ? say(' · Pesanan KT-080', ' · Order KT-080') : ''}`;
  let chatReply;
  get('goal-disrupt').hidden = true;
  if (draft) {
    const option = result.option;
    if (!estimated) goalOption = option;
    const vendors = option.supplierIds.map((id) => purchaseSupplier(id).name).join(' + ');
    title.textContent = vendors;
    get('goal-total').textContent = rupiah.format(option.total);
    get('goal-arrival').textContent = clockTime(option.arrival);
    get('goal-budget-left').textContent = rupiah.format(activeGoal.budget - option.total);
    const delta = goalPrevious && goalPrevious.total !== option.total ? ` ${option.total > goalPrevious.total ? say('Naik', 'Up') : say('Turun', 'Down')} ${rupiah.format(Math.abs(option.total - goalPrevious.total))} ${goalPreviousEstimate ? say('dari estimasi sebelumnya', 'from the previous estimate') : say('dari usulan sebelumnya', 'from the previous proposal')}.` : '';
    detail.textContent = delta.trim();
    const summary = `${vendors} · ${rupiah.format(option.total)} · ${say('Tiba', 'Arrives')} ${clockTime(option.arrival)}`;
    chatReply = estimated ? `${say('Estimasi belanja', 'Shopping estimate')}\n${summary}\n${say('Kirim stok asli untuk hitung ulang.', 'Send the real stock to recalculate.')}`
      : `${say('Draf siap untuk', 'Draft ready for')} ${portionCount(portions)}.\n${summary}.${delta}`;
    if (!estimated && goalSampleLoaded && !activeGoal.unavailable.includes('pasar-pagi') && option.supplierIds.includes('pasar-pagi')) get('goal-disrupt').hidden = false;
    for (const line of option.lines) {
      const item = document.createElement('li');
      item.textContent = `${itemName(pantry[line.ingredient])} ${quantity(line.amount, pantry[line.ingredient])} · ${purchaseSupplier(line.supplierId).name}`;
      items.append(item);
    }
    goalPrevious = option;
    goalPreviousEstimate = estimated;
  } else if (outcome === 'clarify') {
    title.textContent = estimated ? say('Perkiraan kebutuhan bahan', 'Estimated ingredient needs') : say('Butuh jawabanmu', 'Your answer is needed');
    detail.textContent = result.question;
    chatReply = estimated ? `${say('Perkiraan kebutuhan sudah dihitung.', 'The estimated needs are ready.')} ${result.question}`
      : carrotQuestion ? say('Berapa stok wortel di dapur sekarang?', 'How much carrot stock is in the kitchen right now?') : result.question;
  } else if (outcome === 'sufficient') {
    title.textContent = say('Stok cukup', 'Enough stock');
    detail.textContent = say(`Stok dapur mencukupi pesanan ${portions} porsi.`, `The kitchen stock covers all ${portionCount(portions)}.`);
    chatReply = say(`Stok dapur cukup untuk ${portions} porsi. Untuk pesanan ini kamu belum perlu belanja bahan.`,
      `The kitchen stock is enough for ${portionCount(portions)}. You do not need to buy ingredients for this order.`);
  } else {
    title.textContent = say('Belum ada opsi yang sesuai', 'No option fits yet');
    detail.textContent = result.cheapestOnTime
      ? say(`Opsi termurah yang tiba tepat waktu membutuhkan ${rupiah.format(result.cheapestOnTime.total)}. Anggaran saat ini ${rupiah.format(activeGoal.budget)}.`,
        `The cheapest option that arrives on time costs ${rupiah.format(result.cheapestOnTime.total)}. The current budget is ${rupiah.format(activeGoal.budget)}.`)
      : result.later ? say(`Opsi yang bisa memenuhi kebutuhan paling cepat dalam pilihan ini tiba ${clockTime(result.later.arrival)} dengan biaya ${rupiah.format(result.later.total)}.`,
        `The earliest option that covers the needs arrives at ${clockTime(result.later.arrival)} and costs ${rupiah.format(result.later.total)}.`)
        : say('Kapasitas pemasok yang tersedia belum mencukupi kebutuhan.', 'The available suppliers do not have enough capacity for this order.');
    chatReply = estimated ? `${detail.textContent} ${say('Kirim stok asli agar aku bisa menghitung ulang.', 'Send the real stock so I can recalculate.')}` : detail.textContent;
  }
  get('goal-chat-result-detail').textContent = draft
    ? `${portionCount(portions)} · ${rupiah.format(result.option.total)} · ${say('Tiba', 'Arrives')} ${clockTime(result.option.arrival)}`
    : outcome === 'blocked' ? title.textContent : portionCount(portions);
  detail.hidden = !detail.textContent;
  renderGoalApproval();
  get('goal-buy').hidden = !items.childElementCount;
  get('goal-materials').hidden = confirmedStock.hidden && !needs.childElementCount && !items.childElementCount;
  get('goal-materials-label').textContent = needs.childElementCount ? say(`Rincian ${number.format(needs.childElementCount)} bahan`, `Details for ${countOf(needs.childElementCount, 'ingredient')}`)
    : say('Rincian bahan', 'Ingredient details');
  get('goal-outcome').hidden = false;
  get('goal-chat-suggestions').hidden = result.status !== 'draft';
  get('goal-stock-choices').hidden = !carrotQuestion && !result.stockChoices;
  get('goal-stock-empty').hidden = carrotQuestion;
  get('goal-stock-zero').hidden = !carrotQuestion;
  get('goal-stock-quarter').hidden = !carrotQuestion;
  get('goal-stock-unknown').hidden = estimated;
  get('goal-stock-help').hidden = estimated;
  get('goal-idle').hidden = true;
  // Angka porsi diambil dari pesanan yang tersimpan, jadi selalu sesuai dengan perubahan yang diterapkan.
  const changes = (result.orderChanges ?? []).map(({ menuId, before, after }) => `${menuName(menus.find(({ id }) => id === menuId))} ${number.format(before)} → ${number.format(after)}`);
  if (changes.length) chatReply = `${changes.join(', ')} ${say('porsi', 'portions')}.\n${chatReply}`;
  if (result.notice) chatReply = `${result.notice}\n${chatReply}`;
  const stockChat = goalStockChat(result);
  goalChatLine('assistant', stockChat ? `${chatReply}\n\n${stockChat}` : chatReply).dataset.summary = '';
  const prompts = {
    stock: ingredient ? [say(`Stok ${itemInText(ingredient)} saat ini`, `Current stock of ${itemInText(ingredient)}`), `${say('Misalnya:', 'For example:')} ${stockExample(ingredient)}`] : null,
    portions: portionMenu ? [awaiting.operation === 'subtract' ? say(`Jumlah porsi ${portionMenu.name} yang akan dikurangi`, `Portions of ${portionMenu.en} to remove`)
      : say(`Jumlah porsi ${portionMenu.name} yang akan ditambah`, `Portions of ${portionMenu.en} to add`), say('Misalnya: 5 porsi', 'For example: 5 portions')] : null,
    budget: [say('Anggaran maksimal', 'Maximum budget'), say('Misalnya: Rp120.000', 'For example: Rp120,000')],
    deadline: [say('Batas waktu tiba', 'Arrival deadline'), say('Misalnya: 07.00', 'For example: 7:00 a.m.')]
  };
  const [label, placeholder] = estimated || outcome === 'clarify' ? prompts[awaiting?.kind] ?? [say('Jawaban untuk agen', 'Answer for the agent'), say('Ketik jawabanmu di sini.', 'Type your answer here.')]
    : [say('Pesanmu', 'Your message'), say('Tanya stok atau draf belanja…', 'Ask about stock or the shopping draft…')];
  get('goal-input-label').textContent = label;
  get('goal-message').placeholder = placeholder;
}

// Percakapan dan rencana ikut terbawa saat halaman dimuat ulang untuk mengganti bahasa.
function goalToCarry() {
  const chat = [...get('goal-dialogue').children].slice(1).filter((bubble) => bubble !== goalPendingMessage?.bubble);
  // Ringkasan rencana terakhir ditulis lagi dalam bahasa yang baru.
  if (chat.at(-1)?.hasAttribute('data-summary')) chat.pop();
  return {
    chat: chat.map((bubble) => ({ role: bubble.dataset.role, content: bubble.lastChild.data, lang: bubble.lang || appLanguage })),
    plan: activeGoal && goalShown ? { ...goalShown, state: activeGoal, basePortions: goalBasePortions, sample: goalSampleLoaded, approved: goalApproved, reapproval: goalReapprovalRequired, orderId: goalOrderId } : null
  };
}

function restoreGoal({ chat, plan }) {
  for (const { role, content, lang } of chat) goalChatLine(role, content).lang = lang;
  if (plan) restoreGoalPlan(plan);
  get('goal-reset').hidden = !chat.length && !plan;
}

function restoreGoalPlan({ result, state, previous, previousEstimate, snapshot, basePortions, sample, approved, reapproval, orderId }) {
  for (const item of [result, result.state, state]) {
    const key = item === result ? 'question' : 'pendingQuestion';
    if (item[key]) item[key] = questionFor(state.awaiting, state.cart) || item[key];
  }
  [goalPrevious, goalPreviousEstimate, goalDraftSnapshot, goalBasePortions, goalSampleLoaded] = [previous, previousEstimate, snapshot, basePortions, sample];
  renderGoal(result);
  activeGoal = state;
  goalApproved = Boolean(approved && goalOption);
  goalReapprovalRequired = reapproval;
  goalOrderId = orderId ?? null;
  renderGoalApproval();
}

async function submitGoal(event) {
  event.preventDefault();
  if (goalRunning) return;
  const input = get('goal-message');
  const retry = event.submitter?.id === 'goal-retry' ? goalPendingMessage : null;
  const simulateDisruption = retry?.simulateDisruption ?? (event.submitter?.id === 'goal-disrupt');
  const message = retry?.text ?? (simulateDisruption ? say('Pasar Pagi baru saja kehabisan stok. Susun ulang rencana dengan batas yang sama.', 'Pasar Pagi just ran out of stock. Replan within the same limits.')
    : normalizeGoalMessage(input.value));
  if (!message) { goalStatus(say('Tulis tujuan atau jawab pertanyaan agen.', 'Write a request or answer the agent’s question.')); return; }
  const stock = activeGoal ? null : goalSampleLoaded ? starterStock : readStock(true);
  if (!activeGoal && !stock) { goalStatus(say('Periksa stok dapur sebelum menjalankan agen.', 'Check the kitchen stock before running the agent.')); return; }
  const history = goalHistory;
  input.value = message;
  if (goalPendingMessage?.text !== message) goalPendingMessage = { text: message, bubble: goalChatLine('user', message, false) };
  goalPendingMessage.simulateDisruption = simulateDisruption;
  delete goalPendingMessage.bubble.dataset.failed;
  goalRunning = true;
  get('goal-activity-state').textContent = say('Berjalan', 'Running');
  input.readOnly = true;
  const controls = ['goal-run', 'goal-example', 'goal-reset', 'goal-inbox-start', 'goal-retry', 'goal-ask-quantity', 'goal-ask-supplier', 'goal-approve', 'goal-disrupt', 'goal-download', 'goal-replan-approve', 'goal-replan-download', 'goal-replan-restart', 'goal-stock-empty', 'goal-stock-zero', 'goal-stock-quarter', 'goal-stock-unknown', 'language-id', 'language-en'];
  for (const id of controls) get(id).disabled = true;
  get('goal-reset').hidden = false;
  goalStatus(say('Agen sedang memproses…', 'The agent is working…'));
  let result;
  let planChanged = false;
  try {
    const payload = activeGoal ? { message, history, focus: goalFocus, state: activeGoal } : { message, history, cart: goalSampleLoaded ? scenarios[80] : cart, stock };
    const response = await fetch(agentRoute('/api/tujuan'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(54000) });
    await readGoalEvents(response, (event) => {
      if (event.type === 'start') goalLog(`${say('Putaran', 'Round')} ${++goalTurn}`);
      if (event.type === 'step') goalLog(event.step);
      if (event.type === 'result') result = event.result;
      if (event.type === 'error') throw goalRequestError(event.error, event.retryable !== false);
    });
    if (!result?.state || !['draft', 'blocked', 'clarify', 'sufficient', 'answer', 'estimate'].includes(result.status)) throw goalRequestError(goalCutOff);
    get('goal-activity-state').textContent = { ...goalOutcomeLabels, blocked: say('Ada kendala', 'Limit not met'), answer: say('Jawaban siap', 'Answer ready'), estimate: say('Estimasi siap', 'Estimate ready') }[result.status];
    goalHistory = [...goalHistory.slice(-7), { role: 'user', content: message }];
    goalPendingMessage = null;
    if (result.status === 'answer') {
      // Pertanyaan yang sudah dibatalkan tidak ikut terkirim lagi di pesan berikutnya.
      if (activeGoal && sameGoalPlanInputs(activeGoal, result.state)) activeGoal = result.state;
      goalFocus = result.focus ?? goalFocus;
      goalChatLine('assistant', result.text);
    }
    else if (result.status === 'clarify' && goalOption && sameGoalPlanInputs(activeGoal, result.state)) {
      activeGoal = result.state;
      goalChatLine('assistant', result.question);
    }
    else {
      if (goalBasePortions === null) goalBasePortions = Object.values(payload.state?.cart || payload.cart).reduce((sum, count) => sum + count, 0);
      goalReapprovalRequired ||= goalApproved;
      replaceGoalOrder();
      goalOption = null;
      goalApproved = false;
      goalFocus = null;
      renderGoal(result);
      planChanged = true;
    }
    input.value = '';
    const fallback = goalFallbackNotes[result.fallback];
    if (fallback) goalLog({ name: 'mode_cadangan', detail: fallback, level: 'warning' });
    goalStatus(fallback ? say('Mode cadangan aktif. Jawaban chat bisa lebih terbatas.', 'Backup mode is on. Chat answers may be more limited.') : '');
    if (planChanged) revealGoalResult(result.status, simulateDisruption);
    else revealGoalReply();
  } catch (error) {
    get('goal-activity-state').textContent = say('Kirim ulang', 'Try again');
    if (goalPendingMessage) goalPendingMessage.bubble.dataset.failed = '';
    const timedOut = error.name === 'TimeoutError';
    const disconnected = !navigator.onLine || error.name === 'TypeError' || error.name === 'AbortError';
    const message = timedOut ? say('Waktu tunggu agen habis.', 'The agent took too long to answer.')
      : disconnected ? say('Koneksi ke server terputus. Periksa koneksi lalu coba lagi.', 'Lost connection to the server. Check your connection and try again.') : error.message;
    const preserved = goalOption ? say('Pesan dan draf sebelumnya masih ada.', 'Your message and the previous draft are still here.') : say('Pesan masih ada.', 'Your message is still here.');
    goalStatus(`${message} ${preserved}`, timedOut || disconnected || error.retryable === true);
  } finally {
    goalRunning = false;
    input.readOnly = false;
    for (const id of controls) get(id).disabled = false;
  }
}

function goalFollowUp(message) {
  get('goal-message').value = message;
  get('goal-form').requestSubmit();
}

function showGoalReplan(behavior = 'auto') {
  const panel = get('goal-replan');
  if (!panel.getClientRects().length) return;
  panel.focus({ preventScroll: true });
  panel.scrollIntoView({ block: 'start', behavior });
}

function approveGoal(downloadId) {
  if (!goalOption || goalApproved || goalRunning) return;
  goalApproved = true;
  goalReapprovalRequired = false;
  renderGoalApproval();
  get(downloadId).focus({ preventScroll: true });
  createGoalOrder();
}

function savedGoalOrders() {
  try {
    const orders = JSON.parse(localStorage.getItem(stockOwnerKey(goalOrdersKey)));
    return Array.isArray(orders) ? orders.filter((order) => /^PO-\d{6}-[0-9A-F]{5}$/.test(order?.id) && Array.isArray(order.suppliers)).slice(0, 10) : [];
  } catch { return []; }
}

let goalOrders = savedGoalOrders();

function updateGoalOrders(orders) {
  goalOrders = orders.slice(0, 10);
  try { localStorage.setItem(stockOwnerKey(goalOrdersKey), JSON.stringify(goalOrders)); }
  catch { /* Pesanan tetap terlihat sampai halaman ditutup. */ }
  renderGoalOrders();
}

const changeGoalOrder = (id, change) => updateGoalOrders(goalOrders.map((order) => order.id === id ? { ...order, ...change } : order));

// Rencana yang berubah setelah disetujui membatalkan pesanan lamanya, supaya tidak terkirim dua kali.
function replaceGoalOrder() {
  goalOrderRequest = null;
  get('goal-orders-status').hidden = true;
  get('goal-orders-retry').hidden = true;
  if (!goalOrderId) return;
  changeGoalOrder(goalOrderId, { status: 'replaced' });
  goalOrderId = null;
}

function renderGoalOrders() {
  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const labels = { ready: say('Siap dikirim', 'Ready to send'), opened: say('Pesan dibuka', 'Message opened'), replaced: say('Diganti', 'Replaced') };
  get('goal-orders-list').replaceChildren(...goalOrders.map((order) => {
    const item = element('li', 'goal-order');
    const status = Object.hasOwn(labels, order.status) ? order.status : 'ready';
    item.dataset.status = status;
    const head = element('div', 'goal-order-head');
    head.append(element('strong', '', order.id), element('span', 'goal-order-state', labels[status]));
    item.append(head, element('p', 'purchase-note', `${order.suppliers.map(({ name }) => name).join(' + ')} · ${rupiah.format(order.total)} · ${say('Tiba', 'Arrives')} ${clockTime(order.arrival)} · ${portionCount(order.portions)}`));
    if (status === 'replaced') {
      if (order.opened) item.append(element('p', 'purchase-note goal-order-note', say('Kalau pesannya sudah terkirim, kabari pemasok bahwa pesanan ini batal.', 'If the message was sent, tell the supplier this order is cancelled.')));
      return item;
    }
    for (const supplier of order.suppliers) {
      const details = element('details');
      details.append(element('summary', '', say(`Pesan untuk ${supplier.name}`, `Message for ${supplier.name}`)), element('pre', 'goal-order-message', supplier.message));
      const actions = element('div', 'goal-order-actions');
      const send = element('a', 'button primary', say(`Kirim ke ${supplier.name}`, `Send to ${supplier.name}`));
      send.href = `https://wa.me/?text=${encodeURIComponent(supplier.message)}`;
      send.target = '_blank';
      send.rel = 'noopener noreferrer';
      send.setAttribute('aria-label', say(`Kirim ke ${supplier.name} lewat WhatsApp`, `Send to ${supplier.name} on WhatsApp`));
      send.addEventListener('click', () => setTimeout(() => changeGoalOrder(order.id, { status: 'opened', opened: true }), 0));
      const copy = element('button', 'button outline', say('Salin pesan', 'Copy message'));
      copy.type = 'button';
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(supplier.message); copy.textContent = say('Tersalin', 'Copied'); }
        catch { details.open = true; copy.textContent = say('Salin dari teks di atas', 'Copy from the text above'); }
      });
      actions.append(send, copy);
      item.append(details, actions);
    }
    return item;
  }));
  get('goal-orders').hidden = !goalOrders.length && get('goal-orders-status').hidden;
}

async function createGoalOrder() {
  const option = goalOption;
  if (!goalApproved || !option || goalOrderId) return;
  const requestId = goalOrderRequest ??= Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const note = get('goal-orders-status');
  const current = () => goalOrderRequest === requestId;
  get('goal-orders-retry').hidden = true;
  note.textContent = say('Membuat pesanan pembelian…', 'Creating the purchase order…');
  note.hidden = false;
  renderGoalOrders();
  try {
    const response = await fetch(agentRoute('/api/pesanan'), { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: true, requestId, state: activeGoal, optionId: option.id, total: option.total }), signal: AbortSignal.timeout(15000) });
    const result = await response.json();
    if (!response.ok) throw goalRequestError(result.error || goalCutOff);
    // Rencana sudah berubah selagi menunggu: jangan tampilkan pesanan untuk draf lama.
    if (!current()) return;
    goalOrderId = result.order.id;
    note.hidden = true;
    for (const step of result.steps) goalLog(step);
    updateGoalOrders([{ ...result.order, status: 'ready' }, ...goalOrders.filter(({ id }) => id !== result.order.id)]);
    renderGoalApproval();
    goalChatLine('assistant', say(`Draf disetujui. Pesanan ${result.order.id} sudah dibuat dan pesannya siap kamu kirim ke ${result.order.suppliers.map(({ name }) => name).join(' dan ')}.`,
      `Draft approved. Order ${result.order.id} is created and the message is ready for you to send to ${result.order.suppliers.map(({ name }) => name).join(' and ')}.`));
  } catch (error) {
    if (!current()) return;
    const reason = ['TypeError', 'TimeoutError', 'AbortError', 'SyntaxError'].includes(error.name) ? say('Server belum bisa dihubungi.', 'The server could not be reached.') : error.message;
    note.textContent = say(`Pesanan pembelian belum dibuat. ${reason} Draf dan CSV tetap tersedia.`, `The purchase order was not created. ${reason} The draft and CSV are still available.`);
    get('goal-orders-retry').hidden = false;
    renderGoalOrders();
  }
}

function downloadGoal() {
  if (!goalApproved || !goalOption || goalRunning) return;
  const url = URL.createObjectURL(new Blob(['\uFEFF', purchaseCsv(goalOption)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = say('StokSiap-Draf-Agen.csv', 'StokSiap-Agent-Draft.csv');
  link.click();
  if (!get('goal-replan').hidden) {
    get('goal-replan-download-status').textContent = say('Unduhan CSV dimulai.', 'CSV download started.');
    get('goal-replan-restart').hidden = false;
  }
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadGoalExample() {
  clearGoal();
  goalSampleLoaded = true;
  get('goal-message').value = goalSample;
  goalMetrics(scenarios[80]);
  get('goal-base').textContent = say('80 porsi · Pesanan KT-080', '80 portions · Order KT-080');
  get('goal-reset').hidden = false;
}

function startIncomingOrder(autoSend) {
  if (goalRunning) return;
  loadGoalExample();
  get('goal-guide').open = false;
  if (window.stoksiapWorkspace) window.stoksiapWorkspace.show('tujuan');
  else get('tujuan').scrollIntoView({ block: 'start', behavior: 'instant' });
  if (autoSend) {
    get('tujuan').focus({ preventScroll: true });
    get('goal-form').requestSubmit();
  } else get('goal-run').focus({ preventScroll: true });
}

if (get('goal-form')) {
  get('goal-form').addEventListener('submit', submitGoal);
  get('goal-message').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!goalRunning && get('goal-message').value.trim()) get('goal-form').requestSubmit();
  });
  get('goal-example').addEventListener('click', loadGoalExample);
  get('goal-inbox-start').addEventListener('click', () => startIncomingOrder(true));
  const opening = typeof location === 'undefined' ? null : new URLSearchParams(location.search);
  // Tautan lama ?demo=90 tetap dikenali.
  if (opening?.get('mulai') === 'kt-080' || opening?.get('demo') === '90') {
    document.addEventListener('DOMContentLoaded', () => {
      // Hapus penanda agar muat ulang tidak mengirim pesan itu lagi.
      const address = new URL(location.href);
      for (const key of ['mulai', 'demo']) address.searchParams.delete(key);
      try { history.replaceState(null, '', address); } catch { /* Agen tetap berjalan dari berkas lokal. */ }
      startIncomingOrder(true);
    }, { once: true });
  }
  get('goal-orders-retry').addEventListener('click', createGoalOrder);
  for (const id of ['goal-order-open', 'goal-replan-order-open']) get(id).addEventListener('click', (event) => {
    event.preventDefault();
    get('goal-orders').focus({ preventScroll: true });
    get('goal-orders').scrollIntoView({ block: 'start' });
  });
  if (goalOrders.length) renderGoalOrders();
  get('goal-replan-restart').addEventListener('click', () => startIncomingOrder(document.documentElement.dataset.view === 'android'));
  get('goal-reset').addEventListener('click', () => { clearGoal(); get('goal-message').focus(); });
  get('goal-stock-empty').addEventListener('click', () => goalFollowUp(say('Habis', 'None left')));
  get('goal-stock-zero').addEventListener('click', () => goalFollowUp('0 kg'));
  get('goal-stock-quarter').addEventListener('click', () => goalFollowUp(say('0,25 kg', '0.25 kg')));
  get('goal-stock-unknown').addEventListener('click', () => goalFollowUp(say('Belum dicek', 'Not checked yet')));
  get('goal-ask-quantity').addEventListener('click', () => {
    const line = goalOption?.lines[0];
    const name = line && itemInText(pantry[line.ingredient]);
    if (line) goalFollowUp(say(`Kenapa jumlah ${name} yang dibeli berbeda dari jumlah yang kurang?`, `Why is the amount of ${name} to buy different from the shortage?`));
  });
  get('goal-ask-supplier').addEventListener('click', () => goalFollowUp(say('Ada pemasok lain yang memenuhi anggaran dan batas tiba?', 'Is there another supplier that fits the budget and arrival deadline?')));
  get('goal-replan-jump').addEventListener('click', () => showGoalReplan());
  get('goal-chat-result-link').addEventListener('click', (event) => {
    event.preventDefault();
    if (!get('goal-replan').hidden) showGoalReplan();
    else showGoalPlan();
  });
  get('goal-back-to-chat').addEventListener('click', (event) => {
    event.preventDefault();
    get('goal-chat').scrollIntoView({ block: 'start' });
    get('goal-thread').focus({ preventScroll: true });
  });
  for (const [approveId, downloadId] of [['goal-approve', 'goal-download'], ['goal-replan-approve', 'goal-replan-download']]) {
    get(approveId).addEventListener('click', () => approveGoal(downloadId));
    get(downloadId).addEventListener('click', downloadGoal);
  }
  if (carriedOver?.goal) {
    try { restoreGoal(carriedOver.goal); }
    catch { clearGoal(); }
  }
  if (carriedOver?.goalText === true) loadGoalExample();
  else if (carriedOver?.goalText) get('goal-message').value = carriedOver.goalText;
}
