/* Vortex — Ayarlar: şirketler, parametreler, katalog */
import { durum, api, sayi, yuzde, kacis, bildir, pencere, onay, tarih, tarihSaat, vurguAta,
         TEMALAR, temaOku, temaUygula, sirketBul } from './cekirdek.js';
import { maliyetCarpani } from '/calc.mjs';
import { katalogOku } from './katalog-oku.js';
import { acilisHatirlatmaAcik, acilisHatirlatmaAyarla, takipDenetiminiBaslat } from './takip.js';
import { yetkim } from './app.js';

const SIKLIK_ADI = {
  saatlik: 'Saat başı', iki_saat: '2 saatte bir',
  uc_saat: '3 saatte bir', saatler: 'Günün belirli saatleri',
};
const kb = (v) => (v > 1048576 ? (v / 1048576).toFixed(1) + ' MB' : Math.round(v / 1024) + ' KB');

export async function ayarGorunumu(kap) {
  const [sirketler, par, yd, pers, bld] = await Promise.all([
    api('/api/sirket'), api('/api/parametre'), api('/api/yedek'),
    api('/api/personel').catch(() => null),
    api('/api/bildirim').catch(() => null),
  ]);
  const p = par.guncel;
  const carpan = maliyetCarpani({ kdvOrani: p.kdv_orani, araciOrani: p.araci_orani, pazar: durum.pazar });

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Ayarlar</h1><div class="alt">Şirketler, hesap parametreleri ve katalog</div></div>
  </div>
  <div class="icerik" style="display:flex;flex-direction:column;gap:18px">

    <div class="kart">
      <div class="kart-bas"><h2>Görünüm</h2>
        <div class="sag"><span class="etiket et-notr">bu bilgisayara özel</span></div></div>
      <div class="kart-govde">
        <div class="tema-secici" id="tema-secici">
          ${TEMALAR.map((t) => `
            <button class="tema-kart ${t.kod === temaOku() ? 'secili' : ''}" data-tema="${t.kod}">
              <span class="tema-ornek">
                ${t.renkler.map((r) => `<i style="background:${r};flex:1"></i>`).join('')}
              </span>
              <span style="text-align:left">
                <span class="ad">${t.ad}</span><br>
                <span class="aciklama">${t.aciklama}</span>
              </span>
            </button>`).join('')}
        </div>
        <div class="yardim" style="margin-top:10px">
          Tercih bu tarayıcıda saklanır, veriye dokunmaz.
        </div>
        <label class="secim" style="font-size:12.5px;margin-top:14px">
          <input type="checkbox" id="ay-takip-acilis" ${acilisHatirlatmaAcik() ? 'checked' : ''}>
          Açılışta bekleyen teklif hatırlatmalarını göster</label>
        <div class="yardim" style="margin-top:6px">
          Kapalıyken pencere kendiliğinden açılmaz. Hatırlatmalara ana ekrandaki
          <b>Açık teklifler</b> kartından her zaman ulaşırsınız.
        </div>
      </div>
    </div>

    ${yetkim('ayar_degistir') ? '<div id="ay-sutun"></div>' : ''}

    <div class="kart">
      <div class="kart-bas"><h2>Hesap parametreleri</h2>
        <div class="sag"><span class="etiket et-mor">toplam çarpan ${sayi(carpan, 4)}</span></div></div>
      <div class="kart-govde">
        <div class="uyari-serit dikkat" style="margin-bottom:18px"><span class="ikon">⚠</span>
          <div>Bu oranlar <b>çalışma anında</b> uygulanır, katalogda saklanmaz. Değiştirdiğinizde
          yeni teklifler yeni orana geçer; <b>kaydedilmiş teklifler değişmez</b>, çünkü parametreler
          teklifin içine damgalanır.</div></div>
        <div class="izgara iz-4">
          <div class="alan"><label>KDV oranı</label>
            <input id="p-kdv" type="number" step="0.01" value="${p.kdv_orani}">
            <span class="yardim">Karar 2 · şu an %${sayi(p.kdv_orani * 100, 0)}</span></div>
          <div class="alan"><label>Aracı oranı</label>
            <input id="p-araci" type="number" step="0.01" value="${p.araci_orani}">
            <span class="yardim">Karar 3 · matrah KDV dahil</span></div>
          <div class="alan"><label>Satış kuru (₺/$)</label>
            <input id="p-kur" type="number" step="0.01" value="${p.satis_kuru_tl_usd}">
            <span class="yardim">Karar 4 · yeni tekliflerin varsayılanı</span></div>
          <div class="alan"><label>Global marj (%) · ihracat</label>
            <input id="p-marj" type="number" step="0.5" value="${p.global_marj_yuzde}">
            <span class="yardim">giriş birimi MARJ</span></div>
          <div class="alan"><label>Global marj (%) · iç pazar</label>
            <input id="p-marj-ic" type="number" step="0.5"
              value="${p.global_marj_yuzde_ic ?? p.global_marj_yuzde}">
            <span class="yardim">yeni iç pazar tekliflerinin varsayılanı</span></div>
        </div>
        <div class="izgara iz-4" style="margin-top:14px">
          <div class="alan"><label>Marj uyarı eşiği (%)</label>
            <input id="p-esik" type="number" step="0.5" value="${p.marj_esigi_uyari}">
            <span class="yardim">altındaki satır işaretlenir</span></div>
          <div class="alan"><label>Sevkiyat dağıtım anahtarı</label>
            <select id="p-dagitim">
              <option value="deger" ${p.dagitim_anahtari === 'deger' ? 'selected' : ''}>Değer bazlı</option>
              <option value="adet" ${p.dagitim_anahtari === 'adet' ? 'selected' : ''}>Adet bazlı</option>
            </select><span class="yardim">Karar 6</span></div>
          <div class="alan"><label>Aracı kopya no soneki</label>
            <input id="p-sonek" value="${kacis(p.araci_teklif_soneki || '-B')}">
            <span class="yardim">örn. ORN-2026-0001-B</span></div>
          <div class="alan"><label>Varsayılan geçerlilik</label>
            <input id="p-gecerlilik" value="${kacis(p.varsayilan_gecerlilik || '7 days')}"></div>
        </div>
        <div style="margin-top:18px;display:flex;gap:9px;align-items:center">
          <button class="dg dg-ana" id="p-kaydet">Parametreleri kaydet</button>
          <span style="font-size:12.5px;color:var(--metin-3)">
            ${durum.pazar === 'IC'
              ? "temel fiyat × (1+aracı) = " : 'temel fiyat × (1+KDV) × (1+aracı) = '}<b id="p-carpan">${sayi(carpan, 4)}</b>
            ${durum.pazar === 'IC'
              ? "<span class=\"yardim\">İç pazarda alış KDV'si indirilecek KDV'dir, maliyete binmez; satış fiyatının üstüne eklenir.</span>"
              : ''}</span>
        </div>
      </div>
    </div>

    <div class="kart">
      <div class="kart-bas"><h2>Yedekleme</h2>
        <div class="sag">${yd.hata
          ? '<span class="etiket et-kirmizi">yedek alınamıyor</span>'
          : `<span class="etiket et-yesil">son yedek ${yd.son_yedek ? tarihSaat(yd.son_yedek.zaman) : '—'}</span>`}</div></div>
      <div class="kart-govde">
        ${yd.hata ? `<div class="uyari-serit tehlike" style="margin-bottom:16px"><span class="ikon">⚠</span>
          <div><b>Yedek alınmıyor.</b> ${kacis(yd.hata)}</div></div>` : ''}
        <div class="uyari-serit bilgi" style="margin-bottom:16px;font-size:12.5px"><span class="ikon">ⓘ</span>
          <div>Yedeği portalın kendisi alır; bilgisayarın zamanlayıcısına gerek yoktur.
          Veritabanı yerel diskte durur, <b>yedek klasörü bulut klasörü olabilir</b>
          (Google Drive, OneDrive). Veritabanının kendisi bulut klasöründen çalıştırılmaz:
          senkron sırasında dosya bozulur.</div></div>
        <div class="izgara iz-3">
          <div class="alan" style="grid-column:span 2"><label>Yedek klasörü</label>
            <input id="y-klasor" value="${kacis(yd.ayarlar.yedek_klasor)}"
              placeholder="${navigator.platform.startsWith('Win') ? 'G:\\Drive\\Vortex-yedek' : '/Users/.../Drive/Vortex-yedek'}">
            <span class="yardim">Tam klasör yolu. Yoksa oluşturulur.</span></div>
          <div class="alan"><label>Sıklık</label>
            <select id="y-siklik">${Object.entries(SIKLIK_ADI).map(([k, a]) =>
              `<option value="${k}"${yd.ayarlar.yedek_siklik === k ? ' selected' : ''}>${a}</option>`).join('')}</select>
            <span class="yardim">mesai saatleri içinde</span></div>
        </div>
        <div class="izgara iz-4" style="margin-top:12px">
          <div class="alan"><label>Mesai başlangıcı</label>
            <input id="y-bas" value="${kacis(yd.ayarlar.yedek_mesai_bas)}" placeholder="09:00"></div>
          <div class="alan"><label>Mesai bitişi</label>
            <input id="y-bit" value="${kacis(yd.ayarlar.yedek_mesai_bit)}" placeholder="19:00"></div>
          <div class="alan"><label>Belirli saatler</label>
            <input id="y-saatler" value="${kacis(yd.ayarlar.yedek_saatleri)}" placeholder="09:00,13:00,18:00">
            <span class="yardim">yalnız "günün belirli saatleri" seçiliyse</span></div>
          <div class="alan"><label>Tutulacak yedek</label>
            <input id="y-saklama" type="number" min="1" step="1" value="${yd.ayarlar.yedek_saklama}">
            <span class="yardim">eskisi silinir</span></div>
        </div>
        <div style="margin-top:16px;display:flex;gap:9px;align-items:center;flex-wrap:wrap">
          <button class="dg dg-ana" id="y-kaydet">Yedek ayarlarını kaydet</button>
          <button class="dg dg-sade" id="y-simdi">Şimdi yedekle</button>
          <span style="font-size:12.5px;color:var(--metin-3)">
            ${yd.yedek_sayisi} yedek${yd.sonraki ? ` · sıradaki ${yd.sonraki}` : ''}</span>
        </div>
        ${yd.liste.length ? `
        <div class="tablo-sar" style="margin-top:16px"><table class="t">
          <thead><tr><th>Dosya</th><th>Zaman</th><th class="sag">Boyut</th><th style="width:110px"></th></tr></thead>
          <tbody>${yd.liste.slice(0, 20).map((y) => `<tr>
            <td class="mono" style="font-size:12px">${kacis(y.dosya)}</td>
            <td>${tarihSaat(y.zaman)}</td>
            <td class="sag">${kb(y.boyut)}</td>
            <td class="sag"><button class="dg dg-sade dg-k" data-geri="${kacis(y.dosya)}">Geri yükle</button></td>
          </tr>`).join('')}</tbody></table></div>` : ''}
      </div>
    </div>

    <div class="kart">
      <div class="kart-bas"><h2>Şirketler</h2>
        <div class="sag"><button class="dg dg-sade dg-k" id="s-yeni">＋ Şirket ekle</button></div></div>
      <div class="kart-govde sıkı">
        <div class="tablo-sar"><table class="t">
          <thead><tr><th style="width:52px"></th><th>Ünvan</th><th>Kod</th><th>Ön ek</th>
            <th>Banka</th><th class="orta">Aktif</th><th style="width:90px"></th></tr></thead>
          <tbody>${sirketler.map((s) => `<tr>
            <td>${s.logo_b64 ? `<img src="data:image/png;base64,${s.logo_b64}" style="width:34px;height:34px;object-fit:contain">`
              : `<span style="width:34px;height:34px;border-radius:7px;background:${kacis(s.renk)};color:#fff;display:grid;place-items:center;font-size:10px;font-weight:700">${kacis(s.kod)}</span>`}</td>
            <td><div style="font-weight:550">${kacis(s.ticari_ad || s.unvan)}</div>
                <div style="font-size:11.5px;color:var(--metin-3)">${kacis(s.unvan)}</div></td>
            <td><span class="etiket et-notr" style="color:${kacis(s.renk)}">${kacis(s.kod)}</span></td>
            <td class="mono">${kacis(s.teklif_onek)}</td>
            <td style="font-size:12.5px;color:var(--metin-2)">${kacis(s.banka_adi || '—')}</td>
            <td class="orta">${s.aktif ? '<span class="etiket et-yesil">aktif</span>' : '<span class="etiket et-notr">pasif</span>'}</td>
            <td class="sag"><button class="dg dg-sade dg-k" data-sd="${s.id}">Düzenle</button></td>
          </tr>`).join('')}</tbody></table></div>
      </div>
    </div>

    ${bld ? `
    <div class="kart">
      <div class="kart-bas"><h2>Destek bildirimi</h2>
        <div class="sag">${bld.webhook_var
          ? '<span class="etiket et-yesil">adres tanımlı</span>'
          : '<span class="etiket et-kirmizi">adres tanımlı değil</span>'}</div></div>
      <div class="kart-govde">
        <div class="uyari-serit ${bld.webhook_var ? 'bilgi' : 'dikkat'}" style="margin-bottom:16px;font-size:12.5px">
          <span class="ikon">${bld.webhook_var ? 'ⓘ' : '⚠'}</span>
          <div>Kullanıcının yazdığı geri bildirim ve sunucuda oluşan beklenmeyen hatalar
          bu adrese gönderilir; maili adresin arkasındaki senaryo atar. Portala e-posta
          şifresi girilmez. Adres boşsa bildirimler
          <code>data/bildirim.log</code> dosyasına yazılır, kaybolmaz.</div></div>
        <div class="izgara iz-2">
          <div class="alan" style="grid-column:span 2"><label>Bildirim adresi (webhook)</label>
            <input id="b-webhook" value="${kacis(par.guncel.bildirim_webhook || '')}"
              placeholder="https://hook.eu2.make.com/...">
            <span class="yardim">Make.com, Zapier ya da kendi uç noktanız. JSON POST edilir.</span></div>
          <div class="alan"><label>Kurulum adı</label>
            <input id="b-ad" value="${kacis(par.guncel.kurulum_adi || '')}" placeholder="Örnek Ecza Deposu">
            <span class="yardim">Bildirimde hangi müşteri olduğu görünsün diye.</span></div>
          <div class="alan"><label>Günlük en çok hata bildirimi</label>
            <input id="b-sinir" type="number" min="1" step="1" value="${bld.gunluk_sinir}">
            <span class="yardim">Aynı hata günde bir kez gönderilir.</span></div>
        </div>
        <div style="margin-top:16px;display:flex;gap:9px;align-items:center;flex-wrap:wrap">
          <button class="dg dg-ana" id="b-kaydet">Bildirim ayarlarını kaydet</button>
          <button class="dg dg-sade" id="b-dene">Adresi dene</button>
          <span style="font-size:12.5px;color:var(--metin-3)">
            kurulum kimliği <b class="mono">${kacis(bld.kimlik)}</b>
            · bugün ${bld.bugun_gonderilen} hata bildirimi
            ${bld.yerel_kayit ? `· <b>${bld.yerel_kayit}</b> kayıt yerelde` : ''}</span>
        </div>
      </div>
    </div>` : ''}

    ${pers ? `
    <div class="kart">
      <div class="kart-bas"><h2>Kullanıcılar ve yetkiler</h2>
        <div class="sag"><button class="dg dg-sade dg-k" id="u-yeni">＋ Kullanıcı ekle</button></div></div>
      <div class="kart-govde sıkı">
        <div class="uyari-serit bilgi" style="margin:0 0 14px;font-size:12.5px"><span class="ikon">ⓘ</span>
          <div>Rol bir paket varsayılandır; her kullanıcı için tek tek açılıp kapatılabilir.
          Aynı liste sunucuda da geçerlidir: ekranda gizlenen bir şey sunucuda da kapalıdır.
          Yetki değişikliği o kullanıcının <b>bir sonraki işleminde</b> geçerli olur, yeniden
          giriş gerekmez.</div></div>
        <div class="tablo-sar"><table class="t">
          <thead><tr><th>Kullanıcı</th><th style="width:150px">Rol</th><th>Yetkiler</th>
            <th class="orta" style="width:70px">Durum</th><th style="width:150px"></th></tr></thead>
          <tbody>${pers.liste.map((u) => `<tr${u.aktif ? '' : ' style="opacity:.55"'}>
            <td><div style="font-weight:550">${kacis(u.ad)}</div>
                <div class="mono" style="font-size:11.5px;color:var(--metin-3)">${kacis(u.kod)}</div></td>
            <td>
              <select data-rol="${u.id}" style="width:100%">
                ${Object.entries(pers.tanim.rol_adi).map(([k, a]) =>
                  `<option value="${k}"${u.rol === k ? ' selected' : ''}>${a}</option>`).join('')}
              </select>
            </td>
            <td>
              <div class="yetki-kutu">
                ${pers.tanim.yetkiler.map((y) => `
                  <label class="yetki-oge" title="${kacis(y.aciklama)}">
                    <input type="checkbox" data-yetki="${u.id}" value="${y.kod}"
                      ${u.yetkiler.includes(y.kod) ? 'checked' : ''}>
                    <span>${kacis(y.ad)}</span>
                  </label>`).join('')}
              </div>
            </td>
            <td class="orta">${u.aktif ? '<span class="etiket et-yesil">açık</span>'
              : '<span class="etiket et-notr">kapalı</span>'}</td>
            <td class="sag">
              <button class="dg dg-sade dg-k" data-ukaydet="${u.id}">Kaydet</button>
              <button class="dg dg-sade dg-k" data-udurum="${u.id}" data-aktif="${u.aktif}">${
                u.aktif ? 'Kapat' : 'Aç'}</button>
            </td>
          </tr>`).join('')}</tbody></table></div>
      </div>
    </div>` : ''}

    <div class="kart">
      <div class="kart-bas"><h2>Katalog</h2></div>
      <div class="kart-govde">
        ${durum.katalog ? `
        <div class="izgara iz-3" style="margin-bottom:16px">
          <div class="olcum"><div class="etiket">Kayıt</div><div class="deger">${sayi(durum.katalog.kayit_sayisi)}</div></div>
          <div class="olcum"><div class="etiket">Aktarım</div><div class="deger" style="font-size:19px">${tarih(durum.katalog.aktarim_tarihi)}</div></div>
          <div class="olcum"><div class="etiket">Liste ilaç kuru</div><div class="deger" style="font-size:19px">${sayi(durum.katalog.ilac_kuru, 4)} ₺</div></div>
        </div>
        <div style="font-size:12.5px;color:var(--metin-3);margin-bottom:14px">${kacis(durum.katalog.liste_versiyonu || '')}</div>
        ` : '<div style="color:var(--metin-3);margin-bottom:14px">Katalog yüklü değil.</div>'}
        <div class="uyari-serit bilgi" style="margin-bottom:14px;font-size:12.5px"><span class="ikon">ⓘ</span>
          <div>Yeni fiyat listesi geldiğinde Excel dosyasını doğrudan buradan yükleyin.
          Dosya tarayıcıda okunur, önce özeti görür sonra onaylarsınız. Ham alanlar saklanır;
          KDV ve aracı oranı çalışma anında uygulanır.
          <div style="margin-top:6px;color:var(--metin-3)">Terminalden yapmak isterseniz
          <code style="font-size:12px">python3 docs/katalog_aktar.py "yeni-liste.xlsx"</code>
          hâlâ çalışır; ardından "Dosyadan yeniden aktar" yeterlidir.</div></div></div>
        <input type="file" id="k-dosya" accept=".xlsx,.xlsm" style="display:none">
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button class="dg dg-ana" id="k-yukle">Excel yükle</button>
          <button class="dg dg-sade" id="k-aktar">Dosyadan yeniden aktar</button>
        </div>
      </div>
    </div>

    <div class="kart">
      <div class="kart-bas"><h2>Parametre geçmişi</h2></div>
      <div class="kart-govde sıkı">
        <div class="tablo-sar"><table class="t">
          <thead><tr><th>Anahtar</th><th>Değer</th><th>Geçerli başlangıç</th><th>Bitiş</th><th>Açıklama</th></tr></thead>
          <tbody>${par.gecmis.map((g) => `<tr ${g.gecerli_bitis ? 'style="opacity:.5"' : ''}>
            <td class="mono">${kacis(g.anahtar)}</td>
            <td class="kalin">${kacis(g.deger)}</td>
            <td>${tarih(g.gecerli_baslangic)}</td>
            <td>${g.gecerli_bitis ? tarih(g.gecerli_bitis) : '<span class="etiket et-yesil" style="font-size:10px">yürürlükte</span>'}</td>
            <td style="font-size:12.5px;color:var(--metin-2)">${kacis(g.aciklama || '')}</td>
          </tr>`).join('')}</tbody></table></div>
      </div>
    </div>
  </div>`;

  const aySut = kap.querySelector('#ay-sutun');
  if (aySut) sutunKarti(aySut);
  kap.querySelector('#ay-takip-acilis').onchange = (e) => {
    acilisHatirlatmaAyarla(e.target.checked);
    takipDenetiminiBaslat();   // kapatıldıysa saatlik denetim de dursun
    bildir(e.target.checked ? 'Açılış hatırlatması açıldı' : 'Açılış hatırlatması kapatıldı', 'basari');
  };
  kap.querySelectorAll('[data-tema]').forEach((b) => {
    b.onclick = () => {
      temaUygula(b.dataset.tema);
      const sr = sirketBul(durum.sirketler[0]?.id);
      vurguAta(sr?.renk);
      ayarGorunumu(kap);
    };
  });

  const guncelleCarpan = () => {
    const c = maliyetCarpani({
      kdvOrani: Number(kap.querySelector('#p-kdv').value || 0),
      araciOrani: Number(kap.querySelector('#p-araci').value || 0),
      pazar: durum.pazar,
    });
    kap.querySelector('#p-carpan').textContent = sayi(c, 4);
  };
  kap.querySelector('#p-kdv').oninput = guncelleCarpan;
  kap.querySelector('#p-araci').oninput = guncelleCarpan;

  kap.querySelector('#p-kaydet').onclick = async () => {
    const v = (id) => kap.querySelector('#' + id).value;
    await api('/api/parametre', { method: 'PUT', govde: {
      kdv_orani: Number(v('p-kdv')), araci_orani: Number(v('p-araci')),
      satis_kuru_tl_usd: Number(v('p-kur')), global_marj_yuzde: Number(v('p-marj')),
      global_marj_yuzde_ic: Number(v('p-marj-ic')),
      marj_esigi_uyari: Number(v('p-esik')), dagitim_anahtari: v('p-dagitim'),
      araci_teklif_soneki: v('p-sonek'), varsayilan_gecerlilik: v('p-gecerlilik'),
    } });
    const ben = await api('/api/ben');
    Object.assign(durum, ben);
    bildir('Parametreler kaydedildi. Kayıtlı teklifler etkilenmedi.', 'basari');
    ayarGorunumu(kap);
  };

  /* ── Yedekleme ─────────────────────────────────────────────────── */
  const yv = (id) => kap.querySelector('#' + id).value.trim();
  kap.querySelector('#y-kaydet').onclick = async () => {
    await api('/api/parametre', { method: 'PUT', govde: {
      yedek_klasor: yv('y-klasor'), yedek_siklik: yv('y-siklik'),
      yedek_saatleri: yv('y-saatler'), yedek_mesai_bas: yv('y-bas'),
      yedek_mesai_bit: yv('y-bit'), yedek_saklama: Number(yv('y-saklama')) || 14,
    } });
    bildir('Yedek ayarları kaydedildi.', 'basari');
    ayarGorunumu(kap);
  };
  kap.querySelector('#y-simdi').onclick = async () => {
    try {
      const r = await api('/api/yedek', { method: 'POST', govde: {} });
      bildir(`Yedek alındı: ${r.dosya}`, 'basari');
      ayarGorunumu(kap);
    } catch (e) { bildir('Yedek alınamadı: ' + e.message, 'hata'); }
  };
  /* Geri yükleme veriyi değiştirir: ne olacağı tek tek yazılır ve onay alınır. */
  kap.querySelectorAll('[data-geri]').forEach((b) => {
    b.onclick = async () => {
      const dosya = b.dataset.geri;
      const ok = await onay(
        `${dosya} yedeği yüklenecek. Bu yedekten sonra girilen bütün kayıtlar gidecek. `
        + 'İşlemden önce mevcut durumun yedeği "_oncesi" ekiyle alınır, istenirse ona dönülebilir.',
        { baslik: 'Yedekten geri yükle', onayAdi: 'Geri yükle', tehlike: true },
      );
      if (!ok) return;
      try {
        const r = await api('/api/yedek/geri-yukle', { method: 'POST', govde: { dosya } });
        bildir(`${r.yuklenen} yüklendi. Öncesi: ${r.oncesi}`, 'basari');
        location.reload();
      } catch (e) { bildir('Geri yüklenemedi: ' + e.message, 'hata'); }
    };
  });

  /* ── Destek bildirimi ──────────────────────────────────────────── */
  if (bld) {
    kap.querySelector('#b-kaydet').onclick = async () => {
      await api('/api/parametre', { method: 'PUT', govde: {
        bildirim_webhook: kap.querySelector('#b-webhook').value.trim(),
        kurulum_adi: kap.querySelector('#b-ad').value.trim(),
        bildirim_gunluk_sinir: Number(kap.querySelector('#b-sinir').value) || 20,
      } });
      bildir('Bildirim ayarları kaydedildi.', 'basari');
      ayarGorunumu(kap);
    };
    kap.querySelector('#b-dene').onclick = async () => {
      try {
        await api('/api/bildirim/dene', { method: 'POST', govde: {} });
        bildir('Deneme bildirimi gönderildi.', 'basari');
      } catch (e) { bildir('Gönderilemedi: ' + e.message, 'hata'); }
    };
  }

  /* ── Kullanıcılar ve yetkiler ──────────────────────────────────── */
  if (pers) {
    const yetkiAl = (id) => [...kap.querySelectorAll(`[data-yetki="${id}"]`)]
      .filter((c) => c.checked).map((c) => c.value);
    /* Rol değişince kutular o rolün paketine döner: kişi bazında ayar
       yeni rolün üstüne konur, eski rolün farkları taşınmaz. */
    kap.querySelectorAll('[data-rol]').forEach((sec) => {
      sec.onchange = () => {
        const taban = pers.tanim.rol_varsayilani[sec.value] || [];
        kap.querySelectorAll(`[data-yetki="${sec.dataset.rol}"]`)
          .forEach((c) => { c.checked = taban.includes(c.value); });
      };
    });
    kap.querySelectorAll('[data-ukaydet]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.ukaydet;
        try {
          await api('/api/personel/' + id, { method: 'PUT', govde: {
            rol: kap.querySelector(`[data-rol="${id}"]`).value,
            yetkiler: yetkiAl(id),
          } });
          bildir('Yetkiler kaydedildi.', 'basari');
          ayarGorunumu(kap);
        } catch (e) { bildir(e.message, 'hata'); }
      };
    });
    kap.querySelectorAll('[data-udurum]').forEach((b) => {
      b.onclick = async () => {
        const acik = b.dataset.aktif === '1';
        if (acik && !await onay('Hesap kapatılacak. Açık oturumu anında düşer.',
          { baslik: 'Hesabı kapat', onayAdi: 'Kapat' })) return;
        try {
          await api('/api/personel/' + b.dataset.udurum, { method: 'PUT', govde: { aktif: acik ? 0 : 1 } });
          ayarGorunumu(kap);
        } catch (e) { bildir(e.message, 'hata'); }
      };
    });
    kap.querySelector('#u-yeni').onclick = () => kullaniciFormu(pers, kap);
  }

  kap.querySelectorAll('[data-sd]').forEach((b) => {
    b.onclick = () => sirketFormu(sirketler.find((s) => s.id === Number(b.dataset.sd)), kap);
  });
  kap.querySelector('#s-yeni').onclick = () => sirketFormu(null, kap);

  async function katalogAktarildi(r) {
    bildir(`${sayi(r.kayit)} ürün aktarıldı`
      + (r.kalici_maliyet ? `, ${sayi(r.kalici_maliyet)} kalıcı maliyet korundu` : ''), 'basari');
    const ben = await api('/api/ben'); Object.assign(durum, ben);
    ayarGorunumu(kap);
  }

  kap.querySelector('#k-aktar').onclick = async () => {
    if (!await onay('Katalog data/katalog.jsonl dosyasından yeniden yüklenecek. Kayıtlı teklifler etkilenmez.',
      { baslik: 'Dosyadan yeniden aktar', onayAdi: 'Aktar', tehlike: false })) return;
    try { await katalogAktarildi(await api('/api/katalog/aktar', { govde: {} })); }
    catch (e) { bildir(e.message, 'hata'); }
  };

  /* Excel yükleme: dosya tarayıcıda okunur, özeti onaya sunulur, sonra
     gönderilir. Katalog tamamen değişen bir işlem olduğu için kullanıcı ne
     yüklediğini aktarımdan ÖNCE görür. */
  const dosyaEl = kap.querySelector('#k-dosya');
  kap.querySelector('#k-yukle').onclick = () => { dosyaEl.value = ''; dosyaEl.click(); };
  dosyaEl.onchange = async () => {
    const dosya = dosyaEl.files && dosyaEl.files[0];
    if (!dosya) return;
    let okunan;
    bildir('Dosya okunuyor…');
    try { okunan = await katalogOku(dosya); }
    catch (e) { bildir(e.message, 'hata'); return; }

    const o = okunan.ozet;
    /* onay() metni kaçırdığı için özet penceresi elle kuruluyor: kullanıcı
       sayıları tablo halinde görmeli, tek satır metinde kaybolmamalı. */
    const onaylandi = await new Promise((coz) => pencere({
      baslik: 'Kataloğu Excel’den aktar',
      govde: `
        <div style="font-size:13px;line-height:1.7;color:var(--metin-2)">
          <div class="mono" style="margin-bottom:10px">${kacis(dosya.name)}</div>
          <div class="izgara iz-3" style="margin-bottom:12px">
            <div class="olcum"><div class="etiket">Ürün</div><div class="deger">${sayi(o.kayit)}</div></div>
            <div class="olcum"><div class="etiket">Fiyatlı</div><div class="deger" style="font-size:19px">${sayi(o.fiyatli)}</div></div>
            <div class="olcum ${o.fiyatsiz ? 'uyari' : ''}"><div class="etiket">Fiyatsız</div><div class="deger" style="font-size:19px">${sayi(o.fiyatsiz)}</div></div>
          </div>
          <div>Liste: <b>${kacis(okunan.meta.liste_versiyonu)}</b></div>
          <div>Liste ilaç kuru: <b>${okunan.meta.ilac_kuru ? sayi(okunan.meta.ilac_kuru, 4) + ' ₺' : 'okunamadı'}</b></div>
          <div>Eski barkodlu: ${sayi(o.eski_barkod)}</div>
          <div style="margin-top:12px">Mevcut katalog tamamen bu listeyle değişir.
          Kayıtlı teklifler etkilenmez, fiyatları teklife değerle işlenmiştir;
          elle girilen kalıcı maliyetler korunur.</div>
        </div>`,
      kapanista: () => coz(false),
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet', tik: () => coz(false) },
        { ad: `${sayi(o.kayit)} ürünü aktar`, sinif: 'dg-ana', tik: () => coz(true) },
      ],
    }));
    if (!onaylandi) return;

    bildir('Aktarılıyor…');
    try {
      await katalogAktarildi(await api('/api/katalog/aktar',
        { govde: { meta: okunan.meta, satirlar: okunan.satirlar } }));
    } catch (e) { bildir(e.message, 'hata'); }
  };
}

function sirketFormu(s, kap) {
  const yeni = !s;
  s = s || { renk: '#1E3A5F', aktif: 1 };
  const a = (id, etiket, deger = '') =>
    `<div class="alan"><label>${etiket}</label><input id="${id}" value="${kacis(deger ?? '')}"></div>`;
  pencere({
    baslik: yeni ? 'Yeni şirket' : `${s.ticari_ad || s.unvan} — düzenle`,
    genis: true,
    govde: `
      <div class="izgara iz-2">
        ${a('sf-unvan', 'Resmi ünvan *', s.unvan)}
        ${a('sf-ticari', 'Ticari ad (proforma başlığı)', s.ticari_ad)}
        ${yeni ? a('sf-kod', 'Kod * (BOS, VOM…)', s.kod) : ''}
        ${a('sf-onek', 'Teklif no ön eki', s.teklif_onek)}
        ${a('sf-slogan', 'Alt başlık', s.slogan)}
        ${a('sf-vergi', 'Vergi no (VKN)', s.vergi_no)}
        ${a('sf-vergidairesi', 'Vergi dairesi', s.vergi_dairesi)}
        ${a('sf-ticaretsicil', 'Ticaret sicil no', s.ticaret_sicil)}
        ${a('sf-mersis', 'MERSİS no', s.mersis_no)}
        ${a('sf-telefon', 'Telefon', s.telefon)}
        ${a('sf-email', 'E-posta', s.email)}
        ${a('sf-web', 'Web', s.web)}
        ${a('sf-sehir', 'Şehir / ilçe', s.sehir)}
      </div>
      <div class="alan" style="margin-top:12px"><label>Adres</label>
        <textarea id="sf-adres" rows="2">${kacis(s.adres || '')}</textarea></div>

      <div style="margin-top:20px;font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px">Banka</div>
      <div class="izgara iz-2" style="margin-top:10px">
        ${a('sf-banka', 'Banka adı', s.banka_adi)}
        ${a('sf-sube', 'Şube', s.banka_sube)}
        ${a('sf-hesapsahibi', 'Hesap sahibi', s.hesap_sahibi)}
        ${a('sf-hesapno', 'Hesap no', s.hesap_no)}
        ${a('sf-iban', 'IBAN (USD)', s.iban_usd)}
        ${a('sf-swift', 'SWIFT', s.swift)}
      </div>

      <div style="margin-top:20px;font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px">TL hesabı (iç pazar)</div>
      <div class="yardim" style="margin-top:4px">İç pazar belgesi bu hesabı basar. Banka ve şube yukarıdakiyle aynı kabul edilir.</div>
      <div class="izgara iz-2" style="margin-top:10px">
        ${a('sf-try-iban', 'IBAN (TL)', s.iban_try)}
        ${a('sf-try-hesapno', 'Hesap no (TL)', s.try_hesap_no)}
      </div>

      <div style="margin-top:20px;font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px">EUR hesabı</div>
      <div class="yardim" style="margin-top:4px">EUR teklif ve CI bu hesabı basar. Banka, şube ve SWIFT boşsa yukarıdaki kullanılır; IBAN zorunludur.</div>
      <div class="izgara iz-2" style="margin-top:10px">
        ${a('sf-eur-iban', 'IBAN (EUR)', s.iban_eur)}
        ${a('sf-eur-hesapno', 'Hesap no (EUR)', s.eur_hesap_no)}
        ${a('sf-eur-banka', 'Banka adı (EUR, farklıysa)', s.eur_banka_adi)}
        ${a('sf-eur-sube', 'Şube (EUR, farklıysa)', s.eur_banka_sube)}
        ${a('sf-eur-swift', 'SWIFT (EUR, farklıysa)', s.eur_swift)}
      </div>

      <div class="izgara iz-2" style="margin-top:16px">
        <div class="alan"><label>Vurgu rengi</label>
          <input id="sf-renk" type="color" value="${kacis(s.renk || '#1E3A5F')}" style="height:38px;padding:3px"></div>
        <div class="alan"><label>Durum</label>
          <select id="sf-aktif"><option value="1" ${s.aktif ? 'selected' : ''}>Aktif</option>
            <option value="0" ${!s.aktif ? 'selected' : ''}>Pasif</option></select></div>
      </div>
      <div class="alan" style="margin-top:14px"><label>Logo (PNG yükle)</label>
        <input id="sf-logo" type="file" accept="image/png,image/jpeg" style="padding:6px">
        <span class="yardim">Boş bırakırsanız mevcut logo korunur.</span></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: yeni ? 'Ekle' : 'Kaydet', sinif: 'dg-ana', tik: async () => {
        const v = (id) => { const e = document.getElementById(id); return e ? e.value.trim() : undefined; };
        if (!v('sf-unvan')) { bildir('Ünvan zorunlu', 'hata'); return false; }
        const govde = {
          unvan: v('sf-unvan'), ticari_ad: v('sf-ticari'), teklif_onek: v('sf-onek'),
          slogan: v('sf-slogan'), vergi_no: v('sf-vergi'),
          vergi_dairesi: v('sf-vergidairesi'), ticaret_sicil: v('sf-ticaretsicil'),
          mersis_no: v('sf-mersis'), telefon: v('sf-telefon'),
          email: v('sf-email'), web: v('sf-web'), sehir: v('sf-sehir'), adres: v('sf-adres'),
          banka_adi: v('sf-banka'), banka_sube: v('sf-sube'), hesap_sahibi: v('sf-hesapsahibi'),
          hesap_no: v('sf-hesapno'), iban_usd: v('sf-iban'), swift: v('sf-swift'),
          iban_eur: v('sf-eur-iban'), eur_hesap_no: v('sf-eur-hesapno'), eur_banka_adi: v('sf-eur-banka'),
          eur_banka_sube: v('sf-eur-sube'), eur_swift: v('sf-eur-swift'),
          iban_try: v('sf-try-iban'), try_hesap_no: v('sf-try-hesapno'),
          renk: v('sf-renk'), aktif: Number(v('sf-aktif')),
        };
        const dosya = document.getElementById('sf-logo').files[0];
        if (dosya) {
          govde.logo_b64 = await new Promise((coz) => {
            const fr = new FileReader();
            fr.onload = () => coz(String(fr.result).split(',')[1]);
            fr.readAsDataURL(dosya);
          });
        }
        if (yeni) {
          const kod = v('sf-kod');
          if (!kod) { bildir('Kod zorunlu', 'hata'); return false; }
          const olusan = await api('/api/sirket', { govde: { kod, unvan: govde.unvan, ticari_ad: govde.ticari_ad, teklif_onek: govde.teklif_onek || kod, renk: govde.renk } });
          await api('/api/sirket/' + olusan.id, { method: 'PUT', govde });
        } else {
          await api('/api/sirket/' + s.id, { method: 'PUT', govde });
        }
        const ben = await api('/api/ben'); Object.assign(durum, ben);
        bildir('Şirket kaydedildi', 'basari');
        ayarGorunumu(kap);
      } },
    ],
  });
}


