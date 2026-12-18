/* Ortak navlunun siparişlere bölünmesi: paylar toplamı gönderi navlunuyla
   kuruşu kuruşuna eşit olmalı, kuruş farkı görünür biçimde tek paya yazılmalı. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { payBol } from '../lib/api.mjs';

const top = (p) => Math.round(p.reduce((a, x) => a + x, 0) * 100) / 100;

test('N1 — tutar değere göre bölünür, toplam tutar', () => {
  const r = payBol(1000, [15523.9, 3963]);
  assert.equal(top(r.paylar), 1000);
  assert.equal(r.fark, 0);
});

test('N2 — kuruş farkı en büyük paya yazılır ve raporlanır', () => {
  const r = payBol(0.01, [50, 50]);
  assert.equal(top(r.paylar), 0.01);
  assert.notEqual(r.fark, 0);
  assert.ok(r.indeks >= 0);
});

test('N3 — tuhaf tutarlarda da toplam bozulmaz', () => {
  for (const t of [1234.57, 999.99, 100.03, 7, 1800.01, 0.03]) {
    for (const w of [[1, 1, 1], [33.33, 66.67], [2, 7, 11, 13]]) assert.equal(top(payBol(t, w).paylar), t, `${t} / ${w}`);
  }
});

test('N4 — ağırlık yoksa tutarın tamamı ilk siparişe', () => {
  assert.deepEqual(payBol(50, [0, 0]).paylar, [50, 0]);
});
