/**
 * Vortex — Geri bildirim ve hata bildirimi.
 *
 * Kullanıcı her zaman bize ulaşamaz. Bu yüzden iki yol vardır:
 *   1. Kullanıcı "geri bildirim" yazar.
 *   2. Sunucuda beklenmeyen bir hata olur.
 * İkisi de aynı webhook'a gider; maili webhook'un arkasındaki senaryo atar.
 *
 * Neden webhook: portalın sıfır dış bağımlılık kuralı bozulmaz ve alıcının
 * bilgisayarına e-posta şifresi girilmez. Adres Ayarlar'da tanımlıdır.
 *
 * Webhook yoksa ya da erişilemiyorsa kayıt yerel dosyaya yazılır: bildirim
 * kaybolmaz, destek anında dosyayı okur.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { KOK, parametreOku, parametreYaz } from './db.mjs';

/* Yol her çağrıda okunur: ES modülünde import'lar en başta çalıştığı için
   sabit okunursa testin verdiği yol geç kalır ve ürünün dosyası kirlenir. */
const logYolu = () => process.env.VORTEX_BILDIRIM_LOG || join(KOK, 'data', 'bildirim.log');
const ZAMAN_ASIMI = 10_000;

/* Hata bildirimi kendi kendini çoğaltabilir: bozuk bir uç her tıklamada
   mail üretir. Günlük sınır ve aynı hatayı tekrar göndermeme buna karşıdır. */
const VARSAYILAN_SINIR = 20;
let gun = '';
let gonderilen = 0;
const gorulenHatalar = new Set();

export function ayarlar() {
  const p = parametreOku();
  let kimlik = String(p.kurulum_kimligi || '').trim();
  if (!kimlik) {
    kimlik = 'VX-' + randomUUID().slice(0, 8).toUpperCase();
    parametreYaz('kurulum_kimligi', kimlik, 'Bu kurulumun kimliği; bildirimlerde gönderilir');
  }
  return {
    webhook: String(p.bildirim_webhook || '').trim(),
    kimlik,
    kurulum_adi: String(p.kurulum_adi || '').trim(),
    gunluk_sinir: Number(p.bildirim_gunluk_sinir) > 0 ? Number(p.bildirim_gunluk_sinir) : VARSAYILAN_SINIR,
  };
}

function bugun() { return new Date().toISOString().slice(0, 10); }

function sayaciTazele() {
  const b = bugun();
  if (gun !== b) { gun = b; gonderilen = 0; gorulenHatalar.clear(); }
}

function yerelYaz(kayit) {
  try {
    appendFileSync(logYolu(), JSON.stringify(kayit) + '\n', 'utf8');
    return true;
  } catch { return false; }
}

/**
 * Bildirimi webhook'a gönderir. Gönderilemezse yerel dosyaya yazar ve
 * bunu söyler; çağıran tarafa sessiz başarı dönülmez.
 */
export async function gonder(kayit, a = ayarlar()) {
  const govde = {
    ...kayit,
    kurulum: a.kimlik,
    kurulum_adi: a.kurulum_adi || null,
    zaman: new Date().toISOString(),
  };
  if (!a.webhook) {
    yerelYaz({ ...govde, durum: 'webhook_yok' });
    return { ok: false, yerel: true, hata: 'Bildirim adresi tanımlı değil' };
  }
  try {
    const c = await fetch(a.webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(govde),
      signal: AbortSignal.timeout(ZAMAN_ASIMI),
    });
    if (!c.ok) throw new Error('HTTP ' + c.status);
    return { ok: true };
  } catch (e) {
    yerelYaz({ ...govde, durum: 'gonderilemedi', hata: e.message });
    return { ok: false, yerel: true, hata: e.message };
  }
}

/** Kullanıcının yazdığı geri bildirim. Her zaman gönderilir, sınıra girmez. */
export async function geriBildirim(o) {
  return gonder({ tip: 'geri_bildirim', ...o });
}

/**
 * Beklenmeyen sunucu hatası. Aynı hata günde bir kez, günlük sınır kadar.
 * İş akışını bekletmemek için gönderim arka planda yapılır.
 */
export function hataBildir(o, a = ayarlar()) {
  sayaciTazele();
  const anahtar = `${o.rota || ''}|${o.hata || ''}`;
  if (gorulenHatalar.has(anahtar)) return { ok: false, atlandi: 'tekrar' };
  if (gonderilen >= a.gunluk_sinir) {
    yerelYaz({ tip: 'hata', ...o, durum: 'gunluk_sinir', zaman: new Date().toISOString() });
    return { ok: false, atlandi: 'sinir' };
  }
  gorulenHatalar.add(anahtar);
  gonderilen++;
  gonder({ tip: 'hata', ...o }, a).catch(() => { /* yerel log zaten yazıldı */ });
  return { ok: true };
}

/** Testler için sayaçları sıfırlar. */
export function sayaclariSifirla() { gun = ''; gonderilen = 0; gorulenHatalar.clear(); }

/** Ayarlar ekranı için: adres tanımlı mı, bugün kaç bildirim, yerelde ne var. */
export function durum() {
  sayaciTazele();
  const a = ayarlar();
  let bekleyen = 0;
  let sonKayit = null;
  const yol = logYolu();
  if (existsSync(yol)) {
    try {
      const satirlar = readFileSync(yol, 'utf8').split('\n').filter(Boolean);
      bekleyen = satirlar.length;
      sonKayit = JSON.parse(satirlar[satirlar.length - 1]);
    } catch { /* bozuk satır varsa sayı yaklaşıktır */ }
  }
  return {
    webhook_var: !!a.webhook,
    kimlik: a.kimlik,
    kurulum_adi: a.kurulum_adi,
    gunluk_sinir: a.gunluk_sinir,
    bugun_gonderilen: gonderilen,
    yerel_kayit: bekleyen,
    son_yerel: sonKayit ? { tip: sonKayit.tip, zaman: sonKayit.zaman, durum: sonKayit.durum } : null,
    log_yolu: yol,
  };
}

/** Ayar ekranındaki "adresi dene" düğmesi. */
export async function dene(kullanici) {
  return gonder({ tip: 'deneme', mesaj: 'Bildirim adresi denemesi', kullanici });
}
