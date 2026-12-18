/**
 * Spec 13.5 — Hesap çekirdeği için ZORUNLU birim testler.
 * Çalıştırma:  node --test test/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hesapla, hesaplaAraci, karsilastir, birimAlisMaliyeti,
  marjdanMarkup, markuptanMarj, marjdanFiyat, VARSAYILAN_PARAMETRE, maliyetCarpani,
} from '../lib/calc.mjs';

const yakin = (a, b, tol = 0.005) =>
  assert.ok(Math.abs(a - b) < tol, `${a} ≈ ${b} bekleniyordu (fark ${Math.abs(a - b)})`);

const EQUAGAM = { depocuFiyatiTL: 98308.71, indirimliDepocuFiyatiTL: 87698.0368 };
const P = { ...VARSAYILAN_PARAMETRE };

test('1 — 87.698,0368 TL temel, %10 KDV, %5 aracı → 101.291,23 TL birim alış', () => {
  const a = birimAlisMaliyeti(EQUAGAM, P);
  yakin(a.temelFiyatTL, 87698.0368);
  yakin(a.birimAlisTL, 101291.23);
  yakin(maliyetCarpani(P), 1.155, 1e-12);
});

test('2 — aynı ürün, kur 48,00 → 2.110,23 USD birim maliyet', () => {
  const a = birimAlisMaliyeti(EQUAGAM, { ...P, satisKuru: 48 });
  yakin(a.birimAlisUSD, 2110.23);
});

test('3 — indirimli fiyat null ise düz depocu fiyatı, iskontoUygulandi = false', () => {
  const a = birimAlisMaliyeti({ depocuFiyatiTL: 98308.71, indirimliDepocuFiyatiTL: null }, P);
  assert.equal(a.iskontoUygulandi, false);
  yakin(a.temelFiyatTL, 98308.71);
  yakin(a.birimAlisTL, 98308.71 * 1.155);

  const b = birimAlisMaliyeti(EQUAGAM, P);
  assert.equal(b.iskontoUygulandi, true);
});

test('4 — %20 marj girişi → fiyat = maliyet / 0,80; markup %25 raporlanır', () => {
  yakin(marjdanFiyat(100, 20), 125);
  yakin(marjdanMarkup(20), 25);
  yakin(markuptanMarj(25), 20);

  const r = hesapla([{
    urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0,
    marjYuzde: 20, elleFiyatUSD: null, kilitli: false,
  }], P);
  const s = r.satirlar[0];
  yakin(s.birimFiyatUSD, 2110.23 / 0.8, 0.01);
  yakin(s.marjYuzde, 20);
  yakin(s.markupYuzde, 25);

  // Spec 8.5 dönüşüm tablosunun tamamı
  for (const [markup, marj] of [[10, 9.1], [15, 13.0], [20, 16.7], [25, 20.0], [30, 23.1], [50, 33.3]]) {
    yakin(markuptanMarj(markup), marj, 0.06);
  }
});

test('5 — elle fiyat girilen satır kilitlenir, global marj bu satırı atlar', () => {
  const satirlar = [
    { urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false },
    { urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: 3000, kilitli: true },
  ];
  const r = hesapla(satirlar, P);
  yakin(r.satirlar[1].birimFiyatUSD, 3000);

  // Global %40 marj uygula: kilitli satır korunur
  const uygulanmis = satirlar.map((s) => (s.kilitli ? s : { ...s, marjYuzde: 40 }));
  const r2 = hesapla(uygulanmis, P);
  yakin(r2.satirlar[1].birimFiyatUSD, 3000, 1e-9);
  assert.ok(r2.satirlar[0].birimFiyatUSD > r.satirlar[0].birimFiyatUSD);
});

test('6 — kilitli satırda maliyet değişirse fiyat sabit, marj yeniden hesaplanır, toplamlar güncellenir', () => {
  const satir = { urun: EQUAGAM, adet: 2, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: 3000, kilitli: true };
  const a = hesapla([satir], P);

  // Maliyet artışı: kur düşerse TL maliyeti aynı, USD maliyeti yükselir
  const b = hesapla([satir], { ...P, satisKuru: 40 });

  yakin(b.satirlar[0].birimFiyatUSD, 3000, 1e-9);                 // fiyat SABİT
  assert.ok(b.satirlar[0].marjYuzde < a.satirlar[0].marjYuzde);    // marj yeniden hesaplandı
  assert.ok(b.toplam.toplamMaliyetUSD > a.toplam.toplamMaliyetUSD); // toplamlar GÜNCELLENDİ
  yakin(b.toplam.araToplamUSD, 6000, 1e-9);
});

test('7 — navlun hem genel toplama hem kâr hesabına girer; fark ayrı raporlanır', () => {
  const satirlar = [{ urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false }];
  const p = { ...P, navlunYansitilanUSD: 500, navlunGercekUSD: 620 };
  const r = hesapla(satirlar, p);

  yakin(r.toplam.genelToplamUSD, r.toplam.araToplamUSD + 500, 1e-9);
  yakin(r.toplam.navlunFarkiUSD, -120, 1e-9);
  yakin(r.toplam.netKarUSD, r.toplam.brutKarUSD - 120, 1e-9);
  assert.ok(r.toplam.netKarUSD < r.toplam.brutKarUSD, 'gerçek navlun fazlaysa net kâr düşmeli');
});

test('8 — teklif kaydedildikten sonra parametre değişirse kayıtlı teklif değişmez', () => {
  const satirlar = [{ urun: EQUAGAM, adet: 3, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false }];
  const damga = { ...P };                     // teklife damgalanan parametreler
  const kayitli = hesapla(satirlar, damga);

  // Katalog/parametre güncellenir
  const yeniGlobal = { ...P, araciOrani: 0.04, satisKuru: 41 };
  const yeni = hesapla(satirlar, yeniGlobal);

  const tekrar = hesapla(satirlar, damga);    // damgayla yeniden hesap
  yakin(tekrar.toplam.genelToplamUSD, kayitli.toplam.genelToplamUSD, 1e-9);
  assert.notEqual(
    Math.round(yeni.toplam.genelToplamUSD * 100),
    Math.round(kayitli.toplam.genelToplamUSD * 100),
    'yeni parametreyle sonuç farklı olmalı ki test anlamlı olsun',
  );
});

/* ── Ek testler: platforma özgü davranışlar ─────────────────────────────── */

