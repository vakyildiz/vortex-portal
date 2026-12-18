/* Vortex — istemci çekirdeği: durum, API, biçimlendirme, küçük bileşenler */

/* Pazar, tüm ekranların üstündeki sekmedir: iç pazar mı ihracat mı.
   Her API isteğine eklenir; sunucu listeleri ve toplamları ona göre süzer.
   Tarayıcıda saklanır, sayfa yenilense de aynı sekmede kalınır. */
export const PAZARLAR = [
  { kod: 'IHRACAT', ad: 'İhracat', pb: 'USD' },
  { kod: 'IC',      ad: 'İç Pazar', pb: 'TRY' },
];
const PAZAR_ANAHTARI = 'vortex_pazar';
function ilkPazar() {
  try { return localStorage.getItem(PAZAR_ANAHTARI) === 'IC' ? 'IC' : 'IHRACAT'; }
  catch { return 'IHRACAT'; }
}
export function pazarYaz(kod) {
  durum.pazar = kod === 'IC' ? 'IC' : 'IHRACAT';
  try { localStorage.setItem(PAZAR_ANAHTARI, durum.pazar); } catch { /* yoksay */ }
}
export const icPazar = () => durum.pazar === 'IC';
/** Seçili pazarın para birimi. İç pazar TL, ihracat USD ya da EUR. */
export const pazarPB = () => (icPazar() ? 'TRY' : 'USD');

export const durum = {
  pazar: ilkPazar(),
  kullanici: null,
  sirketler: [],
  parametre: {},
  durumlar: [],
  katalog: null,
  sayfa: 'gosterge',
  veri: {},
};

/* ── API ─────────────────────────────────────────────────────────────── */
/* Gövdesine pazar yazılacak uçlar. Yeni kayıt hangi sekmede açıldıysa o
   pazara ait olur. Diğer uçlara yazılmaz: ayar ve parametre uçlarına pazar
   düşerse ayar tablosuna anlamsız satır girer. */
const GOVDEYE_PAZAR = ['/api/teklif', '/api/tahsilat', '/api/sevkiyat'];

export async function api(yol, secenek = {}) {
  const y = { method: 'GET', headers: {}, ...secenek };
  if (yol.startsWith('/api/') && !/[?&]pazar=/.test(yol)) {
    yol += (yol.includes('?') ? '&' : '?') + 'pazar=' + durum.pazar;
  }
  if (y.govde && typeof y.govde === 'object' && !Array.isArray(y.govde)
      && y.govde.pazar === undefined
      && GOVDEYE_PAZAR.includes(String(yol).split('?')[0])) {
    y.govde = { pazar: durum.pazar, ...y.govde };
  }
  if (y.govde !== undefined) {
    y.method = y.method === 'GET' ? 'POST' : y.method;
    y.headers['Content-Type'] = 'application/json';
    y.body = JSON.stringify(y.govde);
    delete y.govde;
  }
  const r = await fetch(yol, y);
  let veri = null;
  try { veri = await r.json(); } catch { /* gövde yok */ }
  if (!r.ok) {
    const e = new Error((veri && veri.hata) || `Hata ${r.status}`);
    e.kod = r.status;
    throw e;
  }
  return veri;
}

/* ── BİÇİMLENDİRME (yalnızca gösterim; hesapta asla yuvarlama yok) ───── */
const nf = (d) => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Kuruş altı artıkları sıfıra çeker; "-0,00" gibi çıktılar oluşmaz. */
const sifirla = (v, d) => { const n = Number(v) || 0; return Math.abs(n) < 0.5 / 10 ** d ? 0 : n; };
/* Para birimi. Teklif ve sevkiyat ekranı açıkken durum.paraBirimi o
   kaydın para birimidir (EUR teklifte usd() € basar); her sayfa geçişinde
   USD'ye döner. Farklı para birimlerinin yan yana durduğu listelerde
   para(v, pb) açıkça kullanılır. */
