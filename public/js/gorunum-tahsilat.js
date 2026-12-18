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
import { avansDagitPenceresi, belgeAvanstanKapat } from './avans-dagit.js';
import { cariEkstrePdf, cariEkstreExcel, cariSatirMetni } from './cikti.js';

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
    `${araci ? 'Aracı hesabı' : 'Şirket hesabı'} · ${sayi(o.musteri_sayisi)} müşteri · net bakiye ${cokPara(veri.para_birimleri, 'net_borc', 0)}`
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

    <!-- Cari kartla aynı hesap: borç kesinleşmiş CI'dan; para birimine göre -->
    <div class="izgara iz-4" style="margin-bottom:18px">
      <div class="olcum ${o.bakiye > 0.005 ? 'uyari' : ''}">
        <div class="etiket">Açık fatura bakiyesi</div><div class="deger">${cokPara(pbH, 'bakiye', 0)}</div>
        <div class="ipucu">fatura toplamı ${cokPara(pbH, 'toplam', 0)}</div>${usdNot(o.bakiye)}</div>
      <div class="olcum ${o.gecikmis > 0.005 ? 'kotu' : ''}">
        <div class="etiket">Vadesi geçmiş</div><div class="deger">${cokPara(pbH, 'gecikmis', 0)}</div>
        <div class="ipucu">${o.gecikmis > 0.005 ? 'belge ve vade için sağdaki listeye bakın' : 'vadesi geçen yok'}</div></div>
      <div class="olcum ${o.avans > 0.005 ? 'iyi tiklanir' : ''}" id="th-avans-kart" ${o.avans > 0.005 ? 'title="Hangi ödemeler olduğunu göster" style="cursor:pointer"' : ''}>
        <div class="etiket">Kullanılabilir avans</div><div class="deger">${cokPara(pbH, 'avans', 0)}</div>
        <div class="ipucu">${o.avans > 0.005 ? 'faturaya mahsup edilmemiş ödeme · ayrıntı için tıklayın' : 'avans yok'}</div></div>
      <div class="olcum ${o.net > 0.005 ? 'uyari' : 'iyi'}">
        <div class="etiket">Net bakiye</div><div class="deger">${cokPara(pbH, 'net_borc', 0)}</div>
        <div class="ipucu">tahsil edilen ${cokPara(pbH, 'odenen', 0)}</div>${usdNot(o.net)}</div>
    </div>

    <div class="izgara" style="grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);align-items:start">
      <div class="kart">
        <div class="kart-bas"><h2>Müşteri bakiyeleri</h2></div>
        <div class="kart-govde sıkı" id="th-musteriler"></div>
      </div>
      <div class="kart">
        <div class="kart-bas"><h2>Açık faturalar</h2>
          <div class="sag"><span class="etiket et-notr">${veri.belgeler.length} açık</span></div></div>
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
  const ak = kap.querySelector('#th-avans-kart');
  if (ak && o.avans > 0.005) ak.onclick = () => avansPenceresi();
}

/* Dağıtılmamış (avans) ödemeler: proformaya bağlanmamış kısım ve onaylanmamış
   teklife ayrılan pay. Kart toplamıyla aynı hesap: tutar - siparişe dağıtılan. */
