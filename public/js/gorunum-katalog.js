/* Vortex — Ürün kataloğu (salt okunur inceleme + maliyet önizleme) */
import { durum, api, usd, tl, sayi, yuzde, kacis, gecikmeli, tarih, pencere, bildir,
  siraOk, siralaListe, siralamayiBagla } from './cekirdek.js';
import { birimAlisMaliyeti, maliyetCarpani } from '/calc.mjs';
import { bosKutu } from './gorunum-gosterge.js';
import { ydUrunDuzenle, ydUrunSil, kartEtiketi, kategoriSecimi } from './yd.js';

export async function katalogGorunumu(kap) {
  const p = durum.parametre;
  const kur = Number(p.satis_kuru_tl_usd) || 48;
  const carpan = maliyetCarpani({ kdvOrani: p.kdv_orani, araciOrani: p.araci_orani, pazar: durum.pazar });
  const kv = durum.katalog;

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Ürün Kataloğu</h1>
      <div class="alt">${kv ? `${kacis(kv.liste_versiyonu || '')} · ${sayi(kv.kayit_sayisi)} kayıt` : 'katalog yüklü değil'}</div></div>
    <div class="sag">
      <div class="arama-sar" style="min-width:340px"><input id="k-ara" placeholder="Ürün, marka, etken madde veya barkod…"></div>
      ${durum.kullanici.rol === 'SIRKET' ? '<button class="dg dg-sade" id="k-yeni" title="Türkiye kataloğunda olmayan ürünü elle ekle">＋ Yeni ürün</button>' : ''}
      <button class="dg dg-sade" id="k-bilgi">Katalog bilgisi</button>
    </div>
  </div>
  <div class="icerik">
    <div class="uyari-serit bilgi" style="margin-bottom:16px">
      <span class="ikon">ⓘ</span>
      <div>Maliyet katalogda saklanmaz, çalışma anında hesaplanır:
      <b>temel fiyat × ${sayi(carpan, 4)}</b> (${durum.pazar === 'IC'
        ? `iç pazarda alış KDV'si indirilir, ek maliyet %${sayi(p.araci_orani * 100, 0)}`
        : `KDV %${sayi(p.kdv_orani * 100, 0)} × ek maliyet %${sayi(p.araci_orani * 100, 0)}`})${
        durum.pazar === 'IC' ? '.' : `, kur ${sayi(kur, 2)} ₺/$.`}
      Oranları Ayarlar'dan değiştirdiğinizde tüm katalog anında yeni değere geçer; kayıtlı teklifler değişmez.
      <br><b>Menşe = üretim yeri.</b> İMAL kayıtlarda Türkiye yazar; "kaynak ülke" ise TİTCK'nın
      referans fiyat aldığı ülkedir ve belgelerde kullanılmaz.</div>
    </div>
    <div class="kart"><div class="kart-govde sıkı" id="k-liste">
      ${bosKutu('Aramaya başlayın', 'En az 2 harf yazın. 11 binden fazla ürün arasında ad, marka, etken madde veya barkod ile arayabilirsiniz.')}
    </div></div>
  </div>`;

  const liste = kap.querySelector('#k-liste');
  let kVeri = [];
  const kSira = { alan: 'ad', yon: 1 };
  const ara = kap.querySelector('#k-ara');
  const yenidenAra = () => ara.dispatchEvent(new Event('input'));
  ara.oninput = gecikmeli(async (e) => {
    const q = e.target.value.trim();
    if (q.length < 2) {
      liste.innerHTML = bosKutu('Aramaya başlayın', 'En az 2 harf yazın.');
      return;
    }
    liste.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Aranıyor…</div>`;
    const rows = await api('/api/urun?limit=150&q=' + encodeURIComponent(q));
    if (!rows.length) { liste.innerHTML = bosKutu('Sonuç yok', 'Farklı bir terim deneyin.'); return; }
    kVeri = rows;
    ciz();
  }, 250);

  const ciz = () => {
    siralaListe(kVeri, kSira.alan, kSira.yon);
    liste.innerHTML = `<div class="tablo-sar"><table class="t">
      <thead><tr>
        <th style="min-width:260px" data-s="ad">Ürün${siraOk(kSira, 'ad')}</th>
        <th style="width:140px" data-s="firma">Ruhsat sahibi${siraOk(kSira, 'firma')}</th>
        <th style="width:96px" data-s="uretim_yeri">Menşe${siraOk(kSira, 'uretim_yeri')}</th>
        <th style="width:96px" data-s="mensei">Kaynak ülke${siraOk(kSira, 'mensei')}</th>
        <th style="width:140px" data-s="etken_madde">Etken madde${siraOk(kSira, 'etken_madde')}</th>
        <th class="sag maliyet" style="width:110px" data-s="depocu_fiyati_tl">Temel fiyat ₺${siraOk(kSira, 'depocu_fiyati_tl')}</th>
        <th class="orta maliyet" style="width:80px" data-s="indirimli_depocu_fiyati_tl">İskonto${siraOk(kSira, 'indirimli_depocu_fiyati_tl')}</th>
        <th class="sag maliyet" style="width:110px">Birim alış ₺</th>
        <th class="sag maliyet" style="width:100px">Birim alış $</th>
        <th style="width:90px" data-s="piyasa_durumu">Durum${siraOk(kSira, 'piyasa_durumu')}</th>
      </tr></thead>
      <tbody>${kVeri.map((u) => {
        const a = birimAlisMaliyeti({
          depocuFiyatiTL: u.depocu_fiyati_tl,
          indirimliDepocuFiyatiTL: u.indirimli_depocu_fiyati_tl,
        }, { kdvOrani: p.kdv_orani, araciOrani: p.araci_orani, satisKuru: kur });
        // Elle açılmış kart (özel ya da yurt dışı ürün): Türkiye listesinden gelmez, düzeltilip silinebilir
        const elle = u.yd ? `<div style="margin-top:4px;display:flex;gap:6px;align-items:center">
            ${kartEtiketi(u)}
            ${durum.kullanici.rol === 'SIRKET' ? `<button class="dg dg-sade dg-k" data-kduz="${kacis(u.barkod)}">Düzelt</button>
            <button class="dg dg-hayalet dg-k" data-ksil="${kacis(u.barkod)}" style="color:var(--kirmizi)">Sil</button>` : ''}</div>` : '';
        return `<tr>
          <td style="font-weight:520">${kacis(u.ad)}<div style="font-size:11px;color:var(--metin-3);margin-top:2px" class="mono">${kacis(u.barkod || '')}</div>${elle}</td>
          <td style="font-size:12.5px">${kacis(u.firma || '—')}</td>
          <td>${kacis(u.mensei || '—')}
            ${u.imal_ithal ? `<div style="font-size:10px;color:var(--metin-3);margin-top:1px">${kacis(u.imal_ithal)}</div>` : ''}</td>
          <td style="color:var(--metin-3);font-size:12px" title="TİTCK referans fiyat kaynağı, üretim yeri değildir">${kacis(u.kaynak_ulke || '—')}</td>
          <td style="font-size:12.5px;color:var(--metin-2)">${kacis(u.etken_madde || '—')}</td>
          <td class="sag sayi maliyet">${u.yd ? '—' : sayi(a.temelFiyatTL, 2)}</td>
          <td class="orta maliyet">${u.yd ? '' : a.iskontoUygulandi
            ? `<span class="etiket et-yesil" style="font-size:10px">%${sayi(u.kamu_iskonto_orani || 0, 0)}</span>`
            : `<span class="etiket et-notr" style="font-size:10px">yok</span>`}</td>
          <td class="sag sayi maliyet">${u.yd ? '—' : sayi(a.birimAlisTL, 2)}</td>
          <td class="sag sayi maliyet kalin">${u.yd ? '—' : usd(a.birimAlisUSD, 2)}</td>
          <td>${u.piyasa_durumu === 'PİYASADA YOK'
            ? '<span class="etiket et-kirmizi" style="font-size:10px">piyasada yok</span>'
            : u.piyasa_durumu === 'PİYASADA VAR'
              ? '<span class="etiket et-yesil" style="font-size:10px">piyasada</span>'
              : '<span class="etiket et-notr" style="font-size:10px">—</span>'}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
    siralamayiBagla(liste, kSira, ciz);
    liste.querySelectorAll('[data-kduz]').forEach((b) => {
      b.onclick = () => ydUrunDuzenle(kVeri.find((u) => u.barkod === b.dataset.kduz), yenidenAra);
    });
    liste.querySelectorAll('[data-ksil]').forEach((b) => {
      b.onclick = async () => { if (await ydUrunSil(kVeri.find((u) => u.barkod === b.dataset.ksil))) yenidenAra(); };
    });
  };

  const yeniB = kap.querySelector('#k-yeni');
  if (yeniB) yeniB.onclick = () => pencere({
    baslik: 'Yeni ürün',
    govde: `
      <div class="alan"><label>Ürün adı</label><input id="ky-ad" placeholder="ör. MOREVISC 40 MG/2 ML PRE-FILLED SYRINGE"></div>
      <div class="izgara iz-2" style="margin-top:10px">
        ${kategoriSecimi('ky-kategori', 'ILAC')}
        <div class="alan"><label>Menşei (Origin)</label><input id="ky-mensei" placeholder="ör. TURKEY"></div>
        <div class="alan"><label>Etken madde</label><input id="ky-etken"></div>
        <div class="alan"><label>Marka / firma</label><input id="ky-firma"></div>
      </div>
      <div class="yardim" style="margin-top:8px">Menşei TURKEY ise "yerli", diğerleri "yurt dışı" sayılır. Katalog yeniden aktarılsa da silinmez.</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Ekle', sinif: 'dg-ana', tik: async () => {
        const v = (x) => document.getElementById(x).value.trim();
        if (!v('ky-ad')) { bildir('Ürün adı girin', 'hata'); return false; }
        const u = await api('/api/yd-urun', { method: 'POST', govde: {
          ad: v('ky-ad'), etken_madde: v('ky-etken'), firma: v('ky-firma'), mensei: v('ky-mensei'),
          kategori: v('ky-kategori') } });
        bildir(u.ad + ' eklendi', 'basari');
        ara.value = u.ad; yenidenAra();
      } },
    ],
  });

  kap.querySelector('#k-bilgi').onclick = () => {
    pencere({ baslik: 'Katalog bilgisi', govde: `
      <div style="display:flex;flex-direction:column;gap:2px">
        ${[['Liste sürümü', kv?.liste_versiyonu], ['Kaynak dosya', kv?.kaynak_dosya],
           ['Aktarım tarihi', kv?.aktarim_tarihi ? tarih(kv.aktarim_tarihi) : null],
           ['Kayıt sayısı', kv ? sayi(kv.kayit_sayisi) : null],
           ['İlaç kuru (liste)', kv?.ilac_kuru ? sayi(kv.ilac_kuru, 4) + ' ₺' : null],
           ['KDV oranı', yuzde(p.kdv_orani * 100, 0)],
           ['Ek maliyet oranı', yuzde(p.araci_orani * 100, 0)],
           ['Toplam çarpan', sayi(carpan, 4)],
           ['Satış kuru', sayi(kur, 2) + ' ₺/$']]
          .filter(([, v]) => v).map(([e, v]) =>
            `<div class="ozet-satir"><span class="e">${e}</span><span class="d" style="max-width:62%;text-align:right">${kacis(v)}</span></div>`).join('')}
      </div>
      <div class="uyari-serit bilgi" style="margin-top:16px;font-size:12.5px"><span class="ikon">ⓘ</span>
      <div>Kataloğu yenilemek için <code>docs/katalog_aktar.py</code> betiğini yeni Excel ile çalıştırın,
      ardından Ayarlar → Katalog → “Yeniden aktar” düğmesine basın.</div></div>` });
  };
}
