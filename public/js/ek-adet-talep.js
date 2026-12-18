/* Vortex — Ek adet talepleri
 *
 * Personel ya da ajan talep açar; şirket kullanıcısı (yönetici) onaylar ya da
 * reddeder. Üç kanal aynı ekranı açar: e-posta bağlantısı ve telefon
 * bildirimi (?ac=ek-adet-talep&id=N) ile portal açılışındaki pencere. Karara
 * bağlanmış talep pencerede bir daha görünmez; ekranda kararıyla görünür.
 */
import { durum, api, sayi, tarihSaat, kacis, bildir, pencere } from './cekirdek.js';

const DURUM_RENK = { Bekliyor: 'et-amber', 'Onaylandı': 'et-yesil', Reddedildi: 'et-kirmizi' };
const et = (d) => `<span class="etiket ${DURUM_RENK[d] || 'et-notr'}">${kacis(d)}</span>`;
const sirketMi = () => durum.kullanici && durum.kullanici.rol === 'SIRKET';
// Bildirim: şirket kullanıcısına talepler, ofis kullanıcısına kendi taleplerinin kararı
const bildirimAlir = () => durum.kullanici && ['SIRKET', 'OFIS'].includes(durum.kullanici.rol);

/* ── Telefon bildirimi ─────────────────────────────────────────────────
   Servis çalışanı yalnız güvenli adreste (HTTPS) kurulur. iPhone'da bildirim
   için portal ana ekrandaki simgeden açılmış olmalı (iOS 16.4+). */
const destekli = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const anaEkranda = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iosMu = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

export function servisCalisaniKur(git) {
  if (!window.isSecureContext || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('servis çalışanı:', e.message));
  // Portal açıkken bildirime dokunulursa talep bu pencerede açılır
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (!e.data || e.data.tur !== 'ac') return;
    const q = new URL(e.data.url).searchParams;
    if (q.get('ac') === 'ek-adet-talep' && Number(q.get('id'))) git('ek-adet-talep', Number(q.get('id')));
  });
}

/** Bu cihaz için bildirim durumu: 'acik' | 'kapali' | 'reddedildi' | 'anaekran' | 'yok'. */
async function bildirimDurumu() {
  if (!bildirimAlir()) return 'yok';
  if (!destekli()) return iosMu() && window.isSecureContext && !anaEkranda() ? 'anaekran' : 'yok';
  if (Notification.permission === 'denied') return 'reddedildi';
  try {
    const reg = await navigator.serviceWorker.ready;
    const ab = await reg.pushManager.getSubscription();
    return ab && Notification.permission === 'granted' ? 'acik' : 'kapali';
  } catch { return 'kapali'; }
}

async function bildirimiAc() {
  const { anahtar } = await api('/api/push/anahtar');
  if (!anahtar) { bildir('Sunucuda bildirim anahtarı tanımlı değil', 'hata'); return false; }
  const izin = await Notification.requestPermission();
  if (izin !== 'granted') { bildir('Bildirim izni verilmedi', 'hata'); return false; }
  const reg = await navigator.serviceWorker.ready;
  const ham = atob(anahtar.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((anahtar.length + 3) % 4));
  const ab = await reg.pushManager.subscribe({ userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(ham, (c) => c.charCodeAt(0)) });
  const j = ab.toJSON();
  await api('/api/push/abone', { govde: { endpoint: j.endpoint, keys: j.keys,
    cihaz: `${iosMu() ? 'iOS' : navigator.platform || ''} · ${navigator.userAgent.slice(0, 80)}` } });
  bildir(`Bu cihazda ${sirketMi() ? 'talep' : 'karar'} bildirimleri açık`, 'basari');
  return true;
}

/** Bildirim satırı: açıksa bilgi, kapalıysa düğme, ana ekran gerekiyorsa yönerge. */
async function bildirimSatiri(kap) {
  const yer = kap.querySelector('[data-bildirim]');
  if (!yer) return;
  const d = await bildirimDurumu();
  yer.innerHTML = d === 'acik' ? `<span class="yardim">Bu cihazda ${sirketMi() ? 'talep' : 'karar'} bildirimleri açık.</span>`
    : d === 'kapali' ? '<button class="dg dg-sade" data-bildirim-ac>Bu cihazda bildirimleri aç</button>'
    : d === 'reddedildi' ? '<span class="yardim">Bildirim izni bu cihazda kapatılmış; telefon ayarlarından Vortex için açabilirsiniz.</span>'
    : d === 'anaekran' ? '<span class="yardim">Telefon bildirimi için Safari\'de Paylaş > Ana Ekrana Ekle ile simgeyi ekleyip portalı oradan açın.</span>'
    : '';
  const b = yer.querySelector('[data-bildirim-ac]');
  if (b) b.onclick = async () => {
    b.disabled = true;
    try { if (await bildirimiAc()) bildirimSatiri(kap); } catch (e) { bildir('Bildirim açılamadı: ' + e.message, 'hata'); }
    finally { b.disabled = false; }
  };
}

