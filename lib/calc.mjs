/**
 * Vortex — HESAP ÇEKİRDEĞİ
 * ============================================================================
 * Tek doğruluk kaynağı. Hem sunucu (node) hem tarayıcı bu dosyayı kullanır.
 * Spec 13.1 değişmez kuralları:
 *   1. Çarpanlar parametre tablosundan gelir, sabit yazılmaz.
 *   2. Teklif kaydedilince parametreler teklifin içine kopyalanır.
 *   3. Ürün fiyatı katalogdan değerle taşınır, referansla değil.
 *   4. Hesap tek saf fonksiyonda toplanır; arayüz hesap yapmaz.
 *   5. Yuvarlama sadece gösterimde. Bu dosyada toFixed YOKTUR. Tek istisna:
 *      kurusYuvarla açık tekliflerde birim fiyat kuruşa yuvarlanır, çünkü
 *      belgeye basılan birim fiyat × adet satır tutarını vermelidir.
 *   6. Elle fiyat girişi satırı kilitler.
 * ============================================================================
 */

/** Parametre varsayılanları (Karar 2, 3, 4). */
export const VARSAYILAN_PARAMETRE = Object.freeze({
  /* Pazar, KDV'nin nerede durduğunu belirler:
       'IHRACAT'  KDV maliyet tabanında kalır, satışta KDV yoktur.
       'IC'       KDV alışta indirilir (maliyete binmez), satış fiyatının
                  üstüne eklenir ve belgede ayrı satır olarak gösterilir. */
  pazar:          'IHRACAT',
  kdvOrani:            0.10,   // Karar 2 — ihracatta maliyet tabanında kalır
  araciOrani:          0.05,   // Karar 3 — matrah KDV dahil tutar
  satisKuru:          48.00,   // Karar 4 — TL/USD
  globalMarjYuzde:       20,   // giriş birimi MARJ (Karar 7)
  marjEsigiUyari:        12,   // altında uyarı verilir
  sevkiyatGideriUSD:      0,   // gümrük, sertifika, sigorta — satırlara dağıtılır
  dagitimAnahtari:  'deger',   // 'deger' | 'adet'
  bankaOrani:             0,
  komisyonOrani:          0,
  vadeGun:                0,
  yillikFaiz:             0,
  navlunYansitilanUSD:    0,   // müşteriye yansıtılan navlun (gelir)
  navlunGercekUSD:        0,   // gerçekleşen navlun gideri
  /* Gerçek navlun girildi mi? null ise çıkarılır: yansıtılan navlun varken
     gider 0 ise girilmemiş sayılır ve navlun kâra eklenmez. */
  navlunGercekGirildi:   null,
  /* Soğuk zincir ek kalemleri: navlun gibi genel toplama girer, kâra gerçek
     gideri bilindiğinde girer (ikisi birlikte değerlendirilir). */
  dataLoggerYansitilanUSD: 0,
  dataLoggerGercekUSD:     0,
  sogukKutuYansitilanUSD:  0,
  sogukKutuGercekUSD:      0,
  kurusYuvarla:         false,   // birim fiyat kuruşa yuvarlanır (yeni teklifler)
});

/**
 * Teklif kaydından (veritabanı satırı) hesap parametresi. Sunucu ve tarayıcı
 * aynı eşlemeyi kullanır; biri bir alanı unutursa iki ekran farklı sayı verir.
 */
export function teklifParametresiOku(t) {
  if (!t) return parametreleriBirlestir({});
  return parametreleriBirlestir({
    pazar: t.pazar,
    kdvOrani: t.kdv_orani_snapshot,
    araciOrani: t.araci_orani_snapshot,
    satisKuru: t.kur_snapshot,
    globalMarjYuzde: t.global_marj_yuzde,
    marjEsigiUyari: t.marj_esigi_uyari,
    sevkiyatGideriUSD: t.sevkiyat_gideri_usd,
    dagitimAnahtari: t.dagitim_anahtari,
    bankaOrani: t.banka_orani,
    komisyonOrani: t.komisyon_orani,
    vadeGun: t.vade_gun,
    yillikFaiz: t.yillik_faiz,
    navlunYansitilanUSD: t.navlun_yansitilan,
    navlunGercekUSD: t.navlun_gercek,
    // Bağlı aracı kopyasında gerçek navlun şirketin yansıttığıdır, her zaman bellidir
    navlunGercekGirildi: t.katman === 'ARACI' && t.kaynak_teklif_id ? true : null,
    dataLoggerYansitilanUSD: t.data_logger_yansitilan,
    dataLoggerGercekUSD: t.data_logger_gercek,
    sogukKutuYansitilanUSD: t.soguk_kutu_yansitilan,
    sogukKutuGercekUSD: t.soguk_kutu_gercek,
    kurusYuvarla: !!Number(t.kurus_yuvarla),
  });
}

