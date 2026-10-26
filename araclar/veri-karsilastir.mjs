/**
 * İki Vortex veritabanını karşılaştırır.
 *
 * Makineler ayrı çalışınca veri ikiye ayrılır ve teklif numaraları ÇAKIŞIR:
 * iki makinede de BOS-2026-0001 vardır ama içleri farklıdır. Bu yüzden
 * eşleştirme numaraya göre değil, kaydın oluşturma zamanına göre yapılır;
 * o damga her makinede aynıdır ve yeniden kullanılmaz.
 *
 * Hiçbir şey yazmaz. Yalnız neyin farklı olduğunu söyler.
 *
 * Kullanım:
 *   node araclar/veri-karsilastir.mjs <A.db> <B.db>
 *   node araclar/veri-karsilastir.mjs <A.db> <B.db> --ayrinti
 */
import { DatabaseSync } from 'node:sqlite';

const [, , aYol, bYol, ...bayrak] = process.argv;
const AYRINTI = bayrak.includes('--ayrinti');

if (!aYol || !bYol) {
  console.error('Kullanım: node araclar/veri-karsilastir.mjs <A.db> <B.db> [--ayrinti]');
  process.exit(2);
}

const ac = (yol, ad) => {
  try { return new DatabaseSync(yol, { readOnly: true }); }
  catch (e) { console.error(`${ad} açılamadı: ${yol}\n  ${e.message}`); process.exit(1); }
};
const A = ac(aYol, 'A'), B = ac(bYol, 'B');

const say = (d, t) => {
  try { return d.prepare(`SELECT COUNT(*) c FROM ${t}`).get().c; } catch { return null; }
};
const n = (v) => Number(v) || 0;
const p2 = (v) => n(v).toFixed(2);
const baslik = (s) => console.log(`\n── ${s} ${'─'.repeat(Math.max(0, 62 - s.length))}`);

console.log('Vortex veri karşılaştırması');
console.log('  A:', aYol);
console.log('  B:', bYol);

/* ── Genel sayım ──────────────────────────────────────────────────────── */
baslik('TABLO SAYIMLARI');
const tablolar = ['teklif', 'teklif_satiri', 'sevkiyat', 'sevkiyat_satiri', 'koli',
  'tahsilat', 'tahsilat_dagitim', 'musteri', 'tedarik', 'aktivite'];
console.log('  ' + 'tablo'.padEnd(20) + 'A'.padStart(8) + 'B'.padStart(8) + '   fark');
for (const t of tablolar) {
  const a = say(A, t), b = say(B, t);
  if (a === null && b === null) continue;
  const isaret = a === b ? '' : '  <-- farklı';
  console.log('  ' + t.padEnd(20)
    + String(a ?? 'yok').padStart(8) + String(b ?? 'yok').padStart(8) + isaret);
}

/* ── Ayrılma noktası ──────────────────────────────────────────────────── */
baslik('AYRILMA NOKTASI');
const hareket = (d) => {
  try {
    return d.prepare('SELECT tarih,tip,COALESCE(notlar,\'\') n FROM aktivite ORDER BY tarih, id').all();
  } catch { return []; }
};
const ha = hareket(A), hb = hareket(B);
const anahtar = (x) => `${x.tarih}|${x.tip}|${x.n}`;
const setB = new Set(hb.map(anahtar));
const setA = new Set(ha.map(anahtar));
let ortakSon = null;
for (const x of ha) if (setB.has(anahtar(x))) ortakSon = x.tarih;
console.log('  A son hareket   :', ha.length ? ha[ha.length - 1].tarih : '-');
console.log('  B son hareket   :', hb.length ? hb[hb.length - 1].tarih : '-');
console.log('  ortak son kayıt :', ortakSon || 'ortak kayıt yok');
console.log('  yalnız A\'da     :', ha.filter((x) => !setB.has(anahtar(x))).length, 'hareket');
console.log('  yalnız B\'de     :', hb.filter((x) => !setA.has(anahtar(x))).length, 'hareket');

