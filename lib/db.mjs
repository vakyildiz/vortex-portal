/**
 * Vortex — Veritabanı şeması ve erişim katmanı
 * Node'un yerleşik node:sqlite modülü kullanılır; hiçbir npm bağımlılığı yoktur.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync, existsSync } from 'node:fs';
import { normalize, musteriAdi } from './eslestir.mjs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const KOK = dirname(dirname(fileURLToPath(import.meta.url)));
export const DB_YOLU = join(KOK, 'data', 'vortex.db');

export const SEMA_VERSIYON = 1;

export const DURUMLAR = [
  'Taslak', 'Gönderildi', 'Revize', 'Onaylandı',
  'Kısmi Sevk', 'Sevk Edildi', 'Tahsil Edildi', 'Kapandı', 'Kaybedildi',
];

/** Kullanıcının elle koyduğu, sevkiyatın ezmemesi gereken durumlar. */
export const KILITLI_DURUMLAR = ['Tahsil Edildi', 'Kapandı', 'Kaybedildi'];

/* Bir kayıt hangi ekranda görünür: DURUMA bakılır, geçmişine değil.
   Onaydan geri alınan sipariş tekrar teklif olur ve Teklifler ekranına döner;
   sipariş tarihi damgası kayıtta kalır ama ekranı belirlemez. Aksi halde
   kayıt iki ekranın arasında kaybolur, bir kez yaşandı. */
export const SIPARIS_DURUMLARI = ['Onaylandı', 'Kısmi Sevk', 'Sevk Edildi',
  'Tahsil Edildi', 'Kapandı'];

/* Henüz siparişe dönmemiş ya da onaydan geri alınmış kayıtlar. */
export const TEKLIF_DURUMLARI = ['Taslak', 'Gönderildi', 'Revize', 'Kaybedildi'];

/* Siparişin fiili aşaması, veriden hesaplanır; kimse elle işaretlemez.
   Renk buradan gelir, o yüzden yalan söyleyemez. */
export const SIPARIS_ASAMALARI = {
  yeni:       { ad: 'Yeni sipariş', renk: 'yesil',   sira: 1 },
  tedarikte:  { ad: 'Tedarikte',    renk: 'amber',   sira: 2 },
  hazir:      { ad: 'Sevke hazır',  renk: 'mor',     sira: 3 },
  kismi:      { ad: 'Kısmi sevk',   renk: 'mavi',    sira: 4 },
  sevk:       { ad: 'Sevk edildi',  renk: 'lacivert',sira: 5 },
  kapandi:    { ad: 'Kapandı',      renk: 'notr',    sira: 6 },
};

export const SEVKIYAT_DURUMLARI = ['Hazırlanıyor', 'Yolda', 'Teslim Edildi', 'İptal'];

let _db = null;

export function db() {
  if (_db) return _db;
  if (!existsSync(dirname(DB_YOLU))) mkdirSync(dirname(DB_YOLU), { recursive: true });
  _db = new DatabaseSync(DB_YOLU);
  // Google Drive ile senkronize edilen bir klasörde tek dosya kalsın diye WAL kapalı.
  _db.exec(`
    PRAGMA journal_mode = DELETE;
    PRAGMA synchronous  = FULL;
    PRAGMA foreign_keys = ON;
  `);
  semaKur(_db);
  return _db;
}

/* Geri yükleme için: bağlantı kapatılır, dosya değiştirilir, yeniden açılır.
   Başka hiçbir yerde kullanılmaz; açık bağlantı üzerinden dosya değiştirmek
   veriyi bozar. */
export function dbKapat() {
  if (!_db) return;
  try { _db.close(); } catch { /* zaten kapalıysa sorun değil */ }
  _db = null;
}

export function sha(s) {
  return createHash('sha256').update(String(s), 'utf8').digest('hex');
}

/* PIN saklama. Eski kayitlar duz sha256 tutuyordu: tuzsuz ve tek turlu oldugu
   icin veritabani sizarsa dort haneli bir PIN saniyeler icinde bulunur. Yeni
   kayitlar tuzlu scrypt ile yazilir; eski bicim giriste hala dogrulanir ve o
   giriste yerinde yukseltilir, boylece kimse kilitli kalmaz. */
const SCRYPT = { N: 16384, r: 8, p: 1 };
const PIN_UZUNLUK = 64;

export function pinHashle(pin) {
  const tuz = randomBytes(16).toString('hex');
  const hash = scryptSync(String(pin), tuz, PIN_UZUNLUK, SCRYPT).toString('hex');
  return 's2$' + tuz + '$' + hash;
}

/** Saklanan hash eski (tuzsuz sha256) bicimde mi. */
export function pinEskiBicim(saklanan) {
  return !String(saklanan || '').startsWith('s2$');
}

/** PIN dogru mu. Her iki bicimi de kabul eder, karsilastirma sabit zamanlidir. */
export function pinDogru(pin, saklanan) {
  const s = String(saklanan || '');
  if (!s) return false;
  if (pinEskiBicim(s)) {
    const a = Buffer.from(sha(String(pin)), 'utf8');
    const b = Buffer.from(s, 'utf8');
    return a.length === b.length && timingSafeEqual(a, b);
  }
  const parca = s.split('$');
  const tuz = parca[1];
  const hash = parca[2];
  if (!tuz || !hash) return false;
  const beklenen = Buffer.from(hash, 'hex');
  if (beklenen.length !== PIN_UZUNLUK) return false;
  return timingSafeEqual(scryptSync(String(pin), tuz, PIN_UZUNLUK, SCRYPT), beklenen);
}