/**
 * Toplam maliyet çarpanı.
 *   İhracat: 1,10 × 1,05 = 1,155 — KDV maliyet tabanında kalır.
 *   İç pazar: 1,05 — alış KDV'si indirilecek KDV'dir, maliyet değildir.
 */
export function maliyetCarpani(p) {
  const q = tamParametre(p);
  const kdv = icPazarMi(q) ? 0 : num(q.kdvOrani);
  return (1 + kdv) * (1 + num(q.araciOrani));
}

/** Eksik alanları varsayılanla tamamlar. Kısmi parametre objesine karşı koruma. */
function tamParametre(p) {
  if (p && p.__tam) return p;
  return parametreleriBirlestir(p);
}

/** Sayıya çevrilmeyen parametreler. */
const METIN_PARAMETRELERI = ['pazar', 'dagitimAnahtari'];

export function parametreleriBirlestir(kismi) {
  const p = { ...VARSAYILAN_PARAMETRE, __tam: true };
  for (const k of Object.keys(VARSAYILAN_PARAMETRE)) {
    if (METIN_PARAMETRELERI.includes(k)) continue;
    if (kismi && kismi[k] !== undefined && kismi[k] !== null && kismi[k] !== '') {
      p[k] = Number(kismi[k]);
    }
  }
  if (kismi && kismi.dagitimAnahtari) p.dagitimAnahtari = kismi.dagitimAnahtari;
  p.pazar = icPazarMi(kismi && kismi.pazar !== undefined ? kismi : p) ? 'IC' : 'IHRACAT';
  return p;
}

/** Tek karar noktası: bu kayıt iç pazar mı? */
export function icPazarMi(p) {
  return String((p && p.pazar) || '').toUpperCase() === 'IC';
}

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

/* ── MARJ / MARKUP DÖNÜŞÜMLERİ ─────────────────────────────────────────────
 * marj   = kâr / satış      (gerçek brüt marj)
 * markup = kâr / maliyet    (eski v6.6 aracının "margin" dediği şey)
 * Marj %100'e yaklaştıkça fiyat sonsuza gider; 99,9'da sınırlanır.
 */
export const MARJ_TAVANI = 99.9;

export function marjdanMarkup(marj) {
  const m = num(marj) / 100;
  if (m >= 1) return Infinity;
  return (m / (1 - m)) * 100;
}

export function markuptanMarj(markup) {
  const k = num(markup) / 100;
  return (k / (1 + k)) * 100;
}

export function marjdanFiyat(maliyet, marj) {
  const m = Math.min(num(marj), MARJ_TAVANI) / 100;
  return num(maliyet) / (1 - m);
}

export function fiyattanMarj(fiyat, maliyet) {
  const f = num(fiyat);
  return f > 0 ? ((f - num(maliyet)) / f) * 100 : 0;
}

export function fiyattanMarkup(fiyat, maliyet) {
  const c = num(maliyet);
  return c > 0 ? ((num(fiyat) - c) / c) * 100 : 0;
}

/* ── KATMAN 1: ÜRÜN ALIŞ MALİYETİ ────────────────────────────────────────── */
/**
 * Karar 1: indirimli fiyat yoksa düz depocu fiyatına düşmek DOĞRU davranıştır.
 * Uyarı üretilmez; sadece `iskontoUygulandi` raporlama bayrağı yazılır.
 */
