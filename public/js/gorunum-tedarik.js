/* Vortex — Tedarik takibi
 *
 * Onaylanan siparişin kalemleri birden fazla tedarikçiden toplanır. Bu ekran
 * o toplamanın durumunu gösterir: ne gerekiyordu, kimden ne geldi, ne eksik.
 *
 * İÇ EKRANDIR. Tedarikçi kimliği hiçbir dış belgeye çıkmaz; bu dosya
 * çıktı üreticilerine (proforma, CI, packing list) hiç bağlanmaz.
 */
import { durum, api, sayi, tarih, kacis, bildir, pencere, onay, yuzde, usd } from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { excelTablo, raporUstBilgi } from './cikti.js';
import { git, yetkim } from './app.js';
import { basliktanTedarikci } from '/calc.mjs';

const sinirli = () => durum.kullanici.rol === 'TEDARIK';

/* ══════════════════════════════════════════════════════════════════════
   LİSTE
   ══════════════════════════════════════════════════════════════════════ */
/* Tedarik ekranının iki görünümü: adet takibi ve değer/tahsilat.
   Değer görünümü fiyat içerdiği için tedarik personeline hiç açılmaz. */
let tdGorunum = 'takip';
let tdKatman = 'ARACI';
// Teslim edilmiş siparişleri gösterme seçimi bu tarayıcıda hatırlanır
let tdTeslim = (() => { try { return localStorage.getItem('vortex_tedarik_teslim') === '1'; } catch { return false; } })();
let tdDegerSon = null;
const tdDegerAcik = new Set();

export async function tedarikListesi(kap) {
  const degerGorur = !sinirli();
  if (!degerGorur) tdGorunum = 'takip';
  const deger = tdGorunum === 'deger';
  const rol = durum.kullanici.rol;
  // Ofis kullanıcısı tahsilat görmez; ekran adı da ona göre
  const degerAd = rol === 'OFIS' ? 'Değer' : 'Değer ve tahsilat';

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>${deger ? (rol === 'OFIS' ? 'Tedarik değeri' : 'Tedarik değeri ve tahsilat') : 'Tedarik takibi'}</h1><div class="alt" id="td-alt">—</div></div>
    <div class="sag">
      ${degerGorur ? `
        <div class="gorunum-secici">
          <button data-td-gorunum="takip" class="${deger ? '' : 'aktif'}">Adet takibi</button>
          <button data-td-gorunum="deger" class="${deger ? 'aktif' : ''}">${degerAd}</button>
        </div>` : ''}
      ${deger && rol === 'ARACI' ? `
        <div class="gorunum-secici">
          <button data-td-katman="SIRKET" class="${tdKatman === 'SIRKET' ? 'aktif' : ''}">Şirket</button>
          <button data-td-katman="ARACI" class="${tdKatman === 'ARACI' ? 'aktif' : ''}">Aracı</button>
        </div>` : ''}
      ${deger ? '<button class="dg dg-sade" id="td-deger-excel">Excel</button>' : ''}
      ${deger ? '' : `<label class="secim" style="font-size:12.5px" title="Tahsil edilmiş ve kapanmış siparişler">
        <input type="checkbox" id="td-teslim" ${tdTeslim ? 'checked' : ''}> Teslim edilenleri göster</label>`}
    </div>
  </div>
  <div class="icerik">${deger
    ? '<div id="td-liste"></div>'
    : '<div class="kart"><div class="kart-govde sıkı" id="td-liste"></div></div>'}</div>`;

  const ts = kap.querySelector('#td-teslim');
  if (ts) ts.onchange = () => {
    tdTeslim = ts.checked;
    try { localStorage.setItem('vortex_tedarik_teslim', tdTeslim ? '1' : ''); } catch { /* depolama kapalı */ }
    tedarikListesi(kap);
  };
  kap.querySelectorAll('[data-td-gorunum]').forEach((b) => {
    b.onclick = () => { tdGorunum = b.dataset.tdGorunum; tedarikListesi(kap); };
  });
  kap.querySelectorAll('[data-td-katman]').forEach((b) => {
    b.onclick = () => { tdKatman = b.dataset.tdKatman; tedarikListesi(kap); };
  });
  const ex = kap.querySelector('#td-deger-excel');
  if (ex) ex.onclick = () => degerExcel();

  if (deger) return degerGorunumu(kap.querySelector('#td-liste'));

  const liste = kap.querySelector('#td-liste');
  liste.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
  const rows = await api('/api/tedarik' + (tdTeslim ? '?teslim=1' : ''));

  const teslimSay = rows.filter((r) => ['Tahsil Edildi', 'Kapandı'].includes(r.durum)).length;
  document.getElementById('td-alt').textContent = rows.length
    ? `${rows.length} sipariş · ${rows.filter((r) => r.acik_kalem > 0).length} tanesinde eksik var`
      + (teslimSay ? ` · ${teslimSay} teslim edilmiş` : '')
    : 'Takip edilecek sipariş yok';

  if (!rows.length) {
    liste.innerHTML = bosKutu('Sipariş yok', sinirli()
      ? 'Size henüz sipariş açılmadı.'
      : 'Tedarik takibi yalnız onaylanan siparişlerde çalışır.');
    return;
  }

  liste.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr>
      <th>Sipariş</th>${sinirli() ? '' : '<th>Şirket</th><th>Müşteri</th>'}
      <th>Tarih</th><th>Durum</th>
      <th class="sag">Kalem</th><th class="sag">Gerekli</th><th class="sag">Gelen</th>
      <th class="sag">Açık kalem</th><th style="width:140px">Tamamlanma</th>
    </tr></thead>
    <tbody>${rows.map((r) => `
      <tr class="tiklanir" data-id="${r.id}">
        <td class="mono kalin">${kacis(r.teklif_no)}</td>
        ${sinirli() ? '' : `
          <td><span class="etiket et-notr" style="color:${kacis(r.sirket_renk)}">${kacis(r.sirket_kod)}</span></td>
          <td>${kacis(r.musteri_unvan || '—')}</td>`}
        <td style="white-space:nowrap;color:var(--metin-2)">${tarih(r.tarih)}</td>
        <td><span class="etiket ${['Tahsil Edildi', 'Kapandı'].includes(r.durum) ? 'et-yesil' : 'et-notr'}">${kacis(r.durum)}</span></td>
        <td class="sag sayi">${r.kalem_sayisi}</td>
        <td class="sag sayi">${sayi(r.gerekli)}</td>
        <td class="sag sayi kalin">${sayi(r.gelen)}</td>
        <td class="sag sayi" style="color:${r.acik_kalem ? 'var(--amber)' : 'var(--yesil)'}">${r.acik_kalem}</td>
        <td>${cubuk(r.oran)}</td>
      </tr>`).join('')}</tbody>
  </table></div>`;

  liste.querySelectorAll('[data-id]').forEach((tr) => {
    tr.onclick = () => git('tedarik-detay', tr.dataset.id);
  });
}

const cubuk = (oran) => {
  const o = Math.max(0, Math.min(Number(oran) || 0, 100));
  // Renk anlamı taşır ama soluk basılır; dolgu okunurluğu bozmamalı
  // Açık tonlar: uzun listede koyu şerit göz yorar
  const renk = o >= 99.9 ? '#57A87F' : o >= 50 ? '#5896CF' : '#E0973F';
  return `<div class="ilerleme" title="${yuzde(o, 0)}">
    <div class="ilerleme-dolu" style="width:${o}%;background:${renk}"></div>
    <span class="ilerleme-yazi">${yuzde(o, 0)}</span></div>`;
};

/* ══════════════════════════════════════════════════════════════════════
   DEĞER VE TAHSİLAT
   Toplanan malın parası ile gelen ödemenin karşılaştırması. İki soru:
   mal toplandı da parası gelmedi mi (eksik ödeme), sipariş toplamından
   fazla para mı geldi (fazla ödeme). Katmanlar ayrı defterdir, toplanmaz.
   ══════════════════════════════════════════════════════════════════════ */
const ESIK = 1;   // 1 dolar altı fark yuvarlama sayılır

const isaretli = (v) => (v > ESIK ? '+' : v < -ESIK ? '−' : '') + usd(Math.abs(v));
const isaretliBakiye = (v) => (v < -ESIK ? '−' : '') + usd(Math.abs(v));

function farkEtiketi(fark) {
  if (fark < -ESIK) return '<span class="etiket et-kirmizi">Eksik ödeme</span>';
  if (fark > ESIK) return '<span class="etiket et-mavi" title="Para geldi, mal hâlâ toplanıyor">Ön ödeme</span>';
  return '<span class="etiket et-yesil">Dengede</span>';
}

function bakiyeEtiketi(bakiye) {
  if (bakiye < -ESIK) return '<span class="etiket et-amber">Fazla ödeme</span>';
  if (bakiye > ESIK) return '<span class="etiket et-notr">Kalan alacak</span>';
  return '<span class="etiket et-yesil">Kapalı</span>';
}

const farkRenk = (v) => (v < -ESIK ? 'var(--kirmizi)' : v > ESIK ? 'var(--mavi)' : 'var(--yesil)');