function semaKur(d) {
  eskiSemayiTemizle(d);
  d.exec(`
  CREATE TABLE IF NOT EXISTS sema (
    anahtar TEXT PRIMARY KEY,
    deger   TEXT NOT NULL
  );

  /* ── ŞİRKETLER (proforma kesen taraf) ─────────────────────────────── */
  CREATE TABLE IF NOT EXISTS sirket (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    kod           TEXT UNIQUE NOT NULL,
    unvan         TEXT NOT NULL,
    ticari_ad     TEXT,
    slogan        TEXT,
    adres         TEXT,
    sehir         TEXT,
    ulke          TEXT DEFAULT 'Türkiye',
    vergi_no      TEXT,
    vergi_dairesi TEXT,
    ticaret_sicil TEXT,
    mersis_no     TEXT,
    telefon       TEXT,
    email         TEXT,
    web           TEXT,
    banka_adi     TEXT,
    banka_sube    TEXT,
    sube_kodu     TEXT,
    hesap_sahibi  TEXT,
    hesap_no      TEXT,
    iban_usd      TEXT,
    swift         TEXT,
    banka_notu    TEXT DEFAULT 'Bank charges are borne by the remitter.',
    logo_b64      TEXT,
    renk          TEXT DEFAULT '#1E3A5F',
    teklif_onek   TEXT NOT NULL DEFAULT 'PI',
    aktif         INTEGER NOT NULL DEFAULT 1,
    sira          INTEGER NOT NULL DEFAULT 0
  );

  /* ── PARAMETRE TABLOSU (spec KARAR 5 — çarpanlar burada yaşar) ────── */
  CREATE TABLE IF NOT EXISTS parametre (
    anahtar           TEXT NOT NULL,
    deger             TEXT NOT NULL,
    gecerli_baslangic TEXT NOT NULL DEFAULT (date('now')),
    gecerli_bitis     TEXT,
    aciklama          TEXT,
    PRIMARY KEY (anahtar, gecerli_baslangic)
  );

  /* Katalog düzeltmesi: listedeki marka (ruhsat sahibi) ya da üretim yeri
     yanlışsa elle düzeltilir. Aktarım sonunda yeniden uygulanır; boş alan
     listeden gelir. */
  CREATE TABLE IF NOT EXISTS urun_duzeltme (
    barkod       TEXT PRIMARY KEY,
    firma        TEXT,
    uretim_yeri  TEXT,
    aciklama     TEXT,
    guncelleyen  TEXT,
    tarih        TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* ── ÜRÜN KATALOĞU (HAM alanlar; çarpan uygulanmaz) ───────────────── */
  CREATE TABLE IF NOT EXISTS urun (
    id                          INTEGER PRIMARY KEY AUTOINCREMENT,
    barkod                      TEXT,
    ad                          TEXT NOT NULL,
    ad_arama                    TEXT NOT NULL,
    ad_latin                    TEXT,
    firma                       TEXT,
    etken_madde                 TEXT,
    etken_miktar                TEXT,
    etken_birim                 TEXT,
    ambalaj_miktari             TEXT,
    atc_kodu                    TEXT,
    atc_adi                     TEXT,
    farmasotik_form             TEXT,
    imal_ithal                  TEXT,
    uretim_yeri                 TEXT,
    recete_turu                 TEXT,
    piyasa_durumu               TEXT,
    mensei                      TEXT,
    kaynak_fiyat_eur            REAL,
    fsf_tl                      REAL,
    depocu_fiyati_tl            REAL,
    indirimli_depocu_fiyati_tl  REAL,
    eczaci_fiyati_tl            REAL,
    perakende_fiyati_tl         REAL,
    kamu_iskonto_orani          REAL,
    gecerlilik_tarihi           TEXT,
    eski_barkod                 INTEGER NOT NULL DEFAULT 0,
    katalog_versiyon_id         INTEGER,
    aktif                       INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX IF NOT EXISTS ix_urun_arama  ON urun(ad_arama);
  CREATE INDEX IF NOT EXISTS ix_urun_barkod ON urun(barkod);

  CREATE TABLE IF NOT EXISTS katalog_versiyon (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    liste_versiyonu  TEXT,
    ilac_kuru        REAL,
    kaynak_dosya     TEXT,
    aktarim_tarihi   TEXT,
    kayit_sayisi     INTEGER,
    aktif            INTEGER NOT NULL DEFAULT 1
  );

  /* ── MÜŞTERİLER ───────────────────────────────────────────────────── */
  CREATE TABLE IF NOT EXISTS musteri (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    unvan         TEXT NOT NULL,
    ulke          TEXT,
    sehir         TEXT,
    adres         TEXT,
    vergi_no      TEXT,
    yetkili       TEXT,
    email         TEXT,
    telefon       TEXT,
    temsilci      TEXT,
    odeme_kosulu  TEXT DEFAULT '100% TT In Advance',
    para_birimi   TEXT DEFAULT 'USD',
    risk_limiti   REAL DEFAULT 0,
    etiketler     TEXT,
    notlar        TEXT,
    aktif         INTEGER NOT NULL DEFAULT 1,
    olusturma     TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_musteri_unvan ON musteri(unvan);

  /* ── KULLANICILAR (rol ayrımı: SIRKET / ARACI) ────────────────────── */
  CREATE TABLE IF NOT EXISTS kullanici (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    kod       TEXT UNIQUE NOT NULL,
    ad        TEXT NOT NULL,
    rol       TEXT NOT NULL CHECK (rol IN ('SIRKET','ARACI','TEDARIK','OFIS')),
    pin_hash  TEXT,
    aktif     INTEGER NOT NULL DEFAULT 1,
    eposta    TEXT
  );

  /* Görevler: kullanıcılar birbirine iş atar. Müşteri ve teklif bağı
     isteğe bağlıdır; tedarik personeline bu bağlar gönderilmez. */
  CREATE TABLE IF NOT EXISTS gorev (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    baslik      TEXT NOT NULL,
    aciklama    TEXT,
    atayan_id   INTEGER NOT NULL REFERENCES kullanici(id),
    atanan_id   INTEGER NOT NULL REFERENCES kullanici(id),
    son_tarih   TEXT,
    oncelik     TEXT NOT NULL DEFAULT 'normal' CHECK (oncelik IN ('dusuk','normal','yuksek')),
    durum       TEXT NOT NULL DEFAULT 'Açık' CHECK (durum IN ('Açık','Devam','Tamamlandı','İptal')),
    musteri_id  INTEGER REFERENCES musteri(id) ON DELETE SET NULL,
    teklif_id   INTEGER REFERENCES teklif(id) ON DELETE SET NULL,
    olusturma   TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme  TEXT NOT NULL DEFAULT (datetime('now')),
    tamamlanma  TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_gorev_atanan ON gorev(atanan_id, durum);
  CREATE INDEX IF NOT EXISTS ix_gorev_atayan ON gorev(atayan_id, durum);

  /* Saatlik değişiklik özeti için kuyruk (lib/bildirim.mjs) */
  CREATE TABLE IF NOT EXISTS bildirim_kayit (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    zaman      TEXT NOT NULL DEFAULT (datetime('now')),
    kullanici  TEXT NOT NULL,
    islem      TEXT NOT NULL,
    kayit      TEXT,
    gonderildi INTEGER NOT NULL DEFAULT 0
  );

  /* ── TEKLİF ───────────────────────────────────────────────────────────
     katman = 'SIRKET' : şirketin gördüğü, tahsil edeceği rakam
     katman = 'ARACI'  : aracı kârı eklenmiş kopya, yalnız ARACI rolü görür
     Parametreler teklife DAMGALANIR; katalog sonradan değişse de teklif değişmez.
  */
  CREATE TABLE IF NOT EXISTS teklif (
    id                    INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_no             TEXT NOT NULL,
    katman                TEXT NOT NULL DEFAULT 'SIRKET' CHECK (katman IN ('SIRKET','ARACI')),
    kaynak_teklif_id      INTEGER REFERENCES teklif(id) ON DELETE SET NULL,
    sirket_id             INTEGER NOT NULL REFERENCES sirket(id),
    musteri_id            INTEGER REFERENCES musteri(id),
    tarih                 TEXT NOT NULL DEFAULT (date('now')),
    gecerlilik            TEXT DEFAULT '7 days',
    durum                 TEXT NOT NULL DEFAULT 'Taslak',
    teslim_sekli          TEXT DEFAULT 'EXW',
    teslim_yeri           TEXT,
    odeme_kosulu          TEXT DEFAULT '100% TT In Advance',

    /* müşteri anlık görüntüsü */
    bill_unvan   TEXT, bill_adres TEXT, bill_yetkili TEXT, bill_vergi_no TEXT,
    ship_unvan   TEXT, ship_adres TEXT, ship_yetkili TEXT,

    /* parametre damgaları */
    kur_snapshot          REAL NOT NULL DEFAULT 48.0,
    kur_kaynagi           TEXT DEFAULT 'elle',
    kur_zaman             TEXT,
    kdv_orani_snapshot    REAL NOT NULL DEFAULT 0.10,
    araci_orani_snapshot  REAL NOT NULL DEFAULT 0.05,
    global_marj_yuzde     REAL NOT NULL DEFAULT 20,
    marj_esigi_uyari      REAL NOT NULL DEFAULT 12,

    /* landed cost katmanları */
    sevkiyat_gideri_usd   REAL NOT NULL DEFAULT 0,
    dagitim_anahtari      TEXT NOT NULL DEFAULT 'deger',
    banka_orani           REAL NOT NULL DEFAULT 0,
    komisyon_orani        REAL NOT NULL DEFAULT 0,
    vade_gun              INTEGER NOT NULL DEFAULT 0,
    yillik_faiz           REAL NOT NULL DEFAULT 0,
    navlun_yansitilan     REAL NOT NULL DEFAULT 0,
    navlun_gercek         REAL NOT NULL DEFAULT 0,

    banka_goster          INTEGER NOT NULL DEFAULT 1,
    notlar                TEXT,
    hazirlayan            TEXT,
    onaylayan             TEXT,
    kayip_nedeni          TEXT,
    olusturma             TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme            TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_teklif_katman  ON teklif(katman);
  CREATE INDEX IF NOT EXISTS ix_teklif_musteri ON teklif(musteri_id);
  CREATE INDEX IF NOT EXISTS ix_teklif_kaynak  ON teklif(kaynak_teklif_id);

  /* ── TEKLİF SATIRI (fiyatlar DEĞERLE taşınır, referansla değil) ───── */
  CREATE TABLE IF NOT EXISTS teklif_satiri (
    id                        INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id                 INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    sira                      INTEGER NOT NULL DEFAULT 0,
    urun_id                   INTEGER,
    barkod                    TEXT,
    urun_adi                  TEXT NOT NULL,
    firma                     TEXT,
    mensei                    TEXT,
    etken_madde               TEXT,

    depocu_fiyati_tl          REAL,
    indirimli_depocu_fiyati_tl REAL,
    iskonto_uygulandi         INTEGER NOT NULL DEFAULT 0,

    /* ARACI katmanında: şirketin satış fiyatı bu satırın maliyet tabanıdır */
    sabit_cekirdek_usd        REAL,
    /* Katalogda olmayan ürün: maliyet doğrudan USD girilir, formül atlanır */
    elle_maliyet_usd          REAL,

    adet                      REAL NOT NULL DEFAULT 1,
    birim_degisken_gider_usd  REAL NOT NULL DEFAULT 0,
    marj_yuzde                REAL NOT NULL DEFAULT 20,
    ozel_marj                 INTEGER NOT NULL DEFAULT 0,
    elle_fiyat_usd            REAL,
    kilitli                   INTEGER NOT NULL DEFAULT 0,
    notlar                    TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_satir_teklif ON teklif_satiri(teklif_id);

  /* ── SEVKİYAT ─────────────────────────────────────────────────────────
     Sevkiyat FİZİKSEL bir gönderidir; birden fazla teklifin kalemlerini
     taşıyabilir. Her satır hangi teklife ait olduğunu bilir, böylece
     kutular birleşse de ticari hesaplar ve tahsilatlar ayrı kalır.
  */
  CREATE TABLE IF NOT EXISTS sevkiyat (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    sevkiyat_no       TEXT NOT NULL,
    katman            TEXT NOT NULL DEFAULT 'SIRKET' CHECK (katman IN ('SIRKET','ARACI')),
    sirket_id         INTEGER REFERENCES sirket(id),
    musteri_id        INTEGER REFERENCES musteri(id),
    sevk_tarihi       TEXT,
    durum             TEXT NOT NULL DEFAULT 'Hazırlanıyor',

    /* ticari belge */
    ci_no             TEXT,
    ci_tarihi         TEXT,
    teslim_sekli      TEXT,
    odeme_kosulu      TEXT,
    mensei_ulke       TEXT DEFAULT 'TURKEY',
    varis_ulke        TEXT,

    /* taşıma */
    tasiyici          TEXT,
    takip_no          TEXT,
    tasima_sekli      TEXT,
    kalkis            TEXT,
    varis             TEXT,

    /* paket toplamları (satırlardan hesaplanır, elle de girilebilir) */
    brut_agirlik      REAL DEFAULT 0,
    net_agirlik       REAL DEFAULT 0,
    olculer           TEXT,

    /* müşteriye yansıtılan navlun: CI'da ayrı satır olarak görünür */
    navlun_musteriye  REAL DEFAULT 0,

    /* gerçekleşen giderler; satır değerine göre tekliflere dağıtılır */
    gercek_navlun     REAL DEFAULT 0,
    gumruk_gideri     REAL DEFAULT 0,
    sertifika_gideri  REAL DEFAULT 0,
    diger_gider       REAL DEFAULT 0,

    notlar            TEXT,
    hazirlayan        TEXT,
    olusturma         TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Sevkiyat kalemi: tek bir teklif satırına bağlıdır. */
  CREATE TABLE IF NOT EXISTS sevkiyat_satiri (
    id                INTEGER PRIMARY KEY AUTOINCREMENT,
    sevkiyat_id       INTEGER NOT NULL REFERENCES sevkiyat(id) ON DELETE CASCADE,
    teklif_id         INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    teklif_satiri_id  INTEGER REFERENCES teklif_satiri(id) ON DELETE SET NULL,
    sira              INTEGER NOT NULL DEFAULT 0,

    /* anlık görüntü: teklif sonradan değişse sevkiyat belgesi değişmez */
    barkod            TEXT,
    urun_adi          TEXT NOT NULL,
    firma             TEXT,
    mensei            TEXT,
    etken_madde       TEXT,
    birim_fiyat_usd   REAL NOT NULL DEFAULT 0,

    siparis_adet      REAL NOT NULL DEFAULT 0,
    sevk_adet         REAL NOT NULL DEFAULT 0,

    /* packing list */
    koli_no           TEXT,
    koli_adedi        REAL DEFAULT 0,
    koli_basina_adet  REAL DEFAULT 0,
    brut_agirlik      REAL DEFAULT 0,
    net_agirlik       REAL DEFAULT 0,
    olculer           TEXT,
    parti_no          TEXT,
    miad              TEXT,
    notlar            TEXT
  );

  /* ── KOLİ DETAYI ──────────────────────────────────────────────────────
     Bir koli fiziksel kutudur; içinde birden fazla ürün olabilir (karışık
     koli). Kalem satırındaki "koli adedi" özet rakamdır; burası ise hangi
     kolide hangi üründen kaç adet olduğunun kaydıdır. Koli girilmemişse
     packing list eski özet düzeninde basılır, kimse zorlanmaz.
  */
  CREATE TABLE IF NOT EXISTS koli (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    sevkiyat_id   INTEGER NOT NULL REFERENCES sevkiyat(id) ON DELETE CASCADE,
    sira          INTEGER NOT NULL DEFAULT 0,
    koli_no       TEXT NOT NULL,
    net_agirlik   REAL DEFAULT 0,
    brut_agirlik  REAL DEFAULT 0,
    olculer       TEXT,
    notlar        TEXT
  );

  /* ── TEDARİK ──────────────────────────────────────────────────────────
     Onaylanan siparişin kalemleri birden fazla tedarikçiden toplanır. Bir
     kalem birkaç tedarikçiye bölünebilir, bir tedarikçi birkaç kaleme mal
     verebilir. Bu yüzden tedarik kaydı kalem ile tedarikçi arasındaki
     bağdır, kalemin bir sütunu değildir.

     DİKKAT: tedarikçi kimliği yalnız iç ekranda görünür. Hiçbir dış belgeye
     (proforma, CI, packing list) bağlanmaz; CLAUDE.md tedarikçi maskeleme
     kuralı gereği bu tablo çıktı üreticilerine hiç verilmez.
  */
  CREATE TABLE IF NOT EXISTS tedarikci (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    ad      TEXT UNIQUE NOT NULL,
    ad_latin TEXT,
    notlar  TEXT,
    aktif   INTEGER NOT NULL DEFAULT 1,
    sira    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS tedarik (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id        INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    teklif_satiri_id INTEGER NOT NULL REFERENCES teklif_satiri(id) ON DELETE CASCADE,
    tedarikci_id     INTEGER NOT NULL REFERENCES tedarikci(id) ON DELETE CASCADE,
    adet             REAL NOT NULL DEFAULT 0,
    tarih            TEXT NOT NULL DEFAULT (date('now')),
    notlar           TEXT,
    kaydeden         TEXT,
    guncelleme       TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Aracı kopyası senkron kayıtları. Şirket teklifi değişince aracı kopyası
     kendiliğinden eşitlenir (kalem, adet, ürün, müşteri bilgisi); fiyatı
     etkileyen her değişiklik burada birikir ve aracı kullanıcısı teklifi
     açtığında "kontrol et" uyarısı olarak görünür. Şirket kullanıcısına
     hiçbir zaman gösterilmez. */
  CREATE TABLE IF NOT EXISTS araci_senkron (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    araci_teklif_id  INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    sirket_teklif_id INTEGER,
    tarih            TEXT NOT NULL DEFAULT (datetime('now')),
    kullanici        TEXT,
    ozet             TEXT,
    detay            TEXT,
    goruldu          INTEGER NOT NULL DEFAULT 0,
    goren            TEXT,
    gorulme_tarihi   TEXT
  );

  /* Silinen teklifler: yanlışlıkla açılıp silinen teklifin tam kopyası
     (teklif, satırlar, takip, hareketler, bağlı aracı kopyası). Listeden geri
     alınabilir; numarası yeni teklife verilmez. */
  CREATE TABLE IF NOT EXISTS silinen_teklif (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id     INTEGER NOT NULL,
    teklif_no     TEXT NOT NULL,
    katman        TEXT NOT NULL,
    durum         TEXT,
    musteri_unvan TEXT,
    tutar_usd     REAL,
    veri          TEXT NOT NULL,
    silen         TEXT,
    tarih         TEXT NOT NULL DEFAULT (datetime('now')),
    geri_alindi   TEXT
  );

  /* Teklif takibi: gönderilmiş teklif için müşteriyle yapılan her temas.
     Kayıt şirket teklifine (aracı kopyasında kaynağına) bağlanır; hatırlatma
     iki katmanda iki kez çıkmasın. asama: kaydın düştüğü hatırlatma günü
     (3, 7, 11), henüz gün gelmeden girilen not için 0. */
  CREATE TABLE IF NOT EXISTS teklif_takip (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id      INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    asama          INTEGER NOT NULL DEFAULT 0,
    kanal          TEXT,
    sonuc          TEXT,
    notlar         TEXT,
    sonraki_tarih  TEXT,
    kullanici      TEXT,
    tarih          TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_takip_teklif ON teklif_takip(teklif_id, id);

  /* Maliyet geçmişi: kalıcı maliyet her değiştiğinde eski ve yeni çıplak
     maliyet, tarih, kullanıcı ve değişikliğin yapıldığı teklif kaydedilir.
     Teklif ekranında ürünün yanındaki işaret bu tablodan beslenir. */
  CREATE TABLE IF NOT EXISTS urun_maliyet_gecmis (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    barkod      TEXT NOT NULL,
    ad          TEXT,
    eski_tl     REAL,
    yeni_tl     REAL NOT NULL,
    teklif_id   INTEGER,
    teklif_no   TEXT,
    kullanici   TEXT,
    aciklama    TEXT,
    tarih       TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_maliyet_gecmis_barkod ON urun_maliyet_gecmis(barkod, id);

  /* Satır fiyat geçmişi: teklif ya da sipariş kaydedilirken bir satırın
     birim satış fiyatı değiştiyse eskisi, yenisi, maliyet ve kur yazılır.
     Teklif ekranında fiyatın altındaki "önceki" notu buradan beslenir. */
  CREATE TABLE IF NOT EXISTS satir_fiyat_gecmis (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id    INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    satir_id     INTEGER NOT NULL,
    urun_adi     TEXT,
    eski_fiyat   REAL,
    yeni_fiyat   REAL,
    eski_maliyet REAL,
    yeni_maliyet REAL,
    eski_kur     REAL,
    yeni_kur     REAL,
    kullanici    TEXT,
    tarih        TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_satir_fiyat_gecmis ON satir_fiyat_gecmis(teklif_id, satir_id, id);

  /* Kalıcı maliyet: katalogdaki depocu fiyatı yerine kullanılacak TL tutarı.
     Katalog Excel'den yeniden aktarılınca ürün tablosu silinip yeniden
     yazılır; buradaki kayıtlar aktarımın sonunda yeniden uygulanır, elle
     girilen maliyet kaybolmaz. Barkodla eşleşir. Tutar KDV ve masraf
     hariçtir; KDV ve aracı/masraf oranı hesapta parametrelerden eklenir. */
  CREATE TABLE IF NOT EXISTS urun_sabit_maliyet (
    barkod            TEXT PRIMARY KEY,
    ad                TEXT,
    depocu_fiyati_tl  REAL NOT NULL,
    aciklama          TEXT,
    guncelleyen       TEXT,
    tarih             TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Sevkiyatla kapanış: sevkiyat oluşurken gelmeyen adetler siparişte
     kapatılır. Sipariş satırının adedi değişmez (tarihçe ve fiyat kilidi
     korunur); kapanan miktar burada tutulur. Sevkiyat silinince kayıt da
     gider ve kapanış kendiliğinden geri alınmış olur. */
  CREATE TABLE IF NOT EXISTS sevkiyat_kapanis (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    sevkiyat_id      INTEGER NOT NULL REFERENCES sevkiyat(id) ON DELETE CASCADE,
    teklif_id        INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    teklif_satiri_id INTEGER NOT NULL REFERENCES teklif_satiri(id) ON DELETE CASCADE,
    adet             REAL NOT NULL DEFAULT 0,
    kaydeden         TEXT,
    tarih            TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Kapanışla sipariş tutarı düşünce, fazla dağıtılmış tahsilat serbest
     bırakılır ve müşterinin avansı olur. Hangi tahsilattan ne kadar
     çözüldüğü burada durur; sevkiyat silinirse dağıtım geri yazılır. */
  CREATE TABLE IF NOT EXISTS kapanis_dagitim (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    sevkiyat_id  INTEGER NOT NULL REFERENCES sevkiyat(id) ON DELETE CASCADE,
    tahsilat_id  INTEGER NOT NULL REFERENCES tahsilat(id) ON DELETE CASCADE,
    teklif_id    INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    tutar        REAL NOT NULL DEFAULT 0,
    tarih        TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Personel ataması: sınırlı rol yalnız kendisine açılan siparişi görür. */
  CREATE TABLE IF NOT EXISTS tedarik_atama (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id    INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    kullanici_id INTEGER NOT NULL REFERENCES kullanici(id) ON DELETE CASCADE,
    atayan       TEXT,
    tarih        TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (teklif_id, kullanici_id)
  );

  CREATE TABLE IF NOT EXISTS koli_icerik (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    koli_id            INTEGER NOT NULL REFERENCES koli(id) ON DELETE CASCADE,
    sevkiyat_satiri_id INTEGER NOT NULL REFERENCES sevkiyat_satiri(id) ON DELETE CASCADE,
    adet               REAL NOT NULL DEFAULT 0,
    parti_no           TEXT,
    miad               TEXT
  );


  /* ── TAHSİLAT ─────────────────────────────────────────────────────────
     Bir tahsilat = bir para girişi. Ödemeler toplu gelir ve birden fazla
     proformayı kapatabilir; bu yüzden dağıtım ayrı tabloda tutulur.
     Katman (SIRKET / ARACI) tahsilatın hangi hesaba ait olduğunu belirler;
     iki hesap asla birbirine karışmaz.
  */
  CREATE TABLE IF NOT EXISTS tahsilat (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    katman         TEXT NOT NULL DEFAULT 'SIRKET' CHECK (katman IN ('SIRKET','ARACI')),
    musteri_id     INTEGER REFERENCES musteri(id) ON DELETE CASCADE,
    tarih          TEXT NOT NULL DEFAULT (date('now')),
    tutar          REAL NOT NULL DEFAULT 0,
    para_birimi    TEXT NOT NULL DEFAULT 'USD',
    banka_masrafi  REAL NOT NULL DEFAULT 0,
    kur            REAL,
    yontem         TEXT,
    referans       TEXT,
    aciklama       TEXT,
    kaydeden       TEXT,
    olusturma      TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Tahsilatın proformalara dağıtımı. Toplamı tahsilat tutarını aşamaz;
     aşmayan kısım "dağıtılmamış" (avans) olarak kalır. */
  CREATE TABLE IF NOT EXISTS tahsilat_dagitim (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    tahsilat_id INTEGER NOT NULL REFERENCES tahsilat(id) ON DELETE CASCADE,
    teklif_id   INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    tutar       REAL NOT NULL DEFAULT 0
  );

  /* ── AKTİVİTE / DENETİM İZİ ───────────────────────────────────────── */
  CREATE TABLE IF NOT EXISTS aktivite (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id  INTEGER REFERENCES musteri(id) ON DELETE CASCADE,
    teklif_id   INTEGER REFERENCES teklif(id) ON DELETE CASCADE,
    katman      TEXT,
    tip         TEXT NOT NULL,
    tarih       TEXT NOT NULL DEFAULT (datetime('now')),
    notlar      TEXT,
    kullanici   TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_aktivite_musteri ON aktivite(musteri_id);
  CREATE INDEX IF NOT EXISTS ix_aktivite_teklif  ON aktivite(teklif_id);

  /* ── YURT DIŞI TEDARİK ────────────────────────────────────────────────
     yd_urun: Türkiye kataloğunda olmayan ürün. Katalog aktarımı urun
     tablosunu silip yeniden yazdığı için ayrı tutulur. Satırda barkod
     yerine 'YD-<id>' yazılır; ürün geçmişi bu anahtarla eşleşir.
     yd_fiyat: tedarikçinin verdiği her fiyat ayrı ve tarihli kayıttır,
     üzerine yazılmaz. urun_anahtar katalog barkodu ya da 'YD-<id>'. */
  CREATE TABLE IF NOT EXISTS yd_urun (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    ad            TEXT NOT NULL,
    ad_arama      TEXT NOT NULL,
    firma         TEXT,
    etken_madde   TEXT,
    mensei        TEXT,
    notlar        TEXT,
    aktif         INTEGER NOT NULL DEFAULT 1,
    olusturan     TEXT,
    tarih         TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS yd_fiyat (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    urun_anahtar  TEXT NOT NULL,
    urun_adi      TEXT,
    tedarikci_id  INTEGER NOT NULL REFERENCES tedarikci(id),
    fiyat         REAL NOT NULL,
    para_birimi   TEXT NOT NULL DEFAULT 'USD',
    tarih         TEXT NOT NULL,
    notlar        TEXT,
    teklif_id     INTEGER,
    teklif_no     TEXT,
    kaydeden      TEXT,
    olusturma     TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS ix_yd_fiyat_urun ON yd_fiyat(urun_anahtar, tarih);

  /* ── SERBEST PROFORMA ─────────────────────────────────────────────────
     Katalogdan ve sipariş akışından bağımsız, elle yazılan proforma. Ayrı
     kullanıcı (rol PROFORMA) hazırlar. Ciroya, borca, tahsilata yazılmaz;
     teklif numara serisini tüketmez, kendi serisi vardır (BOS-SP-2026-0001).
     Başlık alanları ve satırlar icerik JSON'unda durur. */
  CREATE TABLE IF NOT EXISTS serbest_proforma (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    proforma_no  TEXT UNIQUE NOT NULL,
    sirket_id    INTEGER NOT NULL REFERENCES sirket(id),
    tarih        TEXT NOT NULL DEFAULT (date('now')),
    icerik       TEXT NOT NULL,
    olusturan    TEXT,
    olusturma    TEXT NOT NULL DEFAULT (datetime('now')),
    guncelleme   TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Proforma arşivi: sipariş revize edilmeden önce o revizyonun tam hali
     (teklifYukle çıktısı) saklanır; eski proforma aynı şablonla yeniden
     basılabilir. Bir revizyon bir kez yazılır. */
  CREATE TABLE IF NOT EXISTS proforma_revizyon (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id    INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    katman       TEXT NOT NULL,
    revizyon_no  INTEGER NOT NULL,
    veri         TEXT NOT NULL,
    kaydeden     TEXT,
    tarih        TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (teklif_id, revizyon_no)
  );

  /* Müşterinin kabul ettiği ek adet: satır bazında eski/yeni adet, onaylayan
     ve tarih. Aynı onay tekrar gelirse bu kayıt sayesinde adet iki kez artmaz. */
  CREATE TABLE IF NOT EXISTS adet_onay (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id        INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    teklif_satiri_id INTEGER NOT NULL,
    urun_adi         TEXT,
    eski_adet        REAL NOT NULL,
    yeni_adet        REAL NOT NULL,
    revizyon_no      INTEGER,
    onaylayan        TEXT,
    notlar           TEXT,
    tarih            TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Ek adet talebi: personel ya da ajan açar, şirket kullanıcısı (yönetici)
     onaylar ya da reddeder. Onayda adet_onay akışı çalışır. Bir talep bir
     kez karara bağlanır; karar verilmiş talep bir daha bekliyor görünmez. */
  CREATE TABLE IF NOT EXISTS ek_adet_talep (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    teklif_id        INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    teklif_satiri_id INTEGER NOT NULL,
    urun_adi         TEXT,
    mevcut_adet      REAL NOT NULL,
    ek_adet          REAL NOT NULL,
    talep_eden       TEXT,
    notlar           TEXT,
    durum            TEXT NOT NULL DEFAULT 'Bekliyor' CHECK (durum IN ('Bekliyor','Onaylandı','Reddedildi')),
    karar_veren      TEXT,
    karar_notu       TEXT,
    karar_tarihi     TEXT,
    adet_onay_id     INTEGER,
    tarih            TEXT NOT NULL DEFAULT (datetime('now'))
  );

  /* Telefon/tarayıcı bildirim aboneliği (Web Push). Uç nokta tarayıcının
     bildirim servisidir; anahtarlar o cihaza özeldir, sır değildir. */
  CREATE TABLE IF NOT EXISTS push_abone (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    kullanici_id  INTEGER NOT NULL REFERENCES kullanici(id) ON DELETE CASCADE,
    endpoint      TEXT UNIQUE NOT NULL,
    p256dh        TEXT NOT NULL,
    auth          TEXT NOT NULL,
    cihaz         TEXT,
    tarih         TEXT NOT NULL DEFAULT (datetime('now')),
    son_basari    TEXT,
    son_hata      TEXT
  );

  /* Kesinleşmiş Commercial Invoice (ürün kararı, 26.11.2026): cari borç
     proformadan değil kesinleşmiş CI'dan doğar. Kesinleştirmede belge no,
     tarih, tutar ve sipariş payları dondurulur; CI verisi (veri) aynen
     saklanır, yeniden basımda aynı belge çıkar. Her gönderi ve katman için
     tek geçerli fatura; değişiklik için iptal edilip yeniden kesilir. */
  CREATE TABLE IF NOT EXISTS fatura (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    katman           TEXT NOT NULL CHECK (katman IN ('SIRKET','ARACI')),
    sevkiyat_id      INTEGER NOT NULL REFERENCES sevkiyat(id),
    musteri_id       INTEGER REFERENCES musteri(id),
    sirket_id        INTEGER,
    belge_no         TEXT NOT NULL,
    tarih            TEXT NOT NULL,
    vade_gun         INTEGER NOT NULL DEFAULT 0,
    para_birimi      TEXT NOT NULL DEFAULT 'USD',
    mal_tutar        REAL NOT NULL DEFAULT 0,
    navlun           REAL NOT NULL DEFAULT 0,
    toplam           REAL NOT NULL DEFAULT 0,
    durum            TEXT NOT NULL DEFAULT 'Kesin' CHECK (durum IN ('Kesin','İptal')),
    veri             TEXT,
    kesinlestiren    TEXT,
    kesinlesme       TEXT NOT NULL DEFAULT (datetime('now')),
    iptal_eden       TEXT,
    iptal_nedeni     TEXT,
    iptal_tarihi     TEXT
  );
  CREATE INDEX IF NOT EXISTS ix_fatura_musteri ON fatura(katman, musteri_id);
  CREATE INDEX IF NOT EXISTS ix_fatura_sevkiyat ON fatura(sevkiyat_id);

  /* Faturanın sipariş payları: birleşik CI tek satırdır, bağlı siparişler ve
     tutar payları buradan açılır. Tahsilatın siparişe dağıtımı bu paylar
     üzerinden faturaya mahsup edilir. */
  CREATE TABLE IF NOT EXISTS fatura_pay (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    fatura_id   INTEGER NOT NULL REFERENCES fatura(id) ON DELETE CASCADE,
    teklif_id   INTEGER NOT NULL REFERENCES teklif(id),
    mal_tutar   REAL NOT NULL DEFAULT 0,
    navlun      REAL NOT NULL DEFAULT 0,
    toplam      REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS ix_fatura_pay_fatura ON fatura_pay(fatura_id);
  CREATE INDEX IF NOT EXISTS ix_fatura_pay_teklif ON fatura_pay(teklif_id);

  /* Ortak navlunun siparişlere payı. Gönderi iki siparişi taşıyorsa gerçek
     ve müşteriye yansıtılan navlun burada ayrı ayrı bölünür; paylar toplamı
     gönderinin navlununa kuruşu kuruşuna eşittir. */
  CREATE TABLE IF NOT EXISTS sevkiyat_navlun (
    sevkiyat_id     INTEGER NOT NULL REFERENCES sevkiyat(id) ON DELETE CASCADE,
    teklif_id       INTEGER NOT NULL REFERENCES teklif(id) ON DELETE CASCADE,
    gercek_pay      REAL NOT NULL DEFAULT 0,
    yansitilan_pay  REAL NOT NULL DEFAULT 0,
    yontem          TEXT,
    kaydeden        TEXT,
    tarih           TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (sevkiyat_id, teklif_id)
  );
  `);

  gocUygula(d);
  // Eski tahsilat kayıtlarını yeni yapıya taşı
  if (d.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='tahsilat_eski_v1'`).get()) {
    const eskiler = d.prepare('SELECT * FROM tahsilat_eski_v1').all();
    const ekleT = d.prepare(`
      INSERT INTO tahsilat (katman,musteri_id,tarih,tutar,para_birimi,banka_masrafi,kur,yontem,aciklama)
      SELECT t.katman, t.musteri_id, ?, ?, ?, ?, ?, ?, ? FROM teklif t WHERE t.id = ?`);
    const ekleD = d.prepare('INSERT INTO tahsilat_dagitim (tahsilat_id,teklif_id,tutar) VALUES (?,?,?)');
    d.exec('BEGIN');
    try {
      for (const e of eskiler) {
        const r = ekleT.run(e.tarih, e.tutar, e.para_birimi ?? 'USD', e.banka_masrafi ?? 0,
                            e.kur ?? null, e.yontem ?? null, e.aciklama ?? null, e.teklif_id);
        if (r.changes) ekleD.run(Number(r.lastInsertRowid), e.teklif_id, e.tutar);
      }
      d.exec('DROP TABLE tahsilat_eski_v1');
      d.exec('COMMIT');
      console.log(`  + ${eskiler.length} tahsilat kaydı yeni yapıya taşındı`);
    } catch (e) { d.exec('ROLLBACK'); console.error('  ! tahsilat taşınamadı:', e.message); }
  }

  // Göçten sonra kurulur: sütunlar yeni eklenmiş olabilir
  d.exec(`
    CREATE INDEX IF NOT EXISTS ix_urun_latin           ON urun(ad_latin);
    CREATE INDEX IF NOT EXISTS ix_sevkiyat_katman      ON sevkiyat(katman);
    CREATE INDEX IF NOT EXISTS ix_sevkiyat_satiri_sevk ON sevkiyat_satiri(sevkiyat_id);
    CREATE INDEX IF NOT EXISTS ix_koli_sevkiyat        ON koli(sevkiyat_id);
    CREATE INDEX IF NOT EXISTS ix_koli_icerik_koli     ON koli_icerik(koli_id);
    CREATE INDEX IF NOT EXISTS ix_koli_icerik_satir    ON koli_icerik(sevkiyat_satiri_id);
    CREATE INDEX IF NOT EXISTS ix_tedarik_teklif       ON tedarik(teklif_id);
    CREATE INDEX IF NOT EXISTS ix_tedarik_satir        ON tedarik(teklif_satiri_id);
    CREATE INDEX IF NOT EXISTS ix_tedarik_tedarikci    ON tedarik(tedarikci_id);
    CREATE INDEX IF NOT EXISTS ix_atama_teklif         ON tedarik_atama(teklif_id);
    CREATE INDEX IF NOT EXISTS ix_atama_kullanici      ON tedarik_atama(kullanici_id);
    CREATE INDEX IF NOT EXISTS ix_sevk_satiri_teklif   ON sevkiyat_satiri(teklif_id);
    CREATE INDEX IF NOT EXISTS ix_tahsilat_musteri      ON tahsilat(musteri_id);
    CREATE INDEX IF NOT EXISTS ix_tahsilat_katman       ON tahsilat(katman);
    CREATE INDEX IF NOT EXISTS ix_dagitim_tahsilat      ON tahsilat_dagitim(tahsilat_id);
    CREATE INDEX IF NOT EXISTS ix_dagitim_teklif        ON tahsilat_dagitim(teklif_id);
  `);

  const mevcut = d.prepare(`SELECT deger FROM sema WHERE anahtar='versiyon'`).get();
  if (!mevcut) {
    d.prepare(`INSERT INTO sema (anahtar,deger) VALUES ('versiyon',?)`).run(String(SEMA_VERSIYON));
  }
}

/**
 * Şema yapısı değişen tabloları, CREATE TABLE IF NOT EXISTS çalışmadan ÖNCE ele alır.
 * Sevkiyat, tek teklifli yapıdan çok teklifli yapıya geçti: bir gönderi artık
 * birden fazla siparişin kalemlerini taşıyabiliyor.
 */
function eskiSemayiTemizle(d) {
  const tabloVar = (ad) =>
    !!d.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(ad);

  // Tahsilat: tek teklifli yapıdan çok proformaya dağıtılabilir yapıya geçti
  if (tabloVar('tahsilat')) {
    const sut = d.prepare('PRAGMA table_info(tahsilat)').all().map((c) => c.name);
    if (sut.includes('teklif_id') && !sut.includes('katman')) {
      const kayit = d.prepare('SELECT COUNT(*) c FROM tahsilat').get().c;
      if (kayit === 0) {
        d.exec('DROP TABLE tahsilat');
      } else {
        d.exec('ALTER TABLE tahsilat RENAME TO tahsilat_eski_v1');
      }
    }
  }

  if (!tabloVar('sevkiyat')) return;

  const sutunlar = d.prepare('PRAGMA table_info(sevkiyat)').all().map((c) => c.name);
  if (sutunlar.includes('sevkiyat_no')) return;          // zaten yeni yapı

  const kayit = d.prepare('SELECT COUNT(*) c FROM sevkiyat').get().c;
  if (kayit === 0) {
    d.exec('DROP TABLE sevkiyat');                        // veri yok, temiz kur
  } else {
    d.exec('ALTER TABLE sevkiyat RENAME TO sevkiyat_eski_v1');   // veriyi sakla
  }
}

/** Var olan veritabanlarına eksik sütunları ekler. Veri kaybı yaratmaz. */
function gocUygula(d) {
  const sutunVar = (tablo, sutun) =>
    d.prepare(`PRAGMA table_info(${tablo})`).all().some((c) => c.name === sutun);

  const eklemeler = [
    ['teklif_satiri', 'ozel_marj', 'INTEGER NOT NULL DEFAULT 0'],
    ['urun', 'ad_latin', 'TEXT'],
    ['urun', 'uretim_yeri', 'TEXT'],
    // Katalog İTHAL derken ürün Türkiye'de üretiliyorsa elle İMAL yazılır (ör. TRAJENTA)
    ['urun_duzeltme', 'imal_ithal', 'TEXT'],
    ['teklif_satiri', 'elle_maliyet_usd', 'REAL'],
    ['sevkiyat', 'navlun_musteriye', 'REAL DEFAULT 0'],
    ['sirket', 'vergi_dairesi', 'TEXT'],
    ['sirket', 'ticaret_sicil', 'TEXT'],
    ['sirket', 'mersis_no', 'TEXT'],
    ['teklif', 'revizyon_no', 'INTEGER NOT NULL DEFAULT 0'],
    ['teklif', 'siparis_tarihi', 'TEXT'],
    ['teklif', 'icerik_ozeti', 'TEXT'],
    ['teklif', 'tedarike_aktarim', 'TEXT'],
    ['teklif', 'tedarike_aktaran', 'TEXT'],
    // Sevkiyatta eksik kalan kalemlerden açılan teklif, kaynağını bilir
    ['teklif', 'eksik_kaynak_teklif_id', 'INTEGER'],
    ['teklif', 'eksik_kaynak_sevkiyat_id', 'INTEGER'],
    // Aracı kopyasındaki satırın karşılığı olan şirket satırı
    ['teklif_satiri', 'kaynak_satir_id', 'INTEGER'],
    // Müşteri aracı üzerinden çalışılıyorsa yeni şirket teklifinin aracı kopyası kendiliğinden açılır
    ['musteri', 'araci_otomatik', 'INTEGER NOT NULL DEFAULT 0'],
    // Teklif takibi: gönderildiği gün ve kanal; hatırlatma günleri buradan sayılır
    ['teklif', 'gonderim_tarihi', 'TEXT'],
    ['teklif', 'gonderim_kanali', 'TEXT'],
    // Açık bakiyeyle Kapandı / Tahsil Edildi yapılırsa gerekçesi
    ['teklif', 'kapanis_notu', 'TEXT'],
    /* Para birimi: teklif USD ya da EUR. kur_snapshot o para biriminin TL
       kurudur; hesap çekirdeği para biriminden bağımsızdır. usd_paritesi
       1 birimin USD karşılığıdır, toplam ekranları USD'ye çevirmek için. */
    ['teklif', 'para_birimi', "TEXT NOT NULL DEFAULT 'USD'"],
    ['teklif', 'usd_paritesi', 'REAL NOT NULL DEFAULT 1'],
    ['tahsilat', 'usd_paritesi', 'REAL NOT NULL DEFAULT 1'],
    ['sevkiyat', 'para_birimi', "TEXT NOT NULL DEFAULT 'USD'"],
    /* Pazar: 'IHRACAT' ya da 'IC'. İki pazar ayrı listelerdir ve asla
       toplanmaz. Eski kayıtların hepsi ihracattır. İç pazarda para birimi
       TRY'dir, KDV satış fiyatının üstüne biner. */
    ['teklif', 'pazar', "TEXT NOT NULL DEFAULT 'IHRACAT'"],
    /* Kişi bazında yetki farkları: {"rapor_gor":1,"tahsilat_gor":0}.
       Boşsa kullanıcı rolünün paketini kullanır. */
    ['kullanici', 'yetki_json', 'TEXT'],
    /* İç pazar belgesi TL hesabı basar; döviz hesabı yazılırsa müşteri
       yanlış hesaba havale eder. */
    ['sirket', 'iban_try', 'TEXT'],
    ['sirket', 'try_hesap_no', 'TEXT'],
    ['sevkiyat', 'pazar', "TEXT NOT NULL DEFAULT 'IHRACAT'"],
    ['tahsilat', 'pazar', "TEXT NOT NULL DEFAULT 'IHRACAT'"],
    // EUR hesabı: boş alanlar USD hesabındakini kullanır, IBAN hariç
    ['sirket', 'iban_eur', 'TEXT'],
    ['sirket', 'eur_banka_adi', 'TEXT'],
    ['sirket', 'eur_banka_sube', 'TEXT'],
    ['sirket', 'eur_hesap_no', 'TEXT'],
    ['sirket', 'eur_swift', 'TEXT'],
    /* Yurt dışı tedarik: satır maliyeti yurt dışı fiyat kaydından gelir
       (elle_maliyet_usd'ye çevrilmiş olarak yazılır); kaynak 'YD' olur. */
    ['teklif_satiri', 'kaynak', 'TEXT'],
    ['teklif_satiri', 'yd_fiyat_id', 'INTEGER'],
    ['teklif_satiri', 'mf', 'TEXT'],
    ['tedarikci', 'yurt_disi', 'INTEGER NOT NULL DEFAULT 0'],
    ['tedarikci', 'ulke', 'TEXT'],
    // Yurt dışı fiyat kaydı düzeltildiyse kim ve ne zaman
    ['yd_fiyat', 'duzelten', 'TEXT'],
    ['yd_fiyat', 'duzeltme', 'TEXT'],
    // Elle açılan ürünün türü: ILAC ya da MEDIKAL (medikal malzeme); menşeden bağımsız
    ['yd_urun', 'kategori', "TEXT NOT NULL DEFAULT 'ILAC'"],
    // Bildirim maili: atanan personele ve şirket kullanıcısına (lib/bildirim.mjs)
    ['kullanici', 'eposta', 'TEXT'],
    /* Teklif notu ikiye ayrıldı (12.12.2026): musteri_notlari proforma PDF'ine
       basılır, dahili_notlar hiçbir müşteri çıktısına girmez. Eski "notlar"
       sütunu silinmez, otomatik müşteri notu sayılmaz; kullanıcı gözden
       geçirip taşır. eski_not_inceleme boşsa eski not bekliyor demektir. */
    ['teklif', 'musteri_notlari', 'TEXT'],
    ['teklif', 'dahili_notlar', 'TEXT'],
    ['teklif', 'eski_not_inceleme', 'TEXT'],
    /* Navlunun yanında müşteriye ayrı kalem olarak yansıyan soğuk zincir
       giderleri (15.12.2026): data logger ve cold chain box. Navlun
       gibi proformada, gönderide, CI'da ve caride ayrı satırdır. */
    ['teklif', 'data_logger_yansitilan', 'REAL NOT NULL DEFAULT 0'],
    ['teklif', 'data_logger_gercek', 'REAL NOT NULL DEFAULT 0'],
    ['teklif', 'soguk_kutu_yansitilan', 'REAL NOT NULL DEFAULT 0'],
    ['teklif', 'soguk_kutu_gercek', 'REAL NOT NULL DEFAULT 0'],
    ['sevkiyat', 'data_logger_musteriye', 'REAL DEFAULT 0'],
    ['sevkiyat', 'data_logger_gercek', 'REAL DEFAULT 0'],
    ['sevkiyat', 'soguk_kutu_musteriye', 'REAL DEFAULT 0'],
    ['sevkiyat', 'soguk_kutu_gercek', 'REAL DEFAULT 0'],
    ['fatura', 'data_logger', 'REAL NOT NULL DEFAULT 0'],
    ['fatura', 'soguk_kutu', 'REAL NOT NULL DEFAULT 0'],
    ['fatura_pay', 'data_logger', 'REAL NOT NULL DEFAULT 0'],
    ['fatura_pay', 'soguk_kutu', 'REAL NOT NULL DEFAULT 0'],
  ];
  for (const [tablo, sutun, tanim] of eklemeler) {
    if (!sutunVar(tablo, sutun)) {
      d.exec(`ALTER TABLE ${tablo} ADD COLUMN ${sutun} ${tanim}`);
    }
  }

  musteriNotlariniEsitle(d);

  /* Kuruş yuvarlama: birim fiyat kuruşa yuvarlanır, belge satırı birim ×
     adet olur. Yeni teklifler açık başlar. Sütun ilk eklendiğinde yalnız
     taslaklar açılır; gönderilmiş ve sipariş olmuş belgelerin rakamı
     değişmez (ürün kararı, 12.10.2026). */
  if (!sutunVar('teklif', 'kurus_yuvarla')) {
    d.exec('ALTER TABLE teklif ADD COLUMN kurus_yuvarla INTEGER NOT NULL DEFAULT 1');
    d.exec(`UPDATE teklif SET kurus_yuvarla = 0 WHERE durum <> 'Taslak'`);
  }

  /* Gönderim tarihi geriye dönük: son "Gönderildi" kaydından alınır. */
  d.exec(`UPDATE teklif SET gonderim_tarihi = (
      SELECT date(MAX(a.tarih), 'localtime') FROM aktivite a
       WHERE a.teklif_id = teklif.id AND a.tip = 'Durum: Gönderildi')
    WHERE gonderim_tarihi IS NULL
      AND EXISTS (SELECT 1 FROM aktivite a WHERE a.teklif_id = teklif.id AND a.tip = 'Durum: Gönderildi')`);

  // Müşteri ünvanları büyük harf ve İngilizce karaktere çevrilir (13.12.2026)
  musteriAdlariniDuzelt(d);

  /* Aracı satırlarının şirket satırına bağı geriye dönük kurulur. Bugüne
     kadar eşleşme sıra numarasıyla yapılıyordu; kalem sayıları tutuyorsa
     sırayla, tutmuyorsa ürünle bağlanır. Bağ bir kez kurulur. */
  const bagsiz = d.prepare(`
    SELECT DISTINCT t.id, t.kaynak_teklif_id FROM teklif t
      JOIN teklif_satiri ts ON ts.teklif_id = t.id
     WHERE t.katman = 'ARACI' AND t.kaynak_teklif_id IS NOT NULL AND ts.kaynak_satir_id IS NULL`).all();
  if (bagsiz.length) {
    const sirali = d.prepare('SELECT id, sira, urun_id, urun_adi FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
    const bagla = d.prepare('UPDATE teklif_satiri SET kaynak_satir_id=? WHERE id=?');
    d.exec('BEGIN');
    for (const a of bagsiz) {
      const ks = sirali.all(a.kaynak_teklif_id), asat = sirali.all(a.id);
      if (ks.length === asat.length) {
        asat.forEach((x, i) => bagla.run(ks[i].id, x.id));
      } else {
        const kullanildi = new Set();
        for (const x of asat) {
          const e = ks.find((k) => !kullanildi.has(k.id)
            && ((x.urun_id && k.urun_id === x.urun_id) || k.urun_adi === x.urun_adi));
          if (e) { kullanildi.add(e.id); bagla.run(e.id, x.id); }
        }
      }
    }
    d.exec('COMMIT');
  }

  /* Sipariş tarihi geçmişe dönük doldurulur. Onaylanmış her teklif bir
     sipariştir; bu alan boş kalırsa teklif ekranından düşmez ve iki ekranda
     birden görünür. */
  const sipariszTarih = d.prepare(`
    SELECT COUNT(*) c FROM teklif
     WHERE siparis_tarihi IS NULL
       AND durum IN ('Onaylandı','Kısmi Sevk','Sevk Edildi','Tahsil Edildi','Kapandı')`).get().c;
  if (sipariszTarih > 0) {
    const n = d.prepare(`
      UPDATE teklif SET siparis_tarihi = COALESCE(tarih, date('now'))
       WHERE siparis_tarihi IS NULL
         AND durum IN ('Onaylandı','Kısmi Sevk','Sevk Edildi','Tahsil Edildi','Kapandı')`).run();
    console.log(`  + sipariş tarihi dolduruldu: ${n.changes} teklif`);
  }

  /* Tedarik kaydı girilmiş siparişler zaten tedarike geçmiştir; devir
     teslim damgası geriye dönük atılır, yoksa çalışan işler panelden düşer. */
  try {
    const n = d.prepare(`
      UPDATE teklif SET tedarike_aktarim = COALESCE(siparis_tarihi, tarih, date('now')),
                        tedarike_aktaran = COALESCE(tedarike_aktaran, 'geçmiş kayıt')
       WHERE tedarike_aktarim IS NULL
         AND EXISTS (SELECT 1 FROM tedarik td WHERE td.teklif_id = teklif.id)`).run();
    if (n.changes) console.log(`  + tedarike aktarım damgası: ${n.changes} sipariş`);
  } catch { /* tedarik tablosu henüz yoksa atla */ }

  /* İçerik mührü boş olan siparişlerde ilk kaydetme revizyon sayılmaz;
     o kaydetmede mühür atılır. Burada bir şey yapmaya gerek yok. */

  /* Rol kısıtı: TEDARIK rolü sonradan eklendi. CREATE TABLE IF NOT EXISTS
     var olan tabloyu değiştirmez, kısıtı taşımak için tablo yeniden kurulur.
     Veri aynen taşınır, oturumlar etkilenmez. */
  const kSql = d.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='kullanici'`).get();
  if (kSql && !String(kSql.sql).includes('OFIS')) {
    d.exec('PRAGMA foreign_keys = OFF');
    d.exec(`
      CREATE TABLE kullanici_yeni (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        kod       TEXT UNIQUE NOT NULL,
        ad        TEXT NOT NULL,
        rol       TEXT NOT NULL CHECK (rol IN ('SIRKET','ARACI','TEDARIK','OFIS')),
        pin_hash  TEXT,
        aktif     INTEGER NOT NULL DEFAULT 1,
        eposta    TEXT
      );
      INSERT INTO kullanici_yeni (id,kod,ad,rol,pin_hash,aktif,eposta)
        SELECT id,kod,ad,rol,pin_hash,aktif,eposta FROM kullanici;
      DROP TABLE kullanici;
      ALTER TABLE kullanici_yeni RENAME TO kullanici;
    `);
    d.exec('PRAGMA foreign_keys = ON');
    console.log('  + kullanici rolleri genisletildi: OFIS eklendi');
  }

  /* Menşe = ÜRETİM YERİ. Katalogdaki "kaynak ülke" TİTCK'nın referans fiyat
     aldığı ülkedir, üretim yeri değildir: KEPPRA'nın kaynak ülkesi Yunanistan
     görünür ama ürün İMAL'dir, yani Türkiye'de üretilir. Proformada üretim
     yerini yazmak gerekir. */
  const yeriEksik = d.prepare(
    `SELECT COUNT(*) c FROM urun WHERE uretim_yeri IS NULL OR uretim_yeri = ''`).get().c;
  if (yeriEksik > 0) {
    const n = d.prepare(`
      UPDATE urun SET uretim_yeri =
        CASE WHEN UPPER(COALESCE(imal_ithal,'')) LIKE '%MAL%'
                  AND UPPER(COALESCE(imal_ithal,'')) NOT LIKE '%THAL%'
             THEN 'TÜRKİYE' ELSE mensei END
       WHERE uretim_yeri IS NULL OR uretim_yeri = ''`).run();
    console.log(`  + üretim yeri belirlendi: ${n.changes} ürün`);
  }

  // Sütunu eklemek yetmez, doldurmak da gerekir: ad_latin boş kalırsa
  // toplu eşleştirme hiçbir aday bulamaz ve her satır "bulunamadı" çıkar.
  const eksik = d.prepare(`SELECT COUNT(*) c FROM urun WHERE ad_latin IS NULL OR ad_latin = ''`).get().c;
  if (eksik > 0) {
    const rows = d.prepare(
      `SELECT id,ad,firma,etken_madde,barkod FROM urun WHERE ad_latin IS NULL OR ad_latin = ''`).all();
    const upd = d.prepare('UPDATE urun SET ad_latin=? WHERE id=?');
    d.exec('BEGIN');
    try {
      for (const r of rows) {
        upd.run(normalize([r.ad, r.firma, r.etken_madde, r.barkod].filter(Boolean).join(' ')), r.id);
      }
      d.exec('COMMIT');
      console.log(`  + arama dizini tamamlandı: ${rows.length} ürün`);
    } catch (e) {
      d.exec('ROLLBACK');
      console.error('  ! arama dizini doldurulamadı:', e.message);
    }
  }
}

