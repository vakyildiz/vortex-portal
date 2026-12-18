/* Vortex — Müşteriler */
import { durum, api, usd, para, cokPara, yuzde, sayi, tarih, tarihSaat, kacis, bildir, pencere, onay,
  durumEtiketi, gecikmeli, siraOk, siralaListe, siralamayiBagla } from './cekirdek.js';
import { bosKutu } from './gorunum-gosterge.js';
import { git } from './app.js';
import { netSeritleri } from './gorunum-tahsilat.js';

export async function musteriListesi(kap) {
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Müşteriler</h1><div class="alt" id="m-alt">—</div></div>
    <div class="sag">
      <div class="arama-sar" style="min-width:260px"><input id="m-ara" placeholder="Ünvan, ülke, yetkili…"></div>
      <button class="dg dg-ana" id="m-yeni">＋ Yeni müşteri</button>
    </div>
  </div>
  <div class="icerik"><div class="kart"><div class="kart-govde sıkı" id="m-liste"></div></div></div>`;

  const liste = kap.querySelector('#m-liste');
  let veri = [];
  const mSira = { alan: 'unvan', yon: 1 };
  const yukle = async (q = '') => {
    liste.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
    const rows = await api('/api/musteri?ozet=1&q=' + encodeURIComponent(q));
    kap.querySelector('#m-alt').textContent = `${sayi(rows.length)} kayıt`;
    if (!rows.length) {
      liste.innerHTML = bosKutu('Müşteri yok', 'Yeni müşteri ekleyerek başlayın.',
        `<button class="dg dg-ana" id="m-yeni2">＋ Yeni müşteri</button>`);
      const b = liste.querySelector('#m-yeni2');
      if (b) b.onclick = async () => { if (await musteriFormu()) yukle(); };
      return;
    }
    veri = rows;
    ciz();
  };

  const ciz = () => {
    siralaListe(veri, mSira.alan, mSira.yon);
    const yildizVar = veri.some((m) => 'yildiz' in m);
    liste.innerHTML = `<div class="tablo-sar"><table class="t">
      <thead><tr>
        <th data-s="unvan">Ünvan${siraOk(mSira, 'unvan')}</th>
        ${yildizVar ? `<th data-s="ciro_usd" title="Ciroya göre: en yüksek %20 beş yıldız, en düşük %20 bir yıldız">Ciro${siraOk(mSira, 'ciro_usd')}</th>` : ''}
        <th data-s="ulke">Ülke${siraOk(mSira, 'ulke')}</th>
        <th data-s="yetkili">Yetkili${siraOk(mSira, 'yetkili')}</th>
        <th data-s="temsilci">Temsilci${siraOk(mSira, 'temsilci')}</th>
        <th data-s="odeme_kosulu">Ödeme${siraOk(mSira, 'odeme_kosulu')}</th>
        <th class="sag" data-s="teklif_sayisi">Teklif${siraOk(mSira, 'teklif_sayisi')}</th>
        <th data-s="son_teklif">Son teklif${siraOk(mSira, 'son_teklif')}</th>
      </tr></thead>
      <tbody>${veri.map((m) => `
        <tr class="tiklanir" data-id="${m.id}">
          <td style="font-weight:550">${kacis(m.unvan)}${bakiyeBayragi(m)}</td>
          ${yildizVar ? `<td style="white-space:nowrap">${ciroYildizi(m)}</td>` : ''}
          <td>${kacis(m.ulke || '—')}</td>
          <td>${kacis(m.yetkili || '—')}</td>
          <td style="color:var(--metin-2)">${kacis(m.temsilci || '—')}</td>
          <td style="color:var(--metin-2);font-size:12.5px">${kacis(m.odeme_kosulu || '—')}</td>
          <td class="sag sayi">${m.teklif_sayisi}</td>
          <td style="color:var(--metin-3)">${m.son_teklif ? tarih(m.son_teklif) : '—'}</td>
        </tr>`).join('')}</tbody></table></div>`;
    siralamayiBagla(liste, mSira, ciz);
    liste.querySelectorAll('[data-id]').forEach((tr) => {
      tr.onclick = () => git('musteri-detay', tr.dataset.id);
    });
  };

  kap.querySelector('#m-ara').oninput = gecikmeli((e) => yukle(e.target.value), 250);
  kap.querySelector('#m-yeni').onclick = async () => { if (await musteriFormu()) yukle(); };
  await yukle();
}

/**
 * Cari özeti. Şirket ve aracı defteri asla toplanmaz; iki ayrı blok olarak
 * yan yana durur. Net durum avans düşülmüş rakamdır: müşteri gerçekte ne
 * kadar borçlu, ya da bizde ne kadar parası duruyor.
 */
function cariBloku(c, coklu) {
  const araci = c.katman === 'ARACI';
  // Borç hangi para birimindeyse o para biriminde (USD ve EUR ayrı)
  const pbC = c.para_birimleri || { USD: c };

  return `
  <div class="kart">
    <div class="kart-bas">
      <h2>Cari hesap${coklu ? (araci ? ' · Aracı defteri' : ' · Şirket defteri') : ''}</h2>
      <div class="sag">
        ${coklu ? `<span class="katman-rozet ${araci ? 'araci' : 'sirket'}">${araci ? 'Aracı' : 'Şirket'}</span>` : ''}
        <span class="etiket et-notr">${c.teklif_sayisi} proforma</span>
        <span class="etiket et-notr">${c.tahsilat_sayisi} tahsilat</span>
      </div>
    </div>
    <div class="kart-govde">
      <div class="izgara iz-4">
        <div class="olcum${araci ? ' araci' : ''}">
          <div class="etiket">Toplam sipariş</div>
          <div class="deger">${cokPara(pbC, 'toplam')}</div>
          <div class="ipucu">taslak ve kayıp hariç</div></div>
        <div class="olcum${araci ? ' araci' : ''}">
          <div class="etiket">Tahsil edilen</div>
          <div class="deger">${cokPara(pbC, 'odenen')}</div>
          <div class="ipucu">proformalara dağıtılmış</div></div>
        <div class="olcum${araci ? ' araci' : ''} ${c.bakiye > 0.005 ? 'uyari' : ''}">
          <div class="etiket">Açık bakiye</div>
          <div class="deger">${cokPara(pbC, 'bakiye')}</div>
          <div class="ipucu">${c.acik.length} proforma açık</div></div>
        <div class="olcum${araci ? ' araci' : ''}">
          <div class="etiket">Cari avans</div>
          <div class="deger">${cokPara(pbC, 'avans')}</div>
          <div class="ipucu">henüz proformaya bağlanmadı</div></div>
      </div>

      ${netSeritleri(pbC)}

      ${(c.kalemler || c.acik).length ? `<div class="tablo-sar" style="margin-top:14px"><table class="t">
        <thead><tr><th>Proforma</th><th>Şirket</th><th>Tarih</th><th>Durum</th>
          <th class="sag">Tutar</th><th class="sag">Ödenen</th><th class="sag">Kalan</th></tr></thead>
        <tbody>${(c.kalemler || c.acik).map((t) => {
          // Kapanmış (bakiyesi kalmamış) proforma soluk görünür; açıklar öne çıkar
          const acik = t.bakiye > 0.005;
          return `<tr class="tiklanir" data-tid="${t.id}" ${acik ? '' : 'style="opacity:.55"'}>
          <td class="mono kalin">${kacis(t.teklif_no)}</td>
          <td><span class="etiket et-notr" style="color:${kacis(t.sirket_renk)}">${kacis(t.sirket_kod)}</span></td>
          <td>${tarih(t.tarih)}</td><td>${durumEtiketi(t.durum)}</td>
          <td class="sag sayi">${para(t.tutar, t.para_birimi)}</td>
          <td class="sag sayi" style="color:${t.odenen > 0.005 ? 'var(--yesil)' : 'var(--metin-3)'}">${para(t.odenen, t.para_birimi)}</td>
          <td class="sag sayi kalin" style="color:${acik ? 'var(--amber)' : 'var(--yesil)'}">${para(t.bakiye, t.para_birimi)}</td>
        </tr>`;
        }).join('')}</tbody>
      </table></div>`
      : `<div class="etiket et-yesil" style="margin-top:14px">Proforma yok</div>`}
    </div>
  </div>`;
}

export async function musteriKarti(kap, id) {
  const { musteri: m, teklifler, aktiviteler, cari = [] } = await api('/api/musteri/' + Number(id));
  const cokKatman = cari.length > 1;
  // Üst satırdaki özet: şirket kullanıcısına tek rakam, aracıya katman katman
  const ustOzet = cari.map((c) =>
    `${cokKatman ? (c.katman === 'ARACI' ? 'Aracı ' : 'Şirket ') : ''}açık ${cokPara(c.para_birimleri || { USD: c }, 'bakiye')}`).join(' · ');
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>${kacis(m.unvan)}</h1>
      <div class="alt">${kacis(m.ulke || '—')}${m.sehir ? ' · ' + kacis(m.sehir) : ''} · ${teklifler.length} teklif${ustOzet ? ' · ' + ustOzet : ''}</div></div>
    <div class="sag">
      <button class="dg dg-hayalet" onclick="vxGit('musteri')">← Liste</button>
      ${durum.kullanici.rol === 'ARACI' ? `
        <button class="dg dg-sade" id="m-araci-oto" style="color:var(--amber);border-color:rgba(180,83,9,.3)"
          title="İşaretliyse bu müşteri için açılan her şirket teklifinin aracı kopyası kendiliğinden oluşur">
          ◇ Aracı kopyası: ${m.araci_otomatik ? 'otomatik' : 'elle'}</button>` : ''}
      ${durum.kullanici.rol !== 'OFIS' ? '<button class="dg dg-sade" id="m-cari" title="Proforma ve ödemeler tarih sırasıyla; ödeme de oradan girilir">Cari ekstre</button>' : ''}
      <button class="dg dg-sade" id="m-not">＋ Not</button>
      <button class="dg dg-sade" id="m-duzenle">Düzenle</button>
      <button class="dg dg-ana" id="m-teklif">＋ Teklif oluştur</button>
    </div>
  </div>
  <div class="icerik">
    <div class="izgara" style="grid-template-columns:minmax(0,1fr) 300px;align-items:start">
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        ${cari.length ? cari.map((c) => cariBloku(c, cokKatman)).join('')
          : bosKutu('Cari hareket yok', 'Bu müşteri için henüz proforma ya da tahsilat yok.')}

        <div class="kart">
          <div class="kart-bas"><h2>Teklifler</h2></div>
          <div class="kart-govde sıkı">
            ${teklifler.length ? `<div class="tablo-sar"><table class="t">
              <thead><tr><th>Teklif No</th>${durum.kullanici.rol === 'ARACI' ? '<th>Katman</th>' : ''}
                <th>Şirket</th><th>Tarih</th><th>Durum</th></tr></thead>
              <tbody>${teklifler.map((t) => `
                <tr class="tiklanir" data-tid="${t.id}">
                  <td class="mono kalin">${kacis(t.teklif_no)}</td>
                  ${durum.kullanici.rol === 'ARACI' ? `<td><span class="katman-rozet ${t.katman === 'ARACI' ? 'araci' : 'sirket'}" style="font-size:10px;padding:2px 8px">${t.katman === 'ARACI' ? 'Aracı' : 'Şirket'}</span></td>` : ''}
                  <td><span class="etiket et-notr" style="color:${kacis(t.sirket_renk)}">${kacis(t.sirket_kod)}</span></td>
                  <td>${tarih(t.tarih)}</td><td>${durumEtiketi(t.durum)}</td>
                </tr>`).join('')}</tbody></table></div>`
              : bosKutu('Teklif yok', 'Bu müşteri için henüz teklif oluşturulmadı.')}
          </div>
        </div>

        <div class="kart">
          <div class="kart-bas"><h2>Hareketler</h2></div>
          <div class="kart-govde sıkı">
            ${aktiviteler.length ? `<div class="tablo-sar"><table class="t">
              <thead><tr><th>Zaman</th><th>İşlem</th><th>Not</th><th>Kullanıcı</th></tr></thead>
              <tbody>${aktiviteler.map((a) => `<tr>
                <td style="color:var(--metin-3);white-space:nowrap">${tarihSaat(a.tarih)}</td>
                <td>${kacis(a.tip)}</td><td style="color:var(--metin-2)">${kacis(a.notlar || '')}</td>
                <td style="color:var(--metin-3)">${kacis(a.kullanici || '')}</td></tr>`).join('')}</tbody>
            </table></div>` : bosKutu('Hareket yok')}
          </div>
        </div>
      </div>

      <div class="ray">
        <div class="kart"><div class="kart-bas"><h2>Kart bilgileri</h2></div>
          <div class="kart-govde" style="padding:16px 18px">
            ${[['Ünvan', m.unvan], ['Ülke', m.ulke], ['Şehir', m.sehir], ['Adres', m.adres],
               ['Vergi no', m.vergi_no], ['Yetkili', m.yetkili], ['E-posta', m.email],
               ['Telefon', m.telefon], ['Temsilci', m.temsilci], ['Ödeme koşulu', m.odeme_kosulu],
               ['Para birimi', m.para_birimi],
               ['Risk limiti', m.risk_limiti ? usd(m.risk_limiti, 0) : null]]
              .filter(([, v]) => v).map(([e, v]) =>
                `<div class="ozet-satir"><span class="e">${e}</span><span class="d" style="text-align:right;max-width:60%">${kacis(v)}</span></div>`).join('')}
            ${m.notlar ? `<div style="margin-top:12px;padding:11px;background:var(--yuzey-2);border-radius:9px;font-size:12.5px;line-height:1.55;color:var(--metin-2)">${kacis(m.notlar)}</div>` : ''}
          </div>
        </div>
      </div>
    </div>
  </div>`;

  kap.querySelectorAll('[data-tid]').forEach((tr) => {
    tr.onclick = () => git('teklif-detay', tr.dataset.tid);
  });
  kap.querySelector('#m-duzenle').onclick = async () => { if (await musteriFormu(m)) musteriKarti(kap, id); };
  const oto = kap.querySelector('#m-araci-oto');
  if (oto) oto.onclick = async () => {
    const yeni = !m.araci_otomatik;
    const tamam = await onay(yeni
      ? `${m.unvan} için bundan sonra açılan her şirket teklifinin aracı kopyası kendiliğinden oluşacak. Mevcut tekliflere dokunulmaz.`
      : `${m.unvan} için aracı kopyası artık kendiliğinden açılmayacak; gerektiğinde şirket teklifinde "Aracı kopyası oluştur" dersiniz.`,
      { baslik: 'Aracı kopyası ayarı', onayAdi: yeni ? 'Otomatik yap' : 'Elle yap', tehlike: false });
    if (!tamam) return;
    await api('/api/musteri/' + m.id, { method: 'PUT', govde: { araci_otomatik: yeni ? 1 : 0 } });
    bildir(yeni ? 'Aracı kopyası bu müşteri için otomatik' : 'Aracı kopyası bu müşteri için elle', 'basari');
    musteriKarti(kap, id);
  };
  kap.querySelector('#m-teklif').onclick = async () => {
    const yeni = await api('/api/teklif', { govde: { musteri_id: m.id } });
    git('teklif-detay', String(yeni.teklif.id));
  };
  { const c = kap.querySelector('#m-cari'); if (c) c.onclick = () => git('tahsilat-cari', `SIRKET:${m.id}`); }
  kap.querySelector('#m-not').onclick = () => {
    pencere({ baslik: 'Not ekle',
      govde: `<div class="alan"><label>Not</label><textarea id="nt" rows="4"></textarea></div>`,
      dugmeler: [{ ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Kaydet', sinif: 'dg-ana', tik: async () => {
          const n = document.getElementById('nt').value.trim();
          if (!n) return false;
          await api('/api/aktivite', { govde: { musteri_id: m.id, tip: 'Not', notlar: n } });
          bildir('Not eklendi', 'basari'); musteriKarti(kap, id);
        } }] });
  };
}

