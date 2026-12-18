/* Vortex — Stok (14.12.2026)
   Ürün bazında eldeki, müşteriye ayrılmış ve satılabilir adet. Veri
   tedarik ve sevkiyattan hesaplanır (GET /api/stok); kimse elle girmez.
   Müşteriye ayrılmış mal o müşterinin açık siparişine aittir, başkasına
   satılamaz; kısmi sevkiyatta kalanlar burada görünür. */
import { api, sayi, kacis } from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';

const SATIR_DURUMU = {
  siparis: { ad: 'Sipariş edildi', sinif: 'et-notr' },
  kismen:  { ad: 'Kısmen tedarik edildi', sinif: 'et-amber' },
  ayrildi: { ad: 'Tedarik edildi · ayrıldı', sinif: 'et-mor' },
  sevk:    { ad: 'Sevk edildi', sinif: 'et-yesil' },
  iptal:   { ad: 'İptal / kapatıldı', sinif: 'et-kirmizi' },
};

let VERI = null;
let ARAMA = '';
let SUZGEC = 'elde';   // elde | ayrilan | satilabilir | hepsi
const acik = new Set();

export async function stokGorunumu(kap) {
  VERI = await api('/api/stok');
  ciz(kap);
}

function suz(urunler) {
  const a = ARAMA.trim().toLocaleLowerCase('tr');
  return urunler.filter((u) => {
    if (SUZGEC === 'elde' && !(u.eldeki > 0)) return false;
    if (SUZGEC === 'ayrilan' && !(u.ayrilan > 0)) return false;
    if (SUZGEC === 'satilabilir' && !(u.satilabilir > 0)) return false;
    if (!a) return true;
    return [u.urun_adi, u.barkod, u.firma, ...u.ayrimlar.flatMap((x) => [x.musteri_unvan, x.teklif_no])]
      .some((v) => String(v || '').toLocaleLowerCase('tr').includes(a));
  });
}

