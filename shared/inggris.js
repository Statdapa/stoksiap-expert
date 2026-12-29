// Pesan berbahasa Inggris diubah ke kalimat Indonesia yang sudah dikenali aturan agen. AI tetap membaca pesan aslinya.
// Bagian yang belum dikenali diterjemahkan per kata, jadi angka, nama, dan larangannya tetap terbaca.
const englishDishes = {
  'nasi rendang': '(?:beef[- ])?rendang(?:[- ]rice)?|nasi rendang',
  'nasi ayam kuning': '(?:turmeric|yellow)[- ]chicken(?:[- ]rice)?|chicken[- ]rice|(?:nasi )?ayam kuning|nasi ayam',
  'nasi tempe orek': '(?:sweet[- ])?tempeh?[- ]rice|sweet[- ]tempeh|nasi tempe(?: orek)?|tempe orek',
  'ayam kecap': '(?:sweet[- ])?soy(?:[- ](?:sauce|glazed))?[- ]chicken|ayam kecap',
  'telur balado': '(?:chill?i|spicy|balado)[- ]eggs?|eggs? balado|telur balado',
  'capcay sayur': '(?:(?:vegetable|veggie)[- ])?stir[- ]?fr(?:y|ies|ied)(?:[- ](?:vegetables?|veggies?))?|cap ?cay(?: sayur)?',
  'risoles sayur': '(?:(?:vegetable|veggie|spring|egg)[- ])?rolls?(?![- ](?:wrappers?|skins?))|risoles(?: sayur)?',
  'perkedel kentang': '(?:potato[- ])?fritters?|potato[- ](?:cakes?|patt(?:y|ies))|perkedel(?: kentang)?',
  'es teh lemon': '(?:iced?[- ])?lemon[- ](?:iced?[- ])?teas?|iced?[- ]teas?|es teh(?: lemon)?'
};
const englishIngredients = {
  'kulit risoles': '(?:(?:vegetable|veggie|spring|egg)[- ])?(?:rolls?[- ])?(?:wrappers?|skins?)|kulit risoles',
  beras: 'rice', 'daging sapi': 'beef', ayam: 'chicken', buncis: '(?:green |string )?beans?', santan: 'coconut(?: milk)?', tempe: 'tempeh?',
  minyak: '(?:(?:cooking|vegetable|frying) )?oil', 'kecap manis': '(?:sweet )?soy(?: sauce)?', telur: 'eggs?', 'sambal dasar': 'chill?i(?:es)?(?: (?:paste|sauce))?|sambal(?: dasar)?',
  wortel: 'carrots?', brokoli: 'broccoli', kentang: 'potato(?:es)?', 'tepung panir': '(?:bread[- ]?)?crumbs|panko', 'teh seduh': '(?:brewed )?tea',
  'sari lemon': 'lemons?(?: juice)?', 'sirup gula': '(?:sugar )?syrup'
};
// "40 rice boxes" menyebut jenisnya saja, jadi agen menanyakan menunya.
const englishNames = Object.entries({ 'nasi kotak': '(?:rice|lunch|meal|food)[- ]?box(?:es)?|box(?:ed)?[- ](?:rice|meals?|lunch(?:es)?)|bento(?: box(?:es)?)?', ...englishDishes, ...englishIngredients });
const englishNamePattern = new RegExp(`\\b(?:${englishNames.map(([, words]) => `(${words})`).join('|')})\\b`, 'g');
const englishDigits = Object.fromEntries([
  ...'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((word, value) => [word, value]),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((word, index) => [word, (index + 2) * 10])
]);

// "Double the chicken" menyebut bahan utama menunya, dan "double everything" berarti semua pesanan.
const englishOrdered = [...Object.keys(englishDishes), 'ayam', 'tempe', 'telur', 'teh seduh', 'daging sapi'].join('|');
const englishWhole = '(?:(?:all|whole|entire|full|complete)(?: of)? )*(?:everything|orders?|dish(?:es)?|menus?|porsi|all)';
const englishTarget = (words) => new RegExp(`^${englishWhole}$`).test(words) ? 'semua pesanan' : words.replace(/, and |, | and /g, ' dan ').replace(/\bteh seduh\b/g, 'teh');

// Penanda seperti {menu} dan {money} membuat pola tetap terbaca. Setiap penanda di sini menghasilkan nilai yang ditangkap.
const englishMarks = {
  menu: `(${Object.keys(englishDishes).join('|')})`,
  dish: `(${englishOrdered})`,
  dishes: `((?:${englishOrdered})(?:(?:, and |, | and )(?:${englishOrdered}))*|${englishWhole})`,
  percent: '(\\d+(?:[.,]\\d+)?) ?(?:%|percent|per cent|pct)',
  item: `(${Object.keys(englishIngredients).join('|')})`,
  items: `((?:${Object.keys(englishIngredients).join('|')})(?:(?:,? and |,? n?or |, )(?:${Object.keys(englishIngredients).join('|')}))*)`,
  supplier: '(pasar pagi|pasar sore|gudang dapur)',
  portions: `(\\d+) porsi (${Object.keys(englishDishes).join('|')})`,
  amount: '([+-]?\\d+(?:[.,]\\d+)?)(?: ?(kg|g|liter|ml|pcs|pieces?|sheets?|units?))?',
  money: '(?:rp)?(\\d+(?:\\.\\d{3})*)',
  cash: 'rp(\\d+(?:\\.\\d{3})*)',
  time: '(\\d{1,2}(?:[:.]\\d{2})?)(?: wib)?'
};
// Potongan pola tanpa nilai yang ditangkap.
const englishPieces = {
  stock: '(?:stock (?:of|for) )?', left: '(?: (?:left|remaining|available|in stock|on hand|in kitchen|anymore|is left|are left))*',
  up: '(?:increase|raise|bump(?: up)?|boost|extend|expand)', down: '(?:decrease|reduce|lower|cut|trim|drop|bring down)',
  under: '(?:at most|up to|max(?:imum)?(?: of)?|(?:no|not) more than|under|below|within|less than|(?:not|nothing) (?:over|above)|no(?:thing)? (?:higher|more) than)',
  same: '(?: (?:as (?:it )?is|same|unchanged|fixed|where it is|alone|constant))?',
  get: '(?:(?:make|get|order|have|want|need|give|do|prepare|cook|serve|set)(?: (?:us|me|it|to))* )?', count: '(?:(?:number|amount|quantity|order|porsi|count) (?:of|for) )?',
  swap: '(?:replace|swap(?: out)?|exchange|switch(?: out)?|change|trade|substitute|convert|turn)(?: (?:all|every|whole|entire|of))*', into: '(?:with|for|to|into|by)',
  be: '(?: (?:order|porsi|count|should|must|needs?|has|have|to|be|get|up|down|by|in|into))*',
  who: '(?:(?:i|we|they|he|she|it|customer|client|guest|buyer|kitchen|there) )?',
  wants: '(?:(?:will|would|is|are|has|have) )*(?:(?:(?:ask|look)(?:s|ed|ing)? for|agree[ds]? (?:to|on)|approve[ds]?|confirm(?:s|ed)?|(?:need|want|like|order|request|get|give|have|make)(?:s|ed)?)(?: (?:us|me|to have|to get|to order))? )?'
};
const englishSource = (source) => source.replace(/\{([a-z]+)\}/g, (_mark, name) => englishMarks[name] ?? englishPieces[name]);
const englishStockUnit = (item) => ({ telur: 'butir', 'kulit risoles': 'lembar', santan: 'liter', minyak: 'liter', 'kecap manis': 'liter', 'teh seduh': 'liter', 'sari lemon': 'liter', 'sirup gula': 'liter' })[item] ?? 'kg';
const englishEach = (items, command) => items.split(/,? and |,? n?or |, /).map(command).join('; ');
const englishEmpty = (items) => englishEach(items, (item) => `catat stok ${item} jadi 0 ${englishStockUnit(item)}`);
const englishUnknown = (items) => englishEach(items, (item) => `stok ${item} belum dicek`);

function englishStock(item, amount, unit) {
  const counted = ['telur', 'kulit risoles'].includes(item);
  if (counted && /^(?:kg|g|liter|ml)$/.test(unit)) return null;
  return `catat stok ${item} jadi ${amount}${counted ? ` ${englishStockUnit(item)}` : /^(?:kg|g|liter|ml)$/.test(unit) ? ` ${unit}` : ''}`;
}

