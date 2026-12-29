const goalMenuIds = menus.map(({ id }) => id);
const goalStockIds = Object.keys(pantry);
const goalSupplierPattern = `(?:${purchaseSuppliers.map(({ name }) => name).join('|')})`;
// "Berasku" dan "wortelnya" tetap terbaca sebagai nama bahan.
const goalItemPattern = (id) => new RegExp(`\\b${pantry[id].name}(?:nya|ku|mu)?\\b`, 'i');
const goalSupplierIds = purchaseSuppliers.map(({ id }) => id);
const goalString = { type: 'string' };
const goalInteger = { type: 'integer' };
const goalEnum = (values) => ({ type: 'string', enum: values });
const goalArray = (items) => ({ type: 'array', items });
const goalObject = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
const goalTopics = ['help', 'ingredients', 'suppliers', 'plan', 'acknowledgement', 'approval'];

// Keterangan alat mengikuti bahasa permintaan saat dikirim ke Groq.
function goalTool(name, description, parameters = goalObject({})) {
  return { type: 'function', function: { name, get description() { return say(...description); }, parameters } };
}

const goalTools = {
  update: goalTool('atur_tujuan', ['Terapkan semua perubahan yang tertulis dalam satu panggilan, atau isi question saja jika maksudnya tidak jelas.',
    'Apply every explicit change in one call, or fill in question only, in English, if the intended change is unclear.'], goalObject({
    changes: goalArray(goalObject({ menuId: goalEnum(goalMenuIds), operation: goalEnum(['add', 'subtract', 'set']), portions: goalInteger })),
    unknownStock: goalArray(goalEnum(goalStockIds)),
    stockUpdates: goalArray(goalObject({ ingredient: goalEnum(goalStockIds), quantity: goalInteger })),
    supplierChanges: goalArray(goalObject({ supplierId: goalEnum(goalSupplierIds), available: { type: 'boolean' } })),
    budget: goalInteger,
    deadline: goalString,
    priority: goalEnum(['cost', 'arrival']),
    discussion: goalObject({ topic: goalEnum(goalTopics) }),
    question: goalString
  }, [])),
  clarify: goalTool('minta_klarifikasi', ['Tanyakan satu hal yang belum jelas atau ringkas data yang perlu dilengkapi.', 'Ask about one unclear point in English, or summarize the data that is still missing.'], goalObject({ question: goalString })),
  compare: goalTool('bandingkan_pemasok', ['Bandingkan pemasok. Salin priority dari hasil pemeriksaan.', 'Compare suppliers. Copy priority from the check result.'], goalObject({ priority: goalEnum(['cost', 'arrival']) })),
  sufficient: goalTool('konfirmasi_stok_cukup', ['Konfirmasi bahwa stok mencukupi seluruh pesanan. Salin portions dari hasil pemeriksaan.', 'Confirm that stock covers the whole order. Copy portions from the check result.'], goalObject({ portions: goalInteger }))
};

function goalStockValue(id, value) {
  if (!Object.hasOwn(pantry, id) || (value !== null && (!Number.isInteger(value) || value < 0 || value > 5000 * pantry[id].factor))) {
    throw new RequestError(400, say('Nilai stok berada di luar rentang yang didukung.', 'The stock value is outside the supported range.'));
  }
  return value;
}

function goalConstraints(budget, deadline, priority) {
  if (budget !== null && (!Number.isInteger(budget) || budget < 1 || budget > 100000000)) throw new RequestError(400, say('Anggaran harus antara Rp1 dan Rp100.000.000.', 'The budget must be between Rp1 and Rp100,000,000.'));
  if (deadline !== null && (typeof deadline !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(deadline))) throw new RequestError(400, say('Gunakan batas tiba dalam format jam dan menit.', 'Give the arrival deadline in hours and minutes.'));
  if (!['cost', 'arrival'].includes(priority)) throw new RequestError(400, say('Prioritas belanja tidak valid.', 'The shopping priority is not valid.'));
  return { budget, deadline, priority };
}

function goalAwaiting(value, state) {
  if (value?.kind === 'stock' && goalStockIds.includes(value.ingredient)) {
    if (state.stock[value.ingredient] === null) return { kind: 'stock', ingredient: value.ingredient };
    if (value.recheck === true) return { kind: 'stock', ingredient: value.ingredient, recheck: true };
  }
  if (value?.kind === 'budget' && state.budget === null) return { kind: 'budget' };
  if (value?.kind === 'deadline') {
    const hour = Number.isInteger(value.hour) && value.hour >= 1 && value.hour <= 12 ? { hour: value.hour } : null;
    if (state.deadline === null) return { kind: 'deadline', ...(hour ?? (/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.event) ? { event: value.event } : {})) };
    if (hour && value.recheck === true) return { kind: 'deadline', ...hour, recheck: true };
  }
  if (value?.kind === 'portions' && state.pending && goalMenuIds.includes(value.menuId) && ['add', 'subtract'].includes(value.operation)) {
    return { kind: 'portions', menuId: value.menuId, operation: value.operation };
  }
  return null;
}

function validateGoalInput(body) {
  const written = typeof body?.message === 'string' ? normalizeGoalMessage(body.message) : '';
  if (!written || written.length > 1000) throw new RequestError(400, say('Tulis tujuan antara 1 dan 1.000 karakter.', 'Write a message between 1 and 1,000 characters.'));
  const prior = body.state;
  if (prior != null && !isRecord(prior)) throw new RequestError(400, say('Konteks tujuan tidak valid.', 'The plan context is not valid.'));
  const source = prior ?? body;
  if (!isRecord(source.stock)) throw new RequestError(400, say('Data stok tidak lengkap.', 'The stock data is incomplete.'));
  const unavailable = prior?.unavailable ?? [];
  if (!Array.isArray(unavailable) || unavailable.length > goalSupplierIds.length || unavailable.some((id) => !goalSupplierIds.includes(id))) throw new RequestError(400, say('Ketersediaan pemasok tidak valid.', 'The supplier availability is not valid.'));
  const state = {
    cart: validateCart(source.cart),
    stock: Object.fromEntries(goalStockIds.map((id) => [id, goalStockValue(id, source.stock[id] ?? null)])),
    ...goalConstraints(prior?.budget ?? null, prior?.deadline ?? null, prior?.priority ?? 'cost'),
    unavailable: [...new Set(unavailable)],
    pending: typeof prior?.pending === 'string' ? prior.pending.slice(0, 1000) : '',
    pendingQuestion: typeof prior?.pendingQuestion === 'string' ? prior.pendingQuestion.slice(0, 300) : '',
    pendingPortions: Object.fromEntries(goalMenuIds.flatMap((id) => {
      const count = prior?.pendingPortions?.[id];
      return Number.isInteger(count) && count >= 0 && count <= 2000 ? [[id, count]] : [];
    })),
    lastStock: goalStockIds.includes(prior?.lastStock) ? prior.lastStock : null,
    estimateStock: prior?.estimateStock === true,
    chosenOption: typeof prior?.chosenOption === 'string' && /^[1-9]\d?$/.test(prior.chosenOption) ? prior.chosenOption : null
  };
  state.awaiting = goalAwaiting(prior?.awaiting, state);
  if (prior && !Object.hasOwn(prior, 'awaiting') && !state.pending) {
    const unknown = planIngredients(state.cart, state.stock).filter(({ available }) => available === null);
    if (unknown.length === 1) state.awaiting = { kind: 'stock', ingredient: unknown[0].id };
  }
  const history = Array.isArray(body.history) ? body.history.slice(-8).flatMap((entry) => {
    if (!['user', 'assistant'].includes(entry?.role) || typeof entry.content !== 'string') return [];
    return [{ role: entry.role, content: entry.content.slice(0, 450) }];
  }) : [];
  const focus = typeof body.focus === 'string' && /^[1-9]\d?$/.test(body.focus) ? body.focus : null;
  // Aturan agen membaca satu bentuk kalimat untuk kedua bahasa. Groq tetap menerima teks asli pengguna.
  const message = isEnglish() ? englishToCommand(written, state.awaiting) : goalEverydayWords(written, state.awaiting);
  return { message, written, state, history, focus, continuing: Boolean(prior) };
}

function applyGoalUpdate(state, args) {
  const changes = args.changes ?? [];
  const unknown = args.unknownStock ?? [];
  const updates = args.stockUpdates ?? [];
  const suppliers = args.supplierChanges ?? [];
  if (![changes, unknown, updates, suppliers].every(Array.isArray) || changes.length > goalMenuIds.length || unknown.length > goalStockIds.length || updates.length > goalStockIds.length || suppliers.length > goalSupplierIds.length) throw new Error(say('Perubahan tujuan tidak valid.', 'The requested change is not valid.'));
  const stock = { ...state.stock };
  for (const id of unknown) stock[id] = goalStockValue(id, null);
  for (const { ingredient, quantity } of updates) {
    if (quantity === null) throw new Error(say('Jumlah stok belum terisi.', 'The stock amount is missing.'));
    stock[ingredient] = goalStockValue(ingredient, quantity);
  }
  const unavailable = new Set(state.unavailable);
  for (const { supplierId, available } of suppliers) {
    if (!goalSupplierIds.includes(supplierId) || typeof available !== 'boolean') throw new Error(say('Pemasok tidak dikenal.', 'The supplier is not recognized.'));
    if (available) unavailable.delete(supplierId);
    else unavailable.add(supplierId);
  }
  const lastStock = updates.length === 1 ? updates[0].ingredient : updates.length ? null : state.lastStock;
  return {
    cart: changes.length ? reviseCart(state.cart, { changes, unknownStock: [] }).nextCart : state.cart,
    stock,
    ...goalConstraints(args.budget ?? state.budget, args.deadline ?? state.deadline, args.priority ?? state.priority),
    unavailable: [...unavailable],
    pending: '',
    pendingQuestion: '',
    pendingPortions: {},
    lastStock: lastStock && stock[lastStock] !== null ? lastStock : null,
    estimateStock: state.estimateStock,
    chosenOption: null,
    awaiting: null
  };
}

const goalStockUnits = 'kilogram|kilo|kg|gram|g|liter|l|mililiter|ml|butir|lembar';
const goalStockNumber = '[+-]?(?:\\d+(?:[.,]\\d+)?|[.,]\\d+)';
const goalStockAmount = new RegExp(`^(${goalStockNumber})\\s*(${goalStockUnits})?[.!]?$`, 'i');
const goalStockPrefix = /^(?:(?:sudah dicek)\s*[,.:]?\s*)?(?:(?:masih ada|tersisa|tinggal|ada|jadi|menjadi|sekitar|sebanyak)\s+)?/i;
const goalCurrency = /^(?:rp\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(\s*(?:ribu|rb))?(?:,-)?[.!]?$/i;
const goalAlternatives = /\d\s*(?:[\p{L}]+\s*)?(?:[-–]|\bsampai\b|\bhingga\b|\batau\b)\s*(?:(?:rp|jam|pukul)\s*)?[+-]?[.,]?\d|\b(?:antara|between)\s+(?:(?:rp|jam|pukul)\s*)?[.,]?\d|(?<!\bfrom\s+)\brp\s?[\d.]+\s+to\s+rp/iu;
const goalThousandsStock = /^[1-9]\d{0,2}\.\d{3}$/;

function normalizeGoalStock(message) {
  return message.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/(?<=\d)\s*([.,])\s*(?=\d)/g, '$1').trim();
}

function goalParseStock(ingredient, rawAmount, statedUnit) {
  if (goalThousandsStock.test(rawAmount)) return null;
  const item = pantry[ingredient];
  const shortUnit = statedUnit?.toLowerCase();
  const unit = ({ kilogram: 'kg', kilo: 'kg', gram: 'g', liter: 'l', mililiter: 'ml' })[shortUnit] ?? shortUnit;
  const amount = Number(rawAmount.replace(',', '.'));
  const factor = unit === item.unit.toLowerCase() ? item.factor : unit === item.base || (!unit && (item.factor === 1 || amount === 0)) ? 1 : null;
  const quantity = amount * factor;
  if (!factor || Math.abs(quantity - Math.round(quantity)) >= 0.000001) return null;
  try { return goalStockValue(ingredient, Math.round(quantity)); }
  catch { return null; }
}

function goalParseBudget(message) {
  const match = goalCurrency.exec(message);
  if (!match) return null;
  return Number(match[1].replaceAll('.', '')) * (match[2] ? 1000 : 1);
}

function goalClarification(state, provider, onStep, question = '', stockChoices = false) {
  if (!question) question = goalAwaitedQuestion(state);
  onStep({ name: 'minta_klarifikasi', detail: question });
  return { status: 'clarify', provider, state, question, ...(stockChoices ? { stockChoices } : {}) };
}

const goalBudgetRange = () => say('Tulis anggaran maksimal antara Rp1 dan Rp100.000.000.', 'Enter a maximum budget between Rp1 and Rp100,000,000.');
// "Jam 7" bisa berarti pagi atau malam, jadi keduanya ditawarkan sebagai perintah lengkap.
const goalOneDeadline = (hour) => {
  if (!(hour >= 1 && hour <= 12)) return say('Tulis satu batas tiba dengan jam dan menit, misalnya 07.00.', 'Enter one arrival deadline with hours and minutes, for example 7:00 a.m.');
  const [early, late] = [hour % 12, (hour % 12) + 12].map((value) => clockTime(`${String(value).padStart(2, '0')}:00`).replace(' WIB', ''));
  return say(`Maksudmu ${early} atau ${late}? Tulis “Batas tiba ${early}” atau “Batas tiba ${late}”.`, `Do you mean ${early} or ${late}? Write “Arrive by ${early}” or “Arrive by ${late}”.`);
};

// "Bahannya sampai jam 7" cukup ditanya pagi atau malamnya. Jam acara dibedakan dari jam bahan tiba.
const goalAwaitedQuestion = ({ awaiting, cart }) => awaiting?.kind === 'deadline' && awaiting.hour ? goalOneDeadline(awaiting.hour)
  : awaiting?.kind === 'deadline' && awaiting.event ? say(`Makanannya untuk pukul ${clockTime(awaiting.event)}. Pukul berapa bahan harus sudah tiba di dapur?`, `The food is for ${clockTime(awaiting.event)}. By what time must the ingredients reach the kitchen?`)
    : questionFor(awaiting, cart);
const goalAskHour = (state, hour) => hour ? { ...state, awaiting: { kind: 'deadline', hour, ...(state.deadline === null ? {} : { recheck: true }) } } : state;

// Basa-basi di sekitar jawaban singkat tidak mengubah isinya: "sekitar 60 ribu aja ya" tetap 60 ribu.
const goalReplyLead = /^(?:(?:ya|iya|oke|ok|hmm|sip|mungkin|kayaknya|sepertinya|sekitar|kira-kira|kurang lebih|kisaran|kalau bisa|maksimal|maksimum|maks|max|paling (?:banyak|mentok|tinggi|lambat|telat)|mentok|cuma|hanya|cukup|sebelum|harus|masih|sisa(?:nya)?|besok|lusa|hari ini|nanti)[,\s]+)+/i;
const goalReplyTail = /(?:[,\s]+(?:aja|saja|ya|deh|dong|doang|dulu|sih|kok|nih|lah|cukup|kak|min|mas|mbak|bos|pak|bu|kayaknya|mungkin|maksimal|maksimum|maks|max|paling (?:banyak|mentok|tinggi|lambat|telat)|kurang lebih|kalau bisa|makasih|terima kasih|oke|ok|lagi|lebih(?: (?:dikit|sedikit))?|besok|nanti))+[.!]*$/i;
const goalReplyCore = (message) => message.replace(goalReplyLead, '').replace(goalReplyTail, '').trim();

function readGoalReply(message, awaiting) {
  if (awaiting.kind === 'stock') {
    const { ingredient } = awaiting;
    const item = pantry[ingredient];
    const prefix = new RegExp(`^(?:stok(?:nya)?\\s+)?${item.name}(?:nya)?\\s*(?:[:=]\\s*|\\s+)|^stoknya\\s*[:=]?\\s*`, 'i');
    const entry = goalReplyCore(normalizeGoalStock(goalReplyCore(message)).replace(prefix, '')).replace(goalStockPrefix, '');
    const parsed = goalStockAmount.exec(entry);
    const name = itemInText(item);
    if (/^(?:tidak|tak|nggak|gak|ga|enggak|ngga|no)[.!?]?$/i.test(entry)) {
      return { question: say(`Maksudmu ${name} habis (0 ${item.unit}), atau stoknya belum dicek?`, `Do you mean there is no stock of ${name} left (0 ${unitName(item.unit)}), or that it has not been checked yet?`), stockChoices: true };
    }
    if (/^(?:belum(?:\s+(?:(?:aku|saya|sempat)\s+)?(?:di)?(?:cek|tahu|tau|hitung|lihat|timbang|ngecek))?|(?:tidak|nggak|gak|ga|enggak|kurang)\s+(?:tahu|tau|yakin)|gatau|lupa)[.!?]?$/i.test(entry)) {
      return { estimate: true };
    }
    if (goalAlternatives.test(entry) || (parsed && goalThousandsStock.test(parsed[1]))) {
      return { question: say(`Berapa jumlah pasti stok ${name}? Tulis satu angka dan satuan. Untuk ribuan, tulis tanpa tanda titik.`,
        `What is the exact stock of ${name}? Enter one number with its unit. For thousands, leave out the comma or period.`) };
    }
    if (parsed || /^(?:(?:sudah|udah|udh|lagi|sedang|ternyata|baru(?: saja)?)\s+)*(?:h?abis|kosong|nol|(?:tidak|tak|gak|nggak|ngga|ga|enggak) (?:ada|tersedia|punya)(?: (?:sama sekali|stok(?:nya)?|sisa(?:nya)?))?)(?:\s+(?:semua(?:nya)?|total|sama sekali))*[.!]?$/i.test(entry)) {
      const quantity = parsed ? goalParseStock(ingredient, parsed[1], parsed[2]) : 0;
      if (quantity !== null) return { update: { stockUpdates: [{ ingredient, quantity }] } };
    } else if (!/^(?:(?:tambah|kurangi)\s+)?[+-]?[.,]?\d[\d.,\s]*\p{L}*[.!]?$/iu.test(entry) &&
      !/^(?:(?:masih|tinggal)\s+)*(?:iya|ya|cukup|ada|banyak|sedikit|dikit|beberapa|lumayan|aman|lengkap|penuh|terserah|bebas|seperlunya)(?:\s+(?:banget|sekali))?[.!]?$/i.test(entry)) {
      return null;
    }
    return { question: say(`Tulis total stok ${name} beserta satuannya, misalnya ${stockExample(item)}. Jika habis, tulis 0.`,
      `Enter the total stock of ${name} with its unit, for example ${stockExample(item)}. If there is none left, enter 0.`) };
  }
  if (awaiting.kind === 'budget') {
    const core = goalReplyCore(message);
    const budget = goalParseBudget(core);
    if (budget === null) return /^(?:(?:rp\s*)?[+-]?|antara\s+(?:rp\s*)?)\d/i.test(core) ? { question: say('Tulis satu anggaran maksimal, misalnya Rp50.000.', 'Enter one maximum budget, for example Rp50,000.') } : null;
    return budget > 0 && budget <= 100000000 ? { update: { budget } } : { question: goalBudgetRange() };
  }
  if (awaiting.kind !== 'deadline') return null;
  // "Pagi" menjawab "Maksudmu 07.00 atau 19.00?"
  const core = goalReplyCore(message).replace(/^([01]\d|2[0-3])([0-5]\d)$/, '$1.$2').replace(/^(?:(?:yang|jam|di|pas)\s+)*(pagi|siang|sore|malam)(?:nya)?[.!]*$/i, (written, period) => awaiting.hour ? `${awaiting.hour} ${period}` : written);
  const time = goalParseDeadline(core);
  if (time) return { update: { deadline: time } };
  const hour = Number(/^(?:(?:jam|pukul)\s+)?(\d{1,2})(?:\s+wib)?[.!]?$/i.exec(core)?.[1]);
  return /^(?:antara\s+)?(?:(?:jam|pukul)\s+)?\d/i.test(core) ? { question: goalOneDeadline(hour), ...(hour >= 1 && hour <= 12 ? { hour } : {}) } : null;
}

function goalParseDeadline(value) {
  const time = /^(?:(?:jam|pukul)\s+)?(\d{1,2})(?:[.:](\d{2}))?(?:\s+(pagi|siang|sore|malam))?(?:\s+wib)?[.!]?$/i.exec(value.trim());
  if (!time || (!time[2] && !time[3] && !(Number(time[1]) > 12 && /^(?:jam|pukul)/i.test(value.trim())))) return null;
  const minute = time[2] || '00';
  const period = time[3]?.toLowerCase();
  let hour = Number(time[1]);
  if (hour > (period ? 12 : 23) || (period && hour === 0) || Number(minute) > 59) return null;
  // "Jam 11 siang" masih sebelum pukul 12, sedangkan "jam 12 malam" dan "jam 1 malam" sudah lewat tengah malam.
  const early = period === 'pagi' || (period === 'siang' && hour >= 9 && hour < 12) || (period === 'malam' && (hour < 5 || hour === 12));
  if (period) hour = (hour % 12) + (early ? 0 : 12);
  return `${String(hour).padStart(2, '0')}:${minute}`;
}

function goalStockStatement(message) {
  const empty = /^(?:stok\s+)?(.+?)\s+(?:habis|kosong|tidak ada)[.!]?$/i.exec(message);
  if (empty) {
    const ingredient = goalStockIds.find((id) => pantry[id].name.toLowerCase() === empty[1].toLowerCase());
    if (ingredient) return { ingredient, quantity: 0 };
  }
  const stock = new RegExp(`^(?:stok\\s+)?(.+?)\\s+(?:sudah dicek,\\s*)?(?:(?:masih ada|tersisa|ada|jadi|menjadi)\\s+)?(${goalStockNumber})\\s*(${goalStockUnits})[.!]?$`, 'i').exec(normalizeGoalStock(message));
  if (!stock) return null;
  const [, label, amount, unit] = stock;
  const ingredient = goalStockIds.find((id) => [pantry[id].name.toLowerCase(), `${pantry[id].name.toLowerCase()}nya`].includes(label.toLowerCase()));
  return ingredient ? { ingredient, quantity: goalParseStock(ingredient, amount, unit) } : null;
}

// "dua puluh lima" ditulis ulang menjadi 25 sebelum pesan dibaca.
const goalNumberWords = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh'];
const goalNumberUnits = goalNumberWords.slice(1, 10).join('|');
const goalNumberText = new RegExp(`\\b(?:se|(?:${goalNumberUnits}) )(?:ratus|puluh|belas)(?: (?:se|(?:${goalNumberUnits}) )(?:puluh|belas))?(?: (?:${goalNumberUnits})(?! (?:ratus|puluh|belas)))?\\b`, 'gi');
const goalHourText = new RegExp(`(?<=\\b(?:jam|pukul) )(?:${goalNumberUnits})\\b`, 'gi');

function goalReadNumberWords(text) {
  return text.replace(goalNumberText, (words) => {
    let total = 0;
    let digit = 0;
    for (const word of words.toLowerCase().replace(/\bse(?=ratus|puluh|belas)/g, 'satu ').split(' ')) {
      if (word === 'ratus' || word === 'puluh') { total += digit * (word === 'ratus' ? 100 : 10); digit = 0; }
      else if (word === 'belas') { total += 10 + digit; digit = 0; }
      else digit = goalNumberWords.indexOf(word);
    }
    return String(total + digit);
  }).replace(goalHourText, (word) => String(goalNumberWords.indexOf(word.toLowerCase())));
}

// Takaran, uang, dan jam sehari-hari ditulis ulang ke bentuk baku: "setengah kilo" menjadi 0,5 kilo, "1,5 juta" menjadi Rp1.500.000, "jam setengah 8 pagi" menjadi jam 7.30 pagi.
const goalPieces = { setengah: 0.5, separuh: 0.5, separo: 0.5, '1/2': 0.5, '½': 0.5, seperempat: 0.25, '1/4': 0.25, '¼': 0.25, 'tiga perempat': 0.75, '3/4': 0.75, '¾': 0.75 };
const goalPieceText = `(?:${Object.keys(goalPieces).join('|')})`;
const goalSaidMoney = '(?:rp\\.?\\s*\\d+(?:[.,]\\d+)*(?:\\s*(?:ribu|rb)\\b)?|\\d+(?:[.,]\\d+)*\\s*(?:ribu|rb)\\b|\\d{1,3}(?:\\.\\d{3})+)';
const goalSaidTime = '(?:(?:jam|pukul)\\s+)?\\d{1,2}(?:[.:]\\d{2}(?:\\s+(?:pagi|siang|sore|malam))?|\\s+(?:pagi|siang|sore|malam))(?:\\s+wib)?';
const goalAbout = '(?:(?:cuma|hanya|baru|ada|maksimal|maksimum|maks|max|sekitar|kira-kira|kurang lebih|paling (?:banyak|mentok|tinggi)|mentok|tinggal|sekarang|itu)\\s+)*';
const goalNotWord = '(?:tidak|tak|nggak|enggak|ngga|gak|ga)';
// "Jangan lebih dari 60 ribu" dan "nggak boleh lewat jam 8 pagi" menyebut batas, bukan melarang sesuatu. Batas harga atau ongkir bukan anggaran.
const goalNotOver = `(?<!\\p{L})(?:jangan|${goalNotWord}(?:\\s+(?:boleh|bisa|mau|akan))?)(?:\\s+(?:sampai|sampe))?\\s+(?:lebih|lewat|melebihi|melewati|telat|terlambat|di\\s?atas)(?:\\s+dari(?:pada)?)?\\s+`;
const goalAsLimit = (limit) => (match, ...rest) => /\b(?:harga|ongkir|ongkos|biaya kirim|per porsi)/i.test(rest.at(-1)) ? match : limit;
const goalDecimal = (written) => Number(written.replace(',', '.'));
const goalRupiahText = (value) => `Rp${String(Math.round(value)).replace(/\B(?=(?:\d{3})+$)/g, '.')}`;
const goalPlainDecimal = (value) => String(Math.round(value * 1000) / 1000).replace('.', ',');
const goalEverydayRules = [
  [new RegExp(`\\b(${goalNumberUnits})(?=\\s+(?:${goalPieceText}\\s+)?(?:kilogram|kilo|kg|gram|ons|liter|juta|jt|ribu|rb|lusin|butir|lembar)\\b)`, 'gi'), (word) => String(goalNumberWords.indexOf(word.toLowerCase()))],
  [/\bse(?=(?:kilo(?:gram)?|liter|ons|juta|ribu|lusin|butir|lembar)\b)/gi, '1 '],
  [new RegExp(`(?<![a-z\\d.,/])(?:(\\d+)\\s*)?(${goalPieceText})\\s*(?=(?:kilogram|kilo|kg|ons|liter|l|juta|jt|lusin)(?:an)?\\b)`, 'gi'), (_match, whole, piece) => `${goalPlainDecimal(Number(whole ?? 0) + goalPieces[piece.toLowerCase()])} `],
  [/(?<![\w.,])(\d+(?:[.,]\d+)?)\s*(ons|lusin)\b/gi, (_match, count, unit) => unit.toLowerCase() === 'ons' ? `${goalPlainDecimal(goalDecimal(count) * 100)} gram` : goalPlainDecimal(goalDecimal(count) * 12)],
  [/(\d)\s*(kilo|liter)an\b/gi, '$1 $2'],
  [/\bidr\s*(?=\d)/gi, 'Rp'],
  [/(?:\brp\.?\s*|(?<![\w.,]))(\d{1,3}(?:[.,]\d{1,3})?)\s*(?:juta|jt)(?:-?an)?\b(?:\s+(\d{1,3})\s*(?:ribu|rb)\b)?(?:\s+(?:rupiah|perak)\b)?/gi, (_match, millions, thousands = 0) => goalRupiahText(goalDecimal(millions) * 1000000 + Number(thousands) * 1000)],
  [/(?:(\brp)\.?\s*|(?<![\w.,]))(\d{1,3})([.,]\d{1,2})?\s*(?:ribu|rebu|rb|k)(?:-?an)?\b(?:\s+(?:rupiah|perak)\b)?/gi, (_match, sign, whole, part) => part ? goalRupiahText(goalDecimal(whole + part) * 1000) : `${sign ? 'Rp' : ''}${whole} ribu`],
  [/(?:\brp\.?\s*|(?<![\w.,]))(\d{1,3}(?:\.\d{3})+|\d{3,})\s*(?:rupiah|perak)\b/gi, 'Rp$1'],
  [/(\brp\.?\s*\d{1,3}(?:\.\d{3})+),00\b/gi, '$1'],
  [/\b(?:bujet|budjet|badget|bajet|buget)(?=(?:nya|ku)?\b)/gi, 'budget'],
  [/\b(anggaran|budget)(?:ku|\s+(?:aku|saya|kami|kita))\b/gi, '$1nya'],
  [/\btelur ayam(?=(?:nya)?\b)(?!\s+(?:kecap|kuning))/gi, 'telur'], [/\bdaging ayam(?=(?:nya)?\b)/gi, 'ayam'], [/\bminyak goreng(?=(?:nya)?\b)/gi, 'minyak'], [/\btepung (?:roti|panko)(?=(?:nya)?\b)/gi, 'tepung panir'], [/\bkulit lumpia(?=(?:nya)?\b)/gi, 'kulit risoles'],
  // "Uangnya cuma 60 ribu" dan "aku punya 60 ribu" menyebut anggaran.
  [new RegExp(`(^|[,.;]\\s*|\\b(?:dan|dengan|tapi|tetapi)\\s+)(?:(?:aku|saya|gue|gw|kami|kita)\\s+)?${goalAbout}(?:(?:punya|bawa|pegang|siapkan|pakai)\\s+)?(?:uang|duit|dana|modal)(?:nya|ku)?(?:\\s+(?:aku|saya|kami|kita|belanja(?:nya)?))?\\s+${goalAbout}(?=${goalSaidMoney})`, 'gi'), '$1anggaran '],
  [new RegExp(`(^|[,.;]\\s*|\\b(?:dan|dengan|tapi|tetapi)\\s+)(?:aku|saya|gue|gw|kami|kita)\\s+${goalAbout}(?:punya|bawa|pegang|ada)\\s+${goalAbout}(?=${goalSaidMoney})`, 'gi'), '$1anggaran '],
  [new RegExp(`\\b((?:anggaran|budget)(?:nya)?(?:\\s+belanja(?:nya)?)?)\\s+(?:(?:cuma|hanya|sekitar|kira-kira|kurang lebih|paling (?:banyak|mentok|tinggi)|mentok|max|maks|maksimum|di|itu|ada|tinggal)\\s+)+(?=${goalSaidMoney})`, 'gi'), '$1 '],
  // Jam
  [/\bpkl\.?\s*(?=\d)/gi, 'pukul '],
  [new RegExp(`\\b(jam|pukul)\\s+setengah\\s+(\\d{1,2}|${goalNumberUnits})\\b|\\bsetengah\\s+(\\d{1,2}|${goalNumberUnits})(?=\\s+(?:pagi|siang|sore|malam)\\b)`, 'gi'), (_match, word, one, two) => {
    const hour = goalCount((one ?? two).toLowerCase());
    return `${word ? `${word} ` : ''}${hour === 1 ? 12 : hour - 1}.30`;
  }],
  [/\b(jam|pukul)\s+(\d{1,2})\s+(lewat|lebih|kurang)\s+(\d{1,2}|seperempat)(?:\s+menit)?\b/gi, (_match, word, hour, side, part) => {
    const minutes = (Number(hour) === 1 ? 13 : Number(hour)) * 60 + (part.toLowerCase() === 'seperempat' ? 15 : Number(part)) * (side.toLowerCase() === 'kurang' ? -1 : 1);
    const clock = Math.floor(minutes / 60);
    return `${word} ${clock === 13 ? 1 : clock}.${String(minutes % 60).padStart(2, '0')}`;
  }],
  [/\b(?:besok|lusa|hari ini|nanti)\s+(?=(?:jam|pukul)\s+\d)/gi, ''],
  [/(\b(?:jam|pukul)\s+\d{1,2}(?:[.:]\d{2})?(?:\s+(?:pagi|siang|sore|malam))?)\s+(?:besok|lusa|hari ini|nanti)\b/gi, '$1'],
  [new RegExp(`^(?:(?:m?undur|maju)(?:kan|in)?|geser)\\s+(?:(?:aja|saja|dulu)\\s+)?(?:ke|jadi|sampai)\\s+(?=${goalSaidTime})`, 'i'), 'batas tiba '],
  [new RegExp(`${goalNotOver}(?=${goalSaidMoney})`, 'giu'), goalAsLimit('maksimal ')], [new RegExp(`${goalNotOver}(?=${goalSaidTime}|(?:jam|pukul)\\s+\\d)`, 'giu'), goalAsLimit('paling lambat ')]
];
// "60 ribu, jam 7 pagi" menjawab anggaran dan batas tiba sekaligus.
const goalBothLimits = [new RegExp(`^(${goalSaidMoney})(?:\\s+(?:aja|saja|cukup))?(?:\\s*[,;.]\\s*|\\s+)(?:(?:dan|tapi|harus|paling lambat|sebelum|tiba(?:nya)?|sampai|datang|maksimal|batasnya)\\s+)*(${goalSaidTime})$`, 'i'),
  new RegExp(`^(${goalSaidTime})(?:\\s*[,;.]\\s*|\\s+)(?:(?:dan|tapi|maksimal|sekitar|anggaran(?:nya)?|budget(?:nya)?)\\s+)*(${goalSaidMoney})$`, 'i')];

// Balasan atas pertanyaan agen diringkas menjadi jawabannya: "di kulkas masih ada 500 gram" menjadi "500 gram", "jangan lebih dari 60 ribu" menjadi "60 ribu".
const goalReplyFill = new Set(`aku saya gue gua gw kami kita ya iya yah oke ok kak kakak min mas mbak pak bu bos nih sih deh dong kok lho loh tuh aja saja doang dulu lagi juga sekarang hmm eh oh wah waduh aduh duh maaf sorry
 kayaknya kayanya sepertinya mungkin kira-kira sekitar jujur sebenarnya sebenernya memang emang ternyata soalnya karena makasih thanks tolong sama dan`.split(/\s+/));
const goalReplyWords = {
  stock: { place: /(?<!\p{L})di (?:dapur|kulkas|freezer|gudang|rumah|sini|warung|toko)(?:ku|nya)?(?!\p{L})/giu,
    checked: /(?<!\p{L})(?:di|ku|nge)?(?:cek|hitung|itung|lihat|liat|timbang|ukur)(?:in)?(?!\p{L})/giu,
    fill: 'sudah udah udh barusan tadi ada adanya masih tinggal sisa sisanya tersisa punya punyanya cuma cuman hanya stok stoknya jumlah jumlahnya total totalnya baru'.split(' '),
    none: new RegExp(`(?<!\\p{L})(?:(?:${goalNotWord}|belum|blm)\\s+(?:ada|punya|tersedia|tersisa|sisa|beli|nyetok|stok|kebagian)|h?abis|kosong|ludes)(?!\\p{L})`, 'giu'),
    noneFill: 'sudah udah udh lagi stok stoknya sisa sisanya semua semuanya total sekali sama masih persediaan persediaannya'.split(' '),
    unknown: new RegExp(`(?<!\\p{L})(?:(?:${goalNotWord}|belum|blm|kurang)(?:\\s+(?:aku|saya|gue|kami|kita|sempat|sempet|pernah|begitu|terlalu|bisa))*\\s+(?:(?:di|ku|nge|me(?:nge|ng|n)?)?(?:cek|hitung|itung|lihat|liat|timbang|ukur|catat|data)(?:in|kan)?|(?:ke)?(?:tahu|tau)(?:an)?|diketahui|yakin|ingat|inget|hafal|hapal|pasti|jelas)|gatau|gatahu|lupa)(?!\\p{L})`, 'giu'),
    skipped: new RegExp(`(?<!\\p{L})(?:(?:nanti|bentar|sebentar|besok)(?:\\s+(?:aku|saya|kami|kita|mau|baru))*\\s+(?:di|ku|nge)?(?:cek|hitung|itung|lihat|liat|timbang)(?:in|kan)?|(?:di|ku|nge)?(?:cek|hitung|itung|lihat|liat|timbang)(?:\\s+(?:dulu|nanti|besok))+`
      + `|(?:(?:pakai|pake|bikin|buat|kasih)\\s+)?(?:di)?(?:estimasi|perkira(?:an|kan))(?:kan|in|nya)?|(?:anggap|asumsi(?:kan)?)(?:nya)?(?:\\s+(?:aja|saja|dulu|stoknya|sudah|udah))*\\s+(?:h?abis|kosong|nol|0|${goalNotWord} ada)|(?:di)?(?:lewat|skip)(?:i|in)?)(?!\\p{L})`, 'giu'),
    unknownFill: 'belum berapa ada stok stoknya sisa sisanya jumlah jumlahnya persis persisnya pasti pastinya tepat tepatnya angka angkanya masih sempat sempet dapur dapurnya gudang kulkas banyak banyaknya nanti semua semuanya'.split(' ') },
  budget: { limit: new RegExp(`(?<!\\p{L})(?:(?:${goalNotWord}|jangan)(?:\\s+(?:boleh|sampai|sampe|bisa|mau|akan))*\\s+(?:lebih|lewat|melebihi|melewati|di atas)(?:\\s+dari)?|di\\s?bawah|kurang dari|kurang lebih|paling (?:banyak|mentok|tinggi|besar))(?!\\p{L})`, 'giu'),
    fill: 'punya ada adanya cuma cuman hanya bisa sanggup mampu boleh maksimal maksimum maks max mentok mentoknya paling palingan sampai sampe segitu uang uangnya uangku duit duitnya duitku dana dananya modal modalnya belanja belanjanya total totalnya buat untuk bahan bahannya batas batasnya anggaran anggarannya budget budgetnya tinggal baru cukup'.split(' ') },
  deadline: { limit: new RegExp(`(?<!\\p{L})(?:(?:${goalNotWord}|jangan)(?:\\s+(?:boleh|sampai|sampe|bisa|mau|akan))*\\s+(?:lebih|lewat|melebihi|melewati|telat|terlambat|di atas)(?:\\s+dari)?|paling (?:lambat|telat|mentok))(?!\\p{L})`, 'giu'),
    fill: 'sebelum maksimal maksimum maks max bahan bahannya semua semuanya barang barangnya harus mesti kudu sudah udah tiba tibanya sampai sampe datang dateng ada di dapur batas batasnya besok lusa nanti'.split(' ') },
  portions: { fill: 'buat untuk orang tamu tamunya porsi porsinya buah biji kotak box boks pcs bungkus pack dus piring potong gelas cup cuma cuman hanya totalnya'.split(' ') }
};
const goalOnlyWords = (text, extra) => (text.match(/[\p{L}\d]+(?:-\p{L}+)*/gu) ?? []).every((word) => goalReplyFill.has(word) || extra.includes(word));

// Satu pernyataan stok tanpa nama bahannya: "belum dicek", "habis", atau jumlahnya. Tanpa pertanyaan, hanya kalimat yang jelas tentang stok yang dibaca.
function goalStockSaid(text, ids, asked) {
  const words = goalReplyWords.stock;
  const plain = text.replace(words.place, ' ');
  // "Stok beras kayaknya 2 kg" yang tidak ditanyakan tetap dihitung sebagai simulasi.
  if (!asked && /(?<!\p{L})(?:kaya?knya|sepertinya|mungkin|kira-kira)(?!\p{L})/u.test(plain)) return '';
  // Benar kalau salah satu pola ada dan sisanya hanya basa-basi.
  const says = (patterns, extra) => patterns.some((pattern) => plain.search(pattern) >= 0) && goalOnlyWords(patterns.reduce((left, pattern) => left.replace(pattern, ' '), plain), extra);
  if (says(asked ? [words.unknown, words.skipped] : [words.unknown], words.unknownFill)) return 'belum dicek';
  if (says([words.none], words.noneFill) && (asked || !/(?<!\p{L})beli(?!\p{L})/u.test(plain))) return 'habis';
  const [amount, ...more] = [...plain.matchAll(/(?<![\p{L}\d.,])(\d+(?:[.,]\d+)?)\s*(kilogram|kilo|kg|gram|g|mililiter|ml|liter|l|butir|lembar|biji|buah|pcs|helai)?(?![\p{L}\d])/giu)];
  if (!amount || more.length || ids.length !== 1 || !goalOnlyWords(plain.replace(amount[0], ' ').replace(words.checked, ' '), words.fill)) return '';
  if (!asked && !/(?<!\p{L})(?:ada|punya|masih|tinggal|sisa|tersisa|stok)(?:nya)?(?!\p{L})/u.test(plain)) return '';
  const { unit, factor } = pantry[ids[0]];
  const [, count, size = ''] = amount;
  const piece = /^(?:biji|buah|pcs|helai)$/i.test(size);
  // Telur dan kulit risoles dihitung per buah. Bahan lain perlu satuan berat atau isi.
  if (factor === 1 && (piece || (!size && !asked))) return `${count} ${unit}`;
  return piece || (!size && !asked) ? '' : `${count} ${size}`.trim();
}

const goalStockNicknames = { sambal: 'chili', kecap: 'soy', daging: 'beef', sapi: 'beef', teh: 'tea', lemon: 'lemon', sirup: 'syrup', panir: 'crumbs', tepung: 'crumbs', kulit: 'wrap' };
const goalStockNickname = new RegExp(`(?<!\\p{L})(${Object.keys(goalStockNicknames).join('|')})(?:nya|ku)?(?!\\p{L})`, 'gu');

const goalSaidLimit = /(?<!\p{L})(?:maksimal|maksimum|maks|max|mentok(?:nya)?|paling (?:banyak|tinggi|besar|lambat|telat)|di\s?bawah|kurang dari|sebelum)(?!\p{L})/u;

function goalShortReply(text, awaiting) {
  // Tanda minus, mata uang lain, dan persen mengubah arti angkanya.
  if (text.length > 90 || /[?;\n$€£¥%]|[-+\u2212\u2013]\s*\d/.test(text)) return '';
  const words = goalReplyWords[awaiting?.kind];
  // "Kurang lebih 1 kg" berbeda dari "kurang 1 kg". Nama bahan yang ditanyakan boleh disingkat, misalnya "sambalnya" untuk sambal dasar.
  const own = awaiting?.kind === 'stock' ? pantry[awaiting.ingredient].name.toLowerCase() : '';
  const said = text.toLowerCase().replace(/(?<!\p{L})(?:kurang lebih|kalau (?:bisa|nggak salah|gak salah|tidak salah)|insya ?allah)(?!\p{L})/gu, ' ')
    .replace(own ? new RegExp(`(?<!\\p{L})(?:${own}|${own.split(' ').join('|')})(?:nya|ku)?(?!\\p{L})`, 'gu') : /$^/, ` ${own} `);
  const { dishes, ingredients, rest: left } = goalMentions(own ? said.replaceAll(` ${own} `, ' ') : said);
  // "Sambalnya habis" menyebut sambal dasar.
  const short = [];
  const rest = left.replace(goalStockNickname, (_match, name) => { short.push(goalStockNicknames[name]); return ' '; });
  const others = [...new Set([...goalUnique(ingredients), ...short])];
  // "Risolesnya 30 aja" bisa berarti totalnya 30, jadi tidak langsung dibaca sebagai tambahan 30.
  if (goalNamedSuppliers(text).length || dishes.length) return '';
  // "Nggak punya wortel" tetap dicatat walau yang ditanyakan stok kentang.
  if (others.length) {
    const ids = own && said.includes(` ${own} `) ? [awaiting.ingredient, ...others] : others;
    const stock = goalStockSaid(rest, ids, false);
    return stock && ids.map((id) => `stok ${pantry[id].name.toLowerCase()} ${stock}`).join('; ');
  }
  if (own) {
    const stock = goalStockSaid(rest, [awaiting.ingredient], true);
    if (stock) return stock;
  }
  if (awaiting?.kind === 'portions') {
    const [count, ...more] = rest.match(/(?<![\p{L}\d.,])\d+(?![\d.,]*\d)/gu) ?? [];
    return count && !more.length && goalOnlyWords(rest.replace(count, ' '), words.fill) ? count : '';
  }
  // "500 ribu aja" saat stok ditanyakan adalah anggarannya, dan "jam 7 pagi" adalah batas tibanya. Tanpa pertanyaan, batasnya harus disebut.
  for (const kind of awaiting || goalSaidLimit.test(said) ? ['budget', 'deadline'] : []) {
    const asked = kind === awaiting?.kind;
    const pattern = kind === 'deadline' ? `${goalSaidTime}${asked ? '|(?:jam|pukul)\\s+\\d{1,2}(?![\\d.:])' : ''}` : `${goalSaidMoney}${asked ? '|(?<![\\d.,:])\\d{4,9}(?![\\d.,:])' : ''}`;
    const [value, ...more] = said.match(new RegExp(pattern, 'giu')) ?? [];
    if (!value || more.length || !goalOnlyWords(said.replace(value, ' ').replace(goalReplyWords[kind].limit, ' '), goalReplyWords[kind].fill)) continue;
    if (asked) return value;
    if (kind === 'budget' ? /ribu|rb|rp/.test(value) : /[a-z]/.test(value)) return `${kind === 'budget' ? 'anggaran' : 'batas tiba'} ${value}`;
  }
  return '';
}

// "Pasar Pagi habis, carikan penggantinya" cukup dibaca sebagai kabar pemasok, karena rencana selalu disusun ulang sesudahnya.
const goalSoldOutPlea = new RegExp(`^((?!.*\\b(?:kalau|kalo|jika|bila|misal\\w*|andai\\w*|seandainya)\\b)[^.?!;]*\\b(?:${purchaseSuppliers.map(({ name }) => name).join('|')})\\b[^.?!;,]*\\b(?:habis|kehabisan(?: stok)?|tutup|libur|kosong)\\b[^.?!;,]*?)[,.;]?\\s+(?:(?:dan|jadi|terus|tolong|coba|bantu|mohon)[, ]+)*(?:(?:di)?cari(?:kan|in)?|pilih(?:kan|in)|ganti(?:kan|in)?|pakai|pindah)\\s+(?:(?:aku|saya|ke|dengan)\\s+)*(?:(?:pemasok|supplier|toko|opsi)\\s+)?(?:cadangan|pengganti|gantinya|(?:yang\\s+)?lain)(?:nya)?(?:\\s+(?:ya|dong|deh|aja|saja))*[.!\\s]*$`, 'i');

function goalEverydayWords(message, awaiting) {
  const text = goalEverydayRules.reduce((written, [pattern, replacement]) => written.replace(pattern, replacement), goalReadNumberWords(message.replace(goalSoldOutPlea, '$1')));
  const answer = goalShortReply(text, awaiting);
  if (answer) return answer;
  if (!['stock', 'budget', 'deadline'].includes(awaiting?.kind)) return text;
  const reply = goalReplyCore(text);
  const [first, second] = goalBothLimits.map((pattern) => pattern.exec(reply));
  if (first || second) return `anggaran ${first?.[1] ?? second[2]}, tiba ${first?.[2] ?? second[1]}`;
  return awaiting.kind === 'deadline' ? text.replace(new RegExp(`\\bsetengah\\s+(\\d{1,2}|${goalNumberUnits})\\b`, 'i'), (_match, hour) => `${goalCount(hour.toLowerCase()) === 1 ? 12 : goalCount(hour.toLowerCase()) - 1}.30`) : text;
}

// Bentuk lisan disamakan supaya cukup satu ejaan yang dikenali aturan.
const goalSpokenVerbs = Object.entries({
  tambah: 'tambahin|nambahin|nambah|menambah(?:kan)?', kurangi: 'kurangin|ngurangin|mengurangi', ganti: 'gantiin|gantikan|mengganti(?:kan)?', tukar: 'tukarkan|tukarin|tuker(?:in)?|menukar(?:kan)?',
  gandakan: 'dobel(?:in|kan)|lipat\\s?gandakan|menggandakan', digandakan: 'didobel(?:in|kan)?|dilipat\\s?gandakan', setengahkan: 'separuhkan|bagi dua', disetengahkan: 'diseparuhkan|dibagi dua',
  batalkan: 'batalin|membatalkan', hapus: 'hapusin|menghapus', ubah: 'ubahin|mengubah', jadikan: 'jadiin|menjadikan', buat: 'bikin(?:in)?|buatin|membuat', naikkan: 'naikin|naikan|menaikkan', turunkan: 'turunin|menurunkan'
}).map(([verb, spoken]) => [new RegExp(`\\b(?:${spoken})\\b`, 'gi'), verb]);

// "Aku mau ganti …" dan "pelanggan minta rendang diganti …" berisi perintah yang sama.
const goalWish = /^(?:(?:aku|saya|gue|gw|kami|kita|pelanggan|klien|customer|tamu|bos)(?:ku|nya)?\s+)?(?:(?:(?:mau|ingin|pengen|pingin|pengin|kepingin|minta|perlu|request)\s+)+(?:(?:tolong|supaya|agar|untuk|biar)\s+)*|(?<=^(?:aku|saya|gue|gw|kami|kita)\s+)(?=(?:tambah|kurangi|ganti|tukar|gandakan|setengahkan|batalkan|hapus|ubah|naikkan|turunkan)\b))/i;

// Pembuka seperti "Kabar baik," atau "Maaf," tidak mengubah isi perintahnya.
const goalOpening = /^(?:(?:kabar (?:baik|buruk|gembira)(?:nya)?|maaf(?: ya)?|sori|sorry|oh(?: ya| iya)?|eh|btw|info(?: terbaru)?(?: dari (?:pasar|pemasok|dapur))?|update|katanya|ternyata|barusan|sayangnya|untungnya)\s*[,:!.-]*\s+)+/i;

// "Naikkan anggaran dari 50 ribu ke 60 ribu" cukup dibaca dari angka tujuannya.
const goalFromAmount = /\bdari\s+(?:(?:rp|jam|pukul)\s*)?\d[\d.,:]*(?:\s*(?:ribu|rb|k|juta|jt|porsi|kg|kilo|gram|g|liter|l|ml|wib|pagi|siang|sore|malam)(?!\p{L}))*\s+(?=(?:ke|jadi|menjadi)\s+(?:(?:rp|jam|pukul)\s*)?\d)/iu;

function goalCommandText(message) {
  const withoutCourtesy = (text) => text.replace(/(?:\s+(?:aja|saja|ya|dong|deh|nih|yuk|kak|min))+$/i, '').trim();
  const written = goalSpokenVerbs.reduce((text, [spoken, verb]) => text.replace(spoken, verb), goalReadNumberWords(message.trim())).replace(goalFromAmount, '');
  const command = withoutCourtesy(written.replace(goalOpening, '').replace(/^(?:tolong|mohon|bisa(?:kah)?\s+tolong)\s+/i, '').replace(goalWish, '').replace(/[.!?]+$/, ''));
  return withoutCourtesy(command.replace(/(?:\s*[,.]\s*(?:(?:dan|lalu|kemudian|terus)\s+)?|\s+(?:dan|lalu|kemudian|terus)\s+)(?:tolong\s+)?(?:susun|hitung|buat|cek|rencanakan)\s+ulang(?:\s+(?:rencana(?:nya|\s+belanja)?|belanja(?:nya)?|draf(?:nya)?|pesanan(?:nya)?))?(?:\s+dengan batas(?:\s+yang)?\s+sama)?$/i, ''));
}

const goalBudgetField = '(?:(?:batas|maksimal)\\s+)?(?:anggaran(?:nya)?|budget(?:nya)?)(?:\\s+belanja)?';
const goalDeadlineField = 'batas(?:\\s+waktu)?\\s+tiba|tenggat(?:\\s+tiba)?|deadline|(?:waktu|jam|jadwal)\\s+tiba|(?:semua\\s+)?bahan(?:nya)?\\s+harus\\s+tiba';
const goalBudgetIncrease = /^(?:naik|tambah)/i;
const goalBudgetDecrease = /^(?:turun|kurang)/i;
const goalPauseInstruction = /\b(?:jangan|(?:tidak|nggak|gak|ga)\s+usah|tak\s+usah|(?:tidak|nggak|gak|ga)\s+perlu|(?:tidak|nggak|gak|ga|bukan)\s+(?:mengubah|diubah|naikkan|turunkan|ditambah|dikurangi|(?:disusun|dihitung)\s+ulang)|bukan\s+(?:rp\s*)?\d)\b/i;
const goalAdviceQuestion = /\b(?:cukup|aman|layak|sesuai|tersedia|masuk anggaran|tepat waktu)\s*(?:(?:atau\s+)?(?:tidak|nggak|gak|ga|gk|enggak)|kan|kah)(?:\s|[?!.]|$)/i;

const goalNoBudgetYet = () => say('Anggaran awal belum diisi. Berapa anggaran akhir yang ingin dipakai?', 'There is no budget yet. What should the final budget be?');
const goalBudgetChangeRange = () => say('Tulis perubahan yang menghasilkan anggaran antara Rp1 dan Rp100.000.000.', 'Enter a change that keeps the budget between Rp1 and Rp100,000,000.');

function goalBudgetDirectionConflict(verb, budget, current) {
  if (current === null) return '';
  if (goalBudgetIncrease.test(verb) && budget < current) return say(`${rupiah.format(budget)} lebih rendah dari anggaran saat ini ${rupiah.format(current)}. Maksudmu menurunkan anggaran?`,
    `${rupiah.format(budget)} is lower than the current budget of ${rupiah.format(current)}. Do you want to lower the budget?`);
  if (goalBudgetDecrease.test(verb) && budget > current) return say(`${rupiah.format(budget)} lebih tinggi dari anggaran saat ini ${rupiah.format(current)}. Maksudmu menaikkan anggaran?`,
    `${rupiah.format(budget)} is higher than the current budget of ${rupiah.format(current)}. Do you want to raise the budget?`);
  return '';
}

function goalBudgetChange(message, current) {
  // "Gandakan anggaran" dan "naikkan anggaran 20%" dihitung dari anggaran saat ini.
  const scaled = new RegExp(`^(?:(gandakan)|setengahkan|(naikkan|naikin|tambah(?:kan)?|turunkan|turunin|kurangi|kurangkan|potong)(?=.*(?:%|persen)$))\\s+${goalBudgetField}(?:\\s+(?:(?:sebesar|sebanyak)\\s+)?(\\d+(?:[.,]\\d+)?) ?(?:%|persen))?$`, 'i').exec(message);
  if (scaled) {
    if (current === null) return { question: goalNoBudgetYet() };
    const share = scaled[2] ? Number(scaled[3].replace(',', '.')) / 100 * (goalBudgetIncrease.test(scaled[2]) ? 1 : -1) : scaled[1] ? 1 : -0.5;
    const budget = Math.round(current * (1 + share));
    return budget > 0 && budget <= 100000000 ? { budget } : { question: goalBudgetChangeRange() };
  }
  const relative = new RegExp(`^(?:(tambah(?:kan)?|kurangi|kurangkan|naikkan|naikin|turunkan|turunin)\\s+${goalBudgetField}\\s+(?:(sebesar|sebanyak)\\s+)?|${goalBudgetField}\\s+(naik|turun|bertambah|berkurang)\\s+(?:(?:sebesar|sebanyak)\\s+)?)(.+)$`, 'i').exec(message);
  if (relative && (relative[2] || relative[3] || /^(?:tambah|kurang)/i.test(relative[1] || ''))) {
    const delta = goalParseBudget(relative[4]);
    if (delta === null) return null;
    if (current === null) return { question: goalNoBudgetYet() };
    const subtract = /^(?:turun|kurang|berkurang)/i.test(relative[1] || relative[3]);
    const budget = current + (subtract ? -delta : delta);
    return budget > 0 && budget <= 100000000 ? { budget } : { question: goalBudgetChangeRange() };
  }
  const absolute = new RegExp(`^(?:(atur|set|setel|tetapkan|ganti|ubah|naikkan|naikin|turunkan|turunin)\\s+)?${goalBudgetField}\\s*(?:([:=]|jadi|menjadi|ke|maksimal)\\s*)?(.+)$`, 'i').exec(message);
  if (!absolute) return null;
  const [, verb = '', direction, value] = absolute;
  const amount = goalParseBudget(value);
  if (goalBudgetIncrease.test(verb) || goalBudgetDecrease.test(verb)) {
    if (!direction) return { question: say('Berapa anggaran akhir yang ingin dipakai? Misalnya “Naikkan anggaran menjadi Rp51.000”.', 'What should the final budget be? For example, “Raise the budget to Rp51,000”.') };
    const conflict = amount === null ? '' : goalBudgetDirectionConflict(verb, amount, current);
    if (conflict) return { question: conflict };
  }
  if (amount === null) return null;
  return readGoalReply(value, { kind: 'budget' }).update || { question: goalBudgetRange() };
}

// Angka yang dikirim sesudah pertanyaan stok berlaku untuk bahan yang ditanyakan. recheck berarti stoknya sudah tercatat dan sedang ditanyakan ulang.
const goalAskStock = (state, ingredient) => ({ ...state, awaiting: { kind: 'stock', ingredient, ...(state.stock[ingredient] === null ? {} : { recheck: true }) } });

// "Tambah stok ayam 5 kg" dihitung dari stok yang tercatat.
function goalStockChange(message, state) {
  const found = new RegExp(`^(?:(tambah(?:kan)?|kurangi|kurangkan) stok(?:nya)? (.+?)|stok (.+?) (?:di)?(tambah|naik|bertambah|kurangi|berkurang|turun)(?:kan)?) (?:(?:sebanyak|sebesar) )?(${goalStockNumber})\\s*(${goalStockUnits})(?: lagi)?[.!]?$`, 'i').exec(normalizeGoalStock(message));
  if (!found) return null;
  const [, before, one, two, after, amount, unit] = found;
  const label = (one ?? two).toLowerCase().replace(/nya$/, '');
  const ingredient = goalStockIds.find((id) => pantry[id].name.toLowerCase() === label);
  const change = ingredient && !/^[+-]/.test(amount) ? goalParseStock(ingredient, amount, unit) : null;
  if (change === null) return null;
  const item = pantry[ingredient];
  const name = itemInText(item);
  const recorded = state.stock[ingredient];
  if (recorded === null) return { ingredient, question: say(`Stok ${name} belum tercatat. Berapa jumlah totalnya sekarang?`, `The stock of ${name} is not recorded yet. How much is there in total now?`) };
  const quantity = recorded + (/^(?:kurang|berkurang|turun)/i.test(before ?? after) ? -change : change);
  return quantity >= 0 && quantity <= 5000 * item.factor ? { stockUpdates: [{ ingredient, quantity }] }
    : { ingredient, question: say(`Stok ${name} tercatat ${sizeText(recorded, item)}. Tulis jumlah totalnya setelah perubahan ini.`, `The recorded stock of ${name} is ${sizeText(recorded, item)}. Write the total amount after this change.`) };
}

function explicitGoalUpdate(message, stock, state) {
  if (stock?.quantity != null) return { stockUpdates: [stock] };
  const restocked = goalStockChange(message, state);
  if (restocked) return restocked;
  const budget = goalBudgetChange(message, state.budget);
  if (budget) return budget;
  if (new RegExp(`^(?:naikkan|naikin|turunkan|turunin|ubah|atur|ganti)\\s+${goalBudgetField}$`, 'i').test(message)) return { question: say('Berapa anggaran akhir yang ingin dipakai?', 'What should the final budget be?') };
  const deadline = new RegExp(`^(?:(?:ubah|ganti|atur|tetapkan|set|setel|geser|m?undurkan|m?undurin|majukan|majuin|perpanjang)\\s+)?(?:${goalDeadlineField})(?:nya)?\\s*(?:(?:di(?:undur|mundur|maju|geser|ubah|ganti)(?:kan)?|mundur|maju)\\s+)?(?:(?:[:=]|jadi|menjadi|ke|sampai|hingga|sebelum|maksimal|paling (?:lambat|telat))\\s*)*(.+)$`, 'i').exec(message);
  if (deadline && !/\b(?:dan|lalu|kemudian)\b\s+(?:ubah|naikkan|turunkan|tambah|kurangi|catat)\b/i.test(deadline[1])) {
    const parsed = readGoalReply(deadline[1], { kind: 'deadline' });
    return parsed?.update || parsed || { question: goalOneDeadline() };
  }
  const arrival = /^(?:harus\s+)?(?:tiba|datang|sampai|dikirim|diantar)(?:nya)?(?:\s+(?:harus|paling lambat|maksimal|sebelum|pada))*\s+(.+)$/i.exec(message);
  const time = arrival && goalParseDeadline(arrival[1]);
  return time ? { deadline: time } : goalSupplierChange(message) || goalPriorityChange(message) || goalOrderChange(message, state);
}

function goalSupplierChange(message) {
  const text = message.replace(/[.!]+$/, '');
  const change = (name, available) => {
    const supplier = purchaseSuppliers.find((item) => item.name.toLowerCase() === name.toLowerCase());
    return supplier && { supplierChanges: [{ supplierId: supplier.id, available }] };
  };
  const outage = /^(.+?)\s+(?:(?:baru saja|barusan|sedang|lagi|ternyata|sudah|hari ini|besok|katanya|mendadak|tiba-tiba)\s+)*(?:kehabisan stok|habis(?: stok)?|stoknya (?:(?:sudah|lagi|sedang|baru saja) )?(?:habis|kosong)|(?:tidak|nggak|gak|ga|tak|batal|belum)(?: (?:bisa|jadi))? (?:tersedia|buka|kirim|antar|mengirim|mengantar)|tutup|libur)(?:\s+(?:hari ini|besok|pagi ini|dulu|mendadak))*$/i.exec(text)
    || /^(?:keluarkan|coret|hapus|hilangkan|lewati)\s+(.+?)(?:\s+dari\s+(?:opsi|pilihan|daftar|rencana|draf)(?:\s+(?:pemasok|belanja))?)?$/i.exec(text);
  const out = outage && change(outage[1], false);
  if (out) return out;
  const back = /^(.+?)\s+(?:(?:sudah|kembali|baru saja|barusan|ternyata|sekarang|akhirnya|katanya)\s+)*(?:(?:tidak|nggak|gak|ga|batal)(?:\s+jadi)?\s+(?:tutup|libur)|tersedia|buka|ada stok(?:nya)?|stoknya (?:sudah )?(?:ada|tersedia)|(?:restok|restock)|(?:bisa|jadi) (?:kirim|antar|mengirim|mengantar))(?:\s+(?:lagi|kembali|hari ini|besok|sekarang|kok|ya))*$/i.exec(text)
    || /^(?:masukkan|aktifkan|kembalikan|pakai|gunakan)\s+(.+?)\s+(?:lagi|ke\s+(?:opsi|pilihan|daftar))$/i.exec(text);
  return (back && change(back[1], true)) || null;
}

function goalPriorityChange(message) {
  const wanted = /^(?:utamakan|prioritaskan|dahulukan|(?:(?:ubah|ganti|atur|set)\s+)?prioritas(?:nya)?(?:\s+belanja)?\s*(?::|ke|jadi|menjadi)?)\s+(.+?)[.!]*$/i.exec(message)?.[1];
  if (!wanted || !/^(?:(?:opsi|pemasok|pilihan|draf|yang|waktu|jadwal|jam|tiba|datang|sampai|kirim|pengiriman|paling|lebih|awal|cepat|tercepat|murah|termurah|hemat|terhemat|rendah|terendah|biaya|harga|total)(?:nya)?(?:\s+|$))+$/i.test(wanted)) return null;
  const cost = /murah|hemat|rendah|biaya|harga|total/i.test(wanted);
  const arrival = /cepat|awal|waktu|jadwal|jam|tiba|datang|sampai|kirim/i.test(wanted);
  return cost === arrival ? null : { priority: cost ? 'cost' : 'arrival' };
}

const goalClauseBreak = /(?:\s*[,;]\s*|\s+)(?:dan|serta|dengan|lalu|kemudian|terus|sekaligus)\s+|\s*;\s*|,\s+|(?<=[.!])\s+(?=\p{L})/giu;

// Perintah seperti "gandakan risolesnya" dan "ganti semua rendang dengan ayam" dihitung dari pesanan yang sedang aktif.
const goalDishNames = { ...Object.fromEntries(menus.map(({ id, name }) => [name.toLowerCase(), id])), ...menuAliases, 'tempe orek': 'nasi-tempe', 'orek tempe': 'nasi-tempe', risol: 'risoles', 'cap cay': 'capcay', 'cap cai': 'capcay', capcai: 'capcay',
  'ayam bumbu kuning': 'ayam-kuning', 'nasi ayam bumbu kuning': 'ayam-kuning', 'rendang sapi': 'nasi-rendang', 'nasi rendang sapi': 'nasi-rendang', 'telor balado': 'telur-balado', 'teh lemon': 'es-teh' };
// Nama bahan sering dipakai untuk menyebut menunya, jadi dicocokkan dengan menu yang sedang dipesan.
const goalDishNicknames = { ayam: ['ayam-kuning', 'ayam-kecap'], tempe: ['nasi-tempe'], telur: ['telur-balado'], teh: ['es-teh'], daging: ['nasi-rendang'], 'daging sapi': ['nasi-rendang'] };
const goalWholeOrder = /^(?:(?:semua|seluruh)(?:nya)?(?: (?:pesanan|menu|porsi))?|(?:jumlah |total )?pesanan)(?:nya)?(?: (?:semuanya|ini|itu))?$/;
const goalOrderPieces = {
  n: `(\\d+(?:[.,]\\d+)?|${goalNumberWords.join('|')})`, percent: ' ?(?:%|persen)', half: '(?:setengah|separuh|separo)(?:nya)?', times: ' ?(?:x|kali)', by: '(?:(?:sebanyak|sebesar) )?', p: '(?: porsi)?(?: lagi)?',
  be: '(?:(?:jadi|menjadi|dibuat|dijadikan) )', make: '(?:(?:jadikan|buat|ubah) )', more: '(?:tambah(?:kan)?|naikkan)', less: '(?:kurangi|kurangkan|turunkan|potong|pangkas)'
};
const goalLess = /^(?:kurang|turun|potong|pangkas|di(?:kurang|turun|potong))/;
const goalOrderRules = [
  ['(gandakan|setengahkan)(?: (?:porsi|jumlah|itu|ini)(?:nya)?)?', (verb) => ({ act: 'which', verb })],
  // Kelipatan dan setengah
  ['(?:gandakan|dobel) (.+?)(?: {be}?{n}{times}(?: ?lipat)?)?', (from, by = '2') => ({ act: 'times', from, by })],
  ['{make}?(.+?) (?:digandakan|gandakan|{be}?dobel)', (from) => ({ act: 'times', from, by: '2' })],
  ['(?:(?:jadikan|buat|ubah|{more}) )?(.+?) (?:{be}|naik |ditambah )*{n}{times} ?lipat(?:nya)?', (from, by) => ({ act: 'times', from, by })],
  ['{make}?(.+?) {be}+{n}{times}(?:nya)?', (from, by) => ({ act: 'times', from, by })],
  ['kalikan (.+?) (?:dengan )?{n}(?:{times})?(?: ?lipat)?', (from, by) => ({ act: 'times', from, by })],
  ['setengahkan (.+)|(.+?) disetengahkan', (one, two) => ({ act: 'half', from: one ?? two })],
  ['(?:{less}|batalkan|hapus) {half} (?:dari )?(.+)', (from) => ({ act: 'half', from })],
  ['{less} (.+?) (?:{be}|{by}){half}', (from) => ({ act: 'half', from })],
  ['{make}?(.+?) (?:{be}|tinggal |dikurangi |dipotong |berkurang |turun )+{half}', (from) => ({ act: 'half', from })],
  ['({more}|{less}) (.+?) {by}{n}{percent}', (verb, from, by) => ({ act: 'percent', verb, from, by })],
  ['({more}|{less}) {n}{percent} (?:dari )?(.+)', (verb, by, from) => ({ act: 'percent', verb, from, by })],
  ['(.+?) (naik|ditambah|dinaikkan|turun|dikurangi|diturunkan|dipotong) {by}{n}{percent}', (from, verb, by) => ({ act: 'percent', verb, from, by })],
  // Jumlah porsi yang disebut
  ['({more}|{less}) (?:lagi )?{n} (?:porsi )?(.+?)(?: lagi)?', (verb, by, from) => ({ act: goalLess.test(verb) ? 'subtract' : 'add', from, by })],
  ['({more}|{less}) (.+?) {by}{n}{p}', (verb, from, by) => ({ act: goalLess.test(verb) ? 'subtract' : 'add', from, by })],
  ['(.+?) (ditambah|tambah|naik|dikurangi|kurangi|turun) {by}{n}{p}', (from, verb, by) => ({ act: goalLess.test(verb) ? 'subtract' : 'add', from, by })],
  ['(?:jadikan|buat|ubah|ganti|atur|set|setel|tetapkan|{more}|{less}) (.+?)(?: (?:dari )?\\d+(?: porsi)?)? (?:(?:jadi|menjadi|ke|sebanyak) )+{n}{p}', (from, by) => ({ act: 'set', from, by })],
  ['jadikan (.+?) {n}{p}', (from, by) => ({ act: 'set', from, by })],
  ['(.+?)(?: (?:di)?(?:tambah|naik(?:kan)?|kurangi|turun(?:kan)?|ubah|ganti))?(?: (?:jadi|menjadi|cukup)| ?[:=]) ?{n}{p}', (from, by) => ({ act: 'set', from, by, named: true })],
  // Penggantian menu
  ['(?:ganti|tukar|ubah) (?:{n} (?:porsi )?|({half}) (?:dari )?)?(.+?) (?:dengan|jadi|menjadi|pakai|ke|sama) (?:{n} (?:porsi )?)?(.+)', (by, half, from, toBy, to) => ({ act: 'swap', from, by, half, to, toBy })],
  ['(.+?) (?:di)?(?:ganti|tukar|ubah)(?: (?:dengan|jadi|menjadi|pakai|ke|sama))? (?:{n} (?:porsi )?)?(.+)', (from, toBy, to) => ({ act: 'swap', from, to, toBy, named: true })],
  ['(.+?) (?:jadi|menjadi) (.+)', (from, to) => ({ act: 'swap', from, to, named: true })],
  ['(?:ganti|tukar) (.+)|(.+?) (?:diganti|ditukar)', (one, two) => ({ act: 'swap', from: one ?? two, to: '' })],
  ['(?:batal(?:kan)?|hapus|coret|hilangkan|keluarkan) (.+)|(.+?) (?:di(?:batalkan|hapus|coret|hilangkan|keluarkan)|batal)', (one, two) => ({ act: 'cancel', from: one ?? two })],
  ['{n} (?:porsi )?(.+?) lagi', (by, from) => ({ act: 'add', from, by })],
  // "40 nasi ayam kuning" mengisi pesanan kalau menu itu belum ada
  ['(?:(?:pesan|pesanan|order)(?:nya)?(?: baru)?:? )?{n} (?:porsi )?(.+)', (by, from) => ({ act: 'order', from, by })]
].map(([source, read]) => [new RegExp(`^(?:${source.replace(/\{([a-z]+)\}/g, (_mark, name) => goalOrderPieces[name])})$`), read]);

const goalMenu = (id) => menus.find((menu) => menu.id === id);
const goalMenuList = (ids) => listText(ids.map((id) => menuName(goalMenu(id))));
const goalCount = (written) => goalNumberWords.includes(written) ? goalNumberWords.indexOf(written) : Number(written.replace(',', '.'));
const goalWholeNumbers = () => say('Jumlah porsi harus bilangan bulat, tanpa titik atau koma.', 'Portions must be whole numbers, without a decimal point or comma.');
const goalCartChanges = (before, after) => menus.flatMap(({ id }) => (before[id] || 0) === (after[id] || 0) ? [] : [{ menuId: id, before: before[id] || 0, after: after[id] || 0 }]);

// Mengembalikan daftar id karena satu sebutan seperti "ayam" bisa cocok dengan lebih dari satu menu.
function goalDish(words, cart, nicknames, anyDish = false) {
  const label = words.trim().replace(/^(?:(?:semua|seluruh|jumlah|total|porsi|menu|pesanan) )+(?=\S)/, '').replace(/ (?:semua|itu|ini|tadi|dari (?:pesanan|daftar))(?:nya)?$/, '').replace(/nya$/, '');
  if (Object.hasOwn(goalDishNames, label)) return [goalDishNames[label]];
  const options = nicknames && Object.hasOwn(goalDishNicknames, label) ? goalDishNicknames[label] : [];
  const ordered = options.filter((id) => cart[id]);
  return ordered.length ? ordered : anyDish && options.length ? options : null;
}

// Hasilnya berupa perubahan pesanan, atau pertanyaan jika menu atau jumlahnya belum pasti.
function goalOrderChange(message, state) {
  const text = message.toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim();
  if (!text || goalOfflineUpdate(text, true)) return null;
  // "Tambah 20 risoles dan 5 rendang" memakai satu kata kerja untuk beberapa menu.
  const [, verb, list] = /^(?:(tambah(?:kan)?|kurangi|kurangkan) )?(.+)$/.exec(text);
  const items = list.split(/ ?, (?:dan )?| (?:dan|sama|serta) /);
  if (items.length > 1 && items.length <= menus.length && items.every((item) => /\d/.test(item))) {
    const changes = items.map((item) => {
      const command = verb ? `${verb} ${item}` : item;
      return goalOfflineUpdate(command) ?? goalOrderChange(command, state);
    });
    if (changes.every((change) => change?.changes?.length === 1)) return { changes: changes.flatMap((change) => change.changes) };
  }
  for (const [pattern, read] of goalOrderRules) {
    const found = pattern.exec(text);
    const change = found && goalOrderResult(text, read(...found.slice(1)), state);
    if (change) return change;
  }
  return null;
}

// Menu yang belum dipesan tidak bisa dikurangi, dihapus, atau diganti.
function goalAbsentDish(changes, cart) {
  const absent = changes?.find(({ menuId, operation, portions }) => !cart[menuId] && (operation === 'subtract' || (operation === 'set' && portions === 0)));
  if (!absent) return '';
  const { name, en } = goalMenu(absent.menuId);
  const order = goalOrderList(cart);
  return say(`${name} belum ada di pesanan. ${order ? `Pesanan sekarang ${order}.` : 'Pesanan masih kosong.'}`, `${en} is not in the order. ${order ? `It currently has ${order}.` : 'The order is still empty.'}`);
}

// Tanda [menu] pada command diisi nama menu dari jawaban berikutnya.
const goalWhichDish = (ids, command) => ({ command, question: say(`Menu mana yang kamu maksud? Pilihannya ${goalMenuList(ids)}.`, `Which dish do you mean? The choices are ${goalMenuList(ids)}.`) });

function goalOrderResult(text, { act, verb, from, by, half, to, toBy, named }, state) {
  const { cart } = state;
  const ordered = menus.map(({ id }) => id).filter((id) => cart[id]);
  if (act === 'which') return ordered.length ? goalWhichDish(ordered, `${verb} [menu]`) : null;
  const counted = ['add', 'subtract', 'set', 'order'].includes(act);
  // Saat stok sedang ditanyakan, "ayam 5" bisa berarti stok, tetapi "gandakan ayam" tetap pesanan.
  const nicknames = !counted || state.awaiting?.kind !== 'stock';
  const whole = !counted && goalWholeOrder.test(from);
  const found = whole ? ordered.map((id) => [id])
    : from.split(/ ?, (?:dan )?| (?:dan|sama|serta) /).map((words) => goalDish(words, cart, nicknames && !(named && counted), act === 'add'));
  if (!found.length || found.includes(null)) return null;
  const unclear = found.find((ids) => ids.length > 1);
  if (unclear) return goalWhichDish(unclear, text.replace(from, '[menu]'));
  let ids = [...new Set(found.flat())];
  const [first] = ids;
  const { name, en } = goalMenu(first);
  const written = !/[.,]/.test(`${by ?? ''}${toBy ?? ''}`);

  if (counted) {
    const portions = goalCount(by);
    if (ids.length > 1 || (act === 'order' && (cart[first] || !written || !portions))) return null;
    if (written) return { changes: [{ menuId: first, operation: act === 'order' ? 'add' : act, portions }] };
    return act === 'set' ? { question: `${goalWholeNumbers()} ${say(`Tulis lagi, misalnya “Ubah ${name} jadi 20”.`, `Try again, for example “Set ${en} to 20”.`)}` }
      : { ask: { menuId: first, operation: act }, reason: goalWholeNumbers() };
  }

  const missing = goalMenu(ids.find((id) => !cart[id]));
  if (missing && ['cancel', 'swap'].includes(act)) return { question: goalAbsentDish([{ menuId: missing.id, operation: 'subtract' }], cart) };
  if (missing) return { question: say(`${missing.name} belum ada di pesanan. Tulis jumlah porsinya dulu, misalnya “Tambah 10 ${missing.name}”.`, `${missing.en} is not in the order yet. Give the number of portions first, for example “Add 10 ${missing.en}”.`) };
  if (act === 'cancel') return { changes: ids.map((menuId) => ({ menuId, operation: 'set', portions: 0 })) };

  if (act === 'swap') {
    const others = whole ? cart : Object.fromEntries(Object.entries(cart).filter(([id]) => !ids.includes(id)));
    // Setelah "ganti … dengan", nama pendek seperti "ayam" pasti menunjuk menu, bukan stok bahan.
    const wanted = to ? to.split(' atau ').map((words) => goalDish(words, others, true, true)?.filter((id) => whole || !ids.includes(id))) : [];
    const targets = wanted.every((options) => options?.length) ? [...new Set(wanted.flat())] : [];
    // Bagian setelah nama menu, misalnya ", naikkan anggaran jadi Rp60.000", ikut disimpan.
    const command = to ? `${text.slice(0, text.length - to.length)}[menu]${to.slice(to.split(goalClauseBreak)[0].length)}` : `${text} dengan [menu]`;
    if (!targets.length) {
      if (named) return null;
      const choices = menus.map(({ id }) => id).filter((id) => !ids.includes(id));
      const absent = to && to.split(goalClauseBreak)[0].search(goalSaidRules.foreign) >= 0 ? say(`“${to[0].toUpperCase()}${to.split(goalClauseBreak)[0].slice(1)}” belum ada di katalog StokSiap. `, 'That dish is not in the StokSiap catalog. ') : '';
      return { command, question: `${absent}${say(`Mau diganti dengan menu apa? Pilihan di katalog ${goalMenuList(choices)}.`, `Which dish should replace it? The catalog has ${goalMenuList(choices)}.`)}` };
    }
    if (targets.length > 1) return goalWhichDish(targets, command);
    const [target] = targets;
    ids = ids.filter((id) => id !== target);
    if (!ids.length) return null;
    if (!written || (by !== undefined && ids.length > 1)) {
      return { question: `${goalWholeNumbers()} ${say(`Tulis lagi, misalnya “Ganti 5 ${name} dengan ${goalMenu(target).name}”.`, `Try again, for example “Replace 5 ${en} with ${goalMenu(target).en}”.`)}` };
    }
    const moved = ids.map((menuId) => ({ menuId, operation: 'subtract', portions: half ? cart[menuId] / 2 : by === undefined ? cart[menuId] : goalCount(by) }));
    const uneven = moved.find(({ portions }) => !Number.isInteger(portions));
    if (uneven) return { question: goalUnevenPortions(uneven, cart).question };
    const portions = toBy === undefined ? moved.reduce((sum, item) => sum + item.portions, 0) : goalCount(toBy);
    return { changes: [...moved, ...(portions ? [{ menuId: target, operation: 'add', portions }] : [])] };
  }

  const share = act === 'half' ? -0.5 : act === 'percent' ? goalCount(by) / 100 * (goalLess.test(verb) ? -1 : 1) : goalCount(by) - 1;
  if (!share || (act === 'times' && share < 0)) return null;
  const changes = ids.map((menuId) => ({ menuId, operation: share < 0 ? 'subtract' : 'add', portions: Math.round(cart[menuId] * Math.abs(share) * 1000) / 1000 }));
  const uneven = changes.find(({ portions }) => !Number.isInteger(portions));
  return uneven ? { ...goalUnevenPortions(uneven, cart), ...(ids.length === 1 ? { ask: { menuId: first, operation: uneven.operation } } : {}) } : { changes };
}

function goalUnevenPortions({ menuId, operation, portions }, cart) {
  const { name, en } = goalMenu(menuId);
  const result = number.format(cart[menuId] + (operation === 'add' ? portions : -portions));
  const example = Math.floor(cart[menuId] / 2) || 1;
  const reason = say(`Hasilnya ${result} porsi ${name}, padahal porsi harus bilangan bulat.`, `That gives ${result} portions of ${en}, and portions must be whole numbers.`);
  return { reason, question: `${reason} ${say(`Tulis jumlah akhirnya, misalnya “Ubah ${name} jadi ${example}”.`, `Write the final number, for example “Set ${en} to ${example}”.`)}` };
}

// Alasan seperti "buat tamu tambahan" bukan bagian dari perintah, selama tidak menyebut menu, bahan, uang, atau batas.
const goalChangeStart = '(?:tambah(?:kan)?|kurangi|kurangkan|ganti|tukar|gandakan|setengahkan|batalkan|hapus|ubah|jadikan|naikkan|turunkan)\\b';
const goalPlanTerms = new RegExp(`\\b(?:${[...Object.keys(goalDishNames), ...Object.keys(goalDishNicknames), ...goalStockIds.map((id) => pantry[id].name), ...purchaseSuppliers.map(({ name }) => name)].join('|')}
|anggaran|budget|batas|tenggat|deadline|tiba|stok|porsi|pemasok|supplier|opsi|draf|ongkir|harga|biaya|prioritas|jangan|bukan|kecuali|kalau|kalo|jika|asal(?:kan)?|atau|semua|sisa|lain
|minta|pesan|mau|ingin|pengen|butuh|perlu|request)(?:nya|mu|ku)?\\b`.replaceAll('\n', ''), 'i');
const goalPeopleCount = /\b\d+ (?:orang|tamu|undangan|anak|peserta|karyawan|keluarga|meja|hari)\b/gi;
const goalReasonTail = /\s*,?\s+(?:karena|karna|soalnya|sebab|gara-gara|berhubung|lantaran|buat|untuk|demi|supaya|biar|agar|jaga-jaga)\s+(\S.*)$/i;
const goalReasonClause = /^(?:(?:dan|karena|karna|soalnya|sebab|berhubung|ternyata|katanya|kebetulan)\s+)*(?:(?:akan|bakal|masih|mau)\s+)?(?:ada|tambah|bertambah|tamu|pelanggan|klien|undangan|peserta|acara|pesta|rapat|rombongan|yang datang|orang)(?:nya|ku)?\b/i;

function goalBackground(text) {
  const rest = text.replace(goalPeopleCount, ' ');
  return !/\d/.test(rest) && !goalPlanTerms.test(rest);
}
const goalWithoutReason = (text) => text.replace(goalReasonTail, (tail, reason) => goalBackground(reason) ? '' : tail);

// "Ada tamu tambahan, jadi tambah 5 risoles buat mereka" disisakan "tambah 5 risoles".
function goalCoreCommand(command, state) {
  if (command.length > 400 || goalReadChanges(command, state)) return command;
  // "Katering buat 40 orang, budget 1 juta" menyebut jumlah pesanannya, bukan sekadar latar.
  const said = goalSaidOrder(command, state);
  if (said?.clear && (said.kind || said.uncounted.length || said.differs.length || said.foreign.length)) return command;
  const reads = (text) => Boolean(goalOfflineUpdate(text, true)?.changes?.length || explicitGoalUpdate(text, goalStockStatement(text), state));
  const kept = command.split(new RegExp(`\\s*[,;]\\s+|(?<=[.!?])\\s+|\\s+(?=(?:jadi|makanya|maka)\\s+(?:tolong\\s+|mohon\\s+)?${goalChangeStart})`, 'i'))
    .filter((clause) => clause && !(goalReasonClause.test(clause) && goalBackground(clause)))
    .map((clause) => goalWithoutReason(clause.replace(new RegExp(`^(?:(?:dan|jadi|makanya|maka|karena itu|tolong|mohon)\\s+)+(?=${goalChangeStart})`, 'i'), '')));
  // "Nggak jadi tambah" tidak boleh menyisakan "tambah".
  if (goalCalledOffRules.id.change.test(command)) return command;
  const core = goalCommandText(kept.join(', '));
  if (!core || core === command) return command;
  // Sisa yang langsung terbaca didahulukan dari kalimat penuh yang masih memerlukan pertanyaan.
  return goalReadChanges(core, state) || (!reads(command) && reads(core)) ? core : command;
}

// "Risolesnya lebih banyak dong" menyebut arah tanpa jumlah. Jumlahnya ditanyakan, karena Groq cenderung mengarangnya.
const goalVagueRules = {
  id: {
    more: /\b(?:lebih|kurang) banyak\b|\b(?:di)?(?:perbanyak|banyak(?:in|kan|i))\b|\b(?:ber|di)?tambah(?:in|kan|an)?\b|\bkurang$|\bkurang (?:nih|deh|kayaknya|kayanya)\b/i, twice: /\b(?:2|dua) ?(?:kali|x)\b|\b(?:di)?dobel\b|\bberlipat\b/i, wish: /^(?:(?:aku|saya|gue|gw|kami|kita|pelanggan|klien|customer|tamu|bos)(?:ku|nya)? )?(?:(?:mau|ingin|pengen|pingin|minta|perlu|butuh|pesan|order|request) )+(?:beberapa |sedikit )?(.+)$/i,
    less: /\blebih sedikit\b|\bsedikitin\b|\bterlalu banyak\b|\bkebanyakan(?: (?:nih|deh|sih|kayaknya|kayanya))?$|\bkelebihan\b|\b(?:di)?kurangi\b|\bberkurang\b/i,
    meals: /\b(?:makanan|porsi|pesanan|menu|hidangan|masakan|konsumsi)(?:nya)?\b/i, guests: /\b(?:tamu|undangan|peserta|rombongan)(?:nya)?\b|\borang\b/i, leaving: /\b(?:batal|berkurang|(?:tidak|nggak|gak|ga) jadi|mundur)\b/i,
    asking: /^(?:bisa|boleh|minta)(?:kah)?\b|^(?:gimana|bagaimana) (?:kalau|kalo|jika)\b/i, fine: /^(?:gimana|bagaimana) (?:kalau|kalo|jika)\b|\b(?:enak|bagus|baik|oke|asik|asyik|mantap|senang)(?:nya)? (?:kalau|kalo|jika)\b/g, other: /\b(?:stok|anggaran|budget|harga|biaya|ongkir|murah|mahal|untung|hemat|waktu|pemasok|supplier|opsi|draf|beli|belanja|kemasan|cukup|aman|muat|berapa|kenapa|mengapa|bagaimana|gimana|siapa|kapan|mana|kemarin|sudah|udah|telah|suka|favorit|jangan|kalau|kalo|jika|seandainya|andai(?:kan)?)(?:nya|ku)?\b|^apa(?:kah)?\b/i
  },
  en: {
    more: /\b(?:more|extra|additional|bigger|larger)\b(?! (?:expensive|time|info(?:rmation)?|details?|than|money|or less|about|questions?|options?|suppliers?|help|ideas?)\b)|\bnot enough\b|\btoo few\b/i, twice: /\b(?:doubled?|twice|2x|2 times)\b/i, wish: /^(?:(?:i|we|they|(?:the |my |our )?(?:customers?|clients?|guests?|boss)) (?:(?:would|will|['’]d) )?(?:wants?|needs?|like|love|order(?:ed)?|request(?:ed)?)|(?:i|we)['’]d (?:like|love)|give (?:me|us)|can (?:i|we) (?:have|get))(?: to (?:have|order|get))?(?: (?:some|a few|several|the|any|a|an))* (.+?)(?: (?:please|too|as well))*$/i,
    less: /\b(?:fewer|less|smaller)\b(?! (?:expensive|time|than|money)\b)|\btoo (?:many|much)\b|\bcut (?:down|back)\b/i,
    meals: /\b(?:food|portions?|servings?|orders?|dish(?:es)?|meals?|boxes)\b/i, guests: /\b(?:guests?|people|attendees|visitors|participants)\b/i, leaving: /\b(?:cancel(?:l?ed)?|not coming|dropped out|fewer|less)\b/i,
    asking: /^(?:can|could|may|would) (?:we|i|you)\b|^(?:what|how) (?:about|if)\b/i, fine: /^(?:what|how) (?:about|if)\b|\bnot (?:enough|coming)\b|\b(?:would|['’]d) (?:like|love)\b|\b(?:nice|good|great|better|helpful|lovely) if\b/g, other: /\b(?:stock|budget|price|prices|cost|costs|delivery|cheap(?:er)?|expensive|profit|save|time|suppliers?|options?|draft|buy|shopping|packs?|enough (?:stock|budget)|afford|how|why|who|which|what|when|yesterday|already|was|were|did|like|love|if|don['’]?t|not|check)\b|^(?:is|are|do|does|should|will|has)\b/i
  }
};

// Nama menu Inggris harus memenuhi seluruh sisa kalimat, jadi "some rolls and coffee" tidak dianggap jelas.
function goalVagueWish(words = '') {
  const { dishes, rest } = goalMentions(words);
  return dishes.length === 1 && !/[a-z\d]/.test(rest) ? [dishes[0].id] : [];
}

function goalVagueChange({ written }, command, state) {
  const rules = goalVagueRules[say('id', 'en')];
  const text = (isEnglish() ? written : command).toLowerCase().replace(/[.!?]+$/, '').replace(/^(?:kalau|kalo) (?:bisa|boleh)[, ]+/, '').trim()
    // "Tambah lagi" sama dengan "tambah menu": yang kurang adalah menu dan jumlahnya.
    .replace(isEnglish() ? /^add (?:more|another(?: dish| one)?|something(?: else| more)?|a few more|other dishes)$/ : /^(tambah|kurangi)(?:kan)?(?: lagi| yang lain| menu lain)?$/, isEnglish() ? 'add more dishes' : '$1 menu');
  const rest = text.replace(isEnglish() ? /\b\d+ (?:(?:more|extra|additional|fewer|less) )?(?:guests?|people|attendees|visitors|participants|persons?)\b/g : goalPeopleCount, (part) => part.replace(/\d+/, '')).replace(/\b2 ?(?:kali|x|times)\b/g, ' ');
  if (state.pending || (/[?]\s*$/.test(written) && !rules.asking.test(text))) return null;
  // "Aku mau rendang" menyebut menu tanpa jumlah.
  const [wanted, ...others] = goalDish((rules.wish.exec(isEnglish() ? text : written.toLowerCase().replace(/[.!?]+$/, '').trim())?.[1] ?? '').replace(/ (?:dong|deh|ya|nih|aja|saja|juga)$/, ''), state.cart, true, true) ?? (isEnglish() ? goalVagueWish(rules.wish.exec(text)?.[1]) : []);
  if (wanted && !others.length) return { ask: { menuId: wanted, operation: 'add' }, pending: `tambah ${goalMenu(wanted).name.toLowerCase()}` };
  if (rules.other.test(text.replace(rules.fine, ' '))) return null;
  const guests = rules.guests.test(text);
  const twice = guests && rules.twice.test(text);
  const operation = (guests && rules.leaving.test(text)) || rules.less.test(text) ? 'subtract' : twice || rules.more.test(text) ? 'add' : '';
  const verb = operation === 'subtract' ? 'kurangi' : 'tambah';
  // "Kurangi 5" sudah menyebut jumlah, tinggal menunya.
  const [, start, count] = /^(?:(tambah|kurangi) )?(\d+)(?: porsi)?(?: lagi)?$/.exec(command.toLowerCase()) ?? [];
  if (count && !state.awaiting && (start || /\bpor(?:si|tions?)\b/i.test(written))) return Object.keys(state.cart).length ? goalWhichDish(menus.map(({ id }) => id).filter((id) => state.cart[id]), start ? `${start} ${count} [menu]` : `ubah [menu] jadi ${count}`) : null;
  // "Tambah beberapa risoles dan roti" menyebut barang yang tidak ada di katalog, jadi tidak ditanya jumlahnya saja.
  if (!operation || /\d/.test(rest) || /\b(?:dan|sama|serta|and|plus) (?:(?:beberapa|sedikit|some|a few|a|the) )*(?!tamu|undangan|orang|guests?\b|people\b)[a-z]/.test(goalMentions(text).rest)) return null;
  const named = goalUnique(goalMentions(text).dishes).filter((id) => operation === 'add' || state.cart[id]);
  if (named.length) return { ask: { menuId: named[0], operation }, pending: named.map((id) => `${verb} ${goalMenu(id).name.toLowerCase()}`).join('; ') };
  if (goalMentions(text).ingredients.length || !(guests || rules.meals.test(text))) return null;
  const order = goalOrderList(state.cart);
  if (order && twice) {
    const total = goalTotalPortions(state.cart);
    return { command: 'gandakan semua atau [menu]', question: say(`Mau semua menu digandakan dari ${total} menjadi ${total * 2} porsi? Jawab “ya”. Kalau hanya sebagian, tulis menu dan jumlahnya, misalnya “10 risoles”.`,
      `Do you want every dish doubled, from ${total} to ${countOf(total * 2, 'portion')}? Answer “yes”. For only some dishes, write the dish and number, for example “10 rolls”.`) };
  }
  // "Tamunya nambah 10" sudah menyebut jumlahnya, jadi cukup menunya yang ditanyakan.
  const crowd = order && goalGuestShift(text);
  if (crowd) return { command: `${verb} ${crowd.count} [menu]`, question: operation === 'add' ? say(`Menu mana yang ditambah untuk ${crowd.count} tamu itu? Pesanan sekarang ${order}. Jawab nama menunya, misalnya “risoles”, untuk ${crowd.count} porsi.`, `Which dish should I add for those ${countOf(crowd.count, 'guest')}? The order now has ${order}. Answer with the dish, for example “rolls”, to add ${countOf(crowd.count, 'portion')}.`)
    : say(`Menu mana yang dikurangi untuk ${crowd.count} tamu itu? Pesanan sekarang ${order}. Jawab nama menunya, misalnya “risoles”, untuk ${crowd.count} porsi.`, `Which dish should I reduce for those ${countOf(crowd.count, 'guest')}? The order now has ${order}. Answer with the dish, for example “rolls”, to remove ${countOf(crowd.count, 'portion')}.`) };
  if (!order) return operation === 'add' ? { question: say('Pesanan masih kosong. Tulis menu dan jumlah porsinya, misalnya “40 nasi ayam kuning”.', 'The order is still empty. Write the dish and the number of portions, for example “40 turmeric chicken rice”.') } : null;
  return { command: `${verb} [menu]`, question: operation === 'add' ? say(`Menu mana yang mau ditambah, dan berapa porsi? Pesanan sekarang ${order}. Jawab misalnya “10 risoles”.`, `Which dish do you want more of, and how many portions? The order now has ${order}. Answer with, for example, “10 rolls”.`)
    : say(`Menu mana yang mau dikurangi, dan berapa porsi? Pesanan sekarang ${order}. Jawab misalnya “5 risoles”.`, `Which dish do you want to reduce, and by how many portions? The order now has ${order}. Answer with, for example, “5 rolls”.`) };
}

// Pesanan yang ditulis seperti obrolan dibaca per fakta: menu dan porsinya, uang, jam bahan tiba, lalu stok.
// Kata yang tersisa menentukan nasibnya. Kalau hanya basa-basi, seluruh pesan sudah terbaca. Kata lain dibaca Groq, dengan fakta ini sebagai buktinya.
const goalSmallTalk = new Set(`ada adalah agen aja aku beberapa sedikit alhamdulillah anggota arisan assalamualaikum bahan bakal bantu bantuin bapak baru belanja belanjaan besok bikin bikinin bos bu buat buatin buatkan butuh catat catering
 cuma cuman dan dapat dapet deh dengan depan di dong dus ditambah gan gua gue gw hai hajatan halo hanya hari hitung hitungin hitungkan ibu ini isi itu iya jadi juga jumat kak kakak kami kampus kantor karyawan katering ke kelas keluarga kenduri kita klien
 dapur kondangan lagi lalu lusa makan makasih malam mas masak masuk mau mbak memasak membuat memesan menerima menu min minggu minta mohon nanti nih nikahan oke ok order orderan orang pagi pak pelanggan pembeli pengajian pengen perlu pesan pesanan pesen pesta plus porsi
 rabu rapat rencana rencanain rencanakan resepsi rumah sabtu sama sarapan saya sediain sediakan sekalian sekarang sekolah selamat selasa semua seminar senin serta sebanyak siang siap siapin siapkan sih siswa sore stok subuh susun susunin susunkan syukuran tamu teman terima kasih terus tetangga tolong total trus ulang tahun ultah untuk wib ya yah yaitu yang kamis
 a an and are at bbq boss by catering client clients cook cooking customer customers day dinner event everyone everything for friday from get getting got has have hello help hey hi i in is it kitchen lunch make making me meeting monday my need needed needs new of office on order orders our party people place placed planning please plan prepare received saturday school serve serving some sunday thanks thank the their them there they this thursday to today tomorrow tonight total tuesday us want wanted wants we wednesday wedding will with would you
 like breakfast guests just also says say wrote asked asks setuju menyetujui sepakat deal acc agreed agrees approved confirmed`.split(/\s+/));
// Kata seperti "jangan", "kalau", atau "per" bisa membalik arti angkanya, jadi pesannya tidak dibaca di sini.
const goalTwistWords = new RegExp(`(?<![\\p{L}])(?:jangan|bukan|tidak|tak|nggak|gak|ga|enggak|ngga|tanpa|batal\\p{L}*|dibatal\\p{L}*|kecuali|kalau|kalo|jika|bila|misal\\p{L}*|andai\\p{L}*|seandainya|atau|per|tiap|setiap|kemarin|kemaren|tadi|tadinya|dulu|pernah|biasa\\p{L}*|contoh\\p{L}*|harusnya|seharusnya|sebenarnya|setelah|sesudah|sampai|hampir|lebih|kurang
|(?:di|me|ber)?(?:tambah|kurang|ganti|tukar|ubah|naik|turun|potong|pangkas|hapus|coret)(?:i|in|kan)?|(?:di)?(?:gandakan|setengahkan|dobel)|setengah|separuh|gandakan|berapa|kenapa|apakah|bagaimana|gimana|harga|ongkir|jual|dijual|dp|bayar|dibayar|utang|sisa|tulis\\p{L}*|kirimkan|balas\\p{L}*|surat|chat|wa|whatsapp
|not|no|never|without|cancel\\p{L}*|except|unless|if|suppose|or|each|every|yesterday|last|usually|example|instead|replace|change|swap|reduce|remove|cut|add|more|less|fewer|increase|decrease|double|half|than|rather|should|why|how|what|price|cost|sell|write|message|reply|after)(?![\\p{L}])`.replaceAll('\n', ''), 'u');
const goalLetterRequest = /(?<!\p{L})(?:buat(?:kan|in)?|bikin(?:in|kan)?|tulis(?:kan|in)?|kirim(?:kan|in)?|susun(?:kan|in)?|siap(?:kan|in))\s+(?:\p{L}+\s+)?(?:pesan|balasan|chat|wa|whatsapp|surat|teks|kabar|ucapan)(?:nya)?\s+(?:ke|untuk|buat|kepada|singkat|sopan|konfirmasi)(?!\p{L})/u;
const goalPieceUnits = '(?:(?:porsi|kotak|boks|box|dus|dos|bungkus|pcs|biji|buah|piring|paket|gelas|cup|potong|nasi (?:kotak|box))(?!\\p{L}))';
const goalLongest = (names) => names.sort((one, other) => other.length - one.length).join('|');
const goalSaidDish = `(${goalLongest(Object.keys(goalDishNames))})(?:nya)?`;
const goalSaidItem = `(${goalLongest(goalStockIds.map((id) => pantry[id].name.toLowerCase()))})(?:nya)?`;
const goalSaidCount = '(\\d{1,3}(?:\\.\\d{3})+|\\d+)';
const goalSaidSum = `(${goalSaidMoney}|\\d{4,9})`;
const goalSaidClock = `(?<![\\d.,:])(${goalSaidTime}|(?:jam|pukul)\\s+\\d{1,2}(?![.:]?\\d)|(?<=(?:batas tiba|tenggat|deadline)\\s+)\\d{1,2}(?![.:]?\\d))(?!\\d)`;
// Makanan lain yang sering dipesan. Yang tidak ada di katalog disebutkan, bukan dilewati diam-diam.
const goalFoods = `mie|mi|bihun|kwetiau|bebek|ikan|udang|cumi|kambing|sate|soto|bakso|rawon|gudeg|opor|gulai|semur|tongseng|pecel|gado-gado|karedok|ketoprak|lontong|ketupat|lemper|arem-arem|pastel|lumpia|bolu|brownies|roti|donat|martabak|pempek|siomay|batagor|dimsum|jus|kopi|susu|puding|pudding|salad|sandwich|burger|pizza|pasta|spaghetti|steak|kerupuk|bubur|nugget|sosis
|(?:fried|white|yellow|coconut|grilled|roasted|baked|steamed) \\p{L}+|noodles?|satay|soups?|coffees?|juices?|cakes?|cookies?|bread|toast|fish|shrimp|curry|sandwiches|burgers|pizzas|salads|donuts?|dumplings?|fries|sushi|tacos?`.replaceAll('\n', '');
// Kata seperti "ayam" baru menunjuk menu lain kalau diikuti kata lain, misalnya "ayam goreng".
const goalFoodStarts = 'nasi|ayam|sapi|daging|es|teh|air|sirup|buah|telur|telor|tahu|tempe|sayur|tumis|sop|sup|kue';
// "40 nasi kotak" atau "40 porsi" menyebut jumlah tanpa menunya.
const goalKinds = { nasi: 'Nasi kotak', 'nasi kotak': 'Nasi kotak', 'nasi box': 'Nasi kotak', 'nasi bungkus': 'Nasi kotak', lauk: 'Lauk', snack: 'Kudapan', snacks: 'Kudapan', snek: 'Kudapan', kudapan: 'Kudapan', gorengan: 'Kudapan', jajanan: 'Kudapan', kue: 'Kudapan', minuman: 'Minuman', minum: 'Minuman', drinks: 'Minuman', beverages: 'Minuman' };
const goalPerPortion = '(\\s*(?:/|per|tiap|setiap)\\s*-?\\s*(?:porsi|orang|kotak|boks|box|pax|bungkus|kepala|portion|person|head)|\\s+se(?:porsi|kotak|orang|bungkus))?';
const goalSaidRules = Object.fromEntries(Object.entries({
  people: '(?:(?:untuk|buat|bagi|for)\\s+)?(?:(?:sekitar|kira-kira|kurang lebih|total)\\s+)?(\\d+)\\s+(?:orang|tamu|undangan|anak|peserta|karyawan|siswa|murid|jamaah|pax|people|guests?|persons?|employees|staff|students|kids)(?:nya)?(?!\\p{L})',
  each: `masing-masing(?:nya)?\\s+${goalSaidCount}(?:\\s+${goalPieceUnits})?(?!\\p{L})`,
  // "Buat makan siang jam 12" adalah jam makanannya, bukan jam bahan tiba.
  event: `(?<!\\p{L})((?:acara|makan|rapat|pesta|arisan|syukuran|hajatan|pengajian|nikahan|resepsi|seminar|sarapan|dimakan|disajikan|disantap|dihidangkan|diambil|dipakai|mulai|meeting|lunch|dinner|breakfast|event|party|served?)(?:nya)?(?:\\s+(?!(?:bahan|belanja|tiba|sampai|datang)(?:nya)?(?!\\p{L}))\\p{L}+){0,3}
|(?:dikirim|diantar|dibawa|kirim|antar)\\s+ke\\s+(?!dapur)\\p{L}+(?:\\s+\\p{L}+)?|(?:makanan|masakan|pesanan|katering)(?:nya)?(?:\\s+(?:harus|mesti|sudah|udah|siap|jadi|selesai|diantar|dikirim|sampai|tiba|ada|besok))+|(?:untuk|buat)(?:\\s+(?:besok|lusa|nanti|hari ini|pagi|siang|sore|malam))*|(?:(?:para|semua)\\s+)?(?:tamu|undangan|klien|pelanggan|pembeli|customer|peserta|rombongan)(?:nya)?(?:\\s+(?:akan|bakal|mulai|sudah|udah|baru|mau))*\\s+(?:datang|dateng|tiba|sampai|hadir|kumpul|berkumpul|ambil|ngambil|mengambil|jemput|makan)(?:nya)?(?:\\s+(?:besok|lusa|nanti))*)\\s+(?:(?:sekitar|mulai|pada|at)\\s+)?${goalSaidClock}`,
  budget: `(?<!\\p{L})(?:(?:batas|maksimal|total)\\s+)?(?:anggaran|budget|modal|dana|uang|duit)(?:nya|ku)?(?:\\s+(?:belanja|bahan|aku|saya|kami|kita|klien|pelanggan)(?:nya)?)*\\s*
((?:(?:adalah|itu|cuma|cuman|hanya|maksimal|maksimum|maks|max|sekitar|kira-kira|kurang lebih|paling banyak|paling mentok|paling tinggi|mentok|naik|turun|dinaikkan|dinaikin|naikin|diturunkan|diturunin|ditambah|bertambah|berkurang|jadi|menjadi|ke|sampai|sebesar|di|segini|ada|tinggal|masih|sekarang|boleh|bisa|punya|total|is|are|can|may|could|goes|go|went|increased|raised|up|down|to|of|at|now|[:=])\\s*)*)
${goalSaidSum}${goalPerPortion}(?:\\s+(?:aja|saja|doang|cukup|total|totalnya|semuanya|maksimal|maks|max|mentok|rupiah))*(?![\\p{L}\\d])`,
  budgetAfter: `(?<![\\p{L}\\d.,])${goalSaidSum}\\s+(?:(?:untuk|buat|for)\\s+)?(?:anggaran|budget)(?:nya)?(?:\\s+belanja(?:nya)?)?(?!\\p{L})`,
  stock: `(?<!(?:beli|butuh|perlu|tambah|kurangi|pesan|belanja|need|buy|order)\\s+)(?<!\\p{L})(?:(?:stok|sisa|persediaan)(?:nya)?\\s+)?${goalSaidItem}\\s*(?:(?:stok(?:nya)?|sisa(?:nya)?|di dapur|masih|ada|tinggal|tersisa|cuma|cuman|hanya|sudah|udah|dicek|jadi|sekarang|punya|baru|is|are|has|have|down|to|left|only|at|[:=])\\s*)*(${goalStockNumber})\\s*(${goalStockUnits})(?!\\p{L})(?:\\s+(?:lagi|aja|saja|doang|left|di dapur|in kitchen))*`,
  stockAfter: `(?<!\\p{L})(?:(?:stok|masih|ada|punya|tinggal|sisa|cuma|hanya|have|got)\\s+)+(${goalStockNumber})\\s*(${goalStockUnits})\\s+(?:of\\s+)?${goalSaidItem}(?!\\p{L})`,
  empty: `(?<!\\p{L})(?:stok\\s+)?${goalSaidItem}(?:\\s+(?:stok(?:nya)?|lagi|sudah|udah|pas|ternyata|juga|is|are))*\\s+(?:habis|abis|kosong|nol|out|gone|finished|empty|(?:tidak|nggak|gak|ga) ada)(?!\\p{L})`,
  unchecked: `(?<!\\p{L})(?:stok\\s+)?${goalSaidItem}\\s+(?:(?:masih|juga|stoknya)\\s+)*belum\\s+(?:(?:aku|saya|kami|sempat)\\s+)?(?:dicek|cek|dihitung|hitung|diketahui|tahu|tau|pasti|ditimbang|ketahuan)(?!\\p{L})`,
  arrival: `(?<!\\p{L})((?:(?:semua|seluruh|semuanya|bahan|bahan-bahan|belanjaan|barang|kiriman|pengiriman|di|ke|dapur|rumah|harus|mesti|musti|wajib|kudu|perlu|boleh|bisa|sudah|udah|udh|paling|lambat|telat|terlambat|maksimal|maksimum|maks|max|batas|waktu|tenggat|deadline|tiba|sampai|sampe|nyampe|datang|dateng|dikirim|diantar|dianter|diterima|ada|siap|ready|masuk|mundur|diundur|undur|sebelum|pada|jadi|menjadi|nanti|besok|by|before|arrive|at|in|kitchen|until)(?:nya)?\\s*[:=]?\\s+)*)
${goalSaidClock}((?:\\s+(?:bahan|semua|semuanya|sudah|udah|harus|mesti|ada|tiba|sampai|datang|di dapur|paling lambat|pas|teng|lengkap|siap)(?:nya)?(?!\\p{L}))*)`,
  countDish: `(?<![\\p{L}\\d.,])${goalSaidCount}\\s*(?:${goalPieceUnits}\\s+)?((?:(?!(?:dan|sama|serta|plus|and|with|ribu|rb|juta|jt|kilo\\p{L}*|kg|gram|g|liter|l|ml|butir|lembar|jam|pukul|pagi|siang|sore|malam|wib)(?!\\p{L}))\\p{L}+\\s+){0,2}?)${goalSaidDish}(?:\\s+${goalPieceUnits})?(?!\\p{L})`,
  dishCount: `(?<!\\p{L})${goalSaidDish}\\s*(?:(?:[:=x(]|sebanyak|ada|itu)\\s*)?${goalSaidCount}(?:\\s*${goalPieceUnits})?(?![\\p{L}\\d]|[.,:]\\d)`,
  dish: `(?<!\\p{L})${goalSaidDish}(?!\\p{L})`,
  // "10 risoles lagi" dan "tambahan 10 risoles" menambah pesanan. "30 risoles aja" dan "bukan 20" menyebut jumlah akhirnya.
  more: `(?<!\\p{L})(?:${goalSaidDish}(?:\\s*${goalSaidCount})?(?:\\s+${goalPieceUnits})?\\s+(?:lagi|tambahan|ekstra|extra|more|additional)|(?:(?:pesan|order|minta|mau|butuh|perlu|beli|masuk)\\s+lagi|(?:di|me|ber)?tambah(?:in|kan)?|(?:di|me)?nambah(?:in)?|tambahan|ekstra|extra|more|another|additional)(?:\\s+(?:pesanan|order|orderan|sebanyak|jadi))*[\\s:,]+${goalSaidCount}\\s*(?:${goalPieceUnits}\\s+)?${goalSaidDish})(?!\\p{L})`,
  only: `(?<!\\p{L})(?:(?:${goalLongest(Object.keys(goalDishNames))})nya\\s+${goalSaidCount}|${goalSaidDish}\\s*${goalSaidCount}(?:\\s*${goalPieceUnits})?\\s+(?:aja|saja|doang|cukup)|(?:cuma|cuman|hanya|cukup|totalnya|total)\\s+(?:(?:mau|butuh|perlu|pesan|minta|jadi)\\s+)?(?:${goalSaidCount}\\s*(?:${goalPieceUnits}\\s+)?${goalSaidDish}|${goalSaidDish}\\s*${goalSaidCount}))(?!\\p{L})|(?<![\\p{L}\\d.,])${goalSaidCount}\\s*(?:${goalPieceUnits}\\s+)?${goalSaidDish}\\s+(?:aja|saja|doang|cukup)(?!\\p{L})`,
  instead: `(?:,\\s*)?(?<!\\p{L})bukan(?:nya)?\\s+${goalSaidCount}(?:\\s*${goalPieceUnits})?(?=\\s*(?:$|[|,.;!]))`,
  foreign: `(?<![\\p{L}\\d])(?:${goalSaidCount}\\s*(?:${goalPieceUnits}\\s+)?)?((?:(?<=\\d\\s*)(?:\\p{L}+\\s+)?(?:${goalFoods})|(?:${goalFoods})|(?:${goalFoodStarts})(?=\\s+\\p{L}))(?:\\s+\\p{L}+){0,3})(?:\\s+${goalSaidCount}(?:\\s*${goalPieceUnits})?)?(?![\\p{L}\\d])`,
  kind: `(?<![\\p{L}\\d.,])${goalSaidCount}\\s*(?:(?:porsi|paket|kotak|box|boks)\\s+)?(${goalLongest([...Object.keys(goalKinds), ...Object.keys(goalDishNicknames), 'kotak', 'boks', 'box', 'boxes', 'bungkus', 'porsi', 'paket', 'makanan', 'menu', 'hidangan', 'meals', 'dishes', 'plates', 'servings'])})(?!\\p{L})`,
  money: `(?<=[|,.;(]\\s*|(?<!\\p{L})(?:dengan|pakai|cuma|hanya|maksimal|maks|max|dan)\\s+)${goalSaidSum}(?:\\s+(?:aja|saja|doang|cukup|maksimal|max|total))*(?=\\s*(?:$|[|,.;)]))`
}).map(([name, source]) => [name, new RegExp(source.replaceAll('\n', ''), 'gu')]));

function goalSaidOrder(message, state, verb = '') {
  const text = message.toLowerCase().replace(/\s+/g, ' ').trim();
  if (text.length > 600 || text.includes('?') || (verb !== 'add' && !/\d|habis|abis|kosong|belum/.test(text)) || goalLetterRequest.test(text)) return null;
  const facts = { changes: [], stockUpdates: [], unknownStock: [] };
  const said = { people: 0, each: 0, share: 0, clear: true, same: [], differs: [], uncounted: [], foreign: [], kind: null };
  let rest = ` ${text} `;
  // Bagian yang dipakai diganti "|". Hasil false berarti bunyinya ganda, jadi dibiarkan dan pesannya tidak dianggap jelas.
  const take = (rule, read) => { rest = rest.replace(goalSaidRules[rule], (match, ...groups) => { if (read(...groups) !== false) return ' | '; said.clear = false; return match; }); };
  const once = (key, value) => value != null && (!Object.hasOwn(facts, key) || facts[key] === value) && ((facts[key] = value), true);
  const stockOf = (name) => goalStockIds.find((id) => pantry[id].name.toLowerCase() === name);
  const money = (amount) => { const value = goalParseBudget(amount); return value > 0 && value <= 100000000 ? value : null; };
  take('people', (count) => said.people ? false : (said.people = Number(count)) > 0);
  take('each', (count) => said.each ? false : (said.each = Number(count.replaceAll('.', ''))) > 0);
  take('event', (words, time) => {
    // "Makan siang jam 12" sudah jelas siangnya. Untuk acara lain, "jam 9" saja belum tentu pagi.
    const hour = Number(/\d{1,2}/.exec(time)[0]);
    const part = /siang|lunch/.test(words) ? (hour >= 10 || hour <= 3) && 'siang' : /malam|dinner/.test(words) ? hour >= 5 && 'malam' : /sarapan|pagi|breakfast/.test(words) && 'pagi';
    const clock = goalParseDeadline(time) ?? (part ? goalParseDeadline(`${hour} ${part}`) : null);
    return !clock || once('event', clock);
  });
  let anchored = false;
  take('budget', (join, amount, share) => {
    // "Naik jadi 75 ribu" menyebut angka akhir, "naik 10 ribu" menyebut selisihnya.
    const moved = /(?<!\p{L})(?:(turun|diturun\p{L}*|berkurang|down)|naik|dinaik\p{L}*|naikin|ditambah|bertambah|goes|go|went|increased|raised|up)(?!\p{L})/u.exec(join);
    if (moved && (!/(?<!\p{L})(?:jadi|menjadi|ke|sampai|to)(?!\p{L})/u.test(join) || goalBudgetDirectionConflict(moved[1] ? 'turun' : 'naik', money(amount) ?? 0, state.budget))) return false;
    anchored = true;
    if (share) return !said.share && Boolean(said.share = money(amount));
    return once('budget', money(amount));
  });
  take('budgetAfter', (amount) => (anchored = true) && once('budget', money(amount)));
  const stocked = (name, amount, unit) => {
    const quantity = goalThousandsStock.test(amount) || /^[+-]/.test(amount) ? null : goalParseStock(stockOf(name), amount, unit);
    return quantity !== null && !facts.stockUpdates.some(({ ingredient }) => ingredient === stockOf(name)) && Boolean(facts.stockUpdates.push({ ingredient: stockOf(name), quantity }));
  };
  take('stock', stocked);
  take('stockAfter', (amount, unit, name) => stocked(name, amount, unit));
  take('unchecked', (name) => Boolean(facts.unknownStock.push(stockOf(name))));
  take('empty', (name) => !facts.stockUpdates.some(({ ingredient }) => ingredient === stockOf(name)) && Boolean(facts.stockUpdates.push({ ingredient: stockOf(name), quantity: 0 })));
  take('arrival', (lead, time, tail) => {
    anchored ||= /[a-z]/.test(`${lead}${tail}`.replace(/\b(?:nanti|besok|pada|at|di|pas|teng|sudah|udah)\b/g, ''));
    const clock = goalParseDeadline(time);
    const hour = Number(/\d{1,2}/.exec(time)[0]);
    return clock ? once('deadline', clock) : hour >= 1 && hour <= 12 && once('hour', hour);
  });
  if (facts.deadline) delete facts.hour;

  const read = (rule, order) => {
    const counts = [];
    const left = rest.replace(goalSaidRules[rule], (_match, ...groups) => { const [name, count, between = ''] = order(groups); counts.push([goalDishNames[name], Number(count.replaceAll('.', ''))]); return ` | ${between}`; });
    return { counts, left, tidy: counts.length > 0 && !/\d/.test(left.replace(goalSaidRules.money, ' ')) && left.search(goalSaidRules.dish) < 0 };
  };
  const options = [read('countDish', ([count, between, name]) => [name, count, between]), read('dishCount', ([name, count]) => [name, count])];
  const best = options.find(({ tidy }) => tidy) ?? options.sort((one, other) => other.counts.length - one.counts.length)[0];
  const named = [...rest.matchAll(goalSaidRules.dish)].map(([, name]) => goalDishNames[name]);
  const shared = said.each || said.people;
  let ordered = best.counts;
  if (ordered.length) rest = best.left;
  else if (named.length && shared) {
    // "Nasi ayam kuning dan risoles buat 40 orang" berarti satu porsi per orang.
    ordered = named.map((id) => [id, shared]);
    said.counted = !said.each;
    rest = rest.replace(goalSaidRules.dish, ' | ');
  }
  if (new Set(ordered.map(([id]) => id)).size !== ordered.length || ordered.some(([, count]) => !count)) said.clear = false;
  const more = verb === 'add' || (ordered.length > 0 && text.search(goalSaidRules.more) >= 0);
  let only = !more && (verb === 'set' || (ordered.length === 1 && text.search(goalSaidRules.only) >= 0));
  if (more) rest = rest.replace(/(?<!\p{L})(?:(?:(?:di|me|ber)?tambah(?:in|kan)?|(?:di|me)?nambah(?:in)?)(?=(?:\s+(?:pesanan|order|orderan|sebanyak|jadi))*[\s:,]+\|)|tambahan|ekstra|extra|more|another|additional)(?!\p{L})/gu, ' ');
  else if (ordered.length === 1) rest = rest.replace(goalSaidRules.instead, (match, count) => Number(count.replaceAll('.', '')) === state.cart[ordered[0][0]] ? ((only = true), ' ') : match);
  for (const [menuId, portions] of ordered) {
    const now = state.cart[menuId];
    if (!now || more) facts.changes.push({ menuId, operation: 'add', portions });
    else if (now === portions) said.same.push(menuId);
    else if (only) facts.changes.push({ menuId, operation: 'set', portions });
    // Menu yang sudah dipesan dengan jumlah lain bisa berarti total baru atau tambahan.
    else said.differs.push({ menuId, portions });
  }
  rest = rest.replace(goalSaidRules.dish, (match, name) => {
    const id = goalDishNames[name];
    if (state.cart[id] || ordered.some(([menuId]) => menuId === id)) return match;
    if (!said.uncounted.includes(id)) said.uncounted.push(id);
    return ' | ';
  }).replace(goalSaidRules.foreign, (match, before, written, after) => {
    const words = written.split(' ');
    const end = words.findIndex((word, index) => index && (goalSmallTalk.has(word) || goalSmallTalk.has(word.replace(/nya$/, ''))));
    const name = words.slice(0, end < 0 ? words.length : end).join(' ');
    if (new RegExp(`^(?:${goalFoodStarts})$`).test(name) || Object.hasOwn(goalKinds, name) || name.search(goalSaidRules.dish) >= 0) return match;
    said.foreign.push({ name, count: Number((before ?? after ?? '0').replaceAll('.', '')) });
    return ` | ${end < 0 ? '' : words.slice(end).join(' ')} `;
  });
  if (!ordered.length && !said.uncounted.length && !said.foreign.length) {
    rest = rest.replace(goalSaidRules.kind, (match, count, name) => {
      if (said.kind) { said.clear = false; return match; }
      said.kind = { count: Number(count.replaceAll('.', '')), name };
      return ' | ';
    });
    if (!said.kind && shared && !Object.keys(state.cart).length) said.kind = { count: shared, name: '' };
    // "Tambah minuman" menyebut jenisnya tanpa jumlah.
    if (!said.kind && verb === 'add') rest = rest.replace(new RegExp(`^\\s*(?:(?:beberapa|sedikit|some)\\s+)?(${goalLongest([...Object.keys(goalKinds), ...(state.awaiting?.kind === 'stock' ? [] : Object.keys(goalDishNicknames))])})(?=\\s*$)`, 'u'), (_match, name) => { said.kind = { count: 0, name }; return ' | '; });
  }
  if (!Object.hasOwn(facts, 'budget') && (ordered.length || anchored)) take('money', (amount) => once('budget', money(amount)));
  if (said.share) {
    const portions = ordered.reduce((sum, [, count]) => sum + count, 0) || goalTotalPortions(state.cart);
    if (portions && once('budget', money(String(said.share * portions)))) said.portions = portions;
    else said.clear = false;
  }
  if (goalTwistWords.test(rest)) return null;
  const words = rest.match(/[\p{L}\d]+(?:[-'’][\p{L}\d]+)*/gu) ?? [];
  said.unread = words.filter((word) => !goalSmallTalk.has(word) && !goalSmallTalk.has(word.replace(/(?:nya|ku)$/, '')));
  // Uang atau jam tanpa keterangan hanya jelas di samping pesanan, anggaran, atau batas tiba.
  said.patch = Object.fromEntries(Object.entries(facts).filter(([, value]) => !Array.isArray(value) || value.length));
  said.complete = said.clear && !said.unread.length && !said.differs.length && !said.uncounted.length && !said.foreign.length && !said.kind;
  if (ordered.length || anchored || facts.stockUpdates.length || facts.unknownStock.length || (facts.event && state.awaiting?.kind === 'deadline' && !said.unread.length)) return said;
  return said.clear && !said.unread.length && (said.uncounted.length || said.foreign.some(({ count }) => count || verb === 'add') || said.kind) ? said : null;
}

// "Tambah 10 nasi goreng" atau "tambah minuman": yang diminta tidak ada di katalog, atau baru jenisnya yang disebut.
function goalSaidExtra(command, state) {
  const [, wanted] = /^(?:(?:klien|pelanggan|pembeli|customer|tamu|bos|aku|saya|gue|kami|kita)(?:nya|ku)?\s+(?:(?:minta|mau|ingin|pengen|juga)\s+)+)?(?:di|me|ber)?tambah(?:kan|in|i|an)?\s+(.+)$/i.exec(command) ?? [];
  const said = wanted ? goalSaidOrder(wanted.replace(/[.!]+$/, ''), state, 'add') : null;
  return said && (said.foreign.length || said.kind) && !said.unread.length && !Object.keys(said.patch).some((key) => key !== 'changes') ? said : null;
}

// "Klien nggak jadi nambah 10 risoles" berarti tidak ada yang ditambah. "Klien nggak jadi pesan risoles" berarti menunya dibatalkan.
const goalCalledOffRules = {
  id: {
    change: /(?<!\p{L})(?:(?:tidak|nggak|gak|ga|gk|enggak|ngga|tak|belum)\s+(?:jadi|mau|ingin|pengen|pingin|akan|bakal)|batal)\s+(?:(?:me|di|ber)?(?:tambah|nambah|kurang|ngurang|ganti|ngganti|ubah|ngubah|naik|turun|undur|mundur|maju|geser|ganda|dobel))\p{L}*/iu,
    dish: /(?<!\p{L})(?:(?:tidak|nggak|gak|ga|gk|enggak|ngga|tak)\s+(?:jadi|mau|usah|ingin|pengen|pingin|pakai|pake|pesan|order|butuh|perlu|ambil|beli)|(?:di)?(?:batal|cancel)(?:kan|in)?)(?!\p{L})/iu,
    words: new Set('tidak nggak gak ga gk enggak ngga tak usah batal batalkan batalin dibatalkan dibatalin cancel dicancel ingin pingin pakai pake order butuh ambil beli dipesan dipakai dipake diambil dimasak dibuat dibeli katanya ternyata kayaknya semuanya tadi customer karena tapi acara pesta rapat datang tambahan suka boleh bisa'.split(' ')), more: /(?<!\p{L})(?:(?:me|di)?tambah|nambah)/iu,
    order: /^(?:tolong |mohon )?(?:batal(?:kan|in)?|cancel) (?:tambahan )?\d+ (?:porsi )?/i, join: /(\s*[,;.]\s+|\s+(?:tapi|tetapi|terus|lalu|dan)\s+)/,
    swap: /^(?:nya)?[\s,.]*(?:(?:(?:tapi|terus|dan|klien|pelanggan|dia|mereka)\s+)*(?:mau(?:nya)?|ganti(?:nya|in|kan)?|diganti|minta(?:nya)?|pengen(?:nya)?|pilih|pakai|pake|jadi(?:nya)?|tukar|ditukar)|tapi|tetapi|melainkan)\s+(?:(?:dengan|ke|jadi|pakai|pake|sama|menu|yang|aja|pesan)\s+)*(?:(\d+)\s+(?:porsi\s+)?)?$/,
    kept: /(?<!\p{L})(?:tidak|nggak|gak|ga|gk|enggak|ngga|tak)\s+(?:jadi\s+)?(?:di)?(?:batal|cancel)/iu, avoid: /(?<!\p{L})(?:tidak|nggak|gak|ga|gk|enggak|ngga|tak)\s+(?:(?:mau|boleh|bisa)\s+(?:makan|pakai|pake)|mau|pakai|pake|ingin|pengen|pingin|suka|boleh|makan)(?!\p{L})/iu, and: /^(?:nya)?\s*(?:,|&|dan|sama|serta|atau)(?:\s*(?:dan|juga))?\s*$/
  },
  en: {
    change: /\b(?:no longer|not|never|(?:do|does|did|is|are|was|wo|would|ca|ai)n['’]t|against|changed (?:their|his|her|our|my) minds? (?:about|on))\b(?:(?!\b(?:but|so|and|then|instead)\b)[^.?!,;])*\b(?:add(?:ing|ed)?|more(?! than)|extra|additional|another|rais\w+|increas\w+|lower\w*|reduc\w+|chang(?:e|ing)|replac\w+|swap\w*|go(?:ing)? (?:up|down)|mov(?:e|ing)|extend\w*|postpon\w+)\b|^no more\b/i,
    dish: /\b(?:no longer (?:wants?|needs?|orders?|ordering|requires?|taking)|(?:not|(?:do|does|did|wo|would|is|are)n['’]t) (?:want|need|order(?:ing)?|require|take|taking|going (?:with|for))|cancel(?:s|l?ed|l?ing)?|called off)\b/i,
    words: new Set(`no longer not never do does did don't doesn't didn't won't wouldn't isn't aren't would cancel cancels canceled cancelled canceling cancelling called off want need needs order orders ordering require requires take taking going go any anymore now after all already been was were be so and he she guest boss whole entire thing eat extra additional more`.split(' ')), more: /\b(?:add\w*|more|extra|additional|another)\b/i,
    order: /^(?:please )?cancel (?:the )?(?:extra |additional )?\d+ (?:extra |additional |portions? of )?/i, join: /(\s*[,;.]\s+|\s+(?:but|then|so|and)\s+)/i,
    swap: /^[\s,.]*(?:(?:is|are|was|were|has|have|been|but|so|and|then|they|he|she|we|i|the|client|customer)(?:'d)?[\s,.]+)*(?:wants?|prefers?|(?:would )?(?:like|prefer|rather have)|use|make it|swap(?: it| them)? (?:for|with)|replace(?: it| them)? with|go with|have)\s+(?:(?:the|some)\s+)*(?:(\d+)\s+(?:portions? of\s+)?)?$/,
    kept: /(?:\b(?:not|never)|n't)\s+(?:been\s+|being\s+)?cancel/i, avoid: /(?:\b(?:no longer|not)|n't)\s+(?:wants?|likes?|eats?|have|uses?)\b/i, and: /^\s*(?:,|&|and|or)(?:\s*(?:and|the|also))*\s*$/
  }
};

function goalCalledOff({ written, message }, command, state) {
  const rules = goalCalledOffRules[say('id', 'en')];
  const text = (isEnglish() ? written : command).toLowerCase().replace(/’/g, '\'').replace(/[.!\s]+$/, '');
  if (/[?]/.test(message) || text.length > 160) return null;
  const { dishes, ingredients, rest } = goalMentions(text);
  const ids = goalUnique(dishes);
  const [count, ...others] = rest.match(/\d+/g) ?? [];
  // "Klien nggak mau rendang, maunya ayam kecap" adalah penggantian menu.
  const [from, to] = [...dishes].sort((one, other) => one.start - other.start);
  if (rules.kept.test(text)) return { hold: true };
  if (dishes.length === 2 && ids.length === 2) {
    const between = text.slice(from.end, to.start);
    const after = /^\s*(\d+)?[\s.!,]*(?:(?:aja|saja|ya|dong|deh|porsi|instead|please|portions?)[\s.!,]*)*$/.exec(text.slice(to.end));
    const wanted = after && (rules.dish.test(text.slice(0, from.start)) ? rules.swap.exec(between) : rules.dish.test(between) && rules.swap.exec(between.replace(rules.dish, ' ')));
    const amount = wanted && (wanted[1] ?? after[1]);
    if (wanted) return { command: `${state.cart[from.id] ? `ganti ${goalMenu(from.id).name.toLowerCase()} dengan` : 'tambah'} ${amount ? `${amount} ` : ''}${goalMenu(to.id).name.toLowerCase()}` };
  }
  if (rules.change.test(text)) {
    if (ids.length !== 1 || !count || others.length || !rules.more.test(rest)) return { hold: true };
    const { name, en } = goalMenu(ids[0]);
    const now = state.cart[ids[0]] || 0;
    return { text: now > Number(count) ? say(`Oke, tidak ada yang kutambah. ${name} sekarang ${number.format(now)} porsi. Kalau tambahan ${count} porsi itu sudah telanjur masuk, tulis “Kurangi ${count} ${name.toLowerCase()}”.`,
      `Okay, I am not adding anything. The order has ${countOf(now, 'portion')} of ${en}. If that already includes the extra ${count}, write “Remove ${count} ${en.toLowerCase()}”.`)
      : say(`Oke, tidak ada yang kutambah. ${now ? `${name} tetap ${number.format(now)} porsi.` : `${name} memang belum ada di pesanan.`}`, `Okay, I am not adding anything. ${now ? `The order still has ${countOf(now, 'portion')} of ${en}.` : `${en} is not in the order.`}`) };
  }
  const avoided = rules.avoid.test(text);
  if (!rules.dish.test(text) && !avoided) return null;
  if (purchaseSuppliers.some(({ name }) => text.includes(name.toLowerCase()))) return goalSupplierNews(text) || /tutup|libur|buka|habis|open|clos/.test(text) ? null : { hold: true };
  if ((rest.match(/[\p{L}]+(?:'\p{L}+)?/gu) ?? []).some((word) => !goalSmallTalk.has(word) && !rules.words.has(word) && !rules.words.has(word.replace(/(?:nya|ku)$/, '')) && !goalSmallTalk.has(word.replace(/(?:nya|ku)$/, '')))) return null;
  if (!ids.length && !count && avoided && goalUnique(ingredients).length === 1 && !Object.hasOwn(goalDishNicknames, pantry[ingredients[0].id].name.toLowerCase())) {
    const name = itemInText(pantry[ingredients[0].id]);
    return { text: goalWithoutAnswer(say(`menu tanpa ${name}`, `dishes without ${name}`), state) };
  }
  if (!rules.dish.test(text)) {
    if (ids.length !== 1 || count || !state.cart[ids[0]]) return null;
    const { name, en } = goalMenu(ids[0]);
    return { text: say(`${name} masih ada di pesanan, ${number.format(state.cart[ids[0]])} porsi. Kalau mau dibatalkan, tulis “Batalkan ${name.toLowerCase()}”. Kalau mau diganti, sebutkan gantinya, misalnya “Ganti ${name.toLowerCase()} dengan ${goalMenu(ids[0] === 'perkedel' ? 'risoles' : 'perkedel').name.toLowerCase()}”.`,
      `The order still has ${countOf(state.cart[ids[0]], 'portion')} of ${en}. To take it out, write “Cancel the ${en.toLowerCase()}”. To swap it, name the replacement, for example “Replace the ${en.toLowerCase()} with ${goalMenu(ids[0] === 'perkedel' ? 'risoles' : 'perkedel').en.toLowerCase()}”.`) };
  }
  // "Nggak jadi pesan rendang dan risoles" membatalkan keduanya.
  if (ids.length > 1) {
    const listed = [...dishes].sort((one, other) => one.start - other.start);
    return !count && !ingredients.length && listed.every(({ start }, index) => !index || rules.and.test(text.slice(listed[index - 1].end, start))) ? { command: ids.map((id) => `batalkan ${goalMenu(id).name.toLowerCase()}`).join(', ') } : null;
  }
  const nickname = !ids.length && ingredients.length === 1 && Object.hasOwn(goalDishNicknames, pantry[ingredients[0].id].name.toLowerCase()) ? pantry[ingredients[0].id].name.toLowerCase() : '';
  if (ids.length === 1 || nickname) {
    if (!Object.keys(state.cart).length) return { text: say('Pesanan masih kosong, jadi tidak ada yang perlu dibatalkan.', 'The order is still empty, so there is nothing to cancel.') };
    const { name, en } = ids.length ? goalMenu(ids[0]) : {};
    const now = state.cart[ids[0]] || 0;
    if (count && ids.length && !others.length && now > Number(count) && rules.order.test(text)) return { command: `kurangi ${count} ${name.toLowerCase()}` };
    // "Nggak jadi pesan 10 risoles" bisa berarti 10 dari pesanan sekarang, atau 10 yang memang belum dicatat.
    if (count && ids.length && !others.length && now > Number(count)) return { text: say(`${name} sekarang ${number.format(now)} porsi. Kalau ${count} porsi di antaranya batal, tulis “Kurangi ${count} ${name.toLowerCase()}”. Kalau batal semua, tulis “Batalkan ${name.toLowerCase()}”.`,
      `The order has ${countOf(now, 'portion')} of ${en}. If ${count} of them are canceled, write “Remove ${count} ${en.toLowerCase()}”. If all of them are, write “Cancel the ${en.toLowerCase()}”.`) };
    if (count && ids.length && !others.length && now !== Number(count)) return { text: now ? say(`Pesanan tetap: ${name} ${number.format(now)} porsi. Kalau jumlahnya berubah, tulis misalnya “Ubah ${name.toLowerCase()} jadi ${count}”.`, `The order still has ${countOf(now, 'portion')} of ${en}. If that changes, write, for example, “Change ${en.toLowerCase()} to ${count}”.`)
      : say(`${name} memang belum ada di pesanan, jadi tidak ada yang berubah.`, `${en} is not in the order, so nothing changes.`) };
    return !count || (ids.length && now === Number(count) && !others.length) ? { command: `batalkan ${ids.length ? name.toLowerCase() : nickname}` } : null;
  }
  if (ids.length || ingredients.length || count || !/(?<!\p{L})(?:batal|cancel|called off|(?:jadi|not|longer|n't)(?!\p{L}))/iu.test(text)) return null;
  const total = goalTotalPortions(state.cart);
  return { text: total ? say(`Mau mengosongkan seluruh pesanan, ${number.format(total)} porsi? Kalau ya, tulis “Batalkan semua pesanan”. Sampai kamu menulisnya, rencananya tetap.`, `Do you want to clear the whole order of ${countOf(total, 'portion')}? If so, write “Cancel the whole order”. Until then, the plan stays as it is.`)
    : say('Pesanan masih kosong, jadi tidak ada yang perlu dibatalkan.', 'The order is still empty, so there is nothing to cancel.') };
}

// "Klien nggak mau risoles, tambah 10 perkedel" dibaca sebagai dua perintah, asalkan semua bagiannya jelas.
function goalCalledOffParts({ written, message }, command, state) {
  if (/[?]/.test(message) || message.length > 400) return '';
  const parts = (isEnglish() ? written : command).split(goalCalledOffRules[say('id', 'en')].join);
  let found = false;
  const commands = parts.filter((_part, index) => index % 2 === 0).map((part) => {
    const off = goalCalledOff({ written: part, message: part }, part, state)?.command;
    found ||= Boolean(off);
    return off ?? (isEnglish() ? englishToCommand(part) : part);
  });
  const joined = commands.join(', ');
  return found && commands.length > 1 && goalReadChanges(joined, state) ? joined : '';
}

// Fakta yang sudah terbaca ditulis lagi sebagai perintah, supaya ikut diterapkan setelah satu pertanyaan dijawab.
const goalFactsText = ({ changes = [], stockUpdates = [], unknownStock = [], budget, deadline }) => [
  ...changes.map(({ menuId, operation, portions }) => operation === 'set' ? `ubah ${goalMenu(menuId).name.toLowerCase()} jadi ${portions}` : `tambah ${portions} ${goalMenu(menuId).name.toLowerCase()}`),
  ...stockUpdates.map(({ ingredient, quantity }) => `stok ${pantry[ingredient].name.toLowerCase()} ${quantity} ${pantry[ingredient].base}`),
  ...unknownStock.map((id) => `stok ${pantry[id].name.toLowerCase()} belum dicek`),
  ...(budget == null ? [] : [`anggaran ${budget}`]), ...(deadline ? [`batas tiba ${deadline}`] : [])
];

// Bagian yang masih bisa berarti dua hal ditanyakan sekali, dan sisa pesannya disimpan.
function goalSaidQuestion(said, state, written) {
  if (!said?.clear || (said.unread.length && Object.keys(state.cart).length)) return null;
  const facts = goalFactsText(said.patch);
  if (said.differs.length) {
    if (said.unread.length || said.foreign.length || said.uncounted.length) return null;
    const names = said.differs.map(({ menuId }) => goalMenu(menuId));
    const [now, next] = [said.differs.map(({ menuId }) => state.cart[menuId]), said.differs.map(({ portions }) => portions)].map((counts) => listText(counts.map((count) => number.format(count))));
    return { pending: [...said.differs.map(({ menuId, portions }) => `${goalMenu(menuId).name.toLowerCase()} [jumlah] ${portions}`), ...facts].join('; '),
      question: say(`${listText(names.map(({ name }) => name))} sudah ada ${now} porsi di pesanan. Maksudmu totalnya jadi ${next}, atau ditambah ${next} lagi? Jawab “total” atau “tambah”.`,
        `The order already has ${now} portions of ${listText(names.map(({ en }) => en))}. Do you mean ${next} in total, or ${next} more? Answer “total” or “add”.`) };
  }
  const known = Boolean(said.patch.changes);
  if (said.same.length && !Object.keys(said.patch).length && !said.unread.length && !said.foreign.length && !said.uncounted.length) {
    const [first] = said.same;
    return { answer: say(`${goalOrderList(Object.fromEntries(said.same.map((id) => [id, state.cart[id]])))} memang sudah ada di pesanan, jadi tidak ada yang berubah. Kalau maksudmu ditambah lagi, tulis “Tambah ${state.cart[first]} ${goalMenu(first).name.toLowerCase()}”.`,
      `The order already has ${goalOrderList(Object.fromEntries(said.same.map((id) => [id, state.cart[id]])))}, so nothing changes. If you want that many more, write “Add ${state.cart[first]} ${goalMenu(first).en.toLowerCase()}”.`) };
  }
  if (said.foreign.length && known) return null;
  const count = said.foreign[0]?.count || said.kind?.count || 0;
  if (said.uncounted.length || (!count && !said.foreign.length && !said.kind)) return null;
  const choices = said.kind && (Object.hasOwn(goalDishNicknames, said.kind.name) ? goalDishNicknames[said.kind.name] : menus.filter(({ category }) => category === goalKinds[said.kind.name]).map(({ id }) => id));
  const ids = choices?.length ? choices : menus.map(({ id }) => id);
  const lead = said.foreign.length ? goalForeignText(said, written) : '';
  const command = [`tambah ${count ? `${count} ` : ''}[menu]`, ...facts].join('; ');
  if (!lead && ids.length === 1) return { message: command.replace('[menu]', goalMenu(ids[0]).name.toLowerCase()) };
  return { pending: command, question: lead ? `${lead} ${count ? say(`Mau pakai menu lain untuk ${number.format(count)} porsi itu? Pilihannya ${goalMenuList(ids)}.`, `Would you like another dish for those ${countOf(count, 'portion')}? The choices are ${goalMenuList(ids)}.`) : say(`Pilihannya ${goalMenuList(ids)}.`, `The choices are ${goalMenuList(ids)}.`)}`
    : !count ? say(`Menu mana yang mau ditambah? Pilihannya ${goalMenuList(ids)}.`, `Which dish do you want to add? The choices are ${goalMenuList(ids)}.`) : say(`Menu mana untuk ${number.format(count)} porsi itu? Pilihannya ${goalMenuList(ids)}.`, `Which dish should those ${countOf(count, 'portion')} be? The choices are ${goalMenuList(ids)}.`) };
}

// Nama makanan di luar katalog dikutip dari pesan aslinya.
function goalForeignText({ foreign }, written) {
  const names = foreign.map(({ name, count }) => (isEnglish() && count && new RegExp(`\\b${count}\\s+(?:(?:portions?|servings?|boxes|box|plates?)\\s+(?:of\\s+)?)?([a-z][a-z' -]*?)(?=\\s*(?:[,.;!?]|$)|\\s+(?:and|with|for|by|plus|too|as well|please)\\b)`, 'i').exec(written)?.[1]) || name).map((name, index) => `“${index ? name : name[0].toUpperCase() + name.slice(1)}”`);
  return say(`${listText(names)} belum ada di katalog StokSiap.`, `${listText(names)} ${names.length > 1 ? 'are' : 'is'} not in the StokSiap catalog.`);
}

// Yang dihitung aplikasi dari kalimat sehari-hari dijelaskan, supaya bisa dikoreksi.
function goalSaidNotes(said, result, written) {
  if (!said || (!result.orderChanges && !said.share)) return '';
  const { budget } = said.patch;
  return [
    said.foreign.length && result.orderChanges && say(`${goalForeignText(said, written)} Bagian itu tidak kumasukkan.`, `${goalForeignText(said, written)} I left that part out.`),
    said.counted && result.orderChanges && say(`Untuk ${number.format(said.people)} orang, kuhitung satu porsi per orang.`, `For ${countOf(said.people, 'person', 'people')}, I counted one portion each.`),
    said.portions && budget != null && result.state.budget === budget && say(`Anggaran ${rupiah.format(said.share)} per porsi untuk ${number.format(said.portions)} porsi menjadi ${rupiah.format(budget)}.`, `A budget of ${rupiah.format(said.share)} per portion for ${countOf(said.portions, 'portion')} comes to ${rupiah.format(budget)}.`)
  ].filter(Boolean).join(' ');
}

// "Tambah 10 risoles, makasih ya" berisi satu perintah dan satu basa-basi.
const goalJustTalk = (text) => !/\d/.test(text) && (text.toLowerCase().match(/[\p{L}]+(?:[-'’]\p{L}+)*/gu) ?? ['']).every((word) => goalSmallTalk.has(word));

// Fakta yang sama dengan rencana sekarang bukan perintah baru, misalnya "budget 50 ribu kayaknya kurang".
const goalSaysNew = (said, state) => Boolean(said) && (Boolean(said.patch.changes) || ['budget', 'deadline'].some((key) => Object.hasOwn(said.patch, key) && said.patch[key] !== state[key])
  || Boolean(said.patch.unknownStock) || Boolean(said.patch.stockUpdates?.some(({ ingredient, quantity }) => state.stock[ingredient] !== quantity)));

const goalOnlyUnchecked = (patch, { awaiting, stock }) => awaiting?.kind === 'stock' && stock[awaiting.ingredient] === null && Array.isArray(patch.unknownStock) && patch.unknownStock.includes(awaiting.ingredient)
  && goalPatchKeys.every((key) => key === 'unknownStock' || !Object.hasOwn(patch, key));

// "Budget 45 ribu kayaknya mepet" menimbang sebuah angka. Dampaknya dihitung pada salinan, rencananya tidak diubah.
const goalWeighing = {
  hedge: /(?<!\p{L})(?:^kira-kira|kayak(?:nya)?|kayanya|sepertinya|rasanya|kelihatannya|keliatannya|mungkin(?! (?:nggak|gak|tidak))|barangkali|(?:kalau )?menurut(?:ku| aku| saya)|kurasa|kupikir|maybe|perhaps|probably|possibly|(?:i|we) (?:think|guess|believe|suppose)(?: that)?)(?!\p{L})[, ]*/giu,
  judge: new RegExp(`(?:[;, ]+(?:yang|yg|which|mana|that|and|dan|tapi|but)(?!\\p{L}))*(?:[;, ]+(?:masih|sudah|udah|itu|agak|emang|memang|jelas|pasti|bakal|is|are|be|was|seems?|feels?|looks?|sounds?|might|may|could|would|just|still|a bit|way|really|very|quite|pretty|like|to be))*
[;, ]+(?:(?:tidak|nggak|gak|ga|enggak|ngga|kurang|belum|not|never)\\s+(?:be\\s+)?)?(?:(?:terlalu|kelewat|too)\\s+\\p{L}+|(?<=(?:sudah|udah|masih|is) )(?:oke|ok|okay|bagus|fine|good)|mepet|ketat|sempit|kekecilan|kebesaran|kegedean|kesedikitan|kebanyakan|kemahalan|kemurahan|mustahil|mungkin|masuk akal|realistis|lumayan|aman|cukup|pas-pasan|kepagian|kesiangan|kecepetan|kecepatan|kelamaan|berat|sulit|susah|tight|enough|unrealistic|impossible|possible|realistic|reasonable|risky|tough|(?<=(?:masih|agak|kayaknya) )kurang)
(?:\\s+(?:banget|sekali|ya|sih|deh|kok|(?:buat|untuk) (?:klien|kami|kita|aku|saya)|for (?:us|me|them|the client)))*\\s*[.!]*\\s*$`.replaceAll('\n', ''), 'iu')
};

function goalWeighed(command, state) {
  if (state.pending || command.length > 200 || /[?]/.test(command)) return null;
  const sure = command.replace(goalWeighing.hedge, ' ').replace(/\s+/g, ' ').trim();
  const bare = ` ${sure}`.replace(goalWeighing.judge, '').trim();
  if (!bare || bare === command.trim()) return null;
  const judged = bare !== sure;
  // "Jam 6 pagi terlalu cepat" menimbang batas tiba, dan "45 ribu mepet" menimbang anggaran.
  const plain = judged && /^(?:(?:jam|pukul)\s+\d|\d{1,2}[.:]\d{2}$)/i.test(bare) ? `batas tiba ${bare}` : judged && new RegExp(`^${goalSaidMoney}$`, 'i').test(bare) ? `anggaran ${bare}` : bare;
  const said = goalSaidOrder(plain, state);
  if (!Object.keys(state.cart).length) {
    // Pesanan pertama yang ditulis dengan "kayaknya" tetap dicatat, sedangkan pendapat belum punya pembanding.
    if (!judged) return said?.complete ? { message: plain } : null;
    return said || goalReadChanges(plain, state) ? { text: say('Pesanan masih kosong, jadi belum ada yang bisa kubandingkan. Tulis menu dan jumlah porsinya dulu, misalnya “40 nasi ayam kuning”.', 'The order is still empty, so there is nothing to compare yet. Write a dish and the number of portions first, for example “40 turmeric chicken rice”.') } : null;
  }
  if (said?.differs.length) return judged && said.clear && !said.unread.length && !said.foreign.length ? { patch: { ...said.patch, changes: [...(said.patch.changes ?? []), ...said.differs.map(({ menuId, portions }) => ({ menuId, operation: 'set', portions }))] } } : { message: plain };
  const patch = goalReadChanges(plain, state) ?? (said?.complete ? said.patch : null);
  if (!patch || patch.question || patch.ask || patch.approve || !Object.keys(patch).length) return null;
  return goalSaysNew({ patch }, state) ? { patch } : null;
}

// Kalimat yang bisa langsung dikirim untuk menerapkan perubahan yang baru disimulasikan.
const goalPatchCommand = ({ changes = [], stockUpdates = [], unknownStock = [], budget, deadline }) => [
  ...changes.map(({ menuId, operation, portions }) => {
    const { name, en } = goalMenu(menuId);
    return operation === 'set' ? say(`ubah ${name.toLowerCase()} jadi ${portions}`, `set ${en.toLowerCase()} to ${portions}`) : say(`${operation === 'add' ? 'tambah' : 'kurangi'} ${portions} ${name.toLowerCase()}`, `${operation === 'add' ? 'add' : 'remove'} ${portions} ${en.toLowerCase()}`);
  }),
  ...stockUpdates.map(({ ingredient, quantity }) => say(`stok ${itemInText(pantry[ingredient])} ${sizeText(quantity, pantry[ingredient])}`, `${itemInText(pantry[ingredient])} stock is ${sizeText(quantity, pantry[ingredient])}`)),
  ...unknownStock.map((id) => say(`stok ${itemInText(pantry[id])} belum dicek`, `${itemInText(pantry[id])} stock has not been checked`)),
  ...(budget == null ? [] : [say(`ubah anggaran jadi ${rupiah.format(budget)}`, `change the budget to ${rupiah.format(budget)}`)]),
  ...(deadline ? [say(`batas tiba jadi ${deadline.replace(':', '.')}`, `arrive by ${clockTime(deadline).replace(/ WIB$/, '')}`)] : [])
].join(', ').replace(/^\p{L}/u, (letter) => letter.toUpperCase());

// Pesan berisi satu atau beberapa perubahan. Hasil null berarti ada bagian yang belum terbaca, jadi tidak ada yang diterapkan.
function goalReadChanges(text, state) {
  const breaks = [...text.matchAll(goalClauseBreak)].map((match) => [match.index, match.index + match[0].length]);
  if (breaks.length > 24) return null;
  const starts = [0, ...breaks.map(([, end]) => end)];
  const ends = [...breaks.map(([start]) => start), text.length];
  const patch = {};
  let current = state;
  let verb = '';
  for (let index = 0; index < starts.length;) {
    // Potongan terpanjang didahulukan supaya "ganti rendang dengan ayam" tidak terbelah.
    let end = ends.length;
    let part = null;
    while (!part && --end >= index) {
      const clause = text.slice(starts[index], ends[end]).trim();
      const read = clause && (explicitGoalUpdate(clause, goalStockStatement(clause.replace(/^(?:ubah|catat|atur|perbarui|set)\s+(?=stok\b)/i, '')), current) || goalOfflineUpdate(clause));
      // "Tambah 10 perkedel, 20 risoles" memakai satu kata kerja untuk kedua menu.
      const said = !read && clause && goalSaidOrder(clause, current, verb);
      if (read ? !read.question && !read.ask : said?.complete && !(verb === 'subtract' && (said.patch.changes || said.same.length))) part = read || said.patch;
      else if (!read && !said && breaks.length && goalJustTalk(clause)) part = {};
    }
    if (!part) return null;
    for (const [key, value] of Object.entries(part)) {
      if (Array.isArray(value)) patch[key] = [...(patch[key] || []), ...value];
      else if (Object.hasOwn(patch, key)) return null;
      else patch[key] = value;
    }
    // Perintah berikutnya, misalnya "lalu gandakan risoles", dihitung dari pesanan setelah perubahan ini.
    if (part.changes?.length) {
      // Pesanan pertama tidak menularkan kata kerja, karena menu berikutnya bisa saja sudah dipesan.
      verb = goalMutationIntent(text.slice(starts[index], ends[end]).trim()) ? part.changes.at(-1).operation : verb;
      try { current = { ...current, cart: reviseCart(current.cart, { changes: part.changes, unknownStock: [] }).nextCart }; }
      catch { /* Pesan kesalahannya disampaikan saat perubahan diterapkan. */ }
    }
    index = end + 1;
  }
  if (patch.changes && new Set(patch.changes.map(({ menuId }) => menuId)).size !== patch.changes.length) {
    patch.changes = goalCartChanges(state.cart, current.cart).map(({ menuId, before, after }) => ({ menuId, operation: after > before ? 'add' : 'subtract', portions: Math.abs(after - before) }));
  }
  for (const [items, key] of [[patch.stockUpdates, 'ingredient'], [patch.supplierChanges, 'supplierId']]) {
    if (items && new Set(items.map((entry) => entry[key])).size !== items.length) return null;
  }
  if (patch.stockUpdates?.some(({ ingredient }) => patch.unknownStock?.includes(ingredient))) return null;
  return Object.values(patch).some((value) => !Array.isArray(value) || value.length) ? patch : null;
}

// "Gandakan" lalu "risoles" dibaca sebagai satu perintah. Jawaban lain dianggap pesan baru.
function goalResumeCommand(input) {
  if (!goalUnfinished.test(input.state.pending)) return input;
  const state = { ...input.state, pending: '', pendingQuestion: '' };
  if (input.state.pending.includes('[jumlah]')) {
    // "Total 50" menetapkan jumlahnya, "tambah 50" menambahkannya.
    const reply = isEnglish() ? input.written : input.message;
    if (goalCalledOffRules[say('id', 'en')].dish.test(reply) || goalCalledOffRules[say('id', 'en')].change.test(reply)) return { ...input, state, asking: true };
    const [total, more] = isEnglish() ? [/\b(?:total|set|make|change|replace|final|altogether|all)\b/i, /\b(?:add|more|extra|additional|another|plus)\b/i]
      : [/\b(?:total(?:nya)?|jadi(?:kan|nya)?|menjadi|ganti|diganti|ubah|diubah|semua(?:nya)?|akhir(?:nya)?)\b/i, /\b(?:(?:di|me|ber)?tambah(?:an|kan|in)?|nambah(?:in)?|lagi|plus|ekstra|extra)\b/i];
    const counts = [...input.state.pending.matchAll(/\[jumlah\] (\d+)/g)].map(([, count]) => count);
    const same = (reply.match(/\d+/g) ?? []).every((count) => counts.includes(count));
    const chosen = same && total.test(reply) !== more.test(reply) ? (more.test(reply) ? 'add' : 'set') : same && /^\s*\d+(?:\s+(?:porsi|portions?))?[\s.!]*$/i.test(reply) ? 'set' : '';
    if (!chosen) return { ...input, state, asking: true };
    return { ...input, state, message: input.state.pending.replace(/([^;]+?) \[jumlah\] (\d+)/g, (_match, name, count) => chosen === 'add' ? ` tambah ${count} ${name.trim()}` : `${name} jadi ${count}`).trim() };
  }
  // Fakta lain dari pesan yang sama ikut diterapkan setelah menunya dijawab.
  const [pending, ...others] = input.state.pending.split(/; (?=(?:tambah \d|ubah |stok |anggaran |batas tiba ))/);
  const finish = (message) => ({ ...input, state, message: [message, ...others].join('; ') });
  const label = goalCommandText(input.message).toLowerCase().replace(/^(?:(?:yang|menu|pakai|sama|dengan) )+/, '');
  const doubling = pending === 'gandakan semua atau [menu]';
  if (doubling && /^(?:ya|iya|yap|yoi|oke|ok|betul|benar|boleh|setuju|semua(?:nya)?)(?:[, ]+(?:semua(?:nya)?|gandakan(?: semua(?:nya)?)?|dong|betul))*$/.test(label)) return finish('gandakan semua pesanan');
  // "10 risoles dan 5 rendang" menjawab menu sekaligus jumlahnya.
  const verb = doubling ? 'tambah' : /^(tambah|kurangi)(?: \d+)? \[menu\]$/.exec(pending)?.[1];
  const counted = verb && /\d/.test(label) ? `${verb} ${label.replace(new RegExp(`^${verb}(?:kan)? `), '')}` : '';
  if (counted && (goalReadChanges(counted, state) || /^\w+ \d+(?: porsi)?$/.test(counted))) return finish(counted);
  // "Risoles dan rendang" berarti perintah yang sama untuk dua menu, kecuali saat memilih satu menu pengganti.
  const labels = pending.includes('dengan [menu]') ? [label] : label.split(/\s*,\s*(?:dan\s+)?|\s+(?:dan|sama)\s+/);
  return labels.every((name) => goalDish(name, state.cart, true, true)) ? finish(labels.map((name) => (doubling ? 'gandakan [menu]' : pending).replace('[menu]', name)).join(', ')) : { ...input, state, asking: true };
}
const goalUnfinished = /\[(?:menu|jumlah)\]/;

// "Bisa gandakan risolesnya?" adalah permintaan, kecuali kalimatnya menimbang apakah batasnya cukup.
function goalAskedCommand(message, state) {
  const asked = /^(?:(?:bisa|boleh)(?:kah)?|minta)(?:\s+(?:tolong|minta|kamu|aku|saya|kita|kami|nggak|gak|tidak))*\s+(.+?)(?:\s+(?:nggak|gak|ga|tidak|kan))?\s*[?.!]*$/i.exec(message);
  if (!asked || /\b(?:cukup|aman|kalau|kalo|jika|atau|muat|tepat waktu|masuk anggaran|menutup)\b/i.test(message)) return '';
  const command = goalCoreCommand(goalCommandText(asked[1]), state);
  // "Bisa buatkan rencana untuk 40 nasi ayam kuning?" meminta pesanan baru.
  if (/^(?:bantu(?:in)?|buat(?:kan)?|siap(?:kan|in)|rencana(?:kan|in)|susun(?:kan|in)?|hitung(?:kan|in)?)\b/i.test(command) && goalReadChanges(command, state)?.changes?.length) return command;
  return goalMutationIntent(command) && (goalReadChanges(command, state) || explicitGoalUpdate(command, null, state) || goalOfflineUpdate(command, true)?.changes?.length) ? command : '';
}

function explicitlyUnknownStock(message) {
  return goalStockIds.filter((id) => new RegExp(`\\bstok\\s+${pantry[id].name}\\s+(?:masih\\s+)?(?:belum\\s+(?:dicek|dihitung|diketahui|diisi|pasti|ketahuan)|tidak\\s+diketahui)\\b`, 'i').test(message));
}

// "Katanya Pasar Pagi sudah bisa kirim lagi buat besok" adalah kabar yang mengubah pilihan pemasok.
const goalSupplierNews = (text) => !/\b(?:masih|kan|apa(?:kah)?)\b/i.test(text) && purchaseSuppliers.some(({ name }) => new RegExp(`\\b${name}\\b[^.?!;]*\\b(?:kehabisan|habis|kosong|tutup|libur|buka|tersedia|ada stok|stoknya (?:sudah )?ada|(?:bisa|jadi|batal) (?:kirim|antar|mengirim|mengantar)|re-?stock(?:ed)?|restok|sold out|out of stock|closed|open|back in stock|available|deliver)\\b`, 'i').test(text));

function goalMutationIntent(message) {
  return /^(?:atur|set|setel|tetapkan|ganti|tukar|ubah|jadikan|gandakan|setengahkan|kalikan|potong|pangkas|naikkan|naikin|turunkan|turunin|tambah(?:kan)?|kurangi|kurangkan|batal(?:kan)?|hapus|pilih|pakai|ambil|gunakan|keluarkan|keluarin|coret|tandai|catat|perbarui|geser|terapkan|simulasikan|susun|hitung|cek|utamakan|prioritaskan|dahulukan|(?:m?undurkan|m?undurin|majukan|majuin|perpanjang)(?= .*\d))\b/i.test(message)
    || (/^stok\b/i.test(message) && explicitlyUnknownStock(message).length > 0)
    || goalSupplierNews(message);
}

// Model kecil sering ikut menyalin nilai dari konteks. Isian yang tidak mengubah apa pun dibuang sebelum diperiksa.
function goalPatchOnly(args, state) {
  const kept = (items, changed) => Array.isArray(items) ? items.filter((item) => !isRecord(item) || changed(item)) : items;
  const patch = {
    ...args,
    changes: kept(args.changes, ({ menuId, operation, portions }) => portions !== (operation === 'set' ? state.cart[menuId] || 0 : 0)),
    stockUpdates: kept(args.stockUpdates, ({ ingredient, quantity }) => quantity !== state.stock[ingredient]),
    supplierChanges: kept(args.supplierChanges, ({ supplierId, available }) => available === state.unavailable.includes(supplierId))
  };
  for (const key of ['budget', 'deadline', 'priority']) if (!patch[key] || patch[key] === state[key]) delete patch[key];
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value != null && !(Array.isArray(value) && !value.length)));
}
const goalPatchKeys = ['changes', 'unknownStock', 'stockUpdates', 'supplierChanges', 'budget', 'deadline', 'priority'];
const goalHasPatch = (args) => goalPatchKeys.some((key) => Object.hasOwn(args, key));

function goalValidateModelPatch(args, source, confirmed, state, said = null) {
  if (goalPauseInstruction.test(source)) throw new Error(say('Instruksi ini memiliki larangan perubahan. Minta konfirmasi sebelum mengubah draf.', 'This instruction says not to change something. Ask for confirmation before changing the draft.'));
  const text = source.toLowerCase();
  const labelPattern = (label) => `${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:nya)?`;
  const mentions = (label) => new RegExp(`\\b${labelPattern(label)}\\b`, 'i').test(text);
  const amounts = [...text.matchAll(new RegExp(`\\b${goalBudgetField}\\s*(?:jadi|menjadi|ke|maksimal|[:=])?\\s*((?:rp\\s*)?(?:\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:\\s*(?:ribu|rb))?)(?!\\d|[.,]\\d)`, 'gi'))].map((match) => goalParseBudget(match[1]));
  if (args.budget != null && !amounts.includes(args.budget) && said?.budget !== args.budget) throw new Error(say('Gunakan nilai anggaran yang disebutkan dalam instruksi.', 'Use the budget stated in the instruction.'));
  if (args.budget != null) {
    const direction = new RegExp(`\\b(naikkan|naikin|turunkan|turunin|tambah(?:kan)?|kurangi|kurangkan)\\s+${goalBudgetField}\\s+(menjadi|jadi|ke)?|\\b${goalBudgetField}\\s+(naik|turun|bertambah|berkurang)\\b`, 'i').exec(text);
    if (direction && !direction[2]) throw new Error(say('Pisahkan perubahan anggaran relatif dari perubahan lain, atau sebutkan anggaran akhirnya.', 'Send a relative budget change on its own, or state the final budget.'));
    const conflict = direction && goalBudgetDirectionConflict(direction[1], args.budget, state.budget);
    if (conflict) throw new Error(conflict);
  }
  const arrivals = [...text.matchAll(/\b(?:tiba|tenggat|deadline|datang|dikirim)\b[^\d]{0,28}(\d{1,2}(?:[.:]\d{2}(?:\s+(?:pagi|siang|sore|malam))?|\s+(?:pagi|siang|sore|malam)))\b/gi)].map(([, value]) => goalParseDeadline(value));
  if (args.deadline != null && !arrivals.includes(args.deadline) && said?.deadline !== args.deadline) throw new Error(say('Gunakan batas tiba yang disebutkan dalam instruksi.', 'Use the arrival deadline stated in the instruction.'));
  if (args.priority != null && !/\b(?:prioritas|prioritaskan|utamakan|dahulukan|paling murah|termurah|paling cepat|tercepat|(?:lebih|paling) awal|priorit(?:y|i[sz]e)|cheapest|fastest|earliest|soonest)\b/i.test(text)) throw new Error(say('Prioritas belanja hanya bisa diubah jika diminta.', 'Change the shopping priority only when asked to.'));
  const words = ['nol', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh'];
  if (args.changes?.some(({ menuId, operation, portions }) => {
    if (!Number.isInteger(portions) || portions < 0) return true;
    const menu = menus.find(({ id }) => id === menuId);
    if (!menu) return true;
    if (said?.changes?.some((change) => change.menuId === menuId && change.portions === portions)) return false;
    const labels = Object.keys(goalDishNames).filter((name) => goalDishNames[name] === menuId).filter(mentions);
    if (!labels.length) return true;
    if (operation === 'set' && portions === 0 && /\b(?:hapus|batal(?:kan)?)\b/.test(text)) return false;
    const count = `(?:${portions}${words[portions] ? `|${words[portions]}` : ''})`;
    if (args.changes.length === 1 && new RegExp(`\\n\\s*${count}(?:\\s+porsi)?[.!]?$`, 'i').test(text)) return false;
    return !labels.some((name) => {
      const label = labelPattern(name);
      return new RegExp(`(?<![\\d.,])${count}\\s+(?:porsi\\s+)?(?:menu\\s+)?${label}\\b|\\b${label}\\s+(?:(?:jadi|menjadi|sebanyak|ditambah|dikurangi|tambah|kurangi)\\s+)?${count}(?!\\d|[.,]\\d)\\b`, 'i').test(text);
    });
  })) throw new Error(say('Gunakan jumlah porsi yang disebutkan untuk setiap menu.', 'Use the number of portions stated for each dish.'));
  const unknown = explicitlyUnknownStock(source);
  if (args.unknownStock?.some((id) => !unknown.includes(id))) throw new Error(say('Stok yang sudah diketahui hanya boleh dikosongkan jika pengguna menyatakan stok itu belum diketahui.', 'Clear a known stock amount only when the user says that stock is unknown.'));
  if (args.stockUpdates?.some(({ ingredient, quantity }) => {
    if ([confirmed, ...(said?.stockUpdates ?? [])].some((item) => item?.ingredient === ingredient && item.quantity === quantity)) return false;
    if (!Object.hasOwn(pantry, ingredient)) return true;
    const label = labelPattern(pantry[ingredient].name);
    if (quantity === 0 && new RegExp(`\\bstok\\s+${label}\\s+(?:habis|kosong|tidak ada)\\b`, 'i').test(text)) return false;
    const values = [...text.matchAll(new RegExp(`\\b${label}\\s*(?:[:=]\\s*|(?:ada|tinggal|tersisa|jadi|menjadi)\\s+)?(${goalStockNumber})\\s*(${goalStockUnits})\\b`, 'gi'))];
    return !values.some(([, value, unit]) => goalParseStock(ingredient, value, unit) === quantity);
  })) throw new Error(say('Gunakan nama bahan dan jumlah stok yang disebutkan dalam instruksi.', 'Use the ingredient and stock amount stated in the instruction.'));
  if (args.supplierChanges?.some(({ supplierId }) => !purchaseSuppliers.some(({ id, name }) => id === supplierId && mentions(name)) || !(goalSupplierNews(text) || /\b(?:pemasok|opsi|kehabisan|habis|tersedia|keluarkan|keluarin|coret|tandai|aktifkan|masukkan)\b/i.test(text)))) throw new Error(say('Status pemasok hanya bisa diubah jika pemasok dan perubahannya disebutkan.', 'Change a supplier’s status only when the instruction names the supplier and the change.'));
}

function pendingGoalStock(state) {
  if (!state.pending) return null;
  const unknown = explicitlyUnknownStock(state.pending);
  return unknown.length === 1 ? { kind: 'stock', ingredient: unknown[0] } : null;
}

function observeGoalUpdate(previous, args, onStep) {
  const state = applyGoalUpdate(previous, args);
  const portions = Object.values(state.cart).reduce((sum, count) => sum + count, 0);
  const before = Object.values(previous.cart).reduce((sum, count) => sum + count, 0);
  const swapped = before === portions ? goalCartChanges(previous.cart, state.cart) : [];
  const priority = state.priority === previous.priority ? '' : state.priority === 'arrival' ? say(' Prioritas belanja: tiba paling awal.', ' Shopping priority: earliest arrival.') : say(' Prioritas belanja: biaya terendah.', ' Shopping priority: lowest cost.');
  const stopped = purchaseSuppliers.filter(({ id }) => state.unavailable.includes(id) && !previous.unavailable.includes(id));
  onStep({ name: 'atur_tujuan', detail: (swapped.length ? `${swapped.map(({ menuId, before: old, after }) => `${menuName(goalMenu(menuId))} ${old} → ${after}`).join(' · ')} ${say('porsi', 'portions')}.`
    : before === portions ? say(`${number.format(portions)} porsi diperiksa.`, `${countOf(portions, 'portion')} checked.`)
      : say(`Pesanan ${before} → ${portions} porsi.`, `Order changed from ${number.format(before)} to ${countOf(portions, 'portion')}.`)) + priority });
  if (stopped.length) {
    const names = stopped.map(({ name }) => name).join(', ');
    onStep({ name: 'pemasok_terhenti', level: 'warning', detail: say(`${names} dikeluarkan dari pilihan.`, `${names} removed from the options.`) });
  }
  if (args.stockUpdates?.length) {
    onStep({ name: 'perbarui_stok', detail: args.stockUpdates.map(({ ingredient, quantity }) => {
      const item = pantry[ingredient];
      return `${itemName(item)} ${number.format(quantity)} ${unitName(item.base)}${item.factor > 1 && quantity > 0 ? ` (${sizeText(quantity, item)})` : ''}`;
    }).join(', ') });
  }
  const rows = planIngredients(state.cart, state.stock);
  const stockRows = [...new Set((args.stockUpdates ?? []).map(({ ingredient }) => ingredient))].map((id) =>
    rows.find((row) => row.id === id) || { id, available: state.stock[id], buy: 0 });
  const unknown = rows.filter(({ available }) => available === null);
  state.estimateStock = state.estimateStock && unknown.length > 0;
  const requirements = rows.filter(({ buy }) => buy > 0).map(({ id, buy }) => ({ ingredient: id, amount: buy }));
  const gaps = portions ? unknown.map((item) => say(`stok ${itemInText(item)}`, `stock of ${itemInText(item)}`)) : [say('menu dan jumlah porsi', 'dishes and number of portions')];
  const shopping = requirements.length > 0 || unknown.length > 0;
  const needsBudget = shopping && state.budget === null;
  const needsDeadline = shopping && state.deadline === null;
  if (needsBudget) gaps.push(say('anggaran maksimal', 'maximum budget'));
  if (needsDeadline) gaps.push(say('batas waktu tiba', 'arrival deadline'));
  state.awaiting = unknown.length ? { kind: 'stock', ingredient: unknown[0].id } : needsBudget ? { kind: 'budget' } : needsDeadline ? { kind: 'deadline', ...(args.hour ? { hour: args.hour } : args.event ? { event: args.event } : {}) } : null;
  if (portions) {
    const names = unknown.map((item) => itemInText(item));
    onStep({ name: 'hitung_kebutuhan', detail: unknown.length ? say(`Cek stok ${names.join(', ')}.`, `Check the stock of ${listText(names)}.`)
      : say(`${rows.length} bahan dicek · ${requirements.length} perlu dibeli`, `${countOf(rows.length, 'ingredient')} checked · ${requirements.length} to buy`) });
  }
  return {
    state, requirements, gaps, stockRows, stopped,
    evidence: { portions, budget: state.budget, deadline: state.deadline, priority: state.priority, unavailable: state.unavailable, requirements, gaps },
    next: gaps.length ? goalTools.clarify : requirements.length ? goalTools.compare : goalTools.sufficient
  };
}

function withGoalStockBreakdown(result, rows, option = null, packBasis = null) {
  if (!rows.length) return result;
  const stockBreakdown = rows.map(({ id, available, buy, assumed }) => ({
    ingredient: id, stock: available, shortage: buy, assumed: Boolean(assumed),
    packs: buy === 0 ? [] : option ? option.lines.filter((line) => line.ingredient === id).map(({ packs, packSize }) => ({ packs, packSize })) : null
  }));
  return { ...result, stockBreakdown, packBasis };
}

function resolveGoalObservation(observation, provider, onStep) {
  const { state, gaps, requirements, next, stockRows, stopped } = observation;
  const name = next.function.name;
  if (name === 'minta_klarifikasi') {
    return withGoalStockBreakdown(goalClarification(state, provider, onStep, state.awaiting ? '' : say('Pesanan sekarang kosong. Tulis menu dan jumlah porsinya, misalnya “40 nasi ayam kuning, 25 nasi rendang”.',
      'The order is empty now. Write the dishes and portions, for example “40 turmeric chicken rice, 25 beef rendang rice”.')), stockRows);
  }
  if (name === 'konfirmasi_stok_cukup') {
    onStep({ name, detail: say('Stok cukup untuk semua menu.', 'There is enough stock for every dish.') });
    return withGoalStockBreakdown({ status: 'sufficient', provider, state }, stockRows);
  }
  const plan = planPurchase({ ...state, needs: requirements });
  const option = plan.withinBudget[0];
  onStep({ name, detail: say(`${plan.suppliers.length} pemasok dicek · ${plan.withinBudget.length} opsi sesuai`,
    `${countOf(plan.suppliers.length, 'supplier')} checked · ${countOf(plan.withinBudget.length, 'option')} within the limits`) });
  if (option) {
    const replan = stopped.length ? { unavailable: stopped.map(({ id }) => id) } : null;
    if (replan) onStep({ name: 'susun_ulang_pembelian', detail: say(`${goalVendorNames(option)} memenuhi anggaran dan tenggat.`, `${goalVendorNames(option)} fits the budget and deadline.`) });
    onStep({ name: 'usulkan_draf', detail: say('Jumlah, stok, biaya, dan jadwal sesuai.', 'Amounts, stock, cost, and schedule all check out.') });
    return withGoalStockBreakdown({ status: 'draft', provider, state, requirements, option, ...(replan ? { replan } : {}) }, stockRows, option);
  }
  onStep({ name: 'laporkan_kendala', detail: say('Belum ada opsi yang memenuhi semua batas.', 'No option meets every limit yet.') });
  const later = plan.affordableLater || plan.earliest;
  return withGoalStockBreakdown({ status: 'blocked', provider, state, requirements, missing: plan.missing, cheapestOnTime: plan.cheapestOnTime, later },
    stockRows, plan.cheapestOnTime || later, plan.cheapestOnTime ? 'overBudget' : later ? 'late' : null);
}

function goalStockEstimate(state, onStep, stockRows = []) {
  const unknown = planIngredients(state.cart, state.stock).filter(({ available }) => available === null);
  const assumptions = unknown.map(({ id }) => id);
  if (!assumptions.length) {
    return goalClarification(state, 'local', onStep, say('Belum ada bahan dengan stok yang perlu diperkirakan. Sebutkan menu dan bahan yang belum dicek.', 'No ingredient needs an estimated stock right now. Name the dish and the ingredient that has not been checked.'));
  }
  const provisionalStock = { ...state.stock, ...Object.fromEntries(assumptions.map((id) => [id, 0])) };
  const observation = observeGoalUpdate({ ...state, stock: provisionalStock, estimateStock: false }, {}, () => {});
  const projected = resolveGoalObservation(observation, 'local', () => {});
  const needed = projected.state.awaiting;
  const next = needed?.kind === 'budget' || needed?.kind === 'deadline' ? needed : { kind: 'stock', ingredient: assumptions[0] };
  const assumed = listText(assumptions.map((id) => itemInText(pantry[id])));
  onStep({ name: 'estimasi_stok', detail: say(`Asumsi stok 0 untuk ${assumed}.`, `Assuming zero stock of ${assumed}.`) });
  const result = {
    ...projected,
    state: { ...state, awaiting: next, estimateStock: true },
    status: 'estimate', projectedStatus: projected.status, assumptions, requirements: observation.requirements
  };
  return withGoalStockBreakdown(result, [...stockRows, ...unknown.map(({ id, required }) => ({ id, available: 0, buy: required, assumed: true }))],
    projected.option || projected.cheapestOnTime || projected.later,
    projected.cheapestOnTime ? 'overBudget' : projected.later ? 'late' : null);
}

const goalVendorNames = (option) => option.supplierIds.map((id) => purchaseSuppliers.find((supplier) => supplier.id === id).name).join(' + ');
const goalArrival = (option) => clockTime(option.arrival);
const goalMinutes = (option) => Number(option.arrival.slice(0, 2)) * 60 + Number(option.arrival.slice(3));
// 150 menit ditulis "2 jam 30 menit".
const goalSpan = (minutes) => {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours && say(`${hours} jam`, countOf(hours, 'hour')), (rest || !hours) && say(`${rest} menit`, countOf(rest, 'minute'))].filter(Boolean).join(' ');
};

function goalChatAnswer(state, text, provider, onStep, detail, focus = null) {
  onStep({ name: 'jawab_percakapan', detail });
  return { status: 'answer', state, provider, text, focus };
}

function goalQuestionTopic(message) {
  const question = message.replace(/^(?:(?:aku penasaran|terus|nah|oh)\s*[,.:]?\s+)+/i, '').replace(/^apakah\s+/i, '');
  if (/^(?:ada\s+(?:pemasok|supplier|alternatif|opsi|pilihan)|yang\s+lebih\s+murah)\b|\b(?:mending|menurutmu|menurut kamu|rekomendasi)\b.*\b(?:mana|opsi|pemasok|pilihan)\b/i.test(question)) return { topic: 'suppliers', listing: true };
  if (/\b(?:opsi|pilihan|yang)\s+(?:ke[- ]?)?(?:pertama|dua|tiga|empat|lima|1|2|3|4|5)\b|\b(?:yang|opsi|pilihan)\s+gabungan\b/i.test(question) &&
    !/^(?:pakai|pilih|terapkan|setujui|ambil)\b/i.test(question)) return /\bongkir(?:nya)?\b/i.test(message) ? { topic: 'plan', field: 'delivery' } : { topic: 'suppliers' };
  if (!/[?]\s*$|^(?:kenapa|mengapa|berapa|apa\s+(?:ada|saja|bedanya)|jelaskan|boleh\s+jelaskan)\b|\b(?:kenapa|mengapa|(?:dari|di) mana|beda harganya|ongkirnya berapa|telat berapa|harganya berapa)\b/i.test(question)) return null;
  const ingredient = goalStockIds.find((id) => goalItemPattern(id).test(message));
  if (/\b(?:pemasok|alternatif|supplier|opsi lain|(?:dari|di) mana)\b/i.test(message) || purchaseSuppliers.some(({ name }) => message.toLowerCase().includes(name.toLowerCase()))) return { topic: 'suppliers', ingredient };
  if (ingredient || /\b(?:bahan|kemasan|jumlah beli(?:nya)?|kekurangan|stok|apa (?:saja |aja )?(?:yang )?(?:masih )?kurang)\b/i.test(message)) return { topic: 'ingredients', ingredient };
  if (/\bongkir(?:nya)?\b/i.test(message)) return { topic: 'plan', field: 'delivery' };
  return /\b(?:biaya(?:nya)?|total(?:nya)?|harga(?:nya)?|anggaran(?:nya)?|tiba|tenggat|draf(?:nya)?|mahal)\b/i.test(message) ? { topic: 'plan' } : null;
}

// Pengandaian dihitung pada salinan rencana. Hasil null berarti pesannya bukan simulasi.
function goalSimulation(message, question, state) {
  const conditional = /\b(?:kalau|kalo|jika|seandainya|andaikan)\b|^(?:dengan|misalnya)\s+/i.test(message);
  if (!conditional && !question) return null;
  const patch = goalKnownPreview(message, state);
  // "Ganti rendang dengan ayam?" masih bertanya, jadi hasilnya ditunjukkan tanpa mengubah pesanan.
  if (patch && (conditional || (patch.changes?.length && goalMutationIntent(goalAskedText(message))))) return { patch };
  const concrete = /\b(?:anggaran(?:nya)?|budget(?:nya)?|porsi(?:nya)?|stok|tenggat|batas(?: waktu)? tiba)\b[^\r\n]*\d/i.test(message)
    || /\d\s*(?:kg|gram|g|liter|l|ml|porsi)\b/i.test(message)
    || purchaseSuppliers.some(({ name }) => message.toLowerCase().includes(name.toLowerCase()) && /\b(?:habis|kehabisan|tidak tersedia)\b/i.test(message));
  // Pertanyaan tanpa pengandaian yang tidak terbaca sebagai perubahan dijawab seperti pertanyaan biasa.
  return concrete && (conditional || (patch && /\b(?:cukup|aman|tepat waktu|menutup)\b/i.test(message))) ? { patch } : null;
}

// Pertanyaan di ujung pengandaian, misalnya "…, hemat berapa?" atau "… masih cukup nggak?"
const goalPreviewTail = new RegExp(`(?:\\s*,\\s*|\\s+)(?:(?:dengan|pakai|dalam)\\s+(?:batas|anggaran|budget|uang|dana)(?:nya)?(?:\\s+(?:yang|segini|ini|sekarang|sama|ada|tadi|saat))+|(?:gimana|bagaimana)(?:\\s+(?:hasilnya|jadinya|totalnya|dampaknya))?|apa yang (?:terjadi|berubah)|(?:lalu\\s+)?apa (?:dampak|akibat|hasil)nya
|(?:(?:jadi(?:nya)?|apa(?:kah)?|bakal|akan|itu|total(?:nya)?|rencana(?:nya)?|semua(?:nya)?|uang(?:nya)?|anggaran(?:nya)?|budget(?:nya)?|stok(?:nya)?|bahan(?:nya)?)\\s+)*(?:masih\\s+|tetap\\s+)?(?:cukup|aman|layak|sesuai|bisa|masuk(?: anggaran)?|tepat waktu)(?:\\s+(?:(?:atau\\s+)?(?:tidak|nggak|gak|ga|gk|enggak)|kan|kah))?
|(?:jadi(?:nya)?\\s+)?(?:lebih|makin|tambah)\\s+(?:murah|hemat|mahal)(?:\\s+(?:berapa|nggak|gak|ga|tidak))?|(?:jadi(?:nya)?\\s+)?(?:berapa(?:\\s+(?:total|biaya|harga|selisih|hemat|belanja|ongkir)(?:nya)?)?|(?:total|biaya|harga|selisih|hemat|belanja|ongkir|jadi)(?:nya)?(?:\\s+(?:jadi|belanja))?\\s+berapa))$`.replaceAll('\n', ''), 'i');

// "Apa bisa tambah 20 risoles dengan anggaran segini?" menyisakan "tambah 20 risoles".
const goalAskedText = (text) => goalCommandText([1, 2, 3].reduce((rest) => rest.replace(goalPreviewTail, ''),
  goalCommandText(text).replace(/^(?:(?:dengan|misal(?:nya)?|apa(?:kah)?|(?:me)?mungkin(?:kan|kah)?(?:\s+(?:nggak|gak|ga|tidak))?|bisa(?:kah)?|boleh(?:kah)?|kita|kami|aku|saya|mau|terus|berarti)\s+)+/i, '')));

function goalKnownPreview(message, state) {
  const command = goalCommandText(message);
  const [, before, condition] = /^(.*?)\b(?:kalau|kalo|jika|seandainya|andaikan)\s+(.+)/i.exec(command) ?? [];
  const read = (text) => goalReadChanges(goalCoreCommand(goalAskedText(text), state), state);
  // "Bisa rendang diganti ayam kalau anggarannya cukup?" menyebut perubahannya di depan.
  return read(condition ?? command) ?? (before?.trim() ? read(before.replace(/[\s,]+$/, '')) : null);
}

function goalOfflineUpdate(message, allowMissingPortions = false) {
  const clauses = message.split(/(?<=[.!?])\s+(?=\p{L})|[;\n]+|,\s+(?=(?:semua\s+)?bahan\b)/iu)
    .map((clause) => clause.trim().replace(/[.!?]+$/, '')).filter(Boolean);
  const update = {};
  const revisions = [];
  for (const clause of clauses) {
    const budget = /^(?:anggaran(?:nya)?|budget)\s+(?:maksimal\s+)?(.+)$/i.exec(clause);
    const amount = budget ? goalParseBudget(budget[1]) : null;
    if (amount !== null && !Object.hasOwn(update, 'budget')) {
      update.budget = amount;
      continue;
    }
    const deadline = /^(?:(?:semua\s+)?bahan(?:nya)?\s+(?:harus\s+)?)?(?:batas tiba|tiba)(?:\s+paling lambat)?(?:\s+(?:jam|pukul))?\s+(\d{1,2})[.:]([0-5]\d)(?:\s+wib)?$/i.exec(clause);
    if (deadline && !Object.hasOwn(update, 'deadline')) {
      update.deadline = `${deadline[1].padStart(2, '0')}:${deadline[2]}`;
      continue;
    }
    revisions.push(clause.replace(/^pelanggan\s+(?:(?:mau|ingin|minta)\s+)?(?:menambah|tambah)(?:kan)?\s+/i, 'tambah '));
  }
  try { return revisions.length ? { ...update, ...parseOfflineRevision(revisions.join('; '), allowMissingPortions) } : Object.keys(update).length ? update : null; }
  catch { return null; }
}

function goalPortionsWithFixedBudget(command, state) {
  const keepBudget = `(?:(?:jangan\\s+(?:ubah|ganti|naikkan|tambah)\\s+|pertahankan\\s+|tanpa\\s+(?:ubah|mengubah|naikkan|tambah)\\s+)${goalBudgetField}|(?:biarkan\\s+)?${goalBudgetField}\\s+(?:tetap(?:\\s+(?:sama|segitu))?|sama))`;
  const join = '(?:\\s*,?\\s+(?:tapi|tetapi|namun|dan|dengan)\\s+|\\s*,\\s+|\\s+(?=tanpa\\b))';
  const leading = new RegExp(`^${keepBudget}${join}(.+)$`, 'i').exec(command);
  const trailing = new RegExp(`^(.+)${join}${keepBudget}$`, 'i').exec(command);
  const portionCommand = leading?.[1] || trailing?.[1];
  if (!portionCommand || goalPauseInstruction.test(portionCommand)) return null;
  const patch = goalReadChanges(goalCommandText(portionCommand), state);
  return patch?.changes?.length && Object.entries(patch).every(([key, value]) => key === 'changes' || (Array.isArray(value) && !value.length)) ? { changes: patch.changes } : null;
}

function goalStructuredResult(state, structured, onStep) {
  let observation;
  try { observation = observeGoalUpdate(state, structured, onStep); }
  catch (error) { throw new RequestError(400, error.message); }
  return observation.state.estimateStock ? goalStockEstimate(observation.state, onStep) : resolveGoalObservation(observation, 'local', onStep);
}

function goalPortionClarification(state, change, onStep, reason = '') {
  const { menuId, operation } = change;
  const awaiting = { kind: 'portions', menuId, operation };
  const question = questionFor(awaiting, state.cart);
  return goalClarification({ ...state, awaiting, pendingQuestion: question }, 'local', onStep, reason ? `${reason} ${question}` : question);
}

function goalResolvePendingPortions(input, onStep) {
  const { state } = input;
  if (state.awaiting?.kind !== 'portions') return null;
  // "10 buat tamu tambahan" menjawab jumlahnya.
  const message = goalReplyCore(goalWithoutReason(input.message));
  const structured = goalOfflineUpdate(state.pending, true);
  const current = structured?.changes?.find(({ menuId, portions }) => menuId === state.awaiting.menuId && portions === null);
  if (!current || current.operation !== state.awaiting.operation) return null;
  if (message === state.pending || /^(?:(?:belum|tidak|nggak|gak|ga|enggak|kurang)\s+(?:tahu|tau|yakin|pasti)|sedikit|beberapa|terserah(?: kamu)?|bebas|berapa|seperlunya)[.!]?$/i.test(message)) {
    return goalPortionClarification(state, current, onStep);
  }
  // "5 nasi rendang" sama dengan "5 porsi" saat menu itu yang ditanyakan.
  const labels = [menus.find(({ id }) => id === current.menuId).name, ...Object.keys(menuAliases).filter((alias) => menuAliases[alias] === current.menuId)];
  const count = message.replace(new RegExp(`\\s+(?:${labels.join('|')})(?=(?:\\s+(?:aja|saja))?[.!]?$)`, 'i'), '');
  const short = /^(?:(kurangi|tambah(?:kan)?)\s+)?(\d+|nol|satu|dua|tiga|empat|lima|enam|tujuh|delapan|sembilan|sepuluh)(?:\s+porsi)?(?:\s+(?:aja|saja))?[.!]?$/i.exec(count);
  if (short?.[1] && (short[1].toLowerCase() === 'kurangi' ? 'subtract' : 'add') !== current.operation) {
    return goalPortionClarification(state, current, onStep, say('Kalau arah perubahannya berbeda, tulis nama menu dan perintah barunya.', 'To change the direction, write the dish name with the new instruction.'));
  }
  const answer = !short && goalOfflineUpdate(message);
  const matching = answer?.changes?.length === 1 && answer.budget == null && !answer.deadline && !answer.unknownStock.length ? answer.changes[0] : null;
  const available = state.cart[current.menuId] || 0;
  const command = goalCommandText(message).toLowerCase();
  if (/^\d+[.,]\d+(?:\s+porsi)?$/.test(command)) return goalPortionClarification(state, current, onStep, goalWholeNumbers());
  const portions = short ? goalCount(short[2].toLowerCase())
    : current.operation === 'subtract' && /^(?:hapus\s+)?semua(?:nya)?$/.test(command) ? available
      : current.operation === 'subtract' && /^(?:setengah|separuh)(?:nya)?$|^setengahkan$/.test(command) ? available / 2
        : current.operation === 'add' && /^(?:gandakan|dobel|(?:dua|2) ?(?:kali|x)(?: lipat)?)$/.test(command) ? available
          : matching?.menuId === current.menuId && matching.operation === current.operation ? matching.portions : null;
  if (portions === null) return null;
  const max = current.operation === 'subtract' ? available : 2000 - available;
  if (!Number.isInteger(portions) || portions > max) return goalPortionClarification(state, current, onStep, say(`Masukkan jumlah dari 0 sampai ${max} porsi.`, `Enter a number from 0 to ${number.format(max)} portions.`));
  const pendingPortions = { ...state.pendingPortions, [current.menuId]: portions };
  const next = structured.changes.find((change) => change.portions === null && !Object.hasOwn(pendingPortions, change.menuId));
  if (next) return goalPortionClarification({ ...state, pendingPortions }, next, onStep);
  const changes = structured.changes.flatMap((change) => change.portions !== null ? [change] : pendingPortions[change.menuId] ? [{ ...change, portions: pendingPortions[change.menuId] }] : []);
  return goalStructuredResult(state, { ...structured, changes }, onStep);
}

function goalDiscussionData(state) {
  const rows = planIngredients(state.cart, state.stock);
  const needs = rows.flatMap(({ id, buy, required }) => {
    const amount = buy ?? (state.estimateStock ? required : 0);
    return amount > 0 ? [{ ingredient: id, amount }] : [];
  });
  const ready = state.budget !== null && state.deadline !== null && (state.estimateStock || rows.every(({ available }) => available !== null));
  const plan = ready && needs.length ? planPurchase({ ...state, needs }) : null;
  const chosen = plan?.withinBudget.find(({ id }) => id === state.chosenOption);
  return { rows, needs, ready, plan, best: chosen || plan?.withinBudget[0] };
}

function goalReadOption(text, focus, plan, listing) {
  if (!plan?.withinBudget.length || listing) return null;
  const ordinal = /\b(?:opsi|pilihan|yang)\s+(?:ke[- ]?)?(pertama|dua|tiga|empat|lima|[1-5])\b/i.exec(text);
  if (ordinal) {
    const rank = ({ pertama: 1, dua: 2, tiga: 3, empat: 4, lima: 5 })[ordinal[1].toLowerCase()] || Number(ordinal[1]);
    return plan.withinBudget[rank - 1] || null;
  }
  const price = /\b(?:opsi|pilihan|yang)\s+((?:rp\s*)?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:\s+ribu))\b|\b(?:opsi|pilihan|yang)\s+(rp\s*\d{1,3}(?:\.\d{3})+)\b/i.exec(text);
  if (price) {
    const total = goalParseBudget(price[1] || price[2]);
    const matches = plan.withinBudget.filter((option) => option.total === total);
    return matches.length === 1 ? matches[0] : null;
  }
  const names = purchaseSuppliers.filter(({ name }) => text.toLowerCase().includes(name.toLowerCase()));
  if (names.length) return plan.withinBudget.find((option) => option.supplierIds.length === names.length && names.every(({ id }) => option.supplierIds.includes(id))) || null;
  if (/\b(?:gabungan|kombinasi|dua pemasok)\b/i.test(text)) {
    const combined = plan.withinBudget.filter(({ supplierIds }) => supplierIds.length > 1);
    if (combined.length === 1) return combined[0];
  }
  if (/\b(?:yang satunya|pilihan satunya|opsi satunya)\b/i.test(text) && plan.withinBudget.length === 2) return plan.withinBudget[1];
  if (/\b(?:utama|termurah|awal)\b/i.test(text)) return plan.withinBudget[0];
  return plan.withinBudget.find(({ id }) => id === focus) || null;
}

function goalOptionDetails(option, supplierNames = true, ingredient = null) {
  const details = [];
  for (const id of option.supplierIds) {
    const supplier = purchaseSuppliers.find((item) => item.id === id);
    const amounts = option.lines.filter((line) => line.supplierId === id && (!ingredient || line.ingredient === ingredient));
    if (!amounts.length) continue;
    details.push(`${supplierNames ? `${supplier.name} — ` : ''}${amounts.map((line) => amountOf(line.amount, pantry[line.ingredient])).join(', ')}`);
  }
  return details;
}

const goalSupplierSwap = new RegExp(`^.*?\\b(?:ganti|tukar|ubah)\\s+${goalSupplierPattern}\\s+(?=(?:ke|jadi|menjadi|dengan|sama)\\b)`, 'i');
// "Pakai Gudang Dapur" dan "Ganti pemasok ke Gudang Dapur" memilih opsi yang berbelanja di sana.
const goalSupplierChoice = new RegExp(`^(?:(?:oke|ok|sip|ya|kalau begitu|tolong|terus|coba)[, ]+)*(?:(?:aku|saya|kita|kami) )?(?:mau )?(?:(?:pakai|pake|pilih|ambil|gunakan)(?: (?:pemasok|supplier|toko|dari|di))?|(?:beli|belanja|pesan)(?:nya)?(?: (?:semua(?:nya)?|bahan(?:nya)?))* (?:di|dari|ke)
|(?:ganti|pindah|tukar|ubah)(?: (?:(?:pemasok|supplier|toko)(?:nya)?|${goalSupplierPattern}))? (?:ke|jadi|menjadi|dengan|sama)) ${goalSupplierPattern}(?: (?:dan|\\+|sama) ${goalSupplierPattern})?(?: (?:saja|aja|dong|ya|deh|sekarang|semua(?:nya)?))*[.! ]*$`.replaceAll('\n', ''), 'i');

// Pemasok yang tidak bisa dipakai dijelaskan alasannya, beserta batas yang perlu diubah.
function goalBlockedSupplier(text, state, needs) {
  const [supplier, second] = goalNamedSuppliers(text);
  if (!supplier || second || !needs.length) return '';
  const { id, name, arrival } = supplier;
  if (state.unavailable.includes(id)) return say(`${name} sedang habis dan sudah dikeluarkan dari rencana. Kalau stoknya kembali, tulis “${name} tersedia lagi”.`, `${name} is sold out and has been removed from the plan. If it has stock again, write “${name} is back in stock”.`);
  const { option, missing } = goalSupplierAlone(needs, supplier);
  if (!option) return say(`${name} tidak bisa memasok semua bahan yang kurang. Yang belum tertutup ${goalAmountList(missing.map(({ ingredient, shortfall }) => ({ ingredient, amount: shortfall })))}.`, `${name} cannot supply everything you are short of. It is missing ${goalAmountList(missing.map(({ ingredient, shortfall }) => ({ ingredient, amount: shortfall })))}.`);
  const total = rupiah.format(option.total);
  const late = state.deadline && arrival > state.deadline;
  const over = state.budget !== null && option.total > state.budget;
  if (!late && !over) return '';
  const fixes = [late && say(`“Batas tiba ${clockTime(arrival).replace(' WIB', '')}”`, `“Arrive by ${clockTime(arrival).replace(' WIB', '')}”`), over && say(`“Anggaran Rp${number.format(option.total)}”`, `“Budget Rp${number.format(option.total)}”`)].filter(Boolean);
  return say(`${name} belum bisa dipakai karena ${[late && `tiba ${clockTime(arrival)}, lewat dari batas ${clockTime(state.deadline)}`, over && `totalnya ${total}, ${rupiah.format(option.total - state.budget)} di atas anggaran`].filter(Boolean).join(', dan ')}.${over ? '' : ` Totalnya ${total}.`} Untuk memakainya, tulis ${fixes.join(' lalu ')}.`,
    `${name} cannot be used yet because it ${[late && `arrives at ${clockTime(arrival)}, after the ${clockTime(state.deadline)} deadline`, over && `costs ${total}, ${rupiah.format(option.total - state.budget)} over the budget`].filter(Boolean).join(', and it ')}.${over ? '' : ` It would cost ${total}.`} To use it, write ${fixes.join(' and then ')}.`);
}

function goalPickOption(input, state, onStep) {
  if (state.estimateStock) return goalChatAnswer(state, say('Ini masih estimasi. Kirim stok asli dulu supaya aku bisa hitung ulang dan menyiapkan draf yang bisa disetujui.', 'This is still an estimate. Send the real stock first so I can recalculate and prepare a draft you can approve.'),
    'local', onStep, say('Menunggu stok asli untuk pemilihan draf.', 'Waiting for the real stock before choosing a draft.'));
  const { rows, plan, needs } = goalDiscussionData(state);
  // "Ganti Pasar Pagi dengan Gudang Dapur" memilih pemasok yang disebut terakhir.
  const option = goalReadOption(input.message.replace(goalSupplierSwap, ''), input.focus, plan, false);
  const blocked = !option && !goalUnchecked(rows).length && goalBlockedSupplier(input.message.replace(goalSupplierSwap, ''), state, needs);
  if (blocked) return goalChatAnswer(state, blocked, 'local', onStep, say('Memeriksa apakah pemasok itu bisa dipakai.', 'Checking whether that supplier can be used.'));
  if (!option) {
    const count = plan?.withinBudget.length ?? 0;
    return goalChatAnswer(state, count ? say(`Ada ${count} opsi yang sesuai. Opsi nomor berapa yang mau dipakai?`, `${countOf(count, 'option')} ${count === 1 ? 'is' : 'are'} within your limits. Which option number do you want to use?`)
      : `${say('Belum ada opsi yang bisa dipilih.', 'There is no option to choose yet.')} ${goalNextStep(state)}`,
    'local', onStep, say('Meminta pilihan pemasok yang tersedia.', 'Asking which available option to use.'));
  }
  const chosen = plan.withinBudget.indexOf(option) + 1;
  onStep({ name: 'usulkan_draf', detail: say(`Opsi ${chosen} dipilih untuk ditinjau. Biaya, jumlah, dan waktu diperiksa kembali.`, `Option ${chosen} selected for review. Cost, amounts, and arrival time were checked again.`) });
  return { status: 'draft', provider: 'local', state: { ...state, chosenOption: option.id }, requirements: needs, option };
}

function goalDescribeDiscussion(state, discussion, { rows, needs, ready, plan, best }, mentioned) {
  const { topic, ingredient, listing } = discussion;
  const option = mentioned || best;
  let text;
  if (topic === 'ingredients' && rows.length) {
    const row = ingredient ? rows.find(({ id }) => id === ingredient) : null;
    if (row) {
      text = say(`Untuk ${itemInText(row)}, resep pesanan ini perlu ${sizeText(row.required, row)}.`, `The recipes in this order need ${amountOf(row.required, row)}.`);
      if (row.available === null) text += say(' Stoknya masih perlu kamu cek sebelum aku bisa menghitung kekurangannya.', ' Check the stock first so I can work out the shortage.');
      else {
        text += say(` Stokmu ${sizeText(row.available, row)}. ${row.buy ? `Jadi yang kurang ${sizeText(row.buy, row)}.` : 'Stok ini sudah cukup.'}`,
          ` You have ${sizeText(row.available, row)} in stock${row.buy ? `, so you are short by ${sizeText(row.buy, row)}.` : ', which is enough.'}`);
        const lines = option?.lines.filter((line) => line.ingredient === row.id) ?? [];
        if (lines.length) {
          const amount = lines.reduce((total, line) => total + line.amount, 0);
          const packs = lines.map((line) => `${line.packs} × ${sizeText(line.packSize, row)}`).join(' + ');
          text += say(` Di draf, ukuran kemasannya ${packs}, jadi yang dibeli ${sizeText(amount, row)}.`, ` Suppliers sell it in packs, and the draft uses ${packs}, so you buy ${sizeText(amount, row)}.`);
        }
      }
    } else if (ingredient) {
      const used = rows.slice(0, 4).map((item) => itemInText(item));
      text = say(`${pantry[ingredient]?.name || 'Bahan itu'} tidak tercantum dalam resep pesanan aktif. Bahan yang dipakai antara lain ${used.join(', ')}.`,
        `The recipes in the current order do not use ${pantry[ingredient] ? itemInText(pantry[ingredient]) : 'that ingredient'}. They use ingredients such as ${listText(used)}.`);
    } else text = needs.length ? say(`Yang masih perlu dibeli: ${listText(needs.map(({ ingredient: id, amount }) => `${sizeText(amount, pantry[id])} ${itemInText(pantry[id])}`))}.`, `You still need to buy ${listText(needs.map(({ ingredient: id, amount }) => amountOf(amount, pantry[id])))}.`)
      : say('Bahan yang stoknya sudah diketahui tidak menunjukkan kekurangan.', 'No ingredient with known stock is short.');
  } else if (topic === 'suppliers' && plan) {
    const alternatives = plan.withinBudget.filter(({ id }) => id !== best?.id).slice(0, 3);
    const optionLabel = (item) => `${say('Opsi', 'Option')} ${plan.withinBudget.indexOf(item) + 1}`;
    const activeLabel = best ? optionLabel(best) : '';
    if (option && (mentioned || ingredient) && !listing) {
      const details = goalOptionDetails(option, true, ingredient);
      const delta = option.total - best.total;
      text = say(`${optionLabel(option)} dari ${goalVendorNames(option)} totalnya ${rupiah.format(option.total)}, termasuk ongkir ${rupiah.format(option.delivery)}. Semua bahan tiba paling lambat ${goalArrival(option)}.`,
        `${optionLabel(option)} from ${goalVendorNames(option)} costs ${rupiah.format(option.total)} in total, including ${rupiah.format(option.delivery)} for delivery. Everything arrives by ${goalArrival(option)}.`);
      if (delta) text += say(` Selisihnya ${rupiah.format(Math.abs(delta))} ${delta > 0 ? 'lebih mahal' : 'lebih murah'} dari drafmu.`, ` That is ${rupiah.format(Math.abs(delta))} ${delta > 0 ? 'more' : 'less'} than your draft.`);
      text += details.length ? `\n\n${say('Yang dibeli:', 'What you buy:')}\n${details.map((line) => `• ${line}`).join('\n')}`
        : say(` ${pantry[ingredient]?.name || 'Bahan itu'} tidak perlu dibeli di opsi ini.`, ` With this option you do not need to buy ${pantry[ingredient] ? itemInText(pantry[ingredient]) : 'that ingredient'}.`);
    } else {
      const earliest = state.priority === 'arrival';
      text = best ? say(`${state.chosenOption ? `Drafmu memakai ${activeLabel}` : `Aku pilih ${activeLabel}`} (${goalVendorNames(best)}). Total ${rupiah.format(best.total)}, tiba ${goalArrival(best)}.${state.chosenOption ? '' : ` Ini ${earliest ? 'opsi dengan waktu tiba paling awal' : 'opsi dengan biaya terendah'}.`}`,
        `${state.chosenOption ? `Your draft uses ${activeLabel}` : `I chose ${activeLabel}`} (${goalVendorNames(best)}). It costs ${rupiah.format(best.total)} and arrives at ${goalArrival(best)}.${state.chosenOption ? '' : ` It has the ${earliest ? 'earliest arrival' : 'lowest cost'}.`}`)
        : goalBlockedReason(state, plan);
      if (alternatives.length) text += `\n\n${alternatives.map((alternate) => {
        const delta = alternate.total - best.total;
        const timeDelta = goalMinutes(alternate) - goalMinutes(best);
        const price = rupiah.format(Math.abs(delta));
        const minutes = Math.abs(timeDelta);
        const summary = say(`${optionLabel(alternate)} — ${goalVendorNames(alternate)}. Total ${rupiah.format(alternate.total)}, ${delta ? `${price} ${delta > 0 ? 'lebih mahal' : 'lebih murah'} dari ${activeLabel}` : `biayanya sama dengan ${activeLabel}`}. Tiba ${goalArrival(alternate)}${timeDelta ? `, ${goalSpan(minutes)} ${timeDelta > 0 ? 'lebih lambat' : 'lebih cepat'}` : ''}.`,
          `${optionLabel(alternate)} — ${goalVendorNames(alternate)}. Total ${rupiah.format(alternate.total)}, ${delta ? `${price} ${delta > 0 ? 'more' : 'less'} than ${activeLabel}` : `the same cost as ${activeLabel}`}. Arrives at ${goalArrival(alternate)}${timeDelta ? `, ${goalSpan(minutes)} ${timeDelta > 0 ? 'later' : 'earlier'}` : ''}.`);
        return `${summary}\n${goalOptionDetails(alternate).map((line) => `• ${line}`).join('\n')}`;
      }).join('\n\n')}`;
      else if (best) text += say(' Opsi pemasok lain belum memenuhi batas yang sama.', ' No other supplier option meets the same limits.');
    }
  } else if (topic === 'plan' && option) {
    if (discussion.field === 'delivery') {
      const fees = purchaseSuppliers.filter(({ id }) => option.supplierIds.includes(id));
      const details = listText(fees.map(({ name, fee }) => `${name} ${rupiah.format(fee)}`));
      const chosen = plan.withinBudget.indexOf(option) + 1;
      text = say(`Ongkir Opsi ${chosen} ${rupiah.format(option.delivery)}.${fees.length > 1 ? ` Rinciannya ${details}.` : ''} Total belanjanya tetap ${rupiah.format(option.total)}.`,
        `Delivery for Option ${chosen} is ${rupiah.format(option.delivery)}${fees.length > 1 ? ` (${details})` : ''}. The shopping total of ${rupiah.format(option.total)} already includes it.`);
    } else text = say(`${goalVendorNames(option)} tiba ${goalArrival(option)}. Totalnya ${rupiah.format(option.total)}, terdiri dari ${rupiah.format(option.subtotal)} untuk bahan dan ${rupiah.format(option.delivery)} untuk ongkir. Anggaran tersisa ${rupiah.format(state.budget - option.total)}.`,
      `${goalVendorNames(option)} arrives at ${goalArrival(option)}. The total is ${rupiah.format(option.total)}: ${rupiah.format(option.subtotal)} for ingredients and ${rupiah.format(option.delivery)} for delivery. That leaves ${rupiah.format(state.budget - option.total)} of the budget.`);
  } else if (topic === 'plan' && plan) {
    text = goalBlockedReason(state, plan);
  } else if (topic === 'approval') {
    text = best ? say('Kalau drafnya sudah pas, klik Setujui draf di panel belanja. Setelah itu pesanan pembelian dan pesan untuk pemasok dibuat, dan kamu bisa unduh CSV.', 'If the draft looks right, click Approve draft in the shopping panel. That creates the purchase order and the supplier message, and you can download the CSV.')
      : say('Kita perlu punya draf belanja yang memenuhi semua batas dulu sebelum bisa menyetujuinya.', 'You need a shopping draft that meets every limit before you can approve it.');
  } else if (topic === 'acknowledgement') {
    text = `${discussion.closing ? say('Oke!', 'Okay!') : say('Sama-sama!', 'You’re welcome!')} ${say('Kalau ada pesanan atau stok yang berubah, kabari aku di sini.', 'If an order or the stock changes, tell me here.')}`;
  } else if (topic !== 'help' && rows.length) {
    const item = state.awaiting?.kind === 'stock' ? pantry[state.awaiting.ingredient] : null;
    text = state.pendingQuestion || (item ? say(`Aku masih perlu stok ${itemInText(item)}.`, `I still need the stock of ${itemInText(item)}.`)
      : !needs.length && rows.every(({ available }) => available !== null) ? say('Stokmu sudah cukup untuk pesanan ini, jadi tidak ada yang perlu dibeli.', 'Your stock already covers this order, so there is nothing to buy.')
        : ready ? goalBlockedReason(state, plan) : goalNextStep(state));
  } else {
    text = say('Aku bisa bantu hitung bahan, bandingkan pemasok, dan jelaskan draf belanjamu. Ceritakan pesan dari pelanggan atau sebutkan menu dan jumlah porsinya.',
      'I can work out ingredients, compare suppliers, and explain your shopping draft. Tell me what the customer asked for, or name the dishes and portions.');
  }
  return text;
}

// Nama kolom untuk Groq. Versi Inggris menjaga istilah Indonesia tidak terbawa ke jawaban.
const goalEnglishKeys = {
  pesan: 'message', pertanyaan: 'question', percakapan: 'conversation', percakapanTerbaru: 'recentConversation', konteks: 'context', fakta: 'facts',
  stokTerkonfirmasi: 'confirmedStock', pertanyaanTertunda: 'pendingQuestion', pemasokHabis: 'soldOutSuppliers', menungguJawaban: 'waitingFor',
  pesanan: 'order', menu: 'dish', porsi: 'portions', totalPorsi: 'totalPortions', anggaran: 'budget', batasTiba: 'arrivalDeadline', prioritas: 'priority',
  kebutuhanBahan: 'ingredientNeeds', stokBahanLain: 'otherStock', bahanTakTerpenuhi: 'ingredientsSuppliersCannotCover', stokYangDiasumsikanNol: 'stockAssumedZero',
  opsiDiDraf: 'optionInDraft', opsiDibahas: 'optionBeingDiscussed', opsiLain: 'otherOptions', opsiTepatWaktuTermurah: 'cheapestOnTimeOption', alternatifSetelahTenggat: 'alternativeAfterDeadline',
  opsi: 'option', memenuhiBatas: 'meetsLimits', pemasok: 'supplier', rincianTotal: 'totalBreakdown', tiba: 'arrives', sisaAnggaran: 'budgetLeft', barang: 'items',
  pemasokSimulasi: 'simulatedSuppliers', hargaKemasan: 'packPrices', akunAktif: 'accountEnabled', ringkasanTerverifikasi: 'verifiedSummary', kesimpulan: 'conclusions', aturanPesan: 'messageRules', pemasokTujuan: 'supplierToWriteTo'
};

function goalForModel(value) {
  if (!isEnglish()) return value;
  if (Array.isArray(value)) return value.map(goalForModel);
  return isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [goalEnglishKeys[key] ?? key, goalForModel(item)])) : value;
}

// Setiap panduan memakai kata kunci Indonesia, kata kunci Inggris, lalu teks dalam kedua bahasa.
// Entri dengan `alone` sudah lengkap, jadi panduan lain yang ikut cocok tidak ditambahkan.
const goalProductGuide = [
  { key: 'beda', alone: true, match: /\b(?:beda|perbedaan|kelebihan|keunggulan|dibanding(?:kan)?|lebih (?:bagus|baik)|kenapa (?:harus|perlu|nggak|gak|ga|tidak))(?:nya)?\b[^.?!]*\b(?:excel|spreadsheet|google sheets?|chat ?gpt|gpt|gemini|catatan|manual|aplikasi lain|kalkulator)\b|\b(?:kelebihan|keunggulan|keunikan)(?:nya)?\b[^.?!]*\b(?:stoksiap|aplikasi)\b/i,
    english: /\b(?:differ(?:s|ent|ence)?|better|advantages?|instead of|compare[ds]?|why (?:should|would|not|use))\b[^.?!]*\b(?:excel|spreadsheets?|google sheets?|chat ?gpt|gpt|gemini|by hand|manual(?:ly)?|other apps?|calculator)\b|\b(?:advantages?|benefits?) of (?:using )?(?:stoksiap|this app)\b/i,
    text: ['Excel menghitung dari rumus yang kamu susun sendiri, dan chatbot umum tidak tahu resep serta stok dapurmu. StokSiap membaca perubahan pesanan dari chat, menghitung bahan yang kurang dari resep dan stok, membandingkan pemasok menurut anggaran dan jam tiba, lalu menyusun ulang belanja saat pemasok habis. Hasilnya tetap bisa diunduh sebagai CSV untuk Excel.',
      'Excel works from formulas you build yourself, and a general chatbot does not know your recipes or kitchen stock. StokSiap reads order changes from the chat, works out the missing ingredients from the recipes and stock, compares suppliers by budget and arrival time, and replans the shopping when a supplier sells out. You can still download the result as a CSV for Excel.'] },
  { key: 'ai', alone: true, match: /\b(?:ai|kecerdasan buatan|llm|artificial intelligence)(?:nya)?\b|\b(?:pakai|pake|memakai|menggunakan) (?:model|groq|gpt|chat ?gpt|gemini)\b|\bmodel(?:nya)? (?:apa|mana|bahasa)\b|\b(?:kamu|agen(?:nya)?|kamu ini|ini) (?:itu )?(?:bot|robot|manusia)\b/i,
    english: /\b(?:ai|artificial intelligence|llm|language model)\b|\b(?:what|which) model\b|\b(?:us(?:e|es|ing)|powered by|runs? on|built (?:on|with)) (?:groq|gpt|chat ?gpt|gemini)\b|\bare you (?:an? )?(?:human|robot|bot|real person|person)\b/i,
    text: ['AI dipakai untuk membaca kalimat pesanan yang bebas dan menjawab pertanyaan terbuka, lewat Groq dengan model GPT-OSS 20B dan 120B. Kebutuhan bahan, kekurangan stok, biaya, dan jam tiba dihitung oleh kode aplikasi, bukan ditebak AI. Perubahan yang dibaca AI juga diperiksa dulu sebelum masuk ke pesanan.',
      'AI reads free-form order messages and answers open questions, through Groq with the GPT-OSS 20B and 120B models. Ingredient needs, shortages, costs, and arrival times are calculated by the app’s own code, not guessed by the AI. Changes read by the AI are also checked before they reach the order.'] },
  { key: 'tentang', alone: true, match: /\b(?:ini|stoksiap|web(?:site)?(?: ini)?|aplikasi(?: ini)?) (?:itu |ini )?(?:aplikasi |web(?:site)? |alat |program )?(?:apa|(?:untuk|buat|bantu) apa)(?: (?:sih|ya|saja|aja))*[ ?!.]*$|\b(?:aplikasi|web(?:site)?|alat|program) apa (?:ini|itu|sih)\b|\bapa (?:itu|sih) stoksiap\b|\b(?:fungsi|guna|tujuan|manfaat)(?:nya)? (?:(?:dari|utama) )?(?:stoksiap|aplikasi|web(?:site)?)(?:nya)?(?: ini)?\b|\b(?:stoksiap|aplikasi(?:nya)?)(?: ini)? (?:cocok )?(?:untuk|buat) siapa\b/i,
    english: /\bwhat(?:['’]s| is) (?:this|stoksiap|(?:this|the) (?:app|site|website|tool|demo|thing))(?: (?:for|about|exactly))*[ ?!.]*$|\bwhat (?:does|can) (?:this|the) (?:app|site|website|tool) do\b|\bwhat does (?:stoksiap|this) do\b|\bwho is (?:this|it|stoksiap|(?:this|the) app) (?:for|made for|built for)\b|\b(?:purpose|point) of (?:this|the|stoksiap)\b/i,
    text: ['StokSiap membantu katering menyusun belanja bahan saat pesanan berubah. Tulis perubahannya di chat, lalu StokSiap menghitung bahan yang kurang dari stok, membandingkan pemasok menurut anggaran dan batas tiba, dan menyiapkan draf belanja yang bisa kamu setujui dan unduh.',
      'StokSiap helps caterers plan ingredient shopping when an order changes. Write the change in the chat, and StokSiap works out what your stock is missing, compares suppliers by budget and arrival deadline, and prepares a shopping draft you can approve and download.'] },
  { key: 'antar', alone: true, match: /\b(?:diantar|dikirim|diambil|ambil|jemput|dijemput|antar|kirim)\b[^.?!]*\b(?:sendiri|atau)\b|\b(?:pemasok|supplier|toko|penjual)(?:nya)?\b[^.?!]*\b(?:mengirim|mengantar|kirim|antar)\b[^.?!]*[?]|\b(?:ada|bisa) (?:layanan )?(?:antar|kirim)\b/i,
    english: /\b(?:do|does|will|can) (?:the |a |each |every |these )?(?:suppliers?|vendors?|stores?) deliver\b|\b(?:do|will|should) (?:i|we) (?:(?:have|need) to )?(?:pick|collect)\b|\b(?:delivered|picked up|pick(?:ed)?[- ]?up) or\b|\bis (?:delivery|pick ?up) (?:included|available)\b/i,
    text: ['Bahan diantar oleh pemasok. Ongkir dan jam tibanya sudah masuk hitungan draf, jadi tidak perlu diambil sendiri.',
      'Suppliers deliver the ingredients. The delivery fee and arrival time are already part of the draft, so you do not need to pick anything up.'] },
  { key: 'cara', alone: true, match: /\b(?:cara|gimana|bagaimana)\b[^.?!]*\b(?:(?:be)?kerja|pakai|pake|menggunakan|memakai|gunakan)(?:nya)?(?: (?:aplikasi|stoksiap|agen|demo|ini|kamu|web(?:site)?)(?:nya)?)+[ ?!.]*$|\b(?:cara|gimana|bagaimana)\b[^.?!]*\b(?:aplikasi|stoksiap|agen|demo)(?:nya)?(?: ini)? (?:be)?kerja\b|\bcara (?:kerja|pakai)nya\b|\bmulai (?:dari )?mana\b/i,
    english: /\bhow (?:does|do) (?:this|it|the|stoksiap|you|your)(?: (?:app|agent|demo|site|website|thing))? work\b|\bhow (?:do|can|should) i (?:use (?:this|it|the app|stoksiap)|start|begin|get started)\b|\bwhere (?:do|should) i start\b/i,
    text: ['Pilih menu dan porsi di Katalog, atau tulis pesanannya di chat. StokSiap menghitung bahan dari resep, mengurangi stok dapur, lalu membandingkan pemasok menurut anggaran dan batas tiba. Kamu memeriksa drafnya, klik Setujui draf, lalu Unduh CSV. Kalau pesanan berubah atau pemasok habis, tulis di chat dan drafnya disusun ulang.',
      'Choose dishes and portions in the Catalog, or write the order in the chat. StokSiap works out the ingredients from the recipes, subtracts your kitchen stock, and compares suppliers by budget and arrival deadline. You check the draft, click Approve draft, then Download CSV. If the order changes or a supplier sells out, write it in the chat and the draft is replanned.'] },
  { key: 'pesan', alone: true, match: /\b(?:bisa|boleh|mau|cara(?:nya)?|gimana|bagaimana)\b[^.?!]*\b(?:(?:mem)?(?:pesan|order|bayar|beli)(?:nya)?(?: (?:bahan|barang)(?:nya)?)? (?:sekarang|langsung|di sini|lewat (?:sini|aplikasi|stoksiap|chat)|ke pemasok(?:nya)?)|checkout)\b|\bcara(?:nya)? (?:mem)?(?:pesan|order|bayar|beli)(?:nya)?(?: (?:bahan|barang|belanjaan)(?:nya)?)?(?: (?:gimana|bagaimana|apa))?[ ?!.]*$|\b(?:gimana|bagaimana) (?:cara )?(?:mem)?(?:pesan|order|bayar|beli)(?:nya)?(?: (?:bahan|barang|belanjaan)(?:nya)?)?[ ?!.]*$|\b(?:sudah|udah|telah)\b[^.?!]*\bdi(?:pesan|order|beli|bayar)(?:kan)?\b[^.?!]*(?:[?]|\bbelum\b)/i,
    english: /\b(?:can|could|how do|how can) (?:i|we|you) (?:order|buy|pay|check ?out|purchase)\b(?: (?:it|this|them|these|everything|the ingredients?|for (?:it|this)))?(?: (?:now|here|directly|online|(?:from|in|through|with) (?:here|the app|this app|stoksiap|the suppliers?)))*[ ?!.]*$|\b(?:has|have|had|is|are|was|were|did)\b[^.?!]*\b(?:been (?:ordered|paid|bought|purchased)|(?:already |yet )?(?:ordered|paid(?: for)?|bought|purchased)(?: (?:yet|already|now))?[ ?!.]*$|(?:order|pay for|buy) (?:it|this|anything|the ingredients) yet)\b/i,
    text: ['StokSiap tidak memesan atau membayar apa pun, jadi belum ada yang dipesan. Kalau drafnya sudah pas, klik Setujui draf, lalu kirim pesan yang sudah disiapkan ke pemasokmu.',
      'StokSiap does not order or pay for anything, so nothing has been ordered yet. When the draft looks right, click Approve draft, then send the prepared message to your supplier.'] },
  { key: 'prioritas', alone: true, match: /\b(?:apa (?:itu|arti(?:nya)?|maksud(?:nya)?)|maksud(?:nya)?|arti(?:nya)?)\b[^.?!]*\b(?:biaya terendah|tiba paling awal|prioritas)\b|\b(?:biaya terendah|prioritas)(?:nya)? (?:itu )?(?:apa|maksudnya|artinya)\b/i,
    english: /\bwhat (?:does|is|do|are)\b[^.?!]*\b(?:lowest[- ]cost|earliest[- ]arrival|priority)\b(?: (?:mean|priority|setting|option|for|here))*[ ?!.]*$/i,
    text: ['Biaya terendah berarti StokSiap memilih kombinasi pemasok dengan total paling kecil, bahan ditambah ongkir, dari yang masuk anggaran dan tiba sebelum batas. Kalau waktu lebih penting, tulis “Utamakan yang tiba paling awal”.',
      'Lowest cost means StokSiap picks the supplier combination with the smallest total, ingredients plus delivery, from those within the budget and before the deadline. If time matters more, write “Prioritize the earliest arrival”.'] },
  { key: 'stok', match: /\b(?:menyimpan|simpan|tersimpan|masukkan|input|isi|edit|ubah)\b.*\bstok\b|\bstok\b.*\b(?:tersimpan|menyimpan|simpan|edit|hilang)\b/i,
    english: /\b(?:sav(?:e|ed|ing)|stor(?:e|ed|ing)|keep|enter|input|edit|change|update|fill in|record)\b.*\bstock\b|\bstock\b.*\b(?:saved|saving|stored|kept|edit|edited|lost|disappears?)\b/i,
    text: ['Buka tab Stok. Masukkan angka sesuai satuan di setiap baris. Stok valid langsung tersimpan di browser untuk kunjungan berikutnya. Nilai 0 berarti habis; kolom kosong berarti belum diketahui.',
      'Open the Stock tab and enter each amount in the unit shown on its row. Valid amounts are saved in this browser right away for your next visit. A value of 0 means none left, and an empty field means the amount is not known yet.'] },
  { key: 'akun', match: /\b(?:akun|login|log\s*in|sinkron|beda perangkat|laptop lain|hp lain|ganti perangkat|ganti laptop|ganti hp|laptop baru|hp baru|lintas perangkat)\b/i,
    english: /\b(?:accounts?|log ?in|sign(?:ing|ed)? ?in|sync(?:s|ed|ing|hroni[sz]e)?|across devices|(?:another|other|different|new|second|change|changed|switch|switching) (?:devices?|phones?|laptops?|computers?|tablets?|browsers?))\b/i,
    text: ['Mode tamu menyimpan stok di browser perangkat yang sama. Sinkronisasi antarperangkat menggunakan akun Google jika fitur Akun sudah diaktifkan.',
      'Guest mode keeps your stock in the same browser on the same device. Syncing between devices uses a Google account, if the Account feature is turned on.'] },
  { key: 'katalog', match: /\b(?:katalog|daftar menu|pilihan menu|menu apa|tambah menu|menu baru|tambah resep|ubah resep)\b/i,
    english: /\b(?:catalog(?:ue)?|(?:new|add|adding|custom|edit|change) (?:(?:an?|my|our|own|the|new) )*(?:dish(?:es)?|menu items?|recipes?))\b/i,
    text: ['Gunakan Katalog Dapur untuk mencari menu dan memilih porsi. Klik menu untuk melihat takaran resep per porsi. Menu dan resepnya sudah disediakan.',
      'Use the Kitchen catalog to find dishes and choose portions. Click a dish to see its recipe amounts per portion. The dishes and recipes are already set up.'] },
  { key: 'estimasi', match: /\b(?:estimasi|perkiraan|belum dicek|belum tahu stok|asumsi)\b/i,
    english: /\b(?:estimat(?:e|es|ed|ion|ions)|assum(?:e|es|ed|ption|ptions)|not checked)\b/i,
    text: ['Pilih Belum dicek saat agen meminta stok. Stok yang belum diketahui diasumsikan nol untuk estimasi dan tetap tidak terisi di stok asli. Balas dengan jumlah dan satuan, misalnya 0,25 kg, untuk menghitung ulang. Estimasi menunggu konfirmasi stok sebelum bisa disetujui.',
      'Choose Not checked yet when the agent asks for a stock amount. The estimate counts unknown stock as zero and leaves your real stock empty. Reply with an amount and unit, for example 0.25 kg, to recalculate. An estimate needs confirmed stock before you can approve it.'] },
  { key: 'csv', match: /\b(?:csv|ekspor|unduh|download|file excel|spreadsheet|excel)\b/i,
    english: /\b(?:csv|export|download|excel|spreadsheet|google sheets)\b/i,
    text: ['Klik Setujui draf di Rencana Aktif atau Perubahan Rencana, lalu Unduh CSV. CSV draf mencatat pemasok, bahan, jumlah kemasan, jumlah bahan, satuan, biaya, dan waktu tiba. Ongkir dan total ditulis pada baris terpisah. File ini bisa dibuka di Excel atau Google Sheets.',
      'Click Approve draft in the Active plan, or Approve new plan in the Plan change panel, then Download CSV. The CSV lists suppliers, ingredients, packs, amounts, units, costs, and arrival times. Delivery and the total are on separate rows. You can open the file in Excel or Google Sheets.'] },
  { key: 'simulasi', match: /\b(?:transaksi|pesan betulan|pesan otomatis|beli otomatis|pembayaran|bayar|pemasok asli|pemasok nyata|beneran|data nyata|harga asli|harga real)\b|\b(?:data|harga|pemasok|supplier|toko|stok pemasok|ongkir|jadwal)(?:nya)?\b[^.?!]*\b(?:asli|nyata|betulan|sungguhan|fiktif|bohongan|palsu|real|dummy|simulasi)\b/i,
    english: /\b(?:transactions?|pay(?:ing|ments?)?|checkout|(?:real|actual) (?:orders?|suppliers?|vendors?|data|prices?|purchases?|money)|(?:place|send|submit)s? (?:(?:an?|the|my|our|this|real) )*orders?|(?:order|buy|purchase)s? (?:\w+ ){0,3}(?:automatically|for real)|automatic(?:ally)? (?:orders?|buys?|purchases?)|simulat(?:ed|ion)|(?:suppliers?|prices?|data|offers?) (?:are |is )?real)\b|\b(?:are|is) (?:these|this|the|it|they)(?: \w+)? real\b/i,
    text: ['Di versi ini, harga, stok pemasok, ongkir, dan waktu tiba masih data simulasi, belum terhubung ke pemasok sungguhan. Persetujuan membuat pesanan pembelian, pesan untuk pemasok, dan CSV. Kamu yang mengirim pesannya. StokSiap tidak memesan barang, menghubungi pemasok, atau menjalankan pembayaran.',
      'In this version, prices, supplier stock, delivery fees, and arrival times are still simulated data and are not connected to real suppliers. Approving a plan creates a purchase order, a supplier message, and the CSV. You send the message yourself. StokSiap does not order goods, contact suppliers, or take payments.'] },
  { key: 'privasi', match: /\b(?:privasi|data pribadi|data pelanggan|nama pelanggan|alamat pelanggan|dikirim ke groq|dibagikan ke groq)\b/i,
    english: /\b(?:privacy|private|personal (?:data|info(?:rmation)?)|customer(?:s|['’]s)? (?:data|names?|address(?:es)?|info(?:rmation)?|details)|(?:sent|shared|send|share) (?:\w+ )?(?:to|with) groq|my data)\b/i,
    text: ['Stok tamu disimpan di browser. Server menerima pesan, riwayat chat terbaru, dan konteks pesanan serta stok. Saat Groq dipakai, konteks yang diperlukan diteruskan ke Groq. Stok akun disimpan di Supabase jika akun diaktifkan dan kamu masuk. Jangan tulis nama, nomor telepon, atau alamat pelanggan di chat.',
      'Guest stock is stored in your browser. The server receives your message, the recent chat history, and the order and stock context. When Groq is used, the context it needs is passed on to Groq. Account stock is stored in Supabase if accounts are turned on and you sign in. Please leave customer names, phone numbers, and addresses out of the chat.'] },
  { key: 'dampak', match: /\b(?:hemat waktu|penghematan|limbah|hasil uji nyata|bukti dampak)\b/i,
    english: /\b(?:sav(?:e|es|ed|ing) (?:\w+ )?time|time savings?|(?:food )?waste|impact|evidence|proven|tested with real)\b/i,
    text: ['Penghematan waktu, biaya, dan limbah belum terukur dengan data dapur nyata. Kami menyiapkan lembar uji untuk membandingkan pekerjaan manual dan StokSiap.',
      'Savings in time, cost, and waste have not been measured with real kitchen data. We have prepared a test sheet for comparing manual work with StokSiap.'] },
  { key: 'revisi', match: /\b(?:revisi|perubahan pesanan|ubah pesanan|struktur pesan|pesan pelanggan)\b|\b(?:bisa|boleh)(?:kah)?\b[^.?!]*\b(?:ganti|ubah|tukar|edit) (?:menu|pesanan|porsi)(?:nya|ku)?(?: (?:nggak|gak|ga|tidak|sendiri|lagi|nanti|kapan saja))*[ ?!.]*$|\b(?:menu|pesanan|porsi)(?:nya|ku)?(?: (?:ini|masih|nanti))* (?:bisa|boleh) (?:di)?(?:ganti|ubah|tukar|edit)(?: (?:nggak|gak|ga|tidak|sendiri|lagi|nanti|kapan saja))*[ ?!.]*$/i,
    english: /\b(?:revis(?:e|es|ion|ions|ing)|chang(?:e|ing) (?:(?:an?|the|my|our) )?orders?|order changes?|customer(?:['’]s)? messages?)\b|\bcan (?:i|we) (?:still )?(?:change|edit|modify|switch|swap|adjust) (?:(?:my|the|our) )?(?:menu|orders?|dish(?:es)?|portions?)(?: (?:later|now|again|anytime|after(?:wards)?))*[ ?!.]*$/i,
    text: ['Masukkan pesanan awal di Katalog Dapur, lalu ceritakan perubahan menu dan porsi di chat. Jika jumlah belum jelas, agen bertanya sebelum menerapkan revisi. Anggaran dan batas tiba bisa disampaikan pada pesan yang sama atau sebagai balasan.',
      'Enter the original order in the Kitchen catalog, then describe the change in dishes and portions in the chat. If a number is unclear, the agent asks before applying the revision. You can give the budget and arrival deadline in the same message or in a reply.'] },
  { key: 'perangkat', match: /\b(?:android|pc|tampilan hp|apk|instal)\b/i,
    english: /\b(?:android|pc (?:view|mode|version)|(?:phone|mobile) (?:view|app|version)|apk|install)\b/i,
    text: ['Gunakan pilihan Android atau PC di atas katalog. Tampilan Android memakai tata letak ponsel dan memiliki menu Agen di bagian bawah. Di ponsel, tampilan ini terpakai sendiri.',
      'Use the Android or PC switch above the catalog. The Android view uses the phone layout and has an Agent item in its bottom menu. On a phone, it is used automatically.'] },
  { key: 'konteks', match: /\b(?:chat baru|riwayat|obrolan|tutup halaman|muat ulang|reset)\b/i,
    english: /\b(?:new chat|chat history|reload|refresh(?:ing)? (?:the )?page|clos(?:e|ing) (?:the |this )?(?:page|tab|browser)|start over|reset)\b/i,
    text: ['Percakapan dan draf aktif bertahan selama halaman terbuka. Chat baru memulai tujuan dari awal. Stok yang disimpan lewat panel stok dapur tetap bisa dipakai di sesi selanjutnya pada browser yang sama.',
      'The conversation and the active draft stay while the page is open. New chat starts from scratch. Stock saved in the kitchen stock panel is still there the next time you use the same browser.'] }
];
const goalEnglishQuestion = /\?|^(?:(?:please|so|and|but|hi|hello|ok|okay)[, ]+)*(?:how|what|where|when|why|which|who|can|could|does|do(?!\s*n[o’']?t)|did|is|are|will|would|should|may|tell|explain|show|describe|i(?:['’]d| would)? (?:want|like) to know|i(?:['’]m| am) (?:wondering|curious))\b/i;

// Hal yang tidak dicatat StokSiap dijawab apa adanya, lalu diarahkan ke data terdekat yang memang ada.
const goalOutsideAnswer = () => say('Aku hanya membantu pesanan katering, stok, dan belanja bahan di StokSiap. Kamu bisa bertanya “Kenapa beli 2 kg beras?” atau menulis “Tambah 20 risoles”.',
  'I only help with catering orders, kitchen stock, and ingredient shopping in StokSiap. You can ask “Why buy 2 kg of rice?” or write “Add 20 vegetable rolls”.');

const goalMissingData = [
  { match: /\b(?:kapan|jam berapa|pukul berapa)\b[^.?!]*\b(?:di)?(?:pesan|order|beli|belanja)(?:nya)?\b(?![^.?!]*\b(?:tiba|datang|sampai)(?:nya)?\b)|\b(?:pesan|order|beli|belanja)(?:nya)? (?:(?:bahan|barang)(?:nya)? )?(?:kapan|jam berapa|pukul berapa)\b(?![^.?!]*\b(?:tiba|datang|sampai)(?:nya)?\b)|\bbatas (?:jam |waktu )?(?:pesan|order|pemesanan)(?:nya)?\b/i,
    english: /\b(?:when|what time|how late|by when|how (?:early|soon))\b[^.?!]*\b(?:should|must|can|could|do|have to|need to)\b[^.?!]*\b(?:order(?:ed)?|buy|bought|purchased?|shop)\b|\b(?:when|what) is the latest\b[^.?!]*\b(?:order|buy|purchase|shop)\b/i,
    text: (state, best) => say(`StokSiap tidak mencatat sampai jam berapa pemasok menerima pesanan, jadi tanyakan langsung ke pemasoknya.${best ? ` Yang tercatat hanya jam tibanya: ${goalVendorNames(best)} ${goalArrival(best)}, dengan batas tiba ${clockTime(state.deadline)}.` : ''}`,
      `StokSiap does not record how late a supplier takes orders, so ask the supplier directly.${best ? ` It only has the arrival time: ${goalVendorNames(best)} at ${goalArrival(best)}, with a ${clockTime(state.deadline)} deadline.` : ''}`) },
  { match: /\b(?:kapan|jam berapa|pukul berapa|berapa lama|berapa jam|berapa menit)\b[^.?!]*\b(?:makan(?:an)?(?:nya)?|masak(?:an)?(?:nya)?|memasak(?:nya)?|dimasak|matang|hidangan(?:nya)?|menu(?:nya)?|katering(?:nya)?|pesanan(?:nya)?)\b(?=[^.?!]*\b(?:siap|selesai|jadi|matang|beres|disajikan|dimasak|memasak|masak)\b|[^\w]*$)|\b(?:waktu|lama|durasi|jam) (?:memasak|masak|persiapan|penyajian)(?:nya)?\b/i,
    english: /\b(?:when|what time|how long|how soon)\b[^.?!]*\b(?:food|dish(?:es)?|meals?|order|catering|lunch|dinner|menu)\b[^.?!]*\b(?:ready|done|cooked|finished|served|prepared)\b|\bhow long\b[^.?!]*\b(?:cook|cooking|prepare|prep)\b|\b(?:cooking|prep(?:aration)?) time\b/i,
    text: (state, best) => {
      const arrival = best ? say(` Yang tercatat, bahan di draf ini tiba ${goalArrival(best)} dari ${goalVendorNames(best)}.`, ` What I can see is that the ingredients in this draft arrive at ${goalArrival(best)} from ${goalVendorNames(best)}.`)
        : state.deadline ? say(` Yang tercatat baru batas tiba bahan, yaitu ${clockTime(state.deadline)}.`, ` The plan only records the arrival deadline for ingredients, ${clockTime(state.deadline)}.`) : '';
      return say(`StokSiap belum menghitung waktu memasak, jadi aku tidak bisa memastikan jam makanan siap.${arrival} Tambahkan waktu masak dapurmu sebelum memberi jam ke pelanggan.`,
        `StokSiap does not track cooking time, so I cannot confirm when the food will be ready.${arrival} Add your kitchen’s cooking time before you give the customer a time.`);
    } },
  { match: /\b(?:pemasok(?:nya)?|supplier(?:nya)?|vendor(?:nya)?|toko(?:nya)?|pasar pagi|pasar sore|gudang dapur|bahan(?:nya)?)\b[^.?!]*\b(?:andal|handal|(?:di)?andalkan|dipercaya|terpercaya|kualitas(?:nya)?|mutu(?:nya)?|segar|ulasan(?:nya)?|review(?:nya)?|rating(?:nya)?|reputasi(?:nya)?)\b|\b(?:kualitas|mutu|ulasan|review|rating|reputasi|keandalan)(?:nya)?\b[^.?!]*\b(?:pemasok|supplier|vendor|toko|pasar pagi|pasar sore|gudang dapur|bahan)/i,
    english: /\b(?:suppliers?|vendors?|shops?|pasar pagi|pasar sore|gudang dapur|which one|ingredients?)\b[^.?!]*\b(?:reliab(?:le|ility)|trust(?:ed|worthy)?|quality|fresh(?:er|est|ness)?|reviews?|ratings?|reputation|depend(?:able)?)\b|\b(?:reliab(?:le|ility)|trust(?:ed|worthy)?|quality|fresh(?:er|est|ness)?|reviews?|ratings?|reputation|dependable)\b[^.?!]*\b(?:suppliers?|vendors?|shops?|pasar pagi|pasar sore|gudang dapur|ingredients?)\b/i,
    text: (state, best) => {
      const plan = best ? say(` Di draf ini, ${goalVendorNames(best)} tiba ${goalArrival(best)} dengan total ${rupiah.format(best.total)}.`, ` In this draft, ${goalVendorNames(best)} arrives at ${goalArrival(best)} for ${rupiah.format(best.total)} in total.`) : '';
      return say(`StokSiap tidak menyimpan data kualitas, keandalan, atau ulasan pemasok. Yang bisa dibandingkan hanya biaya, ongkir, jumlah kemasan, dan jam tiba.${plan}`,
        `StokSiap has no data on supplier quality, reliability, or reviews. You can only compare cost, delivery fee, packs, and arrival time.${plan}`);
    } },
  { match: /\bharga jual(?:nya)?\b|\b(?:di)?jual(?:nya)?\s+(?:berapa|dengan harga)\b|\b(?:laba|profit|margin|balik modal|hpp|omzet|omset)(?:nya)?\b|\b(?:berapa|hitung(?:kan)?)\b[^.?!]*\b(?:untung|keuntungan)(?:nya)?\b|\b(?:untung|keuntungan)(?:nya)?\s+berapa\b|\b(?:dapat|dapet|ambil) untung\b|\b(?:biaya|modal|ongkos|harga|cost)(?:nya)?\b[^.?!]*\b(?:pokok|per porsi|tiap porsi|seporsi|per orang|per kepala|per pax)(?:nya)?\b|\b(?:klien|pelanggan|customer|pembeli)(?:nya|ku)?\b[^.?!]*\b(?:bayar|membayar|dibayar|ditagih)(?:nya)?\b[^.?!]*\bberapa\b|\bberapa\b[^.?!]*\b(?:klien|pelanggan|customer|pembeli)(?:nya|ku)?\b[^.?!]*\b(?:bayar|membayar|dibayar)\b|\bberapa\b[^.?!]*\b(?:ku|di)?tagih(?:kan)?\b|\b(?:ku|di)?tagih(?:kan)?\b[^.?!]*\bberapa\b|\b(?:menu|masakan|hidangan)(?:nya)?\b[^.?!]*\b(?:(?:paling|lebih) (?:murah|mahal)|termurah|termahal)\b/i,
    english: /\b(?:selling price|sell (?:it|them|this|these|each|the \w+)|profits?|margins?|mark-?up|break[- ]?even|revenue)\b|\b(?:costs?|price|charge)\b[^.?!]*\b(?:per|for each|for one|a) (?:portion|person|serving|head|guest|plate|pax)\b|\bhow much (?:should|do|can|could) (?:i|we) (?:charge|bill|invoice)\b|\b(?:how much|what)\b[^.?!]*\b(?:clients?|customers?|buyers?)\b[^.?!]*\bpay(?:s|ing)?\b|\b(?:which|what)\b[^.?!]*\b(?:dish(?:es)?|menu items?|meals?)\b[^.?!]*\b(?:cheap(?:er|est)|(?:most|least|more|less) expensive)\b|\b(?:cheap(?:er|est)|(?:most|least) expensive) (?:dish|menu item|meal)\b/i,
    text: (state, best) => {
      const cost = best ? say(` Saat ini totalnya ${rupiah.format(best.total)}, termasuk ongkir.`, ` The current total is ${rupiah.format(best.total)}, including delivery.`) : '';
      return say(`StokSiap belum menghitung harga jual, laba, atau biaya per porsi. Draf hanya mencatat belanja bahan yang kurang.${cost}`,
        `StokSiap does not work out selling prices, profit, or cost per portion. The draft only covers the ingredients you are short of.${cost}`);
    } },
  { match: /\b(?:tulis(?:kan)?|buat(?:kan|in)?|bikin(?:kan|in)?|ceritakan|nyanyikan|kasih|beri)\b[^.?!]*\b(?:puisi|pantun|cerpen|dongeng|lagu|lirik|lelucon|tebak-tebakan|jokes?|esai|kode program|script|skrip)\b|\b(?:cuaca|ramalan cuaca)(?:nya)? (?:hari ini|besok|sekarang|gimana|bagaimana)\b|\b(?:gimana|bagaimana) cuaca\b|\bsiapa (?:presiden|gubernur|penemu)\b|\bibu ?kota\b|\b(?:berita|skor) (?:hari ini|terbaru|bola)\b/i,
    english: /\b(?:write|tell|make|compose|sing|give|create)\b[^.?!]*\b(?:poems?|jokes?|story|stories|songs?|lyrics|haiku|limericks?|riddles?|essay|python|javascript|source code)\b|\b(?:weather (?:today|tomorrow|forecast|like)|what(?:['’]s| is) the weather|who is the (?:president|prime minister)|capital (?:city )?of|latest news|football score)\b/i,
    text: goalOutsideAnswer }
];

function goalUnavailableAnswer({ message, written }, state) {
  const missing = goalMissingData.find(({ match, english }) => isEnglish() ? english.test(written) : match.test(message));
  if (missing) return missing.text(state, goalDiscussionData(state).best);
  if (/\b(?:kontak|nomor\s+(?:wa|whatsapp|telepon|hp)|alamat|situs)\b/i.test(message) && /\b(?:supplier|pemasok|pasar pagi|gudang dapur|mitra sayur)\b/i.test(message)) {
    return say('Data kontak dan alamat pemasok tidak tersedia. Di versi ini pemasoknya masih data simulasi.', 'Supplier contact details and addresses are not available. In this version the suppliers are still simulated data.');
  }
  if (/\b(?:harga|stok|ketersediaan)\b/i.test(message) && /\b(?:pasar\s+hari ini|real.?time|live|terkini|hari ini|sekarang di toko)\b/i.test(message) && !/\bstok (?:saya|aku|dapur|aktif)\b/i.test(message)) {
    return say('StokSiap tidak memiliki harga atau ketersediaan pemasok secara langsung. Penawaran yang dipakai adalah data yang tersimpan di aplikasi, jadi cek lagi ke pemasok sebelum belanja.', 'StokSiap has no live supplier prices or availability. The offers come from data stored in the app, so check with the supplier before you shop.');
  }
  if (/\b(?:pajak|ppn|kalori|gizi|nutrisi|alergen|halal|sertifikat|sertifikasi)\b/i.test(message)) return say('Data itu tidak tersedia di StokSiap. Katalog mencatat bahan dan takaran resep, sedangkan draf mencatat biaya bahan dan ongkir.',
    'StokSiap does not have that data. The catalog lists ingredients and recipe amounts, and the draft lists ingredient and delivery costs.');
  return '';
}

function goalProductAnswer(message, input) {
  const unavailable = goalUnavailableAnswer(input, input.state);
  if (unavailable) return unavailable;
  if (/\b(?:setujui draf|persetujuan draf|sudah disetujui)\b/i.test(message) || (isEnglish() && /\bapprov(?:e|al|ed|ing)\b/i.test(input.written))) {
    return say('Persetujuan dilakukan dengan tombol Setujui draf pada rencana yang valid. Setelah itu StokSiap membuat pesanan pembelian, pesan untuk pemasok, dan CSV. Kamu yang mengirim pesannya, dan StokSiap tidak memproses pembayaran.',
      'You approve a valid plan with the Approve draft button. After that StokSiap creates a purchase order, a supplier message, and the CSV. You send the message yourself, and StokSiap does not process payments.');
  }
  if (/\b(?:ekspor|impor|import|export|csv|excel)\b/i.test(message) && /\b(?:data stok|stokku|stok dapur|stok|pindah|perangkat)\b/i.test(message)) {
    const migration = input.accountAvailable ? say('Gunakan Akun Google untuk menyinkronkan stok antarperangkat.', 'Use a Google account to sync stock between devices.')
      : say('Untuk memakai stok yang sama di perangkat baru, buka panel stok dapur dan isi kembali angkanya.', 'To use the same stock on a new device, open the kitchen stock panel there and enter the amounts again.');
    return `${say('Unduh CSV tersedia untuk draf belanja.', 'Download CSV is available for the shopping draft.')} ${migration}`;
  }
  const asked = isEnglish() && goalEnglishQuestion.test(input.written);
  const entries = goalProductGuide.filter(({ match, english }) => match.test(message) || (asked && english.test(input.written))).slice(0, 3);
  if (!entries.length) return '';
  if (entries[0].alone) return say(...entries[0].text);
  return entries.map(({ key, text }) => key === 'akun' && input.accountAvailable === false
    ? `${say(...text)} ${say('Login lintas perangkat saat ini belum aktif.', 'Signing in across devices is not turned on right now.')}` : say(...text)).join('\n\n');
}

const goalTotalPortions = (cart) => Object.values(cart).reduce((sum, count) => sum + count, 0);
const goalKindName = (category) => say(category.toLowerCase(), { 'Nasi kotak': 'rice boxes', Lauk: 'main dishes', Kudapan: 'snacks', Minuman: 'drinks' }[category]);
const goalKindTotal = (cart, category) => menus.reduce((sum, menu) => sum + (menu.category === category ? cart[menu.id] || 0 : 0), 0);

// Jumlah yang dibeli untuk setiap bahan. Satu bahan bisa datang dari beberapa kemasan.
function goalBoughtAmounts(option) {
  const amounts = {};
  for (const { ingredient, amount } of option.lines) amounts[ingredient] = (amounts[ingredient] || 0) + amount;
  return amounts;
}

// Ringkasan ditulis dari data, jadi angkanya aman diteruskan ke orang lain.
function goalPlanSummary(state) {
  const data = goalDiscussionData(state);
  const { rows, needs, best } = data;
  const total = goalTotalPortions(state.cart);
  if (!total) return say('Pesanan masih kosong. Tulis menu dan jumlah porsinya, misalnya “40 nasi ayam kuning”.', 'The order is still empty. Write the dish and the number of portions, for example “40 turmeric chicken rice”.');
  const order = listText(menus.filter(({ id }) => state.cart[id]).map((menu) => say(`${menu.name} ${number.format(state.cart[menu.id])}`, `${number.format(state.cart[menu.id])} ${menu.en}`)));
  const unknown = rows.filter(({ available }) => available === null).map((item) => itemInText(item));
  const missing = [...(state.budget === null ? [say('anggaran', 'budget')] : []), ...(state.deadline === null ? [say('batas tiba', 'arrival deadline')] : [])];
  let shopping;
  if (best) {
    const items = listText(Object.entries(goalBoughtAmounts(best)).map(([id, amount]) => say(`${sizeText(amount, pantry[id])} ${itemInText(pantry[id])}`, amountOf(amount, pantry[id]))));
    shopping = say(`Belanjanya ${items} dari ${goalVendorNames(best)}, total ${rupiah.format(best.total)} termasuk ongkir, tiba ${goalArrival(best)}, dan sisa anggaran ${rupiah.format(state.budget - best.total)}.`,
      `The shopping list is ${items} from ${goalVendorNames(best)} for ${rupiah.format(best.total)} including delivery, arriving at ${goalArrival(best)} and leaving ${rupiah.format(state.budget - best.total)} of the budget.`);
    if (unknown.length) shopping += say(` Angka belanja ini estimasi karena stok ${listText(unknown)} belum dicek.`, ` These shopping figures are an estimate because the stock of ${listText(unknown)} has not been checked.`);
  } else if (unknown.length && !state.estimateStock) shopping = say(`Belanjanya belum bisa dihitung karena stok ${listText(unknown)} belum dicek.`, `The shopping cannot be worked out yet because the stock of ${listText(unknown)} has not been checked.`);
  else if (!needs.length) shopping = say('Stok dapur sudah cukup, jadi tidak ada yang perlu dibeli.', 'The kitchen stock covers it, so there is nothing to buy.');
  else if (missing.length) shopping = say(`Belanjanya belum bisa dibandingkan karena ${listText(missing)} belum diisi.`, `Suppliers cannot be compared yet because the ${listText(missing)} ${missing.length > 1 ? 'are' : 'is'} not set.`);
  else shopping = goalDescribeDiscussion(state, { topic: 'plan' }, data);
  return `${say(`Pesanan ${number.format(total)} porsi: ${order}.`, `The order is ${countOf(total, 'portion')}: ${order}.`)} ${shopping}`;
}

function goalSummaryAnswer(text, state) {
  const asked = isEnglish() ? /\b(?:summari[sz]e|summary|recap|sum (?:it |this |that |everything |(?:the |my )?(?:plan|order) )?up|(?:some|any)thing (?:useful|important|interesting|(?:else )?(?:i|we) should know)|key (?:facts|points|numbers))\b/i
    : /\b(?:ringkas(?:kan|an|in)?|rangkum(?:kan|an|in)?|rekap|kesimpulan|(?:hal|poin|info|informasi|fakta)(?: yang| apa| apa saja yang)? (?:berguna|penting|menarik|perlu (?:aku|saya|kami|kita) (?:tahu|ketahui)))(?:nya)?\b/i;
  return asked.test(text) && !/\b(?:opsi|pilihan|pemasok|supplier|resep|chat|obrolan|percakapan|menu katalog|options?|suppliers?|recipes?|conversation)(?:nya|s)?\b/i.test(text) ? goalPlanSummary(state) : '';
}

// "Terus aku harus ngapain?" dijawab dari bagian rencana yang belum selesai.
function goalNextStepAnswer(text, state) {
  const asked = isEnglish() ? /\bwhat\b[^.?!]*\b(?:should|do|can|must|shall)\b (?:i|we)\b[^.?!]*\bdo\b(?: (?:now|next|first|then|here|today))*\s*[?.!]*$|\bwhat(?:['’]s| is| comes)? next\b|\bwhat now\b|\bnext steps?\b/i
    : /\b(?:apa|gimana|bagaimana)(?: yang)?(?: (?:harus|sebaiknya|perlu|mesti|bisa))+(?: (?:aku|saya|kami|kita))?(?: segera)? (?:ku|di|aku |saya |kami |kita )?(?:lakukan|lakuin|kerjakan)\b|\b(?:harus|mesti|enaknya) (?:ngapain|gimana|bagaimana)\b|\b(?:langkah|tahap)(?:nya)? (?:selanjutnya|berikutnya)\b|\b(?:selanjutnya|berikutnya|habis ini|setelah ini|sekarang|terus|lalu)\s+(?:(?:aku|saya|kami|kita)\s+)?(?:ngapain|apa(?: lagi)?)\s*[?.!]*$/i;
  return asked.test(text) ? goalNextStep(state) : '';
}

// Alasan belum ada draf: anggaran kurang, semua terlambat, pemasok habis, atau barangnya tidak cukup. Tiap alasan disertai perintah yang mengatasinya.
function goalBlockedReason(state, plan) {
  const near = plan.cheapestOnTime;
  if (near) return say(`Belum ada draf yang memenuhi anggaran dan tenggat. Opsi tepat waktu termurah ${rupiah.format(near.total)}, dari ${goalVendorNames(near)}, tiba ${goalArrival(near)}. Anggaran saat ini ${rupiah.format(state.budget)}. Kamu bisa menulis “Anggaran Rp${number.format(near.total)}”, mengundurkan batas tiba, atau mengurangi porsi.`,
    `No draft meets the budget and deadline yet. The cheapest option that arrives on time is ${goalVendorNames(near)} for ${rupiah.format(near.total)}, arriving at ${goalArrival(near)}. The current budget is ${rupiah.format(state.budget)}. You can write “Budget Rp${number.format(near.total)}”, move the arrival deadline, or reduce the portions.`);
  const out = purchaseSuppliers.filter(({ id }) => state.unavailable.includes(id)).map(({ name }) => name);
  if (out.length === purchaseSuppliers.length) return say(`Semua pemasok sedang ditandai habis. Kalau stoknya kembali, tulis misalnya “${out[1]} tersedia lagi”.`, `Every supplier is marked as sold out. If one has stock again, write, for example, “${out[1]} is back in stock”.`);
  const later = plan.affordableLater ?? plan.earliest;
  const gone = out.length ? say(`, dan ${listText(out)} sedang ditandai habis`, `, and ${listText(out)} ${out.length > 1 ? 'are' : 'is'} marked as sold out`) : '';
  if (later) {
    const over = later.total - state.budget;
    return say(`Belum ada pemasok yang bisa mengirim semua bahan sebelum ${clockTime(state.deadline)}${gone}. Yang paling awal${over > 0 || later === plan.earliest ? '' : ' dan masuk anggaran'} ${goalVendorNames(later)}, tiba ${goalArrival(later)}, total ${rupiah.format(later.total)}. Tulis “Batas tiba ${goalArrival(later).replace(' WIB', '')}”${over > 0 ? ` lalu “Anggaran Rp${number.format(later.total)}”` : ''} untuk memakainya.`,
      `No supplier can deliver everything before ${clockTime(state.deadline)}${gone}. The earliest${over > 0 || later === plan.earliest ? '' : ' within the budget'} is ${goalVendorNames(later)}, arriving at ${goalArrival(later)}, for ${rupiah.format(later.total)}. Write “Arrive by ${goalArrival(later).replace(' WIB', '')}”${over > 0 ? ` and then “Budget Rp${number.format(later.total)}”` : ''} to use it.`);
  }
  const short = goalReplanned(state, { budget: 100000000, deadline: '23:59' }).plan.missing.map(({ ingredient, shortfall }) => ({ ingredient, amount: shortfall }));
  return say(`Barang di pemasok belum cukup untuk pesanan sebesar ini. Yang masih kurang ${goalAmountList(short)}${gone}. Kurangi porsinya${out.length ? ` atau, kalau stoknya kembali, tulis “${out[0]} tersedia lagi”` : ''}.`,
    `The suppliers do not have enough for an order this large. Still missing: ${goalAmountList(short)}${gone}. Reduce the portions${out.length ? ` or, if it has stock again, write “${out[0]} is back in stock”` : ''}.`);
}

function goalNextStep(state) {
  const { rows, needs, plan, best } = goalDiscussionData(state);
  if (!rows.length) return say('Pilih menu dan porsinya dulu di Katalog, atau tulis di sini, misalnya “40 nasi ayam kuning”.', 'First choose the dishes and portions in the Catalog, or write them here, for example “40 turmeric chicken rice”.');
  const unknown = rows.filter(({ available }) => available === null);
  if (unknown.length) return say(`Cek stok ${listText(unknown.map((item) => itemInText(item)))} di dapur, lalu tulis jumlahnya di sini, misalnya “stok ${itemInText(unknown[0])} ${stockExample(unknown[0]).split(' atau ')[0]}”. Setelah itu belanjanya bisa dihitung dengan pasti.`,
    `Check the stock of ${listText(unknown.map((item) => itemInText(item)))} in the kitchen, then write the amount here, for example “${itemInText(unknown[0])} stock ${stockExample(unknown[0]).split(' or ')[0]}”. After that the shopping can be worked out exactly.`);
  if (!needs.length) return say('Stokmu sudah cukup untuk pesanan ini, jadi tidak ada yang perlu dibeli.', 'Your stock already covers this order, so there is nothing to buy.');
  if (state.budget === null || state.deadline === null) {
    const limits = state.deadline !== null ? say('anggaran maksimal dulu, misalnya “anggaran Rp50.000”', 'the maximum budget first, for example “budget Rp50,000”') : state.budget !== null ? say('batas tiba dulu, misalnya “tiba 07.00”', 'the arrival deadline first, for example “arrive by 7:00 a.m.”')
      : say('anggaran maksimal dan batas tiba dulu, misalnya “anggaran Rp50.000, tiba 07.00”', 'the maximum budget and the arrival deadline first, for example “budget Rp50,000, arrive by 7:00 a.m.”');
    return say(`Tulis ${limits}. Setelah itu pemasoknya bisa dibandingkan.`, `Write ${limits}. After that the suppliers can be compared.`);
  }
  if (!best) return goalBlockedReason(state, plan);
  const early = goalClockValues(clockTime(state.deadline))[0] - goalMinutes(best);
  const [fastest] = [...plan.withinBudget].sort((one, other) => goalMinutes(one) - goalMinutes(other) || one.total - other.total);
  const speed = goalMinutes(fastest) < goalMinutes(best) ? say(` Yang tiba lebih awal adalah ${goalVendorNames(fastest)}, ${goalArrival(fastest)}, seharga ${rupiah.format(fastest.total)}. Tulis “Utamakan yang tiba paling awal” untuk memakainya.`,
    ` ${goalVendorNames(fastest)} arrives earlier, at ${goalArrival(fastest)}, for ${rupiah.format(fastest.total)}. Write “Prioritize the earliest arrival” to use it.`)
    : plan.withinBudget.length > 1 ? say(' Tidak ada opsi dalam anggaran yang tiba lebih awal.', ' No option within the budget arrives earlier.') : '';
  return say(`Drafmu sudah siap: ${goalVendorNames(best)}, ${rupiah.format(best.total)}, tiba ${goalArrival(best)}${early ? `, ${goalSpan(early)} sebelum batas` : ''}.${speed} Periksa rinciannya, klik Setujui draf, lalu Unduh CSV. Belanjanya tetap kamu lakukan sendiri, karena StokSiap tidak memesan ke pemasok.`,
    `Your draft is ready: ${goalVendorNames(best)}, ${rupiah.format(best.total)}, arriving at ${goalArrival(best)}${early ? `, ${goalSpan(early)} before the deadline` : ''}.${speed} Check the details, click Approve draft, then Download CSV. You still do the shopping yourself, because StokSiap does not order from suppliers.`);
}

// Pertanyaan tentang draf dikenali dari jawabannya pada pesanan contoh ini, lalu diarahkan ke langkah yang masih kurang.
const goalSampleState = { cart: { 'ayam-kuning': 40, risoles: 20 }, stock: Object.fromEntries(goalStockIds.map((id) => [id, 900])), budget: 100000000, deadline: '07:00', priority: 'cost', unavailable: [], chosenOption: null, estimateStock: false };

function goalWaitingAnswer(text, state, { rows, needs, plan, best }) {
  if (best || !(goalPlainData[say('id', 'en')].test(text) || goalPlannerAnswer(text, '', goalSampleState) || [goalEnoughAnswer, goalUsageAnswer, goalArrivalAnswer].some((answer) => answer(text, goalSampleState)))) return '';
  const next = goalNextStep(state);
  if (!rows.length) return say(`Itu baru bisa dihitung setelah ada pesanan. ${next}`, `That can only be worked out once there is an order. ${next}`);
  return plan?.cheapestOnTime || (!needs.length && !goalUnchecked(rows).length) ? next : say(`Itu baru bisa dihitung setelah ada draf belanja. ${next}`, `That can only be worked out once there is a shopping draft. ${next}`);
}

// Pilihan untuk tamu vegetarian dibaca dari resep.
function goalMeatlessAnswer(text, state) {
  const vegan = /\b(?:vegan|nabati|plant[- ]based)\b/i.test(text);
  if (!vegan && !(isEnglish() ? /\b(?:vegetarians?|veggies? only|meat[- ]?(?:free|less)|(?:no|without|not eat|don['’]?t eat|avoid) meat)\b/i : /\b(?:vegetarian|vege|(?:tanpa|bebas) daging|(?:tidak|nggak|gak|ga|enggak) (?:makan|pakai|pake) daging)\b/i).test(text)) return '';
  const uses = (menu, ids) => ids.some((id) => Object.hasOwn(menu.recipe, id));
  const animal = vegan ? ['beef', 'chicken', 'egg'] : ['beef', 'chicken'];
  const free = menus.filter((menu) => menu.category !== 'Minuman' && !uses(menu, animal));
  const eggs = free.filter((menu) => uses(menu, ['egg']));
  const active = menus.filter((menu) => state.cart[menu.id] && uses(menu, animal));
  const swap = active.at(-1) && (free.find(({ category }) => category === active.at(-1).category) ?? free[0]);
  const kinds = vegan ? say('daging, ayam, atau telur', 'meat, chicken, or eggs') : say('daging atau ayam', 'meat or chicken');
  const order = active.length ? say(` Di pesanan ini, ${listText(active.map((menu) => `${menu.name} ${number.format(state.cart[menu.id])} porsi`))} memakai ${kinds}. Untuk menggantinya, tulis misalnya “Ganti ${active.at(-1).name} dengan ${swap.name}”.`,
    ` In this order, ${listText(active.map((menu) => `${countOf(state.cart[menu.id], 'portion')} of ${menu.en}`))} contain ${kinds}. To swap one, write for example “Replace ${active.at(-1).en} with ${swap.en}”.`)
    : goalTotalPortions(state.cart) ? say(` Pesanan ini tidak memakai ${kinds}.`, ` This order has no ${kinds}.`) : '';
  return `${say(`Menurut resep katalog, menu tanpa ${kinds}: ${listText(free.map(menuName))}.`, `Based on the catalog recipes, these dishes have no ${kinds}: ${listText(free.map(menuName))}.`)}${eggs.length ? say(` ${listText(eggs.map(menuName))} memakai telur.`, ` ${listText(eggs.map(menuName))} use eggs.`) : ''}${order} ${
    say('Bumbu seperti kaldu tidak tercatat di resep, jadi pastikan lagi di dapur.', 'Seasonings such as stock are not in the recipes, so please double-check in the kitchen.')}`;
}

// "Kenapa totalnya naik?" dibandingkan dengan rencana sebelum perubahan terakhir di chat.
function goalCostChangeAnswer({ message, written, history }, state) {
  const asked = isEnglish() ? /\b(?:why|how come|what (?:made|makes|caused|causes))\b[^.?!]*\b(?:total|costs?|price|bill|shopping|it)\b[^.?!]*\b(?:(?:go|goes|went|gone|going) (?:up|down)|r[io]se|risen|rising|dropp?(?:ed)?|fell|fall(?:en)?|(?:in|de)creas(?:e|ed|ing)|changed?|higher|lower|(?:so much )?(?:more|less)(?: expensive)?|cheaper)\b/i.test(written)
    : /\b(?:kenapa|mengapa|kok|apa yang (?:bikin|buat|membuat|menyebabkan))\b[^.?!]*\b(?:total|biaya|harga|belanja|ongkos)(?:nya)?\b[^.?!]*\b(?:naik|turun|berubah|bertambah|berkurang|membengkak|(?:lebih|makin|tambah|jadi) (?:mahal|murah|besar|kecil|tinggi|rendah|banyak))\b/i.test(message)
      || (/\b(?:kenapa|mengapa|kok)\b[^.?!]*\b(?:(?:jadi|makin|tambah) (?:lebih |makin |tambah )?|lebih )(?:mahal|murah)\b/i.test(message) && !Object.values(goalMentions(message)).some((found) => Array.isArray(found) && found.length));
  // "Apa yang berubah dari tadi?" menanyakan perubahan terakhir tanpa menyebut biayanya.
  const changes = isEnglish() ? /^(?:(?:so|and|ok|okay|wait)[, ]+)*what(?:['’]s| has| is| was| did| just)* (?:changed?|different)(?: (?:now|since|in|from|so far|with|the|last|time|order|plan|draft|this|then|before|just))*[ ?!.]*$/i.test(written)
    : /^(?:(?:terus|jadi|nah|oke|eh)[, ]+)*(?:apa(?: (?:saja|aja))?(?: yang)? (?:sudah |tadi |barusan )?(?:berubah|perubahan(?:nya)?|diubah)|perubahan(?:nya)? apa(?: (?:saja|aja))?)(?: (?:dari|tadi|barusan|sekarang|di|sejak|sebelumnya|pesanan(?:nya)?|rencana(?:nya)?|draf(?:nya)?|ini|awal|ya|sih))*[ ?!.]*$/i.test(message);
  if (!(asked || changes) || state.estimateStock || (asked && /\b(?:opsi|pilihan|options?|than|dari(?:pada)?)\b/i.test(isEnglish() ? written : message)) || purchaseSuppliers.some(({ name }) => written.toLowerCase().includes(name.toLowerCase()))) return '';
  // Saat anggaran terlampaui, yang dibandingkan adalah opsi termurah yang tiba tepat waktu.
  const cheapest = ({ best: chosen, plan }) => chosen ?? plan?.cheapestOnTime;
  const current = goalDiscussionData(state);
  const best = cheapest(current);
  if (!best && !changes) return '';
  const names = menus.flatMap((menu) => [menu.name, menu.en].map((name) => [name.toLowerCase(), menu.id]));
  let earlier = null;
  let reason = '';
  for (const { role, content } of history.toReversed()) {
    const line = content.toLowerCase();
    const changed = role === 'assistant' ? names.flatMap(([name, id]) => [...line.matchAll(new RegExp(`${name} (\\d[\\d.,]*) → (\\d[\\d.,]*)`, 'g'))].map(([, before, after]) => ({ id, before: Number(before.replace(/\D/g, '')), after: Number(after.replace(/\D/g, '')) }))) : [];
    if (changed.length) {
      if (changed.some(({ id, after }) => after !== (state.cart[id] || 0))) return '';
      earlier = { ...state, chosenOption: null, cart: Object.fromEntries(Object.entries({ ...state.cart, ...Object.fromEntries(changed.map(({ id, before }) => [id, before])) }).filter(([, count]) => count)) };
      reason = listText(changed.map(({ id, before, after }) => say(`${goalMenu(id).name} berubah dari ${number.format(before)} menjadi ${number.format(after)} porsi`, `${goalMenu(id).en} went from ${number.format(before)} to ${countOf(after, 'portion')}`)));
      break;
    }
    const gone = role === 'user' && purchaseSuppliers.find(({ id, name }) => state.unavailable.includes(id) && line.includes(name.toLowerCase()));
    if (gone) {
      earlier = { ...state, chosenOption: null, unavailable: state.unavailable.filter((id) => id !== gone.id) };
      reason = say(`${gone.name} ditandai habis`, `${gone.name} is marked as sold out`);
      break;
    }
  }
  if (changes && !earlier) return `${say('Tidak ada perubahan pesanan di percakapan terakhir.', 'There is no order change in the recent chat.')} ${goalPlanSummary(state)}`;
  if (!best) return say(`Yang terakhir berubah: ${reason}.`, `The latest change: ${reason}.`);
  const prior = earlier && cheapest(goalDiscussionData(earlier));
  const parts = say(`${rupiah.format(best.subtotal)} untuk bahan dan ${rupiah.format(best.delivery)} untuk ongkir`, `${rupiah.format(best.subtotal)} for ingredients and ${rupiah.format(best.delivery)} for delivery`);
  if (!prior && !current.best) return '';
  if (!prior) return say(`Total sekarang ${rupiah.format(best.total)}, terdiri dari ${parts}. Total sebelumnya tidak tercatat di chat ini, jadi selisihnya tidak bisa dihitung.`, `The total is now ${rupiah.format(best.total)}: ${parts}. The earlier total is not in this chat, so I cannot work out the difference.`);
  const difference = best.total - prior.total;
  const [now, before] = [goalBoughtAmounts(best), goalBoughtAmounts(prior)];
  const items = goalStockIds.filter((id) => (now[id] || 0) !== (before[id] || 0)).sort((one, other) => Math.abs((now[other] || 0) - (before[other] || 0)) - Math.abs((now[one] || 0) - (before[one] || 0))).map((id) => say(`${itemInText(pantry[id])} dari ${sizeText(before[id] || 0, pantry[id])} menjadi ${sizeText(now[id] || 0, pantry[id])}`, `${itemInText(pantry[id])} from ${sizeText(before[id] || 0, pantry[id])} to ${sizeText(now[id] || 0, pantry[id])}`));
  const vendors = goalVendorNames(best) === goalVendorNames(prior) ? '' : say(` Pemasoknya berpindah dari ${goalVendorNames(prior)} ke ${goalVendorNames(best)}.`, ` The supplier changed from ${goalVendorNames(prior)} to ${goalVendorNames(best)}.`);
  const subject = current.best ? say('Totalnya', 'The total') : say('Biaya termurah untuk tiba tepat waktu', 'The lowest cost for arriving on time');
  const change = difference ? say(`${subject} ${difference > 0 ? 'naik' : 'turun'} ${rupiah.format(Math.abs(difference))}, dari ${rupiah.format(prior.total)} menjadi ${rupiah.format(best.total)}, karena ${reason}.`, `${subject} went ${difference > 0 ? 'up' : 'down'} by ${rupiah.format(Math.abs(difference))}, from ${rupiah.format(prior.total)} to ${rupiah.format(best.total)}, because ${reason}.`)
    : say(`${subject} tetap ${rupiah.format(best.total)} meskipun ${reason}.`, `${subject} is still ${rupiah.format(best.total)} even though ${reason}.`);
  const over = current.best ? '' : say(` Ini melewati anggaran ${rupiah.format(state.budget)}.`, ` That is over the budget of ${rupiah.format(state.budget)}.`);
  const more = items.length > 4 ? items.splice(3).length : 0;
  if (more) items.push(say(`${more} bahan lain`, `${more} other ingredients`));
  return `${change}${over}${vendors}${items.length ? say(` Jumlah yang dibeli berubah: ${listText(items)}.`, ` The amounts to buy changed: ${listText(items)}.`) : ''}`;
}

// "Telurnya tinggal sedikit" belum bisa dihitung, jadi jumlah pastinya ditanyakan.
function goalLowStock({ written }, state) {
  const low = isEnglish() ? /\b(?:running|run|runs|ran|getting|is|are|we['’]re) (?:low|short)\b|\blow on\b|\b(?:almost|nearly) (?:out(?: of)?|gone|empty|finished)\b|\b(?:not (?:much|many)|(?:very )?(?:few|little)|only a (?:bit|few|little))\b[^.?!]*\bleft\b/i
    : /\b(?:tinggal|sisa(?:nya)?|tersisa|cuma|hanya) (?:ada )?(?:sedikit|dikit|beberapa)\b|\bmenipis\b|\b(?:hampir|mau|nyaris|mulai) habis\b/i;
  if (!low.test(written) || /[?]|\d|\b(?:kalau|jika|kalo|if)\b/i.test(written)) return null;
  const { ingredients, dishes } = goalMentions(written);
  const [id] = goalUnique(ingredients);
  if (dishes.length || !id || goalUnique(ingredients).length > 1) return null;
  const item = pantry[id];
  if (state.stock[id] === null) return { state: { ...goalAskStock(state, id), pendingQuestion: '' }, question: '' };
  const row = planIngredients(state.cart, state.stock).find((need) => need.id === id);
  const example = stockExample(item).split(say(' atau ', ' or '))[0];
  return { state: goalAskStock(state, id), question: `${say(`Stok ${itemInText(item)} masih tercatat ${sizeText(state.stock[id], item)}.`, `The recorded stock of ${itemInText(item)} is still ${sizeText(state.stock[id], item)}.`)} ${
    row ? say(`Pesanan ini perlu ${sizeText(row.required, item)}.`, `This order needs ${sizeText(row.required, item)}.`) : say('Pesanan ini tidak memakainya.', 'This order does not use any.')} ${
    say(`Berapa yang sebenarnya tersisa? Balas dengan jumlahnya, misalnya “${example}”.`, `How much is actually left? Reply with the amount, for example “${example}”.`)}` };
}

// Menu dan bahan yang disebut dalam kalimat, beserta posisinya. Nama menu dibaca lebih dulu supaya "ayam kecap" bukan dianggap bahan.
function goalMentions(text) {
  const english = isEnglish();
  const names = english ? Object.entries(englishDishes).map(([name, words]) => ['dishes', goalDishNames[name], words])
    : Object.keys(goalDishNames).sort((one, other) => other.length - one.length).map((name) => ['dishes', goalDishNames[name], name.startsWith('risoles') ? `(?<!kulit )${name}` : name]);
  names.push(...(english ? Object.entries(englishIngredients).map(([name, words]) => ['ingredients', goalStockIds.find((id) => pantry[id].name.toLowerCase() === name), words])
    : goalStockIds.map((id) => ['ingredients', id, pantry[id].name.toLowerCase()])));
  const found = { dishes: [], ingredients: [] };
  found.rest = names.reduce((rest, [kind, id, words]) => rest.replace(new RegExp(`\\b(?:${words})(?:nya|ku|mu)?\\b`, 'g'), (part, ...details) => {
    const start = details.find((value) => typeof value === 'number');
    found[kind].push({ id, start, end: start + part.length });
    return ' '.repeat(part.length);
  }), text.toLowerCase().replace(/[\u2010-\u2013]/g, '-'));
  return found;
}

const goalUnique = (items) => [...new Set(items.map(({ id }) => id))];
const goalEither = (items) => new Intl.ListFormat(say('id', 'en'), { type: 'disjunction' }).format(items);

const goalCapacityQuestion = (text) => (isEnglish() ? /\bhow many\b[^.?!]*\b(?:(?:can|could)\b[^.?!]*\b(?:make|cook|prepare|serve|do|get|produce|cover|add|afford|order)|(?:stock|budget)\b[^.?!]*\b(?:cover|last|allow|make)|(?:do|does)\b[^.?!]*\b(?:cover|make))\b/i
  : /\bberapa\b[^.?!]*\b(?:bisa|dapat|cukup|muat|dibuat|dimasak)\b|\b(?:bisa|dapat|cukup|muat|maksimal)\b[^.?!]*\bberapa\b/i).test(text);
const goalMoneyTopic = /\b(?:anggaran|budget|uang|dana|modal|biaya|rp ?\d[\d.,]*|ribu|afford|money|cost|buy)(?:nya|ku|mu)?\b/i;

// "Berapa risoles lagi yang masuk anggaran?" dicari dengan mencoba porsi terbanyak yang masih punya draf sesuai batas.
function goalBudgetCapacity(text, state) {
  if (!goalCapacityQuestion(text) || !goalMoneyTopic.test(text) || /\b(?:harga|ongkir|price|delivery)/i.test(text)) return '';
  const { dishes, rest } = goalMentions(text);
  if (!dishes.length && !/\b(?:porsi|portions?|servings?)\b/.test(rest)) return '';
  const amounts = [...new Set(goalMoneyValues(text))];
  const limits = { ...state, budget: amounts.length === 1 ? amounts[0] : state.budget, chosenOption: null };
  if (amounts.length > 1 || limits.estimateStock) return '';
  if (limits.budget === null || limits.deadline === null) return say('Isi anggaran dan batas tiba dulu, lalu aku bisa menghitung batas porsinya.', 'Set the budget and arrival deadline first, then I can work out how many portions fit.');
  if (!dishes.length) return say('Sebutkan satu menu supaya batas porsinya bisa dihitung, misalnya “Berapa porsi risoles yang bisa ditambah dengan anggaran ini?”', 'Name one dish so I can work out how many portions fit, for example “How many rolls can I add within this budget?”');
  const menu = goalMenu(dishes[0].id);
  const current = state.cart[menu.id] || 0;
  const planned = (count) => goalDiscussionData({ ...limits, cart: { ...state.cart, [menu.id]: current + count } });
  const fits = (count) => { const { ready, needs, best } = planned(count); return ready && (!needs.length || Boolean(best)); };
  const unknown = planned(1).rows.filter(({ available }) => available === null);
  const within = say(`anggaran ${rupiah.format(limits.budget)} dan batas tiba ${clockTime(limits.deadline)}`, `a budget of ${rupiah.format(limits.budget)} and a ${clockTime(limits.deadline)} deadline`);
  if (unknown.length) return say(`Batas porsi ${menu.name} belum bisa dihitung karena stok ${listText(unknown.map((item) => itemInText(item)))} belum dicek.`, `I cannot work out the limit for ${menu.en} yet because the stock of ${listText(unknown.map((item) => itemInText(item)))} has not been checked.`);
  let [most, limit] = [0, 1000];
  while (most < limit) {
    const middle = Math.ceil((most + limit) / 2);
    if (fits(middle)) most = middle; else limit = middle - 1;
  }
  if (!most) return say(`Dengan ${within}, belum ada ruang untuk menambah ${menu.name}. Ini baru hitungan, pesananmu belum berubah.`, `With ${within}, there is no room to add ${menu.en}. This is only a calculation. Your order has not changed.`);
  const { best } = planned(most);
  const cost = best ? say(` Totalnya menjadi ${rupiah.format(best.total)} dari ${goalVendorNames(best)}.`, ` The total would be ${rupiah.format(best.total)} from ${goalVendorNames(best)}.`) : say(' Stokmu cukup, jadi tidak perlu belanja.', ' Your stock covers it, so there is nothing to buy.');
  return say(`Dengan ${within}, kamu bisa menambah paling banyak ${number.format(most)} porsi ${menu.name}.${cost} Ini baru hitungan, pesananmu belum berubah. Kirim “Tambah ${most} ${menu.name}” untuk menerapkannya.`,
    `With ${within}, you can add up to ${countOf(most, 'portion')} of ${menu.en}.${cost} This is only a calculation. Your order has not changed. Send “Add ${most} ${menu.en}” to apply it.`);
}

const goalMeasure = (amount, item) => `${number.format(amount)} ${amount === 1 ? unitName(item.base).replace(/s$/, '') : unitName(item.base)}`;

// Jumlah tamu, misalnya "100 tamu" atau "tamunya cuma 60". Pernyataan tanpa hal lain, seperti "Tamunya jadi 100 orang", juga dijawab.
const goalGuestRules = {
  id: { count: /\b\d[\d.]* (?:orang|tamu|undangan)\b|\b(?:tamu|undangan|orang|yang datang)(?:nya)?\b[^\d.?!]{0,24}\b\d/i, news: /^(?:(?:eh|oh|ternyata|sekarang|jadi|terus|tapi|btw|jumlah)[, ]+)*(?:tamu|undangan|yang datang)(?:nya)?\b[^\d.?!,;]{0,24}\b\d[\d.]*(?: (?:orang|tamu|nih|ya|deh))*[.! ]*$/i },
  en: { count: /\b\d[\d,]* (?:people|persons?|guests?|attendees)\b|\b(?:people|guests?|attendees|headcount)\b[^\d.?!]{0,24}\b\d/i, news: /^(?:(?:so|now|actually|oh|wait|hey|it turns out|turns out|but)[, ]+)*(?:(?:we|there|i|they)(?:['’](?:re|ll|ve)| are| is| will| now| only| have| just)*(?: (?:be|have|got|get|expect(?:ing)?|having|getting))?|only|(?:the |our )?(?:guest count|guest list|headcount|number of guests)(?: (?:is|will be|went|changed|now|to))+)(?: (?:now|only|just|about|around|exactly))* \d[\d,]*(?: (?:people|guests?|attendees|persons?))?(?: (?:now|(?:are |will be )?coming|will come|came|in total|instead|(?:are |will )?show(?:ing)? up|showed up))*[.! ]*$/i }
};

// "Semua bahan cukup untuk 90 porsi?" dan "Kalau tamunya jadi 100?" dijawab dari pesanan aktif dan stok yang tercatat.
function goalEnoughAnswer(text, state) {
  if (goalGuestShift(text)) return '';
  const { dishes, ingredients, rest } = goalMentions(text);
  const [menuId, otherDish] = goalUnique(dishes);
  const named = goalUnique(ingredients);
  const total = goalTotalPortions(state.cart);
  // "1.000 porsi" dan "1,000 portions" adalah seribu. Angka desimal tidak dipakai di sini.
  const numbers = (rest.match(/\d+(?:[.,]\d+)*/g) ?? []).map((digits) => Number((isEnglish() ? /^\d{1,3}(?:,\d{3})+$/ : /^\d{1,3}(?:\.\d{3})+$/).test(digits) ? digits.replace(/\D/g, '') : /\D/.test(digits) ? NaN : digits));
  if (!total || otherDish || (menuId && named.length) || numbers.length > 1 || numbers.some((value) => !value) || goalMoneyTopic.test(text)
    || /\b(?:berapa|how (?:many|much)|kenapa|mengapa|why|(?:di)?(?:gandakan|dobel(?:in)?|ganti|tukar|kurangi|hapus|batalkan|ubah|naikkan|turunkan)|doubl(?:e|ing)|tripl(?:e|ing)|halv(?:e|ing)|replace|swap|change|remove|cancel|reduce|increase|set|(?:ber|me)?tambah(?:an|in)?|nambah(?:in)?|add(?:ing|itional)?|extra|another|lagi(?! (?:nggak|gak|ga|enggak|tidak|ya)\b)|more|less|fewer|berkurang|batal|waktu(?:nya)?|jam|kapan|when|time|tiba|arriv\w*|deliver\w*|batas|tenggat|deadline|draf|draft|opsi|options?|per (?:orang|tamu|person|guest)|masing-masing|each|everyone|dua porsi|two portions|(?:pemasok|opsi|pilihan|suppliers?|choices?)(?:nya)?|cukup (?:jelas|mahal|murah|besar|lama|cepat|bagus|baik|segar)|(?:clear|good|safe|fast|cheap|early|soon|fresh|long) enough)\b/i.test(text)
    || purchaseSuppliers.some(({ name }) => text.toLowerCase().includes(name.toLowerCase()))) return '';
  const [count = 0] = numbers;
  const rules = goalGuestRules[say('id', 'en')];
  const guests = Boolean(count && rules.count.test(rest));
  const supposing = /\b(?:kalau|kalo|jika|andai(?:kan)?|seandainya|if)\b/i.test(text) || rules.news.test(text);
  const enough = isEnglish() ? /\b(?:enough|sufficient)\b/i.test(text) && /[?]|^(?:(?:so|and|ok|okay|but|hi|hello)[, ]+)*(?:is|are|do|does|will|have|has)\b|(?:\bnot|n['’]t)\b[^.?!]*\benough\b/i.test(text)
    : /\b(?:cukup|mencukupi|memadai)(?:kah)?\b/i.test(text) && /[?]|\bapa(?:kah)?\b|\bcukupkah\b|\bcukup (?:atau )?(?:nggak|gak|ga|enggak|tidak)\b|\b(?:nggak|gak|ga|enggak|tidak|belum|kurang) cukup\b/i.test(text);
  if (supposing ? !guests || menuId || named.length : !enough) return '';
  const about = /\b(?:bahan(?:nya)?|stok(?:nya|ku)?|persediaan|semua(?:nya)?|ingredients?|stock|supplies|everything)\b/.test(rest);
  if (!menuId && !named.length && !guests && !(count ? /\d (?:porsi|kotak|portions?|servings?|boxes)\b/.test(rest) : about)) return '';

  const lacking = (rows) => listText(rows.filter(({ shortage }) => shortage).map((item) => say(`${sizeText(item.shortage, item)} ${itemInText(item)}`, amountOf(item.shortage, item))));
  const unchecked = (rows) => listText(rows.filter(({ available }) => available === null).map((item) => itemInText(item)));
  const { best } = state.estimateStock ? {} : goalDiscussionData(state);
  const covered = best ? say(` Belanja di draf dari ${goalVendorNames(best)} sudah menutupnya.`, ` The shopping in the draft from ${goalVendorNames(best)} covers that.`) : '';
  const waiting = (rows) => unchecked(rows) && say(` Stok ${unchecked(rows)} belum dicek, jadi belum bisa dipastikan.`, ` The stock of ${unchecked(rows)} has not been checked, so I cannot be sure yet.`);

  if (menuId) {
    const menu = goalMenu(menuId);
    const portions = count || state.cart[menuId];
    if (!portions) return '';
    const label = say(`${number.format(portions)} porsi ${menu.name}`, `${countOf(portions, 'portion')} of ${menu.en}`);
    const alone = planIngredients({ [menuId]: portions }, state.stock);
    const short = lacking(alone);
    const together = lacking(planIngredients({ ...state.cart, [menuId]: portions }, state.stock).filter(({ id }) => Object.hasOwn(menu.recipe, id)));
    const own = short ? say(`Stok dapur belum cukup untuk ${label}, kurang ${short}.`, `The kitchen stock is not enough for ${label}. You are short of ${short}.`)
      : unchecked(alone) ? '' : say(`Stok dapur cukup untuk ${label}${together ? ' kalau dihitung sendiri' : ''}.`, `The kitchen stock is enough for ${label}${together ? ' on their own' : ''}.`);
    const whole = together && together !== short ? say(` Bersama menu lain di pesanan ini, kurang ${together}.`, ` Together with the rest of the order, you are short of ${together}.`) : '';
    const next = portions === state.cart[menuId] ? together && covered
      : say(` Ini baru hitungan, pesananmu belum berubah. Kirim “${state.cart[menuId] ? `Ubah ${menu.name} jadi ${portions}` : `Tambah ${portions} ${menu.name}`}” untuk menerapkannya.`, ` This is only a calculation. Your order has not changed. Send “${state.cart[menuId] ? `Set ${menu.en} to ${portions}` : `Add ${portions} ${menu.en}`}” to apply it.`);
    return `${own}${whole}${waiting(alone)}${next}`.trim();
  }

  const rows = planIngredients(state.cart, state.stock).filter(({ id }) => !named.length || named.includes(id));
  const absent = named.filter((id) => !rows.some((row) => row.id === id)).map((id) => itemInText(pantry[id]));
  const people = say(`${number.format(count)} orang`, countOf(count, 'person', 'people'));
  // Kudapan dan nasi kotak dihitung terpisah, supaya 90 porsi tidak dikira 90 kotak makan.
  const kinds = [...new Set(menus.filter(({ id }) => state.cart[id]).map(({ category }) => category))].map((category) => say(`${goalKindName(category)} ${goalKindTotal(state.cart, category)}`, `${goalKindTotal(state.cart, category)} ${goalKindName(category)}`));
  const served = `${countOf(total, 'portion')}${kinds.length > 1 ? ` (${kinds.join(', ')})` : ''}`;
  const size = !count || (count === total && !guests) ? '' : guests
    ? count > total ? say(`Pesanan sekarang ${total} porsi${kinds.length > 1 ? ` (${kinds.join(', ')})` : ''}, jadi untuk ${people} kurang ${number.format(count - total)} porsi kalau setiap orang mendapat satu. `, `The order is now ${served}, so it is ${countOf(count - total, 'portion')} short for ${people} if everyone gets one. `)
      : say(`Pesanan sekarang ${number.format(total)} porsi${kinds.length > 1 ? ` (${kinds.join(', ')})` : ''}, ${count === total ? 'pas' : 'cukup'} untuk ${people} kalau setiap orang mendapat satu${count < total ? `, dan lebih ${number.format(total - count)} porsi` : ''}. `, `The order is now ${served}, ${count === total ? 'exactly right' : 'enough'} for ${people} if everyone gets one${count < total ? `, with ${number.format(total - count)} left over` : ''}. `)
    : say(`Pesanan sekarang ${total} porsi, bukan ${number.format(count)}. `, `The order is ${countOf(total, 'portion')} now, not ${number.format(count)}. `);
  const example = menus.findLast(({ id }) => state.cart[id]);
  const change = !size || count === total || named.length ? '' : count > total
    ? say(` Untuk menambah porsi, sebutkan menunya, misalnya “Tambah ${Math.min(count - total, 100)} ${example.name}”.`, ` To add portions, name the dish, for example “Add ${Math.min(count - total, 100)} ${example.en}”.`)
    : say(` Untuk mengurangi porsi, sebutkan menunya, misalnya “Kurangi ${Math.min(total - count, state.cart[example.id])} ${example.name}”.`, ` To remove portions, name the dish, for example “Remove ${Math.min(total - count, state.cart[example.id])} ${example.en}”.`);
  if (supposing) return `${size}${change}`.replace(/\s{2,}/g, ' ').trim();
  const [item] = rows;
  const portions = size ? say(`${number.format(total)} porsi itu`, `those ${countOf(total, 'portion')}`) : say(`${number.format(total)} porsi ini`, `these ${countOf(total, 'portion')}`);
  const status = !rows.length ? '' : named.length === 1 && item.available !== null
    ? item.shortage ? say(`Belum cukup. Pesanan ini perlu ${sizeText(item.required, item)} ${itemInText(item)}, sedangkan stoknya ${sizeText(item.available, item)}, jadi masih kurang ${sizeText(item.shortage, item)}.`, `Not yet. This order needs ${amountOf(item.required, item)} and you have ${sizeText(item.available, item)}, so you are ${sizeText(item.shortage, item)} short.`)
      : say(`Cukup. Pesanan ini perlu ${sizeText(item.required, item)} ${itemInText(item)} dan stoknya ${sizeText(item.available, item)}.`, `Yes. This order needs ${amountOf(item.required, item)} and you have ${sizeText(item.available, item)}.`)
    : lacking(rows) ? say(`Stok dapur belum cukup untuk ${portions}, kurang ${lacking(rows)}.`, `The kitchen stock is not enough for ${portions}. You are short of ${lacking(rows)}.`)
      : unchecked(rows) ? '' : say(`Stok dapur cukup untuk ${portions}.`, `The kitchen stock is enough for ${portions}.`);
  const unused = absent.length ? say(`Pesanan ini tidak memakai ${goalEither(absent)}. `, `This order does not use any ${goalEither(absent)}. `) : '';
  return `${size}${unused}${status}${lacking(rows) && covered}${waiting(rows)}${change}`.replace(/ {2,}/g, ' ').trim();
}

// "Menu mana yang paling banyak pakai beras?" dibaca dari resep katalog dan porsi pesanan aktif.
function goalUsageAnswer(text, state) {
  const most = isEnglish() ? /\b(?:which|what) ingredients?\b[^.?!]*\b(?:used?|needs?|needed|using)\b[^.?!]*\bmost\b|\bmost (?:used|needed) ingredients?\b|\bingredients?\b[^.?!]*\b(?:used|needed) (?:the )?most\b/i
    : /\bbahan(?:nya)?\b[^.?!]*\bpaling banyak (?:di|ter)?(?:pakai|gunakan|butuhkan|perlukan)\b/i;
  if (most.test(text) && Object.values(goalMentions(text)).every((found) => typeof found === 'string' || !found.length)) {
    // Bahan yang dihitung per buah tidak dibandingkan dengan bahan yang ditimbang.
    const [first, ...next] = planIngredients(state.cart, state.stock).filter(({ factor }) => factor > 1).toSorted((one, other) => other.required - one.required);
    if (first) return say(`Yang paling banyak dipakai pesanan ini ${itemInText(first)}, ${sizeText(first.required, first)}.`, `This order uses ${itemInText(first)} the most, ${sizeText(first.required, first)}.`)
      + (next.length ? say(` Berikutnya ${listText(next.slice(0, 3).map((row) => amountOf(row.required, row)))}.`, ` Next ${next.length > 1 ? 'are' : 'is'} ${listText(next.slice(0, 3).map((row) => amountOf(row.required, row)))}.`) : '');
  }
  const asked = isEnglish() ? /\b(?:which|what|how many)\b[^.?!]*\b(?:dish(?:es)?|menus?|meals?|menu items?|recipes?)\b[^.?!]*\b(?:us(?:e|es|ed|ing)|needs?|requires?|contains?|includes?|ha(?:s|ve)|takes?|with|from)\b|\bwhat\b[^.?!]*\b(?:make|cook|prepare)\b[^.?!]*\b(?:with|from|using|out of)\b/i
    : /\b(?:menu|masakan|makanan|resep)(?:nya)?\b[^.?!]*\b(?:(?:me)?(?:makai|pakai|pake)|menggunakan|(?:mem)?butuh(?:kan)?|perlu|memerlukan|mengandung|berisi|ada|(?:meng)?habiskan|dari)\b|\b(?:masak|bikin|buat) apa\b[^.?!]*\b(?:dari|pakai|pake|dengan)\b/i;
  const { dishes, ingredients } = goalMentions(text);
  const [id, other] = goalUnique(ingredients);
  if (!asked.test(text) || dishes.length || !id || other || /\d|\b(?:berapa(?! (?:banyak )?(?:menu|masakan)\b)|how (?:much|many(?! (?:dishes|menus|meals)\b))|harga|price|cost|tanpa|bebas|without|free|(?:do|does)(?:n['’]t| not)|no|tidak|nggak|gak|ga|ganti|swap|replace|kalau|kalo|jika|if)\b/i.test(text)) return '';
  const item = pantry[id];
  const using = menus.filter(({ recipe }) => Object.hasOwn(recipe, id)).toSorted((one, next) => next.recipe[id] - one.recipe[id]);
  const rate = (menu) => goalMeasure(menu.recipe[id], item);
  const amount = (menu) => state.cart[menu.id] * menu.recipe[id];
  const [first, ...others] = using.filter((menu) => state.cart[menu.id]).toSorted((one, next) => amount(next) - amount(one));
  const size = (menu) => `${menuName(menu)} (${sizeText(amount(menu), item)})`;
  const portions = first && countOf(state.cart[first.id], 'portion');
  const order = !first ? goalTotalPortions(state.cart) ? say(`Pesanan ini tidak memakai ${itemInText(item)}.`, `This order does not use any ${itemInText(item)}.`) : ''
    : !others.length ? say(`Di pesanan ini hanya ${first.name} yang memakai ${itemInText(item)}: ${sizeText(amount(first), item)} untuk ${number.format(state.cart[first.id])} porsi.`, `In this order, only ${first.en} uses ${itemInText(item)}: ${sizeText(amount(first), item)} for ${portions}.`)
      : amount(first) === amount(others[0]) ? say(`Di pesanan ini, ${itemInText(item)} dipakai untuk ${listText([first, ...others].map(size))}.`, `In this order, ${itemInText(item)} goes into ${listText([first, ...others].map(size))}.`)
        : say(`Di pesanan ini, ${first.name} paling banyak memakai ${itemInText(item)}: ${sizeText(amount(first), item)} untuk ${number.format(state.cart[first.id])} porsi. Sisanya untuk ${listText(others.map(size))}.`,
          `In this order, ${first.en} uses the most ${itemInText(item)}: ${sizeText(amount(first), item)} for ${portions}. The rest goes into ${listText(others.map(size))}.`);
  const recipes = using.length === 1 ? say(`Di katalog, hanya menu itu yang memakainya, ${rate(using[0])} per porsi.`, `In the catalog, it is the only dish that uses it, at ${rate(using[0])} per portion.`)
    : say(`Takaran per porsi di katalog: ${listText(using.map((menu) => `${menu.name} ${rate(menu)}`))}.`, `Amount per portion in the catalog: ${listText(using.map((menu) => `${menu.en} ${rate(menu)}`))}.`);
  return `${order && `${order} `}${!first && using.length === 1 ? say(`Di katalog, hanya ${using[0].name} yang memakainya, ${rate(using[0])} per porsi.`, `In the catalog, only ${using[0].en} uses it, at ${rate(using[0])} per portion.`) : recipes}`;
}

// "Menu apa yang bisa kubuat tanpa belanja?" menanyakan menunya, bukan jumlah porsinya.
const goalCookable = {
  id: /\b(?:menu|masakan|makanan) (?:apa|mana)(?: (?:saja|aja|lagi))?\b[^.?!]*\b(?:bisa|dapat)\b[^.?!]*\b(?:ku|di)?(?:buat|masak|bikin)\b|\b(?:bisa|dapat) (?:masak|bikin|buat)(?:kan)? (?:menu |makanan )?apa\b|\bapa(?: (?:saja|aja))? yang (?:bisa|dapat) (?:aku |saya |kami |kita |ku|di)?(?:masak|bikin|buat)\b/i,
  en: /\bwhat(?: else)? (?:can|could) (?:i|we)\b[^.?!]*\b(?:cook|make|prepare|serve)\b|\b(?:which|what) (?:other |more )?(?:dish(?:es)?|meals?|menu items?)\b[^.?!]*\b(?:can|could)\b[^.?!]*\b(?:cook|make|prepare|serve)\b/i
};

// "Stokku cukup untuk berapa porsi ayam kecap?" dihitung dari stok tercatat setelah kebutuhan pesanan aktif disisihkan.
function goalCapacityAnswer(text, state) {
  const { dishes, ingredients, rest } = goalMentions(text);
  const cooking = !dishes.length && !ingredients.length && !/\d/.test(text) && goalCookable[say('id', 'en')].test(text);
  if (!(cooking || goalCapacityQuestion(text)) || goalMoneyTopic.test(cooking ? text.replace(/\b(?:do|did)(?:n['’]?t| not) buy\b/i, ' ') : text)) return '';
  if (!cooking && !/\b(?:porsi|portions?|servings?|plates?|meals?|people|guests?)\b/.test(rest) && !(dishes.length && /\bmany\b|\b(?:ku|di)?(?:bikin|buat|masak)\b/.test(rest))) return '';
  const rows = planIngredients(state.cart, state.stock);
  const ordered = rows.length > 0;
  const left = (id) => Math.max(0, state.stock[id] - (rows.find((row) => row.id === id)?.required ?? 0));
  const extra = ({ recipe }) => {
    const unknown = Object.keys(recipe).filter((id) => state.stock[id] === null);
    const [limit] = unknown.length ? [] : Object.entries(recipe).map(([id, amount]) => ({ id, amount, count: Math.floor(left(id) / amount) })).sort((one, other) => one.count - other.count);
    return { unknown, limit };
  };
  if (dishes.length) {
    return goalUnique(dishes).slice(0, 3).map((menuId) => {
      const menu = goalMenu(menuId);
      const { unknown, limit } = extra(menu);
      if (unknown.length) {
        const names = listText(unknown.map((id) => itemInText(pantry[id])));
        return say(`Porsi ${menu.name} belum bisa dihitung karena stok ${names} belum dicek.`, `I cannot work out ${menu.en} yet because the stock of ${names} has not been checked.`);
      }
      const item = pantry[limit.id];
      const aside = ordered ? say(' setelah bahan untuk pesanan aktif disisihkan', ' after setting aside the ingredients for the current order') : '';
      const rate = say(`tersisa ${sizeText(left(limit.id), item)}, sedangkan satu porsi memakai ${goalMeasure(limit.amount, item)}`, `${sizeText(left(limit.id), item)} left, and one portion uses ${goalMeasure(limit.amount, item)}`);
      return limit.count ? say(`Stokmu cukup untuk ${number.format(limit.count)} porsi ${menu.name}${ordered ? ' lagi' : ''} tanpa belanja${aside}. Yang paling dulu habis adalah ${itemInText(item)}: ${rate}.`,
        `Your stock covers ${countOf(limit.count, ordered ? 'more portion' : 'portion')} of ${menu.en} without shopping${aside}. ${itemName(item)} would run out first: ${rate}.`)
        : say(`Stokmu belum cukup untuk ${ordered ? 'menambah' : 'membuat'} ${menu.name} tanpa belanja. ${left(limit.id) ? `${item.name} ${rate}` : `${item.name} sudah habis untuk pesanan aktif`}.`,
          `Your stock does not cover any ${ordered ? 'more ' : ''}${menu.en} without shopping. ${left(limit.id) ? `${itemName(item)}: ${rate}` : `The current order already uses all the ${itemInText(item)}`}.`);
    }).join('\n\n');
  }
  if (ingredients.length) {
    const [{ id }] = ingredients;
    const item = pantry[id];
    if (state.stock[id] === null) return say(`Stok ${itemInText(item)} belum dicek, jadi jumlah porsinya belum bisa dihitung.`, `The stock of ${itemInText(item)} has not been checked, so I cannot work out the portions yet.`);
    const using = menus.filter(({ recipe }) => Object.hasOwn(recipe, id));
    const chosen = using.filter((menu) => state.cart[menu.id]).length ? using.filter((menu) => state.cart[menu.id]) : using;
    const row = rows.find((need) => need.id === id);
    const portions = chosen.map((menu) => Math.floor(state.stock[id] / menu.recipe[id]));
    const counts = new Set(portions).size === 1 ? say(`${number.format(portions[0])} porsi ${goalEither(chosen.map(menuName))}`, `${countOf(portions[0], 'portion')} of ${goalEither(chosen.map(menuName))}`)
      : goalEither(chosen.map((menu, index) => say(`${number.format(portions[index])} porsi ${menu.name}`, `${countOf(portions[index], 'portion')} of ${menu.en}`)));
    const need = row ? say(` Pesanan aktif perlu ${sizeText(row.required, item)}, jadi ${row.buy ? `masih kurang ${sizeText(row.buy, item)}` : `masih sisa ${sizeText(left(id), item)}`}.`,
      ` The current order needs ${sizeText(row.required, item)}, so you ${row.buy ? `are short by ${sizeText(row.buy, item)}` : `have ${sizeText(left(id), item)} left over`}.`) : '';
    return say(`Stok ${itemInText(item)} ${sizeText(state.stock[id], item)}. Jika dipakai untuk satu menu saja, cukup untuk ${counts}.${need}`, `You have ${sizeText(state.stock[id], item)} of ${itemInText(item)}. Used for a single dish, that covers ${counts}.${need}`);
  }
  const possible = menus.map((menu) => ({ menu, count: extra(menu).limit?.count ?? 0 })).filter(({ count }) => count).sort((one, other) => other.count - one.count);
  if (!possible.length) return say('Stok yang tercatat belum cukup untuk menambah menu tanpa belanja.', 'The recorded stock does not cover any more dishes without shopping.');
  const list = goalEither(possible.map(({ menu, count }) => say(`${number.format(count)} porsi ${menu.name}`, `${countOf(count, 'portion')} of ${menu.en}`)));
  return say(`${ordered ? 'Setelah bahan untuk pesanan aktif disisihkan, stokmu' : 'Stokmu'} cukup untuk salah satu dari ini tanpa belanja: ${list}.`, `${ordered ? 'After setting aside the ingredients for the current order, your' : 'Your'} stock covers one of these without shopping: ${list}.`);
}

// Tamu alergi atau menu tanpa bahan tertentu dijawab dari resep, bukan dari perkiraan Groq.
function goalWithoutAnswer(text, state) {
  const allergy = (isEnglish() ? /\ballerg(?:y|ic|ies)\b/i : /\b(?:alergi|pantang)\b/i).test(text);
  const without = isEnglish() ? /\b(?:dish(?:es)?|menus?|meals?|food|options?)\b[^.?!]*\b(?:without|free of|no|(?:do|does)(?:n['’]t| not) (?:have|use|contain|include))\b/i
    : /\b(?:menu|makanan)(?:nya)?\b[^.?!]*\b(?:tanpa|bebas|(?:tidak|nggak|gak|ga|tak) (?:pakai|pake|memakai|mengandung|berisi|ada))\b/i;
  if (!allergy && !without.test(text)) return '';
  const ids = goalUnique(goalMentions(text).ingredients);
  if (!ids.length) return allergy ? say('StokSiap tidak mencatat alergen. Periksa bahan setiap menu di Katalog, lalu pastikan lagi di dapur.', 'StokSiap does not record allergens. Check the ingredients of each dish in the Catalog, then double-check in the kitchen.') : '';
  const names = goalEither(ids.map((id) => itemInText(pantry[id])));
  const using = menus.filter(({ recipe }) => ids.some((id) => Object.hasOwn(recipe, id)));
  const active = using.filter(({ id }) => state.cart[id]);
  const free = menus.filter((menu) => !using.includes(menu));
  const caution = allergy ? say(' StokSiap tidak mencatat alergen atau kontaminasi silang, jadi pastikan lagi di dapur.', ' StokSiap does not record allergens or cross-contamination, so please double-check in the kitchen.') : '';
  return say(`Menurut resep katalog, menu tanpa ${names}: ${listText(free.map(menuName))}. Yang memakainya: ${listText(using.map(menuName))}. ${active.length ? `Di pesanan aktif, ${listText(active.map(menuName))} memakai bahan itu.` : 'Pesanan aktif tidak memakai bahan itu.'}${caution}`,
    `Based on the catalog recipes, the dishes without ${names} are ${listText(free.map(menuName))}. Dishes with ${names}: ${listText(using.map(menuName))}. ${active.length ? `Of these, the current order has ${listText(active.map(menuName))}.` : 'None of them are in the current order.'}${caution}`);
}

function goalArrivalAnswer(text, state) {
  const asked = isEnglish() ? /\b(?:when|what time|how soon)\b[^.?!]*\b(?:arriv(?:e|es|ing|al)|deliver(?:y|ed)|get here|be here)\b/i : /\b(?:kapan|jam berapa|pukul berapa)\b[^.?!]*\b(?:tiba|datang|sampai|nyampe|diantar|dikirim)(?:nya)?\b/i;
  if (!asked.test(text) || state.estimateStock || /\b(?:batas|tenggat|deadline|opsi|pilihan|options?|latest|terlambat|telat|late)\b/i.test(text)) return '';
  if (purchaseSuppliers.some(({ name }) => text.toLowerCase().includes(name.toLowerCase()))) return '';
  const { best } = goalDiscussionData(state);
  if (!best) return '';
  const early = goalClockValues(clockTime(state.deadline))[0] - goalMinutes(best);
  return say(`Semua bahan di draf ini tiba paling lambat ${goalArrival(best)} dari ${goalVendorNames(best)}, ${early ? `${goalSpan(early)} sebelum batas tiba ${clockTime(state.deadline)}` : 'tepat di batas tiba'}.`,
    `Everything in this draft arrives by ${goalArrival(best)} from ${goalVendorNames(best)}, ${early ? `${goalSpan(early)} before the ${clockTime(state.deadline)} deadline` : 'right at the deadline'}.`);
}

// Jawaban di bawah ini dihitung pada salinan rencana: perbandingan, penghematan, jadwal, risiko, tamu, sisa stok, dan pesan siap kirim.
const goalNamedSuppliers = (text) => purchaseSuppliers.filter(({ name }) => text.toLowerCase().includes(name.toLowerCase()));
const goalAmountList = (needs) => listText(needs.map(({ ingredient, amount }) => amountOf(amount, pantry[ingredient])));
const goalTotalParts = ({ total, subtotal, delivery }) => say(`total ${rupiah.format(total)} (bahan ${rupiah.format(subtotal)} + ongkir ${rupiah.format(delivery)})`, `${rupiah.format(total)} in total (ingredients ${rupiah.format(subtotal)} + delivery ${rupiah.format(delivery)})`);
const goalUnchecked = (rows) => rows.filter(({ available }) => available === null).map((item) => itemInText(item));
// Opsi pilihan pengguna tidak ikut ke salinan karena nomornya bisa berbeda.
const goalReplanned = (state, changes) => goalDiscussionData({ ...state, chosenOption: null, priority: 'cost', ...changes });

function goalMissingInput(state, rows) {
  const unknown = state.estimateStock ? [] : goalUnchecked(rows);
  return [...(unknown.length ? [say(`stok ${listText(unknown)}`, `the stock of ${listText(unknown)}`)] : []), ...(state.budget === null ? [say('anggaran', 'the budget')] : []), ...(state.deadline === null ? [say('batas tiba', 'the arrival deadline')] : [])];
}

function goalEstimateNote(state, rows) {
  const unknown = state.estimateStock ? goalUnchecked(rows) : [];
  return unknown.length ? say(` Angka ini estimasi karena stok ${listText(unknown)} belum dicek.`, ` These figures are an estimate because the stock of ${listText(unknown)} has not been checked.`) : '';
}

// Semua bahan yang kurang dibeli dari satu pemasok, tanpa melihat anggaran dan batas tiba.
function goalSupplierAlone(needs, supplier) {
  const { options, missing } = planPurchase({ needs, budget: 100000000, deadline: '23:59', priority: 'cost', unavailable: goalSupplierIds.filter((id) => id !== supplier.id) });
  return { option: options[0] ?? null, missing };
}

const goalCompareRules = {
  id: { compare: /\b(?:(?:mem|di)?banding(?:kan|in)?|perbandingan|versus|vs)(?:nya)?\b/i, contrast: /\b(?:beda|perbedaan|selisih)(?:nya)?\b/i,
    choice: /\b(?:lebih|paling) (?:murah|mahal|hemat|irit|cepat|awal|pagi|lambat|lama|bagus|baik|oke|untung)\b|\b(?:termurah|tercepat|terbaik)\b|\bmending(?:an)?\b/i,
    refused: /\b(?:kenapa|mengapa|kok)\b[^.?!]*\b(?:bukan|nggak|gak|ga|tidak|enggak)\b/i, which: /\b(?:mana|siapa)\b|\b(?:pemasok|supplier|toko)(?:nya)? apa\b/i, command: /\b(?:utamakan|prioritaskan|pilih(?:kan)?|ambil|gunakan|ganti|terapkan)\b/i },
  en: { compare: /\b(?:compar(?:e|es|ed|ing|ison)|versus|vs)\b/i, contrast: /\b(?:differences?|differ|different)\b/i,
    choice: /\b(?:(?:less|more|most|least) expensive|cheap(?:er|est)|fast(?:er|est)|quick(?:er|est)|soon(?:er|est)|earl(?:ier|iest)|later|slower|better|best)\b/i,
    refused: /\bwhy (?:not|didn['’]?t|don['’]?t|isn['’]?t|aren['’]?t)\b/i, which: /\b(?:which|who|what)\b/i, command: /\b(?:prioriti[sz]e|choose|pick|select|switch|apply)\b/i }
};

function goalVerdict(one, other) {
  const price = other.option.total - one.option.total;
  const time = goalMinutes(other.option) - goalMinutes(one.option);
  const [cheap, dear] = price >= 0 ? [one.label, other.label] : [other.label, one.label];
  const early = time > 0 ? one.label : other.label;
  const money = rupiah.format(Math.abs(price));
  const minutes = Math.abs(time);
  if (!price) return time ? say(`Biayanya sama, tetapi ${early} tiba ${goalSpan(minutes)} lebih awal.`, `They cost the same, but ${early} arrives ${goalSpan(minutes)} earlier.`)
    : say('Biaya dan waktu tibanya sama.', 'They cost the same and arrive at the same time.');
  if (!time) return say(`${cheap} lebih murah ${money} dan keduanya tiba bersamaan.`, `${cheap} is ${money} cheaper, and both arrive at the same time.`);
  return early === cheap ? say(`${cheap} lebih murah ${money} dan tiba ${goalSpan(minutes)} lebih awal daripada ${dear}.`, `${cheap} is ${money} cheaper and arrives ${goalSpan(minutes)} earlier than ${dear}.`)
    : say(`${cheap} lebih murah ${money}, tetapi ${early} tiba ${goalSpan(minutes)} lebih awal.`, `${cheap} is ${money} cheaper, but ${early} arrives ${goalSpan(minutes)} earlier.`);
}

// "Kalau pakai Gudang Dapur gimana?" dan "How about Pasar Sore?" membandingkan satu pemasok dengan draf.
const goalSupplierIdea = {
  id: new RegExp(`^(?:(?:terus|lalu|nah|eh|oke)[, ]+)*(?:(?:gimana|bagaimana|apa jadinya) (?:(?:kalau|kalo|jika|dengan|sama) )?(?:(?:aku|saya|kita|kami) )?(?:(?:pakai|pake|beli (?:di|dari)|belanja (?:di|dari)|dari|pindah ke|ganti ke|ambil dari) )?${goalSupplierPattern}(?: (?:aja|saja))?
|(?:(?:kalau|kalo|jika) )?(?:(?:aku|saya|kita|kami) )?(?:(?:pakai|pake|beli (?:di|dari)|belanja (?:di|dari)|dari|pindah ke|ganti ke|ambil dari) )?${goalSupplierPattern}(?: (?:aja|saja))?,? (?:gimana|bagaimana|(?:jadi )?(?:total(?:nya)? )?berapa(?: totalnya)?|(?:jadi )?lebih (?:murah|mahal|cepat|hemat)(?: (?:nggak|gak|ga|tidak|berapa))?))[ ?!.]*$`.replaceAll('\n', ''), 'i'),
  en: new RegExp(`^(?:(?:so|and|ok|okay|then)[, ]+)*(?:(?:how|what) (?:about|if)|if)(?: (?:we|i))?(?: (?:use|used|buy from|bought from|switch to|switched to|go with|went with|using|buying from|choose|chose))? ${goalSupplierPattern}(?: instead)?[ ?!.]*$`, 'i')
};

// "Bandingkan Pasar Pagi dan Gudang Dapur" dihitung untuk belanja yang sama, satu pemasok atau satu opsi per baris.
function goalCompareAnswer(text, state) {
  const rules = goalCompareRules[say('id', 'en')];
  const { dishes, ingredients } = goalMentions(text);
  const idea = goalSupplierIdea[say('id', 'en')].test(text);
  if (dishes.length || ingredients.length || (!idea && (rules.command.test(text) || /\b(?:kalau|kalo|jika|if)\b/i.test(text)))) return '';
  const named = goalNamedSuppliers(text);
  const compared = idea || rules.compare.test(text);
  const weighing = compared || rules.contrast.test(text) || rules.choice.test(text);
  const aboutOptions = /\b(?:opsi|pilihan|options?)(?:nya)?\b/i.test(text);
  const aboutSuppliers = /\b(?:pemasok|supplier|vendor|toko|penjual|shop|seller|store)(?:nya|s)?\b/i.test(text);
  const ranks = aboutOptions ? [...new Set([...text.matchAll(/(?<![\d.,])([1-9])(?![\d.,]*\d)/g)].map(([, digit]) => Number(digit)))] : [];
  const { rows, needs, plan, best } = goalDiscussionData(state);
  const inDraft = (option) => Boolean(best) && option.supplierIds.join() === best.supplierIds.join();
  const bySupplier = (supplier) => {
    const { option, missing } = goalSupplierAlone(needs, supplier);
    const reason = state.unavailable.includes(supplier.id) ? say('sedang ditandai habis', 'is marked as sold out')
      : !option ? say(`tidak bisa menutup semua bahan sendirian, kurang ${goalAmountList(missing.map(({ ingredient, shortfall }) => ({ ingredient, amount: shortfall })))}`, `cannot cover everything on its own; it is short of ${goalAmountList(missing.map(({ ingredient, shortfall }) => ({ ingredient, amount: shortfall })))}`)
        : state.deadline && supplier.arrival > state.deadline ? say(`tiba ${goalArrival(supplier)}, lewat dari batas ${clockTime(state.deadline)}`, `arrives at ${goalArrival(supplier)}, after the ${clockTime(state.deadline)} deadline`)
          : state.budget !== null && option.total > state.budget ? say(`totalnya ${rupiah.format(option.total)}, melewati anggaran ${rupiah.format(state.budget)}`, `costs ${rupiah.format(option.total)}, over the ${rupiah.format(state.budget)} budget`) : '';
    return { label: supplier.name, option, supplier, reason };
  };
  const byOption = (option) => ({ label: `${say('Opsi', 'Option')} ${plan.withinBudget.indexOf(option) + 1}`, option, reason: '' });
  let entries = [];
  if (weighing && ranks.length > 1) entries = (plan?.withinBudget ?? []).filter((_option, index) => ranks.includes(index + 1)).map(byOption);
  else if (compared && aboutOptions && !named.length) entries = (plan?.withinBudget ?? []).slice(0, 4).map(byOption);
  else if (ranks.length) return '';
  else {
    const [only] = named;
    const suppliers = named.length > 1 && weighing ? named
      : only && rules.refused.test(text) ? state.unavailable.includes(only.id) || (state.deadline && only.arrival > state.deadline) || !best || best.supplierIds.length > 1 || best.supplierIds[0] === only.id ? [] : [purchaseSuppliers.find(({ id }) => id === best.supplierIds[0]), only]
        : only && weighing ? best?.supplierIds.length === 1 && best.supplierIds[0] !== only.id ? [only, purchaseSuppliers.find(({ id }) => id === best.supplierIds[0])] : purchaseSuppliers
          : !only && aboutSuppliers && (compared || (rules.choice.test(text) && rules.which.test(text))) ? purchaseSuppliers : [];
    if (!suppliers.length) return '';
    const missing = goalMissingInput({ ...state, budget: 0, deadline: '' }, rows);
    if (!needs.length || missing.length) {
      const lead = !rows.length ? say('Pesanan masih kosong, jadi yang bisa dibandingkan baru jadwal dan ongkirnya.', 'The order is still empty, so only the schedule and delivery fee can be compared.')
        : missing.length ? say(`Total belanjanya belum bisa dibandingkan karena ${listText(missing)} belum dicek. Yang sudah pasti:`, `The totals cannot be compared yet because ${listText(missing)} has not been checked. What is known:`)
          : say('Stokmu sudah cukup, jadi tidak ada yang perlu dibeli. Jadwal dan ongkirnya:', 'Your stock already covers this order, so there is nothing to buy. Schedule and delivery:');
      return `${lead}\n${suppliers.map((supplier) => say(`• ${supplier.name}: tiba ${goalArrival(supplier)}, ongkir ${rupiah.format(supplier.fee)}`, `• ${supplier.name}: arrives at ${goalArrival(supplier)}, delivery ${rupiah.format(supplier.fee)}`)).join('\n')}`;
    }
    entries = suppliers.map(bySupplier);
  }
  if (entries.length < 2) return '';
  const usable = entries.filter(({ reason }) => !reason);
  const [one, other] = entries;
  const pair = entries.length === 2;
  const [cheapest] = [...usable].sort((first, next) => first.option.total - next.option.total || goalMinutes(first.option) - goalMinutes(next.option));
  const [earliest] = [...usable].sort((first, next) => goalMinutes(first.option) - goalMinutes(next.option) || first.option.total - next.option.total);
  // Pemasok yang terlambat bisa lebih murah, jadi pemenangnya disebut berlaku untuk batas sekarang.
  const among = usable.length < entries.length ? say('Di antara yang memenuhi batas sekarang, ', 'Among those within the current limits, ') : '';
  const verdict = pair && usable.length === 2 ? goalVerdict(one, other)
    : pair && usable.length ? say(`Untuk pesanan ini, yang bisa dipakai ${usable[0].label}. ${(one.reason ? one : other).label} ${(one.reason ? one : other).reason}.`, `For this order, ${usable[0].label} is the one you can use. ${(one.reason ? one : other).label} ${(one.reason ? one : other).reason}.`)
      : !usable.length ? say('Tidak ada yang bisa memenuhi pesanan ini sendirian dalam batas sekarang.', 'None of them can cover this order alone within the current limits.')
        : usable.length === 1 ? say(`Hanya ${usable[0].label} yang memenuhi batas sekarang.`, `Only ${usable[0].label} fits the current limits.`)
          : among + (cheapest === earliest ? say(`${cheapest.label} yang termurah dan paling awal tiba.`, `${cheapest.label} is the cheapest and arrives first.`)
            : say(`${cheapest.label} yang termurah, dan ${earliest.label} yang paling awal tiba.`, `${cheapest.label} is the cheapest, and ${earliest.label} arrives first.`));
  const line = ({ label, option, supplier, reason }) => {
    if (!option) return `• ${label} ${reason}.`;
    const vendors = supplier ? '' : ` (${goalVendorNames(option)})`;
    const note = inDraft(option) ? say(', dipakai di draf', ', used in the draft') : reason && (!pair || !usable.length) ? `, ${state.deadline && supplier.arrival > state.deadline && !state.unavailable.includes(supplier.id) ? say(`lewat dari batas ${clockTime(state.deadline)}`, `after the ${clockTime(state.deadline)} deadline`)
      : state.unavailable.includes(supplier.id) ? say('sedang ditandai habis', 'marked as sold out') : say('melewati anggaran', 'over the budget')}` : '';
    return say(`• ${label}${vendors}: ${goalTotalParts(option)}, tiba ${goalArrival(option)}${note}.`, `• ${label}${vendors}: ${goalTotalParts(option)}, arrives at ${goalArrival(option)}${note}.`);
  };
  const lines = entries.map(line);
  if (best && !entries.some(({ option }) => option && inDraft(option))) lines.push(say(`• Draf sekarang (${goalVendorNames(best)}): ${goalTotalParts(best)}, tiba ${goalArrival(best)}.`, `• Current draft (${goalVendorNames(best)}): ${goalTotalParts(best)}, arrives at ${goalArrival(best)}.`));
  const next = pair && usable.length === 2 && entries.some(({ option }) => inDraft(option)) ? entries.find(({ option }) => !inDraft(option)) : null;
  const rank = next && plan ? plan.withinBudget.findIndex(({ supplierIds }) => supplierIds.join() === next.option.supplierIds.join()) + 1 : 0;
  const use = rank ? say(`\nUntuk memakai ${next.label}, tulis “Pakai opsi ${rank}”.`, `\nTo use ${next.label}, write “Use option ${rank}”.`) : '';
  return `${verdict}\n${lines.join('\n')}${use}${goalEstimateNote(state, rows)}`;
}

// "Kenapa nggak dari satu pemasok aja?" dijawab dari opsi yang isinya satu pemasok.
function goalOneSupplierAnswer(text, state) {
  const asked = isEnglish() ? /\b(?:one|(?:a )?single|1|the same) (?:supplier|vendor|shop|store|place|seller)\b/i : /\b(?:satu|1) (?:pemasok|supplier|toko|tempat|penjual|pasar)\b/i;
  if (!asked.test(text) || !/[?]|\b(?:kenapa|mengapa|bisa|why|can|could)\b/i.test(text) || goalNamedSuppliers(text).length || goalMentions(text).dishes.length) return '';
  const { plan, best } = goalDiscussionData(state);
  if (!best) return '';
  if (best.supplierIds.length === 1) return say(`Drafmu memang sudah dari satu pemasok, yaitu ${goalVendorNames(best)}, dengan total ${rupiah.format(best.total)}.`, `Your draft already uses one supplier, ${goalVendorNames(best)}, for ${rupiah.format(best.total)}.`);
  const single = ({ supplierIds }) => supplierIds.length === 1;
  const [alone] = plan.options.filter(single).toSorted((one, other) => one.total - other.total);
  const current = say(`Drafmu memakai ${goalVendorNames(best)} dengan total ${rupiah.format(best.total)}, tiba ${goalArrival(best)}.`, `Your draft uses ${goalVendorNames(best)} for ${rupiah.format(best.total)}, arriving at ${goalArrival(best)}.`);
  if (!alone) return `${current} ${say('Tidak ada satu pemasok pun yang bisa menutup semua bahan sebelum batas tiba.', 'No single supplier can cover everything before the deadline.')}`;
  const rank = plan.withinBudget.indexOf(alone) + 1;
  const gap = alone.total - best.total;
  const compared = gap ? say(`${rupiah.format(Math.abs(gap))} lebih ${gap > 0 ? 'mahal' : 'murah'}`, `${rupiah.format(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'}`) : say('biayanya sama', 'the same cost');
  return `${current} ${say(`Kalau hanya dari ${goalVendorNames(alone)}, totalnya ${rupiah.format(alone.total)}, ${compared}, tiba ${goalArrival(alone)}.`, `From ${goalVendorNames(alone)} alone it would be ${rupiah.format(alone.total)}, ${compared}, arriving at ${goalArrival(alone)}.`)} ${
    rank ? say(`Tulis “Pakai opsi ${rank}” untuk memakainya.`, `Write “Use option ${rank}” to use it.`) : say(`Itu melewati anggaran ${rupiah.format(state.budget)}.`, `That is over the ${rupiah.format(state.budget)} budget.`)}`;
}

const goalSavingRules = {
  id: /\b(?:cara|tips?|trik|saran|ide)\b[^.?!]*\b(?:(?:meng|ber)?hemat|irit|murah)\b|\bmenghemat\b|^(?:hemat|irit)(?:in|kan)?\b|\b(?:lebih|makin|tambah) (?:hemat|murah|irit)\b|\b(?:(?:di)?(?:tekan|kurangi|turunkan|pangkas|potong)|menekan|mengurangi|menurunkan|turunin|memangkas|memotong)\b[^.?!]*\b(?:biaya|ongkos|pengeluaran|belanja(?:an)?|total|harga)(?:nya)?\b|\b(?:biaya|ongkos|pengeluaran|belanja(?:an)?|total|harga)(?:nya)?\b[^.?!]*\b(?:ditekan|dikurangi|diturunkan|dipangkas|dipotong|(?:bisa|biar) turun)\b/i,
  en: /\bsav(?:e|ing|ings)\b[^.?!]*\b(?:money|cash|costs?|budget|rupiah|on|more)\b|\b(?:cut|reduce|lower|bring|trim|decrease|shrink|minimi[sz]e)\b[^.?!]*\b(?:costs?|spending|expenses?|bill|total|prices?|money)\b|\b(?:cheaper|less expensive|more affordable)\b|\bspend less\b|\bcost[- ]saving\b/i,
  other: /\b(?:utamakan|prioritaskan|pilih(?:kan)?|pakai|gunakan|ambil|ganti|prioriti[sz]e|choose|pick|select|switch|waktu|time|kenapa|mengapa|why|menu|masakan|resep|dish(?:es)?|recipes?|meals?|kalau|kalo|jika|if|kemarin|yesterday|opsi \d|option \d|csv|harga jual|selling)(?:nya)?\b/i
};

// Tiga cara menurunkan total: opsi lebih murah, batas tiba yang lebih longgar, dan pengurangan porsi terkecil.
function goalSavings(state, { plan, best }) {
  const current = best ?? plan.cheapestOnTime;
  if (!current) return {};
  const [cheapest = current] = [...plan.withinBudget].sort((one, other) => one.total - other.total || goalMinutes(one) - goalMinutes(other));
  const base = Math.min(current.total, cheapest.total);
  const [later] = purchaseSuppliers.filter(({ id, arrival }) => arrival > state.deadline && !state.unavailable.includes(id)).flatMap(({ arrival }) => {
    const option = goalReplanned(state, { deadline: arrival }).plan?.cheapestOnTime;
    return option && option.total < base ? [{ arrival, option }] : [];
  }).sort((one, other) => one.option.total - other.option.total || one.arrival.localeCompare(other.arrival));
  // Kemasan utuh membuat total turun bertahap, jadi dicari porsi paling sedikit yang sudah menurunkannya.
  const totalAfter = (menuId, count) => {
    const cart = Object.fromEntries(Object.entries({ ...state.cart, [menuId]: state.cart[menuId] - count }).filter(([, portions]) => portions));
    const next = goalReplanned(state, { cart });
    return next.needs.length ? next.plan?.cheapestOnTime?.total ?? Infinity : 0;
  };
  const [lighter] = menus.filter(({ id }) => state.cart[id]).flatMap(({ id }) => {
    let [low, high] = [1, Math.floor(state.cart[id] / 3)];
    if (!high || totalAfter(id, high) >= base) return [];
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (totalAfter(id, middle) < base) high = middle; else low = middle + 1;
    }
    return [{ menu: goalMenu(id), count: low, total: totalAfter(id, low) }];
  }).sort((one, other) => (base - other.total) / other.count - (base - one.total) / one.count || state.cart[other.menu.id] - state.cart[one.menu.id]);
  return { current, cheapest, base, later, lighter };
}

// Tiap cara menyebut total barunya dan perintah yang bisa langsung dikirim.
function goalSavingTips({ current, cheapest, later, lighter }, plan) {
  const saved = (total) => say(`hemat ${rupiah.format(current.total - total)}`, `saving ${rupiah.format(current.total - total)}`);
  const tips = [];
  if (cheapest.total < current.total) {
    const rank = plan.withinBudget.indexOf(cheapest) + 1;
    tips.push(say(`Pindah ke Opsi ${rank}, ${goalVendorNames(cheapest)}: ${rupiah.format(cheapest.total)}, ${saved(cheapest.total)}, tiba ${goalArrival(cheapest)}. Tulis “Pakai opsi ${rank}”.`, `Move to Option ${rank}, ${goalVendorNames(cheapest)}: ${rupiah.format(cheapest.total)}, ${saved(cheapest.total)}, arriving at ${goalArrival(cheapest)}. Write “Use option ${rank}”.`));
  }
  if (later) tips.push(say(`Undurkan batas tiba ke ${clockTime(later.arrival)} dan beli dari ${goalVendorNames(later.option)}: ${rupiah.format(later.option.total)}, ${saved(later.option.total)}. Tulis “Batas tiba ${clockTime(later.arrival).replace(' WIB', '')}”.`,
    `Move the arrival deadline to ${clockTime(later.arrival)} and buy from ${goalVendorNames(later.option)}: ${rupiah.format(later.option.total)}, ${saved(later.option.total)}. Write “Arrive by ${clockTime(later.arrival).replace(' WIB', '')}”.`));
  if (lighter) {
    const { menu, count, total } = lighter;
    tips.push(say(`Kurangi ${count} porsi ${menu.name} kalau klien setuju: ${total ? `${rupiah.format(total)}, ${saved(total)}` : `tidak perlu belanja, ${saved(total)}`}. Tulis “Kurangi ${count} ${menu.name}”.`,
      `Cut ${countOf(count, 'portion')} of ${menu.en} if the client agrees: ${total ? `${rupiah.format(total)}, ${saved(total)}` : `nothing to buy, ${saved(total)}`}. Write “Remove ${count} ${menu.en}”.`));
  }
  return tips;
}
const goalTipList = (tips) => `\n${tips.map((tip) => `• ${tip}`).join('\n')}\n${say('Ini masih hitungan, drafmu belum berubah.', 'These are only calculations. Your draft has not changed.')}`;

// "Gimana biar lebih hemat?" dijawab dengan pilihan yang benar-benar menurunkan total, bukan saran umum.
function goalSavingAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  if (!goalSavingRules[say('id', 'en')].test(text) || goalSavingRules.other.test(text) || /\d/.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length) return '';
  const data = goalDiscussionData(state);
  const { rows, needs, plan, best } = data;
  const missing = goalMissingInput(state, rows);
  if (!rows.length) return say('Pesanan masih kosong, jadi belum ada belanja yang bisa dihemat. Tulis menu dan jumlah porsinya dulu.', 'The order is still empty, so there is no shopping to save on yet. Write the dishes and portions first.');
  if (missing.length) return say(`Aku belum bisa menghitung penghematan karena ${listText(missing)} belum diisi.`, `I cannot work out savings yet because ${listText(missing)} ${missing.length > 1 ? 'are' : 'is'} missing.`);
  if (!needs.length) return say('Stokmu sudah cukup untuk pesanan ini, jadi tidak ada belanja yang perlu dihemat.', 'Your stock already covers this order, so there is no shopping to save on.');
  const savings = goalSavings(state, data);
  const { current, cheapest } = savings;
  if (!current) return '';
  const tips = goalSavingTips(savings, plan);
  const lead = !best ? say(`Belum ada draf dalam anggaran ${rupiah.format(state.budget)}. Yang termurah dan tepat waktu ${rupiah.format(current.total)} dari ${goalVendorNames(current)}.`, `No draft fits the ${rupiah.format(state.budget)} budget yet. The cheapest one that arrives on time is ${rupiah.format(current.total)} from ${goalVendorNames(current)}.`)
    : cheapest.total < current.total ? say(`Drafmu sekarang ${rupiah.format(current.total)} dari ${goalVendorNames(current)}.`, `Your draft now costs ${rupiah.format(current.total)} from ${goalVendorNames(current)}.`)
      : say(`Drafmu sudah memakai biaya terendah untuk batas sekarang: ${rupiah.format(current.total)} dari ${goalVendorNames(current)}.`, `Your draft already has the lowest cost within the current limits: ${rupiah.format(current.total)} from ${goalVendorNames(current)}.`);
  const period = /\b(?:minggu|pekan|bulan|week|weekly|month|monthly)(?:nya|an)?\b/i.test(text) ? say(' StokSiap menghitung satu pesanan, bukan belanja mingguan.', ' StokSiap works on one order, not on weekly shopping.') : '';
  return `${lead}${tips.length ? `${say(' Yang bisa menurunkannya:', ' What would bring it down:')}${goalTipList(tips)}`
    : say(' Dengan pesanan dan batas ini, belum ada cara yang lebih murah.', ' With this order and these limits, there is no cheaper way yet.')}${period}${goalEstimateNote(state, rows)}`;
}

const goalSoonerRules = {
  id: { sooner: /\b(?:lebih|makin|paling|agak) (?:pagi|cepat|awal|dini)\b|\b(?:di|mem)?percepat\b|\b(?:di|me)?majukan\b|\btercepat\b/i,
    about: /\b(?:tiba|datang|sampai|nyampe|kirim(?:an)?|dikirim|pengiriman|antar|diantar|bahan|barang|belanja(?:an)?|pemasok|supplier|jadwal|yang|opsi)(?:nya)?\b|\bdari(?: jam| pukul)? \d/i,
    timed: /\b(?:bisa|dapat|mungkin|ada|sempat|keburu)\b[^.?!]*\b(?:tiba|datang|sampai|nyampe|dikirim|diantar|kirim|antar)\b[^.?!]*\b(sebelum(?: jam| pukul)?|jam|pukul) (\d{1,2})(?:[.:](\d{2}))?(?![\d.,]*\d)( (?:siang|sore|malam))?/i, which: /\b(?:siapa|mana)\b/i },
  en: { sooner: /\b(?:earl(?:ier|iest)|soon(?:er|est)|fast(?:er|est)|quick(?:er|est))\b|\barrives? first\b|\bfirst to arrive\b/i,
    about: /\b(?:arriv\w*|com(?:e|es|ing)|deliver\w*|here|ingredients?|suppliers?|vendors?|any(?:one|thing|body)?|options?|it|they|schedule|shopping)\b/i,
    timed: /\b(?:can|could|will|would|any(?:one|thing|body)?|possible)\b[^.?!]*\b(?:arrive|come|here|delivered?|delivery)\b[^.?!]*\b(before|by|at) (\d{1,2})(?::(\d{2}))?(?![\d.,:]*\d)( ?p\.?m)?/i, which: /\b(?:which|who|what)\b/i },
  other: /\b(?:batas|tenggat|deadline|masak|memasak|dimasak|matang|makanan|klien|pelanggan|customers?|clients?|food|cook\w*|utamakan|prioritaskan|prioriti[sz]e|pilih|pakai|gunakan|choose|use|pick|select|aplikasi|app|harus|must|kalau|kalo|jika|if|murah|cheap\w*)(?:nya)?\b/i
};

// "Bisa datang lebih pagi?" dan "Bisa tiba sebelum jam 6?" dijawab dari jadwal pemasok, bukan dari kemungkinan.
function goalSoonerAnswer(text, state) {
  const rules = goalSoonerRules[say('id', 'en')];
  const timed = rules.timed.exec(text);
  if (!timed && !(rules.sooner.test(text) && rules.about.test(text))) return '';
  if (goalSoonerRules.other.test(text) || goalMentions(text).dishes.length || goalNamedSuppliers(text).length || (!timed && /\d/.test(text.replace(/\b\d{1,2}[.:]\d{2}\b/g, '')))) return '';
  const { rows, needs, plan, best } = goalDiscussionData(state);
  const late = ({ arrival }) => state.deadline && arrival > state.deadline;
  const schedule = purchaseSuppliers.toSorted((one, other) => one.arrival.localeCompare(other.arrival));
  const arrivals = (suppliers) => listText(suppliers.map(({ name, arrival }) => say(`${name} tiba ${clockTime(arrival)}`, `${name} arrives at ${clockTime(arrival)}`)));
  if (rows.length && !needs.length && !goalUnchecked(rows).length) return say('Stokmu sudah cukup untuk pesanan ini, jadi tidak ada bahan yang perlu ditunggu.', 'Your stock already covers this order, so there is nothing to wait for.');
  const current = best ?? plan?.cheapestOnTime;
  if (!current) return say(`Jadwal tiba: ${arrivals(schedule)}.`, `Arrival times: ${arrivals(schedule)}.`);
  const hour = timed ? Number(timed[2]) : 0;
  const target = timed ? (hour + (timed[4] && hour < 12 ? 12 : 0)) * 60 + Number(timed[3] ?? 0) : goalMinutes(current);
  const strict = !timed || /^(?:sebelum|before)/i.test(timed[1]);
  const meets = (option) => strict ? goalMinutes(option) < target : goalMinutes(option) <= target;
  if (timed && best && meets(best)) return say(`Bisa. Bahan di draf ini tiba ${goalArrival(best)} dari ${goalVendorNames(best)}.`, `Yes. The ingredients in this draft arrive at ${goalArrival(best)} from ${goalVendorNames(best)}.`);
  const quicker = plan.options.filter(meets).toSorted((one, other) => goalMinutes(one) - goalMinutes(other) || one.total - other.total);
  const pick = quicker.find(({ total }) => total <= state.budget) ?? quicker[0];
  if (pick) {
    const rank = plan.withinBudget.indexOf(pick) + 1;
    const ahead = goalMinutes(current) - goalMinutes(pick);
    const gap = pick.total - current.total;
    const compared = best ? say(`, ${goalSpan(ahead)} lebih awal dari draf sekarang`, `, ${goalSpan(ahead)} earlier than the current draft`) : '';
    const price = !best ? '' : gap ? say(`, ${rupiah.format(Math.abs(gap))} lebih ${gap > 0 ? 'mahal' : 'murah'}`, `, ${rupiah.format(Math.abs(gap))} ${gap > 0 ? 'more' : 'less'}`) : say(', biayanya sama', ', the same cost');
    return rank ? say(`Bisa. ${goalVendorNames(pick)} tiba ${goalArrival(pick)}${compared}. Totalnya ${rupiah.format(pick.total)}${price}. Tulis “Pakai opsi ${rank}” untuk memakainya.`, `Yes. ${goalVendorNames(pick)} arrives at ${goalArrival(pick)}${compared}. The total is ${rupiah.format(pick.total)}${price}. Write “Use option ${rank}” to use it.`)
      : say(`Ada, tetapi di luar anggaran. ${goalVendorNames(pick)} tiba ${goalArrival(pick)}${compared}, dengan total ${rupiah.format(pick.total)}. Itu ${rupiah.format(pick.total - state.budget)} di atas anggaran ${rupiah.format(state.budget)}.`, `Yes, but over the budget. ${goalVendorNames(pick)} arrives at ${goalArrival(pick)}${compared}, for ${rupiah.format(pick.total)}. That is ${rupiah.format(pick.total - state.budget)} over the ${rupiah.format(state.budget)} budget.`);
  }
  const [first] = plan.options.toSorted((one, other) => goalMinutes(one) - goalMinutes(other) || one.total - other.total);
  const early = goalClockValues(clockTime(state.deadline))[0] - goalMinutes(first);
  const used = best && first.supplierIds.join() === best.supplierIds.join();
  const answer = rules.which.test(text) && !timed ? '' : say('Belum bisa. ', 'Not yet. ');
  const lead = say(`${goalVendorNames(first)}${used ? ' di draf ini' : ''} sudah yang paling awal, tiba ${goalArrival(first)}${early ? ` atau ${goalSpan(early)} sebelum batas` : ''}.`, `${goalVendorNames(first)}${used ? ' in this draft' : ''} is already the earliest, arriving at ${goalArrival(first)}${early ? `, ${goalSpan(early)} before the deadline` : ''}.`);
  const others = schedule.filter(({ id }) => !first.supplierIds.includes(id));
  const ahead = others.filter(({ arrival }) => arrival < first.arrival).map((supplier) => state.unavailable.includes(supplier.id) ? say(` ${supplier.name} tiba ${goalArrival(supplier)}, tetapi sedang ditandai habis.`, ` ${supplier.name} arrives at ${goalArrival(supplier)}, but it is marked as sold out.`)
    : say(` ${supplier.name} tiba ${goalArrival(supplier)}, tetapi tidak bisa menutup semua bahan yang kurang.`, ` ${supplier.name} arrives at ${goalArrival(supplier)}, but it cannot cover everything you need.`));
  const behind = others.filter(({ id, arrival }) => arrival >= first.arrival && !state.unavailable.includes(id));
  const after = behind.length ? ` ${arrivals(behind)}${behind.some(late) ? say(', lewat dari batas', ', after the deadline') : ''}.` : '';
  return `${answer}${lead}${ahead.join('')}${after}`;
}

const goalRiskRules = {
  id: /\b(?:risiko|resiko|berisiko|beresiko)(?:nya)?\b|\bapa(?: saja| aja)? yang (?:bisa|mungkin|bakal|akan) (?:salah|gagal|bermasalah|jadi masalah)\b|\b(?:di)?waspada(?:i|kan)?\b|\bhati-hati\b/i,
  en: /\b(?:risks?|risky)\b|\b(?:could|can|might|may|would) go wrong\b|\bwatch out\b|\b(?:be careful|worried|worry) about\b/i,
  delay: /\b(?:telat|terlambat|tidak datang|nggak datang|gak datang|ga datang|batal kirim|gagal kirim|late|delayed|(?:does|did|do)(?:n['’]?t| not) (?:show up|come|arrive|deliver))\b/i,
  other: /\b(?:alergi|allerg\w*|halal|pajak|tax|penyakit|racun|poison\w*|data|privasi|privacy|akun|account)\b/i
};

// Cadangan dihitung ulang seolah-olah pemasok itu habis, tanpa mengubah rencana.
function goalBackupText(state, ids) {
  const spares = goalReplanned(state, { unavailable: [...new Set([...state.unavailable, ...ids])] });
  return spares.best ? say(` Cadangannya ${goalVendorNames(spares.best)}: ${rupiah.format(spares.best.total)}, tiba ${goalArrival(spares.best)}, masih dalam anggaran.`, ` The backup is ${goalVendorNames(spares.best)}: ${rupiah.format(spares.best.total)}, arriving at ${goalArrival(spares.best)}, still within the budget.`)
    : spares.plan?.cheapestOnTime ? say(` Cadangan yang tepat waktu, ${goalVendorNames(spares.plan.cheapestOnTime)}, totalnya ${rupiah.format(spares.plan.cheapestOnTime.total)}, melewati anggaran ${rupiah.format(state.budget)}.`, ` The backup that arrives on time, ${goalVendorNames(spares.plan.cheapestOnTime)}, costs ${rupiah.format(spares.plan.cheapestOnTime.total)}, over the ${rupiah.format(state.budget)} budget.`)
      : say(' Tidak ada pemasok lain yang bisa menutup semuanya tepat waktu.', ' No other supplier can cover everything on time.');
}

const goalBackupRules = {
  id: /\b(?:rencana|opsi|pilihan|pemasok|supplier) (?:cadangan|b|darurat)(?:nya)?\b|\b(?:ada|apa|siapa|punya) cadangan(?:nya)?\b|\bcadangan(?:nya)? (?:apa|siapa|mana|gimana|bagaimana|ada)\b|\bplan b\b|\bback-?up\b/i,
  en: /\bback-?up\b|\bplan b\b|\b(?:fallback|contingency)\b/i,
  gone: /\b(?:kehabisan|habis|kosong|tutup|libur|batal|gagal|berhenti|bangkrut|(?:tidak|nggak|gak|ga|enggak|tak) (?:bisa|jadi|sanggup|buka|ada|kirim|datang)|sold out|out of stock|r[au]ns? out|clos(?:es?|ed)|shuts?|cancels?|fails?|unavailable|can(?:no|['’])t|can not)\b/i,
  where: /\b(?:di ?mana|dari mana|ke ?mana|(?:pakai|pake|ke|dari|sama) siapa|siapa (?:yang )?(?:gantinya|penggantinya|pengganti)|(?:peng)?gantinya|where|who else|what then|(?:which|what) (?:supplier|vendor)|instead)\b/i,
  if: /\b(?:kalau|kalo|jika|bila|misal(?:nya|kan)?|andai(?:kan|nya)?|seandainya|if|in case|suppose|what happens (?:if|when))\b/i,
  other: /\b(?:data|akun|account|stok dapur|kitchen stock|internet|server|groq|ai|menu|dish(?:es)?)\b/i
};

// "Kalau Pasar Pagi tutup mendadak, rencana cadangannya apa?" Kabar tanpa "kalau" tetap dijalankan sebagai perubahan pemasok.
function goalBackupAnswer(text, state) {
  const named = goalNamedSuppliers(text);
  const supposed = goalBackupRules.if.test(text);
  const gone = goalBackupRules.gone.test(text);
  const any = !named.length && /\b(?:pemasok|supplier|vendor)(?:nya|s)?\b/i.test(text);
  if (!(goalBackupRules[say('id', 'en')].test(text) || (supposed && gone && (any || (named.length && goalBackupRules.where.test(text))))) || (gone && !supposed && named.length && !text.includes('?'))) return '';
  if (goalBackupRules.other.test(text) || goalMentions(text).dishes.length || /\d/.test(text)) return '';
  const { rows, needs, best } = goalDiscussionData(state);
  if (!rows.length) return '';
  if (!needs.length) return goalUnchecked(rows).length ? '' : say('Stok dapurmu sudah cukup, jadi tidak perlu pemasok maupun cadangan.', 'Your kitchen stock already covers this order, so you need no supplier and no backup.');
  if (!best) return '';
  const names = (ids) => listText(ids.map((id) => purchaseSuppliers.find((item) => item.id === id).name));
  const ids = named.length ? named.map(({ id }) => id) : best.supplierIds;
  if (!best.supplierIds.some((id) => ids.includes(id))) return say(`Drafmu tidak berubah, karena belanjanya dari ${goalVendorNames(best)}, bukan ${names(ids)}: ${rupiah.format(best.total)}, tiba ${goalArrival(best)}.`, `Your draft would not change, because it buys from ${goalVendorNames(best)}, not ${names(ids)}: ${rupiah.format(best.total)}, arriving at ${goalArrival(best)}.`);
  const spare = goalReplanned(state, { unavailable: [...new Set([...state.unavailable, ...ids])] }).best;
  const change = spare ? spare.total - best.total : 0;
  const cost = !spare ? '' : change ? say(` Itu ${rupiah.format(Math.abs(change))} lebih ${change > 0 ? 'mahal' : 'murah'} dari draf sekarang.`, ` That is ${rupiah.format(Math.abs(change))} ${change > 0 ? 'more' : 'less'} than the current draft.`) : say(' Totalnya sama dengan draf sekarang.', ' The total is the same as the current draft.');
  return `${say(`Draf sekarang membeli dari ${goalVendorNames(best)}.`, `The current draft buys from ${goalVendorNames(best)}.`)}${goalBackupText(state, ids)}${cost} ${say(`Kalau ${names(ids)} memang tidak bisa memasok, tulis “${names(ids.slice(0, 1))} habis” dan drafnya kususun ulang.`, `If ${names(ids)} cannot supply you, write “${names(ids.slice(0, 1))} is sold out” and I will replan the draft.`)}`;
}

const goalExplainRules = {
  id: /\b(?:jelas(?:kan|in)|terang(?:kan|in)|jabar(?:kan|in)|cerita(?:kan|in)|urai(?:kan|in))\b[^.?!]*\b(?:draf|draft|rencana)(?: belanja)?(?:nya|ku|mu)?\b|\b(?:maksud|arti|isi)(?:nya)? (?:dari )?(?:draf|draft|rencana)(?: belanja)?(?:nya)?(?: ini| itu)?(?: apa)?\b|\b(?:draf|draft|rencana)(?: belanja)?(?:nya)?(?: ini| itu)? (?:maksud|arti|isi)nya\b/i,
  en: /\b(?:explain|describe|(?:walk|talk) (?:me|us|them|someone) through)\b[^.?!]*\b(?:draft|(?:shopping )?plan)\b|\bwhat (?:does|is) (?:this|the|my) (?:draft|(?:shopping )?plan)(?: actually)? (?:mean|say|about)\b/i,
  other: /\b(?:kenapa|mengapa|why|cara|gimana|bagaimana|how|opsi|options?|ongkir|delivery|harga|prices?|cadangan|backup|kalau|kalo|jika|if|anggaran|budget|klien|client|customers?|pelanggan|bedanya|difference|berubah|changes?|langkah|steps?)\b/i
};

// Penjelasan draf ditulis dari angka yang sudah dihitung: kekurangan, jumlah beli, biaya, lalu jadwal.
function goalExplainAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  if (!goalExplainRules[say('id', 'en')].test(text) || goalExplainRules.other.test(text) || dishes.length || ingredients.length || /\d/.test(text) || goalNamedSuppliers(text).length) return '';
  const { rows, needs, best } = goalDiscussionData(state);
  if (!rows.length) return '';
  const total = goalTotalPortions(state.cart);
  if (!needs.length && !goalUnchecked(rows).length) return say(`Pesanannya ${number.format(total)} porsi dan stok dapurmu sudah cukup untuk semuanya, jadi tidak ada yang perlu dibeli.`, `The order is ${countOf(total, 'portion')} and your kitchen stock covers all of it, so there is nothing to buy.`);
  if (!best) return goalNextStep(state);
  const bought = goalBoughtAmounts(best);
  const items = Object.entries(bought).map(([ingredient, amount]) => ({ ingredient, amount }));
  const list = (entries) => entries.length > 4 ? listText([...entries.slice(0, 3).map(({ ingredient, amount }) => amountOf(amount, pantry[ingredient])), say(`${entries.length - 3} bahan lain`, countOf(entries.length - 3, 'other ingredient'))]) : listText(entries.map(({ ingredient, amount }) => amountOf(amount, pantry[ingredient])));
  const rounded = needs.some(({ ingredient, amount }) => bought[ingredient] > amount);
  const early = goalMinutes({ arrival: state.deadline }) - goalMinutes(best);
  const rest = state.budget - best.total;
  return say(`Pesanannya ${number.format(total)} porsi, dan stok dapurmu kurang ${list(needs)}. Draf ini membeli ${list(items)} dari ${goalVendorNames(best)}${rounded ? ', sedikit lebih banyak karena dijual per kemasan' : ''}.`, `The order is ${countOf(total, 'portion')}, and your kitchen is short ${list(needs)}. This draft buys ${list(items)} from ${goalVendorNames(best)}${rounded ? ', slightly more because it is sold in packs' : ''}.`)
    + say(` Totalnya ${rupiah.format(best.total)} termasuk ongkir ${rupiah.format(best.delivery)}${rest ? `, jadi anggaranmu sisa ${rupiah.format(rest)}` : ', pas dengan anggaranmu'}. Semuanya tiba ${goalArrival(best)}, ${early ? `${goalSpan(early)} sebelum batas` : 'tepat di batas'}. Belum ada yang dipesan sampai kamu sendiri yang memesan.`, ` It costs ${rupiah.format(best.total)} including ${rupiah.format(best.delivery)} for delivery${rest ? `, leaving ${rupiah.format(rest)} of your budget` : ', exactly your budget'}. Everything arrives at ${goalArrival(best)}, ${early ? `${goalSpan(early)} before the deadline` : 'right at the deadline'}. Nothing is ordered until you order it yourself.`)
    + goalEstimateNote(state, rows);
}

// Risiko pemasok dibaca dari jeda waktu, cadangan, dan stok yang belum dicek. Keandalan pemasok memang tidak tercatat.
function goalRiskAnswer(text, state) {
  const named = goalNamedSuppliers(text);
  if (!(goalRiskRules[say('id', 'en')].test(text) || (named.length && goalRiskRules.delay.test(text))) || goalRiskRules.other.test(text) || goalMentions(text).dishes.length || /\d/.test(text)) return '';
  const { rows, needs, plan, best } = goalDiscussionData(state);
  if (!rows.length) return '';
  const unknown = goalUnchecked(rows);
  const stock = unknown.length ? say(` Stok ${listText(unknown)} belum dicek, jadi jumlah belanjanya masih bisa berubah.`, ` The stock of ${listText(unknown)} has not been checked, so the amounts to buy can still change.`) : '';
  if (!needs.length) return stock ? stock.trim() : say('Tidak ada belanja, jadi tidak ada risiko dari pemasok. Pastikan saja angka stok di aplikasi sama dengan yang ada di dapur.', 'There is nothing to buy, so there is no supplier risk. Just make sure the stock in the app matches what is in the kitchen.');
  const [supplier] = named;
  const option = supplier && !best?.supplierIds.includes(supplier.id) ? plan?.withinBudget.find(({ supplierIds }) => supplierIds.includes(supplier.id)) : best;
  if (!option) return supplier ? '' : stock.trim();
  const ids = supplier ? [supplier.id] : option.supplierIds;
  const vendor = listText(ids.map((id) => purchaseSuppliers.find((item) => item.id === id).name));
  const arrival = ids.map((id) => purchaseSuppliers.find((item) => item.id === id).arrival).sort().at(-1);
  const spare = goalMinutes({ arrival: state.deadline }) - goalMinutes({ arrival });
  const time = spare ? say(`${vendor} tiba ${clockTime(arrival)}, ${spare > 60 ? '' : 'hanya '}${goalSpan(spare)} sebelum batas ${clockTime(state.deadline)}. Kalau terlambat lebih dari itu, bahannya melewati batas.`, `${vendor} arrives at ${clockTime(arrival)}, ${spare > 60 ? '' : 'only '}${goalSpan(spare)} before the ${clockTime(state.deadline)} deadline. A longer delay would miss it.`)
    : say(`${vendor} tiba tepat di batas ${clockTime(state.deadline)}, jadi tidak ada jeda kalau terlambat.`, `${vendor} arrives right at the ${clockTime(state.deadline)} deadline, so there is no room for a delay.`);
  const backup = goalBackupText(state, ids);
  return `${time}${backup}${stock} ${say(`StokSiap tidak punya data keandalan pemasok, jadi pastikan dulu ke pemasoknya. Kalau ternyata habis, tulis “${purchaseSuppliers.find(({ id }) => id === ids[0]).name} habis” supaya drafnya disusun ulang.`,
    `StokSiap has no data on supplier reliability, so confirm with the supplier first. If it turns out to be sold out, write “${purchaseSuppliers.find(({ id }) => id === ids[0]).name} is sold out” to replan the draft.`)}`;
}

// Perubahan jumlah tamu dalam pesan, misalnya "tamunya nambah 10" atau "10 people cancel".
function goalGuestShift(text) {
  const [more, fewer] = isEnglish() ? [/\b(?:more|extra|additional|another)\b/i, /\b(?:fewer|less|cancel(?:s|l?ed|l?ing)?|drop(?:s|ped)? out|(?:not|n['’]t) (?:come|coming|attend|attending|make it|show(?:ing)? up)|no[- ]shows?)\b/i]
    : [/\b(?:(?:ber|ke)?tambah(?:an)?|nambah|ekstra)\b|\b\d+ (?:orang|tamu|undangan|peserta) lagi\b|\blagi \d+ (?:orang|tamu|undangan|peserta)\b/i, /\b(?:batal|berkurang|(?:tidak|nggak|gak|ga|enggak) (?:jadi|bisa|datang|hadir|ikut)|mundur|absen)\b/i];
  const numbers = text.match(/\d+(?:[.,]\d+)*/g) ?? [];
  const people = isEnglish() ? /\b(\d{1,4}) (?:(?:more|extra|additional|fewer|less) )?(?:guests?|people|persons?|attendees|visitors|participants)\b|\b(?:guests?|people)\b[^\d.?!]{0,20}\b(\d{1,4})\b/i
    : /\b(\d{1,4}) (?:orang|tamu|undangan|peserta)\b|\b(?:tamu|undangan|peserta|orang)(?:nya)?\b[^\d.?!]{0,20}\b(\d{1,4})\b/i;
  const found = people.exec(text);
  const count = Number(found?.[1] ?? found?.[2] ?? 0);
  if (numbers.length !== 1 || !count || /\b(?:jadi|menjadi|total|sampai|to) \d/i.test(text)) return null;
  const operation = fewer.test(text) ? 'subtract' : more.test(text) ? 'add' : '';
  return operation ? { count, operation } : null;
}

// "Kalau tamunya nambah 10 orang gimana?" dihitung untuk setiap menu di pesanan, karena menunya belum dipilih.
function goalGuestAnswer(text, state) {
  const shift = goalGuestShift(text);
  const { dishes, ingredients } = goalMentions(text);
  if (!shift || !/[?]|\b(?:kalau|kalo|jika|andai(?:kan)?|seandainya|if|gimana|bagaimana|suppose)\b/i.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length) return '';
  const { count, operation } = shift;
  const total = goalTotalPortions(state.cart);
  if (!total) return '';
  const adding = operation === 'add';
  const active = menus.filter(({ id }) => state.cart[id] && (adding || state.cart[id] >= count)).toSorted((one, other) => state.cart[other.id] - state.cart[one.id]);
  if (!active.length || (!adding && count >= total)) return '';
  const lead = adding ? say(`Kalau setiap orang mendapat satu porsi, ${number.format(count)} tamu tambahan berarti ${number.format(count)} porsi lagi, jadi ${number.format(total + count)} porsi.`, `If everyone gets one portion, ${countOf(count, 'more guest')} means ${countOf(count, 'more portion')}, ${number.format(total + count)} in total.`)
    : say(`Kalau setiap orang mendapat satu porsi, ${number.format(count)} tamu batal berarti ${number.format(count)} porsi lebih sedikit, jadi ${number.format(total - count)} porsi.`, `If everyone gets one portion, ${countOf(count, 'fewer guest')} means ${countOf(count, 'fewer portion')}, ${number.format(total - count)} in total.`);
  const command = (menu) => adding ? say(`Tambah ${count} ${menu.name}`, `Add ${count} ${menu.en}`) : say(`Kurangi ${count} ${menu.name}`, `Remove ${count} ${menu.en}`);
  const now = goalDiscussionData(state);
  if (!now.ready) return `${lead} ${say(`Pilih menunya, misalnya “${command(active[0])}”.`, `Choose the dish, for example “${command(active[0])}”.`)}`;
  const current = now.best ?? now.plan?.cheapestOnTime;
  const result = (menu) => {
    const cart = Object.fromEntries(Object.entries({ ...state.cart, [menu.id]: state.cart[menu.id] + (adding ? count : -count) }).filter(([, portions]) => portions));
    const { needs, plan, best, ready } = goalReplanned(state, { cart, priority: state.priority });
    if (!needs.length && ready) return { menu, cost: 0, text: say('stok cukup, tidak perlu belanja', 'stock covers it, nothing to buy') };
    if (best) return { menu, cost: best.total, text: say(`total ${rupiah.format(best.total)}, tiba ${goalArrival(best)}`, `${rupiah.format(best.total)} in total, arriving at ${goalArrival(best)}`) };
    const cheapest = plan?.cheapestOnTime;
    return { menu, cost: cheapest?.total ?? Infinity, text: cheapest ? say(`total ${rupiah.format(cheapest.total)}, ${rupiah.format(cheapest.total - state.budget)} di atas anggaran`, `${rupiah.format(cheapest.total)} in total, ${rupiah.format(cheapest.total - state.budget)} over the budget`)
      : say('belum ada pemasok yang bisa menutupnya tepat waktu', 'no supplier can cover it on time') };
  };
  // Yang paling murah didahulukan, dan contoh perintahnya memakai menu itu.
  const results = active.map(result).toSorted((one, other) => one.cost === other.cost ? 0 : one.cost - other.cost).slice(0, 5);
  const lines = results.map(({ menu, text: outcome }) => `• ${adding ? '+' : '−'}${count} ${menuName(menu)}: ${outcome}`);
  const [{ menu: example }] = results;
  const today = current ? say(` Totalnya sekarang ${rupiah.format(current.total)}. Hasilnya tergantung menunya:`, ` The total is now ${rupiah.format(current.total)}. The result depends on the dish:`) : say(' Hasilnya tergantung menunya:', ' The result depends on the dish:');
  // Opsi yang dipilih sendiri dilepas begitu pesanan berubah, jadi hitungannya memakai opsi bawaan.
  const reset = now.best && now.best !== now.plan.withinBudget[0] ? state.priority === 'arrival' ? say(' Setelah pesanan berubah, draf kembali ke opsi yang tiba paling awal.', ' Once the order changes, the draft goes back to the earliest option.') : say(' Setelah pesanan berubah, draf kembali ke opsi termurah.', ' Once the order changes, the draft goes back to the cheapest option.') : '';
  return `${lead}${today}\n${lines.join('\n')}\n${say(`Ini baru hitungan, pesananmu belum berubah. Tulis misalnya “${command(example)}” untuk menerapkannya.`, `This is only a calculation. Your order has not changed. Write, for example, “${command(example)}” to apply it.`)}${reset}${goalEstimateNote(state, now.rows)}`;
}

// "Berapa sisa stok setelah pesanan ini?" memakai stok tercatat ditambah belanja di draf.
function goalLeftoverAnswer(text, state) {
  const after = isEnglish() ? /\b(?:after|once)\b/i : /\b(?:setelah|sesudah|sehabis|seusai|usai)\b/i;
  const left = isEnglish() ? /\b(?:left(?: ?overs?)?|remain(?:s|ing)?|almost (?:gone|out|empty)|run(?:ning|s)? (?:out|low)|used up|gone)\b/i : /\b(?:sisa|tersisa|menyisakan|habis|menipis|tinggal)(?:nya)?\b/i;
  const about = isEnglish() ? /\b(?:stock|ingredients?|kitchen|pantry|how much|what)\b/i : /\b(?:stok|bahan|persediaan|dapur|berapa|apa)(?:nya|ku)?\b/i;
  const { dishes, ingredients } = goalMentions(text);
  // "Beras sisa berapa?" bisa berarti stok sekarang atau setelah pesanan, jadi keduanya disebut.
  const both = !after.test(text) && ingredients.length > 0 && (isEnglish() ? /\bleft ?overs?\b/i : /\bsisa(?:nya)?\b[^.?!]*\bberapa\b|\bberapa\b[^.?!]*\bsisa(?:nya)?\b/i).test(text);
  if (!(both || after.test(text)) || !left.test(text) || !(about.test(text) || ingredients.length) || dishes.length || /\d/.test(text) || goalMoneyTopic.test(text) || goalNamedSuppliers(text).length || /\b(?:kalau|kalo|jika|if)\b/i.test(text)) return '';
  const { rows, best } = goalDiscussionData(state);
  if (!rows.length) return '';
  const named = goalUnique(ingredients);
  const chosen = rows.filter(({ id }) => !named.length || named.includes(id));
  const bought = best ? goalBoughtAmounts(best) : {};
  const known = chosen.filter(({ available }) => available !== null).map((row) => {
    const supply = row.available + (bought[row.id] || 0);
    return { row, rest: Math.max(0, supply - row.required), supply };
  }).toSorted((one, other) => one.rest / (one.supply || 1) - other.rest / (other.supply || 1));
  if (!known.length) return chosen.length ? say(`Stok ${listText(goalUnchecked(chosen))} belum dicek, jadi sisanya belum bisa dihitung.`, `The stock of ${listText(goalUnchecked(chosen))} has not been checked, so I cannot work out what is left.`) : '';
  const few = !named.length && (isEnglish() ? /\balmost\b|\blow\b|\brun(?:ning|s)? out\b|\bgone\b/i : /\b(?:habis|menipis|tinggal)\b/i).test(text);
  const amounts = known.slice(0, few ? 4 : known.length).map(({ row, rest }) => rest ? amountOf(rest, row) : say(`${itemInText(row)} habis`, `no ${itemInText(row)}`));
  const today = both ? say(`Stok sekarang ${listText(known.map(({ row }) => amountOf(row.available, row)))}. `, `You have ${listText(known.map(({ row }) => amountOf(row.available, row)))} in stock now. `) : '';
  const lead = today + (best ? say('Setelah pesanan ini dan belanja di draf, ', 'After this order and the shopping in the draft, ') : say('Setelah pesanan ini, ', 'After this order, '));
  const lacking = best ? [] : chosen.filter(({ shortage }) => shortage).map((row) => amountOf(row.shortage, row));
  const short = lacking.length ? say(` Belum termasuk yang masih kurang: ${listText(lacking)}.`, ` You are still short of ${listText(lacking)}.`) : '';
  const unknown = goalUnchecked(chosen);
  return `${lead}${few ? say(`yang paling sedikit tersisa ${listText(amounts)}.`, `the lowest stock would be ${listText(amounts)}.`) : say(`sisanya ${listText(amounts)}.`, `you would have ${listText(amounts)} left.`)}${short}${
    unknown.length ? say(` Stok ${listText(unknown)} belum dicek.`, ` The stock of ${listText(unknown)} has not been checked.`) : ''}`;
}

// "Rencana ini sudah bagus belum?" dinilai dari batas yang diisi pengguna, bukan dari perasaan Groq.
const goalPlanCheck = {
  id: /\b(?:rencana|draf|belanjaan|pilihan|hitungan)(?:nya|ku|mu)?\b[^.?!]*\b(?:bagus|oke|ok|aman|benar|bener|tepat|optimal|terbaik|beres|pas|masuk akal|memenuhi|siap)\b|^(?:(?:apa(?:kah)?|jadi|terus|nah)[, ]+)*(?:ini|semua(?:nya)?|sudah|udah|pesanan(?:nya| ini)) (?:(?:sudah|udah|semua(?:nya)?|ini) )*(?:bagus|oke|ok|aman|benar|bener|optimal|beres|siap)\b|\bada\b[^.?!]*\b(?:masalah|yang salah|yang kurang pas|kesalahan)\b[^.?!]*\b(?:rencana|draf|belanja|pesanan)|\b(?:rencana|draf|pesanan)(?:nya| ini)?\b[^.?!]*\bada (?:masalah|yang salah)\b|\bmenurut(?:mu| kamu)\b[^.?!]*\b(?:rencana|draf)|\b(?:bisa|boleh|layak|siap)\b[^.?!]*\b(?:di)?(?:setujui|menyetujui)\b|\bsebelum (?:(?:aku|saya|kami|kita|ku) ?)?(?:disetujui|menyetujui|setuju)\b/i,
  en: /\b(?:is|are|does|do|will|would)\b[^.?!]*\b(?:plan|draft|shopping list)\b[^.?!]*\b(?:good|ok(?:ay)?|fine|safe|right|correct|optimal|best|ready|solid|reasonable|make sense|meets?)\b|\b(?:plan|draft)\b[^.?!]*\b(?:good|ok(?:ay)?|fine|safe|right|correct|optimal|ready)\b[^.?!]*\?|^(?:(?:so|and|ok|okay)[, ]+)*is (?:this|it|everything|all of (?:this|it)|this (?:plan|draft|order)) (?:(?:any|all|really|the) )*(?:good|ok(?:ay)?|fine|safe|right|correct|ready|optimal|best)(?: (?:enough|to go|now|one|choice|option|plan))*[ ?!.]*$|\b(?:any|anything|something|a)\b[^.?!]*\b(?:problems?|issues?|wrong|mistakes?|errors?)\b[^.?!]*\b(?:with|in|about)\b[^.?!]*\b(?:plan|draft|order|this)\b|\bwhat do you think (?:of|about)\b[^.?!]*\b(?:plan|draft|order|this)\b|\b(?:can|should|may|could) i (?:now |already |just )?approve\b|\bready (?:to|for) approv|\bbefore (?:i )?approv/i,
  other: /\b(?:alergi|halal|vegetarian|vegan|sehat|gizi|anak|rasa|enak|allerg\w*|health\w*|kids?|children|tast\w*|spicy|pedas|app|aplikasi|website|offline|simpan|tersimpan|saved?|share|kenapa|mengapa|why|cara|how|kalau|kalo|jika|if|klien|pelanggan|clients?|customers?|tombol|button|kemarin|yesterday|chat|obrolan|lewat|via|through|di sini|here)\b/i
};

function goalPlanCheckAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  if (!goalPlanCheck[say('id', 'en')].test(text) || goalPlanCheck.other.test(text) || dishes.length || ingredients.length || /\d/.test(text) || goalNamedSuppliers(text).length) return '';
  const { rows, plan, best } = goalDiscussionData(state);
  if (!best || goalUnchecked(rows).length) return goalNextStep(state);
  const early = goalMinutes({ arrival: state.deadline }) - goalMinutes(best);
  const cheapest = plan.withinBudget.every(({ total }) => total >= best.total);
  const earliest = plan.withinBudget.every((option) => goalMinutes(option) >= goalMinutes(best));
  const rank = plan.withinBudget.length < 2 ? say(' Ini satu-satunya opsi yang memenuhi batas itu.', ' It is the only option that meets those limits.')
    : cheapest && earliest ? say(' Tidak ada opsi lain yang lebih murah atau tiba lebih awal.', ' No other option is cheaper or arrives earlier.')
      : cheapest ? say(' Ini opsi termurah, tetapi ada opsi lain yang tiba lebih awal.', ' It is the cheapest option, but another one arrives earlier.')
        : earliest ? say(' Ini opsi yang tiba paling awal, tetapi ada opsi lain yang lebih murah.', ' It arrives the earliest, but another option is cheaper.') : say(' Ada opsi lain yang lebih murah atau tiba lebih awal.', ' Other options are cheaper or arrive earlier.');
  return say(`Sudah memenuhi batasmu: total ${rupiah.format(best.total)} dari ${goalVendorNames(best)}, ${best.total === state.budget ? 'pas dengan' : 'di bawah'} anggaran ${rupiah.format(state.budget)}, dan tiba ${goalArrival(best)}${early ? `, ${goalSpan(early)} sebelum batas` : ', tepat di batas'}. Semua bahan yang kurang ada di draf.${rank} Sebelum klik tombol Setujui draf, pastikan stok di aplikasi sama dengan yang ada di dapur.`,
    `It meets your limits: ${rupiah.format(best.total)} in total from ${goalVendorNames(best)}, ${best.total === state.budget ? 'exactly' : 'within'} the ${rupiah.format(state.budget)} budget, arriving at ${goalArrival(best)}${early ? `, ${goalSpan(early)} before the deadline` : ', right at the deadline'}. Every missing ingredient is in the draft.${rank} Before you click the Approve draft button, make sure the stock in the app matches what is in the kitchen.`);
}

// Biaya draf dirinci per bahan. Ongkir dihitung sebagai satu bagian.
function goalCostParts(option) {
  const costs = {};
  for (const { ingredient, cost } of option.lines) costs[ingredient] = (costs[ingredient] || 0) + cost;
  const bought = goalBoughtAmounts(option);
  return Object.entries(costs).map(([id, cost]) => ({ id, cost, label: amountOf(bought[id], pantry[id]) })).concat({ id: '', cost: option.delivery, label: say('ongkir', 'delivery') }).toSorted((one, other) => other.cost - one.cost);
}

const goalCostShare = {
  id: /\b(?:biaya|pengeluaran|belanja(?:an)?|(?:di)?beli|uang|bahan|bagian|ongkos|komponen|barang)(?:nya|ku)?\b[^.?!]*\b(?:paling (?:boros|besar|mahal|banyak|tinggi|menguras)|ter(?:besar|mahal|banyak|boros))(?:nya)?\b|\b(?:paling (?:boros|besar|mahal|menguras)|ter(?:besar|mahal|boros))(?:nya)?\b[^.?!]*\b(?:biaya|pengeluaran|belanja(?:an)?|uang|bahan|bagian|ongkos|komponen|barang|apa)\b|\buang(?:nya|ku)?\b[^.?!]*\b(?:habis|dipakai|pergi|lari)\b[^.?!]*\b(?:apa|mana)\b|\brinci(?:an|kan)(?:nya)? (?:biaya|belanja|total|pengeluaran)(?:nya)?\b|\bpaling (?:banyak )?(?:makan|menghabiskan|ngabisin|menyedot|menyerap|menguras) (?:biaya|uang|duit|budget|anggaran|ongkos)(?:nya)?\b|\b(?:bikin|membuat|buat) (?:total|belanja(?:an)?|biaya|draf)(?:nya)? (?:jadi |paling )?(?:mahal|besar|tinggi|boros)\b/i,
  en: /\b(?:biggest|largest|highest|most expensive|priciest|most wasteful|costliest)\b[^.?!]*\b(?:costs?|expenses?|spend(?:ing)?|ingredients?|parts?|items?|purchases?|things?)\b|\b(?:ingredients?|parts?|items?|things?|what)\b[^.?!]*\b(?:costs? (?:me |us )?(?:the )?most|most (?:expensive|wasteful|costly))\b|\bwhere (?:does|is|did)\b[^.?!]*\bmoney (?:go|going|spent)\b|\b(?:cost|price|total) breakdown\b|\bbreak (?:it|(?:the )?(?:cost|total)s?) down\b/i,
  other: /\b(?:stok|stock|menu|dish(?:es)?|resep|recipes?|punya|have|pemasok|suppliers?|opsi|options?|porsi|portions?|sisa|left|pakai|use[sd]?|ongkir|delivery|kalau|kalo|jika|if)\b|\bbahan\b(?![^.?!]*\b(?:biaya|uang|mahal|boros|menguras)\b)[^.?!]*\bpaling banyak\b/i
};

function goalCostShareAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  return !goalCostShare[say('id', 'en')].test(text) || goalCostShare.other.test(text) || dishes.length || ingredients.length || /\d/.test(text) || goalNamedSuppliers(text).length ? '' : goalCostShareText(state);
}

function goalCostShareText(state) {
  const { rows, best } = goalDiscussionData(state);
  if (!best) return '';
  const [first, ...others] = goalCostParts(best);
  const shown = others.slice(0, others.length > 5 ? 4 : 5).map(({ label, cost }) => `${label} ${rupiah.format(cost)}`);
  const hidden = others.slice(shown.length);
  if (hidden.length) shown.push(say(`${hidden.length} bagian lain ${rupiah.format(hidden.reduce((sum, { cost }) => sum + cost, 0))}`, `${hidden.length} other parts ${rupiah.format(hidden.reduce((sum, { cost }) => sum + cost, 0))}`));
  return say(`Di draf ini yang terbesar ${first.label}, ${rupiah.format(first.cost)}. Sisanya ${listText(shown)}, jadi totalnya ${rupiah.format(best.total)}.`,
    `The biggest part of this draft is ${first.label}, ${rupiah.format(first.cost)}. The rest is ${listText(shown)}, which makes ${rupiah.format(best.total)} in total.`) + goalEstimateNote(state, rows);
}

// "Rp33.000 itu untuk apa?" dicocokkan dengan angka di draf.
function goalMoneyMeaningAnswer(text, state) {
  const asked = isEnglish() ? /\b(?:what(?:['’]s| is| are| does| do)|why|where (?:does|do))\b/i : /\b(?:untuk apa|buat apa|dari mana|apa itu|itu apa|kenapa|mengapa|kok)\b/i;
  const values = [...new Set(goalMoneyValues(text))];
  const { dishes, ingredients } = goalMentions(text);
  if (!asked.test(text) || values.length !== 1 || dishes.length || ingredients.length || goalNamedSuppliers(text).length || /\b(?:kalau|kalo|jika|if|naik|turun|berubah|lebih|jual|up|down|more|less|changed?|sell|opsi|options?|orang|people)\b/i.test(text)) return '';
  const { plan, best } = goalDiscussionData(state);
  if (!best) return '';
  const [value] = values;
  const amount = rupiah.format(value);
  const items = goalCostParts(best).filter(({ id }) => id);
  const list = listText(items.slice(0, 6).map(({ label, cost }) => `${label} ${rupiah.format(cost)}`)) + (items.length > 6 ? say(', dan lainnya', ', and more') : '');
  if (value === best.total) return say(`${amount} itu total belanja di draf: ${rupiah.format(best.subtotal)} untuk bahan dan ${rupiah.format(best.delivery)} untuk ongkir dari ${goalVendorNames(best)}.`, `${amount} is the shopping total in the draft: ${rupiah.format(best.subtotal)} for ingredients and ${rupiah.format(best.delivery)} for delivery from ${goalVendorNames(best)}.`);
  if (value === best.subtotal) return say(`${amount} itu harga bahan di draf: ${list}. Ongkir ${rupiah.format(best.delivery)} dihitung terpisah, jadi totalnya ${rupiah.format(best.total)}.`, `${amount} is the cost of the ingredients in the draft: ${list}. Delivery is a separate ${rupiah.format(best.delivery)}, so the total is ${rupiah.format(best.total)}.`);
  if (value === best.delivery) return say(`${amount} itu ongkir dari ${goalVendorNames(best)}. Ongkir tiap pemasok tetap berapa pun jumlah belanjanya. Total ${rupiah.format(best.total)} sudah termasuk ongkir ini.`, `${amount} is the delivery fee from ${goalVendorNames(best)}. Each supplier charges a fixed fee however much you buy. The total of ${rupiah.format(best.total)} already includes it.`);
  if (value === state.budget - best.total) return say(`${amount} itu sisa anggaran: ${rupiah.format(state.budget)} dikurangi total belanja ${rupiah.format(best.total)}.`, `${amount} is what is left of the budget: ${rupiah.format(state.budget)} minus the shopping total of ${rupiah.format(best.total)}.`);
  if (value === state.budget) return say(`${amount} itu anggaran maksimal yang kamu isi. Draf ini memakai ${rupiah.format(best.total)}.`, `${amount} is the maximum budget you set. This draft uses ${rupiah.format(best.total)}.`);
  const item = items.find(({ cost }) => cost === value);
  if (item) return say(`${amount} itu harga ${item.label} di draf.`, `${amount} is the cost of ${item.label} in the draft.`);
  if (/\b(?:porsi|portions?|serving|omzet|untung|profit|gaji|dp|deposit|bayar(?:an)?|pay|paid|charge)\b/i.test(text)) return '';
  const option = plan.withinBudget.find(({ total }) => total === value);
  if (option) return say(`${amount} itu total Opsi ${plan.withinBudget.indexOf(option) + 1} (${goalVendorNames(option)}), bukan draf sekarang. Draf ini ${rupiah.format(best.total)} dari ${goalVendorNames(best)}.`, `${amount} is the total of Option ${plan.withinBudget.indexOf(option) + 1} (${goalVendorNames(option)}), not of the current draft. This draft costs ${rupiah.format(best.total)} from ${goalVendorNames(best)}.`);
  const offers = purchaseSuppliers.flatMap(({ name, offers: prices }) => Object.entries(prices).filter(([, [, price]]) => price === value).map(([id, [size]]) => say(`${amountOf(size, pantry[id])} di ${name}`, `${amountOf(size, pantry[id])} at ${name}`)));
  return offers.length ? say(`${amount} itu harga satu kemasan ${listText(offers.slice(0, 3))}.`, `${amount} is the price of one pack: ${listText(offers.slice(0, 3))}.`)
    : say(`Angka ${amount} tidak ada di draf sekarang. ${goalCostShareText(state)}`, `${amount} does not appear in the current draft. ${goalCostShareText(state)}`);
}

// "Berapa sisa uangku?" dan "aku harus bayar berapa?" dijawab dari total draf. Tagihan untuk klien bukan data StokSiap.
const goalPurse = {
  id: { asked: /[?]|\bberapa\b/i, left: /\b(?:sisa|tersisa|kembali)(?:nya)?\b[^.?!]*\b(?:uang|duit|dana|modal)(?:ku|nya|kita|kami)?\b|\b(?:uang|duit|dana|modal)(?:ku|nya|kita|kami)?\b[^.?!]*\b(?:sisa|tersisa|kembali)(?:nya)?\b|\bkembalian(?:nya|ku)?\b/i,
    pay: /\bberapa\b[^.?!]*\b(?:bayar|(?:ku|di|mem)bayar|pengeluaran(?:nya|ku)?)\b|\b(?:bayar|(?:ku|di|mem)bayar|habis|modal|pengeluaran|keluar(?:in|kan)?(?: (?:uang|duit|dana))?)(?:nya|ku)? (?:total(?:nya)? )?berapa\b/i },
  en: { asked: /[?]|\b(?:how much|any|what)\b/i, left: /\b(?:money|cash)\b[^.?!]*\b(?:left(?: ?over)?|remain(?:s|ing)?)\b|\b(?:left ?over|remaining|spare) (?:money|cash)\b|\bhow much change\b(?! (?:is|was|did|has|in|to|of)\b)|\bhow much (?:more |else )?can (?:i|we)(?: still)? spend\b/i,
    pay: /\bhow much\b[^.?!]*\b(?:pay(?:ing)?|spend(?:ing)?|spent|cash)\b|\b(?:how much|what) (?:is|does|will|would)\b[^.?!]*\b(?:everything|it all|all of (?:it|this))\b/i },
  other: /\d|\b(?:klien|pelanggan|customers?|pembeli|clients?|buyers?|tamu|orang|guests?|people|persons?|jual|sell|gaji|karyawan|staff|kurir|ongkir|ongkos|delivery|shipping|porsi|portions?|per|opsi|options?|pilihan|stok|stock|bahan|ingredients?|barang|pemasok|suppliers?|kalau|kalo|jika|if|kemarin|yesterday|pajak|tax(?:es)?|dp|deposit|lama|jam|menit|waktu|time|kali|hari|days?|hours?|minutes?)(?:nya|ku)?\b/i
};

function goalPurseAnswer(text, state) {
  const rules = goalPurse[say('id', 'en')];
  const left = rules.left.test(text);
  const { dishes, ingredients } = goalMentions(text);
  if (!rules.asked.test(text) || !(left || rules.pay.test(text)) || goalPurse.other.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length) return '';
  const { rows, needs, best } = goalDiscussionData(state);
  const amount = rupiah.format(state.budget ?? 0);
  if (rows.length && !needs.length && !goalUnchecked(rows).length) {
    if (!left) return say('Tidak ada yang perlu dibayar. Stokmu sudah cukup untuk semua porsi di pesanan ini.', 'Nothing to pay. Your stock already covers every portion in this order.');
    return state.budget === null ? '' : say(`Anggaranmu masih utuh, ${amount}, karena stokmu sudah cukup untuk pesanan ini.`, `Your budget of ${amount} is untouched, because your stock already covers this order.`);
  }
  if (!best) return goalNextStep(state);
  const total = rupiah.format(best.total);
  const rest = rupiah.format(state.budget - best.total);
  return (left ? say(`Sisa ${rest}: anggaran ${amount} dikurangi total belanja ${total} dari ${goalVendorNames(best)}.`, `${rest} is left: the budget of ${amount} minus the shopping total of ${total} from ${goalVendorNames(best)}.`)
    : say(`${total} untuk belanja dari ${goalVendorNames(best)}: bahan ${rupiah.format(best.subtotal)} dan ongkir ${rupiah.format(best.delivery)}. Anggaranmu masih sisa ${rest}. StokSiap tidak memproses pembayaran.`,
      `${total} for the shopping from ${goalVendorNames(best)}: ${rupiah.format(best.subtotal)} for ingredients and ${rupiah.format(best.delivery)} for delivery. That leaves ${rest} of your budget. StokSiap does not process payments.`)) + goalEstimateNote(state, rows);
}

// Tanpa belanja, kekurangan dihitung sebagai porsi yang masih bisa dibuat dari stok.
function goalNoShoppingAnswer(text, state) {
  const asked = isEnglish() ? /\b(?:if|without)\b[^.?!]*\b(?:(?:do|did)(?:n['’]?t| not) (?:shop|buy|purchase)|shopping|buying|buy nothing)\b/i
    : /\b(?:kalau|kalo|jika)\b[^.?!]*\b(?:(?:tidak|nggak|gak|ga|enggak) (?:jadi |usah |perlu )?|tanpa )(?:belanja|beli|membeli)\b|^tanpa (?:belanja|beli)\b/i;
  const { dishes, ingredients } = goalMentions(text);
  if (!asked.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length || /\d|\b(?:berapa|how (?:many|much)|menu apa|what (?:can|else|dish(?:es)?)|which)\b/i.test(text)) return '';
  const rows = planIngredients(state.cart, state.stock);
  if (!rows.length) return '';
  const unknown = goalUnchecked(rows);
  const short = rows.filter(({ shortage }) => shortage);
  const note = unknown.length ? say(` Stok ${listText(unknown)} belum dicek, jadi belum bisa dipastikan.`, ` The stock of ${listText(unknown)} has not been checked, so I cannot be sure yet.`) : '';
  if (!short.length) return unknown.length ? note.trim() : say('Tidak masalah. Stokmu sudah cukup untuk semua porsi di pesanan ini.', 'That is fine. Your stock already covers every portion in this order.');
  const parts = short.flatMap((row) => {
    const using = menus.filter(({ id, recipe }) => state.cart[id] && recipe[row.id]);
    if (new Set(using.map(({ recipe }) => recipe[row.id])).size > 1) return [];
    const all = using.reduce((sum, { id }) => sum + state.cart[id], 0);
    return [say(`${itemInText(row)} cukup untuk ${number.format(Math.floor(row.available / using[0].recipe[row.id]))} dari ${number.format(all)} porsi ${listText(using.map(menuName))}`,
      `${itemInText(row)} for ${number.format(Math.floor(row.available / using[0].recipe[row.id]))} of the ${number.format(all)} portions of ${listText(using.map(menuName))}`)];
  });
  const amounts = listText(short.map((row) => amountOf(row.shortage, row)));
  const reach = parts.length && parts.length === short.length && parts.length <= 3 ? say(` Stok ${parts.join('; ')}.`, ` You have enough ${parts.join('; ')}.`) : '';
  return say(`Tanpa belanja, pesanan ini belum bisa dibuat semuanya karena kurang ${amounts}.${reach}`, `Without shopping, you cannot make the whole order because you are short of ${amounts}.${reach}`) + note;
}

const goalUnitPrice = ([size, price], item) => Math.round(price / size * item.factor);
const goalOfferSize = ([size], item) => size === item.factor ? unitName(item.unit) : sizeText(size, item);

// Harga satu bahan di semua pemasok, dibandingkan per satuan karena ukuran kemasannya berbeda.
function goalPriceAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  const [id, other] = goalUnique(ingredients);
  const named = goalNamedSuppliers(text);
  const price = (isEnglish() ? /\b(?:prices?|costs?|how much (?:is|are|does|do|for)|cheap(?:er|est)?|(?:less|more|most|least) expensive)\b/i : /\b(?:harga|murah|mahal|termurah|termahal)(?:nya)?\b/i).test(text);
  const sells = (isEnglish() ? /\b(?:sells?|selling|carr(?:y|ies)|who has|(?:has|have)\b[^.?!]*\bin stock|available (?:at|from)|where (?:can|do|should) (?:i|we) (?:buy|get|find))\b/i : /\b(?:(?:men)?jual|dijual|punya stok|menyediakan|di ?mana (?:bisa |aku bisa )?(?:beli|dapat)|beli (?:di|dari) mana)(?:nya)?\b/i).test(text);
  const here = named.length === 1 && (isEnglish() ? /\bhow much\b/i : /\bberapa\b/i).test(text) && !/\b(?:stok|stock|perlu|butuh|kurang|beli|buy|need|short|left|sisa|have|kg|kilo)\b/i.test(text);
  if (!id || other || dishes.length || !(price || sells || here) || /\d|\b(?:kenapa|mengapa|why|kalau|kalo|jika|if|total|draf|draft|opsi|options?|punyaku|stokku|my stock|do i have)\b/i.test(text)) return '';
  const item = pantry[id];
  const offers = purchaseSuppliers.flatMap((supplier) => supplier.offers[id] ? [{ supplier, offer: supplier.offers[id], unit: goalUnitPrice(supplier.offers[id], item) }] : []).toSorted((one, next) => one.unit - next.unit);
  const late = ({ supplier }) => Boolean(state.deadline && supplier.arrival > state.deadline);
  const gone = ({ supplier }) => state.unavailable.includes(supplier.id);
  const status = (entry) => gone(entry) ? say(', sedang ditandai habis', ', marked as sold out') : late(entry) ? say(', lewat dari batas tiba', ', after the arrival deadline') : '';
  const per = say(`per ${unitName(item.unit)}`, `per ${unitName(item.unit).replace(/s$/, '')}`);
  const rate = ({ offer, unit }) => `${rupiah.format(offer[1])} per ${goalOfferSize(offer, item)}${offer[0] === item.factor ? '' : ` (${rupiah.format(unit)} ${per})`}`;
  const note = say('Harga ini belum termasuk ongkir.', 'These prices do not include delivery.');
  if (named.length === 1) {
    const entry = offers.find(({ supplier }) => supplier.id === named[0].id);
    if (!entry) return say(`${named[0].name} tidak menjual ${itemInText(item)}. Yang menjualnya ${listText(offers.map(({ supplier }) => supplier.name))}.`, `${named[0].name} does not sell ${itemInText(item)}. ${listText(offers.map(({ supplier }) => supplier.name))} ${offers.length > 1 ? 'do' : 'does'}.`);
    return say(`${sells && !price ? 'Ya. ' : ''}${named[0].name} menjual ${itemInText(item)} ${rate(entry)}, ongkir ${rupiah.format(named[0].fee)}, tiba ${goalArrival(named[0])}${status(entry)}.`,
      `${sells && !price ? 'Yes. ' : ''}${named[0].name} sells ${itemInText(item)} for ${rate(entry)}, delivery ${rupiah.format(named[0].fee)}, arriving at ${goalArrival(named[0])}${status(entry)}.`);
  }
  const shown = named.length ? offers.filter(({ supplier }) => named.some((one) => one.id === supplier.id)) : offers;
  if (!shown.length) return '';
  const usable = shown.find((entry) => !late(entry) && !gone(entry));
  const lead = sells && !price ? shown.length === purchaseSuppliers.length ? say(`Semua pemasok menjual ${itemInText(item)}.`, `Every supplier sells ${itemInText(item)}.`) : say(`Yang menjual ${itemInText(item)}: ${listText(shown.map(({ supplier }) => supplier.name))}.`, `${itemName(item)}: sold by ${listText(shown.map(({ supplier }) => supplier.name))}.`)
    : usable === shown[0] || !usable ? say(`${itemName(item)} termurah ada di ${shown[0].supplier.name}, ${rupiah.format(shown[0].unit)} ${per}.`, `The cheapest ${itemInText(item)} ${/s$/.test(itemInText(item)) ? 'are' : 'is'} at ${shown[0].supplier.name}, ${rupiah.format(shown[0].unit)} ${per}.`)
      : say(`${itemName(item)} termurah ada di ${shown[0].supplier.name}, tetapi ${gone(shown[0]) ? 'pemasok itu ditandai habis' : `tibanya ${goalArrival(shown[0].supplier)}, lewat dari batas`}. Yang bisa dipakai dan paling murah ${usable.supplier.name}, ${rupiah.format(usable.unit)} ${per}.`,
        `The cheapest ${itemInText(item)} ${/s$/.test(itemInText(item)) ? 'are' : 'is'} at ${shown[0].supplier.name}, but ${gone(shown[0]) ? 'that supplier is marked as sold out' : `it arrives at ${goalArrival(shown[0].supplier)}, after the deadline`}. The cheapest you can use is ${usable.supplier.name}, ${rupiah.format(usable.unit)} ${per}.`);
  return `${lead}\n${shown.map((entry) => `• ${entry.supplier.name}: ${rate(entry)}${status(entry)}`).join('\n')}\n${note}`;
}

// "Pasar Pagi jual apa saja?" dan pertanyaan ongkir dibaca dari data pemasok simulasi.
function goalSupplierFactsAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  const named = goalNamedSuppliers(text);
  if (dishes.length || ingredients.length || /\b(?:kalau|kalo|jika|if|opsi|options?|total|dan ongkir|bandingkan|compare)\b/i.test(text)) return '';
  const catalog = isEnglish() ? /\bwhat\b[^.?!]*\b(?:sells?|carr(?:y|ies)|offers?|have|buy)\b/i : /\b(?:jual(?:an)?|menjual|dijual|menyediakan|sedia)(?:nya)?\b[^.?!]*\bapa\b|\bapa\b[^.?!]*\b(?:(?:di)?jual(?:an)?|menjual|menyediakan|dibeli)\b/i;
  if (named.length === 1 && catalog.test(text)) {
    const [{ name, offers }] = named;
    const [sold, absent] = [true, false].map((has) => goalStockIds.filter((id) => Object.hasOwn(offers, id) === has).map((id) => itemInText(pantry[id])));
    return say(`${name} menjual ${listText(sold)}.${absent.length ? ` Yang tidak dijual ${listText(absent)}.` : ' Itu semua bahan yang dipakai di katalog.'}`,
      `${name} sells ${listText(sold)}.${absent.length ? ` It does not sell ${goalEither(absent)}.` : ' That is every ingredient used in the catalog.'}`);
  }
  const fee = isEnglish() ? /\b(?:delivery|shipping)\b/i : /\b(?:ongkir|ongkos kirim|biaya kirim)(?:nya)?\b/i;
  const ranking = isEnglish() ? /\b(?:cheap(?:est|er)|lowest|which|who|each|every|all)\b/i : /\b(?:(?:paling|lebih) murah|termurah|(?:di ?)?mana|siapa|tiap|setiap|semua|masing-masing)\b/i;
  if (!fee.test(text) || /\d|\b(?:tiba|datang|jam|kapan|when|time|arriv\w*|gratis|free|kenapa|why)\b/i.test(text) || !(named.length || ranking.test(text))) return '';
  const shown = (named.length ? named : purchaseSuppliers).toSorted((one, other) => one.fee - other.fee);
  const fixed = say('Ongkirnya tetap berapa pun jumlah belanjanya.', 'The fee is fixed however much you buy.');
  const late = ({ arrival }) => state.deadline && arrival > state.deadline ? say(` (tiba ${goalArrival({ arrival })}, lewat batas)`, ` (arrives at ${goalArrival({ arrival })}, after the deadline)`) : '';
  return named.length === 1 ? say(`Ongkir ${named[0].name} ${rupiah.format(named[0].fee)}. ${fixed}`, `Delivery from ${named[0].name} is ${rupiah.format(named[0].fee)}. ${fixed}`)
    : say(`Ongkir termurah ${shown[0].name}, ${rupiah.format(shown[0].fee)}${late(shown[0])}. Lainnya ${listText(shown.slice(1).map((supplier) => `${supplier.name} ${rupiah.format(supplier.fee)}${late(supplier)}`))}. ${fixed}`,
      `The cheapest delivery is ${shown[0].name}, ${rupiah.format(shown[0].fee)}${late(shown[0])}. The others are ${listText(shown.slice(1).map((supplier) => `${supplier.name} ${rupiah.format(supplier.fee)}${late(supplier)}`))}. ${fixed}`);
}

// "Bahan apa saja yang aku punya?" menampilkan stok yang tercatat, bukan daftar belanja.
function goalStockListAnswer(text, state) {
  const asked = isEnglish() ? /\bwhat\b[^.?!]*\b(?:do|have) (?:i|we)\b[^.?!]*\b(?:have|got|in stock|left)\b|\bwhat(?:['’]s| is) (?:(?:currently|left) )?in (?:my |the |our )?(?:stock|kitchen|pantry)\b|\b(?:show|list|tell)\b[^.?!]*\b(?:my|the|our|all)\b[^.?!]*\bstock\b|\bwhat stock\b/i
    : /\b(?:bahan|stok|persediaan)(?:ku|nya)?\b[^.?!]*\bapa(?: saja| aja)?\b[^.?!]*\b(?:(?:ku|aku |saya |kami |kita )?punya(?:i)?|ada|tersedia|tersisa|paling (?:banyak|sedikit))\b|\bapa(?: saja| aja)?\b[^.?!]*\b(?:stok|persediaan)(?:ku|nya)?\b|\b(?:tampilkan|lihat|sebutkan|daftar|semua) (?:semua )?stok(?:ku|nya)?\b|\bstok(?:ku|nya)? (?:apa(?: saja| aja)|sekarang apa|semua(?:nya)?)\b/i;
  const { dishes, ingredients } = goalMentions(text);
  if (!asked.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length || /\d|\b(?:beli|belanja|kurang|perlu|butuh|simpan|tersimpan|pemasok|supplier|menu|masak|setelah|sesudah|kalau|jika|habis|(?:di|ter)?pakai|digunakan|buy|need|short|missing|suppliers?|dish(?:es)?|cook|make|after|if|options?|saved?|used?|using)\b/i.test(text)) return '';
  const known = goalStockIds.filter((id) => state.stock[id] !== null);
  const unknown = goalStockIds.filter((id) => state.stock[id] === null).map((id) => itemInText(pantry[id]));
  if (!known.length) return say('Belum ada stok yang tercatat. Isi angkanya di tab Stok, atau tulis di sini, misalnya “stok beras 4 kg”.', 'No stock is recorded yet. Enter the amounts in the Stock tab, or write them here, for example “rice stock 4 kg”.');
  const waiting = unknown.length ? say(` Yang belum dicek ${listText(unknown)}.`, ` Not checked yet: ${listText(unknown)}.`) : '';
  const least = /\bpaling sedikit\b|\bleast\b/i.test(text);
  if (least || /\bpaling banyak\b|\bthe most\b/i.test(text)) {
    // Berat dan volume bisa diurutkan bersama, sedangkan butir dan lembar tidak.
    const measured = known.filter((id) => pantry[id].factor > 1).toSorted((one, other) => (state.stock[other] - state.stock[one]) * (least ? -1 : 1)).slice(0, 3);
    const counted = known.filter((id) => pantry[id].factor === 1);
    return say(`Stok yang paling ${least ? 'sedikit' : 'banyak'} ${listText(measured.map((id) => amountOf(state.stock[id], pantry[id])))}.`, `You have the ${least ? 'least' : 'most'} of ${listText(measured.map((id) => itemInText(pantry[id])))}: ${listText(measured.map((id) => sizeText(state.stock[id], pantry[id])))}.`)
      + (counted.length ? say(` Yang dihitung per buah: ${listText(counted.map((id) => amountOf(state.stock[id], pantry[id])))}.`, ` Counted by piece: ${listText(counted.map((id) => amountOf(state.stock[id], pantry[id])))}.`) : '') + waiting;
  }
  return say(`Stok yang tercatat: ${listText(known.map((id) => amountOf(state.stock[id], pantry[id])))}.`, `The recorded stock: ${listText(known.map((id) => amountOf(state.stock[id], pantry[id])))}.`) + waiting;
}

function goalServingAnswer(text, state) {
  const asked = isEnglish() ? /\bhow many (?:people|guests|persons)\b[^.?!]*\b(?:feed|serve|enough|cover|eat|for)\b|\b(?:enough|serves?|feeds?)\b[^.?!]*\bhow many (?:people|guests|persons)\b/i
    : /\b(?:cukup|buat|untuk|melayani|memberi makan)\b[^.?!]*\bberapa (?:orang|tamu|undangan)\b|\bberapa (?:orang|tamu|undangan)\b[^.?!]*\b(?:cukup|dapat|kebagian|makan)\b/i;
  const total = goalTotalPortions(state.cart);
  if (!asked.test(text) || !total || /\d|\b(?:stok|stock|anggaran|budget|kalau|jika|if|per)\b/i.test(text) || goalMentions(text).dishes.length || goalMentions(text).ingredients.length) return '';
  const boxes = goalKindTotal(state.cart, 'Nasi kotak');
  const people = (count) => say(`${number.format(count)} orang`, countOf(count, 'person', 'people'));
  return say(`Pesanan ini ${number.format(total)} porsi, jadi cukup untuk ${people(total)} kalau setiap orang mendapat satu porsi.`, `This order has ${countOf(total, 'portion')}, so it is enough for ${people(total)} if everyone gets one.`)
    + (boxes && boxes < total ? say(` Kalau setiap orang perlu satu nasi kotak, cukup untuk ${people(boxes)}.`, ` If everyone needs a rice box, it is enough for ${people(boxes)}.`) : '');
}

// "Menu mana yang sebaiknya dikurangi?" memakai pengurangan porsi terkecil yang menurunkan total.
function goalDishCostAnswer(text, state) {
  const asked = isEnglish() ? /\b(?:which|what)\b[^.?!]*\b(?:dish(?:es)?|menus?|meals?)\b[^.?!]*\b(?:(?:should|could|can|do|would) (?:i|we|you) (?:reduce|cut|drop|remove|lower|trim)|(?:is|are|would be|will be)(?: the)? (?:easiest|best|simplest|safest|smartest|most sensible) to (?:reduce|cut|drop|remove|lower|trim)|(?:makes?|drives?|raises?|increases?|pushes?)\b[^.?!]*\b(?:cost|total|price|bill|shopping))\b/i
    : /\bmenu\b[^.?!]*\b(?:(?:di)?kurangi|dipangkas|dihapus)\b|\bmenu\b[^.?!]*\b(?:bikin|membuat|buat|menyebabkan|paling pengaruh|berpengaruh)\b[^.?!]*\b(?:biaya|total|harga|belanja|mahal|naik|boros)/i;
  const { dishes, ingredients } = goalMentions(text);
  if (!asked.test(text) || !/[?]|\b(?:mana|apa|which|what)\b/i.test(text) || dishes.length || ingredients.length || /\d|\b(?:kalau|kalo|jika|if|sudah|udah|tadi)\b/i.test(text)) return '';
  const data = goalDiscussionData(state);
  if (!data.needs.length || !data.ready) return '';
  const { current, base, lighter } = goalSavings(state, data);
  if (!current) return '';
  const uses = data.needs.slice(0, 4).map(({ ingredient }) => say(`${itemInText(pantry[ingredient])} (dipakai ${listText(menus.filter(({ id, recipe }) => state.cart[id] && recipe[ingredient]).map(menuName))})`, `${itemInText(pantry[ingredient])} (used in ${listText(menus.filter(({ id, recipe }) => state.cart[id] && recipe[ingredient]).map(menuName))})`));
  if (data.needs.length > 4) uses.push(say(`${data.needs.length - 4} bahan lain`, countOf(data.needs.length - 4, 'other ingredient')));
  const lead = data.best ? say(`Belanja di draf ini untuk ${listText(uses)}.`, `The shopping in this draft is for ${listText(uses)}.`) : say(`Yang perlu dibeli ${listText(uses)}.`, `You need to buy ${listText(uses)}.`);
  if (!lighter) return `${lead} ${say('Mengurangi sampai sepertiga porsi satu menu belum menurunkan totalnya.', 'Cutting up to a third of any one dish does not lower the total.')}`;
  const { menu, count, total } = lighter;
  return `${lead} ${say(`Yang paling berpengaruh ${menu.name}: kurangi ${count} porsi dan totalnya ${total ? `menjadi ${rupiah.format(total)}` : 'nol karena tidak perlu belanja'}, hemat ${rupiah.format(base - total)}. Kalau klien setuju, tulis “Kurangi ${count} ${menu.name}”.`,
    `${menu.en} matters most: cut ${countOf(count, 'portion')} and ${total ? `the total becomes ${rupiah.format(total)}` : 'there is nothing to buy'}, saving ${rupiah.format(base - total)}. If the client agrees, write “Remove ${count} ${menu.en}”.`)}`;
}

// "Kenapa ada 3 opsi?" dan "Boleh ganti pemasok?" menampilkan pilihan beserta perintahnya.
function goalOptionListAnswer(text, state) {
  const [why, change] = isEnglish() ? [/\bwhy\b[^.?!]*\b(?:are|is|have|see|get)\b[^.?!]*\b(?:options|choices)\b/i, /\b(?:can|could|may|how (?:do|can)|is it possible)\b[^.?!]*\b(?:change|switch|use|pick|choose|swap)\b[^.?!]*\b(?:(?:the|a|an|another|other|different) )+(?:suppliers?|options?|vendors?)\b/i]
    : [/\b(?:kenapa|mengapa|kok)\b[^.?!]*\bada\b[^.?!]*\bopsi\b/i, /\b(?:bisa|boleh|gimana|bagaimana|cara)(?:kah)?\b[^.?!]*\b(?:ganti|pindah|ubah|tukar|pilih|pakai)\b[^.?!]*\b(?:pemasok|supplier|opsi)(?:nya)?(?: lain)?\b/i];
  if (!(why.test(text) || change.test(text)) || goalNamedSuppliers(text).length || /\b(?:opsi|option) \d|\b(?:sendiri|own|baru|new|kalau|if|habis|sold)\b/i.test(text) || goalMentions(text).dishes.length) return '';
  const { plan, best } = goalDiscussionData(state);
  if (!best) return '';
  const { withinBudget: options } = plan;
  const lines = options.slice(0, 4).map((option, index) => `• ${say('Opsi', 'Option')} ${index + 1} (${goalVendorNames(option)}): ${say(`${rupiah.format(option.total)}, tiba ${goalArrival(option)}`, `${rupiah.format(option.total)}, arrives at ${goalArrival(option)}`)}${option === best ? say(', dipakai di draf', ', used in the draft') : ''}`);
  const spare = options.findIndex((option) => option !== best) + 1;
  if (!spare) return say(`Saat ini hanya ${goalVendorNames(best)} yang memenuhi anggaran dan batas tiba, jadi belum ada pilihan lain. Naikkan anggaran atau undurkan batas tiba untuk membuka opsi baru.`, `Right now only ${goalVendorNames(best)} meets the budget and the deadline, so there is no other choice. Raise the budget or move the deadline to open up more options.`);
  const lead = why.test(text) ? say(`Ada ${options.length} kombinasi pemasok yang menutup semua kekurangan dalam anggaran dan batas tiba:`, `There are ${options.length} supplier combinations that cover everything within the budget and deadline:`) : say('Bisa. Pilihan yang memenuhi batasmu:', 'Yes. These options meet your limits:');
  return `${lead}\n${lines.join('\n')}\n${say(`Untuk mengganti, tulis misalnya “Pakai opsi ${spare}”.`, `To switch, write for example “Use option ${spare}”.`)}`;
}

// "Kenapa beli 2 kg beras?" dan "Bisa beli 1,25 kg saja?" dijawab dari kekurangan dan ukuran kemasan.
const goalPackRules = {
  id: { why: /\b(?:kenapa|mengapa|kok)\b[^.?!]*\b(?:(?:di|mem)?beli(?:nya)?|belanja(?:nya)?|kelebihan|berlebih(?:an)?|lebih(?:nya)?|kebanyakan|sisa(?:nya)?|dibulatkan)\b/i, extra: /\b(?:kelebihan|berlebih(?:an)?|lebih(?:nya)?|kebanyakan|sisa(?:nya)?|dibulatkan)\b/i,
    exact: /\b(?:bisa|boleh|dapat)\b[^.?!]*\b(?:beli|dibeli|pesan)\b/i },
  en: { why: /\bwhy\b[^.?!]*\b(?:buy(?:ing)?|bought|order(?:ing)?|purchas(?:e|ing)|too much|extra|more than|left ?over|surplus|round(?:ed)?)\b/i, extra: /\b(?:too much|extra|more than|left ?over|surplus|round(?:ed)?)\b/i,
    exact: /\b(?:can|could|may)\b[^.?!]*\b(?:buy|get|order|purchase)\b/i },
  other: /\b(?:kalau|kalo|jika|if|opsi|options?|mahal|murah|expensive|cheap(?:er)?|pricey|kemarin|yesterday)\b/i
};

function goalPackAnswer(text, state) {
  const rules = goalPackRules[say('id', 'en')];
  const { dishes, ingredients } = goalMentions(text);
  const [id, other] = goalUnique(ingredients);
  const amounts = goalAmountValues(text);
  const exact = amounts.length === 1 && rules.exact.test(text);
  if (!(exact || (rules.why.test(text) && (id || amounts.length || rules.extra.test(text)))) || dishes.length || other || goalMoneyValues(text).length || goalNamedSuppliers(text).length || goalPackRules.other.test(text)) return '';
  const { rows, needs, plan, best } = goalDiscussionData(state);
  if (!best) return '';
  const bought = goalBoughtAmounts(best);
  const rowOf = (ingredient) => rows.find((row) => row.id === ingredient);
  if (id && !bought[id]) {
    const row = rowOf(id);
    return !row ? say(`Pesanan ini tidak memakai ${itemInText(pantry[id])}, jadi draf tidak membelinya.`, `This order does not use any ${itemInText(pantry[id])}, so the draft does not buy it.`)
      : say(`Draf ini tidak membeli ${itemInText(row)}. Pesanan perlu ${sizeText(row.required, row)} dan stoknya ${sizeText(row.available, row)}, jadi sudah cukup.`, `This draft does not buy any ${itemInText(row)}. The order needs ${sizeText(row.required, row)} and you have ${sizeText(row.available, row)}, which is enough.`);
  }
  const items = needs.filter(({ ingredient, amount }) => id ? ingredient === id : amounts.length ? amounts.some((value) => value === amount || value === bought[ingredient]) : bought[ingredient] > amount);
  if (!items.length) return '';
  const packsOf = (ingredient) => listText(best.lines.filter((line) => line.ingredient === ingredient).map((line) => say(`${line.packs} × ${sizeText(line.packSize, pantry[ingredient])} dari ${goalVendorNames({ supplierIds: [line.supplierId] })}`, `${line.packs} × ${sizeText(line.packSize, pantry[ingredient])} from ${goalVendorNames({ supplierIds: [line.supplierId] })}`)));
  if (items.length > 1) return `${say('Bahan dijual per kemasan, jadi jumlahnya dibulatkan ke atas:', 'Ingredients are sold in packs, so the amounts are rounded up:')}\n${items.map(({ ingredient, amount }) => {
    const item = pantry[ingredient];
    const extra = bought[ingredient] - amount;
    return say(`• ${item.name}: kurang ${sizeText(amount, item)}, dibeli ${packsOf(ingredient)}${extra ? `, lebih ${sizeText(extra, item)}` : ''}`, `• ${itemName(item)}: ${sizeText(amount, item)} short, buying ${packsOf(ingredient)}${extra ? `, ${sizeText(extra, item)} extra` : ''}`);
  }).join('\n')}\n${say('Lebihnya tetap ada di stok setelah pesanan ini.', 'Anything extra stays in stock after this order.')}${goalEstimateNote(state, rows)}`;
  const [{ ingredient, amount }] = items;
  const item = pantry[ingredient];
  const row = rowOf(ingredient);
  const total = bought[ingredient];
  const extra = total - amount;
  const amountIn = (option) => goalBoughtAmounts(option)[ingredient];
  const [wanted] = amounts;
  const price = (option) => option.total === best.total ? '' : say(`, ${rupiah.format(Math.abs(option.total - best.total))} lebih ${option.total > best.total ? 'mahal' : 'murah'}`, `, ${rupiah.format(Math.abs(option.total - best.total))} ${option.total > best.total ? 'more' : 'less'}`);
  const match = exact && wanted !== total && plan.withinBudget.find((option) => amountIn(option) === wanted);
  if (match) return say(`Bisa. Opsi ${plan.withinBudget.indexOf(match) + 1}, ${goalVendorNames(match)}, membeli ${itemInText(item)} ${sizeText(wanted, item)}. Totalnya ${rupiah.format(match.total)}${price(match)}. Tulis “Pakai opsi ${plan.withinBudget.indexOf(match) + 1}” untuk memakainya.`,
    `Yes. Option ${plan.withinBudget.indexOf(match) + 1}, ${goalVendorNames(match)}, buys ${amountOf(wanted, item)}. The total is ${rupiah.format(match.total)}${price(match)}. Write “Use option ${plan.withinBudget.indexOf(match) + 1}” to use it.`);
  const sizes = listText(purchaseSuppliers.filter(({ id: supplier, offers }) => offers[ingredient] && !state.unavailable.includes(supplier)).map(({ name, offers }) => say(`${sizeText(offers[ingredient][0], item)} di ${name}`, `${sizeText(offers[ingredient][0], item)} at ${name}`)));
  const lead = !exact ? '' : wanted === total ? say('Ya, draf ini memang membeli sebanyak itu. ', 'Yes, that is what this draft buys. ') : wanted < amount ? say(`${sizeText(wanted, item)} belum cukup. `, `${sizeText(wanted, item)} is not enough. `)
    : say(`Belum bisa pas ${sizeText(wanted, item)}, karena kemasannya ${sizes}. `, `Not exactly ${sizeText(wanted, item)}, because the packs are ${sizes}. `);
  const [leaner] = plan.withinBudget.filter((option) => amountIn(option) < total).toSorted((one, next) => amountIn(one) - amountIn(next) || one.total - next.total);
  const less = extra && leaner ? say(` Opsi ${plan.withinBudget.indexOf(leaner) + 1} hanya membeli ${sizeText(amountIn(leaner), item)}, dengan total ${rupiah.format(leaner.total)}${price(leaner)}.`, ` Option ${plan.withinBudget.indexOf(leaner) + 1} buys only ${sizeText(amountIn(leaner), item)}, for ${rupiah.format(leaner.total)} in total${price(leaner)}.`) : '';
  const sum = /^1 ×[^,]*$/.test(packsOf(ingredient)) ? '' : say(`, jadi ${sizeText(total, item)}`, `, ${sizeText(total, item)} in total`);
  return lead + say(`Pesanan ini perlu ${itemInText(item)} ${sizeText(row.required, item)}, sedangkan stoknya ${sizeText(row.available ?? 0, item)}, jadi kurang ${sizeText(amount, item)}. ${item.name} dijual per kemasan, dan draf membeli ${packsOf(ingredient)}${sum}.${extra ? ` Lebihnya ${sizeText(extra, item)} tetap ada di stok setelah pesanan ini.` : ''}`,
    `This order needs ${amountOf(row.required, item)} and you have ${sizeText(row.available ?? 0, item)}, so you are ${sizeText(amount, item)} short. ${itemName(item)} ${/s$/.test(itemInText(item)) ? 'are' : 'is'} sold in packs, and the draft buys ${packsOf(ingredient)}${sum}.${extra ? ` The extra ${sizeText(extra, item)} stays in stock after this order.` : ''}`) + less + goalEstimateNote(state, rows);
}

// "Apa yang harus dibeli?" menyebut kekurangan dan isi drafnya sekaligus.
function goalNeedsAnswer(text, state) {
  const asked = isEnglish() ? /\bwhat\b[^.?!]*\b(?:(?:do|should|must|am|are) (?:i|we)|needs?)\b[^.?!]*\b(?:buy|short|missing|purchase|lacking)\b|\b(?:which|what) ingredients?\b[^.?!]*\b(?:short|missing|buy|lacking|not enough)\b|\bshopping list\b|\bwhat(?:['’]re| (?:am|are)) (?:i|we) (?:buying|getting|purchasing|shopping for)\b|\bwhat(?:['’]s| is) (?:missing|short)\b|\bwhy (?:do|should|must) (?:i|we) (?:(?:need|have) to )?(?:buy|shop)\b/i
    : /\b(?:bahan|barang|stok)(?:nya)? (?:apa|mana)(?: (?:saja|aja))?(?: yang)?(?: (?:masih|harus|perlu|mesti|akan))* (?:kurang|(?:belum|tidak|nggak|gak|ga) cukup|(?:di|ku|aku |saya |kita |kami )?beli)\b|\bapa(?: (?:saja|aja))?(?: yang)?(?: (?:masih|harus|perlu|mesti))+ (?:kurang|(?:di|ku|aku |saya |kita |kami )?beli)\b|\bapa(?: (?:saja|aja))? yang (?:kurang|(?:di|ku)?beli)\b|\b(?:belanja|beli)(?:nya)? (?:bahan |barang )?apa(?: (?:saja|aja|doang))?\b(?! yang (?:paling|ter))|\byang (?:(?:harus|perlu|mesti|akan|mau|jadi) )*(?:di|ku)?beli(?:nya)? (?:itu |tuh )?(?:apa|mana)\b|\b(?:daftar|list) belanja(?:nya|ku|an)?\b|\b(?:kenapa|mengapa) (?:(?:aku|saya|kami|kita) )?(?:harus|perlu|mesti) (?:beli|belanja)\b/i;
  const { dishes, ingredients } = goalMentions(text);
  if (!asked.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length || /\d|\b(?:kalau|kalo|jika|if|setelah|sesudah|after|opsi|options?|kemarin|yesterday|simpan|saved?|csv|unduh|download|cetak|print|share|bagikan|kirim|send)\b/i.test(text)) return '';
  const { rows, needs, best } = goalDiscussionData(state);
  const unknown = goalUnchecked(rows);
  if (!rows.length || (unknown.length && !needs.length)) return goalNextStep(state);
  if (!needs.length) return say('Tidak ada. Stokmu sudah cukup untuk semua porsi di pesanan ini.', 'Nothing. Your stock already covers every portion in this order.');
  const lead = say(`Yang kurang ${goalAmountList(needs)}.`, `You are short of ${goalAmountList(needs)}.`);
  if (!best) return `${lead} ${goalNextStep(state)}`;
  const bought = listText(Object.entries(goalBoughtAmounts(best)).map(([id, amount]) => amountOf(amount, pantry[id])));
  return `${lead} ${say(`Karena dijual per kemasan, draf membeli ${bought} dari ${goalVendorNames(best)}. Totalnya ${rupiah.format(best.total)} termasuk ongkir, tiba ${goalArrival(best)}.`, `Because of pack sizes, the draft buys ${bought} from ${goalVendorNames(best)}. The total is ${rupiah.format(best.total)} including delivery, arriving at ${goalArrival(best)}.`)}${goalEstimateNote(state, rows)}`;
}

// "Kenapa pilih Pasar Pagi?" memakai prioritas belanja dan opsi pembandingnya.
const goalChoiceReason = {
  id: new RegExp(`\\b(?:kenapa|mengapa|kok|alasan(?:nya)?)\\b(?: (?:kamu|aku|agen(?:nya)?|draf(?:nya)?|stoksiap|harus|malah|jadi|yang))*(?: (?:(?:di|me)?pilih|memilih|dipakai|pakai|pake|memakai|(?:beli|belanja|dibeli)(?:nya)? (?:di|dari|ke)|dari|di|ke))?(?: (?:pemasok|supplier|opsi))? (?:${goalSupplierPattern}|(?:pemasok |supplier |opsi |yang )?(?:ini|itu))(?: (?:yang )?(?:di)?(?:pilih|pakai|rekomendasikan))?[ ?!.]*$`, 'i'),
  en: new RegExp(`\\bwhy\\b(?: (?:did|do|does|is|was|are|you|we|i|it|the|draft|agent|stoksiap|should))*(?: (?:choose|chose|chosen|pick(?:ed)?|us(?:e|ed|ing)|select(?:ed)?|recommend(?:ed)?|buy(?:ing)?|go(?:ing)?)(?: (?:from|with|at))?)? (?:${goalSupplierPattern}|(?:this|that) (?:supplier|option|one|vendor))(?: (?:chosen|picked|selected|used|recommended))?[ ?!.]*$`, 'i')
};

function goalChoiceAnswer(text, state) {
  if (!goalChoiceReason[say('id', 'en')].test(text)) return '';
  const [supplier, second] = goalNamedSuppliers(text);
  const { rows, plan, best } = goalDiscussionData(state);
  if (!best || second) return '';
  if (supplier && !best.supplierIds.includes(supplier.id)) {
    const compared = state.unavailable.includes(supplier.id) ? say(`Pemasok itu sedang ditandai habis. Yang dipakai ${goalVendorNames(best)}: ${goalTotalParts(best)}, tiba ${goalArrival(best)}.`, `That supplier is marked as sold out. The draft uses ${goalVendorNames(best)}: ${goalTotalParts(best)}, arriving at ${goalArrival(best)}.`)
      : goalCompareAnswer(say(`Bandingkan ${supplier.name}`, `Compare ${supplier.name}`), state);
    return compared && `${say(`Drafmu tidak membeli dari ${supplier.name}.`, `Your draft does not buy from ${supplier.name}.`)} ${compared}`;
  }
  const early = goalMinutes({ arrival: state.deadline }) - goalMinutes(best);
  const single = plan.withinBudget.length === 1;
  const reason = state.chosenOption ? say('karena kamu memilih opsi ini', 'because you chose this option') : single ? say('karena hanya ini yang masuk anggaran dan tepat waktu', 'because it is the only one within the budget and on time')
    : state.priority === 'arrival' ? say('karena tibanya paling awal di antara yang masuk anggaran', 'because it arrives the earliest among the options within the budget') : say('karena totalnya paling rendah di antara yang masuk anggaran dan tepat waktu', 'because it has the lowest total among the options within the budget and on time');
  const next = plan.withinBudget.find((option) => option !== best);
  const other = next ? say(` Pembandingnya ${goalVendorNames(next)}: ${rupiah.format(next.total)}, tiba ${goalArrival(next)}.`, ` The next one is ${goalVendorNames(next)}: ${rupiah.format(next.total)}, arriving at ${goalArrival(next)}.`) : '';
  const [later] = purchaseSuppliers.filter(({ id, arrival }) => arrival > state.deadline && !state.unavailable.includes(id)).flatMap((late) => {
    const { option } = goalSupplierAlone(goalDiscussionData(state).needs, late);
    return option && option.total < best.total ? [{ late, option }] : [];
  });
  const cheaper = later ? say(` ${later.late.name} lebih murah, ${rupiah.format(later.option.total)}, tetapi tiba ${goalArrival(later.late)}, lewat dari batas ${clockTime(state.deadline)}.`, ` ${later.late.name} is cheaper at ${rupiah.format(later.option.total)}, but it arrives at ${goalArrival(later.late)}, after the ${clockTime(state.deadline)} deadline.`) : '';
  return say(`${goalVendorNames(best)} dipakai ${reason}: ${goalTotalParts(best)}, tiba ${goalArrival(best)}${early ? `, ${goalSpan(early)} sebelum batas` : ', tepat di batas'}.`, `${goalVendorNames(best)} is used ${reason}: ${goalTotalParts(best)}, arriving at ${goalArrival(best)}${early ? `, ${goalSpan(early)} before the deadline` : ', right at the deadline'}.`) + other + cheaper + goalEstimateNote(state, rows);
}

// "Anggarannya cukup nggak?", "Minimal butuh berapa?", dan "Kalau anggarannya nggak dibatasi?"
const goalBudgetRules = {
  id: { about: /\b(?:anggaran|budget|uang|dana|modal)(?:nya|ku|mu)?\b/i, free: /\b(?:(?:nggak|gak|ga|tidak|enggak) (?:di)?(?:batas(?:i|an)?|terbatas)|tanpa (?:batas(?:an)? )?(?:anggaran|budget|batas)|tak terbatas|bebas|unlimited)\b/i,
    least: /\b(?:minimal|minimum|paling (?:sedikit|kecil|rendah)|terkecil|terendah)(?:nya)?\b|\bberapa (?:banyak |besar )?(?:anggaran|budget|uang|dana|modal)(?:nya)?\b[^.?!]*\b(?:cukup|perlu|butuh|(?:di)?(?:perlukan|butuhkan|siapkan))\b|\b(?:perlu|butuh|siapkan)\b[^.?!]*\b(?:anggaran|budget|uang|dana|modal)(?:nya)? berapa\b/i, tight: /\b(?:kalau|kalo|jika|misal(?:nya)?)\b[^.?!]*\b(?:kurang|mepet|pas-pasan|habis|(?:nggak|gak|ga|tidak|enggak|belum) (?:cukup|sampai|punya))\b/i, enough: /\b(?:cukup|masuk|melebihi|melewati|aman|muat|lewat|kurang)\b/i },
  en: { about: /\b(?:budget|money)\b/i, free: /\b(?:no|without(?: an?| any)?|unlimited|ignor(?:e|ing)|remove) (?:the )?(?:\w+ )?(?:budget|limits?)\b|\bunlimited\b/i,
    least: /\b(?:minimum|least|lowest|smallest)\b|\b(?:how much (?:budget|money)|what budget)\b[^.?!]*\b(?:needs?|needed|enough|requires?|required|should|must|have to)\b/i, tight: /\bif\b[^.?!]*(?:(?:\bnot\b|n['’]t\b)[^.?!]*\benough\b|\b(?:short|tight|too (?:low|small|little|tight)|runs? out)\b)/i, enough: /\b(?:enough|sufficient|within|over|exceed(?:s|ed|ing)?|fits?|cover)\b/i }
};

// Kebutuhan uang tetap bisa dihitung walau anggaran atau batas tibanya belum diisi.
function goalMoneyNeeded(state, { rows, needs }, lead = '', wanted = null) {
  if (!needs.length || (!state.estimateStock && goalUnchecked(rows).length)) return '';
  const [first] = goalReplanned(state, { budget: 100000000, deadline: state.deadline ?? '23:59' }).plan.withinBudget;
  if (!first) return '';
  const next = state.deadline === null ? say(`tiba ${goalArrival(first)}. Batas tibanya belum diisi, jadi angkanya bisa naik kalau bahannya perlu datang lebih awal. Tulis misalnya “tiba 07.00”.`, `arriving at ${goalArrival(first)}. No deadline is set yet, so it can go up if you need the ingredients earlier. Write, for example, “arrive by 7:00 a.m.”.`)
    : say(`supaya semua bahan tiba sebelum ${clockTime(state.deadline)}. Tulis “Anggaran Rp${number.format(Math.max(first.total, wanted ?? 0))}”${wanted >= first.total ? '' : ' atau lebih'} untuk membuat drafnya.`, `for everything to arrive before ${clockTime(state.deadline)}. Write “Budget Rp${number.format(Math.max(first.total, wanted ?? 0))}”${wanted >= first.total ? '' : ' or more'} to create the draft.`);
  return (wanted === null ? lead : wanted >= first.total ? say('Cukup. ', 'Yes. ') : say('Belum cukup. ', 'Not yet. ')) + say(`Belanjanya paling sedikit ${rupiah.format(first.total)}, dari ${goalVendorNames(first)}, ${next}`, `The shopping costs at least ${rupiah.format(first.total)}, from ${goalVendorNames(first)}, ${next}`) + goalEstimateNote(state, rows);
}

// Saat agen menanyakan anggaran atau batas tiba, balasan seperti "belum tahu, kira-kira berapa?" dijawab dengan angka patokannya.
const goalUnsure = {
  id: { any: /\b(?:(?:belum|nggak|gak|ga|tidak|tak|enggak|kurang) (?:tahu|tau|yakin|pasti|ada|punya|ditentukan|menentukan|nentuin|kepikiran)|gatau|bingung|terserah|bebas|menurut(?:mu| kamu| stoksiap)|saran(?:mu|nya)?|(?:tanpa|(?:nggak|gak|ga|tidak|tak) ada) batas(?:an|nya)?|se(?:murah|hemat|minim|irit|rendah)(?:-?(?:murah|hemat|minim|irit|rendah)nya)?|(?:yang )?penting (?:murah|hemat)|seadanya|secukupnya|sebaiknya|idealnya|enaknya|bagusnya|biasanya|umumnya)\b/i,
    budget: /\bberapa\b|\bpaling (?:murah|sedikit|hemat)\b/i, deadline: /\b(?:jam berapa|kapan|pukul berapa|paling (?:pagi|cepat|awal|lambat|telat)|pagi|siang|sore|malam|subuh|besok|secepatnya)\b/i,
    enough: /\b(?:cukup|bisa|masuk|aman|kurang|kalau|kalo|gimana|bagaimana)\b/i,
    other: { budget: /\b(?:ongkir|ongkos|porsi|stok|sisa|jam|pukul|kapan|tiba|orang|tamu|opsi|pilihan|menu|bahan|resep|kali|hari|lama|kemasan|pemasok|klien|jual|pesanan|pesan)(?:nya|ku|mu)?\b/i, deadline: /\b(?:ongkir|ongkos|porsi|stok|sisa|uang|anggaran|budget|biaya|harga|total|orang|tamu|opsi|menu|resep|pemasok|klien|masak|dimasak|jual|pesan|buka|tutup)(?:nya|ku|mu)?\b/i } },
  en: { any: /(?:\bnot|n['’]t) (?:\w+ )?(?:know|sure|certain|decided|have (?:one|a)|set)\b|\b(?:no idea|no clue|unsure|undecided|up to you|whatever|as (?:cheap|low|little) as possible|cheap(?:ly)?|unlimited|you (?:decide|choose|pick)|what do you (?:think|suggest|recommend)|(?:typical|normal|usual|reasonable|recommended)(?:ly)?|any(?:thing| amount| time)?|no (?:budget|deadline|limit))\b/i,
    budget: /\bhow much\b|\b(?:cheapest|minimum|least|lowest)\b/i, deadline: /\b(?:what time|when|how early|earliest|latest|early|morning|noon|afternoon|evening|dawn|tomorrow|asap|soon)\b/i,
    enough: /\b(?:enough|work|fine|ok(?:ay)?|sufficient|what (?:if|about)|how about|cover)\b/i,
    other: { budget: /\b(?:delivery|shipping|fees?|portions?|stock|left|time|arriv\w*|when|people|guests?|options?|choices?|menus?|dish(?:es)?|ingredients?|recipes?|packs?|suppliers?|clients?|sell|orders?)\b/i, deadline: /\b(?:delivery fee|shipping|fees?|portions?|stock|left|money|budget|costs?|price|total|people|guests?|options?|menus?|dish(?:es)?|recipes?|suppliers?|clients?|cook\w*|sell|orders?|open|close)\b/i } }
};

function goalUnsureAnswer({ written: text, message }, state) {
  const kind = state.awaiting?.kind;
  const rules = goalUnsure[say('id', 'en')];
  if (!['budget', 'deadline'].includes(kind) || state.pending || text.length > 90 || rules.other[kind].test(text) || readGoalReply(message, state.awaiting)?.update) return '';
  const { dishes, ingredients } = goalMentions(text);
  if (dishes.length || ingredients.length || goalNamedSuppliers(text).length) return '';
  // "60 ribu cukup?" dihitung dari angka yang ditanyakan.
  const amounts = kind === 'budget' && rules.enough.test(text) && /[?]|\b(?:nggak|gak|ga|kah|is|would|will|can|kalau|kalo)\b/i.test(text) ? [...message.matchAll(new RegExp(goalSaidMoney, 'gi'))].map(([amount]) => goalParseBudget(amount)) : [];
  if (amounts.length === 1 && amounts[0] >= 1000 && amounts[0] <= 100000000) return goalMoneyNeeded(state, goalDiscussionData(state), '', amounts[0]);
  if (/\d/.test(text) || !(rules.any.test(text) || rules[kind].test(text))) return '';
  if (kind === 'budget') return goalMoneyNeeded(state, goalDiscussionData(state));
  const times = [...purchaseSuppliers].filter(({ id }) => !state.unavailable.includes(id)).toSorted((one, other) => one.arrival.localeCompare(other.arrival));
  return times.length ? say(`Pakai jam paling lambat bahan harus ada di dapurmu. ${listText(times.map((supplier) => `${supplier.name} tiba ${goalArrival(supplier)}`))}. Tulis misalnya “tiba 07.00”.`,
    `Use the latest time the ingredients must be in your kitchen. ${listText(times.map((supplier) => `${supplier.name} arrives at ${goalArrival(supplier)}`))}. Write, for example, “arrive by 7:00 a.m.”.`) : '';
}

function goalBudgetAnswer(text, state) {
  const rules = goalBudgetRules[say('id', 'en')];
  const { dishes, ingredients } = goalMentions(text);
  const [free, least, tight, enough] = [rules.free, rules.least, rules.tight, rules.enough].map((rule) => rule.test(text));
  if (!rules.about.test(text) || !(free || least || tight || enough) || dishes.length || ingredients.length || goalNamedSuppliers(text).length || /\d|\b(?:porsi|portions?|tamu|orang|guests?|people|naikkan|turunkan|ubah|raise|lower|change|increase|sisa|left|opsi|pilihan|alternatif|lain(?:nya)?|options?|choices?|alternatives?|other|another)\b/i.test(text)
    || (!free && !tight && /\b(?:kalau|kalo|jika|if)\b/i.test(text)) || !/[?]|\b(?:apa(?:kah)?|berapa|gimana|bagaimana|nggak|gak|ga|belum|kalau|kalo|is|does|do|what|how|will|if)\b/i.test(text)) return '';
  const data = goalDiscussionData(state);
  const { rows, needs, plan, best } = data;
  if (rows.length && !needs.length && !goalUnchecked(rows).length) return say('Stokmu sudah cukup untuk pesanan ini, jadi anggarannya tidak terpakai.', 'Your stock already covers this order, so the budget is not needed.');
  const cheapest = [...(plan?.options ?? [])].toSorted((one, other) => one.total - other.total || goalMinutes(one) - goalMinutes(other))[0];
  if (!free && (state.budget === null || state.deadline === null)) {
    const needed = goalMoneyNeeded(state, data, least ? '' : state.budget === null ? say('Anggarannya belum diisi. ', 'No budget is set yet. ') : say(`Anggaranmu sekarang ${rupiah.format(state.budget)}. `, `Your budget is now ${rupiah.format(state.budget)}. `));
    if (needed) return needed;
  }
  if (!cheapest) return rows.length && state.budget !== null && state.deadline !== null && !goalUnchecked(rows).length ? '' : goalNextStep(state);
  const note = goalEstimateNote(state, rows);
  if (free) {
    const { best: open } = goalReplanned(state, { budget: 100000000, priority: state.priority });
    if (!open) return '';
    const first = state.priority === 'arrival' ? say('yang tiba paling awal', 'the earliest one') : say('yang termurah', 'the cheapest one');
    return (best && open.total === best.total && open.arrival === best.arrival ? say(`Hasilnya tetap sama. Tanpa batas anggaran, ${first} dan tepat waktu tetap ${goalVendorNames(open)}: ${rupiah.format(open.total)}, tiba ${goalArrival(open)}.`, `The result stays the same. Without a budget limit, ${first} that arrives on time is still ${goalVendorNames(open)}: ${rupiah.format(open.total)}, arriving at ${goalArrival(open)}.`)
      : say(`Tanpa batas anggaran, ${first} dan tepat waktu adalah ${goalVendorNames(open)}: ${rupiah.format(open.total)}, tiba ${goalArrival(open)}.${open.total > state.budget ? ` Itu ${rupiah.format(open.total - state.budget)} di atas anggaran sekarang. Tulis “Anggaran Rp${number.format(open.total)}” untuk memakainya.` : ''}`,
        `Without a budget limit, ${first} that arrives on time is ${goalVendorNames(open)}: ${rupiah.format(open.total)}, arriving at ${goalArrival(open)}.${open.total > state.budget ? ` That is ${rupiah.format(open.total - state.budget)} over the current budget. Write “Budget Rp${number.format(open.total)}” to use it.` : ''}`)) + note;
  }
  const short = !best && say(`Belum cukup. Yang termurah dan tepat waktu ${rupiah.format(cheapest.total)} dari ${goalVendorNames(cheapest)}, ${rupiah.format(cheapest.total - state.budget)} di atas anggaran ${rupiah.format(state.budget)}.`, `Not yet. The cheapest option that arrives on time is ${rupiah.format(cheapest.total)} from ${goalVendorNames(cheapest)}, ${rupiah.format(cheapest.total - state.budget)} over the ${rupiah.format(state.budget)} budget.`);
  if (tight || (short && !least)) {
    const tips = goalSavingTips(goalSavings(state, data), plan);
    const lead = short || say(`Sekarang masih cukup: draf ini ${rupiah.format(best.total)} dari anggaran ${rupiah.format(state.budget)}.`, `It is still enough now: this draft costs ${rupiah.format(best.total)} of the ${rupiah.format(state.budget)} budget.`);
    return lead + (tips.length ? (short ? say(' Yang bisa menurunkan totalnya:', ' What would bring the total down:') : say(' Kalau uangnya di bawah itu, yang bisa menurunkan totalnya:', ' If you have less than that, this would bring the total down:')) + goalTipList(tips) : say(' Dengan pesanan dan batas ini, belum ada cara yang lebih murah.', ' With this order and these limits, there is no cheaper way yet.')) + note;
  }
  if (least) return say(`Paling sedikit ${rupiah.format(cheapest.total)}, dari ${goalVendorNames(cheapest)}, supaya semua bahan tiba sebelum ${clockTime(state.deadline)}. Anggaranmu sekarang ${rupiah.format(state.budget)}.`, `At least ${rupiah.format(cheapest.total)}, from ${goalVendorNames(cheapest)}, for everything to arrive before ${clockTime(state.deadline)}. Your budget is now ${rupiah.format(state.budget)}.`) + note;
  return say(`Cukup. Total belanjanya ${rupiah.format(best.total)} termasuk ongkir, ${best.total === state.budget ? `pas dengan anggaran ${rupiah.format(state.budget)}` : `jadi masih sisa ${rupiah.format(state.budget - best.total)} dari anggaran ${rupiah.format(state.budget)}`}.`, `Yes. The shopping costs ${rupiah.format(best.total)} including delivery, ${best.total === state.budget ? `exactly the ${rupiah.format(state.budget)} budget` : `which leaves ${rupiah.format(state.budget - best.total)} of the ${rupiah.format(state.budget)} budget`}.`) + note;
}

// "Kenapa berasnya mahal?" dijelaskan dari harga per satuan dan jumlah kemasan di draf.
function goalDearAnswer(text, state) {
  const asked = isEnglish() ? /\bwhy\b[^.?!]*\b(?:expensive|pricey|costly|cost(?:s|ing)? (?:so|this|that) much|so much)\b/i : /\b(?:kenapa|mengapa|kok)\b[^.?!]*\bmahal(?:nya)?\b/i;
  const { dishes, ingredients } = goalMentions(text);
  const [id, other] = goalUnique(ingredients);
  if (!asked.test(text) || other || dishes.length || goalNamedSuppliers(text).length || /\d/.test(text)) return '';
  const { rows, needs, plan, best } = goalDiscussionData(state);
  if (!id) {
    if (!best || /\b(?:lebih|jadi|makin|tambah|menjadi|than|more|become|became|now|opsi|options?|kalau|kalo|jika|if)\b/i.test(text)) return '';
    if (/\b(?:ongkir|ongkos kirim|biaya kirim|delivery|shipping)(?:nya)?\b/i.test(text)) return say(`Ongkir ${goalVendorNames(best)} ${rupiah.format(best.delivery)}, tetap berapa pun jumlah belanjanya. Ongkir per pemasok: ${listText(purchaseSuppliers.map(({ name, fee }) => `${name} ${rupiah.format(fee)}`))}. Draf dipilih dari total bahan ditambah ongkir, bukan dari ongkirnya saja.`,
      `Delivery from ${goalVendorNames(best)} is ${rupiah.format(best.delivery)}, however much you buy. Fees per supplier: ${listText(purchaseSuppliers.map(({ name, fee }) => `${name} ${rupiah.format(fee)}`))}. The draft is picked by ingredients plus delivery, not by delivery alone.`);
    return goalCostShareText(state) + (plan.withinBudget.every(({ total }) => total >= best.total) ? say(' Ini sudah opsi termurah untuk batas sekarang.', ' This is already the cheapest option within the current limits.') : '')
      + say(' Tulis “Gimana biar lebih hemat?” untuk melihat cara menurunkannya.', ' Ask “How can I save money?” to see what would bring it down.');
  }
  const lines = best?.lines.filter(({ ingredient }) => ingredient === id) ?? [];
  if (!lines.length) return '';
  const item = pantry[id];
  const need = needs.find(({ ingredient }) => ingredient === id).amount;
  const amount = goalBoughtAmounts(best)[id];
  const cost = lines.reduce((sum, line) => sum + line.cost, 0);
  const per = say(`per ${unitName(item.unit)}`, `per ${unitName(item.unit).replace(/s$/, '')}`);
  const rates = listText(lines.map((line) => `${rupiah.format(goalUnitPrice([line.packSize, line.cost / line.packs], item))} ${per} ${say('di', 'at')} ${goalVendorNames({ supplierIds: [line.supplierId] })}`));
  const others = purchaseSuppliers.filter(({ id: supplier, offers, arrival }) => offers[id] && !lines.some(({ supplierId }) => supplierId === supplier) && !state.unavailable.includes(supplier) && arrival <= state.deadline)
    .map(({ name, offers }) => `${name} ${rupiah.format(goalUnitPrice(offers[id], item))}`);
  return say(`Di draf, ${itemInText(item)} ${sizeText(amount, item)} seharga ${rupiah.format(cost)}, yaitu ${rates}.${amount > need ? ` Yang kurang hanya ${sizeText(need, item)}, tetapi kemasannya membuat jumlahnya dibulatkan ke atas.` : ''}${others.length ? ` Harga pemasok lain yang tepat waktu ${per}: ${listText(others)}.` : ''}`,
    `In the draft, ${amountOf(amount, item)} costs ${rupiah.format(cost)}, which is ${rates}.${amount > need ? ` You are only short of ${sizeText(need, item)}, but the pack size rounds it up.` : ''}${others.length ? ` Other suppliers on time, ${per}: ${listText(others)}.` : ''}`) + goalEstimateNote(state, rows);
}

// "Belinya di mana?" menyebut isi belanja per pemasok, lalu pemasok lain yang ada di demo.
function goalVendorAnswer(text, state) {
  const asked = isEnglish() ? /\bwhere (?:do|should|can|will|did|are) (?:i|we|you) (?:buy(?:ing)?|shop(?:ping)?|get(?:ting)?|order(?:ing)?)\b|\bwho(?:['’]s| is| are) (?:(?:the|my|our) )?(?:suppliers?|vendors?)\b|\b(?:which|what) (?:suppliers?|vendors?)\b[^.?!]*\b(?:us(?:e|ed|ing)|buy(?:ing)?|draft|chosen|selected|picked|have|available)\b|\bwho (?:do|should|will|are) (?:i|we) (?:buy(?:ing)?|order(?:ing)?|shop(?:ping)?) (?:it |this |them )?from\b/i
    : /\b(?:dari|di|ke) (?:siapa|mana)\b[^.?!]*\b(?:di)?(?:beli|belanja|pesan)(?:nya)?\b|\b(?:di)?(?:beli|belanja|pesan)(?:nya)? (?:(?:bahan|barang)(?:nya)? )?(?:dari|di|ke) (?:siapa|mana)\b|\b(?:pemasok|supplier)(?:nya)? (?:yang (?:di)?(?:pakai|pilih|gunakan) )?(?:siapa|(?:yang )?mana|apa)(?: (?:saja|aja|sih|ya))*[ ?!.]*$|\bsiapa (?:saja |aja )?(?:pemasok|supplier)(?:nya)?\b/i;
  const { dishes, ingredients } = goalMentions(text);
  if (!asked.test(text) || dishes.length || ingredients.length || goalNamedSuppliers(text).length || /\d|\b(?:kalau|kalo|jika|if|murah|mahal|cepat|awal|cheap(?:er|est)?|expensive|fast(?:er|est)?|earl(?:y|ier|iest))\b/i.test(text)) return '';
  const { rows, best } = goalDiscussionData(state);
  if (!best) return '';
  const bought = best.supplierIds.map((id) => `${goalVendorNames({ supplierIds: [id] })} (${best.lines.filter(({ supplierId }) => supplierId === id).map((line) => amountOf(line.amount, pantry[line.ingredient])).join(', ')})`);
  const others = purchaseSuppliers.filter(({ id }) => !best.supplierIds.includes(id)).map((supplier) => `${supplier.name}, ${state.unavailable.includes(supplier.id) ? say('sedang habis', 'sold out')
    : `${say('tiba', 'arriving at')} ${goalArrival(supplier)}${supplier.arrival > state.deadline ? say(' (lewat batas)', ' (too late)') : ''}`}`);
  return say(`Draf ini membeli dari ${listText(bought)}. Totalnya ${rupiah.format(best.total)} termasuk ongkir, tiba ${goalArrival(best)}.${others.length ? ` Pemasok lain: ${others.join('; ')}.` : ''}`,
    `This draft buys from ${listText(bought)}. The total is ${rupiah.format(best.total)} including delivery, arriving at ${goalArrival(best)}.${others.length ? ` Other suppliers: ${others.join('; ')}.` : ''}`) + goalEstimateNote(state, rows);
}

const goalClientWord = /\b(?:klien|pelanggan|customers?|clients?|pembeli|pemesan|buyers?)(?:ku|nya|mu)?\b/i;
const goalSupplierWord = /\b(?:pemasok|supplier|vendor|penjual|sellers?)(?:nya|s)?\b/i;
const goalWriting = {
  id: /\b(?:(?:di)?(?:tulis|buat|bikin|susun|siap)(?:kan|in)?|minta|perlu|contoh)\b[^.?!]*\b(?:pesan|balasan|chat|wa|whatsapp|teks|email|surat|kata-kata|konfirmasi|kabar|permintaan maaf|ucapan|pemberitahuan|pengumuman|penjelasan)(?:nya)?\b|\b(?:bilang|balas|jawab|ngomong|sampaikan|kabari)(?:nya)?\b[^.?!]*\b(?:apa|gimana|bagaimana)\b|\b(?:apa|gimana|bagaimana)\b[^.?!]*\b(?:bilang|balas|jawab|ngomong|sampaikan|kabari)\b|^(?:pesan|balasan|chat|wa|whatsapp|konfirmasi) (?:untuk|buat|ke) /i,
  en: /\b(?:write|draft|compose|prepare|make|create|give|need|send|word)\b[^.?!]*\b(?:message|reply|response|text|note|email|whatsapp|confirmation|letter|sms|apology|explanation|reminder|update|notice|announcement)\b|\bwhat (?:should|do|can) i (?:tell|say|write|reply|answer)\b|\bhow (?:should|do) i (?:tell|reply|answer|respond)\b|^(?:message|reply|text|note|email|whatsapp)\b[^.?!]*\b(?:to|for)\b/i
};
// Isi yang tidak bisa disusun dari pesanan aktif diserahkan ke Groq.
const goalSpecialLetter = /\b(?:maaf|telat|terlambat|habis|harga|biaya|bayar|pembayaran|invoice|tagihan|diskon|promo|refund|batal(?:kan)?|ganti|diganti|menu lain|naik|turun|komplain|keluhan|kalau|kalo|jika|bahwa|karena|dikurangi|berkurang|ditambah|bertambah|berubah|perubahan|diubah|tunda|diundur|ingatkan|sorry|apolog\w*|late|delay\w*|sold out|prices?|costs?|pay(?:ment)?|bill|discount|cancel\w*|replac\w*|swap\w*|complain\w*|if|that(?! (?:i|we) can)|because|increase\w*|reduc\w*|fewer|chang\w*|postpon\w*|reschedul\w*|remind\w*)\b/i;

const goalWritingStart = {
  id: /^(?:(?:tolong|coba|bisa(?:kah)?|boleh|bantu(?:in)?|mohon|terus|oke|aku mau|kamu)[, ]+)*(?:(?:di)?(?:tulis|buat|bikin|susun|siap)(?:kan|in)?|minta(?: dibuatkan)?|contoh(?:kan)?|pesan|balasan|chat|wa|whatsapp|email|gimana|bagaimana|apa)\b/i,
  en: /^(?!.*\b(?:make|take|write) (?:a |down a )?note\b)(?:(?:please|kindly|can you|could you|help me|i need(?: you)?(?: to)?|i want(?: you)?(?: to)?|and|so|ok|okay)[, ]+)*(?:write|draft|compose|prepare|make|create|give me|word|(?:an? )?(?:message|reply|text|note|email|whatsapp)|(?:what|how) (?:should|do|can) i (?:tell|say|write|reply|answer|respond))\b/i
};

// "Buat pesan ke klien soal rendang yang diganti" ditulis Groq. Pesan dasarnya dipakai kalau Groq tidak bisa menjawab.
function goalCustomLetter(text, state) {
  const [starts, writing] = [goalWritingStart, goalWriting].map((rules) => rules[say('id', 'en')]);
  // "Buat pesan ke klien, lalu tambah 20 risoles" berisi perubahan pesanan, jadi perubahannya didahulukan.
  if (!starts.test(text) || !writing.test(text) || /(?:[,;.]|\b(?:lalu|terus|kemudian|dan)\b)\s*(?:tolong\s+)?(?:tambah(?:kan)?|kurangi|ganti|ubah|hapus|batalkan|gandakan)\b/i.test(text)) return '';
  const client = goalClientWord.test(text);
  if (!(client || goalSupplierWord.test(text) || goalNamedSuppliers(text).length)) return '';
  const { best } = goalDiscussionData(state);
  const named = goalNamedSuppliers(text).map(({ id }) => id);
  const vendors = client ? [] : (best?.supplierIds ?? []).filter((id) => !named.length || named.includes(id));
  return { client, vendors, asked: text, text: goalLetter(text, state, client, true), ready: client ? goalTotalPortions(state.cart) > 0 : vendors.length > 0 };
}

// Fakta untuk pesan klien hanya berisi pesanannya, jadi biaya belanja dan pemasok tidak ikut tertulis.
function goalLetterFacts(state, { client, vendors }) {
  const order = { pesanan: menus.filter(({ id }) => state.cart[id]).map((menu) => ({ menu: menuName(menu), porsi: state.cart[menu.id] })), totalPorsi: goalTotalPortions(state.cart) };
  if (client) return { ...order, aturanPesan: say('Tulis satu pesan sopan yang siap dikirim ke klien, seluruhnya di dalam satu pasang tanda kutip “ ”, paling banyak lima kalimat, tanpa penjelasan di luarnya. Isinya hanya hal yang diminta pengguna, menu, dan porsi. Jangan menyebut biaya belanja, anggaran, stok, pemasok, atau jam bahan tiba. Jangan menjanjikan jam antar, potongan harga, atau hal lain yang tidak diminta. Kalau ada yang belum diketahui, tanyakan ke klien di pesan itu.',
    'Write one polite message ready to send to the client, all of it inside one pair of quotation marks “ ”, five sentences at most, with no explanation outside it. Include only what the user asked for, the dishes, and the portions. Do not mention shopping costs, the budget, stock, suppliers, or when ingredients arrive. Do not promise a delivery time, a discount, or anything else the user did not ask for. If something is unknown, ask the client in that message.') };
  const { best } = goalDiscussionData(state);
  return { pemasokTujuan: goalVendorNames({ supplierIds: vendors }), barang: best.lines.filter(({ supplierId }) => vendors.includes(supplierId)).map((line) => `${amountOf(line.amount, pantry[line.ingredient])} (${line.packs} × ${sizeText(line.packSize, pantry[line.ingredient])})`), batasTiba: clockTime(state.deadline),
    aturanPesan: say('Tulis satu pesan sopan yang siap dikirim ke pemasok itu, seluruhnya di dalam satu pasang tanda kutip “ ”, paling banyak lima kalimat, tanpa penjelasan di luarnya. Pakai barang dan batas tiba di fakta serta hal yang diminta pengguna. Jangan menyebut anggaran.',
      'Write one polite message ready to send to that supplier, all of it inside one pair of quotation marks “ ”, five sentences at most, with no explanation outside it. Use the items and the arrival deadline in the facts and what the user asked for. Do not mention the budget.') };
}

// "Bilang pesanannya sudah diterima" berisi kepastian, jadi pesannya tidak ditutup dengan pertanyaan.
const goalConfirmed = {
  id: /\b(?:sudah|udah|telah)\b[^.?!]*\b(?:dikonfirmasi|terkonfirmasi|diterima|masuk|diproses|dicatat|tercatat)\b|\b(?:kami|kita) (?:terima|catat|proses|konfirmasi)\b|\b(?:siap|akan|bakal|sedang|lagi) (?:di)?proses\b/i,
  en: /\b(?:is|are|was|were|has been|have been|'s)\b[^.?!]*\b(?:confirmed|received|accepted|noted|recorded|being prepared|in progress|all set)\b|\bwe (?:have |just )?(?:got|received|accept(?:ed)?|confirm(?:ed)?|noted)\b/i
};

// Pesan untuk klien hanya memuat menu dan porsi. Biaya belanja dan jam bahan tiba adalah urusan dapur.
function goalLetterAnswer(text, state) {
  const { dishes, ingredients } = goalMentions(text);
  if (!goalWriting[say('id', 'en')].test(text) || goalSpecialLetter.test(goalConfirmed[say('id', 'en')].test(text) ? text.replace(/\b(?:bahwa|kalau|kalo|that)\b/gi, ' ') : text) || dishes.length || ingredients.length || /\d/.test(text)) return '';
  const client = goalClientWord.test(text);
  return client === Boolean(goalNamedSuppliers(text).length || goalSupplierWord.test(text)) ? '' : goalLetter(text, state, client);
}

function goalLetter(text, state, client, custom = false) {
  const named = goalNamedSuppliers(text);
  const basic = (receiver) => custom ? say('Bagian khususnya belum bisa kutulis sekarang. Ini pesan dasarnya, tambahkan sendiri hal yang ingin disampaikan:', 'I cannot write the specific part right now. Here is the basic message, so add what you want to say:')
    : say(`Ini pesan yang bisa kamu kirim ke ${receiver}:`, `Here is a message you can send to ${receiver}:`);
  if (client) {
    const order = menus.filter(({ id }) => state.cart[id]);
    if (!order.length) return say('Pesanan masih kosong, jadi belum ada yang bisa dikirim ke klien. Tulis menu dan jumlah porsinya dulu.', 'The order is still empty, so there is nothing to send to the client yet. Write the dishes and portions first.');
    const lines = order.map((menu) => `• ${menuName(menu)}: ${say(`${number.format(state.cart[menu.id])} porsi`, countOf(state.cart[menu.id], 'portion'))}`).join('\n');
    const sure = !custom && goalConfirmed[say('id', 'en')].test(text);
    return say(`${basic('klien')}\n\n“Halo, terima kasih sudah memesan. ${sure ? 'Pesanan Anda sudah kami catat' : 'Berikut pesanan Anda'}:\n${lines}\nTotalnya ${number.format(goalTotalPortions(state.cart))} porsi. ${sure ? 'Kalau ada yang ingin diubah, silakan kabari kami.' : 'Apakah daftar ini sudah sesuai?'}”\n\nJam antar dan harga jual tidak tercatat di StokSiap, jadi tambahkan sendiri sebelum dikirim.`,
      `${basic('the client')}\n\n“Hello, thank you for your order. ${sure ? 'We have confirmed it' : 'This is what we have'}:\n${lines}\nThat is ${countOf(goalTotalPortions(state.cart), 'portion')} in total. ${sure ? 'If anything needs to change, please let us know.' : 'Is this list correct?'}”\n\nStokSiap does not record delivery times or selling prices, so add them yourself before you send it.`);
  }
  const { best } = goalDiscussionData(state);
  if (!best) return say('Belum ada draf belanja, jadi belum ada yang bisa dipesan ke pemasok.', 'There is no shopping draft yet, so there is nothing to order from a supplier.');
  const vendors = best.supplierIds.map((id) => purchaseSuppliers.find((supplier) => supplier.id === id)).filter(({ id }) => !named.length || named.some((supplier) => supplier.id === id));
  if (!vendors.length) return say(`Drafmu tidak membeli dari ${listText(named.map(({ name }) => name))}. Yang dipakai sekarang ${goalVendorNames(best)}.`, `Your draft does not buy from ${listText(named.map(({ name }) => name))}. It uses ${goalVendorNames(best)}.`);
  const letters = vendors.map(({ id, name }) => {
    const lines = best.lines.filter(({ supplierId }) => supplierId === id).map((line) => `• ${itemName(pantry[line.ingredient])} ${sizeText(line.amount, pantry[line.ingredient])} (${line.packs} × ${sizeText(line.packSize, pantry[line.ingredient])})`).join('\n');
    return say(`“Halo ${name}, kami ingin memesan:\n${lines}\nBarangnya perlu tiba paling lambat ${clockTime(state.deadline)}. Apakah stoknya ada, dan berapa totalnya dengan ongkir?”`,
      `“Hello ${name}, we would like to order:\n${lines}\nWe need it by ${clockTime(state.deadline)} at the latest. Do you have this in stock, and what is the total with delivery?”`);
  });
  return say(`${basic(listText(vendors.map(({ name }) => name)))}\n\n${letters.join('\n\n')}\n\nPeriksa lagi isinya sebelum kamu kirim. StokSiap tidak mengirim pesan ke pemasok.`,
    `${basic(listText(vendors.map(({ name }) => name)))}\n\n${letters.join('\n\n')}\n\nCheck it before you send it. StokSiap does not message suppliers.`);
}

// "Bisa tambah menu sendiri?" menanyakan batas demo, bukan perintah menambah porsi.
function goalOwnDataAnswer(text) {
  const asked = isEnglish() ? /\b(?:own|custom)\b[^.?!]*\b(?:dish(?:es)?|menus?|menu items?|recipes?|suppliers?|vendors?)\b/i : /\b(?:menu|resep|pemasok|supplier|vendor|toko)(?:nya|ku)? (?:(?:milik|punya|buatan) ?)?(?:sendiri|ku sendiri|milikku|punyaku|langganan(?:ku)?)\b|\b(?:menambah|tambah(?:kan|in)?|memasukkan|masukkan|masukin|bikin|buat|input|unggah|upload) (?:menu|resep|pemasok|supplier) baru\b/i;
  return asked.test(text) && !/\d/.test(text) ? say('Belum bisa. Menu, resep, dan ketiga pemasoknya sudah ditetapkan di StokSiap. Yang bisa kamu ubah: porsi, stok dapur, anggaran, batas tiba, dan status pemasok, misalnya “Pasar Pagi habis”.',
    'Not yet. The dishes, recipes, and three suppliers are fixed in StokSiap. You can change the portions, kitchen stock, budget, arrival deadline, and supplier status, for example “Pasar Pagi is sold out”.') : '';
}

// "Kurangi biayanya" menanyakan cara berhemat, sedangkan perintah lain dan kabar pemasok tetap diproses sebagai perubahan.
function goalPlannerAnswer(text, command, state) {
  const spoken = goalBackupAnswer(text, state) || (goalSupplierNews(text) ? '' : goalExplainAnswer(text, state));
  if (spoken) return spoken;
  const saving = goalSavingAnswer(text, state);
  if (saving || goalSupplierNews(text) || (goalMutationIntent(command) && !/^(?:hitung|cek|susun)\b/i.test(command))) return saving;
  return goalOwnDataAnswer(text) || goalGuestAnswer(text, state) || goalLetterAnswer(text, state) || goalSoonerAnswer(text, state) || goalCompareAnswer(text, state) || goalOneSupplierAnswer(text, state) || goalOptionListAnswer(text, state) || goalRiskAnswer(text, state) || goalLeftoverAnswer(text, state)
    || goalPlanCheckAnswer(text, state) || goalMoneyMeaningAnswer(text, state) || goalPurseAnswer(text, state) || goalCostShareAnswer(text, state) || goalDishCostAnswer(text, state) || goalNoShoppingAnswer(text, state)
    || goalChoiceAnswer(text, state) || goalBudgetAnswer(text, state) || goalPackAnswer(text, state) || goalNeedsAnswer(text, state) || goalDearAnswer(text, state)
    || goalPriceAnswer(text, state) || goalSupplierFactsAnswer(text, state) || goalVendorAnswer(text, state) || goalStockListAnswer(text, state) || goalServingAnswer(text, state);
}

const goalGreeting = /^(?:hai|halo|hei|permisi|selamat (?:pagi|siang|sore|malam))(?:[, ]+(?:semua(?:nya)?|kak|kakak|min|admin|mas|mbak|pak|bu|bos|agen|stoksiap))*[.!?]*$|^(?:(?:hai|halo)[, ]+)?(?:(?:kamu|agen|stoksiap)(?:nya)? )?bisa (?:bantu )?(?:apa|ngapain)(?: saja| aja)?[?!. ]*$|^(?:(?:hai|halo|eh)[, ]+)?(?:(?:kamu|anda|ini) (?:itu |ini )?siapa|siapa (?:kamu|anda|ini))(?: (?:sih|ya))?[?!. ]*$/i;

// "Sudah digandakan belum?" dijawab dari pesanan yang aktif, karena riwayat chat bukan bukti perubahan.
function goalChangeStatus({ message, written }, state) {
  const asked = isEnglish() ? /^(?:(?:so|and|but|ok|okay|wait)[, ]+)*(?:did\b[^.!]*\b(?:double|triple|halve|replace|swap|change|add|remove|reduce|increase|cancel|update|apply|go through)|(?:have|has|had|was|were|is|are)\b[^.!]*\b(?:doubled|tripled|halved|replaced|swapped|changed|added|removed|reduced|increased|cancell?ed|updated|applied))\b/i.test(written) && !/\b(?:if|can|could|possible)\b/i.test(written)
    : /\b(?:sudah|udah|telah|tadi|barusan)\b[^.!]*\b(?:di|ter|ke|ber)?(?:ubah|ganti|tukar|gandakan|setengahkan|tambah(?:kan)?|kurangi|hapus|batalkan|masuk|terapkan)\b[^.!]*(?:\?|\b(?:belum|nggak|gak)\b)|^apa(?:kah)?\s[^.!]*\b(?:sudah|udah|jadi)\b[^.!]*\b(?:di|ter|ke|ber)(?:ubah|ganti|tukar|gandakan|setengahkan|tambah(?:kan)?|kurangi|hapus|batalkan)\b/i.test(message);
  // "Sudah digandakan belum?" tanpa nama menu juga menanyakan pesanan.
  const about = isEnglish() ? goalMentions(written).dishes.length || /\b(?:it|this|that|they|them|order|portions?|dish(?:es)?|menu)\b/i.test(written)
    : [...Object.keys(goalDishNames), 'pesanan', 'porsi', 'menu'].some((name) => message.toLowerCase().includes(name))
      || /^(?:(?:ini|itu|yang tadi|tadi|apa(?:kah)?|jadi|eh|oh)[, ]+)*(?:sudah|udah|telah)\s+(?:jadi\s+)?(?:di|ter|ke|ber)?(?:ubah|ganti|tukar|gandakan|setengahkan|tambah(?:kan)?|kurangi)(?:\s+(?:semua|tadi))*\s*(?:belum|nggak|gak|kan|ya)?[?\s]*$/i.test(message);
  if (!asked || !about || /\b(?:kalau|kalo|jika|bila|andai|seandainya|kenapa|mengapa|stok|anggaran|draf|csv|akun|pemasok|ongkir|harga)\b/i.test(message)) return '';
  const order = goalOrderList(state.cart);
  return order ? say(`Pesanan yang aktif sekarang ${order}. Perubahan yang sudah masuk selalu terlihat di angka ini.`, `The current order has ${order}. Any change that was applied shows in these numbers.`)
    : say('Pesanan yang aktif sekarang kosong.', 'The current order is empty.');
}

function goalContextAnswer(message, state) {
  const supplier = purchaseSuppliers.find(({ name }) => message.toLowerCase().includes(name.toLowerCase()));
  if (supplier && /\b(?:kenapa|mengapa|apakah|masih)\b|[?]\s*$/i.test(message) && /\b(?:habis|dicoret|dikeluarkan|tersedia|buka|tutup|libur|open|closed)\b/i.test(message) && !/\d/.test(message)) {
    return state.unavailable.includes(supplier.id) ? say(`${supplier.name} ditandai kehabisan stok dan dikeluarkan dari pilihan belanja.`, `${supplier.name} is marked as sold out, so it was removed from the shopping options.`)
      : say(`${supplier.name} tidak sedang ditandai habis. StokSiap tidak memantau stok pemasok secara langsung, jadi pastikan dulu ke pemasoknya.`, `${supplier.name} is not marked as sold out. StokSiap does not track supplier stock live, so check with the supplier first.`);
  }
  if (supplier && /\b(?:kapan|jam berapa|pukul berapa|jadwal)\b/i.test(message) && /\b(?:tiba|datang|antar|kiriman)\b/i.test(message)) {
    const out = state.unavailable.includes(supplier.id) ? say(' Pemasok ini sedang ditandai habis pada rencana aktif.', ' This supplier is marked as sold out in the active plan.') : '';
    return say(`Jadwal tiba ${supplier.name} pukul ${goalArrival(supplier)}.${out}`, `${supplier.name} arrives at ${goalArrival(supplier)}.${out}`);
  }
  if (supplier && state.deadline && supplier.arrival > state.deadline && /\b(?:kenapa|mengapa)\b/i.test(message)) {
    if (state.unavailable.includes(supplier.id)) return say(`${supplier.name} sedang ditandai habis, dan jadwal tibanya ${goalArrival(supplier)} juga lewat dari batas ${clockTime(state.deadline)}, jadi tidak masuk opsi.`,
      `${supplier.name} is marked as sold out, and its ${goalArrival(supplier)} arrival is also after the ${clockTime(state.deadline)} deadline, so it is not one of the options.`);
    return say(`${supplier.name} tiba ${goalArrival(supplier)}, lewat dari batas tiba ${clockTime(state.deadline)}, jadi tidak masuk opsi.`,
      `${supplier.name} arrives at ${goalArrival(supplier)}, after the ${clockTime(state.deadline)} deadline, so it is not one of the options.`);
  }
  if (/\b(?:menu apa saja|apa saja menu|daftar menu(?:nya)? apa)\b/i.test(message)) return say(`Katalog berisi ${listText(menus.map(menuName))}.`, `The catalog has ${listText(menus.map(menuName))}.`);
  if (!/\b(?:berapa|pukul|jam berapa|kapan|apa)\b/i.test(message) || /\b(?:kenapa|mengapa|kalau|jika|per\s+porsi|harga|cukup|opsi|kemasan|ongkir)\b/i.test(message)) return '';
  if (/\b(?:anggaran(?:nya)?|budget(?:nya)?)\b/i.test(message)) {
    if (state.budget === null) return say('Anggaran belanja belum diisi.', 'No shopping budget has been set yet.');
    if (/\b(?:sisa|tersisa)\b/i.test(message)) {
      const { best } = goalDiscussionData(state);
      return best ? say(`Sisa anggaran setelah draf ini ${rupiah.format(state.budget - best.total)}.`, `After this draft, ${rupiah.format(state.budget - best.total)} of the budget is left.`)
        : say('Sisa anggaran belum bisa dihitung karena belum ada draf yang memenuhi batas.', 'The remaining budget cannot be worked out yet because no draft meets the limits.');
    }
    return say(`Anggaran belanja saat ini ${rupiah.format(state.budget)}.`, `The current shopping budget is ${rupiah.format(state.budget)}.`);
  }
  if (/\b(?:batas(?: waktu)? tiba|tenggat|deadline)\b/i.test(message)) return state.deadline === null ? say('Batas tiba belum diisi.', 'No arrival deadline has been set yet.') : say(`Batas tiba saat ini ${clockTime(state.deadline)}.`, `The current arrival deadline is ${clockTime(state.deadline)}.`);
  if (/\b(?:porsi(?:nya)?|pesanan aktif)\b/i.test(message)) {
    const menu = menus.find(({ name, id }) => [name, ...Object.keys(menuAliases).filter((alias) => menuAliases[alias] === id)].some((label) => message.toLowerCase().includes(label.toLowerCase())));
    if (menu) return say(`Pesanan aktif memuat ${number.format(state.cart[menu.id] ?? 0)} porsi ${menu.name}.`, `The current order has ${countOf(state.cart[menu.id] ?? 0, 'portion')} of ${menu.en}.`);
    const portions = Object.values(state.cart).reduce((sum, value) => sum + value, 0);
    return say(`Pesanan aktif berjumlah ${number.format(portions)} porsi.`, `The current order has ${countOf(portions, 'portion')}.`);
  }
  if (!supplier && /\bstok(?:nya|ku|mu)?\b/i.test(message) && !/\b(?:kurang|beli|pemasok|supplier)\b/i.test(message)) {
    const ingredient = goalStockIds.find((id) => goalItemPattern(id).test(message));
    if (!ingredient) return say('Stok bahan apa yang ingin kamu cek?', 'Which ingredient’s stock do you want to check?');
    const item = pantry[ingredient];
    const stock = state.stock[ingredient];
    return stock === null ? say(`Stok ${itemInText(item)} belum dikonfirmasi.`, `The stock of ${itemInText(item)} has not been confirmed.`)
      : say(`Stok ${itemInText(item)} tercatat ${sizeText(stock, item)}${stock === 0 ? ' (habis)' : ''}.`, `The recorded stock of ${itemInText(item)} is ${sizeText(stock, item)}${stock === 0 ? ' (none left)' : ''}.`);
  }
  return '';
}

// "20 g wortel" atau "1 roll wrapper": takaran resep yang dibaca pengguna dan Groq.
function goalRecipeAmount(id, amount) {
  const item = pantry[id];
  const name = itemInText(item);
  return say(`${number.format(amount)} ${item.base} ${name}`, item.factor === 1 ? `${number.format(amount)} ${amount === 1 ? name.replace(/s$/, '') : name}` : `${number.format(amount)} ${item.base} of ${name}`);
}

function goalRecipeAnswer(message) {
  if (!/\b(?:resep|bahan|takaran|per porsi|komposisi)\b/i.test(message)) return '';
  const question = message.toLowerCase();
  const menu = menus.find(({ name }) => question.includes(name.toLowerCase()));
  if (!menu) return '';
  const ingredient = goalStockIds.find((id) => new RegExp(`\\b${pantry[id].name}(?:nya)?\\b`, 'i').test(question));
  const measured = (id) => goalRecipeAmount(id, menu.recipe[id]);
  if (ingredient && !Object.hasOwn(menu.recipe, ingredient)) return say(`${pantry[ingredient].name} tidak tercantum di resep ${menu.name} pada katalog.`, `The catalog recipe for ${menu.en} does not use ${itemInText(pantry[ingredient])}.`);
  if (ingredient) return say(`${menu.name} di katalog membutuhkan ${measured(ingredient)} per porsi.`, `In the catalog, ${menu.en} needs ${measured(ingredient)} per portion.`);
  return say(`Takaran ${menu.name} per porsi di katalog adalah ${listText(Object.keys(menu.recipe).map(measured))}.`, `In the catalog, one portion of ${menu.en} uses ${listText(Object.keys(menu.recipe).map(measured))}.`);
}

function goalQuotedOffers(message) {
  const ingredient = goalStockIds.find((id) => new RegExp(`\\b${pantry[id].name}(?:nya)?\\b`, 'i').test(message));
  if (!ingredient) return [];
  const item = pantry[ingredient];
  return purchaseSuppliers.flatMap(({ name, offers }) => {
    const offer = offers[ingredient];
    if (!offer) return [];
    const [size, price, inStock] = offer;
    return [{ pemasok: name, bahan: itemName(item), kemasan: sizeText(size, item), harga: price, kemasanTersedia: inStock }];
  });
}

function goalOfferAnswer(message, state) {
  const name = purchaseSuppliers.find((supplier) => message.toLowerCase().includes(supplier.name.toLowerCase()))?.name;
  if (!name || !/\b(?:harga|harganya|kemasan|stok(?:nya)?|ketersediaan)\b/i.test(message)) return '';
  const offer = goalQuotedOffers(message).find(({ pemasok }) => pemasok === name);
  if (!offer) return '';
  const supplier = purchaseSuppliers.find(({ name: label }) => label === name);
  const availability = state.unavailable.includes(supplier.id) ? say(' Pemasok ini sedang ditandai habis pada draf aktifmu.', ' This supplier is marked as sold out in your active draft.') : '';
  if (/\b(?:stok(?:nya)?|ketersediaan)\b/i.test(message) && !/\b(?:harga|harganya)\b/i.test(message)) {
    return say(`${name} memiliki ${offer.kemasanTersedia} kemasan ${offer.bahan.toLowerCase()} ukuran ${offer.kemasan}.${availability}`,
      `${name} has ${countOf(offer.kemasanTersedia, 'pack')} of ${offer.bahan.toLowerCase()}, ${offer.kemasan} each.${availability}`);
  }
  return say(`${name} menawarkan ${offer.bahan.toLowerCase()} ${rupiah.format(offer.harga)} per kemasan ${offer.kemasan}. Ongkir ${rupiah.format(supplier.fee)}.${availability}`,
    `${name} sells ${offer.bahan.toLowerCase()} for ${rupiah.format(offer.harga)} per ${offer.kemasan} pack. Delivery is ${rupiah.format(supplier.fee)}.${availability}`);
}

// Fakta ditulis siap pakai, dengan angka yang sudah diformat, supaya Groq cukup menyalinnya.
// Kesimpulan yang sering salah ditulis Groq dihitung di sini dan dikirim bersama fakta.
const goalCostTopic = /\b(?:hemat|irit|murah|mahal|biaya|harga|total|anggaran|budget|uang|dana|modal|rugi|untung|boros|turun|save|saving|cheap\w*|expensive|costs?|prices?|money|afford|spend\w*|less)(?:nya|ku)?\b/i;

function goalConclusions(state, data, text) {
  const { rows, needs, plan, best } = data;
  if (!rows.length || goalUnchecked(rows).length || state.budget === null || state.deadline === null) return [];
  if (!needs.length) return [say('Stok cukup untuk semua porsi, jadi tidak ada bahan yang perlu dibeli.', 'The stock covers every portion, so nothing needs to be bought.')];
  if (!best) return [say(`Yang kurang: ${goalAmountList(needs)}. ${goalBlockedReason(state, plan)}`, `Short of ${goalAmountList(needs)}. ${goalBlockedReason(state, plan)}`)];
  const cheapest = plan.withinBudget.every(({ total }) => total >= best.total);
  const earliest = plan.withinBudget.every((option) => goalMinutes(option) >= goalMinutes(best));
  const { later, lighter } = goalCostTopic.test(text) ? goalSavings(state, data) : {};
  const cheaper = [later && `“${say('Batas tiba', 'Arrive by')} ${clockTime(later.arrival).replace(' WIB', '')}” → ${rupiah.format(later.option.total)}`, lighter?.total && `“${say(`Kurangi ${lighter.count} ${lighter.menu.name}`, `Remove ${lighter.count} ${lighter.menu.en}`)}” → ${rupiah.format(lighter.total)}`].filter(Boolean);
  return [
    say(`Yang kurang hanya ${goalAmountList(needs)}. Draf sudah membeli semuanya, jadi tidak ada bahan lain yang perlu dibeli.`, `The only shortages are ${goalAmountList(needs)}. The draft already buys all of it, so nothing else needs to be bought.`),
    cheapest && earliest ? say('Draf ini yang termurah dan paling awal tiba di antara opsi yang memenuhi batas.', 'The draft is the cheapest and the earliest of the options within the limits.')
      : cheapest ? say('Draf ini yang termurah, tetapi ada opsi yang tiba lebih awal.', 'The draft is the cheapest, but another option arrives earlier.')
        : earliest ? say('Draf ini yang tiba paling awal, tetapi ada opsi yang lebih murah.', 'The draft arrives the earliest, but another option is cheaper.') : say('Ada opsi yang lebih murah atau tiba lebih awal dari draf ini.', 'Another option is cheaper or arrives earlier than the draft.'),
    ...(cheaper.length ? [say(`Perintah yang menurunkan total: ${cheaper.join('; ')}.`, `Commands that lower the total: ${cheaper.join('; ')}.`)] : [])
  ];
}

function goalConversationFacts(input, state, data, focus, summary = '') {
  const { rows, plan, best } = data;
  const named = (id) => goalItemPattern(id).test(input.message) || (isEnglish() && new RegExp(`\\b${pantry[id].en.replace(/(?:es|s)$/, '')}`, 'i').test(input.written));
  const lines = (option) => option.supplierIds.map((id) => `${purchaseSuppliers.find((supplier) => supplier.id === id).name}: ${option.lines.filter(({ supplierId }) => supplierId === id).map((line) => {
    const item = pantry[line.ingredient];
    return `${itemInText(item)} ${sizeText(line.amount, item)} (${line.packs} × ${sizeText(line.packSize, item)}, ${rupiah.format(line.cost)})`;
  }).join(', ')}`);
  const details = (option) => {
    const index = plan.withinBudget.indexOf(option);
    return {
      ...(index < 0 ? { memenuhiBatas: false } : { opsi: index + 1 }), pemasok: goalVendorNames(option), total: rupiah.format(option.total),
      rincianTotal: say(`${rupiah.format(option.total)} = bahan ${rupiah.format(option.subtotal)} + ongkir ${rupiah.format(option.delivery)}`, `${rupiah.format(option.total)} = ingredients ${rupiah.format(option.subtotal)} + delivery ${rupiah.format(option.delivery)}`),
      tiba: goalArrival(option), ...(index < 0 ? {} : { sisaAnggaran: rupiah.format(state.budget - option.total) }), barang: lines(option)
    };
  };
  const others = (plan?.withinBudget ?? []).filter((option) => option !== best && option !== focus).slice(0, 3).map((option) => {
    const price = option.total - best.total;
    const minutes = goalMinutes(option) - goalMinutes(best);
    const compared = [price ? say(`${rupiah.format(Math.abs(price))} lebih ${price > 0 ? 'mahal' : 'murah'}`, `${rupiah.format(Math.abs(price))} ${price > 0 ? 'more' : 'less'}`) : say('biaya sama', 'the same cost'),
      minutes ? say(`tiba ${goalSpan(Math.abs(minutes))} lebih ${minutes > 0 ? 'lambat' : 'cepat'}`, `${goalSpan(Math.abs(minutes))} ${minutes > 0 ? 'later' : 'earlier'}`) : say('tiba bersamaan', 'the same arrival time')];
    return say(`Opsi ${plan.withinBudget.indexOf(option) + 1}: ${goalVendorNames(option)}, total ${rupiah.format(option.total)} sudah termasuk ongkir ${rupiah.format(option.delivery)}, tiba ${goalArrival(option)}. Dibanding draf: ${compared.join(', ')}.`,
      `Option ${plan.withinBudget.indexOf(option) + 1}: ${goalVendorNames(option)}, total ${rupiah.format(option.total)} including delivery ${rupiah.format(option.delivery)}, arrives at ${goalArrival(option)}. Compared with the draft: ${compared.join(', ')}.`);
  });
  const later = plan && !best ? plan.affordableLater || plan.earliest : null;
  const facts = {
    pesanan: menus.filter(({ id }) => state.cart[id]).map((menu) => ({ menu: menuName(menu), porsi: state.cart[menu.id] })),
    totalPorsi: Object.values(state.cart).reduce((sum, count) => sum + count, 0),
    anggaran: state.budget === null ? say('belum diisi', 'not set yet') : rupiah.format(state.budget),
    batasTiba: state.deadline === null ? say('belum diisi', 'not set yet') : clockTime(state.deadline),
    prioritas: state.priority === 'arrival' ? say('tiba paling awal', 'earliest arrival') : say('biaya terendah', 'lowest cost'),
    kesimpulan: goalConclusions(state, data, input.written),
    kebutuhanBahan: rows.map((row) => row.available === null ? say(`${itemName(row)}: perlu ${sizeText(row.required, row)}, stok belum dicek`, `${itemName(row)}: needs ${sizeText(row.required, row)}, stock not checked`)
      : say(`${itemName(row)}: perlu ${sizeText(row.required, row)}, stok ${sizeText(row.available, row)}, ${row.buy ? `kurang ${sizeText(row.buy, row)}` : 'cukup'}`,
        `${itemName(row)}: needs ${sizeText(row.required, row)}, ${sizeText(row.available, row)} in stock, ${row.buy ? `short by ${sizeText(row.buy, row)}` : 'enough'}`)),
    stokBahanLain: goalStockIds.filter((id) => named(id) && !rows.some((row) => row.id === id)).map((id) => say(
      `${itemName(pantry[id])}: tidak dipakai pesanan ini, stok ${state.stock[id] === null ? 'belum dicek' : sizeText(state.stock[id], pantry[id])}`,
      `${itemName(pantry[id])}: not used in this order, ${state.stock[id] === null ? 'stock not checked' : `${sizeText(state.stock[id], pantry[id])} in stock`}`)),
    opsiDiDraf: best && details(best),
    opsiDibahas: focus && focus !== best ? details(focus) : null,
    opsiLain: others,
    opsiTepatWaktuTermurah: !best && plan?.cheapestOnTime ? details(plan.cheapestOnTime) : null,
    alternatifSetelahTenggat: later && later !== plan.cheapestOnTime ? details(later) : null,
    bahanTakTerpenuhi: plan?.missing.map(({ ingredient, shortfall }) => `${itemName(pantry[ingredient])} ${sizeText(shortfall, pantry[ingredient])}`),
    pemasokSimulasi: purchaseSuppliers.map((supplier) => {
      const status = state.unavailable.includes(supplier.id) ? say('habis dan dikeluarkan dari rencana', 'sold out and removed from the plan')
        : state.deadline && supplier.arrival > state.deadline ? say('lewat batas tiba', 'after the arrival deadline') : say('tersedia', 'available');
      return say(`${supplier.name}: tiba ${goalArrival(supplier)}, ongkir ${rupiah.format(supplier.fee)}, ${status}`, `${supplier.name}: arrives at ${goalArrival(supplier)}, delivery ${rupiah.format(supplier.fee)}, ${status}`);
    }),
    hargaKemasan: goalStockIds.filter(named).slice(0, 2).flatMap((id) => goalQuotedOffers(pantry[id].name)).map(({ pemasok, bahan, kemasan, harga, kemasanTersedia }) =>
      say(`${pemasok}: ${bahan.toLowerCase()} ${kemasan} ${rupiah.format(harga)}, ${kemasanTersedia} kemasan`, `${pemasok}: ${bahan.toLowerCase()} ${kemasan} ${rupiah.format(harga)}, ${countOf(kemasanTersedia, 'pack')}`)),
    stokYangDiasumsikanNol: state.estimateStock ? rows.filter(({ available }) => available === null).map((item) => itemInText(item)) : [],
    pertanyaanTertunda: state.pendingQuestion,
    akunAktif: input.accountAvailable,
    ringkasanTerverifikasi: summary
  };
  return Object.fromEntries(Object.entries(facts).filter(([, value]) => value != null && value !== '' && !(Array.isArray(value) && !value.length)));
}

const goalRecipeList = () => `${say('Resep per porsi', 'Recipes per portion')}: ${menus.map((menu) => `${menuName(menu)} = ${Object.entries(menu.recipe).map(([id, amount]) => goalRecipeAmount(id, amount)).join(', ')}`).join('; ')}.`;

// Bagian ini sama untuk setiap pertanyaan dan selalu dikirim paling depan, jadi Groq bisa memakai cache.
const goalReplyInstructions = () => [say([
  'Kamu agen belanja StokSiap, aplikasi untuk dapur katering. Jawab pertanyaan terakhir dalam bahasa Indonesia yang alami. Mulai langsung dari jawabannya, satu sampai tiga kalimat pendek. Pakai daftar singkat hanya untuk perbandingan atau langkah. Tulis teks biasa tanpa tabel dan tanpa Markdown.',
  'Ambil semua angka, jam, nama, dan langkah dari fakta, panduan, dan resep di sini. Salin angka persis seperti tertulis dan jangan memperkirakan. Fakta memuat keadaan yang berlaku sekarang; percakapan hanya untuk memahami rujukan seperti “yang tadi”. Kesimpulan di fakta sudah dihitung aplikasi, jadi ikuti.',
  'StokSiap tidak menyimpan kualitas atau kontak pemasok, harga pasar nyata, waktu memasak, harga jual, laba, gizi, alergen, atau status halal. Jika data yang ditanya tidak ada, katakan terus terang, lalu sebut data terdekat yang tersedia.',
  'Balasan ini sendiri tidak mengubah apa pun, jadi jangan menulis seolah perubahan, pemesanan, atau pembayaran sudah atau akan kamu lakukan. Pengguna mengubah pesanan, stok, anggaran, dan tenggat dengan mengirim perintah di chat ini; jangan bilang chat ini tidak bisa mengubahnya. Jika perubahan akan membantu, sarankan satu perintah dalam tanda kutip, hanya dalam bentuk ini: “Tambah … [menu]”, “Kurangi … [menu]”, “Ganti [menu] dengan [menu]”, “Anggaran Rp…”, “Batas tiba …”, “Stok [bahan] …”, “Pakai opsi …”, “[pemasok] habis”. Jumlah belanja dihitung aplikasi, jadi tidak ada perintah membeli bahan. Jangan mengarang jumlah porsi yang tidak disebut pengguna.',
  'Harga, stok pemasok, dan jadwal adalah data simulasi yang belum terhubung ke pemasok sungguhan. Katakan itu dengan jujur kalau ditanya soal asal datanya; selain itu tidak perlu disebut. Jika ada stok yang diasumsikan nol, sebut angka belanjanya estimasi.',
  'Jika permintaannya tidak berkaitan dengan katering, menu, bahan, stok, belanja, pemasok, atau StokSiap, balas hanya dengan OUT_OF_SCOPE.',
  'Panduan: Menu dan porsi dipilih di Katalog atau ditulis di chat. Stok diisi di tab Stok dan tersimpan di browser ini; 0 berarti habis, kosong berarti belum dicek. Tombol Belum dicek menghitung estimasi dengan stok nol; draf baru bisa disetujui setelah stok asli diisi. Klik Setujui draf, lalu Unduh CSV untuk Excel atau Google Sheets. StokSiap tidak memesan barang, menghubungi pemasok, atau memproses pembayaran.'
], [
  'You are the shopping agent of StokSiap, an app for catering kitchens. Answer the latest question in natural English. Always write in English, even when the data or earlier messages contain Indonesian. Start with the answer itself and use one to three short sentences. Use a short list only for a comparison or steps. Write plain text without tables or Markdown.',
  'Take every number, time, name, and step from the facts, guide, and recipes here. Copy numbers exactly as written and do not estimate. The facts hold the current state; the conversation only helps you understand references such as “that one”. The conclusions in the facts are calculated by the app, so follow them.',
  'StokSiap has no data on supplier quality or contacts, real market prices, cooking time, selling prices, profit, nutrition, allergens, or halal status. If the user asks for data that is not here, say so plainly, then give the closest data that is available.',
  'This reply by itself changes nothing, so do not write as if you made or will make a change, purchase, or payment. The user changes the order, stock, budget, and deadline by sending a command in this chat; never say this chat cannot change them. If a change would help, suggest one command in quotation marks, only in one of these forms: “Add … [dish]”, “Remove … [dish]”, “Replace [dish] with [dish]”, “Budget Rp…”, “Arrive by …”, “[ingredient] stock …”, “Use option …”, “[supplier] is sold out”. The app works out what to buy, so there is no command for buying ingredients. Do not invent a number of portions the user did not give.',
  'Prices, supplier stock, and arrival times are simulated data that is not connected to real suppliers. Say so honestly when asked where the data comes from; otherwise there is no need to mention it. If stock is assumed to be zero, call the shopping figures an estimate.',
  'If the request has nothing to do with catering, dishes, ingredients, stock, shopping, suppliers, or StokSiap, reply with OUT_OF_SCOPE only.',
  'Guide: Choose dishes and portions in the Catalog or write them in the chat. Enter stock in the Stock tab, where it is saved in this browser; 0 means none left and empty means not checked. The Not checked yet button makes an estimate with zero stock; a draft can be approved only after the real stock is entered. Click Approve draft, then Download CSV for Excel or Google Sheets. StokSiap does not order goods, contact suppliers, or process payments.'
]).join('\n'), goalRecipeList()].join('\n');

// Riwayat dikirim secukupnya untuk memahami rujukan.
const goalRecentTalk = (history, entries = 6, length = 280) => history.slice(-entries).map(({ role, content }) => ({ role, content: content.slice(0, length) }));

// Groq kadang tetap menulis dalam bahasa Indonesia. Dua kata umum yang berbeda sudah cukup sebagai tanda.
const goalIndonesianText = (text) => new Set(text.toLowerCase().match(/\b(?:yang|dan|untuk|dengan|dari|tidak|bisa|kamu|sudah|belum|adalah|ini|itu|karena|jadi|berapa|apakah|stok|anggaran|pesanan|porsi|bahan|pemasok)\b/g)).size > 1;

const goalMoneyText = /\bRp\.?\s*(\d{1,3}(?:[.,\s]\d{3})+|\d+)(?:,-)?(?![\d])(\s*(?:ribu|rb|k|juta)\b)?/gi;
const goalMoneyWords = /\b(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(ribu|rb|k|juta|rupiah)\b/gi;

function goalMoneyValues(text) {
  const scale = (unit = '') => /ribu|rb|k\b/i.test(unit) ? 1000 : /juta/i.test(unit) ? 1000000 : 1;
  const digits = (value) => /^\d{1,3}(?:[.,\s]\d{3})+$/.test(value) ? Number(value.replace(/\D/g, '')) : Number(value.replace(',', '.'));
  return [...text.matchAll(goalMoneyText), ...text.matchAll(goalMoneyWords)].map(([, value, unit]) => digits(value) * scale(unit));
}

// Jam ditulis 06.30, 6:30 a.m., jam 7, atau 7 pagi. Angka stok seperti 1.25 kg bukan jam.
function goalClockValues(text) {
  const plain = text.replace(/\b([ap])\.\s?m\b\.?/gi, '$1m');
  const written = isEnglish() ? /\b([01]?\d|2[0-3]):([0-5]\d)\b\s*(am|pm)?/gi : /\b([01]\d|2[0-3])[.:]([0-5]\d)\b(?![.,]?\d|\s*(?:kg|g|gram|l|liter|ml|ribu|rb|juta|%|×))\s*(pagi|siang|sore|malam)?/gi;
  const whole = isEnglish() ? /\b(1[0-2]|[1-9])()\s*(am|pm)\b/gi : /\b(?:jam|pukul)\s+([01]?\d|2[0-3])()(?![\d.,:]|\s*(?:kg|menit))\s*(pagi|siang|sore|malam)?/gi;
  return [...plain.matchAll(written), ...plain.matchAll(whole)].map(([, hour, minute, half = '']) => {
    const late = /pm|sore/i.test(half) || (/malam/i.test(half) && Number(hour) >= 5 && Number(hour) < 12) || (/siang/i.test(half) && Number(hour) < 9);
    return (Number(hour) % 12 + (late || (!half && Number(hour) >= 12) || (/siang/i.test(half) && Number(hour) === 12) ? 12 : 0)) * 60 + Number(minute || 0);
  });
}

const goalChangeWords = {
  id: { done: 'ubah|berubah|ganti|tukar|tambah(?:kan)?|kurang(?:i|kan)|gandakan|setengahkan|kalikan|hapus|batalkan|perbarui|sesuaikan|terapkan|naikkan|turunkan|keluarkan|masukkan|setujui|pesan(?:kan)?|beli(?:kan)?|bayar(?:kan)?|kirim(?:kan)?|hubungi|transfer',
    active: 'mengubah|mengganti|menukar|menambah(?:kan)?|mengurangi|menggandakan|menyetengahkan|menghapus|membatalkan|memperbarui|menyesuaikan|menerapkan|mencatat|menyimpan|menaikkan|menurunkan|mengeluarkan|memasukkan|menyetujui|memesan(?:kan)?|membeli(?:kan)?|membayar|mengirim(?:kan)?|menghubungi|mentransfer' },
  en: { past: 'doubled|tripled|halved|updated|changed|replaced|swapped|switched|substituted|added|removed|deleted|cleared|reduced|increased|decreased|lowered|raised|adjusted|applied|cancel?led|excluded|revised|approved|ordered|purchased|bought|paid|transferred|contacted|placed|submitted',
    base: 'double|triple|halve|update|change|replace|swap|switch|substitute|add|remove|delete|clear|reduce|increase|decrease|lower|raise|adjust|apply|cancel|exclude|revise|approve|order|purchase|buy|pay|transfer|contact|place|submit' }
};
const goalClaimRules = {
  id: [
    new RegExp(`(?<!\\b(?:yang|kamu|anda|pelanggan|klien|pemasok) )\\b(?:sudah|udah|telah|berhasil|barusan|baru saja)\\s+(?:(?:saya|aku|kami|agen|stoksiap)\\s+)?(?:(?:di|ter|ku)?(?:${goalChangeWords.id.done})|${goalChangeWords.id.active})\\b(?! ke (?:dalam )?(?:draf|daftar belanja)\\b)`, 'gi'),
    new RegExp(`\\b(?:saya|aku|kami)\\s+(?:(?:akan|langsung|segera|juga|sudah|telah|bantu|sedang)\\s+)+(?:(?:ku)?(?:${goalChangeWords.id.done})|${goalChangeWords.id.active})\\b`, 'gi')
  ],
  en: [
    new RegExp(`\\b(?:I|we|the agent|StokSiap)(?:['’]ve| have| has| had)?\\s+(?:(?:now|already|just|successfully|also)\\s+)*(?:${goalChangeWords.en.past}|recorded|saved|set|marked)\\b`, 'gi'),
    new RegExp(`(?<!\\b(?:no|any) (?:\\w+ )?)\\b(?!any\\b)\\w+\\s+(?:has|have|had|is|are|was|were)\\s+(?:(?:now|already|just|successfully|also|been)\\s+)+(?:${goalChangeWords.en.past}|made|sent|completed)\\b(?! to (?:the|your) (?:draft|shopping list)\\b)`, 'gi'),
    new RegExp(`\\b(?:I['’]ll|I will|I['’]m going to|I am going to|we['’]ll|we will|let me)\\s+(?:(?:now|then|also|go ahead and)\\s+)*(?:${goalChangeWords.en.base})\\b`, 'gi')
  ]
};
const goalConditionWords = {
  id: /\b(?:belum|tidak|nggak|gak|bukan|tanpa|jangan|kalau|kalo|jika|bila|apabila|andai|seandainya|setelah|sesudah|begitu|ketika|apakah|pastikan|agar|supaya|misalnya|contohnya|bisa|perlu|harus)\b/i,
  en: /\b(?:not|never|if|once|when|after|until|unless|before|would|could|should|whether|can|let me know|tell me|send|example)\b|n['’]t\b/i
};
const goalNowWords = { id: /\b(?:sekarang|kini|saat ini)\b/i, en: /\b(?:now|currently|at the moment)\b/i };
const goalResultWords = { id: /\bmenjadi\b|\bjadi \d/i, en: /\b(?:becomes?|(?:is|are) set (?:to|at)|(?:goes|go|brings?|makes) [^.]*\bto \d)/i };

// Jumlah porsi di sebuah kalimat beserta menunya. `near` berarti menu dan jumlahnya bersebelahan.
function goalPortionCounts(sentence) {
  const { dishes, rest } = goalMentions(sentence);
  const counted = [...rest.matchAll(/(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:(?:more|extra|additional)\s+)?(?:porsi|portions?|servings?)\b/g)].map((match) => {
    const [start, end] = [match.index, match.index + match[0].length];
    const after = dishes.find((item) => item.start >= end && /^\s*(?:(?:menu|of|the|untuk|for)\s+)*$/.test(rest.slice(end, item.start)));
    const before = dishes.filter((item) => item.end <= start && start - item.end <= 45 && !/\d/.test(rest.slice(item.end, start))).sort((one, other) => other.end - one.end)[0];
    return { value: Number(match[1].replace(/\D/g, '')), dish: (after ?? before)?.id, near: Boolean(after || (before && /^[\s(:,–-]*$/.test(rest.slice(before.end, start)))) };
  });
  return [...counted, ...dishes.flatMap((item) => {
    const count = /(?<![\d.,])(\d+)\s+(?:(?:menu|buah|of|the|more|extra|additional)\s+)*$/.exec(rest.slice(0, item.start))?.[1];
    return count ? [{ value: Number(count), dish: item.id, near: true }] : [];
  })];
}

const goalPortionSums = (cart) => Object.values(cart).reduce((known, count) => new Set([...known, ...[...known].map((sum) => sum + count)]), new Set([0]));

// "Risoles sekarang 40 porsi" harus sama dengan pesanan yang tersimpan. Tanpa nama menu, jumlahnya harus cocok dengan gabungan menu.
const goalWrongPortions = (sentence, cart) => goalPortionCounts(sentence).some(({ value, dish }) => dish ? value !== (cart[dish] || 0) : !goalPortionSums(cart).has(value));

// Kalimat pengandaian boleh memakai jumlah contoh, asal totalnya tetap cocok.
const goalSupposing = { id: /\b(?:kalau|kalo|jika|bila|apabila|andai|seandainya|misal(?:nya|kan)?|contohnya)\b/i, en: /\b(?:if|suppose|for example)\b/i };

// Porsi yang ditulis Groq harus berasal dari pesanan, percakapan, atau kapasitas stok.
function goalInventedPortions(sentence, state, spoken, suggests) {
  const { cart, stock } = state;
  const sums = [...goalPortionSums(cart)];
  const around = (values, steps) => values.flatMap((value) => [value, ...steps.flatMap((step) => [value + step, Math.abs(value - step)])]);
  const rows = planIngredients(cart, stock);
  const named = goalMentions(sentence).ingredients.map(({ id }) => id);
  // Kapasitas satu menu mengikuti bahan yang paling sedikit, atau bahan yang disebut di kalimat ini.
  const capacity = (menu) => [0, 1].flatMap((after) => {
    const possible = Object.entries(menu.recipe).filter(([id]) => stock[id] !== null)
      .map(([id, amount]) => ({ id, portions: Math.floor(Math.max(0, stock[id] - after * (rows.find((row) => row.id === id)?.required ?? 0)) / amount) }));
    return possible.length ? [Math.min(...possible.map(({ portions }) => portions)), ...possible.filter(({ id }) => named.includes(id)).map(({ portions }) => portions)] : [];
  });
  const counts = goalPortionCounts(sentence);
  const supposing = goalSupposing[say('id', 'en')].test(sentence);
  const steps = supposing ? [...spoken, ...counts.filter(({ near }) => near).map(({ value }) => value)] : spoken;
  const total = Math.max(...sums);
  const scaled = /\b(?:doubl\w*|twice|halv\w*|half|\w*gandakan|lipat|dua kali|setengah\w*)\b/i.test(sentence) ? [total, ...Object.values(cart)].flatMap((count) => [count * 2, count / 2, total + count, total - count / 2]) : [];
  const loose = new Set([1, ...around(sums, steps), ...steps, ...menus.flatMap(capacity), ...scaled]);
  return counts.some(({ value, dish, near }) => {
    if (near && supposing) return false;
    if (!dish || !near || suggests) return !loose.has(value);
    return ![1, ...around([cart[dish] || 0], spoken), ...spoken, ...capacity(menus.find(({ id }) => id === dish))].includes(value);
  });
}

// Jumlah bahan dihitung dalam satuan terkecil, misalnya 1,25 kg menjadi 1250.
const goalAmountText = /(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(kg|kilo(?:gram)?s?|grams?|gr|g|lit(?:er|re)s?|l|ml|mililiter|millilit(?:er|re)s?|butir|lembar|pcs|pieces|sheets|telur|kulit risoles|eggs?|(?:roll )?wrappers?)\b/gi;
const goalAmounts = (text) => [...text.matchAll(goalAmountText)].map(({ 0: written, 1: value, 2: unit, index }) => {
  const grouped = say(/^\d{1,3}(?:\.\d{3})+$/, /^\d{1,3}(?:,\d{3})+$/).test(value);
  return { start: index, end: index + written.length, value: Math.round((grouped ? Number(value.replace(/\D/g, '')) : Number(value.replace(',', '.'))) * (/^(?:k(?:g|ilo)|l$|lit)/i.test(unit) ? 1000 : 1) * 1000) / 1000 };
});
const goalAmountValues = (text) => goalAmounts(text).map(({ value }) => value);
const goalPlainCounts = (text) => (text.replace(goalMoneyText, ' ').replace(goalMoneyWords, ' ').replace(goalAmountText, ' ').replace(/\d+[.:]\d{2}\b(?!\d)/g, ' ').match(/(?<![\d.,])(?:\d{1,3}(?:[.,]\d{3})+|\d+)(?![.,]?\d)/g) ?? []).map((value) => Number(value.replace(/\D/g, '')));

// Takaran yang boleh ditulis untuk satu bahan: stok, kebutuhan, belanja, sisa, kemasan, dan resep dikali jumlah porsi yang dibahas.
function goalKnownAmounts(state, id, options, counts, packs) {
  const row = planIngredients(state.cart, state.stock).find((item) => item.id === id) ?? { required: 0, available: state.stock[id], buy: 0 };
  const available = row.available ?? 0;
  const bought = options.flatMap((option) => [goalBoughtAmounts(option)[id] ?? 0, ...option.lines.filter(({ ingredient }) => ingredient === id).map(({ amount }) => amount)]);
  return [row.required, available, row.buy ?? row.required, Math.abs(available - row.required),
    ...bought.flatMap((amount) => [amount, amount - (row.buy ?? 0), amount + available, amount + available - row.required]),
    ...purchaseSuppliers.flatMap(({ offers }) => offers[id] ? Array.from({ length: packs ? 20 : 1 }, (_, index) => offers[id][0] * (index + 1)) : []),
    ...menus.filter(({ recipe }) => recipe[id]).flatMap((menu) => [1, state.cart[menu.id] || 0, ...counts, ...counts.map((count) => (state.cart[menu.id] || 0) + count)].map((count) => Math.round(menu.recipe[id] * count * 1000) / 1000))];
}

// Takaran yang bersebelahan dengan nama bahan dicocokkan dengan bahan itu, sisanya dengan semua takaran yang diketahui.
function goalWrongAmount(sentences, state, options, counts, spoken, facts) {
  const packs = /\b(?:packs?|kemasan)\b/i.test(sentences.join('\n'));
  const known = Object.fromEntries(goalStockIds.map((id) => [id, new Set([...goalKnownAmounts(state, id, options, counts, packs), ...spoken])]));
  const all = new Set([...goalStockIds.flatMap((id) => [...known[id]]), ...facts, 1, 1000, ...options.map(({ lines }) => lines.reduce((sum, { amount }) => sum + amount, 0))]);
  return sentences.some((sentence) => {
    const { ingredients } = goalMentions(sentence);
    return goalAmounts(sentence).some(({ start, end, value }) => {
      const beside = ingredients.find((item) => item.start >= end && /^\s*(?:(?:of|the|more|extra|lagi)\s+)*$/i.test(sentence.slice(end, item.start)))
        ?? ingredients.find((item) => item.end <= start && /^(?:nya|mu)?[\s(:–-]*$/i.test(sentence.slice(item.end, start)));
      return !(beside ? known[beside.id] : all).has(value);
    });
  });
}

const goalEveryDish = {
  id: ['(?:semua|setiap|tiap|seluruh|kedua|ketiga|keempat|kelima)\\s+(?:menu|masakan|hidangan)', '(?:di|pada|dalam|oleh|dipakai|digunakan)', '(?:memakai|pakai|menggunakan|butuh|membutuhkan|memerlukan|perlu|mengandung|berisi)'],
  en: ['(?:all|every|each|both)\\b(?:\\s+(?:of|the|your|our|these|single|two|three|four|five|six|seven|eight|nine|\\d+))*\\s+(?:dish(?:es)?|menus?|menu items?)', '(?:in|by|across)', '(?:uses?|needs?|contains?|includes?|requires?|has|have)']
};

// "Beras dipakai semua menu" harus benar untuk setiap menu di pesanan.
function goalWrongEveryDish(sentence, cart) {
  const [every, inside, uses] = goalEveryDish[say('id', 'en')];
  const { ingredients } = goalMentions(sentence);
  if (!ingredients.length || /\b(?:not|except|besides|only|tidak|kecuali|selain|hanya|bukan)\b/i.test(sentence)) return false;
  const claims = [...sentence.matchAll(new RegExp(`\\b${inside}\\s+${every}\\b`, 'gi'))].map(({ index }) => ingredients.filter(({ end }) => end <= index).at(-1))
    .concat([...sentence.matchAll(new RegExp(`\\b${every}\\s+(?:\\w+\\s+){0,4}?${uses}\\b`, 'gi'))].map((match) => ingredients.find(({ start }) => start >= match.index + match[0].length)));
  return claims.some((item) => item && menus.some(({ id, recipe }) => cart[id] && !recipe[item.id]));
}

// Total belanja sudah termasuk ongkir, jadi ongkirnya tidak boleh ditambahkan lagi.
const goalExtraDelivery = {
  id: /(Rp\.?\s*[\d.,]*\d)(?:\s*\([^)]*\))?,?\s*(?:ditambah|tambah|plus|\+|belum termasuk|tidak termasuk|di luar|sebelum|tanpa)\s+(?:(?:biaya|ongkos)\s+)?(?:Rp\.?\s*[\d.,]*\d\s+(?:untuk\s+)?)?(?:ongkir|ongkos kirim|biaya kirim|pengiriman|kirim)\b/gi,
  en: /(Rp\.?\s*[\d.,]*\d)(?:\s*\([^)]*\))?,?\s*(?:plus|\+|excluding|not including|before|without)\s+(?:(?:an?|the|extra|additional|another)\s+)*(?:Rp\.?\s*[\d.,]*\d\s+(?:(?:for|in|of)\s+)?(?:the\s+)?)?(?:delivery|shipping)\b/gi
};

// "Gudang Dapur: total Rp40.000" harus memakai total opsi yang hanya berbelanja di sana.
function goalWrongVendorTotal(sentence, options) {
  const vendor = purchaseSuppliers.find(({ name }) => new RegExp(`^\\W*${name}\\b`, 'i').test(sentence));
  if (!vendor || /\b(?:opsi|options?)\b/i.test(sentence) || purchaseSuppliers.some(({ name }) => name !== vendor.name && sentence.toLowerCase().includes(name.toLowerCase()))) return false;
  const total = goalMoneyValues(/\btotal(?:nya)?\b[^\d.;]{0,20}Rp\.?\s*[\d.,]*\d/i.exec(sentence)?.[0] ?? '')[0];
  const own = options.find(({ supplierIds }) => supplierIds.length === 1 && supplierIds[0] === vendor.id);
  return total !== undefined && (own ? ![own.total, own.subtotal, own.delivery, ...own.lines.map(({ cost }) => cost)].includes(total) : options.some((option) => option.total === total));
}

const goalPercents = (text) => [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*(?:%|persen\b|percent\b)/gi)].map(([, value]) => Number(value.replace(',', '.')));

// Persentase harus cocok dengan perbandingan porsi, biaya, atau stok yang diketahui, atau disebut pengguna.
function goalWrongPercent(text, state, options, talk = '') {
  const share = (parts, whole) => whole ? parts.map((part) => part / whole * 100) : [];
  const sums = [...goalPortionSums(state.cart)];
  const known = [100, ...goalPercents(talk), ...share(sums, Math.max(...sums)),
    ...planIngredients(state.cart, state.stock).flatMap(({ required, available, buy }) => share([available, buy], required)),
    ...options.flatMap(({ total, subtotal, delivery, lines }) => [state.budget, total, subtotal].flatMap((whole) => share([total, subtotal, delivery, (state.budget ?? 0) - total, ...lines.map(({ cost }) => cost)], whole)))];
  return goalPercents(text).some((value) => !known.some((part) => Math.abs(part - value) <= 1));
}

// "Hanya beras yang kurang" dan "setelah draf masih kurang" harus cocok dengan hitungan aplikasi. Nama bahan diganti @.
const goalShortageRules = {
  id: { only: /\bsatu-satunya\b[^.?!]*\b(?:kurang|kekurangan|dibeli)\b|\b(?:kurang|kekurangan)\b[^.?!]*\bsatu-satunya\b|\b(?:hanya|cuma)\s+(?:(?:bahan|stok)\s+)?@(?:(?:\s*,\s*|\s*,?\s*(?:dan|serta)\s+)@)*\s[^.?!]*\b(?:kurang|dibeli|(?:belum|tidak) cukup)\b|\b(?:kurang|dibeli|kekurangan(?:nya)?|(?:belum|tidak) cukup)\s+(?:(?:itu|adalah)\s+)?(?:hanya|cuma)\s+@/i,
    still: /\b(?:setelah|sesudah|meski(?:pun)?|walau(?:pun)?|dengan)\b[^.?!]*\b(?:draf|belanja|membeli|dibeli|opsi)\b[^.?!]*\b(?:(?:masih|tetap)\s+(?:kurang|kekurangan)|belum\s+(?:cukup|tertutup|terpenuhi))\b|\b(?:beli|membeli|cari|mencari|belanja|dapatkan|pesan|memesan|ambil)\w*\b[^.?!]*\b(?:sisa|kekurangan|bahan lain)(?:nya)?\b[^.?!]*\b(?:pemasok|tempat|toko|pasar) lain\b/i,
    not: /\b(?:tidak|nggak|gak|bukan|tanpa) (?:ada|perlu|harus)\b|\b(?:kalau|jika|bila|seandainya)\b/i },
  en: { only: /\bonly\s+(?:shortfall|shortage|gap|(?:missing|short)\s+(?:ingredient|item|thing)|(?:ingredient|item|thing)\b[^.?!]*\b(?:short|missing|needed|need|buy|lacking))\b|\bonly\s+(?:the\s+)?@(?:(?:\s*,\s*|\s*,?\s+and\s+)(?:the\s+)?@)*\s+(?:is|are|needs?|runs?|falls?)\b[^.?!]*\b(?:short|missing|needed|bought|enough|lacking|buying)\b|\b(?:short|missing|lacking)\s+(?:of\s+)?only\s+(?:of\s+)?(?:[\d.,]+\s*\w+\s+of\s+)?@|\bonly\s+(?:short|missing|lacking)\s+(?:of\s+)?(?:[\d.,]+\s*\w+\s+of\s+)?@/i,
    still: /\b(?:after|even with|despite|with)\b[^.?!]*\b(?:draft|shopping|buying|purchase|option)\b[^.?!]*\bstill\b[^.?!]*\b(?:short|missing|lacking|not enough|need to buy)\b|\b(?:buy|get|source|order|find)\b[^.?!]*\b(?:remaining|rest|missing|shortfall)\b[^.?!]*\b(?:elsewhere|(?:another|other|different) (?:supplier|store|vendor|source|market)s?)\b/i,
    not: /\b(?:nothing|not|no longer|if|without)\b|n['’]t\b/i }
};

function goalWrongShortage(sentence, needs, covered) {
  const rules = goalShortageRules[say('id', 'en')];
  // "Beras 2 kg + tambahan 1,25 kg" menghitung kekurangan dua kali, karena jumlah beli sudah menutupnya.
  if (covered && /\d\s*(?:kg|g|gram|liter|ml|butir|lembar|pcs|eggs?|sheets?)\b[^.?!;]*(?:\+|\bplus\b|\bditambah\b|\bdan\b|\band\b)\s*(?:(?:an|the)\s+)?(?:tambahan|ekstra|additional|extra|another)\s+\d/i.test(sentence)) return true;
  const { ingredients } = goalMentions(sentence);
  const marked = ingredients.toSorted((one, other) => other.start - one.start).reduce((text, { start, end }) => `${text.slice(0, start)}@${text.slice(end)}`, sentence.replace(/[\u2010-\u2013]/g, '-'));
  if (covered && rules.still.test(marked) && !rules.not.test(marked)) return true;
  const named = goalUnique(ingredients);
  return rules.only.test(marked) && (named.length ? needs.some(({ ingredient }) => !named.includes(ingredient)) : needs.length > 1);
}

// "Gudang Dapur lebih murah daripada Pasar Pagi" dicek dengan ongkir, harga bahan, total, atau jam tiba yang tercatat.
function goalWrongRanking(sentence, needs) {
  const found = purchaseSuppliers.flatMap((supplier) => [...sentence.matchAll(new RegExp(supplier.name, 'gi'))].map(({ index }) => ({ supplier, index }))).toSorted((one, other) => one.index - other.index);
  if (found.length !== 2 || found[0].supplier === found[1].supplier || /[+]|\b(?:opsi|options?|kombinasi|combination|gabungan|combined)\b/i.test(sentence)) return false;
  const [one, other] = found.map(({ supplier }) => supplier);
  const between = sentence.slice(found[0].index + one.name.length, found[1].index);
  const compared = (isEnglish() ? /\b(?:(cheaper|less expensive)|(more expensive|pricier)|(earlier|faster|sooner)|(later|slower))\b[^.?!]*\bthan\b/i
    : /\blebih (?:(murah|hemat)|(mahal)|(awal|cepat|pagi)|(lambat|lama|siang))\b[^.?!]*\b(?:dari(?:pada)?|dibanding(?:kan)?|ketimbang)\b/i).exec(between);
  if (!compared || /\b(?:tidak|bukan|nggak|not|tetapi|namun|but|sedangkan|while)\b|n['’]t\b/i.test(between)) return false;
  const [, cheaper, , earlier, later] = compared;
  if (earlier || later) return earlier ? one.arrival >= other.arrival : one.arrival <= other.arrival;
  const [id, second] = goalUnique(goalMentions(sentence).ingredients);
  const price = (supplier) => /\b(?:ongkir|ongkos|delivery|shipping)(?:nya)?\b/i.test(sentence) ? supplier.fee : id ? supplier.offers[id] && supplier.offers[id][1] / supplier.offers[id][0] : needs.length ? goalSupplierAlone(needs, supplier).option?.total : null;
  const [first, last] = [one, other].map(price);
  return !second && first != null && last != null && (cheaper ? first >= last : first <= last);
}

// "Pesanan tidak bisa diubah dari sini" keliru, karena perintah di chat ini memang mengubahnya.
const goalChatVoice = { id: /\b(?:aku|saya|kami|agen|stoksiap|chat|sini|balasan|jawaban|pesan ini)\b/i, en: /\b(?:I|we|agent|StokSiap|chat|here|reply|message)\b/i };
const goalDeniedChange = {
  id: /\b(?:tidak|nggak|enggak|gak|ga|tak|belum)\s+(?:bisa|dapat|mampu)\s+(?:\w+\s+)?(?:di|meng?|mem|men)?(?:ubah|ganti|tukar|tambah(?:kan)?|kurangi|edit|perbarui|sesuaikan|atur)\b(?=[^.?!]*\b(?:pesanan|menu|porsi|stok|draf|anggaran|rencana|risoles|nasi)|\s+(?:dari|di|lewat|melalui))/i,
  en: /\b(?:can(?:no|['’])t|can not|(?:not able|unable) to|not possible to)\s+(?:\w+\s+)?(?:be\s+)?(?:chang|edit|modif|updat|adjust|add|remov|replac|swap|alter)\w*\b(?=[^.?!]*\b(?:orders?|menu|portions?|dish(?:es)?|stock|draft|budget|deadline|plan|rolls?|rice)\b|\s+(?:from here|in this chat|here))/i
};

// "Anggaranmu sekarang Rp45.000" dan "batas tiba kini 08.00" harus sama dengan rencana yang tersimpan.
const goalLimitFiller = '(?:\\s*(?:kamu|anda|belanja|maksimal|sekarang|kini|saat ini|adalah|menjadi|jadi|tetap|masih|pukul|jam|is|now|currently|still|set|to|at|of|[:=]))*\\s*';

function goalWrongLimit(sentence, state) {
  const budget = new RegExp(`(?<!\\b(?:sisa|sisa dari|left of|rest of|of|dari) (?:the |your )?)\\b(?:budget|anggaran)(?:mu|nya)?${goalLimitFiller}(?=\\bRp)`, 'i').exec(sentence);
  if (budget && goalMoneyValues(sentence.slice(budget.index))[0] !== state.budget) return true;
  const deadline = new RegExp(`\\b(?:deadline|batas(?: waktu)? tiba|tenggat)(?:mu|nya)?${goalLimitFiller}(?=\\d)`, 'i').exec(sentence);
  const clock = deadline && goalClockValues(sentence.slice(deadline.index))[0];
  return clock != null && (state.deadline === null || clock !== goalClockValues(clockTime(state.deadline))[0]);
}

// Mengembalikan alasan penolakan. Angka yang boleh ditulis hanya yang ada di fakta, pesan pengguna, atau turunannya.
function goalReplyIssue(text, { state, facts, talk, options, current, needs = [], letter = null }) {
  const language = say('id', 'en');
  if (letter) {
    // Pesan untuk klien tidak boleh memuat urusan belanja. Uang dan jam hanya boleh berasal dari permintaan pengguna.
    const quoted = (text.match(/“[^”]*”|"[^"]*"/g) ?? []).join('\n');
    const source = letter.client ? letter.asked : `${letter.asked}\n${facts}`;
    const extra = (read) => read(text).some((value) => !read(source).includes(value));
    if (quoted.split(/\s+/).length < 8 || extra(goalMoneyValues) || extra(goalClockValues) || (letter.client && goalNamedSuppliers(text).some(({ name }) => !letter.asked.toLowerCase().includes(name.toLowerCase())))
      || goalInventedPortions(quoted, state, goalPlainCounts(talk), false)) return 'letter';
    text = text.replace(/“[^”]*”|"[^"]*"/g, ' ').trim();
    if (!text) return '';
  }
  // Contoh perintah di dalam tanda kutip bukan pengakuan bahwa pesanan sudah berubah. Kutipan lain, misalnya balasan untuk klien, diperiksa sebagai kalimat sendiri.
  const example = isEnglish() ? /^\W*(?:add|remove|cancel|double|halve|replace|swap|set|change|raise|lower|increase|reduce|cut|make|use)\b/i : /^\W*(?:tambah|kurangi|batalkan|hapus|gandakan|setengahkan|ganti|tukar|ubah|atur|naikkan|turunkan|jadikan|pakai|pilih)/i;
  const sentences = text.replace(/\b([ap])\.m\./gi, '$1m').replace(/“[^”]*”|"[^"]*"/g, (quote) => example.test(quote) ? ' ' : quote.split(/\s+/).length > 3 ? `\n${quote}\n` : quote).split(/(?<=[.!?])\s+|\n+/).filter((sentence) => sentence.trim());
  // "Tambah 10 risoles." tanpa penjelasan terbaca seperti perintah untuk pengguna.
  const order = sentences.length === 1 && !/[“"]/.test(text) && example.test(text) && goalMentions(text);
  if (order && order.dishes.length && !order.rest.replace(/\b(?:\d+|add|remove|cancel|double|halve|replace|swap|set|change|raise|increase|reduce|make|by|to|of|the|all|more|extra|and|with|for|from|portions?|tambah(?:kan)?|kurangi|batalkan|hapus|gandakan|setengahkan|ganti|tukar|ubah|atur|jadi(?:kan)?|menjadi|dengan|dari|ke|semua|lagi|dan|porsi)\b/g, '').replace(/\W/g, '')) return 'claim';
  const spokenCounts = goalPlainCounts(talk);
  for (const sentence of sentences) {
    if (goalDeniedChange[language].test(sentence) && goalChatVoice[language].test(sentence)) return 'claim';
    if (goalInventedPortions(sentence, state, spokenCounts, example.test(sentence))) return 'claim';
    if (goalWrongEveryDish(sentence, state.cart) || goalWrongVendorTotal(sentence, options)) return 'number';
    if (goalWrongShortage(sentence, needs, Boolean(current.length)) || goalWrongRanking(sentence, needs)) return 'fact';
    const conditional = goalConditionWords[language];
    if (goalClaimRules[language].some((rule) => [...sentence.matchAll(rule)].some(({ index }) => !conditional.test(sentence.slice(0, index))))) return 'claim';
    if (goalResultWords[language].test(sentence) && !conditional.test(sentence) && goalWrongPortions(sentence, state.cart)) return 'claim';
    if (goalNowWords[language].test(sentence) && !conditional.test(sentence)) {
      if (goalWrongPortions(sentence, state.cart) || goalWrongLimit(sentence, state)) return 'claim';
      const known = new Set([...goalMoneyValues(facts), ...goalClockValues(facts)]);
      if ([...goalMoneyValues(sentence), ...goalClockValues(sentence)].some((value) => !known.has(value))) return 'claim';
    }
  }
  const spoken = goalMoneyValues(talk);
  const named = [...text.matchAll(new RegExp(goalStockIds.map((id) => say(pantry[id].name, pantry[id].en.replace(/(?:es|s)$/, ''))).join('|'), 'gi'))]
    .flatMap(([name]) => goalStockIds.filter((id) => say(pantry[id].name, pantry[id].en).toLowerCase().startsWith(name.toLowerCase())));
  const offers = named.flatMap((id) => purchaseSuppliers.flatMap((supplier) => supplier.offers[id] ? [supplier.offers[id][1]] : []));
  const differences = (values) => values.flatMap((one, index) => values.slice(index + 1).map((other) => Math.abs(one - other)));
  const money = new Set([...goalMoneyValues(facts), ...spoken, ...options.flatMap(({ total, subtotal, delivery, lines }) => [total, subtotal, delivery, ...lines.filter(({ ingredient }) => named.includes(ingredient)).map(({ cost }) => cost)]),
    ...differences([state.budget ?? 0, ...options.map(({ total }) => total), ...spoken]), ...offers, ...differences([...new Set(offers)]),
    ...(/\b(?:packs?|kemasan)\b|\d ?[×x] ?(?:\d|Rp)/i.test(text) ? [...new Set(offers)].flatMap((price) => Array.from({ length: 19 }, (_, index) => price * (index + 2))) : [])]);
  const clocks = new Set([...goalClockValues(facts), ...goalClockValues(talk)]);
  if (/\bRp\b(?!\.?\s*\d)/i.test(text) || goalMoneyValues(text).some((value) => !money.has(value)) || goalClockValues(text).some((value) => !clocks.has(value))) return 'number';
  if ([...text.matchAll(goalExtraDelivery[language])].some(([, amount]) => options.some(({ total }) => total === goalMoneyValues(amount)[0]))) return 'number';
  // Selisih waktu harus cocok dengan jam yang diketahui. Lama memasak tidak ada di data.
  const spans = (words) => [...words.matchAll(/(?<![\d.,:])(?:(\d+)[\s-]*(?:jam|hours?|hrs?)\s+(?:(?:dan|and|lebih)\s+)?)?(\d+(?:[.,]\d+)?)[\s-]*(menit|minutes?|mins?|jam|hours?|hrs?)\b/gi)].map(([, hours = 0, value, unit]) => hours * 60 + Number(value.replace(',', '.')) * (/^[jh]/i.test(unit) ? 60 : 1));
  const gaps = new Set(differences([...clocks]));
  const compared = /\b(?:before|after|earlier|later|sooner|faster|slower|ahead|past|difference|gap|apart|margin|spare|sebelum|setelah|sesudah|lebih|selisih|beda|jarak|terlambat|telat|lewat|melewati|jeda)\w*\b/i;
  const quoted = new Set([...spans(facts), ...spans(talk)]);
  if (sentences.some((sentence) => spans(sentence).some((value) => !quoted.has(value) && !(gaps.has(value) && compared.test(sentence))))) return 'number';
  const counts = [...spokenCounts, ...sentences.flatMap((sentence) => goalPortionCounts(sentence).map(({ value }) => value))];
  return goalWrongPercent(sentences.join('\n'), state, current, talk) || goalWrongAmount(sentences, state, options, counts, goalAmountValues(talk), goalAmountValues(facts)) ? 'number' : '';
}

function goalPlainReply(content) {
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text || text.length > 1800 || (isEnglish() && goalIndonesianText(text))) return '';
  const tidy = text.replace(/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, '$1$2').replace(/^#{1,6}\s+/gm, '').replace(/^\s*[-*•]\s+/gm, '• ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n')
    .replace(goalMoneyText, (written, value, unit) => unit ? written : rupiah.format(Number(value.replace(/\D/g, ''))));
  return isEnglish() ? tidy.replace(/\b0(\d:[0-5]\d)(?=\s*[ap]\.?m)/gi, '$1') : tidy.replace(/\b([01]\d|2[0-3]):([0-5]\d)\b/g, '$1.$2');
}

// Perintah yang disarankan Groq dicoba dulu pada salinan rencana. Kalimat dengan perintah yang tidak berpengaruh dibuang.
const goalSuggestion = {
  id: /^\W*(?:(?:tolong|coba)\s+)?(?:tambah(?:kan)?|kurangi|batalkan|hapus|gandakan|setengahkan|ganti(?:kan)?|tukar|ubah|atur|tetapkan|naikkan|turunkan|jadikan|pakai|gunakan|pilih|ambil|beli|pesan|belanja|pindah|(?:m?undur|maju)kan|anggaran|batas|stok|utamakan|prioritaskan)\b|\b(?:habis|kosong|tersedia lagi)\W*$/i,
  en: /^\W*(?:please\s+)?(?:add|remove|cancel|double|halve|replace|swap|set|change|raise|lower|increase|reduce|cut|make|use|pick|choose|switch|buy|order|move|arrive|budget|deadline|prioriti[sz]e|drop|go with)\b|\bstock\b.*\d|\b(?:sold out|out of stock|back in stock)\W*$/i
};

async function goalCommandWorks(command, input, state, cheaper) {
  let trial;
  try { trial = await runGoalAgent({ ...validateGoalInput({ message: command.replace(/\[[^\]]*\]|…/g, ' '), state, history: [] }), accountAvailable: input.accountAvailable }, null); }
  catch { return false; }
  // "Tambah risoles" sah karena aplikasi akan menanyakan jumlahnya.
  if (trial.status === 'clarify') return trial.state.awaiting?.kind === 'portions' || Boolean(trial.state.pending);
  const [before, after] = [state, trial.state].map(goalDiscussionData);
  const total = ({ needs, best }) => needs.length ? best?.total ?? Infinity : 0;
  const changed = goalCartChanges(state.cart, trial.state.cart).length || goalStockIds.some((id) => state.stock[id] !== trial.state.stock[id]) || state.budget !== trial.state.budget || state.deadline !== trial.state.deadline
    || state.unavailable.length !== trial.state.unavailable.length || before.best?.id !== after.best?.id;
  return Boolean(changed) && !(cheaper && before.best && total(after) >= total(before));
}

async function goalCheckedCommands(text, input, state) {
  const language = say('id', 'en');
  const about = (quote) => { const { dishes, ingredients } = goalMentions(quote); return dishes.length || ingredients.length || goalNamedSuppliers(quote).length || /\d|\b(?:opsi|options?|anggaran|budget|batas|deadline|pemasok|suppliers?|stok|stock|porsi|portions?|menu|dish(?:es)?)\b/i.test(quote); };
  const quotes = [...new Set([...text.matchAll(/“([^”\n]+)”|"([^"\n]+)"/g)].map(([, one, other]) => one ?? other))]
    .filter((quote) => quote.trim().split(/\s+/).length <= 14 && /\S\s+\S/.test(quote) && !/\?\s*$/.test(quote) && goalSuggestion[language].test(quote) && about(quote));
  // Titik di "a.m." bukan akhir kalimat, kecuali diikuti kalimat baru.
  const split = (line) => line.replace(/\b([ap])\.m\.(?=[”"]?\s+(?:WIB\b|[^A-Z“"]))/g, '$1\u0001m\u0001').split(/(?<=[.!?][”")]?)\s+/).map((part) => part.replaceAll('\u0001', '.'));
  const lines = text.split('\n').map(split);
  const saving = /\b(?:hemat|irit|murah|save|saving|cheap\w*|less)\b|\b(?:turun|menurunkan|lower|reduce|cut)\w*\b[^.?!]*\b(?:biaya|total|harga|costs?|price|bill)\b/i;
  const rejected = [];
  for (const quote of quotes.slice(0, 4)) {
    const sentence = lines.flat().find((part) => part.includes(quote)) ?? '';
    if (!await goalCommandWorks(quote, input, state, saving.test(sentence) || saving.test(input.written))) rejected.push(quote);
  }
  if (!rejected.length) return text;
  console.warn('[StokSiap Groq saran dibuang]', rejected.length);
  const kept = lines.map((parts) => parts.filter((part) => !rejected.some((quote) => part.includes(quote))).join(' '));
  // Judul daftar yang kehilangan isinya ikut dibuang.
  const result = kept.filter((line, index) => !(lines[index].join('').trim() && !line.replace(/^•\s*/, '').trim()))
    .map((line, index, all) => /:\s*$/.test(line) && !/^•/.test(all.slice(index + 1).find((next) => next.trim()) ?? '') ? split(line).slice(0, -1).join(' ') : line)
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return result.split(/\s+/).length < 3 ? '' : result;
}

// Pertanyaan bebas dijawab model yang lebih besar, perintah dibaca model cepat. Keduanya saling menggantikan saat salah satunya kena batas.
const goalAnswerModel = 'openai/gpt-oss-120b';

async function completeGoalOpenTurn(complete, body, options) {
  try { return await complete(body, options); }
  catch (error) {
    if (!error.groq || !(error.groq.providerStatus === 429 || error.groq.kind === 'connection' || error.groq.providerStatus >= 500)) throw error;
    if (error.groq.limit) console.warn('[StokSiap Groq batas]', error.groq.limit);
    try { return await complete({ ...body, model: body.model === model ? goalAnswerModel : model }, options); }
    catch (backupError) {
      if (!backupError.groq) throw backupError;
      throw error;
    }
  }
}

// Rincian opsi, daftar pemasok, total, dan ongkir sudah lengkap di data, jadi tidak ditulis ulang oleh Groq.
const goalPlainData = {
  id: new RegExp(`^(?:(?:terus|lalu|nah|oh|eh|oke|jadi|sekarang|apa(?:kah)?|aku penasaran)[, ]+)*(?:ada (?:pemasok|supplier|opsi|pilihan|alternatif)(?:nya)? (?:pemasok )?(?:lain(?:nya)?|apa(?: saja| aja)?)(?: yang (?:memenuhi|masuk|sesuai|cocok|tepat waktu)[^.?!]*)?
|(?:apa (?:itu|isi|saja isi)(?:nya)?|isi(?:nya)?|jelaskan|rincian|detail|tampilkan|lihat)(?: (?:isi|rincian|detail|tentang|soal|dari))* (?:opsi|pilihan) (?:ke[- ]?)?(?:pertama|dua|tiga|empat|[1-4])(?: (?:itu )?apa(?: saja)?)?
|(?:opsi|pilihan) (?:ke[- ]?)?(?:pertama|dua|tiga|empat|[1-4]) (?:itu |isinya )?apa(?: saja| isinya)?
|berapa (?:jadinya )?(?:total|biaya|ongkir|semua)(?:nya)?(?: (?:belanja|biaya|harga|semua|draf|rencana)(?:nya|an|annya)?)*(?: (?:ini|itu|sekarang|di draf(?: ini)?|semuanya))*
|(?:total|biaya|ongkir)(?:nya)?(?: (?:belanja|biaya|harga|semua|draf)(?:nya|an|annya)?)*(?: (?:jadi|itu|ini|sekarang))* berapa)(?: (?:nggak|gak|ga|tidak|ya|sih|dong|saja|aja|sekarang|jadinya))*[ ?!.]*$`.replaceAll('\n', ''), 'i'),
  en: new RegExp(`^(?:(?:so|and|but|ok|okay|then|now)[, ]+)*(?:(?:are|is) there (?:any )?(?:other|another|more|different|alternative) (?:suppliers?|options?|choices?|vendors?|offers?)(?: (?:that|which) (?:fit|meet|match|work)[^.?!]*| available| within[^.?!]*)?
|(?:what(?:['’]s| is)(?: in(?:side)?)?|explain|describe|show(?: me)?|tell me about) (?:the )?(?:(?:option|choice) (?:number )?[1-4]|(?:first|second|third|fourth) (?:option|choice))
|(?:what(?:['’]s| is| are)|how much (?:is|are|does|do|will|would)) (?:(?:the|my|it|this|that) )*(?:total|delivery|shipping)(?: (?:cost|price|fee|shopping|bill|spending|amount)s?)*(?: (?:cost|be|now|in total|come to))*
|how much (?:is|does|will|would) (?:it|this|that|everything|the (?:draft|shopping|plan|whole thing)) (?:all )?(?:cost|be|come to)(?: in total| now| altogether)*)[ ?!.]*$`.replaceAll('\n', ''), 'i')
};

// `unanswered` dipakai untuk pesan yang bukan pertanyaan, saat Groq tidak bisa menjawabnya.
async function goalDiscussion(input, state, discussion, complete, onStep, unanswered = null) {
  const { letter } = discussion;
  const unavailable = !letter && goalUnavailableAnswer(input, state);
  if (unavailable) return goalChatAnswer(state, unavailable, 'local', onStep, say('Memeriksa data yang tersedia.', 'Checking what data is available.'));
  const data = goalDiscussionData(state);
  const focus = goalReadOption(input.message, input.focus, data.plan, discussion.listing);
  const assumptions = state.estimateStock ? data.rows.filter(({ available }) => available === null).map((item) => itemInText(item)) : [];
  const offer = letter ? '' : goalOfferAnswer(input.message, state);
  const lookup = letter ? letter.text : goalRecipeAnswer(input.message);
  const feature = lookup ? '' : goalProductAnswer(input.message, input);
  const contextual = discussion.topic === 'help' && !/^(?:hai|halo|selamat|bisa bantu apa)\b/i.test(input.message)
    ? say('Aku belum bisa memastikan jawabannya dari data StokSiap yang tersedia. Sebutkan bahan, menu, pemasok, atau bagian draf yang ingin kamu periksa.', 'I cannot confirm that from the StokSiap data I have. Name an ingredient, a dish, a supplier, or the part of the draft you want to check.')
    : goalDescribeDiscussion(state, discussion, data, focus);
  const fallback = lookup || (contextual + (assumptions.length ? say(`\n\nAngka ini memakai asumsi stok 0 untuk ${listText(assumptions)}.`, `\n\nThese figures assume zero stock of ${listText(assumptions)}.`) : ''));
  const respond = (text, provider) => goalChatAnswer(state, text, provider, onStep, say('Menjawab dari data dan panduan StokSiap.', 'Answering from StokSiap data and its product guide.'), focus?.id);
  const failed = (reason) => unanswered ? unanswered(reason) : { ...respond(fallback, 'local'), fallback: reason };
  if (offer) return respond(offer, 'local');
  if (feature) {
    const dataQuestion = discussion.topic !== 'help' && /\b(?:angka|total|ongkir|kurang|harga|berapa|terlambat)\b/i.test(input.message);
    return respond(dataQuestion ? `${fallback}\n\n${feature}` : feature, 'local');
  }
  if (discussion.topic === 'acknowledgement' || discussion.topic === 'approval' || (data.best && goalPlainData[say('id', 'en')].test(input.written))) return respond(fallback, 'local');
  const waiting = !letter && goalWaitingAnswer(input.written, state, data);
  if (waiting) return respond(discussion.topic === 'ingredients' && data.rows.length ? contextual : waiting, 'local');
  if (!complete) return failed('not-configured');
  // Daftar opsi sudah lengkap di fakta, jadi ringkasannya tidak perlu dikirim dua kali.
  const repeated = discussion.topic === 'help' || (discussion.topic === 'suppliers' && data.best && !focus && !discussion.ingredient);
  const facts = letter ? goalLetterFacts(state, letter) : goalConversationFacts(input, state, data, focus, repeated ? '' : fallback);
  const history = goalRecentTalk(letter ? input.history.filter(({ role }) => role === 'user') : input.history);
  const system = goalReplyInstructions();
  const options = data.plan ? [...data.plan.withinBudget, data.plan.cheapestOnTime, data.plan.affordableLater, data.plan.earliest].filter(Boolean) : [];
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: JSON.stringify(goalForModel({ fakta: facts, percakapan: history, pertanyaan: input.written })) }
  ];
  const started = Date.now();
  let calls = 0;
  let issue = '';
  const ask = (body, limits) => { calls += 1; return complete(body, limits); };
  // Jawaban yang tidak lolos pemeriksaan diminta ulang satu kali ke model lainnya, disertai alasannya.
  for (const name of [goalAnswerModel, model]) {
    let content = '';
    try {
      const completion = await completeGoalOpenTurn(ask, { model: name, temperature: 0.2, reasoning_effort: 'low', max_completion_tokens: 640, messages }, { timeoutMs: 6500 });
      const choice = completion?.choices?.[0];
      if (choice?.finish_reason !== 'length') content = choice?.message?.content;
    } catch (error) {
      if (!error.groq) throw error;
      if (issue) break;
      return failed('provider');
    }
    if (typeof content === 'string' && /^\W*OUT_OF_SCOPE\b/.test(content)) return respond(goalOutsideAnswer(), 'local');
    const written = goalPlainReply(content?.replace?.(/\s*\bOUT_OF_SCOPE\b\s*/g, ' '));
    const text = written && !letter ? await goalCheckedCommands(written, input, state) : written;
    issue = !text && written ? 'command' : text ? goalReplyIssue(text, { state, facts: `${JSON.stringify(facts)}\n${goalRecipeList()}`, talk: [...history.map(({ content: said }) => said), input.written].join('\n'), options, current: [data.best, focus].filter(Boolean), needs: data.needs, letter }) : 'empty';
    if (!issue && letter) return respond(`${text}\n\n${say('Periksa dulu sebelum dikirim. StokSiap tidak mengirim pesan apa pun.', 'Check it before you send it. StokSiap does not send any messages.')}`, 'groq');
    if (!issue) return respond(text, 'groq');
    console.warn('[StokSiap Groq jawaban ditolak]', issue);
    if (calls > 1 || Date.now() - started > 6000) break;
    messages.push(...(written ? [{ role: 'assistant', content: written }] : []), { role: 'user', content: {
      claim: say('Jawaban itu ditolak: isinya seolah pesanan berubah, menyebut jumlah porsi yang tidak ada di fakta, atau bilang chat ini tidak bisa mengubah pesanan.', 'That answer was rejected: it sounds as if the order changed, gives a number of portions that is not in the facts, or says this chat cannot change the order.'),
      command: say('Jawaban itu ditolak: perintah yang disarankan tidak berpengaruh atau tidak dikenali. Pakai bentuk perintah yang ada di aturan, atau jawab tanpa saran perintah.', 'That answer was rejected: the suggested command has no effect or is not recognized. Use one of the command forms in the rules, or answer without suggesting a command.'),
      fact: say('Jawaban itu ditolak: isinya bertentangan dengan kesimpulan atau perbandingan pemasok di fakta.', 'That answer was rejected: it contradicts the conclusions or the supplier comparison in the facts.'),
      letter: say('Jawaban itu ditolak: tulis pesannya di dalam satu pasang tanda kutip “ ”, tanpa biaya belanja, anggaran, pemasok, jam bahan tiba, atau jumlah porsi yang tidak ada di fakta.', 'That answer was rejected: put the message inside one pair of quotation marks “ ”, without shopping costs, the budget, suppliers, ingredient arrival times, or portion numbers that are not in the facts.'),
      number: say('Jawaban itu ditolak: ada angka, takaran, jam, atau hitungan yang tidak cocok dengan fakta. Total sudah termasuk ongkir.', 'That answer was rejected: it has a number, amount, time, or calculation that does not match the facts. Totals already include delivery.'),
      empty: say('Jawaban itu kosong, terlalu panjang, atau tidak memakai bahasa Indonesia.', 'That answer was empty, too long, or not in English.')
    }[issue] + say(' Jawab lagi pertanyaan yang sama dengan singkat, hanya dari fakta.', ' Answer the same question again, briefly and only from the facts.') });
  }
  // Klaim perubahan diganti dengan isi pesanan yang sebenarnya.
  if (issue === 'claim' && discussion.topic === 'help') return { ...respond(goalUnchangedAnswer(state), 'local'), fallback: 'invalid-response' };
  return failed('invalid-response');
}

const goalOrderList = (cart) => listText(menus.filter(({ id }) => cart[id]).map((menu) => say(`${menu.name} ${number.format(cart[menu.id])} porsi`, `${countOf(cart[menu.id], 'portion')} of ${menu.en}`)));

function goalUnchangedAnswer(state) {
  const order = goalOrderList(state.cart);
  return `${order ? say(`Pesan ini belum mengubah pesanan. Yang aktif sekarang ${order}.`, `This message has not changed the order. It currently has ${order}.`) : say('Pesan ini belum mengubah pesanan. Pesanan masih kosong.', 'This message has not changed the order. It is still empty.')} ${
    say('Untuk mengubahnya, tulis perintahnya, misalnya “Tambah 20 risoles” atau “Gandakan risoles”.', 'To change it, write a command such as “Add 20 vegetable rolls” or “Double the rolls”.')}`;
}

function goalPreview(state, args, onStep, offer = false) {
  if (!args) return goalChatAnswer(state, say('Aku belum bisa membaca semua angkanya. Sebutkan anggaran, stok atau perubahan porsi dengan satu nilai pasti per bidang.', 'I could not read every number in that message. Give one exact value for each budget, stock, or portion change.'),
    'local', onStep, say('Meminta angka yang jelas tanpa mengubah draf.', 'Asking for clear numbers without changing the draft.'));
  let hypothetical;
  try { hypothetical = resolveGoalObservation(observeGoalUpdate(state, args, () => {}), 'local', () => {}); }
  catch (error) {
    return goalChatAnswer(state, `${say('Angkanya perlu diperjelas.', 'The numbers need to be clearer.')} ${error.message}`, 'local', onStep, say('Menolak angka yang tidak valid.', 'Rejecting numbers that are not valid.'));
  }
  const { status, option } = hypothetical;
  const conditions = [
    ...(args.budget == null ? [] : [say(`anggaran ${rupiah.format(args.budget)}`, `a budget of ${rupiah.format(args.budget)}`)]),
    ...(args.deadline ? [say(`batas tiba ${clockTime(args.deadline)}`, `an arrival deadline of ${clockTime(args.deadline)}`)] : []),
    ...(args.changes || []).map(({ menuId, operation, portions }) => {
      const menu = menus.find(({ id }) => id === menuId);
      if (operation === 'set' && !portions) return say(`${menu.name} dibatalkan`, `${menu.en} canceled`);
      return say(operation === 'set' ? `${menu.name} jadi ${portions} porsi` : `${operation === 'add' ? 'tambah' : 'kurangi'} ${portions} porsi ${menu.name}`,
        operation === 'set' ? `${menu.en} at ${countOf(portions, 'portion')}` : `${countOf(portions, operation === 'add' ? 'more portion' : 'fewer portion')} of ${menu.en}`);
    }),
    ...(args.stockUpdates || []).map(({ ingredient, quantity }) => say(`stok ${itemInText(pantry[ingredient])} ${sizeText(quantity, pantry[ingredient])}`, quantity ? `${amountOf(quantity, pantry[ingredient])} in stock` : `no ${itemInText(pantry[ingredient])} in stock`)),
    ...(args.unknownStock || []).map((id) => say(`stok ${itemInText(pantry[id])} belum dicek`, `the stock of ${itemInText(pantry[id])} not checked`)),
    ...(args.supplierChanges || []).map(({ supplierId, available }) => {
      const { name } = purchaseSuppliers.find(({ id }) => id === supplierId);
      return available ? say(`${name} tersedia lagi`, `${name} back in stock`) : say(`${name} habis`, `${name} sold out`);
    }),
    ...(args.priority ? [args.priority === 'arrival' ? say('prioritas tiba paling awal', 'the earliest arrival as the priority') : say('prioritas biaya terendah', 'the lowest cost as the priority')] : [])
  ];
  let text = `${say('Dengan', 'With')} ${listText(conditions)}, `;
  if (status === 'draft') {
    text += say(`opsinya ${goalVendorNames(option)} seharga ${rupiah.format(option.total)}, tiba ${goalArrival(option)}.`, `the option is ${goalVendorNames(option)} for ${rupiah.format(option.total)}, arriving at ${goalArrival(option)}.`);
    const baseline = goalDiscussionData(state).best;
    if (baseline && baseline.total !== option.total) {
      const delta = option.total - baseline.total;
      text += say(` Itu ${rupiah.format(Math.abs(delta))} ${delta < 0 ? 'lebih murah' : 'lebih mahal'} dari drafmu.`, ` That is ${rupiah.format(Math.abs(delta))} ${delta < 0 ? 'less' : 'more'} than your draft.`);
    }
    for (const { ingredient } of args.stockUpdates ?? []) {
      const item = pantry[ingredient];
      const bought = option.lines.filter((line) => line.ingredient === ingredient).reduce((sum, line) => sum + line.amount, 0);
      text += bought ? say(` Jumlah beli ${itemInText(item)} ${sizeText(bought, item)}.`, ` You would buy ${amountOf(bought, item)}.`) : say(` ${item.name} tidak perlu dibeli.`, ` You would not need to buy ${itemInText(item)}.`);
    }
  }
  else if (status === 'blocked') {
    text += say('belum ada pemasok yang memenuhi semua batas.', 'no supplier meets every limit.');
    if (hypothetical.cheapestOnTime) text += say(` Biaya minimum untuk tiba tepat waktu ${rupiah.format(hypothetical.cheapestOnTime.total)}.`, ` The lowest cost for arriving on time is ${rupiah.format(hypothetical.cheapestOnTime.total)}.`);
  }
  else if (status === 'sufficient') text += say('stok yang ada sudah cukup.', 'the current stock is enough.');
  else text += `${say('aku masih perlu data ini.', 'I still need one more detail.')} ${hypothetical.question}`;
  const apply = offer && (['draft', 'sufficient'].includes(status) || (status === 'blocked' && args.stockUpdates?.length)) ? say(` Kirim “${goalPatchCommand(args)}” untuk menerapkannya.`, ` Send “${goalPatchCommand(args)}” to apply it.`) : '';
  return goalChatAnswer(state, `${text} ${say('Ini baru hitungan, pesananmu belum berubah.', 'This is only a calculation. Your order has not changed.')}${apply}`, 'local', onStep, say('Mengecek dampak perubahan pada salinan draf.', 'Checking the effect of the change on a copy of the draft.'));
}

// Instruksi dan tabel nama selalu sama, jadi ditaruh di depan. Isi pesan dan rencana menyusul di pesan pengguna.
const goalInstructions = () => [...say([
  'Kamu membaca perintah dapur katering untuk StokSiap. Panggil atur_tujuan satu kali. Aplikasi menghitung dan memeriksa hasilnya.',
  'Isi hanya perubahan yang tertulis di pesan terbaru, semuanya dalam satu panggilan. konteks berisi keadaan yang sudah berlaku, jadi jangan diulang.',
  'operation add menambah, subtract mengurangi, set menetapkan jumlah akhir. Membatalkan menu berarti set 0.',
  'Jangan menebak. Jika jumlah porsi, menu, anggaran, atau jam tidak jelas, isi question saja dengan satu pertanyaan singkat berbahasa Indonesia. Tambah atau kurangi tanpa angka harus ditanyakan; jangan memakai 1 atau menghapus semuanya.',
  'Stok memakai satuan di tabel, misalnya wortel 0,25 kg menjadi {ingredient: "carrot", quantity: 250}. Stok yang belum dicek masuk unknownStock tanpa question.',
  'budget ditulis dalam rupiah penuh, 50 ribu menjadi 50000. deadline memakai HH:MM, 7 pagi menjadi 07:00.',
  'Jika konteks memuat pending dan pertanyaanTertunda, pesan terbaru adalah jawabannya; terapkan gabungannya jika jelas. stokTerkonfirmasi sudah tercatat, jangan ditanyakan lagi.',
  'Jika pesan hanya bertanya atau menyapa, isi discussion saja. Jika ada larangan atau perintah yang bertentangan, isi question.'
], [
  'You read catering kitchen commands for StokSiap. Call atur_tujuan once. The app calculates and checks the result.',
  'Fill in only the changes written in the latest message, all in one call. context holds what already applies, so do not repeat it.',
  'operation add increases, subtract decreases, and set gives the final number. Canceling a dish means set 0.',
  'Do not guess. If the portions, dish, budget, or time are unclear, fill in question only, with one short question. Always write it in English. Ask when an add or remove instruction has no number; do not use 1 or remove everything.',
  'Stock uses the units in the table, so 0.25 kg of carrots becomes {ingredient: "carrot", quantity: 250}. Stock that has not been checked goes into unknownStock without a question.',
  'Write budget in full rupiah, so 50k becomes 50000. Write deadline as HH:MM, so 7 a.m. becomes 07:00.',
  'If context has pending and pendingQuestion, the latest message is the answer; apply the combined result if it is clear. pending may be written in Indonesian. confirmedStock is already recorded, so do not ask about it again.',
  'If the message only asks something or greets, fill in discussion only. If it contains a prohibition or a conflict, fill in question.'
]), `Menu: ${menus.map((menu) => `${menu.id} = ${menuName(menu)}`).join('; ')}.`,
`${say('Bahan', 'Ingredients')}: ${Object.entries(pantry).map(([id, item]) => `${id} = ${itemName(item)} (${unitName(item.base)})`).join('; ')}.`,
`${say('Pemasok', 'Suppliers')}: ${purchaseSuppliers.map(({ id, name }) => `${id} = ${name}`).join('; ')}.`].join('\n');

const goalCommandContext = (state) => Object.fromEntries(Object.entries({
  pesanan: state.cart, anggaran: state.budget, batasTiba: state.deadline, prioritas: state.priority, pemasokHabis: state.unavailable.length ? state.unavailable : null,
  menungguJawaban: state.awaiting?.kind === 'stock' ? say(`stok ${itemInText(pantry[state.awaiting.ingredient])}`, `stock of ${itemInText(pantry[state.awaiting.ingredient])}`) : state.awaiting?.kind,
  pending: state.pending, pertanyaanTertunda: state.pendingQuestion
}).filter(([, value]) => value != null && value !== ''));

const goalGratitude = /\b(?:terima\s?kasih|makasih|trims|thanks|thank you)\b/i;
const goalClosing = ({ message, written }) => goalThanks.test(message) || goalThanks.test(written);
const goalThanks = /^(?:(?:oke|ok|sip|baik)[, ]+)?(?:(?:terima\s?kasih|makasih|trims|thanks)\b|(?:sudah |udah )?cukup(?: (?:segitu|sekian|dulu|itu|aja|saja|ya))*[.! ]*$|that(?:['’]s| is) (?:enough|all|it)(?:[, ]+(?:for now|thanks?|thank you))*[.! ]*$)/i;

function goalFallback(input, observation, reason, onStep, provider, confirmedPatch) {
  if (observation) return { ...resolveGoalObservation(observation, provider, onStep), fallback: reason };
  const { state } = input;
  if (confirmedPatch) return { ...goalStructuredResult(state, confirmedPatch, onStep), fallback: reason };
  const thanks = goalClosing(input);
  const hint = say('Tulis satu perubahan dengan nama menu dan jumlah porsi, misalnya “Tambah 20 risoles”.',
    'Write one change with the dish name and number of portions, for example “Add 20 vegetable rolls”.');
  const text = state.awaiting && state.pendingQuestion ? state.pendingQuestion
    : thanks ? goalDescribeDiscussion(state, { topic: 'acknowledgement', closing: !goalGratitude.test(input.written) }, goalDiscussionData(state))
    : goalMutationIntent(goalCommandText(input.message)) ? `${say('Pesanan belum berubah.', 'The order has not changed.')} ${hint}` : hint;
  return { ...goalChatAnswer(state, text, 'local', onStep, say('Menjaga pesanan sambil meminta instruksi yang lebih jelas.', 'Keeping the order as it is while asking for a clearer instruction.'), input.focus), fallback: reason };
}

const goalDeclined = /^(?:(?:nggak|gak|ga|tidak|tak)\s+jadi|batal|lupakan)(?:\s+(?:aja|saja|deh|ya|dulu))*[.!]*$/i;

// Perubahan pesanan selalu dilaporkan dari data, bukan dari kalimat jawaban.
async function runGoalAgent(input, complete, onStep = () => {}) {
  const turn = goalResumeCommand(input);
  const answered = await goalTurn(turn, complete, onStep);
  const { pending, pendingQuestion } = input.state;
  // Pertanyaan di sela-sela tidak menghapus perubahan yang masih menunggu nama menu.
  if (answered.status === 'answer' && !answered.state.pending && goalUnfinished.test(pending) && !turn.dropped) answered.state = { ...answered.state, pending, pendingQuestion };
  const orderChanges = goalCartChanges(input.state.cart, answered.state.cart);
  const result = orderChanges.length ? { ...answered, orderChanges } : answered;
  const notes = result.status === 'answer' ? '' : goalSaidNotes(turn.said, result, input.written);
  return notes ? { ...result, notice: [result.notice, notes].filter(Boolean).join(' ') } : result;
}

// "Halo kak, tambah 10 risoles" tetap sebuah perintah, bukan sapaan saja.
const goalHello = /^(?:(?:halo|hai|hei|permisi|assalamu['’ ]?alaikum|selamat (?:pagi|siang|sore|malam))(?:\s+(?:semua(?:nya)?|kak|kakak|min|admin|mas|mbak|pak|bu|bos|agen|stoksiap))*(?:\s*[,.!]+\s*|\s+))+(?=\S)/i;

async function goalTurn(input, complete, onStep) {
  if (!/[?]/.test(input.message) && !goalGreeting.test(input.message) && goalHello.test(input.message)) input = { ...input, message: input.message.replace(goalHello, '') };
  let { state } = input;
  const asked = goalAskedCommand(input.message, state);
  const command = asked || goalCoreCommand(goalCommandText(input.message), state);
  const politeInstruction = asked || (/^(?:tolong|mohon|bisa(?:kah)?\s+tolong)\s+/i.test(input.message) && goalMutationIntent(command));
  const directQuestion = !asked && (goalAdviceQuestion.test(input.message) || /\b(?:berapa|kenapa|mengapa|bagaimana|gimana)\b/i.test(input.message)
    || (!politeInstruction && (/[?]\s*$/.test(input.message) || /^(?:halo|hai|apa(?:kah)?|kok|kapan|di mana|siapa|jelaskan|boleh jelaskan|bisa jelaskan|maksudnya)\b/i.test(command))));
  if (!directQuestion && !/[?]/.test(input.message) && !state.pending && !state.awaiting) {
    const portions = goalPortionsWithFixedBudget(command, state);
    if (portions) return goalStructuredResult(state, portions, onStep);
  }
  // "We don't have any carrots" saat stok wortel ditanyakan berarti stoknya 0, bukan pertanyaan tentang menu tanpa wortel.
  const reading = state.awaiting && !directQuestion ? readGoalReply(input.message, state.awaiting) : null;
  const answering = Boolean(reading?.update || reading?.estimate);
  const calledOff = !answering && !input.settled && !directQuestion && !goalDeclined.test(input.message) && !goalReadChanges(command, state) ? goalCalledOff(input, command, state) : null;
  const declined = goalDeclined.test(input.message) || Boolean(calledOff && (input.asking || state.pending || state.awaiting?.kind === 'portions'));
  if (declined) input.dropped = true;
  const settled = answering || declined || state.pending || input.settled ? '' : calledOff?.command || (!calledOff && !directQuestion && goalCalledOffParts(input, command, state));
  if (settled) return goalTurn({ ...input, state, message: settled, settled: true }, complete, onStep);
  if (calledOff?.text && !declined) return goalChatAnswer(state, calledOff.text, 'local', onStep, say('Menahan pembaruan karena ada pembatalan.', 'Holding the update because something was called off.'), input.focus);
  if (declined || calledOff?.hold || goalPauseInstruction.test(input.message)) {
    const asking = state.awaiting?.kind === 'portions' || state.awaiting?.recheck;
    const dropped = declined && Boolean(input.asking || state.pending || asking);
    if (declined) state = { ...state, pending: '', pendingQuestion: '', pendingPortions: {}, awaiting: asking ? null : state.awaiting };
    // Tanpa draf, panel sedang menampilkan pertanyaan yang dibatalkan. Keadaan rencananya ditampilkan lagi.
    if (dropped && !goalDiscussionData(state).best) return { ...goalStructuredResult(state, {}, onStep), notice: say('Oke, perubahan tadi dibatalkan.', 'Okay, that change is dropped.') };
    return goalChatAnswer(state, say('Rencana tetap seperti semula. Kalau ada perubahan yang ingin diterapkan, kirim perubahan itu dalam pesan terpisah.', 'The plan stays as it was. If there is a change you do want, send it in a separate message.'),
      'local', onStep, say('Menahan pembaruan karena ada larangan.', 'Holding the update because the message says not to change something.'), input.focus);
  }
  // Pesan yang seluruh isinya terbaca sebagai pesanan tidak dicari jawabannya di tempat lain.
  const extra = !answering && !directQuestion && !state.pending && !goalReadChanges(command, state) ? goalSaidExtra(command, state) : null;
  const said = extra ?? (!answering && !directQuestion && !state.pending ? goalSaidOrder(command, state) : null);
  const news = goalSaysNew(said, state);
  // "Wortel sama telur belum dicek" menjawab pertanyaan stoknya, jadi estimasinya langsung dihitung dan pertanyaannya tidak diulang.
  if (news && said.complete && goalOnlyUnchecked(said.patch, state)) return goalStockEstimate(applyGoalUpdate(state, said.patch), onStep);
  // "Acaranya jam 12 siang" belum menjawab jam bahan tiba, jadi pertanyaannya menyebut jam makanannya.
  if (state.awaiting?.kind === 'deadline' && said?.complete && Object.keys(said.patch).join() === 'event') return goalClarification({ ...state, awaiting: { kind: 'deadline', event: said.patch.event } }, 'local', onStep);
  const told = answering || (news && said.complete);
  if (told && said) input.said = said;
  const changeStatus = !told && !goalMutationIntent(command) && goalChangeStatus(input, state);
  if (changeStatus) return goalChatAnswer(state, changeStatus, 'local', onStep, say('Membaca data StokSiap tanpa mengubah rencana.', 'Reading StokSiap data without changing the plan.'), input.focus);
  const weighed = !told && !directQuestion && !goalMutationIntent(command) && goalWeighed(command, state);
  if (weighed?.message) return goalTurn({ ...input, state, message: weighed.message }, complete, onStep);
  if (weighed?.text) return goalChatAnswer(state, weighed.text, 'local', onStep, say('Membaca data StokSiap tanpa mengubah rencana.', 'Reading StokSiap data without changing the plan.'), input.focus);
  if (weighed) return goalPreview(state, weighed.patch, onStep, true);
  const lowStock = !told && !directQuestion && !state.pending && goalLowStock(input, state);
  if (lowStock) return goalClarification(lowStock.state, 'local', onStep, lowStock.question);
  // "Pilih yang paling murah" saat anggaran ditanyakan dijawab dengan belanja minimalnya. Perintah lain dijalankan sebagai perintah.
  const ordered = goalMutationIntent(command) && !/^(?:cek|hitung)\b/i.test(command) && (state.awaiting?.kind !== 'budget' || /\d/.test(command));
  const unsure = !told && !ordered && goalUnsureAnswer(input, state);
  if (unsure) return goalChatAnswer(state, unsure, 'local', onStep, say('Menghitung pada salinan rencana tanpa mengubah drafnya.', 'Calculating on a copy of the plan without changing the draft.'), input.focus);
  const enough = !told && goalEnoughAnswer(input.written, state);
  if (enough) return goalChatAnswer(state, enough, 'local', onStep, say('Membandingkan kebutuhan pesanan dengan stok yang tercatat.', 'Comparing what the order needs with the recorded stock.'), input.focus);
  const planned = !told && goalPlannerAnswer(input.written, command, state);
  if (planned) return goalChatAnswer(state, planned, 'local', onStep, say('Menghitung pada salinan rencana tanpa mengubah drafnya.', 'Calculating on a copy of the plan without changing the draft.'), input.focus);
  const letter = !told && goalCustomLetter(input.written, state);
  if (letter && !(letter.client && goalUnavailableAnswer(input, state)) && !goalMutationIntent(command) && !goalReadChanges(command, state)) return letter.ready ? goalDiscussion(input, state, { topic: 'help', letter }, complete, onStep)
    : goalChatAnswer(state, letter.text, 'local', onStep, say('Membaca data StokSiap tanpa mengubah rencana.', 'Reading StokSiap data without changing the plan.'), input.focus);
  const budgetCapacity = !told && goalBudgetCapacity(input.written, state);
  if (budgetCapacity) return goalChatAnswer(state, budgetCapacity, 'local', onStep, say('Menghitung batas porsi pada salinan rencana.', 'Working out the portion limit on a copy of the plan.'), input.focus);
  const simulation = !told && goalSimulation(input.message, directQuestion, state);
  if (simulation) {
    if (goalAlternatives.test(input.message)) {
      return goalChatAnswer(state, say('Mau dihitung yang mana dulu? Sebutkan satu angka untuk kondisi yang ingin dibandingkan.', 'Which one should I work out first? Give one number for the condition you want to compare.'),
        'local', onStep, say('Meminta satu angka pembanding sambil menjaga rencana aktif.', 'Asking for one number to compare while keeping the active plan.'));
    }
    return goalPreview(state, simulation.patch, onStep);
  }
  const vague = !told && !extra && goalVagueChange(input, command, state);
  if (vague && !goalReadChanges(command, state) && !explicitGoalUpdate(command, goalStockStatement(command), state) && !goalOfflineUpdate(command, true)?.changes?.length) {
    if (vague.ask) return goalPortionClarification({ ...state, pending: vague.pending, pendingPortions: {} }, vague.ask, onStep);
    return goalClarification(vague.command ? { ...state, pending: vague.command, pendingQuestion: vague.question } : state, 'local', onStep, vague.question);
  }
  const doubt = !told && (extra || !goalMutationIntent(command)) && !goalReadChanges(command, state) ? goalSaidQuestion(said, state, input.written) : null;
  if (doubt?.message) return goalTurn({ ...input, state, message: doubt.message }, complete, onStep);
  if (doubt?.answer) return goalChatAnswer(state, doubt.answer, 'local', onStep, say('Membandingkan pesan dengan pesanan sekarang.', 'Comparing the message with the current order.'), input.focus);
  if (doubt) return goalClarification({ ...state, pending: doubt.pending, pendingQuestion: doubt.question }, 'local', onStep, doubt.question);
  if (said?.clear && said.uncounted.length && !said.differs.length && !/\d/.test(said.unread.join(' ')) && (!said.unread.length || (!Object.keys(state.cart).length && news))) {
    // "Mau bikin nasi ayam kuning besok, budget 1 juta" tinggal kurang jumlah porsinya.
    const base = Object.keys(said.patch).length ? applyGoalUpdate(state, said.patch) : state;
    input.said = said;
    return goalPortionClarification({ ...base, pending: said.uncounted.map((id) => `tambah ${goalMenu(id).name.toLowerCase()}`).join('; '), pendingPortions: {} }, { menuId: said.uncounted[0], operation: 'add' }, onStep);
  }
  const mutationIntent = !directQuestion && (goalMutationIntent(command) || Boolean(goalOrderChange(command, state)) || (news && !said.differs.length));
  const pendingPortions = !directQuestion && goalResolvePendingPortions(input, onStep);
  if (pendingPortions) return pendingPortions;
  const questionTopic = !mutationIntent && goalQuestionTopic(input.message);
  const direct = !answering && !mutationIntent && !state.pending && (goalGreeting.test(input.message) ? goalDescribeDiscussion(state, { topic: 'help' }, goalDiscussionData(state))
    : goalCapacityAnswer(input.written, state) || goalWithoutAnswer(input.written, state) || goalUsageAnswer(input.written, state) || goalArrivalAnswer(input.written, state) || goalMeatlessAnswer(input.written, state)
      || goalCostChangeAnswer(input, state) || goalNextStepAnswer(input.written, state) || goalSummaryAnswer(input.written, state));
  if (direct) return goalChatAnswer(state, direct, 'local', onStep, say('Membaca data StokSiap tanpa mengubah rencana.', 'Reading StokSiap data without changing the plan.'), input.focus);
  const knowledgeAnswer = !mutationIntent && (goalRecipeAnswer(input.message) || goalOfferAnswer(input.message, state) || goalProductAnswer(input.message, input));
  const openQuestion = !mutationIntent && (directQuestion || Boolean(knowledgeAnswer) || /\b(?:berapa|kenapa|mengapa)\b/i.test(input.message));
  const contextAnswer = !mutationIntent && goalContextAnswer(input.message, state);
  if (contextAnswer && !goalUnavailableAnswer(input, state) && (!knowledgeAnswer || /\b(?:menu apa saja|apa saja menu|daftar menu(?:nya)? apa)\b/i.test(input.message))) return goalChatAnswer(state, contextAnswer, 'local', onStep, say('Membaca data StokSiap tanpa mengubah rencana.', 'Reading StokSiap data without changing the plan.'), input.focus);
  const stockStatement = !openQuestion && goalStockStatement(command.replace(/^(?:ubah|catat|atur|perbarui|set)\s+(?=stok\b)/i, ''));
  if (stockStatement && stockStatement.quantity === null) {
    const name = itemInText(pantry[stockStatement.ingredient]);
    return goalClarification(goalAskStock(state, stockStatement.ingredient), 'local', onStep, say(`Periksa jumlah dan satuan ${name}. Tulis satu angka yang valid, tanpa titik sebagai pemisah ribuan.`, `Check the amount and unit for ${name}. Enter one valid number without a thousands separator.`));
  }
  const stated = !openQuestion && explicitGoalUpdate(command, stockStatement, state);
  // Bagian yang tampak kurang bisa jadi hanya awal dari beberapa perintah yang jelas.
  const named = stated?.question || stated?.ask ? goalReadChanges(command, state) ?? stated : stated || (told && said ? said.patch : stated);
  const amountOnly = goalStockAmount.exec(normalizeGoalStock(input.message));
  const olderStock = pendingGoalStock(state);
  const assumedStock = state.estimateStock && amountOnly?.[2] && planIngredients(state.cart, state.stock).find(({ available }) => available === null);
  const correction = !state.pending && state.lastStock && amountOnly?.[2] ? { kind: 'stock', ingredient: state.lastStock } : null;
  const awaiting = assumedStock ? { kind: 'stock', ingredient: assumedStock.id } : state.awaiting || olderStock || correction;
  const reply = awaiting && !named && !directQuestion ? readGoalReply(input.message, awaiting) : null;
  if (reply?.estimate && awaiting.recheck) {
    const item = pantry[awaiting.ingredient];
    return goalChatAnswer({ ...state, awaiting: null }, say(`Selama belum dicek, stok ${itemInText(item)} yang dipakai tetap ${sizeText(state.stock[awaiting.ingredient], item)}. Kirim jumlahnya kalau sudah dihitung.`, `Until you check, the plan keeps using ${amountOf(state.stock[awaiting.ingredient], item)}. Send the amount once you have counted it.`),
      'local', onStep, say('Memakai stok yang tercatat.', 'Using the recorded stock.'), input.focus);
  }
  if (reply?.estimate) return goalStockEstimate(state, onStep);
  if (reply?.question) return goalClarification(goalAskHour(state, reply.hour), 'local', onStep, reply.question, reply.stockChoices);
  if (!told && !openQuestion && goalAlternatives.test(input.message)) {
    return goalClarification(state, 'local', onStep, say('Ada lebih dari satu angka untuk perubahan yang sama. Pilih satu jumlah, anggaran, atau jam tiba yang pasti.', 'There is more than one number for the same change. Choose one exact amount, budget, or arrival time.'));
  }
  const absentDish = (changes) => goalClarification(state, 'local', onStep, goalAbsentDish(changes, state.cart));
  if (named?.ask) {
    const { menuId, operation } = named.ask;
    if (goalAbsentDish([named.ask], state.cart)) return absentDish([named.ask]);
    const pending = `${operation === 'add' ? 'tambah' : 'kurangi'} ${goalMenu(menuId).name.toLowerCase()}`;
    return goalPortionClarification({ ...state, pending, pendingPortions: {} }, named.ask, onStep, named.reason);
  }
  if (named?.question) return goalClarification(named.command ? { ...state, pending: named.command, pendingQuestion: named.question } : named.ingredient ? goalAskStock(state, named.ingredient) : goalAskHour(state, named.hour), 'local', onStep, named.question);
  if (named && state.pending) return goalChatAnswer(state, state.pendingQuestion || say('Ada perubahan pesanan yang belum lengkap. Jawab klarifikasinya dulu atau tulis ulang tujuan lengkap.', 'An order change is still incomplete. Answer the question first, or write the whole request again.'),
    'local', onStep, say('Menjaga perubahan tertunda agar tidak diterapkan ulang.', 'Keeping the pending change from being applied twice.'), input.focus);
  if (amountOnly?.[2] && !named && !reply && !awaiting) {
    return goalClarification(state, 'local', onStep, say('Tulis nama bahan bersama jumlah stoknya, misalnya “stok wortel 0,25 kg”.', 'Write the ingredient name with its stock, for example “carrot stock 0.25 kg”.'));
  }
  const pendingText = state.pending.replace(/[.!?]+$/, '');
  const stockOnly = olderStock && new RegExp(`^stok\\s+${pantry[olderStock.ingredient].name}\\s+[^,;.!?]+$`, 'i').test(pendingText) && !/\b(?:porsi|anggaran|tiba|tambah|kurangi)\b/i.test(pendingText);
  const confirmed = !stockOnly && olderStock && reply?.update?.stockUpdates?.[0];
  if (confirmed) {
    state = { ...state, stock: { ...state.stock, [confirmed.ingredient]: confirmed.quantity }, awaiting: null, lastStock: confirmed.ingredient };
  }
  let explicit = named || (!confirmed && reply?.update);
  const selectOption = !directQuestion && (/^(?:(?:oke|sip|ya)[, ]+)?(?:(?:aku\s+)?(?:pakai|pilih|ambil|gunakan)\s+(?:opsi|pilihan|yang)|(?:opsi|yang)\s+(?:ke[- ]?)?(?:pertama|dua|tiga|empat|[1-4])\s+(?:aja|saja))\b/i.test(input.message) || goalSupplierChoice.test(input.message));
  if (!explicit && !confirmed && selectOption) return goalPickOption(input, state, onStep);
  if (!explicit && !confirmed && (questionTopic || openQuestion)) {
    return goalDiscussion(input, state, questionTopic ?? { topic: 'help' }, complete, onStep);
  }
  let confirmedPatch = null;
  if (!explicit && !confirmed && !state.pending && !openQuestion) {
    const structured = goalOfflineUpdate(command, true);
    const incomplete = structured?.changes?.find(({ portions }) => portions === null);
    if (incomplete && goalAbsentDish([incomplete], state.cart)) return absentDish([incomplete]);
    if (incomplete) return goalPortionClarification({ ...state, pending: command }, incomplete, onStep);
    if (structured?.changes?.length && structured.budget != null && structured.deadline) {
      return goalStructuredResult(state, structured, onStep);
    }
    // Pesan yang semua bagiannya jelas langsung diterapkan. Groq membaca sisanya.
    explicit = structured || goalReadChanges(command, state);
    // Pesanan pertama dengan kata yang belum dikenal tetap dicatat, karena menu dan angkanya jelas.
    if (!explicit && said?.clear && said.patch.changes && !said.differs.length && !said.kind && !/\d/.test(said.unread.join(' ')) && (!Object.keys(state.cart).length || !said.unread.length)) explicit = (input.said = said).patch;
    if (mutationIntent && /^(?:cek stok|hitung kebutuhan|hitung belanja)(?:\s+untuk pesanan ini)?$/i.test(command)) confirmedPatch = {};
  }
  if (goalAbsentDish(explicit?.changes, state.cart)) return absentDish(explicit.changes);
  let observation = null;
  if (explicit) {
    try { observation = observeGoalUpdate(state, explicit, onStep); }
    catch (error) { throw error.status ? error : new RequestError(400, error.message); }
  }
  // "Tambah 10 risoles, bahannya sampai jam 8" tetap diterapkan, lalu pagi atau malamnya ditanyakan.
  if (observation && explicit.hour && observation.state.deadline !== null) return goalClarification(goalAskHour(observation.state, explicit.hour), 'local', onStep, goalOneDeadline(explicit.hour));
  if (observation && state.estimateStock) {
    return observation.state.estimateStock ? goalStockEstimate(observation.state, onStep, observation.stockRows) : resolveGoalObservation(observation, 'local', onStep);
  }
  const fallback = (reason) => goalFallback(input, observation, reason, onStep, explicit ? 'local' : 'hybrid', confirmedPatch);
  if (!complete) return fallback('not-configured');
  // Pesan tanpa perintah dijawab langsung dari fakta, tanpa membuka alat pengubah pesanan.
  const pendingReply = Boolean(state.pending && state.pendingQuestion && !directQuestion && !mutationIntent);
  if (!observation && !confirmed && !mutationIntent && !pendingReply) {
    return goalClosing(input) ? goalChatAnswer(state, goalDescribeDiscussion(state, { topic: 'acknowledgement', closing: !goalGratitude.test(input.written) }, goalDiscussionData(state)), 'local', onStep, say('Menjawab tanpa mengubah rencana.', 'Answering without changing the plan.'), input.focus)
      : goalDiscussion(input, state, { topic: 'help' }, complete, onStep, fallback);
  }
  if (observation) state = observation.state;
  const messages = [{ role: 'system', content: goalInstructions() }, { role: 'user', content: JSON.stringify(goalForModel({
    konteks: goalCommandContext(state), percakapanTerbaru: goalRecentTalk(input.history, 4, 200), stokTerkonfirmasi: confirmed || undefined, pesan: input.written
  })) }];
  const limit = Date.now() + 43000;
  let allowed = [observation?.next || goalTools.update];
  let retried = false;
  let repairedStockQuestion = false;
  const source = confirmed || pendingReply ? `${state.pending}\n${command}` : command;

  for (let turn = 0; turn < 4; turn++) {
    const remaining = limit - Date.now();
    if (remaining < 750) break;
    let completion;
    try {
      const { portions, priority, gaps } = observation?.evidence ?? {};
      const context = observation ? [{ role: 'system', content: say(`Panggil fungsi ${allowed[0].function.name} sesuai skema, tanpa teks biasa. Aplikasi menghitung dan memeriksa hasilnya.`,
        `Call the function ${allowed[0].function.name} following the schema, without plain text. The app calculates and checks the result.`) },
        { role: 'user', content: JSON.stringify({ portions, priority, gaps }) }] : messages;
      const request = { model, temperature: retried ? 0 : 0.1, reasoning_effort: 'low', max_completion_tokens: observation ? 320 : 768,
        messages: context, tools: allowed, tool_choice: { type: 'function', function: { name: allowed[0].function.name } }, parallel_tool_calls: false };
      // Hasil hitungan sudah ada saat observation terisi, jadi panggilan itu tidak ditunggu lama.
      completion = observation ? await complete(request, { timeoutMs: Math.min(6000, remaining) }) : await completeGoalOpenTurn(complete, request, { timeoutMs: Math.min(9500, remaining) });
    } catch (error) {
      const wait = Math.max(250, error.groq?.retryAfterMs || 0);
      const shortRateLimit = error.groq?.providerStatus === 429 && wait <= 8500;
      if (retried || observation || !(error.groq?.retryable || shortRateLimit) || limit - Date.now() < wait + 1200) {
        console.warn('[StokSiap Groq tujuan]', { tool: allowed[0].function.name, kind: error.groq?.kind, status: error.groq?.providerStatus, limit: error.groq?.limit });
        if (error.groq) return fallback('provider');
        throw error;
      }
      retried = true;
      if (error.groq.kind === 'tool_generation') messages.push({ role: 'user', content: say(`Panggil fungsi ${allowed[0].function.name} dengan argumen JSON yang sesuai skema. Jangan menjawab dengan teks biasa.`, `Call the function ${allowed[0].function.name} with JSON arguments that follow the schema. Do not answer in plain text.`) });
      await delay(wait);
      continue;
    }
    const message = completion?.choices?.[0]?.message;
    const call = message?.tool_calls?.[0];
    const name = call?.function?.name;
    if (message?.tool_calls?.length !== 1 || typeof call.id !== 'string' || !allowed.some((tool) => tool.function.name === name)) {
      if (observation) return fallback('invalid-response');
      messages.push({ role: 'user', content: say('Gunakan tepat satu dari alat yang sekarang tersedia.', 'Use exactly one of the tools available now.') });
      continue;
    }
    let evidence;
    try {
      let args = JSON.parse(call.function.arguments || '{}');
      if (!isRecord(args)) throw new Error(say('Argumen alat tidak valid.', 'The tool arguments are not valid.'));
      if (observation) {
        const consistent = name === 'bandingkan_pemasok' ? args.priority === state.priority
          : name === 'konfirmasi_stok_cukup' ? args.portions === observation.evidence.portions : Boolean(args.question);
        return consistent ? resolveGoalObservation(observation, 'groq', onStep) : fallback('invalid-response');
      }
      if (name === 'atur_tujuan') {
        args = goalPatchOnly(args, state);
        if (goalTopics.includes(args.discussion?.topic) && !confirmed && !(mutationIntent && goalHasPatch(args))) {
          return goalDiscussion(input, state, { topic: args.discussion.topic, ingredient: goalStockIds.find((id) => goalItemPattern(id).test(input.message)) }, complete, onStep);
        }
        if (goalOnlyUnchecked(args, state)) return goalStockEstimate(state, onStep);
        const declaredUnknown = explicitlyUnknownStock(input.message);
        const asksAbout = (id) => [pantry[id].name, pantry[id].en.replace(/(?:es|s)$/, '')].some((name) => args.question.toLowerCase().includes(name.toLowerCase()));
        const questionAboutDeclaredStock = declaredUnknown.length > 0 && typeof args.question === 'string' && (/\bsto(?:k|ck)\b/i.test(args.question) || declaredUnknown.some(asksAbout));
        const repeatsConfirmedStock = confirmed && typeof args.question === 'string' && asksAbout(confirmed.ingredient);
        if (repeatsConfirmedStock && !args.changes?.length) {
          if (!repairedStockQuestion) {
            repairedStockQuestion = true;
            throw new Error(say('Stok sudah dikonfirmasi. Lanjutkan tujuan sebelumnya tanpa bertanya lagi tentang bahan itu.', 'That stock is already confirmed. Continue the earlier request without asking about that ingredient again.'));
          }
          const known = itemInText(pantry[confirmed.ingredient]);
          const question = say(`Stok ${known} sudah tercatat. Sebutkan menu, jumlah porsi, dan batas belanja yang ingin digunakan.`, `The stock of ${known} is recorded. Name the dishes, the portions, and the shopping limits you want to use.`);
          state.pendingQuestion = question;
          return goalClarification(state, 'hybrid', onStep, question);
        }
        if (questionAboutDeclaredStock && !repairedStockQuestion && /\b(?:menambah|tambah(?:kan)?|mengurangi|kurangi|ubah)\b/i.test(input.message) && !args.changes?.length) {
          repairedStockQuestion = true;
          throw new Error(say('Stok yang belum diketahui akan ditanyakan aplikasi. Tafsirkan revisi jumlah porsi yang tertulis dan kembalikan changes serta unknownStock tanpa pertanyaan stok.', 'The app asks for unknown stock itself. Read the portion changes in the message and return changes and unknownStock without a stock question.'));
        }
        if (typeof args.question === 'string' && args.question.trim() && !questionAboutDeclaredStock && !repeatsConfirmedStock) {
          if (state.awaiting && !args.changes?.length && !args.stockUpdates?.length) return goalClarification(state, 'local', onStep);
          if (isEnglish() && goalIndonesianText(args.question)) throw new Error('Write the question in English.');
          const question = args.question.trim().slice(0, 300);
          if (!state.pending) state.pending = input.message;
          state.pendingQuestion = question;
          return goalClarification(state, 'groq', onStep, question);
        }
        if (declaredUnknown.length && (args.unknownStock == null || Array.isArray(args.unknownStock))) args.unknownStock = [...new Set([...declaredUnknown, ...(args.unknownStock ?? [])])];
        if (confirmed) {
          args.unknownStock = (args.unknownStock ?? []).filter((id) => id !== confirmed.ingredient);
          args.stockUpdates = [...(args.stockUpdates ?? []).filter(({ ingredient }) => ingredient !== confirmed.ingredient), confirmed];
        }
        // Tanpa perubahan yang terbaca, rencana lama tidak boleh tampil seolah perintahnya sudah dijalankan.
        if (!goalHasPatch(args) && !/^(?:cek|hitung|susun|simulasikan|terapkan)\b/i.test(command)) throw new Error(say('Belum ada perubahan yang terisi. Isi perubahan yang tertulis di pesan, atau isi question.', 'No change was filled in. Fill in the change written in the message, or fill in question.'));
        goalValidateModelPatch(args, source, confirmed, state, said?.patch);
        observation = observeGoalUpdate(state, args, onStep);
        if (state.estimateStock) {
          return observation.state.estimateStock ? goalStockEstimate(observation.state, onStep, observation.stockRows) : resolveGoalObservation(observation, 'hybrid', onStep);
        }
        state = observation.state;
        evidence = observation.evidence;
        allowed = [observation.next];
      }
    } catch (error) {
      evidence = { error: error instanceof SyntaxError ? say('Argumen bukan JSON yang valid.', 'The arguments are not valid JSON.') : error.message };
      console.warn('[StokSiap Groq perintah ditolak]', evidence.error.replace(/\d[\d.,]*/g, '#').slice(0, 160));
    }
    messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: [call] }, { role: 'tool', tool_call_id: call.id, content: JSON.stringify(evidence) });
  }
  return fallback('invalid-response');
}
