/**
 * Yedek zamanlaması. Hesap değil ama veri kaybına en yakın duran yer:
 * randevu yanlış hesaplanırsa yedek sessizce alınmaz.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randevular, gerekiyorMu, VARSAYILAN } from '../lib/yedek.mjs';

const ayar = (ek = {}) => ({ ...VARSAYILAN, ...ek });
const saat = (h, d = 0) => { const t = new Date(2026, 9, 20, h, d, 0); return t; };

test('Y1 — 3 saatte bir: mesai içinde randevular', () => {
  const r = randevular(ayar({ yedek_siklik: 'uc_saat', yedek_mesai_bas: '09:00', yedek_mesai_bit: '19:00' }));
  assert.deepEqual(r, [9 * 60, 12 * 60, 15 * 60, 18 * 60]);
});

test('Y2 — saat başı: mesai dışına taşmaz', () => {
  const r = randevular(ayar({ yedek_siklik: 'saatlik', yedek_mesai_bas: '09:00', yedek_mesai_bit: '12:00' }));
  assert.deepEqual(r, [9 * 60, 10 * 60, 11 * 60, 12 * 60]);
});

test('Y3 — belirli saatler: mesai dışındakiler elenir', () => {
  const r = randevular(ayar({ yedek_siklik: 'saatler', yedek_saatleri: '07:30,10:15,13:00,23:00',
    yedek_mesai_bas: '09:00', yedek_mesai_bit: '19:00' }));
  assert.deepEqual(r, [10 * 60 + 15, 13 * 60]);
});

test('Y4 — klasör seçilmediyse yedek istenmez (uyarı ekranda gösterilir)', () => {
  assert.equal(gerekiyorMu(saat(14), ayar({ yedek_klasor: '' })), false);
});

test('Y5 — randevusu geçmiş yedek yoksa alınır, alındıysa tekrarlanmaz', () => {
  const klasor = mkdtempSync(join(tmpdir(), 'vortex-yedek-'));
  const a = ayar({ yedek_klasor: klasor, yedek_siklik: 'uc_saat' });

  assert.equal(gerekiyorMu(saat(14), a), true, 'boş klasörde 14:00te 12:00 randevusu kaçmış sayılır');

  const dosya = join(klasor, 'vortex_2026-10-20_1200.db');
  writeFileSync(dosya, 'x');
  const t = saat(12, 1);
  utimesSync(dosya, t, t);
  assert.equal(gerekiyorMu(saat(14), a), false, '12:00 randevusunun yedeği var');
  assert.equal(gerekiyorMu(saat(15, 1), a), true, '15:00 randevusu geldi');
});

test('Y6 — mesai başlamadan yedek istenmez', () => {
  const klasor = mkdtempSync(join(tmpdir(), 'vortex-yedek-'));
  assert.equal(gerekiyorMu(saat(7), ayar({ yedek_klasor: klasor })), false);
});
