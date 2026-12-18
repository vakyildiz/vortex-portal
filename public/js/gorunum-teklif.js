/* Vortex — Teklif listesi ve düzenleyici */
import {
  durum, api, usd, kisaUsd, yuzde, sayi, tarih, tarihSaat, bugun, kacis, bildir, pencere, onay,
  durumEtiketi, marjSinifi, gecikmeli, vurguAta, sirketBul, sembol, para, hazirlayanRozeti,
} from './cekirdek.js';
import { hesapla, hesaplaAraci, karsilastir, marjdanMarkup, markuptanMarj, fiyattanMarj, marjdanFiyat, teklifParametresiOku,
  maliyetCarpani as cekirdekCarpani } from '/calc.mjs';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';
import { sevkiyatOlusturPenceresi } from './gorunum-sevkiyat.js';
import { pdfUret, excelUret } from './cikti.js';
import { talepAcPenceresi } from './ek-adet-talep.js';
import { musteriFormu } from './gorunum-musteri.js';
import { topluEklePenceresi } from './toplu-ekle.js';
import { takipKartiCiz, gonderimKanaliSor } from './takip.js';
import { tahsilatFormu as tahsilatPenceresi } from './gorunum-tahsilat.js';
import { ydFiyatDuzenle, ydFiyatSil, kartEtiketi, kategoriSecimi } from './yd.js';

/* ══════════════════════════════════════════════════════════════════════
   TEKLİF LİSTESİ
   ══════════════════════════════════════════════════════════════════════ */
/* Teklif listesinde işaretlenen durumlar kullanıcı başına hatırlanır.
   Varsayılan: işi süren teklifler. Kaybedilenler ve siparişe dönenler
   istendiğinde işaretlenir. */
const VARSAYILAN_DURUMLAR = ['Taslak', 'Gönderildi', 'Revize'];
const filtreAnahtari = () => 'bsp_teklif_filtre_' + durum.kullanici.kod;
function filtreOku() {
  try {
    const f = JSON.parse(localStorage.getItem(filtreAnahtari()) || 'null');
    if (f && Array.isArray(f.durumlar)) {
      return { durumlar: f.durumlar.filter((x) => durum.durumlar.includes(x)), silinen: !!f.silinen, katman: f.katman || '' };
    }
  } catch { /* özel pencere ya da bozuk kayıt */ }
  return { durumlar: [...VARSAYILAN_DURUMLAR], silinen: false, katman: '' };
}
function filtreYaz(f) {
  try { localStorage.setItem(filtreAnahtari(), JSON.stringify({ durumlar: f.durumlar, silinen: f.silinen, katman: f.katman })); }
  catch { /* kaydedilemezse bu oturumda geçerli kalır */ }
}

export async function teklifListesi(kap) {
  const rol = durum.kullanici.rol;
  const kayitli = filtreOku();
  let filtre = { q: '', katman: rol === 'ARACI' ? kayitli.katman : '', durumlar: kayitli.durumlar,
    silinen: kayitli.silinen, hepsiArama: false };

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Teklifler</h1><div class="alt" id="teklif-alt">—</div></div>
    <div class="sag">
      <div class="arama-sar" style="min-width:250px"><input id="ara" placeholder="Teklif no veya müşteri…"></div>
      ${rol === 'ARACI' ? `
      <div class="bolumlu" id="f-katman">
        <button class="${filtre.katman === '' ? 'aktif' : ''}" data-k="">Tümü</button>
        <button class="${filtre.katman === 'SIRKET' ? 'aktif' : ''}" data-k="SIRKET">Şirket</button>
        <button class="${filtre.katman === 'ARACI' ? 'aktif' : ''}" data-k="ARACI">Aracı</button>
      </div>` : ''}
      <button class="dg dg-ana" id="yeni" title="Yeni teklif (Ctrl+N, tarayıcı engellerse Alt+N)">＋ Yeni teklif</button>
    </div>
  </div>
  <div class="icerik">
    <div class="filtre-serit" id="f-durumlar">
      ${durum.durumlar.map((d) => `<label class="filtre-cip ${d === 'Kaybedildi' ? 'kayip' : ''}">
        <input type="checkbox" data-fd="${kacis(d)}" ${filtre.durumlar.includes(d) ? 'checked' : ''}>
        <span>${kacis(d)}</span><span class="n" data-fn="${kacis(d)}"></span></label>`).join('')}
      <label class="filtre-cip silinen"><input type="checkbox" id="f-silinen" ${filtre.silinen ? 'checked' : ''}>
        <span>Silinenler</span><span class="n" data-fn="_silinen"></span></label>
      <span class="filtre-kisa">
        <button class="dg dg-hayalet dg-k" data-fk="teklif">Açık teklifler</button>
        <button class="dg dg-hayalet dg-k" data-fk="hepsi">Tümü</button>
        <button class="dg dg-hayalet dg-k" data-fk="temizle">Temizle</button>
      </span>
    </div>
    <div class="kart"><div class="kart-govde sıkı" id="liste"></div></div>
    <div id="silinen-liste" style="margin-top:16px"></div>
  </div>`;

  const liste = kap.querySelector('#liste');
  const silinenKap = kap.querySelector('#silinen-liste');

  const sayimYukle = async () => {
    try {
      const s = await api('/api/teklif-sayim' + (filtre.katman ? '?katman=' + filtre.katman : ''));
      kap.querySelectorAll('[data-fn]').forEach((el) => {
        const n = s[el.dataset.fn] || 0;
        el.textContent = n ? String(n) : '';
      });
    } catch { /* sayı gelmezse işaretler yine çalışır */ }
  };

  const silinenleriYukle = async () => {
    if (!filtre.silinen) { silinenKap.innerHTML = ''; return; }
    let l = [];
    try { l = await api('/api/teklif-silinen'); } catch (e) { bildir(e.message, 'hata'); }
    const q = filtre.q.toLocaleLowerCase('tr-TR');
    if (q) l = l.filter((x) => `${x.teklif_no} ${x.musteri_unvan || ''}`.toLocaleLowerCase('tr-TR').includes(q));
    if (rol === 'ARACI' && filtre.katman) l = l.filter((x) => x.katman === filtre.katman);
    silinenKap.innerHTML = `<div class="kart" style="border-color:color-mix(in srgb,var(--kirmizi) 25%,var(--cizgi))">
      <div class="kart-bas"><h2 style="color:var(--kirmizi)">Silinen teklifler</h2>
        <div class="sag"><span class="etiket et-notr">${l.length} kayıt</span></div></div>
      <div class="kart-govde sıkı">${l.length ? `<div class="tablo-sar"><table class="t">
        <thead><tr><th>Teklif No</th><th>Müşteri</th><th>Silindiğindeki durum</th><th class="sag">Tutar</th>
          <th>Silinme</th><th>Silen</th><th></th></tr></thead>
        <tbody>${l.map((x) => `<tr>
          <td class="mono kalin">${kacis(x.teklif_no)}${rol === 'ARACI' && x.katman === 'ARACI' ? ' <span class="katman-rozet araci" style="font-size:10px;padding:2px 8px">Aracı</span>' : ''}</td>
          <td>${kacis(x.musteri_unvan || '—')}</td>
          <td>${durumEtiketi(x.durum)}</td>
          <td class="sag sayi">${usd(x.tutar_usd)}</td>
          <td style="white-space:nowrap;color:var(--metin-2)">${tarih(x.tarih)}</td>
          <td style="color:var(--metin-3)">${kacis(x.silen || '')}</td>
          <td class="sag"><button class="dg dg-sade dg-k" data-geri="${x.id}">Geri al</button></td>
        </tr>`).join('')}</tbody></table></div>`
      : '<div style="padding:14px 18px;font-size:13px;color:var(--metin-3)">Silinen teklif yok.</div>'}</div></div>`;
    silinenKap.querySelectorAll('[data-geri]').forEach((b) => {
      b.onclick = async () => {
        if (!(await onay('Bu teklif aynı numara, satırlar ve takip geçmişiyle geri yüklenecek.',
          { baslik: 'Silinen teklifi geri al', onayAdi: 'Geri al', tehlike: false }))) return;
        try {
          const c = await api(`/api/teklif-silinen/${b.dataset.geri}/geri-al`, { method: 'POST' });
          bildir(`${c.teklif_no} geri alındı`, 'basari');
          git('teklif-detay', c.id);
        } catch (e) { bildir(e.message, 'hata'); }
      };
    });
  };

  const durumlariUygula = (yeni) => {
    filtre.durumlar = yeni;
    kap.querySelectorAll('[data-fd]').forEach((c) => { c.checked = yeni.includes(c.dataset.fd); });
    filtreYaz(filtre);
    filtre.hepsiArama = false;
    yukle();
  };

  /* Sıralama: başlığa tıklanınca A'dan Z'ye, tekrar tıklanınca tersine.
     Metin alanları Türkçe alfabeye göre sıralanır; yoksa Ç, Ğ, İ, Ö, Ş, Ü
     listenin sonuna atılır ve müşteri aramak eziyet olur. */
  let veri = [];
  let tSira = { alan: 'tarih', yon: -1 };
  const siralaTeklif = (a, yon) => {
    veri.sort((x, y) => {
      let u = x[a], v = y[a];
      if (typeof u === 'string' || typeof v === 'string') {
        return String(u ?? '').localeCompare(String(v ?? ''), 'tr', { sensitivity: 'base' }) * yon;
      }
      return ((Number(u) || 0) - (Number(v) || 0)) * yon;
    });
  };

  const yukle = async () => {
    liste.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
    silinenleriYukle();
    sayimYukle();
    if (!filtre.durumlar.length && !filtre.hepsiArama) {
      veri = [];
      kap.querySelector('#teklif-alt').textContent = 'durum seçilmedi';
      liste.innerHTML = bosKutu('Durum seçilmedi', 'Yukarıdan görmek istediğiniz durumları işaretleyin.');
      return;
    }
    const p = new URLSearchParams();
    if (filtre.q) p.set('q', filtre.q);
    if (filtre.katman) p.set('katman', filtre.katman);
    if (!filtre.hepsiArama) p.set('durumlar', filtre.durumlar.join(','));
    else p.set('siparis', '1');
    const rows = await api('/api/teklif?' + p);
    veri = rows;
    kap.querySelector('#teklif-alt').textContent =
      `${sayi(rows.length)} kayıt · toplam ${usd(rows.reduce((a, r) => a + r.toplam_usd * (Number(r.usd_paritesi) || 1), 0), 0)}`
      + (rows.some((r) => r.para_birimi === 'EUR') ? ' (USD karşılığı)' : '')
      + (filtre.hepsiArama ? ' · tüm durumlarda' : '');

    if (!rows.length) {
      const aramaVar = !!filtre.q && !filtre.hepsiArama;
      liste.innerHTML = bosKutu('Teklif bulunamadı',
        aramaVar ? 'İşaretli durumlarda sonuç yok.' : filtre.q ? 'Aramayı değiştirmeyi deneyin.' : 'Seçili durumlarda teklif yok.',
        aramaVar ? '<button class="dg dg-sade" id="hepsinde-ara">Tüm durumlarda ara</button>'
          : `<button class="dg dg-ana" onclick="vxGit('teklif-detay','yeni')">＋ Yeni teklif</button>`);
      const h = liste.querySelector('#hepsinde-ara');
      if (h) h.onclick = () => { filtre.hepsiArama = true; yukle(); };
      return;
    }
    tabloyuCiz();
  };

  const ok = (a) => tSira.alan === a ? (tSira.yon > 0 ? ' ↑' : ' ↓') : ' ⇅';

  const tabloyuCiz = () => {
    liste.innerHTML = `<div class="tablo-sar"><table class="t">
      <thead><tr>
        <th class="sirala" data-s="teklif_no">Teklif No${ok('teklif_no')}</th>${
          rol === 'ARACI' ? '<th class="sirala" data-s="katman">Katman' + ok('katman') + '</th>' : ''}
        <th class="sirala" data-s="sirket_kod">Şirket${ok('sirket_kod')}</th>
        <th class="sirala" data-s="musteri_unvan">Müşteri${ok('musteri_unvan')}</th>
        <th class="sirala" data-s="tarih">Tarih${ok('tarih')}</th>
        <th class="sirala" data-s="durum">Durum${ok('durum')}</th>
        <th class="sag sirala" data-s="satir_sayisi">Satır${ok('satir_sayisi')}</th>
        <th class="sag sirala" data-s="toplam_usd">Tutar${ok('toplam_usd')}</th>
        <th class="sag sirala" data-s="kar_usd">Kâr${ok('kar_usd')}</th>
        <th class="sag sirala" data-s="marj_yuzde">Markup${ok('marj_yuzde')}</th>
        <th class="sag sirala sut-marj" data-s="marj_yuzde">Marj${ok('marj_yuzde')}</th>
        <th class="sag sirala" data-s="bakiye">Bakiye${ok('bakiye')}</th>
      </tr></thead>
      <tbody>${veri.map((r) => `
        <tr class="tiklanir" data-id="${r.id}">
          <td class="mono kalin">${kacis(r.teklif_no)}${hazirlayanRozeti(r.hazirlayan)}${rol === 'ARACI' && r.katman === 'SIRKET' && r.araci_kopya_var === false
            ? ` <span class="etiket et-notr" style="font-size:9.5px;padding:1px 6px" title="Bu şirket teklifinin aracı kopyası yok. Teklifi açıp Aracı kopyası oluştur ile açabilirsiniz">kopya yok</span>` : ''}${r.kontrol_bekleyen
            ? ` <span class="etiket et-amber" style="font-size:9.5px;padding:1px 6px" title="Şirket teklifi değişti, fiyatları kontrol et">kontrol</span>` : ''}</td>
          ${rol === 'ARACI' ? `<td><span class="katman-rozet ${r.katman === 'ARACI' ? 'araci' : 'sirket'}" style="font-size:10px;padding:2px 8px">${r.katman === 'ARACI' ? 'Aracı' : 'Şirket'}</span></td>` : ''}
          <td><span class="etiket et-notr" style="background:color-mix(in srgb,${kacis(r.sirket_renk)} 12%,#fff);color:${kacis(r.sirket_renk)}">${kacis(r.sirket_kod)}</span></td>
          <td>${kacis(r.musteri_unvan || '—')}${r.musteri_ulke ? `<span style="color:var(--metin-3)"> · ${kacis(r.musteri_ulke)}</span>` : ''}</td>
          <td style="white-space:nowrap;color:var(--metin-2)">${tarih(r.tarih)}</td>
          <td>${durumEtiketi(r.durum)}</td>
          <td class="sag sayi">${r.satir_sayisi}</td>
          <td class="sag sayi kalin">${para(r.toplam_usd, r.para_birimi)}</td>
          <td class="sag sayi">${para(r.kar_usd, r.para_birimi)}</td>
          <td class="sag sayi ${marjSinifi(r.marj_yuzde)}">${r.toplam_usd ? yuzde(marjdanMarkup(r.marj_yuzde)) : '—'}</td>
          <td class="sag sayi sut-marj ${marjSinifi(r.marj_yuzde)}">${yuzde(r.marj_yuzde)}</td>
          <td class="sag sayi" style="color:${r.bakiye === null ? 'var(--metin-3)' : r.bakiye > 0.01 ? 'var(--amber)' : 'var(--yesil)'}"
            ${r.bakiye === null ? 'title="Teklif onaylanınca borç oluşur"' : ''}>${r.bakiye === null ? '—' : para(r.bakiye, r.para_birimi)}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;
    liste.querySelectorAll('[data-s]').forEach((th) => {
      th.onclick = () => {
        const a = th.dataset.s;
        tSira = { alan: a, yon: tSira.alan === a ? -tSira.yon : 1 };
        siralaTeklif(tSira.alan, tSira.yon);
        tabloyuCiz();
      };
    });
    liste.querySelectorAll('[data-id]').forEach((tr) => {
      /* Aracı kullanıcısı şirket satırına tıklayınca aracı kopyası açılır; hızlı
         çalışırken şirket tarafında yanlış işlem yapılmasın. Yalnız "Şirket"
         süzgeci bilerek seçildiyse şirket teklifi açılır. */
      const r = veri.find((x) => String(x.id) === tr.dataset.id);
      tr.onclick = () => git('teklif-detay', rol === 'ARACI' && filtre.katman !== 'SIRKET' && r && r.araci_kopya_id
        ? String(r.araci_kopya_id) : tr.dataset.id);
    });
  };

  kap.querySelector('#ara').oninput = gecikmeli((e) => { filtre.q = e.target.value; filtre.hepsiArama = false; yukle(); }, 260);
  kap.querySelectorAll('[data-fd]').forEach((c) => {
    c.onchange = () => durumlariUygula([...kap.querySelectorAll('[data-fd]:checked')].map((x) => x.dataset.fd));
  });
  kap.querySelector('#f-silinen').onchange = (e) => { filtre.silinen = e.target.checked; filtreYaz(filtre); silinenleriYukle(); };
  kap.querySelectorAll('[data-fk]').forEach((b) => {
    b.onclick = () => durumlariUygula(b.dataset.fk === 'hepsi' ? [...durum.durumlar]
      : b.dataset.fk === 'temizle' ? [] : [...VARSAYILAN_DURUMLAR]);
  });
  const fk = kap.querySelector('#f-katman');
  if (fk) fk.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      fk.querySelectorAll('button').forEach((x) => x.classList.remove('aktif'));
      b.classList.add('aktif'); filtre.katman = b.dataset.k; filtreYaz(filtre); yukle();
    };
  });
  kap.querySelector('#yeni').onclick = () => git('teklif-detay', 'yeni');
  await yukle();
}

/* ══════════════════════════════════════════════════════════════════════
   TEKLİF DÜZENLEYİCİ
   ══════════════════════════════════════════════════════════════════════ */
let T = null;          // { teklif, satirlar, ... }
let kaydetGerekli = false;
let siralama = { alan: null, artan: true };

export async function teklifDuzenleyici(kap, param) {
  if (param === 'yeni') {
    const yeni = await api('/api/teklif', { govde: {} });
    return git('teklif-detay', String(yeni.teklif.id));
  }
  T = await api('/api/teklif/' + Number(param));
  kaydetGerekli = false;
  const sr = sirketBul(T.teklif.sirket_id);
  vurguAta(sr?.renk);
  ciz(kap);
}

const araci = () => T.teklif.katman === 'ARACI';
/** Kayıt iç pazara mı ait? Belge, KDV ve para birimi buna bağlı. */
const icTeklif = (t) => String((t && t.pazar) || '').toUpperCase() === 'IC';
// Borç yalnız siparişte doğar: tahsilat kartı teklif aşamasında bakiye göstermez
const SIPARIS_DURUMLARI_ISTEMCI = ['Onaylandı', 'Kısmi Sevk', 'Sevk Edildi', 'Tahsil Edildi', 'Kapandı'];
const salt  = () => durum.kullanici.rol === 'SIRKET' && araci();

/**
 * Ek adet onayı: müşterinin kabul ettiği fazla adet satır bazında. Sunucu
 * eski adeti kontrol eder; aynı onay iki kez gelirse adet bir kez artar.
 */
function ekAdetPenceresi(kap) {
  if (kaydetGerekli) { bildir('Önce bekleyen değişiklikleri kaydedin', 'hata'); return; }
  pencere({
    baslik: 'Ek adet onayı · ' + T.teklif.teklif_no,
    govde: `
      <div class="alan"><label>Kalem</label><select id="ea-satir">${T.satirlar.map((r) =>
        `<option value="${r.id}" data-adet="${r.adet}">${kacis(r.urun_adi)} · ${sayi(r.adet)} adet</option>`).join('')}</select></div>
      <div class="izgara iz-2" style="margin-top:10px">
        <div class="alan"><label>Kabul edilen ek adet</label><input id="ea-ek" inputmode="numeric"></div>
        <div class="alan"><label>Yeni adet</label><input id="ea-yeni" disabled></div>
      </div>
      <div class="alan" style="margin-top:10px"><label>Onay notu (kaynak, tarih)</label><input id="ea-not" placeholder="ör. müşteri e-postası 26.11"></div>
      <div class="yardim" style="margin-top:8px">Sipariş ve bağlı aracı kopyası birlikte güncellenir, revize proforma oluşur,
        önceki proforma Proforma geçmişinde kalır.</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Onayla', sinif: 'dg-ana', tik: async () => {
        const pen = document.querySelector('.pencere');
        const sec = pen.querySelector('#ea-satir').selectedOptions[0];
        const ek = Number(String(pen.querySelector('#ea-ek').value).replace(',', '.')) || 0;
        if (!(ek > 0)) { bildir('Ek adet girin', 'hata'); return false; }
        try {
          const r = await api(`/api/teklif/${T.teklif.id}/ek-adet`, { govde: {
            teklif_satiri_id: Number(sec.value), eski_adet: Number(sec.dataset.adet), ek_adet: ek,
            notlar: pen.querySelector('#ea-not').value } });
          T = await api('/api/teklif/' + T.teklif.id);
          kaydetGerekli = false;
          bildir(r.zaten_uygulandi ? 'Bu onay zaten işlenmişti; adet değişmedi'
            : `${r.onay.urun_adi}: ${sayi(r.onay.eski_adet)} → ${sayi(r.onay.yeni_adet)} · RVZ${r.onay.revizyon_no}`, 'basari');
          ciz(kap);
        } catch (e) { bildir(e.message, 'hata'); return false; }
      } },
    ],
    acilis: (pen) => {
      const yaz = () => {
        const sec = pen.querySelector('#ea-satir').selectedOptions[0];
        const ek = Number(String(pen.querySelector('#ea-ek').value).replace(',', '.')) || 0;
        pen.querySelector('#ea-yeni').value = sayi(Number(sec.dataset.adet) + ek);
      };
      pen.querySelector('#ea-satir').onchange = yaz; pen.querySelector('#ea-ek').oninput = yaz; yaz();
    },
  });
}

/** Revizyondan önceki proformalar (aynı şablonla yeniden basılır) ve ek adet onayları. */
async function proformaGecmisiPenceresi() {
  let g;
  try { g = await api(`/api/teklif/${T.teklif.id}/revizyonlar`); } catch (e) { bildir(e.message, 'hata'); return; }
  pencere({
    baslik: 'Proforma geçmişi · ' + T.teklif.teklif_no,
    genis: true,
    govde: `
      <table class="tablo"><thead><tr><th>Revizyon</th><th>Arşivlenme</th><th>Kaydeden</th><th class="sag">Toplam</th><th></th></tr></thead><tbody>
      ${g.revizyonlar.map((r, i) => `<tr><td>${r.revizyon_no ? 'RVZ' + r.revizyon_no : 'İlk proforma'}</td><td>${tarihSaat(r.tarih)}</td>
        <td>${kacis(r.kaydeden || '')}</td><td class="sag" data-top="${i}"></td>
        <td class="sag"><button class="dg dg-hayalet dg-k" data-pdf="${i}">PDF</button></td></tr>`).join('')
        || '<tr><td colspan="5">Henüz revizyon yok.</td></tr>'}
      <tr><td><b>RVZ${g.guncel_revizyon} (güncel)</b></td><td colspan="4">Ekrandaki PDF düğmesi</td></tr></tbody></table>
      ${g.adet_onaylari.length ? `<h4 style="margin:16px 0 6px">Ek adet onayları</h4>
      <table class="tablo"><thead><tr><th>Kalem</th><th class="sag">Eski</th><th class="sag">Yeni</th><th>Onaylayan</th><th>Tarih</th><th>Not</th></tr></thead><tbody>
      ${g.adet_onaylari.map((a) => `<tr><td>${kacis(a.urun_adi)}</td><td class="sag">${sayi(a.eski_adet)}</td><td class="sag">${sayi(a.yeni_adet)}</td>
        <td>${kacis(a.onaylayan || '')}</td><td>${tarihSaat(a.tarih)}</td><td>${kacis(a.notlar || '')}</td></tr>`).join('')}</tbody></table>` : ''}`,
    dugmeler: [{ ad: 'Kapat', sinif: 'dg-hayalet' }],
    acilis: (pen) => {
      // Eski proforma güncel ekranla aynı hesapla basılır; T geçici olarak arşivdeki hale alınır
      const arsivle = (veri, fn) => { const asil = T; T = veri; try { return fn(); } finally { T = asil; } };
      g.revizyonlar.forEach((r, i) => {
        const h = arsivle(r.veri, () => hesapCanli().hesap);
        pen.querySelector(`[data-top="${i}"]`).textContent = usd(h.toplam.genelToplamUSD);
        pen.querySelector(`[data-pdf="${i}"]`).onclick = () =>
          arsivle(r.veri, () => pdfUret(T, hesapCanli().hesap, sirketBul(T.teklif.sirket_id)));
      });
    },
  });
}

/** Tarayıcıdaki canlı hesap — sunucudakiyle aynı çekirdek. */
function hesapCanli() {
  const t = T.teklif;
  // Sunucuyla aynı eşleme: kuruş yuvarlama ve navlun kuralı dahil
  const p = teklifParametresiOku(t);
  const cevir = (r) => ({
    urun: { depocuFiyatiTL: r.depocu_fiyati_tl, indirimliDepocuFiyatiTL: r.indirimli_depocu_fiyati_tl },
    sabitCekirdekUSD: (r.elle_maliyet_usd !== null && r.elle_maliyet_usd !== undefined && r.elle_maliyet_usd !== '')
      ? Number(r.elle_maliyet_usd) : (r.sabit_cekirdek_usd ?? null),
    adet: Number(r.adet) || 0,
    birimDegiskenGiderUSD: Number(r.birim_degisken_gider_usd) || 0,
    marjYuzde: Number(r.marj_yuzde) || 0,
    elleFiyatUSD: r.elle_fiyat_usd === null || r.elle_fiyat_usd === '' ? null : Number(r.elle_fiyat_usd),
    kilitli: !!r.kilitli,
    mf: r.mf,
  });

  if (araci() && T.kaynak) {
    const kh = hesapla(T.kaynak.satirlar.map(cevir), teklifParametresiOku(T.kaynak.teklif));
    /* Aracı satırları bağlı şirket satırıyla eşleştirilir (sıraya güvenilmez):
       şirket hesabının satırları aracı satırlarının düzenine dizilir. */
    const kIndeks = new Map(T.kaynak.satirlar.map((s, i) => [s.id, i]));
    const hizali = T.satirlar.every((r) => kIndeks.has(r.kaynak_satir_id))
      ? { ...kh, satirlar: T.satirlar.map((r) => kh.satirlar[kIndeks.get(r.kaynak_satir_id)]) } : kh;
    const ah = hesaplaAraci(hizali, T.satirlar.map(cevir), { ...p, araciSevkiyatGideriUSD: t.sevkiyat_gideri_usd });
    return { hesap: ah, kaynakHesap: hizali, fark: karsilastir(hizali, ah) };
  }
  return { hesap: hesapla(T.satirlar.map(cevir), p), kaynakHesap: null, fark: null };
}

