/* Koli numarası aralığı: belgeye "1-3, 7" diye basılır. Yanlış aralık
   gümrükte kutu saydırır, o yüzden sınır durumları teste bağlı. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { koliAraligi } from '../lib/api.mjs';

test('K1 — ardışık numaralar aralığa dönüşür', () => {
  assert.equal(koliAraligi(['1', '2', '3']), '1-3');
});

test('K2 — tek koli aralık yazılmaz', () => {
  assert.equal(koliAraligi(['4']), '4');
});

test('K3 — kopuk numaralar ayrı ayrı listelenir', () => {
  assert.equal(koliAraligi(['1', '2', '3', '7']), '1-3, 7');
});

test('K4 — sıra karışık gelse de düzgün sıralanır', () => {
  assert.equal(koliAraligi(['7', '2', '1', '3']), '1-3, 7');
});

test('K5 — iki ayrı blok', () => {
  assert.equal(koliAraligi(['1', '2', '5', '6', '9']), '1-2, 5-6, 9');
});

test('K6 — tekrar eden numara iki kez yazılmaz', () => {
  assert.equal(koliAraligi(['3', '3', '4']), '3-4');
});

test('K7 — sayı olmayan numara olduğu gibi listelenir', () => {
  assert.equal(koliAraligi(['A1', 'A2']), 'A1, A2');
});

/* Sipariş kilidi: onaylanmış siparişte ticari alanlar kilitlidir.
   Farkın doğru çıkarılması kilidin temelidir; yanlış fark ya boşuna
   uyarır ya da gerçek değişikliği kaçırır. */
import { ticariFarklar } from '../lib/api.mjs';

const durumKur = (baslik, satirlar) => ({
  baslik,
  satir: new Map(satirlar.map((r) => [r.id ?? r.sira, r])),
});

test('K8 — hiçbir şey değişmediyse fark yok', () => {
  const a = durumKur({ kur_snapshot: 48 },
    [{ sira: 1, urun_adi: 'A', adet: 10, marj_yuzde: 20, elle_fiyat_usd: 5, elle_maliyet_usd: null }]);
  assert.deepEqual(ticariFarklar(a, a), []);
});

test('K9 — fiyat değişikliği yakalanır', () => {
  const a = durumKur({}, [{ sira: 1, urun_adi: 'A', adet: 10, marj_yuzde: 20, elle_fiyat_usd: 5, elle_maliyet_usd: null }]);
  const b = durumKur({}, [{ sira: 1, urun_adi: 'A', adet: 10, marj_yuzde: 20, elle_fiyat_usd: 6, elle_maliyet_usd: null }]);
  const f = ticariFarklar(a, b);
  assert.equal(f.length, 1);
  assert.equal(f[0].tip, 'Fiyat');
  assert.equal(f[0].eski, 5);
  assert.equal(f[0].yeni, 6);
});

test('K10 — kuruş altı yuvarlama farkı revizyon sayılmaz', () => {
  const a = durumKur({}, [{ sira: 1, urun_adi: 'A', adet: 10, marj_yuzde: 20, elle_fiyat_usd: 5.000, elle_maliyet_usd: null }]);
  const b = durumKur({}, [{ sira: 1, urun_adi: 'A', adet: 10, marj_yuzde: 20, elle_fiyat_usd: 5.001, elle_maliyet_usd: null }]);
  assert.deepEqual(ticariFarklar(a, b), []);
});

test('K11 — adet ve kalem ekleme/silme yakalanır', () => {
  const a = durumKur({}, [
    { sira: 1, urun_adi: 'A', adet: 10, marj_yuzde: 20, elle_fiyat_usd: 5, elle_maliyet_usd: null },
    { sira: 2, urun_adi: 'B', adet: 5, marj_yuzde: 20, elle_fiyat_usd: 3, elle_maliyet_usd: null }]);
  const b = durumKur({}, [
    { sira: 1, urun_adi: 'A', adet: 12, marj_yuzde: 20, elle_fiyat_usd: 5, elle_maliyet_usd: null },
    { sira: 3, urun_adi: 'C', adet: 1, marj_yuzde: 20, elle_fiyat_usd: 9, elle_maliyet_usd: null }]);
  const tipler = ticariFarklar(a, b).map((x) => x.tip).sort();
  assert.deepEqual(tipler, ['Adet', 'Kalem eklendi', 'Kalem silindi']);
});

test('K12 — navlun ve kur değişikliği yakalanır', () => {
  const a = durumKur({ kur_snapshot: 48, navlun_yansitilan: 2000 }, []);
  const b = durumKur({ kur_snapshot: 48.5, navlun_yansitilan: 2750 }, []);
  const tipler = ticariFarklar(a, b).map((x) => x.tip).sort();
  assert.deepEqual(tipler, ['Kur', 'Navlun']);
});

test('K13 — yalnız sıra değişirse fark yok (firmaya göre dizme)', () => {
  const a = durumKur({}, [
    { id: 7, sira: 1, urun_adi: 'SODYUM', adet: 300, marj_yuzde: 12.28, elle_fiyat_usd: null, elle_maliyet_usd: null },
    { id: 8, sira: 2, urun_adi: 'BACTRIM', adet: 500, marj_yuzde: 11.5, elle_fiyat_usd: null, elle_maliyet_usd: null }]);
  const b = durumKur({}, [
    { id: 8, sira: 1, urun_adi: 'BACTRIM', adet: 500, marj_yuzde: 11.5, elle_fiyat_usd: null, elle_maliyet_usd: null },
    { id: 7, sira: 2, urun_adi: 'SODYUM', adet: 300, marj_yuzde: 12.28, elle_fiyat_usd: null, elle_maliyet_usd: null }]);
  assert.deepEqual(ticariFarklar(a, b), []);
});
