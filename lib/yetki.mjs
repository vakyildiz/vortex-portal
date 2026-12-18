/**
 * Vortex — Yetkiler.
 *
 * TEK LİSTE. Sunucu da ekran da yetkileri buradan okur. İki ayrı liste
 * tutulursa ekranda kapalı görünen bir şey sunucuda açık kalır; yetki
 * denetiminin sessizce delindiği yer tam burasıdır.
 *
 * Rol bir paket varsayılandır; kişi bazında açılıp kapatılabilir. Kullanıcı
 * kaydındaki `yetki_json` yalnızca farkları tutar: {"rapor_gor": 0}.
 */

export const YETKILER = [
  { kod: 'teklif_duzenle', ad: 'Teklif ve sipariş düzenleme',
    aciklama: 'Yeni teklif açar, kalem ve fiyat değiştirir.' },
  { kod: 'teklif_sil', ad: 'Teklif silme',
    aciklama: 'Silinen teklif çöp kutusuna gider, oradan geri alınabilir.' },
  { kod: 'maliyet_gor', ad: 'Maliyet ve marj görme',
    aciklama: 'Alış maliyeti, kâr ve marj rakamları. Kapalıysa teklif düzenlenemez: '
      + 'fiyatı maliyeti görmeden koymak hatalı fiyat üretir.' },
  { kod: 'tahsilat_gor', ad: 'Tahsilat ve cari görme',
    aciklama: 'Ödemeler, açık bakiye ve müşteri ekstresi.' },
  { kod: 'tahsilat_gir', ad: 'Tahsilat girme',
    aciklama: 'Ödeme kaydı, dağıtım ve cariden kapatma.' },
  { kod: 'rapor_gor', ad: 'Rapor görme',
    aciklama: 'Marj ve kârlılık raporları.' },
  { kod: 'ayar_degistir', ad: 'Ayar değiştirme',
    aciklama: 'Parametreler, şirket bilgileri, katalog aktarımı ve yedekleme.' },
  { kod: 'kullanici_yonet', ad: 'Kullanıcı yönetimi',
    aciklama: 'Kullanıcı açma, rol ve yetki değiştirme, hesap kapatma.' },
];

export const YETKI_KODLARI = YETKILER.map((y) => y.kod);

/** Rol paketleri. Kişi bazında açılan yetki bunun üstüne biner. */
export const ROL_VARSAYILANI = {
  SIRKET: YETKI_KODLARI,
  OFIS: ['teklif_duzenle', 'teklif_sil', 'maliyet_gor'],
  TEDARIK: [],
};

/* ARACI (ikinci katman) rolü burada YOK ve bilerek yok. Vortex tek katmanlı
   satılır: şirket kendi rakamlarıyla çalışır, üstüne kâr ekleyen ikinci bir
   katman yoktur. Rol listede olmadığı için hiçbir kullanıcıya verilemez,
   dolayısıyla aracı ekranları hiçbir koşulda açılmaz.

   Koddaki katman süzgeçleri (katmanSuzgeci, pazarKosulu, teklif.katman)
   yerinde bırakıldı: hepsi varsayılan olarak SIRKET'e düşer ve tek katmanlı
   kurulumda doğru çalışır. Sökmek şema göçü ve geniş bir yeniden yazım
   demekti; görünürde hiçbir kazancı yoktu. */
export const ROL_ADI = {
  SIRKET: 'Yönetici', OFIS: 'Ofis personeli', TEDARIK: 'Tedarik personeli',
};

/** Verilebilecek roller. Rol doğrulaması tek yerden okunsun diye burada. */
export const ROLLER = Object.keys(ROL_ADI);

/** Kullanıcı kaydındaki farkları çözer. Bozuk JSON yetki açmaz. */
export function farklar(kullanici) {
  try {
    const o = JSON.parse((kullanici && kullanici.yetki_json) || '{}');
    const temiz = {};
    for (const k of YETKI_KODLARI) if (o[k] !== undefined) temiz[k] = o[k] ? 1 : 0;
    return temiz;
  } catch { return {}; }
}

/** Bir kullanıcının fiili yetkileri: rol paketi + kişisel farklar. */
export function kullaniciYetkileri(kullanici) {
  if (!kullanici) return [];
  const taban = new Set(ROL_VARSAYILANI[kullanici.rol] || []);
  const f = farklar(kullanici);
  for (const [k, v] of Object.entries(f)) { if (v) taban.add(k); else taban.delete(k); }
  return YETKI_KODLARI.filter((k) => taban.has(k));
}

