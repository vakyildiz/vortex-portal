/**
 * E-posta bildirimleri. Sunucu maili kendisi göndermez: olayı Make.com
 * web kancasına iletir; maili kanca sahibinin hesabı gönderir.
 * Kanca adresi gizlidir, ortam değişkeninden okunur (VORTEX_BILDIRIM_URL);
 * tanımlı değilse hiçbir şey gönderilmez, portal çalışmaya devam eder.
 *
 * İki tür olay var (20.11.2026):
 *  - atama: sipariş tedarike açılınca atanan kişiye anında mail
 *  - ozet:  yöneticiler dışındakilerin yaptığı değişiklikler saatte bir tek mailde
 * Maillerde fiyat, maliyet ve aracı katmanına ait hiçbir bilgi yer almaz.
 */
import { db } from './db.mjs';
import { gonderPush } from './push.mjs';

/* Kayda değmeyen yazma uçları: oturum, arama ve aracıya özel işaretler. */
const KAYIT_DISI = new Set([
  'POST /api/giris', 'POST /api/cikis', 'POST /api/son-fiyat',
  'POST /api/urun/toplu-eslestir', 'POST /api/teklif/:id/senkron-goruldu',
]);

const ISLEM_ADLARI = {
  'POST /api/teklif': 'Teklif açtı',
  'PUT /api/teklif/:id': 'Teklifi/siparişi düzenledi',
  'DELETE /api/teklif/:id': 'Teklifi sildi',
  'POST /api/teklif/:id/durum': 'Durumu değiştirdi',
  'POST /api/teklif/:id/kopyala': 'Teklifi kopyaladı',
  'POST /api/teklif/:id/takip': 'Teklif takibine not ekledi',
  'POST /api/teklif/:id/para-birimi': 'Para birimini değiştirdi',
  'POST /api/teklif-silinen/:id/geri-al': 'Silinen teklifi geri aldı',
  'POST /api/siparis/:id/tedarike-aktar': 'Siparişi tedarike aktardı',
  'POST /api/tedarik/:id': 'Tedarik kaydı girdi',
  'POST /api/tedarik/:id/atama': 'Tedarik atamasını değiştirdi',
  'POST /api/tedarik/:id/eslestir': 'Tedarik eşleştirmesi yaptı',
  'POST /api/musteri': 'Müşteri açtı',
  'PUT /api/musteri/:id': 'Müşteri kartını düzenledi',
  'DELETE /api/musteri/:id': 'Müşteriyi sildi',
  'POST /api/sevkiyat': 'Sevkiyat açtı',
  'PUT /api/sevkiyat/:id': 'Sevkiyatı düzenledi',
  'DELETE /api/sevkiyat/:id': 'Sevkiyatı sildi',
  'POST /api/tahsilat': 'Tahsilat girdi',
  'PUT /api/tahsilat/:id': 'Tahsilatı düzenledi',
  'DELETE /api/tahsilat/:id': 'Tahsilatı sildi',
  'POST /api/aktivite': 'Not ekledi',
  'POST /api/gorev': 'Görev atadı',
  'PUT /api/gorev/:id': 'Görevi güncelledi',
  'DELETE /api/gorev/:id': 'Görevi sildi',
};

/** Rota anahtarını okunur işleme çevirir; listede yoksa ham anahtar kalır. */
export function islemAdi(anahtar) {
  return ISLEM_ADLARI[anahtar] || anahtar;
}

/** Değişiklik kaydedilir mi: yöneticinin kendi hesabı ve aracı hesabı hariç her yazma. */
export function kaydedilirMi(kullanici, metot, anahtar) {
  if (!kullanici || metot === 'GET' || metot === 'HEAD' || KAYIT_DISI.has(anahtar)) return false;
  if (kullanici.rol === 'ARACI') return false;
  // Ajan şirket yetkisiyle de çalışsa yönetici değildir, kaydedilir
  return !(kullanici.rol === 'SIRKET' && !kullanici.ajan);
}

/** İşlemin dokunduğu kaydın okunur adı: teklif no, müşteri unvanı, sevkiyat no.
 *  Kayıt aracı katmanındaysa null döner: o işlem özete hiç girmez (25.11.2026). */
