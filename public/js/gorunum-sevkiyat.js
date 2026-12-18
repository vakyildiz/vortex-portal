/* Vortex — Sevkiyat listesi ve düzenleyici
 *
 * Sevkiyat FİZİKSEL bir gönderidir. Birden fazla siparişin kalemlerini
 * taşıyabilir; her kalem hangi siparişe ait olduğunu unutmaz. Tahsilat
 * her zaman siparişe bağlı kalır, böylece kutular birleşse de hesaplar ayrılmaz.
 */
import {
  durum, api, usd, para, sayi, tarih, bugun, kacis, bildir, pencere, onay, gecikmeli,
  siraOk, siralaListe, siralamayiBagla,
} from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';
import { ciUret, packingListUret } from './cikti.js';
import { avansDagitPenceresi } from './avans-dagit.js';
import { miadDuzelt } from '/calc.mjs';

const DURUM_RENK = {
  'Hazırlanıyor': 'et-amber', 'Yolda': 'et-mavi',
  'Teslim Edildi': 'et-yesil', 'İptal': 'et-kirmizi',
};
const durumEt = (d) => `<span class="etiket ${DURUM_RENK[d] || 'et-notr'}">${kacis(d)}</span>`;

/* ══════════════════════════════════════════════════════════════════════ */

// Teslim edilen gönderileri gösterme seçimi bu tarayıcıda hatırlanır
let svTeslim = (() => { try { return localStorage.getItem('bsp_sevkiyat_teslim') === '1'; } catch { return false; } })();

