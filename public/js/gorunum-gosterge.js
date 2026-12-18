/* Vortex — Gösterge paneli */
import { durum, api, usd, kisaUsd, yuzde, sayi, kacis, tarihSaat, durumEtiketi, marjSinifi } from './cekirdek.js';
import { git, yetkim } from './app.js';
import { acikTekliflerYukle } from './takip.js';

export async function gosterge(kap) {
  const g = await api('/api/gosterge');
  const rol = durum.kullanici.rol;
  // Ciro yetkisi yoksa (ofis) yalnız açık teklifler; tutar özeti sunucudan hiç gelmez
  if (g.kisitli) {
    kap.innerHTML = `
    <div class="ust-bar">
      <div><h1>Gösterge Paneli</h1>
        <div class="alt">${kacis(durum.kullanici.ad)} · ${new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div></div>
      <div class="sag">${(durum.yetkiler || {}).teklif !== false ? '<button class="dg dg-ana" onclick="vxGit(\'teklif-detay\',\'yeni\')">＋ Yeni teklif</button>' : ''}</div>
    </div>
    <div class="icerik"><div id="acik-teklifler"></div></div>`;
    acikTekliflerYukle(kap.querySelector('#acik-teklifler'));
    return;
  }
  const s = g.sirket;

  const tahsilOran = s.ciro > 0 ? (s.tahsil / s.ciro) * 100 : 0;

  kap.innerHTML = `
  <div class="ust-bar">
    <div>
      <h1>Gösterge Paneli</h1>
      <div class="alt">${kacis(durum.kullanici.ad)} · ${new Date().toLocaleDateString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
    </div>
    <div class="sag">
      <button class="dg dg-ana" onclick="vxGit('teklif-detay','yeni')">＋ Yeni teklif</button>
    </div>
  </div>

  <div class="icerik" style="display:flex;flex-direction:column;gap:18px">

    ${g.araci && g.araci.kontrol && g.araci.kontrol.length ? `
    <div class="uyari-serit dikkat" style="font-size:12.5px">
      <span class="ikon">⚠</span>
      <div style="flex:1"><b>Şirket tarafında değişen ${g.araci.kontrol.length} teklif var, aracı fiyatlarını kontrol et.</b>
        <div style="margin-top:6px;display:flex;flex-direction:column;gap:4px">
          ${g.araci.kontrol.map((k) => `
            <a href="#" data-kontrol-ac="${k.id}" style="color:inherit;text-decoration:none">
              <span class="mono kalin">${kacis(k.teklif_no)}</span> · ${kacis(k.musteri_unvan || '')} · ${kacis(k.durum)}
              · <span style="color:var(--metin-2)">${kacis(k.son_ozet || '')}</span> <b style="color:var(--vurgu)">aç →</b></a>`).join('')}
        </div>
      </div>
    </div>` : ''}


    ${s.gecikmeSayisi ? `
    <div class="uyari-serit tehlike" style="font-size:12.5px">
      <span class="ikon">⚠</span>
      <div style="flex:1"><b>Vadesi geçmiş alacak: ${kisaUsd(s.gecikmis)}</b>
        · ${sayi(s.gecikmeSayisi)} sipariş · en eskisi ${sayi(s.enEskiGecikme)} gün.
        ${yetkim('tahsilat_gor') ? '<a href="#" data-gecikme-ac style="color:var(--vurgu);text-decoration:none"><b>Tahsilatı aç →</b></a>' : ''}</div>
    </div>` : ''}

    <div class="izgara iz-4">
      <div class="olcum">
        <div class="etiket">Ciro (onaylanan işler)</div>
        <div class="deger">${kisaUsd(s.ciro)}</div>
        <div class="ipucu">${sayi(s.aktifSayisi ?? 0)} sipariş · faturalanacak tutar</div>
      </div>
      <div class="olcum ${s.marj >= 18 ? 'iyi' : s.marj >= 12 ? 'uyari' : s.marj > 0 ? 'kotu' : ''}">
        <div class="etiket">Net kâr${s.navlunEksik ? ' (tahmini)' : ''}</div>
        <div class="deger">${kisaUsd(s.kar)}</div>
        <div class="ipucu">ürün kârı ${kisaUsd(s.urunKar)} · markup ${yuzde(s.markup)}<span class="sut-marj"> · ürün marjı ${yuzde(s.marj)}</span></div>
        ${s.navlunEksik ? `<div class="ipucu" style="color:var(--amber)" title="Bu tekliflerde müşteriden navlun alınıyor ama gerçek navlun gideri girilmedi; navlun kâra eklenmedi">${s.navlunEksik} teklifte navlun gideri girilmedi (${kisaUsd(s.navlunEksikTutar)})</div>` : ''}
      </div>
      <div class="olcum">
        <div class="etiket">Tahsil edilen</div>
        <div class="deger">${kisaUsd(s.tahsil)}</div>
        <div class="ince-ilerleme"><span style="width:${Math.min(tahsilOran, 100)}%"></span></div>
        <div class="ipucu">${yuzde(tahsilOran, 0)} tahsilat oranı</div>
      </div>
      <div class="olcum ${s.gecikmis > 0.005 ? 'kotu' : s.acikBakiye > 0 ? 'uyari' : ''}">
        <div class="etiket">Açık bakiye</div>
        <div class="deger">${kisaUsd(s.acikBakiye)}</div>
        <div class="ipucu"${s.gecikmis > 0.005 ? ' style="color:var(--kirmizi)"' : ''}>${
          s.gecikmis > 0.005 ? `${kisaUsd(s.gecikmis)} vadesi geçti` : 'tahsil edilmeyi bekleyen'}</div>
      </div>
    </div>

    ${teklifPerformansi(g.teklifler)}

    ${rol !== 'TEDARIK' ? '<div id="acik-teklifler"></div>' : ''}

    ${g.araci ? `
    <div class="kart" style="border-color:rgba(180,83,9,.25)">
      <div class="kart-bas" style="background:linear-gradient(90deg,#FFFBF5,#fff)">
        <span class="katman-rozet araci">Yalnız size görünür</span>
        <h2>Aracı katmanı özeti</h2>
        <div class="sag"><button class="dg dg-sade dg-k" onclick="vxGit('teklif')">Teklifleri aç →</button></div>
      </div>
      <div class="kart-govde">
        <div class="izgara iz-4">
          <div class="olcum araci">
            <div class="etiket">Aracı cirosu</div>
            <div class="deger">${kisaUsd(g.araci.ciro)}</div>
            <div class="ipucu">${sayi(g.araci.teklifSayisi)} kopya teklif</div>
          </div>
          <div class="olcum araci">
            <div class="etiket">Aracı kârı</div>
            <div class="deger" style="color:var(--amber)">${kisaUsd(g.araci.kar)}</div>
            <div class="ipucu">şirket fiyatının üzerine eklenen</div>
          </div>
          <div class="olcum araci">
            <div class="etiket">Aracı tahsilatı</div>
            <div class="deger">${kisaUsd(g.araci.tahsil)}</div>
            <div class="ipucu">şirket tahsilatından ayrı</div>
          </div>
          <div class="olcum araci">
            <div class="etiket">Aracı açık bakiye</div>
            <div class="deger">${kisaUsd(g.araci.bakiye)}</div>
            <div class="ipucu">müşteriden beklenen fark</div>
          </div>
        </div>
      </div>
    </div>` : ''}

    ${siparisBolumu(g.siparisler)}

    <div class="izgara" style="grid-template-columns:minmax(0,1.35fr) minmax(0,1fr)">
      <div class="kart">
        <div class="kart-bas"><h2>Satış hunisi</h2>
          <div class="sag"><button class="dg dg-hayalet dg-k" onclick="vxGit('teklif')">Tümü →</button></div>
        </div>
        <div class="kart-govde">
          ${huniCiz(g.durumDagilimi)}
        </div>
      </div>

      <div class="kart">
        <div class="kart-bas"><h2>Şirket dağılımı</h2></div>
        <div class="kart-govde">
          ${g.sirketDagilimi.length ? g.sirketDagilimi.map((x) => {
            const en = g.sirketDagilimi[0].tutar || 1;
            return `<div style="margin-bottom:14px">
              <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:5px">
                <span style="font-weight:600">${kacis(x.ad || x.kod)}</span>
                <span class="sayi" style="color:var(--metin-2)">${kisaUsd(x.tutar)} · ${x.adet}</span>
              </div>
              <div class="ince-ilerleme"><span style="width:${(x.tutar / en) * 100}%;background:${kacis(x.renk)}"></span></div>
            </div>`;
          }).join('') : bosKutu('Henüz teklif yok')}
        </div>
      </div>
    </div>

    <div class="kart">
      <div class="kart-bas"><h2>Son hareketler</h2>
        <div class="sag"><span class="etiket et-notr">${sayi(g.musteriSayisi)} müşteri · ${sayi(g.urunSayisi)} ürün</span></div>
      </div>
      <div class="kart-govde sıkı">
        ${g.sonAktiviteler.length ? `
        <div class="tablo-sar"><table class="t">
          <thead><tr><th>Zaman</th><th>İşlem</th><th>Müşteri</th><th>Teklif</th><th>Kullanıcı</th></tr></thead>
          <tbody>${g.sonAktiviteler.map((a) => `
            <tr>
              <td style="color:var(--metin-3);white-space:nowrap">${tarihSaat(a.tarih)}</td>
              <td>${kacis(a.tip)}${a.notlar ? `<span style="color:var(--metin-3)"> — ${kacis(a.notlar)}</span>` : ''}</td>
              <td>${kacis(a.musteri_unvan || '—')}</td>
              <td class="mono">${kacis(a.teklif_no || '—')}</td>
              <td style="color:var(--metin-3)">${kacis(a.kullanici || '—')}</td>
            </tr>`).join('')}</tbody>
        </table></div>` : bosKutu('Hareket yok', 'İlk teklifinizi oluşturduğunuzda burada görünür.')}
      </div>
    </div>
  </div>`;

  const at = kap.querySelector('#acik-teklifler');
  if (at) acikTekliflerYukle(at);

  // İş listesindeki her satır ilgili siparişi açar
  kap.querySelectorAll('[data-kontrol-ac]').forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); git('teklif-detay', a.dataset.kontrolAc); };
  });
  kap.querySelectorAll('[data-is]').forEach((b) => {
    b.onclick = () => git('teklif-detay', b.dataset.is);
  });
  kap.querySelectorAll('[data-gecikme-ac]').forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); git('tahsilat'); };
  });
}

