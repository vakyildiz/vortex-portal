/* Kısmi sevkiyat ve stok (14.12.2026, ürün kararı):
   Müşteri 7 Karziba sipariş etti, parası önceden ödendi; 7'si de tedarik
   edildi. 4'ü şimdi gidecek, 3'ü sonraki doz için bekleyecek.
   - Sevkiyat penceresinde üçüncü seçenek: kısmi sevkiyat. Eksik kapatılmaz,
     proforma ve tutarı aynen kalır.
   - Kalan 3 stokta "müşteriye ayrılmış" görünür (stokta sayılır, satılamaz).
   - Kalan 3 sonraki sevkiyatta seçilir; hepsi gidince sipariş Sevk Edildi olur.
   - Mevcut iki seçenek (kapat, kapat + yeni teklif) eskisi gibi çalışır.

   Testler gerçek veritabanına ve data/ klasörüne dokunmaz: lib/ geçici
   klasöre kopyalanır, veritabanı orada sıfırdan kurulur. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const GECICI = mkdtempSync(join(tmpdir(), 'vortex-kismi-'));
cpSync(join(KOK, 'lib'), join(GECICI, 'lib'), { recursive: true });
const yukle = (ad) => import(pathToFileURL(join(GECICI, 'lib', ad)).href);

const { db } = await yukle('db.mjs');
const { tohumla } = await yukle('seed.mjs');
const { rotalar } = await yukle('api.mjs');
const { satirStok, stokOzeti } = await yukle('stok.mjs');
tohumla({ sessiz: true, demo: true });
const d = db();
const SIRKET = { kod: 'yonetici', ad: 'Yönetici', rol: 'SIRKET' };
const cagir = (anahtar, params, govde, kullanici = SIRKET, sorgu = {}) =>
  rotalar[anahtar]({ params, govde, sorgu, kullanici, cerezAta() {} });

/* ── Saf hesap ───────────────────────────────────────────────────────── */
test('KS1 — Karziba: 7 sipariş, 7 tedarik, 4 sevk → 3 elde, 3 müşteriye ayrılmış, 0 satılabilir', () => {
  assert.deepEqual(satirStok({ siparis: 7, tedarik: 7, sevk: 4 }),
    { eldeki: 3, borc: 3, ayrilan: 3, satilabilir: 0, bekleyen: 0, durum: 'ayrildi' });
});

test('KS2 — satır durumları: sipariş edildi, kısmen, sevk edildi, iptal', () => {
  assert.equal(satirStok({ siparis: 7 }).durum, 'siparis');
  assert.equal(satirStok({ siparis: 7 }).bekleyen, 7);
  const k = satirStok({ siparis: 7, tedarik: 5, sevk: 4 });
  assert.equal(k.durum, 'kismen');
  assert.deepEqual([k.eldeki, k.ayrilan, k.bekleyen], [1, 1, 2]);
  assert.equal(satirStok({ siparis: 7, tedarik: 7, sevk: 7 }).durum, 'sevk');
  assert.equal(satirStok({ siparis: 7, tedarik: 4, sevk: 4, kapatilan: 3 }).durum, 'sevk');
  assert.equal(satirStok({ siparis: 7, kapatilan: 7 }).durum, 'iptal');
});

test('KS3 — siparişi aşan tedarik satılabilir; kapanmış siparişe mal ayrılmaz', () => {
  const fazla = satirStok({ siparis: 7, tedarik: 10, sevk: 7 });
  assert.deepEqual([fazla.eldeki, fazla.ayrilan, fazla.satilabilir], [3, 0, 3]);
  const kapali = satirStok({ siparis: 7, tedarik: 7, sevk: 4, kapali: true });
  assert.deepEqual([kapali.eldeki, kapali.ayrilan, kapali.satilabilir], [3, 0, 3]);
});

test('KS4 — stokOzeti ürün bazında toplar, ayrımı müşteri ve proformayla listeler', () => {
  const u = stokOzeti([
    { barkod: '869', urun_adi: 'KARZIBA', teklif_no: 'A-1', musteri_unvan: 'M1', siparis: 7, tedarik: 7, sevk: 4 },
    { barkod: '869', urun_adi: 'Karziba', teklif_no: 'A-2', musteri_unvan: 'M2', siparis: 2, tedarik: 4, sevk: 0 },
    { barkod: '', urun_adi: 'Biten Ürün', teklif_no: 'A-3', siparis: 1, tedarik: 1, sevk: 1 },
  ]);
  assert.equal(u.length, 1, 'eldesi ve bekleyeni olmayan ürün listelenmez');
  assert.deepEqual([u[0].eldeki, u[0].ayrilan, u[0].satilabilir], [7, 5, 2]);
  assert.deepEqual(u[0].ayrimlar.map((x) => [x.teklif_no, x.ayrilan]), [['A-1', 3], ['A-2', 2]]);
});