function avansPenceresi() {
  const liste = veri.hareketler.filter((h) => h.tutar - h.dagitilan > 0.005);
  const toplam = {};
  liste.forEach((h) => { const pb = h.para_birimi || 'USD'; toplam[pb] = (toplam[pb] || 0) + (h.tutar - h.dagitilan); });
  const kapat = pencere({
    baslik: `Dağıtılmamış ödemeler · ${liste.length}`,
    genis: true,
    govde: `
      <div style="max-height:420px;overflow-y:auto"><table class="t">
        <thead><tr><th>Tarih</th><th>Müşteri</th><th>Yöntem / referans</th><th class="sag">Ödeme</th>
          <th class="sag">Dağıtılmamış</th><th>Durum</th></tr></thead>
        <tbody>${liste.map((h) => {
          const kalan = h.tutar - h.dagitilan;
          const bekleyen = h.dagitimlar.filter((d) => d.onay_bekliyor);
          const bekleyenT = bekleyen.reduce((a, d) => a + d.tutar, 0);
          return `<tr class="tiklanir" data-avm="${h.musteri_id ?? ''}" title="Cari ekstreyi aç">
            <td style="white-space:nowrap">${tarih(h.tarih)}</td>
            <td style="font-weight:550">${kacis(h.musteri_unvan || '(müşterisiz)')}</td>
            <td style="font-size:12px;color:var(--metin-2)">${kacis(h.yontem || '—')}${h.referans ? ` · <span class="mono">${kacis(h.referans)}</span>` : ''}</td>
            <td class="sag sayi">${para(h.tutar, h.para_birimi)}</td>
            <td class="sag sayi kalin" style="color:var(--mavi)">${para(kalan, h.para_birimi)}</td>
            <td style="font-size:11.5px">${bekleyen.map((d) => `<div><span class="mono">${kacis(d.teklif_no)}</span> ${para(d.tutar, h.para_birimi)}
                <span class="etiket et-mavi" style="font-size:9.5px;padding:1px 6px">onay bekliyor</span></div>`).join('')}
              ${kalan - bekleyenT > 0.005 ? `<div style="color:var(--metin-3)">${para(kalan - bekleyenT, h.para_birimi)} proformaya bağlanmadı</div>` : ''}</td>
          </tr>`;
        }).join('')}</tbody>
        <tfoot><tr style="font-weight:650"><td colspan="4">Toplam</td>
          <td class="sag sayi" style="color:var(--mavi)">${Object.entries(toplam).map(([pb, v]) => para(v, pb)).join(' · ')}</td><td></td></tr></tfoot>
      </table></div>
      <div class="yardim" style="margin-top:8px">Satıra tıklayınca müşterinin cari ekstresi açılır; ödemeyi oradan proformaya dağıtabilirsiniz.
        "Onay bekliyor" payı, teklif onaylanınca kendiliğinden siparişe geçer.</div>`,
    dugmeler: [{ ad: 'Kapat', sinif: 'dg-hayalet' }],
    acilis: (p) => p.querySelectorAll('[data-avm]').forEach((tr) => {
      tr.onclick = () => { if (!tr.dataset.avm) return; kapat(); git('tahsilat-cari', `${katman}:${tr.dataset.avm}`); };
    }),
  });
}

/* Vade etiketi. Gecikme varsa kırmızı gün sayısı, yoksa sade tarih. Vadesi
   henüz işlemeyen sipariş (vadeli satış ama mal çıkmamış) tire gösterir:
   olmayan bir tarih uydurulmaz. */
