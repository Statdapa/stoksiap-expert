function readPurchaseTool(response, available, preferredIds) {
  const message = response?.choices?.[0]?.message;
  const calls = message?.tool_calls;
  const call = calls?.[0];
  const name = call?.function?.name;
  if (calls?.length !== 1 || !available.includes(name) || typeof call.id !== 'string' || typeof call.function.arguments !== 'string') return null;
  let args;
  try { args = JSON.parse(call.function.arguments); } catch { return null; }
  if (!isRecord(args)) return null;
  if (name === 'usulkan_draf') {
    if (Object.keys(args).length !== 1 || !preferredIds.includes(args.planId)) return null;
  } else if (Object.keys(args).length) return null;
  return { call, name, planId: args.planId, content: message.content ?? null };
}

async function completePurchaseStep(complete, messages, tools, available, preferredIds, deadline) {
  const toolChoice = available.length === 1 ? { type: 'function', function: { name: available[0] } } : 'required';
  for (const attempt of [1, 2]) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new RequestError(502, say('Groq belum selesai dalam batas waktu. Coba lagi.', 'Groq did not finish in time. Try again.'));
    let failure;
    try {
      const response = await complete({ model, messages, tools, tool_choice: toolChoice, parallel_tool_calls: false,
        reasoning_effort: 'low', temperature: attempt === 1 ? 0.2 : 0, max_completion_tokens: 768 },
      { timeoutMs: Math.min(8000, remaining) });
      const result = readPurchaseTool(response, available, preferredIds);
      if (result) return result;
      failure = new RequestError(502, say('Usulan agen belum bisa diverifikasi. Coba susun ulang.', 'The agent’s proposal could not be verified. Try building the plan again.'));
      failure.groq = { kind: 'invalid_tool_response', retryable: true };
    } catch (error) {
      if (!error.groq) throw error;
      failure = error;
    }
    const { kind, providerStatus, retryable, retryAfterMs } = failure.groq;
    const waitMs = Math.max(250, retryAfterMs || 0);
    const willRetry = attempt === 1 && retryable && deadline - Date.now() > waitMs + 1000;
    console.warn('[StokSiap Groq pembelian]', { step: available.join('/'), attempt, kind, providerStatus, willRetry });
    if (!willRetry) throw failure;
    await delay(waitMs);
  }
}

async function planPurchaseWithGroq(plan, complete) {
  const actions = {
    periksa_kebutuhan: {
      description: 'Ambil jumlah bahan, batas waktu kirim, anggaran, dan prioritas dapur.',
      result: () => ({ ...plan.input, needs: plan.input.needs.map(({ ingredient, amount }) => ({ name: pantry[ingredient].name, amount, unit: pantry[ingredient].base })) })
    },
    periksa_pemasok: {
      description: 'Periksa penawaran simulasi, jumlah kemasan, ongkos kirim, dan waktu tiba pemasok.',
      result: () => plan.suppliers.map(({ id, name, arrival, fee, status, offers }) => ({ id, name, arrival, fee, status,
        offers: plan.input.needs.flatMap(({ ingredient }) => offers[ingredient]
          ? [{ ingredient, packSize: offers[ingredient][0], price: offers[ingredient][1], availablePacks: offers[ingredient][2] }] : []) }))
    },
    bandingkan_rencana: {
      description: 'Hitung kombinasi pemasok yang bisa memenuhi jumlah bahan dari data penawaran.',
      result: () => ({
        candidates: plan.withinBudget.slice(0, 4).map(({ id, total, arrival, supplierIds }) => ({ id, total, arrival, supplierIds })),
        preferredId: plan.withinBudget[0]?.id ?? null,
        missing: plan.missing,
        extraBudget: plan.cheapestOnTime ? Math.max(0, plan.cheapestOnTime.total - plan.input.budget) : null,
        earliest: plan.earliest?.arrival ?? null,
        firstAffordableArrival: plan.affordableLater?.arrival ?? null
      })
    }
  };
  const calls = [];
  const messages = [
    { role: 'system', content: 'Kamu agen pembelian dapur StokSiap. Panggil alat untuk mengumpulkan kebutuhan dan stok pemasok, lalu bandingkan rencana. Gunakan hasil hitung alat untuk memilih draf sesuai prioritas, tenggat, dan anggaran. Saat tidak ada kandidat valid, panggil laporkan_kendala. Semua penawaran adalah data simulasi dan keputusan akhir ada pada pemilik dapur.' },
    { role: 'user', content: 'Susun rencana pembelian untuk menutup kekurangan bahan sesuai batas dapur.' }
  ];
  const best = plan.withinBudget[0];
  const priorityField = plan.input.priority === 'arrival' ? 'arrival' : 'total';
  const preferredIds = best ? plan.withinBudget.filter((option) => option[priorityField] === best[priorityField]).map(({ id }) => id) : [];
  const finalTool = best ? {
    name: 'usulkan_draf', description: 'Pilih draf yang memenuhi stok, anggaran, tenggat, dan prioritas. Gunakan preferredId jika beberapa opsi setara.',
    parameters: { type: 'object', properties: { planId: { type: 'string', enum: preferredIds } }, required: ['planId'], additionalProperties: false }
  } : { name: 'laporkan_kendala', description: 'Laporkan hambatan dan kembalikan keputusan perubahan batas ke pemilik dapur.' };
  const emptyParameters = { type: 'object', properties: {}, additionalProperties: false };
  const deadline = Date.now() + 48000;

  while (calls.length < 4) {
    const available = calls.length < 2 ? ['periksa_kebutuhan', 'periksa_pemasok'].filter((name) => !calls.includes(name))
      : calls.length === 2 ? ['bandingkan_rencana'] : [finalTool.name];
    const tools = available.map((name) => ({ type: 'function', function: name === finalTool.name
      ? { ...finalTool, parameters: finalTool.parameters || emptyParameters }
      : { name, description: actions[name].description, parameters: emptyParameters } }));
    const { call, name, planId, content } = await completePurchaseStep(complete, messages, tools, available, preferredIds, deadline);
    calls.push(name);
    if (name === 'laporkan_kendala') return { recommendedId: null, calls, model };
    if (name === 'usulkan_draf') return { recommendedId: planId, calls, model };
    const result = actions[name].result();
    messages.push({ role: 'assistant', content, tool_calls: [call] },
      { role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
  }
  throw new RequestError(502, say('Agen belum mengembalikan keputusan pembelian.', 'The agent did not return a purchase decision.'));
}
