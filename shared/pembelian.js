const purchaseSuppliers = [
  { id: 'pasar-sore', name: 'Pasar Sore', arrival: '08:30', fee: 3000, offers: {
    rice: [1000, 13000, 6], carrot: [500, 6500, 6], beef: [500, 52500, 8], coconut: [250, 4500, 10],
    chicken: [1000, 38000, 7], beans: [500, 8500, 9], tempe: [500, 9000, 8], oil: [1000, 17000, 6],
    soy: [500, 14500, 5], egg: [10, 19500, 8], chili: [250, 9500, 5], broccoli: [500, 13500, 6],
    potato: [500, 11000, 8], wrap: [20, 10000, 6], crumbs: [250, 7000, 5], tea: [1000, 8000, 8],
    lemon: [250, 14000, 5], syrup: [500, 10000, 6]
  } },
  { id: 'pasar-pagi', name: 'Pasar Pagi', arrival: '06:30', fee: 6000, offers: {
    rice: [1000, 14500, 5], carrot: [250, 4000, 6], beef: [500, 57000, 6], coconut: [250, 5500, 8],
    chicken: [500, 21500, 10], beans: [250, 5000, 9], tempe: [250, 5200, 10], oil: [500, 10500, 8],
    soy: [250, 9000, 7], egg: [6, 12900, 8], chili: [250, 11300, 6], broccoli: [250, 7900, 8],
    potato: [500, 12500, 7], wrap: [20, 12000, 5], crumbs: [250, 8200, 5], lemon: [250, 16500, 5]
  } },
  { id: 'gudang-dapur', name: 'Gudang Dapur', arrival: '06:50', fee: 3500, offers: {
    rice: [500, 12000, 10], carrot: [250, 5500, 6], beef: [500, 59000, 5], coconut: [250, 6000, 8],
    chicken: [1000, 42000, 8], beans: [250, 5600, 8], tempe: [500, 10500, 7], oil: [1000, 19800, 8],
    soy: [250, 9700, 7], egg: [10, 23500, 9], chili: [250, 13500, 6], broccoli: [500, 17100, 7],
    potato: [500, 13700, 8], wrap: [30, 15200, 6], crumbs: [250, 9000, 8], tea: [1000, 11500, 8],
    lemon: [250, 19000, 4], syrup: [250, 7200, 8]
  } }
];
const purchaseExample = [{ ingredient: 'rice', amount: 1250 }, { ingredient: 'carrot', amount: 150 }];

function validatePurchase(input) {
  if (!input || !Array.isArray(input.needs) || !input.needs.length || input.needs.length > Object.keys(pantry).length) {
    throw new Error(say('Pilih daftar dengan bahan yang perlu dibeli.', 'Choose a list with ingredients to buy.'));
  }
  const seen = new Set();
  const needs = input.needs.map((item) => {
    const { ingredient, amount } = item || {};
    if (!Object.hasOwn(pantry, ingredient) || seen.has(ingredient) || !Number.isInteger(amount) || amount < 1 || amount > 5000000) {
      throw new Error(say('Jumlah atau jenis bahan pada daftar belanja tidak valid.', 'An ingredient or amount on the shopping list is not valid.'));
    }
    seen.add(ingredient);
    return { ingredient, amount };
  });
  if (typeof input.deadline !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(input.deadline)) throw new Error(say('Isi batas waktu kirim dalam format jam dan menit.', 'Enter the arrival deadline in hours and minutes.'));
  if (!Number.isInteger(input.budget) || input.budget < 1 || input.budget > 100000000) throw new Error(say('Isi anggaran antara Rp1 dan Rp100.000.000.', 'Enter a budget between Rp1 and Rp100,000,000.'));
  if (!['cost', 'arrival'].includes(input.priority)) throw new Error(say('Pilih prioritas biaya atau waktu kirim.', 'Choose cost or arrival time as the priority.'));
  if (!Array.isArray(input.unavailable) || input.unavailable.some((id) => !purchaseSuppliers.some((supplier) => supplier.id === id))) {
    throw new Error(say('Ketersediaan pemasok tidak valid.', 'The supplier availability is not valid.'));
  }
  return { needs, deadline: input.deadline, budget: input.budget, priority: input.priority, unavailable: [...new Set(input.unavailable)] };
}