export async function sevkiyatListesi(kap) {
  const rol = durum.kullanici.rol;
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Sevkiyatlar</h1><div class="alt" id="sv-alt">—</div></div>
    <div class="sag">
      <label class="secim" style="font-size:12.5px"><input type="checkbox" id="sv-teslim" ${svTeslim ? 'checked' : ''}> Teslim edilenleri göster</label>
      ${rol === 'ARACI' ? '' : '<button class="dg dg-ana" id="sv-yeni">＋ Yeni sevkiyat</button>'}
    </div>
  </div>
  <div class="icerik">
    ${rol === 'ARACI' ? `
    <div class="uyari-serit bilgi" style="margin-bottom:16px">
      <span class="ikon">ⓘ</span>
      <div><b>Gönderi tektir, şirket tarafında oluşur.</b><br>
      Kutular, adetler, parti ve miad ortaktır; ayrılan yalnız fiyattır.
      Aracı sevkiyat açmaz: bir gönderiyi açıp <b>Şirketten çek</b> düğmesiyle
      kendi fiyatlarınızla faturanızı üretirsiniz. Böylece aynı sipariş için
      iki sevkiyat oluşmaz.</div>
    </div>` : ''}
    <div class="kart"><div class="kart-govde sıkı" id="sv-liste"></div></div>
  </div>`;

  const liste = kap.querySelector('#sv-liste');
  kap.querySelector('#sv-teslim').onchange = (e) => {
    svTeslim = e.target.checked;
    try { localStorage.setItem('bsp_sevkiyat_teslim', svTeslim ? '1' : ''); } catch { /* depolama kapalı */ }
    yukle();
  };
  let svVeri = [];
  const svSira = { alan: 'sevk_tarihi', yon: -1 };
  const yukle = async () => {
    liste.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
    /* Sevkiyat fiziksel bir gönderidir; katmana göre ikiye bölünmez.
       Aracı kullanıcısı bütün gönderileri görür ve kendi belgesini üretir.
       Şirket kullanıcısı aracı katmanına ait olanları göremez. */
    const hepsi = await api('/api/sevkiyat');
    const tumu = rol === 'ARACI' ? hepsi : hepsi.filter((r) => r.katman === 'SIRKET');
    // Teslim edilenler varsayılan olarak gizli; liste devam eden gönderilerle sade kalır
    const gizli = tumu.filter((r) => r.durum === 'Teslim Edildi').length;
    const rows = svTeslim ? tumu : tumu.filter((r) => r.durum !== 'Teslim Edildi');
    kap.querySelector('#sv-alt').textContent =
      `${sayi(rows.length)} gönderi` + (new Set(rows.map((r) => r.para_birimi || 'USD')).size > 1 ? ''
        : ` · toplam ${para(rows.reduce((a, r) => a + r.tutar, 0), rows[0] && rows[0].para_birimi, 0)}`)
      + (!svTeslim && gizli ? ` · ${gizli} teslim edilen gizli` : '');
    if (!rows.length) {
      liste.innerHTML = rol === 'ARACI'
        ? bosKutu('Sevkiyat yok',
            'Gönderiler şirket tarafında oluşturulur. Şirket bir sevkiyat açtığında '
            + 'burada görünür ve "Şirketten çek" ile kendi belgenizi üretirsiniz.')
        : bosKutu('Sevkiyat yok',
            'Onaylanmış siparişlerden sevkiyat oluşturabilirsiniz.',
            `<button class="dg dg-ana" id="sv-yeni2">＋ Yeni sevkiyat</button>`);
      const b = liste.querySelector('#sv-yeni2');
      if (b) b.onclick = yeniSevkiyat;
      return;
    }
    svVeri = rows;
    ciz();
  };

  const ciz = () => {
    siralaListe(svVeri, svSira.alan, svSira.yon);
    liste.innerHTML = `<div class="tablo-sar"><table class="t">
      <thead><tr>
        <th data-s="sevkiyat_no">Sevkiyat No${siraOk(svSira, 'sevkiyat_no')}</th>
        <th data-s="musteri_unvan">Müşteri${siraOk(svSira, 'musteri_unvan')}</th>
        <th data-s="sevk_tarihi">Tarih${siraOk(svSira, 'sevk_tarihi')}</th>
        <th data-s="durum">Durum${siraOk(svSira, 'durum')}</th>
        <th class="orta" data-s="teklif_sayisi">Sipariş${siraOk(svSira, 'teklif_sayisi')}</th>
        <th class="sag" data-s="satir_sayisi">Kalem${siraOk(svSira, 'satir_sayisi')}</th>
        <th class="sag" data-s="tutar">Tutar${siraOk(svSira, 'tutar')}</th>
        <th data-s="tasiyici">Taşıyıcı${siraOk(svSira, 'tasiyici')}</th>
      </tr></thead>
      <tbody>${svVeri.map((r) => `
        <tr class="tiklanir" data-id="${r.id}">
          <td class="mono kalin">${kacis(r.sevkiyat_no)}</td>
          <td>${kacis(r.musteri_unvan || '—')}</td>
          <td style="white-space:nowrap;color:var(--metin-2)">${tarih(r.sevk_tarihi)}</td>
          <td>${durumEt(r.durum)}</td>
          <td class="orta">${r.teklif_sayisi > 1
            ? `<span class="etiket et-mor" title="Bu gönderi birden fazla siparişin kalemlerini taşıyor">${r.teklif_sayisi} sipariş</span>`
            : `<span style="color:var(--metin-3)">1</span>`}</td>
          <td class="sag sayi">${r.satir_sayisi}</td>
          <td class="sag sayi kalin">${para(r.tutar, r.para_birimi)}</td>
          <td style="color:var(--metin-2);font-size:12.5px">${kacis(r.tasiyici || '—')}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;
    siralamayiBagla(liste, svSira, ciz);
    liste.querySelectorAll('[data-id]').forEach((tr) => {
      tr.onclick = () => git('sevkiyat-detay', tr.dataset.id);
    });
  };

  /* Yeni sevkiyat her zaman ŞİRKET katmanında açılır: gönderi fizikseldir
     ve tektir. Aracı kendi kopyasını oluşturmaz, aynı gönderiden kendi
     belgesini üretir. */
  const yeniB = kap.querySelector('#sv-yeni');
  if (yeniB) yeniB.onclick = () => yeniSevkiyat('SIRKET');
  await yukle();
}

/* ── YENİ SEVKİYAT: kalem seçme ───────────────────────────────────────── */
async function yeniSevkiyat() {
  const bekleyen = await api('/api/sevk-bekleyen?katman=SIRKET');
  if (!bekleyen.length) { bildir('Sevk bekleyen sipariş yok', 'hata'); return; }
  // Müşteriye göre grupla: tek sevkiyatta yalnızca aynı müşteri birleşebilir
  const musteriler = new Map();
  for (const g of bekleyen) {
    const k = g.teklif.musteri_id ?? 0;
    if (!musteriler.has(k)) musteriler.set(k, { ad: g.teklif.musteri_unvan || '(müşterisiz)', gruplar: [] });
    musteriler.get(k).gruplar.push(g);
  }
  sevkiyatOlusturPenceresi({ baslik: 'Yeni sevkiyat', musteriler: [...musteriler.values()] });
}

/* ══════════════════════════════════════════════════════════════════════
   SEVKİYAT OLUŞTURMA PENCERESİ
   Sipariş ekranı da sevkiyat listesi de bunu kullanır; kurallar tek yerde.

   - Gönderilecek adet tedarik edilenden gelir (tedarik − önceden sevk).
   - Siparişten eksik ya da fazla kalan her satır işaretlenir, altta özetlenir.
   - Eksik kalan adetler için üç seçenek vardır: "kapat ve yeni teklif aç",
     "yalnız kapat" ve "kısmi sevkiyat" (14.12.2026). Kısmi
     sevkiyatta hiçbir şey kapanmaz: proforma ve tutarı aynen kalır, kalan
     adetler stokta müşteriye ayrılmış görünür ve sonraki sevkiyatta seçilir.
   - Fazla gönderilen adet aynı birim fiyatla faturalanır.
   - Eksik ya da fazla varsa oluşturmadan önce pencere içinde ayrıca onay
     istenir (onay penceresi bu pencerenin yerine açılıp girilenleri
     sildiği için ikinci adım aynı pencerede gösterilir).
   ══════════════════════════════════════════════════════════════════════ */
export function sevkiyatOlusturPenceresi({ baslik, musteriler }) {
  const secenekler = musteriler.filter((m) => m.gruplar.some((g) => g.satirlar.some((r) => r.kalan > 0)));
  if (!secenekler.length) { bildir('Sevk bekleyen kalem yok', 'hata'); return; }
  let secili = 0;
  let onayBekliyor = false;
  const paraGorur = durum.kullanici.rol !== 'OFIS';

  const kapat = pencere({
    baslik,
    genis: true,
    govde: `
      <div id="sv-onay"></div>
      <div class="uyari-serit bilgi" style="margin-bottom:14px;font-size:12.5px">
        <span class="ikon">ⓘ</span>
        <div>Gönderilecek adetler <b>tedarik edilen</b> miktardan önerildi. Siparişte eksik kalan adetler
        için seçim yaparsınız: <b>kapatılır</b> (cari buna göre düzelir) ya da <b>kısmi sevkiyat</b> olarak
        açık kalır (proforma değişmez, kalanlar stokta müşteriye ayrılır). Fazla gönderilen adet aynı birim
        fiyatla faturalanır.${paraGorur ? ' Önceden alınmış ödeme yeni tutarı aşarsa fark müşterinin avansına geçer.' : ''}</div>
      </div>
      ${secenekler.length > 1 ? `
      <div class="alan" style="margin-bottom:14px">
        <label>Müşteri</label>
        <select id="sv-musteri">${secenekler.map((m, i) =>
          `<option value="${i}">${kacis(m.ad)} · ${m.gruplar.length} sipariş bekliyor</option>`).join('')}</select>
      </div>` : ''}
      <div id="sv-kalemler"></div>
      <div id="sv-ozet" style="margin-top:6px"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Sevkiyat oluştur', sinif: 'dg-ana', kapatir: false, tik: async () => {
        const o = ozetHesapla();
        if (!o.satirlar.length) { bildir('En az bir kalem seçin', 'hata'); return false; }

        // Eksik ya da fazla varsa önce aynı pencerede onay. Kısmi sevkiyatta
        // eksik hiçbir şeyi kapatmaz; yalnız fazla gönderim onay ister.
        const kismi = o.eksikAdet > 0 && secim() === 'acik';
        if (((o.eksikAdet > 0 && !kismi) || o.fazlaAdet > 0) && !onayBekliyor) {
          onayBekliyor = true;
          onayCiz(o);
          return false;
        }

        const dugme = document.querySelector('.pencere-alt .dg-ana');
        if (dugme) { dugme.disabled = true; dugme.textContent = 'Oluşturuluyor…'; }
        try {
          const yeni = await api('/api/sevkiyat', { govde: { satirlar: o.satirlar, katman: 'SIRKET', eksik_kapat: !kismi } });
          const yeniTeklifler = [];
          if (o.eksikAdet > 0 && secim() === 'teklif' && yeni.kapanis) {
            for (const t of yeni.kapanis.teklifler.filter((x) => x.kalem_sayisi > 0)) {
              try {
                const yt = await api(`/api/sevkiyat/${yeni.sevkiyat.id}/eksik-teklif`, { govde: { teklif_id: t.id } });
                yeniTeklifler.push({ kaynak: t.teklif_no, id: yt.teklif.id, no: yt.teklif.teklif_no });
              } catch (e) { bildir(`${t.teklif_no} için yeni teklif açılamadı: ${e.message}`, 'hata'); }
            }
          }
          kapat();
          sonucPenceresi(yeni, yeniTeklifler, paraGorur);
          // Engellemeyen uyumsuzluklar (teslim/ödeme koşulu, eksik aracı kopyası)
          for (const u of yeni.uyarilar || []) bildir('Uyarı: ' + u, 'hata');
        } catch (e) {
          if (dugme) { dugme.disabled = false; dugme.textContent = 'Sevkiyat oluştur'; }
          bildir(e.message, 'hata');
        }
        return false;
      } },
    ],
    acilis: () => {
      const sm = document.getElementById('sv-musteri');
      if (sm) sm.onchange = (e) => { secili = Number(e.target.value); onayBekliyor = false; ciz(); };
      ciz();
    },
  });

  function secim() {
    const r = document.querySelector('input[name="sv-eksik"]:checked');
    return r ? r.value : 'teklif';
  }

  function ciz() {
    const m = secenekler[secili];
    // Tutarlar siparişin para biriminde; USD ve EUR sipariş aynı gönderide birleşmez
    const pbler = new Set(m.gruplar.map((g) => g.teklif.para_birimi || 'USD'));
    durum.paraBirimi = pbler.size === 1 ? [...pbler][0] : 'USD';
    document.getElementById('sv-onay').innerHTML = '';
    document.getElementById('sv-kalemler').innerHTML = m.gruplar
      .filter((g) => g.satirlar.some((r) => r.kalan > 0))
      .map((g) => `
      <div style="margin-bottom:16px" data-grup="${g.teklif.id}">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <span class="mono kalin">${kacis(g.teklif.teklif_no)}</span>
          <span class="etiket et-notr" style="color:${kacis(g.teklif.sirket_renk)}">${kacis(g.teklif.sirket_kod)}</span>
          <span style="font-size:12px;color:var(--metin-3)">${tarih(g.teklif.tarih)}</span>
          <div style="flex:1"></div>
          <button class="dg dg-hayalet dg-k" data-tedarik-al="${g.teklif.id}" title="Her satıra elde olan kadarını yaz">Tedarik edileni al</button>
        </div>
        <div class="tablo-sar"><table class="t">
          <thead><tr>
            <th style="width:34px" class="orta">✓</th><th>Ürün</th>
            <th class="sag" style="width:70px">Sipariş</th>
            <th class="sag" style="width:78px">Tedarik</th>
            <th class="sag" style="width:78px">Önceden</th>
            <th class="sag" style="width:90px">Bu gönderi</th>
            <th style="width:112px">Durum</th>
          </tr></thead>
          <tbody>${g.satirlar.filter((r) => r.kalan > 0).map((r) => {
            const kalem = {
              teklif_id: g.teklif.id, teklif_satiri_id: r.teklif_satiri_id,
              barkod: r.barkod, urun_adi: r.urun_adi, firma: r.firma,
              mensei: r.mensei, etken_madde: r.etken_madde,
              birim_fiyat_usd: r.birim_fiyat_usd, siparis_adet: r.siparis_adet,
            };
            const eldeki = r.eldeki ?? 0;
            const meta = { kalan: r.kalan, eldeki, fiyat: Number(r.birim_fiyat_usd) || 0, teklif_no: g.teklif.teklif_no };
            return `<tr data-kalem='${kacis(JSON.stringify(kalem))}' data-meta='${kacis(JSON.stringify(meta))}'>
              <td class="orta"><input type="checkbox" data-sec ${eldeki > 0 ? 'checked' : ''}
                style="width:15px;height:15px;accent-color:var(--vurgu)"></td>
              <td style="font-size:12.5px">${kacis(r.urun_adi)}</td>
              <td class="sag sayi" style="color:var(--metin-3)">${sayi(r.siparis_adet)}${r.kapatilan > 0
                ? `<div style="font-size:10.5px">−${sayi(r.kapatilan)} kapalı</div>` : ''}</td>
              <td class="sag sayi">${sayi(r.tedarik_edilen)}</td>
              <td class="sag sayi" style="color:var(--metin-3)">${sayi(r.sevk_edilen)}</td>
              <td class="sag"><input type="number" data-adet value="${eldeki}" min="0" step="1"
                style="width:80px;text-align:right;padding:5px 7px;border:1px solid var(--cizgi);border-radius:7px;background:var(--yuzey)"></td>
              <td data-durum></td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>
      </div>`).join('');

    const kap = document.getElementById('sv-kalemler');
    kap.querySelectorAll('input').forEach((i) => {
      i.addEventListener('input', () => { onayBekliyor = false; document.getElementById('sv-onay').innerHTML = ''; guncelle(); });
      i.addEventListener('change', () => { onayBekliyor = false; document.getElementById('sv-onay').innerHTML = ''; guncelle(); });
    });
    kap.querySelectorAll('[data-tedarik-al]').forEach((b) => {
      b.onclick = () => {
        b.closest('[data-grup]').querySelectorAll('tbody tr').forEach((tr) => {
          const meta = JSON.parse(tr.dataset.meta);
          tr.querySelector('[data-adet]').value = meta.eldeki;
          tr.querySelector('[data-sec]').checked = meta.eldeki > 0;
        });
        onayBekliyor = false; guncelle();
      };
    });
    guncelle();
  }

  function ozetHesapla() {
    const o = { satirlar: [], adet: 0, tutar: 0, eksikAdet: 0, eksikKalem: 0, eksikTutar: 0,
      fazlaAdet: 0, fazlaKalem: 0, fazlaTutar: 0, tedariktenFazla: 0, siparisler: new Set(), eksikler: [], fazlalar: [] };
    const gruplar = [...document.querySelectorAll('#sv-kalemler [data-grup]')];
    // Önce hangi siparişlerin gönderiye girdiği bulunur; kapanış yalnız onlarda olur
    for (const g of gruplar) {
      const girer = [...g.querySelectorAll('tbody tr')].some((tr) =>
        tr.querySelector('[data-sec]').checked && Number(tr.querySelector('[data-adet]').value) > 0);
      if (girer) o.siparisler.add(g.dataset.grup);
    }
    for (const g of gruplar) {
      const dahil = o.siparisler.has(g.dataset.grup);
      g.querySelectorAll('tbody tr').forEach((tr) => {
        const meta = JSON.parse(tr.dataset.meta);
        const secili = tr.querySelector('[data-sec]').checked;
        const adet = secili ? Math.max(Number(tr.querySelector('[data-adet]').value) || 0, 0) : 0;
        const fark = adet - meta.kalan;
        const hucre = tr.querySelector('[data-durum]');
        let html = '';
        if (!dahil) {
          html = '<span style="font-size:11.5px;color:var(--metin-3)">gönderiye girmiyor</span>';
        } else if (fark < -1e-9) {
          html = `<span class="etiket et-amber">Eksik ${sayi(-fark)}</span>`;
          o.eksikAdet += -fark; o.eksikKalem++; o.eksikTutar += -fark * meta.fiyat;
          o.eksikler.push({ ad: JSON.parse(tr.dataset.kalem).urun_adi, adet: -fark, no: meta.teklif_no });
        } else if (fark > 1e-9) {
          html = `<span class="etiket et-mor">Fazla ${sayi(fark)}</span>`;
          o.fazlaAdet += fark; o.fazlaKalem++; o.fazlaTutar += fark * meta.fiyat;
          o.fazlalar.push({ ad: JSON.parse(tr.dataset.kalem).urun_adi, adet: fark, no: meta.teklif_no });
        } else {
          html = '<span class="etiket et-yesil">Tam</span>';
        }
        if (dahil && adet > meta.eldeki + 1e-9) {
          html += `<div style="font-size:10.5px;color:var(--kirmizi);margin-top:2px">tedarikten ${sayi(adet - meta.eldeki)} fazla</div>`;
          o.tedariktenFazla += adet - meta.eldeki;
        }
        hucre.innerHTML = html;
        tr.style.background = !dahil ? '' : fark < -1e-9
          ? 'color-mix(in srgb,var(--amber) 6%,transparent)'
          : fark > 1e-9 ? 'color-mix(in srgb,var(--mor) 6%,transparent)' : '';
        if (adet > 0) {
          o.satirlar.push({ ...JSON.parse(tr.dataset.kalem), sevk_adet: adet });
          o.adet += adet; o.tutar += adet * meta.fiyat;
        }
      });
    }
    return o;
  }

  function guncelle() {
    const o = ozetHesapla();
    const dugme = document.querySelector('.pencere-alt .dg-ana');
    if (dugme && !dugme.disabled) dugme.textContent = onayBekliyor ? 'Onaylıyorum, oluştur' : 'Sevkiyat oluştur';
    const eskiSecim = secim();
    document.getElementById('sv-ozet').innerHTML = `
      <div class="ozet-satir"><span class="e">Bu gönderi</span>
        <span class="d">${o.satirlar.length} kalem · ${sayi(o.adet)} adet${paraGorur ? ` · ${usd(o.tutar)}` : ''}</span></div>
      ${o.eksikAdet > 0 ? `
      <div class="uyari-serit dikkat" style="margin-top:10px">
        <span class="ikon">⚠</span>
        <div><b>Eksik:</b> ${o.eksikKalem} kalemde ${sayi(o.eksikAdet)} adet${paraGorur ? ` (${usd(o.eksikTutar)})` : ''}.
        ${eskiSecim === 'acik'
          ? 'Bu adetler siparişte <b>açık kalacak</b>; proforma kapanmaz, kalanlar stokta müşteriye ayrılmış görünür.'
          : 'Bu adetler sevkiyatla birlikte siparişten kapatılacak ve faturalanmayacak.'}
        <div style="margin-top:9px;display:flex;flex-direction:column;gap:6px">
          <label style="display:flex;gap:8px;align-items:center;cursor:pointer">
            <input type="radio" name="sv-eksik" value="teklif" ${eskiSecim === 'teklif' ? 'checked' : ''}>
            <span><b>Kapat ve eksikler için yeni teklif oluştur</b> (eski birim fiyatlarla, taslak olarak)</span></label>
          <label style="display:flex;gap:8px;align-items:center;cursor:pointer">
            <input type="radio" name="sv-eksik" value="kapat" ${eskiSecim === 'kapat' ? 'checked' : ''}>
            <span>Yalnız kapat</span></label>
          <label style="display:flex;gap:8px;align-items:center;cursor:pointer">
            <input type="radio" name="sv-eksik" value="acik" ${eskiSecim === 'acik' ? 'checked' : ''}>
            <span><b>Kısmi sevkiyat</b>: proforma açık kalsın, kalanlar stokta müşteriye ayrılsın, sonra gönderilsin</span></label>
        </div></div>
      </div>` : ''}
      ${o.fazlaAdet > 0 ? `
      <div class="uyari-serit" style="margin-top:10px;background:var(--mor-yumusak);color:var(--mor)">
        <span class="ikon">⚠</span>
        <div><b>Fazla:</b> ${o.fazlaKalem} kalemde siparişten ${sayi(o.fazlaAdet)} adet fazla gönderiliyor${paraGorur
          ? ` (${usd(o.fazlaTutar)})` : ''}. Aynı birim fiyatla faturalanacak, müşterinin borcu artacak.</div>
      </div>` : ''}
      ${o.tedariktenFazla > 0 ? `
      <div class="uyari-serit tehlike" style="margin-top:10px">
        <span class="ikon">⚠</span>
        <div>Tedarik edilenden ${sayi(o.tedariktenFazla)} adet fazla gönderiliyor. Elde olmayan mal belgeye yazılmış olur; adetleri kontrol edin.</div>
      </div>` : ''}`;
    document.querySelectorAll('input[name="sv-eksik"]').forEach((r) => {
      r.onchange = () => {
        // Kısmi sevkiyata geçince "kapatılacak" onayı geçersizleşir; metin yeniden çizilir
        onayBekliyor = false; document.getElementById('sv-onay').innerHTML = '';
        guncelle();
      };
    });
  }

  function onayCiz(o) {
    const liste = (dizi) => dizi.slice(0, 6).map((x) => `${kacis(x.ad)} (${sayi(x.adet)})`).join(', ')
      + (dizi.length > 6 ? ` ve ${dizi.length - 6} kalem daha` : '');
    const net = o.fazlaTutar - o.eksikTutar;
    document.getElementById('sv-onay').innerHTML = `
      <div class="uyari-serit tehlike" style="margin-bottom:14px">
        <span class="ikon">⚠</span>
        <div><b>Onayınız gerekiyor.</b>
          ${o.eksikAdet > 0 && secim() !== 'acik' ? `<div style="margin-top:6px"><b>${sayi(o.eksikAdet)} adet eksik</b> kapatılacak: ${liste(o.eksikler)}.</div>` : ''}
          ${o.fazlaAdet > 0 ? `<div style="margin-top:6px"><b>${sayi(o.fazlaAdet)} adet fazla</b> faturalanacak: ${liste(o.fazlalar)}.</div>` : ''}
          ${paraGorur ? `<div style="margin-top:6px">Sipariş tutarı yaklaşık <b>${(secim() === 'acik' ? o.fazlaTutar : net) < 0 ? '−' : '+'}${usd(Math.abs(secim() === 'acik' ? o.fazlaTutar : net))}</b> değişecek;
            cari buna göre düzelir.</div>` : ''}
          ${o.eksikAdet > 0 ? `<div style="margin-top:6px">${secim() === 'acik'
            ? `<b>${sayi(o.eksikAdet)} adet</b> siparişte açık kalacak (kısmi sevkiyat); proforma değişmez.`
            : secim() === 'kapat'
            ? 'Eksikler için yeni teklif <b>açılmayacak</b>.'
            : 'Eksikler için eski fiyatlarla <b>yeni taslak teklif açılacak</b>.'}</div>` : ''}
          <div style="margin-top:6px">Doğruysa aşağıdaki <b>Onaylıyorum, oluştur</b> düğmesine basın.</div>
        </div>
      </div>`;
    const dugme = document.querySelector('.pencere-alt .dg-ana');
    if (dugme) dugme.textContent = 'Onaylıyorum, oluştur';
    document.querySelector('.pencere-govde').scrollTop = 0;
  }
}

function sonucPenceresi(yeni, yeniTeklifler, paraGorur) {
  const k = yeni.kapanis;
  const kapananlar = k ? k.teklifler.filter((t) => t.kalem_sayisi > 0 || Math.abs(t.onceki - t.sonraki) > 0.005) : [];
  const tekYeni = yeniTeklifler.length === 1 ? yeniTeklifler[0] : null;
  pencere({
    baslik: 'Sevkiyat oluşturuldu · ' + yeni.sevkiyat.sevkiyat_no,
    govde: `
      ${kapananlar.length ? kapananlar.map((t) => `
        <div class="ozet-satir"><span class="e mono">${kacis(t.teklif_no)}</span>
          <span class="d">${t.kalem_sayisi ? `${t.kalem_sayisi} kalem, ${sayi(t.adet)} adet kapatıldı` : 'fazla gönderim faturalandı'}</span></div>
        ${paraGorur ? `
        <div class="ozet-satir"><span class="e">Sipariş tutarı</span>
          <span class="d">${usd(t.onceki)} → ${usd(t.sonraki)}</span></div>
        ${t.avansa_donen > 0 ? `<div class="ozet-satir"><span class="e">Avansa dönen</span>
          <span class="d" style="color:var(--mavi)">${usd(t.avansa_donen)}</span></div>` : ''}` : ''}`).join('')
      : yeni.kismi && yeni.kismi.adet > 0
        ? yeni.kismi.teklifler.filter((t) => t.adet > 0).map((t) => `
          <div class="ozet-satir"><span class="e mono">${kacis(t.teklif_no)}</span>
            <span class="d">Kısmi sevkiyat · ${t.kalem_sayisi} kalemde ${sayi(t.adet)} adet açık</span></div>`).join('')
          + `<div class="uyari-serit bilgi" style="margin-top:12px"><span class="ikon">ⓘ</span>
            <div>Proforma açık kaldı. Kalan adetler <b>Stok</b> ekranında müşteriye ayrılmış görünür;
            sonraki sevkiyatta listeden seçilir.</div></div>`
        : '<p style="color:var(--metin-2)">Sipariş adetleri tam gönderildi, kapanan eksik yok.</p>'}
      ${yeniTeklifler.length ? `
        <div class="uyari-serit bilgi" style="margin-top:14px">
          <span class="ikon">ⓘ</span>
          <div>Eksikler için yeni taslak teklif açıldı: ${yeniTeklifler.map((y) =>
            `<a href="#" data-teklif-ac="${y.id}" class="mono kalin">${kacis(y.no)}</a> (${kacis(y.kaynak)})`).join(', ')}.
            Fiyatlar eski siparişten kilitli geldi; bugünkü maliyetle marj eşiğin altındaysa teklif ekranında uyarı görürsünüz.</div>
        </div>` : ''}`,
    dugmeler: [
      ...(tekYeni ? [{ ad: 'Yeni teklifi aç', sinif: 'dg-sade', tik: () => git('teklif-detay', String(tekYeni.id)) }] : []),
      { ad: 'Sevkiyata git', sinif: 'dg-ana', tik: () => git('sevkiyat-detay', String(yeni.sevkiyat.id)) },
    ],
    acilis: (p) => {
      p.querySelectorAll('[data-teklif-ac]').forEach((a) => {
        a.onclick = (e) => { e.preventDefault(); git('teklif-detay', a.dataset.teklifAc); };
      });
    },
    kapanista: () => { if (durum.sayfa !== 'sevkiyat-detay' && durum.sayfa !== 'teklif-detay') git('sevkiyat-detay', String(yeni.sevkiyat.id)); },
  });
}

/* ══════════════════════════════════════════════════════════════════════
   SEVKİYAT DÜZENLEYİCİ
   ══════════════════════════════════════════════════════════════════════ */
let S = null;
let sDegisti = false;
let sonOnayNo = null;

let CARI = null;   // gönderinin müşterisinin cari özeti (tahsilat yetkisi olana)

export async function sevkiyatDuzenleyici(kap, id) {
  S = await api('/api/sevkiyat/' + Number(id));
  durum.paraBirimi = S.sevkiyat.para_birimi || 'USD';
  sDegisti = false;
  CARI = null;
  cizSevkiyat(kap);
  /* Müşteri cari durumu sağ özette. Tahsilat yetkisi olmayan (ofis, tedarik)
     görmez; sunucu da o ucu kapatır. Aracı kullanıcısı kendi defterini görür. */
  if (S.sevkiyat.musteri_id && (durum.yetkiler || {}).tahsilat !== false && durum.kullanici.rol !== 'TEDARIK') {
    try {
      const katman = durum.kullanici.rol === 'ARACI' ? 'ARACI' : 'SIRKET';
      const c = await api(`/api/tahsilat/cari?musteri=${S.sevkiyat.musteri_id}&katman=${katman}`);
      CARI = { ...c.ozet, katman, musteri_id: S.sevkiyat.musteri_id };
      if (document.getElementById('sv-ray')) sevkiyatRay();
    } catch { /* yetki yoksa ya da hata olursa cari kartı çıkmaz */ }
  }
}

/** Müşterinin cari durumu (cari ekstreyle aynı hesap): fatura, tahsil, açık fatura, avans, net, gecikme. */
function cariKarti() {
  if (!CARI) return '';
  const c = CARI;
  const pbler = Object.keys(c.para_birimleri || {});
  const tutar = (alan) => pbler.length > 1
    ? pbler.map((pb) => para(c.para_birimleri[pb][alan] || 0, pb)).join(' · ')
    : para((c.para_birimleri[pbler[0]] || {})[alan] || 0, pbler[0] || 'USD');
  const gec = c.gecikmeler || [];
  return `
  <div class="kart" style="margin-top:14px">
    <div class="kart-bas"><h2>Müşteri cari</h2>
      <div class="sag"><a href="#" id="sv-cari-ac" style="font-size:12px">Cariyi aç</a></div></div>
    <div class="kart-govde" style="padding:16px 18px">
      <div class="ozet-satir"><span class="e">Fatura toplamı</span><span class="d">${tutar('toplam')}</span></div>
      <div class="ozet-satir"><span class="e">Tahsil edilen</span><span class="d">${tutar('odenen')}</span></div>
      <div class="ozet-satir"><span class="e">Açık fatura bakiyesi</span><span class="d">${tutar('bakiye')}</span></div>
      ${Number(c.avans) > 0.005 ? `<div class="ozet-satir" id="sv-avans" style="cursor:pointer" title="Avansın nereden geldiğini ve nereye dağıtılacağını göster">
        <span class="e">Kullanılabilir avans <span style="color:var(--mavi)">· dağıt</span></span><span class="d" style="color:var(--mavi)">${tutar('avans')}</span></div>` : ''}
      <div class="ozet-satir vurgulu"><span class="e">NET BAKİYE</span><span class="d">${tutar('net_borc')}</span></div>
      ${gec.length ? `<div class="uyari-serit tehlike" style="margin-top:10px;font-size:12px;padding:9px 12px">
        <span class="ikon">⚠</span><div>${gec.map((x) => `${kacis(x.belge)} · vade ${tarih(x.vade_tarihi)} · ${x.gecikme_gun} gün · ${para(x.kalan, x.para_birimi)}`).join('<br>')}</div></div>` : ''}
      ${gonderiCarisi(c)}
    </div>
  </div>`;
}

/* Bu gönderinin kesinleşmiş CI'ı (tutar, mahsup, kalan) ve siparişlerinin
   takibi (faturalanmamış, peşin talep). Kesinleşmemişse borç doğmamıştır. */
function gonderiCarisi(c) {
  const f = (c.faturalar || []).find((x) => x.sevkiyat_id === S.sevkiyat.id);
  const idler = new Set(S.gruplar.map((g) => g.teklif.id));
  const takip = (c.takip || []).filter((t) => idler.has(t.teklif_id) || (c.kalemler || []).some((k) => k.id === t.teklif_id && idler.has(k.kaynak_teklif_id)));
  const renk = (b) => (b > 0.005 ? 'var(--kirmizi)' : b < -0.005 ? 'var(--yesil)' : 'var(--metin-2)');
  return `
      <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--cizgi)">
        <div class="yardim" style="margin-bottom:6px"><b>Bu gönderinin CI'ı</b></div>
        ${f ? `
        <div class="ozet-satir"><span class="e mono">${kacis(f.belge)}</span><span class="d">${para(f.tutar, f.para_birimi)}</span></div>
        ${f.paylar.length > 1 ? `<div class="yardim" style="margin:-4px 0 6px">${f.paylar.map((p) => `${kacis(p.teklif_no)} ${para(p.toplam, f.para_birimi)}`).join(' · ')}</div>` : ''}
        <div class="ozet-satir"><span class="e">Mahsup edilen</span><span class="d" style="color:var(--yesil)">${para(f.mahsup, f.para_birimi)}</span></div>
        <div class="ozet-satir vurgulu"><span class="e">GÖNDERİDEN KALAN</span>
          <span class="d" style="color:${renk(f.kalan)}">${f.kalan > 0.005 ? para(f.kalan, f.para_birimi) + ' borç' : 'kapandı'}</span></div>
        <div class="yardim">vade ${tarih(f.vade_tarihi)}${f.gecikme_gun > 0 ? ` · <span style="color:var(--kirmizi)">${f.gecikme_gun} gün gecikmiş</span>` : ''}</div>`
        : '<div class="yardim">CI kesinleşmedi; cari borç doğmadı. Rakamlar sipariş takibindedir.</div>'}
        ${takip.length ? `<div class="yardim" style="margin:10px 0 4px"><b>Sipariş takibi</b></div>${takip.map((t) => `
        <div class="ozet-satir"><span class="e mono">${kacis(t.teklif_no)}</span>
          <span class="d">${t.faturalanmamis > 0.005 ? para(t.faturalanmamis, t.para_birimi) + ' faturalanmamış' : 'faturalandı'}</span></div>
        ${t.pesin_odenen > 0.005 || t.pesin_talep > 0.005 ? `<div class="yardim" style="margin:-4px 0 6px">fatura öncesi ödeme ${para(t.pesin_odenen, t.para_birimi)}${t.pesin_talep > 0.005 ? ` · peşin ödeme talebi ${para(t.pesin_talep, t.para_birimi)}` : ''}</div>` : ''}`).join('')}` : ''}
        ${Number(c.avans) > 0.005 ? `<button class="dg dg-sade" id="sv-avans-dagit" style="margin-top:8px;width:100%">Kullanılabilir ${usd(c.avans)} avansı dağıt</button>` : ''}
      </div>`;
}

/** Bu kullanıcının katmanındaki kesinleşmiş CI (şirket kullanıcısı şirket, aracı aracı CI'ını keser). */
const faturaKatmani = () => (durum.kullanici.rol === 'ARACI' ? 'ARACI' : durum.kullanici.rol === 'SIRKET' ? 'SIRKET' : null);
const benimFaturam = () => (S.faturalar || []).find((f) => f.katman === faturaKatmani()) || null;

/* İç pazar gönderisinde Commercial Invoice ve Packing List yoktur;
   o belgeler ihracata aittir. */
const icSevkiyat = () => String((S.sevkiyat && S.sevkiyat.pazar) || '').toUpperCase() === 'IC';

function faturaAlani() {
  const k = faturaKatmani();
  const f = benimFaturam() || (!k ? (S.faturalar || []).find((x) => x.katman === 'SIRKET') : null);
  if (f) {
    return `<span class="etiket et-yesil" title="Kesinleştiren ${kacis(f.kesinlestiren || '')} · ${tarih(f.kesinlesme)}">CI kesin · ${kacis(f.belge_no)} · ${para(f.toplam, f.para_birimi)}</span>
      ${k ? '<button class="dg dg-hayalet" id="sv-ci-iptal" title="Kesinleşmiş CI\'yı iptal eder; gönderi yeniden düzenlenip yeniden kesilebilir">CI iptal</button>' : ''}`;
  }
  if (!k || S.sevkiyat.durum === 'İptal') return '';
  return `<button class="dg dg-sade" id="sv-kesinlestir" title="Belge no, tarih, tutar ve sipariş payları dondurulur; cari borç bu belgeden doğar">${k === 'ARACI' ? 'Aracı CI\'yı kesinleştir' : 'CI\'yı kesinleştir'}</button>`;
}

async function kesinlestir(kap) {
  const k = faturaKatmani();
  if (!await onay(`${k === 'ARACI' ? 'Aracı CI' : 'CI'} kesinleşecek: belge no, tarih, tutar ve sipariş payları dondurulur, cari borç bu belgeden doğar. `
    + 'Sonradan tutarı değiştiren düzenleme için önce CI iptal edilmelidir.', { baslik: 'CI kesinleştir', onayAdi: 'Kesinleştir', tehlike: false })) return;
  try {
    const r = await api(`/api/sevkiyat/${S.sevkiyat.id}/kesinlestir`, { method: 'POST' });
    bildir(`${r.zaten ? 'Zaten kesin' : 'CI kesinleşti'}: ${r.fatura.belge_no} · ${para(r.fatura.toplam, r.fatura.para_birimi)}`, 'basari');
    proformayaBildir(r.proformaya);
    sevkiyatDuzenleyici(kap, S.sevkiyat.id);
  } catch (e) { bildir(e.message, 'hata'); }
}

function ciIptalPenceresi(kap) {
  const f = benimFaturam();
  if (!f) return;
  pencere({
    baslik: 'CI iptal · ' + f.belge_no,
    govde: `<p style="font-size:13.5px;line-height:1.6">Bu CI cari borçtan düşer. Siparişe yapılmış ödemeler silinmez,
      yeniden kesilene kadar fatura öncesi ödeme (avans) görünür.</p>
      <div class="alan"><label>İptal gerekçesi</label><input id="ci-iptal-neden"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'CI\'yı iptal et', sinif: 'dg-tehlike', tik: async () => {
        const neden = document.getElementById('ci-iptal-neden').value.trim();
        if (!neden) { bildir('Gerekçe yazın', 'hata'); return false; }
        try { await api(`/api/fatura/${f.id}/iptal`, { govde: { neden } }); bildir('CI iptal edildi', 'basari'); sevkiyatDuzenleyici(kap, S.sevkiyat.id); }
        catch (e) { bildir(e.message, 'hata'); return false; }
      } },
    ],
  });
}