/* ── Teklifler: oluşturma damgasıyla eşleştirilir ─────────────────────── */
baslik('TEKLİFLER (oluşturma damgasına göre eşleştirildi)');
const teklifler = (d) => {
  const rows = d.prepare('SELECT * FROM teklif').all();
  for (const t of rows) {
    const s = d.prepare('SELECT COUNT(*) c, COALESCE(SUM(adet),0) a FROM teklif_satiri WHERE teklif_id=?').get(t.id);
    t.__kalem = s.c; t.__adet = n(s.a);
    t.__tutar = d.prepare(
      'SELECT COALESCE(SUM(adet*COALESCE(elle_fiyat_usd,0)),0) v FROM teklif_satiri WHERE teklif_id=?').get(t.id).v;
  }
  return new Map(rows.map((t) => [t.olusturma || `id:${t.id}`, t]));
};
const ta = teklifler(A), tb = teklifler(B);

const yalnizA = [...ta.keys()].filter((k) => !tb.has(k));
const yalnizB = [...tb.keys()].filter((k) => !ta.has(k));
const ortak = [...ta.keys()].filter((k) => tb.has(k));

if (yalnizA.length) {
  console.log('\n  YALNIZ A\'DA:');
  for (const k of yalnizA) {
    const t = ta.get(k);
    console.log(`    ${t.teklif_no.padEnd(16)} ${t.katman.padEnd(7)} ${String(t.durum).padEnd(13)} ${t.__kalem} kalem · ${t.__adet} adet · $${p2(t.__tutar)}`);
  }
}
if (yalnizB.length) {
  console.log('\n  YALNIZ B\'DE:');
  for (const k of yalnizB) {
    const t = tb.get(k);
    console.log(`    ${t.teklif_no.padEnd(16)} ${t.katman.padEnd(7)} ${String(t.durum).padEnd(13)} ${t.__kalem} kalem · ${t.__adet} adet · $${p2(t.__tutar)}`);
  }
}

const farkli = [];
for (const k of ortak) {
  const a = ta.get(k), b = tb.get(k);
  const f = [];
  if (a.teklif_no !== b.teklif_no) f.push(`no ${a.teklif_no} / ${b.teklif_no}`);
  if (a.__kalem !== b.__kalem) f.push(`kalem ${a.__kalem} / ${b.__kalem}`);
  if (Math.abs(a.__adet - b.__adet) > 0.001) f.push(`adet ${a.__adet} / ${b.__adet}`);
  if (Math.abs(n(a.__tutar) - n(b.__tutar)) > 0.01) f.push(`tutar $${p2(a.__tutar)} / $${p2(b.__tutar)}`);
  if (a.durum !== b.durum) f.push(`durum ${a.durum} / ${b.durum}`);
  if (Math.abs(n(a.kur_snapshot) - n(b.kur_snapshot)) > 0.0001) f.push(`kur ${a.kur_snapshot} / ${b.kur_snapshot}`);
  if (Math.abs(n(a.navlun_yansitilan) - n(b.navlun_yansitilan)) > 0.01) f.push(`navlun ${a.navlun_yansitilan} / ${b.navlun_yansitilan}`);
  if (f.length) farkli.push({ k, a, b, f });
}

if (farkli.length) {
  console.log('\n  HER İKİSİNDE VAR AMA FARKLI:');
  for (const { a, b, f, k } of farkli) {
    console.log(`    ${(a.teklif_no || b.teklif_no).padEnd(16)} (${k})`);
    for (const x of f) console.log('       ' + x);
    if (AYRINTI) satirFarki(a, b);
  }
}
if (!yalnizA.length && !yalnizB.length && !farkli.length) console.log('  Teklifler aynı.');