function huniCiz(dagilim) {
  const sira = ['Taslak', 'Gönderildi', 'Revize', 'Onaylandı', 'Kısmi Sevk', 'Sevk Edildi', 'Tahsil Edildi', 'Kapandı'];
  const enBuyuk = Math.max(1, ...Object.values(dagilim));
  const toplam = Object.values(dagilim).reduce((a, b) => a + b, 0);
  if (!toplam) return bosKutu('Teklif yok', 'Yeni teklif oluşturarak başlayın.');
  return sira.map((d) => {
    const n = dagilim[d] || 0;
    return `<div style="display:flex;align-items:center;gap:12px;margin-bottom:9px">
      <div style="width:104px;font-size:12.5px;color:var(--metin-2);flex-shrink:0">${d}</div>
      <div class="ince-ilerleme" style="flex:1;height:22px;border-radius:7px">
        <span style="width:${(n / enBuyuk) * 100}%;background:var(--vurgu);opacity:${n ? .85 : 0};border-radius:7px"></span>
      </div>
      <div class="sayi" style="width:30px;text-align:right;font-weight:600;font-size:13px">${n}</div>
    </div>`;
  }).join('') + (dagilim['Kaybedildi'] ? `
    <div style="display:flex;align-items:center;gap:12px;margin-top:14px;padding-top:12px;border-top:1px solid var(--cizgi)">
      <div style="width:104px;font-size:12.5px;color:var(--kirmizi)">Kaybedildi</div>
      <div class="ince-ilerleme" style="flex:1;height:22px;border-radius:7px">
        <span style="width:${(dagilim['Kaybedildi'] / enBuyuk) * 100}%;background:var(--kirmizi);opacity:.8;border-radius:7px"></span>
      </div>
      <div class="sayi" style="width:30px;text-align:right;font-weight:600;font-size:13px;color:var(--kirmizi)">${dagilim['Kaybedildi']}</div>
    </div>` : '');
}