export const SEMBOL = { USD: '$', EUR: '€', TRY: '₺' };
export const sembol = (pb) => SEMBOL[pb || durum.paraBirimi || pazarPB()] || '$';
export const para   = (v, pb, d = 2) => sembol(pb) + ' ' + nf(d).format(sifirla(v, d));
export const usd    = (v, d = 2) => sembol() + ' ' + nf(d).format(sifirla(v, d));
export const tl     = (v, d = 2) => nf(d).format(Number(v) || 0) + ' ₺';
export const yuzde  = (v, d = 1) => '%' + nf(d).format(sifirla(v, d));
export const sayi   = (v, d = 0) => nf(d).format(sifirla(v, d));
export const kisaPara = (v, pb) => {
  const n = Number(v) || 0;
  if (Math.abs(n) >= 1e6) return sembol(pb) + ' ' + nf(1).format(n / 1e6) + 'M';
  if (Math.abs(n) >= 1e4) return sembol(pb) + ' ' + nf(0).format(n / 1e3) + 'K';
  return para(n, pb, 0);
};
/** Para birimine göre toplam: { USD: {bakiye..}, EUR: {..} } → "$ 1.000,00 · € 500,00". */
const PB_SIRA = ['USD', 'EUR', 'TRY'];
export function cokPara(harita, alan, d = 2) {
  const h = harita || {};
  const pbler = Object.keys(h).sort((a, b) => PB_SIRA.indexOf(a) - PB_SIRA.indexOf(b));
  const dolu = pbler.filter((k) => Math.abs(Number(h[k][alan]) || 0) > 0.005);
  if (!dolu.length) return para(0, pbler[0] || 'USD', d);
  return dolu.map((k) => para(h[k][alan], k, d)).join(' · ');
}
export const cokParaMi = (harita) => Object.keys(harita || {}).length > 1;
/* Toplam ekranları seçili pazarın para birimindedir: ihracatta USD
   karşılığı, iç pazarda TL. İki pazar hiçbir yerde toplanmaz. */
export const kisaUsd = (v) => kisaPara(v, pazarPB());
export const tarih = (s) => {
  if (!s) return '—';
  const d = new Date(String(s).length <= 10 ? s + 'T00:00:00' : s);
  return Number.isNaN(+d) ? String(s)
    : d.toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', year: 'numeric' });
};
export const tarihSaat = (s) => {
  if (!s) return '—';
  const d = new Date(String(s).replace(' ', 'T') + (String(s).endsWith('Z') ? '' : 'Z'));
  return Number.isNaN(+d) ? String(s)
    : d.toLocaleString('tr-TR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
export const bugun = () => new Date().toISOString().slice(0, 10);

export function marjSinifi(m) {
  const esik = Number(durum.parametre.marj_esigi_uyari ?? 12);
  if (m >= esik + 6) return 'marj-iyi';
  if (m >= esik) return 'marj-orta';
  return 'marj-kotu';
}

export const kacis = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ── KÜÇÜK BİLEŞENLER ────────────────────────────────────────────────── */
export function bildir(mesaj, tip = '') {
  const yuva = document.getElementById('bildirim-yuva');
  const el = document.createElement('div');
  el.className = 'bildirim ' + tip;
  el.textContent = mesaj;
  yuva.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .3s, transform .3s';
    el.style.opacity = '0'; el.style.transform = 'translateY(8px)';
    setTimeout(() => el.remove(), 320);
  }, tip === 'hata' ? 4200 : 2600);
}

