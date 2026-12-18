#!/usr/bin/env node
/**
 * Vortex — yerel sunucu
 * Hiçbir npm bağımlılığı yoktur. Node 22.5+ yeterlidir.
 *   node server.mjs            → http://127.0.0.1:7311
 *   node server.mjs --port 8080
 */
import { createServer } from 'node:http';
import { networkInterfaces, hostname } from 'node:os';
import { execSync } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { db, KOK } from './lib/db.mjs';
import { ROTA_YETKISI, kullaniciYetkileri, YETKILER } from './lib/yetki.mjs';
import { tohumla, katalogAktar, katalogBos } from './lib/seed.mjs';
import { rotalar, oturumBul, ApiHata, faturaGocu } from './lib/api.mjs';
import * as yedek from './lib/yedek.mjs';
import * as destek from './lib/destek.mjs';
import { kaydedilirMi, kayitAdi, degisiklikKaydet, ozetZamanlayici, degisimOncesi, degisimSonrasi } from './lib/bildirim.mjs';

const ARG = process.argv.slice(2);
const argDeger = (ad, vars) => {
  const i = ARG.indexOf(ad);
  return i >= 0 && ARG[i + 1] ? ARG[i + 1] : vars;
};
const PORT = Number(argDeger('--port', process.env.VORTEX_PORT || 7311));

/* Varsayılan yalnız bu bilgisayar. --ag ile yerel ağa açılır: ofisteki Mac
   sunucu olur, personel kendi makinesinden bağlanır. Ağa açmak bilinçli bir
   karardır, kazayla olmasın diye bayrak gerekir. */
const AGA_ACIK = ARG.includes('--ag') || process.env.VORTEX_AG === '1';

/* Bonjour adı: personelin tarayıcıya yazacağı sabit adres. IP DHCP ile
   değişir, ad değişmez. */
const YEREL_AD = (() => {
  try {
    const ad = execSync('scutil --get LocalHostName', { encoding: 'utf8' }).trim();
    return ad ? `${ad}.local` : hostname();
  } catch { return hostname(); }
})();

/* Sürüm damgası: kaynak dosyaların en yeni değişiklik zamanı. Tarayıcıda
   açık duran sekme, sunucu güncellendiğinde bunu fark edip kullanıcıyı
   uyarır. Yoksa kod değişse de ekranda eski sürüm durmaya devam eder. */
let SURUM = String(Date.now());
async function surumHesapla() {
  const { readdir } = await import('node:fs/promises');
  let enYeni = 0;
  const gez = async (kok) => {
    let girdiler = [];
    try { girdiler = await readdir(kok, { withFileTypes: true }); } catch { return; }
    for (const g of girdiler) {
      if (g.name === 'node_modules' || g.name === 'vendor' || g.name.startsWith('.')) continue;
      const tam = join(kok, g.name);
      if (g.isDirectory()) { await gez(tam); continue; }
      if (!/\.(mjs|js|css|html)$/.test(g.name)) continue;
      try { const st = await stat(tam); enYeni = Math.max(enYeni, st.mtimeMs); } catch { /* atla */ }
    }
  };
  await gez(KAMU);
  await gez(join(KOK, 'lib'));
  try { const st = await stat(join(KOK, 'server.mjs')); enYeni = Math.max(enYeni, st.mtimeMs); } catch { /* atla */ }
  SURUM = String(Math.round(enYeni));
}
const HOST = AGA_ACIK ? '0.0.0.0' : '127.0.0.1';
const KAMU = join(KOK, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.mjs':  'text/javascript; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.ico':  'image/x-icon',
  '.woff2':'font/woff2',
};

/* ── Rota eşleme ──────────────────────────────────────────────────────── */
const derlenmisRotalar = Object.entries(rotalar).map(([anahtar, isleyici]) => {
  const [metot, kalip] = anahtar.split(' ');
  const parcalar = kalip.split('/').filter(Boolean);
  return { metot, parcalar, isleyici, anahtar };
});

function rotaBul(metot, yol) {
  const parcalar = yol.split('/').filter(Boolean);
  for (const r of derlenmisRotalar) {
    if (r.metot !== metot || r.parcalar.length !== parcalar.length) continue;
    const params = {};
    let uydu = true;
    for (let i = 0; i < r.parcalar.length; i++) {
      const p = r.parcalar[i];
      if (p.startsWith(':')) params[p.slice(1)] = decodeURIComponent(parcalar[i]);
      else if (p !== parcalar[i]) { uydu = false; break; }
    }
    if (uydu) return { ...r, params };
  }
  return null;
}

const ACIK_ROTALAR = new Set(['POST /api/giris', 'POST /api/cikis', 'GET /api/surum',
  'POST /api/kurulum']);   // kurulum ucu kullanıcı açılınca kendini kapatır

