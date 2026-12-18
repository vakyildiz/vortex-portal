/**
 * Vortex — İlk kurulum verisi
 * İdempotenttir: var olan kayıtları ezmez, eksikleri tamamlar.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { db, pinHashle, KOK, parametreYaz, parametreOku } from './db.mjs';
import { VARSAYILAN_PARAMETRE } from './calc.mjs';
import { normalize } from './eslestir.mjs';
import { DEMO_SENTETIK } from './demo-sentetik.mjs';

function logolar() {
  const p = join(KOK, 'data', 'logo', 'logolar.json');
  if (!existsSync(p)) return {};
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return {}; }
}

/* Demo şirketi ve kullanıcıları pakette YER ALMAZ: tanıtım kurulumuna özel
   `araclar/demo-kayit.json` dosyasından okunur (VORTEX_DEMO=1). Dosya yoksa
   lib/demo-sentetik.mjs'deki uydurma kayıt kullanılır. */
function demoKayit() {
  const p = join(KOK, 'araclar', 'demo-kayit.json');
  if (!existsSync(p)) return DEMO_SENTETIK;
  try {
    const d = JSON.parse(readFileSync(p, 'utf8'));
    return { sirketler: d.sirketler || [], kullanicilar: d.kullanicilar || [] };
  } catch { return { sirketler: [], kullanicilar: [] }; }
}

const PARAMETRELER = [
  ['kdv_orani',            VARSAYILAN_PARAMETRE.kdvOrani,    'Karar 2 — KDV maliyet tabanında kalır'],
  ['araci_orani',          VARSAYILAN_PARAMETRE.araciOrani,  'Karar 3 — matrah KDV dahil tutar'],
  ['araci_matrahi',        'kdv_dahil',                      'Karar 3'],
  ['satis_kuru_tl_usd',    VARSAYILAN_PARAMETRE.satisKuru,   'Karar 4 — varsayılan kur'],
  ['global_marj_yuzde',    VARSAYILAN_PARAMETRE.globalMarjYuzde, 'Giriş birimi MARJ (Karar 7)'],
  ['marj_esigi_uyari',     VARSAYILAN_PARAMETRE.marjEsigiUyari,  'Karar 8 — altında uyarı'],
  ['dagitim_anahtari',     'deger',                          'Karar 6 — sevkiyat gideri dağıtımı'],
  ['banka_orani',          0,                                'Tahsilat üzerinden banka masrafı %'],
  ['komisyon_orani',       0,                                'Acente / komisyon %'],
  ['vade_gun',             0,                                'Vadeli satış gün sayısı'],
  ['yillik_faiz',          0,                                'Finansman maliyeti yıllık %'],
  ['araci_teklif_soneki',  '-B',                             'ARACI kopyasının teklif no soneki'],
  ['varsayilan_gecerlilik','7 days',                         'Teklif geçerlilik süresi'],
  ['varsayilan_teslim',    'EXW',                            'Teslim şekli'],
  ['varsayilan_odeme',     '100% TT In Advance',             'Ödeme koşulu'],
  ['varsayilan_teslim_ic', 'Depodan teslim',                 'İç pazar teslim şekli'],
  ['varsayilan_odeme_ic',  'Peşin',                          'İç pazar ödeme koşulu'],
  ['global_marj_yuzde_ic', 12,                               'İç pazar varsayılan marjı'],
  /* Geri bildirim ve hata bildirimi: adres kurulumda yazılır. Boşken
     bildirimler yerel dosyaya düşer, kaybolmaz. */
  ['bildirim_webhook',     '',                               'Geri bildirim ve hata bildirimi adresi'],
  ['kurulum_adi',          '',                               'Bildirimlerde görünecek kurulum adı'],
  ['bildirim_gunluk_sinir', 20,                              'Günde gönderilecek en çok hata bildirimi'],
  /* Yedekleme: klasör boş gelir, kurulumda seçilir. Boşken portal ekranda
     kırmızı uyarı gösterir; sessizce yedeksiz çalışmaz. */
  ['yedek_klasor',         '',                               'Yedeklerin yazılacağı klasör'],
  ['yedek_siklik',         'uc_saat',                        'saatlik | iki_saat | uc_saat | saatler'],
  ['yedek_saatleri',       '09:00,13:00,18:00',              'Sıklık "saatler" ise yedek saatleri'],
  ['yedek_mesai_bas',      '09:00',                          'Yedek alınacak ilk saat'],
  ['yedek_mesai_bit',      '19:00',                          'Yedek alınacak son saat'],
  ['yedek_saklama',        14,                               'Tutulacak yedek sayısı'],
];