const adetSatiri = (t) => `<b>${sayi(t.mevcut_adet)}</b> mevcut · <b>+${sayi(t.ek_adet)}</b> ek · <b>${sayi(t.yeni_adet)}</b> yeni`;

/* ── Açılış penceresi ─────────────────────────────────────────────────── */
export async function bekleyenTalepPenceresi(git) {
  if (!sirketMi()) return;
  let liste;
  try { liste = await api('/api/ek-adet-talep?durum=Bekliyor'); } catch { return; }
  if (!liste.length) return;
  pencere({
    baslik: `Onay bekleyen ek adet talepleri · ${liste.length}`,
    govde: `${liste.map((t) => `
      <div class="kart" style="margin-bottom:10px"><div class="kart-govde">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <b class="mono">${kacis(t.teklif_no)}</b><span class="yardim">${kacis(t.musteri || '')}</span></div>
        <div style="margin:6px 0">${kacis(t.urun_adi)}</div>
        <div style="font-size:14px">${adetSatiri(t)}</div>
        <div class="yardim" style="margin:4px 0 8px">${kacis(t.talep_eden || '')} · ${tarihSaat(t.tarih)}${t.notlar ? ' · ' + kacis(t.notlar) : ''}</div>
        <button class="dg dg-ana" data-incele="${t.id}" style="width:100%">Talebi incele</button>
      </div></div>`).join('')}
      <div data-bildirim style="margin-top:6px"></div>`,
    dugmeler: [{ ad: 'Sonra', sinif: 'dg-hayalet' }],
    acilis: (pen) => {
      pen.querySelectorAll('[data-incele]').forEach((b) => {
        b.onclick = () => { document.querySelector('[data-kapat]')?.click(); git('ek-adet-talep', Number(b.dataset.incele)); };
      });
      bildirimSatiri(pen);
    },
  });
}