async function degerGorunumu(kap) {
  kap.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Hesaplanıyor…</div>`;
  const katman = durum.kullanici.rol === 'ARACI' ? tdKatman : 'SIRKET';
  const R = await api('/api/tedarik-deger?katman=' + katman);
  tdDegerSon = R;
  const o = R.ozet;
  const para = R.tahsilat_gorur;

  document.getElementById('td-alt').textContent = R.kalemler.length
    ? `${R.kalemler.length} sipariş · ${katman === 'ARACI' ? 'aracı' : 'şirket'} fiyatlarıyla`
    : 'Değerlenecek sipariş yok';

  if (!R.kalemler.length) {
    kap.innerHTML = bosKutu('Sipariş yok', 'Tedarike aktarılmış sipariş olduğunda burada değeri görünür.');
    return;
  }

  const oran = o.siparis_mal > 0 ? (o.toplanan_deger / o.siparis_mal) * 100 : 0;
  const eksikler = para ? R.kalemler.filter((k) => k.fark < -ESIK) : [];
  const fazlalar = para ? R.kalemler.filter((k) => k.bakiye < -ESIK) : [];
  /* Genel net fark bir müşterinin açığını diğerinin avansıyla örter.
     Kartta müşteri bazındaki açıkların toplamı gösterilir, net fark ipucuda. */
  const eksikMusteri = para ? R.musteriler.filter((m) => m.fark < -ESIK) : [];
  const eksikToplam = eksikMusteri.reduce((a, m) => a + Math.abs(m.fark), 0);

  kap.innerHTML = `
    <div class="izgara ${para ? 'iz-4' : 'iz-3'}" style="${para ? '' : 'grid-template-columns:repeat(3,minmax(0,1fr))'}">
      <div class="olcum">
        <div class="etiket">Sipariş mal tutarı</div>
        <div class="deger">${usd(o.siparis_mal, 0)}</div>
        <div class="ipucu">${o.siparis_sayisi} sipariş · navlun hariç</div>
      </div>
      <div class="olcum ${oran >= 99.9 ? 'iyi' : ''}">
        <div class="etiket">Toplanan mal değeri</div>
        <div class="deger">${usd(o.toplanan_deger, 0)}</div>
        <div class="ipucu">${yuzde(oran, 0)} toplandı · ${usd(o.toplanmayan_deger, 0)} bekliyor</div>
      </div>
      ${para ? `
      <div class="olcum">
        <div class="etiket">Gelen ödeme</div>
        <div class="deger">${usd(o.tahsil + o.avans, 0)}</div>
        <div class="ipucu">${o.avans > ESIK ? `${usd(o.avans, 0)} dağıtılmamış avans dahil · ` : ''}navlun ${usd(o.navlun, 0)}</div>
      </div>
      <div class="olcum ${eksikToplam > ESIK ? 'kotu' : 'iyi'}">
        <div class="etiket">Eksik ödeme</div>
        <div class="deger">${eksikToplam > ESIK ? usd(eksikToplam) : 'Yok'}</div>
        <div class="ipucu">${eksikMusteri.length
          ? `${eksikMusteri.length} müşteride · genel net ${isaretli(o.fark)}`
          : `toplanan mal ödenmiş · net ${isaretli(o.fark)}`}</div>
      </div>` : `
      <div class="olcum">
        <div class="etiket">Toplanmayı bekleyen</div>
        <div class="deger">${usd(o.toplanmayan_deger, 0)}</div>
        <div class="ipucu">sipariş edilip henüz gelmeyen mal</div>
      </div>`}
    </div>

    ${eksikler.length ? `<div class="uyari-serit tehlike" style="margin-top:14px">
      <span class="ikon">⚠</span><div><b>Eksik ödeme:</b> ${eksikler.map((k) =>
        `${kacis(k.teklif_no)} (${usd(Math.abs(k.fark))})`).join(', ')}.
        Mal toplandı, karşılığı olan para gelmedi.</div></div>` : ''}
    ${fazlalar.length ? `<div class="uyari-serit dikkat" style="margin-top:10px">
      <span class="ikon">⚠</span><div><b>Fazla ödeme:</b> ${fazlalar.map((k) =>
        `${kacis(k.teklif_no)} (${usd(Math.abs(k.bakiye))})`).join(', ')}.
        Sipariş toplamından fazla para dağıtılmış.</div></div>` : ''}
    ${R.kopyasiz.length ? `<div class="uyari-serit dikkat" style="margin-top:10px">
      <span class="ikon">ⓘ</span><div>Aracı kopyası olmayan siparişler hesaba girmedi:
      ${R.kopyasiz.map(kacis).join(', ')}</div></div>` : ''}

    ${para ? `
    <div class="kart" style="margin-top:16px">
      <div class="kart-bas"><h2>Müşteri bazında</h2>
        <span class="sag" style="color:var(--metin-3);font-size:12px">Para müşteri bazında gelir; dağıtılmamış avans burada sayılır</span></div>
      <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t">
        <thead><tr>
          <th>Müşteri</th><th class="sag">Sipariş</th><th class="sag">Sipariş tutarı</th>
          <th class="sag">Toplanan mal</th><th class="sag">Navlun</th><th class="sag">Gelen ödeme</th>
          <th class="sag">Avans</th><th class="sag">Mal karşılığı</th><th></th>
          <th class="sag">Bakiye</th><th></th>
        </tr></thead>
        <tbody>${R.musteriler.map((m) => `<tr>
          <td class="kalin">${kacis(m.musteri_unvan || '—')}</td>
          <td class="sag sayi">${m.siparis_sayisi}</td>
          <td class="sag sayi">${usd(m.genel_toplam)}</td>
          <td class="sag sayi kalin">${usd(m.toplanan_deger)}</td>
          <td class="sag sayi" style="color:var(--metin-2)">${usd(m.navlun)}</td>
          <td class="sag sayi">${usd(m.tahsil)}</td>
          <td class="sag sayi" style="color:var(--metin-2)">${m.avans > ESIK ? usd(m.avans) : '—'}</td>
          <td class="sag sayi kalin" style="color:${farkRenk(m.fark)}">${isaretli(m.fark)}</td>
          <td>${farkEtiketi(m.fark)}</td>
          <td class="sag sayi">${isaretliBakiye(m.bakiye)}</td>
          <td>${bakiyeEtiketi(m.bakiye)}</td>
        </tr>`).join('')}</tbody>
      </table></div></div>
    </div>` : ''}

    <div class="kart" style="margin-top:16px">
      <div class="kart-bas"><h2>Sipariş bazında</h2>
        <span class="sag" style="color:var(--metin-3);font-size:12px">Satıra tıklayınca kalem detayı açılır</span></div>
      <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t" id="td-deger-tablo">
        <thead><tr>
          <th>Sipariş</th><th>Müşteri</th><th>Durum</th>
          <th class="sag">Sipariş tutarı</th><th class="sag">Toplanan mal</th><th style="width:120px">Toplama</th>
          ${para ? `<th class="sag">Navlun</th><th class="sag">Gelen ödeme</th>
            <th class="sag">Mal karşılığı</th><th></th><th class="sag">Bakiye</th><th></th>` : '<th class="sag">Bekleyen</th>'}
        </tr></thead>
        <tbody>${R.kalemler.map((k) => siparisDegerSatiri(k, para)).join('')}</tbody>
      </table></div></div>
    </div>

    <div class="uyari-serit bilgi" style="margin-top:14px;font-size:12.5px">
      <span class="ikon">ⓘ</span>
      <div><b>Nasıl okunur.</b> Toplanan mal değeri, gelen adet ile ${katman === 'ARACI' ? 'aracı' : 'şirket'}
      satış fiyatının çarpımıdır; sipariş adedini aşan toplama sayılmaz.
      ${para ? `<b>Mal karşılığı</b> = gelen ödeme − navlun − toplanan mal. Eksi ise mal toplanmış ama parası
      gelmemiştir. Artı ise para gelmiş, mal hâlâ toplanıyordur; peşin çalışmada normal olan budur.
      <b>Bakiye</b> = sipariş toplamı − gelen ödeme. Eksi ise fazla ödeme vardır.` : ''}</div>
    </div>`;

  kap.querySelectorAll('[data-siparis-excel]').forEach((b) => {
    b.onclick = (ev) => {
      ev.stopPropagation();
      const k = R.kalemler.find((x) => x.id === Number(b.dataset.siparisExcel));
      if (k) siparisDegerExcel(k);
    };
  });
  kap.querySelectorAll('[data-deger-ac]').forEach((tr) => {
    tr.onclick = () => {
      const id = Number(tr.dataset.degerAc);
      if (tdDegerAcik.has(id)) tdDegerAcik.delete(id); else tdDegerAcik.add(id);
      const detay = kap.querySelector(`[data-deger-detay="${id}"]`);
      if (detay) detay.hidden = !tdDegerAcik.has(id);
    };
  });
}

function siparisDegerSatiri(k, para) {
  const sutun = para ? 12 : 7;
  return `
    <tr class="tiklanir" data-deger-ac="${k.id}">
      <td class="mono kalin" style="white-space:nowrap">
        <button class="dg dg-sade dg-k" data-siparis-excel="${k.id}" title="Bu siparişi Excel'e aktar"
          style="padding:2px 7px;margin-right:6px;font-size:11px">xlsx</button>${kacis(k.teklif_no)}
        ${k.fiyatsiz_kalem ? `<span class="etiket et-amber" title="Fiyatı bulunamayan kalem değere katılmadı">${k.fiyatsiz_kalem} fiyatsız</span>` : ''}
        ${k.fazla_adet > 0 ? `<span class="etiket et-mor" title="Sipariş adedinden fazla toplanan, değere katılmadı">+${sayi(k.fazla_adet)} fazla</span>` : ''}</td>
      <td>${kacis(k.musteri_unvan || '—')}</td>
      <td><span class="etiket et-notr">${kacis(k.durum)}</span></td>
      <td class="sag sayi">${usd(k.siparis_mal)}</td>
      <td class="sag sayi kalin">${usd(k.toplanan_deger)}</td>
      <td>${cubuk(k.toplama_orani)}</td>
      ${para ? `
        <td class="sag sayi" style="color:var(--metin-2)">${k.navlun > ESIK ? usd(k.navlun) : '—'}</td>
        <td class="sag sayi">${usd(k.tahsil)}</td>
        <td class="sag sayi kalin" style="color:${farkRenk(k.fark)}">${isaretli(k.fark)}</td>
        <td>${farkEtiketi(k.fark)}</td>
        <td class="sag sayi">${isaretliBakiye(k.bakiye)}</td>
        <td>${bakiyeEtiketi(k.bakiye)}</td>` : `
        <td class="sag sayi">${usd(k.toplanmayan_deger)}</td>`}
    </tr>
    <tr data-deger-detay="${k.id}" ${tdDegerAcik.has(k.id) ? '' : 'hidden'}>
      <td colspan="${sutun}" style="background:var(--yuzey-2);padding:10px 14px">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
          <span style="font-size:12px;color:var(--metin-3)">${k.satirlar.length} kalem${para
            ? ` · ${(k.odemeler || []).length} ödeme kaydı` : ''}</span>
          <button class="dg dg-sade dg-k" data-siparis-excel="${k.id}">Bu siparişi Excel'e aktar</button>
        </div>
        <table class="t" style="font-size:12.5px">
          <thead><tr><th>Ürün</th><th class="sag">Sipariş</th><th class="sag">Toplanan</th>
            <th class="sag">Eksik</th><th class="sag">Birim fiyat</th>
            <th class="sag">Sipariş tutarı</th><th class="sag">Toplanan değer</th></tr></thead>
          <tbody>${k.satirlar.map((s) => `<tr>
            <td>${kacis(s.urun_adi)}</td>
            <td class="sag sayi">${sayi(s.adet)}</td>
            <td class="sag sayi kalin">${sayi(s.toplanan)}${s.fazla > 0 ? ` <span style="color:var(--mor)">(+${sayi(s.fazla)})</span>` : ''}</td>
            <td class="sag sayi" style="color:${s.eksik > 0 ? 'var(--amber)' : 'var(--metin-3)'}">${s.eksik > 0 ? sayi(s.eksik) : '—'}${
              s.kapatilan > 0 ? `<div style="font-size:10.5px;color:var(--metin-3)">${sayi(s.kapatilan)} kapandı</div>` : ''}</td>
            <td class="sag sayi">${s.birim_fiyat ? usd(s.birim_fiyat) : '<span style="color:var(--amber)">yok</span>'}</td>
            <td class="sag sayi">${usd(s.siparis_tutari)}</td>
            <td class="sag sayi kalin">${usd(s.toplanan_deger)}</td>
          </tr>`).join('')}</tbody>
        </table>
      </td>
    </tr>`;
}

/**
 * Tek siparişin değer ve tahsilat dosyası. Hücreler formüllüdür: kalem
 * toplamları, oran, fark ve durum yazıları Excel'de canlı hesaplanır.
 * SheetJS formül hücresini önbellek değeri olmadan yazmadığı için her
 * formüle JS'de hesaplanan değer de konur.
 */
function siparisDegerExcel(k) {
  if (typeof XLSX === 'undefined') { bildir('Excel kütüphanesi yüklenmedi', 'hata'); return; }
  const R = tdDegerSon;
  const para = R.tahsilat_gorur;
  const katmanAd = R.katman === 'ARACI' ? 'Aracı' : 'Şirket';
  const PARA = '#,##0.00', ADET = '#,##0', ORAN = '0.0%';

  const ws = {};
  let enSatir = 0;
  const hucre = (r, c, v, z) => {
    const a = XLSX.utils.encode_cell({ r: r - 1, c });
    ws[a] = typeof v === 'number' ? { t: 'n', v } : { t: 's', v: String(v ?? '') };
    if (z) ws[a].z = z;
    enSatir = Math.max(enSatir, r);
    return a;
  };
  const formul = (r, c, f, v, z) => {
    const a = XLSX.utils.encode_cell({ r: r - 1, c });
    ws[a] = typeof v === 'number' ? { t: 'n', v, f } : { t: 's', v: String(v), f };
    if (z) ws[a].z = z;
    enSatir = Math.max(enSatir, r);
    return a;
  };

  // ── Başlık ──
  hucre(1, 0, `TEDARİK DEĞER VE TAHSİLAT — ${k.teklif_no} — İÇ KULLANIM`);
  [['Sipariş', k.teklif_no], ['Müşteri', k.musteri_unvan || '—'], ['Katman', katmanAd],
    ['Sipariş durumu', k.durum], ['Sipariş tarihi', k.tarih],
    ['Alınma tarihi', new Date().toLocaleString('tr-TR')]]
    .forEach(([e, d], i) => { hucre(2 + i, 0, e); hucre(2 + i, 1, d); });

  // ── Kalemler (özet bunlara bağlı olduğu için satır numaraları önce belirlenir) ──
  const ozetBas = 9;
  const ozetSatir = para ? 12 : 6;
  const kBaslik = ozetBas + ozetSatir + 3;       // KALEMLER yazısı bir üstte
  const ilk = kBaslik + 1;
  const son = ilk + k.satirlar.length - 1;
  const top = son + 1;

  hucre(kBaslik - 1, 0, 'KALEMLER');
  ['No', 'Ürün', 'Sipariş adedi', 'Toplanan', 'Eksik', 'Fazla', 'Birim fiyat (USD)',
    'Sipariş tutarı (USD)', 'Toplanan değer (USD)']
    .forEach((b, c) => hucre(kBaslik, c, b));

  let tAdet = 0, tTop = 0, tEksik = 0, tFazla = 0, tSip = 0, tDeger = 0;
  k.satirlar.forEach((s, i) => {
    const r = ilk + i;
    const fiyat = Number(s.birim_fiyat_ham ?? s.birim_fiyat) || 0;
    const eksik = Math.max(s.adet - s.toplanan, 0);
    const fazla = Math.max(s.toplanan - s.adet, 0);
    const sip = s.adet * fiyat;
    const deger = Math.min(s.adet, s.toplanan) * fiyat;
    tAdet += s.adet; tTop += s.toplanan; tEksik += eksik; tFazla += fazla; tSip += sip; tDeger += deger;
    hucre(r, 0, i + 1);
    hucre(r, 1, s.urun_adi);
    hucre(r, 2, s.adet, ADET);
    hucre(r, 3, s.toplanan, ADET);
    formul(r, 4, `MAX(C${r}-D${r},0)`, eksik, ADET);
    formul(r, 5, `MAX(D${r}-C${r},0)`, fazla, ADET);
    hucre(r, 6, fiyat, PARA);
    formul(r, 7, `C${r}*G${r}`, sip, PARA);
    // Sipariş adedini aşan toplama faturalanamaz, değere katılmaz
    formul(r, 8, `MIN(C${r},D${r})*G${r}`, deger, PARA);
  });
  const aralik = (h) => (k.satirlar.length ? `SUM(${h}${ilk}:${h}${son})` : '0');
  hucre(top, 1, 'TOPLAM');
  formul(top, 2, aralik('C'), tAdet, ADET);
  formul(top, 3, aralik('D'), tTop, ADET);
  formul(top, 4, aralik('E'), tEksik, ADET);
  formul(top, 5, aralik('F'), tFazla, ADET);
  formul(top, 7, aralik('H'), tSip, PARA);
  formul(top, 8, aralik('I'), tDeger, PARA);

  // ── Ödemeler sayfası ──
  const odemeler = para ? (k.odemeler || []) : [];
  const wsO = {};
  let oTop = 0, oToplam = 0;
  if (para) {
    const oh = (r, c, v, z, f) => {
      const a = XLSX.utils.encode_cell({ r: r - 1, c });
      wsO[a] = typeof v === 'number' ? { t: 'n', v } : { t: 's', v: String(v ?? '') };
      if (f) wsO[a].f = f;
      if (z) wsO[a].z = z;
    };
    oh(1, 0, `SİPARİŞE DAĞITILAN ÖDEMELER — ${k.teklif_no}`);
    ['Tarih', 'Bu siparişe dağıtılan (USD)', 'Tahsilatın tamamı (USD)', 'Yöntem', 'Referans', 'Açıklama']
      .forEach((b, c) => oh(3, c, b));
    odemeler.forEach((o, i) => {
      const r = 4 + i;
      oToplam += Number(o.tutar) || 0;
      oh(r, 0, o.tarih);
      oh(r, 1, Number(o.tutar) || 0, PARA);
      oh(r, 2, Number(o.toplam_tahsilat) || 0, PARA);
      oh(r, 3, o.yontem || '');
      oh(r, 4, o.referans || '');
      oh(r, 5, o.aciklama || '');
    });
    oTop = 4 + odemeler.length;
    oh(oTop, 0, 'TOPLAM');
    oh(oTop, 1, oToplam, PARA, odemeler.length ? `SUM(B4:B${oTop - 1})` : undefined);
    if (!odemeler.length) oh(5 + odemeler.length, 0, 'Bu siparişe dağıtılmış ödeme yok.');
    wsO['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: oTop + 1, c: 5 } });
    wsO['!cols'] = [{ wch: 13 }, { wch: 26 }, { wch: 24 }, { wch: 14 }, { wch: 22 }, { wch: 40 }];
  }

  // ── Özet ──
  hucre(ozetBas, 0, 'ÖZET');
  const B = (n) => `B${ozetBas + n}`;
  const bekleyen = tSip - tDeger;
  hucre(ozetBas + 1, 0, 'Sipariş mal tutarı (USD)');  formul(ozetBas + 1, 1, `H${top}`, tSip, PARA);
  hucre(ozetBas + 2, 0, 'Toplanan mal değeri (USD)'); formul(ozetBas + 2, 1, `I${top}`, tDeger, PARA);
  hucre(ozetBas + 3, 0, 'Toplama oranı');
  formul(ozetBas + 3, 1, `IF(${B(1)}>0,${B(2)}/${B(1)},0)`, tSip > 0 ? tDeger / tSip : 0, ORAN);
  hucre(ozetBas + 4, 0, 'Toplanmayı bekleyen (USD)'); formul(ozetBas + 4, 1, `${B(1)}-${B(2)}`, bekleyen, PARA);
  hucre(ozetBas + 5, 0, 'Navlun (USD)'); hucre(ozetBas + 5, 1, Number(k.navlun) || 0, PARA);
  hucre(ozetBas + 6, 0, 'Sipariş toplamı (USD)'); hucre(ozetBas + 6, 1, Number(k.genel_toplam) || 0, PARA);

  if (para) {
    const gelen = oToplam;
    const fark = gelen - (Number(k.navlun) || 0) - tDeger;
    const bakiye = (Number(k.genel_toplam) || 0) - gelen;
    hucre(ozetBas + 7, 0, 'Gelen ödeme (USD)');
    formul(ozetBas + 7, 1, `'Ödemeler'!B${oTop}`, gelen, PARA);
    hucre(ozetBas + 8, 0, 'Mal karşılığı (USD)');
    formul(ozetBas + 8, 1, `${B(7)}-${B(5)}-${B(2)}`, fark, PARA);
    hucre(ozetBas + 9, 0, 'Mal karşılığı durumu');
    formul(ozetBas + 9, 1, `IF(${B(8)}<-1,"Eksik ödeme",IF(${B(8)}>1,"Ön ödeme","Dengede"))`,
      fark < -1 ? 'Eksik ödeme' : fark > 1 ? 'Ön ödeme' : 'Dengede');
    hucre(ozetBas + 10, 0, 'Bakiye (USD)');
    formul(ozetBas + 10, 1, `${B(6)}-${B(7)}`, bakiye, PARA);
    hucre(ozetBas + 11, 0, 'Bakiye durumu');
    formul(ozetBas + 11, 1, `IF(${B(10)}<-1,"Fazla ödeme",IF(${B(10)}>1,"Kalan alacak","Kapalı"))`,
      bakiye < -1 ? 'Fazla ödeme' : bakiye > 1 ? 'Kalan alacak' : 'Kapalı');
    hucre(ozetBas + 12, 0, 'Mal karşılığı = gelen ödeme − navlun − toplanan mal. Eksi: mal toplandı, parası gelmedi. '
      + 'Bakiye = sipariş toplamı − gelen ödeme. Eksi: fazla ödeme.');
  }

  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: enSatir - 1, c: 8 } });
  ws['!cols'] = [{ wch: 28 }, { wch: 46 }, { wch: 13 }, { wch: 11 }, { wch: 9 }, { wch: 9 },
    { wch: 16 }, { wch: 19 }, { wch: 20 }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sipariş');
  if (para) XLSX.utils.book_append_sheet(wb, wsO, 'Ödemeler');

  const dosya = `Tedarik_Deger_${String(k.teklif_no).replace(/[^\w-]+/g, '_')}_${R.katman}`
    + `_${new Date().toISOString().slice(0, 10)}_IC-KULLANIM.xlsx`;
  XLSX.writeFile(wb, dosya);
  bildir(dosya + ' indirildi', 'basari');
}

function degerExcel() {
  const R = tdDegerSon;
  if (!R) return;
  const para = R.tahsilat_gorur;
  const katmanAd = R.katman === 'ARACI' ? 'Aracı' : 'Şirket';
  const ust = raporUstBilgi(`TEDARİK DEĞER VE TAHSİLAT — ${katmanAd.toUpperCase()} — İÇ KULLANIM`, [
    ['Katman', katmanAd],
    ['Sipariş mal tutarı (USD)', R.ozet.siparis_mal],
    ['Toplanan mal değeri (USD)', R.ozet.toplanan_deger],
    ...(para ? [['Gelen ödeme + avans (USD)', R.ozet.tahsil + R.ozet.avans],
      ['Mal karşılığı farkı (USD)', R.ozet.fark], ['Bakiye (USD)', R.ozet.bakiye]] : []),
  ]);
  const farkYazi = (v) => (v < -ESIK ? 'Eksik ödeme' : v > ESIK ? 'Ön ödeme' : 'Dengede');
  const bakiyeYazi = (v) => (v < -ESIK ? 'Fazla ödeme' : v > ESIK ? 'Kalan alacak' : 'Kapalı');

  const sayfalar = [];
  if (para) {
    sayfalar.push({
      ad: 'Müşteri özeti', ustBilgi: ust,
      basliklar: ['Müşteri', 'Sipariş', 'Sipariş tutarı', 'Toplanan mal', 'Navlun', 'Gelen ödeme',
        'Avans', 'Mal karşılığı', 'Durum', 'Bakiye', 'Bakiye durumu'],
      satirlar: R.musteriler.map((m) => [m.musteri_unvan, m.siparis_sayisi, m.genel_toplam, m.toplanan_deger,
        m.navlun, m.tahsil, m.avans, m.fark, farkYazi(m.fark), m.bakiye, bakiyeYazi(m.bakiye)]),
    });
  }
  sayfalar.push({
    ad: 'Siparişler', ustBilgi: para ? null : ust,
    basliklar: ['Sipariş', 'Müşteri', 'Durum', 'Sipariş mal tutarı', 'Toplanan mal', 'Toplama %', 'Bekleyen',
      ...(para ? ['Navlun', 'Sipariş toplamı', 'Gelen ödeme', 'Mal karşılığı', 'Durum', 'Bakiye', 'Bakiye durumu'] : [])],
    satirlar: R.kalemler.map((k) => [k.teklif_no, k.musteri_unvan, k.durum, k.siparis_mal, k.toplanan_deger,
      Math.round(k.toplama_orani * 10) / 10, k.toplanmayan_deger,
      ...(para ? [k.navlun, k.genel_toplam, k.tahsil, k.fark, farkYazi(k.fark), k.bakiye, bakiyeYazi(k.bakiye)] : [])]),
  });
  sayfalar.push({
    ad: 'Kalemler',
    basliklar: ['Sipariş', 'Müşteri', 'Ürün', 'Sipariş adedi', 'Toplanan', 'Eksik', 'Fazla',
      'Birim fiyat', 'Sipariş tutarı', 'Toplanan değer'],
    satirlar: R.kalemler.flatMap((k) => k.satirlar.map((s) => [k.teklif_no, k.musteri_unvan, s.urun_adi,
      s.adet, s.toplanan, s.eksik, s.fazla, s.birim_fiyat, s.siparis_tutari, s.toplanan_deger])),
  });

  excelTablo({
    dosya: `Tedarik_Deger_${R.katman === 'ARACI' ? 'ARACI' : 'SIRKET'}_${new Date().toISOString().slice(0, 10)}_IC-KULLANIM.xlsx`,
    sayfalar,
  });
}

/* ══════════════════════════════════════════════════════════════════════
   DETAY
   ══════════════════════════════════════════════════════════════════════ */
let D = null, dDegisti = false, tedarikciler = [];

export async function tedarikDetay(kap, id) {
  D = await api('/api/tedarik/' + Number(id));
  tedarikciler = sinirli() ? await api('/api/tedarikci') : await api('/api/tedarikci');
  dDegisti = false;

  const t = D.teklif, o = D.ozet;
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>${kacis(t.teklif_no)}</h1>
      <div class="alt">${sinirli() ? '' : kacis(t.musteri_unvan || '—') + ' · '}${tarih(t.tarih)} ·
        ${o.kalem_sayisi} kalem · ${o.acik} açık</div></div>
    <div class="sag">
      <button class="dg dg-hayalet" onclick="vxGit('tedarik')">← Liste</button>
      ${sinirli() ? '' : '<button class="dg dg-sade" id="td-yetki">Yetki ver</button>'}
      <button class="dg dg-sade" id="td-excel">Excel yükle</button>
      ${durum.kullanici.rol === 'ARACI' ? `
        <button class="dg dg-sade" id="td-excel-cik" data-katman="SIRKET" title="Şirket satış fiyatlarıyla">Excel · şirket</button>
        <button class="dg dg-sade" id="td-excel-cik-a" data-katman="ARACI" title="Aracı satış fiyatlarıyla">Excel · aracı</button>`
        : `<button class="dg dg-sade" id="td-excel-cik">Excel'e aktar</button>`}
      <button class="dg dg-ana" id="td-kaydet">Kaydet</button>
    </div>
  </div>
  <div class="icerik">
    <div class="izgara iz-4" style="margin-bottom:16px">
      <div class="olcum"><div class="etiket">Gerekli</div><div class="deger">${sayi(o.gerekli)}</div>
        <div class="ipucu">${o.kalem_sayisi} kalem</div></div>
      <div class="olcum"><div class="etiket">Temin edilen</div><div class="deger">${sayi(o.gelen)}</div>
        <div class="ipucu">${yuzde(o.oran, 0)} tamamlandı</div></div>
      <div class="olcum ${o.eksik > 0 ? 'uyari' : 'iyi'}"><div class="etiket">Eksik</div>
        <div class="deger">${sayi(o.eksik)}</div><div class="ipucu">${o.acik} kalemde</div></div>
      <div class="olcum ${o.fazla > 0 ? 'uyari' : ''}"><div class="etiket">Fazla</div>
        <div class="deger">${sayi(o.fazla)}</div><div class="ipucu">gerekenin üstünde</div></div>
    </div>

    <div class="kart" style="margin-bottom:16px">
      <div class="kart-bas"><h2>Tedarikçi payı</h2>
        <div class="sag"><span class="etiket et-notr">iç bilgi, belgeye çıkmaz</span></div></div>
      <div class="kart-govde" id="td-tedarikci"></div>
    </div>

    <div class="kart">
      <div class="kart-bas"><h2>Kalemler</h2>
        <div class="sag">
          <label class="secim"><input type="checkbox" id="td-acik-filtre"> yalnız açık kalemler</label>
        </div></div>
      <div class="kart-govde sıkı"><div class="tablo-sar" id="td-tablo"></div></div>
    </div>
  </div>`;

  kap.querySelector('#td-kaydet').onclick = () => kaydet();
  kap.querySelector('#td-excel').onclick = () => excelPenceresi();
  kap.querySelector('#td-excel-cik').onclick = () => tedarikExcel('SIRKET');
  const exA = kap.querySelector('#td-excel-cik-a');
  if (exA) exA.onclick = () => tedarikExcel('ARACI');
  const yb = kap.querySelector('#td-yetki');
  if (yb) yb.onclick = () => yetkiPenceresi(t.id);
  kap.querySelector('#td-acik-filtre').onchange = () => kalemTablosu();

  tedarikciCiz();
  kalemTablosu();
}

function tedarikciCiz() {
  const kap = document.getElementById('td-tedarikci');
  if (!kap) return;
  const liste = D.tedarikciler;
  if (!liste.length) {
    kap.innerHTML = '<div class="yardim">Henüz tedarik girilmedi.</div>';
    return;
  }
  const toplam = liste.reduce((a, t) => a + t.adet, 0);
  kap.innerHTML = `<div class="tedarikci-serit">${liste.map((t) => `
    <div class="tedarikci-kutu">
      <div class="ad">${kacis(t.ad)}</div>
      <div class="adet">${sayi(t.adet)}</div>
      <div class="alt">${t.kalem} kalem · ${yuzde(toplam > 0 ? (t.adet / toplam) * 100 : 0, 0)}</div>
    </div>`).join('')}</div>`;
}

function kalemTablosu() {
  const kap = document.getElementById('td-tablo');
  if (!kap) return;
  const yalnizAcik = document.getElementById('td-acik-filtre').checked;
  const kalemler = yalnizAcik ? D.kalemler.filter((k) => !k.tamam) : D.kalemler;

  if (!kalemler.length) {
    kap.innerHTML = '<div class="yardim" style="padding:20px">Gösterilecek kalem yok.</div>';
    return;
  }

  const secenek = (secili) => tedarikciler.map((t) =>
    `<option value="${t.id}" ${Number(secili) === t.id ? 'selected' : ''}>${kacis(t.ad)}${t.yurt_disi ? ' (yurt dışı)' : ''}</option>`).join('');

  kap.innerHTML = `<table class="t">
    <thead><tr>
      <th style="width:26px" class="orta">#</th>
      <th style="min-width:220px">Ürün</th>
      <th style="width:88px">Marka</th>
      <th class="sag" style="width:74px">Gerekli</th>
      <th class="sag" style="width:74px">Gelen</th>
      <th class="sag" style="width:80px">Durum</th>
      <th style="min-width:260px">Tedarik</th>
      <th style="width:36px"></th>
    </tr></thead>
    <tbody>${kalemler.map((k) => {
      const i = D.kalemler.indexOf(k);
      const et = k.tamam
        ? (k.fazla > 0 ? `<span class="etiket et-amber">+${sayi(k.fazla)}</span>`
                       : '<span class="etiket et-yesil">tamam</span>')
        : `<span class="etiket et-amber">-${sayi(k.eksik)}</span>`;
      return `<tr data-k="${i}" ${k.tamam ? '' : 'style="background:color-mix(in srgb,var(--amber) 4%,transparent)"'}>
        <td class="orta" style="color:var(--metin-3);font-size:11px">${i + 1}</td>
        <td style="font-size:12.5px">${kacis(k.urun_adi)}</td>
        <td style="color:var(--metin-3);font-size:11.5px">${kacis(k.firma || '')}</td>
        <td class="sag sayi">${sayi(k.gerekli)}${k.kapatilan > 0
          ? `<div style="font-size:10.5px;color:var(--metin-3)" title="Sevkiyatla eksik olarak kapatıldı; artık aranmaz">${sayi(k.kapatilan)} kapandı</div>` : ''}</td>
        <td class="sag sayi kalin">${sayi(k.gelen)}</td>
        <td class="sag">${et}</td>
        <td>
          ${k.tedarikler.map((t, ti) => `<div class="tedarik-satir" data-t="${ti}">
            <select data-td="tedarikci_id">${secenek(t.tedarikci_id)}</select>
            <input type="number" data-td="adet" value="${t.adet}" min="0" style="width:78px;text-align:right">
            <button class="dg dg-sade dg-k" data-td-sil="${i}:${ti}" title="Sil">✕</button>
          </div>`).join('')}
        </td>
        <td class="orta"><button class="dg dg-sade dg-k" data-td-ekle="${i}" title="Tedarikçi ekle">＋</button></td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;

  bagla();
}

function bagla() {
  const kap = document.getElementById('td-tablo');

  kap.querySelectorAll('[data-td]').forEach((el) => {
    el.oninput = el.onchange = () => {
      const k = D.kalemler[Number(el.closest('tr').dataset.k)];
      const t = k.tedarikler[Number(el.closest('.tedarik-satir').dataset.t)];
      t[el.dataset.td] = Number(el.value) || 0;
      if (el.dataset.td === 'tedarikci_id') {
        const tc = tedarikciler.find((x) => x.id === t.tedarikci_id);
        t.tedarikci_ad = tc ? tc.ad : '';
      }
      tazele(k);
      degisti();
    };
  });

  kap.querySelectorAll('[data-td-ekle]').forEach((b) => {
    b.onclick = () => {
      const k = D.kalemler[Number(b.dataset.tdEkle)];
      if (!tedarikciler.length) { bildir('Önce tedarikçi tanımlayın', 'hata'); return; }
      // Yurt dışı fiyatı seçilmiş kalemde o tedarikçi önerilir
      const ilk = tedarikciler.find((x) => x.id === k.yd_tedarikci_id) || tedarikciler[0];
      k.tedarikler.push({ tedarikci_id: ilk.id, tedarikci_ad: ilk.ad,
        adet: Math.max(k.gerekli - k.gelen, 0) });
      degisti(); kalemTablosu();
    };
  });

  kap.querySelectorAll('[data-td-sil]').forEach((b) => {
    b.onclick = () => {
      const [ki, ti] = b.dataset.tdSil.split(':').map(Number);
      D.kalemler[ki].tedarikler.splice(ti, 1);
      degisti(); kalemTablosu();
    };
  });
}

/** Bir kalemin gelen/eksik/fazla rakamlarını yeniden çizmeden günceller. */
function tazele(k) {
  k.gelen = k.tedarikler.reduce((a, t) => a + (Number(t.adet) || 0), 0);
  k.eksik = Math.max(Math.round((k.gerekli - k.gelen) * 1000) / 1000, 0);
  k.fazla = Math.max(Math.round((k.gelen - k.gerekli) * 1000) / 1000, 0);
  k.tamam = k.gelen >= k.gerekli - 0.0001;
  const tr = document.querySelector(`#td-tablo tr[data-k="${D.kalemler.indexOf(k)}"]`);
  if (!tr) return;
  tr.children[4].textContent = sayi(k.gelen);
  tr.children[5].innerHTML = k.tamam
    ? (k.fazla > 0 ? `<span class="etiket et-amber">+${sayi(k.fazla)}</span>`
                   : '<span class="etiket et-yesil">tamam</span>')
    : `<span class="etiket et-amber">-${sayi(k.eksik)}</span>`;
  tr.style.background = k.tamam ? '' : 'color-mix(in srgb,var(--amber) 4%,transparent)';
}

function degisti() {
  dDegisti = true;
  const b = document.getElementById('td-kaydet');
  if (b) b.textContent = '● Kaydet';
}

async function kaydet({ sessiz = false } = {}) {
  const b = document.getElementById('td-kaydet');
  if (b) { b.disabled = true; b.textContent = 'Kaydediliyor…'; }
  try {
    const kayitlar = [];
    for (const k of D.kalemler) {
      for (const t of k.tedarikler) {
        kayitlar.push({ teklif_satiri_id: k.id, tedarikci_id: t.tedarikci_id,
          adet: t.adet, tarih: t.tarih, notlar: t.notlar });
      }
    }
    D = await api('/api/tedarik/' + D.teklif.id, { method: 'POST', govde: { kayitlar } });
    dDegisti = false;
    if (!sessiz) bildir('Kaydedildi', 'basari');
    tedarikciCiz(); kalemTablosu();
    ozetiCiz();
  } catch (e) {
    bildir('Kaydedilemedi: ' + e.message, 'hata');
  } finally {
    if (b) { b.disabled = false; b.textContent = 'Kaydet'; }
  }
}

function ozetiCiz() {
  const o = D.ozet;
  const kutular = document.querySelectorAll('.icerik .olcum .deger');
  if (kutular.length >= 4) {
    kutular[0].textContent = sayi(o.gerekli);
    kutular[1].textContent = sayi(o.gelen);
    kutular[2].textContent = sayi(o.eksik);
    kutular[3].textContent = sayi(o.fazla);
  }
}

/* ══════════════════════════════════════════════════════════════════════
   EXCEL YÜKLEME
   Sütun adları her dosyada değişir. Bu yüzden başlıklar okunur, ürün ve
   gerekli adet sütunu tahmin edilir, kalanlar tedarikçi sayılır ve seçim
   kullanıcıya bırakılır. Hiçbir şey sessizce yazılmaz.
   ══════════════════════════════════════════════════════════════════════ */
const YOKSAY = ['gerekli', 'gereken', 'talep', 'toplam', 'tamamlanan', 'kalan', 'eksik',
  'adet', 'aded', 'miktar', 'not', 'aciklama', 'açıklama', 'siparis', 'sipariş', 'barkod', 'fiyat'];

const sadeleştir = (s) => String(s || '').trim().toLocaleLowerCase('tr-TR');

/* Hücre metin olabilir: Lynat dosyasında "48+12" (mal fazlasıyla) yazılmıştı ve
   Number() ile 0 olup sessizce düşüyordu. Toplama yazılmış sayı toplanır;
   okunamayan değer satırı işaretsiz getirir, kullanıcı görmeden işlenmez. */
function hucreAdet(v) {
  if (typeof v === 'number') return { adet: v };
  const s = String(v ?? '').trim();
  if (!s) return { adet: 0 };
  if (/^\d+(\s*\+\s*\d+)*$/.test(s)) {
    return { adet: s.split('+').reduce((a, x) => a + Number(x), 0), metin: s.includes('+') ? s : undefined };
  }
  return { adet: 0, okunamadi: s };
}

function excelPenceresi() {
  pencere({
    baslik: 'Excel yükle · ' + D.teklif.teklif_no,
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:14px">
        <span class="ikon">ⓘ</span>
        <div>Dosyadaki ürün adları bu siparişin kalemleriyle eşleştirilir.
        <b>Hiçbir satır sessizce işlenmez</b>; eşleşmeyi onaylamadan kayıt yapılmaz.</div>
      </div>
      <div class="alan"><label>Excel dosyası (.xlsx / .xls / .csv)</label>
        <input type="file" id="td-dosya" accept=".xlsx,.xls,.csv"></div>
      <div id="td-onizleme" style="margin-top:14px"></div>`,
    dugmeler: [{ ad: 'Kapat', sinif: 'dg-hayalet' }],
  });

  document.getElementById('td-dosya').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const kap = document.getElementById('td-onizleme');
    kap.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Okunuyor…</div>`;
    try {
      const tablo = await dosyayiOku(f);
      sutunSec(kap, tablo);
    } catch (err) {
      kap.innerHTML = `<div class="uyari-serit tehlike"><span class="ikon">⚠</span>
        <div>Dosya okunamadı: ${kacis(err.message)}</div></div>`;
    }
  };
}

/** Dosyayı satır dizisine çevirir. SheetJS zaten uygulamada gömülü. */
function dosyayiOku(dosya) {
  return new Promise((coz, red) => {
    if (!window.XLSX) { red(new Error('Excel kütüphanesi yüklenmedi')); return; }
    const okuyucu = new FileReader();
    okuyucu.onerror = () => red(new Error('Dosya okunamadı'));
    okuyucu.onload = () => {
      try {
        const wb = window.XLSX.read(new Uint8Array(okuyucu.result), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const satir = window.XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false });
        if (!satir.length) { red(new Error('Sayfa boş')); return; }
        coz({ basliklar: satir[0].map((x) => String(x ?? '').trim()), satirlar: satir.slice(1) });
      } catch (e) { red(e); }
    };
    okuyucu.readAsArrayBuffer(dosya);
  });
}

/** Hangi sütun ürün, hangileri tedarikçi: tahmin edilir, kullanıcı onaylar. */
function sutunSec(kap, tablo) {
  const b = tablo.basliklar;
  // Ürün sütunu: adında ilaç/ürün geçen ilk sütun, yoksa ilk sütun
  let urunS = b.findIndex((x) => /ilac|ilaç|urun|ürün|product|mal/i.test(x));
  if (urunS < 0) urunS = 0;
  const tahminTed = b.map((x, i) => ({ x, i }))
    .filter(({ x, i }) => i !== urunS && x && !basliktanTedarikci(x) && !YOKSAY.some((y) => sadeleştir(x).includes(y)))
    // Not sütunu ("Sütun1" altında "ÇIKMAZ") tedarikçi sanılmasın: en az bir sayı, hiç okunamayan değer yok
    .filter(({ i }) => {
      const h = tablo.satirlar.map((r) => hucreAdet(r[i]));
      return h.some((x) => x.adet > 0) && !h.some((x) => x.okunamadi);
    })
    .map(({ i }) => i);

  kap.innerHTML = `
    <div class="alan"><label>Ürün adı sütunu</label>
      <select id="td-urun-s">${b.map((x, i) =>
        `<option value="${i}" ${i === urunS ? 'selected' : ''}>${kacis(x || '(sütun ' + (i + 1) + ')')}</option>`).join('')}</select></div>
    <div class="alan" style="margin-top:12px"><label>Tedarikçi sütunları</label>
      <div class="secim-kutu">${b.map((x, i) => x ? `
        <label class="secim"><input type="checkbox" data-ted="${i}"
          ${tahminTed.includes(i) ? 'checked' : ''}> ${kacis(x)}</label>` : '').join('')}</div>
      <span class="yardim">Toplam ve gerekli adet sütunlarını işaretlemeyin, onlar hesaplanır.</span></div>
    <div style="margin-top:14px"><button class="dg dg-ana" id="td-eslestir">Eşleştir</button></div>
    <div id="td-sonuc" style="margin-top:14px"></div>`;

  document.getElementById('td-eslestir').onclick = async () => {
    const us = Number(document.getElementById('td-urun-s').value);
    const ted = [...kap.querySelectorAll('[data-ted]:checked')].map((c) => ({
      i: Number(c.dataset.ted), ad: tablo.basliklar[Number(c.dataset.ted)] }));
    if (!ted.length) { bildir('En az bir tedarikçi sütunu seçin', 'hata'); return; }
    // Başlık gibi duran sütun tedarikçi olamaz ("ÜRÜN ADEDİ" 178 adet olarak işlenmişti)
    const baslik = ted.filter((t) => basliktanTedarikci(t.ad));
    if (baslik.length) {
      bildir(`Tedarikçi değil, sütun başlığı: ${baslik.map((t) => t.ad).join(', ')}. İşaretini kaldırın.`, 'hata');
      return;
    }

    const uyarilar = [];
    const satirlar = tablo.satirlar
      .filter((r) => String(r[us] ?? '').trim())
      .map((r) => {
        const u = [];
        const tedarikler = ted.map((t) => {
          const h = hucreAdet(r[t.i]);
          if (h.metin) u.push({ tip: 'metin', yazi: `${t.ad}: "${h.metin}" = ${h.adet} olarak toplandı` });
          if (h.okunamadi) u.push({ tip: 'okunamadi', yazi: `${t.ad}: "${h.okunamadi}" okunamadı` });
          return { ad: t.ad, adet: h.adet };
        });
        uyarilar.push(u);
        return { urun_adi: String(r[us]).trim(), tedarikler };
      });

    const sonuc = document.getElementById('td-sonuc');
    sonuc.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Eşleştiriliyor…</div>`;
    try {
      const c = await api('/api/tedarik/' + D.teklif.id + '/eslestir', { method: 'POST', govde: { satirlar } });
      eslesmeGoster(sonuc, c, ted.map((t) => t.ad), uyarilar);
    } catch (e) {
      sonuc.innerHTML = `<div class="uyari-serit tehlike"><span class="ikon">⚠</span><div>${kacis(e.message)}</div></div>`;
    }
  };
}

function eslesmeGoster(kap, c, tedAdlari, uyarilar = []) {
  const o = c.ozet;
  kap.innerHTML = `
    <div class="izgara iz-3" style="margin-bottom:12px">
      <div class="olcum iyi"><div class="etiket">Kesin eşleşen</div><div class="deger">${o.kesin}</div></div>
      <div class="olcum uyari"><div class="etiket">Şüpheli</div><div class="deger">${o.supheli}</div>
        <div class="ipucu">siz seçmeden işlenmez</div></div>
      <div class="olcum"><div class="etiket">Bulunamayan</div><div class="deger">${o.yok}</div>
        <div class="ipucu">bu siparişte yok</div></div>
    </div>
    <div class="tablo-sar" style="max-height:380px;overflow:auto"><table class="t">
      <thead><tr><th style="width:34px" class="orta">✓</th><th>Dosyadaki ad</th>
        <th>Siparişteki kalem</th><th class="sag" style="width:60px">Skor</th>
        <th class="sag" style="width:90px">Toplam</th></tr></thead>
      <tbody>${c.satirlar.map((x, i) => {
        const toplam = x.tedarikler.reduce((a, t) => a + t.adet, 0);
        const u = uyarilar[i] || [];
        const secili = x.durum === 'kesin' && !u.some((y) => y.tip === 'okunamadi');
        const renk = x.durum === 'kesin' ? 'var(--yesil)' : x.durum === 'supheli' ? 'var(--amber)' : 'var(--metin-3)';
        return `<tr data-e="${i}">
          <td class="orta"><input type="checkbox" data-uygula="${i}" ${secili ? 'checked' : ''}
            ${x.durum === 'yok' || x.durum === 'bos' ? 'disabled' : ''}></td>
          <td style="font-size:12px">${kacis(x.gelen_ad)}${u.map((y) => `<div class="alt-bilgi" style="color:${
            y.tip === 'okunamadi' ? 'var(--kirmizi)' : 'var(--amber)'}">${kacis(y.yazi)}</div>`).join('')}</td>
          <td style="font-size:12px">${x.durum === 'yok' || x.durum === 'bos'
            ? '<span style="color:var(--metin-3)">bu siparişte yok</span>'
            : (x.adaylar && x.adaylar.length
              ? `<select data-hedef="${i}">
                   ${x.adaylar.map((a) => `<option value="${a.teklif_satiri_id}"
                     ${a.teklif_satiri_id === x.teklif_satiri_id ? 'selected' : ''}>${kacis(a.ad)} · ${a.skor}</option>`).join('')}
                 </select>`
              : '<span style="color:var(--metin-3)">aday yok</span>')}</td>
          <td class="sag sayi" style="color:${renk};font-weight:600">${x.skor}</td>
          <td class="sag sayi">${sayi(toplam)}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    <div class="uyari-serit dikkat" style="margin-top:12px">
      <span class="ikon">⚠</span>
      <div>Şüpheli satırlar işaretsiz geldi. Doz ya da marka farkı olabilir, tek tek bakın.
      İşaretlediğiniz satırlar mevcut tedarik kayıtlarının <b>üzerine yazar</b>.</div>
    </div>
    <div style="margin-top:12px;display:flex;gap:8px">
      <button class="dg dg-ana" id="td-uygula">Seçilenleri işle</button>
      <span class="yardim" id="td-sayac"></span>
    </div>`;

  const sayac = () => {
    const n = kap.querySelectorAll('[data-uygula]:checked').length;
    document.getElementById('td-sayac').textContent = `${n} satır işlenecek`;
  };
  kap.querySelectorAll('[data-uygula]').forEach((el) => { el.onchange = sayac; });
  sayac();

  document.getElementById('td-uygula').onclick = async () => {
    const secili = [...kap.querySelectorAll('[data-uygula]:checked')].map((el) => Number(el.dataset.uygula));
    if (!secili.length) { bildir('İşlenecek satır seçilmedi', 'hata'); return; }

    // Eksik tedarikçileri aç
    const mevcut = new Map(tedarikciler.map((t) => [t.ad.toLocaleLowerCase('tr-TR'), t.id]));
    for (const ad of tedAdlari) {
      if (!mevcut.has(ad.toLocaleLowerCase('tr-TR'))) {
        const yeni = await api('/api/tedarikci', { method: 'POST', govde: { ad } });
        mevcut.set(ad.toLocaleLowerCase('tr-TR'), yeni.id);
      }
    }
    tedarikciler = await api('/api/tedarikci');

    let islenen = 0;
    for (const i of secili) {
      const x = c.satirlar[i];
      const sec = kap.querySelector(`[data-hedef="${i}"]`);
      const hedef = sec ? Number(sec.value) : x.teklif_satiri_id;
      const kalem = D.kalemler.find((k) => k.id === hedef);
      if (!kalem) continue;
      kalem.tedarikler = x.tedarikler
        .filter((t) => t.adet > 0)
        .map((t) => ({ tedarikci_id: mevcut.get(t.ad.toLocaleLowerCase('tr-TR')),
                       tedarikci_ad: t.ad, adet: t.adet }));
      islenen++;
    }

    degisti();
    await kaydet({ sessiz: true });
    document.querySelector('#ortu [data-kapat]')?.click();
    bildir(`${islenen} kalem güncellendi`, 'basari');
  };
}

/* ══════════════════════════════════════════════════════════════════════
   PERSONEL VE YETKİ
   ══════════════════════════════════════════════════════════════════════ */
const ROL_BILGI = {
  OFIS: { ad: 'Ofis kullanıcısı',
    aciklama: 'Sizin adınıza teklif ve sipariş girer, tedarik yapar, sevkiyat açar. '
      + 'Tahsilat yapamaz, para hareketlerine giremez.' },
  TEDARIK: { ad: 'Tedarik personeli',
    aciklama: 'Yalnız kendisine açılan siparişleri görür, tedarik adedi girer. '
      + 'Fiyat, maliyet, marj, tahsilat ve müşteri bilgisi ona hiç gönderilmez.' },
  SIRKET: { ad: 'Yönetici (tam yetki)',
    aciklama: 'Her şeyi görür ve değiştirir: maliyet, marj, tahsilat, sevkiyat, ayarlar. '
      + 'Bu yetkiyi yalnız güvendiğiniz kişiye verin.' },
};

/** Kullanıcı listesi ve yeni kullanıcı. Ayrıntılı yetki Ayarlar > Kullanıcılar'dadır. */
export async function personelPenceresi() {
  const liste = (await api('/api/personel')).liste;
  const benimKod = durum.kullanici.kod;
  const sirket = yetkim('kullanici_yonet');   // e-posta ve hesap açma/kapama kullanıcı yöneticisinde

  pencere({
    baslik: 'Kullanıcılar',
    genis: true,
    govde: `
      ${liste.length ? `<div class="tablo-sar"><table class="t">
        <thead><tr><th>Kod</th><th>Ad</th><th>Rol</th>${sirket ? '<th>E-posta (bildirim)</th>' : ''}<th class="sag">Açık sipariş</th>
          <th class="sag">Durum</th></tr></thead>
        <tbody>${liste.map((u) => `<tr>
          <td class="mono">${kacis(u.kod)}${u.kod === benimKod ? ' <span class="etiket et-notr" style="font-size:9.5px">siz</span>' : ''}</td>
          <td>${kacis(u.ad)}</td>
          <td><span class="etiket ${u.rol === 'TEDARIK' ? 'et-notr' : u.rol === 'ARACI' ? 'et-amber' : 'et-mavi'}">${
            kacis((ROL_BILGI[u.rol] || {}).ad || u.rol)}</span></td>
          ${sirket ? `<td><input type="email" data-p-eposta="${u.id}" value="${kacis(u.eposta || '')}"
            placeholder="ad@firma.com" style="min-width:190px" aria-label="${kacis(u.ad)} e-posta"></td>` : ''}
          <td class="sag sayi">${['TEDARIK', 'OFIS'].includes(u.rol) ? u.atama_sayisi : '—'}</td>
          <td class="sag"><span class="etiket ${u.aktif ? 'et-yesil' : 'et-notr'}">${u.aktif ? 'aktif' : 'kapalı'}</span>
            ${u.kod !== benimKod && sirket ? `<button class="dg dg-hayalet dg-k" data-p-aktif="${u.id}" data-deger="${u.aktif ? 0 : 1}">${u.aktif ? 'Kapat' : 'Aç'}</button>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>` : '<div class="yardim">Henüz kullanıcı yok.</div>'}

      <div style="margin-top:18px;border-top:1px solid var(--cizgi);padding-top:16px">
        <div class="fark-baslik">Yeni kullanıcı</div>
        <div class="izgara iz-4" style="margin-top:10px">
          <div class="alan"><label>Kullanıcı kodu</label>
            <input id="p-kod" placeholder="ahmet" autocomplete="off">
            <span class="yardim">Giriş ekranında yazacağı ad</span></div>
          <div class="alan"><label>Ad soyad</label><input id="p-ad" placeholder="Ahmet Yılmaz"></div>
          <div class="alan"><label>PIN (en az 6 hane)</label><input id="p-pin" type="password"></div>
          <div class="alan"><label>E-posta (isteğe bağlı)</label><input id="p-eposta" type="email" placeholder="ad@firma.com">
            <span class="yardim">Görev ya da sipariş atanınca bildirim buraya gider</span></div>
          <div class="alan"><label>Yetki</label>
            <select id="p-rol">
              ${Object.entries(ROL_BILGI).map(([k, v]) =>
                `<option value="${k}">${kacis(v.ad)}</option>`).join('')}
            </select></div>
        </div>
        <div class="uyari-serit bilgi" id="p-rol-bilgi" style="margin-top:4px">
          <span class="ikon">ⓘ</span><div>${kacis(ROL_BILGI.TEDARIK.aciklama)}</div>
        </div>
      </div>`,
    acilis: (pen) => {
      // Kapalı hesap yeniden açılır ya da açık hesap kapatılır (kapatınca oturumu düşer)
      pen.querySelectorAll('[data-p-aktif]').forEach((b) => {
        b.onclick = async () => {
          try { await api('/api/personel/' + b.dataset.pAktif, { method: 'PUT', govde: { aktif: b.dataset.deger === '1' } }); }
          catch (e) { bildir(e.message, 'hata'); return; }
          bildir(b.dataset.deger === '1' ? 'Hesap açıldı' : 'Hesap kapatıldı', 'basari');
          personelPenceresi();
        };
      });
      // Adres değişince hemen kaydedilir; boş bırakılırsa o kişiye mail gitmez
      pen.querySelectorAll('[data-p-eposta]').forEach((inp) => {
        inp.onchange = async () => {
          try { await api('/api/personel/' + inp.dataset.pEposta, { method: 'PUT', govde: { eposta: inp.value.trim() } }); }
          catch (e) { bildir(e.message, 'hata'); return; }
          bildir('E-posta kaydedildi', 'basari');
        };
      });
      const sec = pen.querySelector('#p-rol');
      sec.onchange = () => {
        pen.querySelector('#p-rol-bilgi div').textContent =
          (ROL_BILGI[sec.value] || {}).aciklama || '';
      };
    },
    dugmeler: [
      { ad: 'Kapat', sinif: 'dg-hayalet' },
      { ad: 'Kullanıcı ekle', sinif: 'dg-ana', tik: async () => {
        const kod = document.getElementById('p-kod').value.trim();
        const ad = document.getElementById('p-ad').value.trim();
        const pin = document.getElementById('p-pin').value;
        const rol = document.getElementById('p-rol').value;
        const eposta = document.getElementById('p-eposta').value.trim();
        if (!kod || !ad || pin.length < 6) {
          bildir('Kod, ad ve en az 6 haneli PIN gerekli', 'hata'); return false;
        }
        try {
          await api('/api/personel', { method: 'POST', govde: { kod, ad, pin, rol, eposta } });
          await baglantiKarti({ kod, ad, rol, pin });
          return true;
        } catch (e) { bildir(e.message, 'hata'); return false; }
      } },
    ],
  });
}

/**
 * Kullanıcı açıldıktan sonra ona verilecek bağlantı bilgisi.
 * Personel başka bir bilgisayardan bağlanacaksa asıl soru adres; bunu
 * hesabı açar açmaz göstermek, sonra aramaktan iyidir.
 */
async function baglantiKarti(u) {
  const sn = durum.sunucu || {};
  const adres = sn.yerel_ad ? `http://${sn.yerel_ad}:${sn.port || 7311}` : '(sunucu adresi okunamadı)';
  const uzak = sn.uzak_ip ? `http://${sn.uzak_ip}:${sn.port || 7311}` : null;
  const rol = ROL_BILGI[u.rol] || { ad: u.rol, aciklama: '' };

  return new Promise((coz) => {
    pencere({
      baslik: u.ad + ' eklendi',
      govde: `
        <div class="uyari-serit bilgi" style="margin-bottom:14px">
          <span class="ikon">ⓘ</span>
          <div>Bu bilgileri kullanıcıya iletin. Kendi bilgisayarından tarayıcıyı
          açıp adresi yazması yeterli; kurulum yapmasına gerek yok.</div>
        </div>
        <div class="fark-listesi">
          <div class="fark-satir"><b>Ofis ağından adres</b><br><span class="mono">${kacis(adres)}</span></div>
          ${uzak ? `<div class="fark-satir"><b>Ofis dışından</b><br><span class="mono">${kacis(uzak)}</span>
            <div class="yardim">Tailscale kurulu ve aynı hesaba bağlı cihazlarda çalışır.</div></div>` : ''}
          <div class="fark-satir"><b>Kullanıcı kodu</b><br><span class="mono">${kacis(u.kod)}</span></div>
          <div class="fark-satir"><b>PIN</b><br><span class="mono">${kacis(u.pin)}</span></div>
          <div class="fark-satir"><b>Yetki</b><br>${kacis(rol.ad)} · ${kacis(rol.aciklama)}</div>
        </div>
        <div class="uyari-serit dikkat" style="margin-top:14px">
          <span class="ikon">⚠</span>
          <div><b>Sunucu açık olmalı.</b> Bu bilgisayar kapalıysa ya da Vortex
          penceresi kapatılmışsa kimse bağlanamaz.${uzak
            ? ' Ofis dışından bağlanacaksa o cihazda da Tailscale kurulu olmalı.'
            : ' Bağlanacak cihaz aynı ofis ağında olmalı.'}</div>
        </div>`,
      dugmeler: [
        { ad: 'Panoya kopyala', sinif: 'dg-sade', kapatir: false, tik: async () => {
          const metin = ['Vortex Portal', 'Adres: ' + adres,
            ...(uzak ? ['Ofis dışından: ' + uzak] : []),
            'Kullanıcı: ' + u.kod, 'PIN: ' + u.pin, 'Yetki: ' + rol.ad].join('\n');
          try { await navigator.clipboard.writeText(metin); bildir('Kopyalandı', 'basari'); }
          catch { bildir('Kopyalanamadı, elle yazın', 'hata'); }
          return false;
        } },
        { ad: 'Tamam', sinif: 'dg-ana' },
      ],
      kapanista: () => coz(true),
    });
  });
}

async function yetkiPenceresi(teklifId) {
  const [personel, atanan] = await Promise.all([
    api('/api/personel').then((r) => r.liste), api('/api/tedarik/' + teklifId + '/atama')]);
  const tedarikPersoneli = personel.filter((u) => ['TEDARIK', 'OFIS'].includes(u.rol) && u.aktif);
  const atananId = new Set(atanan.map((a) => a.kullanici_id));

  if (!tedarikPersoneli.length) {
    bildir('Önce tedarik personeli tanımlayın', 'hata');
    return;
  }

  pencere({
    baslik: 'Bu siparişe yetki ver',
    govde: `<div class="yardim" style="margin-bottom:12px">
        İşaretlenen personel bu siparişin kalemlerini görür ve tedarik adedi girer.
        Başka hiçbir ekrana ulaşamaz.</div>
      <div class="secim-kutu">${tedarikPersoneli.map((u) => `
        <label class="secim"><input type="checkbox" data-p="${u.id}"
          ${atananId.has(u.id) ? 'checked' : ''}> ${kacis(u.ad)}
          <span style="color:var(--metin-3)">· ${kacis(u.kod)}</span></label>`).join('')}</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kaydet', sinif: 'dg-ana', tik: async () => {
        for (const el of document.querySelectorAll('[data-p]')) {
          const id = Number(el.dataset.p);
          const vardi = atananId.has(id);
          if (el.checked === vardi) continue;
          await api('/api/tedarik/' + teklifId + '/atama',
            { method: 'POST', govde: { kullanici_id: id, kaldir: !el.checked } });
        }
        bildir('Yetkiler güncellendi', 'basari');
        return true;
      } },
    ],
  });
}

/**
 * Tedarik raporu. İki sayfa:
 *
 * · Kalemler: her ürün için gerekli, gelen, eksik ve hangi tedarikçiden
 *   ne kadar geldiği. Tedarikçiler sütun sütun açılır, elle hazırladığınız
 *   tabloyla aynı düzen.
 * · Tedarikçi özeti: kim ne kadar verdi, kaç kalemde.
 *
 * İÇ KULLANIMDIR. Tedarikçi kimliği hiçbir dış belgeye çıkmaz; dosya adında
 * bu yüzden İÇ-KULLANIM geçer.
 */
async function tedarikExcel(katman = 'SIRKET') {
  if (!D || !D.kalemler.length) { bildir('Dışa aktarılacak kalem yok', 'hata'); return; }
  if (dDegisti) { bildir('Önce kaydedin; Excel kayıtlı tedarik bilgisiyle üretilir', 'hata'); return; }
  /* Satış fiyatı tıklanan katmanın fiyatıdır: şirket düğmesi şirket satış
     fiyatını, aracı düğmesi aracı satış fiyatını yazar. Tedarik personeline
     fiyat gelmez. */
  const fiyatli = !sinirli();
  const V = fiyatli ? await api(`/api/tedarik/${D.teklif.id}?katman=${katman}`) : D;
  const araci = fiyatli && V.satis && V.satis.katman === 'ARACI';
  if (araci && !V.satis.teklif_no) { bildir('Bu siparişin aracı kopyası yok', 'hata'); return; }
  const belgeNo = araci ? V.satis.teklif_no : V.teklif.teklif_no;

  // Sütunlar: bu siparişte fiilen kullanılmış tedarikçiler
  const kullanilan = [];
  for (const k of V.kalemler) {
    for (const t of k.tedarikler) {
      if (t.tedarikci_ad && !kullanilan.includes(t.tedarikci_ad)) kullanilan.push(t.tedarikci_ad);
    }
  }
  kullanilan.sort((a, b) => a.localeCompare(b, 'tr'));

  let tSiparis = 0, tTemin = 0, tEksik = 0;
  const satirlar = V.kalemler.map((k) => {
    const paylar = kullanilan.map((ad) =>
      k.tedarikler.filter((t) => t.tedarikci_ad === ad).reduce((a, t) => a + Number(t.adet), 0) || '');
    const temel = [k.urun_adi, k.firma || '', k.mensei || '', Number(k.gerekli),
      ...paylar, Number(k.gelen), k.eksik ? Number(k.eksik) : '', k.fazla ? Number(k.fazla) : '',
      k.tamam ? 'TAMAM' : 'açık'];
    if (!fiyatli) return temel;
    const f = Number(k.birim_fiyat_usd) || 0;
    const sip = f * Number(k.gerekli);
    const tem = f * Math.min(Number(k.gelen), Number(k.gerekli));   // sipariş adedini aşan değere girmez
    const eks = f * Number(k.eksik || 0);
    tSiparis += sip; tTemin += tem; tEksik += eks;
    const yuv = (v) => Math.round(v * 100) / 100;
    return [...temel, yuv(f), yuv(sip), yuv(tem), eks ? yuv(eks) : ''];
  });

  const o = V.ozet;
  const tedarikciSayfasi = V.tedarikciler.map((t) => [t.ad, Number(t.adet), t.kalem,
    o.gelen > 0 ? Number(((t.adet / o.gelen) * 100).toFixed(1)) : 0]);
  const fiyatEtiket = araci ? 'Aracı satış' : 'Şirket satış';
  const yuv = (v) => Math.round(v * 100) / 100;

  excelTablo({
    dosya: `Tedarik_${belgeNo}_${new Date().toISOString().slice(0, 10)}_IC-KULLANIM.xlsx`,
    sayfalar: [
      {
        ad: 'Kalemler',
        ustBilgi: raporUstBilgi('TEDARİK DURUMU — İÇ KULLANIM', [
          ['Sipariş', belgeNo],
          ...(fiyatli ? [['Fiyatlar', araci ? 'Aracı satış fiyatı (USD)' : 'Şirket satış fiyatı (USD)']] : []),
          ['Müşteri', V.teklif.musteri_unvan || ''],
          ['Gerekli', o.gerekli], ['Temin edilen', o.gelen],
          ['Eksik', o.eksik], ['Fazla', o.fazla],
          ['Açık kalem', o.acik + ' / ' + o.kalem_sayisi],
          ...(fiyatli ? [
            [`Sipariş mal tutarı (${fiyatEtiket}, navlun hariç, USD)`, yuv(tSiparis)],
            [`Temin edilen değer (USD)`, yuv(tTemin)],
            [`Eksik kalan değer (USD)`, yuv(tEksik)],
          ] : []),
        ]),
        basliklar: ['Ürün', 'Marka', 'Menşe', 'Gerekli', ...kullanilan,
          'Temin edilen', 'Eksik', 'Fazla', 'Durum',
          ...(fiyatli ? [`${fiyatEtiket} birim (USD)`, 'Sipariş tutarı (USD)', 'Temin edilen değer (USD)', 'Eksik değer (USD)'] : [])],
        satirlar,
      },
      {
        ad: 'Tedarikçi özeti',
        basliklar: ['Tedarikçi', 'Toplam adet', 'Kalem sayısı', 'Pay %'],
        satirlar: tedarikciSayfasi,
      },
    ],
  });
}
