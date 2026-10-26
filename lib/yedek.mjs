/**
 * Vortex — Yedekleme.
 *
 * Yedeği portalın kendisi alır; işletim sistemi zamanlayıcısına, ayrı bir
 * programa ya da kullanıcının "kapatırken tamam" demesine bağlı değildir.
 * Portal tarayıcıda çalışır: sekmeyi kapatmak sunucuyu kapatmaz ve tarayıcı
 * sekme kapanırken yedek almaya güvenilir izin vermez.
 *
 * Yöntem: SQLite'ın `VACUUM INTO` komutu. Açık veritabanından tutarlı tek
 * dosya üretir, kilit gerektirmez, iki işletim sisteminde de aynı çalışır.
 *
 * Zamanlama durumsuzdur: "geçmiş son randevudan sonra alınmış yedek var mı"
 * diye bakılır. Sunucu kapalıyken kaçan yedek, açılışta kendiliğinden alınır.
 */
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { db, parametreOku, DB_YOLU } from './db.mjs';

export const SIKLIKLAR = {
  saatlik: { ad: 'Saat başı', adim: 1 },
  iki_saat: { ad: '2 saatte bir', adim: 2 },
  uc_saat: { ad: '3 saatte bir', adim: 3 },
  saatler: { ad: 'Günün belirli saatleri', adim: 0 },
};

export const VARSAYILAN = {
  yedek_klasor: '',
  yedek_siklik: 'uc_saat',
  yedek_saatleri: '09:00,13:00,18:00',
  yedek_mesai_bas: '09:00',
  yedek_mesai_bit: '19:00',
  yedek_saklama: 14,
};

const ONEK = 'vortex_';
/** Son hata bellekte tutulur: ekranda kırmızı uyarı bundan çıkar. */
let sonHata = null;
let zamanlayici = null;

export function ayarlar() {
  const p = parametreOku();
  const a = { ...VARSAYILAN };
  for (const k of Object.keys(VARSAYILAN)) {
    if (p[k] !== undefined && p[k] !== null && p[k] !== '') a[k] = p[k];
  }
  a.yedek_klasor = String(a.yedek_klasor || '').trim();
  a.yedek_saklama = Math.max(1, Number(a.yedek_saklama) || 14);
  if (!SIKLIKLAR[a.yedek_siklik]) a.yedek_siklik = 'uc_saat';
  return a;
}

const dk = (hhmm) => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const iki = (n) => String(n).padStart(2, '0');

/** Bir günün yedek randevuları, dakika cinsinden, artan sırada. */
export function randevular(a = ayarlar()) {
  const bas = dk(a.yedek_mesai_bas) ?? 0;
  const bit = dk(a.yedek_mesai_bit) ?? 24 * 60;
  if (a.yedek_siklik === 'saatler') {
    return String(a.yedek_saatleri).split(',').map((x) => dk(x))
      .filter((x) => x !== null && x >= bas && x <= bit).sort((x, y) => x - y);
  }
  const adim = SIKLIKLAR[a.yedek_siklik].adim;
  const liste = [];
  // Mesai başlangıcının saatinden itibaren adım adım ilerlenir
  for (let s = Math.ceil(bas / 60) * 60; s <= bit; s += adim * 60) liste.push(s);
  return liste;
}

/** Yedek dosyaları, yeniden eskiye. */
export function liste(a = ayarlar()) {
  if (!a.yedek_klasor || !existsSync(a.yedek_klasor)) return [];
  return readdirSync(a.yedek_klasor)
    .filter((f) => f.startsWith(ONEK) && f.endsWith('.db'))
    .map((f) => {
      const t = join(a.yedek_klasor, f);
      const st = statSync(t);
      return { dosya: f, yol: t, boyut: st.size, zaman: st.mtime.toISOString() };
    })
    .sort((x, y) => (x.zaman < y.zaman ? 1 : -1));
}

/** Yedek alınmalı mı: geçmiş son randevudan sonra alınmış dosya var mı? */
export function gerekiyorMu(simdi = new Date(), a = ayarlar()) {
  if (!a.yedek_klasor) return false;
  const su = simdi.getHours() * 60 + simdi.getMinutes();
  const gecmis = randevular(a).filter((r) => r <= su);
  if (!gecmis.length) return false;
  const son = new Date(simdi);
  son.setHours(Math.floor(gecmis[gecmis.length - 1] / 60), gecmis[gecmis.length - 1] % 60, 0, 0);
  const sonYedek = liste(a)[0];
  return !sonYedek || new Date(sonYedek.zaman) < son;
}