export function birimAlisMaliyeti(urun, parametre) {
  const p = tamParametre(parametre);
  const ind = urun.indirimliDepocuFiyatiTL;
  const iskontoUygulandi = ind !== null && ind !== undefined && num(ind) > 0;
  const temelFiyatTL = iskontoUygulandi ? num(ind) : num(urun.depocuFiyatiTL);
  const birimAlisTL = temelFiyatTL * maliyetCarpani(p);
  const kur = num(p.satisKuru);
  return {
    temelFiyatTL,
    iskontoUygulandi,
    birimAlisTL,
    birimAlisUSD: kur > 0 ? birimAlisTL / kur : 0,
  };
}

/* MF (mal fazlası): "7+2" = 7 alınana 2 bedava, 9 ürün 7 ürün parasına gelir.
 * Birim alış maliyeti 7/9 ile çarpılır. Boş ya da biçimi bozuk değer etkisizdir. */
export function mfOrani(mf) {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*\+\s*(\d+(?:[.,]\d+)?)\s*$/.exec(String(mf ?? ''));
  if (!m) return 1;
  const al = Number(m[1].replace(',', '.')), bedava = Number(m[2].replace(',', '.'));
  return al > 0 ? al / (al + bedava) : 1;
}

/* ── ANA HESAP ────────────────────────────────────────────────────────────
 * satir = {
 *   urun: { depocuFiyatiTL, indirimliDepocuFiyatiTL } | null
 *   sabitCekirdekUSD: number|null   // ARACI katmanı: şirketin satış fiyatı
 *   adet, birimDegiskenGiderUSD, marjYuzde,
 *   elleFiyatUSD: number|null, kilitli: bool
 * }
 * Kilit kuralı: kilitli satırda fiyat sabittir, maliyet değişirse MARJ yeniden
 * hesaplanır ve toplamlar güncellenir (spec HATA 1'in düzeltmesi).
 */
