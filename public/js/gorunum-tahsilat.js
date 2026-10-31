/* Vortex — Tahsilat paneli
 *
 * Şirket ve aracı hesapları AYRIDIR, hiçbir yerde toplanmaz. Ödemeler toplu
 * gelir: bir havale birden fazla proformayı kapatabilir, bu yüzden tahsilat
 * kaydı proformalara dağıtılır. Dağıtılmayan kısım avans olarak kalır.
 */
import {
  durum, api, usd, para, cokPara, cokParaMi, sayi, tarih, bugun, kacis, bildir, pencere, onay,
  siraOk, siralaListe, siralamayiBagla,
} from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';

let katman = 'SIRKET';
let veri = null;

export async function tahsilatGorunumu(kap) {
  const rol = durum.kullanici.rol;
  if (rol === 'SIRKET') katman = 'SIRKET';

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Tahsilat</h1><div class="alt" id="th-alt">—</div></div>
    <div class="sag">
      ${rol === 'ARACI' ? `
      <div class="bolumlu" id="th-katman">
        <button class="${katman === 'SIRKET' ? 'aktif' : ''}" data-k="SIRKET">◈ Şirket hesabı</button>
        <button class="${katman === 'ARACI' ? 'aktif' : ''}" data-k="ARACI">◇ Aracı hesabı</button>
      </div>` : ''}
      <button class="dg dg-ana" id="th-yeni">＋ Tahsilat gir</button>
    </div>
  </div>
  <div class="icerik" id="th-icerik"></div>`;

  const kt = kap.querySelector('#th-katman');
  if (kt) kt.querySelectorAll('button').forEach((b) => {
    b.onclick = () => { katman = b.dataset.k; tahsilatGorunumu(kap); };
  });
  kap.querySelector('#th-yeni').onclick = () => tahsilatFormu(null, () => tahsilatGorunumu(kap));

  await yukle(kap);
}

async function yukle(kap) {
  const ic = kap.querySelector('#th-icerik');
  ic.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
  veri = await api('/api/tahsilat?katman=' + katman);
  const o = veri.ozet;
  const araci = katman === 'ARACI';

  kap.querySelector('#th-alt').textContent =
    `${araci ? 'Aracı hesabı' : 'Şirket hesabı'} · ${sayi(o.musteri_sayisi)} müşteri · açık bakiye ${cokPara(veri.para_birimleri, 'bakiye', 0)}`
    + (o.gecikmis_musteri ? ` · ${o.gecikmis_musteri} müşteride vade geçti` : '');
  const enEski = veri.musteriler.reduce((a, m) => Math.max(a, m.gecikme_gun || 0), 0);
  const pbH = veri.para_birimleri;
  // Birden çok para birimi varsa altta USD karşılığı not olarak durur
  const usdNot = (v) => (cokParaMi(pbH) ? `<div class="ipucu">USD karşılığı ${usd(v, 0)}</div>` : '');

  ic.innerHTML = `
    <div class="uyari-serit ${araci ? 'dikkat' : 'bilgi'}" style="margin-bottom:16px;font-size:12.5px">
      <span class="ikon">${araci ? '◇' : '◈'}</span>
      <div>Bu panel <b>${araci ? 'aracı' : 'şirket'} hesabını</b> gösterir.
      ${araci ? 'Şirketin tahsilatlarıyla karışmaz; ikisi ayrı yürür.'
              : 'Aracının kendi tahsilatları buraya girmez.'}</div>
    </div>

    ${o.gecikmis_musteri ? `
    <div class="uyari-serit tehlike" style="margin-bottom:16px;font-size:12.5px">
      <span class="ikon">⚠</span>
      <div><b>Vadesi geçmiş alacak: ${cokPara(pbH, 'gecikmis', 0)}</b>
        · ${o.gecikmis_musteri} müşteri · en eskisi ${enEski} gün.
        <span style="color:var(--metin-2)">Gecikmiş tutar açık bakiyenin içindedir.</span></div>
    </div>` : ''}

    <div class="izgara iz-4" style="margin-bottom:18px">
      <div class="olcum">
        <div class="etiket">Toplam alacak</div><div class="deger">${cokPara(pbH, 'toplam', 0)}</div>
        <div class="ipucu">taslak ve kayıp hariç</div>${usdNot(o.toplam)}</div>
      <div class="olcum iyi">
        <div class="etiket">Tahsil edilen</div><div class="deger">${cokPara(pbH, 'odenen', 0)}</div>
        <div class="ince-ilerleme"><span style="width:${o.toplam > 0 ? Math.min(o.odenen / o.toplam * 100, 100) : 0}%"></span></div></div>
      <div class="olcum ${o.gecikmis > 0.005 ? 'kotu' : o.bakiye > 0 ? 'uyari' : ''}">
        <div class="etiket">Açık bakiye</div><div class="deger">${cokPara(pbH, 'bakiye', 0)}</div>
        ${o.gecikmis > 0.005
          ? `<div class="ipucu" style="color:var(--kirmizi)">${cokPara(pbH, 'gecikmis', 0)} vadesi geçti</div>`
          : '<div class="ipucu">vadesi geçen yok</div>'}${usdNot(o.bakiye)}</div>
      <div class="olcum ${o.avans > 0.005 ? 'iyi' : ''}">
        <div class="etiket">Dağıtılmamış</div><div class="deger">${cokPara(pbH, 'avans', 0)}</div>
        <div class="ipucu">${o.avans > 0.005 ? 'proformaya bağlanmayı bekliyor' : 'avans yok'}</div></div>
    </div>

    <div class="izgara" style="grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);align-items:start">
      <div class="kart">
        <div class="kart-bas"><h2>Müşteri bakiyeleri</h2></div>
        <div class="kart-govde sıkı" id="th-musteriler"></div>
      </div>
      <div class="kart">
        <div class="kart-bas"><h2>Açık proformalar</h2>
          <div class="sag"><span class="etiket et-notr">${veri.teklifler.filter((t) => t.bakiye > 0.005).length} açık</span></div></div>
        <div class="kart-govde sıkı" id="th-teklifler"></div>
      </div>
    </div>

    <div class="kart" style="margin-top:16px">
      <div class="kart-bas"><h2>Tahsilat hareketleri</h2></div>
      <div class="kart-govde sıkı" id="th-hareketler"></div>
    </div>`;

  musterileriCiz(kap);
  teklifleriCiz(kap);
  hareketleriCiz(kap);
}

/* Vade etiketi. Gecikme varsa kırmızı gün sayısı, yoksa sade tarih. Vadesi
   henüz işlemeyen sipariş (vadeli satış ama mal çıkmamış) tire gösterir:
   olmayan bir tarih uydurulmaz. */
function vadeEtiketi(t) {
  if (!t.vade_tarihi) {
    return '<span style="color:var(--metin-3)" title="Vadeli satış; vade sevkiyatla başlar">—</span>';
  }
  if (t.gecikme_gun > 0) {
    return `<span class="etiket et-kirmizi" title="Vade ${tarih(t.vade_tarihi)}">${t.gecikme_gun} gün gecikti</span>`;
  }
  return `<span style="color:var(--metin-2)">${tarih(t.vade_tarihi)}</span>`;
}

const thSira = { alan: 'bakiye', yon: -1 };

function musterileriCiz(kap) {
  const el = kap.querySelector('#th-musteriler');
  if (!veri.musteriler.length) { el.innerHTML = bosKutu('Kayıt yok'); return; }
  siralaListe(veri.musteriler, thSira.alan, thSira.yon);
  el.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr>
      <th data-s="unvan">Müşteri${siraOk(thSira, 'unvan')}</th>
      <th class="sag" data-s="toplam">Alacak${siraOk(thSira, 'toplam')}</th>
      <th class="sag" data-s="odenen">Tahsil${siraOk(thSira, 'odenen')}</th>
      <th class="sag" data-s="bakiye">Bakiye${siraOk(thSira, 'bakiye')}</th>
      <th class="sag" data-s="avans">Avans${siraOk(thSira, 'avans')}</th>
      <th></th></tr></thead>
    <tbody>${veri.musteriler.map((m) => `
      <tr class="tiklanir" data-cari="${m.musteri_id}" title="Cari ekstreyi aç">
        <td style="font-weight:550">${kacis(m.unvan)}
          ${m.ulke ? `<span style="color:var(--metin-3);font-weight:400"> · ${kacis(m.ulke)}</span>` : ''}
          <div style="font-size:11px;color:var(--metin-3)">${m.teklif_sayisi} proforma</div></td>
        <td class="sag sayi">${cokPara(m.pb, 'toplam')}</td>
        <td class="sag sayi" style="color:var(--yesil)">${cokPara(m.pb, 'odenen')}</td>
        <td class="sag sayi kalin" style="color:${m.gecikme_gun > 0 ? 'var(--kirmizi)' : m.bakiye > 0.005 ? 'var(--amber)' : 'var(--yesil)'}">${cokPara(m.pb, 'bakiye')}
          ${m.gecikme_gun > 0 ? `<div style="font-size:10.5px;font-weight:400;color:var(--kirmizi)">${cokPara(m.pb, 'gecikmis')} · ${m.gecikme_gun} gün</div>` : ''}</td>
        <td class="sag sayi" style="color:${m.avans > 0.005 ? 'var(--mavi)' : 'var(--metin-3)'}">${cokPara(m.pb, 'avans')}</td>
        <td class="sag" style="white-space:nowrap"><button class="dg dg-sade dg-k" data-odeme="${m.musteri_id}">Cari / ödeme</button></td>
      </tr>`).join('')}</tbody></table></div>`;
  siralamayiBagla(el, thSira, () => musterileriCiz(kap));
  // Müşteriye tıklayınca cari ekstre açılır; ödeme de oranın altında girilir
  el.querySelectorAll('[data-cari]').forEach((tr) => {
    tr.onclick = () => git('tahsilat-cari', `${katman}:${tr.dataset.cari}`);
  });
  el.querySelectorAll('[data-odeme]').forEach((b) => {
    b.onclick = (ev) => { ev.stopPropagation(); git('tahsilat-cari', `${katman}:${b.dataset.odeme}`); };
  });
}

