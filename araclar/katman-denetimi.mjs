/**
 * Katman denetimi. Çalışan sunucuya şirket kullanıcısı olarak bağlanır ve
 * her ucun cevabında aracı katmanına ait iz var mı diye bakar. Sızıntı
 * sessiz olur: kimse hata vermez, sadece görülmemesi gereken rakam görünür.
 *
 * Kullanım:  node araclar/katman-denetimi.mjs [http://127.0.0.1:7311]
 */
const B = process.argv[2] || 'http://127.0.0.1:7311';

const UCLAR = [
  '/api/ben', '/api/gosterge', '/api/musteri', '/api/musteri/1', '/api/musteri/2',
  '/api/rapor/marj', '/api/sevk-bekleyen', '/api/sevk-bekleyen?katman=ARACI',
  '/api/sevkiyat', '/api/sevkiyat?katman=ARACI',
  '/api/tahsilat', '/api/tahsilat?katman=ARACI',
  '/api/teklif', '/api/teklif?katman=ARACI',
  '/api/tedarik-deger', '/api/tedarik-deger?katman=ARACI',
  '/api/personel', '/api/takip', '/api/teklif-silinen',
];

const izler = [
  ['aracı katmanı', /"katman"\s*:\s*"ARACI"/],
  ['aracı kullanıcısı', /"rol"\s*:\s*"ARACI"|"Aracı Kullanıcısı"|"(kullanici|silen)"\s*:\s*"araci"/],
  ['aracı teklif no', /"teklif_no"\s*:\s*"[^"]*-B"/],
  ['aracı sevkiyat no', /"sevkiyat_no"\s*:\s*"[^"]*-A-SEV/],
];

let cerez = '';
async function iste(yol, secenek = {}) {
  const c = await fetch(B + yol, {
    ...secenek,
    headers: { 'Content-Type': 'application/json', ...(cerez ? { cookie: cerez } : {}) },
  });
  const set = c.headers.get('set-cookie');
  if (set) cerez = set.split(';')[0];
  return { durum: c.status, metin: await c.text() };
}

const g = await iste('/api/giris', { method: 'POST', body: JSON.stringify({ kod: 'yonetici', pin: process.env.VORTEX_PIN_SIRKET || '1111' }) });
if (g.durum !== 200) { console.error('Şirket kullanıcısıyla giriş yapılamadı:', g.metin); process.exit(1); }

let kirli = 0;
for (const u of UCLAR) {
  const c = await iste(u);
  const bulgu = izler.filter(([, kalip]) => kalip.test(c.metin)).map(([ad]) => ad);
  if (bulgu.length) kirli++;
  console.log(`${bulgu.length ? 'SIZINTI ' : 'temiz   '} ${u}${bulgu.length ? '  -> ' + bulgu.join(', ') : ''}`);
}

/* Kayıp da sızıntı kadar sessizdir: ad gizleme bir kez "araci" anahtarını
   "sirket"e çevirip göstergenin şirket özetini ezdi (6db35b5). Beklenen
   alanlar duruyor mu bakılır. */
const beklenen = async (etiket, kisitliOlabilir = false) => {
  const c = await iste('/api/gosterge');
  let j = {}; try { j = JSON.parse(c.metin); } catch {}
  // Ciro yetkisi kapalı rol (ofis) bilerek {kisitli:true} alır
  const ok = c.durum === 200 && ((kisitliOlabilir && j.kisitli === true)
    || (j.sirket && typeof j.sirket.ciro === 'number' && 'araci' in j && j.durumDagilimi));
  if (!ok) kirli++;
  console.log(`${ok ? 'tam     ' : 'EKSIK!! '} /api/gosterge alanları (${etiket})`);
};
await beklenen('şirket');

/* Aracı kayıtlarına doğrudan erişim de engellenmeli. Şirket kullanıcısı
   aracı kaydını listeleyemediği için id'ler dışarıdan verilir:
     node araclar/katman-denetimi.mjs --araci-teklif=5 --araci-sevkiyat=4
   Verilmezse bu denetim atlanır; aracı katmanı kullanılmayan kurulumda
   kontrol edilecek kayıt yoktur. */
const idAl = (ad) => {
  const a = process.argv.find((x) => x.startsWith(`--${ad}=`));
  return a ? Number(a.split('=')[1]) : null;
};
const araciTeklif = idAl('araci-teklif');
const araciSevkiyat = idAl('araci-sevkiyat');

const yazma = [
  ['aracı teklifini aç', araciTeklif && `/api/teklif/${araciTeklif}`, 'GET'],
  ['aracı sevkiyatını sil', araciSevkiyat && `/api/sevkiyat/${araciSevkiyat}`, 'DELETE'],
].filter(([, yol]) => yol);
if (!yazma.length) console.log('atlandi  aracı kaydı verilmedi (--araci-teklif / --araci-sevkiyat)');
for (const [ad, yol, yontem] of yazma) {
  const c = await iste(yol, { method: yontem });
  const ok = c.durum === 404 || c.durum === 403;
  if (!ok) kirli++;
  console.log(`${ok ? 'engelli ' : 'GECTI   '} ${ad} (HTTP ${c.durum})`);
}