export function hesapla(satirlar, parametre) {
  const p = parametreleriBirlestir(parametre);
  const list = Array.isArray(satirlar) ? satirlar : [];

  // ── Geçiş 1: çekirdek maliyet ve dağıtım ağırlıkları ──────────────────
  const taban = list.map((s) => {
    const adet = Math.max(num(s.adet), 0);
    let alis = s.sabitCekirdekUSD !== null && s.sabitCekirdekUSD !== undefined
      ? { temelFiyatTL: 0, iskontoUygulandi: false,
          birimAlisTL: num(s.sabitCekirdekUSD) * num(p.satisKuru),
          birimAlisUSD: num(s.sabitCekirdekUSD) }
      : birimAlisMaliyeti(s.urun || {}, p);
    const mf = mfOrani(s.mf);
    if (mf !== 1) alis = { ...alis, birimAlisTL: alis.birimAlisTL * mf, birimAlisUSD: alis.birimAlisUSD * mf };
    const cekirdekUSD = alis.birimAlisUSD + num(s.birimDegiskenGiderUSD);
    const kilitli = !!s.kilitli && s.elleFiyatUSD !== null && s.elleFiyatUSD !== undefined;
    const geciciFiyat = kilitli ? num(s.elleFiyatUSD) : marjdanFiyat(cekirdekUSD, s.marjYuzde);
    return { adet, alis, cekirdekUSD, kilitli, geciciTutar: geciciFiyat * adet };
  });

  const toplamGeciciTutar = taban.reduce((a, b) => a + b.geciciTutar, 0);
  const toplamAdet = taban.reduce((a, b) => a + b.adet, 0);

  // ── Geçiş 2: sevkiyat dağıtımı, finansman, nihai fiyat ────────────────
  const sonucSatirlar = list.map((s, i) => {
    const t = taban[i];
    const pay = p.dagitimAnahtari === 'adet'
      ? (toplamAdet > 0 ? t.adet / toplamAdet : 0)
      : (toplamGeciciTutar > 0 ? t.geciciTutar / toplamGeciciTutar : 0);

    const satirSevkiyatUSD = num(p.sevkiyatGideriUSD) * pay;
    const birimSevkiyatUSD = t.adet > 0 ? satirSevkiyatUSD / t.adet : 0;
    const birimFinansmanUSD = t.cekirdekUSD * (num(p.yillikFaiz) / 100 / 365) * num(p.vadeGun);
    const birimMaliyetUSD = t.cekirdekUSD + birimSevkiyatUSD + birimFinansmanUSD;

    const hamFiyatUSD = t.kilitli
      ? num(s.elleFiyatUSD)
      : marjdanFiyat(birimMaliyetUSD, s.marjYuzde);
    const birimFiyatUSD = p.kurusYuvarla ? Math.round(hamFiyatUSD * 100) / 100 : hamFiyatUSD;

    const satirToplamiUSD = birimFiyatUSD * t.adet;
    const satirMaliyetiUSD = birimMaliyetUSD * t.adet;
    const kesintilerUSD = satirToplamiUSD * (num(p.bankaOrani) + num(p.komisyonOrani)) / 100;
    const karUSD = satirToplamiUSD - kesintilerUSD - satirMaliyetiUSD;

    const marjYuzde = satirToplamiUSD > 0 ? (karUSD / satirToplamiUSD) * 100 : 0;
    const markupYuzde = satirMaliyetiUSD > 0 ? (karUSD / satirMaliyetiUSD) * 100 : 0;

    return {
      ...t.alis,
      mfOrani: mfOrani(s.mf),
      adet: t.adet,
      kilitli: t.kilitli,
      birimDegiskenGiderUSD: num(s.birimDegiskenGiderUSD),
      cekirdekUSD: t.cekirdekUSD,
      birimSevkiyatUSD,
      birimFinansmanUSD,
      birimMaliyetUSD,
      birimFiyatUSD,
      satirToplamiUSD,
      satirMaliyetiUSD,
      kesintilerUSD,
      karUSD,
      marjYuzde,
      markupYuzde,
      esikAltinda: marjYuzde < num(p.marjEsigiUyari) - 1e-9,
    };
  });

  // ── Toplamlar ─────────────────────────────────────────────────────────
  const araToplamUSD    = sonucSatirlar.reduce((a, r) => a + r.satirToplamiUSD, 0);
  const toplamMaliyetUSD = sonucSatirlar.reduce((a, r) => a + r.satirMaliyetiUSD, 0);
  const toplamKesintiUSD = sonucSatirlar.reduce((a, r) => a + r.kesintilerUSD, 0);
  const brutKarUSD      = sonucSatirlar.reduce((a, r) => a + r.karUSD, 0);

  /* Navlun genel toplama her zaman girer. Kâra yalnız gerçek gideri
     bilindiğinde girer: gider girilmeden müşteriden alınan navlunun tamamı
     kâr sayılırsa net kâr şişer. */
  const navlunYansitilanUSD = num(p.navlunYansitilanUSD);
  const navlunGercekUSD     = num(p.navlunGercekUSD);
  const navlunGirildi       = p.navlunGercekGirildi === null || p.navlunGercekGirildi === undefined
    ? (navlunGercekUSD > 0 || navlunYansitilanUSD === 0) : !!p.navlunGercekGirildi;
  const navlunFarkiUSD      = navlunGirildi ? navlunYansitilanUSD - navlunGercekUSD : 0;
  // Data logger ve cold chain box: navlunla aynı kural, ayrı kalem
  const dataLoggerYansitilanUSD = num(p.dataLoggerYansitilanUSD);
  const dataLoggerGercekUSD     = num(p.dataLoggerGercekUSD);
  const sogukKutuYansitilanUSD  = num(p.sogukKutuYansitilanUSD);
  const sogukKutuGercekUSD      = num(p.sogukKutuGercekUSD);
  const ekKalemYansitilanUSD    = dataLoggerYansitilanUSD + sogukKutuYansitilanUSD;
  const ekKalemGercekUSD        = dataLoggerGercekUSD + sogukKutuGercekUSD;
  const ekGirildi           = p.navlunGercekGirildi === null || p.navlunGercekGirildi === undefined
    ? (ekKalemGercekUSD > 0 || ekKalemYansitilanUSD === 0) : !!p.navlunGercekGirildi;
  const ekKalemFarkiUSD     = ekGirildi ? ekKalemYansitilanUSD - ekKalemGercekUSD : 0;
  const genelToplamUSD      = araToplamUSD + navlunYansitilanUSD + ekKalemYansitilanUSD;
  const netKarUSD           = brutKarUSD + navlunFarkiUSD + ekKalemFarkiUSD;

  /* İç pazarda satış KDV'si genel toplamın üstüne biner. Tahsil edilip
     devlete ödenir; kâr değildir, bu yüzden hiçbir kâr rakamına girmez. */
  const icPazar      = icPazarMi(p);
  const satisKdvUSD  = icPazar ? genelToplamUSD * num(p.kdvOrani) : 0;
  const odenecekUSD  = genelToplamUSD + satisKdvUSD;

  return {
    parametre: p,
    maliyetCarpani: maliyetCarpani(p),
    satirlar: sonucSatirlar,
    toplam: {
      satirSayisi: sonucSatirlar.length,
      toplamAdet,
      araToplamUSD,
      navlunYansitilanUSD,
      genelToplamUSD,
      icPazar,
      satisKdvOrani: icPazar ? num(p.kdvOrani) : 0,
      satisKdvUSD,
      odenecekUSD,
      toplamMaliyetUSD,
      toplamKesintiUSD,
      brutKarUSD,
      navlunGercekUSD,
      navlunFarkiUSD,
      netKarUSD,
      navlunGideriEksik: !navlunGirildi && navlunYansitilanUSD > 0,
      dataLoggerYansitilanUSD, dataLoggerGercekUSD,
      sogukKutuYansitilanUSD, sogukKutuGercekUSD,
      ekKalemYansitilanUSD, ekKalemGercekUSD, ekKalemFarkiUSD,
      ekKalemGideriEksik: !ekGirildi && ekKalemYansitilanUSD > 0,
      // Ürün marjı ve markup aynı tabandan: ürün kârı / ürün satışı, ürün kârı / ürün maliyeti
      ortalamaMarjYuzde:   araToplamUSD > 0 ? (brutKarUSD / araToplamUSD) * 100 : 0,
      ortalamaMarkupYuzde: toplamMaliyetUSD > 0 ? (brutKarUSD / toplamMaliyetUSD) * 100 : 0,
      // Navlun dahil net kâr oranı ayrı tutulur ve ayrı adla gösterilir
      netMarjYuzde:        genelToplamUSD > 0 ? (netKarUSD / genelToplamUSD) * 100 : 0,
      iskontoluSatir:   sonucSatirlar.filter((r) => r.iskontoUygulandi).length,
      iskontosuzSatir:  sonucSatirlar.filter((r) => !r.iskontoUygulandi).length,
      esikAltiSatir:    sonucSatirlar.filter((r) => r.esikAltinda).length,
    },
  };
}