/** CI basımı: kesinleşmişse dondurulmuş belge, değilse gönderiden güncel taslak. */
async function ciBas(teklifId = null) {
  const f = (S.faturalar || []).find((x) => x.katman === 'SIRKET');
  if (f) {
    try { const r = await api('/api/fatura/' + f.id); ciUret(r.veri, sirketiBul(), teklifId ? { teklifId } : undefined); return; }
    catch (e) { bildir(e.message, 'hata'); return; }
  }
  ciUret(S, sirketiBul(), teklifId ? { teklifId } : undefined);
}

function cizSevkiyat(kap) {
  const sv = S.sevkiyat;
  const o = S.ozet;
  const coklu = S.gruplar.length > 1;

  kap.innerHTML = `
  <div class="ust-bar">
    <div>
      <h1 style="display:flex;align-items:center;gap:10px">
        <span class="mono">${kacis(sv.sevkiyat_no)}</span>
        ${durumEt(sv.durum)}
      </h1>
      <div class="alt">${kacis(sv.musteri_unvan || '—')} · ${tarih(sv.sevk_tarihi)} ·
        ${o.satir_sayisi} kalem${coklu ? ` · <b style="color:var(--mor)">${S.gruplar.length} siparişten</b>` : ''}</div>
    </div>
    <div class="sag">
      <button class="dg dg-hayalet" onclick="vxGit('sevkiyat')">← Liste</button>
      ${icSevkiyat() ? '' : faturaAlani()}
      ${araciBelge()
        ? '<button class="dg dg-ana" id="sv-cek">↓ Şirketten çek</button>'
        : `<button class="dg dg-sade dg-tehlike" id="sv-sil">Sil</button>
           ${icSevkiyat() ? '' : `
           <button class="dg dg-sade" id="sv-pl">Packing List</button>
           <button class="dg dg-sade" id="sv-ci">Commercial Invoice</button>`}`}
      ${araciBelge() ? '' : '<button class="dg dg-ana" id="sv-kaydet">Kaydet</button>'}
    </div>
  </div>

  <div class="icerik">
    ${sevkiyatAkisi(sv)}
    ${kapaliUyarisi()}
    <div class="duzenleyici">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">

        ${coklu ? `
        <div class="kart" style="border-color:color-mix(in srgb,var(--mor) 30%,var(--cizgi))">
          <div class="kart-bas"><h2 style="color:var(--mor)">Bu gönderideki siparişler</h2>
            <div class="sag"><span class="etiket et-mor">hesaplar ayrı işler</span></div></div>
          <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t">
            <thead><tr><th>Sipariş</th><th>Durum</th><th class="sag">Kalem</th>
              <th class="sag">Adet</th><th class="sag">Tutar</th><th class="sag">Tahsil edilen</th><th></th></tr></thead>
            <tbody>${S.gruplar.map((g) => `
              <tr>
                <td class="mono kalin">${kacis(g.teklif.teklif_no)}</td>
                <td style="font-size:12.5px;color:var(--metin-2)">${kacis(g.teklif.durum)}</td>
                <td class="sag sayi">${g.satir_sayisi}</td>
                <td class="sag sayi">${sayi(g.adet)}</td>
                <td class="sag sayi kalin">${usd(g.tutar)}</td>
                <td class="sag sayi" style="color:${g.tahsil_edilen > 0 ? 'var(--yesil)' : 'var(--metin-3)'}">${usd(g.tahsil_edilen)}</td>
                <td class="sag">
                  <button class="dg dg-hayalet dg-k" data-ci="${g.teklif.id}">Ayrı CI</button>
                  <button class="dg dg-hayalet dg-k" data-teklif="${g.teklif.id}">Siparişi aç</button>
                </td>
              </tr>`).join('')}</tbody>
          </table></div></div>
        </div>` : ''}

        <div class="kart">
          <div class="kart-bas"><h2>Gönderi bilgileri</h2></div>
          <div class="kart-govde">
            <div class="izgara iz-4">
              <div class="alan"><label>Sevkiyat No</label><input id="f-sevkiyat_no" value="${kacis(sv.sevkiyat_no)}"></div>
              <div class="alan"><label>Sevk tarihi</label><input id="f-sevk_tarihi" type="date" value="${kacis(sv.sevk_tarihi || '')}"></div>
              <div class="alan"><label>Durum</label>
                <select id="f-durum">${(durum.sevkiyatDurumlari || ['Hazırlanıyor','Yolda','Teslim Edildi','İptal'])
                  .map((x) => `<option ${x === sv.durum ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
              <div class="alan"><label>Teslim şekli</label><input id="f-teslim_sekli" value="${kacis(sv.teslim_sekli || '')}"></div>
            </div>
            <div class="izgara iz-4" style="margin-top:14px">
              <div class="alan"><label>CI No</label><input id="f-ci_no" value="${kacis(sv.ci_no || '')}"></div>
              <div class="alan"><label>CI tarihi</label><input id="f-ci_tarihi" type="date" value="${kacis(sv.ci_tarihi || '')}"></div>
              <div class="alan"><label>Menşe ülke</label><input id="f-mensei_ulke" value="${kacis(sv.mensei_ulke || 'TURKEY')}"></div>
              <div class="alan"><label>Varış ülke</label><input id="f-varis_ulke" value="${kacis(sv.varis_ulke || '')}"></div>
            </div>
            <div class="izgara iz-4" style="margin-top:14px">
              <div class="alan"><label>Taşıyıcı</label><input id="f-tasiyici" value="${kacis(sv.tasiyici || '')}"></div>
              <div class="alan"><label>Takip no</label><input id="f-takip_no" value="${kacis(sv.takip_no || '')}"></div>
              <div class="alan"><label>Taşıma şekli</label><input id="f-tasima_sekli" value="${kacis(sv.tasima_sekli || '')}" placeholder="AIR / SEA / ROAD"></div>
              <div class="alan"><label>Güzergâh</label>
                <div style="display:flex;gap:6px">
                  <input id="f-kalkis" value="${kacis(sv.kalkis || '')}" placeholder="IST">
                  <input id="f-varis" value="${kacis(sv.varis || '')}" placeholder="NBO">
                </div></div>
            </div>
            <div class="alan" style="margin-top:14px"><label>Notlar (belgelerde görünür)</label>
              <textarea id="f-notlar" rows="2">${kacis(sv.notlar || '')}</textarea></div>
          </div>
        </div>

        <div class="kart">
          <div class="kart-bas"><h2>Kalemler ve koli bilgisi</h2>
            <div class="sag">
              ${o.eksik_satir ? `<span class="etiket et-amber">${o.eksik_satir} kalem eksik gönderiliyor</span>` : ''}
              <span class="etiket et-notr">${o.satir_sayisi} kalem</span>
              ${sv.katman === 'SIRKET' && sv.durum !== 'İptal' && ['SIRKET', 'OFIS'].includes(durum.kullanici.rol)
                ? '<button class="dg dg-hayalet dg-k" id="sv-kalem-ekle">Sipariş kalemi ekle</button>' : ''}
            </div>
          </div>
          <div class="kart-govde sıkı"><div class="tablo-sar" id="sv-tablo"></div></div>
        </div>

        <div class="kart">
          <div class="kart-bas"><h2>Koli detayı</h2>
            <div class="sag">
              <button class="dg dg-hayalet" id="sv-koli-excel">Packing list yükle</button>
              <button class="dg dg-hayalet" id="sv-koli-oto">Koli başına adede göre böl</button>
              <button class="dg dg-hayalet" id="sv-koli-ekle">Koli ekle</button>
            </div>
          </div>
          <div class="kart-govde">
            <p class="yardim" style="margin:0 0 12px">
              Hangi kolide hangi üründen kaç adet olduğunu buraya girersiniz. Bir koli birden
              fazla ürün taşıyabilir. Koli girildiğinde kalem tablosundaki koli no ve koli adedi
              buradan hesaplanır, elle yazılmaz. Koli girmezseniz belge eski özet düzeninde çıkar.
            </p>
            <div id="sv-koli"></div>
          </div>
        </div>

        <div class="kart">
          <div class="kart-bas"><h2>Gerçekleşen giderler</h2>
            <div class="sag">${S.navlun_paylari
              ? '<span class="etiket et-mavi">navlun siparişlere dağıtıldı</span>'
              : '<span class="etiket et-notr">siparişlere değer payına göre dağıtılır</span>'}
              ${navlunDagitilabilir() ? '<button class="dg dg-hayalet dg-k" id="sv-navlun-dagit">Navlunu siparişlere dağıt</button>' : ''}</div></div>
          <div class="kart-govde">
            ${S.navlun_paylari ? `<div class="yardim" style="margin-bottom:10px">${S.gruplar.map((g) => {
              const p = S.navlun_paylari[g.teklif.id] || {};
              return `${kacis(g.teklif.teklif_no)}: yansıtılan ${usd(p.yansitilan || 0)}${p.gercek != null ? ` · gerçek ${usd(p.gercek)}` : ''}`;
            }).join(' &nbsp;|&nbsp; ')}. Tutarı değiştirmek için "Navlunu siparişlere dağıt".</div>` : ''}
            <div class="izgara iz-4" style="margin-bottom:16px">
              <div class="alan"><label>Müşteriye yansıtılan navlun ($)</label>
                <input id="f-navlun_musteriye" inputmode="decimal" value="${sv.navlun_musteriye || 0}" ${S.navlun_paylari ? 'disabled' : ''}>
                <span class="yardim">Commercial Invoice'ta ayrı satır olarak görünür</span></div>
              <div style="grid-column:span 3"></div>
            </div>
            <div class="izgara iz-4">
              <div class="alan"><label>Gerçek navlun gideri ($)</label><input id="f-gercek_navlun" type="number" step="0.01" value="${sv.gercek_navlun}" ${S.navlun_paylari ? 'disabled' : ''}></div>
              <div class="alan"><label>Gümrükleme ($)</label><input id="f-gumruk_gideri" type="number" step="0.01" value="${sv.gumruk_gideri}"></div>
              <div class="alan"><label>Sertifika / belge ($)</label><input id="f-sertifika_gideri" type="number" step="0.01" value="${sv.sertifika_gideri}"></div>
              <div class="alan"><label>Diğer ($)</label><input id="f-diger_gider" type="number" step="0.01" value="${sv.diger_gider}"></div>
            </div>
            <div class="izgara iz-4" style="margin-top:16px">
              <div class="alan"><label>Data logger — müşteriye ($)</label>
                <input id="f-data_logger_musteriye" inputmode="decimal" value="${sv.data_logger_musteriye || 0}">
                <span class="yardim">CI'da ayrı satır, proformaya da işlenir</span></div>
              <div class="alan"><label>Data logger — gerçek gider ($)</label>
                <input id="f-data_logger_gercek" inputmode="decimal" value="${sv.data_logger_gercek || 0}"></div>
              <div class="alan"><label>Cold chain box — müşteriye ($)</label>
                <input id="f-soguk_kutu_musteriye" inputmode="decimal" value="${sv.soguk_kutu_musteriye || 0}">
                <span class="yardim">CI'da ayrı satır, proformaya da işlenir</span></div>
              <div class="alan"><label>Cold chain box — gerçek gider ($)</label>
                <input id="f-soguk_kutu_gercek" inputmode="decimal" value="${sv.soguk_kutu_gercek || 0}"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="ray" id="sv-ray"></div>
    </div>
  </div>`;

  sevkiyatBagla(kap);
  { const b = kap.querySelector('#sv-kalem-ekle'); if (b) b.onclick = () => kalemEklePenceresi(kap); }
  sevkiyatTablosu();
  koliTablosu();
  sevkiyatRay();

  /* Aracı tarafı gönderiyi düzenlemez; alanlar kilitlenir. Sunucu zaten
     reddediyor, ekranda da denenmesin ki kimse boşuna yazmasın. */
  if (araciBelge()) saltOkunurYap(kap);
}

function sevkiyatTablosu() {
  const teklifNo = new Map(S.gruplar.map((g) => [g.teklif.id, g.teklif.teklif_no]));
  const coklu = S.gruplar.length > 1;
  const detay = koliVar();
  document.getElementById('sv-tablo').innerHTML = `<table class="t">
    <thead><tr>
      <th style="width:26px" class="orta">#</th>
      ${coklu ? '<th style="width:112px">Sipariş</th>' : ''}
      <th style="min-width:200px">Ürün</th>
      <th class="sag" style="width:70px">Sipariş</th>
      <th class="sag" style="width:76px">Sevk</th>
      <th style="width:82px">Koli no</th>
      <th class="sag" style="width:64px">Koli</th>
      <th class="sag" style="width:74px">Koli/adet</th>
      <th class="sag" style="width:70px">Net kg</th>
      <th class="sag" style="width:70px">Brüt kg</th>
      <th style="width:92px">Ölçü</th>
      <th style="width:88px">Parti</th>
      <th style="width:76px">Miad</th>
      <th class="sag" style="width:88px">Tutar</th>
    </tr></thead>
    <tbody>${S.satirlar.map((r, i) => {
      const eksik = Number(r.sevk_adet) < Number(r.siparis_adet);
      // Koli detayı girildiyse bu iki alan detaydan türer; elle değiştirilemez
      const kilit = detay ? 'readonly title="Koli detayından hesaplanıyor" class="turetilmis"' : '';
      return `<tr data-s="${i}" ${eksik ? 'style="background:color-mix(in srgb,var(--amber) 5%,transparent)"' : ''}>
        <td class="orta" style="color:var(--metin-3);font-size:11px">${i + 1}</td>
        ${coklu ? `<td class="mono" style="font-size:11.5px">${kacis(teklifNo.get(r.teklif_id) || '')}</td>` : ''}
        <td style="font-size:12.5px">${kacis(r.urun_adi)}</td>
        <td class="sag sayi" style="color:var(--metin-3)">${sayi(r.siparis_adet)}</td>
        <td class="sag"><input type="number" data-alan="sevk_adet" class="dar" value="${r.sevk_adet}" min="0"
          ${eksik ? 'style="color:var(--amber);font-weight:620"' : ''}></td>
        <td><input data-alan="koli_no" value="${kacis(r.koli_no || '')}" style="width:74px" placeholder="1-8" ${kilit}></td>
        <td class="sag"><input type="number" data-alan="koli_adedi" value="${r.koli_adedi || 0}" min="0" style="width:56px;text-align:right" ${kilit}></td>
        <td class="sag"><input type="number" data-alan="koli_basina_adet" value="${r.koli_basina_adet || 0}" min="0" style="width:66px;text-align:right"></td>
        <td class="sag"><input type="number" data-alan="net_agirlik" step="0.1" value="${r.net_agirlik || 0}" style="width:62px;text-align:right"></td>
        <td class="sag"><input type="number" data-alan="brut_agirlik" step="0.1" value="${r.brut_agirlik || 0}" style="width:62px;text-align:right"></td>
        <td><input data-alan="olculer" value="${kacis(r.olculer || '')}" style="width:84px" placeholder="40x30x25"></td>
        <td><input data-alan="parti_no" value="${kacis(r.parti_no || '')}" style="width:80px"></td>
        <td><input data-alan="miad" value="${kacis(r.miad || '')}" style="width:68px" placeholder="2028-04"></td>
        <td class="sag sayi kalin">${usd(r.sevk_adet * r.birim_fiyat_usd)}</td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;

  document.querySelectorAll('#sv-tablo input[data-alan]').forEach((el) => {
    el.oninput = () => {
      const tr = el.closest('tr');
      const r = S.satirlar[Number(tr.dataset.s)];
      const alan = el.dataset.alan;
      r[alan] = el.type === 'number' ? (Number(el.value) || 0) : el.value;

      // Koli adedi tahminden değil, koli başına adetten çıkar. Kullanıcı
      // rakamı yine de elle ezebilir; koli detayı varsa alan zaten kilitli.
      if (!koliVar() && (alan === 'koli_basina_adet' || alan === 'sevk_adet')) {
        const kba = Number(r.koli_basina_adet) || 0;
        if (kba > 0) {
          r.koli_adedi = Math.ceil((Number(r.sevk_adet) || 0) / kba);
          const hedef = tr.querySelector('[data-alan="koli_adedi"]');
          if (hedef) hedef.value = r.koli_adedi;
        }
      }

      sDegisti = true;
      ozetiTazele();
      const kb = document.getElementById('sv-kaydet');
      if (kb) kb.textContent = '● Kaydet';
    };
  });
}

/* ── KOLİ DETAYI ─────────────────────────────────────────────────────
   Koli fiziksel kutudur, kalem satırı ticari kalemdir. Bir koli birden fazla
   kalem taşıyabilir, bir kalem birden fazla koliye dağılabilir. Bu yüzden
   koli listesi ayrı tutulur; kalem tablosundaki koli alanları buradan türer.
*/
const koliVar = () => Array.isArray(S.koliler) && S.koliler.length > 0;

/** Kalem bazında: sevk adedi, kolilere yerleşen adet ve kalan. */
function koliDagilimi() {
  const yerlesen = new Map();
  for (const k of (S.koliler || [])) {
    for (const c of (k.icerik || [])) {
      const id = Number(c.sevkiyat_satiri_id);
      yerlesen.set(id, (yerlesen.get(id) || 0) + Number(c.adet || 0));
    }
  }
  return S.satirlar.map((r) => {
    const y = yerlesen.get(r.id) || 0;
    return { satir: r, yerlesen: y, kalan: Math.round((Number(r.sevk_adet) - y) * 1000) / 1000 };
  });
}

function koliTablosu() {
  const kap = document.getElementById('sv-koli');
  if (!kap) return;
  const koliler = S.koliler || [];

  if (!koliler.length) {
    kap.innerHTML = `<div class="bos-kutu" style="padding:26px 16px">
      <div class="bos-baslik">Koli detayı girilmedi</div>
      <div class="bos-alt">Kalemlere koli başına adet yazıp "Koli başına adede göre böl" deyin,
        ya da tek tek koli ekleyin.</div></div>`;
    return;
  }

  const dagilim = koliDagilimi();
  const eksik = dagilim.filter((d) => Math.abs(d.kalan) > 0.0001);
  const secenek = (secili) => S.satirlar.map((r, i) =>
    `<option value="${r.id}" ${Number(secili) === r.id ? 'selected' : ''}>${i + 1}. ${kacis(r.urun_adi)}</option>`).join('');

  const uyari = eksik.length ? `<div class="uyari-serit" style="margin-bottom:12px">
      ${eksik.map((d) => `<div><b>${kacis(d.satir.urun_adi)}</b>: sevk ${sayi(d.satir.sevk_adet)},
        kolilere yerleşen ${sayi(d.yerlesen)},
        ${d.kalan > 0 ? `<b>${sayi(d.kalan)} adet koliye konmadı</b>`
                      : `<b>${sayi(-d.kalan)} adet fazla</b>`}</div>`).join('')}
    </div>` : `<div class="etiket et-yesil" style="margin-bottom:12px">
      Tüm adetler kolilere yerleşti</div>`;

  kap.innerHTML = uyari + koliler.map((k, ki) => `
    <div class="koli-kutu" data-k="${ki}">
      <div class="koli-bas">
        <span class="koli-rozet">KOLİ</span>
        <input data-koli="koli_no" value="${kacis(k.koli_no || '')}" style="width:70px" placeholder="${ki + 1}">
        <label class="koli-etiket">Net kg</label>
        <input type="number" step="0.01" data-koli="net_agirlik" value="${k.net_agirlik || 0}" style="width:78px;text-align:right">
        <label class="koli-etiket">Brüt kg</label>
        <input type="number" step="0.01" data-koli="brut_agirlik" value="${k.brut_agirlik || 0}" style="width:78px;text-align:right">
        <label class="koli-etiket">Ölçü</label>
        <input data-koli="olculer" value="${kacis(k.olculer || '')}" style="width:104px" placeholder="40x30x25">
        <div class="sag">
          <button class="dg dg-sade dg-k" data-icerik-ekle="${ki}">Ürün ekle</button>
          <button class="dg dg-sade dg-k dg-tehlike" data-koli-sil="${ki}">Koliyi sil</button>
        </div>
      </div>
      ${(k.icerik || []).length ? `<table class="t koli-t"><tbody>
        ${k.icerik.map((c, ci) => `<tr data-i="${ci}">
          <td><select data-ic="sevkiyat_satiri_id">${secenek(c.sevkiyat_satiri_id)}</select></td>
          <td class="sag" style="width:96px"><input type="number" data-ic="adet" value="${c.adet || 0}" min="0" style="width:84px;text-align:right"></td>
          <td style="width:120px"><input data-ic="parti_no" value="${kacis(c.parti_no || '')}" placeholder="Parti" style="width:110px"></td>
          <td style="width:110px"><input data-ic="miad" value="${kacis(c.miad || '')}" placeholder="2028-04" style="width:100px"></td>
          <td style="width:34px" class="orta"><button class="dg dg-sade dg-k" data-icerik-sil="${ki}:${ci}" title="Sil">×</button></td>
        </tr>`).join('')}
      </tbody></table>` : '<div class="yardim" style="padding:10px 12px">Bu koli boş</div>'}
    </div>`).join('');

  koliBagla();
}

function koliBagla() {
  const kap = document.getElementById('sv-koli');

  kap.querySelectorAll('[data-koli]').forEach((el) => {
    el.oninput = () => {
      const k = S.koliler[Number(el.closest('.koli-kutu').dataset.k)];
      k[el.dataset.koli] = el.type === 'number' ? (Number(el.value) || 0) : el.value;
      koliDegisti();
    };
  });

  kap.querySelectorAll('[data-ic="miad"]').forEach((el) => {
    el.addEventListener('blur', () => {
      const v = miadDuzelt(el.value);
      if (v !== el.value) { el.value = v; el.dispatchEvent(new Event('change')); }
    });
  });

  kap.querySelectorAll('[data-ic]').forEach((el) => {
    el.oninput = el.onchange = () => {
      const k = S.koliler[Number(el.closest('.koli-kutu').dataset.k)];
      const c = k.icerik[Number(el.closest('tr').dataset.i)];
      const alan = el.dataset.ic;
      c[alan] = (alan === 'adet' || alan === 'sevkiyat_satiri_id')
        ? (Number(el.value) || 0) : el.value;
      koliDegisti();
      if (alan === 'adet' || alan === 'sevkiyat_satiri_id') koliOzetiCiz();
    };
  });

  kap.querySelectorAll('[data-icerik-ekle]').forEach((b) => {
    b.onclick = () => {
      const k = S.koliler[Number(b.dataset.icerikEkle)];
      const bos = koliDagilimi().find((d) => d.kalan > 0);
      const hedef = bos ? bos.satir : S.satirlar[0];
      if (!hedef) return;
      (k.icerik ||= []).push({
        sevkiyat_satiri_id: hedef.id, adet: bos ? bos.kalan : 0,
        parti_no: hedef.parti_no || '', miad: hedef.miad || '',
      });
      koliDegisti(); koliTablosu();
    };
  });

  kap.querySelectorAll('[data-icerik-sil]').forEach((b) => {
    b.onclick = () => {
      const [ki, ci] = b.dataset.icerikSil.split(':').map(Number);
      S.koliler[ki].icerik.splice(ci, 1);
      koliDegisti(); koliTablosu();
    };
  });

  kap.querySelectorAll('[data-koli-sil]').forEach((b) => {
    b.onclick = () => {
      S.koliler.splice(Number(b.dataset.koliSil), 1);
      koliDegisti(); koliTablosu();
    };
  });
}

/** Yalnız uyarı şeridini ve özet rayını tazeler, tabloyu yeniden çizmez. */
function koliOzetiCiz() {
  const dagilim = koliDagilimi();
  const eksik = dagilim.filter((d) => Math.abs(d.kalan) > 0.0001);
  const serit = document.querySelector('#sv-koli .uyari-serit, #sv-koli .etiket.et-yesil');
  if (!serit) return;
  const yeni = document.createElement('div');
  yeni.innerHTML = eksik.length
    ? `<div class="uyari-serit" style="margin-bottom:12px">${eksik.map((d) =>
        `<div><b>${kacis(d.satir.urun_adi)}</b>: sevk ${sayi(d.satir.sevk_adet)},
          kolilere yerleşen ${sayi(d.yerlesen)},
          ${d.kalan > 0 ? `<b>${sayi(d.kalan)} adet koliye konmadı</b>`
                        : `<b>${sayi(-d.kalan)} adet fazla</b>`}</div>`).join('')}</div>`
    : '<div class="etiket et-yesil" style="margin-bottom:12px">Tüm adetler kolilere yerleşti</div>';
  serit.replaceWith(yeni.firstElementChild);
  ozetiTazele();
}

function koliDegisti() {
  sDegisti = true;
  const kb = document.getElementById('sv-kaydet');
  if (kb) kb.textContent = '● Kaydet';
}

function ozetiTazele() {
  const s = S.satirlar;
  S.ozet.toplam_adet = s.reduce((a, r) => a + Number(r.sevk_adet), 0);
  S.ozet.tutar = s.reduce((a, r) => a + Number(r.sevk_adet) * Number(r.birim_fiyat_usd), 0);
  S.ozet.koli_toplam = s.reduce((a, r) => a + Number(r.koli_adedi || 0), 0);
  S.ozet.brut_toplam = s.reduce((a, r) => a + Number(r.brut_agirlik || 0), 0);
  S.ozet.net_toplam = s.reduce((a, r) => a + Number(r.net_agirlik || 0), 0);
  S.ozet.eksik_satir = s.filter((r) => Number(r.sevk_adet) < Number(r.siparis_adet)).length;
  for (const g of S.gruplar) {
    const kendi = s.filter((r) => r.teklif_id === g.teklif.id);
    g.adet = kendi.reduce((a, r) => a + Number(r.sevk_adet), 0);
    g.tutar = kendi.reduce((a, r) => a + Number(r.sevk_adet) * Number(r.birim_fiyat_usd), 0);
  }
  sevkiyatRay();
}

function sevkiyatRay() {
  const o = S.ozet;
  const sv = S.sevkiyat;
  const gider = Number(sv.gercek_navlun) + Number(sv.gumruk_gideri)
              + Number(sv.sertifika_gideri) + Number(sv.diger_gider)
              + (Number(sv.data_logger_gercek) || 0) + (Number(sv.soguk_kutu_gercek) || 0);
  document.getElementById('sv-ray').innerHTML = `
  <div class="kart">
    <div class="kart-bas"><h2>Gönderi özeti</h2></div>
    <div class="kart-govde" style="padding:16px 18px">
      <div class="ozet-satir"><span class="e">Sipariş adedi</span><span class="d">${sayi(o.siparis_adet)}</span></div>
      <div class="ozet-satir"><span class="e">Sevk edilen</span>
        <span class="d" style="color:${o.eksik_satir ? 'var(--amber)' : 'var(--yesil)'}">${sayi(o.toplam_adet)}</span></div>
      ${o.eksik_satir ? `<div class="uyari-serit dikkat" style="margin-top:10px;font-size:12px;padding:9px 12px">
        <span class="ikon">⚠</span><div>${o.eksik_satir} kalem siparişten az gönderiliyor. Kalan, sonraki sevkiyatta takip edilir.</div></div>` : ''}
      <div class="ozet-satir"><span class="e">Mal bedeli</span><span class="d">${usd(o.tutar)}</span></div>
      <div class="ozet-satir"><span class="e">Navlun (müşteriye)</span><span class="d">${usd(Number(sv.navlun_musteriye) || 0)}</span></div>
      ${Number(sv.data_logger_musteriye) ? `<div class="ozet-satir"><span class="e">Data logger</span><span class="d">${usd(Number(sv.data_logger_musteriye))}</span></div>` : ''}
      ${Number(sv.soguk_kutu_musteriye) ? `<div class="ozet-satir"><span class="e">Cold chain box</span><span class="d">${usd(Number(sv.soguk_kutu_musteriye))}</span></div>` : ''}
      <div class="ozet-satir vurgulu"><span class="e">FATURA TUTARI</span>
        <span class="d">${usd(o.tutar + (Number(sv.navlun_musteriye) || 0) + (Number(sv.data_logger_musteriye) || 0) + (Number(sv.soguk_kutu_musteriye) || 0))}</span></div>
      <div style="height:12px"></div>
      <div class="ozet-satir"><span class="e">Koli</span><span class="d">${sayi(o.koli_toplam)}</span></div>
      <div class="ozet-satir"><span class="e">Net ağırlık</span><span class="d">${sayi(o.net_toplam, 1)} kg</span></div>
      <div class="ozet-satir"><span class="e">Brüt ağırlık</span><span class="d">${sayi(o.brut_toplam, 1)} kg</span></div>
      <div class="ozet-satir"><span class="e">Gerçekleşen gider</span><span class="d">${usd(gider)}</span></div>
    </div>
  </div>${cariKarti()}`;
  const ca = document.getElementById('sv-cari-ac');
  if (ca) ca.onclick = (e) => { e.preventDefault(); git('tahsilat-cari', `${CARI.katman}:${CARI.musteri_id}`); };
  // Avans: nereden geldiğini ve hangi proformalara dağıtılacağını gösteren pencere; bu gönderinin siparişleri önce
  const avansAc = () => avansDagitPenceresi({ katman: CARI.katman, musteriId: CARI.musteri_id,
    oncelik: S.gruplar.map((g) => g.teklif.id), sonra: () => sevkiyatDuzenleyici(document.getElementById('sayfa'), S.sevkiyat.id) });
  for (const idx of ['sv-avans', 'sv-avans-dagit']) { const b = document.getElementById(idx); if (b) b.onclick = avansAc; }
}

function sevkiyatBagla(kap) {
  const sv = S.sevkiyat;
  const metinAlanlar = ['sevkiyat_no','sevk_tarihi','durum','teslim_sekli','ci_no','ci_tarihi',
    'mensei_ulke','varis_ulke','tasiyici','takip_no','tasima_sekli','kalkis','varis','notlar'];
  for (const a of metinAlanlar) {
    const el = kap.querySelector('#f-' + a);
    if (el) el.oninput = el.onchange = () => {
      sv[a] = el.value; sDegisti = true;
      { const b = document.getElementById('sv-kaydet'); if (b) b.textContent = '● Kaydet'; }
    };
  }
  for (const a of ['navlun_musteriye','gercek_navlun','gumruk_gideri','sertifika_gideri','diger_gider',
    'data_logger_musteriye','data_logger_gercek','soguk_kutu_musteriye','soguk_kutu_gercek']) {
    const el = kap.querySelector('#f-' + a);
    if (el) el.oninput = () => {
      sv[a] = Number(String(el.value).replace(',', '.')) || 0; sDegisti = true;
      sevkiyatRay();
      { const b = document.getElementById('sv-kaydet'); if (b) b.textContent = '● Kaydet'; }
    };
  }

  kap.querySelectorAll('[data-teklif]').forEach((b) => {
    b.onclick = () => git('teklif-detay', b.dataset.teklif);
  });
  kap.querySelectorAll('[data-ci]').forEach((b) => {
    b.onclick = async () => {
      if (sDegisti) await kaydetSevkiyat({ sessiz: true });
      ciBas(Number(b.dataset.ci));
    };
  });

  const otoB = kap.querySelector('#sv-koli-oto');
  if (otoB) otoB.onclick = async () => {
    if (koliVar() && !await onay(
      'Mevcut koli detayı silinip koli başına adede göre yeniden bölünecek. Devam edilsin mi?',
      { baslik: 'Koli detayını yeniden üret', onayAdi: 'Evet, yeniden böl' })) return;
    otoB.disabled = true;
    try {
      if (sDegisti) await kaydetSevkiyat({ sessiz: true });
      const c = await api('/api/sevkiyat/' + S.sevkiyat.id + '/koli-otomatik', { method: 'POST' });
      S = c; sDegisti = false;
      sevkiyatTablosu(); koliTablosu(); sevkiyatRay();
      bildir(c.koli_sayisi + ' koli oluşturuldu', 'basari');
    } catch (e) { bildir(e.message, 'hata'); }
    finally { otoB.disabled = false; }
  };

  /* Aracı tarafı salt okunur: gönderiyi şirket yönetir. Buradaki tek işlem
     kendi belgesini üretmektir. */
  const cekB = kap.querySelector('#sv-cek');
  if (cekB) cekB.onclick = () => sirkettenCekPenceresi();

  const excelB = kap.querySelector('#sv-koli-excel');
  if (excelB) excelB.onclick = () => packingListPenceresi();

  const ekleB = kap.querySelector('#sv-koli-ekle');
  if (ekleB) ekleB.onclick = () => {
    S.koliler ||= [];
    const bos = koliDagilimi().find((d) => d.kalan > 0);
    S.koliler.push({
      koli_no: String(S.koliler.length + 1), net_agirlik: 0, brut_agirlik: 0, olculer: '',
      icerik: bos ? [{ sevkiyat_satiri_id: bos.satir.id, adet: bos.kalan,
                       parti_no: bos.satir.parti_no || '', miad: bos.satir.miad || '' }] : [],
    });
    koliDegisti(); koliTablosu();
  };

  kap.querySelectorAll('[data-sevk-durum]').forEach((b) => {
    b.onclick = async () => {
      const yeni = b.dataset.sevkDurum;
      if (yeni === S.sevkiyat.durum) return;
      if (yeni === 'İptal' && !await onay(
        'Gönderi iptal edilecek. Siparişin sevk durumu yeniden hesaplanır.',
        { baslik: 'Sevkiyatı iptal et', onayAdi: 'Evet, iptal et' })) return;
      /* Yalnız durum gönderilir. Tüm gövdeyi göndermek kapanmış dosyada
         gereksiz yere onay istetir; oysa gönderi durumunu ilerletmek
         kapalı dosyada da serbest olmalı. */
      try {
        if (sDegisti) await kaydetSevkiyat({ sessiz: true });
        S = await api('/api/sevkiyat/' + S.sevkiyat.id, { method: 'PUT', govde: { durum: yeni } });
        bildir('Durum: ' + yeni, 'basari');
        cizSevkiyat(kap);
        // Gönderi yola çıktı: CI kesinleşmemişse cari borç doğmaz, kullanıcıya sorulur
        if (['Yolda', 'Teslim Edildi'].includes(yeni) && faturaKatmani() === 'SIRKET' && !benimFaturam()) kesinlestir(kap);
      } catch (e) { bildir('Durum değiştirilemedi: ' + e.message, 'hata'); }
    };
  });

  const silB = kap.querySelector('#sv-sil');
  if (silB) silB.onclick = () => sevkiyatiSil();
  const ndB = kap.querySelector('#sv-navlun-dagit');
  if (ndB) ndB.onclick = async () => {
    if (sDegisti) await kaydetSevkiyat({ sessiz: true });
    navlunDagitPenceresi(kap);
  };

  const kydB = kap.querySelector('#sv-kaydet');
  if (kydB) kydB.onclick = () => kaydetSevkiyat();
  const ciB = kap.querySelector('#sv-ci');
  if (ciB) ciB.onclick = async () => {
    if (sDegisti) await kaydetSevkiyat({ sessiz: true });
    ciBas();
  };
  { const b = kap.querySelector('#sv-kesinlestir'); if (b) b.onclick = async () => { if (sDegisti) await kaydetSevkiyat({ sessiz: true }); kesinlestir(kap); }; }
  { const b = kap.querySelector('#sv-ci-iptal'); if (b) b.onclick = () => ciIptalPenceresi(kap); }
  const plB = kap.querySelector('#sv-pl');
  if (plB) plB.onclick = async () => {
    if (sDegisti) await kaydetSevkiyat({ sessiz: true });
    packingListUret(S, sirketiBul());
  };
}

/* Aracı kullanıcısı şirket sevkiyatına bakıyorsa iki belge de üretilebilir:
   şirketin kendi CI'si ve aracı fiyatlarıyla olanı. Karışmasın diye
   butonlar ayrı adlandırılır. */
const araciBelge = () =>
  durum.kullanici.rol === 'ARACI' && S && S.sevkiyat && S.sevkiyat.katman === 'SIRKET';

function sirketiBul() {
  return durum.sirketler.find((x) => x.id === S.sevkiyat.sirket_id) || durum.sirketler[0];
}

const navlunDagitilabilir = () => durum.kullanici.rol === 'SIRKET' && S.sevkiyat.katman === 'SIRKET'
  && S.sevkiyat.durum !== 'İptal' && S.gruplar.length > 0;

/**
 * Ortak navlunu siparişlere dağıtır. Gerçek ve müşteriye yansıtılan navlun
 * ayrı girilir; değer oranı, tutar ya da yüzdeyle bölünür. "Önizle" hiçbir
 * şey yazmaz; paylar, kuruş denkleştirmesi ve her siparişin proforma navlunu
 * kaydetmeden görünür.
 */
function navlunDagitPenceresi(kap) {
  const sv = S.sevkiyat;
  const satir = (g) => {
    const p = (S.navlun_paylari || {})[g.teklif.id] || {};
    return `<tr data-t="${g.teklif.id}"><td>${kacis(g.teklif.teklif_no)}</td><td class="sag">${usd(g.tutar)}</td>
      <td><input class="nd-g" inputmode="decimal" style="width:110px" value="${p.gercek ?? ''}"></td>
      <td><input class="nd-y" inputmode="decimal" style="width:110px" value="${p.yansitilan ?? ''}"></td></tr>`;
  };
  pencere({
    baslik: 'Navlunu siparişlere dağıt · ' + sv.sevkiyat_no,
    genis: true,
    govde: `
      <div class="izgara iz-3" style="margin-bottom:12px">
        <div class="alan"><label>Gerçek navlun toplamı ($)</label><input id="nd-gt" inputmode="decimal" value="${sv.gercek_navlun || 0}"></div>
        <div class="alan"><label>Müşteriye yansıtılan toplam ($)</label><input id="nd-yt" inputmode="decimal" value="${sv.navlun_musteriye || 0}"></div>
        <div class="alan"><label>Dağıtım</label><select id="nd-yontem">
          <option value="deger">Mal değerine göre</option><option value="tutar">Tutar girerek</option><option value="yuzde">Yüzde girerek</option></select></div>
      </div>
      <table class="tablo"><thead><tr><th>Sipariş</th><th class="sag">Bu gönderideki mal</th>
        <th id="nd-bg">Gerçek</th><th id="nd-by">Yansıtılan</th></tr></thead>
        <tbody>${S.gruplar.map(satir).join('')}</tbody></table>
      <div class="yardim" id="nd-yardim" style="margin-top:6px">Mal değerine göre dağıtımda kutular kullanılmaz.</div>
      <div id="nd-sonuc" style="margin-top:12px"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Önizle', sinif: 'dg-sade', kapatir: false, tik: () => gonder(true) },
      { ad: 'Kaydet', sinif: 'dg-ana', tik: () => gonder(false) },
    ],
    acilis: (pen) => {
      const yontem = pen.querySelector('#nd-yontem');
      const tazele = () => {
        const v = yontem.value;
        pen.querySelectorAll('.nd-g, .nd-y').forEach((i) => { i.disabled = v === 'deger'; });
        pen.querySelector('#nd-bg').textContent = v === 'yuzde' ? 'Gerçek (%)' : 'Gerçek ($)';
        pen.querySelector('#nd-by').textContent = v === 'yuzde' ? 'Yansıtılan (%)' : 'Yansıtılan ($)';
        pen.querySelector('#nd-yardim').textContent = v === 'deger' ? 'Paylar bu gönderideki mal değerine göre hesaplanır.'
          : v === 'tutar' ? 'Paylar toplamı girilen toplamla kuruşu kuruşuna eşit olmalı.' : 'Yüzdeler toplamı 100 olmalı.';
      };
      yontem.onchange = tazele; tazele();
    },
  });
  const sayiOku = (el) => Number(String(el.value).replace(',', '.')) || 0;
  async function gonder(onizleme) {
    const pen = document.querySelector('.pencere');
    const govde = {
      onizleme, yontem: pen.querySelector('#nd-yontem').value,
      gercek_toplam: sayiOku(pen.querySelector('#nd-gt')), yansitilan_toplam: sayiOku(pen.querySelector('#nd-yt')),
      paylar: [...pen.querySelectorAll('tbody tr[data-t]')].map((tr) => ({ teklif_id: Number(tr.dataset.t),
        gercek: sayiOku(tr.querySelector('.nd-g')), yansitilan: sayiOku(tr.querySelector('.nd-y')) })),
    };
    try {
      const r = await api('/api/sevkiyat/' + S.sevkiyat.id + '/navlun-dagit', { method: 'POST', govde });
      if (onizleme) {
        pen.querySelector('#nd-sonuc').innerHTML = `<table class="tablo"><thead><tr><th>Sipariş</th><th class="sag">Gerçek pay</th>
          <th class="sag">Yansıtılan pay</th><th class="sag">Proforma navlunu</th></tr></thead><tbody>${r.paylar.map((x) => `
          <tr><td>${kacis(x.teklif_no)}</td><td class="sag">${usd(x.gercek_pay)}</td><td class="sag">${usd(x.yansitilan_pay)}</td>
          <td class="sag">${usd(x.proforma_navlun_once)} → <b>${usd(x.proforma_navlun_sonra)}</b></td></tr>`).join('')}
          <tr><td><b>Toplam</b></td><td class="sag"><b>${usd(r.gercek_toplam)}</b></td><td class="sag"><b>${usd(r.yansitilan_toplam)}</b></td><td></td></tr>
          </tbody></table>${r.yuvarlama.map((y) => `<div class="yardim" style="color:var(--amber)">Yuvarlama: ${
            y.alan === 'gercek' ? 'gerçek' : 'yansıtılan'} navlunda ${usd(y.fark)} kuruş farkı ${kacis(y.teklif_no)} payına yazıldı.</div>`).join('')}
          <div class="yardim">Proforma navlunu değişen onaylı sipariş revize olur; önceki proforma geçmişte saklanır.</div>`;
        return false;
      }
      S = await api('/api/sevkiyat/' + S.sevkiyat.id);
      sDegisti = false;
      bildir('Navlun dağıtıldı' + (r.revize.length ? ` · revize: ${r.revize.map((x) => x.teklif_no + ' RVZ' + x.revizyon_no).join(', ')}` : ''), 'basari');
      cizSevkiyat(kap);
    } catch (e) { bildir(e.message, 'hata'); return false; }
  }
}

async function kaydetSevkiyat({ sessiz = false } = {}) {
  const kb = document.getElementById('sv-kaydet');
  if (kb) { kb.disabled = true; kb.textContent = 'Kaydediliyor…'; }
  try {
    const sv = S.sevkiyat;
    S = await api('/api/sevkiyat/' + sv.id, { method: 'PUT', govde: { ...(sonOnayNo ? { onay_no: sonOnayNo } : {}),
      sevkiyat_no: sv.sevkiyat_no, sevk_tarihi: sv.sevk_tarihi, durum: sv.durum,
      ci_no: sv.ci_no, ci_tarihi: sv.ci_tarihi, teslim_sekli: sv.teslim_sekli,
      mensei_ulke: sv.mensei_ulke, varis_ulke: sv.varis_ulke,
      tasiyici: sv.tasiyici, takip_no: sv.takip_no, tasima_sekli: sv.tasima_sekli,
      kalkis: sv.kalkis, varis: sv.varis, notlar: sv.notlar,
      navlun_musteriye: sv.navlun_musteriye,
      gercek_navlun: sv.gercek_navlun, gumruk_gideri: sv.gumruk_gideri,
      sertifika_gideri: sv.sertifika_gideri, diger_gider: sv.diger_gider,
      data_logger_musteriye: sv.data_logger_musteriye || 0, data_logger_gercek: sv.data_logger_gercek || 0,
      soguk_kutu_musteriye: sv.soguk_kutu_musteriye || 0, soguk_kutu_gercek: sv.soguk_kutu_gercek || 0,
      satirlar: S.satirlar,
      koliler: S.koliler || [],
    } });
    sDegisti = false;
    sonOnayNo = null;
    if (!sessiz) bildir('Kaydedildi', 'basari');
    proformayaBildir(S.proformaya);
    sevkiyatTablosu(); koliTablosu(); sevkiyatRay();
  } catch (e) {
    /* Kapalı dosya: sunucu onay istedi. Ne olduğunu göster, gönderi
       numarasını yazdır, sonra aynı kaydı onayla tekrar gönder. */
    let k = null;
    try { const g = JSON.parse(e.message); if (g && g.kod === 'SEVKIYAT_KAPALI') k = g; } catch { /* değil */ }
    if (k) {
      const onayli = await kapaliDosyaOnayi(k);
      if (!onayli) { bildir('Değişiklik kaydedilmedi', 'hata'); return; }
      sonOnayNo = k.sevkiyat_no;
      await kaydetSevkiyat({ sessiz });
      return;
    }
    bildir('Kaydedilemedi: ' + e.message, 'hata');
  } finally {
    if (kb) { kb.disabled = false; kb.textContent = 'Kaydet'; }
  }
}

/* ══════════════════════════════════════════════════════════════════════
   SONRADAN KALEM EKLEME
   Tedariki girilmeyi unutulan ürün, gönderi oluştuktan sonra eklenebilir.
   Gönderi o kalemi "eksik" diye kapatmışsa kapanış sunucuda baştan kurulur;
   sipariş tutarı ve avans kendiliğinden düzelir.
   ══════════════════════════════════════════════════════════════════════ */
async function kalemEklePenceresi(kap) {
  if (sDegisti) await kaydetSevkiyat({ sessiz: true });
  let liste;
  try { liste = await api('/api/sevkiyat/' + S.sevkiyat.id + '/eklenebilir'); }
  catch (e) { bildir(e.message, 'hata'); return; }
  if (!liste.length) {
    bildir('Bu gönderinin siparişlerinde eklenebilecek kalem yok', 'hata');
    return;
  }
  const coklu = new Set(liste.map((x) => x.teklif_id)).size > 1;
  pencere({
    baslik: 'Sipariş kalemi ekle · ' + S.sevkiyat.sevkiyat_no,
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:14px"><span class="ikon">ⓘ</span>
        <div>Gönderi oluşurken dışarıda kalan sipariş kalemleri. Bu gönderiyle
        <b>eksik diye kapatılmış</b> kalem eklenirse kapanış yeniden hesaplanır;
        sipariş tutarı ve avans buna göre düzelir. Koli, parti ve miad sonra
        koli detayından ya da packing list ile girilir.</div></div>
      <div class="tablo-sar"><table class="t">
        <thead><tr><th style="width:28px"></th>${coklu ? '<th>Sipariş</th>' : ''}<th>Ürün</th>
          <th class="sag">Sipariş</th><th class="sag">Sevk edilen</th><th class="sag">Tedarik</th>
          <th>Durum</th><th class="sag" style="width:96px">Eklenecek</th></tr></thead>
        <tbody>${liste.map((x, i) => `<tr>
          <td class="orta"><input type="radio" name="ke-sec" value="${i}" ${i === 0 ? 'checked' : ''}></td>
          ${coklu ? `<td class="mono" style="font-size:11.5px">${kacis(x.teklif_no)}</td>` : ''}
          <td style="font-size:12.5px">${kacis(x.urun_adi)}${x.barkod ? `<div class="barkod-not">${kacis(x.barkod)}</div>` : ''}</td>
          <td class="sag sayi">${sayi(x.siparis_adet)}</td>
          <td class="sag sayi">${sayi(x.sevk_edilen)}</td>
          <td class="sag sayi" style="color:${x.tedarik_edilen < x.kalan ? 'var(--amber)' : 'inherit'}">${sayi(x.tedarik_edilen)}</td>
          <td style="font-size:12px">${x.bu_kapanis > 0
            ? `<span class="etiket et-amber">bu gönderiyle kapatıldı: ${sayi(x.bu_kapanis)}</span>`
            : '<span class="etiket et-notr">açık</span>'}</td>
          <td class="sag"><input type="number" data-ke-adet="${i}" class="dar" min="1" value="${x.kalan}" style="width:84px"></td>
        </tr>`).join('')}</tbody>
      </table></div>
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px;font-size:13px">
        <input type="checkbox" id="ke-tedarik" checked>
        Tedarik kaydı eksikse farkı tedarik olarak da işle</label>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Gönderiye ekle', sinif: 'dg-ana', tik: async () => {
        const ortu = document.getElementById('ortu');
        const sec = ortu.querySelector('input[name="ke-sec"]:checked');
        if (!sec) { bildir('Kalem seçin', 'hata'); return false; }
        const x = liste[Number(sec.value)];
        const adet = Number(ortu.querySelector(`[data-ke-adet="${sec.value}"]`).value) || 0;
        if (adet <= 0) { bildir('Adet sıfırdan büyük olmalı', 'hata'); return false; }
        const govde = { teklif_satiri_id: x.teklif_satiri_id, adet,
          tedarik_isle: ortu.querySelector('#ke-tedarik').checked };
        let c;
        try {
          c = await api('/api/sevkiyat/' + S.sevkiyat.id + '/kalem-ekle', { govde });
        } catch (e) {
          let k = null;
          try { const g = JSON.parse(e.message); if (g && g.kod === 'SEVKIYAT_KAPALI') k = g; } catch { /* değil */ }
          if (!k) { bildir('Eklenemedi: ' + e.message, 'hata'); return false; }
          if (!(await kapaliDosyaOnayi(k))) return false;
          try { c = await api('/api/sevkiyat/' + S.sevkiyat.id + '/kalem-ekle', { govde: { ...govde, onay_no: k.sevkiyat_no } }); }
          catch (e2) { bildir('Eklenemedi: ' + e2.message, 'hata'); return false; }
        }
        S = c; sDegisti = false;
        const tut = (c.tutarlar || []).map((t) =>
          `${t.teklif_no}: ${usd(t.onceki)} → ${usd(t.sonraki)}`
          + (t.araci ? ` · ${t.araci.teklif_no}: ${usd(t.araci.onceki)} → ${usd(t.araci.sonraki)}` : '')).join(' · ');
        bildir(`${c.eklenen.urun_adi} · ${sayi(c.eklenen.adet)} adet eklendi`
          + (c.eklenen.tedarik ? ` · ${sayi(c.eklenen.tedarik)} adet tedarik işlendi` : '')
          + (tut ? ' · ' + tut : ''), 'basari');
        (c.uyarilar || []).forEach((u) => bildir(u, 'hata'));
        sevkiyatDuzenleyici(kap, S.sevkiyat.id);
      } },
    ],
  });
}