export function tohumla({ sessiz = false, demo = process.env.VORTEX_DEMO === '1' } = {}) {
  const d = db();
  const log = (...a) => { if (!sessiz) console.log(...a); };
  const lg = logolar();
  const demoVeri = demo ? demoKayit() : { sirketler: [], kullanicilar: [] };

  // ── Şirketler (demo) ───────────────────────────────────────────────
  const varOlan = new Set(d.prepare('SELECT kod FROM sirket').all().map((r) => r.kod));
  const ekleSirket = d.prepare(`
    INSERT INTO sirket (kod,unvan,ticari_ad,slogan,adres,sehir,ulke,vergi_no,telefon,email,web,
      banka_adi,banka_sube,sube_kodu,hesap_sahibi,hesap_no,iban_usd,swift,logo_b64,renk,teklif_onek,aktif,sira)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const s of demoVeri.sirketler) {
    if (varOlan.has(s.kod)) continue;
    ekleSirket.run(
      s.kod, s.unvan, s.ticari_ad ?? null, s.slogan ?? null, s.adres ?? null, s.sehir ?? null,
      s.ulke ?? 'Türkiye', s.vergi_no ?? null, s.telefon ?? null, s.email ?? null, s.web ?? null,
      s.banka_adi ?? null, s.banka_sube ?? null, s.sube_kodu ?? null, s.hesap_sahibi ?? null,
      s.hesap_no ?? null, s.iban_usd ?? null, s.swift ?? null,
      lg[s.kod] ?? null, s.renk, s.teklif_onek, s.aktif ?? 1, s.sira,
    );
    log(`  + şirket ${s.kod} — ${s.ticari_ad ?? s.unvan}`);
  }
  // Logolar sonradan eklendiyse tamamla
  const logoGuncelle = d.prepare(`UPDATE sirket SET logo_b64=? WHERE kod=? AND (logo_b64 IS NULL OR logo_b64='')`);
  for (const [kod, b64] of Object.entries(lg)) logoGuncelle.run(b64, kod);

  // ── Parametreler ───────────────────────────────────────────────────
  const mevcutP = parametreOku();
  for (const [k, v, aciklama] of PARAMETRELER) {
    if (mevcutP[k] === undefined) { parametreYaz(k, v, aciklama); log(`  + parametre ${k} = ${v}`); }
  }

  // ── Kullanıcılar ───────────────────────────────────────────────────
  const varKullanici = new Set(d.prepare('SELECT kod FROM kullanici').all().map((r) => r.kod));
  const ekleK = d.prepare('INSERT INTO kullanici (kod,ad,rol,pin_hash) VALUES (?,?,?,?)');
  for (const u of demoVeri.kullanicilar) {
    if (varKullanici.has(u.kod)) continue;
    ekleK.run(u.kod, u.ad, u.rol, pinHashle(u.pin));
    log(`  + kullanıcı ${u.kod} (${u.rol})`);
  }

  return { sirket: d.prepare('SELECT COUNT(*) c FROM sirket').get().c };
}

/* ── KATALOG AKTARIMI ─────────────────────────────────────────────────── */
export function katalogAktar({ dosya, sessiz = false } = {}) {
  const yol = dosya || join(KOK, 'data', 'katalog.jsonl');
  if (!existsSync(yol)) return { ok: false, hata: `Katalog dosyası yok: ${yol}` };
  const d = db();
  const satirlar = readFileSync(yol, 'utf8').split('\n').filter((s) => s.trim());
  if (!satirlar.length) return { ok: false, hata: 'Katalog dosyası boş' };

  let meta = {};
  let bas = 0;
  try {
    const ilk = JSON.parse(satirlar[0]);
    if (ilk._meta) { meta = ilk._meta; bas = 1; }
  } catch { /* meta yok */ }

  d.exec('BEGIN');
  try {
    d.prepare('UPDATE katalog_versiyon SET aktif=0').run();
    d.prepare('DELETE FROM urun').run();
    const kv = d.prepare(
      `INSERT INTO katalog_versiyon (liste_versiyonu,ilac_kuru,kaynak_dosya,aktarim_tarihi,kayit_sayisi,aktif)
       VALUES (?,?,?,?,?,1)`,
    ).run(meta.liste_versiyonu ?? null, meta.ilac_kuru ?? null, meta.kaynak_dosya ?? null,
          meta.aktarim_tarihi ?? new Date().toISOString().slice(0, 10), satirlar.length - bas);
    const kvId = Number(kv.lastInsertRowid);

    const ins = d.prepare(`
      INSERT INTO urun (barkod,ad,ad_arama,ad_latin,firma,etken_madde,etken_miktar,etken_birim,ambalaj_miktari,
        atc_kodu,atc_adi,farmasotik_form,imal_ithal,uretim_yeri,recete_turu,piyasa_durumu,mensei,
        kaynak_fiyat_eur,fsf_tl,depocu_fiyati_tl,indirimli_depocu_fiyati_tl,eczaci_fiyati_tl,
        perakende_fiyati_tl,kamu_iskonto_orani,gecerlilik_tarihi,eski_barkod,katalog_versiyon_id,aktif)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`);

    let n = 0;
    for (let i = bas; i < satirlar.length; i++) {
      let u;
      try { u = JSON.parse(satirlar[i]); } catch { continue; }
      if (!u.ad) continue;
      const arama = `${u.ad} ${u.firma ?? ''} ${u.etken_madde ?? ''} ${u.barkod ?? ''}`
        .toLocaleLowerCase('tr-TR');
      ins.run(
        u.barkod ?? null, u.ad, arama,
        normalize(`${u.ad} ${u.firma ?? ''} ${u.etken_madde ?? ''} ${u.barkod ?? ''}`),
        u.firma ?? null, u.etken_madde ?? null,
        u.etken_miktar ?? null, u.etken_birim ?? null, u.ambalaj_miktari ?? null,
        u.atc_kodu ?? null, u.atc_adi ?? null, u.farmasotik_form ?? null,
        u.imal_ithal ?? null,
        // Menşe = üretim yeri: İMAL ise Türkiye, İTHAL ise kaynak ülke
        /İMAL/i.test(u.imal_ithal ?? '') && !/İTHAL/i.test(u.imal_ithal ?? '')
          ? 'TÜRKİYE' : (u.mensei ?? null),
        u.recete_turu ?? null, u.piyasa_durumu ?? null, u.mensei ?? null,
        u.kaynak_fiyat_eur ?? null, u.fsf_tl ?? null, u.depocu_fiyati_tl ?? null,
        u.indirimli_depocu_fiyati_tl ?? null, u.eczaci_fiyati_tl ?? null,
        u.perakende_fiyati_tl ?? null, u.kamu_iskonto_orani ?? null,
        u.gecerlilik_tarihi ?? null, u.eski_barkod ? 1 : 0, kvId,
      );
      n++;
    }
    /* Tek geçerli satır yoksa durulur. Buraya kadar gelinmişse urun tablosu
       çoktan boşaltılmıştı; commit edilseydi yanlış bir dosya kataloğu
       silerdi. Hata fırlatmak ROLLBACK'e düşürür ve eldeki katalog kalır. */
    if (!n) throw new Error('Dosyada geçerli ürün satırı yok; katalog değiştirilmedi');

    /* Kalıcı maliyetler yeni katalogun üzerine yeniden yazılır; yoksa
       Excel'den gelen liste fiyatı elle girilen gerçek maliyeti ezer. */
    let sabit = 0;
    try {
      sabit = d.prepare(`
        UPDATE urun SET
          depocu_fiyati_tl = (SELECT s.depocu_fiyati_tl FROM urun_sabit_maliyet s WHERE s.barkod = urun.barkod),
          indirimli_depocu_fiyati_tl = NULL,
          kamu_iskonto_orani = NULL
        WHERE barkod IN (SELECT barkod FROM urun_sabit_maliyet)`).run().changes;
    } catch { /* tablo henüz yoksa uygulanacak kayıt da yoktur */ }
    // Elle düzeltilen marka, üretim yeri ve imal/ithal de yeni listenin üzerine yazılır
    try {
      d.exec(`UPDATE urun SET
          firma = COALESCE((SELECT k.firma FROM urun_duzeltme k WHERE k.barkod = urun.barkod), firma),
          uretim_yeri = COALESCE((SELECT k.uretim_yeri FROM urun_duzeltme k WHERE k.barkod = urun.barkod), uretim_yeri),
          imal_ithal = COALESCE((SELECT k.imal_ithal FROM urun_duzeltme k WHERE k.barkod = urun.barkod), imal_ithal)
        WHERE barkod IN (SELECT barkod FROM urun_duzeltme)`);
    } catch { /* tablo henüz yoksa uygulanacak kayıt da yoktur */ }
    d.exec('COMMIT');
    if (!sessiz) console.log(`  + katalog: ${n} ürün (${meta.liste_versiyonu ?? 'sürüm yok'})`
      + (sabit ? `, ${sabit} kalıcı maliyet uygulandı` : ''));
    return { ok: true, kayit: n, meta, kalici_maliyet: sabit };
  } catch (e) {
    d.exec('ROLLBACK');
    return { ok: false, hata: e.message };
  }
}

export function katalogBos() {
  return db().prepare('SELECT COUNT(*) c FROM urun').get().c === 0;
}