function vadeEtiketi(t) {
  if (!t.vade_tarihi) {
    return '<span style="color:var(--metin-3)" title="Mal sevk edilmedi; vade sevkiyatla başlar">—</span>';
  }
  if (t.gecikme_gun > 0) {
    // Kısa metin: bu sütun dar bir kartta duruyor, "gecikti" kelimesi satırı sardırıyordu
    return `<span class="etiket et-kirmizi" title="Vade ${tarih(t.vade_tarihi)} · ${t.gecikme_gun} gün gecikti">${t.gecikme_gun} gün</span>`;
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
      <th class="sag" data-s="toplam">Fatura${siraOk(thSira, 'toplam')}</th>
      <th class="sag" data-s="odenen">Tahsil${siraOk(thSira, 'odenen')}</th>
      <th class="sag" data-s="bakiye">Açık fatura${siraOk(thSira, 'bakiye')}</th>
      <th class="sag" data-s="avans">Avans${siraOk(thSira, 'avans')}</th>
      <th class="sag" data-s="net">Net${siraOk(thSira, 'net')}</th>
      <th></th></tr></thead>
    <tbody>${veri.musteriler.map((m) => `
      <tr class="tiklanir" data-cari="${m.musteri_id}" title="Cari ekstreyi ve ödeme girişini aç">
        <td style="font-weight:550">${kacis(m.unvan)}
          ${m.ulke ? `<span style="color:var(--metin-3);font-weight:400"> · ${kacis(m.ulke)}</span>` : ''}
          <div style="font-size:11px;color:var(--metin-3)">${m.fatura_sayisi || 0} fatura · ${m.teklif_sayisi || 0} sipariş</div></td>
        <td class="sag sayi">${cokPara(m.pb, 'toplam')}</td>
        <td class="sag sayi" style="color:var(--yesil)">${cokPara(m.pb, 'odenen')}</td>
        <td class="sag sayi kalin" style="color:${m.gecikme_gun > 0 ? 'var(--kirmizi)' : m.bakiye > 0.005 ? 'var(--amber)' : 'var(--yesil)'}">${cokPara(m.pb, 'bakiye')}
          ${m.gecikme_gun > 0 ? `<div style="font-size:10.5px;font-weight:400;color:var(--kirmizi)">${cokPara(m.pb, 'gecikmis')} · ${m.gecikme_gun} gün</div>` : ''}</td>
        <td class="sag sayi" style="color:${m.avans > 0.005 ? 'var(--mavi)' : 'var(--metin-3)'}">${cokPara(m.pb, 'avans')}</td>
        <td class="sag sayi kalin" style="color:${m.net > 0.005 ? 'var(--amber)' : m.net < -0.005 ? 'var(--mavi)' : 'var(--yesil)'}">${cokPara(m.pb, 'net_borc')}</td>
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
  // Vadesi geçenler başta: hangi belge, hangi vade, kaç gün
  const acik = veri.belgeler;
  if (!acik.length) { el.innerHTML = bosKutu('Açık fatura yok', 'Kesinleşmiş faturaların hepsi kapanmış.'); return; }
  el.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr><th>Belge</th><th>Müşteri</th><th>Tarih</th><th>Vade</th>
      <th class="sag">Tutar</th><th class="sag">Mahsup</th><th class="sag">Kalan</th><th></th></tr></thead>
    <tbody>${acik.map((t) => `
      <tr class="tiklanir" data-cari="${t.musteri_id}" title="Cari ekstreyi aç">
        <td class="mono kalin">${kacis(t.belge)}${t.tur === 'proforma' ? ' <span class="etiket et-notr" style="font-size:9.5px;padding:1px 6px">CI yok</span>' : ''}</td>
        <td style="font-size:12.5px">${kacis(t.musteri_unvan || '—')}</td>
        <td style="white-space:nowrap;color:var(--metin-2);font-size:12.5px">${tarih(t.tarih)}</td>
        <td style="white-space:nowrap;font-size:12px;${t.gecikme_gun > 0 ? 'color:var(--kirmizi)' : ''}">${tarih(t.vade_tarihi)}${t.gecikme_gun > 0 ? `<div>${t.gecikme_gun} gün</div>` : ''}</td>
        <td class="sag sayi">${para(t.tutar, t.para_birimi)}</td>
        <td class="sag sayi" style="color:var(--yesil)">${para(t.odenen, t.para_birimi)}</td>
        <td class="sag sayi kalin" style="color:${t.gecikme_gun > 0 ? 'var(--kirmizi)' : 'var(--amber)'}">${para(t.bakiye, t.para_birimi)}</td>
        <td class="sag" style="white-space:nowrap">${t.avans > 0.005 ? `<button class="dg dg-sade dg-k" data-kapat="${kacis(t.anahtar)}" data-m="${t.musteri_id}"
          title="Müşterinin ${para(t.avans, t.para_birimi)} avansından kapat">Avanstan kapat</button>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>`;
  el.querySelectorAll('[data-cari]').forEach((tr) => {
    tr.onclick = () => git('tahsilat-cari', `${katman}:${tr.dataset.cari}`);
  });
  el.querySelectorAll('[data-kapat]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      belgeAvanstanKapat({ katman, musteriId: b.dataset.m, anahtar: b.dataset.kapat,
        sonra: () => git('tahsilat') });
    };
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
    baslik: duzenle ? 'Tahsilatı düzenle' : 'Tahsilat gir',
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:16px;font-size:12.5px">
        <span class="ikon">◈</span>
        <div>Gelen tutarı birden fazla proformaya dağıtabilirsiniz;
        dağıtmadığınız kısım avans olarak kalır.</div>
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
/* Cari ekstre (ürün kararı, 26.11.2026): borç kesinleşmiş CI'dan doğar.
   Birleşik CI tek satırdır, bağlı siparişler ve paylar satıra tıklayınca
   açılır; tahsilat satırında mahsup bağlantıları ve kalan avans görünür.
   Proformalar ve taslak CI'lar "Sipariş takibi"ndedir, cari borca girmez.
   Filtre (tarih aralığı, para birimi) ekranı, PDF'i ve Excel'i birlikte
   belirler; üçü de sunucunun aynı cevabını kullanır. */
const cariFiltre = { bas: '', bit: '', pb: '' };

export async function tahsilatCari(kap, param) {
  const [k, mid] = String(param || '').includes(':') ? String(param).split(':') : [katman, param];
  const hesap = durum.kullanici.rol === 'ARACI' && k === 'ARACI' ? 'ARACI' : 'SIRKET';
  katman = hesap;
  const q = new URLSearchParams({ katman: hesap, musteri: String(Number(mid)) });
  for (const a of ['bas', 'bit', 'pb']) if (cariFiltre[a]) q.set(a, cariFiltre[a]);
  const v = await api('/api/tahsilat/cari?' + q);
  const m = v.musteri, o = v.ozet;
  const araci = hesap === 'ARACI';
  const pbO = o.para_birimleri || {};
  const dz = v.defter.ozet;

  const ozetKarti = (pb) => {
    const z = dz[pb];
    const gec = v.defter.gecikmeler.filter((x) => x.para_birimi === pb);
    const coklu = Object.keys(dz).length > 1;
    return `
    <div class="izgara iz-4">
      <div class="olcum ${z.acik_fatura > 0.005 ? 'uyari' : ''}"><div class="etiket">Açık fatura bakiyesi${coklu ? ' · ' + pb : ''}</div>
        <div class="deger">${para(z.acik_fatura, pb)}</div><div class="ipucu">${z.acik_belge} açık belge · fatura toplamı ${para(z.borc, pb)}</div></div>
      <div class="olcum ${z.gecikmis > 0.005 ? 'kotu' : ''}"><div class="etiket">Vadesi geçmiş</div>
        <div class="deger">${para(z.gecikmis, pb)}</div>
        <div class="ipucu">${gec.length ? gec.map((x) => `${kacis(x.belge)} · vade ${tarih(x.vade_tarihi)} · ${x.gecikme_gun} gün · ${para(x.kalan, pb)}`).join('<br>') : 'vadesi geçen belge yok'}</div></div>
      <div class="olcum ${z.avans > 0.005 ? 'iyi tiklanir' : ''}" ${z.avans > 0.005 ? `data-avans="${pb}" style="cursor:pointer" title="Avansın kaynağını ve dağıtımını göster"` : ''}>
        <div class="etiket">Kullanılabilir avans</div><div class="deger">${para(z.avans, pb)}</div>
        <div class="ipucu">${z.avans > 0.005 ? 'faturaya mahsup edilmemiş ödeme · dağıtmak için tıklayın' : 'avans yok'}</div></div>
      <div class="olcum ${z.net > 0.005 ? 'uyari' : z.net < -0.005 ? 'iyi' : ''}"><div class="etiket">Net bakiye</div>
        <div class="deger">${para(z.net, pb)}</div><div class="ipucu">tahsil edilen ${para(z.alacak, pb)} · ${z.net > 0.005 ? 'müşteri borçlu' : z.net < -0.005 ? 'müşteri lehine' : 'kapalı'}</div></div>
    </div>`;
  };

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
      <button class="dg dg-sade" id="cr-borc" title="Proformasız mahsup, hizmet bedeli: müşteri aleyhine kayıt">− Borç kaydı</button>
      <button class="dg dg-ana" id="cr-odeme-git">＋ Ödeme gir</button>
    </div>
  </div>
  <div class="icerik" style="display:flex;flex-direction:column;gap:16px">
    ${Object.keys(dz).length ? Object.keys(dz).map(ozetKarti).join('') : ''}
    ${netSeritleri(pbO)}

    <div class="kart"><div class="kart-govde" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;padding:12px 16px">
      <div class="alan" style="margin:0"><label>Başlangıç</label><input type="date" id="cr-bas" value="${kacis(cariFiltre.bas)}"></div>
      <div class="alan" style="margin:0"><label>Bitiş</label><input type="date" id="cr-bit" value="${kacis(cariFiltre.bit)}"></div>
      ${v.para_birimleri.length > 1 ? `<div class="alan" style="margin:0"><label>Para birimi</label><select id="cr-pb">
        <option value="">Tümü</option>${v.para_birimleri.map((p) => `<option ${cariFiltre.pb === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>` : ''}
      <button class="dg dg-sade" id="cr-suz">Uygula</button>
      ${cariFiltre.bas || cariFiltre.bit || cariFiltre.pb ? '<button class="dg dg-hayalet" id="cr-temizle">Filtreyi kaldır</button>' : ''}
      <div style="margin-left:auto;display:flex;gap:8px">
        <button class="dg dg-sade" id="cr-pdf">PDF indir</button>
        <button class="dg dg-sade" id="cr-xlsx">Excel indir (.xlsx)</button>
      </div>
    </div></div>

    <div id="cr-ekstre" style="display:flex;flex-direction:column;gap:16px"></div>
    ${takipKarti(v.defter.takip)}

    <div class="kart" id="cr-odeme">
      <div class="kart-bas"><h2>Ödeme gir</h2></div>
      <div class="kart-govde" id="cr-odeme-govde"></div>
    </div>
  </div>`;

  const yenile = () => tahsilatCari(kap, `${hesap}:${m.id}`);
  const gAnahtar = 'bsp_cari_gorunum_' + durum.kullanici.kod;
  let g = { sira: 'eski', tur: 'hepsi' };
  try { g = { ...g, ...JSON.parse(localStorage.getItem(gAnahtar) || '{}') }; } catch { /* varsayılan */ }
  const ekstreCiz = () => {
    const kutu = kap.querySelector('#cr-ekstre');
    kutu.innerHTML = v.ekstreler.length ? v.ekstreler.map((e) => ekstreKarti(e, v.ekstreler.length > 1, g)).join('')
      : `<div class="kart"><div class="kart-govde">${bosKutu('Hareket yok', 'Bu hesapta kesinleşmiş fatura ya da ödeme yok.')}</div></div>`;
    kutu.querySelectorAll('[data-gsira],[data-gtur]').forEach((b) => {
      b.onclick = () => {
        if (b.dataset.gsira) g.sira = b.dataset.gsira; else g.tur = b.dataset.gtur;
        try { localStorage.setItem(gAnahtar, JSON.stringify(g)); } catch { /* depolama kapalı */ }
        ekstreCiz();
      };
    });
    // Satıra tıklayınca detay (paylar, mahsup bağlantıları) açılır
    kutu.querySelectorAll('[data-ac]').forEach((tr) => {
      tr.onclick = () => { const det = kutu.querySelector(`[data-detay="${tr.dataset.ac}"]`); if (det) det.hidden = !det.hidden; };
    });
    kutu.querySelectorAll('[data-sv]').forEach((a) => { a.onclick = (ev) => { ev.stopPropagation(); git('sevkiyat-detay', a.dataset.sv); }; });
    kutu.querySelectorAll('[data-tid]').forEach((a) => { a.onclick = (ev) => { ev.stopPropagation(); git('teklif-detay', a.dataset.tid); }; });
    kutu.querySelectorAll('[data-thd]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const h = v.tahsilatlar.find((x) => x.id === Number(b.dataset.thd));
        tahsilatFormu(h, yenile, hesap);
      };
    });
    kutu.querySelectorAll('[data-kapat]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        belgeAvanstanKapat({ katman: hesap, musteriId: m.id, anahtar: b.dataset.kapat, sonra: yenile });
      };
    });
    kutu.querySelectorAll('[data-ths]').forEach((b) => {
      b.onclick = async (ev) => {
        ev.stopPropagation();
        if (!await onay('Bu ödeme kaydı ve dağıtımı silinecek.')) return;
        await api('/api/tahsilat/' + b.dataset.ths, { method: 'DELETE' });
        bildir('Ödeme silindi'); yenile();
      };
    });
  };
  ekstreCiz();
  kap.querySelectorAll('#cr-takip [data-sv]').forEach((a) => { a.onclick = () => git('sevkiyat-detay', a.dataset.sv); });
  kap.querySelectorAll('#cr-takip [data-tid]').forEach((a) => { a.onclick = () => git('teklif-detay', a.dataset.tid); });

  const filtreOku = () => {
    cariFiltre.bas = kap.querySelector('#cr-bas').value || '';
    cariFiltre.bit = kap.querySelector('#cr-bit').value || '';
    const pbS = kap.querySelector('#cr-pb'); cariFiltre.pb = pbS ? pbS.value : '';
  };
  kap.querySelector('#cr-suz').onclick = () => { filtreOku(); yenile(); };
  { const b = kap.querySelector('#cr-temizle'); if (b) b.onclick = () => { cariFiltre.bas = cariFiltre.bit = cariFiltre.pb = ''; yenile(); }; }
  const sirket = () => durum.sirketler.find((x) => x.id === v.sirket_id) || durum.sirketler[0];
  kap.querySelector('#cr-pdf').onclick = () => cariEkstrePdf(v, sirket());
  kap.querySelector('#cr-xlsx').onclick = () => cariEkstreExcel(v);

  kap.querySelector('#cr-geri').onclick = () => git('tahsilat');
  kap.querySelector('#cr-kart').onclick = () => git('musteri-detay', m.id);
  kap.querySelectorAll('[data-avans]').forEach((b) => {
    b.onclick = () => avansDagitPenceresi({ katman: hesap, musteriId: m.id, sonra: yenile });
  });
  kap.querySelector('#cr-odeme-git').onclick = () => {
    kap.querySelector('#cr-odeme').scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => kap.querySelector('#od-tutar')?.focus(), 350);
  };
  kap.querySelector('#cr-borc').onclick = () => borcKaydiPenceresi(hesap, m, yenile);
  const ck = kap.querySelector('#cr-katman');
  if (ck) ck.querySelectorAll('button').forEach((b) => { b.onclick = () => tahsilatCari(kap, `${b.dataset.k}:${m.id}`); });
  odemeAlani(kap.querySelector('#cr-odeme-govde'), { hesap, musteri: m, sonra: yenile });
}