// Setiap aturan mengenali satu maksud utuh: [jenis, pola, kalimat untuk aturan agen].
const englishRules = [
  // Stok yang belum diketahui, habis, atau berjumlah pasti
  ['stock', '{stock}{items}(?: stock)?(?: ?[:=]| [-–])?(?: (?:has|have|is|are|was|were|amount))* (?:not |un)(?:been )?(?:checked|counted|known|confirmed|verified|measured|recorded|sure|certain|clear)', englishUnknown],
  ['stock', '{who}(?:(?:have|has|had|did|do) )?(?:not|never) (?:check(?:ed)?|count(?:ed)?|know|confirm(?:ed)?|verif(?:y|ied)|measured?)(?: how (?:much|many)| if (?:we have|there (?:is|are)))? {stock}{items}(?: stock)?(?: (?:we|i) have| there (?:is|are))?{left}', englishUnknown],
  ['stock', '(?:(?:i|we) (?:am|are) )?(?:not (?:sure|certain)|unsure|no idea)(?: (?:about|of|how (?:much|many)|if (?:we have|there (?:is|are))))? {stock}{items}(?: stock)?(?: (?:we|i) have| there (?:is|are))?{left}', englishUnknown],
  ['stock', '{who}(?:need|have|must) to (?:check|count|verify) {stock}{items}(?: stock)?(?: first)?', englishUnknown],
  ['stock', '{who}(?:(?:am|are|is|have|has|had|all|completely) )*(?:out of|r[au]ns? out of|no|zero|0)(?: more)? {stock}{items}(?: stock)?{left}', englishEmpty],
  ['stock', '{who}(?:do|does|did|is|are) not (?:have )?(?:any )?(?:more )?{stock}{items}(?: stock)?{left}', englishEmpty],
  ['stock', '{stock}{items}(?: stock)?(?: ?[:=]| [-–])?(?: (?:is|are|has|have|was|were|all|completely|been))* (?:out(?: of stock)?|empty|gone|finished|sold out|used up|r[au]ns? out|depleted|none|none left|nothing left|zero|0(?: (?:kg|g|liter|ml|pcs))?)', englishEmpty],
  ['stock', '{who}(?:(?:have|has|had|got|is|are) )*{amount}(?: of)? {item}(?: stock)?{left}', (amount, unit, item) => englishStock(item, amount, unit)],
  ['stock', '{stock}{item}(?: stock)?(?: (?:is|are|has|have|was|were|left|remaining|at|equals?))*(?: ?[:=]| [-–])? {amount}{left}', (item, amount, unit) => englishStock(item, amount, unit)],
  ['stock', '(?:set|update|change|record|correct|adjust|edit|make|put|log|note|enter|save) {stock}{item}(?: stock)?(?: (?:to|at|as|is|=))? {amount}', (item, amount, unit) => englishStock(item, amount, unit)],
  // Perubahan relatif dihitung agen dari stok yang tercatat.
  ['stock', '(?:add|put) {amount}(?: (?:more|extra))?(?: of)? {item} (?:to|in|into) stock', (amount, unit, item) => englishStock(item, amount, unit)?.replace(/^catat (stok .+) jadi /, 'tambah $1 ')],
  ['stock', '(?:remove|take|subtract|use) {amount}(?: of)? {item} (?:from|out of|off) stock', (amount, unit, item) => englishStock(item, amount, unit)?.replace(/^catat (stok .+) jadi /, 'kurangi $1 ')],
  ['stock', '{up} {stock}{item}(?: stock)? by {amount}', (item, amount, unit) => unit && englishStock(item, amount, unit)?.replace(/^catat (stok .+) jadi /, 'tambah $1 ')],
  ['stock', '{down} {stock}{item}(?: stock)? by {amount}', (item, amount, unit) => unit && englishStock(item, amount, unit)?.replace(/^catat (stok .+) jadi /, 'kurangi $1 ')],

  // Kelipatan, setengah, persen, dan penggantian menu dihitung agen dari pesanan yang aktif
  ['portions', '(double|halve)(?: (?:it|them|that|this|those|these))?', (verb) => verb === 'halve' ? 'setengahkan' : 'gandakan'],
  ['portions', '{get}(?:double|twice|2 times)(?: (?:up|on|as many|as much))* {count}{dishes}', (dish) => `gandakan ${englishTarget(dish)}`],
  ['portions', '{who}{wants}(?:(?:make|set|increase|raise|bring|bump|take) )?{dishes}{be} (?:double|twice(?: as (?:many|much))?|2 ?x|2 times(?: (?:as (?:many|much)|more))?)', (dish) => `gandakan ${englishTarget(dish)}`],
  ['portions', '{get}(?:triple|(\\d+) times)(?: (?:as many|as much))? {count}{dishes}', (times = 3, dish) => `${englishTarget(dish)} jadi ${times} kali lipat`],
  ['portions', '(?:(?:make|set|increase|raise|bring|bump|take|multiply) )?{dishes}{be} (?:triple|(\\d+) ?(?:x|times|fold)(?: (?:as (?:many|much)|more))?)', (dish, times = 3) => `${englishTarget(dish)} jadi ${times} kali lipat`],
  ['portions', '{get}(?:halve|half)(?: (?:of|as many|as much))* {count}{dishes}', (dish) => `setengahkan ${englishTarget(dish)}`],
  ['portions', '(?:remove|cancel|drop|delete|cut|skip|take (?:out|off|away)) half(?: of)? {count}{dishes}', (dish) => `setengahkan ${englishTarget(dish)}`],
  ['portions', '{who}{wants}(?:(?:cut|reduce|decrease|lower|slash|bring|drop|make|set|split|divide|trim) )?{count}{dishes}{be} (?:halve|(?:cut in )?half)', (dish) => `setengahkan ${englishTarget(dish)}`],
  ['portions', '{up} {count}{dishes}{be} {percent}', (dish, share) => `tambah ${englishTarget(dish)} ${share}%`],
  ['portions', '{down} {count}{dishes}{be} {percent}', (dish, share) => `kurangi ${englishTarget(dish)} ${share}%`],
  ['portions', '(?:add {percent}(?: (?:more|extra|additional|of|to))*|{get}{percent} (?:more|extra|additional)) {dishes}', (share, other, dish) => `tambah ${englishTarget(dish)} ${share ?? other}%`],
  ['portions', '(?:(?:remove|cut|drop|cancel|subtract|take (?:off|out|away)) {percent}(?: (?:of|from|off))*|{get}{percent} (?:fewer|less)) {dishes}', (share, other, dish) => `kurangi ${englishTarget(dish)} ${share ?? other}%`],
  ['portions', 'substitute (?:(\\d+) porsi )?{dish} for(?: (?:all|every|of))* {dishes}', (count, to, from) => `ganti ${englishTarget(from)} dengan ${count ? `${count} porsi ` : ''}${englishTarget(to)}`],
  ['portions', '(?:(?:use|put|prefer) |{get})(?:(\\d+) porsi )?{dish} (?:instead of|in place of|rather than)(?: (?:all|every|of))* {dishes}', (count, to, from) => `ganti ${englishTarget(from)} dengan ${count ? `${count} porsi ` : ''}${englishTarget(to)}`],
  ['portions', '{swap} {dishes}(?: (?:order|porsi))? {into} (?:all )?(?:(\\d+) porsi )?{dish}(?: instead)?', (from, count, to) => `ganti ${englishTarget(from)} dengan ${count ? `${count} porsi ` : ''}${englishTarget(to)}`],
  ['portions', '{swap} half(?: of)? {dish} {into} {dish}', (from, to) => `ganti setengah ${englishTarget(from)} dengan ${englishTarget(to)}`],
  ['portions', '{swap} (\\d+) porsi {dish} {into} (ayam|tempe|telur|teh seduh|daging sapi)', (count, from, to) => `ganti ${count} porsi ${from} dengan ${englishTarget(to)}`],
  // Pengganti yang tidak dikenal tetap diteruskan supaya agen menanyakan menunya.
  ['portions', '(?:replace|swap(?: out)?|exchange|switch|substitute|trade)(?: (?:all|every|of))* {dishes} (?:with|for|by) ([a-z]+(?: (?!(?:and|but|then|with|plus|for|by|at)\\b)[a-z]+){0,3})', (from, to) => `ganti ${englishTarget(from)} dengan ${to}`],
  ['portions', '(?:replace|swap(?: out)?|exchange|switch(?: out)?|substitute)(?: (?:all|every|of))* {dishes}', (from) => `ganti ${englishTarget(from)}`],
  ['portions', '(?:cancel|clear|empty|delete|remove|reset|scrap)(?: (?:all|out|of))* ((?:whole |entire )?order|everything|all dishes)', () => 'hapus semua pesanan'],
  // Porsi pecahan diteruskan supaya agen meminta bilangan bulat.
  ['portions', '(add|include|remove|reduce|cut|take off)(?: (?:another|extra))? (\\d+[.,]\\d+) porsi {menu}(?: (?:more|fewer))?', (verb, count, menu) => `${/^(?:add|include)$/.test(verb) ? 'tambah' : 'kurangi'} ${count} porsi ${menu}`],
  ['portions', '(?:make|set|change) {menu} to (\\d+[.,]\\d+)(?: porsi)?', (menu, count) => `ubah ${menu} jadi ${count}`],

  // Porsi: penggantian dan jumlah akhir dibaca sebelum tambah atau kurangi
  ['portions', '(?:swap|replace|exchange|switch|change) {portions} (?:for|with|to|into|by) (?:(\\d+) porsi )?{menu}', (count, from, other, to) => `kurangi ${count} porsi ${from}; tambah ${other ?? count} porsi ${to}`],
  ['portions', '(?:change|update|adjust|increase|raise|reduce|decrease|lower|cut) \\d+ porsi {menu} (?:down |up )?to (\\d+)(?: porsi)?', (menu, count) => `ubah ${menu} jadi ${count}`],
  ['portions', '(?:(?:make|change|set)(?: (?:it|that|order))?(?: to)?|total of) {portions}(?: (?:instead(?: of \\d+(?: porsi)?)?|total))?', (count, menu) => `ubah ${menu} jadi ${count}`],
  ['portions', '{who}{wants}{portions} (?:instead(?: of \\d+(?: porsi)?)?|rather than \\d+(?: porsi)?|(?:and )?not \\d+(?: porsi)?|total)', (count, menu) => `ubah ${menu} jadi ${count}`],
  ['portions', '(?:increase|raise|bump(?: up)?|boost|reduce|decrease|lower|cut|drop|trim|take|change|set|update|make|adjust|bring|ubah)(?: (?:number|amount|order|porsi) (?:of|for))? {menu}(?: (?:order|count|porsi|down|up))*(?: from \\d+(?: porsi)?)?(?: (?:down |up )?(?:to|at|=|into|jadi|menjadi)) (\\d+)(?: porsi)?', (menu, count) => `ubah ${menu} jadi ${count}`],
  ['portions', '(?:make|set) {menu} (\\d+)(?: porsi)?', (menu, count) => `ubah ${menu} jadi ${count}`],
  ['portions', '{menu}(?: (?:order|count|porsi))?(?: ?[:=]| (?:should be|must be|(?:(?:goes?|change|reduce|increase|cut|drop) )?(?:(?:down|up) )?to|is|becomes?|will be))+ (\\d+)(?: porsi)?(?: total)?', (menu, count) => `ubah ${menu} jadi ${count}`],
  ['portions', '(?:increase|raise|bump(?: up)?|boost)(?: (?:number|amount|order|porsi) (?:of|for))? {menu}(?: (?:order|count|porsi))? by (\\d+)(?: porsi)?', (menu, count) => `tambah ${count} porsi ${menu}`],
  ['portions', '(?:decrease|reduce|cut|lower)(?: (?:number|amount|order|porsi) (?:of|for))? {menu}(?: (?:order|count|porsi))? by (\\d+)(?: porsi)?', (menu, count) => `kurangi ${count} porsi ${menu}`],
  ['portions', '\\+ ?{portions}', (count, menu) => `tambah ${count} porsi ${menu}`],
  ['portions', '- ?{portions}', (count, menu) => `kurangi ${count} porsi ${menu}`],
  ['portions', '(?:add|include|put in|throw in|append|plus|tambah(?:kan)?)(?: (?:in|another|extra|additional|to order))* {portions}(?: (?:more|to order|on top))*', (count, menu) => `tambah ${count} porsi ${menu}`],
  ['portions', '{who}{wants}(?:another|extra|additional) {portions}(?: more)?', (count, menu) => `tambah ${count} porsi ${menu}`],
  ['portions', '{who}{wants}{portions} more', (count, menu) => `tambah ${count} porsi ${menu}`],
  ['portions', '(?:remove|reduce|cut|drop|subtract|take (?:off|away|out)|minus|delete|decrease|cancel|deduct|kurangi|kurangkan)(?: (?:by|another))? {portions}(?: (?:from order|less|fewer|more))*', (count, menu) => `kurangi ${count} porsi ${menu}`],
  ['portions', 'take {portions} (?:off|out|away)(?: (?:of )?order)?', (count, menu) => `kurangi ${count} porsi ${menu}`],
  ['portions', '{who}{wants}{portions} fewer', (count, menu) => `kurangi ${count} porsi ${menu}`],
  ['portions', '(?:everything|all(?: (?:of it|dishes|porsi))?|whole order) (?:is|are|was|were|be|becomes?|became|(?:turns?|changes?) (?:in)?to) {dish}(?: instead)?', (dish) => `ganti semua pesanan dengan ${englishTarget(dish)}`],
  ['portions', '(?:cancel(?: all)?|scrap|drop|batalkan|get rid of|(?:remove|delete|drop|take out|cut) (?:all|every))(?: of)? {menu}(?: (?:order|orders|porsi|entirely|completely|altogether|from order))*', (menu) => `batalkan ${menu}`],
  ['portions', '(?:add|include|increase|raise|bump up|tambah(?:kan)?)(?: (?:some|few|several|more|extra|couple|of|additional|another|porsi))* {menu}(?: (?:order|porsi|more|to order))*', (menu) => `tambah ${menu}`],
  ['portions', '(?:remove|reduce|cut|drop|delete|take out|decrease|lower|kurangi)(?: (?:some|few|several|of|couple|porsi))* {menu}(?: (?:order|orders|porsi|bit|little|from order))*', (menu) => `kurangi ${menu}`],

  // Pemasok
  ['supplier', '(?:(?:it )?(?:turns out|looks like|seems)(?: that)? )?{supplier}(?: (?:has|have|is|was|suddenly|completely|been|does|did|can|will|be|marked as))* (?:r[au]n(?:s|ning)? out|sold out|s(?:old|ells?|elling) out|out|no stock|unavailable|not available|closed|not open|empty|not have (?:any )?stock|not (?:deliver|supply)|no longer available)(?: of (?:stock|everything|supplies|goods|ingredients))?(?: (?:today|anymore))?', (name) => `${name} kehabisan stok`],
  ['supplier', 'mark {supplier} as (?:sold out|unavailable|out of stock|closed|empty|out)', (name) => `${name} kehabisan stok`],
  ['restock', '{supplier}(?: (?:is|was|will|did|does|has|decided|be|been))* (?:not|no longer|never)(?: (?:be|been|going to|to))* (?:clos(?:e|ed|ing)|shut(?:ting)?(?: down)?)(?: (?:after all|anymore|any more|today|tomorrow))*', (name) => `${name} tersedia lagi`],
  ['restock', '{supplier}(?: (?:has|have|is|was|been|got|can|will|now|just|finally))* (?:back(?: in stock)?|available|restocked|re-?open(?:ed)?|open|(?:in )?stock again|in stock|deliver|supply)(?: (?:again|now|after all|today|tomorrow))*', (name) => `${name} tersedia lagi`],
  ['exclude', '(?:remove|exclude|drop|skip|leave out|take out|avoid|ignore|do not (?:use|buy from|order from|choose|pick)|without) {supplier}(?: (?:from|off|in) (?:options?|list|plan|suppliers?|choices|draft|opsi pemasok))?', (name) => `keluarkan ${name} dari opsi`],
  ['option', '(?:use|choose|pick|go with|go for|switch to|select|take|try|prefer|(?:buy|order)(?: (?:it|everything|them|all))? from|change(?: supplier)? to)(?: (?:supplier|option|offer))? {supplier}(?:(?:,| and| &| \\+|, and| with) {supplier})?(?: (?:option|offer|plan|instead(?: of (?:pasar pagi|pasar sore|gudang dapur))?))*', (first, second) => `pakai opsi ${first}${second ? ` dan ${second}` : ''}`],
  ['option', '(?:use|take|choose|pick|select|go with|go for|want|prefer|get|have|switch to|try|change to) (opsi (?:\\d|gabungan|termurah|satunya))(?: (?:instead|then))?', (option) => `pakai ${option}`],
  ['priority', '(?:prioriti[sz]e|focus on|optimi[sz]e for|give priority to|priority is|prefer) (?:cheapest|cheaper|low(?:er|est)?|costs?|prices?|savings?)(?: \\w+)?', () => 'utamakan biaya termurah'],
  ['priority', '(?:prioriti[sz]e|focus on|optimi[sz]e for|give priority to|priority is|prefer) (?:earliest|earlier|early|fast(?:er|est)?|soonest|quick(?:er|est)?|speed|arrival|deliver(?:y|ies)|time)(?: \\w+)?', () => 'utamakan tiba paling cepat'],

  // Anggaran. Batas uang tanpa kata "budget" ditandai amount supaya bisa menjadi jawaban singkat.
  ['keep', '(?:keep|leave|maintain|hold|respect|stick to|stay (?:within|in|on|under)|within|in|under|on|same|current|with)(?: (?:same|current|existing|original))*(?: (?:budget|limits?))(?: and (?:deadline|limits?))?{same}', () => 'jangan ubah anggaran'],
  ['keep', 'budget(?: and deadline)? (?:(?:stays?|remains?|is|are|must stay|should stay) (?:as (?:it )?is|same|unchanged|fixed|constant)|(?:does|do|must|should|can|will) not (?:change|increase|go up))', () => 'jangan ubah anggaran'],
  ['keep', '(?:(?:do|must|should|can|will) not|never|without) (?:change|touch(?:ing)?|raise|increase|adjust(?:ing)?|modify(?:ing)?|alter(?:ing)?|update|lower|exceed(?:ing)?|go(?:ing)? over) budget', () => 'jangan ubah anggaran'],
  ['keep', '(?:keep|leave|maintain|hold|respect|same|current)(?: (?:same|current|existing))? deadline{same}|(?:do not|never|without) (?:change|move|miss(?:ing)?|extend|touch(?:ing)?|adjust(?:ing)?) deadline|deadline (?:stays?|remains?|is) (?:same|unchanged|fixed)', () => 'jangan ubah batas tiba'],
  ['budget', '(double|halve) budget|(?:cut|reduce|decrease|lower|slash) budget (?:in|by|to) (half)', (verb) => verb === 'double' ? 'gandakan anggaran' : 'setengahkan anggaran'],
  ['budget', '{up} budget(?: up)? by {percent}', (share) => `naikkan anggaran ${share}%`],
  ['budget', '{down} budget(?: down)? by {percent}', (share) => `turunkan anggaran ${share}%`],
  ['budget', '{up} budget(?: up)? by {money}', (value) => `naikkan anggaran sebesar rp${value}`],
  ['budget', '{down} budget(?: down)? by {money}', (value) => `turunkan anggaran sebesar rp${value}`],
  ['budget', 'add(?: (?:another|extra|additional))? {money}(?: (?:more|extra))? to budget', (value) => `tambah anggaran sebesar rp${value}`],
  ['budget', '(?:take|remove|subtract|cut|deduct) {money} (?:from|off|out of) budget', (value) => `kurangi anggaran sebesar rp${value}`],
  ['budget', '{up} budget(?: from rp[\\d.]+)?(?: up)? to {money}', (value) => `naikkan anggaran menjadi rp${value}`],
  ['budget', '{down} budget(?: from rp[\\d.]+)?(?: down)? to {money}', (value) => `turunkan anggaran menjadi rp${value}`],
  ['budget', '{up} budget(?: {money})?', (value) => `naikkan anggaran${value ? ` rp${value}` : ''}`],
  ['budget', '{down} budget(?: {money})?', (value) => `turunkan anggaran${value ? ` rp${value}` : ''}`],
  ['budget', '(?:(?:set|change|update|make|adjust|fix|put|keep|cap|limit|use) )?budget(?: from rp[\\d.]+)?(?: (?:is|was|were|has been|of|(?:(?:goes?|went|change|move|raise|increase|lower|reduce|decrease|cut|drop) )?(?:(?:up|down) )?to|at|as|max|maximum|will be|would be|should be|stays?|remains?|limit|=|{under}))*(?: ?[:=])? {money}(?: (?:max(?:imum)?|at most|or less|tops|total))*', (value) => `anggaran maksimal rp${value}`],
  ['budget', '{who}(?:have )?{cash}(?: (?:max(?:imum)?|total))* budget(?: max(?:imum)?)?', (value) => `anggaran maksimal rp${value}`],
  ['amount', '{who}(?:(?:can|could|will|want to|have to|must|should|do) )*(?:spend |pay |use )?{under} {cash}(?: (?:max(?:imum)?|total))*', (value) => `anggaran maksimal rp${value}`],
  ['amount', '(?:{who}|(?:budget|total(?: cost)?|costs?|price|spending|shopping|everything) )(?:(?:can|could|will|must|should|do|does|may) )*not (?:(?:want|plan|need|let|allow) (?:(?:to|it|them|total|costs?|budget|spending|shopping|us|me) )*)?(?:(?:spend|pay|cost|use|be) (?:more than|over|above)|exceed|go (?:over|above|beyond)|pass) {cash}', (value) => `anggaran maksimal rp${value}`],
  ['amount', '(?:keep|make sure|ensure|stay)(?: (?:it|total|costs?|price|spending|everything|plan|order|shopping|is|stays?|at|to|remains?))* (?:{under}|at) {cash}', (value) => `anggaran maksimal rp${value}`],
  ['amount', '(?:max(?:imum)?|limit|cap|ceiling|most (?:i|we) can (?:spend|pay))(?: (?:is|of|at))*(?: ?[:=])? {cash}', (value) => `anggaran maksimal rp${value}`],
  ['amount', '{who}have {cash}(?: (?:to spend|for (?:this|shopping|ingredients)|available))*', (value) => `anggaran maksimal rp${value}`],
  ['amount', '{cash}(?: (?:max(?:imum)?|at most|or less|tops|or under|only))?', (value) => `anggaran maksimal rp${value}`],

  // Batas tiba. Jam tanpa kata "deadline" ditandai clock dengan alasan yang sama. Pergeseran relatif membuat agen menanyakan jamnya.
  ['deadline', '(?:(?:push|move|extend|delay|postpone|shift|bring|pull|change) )?deadline(?: (?:back|forward|up|out|by|is))* (\\d+ ?(?:minutes?|mins?|hours?|hrs?))(?: (?:later|earlier|more))?', (shift) => `batas tiba ${shift}`],
  ['deadline', '(?:(?:all(?: of)?|every|each) )?(?:ingredients?|items?|goods|supplies|groceries|everything|deliver(?:y|ies)|shipments?|it|they|them|orders?|purchases?|suppliers?|shopping|food)(?: (?:must|should|needs?|has|have|will|can|is|are|to|all|be))* (?:arrives?|arriving|comes?|delivered|here|there|ready|get here|in|received|due)(?: (?:here|in kitchen|at kitchen|to us))?(?: (?:by|before|at|(?:no|not) later than|latest|until))+(?: latest)?(?: at)? {time}(?: (?:at )?latest)?', (time) => `batas tiba ${time}`],
  ['deadline', '(?:(?:set|move|change|extend|push|shift|update|postpone|delay|bring|make|adjust|pull) )?(?:arrival |delivery )?(?:deadline|arrival time|delivery time|arrival|delivery)(?: from \\d{1,2}(?:[:.]\\d{2})?(?: wib)?)?(?: (?:is|to|at|by|for|before|back|forward|up|earlier|later|will be|would be|should be|change to|of|=|(?:no|not) later than|latest|until|was|were))*(?: ?[:=])? {time}(?: (?:at )?latest)?', (time) => `batas tiba ${time}`],
  ['clock', '(?:{who}(?:(?:must|should|needs? to|has to|have to) )?(?:deliver(?:ed)?|arrives?|arriving|to arrive|needed|need|have|get|ready|here|it)(?: (?:it|them|everything|ingredients|here|delivered|ready))* )?(?:by|before|at|(?:no|not) later than|latest(?: by| at)?|until) {time}(?: (?:at )?latest)?', (time) => `batas tiba ${time}`],
  ['clock', '(\\d{1,2}[:.]\\d{2})(?: wib)?(?: (?:at )?latest)?', (time) => `batas tiba ${time}`],
  // "Don't arrive later than 8 am" dan "it can't be after 8 am" menyebut batas tiba, bukan larangan.
  ['clock', '(?:{who}|(?:(?:all|every|each) )?(?:ingredients?|items?|goods|supplies|groceries|everything|deliver(?:y|ies)|shipments?|they|orders?|shopping|food) )(?:(?:can|could|will|would|must|should|do|does|may|is|are) )*not (?:(?:to|be|get|let|allow|want|it|them|everything|ingredients|all) )*(?:(?:arrives?|arriving|comes?|deliver(?:ed|y)?|here|in|received|due) )*(?:(?:any )?later than|after|past) {time}', (time) => `batas tiba ${time}`],
  ['deadline', '{time} (?:arrival |delivery )?(?:deadline|arrival|delivery)', (time) => `batas tiba ${time}`],

  // Susun ulang. "Find another supplier" setelah pemasok habis juga berarti menyusun ulang.
  ['alternative', '(?:find|look for|search for|get|pick|choose|suggest|recommend|show|switch to|use|try|need|want)(?: (?:me|us))? (?:(?:another|other|different|alternative|new|replacement|backup|next best) (?:suppliers?|vendors?|sellers?|options?|opsi)|(?:replacement|backup|alternative|substitute|backup plan))(?: (?:instead|for (?:me|us|this)))*', () => 'ada pemasok lain?'],
  ['replan', '(?:re-?plan|re-?calculate|re-?compute|redo|rebuild|rework|refresh|recheck)(?: (?:shopping|purchase|whole|it|everything|plan|list|draft|costs?|calculation|numbers|again|order|needs))*(?: (?:within|with|using|under|in|on|keep|and keep|while keep(?:ing)?)(?: (?:same|current|existing|original|new|updated))* (?:limits?|budget|constraints?|conditions?|deadline|numbers|stock)(?: and (?:deadline|budget|limits?))?)?', () => 'susun ulang rencana dengan batas yang sama'],
  ['replan', '(?:update|revise|make|create|build|find|draft|prepare|adjust|generate|suggest|propose|give|come up with)(?: (?:me|us|new|another|fresh|updated|replacement|alternative|shopping|purchase|whole))* (?:plan|list|draft)(?: again)?(?: (?:within|with|using|under|in)(?: (?:same|current|existing|original))* (?:limits?|budget|constraints?|deadline)(?: and (?:deadline|budget|limits?))?)?', () => 'susun ulang rencana dengan batas yang sama'],
  ['check', '(?:check|verify|review) stock(?: for (?:this )?order)?|(?:check|verify|review) (?:order|plan|draft|numbers|calculations?|everything)(?: again)?|(?:calculate|compute|work out|figure out)(?: (?:ingredients?|needs|shopping|shortages?|requirements?|what (?:we|i) need(?: to buy)?|for|this|order|all|needed))+', () => 'hitung kebutuhan']
].map(([kind, source, command]) => [kind, new RegExp(`^(?:${englishSource(source)})$`), command]);
const englishOrder = ['portions', 'stock', 'supplier', 'restock', 'exclude', 'option', 'priority', 'budget', 'amount', 'deadline', 'clock'];

