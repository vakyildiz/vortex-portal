/* Müşteri listesi düzenlemesi (13.12.2026, ürün kararı):
   1. Müşteri ünvanı tamamen büyük harf ve İngilizce karakter; yeni kayıtta,
      düzenlemede ve mevcut kayıtlarda (geçiş, kayıpsız, birleştirmesiz).
   2. Listede net bakiyeye göre bayrak: müşteri borçlu kırmızı, lehine yeşil.
   3. Ciroya göre 5–1 yıldız: cirolu müşteriler beş eşit dilime bölünür.

   Testler gerçek veritabanına ve proje kökündeki data/ klasörüne dokunmaz:
   lib/ geçici klasöre kopyalanır, veritabanı orada sıfırdan kurulur
   (sunucuda testler data/'ya erişimi olmayan kullanıcıyla koşar). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const GECICI = mkdtempSync(join(tmpdir(), 'vortex-musteri-'));
cpSync(join(KOK, 'lib'), join(GECICI, 'lib'), { recursive: true });
const yukle = (ad) => import(pathToFileURL(join(GECICI, 'lib', ad)).href);

const { db, musteriAdlariniDuzelt } = await yukle('db.mjs');
const { tohumla } = await yukle('seed.mjs');
const { rotalar } = await yukle('api.mjs');
const { musteriAdi } = await yukle('eslestir.mjs');
const { bakiyeBayragi, ciroYildizlari } = await yukle('musteri-ozet.mjs');
tohumla({ sessiz: true, demo: true });
const d = db();
const SIRKET = { kod: 'yonetici', ad: 'Yönetici', rol: 'SIRKET' };
const cagir = (anahtar, params, govde, kullanici = SIRKET, sorgu = {}) =>
  rotalar[anahtar]({ params, govde, sorgu, kullanici, cerezAta() {} });
const hamMusteri = (unvan, aktif = 1) =>
  Number(d.prepare('INSERT INTO musteri (unvan, aktif) VALUES (?, ?)').run(unvan, aktif).lastInsertRowid);
const unvanOku = (id) => d.prepare('SELECT unvan FROM musteri WHERE id=?').get(id).unvan;

/* ── 1. Ünvan ────────────────────────────────────────────────────────── */
test('MO1 — musteriAdi: büyük harf, Türkçe harf Latin, "i" → "I", noktalama kalır', () => {
  assert.equal(musteriAdi('istanbul İlaç Şirketi'), 'ISTANBUL ILAC SIRKETI');
  assert.equal(musteriAdi('ığüşöç ĞÜŞÖÇİ'), 'IGUSOC GUSOCI');
  assert.equal(musteriAdi('  Delta  Santé Ltd. '), 'DELTA SANTE LTD.');
  assert.equal(musteriAdi('Zeal Pharma & Co-Op'), 'ZEAL PHARMA & CO-OP');
  assert.equal(musteriAdi('Señor Müller GmbH'), 'SENOR MULLER GMBH');
  assert.equal(musteriAdi(null), '');
  assert.match(musteriAdi('çok uzun Ünvan İçeren ÖRNEK'), /^[\x20-\x7E]*$/);
});

test('MO2 — yeni kayıt ve düzenleme otomatik çevrilir; boş ünvan reddedilir', async () => {
  const m = await cagir('POST /api/musteri', {}, { unvan: 'yeni ilaç dağıtım a.ş.' });
  assert.equal(m.unvan, 'YENI ILAC DAGITIM A.S.');
  const g = await cagir('PUT /api/musteri/:id', { id: m.id }, { unvan: 'Şifa Ecza Ticaret' });
  assert.equal(g.unvan, 'SIFA ECZA TICARET');
  await assert.rejects(() => cagir('POST /api/musteri', {}, { unvan: '   ' }), /Ünvan zorunlu/);
  await assert.rejects(() => cagir('PUT /api/musteri/:id', { id: m.id }, { unvan: '' }), /Ünvan zorunlu/);
  // Ünvan gönderilmeyen düzenleme ünvana dokunmaz
  await cagir('PUT /api/musteri/:id', { id: m.id }, { ulke: 'Nijerya' });
  assert.equal(unvanOku(m.id), 'SIFA ECZA TICARET');
});