function ciz(kap) {
  const t = VERI.toplam;
  const liste = suz(VERI.urunler);
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Stok</h1><div class="alt">Elde duran mal: müşteriye ayrılmış ve satılabilir. Tedarik ve sevkiyattan hesaplanır.</div></div>
  </div>
  <div class="icerik" style="display:flex;flex-direction:column;gap:18px">
    <div class="izgara iz-4">
      ${kutu('Elde', t.eldeki, 'tedarik edildi, henüz gönderilmedi')}
      ${kutu('Müşteriye ayrılmış', t.ayrilan, 'açık siparişe ait, satılamaz')}
      ${kutu('Satılabilir', t.satilabilir, 'siparişin ihtiyacını aşan')}
      ${kutu('Tedarik bekleyen', t.bekleyen, 'siparişte var, elde yok')}
    </div>
    <div class="kart">
      <div class="kart-bas"><h2>Ürünler</h2>
        <div class="sag" style="display:flex;gap:8px;align-items:center">
          <select id="st-suz">
            ${[['elde', 'Elde olanlar'], ['ayrilan', 'Müşteriye ayrılmış'], ['satilabilir', 'Satılabilir'], ['hepsi', 'Tümü (bekleyen dahil)']]
              .map(([v, ad]) => `<option value="${v}" ${SUZGEC === v ? 'selected' : ''}>${ad}</option>`).join('')}
          </select>
          <input id="st-ara" type="search" placeholder="Ürün, müşteri, proforma…" value="${kacis(ARAMA)}" style="width:220px">
        </div></div>
      <div class="kart-govde sıkı">
        ${liste.length ? `<div class="tablo-sar"><table class="t">
          <thead><tr><th style="width:28px"></th><th>Ürün</th>
            <th class="sag">Elde</th><th class="sag">Müşteriye ayrılmış</th>
            <th class="sag">Satılabilir</th><th class="sag">Tedarik bekleyen</th></tr></thead>
          <tbody>${liste.map(satir).join('')}</tbody></table></div>`
          : bosKutu('Stok yok', 'Tedarik edilip henüz gönderilmeyen mal olduğunda burada görünür.')}
      </div>
    </div>
  </div>`;

  kap.querySelector('#st-suz').onchange = (e) => { SUZGEC = e.target.value; ciz(kap); };
  const ara = kap.querySelector('#st-ara');
  ara.oninput = () => {
    ARAMA = ara.value;
    const konum = ara.selectionStart;
    ciz(kap);
    const yeni = kap.querySelector('#st-ara');
    yeni.focus(); yeni.setSelectionRange(konum, konum);
  };
  kap.querySelectorAll('[data-ac]').forEach((tr) => {
    tr.onclick = () => {
      const k = tr.dataset.ac;
      if (acik.has(k)) acik.delete(k); else acik.add(k);
      ciz(kap);
    };
  });
  kap.querySelectorAll('[data-teklif]').forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); e.stopPropagation(); git('teklif-detay', a.dataset.teklif); };
  });
}

function kutu(ad, deger, aciklama) {
  return `<div class="kart"><div class="kart-govde">
    <div style="font-size:12px;color:var(--metin-3)">${ad}</div>
    <div class="sayi" style="font-size:24px;font-weight:650;margin-top:4px">${sayi(deger)}</div>
    <div style="font-size:11.5px;color:var(--metin-3);margin-top:2px">${aciklama}</div>
  </div></div>`;
}

function satir(u) {
  const ac = acik.has(u.anahtar);
  const ana = `<tr data-ac="${kacis(u.anahtar)}" style="cursor:pointer">
    <td class="orta" style="color:var(--metin-3)">${ac ? '▾' : '▸'}</td>
    <td><div style="font-weight:550">${kacis(u.urun_adi)}</div>
      <div style="font-size:11.5px;color:var(--metin-3)">${kacis([u.firma, u.barkod].filter(Boolean).join(' · '))}</div></td>
    <td class="sag sayi">${sayi(u.eldeki)}</td>
    <td class="sag sayi" style="color:${u.ayrilan > 0 ? 'var(--mor)' : 'inherit'};font-weight:${u.ayrilan > 0 ? 600 : 400}">${sayi(u.ayrilan)}</td>
    <td class="sag sayi" style="color:${u.satilabilir > 0 ? 'var(--yesil)' : 'inherit'}">${sayi(u.satilabilir)}</td>
    <td class="sag sayi" style="color:${u.bekleyen > 0 ? 'var(--amber)' : 'var(--metin-3)'}">${sayi(u.bekleyen)}</td>
  </tr>`;
  if (!ac) return ana;
  const detay = u.ayrimlar.map((x) => {
    const d = SATIR_DURUMU[x.durum] || SATIR_DURUMU.siparis;
    return `<tr style="background:var(--yuzey-2)">
      <td></td>
      <td style="font-size:12.5px"><a href="#" data-teklif="${x.teklif_id}" class="mono kalin">${kacis(x.teklif_no)}</a>
        · ${kacis(x.musteri_unvan || '(müşterisiz)')}
        <span class="etiket ${d.sinif}" style="margin-left:6px">${d.ad}</span>
        <div style="font-size:11px;color:var(--metin-3);margin-top:2px">sipariş ${sayi(x.siparis)} · tedarik ${sayi(x.tedarik)}
          · sevk ${sayi(x.sevk_edilen)}${x.kapatilan > 0 ? ` · kapatılan ${sayi(x.kapatilan)}` : ''}</div></td>
      <td class="sag sayi">${sayi(x.eldeki)}</td>
      <td class="sag sayi">${sayi(x.ayrilan)}</td>
      <td class="sag sayi">${sayi(x.satilabilir)}</td>
      <td class="sag sayi">${sayi(x.bekleyen)}</td>
    </tr>`;
  }).join('');
  return ana + detay;
}