function ekstreKarti(e, coklu, g = { sira: 'eski', tur: 'hepsi' }) {
  const pf = (x) => para(x, e.para_birimi);
  let satirlar = e.satirlar.filter((r) => g.tur === 'hepsi' || (g.tur === 'odeme' ? r.tur === 'tahsilat' : r.tur !== 'tahsilat'));
  if (g.sira === 'yeni') satirlar = [...satirlar].reverse();
  const suzulu = g.tur !== 'hepsi';
  const dugme = (ad, deger, secili, alan) => `<button class="${secili ? 'aktif' : ''}" data-${alan}="${deger}">${ad}</button>`;
  const renk = (b) => (b > 0.005 ? 'var(--amber)' : b < -0.005 ? 'var(--mavi)' : 'var(--yesil)');
  const satirHtml = (r) => {
    const m = cariSatirMetni(r, e.para_birimi);
    const tah = r.tur === 'tahsilat';
    const belge = r.tur === 'fatura'
      ? `<a href="#" data-sv="${r.sevkiyat_id}" class="mono kalin">${kacis(r.belge)}</a>${r.paylar.length > 1 ? ' <span class="etiket et-mor" style="font-size:9.5px;padding:1px 6px">birleşik</span>' : ''}`
      : r.tur === 'proforma' ? `<a href="#" data-tid="${r.teklif_id}" class="mono kalin">${kacis(r.belge)}</a> <span class="etiket et-notr" style="font-size:9.5px;padding:1px 6px">CI yok</span>`
      : tah ? `Ödeme${r.referans ? ` <span class="mono" style="color:var(--metin-3)">${kacis(r.referans)}</span>` : ''}`
      : `Borç kaydı${r.belge && r.belge !== 'Borç kaydı' ? ` <span class="mono" style="color:var(--metin-3)">${kacis(r.belge)}</span>` : ''}`;
    return `
      <tr class="tiklanir" data-ac="${r.anahtar}" style="${tah ? 'background:color-mix(in srgb,var(--yesil) 4%,transparent)' : ''}">
        <td style="white-space:nowrap">${tarih(r.tarih)}</td>
        <td>${belge}</td>
        <td style="font-size:12.5px;color:var(--metin-2)">${kacis(m.baslik)}
          ${!tah && r.kalan > 0.005 ? `<div style="font-size:11px;color:${r.gecikme_gun > 0 ? 'var(--kirmizi)' : 'var(--metin-3)'}">açık ${pf(r.kalan)} · vade ${tarih(r.vade_tarihi)}${r.gecikme_gun > 0 ? ' · ' + r.gecikme_gun + ' gün' : ''}</div>` : ''}
          ${tah && r.avans > 0.005 ? `<div style="font-size:11px;color:var(--mavi)">${pf(r.avans)} avans</div>` : ''}</td>
        <td class="sag sayi">${r.borc ? pf(r.borc) : ''}</td>
        <td class="sag sayi" style="color:var(--yesil)">${r.alacak ? pf(r.alacak) : ''}</td>
        <td class="sag sayi kalin" style="color:${renk(r.bakiye)}">${pf(r.bakiye)}</td>
        <td class="sag" style="white-space:nowrap">${tah ? `<button class="dg dg-hayalet dg-k" data-thd="${r.tahsilat_id}">Düzenle</button>
          <button data-ths="${r.tahsilat_id}" style="color:var(--kirmizi);opacity:.5;padding:0 4px" title="Sil">✕</button>`
          : r.tur === 'borc' ? `<button data-ths="${r.tahsilat_id}" style="color:var(--kirmizi);opacity:.5;padding:0 4px" title="Sil">✕</button>`
          : r.kalan > 0.005 && e.avans > 0.005 ? `<button class="dg dg-sade dg-k" data-kapat="${kacis(r.anahtar)}" title="Dağıtılmamış avanstan kapat">Avanstan kapat</button> ▾` : '▾'}</td>
      </tr>
      <tr data-detay="${r.anahtar}" hidden><td></td><td colspan="6" style="font-size:12px;color:var(--metin-2);padding-top:0">
        ${m.detay.map((x) => `<div>${kacis(x)}</div>`).join('')}</td></tr>`;
  };
  return `
  <div class="kart">
    <div class="kart-bas"><h2>Cari hareketler${coklu ? ' · ' + kacis(e.para_birimi) : ''}</h2>
      <div class="sag" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <div class="bolumlu">${dugme('Tümü', 'hepsi', g.tur === 'hepsi', 'gtur')}${dugme('Ödemeler', 'odeme', g.tur === 'odeme', 'gtur')}${dugme('Faturalar', 'fatura', g.tur === 'fatura' || g.tur === 'proforma', 'gtur')}</div>
        <div class="bolumlu">${dugme('Eski → yeni', 'eski', g.sira !== 'yeni', 'gsira')}${dugme('Yeni → eski', 'yeni', g.sira === 'yeni', 'gsira')}</div>
        <span class="etiket et-notr">${satirlar.length}${suzulu ? ' / ' + e.satirlar.length : ''} hareket</span></div></div>
    <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t">
      <thead><tr><th style="width:96px">Tarih</th><th>Belge</th><th>Açıklama</th>
        <th class="sag">Borç</th><th class="sag">Alacak</th><th class="sag">Bakiye</th><th style="width:70px"></th></tr></thead>
      <tbody>
        ${Math.abs(e.devir) > 0.005 ? `<tr style="font-style:italic"><td></td><td colspan="4">Devir (dönem öncesi bakiye)</td>
          <td class="sag sayi kalin" style="color:${renk(e.devir)}">${pf(e.devir)}</td><td></td></tr>` : ''}
        ${satirlar.length ? satirlar.map(satirHtml).join('') : `<tr><td colspan="7" style="text-align:center;color:var(--metin-3);padding:18px">Bu seçimde hareket yok</td></tr>`}</tbody>
      <tfoot><tr style="font-weight:650">
        <td colspan="3">${suzulu ? 'Gösterilenler · kapanış hesabın tamamı' : 'Dönem toplamı · kapanış bakiyesi'}</td>
        <td class="sag sayi">${pf(e.borc)}</td>
        <td class="sag sayi" style="color:var(--yesil)">${pf(e.alacak)}</td>
        <td class="sag sayi" style="color:${renk(e.kapanis)}">${pf(e.kapanis)}</td><td></td>
      </tr></tfoot>
    </table></div>
    <div class="yardim" style="padding:8px 14px">Borç kesinleşmiş Commercial Invoice'tan doğar. Satıra tıklayınca bağlı siparişler, paylar ve mahsup bağlantıları açılır. Bakiye: artı müşteri borçlu, eksi müşteri lehine.</div>
    </div>
  </div>`;
}

