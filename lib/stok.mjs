/* Vortex — Stok özeti (14.12.2026, ürün kararı)

   Stok ayrı bir tablo değildir; tedarik ve sevkiyattan hesaplanır, kimse
   elle girmez. Her tedarik bir sipariş satırına bağlı geldiği için elde
   duran mal ya bir müşterinin açık siparişine aittir (müşteriye ayrılmış)
   ya da siparişin ihtiyacını aşan kısımdır (satılabilir).

   Sipariş satırı başına:
     eldeki      tedarik edilen − sevk edilen (iptal edilmemiş gönderiler)
     borc        müşteriye hâlâ gönderilecek adet = sipariş − kapatılan − sevk
                 (sipariş Kapandı ise 0: kapanmış siparişe mal ayrılmaz)
     ayrilan     min(eldeki, borc)   başkasına satılamaz
     satilabilir eldeki − ayrilan
     bekleyen    borc − ayrilan      tedarik edilmeyi bekleyen

   Örnek (Karziba): 7 sipariş, 7 tedarik, 4 sevk → eldeki 3, ayrılan 3,
   satılabilir 0. Proforma açık kalır; kalan 3 sonraki sevkiyatta seçilir. */

const k3 = (x) => Math.round((Number(x) || 0) * 1000) / 1000;

/** Bir sipariş satırının durumu: arayüz ve testler aynı adları kullanır. */
export const SATIR_DURUMLARI = {
  siparis:    { ad: 'Sipariş edildi',          renk: 'notr' },
  kismen:     { ad: 'Kısmen tedarik edildi',   renk: 'amber' },
  ayrildi:    { ad: 'Tedarik edildi · ayrıldı', renk: 'mor' },
  sevk:       { ad: 'Sevk edildi',             renk: 'yesil' },
  iptal:      { ad: 'İptal / kapatıldı',       renk: 'kirmizi' },
};

/**
 * Tek sipariş satırının stok hesabı.
 * @param {{siparis:number, kapatilan?:number, tedarik?:number, sevk?:number, kapali?:boolean}} r
 */
export function satirStok(r) {
  const siparis = k3(r.siparis), kapatilan = k3(r.kapatilan), tedarik = k3(r.tedarik), sevk = k3(r.sevk);
  const eldeki = Math.max(k3(tedarik - sevk), 0);
  const borc = r.kapali ? 0 : Math.max(k3(siparis - kapatilan - sevk), 0);
  const ayrilan = Math.min(eldeki, borc);
  const satilabilir = k3(eldeki - ayrilan);
  const bekleyen = k3(borc - ayrilan);
  let durum;
  if (borc <= 0) durum = sevk > 0 ? 'sevk' : 'iptal';
  else if (ayrilan >= borc) durum = 'ayrildi';
  else if (ayrilan > 0) durum = 'kismen';
  else durum = 'siparis';
  return { eldeki, borc, ayrilan, satilabilir, bekleyen, durum };
}

/**
 * Sipariş satırlarını ürün bazında toplar.
 * Ürün anahtarı barkod, yoksa ürün adıdır (büyük/küçük harf ve boşluk sade).
 * Dönen her ürün: eldeki, ayrilan, satilabilir, bekleyen ve ayrımın hangi
 * müşteri / proforma için olduğu (ayrimlar).
 */
export function stokOzeti(satirlar) {
  const urunler = new Map();
  for (const r of satirlar || []) {
    const s = satirStok(r);
    const anahtar = String(r.barkod || '').trim()
      || 'AD:' + String(r.urun_adi || '').trim().replace(/\s+/g, ' ').toLocaleUpperCase('tr');
    if (!urunler.has(anahtar)) {
      urunler.set(anahtar, { anahtar, barkod: r.barkod || null, urun_adi: r.urun_adi || '', firma: r.firma || null,
        eldeki: 0, ayrilan: 0, satilabilir: 0, bekleyen: 0, ayrimlar: [] });
    }
    const u = urunler.get(anahtar);
    u.eldeki = k3(u.eldeki + s.eldeki);
    u.ayrilan = k3(u.ayrilan + s.ayrilan);
    u.satilabilir = k3(u.satilabilir + s.satilabilir);
    u.bekleyen = k3(u.bekleyen + s.bekleyen);
    // Ürünün açık işi olan her sipariş satırı listelenir; biten satır kalabalık yapmaz
    if (s.eldeki > 0 || s.borc > 0) {
      u.ayrimlar.push({
        teklif_id: r.teklif_id ?? null, teklif_no: r.teklif_no || '', teklif_satiri_id: r.teklif_satiri_id ?? null,
        musteri_id: r.musteri_id ?? null, musteri_unvan: r.musteri_unvan || '',
        siparis: k3(r.siparis), sevk_edilen: k3(r.sevk), kapatilan: k3(r.kapatilan), tedarik: k3(r.tedarik),
        ...s,
      });
    }
  }
  return [...urunler.values()]
    .filter((u) => u.eldeki > 0 || u.bekleyen > 0)
    .sort((a, b) => b.ayrilan - a.ayrilan || b.eldeki - a.eldeki
      || String(a.urun_adi).localeCompare(String(b.urun_adi), 'tr'));
}