/* ── İnceleme ekranı: Onayla / Reddet ─────────────────────────────────── */
export async function talepEkrani(kap, id) {
  const t = await api('/api/ek-adet-talep/' + Number(id));
  const bekliyor = t.durum === 'Bekliyor';
  const degisti = bekliyor && Math.abs(Number(t.guncel_adet) - Number(t.mevcut_adet)) > 1e-9;
  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Ek adet talebi #${t.id}</h1><div class="alt">${kacis(t.teklif_no)} · ${kacis(t.musteri || '')}</div></div>
    <div class="sag">${et(t.durum)}</div>
  </div>
  <div class="icerik" style="max-width:640px">
    <div class="kart"><div class="kart-govde">
      <div class="yardim">Sipariş</div>
      <div style="margin-bottom:10px"><a href="#" data-siparis class="mono">${kacis(t.teklif_no)}</a> · ${kacis(t.siparis_durumu)}</div>
      <div class="yardim">Ürün</div><div style="margin-bottom:12px;font-size:15px"><b>${kacis(t.urun_adi)}</b></div>
      <div class="izgara iz-3" style="margin-bottom:12px">
        <div><div class="yardim">Mevcut</div><div style="font-size:22px">${sayi(t.mevcut_adet)}</div></div>
        <div><div class="yardim">Ek</div><div style="font-size:22px">+${sayi(t.ek_adet)}</div></div>
        <div><div class="yardim">Yeni</div><div style="font-size:22px"><b>${sayi(t.yeni_adet)}</b></div></div>
      </div>
      <div class="yardim">Talep eden: ${kacis(t.talep_eden || '')} · ${tarihSaat(t.tarih)}</div>
      ${t.notlar ? `<div style="margin-top:6px">${kacis(t.notlar)}</div>` : ''}
    </div></div>
    ${degisti ? `<div class="uyari-serit tehlike" style="margin-top:12px"><span class="ikon">⚠</span><div>
      Talep açıldığından beri siparişteki adet ${sayi(t.mevcut_adet)} → ${sayi(t.guncel_adet)} oldu. Onaylanamaz; reddedip yenisini açın.</div></div>` : ''}
    ${bekliyor && sirketMi() ? `
      <div class="kart" style="margin-top:12px"><div class="kart-govde">
        <div class="alan"><label>Not (isteğe bağlı)</label><input id="tk-not"></div>
        <div style="display:flex;gap:10px;margin-top:12px">
          <button class="dg dg-tehlike" id="tk-reddet" style="flex:1;padding:14px">Reddet</button>
          <button class="dg dg-ana" id="tk-onayla" style="flex:2;padding:14px" ${degisti ? 'disabled' : ''}>Onayla · ${sayi(t.yeni_adet)} adet</button>
        </div>
        <div class="yardim" style="margin-top:8px">Onayda sipariş ve bağlı aracı kaydı birlikte güncellenir, revize proforma oluşur.</div>
      </div></div>`
    : !bekliyor ? `
      <div class="kart" style="margin-top:12px"><div class="kart-govde">
        ${et(t.durum)} ${kacis(t.karar_veren || '')} · ${tarihSaat(t.karar_tarihi)}${t.karar_notu ? ' · ' + kacis(t.karar_notu) : ''}
        <div class="yardim" style="margin-top:6px">Bu talep karara bağlandı; yeniden işlenmez.</div>
      </div></div>` : ''}
    <div data-bildirim style="margin-top:14px"></div>
  </div>`;

  kap.querySelector('[data-siparis]').onclick = (e) => { e.preventDefault(); window.vxGit('teklif-detay', String(t.teklif_id)); };
  const karar = async (k, b) => {
    b.disabled = true;
    try {
      const r = await api(`/api/ek-adet-talep/${t.id}/karar`, { govde: { karar: k, notlar: kap.querySelector('#tk-not').value } });
      bildir(r.zaten_karar ? `Talep zaten ${r.talep.durum.toLowerCase()}` : `Talep ${r.talep.durum.toLowerCase()}`, 'basari');
    } catch (e) { bildir(e.message, 'hata'); }
    talepEkrani(kap, t.id);
  };
  const on = kap.querySelector('#tk-onayla'); if (on) on.onclick = () => karar('onayla', on);
  const red = kap.querySelector('#tk-reddet'); if (red) red.onclick = () => karar('reddet', red);
  bildirimSatiri(kap);
}

/* ── Personel: talep açma (sipariş ekranından) ────────────────────────── */
export function talepAcPenceresi(T) {
  pencere({
    baslik: 'Ek adet talebi · ' + T.teklif.teklif_no,
    govde: `
      <div class="alan"><label>Kalem</label><select id="ta-satir">${T.satirlar.map((r) =>
        `<option value="${r.id}" data-adet="${r.adet}">${kacis(r.urun_adi)} · ${sayi(r.adet)} adet</option>`).join('')}</select></div>
      <div class="izgara iz-2" style="margin-top:10px">
        <div class="alan"><label>Müşterinin kabul ettiği ek adet</label><input id="ta-ek" inputmode="numeric"></div>
        <div class="alan"><label>Yeni adet</label><input id="ta-yeni" disabled></div>
      </div>
      <div class="alan" style="margin-top:10px"><label>Not (kaynak, tarih)</label><input id="ta-not" placeholder="ör. müşteri e-postası 26.11"></div>
      <div class="yardim" style="margin-top:8px">Adet hemen değişmez; yönetici onaylayınca sipariş ve proforma güncellenir. Karar sana e-posta ve telefon bildirimiyle gelir.</div>
      <div data-bildirim style="margin-top:10px"></div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Talebi gönder', sinif: 'dg-ana', tik: async () => {
        const pen = document.querySelector('.pencere');
        const ek = Number(String(pen.querySelector('#ta-ek').value).replace(',', '.')) || 0;
        if (!(ek > 0)) { bildir('Ek adet girin', 'hata'); return false; }
        try {
          const r = await api(`/api/teklif/${T.teklif.id}/ek-adet-talep`, { govde: {
            teklif_satiri_id: Number(pen.querySelector('#ta-satir').value), ek_adet: ek, notlar: pen.querySelector('#ta-not').value } });
          bildir(r.zaten_var ? `Bu talep zaten açık (#${r.talep.id})` : `Talep #${r.talep.id} onaya gönderildi`, 'basari');
        } catch (e) { bildir(e.message, 'hata'); return false; }
      } },
    ],
    acilis: (pen) => {
      const yaz = () => {
        const sec = pen.querySelector('#ta-satir').selectedOptions[0];
        const ek = Number(String(pen.querySelector('#ta-ek').value).replace(',', '.')) || 0;
        pen.querySelector('#ta-yeni').value = sayi(Number(sec.dataset.adet) + ek);
      };
      pen.querySelector('#ta-satir').onchange = yaz; pen.querySelector('#ta-ek').oninput = yaz; yaz();
      bildirimSatiri(pen);
    },
  });
}