export function kayitAdi(anahtar, params = {}, sonuc = null) {
  const id = Number(params.id);
  try {
    if (id && /^(POST|PUT|DELETE) \/api\/(teklif|siparis|tedarik|teklif-silinen)\//.test(anahtar)) {
      const t = db().prepare(`SELECT t.teklif_no, t.katman, m.unvan FROM teklif t
        LEFT JOIN musteri m ON m.id=t.musteri_id WHERE t.id=?`).get(id);
      if (t?.katman === 'ARACI') return null;
      if (t) return [t.teklif_no, t.unvan].filter(Boolean).join(' · ');
    }
    if (id && anahtar.includes('/api/musteri/')) {
      const m = db().prepare('SELECT unvan FROM musteri WHERE id=?').get(id);
      if (m) return m.unvan;
    }
    if (id && anahtar.includes('/api/sevkiyat/')) {
      const s = db().prepare(`SELECT sevkiyat_no, katman FROM sevkiyat WHERE id=?`).get(id);
      if (s?.katman === 'ARACI') return null;
      if (s) return s.sevkiyat_no;
    }
  } catch { /* ad bulunamazsa kimlik yeter */ }
  if (sonuc && typeof sonuc === 'object') {
    if (sonuc.katman === 'ARACI') return null;
    const ad = sonuc.teklif_no || sonuc.sevkiyat_no || sonuc.unvan;
    if (ad) return String(ad);
  }
  return id ? `#${id}` : '';
}

/** Değişikliği özet kuyruğuna yazar. Kayıt hatası işlemi asla bozmaz. */
export function degisiklikKaydet(kullanici, anahtar, kayit) {
  try {
    db().prepare(`INSERT INTO bildirim_kayit (kullanici, islem, kayit) VALUES (?,?,?)`)
      .run(kullanici.ad || kullanici.kod, islemAdi(anahtar), kayit || null);
  } catch (e) { console.error('[bildirim] kayıt yazılamadı:', e.message); }
}

const kacis = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Make satır sonlarını <br>'e çeviriyor; gövde tek satıra indirilir yoksa paragraflar arası boşluk açılır
const sarmal = (ic) => `<div style="font-family:Arial,Helvetica,sans-serif;font-size:13px">${ic.replace(/\n\s*/g, '')}</div>`;
const portalBag = () => {
  const a = process.env.VORTEX_ADRES;
  return a ? `<p><a href="${kacis(a)}">Portalı aç</a></p>` : '';
};

/** Saatlik özet mailinin gövdesi. */
export function ozetHtml(satirlar) {
  const tr = satirlar.map((r) => `<tr>
    <td style="padding:3px 10px 3px 0;white-space:nowrap">${kacis(String(r.zaman).slice(11, 16))}</td>
    <td style="padding:3px 10px 3px 0">${kacis(r.kullanici)}</td>
    <td style="padding:3px 10px 3px 0">${kacis(r.islem)}</td>
    <td style="padding:3px 0">${kacis(r.kayit || '')}</td></tr>`).join('');
  return sarmal(`<p>Portalda son bir saatte ${satirlar.length} değişiklik yapıldı:</p>
    <table style="border-collapse:collapse;font-size:13px">
      <tr style="text-align:left"><th>Saat</th><th>Kim</th><th>İşlem</th><th>Kayıt</th></tr>${tr}</table>
    ${portalBag()}`);
}

/** Siparişin tedarik ekranını doğrudan açan bağlantı (portal ?ac= parametresini okur). */
const siparisBag = (id) => {
  const a = process.env.VORTEX_ADRES;
  return a ? `<p><a href="${kacis(a)}/?ac=tedarik-detay&amp;id=${Number(id)}">Siparişi portalda aç</a></p>` : '';
};

const sayiYaz = (n) => Number(n || 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 });
const TABLO = 'border-collapse:collapse;font-size:13px';
const HUCRE = 'padding:3px 12px 3px 0;border-bottom:1px solid #e4e4e4';

