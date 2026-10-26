/* Vortex — Toplu ürün ekleme penceresi
 *
 * Müşteriden gelen listeyi (yapıştırılmış metin veya Excel) katalogla eşleştirir.
 * Hiçbir satır sessizce eklenmez: her satırın karşılığı ekranda gösterilir,
 * şüpheliler işaretlenir, ekleme kararını kullanıcı verir.
 */
import { api, kacis, bildir, pencere, sayi, usd, gecikmeli } from './cekirdek.js';

const DURUM_ETIKET = {
  kesin:   { ad: 'Eşleşti',    sinif: 'et-yesil' },
  supheli: { ad: 'Kontrol et', sinif: 'et-amber' },
  yok:     { ad: 'Bulunamadı', sinif: 'et-kirmizi' },
};

/**
 * @param {object} baglam { kdvOrani, araciOrani, kur, marj }
 * @param {(satirlar) => void} ekle  onaylanan satırları teklife ekler
 */
export function topluEklePenceresi(baglam, ekle) {
  let sonuc = null;

  const kapat = pencere({
    baslik: 'Toplu ürün ekle',
    genis: true,
    govde: `
      <div id="te-adim1">
        <div class="uyari-serit bilgi" style="margin-bottom:14px;font-size:12.5px">
          <span class="ikon">ⓘ</span>
          <div>Müşteriden gelen listeyi olduğu gibi yapıştırın. Her satır bir kalem olmalı.
          Adet; sekme, virgül, noktalı virgül veya iki boşlukla ayrılabilir.
          Barkod yazarsanız doğrudan eşleşir.</div>
        </div>
        <div class="alan">
          <label>Liste</label>
          <textarea id="te-metin" rows="11" spellcheck="false"
            style="font-family:var(--yazi-mono);font-size:12.5px;line-height:1.6"
            placeholder="KEPPRA 500 MG 50 FILM TABLET&#9;500&#10;CRESTOR 10 MG 28 FILM TABLET, 320&#10;200 x ZYRTEC 10 MG 20 FILM TABLET&#10;8699624090072&#9;100"></textarea>
        </div>
        <div class="alan-satir" style="margin-top:12px;align-items:center">
          <input type="file" id="te-dosya" accept=".xlsx,.xls,.csv"
                 style="font-size:12.5px;padding:6px;flex:1">
          <span class="yardim" style="flex:2">Excel veya CSV yükleyebilirsiniz; içerik yukarıdaki kutuya aktarılır, kontrol edip düzeltebilirsiniz.</span>
        </div>
      </div>

      <div id="te-adim2" class="gizli"></div>
    `,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Listeyi eşleştir', sinif: 'dg-ana', kapatir: false, tik: async () => {
        const dg2 = document.querySelector('[data-dg="1"]');
        if (sonuc) return eklemeyiUygula();
        const metin = document.getElementById('te-metin').value.trim();
        if (!metin) { bildir('Önce listeyi yapıştırın', 'hata'); return false; }
        dg2.disabled = true; dg2.textContent = 'Eşleştiriliyor…';
        try {
          sonuc = await api('/api/urun/toplu-eslestir', { govde: { metin } });
          sonuclariCiz(sonuc, baglam);
          dugmeyiTazele();
        } catch (e) {
          bildir(e.message, 'hata');
          sonuc = null;
        } finally {
          dg2.disabled = false;
        }
        return false;
      } },
    ],
    acilis: () => {
      dosyaBagla();
    },
  });

  /** Ekle düğmesi kaç satırın gerçekten seçili olduğunu söyler. */
  function dugmeyiTazele() {
    const dg = document.querySelector('[data-dg="1"]');
    if (!dg) return;
    const n = document.querySelectorAll('#te-tablo [data-dahil]:checked').length;
    dg.textContent = n ? `${n} kalemi teklife ekle` : 'Kalem seçin';
    dg.disabled = !n;
  }
  window.__teTazele = dugmeyiTazele;

  function eklemeyiUygula() {
    const secilenler = [];
    document.querySelectorAll('#te-tablo tbody tr').forEach((tr) => {
      const dahil = tr.querySelector('[data-dahil]');
      if (!dahil || !dahil.checked) return;
      const i = Number(tr.dataset.satir);
      const r = sonuc.satirlar[i];
      const secim = tr.querySelector('[data-secim]');
      const urunId = secim ? Number(secim.value) : r.secili;
      const u = r.adaylar.find((a) => a.id === urunId);
      if (!u) return;
      const adet = Number(tr.querySelector('[data-adet]').value) || 1;
      secilenler.push({ urun: u, adet, hedefFiyat: r.hedefFiyat });
    });
    if (!secilenler.length) { bildir('Eklenecek satır seçilmedi', 'hata'); return false; }
    ekle(secilenler);
    kapat();
  }

  function dosyaBagla() {
    const dosya = document.getElementById('te-dosya');
    dosya.onchange = (e) => {
      const f = e.target.files[0];
      if (!f) return;
      if (typeof XLSX === 'undefined') { bildir('Excel kütüphanesi yüklenmedi', 'hata'); return; }
      const fr = new FileReader();
      fr.onload = (ev) => {
        try {
          const wb = XLSX.read(new Uint8Array(ev.target.result), { type: 'array' });
          const ws = wb.Sheets[wb.SheetNames[0]];
          const satirlar = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false });
          document.getElementById('te-metin').value = excelToMetin(satirlar);
          bildir(`${satirlar.length} satır okundu, kontrol edin`);
        } catch (err) {
          bildir('Dosya okunamadı: ' + err.message, 'hata');
        }
      };
      fr.readAsArrayBuffer(f);
    };
  }
}