test('MO3 — geçiş: mevcut ünvanlar çevrilir, eskisi saklanır, ikinci çalıştırma iş yapmaz, geri alınabilir', () => {
  const a = hamMusteri('Gülşen Medikal');
  const b = hamMusteri('ANKARA SAĞLIK');
  const c = hamMusteri('ZATEN DOGRU');
  const s1 = musteriAdlariniDuzelt(d);
  assert.ok(s1.degisen >= 2);
  assert.equal(unvanOku(a), 'GULSEN MEDIKAL');
  assert.equal(unvanOku(b), 'ANKARA SAGLIK');
  assert.equal(unvanOku(c), 'ZATEN DOGRU');
  const yedek = d.prepare('SELECT eski_unvan, yeni_unvan FROM musteri_unvan_eski WHERE musteri_id=?').get(a);
  assert.deepEqual({ ...yedek }, { eski_unvan: 'Gülşen Medikal', yeni_unvan: 'GULSEN MEDIKAL' });
  assert.equal(d.prepare('SELECT 1 FROM musteri_unvan_eski WHERE musteri_id=?').get(c), undefined);
  assert.equal(musteriAdlariniDuzelt(d).degisen, 0);

  // Açıklamadaki geri alma sorgusu çalışır (yalnız bu iki kayıt için denenir)
  d.prepare(`UPDATE musteri SET unvan = (SELECT e.eski_unvan FROM musteri_unvan_eski e
      WHERE e.musteri_id = musteri.id ORDER BY e.id LIMIT 1) WHERE id IN (?, ?)`).run(a, b);
  assert.equal(unvanOku(a), 'Gülşen Medikal');
  assert.equal(unvanOku(b), 'ANKARA SAĞLIK');
  musteriAdlariniDuzelt(d);
  assert.equal(unvanOku(a), 'GULSEN MEDIKAL');
});

test('MO4 — aynı ada düşen müşteriler birleştirilmez, raporlanır', () => {
  const x = hamMusteri('Özdemir Ecza');
  const y = hamMusteri('OZDEMIR ECZA', 0);
  const once = d.prepare('SELECT COUNT(*) n FROM musteri').get().n;
  const s = musteriAdlariniDuzelt(d);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM musteri').get().n, once, 'kayıt silinmedi');
  assert.equal(unvanOku(x), 'OZDEMIR ECZA');
  assert.equal(unvanOku(y), 'OZDEMIR ECZA');
  const grup = s.cakisma.find((c) => c.unvan === 'OZDEMIR ECZA');
  assert.ok(grup, 'çakışma raporda');
  assert.deepEqual(grup.musteriler.map((m) => m.id), [x, y]);
  const kayit = JSON.parse(d.prepare(`SELECT deger FROM sema WHERE anahtar='musteri_unvan_cakisma'`).get().deger);
  assert.ok(kayit.some((c) => c.unvan === 'OZDEMIR ECZA'));
});

/* ── 2. Bakiye bayrağı ──────────────────────────────────────────────── */
test('MO5 — bakiyeBayragi: borçlu kırmızı, lehine yeşil, sıfır ve kuruş artığı bayraksız', () => {
  assert.equal(bakiyeBayragi(1250), 'kirmizi');
  assert.equal(bakiyeBayragi(-300), 'yesil');
  assert.equal(bakiyeBayragi(0), null);
  assert.equal(bakiyeBayragi(0.3), null);
  assert.equal(bakiyeBayragi(-0.3), null);
  assert.equal(bakiyeBayragi(undefined), null);
});

test('MO6 — liste: bayrak cari defterin net bakiyesinden gelir (borç kaydı kırmızı, avans yeşil)', async () => {
  const borclu = hamMusteri('BORCLU MUSTERI');
  const lehine = hamMusteri('AVANSLI MUSTERI');
  const sifir = hamMusteri('SIFIR MUSTERI');
  // Eksi tutarlı tahsilat = borç kaydı (müşteri aleyhine); artı ve dağıtılmamış = avans
  d.prepare(`INSERT INTO tahsilat (katman, musteri_id, tarih, tutar) VALUES ('SIRKET', ?, '2026-12-01', -1500)`).run(borclu);
  d.prepare(`INSERT INTO tahsilat (katman, musteri_id, tarih, tutar) VALUES ('SIRKET', ?, '2026-12-01', 800)`).run(lehine);
  // Aracı defteri şirket listesine karışmaz
  d.prepare(`INSERT INTO tahsilat (katman, musteri_id, tarih, tutar) VALUES ('ARACI', ?, '2026-12-01', -999)`).run(sifir);
  const liste = await cagir('GET /api/musteri', {}, {}, SIRKET, { ozet: '1' });
  const bul = (id) => liste.find((m) => m.id === id);
  assert.equal(bul(borclu).bakiye_net, 1500);
  assert.equal(bul(borclu).bakiye_bayrak, 'kirmizi');
  assert.equal(bul(lehine).bakiye_net, -800);
  assert.equal(bul(lehine).bakiye_bayrak, 'yesil');
  assert.equal(bul(sifir).bakiye_bayrak, null);
});

