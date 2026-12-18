/* Vortex — Raporlar */
import { api, usd, kisaUsd, yuzde, sayi, kacis, durum } from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { marjdanMarkup, markuptanMarj } from '/calc.mjs';

export async function raporGorunumu(kap) {
  const r = await api('/api/rapor/marj');
  const donusum = [10, 15, 20, 25, 30, 40, 50];

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Raporlar</h1><div class="alt">Portföy marjı, temsilci performansı ve marj/markup dönüşümü</div></div>
  </div>
  <div class="icerik" style="display:flex;flex-direction:column;gap:18px">

    <div class="kart">
      <div class="kart-bas"><h2>İskontolu ↔ iskontosuz portföy</h2>
        <div class="sag"><span class="etiket et-notr">Karar 1 — raporlama boyutu</span></div></div>
      <div class="kart-govde sıkı">
        ${r.portfoy.some((x) => x.adet) ? `<div class="tablo-sar"><table class="t">
          <thead><tr><th>Portföy</th><th class="sag">Satır</th><th class="sag">Ciro</th>
            <th class="sag">Kâr</th><th class="sag">Markup</th><th class="sag sut-marj">Marj</th></tr></thead>
          <tbody>${r.portfoy.map((x) => `<tr>
            <td style="font-weight:550">${kacis(x.ad)}</td>
            <td class="sag sayi">${sayi(x.adet)}</td>
            <td class="sag sayi">${usd(x.ciro)}</td>
            <td class="sag sayi">${usd(x.kar)}</td>
            <td class="sag sayi ${x.marj >= 18 ? 'marj-iyi' : x.marj >= 12 ? 'marj-orta' : 'marj-kotu'}">${yuzde(marjdanMarkup(x.marj))}</td>
            <td class="sag sayi sut-marj ${x.marj >= 18 ? 'marj-iyi' : x.marj >= 12 ? 'marj-orta' : 'marj-kotu'}">${yuzde(x.marj)}</td>
          </tr>`).join('')}</tbody></table></div>`
          : bosKutu('Veri yok', 'Teklif kalemleri girildikçe portföy karşılaştırması burada oluşur.')}
      </div>
    </div>

    <div class="kart">
      <div class="kart-bas"><h2>Temsilci performansı</h2></div>
      <div class="kart-govde sıkı">
        ${r.temsilciler.length ? `<div class="tablo-sar"><table class="t">
          <thead><tr><th>Hazırlayan</th><th class="sag">Teklif</th><th class="sag">Ciro</th>
            <th class="sag">Ürün kârı</th><th class="sag">Net kâr</th><th class="sag">Markup</th><th class="sag sut-marj">Ürün marjı</th></tr></thead>
          <tbody>${r.temsilciler.map((t) => {
            // Ürün marjı: ürün kârı / ürün satışı (göstergeyle aynı tanım)
            const m = t.urunCiro > 0 ? (t.urunKar / t.urunCiro) * 100 : 0;
            return `<tr><td style="font-weight:550">${kacis(t.ad)}</td>
              <td class="sag sayi">${t.teklif}</td>
              <td class="sag sayi">${usd(t.ciro)}</td>
              <td class="sag sayi">${usd(t.urunKar)}</td>
              <td class="sag sayi">${usd(t.kar)}${t.navlunEksik ? ` <span class="etiket et-amber" title="${t.navlunEksik} teklifte gerçek navlun gideri girilmedi; navlun kâra eklenmedi">tahmini</span>` : ''}</td>
              <td class="sag sayi ${m >= 18 ? 'marj-iyi' : m >= 12 ? 'marj-orta' : 'marj-kotu'}">${yuzde(marjdanMarkup(m))}</td>
              <td class="sag sayi sut-marj ${m >= 18 ? 'marj-iyi' : m >= 12 ? 'marj-orta' : 'marj-kotu'}">${yuzde(m)}</td></tr>`;
          }).join('')}</tbody></table></div>` : bosKutu('Veri yok')}
      </div>
    </div>

    <div class="izgara iz-2">
      <div class="kart">
        <div class="kart-bas"><h2>Marj ↔ Markup dönüşümü</h2></div>
        <div class="kart-govde sıkı">
          <table class="t">
            <thead><tr><th>Markup (eski araç)</th><th class="sag">Gerçek marj</th>
              <th>Marj girişi</th><th class="sag">Markup karşılığı</th></tr></thead>
            <tbody>${donusum.map((x) => `<tr>
              <td class="sayi">%${x}</td>
              <td class="sag sayi ${markuptanMarj(x) >= 18 ? 'marj-iyi' : markuptanMarj(x) >= 12 ? 'marj-orta' : 'marj-kotu'}">${yuzde(markuptanMarj(x))}</td>
              <td class="sayi" style="color:var(--metin-2)">%${x}</td>
              <td class="sag sayi" style="color:var(--metin-2)">${yuzde(marjdanMarkup(x))}</td>
            </tr>`).join('')}</tbody>
          </table>
        </div>
      </div>

      <div class="kart">
        <div class="kart-bas"><h2>Neden bu ayrım önemli</h2></div>
        <div class="kart-govde" style="font-size:13.5px;line-height:1.65;color:var(--metin-2)">
          <p>Eski proforma aracında “margin” yazan alan aslında <b>markup</b> idi: kâr, satış fiyatına değil
          maliyete bölünüyordu. %20 yazdığınızda gerçek brüt marjınız %16,7 oluyordu.</p>
          <p style="margin-top:12px">Vortex'te giriş birimi <b>marj</b>'dır: fiyat = maliyet ÷ (1 − marj).
          Markup karşılığı her satırda ayrıca gösterilir, böylece eski rakamlarla karşılaştırabilirsiniz.</p>
          <p style="margin-top:12px">Navlun artık kâr hesabına dahildir. Müşteriye yansıtılan navlun gelir,
          gerçek navlun giderdir; aradaki fark net kârı doğrudan etkiler.</p>
        </div>
      </div>
    </div>
  </div>`;
}