/* Bakiye bayrağı (13.12.2026): şirket hesabının net bakiyesi. Kırmızı:
   müşteri bize borçlu. Yeşil: müşterinin lehine bakiye (fazla ödeme/avans).
   Sıfır bakiye bayraksız. Renk sunucudan gelir (lib/musteri-ozet.mjs). */
function bakiyeBayragi(m) {
  if (!m.bakiye_bayrak) return '';
  const kirmizi = m.bakiye_bayrak === 'kirmizi';
  const ipucu = kirmizi ? `Müşteri borçlu: ${usd(m.bakiye_net)}` : `Müşteri lehine: ${usd(-m.bakiye_net)}`;
  return ` <span class="bakiye-bayrak" title="${kacis(ipucu)}" aria-label="${kacis(ipucu)}"
    style="color:var(${kirmizi ? '--kirmizi' : '--yesil'});margin-left:6px;font-size:14px">⚑</span>`;
}

/* Ciro yıldızı: cirosu olan müşteriler beş eşit dilime bölünür; en yüksek
   %20 beş yıldız. Cirosu olmayan müşteride yıldız yok. */
function ciroYildizi(m) {
  if (!m.yildiz) return '<span style="color:var(--metin-3)">—</span>';
  return `<span title="Ciro: ${kacis(usd(m.ciro_usd, 0))}" aria-label="${m.yildiz} yıldız"
    style="color:var(--amber);letter-spacing:1px">${'★'.repeat(m.yildiz)}<span style="color:var(--metin-3);opacity:.45">${'★'.repeat(5 - m.yildiz)}</span></span>`;
}

