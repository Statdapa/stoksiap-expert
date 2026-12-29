'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const sitePages = [
  { id: 'home', file: 'StokSiap-Beranda.html', title: 'StokSiap | Cek Belanja Saat Pesanan Berubah' },
  { id: 'start', file: 'StokSiap-Mulai.html', title: 'Mulai | StokSiap' },
  { id: 'how', file: 'StokSiap-Cara-Kerja.html', title: 'Cara Kerja | StokSiap' },
  { id: 'faq', file: 'StokSiap-FAQ.html', title: 'FAQ | StokSiap' },
  { id: 'about', file: 'StokSiap-Tentang.html', title: 'Tentang | StokSiap' }
];

function build(projectRoot, outputDirectory) {
  const read = (name) => fs.readFileSync(path.join(projectRoot, name), 'utf8');
  const embedImage = (name) => {
    const image = fs.readFileSync(path.join(projectRoot, 'web', 'assets', name));
    assert(image.length > 1000 && image.readUInt16BE(0) === 0xffd8, `Gambar JPEG tidak valid: ${name}`);
    return `data:image/jpeg;base64,${image.toString('base64')}`;
  };
  const replace = (source, token, value) => {
    assert(source.includes(token), `Penanda build tidak ditemukan: ${token}`);
    return source.replace(token, () => value);
  };
  const sourceSection = (source, start, end) => {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first + start.length);
    assert(first >= 0 && last > first, `Bagian kode bersama tidak ditemukan: ${start}`);
    return source.slice(first, last);
  };

  const showcase = read('web/landing.html');
  const sections = /<!-- page:([a-z]+) -->([\s\S]*?)<!-- \/page:\1 -->/g;
  assert.equal([...showcase.matchAll(sections)].length, sitePages.length, 'Lengkapi konten setiap halaman pengenalan.');
  const photos = Array.from({ length: 9 }, (_, index) => `--photo-${index}: url("${embedImage(`menu-${index}.jpg`)}");`).join('\n    ');
  const catalogScript = read('web/katalog.js');
  const purchaseCore = read('shared/pembelian.js');
  const englishMessages = read('shared/inggris.js');
  const catalog = replace(replace(read('web/katalog.html'), '@@PHOTOS@@', photos), '@@SCRIPT@@',
    [read('web/bahasa.js'), englishMessages, catalogScript, purchaseCore, read('web/pembelian.js'), read('web/tujuan.js')].join('\n'));
  const shared = [
    sourceSection(catalogScript, 'const pantry =', 'const categories ='),
    sourceSection(catalogScript, 'function planIngredients(', 'function quantity('),
    sourceSection(catalogScript, 'const menuAliases =', 'function compareRevision(')
  ].join('');
  let server = replace(read('agent/server.template.cjs'), '// @@CORE@@', `${shared}\n${purchaseCore}\n${englishMessages}`);
  server = replace(server, '// @@PURCHASE_AGENT@@', read('agent/pembelian.js'));
  server = replace(server, '// @@GOAL_AGENT@@', read('agent/tujuan.js'));

  server = replace(server, '// @@ORDER_AGENT@@', read('agent/pesanan.js'));

  fs.mkdirSync(outputDirectory, { recursive: true });
  for (const { id, file, title } of sitePages) {
    let page = showcase.replace(sections, (_section, name, content) => name === id ? content.trim() : '');
    page = replace(page, '@@PAGE_TITLE@@', title);
    page = replace(page, '@@PAGE@@', id);
    page = replace(page, `data-nav="${id}"`, `data-nav="${id}" aria-current="page"`);
    if (id === 'home') page = replace(page, '@@HERO_IMAGE@@', embedImage('hero.jpg'));
    fs.writeFileSync(path.join(outputDirectory, file), page);
  }
  fs.writeFileSync(path.join(outputDirectory, 'StokSiap-Katalog.html'), catalog);
  fs.writeFileSync(path.join(outputDirectory, 'StokSiap-Server.cjs'), server);
  const mobile = path.join(projectRoot, 'web', 'mobile');
  for (const file of fs.readdirSync(mobile)) fs.copyFileSync(path.join(mobile, file), path.join(outputDirectory, file));
}

if (require.main === module) {
  const projectRoot = path.resolve(__dirname, '..');
  const dist = path.join(projectRoot, 'dist');
  build(projectRoot, dist);
  if (process.argv.includes('--vercel')) {
    const publicDirectory = path.join(projectRoot, 'public');
    fs.mkdirSync(publicDirectory, { recursive: true });
    const catalog = 'StokSiap-Katalog.html';
    const mobileFiles = fs.readdirSync(path.join(projectRoot, 'web', 'mobile'));
    for (const file of [...sitePages.map(({ file }) => file), catalog, ...mobileFiles]) {
      fs.copyFileSync(path.join(dist, file), path.join(publicDirectory, file));
    }
    fs.copyFileSync(path.join(dist, 'StokSiap-Beranda.html'), path.join(publicDirectory, 'index.html'));
  }
}

module.exports = { build };
