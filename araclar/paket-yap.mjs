/**
 * Teslim paketi hazırlar.
 *
 * Alıcı potansiyel rakiptir: pakette bizim hiçbir izimiz kalmamalı. Bu
 * yüzden paket elle kopyalanmaz. Burada iki iş yapılır:
 *   1. Ürün dosyaları temiz bir klasöre kopyalanır (veri ve yedek hariç).
 *   2. Kopya taranır; iz bulunursa paket üretilmez.
 *
 * Kullanım:
 *   node araclar/paket-yap.mjs [hedef-klasor]     paket üret ve tara
 *   node araclar/paket-yap.mjs --tara             yalnız bu klasörü tara
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync }
  from 'node:fs';
import { join, relative, extname } from 'node:path';
import { KOK } from '../lib/db.mjs';

/* Pakete girmeyecekler. Veri ve yedek asla gitmez: müşteri, fiyat ve
   maliyet oradadır. */
const HARIC = new Set(['node_modules', '.git', '.DS_Store', 'yedek', 'yedek-demo', 'dist', 'paket', 'deploy']);
const HARIC_DOSYA = [/\.db$/, /\.db-journal$/, /^oturumlar\.json$/, /^bildirim\.log$/, /^portal\.log$/,
  /^demo-/,         // demo şirketi, kullanıcıları ve demo veri aracı
  /^paket-yap\.mjs$/];   // paketleme bizim işimiz, alıcıya gitmez

/* Aranan izler. Katalog dosyası taramanın dışındadır: içinde Türkiye ilaç
   listesi vardır, bizim iz değildir ve ürünün parçasıdır. */
const IZLER = [
  ['grup şirketi adı', /bosphorus|santamed|pharmamedex|saygrup|vompharma|bspcrm/i],
  ['kişi adı', /volkan|akyıldız|akyildiz/i],
  ['yerel kullanıcı yolu', /\/Users\/[a-z]/i],
  ['Windows kullanıcı yolu', /C:\\Users\\/i],
  ['Google Drive yolu', /GoogleDrive-|CloudStorage|Drive'ım/i],
  // Gerçek adres aranır; koddaki 100.64.0.0/10 aralık tanımı iz değildir
  ['Tailscale adresi', /\b100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b(?!\/)/],
  ['makine adı', /MacBook|iMac|Mac mini/i],
];

const TARANAN_UZANTI = new Set(['.mjs', '.js', '.json', '.html', '.css', '.md', '.sh', '.cmd',
  '.command', '.py', '.txt', '.plist']);

function dosyalar(kok, suan = kok, liste = []) {
  for (const ad of readdirSync(suan)) {
    if (HARIC.has(ad)) continue;
    const tam = join(suan, ad);
    if (statSync(tam).isDirectory()) { dosyalar(kok, tam, liste); continue; }
    if (HARIC_DOSYA.some((k) => k.test(ad))) continue;
    liste.push(tam);
  }
  return liste;
}

export function tara(kok) {
  const bulgular = [];
  for (const yol of dosyalar(kok)) {
    const bagil = relative(kok, yol);
    if (bagil.startsWith('vendor') || bagil.includes('/vendor/')) continue;   // dış kütüphaneler
    if (bagil.endsWith('paket-yap.mjs')) continue;   // izlerin kalıpları burada yazılı
    if (bagil === join('data', 'katalog.jsonl') || bagil.endsWith('katalog.jsonl')) continue;
    if (!TARANAN_UZANTI.has(extname(yol))) continue;
    const metin = readFileSync(yol, 'utf8');
    metin.split('\n').forEach((satir, i) => {
      for (const [ad, kalip] of IZLER) {
        if (kalip.test(satir)) bulgular.push({ dosya: bagil, satir: i + 1, iz: ad, metin: satir.trim().slice(0, 120) });
      }
    });
  }
  return bulgular;
}

const YALNIZ_TARA = process.argv.includes('--tara');
const hedef = process.argv.find((a) => !a.startsWith('-') && !a.endsWith('node') && !a.endsWith('paket-yap.mjs'))
  || join(KOK, '..', 'paket', 'vortex-portal');

if (YALNIZ_TARA) {
  const b = tara(KOK);
  yaz(b, KOK);
  process.exit(b.length ? 1 : 0);
}

/* Paket: temiz kopya */
if (existsSync(hedef)) rmSync(hedef, { recursive: true, force: true });
mkdirSync(hedef, { recursive: true });
for (const ad of readdirSync(KOK)) {
  if (HARIC.has(ad)) continue;
  const kaynak = join(KOK, ad);
  if (statSync(kaynak).isDirectory()) {
    cpSync(kaynak, join(hedef, ad), { recursive: true,
      filter: (yol) => !HARIC_DOSYA.some((k) => k.test(yol.split('/').pop())) });
  } else if (!HARIC_DOSYA.some((k) => k.test(ad))) {
    cpSync(kaynak, join(hedef, ad));
  }
}
mkdirSync(join(hedef, 'data'), { recursive: true });
writeFileSync(join(hedef, 'data', 'BU-KLASOR.txt'),
  'Veritabanı ilk çalıştırmada burada oluşur. Bu klasörü bulut klasörüne koymayın.\n', 'utf8');

const bulgular = tara(hedef);
yaz(bulgular, hedef);
if (bulgular.length) {
  rmSync(hedef, { recursive: true, force: true });
  console.error('\n  Paket üretilmedi: önce izleri temizleyin.\n');
  process.exit(1);
}
console.log(`\n  Paket hazır: ${hedef}`);
console.log('  İçinde veritabanı yok; alıcı ilk açılışta kurulum ekranını görür.\n');

function yaz(bulgular, kok) {
  console.log(`\n  Tarama: ${kok}`);
  if (!bulgular.length) { console.log('  Temiz: iz bulunamadı.'); return; }
  console.log(`  ${bulgular.length} iz bulundu:\n`);
  for (const b of bulgular) console.log(`  ${b.dosya}:${b.satir}  [${b.iz}]  ${b.metin}`);
}
