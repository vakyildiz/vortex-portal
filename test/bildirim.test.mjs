/**
 * Bildirim gönderimi. Burada hata yapılırsa iki şey olur: ya destek hiç
 * haber alamaz, ya da bozuk bir uç her tıklamada mail üretir.
 */
process.env.VORTEX_BILDIRIM_LOG = '/tmp/vortex-test-bildirim.log';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { rmSync, existsSync, readFileSync } from 'node:fs';
import { gonder, hataBildir, sayaclariSifirla } from '../lib/bildirim.mjs';

const LOG = process.env.VORTEX_BILDIRIM_LOG;
const temizle = () => rmSync(LOG, { force: true });
const satirlar = () => (existsSync(LOG)
  ? readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

function alici(yanitKodu = 200) {
  const gelen = [];
  const s = createServer((req, res) => {
    let g = '';
    req.on('data', (c) => { g += c; });
    req.on('end', () => { gelen.push(JSON.parse(g || '{}')); res.writeHead(yanitKodu).end('{}'); });
  });
  return new Promise((coz) => s.listen(0, '127.0.0.1', () =>
    coz({ gelen, url: `http://127.0.0.1:${s.address().port}/`, kapat: () => s.close() })));
}

const ayar = (webhook, ek = {}) => ({ webhook, kimlik: 'VX-TEST', kurulum_adi: 'Test', gunluk_sinir: 2, ...ek });

test('B1 — adres tanımlıysa gönderilir', async () => {
  temizle();
  const a = await alici();
  const r = await gonder({ tip: 'deneme', mesaj: 'merhaba' }, ayar(a.url));
  a.kapat();
  assert.equal(r.ok, true);
  assert.equal(a.gelen[0].mesaj, 'merhaba');
  assert.equal(a.gelen[0].kurulum, 'VX-TEST');
  assert.ok(a.gelen[0].zaman, 'zaman damgası eklenir');
  assert.equal(satirlar().length, 0, 'gönderilen kayıt yerele yazılmaz');
});

test('B2 — adres yoksa yerel dosyaya yazılır, başarı denmez', async () => {
  temizle();
  const r = await gonder({ tip: 'geri_bildirim', mesaj: 'adres yok' }, ayar(''));
  assert.equal(r.ok, false);
  assert.equal(r.yerel, true);
  assert.equal(satirlar()[0].durum, 'webhook_yok');
});

test('B3 — adres hata dönerse kayıt kaybolmaz', async () => {
  temizle();
  const a = await alici(500);
  const r = await gonder({ tip: 'hata', hata: 'bir şey' }, ayar(a.url));
  a.kapat();
  assert.equal(r.ok, false);
  assert.equal(satirlar()[0].durum, 'gonderilemedi');
});

test('B4 — aynı hata günde bir kez gönderilir', async () => {
  temizle(); sayaclariSifirla();
  const a = await alici();
  const o = { rota: 'GET /api/kur', hata: 'patladı' };
  assert.equal(hataBildir(o, ayar(a.url)).ok, true);
  assert.equal(hataBildir(o, ayar(a.url)).atlandi, 'tekrar');
  await new Promise((r) => setTimeout(r, 120));
  a.kapat();
  assert.equal(a.gelen.length, 1);
});

test('B5 — günlük sınır aşılınca gönderilmez, yerele yazılır', async () => {
  temizle(); sayaclariSifirla();
  const a = await alici();
  const ay = ayar(a.url);                       // sınır 2
  hataBildir({ rota: 'r1', hata: 'a' }, ay);
  hataBildir({ rota: 'r2', hata: 'b' }, ay);
  const ucuncu = hataBildir({ rota: 'r3', hata: 'c' }, ay);
  await new Promise((r) => setTimeout(r, 120));
  a.kapat();
  assert.equal(ucuncu.atlandi, 'sinir');
  assert.equal(a.gelen.length, 2);
  assert.equal(satirlar().at(-1).durum, 'gunluk_sinir');
});
