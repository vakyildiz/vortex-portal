/* Vortex — Serbest proforma: katalogdan ve sipariş akışından bağımsız, elle
   yazılan proforma. Ayrı kullanıcı (rol PROFORMA) kullanır. Ciroya, borca ve
   tahsilata yazılmaz; numarası kendi serisindendir (BOS-SP-2026-0001).
   Çıktı teklif ekranıyla aynı PDF ve müşteri Excel üreticisinden geçer. */
import { api, durum, kacis, bildir, onay, tarih, para, bugun, sirketBul } from './cekirdek.js';
import { pdfUret, excelUret } from './cikti.js';
import { bosKutu } from './gorunum-gosterge.js';

const yuvarla = (v) => Math.round((Number(v) || 0) * 100) / 100;

export async function serbestProforma(kap, id) {
  if (id) return duzenleyici(kap, await api('/api/serbest-proforma/' + id));
  const liste = await api('/api/serbest-proforma');
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Serbest Proforma</h1>
      <div class="alt">Elle yazılan proforma; ciroya, borca ve tahsilata yazılmaz</div></div>
    <div class="sag"><button class="dg dg-ana" id="sp-yeni">＋ Yeni proforma</button></div>
  </div>
  <div class="icerik">${liste.length ? `<div class="kart"><div class="kart-govde sıkı"><table class="t">
    <thead><tr><th>No</th><th>Tarih</th><th>Müşteri</th><th>Hazırlayan</th><th class="sag">Toplam</th></tr></thead>
    <tbody>${liste.map((r) => `<tr class="tiklanir" data-id="${r.id}">
      <td style="font-weight:550">${kacis(r.proforma_no)}
        <span class="etiket et-notr" style="background:color-mix(in srgb,${kacis(r.sirket_renk)} 12%,#fff);color:${kacis(r.sirket_renk)}">${kacis(r.sirket_kod)}</span></td>
      <td>${tarih(r.tarih)}</td><td>${kacis(r.musteri || '—')}</td><td>${kacis(r.olusturan || '')}</td>
      <td class="sag sayi kalin">${para(r.toplam, r.para_birimi)}</td></tr>`).join('')}</tbody>
  </table></div></div>` : bosKutu('Henüz serbest proforma yok', 'Yeni proforma ile başlayın.')}</div>`;
  kap.querySelector('#sp-yeni').onclick = () => duzenleyici(kap, null);
  kap.querySelectorAll('[data-id]').forEach((tr) => {
    tr.onclick = async () => duzenleyici(kap, await api('/api/serbest-proforma/' + tr.dataset.id));
  });
}

function duzenleyici(kap, p) {
  const sirketler = durum.sirketler || [];
  const v = p || { sirket_id: (sirketler[0] || {}).id, tarih: bugun(), para_birimi: 'USD', banka_goster: 1,
    gecerlilik: '7 days', odeme_kosulu: '100% advance T/T', teslim_sekli: 'EXW', navlun: 0, satirlar: [] };
  const satirlar = v.satirlar.length ? v.satirlar.map((r) => ({ ...r }))
    : [{ urun_adi: '', firma: '', mensei: '', etken_madde: '', adet: 1, birim_fiyat: 0 }];
  const alan = (k, ad, tip = 'text') => `<div class="alan"><label>${ad}</label>
    <input id="sp-${k}" type="${tip}" value="${kacis(v[k] ?? '')}"></div>`;
  const metin = (k, ad) => `<div class="alan"><label>${ad}</label><textarea id="sp-${k}" rows="3">${kacis(v[k] || '')}</textarea></div>`;

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>${p ? kacis(p.proforma_no) : 'Yeni serbest proforma'}</h1>
      <div class="alt">${p ? 'Hazırlayan: ' + kacis(p.olusturan || '') : 'Numara ilk kayıtta verilir'}</div></div>
    <div class="sag">
      <button class="dg dg-hayalet" id="sp-geri">← Liste</button>
      ${p ? '<button class="dg dg-hayalet" id="sp-sil" style="color:var(--kirmizi)">Sil</button>' : ''}
      <button class="dg dg-sade" id="sp-pdf">PDF</button>
      <button class="dg dg-sade" id="sp-excel">Excel</button>
      <button class="dg dg-ana" id="sp-kaydet">Kaydet</button>
    </div>
  </div>
  <div class="icerik">
    <div class="kart" style="margin-bottom:16px"><div class="kart-bas"><h2>Belge</h2></div><div class="kart-govde">
      <div class="izgara iz-4">
        <div class="alan"><label>Şirket</label><select id="sp-sirket_id" ${p ? 'disabled title="Numara bu şirketin serisinden verildi"' : ''}>
          ${sirketler.map((s) => `<option value="${s.id}" ${s.id === v.sirket_id ? 'selected' : ''}>${kacis(s.ticari_ad || s.unvan)}</option>`).join('')}</select></div>
        ${alan('tarih', 'Tarih', 'date')}${alan('gecerlilik', 'Geçerlilik (Validity)')}
        <div class="alan"><label>Para birimi</label><select id="sp-para_birimi">
          ${['USD', 'EUR'].map((k) => `<option ${v.para_birimi === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
        ${alan('odeme_kosulu', 'Ödeme (Payment)')}${alan('teslim_sekli', 'Teslim şekli (Shipping)')}
        ${alan('teslim_yeri', 'Teslim yeri (Delivery)')}${alan('navlun', 'Navlun', 'number')}
      </div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:10px">
        <input type="checkbox" id="sp-banka_goster" ${v.banka_goster ? 'checked' : ''}> Banka bilgisi basılsın</label>
    </div></div>

    <div class="izgara iz-2" style="margin-bottom:16px">
      <div class="kart"><div class="kart-bas"><h2>Bill To</h2></div><div class="kart-govde">
        ${alan('bill_unvan', 'Unvan')}${metin('bill_adres', 'Adres')}
        <div class="izgara iz-2">${alan('bill_yetkili', 'Yetkili')}${alan('bill_vergi_no', 'Vergi no (VAT)')}</div>
      </div></div>
      <div class="kart"><div class="kart-bas"><h2>Ship To</h2></div><div class="kart-govde">
        ${alan('ship_unvan', 'Unvan')}${metin('ship_adres', 'Adres')}${alan('ship_yetkili', 'Yetkili')}
      </div></div>
    </div>

    <div class="kart" style="margin-bottom:16px"><div class="kart-bas"><h2>Kalemler</h2>
      <div class="sag"><button class="dg dg-sade dg-k" id="sp-satir-ekle">＋ Satır</button></div></div>
      <div class="kart-govde sıkı"><table class="t">
        <thead><tr><th>#</th><th>Ürün</th><th>Marka</th><th>Menşei</th><th>Etken madde</th>
          <th class="sag">Adet</th><th class="sag">Birim fiyat</th><th class="sag">Tutar</th><th></th></tr></thead>
        <tbody id="sp-satirlar"></tbody>
        <tfoot><tr><td colspan="7" class="sag">Genel toplam</td><td class="sag sayi kalin" id="sp-toplam"></td><td></td></tr></tfoot>
      </table></div></div>

    <div class="kart"><div class="kart-govde">${metin('notlar', 'Notlar')}</div></div>
  </div>`;

  const q = (s) => kap.querySelector(s);
  const g = (k) => q('#sp-' + k).value;
  const govtt = () => ({
    sirket_id: Number(g('sirket_id')), tarih: g('tarih'), gecerlilik: g('gecerlilik'), para_birimi: g('para_birimi'),
    odeme_kosulu: g('odeme_kosulu'), teslim_sekli: g('teslim_sekli'), teslim_yeri: g('teslim_yeri'),
    navlun: Number(g('navlun')) || 0, banka_goster: q('#sp-banka_goster').checked ? 1 : 0,
    bill_unvan: g('bill_unvan'), bill_adres: g('bill_adres'), bill_yetkili: g('bill_yetkili'), bill_vergi_no: g('bill_vergi_no'),
    ship_unvan: g('ship_unvan'), ship_adres: g('ship_adres'), ship_yetkili: g('ship_yetkili'), notlar: g('notlar'),
    satirlar: satirlar.filter((r) => String(r.urun_adi).trim()),
  });

  // Ship To, Bill To ile aynı kaldığı sürece onu izler (teklif ekranındaki davranış)
  [['bill_unvan', 'ship_unvan'], ['bill_adres', 'ship_adres'], ['bill_yetkili', 'ship_yetkili']].forEach(([b, s]) => {
    let once = g(b);
    q('#sp-' + b).addEventListener('input', () => {
      if (g(s) === once) q('#sp-' + s).value = g(b);
      once = g(b);
    });
  });

  const toplamCiz = () => {
    const pb = g('para_birimi');
    satirlar.forEach((r, i) => { const h = q(`[data-tutar="${i}"]`); if (h) h.textContent = para(yuvarla(r.adet * r.birim_fiyat), pb); });
    q('#sp-toplam').textContent = para(yuvarla(satirlar.reduce((a, r) => a + yuvarla(r.adet * r.birim_fiyat), 0)
      + (Number(g('navlun')) || 0)), pb);
  };
  const satirCiz = () => {
    const h = (r, i, k, tip = 'text', gen = '') => `<input data-i="${i}" data-k="${k}" type="${tip}" ${tip === 'number' ? 'step="any" min="0"' : ''}
      value="${kacis(r[k] ?? '')}" style="width:100%;${gen}">`;
    q('#sp-satirlar').innerHTML = satirlar.map((r, i) => `<tr>
      <td>${i + 1}</td><td style="min-width:220px">${h(r, i, 'urun_adi')}</td><td>${h(r, i, 'firma')}</td>
      <td>${h(r, i, 'mensei')}</td><td>${h(r, i, 'etken_madde')}</td>
      <td class="sag" style="width:90px">${h(r, i, 'adet', 'number', 'text-align:right')}</td>
      <td class="sag" style="width:120px">${h(r, i, 'birim_fiyat', 'number', 'text-align:right')}</td>
      <td class="sag sayi" data-tutar="${i}"></td>
      <td><button class="dg dg-hayalet dg-k" data-sil="${i}" title="Satırı sil">×</button></td></tr>`).join('');
    q('#sp-satirlar').querySelectorAll('input').forEach((el) => {
      el.oninput = () => {
        const r = satirlar[Number(el.dataset.i)];
        r[el.dataset.k] = el.type === 'number' ? Number(el.value) || 0 : el.value;
        toplamCiz();
      };
    });
    q('#sp-satirlar').querySelectorAll('[data-sil]').forEach((b) => {
      b.onclick = () => { satirlar.splice(Number(b.dataset.sil), 1); satirCiz(); };
    });
    toplamCiz();
  };
  satirCiz();
  q('#sp-satir-ekle').onclick = () => {
    satirlar.push({ urun_adi: '', firma: '', mensei: '', etken_madde: '', adet: 1, birim_fiyat: 0 });
    satirCiz();
  };
  q('#sp-navlun').oninput = toplamCiz;
  q('#sp-para_birimi').onchange = toplamCiz;

  const kaydet = async () => {
    const b = govtt();
    if (!b.bill_unvan.trim()) { bildir('Bill To unvanını girin', 'hata'); return null; }
    if (!b.satirlar.length) { bildir('En az bir kalem girin', 'hata'); return null; }
    try {
      p = await api(p ? '/api/serbest-proforma/' + p.id : '/api/serbest-proforma',
        { method: p ? 'PUT' : 'POST', govde: b });
    } catch (e) { bildir(e.message, 'hata'); return null; }
    bildir('Kaydedildi · ' + p.proforma_no, 'basari');
    q('h1').textContent = p.proforma_no;
    q('#sp-sirket_id').disabled = true;
    return p;
  };

  /* PDF ve müşteri Excel'i teklif belgesinin biçimini bekler; serbest kayıt
     o biçime çevrilir. Maliyet alanı yoktur, katman hep şirkettir. */
  const belge = (k) => {
    // Serbest proformanın tek notu belgeye yazılmak için girilir: müşteri notu olarak basılır
    const T = { teklif: { ...k, teklif_no: k.proforma_no, katman: 'SIRKET', hazirlayan: k.olusturan || durum.kullanici.ad,
      musteri_notlari: k.notlar || '' },
      satirlar: k.satirlar };
    const hs = k.satirlar.map((r) => ({ birimFiyatUSD: Number(r.birim_fiyat), satirToplamiUSD: yuvarla(r.adet * r.birim_fiyat) }));
    const ara = yuvarla(hs.reduce((a, r) => a + r.satirToplamiUSD, 0));
    const hesap = { satirlar: hs, toplam: { araToplamUSD: ara, navlunYansitilanUSD: yuvarla(k.navlun),
      genelToplamUSD: yuvarla(ara + yuvarla(k.navlun)) } };
    return [T, hesap, sirketBul(k.sirket_id)];
  };
  q('#sp-kaydet').onclick = kaydet;
  q('#sp-pdf').onclick = async () => { const k = await kaydet(); if (k) pdfUret(...belge(k)); };
  q('#sp-excel').onclick = async () => {
    const k = await kaydet();
    if (k) { const [T, hesap, sr] = belge(k); excelUret(T, hesap, sr, null, { detayli: false }); }
  };
  q('#sp-geri').onclick = () => serbestProforma(kap);
  const sil = q('#sp-sil');
  if (sil) sil.onclick = async () => {
    if (!await onay(`${p.proforma_no} silinsin mi?`, { onayAdi: 'Sil' })) return;
    await api('/api/serbest-proforma/' + p.id, { method: 'DELETE' });
    bildir('Proforma silindi', 'basari');
    serbestProforma(kap);
  };
}