/* ── ANA ÇİZİM ───────────────────────────────────────────────────────── */
function ciz(kap) {
  const t = T.teklif;
  // usd() bu ekranda teklifin para birimini basar (EUR teklifte €)
  durum.paraBirimi = t.para_birimi || 'USD';
  const sr = sirketBul(t.sirket_id);
  const rol = durum.kullanici.rol;

  kap.innerHTML = `
  <div class="ust-bar">
    <div>
      <h1 style="display:flex;align-items:center;gap:10px">
        <span class="mono">${kacis(t.teklif_no)}</span>
        <span class="katman-rozet ${araci() ? 'araci' : 'sirket'}">${araci() ? 'Aracı kopyası' : 'Şirket'}</span>
      </h1>
      <div class="alt">${kacis(sr?.ticari_ad || '')} · ${kacis(t.musteri_unvan || 'müşteri seçilmedi')} · ${tarih(t.tarih)}</div>
    </div>
    <div class="sag">
      <button class="dg dg-hayalet" onclick="vxGit('teklif')">← Liste</button>
      ${t.id && rol !== 'TEDARIK' ? `<button class="dg dg-sade" id="dg-cogalt" title="Aynı müşteri, koşul ve fiyatlarla yeni teklif; tüm ürünler ya da seçilenler">Kopyala</button>` : ''}
      ${t.id && rol !== 'TEDARIK' ? `<button class="dg dg-hayalet" id="dg-sil" style="color:var(--kirmizi);${T.silme_engeli ? 'opacity:.45' : ''}"
        title="${kacis(T.silme_engeli || 'Teklifi sil (Silinenler listesinden geri alınabilir)')}">Sil</button>` : ''}
      ${rol === 'ARACI' && !araci() ? `<button class="dg dg-sade" id="dg-kopya" style="color:var(--amber);border-color:rgba(180,83,9,.3)">
        ${T.araci_kopya_id ? '◇ Aracı kopyasını aç' : '◇ Aracı kopyası oluştur'}</button>` : ''}
      ${araci() && T.kaynak ? `<button class="dg dg-sade" id="dg-kaynak">◈ Şirket teklifini aç</button>` : ''}
      ${araci() && T.sirket_karsiligi_yok ? `<button class="dg dg-sade" id="dg-sirkete" style="color:var(--mavi);border-color:rgba(31,107,176,.35)">◈ Şirkete kopyala</button>` : ''}
      <button class="dg dg-sade" id="dg-excel-m" title="Yalnız ürün, adet ve satış bedeli. Maliyet yok, müşteriye gönderilebilir.">Excel · müşteri</button>
      <button class="dg dg-sade" id="dg-excel">Excel · detaylı</button>
      ${rol === 'SIRKET' && !araci() && ['Onaylandı', 'Kısmi Sevk', 'Sevk Edildi'].includes(t.durum)
        ? '<button class="dg dg-sade" id="dg-ekadet" title="Müşterinin kabul ettiği fazla adedi satır bazında onaylar; aracı kopyası da güncellenir">Ek adet onayı</button>' : ''}
      ${rol === 'OFIS' && !araci() && ['Onaylandı', 'Kısmi Sevk', 'Sevk Edildi'].includes(t.durum)
        ? '<button class="dg dg-sade" id="dg-ektalep" title="Müşterinin kabul ettiği fazla adedi onaya gönderir">Ek adet talebi</button>' : ''}
      ${t.siparis_tarihi && (rol === 'SIRKET' ? !araci() : rol === 'ARACI' && araci())
        ? '<button class="dg dg-sade" id="dg-gecmis" title="Revizyondan önceki proformalar ve ek adet onayları">Proforma geçmişi</button>' : ''}
      <button class="dg dg-sade" id="dg-pdf">PDF</button>
      <button class="dg dg-ana" id="dg-kaydet">Kaydet</button>
    </div>
  </div>

  <div class="icerik">
    <div style="margin-bottom:16px" id="akis"></div>
    <div id="takip-kart"></div>
    ${salt() ? `<div class="uyari-serit tehlike" style="margin-bottom:14px"><span class="ikon">⚠</span>
      <div>Bu kayıt aracı katmanına aittir ve görüntülenemez.</div></div>` : ''}
    ${kontrolSeridi()}
    ${T.sirket_karsiligi_yok ? `<div class="uyari-serit dikkat" style="margin-bottom:14px"><span class="ikon">◇</span>
      <div>Bu kaydın şirket tarafında karşılığı yok. Maliyet tabanı şimdilik katalog fiyatıdır.
      <b>Şirkete kopyala</b> dediğinizde şirket proforması açılır ve taban şirketin satış fiyatı olur.</div></div>` : ''}

    <div class="duzenleyici">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        ${kartKimlik(sr)}
        ${kartMusteri()}
        ${kartKosul()}
        ${kartMaliyetCubugu()}
        ${kartSatirlar()}
        ${araci() ? '<div id="fark-kart"></div>' : ''}
        ${kartLanded()}
        ${kartTahsilat()}
        ${kartSevkiyat()}
      </div>
      <div class="ray" id="ray"></div>
    </div>
  </div>`;

  bagla(kap);
  yenile();
  if (T.teklif.id && !salt()) takipKartiCiz(document.getElementById('takip-kart'), T.teklif);
}

/* ── KARTLAR ─────────────────────────────────────────────────────────── */
function kartKimlik(sr) {
  const t = T.teklif;
  return `
  <div class="kart" ${bagliKopya() ? 'data-sirketten' : ''}>
    <div class="kart-bas"><h2>Proformayı kesen şirket</h2>
      <div class="sag">${araci() ? '<span class="etiket et-amber">şirket kaynak teklife bağlı</span>' : ''}
        <span class="etiket et-notr">${icTeklif(t)
          ? 'İç pazar · TL'
          : `Kur ${sayi(t.kur_snapshot, 2)} ₺/${sembol()} · damgalandı`}</span></div>
    </div>
    <div class="kart-govde">
      <div class="sirket-secici" id="sirket-secici">
        ${(araci() ? durum.sirketler.filter((s) => s.id === t.sirket_id) : durum.sirketler).map((s) => `
          <button class="sirket-dugme ${s.id === t.sirket_id ? 'secili' : ''}" ${araci() ? 'disabled style="cursor:default;opacity:.9;--sr:' + kacis(s.renk) + '"' : `data-sid="${s.id}" style="--sr:${kacis(s.renk)}"`}>
            ${s.logo_b64 ? `<img src="data:image/png;base64,${s.logo_b64}" alt="">`
              : `<span style="width:30px;height:30px;border-radius:6px;background:${kacis(s.renk)};color:#fff;display:grid;place-items:center;font-size:10px;font-weight:700">${kacis(s.kod)}</span>`}
            <span><span class="isim">${kacis(s.ticari_ad || s.unvan)}</span><br><span class="kod">${kacis(s.kod)}</span></span>
          </button>`).join('')}
      </div>
      <div class="izgara iz-4" style="margin-top:18px">
        <div class="alan"><label>Teklif No</label><input id="a-teklif_no" value="${kacis(t.teklif_no)}"></div>
        <div class="alan"><label>Tarih</label><input id="a-tarih" type="date" value="${kacis(t.tarih)}"></div>
        <div class="alan"><label>Geçerlilik</label><input id="a-gecerlilik" value="${kacis(t.gecerlilik || '')}"></div>
        <div class="alan"><label>Hazırlayan</label><input id="a-hazirlayan" value="${kacis(t.hazirlayan || '')}"></div>
      </div>
    </div>
  </div>`;
}

function kartMusteri() {
  const t = T.teklif;
  return `
  <div class="kart" ${bagliKopya() ? 'data-sirketten' : ''}>
    <div class="kart-bas"><h2>Müşteri</h2>
      <div class="sag">
        <button class="dg dg-sade dg-k" id="dg-musteri-sec">${t.musteri_id ? 'Değiştir' : 'Müşteri seç'}</button>
        <button class="dg dg-hayalet dg-k" id="dg-musteri-yeni">＋ Yeni</button>
      </div>
    </div>
    <div class="kart-govde">
      <div class="izgara iz-2">
        <div>
          <div style="font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px;margin-bottom:10px">Bill To</div>
          <div class="alan" style="margin-bottom:9px"><input id="a-bill_unvan" placeholder="Firma ünvanı (3 harf yazınca kayıtlı müşteriler çıkar)" value="${kacis(t.bill_unvan || '')}" autocomplete="off"><div id="ms-oneri"></div></div>
          <div class="alan" style="margin-bottom:9px"><textarea id="a-bill_adres" rows="2" placeholder="Adres">${kacis(t.bill_adres || '')}</textarea></div>
          <div class="alan-satir">
            <div class="alan" style="flex:1"><input id="a-bill_yetkili" placeholder="Yetkili" value="${kacis(t.bill_yetkili || '')}"></div>
            <div class="alan" style="flex:1"><input id="a-bill_vergi_no" placeholder="Vergi no" value="${kacis(t.bill_vergi_no || '')}"></div>
          </div>
        </div>
        <div>
          <div style="font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px;margin-bottom:10px;display:flex;justify-content:space-between">
            <span>Ship To</span>
            <button class="dg dg-hayalet dg-k" id="dg-kopyala-adres" style="padding:1px 8px;font-size:11px;text-transform:none;letter-spacing:0">Bill To'dan kopyala</button>
          </div>
          <div class="alan" style="margin-bottom:9px"><input id="a-ship_unvan" placeholder="Alıcı" value="${kacis(t.ship_unvan || '')}"></div>
          <div class="alan" style="margin-bottom:9px"><textarea id="a-ship_adres" rows="2" placeholder="Teslim adresi">${kacis(t.ship_adres || '')}</textarea></div>
          <div class="alan"><input id="a-ship_yetkili" placeholder="Attn" value="${kacis(t.ship_yetkili || '')}"></div>
        </div>
      </div>
    </div>
  </div>`;
}

function kartKosul() {
  const t = T.teklif;
  const teslimler = ['EXW', 'FOB', 'CIF', 'CFR', 'DAP', 'DDP', 'FCA'];
  const odemeler = ['100% TT In Advance', 'Cash Before Delivery', '30 Days After Shipment',
    '50% Advance, 50% Upon Shipment', 'L/C at Sight'];
  return `
  <div class="kart" ${bagliKopya() ? 'data-sirketten' : ''}>
    <div class="kart-bas"><h2>Ticari koşullar</h2></div>
    <div class="kart-govde">
      <div class="izgara iz-4">
        <div class="alan"><label>Teslim şekli</label>
          <select id="a-teslim_sekli">${teslimler.map((x) => `<option ${x === t.teslim_sekli ? 'selected' : ''}>${x}</option>`).join('')}</select>
        </div>
        <div class="alan"><label>Teslim yeri / süre</label><input id="a-teslim_yeri" value="${kacis(t.teslim_yeri || '')}" placeholder="Istanbul, 3 days"></div>
        <div class="alan"><label>Ödeme koşulu</label>
          <select id="a-odeme_kosulu">${odemeler.map((x) => `<option ${x === t.odeme_kosulu ? 'selected' : ''}>${kacis(x)}</option>`).join('')}</select>
        </div>
        <div class="alan"><label>Onaylayan</label><input id="a-onaylayan" value="${kacis(t.onaylayan || '')}"></div>
      </div>
      ${eskiNotKutusu(t)}
      <div class="izgara iz-2" style="margin-top:14px">
        <div class="alan"><label>Müşteriye görünen notlar <span class="yardim">(teklif ve proforma PDF'ine basılır${bagliKopya()
          ? ' · şirket teklifiyle ortak: burada değiştirirseniz şirket teklifinde ve PDF\'inde de değişir; aracı fiyatı yazmayın'
          : durum.kullanici.rol === 'ARACI' && t.katman === 'SIRKET' ? ' · aracı kopyasıyla ortak' : ''})</span></label>
          <textarea id="a-musteri_notlari" rows="3">${kacis(t.musteri_notlari || '')}</textarea>
        </div>
        <div class="alan"><label>Dahili notlar <span class="yardim">(yalnız CRM içinde; PDF'e, müşteriye giden hiçbir çıktıya girmez${bagliKopya()
          ? ' · yalnız bu aracı teklifine ait, şirket teklifinin dahili notundan bağımsız'
          : durum.kullanici.rol === 'ARACI' && t.katman === 'SIRKET' ? ' · aracı kopyasının dahili notundan bağımsız' : ''})</span></label>
          <textarea id="a-dahili_notlar" rows="3" style="background:var(--yuzey-2)">${kacis(t.dahili_notlar || '')}</textarea>
        </div>
      </div>
      <label style="display:flex;align-items:center;gap:8px;margin-top:14px;font-size:13px;cursor:pointer">
        <input type="checkbox" id="a-banka_goster" ${t.banka_goster ? 'checked' : ''} style="width:15px;height:15px;accent-color:var(--vurgu)">
        Banka bilgilerini PDF ve Excel çıktısında göster
      </label>
    </div>
  </div>`;
}

/* Not ayrımından (12.12.2026) önce yazılmış tek "notlar" alanı otomatik
   müşteri notu sayılmaz ve PDF'e basılmaz. Kullanıcı okuyup hangi alana
   taşıyacağını seçer; eski metin veritabanında silinmeden kalır. */
const eskiNotBekliyor = (t) => !!String(t.notlar || '').trim() && !t.eski_not_inceleme && !t._eski_not_incelendi;

function eskiNotKutusu(t) {
  if (!String(t.notlar || '').trim()) return '';
  if (!eskiNotBekliyor(t)) {
    return `<details style="margin-top:14px;font-size:12.5px;color:var(--metin-2)">
      <summary>Eski not (ayrımdan önce yazılmış, gözden geçirildi${t.eski_not_inceleme ? ' · ' + kacis(t.eski_not_inceleme) : ''})</summary>
      <div style="white-space:pre-wrap;margin-top:6px;padding:9px;background:var(--yuzey-2);border-radius:8px">${kacis(t.notlar)}</div>
    </details>`;
  }
  return `<div id="eski-not" style="margin-top:14px;padding:12px;border:1px solid var(--uyari, #d4a017);border-radius:9px;background:var(--yuzey-2)">
    <div style="font-weight:600;margin-bottom:4px">Gözden geçirilmemiş eski not</div>
    <div class="yardim" style="margin-bottom:8px">Bu not, alanlar ikiye ayrılmadan önce yazıldı. Müşteriye gitmemesi gereken bilgi içerebileceği için
      PDF'e basılmıyor. Okuyup hangi alana taşınacağını seçin; seçim Kaydet ile kalıcı olur, eski metin silinmez.</div>
    <div style="white-space:pre-wrap;font-size:12.5px;padding:9px;background:var(--yuzey-1, #fff);border-radius:8px;max-height:220px;overflow:auto">${kacis(t.notlar)}</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
      <button class="dg dg-hayalet dg-k" data-eski-not="dahili">Dahili nota taşı</button>
      <button class="dg dg-hayalet dg-k" data-eski-not="musteri">Müşteri notuna taşı</button>
      <button class="dg dg-hayalet dg-k" data-eski-not="tasima">Taşımadan kapat</button>
    </div>
    <div class="yardim" style="margin-top:6px">İki alana bölmek için önce "Dahili nota taşı" deyin, müşteriye gidecek kısmı oradan kesip müşteri notuna yapıştırın.</div>
  </div>`;
}

function kartMaliyetCubugu() {
  const t = T.teklif;
  const markup = marjdanMarkup(t.global_marj_yuzde);
  return `
  <div class="kart">
    <div class="kart-bas"><h2>${araci() ? 'Aracı kâr ayarı' : 'Fiyatlandırma'}</h2>
      <div class="sag"><span class="etiket ${araci() ? 'et-amber' : 'et-mor'}">
        ${araci() ? 'maliyet tabanı = şirket satış fiyatı'
          : `çarpan ${sayi(maliyetCarpani(), 4)} (${icTeklif(t)
            ? `ek maliyet ${yuzde(t.araci_orani_snapshot * 100, 0)}, alış KDV'si indirilir`
            : `KDV ${yuzde(t.kdv_orani_snapshot * 100, 0)} × ek maliyet ${yuzde(t.araci_orani_snapshot * 100, 0)}`})`}
      </span></div>
    </div>
    <div class="kart-govde">
      <div class="alan-satir">
        ${!araci() && !icTeklif(t) ? `
        <div class="alan" style="width:170px">
          <label>Kur (TL/${kacis(t.para_birimi || 'USD')})</label>
          <div style="display:flex;gap:6px">
            <input id="a-kur_snapshot" type="number" step="0.01" value="${t.kur_snapshot}">
            <button class="dg dg-sade dg-k" id="dg-tcmb" title="TCMB satış kurunun 0,20 TL altını çek">TCMB</button>
          </div>
        </div>` : ''}
        ${icTeklif(t) ? `
        <div class="alan" style="width:150px"><label>Pazar</label>
          <span class="etiket et-mavi" style="font-size:12.5px">İç pazar · TL</span></div>`
        : t.id && !bagliKopya() ? `
        <div class="alan" style="width:170px">
          <label>Para birimi</label>
          <div style="display:flex;gap:6px;align-items:center">
            <span class="etiket ${(t.para_birimi || 'USD') === 'EUR' ? 'et-mavi' : 'et-notr'}" style="font-size:12.5px">${kacis(t.para_birimi || 'USD')}</span>
            <button class="dg dg-sade dg-k" id="dg-pb" title="Fiyatlar TL maliyetten yeni kurla yeniden hesaplanır">
              ${(t.para_birimi || 'USD') === 'EUR' ? "USD'ye çevir" : "EUR'ya çevir"}</button>
          </div>
        </div>` : t.id ? `
        <div class="alan" style="width:120px"><label>Para birimi</label>
          <span class="etiket et-notr" style="font-size:12.5px" title="Şirket teklifinden gelir">${kacis(t.para_birimi || 'USD')}</span></div>` : ''}
        <div class="alan" style="width:150px">
          <label>${araci() ? 'Aracı markup' : 'Genel markup'} (%)</label>
          <input id="g-markup" type="number" step="0.5" value="${markup.toFixed(1)}">
          <span class="yardim">fiyat = maliyet × (1 + markup)</span>
        </div>
        <div class="alan sut-marj" style="width:150px">
          <label>Marj karşılığı (%)</label>
          <input id="a-global_marj" type="number" step="0.5" value="${t.global_marj_yuzde}">
        </div>
        <button class="dg dg-ana" id="dg-marj-uygula" style="height:36px">Tüm satırlara uygula</button>
        <div style="flex:1"></div>
        <div class="alan sut-marj" style="width:130px">
          <label>Marj uyarı eşiği</label>
          <input id="a-marj_esigi" type="number" step="0.5" value="${t.marj_esigi_uyari}">
        </div>
      </div>
      <div class="uyari-serit bilgi" style="margin-top:14px;font-size:12.5px">
        <span class="ikon">ⓘ</span>
        <div>
          <div id="marj-ornek" style="font-weight:560"></div>
          <div style="margin-top:3px">Marj = kâr ÷ satış. Markup = kâr ÷ maliyet.
          Bir satırın markupını elle değiştirdiğinizde o satır işaretlenir ve toplu uygulamada
          korunur; kilitli satırlara da dokunulmaz.</div>
        </div>
      </div>
    </div>
  </div>`;
}

function kartSatirlar() {
  return `
  <div class="kart">
    <div class="kart-bas">
      <h2>Kalemler</h2>
      <div class="sag">
        <span id="kilit-toplu" style="display:inline-flex;gap:6px"></span>
        <span class="etiket et-notr" id="satir-sayaci">0 satır</span>
        ${bagliKopya() ? `<span class="etiket et-amber" title="Kalem, ürün ve adet şirket teklifinden gelir; değişiklikleri kendiliğinden yansır">kalemler şirket teklifinden gelir</span>` : `
        <button class="dg dg-sade dg-k" id="dg-toplu">⇊ Toplu ekle</button>
        <button class="dg dg-sade dg-k" id="dg-bos-satir">＋ Boş satır</button>`}
      </div>
    </div>
    <div class="kart-govde" style="padding-bottom:8px">
      ${bagliKopya() ? '' : `<div class="arama-sar"><input id="urun-ara" placeholder="Ürün adı, marka, etken madde veya barkod ile ara… (en az 2 harf)"></div>`}
      <div id="urun-sonuc"></div>
    </div>
    <div class="kart-govde sıkı"><div class="tablo-sar" id="satir-tablo"></div></div>
  </div>`;
}

function kartLanded() {
  const t = T.teklif;
  return `
  <details class="kart" ${(t.sevkiyat_gideri_usd || t.navlun_yansitilan || t.data_logger_yansitilan || t.soguk_kutu_yansitilan || t.banka_orani || t.vade_gun) ? 'open' : ''}>
    <summary class="kart-bas" style="cursor:pointer;list-style:none">
      <h2>Landed cost ve finansal giderler</h2>
      <div class="sag"><span class="etiket et-notr" id="landed-ozet">—</span></div>
    </summary>
    <div class="kart-govde">
      <div class="izgara iz-4">
        <div class="alan"><label>Navlun — müşteriye yansıtılan ($)</label>
          <input id="a-navlun_yansitilan" type="number" step="0.01" value="${t.navlun_yansitilan}">
          <span class="yardim">genel toplama eklenir</span></div>
        <div class="alan"><label>Navlun — gerçek gider ($)</label>
          <input id="a-navlun_gercek" type="number" step="0.01" value="${t.navlun_gercek}">
          <span class="yardim">kârdan düşülür</span></div>
        <div class="alan"><label>Sevkiyat gideri ($)</label>
          <input id="a-sevkiyat_gideri" type="number" step="0.01" value="${t.sevkiyat_gideri_usd}">
          <span class="yardim">gümrük, sertifika, sigorta</span></div>
        <div class="alan"><label>Dağıtım anahtarı</label>
          <select id="a-dagitim">
            <option value="deger" ${t.dagitim_anahtari === 'deger' ? 'selected' : ''}>Değer bazlı</option>
            <option value="adet" ${t.dagitim_anahtari === 'adet' ? 'selected' : ''}>Adet bazlı</option>
          </select></div>
      </div>
      <div class="izgara iz-4" style="margin-top:14px">
        <div class="alan"><label>Data logger — müşteriye yansıtılan ($)</label>
          <input id="a-data_logger_yansitilan" type="number" step="0.01" value="${t.data_logger_yansitilan || 0}">
          <span class="yardim">proformada ayrı satır, genel toplama eklenir</span></div>
        <div class="alan"><label>Data logger — gerçek gider ($)</label>
          <input id="a-data_logger_gercek" type="number" step="0.01" value="${t.data_logger_gercek || 0}">
          <span class="yardim">kârdan düşülür</span></div>
        <div class="alan"><label>Cold chain box — müşteriye yansıtılan ($)</label>
          <input id="a-soguk_kutu_yansitilan" type="number" step="0.01" value="${t.soguk_kutu_yansitilan || 0}">
          <span class="yardim">proformada ayrı satır, genel toplama eklenir</span></div>
        <div class="alan"><label>Cold chain box — gerçek gider ($)</label>
          <input id="a-soguk_kutu_gercek" type="number" step="0.01" value="${t.soguk_kutu_gercek || 0}">
          <span class="yardim">kârdan düşülür</span></div>
      </div>
      <div class="izgara iz-4" style="margin-top:14px">
        <div class="alan"><label>Banka masrafı (%)</label><input id="a-banka_orani" type="number" step="0.1" value="${t.banka_orani}"></div>
        <div class="alan"><label>Komisyon / acente (%)</label><input id="a-komisyon_orani" type="number" step="0.1" value="${t.komisyon_orani}"></div>
        <div class="alan"><label>Vade (gün)</label><input id="a-vade_gun" type="number" step="1" value="${t.vade_gun}"></div>
        <div class="alan"><label>Yıllık faiz (%)</label><input id="a-yillik_faiz" type="number" step="0.1" value="${t.yillik_faiz}"></div>
      </div>
    </div>
  </details>`;
}

function kartTahsilat() {
  return `
  <div class="kart">
    <div class="kart-bas">
      <h2>Tahsilat</h2>
      <span class="katman-rozet ${araci() ? 'araci' : 'sirket'}" style="font-size:10px">${araci() ? 'aracı hesabı' : 'şirket hesabı'}</span>
      <div class="sag">
        <span class="etiket et-mavi gizli" id="cari-rozet"></span>
        <button class="dg dg-sade dg-k gizli" id="dg-cariden" style="color:var(--mavi);border-color:rgba(31,107,176,.35)">
          ⇄ Cariden kapat</button>
        <button class="dg dg-hayalet dg-k" id="dg-tahsilat-panel">Tahsilat paneli →</button>
        <button class="dg dg-sade dg-k" id="dg-tahsilat-ekle">＋ Tahsilat gir</button>
      </div>
    </div>
    <div class="kart-govde sıkı" id="tahsilat-liste"></div>
  </div>`;
}

function kartSevkiyat() {
  return `
  <div class="kart">
    <div class="kart-bas">
      <h2>Sevkiyat</h2>
      <div class="sag">
        <span class="etiket et-notr" id="sevk-ozet">—</span>
        ${bagliKopya()
          ? '<span class="etiket et-amber" title="Gönderiler şirket tarafında açılır; belgelerinizi gönderiyi açıp Şirketten çek ile üretirsiniz">şirket gönderileri</span>'
          : '<button class="dg dg-sade dg-k" id="dg-sevkiyat-ekle">＋ Sevkiyat oluştur</button>'}
      </div>
    </div>
    <div class="kart-govde sıkı" id="sevkiyat-liste"></div>
  </div>`;
}