/* ══════════════════════════════════════════════════════════════════════
   PACKING LIST YÜKLEME
   Depodan gelen packing list tablosu doğrudan koli detayına çevrilir.
   O tabloda koli numarası yalnız kolinin İLK satırında yazar, altındaki
   satırlar aynı koliye aittir; ağırlık ve ölçü de koliye aittir. Numara
   aşağı taşınır, yoksa her satır ayrı koli sanılır.
   ══════════════════════════════════════════════════════════════════════ */
const PL_SUTUN = [
  { ad: 'koli',   etiket: 'Koli no',     ipucu: ['CARTON', 'KOLI', 'KUTU', 'BOX'] },
  { ad: 'urun',   etiket: 'Ürün',        ipucu: ['DESCR', 'PRODUCT', 'URUN', 'ILAC', 'ITEM'] },
  { ad: 'adet',   etiket: 'Adet',        ipucu: ['QTY', 'QUANT', 'ADET', 'MIKTAR'] },
  { ad: 'parti',  etiket: 'Parti no',    ipucu: ['BATCH', 'LOT', 'PARTI'] },
  { ad: 'miad',   etiket: 'Miad',        ipucu: ['EXP', 'MIAD', 'SKT'] },
  { ad: 'brut',   etiket: 'Brüt kg',     ipucu: ['GROSS', 'BRUT'] },
  { ad: 'net',    etiket: 'Net kg',      ipucu: ['NET'] },
  { ad: 'olcu',   etiket: 'Ölçü',        ipucu: ['DIMEN', 'OLCU', 'BOYUT', 'SIZE'] },
];

