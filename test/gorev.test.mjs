/* Görevler: kullanıcılar birbirine iş atar (Vortex, 16.12.2026).
   Testler gerçek veritabanına dokunmaz: lib/ geçici klasöre kopyalanır. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const GECICI = mkdtempSync(join(tmpdir(), 'vortex-gorev-'));
cpSync(join(KOK, 'lib'), join(GECICI, 'lib'), { recursive: true });

const { db } = await import(pathToFileURL(join(GECICI, 'lib', 'db.mjs')).href);
const { tohumla } = await import(pathToFileURL(join(GECICI, 'lib', 'seed.mjs')).href);
const { rotalar } = await import(pathToFileURL(join(GECICI, 'lib', 'api.mjs')).href);
const { kullaniciYetkileri } = await import(pathToFileURL(join(GECICI, 'lib', 'yetki.mjs')).href);
tohumla({ sessiz: true, demo: true });
const d = db();

const kisi = (kod) => {
  const u = d.prepare('SELECT id,kod,ad,rol,yetki_json FROM kullanici WHERE kod=?').get(kod);
  return { ...u, yetkiler: kullaniciYetkileri(u) };
};
const YON = kisi('yonetici'), OFIS = kisi('ofis'), TED = kisi('tedarik'), SAT = kisi('satis');
// Satış kullanıcısının kullanıcı yönetme yetkisi kaldırılır: sıradan şirket kullanıcısı gibi davranır
SAT.yetkiler = SAT.yetkiler.filter((y) => y !== 'kullanici_yonet');
const cagir = (anahtar, kullanici, { params = {}, govde = {}, sorgu = {} } = {}) =>
  rotalar[anahtar]({ params, govde, sorgu, kullanici, cerezAta() {} });
const reddeder = async (p, kod) => { await assert.rejects(p, (e) => e.kod === kod); };

const musteriId = Number(d.prepare(`INSERT INTO musteri (unvan) VALUES ('GIZLI MUSTERI')`).run().lastInsertRowid);

test('G1 — yönetici ofise görev atar; ofis "bana" listesinde görür, tedarik görmez', async () => {
  const g = await cagir('POST /api/gorev', YON, { govde: { baslik: 'Fiyat listesini güncelle', atanan_id: OFIS.id,
    son_tarih: '2026-12-20', oncelik: 'yuksek', musteri_id: musteriId } });
  assert.equal(g.atanan_ad, OFIS.ad);
  assert.equal(g.durum, 'Açık');
  const ofisin = await cagir('GET /api/gorev', OFIS, { sorgu: { kapsam: 'bana' } });
  assert.ok(ofisin.some((x) => x.id === g.id));
  const tedarikin = await cagir('GET /api/gorev', TED, { sorgu: { kapsam: 'bana' } });
  assert.ok(!tedarikin.some((x) => x.id === g.id));
  const sayac = await cagir('GET /api/gorev/sayac', OFIS);
  assert.equal(sayac.acik, 1);
});

test('G2 — atanan durumu ilerletir ama içeriği değiştiremez', async () => {
  const g = await cagir('POST /api/gorev', YON, { govde: { baslik: 'Numune gönder', atanan_id: OFIS.id } });
  const s = await cagir('PUT /api/gorev/:id', OFIS, { params: { id: g.id }, govde: { durum: 'Tamamlandı' } });
  assert.equal(s.durum, 'Tamamlandı');
  assert.ok(s.tamamlanma);
  await reddeder(cagir('PUT /api/gorev/:id', OFIS, { params: { id: g.id }, govde: { baslik: 'Değişti' } }), 403);
  const kapali = await cagir('GET /api/gorev', OFIS, { sorgu: { kapsam: 'bana', durum: 'kapali' } });
  assert.ok(kapali.some((x) => x.id === g.id));
});

test('G3 — tedarik personeli görev açar; ona müşteri ve teklif bilgisi gitmez', async () => {
  const g = await cagir('POST /api/gorev', TED, { govde: { baslik: 'Depo sayımı', atanan_id: YON.id, musteri_id: musteriId } });
  assert.equal(d.prepare('SELECT musteri_id FROM gorev WHERE id=?').get(g.id).musteri_id, null);
  const yg = await cagir('POST /api/gorev', YON, { govde: { baslik: 'Koli etiketi', atanan_id: TED.id, musteri_id: musteriId } });
  const liste = await cagir('GET /api/gorev', TED, { sorgu: { kapsam: 'bana' } });
  const x = liste.find((r) => r.id === yg.id);
  assert.ok(x);
  assert.equal(x.musteri_unvan, undefined);
  assert.equal(x.musteri_id, undefined);
});

test('G4 — başkasının görevi görünmez; tüm görevler ve silme yetkiye bağlı', async () => {
  const g = await cagir('POST /api/gorev', YON, { govde: { baslik: 'Gizli iş', atanan_id: OFIS.id } });
  await reddeder(cagir('PUT /api/gorev/:id', SAT, { params: { id: g.id }, govde: { durum: 'Devam' } }), 404);
  await reddeder(cagir('GET /api/gorev', SAT, { sorgu: { kapsam: 'hepsi' } }), 403);
  const hepsi = await cagir('GET /api/gorev', YON, { sorgu: { kapsam: 'hepsi', durum: 'hepsi' } });
  assert.ok(hepsi.some((x) => x.id === g.id));
  await reddeder(cagir('DELETE /api/gorev/:id', OFIS, { params: { id: g.id } }), 403);
  await cagir('DELETE /api/gorev/:id', YON, { params: { id: g.id } });
  assert.equal(d.prepare('SELECT COUNT(*) c FROM gorev WHERE id=?').get(g.id).c, 0);
});

test('G5 — geçersiz girdi reddedilir', async () => {
  await reddeder(cagir('POST /api/gorev', YON, { govde: { baslik: '  ' } }), 400);
  await reddeder(cagir('POST /api/gorev', YON, { govde: { baslik: 'x', atanan_id: 99999 } }), 400);
  await reddeder(cagir('POST /api/gorev', YON, { govde: { baslik: 'x', son_tarih: '20.12.2026' } }), 400);
  await reddeder(cagir('POST /api/gorev', YON, { govde: { baslik: 'x', oncelik: 'acil' } }), 400);
  const kendine = await cagir('POST /api/gorev', SAT, { govde: { baslik: 'Kendime not' } });
  assert.equal(kendine.atanan_id, SAT.id);
});

test('G6 — atama maili atanan kişiye gider; kendine atanana gitmez', async () => {
  d.prepare('UPDATE kullanici SET eposta=? WHERE id=?').run('ofis@ornek.invalid', OFIS.id);
  d.prepare('UPDATE kullanici SET eposta=? WHERE id=?').run('satis@ornek.invalid', SAT.id);
  const giden = [];
  const eskiFetch = globalThis.fetch;
  process.env.VORTEX_BILDIRIM_URL = 'https://kanca.invalid/x';
  globalThis.fetch = async (_u, o) => { giden.push(JSON.parse(o.body)); return { ok: true, status: 200 }; };
  try {
    await cagir('POST /api/gorev', YON, { govde: { baslik: 'Teklifi ara', atanan_id: OFIS.id, musteri_id: musteriId } });
    await cagir('POST /api/gorev', SAT, { govde: { baslik: 'Kendi işim' } });
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    globalThis.fetch = eskiFetch;
    delete process.env.VORTEX_BILDIRIM_URL;
  }
  assert.equal(giden.length, 1);
  assert.equal(giden[0].tur, 'gorev');
  assert.equal(giden[0].alici, 'ofis@ornek.invalid');
  assert.match(giden[0].html, /Teklifi ara/);
  assert.match(giden[0].html, /GIZLI MUSTERI/);
});
