/* Vortex — uygulama kabuğu, giriş ve yönlendirme */
import { durum, api, bildir, kacis, vurguAta, pencere, temaOku, temaUygula,
  PAZARLAR, pazarYaz, pazarPB } from './cekirdek.js';
import { gosterge } from './gorunum-gosterge.js';
import { takipDenetiminiBaslat } from './takip.js';
import { talepEkrani, bekleyenTalepPenceresi, servisCalisaniKur } from './ek-adet-talep.js';
import { teklifListesi, teklifDuzenleyici } from './gorunum-teklif.js';
import { musteriListesi, musteriKarti } from './gorunum-musteri.js';
import { sevkiyatListesi, sevkiyatDuzenleyici } from './gorunum-sevkiyat.js';
import { tedarikListesi, tedarikDetay } from './gorunum-tedarik.js';
import { siparisListesi } from './gorunum-siparis.js';
import { tahsilatGorunumu, tahsilatCari } from './gorunum-tahsilat.js';
import { katalogGorunumu } from './gorunum-katalog.js';
import { raporGorunumu } from './gorunum-rapor.js';
import { stokGorunumu } from './gorunum-stok.js';
import { gorevGorunumu, gorevSayaciniYenile } from './gorunum-gorev.js';
import { gecmisGorunumu } from './gorunum-gecmis.js';
import { serbestProforma } from './gorunum-serbest.js';
import { ayarGorunumu, gorunumUygula } from './gorunum-ayar.js';

const kok = document.getElementById('kok');

/* Menü. `yetki` verilen sayfa, yetkisi olmayan kullanıcıya hiç görünmez.
   Sunucu da aynı yetkiyi arar (lib/yetki.mjs); menüyü gizlemek tek başına
   koruma değildir, ikisi birlikte çalışır. */
const MENU = [
  { grup: 'Genel', ogeler: [
    { id: 'gosterge', ad: 'Gösterge Paneli', ikon: '◈' },
    { id: 'gorev',    ad: 'Görevler',        ikon: '☑' },
    { id: 'teklif',   ad: 'Teklifler',       ikon: '▤' },
    { id: 'siparis',  ad: 'Siparişler',      ikon: '◧' },
    { id: 'tedarik',  ad: 'Tedarik',         ikon: '⊡' },
    { id: 'sevkiyat', ad: 'Sevkiyatlar',     ikon: '⊟' },
    { id: 'stok',     ad: 'Stok',            ikon: '▦' },
    { id: 'tahsilat', ad: 'Tahsilat',        ikon: '⊜', yetki: 'tahsilat_gor' },
    { id: 'musteri',  ad: 'Müşteriler',      ikon: '◍' },
  ] },
  { grup: 'Kaynaklar', ogeler: [
    { id: 'serbest', ad: 'Serbest Proforma', ikon: '▧', yetki: 'teklif_duzenle' },
    { id: 'katalog', ad: 'Ürün Kataloğu', ikon: '⊞' },
    { id: 'gecmis',  ad: 'Ürün Geçmişi',  ikon: '◷', yetki: 'maliyet_gor' },
    { id: 'rapor',   ad: 'Raporlar',      ikon: '◱', yetki: 'rapor_gor' },
    { id: 'ayar',    ad: 'Ayarlar',       ikon: '⚙', yetki: 'ayar_degistir' },
  ] },
];

/** Oturumdaki kullanıcının yetkisi var mı? Yetkiler sunucudan gelir. */
export const yetkim = (kod) => !kod
  || ((durum.kullanici && durum.kullanici.yetkiler) || []).includes(kod);

/* ── GİRİŞ ───────────────────────────────────────────────────────────── */
/* Giriş, kullanıcı kodu ve PIN ile yapılır. Bu tarayıcıda daha önce başarıyla
   giriş yapmış kodlar hızlı seçim olarak saklanır; böylece başka bir makinedeki
   kullanıcı yalnızca kendi kodunu görür, sistemdeki diğer hesaplar görünmez. */
const SON_KULLANICILAR = 'vortex_son_kullanicilar';