function packingListPenceresi() {
  pencere({
    baslik: 'Packing list yükle · ' + S.sevkiyat.sevkiyat_no,
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:14px"><span class="ikon">ⓘ</span>
        <div>Depodan gelen tablo koli detayına çevrilir. Koli numarası boş bırakılan
        satırlar bir üstteki koliye ait sayılır. <b>Onaylamadan hiçbir şey yazılmaz.</b></div>
      </div>
      <div class="alan"><label>Packing list dosyası (.xlsx / .xls / .csv)</label>
        <input type="file" id="pl-dosya" accept=".xlsx,.xls,.csv"></div>
      <div id="pl-onizleme" style="margin-top:14px"></div>`,
    dugmeler: [{ ad: 'Kapat', sinif: 'dg-hayalet' }],
  });

  document.getElementById('pl-dosya').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const kap = document.getElementById('pl-onizleme');
    kap.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Okunuyor…</div>`;
    try {
      plSutunSec(kap, await plOku(f));
    } catch (err) {
      kap.innerHTML = `<div class="uyari-serit tehlike"><span class="ikon">⚠</span>
        <div>Dosya okunamadı: ${kacis(err.message)}</div></div>`;
    }
  };
}

/** Dosyayı satır dizisine çevirir ve başlık satırını bulur. */
function plOku(dosya) {
  return new Promise((coz, red) => {
    if (!window.XLSX) { red(new Error('Excel kütüphanesi yüklenmedi')); return; }
    const o = new FileReader();
    o.onerror = () => red(new Error('Dosya okunamadı'));
    o.onload = () => {
      try {
        const wb = window.XLSX.read(new Uint8Array(o.result), { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const hepsi = window.XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false })
          .map((r) => r.map((x) => String(x ?? '').trim()));
        if (!hepsi.length) { red(new Error('Sayfa boş')); return; }

        /* Başlık satırı ilk satır olmayabilir: bu tablolarda üstte firma adı,
           tarih ve boş satırlar bulunur. Ürün ve adet sütunu içeren ilk satır
           başlıktır. */
        let bi = hepsi.findIndex((r) => {
          const u = r.map((x) => x.toLocaleUpperCase('tr-TR'));
          const urunVar = u.some((x) => PL_SUTUN[1].ipucu.some((k) => x.includes(k)));
          const adetVar = u.some((x) => PL_SUTUN[2].ipucu.some((k) => x.includes(k)));
          return urunVar && adetVar;
        });
        if (bi < 0) bi = 0;
        coz({ basliklar: hepsi[bi], satirlar: hepsi.slice(bi + 1), basSatir: bi + 1 });
      } catch (e) { red(e); }
    };
    o.readAsArrayBuffer(dosya);
  });
}

function plSutunSec(kap, tablo) {
  const buyuk = tablo.basliklar.map((x) => String(x).toLocaleUpperCase('tr-TR'));
  const tahmin = (ipucu) => {
    const i = buyuk.findIndex((b) => b && ipucu.some((k) => b.includes(k)));
    return i;
  };
  const secenek = (secili) => `<option value="-1">(yok)</option>` +
    tablo.basliklar.map((b, i) =>
      `<option value="${i}" ${i === secili ? 'selected' : ''}>${kacis(b || 'sütun ' + (i + 1))}</option>`).join('');

  kap.innerHTML = `
    <div class="yardim" style="margin-bottom:10px">Başlık satırı ${tablo.basSatir}. satırda bulundu.
      Sütunlar tahmin edildi, yanlışsa değiştirin.</div>
    <div class="izgara iz-4">
      ${PL_SUTUN.map((c) => `<div class="alan"><label>${c.etiket}</label>
        <select data-pl="${c.ad}">${secenek(tahmin(c.ipucu))}</select></div>`).join('')}
    </div>
    <div style="margin-top:14px"><button class="dg dg-ana" id="pl-eslestir">Eşleştir</button></div>
    <div id="pl-sonuc" style="margin-top:14px"></div>`;

  document.getElementById('pl-eslestir').onclick = async () => {
    const s = {};
    kap.querySelectorAll('[data-pl]').forEach((el) => { s[el.dataset.pl] = Number(el.value); });
    if (s.urun < 0) { bildir('Ürün sütunu seçilmeli', 'hata'); return; }

    const al = (r, i) => (i >= 0 && i < r.length ? r[i] : '');
    const satirlar = tablo.satirlar
      .filter((r) => r.some((x) => x))
      .map((r) => ({
        koli_no: al(r, s.koli), urun_adi: al(r, s.urun),
        adet: Number(String(al(r, s.adet)).replace(/\s/g, '').replace(',', '.')) || 0,
        parti_no: al(r, s.parti), miad: miadDuzelt(al(r, s.miad)),
        brut: al(r, s.brut), net: al(r, s.net), olculer: al(r, s.olcu),
      }))
      .filter((r) => r.urun_adi || r.koli_no);

    const sonuc = document.getElementById('pl-sonuc');
    sonuc.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Eşleştiriliyor…</div>`;
    try {
      const c = await api('/api/sevkiyat/' + S.sevkiyat.id + '/koli-eslestir',
        { method: 'POST', govde: { satirlar } });
      plSonucGoster(sonuc, c);
    } catch (e) {
      sonuc.innerHTML = `<div class="uyari-serit tehlike"><span class="ikon">⚠</span><div>${kacis(e.message)}</div></div>`;
    }
  };
}

function plSonucGoster(kap, c) {
  const o = c.ozet;
  kap.innerHTML = `
    <div class="izgara iz-4" style="margin-bottom:12px">
      <div class="olcum"><div class="etiket">Koli</div><div class="deger">${o.koli}</div>
        <div class="ipucu">${o.toplam} satır · ${sayi(o.adet)} adet</div></div>
      <div class="olcum iyi"><div class="etiket">Kesin eşleşen</div><div class="deger">${o.kesin}</div></div>
      <div class="olcum ${o.supheli ? 'uyari' : ''}"><div class="etiket">Şüpheli</div>
        <div class="deger">${o.supheli}</div><div class="ipucu">siz onaylamadan işlenmez</div></div>
      <div class="olcum ${o.yok ? 'kotu' : ''}"><div class="etiket">Bulunamayan</div>
        <div class="deger">${o.yok}</div><div class="ipucu">sevkiyatta yok</div></div>
    </div>

    ${c.uyusmazlik.length ? `<div class="uyari-serit dikkat" style="margin-bottom:12px">
      <span class="ikon">⚠</span><div><b>Adet uyuşmuyor</b><br>
      ${c.uyusmazlik.map((u) => `${kacis(u.urun_adi)}: sevkiyatta ${sayi(u.sevk_adet)},
        listede ${sayi(u.listede)} (${u.fark > 0 ? 'eksik' : 'fazla'} ${sayi(Math.abs(u.fark))})`).join('<br>')}
      </div></div>`
      : `<div class="etiket et-yesil" style="margin-bottom:12px">Adetler sevkiyatla birebir tutuyor</div>`}

    <div class="tablo-sar" style="max-height:340px;overflow:auto"><table class="t">
      <thead><tr><th style="width:34px" class="orta">✓</th><th style="width:44px">Koli</th>
        <th>Listedeki ad</th><th>Sevkiyattaki kalem</th>
        <th class="sag" style="width:64px">Adet</th><th style="width:96px">Parti</th>
        <th style="width:74px">Miad</th></tr></thead>
      <tbody>${c.satirlar.map((x, i) => {
        const secili = x.durum === 'kesin';
        const renk = x.durum === 'kesin' ? 'var(--yesil)' : x.durum === 'supheli' ? 'var(--amber)' : 'var(--metin-3)';
        return `<tr>
          <td class="orta"><input type="checkbox" data-pl-u="${i}" ${secili ? 'checked' : ''}
            ${x.durum === 'yok' ? 'disabled' : ''}></td>
          <td class="orta mono">${kacis(x.koli_no)}</td>
          <td style="font-size:12px">${kacis(x.gelen_ad)}</td>
          <td style="font-size:12px">${x.durum === 'yok'
            ? '<span style="color:var(--metin-3)">sevkiyatta yok</span>'
            : `<select data-pl-h="${i}">${x.adaylar.map((a) =>
                `<option value="${a.sevkiyat_satiri_id}" ${a.sevkiyat_satiri_id === x.sevkiyat_satiri_id ? 'selected' : ''}>${kacis(a.ad)} · ${a.skor}</option>`).join('')}</select>
               <span style="color:${renk};font-weight:600;margin-left:5px">${x.skor}</span>`}</td>
          <td class="sag sayi">${sayi(x.adet)}</td>
          <td class="mono" style="font-size:11px">${kacis(x.parti_no || '')}</td>
          <td style="font-size:11px">${kacis(x.miad || '')}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>

    <div class="uyari-serit dikkat" style="margin-top:12px"><span class="ikon">⚠</span>
      <div>İşaretlediğiniz satırlar <b>mevcut koli detayının yerine geçer</b>.
      Şüpheli satırlar işaretsiz geldi, tek tek bakın.</div></div>
    <div style="margin-top:12px;display:flex;gap:8px;align-items:center">
      <button class="dg dg-ana" id="pl-uygula">Seçilenleri koliye çevir</button>
      <span class="yardim" id="pl-sayac"></span>
    </div>`;

  const sayac = () => {
    const n = kap.querySelectorAll('[data-pl-u]:checked').length;
    document.getElementById('pl-sayac').textContent = `${n} satır işlenecek`;
  };
  kap.querySelectorAll('[data-pl-u]').forEach((el) => { el.onchange = sayac; });
  sayac();

  document.getElementById('pl-uygula').onclick = async () => {
    const secili = [...kap.querySelectorAll('[data-pl-u]:checked')].map((el) => Number(el.dataset.plU));
    if (!secili.length) { bildir('İşlenecek satır seçilmedi', 'hata'); return; }

    // Koli koli topla; aynı koliye ait satırlar bir arada durur
    const koliler = new Map();
    for (const i of secili) {
      const x = c.satirlar[i];
      const sec = kap.querySelector(`[data-pl-h="${i}"]`);
      const hedef = sec ? Number(sec.value) : x.sevkiyat_satiri_id;
      if (!hedef) continue;
      if (!koliler.has(x.koli_no)) {
        koliler.set(x.koli_no, { koli_no: x.koli_no, net_agirlik: 0, brut_agirlik: 0,
          olculer: '', icerik: [] });
      }
      const k = koliler.get(x.koli_no);
      if (x.net !== null && x.net !== undefined) k.net_agirlik = x.net;
      if (x.brut !== null && x.brut !== undefined) k.brut_agirlik = x.brut;
      if (x.olculer) k.olculer = x.olculer;
      k.icerik.push({ sevkiyat_satiri_id: hedef, adet: x.adet,
        parti_no: x.parti_no || '', miad: x.miad || '' });
    }

    S.koliler = [...koliler.values()];
    koliDegisti();
    await kaydetSevkiyat({ sessiz: true });
    document.querySelector('#ortu [data-kapat]')?.click();
    bildir(`${S.koliler.length} koli oluşturuldu`, 'basari');
  };
}

/* ══════════════════════════════════════════════════════════════════════
   ŞİRKETTEN ÇEK
   Sevkiyat fiziksel bir iştir: kutular, adetler, parti ve miad şirket
   tarafında oluşur ve orada yönetilir. Aracı bu bilgileri değiştirmez,
   olduğu gibi çeker ve üzerine yalnız KENDİ FİYATINI koyarak belgesini
   üretir. Böylece iki taraf aynı kutuya farklı adet yazamaz.
   ══════════════════════════════════════════════════════════════════════ */
async function sirkettenCekPenceresi() {
  const b = document.getElementById('sv-cek');
  if (b) { b.disabled = true; b.textContent = 'Çekiliyor…'; }
  let veri = null;
  try {
    veri = await api('/api/sevkiyat/' + S.sevkiyat.id + '/araci-belge');
  } catch (e) {
    bildir(e.message, 'hata');
    return;
  } finally {
    if (b) { b.disabled = false; b.textContent = '↓ Şirketten çek'; }
  }

  const o = veri.ozet;
  const koli = (veri.koliler || []).length;
  const eksik = veri.fiyati_bulunamayan || [];

  pencere({
    baslik: 'Şirketten çekildi · ' + S.sevkiyat.sevkiyat_no,
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:14px">
        <span class="ikon">ⓘ</span>
        <div><b>Fiziksel bilgiler şirket tarafından alındı, fiyatlar sizin.</b><br>
        Kutular, adetler, parti ve miad aynen kullanılır. Belgeye giren fiyat
        ve navlun aracı teklifinizden gelir; şirketin rakamları belgeye girmez.</div>
      </div>

      <div class="izgara iz-4" style="margin-bottom:14px">
        <div class="olcum"><div class="etiket">Koli</div><div class="deger">${koli}</div>
          <div class="ipucu">şirketten alındı</div></div>
        <div class="olcum"><div class="etiket">Kalem</div><div class="deger">${o.satir_sayisi}</div>
          <div class="ipucu">${sayi(o.toplam_adet)} adet</div></div>
        <div class="olcum"><div class="etiket">Mal bedeli</div><div class="deger">${usd(o.tutar, 0)}</div>
          <div class="ipucu">aracı fiyatlarıyla</div></div>
        <div class="olcum"><div class="etiket">Navlun</div><div class="deger">${usd(o.navlun_musteriye, 0)}</div>
          <div class="ipucu">aracı teklifinden</div></div>
      </div>

      ${eksik.length ? `<div class="uyari-serit dikkat" style="margin-bottom:14px">
        <span class="ikon">⚠</span><div><b>${eksik.length} kalemin aracı fiyatı bulunamadı</b><br>
        Belgede sıfır görünecek: ${eksik.map(kacis).join(', ')}<br>
        Şirket fiyatına düşülmez; aracı teklifinde bu kalemlerin fiyatını girin.</div></div>` : ''}

      <div class="fark-baslik">Belgeye girecek tutar</div>
      <div class="tablo-sar" style="max-height:260px;overflow:auto"><table class="t">
        <thead><tr><th>Ürün</th><th class="sag" style="width:70px">Adet</th>
          <th class="sag" style="width:90px">Birim</th><th class="sag" style="width:110px">Tutar</th></tr></thead>
        <tbody>${veri.satirlar.map((r) => `<tr>
          <td style="font-size:12px">${kacis(r.urun_adi)}</td>
          <td class="sag sayi">${sayi(r.sevk_adet)}</td>
          <td class="sag sayi ${r.birim_fiyat_usd ? '' : 'uyari-metin'}">${usd(r.birim_fiyat_usd)}</td>
          <td class="sag sayi kalin">${usd(r.sevk_adet * r.birim_fiyat_usd)}</td>
        </tr>`).join('')}</tbody>
        <tfoot><tr style="background:var(--yuzey-2);font-weight:620">
          <td colspan="3" style="padding:10px 12px">Fatura toplamı (navlun dahil)</td>
          <td class="sag sayi">${usd(o.fatura_toplam)}</td>
        </tr></tfoot>
      </table></div>`,
    dugmeler: [
      { ad: 'Kapat', sinif: 'dg-hayalet' },
      { ad: 'Packing List', sinif: 'dg-sade', kapatir: false, tik: () => {
        packingListUret(veri, sirketiBul());
        return false;
      } },
      { ad: 'Aracı CI indir', sinif: 'dg-ana', tik: () => {
        ciUret(veri, sirketiBul());
        return true;
      } },
    ],
  });
}


/** Aracı, şirket gönderisini görüntüler ama değiştiremez. */
function saltOkunurYap(kap) {
  kap.querySelectorAll('.icerik input, .icerik select, .icerik textarea').forEach((el) => {
    el.readOnly = true;
    el.disabled = el.tagName === 'SELECT';
    el.classList.add('turetilmis');
  });
  kap.querySelectorAll('[data-koli-sil], [data-icerik-sil], [data-icerik-ekle], #sv-koli-ekle, #sv-koli-oto, #sv-koli-excel')
    .forEach((b) => { b.disabled = true; b.style.display = 'none'; });

  const govde = kap.querySelector('.icerik');
  if (govde && !kap.querySelector('#sv-okuma-serit')) {
    const serit = document.createElement('div');
    serit.id = 'sv-okuma-serit';
    serit.className = 'uyari-serit bilgi';
    serit.style.marginBottom = '16px';
    serit.innerHTML = `<span class="ikon">ⓘ</span>
      <div><b>Bu gönderi şirket tarafından yönetiliyor.</b><br>
      Kutular, adetler, ağırlıklar ve parti bilgisi burada değiştirilemez;
      fiziksel işlem şirket tarafında yapılır. Kendi faturanız için üstteki
      <b>Şirketten çek</b> düğmesini kullanın.</div>`;
    govde.insertBefore(serit, govde.firstChild);
  }
}

/**
 * Sevkiyatı siler. Yanlış açılan gönderi sistemde kalırsa siparişin durumu
 * yanlış görünür ve adetler iki kez sayılır. Silmeden önce neyin gideceği
 * gösterilir ve sevkiyat numarası yazdırılarak onay alınır; kazayla
 * silinmesi mümkün olmasın.
 */
async function sevkiyatiSil() {
  const sv = S.sevkiyat;
  const o = S.ozet;
  const koli = (S.koliler || []).length;
  const ciKesilmis = !!sv.ci_no && sv.ci_no !== sv.sevkiyat_no;

  const onayli = await new Promise((coz) => {
    let sonuc = false;
    pencere({
      baslik: 'Sevkiyatı sil · ' + sv.sevkiyat_no,
      govde: `
        <div class="uyari-serit tehlike" style="margin-bottom:14px">
          <span class="ikon">⚠</span>
          <div><b>Bu gönderi ve bağlı kayıtları kalıcı olarak silinecek.</b><br>
          ${ciKesilmis ? 'Bu sevkiyat için <b>' + kacis(sv.ci_no) + '</b> numaralı fatura kesilmiş. Silerseniz belge kayıtsız kalır.<br>' : ''}
          Siparişin sevk durumu yeniden hesaplanır. Tahsilatlar siparişe bağlıdır, silinmez.</div>
        </div>
        <div class="fark-baslik">Silinecekler</div>
        <div class="fark-listesi">
          <div class="fark-satir">${o.satir_sayisi} kalem · ${sayi(o.toplam_adet)} adet</div>
          <div class="fark-satir">${koli} koli detayı</div>
          ${S.gruplar.map((g) => `<div class="fark-satir">${kacis(g.teklif.teklif_no)} siparişinin sevk kaydı</div>`).join('')}
        </div>
        <div class="alan" style="margin-top:16px">
          <label>Onaylamak için sevkiyat numarasını yazın: <b class="mono">${kacis(sv.sevkiyat_no)}</b></label>
          <input id="sil-no" placeholder="${kacis(sv.sevkiyat_no)}" autocomplete="off">
        </div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Sevkiyatı sil', sinif: 'dg-tehlike', tik: () => {
          if (document.getElementById('sil-no').value.trim() !== sv.sevkiyat_no) {
            bildir('Sevkiyat numarası eşleşmedi', 'hata');
            return false;
          }
          sonuc = true;
          return true;
        } },
      ],
      kapanista: () => coz(sonuc),
    });
  });
  if (!onayli) return;

  try {
    await api('/api/sevkiyat/' + sv.id, { method: 'DELETE' });
    bildir(sv.sevkiyat_no + ' silindi', 'basari');
    git('sevkiyat');
  } catch (e) {
    bildir('Silinemedi: ' + e.message, 'hata');
  }
}

