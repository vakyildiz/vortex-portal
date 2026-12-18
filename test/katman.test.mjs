/* Katman yalıtımı: şirket kullanıcısı aracı katmanının hiçbir kaydını
   görmemeli. Bu sızıntı bir kez müşteri hareket listesinden yaşandı;
   koşul tek merkezde tutuluyor ve burada sabitleniyor. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { katmanSuzgeci } from '../lib/api.mjs';

test('Y1 — şirket kullanıcısı için aracı kayıtları elenir', () => {
  assert.equal(katmanSuzgeci('SIRKET'), "COALESCE(katman,'SIRKET') <> 'ARACI'");
});

test('Y2 — takma ad verilince sütun nitelenir', () => {
  assert.equal(katmanSuzgeci('SIRKET', 'a'), "COALESCE(a.katman,'SIRKET') <> 'ARACI'");
});

test('Y3 — aracı kullanıcısına süzgeç uygulanmaz', () => {
  assert.equal(katmanSuzgeci('ARACI'), '');
  assert.equal(katmanSuzgeci('ARACI', 'a'), '');
});

test('Y4 — katmanı boş eski kayıtlar şirket sayılır, elenmez', () => {
  // COALESCE olmadan NULL karşılaştırması hiçbir satırı geçirmezdi
  assert.match(katmanSuzgeci('SIRKET'), /COALESCE\(katman,'SIRKET'\)/);
});