export function bosKutu(baslik, aciklama = '', dugme = '') {
  return `<div class="bos">
    <div class="ikon">◌</div>
    <div class="baslik">${kacis(baslik)}</div>
    ${aciklama ? `<div class="aciklama">${kacis(aciklama)}</div>` : ''}
    ${dugme}
  </div>`;
}

/* ── SİPARİŞ HATTI VE İŞ LİSTESİ ──────────────────────────────────────
   Gösterge paneli rakam saymakla kalmasın, ne yapılacağını söylesin.
   Her satır tıklanabilir bir hamledir. */
const SIRA = ['yeni', 'tedarikte', 'hazir', 'kismi', 'sevk', 'kapandi'];
const IS_RENK = {
  'Sevke hazır': 'hazir', 'Kısmi sevk': 'kismi', 'Tedarik eksik': 'tedarikte',
  'Tedarike aktar': 'yeni', 'Tahsilat bekliyor': 'kismi',
};

function siparisBolumu(sp) {
  if (!sp || !sp.toplam) return '';
  const harita = new Map(sp.asamalar.map((a) => [a.asama, a]));

  return `
  <div class="kart">
    <div class="kart-bas"><h2>Sipariş hattı</h2>
      <div class="sag">
        <span class="etiket et-notr">${sayi(sp.toplam)} sipariş</span>
        <button class="dg dg-hayalet dg-k" onclick="vxGit('siparis')">Siparişler →</button>
      </div>
    </div>
    <div class="kart-govde">
      <div class="asama-serit">
        ${SIRA.map((a) => {
          const v = harita.get(a) || { ad: null, adet: 0, tutar: 0 };
          const ad = v.ad || { yeni: 'Yeni sipariş', tedarikte: 'Tedarikte', hazir: 'Sevke hazır',
            kismi: 'Kısmi sevk', sevk: 'Sevk edildi', kapandi: 'Kapandı' }[a];
          return `<button class="asama-kutu as-${a}" onclick="vxGit('siparis')">
            <span class="ad">${ad}</span>
            <span class="adet">${v.adet}</span>
            <span class="tutar">${v.tutar ? kisaUsd(v.tutar) : '—'}</span>
          </button>`;
        }).join('')}
      </div>

      ${sp.yapilacaklar.length ? `
        <div class="is-baslik">
          <span>Sıradaki işler</span>
          <span class="is-sayi">${sp.yapilacak_sayisi}</span>
        </div>
        <div class="is-listesi">
          ${sp.yapilacaklar.map((i) => `
            <button class="is-satir as-${IS_RENK[i.tip] || 'yeni'}" data-is="${i.id}">
              <span class="is-tip">${kacis(i.tip)}</span>
              <span class="is-no mono">${kacis(i.no)}</span>
              <span class="is-musteri">${kacis(i.musteri || '—')}</span>
              <span class="is-not">${kacis(i.notlar)}</span>
              <span class="is-gun">${i.gun} gün</span>
            </button>`).join('')}
        </div>`
      : '<div class="etiket et-yesil" style="margin-top:14px">Bekleyen iş yok</div>'}
    </div>
  </div>`;
}

