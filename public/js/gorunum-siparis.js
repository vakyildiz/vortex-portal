/* Vortex — Siparişler
 *
 * Onaylanan teklif siparişe döner. Bu ekran siparişin baştan sona nerede
 * olduğunu tek satırda gösterir: tedarik, sevkiyat, tahsilat.
 *
 * Aşama ve renk VERİDEN hesaplanır, kimse elle işaretlemez. Böylece ekrandaki
 * renk bir hafta sonra da gerçeği söyler.
 */
import { durum, api, usd, para, sayi, tarih, kacis, yuzde, bildir, pencere, gecikmeli, hazirlayanRozeti } from './cekirdek.js';
import { excelTablo, raporUstBilgi } from './cikti.js';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';

const ASAMA = {
  yeni:      { ad: 'Yeni sipariş', ipucu: 'tedarike aktarılmadı' },
  tedarikte: { ad: 'Tedarikte',    ipucu: 'toplanıyor' },
  hazir:     { ad: 'Sevke hazır',  ipucu: 'mal tamam, gönderi bekliyor' },
  kismi:     { ad: 'Kısmi sevk',   ipucu: 'bir kısmı gitti' },
  sevk:      { ad: 'Sevk edildi',  ipucu: 'tamamı gönderildi' },
  kapandi:   { ad: 'Kapandı',      ipucu: 'tahsil edildi' },
};
const SIRA = ['yeni', 'tedarikte', 'hazir', 'kismi', 'sevk', 'kapandi'];

/* Sipariş durumları: teklif ekranındaki gibi yukarıdan seçilir. Aşama
   şeridi ise fiili duruma (tedarik, sevk) göre süzer. İkisi birlikte
   çalışır: "Onaylandı" + "Sevke hazır" gibi. */
const SIPARIS_DURUMLARI = ['Onaylandı', 'Kısmi Sevk', 'Sevk Edildi', 'Tahsil Edildi', 'Kapandı'];

// Katman ilk açılışta role göre seçilir: aracı kullanıcısı önce aracı siparişlerini görür
let S = [], suzgec = '', spKatman = null, spDurum = '', spArama = '';
let siralama = { alan: 'siparis_tarihi', yon: -1 };

