/* Aracı kopyasında notlar (13.12.2026). Müşteriye görünen not şirket teklifi
   ile bağlı aracı kopyasında ortaktır: hangisinde değişirse öbürüne de yazılır.
   Dahili not her katmanın kendisinindir, hiç eşitlenmez. Sebep: şirket
   tarafında düzeltilen not aracı kopyasında eski kalıyordu, aracı tarafında
   da not alanları kilitliydi.

   not-ayrimi.test.mjs gibi: lib/ geçici klasöre kopyalanır, veritabanı orada
   sıfırdan kurulur, proje kökündeki data/ klasörü hiç okunmaz. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const GECICI = mkdtempSync(join(tmpdir(), 'vortex-araci-not-'));
cpSync(join(KOK, 'lib'), join(GECICI, 'lib'), { recursive: true });

const { db, musteriNotlariniEsitle } = await import(pathToFileURL(join(GECICI, 'lib', 'db.mjs')).href);
const { tohumla } = await import(pathToFileURL(join(GECICI, 'lib', 'seed.mjs')).href);
const { rotalar } = await import(pathToFileURL(join(GECICI, 'lib', 'api.mjs')).href);
tohumla({ sessiz: true, demo: true });
const d = db();
const SIRKET = { kod: 'yonetici', ad: 'Yönetici', rol: 'SIRKET' };
const ARACI = { kod: 'AR', ad: 'Aracı', rol: 'ARACI' };
const cagir = (anahtar, params, govde, kullanici = SIRKET) =>
  rotalar[anahtar]({ params, govde, sorgu: {}, kullanici, cerezAta() {} });
const oku = (id) => d.prepare('SELECT * FROM teklif WHERE id=?').get(id);

/** Bir şirket teklifi ve ona bağlı aracı kopyası. */
async function cift({ musteri = null, dahili = null } = {}) {
  const sirketId = d.prepare('SELECT id FROM sirket ORDER BY sira LIMIT 1').get().id;
  const id = Number(d.prepare(`INSERT INTO teklif (teklif_no,katman,sirket_id,musteri_notlari,dahili_notlar)
    VALUES (?,?,?,?,?)`).run('TST-' + Math.random().toString(36).slice(2, 8), 'SIRKET', sirketId, musteri, dahili)
    .lastInsertRowid);
  d.prepare(`INSERT INTO teklif_satiri (teklif_id,sira,urun_adi,depocu_fiyati_tl,adet) VALUES (?,1,'Urun A',100,5)`).run(id);
  const a = await cagir('POST /api/teklif/:id/araci-kopya', { id }, {}, ARACI);
  return { sid: id, aid: a.teklif.id };
}

test('AN1 — yeni aracı kopyası müşteri notunu alır, dahili notla boş başlar', async () => {
  const { sid, aid } = await cift({ musteri: 'MUSTERI-1', dahili: 'SIRKET-DAHILI-1' });
  assert.equal(oku(aid).musteri_notlari, 'MUSTERI-1');
  assert.equal(oku(aid).dahili_notlar, null, 'şirketin dahili notu aracıya taşınmamalı');
  assert.equal(oku(sid).dahili_notlar, 'SIRKET-DAHILI-1');
});

test('AN2 — şirkette değişen müşteri notu aracıya yansır; dahili not yansımaz', async () => {
  const { sid, aid } = await cift({ musteri: 'eski' });
  await cagir('PUT /api/teklif/:id', { id: aid }, { dahili_notlar: 'ARACI-DAHILI' }, ARACI);
  await cagir('PUT /api/teklif/:id', { id: sid }, { musteri_notlari: 'YENI-SIRKETTEN', dahili_notlar: 'SIRKET-DAHILI' });
  assert.equal(oku(aid).musteri_notlari, 'YENI-SIRKETTEN');
  assert.equal(oku(aid).dahili_notlar, 'ARACI-DAHILI', 'aracının dahili notu ezilmemeli');
  assert.equal(oku(sid).dahili_notlar, 'SIRKET-DAHILI');
});

test('AN3 — aracıda düzenlenen müşteri notu şirkete yansır; dahili not yansımaz', async () => {
  const { sid, aid } = await cift({ musteri: 'eski', dahili: 'SIRKET-DAHILI' });
  const cevap = await cagir('PUT /api/teklif/:id', { id: aid },
    { musteri_notlari: 'YENI-ARACIDAN', dahili_notlar: 'ARACI-DAHILI' }, ARACI);
  assert.equal(cevap.teklif.musteri_notlari, 'YENI-ARACIDAN');
  assert.equal(cevap.teklif.dahili_notlar, 'ARACI-DAHILI');
  assert.equal(oku(sid).musteri_notlari, 'YENI-ARACIDAN');
  assert.equal(oku(sid).dahili_notlar, 'SIRKET-DAHILI', 'şirketin dahili notu ezilmemeli');
});