test('MO7 — liste: özet istenmezse ek alan yok; yetkisiz rol bakiye/ciro görmez', async () => {
  const sade = await cagir('GET /api/musteri', {}, {}, SIRKET, {});
  assert.ok(sade.length && !('bakiye_bayrak' in sade[0]) && !('yildiz' in sade[0]));
  const ofis = await cagir('GET /api/musteri', {}, {}, { kod: 'OF', ad: 'Ofis', rol: 'OFIS' }, { ozet: '1' });
  assert.ok(ofis.length);
  for (const m of ofis) {
    assert.ok(!('bakiye_net' in m) && !('ciro_usd' in m) && !('yildiz' in m), 'ofis rolü rakam almaz');
  }
});

/* ── 3. Ciro yıldızı ────────────────────────────────────────────────── */
test('MO8 — ciroYildizlari: beş eşit dilim, eşit ciro aynı yıldız, cirosuz müşteri yıldızsız', () => {
  const on = [...Array(10)].map((_, i) => ({ id: i + 1, ciro: (10 - i) * 100 }));
  const y = ciroYildizlari([...on, { id: 99, ciro: 0 }]);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => y.get(i)), [5, 5, 4, 4, 3, 3, 2, 2, 1, 1]);
  assert.equal(y.get(99), null);
  const esit = ciroYildizlari([{ id: 1, ciro: 500 }, { id: 2, ciro: 300 }, { id: 3, ciro: 300 }]);
  assert.equal(esit.get(2), esit.get(3));
  assert.equal(ciroYildizlari([{ id: 7, ciro: 42 }]).get(7), 5);
});

test('MO9 — liste: yıldız siparişlerin cirosundan; teklif aşamasındaki iş ciro sayılmaz', async () => {
  const sirketId = d.prepare('SELECT id FROM sirket ORDER BY sira LIMIT 1').get().id;
  const siparis = (musteriId, adet, durum = 'Onaylandı') => {
    const t = Number(d.prepare(`INSERT INTO teklif (teklif_no, katman, sirket_id, musteri_id, durum, tarih, kur_snapshot)
      VALUES (?, 'SIRKET', ?, ?, ?, '2026-12-01', 40)`)
      .run('CIRO-' + Math.random().toString(36).slice(2, 8), sirketId, musteriId, durum).lastInsertRowid);
    d.prepare(`INSERT INTO teklif_satiri (teklif_id, sira, urun_adi, depocu_fiyati_tl, adet) VALUES (?, 1, 'Urun A', 400, ?)`)
      .run(t, adet);
  };
  const buyuk = hamMusteri('BUYUK ALICI');
  const kucuk = hamMusteri('KUCUK ALICI');
  const teklifte = hamMusteri('SADECE TEKLIF');
  siparis(buyuk, 100);
  siparis(kucuk, 5);
  siparis(teklifte, 1000, 'Gönderildi');
  const liste = await cagir('GET /api/musteri', {}, {}, SIRKET, { ozet: '1' });
  const bul = (id) => liste.find((m) => m.id === id);
  assert.ok(bul(buyuk).ciro_usd > bul(kucuk).ciro_usd && bul(kucuk).ciro_usd > 0);
  assert.equal(bul(buyuk).yildiz, 5);
  assert.ok(bul(kucuk).yildiz < 5 && bul(kucuk).yildiz >= 1);
  assert.equal(bul(teklifte).ciro_usd, 0);
  assert.equal(bul(teklifte).yildiz, null);
  // Arama süzgeci sıralamayı değiştirmez: tek başına aranan küçük alıcı 5 yıldız olmaz
  const arama = await cagir('GET /api/musteri', {}, {}, SIRKET, { ozet: '1', q: 'kucuk alici' });
  assert.equal(arama.length, 1);
  assert.equal(arama[0].yildiz, bul(kucuk).yildiz);
});