/* ── SAĞ RAY ─────────────────────────────────────────────────────────── */
function rayCiz(h, fark) {
  const t = T.teklif;
  const tp = h.toplam;
  const tahsil = T.tahsilatlar.reduce((a, x) => a + Number(x.tutar), 0);
  /* Sevkiyatla kapanan eksik ya da fazla gönderim varsa bakiye faturalanacak
     tutardan hesaplanır; sipariş belgesinin toplamı değişmez. */
  const fat = T.faturalama && Math.abs(T.faturalama.fark) > 0.005 ? T.faturalama : null;
  const faturaTutari = tp.genelToplamUSD + (fat ? fat.fark : 0);
  const bakiye = faturaTutari - tahsil;
  const oran = faturaTutari > 0 ? (tahsil / faturaTutari) * 100 : 0;

  document.getElementById('ray').innerHTML = `
  <div class="kart">
    <div class="kart-bas"><h2>${araci() ? 'Aracı özeti' : 'Teklif özeti'}</h2></div>
    <div class="kart-govde" style="padding:16px 18px">
      <div class="ozet-satir"><span class="e">Ara toplam</span><span class="d">${usd(tp.araToplamUSD)}</span></div>
      ${tp.navlunYansitilanUSD ? `<div class="ozet-satir"><span class="e">Navlun (yansıtılan)</span><span class="d">${usd(tp.navlunYansitilanUSD)}</span></div>` : ''}
      ${tp.dataLoggerYansitilanUSD ? `<div class="ozet-satir"><span class="e">Data logger</span><span class="d">${usd(tp.dataLoggerYansitilanUSD)}</span></div>` : ''}
      ${tp.sogukKutuYansitilanUSD ? `<div class="ozet-satir"><span class="e">Cold chain box</span><span class="d">${usd(tp.sogukKutuYansitilanUSD)}</span></div>` : ''}
      ${!tp.icPazar || tp.navlunYansitilanUSD ? `
      <div class="ozet-satir${tp.icPazar ? '' : ' vurgulu'}"><span class="e">${
        tp.icPazar ? 'Toplam (KDV hariç)' : 'GENEL TOPLAM'}</span><span class="d">${usd(tp.genelToplamUSD)}</span></div>` : ''}
      ${tp.icPazar ? `
      <div class="ozet-satir"><span class="e">KDV (%${(tp.satisKdvOrani * 100).toFixed(0)})</span><span class="d">${usd(tp.satisKdvUSD)}</span></div>
      <div class="ozet-satir vurgulu"><span class="e">GENEL TOPLAM</span><span class="d">${usd(tp.odenecekUSD)}</span></div>` : ''}

      <div style="height:14px"></div>
      <div class="ozet-satir"><span class="e">${araci() ? 'Şirkete ödenecek' : 'Toplam maliyet'}</span><span class="d">${usd(tp.toplamMaliyetUSD)}</span></div>
      ${tp.toplamKesintiUSD ? `<div class="ozet-satir"><span class="e">Banka + komisyon</span><span class="d" style="color:var(--kirmizi)">−${usd(tp.toplamKesintiUSD)}</span></div>` : ''}
      ${tp.navlunFarkiUSD ? `<div class="ozet-satir"><span class="e">Navlun farkı</span>
        <span class="d" style="color:${tp.navlunFarkiUSD < 0 ? 'var(--kirmizi)' : 'var(--yesil)'}">${usd(tp.navlunFarkiUSD)}</span></div>` : ''}
      ${tp.ekKalemFarkiUSD ? `<div class="ozet-satir"><span class="e">Data logger + cold chain box farkı</span>
        <span class="d" style="color:${tp.ekKalemFarkiUSD < 0 ? 'var(--kirmizi)' : 'var(--yesil)'}">${usd(tp.ekKalemFarkiUSD)}</span></div>` : ''}
      <div class="ozet-satir"><span class="e">Ürün kârı</span><span class="d">${usd(tp.brutKarUSD)}</span></div>
      <div class="ozet-satir"><span class="e">Ürün markup<span class="sut-marj"> / marj</span></span>
        <span class="d ${marjSinifi(tp.ortalamaMarjYuzde)}" title="İkisi de yalnız ürün satışı ve ürün maliyetinden: markup = kâr / maliyet, marj = kâr / satış">${yuzde(tp.ortalamaMarkupYuzde)} <span class="sut-marj" style="color:var(--metin-3);font-weight:500">/ ${yuzde(tp.ortalamaMarjYuzde)}</span></span></div>
      <div class="ozet-satir"><span class="e">Net kâr${tp.navlunGideriEksik ? ' (tahmini)' : ''}</span>
        <span class="d" style="color:${tp.netKarUSD >= 0 ? 'var(--yesil)' : 'var(--kirmizi)'};font-size:15px">${usd(tp.netKarUSD)}</span></div>
      ${tp.navlunGideriEksik ? `<div class="uyari-serit dikkat" style="margin-top:10px;font-size:12px;padding:9px 12px">
        <span class="ikon">⚠</span><div>Müşteriden ${usd(tp.navlunYansitilanUSD)} navlun alınıyor ama gerçek navlun gideri girilmedi.
        Navlun kâra eklenmedi; gerçek gideri girince net kâr kesinleşir.</div></div>` : ''}
      ${tp.esikAltiSatir ? `<div class="uyari-serit dikkat" style="margin-top:12px;font-size:12px;padding:9px 12px">
        <span class="ikon">⚠</span><div>${tp.esikAltiSatir} satır ${yuzde(t.marj_esigi_uyari, 0)} eşiğinin altında</div></div>` : ''}
    </div>
  </div>

  <div class="kart">
    <div class="kart-bas"><h2>Tahsilat durumu</h2></div>
    <div class="kart-govde" style="padding:16px 18px">
      ${fat ? `
      <div class="ozet-satir"><span class="e">Sipariş tutarı</span><span class="d">${usd(tp.genelToplamUSD)}</span></div>
      <div class="ozet-satir"><span class="e" title="Sevkiyatla kapanan eksik adetler ve fazla gönderilen adetlerin net etkisi">Sevkiyat düzeltmesi</span>
        <span class="d" style="color:${fat.fark < 0 ? 'var(--amber)' : 'var(--mor)'}">${fat.fark < 0 ? '−' : '+'}${usd(Math.abs(fat.fark))}</span></div>
      <div class="ozet-satir"><span class="e">Faturalanacak</span><span class="d kalin">${usd(faturaTutari)}</span></div>` : ''}
      ${SIPARIS_DURUMLARI_ISTEMCI.includes(t.durum) ? `
      <div class="ozet-satir"><span class="e">Tahsil edilen</span><span class="d" style="color:var(--yesil)">${usd(tahsil)}</span></div>
      <div class="ozet-satir"><span class="e">Bakiye</span><span class="d" style="color:${bakiye > 0.01 ? 'var(--amber)' : 'var(--yesil)'}">${usd(bakiye)}</span></div>
      <div class="ince-ilerleme"><span style="width:${Math.min(oran, 100)}%"></span></div>
      <div style="font-size:11.5px;color:var(--metin-3);margin-top:6px">${yuzde(oran, 0)} tahsil edildi</div>` : `
      <div style="font-size:12.5px;color:var(--metin-2)">Teklif onaylanınca borç oluşur; şu an müşterinin borcuna yazılmaz.</div>
      ${tahsil > 0.005 ? `<div class="ozet-satir" style="margin-top:8px"><span class="e" title="Onaylanmadan önce bu teklife ayrılmış ödeme; avans sayılır, onaylanınca bu siparişe geçer">Ön ödeme (avans)</span>
        <span class="d" style="color:var(--mavi)">${usd(tahsil)}</span></div>` : ''}`}
    </div>
  </div>

  ${SIPARIS_DURUMLARI_ISTEMCI.includes(t.durum) ? kartToplama(T.toplama) : ''}

  ${fark ? `
  <div class="kart" style="border-color:rgba(180,83,9,.3)">
    <div class="kart-bas" style="background:linear-gradient(90deg,#FFFBF5,#fff)">
      <h2 style="color:var(--amber)">Şirket ↔ Aracı</h2>
    </div>
    <div class="kart-govde" style="padding:16px 18px">
      <div class="ozet-satir"><span class="e">Şirket tahsilatı</span><span class="d">${usd(fark.toplam.sirketTahsilatUSD)}</span></div>
      <div class="ozet-satir"><span class="e">Müşteri ödeyecek</span><span class="d">${usd(fark.toplam.araciTahsilatUSD)}</span></div>
      <div class="ozet-satir vurgulu" style="background:var(--katman-araci-zemin)">
        <span class="e" style="color:var(--amber)">ARACI PAYI</span>
        <span class="d" style="color:var(--amber)">${usd(fark.toplam.farkUSD)}</span></div>
      <div style="height:10px"></div>
      <div class="ozet-satir"><span class="e">Şirket net kârı</span><span class="d">${usd(fark.toplam.sirketNetKarUSD)}</span></div>
      <div class="ozet-satir"><span class="e">Aracı net kârı</span><span class="d" style="color:var(--amber)">${usd(fark.toplam.araciNetKarUSD)}</span></div>
      <div class="ozet-satir"><span class="e">Birleşik kâr</span><span class="d">${usd(fark.toplam.birlesikKarUSD)}</span></div>
    </div>
  </div>` : ''}

  ${!araci() && durum.kullanici.rol === 'ARACI' ? `
  <div class="uyari-serit bilgi" style="font-size:12.5px">
    <span class="ikon">◇</span>
    <div>${T.araci_kopya_id ? 'Bu teklifin aracı kopyası mevcut. Üstteki “Aracı kopyasını aç” ile açabilirsiniz.'
      : 'Bu teklifin aracı kopyası yok; şirkete özel bir işse böyle kalabilir. Aracı üzerinden çalışılacaksa üstteki “Aracı kopyası oluştur” düğmesini kullanın.'}</div>
  </div>` : ''}`;
}

/* Toplanan ürün: tedarikte gelen adet ve bu sayfanın fiyatıyla değeri.
   Sipariş adedini aşan toplama değere katılmaz, ayrı gösterilir. */
function kartToplama(k) {
  const oranAdet = k && k.siparis_adet > 0 ? Math.min((k.toplanan_adet - k.fazla_adet) / k.siparis_adet * 100, 100) : 0;
  return `
  <div class="kart">
    <div class="kart-bas"><h2>Toplanan ürün</h2></div>
    <div class="kart-govde" style="padding:16px 18px">
      ${!k ? `<div style="font-size:12.5px;color:var(--metin-2)">Sipariş henüz tedarike aktarılmadı; toplama başlamadı.</div>` : `
      <div class="ozet-satir"><span class="e">Sipariş mal değeri</span><span class="d">${usd(k.siparis_mal)}</span></div>
      <div class="ozet-satir"><span class="e">Toplanan değer</span><span class="d" style="color:var(--yesil)">${usd(k.toplanan_deger)}</span></div>
      <div class="ozet-satir"><span class="e">Toplanmayan</span><span class="d" style="color:${k.toplanmayan_deger > 0.01 ? 'var(--amber)' : 'var(--yesil)'}">${usd(k.toplanmayan_deger)}</span></div>
      <div class="ince-ilerleme"><span style="width:${k.toplama_orani}%"></span></div>
      <div style="font-size:11.5px;color:var(--metin-3);margin-top:6px">${yuzde(k.toplama_orani, 0)} toplandı (değer)</div>
      <div style="height:10px"></div>
      <div class="ozet-satir"><span class="e">Adet</span><span class="d">${sayi(k.toplanan_adet - k.fazla_adet)} / ${sayi(k.siparis_adet)}</span></div>
      <div class="ozet-satir"><span class="e">Adet oranı</span><span class="d">${yuzde(oranAdet, 0)}</span></div>
      ${k.fazla_adet > 0 ? `<div class="ozet-satir"><span class="e" title="Sipariş adedini aşan toplama değere katılmadı">Fazla toplanan</span><span class="d" style="color:var(--mor)">+${sayi(k.fazla_adet)}</span></div>` : ''}
      ${k.fiyatsiz_kalem ? `<div class="uyari-serit dikkat" style="margin-top:10px;font-size:12px;padding:9px 12px">
        <span class="ikon">⚠</span><div>${k.fiyatsiz_kalem} kalemin fiyatı yok; değere katılmadı.</div></div>` : ''}`}
    </div>
  </div>`;
}

/* Sıralama göstergesi: hangi sütuna göre, hangi yönde */
function sirtOk(alan) {
  if (siralama.alan !== alan) return '<span class="sirt-ok">⇅</span>';
  return `<span class="sirt-ok aktif">${siralama.artan ? '↓' : '↑'}</span>`;
}

/** Kalemleri seçilen sütuna göre alfabetik sıralar. Boş değerler sona gider. */
function satirlariSirala(alan) {
  // Bağlı aracı kopyasında satır sırası şirket teklifinden gelir; aracı
  // hesabı satırları sırayla eşlediği için burada sıralama yapılmaz
  if (bagliKopya()) {
    bildir('Aracı kopyasında kalem sırası şirket teklifinden gelir. Sıralamayı şirket teklifinde yapın.', 'hata');
    return;
  }
  siralama = { alan, artan: siralama.alan === alan ? !siralama.artan : true };
  const yon = siralama.artan ? 1 : -1;
  T.satirlar.sort((a, b) => {
    const x = String(a[alan] ?? '').trim();
    const y = String(b[alan] ?? '').trim();
    if (!x && !y) return 0;
    if (!x) return 1;                       // boş her zaman sonda
    if (!y) return -1;
    const k = x.localeCompare(y, 'tr', { sensitivity: 'base', numeric: true });
    if (k !== 0) return yon * k;
    // Aynı değerde ikincil sıra ürün adı
    return String(a.urun_adi ?? '').localeCompare(String(b.urun_adi ?? ''), 'tr', { sensitivity: 'base' });
  });
  kaydetGerekli = true;
  yenile();
}