test('E1 — sevkiyat gideri değer bazlı dağıtılır, toplamı korur', () => {
  const satirlar = [
    { urun: { depocuFiyatiTL: 1000, indirimliDepocuFiyatiTL: null }, adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false },
    { urun: { depocuFiyatiTL: 3000, indirimliDepocuFiyatiTL: null }, adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false },
  ];
  const r = hesapla(satirlar, { ...P, sevkiyatGideriUSD: 400 });
  const dagitilan = r.satirlar.reduce((a, s) => a + s.birimSevkiyatUSD * s.adet, 0);
  yakin(dagitilan, 400, 1e-6);
  assert.ok(r.satirlar[1].birimSevkiyatUSD > r.satirlar[0].birimSevkiyatUSD, 'pahalı satır daha çok pay alır');
});

test('E2 — adet bazlı dağıtımda birim sevkiyat gideri eşitlenir', () => {
  const satirlar = [
    { urun: { depocuFiyatiTL: 1000, indirimliDepocuFiyatiTL: null }, adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false },
    { urun: { depocuFiyatiTL: 3000, indirimliDepocuFiyatiTL: null }, adet: 30, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false },
  ];
  const r = hesapla(satirlar, { ...P, sevkiyatGideriUSD: 400, dagitimAnahtari: 'adet' });
  yakin(r.satirlar[0].birimSevkiyatUSD, r.satirlar[1].birimSevkiyatUSD, 1e-9);
  yakin(r.satirlar[0].birimSevkiyatUSD, 10, 1e-9);
});

