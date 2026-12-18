/* CI kalemleri proformaya, CI'ya dağıtım sınırı, avanstan kapama ve
   soğuk zincir ek kalemleri (15.12.2026).
   - Gönderiye/CI'ya girilen navlun, data logger ve cold chain box şirket
     proformasına kendiliğinden işlenir; proforma hiç düşürülmez.
   - Dağıtım sınırı proforma ile kesinleşmiş CI payından büyük olanıdır
     (Alfa: CI 11.804,09 = mal 10.304,09 + navlun 1.500; proformada navlun yoktu).
   - Açık fatura dağıtılmamış avanstan tek tuşla kapatılır.
   - Data logger ve cold chain box navlun gibi: proformada, gönderide, CI'da,
     caride ayrı kalem; genel toplama girer, kâra gerçek gideri girilince.
   Testler gerçek veritabanına dokunmaz: lib/ geçici klasöre kopyalanır. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hesapla, teklifParametresiOku } from '../lib/calc.mjs';

const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
const GECICI = mkdtempSync(join(tmpdir(), 'vortex-ciprof-'));
cpSync(join(KOK, 'lib'), join(GECICI, 'lib'), { recursive: true });
const yukle = (ad) => import(pathToFileURL(join(GECICI, 'lib', ad)).href);

const { db } = await yukle('db.mjs');
const { tohumla } = await yukle('seed.mjs');
const { rotalar, cariDefter } = await yukle('api.mjs');
tohumla({ sessiz: true, demo: true });
const d = db();
const SIRKET = { kod: 'yonetici', ad: 'Yönetici', rol: 'SIRKET' };
const cagir = (anahtar, params, govde, kullanici = SIRKET, sorgu = {}) =>
  rotalar[anahtar]({ params, govde, sorgu, kullanici, cerezAta() {} });

/* ── Saf hesap ───────────────────────────────────────────────────────── */
const satir = [{ urun: null, sabitCekirdekUSD: 50, adet: 10, elleFiyatUSD: 100, kilitli: true }];

test('CP1 — data logger ve cold chain box genel toplama ayrı kalem olarak girer', () => {
  const h = hesapla(satir, teklifParametresiOku({ navlun_yansitilan: 300, data_logger_yansitilan: 40, soguk_kutu_yansitilan: 60 }));
  assert.equal(h.toplam.araToplamUSD, 1000);
  assert.equal(h.toplam.dataLoggerYansitilanUSD, 40);
  assert.equal(h.toplam.sogukKutuYansitilanUSD, 60);
  assert.equal(h.toplam.genelToplamUSD, 1400);
});

test('CP2 — ek kalem kâra yalnız gerçek gideri girilince girer (navlun kuralı)', () => {
  const tahmini = hesapla(satir, teklifParametresiOku({ data_logger_yansitilan: 40, soguk_kutu_yansitilan: 60 }));
  assert.equal(tahmini.toplam.ekKalemFarkiUSD, 0);
  assert.equal(tahmini.toplam.ekKalemGideriEksik, true);
  const kesin = hesapla(satir, teklifParametresiOku({ data_logger_yansitilan: 40, data_logger_gercek: 25,
    soguk_kutu_yansitilan: 60, soguk_kutu_gercek: 45 }));
  assert.equal(kesin.toplam.ekKalemFarkiUSD, 30);
  assert.equal(kesin.toplam.netKarUSD - kesin.toplam.brutKarUSD, 30);
});

/* ── Uçtan uca ───────────────────────────────────────────────────────── */
let sayac = 0;
/** Onaylı şirket siparişi: tek satır, elle fiyat 100 $ × adet. */
function siparis({ adet = 10, navlun = 0 } = {}) {
  sayac++;
  const sirketId = d.prepare('SELECT id FROM sirket ORDER BY sira LIMIT 1').get().id;
  const musteri = Number(d.prepare('INSERT INTO musteri (unvan) VALUES (?)').run('CP MUSTERI ' + sayac).lastInsertRowid);
  const tid = Number(d.prepare(`INSERT INTO teklif (teklif_no,katman,sirket_id,musteri_id,durum,navlun_yansitilan,siparis_tarihi)
    VALUES (?,?,?,?,'Onaylandı',?,date('now'))`).run('CP-' + sayac, 'SIRKET', sirketId, musteri, navlun).lastInsertRowid);
  d.prepare(`INSERT INTO teklif_satiri (teklif_id,sira,barkod,urun_adi,depocu_fiyati_tl,adet,elle_fiyat_usd,kilitli)
    VALUES (?,1,?,?,1000,?,100,1)`).run(tid, 'CP-BARKOD-' + sayac, 'CP URUN ' + sayac, adet);
  return { tid, musteri };
}

