/**
 * Toplu ürün eşleştirme testleri.
 * Bu kurallar hasta güvenliğiyle ilgilidir: yanlış doz veya yanlış form
 * göndermek gerçek zarar doğurur. Eşiklerin gevşemesi buradan yakalanır.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metniAyristir, skor, normalize, tokenlar, sayilar, durumBelirle, ESIK }
  from '../lib/eslestir.mjs';

const yuksek = (a, b, en = 0.9) =>
  assert.ok(skor(a, b) >= en, `"${a}" ↔ "${b}" ≥ ${en} bekleniyordu, ${skor(a, b).toFixed(3)} çıktı`);
const dusuk = (a, b, tavan = ESIK.kesin) =>
  assert.ok(skor(a, b) < tavan, `"${a}" ↔ "${b}" < ${tavan} bekleniyordu, ${skor(a, b).toFixed(3)} çıktı`);

test('A1 — sondaki adet sekme, virgül, noktalı virgül ve çift boşlukla okunur', () => {
  const r = metniAyristir([
    'KEPPRA 500 MG 50 FILM TABLET\t500',
    'CRESTOR 10 MG 28 FILM TABLET, 320',
    'XARELTO 15 MG 28 FILM KAPLI TABLET   100',
    'BUSCOPAN 10 MG KAPLI TABLET (20 TABLET);100',
    '200 x ZYRTEC 10 MG 20 FILM TABLET',
  ].join('\n'));
  assert.deepEqual(r.map((x) => x.adet), [500, 320, 100, 100, 200]);
  assert.equal(r[0].ad, 'KEPPRA 500 MG 50 FILM TABLET');
  assert.equal(r[4].ad, 'ZYRTEC 10 MG 20 FILM TABLET');
});

test('A2 — baştaki sıra numarası atılır, ürün adındaki sayı adet sanılmaz', () => {
  const r = metniAyristir([
    '1. ALDACTONE 100 MG 16 TABLET\t100',
    '2) TOFRANIL 25 MG 50 DRAJE\t50',
    'ATARAX 30 FILM TABLET',
    'DEVIT-3 300.000 I.U./ML I.M./ORAL COZELTI ICEREN AMPUL\t100',
  ].join('\n'));
  assert.equal(r[0].ad, 'ALDACTONE 100 MG 16 TABLET');
  assert.equal(r[0].adet, 100);
  assert.equal(r[1].ad, 'TOFRANIL 25 MG 50 DRAJE');
  assert.equal(r[2].adet, 1, 'adet yoksa 1 kabul edilir');
  assert.equal(r[2].ad, 'ATARAX 30 FILM TABLET', 'ambalaj sayısı adet sayılmamalı');
  assert.equal(r[3].adet, 100);
});

test('A3 — doz farkı kesin eşleşme saymaz', () => {
  yuksek('KEPPRA 500 MG 50 FILM TABLET', 'KEPPRA 500 MG 50 FILM TABLET', 0.99);
  dusuk('KEPPRA 500 MG 50 FILM TABLET', 'KEPPRA 250 MG 50 FILM TABLET');
  dusuk('CRESTOR 10 MG 28 FILM TABLET', 'CRESTOR 20 MG 28 FILM TABLET');
  dusuk('ARICEPT 10 MG FILM KAPLI TABLET (28 TABLET)', 'ARICEPT 5 MG FILM KAPLI TABLET (28 TABLET)');
});

test('A4 — farmasötik form ayrımı korunur: krem ile merhem aynı değildir', () => {
  yuksek('Dermovate krem', 'DERMOVATE % 0,05 50 GR KREM');
  dusuk('Dermovate krem', 'DERMOVATE % 0,05 50 GR MERHEM');
  yuksek('Dermovate merhem', 'DERMOVATE % 0,05 50 GR MERHEM');
  dusuk('Dermovate merhem', 'DERMOVATE % 0,05 50 GR KREM');
});

test('A5 — marka varyantı ayrımı: BUSCOPAN ile BUSCOPAN PLUS farklı üründür', () => {
  dusuk('BUSCOPAN 10 MG KAPLI TABLET (20 TABLET)',
        'BUSCOPAN PLUS 10 MG / 500 MG FILM KAPLI TABLET (20 TABLET)');
  yuksek('BUSCOPAN PLUS 10 MG / 500 MG FILM KAPLI TABLET (20 TABLET)',
         'BUSCOPAN PLUS 10 MG / 500 MG FILM KAPLI TABLET (20 TABLET)', 0.99);
  dusuk('PONSTAN FORT 500 MG 20 TABLET', 'PONSTAN 250 MG 20 KAPSUL');
});

test('A6 — kısa ve büyük-küçük harf karışık isimler eşleşir', () => {
  yuksek('KEPPRA 500', 'KEPPRA 500 MG 50 FILM TABLET');
  yuksek('xarelto 15', 'XARELTO 15 MG 28 FILM KAPLI TABLET');
  yuksek('Galvus Met 50/850', 'GALVUS MET 50/850 MG 60 TABLET');
  yuksek('travocort', 'TRAVOCORT KREM 15 GR');
});

test('A7 — Türkçe karakterler Latin karşılığıyla eşleşir', () => {
  assert.equal(normalize('İLAÇ ÇÖZELTİ'), 'ILAC COZELTI');
  yuksek('VENOFER 100 MG/5 ML IV ENJEKSIYONLUK COZELTI',
         'VENOFER 100 MG/5 ML IV ENJEKSİYONLUK ÇÖZELTİ');
});

test('A8 — alakasız ürün eşleşmez', () => {
  // Ortak form sözcüğü ("TABLET") küçük bir puan verir; önemli olan eşiğin altında kalması
  const s = skor('KEPPRA 500 MG 50 FILM TABLET', 'CRESTOR 10 MG 28 FILM TABLET');
  assert.ok(s < ESIK.supheli, `alakasız ürün eşiğin altında olmalı, ${s.toFixed(3)} çıktı`);
  assert.equal(durumBelirle(s), 'yok');
  assert.equal(durumBelirle(skor('OLMAYAN ILAC XYZ 999 MG', 'EQUAGAM 50 MG/ML')), 'yok');
  assert.equal(skor('ZYRTEC', 'KEPPRA 500 MG 50 FILM TABLET'), 0, 'hiç ortak sözcük yoksa sıfır');
});

test('A9 — doz sayıları asla elenmez', () => {
  assert.deepEqual(sayilar('KEPPRA 500 MG 50 FILM TABLET'), ['500', '50']);
  assert.ok(tokenlar('KEPPRA 500 MG 50 FILM TABLET').includes('500'));
  assert.ok(!tokenlar('KEPPRA 500 MG 50 FILM TABLET').includes('MG'), 'birim elenir');
  assert.ok(tokenlar('DERMOVATE 50 GR KREM').includes('KREM'), 'form korunur');
});

test('A10 — boş satır, başlık ve yorum satırları atlanır', () => {
  const r = metniAyristir([
    'Ürün Adı', '', '# not', 'KEPPRA 500 MG 50 FILM TABLET\t100', '   ',
  ].join('\n'));
  assert.equal(r.length, 1);
  assert.equal(r[0].adet, 100);
});

/* Packing list'lerde form kısaltılarak yazılır: "30 TB" ile "30 TABLET"
   aynı üründür. Açılmazsa 40 satırlık liste elle onaylanmak zorunda kalır. */
test('A11 — TB kısaltması TABLET ile eşleşir', () => {
  const s = skor('CRESTOR 20 MG 28 TB', 'CRESTOR 20 MG 28 FILM TABLET');
  assert.ok(s >= ESIK.kesin, 'kesin eşleşme bekleniyordu, skor ' + s);
});

test('A12 — KAP kısaltması KAPSUL ile eşleşir', () => {
  const s = skor('ANAFRANIL 25 MG 30 KAP', 'ANAFRANIL 25 MG 30 KAPLI TABLET');
  assert.ok(s > 0.4, 'makul benzerlik bekleniyordu, skor ' + s);
});

test('A13 — kısaltma açmak farklı formları birleştirmez', () => {
  // TB tablete açılır ama draje ayrı bir formdur, kesin sayılmamalı
  const s = skor('BUSCOPAN 10 MG 20 TB', 'BUSCOPAN 10 MG 20 DRAJE');
  assert.ok(s < ESIK.kesin, 'tablet ile draje kesin eşleşmemeli, skor ' + s);
});