/* Sınırlı tedarik personelinin ulaşabileceği uçların TAMAMI. Liste beyazdır:
   burada olmayan her uç bu role kapalıdır. Fiyat, maliyet, marj, tahsilat,
   müşteri kartı, sevkiyat ve belge üretimi bilerek dışarıda bırakıldı. */
/* OFİS rolü: teklif ve sipariş girer, tedarik yapar, sevkiyat açar.
   TAHSİLAT YAPMAZ, RAPOR GÖRMEZ, AYAR DEĞİŞTİRMEZ ve aracı katmanını hiç
   görmez. Aracı yalıtımı zaten rol bazlı çalışıyor; burada para hareketleri,
   marj raporları ve sistem ayarları kapatılır.

   Yetki denetimi tek listeden okunur: lib/yetki.mjs. Rol bir paket
   varsayılandır, kişi bazında açılıp kapatılabilir. Tedarik personeli ayrıca
   beyaz listeyle sınırlanır: onun göreceği uçlar sayılıdır, yeni bir ticari
   uç eklendiğinde kendiliğinden kapalı olur. */
const TEDARIK_ROTALARI = new Set([
  'POST /api/giris', 'POST /api/cikis', 'GET /api/ben',
  'POST /api/geri-bildirim',          // geri bildirim herkese açıktır
  'GET /api/tedarik', 'GET /api/tedarik/:id',
  'POST /api/tedarik/:id', 'POST /api/tedarik/:id/eslestir',
  'GET /api/tedarikci', 'GET /api/surum',
  // Görevler: tedarik personeli de görev alır ve atar; müşteri bilgisi ona gönderilmez
  'GET /api/gorev', 'GET /api/gorev/sayac', 'GET /api/gorev/kisiler',
  'POST /api/gorev', 'PUT /api/gorev/:id', 'DELETE /api/gorev/:id',
]);

function govdeOku(req) {
  return new Promise((coz, red) => {
    const parcalar = [];
    let boyut = 0;
    req.on('data', (c) => {
      boyut += c.length;
      if (boyut > 40 * 1024 * 1024) { red(new ApiHata(413, 'İstek gövdesi çok büyük')); req.destroy(); return; }
      parcalar.push(c);
    });
    req.on('end', () => {
      const ham = Buffer.concat(parcalar).toString('utf8');
      if (!ham) return coz({});
      try { coz(JSON.parse(ham)); } catch { red(new ApiHata(400, 'Geçersiz JSON')); }
    });
    req.on('error', red);
  });
}

