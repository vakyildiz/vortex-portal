/**
 * Vortex — Müşteri listesindeki bakiye bayrağı ve ciro yıldızı (13.12.2026)
 *
 * Saf hesap: veritabanına dokunmaz. Rakamlar api.mjs'te hazırlanır:
 *   net   cari defterin şirket hesabındaki net bakiyesi (USD karşılığı),
 *         borç − tahsilat. Artı: müşteri bize borçlu. Eksi: müşteri lehine
 *         (fazla ödeme / avans). Tahsilat ekranındaki "Net" sütunuyla aynı rakam.
 *   ciro  şirket hesabındaki siparişlerin faturalanacak tutarı (USD
 *         karşılığı), göstergedeki ciroyla aynı tanım, tüm zamanlar.
 */

/** Bu kadar küçük fark sıfır sayılır (kuruş artığı bayrak çıkarmasın). */
export const BAYRAK_ESIGI = 0.5;

/* "Eksi bakiye" denen, müşterinin bize borçlu olmasıdır diye
   okundu: borçlu müşteri kırmızı, lehine bakiyesi olan yeşil. Yön ters
   istenirse yalnız bu eşleme değişir. */
const BORCLU = 'kirmizi';
const LEHINE = 'yesil';

/** Net bakiyeye göre bayrak: 'kirmizi', 'yesil' ya da null (sıfır bakiye). */
export function bakiyeBayragi(net) {
  const n = Number(net) || 0;
  if (n > BAYRAK_ESIGI) return BORCLU;
  if (n < -BAYRAK_ESIGI) return LEHINE;
  return null;
}

/**
 * Ciroya göre 5–1 yıldız. Cirosu olan müşteriler büyükten küçüğe sıralanır
 * ve beş eşit dilime bölünür: ilk %20 → 5 yıldız … son %20 → 1 yıldız.
 * Aynı ciroya sahip müşteriler aynı yıldızı alır (ilk sıradakinin dilimi).
 * Cirosu olmayan (sıfır) müşteriye yıldız verilmez: null.
 * @param {{id:number, ciro:number}[]} liste
 * @returns {Map<number, number|null>} id → yıldız
 */
export function ciroYildizlari(liste) {
  const sonuc = new Map(liste.map((m) => [m.id, null]));
  const cirolu = liste.filter((m) => (Number(m.ciro) || 0) > BAYRAK_ESIGI)
    .sort((a, b) => b.ciro - a.ciro || a.id - b.id);
  const n = cirolu.length;
  let oncekiCiro = null, oncekiYildiz = null;
  cirolu.forEach((m, sira) => {
    const yildiz = m.ciro === oncekiCiro ? oncekiYildiz : 5 - Math.floor((sira * 5) / n);
    sonuc.set(m.id, yildiz);
    oncekiCiro = m.ciro; oncekiYildiz = yildiz;
  });
  return sonuc;
}