/** Ürün listesi tablosu: ad, firma, adet. Fiyat yok. */
function urunTablosu(kalemler) {
  return `<table style="${TABLO}"><tr style="text-align:left"><th style="${HUCRE}">Ürün</th>
    <th style="${HUCRE}">Firma</th><th style="${HUCRE};text-align:right">Adet</th></tr>${kalemler.map((k) => `<tr>
    <td style="${HUCRE}">${kacis(k.urun_adi)}</td><td style="${HUCRE}">${kacis(k.firma || '')}</td>
    <td style="${HUCRE};text-align:right">${sayiYaz(k.adet)}</td></tr>`).join('')}</table>`;
}

/** Atama mailinin gövdesi. */
export function atamaHtml({ id, alici_ad, teklif_no, musteri, kalemler, atayan }) {
  return sarmal(`<p>Merhaba ${kacis(alici_ad)},</p>
    <p>${kacis(atayan)} sana bir sipariş atadı.</p>
    <p><b>${kacis(teklif_no)}</b>${musteri ? ` · ${kacis(musteri)}` : ''} · ${kalemler.length} kalem</p>
    ${urunTablosu(kalemler)}${siparisBag(id)}`);
}

/** Olayı Make kancasına iletir. Kanca tanımlı değilse false döner. */
export async function gonder(olay) {
  const adres = process.env.VORTEX_BILDIRIM_URL;
  if (!adres) return false;
  try {
    const c = await fetch(adres, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(olay), signal: AbortSignal.timeout(15000),
    });
    if (!c.ok) console.error('[bildirim] kanca cevabı', c.status);
    return c.ok;
  } catch (e) {
    console.error('[bildirim] gönderilemedi:', e.message);
    return false;
  }
}

/** Siparişe atanan kişiye anında mail. Aracı siparişi ve adresi olmayan kişi atlanır. */
const siparisBilgisi = (id) => db().prepare(`SELECT t.id, t.teklif_no, t.tedarike_aktaran, m.unvan
    FROM teklif t LEFT JOIN musteri m ON m.id=t.musteri_id WHERE t.id=? AND t.katman <> 'ARACI'`).get(id);
const kalemListesi = (id) => db().prepare(
  'SELECT urun_adi, firma, adet FROM teklif_satiri WHERE teklif_id=? ORDER BY sira, id').all(id);

export function atamaBildir(teklifId, kullaniciId, atayan) {
  const u = db().prepare('SELECT ad, eposta FROM kullanici WHERE id=? AND aktif=1').get(kullaniciId);
  if (!u || !u.eposta) return;
  const t = siparisBilgisi(teklifId);
  if (!t) return;
  gonder({
    tur: 'atama', alici: u.eposta,
    konu: `Sana sipariş atandı: ${t.teklif_no}`,
    html: atamaHtml({ id: t.id, alici_ad: u.ad, teklif_no: t.teklif_no, musteri: t.unvan,
      kalemler: kalemListesi(teklifId), atayan }),
  });
}

/** Görev mailinin gövdesi. Müşteri adı yalnız tedarik dışı alıcıya yazılır. */
export function gorevHtml({ alici_ad, atayan, baslik, aciklama, son_tarih, musteri }) {
  const a = process.env.VORTEX_ADRES;
  return sarmal(`<p>Merhaba ${kacis(alici_ad)},</p>
    <p>${kacis(atayan)} sana bir görev atadı.</p>
    <p><b>${kacis(baslik)}</b>${musteri ? ` · ${kacis(musteri)}` : ''}${son_tarih ? ` · son tarih ${kacis(son_tarih)}` : ''}</p>
    ${aciklama ? `<p>${kacis(aciklama)}</p>` : ''}
    ${a ? `<p><a href="${kacis(a)}/?ac=gorev">Görevlerimi aç</a></p>` : ''}`);
}

/** Görev atanınca atanan kişiye anında mail. Kendine atanan görev ve adresi olmayan kişi atlanır. */
export function gorevBildir(gorevId, atayan) {
  const g = db().prepare(`SELECT g.*, u.ad alici_ad, u.eposta, u.rol, m.unvan musteri
    FROM gorev g JOIN kullanici u ON u.id = g.atanan_id AND u.aktif = 1
    LEFT JOIN musteri m ON m.id = g.musteri_id WHERE g.id = ?`).get(gorevId);
  if (!g || !g.eposta || g.atanan_id === g.atayan_id) return null;
  return gonder({
    tur: 'gorev', alici: g.eposta,
    konu: `Sana görev atandı: ${g.baslik}`,
    html: gorevHtml({ alici_ad: g.alici_ad, atayan, baslik: g.baslik, aciklama: g.aciklama,
      son_tarih: g.son_tarih, musteri: g.rol === 'TEDARIK' ? null : g.musteri }),
  });
}