/* ── SATIR TABLOSU ───────────────────────────────────────────────────── */
/** Virgül ve nokta ondalık ayracını birlikte kabul eder. */
function sayiOku(v) {
  const t = String(v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function satirTablosu(h) {
  const rows = T.satirlar;
  const tablo = document.getElementById('satir-tablo');
  document.getElementById('satir-sayaci').textContent = `${rows.length} satır`;
  kilitDugmeleri(h);

  if (!rows.length) {
    tablo.innerHTML = `<div class="bos"><div class="ikon">◌</div>
      <div class="baslik">Kalem yok</div>
      <div class="aciklama">Ürün arayıp ekleyin, listeyi toplu yapıştırın veya boş satır açıp
      maliyeti elle girin.</div></div>`;
    return;
  }

  const tlBaslik = araci() ? 'Şirket fiyatı $' : 'Maliyet ₺';
  tablo.innerHTML = `<table class="t">
    <thead><tr>
      <th style="width:26px" class="orta">#</th>
      <th style="min-width:220px" class="sirala" data-sirala="urun_adi">Ürün ${sirtOk('urun_adi')}</th>
      <th style="width:104px" class="sirala" data-sirala="firma">Marka ${sirtOk('firma')}</th>
      <th style="width:84px" class="sirala" data-sirala="mensei">Menşe ${sirtOk('mensei')}</th>
      <th class="sag" style="width:70px">Adet</th>
      ${araci() ? '' : `<th class="sag maliyet sut-ciplak" style="width:100px" title="Çıplak maliyet: KDV ve masraf hariç birim TL. Değiştirip kaydederseniz ürünün yeni kalıcı maliyeti olur.">Çıplak ₺</th>`}
      <th class="sag maliyet sut-maltl" style="width:96px" title="${araci() ? 'Şirketin bu satırdaki satış fiyatı'
        : `${icTeklif(T.teklif) ? 'Ek maliyet dahil' : 'KDV ve ek maliyet dahil'} birim maliyet (çarpan ${sayi(maliyetCarpani(), 4)})`}">${tlBaslik}</th>
      <th class="sag maliyet sut-malusd" style="width:104px" title="Doğrudan yazabilirsiniz; yazarsanız katalog hesabı atlanır">Maliyet ${sembol()}</th>
      <th class="sag maliyet" style="width:78px" title="Markup = kâr ÷ maliyet. Fiyat = maliyet × (1 + markup)">Markup %</th>
      <th class="sag maliyet sut-marj" style="width:66px" title="Marj = kâr ÷ satış">Marj %</th>
      <th class="orta maliyet" style="width:36px">Kilit</th>
      <th class="sag" style="width:96px">Fiyat ${sembol()}</th>
      <th class="sag" style="width:100px">Tutar ${sembol()}</th>
      <th style="width:32px"></th>
    </tr></thead>
    <tbody>${rows.map((r, i) => satirCiz(r, i, h.satirlar[i] || {})).join('')}</tbody>
    <tfoot><tr style="background:var(--yuzey-2);font-weight:620">
      <td colspan="4" style="padding:11px 12px">Toplam</td>
      <td class="sag sayi" data-t="adet"></td>
      ${araci() ? '' : '<td class="maliyet sut-ciplak"></td>'}
      <td class="maliyet sut-maltl"></td>
      <td class="sag sayi maliyet sut-malusd" data-t="maliyet"></td>
      <td class="sag maliyet" data-t="markup"></td>
      <td class="sag maliyet sut-marj" data-t="marj"></td>
      <td></td><td></td>
      <td class="sag sayi" data-t="tutar" style="font-size:14px"></td>
    </tr></tfoot>
  </table>`;

  satirOlaylariBagla(tablo);
  hesaplariTazele(h);
}

/* Maliyet çarpanı hesap çekirdeğinden gelir: ihracatta (1+KDV)×(1+ek maliyet),
   iç pazarda alış KDV'si indirildiği için yalnız (1+ek maliyet). Teklife
   mühürlenmiş oranlardan hesaplanır, bugünün ayarından değil; eski teklif
   oynamasın. İkinci bir formül tutulmaz. */
const maliyetCarpani = () => cekirdekCarpani(teklifParametresiOku(T.teklif || {}));

/* Satırın katalogdan gelen çıplak TL fiyatı: indirimli varsa o esastır. */
const tabanTL = (r) => Number(r.indirimli_depocu_fiyati_tl ?? r.depocu_fiyati_tl ?? 0) || 0;

/* Ekranda gösterilen TL maliyet: çarpan uygulanmış hali. Kullanıcı da bu
   birimden yazar; girilen değer bölünüp çıplak fiyat olarak saklanır. */
const tlYaz = (v) => {
  const n = Number(v) || 0;
  if (!n) return '';
  return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
};

const elleMaliyetVar = (r) =>
  r.elle_maliyet_usd !== null && r.elle_maliyet_usd !== undefined && r.elle_maliyet_usd !== '';

/* Birim maliyet gösterimi. 1,01 USD gibi küçük maliyetlerde iki hane
   yuvarlayıp göstermek bilgiyi öldürür; küçük değerde dört hane yazılır. */
const maliyetYaz = (v) => {
  const n = Number(v) || 0;
  if (!n) return '';
  return n.toLocaleString('tr-TR', {
    minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 });
};

/* ── TEKLİF KOPYALAMA ────────────────────────────────────────────────── */
/* Karma siparişte gönderi yolları ayrılır: aynı şartlarla ikinci teklif.
   Kopya Taslak açılır; tahsilat, sevkiyat ve tedarik kayıtları taşınmaz. */
async function teklifKopyalaPenceresi() {
  if (kaydetGerekli) {
    await kaydet({ sessiz: true });
    if (kaydetGerekli) { bildir('Önce değişiklikleri kaydedin', 'hata'); return; }
  }
  const sat = T.satirlar;
  // Menşei satırda İngilizce ya da Türkçe yazılmış olabilir
  const trMi = (r) => ['TURKEY', 'TURKIYE', 'TR'].includes(latin(String(r.mensei || '')).toUpperCase().trim());
  const trSayi = sat.filter(trMi).length;
  pencere({
    baslik: `${T.teklif.teklif_no} · kopyala`,
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:12px"><span class="ikon">ⓘ</span>
        <div>Aynı müşteri, koşullar, kur, marj ve fiyatlarla yeni <b>taslak</b> teklif açılır${!araci() ? '' : '; bağlı şirket teklifi de birlikte kopyalanır'}.
        Tahsilat, sevkiyat ve tedarik kayıtları kopyalanmaz. Yalnız bazı ürünler seçilirse navlun ve sevkiyat gideri yeni teklifte sıfırlanır.
        Asıl tekliften ürün çıkarmak istersen onu ayrıca düzenlemelisin.</div></div>
      <div style="display:flex;gap:8px;margin-bottom:8px">
        <button class="dg dg-sade dg-k" id="kp-hepsi">Tümünü seç</button>
        <button class="dg dg-hayalet dg-k" id="kp-hic">Seçimi kaldır</button>
        ${trSayi ? `<button class="dg dg-sade dg-k" id="kp-tr-sec">Türkiye menşelileri seç (${trSayi})</button>
        <button class="dg dg-hayalet dg-k" id="kp-tr-kaldir">Türkiye menşelileri kaldır</button>` : ''}
        <span id="kp-sayac" style="margin-left:auto;font-size:12px;color:var(--metin-3);align-self:center"></span>
      </div>
      <div style="max-height:320px;overflow-y:auto"><table class="t">
        <thead><tr><th style="width:34px"></th><th>Ürün</th><th>Marka</th><th>Menşei</th><th class="sag">Adet</th></tr></thead>
        <tbody>${sat.map((r, i) => `<tr><td><input type="checkbox" data-kp="${i}" checked></td>
          <td>${kacis(r.urun_adi)}${r.kaynak === 'YD' ? ' <span class="etiket et-mavi" style="font-size:9.5px;padding:0 5px">yurt dışı</span>' : ''}</td>
          <td style="font-size:12px">${kacis(r.firma || '')}</td>
          <td>${r.mensei ? `<span class="etiket ${trMi(r) ? 'et-notr' : 'et-mavi'}" style="font-size:10px">${kacis(r.mensei)}</span>` : '<span style="color:var(--metin-3)">belirtilmemiş</span>'}</td>
          <td class="sag sayi">${sayi(r.adet)}</td></tr>`).join('')}</tbody></table></div>`,
    acilis: (p) => {
      const kutular = [...p.querySelectorAll('[data-kp]')];
      const say = () => { p.querySelector('#kp-sayac').textContent = `${kutular.filter((k) => k.checked).length} / ${kutular.length} ürün`; };
      kutular.forEach((k) => { k.onchange = say; });
      p.querySelector('#kp-hepsi').onclick = () => { kutular.forEach((k) => { k.checked = true; }); say(); };
      p.querySelector('#kp-hic').onclick = () => { kutular.forEach((k) => { k.checked = false; }); say(); };
      const trYap = (deger) => { kutular.forEach((k) => { if (trMi(sat[Number(k.dataset.kp)])) k.checked = deger; }); say(); };
      const ts = p.querySelector('#kp-tr-sec'), tk = p.querySelector('#kp-tr-kaldir');
      if (ts) ts.onclick = () => trYap(true);
      if (tk) tk.onclick = () => trYap(false);
      say();
    },
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kopyala ve aç', sinif: 'dg-ana', tik: async () => {
        const secili = [...document.querySelectorAll('[data-kp]')].filter((k) => k.checked).map((k) => sat[Number(k.dataset.kp)].id);
        if (!secili.length) { bildir('En az bir ürün seçin', 'hata'); return false; }
        const hepsi = secili.length === sat.length;
        let y;
        try {
          y = await api(`/api/teklif/${T.teklif.id}/kopyala`, { method: 'POST', govde: { satir_idler: hepsi ? [] : secili } });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        bildir(`${y.teklif_no} oluşturuldu${y.navlun_sifirlandi ? ' · navlun ve sevkiyat gideri sıfırlandı' : ''}`, 'basari');
        setTimeout(() => git('teklif-detay', y.id), 0);
      } },
    ],
  });
}

/* ── YURT DIŞI TEDARİK ───────────────────────────────────────────────── */
const YD_ESKI_GUN = 30;
const gunOnce = (t) => Math.floor((Date.now() - new Date(t + 'T00:00:00')) / 864e5);

/* Satırda yurt dışı fiyat bağlantısı. Tedarikçi ve alış fiyatı yalnız şirket rolüne gelir. */
function ydNotu(r, i) {
  const yetkili = durum.kullanici.rol === 'SIRKET' && !araci() && !bagliKopya();
  if (!yetkili) return r.kaynak === 'YD' ? '<div class="yd-not">yurt dışı tedarik</div>' : '';
  if (r.kaynak === 'YD' && r.yd) {
    const eski = gunOnce(r.yd.tarih) > YD_ESKI_GUN;
    return `<button class="yd-not ${eski ? 'eski' : ''}" data-yd="${i}" title="Yurt dışı fiyat. Değiştirmek veya geçmişi görmek için tıklayın.">
      YD · ${kacis(r.yd.tedarikci_ad)} · ${sayi(r.yd.fiyat, 2)} ${r.yd.para_birimi} · ${tarih(r.yd.tarih)}${eski ? ' · fiyat eski, teyit al' : ''}</button>`;
  }
  return `<button class="yd-not soluk" data-yd="${i}" title="Bu ürünü yurt dışından alacaksanız tedarikçi fiyatını girin">＋ yurt dışı fiyat</button>`;
}

/* Yurt dışı fiyatı teklifin para birimine çevirir. EUR teklifte teklifin
   paritesi, USD teklifte EUR fiyat için bugünkü TCMB paritesi kullanılır. */
async function ydMaliyet(f) {
  const tpb = T.teklif.para_birimi || 'USD';
  if (f.para_birimi === tpb) return Number(f.fiyat);
  let p = tpb === 'EUR' ? Number(T.teklif.usd_paritesi) : 0;   // 1 EUR = p USD
  if (!(p > 0)) { const k = await api('/api/kur'); p = k && k.ok ? Number(k.parite) : 0; }
  if (!(p > 0)) { bildir('EUR/USD paritesi alınamadı; fiyatı teklifin para biriminde girin', 'hata'); return null; }
  return tpb === 'USD' ? Number(f.fiyat) * p : Number(f.fiyat) / p;
}

async function ydUygula(i, f, { sessiz = false } = {}) {
  const m = await ydMaliyet(f);
  if (m == null) return false;
  const r = T.satirlar[i];
  Object.assign(r, { kaynak: 'YD', yd_fiyat_id: f.id, yd: f, elle_maliyet_usd: Math.round(m * 10000) / 10000 });
  if (!r.barkod) r.barkod = f.urun_anahtar;
  kaydetGerekli = true; yenile();
  if (!sessiz) bildir(`${r.urun_adi.slice(0, 40)}: yurt dışı maliyet ${sayi(f.fiyat, 2)} ${f.para_birimi}`, 'basari');
  return true;
}

async function ydFiyatPenceresi(i) {
  const r = T.satirlar[i];
  const [gecmis, tedarikciler] = await Promise.all([
    r.barkod ? api('/api/yd-fiyat?anahtar=' + encodeURIComponent(r.barkod)) : [],
    api('/api/tedarikci')]);
  const yd = tedarikciler.filter((x) => x.yurt_disi);
  const kapat = pencere({
    baslik: 'Yurt dışı fiyat · ' + r.urun_adi,
    genis: true,
    govde: `
      ${gecmis.length ? `<div style="max-height:240px;overflow-y:auto;margin-bottom:6px"><table class="t">
        <thead><tr><th>Fiyat tarihi</th><th>Tedarikçi</th><th class="sag">Fiyat</th><th>Not</th><th>Teklif</th><th></th></tr></thead>
        <tbody>${gecmis.map((f, j) => `<tr ${f.id === r.yd_fiyat_id ? 'style="background:var(--vurgu-zemin)"' : ''}>
          <td>${tarih(f.tarih)}${gunOnce(f.tarih) > YD_ESKI_GUN ? ' <span class="etiket et-amber">eski</span>' : ''}</td>
          <td>${kacis(f.tedarikci_ad)}</td>
          <td class="sag sayi">${sayi(f.fiyat, 2)} ${f.para_birimi}</td>
          <td style="font-size:12px">${kacis(f.notlar || '')}</td>
          <td style="font-size:12px">${kacis(f.teklif_no || '')}</td>
          <td class="sag" style="white-space:nowrap"><button class="dg dg-sade dg-k" data-kullan="${j}">Kullan</button>
            <button class="dg dg-hayalet dg-k" data-duzelt="${j}" title="Yanlış girildiyse düzelt">Düzelt</button>
            <button class="dg dg-hayalet dg-k" data-fsil="${j}" title="Kaydı sil" style="color:var(--kirmizi)">Sil</button></td></tr>`).join('')}</tbody>
      </table></div>` : '<div class="yardim" style="margin-bottom:6px">Bu ürün için kayıtlı yurt dışı fiyat yok.</div>'}
      <div style="font-weight:600;margin:14px 0 8px">Yeni fiyat</div>
      <div class="izgara iz-2">
        <div class="alan"><label>Tedarikçi</label><input id="yd-ted" list="yd-ted-liste" placeholder="Yurt dışı tedarikçi" autocomplete="off">
          <datalist id="yd-ted-liste">${yd.map((x) => `<option value="${kacis(x.ad)}">`).join('')}</datalist></div>
        <div class="alan"><label>Tedarikçi ülkesi</label><input id="yd-ulke" placeholder="ör. Germany"></div>
        <div class="alan"><label>Birim alış fiyatı</label><input id="yd-fiyat" type="number" step="0.0001" min="0" inputmode="decimal"></div>
        <div class="alan"><label>Para birimi</label><select id="yd-pb"><option>USD</option>
          <option ${(T.teklif.para_birimi || 'USD') === 'EUR' ? 'selected' : ''}>EUR</option></select></div>
        <div class="alan"><label>Fiyat tarihi</label><input id="yd-tarih" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="alan"><label>Not</label><input id="yd-not" placeholder="ör. proforma no, teslim süresi"></div>
      </div>
      <div class="yardim" style="margin-top:8px">Yurt içi hesap (depocu fiyatı, KDV, aracı payı) bu satırda uygulanmaz.
        İthalat navlunu ve gümrük gibi birim masrafları satırın değişken gider alanına girin.
        Tedarikçi ve alış fiyatı müşteri belgelerine çıkmaz.</div>`,
    dugmeler: [
      ...(r.kaynak === 'YD' ? [{ ad: 'Yurt içi hesaba dön', sinif: 'dg-hayalet', tik: () => {
        Object.assign(r, { kaynak: null, yd_fiyat_id: null, yd: null, elle_maliyet_usd: null });
        kaydetGerekli = true; yenile(); bildir('Satır yurt içi hesaba döndü');
      } }] : []),
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kaydet ve kullan', sinif: 'dg-ana', tik: async () => {
        const deger = (id) => document.getElementById(id).value.trim();
        const fiyat = Number(deger('yd-fiyat').replace(',', '.'));
        const ad = deger('yd-ted');
        if (!ad) { bildir('Tedarikçi girin', 'hata'); return false; }
        if (!(fiyat > 0)) { bildir('Fiyat girin', 'hata'); return false; }
        const tc = tedarikciler.find((x) => x.ad.toLocaleLowerCase('tr-TR') === ad.toLocaleLowerCase('tr-TR'));
        const f = await api('/api/yd-fiyat', { method: 'POST', govde: {
          urun_anahtar: r.barkod || '', urun_adi: r.urun_adi, firma: r.firma, mensei: r.mensei, etken_madde: r.etken_madde,
          tedarikci_id: tc ? tc.id : null, tedarikci_ad: ad, tedarikci_ulke: deger('yd-ulke') || null,
          fiyat, para_birimi: deger('yd-pb'), tarih: deger('yd-tarih'), notlar: deger('yd-not'), teklif_id: T.teklif.id } });
        return await ydUygula(i, f);
      } },
    ],
    acilis: (p) => {
      p.querySelectorAll('[data-kullan]').forEach((b) => {
        b.onclick = async () => { if (await ydUygula(i, gecmis[Number(b.dataset.kullan)])) kapat(); };
      });
      // Düzeltilen ya da silinen kayıt bu teklifte kullanılıyorsa satırlar da hemen güncellenir
      const bagli = (id) => T.satirlar.map((x, k) => (x.yd_fiyat_id === id ? k : -1)).filter((k) => k >= 0);
      p.querySelectorAll('[data-duzelt]').forEach((b) => {
        b.onclick = () => ydFiyatDuzenle(gecmis[Number(b.dataset.duzelt)], async (s) => {
          for (const k of bagli(s.kayit.id)) await ydUygula(k, s.kayit, { sessiz: true });
          ydFiyatPenceresi(i);
        });
      });
      p.querySelectorAll('[data-fsil]').forEach((b) => {
        b.onclick = async () => {
          const f = gecmis[Number(b.dataset.fsil)];
          if (!(await ydFiyatSil(f))) { ydFiyatPenceresi(i); return; }
          for (const k of bagli(f.id)) Object.assign(T.satirlar[k], { kaynak: null, yd_fiyat_id: null, yd: null, elle_maliyet_usd: null });
          kaydetGerekli = true; yenile();
          ydFiyatPenceresi(i);
        };
      });
      const ted = p.querySelector('#yd-ted');
      ted.onchange = () => {
        const tc = yd.find((x) => x.ad === ted.value);
        if (tc && tc.ulke) p.querySelector('#yd-ulke').value = tc.ulke;
      };
    },
  });
}

/* Türkiye kataloğunda olmayan ürün kartı. Her satıra bir form yazılır
   (Opdivo 40 mg ve 100 mg tek seferde). Aramada benzer katalog ürünü varsa
   etken madde, firma ve menşei oradan dolar; kullanıcının bilmesi gerekmez. */
function ydUrunFormu(ad, adaylar, ekle) {
  const ilk = adaylar[0];
  pencere({
    baslik: 'Yurt dışı ürün ekle',
    genis: true,
    govde: `
      ${adaylar.length ? `<div class="alan" style="margin-bottom:10px"><label>Bilgileri Türkiye kataloğundan al</label>
        <select id="ydu-aday"><option value="">Kullanma, elle gireceğim</option>
          ${adaylar.slice(0, 12).map((u, i) => `<option value="${i}" ${i === 0 ? 'selected' : ''}>${kacis(u.ad)}</option>`).join('')}</select></div>` : ''}
      <div class="alan"><label>Ürün adı (her satıra bir form)</label>
        <textarea id="ydu-ad" rows="3" placeholder="OPDIVO 40 MG/4 ML&#10;OPDIVO 100 MG/10 ML">${kacis(ilk ? ilk.ad : ad.toLocaleUpperCase('tr-TR'))}</textarea></div>
      <div class="izgara iz-2" style="margin-top:10px">
        ${kategoriSecimi('ydu-kategori', 'ILAC')}
        <div class="alan"><label>Etken madde</label><input id="ydu-etken" value="${kacis(ilk ? ilk.etken_madde || '' : '')}"></div>
        <div class="alan"><label>Firma</label><input id="ydu-firma" value="${kacis(ilk ? ilk.firma || '' : '')}"></div>
        <div class="alan"><label>Menşei (Origin)</label><input id="ydu-mensei" value="${kacis(ilk ? menseiEN(ilk.mensei) : '')}" placeholder="ör. USA"></div>
      </div>
      <div class="yardim" style="margin-top:8px">Bilmediğin alanı boş bırakabilirsin. Ürün kartı bir kez kaydedilir, sonraki tekliflerde aramada çıkar.
        Ürün Türkiye kataloğunda varsa kart açmana gerek yok: aramada ürünün yanındaki "yurt dışı" düğmesini kullan.</div>`,
    acilis: (p) => {
      const sec = p.querySelector('#ydu-aday');
      const adKutu = p.querySelector('#ydu-ad');
      // Seçilen katalog ürününün adı da gelir. Kutu elle değiştirildiyse silinmez, alt satıra eklenir
      let oto = adKutu.value;
      if (sec) sec.onchange = () => {
        const u = sec.value === '' ? null : adaylar[Number(sec.value)];
        if (u) {
          const simdi = adKutu.value.trim();
          adKutu.value = !simdi || simdi === oto.trim() ? u.ad : `${simdi}\n${u.ad}`;
          oto = adKutu.value;
        }
        p.querySelector('#ydu-etken').value = u ? u.etken_madde || '' : '';
        p.querySelector('#ydu-firma').value = u ? u.firma || '' : '';
        p.querySelector('#ydu-mensei').value = u ? menseiEN(u.mensei) : '';
      };
    },
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Ekle', sinif: 'dg-ana', tik: async () => {
        const v = (id) => document.getElementById(id).value.trim();
        const adlar = [...new Set(v('ydu-ad').split('\n').map((x) => x.trim()).filter(Boolean))];
        if (!adlar.length) { bildir('Ürün adı girin', 'hata'); return false; }
        const urunler = [];
        for (const a of adlar) {
          urunler.push(await api('/api/yd-urun', { method: 'POST', govde: {
            ad: a, etken_madde: v('ydu-etken'), firma: v('ydu-firma'), mensei: v('ydu-mensei'),
            kategori: v('ydu-kategori') } }));
        }
        const once = T.satirlar.length;
        ekle(urunler);
        // Bu pencere kapandıktan sonra eklenen satırların fiyatı tek pencerede girilir
        setTimeout(() => ydTopluFiyatPenceresi(urunler.map((_, k) => once + k)), 0);
      } },
    ],
  });
}

/* Birden fazla satırın yurt dışı fiyatı tek pencerede: tedarikçi, para
   birimi ve tarih ortak, fiyat satır satır. Boş bırakılan satır atlanır. */
async function ydTopluFiyatPenceresi(indeksler) {
  const satirlar = indeksler.map((i) => T.satirlar[i]).filter(Boolean);
  if (!satirlar.length) return;
  const [tedarikciler, ...gecmisler] = await Promise.all([api('/api/tedarikci'),
    ...satirlar.map((r) => (r.barkod ? api('/api/yd-fiyat?anahtar=' + encodeURIComponent(r.barkod)) : []))]);
  const yd = tedarikciler.filter((x) => x.yurt_disi);
  pencere({
    baslik: `Yurt dışı fiyat · ${satirlar.length} ürün`,
    genis: true,
    govde: `
      <div class="izgara iz-3">
        <div class="alan"><label>Tedarikçi</label><input id="ydt-ted" list="ydt-ted-liste" placeholder="Yurt dışı tedarikçi" autocomplete="off">
          <datalist id="ydt-ted-liste">${yd.map((x) => `<option value="${kacis(x.ad)}">`).join('')}</datalist></div>
        <div class="alan"><label>Tedarikçi ülkesi</label><input id="ydt-ulke" placeholder="ör. Germany"></div>
        <div class="alan"><label>Para birimi</label><select id="ydt-pb"><option>USD</option>
          <option ${(T.teklif.para_birimi || 'USD') === 'EUR' ? 'selected' : ''}>EUR</option></select></div>
        <div class="alan"><label>Fiyat tarihi</label><input id="ydt-tarih" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
        <div class="alan" style="grid-column:span 2"><label>Not</label><input id="ydt-not" placeholder="ör. proforma no, teslim süresi"></div>
      </div>
      <table class="t" style="margin-top:14px">
        <thead><tr><th>Ürün</th><th>Son kayıtlı fiyat</th><th class="sag" style="width:150px">Birim alış fiyatı</th></tr></thead>
        <tbody>${satirlar.map((r, k) => {
          const son = gecmisler[k][0];
          return `<tr><td style="font-weight:550">${kacis(r.urun_adi)}</td>
            <td style="font-size:12px;color:var(--metin-3)">${son ? `${kacis(son.tedarikci_ad)} · ${sayi(son.fiyat, 2)} ${son.para_birimi} · ${tarih(son.tarih)}` : '—'}</td>
            <td class="sag"><input data-ydt="${k}" type="number" step="0.0001" min="0" inputmode="decimal" placeholder="0,00"
              style="width:130px;text-align:right;border:1px solid var(--cizgi-koyu);border-radius:6px;padding:5px 8px;background:var(--yuzey)"></td></tr>`;
        }).join('')}</tbody>
      </table>
      <div class="yardim" style="margin-top:8px">Fiyatı boş bırakılan ürün atlanır; sonra satırdaki bağlantıdan girilebilir.</div>`,
    acilis: (p) => {
      const ted = p.querySelector('#ydt-ted');
      ted.onchange = () => {
        const tc = yd.find((x) => x.ad === ted.value);
        if (tc && tc.ulke) p.querySelector('#ydt-ulke').value = tc.ulke;
      };
    },
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kaydet ve kullan', sinif: 'dg-ana', tik: async () => {
        const v = (id) => document.getElementById(id).value.trim();
        const ad = v('ydt-ted');
        const fiyatlar = satirlar.map((_, k) => Number(document.querySelector(`[data-ydt="${k}"]`).value.replace(',', '.')));
        if (!ad) { bildir('Tedarikçi girin', 'hata'); return false; }
        if (!fiyatlar.some((f) => f > 0)) { bildir('En az bir fiyat girin', 'hata'); return false; }
        let tcId = (tedarikciler.find((x) => x.ad.toLocaleLowerCase('tr-TR') === ad.toLocaleLowerCase('tr-TR')) || {}).id || null;
        let n = 0;
        for (let k = 0; k < satirlar.length; k++) {
          if (!(fiyatlar[k] > 0) || !T.satirlar.includes(satirlar[k])) continue;   // silinmiş satır atlanır
          const r = satirlar[k];
          const f = await api('/api/yd-fiyat', { method: 'POST', govde: {
            urun_anahtar: r.barkod || '', urun_adi: r.urun_adi, firma: r.firma, mensei: r.mensei, etken_madde: r.etken_madde,
            tedarikci_id: tcId, tedarikci_ad: ad, tedarikci_ulke: v('ydt-ulke') || null,
            fiyat: fiyatlar[k], para_birimi: v('ydt-pb'), tarih: v('ydt-tarih'), notlar: v('ydt-not'), teklif_id: T.teklif.id } });
          tcId = f.tedarikci_id;   // ilk kayıt yeni tedarikçiyi açtıysa sonrakiler aynısını kullanır
          if (await ydUygula(T.satirlar.indexOf(r), f, { sessiz: true })) n++;
        }
        bildir(`${n} ürüne yurt dışı fiyat girildi`, 'basari');
      } },
    ],
  });
}

function satirCiz(r, i, c) {
  const em = elleMaliyetVar(r);
  const tlHucre = araci()
    ? `<span class="sayi" data-h="alis-${i}"></span>`
    : `<input data-s="${i}" data-alan="depocu_fiyati_tl" class="dar" inputmode="decimal"
         value="${tlYaz(tabanTL(r) * maliyetCarpani())}"
         ${em ? 'disabled style="opacity:.35"' : ''}
         title="KDV ve aracı payı dahil birim maliyet. Bu birimden yazın; katalog fiyatı arka planda saklanır.">`;

  // Şirkete bağlı aracı kopyasında ürün ve adet şirketten gelir
  const kilit = bagliKopya() ? 'disabled title="Şirket teklifinden gelir"' : '';
  // Yurt dışı fiyat bağlanan satır Türkiye'den alınmaz; uyarı kalkar
  const yok = r.piyasa_yok && !r.yd_fiyat_id;
  return `<tr data-satir="${i}" ${yok ? 'style="background:rgba(220,38,38,.07);box-shadow:inset 3px 0 0 var(--kirmizi)"' : ''}>
    <td class="orta" style="color:var(--metin-3);font-size:11px">${i + 1}</td>
    <td><input data-s="${i}" data-alan="urun_adi" value="${kacis(r.urun_adi)}" style="font-weight:520" ${kilit}>
        ${yok ? `<div style="font-size:11px;color:var(--kirmizi);font-weight:600;margin-top:2px"
          title="Katalogda piyasada yok görünüyor. Piyasadaki muadili seçin ya da yurt dışı fiyat bağlayın.">piyasada yok · üretilmiyor olabilir</div>` : ''}
        ${r.barkod ? `<div class="barkod-not" title="Barkod">${kacis(r.barkod)}</div>` : ''}
        ${ydNotu(r, i)}
        <div data-h="rozet-${i}"></div></td>
    <td><input data-s="${i}" data-alan="firma" value="${kacis(r.firma || '')}" ${kilit}></td>
    <td><input data-s="${i}" data-alan="mensei" value="${kacis(r.mensei || '')}" ${kilit}></td>
    <td class="sag"><input data-s="${i}" data-alan="adet" class="dar" inputmode="decimal" value="${r.adet}" ${kilit}>
        ${araci() ? '' : `<input data-s="${i}" data-alan="mf" class="dar maliyet mf-girdi" value="${kacis(r.mf || '')}"
          placeholder="MF" title="Mal fazlası, ör. 7+2: 7 alınana 2 bedava. Birim maliyet 7/9 ile düşer.">
        <div class="maliyet-alt maliyet" data-h="mf-${i}"></div>`}</td>
    ${araci() ? '' : `<td class="sag maliyet sut-ciplak">
      <div class="marj-hucre">
        <input data-s="${i}" data-alan="ciplak_tl" class="dar" inputmode="decimal"
          value="${tlYaz(tabanTL(r))}" ${em ? 'disabled style="opacity:.35"' : ''}
          title="KDV ve masraf hariç birim maliyet. Değiştirip kaydederseniz bu ürünün yeni kalıcı maliyeti olur.">
        ${maliyetIsareti(r, i)}
      </div>
      ${maliyetNotu(r)}
    </td>`}
    <td class="sag maliyet sut-maltl">${tlHucre}</td>
    <td class="sag maliyet sut-malusd">
      <div class="marj-hucre">
        <input data-s="${i}" data-alan="elle_maliyet_usd" class="dar hesaplanan" inputmode="decimal"
          value="${em ? r.elle_maliyet_usd : ''}" placeholder="${maliyetYaz(c.birimMaliyetUSD)}"
          title="${em ? 'Maliyet elle girildi' : 'Katalogdan hesaplanan birim maliyet. Üzerine yazarsanız katalog hesabı atlanır.'}">
        ${em ? `<button class="ozel-isaret" data-maliyet-sifirla="${i}"
          title="Maliyet elle girildi. Katalog hesabına dönmek için tıklayın.">●</button>` : ''}
      </div>
      <div class="maliyet-alt" data-h="maliyet-${i}"></div>
    </td>
    <td class="sag maliyet">
      <div class="marj-hucre">
        <input data-s="${i}" data-alan="marj_yuzde" class="dar" inputmode="decimal" title="Markup %"
          value="${marjdanMarkup(Number(r.marj_yuzde)).toFixed(1)}" ${r.kilitli ? 'disabled style="opacity:.45"' : ''}>
        ${r.ozel_marj && !r.kilitli
          ? `<button class="ozel-isaret" data-ozel-sifirla="${i}"
               title="Bu satır kendi marjını koruyor. Genel marja döndürmek için tıklayın.">●</button>` : ''}
      </div>
      <div class="maliyet-alt" data-h="kar-${i}"></div>
    </td>
    <td class="sag sayi maliyet sut-marj" data-h="markup-${i}"></td>
    <td class="orta maliyet">
      <button data-kilit="${i}" title="${r.kilitli ? 'Kilidi aç' : 'Fiyatı kilitle'}"
        style="font-size:14px;opacity:${r.kilitli ? 1 : .35}">${r.kilitli ? '🔒' : '🔓'}</button>
    </td>
    <td class="sag"><input data-s="${i}" data-alan="__fiyat" class="orta-g" inputmode="decimal"
        value="${c.birimFiyatUSD ? c.birimFiyatUSD.toFixed(2) : ''}"
        style="${r.kilitli ? 'font-weight:650;color:var(--vurgu)' : ''}">
        <div class="son-fiyat" data-h="once-${i}"></div>
        <div class="son-fiyat" data-h="son-${i}"></div></td>
    <td class="sag sayi kalin" data-h="tutar-${i}"></td>
    <td class="orta">${bagliKopya() ? '' : `<button data-sil="${i}" style="color:var(--kirmizi);opacity:.55;font-size:13px">✕</button>`}</td>
  </tr>`;
}

/**
 * Yalnızca hesaplanan hücreleri günceller. Yazılan input'lara dokunmaz;
 * tablo yeniden çizilmediği için imleç kaymaz, yarım yazılan sayı bozulmaz.
 */
function hesaplariTazele(h) {
  const tablo = document.getElementById('satir-tablo');
  if (!tablo) return;
  const aktif = document.activeElement;

  T.satirlar.forEach((r, i) => {
    const c = h.satirlar[i] || {};
    const tr = tablo.querySelector(`tr[data-satir="${i}"]`);
    if (!tr) return;
    tr.style.background = c.esikAltinda ? 'color-mix(in srgb,var(--amber) 5%,transparent)' : '';

    const yaz = (ad, deger) => {
      const el = tr.querySelector(`[data-h="${ad}-${i}"]`);
      if (el) el.innerHTML = deger;
    };
    yaz('alis', usd(c.birimAlisUSD, 2));

    // Maliyet sütunu boş görünmesin: elle girilmediyse hesaplanan birim
    // maliyet gölge değer olarak yazılır, üzerine yazınca yerini alır.
    const el2 = tr.querySelector('[data-alan="elle_maliyet_usd"]');
    if (el2) el2.placeholder = maliyetYaz(c.birimMaliyetUSD);
    // Elle maliyet girildiyse asıl maliyet nakliye ve finansmanla birlikte farklıdır
    yaz('maliyet', elleMaliyetVar(r) && Math.abs(Number(c.birimMaliyetUSD) - Number(r.elle_maliyet_usd)) > 0.0001
      ? `yükle ${maliyetYaz(c.birimMaliyetUSD)}` : '');
    // Bu hücre artık marjı gösterir (sütun Ayarlar'dan açılır); markup giriş kutusundadır
    yaz('markup', `<span class="${marjSinifi(c.marjYuzde)}">${yuzde(c.marjYuzde, 1)}</span>`);
    /* Marj yüzdesi tek başına ne kazandığını söylemiyor; kutunun altında
       adet başına düşen kâr para olarak gösterilir. */
    const birimKar = Number(c.birimFiyatUSD) - Number(c.birimMaliyetUSD);
    yaz('kar', c.birimFiyatUSD ? `${usd(birimKar, 2)} / adet` : '');
    yaz('tutar', usd(c.satirToplamiUSD));
    yaz('rozet', rozetler(r, c));
    yaz('son', sonFiyatNotu(r, c));
    yaz('mf', c.mfOrani && c.mfOrani < 1 ? `maliyet −${yuzde((1 - c.mfOrani) * 100, 1)}` : '');
    yaz('once', oncekiFiyatNotu(r, c));
    const ob = tr.querySelector('[data-once-uygula]');
    if (ob) ob.onclick = () => {
      r.elle_fiyat_usd = Number(ob.dataset.onceUygula);
      r.kilitli = 1;
      kaydetGerekli = true;
      yenile();
      bildir(`Önceki fiyat korundu: ${usd(r.elle_fiyat_usd)}`, 'basari');
    };
    const sb = tr.querySelector('[data-son-uygula]');
    if (sb) sb.onclick = () => {
      r.elle_fiyat_usd = Number(sb.dataset.sonUygula);
      r.kilitli = 1;
      kaydetGerekli = true;
      yenile();
      bildir(`Son satış fiyatı uygulandı: ${usd(r.elle_fiyat_usd)}`, 'basari');
    };

    const fi = tr.querySelector('[data-alan="__fiyat"]');
    if (fi && fi !== aktif && !r.kilitli) fi.value = c.birimFiyatUSD ? c.birimFiyatUSD.toFixed(2) : '';
    const mi = tr.querySelector('[data-alan="marj_yuzde"]');
    if (mi && mi !== aktif && r.kilitli) mi.value = Number(c.markupYuzde || 0).toFixed(1);
  });

  const t = h.toplam;
  const tf = (ad, deger) => {
    const el = tablo.querySelector(`[data-t="${ad}"]`);
    if (el) el.innerHTML = deger;
  };
  tf('adet', sayi(t.toplamAdet));
  tf('maliyet', usd(t.toplamMaliyetUSD));
  tf('markup', `<span class="${marjSinifi(t.ortalamaMarjYuzde)}">${yuzde(t.ortalamaMarkupYuzde)}</span>`);
  tf('marj', `<span class="${marjSinifi(t.ortalamaMarjYuzde)}">${yuzde(t.ortalamaMarjYuzde)}</span>`);
  tf('tutar', usd(t.araToplamUSD));
}

function rozetler(r) {
  const p = [];
  if (r.kaynak_satir_id && kontrolSatirlari().has(r.kaynak_satir_id)) {
    p.push('<span class="etiket et-amber" style="font-size:9.5px;padding:1px 6px;font-weight:700" title="Şirket teklifinde değişti, fiyatını kontrol et">şirkette değişti</span>');
  }
  if (elleMaliyetVar(r)) {
    p.push('<span class="etiket et-mor" style="font-size:9.5px;padding:1px 6px">maliyet elle</span>');
  } else if (r.iskonto_uygulandi) {
    p.push('<span class="etiket et-yesil" style="font-size:9.5px;padding:1px 6px">iskontolu</span>');
  } else if (!araci()) {
    p.push('<span class="etiket et-notr" style="font-size:9.5px;padding:1px 6px">iskontosuz</span>');
  }
  if (Number(r.kapatilan) > 0) {
    p.push(`<span class="etiket et-amber" style="font-size:9.5px;padding:1px 6px;margin-left:3px"
      title="Sevkiyatla birlikte kapatıldı, faturalanmaz">${sayi(r.kapatilan)} kapandı</span>`);
  }
  // Yola çıkan ile paketlenen (gönderi "Hazırlanıyor") ayrı gösterilir
  const yolda = Number(r.yolda ?? r.sevk_edilen) || 0;
  const paket = Number(r.paketlenen) || 0;
  if (yolda > 0) {
    p.push(`<span class="etiket ${Number(r.sevk_kalan) > 0 || paket > 0 ? 'et-amber' : 'et-yesil'}"
      style="font-size:9.5px;padding:1px 6px;margin-left:3px">sevk ${sayi(yolda)}${
      Number(r.sevk_kalan) > 0 ? ` · kalan ${sayi(r.sevk_kalan)}` : ''}</span>`);
  }
  if (paket > 0) {
    p.push(`<span class="etiket et-mavi" style="font-size:9.5px;padding:1px 6px;margin-left:3px"
      title="Gönderiye girdi, gönderi henüz Hazırlanıyor">paketlendi ${sayi(paket)}</span>`);
  }
  return p.join('');
}

function satirOlaylariBagla(tablo) {
  tablo.querySelectorAll('[data-sirala]').forEach((th) => {
    th.onclick = () => satirlariSirala(th.dataset.sirala);
  });

  tablo.querySelectorAll('input[data-s]').forEach((el) => {
    el.oninput = () => { alanYaz(el); yeniHesap(); };
    el.onblur = () => { alanNormalize(el); yenile(); };
    el.onkeydown = (e) => { if (e.key === 'Enter') el.blur(); };
  });

  tablo.querySelectorAll('[data-ozel-sifirla]').forEach((b) => {
    b.onclick = () => {
      const r = T.satirlar[Number(b.dataset.ozelSifirla)];
      r.ozel_marj = 0;
      r.marj_yuzde = T.teklif.global_marj_yuzde;
      kaydetGerekli = true; yenile();
      bildir('Satır genel marja döndü');
    };
  });
  tablo.querySelectorAll('[data-yd]').forEach((b) => {
    b.onclick = () => ydFiyatPenceresi(Number(b.dataset.yd));
  });
  tablo.querySelectorAll('[data-maliyet-sifirla]').forEach((b) => {
    b.onclick = () => {
      // Elle maliyet kalkınca yurt dışı bağ da kalkar; satır katalog hesabına döner
      Object.assign(T.satirlar[Number(b.dataset.maliyetSifirla)],
        { elle_maliyet_usd: null, kaynak: null, yd_fiyat_id: null, yd: null });
      kaydetGerekli = true; yenile();
      bildir('Maliyet katalog hesabına döndü');
    };
  });
  tablo.querySelectorAll('[data-guncel-maliyet]').forEach((b) => {
    b.onclick = () => {
      const r = T.satirlar[Number(b.dataset.guncelMaliyet)];
      r.depocu_fiyati_tl = r.maliyet_bilgi.guncel_tl;
      r.indirimli_depocu_fiyati_tl = null; r.iskonto_uygulandi = 0;
      kaydetGerekli = true; yenile();
      bildir(`Güncel maliyet uygulandı: ${tlKisa(r.depocu_fiyati_tl)} TL`, 'basari');
    };
  });
  tablo.querySelectorAll('[data-kilit]').forEach((b) => {
    b.onclick = () => {
      const i = Number(b.dataset.kilit), r = T.satirlar[i];
      if (r.kilitli) { r.kilitli = 0; r.elle_fiyat_usd = null; }
      else {
        const { hesap } = hesapCanli();
        r.kilitli = 1;
        r.elle_fiyat_usd = hesap.satirlar[i] ? hesap.satirlar[i].birimFiyatUSD : 0;
      }
      kaydetGerekli = true; yenile();
    };
  });
  tablo.querySelectorAll('[data-sil]').forEach((b) => {
    b.onclick = () => { T.satirlar.splice(Number(b.dataset.sil), 1); kaydetGerekli = true; yenile(); };
  });
}

/* Toplu fiyat kilidi. Kilitlemek ekrandaki fiyatı sabitler. Kilidi açmak
   satırı marja göre yeniden hesaplatır; pazarlıkla yazılmış fiyat kaybolmasın
   diye toplu açmada fiyatı koruma seçeneği sunulur (marj fiyata göre ayarlanır). */
function kilitDugmeleri(h) {
  const kutu = document.getElementById('kilit-toplu');
  if (!kutu) return;
  const kilitli = T.satirlar.filter((r) => r.kilitli).length;
  const acik = T.satirlar.length - kilitli;
  kutu.innerHTML = (acik ? `<button class="dg dg-sade dg-k" id="dg-hepsini-kilitle" title="Ekrandaki fiyatları sabitler; maliyet ya da marj değişse de fiyat değişmez">Tümünü kilitle</button>` : '')
    + (kilitli ? `<button class="dg dg-sade dg-k" id="dg-kilitleri-ac" title="Kilitli fiyatları serbest bırakır">Kilitleri aç (${kilitli})</button>` : '');
  const kb = document.getElementById('dg-hepsini-kilitle');
  if (kb) kb.onclick = () => {
    let n = 0;
    T.satirlar.forEach((r, i) => {
      if (r.kilitli || !h.satirlar[i]) return;
      r.kilitli = 1; r.elle_fiyat_usd = Math.round(h.satirlar[i].birimFiyatUSD * 10000) / 10000; n++;
    });
    kaydetGerekli = true; yenile();
    bildir(`${n} satırın fiyatı kilitlendi`, 'basari');
  };
  const ab = document.getElementById('dg-kilitleri-ac');
  if (ab) ab.onclick = () => kilitleriAcPenceresi(h);
}

function kilitleriAcPenceresi(h) {
  const liste = T.satirlar.map((r, i) => ({ r, c: h.satirlar[i] || {} })).filter((x) => x.r.kilitli);
  // Marja göre açılırsa çıkacak fiyat (hesap çekirdeğinin formülüyle)
  const marjFiyat = (x) => marjdanFiyat(x.c.birimMaliyetUSD, x.r.marj_yuzde);
  const degisen = liste.filter((x) => Math.abs(marjFiyat(x) - Number(x.c.birimFiyatUSD)) >= 0.005);
  pencere({
    baslik: `Kilitleri aç · ${liste.length} satır`,
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:12px"><span class="ikon">ⓘ</span>
        <div><b>Fiyatı koru:</b> fiyatlar aynı kalır, kilit kalkar; markup bu fiyata göre ayarlanır. Bundan sonra maliyet değişirse fiyat da değişir.<br>
        <b>Markup'a göre hesapla:</b> elle yazılmış fiyatlar silinir, her satır kendi markup'ından yeniden hesaplanır.
        ${degisen.length ? `Aşağıda <b>${degisen.length} satırın</b> fiyatı değişir.` : 'Hiçbir satırın fiyatı değişmez.'}</div></div>
      <div style="max-height:300px;overflow-y:auto"><table class="t">
        <thead><tr><th>Ürün</th><th class="sag">Kilitli fiyat</th><th class="sag">Markup</th><th class="sag">Markup'a göre fiyat</th></tr></thead>
        <tbody>${liste.map((x) => {
          const mf = marjFiyat(x), fark = mf - Number(x.c.birimFiyatUSD);
          return `<tr><td>${kacis(x.r.urun_adi)}</td><td class="sag sayi">${usd(x.c.birimFiyatUSD, 2)}</td>
            <td class="sag sayi">${yuzde(marjdanMarkup(Number(x.r.marj_yuzde)), 1)}</td>
            <td class="sag sayi" style="${Math.abs(fark) >= 0.005 ? `color:${fark < 0 ? 'var(--kirmizi)' : 'var(--yesil)'};font-weight:600` : 'color:var(--metin-3)'}">${usd(mf, 2)}</td></tr>`;
        }).join('')}</tbody></table></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: "Markup'a göre hesapla", sinif: 'dg-sade', tik: () => {
        liste.forEach((x) => { x.r.kilitli = 0; x.r.elle_fiyat_usd = null; });
        kaydetGerekli = true; yenile();
        bildir(`${liste.length} satırın kilidi açıldı; fiyatlar markup'a göre hesaplandı`, 'basari');
      } },
      { ad: 'Fiyatı koru, kilidi aç', sinif: 'dg-ana', tik: () => {
        liste.forEach((x) => {
          x.r.marj_yuzde = Math.round(fiyattanMarj(x.c.birimFiyatUSD, x.c.birimMaliyetUSD) * 10000) / 10000;
          x.r.ozel_marj = 1; x.r.kilitli = 0; x.r.elle_fiyat_usd = null;
        });
        kaydetGerekli = true; yenile();
        bildir(`${liste.length} satırın kilidi açıldı; fiyatlar korundu`, 'basari');
      } },
    ],
  });
}