/* ── Uçtan uca: sevkiyat ve stok ucu ─────────────────────────────────── */
let sayac = 0;
/** Onaylı bir şirket siparişi: tek satır Karziba × adet, tamamı tedarik edilmiş. */
function siparis({ adet = 7, tedarik = adet, urun = 'KARZIBA 10 MG' } = {}) {
  sayac++;
  const sirketId = d.prepare('SELECT id FROM sirket ORDER BY sira LIMIT 1').get().id;
  const musteri = Number(d.prepare('INSERT INTO musteri (unvan) VALUES (?)').run('KS MUSTERI ' + sayac).lastInsertRowid);
  const tid = Number(d.prepare(`INSERT INTO teklif (teklif_no,katman,sirket_id,musteri_id,durum)
    VALUES (?,?,?,?,'Onaylandı')`).run('KS-' + sayac + '-' + Math.random().toString(36).slice(2, 6), 'SIRKET', sirketId, musteri)
    .lastInsertRowid);
  const sid = Number(d.prepare(`INSERT INTO teklif_satiri (teklif_id,sira,barkod,urun_adi,depocu_fiyati_tl,adet)
    VALUES (?,1,?,?,1000,?)`).run(tid, 'KS-BARKOD-' + sayac, urun, adet).lastInsertRowid);
  if (tedarik > 0) {
    d.prepare(`INSERT OR IGNORE INTO tedarikci (ad) VALUES ('KS TEDARIKCI')`).run();
    const tedarikci = d.prepare(`SELECT id FROM tedarikci WHERE ad='KS TEDARIKCI'`).get().id;
    d.prepare('INSERT INTO tedarik (teklif_id,teklif_satiri_id,tedarikci_id,adet) VALUES (?,?,?,?)').run(tid, sid, tedarikci, tedarik);
  }
  return { tid, sid, musteri };
}

async function bekleyenSatir(tid) {
  const g = await cagir('GET /api/sevk-bekleyen', {}, null, SIRKET, { teklif: String(tid) });
  return g[0].satirlar[0];
}

function kalem(r, tid, sevk) {
  return { teklif_id: tid, teklif_satiri_id: r.teklif_satiri_id, barkod: r.barkod, urun_adi: r.urun_adi,
    birim_fiyat_usd: r.birim_fiyat_usd, siparis_adet: r.siparis_adet, sevk_adet: sevk };
}

const stokUrun = async (barkod) => (await cagir('GET /api/stok', {}, null)).urunler.find((u) => u.barkod === barkod);
const tutar = async (tid) => (await cagir('GET /api/teklif/:id', { id: tid }, null)).teklif;

test('KS5 — kısmi sevkiyat: 4 gider, 3 açık kalır, proforma ve tutarı değişmez, stokta ayrılmış görünür', async () => {
  const { tid, sid } = siparis();
  const once = await stokUrun('KS-BARKOD-' + sayac);
  assert.deepEqual([once.eldeki, once.ayrilan, once.satilabilir], [7, 7, 0]);
  const tutarOnce = JSON.stringify(await tutar(tid));

  const r = await bekleyenSatir(tid);
  const yeni = await cagir('POST /api/sevkiyat', {}, { satirlar: [kalem(r, tid, 4)], katman: 'SIRKET', eksik_kapat: false });
  assert.equal(yeni.kapanis, null, 'kısmi sevkiyatta kapanış olmaz');
  assert.equal(yeni.kismi.adet, 3);
  assert.deepEqual(yeni.kismi.teklifler.map((t) => [t.id, t.kalem_sayisi, t.adet]), [[tid, 1, 3]]);
  assert.equal(d.prepare('SELECT COUNT(*) n FROM sevkiyat_kapanis WHERE teklif_satiri_id=?').get(sid).n, 0);
  assert.equal(JSON.stringify(await tutar(tid)), tutarOnce, 'proforma aynen kalır');

  const sonra = await stokUrun('KS-BARKOD-' + sayac);
  assert.deepEqual([sonra.eldeki, sonra.ayrilan, sonra.satilabilir, sonra.bekleyen], [3, 3, 0, 0]);
  assert.equal(sonra.ayrimlar[0].teklif_id, tid);
  assert.equal(sonra.ayrimlar[0].durum, 'ayrildi');

  const kalan = await bekleyenSatir(tid);
  assert.deepEqual([kalan.kalan, kalan.eldeki, kalan.sevk_edilen], [3, 3, 4], 'kalan 3 sonraki sevkiyatta seçilebilir');
  const akt = d.prepare(`SELECT notlar FROM aktivite WHERE teklif_id=? AND tip='Kısmi sevkiyat'`).get(tid);
  assert.match(akt.notlar, /3 adet açık kaldı/);
});

