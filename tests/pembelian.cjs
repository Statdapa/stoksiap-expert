const assert = require('node:assert/strict');
const { createServer, createCompletion, planPurchase, planPurchaseWithGroq } = require('../dist/StokSiap-Server.cjs');

const input = {
  needs: [{ ingredient: 'rice', amount: 1250 }, { ingredient: 'carrot', amount: 150 }],
  deadline: '07:00', budget: 50000, priority: 'cost', unavailable: []
};
const mockCompletion = (finalId) => async ({ messages, tools, tool_choice }) => {
  const fn = tools.at(-1).function;
  assert.deepEqual(tool_choice, tools.length === 1 ? { type: 'function', function: { name: fn.name } } : 'required');
  const turn = (messages.length - 2) / 2;
  if (turn) assert.equal(messages.at(-1).tool_call_id, `turn-${turn - 1}`);
  if (fn.name === 'usulkan_draf') {
    assert.equal(JSON.parse(messages.at(-1).content).preferredId, fn.parameters.properties.planId.enum[0]);
  }
  const args = fn.name === 'usulkan_draf' ? { planId: finalId ?? fn.parameters.properties.planId.enum[0] } : {};
  return { choices: [{ message: { tool_calls: [{ id: `turn-${turn}`, type: 'function', function: { name: fn.name, arguments: JSON.stringify(args) } }] } }] };
};

async function main() {
  const plan = planPurchase(input);
  assert.equal(plan.withinBudget[0].total, 39000);
  assert.deepEqual(plan.withinBudget[0].supplierIds, ['pasar-pagi']);
  assert.equal(plan.withinBudget[0].delivery, 6000);
  assert.equal(planPurchase({ ...input, deadline: '09:00' }).withinBudget[0].total, 35500);
  assert.equal(planPurchase({ ...input, deadline: '09:00', priority: 'arrival' }).withinBudget[0].arrival, '06:30');

  const rerouteInput = { ...input, unavailable: ['pasar-pagi'] };
  const backup = planPurchase(rerouteInput).withinBudget[0];
  assert.equal(backup.total, 45000);
  assert.deepEqual(backup.supplierIds, ['gudang-dapur']);
  const overBudget = planPurchase({ ...rerouteInput, budget: 44000 });
  assert.equal(overBudget.withinBudget.length, 0);
  assert.equal(overBudget.cheapestOnTime.total, 45000);
  const beforeMarket = planPurchase({ ...input, deadline: '06:00', budget: 36000 });
  assert.equal(beforeMarket.missing.length, 2);
  assert.equal(beforeMarket.earliest.arrival, '06:30');
  assert.equal(beforeMarket.affordableLater.arrival, '08:30');

  const split = planPurchase({ ...input, needs: [{ ingredient: 'rice', amount: 6000 }], budget: 200000 }).withinBudget[0];
  assert.deepEqual(split.supplierIds, ['pasar-pagi', 'gudang-dapur']);
  assert.equal(split.delivery, 9500);
  assert.equal(split.lines.reduce((total, { amount }) => total + amount, 0), 6000);
  assert.equal(planPurchase({ ...input, needs: [{ ingredient: 'rice', amount: 20000 }] }).earliest, null);

  const recommendation = await planPurchaseWithGroq(plan, mockCompletion());
  assert.equal(recommendation.recommendedId, plan.withinBudget[0].id);
  assert.deepEqual(recommendation.calls, ['periksa_pemasok', 'periksa_kebutuhan', 'bandingkan_rencana', 'usulkan_draf']);
  await assert.rejects(planPurchaseWithGroq(plan, mockCompletion('invalid-plan')), { status: 502 });
  const blocked = await planPurchaseWithGroq(overBudget, mockCompletion());
  assert.equal(blocked.recommendedId, null);
  assert.equal(blocked.calls.at(-1), 'laporkan_kendala');

  const attempts = [];
  const finish = mockCompletion();
  const complete = createCompletion('mock-local-key', async (_url, { body }) => {
    const request = JSON.parse(body);
    attempts.push(request);
    if (attempts.length === 3) return Response.json({ error: { code: 'tool_use_failed', failed_generation: 'fixture' } }, { status: 400 });
    return Response.json(await finish(request));
  });
  const app = createServer({ apiKey: 'mock-local-key', complete });
  await new Promise((resolve, reject) => { app.once('error', reject); app.listen(0, '127.0.0.1', resolve); });
  try {
    const request = (body) => fetch(`http://127.0.0.1:${app.address().port}/api/pembelian`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    assert.equal((await request({ ...input, deadline: '24:01' })).status, 400);
    const response = await request(rerouteInput);
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.recommendedId, backup.id);
    assert.equal(result.model, 'openai/gpt-oss-20b');
    assert.equal(attempts.length, 5);
    assert.equal(attempts[2].tool_choice.function.name, 'bandingkan_rencana');
    assert.deepEqual(attempts[3].tools, attempts[2].tools);
    assert.deepEqual(attempts[3].messages, attempts[2].messages);
    assert.ok(attempts[3].temperature < attempts[2].temperature);
  } finally {
    await new Promise((resolve) => app.close(resolve));
  }
  let authAttempts = 0;
  const unauthorized = createCompletion('rejected-test-key', async () => {
    authAttempts++;
    return new Response(null, { status: 401 });
  });
  await assert.rejects(planPurchaseWithGroq(plan, unauthorized), /Groq menolak akses/);
  assert.equal(authAttempts, 1);
  console.log('Rencana pemasok, penyesuaian batas, dan fungsi Groq tiruan terverifikasi.');
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