/** Girdiyi state'e yazar; yarım yazılmış sayıyı bozmaz. */
function alanYaz(el) {
  const i = Number(el.dataset.s), alan = el.dataset.alan;
  const r = T.satirlar[i];
  if (!r) return;
  const n = sayiOku(el.value);

  switch (alan) {
    case '__fiyat':
      if (n === null) { r.elle_fiyat_usd = null; r.kilitli = 0; }
      else { r.elle_fiyat_usd = n; r.kilitli = 1; }
      break;
    case 'depocu_fiyati_tl': {
      // Ekranda çarpan dahil rakam görünür; katalog alanı çıplak fiyat tutar.
      // Girilen tutar artık bu ürünün maliyetidir: indirimli tarife düşer.
      const c = maliyetCarpani() || 1;
      r.depocu_fiyati_tl = n === null ? 0 : Math.round((n / c) * 1e6) / 1e6;
      r.indirimli_depocu_fiyati_tl = null; r.iskonto_uygulandi = 0;
      break;
    }
    case 'ciplak_tl':
      r.depocu_fiyati_tl = n === null ? 0 : n;
      r.indirimli_depocu_fiyati_tl = null; r.iskonto_uygulandi = 0;
      break;
    case 'elle_maliyet_usd': r.elle_maliyet_usd = n; break;
    // Kutuya markup yazılır; hesap çekirdeği marjla çalıştığı için marja çevrilip saklanır
    case 'marj_yuzde': r.marj_yuzde = markuptanMarj(n ?? 0); r.ozel_marj = 1; break;
    case 'adet': r.adet = n ?? 0; break;
    default: r[alan] = el.value;
  }
  kaydetGerekli = true;
  const kb = document.getElementById('dg-kaydet');
  if (kb) kb.textContent = '● Kaydet';
}

function alanNormalize(el) {
  const alan = el.dataset.alan;
  if (!['adet', 'marj_yuzde', 'depocu_fiyati_tl', 'ciplak_tl', 'elle_maliyet_usd', '__fiyat'].includes(alan)) return;
  if (alan === 'ciplak_tl') {
    const r = T.satirlar[Number(el.dataset.s)];
    if (r) el.value = tlYaz(tabanTL(r));
    return;
  }

  // TL maliyet alanı yazılan metinden değil modelden tazelenir; dokunulmadan
  // çıkılan alanda bölme-çarpma artığı birikmesin
  if (alan === 'depocu_fiyati_tl') {
    const r = T.satirlar[Number(el.dataset.s)];
    if (r) el.value = tlYaz(tabanTL(r) * maliyetCarpani());
    return;
  }

  const n = sayiOku(el.value);
  el.value = n === null ? '' : (alan === 'marj_yuzde' ? n.toFixed(1) : String(n));
}

/* ── ŞİRKETTEN GELEN DEĞİŞİKLİKLER (yalnız aracı görür) ──────────────────
   Şirket teklifi değişince aracı kopyası kendiliğinden eşitlenir. Fiyatı
   etkileyen değişiklikler burada listelenir; aracı kontrol edip kapatır. */
const bagliKopya = () => araci() && !!T.kaynak;

function kontrolSatirlari() {
  const s = new Set();
  for (const k of T.araci_kontrol || []) {
    const d = k.detay || {};
    for (const g of ['eklenen', 'adet', 'urun', 'fiyat']) (d[g] || []).forEach((x) => s.add(x.kaynak_satir_id));
  }
  return s;
}

function kontrolSeridi() {
  const kayitlar = T.araci_kontrol || [];
  if (!kayitlar.length || durum.kullanici.rol !== 'ARACI') return '';
  const topla = (g) => kayitlar.flatMap((k) => (k.detay && k.detay[g]) || []);
  const eklenen = topla('eklenen'), silinen = topla('silinen'), adet = topla('adet'),
    urun = topla('urun'), fiyat = topla('fiyat'), baslik = [...new Set(topla('baslik'))];
  const ilk = kayitlar[0].detay?.toplam, son = kayitlar[kayitlar.length - 1].detay?.toplam;
  const esik = Number(T.teklif.marj_esigi_uyari || 0);

  const madde = (baslikYazi, dizi, bicim) => dizi.length ? `
    <div style="margin-top:8px"><b>${baslikYazi}</b>
      <ul style="margin:3px 0 0 18px;padding:0">${dizi.map((x) => `<li>${bicim(x)}</li>`).join('')}</ul></div>` : '';

  return `
  <div class="uyari-serit dikkat" id="kontrol-serit" style="margin-bottom:14px;font-size:12.5px">
    <span class="ikon">⚠</span>
    <div style="flex:1">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <b style="font-size:13.5px">Şirket teklifinde değişiklik var, fiyatlarını kontrol et</b>
        <span style="color:var(--metin-2)">${kayitlar.length} kayıt · son ${tarih(kayitlar[kayitlar.length - 1].tarih)}</span>
        <div style="flex:1"></div>
        <button class="dg dg-ana dg-k" id="dg-kontrol-ettim">Kontrol ettim</button>
      </div>
      <div style="margin-top:4px;color:var(--metin-2)">Kalemler, adetler ve müşteri bilgisi kopyaya kendiliğinden işlendi.
        Değişen satırlar tabloda <b>şirkette değişti</b> etiketiyle işaretli.</div>
      ${madde('Eklenen kalemler', eklenen, (x) => `${kacis(x.urun_adi)} · ${sayi(x.adet)} adet · senin fiyatın ${usd(x.araci_fiyat)} (aracı marjınla hesaplandı)`)}
      ${madde('Çıkarılan kalemler', silinen, (x) => `${kacis(x.urun_adi)} · ${sayi(x.adet)} adet`)}
      ${madde('Adet değişti', adet, (x) => `${kacis(x.urun_adi)}: ${sayi(x.eski)} → ${sayi(x.yeni)}`)}
      ${madde('Ürün değişti', urun, (x) => `${kacis(x.eski)} → ${kacis(x.yeni)}`)}
      ${madde('Şirket fiyatı değişti', fiyat, (x) => {
        const m = Number(x.marj_yeni);
        const renk = m < esik ? 'color:var(--kirmizi);font-weight:650' : '';
        return `${kacis(x.urun_adi)}: şirket ${usd(x.sirket_eski)} → <b>${usd(x.sirket_yeni)}</b> · `
          + (x.kilitli
            ? `senin fiyatın kilitli, <b>${usd(x.araci_yeni)}</b> kaldı`
            : `senin fiyatın ${usd(x.araci_eski)} → <b>${usd(x.araci_yeni)}</b>`)
          + ` · <span style="${renk}">marjın ${yuzde(x.marj_eski, 1)} → ${yuzde(m, 1)}</span>`;
      })}
      ${baslik.length ? `<div style="margin-top:8px"><b>Başlık bilgisi değişti:</b> ${baslik.map(kacis).join(', ')}</div>` : ''}
      ${ilk && son && Math.abs(ilk.eski - son.yeni) > 0.005 ? `<div style="margin-top:8px"><b>Aracı teklif toplamı:</b> ${usd(ilk.eski)} → ${usd(son.yeni)}</div>` : ''}
    </div>
  </div>`;
}

function kontrolBagla(kap) {
  const b = kap.querySelector('#dg-kontrol-ettim');
  if (!b) return;
  b.onclick = async () => {
    if (kaydetGerekli) await kaydet({ sessiz: true });
    await api(`/api/teklif/${T.teklif.id}/senkron-goruldu`, { govde: {} });
    T.araci_kontrol = [];
    const s = kap.querySelector('#kontrol-serit');
    if (s) s.remove();
    yenile();
    bildir('Şirket değişiklikleri kontrol edildi olarak işaretlendi', 'basari');
  };
}

/* ── KALICI MALİYET İŞARETİ ──────────────────────────────────────────────
   Ürünün çıplak maliyeti daha önce elle güncellendiyse yanında ✱ çıkar.
   Üzerine gelince eski ve yeni maliyet, tarih ve kim değiştirdiği görünür.
   Satır ürünün güncel maliyetinden farklıysa işaret turuncudur; tıklayınca
   güncel maliyet satıra uygulanır. */
const tlKisa = (v) => (Number(v) || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function maliyetFarkli(r) {
  const b = r.maliyet_bilgi;
  return !!b && b.guncel_tl > 0 && Math.abs(tabanTL(r) - b.guncel_tl) >= 0.005;
}

function maliyetIsareti(r, i) {
  const b = r.maliyet_bilgi;
  if (!b || !b.son) return '';
  const s = b.son;
  const farkli = maliyetFarkli(r);
  const duzenlenebilir = !salt() && !elleMaliyetVar(r);
  const ipucu = `Maliyet güncellendi: ${s.eski_tl != null ? tlKisa(s.eski_tl) + ' TL' : '?'} → ${tlKisa(s.yeni_tl)} TL (çıplak)`
    + `\n${tarih(String(s.tarih).slice(0, 10))} · ${s.kullanici || ''}${s.teklif_no ? ' · ' + s.teklif_no : ''}`
    + (s.aciklama && !s.teklif_no ? '\n' + s.aciklama : '')
    + (farkli ? `\n\nBu satır farklı maliyetle: ${tlKisa(tabanTL(r))} TL. Güncel maliyet ${tlKisa(b.guncel_tl)} TL.`
      + (duzenlenebilir ? ' Tıklayınca güncel maliyet uygulanır.' : '') : '');
  return `<button class="maliyet-isaret ${farkli ? 'farkli' : ''}" ${farkli && duzenlenebilir ? `data-guncel-maliyet="${i}"` : ''}
    data-ipucu="${kacis(ipucu)}" aria-label="${kacis(ipucu)}">✱</button>`;
}

function maliyetNotu(r) {
  if (!maliyetFarkli(r)) return '';
  return `<div class="maliyet-alt" style="color:var(--amber)">güncel ${tlKisa(r.maliyet_bilgi.guncel_tl)}</div>`;
}

/* Tarayıcının kendi ipucu (title) geç ve bazen hiç çıkmıyor; imleç yalnız
   soru işaretine dönüyordu. İşaretin üstüne gelince anında açılan kendi
   ipucu kutumuz kullanılır. Belge düzeyinde bir kez bağlanır. */
(function ipucuKur() {
  if (window.__bspIpucu) return;
  window.__bspIpucu = true;
  const kutu = document.createElement('div');
  kutu.className = 'ipucu-kutu';
  kutu.hidden = true;
  document.body.appendChild(kutu);
  const goster = (el) => {
    kutu.textContent = el.dataset.ipucu;
    kutu.hidden = false;
    const r = el.getBoundingClientRect();
    const g = kutu.offsetWidth, y = kutu.offsetHeight;
    let x = r.right - g;
    if (x < 8) x = 8;
    if (x + g > window.innerWidth - 8) x = window.innerWidth - g - 8;
    let ust = r.bottom + 6;
    if (ust + y > window.innerHeight - 8) ust = r.top - y - 6;
    kutu.style.left = x + 'px';
    kutu.style.top = ust + 'px';
  };
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest && e.target.closest('[data-ipucu]');
    if (el) goster(el);
  });
  document.addEventListener('mouseout', (e) => {
    const el = e.target.closest && e.target.closest('[data-ipucu]');
    if (el && !el.contains(e.relatedTarget)) kutu.hidden = true;
  });
  document.addEventListener('scroll', () => { kutu.hidden = true; }, true);
  // Dokunmatik ekranda (iPad) tek dokunuş ipucunu açar
  document.addEventListener('touchstart', (e) => {
    const el = e.target.closest && e.target.closest('[data-ipucu]');
    if (el) goster(el); else kutu.hidden = true;
  }, { passive: true });
})();

function maliyetGuncellemeBildir(cevap) {
  const g = (cevap && cevap.maliyet_guncellenen) || [];
  if (!g.length) return;
  bildir(g.length === 1
    ? `${g[0].ad}: yeni maliyet ${tlKisa(g[0].yeniTL)} TL kaydedildi; sonraki tekliflerde bu maliyet kullanılacak`
    : `${g.length} ürünün maliyeti güncellendi; sonraki tekliflerde yeni maliyetler kullanılacak`, 'basari');
}

/* ── SON SATIŞ FİYATI ────────────────────────────────────────────────────
   Her satırın fiyat hücresinin altında, bu müşteriye en son satılan fiyat
   (yoksa herhangi bir müşteriye en son satılan) ve o fiyatın bugünkü
   maliyetle verdiği marj görünür. "uygula" fiyatı satıra yazar ve kilitler.
   Yalnız siparişe dönmüş teklifler sayılır; katmanlar karışmaz. */
let sonFiyatlar = {};
let sonFiyatImza = '';

const sonFiyatNorm = (s) => String(s || '').toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ').trim();
const sonFiyatAnahtari = (r) => (r.urun_id ? 'u' + r.urun_id : 'a' + sonFiyatNorm(r.urun_adi));

async function sonFiyatlariTazele() {
  const urunler = [];
  const gorulen = new Set();
  for (const r of T.satirlar) {
    if (!r.urun_id && !sonFiyatNorm(r.urun_adi)) continue;
    const anahtar = sonFiyatAnahtari(r);
    if (gorulen.has(anahtar)) continue;
    gorulen.add(anahtar);
    urunler.push({ anahtar, urun_id: r.urun_id || null, urun_adi: r.urun_adi });
  }
  const imza = [T.teklif.id, T.teklif.katman, T.teklif.musteri_id || 0, ...gorulen].join('|');
  if (imza === sonFiyatImza) return;
  sonFiyatImza = imza;
  sonFiyatlar = {};   // başka teklifin ya da müşterinin notu bir an bile görünmesin
  if (!urunler.length) { sonFiyatlar = {}; return; }
  try {
    const cevap = await api('/api/son-fiyat', { govde: {
      katman: T.teklif.katman, musteri_id: T.teklif.musteri_id || null,
      haric_teklif_id: T.teklif.id || null, urunler,
      para_birimi: T.teklif.para_birimi || 'USD', usd_paritesi: T.teklif.usd_paritesi || null } });
    if (imza !== sonFiyatImza) return;   // bu arada başka istek başladı
    sonFiyatlar = cevap || {};
    hesaplariTazele(hesapCanli().hesap);
  } catch { /* bilgi amaçlı; hata teklif ekranını bozmamalı */ }
}

/* Fiyatın altındaki "önceki" notu. Kaydedilmemiş bir değişiklik varsa
   kayıtlı fiyat, yoksa son kayıttaki eski fiyat gösterilir; üstüne gelince
   tüm geçmiş (kur ve maliyetle) açılır, düğme eski fiyatı kilitler. */
function oncekiFiyatNotu(r, c) {
  const simdi = Number(c.birimFiyatUSD) || 0;
  const kayitli = r.kayitli_fiyat_usd == null ? null : Number(r.kayitli_fiyat_usd);
  const gecmis = r.fiyat_gecmis || [];
  const iki = (v) => Number(v || 0).toFixed(2);
  const satirlar = gecmis.map((g) => `${tarih(String(g.tarih).slice(0, 10))} ${String(g.tarih).slice(11, 16)}`
    + ` ${g.kullanici || ''}: ${usd(g.eski_fiyat)} → ${usd(g.yeni_fiyat)}`
    + (Math.abs(Number(g.eski_kur) - Number(g.yeni_kur)) > 1e-6 ? ` · kur ${iki(g.eski_kur)} → ${iki(g.yeni_kur)}` : '')
    + (Math.abs(Number(g.eski_maliyet) - Number(g.yeni_maliyet)) >= 0.005
      ? ` · maliyet ${usd(g.eski_maliyet)} → ${usd(g.yeni_maliyet)}` : ''));

  let yazi, eski;
  if (kayitli !== null && Math.abs(simdi - kayitli) >= 0.005) {
    eski = kayitli;
    yazi = `Kayıtlı: <b>${usd(kayitli)}</b> · kaydedilmedi`;
  } else if (gecmis.length) {
    eski = Number(gecmis[0].eski_fiyat);
    yazi = `Önceki: <b>${usd(eski)}</b> · ${tarih(String(gecmis[0].tarih).slice(0, 10))}`;
  } else return '';
  const ipucu = satirlar.length ? 'Fiyat geçmişi\n' + satirlar.join('\n') : 'Henüz kayıtlı fiyat değişikliği yok';
  const dugme = !salt() && Math.abs(simdi - eski) >= 0.005
    ? ` <button class="son-fiyat-uygula" data-once-uygula="${Math.round(eski * 10000) / 10000}"
        title="Bu fiyatı satıra yaz ve kilitle">koru</button>` : '';
  return `<span data-ipucu="${kacis(ipucu)}" style="cursor:help">${yazi}</span>${dugme}`;
}

