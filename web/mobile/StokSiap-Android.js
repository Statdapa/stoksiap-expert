'use strict';

(() => {
  const served = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (served && 'serviceWorker' in navigator) navigator.serviceWorker.register('StokSiap-Worker.js').catch(() => {});

  const viewport = document.getElementById('device-viewport');
  if (!viewport) return;

  const modes = document.querySelectorAll('[data-view-mode]');
  const links = document.querySelectorAll('.phone-nav a');
  const workspaceLinks = document.querySelectorAll('.workspace-nav a');
  const panes = document.querySelectorAll('[data-workspace-pane]');
  const query = new URLSearchParams(location.search);

  function activeTarget() {
    return location.hash.slice(1) || (query.get('revisi') === 'kt-080' || query.get('contoh') === 'revisi' ? 'revisi' : 'tujuan');
  }

  function workspaceFor(target) {
    if (target === 'stock' || target.startsWith('stock-')) return 'stock';
    return document.getElementById(target)?.closest('[data-workspace-pane]')?.dataset.workspacePane.split(' ')[0] || 'agent';
  }

  function indicateSection() {
    const target = activeTarget();
    const workspace = workspaceFor(target);
    document.documentElement.dataset.workspace = workspace;
    for (const pane of panes) pane.hidden = !pane.dataset.workspacePane.split(' ').includes(workspace);
    if (workspace === 'stock') document.getElementById('stock').open = true;
    const active = ['hasil', 'alur-manual', 'revisi'].includes(target) ? '#pemasok' : target === 'aktivitas-agen' ? '#tujuan' : `#${target}`;
    for (const link of links) {
      if (link.hash === active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    }
    const activePage = { agent: target === 'aktivitas-agen' ? '#aktivitas-agen' : '#tujuan', catalog: '#katalog', stock: '#stock', manual: '#alur-manual' }[workspace];
    for (const link of workspaceLinks) {
      if (link.hash === activePage) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  }

  let alignment;

  function alignSection() {
    cancelAnimationFrame(alignment);
    alignment = requestAnimationFrame(() => {
      const section = activeTarget();
      const target = document.getElementById(section === 'stock' ? 'pesanan' : section);
      if (document.documentElement.dataset.view === 'android') {
        window.scrollTo({ top: 0, behavior: 'instant' });
        viewport.scrollTo({ top: target ? target.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop - 8 : 0, behavior: 'instant' });
      } else if (target && location.hash) {
        viewport.scrollTop = 0;
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
      }
    });
  }

  window.stoksiapWorkspace = {
    // Hasil agen yang sudah tampil tidak boleh digeser oleh perataan yang masih antre.
    cancelAlignment() { cancelAnimationFrame(alignment); },
    show(section) {
      if (location.hash !== `#${section}`) location.hash = section;
      indicateSection();
      alignSection();
    }
  };

  function setMode(mode, updateAddress = false) {
    if (updateAddress && document.documentElement.dataset.view === mode) return;
    document.documentElement.dataset.view = mode;
    for (const button of modes) button.setAttribute('aria-pressed', String(button.dataset.viewMode === mode));
    if (updateAddress && location.protocol !== 'file:') {
      const address = new URL(location.href);
      address.searchParams.set('tampilan', mode);
      history.replaceState(null, '', address);
    }
    alignSection();
  }
  const requested = query.get('tampilan');
  const narrow = matchMedia('(max-width: 740px)').matches;
  const preferred = narrow && !matchMedia('(display-mode: standalone)').matches ? 'android' : 'pc';
  indicateSection();
  setMode(requested === 'android' || requested === 'pc' ? requested : preferred);
  for (const button of modes) button.addEventListener('click', () => setMode(button.dataset.viewMode, true));
  window.addEventListener('hashchange', () => { indicateSection(); alignSection(); });
})();