function sonKullanicilar() {
  try {
    const d = JSON.parse(localStorage.getItem(SON_KULLANICILAR) || '[]');
    return Array.isArray(d) ? d.filter((x) => x && x.kod).slice(0, 4) : [];
  } catch { return []; }
}

function sonKullaniciYaz(k) {
  try {
    const liste = [{ kod: k.kod, ad: k.ad }]
      .concat(sonKullanicilar().filter((x) => x.kod !== k.kod)).slice(0, 4);
    localStorage.setItem(SON_KULLANICILAR, JSON.stringify(liste));
  } catch { /* tarayıcı depolamayı engelliyorsa hızlı seçim olmadan çalışır */ }
}

/* ── İLK KURULUM ──────────────────────────────────────────────────────
   Kullanıcı yokken giriş ekranı yerine bu açılır. Yalnız işin başlaması
   için gerekenler sorulur: şirket, yönetici ve yedek klasörü. Banka, logo,
   oranlar ve diğer kullanıcılar sonradan Ayarlar'dan girilir. */
function kurulumEkrani() {
  temaUygula(temaOku());
  document.body.dataset.rol = '';
  vurguAta('#1E3A5F');
  const alan = (id, etiket, ipucu = '', tur = 'text') => `
    <div class="alan"><label>${etiket}</label>
      <input id="${id}" type="${tur}" placeholder="${kacis(ipucu)}"></div>`;
  kok.innerHTML = `
  <div class="giris-sahne">
    <div class="giris-kart" style="max-width:620px;text-align:left">
      <div style="text-align:center"><div class="giris-logo">VX</div>
        <h1>Vortex Portal</h1>
        <div class="alt">ilk kurulum</div></div>

      <div class="uyari-serit bilgi" style="margin:18px 0;font-size:12.5px"><span class="ikon">ⓘ</span>
        <div>Bu ekran bir kez açılır. Girdiğiniz şirket bilgileri tekliflerin ve
        belgelerin başlığında görünür; banka bilgileri, logo ve oranlar sonra
        Ayarlar'dan girilir.</div></div>

      <div style="font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px">Şirket</div>
      <div class="izgara iz-2" style="margin-top:10px">
        ${alan('k-unvan', 'Ünvan (zorunlu)', 'ÖRNEK ECZA DEPOSU A.Ş.')}
        ${alan('k-ticari', 'Ticari ad', 'Örnek')}
        ${alan('k-sehir', 'Şehir', 'İstanbul')}
        ${alan('k-vergi', 'Vergi no', '')}
        ${alan('k-telefon', 'Telefon', '+90 ...')}
        ${alan('k-email', 'E-posta', 'info@...')}
      </div>
      <div class="alan" style="margin-top:10px"><label>Adres</label>
        <textarea id="k-adres" rows="2"></textarea></div>

      <div style="margin-top:18px;font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px">Yönetici hesabı</div>
      <div class="izgara iz-3" style="margin-top:10px">
        ${alan('k-kod', 'Kullanıcı kodu (zorunlu)', 'ornek: ahmet')}
        ${alan('k-ad', 'Ad soyad', 'Ahmet Yılmaz')}
        ${alan('k-pin', 'PIN (en az 6 hane)', '', 'password')}
      </div>

      <div style="margin-top:18px;font-size:11px;font-weight:600;color:var(--metin-2);text-transform:uppercase;letter-spacing:.4px">Yedekleme</div>
      <div class="alan" style="margin-top:10px"><label>Yedek klasörü</label>
        <input id="k-yedek" placeholder="${navigator.platform.startsWith('Win')
          ? 'G:\\Drive\\Vortex-yedek' : '/Users/.../Drive/Vortex-yedek'}">
        <span class="yardim">Bulut klasörü olabilir. Veritabanının kendisi bu bilgisayarda kalır;
        bulut klasöründen çalıştırılmaz. Sonra Ayarlar'dan değiştirilebilir.</span></div>

      <div class="giris-hata" id="k-hata"></div>
      <button class="dg dg-ana dg-tam" id="k-bitir" style="margin-top:14px;padding:11px">Kurulumu tamamla</button>
    </div>
  </div>`;

  const v = (id) => document.getElementById(id).value.trim();
  const hataEl = document.getElementById('k-hata');
  document.getElementById('k-bitir').onclick = async () => {
    hataEl.textContent = '';
    try {
      await api('/api/kurulum', { govde: {
        sirket: { unvan: v('k-unvan'), ticari_ad: v('k-ticari'), sehir: v('k-sehir'),
          vergi_no: v('k-vergi'), telefon: v('k-telefon'), email: v('k-email'), adres: v('k-adres') },
        kullanici: { kod: v('k-kod').toLowerCase(), ad: v('k-ad'), pin: v('k-pin') },
        yedek_klasor: v('k-yedek'),
        kurulum_adi: v('k-ticari') || v('k-unvan'),
      } });
      const c = await api('/api/giris', { govde: { kod: v('k-kod').toLowerCase(), pin: v('k-pin') } });
      if (c && c.kullanici) sonKullaniciYaz(c.kullanici);
      await baslat();
    } catch (e) { hataEl.textContent = e.message; }
  };
}