let pencereKapat = null;
export function pencere({ baslik, govde, dugmeler = [], genis = false, acilis, kapanista }) {
  const ortu = document.getElementById('ortu');
  ortu.innerHTML = `
    <div class="pencere ${genis ? 'genis' : ''}" role="dialog" aria-modal="true">
      <div class="pencere-bas">
        <h3>${kacis(baslik)}</h3>
        <button class="kapat" data-kapat aria-label="Kapat">✕</button>
      </div>
      <div class="pencere-govde">${govde}</div>
      ${dugmeler.length ? `<div class="pencere-alt">${dugmeler.map((d, i) =>
        `<button class="dg ${d.sinif || 'dg-sade'}" data-dg="${i}">${kacis(d.ad)}</button>`).join('')}</div>` : ''}
    </div>`;
  ortu.classList.add('acik');
  const kapat = () => {
    ortu.classList.remove('acik'); ortu.innerHTML = ''; pencereKapat = null;
    // Pencere nasıl kapanırsa kapansın haber ver: düğme, çarpı, Escape, dışa tık
    if (kapanista) kapanista();
  };
  pencereKapat = kapat;
  ortu.querySelector('[data-kapat]').onclick = kapat;
  ortu.onclick = (e) => { if (e.target === ortu) kapat(); };
  dugmeler.forEach((d, i) => {
    const b = ortu.querySelector(`[data-dg="${i}"]`);
    if (b) b.onclick = async () => {
      // Kayıt sürerken ikinci tık işi tekrarlamasın: 26.10.2026'da aynı tahsilat iki kez girildi
      if (b.disabled) return;
      b.disabled = true;
      try { const s = await d.tik?.(kapat); if (s !== false && d.kapatir !== false) kapat(); } finally { b.disabled = false; }
    };
  });
  if (acilis) acilis(ortu.querySelector('.pencere'));
  const ilk = ortu.querySelector('.pencere-govde input, .pencere-govde select, .pencere-govde textarea');
  if (ilk) setTimeout(() => ilk.focus(), 60);
  return kapat;
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && pencereKapat) pencereKapat(); });

export function onay(mesaj, { baslik = 'Emin misiniz?', onayAdi = 'Evet, devam et', tehlike = true } = {}) {
  return new Promise((coz) => {
    pencere({
      baslik,
      govde: `<p style="font-size:14px;line-height:1.6;color:var(--metin-2)">${kacis(mesaj)}</p>`,
      dugmeler: [
        { ad: 'Vazgeç', sinif: 'dg-hayalet', tik: () => coz(false) },
        { ad: onayAdi, sinif: tehlike ? 'dg-tehlike' : 'dg-ana', tik: () => coz(true) },
      ],
    });
  });
}

/* Basit HTML şablon yardımcısı */
export const h = (parcalar, ...degerler) =>
  parcalar.reduce((a, p, i) => a + p + (degerler[i] ?? ''), '');

/* Geciktirici */
export function gecikmeli(fn, ms = 220) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ── TEMA ────────────────────────────────────────────────────────────── */
export const TEMALAR = [
  { kod: 'sicak', ad: 'Sıcak',  aciklama: 'Kırık beyaz, yumuşak kontrast', renkler: ['#F2EFE9', '#FBF9F5', '#1E3A5F'] },
  { kod: 'serin', ad: 'Serin',  aciklama: 'Klasik aydınlık, yüksek kontrast', renkler: ['#F5F5F7', '#FFFFFF', '#0071E3'] },
  { kod: 'los',   ad: 'Loş',    aciklama: 'Gece çalışması, kömür tonu', renkler: ['#1B1A18', '#24231F', '#7FB3E0'] },
];

export function temaOku() {
  try { return localStorage.getItem('vortex_tema') || 'sicak'; } catch { return 'sicak'; }
}

export function temaUygula(kod) {
  const t = TEMALAR.some((x) => x.kod === kod) ? kod : 'sicak';
  document.documentElement.setAttribute('data-tema', t);
  try { localStorage.setItem('vortex_tema', t); } catch { /* yoksay */ }
  return t;
}

/* Şirket vurgusunu CSS değişkenine yaz */
export function vurguAta(renk) {
  const r = renk || '#1E3A5F';
  const los = document.documentElement.getAttribute('data-tema') === 'los';
  // Loş zeminde koyu kurumsal renk okunmaz; açığa çekilir
  document.documentElement.style.setProperty('--vurgu',
    los ? `color-mix(in srgb, ${r} 45%, #CFE2F5)` : r);
  document.documentElement.style.setProperty('--vurgu-zemin',
    los ? `color-mix(in srgb, ${r} 26%, #24231F)`
        : `color-mix(in srgb, ${r} 9%, #fff)`);
}

