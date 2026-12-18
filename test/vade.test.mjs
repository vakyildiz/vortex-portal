/* Vade ve gecikme: para konusu, o yüzden kuralı burada sabitliyoruz.
 *
 * Kural: vadeli satışta saat SEVKİYATLA başlar ("60 days after shipment").
 * Peşin satışta para sevkiyattan önce gelmeli, gecikme sipariş tarihinden
 * sayılır. Malı çıkmamış siparişe gecikme yazılmaz.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { vadeDurumu } from '../lib/api.mjs';

/* Sevk tarihi sorgusunun yerine geçer: id -> tarih. */
const sevk = (harita) => ({ get: (id) => ({ v: harita[id] ?? null }) });

const BUGUN = '2026-11-01';

test('V1 — peşin satışta sevk edildiyse gecikme sipariş tarihinden sayılır', () => {
  const v = vadeDurumu({ id: 1, vade_gun: 0, siparis_tarihi: '2026-10-20', tarih: '2026-10-01' },
    1000, BUGUN, sevk({ 1: '2026-10-28' }));
  assert.equal(v.vade_tarihi, '2026-10-20');
  assert.equal(v.gecikme_gun, 12);
});

test('V1b — sevk edilmemiş peşin siparişte gecikme yazılmaz', () => {
  const v = vadeDurumu({ id: 1, vade_gun: 0, siparis_tarihi: '2026-01-01', tarih: '2026-01-01' },
    1000, BUGUN, sevk({}));
  assert.equal(v.vade_tarihi, null);
  assert.equal(v.gecikme_gun, 0);
});

test('V2 — vadeli satışta saat sevkiyatla başlar, sipariş tarihiyle değil', () => {
  const v = vadeDurumu({ id: 1, vade_gun: 30, siparis_tarihi: '2026-09-01', tarih: '2026-09-01' },
    1000, BUGUN, sevk({ 1: '2026-10-15' }));
  assert.equal(v.vade_tarihi, '2026-11-14');
  assert.equal(v.gecikme_gun, 0, 'sevkiyat yeni, vade dolmadı');
});

test('V3 — vadeli ama sevk edilmemiş siparişin vadesi işlemez', () => {
  const v = vadeDurumu({ id: 1, vade_gun: 60, siparis_tarihi: '2026-01-01', tarih: '2026-01-01' },
    1000, BUGUN, sevk({}));
  assert.equal(v.vade_tarihi, null, 'olmayan tarih uydurulmaz');
  assert.equal(v.gecikme_gun, 0);
});

test('V4 — bakiyesi kapanmış siparişte gecikme yoktur', () => {
  const t = { id: 1, vade_gun: 0, siparis_tarihi: '2026-01-01', tarih: '2026-01-01' };
  assert.equal(vadeDurumu(t, 0, BUGUN, sevk({ 1: '2026-02-01' })).gecikme_gun, 0);
  // Kuruş artığı gecikme saymaz: yuvarlama farkı müşteriyi borçlu göstermesin
  assert.equal(vadeDurumu(t, 0.004, BUGUN, sevk({ 1: '2026-02-01' })).gecikme_gun, 0);
  assert.equal(vadeDurumu(t, 0.01, BUGUN, sevk({ 1: '2026-02-01' })).gecikme_gun > 0, true);
});

test('V5 — vade günü bugünse henüz gecikme yoktur', () => {
  const v = vadeDurumu({ id: 1, vade_gun: 30, siparis_tarihi: '2026-10-01', tarih: '2026-10-01' },
    1000, BUGUN, sevk({ 1: '2026-10-02' }));
  assert.equal(v.vade_tarihi, BUGUN);
  assert.equal(v.gecikme_gun, 0);
});

test('V6 — aracı kopyası kaynağının sevkiyatını okur', () => {
  /* Sevkiyat fizikseldir, şirket kaydında tutulur. Aracı kopyası kendi
     id'siyle sorarsa sevkiyat bulunamaz ve vade hiç işlemezdi. */
  const v = vadeDurumu(
    { id: 77, katman: 'ARACI', kaynak_teklif_id: 5, vade_gun: 30, siparis_tarihi: '2026-08-01' },
    1000, BUGUN, sevk({ 5: '2026-09-01' }));
  assert.equal(v.vade_tarihi, '2026-10-01');
  assert.equal(v.gecikme_gun, 31);
});

test('V7 — vade günü bozuk gelirse peşin sayılır, çökmez', () => {
  const v = vadeDurumu({ id: 1, vade_gun: null, siparis_tarihi: '2026-10-25' }, 1000, BUGUN, sevk({ 1: '2026-10-26' }));
  assert.equal(v.vade_gun, 0);
  assert.equal(v.vade_tarihi, '2026-10-25');
});