/* ══════════════════════════════════════════════════════════════════════
   SEVKİYAT AKIŞI
   Gönderi durumu bir formun içine gömülü açılır listede kalırsa kimse
   ilerletmez: iki gönderi siparişi kapandığı halde "Hazırlanıyor"da kaldı.
   Adımlar görünür ve tek tıkla ilerler.
   ══════════════════════════════════════════════════════════════════════ */
const SEVK_AKIS = ['Hazırlanıyor', 'Yolda', 'Teslim Edildi'];

function sevkiyatAkisi(sv) {
  const iptal = sv.durum === 'İptal';
  const simdi = SEVK_AKIS.indexOf(sv.durum);
  if (araciBelge()) {
    // Aracı gönderiyi ilerletmez, yalnız nerede olduğunu görür
    return `<div class="akis" style="margin-bottom:16px">
      ${SEVK_AKIS.map((a, i) => `<span class="akis-adim ${!iptal && i < simdi ? 'tamam' : ''} ${!iptal && i === simdi ? 'simdi' : ''}">${a}</span>`).join('<span class="akis-ok">→</span>')}
    </div>`;
  }
  return `<div class="akis" style="margin-bottom:16px">
    ${SEVK_AKIS.map((a, i) => `
      <button class="akis-adim ${!iptal && i < simdi ? 'tamam' : ''} ${!iptal && i === simdi ? 'simdi' : ''}"
        data-sevk-durum="${a}">${a}</button>`).join('<span class="akis-ok">→</span>')}
    <span class="akis-ok">·</span>
    <button class="akis-adim ${iptal ? 'kayip' : ''}" data-sevk-durum="İptal">İptal</button>
  </div>`;
}

