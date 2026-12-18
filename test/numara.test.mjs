/* Teklif numarası benzersiz olmalı. Aracı kopyaları sonek taşıdığı için
   metin sıralamasında en üste çıkar ve sayacı sıfırlardı; dört teklif aynı
   numarayı aldı. Sınır durumları burada sabitlendi. */
import test from 'node:test';
import assert from 'node:assert/strict';

/** Üreticideki mantığın aynısı, saf hali. */
function sonrakiNumara(mevcut, onek, yil) {
  const kacis = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const kalip = new RegExp(`^${kacis(onek)}-${yil}-(\\d{4})$`);
  let n = 0;
  for (const no of mevcut) {
    const m = kalip.exec(String(no));
    if (m) n = Math.max(n, Number(m[1]));
  }
  let i = n + 1;
  let aday = `${onek}-${yil}-${String(i).padStart(4, '0')}`;
  while (mevcut.includes(aday)) aday = `${onek}-${yil}-${String(++i).padStart(4, '0')}`;
  return aday;
}

test('N1 — boş listede ilk numara 0001', () => {
  assert.equal(sonrakiNumara([], 'ORN', 2026), 'ORN-2026-0001');
});

test('N2 — aracı soneki sayacı sıfırlamaz', () => {
  // Yaşanan hata: metin sırasında en büyük 'ORN-2026-0003-B' idi ve
  // sondaki -(\d+) tutmadığı için sayaç 1'e dönüyordu
  const mevcut = ['ORN-2026-0001', 'ORN-2026-0002', 'ORN-2026-0003',
    'ORN-2026-0001-B', 'ORN-2026-0002-B', 'ORN-2026-0003-B'];
  assert.equal(sonrakiNumara(mevcut, 'ORN', 2026), 'ORN-2026-0004');
});

test('N3 — çok basamaklı aracı soneki de sayılmaz', () => {
  const mevcut = ['ORN-2026-0001', 'ORN-2026-0001-B2', 'ORN-2026-0001-B3'];
  assert.equal(sonrakiNumara(mevcut, 'ORN', 2026), 'ORN-2026-0002');
});

test('N4 — boşluk atlanmış numaralarda en büyükten devam eder', () => {
  assert.equal(sonrakiNumara(['ORN-2026-0001', 'ORN-2026-0007'], 'ORN', 2026), 'ORN-2026-0008');
});

test('N5 — başka şirketin numarası sayaca karışmaz', () => {
  const mevcut = ['ORN-2026-0001', 'ABC-2026-0009', 'SAN-2026-0005'];
  assert.equal(sonrakiNumara(mevcut, 'ORN', 2026), 'ORN-2026-0002');
});

test('N6 — başka yılın numarası sayaca karışmaz', () => {
  assert.equal(sonrakiNumara(['ORN-2025-0042'], 'ORN', 2026), 'ORN-2026-0001');
});

test('N7 — numara doluysa boş olana kadar ilerler', () => {
  const mevcut = ['ORN-2026-0001', 'ORN-2026-0002', 'ORN-2026-0003'];
  assert.equal(sonrakiNumara(mevcut, 'ORN', 2026), 'ORN-2026-0004');
});