test('KS6 — kalan 3 sonra gönderilir: stok sıfırlanır, sipariş yola çıkınca Sevk Edildi olur', async () => {
  const { tid } = siparis();
  const barkod = 'KS-BARKOD-' + sayac;
  const r = await bekleyenSatir(tid);
  const ilk = await cagir('POST /api/sevkiyat', {}, { satirlar: [kalem(r, tid, 4)], katman: 'SIRKET', eksik_kapat: false });
  await cagir('PUT /api/sevkiyat/:id', { id: ilk.sevkiyat.id }, { durum: 'Yolda' });
  assert.equal(d.prepare('SELECT durum FROM teklif WHERE id=?').get(tid).durum, 'Kısmi Sevk', 'proforma açık: Kısmi Sevk');

  const r2 = await bekleyenSatir(tid);
  const ikinci = await cagir('POST /api/sevkiyat', {}, { satirlar: [kalem(r2, tid, 3)], katman: 'SIRKET', eksik_kapat: false });
  assert.equal(ikinci.kismi.adet, 0);
  await cagir('PUT /api/sevkiyat/:id', { id: ikinci.sevkiyat.id }, { durum: 'Yolda' });
  assert.equal(d.prepare('SELECT durum FROM teklif WHERE id=?').get(tid).durum, 'Sevk Edildi');
  assert.equal(await stokUrun(barkod), undefined, 'elde ve bekleyen kalmayınca ürün stoktan düşer');
});

test('KS7 — mevcut seçenek bozulmadı: eksik_kapat ile kalan kapanır, stokta ayrılmış kalmaz', async () => {
  const { tid, sid } = siparis();
  const barkod = 'KS-BARKOD-' + sayac;
  const r = await bekleyenSatir(tid);
  const yeni = await cagir('POST /api/sevkiyat', {}, { satirlar: [kalem(r, tid, 4)], katman: 'SIRKET', eksik_kapat: true });
  assert.equal(yeni.kismi, null);
  assert.equal(yeni.kapanis.teklifler[0].adet, 3);
  assert.equal(d.prepare('SELECT SUM(adet) n FROM sevkiyat_kapanis WHERE teklif_satiri_id=?').get(sid).n, 3);
  // Tedarik edilip kapatılan 3 adet artık siparişe ait değil: satılabilir stok
  const u = await stokUrun(barkod);
  assert.deepEqual([u.eldeki, u.ayrilan, u.satilabilir], [3, 0, 3]);
  assert.equal((await bekleyenSatir(tid)).kalan, 0);
});

test('KS8 — stok ucu fiyat taşımaz; iptal edilen gönderi stoğa geri döner', async () => {
  const { tid } = siparis({ adet: 5 });
  const barkod = 'KS-BARKOD-' + sayac;
  const r = await bekleyenSatir(tid);
  const sv = await cagir('POST /api/sevkiyat', {}, { satirlar: [kalem(r, tid, 2)], katman: 'SIRKET', eksik_kapat: false });
  assert.equal((await stokUrun(barkod)).ayrilan, 3);
  const cevap = JSON.stringify(await cagir('GET /api/stok', {}, null));
  assert.doesNotMatch(cevap, /fiyat|maliyet|usd|tutar/i);
  d.prepare(`UPDATE sevkiyat SET durum='İptal' WHERE id=?`).run(sv.sevkiyat.id);
  assert.equal((await stokUrun(barkod)).ayrilan, 5);
});
