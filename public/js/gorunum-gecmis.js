/* Vortex — Ürün geçmişi: bir ürünün yurt dışı alış fiyatları, yurt içi
   maliyet değişiklikleri ve bu üründe verilen şirket teklifleri tek ekranda.
   Yalnız şirket rolüne açıktır; alış tarafı aracıya ve ofise gösterilmez. */
import { api, sayi, tarih, kacis, gecikmeli, durumEtiketi } from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';
import { ydFiyatDuzenle, ydFiyatSil, ydUrunDuzenle, ydUrunSil, kartEtiketi } from './yd.js';

const ESKI_GUN = 30;
const gunOnce = (t) => Math.floor((Date.now() - new Date(String(t).slice(0, 10) + 'T00:00:00')) / 864e5);

export async function gecmisGorunumu(kap) {
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Ürün Geçmişi</h1>
      <div class="alt">Alış fiyatları, maliyet değişiklikleri ve verilen teklifler</div></div>
    <div class="sag">
      <div class="arama-sar" style="min-width:360px"><input id="g-ara" placeholder="Ürün adı, marka, etken madde veya barkod…" autocomplete="off"></div>
    </div>
  </div>
  <div class="icerik">
    <div id="g-sonuc"></div>
    <div id="g-detay">${bosKutu('Ürün arayın', 'Türkiye kataloğundaki ve elle açılmış yurt dışı ürünler aranır.')}</div>
  </div>`;

  const sonuc = kap.querySelector('#g-sonuc');
  const detay = kap.querySelector('#g-detay');

  kap.querySelector('#g-ara').oninput = gecikmeli(async (e) => {
    const q = e.target.value.trim();
    if (q.length < 2) { sonuc.innerHTML = ''; return; }
    const veri = await api('/api/urun?limit=30&q=' + encodeURIComponent(q));
    sonuc.innerHTML = veri.length ? `<div class="sonuc-liste" style="margin-bottom:16px">${veri.map((u, i) => `
      <div class="sonuc-oge" data-i="${i}"><div class="bilgi">
        <div class="ad">${kacis(u.ad)}</div>
        <div class="meta">${kacis([u.firma, u.mensei, u.etken_madde].filter(Boolean).join(' · '))}
          ${u.yd ? ' ' + kartEtiketi(u) : ''}</div>
      </div></div>`).join('')}</div>` : '';
    sonuc.querySelectorAll('[data-i]').forEach((el) => {
      el.onclick = () => { sonuc.innerHTML = ''; urunAc(detay, veri[Number(el.dataset.i)]); };
    });
  }, 200);
}

async function urunAc(detay, u) {
  const v = await api(`/api/urun-gecmis?anahtar=${encodeURIComponent(u.barkod || '')}&ad=${encodeURIComponent(u.ad)}`);
  const tedarikciler = [...new Set(v.alis.map((f) => f.tedarikci_ad))];

  // Tedarikçi başına son fiyat ve bir önceki fiyata göre değişim
  const ozet = tedarikciler.map((ad) => {
    const l = v.alis.filter((f) => f.tedarikci_ad === ad);
    const son = l[0], once = l.find((f) => f.para_birimi === son.para_birimi && f.id !== son.id);
    return { ad, son, adet: l.length, degisim: once ? (son.fiyat - once.fiyat) / once.fiyat * 100 : null };
  });

  detay.innerHTML = `
    <div class="kart" style="margin-bottom:16px"><div class="kart-bas"><h2>${kacis(u.ad)}</h2>
      <div class="sag" style="font-size:12px;color:var(--metin-3)">${kacis([u.firma, u.etken_madde, u.barkod].filter(Boolean).join(' · '))}
        ${v.kart ? `<button class="dg dg-sade dg-k" id="g-kart-duzelt">Kartı düzelt</button>
          <button class="dg dg-hayalet dg-k" id="g-kart-sil" style="color:var(--kirmizi)">Kartı kaldır</button>` : ''}</div></div>
      ${ozet.length ? `<div class="kart-govde"><div class="izgara iz-3">${ozet.map((o) => `
        <div class="alan" style="border:1px solid var(--cizgi);border-radius:8px;padding:10px 12px">
          <div style="font-weight:600">${kacis(o.ad)}</div>
          <div style="font-size:18px;font-weight:650;margin:4px 0">${sayi(o.son.fiyat, 2)} ${o.son.para_birimi}</div>
          <div style="font-size:11.5px;color:var(--metin-3)">son fiyat ${tarih(o.son.tarih)} · ${o.adet} kayıt
            ${o.degisim != null ? ` · <span style="color:${o.degisim > 0 ? 'var(--kirmizi)' : 'var(--yesil)'}">${o.degisim > 0 ? '+' : ''}${sayi(o.degisim, 1)}%</span>` : ''}
            ${gunOnce(o.son.tarih) > ESKI_GUN ? ' · <span class="etiket et-amber">eski, teyit al</span>' : ''}</div>
        </div>`).join('')}</div></div>` : ''}
    </div>

    <div class="kart" style="margin-bottom:16px"><div class="kart-bas"><h2>Yurt dışı alış fiyatları</h2>
      ${tedarikciler.length > 1 ? `<div class="sag"><select id="g-ted"><option value="">Tüm tedarikçiler</option>
        ${tedarikciler.map((t) => `<option>${kacis(t)}</option>`).join('')}</select></div>` : ''}</div>
      <div class="kart-govde sıkı" id="g-alis"></div></div>

    <div class="kart" style="margin-bottom:16px"><div class="kart-bas"><h2>Verilen teklifler</h2>
      <div class="sag" style="font-size:12px;color:var(--metin-3)">şirket teklifleri, en yenisi başta</div></div>
      <div class="kart-govde sıkı">${v.satis.length ? `<table class="t">
        <thead><tr><th>Tarih</th><th>Teklif</th><th>Müşteri</th><th>Durum</th><th>Kaynak</th>
          <th class="sag">Adet</th><th class="sag">Birim maliyet</th><th class="sag">Birim fiyat</th></tr></thead>
        <tbody>${v.satis.map((s) => `<tr class="tiklanir" data-teklif="${s.teklif_id}">
          <td>${tarih(s.tarih)}</td><td style="font-weight:550">${kacis(s.teklif_no)}</td>
          <td>${kacis(s.musteri || '—')}</td><td>${durumEtiketi(s.durum)}</td>
          <td>${s.kaynak === 'YD' ? '<span class="etiket et-mavi">yurt dışı</span>' : '<span class="etiket et-notr">yurt içi</span>'}</td>
          <td class="sag sayi">${sayi(s.adet)}</td>
          <td class="sag sayi">${sayi(s.birim_maliyet, 2)} ${s.para_birimi}</td>
          <td class="sag sayi kalin">${sayi(s.birim_fiyat, 2)} ${s.para_birimi}</td></tr>`).join('')}</tbody>
      </table>` : '<div class="bos" style="padding:24px"><div class="baslik">Bu ürünle teklif yok</div></div>'}</div></div>

    ${v.yurtici.length ? `<div class="kart"><div class="kart-bas"><h2>Yurt içi maliyet değişiklikleri</h2></div>
      <div class="kart-govde sıkı"><table class="t">
        <thead><tr><th>Tarih</th><th class="sag">Eski ₺</th><th class="sag">Yeni ₺</th><th>Teklif</th><th>Kullanıcı</th><th>Açıklama</th></tr></thead>
        <tbody>${v.yurtici.map((y) => `<tr><td>${tarih(y.tarih)}</td>
          <td class="sag sayi">${y.eski_tl != null ? sayi(y.eski_tl, 2) : '—'}</td><td class="sag sayi kalin">${sayi(y.yeni_tl, 2)}</td>
          <td>${kacis(y.teklif_no || '')}</td><td>${kacis(y.kullanici || '')}</td><td style="font-size:12px">${kacis(y.aciklama || '')}</td></tr>`).join('')}</tbody>
      </table></div></div>` : ''}`;

  const alisCiz = (ted) => {
    const l = v.alis.filter((f) => !ted || f.tedarikci_ad === ted);
    detay.querySelector('#g-alis').innerHTML = l.length ? `<table class="t">
      <thead><tr><th>Fiyat tarihi</th><th>Tedarikçi</th><th>Ülke</th><th class="sag">Fiyat</th><th>Not</th><th>Teklif</th><th>Kaydeden</th><th></th></tr></thead>
      <tbody>${l.map((f) => `<tr>
        <td>${tarih(f.tarih)}${gunOnce(f.tarih) > ESKI_GUN ? ' <span class="etiket et-amber">eski</span>' : ''}</td>
        <td style="font-weight:550">${kacis(f.tedarikci_ad)}</td><td>${kacis(f.tedarikci_ulke || '')}</td>
        <td class="sag sayi kalin">${sayi(f.fiyat, 2)} ${f.para_birimi}</td>
        <td style="font-size:12px">${kacis(f.notlar || '')}</td><td>${kacis(f.teklif_no || '')}</td>
        <td style="font-size:12px">${kacis(f.kaydeden || '')}${f.duzelten ? `<div style="color:var(--metin-3)">düzeltti: ${kacis(f.duzelten)} ${tarih(f.duzeltme)}</div>` : ''}</td>
        <td class="sag" style="white-space:nowrap"><button class="dg dg-hayalet dg-k" data-duzelt="${f.id}">Düzelt</button>
          <button class="dg dg-hayalet dg-k" data-fsil="${f.id}" style="color:var(--kirmizi)">Sil</button></td></tr>`).join('')}</tbody>
    </table>` : '<div class="bos" style="padding:24px"><div class="baslik">Yurt dışı fiyat kaydı yok</div><div class="aciklama">Teklif satırındaki "yurt dışı fiyat" bağlantısından girilir.</div></div>';
  };
  const yenidenAc = (yeniU) => urunAc(detay, yeniU || u);
  // Tek dinleyici: ürün her yeniden açıldığında üzerine yazılır, birikmez
  detay.onclick = async (e) => {
    const d = e.target.closest('[data-duzelt]'), sl = e.target.closest('[data-fsil]');
    if (d) ydFiyatDuzenle(v.alis.find((f) => f.id === Number(d.dataset.duzelt)), () => yenidenAc());
    if (sl && await ydFiyatSil(v.alis.find((f) => f.id === Number(sl.dataset.fsil)))) yenidenAc();
  };
  const kd = detay.querySelector('#g-kart-duzelt');
  if (kd) kd.onclick = () => ydUrunDuzenle({ ...v.kart, barkod: u.barkod }, (k) => yenidenAc(k));
  const ks = detay.querySelector('#g-kart-sil');
  if (ks) ks.onclick = async () => { if (await ydUrunSil({ ...v.kart, barkod: u.barkod })) detay.innerHTML = ''; };
  alisCiz('');
  const sec = detay.querySelector('#g-ted');
  if (sec) sec.onchange = () => alisCiz(sec.value);
  detay.querySelectorAll('[data-teklif]').forEach((tr) => {
    tr.onclick = () => git('teklif-detay', Number(tr.dataset.teklif));
  });
}