/* ── Değişiklik bildirimleri ─────────────────────────────────────────────
   Yazma isteğinden önce siparişin bir anlık görüntüsü alınır, sonra
   karşılaştırılır. Kalem satırları kaydedilirken yeniden yazılabildiği için
   kalemler ürün adına göre eşlenir. */

/** Ürün adına göre toplam adet. */
export function kalemHaritasi(kalemler) {
  const m = new Map();
  for (const k of kalemler) {
    const ad = String(k.urun_adi || '').trim();
    m.set(ad, { urun_adi: ad, firma: k.firma, adet: (m.get(ad)?.adet || 0) + Number(k.adet || 0) });
  }
  return m;
}

/** İki kalem haritası arasındaki farklar: eklendi, çıkarıldı, adet değişti. */
export function kalemFarki(once, sonra) {
  const f = [];
  for (const [ad, k] of sonra) {
    const o = once.get(ad);
    if (!o) f.push({ tur: 'Eklendi', urun_adi: ad, once: null, sonra: k.adet });
    else if (Math.abs(o.adet - k.adet) > 1e-9) f.push({ tur: 'Adet değişti', urun_adi: ad, once: o.adet, sonra: k.adet });
  }
  for (const [ad, o] of once) if (!sonra.has(ad)) f.push({ tur: 'Çıkarıldı', urun_adi: ad, once: o.adet, sonra: null });
  return f;
}

export function farkHtml({ id, alici_ad, teklif_no, musteri, degistiren, farklar, kalemler }) {
  const satir = (x) => `<tr><td style="${HUCRE}">${kacis(x.tur)}</td><td style="${HUCRE}">${kacis(x.urun_adi)}</td>
    <td style="${HUCRE};text-align:right">${x.once == null ? '' : sayiYaz(x.once)}</td>
    <td style="${HUCRE};text-align:right">${x.sonra == null ? '' : sayiYaz(x.sonra)}</td></tr>`;
  return sarmal(`<p>Merhaba ${kacis(alici_ad)},</p>
    <p>${kacis(degistiren)}, sana atanan <b>${kacis(teklif_no)}</b>${musteri ? ` · ${kacis(musteri)}` : ''} siparişinin kalemlerini değiştirdi:</p>
    <table style="${TABLO}"><tr style="text-align:left"><th style="${HUCRE}">Değişiklik</th><th style="${HUCRE}">Ürün</th>
    <th style="${HUCRE};text-align:right">Önce</th><th style="${HUCRE};text-align:right">Şimdi</th></tr>${farklar.map(satir).join('')}</table>
    <p>Siparişin güncel hali (${kalemler.length} kalem):</p>${urunTablosu(kalemler)}${siparisBag(id)}`);
}

