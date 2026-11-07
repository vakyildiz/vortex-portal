/**
 * Vortex — REST API
 * Rol ayrımı burada zorlanır: SIRKET rolü ARACI katmanını ASLA göremez.
 */
import { readFileSync, writeFileSync, existsSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { hostname, networkInterfaces } from 'node:os';
import { execSync } from 'node:child_process';
import { db, sha, pinHashle, pinDogru, pinEskiBicim, KOK, DB_YOLU, DURUMLAR, SEVKIYAT_DURUMLARI, KILITLI_DURUMLAR,
  SIPARIS_DURUMLARI, TEKLIF_DURUMLARI, SIPARIS_ASAMALARI,
         parametreOku, parametreYaz, aktiviteYaz, dbKapat } from './db.mjs';
import * as yedek from './yedek.mjs';
import * as bildirim from './bildirim.mjs';
import { YETKILER, YETKI_KODLARI, ROL_VARSAYILANI, ROL_ADI, ROLLER, kullaniciYetkileri, farklar }
  from './yetki.mjs';
import { hesapla, hesaplaAraci, karsilastir, parametreleriBirlestir, miadDuzelt, teklifParametresiOku, basliktanTedarikci } from './calc.mjs';
import { metniAyristir, eslestir, tokenlar, normalize } from './eslestir.mjs';
import { katalogAktar } from './seed.mjs';

/* ── OTURUM ───────────────────────────────────────────────────────────── */
const OTURUM_YOLU = join(KOK, 'data', 'oturumlar.json');
let oturumlar = new Map();
try {
  if (existsSync(OTURUM_YOLU)) oturumlar = new Map(Object.entries(JSON.parse(readFileSync(OTURUM_YOLU, 'utf8'))));
} catch { /* yoksay */ }
const oturumKaydet = () => {
  try { writeFileSync(OTURUM_YOLU, JSON.stringify(Object.fromEntries(oturumlar))); } catch { /* yoksay */ }
};

export function oturumBul(token) { return token ? oturumlar.get(token) || null : null; }

/* ── YARDIMCILAR ──────────────────────────────────────────────────────── */
class ApiHata extends Error {
  constructor(kod, mesaj) { super(mesaj); this.kod = kod; }
}
const hata = (kod, mesaj) => { throw new ApiHata(kod, mesaj); };

const sayi = (v, vars = 0) => { const n = Number(v); return Number.isFinite(n) ? n : vars; };
const metin = (v) => (v === undefined || v === null ? null : String(v));
const bool = (v) => (v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0);

/** Teklifin parametrelerini calc çekirdeğinin beklediği biçime çevirir. */
function teklifParametresi(t) {
  return teklifParametresiOku(t);
}

function satirlariCevir(rows) {
  return rows.map((r) => ({
    urun: {
      depocuFiyatiTL: r.depocu_fiyati_tl,
      indirimliDepocuFiyatiTL: r.indirimli_depocu_fiyati_tl,
    },
    // Elle girilen maliyet katalog formülünü tümüyle devre dışı bırakır
    sabitCekirdekUSD: r.elle_maliyet_usd ?? r.sabit_cekirdek_usd ?? null,
    adet: r.adet,
    birimDegiskenGiderUSD: r.birim_degisken_gider_usd,
    marjYuzde: r.marj_yuzde,
    elleFiyatUSD: r.elle_fiyat_usd,
    kilitli: !!r.kilitli,
  }));
}

/** Bir teklifi satırları ve hesabıyla birlikte tam olarak yükler. */
function teklifYukle(id, rol) {
  const d = db();
  const t = d.prepare(`
    SELECT t.*, s.kod sirket_kod, s.ticari_ad sirket_ad, s.unvan sirket_unvan, s.renk sirket_renk,
           m.unvan musteri_unvan, m.ulke musteri_ulke
      FROM teklif t
      JOIN sirket s ON s.id = t.sirket_id
      LEFT JOIN musteri m ON m.id = t.musteri_id
     WHERE t.id = ?`).get(id);
  if (!t) hata(404, 'Teklif bulunamadı');
  if (!araciGorur(rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
  if (t.katman === 'ARACI' && t.kaynak_teklif_id) araciSiraOnar(id);

  const satirlar = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(id);
  const p = teklifParametresi(t);

  let hesap;
  let kaynak = null;
  let fark = null;

  if (t.katman === 'ARACI' && t.kaynak_teklif_id) {
    const kt = d.prepare('SELECT * FROM teklif WHERE id=?').get(t.kaynak_teklif_id);
    if (kt) {
      const ks = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(kt.id);
      const kh = hesapla(satirlariCevir(ks), teklifParametresi(kt));
      hesap = hesaplaAraci(kh, satirlariCevir(satirlar), { ...p, araciSevkiyatGideriUSD: t.sevkiyat_gideri_usd });
      kaynak = { teklif: kt, satirlar: ks, hesap: kh };
      fark = karsilastir(kh, hesap);
    }
  }
  if (!hesap) hesap = hesapla(satirlariCevir(satirlar), p);

  const tahsilatlar = d.prepare(`
    SELECT th.id, th.tarih, th.yontem, th.referans, th.aciklama, th.para_birimi,
           td.tutar, th.banka_masrafi, th.tutar toplam_tahsilat,
           (SELECT COUNT(*) FROM tahsilat_dagitim x WHERE x.tahsilat_id=th.id) proforma_sayisi
      FROM tahsilat_dagitim td JOIN tahsilat th ON th.id = td.tahsilat_id
     WHERE td.teklif_id = ? ORDER BY th.tarih, th.id`).all(id);
  /* Sevkiyat fizikseldir ve şirket siparişindedir. Aracı kopyası bağlı
     olduğu şirket siparişinin gönderilerini görür; tutar aracıya ait
     olmadığı için gösterilmez. */
  const fizId = t.katman === 'ARACI' && t.kaynak_teklif_id ? t.kaynak_teklif_id : id;
  // Bu teklifin kalemlerini taşıyan sevkiyatlar (bir gönderi başka siparişleri de taşıyabilir)
  const sevkiyatlar = d.prepare(`
    SELECT sv.id, sv.sevkiyat_no, sv.sevk_tarihi, sv.durum, sv.ci_no, sv.tasiyici, sv.takip_no,
           (SELECT COUNT(*) FROM sevkiyat_satiri x WHERE x.sevkiyat_id=sv.id AND x.teklif_id=?) satir_sayisi,
           (SELECT COALESCE(SUM(x.sevk_adet),0) FROM sevkiyat_satiri x WHERE x.sevkiyat_id=sv.id AND x.teklif_id=?) adet,
           (SELECT COALESCE(SUM(x.sevk_adet*x.birim_fiyat_usd),0) FROM sevkiyat_satiri x WHERE x.sevkiyat_id=sv.id AND x.teklif_id=?) tutar,
           (SELECT COUNT(DISTINCT x.teklif_id) FROM sevkiyat_satiri x WHERE x.sevkiyat_id=sv.id) teklif_sayisi
      FROM sevkiyat sv
     WHERE EXISTS (SELECT 1 FROM sevkiyat_satiri x WHERE x.sevkiyat_id=sv.id AND x.teklif_id=?)
     ORDER BY sv.sevk_tarihi, sv.id`).all(fizId, fizId, fizId, fizId);
  if (fizId !== id) sevkiyatlar.forEach((sv) => { sv.tutar = null; sv.sirketten = true; });

  // Satır bazında sevk durumu (aracı satırı bağlı şirket satırından okur)
  const sevkEdilenStmt = d.prepare(
    `SELECT COALESCE(SUM(ss.sevk_adet),0) n,
            COALESCE(SUM(CASE WHEN sv.durum IN ('Yolda','Teslim Edildi') THEN ss.sevk_adet ELSE 0 END),0) yolda
       FROM sevkiyat_satiri ss
       JOIN sevkiyat sv ON sv.id = ss.sevkiyat_id
      WHERE ss.teklif_satiri_id = ? AND sv.durum <> 'İptal'`);
  if (t.katman === 'SIRKET') maliyetBilgileri(satirlar);
  const kapanisAdet = satirAdetleri(fizId);
  for (const r of satirlar) {
    const fizSatir = fizId !== id ? (r.kaynak_satir_id ?? null) : r.id;
    const se = fizSatir ? sevkEdilenStmt.get(fizSatir) : { n: 0, yolda: 0 };
    // sevk_edilen gönderiye ayrılan (paketlenen dahil); yolda depodan çıkan
    r.sevk_edilen = se.n;
    r.yolda = se.yolda;
    r.paketlenen = Math.max(sayi(se.n) - sayi(se.yolda), 0);
    r.kapatilan = fizSatir && kapanisAdet.has(fizSatir) ? kapanisAdet.get(fizSatir).kapatilan : 0;
    r.sevk_kalan = Math.max(sayi(r.adet) - r.kapatilan - r.sevk_edilen, 0);
  }
  const tahsilEdilen = tahsilatlar.reduce((a, x) => a + sayi(x.tutar), 0);

  /* Faturalanacak tutar: sevkiyatla kapatılan eksik düşülmüş, fazla
     gönderilen eklenmiş hali. Sipariş belgesi (proforma) değişmez; cari ve
     bakiye bu rakamla çalışır. */
  const faturalanan = teklifTutari(t, d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?'),
    d.prepare('SELECT * FROM teklif WHERE id=?'));
  const kapanislar = t.katman === 'SIRKET' ? d.prepare(`
    SELECT sv.id sevkiyat_id, sv.sevkiyat_no, sv.sevk_tarihi, COUNT(*) kalem, SUM(k.adet) adet,
           (SELECT y.id FROM teklif y WHERE y.katman='SIRKET' AND y.eksik_kaynak_teklif_id = k.teklif_id
               AND y.eksik_kaynak_sevkiyat_id = sv.id) yeni_teklif_id,
           (SELECT y.teklif_no FROM teklif y WHERE y.katman='SIRKET' AND y.eksik_kaynak_teklif_id = k.teklif_id
               AND y.eksik_kaynak_sevkiyat_id = sv.id) yeni_teklif_no
      FROM sevkiyat_kapanis k JOIN sevkiyat sv ON sv.id = k.sevkiyat_id
     WHERE k.teklif_id = ? AND sv.durum <> 'İptal'
     GROUP BY sv.id ORDER BY sv.sevk_tarihi, sv.id`).all(id) : [];

  // ARACI kopyası var mı? (yalnız ARACI rolü görebilir)
  let araciKopyaId = null;
  if (rol === 'ARACI' && t.katman === 'SIRKET') {
    const k = d.prepare(`SELECT id FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(id);
    araciKopyaId = k ? k.id : null;
  }
  // Aracı teklifi henüz şirkete aktarılmadıysa arayüz bunu bilmeli
  const sirketKarsiligiYok = t.katman === 'ARACI' && !t.kaynak_teklif_id;

  return {
    teklif: t, satirlar, hesap, kaynak, fark,
    tahsilatlar, sevkiyatlar,
    tahsilat_ozeti: {
      tahsilEdilen,
      bakiye: faturalanan - tahsilEdilen,
      oran: faturalanan > 0 ? (tahsilEdilen / faturalanan) * 100 : 0,
    },
    faturalama: {
      tutar: faturalanan,
      siparis_tutari: Math.round(hesap.toplam.genelToplamUSD * 100) / 100,
      fark: Math.round((faturalanan - hesap.toplam.genelToplamUSD) * 100) / 100,
      kapanislar,
    },
    araci_kopya_id: araciKopyaId,
    ...(rol === 'ARACI' && t.katman === 'SIRKET' ? { araci_varsayilan_marj: araciVarsayilanMarj() } : {}),
    sirket_karsiligi_yok: sirketKarsiligiYok,
    // Şirket teklifinden gelen, aracının henüz kontrol etmediği değişiklikler
    araci_kontrol: rol === 'ARACI' && t.katman === 'ARACI' ? araciKontrolBekleyen(id) : [],
    // Sil düğmesi: engel yoksa null, varsa nedeni (düğme kapalı görünür)
    silme_engeli: rol === 'TEDARIK' ? 'Yetki yok' : silmeEngeli(t, rol),
  };
}

function teklifNoUret(sirketId, katman, kaynakNo) {
  const d = db();
  if (katman === 'ARACI' && kaynakNo) {
    const sonek = String(parametreOku().araci_teklif_soneki ?? '-B');
    let aday = kaynakNo + sonek;
    let i = 2;
    while (d.prepare('SELECT 1 FROM teklif WHERE teklif_no=?').get(aday)) aday = `${kaynakNo}${sonek}${i++}`;
    return aday;
  }
  const s = d.prepare('SELECT teklif_onek FROM sirket WHERE id=?').get(sirketId);
  const onek = (s && s.teklif_onek) || 'PI';
  const yil = new Date().getFullYear();

  /* Sayaç, metin sırasına göre "en büyük" kayıttan okunamaz: aracı kopyaları
     VOM-2026-0003-B gibi sonek taşır ve metin sıralamasında en üste çıkar.
     Sondaki -(\d+) kalıbı böyle bir numarada tutmaz, sayaç 1'e döner ve
     VOM-2026-0001 ikinci kez üretilir. Bu, dört ayrı teklifin aynı numarayı
     taşımasına yol açtı. Doğrusu, yalnız soneksiz numaraları süzüp sayısal
     en büyüğü almaktır. */
  const kacis = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const kalip = new RegExp(`^${kacis(onek)}-${yil}-(\\d{4})$`);
  let n = 0;
  for (const r of d.prepare('SELECT teklif_no FROM teklif WHERE teklif_no LIKE ?')
    .all(`${onek}-${yil}-%`)) {
    const m = kalip.exec(String(r.teklif_no));
    if (m) n = Math.max(n, Number(m[1]));
  }
  // Silinen teklifin numarası yeni teklife verilmez: müşteriye gitmiş olabilir
  for (const r of d.prepare('SELECT teklif_no FROM silinen_teklif WHERE teklif_no LIKE ?')
    .all(`${onek}-${yil}-%`)) {
    const m = kalip.exec(String(r.teklif_no));
    if (m) n = Math.max(n, Number(m[1]));
  }

  // Son bir güvenlik: numara yine de doluysa boş olana kadar ilerle
  let aday = `${onek}-${yil}-${String(n + 1).padStart(4, '0')}`;
  let i = n + 1;
  while (d.prepare('SELECT 1 FROM teklif WHERE teklif_no=?').get(aday)
      || d.prepare('SELECT 1 FROM silinen_teklif WHERE teklif_no=?').get(aday)) {
    aday = `${onek}-${yil}-${String(++i).padStart(4, '0')}`;
  }
  return aday;
}

/* ── TAHSİLAT YARDIMCILARI ──────────────────────────────────────────── */
/** İstenen katmanı rol kurallarına göre belirler. Şirket rolü ARACI göremez. */
/**
 * Şirket kullanıcısı aracı katmanına ait hiçbir kaydı görmemeli: ne teklif,
 * ne tahsilat, ne de hareket kaydı. Katman sütunu taşıyan her sorgu bu
 * koşulu kullanır; tek tek yazılırsa er geç biri unutulur ve hesaplar sızar.
 * Katmanı boş eski kayıtlar şirket tarafı sayılır.
 */
/* Aracı katmanını YALNIZ aracı rolü görür. Kontroller "rol şirketse gizle"
   diye yazılırsa yeni bir rol eklendiğinde aracı verisi ona açık kalır.
   Bu yüzden kural tersinden kurulur: aracı değilse görmez. */
export const araciGorur = (rol) => rol === 'ARACI';

export function katmanSuzgeci(rol, takma = '') {
  if (araciGorur(rol)) return '';
  const o = takma ? takma + '.' : '';
  return `COALESCE(${o}katman,'SIRKET') <> 'ARACI'`;
}

/** Aracıya ait müşteri ayarı aracı olmayan kullanıcıya gönderilmez. */
function musteriSuz(m, rol) {
  if (!m || araciGorur(rol)) return m;
  const { araci_otomatik, ...kalan } = m;
  return kalan;
}

/* ── PAZAR ────────────────────────────────────────────────────────────
   İç pazar ve ihracat ayrı defterlerdir; listeleri ve toplamları asla
   birleşmez. Pazar her istekte ?pazar= ile gelir, varsayılan ihracattır.
   Eski kayıtlarda sütun boş olabilir, COALESCE ile ihracat sayılır. */
export const PAZARLAR = ['IHRACAT', 'IC'];
export const icPazar = (p) => String(p || '').toUpperCase() === 'IC';
export function pazarSec(ctx, istenen = null) {
  const p = istenen || (ctx && ctx.sorgu ? ctx.sorgu.pazar : null) || (ctx && ctx.govde ? ctx.govde.pazar : null);
  return icPazar(p) ? 'IC' : 'IHRACAT';
}
/** SQL koşulu; değeri parametre olarak eklenir. */
export const pazarKosulu = (takma = '') => `COALESCE(${takma ? takma + '.' : ''}pazar,'IHRACAT') = ?`;
/** İç pazar TRY, ihracat USD ya da EUR. Tek pazarda tek para birimi. */
export const pazarParaBirimi = (pazar) => (icPazar(pazar) ? 'TRY' : 'USD');

function katmanSec(ctx, istenen = null) {
  const k = istenen || ctx.sorgu.katman || 'SIRKET';
  if (!araciGorur(ctx.kullanici.rol)) return 'SIRKET';
  return k === 'ARACI' ? 'ARACI' : 'SIRKET';
}

/**
 * Bir teklifin genel toplamı; aracı katmanında maliyet tabanı şirket fiyatıdır.
 * Tahsilat gerçek paradır: fatura tutarı kuruşa yuvarlanır, yoksa bakiyede
 * kapanmayan kuruş artıkları kalır.
 *
 * Sipariş sevkiyatla kapandıysa ya da fazla gönderildiyse tutar, anlaşılan
 * birim fiyat korunarak gerçekten faturalanacak adede göre düzeltilir.
 */
/**
 * Bir teklifin hesabı: tek tanım. Teklif ekranı, tahsilat, gösterge ve
 * raporlar bunu kullanır; ayrı ayrı yazılınca bir yerde aracı sevkiyat
 * gideri unutuldu ve aynı teklif iki ekranda iki tutar verdi.
 */
function teklifHesabi(t, satirStmt, kaynakStmt) {
  // Aracı hesabı şirket satırlarıyla sırayla eşleşir; iki taraf da aynı sırada okunur
  const sat = siraliSatir(satirStmt.all(t.id));
  let h;
  if (t.katman === 'ARACI' && t.kaynak_teklif_id) {
    const kt = kaynakStmt.get(t.kaynak_teklif_id);
    if (kt) {
      const kh = hesapla(satirlariCevir(siraliSatir(satirStmt.all(kt.id))), teklifParametresi(kt));
      h = hesaplaAraci(kh, satirlariCevir(sat),
        { ...teklifParametresi(t), araciSevkiyatGideriUSD: t.sevkiyat_gideri_usd });
    }
  }
  if (!h) h = hesapla(satirlariCevir(sat), teklifParametresi(t));
  return { sat, h };
}

function teklifTutari(t, satirStmt, kaynakStmt) {
  const { sat, h } = teklifHesabi(t, satirStmt, kaynakStmt);
  const v = h.toplam.genelToplamUSD + adetFarkiTutari(t, sat, h);
  return Math.round(v * 100) / 100;
}

/**
 * Teklifin finansal özeti; gösterge, tahsilat ve raporların ortak tanımı.
 *   ciro         faturalanacak tutar: ürün + navlun, sevkiyatla kapanan eksik
 *                düşülmüş, fazla gönderim eklenmiş (anlaşılan birim fiyatla)
 *   urunCiro     yalnız ürün satışı (aynı adetlerle)
 *   maliyet      ürün maliyeti (aynı adetlerle)
 *   urunKar      ürün satışı − kesintiler − ürün maliyeti
 *   navlunKar    navlun geliri − gerçek navlun; gerçek girilmediyse 0
 *   netKar       urunKar + navlunKar
 *   navlunEksik  müşteriden navlun alınmış ama gerçek gideri girilmemiş
 * Satır adedi siparişte kapanış ya da fazla gönderim varsa faturalanan
 * adettir; böylece ciro ile kâr aynı adetlerden hesaplanır.
 */
function teklifFinansi(t, satirStmt, kaynakStmt) {
  const { sat, h } = teklifHesabi(t, satirStmt, kaynakStmt);
  const adetler = efektifAdetler(t, sat);
  let urunCiro = 0, maliyet = 0, kesinti = 0;
  h.satirlar.forEach((r, i) => {
    const a = adetler[i];
    urunCiro += r.birimFiyatUSD * a;
    maliyet += r.birimMaliyetUSD * a;
    kesinti += r.adet > 0 ? (r.kesintilerUSD / r.adet) * a : 0;
  });
  const tp = h.toplam;
  const navlunKar = tp.navlunFarkiUSD;
  const urunKar = urunCiro - kesinti - maliyet;
  const ciro = Math.round((urunCiro + tp.navlunYansitilanUSD) * 100) / 100;
  return {
    // Tutarlar teklifin para birimindedir; toplam ekranları parite ile USD'ye çevirir
    para_birimi: t.para_birimi || 'USD', parite: sayi(t.usd_paritesi) || 1,
    ciro, urunCiro, maliyet, kesinti, urunKar,
    navlunGelir: tp.navlunYansitilanUSD, navlunGider: tp.navlunGercekUSD,
    navlunKar, navlunEksik: !!tp.navlunGideriEksik,
    netKar: urunKar + navlunKar,
  };
}

/** Satırların faturalanacak adedi; kapanış ve fazla gönderim yoksa sipariş adedi. */
function efektifAdetler(t, sat) {
  const sirketId = t.katman === 'ARACI' ? t.kaynak_teklif_id : t.id;
  if (!sirketId) return sat.map((r) => sayi(r.adet));
  const m = satirAdetleri(sirketId);
  if (t.katman !== 'ARACI') return sat.map((r) => (m.has(r.id) ? m.get(r.id).efektif : sayi(r.adet)));
  const siraya = new Map(), ada = new Map();
  for (const a of m.values()) {
    siraya.set(a.sira, a);
    if (!ada.has(String(a.urun_adi))) ada.set(String(a.urun_adi), a);
  }
  return sat.map((r) => {
    const a = siraya.get(r.sira) || ada.get(String(r.urun_adi));
    return a ? Math.max(sayi(r.adet) - a.kapatilan, a.sevk) : sayi(r.adet);
  });
}

/* Aracı satırı şirket satırıyla SIRA üzerinden eşleşerek hesaplanır
   (hesaplaAraci satırları sırayla eşler). Bu yüzden aracı satırının sırası
   her zaman bağlı olduğu şirket satırının sırasıyla aynı tutulur. Aracı
   ekranında sütuna göre sıralayıp kaydetmek bu eşleşmeyi bozmuştu: Propofol
   Zitromax'ın maliyetini, Zitromax Propofol'ünkünü almıştı. Okurken ve
   yazarken onarılır. */
function araciSiraOnar(araciTeklifId) {
  return db().prepare(`
    UPDATE teklif_satiri SET sira = (SELECT k.sira FROM teklif_satiri k WHERE k.id = teklif_satiri.kaynak_satir_id)
     WHERE teklif_id = ? AND kaynak_satir_id IS NOT NULL
       AND sira IS NOT (SELECT k.sira FROM teklif_satiri k WHERE k.id = teklif_satiri.kaynak_satir_id)`)
    .run(araciTeklifId).changes;
}

/* ── ARACI KOPYASI ──────────────────────────────────────────────────────
   Şirket teklifi açıldığında aracı kopyası kendiliğinden açılır. Aracının
   tek işi kendi marjını ve fiyatını belirlemektir; kalem, adet, müşteri,
   durum, tedarik ve sevkiyat şirket tarafından gelir. Varsayılan marj, en
   son açılan aracı kopyasının marjıdır (aracının alışık olduğu rakam). */
function araciVarsayilanMarj() {
  const son = db().prepare(`SELECT global_marj_yuzde FROM teklif WHERE katman='ARACI'
     ORDER BY id DESC LIMIT 1`).get();
  return son ? sayi(son.global_marj_yuzde, 10) : 10;
}

function araciKopyasiOlustur(kaynakId, kullanici, marjIstenen = null) {
  const d = db();
  const k = d.prepare('SELECT * FROM teklif WHERE id=?').get(kaynakId);
  if (!k || k.katman !== 'SIRKET') return null;
  const mevcut = d.prepare(`SELECT id FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(kaynakId);
  if (mevcut) return mevcut.id;

  const marj = marjIstenen != null ? sayi(marjIstenen, 10) : araciVarsayilanMarj();
  const no = teklifNoUret(k.sirket_id, 'ARACI', k.teklif_no);
  const r = d.prepare(`
    INSERT INTO teklif (teklif_no,katman,kaynak_teklif_id,sirket_id,musteri_id,tarih,gecerlilik,durum,
      teslim_sekli,teslim_yeri,odeme_kosulu,bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,
      ship_unvan,ship_adres,ship_yetkili,kur_snapshot,kur_kaynagi,kur_zaman,
      kdv_orani_snapshot,araci_orani_snapshot,global_marj_yuzde,marj_esigi_uyari,
      dagitim_anahtari,banka_goster,hazirlayan,notlar,
      navlun_yansitilan,navlun_gercek,siparis_tarihi,kayip_nedeni,
      para_birimi,usd_paritesi,kurus_yuvarla)
    SELECT ?,'ARACI',?,sirket_id,musteri_id,tarih,gecerlilik,durum,
           teslim_sekli,teslim_yeri,odeme_kosulu,bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,
           ship_unvan,ship_adres,ship_yetkili,kur_snapshot,kur_kaynagi,kur_zaman,
           kdv_orani_snapshot,araci_orani_snapshot,?,marj_esigi_uyari,
           dagitim_anahtari,0,?,notlar,
           /* navlun müşteriye aynen geçer; aracı bunu şirkete öder */
           navlun_yansitilan, navlun_yansitilan, siparis_tarihi, kayip_nedeni,
           /* EUR şirket teklifinin kopyası da EUR'dur; yoksa USD açılıyordu */
           COALESCE(para_birimi,'USD'), COALESCE(usd_paritesi,1), 1
      FROM teklif WHERE id=?`).run(no, kaynakId, marj, kullanici.ad, kaynakId);
  const yeniId = Number(r.lastInsertRowid);

  d.prepare(`
    INSERT INTO teklif_satiri (teklif_id,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
      depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,adet,
      birim_degisken_gider_usd,marj_yuzde,elle_fiyat_usd,kilitli,notlar,kaynak_satir_id)
    SELECT ?,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
           depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,adet,
           0,?,NULL,0,notlar,id
      FROM teklif_satiri WHERE teklif_id=? ORDER BY sira,id`).run(yeniId, marj, kaynakId);

  // Şirket zaten siparişse mühür de kopyalanır; ilk revizyon yanlış sayılmasın
  if (k.siparis_tarihi) d.prepare('UPDATE teklif SET icerik_ozeti=? WHERE id=?').run(icerikOzeti(yeniId), yeniId);
  aktiviteYaz({ musteri_id: k.musteri_id, teklif_id: yeniId, katman: 'ARACI',
    tip: 'Aracı kopyası oluşturuldu', notlar: `${k.teklif_no} → ${no} · marj %${marj}`, kullanici: kullanici.kod });
  return yeniId;
}

/* Şirket teklifinin durumu aracı kopyasına yansır. Para durumları (Tahsil
   Edildi, Kapandı) aracının kendi tahsilatına bağlıdır: aracı bakiyesi
   kapanmışsa aynı duruma geçer, kapanmamışsa açık kalır ve aracıya kontrol
   uyarısı düşer. */
const PARA_DURUMLARI = ['Tahsil Edildi', 'Kapandı'];
function araciDurumunuEsitle(sirketTeklifId, durum, kullanici, not = '') {
  const d = db();
  const a = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(sirketTeklifId);
  if (!a || a.durum === durum) return;
  const k = d.prepare('SELECT * FROM teklif WHERE id=?').get(sirketTeklifId);
  const kod = kullanici ? kullanici.kod : 'sistem';

  if (PARA_DURUMLARI.includes(durum)) {
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const tutar = teklifTutari(a, satirStmt, kaynakStmt);
    const odenen = sayi(d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?').get(a.id).v);
    const bakiye = Math.round((tutar - odenen) * 100) / 100;
    if (bakiye > 0.005) {
      const ozet = `Şirket tarafı "${durum}" yaptı; aracı bakiyesi ${bakiye.toFixed(2)} $ açık olduğu için kopya "${a.durum}" kaldı`;
      d.prepare(`INSERT INTO araci_senkron (araci_teklif_id, sirket_teklif_id, kullanici, ozet, detay) VALUES (?,?,?,?,?)`)
        .run(a.id, k.id, kod, ozet, JSON.stringify({ durum: { sirket: durum, araci: a.durum, bakiye }, baslik: [], eklenen: [], silinen: [], adet: [], urun: [], fiyat: [] }));
      aktiviteYaz({ musteri_id: a.musteri_id, teklif_id: a.id, katman: 'ARACI', tip: 'Durum bekliyor', notlar: ozet, kullanici: kod });
      return;
    }
  }
  // Para dışı durumlarda aracının kapanmış dosyası geri açılmaz
  if (!PARA_DURUMLARI.includes(durum) && KILITLI_DURUMLAR.includes(a.durum) && a.durum !== 'Kaybedildi') return;

  d.prepare(`UPDATE teklif SET durum=?, kayip_nedeni=?, siparis_tarihi=COALESCE(siparis_tarihi, ?),
      guncelleme=datetime('now') WHERE id=?`)
    // Kayıp nedeni yalnız Kaybedildi'de anlamlıdır; başka duruma dönülünce silinir
    .run(durum, durum === 'Kaybedildi' ? k.kayip_nedeni : null,
      durum === 'Onaylandı' ? (k.siparis_tarihi || new Date().toISOString().slice(0, 10)) : null, a.id);
  if (durum === 'Onaylandı' && !a.siparis_tarihi) {
    d.prepare('UPDATE teklif SET icerik_ozeti=? WHERE id=?').run(icerikOzeti(a.id), a.id);
  }
  aktiviteYaz({ musteri_id: a.musteri_id, teklif_id: a.id, katman: 'ARACI',
    tip: 'Durum: ' + durum, notlar: `şirketten otomatik${not ? ' · ' + not : ''}`, kullanici: kod });
}

/* Aracı kopyası varsayılan olarak ELLE açılır: aracı kullanıcısı şirket
   teklifinde "Aracı kopyası oluştur" der. Bazı işler yalnız şirkete aittir;
   her teklif için kopya açmak aracı listesini kalabalıklaştırıyordu.
   Müşteri kartında "aracı üzerinden çalışılır" işaretliyse kopya
   kendiliğinden açılır. Bu işareti yalnız aracı kullanıcısı görür. */
function otomatikKopyaGerekirse(sirketTeklifId, kullanici) {
  const d = db();
  const t = d.prepare('SELECT id, katman, musteri_id FROM teklif WHERE id=?').get(sirketTeklifId);
  if (!t || t.katman !== 'SIRKET' || !t.musteri_id) return;
  const m = d.prepare('SELECT araci_otomatik FROM musteri WHERE id=?').get(t.musteri_id);
  if (!m || !m.araci_otomatik) return;
  if (d.prepare(`SELECT 1 FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(t.id)) return;
  try { araciKopyasiOlustur(t.id, kullanici); }
  catch (e) { console.error('[aracı kopyası]', e.message); }
}

/* ── KALICI MALİYET ─────────────────────────────────────────────────────
   Teklifte bir ürünün çıplak maliyeti (KDV ve masraf hariç TL) ya da bize
   olan maliyeti (×1,155) değiştirilip kaydedilirse bu artık o ürünün yeni
   maliyetidir: katalog ve kalıcı maliyet listesi güncellenir, geçmişe
   eski/yeni tutar, tarih ve kullanıcı yazılır. Katalog yeniden aktarılsa
   da kalıcı maliyet geri gelir. */
const tabanTL = (r) => {
  const ind = r.indirimli_depocu_fiyati_tl;
  return ind !== null && ind !== undefined && sayi(ind) > 0 ? sayi(ind) : sayi(r.depocu_fiyati_tl);
};

function kaliciMaliyetYaz({ barkod, ad, yeniTL, teklif, kullanici, aciklama }) {
  const d = db();
  const u = d.prepare('SELECT * FROM urun WHERE barkod=? AND aktif=1 ORDER BY eski_barkod, id LIMIT 1').get(barkod);
  const s = d.prepare('SELECT depocu_fiyati_tl FROM urun_sabit_maliyet WHERE barkod=?').get(barkod);
  const eskiTL = s ? sayi(s.depocu_fiyati_tl) : (u ? tabanTL(u) : null);
  if (eskiTL != null && Math.abs(eskiTL - yeniTL) < 0.005) return null;
  d.prepare(`INSERT INTO urun_sabit_maliyet (barkod, ad, depocu_fiyati_tl, aciklama, guncelleyen) VALUES (?,?,?,?,?)
    ON CONFLICT(barkod) DO UPDATE SET depocu_fiyati_tl=excluded.depocu_fiyati_tl, ad=excluded.ad,
      aciklama=excluded.aciklama, guncelleyen=excluded.guncelleyen, tarih=datetime('now')`)
    .run(barkod, ad, yeniTL, aciklama, kullanici.ad);
  d.prepare('UPDATE urun SET depocu_fiyati_tl=?, indirimli_depocu_fiyati_tl=NULL, kamu_iskonto_orani=NULL WHERE barkod=?')
    .run(yeniTL, barkod);
  d.prepare(`INSERT INTO urun_maliyet_gecmis (barkod, ad, eski_tl, yeni_tl, teklif_id, teklif_no, kullanici, aciklama)
    VALUES (?,?,?,?,?,?,?,?)`).run(barkod, ad, eskiTL, yeniTL, teklif ? teklif.id : null,
      teklif ? teklif.teklif_no : null, kullanici.ad, aciklama);
  aktiviteYaz({ musteri_id: teklif ? teklif.musteri_id : null, teklif_id: teklif ? teklif.id : null, katman: 'SIRKET',
    tip: 'Kalıcı maliyet güncellendi',
    notlar: `${ad}: ${eskiTL != null ? eskiTL.toFixed(2) : '?'} TL → ${yeniTL.toFixed(2)} TL (çıplak)`, kullanici: kullanici.kod });
  return { barkod, ad, eskiTL, yeniTL };
}

/** Kayıt sırasında çıplak maliyeti değişen satırları bulur ve kalıcı yapar. */
function maliyetDegisiklikleriniIsle(teklif, eskiTaban, kullanici) {
  const d = db();
  const yeni = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?').all(teklif.id);
  const sonuc = [];
  const islenen = new Set();
  for (const r of yeni) {
    if (!r.barkod || r.elle_maliyet_usd != null) continue;   // USD elle maliyet kataloğu atlar, kalıcı yapılmaz
    if (!eskiTaban.has(r.id)) continue;                     // yeni eklenen satır katalogdan gelir
    const eski = eskiTaban.get(r.id), yeniTL = tabanTL(r);
    if (yeniTL <= 0 || Math.abs(eski - yeniTL) < 0.005 || islenen.has(r.barkod)) continue;
    islenen.add(r.barkod);
    const k = kaliciMaliyetYaz({ barkod: r.barkod, ad: r.urun_adi, yeniTL, teklif, kullanici,
      aciklama: `${teklif.teklif_no} teklifinde güncellendi` });
    if (k) sonuc.push(k);
  }
  return sonuc;
}

/** Teklif satırları için güncel kalıcı maliyet ve son değişiklik bilgisi. */
function maliyetBilgileri(satirlar) {
  const d = db();
  const sonStmt = d.prepare(`SELECT eski_tl, yeni_tl, tarih, kullanici, teklif_no, aciklama
    FROM urun_maliyet_gecmis WHERE barkod=? ORDER BY id DESC LIMIT 1`);
  const urunStmt = d.prepare('SELECT depocu_fiyati_tl, indirimli_depocu_fiyati_tl FROM urun WHERE barkod=? AND aktif=1 ORDER BY eski_barkod, id LIMIT 1');
  const onbellek = new Map();
  for (const r of satirlar) {
    if (!r.barkod) continue;
    if (!onbellek.has(r.barkod)) {
      const son = sonStmt.get(r.barkod);
      const u = urunStmt.get(r.barkod);
      onbellek.set(r.barkod, son ? { son, guncel_tl: u ? tabanTL(u) : son.yeni_tl } : null);
    }
    const b = onbellek.get(r.barkod);
    if (b) r.maliyet_bilgi = b;
  }
}

/* ── ARACI KOPYASI SENKRONU ─────────────────────────────────────────────
   Şirket teklifi kaydedilince aracı kopyası kendiliğinden eşitlenir.
   Eşitlenen: kalem ekleme/çıkarma, sıra, ürün bilgisi, adet, müşteri ve
   teslim/ödeme bilgileri, kur ve navlun maliyeti.
   Eşitlenmeyen (aracının kendi kararı): aracı marjı, kilitli aracı fiyatı,
   aracının müşteriye yansıttığı navlun (şirketinkiyle aynıysa o da izler).
   Fiyatı etkileyen her değişiklik araci_senkron tablosuna yazılır; aracı
   teklifi açınca kontrol uyarısı görür. Şirket tarafına hiçbir şey dönmez. */

const siraliSatir = (dizi) => dizi.sort((x, y) => (sayi(x.sira) - sayi(y.sira)) || (x.id - y.id));

/** Aracı kopyasının karşılaştırma için anlık görüntüsü. */
function araciAnlikGoruntu(sirketTeklifId) {
  const d = db();
  const a = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(sirketTeklifId);
  if (!a) return null;
  const k = d.prepare('SELECT * FROM teklif WHERE id=?').get(sirketTeklifId);
  const ks = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(k.id);
  const as = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(a.id);
  const kh = hesapla(satirlariCevir(ks), teklifParametresi(k));
  const ah = hesaplaAraci(kh, satirlariCevir(as), { ...teklifParametresi(a), araciSevkiyatGideriUSD: a.sevkiyat_gideri_usd });
  const satirlar = new Map();
  as.forEach((r, i) => {
    const h = ah.satirlar[i] || {};
    satirlar.set(r.kaynak_satir_id ?? ('a' + r.id), {
      kaynak_satir_id: r.kaynak_satir_id, urun_adi: r.urun_adi, urun_id: r.urun_id, adet: sayi(r.adet),
      sirket_fiyat: sayi((kh.satirlar[i] || {}).birimFiyatUSD),
      araci_fiyat: sayi(h.birimFiyatUSD), marj: sayi(h.marjYuzde), kilitli: !!r.kilitli,
    });
  });
  return { araci: a, sirket: k, satirlar, toplam: sayi(ah.toplam.genelToplamUSD), esik: sayi(a.marj_esigi_uyari) };
}

const BASLIK_ALANLARI = ['sirket_id', 'musteri_id', 'gecerlilik', 'teslim_sekli', 'teslim_yeri', 'odeme_kosulu',
  'bill_unvan', 'bill_adres', 'bill_yetkili', 'bill_vergi_no', 'ship_unvan', 'ship_adres', 'ship_yetkili',
  'kur_snapshot', 'kur_kaynagi', 'kdv_orani_snapshot', 'araci_orani_snapshot', 'para_birimi', 'usd_paritesi'];
const BASLIK_ADI = { musteri_id: 'müşteri', gecerlilik: 'geçerlilik', teslim_sekli: 'teslim şekli',
  teslim_yeri: 'teslim yeri', odeme_kosulu: 'ödeme koşulu', sirket_id: 'şirket', kur_snapshot: 'kur' };

/**
 * Şirket teklifi yazıldıktan sonra, aynı işlem içinde çağrılır.
 * once: kayıttan önce alınmış araciAnlikGoruntu; eskiSirket: kayıttan önceki şirket teklifi.
 */
function araciKopyasiniEsitle(sirketTeklifId, once, eskiSirket, kullanici) {
  if (!once) return;
  const d = db();
  const a = once.araci;
  const k = d.prepare('SELECT * FROM teklif WHERE id=?').get(sirketTeklifId);

  // Başlık
  const baslikDegisen = [];
  const set = [], deger = [];
  for (const alan of BASLIK_ALANLARI) {
    if (String(a[alan] ?? '') !== String(k[alan] ?? '')) {
      set.push(`${alan}=?`); deger.push(k[alan]);
      if (BASLIK_ADI[alan] && String(eskiSirket[alan] ?? '') !== String(k[alan] ?? '')) baslikDegisen.push(BASLIK_ADI[alan]);
    }
  }
  // Navlun: aracının maliyeti şirketin yansıttığı navlundur. Aracı müşteriye
  // aynısını yansıtıyorsa onu da izler; farklı yazdıysa aracının kararıdır.
  const kNav = sayi(k.navlun_yansitilan), eskiNav = sayi(eskiSirket.navlun_yansitilan);
  if (Math.abs(sayi(a.navlun_gercek) - kNav) > 0.005) { set.push('navlun_gercek=?'); deger.push(kNav); }
  if (Math.abs(kNav - eskiNav) > 0.005) {
    baslikDegisen.push('navlun');
    if (Math.abs(sayi(a.navlun_yansitilan) - eskiNav) < 0.005) { set.push('navlun_yansitilan=?'); deger.push(kNav); }
  }
  if (set.length) {
    set.push(`guncelleme=datetime('now')`); deger.push(a.id);
    d.prepare(`UPDATE teklif SET ${set.join(',')} WHERE id=?`).run(...deger);
  }

  // Satırlar
  const ks = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(k.id);
  const as = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?').all(a.id);
  const bagli = new Map(as.filter((r) => r.kaynak_satir_id != null).map((r) => [r.kaynak_satir_id, r]));
  const kIdler = new Set(ks.map((r) => r.id));
  const gnc = d.prepare(`UPDATE teklif_satiri SET sira=?, urun_id=?, barkod=?, urun_adi=?, firma=?, mensei=?,
      etken_madde=?, depocu_fiyati_tl=?, indirimli_depocu_fiyati_tl=?, iskonto_uygulandi=?, adet=? WHERE id=?`);
  const ins = d.prepare(`INSERT INTO teklif_satiri (teklif_id,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
      depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,adet,birim_degisken_gider_usd,marj_yuzde,
      ozel_marj,elle_fiyat_usd,kilitli,notlar,kaynak_satir_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,0,NULL,0,?,?)`);
  for (const r of ks) {
    const m = bagli.get(r.id);
    const alan = [r.sira, r.urun_id, r.barkod, r.urun_adi, r.firma, r.mensei, r.etken_madde,
      r.depocu_fiyati_tl, r.indirimli_depocu_fiyati_tl, r.iskonto_uygulandi, r.adet];
    if (m) gnc.run(...alan, m.id);
    else ins.run(a.id, ...alan, sayi(a.global_marj_yuzde, 10), r.notlar, r.id);
  }
  // Şirkette silinen kalem aracıdan da çıkar. Bağsız aracı satırı (eski
  // kayıt) silinmez, sona alınır ve uyarıya yazılır.
  const bagsiz = [];
  for (const r of as) {
    if (r.kaynak_satir_id != null && !kIdler.has(r.kaynak_satir_id)) {
      d.prepare('DELETE FROM teklif_satiri WHERE id=?').run(r.id);
    } else if (r.kaynak_satir_id == null) {
      d.prepare('UPDATE teklif_satiri SET sira=? WHERE id=?').run(100000 + r.id, r.id);
      bagsiz.push(r.urun_adi);
    }
  }

  araciSiraOnar(a.id);
  // Farklar
  const sonra = araciAnlikGoruntu(sirketTeklifId);
  const detay = { eklenen: [], silinen: [], adet: [], urun: [], fiyat: [], baslik: baslikDegisen, bagsiz,
    toplam: { eski: Math.round(once.toplam * 100) / 100, yeni: Math.round(sonra.toplam * 100) / 100 } };
  for (const [anahtar, y] of sonra.satirlar) {
    if (y.kaynak_satir_id == null) continue;
    const e = once.satirlar.get(anahtar);
    if (!e) {
      detay.eklenen.push({ kaynak_satir_id: y.kaynak_satir_id, urun_adi: y.urun_adi, adet: y.adet,
        sirket_fiyat: y.sirket_fiyat, araci_fiyat: y.araci_fiyat, marj: y.marj });
      continue;
    }
    if (e.urun_adi !== y.urun_adi) detay.urun.push({ kaynak_satir_id: y.kaynak_satir_id, eski: e.urun_adi, yeni: y.urun_adi });
    if (Math.abs(e.adet - y.adet) > 1e-9) detay.adet.push({ kaynak_satir_id: y.kaynak_satir_id, urun_adi: y.urun_adi, eski: e.adet, yeni: y.adet });
    if (Math.abs(e.sirket_fiyat - y.sirket_fiyat) > 0.005 || Math.abs(e.araci_fiyat - y.araci_fiyat) > 0.005) {
      detay.fiyat.push({ kaynak_satir_id: y.kaynak_satir_id, urun_adi: y.urun_adi, kilitli: y.kilitli,
        sirket_eski: e.sirket_fiyat, sirket_yeni: y.sirket_fiyat, araci_eski: e.araci_fiyat, araci_yeni: y.araci_fiyat,
        marj_eski: e.marj, marj_yeni: y.marj, esik_alti: y.marj < once.esik });
    }
  }
  for (const [anahtar, e] of once.satirlar) {
    if (e.kaynak_satir_id != null && !sonra.satirlar.has(anahtar)) {
      detay.silinen.push({ urun_adi: e.urun_adi, adet: e.adet, araci_fiyat: e.araci_fiyat });
    }
  }

  const parca = [];
  if (detay.eklenen.length) parca.push(`${detay.eklenen.length} kalem eklendi`);
  if (detay.silinen.length) parca.push(`${detay.silinen.length} kalem çıkarıldı`);
  if (detay.urun.length) parca.push(`${detay.urun.length} üründe değişiklik`);
  if (detay.adet.length) parca.push(`${detay.adet.length} kalemde adet değişti`);
  if (detay.fiyat.length) parca.push(`${detay.fiyat.length} kalemde şirket fiyatı değişti`);
  if (detay.baslik.length) parca.push(`başlık: ${detay.baslik.join(', ')}`);
  if (bagsiz.length) parca.push(`${bagsiz.length} kalem şirket teklifinde karşılıksız`);
  if (!parca.length && Math.abs(detay.toplam.eski - detay.toplam.yeni) < 0.005) return;
  if (!parca.length) parca.push('toplam değişti');

  const ozet = parca.join(' · ');
  d.prepare(`INSERT INTO araci_senkron (araci_teklif_id, sirket_teklif_id, kullanici, ozet, detay) VALUES (?,?,?,?,?)`)
    .run(a.id, k.id, kullanici.kod, ozet, JSON.stringify(detay));
  aktiviteYaz({ musteri_id: k.musteri_id, teklif_id: a.id, katman: 'ARACI', tip: 'Şirketten eşitlendi',
    notlar: `${k.teklif_no} → ${a.teklif_no} · ${ozet} · toplam $${detay.toplam.eski.toFixed(2)} → $${detay.toplam.yeni.toFixed(2)}`,
    kullanici: kullanici.kod });
}

/** Aracının henüz kontrol etmediği senkron kayıtları. */
function araciKontrolBekleyen(araciTeklifId) {
  return db().prepare(`SELECT id, tarih, kullanici, ozet, detay FROM araci_senkron
     WHERE araci_teklif_id=? AND goruldu=0 ORDER BY id`).all(araciTeklifId)
    .map((r) => ({ ...r, detay: (() => { try { return JSON.parse(r.detay); } catch { return {}; } })() }));
}

/* ── TEKLİF SİLME ──────────────────────────────────────────────────────
   Yalnız yanlışlıkla açılmış ya da işe dönüşmemiş teklif silinir. Bir kez
   siparişe dönmüş, parası, tedariki ya da sevkiyatı olan kayıt silinmez:
   onun yeri Kaybedildi ya da Kapandı'dır. Silinen her şey silinen_teklif
   tablosuna yazılır ve geri alınabilir. */
const SILINEBILIR_DURUMLAR = ['Taslak', 'Gönderildi', 'Revize', 'Kaybedildi'];
const SILME_TABLOLARI = ['teklif_satiri', 'teklif_takip', 'araci_senkron', 'aktivite'];

/** Silmeyi engelleyen ilk neden; yoksa null. Şirket kullanıcısına aracı adı geçmez. */
function silmeEngeli(t, rol) {
  const d = db();
  if (!SILINEBILIR_DURUMLAR.includes(t.durum)) {
    return `${t.durum} durumundaki kayıt silinemez. Siparişler kapatılır ya da Kaybedildi işaretlenir.`;
  }
  if (t.siparis_tarihi) return 'Bu teklif bir kez siparişe dönmüş; silinemez. Kaybedildi olarak işaretleyin.';
  if (t.tedarike_aktarim) return 'Bu teklif tedarike aktarılmış; silinemez.';
  const varMi = (tablo, id) => d.prepare(`SELECT 1 FROM ${tablo} WHERE teklif_id=? LIMIT 1`).get(id);
  const kontrol = (id) => {
    if (varMi('tahsilat_dagitim', id)) return 'Bu teklife tahsilat dağıtılmış; silinemez.';
    if (varMi('tedarik', id) || varMi('tedarik_atama', id)) return 'Bu teklifte tedarik kaydı var; silinemez.';
    if (varMi('sevkiyat_satiri', id) || varMi('sevkiyat_kapanis', id)) return 'Bu teklif bir sevkiyatta; silinemez.';
    return null;
  };
  const e = kontrol(t.id);
  if (e) return e;
  if (t.katman === 'SIRKET') {
    for (const a of d.prepare(`SELECT id FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).all(t.id)) {
      const ea = kontrol(a.id);
      if (ea) return araciGorur(rol) ? 'Aracı kopyasında: ' + ea : 'Bu teklife bağlı kayıtlarda işlem var; silinemez.';
    }
  }
  return null;
}

function teklifAnlikKopya(id) {
  const d = db();
  const k = { teklif: d.prepare('SELECT * FROM teklif WHERE id=?').get(id) };
  for (const tb of SILME_TABLOLARI) {
    const sutun = tb === 'araci_senkron' ? 'araci_teklif_id' : 'teklif_id';
    k[tb] = d.prepare(`SELECT * FROM ${tb} WHERE ${sutun}=? ORDER BY id`).all(id);
  }
  return k;
}

function satirEkle(tablo, r) {
  const sut = Object.keys(r);
  db().prepare(`INSERT INTO ${tablo} (${sut.join(',')}) VALUES (${sut.map(() => '?').join(',')})`)
    .run(...sut.map((x) => r[x]));
}

/* ── TEKLİF TAKİBİ ─────────────────────────────────────────────────────
   Gönderilen teklif için 3, 7 ve 11. günlerde hatırlatma. Takip şirket
   teklifine bağlıdır; aracı kopyası kaynağının takibini kullanır, böylece
   aynı müşteri için iki kez hatırlatma çıkmaz. Gün geldiyse ve o günün
   kaydı yoksa hatırlatma bekler. Geç kalındıysa atlanan günler tek kayıtla
   kapanır. Kullanıcı bir sonraki temas için tarih verdiyse o tarih esas olur. */
export const TAKIP_GUNLERI = [3, 7, 11];
export const TAKIP_KANALLARI = ['WhatsApp', 'E-posta', 'Telefon', 'Yüz yüze', 'Diğer'];
export const TAKIP_SONUCLARI = ['Yanıt yok', 'Olumlu, karar bekleniyor', 'Revizyon istedi',
  'Fiyat yüksek buldu', 'Ertelendi', 'Olumsuz'];

function yerelGun(t = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}
function gunFarki(a, b) {
  const g = (x) => Date.UTC(+x.slice(0, 4), +x.slice(5, 7) - 1, +x.slice(8, 10));
  return Math.round((g(b) - g(a)) / 864e5);
}
function gunEkle(a, n) {
  const t = new Date(Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) + n * 864e5);
  return t.toISOString().slice(0, 10);
}

/** Aracı kopyası kaynağının takibini kullanır. */
function takipKoku(t) {
  return t.katman === 'ARACI' && t.kaynak_teklif_id ? t.kaynak_teklif_id : t.id;
}

/* ── VADE VE GECİKME ────────────────────────────────────────────────────
   Son sevk tarihi vadenin başladığı gündür. İptal edilen gönderi ve sevk
   edilmemiş satır sayılmaz; sevkiyat fizikseldir, şirket kaydında tutulur,
   aracı kopyası kaynağının sevkiyatını okur (takipKoku). */
const SON_SEVK_SQL = `
  SELECT MAX(sv.sevk_tarihi) v
    FROM sevkiyat_satiri ss JOIN sevkiyat sv ON sv.id = ss.sevkiyat_id
   WHERE ss.teklif_id = ? AND ss.sevk_adet > 0
     AND sv.sevk_tarihi IS NOT NULL AND sv.durum <> 'İptal'`;

/**
 * Bir siparişin son ödeme tarihi ve gecikmesi.
 *
 * Vadeli satışta saat sevkiyatla başlar: ticaretteki karşılığı "60 days after
 * shipment"tır. Peşin satışta (vade 0) para sevkiyattan ÖNCE gelmeli, o yüzden
 * sipariş tarihi esastır. Malı çıkmamış vadeli siparişin vadesi henüz işlemez:
 * tarih yoksa gecikme de yoktur, uydurulmaz.
 */
export function vadeDurumu(t, bakiye, bugun, sevkTarihStmt) {
  const gun = Math.max(0, Math.round(sayi(t.vade_gun)));
  const bas = gun > 0
    ? (sevkTarihStmt.get(takipKoku(t)).v || null)
    : (t.siparis_tarihi || t.tarih || null);
  if (!bas) return { vade_gun: gun, vade_tarihi: null, gecikme_gun: 0 };
  const vade = gunEkle(String(bas).slice(0, 10), gun);
  return {
    vade_gun: gun,
    vade_tarihi: vade,
    gecikme_gun: bakiye > 0.005 && vade < bugun ? gunFarki(vade, bugun) : 0,
  };
}

function takipKayitlari(kokId) {
  return db().prepare(`SELECT *, date(tarih,'localtime') yerel_tarih FROM teklif_takip
    WHERE teklif_id=? ORDER BY id`).all(kokId);
}

/**
 * Bir teklifin takip durumu. t kök (şirket ya da bağımsız aracı) teklifidir.
 *   bekliyor   hatırlatma günü geldi, kayıt yok
 *   siradaki   { tarih, asama } ya da null (11. gün de yapıldıysa)
 *   karar      11. gün geçti, cevap yok: kaybedildi mi, yeni tarih mi
 */
function takipDurumu(t, kayitlar, bugun = yerelGun()) {
  const gonderim = t.gonderim_tarihi || (t.tarih ? String(t.tarih).slice(0, 10) : bugun);
  const gun = Math.max(gunFarki(gonderim, bugun), 0);
  // Yeniden gönderilen teklifte eski turun kayıtları sayılmaz
  const tur = kayitlar.filter((k) => k.yerel_tarih >= gonderim);
  const yapilan = tur.reduce((m, k) => Math.max(m, sayi(k.asama)), 0);
  const son = tur.length ? tur[tur.length - 1] : null;

  // Geçilen en büyük hatırlatma günü; geç kalındıysa atlanan günler bununla kapanır
  const simdiki = TAKIP_GUNLERI.filter((x) => x <= gun).pop() || 0;
  let siradaki = null;
  if (son && son.sonraki_tarih && son.sonraki_tarih > son.yerel_tarih) {
    siradaki = { tarih: son.sonraki_tarih, asama: 'ozel' };
  } else if (simdiki > yapilan) {
    siradaki = { tarih: gunEkle(gonderim, simdiki), asama: simdiki };
  } else {
    const g = TAKIP_GUNLERI.find((x) => x > yapilan);
    if (g) siradaki = { tarih: gunEkle(gonderim, g), asama: g };
  }
  const aktif = t.durum === 'Gönderildi';
  const bekliyor = aktif && !!siradaki && siradaki.tarih <= bugun;
  const gecerlilikGun = parseInt(String(t.gecerlilik || ''), 10) || 0;
  const gecerlilikBitis = gecerlilikGun ? gunEkle(String(t.tarih).slice(0, 10), gecerlilikGun) : null;
  return {
    gonderim_tarihi: gonderim, gonderim_kanali: t.gonderim_kanali || null, gun,
    yapilan, siradaki, bekliyor,
    gecikme: bekliyor ? gunFarki(siradaki.tarih, bugun) : 0,
    // Şu an kayıt girilirse hangi güne sayılır
    simdiki_asama: simdiki,
    karar: aktif && !siradaki && gun >= 14,
    gecerlilik_bitis: gecerlilikBitis,
    gecerlilik_doldu: !!gecerlilikBitis && gecerlilikBitis < bugun,
    son_kayit: son,
    kayit_sayisi: tur.length,
  };
}

/** Teklif ekranındaki takip kartının verisi: durum, geçmiş, iletişim. */
function takipCevabi(kok) {
  const d = db();
  const m = kok.musteri_id ? d.prepare('SELECT unvan, yetkili, telefon, email FROM musteri WHERE id=?').get(kok.musteri_id) : null;
  const sr = d.prepare('SELECT ticari_ad FROM sirket WHERE id=?').get(kok.sirket_id);
  const kayitlar = takipKayitlari(kok.id);
  return {
    kok_id: kok.id, kok_teklif_no: kok.teklif_no, kok_katman: kok.katman, durum: kok.durum, tarih: kok.tarih,
    musteri_unvan: m ? m.unvan : null, musteri_yetkili: m ? m.yetkili : null,
    musteri_telefon: m ? m.telefon : null, musteri_email: m ? m.email : null,
    sirket_ad: sr ? sr.ticari_ad : null,
    ...takipDurumu(kok, kayitlar), kayitlar: kayitlar.slice().reverse(),
    gunler: TAKIP_GUNLERI, kanallar: TAKIP_KANALLARI, sonuclar: TAKIP_SONUCLARI,
  };
}

/* ── SEVKİYATLA KAPANIŞ ─────────────────────────────────────────────── */

/**
 * Şirket siparişinin satır bazında adetleri:
 *   sevk      iptal edilmemiş sevkiyatlarla gönderilen
 *   kapatilan sevkiyatla birlikte kapatılan eksik
 *   efektif   faturalanacak adet = max(sipariş − kapatılan, sevk)
 * Fazla gönderilen adet efektife girer ve faturalanır; kapatılan eksik düşer.
 */
function satirAdetleri(sirketTeklifId) {
  const satirlar = db().prepare(`
    SELECT ts.id, ts.sira, ts.urun_adi, ts.adet,
           COALESCE((SELECT SUM(ss.sevk_adet) FROM sevkiyat_satiri ss
                       JOIN sevkiyat sv ON sv.id = ss.sevkiyat_id
                      WHERE ss.teklif_satiri_id = ts.id AND sv.durum <> 'İptal'), 0) sevk,
           COALESCE((SELECT SUM(k.adet) FROM sevkiyat_kapanis k
                       JOIN sevkiyat sv ON sv.id = k.sevkiyat_id
                      WHERE k.teklif_satiri_id = ts.id AND sv.durum <> 'İptal'), 0) kapatilan
      FROM teklif_satiri ts WHERE ts.teklif_id = ?`).all(sirketTeklifId);
  const m = new Map();
  for (const r of satirlar) {
    const adet = sayi(r.adet), sevk = sayi(r.sevk), kapatilan = sayi(r.kapatilan);
    m.set(r.id, { id: r.id, sira: r.sira, urun_adi: r.urun_adi, adet, sevk, kapatilan,
      efektif: Math.max(adet - kapatilan, sevk) });
  }
  return m;
}

/**
 * Faturalanacak adet ile sipariş adedi arasındaki farkın parasal karşılığı,
 * anlaşılan birim fiyatla. Aracı teklifinde adetler bağlı şirket satırından
 * okunur (sevkiyat fizikseldir ve şirket tarafındadır); satırlar sıra
 * numarasıyla, bağ yoksa ürün adıyla eşleşir.
 */
function adetFarkiTutari(t, sat, h) {
  const sirketId = t.katman === 'ARACI' ? t.kaynak_teklif_id : t.id;
  if (!sirketId) return 0;
  const adetler = satirAdetleri(sirketId);
  let fark = 0;
  if (t.katman !== 'ARACI') {
    sat.forEach((r, i) => {
      const a = adetler.get(r.id);
      if (!a || Math.abs(a.efektif - a.adet) < 1e-9) return;
      fark += (a.efektif - a.adet) * sayi((h.satirlar[i] || {}).birimFiyatUSD);
    });
    return fark;
  }
  const siraya = new Map(), ada = new Map();
  for (const a of adetler.values()) {
    siraya.set(a.sira, a);
    if (!ada.has(String(a.urun_adi))) ada.set(String(a.urun_adi), a);
  }
  sat.forEach((r, i) => {
    const a = siraya.get(r.sira) || ada.get(String(r.urun_adi));
    if (!a) return;
    const adet = sayi(r.adet);
    const efektif = Math.max(adet - a.kapatilan, a.sevk);
    if (Math.abs(efektif - adet) < 1e-9) return;
    fark += (efektif - adet) * sayi((h.satirlar[i] || {}).birimFiyatUSD);
  });
  return fark;
}

/**
 * Sipariş tutarı düştüğünde fazla dağıtılmış tahsilatı çözer; çözülen para
 * dağıtılmamış kalır ve müşterinin avansı olur. En yeni dağıtımdan başlanır.
 * Ne çözüldüğü kaydedilir ki sevkiyat silinirse geri yazılabilsin.
 */
function fazlaDagitimiCoz(teklif, sevkiyatId) {
  const d = db();
  const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
  const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
  const tutar = teklifTutari(teklif, satirStmt, kaynakStmt);
  const dagitimlar = d.prepare(`
    SELECT td.id, td.tahsilat_id, td.tutar FROM tahsilat_dagitim td
      JOIN tahsilat th ON th.id = td.tahsilat_id
     WHERE td.teklif_id = ? ORDER BY th.tarih DESC, td.id DESC`).all(teklif.id);
  const dagitilan = dagitimlar.reduce((a, x) => a + sayi(x.tutar), 0);
  let fazla = Math.round((dagitilan - tutar) * 100) / 100;
  if (fazla <= 0.005) return 0;

  let cozulen = 0;
  for (const x of dagitimlar) {
    if (fazla <= 0.005) break;
    const dus = Math.min(sayi(x.tutar), fazla);
    if (dus >= sayi(x.tutar) - 0.005) d.prepare('DELETE FROM tahsilat_dagitim WHERE id=?').run(x.id);
    else d.prepare('UPDATE tahsilat_dagitim SET tutar = tutar - ? WHERE id=?').run(dus, x.id);
    d.prepare('INSERT INTO kapanis_dagitim (sevkiyat_id,tahsilat_id,teklif_id,tutar) VALUES (?,?,?,?)')
      .run(sevkiyatId, x.tahsilat_id, teklif.id, dus);
    fazla = Math.round((fazla - dus) * 100) / 100;
    cozulen += dus;
  }
  return Math.round(cozulen * 100) / 100;
}

/**
 * Sevkiyata giren siparişlerin gelmeyen adetlerini kapatır. Kapanan adetler
 * sevkiyata bağlanır; sipariş tutarı faturalanacak adede iner ve fazla
 * ödenmiş para avansa döner. Aracı kopyası aynı adetlerle, kendi fiyatı ve
 * kendi tahsilatıyla düzelir.
 *
 * Dönen özet yalnız şirket katmanını içerir: sevkiyatı şirket tarafı açar
 * ve aracı rakamı bu cevaba karışmamalı.
 */
function eksikleriKapat(sevkiyatId, teklifler, onceki, kullanici) {
  const d = db();
  const sv = d.prepare('SELECT sevkiyat_no FROM sevkiyat WHERE id=?').get(sevkiyatId);
  const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
  const siraliStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
  const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
  const araciStmt = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`);
  const ekle = d.prepare(`INSERT INTO sevkiyat_kapanis (sevkiyat_id,teklif_id,teklif_satiri_id,adet,kaydeden)
    VALUES (?,?,?,?,?)`);

  const ozet = { kalemler: [], teklifler: [] };
  for (const t of teklifler) {
    const sat = siraliStmt.all(t.id);
    const h = hesapla(satirlariCevir(sat), teklifParametresi(t));
    const fiyat = new Map(sat.map((r, i) => [r.id, sayi((h.satirlar[i] || {}).birimFiyatUSD)]));

    let adetToplam = 0, kalemSayisi = 0;
    for (const a of satirAdetleri(t.id).values()) {
      const acik = a.adet - a.kapatilan - a.sevk;
      if (acik <= 1e-9) continue;
      ekle.run(sevkiyatId, t.id, a.id, acik, kullanici.kod);
      adetToplam += acik; kalemSayisi++;
      ozet.kalemler.push({ teklif_id: t.id, teklif_no: t.teklif_no, teklif_satiri_id: a.id,
        urun_adi: a.urun_adi, adet: acik, birim_fiyat_usd: Math.round(fiyat.get(a.id) * 100) / 100 });
    }

    const avans = fazlaDagitimiCoz(t, sevkiyatId);
    const sonraki = teklifTutari(t, satirStmt, kaynakStmt);
    const kayit = { id: t.id, teklif_no: t.teklif_no, kalem_sayisi: kalemSayisi, adet: adetToplam,
      onceki: onceki.get(t.id) ?? sonraki, sonraki, avansa_donen: avans };
    ozet.teklifler.push(kayit);

    if (kalemSayisi || Math.abs(kayit.onceki - sonraki) > 0.005) {
      aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: t.id, katman: 'SIRKET',
        tip: 'Sevkiyatla kapatıldı',
        notlar: `${sv.sevkiyat_no} · ${kalemSayisi} kalem, ${sayi(adetToplam)} adet eksik kapatıldı · `
          + `tutar $${kayit.onceki.toFixed(2)} → $${sonraki.toFixed(2)}`
          + (avans > 0 ? ` · $${avans.toFixed(2)} avansa döndü` : ''),
        kullanici: kullanici.kod });
    }

    // Aracı kopyası: aynı fiziksel adetler, kendi fiyatı ve kendi tahsilatı
    const a = araciStmt.get(t.id);
    if (a) {
      const aOnce = onceki.get('A' + a.id);
      const aAvans = fazlaDagitimiCoz(a, sevkiyatId);
      const aSonra = teklifTutari(a, satirStmt, kaynakStmt);
      if (kalemSayisi || (aOnce != null && Math.abs(aOnce - aSonra) > 0.005)) {
        aktiviteYaz({ musteri_id: a.musteri_id, teklif_id: a.id, katman: 'ARACI',
          tip: 'Sevkiyatla kapatıldı',
          notlar: `${sv.sevkiyat_no} · ${kalemSayisi} kalem, ${sayi(adetToplam)} adet eksik kapatıldı · `
            + `tutar $${(aOnce ?? aSonra).toFixed(2)} → $${aSonra.toFixed(2)}`
            + (aAvans > 0 ? ` · $${aAvans.toFixed(2)} avansa döndü` : ''),
          kullanici: kullanici.kod });
      }
    }
  }
  return ozet;
}

/**
 * Sevkiyatın kapanışını geri alır: çözülen tahsilat dağıtımı eski yerine
 * yazılır, kapanış kayıtları silinir. Arada o para başka bir siparişe
 * dağıtıldıysa ancak boşta kalan kadarı geri yazılabilir; eksik kalan
 * kısım uyarı olarak döner.
 */
function kapanisiGeriAl(sevkiyatId, kullanici, sessiz = false) {
  const d = db();
  const uyarilar = [];
  const cozulenler = d.prepare('SELECT * FROM kapanis_dagitim WHERE sevkiyat_id=? ORDER BY id').all(sevkiyatId);
  for (const c of cozulenler) {
    const th = d.prepare('SELECT * FROM tahsilat WHERE id=?').get(c.tahsilat_id);
    if (!th) continue;
    const dagitilan = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE tahsilat_id=?')
      .get(c.tahsilat_id).v;
    const bosta = Math.max(sayi(th.tutar) - sayi(dagitilan), 0);
    const geri = Math.min(sayi(c.tutar), bosta);
    if (geri > 0.005) {
      const mevcut = d.prepare('SELECT id FROM tahsilat_dagitim WHERE tahsilat_id=? AND teklif_id=?')
        .get(c.tahsilat_id, c.teklif_id);
      if (mevcut) d.prepare('UPDATE tahsilat_dagitim SET tutar = tutar + ? WHERE id=?').run(geri, mevcut.id);
      else d.prepare('INSERT INTO tahsilat_dagitim (tahsilat_id,teklif_id,tutar) VALUES (?,?,?)')
        .run(c.tahsilat_id, c.teklif_id, geri);
    }
    if (geri < sayi(c.tutar) - 0.005) {
      const t = d.prepare('SELECT teklif_no, katman FROM teklif WHERE id=?').get(c.teklif_id);
      uyarilar.push({ katman: t ? t.katman : 'SIRKET', teklif_no: t ? t.teklif_no : '?',
        tutar: Math.round((sayi(c.tutar) - geri) * 100) / 100 });
    }
  }
  const kapanan = d.prepare('SELECT DISTINCT teklif_id FROM sevkiyat_kapanis WHERE sevkiyat_id=?').all(sevkiyatId);
  d.prepare('DELETE FROM kapanis_dagitim WHERE sevkiyat_id=?').run(sevkiyatId);
  d.prepare('DELETE FROM sevkiyat_kapanis WHERE sevkiyat_id=?').run(sevkiyatId);
  const sv = d.prepare('SELECT sevkiyat_no FROM sevkiyat WHERE id=?').get(sevkiyatId);
  for (const k of sessiz ? [] : kapanan) {
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(k.teklif_id);
    if (!t) continue;
    aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: t.id, katman: t.katman,
      tip: 'Kapanış geri alındı', notlar: `${sv ? sv.sevkiyat_no : 'sevkiyat'} kaldırıldı; eksik adetler yeniden açık`,
      kullanici: kullanici ? kullanici.kod : 'sistem' });
  }
  return uyarilar;
}

/**
 * Kapanış yapmış bir sevkiyatın kalemleri sonradan düzenlenirse kapanan
 * adetler yeniden hesaplanır. Aksi halde gönderi azaltıldığında sipariş
 * eski adetten faturalanmaya devam ederdi. Tutar düşerse fazla ödeme yine
 * avansa döner; tutar artarsa avans kendiliğinden geri dağıtılmaz, bunu
 * kullanıcı tahsilat ekranından yapar.
 */
function kapanisiTazele(sevkiyatId) {
  const d = db();
  const siparisler = d.prepare('SELECT DISTINCT teklif_id FROM sevkiyat_kapanis WHERE sevkiyat_id=?').all(sevkiyatId);
  if (!siparisler.length) return;
  const digerStmt = d.prepare(`
    SELECT COALESCE(SUM(k.adet),0) v FROM sevkiyat_kapanis k JOIN sevkiyat sv ON sv.id = k.sevkiyat_id
     WHERE k.teklif_satiri_id = ? AND k.sevkiyat_id <> ? AND sv.durum <> 'İptal'`);
  const buStmt = d.prepare('SELECT id FROM sevkiyat_kapanis WHERE sevkiyat_id=? AND teklif_satiri_id=?');
  const araciStmt = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`);
  for (const { teklif_id } of siparisler) {
    for (const a of satirAdetleri(teklif_id).values()) {
      const acik = Math.max(a.adet - sayi(digerStmt.get(a.id, sevkiyatId).v) - a.sevk, 0);
      const mevcut = buStmt.get(sevkiyatId, a.id);
      if (acik > 1e-9) {
        if (mevcut) d.prepare('UPDATE sevkiyat_kapanis SET adet=? WHERE id=?').run(acik, mevcut.id);
        else d.prepare('INSERT INTO sevkiyat_kapanis (sevkiyat_id,teklif_id,teklif_satiri_id,adet) VALUES (?,?,?,?)')
          .run(sevkiyatId, teklif_id, a.id, acik);
      } else if (mevcut) {
        d.prepare('DELETE FROM sevkiyat_kapanis WHERE id=?').run(mevcut.id);
      }
    }
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(teklif_id);
    if (t) fazlaDagitimiCoz(t, sevkiyatId);
    const a = araciStmt.get(teklif_id);
    if (a) fazlaDagitimiCoz(a, sevkiyatId);
  }
}

/* ── SEVKİYAT YARDIMCILARI ──────────────────────────────────────────── */
function sevkiyatNoUret(sirketId, katman) {
  const d = db();
  const s = d.prepare('SELECT teklif_onek FROM sirket WHERE id=?').get(sirketId);
  const onek = ((s && s.teklif_onek) || 'PI') + (katman === 'ARACI' ? '-A' : '');
  const yil = new Date().getFullYear();
  const son = d.prepare(
    `SELECT sevkiyat_no FROM sevkiyat WHERE sevkiyat_no LIKE ? ORDER BY id DESC LIMIT 1`,
  ).get(`${onek}-SEV-${yil}-%`);
  let n = 1;
  if (son) { const m = String(son.sevkiyat_no).match(/-(\d+)$/); if (m) n = Number(m[1]) + 1; }
  return `${onek}-SEV-${yil}-${String(n).padStart(4, '0')}`;
}

/**
 * Kalemleri id'leri koruyarak günceller. Sil-yeniden-yaz yapılırsa koli
 * içerikleri de birlikte silinirdi; koli detayı kalemin id'sine bağlıdır.
 */
function satirlariTazele(sevkiyatId, satirlar) {
  const d = db();
  const mevcut = new Set(d.prepare(
    'SELECT id FROM sevkiyat_satiri WHERE sevkiyat_id=?').all(sevkiyatId).map((r) => r.id));
  const kalan = new Set();

  const guncelle = d.prepare(`
    UPDATE sevkiyat_satiri SET sira=?, barkod=?, urun_adi=?, firma=?, mensei=?,
      etken_madde=?, birim_fiyat_usd=?, siparis_adet=?, sevk_adet=?, koli_no=?,
      koli_adedi=?, koli_basina_adet=?, brut_agirlik=?, net_agirlik=?, olculer=?,
      parti_no=?, miad=?, notlar=?
     WHERE id=? AND sevkiyat_id=?`);

  satirlar.forEach((r, i) => {
    const id = Number(r.id);
    if (id && mevcut.has(id)) {
      guncelle.run(i + 1, metin(r.barkod), r.urun_adi || '(isimsiz)', metin(r.firma),
        metin(r.mensei), metin(r.etken_madde), sayi(r.birim_fiyat_usd),
        sayi(r.siparis_adet), sayi(r.sevk_adet), metin(r.koli_no), sayi(r.koli_adedi),
        sayi(r.koli_basina_adet), sayi(r.brut_agirlik), sayi(r.net_agirlik),
        metin(r.olculer), metin(r.parti_no), metin(r.miad), metin(r.notlar), id, sevkiyatId);
      kalan.add(id);
    } else {
      satirlariYaz(sevkiyatId, [r], i + 1);
    }
  });

  const sil = d.prepare('DELETE FROM sevkiyat_satiri WHERE id=?');
  for (const id of mevcut) if (!kalan.has(id)) sil.run(id);
}

function satirlariYaz(sevkiyatId, satirlar, sira0 = null) {
  const ins = db().prepare(`
    INSERT INTO sevkiyat_satiri (sevkiyat_id,teklif_id,teklif_satiri_id,sira,
      barkod,urun_adi,firma,mensei,etken_madde,birim_fiyat_usd,
      siparis_adet,sevk_adet,koli_no,koli_adedi,koli_basina_adet,
      brut_agirlik,net_agirlik,olculer,parti_no,miad,notlar)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  satirlar.forEach((r, i) => {
    ins.run(sevkiyatId, Number(r.teklif_id), r.teklif_satiri_id ?? null, sira0 ?? (i + 1),
      metin(r.barkod), r.urun_adi || '(isimsiz)', metin(r.firma), metin(r.mensei),
      metin(r.etken_madde), sayi(r.birim_fiyat_usd),
      sayi(r.siparis_adet), sayi(r.sevk_adet),
      metin(r.koli_no), sayi(r.koli_adedi), sayi(r.koli_basina_adet),
      sayi(r.brut_agirlik), sayi(r.net_agirlik), metin(r.olculer),
      metin(r.parti_no), metin(r.miad), metin(r.notlar));
  });
}

/**
 * Sevkiyat giderlerini, o sevkiyattaki kalemlerin değerine göre tekliflere
 * dağıtır. Bir gönderi iki siparişi taşıyorsa navlun da payına göre bölünür.
 */
function giderleriDagit(sevkiyatId, kullanici = null) {
  const d = db();
  const sv = d.prepare('SELECT * FROM sevkiyat WHERE id=?').get(sevkiyatId);
  if (!sv) return;
  const teklifler = d.prepare(
    'SELECT DISTINCT teklif_id FROM sevkiyat_satiri WHERE sevkiyat_id=?').all(sevkiyatId);
  for (const t of teklifler) {
    navlunuTazele(t.teklif_id);
    teklifDurumunuTazele(t.teklif_id, kullanici);
  }
}

/**
 * Teklifin sevk durumunu, bağlı sevkiyatlardan yeniden belirler.
 *   hiç sevk yok      -> Onaylandı  (daha önce sevk durumundaysa geri alınır)
 *   kısmen sevk       -> Kısmi Sevk
 *   tamamı sevk       -> Sevk Edildi
 * Tahsil Edildi, Kapandı ve Kaybedildi durumlarına dokunulmaz; bunlar
 * kullanıcının kararıdır ve sevkiyat tarafından ezilmez.
 */
function teklifDurumunuTazele(teklifId, kullanici = null) {
  const d = db();
  const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(teklifId);
  if (!t || KILITLI_DURUMLAR.includes(t.durum)) return;

  /* Sipariş adedi yerine faturalanacak adet: eksikleri kapatılan sipariş
     gönderilen kadarıyla tamamlanmış sayılır. */
  const siparis = t.katman === 'SIRKET'
    ? [...satirAdetleri(teklifId).values()].reduce((a, x) => a + x.efektif, 0)
    : d.prepare('SELECT COALESCE(SUM(adet),0) v FROM teklif_satiri WHERE teklif_id=?').get(teklifId).v;
  /* Yalnız yola çıkmış gönderi sevk sayılır. "Hazırlanıyor" gönderide mal
     paketlenmiştir ama depodan çıkmamıştır; sipariş "Sevk Edildi" olmaz. */
  const sevk = d.prepare(`
    SELECT COALESCE(SUM(ss.sevk_adet),0) v
      FROM sevkiyat_satiri ss JOIN sevkiyat sv ON sv.id = ss.sevkiyat_id
     WHERE ss.teklif_id = ? AND sv.durum IN ('Yolda','Teslim Edildi')`).get(teklifId).v;

  let yeni;
  if (sevk <= 0) {
    // Sevkiyat kalmadıysa yalnızca sevk durumlarından geri dönülür
    yeni = ['Kısmi Sevk', 'Sevk Edildi'].includes(t.durum) ? 'Onaylandı' : t.durum;
  } else if (siparis > 0 && sevk + 1e-9 >= siparis) {
    yeni = 'Sevk Edildi';
  } else {
    yeni = 'Kısmi Sevk';
  }

  if (yeni === t.durum) return;
  d.prepare(`UPDATE teklif SET durum=?, guncelleme=datetime('now') WHERE id=?`).run(yeni, teklifId);
  aktiviteYaz({
    musteri_id: t.musteri_id, teklif_id: teklifId, katman: t.katman,
    tip: 'Durum: ' + yeni,
    notlar: `sevkiyattan otomatik · ${sayi(sevk)} / ${sayi(siparis)} adet`,
    kullanici: kullanici || 'sistem',
  });
  // Sevkiyat fizikseldir: aracı kopyası da aynı sevk durumuna geçer
  if (t.katman === 'SIRKET') {
    araciDurumunuEsitle(teklifId, yeni, kullanici ? { kod: kullanici } : null, `sevkiyat · ${sayi(sevk)} / ${sayi(siparis)} adet`);
  }
}

/** Bir teklifin gerçekleşen navlununu, bağlı tüm sevkiyatlardan yeniden hesaplar. */
function navlunuTazele(teklifId) {
  const d = db();
  const sevkiyatlar = d.prepare(`
    SELECT sv.id, sv.gercek_navlun, sv.gumruk_gideri, sv.sertifika_gideri, sv.diger_gider
      FROM sevkiyat sv
     WHERE sv.durum <> 'İptal'
       AND EXISTS (SELECT 1 FROM sevkiyat_satiri x WHERE x.sevkiyat_id = sv.id AND x.teklif_id = ?)`)
    .all(teklifId);

  /* Sevkiyatlarda hiç gider girilmemişse teklifteki değer korunur. Boş
     sevkiyat "gerçek navlun 0" sayılınca bir siparişteki 2.000 $
     silinmişti (13.10.2026). Gider girildiğinde sevkiyattaki esas olur. */
  const girilen = sevkiyatlar.some((sv) => (sayi(sv.gercek_navlun) + sayi(sv.gumruk_gideri)
    + sayi(sv.sertifika_gideri) + sayi(sv.diger_gider)) > 0);
  if (!girilen) return;

  let navlun = 0;
  for (const sv of sevkiyatlar) {
    const toplam = d.prepare(
      'SELECT COALESCE(SUM(sevk_adet * birim_fiyat_usd),0) v FROM sevkiyat_satiri WHERE sevkiyat_id=?')
      .get(sv.id).v;
    const bu = d.prepare(
      'SELECT COALESCE(SUM(sevk_adet * birim_fiyat_usd),0) v FROM sevkiyat_satiri WHERE sevkiyat_id=? AND teklif_id=?')
      .get(sv.id, teklifId).v;
    const pay = toplam > 0 ? bu / toplam : 0;
    navlun += (sayi(sv.gercek_navlun) + sayi(sv.gumruk_gideri)
             + sayi(sv.sertifika_gideri) + sayi(sv.diger_gider)) * pay;
  }
  d.prepare('UPDATE teklif SET navlun_gercek=? WHERE id=?').run(navlun, teklifId);
}

/* Kullanıcının tanıdığı makine adı; yoksa ağ adına düşer. */
const MAKINE_ADI = (() => {
  try { return execSync('scutil --get ComputerName', { encoding: 'utf8' }).trim() || hostname(); }
  catch { return hostname(); }
})();

/* Personelin tarayıcıya yazacağı sabit adres. IP DHCP ile değişir, ad
   değişmez; personele IP vermek bir sabah çalışmayan adres vermek demektir. */
const YEREL_AD = (() => {
  try {
    const ad = execSync('scutil --get LocalHostName', { encoding: 'utf8' }).trim();
    return ad ? `${ad}.local` : hostname();
  } catch { return hostname(); }
})();

/** Sunucunun kimliği: hangi makine, hangi veritabanı, ne kadar kayıt. */
function sunucuKimligi() {
  const d = db();
  let teklif = 0;
  try { teklif = d.prepare('SELECT COUNT(*) c FROM teklif').get().c; } catch { /* yok */ }
  return {
    makine: MAKINE_ADI,
    yerel_ad: YEREL_AD,
    port: Number(process.env.VORTEX_PORT || 7311),
    // Tailscale adresi varsa ofis dışından da bağlanılabilir
    uzak_ip: (() => {
      for (const liste of Object.values(networkInterfaces())) {
        for (const a of liste || []) {
          if (a.family === 'IPv4' && !a.internal && a.address.startsWith('100.')) return a.address;
        }
      }
      return null;
    })(),
    veritabani: DB_YOLU,
    teklif_sayisi: teklif,
    son_hareket: (() => {
      try { return d.prepare('SELECT MAX(tarih) t FROM aktivite').get().t; } catch { return null; }
    })(),
  };
}

/**
 * Siparişin ticari alanlarının satır satır dökümü. Değişiklik denetimi
 * bunun üzerinden yapılır: neyin neye döndüğü kayda geçsin diye.
 */
function ticariDurum(teklifId) {
  const d = db();
  const t = d.prepare(`SELECT kur_snapshot, navlun_yansitilan, sevkiyat_gideri_usd,
    global_marj_yuzde FROM teklif WHERE id=?`).get(teklifId) || {};
  const satir = new Map();
  for (const r of d.prepare(`SELECT id, sira, urun_adi, adet, marj_yuzde, elle_fiyat_usd,
      elle_maliyet_usd FROM teklif_satiri WHERE teklif_id=?`).all(teklifId)) {
    satir.set(r.sira, r);
  }
  return { baslik: t, satir };
}

/**
 * İki durum arasındaki ticari farklar. Not, adres, teslim şekli gibi
 * alanlar burada yoktur; onlar serbestçe düzeltilebilmeli.
 */
export function ticariFarklar(onceki, sonraki) {
  const f = [];
  const b = ['kur_snapshot', 'navlun_yansitilan', 'sevkiyat_gideri_usd', 'global_marj_yuzde'];
  const ad = { kur_snapshot: 'Kur', navlun_yansitilan: 'Navlun',
    sevkiyat_gideri_usd: 'Sevkiyat gideri', global_marj_yuzde: 'Genel marj' };
  for (const k of b) {
    const x = sayi(onceki.baslik[k]), y = sayi(sonraki.baslik[k]);
    if (Math.abs(x - y) > 0.0001) f.push({ tip: ad[k], eski: x, yeni: y });
  }
  for (const [sira, r] of onceki.satir) {
    const y = sonraki.satir.get(sira);
    if (!y) { f.push({ tip: 'Kalem silindi', urun: r.urun_adi }); continue; }
    if (Math.abs(sayi(r.adet) - sayi(y.adet)) > 0.0001) {
      f.push({ tip: 'Adet', urun: r.urun_adi, eski: sayi(r.adet), yeni: sayi(y.adet) });
    }
    const ef = r.elle_fiyat_usd, yf = y.elle_fiyat_usd;
    if ((ef == null) !== (yf == null) || (ef != null && Math.abs(sayi(ef) - sayi(yf)) > 0.005)) {
      f.push({ tip: 'Fiyat', urun: r.urun_adi, eski: ef == null ? null : sayi(ef),
        yeni: yf == null ? null : sayi(yf) });
    }
    if (Math.abs(sayi(r.marj_yuzde) - sayi(y.marj_yuzde)) > 0.01) {
      f.push({ tip: 'Marj', urun: r.urun_adi, eski: sayi(r.marj_yuzde), yeni: sayi(y.marj_yuzde) });
    }
    const em = r.elle_maliyet_usd, ym = y.elle_maliyet_usd;
    if ((em == null) !== (ym == null) || (em != null && Math.abs(sayi(em) - sayi(ym)) > 0.0001)) {
      f.push({ tip: 'Maliyet', urun: r.urun_adi, eski: em == null ? null : sayi(em),
        yeni: ym == null ? null : sayi(ym) });
    }
  }
  for (const [sira, y] of sonraki.satir) {
    if (!onceki.satir.has(sira)) f.push({ tip: 'Kalem eklendi', urun: y.urun_adi });
  }
  return f;
}

/** Farkı okunur tek satıra çevirir; hareket kaydına bu yazılır. */
function farkMetni(f) {
  const g = (v) => (v === null || v === undefined ? 'yok' : String(v));
  if (f.urun && f.eski !== undefined) return `${f.tip} · ${f.urun}: ${g(f.eski)} → ${g(f.yeni)}`;
  if (f.urun) return `${f.tip} · ${f.urun}`;
  return `${f.tip}: ${g(f.eski)} → ${g(f.yeni)}`;
}

/**
 * Teklifin ticari içeriğinin parmak izi: kalemler, adetler, fiyatlar, marj,
 * kur ve navlun. Revizyon sayacı bu ize bakarak artar; durum düğmesine
 * basmak revizyon sayılmaz, çünkü Gönderildi-Revize-Onaylandı dizisi tek
 * hamlede tıklanıyor ve sayaç anlamsız yere şişerdi.
 */
function icerikOzeti(teklifId) {
  const d = db();
  const t = d.prepare(`SELECT kur_snapshot, navlun_yansitilan, sevkiyat_gideri_usd,
    global_marj_yuzde FROM teklif WHERE id=?`).get(teklifId);
  const sat = d.prepare(`SELECT urun_adi, adet, marj_yuzde, elle_fiyat_usd, elle_maliyet_usd,
    depocu_fiyati_tl, indirimli_depocu_fiyati_tl FROM teklif_satiri
     WHERE teklif_id=? ORDER BY urun_adi, id`).all(teklifId);
  const parca = [
    sayi(t && t.kur_snapshot), sayi(t && t.navlun_yansitilan),
    sayi(t && t.sevkiyat_gideri_usd), sayi(t && t.global_marj_yuzde),
    ...sat.map((r) => [r.urun_adi, sayi(r.adet), sayi(r.marj_yuzde),
      r.elle_fiyat_usd ?? '', r.elle_maliyet_usd ?? '',
      sayi(r.indirimli_depocu_fiyati_tl ?? r.depocu_fiyati_tl)].join('|')),
  ];
  return sha(parca.join('~'));
}

/** "40 KG", "33,5", "27.5" gibi yazımları sayıya çevirir. */
function agirlikOku(v) {
  if (v === null || v === undefined || v === '') return null;
  const t = String(v).replace(/\s/g, '').replace(/kg/gi, '').replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const usdMetin = (v) => '$ ' + (Number(v) || 0).toLocaleString('tr-TR',
  { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* Hatalı giriş sayacı, adres bazında. Bellekte tutulur; sunucu yeniden
   başlarsa sıfırlanır, bu kabul edilebilir. */
const girisDenemeleri = new Map();
setInterval(() => {
  const sinir = Date.now() - 15 * 60 * 1000;
  for (const [k, v] of girisDenemeleri) if (v.bekleyisSonu < sinir) girisDenemeleri.delete(k);
}, 5 * 60 * 1000).unref?.();

/**
 * Bir katmandaki siparişlerin fiili durumu. Aşama veriden hesaplanır:
 * tedarik kayıtları ve sevk adetleri. Hem sipariş paneli hem gösterge
 * paneli aynı hesabı kullanır, iki ekran farklı rakam göstermesin.
 */
function siparisleriHesapla(katman, pazar = 'IHRACAT') {
  const d = db();

    const teklifler = d.prepare(`
      SELECT t.*, m.unvan musteri_unvan, m.ulke musteri_ulke,
             s.kod sirket_kod, s.ticari_ad sirket_ad, s.renk sirket_renk
        FROM teklif t
        LEFT JOIN musteri m ON m.id = t.musteri_id
        JOIN sirket s ON s.id = t.sirket_id
       WHERE t.katman = ? AND ${pazarKosulu('t')}
         AND t.durum IN (${SIPARIS_DURUMLARI.map(() => '?').join(',')})
       ORDER BY COALESCE(t.siparis_tarihi, t.tarih) DESC, t.id DESC`)
      .all(katman, pazar, ...SIPARIS_DURUMLARI);

    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const odenenStmt = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?');
    const gerekliStmt = d.prepare('SELECT COALESCE(SUM(adet),0) v, COUNT(*) n FROM teklif_satiri WHERE teklif_id=?');
    const tedarikStmt = d.prepare('SELECT COALESCE(SUM(adet),0) v FROM tedarik WHERE teklif_id=?');
    /* İptal edilen gönderi sayılmaz. Yola çıkan (Yolda, Teslim Edildi) ile
       paketlenen ama depodan çıkmayan (Hazırlanıyor) ayrı tutulur. */
    const sevkStmt = d.prepare(`SELECT
        COALESCE(SUM(CASE WHEN sv.durum IN ('Yolda','Teslim Edildi') THEN ss.sevk_adet ELSE 0 END),0) v,
        COALESCE(SUM(CASE WHEN sv.durum = 'Hazırlanıyor' THEN ss.sevk_adet ELSE 0 END),0) paket,
        COUNT(DISTINCT ss.sevkiyat_id) n
      FROM sevkiyat_satiri ss JOIN sevkiyat sv ON sv.id = ss.sevkiyat_id
     WHERE ss.teklif_id=? AND sv.durum <> 'İptal'`);
    const sevkTarihStmt = d.prepare(SON_SEVK_SQL);
    const bugun = yerelGun();

    return teklifler.map((t) => {
      const g = gerekliStmt.get(t.id);
      /* Tedarik ve sevkiyat fizikseldir, şirket siparişinde tutulur. Aracı
         siparişi bu bilgileri bağlı olduğu şirket siparişinden okur; aracı
         tarafında ayrıca tedarike aktarmak gerekmez. */
      const fiziksel = t.katman === 'ARACI' && t.kaynak_teklif_id
        ? kaynakStmt.get(t.kaynak_teklif_id) || t : t;
      // Kapatılan eksik gerekli adetten düşer, fazla gönderilen eklenir
      const fizAdet = fiziksel.katman === 'SIRKET' ? [...satirAdetleri(fiziksel.id).values()] : null;
      const gerekli = fizAdet ? fizAdet.reduce((a, x) => a + x.efektif, 0) : sayi(g.v);
      // Sipariş adedini aşan gönderim (faturalanır); tedarik ihtiyacıyla farkı açıklar
      const fazla = fizAdet ? fizAdet.reduce((a, x) => a + Math.max(x.sevk - (x.adet - x.kapatilan), 0), 0) : 0;
      const tedarik = sayi(tedarikStmt.get(fiziksel.id).v);
      const sv = sevkStmt.get(fiziksel.id);
      const sevk = sayi(sv.v);
      const paketlenen = sayi(sv.paket);
      const tutar = teklifTutari(t, satirStmt, kaynakStmt);
      const odenen = sayi(odenenStmt.get(t.id).v);
      const bakiye = Math.round((tutar - odenen) * 100) / 100;

      // Aşama sırası önemli: en ileri durum kazanır
      /* Aşama sırası: en ileri durum kazanır. "Yeni sipariş" artık
         "tedarike aktarılmayı bekliyor" demektir; aktarıldığı anda
         henüz mal gelmemiş olsa da Tedarikte sayılır. */
      let asama = 'yeni';
      if (t.durum === 'Kapandı' || t.durum === 'Tahsil Edildi') asama = 'kapandi';
      else if (gerekli > 0 && sevk >= gerekli - 0.0001) asama = 'sevk';
      else if (sevk > 0) asama = 'kismi';
      else if (paketlenen > 0 || (gerekli > 0 && tedarik >= gerekli - 0.0001)) asama = 'hazir';
      else if (fiziksel.tedarike_aktarim || tedarik > 0) asama = 'tedarikte';

      return {
        id: t.id,
        teklif_no: t.teklif_no,
        revizyon_no: sayi(t.revizyon_no),
        durum: t.durum,
        katman: t.katman,
        tarih: t.tarih,
        siparis_tarihi: t.siparis_tarihi || t.tarih,
        tedarike_aktarim: fiziksel.tedarike_aktarim,
        tedarike_aktaran: fiziksel.tedarike_aktaran,
        // Aracı siparişinde tedarik şirket tarafında yönetilir; arayüz aktarma düğmesi göstermez
        tedarik_sirketten: fiziksel !== t,
        sirket_teklif_no: fiziksel !== t ? fiziksel.teklif_no : null,
        musteri_id: t.musteri_id,
        musteri_unvan: t.musteri_unvan,
        musteri_ulke: t.musteri_ulke,
        sirket_kod: t.sirket_kod,
        sirket_ad: t.sirket_ad,
        sirket_renk: t.sirket_renk,
        kalem_sayisi: g.n,
        gerekli,
        tedarik,
        sevk,
        paketlenen,
        fazla,
        para_birimi: t.para_birimi || 'USD',
        usd_paritesi: sayi(t.usd_paritesi) || 1,
        sevkiyat_sayisi: sv.n,
        kapanis_notu: t.kapanis_notu || null,
        kontrol_bekleyen: katman === 'ARACI'
          ? d.prepare('SELECT COUNT(*) n FROM araci_senkron WHERE araci_teklif_id=? AND goruldu=0').get(t.id).n : 0,
        tedarik_orani: gerekli > 0 ? Math.min((tedarik / gerekli) * 100, 100) : 0,
        sevk_orani: gerekli > 0 ? Math.min((sevk / gerekli) * 100, 100) : 0,
        tutar,
        odenen,
        bakiye,
        ...vadeDurumu(t, bakiye, bugun, sevkTarihStmt),
        asama,
        asama_ad: SIPARIS_ASAMALARI[asama].ad,
        asama_renk: SIPARIS_ASAMALARI[asama].renk,
        /* Takvim günü sayılır. Saat farkını yuvarlamak dün açılmış siparişe
           "2 gün önce" dedirtiyordu ve aynı satırdaki vade gününü yalanlıyordu. */
        gun: Math.max(0, gunFarki(String(t.siparis_tarihi || t.tarih).slice(0, 10), bugun)),
      };
    });
  }

/* ── TEDARİK ────────────────────────────────────────────────────────────
   Onaylanan siparişin kalemleri tedarikçilerden toplanır. Panel iç ekrandır:
   tedarikçi kimliği hiçbir dış belgeye çıkmaz.

   TEDARIK rolü sınırlı personeldir. Yalnız kendisine atanan siparişleri
   görür ve yalnız tedarik adedi girer; fiyat, maliyet, marj, tahsilat
   alanları ona hiç gönderilmez. Yetki sunucuda kesilir, ekranda gizlenmez.
*/

/** Sınırlı rol mü: ticari rakamları hiç görmeyecek kullanıcı. */
const sinirliRol = (rol) => rol === 'TEDARIK';

/** Bir kullanıcının bu teklife erişimi var mı; yoksa 404 ile durur. */
function tedarikErisimi(ctx, teklifId) {
  const d = db();
  const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(teklifId);
  if (!t) hata(404, 'Teklif bulunamadı');

  if (sinirliRol(ctx.kullanici.rol)) {
    const atama = d.prepare(
      'SELECT 1 FROM tedarik_atama WHERE teklif_id=? AND kullanici_id=?')
      .get(teklifId, ctx.kullanici.id);
    if (!atama) hata(404, 'Teklif bulunamadı');
    return t;
  }
  if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
  return t;
}

/**
 * Bir siparişin tedarik durumu. Kalem kalem: gereken adet, tedarikçi
 * bazında gelen adet, eksik ve fazla. Sınırlı rolde ticari alanlar hiç
 * konmaz, gizlenmez; ekrana ulaşan veride yoktur.
 */
/**
 * Tedarik ekranı için satış fiyatları, şirket satırı kimliğine göre.
 * Şirket katmanında şirket fiyatı; aracı katmanında bağlı aracı kopyasındaki
 * fiyat (aracı satırı bağlı şirket satırıyla birebir eşlenir).
 */
function tedarikSatisFiyatlari(sirketTeklifId, katman) {
  const d = db();
  const k = d.prepare('SELECT * FROM teklif WHERE id=?').get(sirketTeklifId);
  const ks = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(k.id);
  const kh = hesapla(satirlariCevir(ks), teklifParametresi(k));
  const fiyat = new Map();
  if (katman !== 'ARACI') {
    ks.forEach((r, i) => fiyat.set(r.id, sayi((kh.satirlar[i] || {}).birimFiyatUSD)));
    return { fiyat, teklif_no: k.teklif_no, katman: 'SIRKET' };
  }
  const a = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(k.id);
  if (!a) return { fiyat, teklif_no: null, katman: 'ARACI' };
  araciSiraOnar(a.id);
  const as = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(a.id);
  const kIndeks = new Map(ks.map((x, i) => [x.id, i]));
  const hizali = as.every((x) => kIndeks.has(x.kaynak_satir_id))
    ? { ...kh, satirlar: as.map((x) => kh.satirlar[kIndeks.get(x.kaynak_satir_id)]) } : kh;
  const ah = hesaplaAraci(hizali, satirlariCevir(as), { ...teklifParametresi(a), araciSevkiyatGideriUSD: a.sevkiyat_gideri_usd });
  as.forEach((r, i) => { if (r.kaynak_satir_id != null) fiyat.set(r.kaynak_satir_id, sayi((ah.satirlar[i] || {}).birimFiyatUSD)); });
  return { fiyat, teklif_no: a.teklif_no, katman: 'ARACI' };
}

function tedarikDurumu(teklifId, rol, katman = 'SIRKET') {
  const d = db();
  const t = d.prepare(`
    SELECT t.*, m.unvan musteri_unvan, s.kod sirket_kod
      FROM teklif t LEFT JOIN musteri m ON m.id=t.musteri_id
      JOIN sirket s ON s.id=t.sirket_id WHERE t.id=?`).get(teklifId);
  if (!t) hata(404, 'Teklif bulunamadı');

  const satirlar = d.prepare(
    'SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(teklifId);
  const kayitlar = d.prepare(`
    SELECT td.*, tc.ad tedarikci_ad FROM tedarik td
      JOIN tedarikci tc ON tc.id = td.tedarikci_id
     WHERE td.teklif_id = ? ORDER BY td.id`).all(teklifId);

  const sinirli = sinirliRol(rol);
  // Satış fiyatı yalnız yetkili role; aracı fiyatı yalnız aracı rolüne
  const satis = sinirli ? null
    : tedarikSatisFiyatlari(teklifId, araciGorur(rol) && katman === 'ARACI' ? 'ARACI' : 'SIRKET');
  /* Sevkiyatla kapatılan eksik artık aranmaz; tedarik listesiyle aynı kural.
     Royal Sante'de kapatılmış Bactrim ve Zitromax detayda hâlâ eksik görünüyordu. */
  const kapanis = t.katman === 'SIRKET' ? satirAdetleri(teklifId) : new Map();
  const kalemler = satirlar.map((r) => {
    const kendi = kayitlar.filter((k) => k.teklif_satiri_id === r.id);
    const gelen = kendi.reduce((a, k) => a + sayi(k.adet), 0);
    const kapatilan = kapanis.has(r.id) ? kapanis.get(r.id).kapatilan : 0;
    const gerekli = Math.max(sayi(r.adet) - kapatilan, 0);
    const kalem = {
      siparis_adet: sayi(r.adet),
      kapatilan,
      id: r.id,
      urun_adi: r.urun_adi,
      firma: r.firma,
      mensei: r.mensei,
      gerekli,
      gelen,
      eksik: Math.max(Math.round((gerekli - gelen) * 1000) / 1000, 0),
      fazla: Math.max(Math.round((gelen - gerekli) * 1000) / 1000, 0),
      tamam: gelen >= gerekli - 0.0001,
      tedarikler: kendi.map((k) => ({
        id: k.id, tedarikci_id: k.tedarikci_id, tedarikci_ad: k.tedarikci_ad,
        adet: sayi(k.adet), tarih: k.tarih, notlar: k.notlar, kaydeden: k.kaydeden,
      })),
    };
    // Ticari alanlar yalnız yetkili role
    if (!sinirli) {
      kalem.birim_fiyat_usd = satis.fiyat.has(r.id) ? Math.round(satis.fiyat.get(r.id) * 10000) / 10000 : 0;
      kalem.barkod = r.barkod;
    }
    return kalem;
  });

  const tedarikciToplam = new Map();
  for (const k of kayitlar) {
    const g = tedarikciToplam.get(k.tedarikci_id)
      || { id: k.tedarikci_id, ad: k.tedarikci_ad, adet: 0, kalem: 0 };
    g.adet += sayi(k.adet); g.kalem++;
    tedarikciToplam.set(k.tedarikci_id, g);
  }

  const gerekliT = kalemler.reduce((a, k) => a + k.gerekli, 0);
  const gelenT = kalemler.reduce((a, k) => a + k.gelen, 0);

  const cikti = {
    teklif: {
      id: t.id, teklif_no: t.teklif_no, tarih: t.tarih, durum: t.durum,
      musteri_unvan: t.musteri_unvan, sirket_kod: t.sirket_kod, katman: t.katman,
    },
    ...(satis ? { satis: { katman: satis.katman, teklif_no: satis.teklif_no } } : {}),
    kalemler,
    tedarikciler: [...tedarikciToplam.values()].sort((a, b) => b.adet - a.adet),
    ozet: {
      kalem_sayisi: kalemler.length,
      tamamlanan: kalemler.filter((k) => k.tamam).length,
      acik: kalemler.filter((k) => !k.tamam).length,
      gerekli: gerekliT,
      gelen: gelenT,
      eksik: kalemler.reduce((a, k) => a + k.eksik, 0),
      fazla: kalemler.reduce((a, k) => a + k.fazla, 0),
      oran: gerekliT > 0 ? Math.min((gelenT / gerekliT) * 100, 100) : 0,
    },
  };
  if (sinirli) delete cikti.teklif.katman;
  return cikti;
}

/** Adı verilen tedarikçiyi bulur, yoksa açar. Excel'de yeni sütun çıkabilir. */
function tedarikciBulVeyaAc(ad) {
  const d = db();
  const temiz = String(ad || '').trim();
  if (!temiz) hata(400, 'Tedarikçi adı boş');
  if (basliktanTedarikci(temiz)) {
    hata(400, `"${temiz}" bir Excel sütun başlığına benziyor; tedarikçi adı olarak açılmadı. Tedarikçi sütunlarını kontrol edin.`);
  }
  const v = d.prepare('SELECT * FROM tedarikci WHERE ad=? COLLATE NOCASE').get(temiz);
  if (v) return v;
  const r = d.prepare('INSERT INTO tedarikci (ad,ad_latin,sira) VALUES (?,?,?)')
    .run(temiz, temiz.toLocaleUpperCase('tr-TR'),
      d.prepare('SELECT COALESCE(MAX(sira),0)+1 s FROM tedarikci').get().s);
  return d.prepare('SELECT * FROM tedarikci WHERE id=?').get(Number(r.lastInsertRowid));
}

/**
 * Tedarik değer raporu: toplanan malın parasal karşılığı ile tahsilatın
 * karşılaştırması. Soru şu: müşteriden aldığımız para, topladığımız malı
 * karşılıyor mu, eksik mi, fazla mı?
 *
 * Tedarik fiziksel olduğu için kayıtlar şirket teklifinin satırlarına bağlıdır.
 * Değer ise istenen katmanın fiyatıyla hesaplanır: şirket katmanında şirket
 * fiyatı, aracı katmanında aracı kopyasındaki fiyat. İki katman asla
 * toplanmaz; her biri kendi fiyatı ve kendi tahsilatıyla ayrı defterdir.
 *
 * Sipariş adedini aşan toplama değere katılmaz (faturalanamaz), ayrıca
 * "fazla toplanan" olarak raporlanır. Navlun mal değerine katılmaz, ayrı
 * sütunda durur.
 */
function tedarikDegerRaporu(katman, tahsilatGorur, pazar = 'IHRACAT') {
  const d = db();
  const yuv = (v) => Math.round(sayi(v) * 100) / 100;

  const siparisler = d.prepare(`
    SELECT t.*, m.unvan musteri_unvan, s.kod sirket_kod, s.renk sirket_renk
      FROM teklif t
      LEFT JOIN musteri m ON m.id = t.musteri_id
      JOIN sirket s ON s.id = t.sirket_id
     WHERE t.katman = 'SIRKET' AND ${pazarKosulu('t')}
       AND t.durum IN (${SIPARIS_DURUMLARI.map(() => '?').join(',')})
       AND (t.tedarike_aktarim IS NOT NULL
            OR EXISTS (SELECT 1 FROM tedarik x WHERE x.teklif_id = t.id))
     ORDER BY COALESCE(t.siparis_tarihi, t.tarih) DESC, t.id DESC`).all(pazar, ...SIPARIS_DURUMLARI);

  const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
  const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
  const araciStmt = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`);
  const toplananStmt = d.prepare('SELECT COALESCE(SUM(adet),0) v FROM tedarik WHERE teklif_satiri_id=?');
  const odenenStmt = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?');
  // Siparişe dağıtılan ödemeler: sipariş bazlı Excel'de tek tek listelenir
  const odemeStmt = d.prepare(`
    SELECT th.tarih, td.tutar, th.tutar toplam_tahsilat, th.yontem, th.referans, th.aciklama
      FROM tahsilat_dagitim td JOIN tahsilat th ON th.id = td.tahsilat_id
     WHERE td.teklif_id = ? ORDER BY th.tarih, th.id`);

  const kalemler = [];
  const kopyasiz = [];

  for (const k of siparisler) {
    const kSat = satirStmt.all(k.id);
    const kHesap = hesapla(satirlariCevir(kSat), teklifParametresi(k));

    // Değerin okunacağı teklif ve satır başına birim fiyat
    let hedef = k;
    let fiyatBul = (i) => sayi((kHesap.satirlar[i] || {}).birimFiyatUSD);

    if (katman === 'ARACI') {
      const a = araciStmt.get(k.id);
      if (!a) { kopyasiz.push(k.teklif_no); continue; }
      const aSat = satirStmt.all(a.id);
      const aHesap = hesaplaAraci(kHesap, satirlariCevir(aSat),
        { ...teklifParametresi(a), araciSevkiyatGideriUSD: a.sevkiyat_gideri_usd });
      /* Satırlar sıra numarasıyla eşleşir, bağ kopmuşsa ürün adıyla.
         Eşleşme yoksa şirket fiyatına DÜŞÜLMEZ: aracı defterine şirket
         rakamı karışırdı. Fiyat sıfır kalır ve satır işaretlenir. */
      const siraya = new Map(), ada = new Map();
      aSat.forEach((r, i) => {
        const f = r.elle_fiyat_usd != null ? sayi(r.elle_fiyat_usd) : sayi((aHesap.satirlar[i] || {}).birimFiyatUSD);
        siraya.set(r.sira, f);
        if (!ada.has(String(r.urun_adi))) ada.set(String(r.urun_adi), f);
      });
      hedef = a;
      fiyatBul = (i) => {
        const ks = kSat[i];
        if (siraya.has(ks.sira)) return siraya.get(ks.sira);
        return ada.get(String(ks.urun_adi)) ?? 0;
      };
    }

    let siparisMal = 0, toplananDeger = 0, siparisAdet = 0, toplananAdet = 0;
    let fazlaAdet = 0, fiyatsizKalem = 0;
    // Faturalanacak adet: sevkiyatla kapanan eksik düşülür, fazla gönderilen eklenir
    const adetler = satirAdetleri(k.id);
    const satirlar = kSat.map((r, i) => {
      const a = adetler.get(r.id);
      const adet = a ? a.efektif : sayi(r.adet);
      const kapatilan = a ? a.kapatilan : 0;
      const toplanan = sayi(toplananStmt.get(r.id).v);
      const gecerli = Math.min(toplanan, adet);
      const fiyat = fiyatBul(i);
      if (!fiyat && adet > 0) fiyatsizKalem++;
      siparisMal += adet * fiyat;
      toplananDeger += gecerli * fiyat;
      siparisAdet += adet;
      toplananAdet += toplanan;
      fazlaAdet += Math.max(toplanan - adet, 0);
      return {
        urun_adi: r.urun_adi, adet, toplanan, kapatilan, eksik: Math.max(adet - toplanan, 0),
        fazla: Math.max(toplanan - adet, 0),
        birim_fiyat: yuv(fiyat), siparis_tutari: yuv(adet * fiyat), toplanan_deger: yuv(gecerli * fiyat),
        // Excel formülleri yuvarlanmamış fiyatla çalışır; ekrandaki toplamla kuruşu kuruşuna tutsun
        birim_fiyat_ham: fiyat,
      };
    });

    const kayit = {
      id: k.id,
      hedef_id: hedef.id,
      teklif_no: hedef.teklif_no,
      durum: k.durum,
      tarih: k.siparis_tarihi || k.tarih,
      musteri_id: k.musteri_id,
      musteri_unvan: k.musteri_unvan,
      sirket_kod: k.sirket_kod,
      sirket_renk: k.sirket_renk,
      siparis_adet: siparisAdet,
      toplanan_adet: toplananAdet,
      fazla_adet: fazlaAdet,
      fiyatsiz_kalem: fiyatsizKalem,
      siparis_mal: yuv(siparisMal),
      toplanan_deger: yuv(toplananDeger),
      toplanmayan_deger: yuv(siparisMal - toplananDeger),
      navlun: yuv(hedef.navlun_yansitilan),
      genel_toplam: teklifTutari(hedef, satirStmt, kaynakStmt),
      toplama_orani: siparisMal > 0 ? Math.min((toplananDeger / siparisMal) * 100, 100) : 0,
      satirlar,
    };
    if (tahsilatGorur) {
      const tahsil = yuv(odenenStmt.get(hedef.id).v);
      kayit.tahsil = tahsil;
      kayit.odemeler = odemeStmt.all(hedef.id);
      /* İki ayrı soru, iki ayrı rakam:
         fark   = mal için gelen para − toplanan mal değeri. Navlun malın
                  parası değildir, düşülür. Eksi: mal toplandı, parası yok.
                  Artı: para geldi, mal hâlâ toplanıyor (peşin çalışmada normal).
         bakiye = sipariş toplamı − gelen para. Eksi: fazla ödeme. */
      kayit.fark = yuv(tahsil - kayit.navlun - toplananDeger);
      kayit.bakiye = yuv(kayit.genel_toplam - tahsil);
    }
    kalemler.push(kayit);
  }

  /* Müşteri özeti. Para çoğu zaman sipariş bazında değil müşteri bazında
     gelir; hiçbir proformaya dağıtılmamış avans da burada hesaba katılır,
     yoksa avans ödemiş müşteri eksik ödemiş gibi görünürdü. */
  const musteriler = [];
  if (tahsilatGorur) {
    const avansStmt = d.prepare(`
      SELECT th.tutar - COALESCE((SELECT SUM(td.tutar) FROM tahsilat_dagitim td
                                   WHERE td.tahsilat_id = th.id), 0) bos
        FROM tahsilat th WHERE th.katman = ? AND th.musteri_id = ? AND ${pazarKosulu('th')}`);
    const grup = new Map();
    for (const k of kalemler) {
      const anahtar = k.musteri_id ?? 0;
      if (!grup.has(anahtar)) grup.set(anahtar, {
        musteri_id: k.musteri_id, musteri_unvan: k.musteri_unvan,
        siparis_sayisi: 0, siparis_mal: 0, toplanan_deger: 0, navlun: 0, tahsil: 0, genel_toplam: 0 });
      const g = grup.get(anahtar);
      g.siparis_sayisi++;
      g.siparis_mal += k.siparis_mal;
      g.toplanan_deger += k.toplanan_deger;
      g.navlun += k.navlun;
      g.tahsil += k.tahsil;
      g.genel_toplam += k.genel_toplam;
    }
    for (const g of grup.values()) {
      const avans = g.musteri_id
        ? avansStmt.all(katman, g.musteri_id).reduce((a, x) => a + Math.max(sayi(x.bos), 0), 0) : 0;
      const eldeki = g.tahsil + avans;
      musteriler.push({
        ...g,
        siparis_mal: yuv(g.siparis_mal), toplanan_deger: yuv(g.toplanan_deger),
        navlun: yuv(g.navlun), tahsil: yuv(g.tahsil), avans: yuv(avans),
        genel_toplam: yuv(g.genel_toplam),
        eldeki: yuv(eldeki), fark: yuv(eldeki - g.navlun - g.toplanan_deger),
        bakiye: yuv(g.genel_toplam - eldeki),
      });
    }
    musteriler.sort((a, b) => String(a.musteri_unvan || '').localeCompare(String(b.musteri_unvan || ''), 'tr'));
  }

  const topla = (alan) => yuv(kalemler.reduce((a, k) => a + sayi(k[alan]), 0));
  const ozet = {
    siparis_sayisi: kalemler.length,
    siparis_mal: topla('siparis_mal'),
    toplanan_deger: topla('toplanan_deger'),
    toplanmayan_deger: topla('toplanmayan_deger'),
    navlun: topla('navlun'),
  };
  if (tahsilatGorur) {
    ozet.tahsil = topla('tahsil');
    ozet.avans = yuv(musteriler.reduce((a, m) => a + m.avans, 0));
    ozet.genel_toplam = topla('genel_toplam');
    ozet.fark = yuv(ozet.tahsil + ozet.avans - ozet.navlun - ozet.toplanan_deger);
    ozet.bakiye = yuv(ozet.genel_toplam - ozet.tahsil - ozet.avans);
  }

  return { katman, tahsilat_gorur: !!tahsilatGorur, ozet, musteriler, kalemler, kopyasiz };
}

/**
 * Bir müşterinin cari durumu, katman katman. Şirket ve aracı hesapları asla
 * toplanmaz: aynı müşterinin iki ayrı defteri vardır, birleştirilirse hangi
 * paranın hangi deftere ait olduğu kaybolur. Şirket kullanıcısı yalnız
 * şirket defterini görür.
 */
function musteriCarisi(musteriId, rol, pazar = 'IHRACAT') {
  const d = db();
  const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
  const odenenStmt = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?');
  const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
  const sevkTarihStmt = d.prepare(SON_SEVK_SQL);
  const bugun = yerelGun();

  const katmanlar = araciGorur(rol) ? ['SIRKET', 'ARACI'] : ['SIRKET'];
  return katmanlar.map((katman) => {
    const teklifler = d.prepare(`
      SELECT t.*, s.kod sirket_kod, s.renk sirket_renk
        FROM teklif t JOIN sirket s ON s.id = t.sirket_id
       WHERE t.musteri_id = ? AND t.katman = ? AND ${pazarKosulu('t')}
         AND t.durum IN ${SIPARIS_SQL}
       ORDER BY t.tarih, t.id`).all(musteriId, katman, pazar);

    /* Toplamlar USD karşılığıdır (EUR proforma paritesiyle); satırlar kendi
       para birimindedir. Satırdaki "ödenen" o proformanın kendi tahsilatıdır:
       önceden üstteki birikimli toplam yazılıyordu (Waliz 0028'de 14.500 $). */
    let toplam = 0, odenen = 0, gecikmis = 0, enEskiGecikme = 0;
    const pb = {};
    const kalemler = teklifler.map((t) => {
      const tutar = teklifTutari(t, satirStmt, kaynakStmt);
      const od = odenenStmt.get(t.id).v;
      const pr = sayi(t.usd_paritesi) || 1;
      const vade = vadeDurumu(t, tutar - od, bugun, sevkTarihStmt);
      toplam += tutar * pr; odenen += od * pr;
      if (vade.gecikme_gun > 0) {
        gecikmis += (tutar - od) * pr;
        enEskiGecikme = Math.max(enEskiGecikme, vade.gecikme_gun);
        pbEkle(pb, t.para_birimi, 'gecikmis', tutar - od);
      }
      pbEkle(pb, t.para_birimi, 'toplam', tutar); pbEkle(pb, t.para_birimi, 'odenen', od);
      pbEkle(pb, t.para_birimi, 'bakiye', tutar - od);
      return {
        id: t.id, teklif_no: t.teklif_no, tarih: t.tarih, siparis_tarihi: t.siparis_tarihi, durum: t.durum,
        sirket_kod: t.sirket_kod, sirket_renk: t.sirket_renk, para_birimi: t.para_birimi || 'USD',
        usd_paritesi: pr, kapanis_notu: t.kapanis_notu || null,
        tutar, odenen: od, bakiye: Math.round((tutar - od) * 100) / 100, ...vade,
      };
    });

    // Avans: girilmiş ama hiçbir proformaya bağlanmamış para (kendi para biriminde ve USD karşılığı)
    const avansSatir = d.prepare(`
      SELECT COALESCE(th.para_birimi,'USD') pb, COALESCE(th.usd_paritesi, 1) pr,
             COALESCE(SUM(th.tutar),0) - ${dagitilanSiparis('th')} bos
        FROM tahsilat th WHERE th.katman = ? AND th.musteri_id = ? AND ${pazarKosulu('th')}
       GROUP BY th.id`).all(katman, musteriId, pazar);
    let avans = 0;
    for (const x of avansSatir) {
      if (x.bos <= 0) continue;
      avans += x.bos * x.pr;
      pbEkle(pb, x.pb, 'avans', x.bos);
    }

    const tahsilatSayisi = d.prepare(
      `SELECT COUNT(*) c FROM tahsilat WHERE katman=? AND musteri_id=? AND ${pazarKosulu()}`)
      .get(katman, musteriId, pazar).c;

    const bakiye = Math.round((toplam - odenen) * 100) / 100;
    return {
      katman,
      teklif_sayisi: teklifler.length,
      tahsilat_sayisi: tahsilatSayisi,
      toplam: Math.round(toplam * 100) / 100,
      odenen: Math.round(odenen * 100) / 100,
      bakiye,
      gecikmis: Math.round(gecikmis * 100) / 100,
      gecikme_gun: enEskiGecikme,
      avans: Math.round(avans * 100) / 100,
      // Avans düşülmüş net borç: müşteri gerçekte ne kadar borçlu
      net_borc: Math.round((bakiye - avans) * 100) / 100,
      // Para birimine göre: borç hangi para birimindeyse o para biriminde
      para_birimleri: pbYuvarla(pb),
      acik: kalemler.filter((x) => x.bakiye > 0.005),
      kalemler,
    };
  }).filter((c) => c.teklif_sayisi > 0 || c.tahsilat_sayisi > 0);
}

/* ── BORÇ KURALI ───────────────────────────────────────────────────────
   Onaylanmamış teklif borç yazmaz (ürün kararı). Cari,
   tahsilat, ciro ve kâr yalnız sipariş durumlarını sayar. Onaylanmamış
   teklife daha önce dağıtılmış ödeme kaybolmaz: avans sayılır, teklif
   onaylanınca kendiliğinden o siparişin ödemesi olur. */
const SIPARIS_SQL = `(${SIPARIS_DURUMLARI.map((x) => `'${x}'`).join(',')})`;
/** Ödemenin siparişlere dağıtılmış kısmı (onaysız teklife ayrılan pay hariç). */
const dagitilanSiparis = (takma) => `COALESCE((SELECT SUM(td.tutar) FROM tahsilat_dagitim td
  JOIN teklif tt ON tt.id = td.teklif_id WHERE td.tahsilat_id = ${takma}.id AND tt.durum IN ${SIPARIS_SQL}),0)`;
const siparisMi = (durum) => SIPARIS_DURUMLARI.includes(durum);

/* ── PARA BİRİMİ KIRILIMI ──────────────────────────────────────────────
   Müşteri borcu hangi para birimindeyse o para biriminde gösterilir:
   USD ve EUR borcu olan müşteri "$ X · € Y" görür. USD karşılığı yalnız
   yönetim toplamları içindir. pbEkle(harita, pb, alan, tutar) toplar. */
function pbEkle(h, pb, alan, v) {
  const k = pb || 'USD';
  // Her alan burada SIFIRLA başlamalı: eksik alan undefined + n = NaN üretir
  // ve JSON'da null'a döner, ekranda tutar 0 görünür.
  if (!h[k]) h[k] = { toplam: 0, odenen: 0, bakiye: 0, avans: 0, gecikmis: 0 };
  h[k][alan] += sayi(v);
}
function pbYuvarla(h) {
  for (const k of Object.keys(h)) {
    for (const a of Object.keys(h[k])) h[k][a] = Math.round(h[k][a] * 100) / 100;
    h[k].net_borc = Math.round((h[k].bakiye - h[k].avans) * 100) / 100;
  }
  return h;
}

/** Sevkiyatın koli detayını, her kolinin içeriğiyle birlikte okur. */
function kolileriOku(sevkiyatId) {
  const d = db();
  const koliler = d.prepare(
    'SELECT * FROM koli WHERE sevkiyat_id=? ORDER BY sira, id').all(sevkiyatId);
  if (!koliler.length) return [];
  const icerik = d.prepare(`
    SELECT ki.*, ss.urun_adi, ss.teklif_id, ss.birim_fiyat_usd
      FROM koli_icerik ki
      JOIN sevkiyat_satiri ss ON ss.id = ki.sevkiyat_satiri_id
     WHERE ki.koli_id = ? ORDER BY ki.id`);
  for (const k of koliler) k.icerik = icerik.all(k.id);
  return koliler;
}

/**
 * Koli detayını yazar ve kalem satırlarındaki özet koli alanlarını buradan
 * türetir: koli adedi ve koli numarası artık elle uydurulmaz, fiilen girilen
 * kolilerden hesaplanır. Bir ürün birden çok koliye dağılmışsa koli no
 * aralık olarak yazılır (1-8 gibi).
 */
function kolileriYaz(sevkiyatId, koliler) {
  const d = db();
  const satirIds = new Set(d.prepare(
    'SELECT id FROM sevkiyat_satiri WHERE sevkiyat_id=?').all(sevkiyatId).map((r) => r.id));

  d.prepare('DELETE FROM koli WHERE sevkiyat_id=?').run(sevkiyatId);
  const insK = d.prepare(`INSERT INTO koli (sevkiyat_id,sira,koli_no,net_agirlik,brut_agirlik,olculer,notlar)
    VALUES (?,?,?,?,?,?,?)`);
  const insI = d.prepare(`INSERT INTO koli_icerik (koli_id,sevkiyat_satiri_id,adet,parti_no,miad)
    VALUES (?,?,?,?,?)`);

  koliler.forEach((k, i) => {
    const no = metin(k.koli_no) || String(i + 1);
    const r = insK.run(sevkiyatId, i + 1, no, sayi(k.net_agirlik), sayi(k.brut_agirlik),
      metin(k.olculer), metin(k.notlar));
    for (const c of (k.icerik || [])) {
      const sid = Number(c.sevkiyat_satiri_id);
      if (!satirIds.has(sid) || sayi(c.adet) <= 0) continue;
      insI.run(Number(r.lastInsertRowid), sid, sayi(c.adet), metin(c.parti_no), metin(c.miad));
    }
  });

  kalemOzetiniTazele(sevkiyatId);
}

/** Koli detayından kalem satırlarının koli no / koli adedi / ağırlık özetini üretir. */
function kalemOzetiniTazele(sevkiyatId) {
  const d = db();
  const satirlar = d.prepare(
    'SELECT id FROM sevkiyat_satiri WHERE sevkiyat_id=?').all(sevkiyatId);
  const koliler = kolileriOku(sevkiyatId);
  if (!koliler.length) return;

  const gncl = d.prepare(`UPDATE sevkiyat_satiri
    SET koli_no=?, koli_adedi=?, net_agirlik=?, brut_agirlik=? WHERE id=?`);

  for (const ss of satirlar) {
    const ait = koliler.filter((k) => (k.icerik || []).some((c) => c.sevkiyat_satiri_id === ss.id));
    if (!ait.length) { gncl.run('', 0, 0, 0, ss.id); continue; }

    // Ağırlık: koli birden fazla ürün taşıyorsa adet payına göre bölünür
    let net = 0, brut = 0;
    for (const k of ait) {
      const toplamAdet = (k.icerik || []).reduce((a, c) => a + sayi(c.adet), 0);
      const bizim = (k.icerik || []).filter((c) => c.sevkiyat_satiri_id === ss.id)
        .reduce((a, c) => a + sayi(c.adet), 0);
      const pay = toplamAdet > 0 ? bizim / toplamAdet : 1;
      net += sayi(k.net_agirlik) * pay;
      brut += sayi(k.brut_agirlik) * pay;
    }
    gncl.run(koliAraligi(ait.map((k) => k.koli_no)), ait.length,
      Math.round(net * 1000) / 1000, Math.round(brut * 1000) / 1000, ss.id);
  }
}

/** [1,2,3,7] -> "1-3, 7". Sayı olmayan koli numaraları olduğu gibi listelenir. */
export function koliAraligi(nolar) {
  const say = nolar.map((n) => Number(String(n).trim()));
  if (say.some((n) => !Number.isInteger(n))) return nolar.join(', ');
  const s = [...new Set(say)].sort((a, b) => a - b);
  const parca = [];
  let bas = s[0], onceki = s[0];
  for (let i = 1; i <= s.length; i++) {
    if (i < s.length && s[i] === onceki + 1) { onceki = s[i]; continue; }
    parca.push(bas === onceki ? String(bas) : `${bas}-${onceki}`);
    bas = onceki = s[i];
  }
  return parca.join(', ');
}

/**
 * Kalemleri koli başına adede göre otomatik kolilere böler. Her ürün kendi
 * kolisine gider (karışık koli üretmez); karışık koli gerekiyorsa kullanıcı
 * elle düzenler. Koli başına adet girilmemiş kalem atlanır.
 */
function kolileriOtomatikUret(sevkiyatId) {
  const d = db();
  const satirlar = d.prepare(
    'SELECT * FROM sevkiyat_satiri WHERE sevkiyat_id=? ORDER BY sira, id').all(sevkiyatId);
  const koliler = [];
  let no = 1;
  for (const r of satirlar) {
    const kba = sayi(r.koli_basina_adet);
    const adet = sayi(r.sevk_adet);
    if (kba <= 0 || adet <= 0) continue;
    const kac = Math.ceil(adet / kba);
    if (kac > 500) hata(400, `${r.urun_adi}: koli başına adet çok küçük, ${kac} koli çıkıyor`);
    let kalan = adet;
    for (let i = 0; i < kac; i++) {
      const bu = Math.min(kba, kalan);
      kalan -= bu;
      koliler.push({
        koli_no: String(no++),
        net_agirlik: 0, brut_agirlik: 0, olculer: metin(r.olculer),
        icerik: [{ sevkiyat_satiri_id: r.id, adet: bu, parti_no: r.parti_no, miad: r.miad }],
      });
    }
  }
  if (!koliler.length) hata(400, 'Otomatik bölme için önce kalemlere "koli başına adet" girin');
  kolileriYaz(sevkiyatId, koliler);
  return koliler.length;
}

function sevkiyatYukle(id, rol) {
  const d = db();
  const sv = d.prepare(`
    SELECT sv.*, m.unvan musteri_unvan, m.adres musteri_adres, m.ulke musteri_ulke,
           m.yetkili musteri_yetkili, m.vergi_no musteri_vergi_no,
           s.kod sirket_kod, s.ticari_ad sirket_ad, s.unvan sirket_unvan, s.renk sirket_renk
      FROM sevkiyat sv
      LEFT JOIN musteri m ON m.id = sv.musteri_id
      LEFT JOIN sirket s ON s.id = sv.sirket_id
     WHERE sv.id = ?`).get(id);
  if (!sv) hata(404, 'Sevkiyat bulunamadı');
  if (!araciGorur(rol) && sv.katman === 'ARACI') hata(404, 'Sevkiyat bulunamadı');

  const satirlar = d.prepare(
    'SELECT * FROM sevkiyat_satiri WHERE sevkiyat_id=? ORDER BY sira, id').all(id);

  // Teklif bazında alt toplam: kutular birleşse de hesaplar ayrı görünür
  const grupHarita = new Map();
  for (const r of satirlar) {
    if (!grupHarita.has(r.teklif_id)) {
      const t = d.prepare('SELECT id,teklif_no,tarih,durum FROM teklif WHERE id=?').get(r.teklif_id);
      const tahsil = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?').get(r.teklif_id).v;
      grupHarita.set(r.teklif_id, { teklif: t, tahsil_edilen: tahsil, satir_sayisi: 0, tutar: 0, adet: 0 });
    }
    const g = grupHarita.get(r.teklif_id);
    g.satir_sayisi++;
    g.adet += sayi(r.sevk_adet);
    g.tutar += sayi(r.sevk_adet) * sayi(r.birim_fiyat_usd);
  }

  const tutar = satirlar.reduce((a, r) => a + sayi(r.sevk_adet) * sayi(r.birim_fiyat_usd), 0);
  const eksik = satirlar.filter((r) => sayi(r.sevk_adet) < sayi(r.siparis_adet)).length;

  const koliler = kolileriOku(id);
  // Koli detayı varsa koli sayısı fiilen girilen kolilerden gelir, özet
  // alandan değil; ikisi çelişirse belgeye giden rakam detaydır.
  const koliDetayli = koliler.length > 0;
  const yerlesen = new Map();
  for (const k of koliler) {
    for (const c of (k.icerik || [])) {
      yerlesen.set(c.sevkiyat_satiri_id, (yerlesen.get(c.sevkiyat_satiri_id) || 0) + sayi(c.adet));
    }
  }
  const kolisiz = koliDetayli
    ? satirlar.filter((r) => Math.abs((yerlesen.get(r.id) || 0) - sayi(r.sevk_adet)) > 0.0001)
        .map((r) => ({ id: r.id, urun_adi: r.urun_adi, sevk_adet: sayi(r.sevk_adet),
                       yerlesen: yerlesen.get(r.id) || 0 }))
    : [];

  return {
    sevkiyat: sv,
    satirlar,
    koliler,
    gruplar: [...grupHarita.values()],
    ozet: {
      koli_detayli: koliDetayli,
      koli_uyusmaz: kolisiz,
      satir_sayisi: satirlar.length,
      toplam_adet: satirlar.reduce((a, r) => a + sayi(r.sevk_adet), 0),
      siparis_adet: satirlar.reduce((a, r) => a + sayi(r.siparis_adet), 0),
      tutar,
      eksik_satir: eksik,
      koli_toplam: koliDetayli ? koliler.length : satirlar.reduce((a, r) => a + sayi(r.koli_adedi), 0),
      brut_toplam: koliDetayli ? koliler.reduce((a, k) => a + sayi(k.brut_agirlik), 0)
                                : satirlar.reduce((a, r) => a + sayi(r.brut_agirlik), 0),
      net_toplam: koliDetayli ? koliler.reduce((a, k) => a + sayi(k.net_agirlik), 0)
                              : satirlar.reduce((a, r) => a + sayi(r.net_agirlik), 0),
      navlun_musteriye: sayi(sv.navlun_musteriye),
      fatura_toplam: tutar + sayi(sv.navlun_musteriye),
      gider_toplam: sayi(sv.gercek_navlun) + sayi(sv.gumruk_gideri)
                  + sayi(sv.sertifika_gideri) + sayi(sv.diger_gider),
    },
  };
}

/* ── KUR (sunucu tarafında, günde bir; spec RİSK 1 çözümü) ───────────── */
let kurOnbellek = null;
async function tcmbKuru() {
  const bugun = new Date().toISOString().slice(0, 10);
  if (kurOnbellek && kurOnbellek.tarih === bugun) return kurOnbellek;
  try {
    const ac = AbortSignal.timeout(8000);
    const r = await fetch('https://www.tcmb.gov.tr/kurlar/today.xml', { signal: ac });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const xml = await r.text();
    const oku = (kod) => {
      const blok = xml.match(new RegExp(`<Currency[^>]*CurrencyCode="${kod}"[\\s\\S]*?<\\/Currency>`, 'i'));
      if (!blok) return null;
      const al = (etiket) => {
        const m = blok[0].match(new RegExp(`<${etiket}>([\\d.]+)</${etiket}>`, 'i'));
        return m ? Number(m[1]) : null;
      };
      return al('BanknoteSelling') || al('ForexSelling');
    };
    const kur = oku('USD');
    if (!kur) throw new Error('USD kuru okunamadı');
    const eur = oku('EUR');
    // parite: 1 EUR kaç USD (aynı günün iki satış kurundan)
    kurOnbellek = { ok: true, kur, eur, parite: eur ? eur / kur : null,
      tarih: bugun, zaman: new Date().toISOString(), kaynak: 'TCMB' };
  } catch (e) {
    kurOnbellek = { ok: false, hata: e.message, tarih: bugun, kaynak: 'TCMB' };
  }
  return kurOnbellek;
}

/* ── ROTALAR ──────────────────────────────────────────────────────────── */
export const rotalar = {

  /* ---- Oturum ---- */
  'POST /api/giris': async (ctx) => {
    const { kod, pin } = ctx.govde || {};

    /* Sunucu yerel ağa açıldığında kısa bir PIN denenerek bulunabilir.
       Aynı adresten üst üste hatalı deneme yapılırsa bekletilir; on binlerce
       deneme yapmak pratik olmaktan çıkar. Başarılı girişte sayaç sıfırlanır. */
    /* Vekil sunucu arkasında her istek 127.0.0.1'den gelir. O durumda gerçek
       adresi X-Forwarded-For'dan al, yoksa bütün ziyaretçiler aynı sayacı
       paylaşır ve biri hatalı PIN girince hepsi bekletilir. Başlığa yalnız
       istek gerçekten yerelden geldiğinde güvenilir. */
    const soket = (ctx.req.socket.remoteAddress || '?').replace(/^::ffff:/, '');
    const iletilen = String(ctx.req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    const kaynak = (soket === '127.0.0.1' || soket === '::1') && iletilen ? iletilen : soket;
    const simdi = Date.now();
    const kayit = girisDenemeleri.get(kaynak);
    if (kayit && kayit.bekleyisSonu > simdi) {
      const kalan = Math.ceil((kayit.bekleyisSonu - simdi) / 1000);
      hata(429, `Çok fazla hatalı deneme. ${kalan} saniye sonra tekrar deneyin.`);
    }

    const u = db().prepare('SELECT * FROM kullanici WHERE kod=? AND aktif=1').get(String(kod || ''));
    if (!u || !pinDogru(String(pin ?? ''), u.pin_hash)) {
      const n = (kayit && kayit.bekleyisSonu > simdi - 15 * 60 * 1000 ? kayit.sayi : 0) + 1;
      // İlk beş deneme serbest, sonrası katlanarak artan bekleme (en çok 5 dk)
      const bekleme = n <= 5 ? 0 : Math.min(2 ** (n - 5), 300) * 1000;
      girisDenemeleri.set(kaynak, { sayi: n, bekleyisSonu: simdi + bekleme });
      hata(401, 'Kullanıcı kodu veya PIN hatalı');
    }
    girisDenemeleri.delete(kaynak);
    /* Eski tuzsuz hash yalnız doğru PIN elimizdeyken yükseltilebilir. */
    if (pinEskiBicim(u.pin_hash)) {
      db().prepare('UPDATE kullanici SET pin_hash=? WHERE id=?').run(pinHashle(String(pin)), u.id);
    }
    const token = randomUUID();
    oturumlar.set(token, { id: u.id, kod: u.kod, ad: u.ad, rol: u.rol });
    oturumKaydet();
    ctx.cerezAta('vortex_oturum', token);
    return { kullanici: { kod: u.kod, ad: u.ad, rol: u.rol } };
  },

  /* ---- İlk kurulum ----
     Kullanıcı yokken açıktır; ilk yönetici açılınca bir daha çalışmaz.
     Şirket, yönetici ve yedek klasörü tek ekranda alınır. */
  'POST /api/kurulum': async (ctx) => {
    const d = db();
    if (d.prepare('SELECT 1 FROM kullanici LIMIT 1').get()) {
      hata(403, 'Kurulum tamamlanmış. Kullanıcı eklemek için Ayarlar > Kullanıcılar.');
    }
    const g = ctx.govde || {};
    const sr = g.sirket || {};
    const ku = g.kullanici || {};
    if (!String(sr.unvan || '').trim()) hata(400, 'Şirket ünvanı gerekli');
    const kod = String(ku.kod || '').trim().toLowerCase();
    if (!kod) hata(400, 'Yönetici kullanıcı kodu gerekli');
    if (String(ku.pin || '').length < 6) hata(400, 'PIN en az 6 hane olmalı');

    /* Teklif ön eki belge numarasında görünür: ASCII olmalı. Türkçe harfler
       atılırsa "ÖRNEK" → "RNE" olur; önce karşılıkları yazılır. */
    const ASCII = { 'İ': 'I', 'I': 'I', 'Ş': 'S', 'Ğ': 'G', 'Ü': 'U', 'Ö': 'O', 'Ç': 'C' };
    const onek = String(sr.teklif_onek || sr.ticari_ad || sr.unvan).trim()
      .toLocaleUpperCase('tr-TR').replace(/[İIŞĞÜÖÇ]/g, (c) => ASCII[c])
      .replace(/[^A-Z0-9]/g, '').slice(0, 3) || 'VX';
    d.prepare(`INSERT INTO sirket (kod,unvan,ticari_ad,adres,sehir,ulke,vergi_no,telefon,email,web,
        renk,teklif_onek,aktif,sira) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,1,1)`).run(
      onek, String(sr.unvan).trim(), metin(sr.ticari_ad), metin(sr.adres), metin(sr.sehir),
      sr.ulke || 'Türkiye', metin(sr.vergi_no), metin(sr.telefon), metin(sr.email), metin(sr.web),
      sr.renk || '#1E3A5F', onek);
    d.prepare('INSERT INTO kullanici (kod,ad,rol,pin_hash,aktif) VALUES (?,?,?,?,1)')
      .run(kod, String(ku.ad || kod), 'SIRKET', pinHashle(String(ku.pin)));
    if (g.yedek_klasor) parametreYaz('yedek_klasor', String(g.yedek_klasor).trim(), 'Kurulumda seçildi');
    if (g.kurulum_adi) parametreYaz('kurulum_adi', String(g.kurulum_adi).trim(), 'Kurulumda girildi');
    aktiviteYaz({ tip: 'Kurulum tamamlandı', notlar: sr.unvan, kullanici: kod });
    return { ok: true, kod };
  },

  'POST /api/cikis': async (ctx) => {
    if (ctx.token) { oturumlar.delete(ctx.token); oturumKaydet(); }
    ctx.cerezAta('vortex_oturum', '', 0);
    return { ok: true };
  },

  'GET /api/ben': async (ctx) => {
    if (!ctx.kullanici) hata(401, 'Oturum yok');
    // Hangi bilgisayarın verisine bakıldığı ekranda görünsün: iki makinede
    // ayrı veritabanı çalışırken "kayıtlar yok" sanılıyor, oysa başka
    // makinenin verisine bakılıyor oluyor.
    //
    // Herkese açık demoda gönderilmez: içinde makine adı, yerel ad, Tailscale
    // adresi ve veritabanı yolu var. Kurulum sahibinin altyapısı ziyaretçinin
    // bilmesi gereken şey değil. İstemci tarafı yokluğuna hazır.
    const d = db();
    return {
      kullanici: ctx.kullanici,
      sunucu: process.env.VORTEX_DEMO === '1' ? null : sunucuKimligi(),
      /* Belgeler (proforma, CI, packing list) şirketin adresini, logosunu ve
         banka bilgisini buradan basar. Yalnız ad ve renk gönderildiğinde
         belgeler logosuz ve banka bilgisiz çıkıyordu (12.10.2026 tespiti). */
      sirketler: d.prepare('SELECT * FROM sirket WHERE aktif=1 ORDER BY sira').all(),
      parametre: parametreOku(),
      durumlar: DURUMLAR,
      sevkiyatDurumlari: SEVKIYAT_DURUMLARI,
      katalog: d.prepare('SELECT * FROM katalog_versiyon WHERE aktif=1').get() || null,
    };
  },

  /* ---- Şirketler ---- */
  'GET /api/sirket': async () =>
    db().prepare('SELECT * FROM sirket ORDER BY sira, id').all(),

  'PUT /api/sirket/:id': async (ctx) => {
    const alanlar = ['unvan','ticari_ad','slogan','adres','sehir','ulke','vergi_no',
      'vergi_dairesi','ticaret_sicil','mersis_no','telefon','email','web',
      'banka_adi','banka_sube','sube_kodu','hesap_sahibi','hesap_no','iban_usd','swift','banka_notu',
      'iban_eur','eur_banka_adi','eur_banka_sube','eur_hesap_no','eur_swift',
      'iban_try','try_hesap_no',
      'logo_b64','renk','teklif_onek','aktif'];
    const set = [], deger = [];
    for (const a of alanlar) {
      if (ctx.govde[a] !== undefined) { set.push(`${a}=?`); deger.push(a === 'aktif' ? bool(ctx.govde[a]) : ctx.govde[a]); }
    }
    if (!set.length) hata(400, 'Güncellenecek alan yok');
    deger.push(Number(ctx.params.id));
    db().prepare(`UPDATE sirket SET ${set.join(',')} WHERE id=?`).run(...deger);
    return db().prepare('SELECT * FROM sirket WHERE id=?').get(Number(ctx.params.id));
  },

  'POST /api/sirket': async (ctx) => {
    const g = ctx.govde;
    if (!g.kod || !g.unvan) hata(400, 'Kod ve ünvan zorunlu');
    const r = db().prepare(
      `INSERT INTO sirket (kod,unvan,ticari_ad,teklif_onek,renk,sira) VALUES (?,?,?,?,?,?)`,
    ).run(g.kod, g.unvan, g.ticari_ad ?? g.unvan, g.teklif_onek ?? g.kod, g.renk ?? '#1E3A5F',
          db().prepare('SELECT COALESCE(MAX(sira),0)+1 s FROM sirket').get().s);
    return db().prepare('SELECT * FROM sirket WHERE id=?').get(Number(r.lastInsertRowid));
  },

  /* ---- Parametreler ---- */
  'GET /api/parametre': async () => ({
    guncel: parametreOku(),
    gecmis: db().prepare('SELECT * FROM parametre ORDER BY anahtar, gecerli_baslangic DESC').all(),
  }),

  'PUT /api/parametre': async (ctx) => {
    for (const [k, v] of Object.entries(ctx.govde || {})) parametreYaz(k, v);
    return parametreOku();
  },

  /* ---- Yedekleme ----
     Durum herkese açıktır: yedek alınamıyorsa uyarıyı ekranda herkes görmeli.
     Yedek almak, ayar değiştirmek ve geri yüklemek yöneticinin işidir. */
  'GET /api/yedek': async () => ({ ...yedek.durum(), liste: yedek.liste() }),

  'POST /api/yedek': async (ctx) => {
    if (ctx.kullanici.rol !== 'SIRKET') hata(403, 'Yedek almak yöneticinin yetkisindedir');
    const r = yedek.yedekAl({ etiket: 'elle' });
    if (!r.ok) hata(500, r.hata);
    aktiviteYaz({ tip: 'Yedek alındı', notlar: r.dosya, kullanici: ctx.kullanici.kod });
    return r;
  },

  /* Geri yükleme veriyi değiştirir: önce mevcut durumun yedeği alınır,
     bağlantı kapatılır, dosya değiştirilir, bağlantı yeniden açılır. */
  'POST /api/yedek/geri-yukle': async (ctx) => {
    if (ctx.kullanici.rol !== 'SIRKET') hata(403, 'Geri yükleme yöneticinin yetkisindedir');
    const dosya = String((ctx.govde || {}).dosya || '');
    if (!dosya) hata(400, 'Hangi yedekten döneceğinizi seçin');
    const r = yedek.geriYukle(dosya, { dbKapat, dbAc: () => db() });
    if (!r.ok) hata(500, r.hata);
    aktiviteYaz({ tip: 'Yedekten geri yüklendi', notlar: `${dosya} (öncesi: ${r.oncesi})`,
      kullanici: ctx.kullanici.kod });
    return r;
  },

  /* ---- Geri bildirim ve hata bildirimi ----
     Kullanıcı her zaman bize ulaşamaz; portalın içinden yazabilmeli.
     Gönderilen: kurulum kimliği, sürüm, kullanıcı kodu, ekran ve mesaj.
     Müşteri, fiyat ve maliyet verisi gönderilmez. */
  'POST /api/geri-bildirim': async (ctx) => {
    const g = ctx.govde || {};
    const mesaj = String(g.mesaj || '').trim();
    if (mesaj.length < 5) hata(400, 'Ne olduğunu birkaç kelimeyle yazın');
    const r = await bildirim.geriBildirim({
      mesaj: mesaj.slice(0, 4000),
      konu: ['hata', 'istek', 'soru'].includes(g.konu) ? g.konu : 'soru',
      ekran: String(g.ekran || '').slice(0, 60),
      kullanici: { kod: ctx.kullanici.kod, ad: ctx.kullanici.ad, rol: ctx.kullanici.rol },
      /* Destek için yeterli olan kadarı: makine adı, port ve kayıt sayısı.
         Ağ adresi, yerel ad ve veritabanı yolu gönderilmez; alıcının
         altyapısı bizim bilmemiz gereken şey değil. */
      sunucu: (() => { const k = sunucuKimligi();
        return { makine: k.makine, port: k.port, teklif_sayisi: k.teklif_sayisi }; })(),
    });
    aktiviteYaz({ tip: 'Geri bildirim', notlar: mesaj.slice(0, 200), kullanici: ctx.kullanici.kod });
    /* Gönderilemediyse de kayıt yerelde durur; kullanıcıya doğrusu söylenir. */
    return { ok: true, gonderildi: r.ok, yerel: !!r.yerel, hata: r.hata || null };
  },

  'GET /api/bildirim': async (ctx) => {
    if (ctx.kullanici.rol !== 'SIRKET') hata(403, 'Yetkiniz yok');
    return bildirim.durum();
  },

  'POST /api/bildirim/dene': async (ctx) => {
    if (ctx.kullanici.rol !== 'SIRKET') hata(403, 'Yetkiniz yok');
    const r = await bildirim.dene({ kod: ctx.kullanici.kod, ad: ctx.kullanici.ad });
    if (!r.ok) hata(502, r.hata || 'Bildirim gönderilemedi');
    return { ok: true };
  },

  /* ---- Kur ---- */
  'GET /api/kur': async () => tcmbKuru(),

  /* ---- Ürün kataloğu ---- */
  'GET /api/urun': async (ctx) => {
    const q = String(ctx.sorgu.q || '').trim().toLocaleLowerCase('tr-TR');
    const limit = Math.min(sayi(ctx.sorgu.limit, 60), 300);
    if (q.length < 2) return [];
    const kelimeler = q.split(/\s+/).filter(Boolean).slice(0, 5);
    const kosul = kelimeler.map(() => 'ad_arama LIKE ?').join(' AND ');
    const deger = kelimeler.map((k) => `%${k}%`);
    const eskiyiGizle = ctx.sorgu.eski === '1' ? '' : ' AND eski_barkod=0';
    return db().prepare(
      `SELECT id,barkod,ad,firma,etken_madde,
              COALESCE(uretim_yeri, mensei) mensei, mensei kaynak_ulke,
              piyasa_durumu,imal_ithal,farmasotik_form,
              depocu_fiyati_tl,indirimli_depocu_fiyati_tl,kamu_iskonto_orani,kaynak_fiyat_eur
         FROM urun WHERE aktif=1${eskiyiGizle} AND ${kosul}
        ORDER BY length(ad), ad LIMIT ?`,
    ).all(...deger, limit);
  },

  /**
   * Katalog aktarımı. İki yol:
   *   1. Gövde boş: sunucudaki data/katalog.jsonl yeniden okunur.
   *   2. Gövde { meta, satirlar }: kullanıcı Ayarlar'dan Excel yükledi.
   *
   * Excel'i TARAYICI okur (SheetJS orada zaten yüklü), sunucuya xlsx
   * bağımlılığı girmez; sıfır dış bağımlılık kuralı korunur. Gelen satırlar
   * önce geçici dosyaya yazılır ve aktarım oradan yapılır: bozuk bir yükleme
   * eldeki katalog.jsonl'i yok etmesin. Dosya ancak aktarım başarılıysa
   * kalıcı adının yerine geçer.
   */
  'POST /api/katalog/aktar': async (ctx) => {
    const g = ctx.govde || {};
    if (!Array.isArray(g.satirlar)) {
      const r = katalogAktar({ dosya: g.dosya, sessiz: true });
      if (!r.ok) hata(400, r.hata);
      return r;
    }
    if (!g.satirlar.length) hata(400, 'Dosyada ürün satırı bulunamadı');

    const hedef = join(KOK, 'data', 'katalog.jsonl');
    const gecici = hedef + '.yeni';
    const meta = { ...(g.meta || {}), aktarim_tarihi: yerelGun() };
    writeFileSync(gecici,
      [JSON.stringify({ _meta: meta }), ...g.satirlar.map((x) => JSON.stringify(x))].join('\n') + '\n');

    const r = katalogAktar({ dosya: gecici, sessiz: true });
    if (!r.ok) {
      try { unlinkSync(gecici); } catch { /* zaten yoksa sorun değil */ }
      hata(400, r.hata);
    }
    renameSync(gecici, hedef);
    aktiviteYaz({ tip: 'Katalog aktarıldı',
      notlar: `${r.kayit} ürün · ${meta.kaynak_dosya || 'Excel'} · ${meta.liste_versiyonu || 'sürüm yok'}`,
      kullanici: ctx.kullanici.ad });
    return r;
  },


  /* ---- Toplu ürün eşleştirme ---- */
  /**
   * Müşteriden gelen ham listeyi katalogla eşler ve ADAY döndürür.
   * Hiçbir satır otomatik kabul edilmez; kararı kullanıcı verir.
   * Gövde: { metin } veya { satirlar: [{ad, adet, hedefFiyat}] }
   */
  'POST /api/urun/toplu-eslestir': async (ctx) => {
    const g = ctx.govde || {};
    const girdiler = Array.isArray(g.satirlar) && g.satirlar.length
      ? g.satirlar
          .map((r) => ({
            ham: r.ham ?? r.ad ?? '',
            ad: String(r.ad ?? '').trim(),
            adet: sayi(r.adet, 1) || 1,
            hedefFiyat: r.hedefFiyat != null && r.hedefFiyat !== '' ? sayi(r.hedefFiyat) : null,
          }))
          .filter((r) => r.ad)
      : metniAyristir(g.metin || '');

    if (!girdiler.length) hata(400, 'Okunabilir satır bulunamadı');
    if (girdiler.length > 500) hata(400, 'Tek seferde en fazla 500 satır işlenir');

    const d = db();
    const barkodStmt = d.prepare(
      `SELECT id,barkod,ad,firma,etken_madde,
              COALESCE(uretim_yeri, mensei) mensei, mensei kaynak_ulke,
              piyasa_durumu,imal_ithal,
              depocu_fiyati_tl,indirimli_depocu_fiyati_tl
         FROM urun WHERE aktif=1 AND barkod=? LIMIT 1`);
    const adayStmt = d.prepare(
      `SELECT id,barkod,ad,firma,etken_madde,
              COALESCE(uretim_yeri, mensei) mensei, mensei kaynak_ulke,
              piyasa_durumu,imal_ithal,
              depocu_fiyati_tl,indirimli_depocu_fiyati_tl
         FROM urun
        WHERE aktif=1 AND eski_barkod=0 AND ad_latin LIKE ?
        LIMIT 400`);

    const adaylariGetir = (girdi) => {
      // Barkod verilmişse doğrudan eşleşme en güvenilir yoldur
      const barkod = (girdi.ad.match(/\b\d{8,14}\b/) || [])[0];
      if (barkod) {
        const u = barkodStmt.get(barkod);
        if (u) return [{ ...u, __barkodEslesti: true }];
      }
      const t = tokenlar(girdi.ad);
      if (!t.length) return [];
      let havuz = adayStmt.all(`%${t[0]}%`);
      // İlk sözcük tutmadıysa ikinciyi dene (bazı listeler etken maddeyle başlar)
      if (havuz.length < 3 && t[1]) {
        const ek = adayStmt.all(`%${t[1]}%`);
        const gorulen = new Set(havuz.map((x) => x.id));
        havuz = havuz.concat(ek.filter((x) => !gorulen.has(x.id)));
      }
      return havuz;
    };

    const sonuc = eslestir(girdiler, adaylariGetir);
    const say = (durum) => sonuc.filter((r) => r.durum === durum).length;
    return {
      satirlar: sonuc,
      ozet: {
        toplam: sonuc.length,
        kesin: say('kesin'),
        supheli: say('supheli'),
        yok: say('yok'),
      },
    };
  },

  /* ---- Müşteriler ---- */
  'GET /api/musteri': async (ctx) => {
    const q = String(ctx.sorgu.q || '').trim().toLocaleLowerCase('tr-TR');
    const katmanKosul = araciGorur(ctx.kullanici.rol) ? '' : `AND t.katman='SIRKET'`;
    const temel = `
      SELECT m.*,
             (SELECT COUNT(*) FROM teklif t WHERE t.musteri_id=m.id ${katmanKosul}) teklif_sayisi,
             (SELECT MAX(t.tarih) FROM teklif t WHERE t.musteri_id=m.id ${katmanKosul}) son_teklif
        FROM musteri m WHERE m.aktif=1`;
    const rol = ctx.kullanici.rol;
    if (!q) return db().prepare(`${temel} ORDER BY m.unvan`).all().map((m) => musteriSuz(m, rol));
    return db().prepare(`${temel} AND (lower(m.unvan) LIKE ? OR lower(COALESCE(m.ulke,'')) LIKE ?
                          OR lower(COALESCE(m.yetkili,'')) LIKE ?) ORDER BY m.unvan`)
      .all(`%${q}%`, `%${q}%`, `%${q}%`).map((m) => musteriSuz(m, rol));
  },

  /* ── SİPARİŞLER ───────────────────────────────────────────────────────
     Onaylanan teklif siparişe döner. Bu panel siparişin baştan sona nerede
     olduğunu tek satırda gösterir: tedarik, sevkiyat, tahsilat.

     Aşama ELLE İŞARETLENMEZ, veriden hesaplanır. Renk de aşamadan gelir;
     böylece ekrandaki renk her zaman gerçeği söyler.
  */
  'GET /api/siparis': async (ctx) => siparisleriHesapla(katmanSec(ctx), pazarSec(ctx)),

  /**
   * Packing list tablosunu sevkiyatın kalemleriyle eşleştirir.
   * HİÇBİR ŞEY YAZILMAZ; yalnız öneri döner.
   *
   * Gelen tabloda koli numarası yalnız kolinin İLK satırında yazar, altındaki
   * satırlar aynı koliye aittir. Ağırlık ve ölçü de koliye aittir, kaleme
   * değil. Bu yüzden numara aşağı doğru taşınır.
   */
  'POST /api/sevkiyat/:id/koli-eslestir': async (ctx) => {
    const id = Number(ctx.params.id);
    const d = db();
    const sv = d.prepare('SELECT * FROM sevkiyat WHERE id=?').get(id);
    if (!sv) hata(404, 'Sevkiyat bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && sv.katman === 'ARACI') hata(404, 'Sevkiyat bulunamadı');

    const satirlar = Array.isArray(ctx.govde.satirlar) ? ctx.govde.satirlar : [];
    if (!satirlar.length) hata(400, 'Tabloda satır yok');

    const kalemler = d.prepare(
      'SELECT id, urun_adi, firma, sevk_adet FROM sevkiyat_satiri WHERE sevkiyat_id=? ORDER BY sira, id')
      .all(id);
    const aday = kalemler.map((k) => ({ id: k.id, ad: k.urun_adi, firma: k.firma }));

    // Koli numarasını aşağı taşı; boş bırakılan satır bir üstteki koliye ait
    let aktifKoli = null;
    const temiz = [];
    for (const r of satirlar) {
      const no = metin(r.koli_no);
      if (no) aktifKoli = no;
      if (!metin(r.urun_adi)) continue;
      temiz.push({
        koli_no: aktifKoli || '1',
        urun_adi: String(r.urun_adi).trim(),
        adet: sayi(r.adet),
        parti_no: metin(r.parti_no),
        miad: miadDuzelt(r.miad) || null,
        // Ağırlık ve ölçü koliye aittir; yalnız numaranın yazıldığı satırda gelir
        brut: no ? agirlikOku(r.brut) : null,
        net: no ? agirlikOku(r.net) : null,
        olculer: no ? metin(r.olculer) : null,
      });
    }
    if (!temiz.length) hata(400, 'Ürün satırı bulunamadı');

    const eslesme = eslestir(temiz.map((r) => ({ ham: r.urun_adi, ad: r.urun_adi })), () => aday);

    const sonuc = temiz.map((r, i) => {
      const e = eslesme[i];
      const en = e && e.adaylar && e.adaylar.length ? e.adaylar[0] : null;
      const kalem = en ? kalemler.find((k) => k.id === en.id) : null;
      const gecerli = e && e.durum !== 'yok' && kalem;
      return {
        satir: i + 1,
        koli_no: r.koli_no,
        gelen_ad: r.urun_adi,
        adet: r.adet,
        parti_no: r.parti_no,
        miad: r.miad,
        brut: r.brut, net: r.net, olculer: r.olculer,
        durum: e ? e.durum : 'yok',
        skor: en ? Math.round(en.skor * 100) / 100 : 0,
        sevkiyat_satiri_id: gecerli ? kalem.id : null,
        eslesen_ad: gecerli ? kalem.urun_adi : null,
        sevk_adet: gecerli ? sayi(kalem.sevk_adet) : null,
        adaylar: (e && e.adaylar ? e.adaylar : []).slice(0, 4)
          .map((a) => ({ sevkiyat_satiri_id: a.id, ad: a.ad, skor: Math.round(a.skor * 100) / 100 })),
      };
    });

    // Koli özeti: kaç koli, her birinde kaç kalem ve kaç adet
    const koliHarita = new Map();
    for (const x of sonuc) {
      if (!koliHarita.has(x.koli_no)) {
        koliHarita.set(x.koli_no, { koli_no: x.koli_no, kalem: 0, adet: 0,
          brut: null, net: null, olculer: null });
      }
      const k = koliHarita.get(x.koli_no);
      k.kalem++; k.adet += x.adet;
      if (x.brut !== null) k.brut = x.brut;
      if (x.net !== null) k.net = x.net;
      if (x.olculer) k.olculer = x.olculer;
    }

    // Ürün bazında toplam: aynı ürün birden çok koliye bölünmüş olabilir
    const urunToplam = new Map();
    for (const x of sonuc) {
      if (!x.sevkiyat_satiri_id) continue;
      urunToplam.set(x.sevkiyat_satiri_id, (urunToplam.get(x.sevkiyat_satiri_id) || 0) + x.adet);
    }
    const uyusmazlik = [];
    for (const k of kalemler) {
      const gelen = urunToplam.get(k.id) || 0;
      const fark = Math.round((sayi(k.sevk_adet) - gelen) * 1000) / 1000;
      if (Math.abs(fark) > 0.0001) {
        uyusmazlik.push({ id: k.id, urun_adi: k.urun_adi,
          sevk_adet: sayi(k.sevk_adet), listede: gelen, fark });
      }
    }

    return {
      sevkiyat_no: sv.sevkiyat_no,
      satirlar: sonuc,
      koliler: [...koliHarita.values()],
      uyusmazlik,
      ozet: {
        toplam: sonuc.length,
        koli: koliHarita.size,
        kesin: sonuc.filter((x) => x.durum === 'kesin').length,
        supheli: sonuc.filter((x) => x.durum === 'supheli').length,
        yok: sonuc.filter((x) => x.durum === 'yok').length,
        adet: sonuc.reduce((a, x) => a + x.adet, 0),
      },
    };
  },

  /**
   * Siparişi tedarike devreder. Bu bir DEVİR TESLİMDİR: kim, ne zaman
   * bıraktı kayda geçer ve sipariş ancak bundan sonra Tedarik panelinde
   * görünür. Aksi halde onaylanan her sipariş personelin listesine düşer
   * ve hangisinin gerçekten iş olduğu belli olmaz.
   */
  'POST /api/siparis/:id/tedarike-aktar': async (ctx) => {
    if (sinirliRol(ctx.kullanici.rol)) hata(403, 'Yetkiniz yok');
    const d = db();
    const id = Number(ctx.params.id);
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Sipariş bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Sipariş bulunamadı');
    // Tedarik fizikseldir ve şirket siparişinde yürür; aracı kopyası ayrıca aktarılmaz
    if (t.katman === 'ARACI') {
      const k = t.kaynak_teklif_id ? d.prepare('SELECT teklif_no, tedarike_aktarim FROM teklif WHERE id=?').get(t.kaynak_teklif_id) : null;
      hata(400, k
        ? `Tedarik şirket tarafında yönetilir. ${k.teklif_no} ${k.tedarike_aktarim ? 'zaten tedarikte; buraya kendiliğinden yansıyor.' : 'siparişini şirket tarafında tedarike aktarın.'}`
        : 'Bu aracı siparişinin şirket karşılığı yok. Önce şirkete kopyalayın; tedarik şirket siparişinden yürür.');
    }
    if (!SIPARIS_DURUMLARI.includes(t.durum)) {
      hata(400, 'Yalnız onaylanmış siparişler tedarike aktarılır');
    }

    if (ctx.govde && ctx.govde.geri) {
      const kayit = d.prepare('SELECT COUNT(*) c FROM tedarik WHERE teklif_id=?').get(id).c;
      if (kayit > 0) {
        hata(400, `${t.teklif_no} için ${kayit} tedarik kaydı girilmiş. ` +
          'Geri almadan önce tedarik kayıtlarını silin.');
      }
      d.prepare('UPDATE teklif SET tedarike_aktarim=NULL, tedarike_aktaran=NULL WHERE id=?').run(id);
      d.prepare('DELETE FROM tedarik_atama WHERE teklif_id=?').run(id);
      aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
        tip: 'Tedarikten geri alındı', notlar: t.teklif_no, kullanici: ctx.kullanici.kod });
      return { ok: true, tedarike_aktarim: null };
    }

    if (t.tedarike_aktarim) hata(400, `${t.teklif_no} zaten tedarike aktarılmış`);

    const bugun = new Date().toISOString().slice(0, 10);
    d.prepare('UPDATE teklif SET tedarike_aktarim=?, tedarike_aktaran=? WHERE id=?')
      .run(bugun, ctx.kullanici.ad, id);

    // Aynı hamlede personel atanabilir; işin sahibi belli olsun
    const atananlar = [];
    for (const kid of (Array.isArray(ctx.govde && ctx.govde.kullanici_id)
      ? ctx.govde.kullanici_id : [])) {
      const u = d.prepare('SELECT * FROM kullanici WHERE id=?').get(Number(kid));
      if (!u || u.rol !== 'TEDARIK') continue;
      d.prepare(`INSERT INTO tedarik_atama (teklif_id,kullanici_id,atayan)
        VALUES (?,?,?) ON CONFLICT(teklif_id,kullanici_id) DO NOTHING`)
        .run(id, u.id, ctx.kullanici.kod);
      atananlar.push(u.ad);
    }

    aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
      tip: 'Tedarike aktarıldı',
      notlar: atananlar.length ? atananlar.join(', ') : 'personel atanmadı',
      kullanici: ctx.kullanici.kod });
    return { ok: true, tedarike_aktarim: bugun, atananlar };
  },

  /* ── TEDARİK ROTALARI ─────────────────────────────────────────────── */

  /** Tedarik takibine açık siparişler. Sınırlı rol yalnız atananları görür. */
  'GET /api/tedarik': async (ctx) => {
    const d = db();
    const rol = ctx.kullanici.rol;
    const sinirli = sinirliRol(rol);

    /* Yalnız tedarike AKTARILAN siparişler görünür. Onaylanmış ama henüz
       devredilmemiş sipariş burada durmaz; hangisinin gerçekten iş olduğu
       böyle belli olur. */
    const kosul = [`t.durum IN ('Onaylandı','Kısmi Sevk','Sevk Edildi')`,
      't.tedarike_aktarim IS NOT NULL'];
    const arg = [];
    if (sinirli) {
      kosul.push('EXISTS (SELECT 1 FROM tedarik_atama a WHERE a.teklif_id=t.id AND a.kullanici_id=?)');
      arg.push(ctx.kullanici.id);
    } else {
      // Tedarik şirket siparişinde yürür; aracı kopyaları burada ikinci kez görünmez
      kosul.push(`t.katman='SIRKET'`);
    }
    kosul.push(pazarKosulu('t')); arg.push(pazarSec(ctx));

    const teklifler = d.prepare(`
      SELECT t.id, t.teklif_no, t.tarih, t.durum, t.katman,
             m.unvan musteri_unvan, s.kod sirket_kod, s.renk sirket_renk
        FROM teklif t LEFT JOIN musteri m ON m.id=t.musteri_id
        JOIN sirket s ON s.id=t.sirket_id
       WHERE ${kosul.join(' AND ')}
       ORDER BY t.tarih DESC, t.id DESC`).all(...arg);

    const gerekliStmt = d.prepare(
      'SELECT COALESCE(SUM(adet),0) v, COUNT(*) n FROM teklif_satiri WHERE teklif_id=?');
    const gelenStmt = d.prepare(
      'SELECT COALESCE(SUM(adet),0) v FROM tedarik WHERE teklif_id=?');
    const acikStmt = d.prepare(`
      SELECT COUNT(*) n FROM teklif_satiri ts
       WHERE ts.teklif_id=? AND ts.adet > COALESCE(
         (SELECT SUM(td.adet) FROM tedarik td WHERE td.teklif_satiri_id=ts.id), 0)`);

    const satirGelenStmt = d.prepare('SELECT COALESCE(SUM(adet),0) v FROM tedarik WHERE teklif_satiri_id=?');
    return teklifler.map((t) => {
      const g = gerekliStmt.get(t.id);
      const gelen = gelenStmt.get(t.id).v;
      /* Sevkiyatla kapanan eksik artık aranmaz: gerekli adet ve açık kalem
         kapanış düşülerek sayılır. */
      let gerekli = sayi(g.v), acik = acikStmt.get(t.id).n;
      if (t.katman === 'SIRKET') {
        const adetler = [...satirAdetleri(t.id).values()];
        if (adetler.some((a) => a.kapatilan > 0)) {
          gerekli = adetler.reduce((a, x) => a + (x.adet - x.kapatilan), 0);
          acik = adetler.filter((x) => x.adet - x.kapatilan > sayi(satirGelenStmt.get(x.id).v) + 1e-9).length;
        }
      }
      const kayit = {
        id: t.id, teklif_no: t.teklif_no, tarih: t.tarih, durum: t.durum,
        musteri_unvan: t.musteri_unvan, sirket_kod: t.sirket_kod, sirket_renk: t.sirket_renk,
        kalem_sayisi: g.n, gerekli, gelen: sayi(gelen),
        acik_kalem: acik,
        oran: gerekli > 0 ? Math.min((sayi(gelen) / gerekli) * 100, 100) : 0,
      };
      if (!sinirli) kayit.katman = t.katman;
      return kayit;
    });
  },

  /** Toplanan malın değeri ve tahsilatla karşılaştırması. Fiyat içerdiği
      için tedarik personeline kapalıdır (sunucu beyaz listesinde yok).
      Ofis kullanıcısı tahsilat göremez: değer gelir, para sütunları gelmez. */
  'GET /api/tedarik-deger': async (ctx) => {
    if (sinirliRol(ctx.kullanici.rol)) hata(403, 'Yetkiniz yok');
    return tedarikDegerRaporu(katmanSec(ctx), ctx.kullanici.rol !== 'OFIS', pazarSec(ctx));
  },

  'GET /api/tedarik/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    tedarikErisimi(ctx, id);
    return tedarikDurumu(id, ctx.kullanici.rol, katmanSec(ctx));
  },

  /** Tedarikçi listesi: Excel'deki sütun adları buraya düşer. */
  'GET /api/tedarikci': async () =>
    db().prepare('SELECT * FROM tedarikci WHERE aktif=1 ORDER BY sira, ad').all(),

  'POST /api/tedarikci': async (ctx) => {
    if (sinirliRol(ctx.kullanici.rol)) hata(403, 'Yetkiniz yok');
    return tedarikciBulVeyaAc((ctx.govde || {}).ad);
  },

  /**
   * Tedarik kayıtlarını yazar. Gelen liste o siparişin tedarik tablosunun
   * tamamıdır; eksik kalanlar silinir. Böylece ekranda silinen satır
   * veritabanında hayalet kalmaz.
   */
  'POST /api/tedarik/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    tedarikErisimi(ctx, id);
    const d = db();
    const g = ctx.govde || {};
    if (!Array.isArray(g.kayitlar)) hata(400, 'Kayıt listesi gerekli');

    const satirIds = new Set(d.prepare(
      'SELECT id FROM teklif_satiri WHERE teklif_id=?').all(id).map((r) => r.id));

    d.exec('BEGIN');
    try {
      d.prepare('DELETE FROM tedarik WHERE teklif_id=?').run(id);
      const ins = d.prepare(`INSERT INTO tedarik
        (teklif_id,teklif_satiri_id,tedarikci_id,adet,tarih,notlar,kaydeden)
        VALUES (?,?,?,?,?,?,?)`);
      for (const k of g.kayitlar) {
        const sid = Number(k.teklif_satiri_id);
        const tid = Number(k.tedarikci_id);
        if (!satirIds.has(sid) || !tid) continue;
        if (sayi(k.adet) === 0 && !metin(k.notlar)) continue;   // boş satır yazılmaz
        ins.run(id, sid, tid, sayi(k.adet),
          k.tarih || new Date().toISOString().slice(0, 10),
          metin(k.notlar), ctx.kullanici.kod);
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Tedarik kaydedilemedi: ' + e.message); }

    const durum = tedarikDurumu(id, ctx.kullanici.rol);
    aktiviteYaz({ teklif_id: id, katman: 'SIRKET', tip: 'Tedarik güncellendi',
      notlar: `${durum.ozet.gelen} / ${durum.ozet.gerekli} adet · ${durum.ozet.acik} kalem açık`,
      kullanici: ctx.kullanici.kod });
    return durum;
  },

  /**
   * Yüklenen tablonun satırlarını siparişin kalemleriyle eşleştirir.
   * HİÇBİR ŞEY YAZILMAZ; yalnız öneri döner, onayı kullanıcı verir.
   * Sütun adları her hafta değişebildiği için tedarikçi sütunları da
   * gelen başlıklardan okunur.
   */
  'POST /api/tedarik/:id/eslestir': async (ctx) => {
    const id = Number(ctx.params.id);
    tedarikErisimi(ctx, id);
    const d = db();
    const g = ctx.govde || {};
    const satirlar = Array.isArray(g.satirlar) ? g.satirlar : [];
    if (!satirlar.length) hata(400, 'Tabloda satır yok');

    const kalemler = d.prepare(
      'SELECT id, urun_adi, firma, adet FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(id);
    // Aday havuzu siparişin kendi kalemleridir; katalog aranmaz. Gelen tabloda
    // siparişte olmayan ürün varsa eşleşmez ve öyle raporlanır.
    const aday = kalemler.map((k) => ({ id: k.id, ad: k.urun_adi, firma: k.firma }));

    const girdiler = satirlar.map((r) => ({
      ham: String(r.urun_adi || ''), ad: String(r.urun_adi || '').trim(), adet: null,
    }));
    const eslesme = eslestir(girdiler, () => aday);

    const sonuc = satirlar.map((r, i) => {
      const e = eslesme[i];
      const secilen = e && e.adaylar && e.adaylar.length ? e.adaylar[0] : null;
      const kalem = secilen ? kalemler.find((k) => k.id === secilen.id) : null;
      const gecerli = e && e.durum !== 'yok' && kalem;
      return {
        satir: i + 1,
        gelen_ad: girdiler[i].ad,
        durum: !girdiler[i].ad ? 'bos' : (e ? e.durum : 'yok'),
        skor: e && e.adaylar && e.adaylar[0] ? Math.round(e.adaylar[0].skor * 100) / 100 : 0,
        teklif_satiri_id: gecerli ? kalem.id : null,
        eslesen_ad: gecerli ? kalem.urun_adi : null,
        gerekli: gecerli ? sayi(kalem.adet) : null,
        adaylar: (e && e.adaylar ? e.adaylar : []).slice(0, 4).map((a) => ({
          teklif_satiri_id: a.id, ad: a.ad, skor: Math.round(a.skor * 100) / 100 })),
        tedarikler: (Array.isArray(r.tedarikler) ? r.tedarikler : [])
          .filter((t) => t && t.ad && sayi(t.adet) !== 0)
          .map((t) => ({ ad: String(t.ad).trim(), adet: sayi(t.adet) })),
        notlar: metin(r.notlar),
      };
    });

    return {
      teklif_no: d.prepare('SELECT teklif_no FROM teklif WHERE id=?').get(id).teklif_no,
      satirlar: sonuc,
      ozet: {
        toplam: sonuc.length,
        kesin: sonuc.filter((x) => x.durum === 'kesin').length,
        supheli: sonuc.filter((x) => x.durum === 'supheli').length,
        yok: sonuc.filter((x) => x.durum === 'yok').length,
      },
    };
  },

  /* ── PERSONEL VE ATAMA ────────────────────────────────────────────── */

  'GET /api/personel': async (ctx) => {
    if (sinirliRol(ctx.kullanici.rol)) hata(403, 'Yetkiniz yok');
    const d = db();
    return {
      tanim: { yetkiler: YETKILER, rol_varsayilani: ROL_VARSAYILANI, rol_adi: ROL_ADI },
      liste: d.prepare('SELECT id,kod,ad,rol,aktif,yetki_json FROM kullanici ORDER BY rol, ad').all()
        .map((u) => ({
          id: u.id, kod: u.kod, ad: u.ad, rol: u.rol, aktif: u.aktif,
          yetkiler: kullaniciYetkileri(u),
          farklar: farklar(u),
          atama_sayisi: d.prepare('SELECT COUNT(*) c FROM tedarik_atama WHERE kullanici_id=?').get(u.id).c,
        })),
    };
  },

  'POST /api/personel': async (ctx) => {
    if (ctx.kullanici.rol !== 'SIRKET') hata(403, 'Yalnız şirket kullanıcısı personel açabilir');
    const g = ctx.govde || {};
    const kod = String(g.kod || '').trim().toLowerCase();
    if (!kod) hata(400, 'Kullanıcı kodu gerekli');
    if (!g.ad) hata(400, 'Ad gerekli');
    const pin = String(g.pin || '');
    if (pin.length < 6) hata(400, 'PIN en az 6 hane olmalı');
    /* Üç rol de açılabilir, ama sonuçları çok farklı: SIRKET her şeyi görür,
       OFIS teklif ve siparişi, TEDARIK yalnız kendisine atanan siparişin
       adetlerini. Ekranda bu anlatılır. Liste yetki.mjs'ten gelir. */
    const rol = ROLLER.includes(g.rol) ? g.rol : hata(400, 'Geçersiz rol');
    if (db().prepare('SELECT 1 FROM kullanici WHERE kod=?').get(kod)) hata(400, 'Bu kod zaten var');
    const r = db().prepare('INSERT INTO kullanici (kod,ad,rol,pin_hash,aktif) VALUES (?,?,?,?,1)')
      .run(kod, String(g.ad), rol, pinHashle(pin));
    return { id: Number(r.lastInsertRowid), kod, ad: g.ad, rol };
  },

  'PUT /api/personel/:id': async (ctx) => {
    if (ctx.kullanici.rol !== 'SIRKET') hata(403, 'Yetkiniz yok');
    const id = Number(ctx.params.id);
    const u = db().prepare('SELECT * FROM kullanici WHERE id=?').get(id);
    if (!u) hata(404, 'Personel bulunamadı');
    const g = ctx.govde || {};
    const kapatiliyor = g.aktif !== undefined && !g.aktif;
    if (u.kod === ctx.kullanici.kod && kapatiliyor) {
      hata(400, 'Kendi hesabınızı kapatamazsınız');
    }
    if (g.ad !== undefined) db().prepare('UPDATE kullanici SET ad=? WHERE id=?').run(String(g.ad), id);
    /* Rol sonradan değiştirilebilir. Son yönetici rolden düşürülürse sistemi
       kimse yönetemez; buna izin verilmez. */
    if (g.rol !== undefined && g.rol !== u.rol) {
      if (!ROLLER.includes(g.rol)) hata(400, 'Geçersiz rol');
      if (u.rol === 'SIRKET' && g.rol !== 'SIRKET') {
        const kalan = db().prepare(
          `SELECT COUNT(*) c FROM kullanici WHERE rol='SIRKET' AND aktif=1 AND id<>?`).get(id).c;
        if (!kalan) hata(400, 'Son yöneticinin rolü değiştirilemez');
      }
      db().prepare('UPDATE kullanici SET rol=? WHERE id=?').run(g.rol, id);
    }
    /* Kişi bazında yetki: yalnız rolden farklı olanlar saklanır. */
    if (g.yetkiler !== undefined) {
      const istenen = new Set(Array.isArray(g.yetkiler) ? g.yetkiler.filter((k) => YETKI_KODLARI.includes(k)) : []);
      const rol = g.rol !== undefined ? g.rol : u.rol;
      const taban = new Set(ROL_VARSAYILANI[rol] || []);
      const fark = {};
      for (const k of YETKI_KODLARI) {
        if (istenen.has(k) !== taban.has(k)) fark[k] = istenen.has(k) ? 1 : 0;
      }
      db().prepare('UPDATE kullanici SET yetki_json=? WHERE id=?')
        .run(Object.keys(fark).length ? JSON.stringify(fark) : null, id);
    }
    if (g.aktif !== undefined) db().prepare('UPDATE kullanici SET aktif=? WHERE id=?').run(g.aktif ? 1 : 0, id);
    /* Hesap kapatılıyorsa ya da PIN değişiyorsa o kullanıcının açık oturumları
       düşürülür; yoksa kapatılan hesap tarayıcısı açık kaldığı sürece çalışmaya
       devam eder. */
    if (kapatiliyor || g.pin) {
      let dustu = false;
      for (const [t, o] of oturumlar) if (o.kod === u.kod) { oturumlar.delete(t); dustu = true; }
      if (dustu) oturumKaydet();
    }
    if (g.pin) {
      if (String(g.pin).length < 6) hata(400, 'PIN en az 6 hane olmalı');
      db().prepare('UPDATE kullanici SET pin_hash=? WHERE id=?').run(pinHashle(String(g.pin)), id);
    }
    const son = db().prepare('SELECT id,kod,ad,rol,aktif,yetki_json FROM kullanici WHERE id=?').get(id);
    return { ...son, yetkiler: kullaniciYetkileri(son), farklar: farklar(son) };
  },

  /** Bir siparişi bir personele açar ya da kapatır. */
  'POST /api/tedarik/:id/atama': async (ctx) => {
    if (sinirliRol(ctx.kullanici.rol)) hata(403, 'Yetkiniz yok');
    const id = Number(ctx.params.id);
    tedarikErisimi(ctx, id);
    const g = ctx.govde || {};
    const kid = Number(g.kullanici_id);
    const u = db().prepare('SELECT * FROM kullanici WHERE id=?').get(kid);
    if (!u || u.rol !== 'TEDARIK') hata(400, 'Geçersiz personel');

    if (g.kaldir) {
      db().prepare('DELETE FROM tedarik_atama WHERE teklif_id=? AND kullanici_id=?').run(id, kid);
      aktiviteYaz({ teklif_id: id, katman: 'SIRKET', tip: 'Tedarik yetkisi kaldırıldı',
        notlar: u.ad, kullanici: ctx.kullanici.kod });
    } else {
      db().prepare(`INSERT INTO tedarik_atama (teklif_id,kullanici_id,atayan)
        VALUES (?,?,?) ON CONFLICT(teklif_id,kullanici_id) DO NOTHING`).run(id, kid, ctx.kullanici.kod);
      aktiviteYaz({ teklif_id: id, katman: 'SIRKET', tip: 'Tedarik yetkisi verildi',
        notlar: u.ad, kullanici: ctx.kullanici.kod });
    }
    return db().prepare(`
      SELECT a.kullanici_id, k.kod, k.ad FROM tedarik_atama a
        JOIN kullanici k ON k.id=a.kullanici_id WHERE a.teklif_id=?`).all(id);
  },

  'GET /api/tedarik/:id/atama': async (ctx) => {
    if (sinirliRol(ctx.kullanici.rol)) hata(403, 'Yetkiniz yok');
    const id = Number(ctx.params.id);
    tedarikErisimi(ctx, id);
    return db().prepare(`
      SELECT a.kullanici_id, k.kod, k.ad FROM tedarik_atama a
        JOIN kullanici k ON k.id=a.kullanici_id WHERE a.teklif_id=?`).all(id);
  },

  'GET /api/musteri/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    const m = db().prepare('SELECT * FROM musteri WHERE id=?').get(id);
    if (!m) hata(404, 'Müşteri bulunamadı');
    const kk = araciGorur(ctx.kullanici.rol) ? '' : `AND t.katman='SIRKET'`;
    const teklifler = db().prepare(`
      SELECT t.id,t.teklif_no,t.katman,t.tarih,t.durum,t.kur_snapshot,s.kod sirket_kod,s.renk sirket_renk
        FROM teklif t JOIN sirket s ON s.id=t.sirket_id
       WHERE t.musteri_id=? ${kk} ORDER BY t.tarih DESC, t.id DESC`).all(id);
    const ak = katmanSuzgeci(ctx.kullanici.rol);
    const aktiviteler = db().prepare(
      `SELECT * FROM aktivite WHERE musteri_id=? ${ak ? 'AND ' + ak : ''}
        ORDER BY tarih DESC LIMIT 50`).all(id);
    return { musteri: musteriSuz(m, ctx.kullanici.rol), teklifler, aktiviteler, cari: musteriCarisi(id, ctx.kullanici.rol, pazarSec(ctx)) };
  },

  'POST /api/musteri': async (ctx) => {
    const g = ctx.govde;
    if (!g.unvan) hata(400, 'Ünvan zorunlu');
    const r = db().prepare(`
      INSERT INTO musteri (unvan,ulke,sehir,adres,vergi_no,yetkili,email,telefon,temsilci,
        odeme_kosulu,para_birimi,risk_limiti,etiketler,notlar)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      g.unvan, metin(g.ulke), metin(g.sehir), metin(g.adres), metin(g.vergi_no), metin(g.yetkili),
      metin(g.email), metin(g.telefon), metin(g.temsilci),
      g.odeme_kosulu ?? '100% TT In Advance', g.para_birimi ?? 'USD', sayi(g.risk_limiti),
      metin(g.etiketler), metin(g.notlar));
    const id = Number(r.lastInsertRowid);
    aktiviteYaz({ musteri_id: id, tip: 'Müşteri oluşturuldu', kullanici: ctx.kullanici.kod });
    return db().prepare('SELECT * FROM musteri WHERE id=?').get(id);
  },

  'PUT /api/musteri/:id': async (ctx) => {
    const alanlar = ['unvan','ulke','sehir','adres','vergi_no','yetkili','email','telefon','temsilci',
      'odeme_kosulu','para_birimi','risk_limiti','etiketler','notlar','aktif'];
    // Aracı ile ilgili ayar yalnız aracı kullanıcısından kabul edilir
    if (araciGorur(ctx.kullanici.rol)) alanlar.push('araci_otomatik');
    const set = [], deger = [];
    for (const a of alanlar) if (ctx.govde[a] !== undefined) {
      set.push(`${a}=?`); deger.push(a === 'araci_otomatik' ? (ctx.govde[a] ? 1 : 0) : ctx.govde[a]);
    }
    if (!set.length) hata(400, 'Güncellenecek alan yok');
    deger.push(Number(ctx.params.id));
    db().prepare(`UPDATE musteri SET ${set.join(',')} WHERE id=?`).run(...deger);
    return musteriSuz(db().prepare('SELECT * FROM musteri WHERE id=?').get(Number(ctx.params.id)), ctx.kullanici.rol);
  },

  'DELETE /api/musteri/:id': async (ctx) => {
    db().prepare('UPDATE musteri SET aktif=0 WHERE id=?').run(Number(ctx.params.id));
    return { ok: true };
  },

  /* ---- Teklifler ---- */
  'GET /api/teklif': async (ctx) => {
    const rol = ctx.kullanici.rol;
    const kosul = ['1=1'];
    const deger = [];
    if (!araciGorur(rol)) kosul.push(`t.katman='SIRKET'`);
    else if (ctx.sorgu.katman) { kosul.push('t.katman=?'); deger.push(ctx.sorgu.katman); }
    kosul.push(pazarKosulu('t')); deger.push(pazarSec(ctx));
    if (ctx.sorgu.durum)   { kosul.push('t.durum=?');      deger.push(ctx.sorgu.durum); }
    /* Listede işaretlenen durumlar: ?durumlar=Taslak,Gönderildi. Verildiyse
       aramada da uygulanır; kullanıcı neyi görmek istediğini seçmiştir. */
    const durumlar = ctx.sorgu.durumlar !== undefined
      ? String(ctx.sorgu.durumlar).split(',').map((x) => x.trim()).filter((x) => DURUMLAR.includes(x)) : null;
    if (durumlar) {
      if (!durumlar.length) kosul.push('0');
      else { kosul.push(`t.durum IN (${durumlar.map(() => '?').join(',')})`); deger.push(...durumlar); }
    }

    /* Onaylanan teklif siparişe döner ve Siparişler ekranına geçer; teklif
       listesinde ikinci kez durmaz. Aramada bulunabilsin diye kapatılabilir:
       ?siparis=1 ile hepsi, ?siparis=yalniz ile yalnız siparişler gelir.
       Belirli bir numara arandığında da süzgeç uygulanmaz, kayıp gibi
       görünmesin. */
    if (!ctx.sorgu.q && !ctx.sorgu.durum && !durumlar) {
      if (ctx.sorgu.siparis === 'yalniz') {
        kosul.push(`t.durum IN (${SIPARIS_DURUMLARI.map(() => '?').join(',')})`);
        deger.push(...SIPARIS_DURUMLARI);
      } else if (ctx.sorgu.siparis !== '1') {
        kosul.push(`t.durum IN (${TEKLIF_DURUMLARI.map(() => '?').join(',')})`);
        deger.push(...TEKLIF_DURUMLARI);
      }
    }
    if (ctx.sorgu.sirket)  { kosul.push('t.sirket_id=?');  deger.push(Number(ctx.sorgu.sirket)); }
    if (ctx.sorgu.musteri) { kosul.push('t.musteri_id=?'); deger.push(Number(ctx.sorgu.musteri)); }
    if (ctx.sorgu.q) {
      // SQLite'ta çift tırnak sütun adıdır; boş metin tek tırnakla yazılmalı
      kosul.push(`(lower(t.teklif_no) LIKE ? OR lower(COALESCE(m.unvan,'')) LIKE ?)`);
      const q = `%${String(ctx.sorgu.q).toLocaleLowerCase('tr-TR')}%`;
      deger.push(q, q);
    }
    const rows = db().prepare(`
      SELECT t.id,t.teklif_no,t.katman,t.kaynak_teklif_id,t.tarih,t.durum,t.gecerlilik,t.para_birimi,t.usd_paritesi,
             t.kur_snapshot,t.navlun_yansitilan,
             s.kod sirket_kod,s.ticari_ad sirket_ad,s.renk sirket_renk,
             m.unvan musteri_unvan,m.ulke musteri_ulke
        FROM teklif t JOIN sirket s ON s.id=t.sirket_id
        LEFT JOIN musteri m ON m.id=t.musteri_id
       WHERE ${kosul.join(' AND ')}
       ORDER BY t.tarih DESC, t.id DESC LIMIT 500`).all(...deger);

    // Her teklif için özet tutar (hesap çekirdeğinden, tutarlılık için)
    const satirStmt = db().prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const tamStmt = db().prepare('SELECT * FROM teklif WHERE id=?');
    const tahStmt = db().prepare('SELECT COALESCE(SUM(tutar),0) t FROM tahsilat_dagitim WHERE teklif_id=?');
    const kontrolStmt = rol === 'ARACI'
      ? db().prepare('SELECT COUNT(*) n FROM araci_senkron WHERE araci_teklif_id=? AND goruldu=0') : null;
    return rows.map((r) => {
      const tam = tamStmt.get(r.id);
      const sat = siraliSatir(satirStmt.all(r.id));
      // Aracı teklifinin maliyet tabanı şirket fiyatıdır; katalogdan hesaplanmaz
      let h = null;
      if (tam.katman === 'ARACI' && tam.kaynak_teklif_id) {
        const kt = tamStmt.get(tam.kaynak_teklif_id);
        if (kt) {
          const kh = hesapla(satirlariCevir(siraliSatir(satirStmt.all(kt.id))), teklifParametresi(kt));
          h = hesaplaAraci(kh, satirlariCevir(sat), { ...teklifParametresi(tam), araciSevkiyatGideriUSD: tam.sevkiyat_gideri_usd });
        }
      }
      if (!h) h = hesapla(satirlariCevir(sat), teklifParametresi(tam));
      const tahsil = tahStmt.get(r.id).t;
      // Bakiye faturalanacak tutardan: sevkiyatla kapanan eksik düşülür
      const faturalanan = h.toplam.genelToplamUSD + adetFarkiTutari(tam, sat, h);
      return {
        ...r,
        satir_sayisi: h.toplam.satirSayisi,
        toplam_usd: h.toplam.genelToplamUSD,
        maliyet_usd: h.toplam.toplamMaliyetUSD,
        kar_usd: h.toplam.netKarUSD,
        marj_yuzde: h.toplam.ortalamaMarjYuzde,
        tahsil_edilen: tahsil,
        // Bakiye yalnız siparişte anlamlıdır; teklif borç yazmaz
        bakiye: siparisMi(r.durum) ? faturalanan - tahsil : null,
        kontrol_bekleyen: kontrolStmt && tam.katman === 'ARACI' ? kontrolStmt.get(r.id).n : 0,
        ...(kontrolStmt && tam.katman === 'SIRKET'
          ? { araci_kopya_var: !!db().prepare(`SELECT 1 FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(r.id) } : {}),
      };
    });
  },

  'GET /api/teklif/:id': async (ctx) => teklifYukle(Number(ctx.params.id), ctx.kullanici.rol),

  /**
   * Son satış fiyatı. Teklif hazırlanırken her ürün için, istenen katmanda:
   *   musteri : bu müşteriye en son siparişe dönmüş satış fiyatı
   *   genel   : herhangi bir müşteriye en son satış fiyatı
   * Yalnız siparişe dönmüş teklifler sayılır (Onaylandı ve sonrası).
   * Katmanlar karışmaz: aracı olmayan kullanıcı hangi katmanı isterse istesin
   * şirket fiyatını alır.
   */
  'POST /api/son-fiyat': async (ctx) => {
    const g = ctx.govde || {};
    const katman = katmanSec(ctx, g.katman === 'ARACI' ? 'ARACI' : 'SIRKET');
    const urunler = Array.isArray(g.urunler) ? g.urunler.slice(0, 500) : [];
    if (!urunler.length) return {};
    const d = db();
    const musteriId = Number(g.musteri_id) || null;
    const norm = (s) => String(s || '').toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ').trim();

    // İstenen ürünler: katalog kimliğiyle, yoksa adıyla eşleşir
    const kimlige = new Map(), ada = new Map();
    for (const u of urunler) {
      if (!u || !u.anahtar) continue;
      if (u.urun_id) {
        const k = Number(u.urun_id);
        if (!kimlige.has(k)) kimlige.set(k, new Set());
        kimlige.get(k).add(u.anahtar);
      }
      const a = norm(u.urun_adi);
      if (a) { if (!ada.has(a)) ada.set(a, new Set()); ada.get(a).add(u.anahtar); }
    }

    const siparisler = d.prepare(`
      SELECT t.*, m.unvan musteri_unvan FROM teklif t
        LEFT JOIN musteri m ON m.id = t.musteri_id
       WHERE t.katman = ? AND t.id <> ?
         AND t.durum IN (${SIPARIS_DURUMLARI.map(() => '?').join(',')})
       ORDER BY COALESCE(t.siparis_tarihi, t.tarih) DESC, t.id DESC`)
      .all(katman, Number(g.haric_teklif_id) || 0, ...SIPARIS_DURUMLARI);
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');

    /* Geçmiş fiyat bu teklifin para birimine çevrilir. Pharmadox'a 14,20 $
       verilmiş Trajenta EUR teklifte 14,20 € görünüyordu: sembol değişmiş,
       tutar çevrilmemişti. Çevrim USD üzerinden: kaynak teklifin paritesiyle
       USD'ye, bu teklifin paritesiyle hedef para birimine. */
    const hedef = Number(g.haric_teklif_id) ? kaynakStmt.get(Number(g.haric_teklif_id)) : null;
    const hedefPB = (hedef && hedef.para_birimi) || (g.para_birimi === 'EUR' ? 'EUR' : 'USD');
    const hedefParite = hedefPB === 'USD' ? 1 : (sayi(hedef && hedef.usd_paritesi) || sayi(g.usd_paritesi) || 0);

    const sonuc = {};
    for (const t of siparisler) {
      const sat = satirStmt.all(t.id);
      const ilgili = sat.map((r) => new Set([
        ...(kimlige.get(Number(r.urun_id)) || []), ...(ada.get(norm(r.urun_adi)) || [])]));
      if (!ilgili.some((s) => s.size)) continue;

      // Satış fiyatı ekranda görünen ve faturalanan fiyatla aynı hesaptan
      const { h } = teklifHesabi(t, satirStmt, kaynakStmt);
      const kaynakPB = t.para_birimi || 'USD';
      const kaynakParite = sayi(t.usd_paritesi) || 1;
      const cevir = kaynakPB !== hedefPB;
      if (cevir && !(hedefParite > 0)) continue;   // parite bilinmeden çevrilmiş rakam önerilmez

      sat.forEach((r, i) => {
        if (!ilgili[i].size) return;
        const kaynakFiyat = sayi((h.satirlar[i] || {}).birimFiyatUSD);
        if (kaynakFiyat <= 0) return;
        const fiyat = cevir ? (kaynakFiyat * kaynakParite) / hedefParite : kaynakFiyat;
        const kayit = {
          // fiyat bu teklifin para birimindedir; kaynak_* sipariştekinin aynısı
          fiyat: Math.round(fiyat * 10000) / 10000,
          para_birimi: hedefPB,
          kaynak_fiyat: Math.round(kaynakFiyat * 10000) / 10000,
          kaynak_para_birimi: kaynakPB,
          cevrildi: cevir,
          tarih: t.siparis_tarihi || t.tarih,
          teklif_id: t.id, teklif_no: t.teklif_no,
          musteri_id: t.musteri_id, musteri_unvan: t.musteri_unvan,
        };
        for (const anahtar of ilgili[i]) {
          const s = sonuc[anahtar] || (sonuc[anahtar] = {});
          // Siparişler yeniden eskiye geliyor: ilk bulunan en sonuncudur
          if (!s.genel) s.genel = kayit;
          if (musteriId && t.musteri_id === musteriId && !s.musteri) s.musteri = kayit;
        }
      });
    }
    return sonuc;
  },

  'POST /api/teklif': async (ctx) => {
    const g = ctx.govde || {};
    const rol = ctx.kullanici.rol;
    const katman = g.katman === 'ARACI' ? 'ARACI' : 'SIRKET';
    if (katman === 'ARACI' && rol !== 'ARACI') hata(403, 'Bu katmanda kayıt açma yetkiniz yok');

    const p = parametreOku();
    const pazar = pazarSec(ctx, g.pazar);
    const ic = icPazar(pazar);
    const sirketId = Number(g.sirket_id) || db().prepare('SELECT id FROM sirket WHERE aktif=1 ORDER BY sira LIMIT 1').get().id;
    const no = g.teklif_no || teklifNoUret(sirketId, katman, null);
    const m = g.musteri_id ? db().prepare('SELECT * FROM musteri WHERE id=?').get(Number(g.musteri_id)) : null;

    const r = db().prepare(`
      INSERT INTO teklif (teklif_no,katman,sirket_id,musteri_id,tarih,gecerlilik,durum,
        teslim_sekli,teslim_yeri,odeme_kosulu,
        bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,ship_unvan,ship_adres,ship_yetkili,
        kur_snapshot,kur_kaynagi,kur_zaman,kdv_orani_snapshot,araci_orani_snapshot,
        global_marj_yuzde,marj_esigi_uyari,dagitim_anahtari,banka_orani,komisyon_orani,
        vade_gun,yillik_faiz,hazirlayan,notlar,banka_goster,pazar,para_birimi)
      VALUES (?,?,?,?,?,?,'Taslak',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?)`).run(
      no, katman, sirketId, m ? m.id : null,
      g.tarih || new Date().toISOString().slice(0, 10),
      g.gecerlilik || p.varsayilan_gecerlilik || '7 days',
      g.teslim_sekli || (ic ? (p.varsayilan_teslim_ic || 'Depodan teslim') : (p.varsayilan_teslim || 'EXW')),
      metin(g.teslim_yeri),
      g.odeme_kosulu || (m && m.odeme_kosulu)
        || (ic ? (p.varsayilan_odeme_ic || 'Peşin') : (p.varsayilan_odeme || '100% TT In Advance')),
      m ? m.unvan : null, m ? m.adres : null, m ? m.yetkili : null, m ? m.vergi_no : null,
      m ? m.unvan : null, m ? m.adres : null, m ? m.yetkili : null,
      ic ? 1 : sayi(g.kur_snapshot, sayi(p.satis_kuru_tl_usd, 48)),
      ic ? 'ic-pazar' : (g.kur_kaynagi || 'parametre'), new Date().toISOString(),
      sayi(p.kdv_orani, 0.10), sayi(p.araci_orani, 0.05),
      /* İç pazarda marj ayrı ayarlanır: rekabet sert, maliyet tabanı farklı.
         Ayrı değer girilmemişse genel marj kullanılır. */
      sayi(g.global_marj_yuzde, ic
        ? sayi(p.global_marj_yuzde_ic, sayi(p.global_marj_yuzde, 20))
        : sayi(p.global_marj_yuzde, 20)),
      sayi(p.marj_esigi_uyari, 12),
      p.dagitim_anahtari || 'deger', sayi(p.banka_orani), sayi(p.komisyon_orani),
      sayi(p.vade_gun), sayi(p.yillik_faiz), ctx.kullanici.ad, metin(g.notlar),
      pazar, pazarParaBirimi(pazar));

    const id = Number(r.lastInsertRowid);
    aktiviteYaz({ musteri_id: m ? m.id : null, teklif_id: id, katman, tip: 'Teklif oluşturuldu', notlar: no, kullanici: ctx.kullanici.kod });
    /* Aracı kopyası şirket teklifiyle birlikte açılır; aracı sonradan
       "kopya oluştur" demek zorunda kalmaz. Şirket kullanıcısına dönmez. */
    if (katman === 'SIRKET') otomatikKopyaGerekirse(id, ctx.kullanici);
    return teklifYukle(id, rol);
  },

  /**
   * Teklifin para birimini değiştirir (USD ⇄ EUR). Ürün kararı
   * (12.10.2026): fiyatlar TL maliyetten yeni kurla yeniden hesaplanır.
   *   Kilitsiz satır  marj aynı kalır; TL maliyet yeni kura bölünür.
   *   Kilitli satır   o anki marjı korunur; yeni maliyetten yeni fiyat.
   *   Elle maliyet, navlun, sevkiyat gideri  tutardır; pariteyle çevrilir.
   * Bağlı aracı kopyası birlikte çevrilir. Parası, tedariki ya da sevkiyatı
   * olan kayıt çevrilmez; ödeme ve belge eski para birimiyle bağlanmıştır.
   */
  'POST /api/teklif/:id/para-birimi': async (ctx) => {
    const d = db();
    const g = ctx.govde || {};
    /* İç pazar tek para birimlidir. Dönüştürme açılırsa iç pazar listesine
       dövizli kayıt düşer ve sekmenin toplamı anlamsızlaşır. */
    {
      const kayit = d.prepare('SELECT pazar FROM teklif WHERE id=?').get(Number(ctx.params.id));
      if (kayit && icPazar(kayit.pazar)) hata(400, 'İç pazar teklifleri TL cinsindendir, para birimi değiştirilemez');
    }
    const rol = ctx.kullanici.rol;
    if (!['SIRKET', 'OFIS', 'ARACI'].includes(rol)) hata(403, 'Yetki yok');
    let t = d.prepare('SELECT * FROM teklif WHERE id=?').get(Number(ctx.params.id));
    if (!t || (!araciGorur(rol) && t.katman === 'ARACI')) hata(404, 'Teklif bulunamadı');
    if (t.katman === 'ARACI' && t.kaynak_teklif_id) {
      hata(400, 'Para birimi şirket teklifinden gelir; şirket teklifinde değiştirin.');
    }
    const yeniPB = g.para_birimi === 'EUR' ? 'EUR' : g.para_birimi === 'USD' ? 'USD' : null;
    if (!yeniPB) hata(400, 'Para birimi USD ya da EUR olmalı');
    const eskiPB = t.para_birimi || 'USD';
    if (yeniPB === eskiPB) hata(400, `Teklif zaten ${yeniPB}`);

    const kopyalar = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).all(t.id);
    for (const x of [t, ...kopyalar]) {
      const var1 = (tb) => d.prepare(`SELECT 1 FROM ${tb} WHERE teklif_id=? LIMIT 1`).get(x.id);
      if (var1('tahsilat_dagitim')) hata(400, 'Tahsilat dağıtılmış teklifin para birimi değiştirilemez');
      if (var1('sevkiyat_satiri')) hata(400, 'Sevkiyatı olan teklifin para birimi değiştirilemez');
      if (var1('tedarik') || x.tedarike_aktarim) hata(400, 'Tedarike aktarılmış teklifin para birimi değiştirilemez');
    }

    // Kurlar: TCMB'den, istenirse elle
    const k = await tcmbKuru();
    const tlUsd = sayi(g.kur_usd) || (k.ok ? k.kur : 0);
    const tlEur = sayi(g.kur_eur) || (k.ok ? k.eur : 0);
    if (!(tlUsd > 0) || !(tlEur > 0)) hata(400, 'Kur alınamadı; USD ve EUR kurunu elle girin');
    const yeniKur = yeniPB === 'EUR' ? tlEur : tlUsd;
    const eskiKur = sayi(t.kur_snapshot);
    // 1 eski birim = carpan yeni birim (bugünkü kurlarla)
    const carpan = eskiPB === 'USD' ? tlUsd / tlEur : tlEur / tlUsd;
    const yeniParite = yeniPB === 'EUR' ? tlEur / tlUsd : 1;
    const r2 = (x) => Math.round(x * 100) / 100;
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');

    // Kilitli satırın marjı çevirmeden önce okunur
    const kilitliMarjlar = (x) => {
      const { sat, h } = teklifHesabi(x, satirStmt, kaynakStmt);
      const m = new Map();
      sat.forEach((r, i) => {
        if (r.kilitli && r.elle_fiyat_usd !== null && r.elle_fiyat_usd !== undefined) {
          m.set(r.id, h.satirlar[i] ? h.satirlar[i].marjYuzde : null);
        }
      });
      return m;
    };
    const sirketMarj = kilitliMarjlar(t);
    const kopyaMarj = new Map(kopyalar.map((a) => [a.id, kilitliMarjlar(a)]));
    const onceTutar = teklifTutari(t, satirStmt, kaynakStmt);

    d.exec('BEGIN');
    try {
      const baslik = d.prepare(`UPDATE teklif SET para_birimi=?, kur_snapshot=?, kur_kaynagi=?, kur_zaman=?,
          usd_paritesi=?, kurus_yuvarla=1,
          navlun_yansitilan=ROUND(COALESCE(navlun_yansitilan,0)*?,2), navlun_gercek=ROUND(COALESCE(navlun_gercek,0)*?,2),
          sevkiyat_gideri_usd=ROUND(COALESCE(sevkiyat_gideri_usd,0)*?,2), guncelleme=datetime('now') WHERE id=?`);
      const kaynakAdi = (k.ok && !g.kur_usd && !g.kur_eur ? 'TCMB ' + k.tarih : 'elle') + ` · ${eskiPB}→${yeniPB}`;
      for (const x of [t, ...kopyalar]) {
        baslik.run(yeniPB, yeniKur, kaynakAdi, new Date().toISOString(), yeniParite, carpan, carpan, carpan, x.id);
        // Tutar olarak girilmiş maliyetler pariteyle çevrilir
        d.prepare(`UPDATE teklif_satiri SET
            elle_maliyet_usd = CASE WHEN elle_maliyet_usd IS NULL THEN NULL ELSE elle_maliyet_usd*? END,
            sabit_cekirdek_usd = CASE WHEN sabit_cekirdek_usd IS NULL THEN NULL ELSE sabit_cekirdek_usd*? END,
            birim_degisken_gider_usd = COALESCE(birim_degisken_gider_usd,0)*?
          WHERE teklif_id=?`).run(carpan, carpan, carpan, x.id);
      }
      // Kilitli satırlar: korunan marjla yeni maliyetten yeni fiyat (önce şirket, sonra kopya)
      const kilitYaz = (x, marjlar) => {
        if (!marjlar.size) return;
        const taze = kaynakStmt.get(x.id);
        const { sat, h } = teklifHesabi(taze, satirStmt, kaynakStmt);
        const yaz = d.prepare('UPDATE teklif_satiri SET elle_fiyat_usd=? WHERE id=?');
        sat.forEach((r, i) => {
          if (!marjlar.has(r.id) || !h.satirlar[i]) return;
          const m = marjlar.get(r.id);
          const maliyet = h.satirlar[i].birimMaliyetUSD;
          const fiyat = m !== null && m < 99.9 ? maliyet / (1 - m / 100) : sayi(r.elle_fiyat_usd) * carpan;
          yaz.run(r2(fiyat), r.id);
        });
      };
      kilitYaz(t, sirketMarj);
      for (const a of kopyalar) kilitYaz(a, kopyaMarj.get(a.id));
      t = kaynakStmt.get(t.id);
      const sonraTutar = teklifTutari(t, satirStmt, kaynakStmt);
      aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: t.id, katman: t.katman, tip: 'Para birimi değişti',
        notlar: `${eskiPB} → ${yeniPB} · kur ${eskiKur} → ${yeniKur} ₺ · fiyatlar TL maliyetten yeniden hesaplandı · `
          + `tutar ${onceTutar.toFixed(2)} ${eskiPB} → ${sonraTutar.toFixed(2)} ${yeniPB}`,
        kullanici: ctx.kullanici.kod });
      for (const a of kopyalar) {
        aktiviteYaz({ musteri_id: a.musteri_id, teklif_id: a.id, katman: 'ARACI', tip: 'Para birimi değişti',
          notlar: `şirketten · ${eskiPB} → ${yeniPB}`, kullanici: ctx.kullanici.kod });
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Para birimi değiştirilemedi: ' + e.message); }
    return teklifYukle(t.id, rol);
  },

  'PUT /api/teklif/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    const d = db();
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Teklif bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');

    /* Sipariş aşamasındaki teklifte ticari alanlar kilitlidir. Kilidi
       açmak için sipariş numarasının yazılması istenir; şifreden daha
       etkilidir, çünkü ne değiştirdiğinize bakmaya zorlar. Yetki role
       bağlıdır: şifre paylaşılır, rol paylaşılmaz. */
    const siparis = !!t.siparis_tarihi && t.durum !== 'Kaybedildi';
    const oncekiDurum = siparis ? ticariDurum(id) : null;

    /* Şirket teklifinin aracı kopyası varsa kayıttan önceki hali alınır;
       kayıttan sonra kopya eşitlenir ve fark aracıya uyarı olarak yazılır. */
    const araciOnce = t.katman === 'SIRKET' ? araciAnlikGoruntu(id) : null;

    /* Şirkete bağlı aracı kopyasında kalem, ürün ve adet şirketten gelir.
       Aracı tarafında değiştirilirse bir sonraki şirket kaydında ezilir ve
       satır eşleşmesi bozulur; baştan kabul edilmez. */
    if (t.katman === 'ARACI' && t.kaynak_teklif_id && Array.isArray(ctx.govde.satirlar)) {
      const mevcut = new Map(d.prepare('SELECT id, urun_id, urun_adi, adet FROM teklif_satiri WHERE teklif_id=?')
        .all(id).map((r) => [r.id, r]));
      const gelen = ctx.govde.satirlar;
      const yapisal = gelen.length !== mevcut.size || gelen.some((x) => {
        const m = mevcut.get(Number(x.id));
        return !m || Math.abs(sayi(x.adet) - sayi(m.adet)) > 1e-9
          || String(x.urun_id ?? '') !== String(m.urun_id ?? '');
      });
      if (yapisal) {
        hata(400, 'Bu aracı kopyası şirket teklifine bağlı. Kalem ekleme, çıkarma, ürün ve adet '
          + 'değişikliği şirket teklifinde yapılır ve buraya kendiliğinden yansır.');
      }
    }

    const alanlar = ['teklif_no','sirket_id','musteri_id','tarih','gecerlilik','durum','teslim_sekli',
      'teslim_yeri','odeme_kosulu','bill_unvan','bill_adres','bill_yetkili','bill_vergi_no',
      'ship_unvan','ship_adres','ship_yetkili','kur_snapshot','kur_kaynagi','global_marj_yuzde',
      'marj_esigi_uyari','sevkiyat_gideri_usd','dagitim_anahtari','banka_orani','komisyon_orani',
      'vade_gun','yillik_faiz','navlun_yansitilan','navlun_gercek','banka_goster','notlar',
      'hazirlayan','onaylayan','kayip_nedeni','usd_paritesi'];
    /* Şirkete bağlı aracı kopyasında yalnız aracıya ait alanlar yazılır:
       marj, uyarı eşiği, kendi navlunu, gider ve notlar. Kimlik, müşteri,
       koşullar ve kur şirket teklifinden gelir; gönderilse de yok sayılır. */
    const ARACI_ALANLARI = ['global_marj_yuzde', 'marj_esigi_uyari', 'sevkiyat_gideri_usd', 'navlun_yansitilan',
      'banka_orani', 'komisyon_orani', 'banka_goster', 'notlar', 'hazirlayan', 'onaylayan'];
    const yazilabilir = t.katman === 'ARACI' && t.kaynak_teklif_id
      ? alanlar.filter((a) => ARACI_ALANLARI.includes(a)) : alanlar;
    const set = [], deger = [];
    for (const a of yazilabilir) {
      if (ctx.govde[a] !== undefined) { set.push(`${a}=?`); deger.push(a === 'banka_goster' ? bool(ctx.govde[a]) : ctx.govde[a]); }
    }
    /* Başlık ve satırlar TEK işlemde yazılır. Sipariş kilidi devreye
       girerse tamamı geri alınır; yarım kaydedilmiş bir sipariş kalmaz. */
    d.exec('BEGIN');
    try {
      if (set.length) {
        set.push(`guncelleme=datetime('now')`);
        deger.push(id);
        d.prepare(`UPDATE teklif SET ${set.join(',')} WHERE id=?`).run(...deger);
      }

      /* Satırlar id KORUNARAK güncellenir. Sil-yeniden-yaz yapılırsa
         sevkiyat satırlarının teklif satırına bağı kopar (ON DELETE SET NULL)
         ve aracı belgesi fiyatı bulamaz. Bu bir kez yaşandı. */
      if (Array.isArray(ctx.govde.satirlar)) {
        // Kayıttan önceki çıplak maliyetler: değişeni kalıcı maliyete çevirmek için
        const eskiTaban = new Map(d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?').all(id)
          .map((r) => [r.id, tabanTL(r)]));
        const mevcutSatir = new Set(d.prepare(
          'SELECT id FROM teklif_satiri WHERE teklif_id=?').all(id).map((r) => r.id));
        const kalanSatir = new Set();
        for (const x of ctx.govde.satirlar) {
          const sid = Number(x.id);
          if (sid && mevcutSatir.has(sid)) kalanSatir.add(sid);
        }
        for (const eskiId of mevcutSatir) {
          if (!kalanSatir.has(eskiId)) d.prepare('DELETE FROM teklif_satiri WHERE id=?').run(eskiId);
        }
        const ins = d.prepare(`
          INSERT INTO teklif_satiri (teklif_id,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
            depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,sabit_cekirdek_usd,
            elle_maliyet_usd,adet,birim_degisken_gider_usd,marj_yuzde,ozel_marj,elle_fiyat_usd,kilitli,notlar)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
        const gnc = d.prepare(`
          UPDATE teklif_satiri SET sira=?, urun_id=?, barkod=?, urun_adi=?, firma=?, mensei=?,
            etken_madde=?, depocu_fiyati_tl=?, indirimli_depocu_fiyati_tl=?, iskonto_uygulandi=?,
            sabit_cekirdek_usd=?, elle_maliyet_usd=?, adet=?, birim_degisken_gider_usd=?,
            marj_yuzde=?, ozel_marj=?, elle_fiyat_usd=?, kilitli=?, notlar=?
           WHERE id=? AND teklif_id=?`);

        ctx.govde.satirlar.forEach((s, i) => {
          const ind = s.indirimli_depocu_fiyati_tl;
          const alan = [i + 1, s.urun_id ?? null, metin(s.barkod), s.urun_adi || '(isimsiz)',
            metin(s.firma), metin(s.mensei), metin(s.etken_madde),
            s.depocu_fiyati_tl ?? null, ind ?? null,
            ind != null && Number(ind) > 0 ? 1 : 0,
            s.sabit_cekirdek_usd ?? null,
            s.elle_maliyet_usd === null || s.elle_maliyet_usd === undefined || s.elle_maliyet_usd === ''
              ? null : sayi(s.elle_maliyet_usd),
            sayi(s.adet, 1), sayi(s.birim_degisken_gider_usd), sayi(s.marj_yuzde, 20),
            bool(s.ozel_marj),
            s.elle_fiyat_usd === null || s.elle_fiyat_usd === undefined || s.elle_fiyat_usd === '' ? null : sayi(s.elle_fiyat_usd),
            bool(s.kilitli), metin(s.notlar)];
          const sid = Number(s.id);
          if (sid && kalanSatir.has(sid)) gnc.run(...alan, sid, id);
          else ins.run(id, ...alan);
        });
        // Bağlı aracı kopyasında ekrandaki sıralama kayda geçmez; sıra şirketten gelir
        if (t.katman === 'ARACI' && t.kaynak_teklif_id) araciSiraOnar(id);
        // Şirket teklifinde değiştirilen çıplak maliyet ürünün yeni kalıcı maliyeti olur
        if (t.katman === 'SIRKET') ctx.maliyetGuncellenen = maliyetDegisiklikleriniIsle(t, eskiTaban, ctx.kullanici);
      }

      /* Sipariş içeriği değiştiyse: yetki, onay, kayıt. Denetim işlem
         içinde yapılır; reddedilirse yazılanların tamamı geri alınır. */
      if (siparis) {
        const farklar = ticariFarklar(oncekiDurum, ticariDurum(id));
        if (farklar.length) {
          const yetkili = t.katman === 'ARACI' ? 'ARACI' : 'SIRKET';
          const kapali = ['Sevk Edildi', 'Tahsil Edildi', 'Kapandı'].includes(t.durum);

          if (ctx.kullanici.rol !== yetkili) {
            d.exec('ROLLBACK');
            hata(403, `${t.teklif_no} sipariş aşamasında. Ticari alanları yalnız ` +
              `${yetkili === 'ARACI' ? 'aracı' : 'şirket'} kullanıcısı değiştirebilir.`);
          }
          if (String(ctx.govde.onay_no || '').trim() !== t.teklif_no) {
            d.exec('ROLLBACK');
            hata(409, JSON.stringify({
              kod: 'SIPARIS_KILITLI', teklif_no: t.teklif_no, durum: t.durum,
              kapali, farklar: farklar.map(farkMetni),
              mesaj: kapali
                ? `${t.teklif_no} sevk edilmiş. Değişiklik kesilmiş belgeyle uyuşmayacak.`
                : `${t.teklif_no} onaylanmış bir sipariş.`,
            }));
          }

          const rev = sayi(t.revizyon_no) + 1;
          d.prepare('UPDATE teklif SET revizyon_no=?, icerik_ozeti=? WHERE id=?')
            .run(rev, icerikOzeti(id), id);
          araciKopyasiniEsitle(id, araciOnce, t, ctx.kullanici);
          d.exec('COMMIT');
          if (t.katman === 'SIRKET') otomatikKopyaGerekirse(id, ctx.kullanici);

          aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
            tip: 'Revizyon RVZ' + rev,
            notlar: farklar.slice(0, 6).map(farkMetni).join(' | ')
              + (farklar.length > 6 ? ` (+${farklar.length - 6} değişiklik daha)` : ''),
            kullanici: ctx.kullanici.kod });
          if (kapali) {
            aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
              tip: 'UYARI: sevk sonrası değişiklik',
              notlar: 'Kesilmiş belge artık kayıtla uyuşmuyor olabilir',
              kullanici: ctx.kullanici.kod });
          }
          return { ...teklifYukle(id, ctx.kullanici.rol), maliyet_guncellenen: ctx.maliyetGuncellenen || [] };
        }
      }

      // Sipariş değilse ya da ticari bir şey değişmediyse mühür tazelenir
      const yeniOzet = icerikOzeti(id);
      if (yeniOzet !== t.icerik_ozeti) {
        d.prepare('UPDATE teklif SET icerik_ozeti=? WHERE id=?').run(yeniOzet, id);
      }
      araciKopyasiniEsitle(id, araciOnce, t, ctx.kullanici);
      d.exec('COMMIT');
      // Müşteri sonradan seçildiyse ve aracı üzerinden çalışılıyorsa kopya şimdi açılır
      if (t.katman === 'SIRKET') otomatikKopyaGerekirse(id, ctx.kullanici);
    } catch (e) {
      try { d.exec('ROLLBACK'); } catch { /* zaten kapalı */ }
      if (e instanceof ApiHata) throw e;
      hata(500, 'Kaydedilemedi: ' + e.message);
    }
    return { ...teklifYukle(id, ctx.kullanici.rol), maliyet_guncellenen: ctx.maliyetGuncellenen || [] };
  },

  /** Aracı, şirketten gelen değişiklikleri kontrol ettiğini işaretler. */
  'POST /api/teklif/:id/senkron-goruldu': async (ctx) => {
    if (ctx.kullanici.rol !== 'ARACI') hata(403, 'Bu işlem yalnızca aracı kullanıcısına açıktır');
    const id = Number(ctx.params.id);
    const t = db().prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t || t.katman !== 'ARACI') hata(404, 'Teklif bulunamadı');
    const n = db().prepare(`UPDATE araci_senkron SET goruldu=1, goren=?, gorulme_tarihi=datetime('now')
       WHERE araci_teklif_id=? AND goruldu=0`).run(ctx.kullanici.kod, id).changes;
    if (n) aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: 'ARACI', tip: 'Şirket değişiklikleri kontrol edildi',
      notlar: `${n} değişiklik kaydı`, kullanici: ctx.kullanici.kod });
    return { ok: true, isaretlenen: n };
  },

  'DELETE /api/teklif/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    const d = db();
    const rol = ctx.kullanici.rol;
    if (rol === 'TEDARIK') hata(403, 'Yetki yok');
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Teklif bulunamadı');
    if (!araciGorur(rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
    // Kazayla silinmesin: teklif numarası yazılarak onaylanır
    if (String((ctx.govde && ctx.govde.onay_no) || ctx.sorgu.onay_no || '').trim() !== t.teklif_no) {
      hata(400, `Silmek için teklif numarasını (${t.teklif_no}) yazın`);
    }
    const engel = silmeEngeli(t, rol);
    if (engel) hata(400, engel);

    const kopyalar = t.katman === 'SIRKET'
      ? d.prepare(`SELECT id FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).all(t.id).map((r) => r.id) : [];
    const veri = { ana: teklifAnlikKopya(t.id), kopyalar: kopyalar.map(teklifAnlikKopya) };
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const tutar = teklifTutari(t, satirStmt, kaynakStmt);
    const musteri = t.musteri_id ? d.prepare('SELECT unvan FROM musteri WHERE id=?').get(t.musteri_id) : null;

    d.exec('BEGIN');
    try {
      d.prepare(`INSERT INTO silinen_teklif (teklif_id, teklif_no, katman, durum, musteri_unvan, tutar_usd, veri, silen)
        VALUES (?,?,?,?,?,?,?,?)`).run(t.id, t.teklif_no, t.katman, t.durum, musteri ? musteri.unvan : null,
        tutar, JSON.stringify(veri), ctx.kullanici.kod);
      for (const k of kopyalar) d.prepare('DELETE FROM teklif WHERE id=?').run(k);
      d.prepare('DELETE FROM teklif WHERE id=?').run(t.id);
      aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: null, katman: t.katman, tip: 'Teklif silindi',
        notlar: `${t.teklif_no} · ${t.durum}`, kullanici: ctx.kullanici.kod });
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Silinemedi: ' + e.message); }
    return { ok: true, teklif_no: t.teklif_no };
  },

  /** Teklif listesindeki durum işaretlerinin yanında görünen sayılar. */
  'GET /api/teklif-sayim': async (ctx) => {
    const rol = ctx.kullanici.rol;
    if (rol === 'TEDARIK') hata(403, 'Yetki yok');
    const kosul = [], deger = [];
    if (!araciGorur(rol)) kosul.push(`katman='SIRKET'`);
    else if (['SIRKET', 'ARACI'].includes(ctx.sorgu.katman)) { kosul.push('katman=?'); deger.push(ctx.sorgu.katman); }
    kosul.push(pazarKosulu()); deger.push(pazarSec(ctx));
    const d = db();
    const sayim = {};
    for (const r of d.prepare(`SELECT durum, COUNT(*) n FROM teklif ${kosul.length ? 'WHERE ' + kosul.join(' AND ') : ''}
      GROUP BY durum`).all(...deger)) sayim[r.durum] = r.n;
    const sk = araciGorur(rol) ? (deger.length ? 'AND katman=?' : '') : `AND katman='SIRKET'`;
    sayim._silinen = d.prepare(`SELECT COUNT(*) n FROM silinen_teklif WHERE geri_alindi IS NULL ${sk}`)
      .get(...(araciGorur(rol) && deger.length ? deger : [])).n;
    return sayim;
  },

  /** Silinen teklifler; şirket kullanıcısı yalnız şirket kayıtlarını görür. */
  'GET /api/teklif-silinen': async (ctx) => {
    if (ctx.kullanici.rol === 'TEDARIK') hata(403, 'Yetki yok');
    const kosul = araciGorur(ctx.kullanici.rol) ? '' : `AND katman='SIRKET'`;
    return db().prepare(`SELECT id, teklif_id, teklif_no, katman, durum, musteri_unvan, tutar_usd, silen, tarih
      FROM silinen_teklif WHERE geri_alindi IS NULL ${kosul} ORDER BY id DESC LIMIT 200`).all();
  },

  /** Silinen teklifi aynı numara ve içerikle geri yükler. */
  'POST /api/teklif-silinen/:id/geri-al': async (ctx) => {
    if (ctx.kullanici.rol === 'TEDARIK') hata(403, 'Yetki yok');
    const d = db();
    const s = d.prepare('SELECT * FROM silinen_teklif WHERE id=? AND geri_alindi IS NULL').get(Number(ctx.params.id));
    if (!s || (!araciGorur(ctx.kullanici.rol) && s.katman === 'ARACI')) hata(404, 'Kayıt bulunamadı');
    const veri = JSON.parse(s.veri);
    const hepsi = [veri.ana, ...(veri.kopyalar || [])];
    for (const k of hepsi) {
      if (d.prepare('SELECT 1 FROM teklif WHERE id=? OR teklif_no=?').get(k.teklif.id, k.teklif.teklif_no)) {
        hata(409, `${k.teklif.teklif_no} numarası şu an kullanımda; geri alınamaz`);
      }
    }
    d.exec('BEGIN');
    try {
      for (const k of hepsi) satirEkle('teklif', k.teklif);
      for (const k of hepsi) for (const tb of SILME_TABLOLARI) for (const r of k[tb] || []) satirEkle(tb, r);
      d.prepare(`UPDATE silinen_teklif SET geri_alindi=datetime('now') WHERE id=?`).run(s.id);
      aktiviteYaz({ musteri_id: veri.ana.teklif.musteri_id, teklif_id: s.teklif_id, katman: s.katman,
        tip: 'Silinen teklif geri alındı', notlar: s.teklif_no, kullanici: ctx.kullanici.kod });
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Geri alınamadı: ' + e.message); }
    return { ok: true, id: s.teklif_id, teklif_no: s.teklif_no };
  },

  /** ŞİRKET teklifinden ARACI kopyası üretir. Yalnız ARACI rolü çağırabilir. */
  'POST /api/teklif/:id/araci-kopya': async (ctx) => {
    if (ctx.kullanici.rol !== 'ARACI') hata(403, 'Bu işlem yalnızca aracı kullanıcısına açıktır');
    const d = db();
    const kaynakId = Number(ctx.params.id);
    const k = d.prepare('SELECT * FROM teklif WHERE id=?').get(kaynakId);
    if (!k) hata(404, 'Kaynak teklif bulunamadı');
    if (k.katman !== 'SIRKET') hata(400, 'Yalnızca şirket teklifinden kopya alınır');
    d.exec('BEGIN');
    try {
      const yeniId = araciKopyasiOlustur(kaynakId, ctx.kullanici,
        ctx.govde && ctx.govde.marj_yuzde != null ? ctx.govde.marj_yuzde : null);
      d.exec('COMMIT');
      return teklifYukle(yeniId, 'ARACI');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Kopya oluşturulamadı: ' + e.message); }
  },


  /**
   * ARACI teklifinden ŞİRKET teklifi üretir; köprünün diğer yönü.
   * Aracı önce kendi tarafında giriş yaptıysa, aynı kalemler şirket tarafına
   * aktarılır ve aracı kaydı bu yeni şirket teklifine bağlanır. Bağlandıktan
   * sonra aracının maliyet tabanı şirketin satış fiyatı olur.
   */
  'POST /api/teklif/:id/sirket-kopya': async (ctx) => {
    if (ctx.kullanici.rol !== 'ARACI') hata(403, 'Bu işlem yalnızca aracı kullanıcısına açıktır');
    const d = db();
    const kaynakId = Number(ctx.params.id);
    const a = d.prepare('SELECT * FROM teklif WHERE id=?').get(kaynakId);
    if (!a) hata(404, 'Teklif bulunamadı');
    if (a.katman !== 'ARACI') hata(400, 'Yalnızca aracı teklifinden şirket kopyası alınır');
    if (a.kaynak_teklif_id) {
      const mevcut = d.prepare('SELECT * FROM teklif WHERE id=?').get(a.kaynak_teklif_id);
      if (mevcut) return teklifYukle(mevcut.id, ctx.kullanici.rol);
    }

    const marj = sayi(ctx.govde && ctx.govde.marj_yuzde, sayi(parametreOku().global_marj_yuzde, 20));
    const no = teklifNoUret(a.sirket_id, 'SIRKET', null);

    d.exec('BEGIN');
    try {
      const r = d.prepare(`
        INSERT INTO teklif (teklif_no,katman,sirket_id,musteri_id,tarih,gecerlilik,durum,
          teslim_sekli,teslim_yeri,odeme_kosulu,bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,
          ship_unvan,ship_adres,ship_yetkili,kur_snapshot,kur_kaynagi,kur_zaman,
          kdv_orani_snapshot,araci_orani_snapshot,global_marj_yuzde,marj_esigi_uyari,
          dagitim_anahtari,banka_goster,navlun_yansitilan,hazirlayan,notlar)
        SELECT ?,'SIRKET',sirket_id,musteri_id,date('now'),gecerlilik,'Taslak',
               teslim_sekli,teslim_yeri,odeme_kosulu,bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,
               ship_unvan,ship_adres,ship_yetkili,kur_snapshot,kur_kaynagi,kur_zaman,
               kdv_orani_snapshot,araci_orani_snapshot,?,marj_esigi_uyari,
               dagitim_anahtari,banka_goster,navlun_yansitilan,?,notlar
          FROM teklif WHERE id=?`).run(no, marj, ctx.kullanici.ad, kaynakId);
      const yeniId = Number(r.lastInsertRowid);

      d.prepare(`
        INSERT INTO teklif_satiri (teklif_id,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
          depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,adet,
          birim_degisken_gider_usd,marj_yuzde,ozel_marj,elle_fiyat_usd,kilitli,notlar)
        SELECT ?,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
               depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,adet,
               0,?,0,NULL,0,notlar
          FROM teklif_satiri WHERE teklif_id=? ORDER BY sira,id`).run(yeniId, marj, kaynakId);

      // Aracı kaydı artık şirket teklifine bağlı: maliyet tabanı şirket fiyatı olur
      d.prepare('UPDATE teklif SET kaynak_teklif_id=? WHERE id=?').run(yeniId, kaynakId);
      // Satır bağları: şirket satırları aracınınkiyle aynı sırayla yazıldı
      d.prepare(`UPDATE teklif_satiri SET kaynak_satir_id = (SELECT k.id FROM teklif_satiri k
          WHERE k.teklif_id = ? AND k.sira = teklif_satiri.sira ORDER BY k.id LIMIT 1)
        WHERE teklif_id = ?`).run(yeniId, kaynakId);
      d.exec('COMMIT');

      aktiviteYaz({ musteri_id: a.musteri_id, teklif_id: yeniId, katman: 'SIRKET',
        tip: 'Şirket teklifi oluşturuldu', notlar: `aracı kaydından: ${a.teklif_no} → ${no}`,
        kullanici: ctx.kullanici.kod });
      return teklifYukle(yeniId, ctx.kullanici.rol);
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Şirket kopyası oluşturulamadı: ' + e.message); }
  },


  /**
   * Müşterinin cari hesabındaki dağıtılmamış tahsilattan (avans) bu proformayı
   * kapatır. Yeni para girişi yaratmaz; var olan ödemelerin boştaki kısmını
   * eskiden yeniye doğru bu teklife bağlar.
   */
  'POST /api/teklif/:id/cariden-kapat': async (ctx) => {
    const d = db();
    const id = Number(ctx.params.id);
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Teklif bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
    if (!t.musteri_id) hata(400, 'Teklifte müşteri seçili değil');

    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const tutar = teklifTutari(t, satirStmt, kaynakStmt);
    const odenen = d.prepare(
      'SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?').get(id).v;
    const bakiye = Math.round((tutar - odenen) * 100) / 100;
    if (bakiye <= 0.005) hata(400, 'Bu proformanın açık bakiyesi yok');

    // Aynı katmandaki, dağıtılmamış bakiyesi olan tahsilatlar (eskiden yeniye)
    const avanslar = d.prepare(`
      SELECT th.id, th.tarih, th.referans, th.tutar,
             COALESCE((SELECT SUM(td.tutar) FROM tahsilat_dagitim td WHERE td.tahsilat_id=th.id),0) dagitilan
        FROM tahsilat th
       WHERE th.katman = ? AND th.musteri_id = ? AND COALESCE(th.para_birimi,'USD') = ?
         AND ${pazarKosulu('th')}
       ORDER BY th.tarih, th.id`).all(t.katman, t.musteri_id, t.para_birimi || 'USD',
        icPazar(t.pazar) ? 'IC' : 'IHRACAT')
      .map((a) => ({ ...a, bos: Math.round((a.tutar - a.dagitilan) * 100) / 100 }))
      .filter((a) => a.bos > 0.005);

    const toplamAvans = avanslar.reduce((a, x) => a + x.bos, 0);
    if (toplamAvans <= 0.005) hata(400, 'Müşterinin cari hesabında dağıtılmamış tahsilat yok');

    const istenen = ctx.govde && ctx.govde.tutar !== undefined && ctx.govde.tutar !== ''
      ? sayi(ctx.govde.tutar) : Math.min(bakiye, toplamAvans);
    let kalan = Math.min(istenen, bakiye, toplamAvans);
    if (kalan <= 0.005) hata(400, 'Aktarılacak tutar yok');

    const ins = d.prepare('INSERT INTO tahsilat_dagitim (tahsilat_id,teklif_id,tutar) VALUES (?,?,?)');
    const kullanilan = [];
    d.exec('BEGIN');
    try {
      for (const a of avanslar) {
        if (kalan <= 0.005) break;
        const pay = Math.round(Math.min(kalan, a.bos) * 100) / 100;
        ins.run(a.id, id, pay);
        kullanilan.push({ tahsilat_id: a.id, tarih: a.tarih, referans: a.referans, tutar: pay });
        kalan = Math.round((kalan - pay) * 100) / 100;
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Kapama yapılamadı: ' + e.message); }

    const aktarilan = kullanilan.reduce((a, x) => a + x.tutar, 0);
    aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
      tip: 'Cariden kapama', notlar: `$${aktarilan.toFixed(2)} · ${kullanilan.length} ödemeden`,
      kullanici: ctx.kullanici.kod });
    return { ok: true, aktarilan, kullanilan, kalan_bakiye: Math.round((bakiye - aktarilan) * 100) / 100 };
  },

  /** Bir teklifin müşterisinin cari durumu: açık bakiye ve kullanılabilir avans. */
  'GET /api/teklif/:id/cari': async (ctx) => {
    const d = db();
    const id = Number(ctx.params.id);
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Teklif bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
    if (!t.musteri_id) return { musteri_id: null, avans: 0, avanslar: [] };

    const avanslar = d.prepare(`
      SELECT th.id, th.tarih, th.referans, th.yontem, th.tutar,
             COALESCE((SELECT SUM(td.tutar) FROM tahsilat_dagitim td WHERE td.tahsilat_id=th.id),0) dagitilan
        FROM tahsilat th
       WHERE th.katman = ? AND th.musteri_id = ? AND ${pazarKosulu('th')}
       ORDER BY th.tarih, th.id`).all(t.katman, t.musteri_id, icPazar(t.pazar) ? 'IC' : 'IHRACAT')
      .map((a) => ({ ...a, bos: Math.round((a.tutar - a.dagitilan) * 100) / 100 }))
      .filter((a) => a.bos > 0.005);

    return {
      musteri_id: t.musteri_id,
      katman: t.katman,
      avans: avanslar.reduce((a, x) => a + x.bos, 0),
      avanslar,
    };
  },


  /** Bir proformaya yapılmış dağıtımları geri alır; ödeme cariye döner. */
  'DELETE /api/teklif/:id/dagitim': async (ctx) => {
    const d = db();
    const id = Number(ctx.params.id);
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Teklif bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
    const n = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?').get(id).v;
    d.prepare('DELETE FROM tahsilat_dagitim WHERE teklif_id=?').run(id);
    aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
      tip: 'Dağıtım geri alındı', notlar: `$${n.toFixed(2)} cariye döndü`, kullanici: ctx.kullanici.kod });
    return { ok: true, cariyeDonen: n };
  },

  'POST /api/teklif/:id/durum': async (ctx) => {
    const id = Number(ctx.params.id);
    const durum = String(ctx.govde.durum || '');
    if (!DURUMLAR.includes(durum)) hata(400, 'Geçersiz durum');
    if (durum === 'Kaybedildi' && !String(ctx.govde.kayip_nedeni || '').trim())
      hata(400, 'Kayıp nedeni zorunludur');
    const t = db().prepare('SELECT * FROM teklif WHERE id=?').get(id);
    if (!t) hata(404, 'Teklif bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
    /* Şirkete bağlı aracı kopyasında durum şirketten gelir. Aracı yalnız
       kendi parasına bağlı durumları (Tahsil Edildi, Kapandı) işaretler. */
    if (t.katman === 'ARACI' && t.kaynak_teklif_id && !PARA_DURUMLARI.includes(durum)) {
      hata(400, 'Bu kopyanın durumu şirket teklifinden gelir. Burada yalnız "Tahsil Edildi" ve "Kapandı" işaretlenir.');
    }
    /* Para durumu: Tahsil Edildi ve Kapandı tahsilatı yapanın kararıdır.
       Bakiye açıkken gerekçesiz verilemez; bir proformada 600 $ açıkken
       Kapandı görünmüştü. Gerekçe kayda ve teklife yazılır. */
    let kapanisNotu = null;
    if (PARA_DURUMLARI.includes(durum) && durum !== t.durum) {
      if (ctx.kullanici.rol === 'OFIS') hata(403, `"${durum}" tahsilat sorumlusunun işaretidir`);
      const sStmt = db().prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
      const kStmt = db().prepare('SELECT * FROM teklif WHERE id=?');
      const bakiye = Math.round((teklifTutari(t, sStmt, kStmt)
        - sayi(db().prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?').get(id).v)) * 100) / 100;
      if (bakiye > 0.005) {
        kapanisNotu = metin(ctx.govde.kapanis_gerekcesi);
        if (!kapanisNotu) {
          hata(409, JSON.stringify({ kod: 'BAKIYE_ACIK', bakiye, durum,
            mesaj: `${t.teklif_no} için ${bakiye.toFixed(2)} $ bakiye açık. "${durum}" için gerekçe girin.` }));
        }
        kapanisNotu = `${bakiye.toFixed(2)} $ açıkken: ${kapanisNotu}`;
      }
    }
    /* Sipariş aşamasına geçmiş bir teklif revize edilirse revizyon sayacı
       artar. Teklif numarası DEĞİŞMEZ; müşterinin bildiği numara sabit kalır,
       belgeye "Rev. 2" diye düşer. Numara değiştirmek karışıklık yaratır. */
    // Revizyon sayacı burada artmaz; içerik değiştiğinde kayıtta artar.
    const revizyon = sayi(t.revizyon_no);

    /* Sipariş tarihi: teklif ilk kez onaylandığında damgalanır. Sonraki
       onaylarda değişmez, siparişin yaşı kaybolmasın. */
    const ilkOnay = durum === 'Onaylandı' && !t.siparis_tarihi;

    db().prepare(`UPDATE teklif SET durum=?, kayip_nedeni=?, revizyon_no=?,
        siparis_tarihi=COALESCE(siparis_tarihi, ?), kapanis_notu=?, guncelleme=datetime('now') WHERE id=?`)
      .run(durum, metin(ctx.govde.kayip_nedeni), revizyon,
        ilkOnay ? new Date().toISOString().slice(0, 10) : null,
        PARA_DURUMLARI.includes(durum) ? (kapanisNotu ?? t.kapanis_notu) : null, id);
    /* Gönderildi: hatırlatma günleri bu tarihten sayılır. Revizeden sonra
       yeniden gönderilen teklifte sayaç baştan başlar. */
    if (durum === 'Gönderildi' && t.durum !== 'Gönderildi') {
      const kanal = TAKIP_KANALLARI.includes(ctx.govde.kanal) ? ctx.govde.kanal : null;
      db().prepare('UPDATE teklif SET gonderim_tarihi=?, gonderim_kanali=? WHERE id=?')
        .run(yerelGun(), kanal, id);
    }

    aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
      tip: 'Durum: ' + durum,
      notlar: metin(ctx.govde.kayip_nedeni) || kapanisNotu || (durum === 'Gönderildi' && TAKIP_KANALLARI.includes(ctx.govde.kanal)
        ? ctx.govde.kanal + ' ile' : null),
      kullanici: ctx.kullanici.kod });
    if (ilkOnay) {
      // Sipariş anındaki içerik mühürlenir; sonraki değişiklikler revizyondur
      db().prepare('UPDATE teklif SET icerik_ozeti=? WHERE id=?').run(icerikOzeti(id), id);
      aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: id, katman: t.katman,
        tip: 'Siparişe dönüştü', notlar: t.teklif_no, kullanici: ctx.kullanici.kod });
    }
    if (t.katman === 'SIRKET') araciDurumunuEsitle(id, durum, ctx.kullanici);
    return teklifYukle(id, ctx.kullanici.rol);
  },

  /* ── TEKLİF TAKİBİ ──────────────────────────────────────────────────── */

  /**
   * Açık teklifler ve hatırlatmalar. Gönderildi durumundakiler takipte,
   * Revize durumundakiler "sırada bizde" olarak listelenir. Şirket ve ofis
   * kullanıcısı şirket tekliflerini, aracı ayrıca kendi bağımsız tekliflerini
   * görür; bağlı aracı kopyası kaynağıyla tek satırdır.
   */
  'GET /api/takip': async (ctx) => {
    const rol = ctx.kullanici.rol;
    if (rol === 'TEDARIK') hata(403, 'Yetki yok');
    const d = db();
    const araciMi = araciGorur(rol);
    const teklifler = d.prepare(`
      SELECT t.*, m.unvan musteri_unvan, m.yetkili musteri_yetkili, m.telefon musteri_telefon,
             m.email musteri_email, m.ulke musteri_ulke, s.kod sirket_kod, s.ticari_ad sirket_ad, s.renk sirket_renk
        FROM teklif t LEFT JOIN musteri m ON m.id = t.musteri_id JOIN sirket s ON s.id = t.sirket_id
       WHERE t.durum IN ('Gönderildi','Revize') AND ${pazarKosulu('t')}
         AND (t.katman = 'SIRKET' ${araciMi ? `OR (t.katman = 'ARACI' AND t.kaynak_teklif_id IS NULL)` : ''})
       ORDER BY t.gonderim_tarihi, t.id`).all(pazarSec(ctx));
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const araciStmt = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`);
    const bugun = yerelGun();
    const liste = teklifler.map((t) => {
      const td = takipDurumu(t, takipKayitlari(t.id), bugun);
      const x = {
        id: t.id, teklif_no: t.teklif_no, katman: t.katman, durum: t.durum, tarih: t.tarih,
        musteri_id: t.musteri_id, musteri_unvan: t.musteri_unvan, musteri_yetkili: t.musteri_yetkili,
        musteri_telefon: t.musteri_telefon, musteri_email: t.musteri_email, musteri_ulke: t.musteri_ulke,
        sirket_kod: t.sirket_kod, sirket_ad: t.sirket_ad, sirket_renk: t.sirket_renk,
        para_birimi: t.para_birimi || 'USD', usd_paritesi: sayi(t.usd_paritesi) || 1,
        tutar: teklifTutari(t, satirStmt, kaynakStmt), ...td,
      };
      if (araciMi && t.katman === 'SIRKET') {
        const a = araciStmt.get(t.id);
        if (a) { x.araci_id = a.id; x.araci_teklif_no = a.teklif_no; x.araci_tutar = teklifTutari(a, satirStmt, kaynakStmt); }
      }
      return x;
    });
    return {
      bugun,
      gunler: TAKIP_GUNLERI, kanallar: TAKIP_KANALLARI, sonuclar: TAKIP_SONUCLARI,
      teklifler: liste,
      bekleyen: liste.filter((x) => x.bekliyor).length,
    };
  },

  /** Bir teklifin takip geçmişi; aracı kopyasında kaynağınınki. */
  'GET /api/teklif/:id/takip': async (ctx) => {
    const d = db();
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(Number(ctx.params.id));
    if (!t || (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI')) hata(404, 'Teklif bulunamadı');
    const kok = d.prepare('SELECT * FROM teklif WHERE id=?').get(takipKoku(t)) || t;
    return takipCevabi(kok);
  },

  /** Müşteriyle yapılan temas: kanal, yanıt, not ve istenirse sonraki tarih. */
  'POST /api/teklif/:id/takip': async (ctx) => {
    const d = db();
    const g = ctx.govde || {};
    if (ctx.kullanici.rol === 'TEDARIK') hata(403, 'Yetki yok');
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(Number(ctx.params.id));
    if (!t || (!araciGorur(ctx.kullanici.rol) && t.katman === 'ARACI')) hata(404, 'Teklif bulunamadı');
    const kok = d.prepare('SELECT * FROM teklif WHERE id=?').get(takipKoku(t)) || t;
    if (!TAKIP_KANALLARI.includes(g.kanal)) hata(400, 'Hatırlatmanın hangi kanaldan yapıldığını seçin');
    const sonuc = TAKIP_SONUCLARI.includes(g.sonuc) ? g.sonuc : 'Yanıt yok';
    const sonraki = /^\d{4}-\d{2}-\d{2}$/.test(String(g.sonraki_tarih || '')) ? g.sonraki_tarih : null;
    if (sonraki && sonraki <= yerelGun()) hata(400, 'Sonraki hatırlatma tarihi bugünden sonra olmalı');
    const td = takipDurumu(kok, takipKayitlari(kok.id));
    d.prepare(`INSERT INTO teklif_takip (teklif_id, asama, kanal, sonuc, notlar, sonraki_tarih, kullanici)
      VALUES (?,?,?,?,?,?,?)`).run(kok.id, td.simdiki_asama, g.kanal, sonuc, metin(g.notlar), sonraki, ctx.kullanici.kod);
    aktiviteYaz({ musteri_id: kok.musteri_id, teklif_id: kok.id, katman: kok.katman, tip: 'Teklif takibi',
      notlar: [td.simdiki_asama ? `${td.simdiki_asama}. gün` : null, g.kanal, sonuc, metin(g.notlar)]
        .filter(Boolean).join(' · ').slice(0, 300),
      kullanici: ctx.kullanici.kod });
    return takipCevabi(d.prepare('SELECT * FROM teklif WHERE id=?').get(kok.id));
  },

  /* ── TAHSİLAT ─────────────────────────────────────────────────────────
     Şirket ve aracı hesapları AYRIDIR ve asla toplanmaz. Bir ödeme birden
     fazla proformaya dağıtılabilir; dağıtılmayan kısım avans olarak kalır.
  */

  /** Bir katmanın tahsilat tablosu: müşteri özetleri ve son hareketler. */
  'GET /api/tahsilat': async (ctx) => {
    const d = db();
    const katman = katmanSec(ctx);
    const musteriFiltre = ctx.sorgu.musteri ? Number(ctx.sorgu.musteri) : null;

    // Bu katmandaki tüm teklifler ve borçları
    const teklifler = d.prepare(`
      SELECT t.*, m.unvan musteri_unvan, m.ulke musteri_ulke, s.kod sirket_kod, s.renk sirket_renk
        FROM teklif t
        LEFT JOIN musteri m ON m.id = t.musteri_id
        JOIN sirket s ON s.id = t.sirket_id
       WHERE t.katman = ? AND ${pazarKosulu('t')} AND t.durum IN ${SIPARIS_SQL}
       ${musteriFiltre ? 'AND t.musteri_id = ?' : ''}`)
      .all(...(musteriFiltre ? [katman, pazarSec(ctx), musteriFiltre] : [katman, pazarSec(ctx)]));

    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const odenenStmt = d.prepare(
      'SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const sevkTarihStmt = d.prepare(SON_SEVK_SQL);
    const bugun = yerelGun();

    const musteriler = new Map();
    const acikTeklifler = [];

    for (const t of teklifler) {
      const tutar = teklifTutari(t, satirStmt, kaynakStmt);
      const odenen = odenenStmt.get(t.id).v;
      const bakiye = tutar - odenen;
      const pr = sayi(t.usd_paritesi) || 1;
      const vade = vadeDurumu(t, bakiye, bugun, sevkTarihStmt);
      const kayit = {
        id: t.id, teklif_no: t.teklif_no, tarih: t.tarih, durum: t.durum,
        musteri_id: t.musteri_id, musteri_unvan: t.musteri_unvan,
        sirket_kod: t.sirket_kod, sirket_renk: t.sirket_renk,
        para_birimi: t.para_birimi || 'USD', usd_paritesi: pr,
        tutar, odenen, bakiye, ...vade,
      };
      acikTeklifler.push(kayit);

      const k = t.musteri_id ?? 0;
      if (!musteriler.has(k)) {
        musteriler.set(k, {
          musteri_id: t.musteri_id, unvan: t.musteri_unvan || '(müşterisiz)',
          ulke: t.musteri_ulke, teklif_sayisi: 0, toplam: 0, odenen: 0, bakiye: 0, avans: 0,
          gecikmis: 0, gecikme_gun: 0,
        });
      }
      const g = musteriler.get(k);
      // Müşteri toplamı USD karşılığıdır (EUR teklif paritesiyle); kırılım kendi para biriminde
      g.teklif_sayisi++; g.toplam += tutar * pr; g.odenen += odenen * pr; g.bakiye += bakiye * pr;
      if (!g.pb) g.pb = {};
      pbEkle(g.pb, t.para_birimi, 'toplam', tutar); pbEkle(g.pb, t.para_birimi, 'odenen', odenen);
      pbEkle(g.pb, t.para_birimi, 'bakiye', bakiye);
      /* Gecikmiş tutar açık bakiyenin bir parçasıdır, üstüne eklenmez:
         müşterinin en eski gecikmesi listeyi sıralamak için tutulur. */
      if (vade.gecikme_gun > 0) {
        g.gecikmis += bakiye * pr;
        g.gecikme_gun = Math.max(g.gecikme_gun, vade.gecikme_gun);
        pbEkle(g.pb, t.para_birimi, 'gecikmis', bakiye);
      }
    }

    // Dağıtılmamış tahsilat (avans) müşteri bazında
    const avanslar = d.prepare(`
      SELECT th.musteri_id, COALESCE(th.para_birimi,'USD') pb,
             COALESCE(SUM(th.tutar),0) - ${dagitilanSiparis('th')} avans_kendi,
             (COALESCE(SUM(th.tutar),0) - ${dagitilanSiparis('th')}) * COALESCE(th.usd_paritesi, 1) avans
        FROM tahsilat th
       WHERE th.katman = ? AND ${pazarKosulu('th')} ${musteriFiltre ? 'AND th.musteri_id = ?' : ''}
       GROUP BY th.id`).all(...(musteriFiltre ? [katman, pazarSec(ctx), musteriFiltre] : [katman, pazarSec(ctx)]));
    /* Avans her müşteri için sayılır. Yalnız aktif teklifi olan müşteriler
       listede olunca teklifi kaybedilmiş ya da henüz olmayan müşterinin
       ödemesi özet kartından düşüyordu (Zeal Pharma 6.000 $). */
    const unvanStmt = d.prepare('SELECT unvan, ulke FROM musteri WHERE id=?');
    for (const a of avanslar) {
      if (Math.abs(a.avans) < 0.005) continue;
      const k = a.musteri_id ?? 0;
      if (!musteriler.has(k)) {
        const m = a.musteri_id ? unvanStmt.get(a.musteri_id) : null;
        musteriler.set(k, { musteri_id: a.musteri_id, unvan: m ? m.unvan : '(müşterisiz)', ulke: m ? m.ulke : null,
          teklif_sayisi: 0, toplam: 0, odenen: 0, bakiye: 0, avans: 0, gecikmis: 0, gecikme_gun: 0 });
      }
      const g = musteriler.get(k);
      g.avans += a.avans;
      if (!g.pb) g.pb = {};
      pbEkle(g.pb, a.pb, 'avans', a.avans_kendi);
    }

    const hareketler = d.prepare(`
      SELECT th.*, m.unvan musteri_unvan, ${dagitilanSiparis('th')} dagitilan
        FROM tahsilat th LEFT JOIN musteri m ON m.id = th.musteri_id
       WHERE th.katman = ? AND ${pazarKosulu('th')} ${musteriFiltre ? 'AND th.musteri_id = ?' : ''}
       ORDER BY th.tarih DESC, th.id DESC LIMIT 200`)
      .all(...(musteriFiltre ? [katman, pazarSec(ctx), musteriFiltre] : [katman, pazarSec(ctx)]));

    const dagitimStmt = d.prepare(`
      SELECT td.*, t.teklif_no, t.durum FROM tahsilat_dagitim td
        JOIN teklif t ON t.id = td.teklif_id WHERE td.tahsilat_id=?`);
    for (const h of hareketler) {
      h.dagitimlar = dagitimStmt.all(h.id);
      // Onaysız teklife ayrılan pay avanstır; ekranda "onay bekliyor" diye görünür
      for (const x of h.dagitimlar) x.onay_bekliyor = !siparisMi(x.durum);
    }

    const liste = [...musteriler.values()].sort((a, b) => b.bakiye - a.bakiye);
    // Portföy de para birimine göre: üst kartlar "$ X · € Y" gösterir
    const tumPB = {};
    for (const m of liste) {
      m.pb = pbYuvarla(m.pb || {});
      for (const [k, v] of Object.entries(m.pb)) for (const a of ['toplam', 'odenen', 'bakiye', 'avans', 'gecikmis']) pbEkle(tumPB, k, a, v[a]);
    }
    return {
      katman,
      para_birimleri: pbYuvarla(tumPB),
      musteriler: liste,
      teklifler: acikTeklifler.sort((a, b) => b.bakiye - a.bakiye),
      hareketler,
      ozet: {
        toplam: liste.reduce((a, x) => a + x.toplam, 0),
        odenen: liste.reduce((a, x) => a + x.odenen, 0),
        bakiye: liste.reduce((a, x) => a + x.bakiye, 0),
        avans: liste.reduce((a, x) => a + x.avans, 0),
        gecikmis: liste.reduce((a, x) => a + x.gecikmis, 0),
        gecikmis_musteri: liste.filter((x) => x.gecikme_gun > 0).length,
        musteri_sayisi: liste.length,
      },
    };
  },

  /** Bir müşterinin bu katmandaki açık proformaları: ödeme dağıtımı için. */
  /**
   * Müşteri cari ekstresi: bir katmanda proformalar (borç) ve ödemeler
   * (alacak) tarih sırasıyla, yürüyen bakiyeyle. Proforma tutarı
   * faturalanacak tutardır (kapanış ve fazla gönderim işlenmiş). Para
   * birimleri karışmaz: her para biriminin kendi ekstresi vardır.
   */
  'GET /api/tahsilat/cari': async (ctx) => {
    const d = db();
    const katman = katmanSec(ctx);
    const mid = Number(ctx.sorgu.musteri);
    if (!mid) hata(400, 'Müşteri seçin');
    const m = d.prepare('SELECT id, unvan, ulke, sehir, yetkili, telefon, email, para_birimi FROM musteri WHERE id=?').get(mid);
    if (!m) hata(404, 'Müşteri bulunamadı');
    const cari = musteriCarisi(mid, katman === 'ARACI' ? 'ARACI' : 'SIRKET', pazarSec(ctx)).find((c) => c.katman === katman)
      || { katman, teklif_sayisi: 0, tahsilat_sayisi: 0, toplam: 0, odenen: 0, bakiye: 0, avans: 0, net_borc: 0, acik: [], kalemler: [] };

    const tahsilatlar = d.prepare(`
      SELECT th.*, ${dagitilanSiparis('th')} dagitilan
        FROM tahsilat th WHERE th.katman=? AND th.musteri_id=? AND ${pazarKosulu('th')}
         ORDER BY th.tarih, th.id`).all(katman, mid, pazarSec(ctx));
    // Aynı ödemeden aynı proformaya sonradan eklenen pay (cariden kapama) tek satırda toplanır
    const dagStmt = d.prepare(`SELECT td.teklif_id, SUM(td.tutar) tutar, t.teklif_no, t.durum FROM tahsilat_dagitim td
      JOIN teklif t ON t.id = td.teklif_id WHERE td.tahsilat_id=? GROUP BY td.teklif_id ORDER BY MIN(td.id)`);
    for (const h of tahsilatlar) {
      h.dagitimlar = dagStmt.all(h.id);
      for (const x of h.dagitimlar) x.onay_bekliyor = !siparisMi(x.durum);
    }

    // Ekstre: aynı gün önce proforma, sonra ödeme
    const satirlar = [
      ...cari.kalemler.map((k) => ({
        tur: 'proforma', tarih: (k.siparis_tarihi || k.tarih || '').slice(0, 10), id: k.id,
        belge: k.teklif_no, aciklama: k.durum + (k.kapanis_notu ? ' · ' + k.kapanis_notu : ''),
        para_birimi: k.para_birimi, borc: k.tutar, alacak: 0 })),
      ...tahsilatlar.map((h) => ({
        tur: 'tahsilat', tarih: h.tarih, id: h.id,
        belge: h.referans || h.yontem || 'Ödeme',
        aciklama: [h.yontem, h.aciklama].filter(Boolean).join(' · '),
        para_birimi: h.para_birimi || 'USD', borc: 0, alacak: sayi(h.tutar),
        banka_masrafi: sayi(h.banka_masrafi),
        dagitimlar: h.dagitimlar, dagitilmamis: Math.round((sayi(h.tutar) - sayi(h.dagitilan)) * 100) / 100 })),
    ].sort((a, b) => (a.tarih < b.tarih ? -1 : a.tarih > b.tarih ? 1 : (a.tur === 'proforma' ? -1 : 1)));

    const ekstreler = {};
    for (const r of satirlar) {
      const e = ekstreler[r.para_birimi] || (ekstreler[r.para_birimi] = { para_birimi: r.para_birimi, borc: 0, alacak: 0, satirlar: [] });
      e.borc += r.borc; e.alacak += r.alacak;
      r.bakiye = Math.round((e.borc - e.alacak) * 100) / 100;   // + müşteri borçlu, − müşteri lehine
      e.satirlar.push(r);
    }
    for (const e of Object.values(ekstreler)) {
      e.borc = Math.round(e.borc * 100) / 100; e.alacak = Math.round(e.alacak * 100) / 100;
      e.bakiye = Math.round((e.borc - e.alacak) * 100) / 100;
    }

    return { katman, musteri: musteriSuz(m, ctx.kullanici.rol), ozet: cari,
      ekstreler: Object.values(ekstreler), tahsilatlar };
  },

  'GET /api/tahsilat/acik': async (ctx) => {
    const d = db();
    const katman = katmanSec(ctx);
    const musteriId = Number(ctx.sorgu.musteri);
    if (!musteriId) hata(400, 'Müşteri seçin');

    const teklifler = d.prepare(`
      SELECT t.*, s.kod sirket_kod FROM teklif t JOIN sirket s ON s.id=t.sirket_id
       WHERE t.katman=? AND t.musteri_id=? AND ${pazarKosulu('t')} AND t.durum IN ${SIPARIS_SQL}
       ORDER BY t.tarih, t.id`).all(katman, musteriId, pazarSec(ctx));
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const odenenStmt = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const sevkTarihStmt = d.prepare(SON_SEVK_SQL);
    const bugun = yerelGun();

    return teklifler.map((t) => {
      const tutar = teklifTutari(t, satirStmt, kaynakStmt);
      const odenen = odenenStmt.get(t.id).v;
      return {
        id: t.id, teklif_no: t.teklif_no, tarih: t.tarih, durum: t.durum,
        sirket_kod: t.sirket_kod, para_birimi: t.para_birimi || 'USD',
        tutar, odenen, bakiye: tutar - odenen,
        ...vadeDurumu(t, tutar - odenen, bugun, sevkTarihStmt),
      };
    }).filter((x) => x.bakiye > 0.005 || ctx.sorgu.hepsi === '1');
  },

  'POST /api/tahsilat': async (ctx) => {
    const g = ctx.govde || {};
    const katman = katmanSec(ctx, g.katman);
    const tutar = sayi(g.tutar);
    if (!tutar) hata(400, 'Tutar girin');
    if (!g.musteri_id) hata(400, 'Müşteri seçin');

    const dagitimlar = (Array.isArray(g.dagitimlar) ? g.dagitimlar : [])
      .map((x) => ({ teklif_id: Number(x.teklif_id), tutar: sayi(x.tutar) }))
      .filter((x) => x.teklif_id && x.tutar > 0);
    const dagitilan = dagitimlar.reduce((a, x) => a + x.tutar, 0);
    if (dagitilan - tutar > 0.005) hata(400, 'Dağıtılan tutar tahsilattan büyük olamaz');

    const d = db();
    // Dağıtım hedefleri bu katmana ait olmalı; hesaplar karışmasın
    const pazar = pazarSec(ctx, g.pazar);
    const pb = icPazar(pazar) ? 'TRY' : (g.para_birimi === 'EUR' ? 'EUR' : 'USD');
    for (const x of dagitimlar) {
      const t = d.prepare('SELECT katman, teklif_no, para_birimi, pazar FROM teklif WHERE id=?').get(x.teklif_id);
      if (!t) hata(400, 'Proforma bulunamadı');
      if (t.katman !== katman) hata(400, 'Tahsilat başka bir katmanın proformasına dağıtılamaz');
      if ((icPazar(t.pazar) ? 'IC' : 'IHRACAT') !== pazar) {
        hata(400, `${t.teklif_no} diğer pazara ait; tahsilat başka pazarın proformasına dağıtılamaz`);
      }
      if ((t.para_birimi || 'USD') !== pb) {
        hata(400, `${t.teklif_no} ${t.para_birimi || 'USD'} cinsinden; ${pb} tahsilat ona dağıtılamaz`);
      }
      const dr = d.prepare('SELECT durum FROM teklif WHERE id=?').get(x.teklif_id).durum;
      if (!siparisMi(dr)) hata(400, `${t.teklif_no} henüz onaylanmadı (${dr}); onaylanmamış teklife ödeme dağıtılmaz. Ödeme avans olarak kalır, onaydan sonra dağıtın.`);
    }

    // EUR tahsilatın USD karşılığı: girilen parite, yoksa TCMB'nin bugünkü paritesi
    let parite = 1;
    if (pb === 'EUR') {
      parite = sayi(g.usd_paritesi);
      if (!(parite > 0)) { const k = await tcmbKuru(); parite = k.ok && k.parite ? k.parite : 0; }
      if (!(parite > 0)) hata(400, 'EUR/USD paritesi alınamadı; elle girin');
    }
    d.exec('BEGIN');
    try {
      const r = d.prepare(`
        INSERT INTO tahsilat (katman,musteri_id,tarih,tutar,para_birimi,banka_masrafi,kur,yontem,referans,aciklama,kaydeden,usd_paritesi,pazar)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        katman, Number(g.musteri_id), g.tarih || new Date().toISOString().slice(0, 10),
        tutar, pb, sayi(g.banka_masrafi), g.kur ? sayi(g.kur) : null,
        metin(g.yontem), metin(g.referans), metin(g.aciklama), ctx.kullanici.ad, parite, pazar);
      const id = Number(r.lastInsertRowid);
      const ins = d.prepare('INSERT INTO tahsilat_dagitim (tahsilat_id,teklif_id,tutar) VALUES (?,?,?)');
      for (const x of dagitimlar) ins.run(id, x.teklif_id, x.tutar);
      d.exec('COMMIT');
      aktiviteYaz({ musteri_id: Number(g.musteri_id), katman, tip: 'Tahsilat',
        notlar: `${{ EUR: '€', TRY: '₺' }[pb] || '$'}${tutar.toFixed(2)} · ${dagitimlar.length} proformaya dağıtıldı`,
        kullanici: ctx.kullanici.kod });
      return { ok: true, id };
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Tahsilat kaydedilemedi: ' + e.message); }
  },

  'PUT /api/tahsilat/:id': async (ctx) => {
    const d = db();
    const id = Number(ctx.params.id);
    const th = d.prepare('SELECT * FROM tahsilat WHERE id=?').get(id);
    if (!th) hata(404, 'Tahsilat bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && th.katman === 'ARACI') hata(404, 'Bulunamadı');

    const g = ctx.govde || {};
    const alanlar = ['tarih','tutar','para_birimi','banka_masrafi','kur','yontem','referans','aciklama'];
    const set = [], deger = [];
    for (const a of alanlar) if (g[a] !== undefined) { set.push(`${a}=?`); deger.push(g[a]); }
    if (set.length) { deger.push(id); d.prepare(`UPDATE tahsilat SET ${set.join(',')} WHERE id=?`).run(...deger); }

    if (Array.isArray(g.dagitimlar)) {
      const yeniTutar = g.tutar !== undefined ? sayi(g.tutar) : th.tutar;
      const dag = g.dagitimlar.map((x) => ({ teklif_id: Number(x.teklif_id), tutar: sayi(x.tutar) }))
        .filter((x) => x.teklif_id && x.tutar > 0);
      if (dag.reduce((a, x) => a + x.tutar, 0) - yeniTutar > 0.005)
        hata(400, 'Dağıtılan tutar tahsilattan büyük olamaz');
      const pb = (g.para_birimi || th.para_birimi || 'USD') === 'EUR' ? 'EUR' : 'USD';
      for (const x of dag) {
        const t = d.prepare('SELECT teklif_no, para_birimi, durum FROM teklif WHERE id=?').get(x.teklif_id);
        if (t && (t.para_birimi || 'USD') !== pb) hata(400, `${t.teklif_no} ${t.para_birimi || 'USD'} cinsinden; ${pb} tahsilat ona dağıtılamaz`);
        // Önceden ayrılmış payı korumak serbest; yeni pay yalnız onaylı siparişe
        const eski = d.prepare('SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE tahsilat_id=? AND teklif_id=?').get(id, x.teklif_id).v;
        if (t && !siparisMi(t.durum) && x.tutar > sayi(eski) + 0.005) {
          hata(400, `${t.teklif_no} henüz onaylanmadı (${t.durum}); onaylanmamış teklife ödeme dağıtılmaz.`);
        }
      }
      d.exec('BEGIN');
      try {
        d.prepare('DELETE FROM tahsilat_dagitim WHERE tahsilat_id=?').run(id);
        const ins = d.prepare('INSERT INTO tahsilat_dagitim (tahsilat_id,teklif_id,tutar) VALUES (?,?,?)');
        for (const x of dag) ins.run(id, x.teklif_id, x.tutar);
        d.exec('COMMIT');
      } catch (e) { d.exec('ROLLBACK'); hata(500, 'Dağıtım kaydedilemedi: ' + e.message); }
    }
    return { ok: true };
  },

  'DELETE /api/tahsilat/:id': async (ctx) => {
    const th = db().prepare('SELECT * FROM tahsilat WHERE id=?').get(Number(ctx.params.id));
    if (!th) hata(404, 'Tahsilat bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && th.katman === 'ARACI') hata(404, 'Bulunamadı');
    db().prepare('DELETE FROM tahsilat WHERE id=?').run(Number(ctx.params.id));
    return { ok: true };
  },

  /* ── SEVKİYAT ────────────────────────────────────────────────────────
     Sevkiyat fiziksel gönderidir, birden fazla teklifin kalemlerini
     taşıyabilir. Tahsilat her zaman teklife bağlı kalır; kutular
     birleşse de ticari hesaplar birbirine karışmaz.
  */

  /** Bir müşteri için sevk edilmeyi bekleyen kalemleri listeler. */
  'GET /api/sevk-bekleyen': async (ctx) => {
    const d = db();
    const rol = ctx.kullanici.rol;

    // Belirli bir teklif istendiyse katman o teklifin kendisinden gelir;
    // arayüzün ayrıca bildirmesi gerekmez, yanlış katmanda arama olmaz.
    let katman = rol === 'ARACI' && ctx.sorgu.katman === 'ARACI' ? 'ARACI' : 'SIRKET';
    if (ctx.sorgu.teklif) {
      const t = d.prepare('SELECT katman FROM teklif WHERE id=?').get(Number(ctx.sorgu.teklif));
      if (!t) hata(404, 'Teklif bulunamadı');
      if (!araciGorur(rol) && t.katman === 'ARACI') hata(404, 'Teklif bulunamadı');
      katman = t.katman;
    }

    const kosul = ['t.katman = ?', pazarKosulu('t')];
    const deger = [katman, pazarSec(ctx)];
    if (ctx.sorgu.musteri) { kosul.push('t.musteri_id = ?'); deger.push(Number(ctx.sorgu.musteri)); }
    if (ctx.sorgu.teklif)  { kosul.push('t.id = ?');         deger.push(Number(ctx.sorgu.teklif)); }
    else kosul.push(`t.durum NOT IN ('Taslak','Kaybedildi')`);

    const teklifler = d.prepare(`
      SELECT t.*, m.unvan musteri_unvan, s.kod sirket_kod, s.ticari_ad sirket_ad, s.renk sirket_renk
        FROM teklif t
        LEFT JOIN musteri m ON m.id = t.musteri_id
        JOIN sirket s ON s.id = t.sirket_id
       WHERE ${kosul.join(' AND ')}
       ORDER BY t.tarih DESC, t.id DESC`).all(...deger);

    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
    const sevkStmt = d.prepare(
      `SELECT COALESCE(SUM(ss.sevk_adet),0) n
         FROM sevkiyat_satiri ss JOIN sevkiyat sv ON sv.id = ss.sevkiyat_id
        WHERE ss.teklif_satiri_id = ? AND sv.durum <> 'İptal'`);
    /* Tedarik edilen adet: elde olmayan malı sevk etmemek için gerekli.
       Sevkiyat açarken varsayılan buna göre belirlenir. */
    const tedStmt = d.prepare(
      'SELECT COALESCE(SUM(adet),0) n FROM tedarik WHERE teklif_satiri_id = ?');

    const cikti = [];
    for (const t of teklifler) {
      const sat = satirStmt.all(t.id);
      const h = hesapla(satirlariCevir(sat), teklifParametresi(t));
      const adetler = t.katman === 'SIRKET' ? satirAdetleri(t.id) : new Map();
      const satirlar = sat.map((r, i) => {
        const sevkEdilen = sayi(sevkStmt.get(r.id).n);
        const tedarik = sayi(tedStmt.get(r.id).n);
        // Kapatılan eksik artık beklenmez: kalan, kapanış düşülmüş siparişten hesaplanır
        const kapatilan = adetler.has(r.id) ? adetler.get(r.id).kapatilan : 0;
        const kalan = Math.max(sayi(r.adet) - kapatilan - sevkEdilen, 0);
        // Elde kalan: tedarik edilenden daha önce sevk edilen düşülür
        const eldeki = Math.max(tedarik - sevkEdilen, 0);
        return {
          teklif_satiri_id: r.id,
          barkod: r.barkod, urun_adi: r.urun_adi, firma: r.firma,
          mensei: r.mensei, etken_madde: r.etken_madde,
          siparis_adet: sayi(r.adet),
          sevk_edilen: sevkEdilen,
          kapatilan,
          kalan,
          tedarik_edilen: tedarik,
          eldeki,
          // Sevk edilebilir adet: hem siparişte kalan hem elde olan kadar
          sevk_edilebilir: Math.min(kalan, eldeki),
          tedarik_eksik: Math.max(kalan - eldeki, 0),
          birim_fiyat_usd: h.satirlar[i] ? h.satirlar[i].birimFiyatUSD : 0,
        };
      });
      const kalanToplam = satirlar.reduce((a, r) => a + r.kalan, 0);
      if (!ctx.sorgu.teklif && kalanToplam <= 0) continue;
      cikti.push({
        teklif: {
          id: t.id, teklif_no: t.teklif_no, tarih: t.tarih, durum: t.durum,
          musteri_id: t.musteri_id, musteri_unvan: t.musteri_unvan,
          sirket_id: t.sirket_id, sirket_kod: t.sirket_kod, sirket_ad: t.sirket_ad,
          sirket_renk: t.sirket_renk, teslim_sekli: t.teslim_sekli,
          odeme_kosulu: t.odeme_kosulu, katman: t.katman, para_birimi: t.para_birimi || 'USD',
        },
        satirlar,
        kalan_toplam: kalanToplam,
      });
    }
    return cikti;
  },

  'GET /api/sevkiyat': async (ctx) => {
    const d = db();
    const katmanKosul = (araciGorur(ctx.kullanici.rol) ? 'WHERE 1=1' : `WHERE sv.katman='SIRKET'`)
      + ` AND ${pazarKosulu('sv')}`;
    const rows = d.prepare(`
      SELECT sv.*, m.unvan musteri_unvan, s.kod sirket_kod, s.renk sirket_renk,
             (SELECT COUNT(*) FROM sevkiyat_satiri x WHERE x.sevkiyat_id = sv.id) satir_sayisi,
             (SELECT COALESCE(SUM(x.sevk_adet * x.birim_fiyat_usd),0)
                FROM sevkiyat_satiri x WHERE x.sevkiyat_id = sv.id) tutar,
             (SELECT COUNT(DISTINCT x.teklif_id) FROM sevkiyat_satiri x WHERE x.sevkiyat_id = sv.id) teklif_sayisi
        FROM sevkiyat sv
        LEFT JOIN musteri m ON m.id = sv.musteri_id
        LEFT JOIN sirket s ON s.id = sv.sirket_id
        ${katmanKosul}
       ORDER BY sv.sevk_tarihi DESC, sv.id DESC LIMIT 300`).all(pazarSec(ctx));
    return rows;
  },

  'GET /api/sevkiyat/:id': async (ctx) => sevkiyatYukle(Number(ctx.params.id), ctx.kullanici.rol),

  'POST /api/sevkiyat': async (ctx) => {
    const g = ctx.govde || {};
    const d = db();
    if (!Array.isArray(g.satirlar) || !g.satirlar.length) hata(400, 'En az bir kalem gerekir');

    // Kalemlerin ait olduğu teklifler
    const teklifIdler = [...new Set(g.satirlar.map((r) => Number(r.teklif_id)))];
    const teklifler = teklifIdler.map((id) => d.prepare('SELECT * FROM teklif WHERE id=?').get(id)).filter(Boolean);
    if (!teklifler.length) hata(400, 'Geçerli teklif bulunamadı');

    // Katman kalemlerden türetilir; tek sevkiyatta iki katman karışamaz
    const katmanlar = new Set(teklifler.map((t) => t.katman));
    if (katmanlar.size > 1) hata(400, 'Şirket ve aracı kalemleri aynı sevkiyatta birleştirilemez');
    const katman = [...katmanlar][0];

    /* Sevkiyat fizikseldir ve tektir; şirket katmanında oluşur. Aracı ayrı
       bir gönderi açarsa aynı sipariş için iki sevkiyat görünür ve adetler
       iki kez sayılır. Aracı, şirketin gönderisinden kendi belgesini
       üretir; bunun için sevkiyat yaratması gerekmez. */
    if (katman === 'ARACI') {
      const kaynak = teklifler[0] && teklifler[0].kaynak_teklif_id
        ? d.prepare('SELECT teklif_no FROM teklif WHERE id=?').get(teklifler[0].kaynak_teklif_id)
        : null;
      hata(400, 'Sevkiyat şirket katmanında oluşturulur. ' +
        (kaynak ? `${kaynak.teklif_no} siparişinin gönderisini şirket tarafında açın, ` : '') +
        'sonra sevkiyatı açıp "Şirketten çek" ile kendi belgenizi üretin.');
    }
    if (katman === 'ARACI' && ctx.kullanici.rol !== 'ARACI') hata(403, 'Yetki yok');
    const farkliMusteri = new Set(teklifler.map((t) => t.musteri_id)).size > 1;
    if (farkliMusteri) hata(400, 'Tek sevkiyatta yalnızca aynı müşterinin siparişleri birleştirilebilir');
    // Belge tek para birimiyle kesilir: USD ve EUR sipariş aynı gönderide olamaz
    const pbler = new Set(teklifler.map((t) => t.para_birimi || 'USD'));
    if (pbler.size > 1) hata(400, 'USD ve EUR siparişler aynı sevkiyatta birleştirilemez');
    const sevkPB = [...pbler][0];
    /* Pazar siparişten devralınır. İç pazar ve ihracat tek gönderide
       birleşmez: belgeleri, KDV'si ve defteri ayrıdır. */
    const pazarlar = new Set(teklifler.map((t) => (icPazar(t.pazar) ? 'IC' : 'IHRACAT')));
    if (pazarlar.size > 1) hata(400, 'İç pazar ve ihracat siparişleri aynı sevkiyatta birleştirilemez');
    const sevkPazar = [...pazarlar][0];

    const ilk = teklifler[0];
    const no = g.sevkiyat_no || sevkiyatNoUret(ilk.sirket_id, katman);

    /* Navlun elle verilmediyse tekliften taşınır. Kısmi sevkiyatta tamamı değil,
       o gönderiye giren değerin payı kadarı önerilir; kullanıcı değiştirebilir. */
    let navlunOneri = sayi(g.navlun_musteriye);
    if (!navlunOneri) {
      const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
      const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
      for (const t of teklifler) {
        const nav = sayi(t.navlun_yansitilan);
        if (!nav) continue;
        const tamTutar = teklifTutari(t, satirStmt, kaynakStmt) - nav;
        const buSevk = g.satirlar
          .filter((r) => Number(r.teklif_id) === t.id)
          .reduce((a, r) => a + sayi(r.sevk_adet) * sayi(r.birim_fiyat_usd), 0);
        navlunOneri += tamTutar > 0 ? nav * Math.min(buSevk / tamTutar, 1) : nav;
      }
      navlunOneri = Math.round(navlunOneri * 100) / 100;
    }

    /* Kapanış özetinde "önce / sonra" gösterilebilsin diye sevkiyattan önceki
       sipariş tutarları alınır; aracı kopyasınınki ayrı anahtarla tutulur. */
    const onceki = new Map();
    if (g.eksik_kapat) {
      const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
      const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
      for (const t of teklifler) {
        onceki.set(t.id, teklifTutari(t, satirStmt, kaynakStmt));
        const a = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(t.id);
        if (a) onceki.set('A' + a.id, teklifTutari(a, satirStmt, kaynakStmt));
      }
    }

    d.exec('BEGIN');
    try {
      const r = d.prepare(`
        INSERT INTO sevkiyat (sevkiyat_no,katman,sirket_id,musteri_id,sevk_tarihi,durum,
          ci_no,ci_tarihi,teslim_sekli,odeme_kosulu,mensei_ulke,varis_ulke,
          tasiyici,takip_no,tasima_sekli,kalkis,varis,
          brut_agirlik,net_agirlik,olculer,
          navlun_musteriye,gercek_navlun,gumruk_gideri,sertifika_gideri,diger_gider,
          notlar,hazirlayan)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        no, katman, g.sirket_id ?? ilk.sirket_id, ilk.musteri_id,
        g.sevk_tarihi || new Date().toISOString().slice(0, 10),
        g.durum && SEVKIYAT_DURUMLARI.includes(g.durum) ? g.durum : 'Hazırlanıyor',
        g.ci_no || no, g.ci_tarihi || new Date().toISOString().slice(0, 10),
        g.teslim_sekli || ilk.teslim_sekli, g.odeme_kosulu || ilk.odeme_kosulu,
        g.mensei_ulke || 'TURKEY', metin(g.varis_ulke),
        metin(g.tasiyici), metin(g.takip_no), metin(g.tasima_sekli),
        metin(g.kalkis), metin(g.varis),
        sayi(g.brut_agirlik), sayi(g.net_agirlik), metin(g.olculer),
        navlunOneri, sayi(g.gercek_navlun), sayi(g.gumruk_gideri),
        sayi(g.sertifika_gideri), sayi(g.diger_gider),
        metin(g.notlar), ctx.kullanici.ad);
      const id = Number(r.lastInsertRowid);
      d.prepare('UPDATE sevkiyat SET para_birimi=?, pazar=? WHERE id=?').run(sevkPB, sevkPazar, id);
      satirlariYaz(id, g.satirlar);
      // Gelmeyen adetler sevkiyatla birlikte kapanır (kullanıcı onayıyla gelir)
      const kapanis = g.eksik_kapat ? eksikleriKapat(id, teklifler, onceki, ctx.kullanici) : null;
      d.exec('COMMIT');
      giderleriDagit(id, ctx.kullanici.kod);
      aktiviteYaz({ musteri_id: ilk.musteri_id, katman, tip: 'Sevkiyat oluşturuldu',
        notlar: `${no} · ${teklifler.map((t) => t.teklif_no).join(', ')}`, kullanici: ctx.kullanici.kod });
      // Ofis kullanıcısı tahsilat görmez: avansa dönen tutar cevaba girmez
      if (kapanis && ctx.kullanici.rol === 'OFIS') kapanis.teklifler.forEach((x) => { delete x.avansa_donen; });
      return { ...sevkiyatYukle(id, ctx.kullanici.rol), kapanis };
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Sevkiyat oluşturulamadı: ' + e.message); }
  },

  /**
   * Sevkiyata sonradan eklenebilecek sipariş kalemleri. Yalnız bu gönderinin
   * taşıdığı siparişlerden, gönderide henüz olmayan kalemler gelir. Bu
   * gönderiyle "eksik" diye kapatılmış kalem de listelenir: tedariki
   * girilmeyi unutulmuş bir ürün sonradan gönderiye alınabilsin.
   */
  'GET /api/sevkiyat/:id/eklenebilir': async (ctx) => {
    const id = Number(ctx.params.id);
    const d = db();
    const sv = d.prepare('SELECT * FROM sevkiyat WHERE id=?').get(id);
    if (!sv || sv.katman !== 'SIRKET' || !['SIRKET', 'OFIS'].includes(ctx.kullanici.rol)) {
      hata(404, 'Sevkiyat bulunamadı');
    }
    const teklifIdler = d.prepare(
      'SELECT DISTINCT teklif_id FROM sevkiyat_satiri WHERE sevkiyat_id=?').all(id).map((r) => r.teklif_id);
    const icinde = new Set(d.prepare(
      'SELECT teklif_satiri_id FROM sevkiyat_satiri WHERE sevkiyat_id=? AND teklif_satiri_id IS NOT NULL')
      .all(id).map((r) => r.teklif_satiri_id));
    const tedStmt = d.prepare('SELECT COALESCE(SUM(adet),0) n FROM tedarik WHERE teklif_satiri_id=?');
    const buKapStmt = d.prepare(
      'SELECT COALESCE(SUM(adet),0) n FROM sevkiyat_kapanis WHERE sevkiyat_id=? AND teklif_satiri_id=?');
    const cikti = [];
    for (const tid of teklifIdler) {
      const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(tid);
      if (!t || t.katman !== 'SIRKET') continue;
      const sat = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(tid);
      const h = hesapla(satirlariCevir(sat), teklifParametresi(t));
      const adetler = satirAdetleri(tid);
      sat.forEach((r, i) => {
        if (icinde.has(r.id)) return;
        const a = adetler.get(r.id);
        const buKapanis = sayi(buKapStmt.get(id, r.id).n);
        // Başka gönderilerin kapattığı eksik beklenmez; bu gönderininki geri açılabilir
        const kalan = Math.max(a.adet - (a.kapatilan - buKapanis) - a.sevk, 0);
        if (kalan <= 0) return;
        const tedarik = sayi(tedStmt.get(r.id).n);
        cikti.push({
          teklif_id: tid, teklif_no: t.teklif_no, teklif_satiri_id: r.id,
          urun_adi: r.urun_adi, barkod: r.barkod, siparis_adet: a.adet,
          sevk_edilen: a.sevk, bu_kapanis: buKapanis, kalan, tedarik_edilen: tedarik,
          eldeki: Math.max(tedarik - a.sevk, 0),
          birim_fiyat_usd: Math.round(sayi((h.satirlar[i] || {}).birimFiyatUSD) * 100) / 100,
        });
      });
    }
    return cikti;
  },

  /**
   * Sevkiyata sipariş kalemi ekler. Gönderi bu kalemi eksik diye kapatmışsa
   * kapanış baştan kurulur: önce eski kapanış ve çözülen tahsilat geri
   * yazılır, sonra yeni adetlerle eksikler yeniden kapatılır. Böylece
   * sipariş tutarı ve avans, kalem en baştan gönderideymiş gibi düzelir.
   * İstenirse eksik tedarik de aynı adetle işlenir.
   */
  'POST /api/sevkiyat/:id/kalem-ekle': async (ctx) => {
    const id = Number(ctx.params.id);
    const g = ctx.govde || {};
    const d = db();
    const sv = d.prepare('SELECT * FROM sevkiyat WHERE id=?').get(id);
    if (!sv || sv.katman !== 'SIRKET' || !['SIRKET', 'OFIS'].includes(ctx.kullanici.rol)) {
      hata(404, 'Sevkiyat bulunamadı');
    }
    if (sv.durum === 'İptal') hata(400, 'İptal edilmiş gönderiye kalem eklenemez');

    const ts = d.prepare('SELECT * FROM teklif_satiri WHERE id=?').get(Number(g.teklif_satiri_id));
    if (!ts) hata(404, 'Sipariş kalemi bulunamadı');
    const t = d.prepare('SELECT * FROM teklif WHERE id=?').get(ts.teklif_id);
    const ayniSiparis = d.prepare(
      'SELECT 1 FROM sevkiyat_satiri WHERE sevkiyat_id=? AND teklif_id=? LIMIT 1').get(id, ts.teklif_id);
    if (!t || t.katman !== 'SIRKET' || !ayniSiparis) {
      hata(400, 'Yalnız bu gönderideki siparişlerin kalemleri eklenebilir');
    }
    if (d.prepare('SELECT 1 FROM sevkiyat_satiri WHERE sevkiyat_id=? AND teklif_satiri_id=?').get(id, ts.id)) {
      hata(400, 'Bu kalem gönderide zaten var; adedini kalem tablosundan değiştirin');
    }
    const adet = sayi(g.adet);
    if (!(adet > 0)) hata(400, 'Adet sıfırdan büyük olmalı');

    // Kapanmış dosya: gönderi numarası yazılarak onaylanır (PUT ile aynı kural)
    const kapali = (() => {
      const tk = d.prepare(`SELECT DISTINCT t.durum FROM sevkiyat_satiri ss JOIN teklif t ON t.id = ss.teklif_id
        WHERE ss.sevkiyat_id = ?`).all(id).map((r) => r.durum);
      return tk.length > 0 && tk.every((x) => KILITLI_DURUMLAR.includes(x));
    })();
    if (kapali && String(g.onay_no || '').trim() !== sv.sevkiyat_no) {
      hata(409, JSON.stringify({ kod: 'SEVKIYAT_KAPALI', sevkiyat_no: sv.sevkiyat_no,
        mesaj: `${sv.sevkiyat_no} gönderisinin siparişleri kapandı. Kapanmış dosyada değişiklik yapıyorsunuz.` }));
    }

    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const araciStmt = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`);
    const kapanisli = d.prepare('SELECT DISTINCT teklif_id FROM sevkiyat_kapanis WHERE sevkiyat_id=?')
      .all(id).map((r) => r.teklif_id);
    const teklifler = kapanisli.map((x) => kaynakStmt.get(x)).filter(Boolean);
    const onceki = new Map();
    for (const x of teklifler) {
      onceki.set(x.id, teklifTutari(x, satirStmt, kaynakStmt));
      const a = araciStmt.get(x.id);
      if (a) onceki.set('A' + a.id, teklifTutari(a, satirStmt, kaynakStmt));
    }

    const sat = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(t.id);
    const h = hesapla(satirlariCevir(sat), teklifParametresi(t));
    const i = sat.findIndex((r) => r.id === ts.id);
    const fiyat = sayi((h.satirlar[i] || {}).birimFiyatUSD);
    const uyarilar = [];
    let tedarikIslendi = 0;

    d.exec('BEGIN');
    try {
      // Tedarik: gönderilen toplam, tedarik edilenden fazlaysa fark işlenir
      if (g.tedarik_isle) {
        const tedarik = sayi(d.prepare('SELECT COALESCE(SUM(adet),0) n FROM tedarik WHERE teklif_satiri_id=?').get(ts.id).n);
        const sevk = sayi(d.prepare(`SELECT COALESCE(SUM(ss.sevk_adet),0) n FROM sevkiyat_satiri ss
          JOIN sevkiyat s2 ON s2.id = ss.sevkiyat_id WHERE ss.teklif_satiri_id=? AND s2.durum <> 'İptal'`).get(ts.id).n);
        const fark = sevk + adet - tedarik;
        if (fark > 0) {
          const tc = d.prepare(`SELECT id FROM tedarikci WHERE ad='TOPLANAN'`).get()
            || d.prepare(`SELECT tedarikci_id id FROM tedarik WHERE teklif_id=?
                 GROUP BY tedarikci_id ORDER BY SUM(adet) DESC LIMIT 1`).get(t.id);
          if (tc) {
            d.prepare(`INSERT INTO tedarik (teklif_id,teklif_satiri_id,tedarikci_id,adet,notlar,kaydeden)
              VALUES (?,?,?,?,?,?)`).run(t.id, ts.id, tc.id, fark, `${sv.sevkiyat_no} gönderisine eklenirken`, ctx.kullanici.kod);
            tedarikIslendi = fark;
          } else uyarilar.push('Tedarikçi bulunamadı; tedarik kaydı işlenmedi');
        }
      }

      const sira = sayi(d.prepare('SELECT COALESCE(MAX(sira),0) n FROM sevkiyat_satiri WHERE sevkiyat_id=?').get(id).n) + 1;
      satirlariYaz(id, [{ teklif_id: t.id, teklif_satiri_id: ts.id, barkod: ts.barkod, urun_adi: ts.urun_adi,
        firma: ts.firma, mensei: ts.mensei, etken_madde: ts.etken_madde, birim_fiyat_usd: fiyat,
        siparis_adet: sayi(ts.adet), sevk_adet: adet,
        parti_no: metin(g.parti_no), miad: miadDuzelt(g.miad) }], sira);

      // Kapanış baştan: geri al, yeni adetlerle yeniden kapat
      if (teklifler.length) {
        uyarilar.push(...kapanisiGeriAl(id, ctx.kullanici, true).map((u) =>
          `${u.teklif_no}: ${u.tutar.toFixed(2)} $ eski yerine yazılamadı (başka siparişe dağıtılmış)`));
        eksikleriKapat(id, teklifler, onceki, ctx.kullanici);
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Kalem eklenemedi: ' + e.message); }

    giderleriDagit(id, ctx.kullanici.kod);
    aktiviteYaz({ musteri_id: t.musteri_id, teklif_id: t.id, katman: 'SIRKET', tip: 'Sevkiyata kalem eklendi',
      notlar: `${sv.sevkiyat_no} · ${ts.urun_adi} · ${sayi(adet)} adet`
        + (tedarikIslendi ? ` · ${sayi(tedarikIslendi)} adet tedarik işlendi` : ''),
      kullanici: ctx.kullanici.kod });

    const sonraki = teklifler.map((x) => {
      const a = araciStmt.get(x.id);
      const r = { teklif_no: x.teklif_no, onceki: onceki.get(x.id), sonraki: teklifTutari(x, satirStmt, kaynakStmt) };
      if (a && araciGorur(ctx.kullanici.rol)) {
        r.araci = { teklif_no: a.teklif_no, onceki: onceki.get('A' + a.id), sonraki: teklifTutari(a, satirStmt, kaynakStmt) };
      }
      return r;
    });
    return { ...sevkiyatYukle(id, ctx.kullanici.rol), eklenen: { urun_adi: ts.urun_adi, adet, tedarik: tedarikIslendi },
      tutarlar: ctx.kullanici.rol === 'OFIS' ? [] : sonraki, uyarilar };
  },

  'PUT /api/sevkiyat/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    const d = db();
    const sv = d.prepare('SELECT * FROM sevkiyat WHERE id=?').get(id);
    if (!sv) hata(404, 'Sevkiyat bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && sv.katman === 'ARACI') hata(404, 'Sevkiyat bulunamadı');
    /* Sevkiyat fiziksel bir iştir ve sahibi şirket tarafıdır. Aracı kutuları,
       adetleri, ağırlıkları değiştiremez; kendi belgesini aynı gönderiden
       üretir. Aksi halde iki taraf aynı kutuya farklı adet yazar. */
    if (ctx.kullanici.rol === 'ARACI' && sv.katman === 'SIRKET') {
      hata(403, 'Bu gönderi şirket tarafından yönetiliyor. Aracı tarafından değiştirilemez.');
    }

    /* Kapalı dosya koruması. Taşıdığı siparişlerin hepsi kapandıysa bu
       gönderi tamamlanmış bir iştir; üzerinde oynamak geçmiş kaydı bozar.
       Yalnız gönderi durumunu ilerletmek (Teslim Edildi gibi) serbesttir,
       çünkü kapanmış dosyanın sevk durumu düzeltilebilmeli. */
    const kapali = (() => {
      const tk = d.prepare(`
        SELECT DISTINCT t.durum FROM sevkiyat_satiri ss JOIN teklif t ON t.id = ss.teklif_id
         WHERE ss.sevkiyat_id = ?`).all(id).map((r) => r.durum);
      return tk.length > 0 && tk.every((x) => KILITLI_DURUMLAR.includes(x));
    })();

    if (kapali) {
      const yalnizDurum = Object.keys(ctx.govde)
        .every((k) => k === 'durum' || k === 'onay_no');
      if (!yalnizDurum && String(ctx.govde.onay_no || '').trim() !== sv.sevkiyat_no) {
        hata(409, JSON.stringify({
          kod: 'SEVKIYAT_KAPALI', sevkiyat_no: sv.sevkiyat_no,
          mesaj: `${sv.sevkiyat_no} gönderisinin siparişleri kapandı. ` +
            'Kapanmış dosyada değişiklik yapıyorsunuz.',
        }));
      }
    }

    const alanlar = ['sevkiyat_no','sevk_tarihi','durum','ci_no','ci_tarihi','teslim_sekli',
      'odeme_kosulu','mensei_ulke','varis_ulke','tasiyici','takip_no','tasima_sekli','kalkis',
      'varis','brut_agirlik','net_agirlik','olculer','navlun_musteriye','gercek_navlun',
      'gumruk_gideri','sertifika_gideri','diger_gider','notlar','hazirlayan'];
    /* İptal edilen gönderi siparişi kapatmış olamaz: kapanış geri alınır.
       İptalden geri dönülürse eksikler açık kalır; yeniden kapatmak için
       gönderi silinip yeniden oluşturulur. */
    if (ctx.govde.durum === 'İptal' && sv.durum !== 'İptal') {
      d.exec('BEGIN');
      try { kapanisiGeriAl(id, ctx.kullanici); d.exec('COMMIT'); }
      catch (e) { d.exec('ROLLBACK'); hata(500, 'Kapanış geri alınamadı: ' + e.message); }
    }

    const set = [], deger = [];
    for (const a of alanlar) if (ctx.govde[a] !== undefined) { set.push(`${a}=?`); deger.push(ctx.govde[a]); }
    if (set.length) { deger.push(id); d.prepare(`UPDATE sevkiyat SET ${set.join(',')} WHERE id=?`).run(...deger); }

    if (Array.isArray(ctx.govde.satirlar)) {
      d.exec('BEGIN');
      try {
        satirlariTazele(id, ctx.govde.satirlar);
        // Gönderilen adet değiştiyse kapanan eksik de ona göre düzelir
        kapanisiTazele(id);
        d.exec('COMMIT');
      } catch (e) { d.exec('ROLLBACK'); hata(500, 'Kalemler kaydedilemedi: ' + e.message); }
    }
    if (Array.isArray(ctx.govde.koliler)) {
      d.exec('BEGIN');
      try { kolileriYaz(id, ctx.govde.koliler); d.exec('COMMIT'); }
      catch (e) { d.exec('ROLLBACK'); hata(500, 'Koliler kaydedilemedi: ' + e.message); }
    }
    giderleriDagit(id, ctx.kullanici.kod);
    return sevkiyatYukle(id, ctx.kullanici.rol);
  },

  'POST /api/sevkiyat/:id/koli-otomatik': async (ctx) => {
    const id = Number(ctx.params.id);
    const sv = db().prepare('SELECT * FROM sevkiyat WHERE id=?').get(id);
    if (!sv) hata(404, 'Sevkiyat bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && sv.katman === 'ARACI') hata(404, 'Sevkiyat bulunamadı');
    const n = kolileriOtomatikUret(id);
    return { ok: true, koli_sayisi: n, ...sevkiyatYukle(id, ctx.kullanici.rol) };
  },

  /**
   * Aynı sevkiyattan ARACI fiyatlarıyla belge verisi.
   *
   * Sevkiyat fizikseldir ve tektir: kutular, adetler, parti ve miad iki
   * katmanda da aynıdır. Ayrılan tek şey FİYATTIR. Bu yüzden sevkiyat
   * kopyalanmaz; belge üretilirken fiyat aracının kendi teklifinden alınır.
   *
   * Şirket kullanıcısı bu ucu çağıramaz; aracı fiyatları o tarafa geçmez.
   */
  'GET /api/sevkiyat/:id/araci-belge': async (ctx) => {
    if (ctx.kullanici.rol !== 'ARACI') hata(403, 'Bu belge yalnız aracı katmanında üretilir');
    const d = db();
    const id = Number(ctx.params.id);
    const veri = sevkiyatYukle(id, ctx.kullanici.rol);
    if (veri.sevkiyat.katman === 'ARACI') return veri;   // zaten aracı sevkiyatı

    /* Her siparişin aracı kopyası olmalı. Yoksa fiyat şirket fiyatına
       düşerdi ve müşteriye yanlış rakam giderdi; onun yerine dururuz. */
    const eslesme = new Map();
    for (const g of veri.gruplar) {
      const a = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(g.teklif.id);
      if (!a) hata(400, `${g.teklif.teklif_no} için aracı kopyası yok. Önce teklifi aracı katmanına kopyalayın.`);

      /* Fiyat elle kilitlenmemiş satırlarda marjdan hesaplanır. Şirket
         fiyatına düşmek yanlış olurdu: müşteriye aracı zammı olmadan rakam
         giderdi. Bu yüzden aracı hesabı burada çalıştırılır, ekranda görünen
         fiyatın aynısı belgeye gider. */
      /* Şirket hesabı TAM teklif kaydıyla yapılır. Sevkiyat grubundaki
         teklif özeti yalnız numara ve durum taşır; onunla hesaplanırsa kur,
         KDV ve marj varsayılana düşer ve aracı CI fiyatları teklif
         ekranındakinden farklı çıkar. Bu hata Eylül'de belgelere yansıdı. */
      araciSiraOnar(a.id);
      const kt = d.prepare('SELECT * FROM teklif WHERE id=?').get(g.teklif.id);
      const aSat = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(a.id);
      const kSat = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(kt.id);
      const kHesap = hesapla(satirlariCevir(kSat), teklifParametresi(kt));
      // Aracı satırları bağlı şirket satırına göre hizalanır; sıraya güvenilmez
      const kIndeks = new Map(kSat.map((x, i) => [x.id, i]));
      const hizali = aSat.every((x) => kIndeks.has(x.kaynak_satir_id))
        ? { ...kHesap, satirlar: aSat.map((x) => kHesap.satirlar[kIndeks.get(x.kaynak_satir_id)]) } : kHesap;
      const aHesap = hesaplaAraci(hizali, satirlariCevir(aSat),
        { ...teklifParametresi(a), araciSevkiyatGideriUSD: a.sevkiyat_gideri_usd });

      const satirlar = new Map();      // aracı sırasına göre
      const kaynaga = new Map();       // bağlı şirket satırına göre
      aSat.forEach((r, i) => {
        const h = aHesap.satirlar[i] || {};
        const kayit = { ...r, __fiyat: sayi(h.birimFiyatUSD) };
        satirlar.set(r.sira, kayit);
        if (r.kaynak_satir_id != null) kaynaga.set(r.kaynak_satir_id, kayit);
      });
      eslesme.set(g.teklif.id, { teklif: a, satirlar, kaynaga });
    }

    const siraStmt = d.prepare('SELECT sira FROM teklif_satiri WHERE id=?');
    const eksik = [];
    veri.satirlar = veri.satirlar.map((r) => {
      const e = eslesme.get(r.teklif_id);
      const ks = r.teklif_satiri_id ? siraStmt.get(r.teklif_satiri_id) : null;
      /* Teklif satırı bağı kopmuş olabilir (eski kayıtlarda satırlar
         silinip yeniden yazılıyordu). O zaman ürün adıyla eşleştir;
         sessizce sıfır fiyat basmaktan iyidir. */
      // Önce birebir bağ (sevkiyat satırı -> şirket satırı -> aracı satırı), sonra sıra
      let aSatir = r.teklif_satiri_id ? e.kaynaga.get(r.teklif_satiri_id) : null;
      if (!aSatir && ks) aSatir = e.satirlar.get(ks.sira);
      if (!aSatir) {
        for (const x of e.satirlar.values()) {
          if (String(x.urun_adi) === String(r.urun_adi)) { aSatir = x; break; }
        }
      }
      const fiyat = aSatir
        ? (aSatir.elle_fiyat_usd != null ? sayi(aSatir.elle_fiyat_usd) : sayi(aSatir.__fiyat))
        : 0;
      if (!aSatir || !fiyat) {
        // Fiyat bulunamadı: şirket fiyatına DÜŞMEZ, sıfır kalır ve raporlanır
        eksik.push(r.urun_adi);
        return { ...r, teklif_id: e.teklif.id, birim_fiyat_usd: 0 };
      }
      return { ...r, teklif_id: e.teklif.id, birim_fiyat_usd: fiyat };
    });

    veri.gruplar = veri.gruplar.map((g) => {
      const e = eslesme.get(g.teklif.id);
      const kendi = veri.satirlar.filter((r) => r.teklif_id === e.teklif.id);
      return { ...g, teklif: e.teklif,
        tutar: kendi.reduce((a, r) => a + sayi(r.sevk_adet) * sayi(r.birim_fiyat_usd), 0),
        tahsil_edilen: d.prepare(
          'SELECT COALESCE(SUM(tutar),0) v FROM tahsilat_dagitim WHERE teklif_id=?').get(e.teklif.id).v };
    });

    // Navlun da aracının kendi teklifinden
    const navlun = [...eslesme.values()].reduce((a, e) => a + sayi(e.teklif.navlun_yansitilan), 0);
    const tutar = veri.satirlar.reduce((a, r) => a + sayi(r.sevk_adet) * sayi(r.birim_fiyat_usd), 0);
    veri.sevkiyat = { ...veri.sevkiyat, katman: 'ARACI',
      navlun_musteriye: Math.round(navlun * 100) / 100,
      ci_no: veri.sevkiyat.ci_no ? veri.sevkiyat.ci_no + '-A' : null };
    veri.ozet = { ...veri.ozet, tutar,
      navlun_musteriye: veri.sevkiyat.navlun_musteriye,
      fatura_toplam: tutar + veri.sevkiyat.navlun_musteriye };
    veri.fiyati_bulunamayan = eksik;
    veri.belge_katmani = 'ARACI';
    return veri;
  },

  /**
   * Sevkiyatla kapanan eksik kalemlerden yeni teklif. Başlık bilgileri eski
   * siparişten, parametreler (kur, KDV) bugünden gelir. Birim fiyatlar eski
   * siparişteki fiyattır ve kilitlidir: müşteri o fiyatı kabul etmişti.
   * Maliyet bugünkü kurla yeniden hesaplandığı için marj eşiğin altına
   * düşen satır teklif ekranında uyarı verir.
   *
   * Eski siparişin aracı kopyası varsa yeni teklifin de aracı kopyası açılır,
   * aracının eski fiyatlarıyla. Cevapta yalnız şirket teklifi döner.
   * Aynı kapanış için ikinci kez çağrılırsa mevcut teklif döner.
   */
  'POST /api/sevkiyat/:id/eksik-teklif': async (ctx) => {
    const d = db();
    const sevkiyatId = Number(ctx.params.id);
    const eskiId = Number((ctx.govde || {}).teklif_id);
    const sv = d.prepare('SELECT * FROM sevkiyat WHERE id=?').get(sevkiyatId);
    if (!sv || sv.katman !== 'SIRKET') hata(404, 'Sevkiyat bulunamadı');
    const eski = d.prepare('SELECT * FROM teklif WHERE id=?').get(eskiId);
    if (!eski || eski.katman !== 'SIRKET') hata(404, 'Sipariş bulunamadı');

    const mevcut = d.prepare(`SELECT id FROM teklif WHERE katman='SIRKET'
      AND eksik_kaynak_teklif_id=? AND eksik_kaynak_sevkiyat_id=?`).get(eskiId, sevkiyatId);
    if (mevcut) return { ...teklifYukle(mevcut.id, ctx.kullanici.rol), zaten_vardi: true };

    const kapanan = d.prepare(`
      SELECT k.teklif_satiri_id, SUM(k.adet) adet FROM sevkiyat_kapanis k
       WHERE k.sevkiyat_id=? AND k.teklif_id=? GROUP BY k.teklif_satiri_id`).all(sevkiyatId, eskiId);
    const kapananAdet = new Map(kapanan.filter((x) => x.adet > 1e-9).map((x) => [x.teklif_satiri_id, sayi(x.adet)]));
    if (!kapananAdet.size) hata(400, 'Bu sevkiyatta bu sipariş için kapanan eksik kalem yok');

    const siraliStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id');
    const eskiSat = siraliStmt.all(eskiId);
    const eskiHesap = hesapla(satirlariCevir(eskiSat), teklifParametresi(eski));
    const p = parametreOku();

    const baslikKopyala = (no, katman, kaynakTeklifId, marj) => d.prepare(`
      INSERT INTO teklif (teklif_no,katman,kaynak_teklif_id,sirket_id,musteri_id,tarih,gecerlilik,durum,
        teslim_sekli,teslim_yeri,odeme_kosulu,bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,
        ship_unvan,ship_adres,ship_yetkili,kur_snapshot,kur_kaynagi,kur_zaman,
        kdv_orani_snapshot,araci_orani_snapshot,global_marj_yuzde,marj_esigi_uyari,
        dagitim_anahtari,banka_orani,komisyon_orani,vade_gun,yillik_faiz,banka_goster,
        hazirlayan,notlar,eksik_kaynak_teklif_id,eksik_kaynak_sevkiyat_id)
      SELECT ?,?,?,sirket_id,musteri_id,date('now'),?,'Taslak',
             teslim_sekli,teslim_yeri,odeme_kosulu,bill_unvan,bill_adres,bill_yetkili,bill_vergi_no,
             ship_unvan,ship_adres,ship_yetkili,?,'parametre',?,
             ?,?,?,?,
             dagitim_anahtari,banka_orani,komisyon_orani,vade_gun,yillik_faiz,banka_goster,
             ?,?,?,?
        FROM teklif WHERE id=?`).run(
      no, katman, kaynakTeklifId, p.varsayilan_gecerlilik || eski.gecerlilik || '7 days',
      sayi(p.satis_kuru_tl_usd, eski.kur_snapshot), new Date().toISOString(),
      sayi(p.kdv_orani, 0.10), sayi(p.araci_orani, 0.05), marj, sayi(p.marj_esigi_uyari, 12),
      ctx.kullanici.ad,
      `${eski.teklif_no} siparişinin ${sv.sevkiyat_no} sevkiyatında gönderilemeyen kalemler. `
        + 'Birim fiyatlar önceki siparişten alındı ve kilitlendi.',
      eskiId, sevkiyatId, katman === 'ARACI' ? kaynakTeklifId : eskiId);

    const satirEkle = d.prepare(`
      INSERT INTO teklif_satiri (teklif_id,sira,urun_id,barkod,urun_adi,firma,mensei,etken_madde,
        depocu_fiyati_tl,indirimli_depocu_fiyati_tl,iskonto_uygulandi,sabit_cekirdek_usd,adet,
        birim_degisken_gider_usd,marj_yuzde,elle_fiyat_usd,kilitli,notlar,ozel_marj,elle_maliyet_usd)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?)`);

    d.exec('BEGIN');
    try {
      const no = teklifNoUret(eski.sirket_id, 'SIRKET', null);
      const yeniId = Number(baslikKopyala(no, 'SIRKET', null, eski.global_marj_yuzde).lastInsertRowid);

      let sira = 0, kalem = 0, adetToplam = 0;
      const yeniSatir = new Map();   // eski şirket satırı -> { id, sira } yeni şirket satırı
      eskiSat.forEach((r, i) => {
        const adet = kapananAdet.get(r.id);
        if (!adet) return;
        const fiyat = Math.round(sayi((eskiHesap.satirlar[i] || {}).birimFiyatUSD) * 10000) / 10000;
        const ek = satirEkle.run(yeniId, ++sira, r.urun_id, r.barkod, r.urun_adi, r.firma, r.mensei, r.etken_madde,
          r.depocu_fiyati_tl, r.indirimli_depocu_fiyati_tl, r.iskonto_uygulandi, r.sabit_cekirdek_usd, adet,
          r.birim_degisken_gider_usd, r.marj_yuzde, fiyat, r.notlar, r.ozel_marj, r.elle_maliyet_usd);
        yeniSatir.set(r.id, { id: Number(ek.lastInsertRowid), sira });
        kalem++; adetToplam += adet;
      });

      // Eski siparişin aracı kopyası varsa aynı kalemler aracı fiyatlarıyla
      const eskiA = d.prepare(`SELECT * FROM teklif WHERE kaynak_teklif_id=? AND katman='ARACI'`).get(eskiId);
      if (eskiA) {
        const aSat = siraliStmt.all(eskiA.id);
        const aHesap = hesaplaAraci(eskiHesap, satirlariCevir(aSat),
          { ...teklifParametresi(eskiA), araciSevkiyatGideriUSD: eskiA.sevkiyat_gideri_usd });
        const aNo = teklifNoUret(eski.sirket_id, 'ARACI', no);
        const aId = Number(baslikKopyala(aNo, 'ARACI', yeniId, eskiA.global_marj_yuzde).lastInsertRowid);
        const siraya = new Map(), ada = new Map();
        aSat.forEach((r, i) => {
          siraya.set(r.sira, { r, i });
          if (!ada.has(String(r.urun_adi))) ada.set(String(r.urun_adi), { r, i });
        });
        const bagla = d.prepare('UPDATE teklif_satiri SET kaynak_satir_id=? WHERE id=?');
        for (const ks of eskiSat) {
          const adet = kapananAdet.get(ks.id);
          if (!adet) continue;
          const e = siraya.get(ks.sira) || ada.get(String(ks.urun_adi));
          const ys = yeniSatir.get(ks.id);
          if (!e || !ys) continue;
          const fiyat = Math.round(sayi((aHesap.satirlar[e.i] || {}).birimFiyatUSD) * 10000) / 10000;
          // Aracı satırı şirket satırıyla aynı sırayı alır ve ona bağlanır
          const ek = satirEkle.run(aId, ys.sira, e.r.urun_id, e.r.barkod, e.r.urun_adi, e.r.firma, e.r.mensei,
            e.r.etken_madde, e.r.depocu_fiyati_tl, e.r.indirimli_depocu_fiyati_tl, e.r.iskonto_uygulandi,
            e.r.sabit_cekirdek_usd, adet, e.r.birim_degisken_gider_usd, e.r.marj_yuzde, fiyat, e.r.notlar,
            e.r.ozel_marj, e.r.elle_maliyet_usd);
          bagla.run(ys.id, Number(ek.lastInsertRowid));
        }
        aktiviteYaz({ musteri_id: eskiA.musteri_id, teklif_id: aId, katman: 'ARACI',
          tip: 'Eksik kalemlerden teklif', notlar: `${eskiA.teklif_no} · ${sv.sevkiyat_no} → ${aNo}`,
          kullanici: ctx.kullanici.kod });
      }

      d.exec('COMMIT');
      aktiviteYaz({ musteri_id: eski.musteri_id, teklif_id: yeniId, katman: 'SIRKET',
        tip: 'Eksik kalemlerden teklif',
        notlar: `${eski.teklif_no} · ${sv.sevkiyat_no} → ${no} · ${kalem} kalem, ${sayi(adetToplam)} adet`,
        kullanici: ctx.kullanici.kod });
      return teklifYukle(yeniId, ctx.kullanici.rol);
    } catch (e) { d.exec('ROLLBACK'); hata(500, 'Teklif oluşturulamadı: ' + e.message); }
  },

  'DELETE /api/sevkiyat/:id': async (ctx) => {
    const id = Number(ctx.params.id);
    const sv = db().prepare('SELECT * FROM sevkiyat WHERE id=?').get(id);
    if (!sv) hata(404, 'Sevkiyat bulunamadı');
    if (!araciGorur(ctx.kullanici.rol) && sv.katman === 'ARACI') hata(404, 'Sevkiyat bulunamadı');
    /* Sevkiyat fiziksel bir iştir ve sahibi şirket tarafıdır. Aracı kutuları,
       adetleri, ağırlıkları değiştiremez; kendi belgesini aynı gönderiden
       üretir. Aksi halde iki taraf aynı kutuya farklı adet yazar. */
    if (ctx.kullanici.rol === 'ARACI' && sv.katman === 'SIRKET') {
      hata(403, 'Bu gönderi şirket tarafından yönetiliyor. Aracı tarafından değiştirilemez.');
    }
    const etkilenen = db().prepare('SELECT DISTINCT teklif_id FROM sevkiyat_satiri WHERE sevkiyat_id=?').all(id);
    let uyarilar = [];
    db().exec('BEGIN');
    try {
      // Kapanış geri alınır: eksik adetler yeniden açılır, avansa dönen para dağıtıma döner
      uyarilar = kapanisiGeriAl(id, ctx.kullanici);
      db().prepare('DELETE FROM sevkiyat WHERE id=?').run(id);
      db().exec('COMMIT');
    } catch (e) { db().exec('ROLLBACK'); hata(500, 'Sevkiyat silinemedi: ' + e.message); }
    for (const e of etkilenen) {
      navlunuTazele(e.teklif_id);
      teklifDurumunuTazele(e.teklif_id, ctx.kullanici.kod);
    }
    // Aracı uyarıları yalnız aracıya gösterilir
    return { ok: true, uyarilar: uyarilar.filter((u) => araciGorur(ctx.kullanici.rol) || u.katman !== 'ARACI') };
  },

  /* ---- Aktivite ---- */
  'POST /api/aktivite': async (ctx) => {
    const g = ctx.govde;
    aktiviteYaz({ musteri_id: g.musteri_id ?? null, teklif_id: g.teklif_id ?? null,
      katman: ctx.kullanici.rol, tip: g.tip || 'Not', notlar: metin(g.notlar), kullanici: ctx.kullanici.kod });
    return { ok: true };
  },

  /* ---- Gösterge paneli ---- */
  'GET /api/gosterge': async (ctx) => {
    const rol = ctx.kullanici.rol;
    const d = db();
    const pazar = pazarSec(ctx);
    // gösterge her rolde şirket katmanını ve seçili pazarı özetler
    const kk = `WHERE t.katman='SIRKET' AND ${pazarKosulu('t')}`;
    const tumTeklifler = d.prepare(`
      SELECT t.*, s.kod sirket_kod, s.ticari_ad sirket_ad, s.renk sirket_renk, m.unvan musteri_unvan
        FROM teklif t JOIN sirket s ON s.id=t.sirket_id
        LEFT JOIN musteri m ON m.id=t.musteri_id ${kk}`).all(pazar);
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const tahStmt = d.prepare('SELECT COALESCE(SUM(tutar),0) t FROM tahsilat_dagitim WHERE teklif_id=?');
    const sevkTarihStmt = d.prepare(SON_SEVK_SQL);
    const bugunGun = yerelGun();

    /* Tek tanım (teklifFinansi): ciro faturalanacak tutardır, kâr ve maliyet
       aynı adetlerden hesaplanır. Ürün marjı ve markup ürün tabanındandır.
       Gerçek navlun gideri girilmemiş tekliflerde navlun kâra eklenmez. */
    const ozetle = (liste) => {
      const o = { ciro: 0, urunCiro: 0, maliyet: 0, urunKar: 0, navlunKar: 0, kar: 0, tahsil: 0, acikBakiye: 0,
        gecikmis: 0, gecikmeSayisi: 0, enEskiGecikme: 0,
        navlunEksik: 0, navlunEksikTutar: 0, aktif: 0 };
      for (const t of liste) {
        // Ciro, kâr ve bakiye yalnız onaylanmış işlerden: teklif borç yazmaz
        if (!siparisMi(t.durum)) continue;
        const f = teklifFinansi(t, satirStmt, kaynakStmt);
        const tt = tahStmt.get(t.id).t;
        const p = f.parite;   // EUR teklif USD karşılığıyla toplanır
        o.aktif++;
        o.ciro += f.ciro * p; o.urunCiro += f.urunCiro * p; o.maliyet += f.maliyet * p;
        o.urunKar += f.urunKar * p; o.navlunKar += f.navlunKar * p; o.kar += f.netKar * p;
        o.tahsil += tt * p; o.acikBakiye += Math.max(f.ciro - tt, 0) * p;
        /* Gecikmiş alacak açık bakiyenin vadesi geçmiş kısmıdır; ayrı bir
           kalem değil, aynı paranın uyarı gerektiren bölümü. */
        const vade = vadeDurumu(t, f.ciro - tt, bugunGun, sevkTarihStmt);
        if (vade.gecikme_gun > 0) {
          o.gecikmis += Math.max(f.ciro - tt, 0) * p;
          o.gecikmeSayisi++;
          o.enEskiGecikme = Math.max(o.enEskiGecikme, vade.gecikme_gun);
        }
        if (f.navlunEksik) { o.navlunEksik++; o.navlunEksikTutar += f.navlunGelir * p; }
      }
      o.marj = o.urunCiro > 0 ? (o.urunKar / o.urunCiro) * 100 : 0;
      o.markup = o.maliyet > 0 ? (o.urunKar / o.maliyet) * 100 : 0;
      return o;
    };

    const durumDagilimi = {};
    const sirketDagilimi = {};
    for (const t of tumTeklifler) {
      durumDagilimi[t.durum] = (durumDagilimi[t.durum] || 0) + 1;
      if (!sirketDagilimi[t.sirket_kod]) sirketDagilimi[t.sirket_kod] = { kod: t.sirket_kod, ad: t.sirket_ad, renk: t.sirket_renk, adet: 0, tutar: 0 };
      sirketDagilimi[t.sirket_kod].adet++;
      sirketDagilimi[t.sirket_kod].tutar += teklifTutari(t, satirStmt, kaynakStmt) * (sayi(t.usd_paritesi) || 1);
    }
    const so = ozetle(tumTeklifler);

    /* Teklif performansı: ne kadarlık teklif verildi, ne kadarı onaylandı.
       Tutar teklifin kendi toplamıdır (USD karşılığı); sevkiyat düzeltmesi
       ciroya aittir, burada teklif edilen değer sayılır. */
    const tp = { verilen: { adet: 0, tutar: 0 }, onaylanan: { adet: 0, tutar: 0 },
      bekleyen: { adet: 0, tutar: 0 }, kaybedilen: { adet: 0, tutar: 0 } };
    for (const t of tumTeklifler) {
      if (t.durum === 'Taslak') continue;
      const { h } = teklifHesabi(t, satirStmt, kaynakStmt);
      const v = h.toplam.genelToplamUSD * (sayi(t.usd_paritesi) || 1);
      const ekle = (k) => { tp[k].adet++; tp[k].tutar += v; };
      ekle('verilen');
      if (siparisMi(t.durum)) ekle('onaylanan');
      else if (t.durum === 'Kaybedildi') ekle('kaybedilen');
      else ekle('bekleyen');
    }
    const sonuclanan = tp.onaylanan.tutar + tp.kaybedilen.tutar;
    tp.onay_orani = tp.verilen.tutar > 0 ? (tp.onaylanan.tutar / tp.verilen.tutar) * 100 : 0;
    tp.kazanma_orani = sonuclanan > 0 ? (tp.onaylanan.tutar / sonuclanan) * 100 : 0;
    const ciro = so.ciro, maliyet = so.maliyet, kar = so.kar, tahsil = so.tahsil, acikBakiye = so.acikBakiye;

    let araciOzet = null;
    if (rol === 'ARACI') {
      const ar = d.prepare(`SELECT t.* FROM teklif t WHERE t.katman='ARACI' AND ${pazarKosulu('t')}`).all(pazar);
      const ao = ozetle(ar);
      araciOzet = { teklifSayisi: ar.length, ciro: ao.ciro, kar: ao.kar, urunKar: ao.urunKar, marj: ao.marj,
        tahsil: ao.tahsil, bakiye: ao.acikBakiye, navlunEksik: ao.navlunEksik,
        // Şirket tarafı değişip aracının henüz fiyat kontrolü yapmadığı teklifler
        kontrol: d.prepare(`
          SELECT t.id, t.teklif_no, t.durum, m.unvan musteri_unvan, COUNT(s.id) adet, MAX(s.tarih) son_tarih,
                 (SELECT s2.ozet FROM araci_senkron s2 WHERE s2.araci_teklif_id = t.id AND s2.goruldu = 0
                   ORDER BY s2.id DESC LIMIT 1) son_ozet
            FROM araci_senkron s JOIN teklif t ON t.id = s.araci_teklif_id
            LEFT JOIN musteri m ON m.id = t.musteri_id
           WHERE s.goruldu = 0 GROUP BY t.id ORDER BY MAX(s.id) DESC`).all() };
    }

    return {
      sirket: { teklifSayisi: tumTeklifler.length, aktifSayisi: so.aktif, ciro, urunCiro: so.urunCiro, maliyet,
                urunKar: so.urunKar, navlunKar: so.navlunKar, kar, tahsil, acikBakiye,
                gecikmis: so.gecikmis, gecikmeSayisi: so.gecikmeSayisi, enEskiGecikme: so.enEskiGecikme,
                marj: so.marj, markup: so.markup,
                navlunEksik: so.navlunEksik, navlunEksikTutar: so.navlunEksikTutar },
      araci: araciOzet,
      teklifler: tp,
      durumDagilimi,
      sirketDagilimi: Object.values(sirketDagilimi).sort((a, b) => b.tutar - a.tutar),
      siparisler: (() => {
        /* Gösterge panelinin iş listesi: rakam değil, yapılacak iş.
           Her satır tıklanabilir bir hamle olsun diye sipariş kimliğiyle. */
        const liste = siparisleriHesapla(rol === 'ARACI' ? 'ARACI' : 'SIRKET', pazar);
        const asamalar = {};
        for (const x of liste) {
          if (!asamalar[x.asama]) asamalar[x.asama] = { asama: x.asama, ad: x.asama_ad, adet: 0, tutar: 0 };
          asamalar[x.asama].adet++; asamalar[x.asama].tutar += x.tutar * (x.usd_paritesi || 1);
        }
        const is = [];
        for (const x of liste) {
          if (x.asama === 'hazir') {
            is.push({ oncelik: 1, tip: 'Sevke hazır', id: x.id, no: x.teklif_no,
              musteri: x.musteri_unvan,
              notlar: x.paketlenen > 0
                ? `${sayi(x.paketlenen)} adet paketlendi; gönderi yola çıkınca "Yolda" yapın`
                : `${sayi(x.gerekli)} adet hazır, gönderi bekliyor`,
              gun: x.gun, hedef: 'sevkiyat' });
          } else if (x.asama === 'kismi') {
            is.push({ oncelik: 2, tip: 'Kısmi sevk', id: x.id, no: x.teklif_no,
              musteri: x.musteri_unvan,
              notlar: `${sayi(x.gerekli - x.sevk)} adet daha gönderilecek`, gun: x.gun, hedef: 'sevkiyat' });
          } else if (x.asama === 'tedarikte') {
            is.push({ oncelik: 3, tip: 'Tedarik eksik', id: x.id, no: x.teklif_no,
              musteri: x.musteri_unvan,
              notlar: `${sayi(x.gerekli - x.tedarik)} adet tedarik edilmedi`, gun: x.gun, hedef: 'tedarik' });
          } else if (x.asama === 'yeni') {
            // Onaylandı ama tedarike devredilmedi: bekleyen tek hamle sizde
            is.push({ oncelik: x.gun >= 2 ? 3 : 4, tip: 'Tedarike aktar', id: x.id, no: x.teklif_no,
              musteri: x.musteri_unvan,
              notlar: x.gun >= 2 ? `${x.gun} gündür aktarılmadı` : 'tedarik ekibine devredilmedi',
              gun: x.gun, hedef: 'siparis' });
          }
          if (x.asama === 'kapandi' && x.bakiye > 0.01 && !x.kapanis_notu) {
            is.push({ oncelik: 1, tip: 'Bakiyeli kapanış', id: x.id, no: x.teklif_no,
              musteri: x.musteri_unvan, notlar: `${usdMetin(x.bakiye)} açıkken kapanmış, gerekçe yok`, gun: x.gun, hedef: 'tahsilat' });
          }
          if (x.asama !== 'kapandi' && x.bakiye > 0.01 && x.sevk > 0) {
            is.push({ oncelik: 2, tip: 'Tahsilat bekliyor', id: x.id, no: x.teklif_no,
              musteri: x.musteri_unvan, notlar: `${usdMetin(x.bakiye)} açık`, gun: x.gun, hedef: 'tahsilat' });
          }
        }
        is.sort((a, b) => a.oncelik - b.oncelik || b.gun - a.gun);
        return {
          asamalar: Object.values(asamalar),
          toplam: liste.length,
          yapilacaklar: is.slice(0, 12),
          yapilacak_sayisi: is.length,
        };
      })(),
      musteriSayisi: d.prepare('SELECT COUNT(*) c FROM musteri WHERE aktif=1').get().c,
      urunSayisi: d.prepare('SELECT COUNT(*) c FROM urun WHERE aktif=1').get().c,
      sonAktiviteler: d.prepare(`
        SELECT a.*, m.unvan musteri_unvan, t.teklif_no
          FROM aktivite a LEFT JOIN musteri m ON m.id=a.musteri_id
          LEFT JOIN teklif t ON t.id=a.teklif_id
         ${katmanSuzgeci(rol, 'a') ? 'WHERE ' + katmanSuzgeci(rol, 'a') : ''}
         ORDER BY a.tarih DESC LIMIT 15`).all(),
    };
  },

  /* ---- Raporlama ---- */
  'GET /api/rapor/marj': async (ctx) => {
    const d = db();
    /* Gösterge ile aynı tanım: yalnız aktif teklifler (taslak ve kayıp
       hariç), faturalanacak adetler, ürün kârı ürün satışına bölünür.
       İki katman toplanmaz: aynı mal iki kez sayılır. */
    const katman = katmanSec(ctx);
    const teklifler = d.prepare(
      `SELECT * FROM teklif WHERE katman=? AND ${pazarKosulu()} AND durum IN ${SIPARIS_SQL}`)
      .all(katman, pazarSec(ctx));
    const satirStmt = d.prepare('SELECT * FROM teklif_satiri WHERE teklif_id=?');
    const kaynakStmt = d.prepare('SELECT * FROM teklif WHERE id=?');
    const kova = { iskontolu: { adet: 0, ciro: 0, kar: 0 }, iskontosuz: { adet: 0, ciro: 0, kar: 0 } };
    const temsilci = {};
    for (const t of teklifler) {
      const { sat, h } = teklifHesabi(t, satirStmt, kaynakStmt);
      const adetler = efektifAdetler(t, sat);
      h.satirlar.forEach((r, i) => {
        const a = adetler[i];
        if (!(a > 0)) return;
        const k = r.iskontoUygulandi ? kova.iskontolu : kova.iskontosuz;
        const p = sayi(t.usd_paritesi) || 1;
        const ciro = r.birimFiyatUSD * a;
        const kesinti = r.adet > 0 ? (r.kesintilerUSD / r.adet) * a : 0;
        k.adet++; k.ciro += ciro * p; k.kar += (ciro - kesinti - r.birimMaliyetUSD * a) * p;
      });
      const f = teklifFinansi(t, satirStmt, kaynakStmt);
      const ad = t.hazirlayan || '(belirtilmemiş)';
      if (!temsilci[ad]) temsilci[ad] = { ad, teklif: 0, ciro: 0, urunCiro: 0, urunKar: 0, kar: 0, navlunEksik: 0 };
      const x = temsilci[ad];
      const p = f.parite;
      x.teklif++; x.ciro += f.ciro * p; x.urunCiro += f.urunCiro * p; x.urunKar += f.urunKar * p; x.kar += f.netKar * p;
      if (f.navlunEksik) x.navlunEksik++;
    }
    return {
      katman,
      portfoy: [
        { ad: 'İskontolu alım', ...kova.iskontolu, marj: kova.iskontolu.ciro > 0 ? (kova.iskontolu.kar / kova.iskontolu.ciro) * 100 : 0 },
        { ad: 'İskontosuz alım', ...kova.iskontosuz, marj: kova.iskontosuz.ciro > 0 ? (kova.iskontosuz.kar / kova.iskontosuz.ciro) * 100 : 0 },
      ],
      temsilciler: Object.values(temsilci).sort((a, b) => b.ciro - a.ciro),
    };
  },
};

export { ApiHata };