function girisEkrani(hataMesaji = '') {
  temaUygula(temaOku());
  document.body.dataset.rol = '';
  vurguAta('#1E3A5F');
  const son = sonKullanicilar();
  kok.innerHTML = `
  <div class="giris-sahne">
    <div class="giris-kart">
      <div class="giris-logo">VX</div>
      <h1>Vortex Portal</h1>
      <div class="alt">müşteri ve satış takip portalı</div>

      ${son.length ? `<div class="rol-secim" id="rol-secim">
        ${son.map((k, i) => `
        <button class="rol-kart${i === 0 ? ' secili' : ''}" data-kod="${kacis(k.kod)}">
          <span class="ad">${kacis(k.ad || k.kod)}</span>
          <span class="aciklama">${kacis(k.kod)}</span>
        </button>`).join('')}
      </div>` : ''}

      <input class="kod-giris" id="kod" type="text" maxlength="24" autocapitalize="off"
             autocorrect="off" spellcheck="false" autocomplete="username"
             placeholder="Kullanıcı kodu" aria-label="Kullanıcı kodu"
             value="${kacis(son[0] ? son[0].kod : '')}">
      <input class="pin-giris" id="pin" type="password" inputmode="numeric"
             maxlength="8" placeholder="••••" autocomplete="current-password" aria-label="PIN">
      <div class="giris-hata" id="giris-hata">${kacis(hataMesaji)}</div>
      <button class="dg dg-ana dg-tam" id="gir" style="margin-top:4px;padding:11px">Giriş yap</button>
    </div>
  </div>`;

  const kodEl = document.getElementById('kod');
  const pin = document.getElementById('pin');
  const hataEl = document.getElementById('giris-hata');

  const secimAlani = document.getElementById('rol-secim');
  if (secimAlani) {
    secimAlani.querySelectorAll('.rol-kart').forEach((b) => {
      b.onclick = () => {
        secimAlani.querySelectorAll('.rol-kart').forEach((x) => x.classList.remove('secili'));
        b.classList.add('secili');
        kodEl.value = b.dataset.kod;
        pin.focus();
      };
    });
  }
  kodEl.addEventListener('input', () => {
    if (!secimAlani) return;
    secimAlani.querySelectorAll('.rol-kart').forEach((x) =>
      x.classList.toggle('secili', x.dataset.kod === kodEl.value.trim()));
  });

  /* Enter hem PIN alanında hem kartta yakalanıyor; giriş iki kez çalışırsa
     ikinci açılış bildirim bağlantısını (?ac=) bulamayıp ana sayfaya döner. */
  let suruyor = false;
  const dene = async () => {
    if (suruyor) return;
    suruyor = true;
    try { await deneBir(); } finally { suruyor = false; }
  };
  const deneBir = async () => {
    hataEl.textContent = '';
    const kod = kodEl.value.trim().toLowerCase();
    if (!kod) { kodEl.focus(); hataEl.textContent = 'Kullanıcı kodu girin'; return; }
    try {
      const c = await api('/api/giris', { govde: { kod, pin: pin.value } });
      if (c && c.kullanici) sonKullaniciYaz(c.kullanici);
      await baslat();
    } catch (e) {
      hataEl.textContent = e.message;
      pin.value = ''; pin.focus();
    }
  };
  document.getElementById('gir').onclick = dene;
  const enterYakala = (e) => { if (e.key === 'Enter') { e.preventDefault(); dene(); } };
  pin.addEventListener('keydown', enterYakala);
  document.querySelector('.giris-kart').addEventListener('keydown', enterYakala);
  setTimeout(() => (kodEl.value ? pin : kodEl).focus(), 80);
}