export function tedarikHtml({ id, alici_ad, teklif_no, musteri, guncelleyen, farklar, ozet, eksikler }) {
  const satir = (x) => `<tr><td style="${HUCRE}">${kacis(x.urun_adi)}</td>
    <td style="${HUCRE};text-align:right">${sayiYaz(x.once)}</td><td style="${HUCRE};text-align:right">${sayiYaz(x.sonra)}</td>
    <td style="${HUCRE};text-align:right">${sayiYaz(x.gerekli)}</td></tr>`;
  return sarmal(`<p>Merhaba ${kacis(alici_ad)},</p>
    <p>${kacis(guncelleyen)}, <b>${kacis(teklif_no)}</b>${musteri ? ` · ${kacis(musteri)}` : ''} siparişinin tedarik bilgisini güncelledi.</p>
    ${farklar.length ? `<p>Değişen kalemler (toplanan adet):</p>
    <table style="${TABLO}"><tr style="text-align:left"><th style="${HUCRE}">Ürün</th><th style="${HUCRE};text-align:right">Önce</th>
    <th style="${HUCRE};text-align:right">Şimdi</th><th style="${HUCRE};text-align:right">Gerekli</th></tr>${farklar.map(satir).join('')}</table>`
    : '<p>Toplanan adetlerde değişiklik yok; not veya tedarikçi bilgisi güncellendi.</p>'}
    <p><b>Son durum:</b> ${sayiYaz(ozet.gelen)} / ${sayiYaz(ozet.gerekli)} adet toplandı, ${ozet.acik} kalem açık.</p>
    ${eksikler.length ? `<p>Eksik kalan kalemler:</p><table style="${TABLO}"><tr style="text-align:left"><th style="${HUCRE}">Ürün</th>
    <th style="${HUCRE};text-align:right">Eksik</th></tr>${eksikler.map((k) => `<tr><td style="${HUCRE}">${kacis(k.urun_adi)}</td>
    <td style="${HUCRE};text-align:right">${sayiYaz(k.eksik)}</td></tr>`).join('')}</table>` : ''}
    ${siparisBag(id)}`);
}

const gelenHaritasi = (durum) => new Map(durum.kalemler.map((k) => [k.id, k]));

/** Yazmadan önce alınan görüntü; ilgilenilmeyen uçlarda null. */
export async function degisimOncesi(anahtar, params) {
  const id = Number(params.id);
  if (!id) return null;
  try {
    if (anahtar === 'PUT /api/teklif/:id') {
      const atanan = db().prepare('SELECT 1 FROM tedarik_atama WHERE teklif_id=? LIMIT 1').get(id);
      return atanan && siparisBilgisi(id) ? { kalemler: kalemHaritasi(kalemListesi(id)) } : null;
    }
    if (anahtar === 'POST /api/tedarik/:id' && siparisBilgisi(id)) {
      const { tedarikDurumu } = await import('./api.mjs');
      return { durum: gelenHaritasi(tedarikDurumu(id, 'SIRKET')) };
    }
  } catch (e) { console.error('[bildirim] önce görüntüsü alınamadı:', e.message); }
  return null;
}

/** Başarılı yazmadan sonra farkı ilgili kişiye yollar. Hata işlemi bozmaz. */
export async function degisimSonrasi(anahtar, params, once, kullanici) {
  if (!once || !kullanici) return;
  const id = Number(params.id);
  const d = db();
  try {
    const t = siparisBilgisi(id);
    if (!t) return;
    if (once.kalemler) {
      const kalemler = kalemListesi(id);
      const farklar = kalemFarki(once.kalemler, kalemHaritasi(kalemler));
      if (!farklar.length) return;
      const alicilar = d.prepare(`SELECT k.id, k.ad, k.eposta FROM tedarik_atama a JOIN kullanici k ON k.id=a.kullanici_id
        WHERE a.teklif_id=? AND k.aktif=1 AND k.eposta IS NOT NULL AND k.eposta <> ''`).all(id);
      for (const u of alicilar) {
        if (u.id === kullanici.id) continue;   // kendi değişikliği kendisine gitmez
        gonder({ tur: 'kalem', alici: u.eposta, konu: `Sipariş değişti: ${t.teklif_no}`,
          html: farkHtml({ id, alici_ad: u.ad, teklif_no: t.teklif_no, musteri: t.unvan,
            degistiren: kullanici.ad, farklar, kalemler }) });
      }
    }
    if (once.durum) {
      const { tedarikDurumu } = await import('./api.mjs');
      const durum = tedarikDurumu(id, 'SIRKET');
      const farklar = durum.kalemler.filter((k) => Math.abs((once.durum.get(k.id)?.gelen || 0) - k.gelen) > 1e-9)
        .map((k) => ({ urun_adi: k.urun_adi, once: once.durum.get(k.id)?.gelen || 0, sonra: k.gelen, gerekli: k.gerekli }));
      // Siparişi tedarike aktaran kişiye gider; bulunamazsa şirket kullanıcısına
      const alici = d.prepare(`SELECT id, ad, eposta FROM kullanici WHERE ad=? AND aktif=1
          AND eposta IS NOT NULL AND eposta <> ''`).get(t.tedarike_aktaran || '')
        || d.prepare(`SELECT id, ad, eposta FROM kullanici WHERE rol='SIRKET' AND aktif=1
          AND eposta IS NOT NULL AND eposta <> '' ORDER BY id LIMIT 1`).get();
      if (!alici || alici.id === kullanici.id) return;
      gonder({ tur: 'tedarik', alici: alici.eposta,
        konu: `Tedarik güncellendi: ${t.teklif_no} · ${durum.ozet.acik} kalem açık`,
        html: tedarikHtml({ id, alici_ad: alici.ad, teklif_no: t.teklif_no, musteri: t.unvan,
          guncelleyen: kullanici.ad, farklar, ozet: durum.ozet, eksikler: durum.kalemler.filter((k) => k.eksik > 0) }) });
    }
  } catch (e) { console.error('[bildirim] değişiklik maili hazırlanamadı:', e.message); }
}