/** Taşıdığı siparişlerin hepsi kapandıysa gönderi de kapanmış sayılmalı. */
function kapaliSiparis() {
  const kilitli = ['Tahsil Edildi', 'Kapandı', 'Kaybedildi'];
  return S.gruplar.length > 0 && S.gruplar.every((g) => kilitli.includes(g.teklif.durum));
}

function kapaliUyarisi() {
  if (!kapaliSiparis()) return '';
  const bitmis = S.sevkiyat.durum === 'Teslim Edildi' || S.sevkiyat.durum === 'İptal';
  return `<div class="uyari-serit ${bitmis ? 'bilgi' : 'dikkat'}" style="margin-bottom:16px">
    <span class="ikon">${bitmis ? 'ⓘ' : '⚠'}</span>
    <div><b>Bu gönderinin siparişleri kapandı.</b>
    ${bitmis
      ? ' Dosya kapalı; değişiklik yapmak için onay istenir.'
      : ` Gönderi hâlâ <b>${kacis(S.sevkiyat.durum)}</b> görünüyor.
          Mal teslim edildiyse yukarıdan <b>Teslim Edildi</b> yapın, yoksa
          raporlarda tamamlanmamış iş gibi durur.`}</div>
  </div>`;
}

/**
 * Kapanmış dosyada değişiklik onayı. Tamamlanmış bir işin kaydını
 * değiştirmek geçmişi bozar; kazayla olmaması için gönderi numarası
 * yazdırılır. Şifre sorulmaz: şifre paylaşılır, numara yazmak ise
 * ne değiştirdiğinize bakmaya zorlar.
 */