function teklifleriCiz(kap) {
  const el = kap.querySelector('#th-teklifler');
  // Vadesi geçenler başta: ekranı açan kişi önce peşine düşeceği işi görür
  const acik = veri.teklifler.filter((t) => t.bakiye > 0.005)
    .sort((a, b) => (b.gecikme_gun - a.gecikme_gun) || (b.bakiye - a.bakiye));
  if (!acik.length) { el.innerHTML = bosKutu('Açık proforma yok', 'Tüm bakiyeler kapanmış.'); return; }
  el.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr><th>Proforma</th><th>Müşteri</th><th>Tarih</th><th>Vade</th>
      <th class="sag">Tutar</th><th class="sag">Ödenen</th><th class="sag">Bakiye</th></tr></thead>
    <tbody>${acik.map((t) => `
      <tr class="tiklanir" data-tid="${t.id}">
        <td class="mono kalin">${kacis(t.teklif_no)}
          <div><span class="etiket et-notr" style="font-size:9.5px;padding:1px 6px;color:${kacis(t.sirket_renk)}">${kacis(t.sirket_kod)}</span></div></td>
        <td style="font-size:12.5px">${kacis(t.musteri_unvan || '—')}</td>
        <td style="white-space:nowrap;color:var(--metin-2);font-size:12.5px">${tarih(t.tarih)}</td>
        <td style="white-space:nowrap;font-size:12px">${vadeEtiketi(t)}</td>
        <td class="sag sayi">${para(t.tutar, t.para_birimi)}</td>
        <td class="sag sayi" style="color:var(--yesil)">${para(t.odenen, t.para_birimi)}</td>
        <td class="sag sayi kalin" style="color:${t.gecikme_gun > 0 ? 'var(--kirmizi)' : 'var(--amber)'}">${para(t.bakiye, t.para_birimi)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  el.querySelectorAll('[data-tid]').forEach((tr) => {
    tr.onclick = () => git('teklif-detay', tr.dataset.tid);
  });
}

function hareketleriCiz(kap) {
  const el = kap.querySelector('#th-hareketler');
  if (!veri.hareketler.length) {
    el.innerHTML = bosKutu('Tahsilat kaydı yok', 'Gelen ödemeyi girip proformalara dağıtın.');
    return;
  }
  el.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr><th>Tarih</th><th>Müşteri</th><th>Yöntem</th><th>Referans</th>
      <th class="sag">Tutar</th><th>Dağıtım</th><th class="sag">Dağıtılmamış</th><th style="width:76px"></th></tr></thead>
    <tbody>${veri.hareketler.map((h) => {
      const kalan = h.tutar - h.dagitilan;
      return `<tr>
        <td style="white-space:nowrap">${tarih(h.tarih)}</td>
        <td style="font-size:12.5px">${kacis(h.musteri_unvan || '—')}</td>
        <td style="font-size:12.5px;color:var(--metin-2)">${kacis(h.yontem || '—')}</td>
        <td class="mono" style="font-size:11.5px;color:var(--metin-3)">${kacis(h.referans || '—')}</td>
        <td class="sag sayi kalin" style="color:var(--yesil)">${para(h.tutar, h.para_birimi)}</td>
        <td style="font-size:11.5px">
          ${h.dagitimlar.length
            ? h.dagitimlar.map((d) => `<div><span class="mono">${kacis(d.teklif_no)}</span>
                <span style="color:var(--metin-3)"> ${para(d.tutar, h.para_birimi)}</span>${d.onay_bekliyor
                  ? ' <span class="etiket et-mavi" style="font-size:9.5px;padding:1px 6px" title="Teklif onaylanmadı; bu pay avans sayılır, onaylanınca siparişe geçer">onay bekliyor</span>' : ''}</div>`).join('')
            : '<span style="color:var(--metin-3)">dağıtılmadı</span>'}
        </td>
        <td class="sag sayi" style="color:${kalan > 0.005 ? 'var(--mavi)' : 'var(--metin-3)'}">${para(kalan, h.para_birimi)}</td>
        <td class="sag">
          <button class="dg dg-hayalet dg-k" data-duzenle="${h.id}">Düzenle</button>
          <button data-sil="${h.id}" style="color:var(--kirmizi);opacity:.5;padding:0 4px">✕</button>
        </td>
      </tr>`;
    }).join('')}</tbody></table></div>`;

  el.querySelectorAll('[data-sil]').forEach((b) => {
    b.onclick = async () => {
      if (!await onay('Bu tahsilat kaydı ve dağıtımı silinecek.')) return;
      await api('/api/tahsilat/' + b.dataset.sil, { method: 'DELETE' });
      bildir('Tahsilat silindi'); tahsilatGorunumu(kap);
    };
  });
  el.querySelectorAll('[data-duzenle]').forEach((b) => {
    b.onclick = () => {
      const h = veri.hareketler.find((x) => x.id === Number(b.dataset.duzenle));
      tahsilatFormu(h, () => tahsilatGorunumu(kap));
    };
  });
}

/* ── TAHSİLAT FORMU ───────────────────────────────────────────────────── */
export function tahsilatFormu(mevcut, bitince, sabitKatman = null) {
  const k = sabitKatman || katman;
  const araci = k === 'ARACI';
  const duzenle = mevcut && mevcut.id;

  let musteriler = [];
  let acikTeklifler = [];
  /* Para birimi: tahsilat yalnız aynı para birimindeki proformaya dağıtılır.
     EUR tahsilatın USD karşılığı girilen pariteyle (boşsa TCMB) tutulur. */
  const pb = () => (document.getElementById('th-pb') || {}).value || mevcut?.para_birimi || 'USD';
  const pf = (v) => para(v, pb());

  const kapat = pencere({
    baslik: (duzenle ? 'Tahsilatı düzenle' : 'Tahsilat gir') + (araci ? ' — aracı hesabı' : ' — şirket hesabı'),
    genis: true,
    govde: `
      <div class="uyari-serit ${araci ? 'dikkat' : 'bilgi'}" style="margin-bottom:16px;font-size:12.5px">
        <span class="ikon">${araci ? '◇' : '◈'}</span>
        <div>Bu ödeme <b>${araci ? 'aracı' : 'şirket'} hesabına</b> yazılır.
        Gelen tutarı birden fazla proformaya dağıtabilirsiniz; dağıtmadığınız kısım avans olarak kalır.</div>
      </div>
      <div class="izgara iz-4">
        <div class="alan"><label>Müşteri *</label><select id="th-musteri"></select></div>
        <div class="alan"><label>Tarih</label><input id="th-tarih" type="date" value="${kacis(mevcut?.tarih || bugun())}"></div>
        <div class="alan"><label>Gelen tutar *</label>
          <div style="display:flex;gap:6px">
            <select id="th-pb" style="width:78px" ${duzenle && (mevcut?.dagitimlar || []).length ? 'disabled title="Dağıtılmış tahsilatın para birimi değişmez"' : ''}>
              ${['USD', 'EUR'].map((x) => `<option ${(mevcut?.para_birimi || 'USD') === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
            <input id="th-tutar" type="number" step="0.01" value="${mevcut?.tutar ?? ''}"></div></div>
        <div class="alan"><label>Banka masrafı</label>
          <input id="th-masraf" type="number" step="0.01" value="${mevcut?.banka_masrafi ?? 0}"></div>
      </div>
      <div class="izgara iz-3" style="margin-top:12px">
        <div class="alan"><label>Yöntem</label>
          <select id="th-yontem">${['T/T', 'Nakit', 'L/C', 'Çek', 'Mahsup', 'Diğer']
            .map((x) => `<option ${mevcut?.yontem === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
        <div class="alan"><label>Referans / dekont no</label><input id="th-referans" value="${kacis(mevcut?.referans || '')}"></div>
        <div class="alan"><label>Açıklama</label><input id="th-aciklama" value="${kacis(mevcut?.aciklama || '')}"></div>
      </div>

      <div style="display:flex;align-items:center;gap:10px;margin:18px 0 8px">
        <h3 style="font-size:13.5px;font-weight:620">Proformalara dağıt</h3>
        <div style="flex:1"></div>
        <button class="dg dg-sade dg-k" id="th-otomatik">Eskiden başlayarak otomatik dağıt</button>
        <button class="dg dg-hayalet dg-k" id="th-temizle">Dağıtımı temizle</button>
      </div>
      <div id="th-dagitim"></div>
      <div id="th-ozet" style="margin-top:12px"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: duzenle ? 'Güncelle' : 'Kaydet', sinif: 'dg-ana', tik: async () => {
        const tutar = Number(document.getElementById('th-tutar').value) || 0;
        const musteriId = Number(document.getElementById('th-musteri').value);
        if (!musteriId) { bildir('Müşteri seçin', 'hata'); return false; }
        if (!tutar) { bildir('Tutar girin', 'hata'); return false; }
        const dagitimlar = [];
        document.querySelectorAll('#th-dagitim [data-dag]').forEach((inp) => {
          const v = Number(inp.value) || 0;
          if (v > 0) dagitimlar.push({ teklif_id: Number(inp.dataset.dag), tutar: v });
        });
        const toplam = dagitimlar.reduce((a, x) => a + x.tutar, 0);
        if (toplam - tutar > 0.005) { bildir('Dağıtılan tutar gelen tutardan büyük olamaz', 'hata'); return false; }

        const govde = {
          katman: k, musteri_id: musteriId, tutar, para_birimi: pb(),
          tarih: document.getElementById('th-tarih').value,
          banka_masrafi: Number(document.getElementById('th-masraf').value) || 0,
          yontem: document.getElementById('th-yontem').value,
          referans: document.getElementById('th-referans').value,
          aciklama: document.getElementById('th-aciklama').value,
          dagitimlar,
        };
        if (duzenle) await api('/api/tahsilat/' + mevcut.id, { method: 'PUT', govde });
        else await api('/api/tahsilat', { govde });
        bildir(duzenle ? 'Tahsilat güncellendi' : 'Tahsilat kaydedildi', 'basari');
        bitince && bitince();
      } },
    ],
    acilis: async () => {
      musteriler = await api('/api/musteri');
      const sel = document.getElementById('th-musteri');
      sel.innerHTML = '<option value="">— seçin —</option>' +
        musteriler.map((m) => `<option value="${m.id}" ${
          (mevcut?.musteri_id === m.id) ? 'selected' : ''}>${kacis(m.unvan)}</option>`).join('');
      sel.onchange = () => {
        // Yeni tahsilatta para birimi müşterinin para biriminden başlar
        const m = musteriler.find((x) => String(x.id) === String(sel.value));
        if (!duzenle && m && ['USD', 'EUR'].includes(m.para_birimi)) document.getElementById('th-pb').value = m.para_birimi;
        acikTeklifleriYukle(sel.value);
      };
      document.getElementById('th-pb').onchange = () => acikTeklifleriYukle(sel.value);
      document.getElementById('th-tutar').oninput = ozetiTazele;
      document.getElementById('th-otomatik').onclick = otomatikDagit;
      document.getElementById('th-temizle').onclick = () => {
        document.querySelectorAll('#th-dagitim [data-dag]').forEach((i) => { i.value = ''; });
        ozetiTazele();
      };
      if (mevcut?.musteri_id) await acikTeklifleriYukle(mevcut.musteri_id);
      else ozetiTazele();
    },
  });

  async function acikTeklifleriYukle(musteriId) {
    const el = document.getElementById('th-dagitim');
    if (!musteriId) { el.innerHTML = '<div class="bos" style="padding:22px"><div class="aciklama">Önce müşteri seçin.</div></div>'; return; }
    el.innerHTML = `<div class="yukleniyor" style="padding:24px"><div class="donen"></div></div>`;
    const hepsi = await api(`/api/tahsilat/acik?katman=${k}&musteri=${musteriId}&hepsi=1`);
    acikTeklifler = hepsi.filter((t) => (t.para_birimi || 'USD') === pb());
    if (!acikTeklifler.length) {
      const diger = hepsi.length - acikTeklifler.length;
      el.innerHTML = `<div class="bos" style="padding:22px"><div class="aciklama">Bu müşterinin bu hesapta ${pb()} proforması yok.${
        diger ? ` ${diger} proforma başka para biriminde; tahsilatın para birimini değiştirin.` : ''}</div></div>`;
      ozetiTazele(); return;
    }
    const oncekiler = new Map((mevcut?.dagitimlar || []).map((d) => [d.teklif_id, d.tutar]));
    el.innerHTML = `<div class="tablo-sar" style="max-height:32vh;overflow-y:auto"><table class="t">
      <thead><tr><th>Proforma</th><th>Tarih</th><th>Vade</th><th>Durum</th>
        <th class="sag">Tutar</th><th class="sag">Ödenen</th><th class="sag">Bakiye</th>
        <th class="sag" style="width:110px">Bu ödemeden</th></tr></thead>
      <tbody>${acikTeklifler.map((t) => {
        // Düzenlemede bu kaydın kendi payı bakiyeye geri eklenir
        const kendi = oncekiler.get(t.id) || 0;
        const bakiye = t.bakiye + kendi;
        return `<tr ${bakiye <= 0.005 ? 'style="opacity:.5"' : ''}>
          <td class="mono kalin">${kacis(t.teklif_no)}</td>
          <td style="white-space:nowrap;font-size:12.5px">${tarih(t.tarih)}</td>
          <td style="white-space:nowrap;font-size:11.5px">${vadeEtiketi(t)}</td>
          <td style="font-size:12px;color:var(--metin-2)">${kacis(t.durum)}</td>
          <td class="sag sayi">${pf(t.tutar)}</td>
          <td class="sag sayi" style="color:var(--yesil)">${pf(t.odenen - kendi)}</td>
          <td class="sag sayi kalin" data-bakiye="${t.id}" style="color:${bakiye > 0.005 ? 'var(--amber)' : 'var(--yesil)'}">${pf(bakiye)}</td>
          <td class="sag"><input type="number" step="0.01" min="0" data-dag="${t.id}" data-max="${bakiye}"
            value="${kendi || ''}" placeholder="0.00"
            style="width:104px;text-align:right;padding:5px 7px;border:1px solid var(--cizgi);border-radius:7px;background:var(--yuzey)"></td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
    el.querySelectorAll('[data-dag]').forEach((i) => { i.oninput = ozetiTazele; });
    ozetiTazele();
  }

  function otomatikDagit() {
    let kalan = Number(document.getElementById('th-tutar').value) || 0;
    document.querySelectorAll('#th-dagitim [data-dag]').forEach((inp) => {
      const bak = Number(inp.dataset.max) || 0;
      if (kalan <= 0.005 || bak <= 0.005) { inp.value = ''; return; }
      const pay = Math.min(kalan, bak);
      inp.value = pay.toFixed(2);
      kalan -= pay;
    });
    ozetiTazele();
  }

  function ozetiTazele() {
    const tutar = Number(document.getElementById('th-tutar')?.value) || 0;
    let dagitilan = 0;
    document.querySelectorAll('#th-dagitim [data-dag]').forEach((i) => { dagitilan += Number(i.value) || 0; });
    const kalan = tutar - dagitilan;
    const el = document.getElementById('th-ozet');
    if (!el) return;
    el.innerHTML = `
      <div class="ozet-satir"><span class="e">Gelen tutar</span><span class="d">${pf(tutar)}</span></div>
      <div class="ozet-satir"><span class="e">Proformalara dağıtılan</span><span class="d">${pf(dagitilan)}</span></div>
      <div class="ozet-satir ${Math.abs(kalan) > 0.005 ? '' : 'vurgulu'}">
        <span class="e">${kalan < -0.005 ? 'AŞIM' : 'Dağıtılmamış (avans)'}</span>
        <span class="d" style="color:${kalan < -0.005 ? 'var(--kirmizi)' : kalan > 0.005 ? 'var(--mavi)' : 'var(--yesil)'}">${pf(kalan)}</span>
      </div>
      ${kalan < -0.005 ? `<div class="uyari-serit tehlike" style="margin-top:10px;font-size:12.5px">
        <span class="ikon">⚠</span><div>Dağıtılan tutar gelen tutardan fazla. Kaydedilemez.</div></div>` : ''}`;
  }
}

/* ══════════════════════════════════════════════════════════════════════
   MÜŞTERİ CARİ EKSTRESİ
   Bir müşterinin bir hesaptaki (şirket ya da aracı) tüm hareketi: proforma
   borç yazar, ödeme alacak yazar, satır satır yürüyen bakiye. Ödeme aynı
   ekranın altında girilir ve açık proformalara dağıtılır.
   ══════════════════════════════════════════════════════════════════════ */
export async function tahsilatCari(kap, param) {
  const [k, mid] = String(param || '').includes(':') ? String(param).split(':') : [katman, param];
  const hesap = durum.kullanici.rol === 'ARACI' && k === 'ARACI' ? 'ARACI' : 'SIRKET';
  katman = hesap;
  const v = await api(`/api/tahsilat/cari?katman=${hesap}&musteri=${Number(mid)}`);
  const m = v.musteri, o = v.ozet;
  const araci = hesap === 'ARACI';
  const pbO = o.para_birimleri || { USD: o };

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>${kacis(m.unvan)}</h1>
      <div class="alt">Cari ekstre · ${araci ? 'Aracı hesabı' : 'Şirket hesabı'}${m.ulke ? ' · ' + kacis(m.ulke) : ''}</div></div>
    <div class="sag">
      <button class="dg dg-hayalet" id="cr-geri">← Tüm müşteriler</button>
      ${durum.kullanici.rol === 'ARACI' ? `
      <div class="bolumlu" id="cr-katman">
        <button class="${!araci ? 'aktif' : ''}" data-k="SIRKET">◈ Şirket</button>
        <button class="${araci ? 'aktif' : ''}" data-k="ARACI">◇ Aracı</button>
      </div>` : ''}
      <button class="dg dg-sade" id="cr-kart">Müşteri kartı</button>
      <button class="dg dg-ana" id="cr-odeme-git">＋ Ödeme gir</button>
    </div>
  </div>
  <div class="icerik" style="display:flex;flex-direction:column;gap:16px">
    <div class="izgara iz-4">
      <div class="olcum"><div class="etiket">Toplam borç</div><div class="deger">${cokPara(pbO, 'toplam')}</div>
        <div class="ipucu">${o.teklif_sayisi} proforma · taslak ve kayıp hariç</div></div>
      <div class="olcum iyi"><div class="etiket">Ödenen</div><div class="deger">${cokPara(pbO, 'odenen')}</div>
        <div class="ipucu">proformalara dağıtılan</div></div>
      <div class="olcum ${o.bakiye > 0.005 ? 'uyari' : ''}"><div class="etiket">Açık bakiye</div><div class="deger">${cokPara(pbO, 'bakiye')}</div>
        <div class="ipucu">${o.acik.length} proforma açık</div></div>
      <div class="olcum ${o.avans > 0.005 ? 'iyi' : ''}"><div class="etiket">Avans</div><div class="deger">${cokPara(pbO, 'avans')}</div>
        <div class="ipucu">proformaya bağlanmamış ödeme</div></div>
    </div>
    ${netSeritleri(pbO)}

    ${v.ekstreler.length ? v.ekstreler.map((e) => ekstreKarti(e, v.ekstreler.length > 1)).join('')
      : `<div class="kart"><div class="kart-govde">${bosKutu('Hareket yok', 'Bu hesapta proforma ya da ödeme yok.')}</div></div>`}

    <div class="kart" id="cr-odeme">
      <div class="kart-bas"><h2>Ödeme gir</h2>
        <div class="sag"><span class="katman-rozet ${araci ? 'araci' : 'sirket'}">${araci ? 'Aracı hesabına' : 'Şirket hesabına'}</span></div></div>
      <div class="kart-govde" id="cr-odeme-govde"></div>
    </div>
  </div>`;

  const yenile = () => tahsilatCari(kap, `${hesap}:${m.id}`);
  kap.querySelector('#cr-geri').onclick = () => git('tahsilat');
  kap.querySelector('#cr-kart').onclick = () => git('musteri-detay', m.id);
  kap.querySelector('#cr-odeme-git').onclick = () => {
    kap.querySelector('#cr-odeme').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => kap.querySelector('#od-tutar')?.focus(), 350);
  };
  const ck = kap.querySelector('#cr-katman');
  if (ck) ck.querySelectorAll('button').forEach((b) => { b.onclick = () => tahsilatCari(kap, `${b.dataset.k}:${m.id}`); });
  kap.querySelectorAll('[data-tid]').forEach((el) => { el.onclick = () => git('teklif-detay', el.dataset.tid); });
  kap.querySelectorAll('[data-thd]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const h = v.tahsilatlar.find((x) => x.id === Number(b.dataset.thd));
      tahsilatFormu(h, yenile, hesap);
    };
  });
  kap.querySelectorAll('[data-ths]').forEach((b) => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      if (!await onay('Bu ödeme kaydı ve proformalara dağıtımı silinecek.')) return;
      await api('/api/tahsilat/' + b.dataset.ths, { method: 'DELETE' });
      bildir('Ödeme silindi'); yenile();
    };
  });
  odemeAlani(kap.querySelector('#cr-odeme-govde'), { hesap, musteri: m, sonra: yenile });
}

function ekstreKarti(e, coklu) {
  const pf = (x) => para(x, e.para_birimi);
  return `
  <div class="kart">
    <div class="kart-bas"><h2>Cari hareketler${coklu ? ' · ' + kacis(e.para_birimi) : ''}</h2>
      <div class="sag"><span class="etiket et-notr">${e.satirlar.length} hareket</span></div></div>
    <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t">
      <thead><tr><th style="width:96px">Tarih</th><th>Belge</th><th>Açıklama</th>
        <th class="sag">Borç</th><th class="sag">Alacak</th><th class="sag">Bakiye</th><th style="width:70px"></th></tr></thead>
      <tbody>${e.satirlar.map((r) => r.tur === 'proforma' ? `
        <tr class="tiklanir" data-tid="${r.id}">
          <td style="white-space:nowrap">${tarih(r.tarih)}</td>
          <td class="mono kalin">${kacis(r.belge)}</td>
          <td style="font-size:12.5px;color:var(--metin-2)">Proforma · ${kacis(r.aciklama)}</td>
          <td class="sag sayi">${pf(r.borc)}</td><td></td>
          <td class="sag sayi kalin" style="color:${r.bakiye > 0.005 ? 'var(--amber)' : r.bakiye < -0.005 ? 'var(--mavi)' : 'var(--yesil)'}">${pf(r.bakiye)}</td>
          <td></td>
        </tr>` : `
        <tr style="background:color-mix(in srgb,var(--yesil) 4%,transparent)">
          <td style="white-space:nowrap">${tarih(r.tarih)}</td>
          <td style="font-size:12.5px">Ödeme${r.belge && r.belge !== 'Ödeme' ? ` <span class="mono" style="color:var(--metin-3)">${kacis(r.belge)}</span>` : ''}</td>
          <td style="font-size:12px;color:var(--metin-2)">${kacis(r.aciklama || '')}
            ${r.dagitimlar.length ? `<div style="font-size:11.5px">${r.dagitimlar.map((x) =>
              `<span class="mono">${kacis(x.teklif_no)}</span> ${pf(x.tutar)}${x.onay_bekliyor
                ? ' <span class="etiket et-mavi" style="font-size:9.5px;padding:1px 6px" title="Teklif onaylanmadı; bu pay avans sayılır">onay bekliyor</span>' : ''}`).join(' · ')}</div>` : ''}
            ${r.dagitilmamis > 0.005 ? `<div style="font-size:11.5px;color:var(--mavi)">${pf(r.dagitilmamis)} avans (dağıtılmadı)</div>` : ''}</td>
          <td></td><td class="sag sayi kalin" style="color:var(--yesil)">${pf(r.alacak)}</td>
          <td class="sag sayi kalin" style="color:${r.bakiye > 0.005 ? 'var(--amber)' : r.bakiye < -0.005 ? 'var(--mavi)' : 'var(--yesil)'}">${pf(r.bakiye)}</td>
          <td class="sag" style="white-space:nowrap">
            <button class="dg dg-hayalet dg-k" data-thd="${r.id}">Düzenle</button>
            <button data-ths="${r.id}" style="color:var(--kirmizi);opacity:.5;padding:0 4px" title="Sil">✕</button></td>
        </tr>`).join('')}</tbody>
      <tfoot><tr style="font-weight:650">
        <td colspan="3">Toplam</td>
        <td class="sag sayi">${pf(e.borc)}</td><td class="sag sayi" style="color:var(--yesil)">${pf(e.alacak)}</td>
        <td class="sag sayi" style="color:${e.bakiye > 0.005 ? 'var(--amber)' : e.bakiye < -0.005 ? 'var(--mavi)' : 'var(--yesil)'}">${pf(e.bakiye)}</td><td></td>
      </tr></tfoot>
    </table></div>
    <div class="yardim" style="padding:8px 14px">Bakiye: artı müşteri borçlu, eksi müşteri lehine. Proforma tutarı faturalanacak tutardır.</div>
    </div>
  </div>`;
}

/** Satır içi ödeme girişi: ekstrenin altında, açık proformalara dağıtımla. */
async function odemeAlani(el, { hesap, musteri, sonra }) {
  const hepsi = await api(`/api/tahsilat/acik?katman=${hesap}&musteri=${musteri.id}`);
  // Açık proformaların hepsi tek para birimindeyse ödeme o para biriminde başlar
  const acikPB = [...new Set(hepsi.map((t) => t.para_birimi || 'USD'))];
  const ilkPB = acikPB.length === 1 ? acikPB[0]
    : ['USD', 'EUR'].includes(musteri.para_birimi) ? musteri.para_birimi : 'USD';
  el.innerHTML = `
    <div class="izgara iz-4">
      <div class="alan"><label>Tarih</label><input id="od-tarih" type="date" value="${bugun()}"></div>
      <div class="alan"><label>Gelen tutar *</label>
        <div style="display:flex;gap:6px">
          <select id="od-pb" style="width:78px">${['USD', 'EUR'].map((x) => `<option ${x === ilkPB ? 'selected' : ''}>${x}</option>`).join('')}</select>
          <input id="od-tutar" type="number" step="0.01" placeholder="0.00"></div></div>
      <div class="alan"><label>Banka masrafı</label><input id="od-masraf" type="number" step="0.01" value="0"></div>
      <div class="alan"><label>Yöntem</label>
        <select id="od-yontem">${['T/T', 'Nakit', 'L/C', 'Çek', 'Mahsup', 'Diğer'].map((x) => `<option>${x}</option>`).join('')}</select></div>
    </div>
    <div class="izgara iz-2" style="margin-top:10px">
      <div class="alan"><label>Referans / dekont no</label><input id="od-ref"></div>
      <div class="alan"><label>Açıklama</label><input id="od-aciklama"></div>
    </div>
    <div style="display:flex;align-items:center;gap:8px;margin:16px 0 8px">
      <h3 style="font-size:13.5px;font-weight:620">Açık proformalara dağıt</h3>
      <div style="flex:1"></div>
      <button class="dg dg-sade dg-k" id="od-oto">Eskiden başlayarak dağıt</button>
      <button class="dg dg-hayalet dg-k" id="od-temizle">Temizle</button>
    </div>
    <div id="od-dagitim"></div>
    <div id="od-ozet" style="margin-top:10px;font-size:13px"></div>
    <div style="margin-top:14px;display:flex;justify-content:flex-end">
      <button class="dg dg-ana" id="od-kaydet">Ödemeyi kaydet</button></div>`;

  const pb = () => el.querySelector('#od-pb').value;
  const pf = (x) => para(x, pb());
  const ciz = () => {
    const acik = hepsi.filter((t) => (t.para_birimi || 'USD') === pb());
    const d = el.querySelector('#od-dagitim');
    if (!acik.length) {
      d.innerHTML = `<div class="yardim">Bu hesapta açık ${pb()} proforma yok; ödeme avans olarak kaydedilir.${
        hepsi.length ? ` ${hepsi.length} açık proforma başka para biriminde.` : ''}</div>`;
    } else {
      d.innerHTML = `<div class="tablo-sar"><table class="t">
        <thead><tr><th>Proforma</th><th>Tarih</th><th>Durum</th><th class="sag">Kalan</th>
          <th class="sag" style="width:120px">Bu ödemeden</th></tr></thead>
        <tbody>${acik.map((t) => `<tr>
          <td class="mono kalin">${kacis(t.teklif_no)}</td>
          <td style="font-size:12.5px">${tarih(t.tarih)}</td>
          <td style="font-size:12px;color:var(--metin-2)">${kacis(t.durum)}</td>
          <td class="sag sayi kalin" style="color:var(--amber)">${pf(t.bakiye)}</td>
          <td class="sag"><input type="number" step="0.01" min="0" data-od="${t.id}" data-max="${t.bakiye}" placeholder="0.00"
            style="width:110px;text-align:right;padding:5px 7px;border:1px solid var(--cizgi);border-radius:7px;background:var(--yuzey)"></td>
        </tr>`).join('')}</tbody></table></div>`;
    }
    d.querySelectorAll('[data-od]').forEach((i) => { i.oninput = ozet; });
    ozet();
  };
  const ozet = () => {
    const tutar = Number(el.querySelector('#od-tutar').value) || 0;
    const dag = [...el.querySelectorAll('[data-od]')].reduce((a, i) => a + (Number(i.value) || 0), 0);
    const kalan = tutar - dag;
    if (!(tutar > 0)) { el.querySelector('#od-ozet').innerHTML = '<span class="yardim">Gelen tutarı girin; sonra proformalara dağıtın ya da avans olarak bırakın.</span>'; return; }
    el.querySelector('#od-ozet').innerHTML = `Gelen ${pf(tutar)} · dağıtılan ${pf(dag)} · `
      + (kalan < -0.005 ? `<b style="color:var(--kirmizi)">dağıtılan gelen tutarı ${pf(-kalan)} aşıyor</b>`
        : kalan > 0.005 ? `<span style="color:var(--mavi)">${pf(kalan)} avans olarak kalır</span>`
          : '<span style="color:var(--yesil)">tamamı dağıtıldı</span>');
  };
  el.querySelector('#od-pb').onchange = ciz;
  el.querySelector('#od-tutar').oninput = ozet;
  el.querySelector('#od-temizle').onclick = () => { el.querySelectorAll('[data-od]').forEach((i) => { i.value = ''; }); ozet(); };
  el.querySelector('#od-oto').onclick = () => {
    let kalan = Number(el.querySelector('#od-tutar').value) || 0;
    el.querySelectorAll('[data-od]').forEach((i) => {
      const b = Number(i.dataset.max) || 0;
      if (kalan <= 0.005 || b <= 0.005) { i.value = ''; return; }
      const pay = Math.min(kalan, b); i.value = pay.toFixed(2); kalan -= pay;
    });
    ozet();
  };
  el.querySelector('#od-kaydet').onclick = async () => {
    const tutar = Number(el.querySelector('#od-tutar').value) || 0;
    if (!(tutar > 0)) { bildir('Gelen tutarı girin', 'hata'); return; }
    const dagitimlar = [...el.querySelectorAll('[data-od]')]
      .map((i) => ({ teklif_id: Number(i.dataset.od), tutar: Number(i.value) || 0 })).filter((x) => x.tutar > 0);
    if (dagitimlar.reduce((a, x) => a + x.tutar, 0) - tutar > 0.005) { bildir('Dağıtılan tutar gelen tutardan büyük olamaz', 'hata'); return; }
    const b = el.querySelector('#od-kaydet');
    b.disabled = true; b.textContent = 'Kaydediliyor…';
    try {
      await api('/api/tahsilat', { govde: {
        katman: hesap, musteri_id: musteri.id, tutar, para_birimi: pb(),
        tarih: el.querySelector('#od-tarih').value,
        banka_masrafi: Number(el.querySelector('#od-masraf').value) || 0,
        yontem: el.querySelector('#od-yontem').value,
        referans: el.querySelector('#od-ref').value, aciklama: el.querySelector('#od-aciklama').value,
        dagitimlar } });
      bildir(`${pf(tutar)} ödeme kaydedildi`, 'basari');
      sonra && sonra();
    } catch (e) { bildir('Kaydedilemedi: ' + e.message, 'hata'); b.disabled = false; b.textContent = 'Ödemeyi kaydet'; }
  };
  ciz();
}

/** Para birimi başına net borç şeridi: her borç kendi para biriminde. */
export function netSeritleri(pbH) {
  const pbler = Object.keys(pbH || {});
  if (!pbler.length) return '';
  return pbler.map((k) => {
    const x = pbH[k];
    const n = Number(x.net_borc) || 0;
    const borclu = n > 0.005, lehine = n < -0.005;
    return `<div class="cari-net ${borclu ? 'kotu' : lehine ? 'iyi' : ''}" style="margin-bottom:6px">
      <span class="e">${borclu ? 'Müşteri borcu' : lehine ? 'Müşteri lehine' : 'Hesap kapalı'}${pbler.length > 1 ? ' · ' + kacis(k) : ''}</span>
      <span class="d">${para(Math.abs(n), k)}</span>
      <span class="a">açık bakiye ${para(x.bakiye, k)} − avans ${para(x.avans, k)}</span>
    </div>`;
  }).join('');
}
