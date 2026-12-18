/* Vortex — Avansı dağıt
 *
 * Müşterinin dağıtılmamış ödemesini (avans) açık proformalara dağıtır. Pencere
 * paranın nereden geldiğini gösterir: hiç bağlanmamış ödeme, kaybedilen
 * teklife bağlı kalmış pay (dağıtılınca oradan çözülür) ya da onay bekleyen
 * teklife ayrılmış ön ödeme (dağıtılmaz, teklif onaylanınca siparişe geçer).
 * Öneri: önce verilen öncelikli siparişler (ör. açık gönderinin siparişleri),
 * sonra gecikmesi en çok, sonra en eski sipariş. Tutarlar değiştirilebilir.
 * Kayıt mevcut "Cariden kapat" ucuyla, proforma proforma yapılır.
 */
import { api, para, tarih, kacis, bildir, pencere } from './cekirdek.js';

export async function avansDagitPenceresi({ katman = 'SIRKET', musteriId, oncelik = [], sonra = null }) {
  let v;
  try { v = await api(`/api/tahsilat/avans-dagit?katman=${katman}&musteri=${Number(musteriId)}`); }
  catch (e) { bildir(e.message, 'hata'); return; }
  if (!v.para_birimleri.length) { bildir('Bu müşterinin dağıtılabilecek avansı yok', 'hata'); return; }
  if (!v.para_birimleri.some((g) => g.toplam > 0.005)) {
    const g = v.para_birimleri[0];
    bildir(`Dağıtılacak serbest ödeme yok; avans ${g.fatura_oncesi.map((x) => x.teklif_no).join(', ')} siparişine fatura öncesi ödeme olarak bağlı, CI kesilince mahsup edilir.`, 'basari');
    return;
  }

  const once = new Set(oncelik.map(Number));
  const oncelikli = (k) => once.has(k.id) || once.has(k.kaynak_teklif_id);
  const sira = [...v.acik].sort((a, b) => (oncelikli(b) - oncelikli(a))
    || (b.gecikme_gun - a.gecikme_gun) || String(a.siparis_tarihi || '').localeCompare(String(b.siparis_tarihi || '')));

  // Para birimi başına öneri: avans bitene kadar sırayla bakiyeyi kapat
  const oneri = new Map();
  for (const g of v.para_birimleri) {
    let kalan = g.toplam;
    for (const k of sira.filter((x) => x.para_birimi === g.pb)) {
      const t = Math.round(Math.min(kalan, k.bakiye) * 100) / 100;
      if (t > 0.005) { oneri.set(k.id, t); kalan = Math.round((kalan - t) * 100) / 100; }
    }
  }

  const kaynakHtml = (g) => `
    <div class="kart" style="margin-bottom:10px"><div class="kart-govde" style="padding:12px 14px">
      <div style="display:flex;justify-content:space-between"><b>Kullanılabilir avans</b><b style="color:var(--mavi)">${para(g.toplam, g.pb)}</b></div>
      ${g.avanslar.map((a) => `
        <div class="yardim" style="margin-top:6px">${tarih(a.tarih)} ödemesi ${para(a.tutar, g.pb)}${a.referans ? ' · ' + kacis(a.referans) : ''}:
          ${a.serbest > 0.005 ? `${para(a.serbest, g.pb)} hiçbir proformaya bağlanmamış` : ''}
          ${a.kayip.map((k) => `${a.serbest > 0.005 ? ' · ' : ''}<b>${para(k.tutar, g.pb)} kaybedilen ${kacis(k.teklif_no)}</b> teklifine bağlı kalmış; dağıtılınca oradan çözülür`).join('')}</div>`).join('')}
      ${g.fatura_oncesi.length ? `<div class="yardim" style="margin-top:6px">Ayrıca ${g.fatura_oncesi.map((x) =>
        `${para(x.tutar, g.pb)} ${kacis(x.teklif_no)}`).join(', ')} fatura öncesi ödeme olarak siparişe bağlı; CI kesilince o faturaya
        mahsup edilir, burada dağıtılmaz. Cari kartındaki kullanılabilir avans: ${para((v.cari_avans || {})[g.pb] || 0, g.pb)}.</div>` : ''}
      ${g.onay_bekleyen.length ? `<div class="yardim" style="margin-top:6px">Ayrıca ${g.onay_bekleyen.map((x) =>
        `${para(x.tutar, g.pb)} ${kacis(x.teklif_no)} (${kacis(x.durum)})`).join(', ')} onay bekleyen teklife ön ödeme olarak ayrılmış;
        burada dağıtılmaz, teklif onaylanınca o siparişe geçer.</div>` : ''}
    </div></div>`;

  const satirlar = sira.filter((k) => v.para_birimleri.some((g) => g.pb === k.para_birimi && g.toplam > 0.005));
  pencere({
    baslik: 'Avansı dağıt',
    genis: true,
    govde: `
      ${v.para_birimleri.map(kaynakHtml).join('')}
      ${satirlar.length ? `
      <div class="tablo-sar"><table class="t">
        <thead><tr><th>Proforma</th><th>Durum</th><th class="sag">Tutar</th><th class="sag">Ödenen</th><th class="sag">Kalan borç</th><th class="sag">Dağıtılacak</th></tr></thead>
        <tbody>${satirlar.map((k) => `<tr>
          <td class="mono">${kacis(k.teklif_no)}${oncelikli(k) ? ' <span class="etiket et-mavi" style="font-size:9.5px;padding:1px 6px">bu gönderi</span>' : ''}</td>
          <td style="font-size:12px">${kacis(k.durum)}${k.gecikme_gun > 0 ? ` <span style="color:var(--kirmizi)">· ${k.gecikme_gun} gün gecikmiş</span>` : ''}</td>
          <td class="sag sayi">${para(k.tutar, k.para_birimi)}</td>
          <td class="sag sayi">${para(k.odenen, k.para_birimi)}</td>
          <td class="sag sayi">${para(k.bakiye, k.para_birimi)}</td>
          <td class="sag"><input data-ad="${k.id}" data-pb="${k.para_birimi}" data-ust="${k.bakiye}" inputmode="decimal"
            style="width:110px;text-align:right" value="${oneri.get(k.id) || ''}"></td></tr>`).join('')}</tbody>
      </table></div>
      <div id="ad-ozet" style="margin-top:10px"></div>`
      : '<div class="yardim">Açık proforma yok; avans müşteride kalır.</div>'}`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      ...(satirlar.length ? [{ ad: 'Dağıt', sinif: 'dg-ana', tik: async () => {
        const pen = document.querySelector('.pencere');
        const is = [...pen.querySelectorAll('[data-ad]')]
          .map((i) => ({ id: Number(i.dataset.ad), no: i.closest('tr').querySelector('.mono').textContent.trim(),
            tutar: Math.round((Number(String(i.value).replace(',', '.')) || 0) * 100) / 100 }))
          .filter((x) => x.tutar > 0.005);
        if (!is.length) { bildir('Dağıtılacak tutar girin', 'hata'); return false; }
        if (!ozetYaz(pen)) { bildir('Tutar avansı ya da proforma borcunu aşıyor', 'hata'); return false; }
        const sonuc = [];
        for (const x of is) {
          try {
            const r = await api(`/api/teklif/${x.id}/cariden-kapat`, { govde: { tutar: x.tutar } });
            sonuc.push(`${x.no} ${r.aktarilan.toFixed(2)}`);
          } catch (e) { bildir(`${x.no}: ${e.message}`, 'hata'); }
        }
        if (sonuc.length) bildir('Avans dağıtıldı: ' + sonuc.join(', '), 'basari');
        if (sonra) await sonra();
      } }] : []),
    ],
    acilis: (pen) => {
      pen.querySelectorAll('[data-ad]').forEach((i) => { i.oninput = () => ozetYaz(pen); });
      ozetYaz(pen);
    },
  });

  /** Para birimi başına dağıtılacak toplam ve kalan avans; aşım varsa false. */
  function ozetYaz(pen) {
    const yer = pen.querySelector('#ad-ozet');
    if (!yer) return true;
    let gecerli = true;
    const parca = v.para_birimleri.filter((g) => g.toplam > 0.005).map((g) => {
      let top = 0;
      pen.querySelectorAll(`[data-pb="${g.pb}"]`).forEach((i) => {
        const t = Number(String(i.value).replace(',', '.')) || 0;
        if (t > Number(i.dataset.ust) + 0.005) gecerli = false;
        top += t;
      });
      const kalan = Math.round((g.toplam - top) * 100) / 100;
      if (kalan < -0.005) gecerli = false;
      return `Dağıtılacak <b>${para(top, g.pb)}</b> · avanstan kalan <b style="color:${kalan < -0.005 ? 'var(--kirmizi)' : 'var(--mavi)'}">${para(kalan, g.pb)}</b>`;
    });
    yer.innerHTML = parca.join('<br>') + (gecerli ? '' : '<div style="color:var(--kirmizi);margin-top:4px">Tutar avansı ya da proforma borcunu aşıyor.</div>');
    return gecerli;
  }
}