// Jawaban singkat untuk pertanyaan agen
const englishReplies = [
  [/^(?:yes|yeah|yep|yup|sure|ok|okay|right|correct)$/, 'ya'],
  [/^(?:no|nope|nah)$/, 'tidak'],
  [/^(?:(?:it|they|we|i|there|that|stock) )?(?:(?:is|are|have|has|am|got|all|completely|just) )*(?:none|nothing|empty|out|out of (?:stock|it|them)|gone|finished|sold out|used up|r[au]ns? out|no stock|no more)(?: (?:left|remaining|at all|in stock|available|anymore|of it))*$/, 'habis'],
  [/^(?:we |i |there )?(?:do|does|did|is|are) not (?:have )?any(?: (?:left|more|of it|in stock|at all))*$/, 'habis'],
  [/^(?:(?:i|we|it|they|that|stock) )?(?:(?:have|has|is|are|was|were|did|do|still) )*not(?: (?:been|yet|checked|check|counted|count|known|measured|verified|it|them))+$/, 'belum dicek'],
  [/^(?:unchecked|unknown|uncounted)$/, 'belum dicek'],
  [/^(?:never ?mind|forget (?:it|that|about (?:it|that))|cancel (?:that|it)|leave it(?: as (?:it )?is)?|no changes?)(?: (?:please|then|thanks))?$/, 'nggak jadi'],
  [/^(?:(?:i|we) )?(?:(?:am|are|really|honestly|do|have) )*(?:not (?:know|sure|certain)|no idea|no clue|unsure)(?: (?:yet|about (?:it|that|this)|how (?:much|many)|it is|(?:we|i) have|there (?:is|are)|is left|are left|amount|number|stock|the))*$/, 'belum tahu'],
  [/^(?:some|a few|few|several|a couple|a bit|a little)$/, 'beberapa'],
  [/^(?:(?:we|i|there) )?(?:(?:have|has|is|are|got|still) )*(?:plenty|lots|loads|tons|a lot)(?: (?:of (?:it|them|stock)|left|in stock|available))*$/, 'banyak'],
  [/^(?:remove |cancel |take out )?(?:all|everything)(?: (?:of (?:them|it)|portions?))?$/, 'semua'],
  [/^(?:thanks?|thank you|thx|cheers)(?: (?:you|a lot|so much|very much|again))*$/, 'terima kasih'],
  [/^(?:hi|hello|hey|hiya|good (?:morning|afternoon|evening|day))(?: (?:there|stoksiap|agent|team|everyone|all))*$/, 'halo'],
  [/^(?:help|help me|who are you|what (?:can|do) you do(?: for (?:me|us))?|(?:what|how) can you help(?: (?:me|us))?(?: with)?|can you help(?: (?:me|us))?)$/, 'bisa bantu apa?']
];