test('E3 — ARACI katmanı: kâr şirket fiyatının ÜZERİNE biner', () => {
  const sirketSatir = [{ urun: EQUAGAM, adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false }];
  const sirket = hesapla(sirketSatir, P);

  const araciSatir = [{ adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 10, elleFiyatUSD: null, kilitli: false }];
  const araci = hesaplaAraci(sirket, araciSatir, P);

  const sf = sirket.satirlar[0].birimFiyatUSD;
  const af = araci.satirlar[0].birimFiyatUSD;
  assert.ok(af > sf, 'aracı fiyatı şirket fiyatının üzerinde olmalı');
  yakin(af, sf / 0.9, 0.01);
  yakin(araci.satirlar[0].karUSD, (af - sf) * 10, 0.01);

  const k = karsilastir(sirket, araci);
  yakin(k.toplam.farkUSD, (af - sf) * 10, 0.01);
  yakin(k.toplam.birlesikKarUSD, sirket.toplam.netKarUSD + araci.toplam.netKarUSD, 1e-9);
  yakin(k.satirlar[0].musteriyeOranYuzde, 11.111, 0.01);
});

test('E4 — banka ve komisyon oranı kârdan düşülür, satış fiyatını değiştirmez', () => {
  const satirlar = [{ urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false }];
  const a = hesapla(satirlar, P);
  const b = hesapla(satirlar, { ...P, bankaOrani: 1, komisyonOrani: 2 });
  yakin(b.satirlar[0].birimFiyatUSD, a.satirlar[0].birimFiyatUSD, 1e-9);
  yakin(b.satirlar[0].kesintilerUSD, b.satirlar[0].satirToplamiUSD * 0.03, 1e-9);
  assert.ok(b.toplam.netKarUSD < a.toplam.netKarUSD);
});

test('E5 — ara hesaplarda yuvarlama yok; 10.000 adette kayıp oluşmaz', () => {
  const satirlar = [{ urun: { depocuFiyatiTL: 7.7, indirimliDepocuFiyatiTL: null }, adet: 10000, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false }];
  const r = hesapla(satirlar, P);
  const beklenen = (7.7 * 1.155 / 48 / 0.8) * 10000;
  yakin(r.toplam.araToplamUSD, beklenen, 1e-6);
});

test('E6 — marj eşiği altındaki satır işaretlenir', () => {
  const satirlar = [
    { urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0, marjYuzde: 25, elleFiyatUSD: null, kilitli: false },
    { urun: EQUAGAM, adet: 1, birimDegiskenGiderUSD: 0, marjYuzde: 5,  elleFiyatUSD: null, kilitli: false },
  ];
  const r = hesapla(satirlar, { ...P, marjEsigiUyari: 12 });
  assert.equal(r.satirlar[0].esikAltinda, false);
  assert.equal(r.satirlar[1].esikAltinda, true);
  assert.equal(r.toplam.esikAltiSatir, 1);
});

test('E7 — ARACI katmanında navlun aynen geçer: aracı payı = aracı net kârı', () => {
  const sirketSatir = [{ urun: EQUAGAM, adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 20, elleFiyatUSD: null, kilitli: false }];
  const pS = { ...P, navlunYansitilanUSD: 500, navlunGercekUSD: 0 };
  const sirket = hesapla(sirketSatir, pS);

  // Aracı kopyası: navlun müşteriye aynen geçer, aracı bunu şirkete öder
  const pA = { ...P, navlunYansitilanUSD: 500, navlunGercekUSD: 500 };
  const araci = hesaplaAraci(sirket, [{ adet: 10, birimDegiskenGiderUSD: 0, marjYuzde: 12, elleFiyatUSD: null, kilitli: false }], pA);
  const k = karsilastir(sirket, araci);

  yakin(araci.toplam.navlunFarkiUSD, 0, 1e-9);
  yakin(k.toplam.farkUSD, araci.toplam.netKarUSD, 0.01);
  assert.ok(k.toplam.araciTahsilatUSD > k.toplam.sirketTahsilatUSD);
});