let gonderiliyor = false;
/** Bekleyen değişiklikleri tek mailde yöneticiye yollar; başarılıysa işaretler. */
export async function ozetGonder() {
  if (gonderiliyor || !process.env.VORTEX_BILDIRIM_URL) return;
  gonderiliyor = true;
  try {
    const d = db();
    const alici = d.prepare(`SELECT eposta FROM kullanici
      WHERE rol='SIRKET' AND aktif=1 AND eposta IS NOT NULL AND eposta <> '' ORDER BY id LIMIT 1`).get();
    if (!alici) return;
    const satirlar = d.prepare(`SELECT id, datetime(zaman,'localtime') zaman, kullanici, islem, kayit
      FROM bildirim_kayit WHERE gonderildi=0 ORDER BY id LIMIT 300`).all();
    if (!satirlar.length) return;
    const ok = await gonder({
      tur: 'ozet', alici: alici.eposta,
      konu: `Portal değişiklik özeti: ${satirlar.length} işlem`,
      html: ozetHtml(satirlar),
    });
    if (ok) {
      d.prepare('UPDATE bildirim_kayit SET gonderildi=1 WHERE id <= ? AND gonderildi=0')
        .run(satirlar[satirlar.length - 1].id);
    }
  } finally { gonderiliyor = false; }
}

/** Her saat başı özet gönderimini kurar. */
export function ozetZamanlayici() {
  const saat = 60 * 60 * 1000;
  setTimeout(() => { ozetGonder(); setInterval(ozetGonder, saat); }, saat - (Date.now() % saat));
}

/* ── Ek adet talebi ──────────────────────────────────────────────────────
   Talep açılınca şirket kullanıcılarına (onaylayan: yönetici) iki kanaldan
   haber gider: e-posta ve telefon bildirimi. İkisi de aynı bağlantıyı açar
   (?ac=ek-adet-talep&id=N); portal açılış penceresi üçüncü kanaldır. Fiyat
   yok, yalnız sipariş, ürün ve adetler. */
const talepBag = (id) => `${process.env.VORTEX_ADRES || ''}/?ac=ek-adet-talep&id=${Number(id)}`;

export function ekAdetTalepHtml(t) {
  return sarmal(`<p>Onay bekleyen ek adet talebi:</p>
    <p><b>${kacis(t.teklif_no)}</b>${t.musteri ? ` · ${kacis(t.musteri)}` : ''}</p>
    <table style="${TABLO}">
      <tr><td style="${HUCRE}">Ürün</td><td style="${HUCRE}"><b>${kacis(t.urun_adi)}</b></td></tr>
      <tr><td style="${HUCRE}">Mevcut adet</td><td style="${HUCRE}">${sayiYaz(t.mevcut_adet)}</td></tr>
      <tr><td style="${HUCRE}">Ek adet</td><td style="${HUCRE}">+${sayiYaz(t.ek_adet)}</td></tr>
      <tr><td style="${HUCRE}">Yeni adet</td><td style="${HUCRE}"><b>${sayiYaz(t.yeni_adet)}</b></td></tr>
      <tr><td style="${HUCRE}">Talep eden</td><td style="${HUCRE}">${kacis(t.talep_eden)}</td></tr>
      ${t.notlar ? `<tr><td style="${HUCRE}">Not</td><td style="${HUCRE}">${kacis(t.notlar)}</td></tr>` : ''}
    </table>
    ${process.env.VORTEX_ADRES ? `<p><a href="${kacis(talepBag(t.id))}">Talebi incele</a></p>` : ''}`);
}