function sonFiyatNotu(r, c) {
  const kayit = sonFiyatlar[sonFiyatAnahtari(r)];
  if (!kayit) return '';
  const k = kayit.musteri || kayit.genel;
  if (!k) return '';
  const bu = !!kayit.musteri;
  // Ek çekimi müşteri adına göre değiştiği için ad nota değil ipucuna yazılır
  const kime = bu ? 'Bu müşteriye son' : `Başka müşteriye son (${kacis(k.musteri_unvan || 'müşterisiz')})`;

  const maliyet = Number(c.birimMaliyetUSD) || 0;
  let marjYazi = '';
  if (maliyet > 0) {
    const m = fiyattanMarj(k.fiyat, maliyet);
    const altinda = m < Number(T.teklif.marj_esigi_uyari || 0);
    marjYazi = ` · <span style="color:${altinda ? 'var(--amber)' : 'var(--metin-3)'};${altinda ? 'font-weight:600' : ''}"
      title="Bu fiyatın bugünkü maliyetle verdiği marj">marj ${yuzde(m, 0)}</span>`;
  }

  const duzenlenebilir = !salt() && ['Taslak', 'Gönderildi', 'Revize'].includes(T.teklif.durum);
  // Başka para biriminden çevrilen fiyat kuruşa yuvarlanarak uygulanır
  const oneri = k.cevrildi ? Math.round(k.fiyat * 100) / 100 : k.fiyat;
  const ayni = Math.abs((Number(c.birimFiyatUSD) || 0) - oneri) < 0.005;
  const eylem = ayni
    ? ' · <span style="color:var(--yesil)">aynı</span>'
    : duzenlenebilir
      ? ` <button class="son-fiyat-uygula" data-son-uygula="${oneri}" title="${k.cevrildi
        ? `Sipariş ${kacis(k.kaynak_para_birimi)} cinsindeydi; bu teklifin kuruyla çevrilmiş fiyat yazılır` : 'Bu fiyatı satıra yaz ve kilitle'}">uygula</button>`
      : '';
  // Teklifin para biriminde gösterilir; sipariş başka para birimindeyse aslı yanında not
  const fiyatYazi = k.cevrildi
    ? `<b>${usd(k.fiyat)}</b> <span title="Sipariş ${kacis(k.kaynak_para_birimi)} cinsindendi; bugünkü kurla çevrildi">(${para(k.kaynak_fiyat, k.kaynak_para_birimi)})</span>`
    : `<b>${usd(k.fiyat)}</b>`;

  return `<span title="${kacis(k.teklif_no)} · ${kacis(k.musteri_unvan || '')}">${kime}: ${fiyatYazi} · ${tarih(k.tarih)}</span>${marjYazi}${eylem}`;
}

/** Yalnızca hesabı tazeler; DOM yeniden kurulmaz. */
function yeniHesap() {
  const { hesap, fark } = hesapCanli();
  hesaplariTazele(hesap);
  rayCiz(hesap, fark);
  if (araci() && fark) farkKartiCiz(fark);
}

/* ── YENİLEME ────────────────────────────────────────────────────────── */
function yenile() {
  const { hesap, fark } = hesapCanli();
  satirTablosu(hesap);
  rayCiz(hesap, fark);
  akisCiz();
  tahsilatCiz(hesap);
  sevkiyatCiz();
  if (araci() && fark) farkKartiCiz(fark);
  cariDurumunuTazele();
  sonFiyatlariTazele();

  const lo = document.getElementById('landed-ozet');
  if (lo) {
    const t = T.teklif;
    const p = [];
    if (Number(t.sevkiyat_gideri_usd)) p.push(`sevkiyat ${usd(t.sevkiyat_gideri_usd, 0)}`);
    if (Number(t.navlun_yansitilan)) p.push(`navlun ${usd(t.navlun_yansitilan, 0)}`);
    if (Number(t.banka_orani) || Number(t.komisyon_orani)) {
      p.push(`kesinti ${yuzde(Number(t.banka_orani) + Number(t.komisyon_orani), 1)}`);
    }
    if (Number(t.vade_gun)) p.push(`${t.vade_gun} gün vade`);
    lo.textContent = p.length ? p.join(' · ') : 'tanımlı gider yok';
  }

  const kb = document.getElementById('dg-kaydet');
  if (kb) { kb.textContent = kaydetGerekli ? '● Kaydet' : 'Kaydet'; kb.disabled = false; }
}

function akisCiz() {
  const t = T.teklif;
  const sira = ['Taslak', 'Gönderildi', 'Revize', 'Onaylandı', 'Kısmi Sevk', 'Sevk Edildi', 'Tahsil Edildi', 'Kapandı'];
  const simdi = sira.indexOf(t.durum);
  const kayip = t.durum === 'Kaybedildi';
  document.getElementById('akis').innerHTML = `
    <div class="akis">
      ${sira.map((d, i) => `
        ${i ? '<span class="akis-ok">›</span>' : ''}
        <button class="akis-adim ${!kayip && i < simdi ? 'tamam' : ''} ${!kayip && i === simdi ? 'simdi' : ''}"
                ${['Kısmi Sevk', 'Sevk Edildi'].includes(d)
                  ? 'disabled title="Bu durum sevkiyattan otomatik gelir" style="cursor:default;opacity:.75"'
                  : bagliKopya() && !['Tahsil Edildi', 'Kapandı'].includes(d)
                    ? 'disabled title="Bu durum şirket teklifinden gelir" style="cursor:default;opacity:.75"'
                    : `data-durum="${d}"`}>${d}</button>`).join('')}
      <span class="akis-ok">·</span>
      <button class="akis-adim ${kayip ? 'kayip' : ''}" ${bagliKopya()
        ? 'disabled title="Şirket teklifinden gelir" style="cursor:default;opacity:.45"' : 'data-durum="Kaybedildi"'}
              style="${kayip ? '' : 'opacity:.55'}">Kaybedildi</button>
      ${bagliKopya() ? '<span style="margin-left:10px;font-size:11.5px;color:var(--metin-3)">durum şirket teklifinden gelir; burada yalnız Tahsil Edildi ve Kapandı işaretlenir</span>' : ''}
      ${t.kayip_nedeni ? `<span style="margin-left:10px;font-size:12px;color:var(--kirmizi)">${kacis(t.kayip_nedeni)}</span>` : ''}
      ${t.kapanis_notu && ['Tahsil Edildi', 'Kapandı'].includes(t.durum)
        ? `<span style="margin-left:10px;font-size:12px;color:var(--amber)" title="Bakiye açıkken kapatıldı">${kacis(t.kapanis_notu)}</span>` : ''}
    </div>`;
  document.querySelectorAll('[data-durum]').forEach((b) => {
    b.onclick = () => durumDegistir(b.dataset.durum);
  });
}

/**
 * Para birimini değiştirir (USD ⇄ EUR). ürün kararı: fiyatlar TL
 * maliyetten yeni kurla yeniden hesaplanır; kilitli satırlar marjını korur;
 * navlun ve elle maliyet gibi tutarlar pariteyle çevrilir.
 */
async function paraBirimiPenceresi() {
  const t = T.teklif;
  const eski = t.para_birimi || 'USD';
  const yeni = eski === 'EUR' ? 'USD' : 'EUR';
  if (kaydetGerekli) await kaydet({ sessiz: true });
  let k = null;
  try { k = await api('/api/kur'); } catch { /* elle girilir */ }
  const usdK = k && k.ok ? k.kur : '';
  const eurK = k && k.ok ? k.eur : '';
  pencere({
    baslik: `${t.teklif_no} · ${eski} → ${yeni}`,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:14px"><span class="ikon">ⓘ</span>
        <div><ul style="margin:0 0 0 18px;padding:0">
          <li>Fiyatlar <b>TL maliyetten yeni kurla</b> yeniden hesaplanır; marjlar aynı kalır.</li>
          <li>Elle kilitlenmiş fiyatlar da kendi marjlarını koruyarak yeniden hesaplanır.</li>
          <li>Navlun, sevkiyat gideri ve elle maliyet tutarları pariteyle çevrilir.</li>
          ${T.araci_kopya_id || araci() ? '<li>Aracı kopyası da birlikte çevrilir.</li>' : ''}
          <li>Birim fiyatlar kuruşa yuvarlanır. Teklif müşteriye gittiyse yeni belgeyi yeniden gönderin.</li>
        </ul></div></div>
      <div class="izgara iz-2">
        <div class="alan"><label>USD kuru (₺, TCMB −0,20)</label><input id="pb-usd" type="number" step="0.0001" value="${usdK}"></div>
        <div class="alan"><label>EUR kuru (₺, TCMB −0,20)</label><input id="pb-eur" type="number" step="0.0001" value="${eurK}"></div>
      </div>
      <div class="yardim" style="margin-top:6px">${k && k.ok ? `TCMB ${kacis(k.tarih)} · 1 EUR = ${sayi(k.parite, 4)} USD` : 'TCMB kuru alınamadı; kurları elle girin.'}</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: `${yeni}'ya çevir`, sinif: 'dg-ana', tik: async () => {
        const ku = Number(document.getElementById('pb-usd').value);
        const ke = Number(document.getElementById('pb-eur').value);
        if (!(ku > 0) || !(ke > 0)) { bildir('İki kuru da girin', 'hata'); return false; }
        const onceki = rayToplami();
        try {
          T = await api(`/api/teklif/${t.id}/para-birimi`, { govde: {
            para_birimi: yeni,
            ...(k && k.ok && ku === k.kur && ke === k.eur ? {} : { kur_usd: ku, kur_eur: ke }) } });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        kaydetGerekli = false;
        ciz(document.getElementById('sayfa'));
        bildir(`${t.teklif_no} artık ${yeni}: ${para(onceki, eski)} → ${para(rayToplami(), yeni)}`, 'basari');
      } },
    ],
  });
}
const rayToplami = () => { try { return hesapCanli().hesap.toplam.genelToplamUSD; } catch { return 0; } };

/** Açık bakiyeyle Tahsil Edildi / Kapandı: gerekçe istenir ve kayda yazılır. */
function bakiyeliKapanisPenceresi(d, b) {
  pencere({
    baslik: `${d} · bakiye açık`,
    govde: `
      <div class="uyari-serit dikkat" style="margin-bottom:14px"><span class="ikon">⚠</span>
        <div>Bu teklifte <b>${usd(b.bakiye)}</b> tahsil edilmemiş görünüyor.
        Tahsilat eksik girildiyse önce tahsilatı girin. Bilerek kapatıyorsanız
        (indirim, banka kesintisi, mahsup gibi) nedenini yazın; teklifte ve geçmişte görünür.</div></div>
      <div class="alan"><label>Gerekçe</label>
        <textarea id="kap-gerekce" rows="3" placeholder="Örnek: 600 $ müşteriye indirim yapıldı, ödeme alınmayacak"></textarea></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: `Gerekçeyle ${d}`, sinif: 'dg-ana', tik: async () => {
        const g = document.getElementById('kap-gerekce').value.trim();
        if (!g) { bildir('Gerekçe yazın', 'hata'); return false; }
        try {
          T = await api(`/api/teklif/${T.teklif.id}/durum`, { govde: { durum: d, kapanis_gerekcesi: g } });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        bildir('Durum: ' + d, 'basari');
        ciz(document.getElementById('sayfa'));
      } },
    ],
  });
}

/** Teklifi silme onayı: numara yazılır. Silinen teklif listeden geri alınabilir. */
function teklifSilPenceresi() {
  const t = T.teklif;
  if (T.silme_engeli) { bildir(T.silme_engeli, 'hata'); return; }
  const kopyaNotu = durum.kullanici.rol === 'ARACI' && !araci() && T.araci_kopya_id
    ? '<li>Bu teklifin <b>aracı kopyası da</b> silinir.</li>' : '';
  pencere({
    baslik: 'Teklifi sil · ' + t.teklif_no,
    govde: `
      <div class="uyari-serit dikkat" style="margin-bottom:14px"><span class="ikon">⚠</span>
        <div>Teklif listeden kalkar.
          <ul style="margin:6px 0 0 18px;padding:0">
            <li>Satırlar, takip notları ve hareket geçmişi de silinir.</li>${kopyaNotu}
            <li>Teklifler ekranında <b>Silinenler</b> işaretlenerek aynı haliyle geri alınabilir.</li>
            <li>Bu numara yeni teklife verilmez.</li>
          </ul></div></div>
      <div class="alan"><label>Onaylamak için teklif numarasını yazın: <b class="mono">${kacis(t.teklif_no)}</b></label>
        <input id="sil-no" autocomplete="off" placeholder="${kacis(t.teklif_no)}"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Teklifi sil', sinif: 'dg-tehlike', tik: async () => {
        const no = document.getElementById('sil-no').value.trim();
        if (no !== t.teklif_no) { bildir('Teklif numarası eşleşmiyor', 'hata'); return false; }
        try {
          await api(`/api/teklif/${t.id}?onay_no=${encodeURIComponent(no)}`, { method: 'DELETE' });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        kaydetGerekli = false;
        bildir(`${t.teklif_no} silindi · Silinenler listesinden geri alınabilir`, 'basari');
        git('teklif');
      } },
    ],
  });
}