/* Yeni kullanıcı: kod, ad, PIN ve rol. Yetkiler rolün paketiyle başlar,
   kullanıcı listesinden tek tek değiştirilir. */
function kullaniciFormu(pers, kap) {
  pencere({
    baslik: 'Yeni kullanıcı',
    govde: `
      <div class="izgara iz-2">
        <div class="alan"><label>Kullanıcı kodu</label><input id="u-kod" placeholder="ornek: ayse"></div>
        <div class="alan"><label>Ad</label><input id="u-ad" placeholder="Ayşe Yılmaz"></div>
        <div class="alan"><label>PIN (en az 6 hane)</label><input id="u-pin" type="password"></div>
        <div class="alan"><label>Rol</label>
          <select id="u-rol">${Object.entries(pers.tanim.rol_adi).map(([k, a]) =>
            `<option value="${k}"${k === 'OFIS' ? ' selected' : ''}>${a}</option>`).join('')}</select></div>
      </div>
      <div class="yardim" style="margin-top:12px">
        ${pers.tanim.yetkiler.map((y) => `<b>${kacis(y.ad)}:</b> ${kacis(y.aciklama)}`).join('<br>')}
      </div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Kullanıcıyı aç', sinif: 'dg-ana', kapatir: false, tik: async (kapat) => {
        const v = (id) => document.getElementById(id).value.trim();
        try {
          await api('/api/personel', { method: 'POST', govde: {
            kod: v('u-kod'), ad: v('u-ad'), pin: v('u-pin'), rol: v('u-rol'),
          } });
          kapat();
          bildir('Kullanıcı açıldı.', 'basari');
          ayarGorunumu(kap);
        } catch (e) { bildir(e.message, 'hata'); }
      } },
    ],
  });
}

/* Teklif ekranında görünecek sütunlar: herkes için ortak (ürün kararı).
   Markup fiyatın giriş alanıdır, hep görünür. */
export const SUTUN_AD = { ciplak_tl: 'Çıplak ₺ (KDV ve masraf hariç)', maliyet_tl: 'Maliyet ₺',
  maliyet_usd: 'Maliyet $', marj: 'Marj % (göstergede ve raporlarda da)' };
export const SUTUN_VARSAYILAN = { ciplak_tl: true, maliyet_tl: true, maliyet_usd: true, marj: false };
export function sutunAyari() {
  let k = {};
  try { k = JSON.parse((durum.parametre || {}).gorunum_ayar || '{}') || {}; } catch { /* varsayılan */ }
  return { ...SUTUN_VARSAYILAN, ...k };
}

/* Sütun seçimi ve maliyet yetkisi sayfa gövdesine sınıf olarak uygulanır;
   gizleme CSS ile yapılır, böylece teklif, gösterge ve rapor aynı kuralı izler. */
export function gorunumUygula() {
  const a = sutunAyari();
  const b = document.body.classList;
  b.toggle('gizle-marj', !a.marj);
  b.toggle('gizle-ciplak', !a.ciplak_tl);
  b.toggle('gizle-maltl', !a.maliyet_tl);
  b.toggle('gizle-malusd', !a.maliyet_usd);
  b.toggle('gizle-maliyet', (durum.yetkiler || {}).teklif_maliyet === false);
}

function sutunKarti(el) {
  const a = sutunAyari();
  el.innerHTML = `<div class="kart">
    <div class="kart-bas"><h2>Teklif ekranı sütunları</h2>
      <div class="sag"><span class="etiket et-notr">tüm kullanıcılar için</span></div></div>
    <div class="kart-govde">
      <div style="display:flex;flex-wrap:wrap;gap:8px 22px">
        ${Object.entries(SUTUN_AD).map(([k, ad]) => `<label class="secim"><input type="checkbox" data-sutun="${k}" ${a[k] ? 'checked' : ''}> ${kacis(ad)}</label>`).join('')}
      </div>
      <div class="yardim" style="margin-top:8px">Markup % fiyatın giriş alanıdır ve her zaman görünür.</div>
      <div style="margin-top:12px;text-align:right"><button class="dg dg-ana" id="ay-sutun-kaydet">Sütunları kaydet</button></div>
    </div></div>`;
  el.querySelector('#ay-sutun-kaydet').onclick = async () => {
    const yeni = {};
    el.querySelectorAll('[data-sutun]').forEach((c) => { yeni[c.dataset.sutun] = c.checked; });
    const p = await api('/api/parametre', { method: 'PUT', govde: { gorunum_ayar: JSON.stringify(yeni) } });
    durum.parametre = p;
    gorunumUygula();
    bildir('Sütun seçimi kaydedildi', 'basari');
  };
}