/* Rol adları sunucudaki yetki.mjs ROL_ADI ile aynı kalmalı; ikisi de aynı
   üç rolü tanır. Aracı (ikinci katman) rolü üründe yok. */
const ROL_ADI = { SIRKET: 'Yönetici', OFIS: 'Ofis personeli', TEDARIK: 'Tedarik personeli' };

/* Oturum penceresinde rolün ne gördüğü tek cümleyle anlatılır. */
const ROL_ACIKLAMA = {
  SIRKET: 'Bütün satış rakamlarını, maliyetleri, tahsilatları ve ayarları görürsünüz.',
  OFIS: 'Teklif ve sipariş ekranlarını kullanırsınız; tahsilat ve ayarlar kapalıdır.',
  TEDARIK: 'Yalnız size atanan siparişlerin adetlerini görür ve girersiniz; fiyat ve maliyet gösterilmez.',
};

/* ── KABUK ───────────────────────────────────────────────────────────── */
function kabuk() {
  const rol = durum.kullanici.rol;
  document.body.dataset.rol = rol;
  const bas = durum.kullanici.ad.split(' ').map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  const rolRenk = rol === 'TEDARIK' ? 'var(--mavi, #2563EB)'
    : rol === 'OFIS' ? 'var(--mor)' : 'var(--katman-sirket)';

  kok.innerHTML = `
  <div class="uygulama">
    <aside class="kenar-cubuk">
      <div class="marka">
        <div class="rozet">VX</div>
        <div>
          <div class="ad">Vortex Portal</div>
          <div class="sur">satış portalı</div>
        </div>
      </div>
      <div class="pazar-secici" role="tablist" aria-label="Pazar">
        ${PAZARLAR.map((x) => `
          <button class="pazar-dugme${durum.pazar === x.kod ? ' aktif' : ''}"
                  data-pazar="${x.kod}" role="tab"
                  aria-selected="${durum.pazar === x.kod}">${x.ad}</button>`).join('')}
      </div>
      ${MENU.map((g) => ({ ...g, ogeler: g.ogeler.filter((o) => sayfaAcik(o.id)) }))
        .filter((g) => g.ogeler.length).map((g) => `
        <div class="menu-baslik">${g.grup}</div>
        ${g.ogeler.map((o) => `
          <button class="menu-oge" data-sayfa="${o.id}">
            <span class="ikon">${o.ikon}</span><span>${o.ad}</span>
            <span class="sayac gizli" data-sayac="${o.id}"></span>
          </button>`).join('')}
      `).join('')}
      <div class="kenar-alt">
        <button class="dg dg-hayalet dg-k" id="geri-bildirim-dugme"
                style="width:100%;margin-bottom:8px;justify-content:center">
          ✎ Geri bildirim
        </button>
        <button class="kullanici-kutu" id="kullanici-dugme">
          <span class="av" style="background:${rolRenk}">${bas}</span>
          <span>
            <span class="ad">${kacis(durum.kullanici.ad)}</span><br>
            <span class="rol" style="color:${rolRenk}">${kacis(ROL_ADI[rol] || rol)}</span>
            ${durum.sunucu ? `<br><span class="makine" title="${kacis(durum.sunucu.veritabani)}">${
              kacis(durum.sunucu.makine)} · ${durum.sunucu.teklif_sayisi} teklif</span>` : ''}
          </span>
        </button>
      </div>
    </aside>
    <div class="menu-perde" id="menu-perde"></div>
    <main class="ana">
      <div class="katman-serit"></div>
      <div id="sayfa"></div>
    </main>
  </div>`;
  // Mobilde menü çekmecesi: dışına dokununca kapanır
  document.getElementById('menu-perde').onclick = () => document.body.classList.remove('menu-acik');
  // Sayfalar kendini yeniden çizdiğinde (ör. teklif durumu değişince) ☰ düğmesi geri konur
  const sayfaKap = document.getElementById('sayfa');
  new MutationObserver(() => menuDugmesiEkle(sayfaKap)).observe(sayfaKap, { childList: true });

  kok.querySelectorAll('[data-sayfa]').forEach((b) => {
    b.onclick = () => { document.body.classList.remove('menu-acik'); git(b.dataset.sayfa); };
  });
  /* Pazar değişince kabuk yeniden çizilir: sayaçlar, menü ve açık sayfa
     hep aynı pazarı gösterir. İki pazarın rakamı ekranda karışmaz. */
  kok.querySelectorAll('[data-pazar]').forEach((b) => {
    b.onclick = async () => {
      if (durum.pazar === b.dataset.pazar) return;
      pazarYaz(b.dataset.pazar);
      document.body.classList.remove('menu-acik');
      kabuk();
      /* Açık kayıt ekranı değil, listesi açılır: kaydın kendisi diğer pazara
         ait olabilir ve parametresiz çağrıda "bulunamadı" hatası verirdi. */
      await git(durum.sayfa.split('-')[0]);
    };
  });
  document.getElementById('kullanici-dugme').onclick = kullaniciMenusu;
  document.getElementById('geri-bildirim-dugme').onclick = geriBildirimPenceresi;
}