/* ── TEKLİF PERFORMANSI ───────────────────────────────────────────────
   Ne kadarlık teklif verildi, ne kadarı onaylandı. Teklif borç değildir;
   ciro ve bakiye yalnız onaylanan işlerden gelir, burada ayrı izlenir. */
function teklifPerformansi(tp) {
  if (!tp || !tp.verilen.adet) return '';
  const kutu = (etiket, x, ipucu, sinif = '') => `
    <div class="olcum ${sinif}">
      <div class="etiket">${etiket}</div>
      <div class="deger">${kisaUsd(x.tutar)}</div>
      <div class="ipucu">${sayi(x.adet)} teklif${ipucu ? ' · ' + ipucu : ''}</div>
    </div>`;
  return `
  <div class="kart">
    <div class="kart-bas"><h2>Teklifler</h2>
      <div class="sag">
        <span class="etiket et-yesil" title="Onaylanan tutar / verilen teklif tutarı">onay oranı ${yuzde(tp.onay_orani, 0)}</span>
        <span class="etiket et-notr" title="Sonuçlanan tekliflerde: onaylanan / (onaylanan + kaybedilen)">kazanma ${yuzde(tp.kazanma_orani, 0)}</span>
        <button class="dg dg-hayalet dg-k" onclick="vxGit('teklif')">Teklifler →</button>
      </div>
    </div>
    <div class="kart-govde">
      <div class="izgara iz-4">
        ${kutu('Verilen teklif', tp.verilen, 'taslak hariç')}
        ${kutu('Onaylanan', tp.onaylanan, 'siparişe döndü', 'iyi')}
        ${kutu('Bekleyen', tp.bekleyen, 'gönderildi ve revize', tp.bekleyen.adet ? 'uyari' : '')}
        ${kutu('Kaybedilen', tp.kaybedilen, '', tp.kaybedilen.adet ? 'kotu' : '')}
      </div>
      <div class="yardim" style="margin-top:10px">Tutarlar teklif edilen değerdir${durum.pazar === 'IC' ? '' : ' (USD karşılığı)'}. Teklif borç yazmaz; ciro, tahsilat ve bakiye yalnız onaylanan işlerden hesaplanır.</div>
    </div>
  </div>`;
}