export function yetkiliMi(kullanici, kod) {
  if (!kod) return true;
  return kullaniciYetkileri(kullanici).includes(kod);
}

/**
 * Uç → gereken yetki. Burada olmayan uç yetki istemez; rol beyaz listeleri
 * (tedarik personeli) ayrıca çalışır.
 */
export const ROTA_YETKISI = {
  'POST /api/teklif': 'teklif_duzenle',
  'PUT /api/teklif/:id': 'teklif_duzenle',
  'POST /api/teklif/:id/durum': 'teklif_duzenle',
  'POST /api/teklif/:id/para-birimi': 'teklif_duzenle',
  'POST /api/teklif/:id/kopyala': 'teklif_duzenle',
  'DELETE /api/teklif/:id': 'teklif_sil',

  'GET /api/tahsilat': 'tahsilat_gor',
  'GET /api/tahsilat/cari': 'tahsilat_gor',
  'GET /api/tahsilat/acik': 'tahsilat_gor',
  'GET /api/teklif/:id/cari': 'tahsilat_gor',
  'POST /api/tahsilat': 'tahsilat_gir',
  'PUT /api/tahsilat/:id': 'tahsilat_gir',
  'DELETE /api/tahsilat/:id': 'tahsilat_gir',
  'POST /api/teklif/:id/cariden-kapat': 'tahsilat_gir',
  'DELETE /api/teklif/:id/dagitim': 'tahsilat_gir',
  // CRM birleÅmesiyle gelen para uçları (Aralık 2026)
  'GET /api/tahsilat/avans-dagit': 'tahsilat_gor',
  'POST /api/tahsilat/belge-avanstan-kapat': 'tahsilat_gir',
  'POST /api/fatura/:id/iptal': 'tahsilat_gir',

  'GET /api/rapor/marj': 'rapor_gor',

  'PUT /api/parametre': 'ayar_degistir',
  'PUT /api/sirket/:id': 'ayar_degistir',
  'POST /api/sirket': 'ayar_degistir',
  'POST /api/katalog/aktar': 'ayar_degistir',
  'POST /api/yedek': 'ayar_degistir',
  'POST /api/yedek/geri-yukle': 'ayar_degistir',

  // GET /api/personel herkese açık: görev ve tedarik ataması kişi listesini ister;
  // yetki ayrıntısı ve e-posta yalnız kullanıcı yöneticisine döner (lib/api.mjs).
  'POST /api/personel': 'kullanici_yonet',
  'PUT /api/personel/:id': 'kullanici_yonet',
};

/**
 * Ekran yetkileri (CRM birleÅmesiyle gelen ekranların beklediği biçim). Tek kaynak
 * yine kişinin işlem yetkileridir; burada yalnız menü ve ekran bölümleri için
 * türetilir. Ayrı bir tik tablosu tutulmaz: iki liste olursa biri ekranda
 * kapalı, öteki sunucuda açık kalır.
 */
export const EKRAN_ANAHTARLARI = ['gosterge', 'gosterge_ciro', 'teklif', 'siparis', 'tedarik',
  'sevkiyat', 'tahsilat', 'musteri', 'katalog', 'rapor', 'ayar', 'teklif_maliyet', 'gorev'];
export function ekranYetkileri(kullanici) {
  const hepsi = (v) => Object.fromEntries(EKRAN_ANAHTARLARI.map((k) => [k, v]));
  if (!kullanici) return hepsi(false);
  if (kullanici.rol === 'TEDARIK') return { ...hepsi(false), tedarik: true, gorev: true };
  const y = new Set(Array.isArray(kullanici.yetkiler) ? kullanici.yetkiler : kullaniciYetkileri(kullanici));
  return {
    ...hepsi(true),
    gosterge_ciro: y.has('rapor_gor'),
    tahsilat: y.has('tahsilat_gor'),
    rapor: y.has('rapor_gor'),
    katalog: y.has('ayar_degistir'),
    ayar: y.has('ayar_degistir') || y.has('kullanici_yonet'),
    teklif_maliyet: y.has('maliyet_gor'),
  };
}