/* ── Sınırlı tedarik personeli ─────────────────────────────────────────
   Bu rol ticari hiçbir uca ulaşamamalı. Personel yoksa denetim atlanır. */
cerez = '';
const tg = await iste('/api/giris', { method: 'POST', body: JSON.stringify({ kod: 'tedarik', pin: process.env.VORTEX_PIN_TEDARIK || '3333' }) });
if (tg.durum === 200) {
  console.log('\n── tedarik personeli ──');
  const yasak = ['/api/teklif', '/api/teklif/1', '/api/musteri', '/api/musteri/1',
    '/api/tahsilat', '/api/sevkiyat', '/api/gosterge', '/api/rapor/marj',
    '/api/urun?q=a', '/api/personel', '/api/sirket', '/api/parametre',
    '/api/tedarik-deger', '/api/tedarik-deger?katman=ARACI'];
  for (const u of yasak) {
    const c = await iste(u);
    const ok = c.durum === 403;
    if (!ok) kirli++;
    console.log(`${ok ? 'engelli ' : 'ACIK !! '} ${u} (HTTP ${c.durum})`);
  }
  // Atanmamış siparişi görmemeli
  const t = await iste('/api/tedarik');
  let liste = [];
  try { liste = JSON.parse(t.metin); } catch { /* boş */ }
  const atanan = Array.isArray(liste) ? liste.length : -1;
  console.log(`bilgi    gorunen siparis sayisi: ${atanan} (yalniz kendisine atananlar)`);
  // Görünen siparişlerde ticari iz olmamalı
  const iz = /"(birim_fiyat_usd|tutar|maliyet|marj|tahsil|katman)"/;
  if (iz.test(t.metin)) { kirli++; console.log('SIZINTI  tedarik listesinde ticari alan var'); }
  else console.log('temiz    tedarik listesinde ticari alan yok');
} else {
  console.log('\n(tedarik personeli tanimli degil, o denetim atlandi)');
}

/* ── Ofis rolü ─────────────────────────────────────────────────────────
   Aracı katmanını hiç görmemeli, tahsilata hiç girmemeli. Rapor ve personel
   listesi açık (05.11.2026; personel tedarik ataması için), ama
   aracı kullanıcısı ne listede ne de herhangi bir kayıtta adıyla görünür. */
cerez = '';
const og = await iste('/api/giris', { method: 'POST',
  body: JSON.stringify({ kod: 'ofis', pin: process.env.VORTEX_PIN_OFIS || '2222' }) });
if (og.durum === 200) {
  console.log('\n── ofis kullanıcısı ──');
  await beklenen('ofis', true);
  for (const u of ['/api/tahsilat', '/api/tahsilat/acik?musteri=1']) {
    const c = await iste(u);
    const ok = c.durum === 403;
    if (!ok) kirli++;
    console.log(`${ok ? 'engelli ' : 'ACIK !! '} ${u} (HTTP ${c.durum})`);
  }
  /* Ayar yazma kapalı, okuma açık kalmalı: iş ekranları bu uçlardan besleniyor. */
  for (const [y2, u] of [['PUT', '/api/parametre'], ['PUT', '/api/sirket/1'],
    ['POST', '/api/sirket'], ['POST', '/api/katalog/aktar']]) {
    const c = await iste(u, { method: y2, body: '{}' });
    const ok = c.durum === 403;
    if (!ok) kirli++;
    console.log(`${ok ? 'engelli ' : 'ACIK !! '} ${y2} ${u} (HTTP ${c.durum})`);
  }
  for (const u of ['/api/sirket', '/api/parametre']) {
    const c = await iste(u);
    const ok = c.durum === 200;
    if (!ok) kirli++;
    console.log(`${ok ? 'okunur ' : 'KAPALI!'} ${u} (HTTP ${c.durum})`);
  }
  {
    const c = await iste('/api/tedarik-deger?katman=ARACI');
    let j = {}; try { j = JSON.parse(c.metin); } catch {}
    const ok = c.durum === 200 && j.katman === 'SIRKET' && !j.tahsilat_gorur
      && !(j.kalemler || []).some((k) => 'tahsil' in k || 'fark' in k);
    if (!ok) kirli++;
    console.log(`${ok ? 'temiz   ' : 'SIZINTI '} /api/tedarik-deger (katman ${j.katman}, tahsilat ${j.tahsilat_gorur ? 'AÇIK' : 'kapalı'})`);
  }
  for (const u of ['/api/teklif', '/api/teklif?katman=ARACI', '/api/siparis', '/api/tedarik-deger',
    '/api/sevkiyat', '/api/musteri/1', '/api/gosterge', '/api/rapor/marj', '/api/personel',
    '/api/takip', '/api/teklif-silinen']) {
    const c = await iste(u);
    const bulgu = izler.filter(([, kalip]) => kalip.test(c.metin)).map(([ad]) => ad);
    if (bulgu.length) kirli++;
    console.log(`${bulgu.length ? 'SIZINTI ' : 'temiz   '} ${u}${bulgu.length ? '  -> ' + bulgu.join(', ') : ''}`);
  }
} else {
  console.log('\n(ofis kullanıcısı tanımlı değil, o denetim atlandı)');
}

console.log(kirli ? `\n${kirli} sızıntı bulundu.` : '\nSızıntı yok.');
process.exit(kirli ? 1 : 0);
