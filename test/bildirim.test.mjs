/* Bildirim: yöneticinin kendi işlemleri ve aracı hesabı özete girmez;
   mail gövdesi kullanıcı metnini kaçışlar. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { kaydedilirMi, ozetHtml, islemAdi } from '../lib/bildirim.mjs';

test('B1 — şirket kullanıcısı ve aracı kaydedilmez, ofis kaydedilir', () => {
  assert.equal(kaydedilirMi({ rol: 'SIRKET' }, 'PUT', 'PUT /api/teklif/:id'), false);
  assert.equal(kaydedilirMi({ rol: 'ARACI' }, 'PUT', 'PUT /api/teklif/:id'), false);
  assert.equal(kaydedilirMi({ rol: 'OFIS' }, 'PUT', 'PUT /api/teklif/:id'), true);
  assert.equal(kaydedilirMi({ rol: 'TEDARIK' }, 'POST', 'POST /api/tedarik/:id'), true);
});

test('B2 — ajan şirket yetkisiyle çalışsa da kaydedilir', () => {
  assert.equal(kaydedilirMi({ rol: 'SIRKET', ajan: true }, 'POST', 'POST /api/teklif'), true);
});

test('B3 — okuma, giriş ve arama uçları kaydedilmez', () => {
  assert.equal(kaydedilirMi({ rol: 'OFIS' }, 'GET', 'GET /api/teklif'), false);
  assert.equal(kaydedilirMi({ rol: 'OFIS' }, 'POST', 'POST /api/giris'), false);
  assert.equal(kaydedilirMi({ rol: 'OFIS' }, 'POST', 'POST /api/son-fiyat'), false);
});

test('B4 — özet gövdesi kaçışlıdır ve satırları içerir', () => {
  const h = ozetHtml([{ zaman: '2026-11-20 14:05:00', kullanici: 'Satış', islem: islemAdi('PUT /api/teklif/:id'), kayit: '<b>X</b>' }]);
  assert.match(h, /14:05/);
  assert.match(h, /Teklifi\/siparişi düzenledi/);
  assert.match(h, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.match(h, /font-family:Arial/);
  assert.doesNotMatch(h, /\n/);   // Make satır sonunu <br> yapar
});

import { kalemHaritasi, kalemFarki } from '../lib/bildirim.mjs';

test('B5 — kalem farkı: eklenen, çıkarılan ve adeti değişen ürün bulunur', () => {
  const once = kalemHaritasi([{ urun_adi: 'A', adet: 10 }, { urun_adi: 'B', adet: 5 }, { urun_adi: 'C', adet: 1 }]);
  const sonra = kalemHaritasi([{ urun_adi: 'A', adet: 10 }, { urun_adi: 'B', adet: 8 }, { urun_adi: 'D', adet: 2 }]);
  const f = kalemFarki(once, sonra);
  assert.deepEqual(f.map((x) => `${x.tur}:${x.urun_adi}`).sort(),
    ['Adet değişti:B', 'Eklendi:D', 'Çıkarıldı:C'].sort());
});

test('B6 — değişiklik yoksa fark boştur; aynı ürün iki satırda toplanır', () => {
  const k = [{ urun_adi: 'A', adet: 3 }, { urun_adi: 'A', adet: 2 }];
  assert.equal(kalemHaritasi(k).get('A').adet, 5);
  assert.deepEqual(kalemFarki(kalemHaritasi(k), kalemHaritasi([{ urun_adi: 'A', adet: 5 }])), []);
});

import { kayitAdi } from '../lib/bildirim.mjs';

test('B8 — aracı katmanındaki kayıt özete ad vermez (null = hiç kaydedilmez)', () => {
  assert.equal(kayitAdi('POST /api/teklif', {}, { katman: 'ARACI', teklif_no: 'ORN-2026-0001-B' }), null);
  assert.equal(kayitAdi('POST /api/teklif', {}, { katman: 'SIRKET', teklif_no: 'ORN-2026-0001' }), 'ORN-2026-0001');
});
