/* Vortex — Katalog Excel okuyucu.
 *
 * Ürün listesi Excel'i TARAYICIDA okunur ve sunucuya satır satır gönderilir.
 * Sebebi: portalın sıfır dış bağımlılık kuralı. SheetJS çıktı üretimi için
 * zaten yüklü, sunucuya xlsx kitaplığı eklemeye gerek kalmıyor.
 *
 * Sütun haritası docs/katalog_aktar.py ile AYNIDIR; biri değişirse diğeri de
 * değişmeli. İndeksler 0 tabanlıdır ve kaynağın 2. satırındaki başlıklara
 * göredir; veri 3. satırda başlar.
 *
 * Değişmez kural (spec KARAR 5): HAM alanlar saklanır. KDV ve aracı oranı
 * burada UYGULANMAZ; çalışma anında parametre tablosundan uygulanır.
 */

const SAYFA = 'AKTİF ÜRÜN. LİST. ';

const C = { barkod: 0, firma: 1, ad: 2, etken: 3, etken_miktar: 4, etken_birim: 5,
  ambalaj: 8, atc: 9, atc_ad: 10, form: 12, imal_ithal: 13,
  recete: 23, piyasa: 28, kaynak_ulke: 29, kaynak_fiyat_eur: 32,
  fsf: 37, depocu: 41, eczaci: 42, perakende: 43,
  gecerlilik: 46, guncel_barkod: 47, indirimli: 48, kamu_iskonto: 49 };

/** Metin: satır sonu ve fazla boşluk temizlenir, boş hücre null olur. */
function s(v) {
  if (v === null || v === undefined) return null;
  const t = String(v).replace(/\s+/g, ' ').trim();
  return t || null;
}

/** Sayı: yalnız pozitif değer anlamlıdır. 0, boş ve metin null sayılır. */
function f(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Tarih: yalnız gerçek tarih hücresi kabul edilir, metinden tarih uydurulmaz. */
function g(v) {
  if (!(v instanceof Date) || Number.isNaN(+v)) return null;
  const p = (n) => String(n).padStart(2, '0');
  return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
}

/**
 * Excel dosyasını sunucunun beklediği { meta, satirlar } yapısına çevirir.
 * Sorunda hata fırlatır: yarım katalog göndermektense hiç göndermemek iyidir.
 */
export async function katalogOku(dosya) {
  if (typeof XLSX === 'undefined') throw new Error('Excel okuyucu yüklenmedi, sayfayı yenileyin');

  const kitap = XLSX.read(new Uint8Array(await dosya.arrayBuffer()), { type: 'array', cellDates: true });
  const sayfa = kitap.Sheets[SAYFA] || kitap.Sheets[kitap.SheetNames[0]];
  if (!sayfa) throw new Error('Excel dosyasında okunacak sayfa yok');

  const satir = XLSX.utils.sheet_to_json(sayfa, { header: 1, raw: true, blankrows: true, defval: null });
  if (satir.length < 3) throw new Error('Dosyada veri satırı yok; ilk iki satır başlıktır');

  /* İlaç kuru 2. satırın başlığında yazılıdır: "... GÜNCEL KURA (41,8647 TL) ..." */
  let ilacKuru = null;
  for (const h of (satir[1] || [])) {
    const m = /GÜNCEL KURA \(([\d.,]+) TL\)/.exec(String(h ?? ''));
    if (m) ilacKuru = Number(m[1].replace(/\./g, '').replace(',', '.'));
  }

  const satirlar = [];
  for (let i = 2; i < satir.length; i++) {
    const r = satir[i] || [];
    const barkod = s(r[C.barkod]);
    const ad = s(r[C.ad]);
    // Barkodsuz ya da adsız satır üründen çok ara başlıktır; sunucu da almaz
    if (!barkod || !ad) continue;
    // Python tarafıyla aynı kalsın diye yerel değil düz büyük harf
    const gb = (s(r[C.guncel_barkod]) || '').toUpperCase();
    satirlar.push({
      barkod,
      ad,
      firma: s(r[C.firma]),
      etken_madde: s(r[C.etken]),
      etken_miktar: s(r[C.etken_miktar]),
      etken_birim: s(r[C.etken_birim]),
      ambalaj_miktari: s(r[C.ambalaj]),
      atc_kodu: s(r[C.atc]),
      atc_adi: s(r[C.atc_ad]),
      farmasotik_form: s(r[C.form]),
      imal_ithal: s(r[C.imal_ithal]),
      recete_turu: s(r[C.recete]),
      piyasa_durumu: s(r[C.piyasa]),
      mensei: s(r[C.kaynak_ulke]),
      kaynak_fiyat_eur: f(r[C.kaynak_fiyat_eur]),
      fsf_tl: f(r[C.fsf]),
      depocu_fiyati_tl: f(r[C.depocu]),
      indirimli_depocu_fiyati_tl: f(r[C.indirimli]),
      eczaci_fiyati_tl: f(r[C.eczaci]),
      perakende_fiyati_tl: f(r[C.perakende]),
      kamu_iskonto_orani: f(r[C.kamu_iskonto]),
      gecerlilik_tarihi: g(r[C.gecerlilik]),
      eski_barkod: gb.startsWith('LİSTEDE ESKİ') || gb.startsWith('LISTEDE ESKI') ? 1 : 0,
    });
  }
  if (!satirlar.length) {
    throw new Error('Dosyada barkodlu ürün satırı bulunamadı. Doğru listeyi seçtiğinizden emin olun.');
  }

  const fiyatli = satirlar.filter((x) => x.depocu_fiyati_tl || x.indirimli_depocu_fiyati_tl).length;
  return {
    meta: {
      liste_versiyonu: s((satir[0] || [])[0]) || 'bilinmiyor',
      ilac_kuru: ilacKuru,
      kaynak_dosya: dosya.name,
    },
    satirlar,
    ozet: { kayit: satirlar.length, fiyatli, fiyatsiz: satirlar.length - fiyatli,
      eski_barkod: satirlar.filter((x) => x.eski_barkod).length },
  };
}
