/**
 * Vortex — Toplu ürün eşleştirme
 * ============================================================================
 * Müşteriden gelen ham listeyi (yapıştırılmış metin veya Excel) katalogla
 * eşleştirir. Saf fonksiyonlardan oluşur, sunucu ve tarayıcı aynı dosyayı
 * kullanabilir.
 *
 * Değişmez kural: hiçbir eşleşme sessizce kabul edilmez. Fonksiyonlar aday
 * döndürür, kararı kullanıcı verir. İlaçta yanlış ürün ciddi sonuç doğurur.
 * ============================================================================
 */

/* Türkçe karakterleri Latin karşılığına indirger; katalog ve müşteri listesi
   farklı yazımlar kullanabilir (ILAC / İLAÇ, COZELTI / ÇÖZELTİ). */
const LATIN = {
  'İ': 'I', 'ı': 'i', 'Ş': 'S', 'ş': 's', 'Ğ': 'G', 'ğ': 'g',
  'Ü': 'U', 'ü': 'u', 'Ö': 'O', 'ö': 'o', 'Ç': 'C', 'ç': 'c',
  'Â': 'A', 'â': 'a', 'Î': 'I', 'î': 'i', 'Û': 'U', 'û': 'u',
};

export function normalize(s) {
  return String(s ?? '')
    .replace(/[İıŞşĞğÜüÖöÇçÂâÎîÛû]/g, (c) => LATIN[c] || c)
    .toUpperCase()
    .replace(/[.,;:/()\[\]{}+*"'`]/g, ' ')
    .replace(/\s*-\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Yalnızca AYIRT EDİCİ OLMAYAN sözcükler elenir: birimler, nitelikler, dolgular.
   Farmasötik form (tablet, kapsül, krem, merhem, ampul...) ELENMEZ; krem ile
   merhem, tablet ile ampul farklı ürünlerdir ve karışmamalıdır.
   Doz sayıları da asla elenmez. */
const GEREKSIZ = new Set([
  // birimler
  'MG', 'ML', 'MCG', 'G', 'GR', 'IU', 'UI', 'MIKROGRAM', 'MIKRO', 'MEQ',
  // nitelik ve kaplama
  'FILM', 'KAPLI', 'ENTERIK', 'EFERVESAN', 'MODIFIYE', 'SALIM', 'UZUN',
  'ETKILI', 'KONTROLLU', 'GECIKMELI', 'STERIL',
  // dolgu
  'ICEREN', 'ICIN', 'HAZIRLAMAK', 'HAZIR', 'KULLANIMA', 'KULLANIM', 'KULLANIMI',
  'VE', 'ILE', 'THE', 'OF', 'YOK',
  // ambalaj sayacı
  'ADET', 'KUTU', 'BOX', 'PCS', 'PIECES', 'LIK', 'LUK', 'TOZ', 'COZUCU',
]);

/* Marka varyantını belirleyen sözcükler. Biri varsa diğerinde yoksa bu iki ürün
   büyük olasılıkla farklıdır: BUSCOPAN ile BUSCOPAN PLUS aynı şey değildir. */
const VARYANT = new Set([
  'PLUS', 'FORT', 'FORTE', 'RETARD', 'SR', 'XR', 'XL', 'MR', 'LA', 'CR',
  'DUO', 'ULTRA', 'EVESS', 'RAPID', 'RAPIDE', 'COMP', 'COMBI', 'MITE',
  'MAX', 'NEO', 'BABY', 'JUNIOR', 'PEDIATRIK', 'BT', 'OD', 'D3', 'ODT',
]);

/* Aynı formun kısaltmaları. Packing list'lerde "30 TB" yazılır, katalogda
   "30 TABLET" durur; bu ikisi aynı şeydir. Kısaltma açılmazsa eşleşme
   şüpheliye düşer ve kullanıcı 40 satırı elle onaylamak zorunda kalır.
   Yalnız GERÇEKTEN aynı olanlar buraya girer; TB ile DRAJE aynı değildir. */
const ESANLAM = new Map([
  ['TB', 'TABLET'], ['TBL', 'TABLET'], ['TAB', 'TABLET'], ['TABL', 'TABLET'],
  ['KAP', 'KAPSUL'], ['KPS', 'KAPSUL'], ['CAP', 'KAPSUL'], ['KAPS', 'KAPSUL'],
  ['AMP', 'AMPUL'], ['FLK', 'FLAKON'], ['SUR', 'SURUP'], ['SASE', 'SASET'],
  ['POM', 'POMAT'], ['SUP', 'SUPOZITUAR'],
]);

export function tokenlar(s) {
  return normalize(s).split(' ')
    .map((t) => ESANLAM.get(t) || t)
    .filter((t) => t.length > 1 && !GEREKSIZ.has(t));
}

/** Doz ve ambalaj sayıları: yanlış dozu doğru üründen ayırmak için. */
export function sayilar(s) {
  return (normalize(s).match(/\d+(?:[.,]\d+)?/g) || []).map((n) => n.replace(',', '.'));
}

/**
 * 0 ile 1 arasında benzerlik. Sözcük örtüşmesi ile doz uyumunu birlikte tartar.
 * Doz çakışması güçlü bir ceza alır; KEPPRA 250 ile KEPPRA 500 karışmamalı.
 */
export function skor(girdi, aday) {
  // Birebir aynı yazım: tartışmaya gerek yok
  if (normalize(girdi) === normalize(aday)) return 1;

  const a = tokenlar(girdi);
  const b = tokenlar(aday);
  if (!a.length || !b.length) return 0;

  const bSet = new Set(b);
  let ortak = 0;
  for (const t of new Set(a)) if (bSet.has(t)) ortak++;
  const sozcuk = ortak / Math.min(new Set(a).size, bSet.size);

  // İlk anlamlı sözcük genelde marka adıdır, ağırlığı yüksektir
  const markaUyumu = a[0] === b[0] ? 1 : (bSet.has(a[0]) ? 0.6 : 0);

  const sa = sayilar(girdi);
  const sb = sayilar(aday);
  let doz = 1;
  if (sa.length && sb.length) {
    const sbSet = new Set(sb);
    const eslesen = sa.filter((n) => sbSet.has(n)).length;
    doz = eslesen / sa.length;
    if (eslesen === 0) doz = 0.15;          // hiçbir sayı tutmuyor: ağır ceza
  }

  // Varyant uyumsuzluğu: biri PLUS/FORT/RETARD taşıyıp diğeri taşımıyorsa ayrı üründür
  const va = new Set([...new Set(a)].filter((t) => VARYANT.has(t)));
  const vb = new Set([...bSet].filter((t) => VARYANT.has(t)));
  let varyant = 1;
  if (va.size || vb.size) {
    const kesisim = [...va].filter((t) => vb.has(t)).length;
    const birlesim = new Set([...va, ...vb]).size;
    varyant = birlesim > 0 ? 0.5 + 0.5 * (kesisim / birlesim) : 1;
  }

  return Math.min(1, (sozcuk * 0.5 + markaUyumu * 0.2) * (0.55 + 0.45 * doz) * varyant * 1.35);
}

export const ESIK = { kesin: 0.78, supheli: 0.45 };

export function durumBelirle(s) {
  if (s >= ESIK.kesin) return 'kesin';
  if (s >= ESIK.supheli) return 'supheli';
  return 'yok';
}

/* ── HAM LİSTE AYRIŞTIRMA ─────────────────────────────────────────────────
 * Desteklenen biçimler (satır başına bir kalem):
 *   Ürün adı <TAB> 300
 *   Ürün adı ; 300
 *   Ürün adı , 300
 *   Ürün adı    300          (iki veya daha fazla boşluk)
 *   300 x Ürün adı
 *   Ürün adı                 (adet yok, 1 kabul edilir)
 * Baştaki sıra numarası ("12." veya "12)") atılır.
 */
export function metniAyristir(metin) {
  const satirlar = String(metin ?? '').split(/\r?\n/);
  const cikti = [];

  for (const ham of satirlar) {
    const s = ham.trim();
    if (!s) continue;
    if (/^(#|\/\/)/.test(s)) continue;

    // Başlık satırlarını atla
    if (/^(urun|ürün|product|item|ilac|ilaç|name|adi|adı)\b/i.test(s) && !/\d/.test(s)) continue;

    let kalan = s.replace(/^\s*\d{1,3}\s*[.)]\s+/, '');   // sıra numarası
    let adet = null;
    let hedefFiyat = null;

    // "300 x Ürün"
    const onEk = kalan.match(/^(\d[\d.,]*)\s*[xX*]\s+(.+)$/);
    if (onEk) {
      adet = sayiCevir(onEk[1]);
      kalan = onEk[2];
    } else {
      // Ayraçla bölünmüş alanlar
      const parcalar = kalan.split(/\t+|\s*;\s*|\s*\|\s*|\s{2,}/).map((p) => p.trim()).filter(Boolean);
      if (parcalar.length >= 2) {
        const sonrakiler = parcalar.slice(1).filter((p) => /^[\d.,\s]+$/.test(p));
        if (sonrakiler.length) {
          adet = sayiCevir(sonrakiler[0]);
          if (sonrakiler[1]) hedefFiyat = sayiCevir(sonrakiler[1]);
          kalan = parcalar[0];
        } else {
          kalan = parcalar.join(' ');
        }
      } else {
        // Virgül ayracı: son alan tamamen sayıysa adet say
        const v = kalan.split(',').map((p) => p.trim());
        if (v.length >= 2 && /^\d[\d.]*$/.test(v[v.length - 1])) {
          adet = sayiCevir(v.pop());
          kalan = v.join(', ');
        } else {
          // "Ürün adı 300" — sondaki tek boşluklu sayı, ancak ürün adı zaten
          // doz içerdiği için yalnızca birim sözcüğü YOKSA adet sayılır
          const son = kalan.match(/^(.*\S)\s+(\d{1,6})$/);
          if (son && !/\b(MG|ML|MCG|IU|G|GR)\s*$/i.test(son[1])) {
            const gövde = son[1];
            // Ambalaj ifadesiyle bitiyorsa (ör. "20 TABLET") adet değildir
            if (!/\b(TABLET|KAPSUL|FLAKON|AMPUL|DRAJE|POSET|SASE)\b/i.test(kalan.slice(-24))) {
              adet = sayiCevir(son[2]);
              kalan = gövde;
            }
          }
        }
      }
    }

    const ad = kalan.trim();
    if (!ad) continue;
    cikti.push({ ham: s, ad, adet: adet && adet > 0 ? adet : 1, hedefFiyat });
  }
  return cikti;
}

function sayiCevir(v) {
  const t = String(v).replace(/\s/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Girdileri katalog adaylarıyla eşler.
 * `adaylariGetir(girdi)` çağrılarak ön filtre uygulanır (tüm katalog taranmaz).
 */
export function eslestir(girdiler, adaylariGetir, { adayGoster = 5 } = {}) {
  return girdiler.map((g, sira) => {
    const adaylar = adaylariGetir(g) || [];
    const puanli = adaylar
      .map((u) => ({
        urun: u,
        // Barkodla bulunan kayıt kesindir; ad benzerliğine bakılmaz
        skor: u.__barkodEslesti ? 1 : skor(g.ad, u.ad),
        barkodla: !!u.__barkodEslesti,
      }))
      .sort((a, b) => b.skor - a.skor)
      .slice(0, adayGoster);

    const en = puanli[0];
    const s = en ? en.skor : 0;
    const durum = durumBelirle(s);

    // İki aday birbirine çok yakınsa kesin sayma, kullanıcıya sordur.
    // Tam eşleşme (1.0) ve barkod eşleşmesi bu kuralın dışındadır.
    const ikinci = puanli[1];
    const kesinKanit = !!(en && (en.barkodla || en.skor >= 0.999));
    const belirsiz = !kesinKanit && !!(ikinci && en && en.skor - ikinci.skor < 0.06);

    return {
      sira: sira + 1,
      ham: g.ham,
      ad: g.ad,
      adet: g.adet,
      hedefFiyat: g.hedefFiyat ?? null,
      durum: durum === 'kesin' && belirsiz ? 'supheli' : durum,
      belirsiz,
      secili: durum === 'yok' ? null : (en ? en.urun.id : null),
      adaylar: puanli.map((p) => ({ ...p.urun, skor: p.skor, barkodla: p.barkodla })),
    };
  });
}

/* ── MÜŞTERİ ÜNVANI (13.12.2026) ─────────────────────────────────────
   Müşteri adları tamamen büyük harf ve İngilizce karakterle saklanır
   (ürün kararı). Türkçe harf önce Latin karşılığına çevrilir, sonra
   büyütülür; böylece "i" asla "İ" olmaz, "I" olur. Diğer aksanlı harfler
   (é, ñ, ä…) aksansız hâline iner. normalize()'dan farkı: noktalama
   silinmez ("LTD.", "&", "-" yerinde kalır), yalnız boşluk sadeleşir. */
export function musteriAdi(s) {
  return String(s ?? '')
    .replace(/[İıŞşĞğÜüÖöÇçÂâÎîÛû]/g, (c) => LATIN[c] || c)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}