test('M1 — miad: Excel seri günü ve yaygın yazımlar AA/YYYY olur', async () => {
  const { miadDuzelt } = await import('../lib/calc.mjs');
  assert.equal(miadDuzelt('46784'), '02/2028');
  assert.equal(miadDuzelt(46966), '08/2028');
  assert.equal(miadDuzelt('01.02.2028'), '02/2028');
  assert.equal(miadDuzelt('2029-04-01'), '04/2029');
  assert.equal(miadDuzelt('02-28'), '02/2028');
  assert.equal(miadDuzelt('05/2029'), '05/2029');
  assert.equal(miadDuzelt(''), '');
  assert.equal(miadDuzelt('belirsiz'), 'belirsiz');
});

test('N1 — gerçek navlun girilmediyse navlun kâra eklenmez, uyarı verilir', async () => {
  const { hesapla: h2 } = await import('../lib/calc.mjs');
  const s = [{ urun: { depocuFiyatiTL: 480 }, adet: 10, marjYuzde: 20 }];
  const a = h2(s, { satisKuru: 48, navlunYansitilanUSD: 1200, navlunGercekUSD: 0 });
  assert.equal(a.toplam.navlunGideriEksik, true);
  yakin(a.toplam.netKarUSD, a.toplam.brutKarUSD, 1e-9);
  yakin(a.toplam.genelToplamUSD, a.toplam.araToplamUSD + 1200, 1e-9);
  const b = h2(s, { satisKuru: 48, navlunYansitilanUSD: 1200, navlunGercekUSD: 900 });
  assert.equal(b.toplam.navlunGideriEksik, false);
  yakin(b.toplam.netKarUSD, b.toplam.brutKarUSD + 300, 1e-9);
  // Bağlı aracı kopyası: gider açıkça girilmiş sayılır
  const c = h2(s, { satisKuru: 48, navlunYansitilanUSD: 500, navlunGercekUSD: 0, navlunGercekGirildi: true });
  yakin(c.toplam.netKarUSD, c.toplam.brutKarUSD + 500, 1e-9);
});

test('N2 — ürün marjı ve markup aynı tabandan; navlun marjı bozmaz', async () => {
  const { hesapla: h2 } = await import('../lib/calc.mjs');
  const s = [{ urun: { depocuFiyatiTL: 480 }, adet: 10, marjYuzde: 20 }];
  const a = h2(s, { satisKuru: 48 });
  const b = h2(s, { satisKuru: 48, navlunYansitilanUSD: 1000, navlunGercekUSD: 400 });
  yakin(a.toplam.ortalamaMarjYuzde, 20, 1e-6);
  yakin(b.toplam.ortalamaMarjYuzde, 20, 1e-6);
  yakin(b.toplam.ortalamaMarkupYuzde, 25, 1e-6);
});

test('N3 — kuruş yuvarlama: satır = birim × adet, kapalıyken değişmez', async () => {
  const { hesapla: h2 } = await import('../lib/calc.mjs');
  const s = [{ urun: { depocuFiyatiTL: 123.45 }, adet: 7, marjYuzde: 23 }];
  const a = h2(s, { satisKuru: 48.7479, kurusYuvarla: true });
  const r = a.satirlar[0];
  yakin(r.birimFiyatUSD, Math.round(r.birimFiyatUSD * 100) / 100, 1e-12);
  yakin(r.satirToplamiUSD, r.birimFiyatUSD * 7, 1e-12);
  const b = h2(s, { satisKuru: 48.7479 });
  assert.notEqual(b.satirlar[0].birimFiyatUSD, Math.round(b.satirlar[0].birimFiyatUSD * 100) / 100);
});

/* ── İÇ PAZAR ─────────────────────────────────────────────────────────
   İhracatta KDV maliyet tabanında kalır ve satışta KDV yoktur.
   İç pazarda alış KDV'si indirilir (maliyete binmez), satış fiyatının
   üstüne KDV eklenir. İki pazar hiçbir rakamda birleşmez. */

const IC = { satisKuru: 1, pazar: 'IC', kdvOrani: 0.10, araciOrani: 0.05 };

test('IC1 — iç pazarda alış KDV\'si maliyete binmez: çarpan 1,05', () => {
  yakin(maliyetCarpani({ ...IC }), 1.05);
  yakin(maliyetCarpani({ ...IC, pazar: 'IHRACAT' }), 1.155);
});

