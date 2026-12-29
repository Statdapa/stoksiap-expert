'use strict';

// Agen lewat ?lang=en: pesan Inggris harus dipahami, jawabannya Inggris, dan aturan belanjanya sama dengan versi Indonesia.
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('./../dist/StokSiap-Server.cjs');

const base = {
  cart: { 'ayam-kuning': 40, 'nasi-rendang': 25, 'nasi-tempe': 15 },
  stock: { rice: 4000, chicken: 4500, beef: 2000, beans: 3000, coconut: 750, tempe: 1500, oil: 1200, soy: 450, egg: 45, chili: 900, carrot: null, broccoli: 1100, potato: 2600, wrap: 40, crumbs: 700, tea: 7000, lemon: 850, syrup: 900 }
};
const request = 'Add 20 vegetable rolls and remove 10 beef rendang rice boxes. Carrot stock has not been checked. Maximum budget Rp50,000, and all ingredients must arrive by 7:00 a.m.';
const draftSteps = ['atur_tujuan', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf'];
const stockSteps = ['atur_tujuan', 'perbarui_stok', 'hitung_kebutuhan', 'bandingkan_pemasok', 'usulkan_draf'];
const indonesian = /\b(?:yang|dan|untuk|dengan|dari|tidak|bisa|kamu|sudah|belum|adalah|berapa|stok|anggaran|pesanan|porsi|bahan|pemasok|batas|tiba|opsi|ongkir|draf|habis|wortel|beras|kentang|risoles|nasi|menit|lembar|butir|undefined|null|NaN)\b/i;

function inEnglish(...texts) {
  for (const text of texts.filter(Boolean)) assert.doesNotMatch(text, indonesian);
}

async function open(options) {
  const server = createServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = (path, body) => fetch(`${origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  async function chat(body, language = 'en') {
    const response = await post(`/api/tujuan${language && `?lang=${language}`}`, body);
    assert.equal(response.status, 200, body.message);
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    const { type, result, error } = events.pop();
    const steps = events.filter((event) => event.type === 'step').map(({ step }) => step);
    if (language === 'en') inEnglish(error, result?.text, result?.question, result?.notice, result?.state.pendingQuestion, ...steps.map(({ detail }) => detail));
    return type === 'error' ? { error } : { ...result, steps };
  }
  return { post, chat, close: () => server.close() };
}

const names = ({ steps }) => steps.map(({ name }) => name);
const plain = (text) => text.replaceAll(' ', ' ');

async function checkConversation(chat) {
  const question = await chat({ ...base, message: request });
  assert.equal(question.status, 'clarify');
  assert.equal(question.question, 'What is the current stock of carrots?');
  assert.deepEqual(names(question), ['atur_tujuan', 'hitung_kebutuhan', 'minta_klarifikasi']);
  assert.equal(question.steps[0].detail, 'Order changed from 80 to 90 portions.');
  assert.deepEqual(question.state.cart, { 'ayam-kuning': 40, 'nasi-rendang': 15, 'nasi-tempe': 15, risoles: 20 });
  assert.equal(question.state.budget, 50000);
  assert.equal(question.state.deadline, '07:00');

  const unsure = await chat({ state: question.state, message: 'No' });
  assert.equal(unsure.stockChoices, true);
  assert.match(unsure.question, /no stock of carrots left \(0 kg\), or that it has not been checked yet/);
  assert.deepEqual(unsure.state, question.state);
  const estimate = await chat({ state: unsure.state, message: 'Not checked yet' });
  assert.equal(estimate.status, 'estimate');
  assert.equal(estimate.option.total, 43000);
  assert.equal(estimate.state.stock.carrot, null);
  assert.equal(estimate.steps[0].detail, 'Assuming zero stock of carrots.');
  const cost = await chat({ state: estimate.state, message: 'How much is the total?' });
  assert.match(plain(cost.text), /Rp43,000[\s\S]*These figures assume zero stock of carrots/);
  const early = await chat({ state: estimate.state, message: 'Use option 1' });
  assert.match(early.text, /still an estimate/);
  assert.equal(early.state.chosenOption, null);

  const draft = await chat({ state: estimate.state, message: '0.25 kg' });
  assert.equal(draft.status, 'draft');
  assert.deepEqual(names(draft), stockSteps);
  assert.equal(draft.option.total, 39000);
  assert.deepEqual(draft.option.supplierIds, ['pasar-pagi']);
  assert.equal(draft.state.estimateStock, false);
  for (const [message, carrot, total] of [
    ['None left', 0, 43000], ["We're out", 0, 43000], ['zero', 0, 43000], ['250 g', 250, 39000], ['a quarter kilo', 250, 39000], ['We have 250 grams', 250, 39000],
    ['I think we have about 0.25 kg left', 250, 39000], ["We've got half a kilo of them", 500, 35000], ['1/2 kg', 500, 35000], ['1,000 g', 1000, 35000]
  ]) {
    const answered = await chat({ state: question.state, message });
    assert.equal(answered.state.stock.carrot, carrot, message);
    assert.equal(answered.option.total, total, message);
  }
  for (const message of ['1.000 g', '1,250 kg', '-1 kg', '10 or 20 g', 'a few', 'yes', '250']) {
    const unclear = await chat({ state: question.state, message });
    assert.equal(unclear.state.stock.carrot, null, message);
    assert.equal(unclear.state.awaiting.ingredient, 'carrot', message);
  }

  const why = await chat({ state: draft.state, message: 'Why is the amount of rice to buy different from the shortage?' });
  assert.equal(why.status, 'answer');
  assert.match(plain(why.text), /needs 5\.25 kg of rice and you have 4 kg, so you are 1\.25 kg short\..*buys 2 × 1 kg from Pasar Pagi, 2 kg in total\. The extra 0\.75 kg stays in stock/);
  assert.deepEqual(why.state, draft.state);
  const others = await chat({ state: draft.state, message: 'Is there another supplier that fits the budget and arrival deadline?' });
  assert.match(plain(others.text), /I chose Option 1 \(Pasar Pagi\).*lowest cost[\s\S]*Gudang Dapur\. Total Rp45,000, Rp6,000 more than Option 1\. Arrives at 6:50 a\.m\. WIB, 20 minutes later/);
  const preview = await chat({ state: draft.state, message: 'What if Pasar Pagi runs out and the budget is Rp40,000?' });
  assert.match(plain(preview.text), /With a budget of Rp40,000 and Pasar Pagi sold out, no supplier meets every limit\. The lowest cost for arriving on time is Rp45,000\. This is only a calculation\. Your order has not changed\./);
  assert.deepEqual(preview.state, draft.state);

  const replanned = await chat({ state: draft.state, message: 'Pasar Pagi just ran out of stock. Replan within the same limits.' });
  assert.deepEqual(names(replanned), ['atur_tujuan', 'pemasok_terhenti', 'hitung_kebutuhan', 'bandingkan_pemasok', 'susun_ulang_pembelian', 'usulkan_draf']);
  assert.equal(replanned.option.total, 45000);
  assert.deepEqual(replanned.option.supplierIds, ['gudang-dapur']);
  assert.equal(replanned.option.arrival, '06:50');
  assert.deepEqual([replanned.state.budget, replanned.state.deadline], [50000, '07:00']);

  const empty = await chat({ state: question.state, message: 'None left' });
  const blocked = await chat({ state: empty.state, message: 'Pasar Pagi is sold out' });
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.cheapestOnTime.total, 50500);
  const reason = await chat({ state: blocked.state, message: 'Is Rp51,000 enough?' });
  assert.match(plain(reason.text), /With a budget of Rp51,000, the option is Gudang Dapur for Rp50,500/);
  const raised = await chat({ state: blocked.state, message: 'Raise the budget to Rp51,000 and replan' });
  assert.equal(raised.option.total, 50500);
  assert.equal(raised.state.budget, 51000);
  const chosen = await chat({ state: empty.state, message: "Let's go with option 2" });
  assert.equal(chosen.option.total, 44000);
  assert.match(chosen.steps[0].detail, /^Option 2 selected for review/);
  return draft.state;
}

// Pertanyaan yang belum lengkap: porsi, stok, anggaran, lalu jam tiba.
async function checkShortAnswers(chat) {
  const portions = await chat({ ...base, message: 'Add rolls and remove rendang' });
  assert.equal(portions.question, 'How many portions of Vegetable Rolls do you want to add?');
  assert.deepEqual(portions.state.cart, base.cart);
  const second = await chat({ state: portions.state, message: 'twenty portions' });
  assert.match(second.question, /How many portions of Beef Rendang Rice do you want to remove\? The order has 25 portions now\./);
  assert.match((await chat({ state: second.state, message: '41' })).question, /Enter a number from 0 to 25 portions/);
  const wrongWay = await chat({ state: second.state, message: 'Add 5' });
  assert.match(wrongWay.question, /To change the direction/);
  assert.deepEqual(wrongWay.state.cart, base.cart);
  const stock = await chat({ state: second.state, message: '10 rendang' });
  assert.deepEqual(stock.state.cart, { 'ayam-kuning': 40, 'nasi-rendang': 15, 'nasi-tempe': 15, risoles: 20 });
  const budget = await chat({ state: stock.state, message: '0.25 kg' });
  assert.equal(budget.question, 'What is the maximum budget for ingredients?');
  assert.match((await chat({ state: budget.state, message: '$50' })).question, /Rp50,000/);
  for (const message of ['Rp50,000', '50k', '50,000 rupiah', "it's fifty thousand", 'IDR 50.000', 'max 50k']) {
    const deadline = await chat({ state: budget.state, message });
    assert.equal(deadline.state.budget, 50000, message);
    assert.equal(deadline.question, 'By what time must the ingredients arrive?', message);
  }
  const deadline = await chat({ state: budget.state, message: '50k' });
  for (const message of ['7 am', '7:00 a.m.', '07:00', 'by seven in the morning', "7 o'clock", 'before 7:00 AM please']) {
    const draft = await chat({ state: deadline.state, message });
    assert.equal(draft.state.deadline, '07:00', message);
    assert.equal(draft.option.total, 39000, message);
  }
  for (const message of ['7', '7:75', '25:00', 'seven']) {
    const unclear = await chat({ state: deadline.state, message });
    assert.equal(unclear.state.deadline, null, message);
    assert.match(unclear.question, /:/.test(message) ? /hours and minutes, for example 7:00 a\.m\./ : /^Do you mean 7:00 a\.m\. or 7:00 p\.m\.\?/, message);
  }
  // Jawaban boleh datang di luar urutan pertanyaan.
  const ahead = await chat({ state: stock.state, message: 'Rp50,000' });
  assert.equal(ahead.state.budget, 50000);
  assert.equal(ahead.question, 'What is the current stock of carrots?');
}

async function checkSentences(chat, plan) {
  const sold = { unavailable: ['pasar-pagi'] };
  const cart = (changes) => ({ cart: { ...plan.cart, ...changes } });
  const stock = (changes) => ({ stock: { ...plan.stock, ...changes } });
  for (const [message, expected] of [
    ['Add 5 rolls', cart({ risoles: 25 })], ['Please add five vegetable rolls', cart({ risoles: 25 })], ['5 more rolls', cart({ risoles: 25 })], ['Can you add 5 rolls?', cart({ risoles: 25 })],
    ['The customer wants 5 more rolls', cart({ risoles: 25 })], ['The client approved adding 5 rolls', cart({ risoles: 25 })], ['Increase the rolls by 5', cart({ risoles: 25 })], ['Set the rolls to 25', cart({ risoles: 25 })],
    ['Make it 25 rolls instead of 20', cart({ risoles: 25 })], ['Add 5 spring rolls, not 10', cart({ risoles: 25 })], ["Don't change the budget, but add 5 rolls", cart({ risoles: 25 })],
    ['Add 5 rolls without changing the budget', cart({ risoles: 25 })], ['Keep the budget the same and add 5 rolls', cart({ risoles: 25 })], ['Remove 5 rendang', cart({ 'nasi-rendang': 10 })],
    ['5 fewer rendang please', cart({ 'nasi-rendang': 10 })], ['Reduce the rendang to 10', cart({ 'nasi-rendang': 10 })], ['Drop the rendang from 15 to 10', cart({ 'nasi-rendang': 10 })],
    ['Add 5 rolls and 10 potato fritters', cart({ risoles: 25, perkedel: 10 })], ['Customer changed the order: 5 extra rolls, 5 less rendang', cart({ risoles: 25, 'nasi-rendang': 10 })],
    ['Add a dozen rolls and take out 3 chicken rice', cart({ risoles: 32, 'ayam-kuning': 37 })],
    ['We have 0.5 kg of carrots', stock({ carrot: 500 })], ['Carrots: 500 g', stock({ carrot: 500 })], ['Update the carrot stock to half a kilo', stock({ carrot: 500 })], ["We're out of carrots", stock({ carrot: 0 })],
    ['Carrot stock is empty', stock({ carrot: 0 })], ['There are 30 eggs left', stock({ egg: 30 })], ['Oil: 1 liter', stock({ oil: 1000 })], ['We have 0.5 kg of carrots and 1 kg of beef', stock({ carrot: 500, beef: 1000 })],
    ['Raise the budget to Rp51,000', { budget: 51000 }], ['Budget goes up to 60k', { budget: 60000 }], ['Increase the budget by Rp1,000', { budget: 51000 }], ['Take Rp500 off the budget', { budget: 49500 }],
    ['Lower the budget to Rp45,000', { budget: 45000 }], ['Keep the total under Rp45,000', { budget: 45000 }], ['My max is 45k', { budget: 45000 }], ['Change the budget from Rp50,000 to Rp55,000', { budget: 55000 }],
    ['Move the deadline to 7:30 am', { deadline: '07:30' }], ['Everything must arrive by 6:45', { deadline: '06:45' }], ['Extend the deadline to half past seven', { deadline: '07:30' }], ['Ingredients should be here before 8 in the morning', { deadline: '08:00' }],
    ['Pasar Pagi is sold out', sold], ['Pasar Pagi has run out of stock, please find another supplier', sold], ['Pasar Pagi is closed today', sold],
    ['Sorry, Pasar Pagi is closed today', sold], ["Bad news: Pasar Pagi can't deliver tomorrow", sold], ['Good news, Pasar Pagi is back in stock', {}],
    ['Double the vegetable rolls', cart({ risoles: 40 })], ['The customer wants the rolls doubled', cart({ risoles: 40 })], ['Can you double the rolls?', cart({ risoles: 40 })], ['Halve the chicken rice', cart({ 'ayam-kuning': 20 })],
    ['Replace all the rendang with chicken rice', { cart: { 'ayam-kuning': 55, 'nasi-tempe': 15, risoles: 20 } }], ['Swap 5 rendang for rolls', cart({ 'nasi-rendang': 10, risoles: 25 })],
    ['Double the rolls and remove 5 rendang', cart({ risoles: 40, 'nasi-rendang': 10 })], ['Double the budget', { budget: 100000 }], ['Cut the budget by 10%', { budget: 45000 }],
    ['Add 5 rolls and raise the budget to Rp55,000', { ...cart({ risoles: 25 }), budget: 55000 }], ['Pasar Pagi ran out and we have 0.5 kg of carrots', { ...sold, ...stock({ carrot: 500 }) }],
    ['By 6:45, add 5 rolls and remove 5 rendang with a budget of Rp60,000', { ...cart({ risoles: 25, 'nasi-rendang': 10 }), deadline: '06:45', budget: 60000 }],
    // Alasan di sekitar perintah dilewati, dan perubahan stok relatif dihitung dari stok yang tercatat.
    ['We got extra guests, so add 5 rolls for them', cart({ risoles: 25 })], ['Add 5 rolls because more people are coming', cart({ risoles: 25 })], ['Since the client is bringing friends, double the rolls', cart({ risoles: 40 })],
    ['Replace the rendang with chicken rice to keep the client happy', { cart: { 'ayam-kuning': 55, 'nasi-tempe': 15, risoles: 20 } }], ['Remove 5 rendang because two guests cancelled', cart({ 'nasi-rendang': 10 })], ['We got extra guests. Add 5 rolls.', cart({ risoles: 25 })],
    ['Add 5 kg of chicken to the stock', stock({ chicken: 9500 })], ['Take 1 kg of chicken out of stock', stock({ chicken: 3500 })], ['Double check my order please', {}]
  ]) {
    const { status, state, error } = await chat({ state: plan, message });
    assert.equal(error, undefined, message);
    assert.ok(['draft', 'blocked'].includes(status), `${message}: ${status}`);
    assert.deepEqual({ ...state, lastStock: null }, { ...plan, ...expected, lastStock: null }, message);
  }

  // Larangan, angka yang meragukan, pengandaian, dan pertanyaan tidak mengubah rencana.
  const unchanged = async (message, pattern) => {
    const { status, text, question, state } = await chat({ state: plan, message });
    // Pertanyaan ulang soal stok hanya menandai bahan yang ditanyakan.
    assert.deepEqual(state.awaiting?.recheck ? { ...state, awaiting: null } : state, plan, message);
    assert.match(plain(text || question), pattern, message);
    return status;
  };
  for (const message of [
    "Don't change the budget", 'Do not add 20 rolls', "I don't want to raise the budget", 'We should not raise the budget to Rp60,000', "I'd rather not add 20 rolls", 'Hold off on adding 20 rolls',
    "Please don't replan yet", 'Raise the budget to Rp51,000 but do not replan yet', 'Do not set carrot stock to 100 g', "Stop, don't use option 2", 'No need to add rolls',
    "Don't double the rolls", 'Do not replace the rendang', 'Never mind'
  ]) assert.equal(await unchanged(message, /^(?:The plan stays as it was|Okay, I am not adding anything)\./), 'answer');
  for (const message of ['Add 5 or 10 rolls', 'Add 5 to 10 rolls', 'Budget Rp51,000 or Rp55,000', 'We have 10 or 20 eggs']) await unchanged(message, /more than one number|exact/);
  for (const message of ['Set the deadline to 07:75', 'Push the deadline back by 30 minutes']) await unchanged(message, /hours and minutes/);
  for (const message of ['We have 1.000 g of carrots', 'We have 1,250 kg of rice', 'We have -1 kg of carrots']) await unchanged(message, /one valid number without a thousands separator/);
  for (const [message, pattern] of [
    ['What if the budget is Rp60,000?', /^With a budget of Rp60,000, the option is Pasar Pagi for Rp39,000, arriving at 6:30 a\.m\. WIB\. This is only a calculation\. Your order has not changed\.$/],
    ['What if we add 10 rolls and remove 5 rendang?', /10 more portions of Vegetable Rolls and 5 fewer portions of Beef Rendang Rice/], ['Is 0.5 kg of carrots enough?', /0\.5 kg of carrots in stock.*You would not need to buy carrots/],
    ['Can we still arrive on time if Pasar Pagi is sold out?', /Gudang Dapur for Rp45,000/], ['How much would it cost to add 10 rolls?', /Rp4,000 more than your draft/], ['Add 5 rolls if the budget allows', /5 more portions.*only a calculation/],
    ['Can you do it for Rp45,000?', /With a budget of Rp45,000/], ['Will everything arrive by 6:45?', /^Yes\. The ingredients in this draft arrive at 6:30 a\.m\. WIB from Pasar Pagi\./], ['What if the budget is 45k or 60k?', /Which one should I work out first/],
    ['How much is delivery?', /Delivery for Option 1 is Rp6,000/], ['What is the deadline?', /arrival deadline is 7:00 a\.m\. WIB/], ['How much do we have left in the budget?', /Rp11,000 of the budget is left/],
    ['How many portions of rolls are there?', /20 portions of Vegetable Rolls/], ['How many portions in total?', /90 portions/], ['How much carrot stock do we have?', /stock of carrots is 0\.25 kg/], ["What's on the menu?", /Turmeric Chicken Rice.*Iced Lemon Tea/],
    ["What's in the vegetable rolls?", /1 roll wrapper, 20 g of carrots/], ['How much coconut milk per portion of rendang?', /Beef Rendang Rice needs 40 ml of coconut milk per portion/], ['How much are carrots at Pasar Pagi?', /carrots for Rp4,000 per 0\.25 kg \(Rp16,000 per kg\), delivery Rp6,000/],
    ['When does Gudang Dapur arrive?', /6:50 a\.m\. WIB/], ['Why did you pick this one?', /^Pasar Pagi is used because it has the lowest total.*Rp39,000 in total.*Pasar Sore is cheaper at Rp35,500, but it arrives at 8:30 a\.m\. WIB/], ['Explain option 2', /Option 2 from Pasar Pagi \+ Gudang Dapur/], ['Is there anything cheaper?', /lowest cost/],
    ["What's the price of carrots today?", /cheapest you can use is Pasar Pagi, Rp16,000 per kg\.[\s\S]*These prices do not include delivery\./], ["Do you have the supplier's phone number?", /not available/], ['How many calories are in the rendang?', /does not have that data/], ['How do I download the CSV?', /Click Approve draft.*Download CSV/],
    ['Does it order from real suppliers?', /does not order goods/], ['Where is my stock saved?', /saved in this browser/], ['If I change laptops, does my stock come with me?', /Guest mode.*same browser.*not turned on/], ['Can I approve the draft?', /Approve draft button/],
    ['Are all ingredients enough for 90 portions?', /^The kitchen stock is not enough for these 90 portions\. You are short of 1\.25 kg of rice and 0\.15 kg of carrots\. The shopping in the draft from Pasar Pagi covers that\.$/],
    ['Do we have enough for 1,000 portions?', /^The order is 90 portions now, not 1,000\./], ['Is there enough rice?', /^Not yet\. This order needs 5\.25 kg of rice and you have 4 kg, so you are 1\.25 kg short\./],
    ['Is there enough oil?', /^Yes\. This order needs 0\.94 L of cooking oil and you have 1\.2 L\.$/], ['Do we have enough eggs?', /^This order does not use any eggs\.$/],
    ['Is the stock enough for 40 rolls?', /^The kitchen stock is not enough for 40 portions of Vegetable Rolls\. You are short of 0\.55 kg of carrots\. This is only a calculation\. Your order has not changed\. Send “Set Vegetable Rolls to 40”/],
    ['Are the ingredients enough for 40 chicken rice?', /^The kitchen stock is enough for 40 portions of Turmeric Chicken Rice on their own\. Together with the rest of the order, you are short of 1\.25 kg of rice\./],
    ['What if only 60 people show up?', /^The order is now 90 portions \(70 rice boxes, 20 snacks\), enough for 60 people if everyone gets one, with 30 left over\. .*“Remove 20 Vegetable Rolls”/],
    ['We now have 100 guests', /^The order is now 90 portions \(70 rice boxes, 20 snacks\), so it is 10 portions short for 100 people if everyone gets one\. .*“Add 10 Vegetable Rolls”/],
    ['Which dish uses the most rice?', /^In this order, Turmeric Chicken Rice uses the most rice: 3 kg for 40 portions\. The rest goes into Beef Rendang Rice \(1\.125 kg\)/],
    ['Which dishes use carrots?', /^In this order, only Vegetable Rolls uses carrots: 0\.4 kg for 20 portions\. Amount per portion in the catalog: Stir-Fried Vegetables 60 g and Vegetable Rolls 20 g\.$/],
    ["That's enough", /^Okay! If an order/], ["Thanks, that's all", /^You’re welcome!/],
    ['Hello, what can you do?', /compare suppliers/], ['Thanks!', /You’re welcome/], ['What is the capital of France?', /only help with catering orders/],
    ['Write me a poem about rain', /only help with catering orders/], ['Hello', /compare suppliers/],
    // Data yang tidak dimiliki StokSiap diakui, lalu diganti data terdekat yang memang ada.
    ['When will the food be ready?', /does not track cooking time.*arrive at 6:30 a\.m\. WIB from Pasar Pagi/], ['Which supplier is more reliable?', /no data on supplier quality, reliability, or reviews/], ['What price should I sell the rolls for?', /does not work out selling prices/],
    ['When will the ingredients arrive?', /arrives by 6:30 a\.m\. WIB from Pasar Pagi, 30 minutes before the 7:00 a\.m\. WIB deadline/], ['Is Pasar Pagi open?', /not marked as sold out/], ['Why not Pasar Sore?', /arrives at 8:30 a\.m\. WIB, after the 7:00 a\.m\. WIB deadline/],
    ['A guest is allergic to eggs, which dishes are safe?', /Dishes with eggs: Chili Eggs and Potato Fritters\. None of them are in the current order\..*double-check in the kitchen/], ['Which dishes have no chicken?', /Of these, the current order has Turmeric Chicken Rice\./],
    ['How many soy chicken portions can we make from stock?', /covers 4 more portions of Sweet Soy Chicken.*0\.5 kg left, and one portion uses 125 g/], ['How many more portions can I make with my rice?', /53 portions of Turmeric Chicken Rice, Beef Rendang Rice, or Sweet Tempeh Rice.*short by 1\.25 kg/],
    ['How many more rolls can I add within my budget?', /up to 20 portions of Vegetable Rolls\. The total would be Rp47,000 from Pasar Pagi\. This is only a calculation/],
    ['What if we double the rolls?', /20 more portions of Vegetable Rolls.*Rp47,000.*only a calculation/], ['Did you double the rolls?', /current order has.*20 portions of Vegetable Rolls/],
    ['Summarize this plan for my boss in two sentences', /^The order is 90 portions: .*2 kg of rice and 0\.25 kg of carrots from Pasar Pagi for Rp39,000 including delivery/], ['Why did the total go up?', /^The total is now Rp39,000: Rp33,000 for ingredients and Rp6,000 for delivery/],
    ['The guests are mostly vegetarian, can you adjust the menu?', /no meat or chicken: Sweet Tempeh Rice.*40 portions of Turmeric Chicken Rice and 15 portions of Beef Rendang Rice contain meat or chicken/], ['Pasar Pagi closed?', /not marked as sold out/]
  ]) assert.equal(await unchanged(message, pattern), 'answer', message);
  await unchanged('Add 5 rolls but not for tomorrow', /^The order has not changed\./);

  // Permintaan tanpa menu atau jumlah ditanyakan, lalu jawabannya langsung dipakai. Pembatalan menghapus pertanyaannya.
  for (const [message, question, answer, changes] of [
    ['It would be nice to have more rolls for the guests', /^How many portions of Vegetable Rolls do you want to add\?/, '10 for the extra guests', { risoles: 30 }], ['I want rendang', /^How many portions of Beef Rendang Rice/, '5', { 'nasi-rendang': 20 }],
    ['Prepare a bit more food for the guests', /^Which dish do you want more of, and how many portions\?/, '10 rolls and 5 rendang', { risoles: 30, 'nasi-rendang': 20 }], ['Five guests cancelled', /^Which dish do you want to reduce/, '5 rendang', { 'nasi-rendang': 10 }],
    ['The guests doubled', /^Do you want every dish doubled, from 90 to 180 portions\?/, 'yes', { 'ayam-kuning': 80, 'nasi-rendang': 30, 'nasi-tempe': 30, risoles: 40 }], ['Remove 5', /^Which dish do you mean\?/, 'rolls', { risoles: 15 }]
  ]) {
    const asked = await chat({ state: plan, message });
    assert.equal(asked.status, 'clarify', message);
    assert.match(asked.question, question, message);
    assert.deepEqual(asked.state.cart, plan.cart, message);
    assert.deepEqual((await chat({ state: asked.state, message: answer })).state.cart, { ...plan.cart, ...changes }, `${message} → ${answer}`);
    const dropped = await chat({ state: asked.state, message: 'Never mind' });
    assert.deepEqual([dropped.state.pending, dropped.state.pendingQuestion, dropped.state.awaiting], ['', '', null], message);
    assert.equal((await chat({ state: dropped.state, message: 'Add 5 rendang' })).state.cart['nasi-rendang'], 20, message);
  }
  const low = await chat({ state: plan, message: "We're running low on eggs" });
  assert.match(low.question, /recorded stock of eggs is still 45 pcs.*does not use any/);
  assert.equal((await chat({ state: low.state, message: '10' })).state.stock.egg, 10);
  const grown = await chat({ state: plan, message: 'Double the rolls' });
  const why = await chat({ state: grown.state, message: 'So why did the total go up?', history: [{ role: 'user', content: 'Double the rolls' }, { role: 'assistant', content: 'Vegetable Rolls 20 → 40 portions.\nI rebuilt the draft.' }] });
  assert.equal(why.text, 'The total went up by Rp8,000, from Rp39,000 to Rp47,000, because Vegetable Rolls went from 20 to 40 portions. The amounts to buy changed: carrots from 0.25 kg to 0.75 kg.');

  // Perubahan porsi dilaporkan apa adanya, dan perintah yang belum lengkap ditanyakan dulu.
  const doubled = await chat({ state: plan, message: 'Double the rolls' });
  assert.deepEqual(doubled.orderChanges, [{ menuId: 'risoles', before: 20, after: 40 }]);
  assert.equal(doubled.option.total, 47000);
  assert.equal(doubled.steps[0].detail, 'Order changed from 90 to 110 portions.');
  const replaced = await chat({ state: plan, message: 'Replace all the rendang with chicken rice' });
  assert.equal(replaced.status, 'blocked');
  assert.deepEqual(replaced.orderChanges, [{ menuId: 'ayam-kuning', before: 40, after: 55 }, { menuId: 'nasi-rendang', before: 15, after: 0 }]);
  const which = await chat({ state: plan, message: 'Double it' });
  assert.match(which.question, /^Which dish do you mean\?/);
  assert.deepEqual(which.state.cart, plan.cart);
  assert.deepEqual((await chat({ state: which.state, message: 'rolls and rendang' })).state.cart, { ...plan.cart, risoles: 40, 'nasi-rendang': 30 });
  const forgotten = await chat({ state: which.state, message: 'Never mind' });
  assert.equal(forgotten.state.pending, '');
  assert.deepEqual(forgotten.state.cart, plan.cart);
  assert.match((await chat({ state: plan, message: 'Replace the rendang' })).question, /Which dish should replace|replace it with/i);

  // Pesan Indonesia tetap dipahami saat tampilannya Inggris, dan kesalahan input dijelaskan dalam bahasa Inggris.
  assert.equal((await chat({ state: plan, message: 'Tambah 5 risoles' })).state.cart.risoles, 25);
  assert.equal((await chat({ state: plan, message: 'Set the rolls to 20' })).error, 'The portions are the same as in the current order.');
  assert.match((await chat({ state: plan, message: 'Remove 30 rendang' })).error, /rendang/i);
}

// Kalimat yang di versi 37 masih keliru: pertanyaan umum, pesanan pertama yang santai, pembatalan, dan pendapat tentang sebuah angka.
async function checkEverydayMessages(chat, plan) {
  const cartWith = (changes) => Object.fromEntries(Object.entries({ ...plan.cart, ...changes }).filter(([, count]) => count));
  for (const [message, pattern] of [
    ['Compare Pasar Pagi and Gudang Dapur', /^Pasar Pagi is Rp6,000 cheaper and arrives 20 minutes earlier than Gudang Dapur\.\n.*Rp39,000 in total \(ingredients Rp33,000 \+ delivery Rp6,000\).*\n.*Rp45,000 in total \(ingredients Rp41,500 \+ delivery Rp3,500\)/],
    ['How can we save money?', /Pasar Sore: Rp35,500, saving Rp3,500\. Write “Arrive by 8:30 a\.m\.”\.\n.*Cut 4 portions of Turmeric Chicken Rice.*Rp24,500, saving Rp14,500/],
    ['Can the ingredients arrive any earlier?', /^Not yet\. Pasar Pagi in this draft is already the earliest, arriving at 6:30 a\.m\. WIB/],
    ['What if 10 more guests come?', /100 in total[\s\S]*10 Vegetable Rolls: Rp43,000 in total[\s\S]*10 Beef Rendang Rice: Rp158,500 in total, Rp108,500 over the budget/],
    ['What is the biggest risk in this plan?', /only 30 minutes before[\s\S]*backup is Gudang Dapur: Rp45,000/], ['What drives the cost the most?', /biggest part of this draft is 2 kg of rice, Rp29,000\. The rest is delivery Rp6,000 and 0\.25 kg of carrots Rp4,000/],
    ['How much money is left?', /^Rp11,000 is left: the budget of Rp50,000 minus the shopping total of Rp39,000/], ['How much do I have to pay?', /^Rp39,000 for the shopping from Pasar Pagi: Rp33,000 for ingredients and Rp6,000 for delivery/],
    ['What are we buying?', /^You are short of 1\.25 kg of rice and 0\.15 kg of carrots/], ['What does the client pay?', /^StokSiap does not work out selling prices/],
    ['If Pasar Pagi suddenly closes, what is the backup plan?', /^The current draft buys from Pasar Pagi\. The backup is Gudang Dapur: Rp45,000, arriving at 6:50 a\.m\. WIB, still within the budget\. That is Rp6,000 more/], ['What is plan B?', /The backup is Gudang Dapur/],
    ['Explain this draft to someone who has never used the app', /^The order is 90 portions, and your kitchen is short 1\.25 kg of rice and 0\.15 kg of carrots\. This draft buys 2 kg of rice and 0\.25 kg of carrots.*Rp39,000/],
    ['Which dish would be the easiest to cut?', /Turmeric Chicken Rice matters most: cut 4 portions/], ['Are these prices real?', /still simulated data and are not connected to real suppliers/],
    ['Can I add my own dish?', /^Not yet\. The dishes/], ['Is this plan good?', /^It meets your limits: Rp39,000 in total.*Approve draft button/],
    ['Write a confirmation message for the client', /Turmeric Chicken Rice: 40 portions[\s\S]*90 portions in total\. Is this list correct\?”/], ['Write a message to the client saying the order is confirmed', /We have confirmed it:[\s\S]*please let us know\.”/],
    ['A budget of 45k feels too tight', /^With a budget of Rp45,000, the option is Pasar Pagi.*only a calculation\. Your order has not changed\. Send “Change the budget to Rp45,000” to apply it\.$/], ['30 rolls is too many', /^With Vegetable Rolls at 30 portions.*Rp43,000/], ['Maybe add 10 rolls', /^With 10 more portions of Vegetable Rolls.*Send “Add 10 vegetable rolls”/],
    ['We are not adding 10 rolls after all', /^Okay, I am not adding anything\. The order has 20 portions of Vegetable Rolls/], ['The client no longer wants the extra 10 rolls', /^Okay, I am not adding anything/], ['The rolls are not cancelled', /^The plan stays as it was/], ['The event is cancelled', /write “Cancel the whole order”/],
    ['Use Pasar Sore', /arrives at 8:30 a\.m\. WIB, after the 7:00 a\.m\. WIB deadline/]
  ]) {
    const reply = await chat({ state: plan, message });
    assert.equal(reply.status, 'answer', message);
    assert.match(reply.text, pattern, message);
    assert.deepEqual(reply.state, plan, message);
    if (/client/.test(message) && /message/.test(message)) assert.doesNotMatch(reply.text.split('”')[0], /Rp|Pasar|kg|WIB/, message);
  }
  // Balasan atas pertanyaan agen dibaca sebagai jawabannya.
  const waiting = {
    stock: { ...plan, stock: { ...plan.stock, carrot: null }, awaiting: { kind: 'stock', ingredient: 'carrot' }, pendingQuestion: 'What is the current stock of carrots?' },
    budget: { ...plan, budget: null, awaiting: { kind: 'budget' }, pendingQuestion: 'What is the maximum budget for ingredients?' },
    deadline: { ...plan, deadline: null, awaiting: { kind: 'deadline' }, pendingQuestion: 'By what time must the ingredients arrive?' },
    portions: { ...plan, pending: 'tambah risoles', awaiting: { kind: 'portions', menuId: 'risoles', operation: 'add' }, pendingQuestion: 'How many portions of Vegetable Rolls do you want to add?' }
  };
  const valueOf = { stock: ({ stock }) => stock.carrot, budget: ({ budget }) => budget, deadline: ({ deadline }) => deadline, portions: ({ cart }) => cart.risoles };
  for (const [kind, message, expected] of [
    ['stock', "We don't have any carrots", 0], ['stock', 'I just checked, 1 kg', 1000], ['stock', 'we need 1 kg', null], ['stock', 'no problem', null],
    ['budget', 'no more than 60k', 60000], ['budget', 'nothing over 60k', 60000], ['budget', 'I have 60,000 to spend', 60000], ['budget', 'half a million', 500000], ['budget', '60k is fine', 60000], ['budget', "let's go with 60k", 60000], ['budget', 'is 60k enough', null], ['budget', "60k won't be enough", null], ['budget', 'more than 60k', null], ['budget', '60k per portion', null], ['budget', 'Pick the cheapest one', null],
    ['deadline', 'at the latest 7 am', '07:00'], ['deadline', '7 am works', '07:00'], ['deadline', 'does 7 am work', null], ['deadline', 'no later than 7 am', '07:00'], ['deadline', 'not before 7 am', null], ['deadline', 'guests arrive at noon', null], ['portions', 'for 20 people', 40], ['portions', '$50', 20]
  ]) assert.equal(valueOf[kind]((await chat({ state: waiting[kind], message })).state), expected, `${kind}: ${message}`);
  for (const message of ['just estimate it', "assume it's zero", "I'll check later", 'skip it', "I haven't checked the carrots"]) {
    const estimated = await chat({ state: waiting.stock, message });
    assert.deepEqual([estimated.status, estimated.assumptions], ['estimate', ['carrot']], message);
  }
  // Jawaban untuk hal lain tetap dicatat, lalu pertanyaan yang sama diajukan lagi.
  for (const [kind, message, key, value] of [
    ['stock', '60k is fine', 'budget', 60000], ['stock', '8 am works', 'deadline', '08:00'], ['budget', 'no later than 8 am', 'deadline', '08:00'], ['deadline', 'I have 60,000 to spend', 'budget', 60000]
  ]) {
    const noted = await chat({ state: waiting[kind], message });
    assert.deepEqual([noted.status, noted.question, noted.state[key]], ['clarify', waiting[kind].pendingQuestion, value], `${kind}: ${message}`);
  }
  assert.deepEqual((await chat({ state: waiting.stock, message: '0.25' })).state.deadline, plan.deadline);
  // "Don't arrive later than 8 am" menyebut batas, sedangkan "don't deliver at 8 am" tidak mengubah apa pun.
  for (const [message, budget, deadline] of [
    ["don't arrive later than 8 am", 50000, '08:00'], ["the ingredients can't arrive after 8 am", 50000, '08:00'], ["it can't be later than 8 am", 50000, '08:00'], ["I don't want to spend more than 60k", 60000, '07:00'], ["don't let it go over 60k", 60000, '07:00'],
    ["don't deliver at 8 am", 50000, '07:00'], ["the guests can't come after 8 am", 50000, '07:00'], ["delivery shouldn't cost more than 5k", 50000, '07:00']
  ]) {
    const { state } = await chat({ state: plan, message });
    assert.deepEqual([state.budget, state.deadline, state.cart], [budget, deadline, plan.cart], message);
  }
  assert.equal((await chat({ state: waiting.deadline, message: 'Prioritize the earliest arrival' })).state.priority, 'arrival');
  // Perintah yang ditulis di dalam jawaban itu benar-benar bisa dikirim.
  for (const [message, total, expected] of [
    ['Arrive by 8:30 a.m.', 35500, { deadline: '08:30' }], ['Remove 4 Turmeric Chicken Rice', 24500, { cart: cartWith({ 'ayam-kuning': 36 }) }], ['Add 10 Vegetable Rolls', 43000, { cart: cartWith({ risoles: 30 }) }],
    ['Change the budget to Rp45,000', 39000, { budget: 45000 }], ['Use option 3', 45000, null], ['Use Gudang Dapur', 45000, null]
  ]) {
    const applied = await chat({ state: plan, message });
    assert.equal(applied.option?.total, total, message);
    if (expected) assert.deepEqual({ ...applied.state, lastStock: null }, { ...plan, ...expected, lastStock: null }, message);
  }

  const blank = { ...plan, cart: {}, budget: null, deadline: null, lastStock: null };
  for (const [message, expected, notice] of [
    ['I have an order for 40 turmeric chicken rice and 20 vegetable rolls, budget 50,000 rupiah, delivered by 7 am', { cart: { 'ayam-kuning': 40, risoles: 20 }, budget: 50000, deadline: '07:00' }],
    ['My client wants forty turmeric chicken rice. We only have 60 thousand to spend and everything has to be here at half past seven in the morning.', { cart: { 'ayam-kuning': 40 }, budget: 60000, deadline: '07:30' }],
    ['40 turmeric chicken rice for tomorrow, 1.5 million budget, ingredients in the kitchen before 7am', { cart: { 'ayam-kuning': 40 }, budget: 1500000, deadline: '07:00' }],
    ['40 turmeric chicken rice, rice is down to half a kilo, budget 200k, arrive by 7:00', { cart: { 'ayam-kuning': 40 }, budget: 200000, deadline: '07:00', stock: { ...plan.stock, rice: 500 } }],
    ['Can you plan 40 turmeric chicken rice, budget 100k, by 7 am?', { cart: { 'ayam-kuning': 40 }, budget: 100000, deadline: '07:00' }],
    ['40 turmeric chicken rice for a lunch event at noon, budget 1 million', { cart: { 'ayam-kuning': 40 }, budget: 1000000, deadline: null }],
    ['Turmeric chicken rice for 40 people, budget 1 million, by 7 am', { cart: { 'ayam-kuning': 40 }, budget: 1000000, deadline: '07:00' }, /^For 40 people, I counted one portion each\.$/],
    ['40 turmeric chicken rice, budget 15k per portion, by 7 am', { cart: { 'ayam-kuning': 40 }, budget: 600000, deadline: '07:00' }, /^A budget of Rp15,000 per portion for 40 portions comes to Rp600,000\.$/],
    ['40 turmeric chicken rice and 10 fried rice, budget 1 million, by 7 am', { cart: { 'ayam-kuning': 40 }, budget: 1000000, deadline: '07:00' }, /^“Fried rice” is not in the StokSiap catalog\. I left that part out\.$/]
  ]) {
    const first = await chat({ state: blank, message });
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(first.state[key], value, `${message}: ${key}`);
    if (notice) assert.match(first.notice || '', notice, message);
  }
  const which = await chat({ state: blank, message: '40 rice boxes, budget 1 million, by 7 am' });
  assert.match(which.question, /^Which dish should those 40 portions be\? The choices are Turmeric Chicken Rice, Beef Rendang Rice, and Sweet Tempeh Rice\.$/);
  const chosen = await chat({ state: which.state, message: 'turmeric chicken rice' });
  assert.deepEqual([chosen.state.cart, chosen.state.budget, chosen.state.deadline], [{ 'ayam-kuning': 40 }, 1000000, '07:00']);
  assert.match((await chat({ state: blank, message: 'A budget of 45k feels too tight' })).text, /^The order is still empty/);

  for (const [message, expected] of [
    ['10 more rolls', { cart: cartWith({ risoles: 30 }) }], ['The client also wants 10 fritters', { cart: cartWith({ perkedel: 10 }) }], ['Add 10 fritters, 20 rolls', { cart: cartWith({ perkedel: 10, risoles: 40 }) }], ['Set the rolls to 30 and the rendang to 20', { cart: cartWith({ risoles: 30, 'nasi-rendang': 20 }) }],
    ["The client doesn't want the rendang, they want sweet soy chicken", { cart: cartWith({ 'nasi-rendang': 0, 'ayam-kecap': 15 }) }], ['Drop the rendang', { cart: cartWith({ 'nasi-rendang': 0 }) }], ['Hi there, add 10 rolls please', { cart: cartWith({ risoles: 30 }) }],
    ['Raise the budget from 50k to 60k', { budget: 60000 }], ['The client agreed to a budget of 60k', { budget: 60000 }], ['Arrive by 11 am', { deadline: '11:00' }], ['Arrive by noon', { deadline: '12:00' }]
  ]) assert.deepEqual({ ...(await chat({ state: plan, message })).state, lastStock: null }, { ...plan, ...expected, lastStock: null }, message);
  const partly = await chat({ state: plan, message: 'Add 5 rolls and some sandwiches' });
  assert.deepEqual(partly.state.cart, cartWith({ risoles: 25 }));
  assert.match(partly.notice, /^“Sandwiches” is not in the StokSiap catalog\. I left that part out\.$/);
  assert.deepEqual((await chat({ state: { ...plan, unavailable: ['pasar-pagi'] }, message: 'Pasar Pagi is not closing' })).state.unavailable, []);

  for (const [message, question, answers] of [
    ['The client wants 30 rolls', /^The order already has 20 portions of Vegetable Rolls\. Do you mean 30 in total, or 30 more\?/, [['total', { cart: cartWith({ risoles: 30 }) }], ['add', { cart: cartWith({ risoles: 50 }) }]]],
    ['The client wants 30 rolls, budget 60k', /^The order already has 20 portions/, [['total', { cart: cartWith({ risoles: 30 }), budget: 60000 }]]], ['Arrive by 8', /^Do you mean 8:00 a\.m\. or 8:00 p\.m\.\?/, [['in the morning', { deadline: '08:00' }]]],
    ['Add drinks', /^How many portions of Iced Lemon Tea do you want to add\?/, [['10', { cart: cartWith({ 'es-teh': 10 }) }]]], ['Add 10 fried rice', /^“Fried rice” is not in the StokSiap catalog\. Would you like another dish for those 10 portions\?/, [['rolls', { cart: cartWith({ risoles: 30 }) }]]],
    ['Budget between 50k and 60k', /^There is more than one number/, []]
  ]) {
    const asked = await chat({ state: plan, message });
    assert.equal(asked.status, 'clarify', message);
    assert.match(asked.question, question, message);
    assert.deepEqual([asked.state.cart, asked.state.budget, asked.state.deadline], [plan.cart, plan.budget, plan.deadline], message);
    for (const [answer, expected] of answers) {
      const { state } = await chat({ state: asked.state, message: answer });
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(state[key], value, `${message} → ${answer}: ${key}`);
    }
  }
}

async function checkErrors({ post, chat }) {
  for (const [path, body, pattern] of [
    ['/api/tujuan?lang=en', { ...base, message: ' ' }, /between 1 and 1,000 characters/], ['/api/tujuan?lang=en', { message: 'Hello' }, /stock data is incomplete/],
    ['/api/tujuan?lang=en', { ...base, cart: { pizza: 1 }, message: 'Hello' }, /dish or number of portions/], ['/api/plan?lang=en', base, /Groq key is not set up/], ['/api/tujuan?lang=fr', { ...base, message: ' ' }, /Tulis tujuan antara 1/],
    ['/api/tujuan', { ...base, message: ' ' }, /Tulis tujuan antara 1/]
  ]) {
    const response = await post(path, body);
    assert.ok(response.status >= 400, path);
    assert.match((await response.json()).error, pattern);
  }
  // Dua bahasa yang datang bersamaan tidak saling tertukar.
  const [english, local, again] = await Promise.all([
    chat({ ...base, message: 'Add rolls' }), chat({ ...base, message: 'Tambah risoles' }, ''), chat({ ...base, message: 'Remove rendang' })
  ]);
  assert.match(english.question, /^How many portions of Vegetable Rolls/);
  assert.match(local.question, /^Mau tambah berapa porsi Risoles Sayur/);
  assert.match(again.question, /^How many portions of Beef Rendang Rice/);

  // Pesan sepanjang batas tetap dibaca cepat.
  const start = performance.now();
  for (const part of ['add 20 rolls, ', 'what if we add 10 rolls and ', 'and ', 'the total cost is ', 'do not ', 'carrots, potatoes, and eggs, ', '🍚 rice ']) {
    await chat({ ...base, message: part.repeat(Math.ceil(1000 / part.length)).slice(0, 998).trim() });
  }
  assert.ok(performance.now() - start < 10000, 'Pesan 1.000 karakter terlalu lambat dibaca');
}

// Groq tiruan memastikan model menerima pesan asli, fakta berbahasa Inggris, dan tidak bisa menjawab dalam bahasa lain.
async function checkGroq(plan) {
  let script = [];
  let callIndex = 0;
  let failure = null;
  const { post, chat, close } = await open({ apiKey: 'mock', complete: async (request) => {
    const next = script.shift();
    // Server mengubah kesalahan di sini menjadi pesan umum, jadi penyebabnya disimpan untuk laporan uji.
    try {
      assert.ok(next, 'Groq dipanggil di luar rencana uji');
      if (next.check) next.check(JSON.parse(request.messages.findLast(({ role }) => role === 'user').content.replace(/^[^{].*$/s, '{}')), request);
    } catch (error) { failure = error; throw error; }
    if (next.text) return { choices: [{ message: { content: next.text } }] };
    assert.ok(request.tools.some((tool) => tool.function.name === next.tool), next.tool);
    return { choices: [{ message: { tool_calls: [{ id: `call-${++callIndex}`, type: 'function', function: { name: next.tool, arguments: JSON.stringify(next.args) } }] } }] };
  } });
  const run = async (body, calls) => {
    script = calls;
    const result = await chat(body);
    if (failure) throw failure;
    assert.equal(script.length, 0, body.message);
    return result;
  };
  try {
    const soldOut = { ...plan, unavailable: ['pasar-pagi'] };
    const message = 'Pasar Pagi has restocked this morning, so please include them again';
    const restocked = await run({ state: soldOut, message }, [
      { tool: 'atur_tujuan', args: { supplierChanges: [{ supplierId: 'pasar-pagi', available: true }] }, check: (sent, { messages, tools }) => {
        assert.equal(sent.message, message);
        assert.match(messages[0].content, /Always write it in English/);
        assert.match(messages[0].content, /risoles = Vegetable Rolls.*\n.*carrot = Carrots \(g\)/);
        assert.match(JSON.stringify(tools), /Apply every explicit change in one call/);
        assert.deepEqual(Object.keys(sent).sort(), ['context', 'message', 'recentConversation']);
        assert.deepEqual(sent.context, { order: plan.cart, budget: 50000, arrivalDeadline: '07:00', priority: 'cost', soldOutSuppliers: ['pasar-pagi'] });
        inEnglish(messages[0].content.replace(/atur_tujuan|[\w-]+(?= = )/g, ''));
      } },
      { tool: 'bandingkan_pemasok', args: { priority: 'cost' } }
    ]);
    assert.equal(restocked.option.total, 39000);
    assert.deepEqual(restocked.state.unavailable, []);

    const confused = 'I am still confused about the numbers in my draft.';
    const explained = await run({ state: plan, message: confused, history: [{ role: 'assistant', content: 'You buy 2 kg of rice.' }] }, [
      { text: 'You are short by 1.25 kg of rice. The draft has 2 kg because rice is sold in 1 kg packs.', check: ({ question, conversation, facts }, { messages, tools, model }) => {
        assert.equal(question, confused);
        assert.equal(conversation.length, 1);
        assert.equal(tools, undefined);
        assert.deepEqual(facts.order[3], { dish: 'Vegetable Rolls', portions: 20 });
        assert.equal(facts.optionInDraft.total, 'Rp39,000');
        assert.equal(facts.optionInDraft.totalBreakdown, 'Rp39,000 = ingredients Rp33,000 + delivery Rp6,000');
        assert.equal(model, 'openai/gpt-oss-120b');
        assert.match(messages[0].content, /Always write in English/);
        assert.match(messages[0].content, /Vegetable Rolls = 1 roll wrapper, 20 g of carrots/);
        inEnglish(JSON.stringify(facts), messages[0].content);
      } }
    ]);
    assert.equal(explained.provider, 'groq');
    assert.match(explained.text, /1 kg packs/);

    // Jawaban Indonesia dan klaim transaksi ditolak dan diminta ulang satu kali, lalu diganti jawaban dari data aplikasi.
    for (const text of ['Kamu perlu membeli 2 kg beras untuk pesanan yang aktif.', 'I have ordered the rice from Pasar Pagi for you.', 'The payment was already sent to Pasar Pagi.']) {
      const answer = await run({ state: plan, message: 'So what happens with the total cost now?' }, [{ text }, { text, check: (_sent, { messages, model }) => {
        assert.equal(model, 'openai/gpt-oss-20b');
        assert.match(messages.at(-1).content, /^That answer was (?:rejected|empty)/);
        inEnglish(messages.at(-1).content);
      } }]);
      assert.equal(answer.provider, 'local', text);
      assert.match(plain(answer.text), /Rp39,000/);
    }
    const allowed = await run({ state: plan, message: 'So what happens with the total cost now?' }, [{ text: 'It stays at Rp39,000. No order has been placed.' }]);
    assert.equal(allowed.provider, 'groq');

    // Jawaban bebas tidak bisa mengaku mengubah pesanan, mengarang angka, atau keluar dari topik.
    const wish = 'I am confused about this plan.';
    for (const text of [
      'Done! I doubled the vegetable rolls to 40 portions.', 'The order now has 40 vegetable rolls.', 'Your order has been updated.', 'I will add 10 rolls to your order now.', 'The rolls would cost Rp14,500 more.', 'The food will be ready at 9:15 a.m.',
      // Jawaban asli Groq yang pernah lolos: ongkir ditambah lagi, bahan yang salah, dan jumlah porsi karangan.
      'The total cost is Rp39,000 plus Rp6,000 delivery.', 'Rice is the main ingredient in all four dishes, so it accounts for the largest portion of the ingredient cost.', 'Add 10 more portions of Turmeric Chicken Rice.', 'Add 10 vegetable rolls.',
      'I cannot change the order from here.', 'If you add 10 rolls, the order becomes 110 portions.', 'Pasar Pagi arrives 45 minutes before the deadline.', 'The draft buys 3.5 kg of rice.'
    ]) {
      const answer = await run({ state: plan, message: wish }, [{ text }, { text }]);
      assert.equal(answer.provider, 'local', text);
      assert.deepEqual(answer.state, plan, text);
      assert.ok(!answer.text.includes(text), text);
      assert.doesNotMatch(answer.text, /doubled|updated|will add|14,500|9:15/, text);
    }
    for (const text of ['You have 20 portions of Vegetable Rolls now. Send “Add 10 vegetable rolls” to change the order.', 'The total of Rp39,000 already includes Rp6,000 for delivery.', 'The draft buys 2 kg of rice, 0.75 kg more than you need, because Pasar Pagi sells rice in 1 kg packs.']) {
      assert.equal((await run({ state: plan, message: wish }, [{ text }])).provider, 'groq', text);
    }
    const second = await run({ state: plan, message: wish }, [{ text: 'Every dish in this order uses rice.' }, { text: 'The draft buys 2 kg of rice and 0.25 kg of carrots from Pasar Pagi for Rp39,000.' }]);
    assert.equal(second.provider, 'groq');
    assert.match(second.text, /^The draft buys 2 kg of rice/);
    // Perintah yang disarankan Groq dicoba dulu, dan kesimpulan yang salah diminta ulang.
    const checked = await run({ state: plan, message: wish }, [{ text: 'You are short of 1.25 kg of rice. You can write “Buy 1.25 kg more rice from Pasar Pagi”.', check: ({ facts }) => {
      assert.match(facts.conclusions.join('\n'), /^The only shortages are 1\.25 kg of rice and 0\.15 kg of carrots\. The draft already buys all of it/);
    } }]);
    assert.equal(checked.text, 'You are short of 1.25 kg of rice.');
    assert.match((await run({ state: plan, message: wish }, [{ text: 'The draft uses Pasar Pagi. To switch, write “Switch to Gudang Dapur”.' }])).text, /“Switch to Gudang Dapur”/);
    for (const [wrong, right] of [['The only shortfall is rice.', 'You are short of rice and carrots.'], ['Gudang Dapur is cheaper than Pasar Pagi.', 'Pasar Pagi is cheaper than Gudang Dapur.']]) {
      assert.equal((await run({ state: plan, message: wish }, [{ text: wrong }, { text: right }])).text, right, wrong);
    }
    const away = await run({ state: plan, message: 'My neighbour painted the fence yesterday.' }, [{ text: 'OUT_OF_SCOPE' }]);
    assert.match(away.text, /only help with catering orders/);

    const vague = await run({ state: plan, message: 'Add some of the snacks we talked about' }, [
      { tool: 'atur_tujuan', args: { question: 'Menu apa yang ingin kamu tambah dan berapa porsinya?' } },
      { tool: 'atur_tujuan', args: { question: 'Which dish do you want to add, and how many portions?' }, check: (_sent, { messages }) => {
        assert.match(messages.at(-1).content, /Write the question in English/);
      } }
    ]);
    assert.equal(vague.status, 'clarify');
    assert.equal(vague.question, 'Which dish do you want to add, and how many portions?');
    assert.deepEqual(vague.state.cart, plan.cart);

    script = [{ tool: 'tafsirkan_revisi', args: { changes: [{ menuId: 'risoles', operation: 'add', portions: 20 }], unknownStock: ['carrot'], clarification: '' }, check: (sent) => {
      assert.equal(sent.pesan, 'Add 20 vegetable rolls. Carrot stock has not been checked.');
      assert.ok(sent.menu.some(({ name }) => name === 'Vegetable Rolls'));
    } }];
    const revision = await (await post('/api/revision?lang=en', { text: 'Add 20 vegetable rolls. Carrot stock has not been checked.', cart: base.cart })).json();
    assert.deepEqual(revision.changes, [{ menuId: 'risoles', operation: 'add', portions: 20 }]);
    script = [{ tool: 'tafsirkan_revisi', args: { changes: [{ menuId: 'nasi-rendang', operation: 'subtract', portions: 99 }], unknownStock: [], clarification: '' } }];
    const impossible = await (await post('/api/revision?lang=en', { text: 'Remove 99 rendang', cart: base.cart })).json();
    inEnglish(impossible.clarification);
    assert.ok(impossible.clarification);
    script = [];
    const purchase = await post('/api/pembelian?lang=en', { cart: base.cart, stock: base.stock });
    assert.equal(purchase.status, 400);
    inEnglish((await purchase.json()).error);
  } finally { close(); }
}

(async () => {
  const offline = await open({});
  try {
    const plan = await checkConversation(offline.chat);
    await checkShortAnswers(offline.chat);
    await checkSentences(offline.chat, plan);
    await checkEverydayMessages(offline.chat, plan);
    await checkErrors(offline);
    await checkGroq(plan);
  } finally { offline.close(); }
  console.log('Agen berbahasa Inggris: percakapan, jawaban singkat, puluhan kalimat, larangan, pengandaian, dan Groq tiruan lulus.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