/* ── ARACI KATMANI ────────────────────────────────────────────────────────
 * Aracının kârı ŞİRKET fiyatının ÜZERİNE biner: müşteri daha fazla öder.
 * Aracının maliyeti = şirketin satış fiyatı.
 */
export function hesaplaAraci(sirketSonuc, araciSatirlar, parametre) {
  const eslenmis = (araciSatirlar || []).map((s, i) => ({
    ...s,
    urun: null,
    mf: null,   // aracının maliyeti şirketin satış fiyatıdır; MF orada zaten fiyata yansımış
    sabitCekirdekUSD: sirketSonuc.satirlar[i]
      ? sirketSonuc.satirlar[i].birimFiyatUSD
      : num(s.sabitCekirdekUSD),
  }));
  // Aracı katmanında şirketin sevkiyat/finansman kalemleri tekrar yüklenmez.
  const p = parametreleriBirlestir({
    ...parametre,
    sevkiyatGideriUSD: num(parametre && parametre.araciSevkiyatGideriUSD),
    vadeGun: 0,
    yillikFaiz: 0,
  });
  return hesapla(eslenmis, p);
}

/** Şirket ile aracı katmanını satır satır karşılaştırır (yalnız ARACI görür). */
export function karsilastir(sirketSonuc, araciSonuc) {
  const n = Math.max(sirketSonuc.satirlar.length, araciSonuc.satirlar.length);
  const satirlar = [];
  for (let i = 0; i < n; i++) {
    const s = sirketSonuc.satirlar[i];
    const a = araciSonuc.satirlar[i];
    if (!s || !a) continue;
    satirlar.push({
      adet: a.adet,
      sirketMaliyetUSD: s.birimMaliyetUSD,
      sirketFiyatUSD: s.birimFiyatUSD,
      sirketMarjYuzde: s.marjYuzde,
      araciFiyatUSD: a.birimFiyatUSD,
      araciMarjYuzde: a.marjYuzde,
      birimFarkUSD: a.birimFiyatUSD - s.birimFiyatUSD,
      satirFarkUSD: a.satirToplamiUSD - s.satirToplamiUSD,
      araciKarUSD: a.karUSD,
      musteriyeOranYuzde: s.birimFiyatUSD > 0
        ? ((a.birimFiyatUSD - s.birimFiyatUSD) / s.birimFiyatUSD) * 100 : 0,
    });
  }
  return {
    satirlar,
    toplam: {
      sirketTahsilatUSD: sirketSonuc.toplam.genelToplamUSD,
      araciTahsilatUSD:  araciSonuc.toplam.genelToplamUSD,
      farkUSD:           araciSonuc.toplam.genelToplamUSD - sirketSonuc.toplam.genelToplamUSD,
      sirketNetKarUSD:   sirketSonuc.toplam.netKarUSD,
      araciNetKarUSD:    araciSonuc.toplam.netKarUSD,
      birlesikKarUSD:    sirketSonuc.toplam.netKarUSD + araciSonuc.toplam.netKarUSD,
    },
  };
}