/** Müşteri ekleme/düzenleme penceresi. Kaydedilen müşteriyi döndürür. */
export function musteriFormu(mevcut = null) {
  return new Promise((coz) => {
    const m = mevcut || {};
    const a = (id, etiket, deger = '', tip = 'text') =>
      `<div class="alan"><label>${etiket}</label><input id="${id}" type="${tip}" value="${kacis(deger ?? '')}"></div>`;
    pencere({
      baslik: mevcut ? 'Müşteriyi düzenle' : 'Yeni müşteri',
      genis: true,
      govde: `
        <div class="izgara iz-2">
          ${a('mf-unvan', 'Ünvan * <span style="font-weight:400;color:var(--metin-3)">(büyük harf, İngilizce karakterle kaydedilir)</span>', m.unvan)}
          ${a('mf-ulke', 'Ülke', m.ulke)}
          ${a('mf-sehir', 'Şehir', m.sehir)}
          ${a('mf-vergi', 'Vergi no', m.vergi_no)}
          ${a('mf-yetkili', 'Yetkili kişi', m.yetkili)}
          ${a('mf-email', 'E-posta', m.email, 'email')}
          ${a('mf-telefon', 'Telefon', m.telefon)}
          ${a('mf-temsilci', 'Bizim temsilci', m.temsilci)}
        </div>
        <div class="alan" style="margin-top:12px"><label>Adres</label>
          <textarea id="mf-adres" rows="2">${kacis(m.adres || '')}</textarea></div>
        <div class="izgara iz-3" style="margin-top:12px">
          <div class="alan"><label>Ödeme koşulu</label>
            <select id="mf-odeme">${['100% TT In Advance', 'Cash Before Delivery', '30 Days After Shipment',
              '50% Advance, 50% Upon Shipment', 'L/C at Sight']
              .map((x) => `<option ${x === m.odeme_kosulu ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div class="alan"><label>Para birimi</label>
            <select id="mf-pb">${['USD', 'EUR', 'TRY'].map((x) => `<option ${x === m.para_birimi ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          ${a('mf-risk', 'Risk limiti ($)', m.risk_limiti || 0, 'number')}
        </div>
        <div class="alan" style="margin-top:12px"><label>Notlar</label>
          <textarea id="mf-notlar" rows="2">${kacis(m.notlar || '')}</textarea></div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet', tik: () => coz(null) },
        { ad: mevcut ? 'Güncelle' : 'Kaydet', sinif: 'dg-ana', tik: async () => {
          const v = (id) => document.getElementById(id).value.trim();
          if (!v('mf-unvan')) { bildir('Ünvan zorunlu', 'hata'); return false; }
          const govde = {
            unvan: v('mf-unvan'), ulke: v('mf-ulke'), sehir: v('mf-sehir'), vergi_no: v('mf-vergi'),
            yetkili: v('mf-yetkili'), email: v('mf-email'), telefon: v('mf-telefon'),
            temsilci: v('mf-temsilci'), adres: v('mf-adres'),
            odeme_kosulu: v('mf-odeme'), para_birimi: v('mf-pb'),
            risk_limiti: Number(v('mf-risk')) || 0, notlar: v('mf-notlar'),
          };
          const sonuc = mevcut
            ? await api('/api/musteri/' + mevcut.id, { method: 'PUT', govde })
            : await api('/api/musteri', { govde });
          bildir(mevcut ? 'Müşteri güncellendi' : 'Müşteri eklendi', 'basari');
          coz(sonuc);
        } },
      ],
    });
  });
}
