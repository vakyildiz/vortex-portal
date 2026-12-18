/* Vortex — Teklif takibi
 *
 * Gönderilen teklif 3, 7 ve 11. günlerde hatırlatılır. Hatırlatma yapıldığında
 * kanal (WhatsApp, e-posta...), müşterinin yanıtı ve not kaydedilir. Takip
 * şirket teklifine bağlıdır; aracı kopyası kaynağının takibini gösterir.
 *
 * Hazır hatırlatma metni İngilizcedir ve yalnız teklif numarası, tarih ve
 * geçerlilik içerir: maliyet, marj ya da tedarikçi bilgisi metne girmez.
 */
import { durum, api, para, kisaUsd, sayi, tarih, kacis, bildir, pencere, onay } from './cekirdek.js';
import { git } from './app.js';

const ERTELE_ANAHTAR = () => 'bsp_takip_ertele_' + (durum.kullanici ? durum.kullanici.kod : '');
const ACILIS_ANAHTAR = () => 'bsp_takip_acilis_' + (durum.kullanici ? durum.kullanici.kod : '');
let denetimZamanlayici = null;

/* ── HAZIR METİN ─────────────────────────────────────────────────────── */
const ingTarih = (s) => {
  if (!s) return '';
  const d = new Date(String(s).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(+d) ? String(s)
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};

function hatirlatmaMetni(x, asama) {
  const hitap = x.musteri_yetkili ? `Dear ${x.musteri_yetkili},` : 'Dear Sir/Madam,';
  const imza = `Best regards,\n${durum.kullanici.ad}${x.sirket_ad ? '\n' + x.sirket_ad : ''}`;
  const teklif = `our offer ${x.teklif_no} dated ${ingTarih(x.tarih)}`;
  let govde;
  if (asama >= 11) {
    govde = `We have not yet received your feedback on ${teklif}. If any prices, quantities or terms `
      + 'need to be revised, we would be glad to prepare an updated offer for you.';
  } else if (asama >= 7) {
    govde = `I would like to follow up on ${teklif}.`
      + (x.gecerlilik_bitis ? ` Please note that the offer is valid until ${ingTarih(x.gecerlilik_bitis)}.` : '')
      + ' Kindly let us know your feedback so that we can proceed with the order planning.';
  } else {
    govde = `I hope this message finds you well. I would like to follow up on ${teklif}. `
      + 'Please let me know if you have any questions or need any further information.';
  }
  return `${hitap}\n\n${govde}\n\n${imza}`;
}

function telefonRakam(t) {
  let r = String(t || '').replace(/\D/g, '');
  if (r.startsWith('00')) r = r.slice(2);
  return r.length >= 8 ? r : '';
}

const asamaAdi = (a) => (a === 'ozel' ? 'belirlenen tarih' : `${a}. gün`);

/* ── HATIRLATMA FORMU ───────────────────────────────────────────────── */
/**
 * x: takip listesindeki satır ya da teklif takip cevabı (+ teklif bilgisi).
 * sonra(cevap): kayıt sonrası çağrılır.
 */
export function takipFormuPenceresi(x, sabit, sonra) {
  const asama = x.simdiki_asama || 0;
  const metin = hatirlatmaMetni(x, asama);
  const tel = telefonRakam(x.musteri_telefon);
  const varsayilanKanal = x.gonderim_kanali || 'WhatsApp';
  const araciUyari = durum.kullanici.rol === 'ARACI' && (x.kok_katman || x.katman) === 'SIRKET';

  pencere({
    baslik: `Hatırlatma · ${x.teklif_no}`,
    genis: true,
    govde: `
      <div style="font-size:13px;color:var(--metin-2);margin-bottom:12px">
        ${x.musteri_unvan ? `<b style="color:var(--metin)">${kacis(x.musteri_unvan)}</b> · ` : ''}gönderim ${tarih(x.gonderim_tarihi)}${x.gonderim_kanali ? ' (' + kacis(x.gonderim_kanali) + ')' : ''}
        · ${sayi(x.gun)} gün önce
        ${x.gecerlilik_bitis ? ` · geçerlilik ${tarih(x.gecerlilik_bitis)}
          ${x.gecerlilik_doldu ? '<span class="etiket et-kirmizi">doldu</span>' : ''}` : ''}
      </div>
      ${x.gecerlilik_doldu ? `<div class="uyari-serit dikkat" style="margin-bottom:12px;font-size:12.5px">
        <span class="ikon">⚠</span><div>Teklifin geçerliliği doldu. Müşteri onay verirse fiyatı ve kuru
        kontrol edip geçerliliği uzatın.</div></div>` : ''}
      ${araciUyari ? `<div class="uyari-serit bilgi" style="margin-bottom:12px;font-size:12.5px">
        <span class="ikon">ⓘ</span><div>Bu takip şirket teklifine yazılır ve şirket tarafında da görünür.
        Nota aracı fiyatı yazmayın.</div></div>` : ''}

      <div class="alan"><label>Hazır hatırlatma metni (${asama ? asama + '. gün' : 'genel'})</label>
        <textarea id="tk-metin" rows="7" style="font-size:12.5px">${kacis(metin)}</textarea>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
          <button class="dg dg-sade dg-k" id="tk-kopyala">Metni kopyala</button>
          ${tel ? '<button class="dg dg-sade dg-k" id="tk-wa">WhatsApp\'ta aç</button>' : ''}
          ${x.musteri_email ? '<button class="dg dg-sade dg-k" id="tk-mail">E-posta taslağı aç</button>' : ''}
          ${!tel && !x.musteri_email ? '<span class="yardim">Müşteri kartında telefon ya da e-posta yok.</span>' : ''}
        </div>
        <span class="yardim">Mesajı siz gönderirsiniz; portal hiçbir şey göndermez.</span>
      </div>

      <div class="alan" style="margin-top:14px"><label>Hatırlatmayı nereden yaptınız?</label>
        <div class="gorunum-secici" id="tk-kanal" style="display:inline-flex;flex-wrap:wrap">
          ${sabit.kanallar.map((k) => `<button type="button" data-kanal="${kacis(k)}"
            class="${k === varsayilanKanal ? 'aktif' : ''}">${kacis(k)}</button>`).join('')}
        </div>
      </div>
      <div class="izgara iz-2" style="margin-top:12px">
        <div class="alan"><label>Müşterinin yanıtı</label>
          <select id="tk-sonuc">${sabit.sonuclar.map((s) => `<option>${kacis(s)}</option>`).join('')}</select></div>
        <div class="alan"><label>Sonraki hatırlatma (isteğe bağlı)</label>
          <input type="date" id="tk-sonraki" min="${yarin()}">
          <span class="yardim">Boş bırakılırsa sıradaki gün (3 / 7 / 11) esas alınır.</span></div>
      </div>
      <div class="alan" style="margin-top:12px"><label>Not</label>
        <textarea id="tk-not" rows="2" placeholder="Müşteri ne dedi, ne söz verildi…"></textarea></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Hatırlatma yapıldı', sinif: 'dg-ana', tik: async () => {
        const ortu = document.getElementById('ortu');
        const kanal = ortu.querySelector('#tk-kanal button.aktif')?.dataset.kanal;
        if (!kanal) { bildir('Kanal seçin', 'hata'); return false; }
        const govde = {
          kanal,
          sonuc: ortu.querySelector('#tk-sonuc').value,
          notlar: ortu.querySelector('#tk-not').value.trim(),
          sonraki_tarih: ortu.querySelector('#tk-sonraki').value || null,
        };
        if (govde.sonuc === 'Ertelendi' && !govde.sonraki_tarih) {
          bildir('Ertelendiyse ne zaman tekrar arayacağınızı seçin', 'hata'); return false;
        }
        let c;
        try { c = await api(`/api/teklif/${x.id}/takip`, { govde }); }
        catch (e) { bildir(e.message, 'hata'); return false; }
        bildir(`${x.teklif_no} hatırlatması kaydedildi`
          + (c.siradaki && c.durum === 'Gönderildi' ? ` · sıradaki ${tarih(c.siradaki.tarih)}` : ''), 'basari');
        // Kapanış sonrası ardışık pencere açılabilsin diye bir sonraki turda
        setTimeout(() => sonucaGoreDurum(c, govde, sonra), 50);
      } },
    ],
    acilis: (p) => {
      p.querySelectorAll('[data-kanal]').forEach((b) => {
        b.onclick = () => {
          p.querySelectorAll('[data-kanal]').forEach((y) => y.classList.remove('aktif'));
          b.classList.add('aktif');
        };
      });
      const metinEl = () => p.querySelector('#tk-metin').value;
      p.querySelector('#tk-kopyala').onclick = async () => {
        try { await navigator.clipboard.writeText(metinEl()); bildir('Metin kopyalandı', 'basari'); }
        catch { p.querySelector('#tk-metin').select(); bildir('Kopyalanamadı, metni seçip kopyalayın', 'hata'); }
      };
      const wa = p.querySelector('#tk-wa');
      if (wa) wa.onclick = () => {
        window.open(`https://wa.me/${tel}?text=${encodeURIComponent(metinEl())}`, '_blank', 'noopener');
        secKanal(p, 'WhatsApp');
      };
      const ml = p.querySelector('#tk-mail');
      if (ml) ml.onclick = () => {
        location.href = `mailto:${encodeURIComponent(x.musteri_email)}?subject=${encodeURIComponent('Offer ' + x.teklif_no)}`
          + `&body=${encodeURIComponent(metinEl())}`;
        secKanal(p, 'E-posta');
      };
    },
  });
}