/** Sipariş takibi: faturalanmamış sipariş, fatura öncesi ödeme, peşin talep, taslak CI. Cari borca girmez. */
function takipKarti(takip) {
  if (!takip.length) return '';
  return `
  <div class="kart" id="cr-takip">
    <div class="kart-bas"><h2>Sipariş takibi</h2><div class="sag"><span class="etiket et-notr">cari borca girmez</span></div></div>
    <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t">
      <thead><tr><th>Sipariş</th><th>Durum</th><th class="sag">Sipariş tutarı</th><th class="sag">Faturalanan</th>
        <th class="sag">Faturalanmamış</th><th class="sag">Fatura öncesi ödeme</th><th class="sag">Peşin ödeme talebi</th><th>Taslak CI</th></tr></thead>
      <tbody>${takip.map((t) => `<tr>
        <td><a href="#" data-tid="${t.teklif_id}" class="mono kalin">${kacis(t.teklif_no)}</a></td>
        <td style="font-size:12px">${kacis(t.durum)}<div style="color:var(--metin-3)">${kacis(t.odeme_kosulu || '')}</div></td>
        <td class="sag sayi">${para(t.tutar, t.para_birimi)}</td>
        <td class="sag sayi">${para(t.faturalanan, t.para_birimi)}</td>
        <td class="sag sayi">${para(t.faturalanmamis, t.para_birimi)}</td>
        <td class="sag sayi" style="color:var(--mavi)">${t.pesin_odenen > 0.005 ? para(t.pesin_odenen, t.para_birimi) : '—'}</td>
        <td class="sag sayi kalin" style="color:${t.pesin_talep > 0.005 ? 'var(--amber)' : 'var(--metin-3)'}">${t.pesin_talep > 0.005 ? para(t.pesin_talep, t.para_birimi) : '—'}</td>
        <td style="font-size:12px">${t.taslaklar.length ? t.taslaklar.map((x) => `<a href="#" data-sv="${x.sevkiyat_id}" class="mono">${kacis(x.sevkiyat_no)}</a> ${kacis(x.durum)}${x.tutar != null ? ' · ' + para(x.tutar, t.para_birimi) : ''}`).join('<br>') : '—'}</td>
      </tr>`).join('')}</tbody></table></div>
    <div class="yardim" style="padding:8px 14px">Peşin ödeme talebi: peşin koşullu siparişin henüz faturalanmamış kısmından, fatura öncesi ödenmemiş tutar. Taslak CI kesinleşince cari borca geçer.</div></div>
  </div>`;
}

