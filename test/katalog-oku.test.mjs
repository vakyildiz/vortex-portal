/* Katalog Excel okuyucusu.
 *
 * Sütun haritası docs/katalog_aktar.py'den birebir kopyadır; buradaki testler
 * haritanın ve tür dönüşümlerinin bozulmadığını sabitler. Fixture gerçek
 * listenin düzenini taklit eder: 1. satır liste sürümü, 2. satır başlıklar
 * (ilaç kuru bu satırda yazılı), veri 3. satırda başlar.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { katalogOku } from '../public/js/katalog-oku.js';

/* Okuyucu tarayıcıdaki SheetJS global'ini kullanır; testte aynı dosya
   yükleniyor ki üretimdeki sürümle aynı davranış ölçülsün. */
vm.runInThisContext(readFileSync(new URL('../public/vendor/xlsx.full.min.js', import.meta.url), 'utf8'));
assert.ok(globalThis.XLSX, 'SheetJS global yüklenemedi');

const SAYFA = 'AKTİF ÜRÜN. LİST. ';

/** Sütun indeksine göre satır kurar; aradaki boşluklar null kalır. */
function satir(alanlar) {
  const r = new Array(50).fill(null);
  for (const [i, v] of Object.entries(alanlar)) r[Number(i)] = v;
  return r;
}

/** { name, arrayBuffer } yeter: okuyucu File'ın başka alanına dokunmaz. */
function dosyaYap(aoa, { sayfaAdi = SAYFA, ad = 'liste.xlsx' } = {}) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sayfaAdi);
  const bayt = XLSX.write(wb, { type: 'array', bookType: 'xlsx', cellDates: true });
  return { name: ad, arrayBuffer: async () => bayt };
}

const BASLIK = [
  satir({ 0: 'LİSTE 2026/8 (01.09.2026)' }),
  satir({ 0: 'BARKOD', 2: 'ÜRÜN ADI', 32: 'KAYNAK FİYAT GÜNCEL KURA (41,8647 TL) GÖRE' }),
];

const URUN = satir({
  0: '8699999000011', 1: 'ÖRNEK İLAÇ A.Ş.', 2: 'ÖRNEKSOL 100 MG 30 TABLET',
  3: 'örnek etken', 4: '100', 5: 'MG', 8: '30', 9: 'A01AA01', 10: 'ATC adı',
  12: 'TABLET', 13: 'İTHAL', 23: 'NORMAL REÇETE', 28: 'SATIŞTA', 29: 'ALMANYA',
  32: 3.5, 37: 120.5, 41: 100.25, 42: 110, 43: 130, 46: new Date(Date.UTC(2026, 11, 31)),
  47: '', 48: 85.5, 49: 0.28,
});

test('K1 — başlıktan liste sürümü ve ilaç kuru okunur', async () => {
  const r = await katalogOku(dosyaYap([...BASLIK, URUN]));
  assert.equal(r.meta.liste_versiyonu, 'LİSTE 2026/8 (01.09.2026)');
  assert.equal(r.meta.ilac_kuru, 41.8647, 'TR biçimli kur sayıya çevrilmeli');
  assert.equal(r.meta.kaynak_dosya, 'liste.xlsx');
});

test('K2 — sütunlar doğru alanlara düşer', async () => {
  const { satirlar } = await katalogOku(dosyaYap([...BASLIK, URUN]));
  assert.equal(satirlar.length, 1);
  const u = satirlar[0];
  assert.equal(u.barkod, '8699999000011');
  assert.equal(u.ad, 'ÖRNEKSOL 100 MG 30 TABLET');
  assert.equal(u.firma, 'ÖRNEK İLAÇ A.Ş.');
  assert.equal(u.etken_madde, 'örnek etken');
  assert.equal(u.farmasotik_form, 'TABLET');
  assert.equal(u.imal_ithal, 'İTHAL');
  assert.equal(u.mensei, 'ALMANYA');
  assert.equal(u.recete_turu, 'NORMAL REÇETE');
  assert.equal(u.piyasa_durumu, 'SATIŞTA');
  assert.equal(u.kaynak_fiyat_eur, 3.5);
  assert.equal(u.fsf_tl, 120.5);
  assert.equal(u.depocu_fiyati_tl, 100.25);
  assert.equal(u.indirimli_depocu_fiyati_tl, 85.5);
  assert.equal(u.eczaci_fiyati_tl, 110);
  assert.equal(u.perakende_fiyati_tl, 130);
  assert.equal(u.kamu_iskonto_orani, 0.28);
  assert.equal(u.gecerlilik_tarihi, '2026-12-31');
  assert.equal(u.eski_barkod, 0);
});

test('K3 — sıfır ve boş fiyat null olur, uydurma sayı üretilmez', async () => {
  const bos = satir({ 0: '8699999000028', 2: 'FİYATSIZ ÜRÜN', 41: 0, 48: '', 46: 'bilinmiyor' });
  const { satirlar, ozet } = await katalogOku(dosyaYap([...BASLIK, bos]));
  assert.equal(satirlar[0].depocu_fiyati_tl, null);
  assert.equal(satirlar[0].indirimli_depocu_fiyati_tl, null);
  assert.equal(satirlar[0].gecerlilik_tarihi, null, 'metin hücreden tarih üretilmez');
  assert.equal(ozet.fiyatsiz, 1);
  assert.equal(ozet.fiyatli, 0);
});

test('K4 — "listede eski" barkodu işaretlenir', async () => {
  const eski = satir({ 0: '8699999000035', 2: 'ESKİ BARKOD ÜRÜN', 41: 50, 47: 'Listede eski barkod var' });
  const { satirlar, ozet } = await katalogOku(dosyaYap([...BASLIK, eski]));
  assert.equal(satirlar[0].eski_barkod, 1);
  assert.equal(ozet.eski_barkod, 1);
});

test('K5 — barkodsuz ve adsız satırlar atlanır', async () => {
  const aoa = [...BASLIK, satir({ 2: 'ARA BAŞLIK' }), satir({ 0: '869' }), URUN];
  const { satirlar } = await katalogOku(dosyaYap(aoa));
  assert.equal(satirlar.length, 1, 'yalnız barkodu ve adı olan satır geçer');
});

test('K6 — beklenen sayfa yoksa ilk sayfa okunur', async () => {
  const r = await katalogOku(dosyaYap([...BASLIK, URUN], { sayfaAdi: 'Sayfa1' }));
  assert.equal(r.satirlar.length, 1);
});

test('K7 — ürün satırı yoksa hata verir, boş katalog göndermez', async () => {
  // Başlıkların altında yalnız boş/ara satır varsa katalog hiç gönderilmez
  await assert.rejects(() => katalogOku(dosyaYap([...BASLIK, satir({ 2: 'ARA BAŞLIK' })])),
    /ürün satırı bulunamadı/);
  await assert.rejects(() => katalogOku(dosyaYap([BASLIK[0]])), /veri satırı yok/);
});

test('K8 — fazla boşluk ve satır sonu temizlenir', async () => {
  const kirli = satir({ 0: ' 8699999000042 ', 2: 'ÜRÜN\n  ADI   İKİ', 41: 10 });
  const { satirlar } = await katalogOku(dosyaYap([...BASLIK, kirli]));
  assert.equal(satirlar[0].barkod, '8699999000042');
  assert.equal(satirlar[0].ad, 'ÜRÜN ADI İKİ');
});