// Terjemahan per kata untuk pertanyaan dan bagian pesan yang belum dikenali
const englishWords = [
  ['(?:this|that|current|chosen|selected) (?:one|option|supplier|offer|choice|vendor)', 'pemasok ini'],
  ['how much (?:is|are|does|do|would|will)(?: (?:price|cost|pack) of)? {item}(?: packs?)?(?: cost)?(?= (?:at|from|in) {supplier})', 'berapa harga $1'],
  ['how (?:much|many) {item}(?: stock)?(?: (?:do|does|did) (?:we|i|you|kitchen) have| (?:is|are) (?:there|left|available|in stock|in kitchen))?{left}(?= ?$)', 'berapa stok $1'],
  ['how many(?: porsi of)? {menu}', 'berapa porsi $1'],
  ['what(?: is| goes)? (?:in|into|inside) {menu}', 'apa bahan $1'],
  ['(?:what|which) (?:dish(?:es)?|menus?|menu items?|foods?|meals?)\\b(?!.*\\b(?:should|cut|reduce|remove|drop|lower|raise|costs?|expensive|cheap\\w*|total|most|least)\\b).*|what is on menu|(?:list|show)(?: me)?(?: all)? (?:dishes|menus?|menu items?)', 'menu apa saja'],
  ['(?:what|how) about {supplier}', 'bagaimana opsi pemasok $1'],
  ['what (?:do|should|must) (?:we|i) (?:need|have)?(?: to)? ?(?:buy|purchase|order)|what is (?:left to buy|missing|short)', 'apa bahan yang perlu dibeli'],
  ['(?:which|what) (?:option|supplier|one)s?(?: (?:do|would|should|is))?(?: (?:you|we|i))? (?:recommend(?:ed)?|suggest(?:ed)?|better|best|choose|pick)', 'rekomendasi pemasok mana'],
  ['(?:make|get|find|do)(?: (?:it|this|something|anything|one))? cheaper|(?:any|something|anything) cheaper', 'opsi lain lebih murah'],
  ['(?:any(?:thing)? )?(?:cheaper|better|faster|earlier|less expensive)(?: (?:options?|choices?|suppliers?|plans?|offers?|alternatives?|ones?))', 'opsi lain'],
  ['(?:another|other|different|alternative|any other|more|any) (?:suppliers?|vendors?|sellers?|stores?)', 'pemasok lain'],
  ['suppliers?|vendors?|sellers?|stores?', 'pemasok'],
  ['(?:another|other|different|alternative|any other|more) (?:options?|choices?|plans?|offers?)|alternatives?', 'opsi lain'],
  ['options|choices|offers', 'opsi pemasok'], ['option|choice|offer', 'opsi'],
  ['(?:arrival|delivery) (?:time|schedule)', 'jadwal tiba'], ['(?:delivery|shipping)(?: (?:fee|cost|charge|price)s?)?', 'ongkir'], ['deadline', 'batas tiba'],
  ['(?:on|in) time', 'tepat waktu'], ['today', 'hari ini'], ['market price', 'harga pasar hari ini'], ['live|real[- ]time', 'live'],
  ['(?:purchase|buy(?:ing)?) (?:quantity|amount)|(?:quantity|amount) (?:to buy|bought|purchased)', 'jumlah beli'], ['to buy|shopping list', 'dibeli'],
  ['pack(?:age)?s?(?: sizes?)?', 'kemasan'], ['shortages?|short', 'kekurangan'], ['ingredients?', 'bahan'], ['recipes?', 'resep'], ['per (?:porsi|serving|box)(?: of)?|(?:for|in) (?:one|1|each) porsi(?: of)?', 'per porsi'],
  ['budget (?:is )?left|(?:left|remaining) (?:in|of|from) budget|remaining budget', 'sisa anggaran'], ['budget', 'anggaran'], ['stock', 'stok'], ['orders?', 'pesanan'],
  ['cheapest|least expensive', 'termurah'], ['cheaper|less expensive', 'lebih murah'], ['expensive|costly|pricey', 'mahal'], ['costs?|spending', 'biaya'], ['prices?', 'harga'],
  ['arrives?|arriving|arrival|delivered|come', 'tiba'], ['drafts?', 'draf'], ['plans?', 'rencana'], ['sold out|out of stock|r[au]ns? out(?: of stock)?|unavailable', 'habis'], ['available|availability', 'tersedia'],
  ['contacts?(?: (?:details|info(?:rmation)?|number))?|phone(?: number)?|whatsapp(?: number)?', 'kontak'], ['address', 'alamat'], ['website', 'situs'],
  ['tax(?:es)?|vat', 'pajak'], ['calories?', 'kalori'], ['nutrition(?:al)?(?: (?:info(?:rmation)?|facts?|values?))?', 'informasi gizi'], ['allerg\\w+', 'alergen'], ['certifi\\w+|halal', 'sertifikasi'],
  ['what if', 'bagaimana kalau'], ['how come|why', 'kenapa'], ['what time', 'jam berapa'], ['how (?:much|many)', 'berapa'], ['how (?:do|does|can|to|would|should)|(?:how|what) about|how', 'bagaimana'],
  ['when', 'kapan'], ['where', 'di mana'], ['which (?:one|option|supplier|offer)s?', 'pemasok mana'], ['which', 'mana'], ['who', 'siapa'], ['what(?: (?:is|are|was))?', 'apa'],
  ['explain|tell (?:me|us)(?: (?:more )?about)?|describe|clarify|show (?:me|us)|walk me through|compare', 'jelaskan'], ['(?:is|are) there|do (?:you|we) have', 'ada'],
  ['if|suppose|supposing|assuming', 'kalau'], ['between (\\d+) and (\\d+)', '$1 sampai $2'], ['or', 'atau'], ['and', 'dan'], ['but', 'tapi'], ['then', 'lalu'], ['with', 'dengan'], ['maybe|perhaps|probably', 'mungkin'],
  ['double', 'gandakan'], ['triple', 'jadikan 3 kali lipat'], ['halve|cut in half', 'setengahkan'], ['half', 'setengah'], ['instead of', 'sebagai ganti'],
  ['add|include', 'tambah'], ['remove|reduce|subtract|decrease|cut', 'kurangi'], ['cancel|scrap|delete', 'batalkan'], ['raise|increase', 'naikkan'], ['lower', 'turunkan'],
  ['change|set|update|adjust|make', 'ubah'], ['replace|swap', 'ganti'], ['choose|pick|select', 'pilih'], ['use', 'pakai'], ['take', 'ambil'], ['exclude|leave out', 'keluarkan'],
  ['mark', 'tandai'], ['record|note', 'catat'], ['move|shift|extend|postpone', 'geser'], ['re-?plan|rebuild|redo|re-?calculate', 'hitung ulang'], ['calculate|compute', 'hitung'], ['check', 'cek'],
  ['prioriti[sz]e', 'utamakan'], ['max(?:imum)?', 'maksimal'], ['left|remaining', 'sisa']
].map(([source, words]) => [new RegExp(`\\b(?:${englishSource(source)})(?!\\w)`, 'g'), words]);
const englishChangeVerb = 'double|triple|halve|half|substitute|exchange|trade|multiply|clear|add|include|remove|reduce|cancel|increase|decrease|raise|lower|change|set|update|make|move|extend|cut|drop|delete|replace|swap|use|choose|pick|take|select|mark|record|note|exclude|skip|re-?plan|re-?calculate|rebuild|redo|check|calculate|postpone|push|shift|bring|put|keep|switch|go with|prioriti[sz]e|adjust|order|buy|touch|build|create';