function cerezOku(baslik) {
  const out = {};
  for (const p of String(baslik || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

const sunucu = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const yol = decodeURIComponent(url.pathname);

  /* Erişim sınırı. Ağa açıkken bile yalnız özel ağlar kabul edilir:
     10.x, 172.16-31.x, 192.168.x ve Tailscale'in 100.64/10 aralığı.
     Bu, sunucu yanlışlıkla yönlendiriciden dışarı açılırsa ikinci bariyerdir. */
  const uzak = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (!erisimSerbest(uzak)) {
    res.writeHead(403).end('Bu adresten erişim yok');
    return;
  }

  /* ── API ── */
  if (yol.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
    if (yol === '/api/surum') {
      // Kurulum yapılmadıysa tarayıcı giriş yerine kurulum ekranını açar
      res.writeHead(200, { 'Content-Type': MIME['.json'] })
        .end(JSON.stringify({ surum: SURUM, kurulum: !kullaniciVarMi() }));
      return;
    }
    const rota = rotaBul(req.method, yol);
    if (!rota) { res.writeHead(404, { 'Content-Type': MIME['.json'] }).end(JSON.stringify({ hata: 'Rota yok' })); return; }

    const cerezler = cerezOku(req.headers.cookie);
    const token = cerezler.vortex_oturum || null;
    const kullanici = oturumBul(token);

    if (!ACIK_ROTALAR.has(rota.anahtar) && !kullanici) {
      res.writeHead(401, { 'Content-Type': MIME['.json'] }).end(JSON.stringify({ hata: 'Oturum gerekli' }));
      return;
    }

    /* Sınırlı personel (TEDARIK) yalnız izin listesindeki uçlara ulaşır.
       Ticari uçlar ona hiç açılmaz: ekranı gizlemek yetmez, rota kapanır.
       Beyaz liste kullanılır; yeni bir ticari uç eklendiğinde kendiliğinden
       kapalı olur, biri listeye eklemeyi unutsa da veri sızmaz. */
    if (kullanici && kullanici.rol === 'TEDARIK' && !TEDARIK_ROTALARI.has(rota.anahtar)) {
      res.writeHead(403, { 'Content-Type': MIME['.json'] })
        .end(JSON.stringify({ hata: 'Bu ekran için yetkiniz yok' }));
      return;
    }

    /* Yetki denetimi. Kullanıcının yetkileri her istekte veritabanından
       okunur: yetki değişince açık oturum beklemeden geçerli olur. */
    if (kullanici) {
      const satir = db().prepare('SELECT id,kod,ad,rol,aktif,yetki_json FROM kullanici WHERE kod=?')
        .get(kullanici.kod);
      if (satir) {
        kullanici.rol = satir.rol;
        kullanici.yetkiler = kullaniciYetkileri(satir);
      }
      const gerekli = ROTA_YETKISI[rota.anahtar];
      if (gerekli && !(kullanici.yetkiler || []).includes(gerekli)) {
        const y = YETKILER.find((x) => x.kod === gerekli);
        res.writeHead(403, { 'Content-Type': MIME['.json'] })
          .end(JSON.stringify({ hata: `Bu işlem için yetkiniz yok: ${y ? y.ad : gerekli}` }));
        return;
      }
    }

    const ctx = {
      req, res, params: rota.params, token, kullanici,
      sorgu: Object.fromEntries(url.searchParams),
      govde: {},
      cerezAta(ad, deger, omurSaniye = 60 * 60 * 24 * 60) {
        res.setHeader('Set-Cookie',
          `${ad}=${encodeURIComponent(deger)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${omurSaniye}`);
      },
    };

    try {
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) ctx.govde = await govdeOku(req);
      // Yönetici dışındakilerin değişiklikleri saatlik özete girer; silinen kaydın adı önceden alınır
      const kaydet = kaydedilirMi(kullanici, req.method, rota.anahtar);
      const onceAd = kaydet && rota.params.id ? kayitAdi(rota.anahtar, rota.params) : '';
      const goruntu = kullanici ? await degisimOncesi(rota.anahtar, rota.params) : null;   // kalem/tedarik farkı maili
      const sonuc = await rota.isleyici(ctx);
      if (goruntu) degisimSonrasi(rota.anahtar, rota.params, goruntu, kullanici);
      const ad = !kaydet || onceAd === null ? null : onceAd || kayitAdi(rota.anahtar, rota.params, sonuc);
      if (ad !== null) degisiklikKaydet(kullanici, rota.anahtar, ad);   // aracı kaydı özete girmez
      res.writeHead(200, { 'Content-Type': MIME['.json'] });
      res.end(JSON.stringify(sonuc ?? { ok: true }));
    } catch (e) {
      const kod = e instanceof ApiHata ? e.kod : 500;
      if (kod >= 500) {
        console.error('[API]', rota.anahtar, e);
        /* Beklenmeyen hata destek tarafına bildirilir: kullanıcı anlatamasa
           da ne olduğunu biliriz. Aynı hata günde bir kez gönderilir. */
        destek.hataBildir({
          rota: rota.anahtar,
          hata: e.message,
          iz: String(e.stack || '').slice(0, 2000),
          kullanici: kullanici ? kullanici.kod : null,
        });
      }
      res.writeHead(kod, { 'Content-Type': MIME['.json'] });
      res.end(JSON.stringify({ hata: e.message || 'Sunucu hatası' }));
    }
    return;
  }

  /* ── Statik dosyalar ── */
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  let dosya = yol === '/' ? '/index.html' : yol;
  // hesap çekirdeği tarayıcıya da aynı dosyadan servis edilir
  if (dosya === '/calc.mjs') {
    const icerik = await readFile(join(KOK, 'lib', 'calc.mjs'));
    res.writeHead(200, { 'Content-Type': MIME['.mjs'], 'Cache-Control': 'no-cache' }).end(icerik);
    return;
  }
  const tamYol = normalize(join(KAMU, dosya));
  if (!tamYol.startsWith(KAMU)) { res.writeHead(403).end('Yasak'); return; }
  try {
    const st = await stat(tamYol);
    if (st.isDirectory()) throw new Error('dizin');
    const icerik = await readFile(tamYol);
    res.writeHead(200, {
      'Content-Type': MIME[extname(tamYol)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : icerik);
  } catch {
    // SPA geri dönüşü
    try {
      const icerik = await readFile(join(KAMU, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' }).end(icerik);
    } catch {
      res.writeHead(404).end('Bulunamadı');
    }
  }
});

/* ── Açılış ───────────────────────────────────────────────────────────── */
console.log('\n  Vortex Portal — müşteri, teklif ve satış takip portalı');
console.log('  ' + '─'.repeat(52));
db();
tohumla({ sessiz: false });

/** Kurulum yapılmış mı: tek bir kullanıcı bile varsa evet. */
function kullaniciVarMi() {
  try { return !!db().prepare('SELECT 1 FROM kullanici LIMIT 1').get(); } catch { return false; }
}

// Tek seferlik: yola çıkmış gönderilerin CI'ları kesinleşir, cari borç CI'dan doğar (26.11.2026)
try {
  const goc = faturaGocu();
  if (goc) console.log(`  + CI göçü: ${goc.sirket} şirket, ${goc.araci} aracı CI kesinleşti` + (goc.atlanan.length ? ` · atlanan ${goc.atlanan.length}: ${goc.atlanan.join(' | ')}` : ''));
} catch (e) { console.error('  ! CI göçü yapılamadı:', e.message); }
if (katalogBos()) {
  console.log('  Katalog aktarılıyor…');
  const r = katalogAktar({ sessiz: true });
  console.log(r.ok ? `  + katalog: ${r.kayit} ürün` : `  ! katalog aktarılamadı: ${r.hata}`);
}
const urunSayisi = db().prepare('SELECT COUNT(*) c FROM urun').get().c;

/** Yerel mi, özel ağ mı: dış dünyaya asla açılmaz. */
function erisimSerbest(ip) {
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (!AGA_ACIK) return false;
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n))) return false;
  if (p[0] === 10) return true;                                   // 10.0.0.0/8
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;       // 172.16.0.0/12
  if (p[0] === 192 && p[1] === 168) return true;                   // 192.168.0.0/16
  if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;      // Tailscale 100.64.0.0/10
  return false;
}

/** Bu makinenin yerel ağdaki adresleri: personel bunu yazacak. */
function agAdresleri() {
  const cikti = [];
  for (const [ad, liste] of Object.entries(networkInterfaces())) {
    for (const a of liste || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      cikti.push({ ad, ip: a.address });
    }
  }
  return cikti;
}

await surumHesapla();
ozetZamanlayici();

/* Yedeği portalın kendisi alır: ayrı program ya da işletim sistemi
   zamanlayıcısı gerekmez, iki işletim sisteminde de aynı çalışır. */
yedek.baslat();

/* Sunucuyu düşüren hata da bildirilir; bildirim gönderimi için kısa bir an
   beklenir, sonra süreç kapanır. Yutulmaz: kayıt yerel dosyaya da yazılır. */
for (const olay of ['uncaughtException', 'unhandledRejection']) {
  process.on(olay, (e) => {
    console.error(`[${olay}]`, e);
    destek.hataBildir({ rota: olay, hata: String(e && e.message || e),
      iz: String((e && e.stack) || '').slice(0, 2000) });
    if (olay === 'uncaughtException') setTimeout(() => process.exit(1), 1500);
  });
}

sunucu.listen(PORT, HOST, () => {
  console.log(`  ${urunSayisi.toLocaleString('tr-TR')} ürün · veritabanı: data/vortex.db`);
  if (!kullaniciVarMi()) {
    console.log('  → Kurulum yapılmadı. Tarayıcıdan açın, şirket ve yönetici bilgilerini girin.');
  }
  const yd = yedek.durum();
  console.log(yd.hata
    ? `  ✗ yedek: ${yd.hata}`
    : `  yedek: ${yd.son_yedek ? yd.son_yedek.dosya : 'henüz yok'} · klasör ${yd.ayarlar.yedek_klasor}`);
  console.log('  ' + '─'.repeat(52));
  console.log(`  Adres:  http://127.0.0.1:${PORT}`);
  if (AGA_ACIK) {
    /* İki adres gösterilir. Ad (Bonjour) tercih edilir: IP, modem yeniden
       başlayınca değişebilir ve personelin yazdığı adres bir sabah
       çalışmaz olur. Ad değişmez. */
    console.log(`  Ofis ağı : http://${YEREL_AD}:${PORT}   ← personele bu adresi verin`);
    const adresler = agAdresleri();
    const yerel = adresler.filter((a) => !a.ip.startsWith('100.'));
    const uzak = adresler.filter((a) => a.ip.startsWith('100.'));
    for (const a of yerel) console.log(`             http://${a.ip}:${PORT}   (ad çalışmazsa)`);
    if (uzak.length) {
      console.log('');
      console.log(`  Dışarıdan: http://${uzak[0].ip}:${PORT}   (Tailscale, ofis dışından)`);
    }
    if (!adresler.length) console.log('          (ağ arayüzü bulunamadı)');
  } else {
    console.log('  Ağa kapalı. Personel bağlanacaksa: node server.mjs --ag');
  }
  console.log('  Kapatmak için: Ctrl+C\n');
});

sunucu.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error(`\n  ✗ ${PORT} portu kullanımda. Vortex zaten açık olabilir.`);
    console.error(`    Tarayıcıda deneyin: http://${HOST}:${PORT}\n`);
  } else console.error(e);
  process.exit(1);
});

for (const sinyal of ['SIGINT', 'SIGTERM']) {
  process.on(sinyal, () => { console.log('\n  Vortex kapatıldı.\n'); process.exit(0); });
}