function satirFarki(a, b) {
  const sa = new Map(A.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?').all(a.id).map((r) => [r.urun_adi, r]));
  const sb = new Map(B.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?').all(b.id).map((r) => [r.urun_adi, r]));
  const yA = [...sa.keys()].filter((x) => !sb.has(x));
  const yB = [...sb.keys()].filter((x) => !sa.has(x));
  if (yA.length) console.log('       yalnız A\'da kalem: ' + yA.map((x) => x.slice(0, 34)).join(' | '));
  if (yB.length) console.log('       yalnız B\'de kalem: ' + yB.map((x) => x.slice(0, 34)).join(' | '));
  let fiyat = 0, adet = 0;
  for (const [ad, ra] of sa) {
    const rb = sb.get(ad); if (!rb) continue;
    if (Math.abs(n(ra.adet) - n(rb.adet)) > 0.001) adet++;
    const fa = ra.elle_fiyat_usd, fb = rb.elle_fiyat_usd;
    if (fa != null && fb != null && Math.abs(n(fa) - n(fb)) > 0.005) {
      fiyat++;
      if (fiyat <= 5) console.log(`       fiyat ${ad.slice(0, 34).padEnd(34)} $${p2(fa)} / $${p2(fb)}`);
    }
  }
  if (fiyat > 5) console.log(`       ... toplam ${fiyat} kalemde fiyat farkı`);
  if (adet) console.log(`       ${adet} kalemde adet farkı`);
}

/* ── Tahsilatlar ──────────────────────────────────────────────────────── */
baslik('TAHSİLATLAR');
const tahsilat = (d) => {
  const rows = d.prepare('SELECT * FROM tahsilat').all();
  return new Map(rows.map((r) => [`${r.katman}|${r.tarih}|${p2(r.tutar)}|${r.referans || ''}`, r]));
};
const xa = tahsilat(A), xb = tahsilat(B);
const tYalnizA = [...xa.keys()].filter((k) => !xb.has(k));
const tYalnizB = [...xb.keys()].filter((k) => !xa.has(k));
const topla = (m, ks) => ks.reduce((s, k) => s + n(m.get(k).tutar), 0);

console.log(`  A: ${xa.size} kayıt · $${p2([...xa.values()].reduce((s, r) => s + n(r.tutar), 0))}`);
console.log(`  B: ${xb.size} kayıt · $${p2([...xb.values()].reduce((s, r) => s + n(r.tutar), 0))}`);
if (tYalnizA.length) {
  console.log(`\n  YALNIZ A'DA (${tYalnizA.length} kayıt · $${p2(topla(xa, tYalnizA))}):`);
  for (const k of tYalnizA) {
    const r = xa.get(k);
    console.log(`    ${r.katman.padEnd(7)} ${r.tarih}  $${String(p2(r.tutar)).padStart(10)}  ${r.referans || ''} ${r.aciklama || ''}`);
  }
}
if (tYalnizB.length) {
  console.log(`\n  YALNIZ B'DE (${tYalnizB.length} kayıt · $${p2(topla(xb, tYalnizB))}):`);
  for (const k of tYalnizB) {
    const r = xb.get(k);
    console.log(`    ${r.katman.padEnd(7)} ${r.tarih}  $${String(p2(r.tutar)).padStart(10)}  ${r.referans || ''} ${r.aciklama || ''}`);
  }
}
if (!tYalnizA.length && !tYalnizB.length) console.log('  Tahsilatlar aynı.');

/* ── Sevkiyat ve müşteri ──────────────────────────────────────────────── */
baslik('SEVKİYAT VE MÜŞTERİ');
const sevk = (d) => { try { return d.prepare('SELECT sevkiyat_no,katman,durum FROM sevkiyat').all(); } catch { return []; } };
console.log('  A sevkiyat:', sevk(A).map((s) => s.sevkiyat_no).join(', ') || '(yok)');
console.log('  B sevkiyat:', sevk(B).map((s) => s.sevkiyat_no).join(', ') || '(yok)');
const mus = (d) => d.prepare('SELECT unvan FROM musteri ORDER BY unvan').all().map((m) => m.unvan);
console.log('  A müşteri :', mus(A).join(', ') || '(yok)');
console.log('  B müşteri :', mus(B).join(', ') || '(yok)');

console.log('\nBu araç hiçbir şey yazmadı. Birleştirme kararı size ait.\n');