function kapaliDosyaOnayi(k) {
  return new Promise((coz) => {
    let sonuc = false;
    pencere({
      baslik: 'Kapanmış dosyada değişiklik',
      govde: `
        <div class="uyari-serit dikkat" style="margin-bottom:14px">
          <span class="ikon">⚠</span>
          <div><b>${kacis(k.mesaj)}</b><br>
          Bu gönderinin siparişleri tahsil edilmiş ya da kapanmış durumda.
          Kesilmiş belgeler ve tahsilat kayıtları bu gönderiye dayanıyor.</div>
        </div>
        <div class="alan">
          <label>Onaylamak için gönderi numarasını yazın: <b class="mono">${kacis(k.sevkiyat_no)}</b></label>
          <input id="kapali-no" placeholder="${kacis(k.sevkiyat_no)}" autocomplete="off">
          <span class="yardim">Değişiklik hareket kaydına kimin yaptığıyla birlikte geçer.</span>
        </div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Değişikliği kaydet', sinif: 'dg-tehlike', tik: () => {
          if (document.getElementById('kapali-no').value.trim() !== k.sevkiyat_no) {
            bildir('Gönderi numarası eşleşmedi', 'hata');
            return false;
          }
          sonuc = true;
          return true;
        } },
      ],
      kapanista: () => coz(sonuc),
    });
  });
}

/** CI'daki navlun ve ek kalemler proformaya işlendiyse kullanıcıya söylenir. */
function proformayaBildir(liste) {
  if (!Array.isArray(liste) || !liste.length) return;
  bildir('Proforma güncellendi: ' + liste.map((x) => `${x.teklif_no} (${x.kalemler.map((k) =>
    `${k.kalem} ${k.eski} → ${k.yeni}`).join(', ')})`).join('; '), 'basari');
}