/** Excel satırlarını "ad<TAB>adet" biçimine indirger. Sütunları içerikten tanır. */
function excelToMetin(satirlar) {
  const veri = satirlar.filter((r) => Array.isArray(r) && r.some((h) => h !== null && h !== ''));
  if (!veri.length) return '';

  const sutunSayisi = Math.max(...veri.map((r) => r.length));
  const metinPuani = new Array(sutunSayisi).fill(0);
  const sayiPuani = new Array(sutunSayisi).fill(0);

  for (const r of veri) {
    for (let c = 0; c < sutunSayisi; c++) {
      const h = r[c];
      if (h === null || h === undefined || h === '') continue;
      if (typeof h === 'number' || /^[\d.,\s]+$/.test(String(h))) sayiPuani[c]++;
      else metinPuani[c] += String(h).trim().length;
    }
  }
  const adSutun = metinPuani.indexOf(Math.max(...metinPuani));
  let adetSutun = -1, enIyi = 0;
  for (let c = 0; c < sutunSayisi; c++) {
    if (c === adSutun) continue;
    if (sayiPuani[c] > enIyi) { enIyi = sayiPuani[c]; adetSutun = c; }
  }

  return veri.map((r) => {
    const ad = String(r[adSutun] ?? '').trim();
    if (!ad) return '';
    const adet = adetSutun >= 0 ? String(r[adetSutun] ?? '').trim() : '';
    return adet ? `${ad}\t${adet}` : ad;
  }).filter(Boolean).join('\n');
}

/* ── SONUÇ TABLOSU ────────────────────────────────────────────────────── */
function sonuclariCiz(sonuc, baglam) {
  document.getElementById('te-adim1').classList.add('gizli');
  const kap = document.getElementById('te-adim2');
  kap.classList.remove('gizli');

  const o = sonuc.ozet;
  const carpan = (1 + Number(baglam.kdvOrani)) * (1 + Number(baglam.araciOrani));
  const kur = Number(baglam.kur) || 48;

  kap.innerHTML = `
    <div class="izgara iz-4" style="margin-bottom:14px">
      <div class="olcum" style="padding:12px 14px">
        <div class="etiket">Satır</div><div class="deger" style="font-size:21px">${o.toplam}</div></div>
      <div class="olcum iyi" style="padding:12px 14px">
        <div class="etiket">Eşleşti</div><div class="deger" style="font-size:21px">${o.kesin}</div></div>
      <div class="olcum uyari" style="padding:12px 14px">
        <div class="etiket">Kontrol et</div><div class="deger" style="font-size:21px">${o.supheli}</div></div>
      <div class="olcum ${o.yok ? 'kotu' : ''}" style="padding:12px 14px">
        <div class="etiket">Bulunamadı</div><div class="deger" style="font-size:21px">${o.yok}</div></div>
    </div>

    ${o.supheli || o.yok ? `
    <div class="uyari-serit dikkat" style="margin-bottom:12px;font-size:12.5px">
      <span class="ikon">⚠</span>
      <div>Turuncu satırlarda birden fazla yakın aday var, doğru olanı seçin.
      Kırmızı satırlar katalogda bulunamadı ve eklenmez.
      Yanlış doz göndermemek için her satırı gözden geçirin.</div>
    </div>` : ''}

    <div style="display:flex;gap:8px;margin-bottom:10px">
      <button class="dg dg-sade dg-k" data-toplu="kesin">Yalnız eşleşenleri seç</button>
      <button class="dg dg-sade dg-k" data-toplu="hepsi">Bulunanların hepsini seç</button>
      <button class="dg dg-hayalet dg-k" data-toplu="hicbiri">Seçimi kaldır</button>
      <div style="flex:1"></div>
      <button class="dg dg-hayalet dg-k" data-geri>← Listeyi düzelt</button>
    </div>

    <div class="tablo-sar" style="max-height:46vh;overflow-y:auto" id="te-tablo">
      <table class="t">
        <thead><tr>
          <th style="width:34px" class="orta">✓</th>
          <th style="width:30px" class="orta">#</th>
          <th style="min-width:190px">Gelen satır</th>
          <th style="min-width:230px">Katalogdaki karşılığı</th>
          <th class="sag" style="width:78px">Adet</th>
          <th class="sag maliyet" style="width:92px">Birim $</th>
          <th style="width:96px">Durum</th>
        </tr></thead>
        <tbody>
          ${sonuc.satirlar.map((r, i) => satirCiz(r, i, carpan, kur)).join('')}
        </tbody>
      </table>
    </div>`;

  kap.querySelectorAll('[data-toplu]').forEach((b) => {
    b.onclick = () => {
      const mod = b.dataset.toplu;
      kap.querySelectorAll('tbody tr').forEach((tr) => {
        const c = tr.querySelector('[data-dahil]');
        if (!c) return;
        const durum = tr.dataset.durum;
        c.checked = mod === 'hicbiri' ? false
          : mod === 'kesin' ? durum === 'kesin'
          : durum !== 'yok';
      });
      window.__teTazele && window.__teTazele();
    };
  });

  kap.querySelectorAll('[data-dahil]').forEach((c) => {
    c.onchange = () => window.__teTazele && window.__teTazele();
  });
  kap.querySelector('[data-geri]').onclick = () => {
    document.getElementById('te-adim1').classList.remove('gizli');
    kap.classList.add('gizli');
    const dg = document.querySelector('[data-dg="1"]');
    dg.textContent = 'Listeyi eşleştir';
    dg.disabled = false;
  };

  // Aday değişince birim maliyet güncellensin
  kap.querySelectorAll('[data-secim]').forEach((sel) => {
    sel.onchange = () => {
      const tr = sel.closest('tr');
      const i = Number(tr.dataset.satir);
      const u = sonuc.satirlar[i].adaylar.find((a) => a.id === Number(sel.value));
      const hucre = tr.querySelector('[data-birim]');
      if (u && hucre) {
        const temel = u.indirimli_depocu_fiyati_tl ?? u.depocu_fiyati_tl ?? 0;
        hucre.textContent = usd((temel * carpan) / kur, 2);
      }
    };
  });
}