export async function siparisListesi(kap) {
  if (!spKatman) spKatman = durum.kullanici.rol === 'ARACI' ? 'ARACI' : 'SIRKET';
  const rol = durum.kullanici.rol;
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Siparişler</h1><div class="alt" id="sp-alt">—</div></div>
    <div class="sag">
      <div class="arama-sar" style="min-width:210px"><input id="sp-ara" placeholder="Sipariş no veya müşteri…"></div>
      <select id="sp-durum" style="padding:8px 11px;border:1px solid var(--cizgi);border-radius:9px;background:var(--yuzey);font-size:13px">
        <option value="">Tüm durumlar</option>
        ${SIPARIS_DURUMLARI.map((d) => `<option ${d === spDurum ? 'selected' : ''}>${d}</option>`).join('')}
      </select>
      <button class="dg dg-sade" id="sp-excel-m" title="Ürün, etken madde, menşe, adet ve satış bedeli. Maliyet yok.">Excel · müşteri</button>
      <button class="dg dg-sade" id="sp-excel">Excel · detaylı</button>
      ${rol === 'ARACI' ? `
        <div class="katman-secici">
          <button data-katman="SIRKET" class="${spKatman === 'SIRKET' ? 'aktif' : ''}">Şirket</button>
          <button data-katman="ARACI" class="${spKatman === 'ARACI' ? 'aktif' : ''}">Aracı</button>
        </div>` : ''}
    </div>
  </div>
  <div class="icerik">
    <div id="sp-asamalar" class="asama-serit"></div>
    <div class="kart" style="margin-top:16px">
      <div class="kart-govde sıkı"><div class="tablo-sar" id="sp-tablo"></div></div>
    </div>
  </div>`;

  kap.querySelector('#sp-durum').onchange = (e) => { spDurum = e.target.value; asamaSerit(); ciz(); };
  kap.querySelector('#sp-ara').oninput = gecikmeli((e) => {
    spArama = e.target.value.trim().toLocaleLowerCase('tr-TR');
    asamaSerit(); ciz();
  }, 220);

  kap.querySelector('#sp-excel').onclick = () => siparisExcel(true);
  kap.querySelector('#sp-excel-m').onclick = () => siparisExcel(false);

  kap.querySelectorAll('[data-katman]').forEach((b) => {
    b.onclick = () => { spKatman = b.dataset.katman; siparisListesi(kap); };
  });

  const tablo = kap.querySelector('#sp-tablo');
  tablo.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
  S = await api('/api/siparis?katman=' + spKatman);
  asamaSerit();
  ciz();
}


/* Durum ve arama süzgeci. Aşama şeridi bunun üzerine biner, böylece
   şeritteki sayılar seçili durumu yansıtır. */
function temelSuzgec() {
  return S.filter((x) => {
    if (spDurum && x.durum !== spDurum) return false;
    if (spArama) {
      const metin = `${x.teklif_no} ${x.musteri_unvan || ''} ${x.sirket_kod || ''}`
        .toLocaleLowerCase('tr-TR');
      if (!metin.includes(spArama)) return false;
    }
    return true;
  });
}

function asamaSerit() {
  const kap = document.getElementById('sp-asamalar');
  if (!kap) return;
  const temel = temelSuzgec();
  const say = {};
  for (const x of temel) say[x.asama] = (say[x.asama] || 0) + 1;
  const tutar = {};
  // Aşama toplamları USD karşılığıdır (EUR sipariş paritesiyle)
  for (const x of temel) tutar[x.asama] = (tutar[x.asama] || 0) + x.tutar * (x.usd_paritesi || 1);

  kap.innerHTML = SIRA.map((a) => `
    <button class="asama-kutu as-${a} ${suzgec === a ? 'secili' : ''}" data-asama="${a}">
      <span class="nokta"></span>
      <span class="ad">${ASAMA[a].ad}</span>
      <span class="adet">${say[a] || 0}</span>
      <span class="tutar">${tutar[a] ? usd(tutar[a], 0) : '—'}</span>
    </button>`).join('');

  kap.querySelectorAll('[data-asama]').forEach((b) => {
    b.onclick = () => {
      suzgec = suzgec === b.dataset.asama ? '' : b.dataset.asama;
      asamaSerit(); ciz();
    };
  });
}

const OK = (alan) => siralama.alan === alan ? (siralama.yon > 0 ? ' ↑' : ' ↓') : ' ⇅';

function ciz() {
  const kap = document.getElementById('sp-tablo');
  if (!kap) return;
  const temel = temelSuzgec();
  let liste = suzgec ? temel.filter((x) => x.asama === suzgec) : temel.slice();

  const { alan, yon } = siralama;
  liste.sort((a, b) => {
    let x = a[alan], y = b[alan];
    if (alan === 'asama') { x = SIRA.indexOf(a.asama); y = SIRA.indexOf(b.asama); }
    if (typeof x === 'string' || typeof y === 'string') {
      return String(x ?? '').localeCompare(String(y ?? ''), 'tr') * yon;
    }
    return ((Number(x) || 0) - (Number(y) || 0)) * yon;
  });

  const suzgecler = [
    spDurum ? `durum: ${spDurum}` : null,
    suzgec ? `aşama: ${ASAMA[suzgec].ad}` : null,
    spArama ? `arama: ${spArama}` : null,
  ].filter(Boolean);
  document.getElementById('sp-alt').textContent = S.length
    ? `${liste.length}${liste.length !== S.length ? ' / ' + S.length : ''} sipariş · `
      + usd(liste.reduce((a, x) => a + x.tutar * (x.usd_paritesi || 1), 0), 0)
      + (suzgecler.length ? ' · ' + suzgecler.join(' · ') : '')
    : 'Sipariş yok';

  if (!liste.length) {
    kap.innerHTML = bosKutu('Sipariş bulunamadı',
      suzgecler.length
        ? 'Süzgeçleri değiştirmeyi deneyin. Aşama süzgecini kaldırmak için üstteki kutuya tekrar tıklayın.'
        : 'Teklif onaylandığında burada görünür.');
    return;
  }

  kap.innerHTML = `<table class="t t-siparis">
    <thead><tr>
      <th style="width:6px"></th>
      <th class="sirala" data-s="teklif_no">Sipariş${OK('teklif_no')}</th>
      <th class="sirala" data-s="musteri_unvan">Müşteri${OK('musteri_unvan')}</th>
      <th class="sirala" data-s="sirket_kod">Şirket${OK('sirket_kod')}</th>
      <th class="sirala" data-s="siparis_tarihi">Tarih${OK('siparis_tarihi')}</th>
      <th class="sirala" data-s="asama">Aşama${OK('asama')}</th>
      <th style="width:130px">Tedarik</th>
      <th style="width:130px">Sevkiyat</th>
      <th class="sag sirala" data-s="tutar" style="width:110px">Tutar${OK('tutar')}</th>
      <th class="sag sirala" data-s="bakiye" style="width:110px">Bakiye${OK('bakiye')}</th>
      <th class="orta" style="width:118px">Tedarik</th>
    </tr></thead>
    <tbody>${liste.map((x) => `
      <tr class="tiklanir sp-satir as-${x.asama}" data-id="${x.id}">
        <td class="serit"></td>
        <td class="mono kalin">${kacis(x.teklif_no)}${hazirlayanRozeti(x.hazirlayan)}${
          x.revizyon_no > 0 ? `<span class="rvz" title="Sipariş sonrası ${x.revizyon_no} kez değişti">RVZ${x.revizyon_no}</span>` : ''}${
          x.kontrol_bekleyen ? ` <span class="etiket et-amber" style="font-size:9.5px;padding:1px 6px" title="Şirket siparişi değişti, fiyatları kontrol et">kontrol</span>` : ''}
          <div class="alt-bilgi">${x.kalem_sayisi} kalem · ${sayi(x.gerekli)} adet${x.fazla > 0
            ? ` <span title="Sipariş adedini aşan gönderim; aynı birim fiyatla faturalanır. Tedarik ihtiyacı ${sayi(x.gerekli - x.fazla)} adettir.">(${sayi(x.fazla)} fazla gönderim)</span>` : ''}</div></td>
        <td>${kacis(x.musteri_unvan || '—')}${x.musteri_ulke
          ? `<div class="alt-bilgi">${kacis(x.musteri_ulke)}</div>` : ''}</td>
        <td><span class="etiket et-notr" style="color:${kacis(x.sirket_renk)}">${kacis(x.sirket_kod)}</span></td>
        <td style="white-space:nowrap">${tarih(x.siparis_tarihi)}
          <div class="alt-bilgi">${x.gun} gün önce</div></td>
        <td><span class="asama-rozet as-${x.asama}">${ASAMA[x.asama].ad}</span>
          <div class="alt-bilgi">${ASAMA[x.asama].ipucu}</div></td>
        <td>${cubuk(x.tedarik_orani, sayi(x.tedarik) + ' / ' + sayi(x.gerekli))}</td>
        <td>${cubuk(x.sevk_orani, sayi(x.sevk) + ' / ' + sayi(x.gerekli))}${x.paketlenen > 0
          ? `<div class="alt-bilgi" style="color:var(--mavi)" title="Gönderi Hazırlanıyor: paketlendi, depodan çıkmadı">${sayi(x.paketlenen)} paketlendi</div>` : ''}</td>
        <td class="sag sayi kalin">${para(x.tutar, x.para_birimi)}</td>
        <td class="sag sayi" style="color:${x.gecikme_gun > 0 ? 'var(--kirmizi)' : x.bakiye > 0.01 ? 'var(--amber)' : 'var(--yesil)'}"
          title="${x.vade_tarihi ? 'Vade ' + tarih(x.vade_tarihi) : 'Vade sevkiyatla başlar'}">${para(x.bakiye, x.para_birimi)}${
          x.gecikme_gun > 0 ? `<div style="font-size:10.5px;font-weight:400">${x.gecikme_gun} gün gecikti</div>` : ''}</td>
        <td class="orta">${x.tedarik_sirketten
          ? (x.tedarike_aktarim
            ? `<span class="alt-bilgi" title="Tedarik şirket siparişinde yürüyor (${kacis(x.sirket_teklif_no || '')}), ${kacis(x.tedarike_aktaran || '')} aktardı">↓ ${tarih(x.tedarike_aktarim)} · şirket</span>`
            : `<span class="alt-bilgi" title="Tedarik şirket tarafında aktarılır">şirket aktarmadı</span>`)
          : x.asama === 'yeni'
            ? `<button class="dg dg-sade dg-k" data-aktar="${x.id}" title="Bu siparişi tedarik ekibine devret">Tedarike aktar</button>`
            : (x.tedarike_aktarim
              ? `<span class="alt-bilgi" title="${kacis(x.tedarike_aktaran || '')} aktardı">↓ ${tarih(x.tedarike_aktarim)}</span>`
              : '')}</td>
      </tr>`).join('')}</tbody>
  </table>`;

  kap.querySelectorAll('[data-s]').forEach((th) => {
    th.onclick = () => {
      const a = th.dataset.s;
      siralama = { alan: a, yon: siralama.alan === a ? -siralama.yon : 1 };
      ciz();
    };
  });
  kap.querySelectorAll('[data-aktar]').forEach((b) => {
    b.onclick = (e) => { e.stopPropagation(); tedarikeAktar(Number(b.dataset.aktar)); };
  });
  kap.querySelectorAll('[data-id]').forEach((tr) => {
    tr.onclick = () => git('teklif-detay', tr.dataset.id);
  });
}

const cubuk = (oran, yazi) => {
  const o = Math.max(0, Math.min(Number(oran) || 0, 100));
  return `<div class="ilerleme" title="${yuzde(o, 0)}">
    <div class="ilerleme-dolu" style="width:${o}%"></div>
    <span class="ilerleme-yazi">${kacis(yazi)}</span></div>`;
};

/**
 * Siparişi tedarik ekibine devreder. Devir teslim açık bir hamledir:
 * kim bıraktı, ne zaman bıraktı kayda geçer ve sipariş ancak bundan sonra
 * Tedarik panelinde görünür. Personel de aynı ekranda atanır, çünkü
 * "tedarike verdim ama kime" sorusu sonra sorulmasın.
 */
async function tedarikeAktar(id) {
  const sip = S.find((x) => x.id === id);
  if (!sip) return;

  let personel = [];
  try { personel = (await api('/api/personel')).liste.filter((u) => ['TEDARIK', 'OFIS'].includes(u.rol) && u.aktif); }
  catch { /* personel okunamadıysa atamasız devam */ }

  const onayli = await new Promise((coz) => {
    let sonuc = null;
    pencere({
      baslik: 'Tedarike aktar · ' + sip.teklif_no,
      govde: `
        <div class="uyari-serit bilgi" style="margin-bottom:14px">
          <span class="ikon">ⓘ</span>
          <div>Bu sipariş tedarik ekibine devredilecek ve <b>Tedarik panelinde</b>
          görünmeye başlayacak. Devir tarihi ve kimin aktardığı kayda geçer.</div>
        </div>
        <div class="fark-listesi" style="margin-bottom:14px">
          <div class="fark-satir">${kacis(sip.musteri_unvan || '—')} · ${sip.kalem_sayisi} kalem · ${sayi(sip.gerekli)} adet</div>
          <div class="fark-satir">Sipariş tarihi ${tarih(sip.siparis_tarihi)} · ${sip.gun} gün önce</div>
        </div>
        ${personel.length ? `
          <div class="alan">
            <label>Kime atansın (isteğe bağlı)</label>
            <div class="secim-kutu">
              ${personel.map((u) => `<label class="secim">
                <input type="checkbox" data-p="${u.id}"> ${kacis(u.ad)}
                <span style="color:var(--metin-3)">· ${kacis(u.kod)}</span></label>`).join('')}
            </div>
            <span class="yardim">Atanmazsa sipariş panelde görünür ama kimseye açılmaz.</span>
          </div>`
        : `<div class="yardim">Tanımlı tedarik personeli yok. Sipariş yine de aktarılır;
            personeli sonra Tedarik ekranından atayabilirsiniz.</div>`}`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        // Seçim pencere kapanmadan okunur; kapanışta içerik silindiği için atama boş gidiyordu (ORN-2026-0085)
        { ad: 'Tedarike aktar', sinif: 'dg-ana', tik: () => {
          sonuc = [...document.querySelectorAll('#ortu [data-p]:checked')].map((el) => Number(el.dataset.p));
          return true;
        } },
      ],
      kapanista: () => coz(sonuc),
    });
  });
  if (onayli === null) return;

  try {
    const c = await api('/api/siparis/' + id + '/tedarike-aktar',
      { method: 'POST', govde: { kullanici_id: onayli } });
    bildir(sip.teklif_no + ' tedarike aktarıldı'
      + (c.atananlar && c.atananlar.length ? ' · ' + c.atananlar.join(', ') : ''), 'basari');
    S = await api('/api/siparis?katman=' + spKatman);
    asamaSerit(); ciz();
  } catch (e) { bildir(e.message, 'hata'); }
}

/**
 * Sipariş listesi raporu.
 *
 * Detaylı: maliyet, kâr, marj ve aşama bilgisiyle; İÇ KULLANIM.
 * Müşteri: yalnız ürün, etken madde, menşe, adet ve satış bedeli.
 * İki dosya ayrıdır; tek dosyada iki sayfa tutulsa müşteriye gönderilen
 * dosyanın ikinci sayfasında maliyet giderdi.
 */
async function siparisExcel(detayli) {
  const temel = temelSuzgec();
  const liste = suzgec ? temel.filter((x) => x.asama === suzgec) : temel;
  if (!liste.length) { bildir('Dışa aktarılacak sipariş yok', 'hata'); return; }

  const bugun = new Date().toISOString().slice(0, 10);
  const ust = raporUstBilgi(detayli ? 'SİPARİŞ RAPORU — İÇ KULLANIM' : 'SİPARİŞ LİSTESİ', [
    ['Katman', spKatman === 'ARACI' ? 'Aracı' : 'Şirket'],
    ['Durum süzgeci', spDurum || 'tümü'],
    ['Aşama süzgeci', suzgec ? ASAMA[suzgec].ad : 'tümü'],
    ['Sipariş sayısı', liste.length],
  ]);

  if (!detayli) {
    /* Müşteri sayfası kalem kalem: her siparişin ürünleri, adedi ve
       satış bedeli. Maliyet, marj, aşama ve tedarik bilgisi YOKTUR. */
    const satirlar = [];
    for (const x of liste) {
      let d = null;
      try { d = await api('/api/teklif/' + x.id); } catch { continue; }
      const h = d.hesap && d.hesap.satirlar ? d.hesap.satirlar : [];
      d.satirlar.forEach((r, i) => {
        const c = h[i] || {};
        const fiyat = Number(c.birimFiyatUSD || r.elle_fiyat_usd || 0);
        satirlar.push([x.teklif_no, x.musteri_unvan || '', r.urun_adi,
          r.etken_madde || '', r.mensei || '', Number(r.adet),
          Number(fiyat.toFixed(2)), Number((fiyat * Number(r.adet)).toFixed(2))]);
      });
    }
    excelTablo({
      dosya: `Siparisler_${bugun}.xlsx`,
      sayfalar: [{
        ad: 'Siparişler', ustBilgi: ust,
        basliklar: ['Sipariş No', 'Müşteri', 'Ürün', 'Etken madde', 'Menşe',
          'Adet', 'Birim fiyat $', 'Tutar $'],
        satirlar,
      }],
    });
    return;
  }

  const ozet = liste.map((x) => [
    x.teklif_no, x.revizyon_no ? 'RVZ' + x.revizyon_no : '',
    x.musteri_unvan || '', x.musteri_ulke || '', x.sirket_kod,
    x.siparis_tarihi, x.gun, x.durum, ASAMA[x.asama].ad,
    x.tedarike_aktarim || '', x.tedarike_aktaran || '',
    x.kalem_sayisi, Number(x.gerekli), Number(x.tedarik), Number(x.sevk),
    Number(x.tutar.toFixed(2)), Number(x.odenen.toFixed(2)), Number(x.bakiye.toFixed(2)), x.para_birimi || 'USD',
  ]);

  excelTablo({
    dosya: `Siparisler_${bugun}_IC-KULLANIM.xlsx`,
    sayfalar: [{
      ad: 'Siparişler', ustBilgi: ust,
      basliklar: ['Sipariş No', 'Revizyon', 'Müşteri', 'Ülke', 'Şirket',
        'Sipariş tarihi', 'Gün', 'Durum', 'Aşama', 'Tedarike aktarım', 'Aktaran',
        'Kalem', 'Gerekli adet', 'Tedarik edilen', 'Sevk edilen',
        'Tutar', 'Tahsil edilen', 'Bakiye', 'Para birimi'],
      satirlar: ozet,
    }],
  });
}