test('IC2 — 1.000 TL depocu, %20 marj → 1.312,50 TL; KDV ayrı 131,25', () => {
  const h = hesapla([{ urun: { depocuFiyatiTL: 1000 }, adet: 10, marjYuzde: 20 }], IC);
  const r = h.satirlar[0];
  yakin(r.birimMaliyetUSD, 1050);            // 1.000 × 1,05
  yakin(r.birimFiyatUSD, 1312.5);            // 1.050 ÷ (1 − 0,20)
  yakin(h.toplam.araToplamUSD, 13125);
  yakin(h.toplam.satisKdvUSD, 1312.5);       // %10
  yakin(h.toplam.odenecekUSD, 14437.5);
  assert.equal(h.toplam.icPazar, true);
});

test('IC3 — satış KDV\'si kâra girmez: devlete ödenir', () => {
  const h = hesapla([{ urun: { depocuFiyatiTL: 1000 }, adet: 10, marjYuzde: 20 }], IC);
  yakin(h.toplam.brutKarUSD, 13125 - 10500);
  yakin(h.toplam.netKarUSD, 2625);
  yakin(h.toplam.ortalamaMarjYuzde, 20);
});

test('IC4 — ihracatta satış KDV\'si yoktur', () => {
  const h = hesapla([{ urun: { depocuFiyatiTL: 1000 }, adet: 10, marjYuzde: 20 }],
    { satisKuru: 40, pazar: 'IHRACAT' });
  assert.equal(h.toplam.icPazar, false);
  yakin(h.toplam.satisKdvUSD, 0);
  yakin(h.toplam.odenecekUSD, h.toplam.genelToplamUSD);
});

test('IC5 — pazar yazılmazsa ihracattır; eski kayıtlar bozulmaz', () => {
  const h = hesapla([{ urun: { depocuFiyatiTL: 1000 }, adet: 1, marjYuzde: 20 }], { satisKuru: 40 });
  assert.equal(h.parametre.pazar, 'IHRACAT');
  assert.equal(h.toplam.icPazar, false);
});

test('IC6 — navlun da KDV matrahına girer', () => {
  const h = hesapla([{ urun: { depocuFiyatiTL: 1000 }, adet: 10, marjYuzde: 20 }],
    { ...IC, navlunYansitilanUSD: 875, navlunGercekUSD: 875 });
  yakin(h.toplam.genelToplamUSD, 14000);
  yakin(h.toplam.satisKdvUSD, 1400);
  yakin(h.toplam.odenecekUSD, 15400);
});

test('MF: 7+2 birim alış maliyetini 7/9 ile çarpar, biçimi bozuk değer etkisiz', async () => {
  const { mfOrani } = await import('../lib/calc.mjs');
  yakin(mfOrani('7+2'), 7 / 9, 1e-9);
  yakin(mfOrani(' 10 + 1 '), 10 / 11, 1e-9);
  assert.equal(mfOrani(''), 1);
  assert.equal(mfOrani('7'), 1);
  assert.equal(mfOrani(null), 1);
  const duz = hesapla([{ urun: EQUAGAM, adet: 9, marjYuzde: 20 }], P).satirlar[0];
  const mf = hesapla([{ urun: EQUAGAM, adet: 9, marjYuzde: 20, mf: '7+2' }], P).satirlar[0];
  yakin(mf.birimAlisUSD, duz.birimAlisUSD * 7 / 9, 1e-6);
  assert.ok(mf.birimFiyatUSD < duz.birimFiyatUSD);
  // Elle USD maliyete de uygulanır; aracı katmanında uygulanmaz
  const el = hesapla([{ sabitCekirdekUSD: 90, adet: 1, marjYuzde: 0, mf: '7+2' }], P).satirlar[0];
  yakin(el.birimAlisUSD, 70, 1e-9);
  const ar = hesaplaAraci({ satirlar: [{ birimFiyatUSD: 100 }] }, [{ adet: 1, marjYuzde: 0, mf: '7+2' }], P).satirlar[0];
  yakin(ar.birimAlisUSD, 100, 1e-9);
});