/** Müşteri aleyhine kayıt: proformaya bağlı olmayan mahsup ya da hizmet bedeli.
 *  Eksi tahsilat olarak saklanır; ekstrede borç sütununa düşer, avansı azaltır. */
function borcKaydiPenceresi(hesap, musteri, sonra) {
  pencere({
    baslik: 'Borç kaydı · ' + musteri.unvan,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:14px"><span class="ikon">ⓘ</span>
        <div>Müşteri aleyhine kayıt. Proformaya bağlanmaz; müşterinin lehine görünen tutarı düşürür,
        ekstrede borç olarak görünür.</div></div>
      <div class="izgara iz-3">
        <div class="alan"><label>Tarih</label><input id="bk-tarih" type="date" value="${bugun()}"></div>
        <div class="alan"><label>Tutar *</label>
          <div style="display:flex;gap:6px">
            <select id="bk-pb" style="width:78px">${['USD', 'EUR'].map((x) => `<option ${x === (musteri.para_birimi || 'USD') ? 'selected' : ''}>${x}</option>`).join('')}</select>
            <input id="bk-tutar" type="number" step="0.01" min="0" placeholder="0.00"></div></div>
        <div class="alan"><label>Neden</label>
          <select id="bk-neden">${['Mahsup', 'Hizmet bedeli', 'Diğer'].map((x) => `<option>${x}</option>`).join('')}</select></div>
      </div>
      <div class="alan" style="margin-top:10px"><label>Açıklama * (ekstrede görünür)</label>
        <input id="bk-aciklama" placeholder="Örnek: başka aracıya ödenen tutarın mahsubu"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Borç kaydını gir', sinif: 'dg-ana', tik: async () => {
        const tutar = Number(document.getElementById('bk-tutar').value) || 0;
        const aciklama = document.getElementById('bk-aciklama').value.trim();
        if (!(tutar > 0)) { bildir('Tutarı girin', 'hata'); return false; }
        if (!aciklama) { bildir('Açıklama yazın', 'hata'); return false; }
        try {
          await api('/api/tahsilat', { govde: {
            katman: hesap, musteri_id: musteri.id, tutar: -tutar, para_birimi: document.getElementById('bk-pb').value,
            tarih: document.getElementById('bk-tarih').value, yontem: document.getElementById('bk-neden').value, aciklama } });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        bildir(`${para(tutar, document.getElementById('bk-pb').value)} borç kaydı girildi`, 'basari');
        sonra && sonra();
      } },
    ],
  });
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
