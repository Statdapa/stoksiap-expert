'use strict';

(() => {
  if (!document.getElementById('stock-account-open')) return;

  const open = get('stock-account-open');
  if (typeof isRevisionDemo !== 'undefined' && isRevisionDemo) {
    open.hidden = true;
    return;
  }
  const dialog = get('stock-account');
  const description = get('stock-account-description');
  const signIn = get('stock-signin');
  const signOut = get('stock-signout');
  const importStock = get('stock-import');
  const retry = get('stock-retry');
  // Halaman lama dari cache belum mengenal pilihan bahasa.
  const text = typeof say === 'function' ? say : (indonesian) => indonesian;
  let client;
  let generation = 0;

  function changeOwner(profile) {
    stockAccount = profile;
    cart = {};
    invalidateDraft();
    restore();
    renderStock(currentStock());
    renderBasket();
    purchaseCurrent = null;
    purchasePrevious = null;
    purchaseNeeds = purchaseExample;
    invalidatePurchase();
    displayPurchaseNeeds();
    restorePurchase();
  }

  function showGuest() {
    if (stockAccount) {
      clearTimeout(stockAccount.timer);
      changeOwner(null);
    }
    signIn.hidden = false;
    signOut.hidden = true;
    importStock.hidden = true;
    retry.hidden = true;
    description.textContent = text('Masuk agar stok tersedia di perangkat lain.', 'Sign in to use your stock on other devices.');
    stockMessage(Object.keys(changedDeviceStock()).length ? text('Stok terakhir dimuat dari browser ini.', 'Latest stock loaded from this browser.')
      : text('Perubahan stok langsung disimpan di browser ini.', 'Stock changes are saved in this browser right away.'));
  }

  function schedule(profile) {
    clearTimeout(profile.timer);
    profile.timer = setTimeout(() => flush(profile), 450);
  }

  async function flush(profile) {
    if (stockAccount !== profile || profile.saving || !Object.keys(profile.pending).length) return;
    profile.saving = true;
    retry.hidden = true;
    const updates = Object.entries(profile.pending);
    const rows = updates.map(([ingredient_id, quantity]) => ({ user_id: profile.id, ingredient_id, quantity }));
    let synced = false;
    try {
      const { error } = await client.from('stoksiap_stock').upsert(rows, { onConflict: 'user_id,ingredient_id' });
      synced = !error;
      if (synced) {
        const devicePending = storedStock(profile.key);
        for (const [id, quantity] of updates) {
          if (profile.pending[id] === quantity) delete profile.pending[id];
          if (devicePending[id] === quantity) delete devicePending[id];
        }
        saveStockToDevice(profile.key, { ...profile.pending, ...devicePending });
      }
    } catch { /* Leave unsent edits queued for the next online attempt. */ }
    profile.saving = false;
    if (stockAccount !== profile) return;
    if (!synced) {
      stockMessage(text('Stok belum tersinkron. Gunakan Sinkronkan stok di menu Akun.', 'Stock is not synced yet. Use Sync stock in the Account menu.'));
      retry.hidden = false;
    } else if (Object.keys(profile.pending).length) schedule(profile);
    else stockMessage(text('Stok terakhir tersinkron ke akunmu.', 'Latest stock synced to your account.'));
  }

  async function useSession(session) {
    if (session?.user?.id && stockAccount?.id === session.user.id) return;
    const request = ++generation;
    showGuest();
    if (!session) return;
    signIn.hidden = true;
    signOut.hidden = false;
    description.textContent = text('Memuat stok akun…', 'Loading the account stock…');
    try {
      const { data: identity, error: identityError } = await client.auth.getUser();
      if (request !== generation) return;
      if (identityError || !identity.user) throw new Error('Invalid account session');
      const { id, email } = identity.user;
      const { data, error } = await client.from('stoksiap_stock').select('ingredient_id,quantity').eq('user_id', id);
      if (request !== generation) return;
      if (error) throw error;
      const key = `stok-siap.stok-pending.${id}`;
      const pending = storedStock(key);
      const remote = validStockValues(Object.fromEntries(data.map((row) => [row.ingredient_id, row.quantity])));
      const profile = {
        id, key, pending, values: { ...remote, ...pending },
        save(updates) {
          Object.assign(pending, storedStock(key), updates);
          saveStockToDevice(key, pending);
          stockMessage(text('Sedang menyinkronkan stok ke akun…', 'Syncing stock to your account…'));
          schedule(profile);
        }
      };
      changeOwner(profile);
      description.textContent = email || text('Masuk ke akun StokSiap.', 'Signed in to your StokSiap account.');
      importStock.hidden = Object.keys(profile.values).length > 0 || Object.keys(changedDeviceStock()).length === 0;
      stockMessage(Object.keys(profile.values).length ? text('Stok terakhir dimuat dari akunmu.', 'Latest stock loaded from your account.')
        : text('Ubah stok untuk menyimpan stok dapur ke akunmu.', 'Change the stock to save your kitchen stock to your account.'));
      await flush(profile);
    } catch {
      if (request !== generation) return;
      description.textContent = text('Stok akun gagal dimuat. Pilih Sinkronkan stok untuk mencoba lagi.', 'The account stock could not be loaded. Choose Sync stock to try again.');
      stockMessage(text('Stok akun belum dimuat. Perubahan saat ini tersimpan di browser.', 'The account stock is not loaded yet. Changes are saved in this browser for now.'));
      retry.hidden = false;
    }
  }

  async function initialize(config) {
    const sdk = document.createElement('script');
    sdk.src = 'StokSiap-Supabase.js';
    await new Promise((resolve, reject) => {
      sdk.onload = resolve;
      sdk.onerror = reject;
      document.head.append(sdk);
    });
    client = window.supabase.createClient(config.url, config.key, { auth: { flowType: 'pkce' } });
    client.auth.onAuthStateChange((event, session) => {
      if (['INITIAL_SESSION', 'SIGNED_IN', 'SIGNED_OUT'].includes(event)) setTimeout(() => useSession(session), 0);
    });
    open.hidden = false;
  }

  open.addEventListener('click', () => dialog.showModal());
  signIn.addEventListener('click', async () => {
    signIn.disabled = true;
    try {
      const { error } = await client.auth.signInWithOAuth({ provider: 'google', options: {
        redirectTo: new URL('/StokSiap-Katalog.html', location.origin).href,
      } });
      if (error) throw error;
    } catch {
      description.textContent = text('Google belum bisa membuka proses masuk. Coba lagi.', 'Google could not start the sign-in. Try again.');
      signIn.disabled = false;
    }
  });
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    try { await client.auth.signOut({ scope: 'local' }); }
    finally { signOut.disabled = false; }
  });
  importStock.addEventListener('click', () => {
    if (!stockAccount || Object.keys(stockAccount.values).length) return;
    rememberStock(changedDeviceStock());
    renderStock(currentStock());
    invalidateDraft();
    importStock.hidden = true;
  });
  retry.addEventListener('click', async () => {
    if (stockAccount) await flush(stockAccount);
    else await useSession((await client.auth.getSession()).data.session);
  });
  window.addEventListener('online', () => { if (stockAccount) void flush(stockAccount); });
  agentReady.then((status) => status?.account ? initialize(status.account) : null).catch(() => {});
})();