function englishLiteral(text, asking) {
  let result = text.replace(/(?<![\w.])(\d+(?:[.,]\d+)?) to (?=\d)/g, '$1 sampai ').replace(new RegExp(englishSource('\\b{menu} to (?=\\d)'), 'g'), '$1 jadi ');
  if (asking) {
    // Larangan di dalam pertanyaan bukan perintah, dan "why … if …" bukan pengandaian.
    result = result.replace(/\b(?:do not|never|not)\b/g, 'tidak').replace(/\b(?:enough|sufficient)\b/g, /^why\b/.test(text) ? 'memadai' : 'cukup');
    if (/^why\b/.test(text)) {
      result = result.replace(/\bif\b/g, 'padahal');
    }
  } else {
    result = result.replace(/\b(?:no need|(?:do|does|did) not (?:need|have)|not necessary) to\b/g, 'tidak perlu')
      .replace(new RegExp(`\\b(?:(?:do|can|will|should|must|would|could|did) not|not|never|no more|no|stop|avoid|without|hold off(?: on)?|refrain from|forget(?: about)?)(?: \\w+){0,2}? (?=(?:${englishChangeVerb})\\b)`, 'g'), 'jangan ')
      .replace(/\b(?:do|does|did) not (?:want|need|like|order)\b/g, 'tidak perlu').replace(/\b((?:i|we|they|it|there|customer) (?:do|does|did)) not\b/g, '$1 tidak')
      .replace(/\b(?:do not|never|stop|avoid|hold off)\b/g, 'jangan').replace(/\bnot (?=(?:rp)?\d)/g, 'bukan ').replace(/\bnot\b/g, 'tidak').replace(/\b(?:enough|sufficient)\b/g, 'cukup');
  }
  for (const [pattern, words] of englishWords) result = result.replace(pattern, words);
  if (asking) {
    // Pertanyaan yang hanya menyebut nama pemasok tetap dibahas sebagai pertanyaan pemasok.
    const names = [...result.matchAll(new RegExp(englishSource('{supplier}'), 'g'))].map(([name]) => name);
    if (new Set(names).size > 1 && /\b(?:cheaper|faster|better|difference|than|versus|vs|or|and|compare)\b/.test(text)) return 'jelaskan opsi pemasok';
    if (names.length && !/\b(?:pemasok|opsi|harga|stok|kemasan|ongkir|tiba|habis|tersedia|kontak|alamat|situs|out|removed?|excluded?|closed|gone)\b/.test(result)) result = result.replace(names[0], `pemasok ${names[0]}`);
  }
  return result.replace(/^(?:is|are|was|were|does|do|did|will|would|can|could|should|has|have)\b/, 'apakah').replace(/\s+/g, ' ').trim();
}

function englishClause(text, previous) {
  const clause = text.replace(/^(?:(?:and|but|then|so|while|plus|with)\s+|[\s,]+)+/, '').replace(/[\s,.!]+$/, '');
  for (const [kind, pattern, command] of englishRules) {
    const match = pattern.exec(clause);
    const words = match && command(...match.slice(1));
    if (words) return { kind, text: words };
  }
  // "Add 20 rolls and 5 rendang" meneruskan perintah sebelumnya.
  const verb = previous?.kind === 'portions' && /^\d+ porsi [a-z ]+$/.test(clause) && /^(tambah|kurangi) \d/.exec(previous.text)?.[1];
  if (verb) return { kind: 'portions', text: `${verb} ${clause}` };
  // "Add 20 rolls, not 10" hanya menegaskan angka yang sudah disebut.
  return englishOrder.includes(previous?.kind) && /\d/.test(previous.text) && /^not (?:rp)?\d[\d.,:]*(?: (?:porsi(?: [a-z ]+)?|kg|g|liter|ml))?$/.test(clause) ? { kind: 'contrast', text: '' } : null;
}

// Potongan terpanjang yang dikenali didahulukan. Sisanya disimpan sebagai teks tanpa jenis.
function englishParts(text) {
  const cuts = [0, ...Array.from(text.matchAll(/,\s+| (?=(?:and|but|then|while|plus|with|within|without|under|below|by|before|for|at|arriving|so)\b)/g), ({ index }) => index), text.length];
  const parts = [];
  for (let start = 0; start < cuts.length - 1;) {
    let end = Math.min(cuts.length - 1, start + 6);
    let known = null;
    while (end > start && !(known = englishClause(text.slice(cuts[start], cuts[end]), parts.at(-1)))) end--;
    const words = known ? '' : text.slice(cuts[start], cuts[start + 1]);
    if (known) parts.push(known);
    else if (parts.length && !parts.at(-1).kind) parts.at(-1).text += words;
    else if (/\w/.test(words)) parts.push({ kind: '', text: words.replace(/^[\s,]+/, '') });
    start = known ? end : start + 1;
  }
  return parts;
}

// "We got extra guests, so add 5 rolls for them" disisakan "add 5 rolls". Alasan yang menyebut menu, bahan, batas, angka lain, atau larangan tetap dibaca.
const englishCrowd = '(?:guests?|people|persons?|attendees|visitors|participants|friends|kids|children|colleagues|employees|staff|customers?|clients?)';
const englishPeople = new RegExp(`\\b\\d+ (?:(?:more|extra|additional|new|other) )?${englishCrowd}\\b`, 'g');
const englishPlanTerms = new RegExp(`\\b(?:${Object.keys({ ...englishDishes, ...englishIngredients }).join('|')}|pasar pagi|pasar sore|gudang dapur|porsi|opsi|stock|budget|deadline|suppliers?|not|no|never|without|except|only|if|unless|when|until|till|instead|or|but|rather|than|wants?|needs?|like|requests?|asks?|asked|(?:${englishChangeVerb}) (?:it|them|that|this|those|these|everything|all|orders?|half|one))\\b`);
const englishReasonClause = new RegExp(`^(?:(?:and|well|because|since|as|given(?: that)?|looks like|turns out)\\s+)*(?:there (?:is|are|will|was|were|has|have)\\b|(?:we|i|they|he|she|it)\\b|(?:(?:some|more|extra|additional|few|new|other|many|\\d+)\\s+)*${englishCrowd}\\b|(?:event|party|meeting|office|boss|team|family)\\b)`);

function englishBackground(text) {
  const rest = text.replace(englishPeople, ' ');
  return /[a-z]/.test(text) && !/\d/.test(rest) && !englishPlanTerms.test(rest);
}
const englishReasonTail = (text) => {
  const tail = [...text.matchAll(/,?\s+(?:because(?: of)?|since|as|due to|thanks to|in case|so(?: that)?|given(?: that)?|in order to|to(?= (?:keep|make|be|avoid|help|please|cover|serve|feed|match|satisfy)\b)|for)(?=\s)/g)]
    .find(({ 0: marker, index }) => englishBackground(text.slice(index + marker.length)));
  return tail ? text.slice(0, tail.index) : text;
};

function englishWithoutReason(text) {
  const whole = englishParts(text);
  if (whole.every(({ kind }) => kind)) return whole;
  const head = [...text.matchAll(/,\s+(?:(?:so|then|and)\s+)*|\s+so\s+/g)].reverse().find(({ index }) => englishReasonClause.test(text.slice(0, index)) && englishBackground(text.slice(0, index)));
  const core = englishReasonTail(head ? text.slice(head.index + head[0].length).replace(englishRequest, '') : text);
  const parts = core === text ? [] : englishParts(core);
  return parts.length && parts.every(({ kind }) => kind) ? parts : whole;
}