export function yedekAl({ etiket = '' } = {}) {
  const a = ayarlar();
  if (!a.yedek_klasor) {
    sonHata = 'Yedek klasörü seçilmedi. Ayarlar > Yedekleme bölümünden bir klasör yazın.';
    return { ok: false, hata: sonHata };
  }
  try {
    if (!existsSync(a.yedek_klasor)) mkdirSync(a.yedek_klasor, { recursive: true });
    const d = new Date();
    const ad = `${ONEK}${d.getFullYear()}-${iki(d.getMonth() + 1)}-${iki(d.getDate())}`
      + `_${iki(d.getHours())}${iki(d.getMinutes())}${etiket ? '_' + etiket : ''}.db`;
    const hedef = join(a.yedek_klasor, ad);
    if (existsSync(hedef)) unlinkSync(hedef);      // VACUUM INTO var olan dosyaya yazmaz
    db().prepare('VACUUM INTO ?').run(hedef);
    sonHata = null;
    eskileriSil(a);
    return { ok: true, dosya: ad, yol: hedef, boyut: statSync(hedef).size };
  } catch (e) {
    sonHata = e.message;
    return { ok: false, hata: e.message };
  }
}

/** Son N yedek tutulur, eskisi silinir. Elle alınanlar da sayıya dahildir. */
function eskileriSil(a) {
  const hepsi = liste(a);
  for (const y of hepsi.slice(a.yedek_saklama)) {
    try { unlinkSync(y.yol); } catch { /* silinemezse bir sonraki turda denenir */ }
  }
}

export function durum() {
  const a = ayarlar();
  const l = liste(a);
  const son = l[0] || null;
  const su = new Date();
  const sira = randevular(a);
  const suDk = su.getHours() * 60 + su.getMinutes();
  const sonraki = sira.find((r) => r > suDk);
  return {
    ayarlar: a,
    klasor_var: !!a.yedek_klasor && existsSync(a.yedek_klasor),
    son_yedek: son ? { dosya: son.dosya, zaman: son.zaman, boyut: son.boyut } : null,
    yedek_sayisi: l.length,
    sonraki: sonraki === undefined ? null : `${iki(Math.floor(sonraki / 60))}:${iki(sonraki % 60)}`,
    hata: sonHata || (!a.yedek_klasor ? 'Yedek klasörü seçilmedi' : null),
  };
}

/** Bir yedekten geri döner. Önce mevcut durumun yedeği alınır. */
export function geriYukle(dosya, { dbKapat, dbAc }) {
  const a = ayarlar();
  const y = liste(a).find((x) => x.dosya === dosya);
  if (!y) return { ok: false, hata: 'Yedek bulunamadı: ' + dosya };
  const guvenlik = yedekAl({ etiket: 'oncesi' });
  if (!guvenlik.ok) return { ok: false, hata: 'Önce mevcut durumun yedeği alınamadı: ' + guvenlik.hata };
  try {
    dbKapat();
    copyFileSync(y.yol, DB_YOLU);
    dbAc();
    return { ok: true, yuklenen: dosya, oncesi: guvenlik.dosya };
  } catch (e) {
    dbAc();
    return { ok: false, hata: e.message, oncesi: guvenlik.dosya };
  }
}

/* Dakikada bir bakılır; randevusu geçmiş yedek yoksa alınır. Kullanıcıya
   sorulmaz, mesai içinde kendiliğinden çalışır. */
export function baslat({ sessiz = false } = {}) {
  if (zamanlayici) return;
  const bak = () => {
    try {
      if (!gerekiyorMu()) return;
      const r = yedekAl();
      if (!sessiz) {
        console.log(r.ok ? `  yedek alındı: ${r.dosya}` : `  ✗ yedek alınamadı: ${r.hata}`);
      }
    } catch (e) { sonHata = e.message; }
  };
  zamanlayici = setInterval(bak, 60 * 1000);
  zamanlayici.unref?.();
  bak();   // açılışta kaçan yedek varsa hemen alınır
}

export function durdur() {
  if (zamanlayici) { clearInterval(zamanlayici); zamanlayici = null; }
}
