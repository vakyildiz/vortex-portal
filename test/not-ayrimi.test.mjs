/* Teklif notu ikiye ayrıldı (12.12.2026): müşteriye görünen not proforma
   PDF'ine basılır, dahili not hiçbir müşteri çıktısına girmez. Eski tek
   "notlar" alanı otomatik müşteri notu sayılmaz, silinmez; kullanıcı gözden
   geçirip taşır. Sebep: bir müşteri ORN-2026-0002'de ürün teyidi bekleyen
   11 kalem notu proformaya basılıyordu.

   Testler gerçek veritabanına dokunmaz: lib/ geçici bir klasöre kopyalanır,
   veritabanı orada sıfırdan kurulur. PDF testi tarayıcıdaki pdfUret'i
   jsPDF ile Node'da çalıştırır ve çıkan dosyanın metnine bakar.

   Test proje kökündeki data/ klasörünü hiç okumaz. Sunucuda data/ yalnız
   portal kullanıcısına açıktır (portal kullanıcısı, 750) ve dağıtım betiği testleri
   başka bir kullanıcıyla çalıştırır; 13.12.2026 sabahı data/logo kopyası bu
   yüzden EACCES verip dağıtımı geri aldırdı. Logolar bu testlerin konusu
   değil: seed logo dosyası yoksa şirketleri logosuz kurar. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInThisContext } from 'node:vm';

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const GECICI = mkdtempSync(join(tmpdir(), 'vortex-not-'));
cpSync(join(KOK, 'lib'), join(GECICI, 'lib'), { recursive: true });

const MUSTERI = 'MUSTERI-NOTU-ORNEK Delivery within 3 weeks';
const DAHILI = 'DAHILI-NOT-ORNEK urun teyidi bekleniyor';
const ESKI = 'ESKI-NOT-ORNEK 11 kalem teyit bekliyor';

/* ── Sunucu: veri, kayıt, geçiş ─────────────────────────────────────── */
const { db } = await import(pathToFileURL(join(GECICI, 'lib', 'db.mjs')).href);
const { tohumla } = await import(pathToFileURL(join(GECICI, 'lib', 'seed.mjs')).href);
const { rotalar } = await import(pathToFileURL(join(GECICI, 'lib', 'api.mjs')).href);
tohumla({ sessiz: true, demo: true });
const d = db();
const SIRKET = { kod: 'yonetici', ad: 'Yönetici', rol: 'SIRKET' };
const cagir = (anahtar, params, govde, kullanici = SIRKET) =>
  rotalar[anahtar]({ params, govde, sorgu: {}, kullanici, cerezAta() {} });

/** Not ayrımından önce açılmış gibi bir teklif: yalnız eski "notlar" dolu. */
function eskiTeklif(notlar = ESKI) {
  const sirketId = d.prepare('SELECT id FROM sirket ORDER BY sira LIMIT 1').get().id;
  const r = d.prepare(`INSERT INTO teklif (teklif_no,katman,sirket_id,notlar) VALUES (?,?,?,?)`)
    .run('TST-' + Math.random().toString(36).slice(2, 8), 'SIRKET', sirketId, notlar);
  return Number(r.lastInsertRowid);
}

test('NA1 — geçiş: yeni sütunlar var, eski not yerinde ve müşteri notu sayılmıyor', () => {
  const sut = d.prepare('PRAGMA table_info(teklif)').all().map((c) => c.name);
  for (const s of ['notlar', 'musteri_notlari', 'dahili_notlar', 'eski_not_inceleme']) assert.ok(sut.includes(s), s);
  const id = eskiTeklif();
  const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
  assert.equal(t.notlar, ESKI);
  assert.equal(t.musteri_notlari, null);
  assert.equal(t.eski_not_inceleme, null);
});

test('NA2 — yeni teklif iki notu ayrı alır; eski tek "notlar" gelirse dahili nota yazılır', async () => {
  const a = await cagir('POST /api/teklif', {}, { musteri_notlari: MUSTERI, dahili_notlar: DAHILI });
  const ta = d.prepare('SELECT * FROM teklif WHERE id=?').get(a.id ?? a.teklif?.id);
  assert.equal(ta.musteri_notlari, MUSTERI);
  assert.equal(ta.dahili_notlar, DAHILI);
  assert.equal(ta.notlar, null);

  const b = await cagir('POST /api/teklif', {}, { notlar: DAHILI });
  const tb = d.prepare('SELECT * FROM teklif WHERE id=?').get(b.id ?? b.teklif?.id);
  assert.equal(tb.musteri_notlari, null, 'eski istemcinin notu müşteriye basılmamalı');
  assert.equal(tb.dahili_notlar, DAHILI);
});

test('NA3 — kayıt iki alanı ayrı yazar, eski notu silmez', async () => {
  const id = eskiTeklif();
  await cagir('PUT /api/teklif/:id', { id }, { musteri_notlari: MUSTERI, dahili_notlar: DAHILI });
  const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
  assert.equal(t.musteri_notlari, MUSTERI);
  assert.equal(t.dahili_notlar, DAHILI);
  assert.equal(t.notlar, ESKI, 'eski not silinmemeli');
  assert.equal(t.eski_not_inceleme, null, 'gözden geçirme ayrıca işaretlenir');
});

test('NA4 — eski not gözden geçirilince kim ve ne zaman yazılır, bir kez', async () => {
  const id = eskiTeklif();
  await cagir('PUT /api/teklif/:id', { id }, { dahili_notlar: ESKI, eski_not_incelendi: true });
  const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
  assert.match(t.eski_not_inceleme, /^Yönetici · \d{4}-/);
  assert.equal(t.notlar, ESKI);
  assert.equal(t.musteri_notlari, null);
  await cagir('PUT /api/teklif/:id', { id }, { eski_not_incelendi: true }, { kod: 'satis', ad: 'Satış', rol: 'SIRKET' });
  assert.equal(d.prepare('SELECT eski_not_inceleme FROM teklif WHERE id=?').get(id).eski_not_inceleme, t.eski_not_inceleme);
});