function compareLineCost(a, b) {
  return a.subtotal - b.subtotal || a.excess - b.excess;
}

function ingredientOptions(need, suppliers) {
  const offers = suppliers.flatMap((supplier) => {
    const offer = supplier.offers[need.ingredient];
    return offer ? [{ supplier, offer }] : [];
  });
  const best = new Map();
  function visit(index, remaining, mask, subtotal, lines) {
    if (remaining <= 0) {
      const option = { mask, subtotal, excess: -remaining, lines };
      if (!best.has(mask) || compareLineCost(option, best.get(mask)) < 0) best.set(mask, option);
      return;
    }
    if (index === offers.length) return;
    const { supplier, offer: [packSize, price, inStock] } = offers[index];
    visit(index + 1, remaining, mask, subtotal, lines);
    const limit = Math.min(inStock, Math.ceil(remaining / packSize));
    for (let packs = 1; packs <= limit; packs++) {
      const amount = packs * packSize;
      const cost = packs * price;
      const line = { ingredient: need.ingredient, supplierId: supplier.id, packs, packSize, amount, cost };
      visit(index + 1, remaining - amount, mask | supplier.bit, subtotal + cost, [...lines, line]);
    }
  }
  visit(0, need.amount, 0, 0, []);
  return [...best.values()];
}

function fullPurchaseOptions(needs, suppliers, priority) {
  let combinations = new Map([[0, { mask: 0, subtotal: 0, excess: 0, lines: [] }]]);
  for (const need of needs) {
    const next = new Map();
    const options = ingredientOptions(need, suppliers);
    for (const base of combinations.values()) {
      for (const option of options) {
        const mask = base.mask | option.mask;
        const combined = { mask, subtotal: base.subtotal + option.subtotal, excess: base.excess + option.excess, lines: [...base.lines, ...option.lines] };
        if (!next.has(mask) || compareLineCost(combined, next.get(mask)) < 0) next.set(mask, combined);
      }
    }
    combinations = next;
  }
  const options = [...combinations.values()].map((option) => {
    const used = suppliers.filter(({ bit }) => option.mask & bit);
    const delivery = used.reduce((sum, supplier) => sum + supplier.fee, 0);
    return { id: String(option.mask), supplierIds: used.map(({ id }) => id), arrival: used.map((supplier) => supplier.arrival).sort().at(-1), delivery, subtotal: option.subtotal, total: option.subtotal + delivery, lines: option.lines };
  });
  return options.sort((a, b) => priority === 'arrival'
    ? a.arrival.localeCompare(b.arrival) || a.total - b.total || a.lines.length - b.lines.length
    : a.total - b.total || a.arrival.localeCompare(b.arrival) || a.lines.length - b.lines.length);
}

function planPurchase(rawInput) {
  const input = validatePurchase(rawInput);
  const suppliers = purchaseSuppliers.map((supplier, index) => ({ ...supplier, bit: 1 << index,
    status: input.unavailable.includes(supplier.id) ? 'unavailable' : supplier.arrival > input.deadline ? 'late' : 'available'
  }));
  const onTime = suppliers.filter(({ status }) => status === 'available');
  const options = fullPurchaseOptions(input.needs, onTime, input.priority);
  const withinBudget = options.filter(({ total }) => total <= input.budget);
  const missing = input.needs.flatMap(({ ingredient, amount }) => {
    const capacity = onTime.reduce((sum, supplier) => {
      const [size, , packs] = supplier.offers[ingredient] || [0, 0, 0];
      return sum + size * packs;
    }, 0);
    return amount > capacity ? [{ ingredient, shortfall: amount - capacity }] : [];
  });
  const cheapestOnTime = [...options].sort((a, b) => a.total - b.total)[0] || null;
  const laterOptions = missing.length ? fullPurchaseOptions(input.needs, suppliers.filter(({ status }) => status !== 'unavailable'), 'arrival') : [];
  const earliest = laterOptions[0] || null;
  const affordableLater = laterOptions.find(({ total }) => total <= input.budget) || null;
  return { input, suppliers, options, withinBudget, missing, cheapestOnTime, earliest, affordableLater };
}