export async function ekAdetTalepBildir(t) {
  const d = db();
  const alicilar = d.prepare(`SELECT id, eposta FROM kullanici WHERE rol='SIRKET' AND aktif=1`).all();
  for (const u of alicilar) {
    if (u.eposta) gonder({ tur: 'ek_adet_talep', alici: u.eposta,
      konu: `Ek adet talebi: ${t.teklif_no} · ${t.urun_adi} +${sayiYaz(t.ek_adet)}`, html: ekAdetTalepHtml(t) });
  }
  const aboneler = d.prepare(`SELECT p.* FROM push_abone p JOIN kullanici k ON k.id = p.kullanici_id
     WHERE k.rol='SIRKET' AND k.aktif=1`).all();
  await pushDagit(aboneler, {
    baslik: `Ek adet talebi · ${t.teklif_no}`,
    metin: `${t.urun_adi}: ${sayiYaz(t.mevcut_adet)} + ${sayiYaz(t.ek_adet)} = ${sayiYaz(t.yeni_adet)} (${t.talep_eden})`,
    etiket: 'ek-adet-talep-' + t.id,
    url: `/?ac=ek-adet-talep&id=${Number(t.id)}`,
  });
}

/* Karar talebi açana döner (ürün kararı, 26.11.2026): e-posta ve telefon
   bildirimi aynı talep ekranını açar. Ajan portal kullanıcısı
   olarak bildirim almaz; kararı kapıdan okur. */
export async function ekAdetKararBildir(t) {
  const d = db();
  const u = d.prepare(`SELECT id, ad, eposta FROM kullanici WHERE aktif=1 AND rol IN ('OFIS','SIRKET','ARACI')
     AND (ad = ? OR kod = ?) AND kod <> 'merlin' ORDER BY (rol='OFIS') DESC LIMIT 1`).get(t.talep_eden, t.talep_eden);
  if (!u) return;
  const sonuc = t.durum === 'Onaylandı' ? `onaylandı: ${sayiYaz(t.mevcut_adet)} → ${sayiYaz(t.yeni_adet)}` : 'reddedildi';
  if (u.eposta) gonder({ tur: 'ek_adet_karar', alici: u.eposta,
    konu: `Ek adet talebi ${t.durum.toLowerCase()}: ${t.teklif_no} · ${t.urun_adi}`,
    html: sarmal(`<p>Merhaba ${kacis(u.ad)},</p>
      <p><b>${kacis(t.teklif_no)}</b> · ${kacis(t.urun_adi)} için +${sayiYaz(t.ek_adet)} adet talebin <b>${kacis(sonuc)}</b>.</p>
      <p>Karar: ${kacis(t.karar_veren || '')}${t.karar_notu ? ` · ${kacis(t.karar_notu)}` : ''}</p>
      ${process.env.VORTEX_ADRES ? `<p><a href="${kacis(talepBag(t.id))}">Talebi aç</a></p>` : ''}`) });
  await pushDagit(d.prepare('SELECT * FROM push_abone WHERE kullanici_id=?').all(u.id), {
    baslik: `Talep ${t.durum.toLowerCase()} · ${t.teklif_no}`,
    metin: `${t.urun_adi}: ${sonuc}`,
    etiket: 'ek-adet-talep-' + t.id,
    url: `/?ac=ek-adet-talep&id=${Number(t.id)}`,
  });
}

async function pushDagit(aboneler, veri) {
  const d = db();
  for (const a of aboneler) {
    const r = await gonderPush(a, veri);
    if (r.gecersiz) d.prepare('DELETE FROM push_abone WHERE id=?').run(a.id);
    else d.prepare(`UPDATE push_abone SET ${r.ok ? "son_basari=datetime('now'), son_hata=NULL" : 'son_hata=?'} WHERE id=?`)
      .run(...(r.ok ? [a.id] : [`${r.kod} ${r.hata || ''}`.trim(), a.id]));
  }
}