const englishAsking = /^(?:why|what|how|when|where|which|who|is|are|was|were|do(?! not)|does|did|will|would|can|could|should|may|has|if|suppose|assuming|explain|tell|describe|clarify|show|compare|list)\b/;
const englishRequest = new RegExp(`^(?:(?:can|could|would|will|do) you(?: mind)?|(?:can|could|may) (?:we|i)|is it possible to|(?:(?:customer|client|guest|buyer|they|he|she|we|i)(?: (?:has|have|had|will|would|must|should))*(?: (?:want|like|need|wish|decide|request|ask|plan|approve|agree|confirm)(?:s|ed|d)?)?(?: (?:us|me|you))?(?: (?:to|for|that|on))?)|let us|go ahead and|help me(?: to)?) (?=(?:${englishChangeVerb})\\b)`);
const englishWeighing = /\b(?:afford|within|fit|enough|sufficient|possible|feasible|on time|in time|cover|exceed|over budget|ok|okay|should)\b/;
const englishTail = '(?: (?:be|is))?(?: (?:enough|ok|okay|fine|sufficient|possible|feasible|affordable|fit|work|allowed|cover it))?(?: (?:(?:within|in|under|for|with|on|into|over) )?(?:same |current |existing )?(?:budget|limits?|time|deadline|order|everything))*';
const englishConditions = [
  [/^(?:is|would|will) it (?:be )?(?:possible|ok|okay|alright|fine|feasible|doable)(?: for (?:us|me|you))? (?:to|if (?:i|we|you)) (.+)$/, ['portions', 'budget', 'amount', 'deadline', 'clock']],
  [/^(?:what|how)(?: happens| would happen| about)? if (.+)$/], [/^(?:if|suppose|supposing|assuming|with)(?: that)? (.+)$/], [/^.+? (?:if|when|assuming) (.+)$/],
  [/^(?:can|could|will|would) (?:you|we|i|it|this|that|everything) (?:do|make|get|buy|manage|keep|fit|stay|work|be done|arrive|be here)(?: (?:it|this|that|everything|all))?(?: (?:for|with|within))? (.+)$/, ['amount', 'budget', 'deadline', 'clock']],
  [/^(?:what|how) about (.+)$/], [/^(?:how much|what) (?:will|would|does|is) .*?(?:to|with|for|at) (.+)$/],
  [new RegExp(`^(?:is|are|will|would|does|do|can|could|should|may)(?: (?:we|i|it))?(?: be able to)?(?: afford(?: to)?)?(?: to)? (.+?)${englishTail}$`), ['portions', 'amount', 'deadline', 'clock']]
];

// Pengandaian dihitung agen pada salinan rencana, jadi hanya perubahan yang dikenali seluruhnya yang dipakai.
function englishCondition(question) {
  if (/^why\b/.test(question)) return null;
  for (const [pattern, kinds] of englishConditions) {
    const found = pattern.exec(question)?.[1];
    if (!found) continue;
    const total = /^(?:what|how) about /.test(question) && new RegExp(englishSource('^{portions}$')).exec(found);
    if (total) return [{ kind: 'portions', text: `ubah ${total[2]} jadi ${total[1]}` }];
    const allowed = kinds && !englishWeighing.test(question) ? kinds : ['portions', 'stock', 'supplier', 'exclude', 'budget', 'amount', 'deadline', 'clock'];
    // "If X, how much is the total" dipotong dari belakang sampai sisanya berupa kondisi yang utuh.
    const ends = [found.length, ...Array.from(found.matchAll(/,? (?:then )?(?=(?:can|could|will|would|is|are|does|do|how|what|which|when)\b)/g), ({ index }) => index).reverse()];
    for (const end of ends) {
      const condition = found.slice(0, end).replace(englishRequest, '').replace(new RegExp(`(^|\\band )(?:we|i|they) (?=(?:${englishChangeVerb})\\b)`, 'g'), '$1');
      const parts = englishParts(condition).filter(({ kind }) => kind !== 'keep');
      if (parts.length && parts.every(({ kind }) => allowed.includes(kind))) return parts;
    }
  }
  return null;
}

const englishSimulated = (parts) => `bagaimana kalau ${parts.map(({ text }) => text.replace(/^catat (stok .+) jadi /, '$1 ').replace(/^(ubah .+ jadi \d+)$/, '$1 porsi').replaceAll('; catat stok', ' dan stok').replace(/^keluarkan (.+) dari opsi$/, '$1 kehabisan stok')
  .replace(/^batalkan (.+)$/, 'ubah $1 jadi 0 porsi').replaceAll('; ', ' dan ')).join(' dan ')}?`;