/**
 * Açık bir faturayı (ya da CI'sız proforma satırını) müşterinin dağıtılmamış
 * avansından kapatır. Önce ne olacağı gösterilir (önizleme), onayla yazılır.
 * belge: cari defter belgesi; anahtar 'F<fatura id>' ya da 'P<teklif id>'.
 */
export async function belgeAvanstanKapat({ katman = 'SIRKET', musteriId, anahtar, sonra = null }) {
  const govde = { katman, musteri_id: Number(musteriId), anahtar };
  let o;
  try { o = await api('/api/tahsilat/belge-avanstan-kapat', { govde: { ...govde, onizleme: true } }); }
  catch (e) { bildir(e.message, 'hata'); return; }
  const tam = o.kapanan >= o.kalan - 0.005;
  pencere({
    baslik: `${o.belge} · avanstan kapat`,
    govde: `
      <div class="ozet-satir"><span class="e">Açık bakiye</span><span class="d">${para(o.kalan, o.para_birimi)}</span></div>
      <div class="ozet-satir"><span class="e">Kullanılabilir avans</span><span class="d">${para(o.avans, o.para_birimi)}</span></div>
      <div class="ozet-satir vurgulu"><span class="e">Avanstan kapatılacak</span><span class="d">${para(o.kapanan, o.para_birimi)}</span></div>
      <div class="yardim" style="margin-top:10px">${o.plan.map((x) => `${kacis(x.teklif_no)} siparişine ${para(x.tutar, o.para_birimi)}`).join(', ')}
        dağıtılır; cari ekstrede bu faturaya mahsup edilir. Yeni para girişi oluşmaz.
        ${tam ? '' : ' Avans yetmediği için fatura kısmen kapanır.'}</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: tam ? 'Faturayı kapat' : 'Kısmen kapat', sinif: 'dg-ana', tik: async () => {
        try {
          const r = await api('/api/tahsilat/belge-avanstan-kapat', { govde });
          bildir(`${r.belge}: ${para(r.kapanan, r.para_birimi)} avanstan kapatıldı${r.belge_kalan > 0.005 ? ` · kalan ${para(r.belge_kalan, r.para_birimi)}` : ''}`, 'basari');
          if (sonra) await sonra();
        } catch (e) { bildir(e.message, 'hata'); return false; }
      } },
    ],
  });
}