/* ── Parametre yardımcıları ──────────────────────────────────────────── */
/* Müşteri notu şirket teklifi ile bağlı aracı kopyasında ortaktır
   (13.12.2026). Bugüne kadar ayrışmış çiftlerde şirketin notu esas alınır:
   aracı tarafındaki not alanı ekranda kilitliydi, yani şirketin eski
   kopyasıydı. Yine de hiçbir metin kaybolmasın diye aracının farklı notu
   aracının dahili notunun sonuna eklenir. Eşitlenmiş çiftte iş yapmaz;
   her açılışta çalışması zararsızdır. */
export function musteriNotlariniEsitle(d) {
  const ayrisan = d.prepare(`
    SELECT a.id, a.musteri_notlari am, a.dahili_notlar ad, k.musteri_notlari km
      FROM teklif a JOIN teklif k ON k.id = a.kaynak_teklif_id
     WHERE a.katman = 'ARACI' AND k.katman = 'SIRKET'
       AND IFNULL(a.musteri_notlari, '') <> IFNULL(k.musteri_notlari, '')`).all();
  if (ayrisan.length) {
    const yaz = d.prepare('UPDATE teklif SET musteri_notlari=?, dahili_notlar=? WHERE id=?');
    d.exec('BEGIN');
    try {
      for (const r of ayrisan) {
        const eski = String(r.am ?? '').trim();
        const dahili = eski
          ? [String(r.ad ?? '').trim(), `[Şirket teklifiyle eşitlenmeden önceki müşteri notu]\n${eski}`]
            .filter(Boolean).join('\n\n')
          : r.ad;
        yaz.run(r.km ?? null, dahili ?? null, r.id);
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
  }
  return ayrisan.length;
}

export function parametreOku() {
  const rows = db().prepare(
    `SELECT anahtar, deger FROM parametre
      WHERE gecerli_baslangic <= date('now')
        AND (gecerli_bitis IS NULL OR gecerli_bitis >= date('now'))
      ORDER BY gecerli_baslangic ASC`,
  ).all();
  const p = {};
  for (const r of rows) {
    const n = Number(r.deger);
    p[r.anahtar] = Number.isFinite(n) && r.deger.trim() !== '' ? n : r.deger;
  }
  return p;
}

export function parametreYaz(anahtar, deger, aciklama = null) {
  const bugun = new Date().toISOString().slice(0, 10);
  const d = db();
  d.prepare(
    `UPDATE parametre SET gecerli_bitis = date('now','-1 day')
      WHERE anahtar=? AND gecerli_bitis IS NULL AND gecerli_baslangic < ?`,
  ).run(anahtar, bugun);
  d.prepare(
    `INSERT INTO parametre (anahtar,deger,gecerli_baslangic,gecerli_bitis,aciklama)
     VALUES (?,?,?,NULL,?)
     ON CONFLICT(anahtar,gecerli_baslangic) DO UPDATE SET deger=excluded.deger, gecerli_bitis=NULL`,
  ).run(anahtar, String(deger), bugun, aciklama);
}

export function aktiviteYaz(o) {
  db().prepare(
    `INSERT INTO aktivite (musteri_id,teklif_id,katman,tip,notlar,kullanici)
     VALUES (?,?,?,?,?,?)`,
  ).run(o.musteri_id ?? null, o.teklif_id ?? null, o.katman ?? null, o.tip, o.notlar ?? null, o.kullanici ?? null);
}

/* ── MÜŞTERİ ÜNVANI GEÇİŞİ (13.12.2026) ───────────────────────────────
   ürün kararı: müşteri adları tamamen büyük harf ve İngilizce karakter.
   Yeni kayıt ve düzenleme API'de çevrilir; bu geçiş mevcut kayıtları bir
   kez düzeltir. Kayıpsızdır: her değişen ünvanın eski hâli
   musteri_unvan_eski tablosuna yazılır, geri almak için oradan okunur:
     UPDATE musteri SET unvan = (SELECT e.eski_unvan FROM musteri_unvan_eski e
       WHERE e.musteri_id = musteri.id ORDER BY e.id LIMIT 1)
      WHERE id IN (SELECT musteri_id FROM musteri_unvan_eski);
   Çevrildikten sonra aynı ada düşen müşteriler BİRLEŞTİRİLMEZ; yalnız
   raporlanır (sema: musteri_unvan_cakisma, açılış günlüğü). Zaten çevrilmiş
   kayıtta iş yapmaz; her açılışta çalışması zararsızdır. Teklif ve
   proformadaki bill_unvan / ship_unvan kopyalarına dokunulmaz: basılmış
   belgeler değişmez. */
export function musteriAdlariniDuzelt(d) {
  d.exec(`CREATE TABLE IF NOT EXISTS musteri_unvan_eski (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    musteri_id  INTEGER NOT NULL,
    eski_unvan  TEXT NOT NULL,
    yeni_unvan  TEXT NOT NULL,
    tarih       TEXT NOT NULL DEFAULT (datetime('now'))
  )`);
  const degisecek = d.prepare('SELECT id, unvan FROM musteri').all()
    .map((m) => ({ ...m, yeni: musteriAdi(m.unvan) }))
    .filter((m) => m.yeni && m.yeni !== m.unvan);
  if (degisecek.length) {
    const yedek = d.prepare('INSERT INTO musteri_unvan_eski (musteri_id, eski_unvan, yeni_unvan) VALUES (?,?,?)');
    const yaz = d.prepare('UPDATE musteri SET unvan=? WHERE id=?');
    d.exec('BEGIN');
    try {
      for (const m of degisecek) { yedek.run(m.id, m.unvan, m.yeni); yaz.run(m.yeni, m.id); }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    console.log(`  + müşteri ünvanı büyük harf/İngilizce karaktere çevrildi: ${degisecek.length} kayıt`);
  }
  const cakisma = musteriAdCakismalari(d);
  const onceki = d.prepare(`SELECT deger FROM sema WHERE anahtar='musteri_unvan_cakisma'`).get();
  const metin = JSON.stringify(cakisma);
  if (!onceki || onceki.deger !== metin) {
    d.prepare(`INSERT INTO sema (anahtar,deger) VALUES ('musteri_unvan_cakisma',?)
      ON CONFLICT(anahtar) DO UPDATE SET deger=excluded.deger`).run(metin);
  }
  for (const c of cakisma) {
    console.log(`  ! aynı ünvanlı müşteriler (birleştirilmedi): ${c.unvan} → id ${c.musteriler.map((m) => m.id).join(', ')}`);
  }
  return { degisen: degisecek.length, cakisma };
}

/** Aynı ünvanı taşıyan müşteri grupları (aktif ve pasif), her biri id ve aktiflik bilgisiyle. */
export function musteriAdCakismalari(d) {
  const gruplar = new Map();
  for (const m of d.prepare('SELECT id, unvan, aktif FROM musteri ORDER BY id').all()) {
    const k = musteriAdi(m.unvan);
    if (!gruplar.has(k)) gruplar.set(k, []);
    gruplar.get(k).push({ id: m.id, aktif: m.aktif });
  }
  return [...gruplar].filter(([, l]) => l.length > 1).map(([unvan, musteriler]) => ({ unvan, musteriler }));
}