async function durumDegistir(d) {
  if (d === T.teklif.durum) return;
  if (kaydetGerekli) await kaydet({ sessiz: true });
  if (d === 'Kaybedildi') {
    pencere({
      baslik: 'Kayıp nedeni',
      govde: `<div class="alan"><label>Neden kaybedildi?</label>
        <textarea id="kn" rows="3" placeholder="Fiyat, termin, rakip, tescil…"></textarea>
        <span class="yardim">Kayıp nedeni zorunludur; raporlamada kullanılır.</span></div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Kaybedildi olarak işaretle', sinif: 'dg-tehlike', tik: async () => {
          const n = document.getElementById('kn').value.trim();
          if (!n) { bildir('Kayıp nedeni zorunlu', 'hata'); return false; }
          T = await api(`/api/teklif/${T.teklif.id}/durum`, { govde: { durum: d, kayip_nedeni: n } });
          bildir('Durum güncellendi'); ciz(document.getElementById('sayfa'));
        } },
      ],
    });
    return;
  }
  let kanal = null;
  if (d === 'Gönderildi') {
    kanal = await gonderimKanaliSor();
    if (kanal === null) return;
  }
  await durumGonder(d, kanal ? { kanal } : {});
}

async function durumGonder(d, ek) {
  try {
    T = await api(`/api/teklif/${T.teklif.id}/durum`, { govde: { durum: d, ...ek } });
  } catch (e) {
    let b = null;
    try { b = JSON.parse(e.message); } catch { /* değil */ }
    if (b && b.kod === 'BAKIYE_ACIK') { bakiyeliKapanisPenceresi(d, b); return; }
    if (b && b.kod === 'PIYASADA_YOK') { piyasadaYokPenceresi(d, b, ek); return; }
    bildir(e.message, 'hata');
    return;
  }
  bildir(d === 'Gönderildi' ? 'Gönderildi · hatırlatmalar 3, 7 ve 11. günde açılışta çıkar' : 'Durum: ' + d, 'basari');
  ciz(document.getElementById('sayfa'));
}

/** Piyasada olmayan ürün: listele, düzeltmeye dön ya da bilerek devam et. */
function piyasadaYokPenceresi(d, b, ek) {
  pencere({
    baslik: 'Piyasada olmayan ürün',
    govde: `<div class="yardim" style="margin-bottom:8px">Katalogda <b>piyasada yok</b> görünen ürün var.
        Türkiye'de üretilmiyor ya da satılmıyor olabilir; tedarik edilemeyebilir.</div>
      <ul style="margin:0 0 8px 18px">${b.urunler.map((u) => `<li>${kacis(u)}</li>`).join('')}</ul>
      <div class="yardim">Piyasadaki muadili seçmek için satırı değiştirin. Ürünü yurt dışından alacaksanız
        satıra yurt dışı fiyatı bağlayın; o satır bu uyarıya takılmaz.</div>`,
    dugmeler: [
      { ad: 'Vazgeç, düzelteyim', sinif: 'dg-hayalet' },
      { ad: `Yine de "${d}"`, sinif: 'dg-tehlike', tik: () => durumGonder(d, { ...ek, piyasada_yok_onay: true }) },
    ],
  });
}

function farkKartiCiz(fark) {
  const el = document.getElementById('fark-kart');
  if (!el) return;
  el.innerHTML = `
  <div class="kart" style="border-color:rgba(180,83,9,.3)">
    <div class="kart-bas" style="background:linear-gradient(90deg,#FFFBF5,#fff)">
      <h2 style="color:var(--amber)">Satır bazında fark</h2>
      <span class="katman-rozet araci" style="font-size:10px">şirket kullanıcısı bunu görmez</span>
    </div>
    <div class="kart-govde sıkı"><div class="tablo-sar"><table class="t">
      <thead><tr>
        <th style="min-width:200px">Ürün</th><th class="sag">Adet</th>
        <th class="sag">Şirket maliyeti</th><th class="sag">Şirket fiyatı</th><th class="sag">Şirket marjı</th>
        <th class="sag araci-sut">Aracı fiyatı</th><th class="sag araci-sut">Birim fark</th>
        <th class="sag araci-sut">Satır farkı</th><th class="sag araci-sut">Zam %</th>
      </tr></thead>
      <tbody>${fark.satirlar.map((s, i) => `
        <tr>
          <td>${kacis(T.satirlar[i]?.urun_adi || '—')}</td>
          <td class="sag sayi">${sayi(s.adet)}</td>
          <td class="sag sayi" style="color:var(--metin-3)">${usd(s.sirketMaliyetUSD, 3)}</td>
          <td class="sag sayi">${usd(s.sirketFiyatUSD)}</td>
          <td class="sag sayi ${marjSinifi(s.sirketMarjYuzde)}">${yuzde(s.sirketMarjYuzde)}</td>
          <td class="sag sayi araci-sut kalin">${usd(s.araciFiyatUSD)}</td>
          <td class="sag sayi araci-sut">${usd(s.birimFarkUSD)}</td>
          <td class="sag sayi araci-sut kalin" style="color:var(--amber)">${usd(s.satirFarkUSD)}</td>
          <td class="sag sayi araci-sut">${yuzde(s.musteriyeOranYuzde)}</td>
        </tr>`).join('')}</tbody>
    </table></div></div>
  </div>`;
}

function tahsilatCiz(h) {
  const el = document.getElementById('tahsilat-liste');
  if (!T.tahsilatlar.length) {
    el.innerHTML = `<div class="bos" style="padding:32px"><div class="baslik">Tahsilat kaydı yok</div>
      <div class="aciklama">Bu ${araci() ? 'aracı' : 'şirket'} hesabına gelen ödemeler burada tutulur.
      Ödeme birden fazla proformayı kapatıyorsa tahsilat panelinden girin.</div></div>`;
    return;
  }
  const toplam = T.tahsilatlar.reduce((a, x) => a + Number(x.tutar), 0);
  el.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr><th>Tarih</th><th>Yöntem</th><th>Referans</th><th>Açıklama</th>
      <th class="sag">Bu proformaya</th><th class="sag">Ödemenin tamamı</th><th style="width:34px"></th></tr></thead>
    <tbody>${T.tahsilatlar.map((x) => `
      <tr>
        <td style="white-space:nowrap">${tarih(x.tarih)}</td>
        <td>${kacis(x.yontem || '—')}</td>
        <td class="mono" style="font-size:11.5px;color:var(--metin-3)">${kacis(x.referans || '—')}</td>
        <td style="color:var(--metin-2);font-size:12.5px">${kacis(x.aciklama || '')}</td>
        <td class="sag sayi kalin" style="color:var(--yesil)">${usd(x.tutar)}</td>
        <td class="sag sayi" style="color:var(--metin-3)">${usd(x.toplam_tahsilat)}
          ${x.proforma_sayisi > 1 ? `<div><span class="etiket et-mavi" style="font-size:9.5px;padding:1px 6px"
            title="Bu ödeme birden fazla proformaya dağıtıldı">${x.proforma_sayisi} proforma</span></div>` : ''}</td>
        <td class="orta"><button data-tsil="${x.id}" style="color:var(--kirmizi);opacity:.5">✕</button></td>
      </tr>`).join('')}</tbody>
    <tfoot><tr style="background:var(--yuzey-2);font-weight:620">
      <td colspan="4" style="padding:11px 12px">Bu proformaya tahsil edilen
        <button class="dg dg-hayalet dg-k" id="dg-dagitim-geri" style="margin-left:8px;font-weight:500"
          title="Bu proformaya bağlanan tutarları çözer, ödemeler cari hesaba döner">geri al</button></td>
      <td class="sag sayi" style="color:var(--yesil)">${usd(toplam)}</td><td colspan="2"></td></tr>
      <tr style="background:var(--yuzey-2)">
      <td colspan="4" style="padding:11px 12px;color:var(--metin-2)">Kalan bakiye</td>
      <td class="sag sayi kalin" style="color:${h.toplam.genelToplamUSD - toplam > .005 ? 'var(--amber)' : 'var(--yesil)'}">
        ${usd(h.toplam.genelToplamUSD - toplam)}</td><td colspan="2"></td></tr>
    </tfoot></table></div>`;
  const geri = el.querySelector('#dg-dagitim-geri');
  if (geri) geri.onclick = async () => {
    if (!await onay('Bu proformaya bağlanan tahsilatlar çözülecek. Ödemeler silinmez, cari hesaba döner.',
      { baslik: 'Dağıtımı geri al', onayAdi: 'Geri al', tehlike: false })) return;
    const r = await api(`/api/teklif/${T.teklif.id}/dagitim`, { method: 'DELETE' });
    T = await api('/api/teklif/' + T.teklif.id);
    bildir(`${usd(r.cariyeDonen)} cari hesaba döndü`, 'basari');
    yenile();
  };

  el.querySelectorAll('[data-tsil]').forEach((b) => {
    b.onclick = async () => {
      if (!await onay('Bu ödeme kaydı tümüyle silinecek. Başka proformalara dağıtılan payları da kalkar.')) return;
      await api('/api/tahsilat/' + b.dataset.tsil, { method: 'DELETE' });
      T = await api('/api/teklif/' + T.teklif.id);
      bildir('Tahsilat silindi'); yenile();
    };
  });
}

function sevkiyatCiz() {
  const el = document.getElementById('sevkiyat-liste');
  const ozetEl = document.getElementById('sevk-ozet');

  const siparis = T.satirlar.reduce((a, r) => a + Number(r.adet || 0) - Number(r.kapatilan || 0), 0);
  const ayrilan = T.satirlar.reduce((a, r) => a + Number(r.sevk_edilen || 0), 0);
  const sevk = T.satirlar.reduce((a, r) => a + Number(r.yolda ?? r.sevk_edilen ?? 0), 0);
  const paket = Math.max(ayrilan - sevk, 0);
  const kalan = Math.max(siparis - ayrilan, 0);
  if (ozetEl) {
    const p = [];
    if (sevk > 0) p.push(`${sayi(sevk)} / ${sayi(siparis)} yola çıktı`);
    if (paket > 0) p.push(`${sayi(paket)} paketlendi, gönderi hazırlanıyor`);
    if (kalan > 0 && ayrilan > 0) p.push(`${sayi(kalan)} kalan`);
    ozetEl.textContent = ayrilan === 0 ? 'hiç sevk edilmedi'
      : sevk >= siparis && siparis > 0 ? 'tamamı yola çıktı' : p.join(' · ');
    ozetEl.className = 'etiket ' + (ayrilan === 0 ? 'et-notr' : sevk >= siparis && siparis > 0 ? 'et-yesil' : paket > 0 ? 'et-mavi' : 'et-amber');
  }

  if (!T.sevkiyatlar.length) {
    el.innerHTML = `<div class="bos" style="padding:28px">
      <div class="baslik">Sevkiyat kaydı yok</div>
      <div class="aciklama">${bagliKopya()
        ? 'Şirket tarafı gönderi açtığında burada görünür. Gönderiyi açıp <b>Şirketten çek</b> ile kendi CI ve Packing List belgelerinizi üretirsiniz.'
        : 'Teklif onaylandıktan sonra sevkiyat oluşturun. Temin edilemeyen adetleri orada düzeltir, Commercial Invoice ve Packing List üretirsiniz.'}</div></div>`;
    return;
  }

  el.innerHTML = `<div class="tablo-sar"><table class="t">
    <thead><tr><th>Sevkiyat No</th><th>Tarih</th><th>Durum</th><th>CI No</th>
      <th class="sag">Kalem</th><th class="sag">Adet</th><th class="sag">Tutar</th>
      <th>Taşıyıcı</th><th></th></tr></thead>
    <tbody>${T.sevkiyatlar.map((s) => `
      <tr class="tiklanir" data-svid="${s.id}">
        <td class="mono kalin">${kacis(s.sevkiyat_no)}
          ${s.teklif_sayisi > 1
            ? `<div><span class="etiket et-mor" style="font-size:9.5px;padding:1px 6px;margin-top:2px"
                 title="Bu gönderi başka siparişlerin kalemlerini de taşıyor">${s.teklif_sayisi} sipariş birlikte</span></div>` : ''}</td>
        <td style="white-space:nowrap">${tarih(s.sevk_tarihi)}</td>
        <td><span class="etiket ${s.durum === 'Teslim Edildi' ? 'et-yesil' : s.durum === 'İptal' ? 'et-kirmizi' : s.durum === 'Yolda' ? 'et-mavi' : 'et-amber'}">${kacis(s.durum)}</span></td>
        <td class="mono" style="font-size:12px">${kacis(s.ci_no || '—')}</td>
        <td class="sag sayi">${s.satir_sayisi}</td>
        <td class="sag sayi">${sayi(s.adet)}</td>
        <td class="sag sayi kalin">${s.sirketten ? '<span style="color:var(--metin-3);font-weight:500" title="Aracı tutarı için gönderiyi açıp Şirketten çek">belge için aç</span>' : usd(s.tutar)}</td>
        <td style="font-size:12.5px;color:var(--metin-2)">${kacis(s.tasiyici || '—')}</td>
        <td class="sag"><button class="dg dg-hayalet dg-k">Aç →</button></td>
      </tr>`).join('')}</tbody>
  </table></div>`;

  el.querySelectorAll('[data-svid]').forEach((tr) => {
    tr.onclick = () => git('sevkiyat-detay', tr.dataset.svid);
  });

  /* Sevkiyatla kapanan eksikler: hangi gönderiyle kaç adet kapandı, yeni
     teklif açıldı mı. Açılmadıysa buradan açılabilir. */
  const kapanislar = (T.faturalama && T.faturalama.kapanislar) || [];
  if (kapanislar.length) {
    el.insertAdjacentHTML('beforeend', `
      <div style="padding:12px 16px;border-top:1px solid var(--cizgi)">
        <div style="font-size:12px;font-weight:600;color:var(--metin-2);margin-bottom:8px">Sevkiyatla kapanan eksikler</div>
        ${kapanislar.map((k) => `
          <div style="display:flex;align-items:center;gap:10px;padding:5px 0;font-size:12.5px">
            <span class="mono kalin">${kacis(k.sevkiyat_no)}</span>
            <span class="etiket et-amber">${k.kalem} kalem · ${sayi(k.adet)} adet kapandı</span>
            <div style="flex:1"></div>
            ${k.yeni_teklif_id
              ? `<button class="dg dg-hayalet dg-k" data-yeni-teklif-ac="${k.yeni_teklif_id}">Yeni teklif: ${kacis(k.yeni_teklif_no)} →</button>`
              : `<button class="dg dg-sade dg-k" data-eksik-teklif="${k.sevkiyat_id}">Eksikler için yeni teklif oluştur</button>`}
          </div>`).join('')}
      </div>`);
    el.querySelectorAll('[data-yeni-teklif-ac]').forEach((b) => {
      b.onclick = () => git('teklif-detay', b.dataset.yeniTeklifAc);
    });
    el.querySelectorAll('[data-eksik-teklif]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true; b.textContent = 'Oluşturuluyor…';
        try {
          const yt = await api(`/api/sevkiyat/${b.dataset.eksikTeklif}/eksik-teklif`, { govde: { teklif_id: T.teklif.id } });
          bildir(`Yeni teklif açıldı: ${yt.teklif.teklif_no}`, 'basari');
          git('teklif-detay', String(yt.teklif.id));
        } catch (e) { b.disabled = false; b.textContent = 'Eksikler için yeni teklif oluştur'; bildir(e.message, 'hata'); }
      };
    });
  }
}

/* ── OLAY BAĞLAMA ────────────────────────────────────────────────────── */
function bagla(kap) {
  /* Kaydet T'yi sunucu cevabıyla değiştirir ama ekranı yeniden bağlamaz; olaylar
     eski nesneye yazarsa sonraki değişiklik (ör. not) sessizce kaybolur. Her
     erişim o anki T.teklif'e gider. */
  const t = new Proxy({}, {
    get: (_, k) => T.teklif[k],
    set: (_, k, v) => { T.teklif[k] = v; return true; },
  });
  const meta = {
    'a-teklif_no': 'teklif_no', 'a-tarih': 'tarih', 'a-gecerlilik': 'gecerlilik',
    'a-hazirlayan': 'hazirlayan', 'a-onaylayan': 'onaylayan',
    'a-bill_unvan': 'bill_unvan', 'a-bill_adres': 'bill_adres', 'a-bill_yetkili': 'bill_yetkili',
    'a-bill_vergi_no': 'bill_vergi_no', 'a-ship_unvan': 'ship_unvan', 'a-ship_adres': 'ship_adres',
    'a-ship_yetkili': 'ship_yetkili', 'a-teslim_sekli': 'teslim_sekli', 'a-teslim_yeri': 'teslim_yeri',
    'a-odeme_kosulu': 'odeme_kosulu',
    'a-musteri_notlari': 'musteri_notlari', 'a-dahili_notlar': 'dahili_notlar',
  };
  for (const [id, alan] of Object.entries(meta)) {
    const el = kap.querySelector('#' + id);
    if (el) el.oninput = el.onchange = () => {
      /* Ship To, Bill To ile aynı kaldığı sürece onu izler; ayrı bir teslim
         adresi yazıldıysa ona dokunulmaz. */
      const ship = alan.startsWith('bill_') && meta['a-' + alan.replace('bill_', 'ship_')] ? alan.replace('bill_', 'ship_') : null;
      if (ship && (t[ship] || '') === (t[alan] || '')) {
        t[ship] = el.value;
        const se = kap.querySelector('#a-' + ship);
        if (se) se.value = el.value;
      }
      t[alan] = el.value; kaydetGerekli = true; isaretle();
      /* Müşteri notu bağlı teklifle ortaktır: yalnız gerçekten değiştiyse
         gönderilir, yoksa eski açık kalmış bir sekme öbür taraftaki yeni notu ezerdi. */
      if (alan === 'musteri_notlari') t._musteri_notu_degisti = true;
    };
  }
  /* Eski notu gözden geçirme: metin seçilen alanın sonuna eklenir, kutu kapanır,
     Kaydet'te sunucu kimin ne zaman gözden geçirdiğini yazar. */
  kap.querySelectorAll('[data-eski-not]').forEach((b) => {
    b.onclick = () => {
      const hedef = { dahili: 'dahili_notlar', musteri: 'musteri_notlari' }[b.dataset.eskiNot];
      if (hedef) {
        const el = kap.querySelector('#a-' + hedef);
        const eski = String(t.notlar || '').trim();
        const mevcut = String(t[hedef] || '').trim();
        /* Ortak müşteri notunda aynı eski metin öbür taraftan zaten taşınmışsa
           ikinci kez eklenmez */
        const yeni = mevcut.includes(eski) ? mevcut : [mevcut, eski].filter(Boolean).join('\n');
        t[hedef] = yeni;
        if (el) el.value = yeni;
        if (hedef === 'musteri_notlari') t._musteri_notu_degisti = true;
      }
      t._eski_not_incelendi = true;
      const kutu = kap.querySelector('#eski-not');
      if (kutu) kutu.innerHTML = `<div class="yardim">Eski not ${hedef === 'musteri_notlari' ? 'müşteri notuna' : hedef ? 'dahili nota' : 'taşınmadan'} işlendi. Kalıcı olması için Kaydet'e basın.</div>`;
      kaydetGerekli = true; isaretle();
    };
  });
  const sayisal = {
    'a-kur_snapshot': 'kur_snapshot', 'a-marj_esigi': 'marj_esigi_uyari',
    'a-navlun_yansitilan': 'navlun_yansitilan', 'a-navlun_gercek': 'navlun_gercek',
    'a-data_logger_yansitilan': 'data_logger_yansitilan', 'a-data_logger_gercek': 'data_logger_gercek',
    'a-soguk_kutu_yansitilan': 'soguk_kutu_yansitilan', 'a-soguk_kutu_gercek': 'soguk_kutu_gercek',
    'a-sevkiyat_gideri': 'sevkiyat_gideri_usd', 'a-banka_orani': 'banka_orani',
    'a-komisyon_orani': 'komisyon_orani', 'a-vade_gun': 'vade_gun', 'a-yillik_faiz': 'yillik_faiz',
  };
  for (const [id, alan] of Object.entries(sayisal)) {
    const el = kap.querySelector('#' + id);
    if (el) el.oninput = () => { t[alan] = Number(el.value) || 0; kaydetGerekli = true; yenile(); };
  }
  const dg = kap.querySelector('#a-dagitim');
  if (dg) dg.onchange = () => { t.dagitim_anahtari = dg.value; kaydetGerekli = true; yenile(); };
  const bg = kap.querySelector('#a-banka_goster');
  if (bg) bg.onchange = () => { t.banka_goster = bg.checked ? 1 : 0; kaydetGerekli = true; isaretle(); };

  // Marj ↔ markup çift yönlü
  const gm = kap.querySelector('#a-global_marj'), gmk = kap.querySelector('#g-markup');
  /* Yüzde soyut kalıyor. 100 dolarlık maliyet üzerinden para olarak ne olduğu
     yazılır; marj ile markup arasındaki fark böyle somutlaşıyor. */
  const ornekYaz = () => {
    const el = kap.querySelector('#marj-ornek');
    if (!el) return;
    const m = Number(gm.value) || 0;
    if (m <= 0 || m >= 100) { el.textContent = ''; return; }
    const fiyat = 100 / (1 - m / 100);
    el.textContent = `${usd(100, 0)} maliyet → ${usd(fiyat)} satış · ${usd(fiyat - 100)} kâr`
      + ` · koyduğunuz paraya göre ${yuzde(marjdanMarkup(m), 2)}`;
  };
  ornekYaz();
  gm.oninput = () => { t.global_marj_yuzde = Number(gm.value) || 0; gmk.value = marjdanMarkup(t.global_marj_yuzde).toFixed(1); ornekYaz(); kaydetGerekli = true; };
  gmk.oninput = () => { const m = markuptanMarj(Number(gmk.value) || 0); t.global_marj_yuzde = m; gm.value = m.toFixed(1); ornekYaz(); kaydetGerekli = true; };

  const marjUygula = (hepsine) => {
    let n = 0, korunan = 0;
    T.satirlar.forEach((r) => {
      if (r.kilitli) { korunan++; return; }
      if (!hepsine && r.ozel_marj) { korunan++; return; }
      r.marj_yuzde = t.global_marj_yuzde;
      r.ozel_marj = 0;
      n++;
    });
    kaydetGerekli = true; yenile();
    return { n, korunan };
  };

  kap.querySelector('#dg-marj-uygula').onclick = () => {
    const ozelSayisi = T.satirlar.filter((r) => r.ozel_marj && !r.kilitli).length;
    const kilitliSayisi = T.satirlar.filter((r) => r.kilitli).length;
    const { n } = marjUygula(false);
    const oran = `%${Number(t.global_marj_yuzde).toFixed(1)}`;

    if (!ozelSayisi) {
      bildir(`${n} satıra ${oran} marj uygulandı.` +
        (kilitliSayisi ? ` ${kilitliSayisi} kilitli satır korundu.` : ''), 'basari');
      return;
    }
    // Kendi marjını taşıyan satırlar var: sessizce ezme, sor.
    pencere({
      baslik: 'Kendi marjını taşıyan satırlar var',
      govde: `
        <p style="font-size:14px;line-height:1.65;color:var(--metin-2)">
          ${n} satıra <b style="color:var(--metin)">${oran}</b> marj uygulandı.
          <b style="color:var(--metin)">${ozelSayisi} satır</b> elle girdiğiniz kendi marjını koruyor${
            kilitliSayisi ? `, ${kilitliSayisi} satır da fiyat kilidi nedeniyle atlandı` : ''}.
        </p>
        <div class="uyari-serit bilgi" style="margin-top:14px;font-size:12.5px">
          <span class="ikon">●</span>
          <div>Kendi marjını taşıyan satırlar marj hücresinde nokta ile işaretlidir.
          Tek tek genel marja döndürmek için o noktaya tıklayabilirsiniz.</div>
        </div>`,
      dugmeler: [
        { ad: 'Böyle kalsın', sinif: 'dg-sade' },
        { ad: `${ozelSayisi} satırı da ${oran} yap`, sinif: 'dg-tehlike', tik: () => {
          const s2 = marjUygula(true);
          bildir(`Tüm satırlara ${oran} marj uygulandı${s2.korunan ? `, ${s2.korunan} kilitli satır korundu` : ''}.`, 'basari');
        } },
      ],
    });
  };

  const tcmb = kap.querySelector('#dg-tcmb');
  if (tcmb) tcmb.onclick = async () => {
    tcmb.disabled = true; tcmb.textContent = '…';
    const r = await api('/api/kur');
    tcmb.disabled = false; tcmb.textContent = 'TCMB';
    if (!r.ok) { bildir('TCMB kuru alınamadı: ' + r.hata, 'hata'); return; }
    const eur = (t.para_birimi || 'USD') === 'EUR';
    if (eur && !r.eur) { bildir('TCMB EUR kuru alınamadı', 'hata'); return; }
    const k = eur ? r.eur : r.kur;
    t.kur_snapshot = k; t.kur_kaynagi = `TCMB ${r.tarih} −0,20`;
    if (eur && r.parite) t.usd_paritesi = r.parite;
    kap.querySelector('#a-kur_snapshot').value = k;
    kaydetGerekli = true; yenile();
    bildir(`Kur: ${k} ₺/${sembol()} (TCMB ${eur ? r.tcmb_eur : r.tcmb_kur} −0,20, ${r.tarih})`, 'basari');
  };

  const pbB = kap.querySelector('#dg-pb');
  if (pbB) pbB.onclick = () => paraBirimiPenceresi();

  kap.querySelector('#sirket-secici').querySelectorAll('[data-sid]').forEach((b) => {
    b.onclick = () => {
      t.sirket_id = Number(b.dataset.sid);
      kaydetGerekli = true;
      const sr = sirketBul(t.sirket_id);
      vurguAta(sr?.renk);
      bildir(`Proforma ${sr.ticari_ad} adına kesilecek`);
      ciz(document.getElementById('sayfa'));
    };
  });

  kap.querySelector('#dg-kopyala-adres').onclick = () => {
    t.ship_unvan = t.bill_unvan; t.ship_adres = t.bill_adres; t.ship_yetkili = t.bill_yetkili;
    kap.querySelector('#a-ship_unvan').value = t.ship_unvan || '';
    kap.querySelector('#a-ship_adres').value = t.ship_adres || '';
    kap.querySelector('#a-ship_yetkili').value = t.ship_yetkili || '';
    kaydetGerekli = true; isaretle();
  };

  kap.querySelector('#dg-musteri-sec').onclick = musteriSecici;
  musteriOnerisiBagla(kap);
  kap.querySelector('#dg-musteri-yeni').onclick = async () => {
    const m = await musteriFormu();
    if (m) musteriUygula(m);
  };

  const bosSatirDugme = kap.querySelector('#dg-bos-satir');
  if (bosSatirDugme) bosSatirDugme.onclick = () => {
    T.satirlar.push(bosSatir(t.global_marj_yuzde));
    kaydetGerekli = true; yenile();
  };

  const topluDugme = kap.querySelector('#dg-toplu');
  if (topluDugme) topluDugme.onclick = () => {
    if (araci()) {
      bildir('Aracı kopyasına satır eklenmez; kalemler şirket teklifinden gelir.', 'hata');
      return;
    }
    topluEklePenceresi(
      { kdvOrani: t.kdv_orani_snapshot, araciOrani: t.araci_orani_snapshot,
        kur: t.kur_snapshot, marj: t.global_marj_yuzde },
      (secilenler) => {
        secilenler.forEach(({ urun: u, adet, hedefFiyat }) => {
          const satir = {
            ...bosSatir(t.global_marj_yuzde),
            urun_id: u.id, barkod: u.barkod, urun_adi: u.ad,
            firma: kisaMarka(u.firma), mensei: menseiEN(u.mensei), etken_madde: u.etken_madde,
            depocu_fiyati_tl: u.depocu_fiyati_tl,
            indirimli_depocu_fiyati_tl: u.indirimli_depocu_fiyati_tl,
            iskonto_uygulandi: u.indirimli_depocu_fiyati_tl ? 1 : 0,
            adet: Number(adet) || 1,
            piyasa_yok: u.piyasa_durumu === 'PİYASADA YOK',
          };
          // Müşterinin hedef fiyatı verildiyse satır kilitlenir ve marj geri hesaplanır
          if (hedefFiyat != null && hedefFiyat > 0) {
            satir.elle_fiyat_usd = hedefFiyat;
            satir.kilitli = 1;
          }
          T.satirlar.push(satir);
        });
        kaydetGerekli = true;
        yenile();
        const yok = secilenler.filter(({ urun: u }) => u.piyasa_durumu === 'PİYASADA YOK').map(({ urun: u }) => u.ad);
        if (yok.length) bildir(`Piyasada yok: ${yok.join(', ')}. Satırlar kırmızı işaretlendi.`, 'hata');
        else bildir(`${secilenler.length} kalem eklendi`, 'basari');
      },
    );
  };

  urunAramaBagla(kap);
  kontrolBagla(kap);
  /* Şirkete bağlı aracı kopyasında kimlik, müşteri ve koşullar şirketten
     gelir; kutular görünür ama değiştirilemez. Aracının elinde marj, fiyat
     ve kendi navlunu kalır. */
  if (bagliKopya()) {
    // Banka bilgisini basıp basmamak aracının kendi belgesinin kararıdır; kilitlenmez
    kap.querySelectorAll('[data-sirketten] input, [data-sirketten] select, [data-sirketten] textarea, [data-sirketten] button')
      .forEach((el) => {
        /* Notlar aracının elindedir: müşteri notu şirketle ortak, dahili not kendisinin */
        if (['a-banka_goster', 'a-musteri_notlari', 'a-dahili_notlar'].includes(el.id) || el.dataset.eskiNot) return;
        el.disabled = true; el.title = 'Şirket teklifinden gelir';
      });
    kap.querySelectorAll('[data-sirketten] .kart-bas').forEach((b) => {
      if (!b.querySelector('.sirketten-etiket')) b.insertAdjacentHTML('beforeend',
        '<span class="etiket et-amber sirketten-etiket" style="margin-left:auto">şirketten gelir</span>');
    });
  }

  kap.querySelector('#dg-kaydet').onclick = () => kaydet();
  const silB = kap.querySelector('#dg-sil');
  if (silB) silB.onclick = () => teklifSilPenceresi();
  const cogB = kap.querySelector('#dg-cogalt');
  if (cogB) cogB.onclick = () => teklifKopyalaPenceresi();

  const ekB = kap.querySelector('#dg-ekadet');
  if (ekB) ekB.onclick = () => ekAdetPenceresi(kap);
  const etB = kap.querySelector('#dg-ektalep');
  if (etB) etB.onclick = () => talepAcPenceresi(T);
  const gcB = kap.querySelector('#dg-gecmis');
  if (gcB) gcB.onclick = () => proformaGecmisiPenceresi();

  kap.querySelector('#dg-pdf').onclick = async () => {
    if (kaydetGerekli) await kaydet({ sessiz: true });
    const { hesap } = hesapCanli();
    pdfUret(T, hesap, sirketBul(t.sirket_id));
  };
  kap.querySelector('#dg-excel').onclick = async () => {
    if (kaydetGerekli) await kaydet({ sessiz: true });
    const { hesap, fark } = hesapCanli();
    excelUret(T, hesap, sirketBul(t.sirket_id), fark, { detayli: true });
  };
  /* Müşteri dosyası ayrı üretilir: maliyet sayfası hiç oluşturulmaz.
     Tek dosyada iki sayfa olsaydı gönderirken ikincisi de giderdi. */
  kap.querySelector('#dg-excel-m').onclick = async () => {
    if (kaydetGerekli) await kaydet({ sessiz: true });
    const { hesap } = hesapCanli();
    excelUret(T, hesap, sirketBul(t.sirket_id), null, { detayli: false });
  };

  const kop = kap.querySelector('#dg-kopya');
  if (kop) kop.onclick = async () => {
    if (T.araci_kopya_id) return git('teklif-detay', String(T.araci_kopya_id));
    if (kaydetGerekli) await kaydet({ sessiz: true });
    pencere({
      baslik: 'Aracı kopyası oluştur',
      govde: `
        <div class="uyari-serit dikkat" style="margin-bottom:16px"><span class="ikon">◇</span>
          <div>Şirket teklifinin birebir kopyası oluşturulur ve maliyet tabanı olarak <b>şirketin satış fiyatı</b> alınır.
          Ekleyeceğiniz marj, müşterinin ödeyeceği tutarı yükseltir. Bu kopyayı yalnızca siz görürsünüz.</div></div>
        <div class="alan"><label>Aracı marjı (%)</label>
          <input id="am" type="number" step="0.5" value="${Number(T.araci_varsayilan_marj ?? 10)}">
          <span class="yardim">Sonradan satır satır değiştirebilirsiniz.</span></div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Kopyayı oluştur', sinif: 'dg-ana', tik: async () => {
          const marj = Number(document.getElementById('am').value) || 10;
          const yeni = await api(`/api/teklif/${T.teklif.id}/araci-kopya`, { govde: { marj_yuzde: marj } });
          bildir('Aracı kopyası oluşturuldu: ' + yeni.teklif.teklif_no, 'basari');
          git('teklif-detay', String(yeni.teklif.id));
        } },
      ],
    });
  };

  const kyn = kap.querySelector('#dg-kaynak');
  if (kyn) kyn.onclick = () => git('teklif-detay', String(T.kaynak.teklif.id));

  const skop = kap.querySelector('#dg-sirkete');
  if (skop) skop.onclick = async () => {
    if (kaydetGerekli) await kaydet({ sessiz: true });
    pencere({
      baslik: 'Şirkete kopyala',
      govde: `
        <div class="uyari-serit bilgi" style="margin-bottom:16px"><span class="ikon">◈</span>
          <div>Bu kaydın kalemleri şirket tarafına aktarılır ve orada yeni bir proforma açılır.
          Ardından bu aracı kaydı o proformaya bağlanır: maliyet tabanınız artık
          <b>şirketin satış fiyatı</b> olur, kendi marjınız onun üzerine biner.</div></div>
        <div class="alan"><label>Şirketin marjı (%)</label>
          <input id="sm" type="number" step="0.5" value="${Number(durum.parametre.global_marj_yuzde ?? 20)}">
          <span class="yardim">Şirket tarafında sonradan değiştirilebilir.</span></div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Şirket proforması oluştur', sinif: 'dg-ana', tik: async () => {
          const m = Number(document.getElementById('sm').value) || 20;
          const yeni = await api(`/api/teklif/${T.teklif.id}/sirket-kopya`, { govde: { marj_yuzde: m } });
          bildir('Şirket proforması oluşturuldu: ' + yeni.teklif.teklif_no, 'basari');
          git('teklif-detay', String(yeni.teklif.id));
        } },
      ],
    });
  };

  kap.querySelector('#dg-tahsilat-ekle').onclick = async () => {
    if (kaydetGerekli) await kaydet({ sessiz: true });
    if (!T.teklif.musteri_id) { bildir('Önce müşteri seçin', 'hata'); return; }
    tahsilatPenceresi(
      { musteri_id: T.teklif.musteri_id },
      async () => { T = await api('/api/teklif/' + T.teklif.id); yenile(); },
      T.teklif.katman,
    );
  };
  kap.querySelector('#dg-tahsilat-panel').onclick = () => git('tahsilat');
  kap.querySelector('#dg-cariden').onclick = caridenKapat;
  cariDurumunuTazele();
  const svEkle = kap.querySelector('#dg-sevkiyat-ekle');
  if (svEkle) svEkle.onclick = sevkiyatFormu;
}

function isaretle() {
  kaydetGerekli = true;
  const kb = document.getElementById('dg-kaydet');
  if (kb) kb.textContent = '● Kaydet';
}

const bosSatir = (marj) => ({
  urun_id: null, barkod: null, urun_adi: '', firma: '', mensei: '', etken_madde: '',
  depocu_fiyati_tl: 0, indirimli_depocu_fiyati_tl: null, iskonto_uygulandi: 0,
  sabit_cekirdek_usd: null, adet: 1, birim_degisken_gider_usd: 0,
  marj_yuzde: Number(marj) || 20, ozel_marj: 0, elle_fiyat_usd: null, kilitli: 0,
  elle_maliyet_usd: null,
});