test('NA5 — yenilenmemiş eski ekran notu değiştirirse durdurulur, aynıysa geçer', async () => {
  const id = eskiTeklif();
  await assert.rejects(() => cagir('PUT /api/teklif/:id', { id }, { notlar: 'baska metin' }), (e) => e.durum === 409 || /ikiye ayrıldı/.test(e.message));
  await cagir('PUT /api/teklif/:id', { id }, { notlar: ESKI, gecerlilik: '10 days' });
  const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
  assert.equal(t.notlar, ESKI);
  assert.equal(t.gecerlilik, '10 days');
});

test('NA6 — teklif kopyası iki notu ve eski not durumunu taşır', async () => {
  const id = eskiTeklif();
  d.prepare(`INSERT INTO teklif_satiri (teklif_id,sira,urun_adi,depocu_fiyati_tl,adet) VALUES (?,1,'Urun A',100,5)`).run(id);
  await cagir('PUT /api/teklif/:id', { id }, { musteri_notlari: MUSTERI, dahili_notlar: DAHILI });
  const k = await cagir('POST /api/teklif/:id/kopyala', { id }, {});
  const yeni = d.prepare('SELECT * FROM teklif WHERE id=?').get(k.sirketId ?? k.sirket_id ?? k.id);
  assert.equal(yeni.musteri_notlari, MUSTERI);
  assert.equal(yeni.dahili_notlar, DAHILI);
  assert.equal(yeni.notlar, ESKI);
  assert.equal(yeni.eski_not_inceleme, null, 'kopya da gözden geçirilmemiş sayılır');
});

/* ── Kabul testi: PDF'de yalnız müşteri notu ─────────────────────────── */
// jsPDF ve autoTable tarayıcıdaki gibi küresel olarak yüklenir (modül dışı)
globalThis.window = globalThis;
globalThis.self = globalThis;
for (const f of ['jspdf.umd.min.js', 'jspdf.autotable.min.js']) {
  runInThisContext(readFileSync(join(KOK, 'public', 'vendor', f), 'utf8'));
}
const { jsPDF } = window.jspdf;
let sonPdf = null;
jsPDF.API.save = function () { sonPdf = Buffer.from(this.output('arraybuffer')).toString('latin1'); };

// cikti.js tarayıcı çekirdeğini (document) ister; yerine aynı adlı küçük bir taklit konur
const JS = join(GECICI, 'js');
cpSync(join(KOK, 'public', 'js', 'cikti.js'), join(JS, 'cikti.js'));
writeFileSync(join(JS, 'cekirdek.js'), `export const bildir = () => {};
export const kacis = (v) => String(v ?? '');\n`);
const { pdfUret, musteriNotuOku } = await import(pathToFileURL(join(JS, 'cikti.js')).href);

const SR = { unvan: 'Test Sirket', ticari_ad: 'TEST', renk: '#1E3A5F', banka_adi: 'Bank', iban_usd: 'TR00' };
function pdfMetni(teklif) {
  sonPdf = null;
  const T = { teklif: { teklif_no: 'TST-1', tarih: '2026-12-12', banka_goster: 0, para_birimi: 'USD', ...teklif },
    satirlar: [{ urun_adi: 'Urun A', firma: 'F', mensei: 'TR', etken_madde: 'X', adet: 1 }] };
  const hesap = { satirlar: [{ birimFiyatUSD: 10, satirToplamiUSD: 10 }],
    toplam: { araToplamUSD: 10, navlunYansitilanUSD: 0, genelToplamUSD: 10 } };
  pdfUret(T, hesap, SR);
  assert.ok(sonPdf, 'PDF üretilmedi');
  return sonPdf;
}

test('NA7 — kabul: iki alana farklı metin, PDF\'de yalnız müşteri notu', () => {
  const pdf = pdfMetni({ musteri_notlari: MUSTERI, dahili_notlar: DAHILI });
  assert.ok(pdf.includes('MUSTERI-NOTU-ORNEK'), 'müşteri notu PDF\'de olmalı');
  assert.ok(pdf.includes('NOTES:'));
  assert.ok(!pdf.includes('DAHILI-NOT-ORNEK'), 'dahili not PDF\'e girmemeli');
});

test('NA8 — kabul: gözden geçirilmemiş eski not PDF\'e basılmaz', () => {
  const pdf = pdfMetni({ notlar: ESKI });
  assert.ok(!pdf.includes('ESKI-NOT-ORNEK'));
  assert.ok(!pdf.includes('NOTES:'));
});

test('NA9 — eski not gözden geçirilip taşınmadıysa da basılmaz; yalnız müşteri alanı esas', () => {
  const pdf = pdfMetni({ notlar: ESKI, eski_not_inceleme: 'Yönetici · 2026-12-12', dahili_notlar: ESKI });
  assert.ok(!pdf.includes('ESKI-NOT-ORNEK'));
  assert.equal(musteriNotuOku({ musteri_notlari: '  ' }), '');
  assert.equal(musteriNotuOku({ notlar: 'x' }), '');
});

test('NA10 — kontrol: PDF metni gerçekten okunabiliyor (test kendini kandırmıyor)', () => {
  const pdf = pdfMetni({ musteri_notlari: 'KONTROL-123' });
  assert.ok(pdf.includes('KONTROL-123'));
  assert.ok(readFileSync(join(JS, 'cikti.js'), 'utf8').includes('musteriNotuOku(t)'));
});