/* Geri bildirim. Kullanıcı destekle her zaman konuşamaz; portalın içinden
   yazabilmeli. Ne gönderildiği açıkça yazılır: iş verisi gönderilmez. */
function geriBildirimPenceresi() {
  pencere({
    baslik: 'Geri bildirim',
    govde: `
      <div class="alan"><label>Konu</label>
        <select id="gb-konu">
          <option value="hata">Bir şey çalışmıyor</option>
          <option value="istek">Yeni bir şey olsun</option>
          <option value="soru" selected>Soru</option>
        </select></div>
      <div class="alan" style="margin-top:12px"><label>Ne oldu?</label>
        <textarea id="gb-mesaj" rows="6"
          placeholder="Hangi ekranda, ne yapmaya çalıştınız, ne oldu?"></textarea></div>
      <div class="yardim" style="margin-top:10px">
        Gönderilen: kurulum kimliği, sürüm, kullanıcı kodunuz, bulunduğunuz ekran ve
        yazdığınız mesaj. <b>Müşteri, fiyat ve maliyet bilgisi gönderilmez.</b>
      </div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: 'Gönder', sinif: 'dg-ana', kapatir: false, tik: async (kapat) => {
        const mesaj = document.getElementById('gb-mesaj').value.trim();
        if (mesaj.length < 5) { bildir('Birkaç kelime yazın', 'hata'); return false; }
        try {
          const r = await api('/api/geri-bildirim', { method: 'POST', govde: {
            mesaj, konu: document.getElementById('gb-konu').value, ekran: durum.sayfa,
          } });
          kapat();
          bildir(r.gonderildi
            ? 'Geri bildiriminiz iletildi. Teşekkürler.'
            : 'Mesajınız kaydedildi; bağlantı kurulamadığı için ilk fırsatta iletilecek.',
          r.gonderildi ? 'basari' : 'dikkat');
        } catch (e) { bildir(e.message, 'hata'); return false; }
      } },
    ],
  });
}

function kullaniciMenusu() {
  const rol = durum.kullanici.rol;
  pencere({
    baslik: 'Oturum',
    govde: `
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="uyari-serit bilgi">
          <span class="ikon">◈</span>
          <div>
            <b>${kacis(ROL_ADI[rol] || rol)}</b><br>
            ${kacis(ROL_ACIKLAMA[rol] || '')}
          </div>
        </div>
        <div style="font-size:13px;color:var(--metin-2)">
          Kullanıcı: <b style="color:var(--metin)">${kacis(durum.kullanici.ad)}</b> (${kacis(durum.kullanici.kod)})
        </div>
      </div>`,
    dugmeler: [
      { ad: 'Kapat', sinif: 'dg-hayalet' },
      { ad: 'Çıkış yap', sinif: 'dg-tehlike', tik: async () => {
        await api('/api/cikis', { method: 'POST' });
        durum.kullanici = null;
        girisEkrani();
      } },
    ],
  });
}

/* ── YÖNLENDİRME ─────────────────────────────────────────────────────── */
const SAYFALAR = {
  gosterge, teklif: teklifListesi, musteri: musteriListesi, sevkiyat: sevkiyatListesi,
  tahsilat: tahsilatGorunumu, 'tahsilat-cari': tahsilatCari,
  katalog: katalogGorunumu, gecmis: gecmisGorunumu, rapor: raporGorunumu, ayar: ayarGorunumu,
  serbest: serbestProforma,
  'teklif-detay': teklifDuzenleyici, 'musteri-detay': musteriKarti,
  'sevkiyat-detay': sevkiyatDuzenleyici,
  tedarik: tedarikListesi, 'tedarik-detay': tedarikDetay,
  siparis: siparisListesi,
  stok: stokGorunumu,
  gorev: gorevGorunumu,
  'ek-adet-talep': talepEkrani,
};

/* Sınırlı tedarik personeline yalnız bu sayfalar açıktır. Sunucu zaten
   ticari uçları kapatıyor; menü de ona göre kurulur ki boş ekran görmesin. */
const TEDARIK_SAYFALARI = new Set(['tedarik', 'tedarik-detay', 'gorev']);

/* Bir sayfa bu kullanıcıya açık mı? Menü ve sayfa geçişi aynı kuralı kullanır.
   Menüdeki `yetki` kişinin işlem yetkisidir; ekran bölümleri (durum.yetkiler)
   sunucuda işlem yetkilerinden türetilir. Sunucu uçları ayrıca kapatır.
   Detay sayfaları ana sayfanın kuralını izler (teklif-detay → teklif). */
function sayfaAcik(id) {
  const rol = durum.kullanici && durum.kullanici.rol;
  const k = String(id).split('-')[0];
  if (rol === 'TEDARIK') return TEDARIK_SAYFALARI.has(id);
  const oge = MENU.flatMap((g) => g.ogeler).find((o) => o.id === k);
  if (oge && !yetkim(oge.yetki)) return false;
  if (k === 'stok') return (durum.yetkiler || {}).sevkiyat !== false;   // stok sevkiyat yetkisini izler
  return (durum.yetkiler || {})[k] !== false;
}
const ilkSayfa = () => (durum.kullanici && durum.kullanici.rol === 'TEDARIK' ? 'tedarik'
  : MENU.flatMap((g) => g.ogeler).map((o) => o.id).find(sayfaAcik) || 'gosterge');

/** Dar ekranda menüyü açan ☰ düğmesi, sayfanın üst çubuğunun başına konur. */
function menuDugmesiEkle(kap) {
  const ust = kap.querySelector('.ust-bar');
  if (!ust || ust.querySelector('.menu-ac')) return;
  const b = document.createElement('button');
  b.className = 'menu-ac'; b.type = 'button'; b.title = 'Menü'; b.textContent = '☰';
  b.onclick = () => document.body.classList.add('menu-acik');
  ust.insertBefore(b, ust.firstChild);
}

export async function git(sayfa, param) {
  /* Yetkisiz sayfaya adres çubuğundan ya da eski bağlantıdan gelinirse
     kullanıcının açabildiği ilk sayfaya düşülür; sunucu zaten uçları kapatır. */
  if (durum.kullanici && !sayfaAcik(sayfa)) sayfa = ilkSayfa();
  durum.sayfa = sayfa;
  // teklif ve sevkiyat ekranı kendi para birimini koyar; varsayılan pazarınki
  durum.paraBirimi = pazarPB();
  const anaSayfa = sayfa.split('-')[0];
  document.querySelectorAll('[data-sayfa]').forEach((b) =>
    b.classList.toggle('aktif', b.dataset.sayfa === anaSayfa));
  const kap = document.getElementById('sayfa');
  kap.innerHTML = `<div class="yukleniyor"><div class="donen"></div>Yükleniyor…</div>`;
  try {
    await (SAYFALAR[sayfa] || gosterge)(kap, param);
    menuDugmesiEkle(kap);
  } catch (e) {
    console.error(e);
    kap.innerHTML = `<div class="icerik"><div class="uyari-serit tehlike">
      <span class="ikon">⚠</span><div><b>Sayfa yüklenemedi</b><br>${kacis(e.message)}</div></div></div>`;
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}
window.vxGit = git;

/* ── BAŞLANGIÇ ───────────────────────────────────────────────────────── */
/* ── SÜRÜM DENETİMİ ───────────────────────────────────────────────────
   Sekme açık dururken sunucudaki kod güncellenirse ekranda eski sürüm
   kalır ve "değişen bir şey yok" izlenimi doğar. Sunucunun sürüm damgası
   düzenli aralıkla yoklanır; değiştiyse kullanıcıya yenile denir.
   Otomatik yenilenmez: yarım kalan bir form kaybolmasın. */
async function surumDenetimi() {
  let ilk = null;
  const oku = async () => {
    try {
      const c = await fetch('/api/surum', { cache: 'no-store' });
      if (!c.ok) return null;
      return (await c.json()).surum;
    } catch { return null; }
  };
  ilk = await oku();
  if (!ilk) return;

  setInterval(async () => {
    const s = await oku();
    if (!s || s === ilk || document.getElementById('surum-serit')) return;
    const serit = document.createElement('div');
    serit.id = 'surum-serit';
    serit.innerHTML = `<span>Program güncellendi. Yeni sürümü görmek için sayfayı yenileyin.</span>
      <button id="surum-yenile">Yenile</button>`;
    document.body.appendChild(serit);
    document.getElementById('surum-yenile').onclick = () => location.reload();
  }, 20000);
}

async function baslat() {
  temaUygula(temaOku());
  surumDenetimi();
  try {
    const ben = await api('/api/ben');
    Object.assign(durum, ben);
    gorunumUygula();
    if (ben.sunucu) {
      // Hangi bilgisayarın verisine bakıldığı sekme başlığında da dursun
      document.title = `Vortex Portal · ${ben.sunucu.makine}`;
    }
    vurguAta(durum.sirketler[0]?.renk || '#1E3A5F');
    kabuk();
    /* Bildirim bağlantısı (?ac=tedarik-detay&id=122, ?ac=ek-adet-talep&id=5)
       kaydı doğrudan açar. Oturum yoksa giriş ekranı çıkar; girişten sonra
       baslat yeniden çalışır ve adres hâlâ durduğu için aynı kayıt açılır. */
    const q = new URLSearchParams(location.search);
    const hedef = ['tedarik-detay', 'ek-adet-talep'].includes(q.get('ac')) && Number(q.get('id')) ? q.get('ac')
      : q.get('ac') === 'gorev' ? 'gorev' : null;   // görev mailindeki bağlantı
    const hedefId = hedef && Number(q.get('id'));
    if (q.has('ac')) history.replaceState(null, '', location.pathname);
    await (hedef ? git(hedef, hedefId) : git('gosterge'));
    servisCalisaniKur(git);
    gorevSayaciniYenile();
    // Bekleyen ek adet talepleri açılışta pencereyle sorulur; bağlantıyla gelindiyse o talep zaten açık
    if (hedef !== 'ek-adet-talep') await bekleyenTalepPenceresi(git);
    takipDenetiminiBaslat();
  } catch (e) {
    if (e.kod !== 401) { console.error(e); girisEkrani('Sunucuya ulaşılamadı: ' + e.message); return; }
    /* Oturum yok: kurulum hiç yapılmadıysa giriş değil kurulum ekranı açılır. */
    const s = await api('/api/surum').catch(() => null);
    if (s && s.kurulum) kurulumEkrani(); else girisEkrani();
  }
}

baslat();