async function gonder(tid, sevk, govde = {}) {
  const g = await cagir('GET /api/sevk-bekleyen', {}, null, SIRKET, { teklif: String(tid) });
  const r = g[0].satirlar[0];
  return cagir('POST /api/sevkiyat', {}, { katman: 'SIRKET', eksik_kapat: true, ...govde,
    satirlar: [{ teklif_id: tid, teklif_satiri_id: r.teklif_satiri_id, barkod: r.barkod, urun_adi: r.urun_adi,
      birim_fiyat_usd: r.birim_fiyat_usd, siparis_adet: r.siparis_adet, sevk_adet: sevk }] });
}
const teklif = (tid) => d.prepare('SELECT * FROM teklif WHERE id=?').get(tid);
const tutar = async (tid) => (await cagir('GET /api/tahsilat/acik', {}, null, SIRKET,
  { musteri: String(teklif(tid).musteri_id), hepsi: '1' })).find((x) => x.id === tid);

test('CP3 — gönderiye girilen navlun ve ek kalemler proformaya işlenir, CI ile proforma aynı olur', async () => {
  const { tid } = siparis();
  const sv = await gonder(tid, 10, { navlun_musteriye: 1500, data_logger_musteriye: 120, soguk_kutu_musteriye: 80 });
  assert.deepEqual(sv.proformaya.map((x) => x.teklif_id), [tid]);
  const t = teklif(tid);
  assert.deepEqual([t.navlun_yansitilan, t.data_logger_yansitilan, t.soguk_kutu_yansitilan], [1500, 120, 80]);
  assert.ok(t.revizyon_no > 0, 'sipariş olmuş proforma revizyon alır');
  assert.equal(d.prepare('SELECT COUNT(*) n FROM proforma_revizyon WHERE teklif_id=?').get(tid).n, 1, 'önceki proforma arşivlenir');

  const k = await cagir('POST /api/sevkiyat/:id/kesinlestir', { id: sv.sevkiyat.id }, {});
  const f = d.prepare('SELECT * FROM fatura WHERE id=?').get(k.fatura.id);
  assert.deepEqual([f.mal_tutar, f.navlun, f.data_logger, f.soguk_kutu, f.toplam], [1000, 1500, 120, 80, 2700]);
  assert.equal((await tutar(tid)).tutar, 2700, 'sipariş borcu CI ile aynı');
});

test('CP4 — proforma düşürülmez: kısmi gönderide küçük navlun proformadaki tahmini ezmez', async () => {
  const { tid } = siparis({ navlun: 2000 });
  const sv = await gonder(tid, 4, { navlun_musteriye: 500, eksik_kapat: false });
  assert.deepEqual(sv.proformaya, []);
  assert.equal(teklif(tid).navlun_yansitilan, 2000);
});

test('CP5 — gönderi düzenlenip navlun artırılınca proforma izler; navluna dokunmayan düzenleme proformayı değiştirmez', async () => {
  const { tid } = siparis();
  const sv = await gonder(tid, 10, { navlun_musteriye: 100 });
  assert.equal(teklif(tid).navlun_yansitilan, 100);
  const r1 = await cagir('PUT /api/sevkiyat/:id', { id: sv.sevkiyat.id }, { takip_no: 'X1' });
  assert.deepEqual(r1.proformaya, []);
  const r2 = await cagir('PUT /api/sevkiyat/:id', { id: sv.sevkiyat.id }, { navlun_musteriye: 250, soguk_kutu_musteriye: 40 });
  assert.equal(r2.proformaya[0].teklif_id, tid);
  assert.deepEqual([teklif(tid).navlun_yansitilan, teklif(tid).soguk_kutu_yansitilan], [250, 40]);
});

/** Alfa'nın eski kaydı: CI'da navlun var, proformada yok (eşitleme yokken kesilmiş). */
async function alfaKaydi() {
  const { tid, musteri } = siparis();
  const sv = await gonder(tid, 10);
  d.prepare('UPDATE sevkiyat SET navlun_musteriye=1500 WHERE id=?').run(sv.sevkiyat.id);   // eşitleme olmadan
  const kes = rotalar['POST /api/sevkiyat/:id/kesinlestir'];
  d.prepare(`UPDATE teklif SET navlun_yansitilan=0 WHERE id=?`).run(tid);
  // Eski davranış: CI doğrudan kesilir (proformaya işleme sonrası eklendi)
  const f = await kes({ params: { id: sv.sevkiyat.id }, govde: {}, sorgu: {}, kullanici: SIRKET, cerezAta() {} });
  d.prepare(`UPDATE teklif SET navlun_yansitilan=0 WHERE id=?`).run(tid);
  return { tid, musteri, fatura: f.fatura };
}