/* ── ÜRÜN ARAMA ──────────────────────────────────────────────────────── */
function urunAramaBagla(kap) {
  const giris = kap.querySelector('#urun-ara');
  const sonuc = kap.querySelector('#urun-sonuc');
  if (!giris) return;   // şirkete bağlı aracı kopyasında arama kutusu yok
  let secim = -1, veri = [];
  /* Liste tıkladıkça ekler ve açık kalır: aynı ürünün birkaç formu tek
     aramada seçilir. Yurt dışı eklenenler sonra tek pencerede fiyatlanır. */
  const eklenen = new Map();     // sonuç anahtarı -> adet
  let ydBekleyen = [];           // fiyat bekleyen yurt dışı satır nesneleri
  const ydYetki = () => durum.kullanici.rol === 'SIRKET' && !araci();
  const anahtar = (u) => u.barkod || u.ad;

  const kapat = () => {
    veri = []; sonuc.innerHTML = ''; giris.value = ''; eklenen.clear();
    ydBekleyen = ydBekleyen.filter((r) => T.satirlar.includes(r) && r.kaynak !== 'YD');
  };

  const ciz = () => {
    const q = giris.value.trim();
    const ydEkle = ydYetki() && q.length >= 3;
    const bekleyen = ydBekleyen.filter((r) => T.satirlar.includes(r) && r.kaynak !== 'YD');
    if (!veri.length && !ydEkle && !bekleyen.length) { sonuc.innerHTML = ''; return; }
    const isaret = (u) => eklenen.has(anahtar(u))
      ? `<span class="etiket et-yesil" style="font-size:9.5px;padding:0 5px;margin-left:4px">✓ eklendi${eklenen.get(anahtar(u)) > 1 ? ' ×' + eklenen.get(anahtar(u)) : ''}</span>` : '';
    sonuc.innerHTML = `<div class="sonuc-liste">${veri.map((u, i) => {
      if (u.yd) {
        return `<div class="sonuc-oge ${i === secim ? 'vurgulu' : ''}" data-i="${i}">
          <div class="bilgi"><div class="ad">${kacis(u.ad)}${isaret(u)}</div>
            <div class="meta">${kacis([u.firma, u.mensei, u.etken_madde].filter(Boolean).join(' · '))}</div></div>
          <div class="fiyat">${kartEtiketi(u)}</div></div>`;
      }
      const temel = u.indirimli_depocu_fiyati_tl ?? u.depocu_fiyati_tl ?? 0;
      const carpan = maliyetCarpani();
      const maliyetTL = temel * carpan;
      const usdM = maliyetTL / Number(T.teklif.kur_snapshot || 48);
      return `<div class="sonuc-oge ${i === secim ? 'vurgulu' : ''}" data-i="${i}">
        <div class="bilgi">
          <div class="ad">${kacis(u.ad)}${isaret(u)}</div>
          <div class="meta">${kacis(u.firma || '')} · ${kacis(u.mensei || '')} · ${kacis(u.etken_madde || '')}
            ${u.piyasa_durumu === 'PİYASADA YOK' ? '<span class="etiket et-kirmizi" style="font-size:9.5px;padding:0 5px;margin-left:4px">piyasada yok</span>' : ''}
            ${u.indirimli_depocu_fiyati_tl ? '<span class="etiket et-yesil" style="font-size:9.5px;padding:0 5px;margin-left:4px">iskontolu</span>' : ''}
          </div>
        </div>
        ${ydYetki() ? `<button class="dg dg-sade dg-k" data-yd-ekle="${i}" title="Türkiye bilgileriyle ekle, maliyeti yurt dışı tedarikçi fiyatından gir">yurt dışı</button>` : ''}
        <div class="fiyat" title="KDV ve aracı payı dahil">${tlYaz(maliyetTL)} ₺<br><span style="color:var(--metin-3)">≈ ${usd(usdM, 2)}</span></div>
      </div>`;
    }).join('')}${ydEkle ? `<div class="sonuc-oge" data-yd-yeni><div class="bilgi">
        <div class="ad">＋ "${kacis(q)}" yurt dışı ürün olarak ekle</div>
        <div class="meta">Türkiye kataloğunda yoksa yeni ürün kartı açılır; benzer katalog ürünü varsa bilgileri oradan dolar</div></div></div>` : ''}</div>
      <div class="sonuc-alt">
        <span>Tıkladıkça eklenir, liste açık kalır.</span>
        ${bekleyen.length ? `<button class="dg dg-ana dg-k" data-yd-toplu>Yurt dışı fiyatları gir (${bekleyen.length})</button>` : ''}
        <button class="dg dg-hayalet dg-k" data-bitti>Bitti</button>
      </div>`;
    sonuc.querySelectorAll('[data-i]').forEach((el) => {
      el.onclick = (e) => { if (!e.target.closest('[data-yd-ekle]')) urunEkle(veri[Number(el.dataset.i)]); };
    });
    sonuc.querySelectorAll('[data-yd-ekle]').forEach((b) => {
      b.onclick = () => urunEkle(veri[Number(b.dataset.ydEkle)], { yd: true });
    });
    const yeni = sonuc.querySelector('[data-yd-yeni]');
    if (yeni) yeni.onclick = () => ydUrunFormu(q, veri.filter((u) => !u.yd), (urunler) => urunler.forEach((u) => urunEkle(u)));
    const toplu = sonuc.querySelector('[data-yd-toplu]');
    if (toplu) toplu.onclick = () => { const l = bekleyen.map((r) => T.satirlar.indexOf(r)); kapat(); ydTopluFiyatPenceresi(l); };
    sonuc.querySelector('[data-bitti]').onclick = () => { kapat(); ciz(); };
  };

  giris.oninput = gecikmeli(async () => {
    const q = giris.value.trim();
    if (q.length < 2) { veri = []; ciz(); return; }
    veri = await api('/api/urun?limit=40&q=' + encodeURIComponent(q));
    secim = -1; ciz();
  }, 200);

  giris.onkeydown = (e) => {
    if (e.key === 'Escape') { kapat(); ciz(); return; }
    if (!veri.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); secim = Math.min(secim + 1, veri.length - 1); ciz(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); secim = Math.max(secim - 1, 0); ciz(); }
    else if (e.key === 'Enter' && secim >= 0) { e.preventDefault(); urunEkle(veri[secim]); }
  };

  function urunEkle(u, { yd = false } = {}) {
    const satir = {
      ...bosSatir(T.teklif.global_marj_yuzde),
      urun_id: u.yd ? null : u.id, barkod: u.barkod, urun_adi: u.ad,
      firma: kisaMarka(u.firma), mensei: menseiEN(u.mensei), etken_madde: u.etken_madde,
      depocu_fiyati_tl: u.depocu_fiyati_tl, indirimli_depocu_fiyati_tl: u.indirimli_depocu_fiyati_tl,
      iskonto_uygulandi: u.indirimli_depocu_fiyati_tl ? 1 : 0,
      piyasa_yok: !u.yd && u.piyasa_durumu === 'PİYASADA YOK',
    };
    T.satirlar.push(satir);
    // Yurt dışı ürün ya da "yurt dışı" ile eklenen katalog ürünü fiyat bekler
    // Türkiye menşeli özel ürün (ör. MoreVisc) yurt dışı fiyat beklemez; maliyeti satırda girilir
    if (((u.yd && !trOzel(u)) || yd) && ydYetki()) ydBekleyen.push(satir);
    eklenen.set(anahtar(u), (eklenen.get(anahtar(u)) || 0) + 1);
    kaydetGerekli = true;
    yenile();
    ciz();
    giris.focus();
    if (satir.piyasa_yok && !yd) bildir(`${u.ad.slice(0, 48)} piyasada yok, üretilmiyor olabilir. Satır kırmızı işaretlendi.`, 'hata');
    else bildir(u.ad.slice(0, 48) + ' eklendi');
  }
}

const TR_LAT = { 'Ç': 'C', 'Ğ': 'G', 'İ': 'I', 'Ö': 'O', 'Ş': 'S', 'Ü': 'U', 'ç': 'c', 'ğ': 'g', 'ı': 'i', 'ö': 'o', 'ş': 's', 'ü': 'u' };
const latin = (s) => String(s || '').split('').map((c) => TR_LAT[c] || c).join('');
// "bij" ile "BIJ", "nijerya" ile "NİJERYA" aynı anahtara düşer; Türkçe küçültme I'yı ı yapıyordu
const aramaAnahtari = (s) => latin(String(s || '').toLocaleLowerCase('tr-TR')).toLowerCase();
// Elle açılmış kart Türkiye menşeliyse "özel ürün"dür (katalog dışı yerli ürün), yurt dışı değil
const trOzel = (u) => ['TURKEY', 'TURKIYE', 'TR'].includes(latin(String(u.mensei || '')).toUpperCase().trim());
const kisaMarka = (s) => latin(String(s || '').trim().split(/\s+/)[0] || '');

const ULKE_EN = {
  'TURKIYE': 'TURKEY', 'ITALYA': 'ITALY', 'ALMANYA': 'GERMANY', 'FRANSA': 'FRANCE',
  'INGILTERE': 'UNITED KINGDOM', 'ABD': 'USA', 'AMERIKA': 'USA', 'YUNANISTAN': 'GREECE',
  'ISPANYA': 'SPAIN', 'PORTEKIZ': 'PORTUGAL', 'IRLANDA': 'IRELAND', 'ISVICRE': 'SWITZERLAND',
  'AVUSTURYA': 'AUSTRIA', 'BELCIKA': 'BELGIUM', 'HOLLANDA': 'NETHERLANDS', 'DANIMARKA': 'DENMARK',
  'ISVEC': 'SWEDEN', 'NORVEC': 'NORWAY', 'FINLANDIYA': 'FINLAND', 'POLONYA': 'POLAND',
  'CEKYA': 'CZECH REPUBLIC', 'MACARISTAN': 'HUNGARY', 'ROMANYA': 'ROMANIA', 'BULGARISTAN': 'BULGARIA',
  'SLOVENYA': 'SLOVENIA', 'SLOVAKYA': 'SLOVAKIA', 'HIRVATISTAN': 'CROATIA', 'RUSYA': 'RUSSIA',
  'UKRAYNA': 'UKRAINE', 'GUNEY KORE': 'SOUTH KOREA', 'JAPONYA': 'JAPAN', 'CIN': 'CHINA',
  'HINDISTAN': 'INDIA', 'ENDONEZYA': 'INDONESIA', 'TAYLAND': 'THAILAND', 'MALEZYA': 'MALAYSIA',
  'SINGAPUR': 'SINGAPORE', 'AVUSTRALYA': 'AUSTRALIA', 'KANADA': 'CANADA', 'MEKSIKA': 'MEXICO',
  'BREZILYA': 'BRAZIL', 'ARJANTIN': 'ARGENTINA', 'MISIR': 'EGYPT', 'FAS': 'MOROCCO',
  'TUNUS': 'TUNISIA', 'CEZAYIR': 'ALGERIA', 'NIJERYA': 'NIGERIA', 'GUNEY AFRIKA': 'SOUTH AFRICA',
  'IRAN': 'IRAN', 'IRAK': 'IRAQ', 'SURIYE': 'SYRIA', 'LUBNAN': 'LEBANON', 'URDUN': 'JORDAN',
  'ISRAIL': 'ISRAEL', 'SUUDI ARABISTAN': 'SAUDI ARABIA', 'KATAR': 'QATAR', 'KUVEYT': 'KUWAIT',
  'BIRLESIK ARAP EMIRLIKLERI': 'UAE', 'AZERBAYCAN': 'AZERBAIJAN', 'GURCISTAN': 'GEORGIA',
  'KAZAKISTAN': 'KAZAKHSTAN', 'OZBEKISTAN': 'UZBEKISTAN',
};
const menseiEN = (s) => { const t = latin(String(s || '')).toUpperCase().trim(); return ULKE_EN[t] || t; };

/* ── MÜŞTERİ SEÇİCİ ──────────────────────────────────────────────────── */
async function musteriSecici() {
  const hepsi = await api('/api/musteri');
  const kapat = pencere({
    baslik: 'Müşteri seç',
    genis: true,
    govde: `
      <div class="arama-sar" style="margin-bottom:12px"><input id="ms-ara" placeholder="Ünvan, ülke veya yetkili…"></div>
      <div id="ms-liste" style="max-height:400px;overflow-y:auto"></div>`,
    acilis: () => {
      const liste = document.getElementById('ms-liste');
      const ciz = (rows) => {
        liste.innerHTML = rows.length ? `<table class="t">
          <thead><tr><th>Ünvan</th><th>Ülke</th><th>Yetkili</th><th class="sag">Teklif</th></tr></thead>
          <tbody>${rows.map((m) => `<tr class="tiklanir" data-mid="${m.id}">
            <td style="font-weight:550">${kacis(m.unvan)}</td><td>${kacis(m.ulke || '—')}</td>
            <td>${kacis(m.yetkili || '—')}</td><td class="sag sayi">${m.teklif_sayisi}</td></tr>`).join('')}</tbody>
        </table>` : `<div class="bos" style="padding:32px"><div class="baslik">Müşteri bulunamadı</div></div>`;
        liste.querySelectorAll('[data-mid]').forEach((tr) => {
          tr.onclick = () => {
            musteriUygula(rows.find((x) => x.id === Number(tr.dataset.mid)));
            kapat();
          };
        });
      };
      ciz(hepsi);
      document.getElementById('ms-ara').oninput = (e) => {
        const q = aramaAnahtari(e.target.value);
        ciz(hepsi.filter((m) => aramaAnahtari(`${m.unvan} ${m.ulke || ''} ${m.yetkili || ''}`).includes(q)));
      };
    },
  });
}

/* Bill To ünvanına 3 harf yazılınca kayıtlı müşteriler öneri olarak çıkar; seçmek zorunlu değil */
function musteriOnerisiBagla(kap) {
  const giris = kap.querySelector('#a-bill_unvan');
  const kutu = kap.querySelector('#ms-oneri');
  if (!giris || !kutu || bagliKopya()) return;
  let hepsi = null, veri = [], secim = -1;
  const kucuk = aramaAnahtari;
  const ciz = () => {
    kutu.innerHTML = veri.length ? `<div class="sonuc-liste">${veri.map((m, i) => `
      <div class="sonuc-oge ${i === secim ? 'vurgulu' : ''}" data-i="${i}"><div class="bilgi">
        <div class="ad">${kacis(m.unvan)}</div>
        <div class="meta">${kacis([m.ulke, m.yetkili].filter(Boolean).join(' · '))}</div></div></div>`).join('')}</div>` : '';
    kutu.querySelectorAll('[data-i]').forEach((el) => {
      el.onmousedown = (e) => { e.preventDefault(); musteriUygula(veri[Number(el.dataset.i)]); };
    });
  };
  giris.addEventListener('input', async () => {
    const q = kucuk(giris.value.trim());
    if (q.length < 3) { veri = []; ciz(); return; }
    hepsi = hepsi || await api('/api/musteri');
    veri = hepsi.filter((m) => kucuk(`${m.unvan} ${m.ulke || ''} ${m.yetkili || ''}`).includes(q)
      && m.id !== T.teklif.musteri_id).slice(0, 8);
    secim = -1; ciz();
  });
  giris.addEventListener('keydown', (e) => {
    if (!veri.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); secim = Math.min(secim + 1, veri.length - 1); ciz(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); secim = Math.max(secim - 1, 0); ciz(); }
    else if (e.key === 'Enter' && secim >= 0) { e.preventDefault(); musteriUygula(veri[secim]); }
    else if (e.key === 'Escape') { veri = []; ciz(); }
  });
  giris.addEventListener('blur', () => { veri = []; ciz(); });
}

function musteriUygula(m) {
  if (!m) return;
  /* Aranan harfler odaktaki kutuda kalırsa yeniden çizimde kutunun change
     olayı onları geri yazar; ORN-2026-0048 "roya" diye kaydedildi. Önce bırak. */
  document.activeElement?.blur();
  const t = T.teklif;
  t.musteri_id = m.id; t.musteri_unvan = m.unvan;
  t.bill_unvan = m.unvan; t.bill_adres = m.adres; t.bill_yetkili = m.yetkili; t.bill_vergi_no = m.vergi_no;
  t.ship_unvan = m.unvan; t.ship_adres = m.adres; t.ship_yetkili = m.yetkili;
  if (m.odeme_kosulu) t.odeme_kosulu = m.odeme_kosulu;
  kaydetGerekli = true;
  bildir(m.unvan + ' seçildi', 'basari');
  ciz(document.getElementById('sayfa'));
}

/* ── CARİ HESAPTAN KAPAMA ───────────────────────────────────────────── */
/**
 * Müşterinin dağıtılmamış tahsilatı (avans) varsa düğmeyi açar.
 * Yeni para girişi değildir: var olan ödemenin boştaki kısmı bu proformaya bağlanır.
 */
async function cariDurumunuTazele() {
  const dg = document.getElementById('dg-cariden');
  const rozet = document.getElementById('cari-rozet');
  if (!dg || !T.teklif.musteri_id) return;
  try {
    const c = await api(`/api/teklif/${T.teklif.id}/cari`);
    if (c.avans > 0.005) {
      dg.classList.remove('gizli');
      rozet.classList.remove('gizli');
      rozet.textContent = `carisinde ${usd(c.avans)} açık ödeme`;
      dg.title = `${c.avanslar.length} ödemede dağıtılmamış ${usd(c.avans)} var`;
    } else {
      dg.classList.add('gizli');
      rozet.classList.add('gizli');
    }
  } catch { /* sessiz geç */ }
}

async function caridenKapat() {
  if (kaydetGerekli) await kaydet({ sessiz: true });
  const c = await api(`/api/teklif/${T.teklif.id}/cari`);
  if (!c.avans || c.avans <= 0.005) { bildir('Cari hesapta dağıtılmamış ödeme yok', 'hata'); return; }

  const { hesap } = hesapCanli();
  const odenen = T.tahsilatlar.reduce((a, x) => a + Number(x.tutar), 0);
  const kapanisFarki = T.faturalama ? Number(T.faturalama.fark) || 0 : 0;
  const bakiye = Math.round((hesap.toplam.genelToplamUSD + kapanisFarki - odenen) * 100) / 100;
  if (bakiye <= 0.005) { bildir('Bu proformanın açık bakiyesi yok', 'hata'); return; }
  const onerilen = Math.min(bakiye, c.avans);

  pencere({
    baslik: 'Cari hesaptan kapat',
    genis: true,
    govde: `
      <div class="uyari-serit bilgi" style="margin-bottom:16px;font-size:12.5px">
        <span class="ikon">⇄</span>
        <div>Yeni ödeme girmiyorsunuz. Müşterinin daha önce gönderdiği ve henüz bir proformaya
        bağlanmamış tutar bu proformaya aktarılır. Eskiden yeniye doğru kullanılır.</div>
      </div>
      <div class="izgara iz-3" style="margin-bottom:16px">
        <div class="olcum" style="padding:12px 14px">
          <div class="etiket">Proforma bakiyesi</div><div class="deger" style="font-size:19px">${usd(bakiye)}</div></div>
        <div class="olcum iyi" style="padding:12px 14px">
          <div class="etiket">Caride açık ödeme</div><div class="deger" style="font-size:19px">${usd(c.avans)}</div></div>
        <div class="alan"><label>Aktarılacak tutar ($)</label>
          <input id="ck-tutar" inputmode="decimal" value="${onerilen.toFixed(2)}"></div>
      </div>
      <div class="tablo-sar" style="max-height:34vh;overflow-y:auto"><table class="t">
        <thead><tr><th>Tarih</th><th>Yöntem</th><th>Referans</th>
          <th class="sag">Ödeme</th><th class="sag">Dağıtılmış</th><th class="sag">Kullanılabilir</th></tr></thead>
        <tbody>${c.avanslar.map((a) => `<tr>
          <td style="white-space:nowrap">${tarih(a.tarih)}</td>
          <td style="font-size:12.5px">${kacis(a.yontem || '—')}</td>
          <td class="mono" style="font-size:11.5px;color:var(--metin-3)">${kacis(a.referans || '—')}</td>
          <td class="sag sayi">${usd(a.tutar)}</td>
          <td class="sag sayi" style="color:var(--metin-3)">${usd(a.dagitilan)}</td>
          <td class="sag sayi kalin" style="color:var(--mavi)">${usd(a.bos)}</td>
        </tr>`).join('')}</tbody>
      </table></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kapamayı uygula', sinif: 'dg-ana', tik: async () => {
        const t = String(document.getElementById('ck-tutar').value).replace(',', '.');
        const v = Number(t) || 0;
        if (v <= 0) { bildir('Tutar girin', 'hata'); return false; }
        const r = await api(`/api/teklif/${T.teklif.id}/cariden-kapat`, { govde: { tutar: v } });
        bildir(`${usd(r.aktarilan)} cariden aktarıldı, kalan bakiye ${usd(r.kalan_bakiye)}`, 'basari');
        T = await api('/api/teklif/' + T.teklif.id);
        yenile();
        cariDurumunuTazele();
      } },
    ],
  });
}

/* ── SEVKİYAT FORMU ─────────────────────────────────────────────────── */
async function sevkiyatFormu() {
  if (kaydetGerekli) await kaydet({ sessiz: true });
  if (!['Onaylandı', 'Kısmi Sevk', 'Sevk Edildi', 'Revize'].includes(T.teklif.durum)) {
    const devam = await onay(
      `Teklif "${T.teklif.durum}" durumunda. Sevkiyat genelde onaylanmış siparişten oluşturulur. Yine de devam edilsin mi?`,
      { baslik: 'Teklif henüz onaylanmadı', onayAdi: 'Devam et', tehlike: false });
    if (!devam) return;
  }
  const bekleyen = await api('/api/sevk-bekleyen?teklif=' + T.teklif.id);
  const g = bekleyen[0];
  if (!g) { bildir('Teklif sevkiyat için okunamadı', 'hata'); return; }
  if (!g.satirlar.length) { bildir('Teklifte kalem yok, önce ürün ekleyin', 'hata'); return; }
  if (!g.satirlar.some((r) => r.kalan > 0)) {
    bildir('Bu siparişin sevk bekleyen kalemi kalmadı', 'hata');
    return;
  }
  // Kurallar (tedarikten öneri, eksik kapanışı, onay) ortak pencerede
  sevkiyatOlusturPenceresi({
    baslik: 'Sevkiyat oluştur · ' + T.teklif.teklif_no,
    musteriler: [{ ad: g.teklif.musteri_unvan || '(müşterisiz)', gruplar: [g] }],
  });
}

/* ── KAYDET ──────────────────────────────────────────────────────────── */
async function kaydet({ sessiz = false } = {}) {
  const kb = document.getElementById('dg-kaydet');
  if (kb) { kb.disabled = true; kb.textContent = 'Kaydediliyor…'; }

  /* try bloğunun DIŞINDA tanımlanır: sipariş kilidi devreye girdiğinde
     catch içinde aynı gövdeyi onay numarasıyla tekrar göndeririz. */
  const t = T.teklif;
  const govde = {
      teklif_no: t.teklif_no, sirket_id: t.sirket_id, musteri_id: t.musteri_id,
      tarih: t.tarih, gecerlilik: t.gecerlilik, teslim_sekli: t.teslim_sekli,
      teslim_yeri: t.teslim_yeri, odeme_kosulu: t.odeme_kosulu,
      bill_unvan: t.bill_unvan, bill_adres: t.bill_adres, bill_yetkili: t.bill_yetkili,
      bill_vergi_no: t.bill_vergi_no, ship_unvan: t.ship_unvan, ship_adres: t.ship_adres,
      ship_yetkili: t.ship_yetkili, kur_snapshot: t.kur_snapshot, kur_kaynagi: t.kur_kaynagi,
      global_marj_yuzde: t.global_marj_yuzde, marj_esigi_uyari: t.marj_esigi_uyari,
      sevkiyat_gideri_usd: t.sevkiyat_gideri_usd, dagitim_anahtari: t.dagitim_anahtari,
      banka_orani: t.banka_orani, komisyon_orani: t.komisyon_orani,
      vade_gun: t.vade_gun, yillik_faiz: t.yillik_faiz,
      navlun_yansitilan: t.navlun_yansitilan, navlun_gercek: t.navlun_gercek,
      data_logger_yansitilan: t.data_logger_yansitilan || 0, data_logger_gercek: t.data_logger_gercek || 0,
      soguk_kutu_yansitilan: t.soguk_kutu_yansitilan || 0, soguk_kutu_gercek: t.soguk_kutu_gercek || 0,
      banka_goster: t.banka_goster,
      dahili_notlar: t.dahili_notlar ?? '',
      ...(t._musteri_notu_degisti ? { musteri_notlari: t.musteri_notlari ?? '' } : {}),
      ...(t._eski_not_incelendi ? { eski_not_incelendi: true } : {}),
      hazirlayan: t.hazirlayan, onaylayan: t.onaylayan,
      satirlar: T.satirlar,
  };

  try {
    T = await api('/api/teklif/' + t.id, { method: 'PUT', govde });
    maliyetGuncellemeBildir(T);
    kaydetGerekli = false;
    if (!sessiz) bildir('Kaydedildi', 'basari');
    yenile();
  } catch (e) {
    /* Sipariş kilidi: sunucu neyin değiştiğini söyleyerek reddetti.
       Kullanıcıya farkı göster, sipariş numarasını yazdırarak onaylat,
       sonra aynı kaydı onay numarasıyla tekrar gönder. */
    const k = kilitBilgisi(e);
    if (k) {
      if (kb) { kb.disabled = false; kb.textContent = 'Kaydet'; }
      const onayli = await siparisKilidiPenceresi(k);
      if (!onayli) { bildir('Değişiklik kaydedilmedi', 'hata'); return; }
      if (kb) { kb.disabled = true; kb.textContent = 'Kaydediliyor…'; }
      try {
        T = await api('/api/teklif/' + t.id, { method: 'PUT', govde: { ...govde, onay_no: k.teklif_no } });
        maliyetGuncellemeBildir(T);
        kaydetGerekli = false;
        bildir('Revizyon kaydedildi', 'basari');
        yenile();
      } catch (e2) { bildir('Kaydedilemedi: ' + e2.message, 'hata'); }
      finally { if (kb) { kb.disabled = false; kb.textContent = 'Kaydet'; } }
      return;
    }
    bildir('Kaydedilemedi: ' + e.message, 'hata');
  } finally {
    if (kb) { kb.disabled = false; kb.textContent = 'Kaydet'; }
  }
}

/** Sunucunun kilit yanıtını çözer; kilit değilse null döner. */
function kilitBilgisi(e) {
  try {
    const g = JSON.parse(e.message);
    return g && g.kod === 'SIPARIS_KILITLI' ? g : null;
  } catch { return null; }
}

/**
 * Onaylanmış siparişte ticari değişiklik onayı. Şifre sormuyoruz: şifre
 * paylaşılır ve neyi değiştirdiğinize bakmaya zorlamaz. Bunun yerine
 * değişikliklerin dökümü gösterilir ve sipariş numarası yazdırılır.
 */
function siparisKilidiPenceresi(k) {
  return new Promise((coz) => {
    let sonuc = false;
    pencere({
      baslik: k.kapali ? 'Sevk edilmiş siparişte değişiklik' : 'Onaylanmış siparişte değişiklik',
      genis: true,
      govde: `
        <div class="uyari-serit ${k.kapali ? 'tehlike' : 'dikkat'}" style="margin-bottom:14px">
          <span class="ikon">⚠</span>
          <div><b>${kacis(k.mesaj)}</b>${k.kapali
            ? '<br>Bu sipariş için Commercial Invoice kesilmiş olabilir. Değiştirirseniz belge kayıtla uyuşmaz ve düzeltme belgesi göndermeniz gerekir.'
            : '<br>Müşteriye bildirilen rakamlar değişiyor.'}</div>
        </div>
        <div class="fark-baslik">Değişecek olanlar</div>
        <div class="fark-listesi">
          ${k.farklar.map((f) => `<div class="fark-satir">${kacis(f)}</div>`).join('')}
        </div>
        <div class="alan" style="margin-top:16px">
          <label>Onaylamak için sipariş numarasını yazın: <b class="mono">${kacis(k.teklif_no)}</b></label>
          <input id="kilit-no" placeholder="${kacis(k.teklif_no)}" autocomplete="off">
          <span class="yardim">Bu adım kazayla değişikliği önlemek içindir.
            Değişiklik hareket kaydına kimin yaptığıyla birlikte geçer.</span>
        </div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Değişikliği kaydet', sinif: k.kapali ? 'dg-tehlike' : 'dg-ana', tik: () => {
          const y = document.getElementById('kilit-no').value.trim();
          if (y !== k.teklif_no) { bildir('Sipariş numarası eşleşmedi', 'hata'); return false; }
          sonuc = true;
          return true;
        } },
      ],
      kapanista: () => coz(sonuc),
    });
  });
}

window.addEventListener('beforeunload', (e) => {
  if (kaydetGerekli && durum.sayfa === 'teklif-detay') { e.preventDefault(); e.returnValue = ''; }
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's' && durum.sayfa === 'teklif-detay') {
    e.preventDefault(); kaydet();
  }
  // Ctrl/Cmd+N'i tarayıcı kendine ayırmış olabilir (yeni pencere); Alt+N her zaman gelir
  if ((e.metaKey || e.ctrlKey || e.altKey) && (e.key === 'n' || e.key === 'N')
      && ['teklif', 'teklif-detay'].includes(durum.sayfa)
      && !document.getElementById('ortu')?.classList.contains('acik')) {
    e.preventDefault();
    if (kaydetGerekli && durum.sayfa === 'teklif-detay') { bildir('Önce değişiklikleri kaydedin', 'hata'); return; }
    git('teklif-detay', 'yeni');
  }
});