export function sirketBul(id) {
  return durum.sirketler.find((s) => s.id === Number(id)) || durum.sirketler[0] || null;
}

/* Durum akışı rozeti */
export const DURUM_RENK = {
  'Taslak': 'et-notr', 'Gönderildi': 'et-mavi', 'Revize': 'et-mor',
  'Onaylandı': 'et-yesil', 'Kısmi Sevk': 'et-amber', 'Sevk Edildi': 'et-yesil',
  'Tahsil Edildi': 'et-yesil',
  'Kapandı': 'et-notr', 'Kaybedildi': 'et-kirmizi',
};
export const durumEtiketi = (d) => `<span class="etiket ${DURUM_RENK[d] || 'et-notr'}">${kacis(d)}</span>`;

/* ══════════════════════════════════════════════════════════════════════
   TABLO SIRALAMA
   Her panelde aynı davranış: başlığa tıkla A'dan Z'ye, tekrar tıkla tersine.
   Metin alanları TÜRKÇE alfabeye göre sıralanır; yoksa Ç, Ğ, İ, Ö, Ş, Ü
   listenin sonuna atılır ve müşteri aramak eziyet olur.
   ══════════════════════════════════════════════════════════════════════ */

/** Başlıkta gösterilecek ok. */
export const siraOk = (durumNesnesi, alan) =>
  durumNesnesi.alan === alan ? (durumNesnesi.yon > 0 ? ' ↑' : ' ↓') : ' ⇅';

/** Diziyi yerinde sıralar. `secici` verilirse alan yerine o kullanılır. */
export function siralaListe(liste, alan, yon, secici) {
  const al = secici || ((x) => x[alan]);
  return liste.sort((a, b) => {
    const u = al(a), v = al(b);
    const uBos = u === null || u === undefined || u === '';
    const vBos = v === null || v === undefined || v === '';
    // Boş değerler her zaman sona; yön değişse de altta kalsınlar
    if (uBos && vBos) return 0;
    if (uBos) return 1;
    if (vBos) return -1;
    if (typeof u === 'string' || typeof v === 'string') {
      return String(u).localeCompare(String(v), 'tr', { sensitivity: 'base', numeric: true }) * yon;
    }
    return ((Number(u) || 0) - (Number(v) || 0)) * yon;
  });
}

/**
 * Bir tabloya sıralamayı bağlar. Başlıklarda `data-s="alan"` bulunur.
 * Tıklanınca `ciz` çağrılır; veriyi çizen taraf sıralamayı uygular.
 */
export function siralamayiBagla(kap, durumNesnesi, ciz) {
  kap.querySelectorAll('th[data-s]').forEach((th) => {
    th.classList.add('sirala');
    th.onclick = () => {
      const a = th.dataset.s;
      durumNesnesi.yon = durumNesnesi.alan === a ? -durumNesnesi.yon : 1;
      durumNesnesi.alan = a;
      ciz();
    };
  });
}

/* Teklifi hazırlayanın baş harfleri, kişiye özgü sabit renkte. Renk addan
   türetilir; aynı kişi her listede aynı renkte görünür. */
const HAZIRLAYAN_RENK = ['#1E3A5F', '#0F766E', '#B45309', '#7C3AED', '#BE123C', '#0369A1', '#4D7C0F', '#A16207'];
export function hazirlayanRozeti(ad) {
  const a = String(ad || '').trim();
  if (!a) return '';
  const bas = a.split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toLocaleUpperCase('tr-TR');
  let h = 0;
  for (const ch of a) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const r = HAZIRLAYAN_RENK[h % HAZIRLAYAN_RENK.length];
  return `<span class="hazirlayan" title="Hazırlayan: ${kacis(a)}" style="background:${r}">${kacis(bas)}</span>`;
}