function secKanal(p, k) {
  p.querySelectorAll('[data-kanal]').forEach((y) => y.classList.toggle('aktif', y.dataset.kanal === k));
}

function yarin() {
  const t = new Date(Date.now() + 864e5);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** Yanıt "revizyon" ya da "olumsuz" ise teklif durumu da güncellensin mi? */
async function sonucaGoreDurum(c, govde, sonra) {
  if (c.durum === 'Gönderildi' && govde.sonuc === 'Revizyon istedi') {
    if (await onay('Müşteri revizyon istedi. Teklifi "Revize" durumuna alayım mı? Revize edip yeniden '
      + 'gönderdiğinizde hatırlatma günleri baştan sayılır.', { baslik: 'Revize', onayAdi: 'Revize yap', tehlike: false })) {
      try { await api(`/api/teklif/${c.kok_id}/durum`, { govde: { durum: 'Revize' } }); bildir('Durum: Revize', 'basari'); }
      catch (e) { bildir(e.message, 'hata'); }
    }
  } else if (c.durum === 'Gönderildi' && govde.sonuc === 'Olumsuz') {
    if (await onay('Müşteri olumsuz döndü. Teklifi "Kaybedildi" olarak işaretleyeyim mi? '
      + 'Nedeni olarak notunuz yazılır.', { baslik: 'Kaybedildi', onayAdi: 'Kaybedildi işaretle' })) {
      try {
        await api(`/api/teklif/${c.kok_id}/durum`,
          { govde: { durum: 'Kaybedildi', kayip_nedeni: govde.notlar || 'Hatırlatmada müşteri olumsuz döndü' } });
        bildir('Durum: Kaybedildi', 'basari');
      } catch (e) { bildir(e.message, 'hata'); }
    }
  }
  if (sonra) sonra(c);
}

/* ── AÇILIŞ HATIRLATMASI ─────────────────────────────────────────────
   Uygulama açılınca ve saatte bir: günü gelmiş hatırlatma varsa pencere.
   "Sonra" denirse iki saat, "Yarın" denirse ertesi sabaha kadar susar. */
function ertelendi() {
  try { return Number(localStorage.getItem(ERTELE_ANAHTAR()) || 0) > Date.now(); } catch { return false; }
}
function ertele(ms) {
  try { localStorage.setItem(ERTELE_ANAHTAR(), String(Date.now() + ms)); } catch { /* özel pencere */ }
}

/* Açılış penceresi varsayılan kapalıdır: kimsenin ekranında kendiliğinden
   açılmasın. Ayarlar > Görünüm'den açılır, tercih bu tarayıcıda saklanır. */
export function acilisHatirlatmaAcik() {
  try { return localStorage.getItem(ACILIS_ANAHTAR()) === '1'; } catch { return false; }
}
export function acilisHatirlatmaAyarla(acik) {
  try { localStorage.setItem(ACILIS_ANAHTAR(), acik ? '1' : ''); } catch { /* depolama kapalı */ }
}

export function takipDenetiminiBaslat() {
  if (denetimZamanlayici) clearInterval(denetimZamanlayici);
  denetimZamanlayici = null;
  if (!durum.kullanici || durum.kullanici.rol === 'TEDARIK') return;
  if (!acilisHatirlatmaAcik()) return;
  setTimeout(() => takipHatirlat(), 1200);
  denetimZamanlayici = setInterval(() => takipHatirlat(), 60 * 60 * 1000);
}

export async function takipHatirlat(zorla = false, { bosSessiz = false } = {}) {
  if (!zorla && ertelendi()) return;
  // Kullanıcı başka bir pencerede çalışıyorsa araya girme
  if (!zorla && document.getElementById('ortu')?.classList.contains('acik')) return;
  let v;
  try { v = await api('/api/takip'); } catch { return; }
  const bekleyen = v.teklifler.filter((x) => x.bekliyor);
  if (!bekleyen.length) { if (zorla && !bosSessiz) bildir('Bekleyen hatırlatma yok', 'basari'); return; }

  pencere({
    baslik: `Teklif hatırlatmaları · ${bekleyen.length}`,
    genis: true,
    govde: `
      <div style="font-size:13px;color:var(--metin-2);margin-bottom:12px">
        Hatırlatma günü gelmiş teklifler. Müşteriye ulaştıktan sonra <b>Hatırlattım</b> deyip kanalı ve yanıtı kaydedin.</div>
      <div class="tablo-sar"><table class="t">
        <thead><tr><th>Teklif</th><th>Müşteri</th><th class="sag">Tutar</th><th>Gönderim</th>
          <th>Hatırlatma</th><th>Son temas</th><th></th></tr></thead>
        <tbody>${bekleyen.map((x, i) => `<tr>
          <td class="mono kalin" style="white-space:nowrap">${kacis(x.teklif_no)}</td>
          <td>${kacis(x.musteri_unvan || '—')}</td>
          <td class="sag sayi">${para(x.tutar, x.para_birimi)}</td>
          <td style="font-size:12px;white-space:nowrap">${tarih(x.gonderim_tarihi)} · ${sayi(x.gun)} gün</td>
          <td><span class="etiket ${x.gecikme > 0 ? 'et-kirmizi' : 'et-amber'}">${asamaAdi(x.siradaki.asama)}${x.gecikme > 0 ? ` · ${x.gecikme} gün gecikti` : ''}</span>
            ${x.gecerlilik_doldu ? '<span class="etiket et-kirmizi">geçerlilik doldu</span>' : ''}</td>
          <td style="font-size:12px;color:var(--metin-2)">${sonTemas(x)}</td>
          <td class="sag" style="white-space:nowrap">
            <button class="dg dg-ana dg-k" data-tk-yap="${i}">Hatırlattım</button>
            <button class="dg dg-hayalet dg-k" data-tk-ac="${x.id}">Aç</button></td>
        </tr>`).join('')}</tbody>
      </table></div>`,
    dugmeler: [
      { ad: 'Yarın hatırlat', sinif: 'dg-hayalet', tik: () => { ertele(yarinSabahaKadar()); } },
      { ad: '2 saat sonra', sinif: 'dg-sade', tik: () => { ertele(2 * 3600 * 1000); } },
    ],
    acilis: (p) => {
      p.querySelectorAll('[data-tk-yap]').forEach((b) => {
        b.onclick = () => takipFormuPenceresi(bekleyen[Number(b.dataset.tkYap)], v,
          () => takipHatirlat(true, { bosSessiz: true }).then(() => tazeleAcikEkran()));
      });
      p.querySelectorAll('[data-tk-ac]').forEach((b) => {
        b.onclick = () => { document.querySelector('#ortu [data-kapat]')?.click(); git('teklif-detay', b.dataset.tkAc); };
      });
    },
  });
}

function yarinSabahaKadar() {
  const t = new Date();
  t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
  return t.getTime() - Date.now();
}

function sonTemas(x) {
  const s = x.son_kayit;
  if (!s) return '<span style="color:var(--metin-3)">temas yok</span>';
  return `${tarih(s.yerel_tarih)} · ${kacis(s.kanal || '')} · ${kacis(s.sonuc || '')}`;
}

/** Gösterge açıksa açık teklifler bölümünü tazeler. */
function tazeleAcikEkran() {
  const el = document.getElementById('acik-teklifler');
  if (el) acikTekliflerYukle(el);
}

/* ── ANA EKRAN: AÇIK TEKLİFLER ──────────────────────────────────────── */
export async function acikTekliflerYukle(el) {
  let v;
  try { v = await api('/api/takip'); } catch { el.innerHTML = ''; return; }
  el.innerHTML = acikTekliflerHtml(v);
  el.querySelectorAll('[data-tk-satir]').forEach((tr) => {
    tr.onclick = (e) => { if (!e.target.closest('button')) git('teklif-detay', tr.dataset.tkSatir); };
  });
  el.querySelectorAll('[data-tk-yap]').forEach((b) => {
    b.onclick = () => takipFormuPenceresi(v.teklifler[Number(b.dataset.tkYap)], v, () => acikTekliflerYukle(el));
  });
  const h = el.querySelector('#tk-hepsi');
  if (h) h.onclick = () => takipHatirlat(true);
}

function acikTekliflerHtml(v) {
  const l = v.teklifler;
  const gonderilen = l.filter((x) => x.durum === 'Gönderildi');
  // Toplam USD karşılığıdır: EUR teklif paritesiyle çevrilir
  const toplam = l.reduce((a, x) => a + x.tutar * (x.usd_paritesi || 1), 0);
  const araciMi = durum.kullanici.rol === 'ARACI';
  // Önce günü gelenler, sonra karar bekleyenler, sonra revize, sonra diğerleri
  const oncelik = (x) => (x.bekliyor ? 0 : x.karar ? 1 : x.durum === 'Revize' ? 2 : 3);
  const sirali = l.map((x, i) => ({ x, i }))
    .sort((a, b) => oncelik(a.x) - oncelik(b.x) || (b.x.gecikme - a.x.gecikme) || (b.x.gun - a.x.gun));

  return `
  <div class="kart">
    <div class="kart-bas"><h2>Açık teklifler</h2>
      <div class="sag">
        ${v.bekleyen ? `<span class="etiket et-kirmizi">${v.bekleyen} hatırlatma bekliyor</span>` : ''}
        <span class="etiket et-notr">${gonderilen.length} gönderildi${l.length > gonderilen.length ? ` · ${l.length - gonderilen.length} revize` : ''} · ${kisaUsd(toplam)}</span>
        ${v.bekleyen ? '<button class="dg dg-hayalet dg-k" id="tk-hepsi">Hatırlatmalar</button>' : ''}
      </div>
    </div>
    <div class="kart-govde sıkı">
      ${l.length ? `<div class="tablo-sar"><table class="t">
        <thead><tr><th>Teklif</th><th>Müşteri</th><th class="sag">Tutar</th><th>Gönderim</th>
          <th>Son temas</th><th>Sıradaki</th><th></th></tr></thead>
        <tbody>${sirali.map(({ x, i }) => `<tr data-tk-satir="${x.id}" style="cursor:pointer">
          <td class="mono kalin" style="white-space:nowrap">${kacis(x.teklif_no)}
            ${araciMi && x.araci_teklif_no ? `<div style="font-size:11px;color:var(--amber)">${kacis(x.araci_teklif_no)} · ${para(x.araci_tutar, x.para_birimi)}</div>` : ''}
            ${x.katman === 'ARACI' ? '<div style="font-size:11px;color:var(--amber)">aracı</div>' : ''}</td>
          <td>${kacis(x.musteri_unvan || '—')}</td>
          <td class="sag sayi">${para(x.tutar, x.para_birimi)}</td>
          <td style="font-size:12px;white-space:nowrap">${x.durum === 'Revize' ? '<span class="etiket et-mor">revize</span>'
            : `${tarih(x.gonderim_tarihi)} · ${sayi(x.gun)} gün${x.gonderim_kanali ? `<div style="color:var(--metin-3)">${kacis(x.gonderim_kanali)}</div>` : ''}`}</td>
          <td style="font-size:12px;color:var(--metin-2)">${sonTemas(x)}
            ${x.son_kayit && x.son_kayit.notlar ? `<div style="color:var(--metin-3);max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${kacis(x.son_kayit.notlar)}">${kacis(x.son_kayit.notlar)}</div>` : ''}</td>
          <td style="font-size:12px">${siradakiEtiket(x)}</td>
          <td class="sag">${x.durum === 'Gönderildi' ? `<button class="dg ${x.bekliyor ? 'dg-ana' : 'dg-hayalet'} dg-k" data-tk-yap="${i}">Hatırlattım</button>` : ''}</td>
        </tr>`).join('')}</tbody>
      </table></div>`
      : '<div style="padding:16px 18px;font-size:13px;color:var(--metin-3)">Gönderilmiş ve yanıt bekleyen teklif yok. Teklif ekranında durumu "Gönderildi" yaptığınızda burada izlenir.</div>'}
    </div>
  </div>`;
}

function siradakiEtiket(x) {
  if (x.durum === 'Revize') return '<span class="etiket et-mor">sıra bizde: revize edip gönder</span>';
  const ek = x.gecerlilik_doldu ? ' <span class="etiket et-kirmizi">geçerlilik doldu</span>' : '';
  if (x.bekliyor) {
    return `<span class="etiket et-kirmizi">${asamaAdi(x.siradaki.asama)} · ${x.gecikme > 0 ? x.gecikme + ' gün gecikti' : 'bugün'}</span>${ek}`;
  }
  if (x.karar) return `<span class="etiket et-amber">karar ver: kaybedildi mi, yeni tarih mi?</span>${ek}`;
  if (x.siradaki) return `<span class="etiket et-notr">${asamaAdi(x.siradaki.asama)} · ${tarih(x.siradaki.tarih)}</span>${ek}`;
  return `<span class="etiket et-yesil">11. gün yapıldı</span>${ek}`;
}

/* ── TEKLİF EKRANI: TAKİP KARTI ─────────────────────────────────────── */
export async function takipKartiCiz(el, teklif) {
  if (!el) return;
  let c;
  try { c = await api(`/api/teklif/${teklif.id}/takip`); } catch { el.innerHTML = ''; return; }
  const ilgili = ['Gönderildi', 'Revize'].includes(c.durum) || c.kayitlar.length;
  if (!ilgili) { el.innerHTML = ''; return; }

  // Eskiden yeniye: bir günü kapatan ilk kayıt gösterilir
  const turKayitlari = c.kayitlar.filter((k) => k.yerel_tarih >= c.gonderim_tarihi).reverse();
  const gunKaydi = (g) => turKayitlari.find((k) => Number(k.asama) === g);
  const gunCip = (g) => {
    const k = gunKaydi(g) || (c.yapilan >= g ? turKayitlari.find((y) => Number(y.asama) >= g) : null);
    const hedef = c.gonderim_tarihi ? new Date(new Date(c.gonderim_tarihi + 'T00:00:00').getTime() + g * 864e5) : null;
    if (k) return `<span class="etiket et-yesil" title="${kacis((k.notlar || '') + ' · ' + (k.kullanici || ''))}">${g}. gün ✓ ${tarih(k.yerel_tarih)} · ${kacis(k.kanal || '')}</span>`;
    const bekliyor = c.bekliyor && c.siradaki && c.siradaki.asama === g;
    return `<span class="etiket ${bekliyor ? 'et-kirmizi' : 'et-notr'}">${g}. gün${hedef ? ' · ' + tarih(hedef.toISOString().slice(0, 10)) : ''}${bekliyor ? ' · bekliyor' : ''}</span>`;
  };
  const bilgi = { ...c, id: c.kok_id, teklif_no: c.kok_teklif_no, katman: c.kok_katman };

  // Kapalı başlar; hatırlatma bekliyorsa ya da karar gerekiyorsa açık gelir
  const acik = el.dataset.acik != null ? el.dataset.acik === '1' : !!(c.bekliyor || c.karar);
  el.innerHTML = `
  <details class="kart" style="margin-bottom:16px" ${acik ? 'open' : ''}>
    <summary class="kart-bas" style="cursor:pointer;list-style:none"><h2>Teklif takibi</h2>
      ${c.kayitlar.length ? `<span class="etiket et-notr">${c.kayitlar.length} kayıt</span>` : ''}
      <div class="sag">
        ${c.kok_id !== teklif.id ? `<span class="etiket et-notr">${kacis(c.kok_teklif_no)} üzerinden</span>` : ''}
        ${c.durum === 'Gönderildi' ? '<button class="dg dg-ana dg-k" id="tk-ekle">Hatırlatma kaydet</button>'
          : '<button class="dg dg-hayalet dg-k" id="tk-ekle">Not ekle</button>'}
      </div>
    </summary>
    <div class="kart-govde" style="padding:14px 18px">
      ${c.durum === 'Gönderildi' ? `
        <div style="font-size:13px;margin-bottom:10px">Gönderim <b>${tarih(c.gonderim_tarihi)}</b>
          ${c.gonderim_kanali ? ' · ' + kacis(c.gonderim_kanali) : ''} · ${sayi(c.gun)} gün
          ${c.gecerlilik_bitis ? ` · geçerlilik ${tarih(c.gecerlilik_bitis)}
            ${c.gecerlilik_doldu ? '<span class="etiket et-kirmizi">doldu</span>' : ''}` : ''}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:${c.kayitlar.length ? 12 : 0}px">
          ${c.gunler.map(gunCip).join('')}
          ${c.siradaki && c.siradaki.asama === 'ozel'
            ? `<span class="etiket ${c.bekliyor ? 'et-kirmizi' : 'et-mavi'}">belirlenen tarih · ${tarih(c.siradaki.tarih)}</span>` : ''}
          ${c.karar ? '<span class="etiket et-amber">11. gün geçti: kaybedildi mi, yeni tarih mi?</span>' : ''}
        </div>`
      : c.durum === 'Revize' ? '<div class="etiket et-mor" style="margin-bottom:10px">Revize: yeniden gönderdiğinizde hatırlatma günleri baştan sayılır</div>' : ''}
      ${c.kayitlar.length ? `<div class="tablo-sar"><table class="t">
        <thead><tr><th>Tarih</th><th>Gün</th><th>Kanal</th><th>Yanıt</th><th>Not</th><th>Sonraki</th><th>Kim</th></tr></thead>
        <tbody>${c.kayitlar.map((k) => `<tr>
          <td style="white-space:nowrap;font-size:12px">${tarih(k.yerel_tarih)}</td>
          <td style="font-size:12px">${Number(k.asama) ? k.asama + '.' : '—'}</td>
          <td style="font-size:12px">${kacis(k.kanal || '')}</td>
          <td style="font-size:12px">${kacis(k.sonuc || '')}</td>
          <td style="font-size:12px">${kacis(k.notlar || '')}</td>
          <td style="font-size:12px;white-space:nowrap">${k.sonraki_tarih ? tarih(k.sonraki_tarih) : ''}</td>
          <td style="font-size:12px;color:var(--metin-3)">${kacis(k.kullanici || '')}</td>
        </tr>`).join('')}</tbody></table></div>` : ''}
    </div>
  </details>`;
  const det = el.querySelector('details');
  det.ontoggle = () => { el.dataset.acik = det.open ? '1' : '0'; };
  el.querySelector('#tk-ekle').onclick = (e) => {
    e.preventDefault();   // başlıktaki düğme bölmeyi açıp kapatmasın
    takipFormuPenceresi(bilgi, c, () => takipKartiCiz(el, teklif));
  };
}

/* ── GÖNDERİLDİ İŞARETLENİRKEN KANAL ────────────────────────────────── */
/** Teklif nasıl gönderildi? Seçilen kanal döner, "belirtmeden" için boş metin; vazgeçilirse null. */
export function gonderimKanaliSor() {
  const kanallar = ['WhatsApp', 'E-posta', 'Telefon', 'Yüz yüze', 'Diğer'];
  return new Promise((coz) => {
    let secim;
    pencere({
      baslik: 'Teklif nasıl gönderildi?',
      govde: `
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${kanallar.map((k) => `<button class="dg dg-sade" data-gk="${kacis(k)}">${kacis(k)}</button>`).join('')}
        </div>
        <div class="yardim" style="margin-top:12px">Hatırlatmalar 3, 7 ve 11. günlerde açılışta çıkar.
          Hazır hatırlatma metni bu kanaldan açılabilir.</div>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet' },
        { ad: 'Kanal belirtmeden işaretle', sinif: 'dg-sade', tik: () => { secim = ''; } },
      ],
      acilis: (p) => {
        p.querySelectorAll('[data-gk]').forEach((b) => {
          b.onclick = () => { secim = b.dataset.gk; document.querySelector('#ortu [data-kapat]')?.click(); };
        });
      },
      kapanista: () => coz(secim === undefined ? null : secim),
    });
  });
}