// Angka, jam, uang, dan nama lebih dulu disamakan penulisannya.
function englishBasics(message) {
  const money = (match, digits, scale = '') => {
    const whole = digits.replace(/(?<=[.,]\d{3})[.,]\d{2}$/, '');
    const value = (/^\d{1,3}(?:[.,]\d{3})+$/.test(whole) ? Number(whole.replace(/[.,]/g, '')) : Number(whole.replace(',', '.'))) * (/^(?:m|j)/.test(scale) ? 1000000 : scale ? 1000 : 1);
    return Number.isInteger(value) ? `rp${String(value).replace(/\B(?=(\d{3})+$)/g, '.')}` : match;
  };
  const units = 'kg|kgs|kilos?|kilograms?|g|grams?|l|lit(?:er|re)s?';
  const words = Object.keys(englishDigits).join('|');
  const hours = Object.keys(englishDigits).slice(1, 13).join('|');
  const hourOf = (value) => englishDigits[value.toLowerCase()] ?? Number(value);
  let text = message.replace(/(\d*) ?([¼½¾])/g, (_match, whole, part) => ` ${Number(whole) + { '¼': 0.25, '½': 0.5, '¾': 0.75 }[part]}`)
    .normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[‘’`´]/g, "'").replace(/[“”"]/g, '')
    .replace(new RegExp(`\\b(half past|quarter past|quarter to) (${hours}|1[0-2]|[1-9])\\b`, 'gi'), (_match, part, hour) => /to$/i.test(part) ? `${(hourOf(hour) + 11) % 12 || 12}:45` : `${hourOf(hour)}:${/^half/i.test(part) ? 30 : 15}`)
    .replace(new RegExp(`\\b(${hours})(?:[- ](fifteen|thirty|forty[- ]five))?(?=\\s*(?:o'?\\s?clock|[ap]\\.?\\s?m|in the (?:morning|afternoon|evening))\\b)`, 'gi'), (_match, hour, minute) => `${hourOf(hour)}${minute ? `:${{ f: 15, t: 30 }[/^forty/i.test(minute) ? '' : minute[0].toLowerCase()] ?? 45}` : ''}`)
    .replace(/\b(\d{1,2})(?:\s?[:.]\s?([0-5]\d))?\s*(?:o'?\s?clock\s*)?(?:(a|p)\.?\s?m\b\.?|(?:in the|tomorrow|this) (morning|afternoon|evening)\b)/gi, (match, hour, minute, half, part, offset, whole) => {
      if (Number(hour) < 1 || Number(hour) > 12) return match;
      const start = Number(hour) % 12 + (/^p/i.test(half ?? '') || /^(?:afternoon|evening)$/i.test(part ?? '') ? 12 : 0);
      // Titik pada "a.m." juga bisa menutup kalimat.
      const closes = match.endsWith('.') && /^\s+(?!WIB\b)[A-Z]/.test(whole.slice(offset + match.length));
      return `${String(start).padStart(2, '0')}:${minute ?? '00'}${closes ? '.' : ''}`;
    }).toLowerCase().replace(/\b(\d{1,2})(?:[:.]([0-5]\d))?\s*o'?\s?clock\b/g, (_match, hour, minute) => `${hour}:${minute ?? '00'}`).replace(/\b(?:12 )?(?:noon|midday)\b/g, '12:00').replace(/\bmidnight\b/g, '00:00').replace(/\s&\s/g, ' and ').replace(/(?<=[a-z]),(?=\S)/g, ', ').replace(/\b(\d+) ?[x×] (?=(?:the|my|our|as many|number|amount)\b)/g, '$1 times ').replace(/\b(\d+) ?[x×](?= ?[a-z])/g, '$1');
  for (const [pattern, words] of [
    [/\bcan(?:'t|not|t)\b/g, 'can not'], [/\bwo(?:n't|nt)\b/g, 'will not'], [/n't\b/g, ' not'], [/\b(do|does|did|is|are|was|were|have|has|could|would|should)nt\b/g, '$1 not'], [/'re\b/g, ' are'], [/\bi'm\b/g, 'i am'],
    [/'ve\b/g, ' have'], [/'ll\b/g, ' will'], [/'d\b/g, ' would'], [/\blet's\b/g, 'let us'], [/\b(it|that|what|there|here|where|how|who|when)'s\b/g, '$1 is'], [/'s\b/g, ''],
    [/[$€£] ?(\d[\d.,]*)|\b(\d[\d.,]*) ?(?:dollars?|usd|euros?)\b/g, '$1$2 dolar'], [/\bhalf (?:a )?dozen\b/g, '6'], [/\ba (?=(?:hundred|thousand|dozen)\b)/g, 'one ']
  ]) text = text.replace(pattern, words);
  text = text.replace(/\b(?:(\d+) )?(\d+) ?[/\u2044] ?(\d+)(?= ?(?:kg|kilo|g\b|gram|l\b|lit))/g, (_match, whole, part, base) => String(Math.round((Number(whole ?? 0) + part / base) * 1000) / 1000))
    .replace(new RegExp(`\\b(${words}|\\d+) and (?:a|one) half(?= (?:${units})\\b)`, 'g'), (_match, count) => String((englishDigits[count] ?? Number(count)) + 0.5))
    .replace(new RegExp(`\\bthree[- ]quarters(?: of)?(?: an?)?(?= (?:${units})\\b)`, 'g'), '0.75').replace(new RegExp(`\\b(?:a )?half(?: of)?(?: an?)?(?= (?:${units})\\b)`, 'g'), '0.5')
    .replace(new RegExp(`\\b(?:a )?quarter(?: of)?(?: an?)?(?= (?:${units})\\b)`, 'g'), '0.25').replace(new RegExp(`\\ban?(?= (?:${units})\\b)`, 'g'), '1')
    .replace(new RegExp(`\\b(${words}|\\d+) dozen(?: of)?\\b`, 'g'), (_match, count) => String((englishDigits[count] ?? Number(count)) * 12))
    .replace(englishNamePattern, (...match) => englishNames[match.slice(1, englishNames.length + 1).findIndex(Boolean)][0])
    .replace(new RegExp(`\\b(?:${words})(?:[- ](?:hundred|thousand)(?: and(?= (?:${words})\\b))?|[- ](?:${words}))*\\b`, 'g'), (match) => {
      if (match === 'one') return match;
      let total = 0;
      let part = 0;
      for (const word of match.split(/[- ]/)) {
        if (word === 'hundred') part = (part || 1) * 100;
        else if (word === 'thousand') { total += (part || 1) * 1000; part = 0; }
        else if (word !== 'and') part += englishDigits[word];
      }
      return String(total + part);
    })
    .replace(new RegExp(englishSource(`\\bone(?= (?:(?:more|extra) )?(?:portions?|servings?|box|pieces?|pcs|sheets?|${units}|{menu}|{item})\\b)|^one(?=[.!]?$)`), 'g'), '1')
    .replace(/\bhalf (?:of )?(?:a )?million\b/g, '500k').replace(/\ba million\b/g, '1 million').replace(/\b(?:more or less|give or take) (?=(?:rp ?)?\d)/g, 'about ')
    .replace(/\b(?:rp|idr)\.? ?(\d+(?:[.,]\d+)*)(?: ?(k|thousand|ribu|rb|million|mil|m|juta|jt)\b)?(?: ?(?:rupiahs?|idr)\b)?(?:,-)?/g, money)
    .replace(/(?<![\w.,])(\d+(?:[.,]\d+)*) ?(k|thousand|million|mil)\b(?: ?(?:rupiahs?|idr)\b)?/g, money).replace(/(?<![\w.,])(\d+(?:[.,]\d+)*) ?()(?:rupiahs?|idr)\b/g, money)
    // "1,000 g" adalah seribu gram. "1,250 kg" bisa berarti 1,25 kg, jadi dibiarkan bertitik supaya agen meminta angka pasti.
    .replace(/(?<![\w.,])([1-9]\d{0,2}(?:,\d{3})+)(?![\d.,]*\d)( ?(?:kg|kilo|l\b|lit))?/g, (match, digits, unit) => unit ? match.replaceAll(',', '.') : digits.replaceAll(',', ''));
  return text.replace(/(\d) ?(?:kilogram(?:me)?s?|kilos?|kgs?)\b/g, '$1 kg').replace(/(\d) ?(?:gram(?:me)?s?|gr|g)\b/g, '$1 g')
    .replace(/(\d) ?(?:millilit(?:er|re)s?|mls?)\b/g, '$1 ml').replace(/(\d) ?(?:lit(?:er|re)s?|ltrs?|l)\b/g, '$1 liter').replace(/[^\S\n]+/g, ' ').trim();
}

const englishPhrases = /\b(?:the|and|of|is|are|to|for|by|add|remove|reduce|cancel|change|set|stock|what|how|why|we|have|please|not)\b/i;
const indonesianPhrases = /\b(?:tambah(?:kan)?|kurangi|ubah|batalkan|stok|anggaran|berapa|kenapa|bagaimana|apa|apakah|batas tiba|tenggat|porsi|pemasok|belum|habis|jangan|pakai|yang|dan)\b/i;

// Pembuka seperti "Good news," atau "I heard" tidak mengubah isi perintahnya.
const englishOpening = /^(?:(?:oh(?: no)?|sorry|update|fyi|heads up|by the way|btw|(?:good|great|bad) news)(?: from (?:the )?(?:market|supplier|kitchen))?\s*[,:!.-]+\s*|(?:unfortunately|apparently|luckily)[,\s]+|(?:i|we) (?:just )?(?:heard|found out|learned)(?: that)? )+(?=\S)/;

const englishGreeting = /^(?:(?:hi|hello|hey|hiya|good (?:morning|afternoon|evening|day)|dear)(?: (?:there|stoksiap|agent|team|all|everyone))*|ok(?:ay)?|alright|great|perfect|sure|yes)\s*[,.!:]+\s*(?=\S)/;

// "Can you plan 40 rice boxes for tomorrow?" adalah permintaan, bukan pertanyaan.
const englishPlanning = new RegExp(`^(?:(?:hi|hello|hey|ok|okay)[, ]+(?:there[, ]+)?)?(?:can|could|would|will) you (?:please |kindly )?(?:help (?:me |us )?(?:to |with )?)?(?:plan|prepare|arrange|organi[sz]e|calculate|work out|figure out|sort out|set up)(?: (?:the )?(?:shopping|ingredients|purchase|an? order|a plan|catering))?(?: (?:for|of))? (?=(?:about |around )?(?:\\d|${Object.keys(englishDigits).join('|')}))(.+?)\\s*\\?+\\s*$`, 'i');

// Balasan panjang untuk pertanyaan agen diringkas menjadi jawabannya: "I have 60,000 to spend" menjadi Rp60.000, "just estimate it" menjadi belum dicek.
const englishReplyFill = 'i we they it that this there is are be been have has got can could will would should must need needs to do does did not no nothing never than about around roughly probably maybe say let us for on in at all everything my our so ok okay well then'.split(' ');
const englishReplyWords = {
  budget: { value: /(?<![\d.,:])(?:rp ?)?\d[\d.]*\d(?![\d.,:]*\d)/g, past: /\b(?:over|above|beyond|more|exceed|pass)\b/,
    words: 'over above beyond more exceed pass under below within less most max maximum up limit cap spend pay afford use keep stay go going budget total spending cost shopping ingredients bahan available of as'.split(' ') },
  deadline: { value: /(?<![\d.,:])\d{1,2}[:.]\d{2}(?![\d.,:]*\d)/g, past: /\b(?:later|after|past|over)\b/,
    words: 'later after past over before by latest until arrive arrives arriving arrival delivered delivery deadline time ready get kitchen dapur ingredients bahan wib morning tomorrow'.split(' ') }
};
// "60k is fine" menyetujui angkanya. "Is 60k enough" menanyakannya.
const englishAgrees = /\b(?:fine|good|great|perfect|enough|works?|sounds?|plenty|sufficient|suffice|ideal(?:ly)?|if possible|preferably|sharp|tops|make|call|just|go|with)\b/g;
const englishUnchecked = /\b(?:estimat\w*|guess|approximat\w*|ballpark|skip)\b|\b(?:check|count|look|measure|weigh|find out|see)\b.*\b(?:later|tomorrow|first|tonight|soon|in bit|in minute|in moment)\b|\b(?:assume|suppose|pretend|treat|count|say)\b.*(?:\b(?:0|none|nothing|empty|no|out|gone|habis|kosong)\b)/;

// Anggaran atau batas tiba yang disebut tanpa kata perintah. Saat yang ditanyakan hal lain, hanya rupiah dan jam yang jelas yang dibaca.
function englishLimitReply(text, kind, asked) {
  const words = englishReplyWords[kind];
  const [value, ...more] = text.match(words.value) ?? [];
  const agreed = value ? text.replace(value, ' ') : '';
  const rest = agreed.replace(englishAgrees, ' ');
  if (/\b(?:fine|good|great|enough|works?|plenty|suffic\w+)\b/.test(agreed) && /^(?:is|are|will|would|does|do|did|should|can|could|what|if)\b/.test(text)) return '';
  // "Not under 60k" dan "over 60k" menyebut batas bawah, jadi tidak dibaca sebagai anggaran maksimal.
  if (!value || more.length || /\d/.test(rest) || !(rest.match(/[a-z]+/g) ?? []).every((word) => englishReplyFill.includes(word) || words.words.includes(word))) return '';
  if (words.past.test(rest) !== /\b(?:not|no|nothing|never)\b/.test(rest)) return '';
  if (kind === 'deadline') return asked ? value : value.includes(':') ? `batas tiba ${value}` : '';
  const amount = Number(value.replace(/\D/g, ''));
  if (amount < 1000) return '';
  return asked ? `rp${amount}` : /rp/.test(value) || /\b(?:spend|budget|pay|afford)\b/.test(rest) ? `anggaran maksimal rp${amount}` : '';
}

function englishShortReply(text, awaiting) {
  if (awaiting.kind === 'portions') return /^(?:(?:for|only|say|maybe|probably|add|another) )*(\d+)(?: (?:more|extra|people|guests?|persons?|pax|pieces?|pcs|plates?|porsi))*[.!]*$/.exec(text)?.[1] ?? '';
  if (text.length > 90 || /[;\n$€£%]|[-+]\s*(?:rp ?)?\d/.test(text)) return '';
  if (awaiting.kind === 'stock' && englishUnchecked.test(text) && !/[1-9]/.test(text) && !/^(?:why|what|how|which|who|when|where|is|are|does|do|did)\b/.test(text)) return 'belum dicek';
  if (text.includes('?')) return '';
  return ['budget', 'deadline'].map((kind) => englishLimitReply(text, kind, kind === awaiting.kind)).find(Boolean) ?? '';
}

function englishToCommand(message, awaiting = null) {
  const planned = englishPlanning.exec(message);
  if (planned) return englishToCommand(`plan ${planned[1]}`, awaiting);
  // Pesan berbahasa Indonesia tetap diterima apa adanya di tampilan Inggris.
  if (indonesianPhrases.test(message) && !englishPhrases.test(message)) return message;
  const basics = englishBasics(message);
  const bare = basics.replace(/[\s.!?]+$/, '');
  const reply = englishReplies.find(([pattern]) => pattern.test(bare) || pattern.test(bare.replace(englishGreeting, '')));
  if (reply) return reply[1];
  const count = /^(?:(add|remove|reduce|cancel)(?: by)? )?(\d+)(?: (?:more|extra|fewer|less|portions?|servings?|boxes|box|of (?:them|those)))*[.!]?$/.exec(englishReasonTail(basics));
  if (count) return `${count[1] ? `${count[1] === 'add' ? 'tambah' : 'kurangi'} ` : ''}${count[2]}`;
  const box = 'portions?|servings?|boxes|box|plates?|pieces?|pcs|units?|glass(?:es)?|cups?|meals?|sets?|packs?';
  const text = basics.replace(englishGreeting, '').replace(englishOpening, '')
    .replace(/(?<=\S)[\s,.!]+(?:thanks|thank you|thx|cheers)(?: (?:a lot|so much|very much|in advance|again))*[.!]*$/, '')
    .replace(/^(?:thanks|thank you)(?: (?:a lot|so much|very much|again))*\s*[,.!]+\s*(?=\S)/, '')
    .replace(/\bdouble[- ]?check(?:ed|ing)?\b/g, 'check').replace(/\boption one\b/g, 'opsi 1').replace(/\b(?:option|choice|alternative|plan)(?: number| no\.?)? ?#?(\d)\b/g, 'opsi $1')
    .replace(/\b(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th) (?:option|choice|one|plan|alternative|offer)\b/g, (_match, rank) => `opsi ${Number.parseInt(rank, 10) || ['first', 'second', 'third', 'fourth', 'fifth'].indexOf(rank) + 1}`)
    .replace(/\b(?:combined|combo|combination|split|mixed) (?:option|choice|one|plan|suppliers?|order|offer)\b/g, 'opsi gabungan').replace(/\bthe other (?:option|choice|one)\b/g, 'opsi satunya')
    // "The budget goes from 50k to 60k" cukup dibaca dari angka tujuannya.
    .replace(/\b(?:goes|went|go|going|gone|moves?|moved|drop(?:s|ped)?|rose|rises?|jump(?:s|ed)?|fell|falls?|changes?|changed) from (?:rp ?)?\d[\d.,:]*(?: ?(?:kg|kilos?|g|grams?|l|liters?|litres?|ml|a\.?m\.?|p\.?m\.?|wib|portions?|rupiah))? to (?=(?:rp ?)?\d)/g, 'is now ')
    .replace(/\b(?:cheapest|least expensive) (?:option|choice|one|plan)\b/g, 'opsi termurah').replace(/^(?:the )?(opsi \d),? please(?=[.!]?$)/, 'use $1')
    // "For a lunch event at noon" adalah jam acaranya, bukan jam bahan tiba.
    // "Guests arrive at noon" juga jam acaranya.
    .replace(/\b(?:guests?|clients?|customers?|attendees|visitors|people) (?:(?:will|would|are|is|should|start|begin|to|all) )*(?:arriv(?:e|es|ing)|com(?:e|es|ing)|eat(?:ing)?|get(?:s|ting)? (?:here|there)|pick(?:s|ing)? (?:it|them) up)(?: (?:here|there|tomorrow))* (?:at|by|from|around|before) (?=\d{1,2}(?::\d{2})?\b)/g, ' acara jam ')
    .replace(/\b(?:(?:for|to|at|and|with) )?(?:be )?(?:(?:the|this|that|our|my|an?|office|tomorrow|today|team|company|school|birthday|client) )*(lunch|dinner|breakfast|meeting|event|party|wedding|reception|seminar|workshop|gathering|conference|ceremony|celebration|serve[ds]?|serving|eat(?:ing|en)?)(?: (?:event|party|meeting|reception|tomorrow|today|session|break|is|starts?|starting|begins?|which|that|it|them|food))* (?:at|from|around) (?=\d{1,2}(?::\d{2})?\b)/g, (_match, kind) => ` ${{ lunch: 'makan siang', dinner: 'makan malam', breakfast: 'sarapan' }[kind] ?? 'acara'} jam `)
    .replace(/\bfor (?:(?:the|this|that|our|my|an?|office|tomorrow|today) )*(?:meeting|event|lunch|dinner|breakfast|party|office|customer|client|order|guests?|tomorrow)\b/g, '')
    .replace(/\b(?:please|pls|kindly|just|only|actually|basically|also|really|still|already|right now|now|at the moment|currently|so far|for now|by the way|btw|fyi|yet|at all|tomorrow)\b,?/g, '')
    .replace(/\b(?:as well|too)(?=\s*(?:[,.;!?]|$))/g, '').replace(/(?<!\b(?:what|how) )\b(?:about|around|roughly|approximately|exactly) (?=(?:rp)?\d)/g, '').replace(/\b(?:the|my|our|your|their|an?)\b/g, '')
    .replace(/\b(add|remov|reduc|cancell?|increas|decreas|rais|lower|chang|replac|swapp|mov|extend|exclud|includ|updat|dropp|order|doubl|tripl|halv|switch|substitut|exchang)(?:ing|ed)\b|\b(us|mak|tak|cutt|sett|keep)ing\b/g, (_match, stem, base) => ({
      remov: 'remove', reduc: 'reduce', cancell: 'cancel', increas: 'increase', decreas: 'decrease', rais: 'raise', chang: 'change', replac: 'replace', swapp: 'swap', mov: 'move', exclud: 'exclude', includ: 'include',
      doubl: 'double', tripl: 'triple', halv: 'halve', substitut: 'substitute', exchang: 'exchange', updat: 'update', dropp: 'drop', us: 'use', mak: 'make', tak: 'take', cutt: 'cut', sett: 'set' })[stem ?? base] ?? stem ?? base)
    .replace(/\b(?:customer|client|guest|buyer|they|he|she) (?:(?:has|have) )?(?:called|says?|said|wrote|messaged|texted|emailed|told (?:us|me)|informed (?:us|me)|(?:change|update|revised?)\s+order)(?: (?:that|and said|to say|in))*\s*[:,-]?\s+/g, '')
    .replace(/(^|[\n.;]\s*)(?:(?:order|customer|client|new|latest|last[- ]minute) )*(?:changes?|updates?|revisions?|requests?|notes?|messages?)\s*:\s*/g, '$1')
    .replace(/\b(?:kitchen |current )?(?:inventory|stocks?)(?: levels?)?\b/g, 'stock').replace(/\s+/g, (space) => space.includes('\n') ? '\n' : ' ')
    .replace(/\b(?:(?:arrival|delivery|latest) )*(?:deadline|cut-?off(?: time)?|time limit)\b|\blatest arrival(?: time)?\b/g, 'deadline')
    .replace(/\b(?:(?:max(?:imum)?|total|shopping|overall|new|spending|cost) )*budget(?: (?:limit|cap|ceiling))?\b|\b(?:spending|cost) (?:limit|cap)\b/g, 'budget')
    .replace(new RegExp(englishSource(`(\\d+)((?: (?:more|extra|additional|fewer|less|${box}|of))*) {menu}((?: (?:more|extra|additional|fewer|less|${box}))*)(?!\\w)`), 'g'), (_match, amount, before, menu, after) => {
      const words = `${before} ${after}`;
      return `${amount} porsi ${menu}${/fewer|less/.test(words) ? ' fewer' : /more|extra|additional/.test(words) ? ' more' : ''}`;
    }).replace(new RegExp(englishSource(`{menu} (?:${box})(?!\\w)`), 'g'), '$1').replace(new RegExp(`\\b(?:portions?|servings?)\\b`, 'g'), 'porsi').replace(/ +(?=[,.;!?\n]|$)/g, '').trim();

  if (awaiting?.kind === 'stock') {
    // "We have 250 grams" menjawab pertanyaan stok tanpa mengulang nama bahan.
    const answer = new RegExp(englishSource('^(?:(?:(?:i|we) )?(?:have )?(?:checked|counted|weighed|measured|looked)(?: (?:it|them))?[,.:]? (?:and )?)?(?:(?:(?:i|we) (?:think|believe|guess)|looks like|maybe|probably)(?: that)? )?{who}(?:(?:have|has|had|got|is|are) )*{amount}(?: of (?:it|them|that))?{left}$')).exec(text.replace(/[\s.!]+$/, ''));
    const { factor, base } = pantry[awaiting.ingredient];
    if (answer) return `${answer[1]}${/^(?:kg|g|liter|ml)$/.test(answer[2]) ? ` ${answer[2]}` : factor === 1 ? ` ${base}` : ''}`;
  }
  // "In the morning" menjawab "Do you mean 7:00 a.m. or 7:00 p.m.?"
  if (awaiting?.hour) {
    const half = /^(?:(?:in|at|the|it|is|i mean|we mean|of course) )*(?:(a\.?m\.?|morning)|(p\.?m\.?|afternoon|evening|night))[.!]*$/.exec(text.toLowerCase());
    if (half) return half[1] ? 'pagi' : 'malam';
  }
  const short = awaiting ? englishShortReply(text, awaiting) : '';
  if (short) return short;
  if (awaiting?.kind === 'budget') {
    const answer = /^(?:(?:it|that|we|i|they|there|maybe|probably|say|let us say) (?:(?:is|have|has|got|can|will|would|should|be|spend) )*)?(\d{3,})(?: (?:max(?:imum)?|at most|or less|total|tops))*[.!]*$/.exec(text);
    if (answer) return answer[1];
  }
  const parts = [];
  const wondering = /^(?:(?:i|we) (?:(?:would|will) )?(?:want|like|need) to (?:know|see|understand|ask)(?: (?:about|if|whether))?|(?:i|we) (?:am|are|was) (?:wondering|curious)(?: (?:about|if|whether))?|(?:can|could|would) you (?:tell|show) (?:me|us)|do you know) (?=\w)/;
  for (const sentence of text.split(/(?<=[.!?])\s+|\s*[;\n]\s*|,\s+(?=(?:is|are|will|would|does|can) (?:it|that|this)\b)/).map((part) => part.trim()).filter((part) => /\w/.test(part))) {
    const words = sentence.replace(/[\s.!?]+$/, '');
    const body = words.replace(wondering, '');
    // "We need to check the carrots" menyatakan stok, bukan menyuruh agen mengecek.
    const request = englishClause(body) ? body : body.replace(englishRequest, '');
    if (!sentence.endsWith('?') && words === body && !(englishAsking.test(body) && request === body)) {
      // "Add 5 rolls if the budget allows" dihitung sebagai pengandaian, bukan langsung diterapkan.
      const depends = /^(.+?),? (?:(?:only )?if|as long as|provided|unless) (?:(?:it|budget|we|that|there|they|this) )?(?:.*\b(?:budget|allows?|possible|fits?|afford|enough|time|exceeds?|over|cheaper)\b.*)$/.exec(request);
      const wanted = depends ? englishParts(depends[1]) : [];
      if (wanted.length && wanted.every(({ kind }) => englishOrder.includes(kind))) parts.push(...wanted.map((part) => ({ ...part, simulated: true })));
      else parts.push(...englishWithoutReason(request));
      continue;
    }
    const asked = request !== body && !englishWeighing.test(body) ? englishParts(request) : [];
    if (asked.length && asked.every(({ kind }) => kind)) { parts.push(...asked); continue; }
    const condition = englishCondition(body);
    parts.push(...(condition?.map((part) => ({ ...part, simulated: true })) ?? [{ kind: 'question', text: body }]));
  }

  // "Is that enough?" setelah sebuah perubahan berarti menghitung perubahan itu sebagai pengandaian.
  for (let index = parts.length - 1; index >= 0; index--) if (parts[index].kind === 'contrast') parts.splice(index, 1);
  const known = parts.filter(({ kind }) => englishOrder.includes(kind));
  const weighing = parts.findIndex(({ kind, text: words }) => kind === 'question' && new RegExp(`^(?:is|are|will|would|does|do|can)(?: (?:it|that|this|budget|total|plan|everything))?${englishTail}$`).test(words));
  if (known.length && (parts.some(({ simulated }) => simulated) || weighing >= 0) && known.length === parts.length - (weighing >= 0 ? 1 : 0)) return englishSimulated(known);
  if (parts.some(({ kind }) => kind === 'question')) return parts.map(({ kind, text: words }) => kind === 'question' ? `${englishLiteral(words, true)}?` : kind ? words : englishLiteral(words, false)).join('. ');

  const [first] = parts;
  if (awaiting && parts.length === 1) {
    if (first.kind === 'amount' && awaiting.kind === 'budget') return first.text.replace('anggaran maksimal ', '');
    if (first.kind === 'clock' && awaiting.kind === 'deadline') return first.text.replace('batas tiba ', '');
    const answer = first.kind === 'stock' && awaiting.kind === 'stock' && new RegExp(`^(?:catat )?stok ${pantry[awaiting.ingredient].name.toLowerCase()} (?:jadi )?([^;]+)$`).exec(first.text);
    if (answer) return answer[1];
  }
  // Kalimat latar seperti "We got extra guests." tidak menghalangi perintah di kalimat lain.
  const loose = parts.filter(({ kind, text: words }) => !kind && !(known.length && englishReasonClause.test(words) && englishBackground(words))).map(({ text: words }) => englishLiteral(words, false));
  if (!known.length && !loose.length && parts.some(({ kind }) => kind === 'alternative')) return 'ada pemasok lain?';
  const commands = [...known.sort((a, b) => englishOrder.indexOf(a.kind) - englishOrder.indexOf(b.kind)).map(({ text: words }) => words), ...loose];
  // Anggaran dan batas tiba memang tidak berubah tanpa angka baru, jadi "keep the budget" hanya penting saat berdiri sendiri.
  if (!known.length) commands.push(...parts.filter(({ kind }) => kind === 'keep').map(({ text: words }) => words));
  if (!commands.length) return parts.some(({ kind }) => ['check', 'replan'].includes(kind)) ? 'hitung kebutuhan' : text || message;
  return commands.join('; ') + (parts.some(({ kind }) => ['replan', 'alternative'].includes(kind)) ? '. susun ulang rencana dengan batas yang sama' : '');
}