function satirCiz(r, i, carpan, kur) {
  const d = DURUM_ETIKET[r.durum];
  const yok = r.durum === 'yok';
  const zemin = r.durum === 'supheli' ? 'background:color-mix(in srgb,var(--amber) 5%,transparent)'
    : yok ? 'background:color-mix(in srgb,var(--kirmizi) 4%,transparent)' : '';

  const en = r.adaylar[0];
  const temel = en ? (en.indirimli_depocu_fiyati_tl ?? en.depocu_fiyati_tl ?? 0) : 0;
  const birim = en ? (temel * carpan) / kur : 0;

  return `<tr data-satir="${i}" data-durum="${r.durum}" style="${zemin}">
    <td class="orta">
      ${yok ? '<span style="color:var(--metin-3)">—</span>'
            : `<input type="checkbox" data-dahil ${r.durum === 'kesin' ? 'checked' : ''}
                 style="width:15px;height:15px;accent-color:var(--vurgu)">`}
    </td>
    <td class="orta" style="color:var(--metin-3);font-size:11px">${r.sira}</td>
    <td style="font-size:12.5px">${kacis(r.ad)}</td>
    <td>
      ${yok ? '<span style="color:var(--kirmizi);font-size:12.5px">Katalogda karşılığı yok</span>'
        : `<select data-secim style="width:100%;font-size:12.5px;padding:5px 7px;border:1px solid var(--cizgi);border-radius:7px;background:var(--yuzey)">
             ${r.adaylar.map((a) => `
               <option value="${a.id}" ${a.id === r.secili ? 'selected' : ''}>
                 ${kacis(a.ad)}${a.barkodla ? '  [barkod]' : `  (${Math.round(a.skor * 100)}%)`}
               </option>`).join('')}
           </select>
           ${en && en.piyasa_durumu === 'PİYASADA YOK'
             ? '<div style="font-size:11px;color:var(--kirmizi);margin-top:3px">piyasada yok</div>' : ''}`}
    </td>
    <td class="sag">
      <input type="number" data-adet value="${r.adet}" min="1" step="1" ${yok ? 'disabled' : ''}
        style="width:66px;text-align:right;padding:5px 7px;border:1px solid var(--cizgi);border-radius:7px;background:var(--yuzey)">
    </td>
    <td class="sag sayi maliyet" data-birim>${yok ? '—' : usd(birim, 2)}</td>
    <td><span class="etiket ${d.sinif}">${d.ad}</span></td>
  </tr>`;
}
