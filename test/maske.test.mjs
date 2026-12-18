/* Aracı adı gizleme: değerler çevrilir, anahtarlar asla. Metin üzerinde
 * değiştirince göstergedeki "araci" anahtarı "sirket" olup şirket özetini ezdi. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { degerleriCevir } from '../lib/api.mjs';

const esle = new Map([['araci', 'sirket'], ['Aracı Kullanıcısı', 'Yönetici']]);

test('M1 araci anahtarı yerinde kalır, şirket bloğu ezilmez', () => {
  const g = JSON.parse(degerleriCevir(JSON.stringify({ sirket: { ciro: 10 }, araci: null, teklifler: [] }), esle));
  assert.deepEqual(Object.keys(g), ['sirket', 'araci', 'teklifler']);
  assert.equal(g.sirket.ciro, 10);
  assert.equal(g.araci, null);
});

test('M2 iç içe değerler çevrilir', () => {
  const g = JSON.parse(degerleriCevir(JSON.stringify(
    { aktiviteler: [{ kullanici: 'araci', notlar: 'araci ile konuşuldu' }], hazirlayan: 'Aracı Kullanıcısı' }), esle));
  assert.equal(g.aktiviteler[0].kullanici, 'sirket');
  assert.equal(g.aktiviteler[0].notlar, 'araci ile konuşuldu');   // yalnız tam eşleşme
  assert.equal(g.hazirlayan, 'Yönetici');
});

test('M3 eşleme boşsa cevap aynen döner', () => {
  const j = '{"araci":{"x":1}}';
  assert.equal(degerleriCevir(j, new Map()), j);
});

test('A1 ajan anahtarı yalnız özeti tutan ortamla eşleşir', async () => {
  const { ajanKodu } = await import('../lib/api.mjs');
  const { sha } = await import('../lib/db.mjs');
  const anahtar = 'x'.repeat(43);
  const ortam = `merlin:${sha(anahtar)}`;
  assert.equal(ajanKodu('Bearer ' + anahtar, ortam), 'merlin');
  assert.equal(ajanKodu('Bearer ' + 'y'.repeat(43), ortam), null);
  assert.equal(ajanKodu('Bearer kisa', ortam), null);
  assert.equal(ajanKodu('', ortam), null);
  assert.equal(ajanKodu('Bearer ' + anahtar, ''), null);   // ortam boşsa kimse ajan değil
});