/* ── BİÇİMLENDİRME (yalnızca gösterim) ───────────────────────────────────── */
export const bic = {
  usd: (v, d = 2) => '$ ' + (Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }),
  tl:  (v, d = 2) => '₺ ' + (Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }),
  yuzde: (v, d = 1) => '%' + (Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }),
  sayi: (v, d = 0) => (Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d }),
};

/**
 * Miad (son kullanma) değerini AA/YYYY biçimine getirir. Depo tablolarında
 * tarih çoğu zaman Excel seri numarası olarak gelir (46784 = 01.02.2028);
 * metin olarak da "01.02.2028", "2028-02", "02/28" gibi yazılabilir.
 * Tanınmayan değer olduğu gibi bırakılır.
 */
export function miadDuzelt(v) {
  if (v === null || v === undefined) return '';
  const ay = (a, y) => {
    a = Number(a); y = Number(y);
    if (y < 100) y += 2000;
    if (!(a >= 1 && a <= 12) || !(y >= 2000 && y <= 2100)) return null;
    return String(a).padStart(2, '0') + '/' + y;
  };
  if (v instanceof Date && !isNaN(v)) return ay(v.getMonth() + 1, v.getFullYear()) || '';
  const s = String(v).trim();
  if (!s) return '';
  // Excel seri günü (1900 tabanlı): 2000-2100 arası tarihler 36526-73051
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = Number(s);
    if (n >= 36526 && n <= 73051) {
      const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5);
      return ay(t.getUTCMonth() + 1, t.getUTCFullYear()) || s;
    }
  }
  let m = s.match(/^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?(?:[ T].*)?$/);
  if (m) return ay(m[2], m[1]) || s;
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) return ay(m[2], m[3]) || s;
  m = s.match(/^(\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (m) return ay(m[1], m[2]) || s;
  return s;
}

/* 7 Ekim'de tedarik Excel'indeki "ÜRÜN ADEDİ" başlığı tedarikçi olarak
   açıldı ve 178 adet ona yazıldı. Başlık gibi duran ad tedarikçi olmaz.
   Tam kelime aranır: "Selçuk İlaç Deposu" gibi gerçek adlar engellenmez. */
export function basliktanTedarikci(ad) {
  const s = String(ad || '').trim().toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ');
  if (/^(ÜRÜN|URUN|İLAÇ|ILAC|MAL|PRODUCT)( (ADI|ADEDİ|ADEDI|İSMİ|ISMI|KODU|NAME|LİSTESİ))?$/.test(s)) return true;
  if (/(^| )(ADET|ADEDİ|ADEDI|MİKTAR|MİKTARI|MIKTAR|QTY|QUANTITY|TOPLAM|TOTAL|BARKOD|BARCODE|FİYAT|FIYAT|TUTAR|GEREKLİ|GEREKEN|KALAN|EKSİK|SIRA|NO)( |$)/.test(s)) return true;
  return false;
}
