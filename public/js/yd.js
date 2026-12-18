/* Vortex — Yurt dışı fiyat kaydı ve ürün kartı düzeltme/silme pencereleri.
   Teklif ekranı ve Ürün Geçmişi aynı pencereleri kullanır. */
import { api, kacis, bildir, pencere, onay } from './cekirdek.js';

/* Elle açılan ürünün etiketi: tür (ilaç / medikal malzeme) ve yeri (yerli / yurt dışı) */
export const yerliMi = (u) => /^(TURKEY|TURKIYE|TÜRKİYE|TR)$/i.test(String(u.mensei || '').trim());
export const kartEtiketi = (u) => {
  const med = u.kategori === 'MEDIKAL';
  return `<span class="etiket ${med ? 'et-yesil' : 'et-mavi'}" style="font-size:9.5px;padding:0 5px">${med ? 'medikal malzeme' : 'ilaç'} · ${yerliMi(u) ? 'yerli' : 'yurt dışı'}</span>`;
};
export const kategoriSecimi = (id, secili) => `<div class="alan"><label>Kategori</label><select id="${id}">
  <option value="ILAC" ${secili !== 'MEDIKAL' ? 'selected' : ''}>İlaç</option>
  <option value="MEDIKAL" ${secili === 'MEDIKAL' ? 'selected' : ''}>Medikal malzeme</option></select></div>`;

/** Fiyat kaydını düzelt; kaydedince sonra({ kayit, guncellenen, kontrol }) çağrılır. */
export async function ydFiyatDuzenle(f, sonra) {
  const yd = (await api('/api/tedarikci')).filter((x) => x.yurt_disi);
  pencere({
    baslik: 'Fiyat kaydını düzelt · ' + (f.urun_adi || ''),
    govde: `
      <div class="izgara iz-2">
        <div class="alan"><label>Tedarikçi</label><input id="ydd-ted" list="ydd-ted-liste" value="${kacis(f.tedarikci_ad)}" autocomplete="off">
          <datalist id="ydd-ted-liste">${yd.map((x) => `<option value="${kacis(x.ad)}">`).join('')}</datalist></div>
        <div class="alan"><label>Birim alış fiyatı</label><input id="ydd-fiyat" type="number" step="0.0001" min="0" value="${f.fiyat}"></div>
        <div class="alan"><label>Para birimi</label><select id="ydd-pb"><option ${f.para_birimi === 'USD' ? 'selected' : ''}>USD</option>
          <option ${f.para_birimi === 'EUR' ? 'selected' : ''}>EUR</option></select></div>
        <div class="alan"><label>Fiyat tarihi</label><input id="ydd-tarih" type="date" value="${kacis(f.tarih)}"></div>
        <div class="alan" style="grid-column:span 2"><label>Not</label><input id="ydd-not" value="${kacis(f.notlar || '')}"></div>
      </div>
      <div class="yardim" style="margin-top:8px">Taslak tekliflerde bu fiyata bağlı satırların maliyeti kendiliğinden güncellenir.
        Onaylanmış siparişte kullanılan fiyatın tutarı değiştirilemez; yeni fiyat kaydı girin.</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kaydet', sinif: 'dg-ana', tik: async () => {
        const v = (id) => document.getElementById(id).value.trim();
        const fiyat = Number(v('ydd-fiyat').replace(',', '.'));
        if (!v('ydd-ted')) { bildir('Tedarikçi girin', 'hata'); return false; }
        if (!(fiyat > 0)) { bildir('Fiyat girin', 'hata'); return false; }
        const tc = yd.find((x) => x.ad.toLocaleLowerCase('tr-TR') === v('ydd-ted').toLocaleLowerCase('tr-TR'));
        let s;
        try {
          s = await api('/api/yd-fiyat/' + f.id, { method: 'PUT', govde: {
            tedarikci_id: tc ? tc.id : null, tedarikci_ad: v('ydd-ted'), fiyat,
            para_birimi: v('ydd-pb'), tarih: v('ydd-tarih'), notlar: v('ydd-not') } });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        bildir('Fiyat kaydı düzeltildi'
          + (s.guncellenen.length ? ` · maliyeti güncellenen taslak: ${s.guncellenen.join(', ')}` : '')
          + (s.kontrol.length ? ` · kontrol edin: ${s.kontrol.join(', ')}` : ''), s.kontrol.length ? '' : 'basari');
        setTimeout(() => sonra && sonra(s), 0);
      } },
    ],
  });
}

/** Fiyat kaydını siler; başarılıysa true döner. */
export async function ydFiyatSil(f) {
  const tamam = await onay(`${f.tedarikci_ad} · ${f.fiyat} ${f.para_birimi} (${f.tarih}) fiyat kaydı silinsin mi? `
    + 'Bu fiyata bağlı taslak teklif satırları yurt dışı bağından çıkar.', { onayAdi: 'Sil' });
  if (!tamam) return false;
  try {
    const s = await api('/api/yd-fiyat/' + f.id, { method: 'DELETE' });
    bildir('Fiyat kaydı silindi' + (s.cozulen.length ? ` · bağı çözülen taslak: ${s.cozulen.join(', ')}` : ''), 'basari');
    return true;
  } catch (e) { bildir(e.message, 'hata'); return false; }
}

/** Yurt dışı ürün kartını düzelt; sonra(yeniKart) çağrılır. */
export function ydUrunDuzenle(u, sonra) {
  const id = Number(String(u.barkod).slice(3));
  pencere({
    baslik: 'Ürün kartını düzelt',
    govde: `
      <div class="alan"><label>Ürün adı</label><input id="ydk-ad" value="${kacis(u.ad)}"></div>
      <div class="izgara iz-2" style="margin-top:10px">
        <div class="alan"><label>Etken madde</label><input id="ydk-etken" value="${kacis(u.etken_madde || '')}"></div>
        <div class="alan"><label>Firma</label><input id="ydk-firma" value="${kacis(u.firma || '')}"></div>
        <div class="alan"><label>Menşei (Origin)</label><input id="ydk-mensei" value="${kacis(u.mensei || '')}"></div>
        ${kategoriSecimi('ydk-kategori', u.kategori)}
      </div>
      <div class="yardim" style="margin-top:8px">Daha önce açılmış tekliflerdeki satırlar kendi adını korur; düzeltme yeni seçimlerde geçerli olur.</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kaydet', sinif: 'dg-ana', tik: async () => {
        const v = (x) => document.getElementById(x).value.trim();
        if (!v('ydk-ad')) { bildir('Ürün adı girin', 'hata'); return false; }
        const k = await api('/api/yd-urun/' + id, { method: 'PUT', govde: {
          ad: v('ydk-ad'), etken_madde: v('ydk-etken'), firma: v('ydk-firma'), mensei: v('ydk-mensei'),
          kategori: v('ydk-kategori') } });
        bildir('Ürün kartı düzeltildi', 'basari');
        setTimeout(() => sonra && sonra(k), 0);
      } },
    ],
  });
}

/** Kartı aramadan kaldırır; fiyat geçmişi ve teklifler kalır. */
export async function ydUrunSil(u) {
  const tamam = await onay(`"${u.ad}" kartı aramadan kaldırılsın mı? Fiyat geçmişi ve teklifler korunur.`,
    { onayAdi: 'Kaldır' });
  if (!tamam) return false;
  await api('/api/yd-urun/' + Number(String(u.barkod).slice(3)), { method: 'DELETE' });
  bildir('Ürün kartı kaldırıldı', 'basari');
  return true;
}