test('AN4 — müşteri notu gönderilmeyen kayıt öbür taraftaki notu ezmez', async () => {
  const { sid, aid } = await cift({ musteri: 'eski' });
  await cagir('PUT /api/teklif/:id', { id: sid }, { musteri_notlari: 'SIRKETTE-YENI' });
  // Aracı ekranı yalnız marjı ve dahili notu değiştirdi; müşteri notunu göndermez
  await cagir('PUT /api/teklif/:id', { id: aid }, { global_marj_yuzde: 12, dahili_notlar: 'x' }, ARACI);
  assert.equal(oku(sid).musteri_notlari, 'SIRKETTE-YENI');
  assert.equal(oku(aid).musteri_notlari, 'SIRKETTE-YENI');
});

test('AN5 — şirket kullanıcısı aracı kopyasını göremez ve notunu yazamaz', async () => {
  const { aid } = await cift();
  await assert.rejects(() => cagir('PUT /api/teklif/:id', { id: aid }, { musteri_notlari: 'x' }), (e) => e.durum === 404 || /bulunamadı/.test(e.message));
  assert.equal(oku(aid).musteri_notlari, null);
});

test('AN6 — bağsız teklifte (aracı kopyası yok) not yalnız kendisine yazılır', async () => {
  const sirketId = d.prepare('SELECT id FROM sirket ORDER BY sira LIMIT 1').get().id;
  const id = Number(d.prepare(`INSERT INTO teklif (teklif_no,katman,sirket_id) VALUES ('TST-YALNIZ','SIRKET',?)`)
    .run(sirketId).lastInsertRowid);
  const once = d.prepare(`SELECT COUNT(*) n FROM teklif WHERE musteri_notlari='YALNIZ'`).get().n;
  await cagir('PUT /api/teklif/:id', { id }, { musteri_notlari: 'YALNIZ' });
  assert.equal(d.prepare(`SELECT COUNT(*) n FROM teklif WHERE musteri_notlari='YALNIZ'`).get().n, once + 1);
});

test('AN7 — geçiş: ayrışmış çiftte şirket notu esas, aracının farklı notu dahili notuna taşınır', async () => {
  const { sid, aid } = await cift({ musteri: 'ilk' });
  d.prepare(`UPDATE teklif SET musteri_notlari='SIRKET-GUNCEL' WHERE id=?`).run(sid);
  d.prepare(`UPDATE teklif SET musteri_notlari='ARACI-ESKI', dahili_notlar='ARACI-DAHILI' WHERE id=?`).run(aid);
  const bos = await cift({ musteri: 'ilk' });
  d.prepare(`UPDATE teklif SET musteri_notlari='SADECE-SIRKET' WHERE id=?`).run(bos.sid);
  d.prepare(`UPDATE teklif SET musteri_notlari=NULL WHERE id=?`).run(bos.aid);

  assert.ok(musteriNotlariniEsitle(d) >= 2);
  const a = oku(aid);
  assert.equal(a.musteri_notlari, 'SIRKET-GUNCEL');
  assert.match(a.dahili_notlar, /^ARACI-DAHILI\n\n\[Şirket teklifiyle eşitlenmeden önceki müşteri notu\]\nARACI-ESKI$/);
  assert.equal(oku(sid).musteri_notlari, 'SIRKET-GUNCEL', 'şirket tarafı değişmemeli');
  assert.equal(oku(bos.aid).musteri_notlari, 'SADECE-SIRKET');
  assert.equal(oku(bos.aid).dahili_notlar, null, 'boş not için dahili nota bir şey eklenmez');
  assert.equal(musteriNotlariniEsitle(d), 0, 'ikinci çalıştırma iş yapmaz');
});

test('AN8 — ekran: aracı kopyasında not kutuları kilitlenmez, müşteri notu yalnız değişince gönderilir', () => {
  const js = readFileSync(join(KOK, 'public', 'js', 'gorunum-teklif.js'), 'utf8');
  const kilit = js.slice(js.indexOf('if (bagliKopya()) {\n    // Banka'), js.indexOf("'<span class=\"etiket et-amber sirketten-etiket\""));
  assert.ok(kilit.includes("'a-musteri_notlari'") && kilit.includes("'a-dahili_notlar'"), 'not kutuları kilit dışında olmalı');
  assert.ok(/_musteri_notu_degisti \? \{ musteri_notlari/.test(js), 'müşteri notu koşullu gönderilmeli');
});