test('CP6 — Alfa: CI proformadan büyükse sipariş bakiyesi CI kadardır, satır açık görünür, 1.500 dağıtılabilir', async () => {
  const { tid, musteri, fatura } = await alfaKaydi();
  assert.equal(fatura.toplam, 2500);
  // Ödenen mal kısmı
  await cagir('POST /api/tahsilat', {}, { musteri_id: musteri, katman: 'SIRKET', tarih: '2026-12-01', tutar: 1000,
    dagitimlar: [{ teklif_id: tid, tutar: 1000 }] });
  const acik = await tutar(tid);
  assert.equal(acik.tutar, 2500);
  assert.equal(acik.bakiye, 1500, 'formda soluk değil, 1.500 açık');
  // 14.12 ödemesi önce avansta, sonra 1.500'ü bu siparişe dağıtılır (eskiden "açık bakiyesi 0" hatası)
  const o = await cagir('POST /api/tahsilat', {}, { musteri_id: musteri, katman: 'SIRKET', tarih: '2026-12-14', tutar: 13000,
    dagitimlar: [{ teklif_id: tid, tutar: 1500 }] });
  assert.ok(o);
  const df = cariDefter('SIRKET', musteri);
  assert.equal(df.belgeler.find((b) => b.fatura_id === fatura.id).kalan, 0);
  assert.equal(df.ozet.USD.avans, 11500);
});

test('CP7 — açık fatura avanstan kapatılır: önizleme yazmaz, onay CI\'yı kapatır', async () => {
  const { tid, musteri, fatura } = await alfaKaydi();
  await cagir('POST /api/tahsilat', {}, { musteri_id: musteri, katman: 'SIRKET', tarih: '2026-12-01', tutar: 1000,
    dagitimlar: [{ teklif_id: tid, tutar: 1000 }] });
  await cagir('POST /api/tahsilat', {}, { musteri_id: musteri, katman: 'SIRKET', tarih: '2026-12-14', tutar: 13000, dagitimlar: [] });
  const govde = { katman: 'SIRKET', musteri_id: musteri, anahtar: 'F' + fatura.id };
  const on = await cagir('POST /api/tahsilat/belge-avanstan-kapat', {}, { ...govde, onizleme: true });
  assert.equal(on.kapanan, 1500);
  assert.equal(cariDefter('SIRKET', musteri).belgeler.find((b) => b.fatura_id === fatura.id).kalan, 1500, 'önizleme yazmaz');
  const r = await cagir('POST /api/tahsilat/belge-avanstan-kapat', {}, govde);
  assert.equal(r.belge_kalan, 0);
  const df = cariDefter('SIRKET', musteri);
  assert.equal(df.ozet.USD.acik_fatura, 0);
  assert.equal(df.ozet.USD.avans, 11500);
  await assert.rejects(cagir('POST /api/tahsilat/belge-avanstan-kapat', {}, govde), /kapalı/);
});

test('CP8 — avans yoksa avanstan kapama durur', async () => {
  const { musteri, fatura } = await alfaKaydi();
  await assert.rejects(cagir('POST /api/tahsilat/belge-avanstan-kapat', {},
    { katman: 'SIRKET', musteri_id: musteri, anahtar: 'F' + fatura.id }), /avansı yok/);
});

test('CP9 — aracı kopyası ek kalemleri izler; aracı CI\'da aracı payı ayrı satırdır', async () => {
  const ARACI = { kod: 'AR', ad: 'Aracı', rol: 'ARACI' };
  const { tid } = siparis();
  const a = await cagir('POST /api/teklif/:id/araci-kopya', { id: tid }, {}, ARACI);
  const aid = a.teklif.id;
  const sv = await gonder(tid, 10, { navlun_musteriye: 300, data_logger_musteriye: 50, soguk_kutu_musteriye: 70 });
  const at = teklif(aid);
  assert.deepEqual([at.data_logger_yansitilan, at.data_logger_gercek, at.soguk_kutu_yansitilan, at.soguk_kutu_gercek],
    [50, 50, 70, 70], 'aracı şirketin yansıttığını maliyet olarak alır, aynısını yansıtır');
  const k = await cagir('POST /api/sevkiyat/:id/kesinlestir', { id: sv.sevkiyat.id }, {}, ARACI);
  const f = d.prepare('SELECT * FROM fatura WHERE id=?').get(k.fatura.id);
  assert.equal(f.katman, 'ARACI');
  assert.deepEqual([f.navlun, f.data_logger, f.soguk_kutu], [300, 50, 70]);
  assert.equal(f.toplam, Math.round((f.mal_tutar + 420) * 100) / 100);
});

test('CP10 — geriye dönük eşitleme: önce yalnız listeler, --uygula ile proformayı CI\'ya çıkarır', async () => {
  const { ciProformaFarklari } = await yukle('api.mjs');
  const { tid } = await alfaKaydi();
  const no = teklif(tid).teklif_no;
  const liste = ciProformaFarklari({ teklifNo: no });
  assert.deepEqual(liste[0].kalemler, [{ kalem: 'Navlun', eski: 0, yeni: 1500 }]);
  assert.equal(teklif(tid).navlun_yansitilan, 0, 'liste yazmaz');
  ciProformaFarklari({ teklifNo: no, uygula: true });
  assert.equal(teklif(tid).navlun_yansitilan, 1500);
  assert.deepEqual(ciProformaFarklari({ teklifNo: no }), []);
});
