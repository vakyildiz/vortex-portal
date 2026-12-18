/**
 * Demo verisi yükler: tanıtım ve deneme kurulumu için uydurma müşteri,
 * teklif, takip ve tahsilat kayıtları. Ürünler gerçek katalogdan seçilir.
 *
 * Çalışan bir sunucuya HTTP ile bağlanır; numaralama, hesap ve doğrulama
 * portalın kendi kurallarından geçer.
 *
 * Kullanım:
 *   node araclar/demo-veri.mjs [http://127.0.0.1:7311] [--zorla]
 *
 * Müşteri tablosu doluysa durur; --zorla ile üstüne yazar.
 */
const B = (process.argv.find((a) => a.startsWith('http')) || 'http://127.0.0.1:7311').replace(/\/$/, '');
const ZORLA = process.argv.includes('--zorla');
const PIN = process.env.VORTEX_PIN_YONETICI || '1111';

let cerez = '';
async function iste(yol, yontem = 'GET', govde = null) {
  const c = await fetch(B + yol, {
    method: yontem,
    headers: { 'Content-Type': 'application/json', ...(cerez ? { cookie: cerez } : {}) },
    body: govde ? JSON.stringify(govde) : undefined,
  });
  const set = c.headers.get('set-cookie');
  if (set) cerez = set.split(';')[0];
  const metin = await c.text();
  let veri = null;
  try { veri = JSON.parse(metin); } catch { /* düz metin */ }
  if (c.status !== 200) throw new Error(`${yontem} ${yol} → HTTP ${c.status}: ${metin.slice(0, 300)}`);
  return veri;
}

const MUSTERILER = [
  { unvan: 'Medico Trade FZE', ulke: 'Birleşik Arap Emirlikleri', sehir: 'Dubai',
    adres: 'Jebel Ali Free Zone, Warehouse 14', yetkili: 'A. Rahman', email: 'purchase@medicotrade.example',
    telefon: '+971 4 000 00 00', para_birimi: 'USD', temsilci: 'Yönetici', risk_limiti: 150000,
    etiketler: 'Körfez, aktif' },
  { unvan: 'Nile Pharma Import', ulke: 'Mısır', sehir: 'Kahire',
    adres: 'Nasr City, Block 7', yetkili: 'M. Fouad', email: 'info@nilepharma.example',
    telefon: '+20 2 000 0000', para_birimi: 'USD', temsilci: 'Yönetici', risk_limiti: 80000,
    etiketler: 'Afrika' },
  { unvan: 'Balkan Medikal DOO', ulke: 'Kuzey Makedonya', sehir: 'Üsküp',
    adres: 'Bul. Partizanski Odredi 42', yetkili: 'S. Petrov', email: 'office@balkanmedikal.example',
    telefon: '+389 2 000 000', para_birimi: 'EUR', temsilci: 'Yönetici', risk_limiti: 60000,
    etiketler: 'Balkanlar, EU-GMP ister' },
  { unvan: 'Asgabat Saglyk Söwda', ulke: 'Türkmenistan', sehir: 'Aşkabat',
    adres: 'Bitarap Türkmenistan şaýoly 12', yetkili: 'D. Amanov', email: 'trade@asgabatsaglyk.example',
    telefon: '+993 12 000 000', para_birimi: 'USD', temsilci: 'Yönetici', risk_limiti: 120000,
    etiketler: 'Orta Asya, ihale' },
  { unvan: 'Tripoli Health Supply', ulke: 'Libya', sehir: 'Trablus',
    adres: 'Hay Al Andalus, Road 3', yetkili: 'K. Belhaj', email: 'supply@tripolihealth.example',
    telefon: '+218 21 000 0000', para_birimi: 'USD', temsilci: 'Yönetici', risk_limiti: 50000,
    etiketler: 'Kuzey Afrika' },
  { unvan: 'Nova Pharm Georgia LLC', ulke: 'Gürcistan', sehir: 'Tiflis',
    adres: 'Chavchavadze Ave 18', yetkili: 'N. Beridze', email: 'contact@novapharm.example',
    telefon: '+995 32 000 0000', para_birimi: 'EUR', temsilci: 'Yönetici', risk_limiti: 40000,
    etiketler: 'Kafkasya, yeni' },
];

/* İç pazar müşterileri: TL çalışır, KDV satış fiyatının üstüne biner. */
const IC_MUSTERILER = [
  { unvan: 'Anadolu Ecza Deposu A.Ş.', ulke: 'Türkiye', sehir: 'İstanbul',
    adres: 'Esenler, Giyimkent 3. Sk. No: 12', yetkili: 'H. Yılmaz',
    email: 'satinalma@anadoluecza.example', telefon: '+90 212 000 00 00',
    para_birimi: 'TRY', temsilci: 'Yönetici', risk_limiti: 2000000,
    etiketler: 'İç pazar, depo', odeme_kosulu: '60 gün vadeli' },
  { unvan: 'Ege Sağlık Ürünleri Ltd. Şti.', ulke: 'Türkiye', sehir: 'İzmir',
    adres: 'Bornova, 128 Sk. No: 4', yetkili: 'B. Demir',
    email: 'info@egesaglik.example', telefon: '+90 232 000 00 00',
    para_birimi: 'TRY', temsilci: 'Yönetici', risk_limiti: 750000,
    etiketler: 'İç pazar', odeme_kosulu: 'Peşin' },
  { unvan: 'Başkent Özel Hastanesi', ulke: 'Türkiye', sehir: 'Ankara',
    adres: 'Çankaya, Ziya Gökalp Cd. No: 30', yetkili: 'S. Kaya',
    email: 'eczane@baskenthastane.example', telefon: '+90 312 000 00 00',
    para_birimi: 'TRY', temsilci: 'Yönetici', risk_limiti: 500000,
    etiketler: 'İç pazar, hastane', odeme_kosulu: '90 gün vadeli' },
];

/* Katalogdan aranacak ürünler. Bulunamayan atlanır, sepet havuzdan tamamlanır. */
const SEPETLER = [
  ['parol', 'augmentin', 'nexium'],
  ['coraspin', 'glucophage'],
  ['crestor', 'concor', 'majezik'],
  ['xarelto', 'plavix'],
  ['dolorex', 'cipro'],
  ['lipitor', 'diovan', 'beloc'],
];

/* İhracat teklifleri. m = MUSTERILER içindeki sıra. */
const PLAN = [
  { m: 0, sepet: 0, durum: 'Gönderildi', marj: 22, adet: [500, 300, 200],
    takip: { kanal: 'E-posta', sonuc: 'Olumlu, karar bekleniyor', notlar: 'Fiyat listesi gönderildi' } },
  { m: 0, sepet: 3, durum: 'Onaylandı', marj: 19, adet: [800, 400], tahsilat: 0.4 },
  { m: 1, sepet: 1, durum: 'Onaylandı', marj: 26, adet: [1000, 600], tahsilat: 1 },
  { m: 2, sepet: 2, durum: 'Gönderildi', marj: 24, adet: [300, 300, 150],
    takip: { kanal: 'WhatsApp', sonuc: 'Revizyon istedi', notlar: 'EU-GMP belgesi istiyor' } },
  { m: 3, sepet: 4, durum: 'Onaylandı', marj: 18, adet: [2000, 1200], tahsilat: 0.6 },
  { m: 4, sepet: 5, durum: 'Taslak', marj: 28, adet: [250, 150, 100] },
  { m: 5, sepet: 0, durum: 'Taslak', marj: 30, adet: [120, 80, 60] },
  { m: 1, sepet: 2, durum: 'Kaybedildi', marj: 20, adet: [400, 200, 100],
    kayip_nedeni: 'Fiyat yüksek bulundu, başka tedarikçiden aldı' },
];

/* İç pazar teklifleri. m = IC_MUSTERILER içindeki sıra. Marjlar iç pazarda
   düşüktür: rekabet daha sert, KDV alışta indirildiği için maliyet de düşük. */
const IC_PLAN = [
  { m: 0, sepet: 1, durum: 'Onaylandı', marj: 12, adet: [600, 400], tahsilat: 0.5 },
  { m: 0, sepet: 4, durum: 'Gönderildi', marj: 14, adet: [300, 200],
    takip: { kanal: 'Telefon', sonuc: 'Olumlu, karar bekleniyor', notlar: 'Depo sorumlusu dönecek' } },
  { m: 1, sepet: 3, durum: 'Onaylandı', marj: 15, adet: [150, 100], tahsilat: 1 },
  { m: 2, sepet: 2, durum: 'Taslak', marj: 11, adet: [80, 60, 40] },
];

// Piyasada olmayan ürünle teklif gönderilemez (portal kuralı); demo onları seçmez
const satilir = (u) => u.piyasa_durumu !== 'PİYASADA YOK';
async function urunBul(kelime) {
  const liste = (await iste(`/api/urun?q=${encodeURIComponent(kelime)}&limit=20`)).filter(satilir);
  return liste.find((u) => Number(u.depocu_fiyati_tl) > 0) || liste[0] || null;
}

/* Yedek havuz: anahtar kelimeyle ürün bulunamazsa sepet buradan tamamlanır.
   Katalog hangi ülkenin listesi olursa olsun demo kurulur. */
let havuz = null, havuzSira = 0;
async function havuzdan() {
  if (!havuz) {
    const toplanan = [];
    for (const k of ['tablet', 'kapsul', 'enjek', 'serum', 'krem']) {
      try {
        const l = await iste(`/api/urun?q=${encodeURIComponent(k)}&limit=120`);
        toplanan.push(...l.filter((u) => satilir(u) && Number(u.depocu_fiyati_tl) > 0));
      } catch { /* bu kelime olmasin */ }
    }
    const gorulen = new Set();
    havuz = toplanan.filter((u) => !gorulen.has(u.id) && gorulen.add(u.id));
  }
  return havuz.length ? havuz[havuzSira++ % havuz.length] : null;
}

const g = await iste('/api/giris', 'POST', { kod: 'yonetici', pin: PIN });
if (!g) throw new Error('Giriş yapılamadı');
console.log('  giriş: yonetici');

const mevcut = await iste('/api/musteri');
if (Array.isArray(mevcut) && mevcut.length && !ZORLA) {
  console.error(`\n  Müşteri tablosunda ${mevcut.length} kayıt var. Üstüne yazmak için --zorla ekleyin.\n`);
  process.exit(1);
}

async function musterileriKur(liste, etiket) {
  const idler = [];
  for (const m of liste) {
    const r = await iste('/api/musteri', 'POST', m);
    idler.push(r.id);
    console.log(`  + müşteri ${r.unvan}${etiket}`);
  }
  return idler;
}
const musteriId = await musterileriKur(MUSTERILER, '');
const icMusteriId = await musterileriKur(IC_MUSTERILER, ' (iç pazar)');

/* Sepetler bir kez aranır; aynı ürün birden fazla teklifte kullanılabilir. */
const sepet = [];
for (const kelimeler of SEPETLER) {
  const urunler = [];
  const gorulen = new Set();
  for (const k of kelimeler) {
    const u = await urunBul(k);
    if (u && !gorulen.has(u.id)) { gorulen.add(u.id); urunler.push(u); }
  }
  while (urunler.length < kelimeler.length) {
    const u = await havuzdan();
    if (!u) break;
    if (gorulen.has(u.id)) continue;
    gorulen.add(u.id); urunler.push(u);
  }
  sepet.push(urunler);
}

let teklifSayisi = 0, tahsilatSayisi = 0;

async function teklifKur(p, musteriler, pazar) {
  const urunler = sepet[p.sepet].filter(Boolean);
  if (!urunler.length) { console.log(`  ! sepet ${p.sepet} boş, teklif atlandı`); return; }

  const yeni = await iste('/api/teklif', 'POST', { musteri_id: musteriler[p.m], pazar });
  const tid = yeni.teklif.id;
  const tno = yeni.teklif.teklif_no;
  const satirlar = urunler.map((u, i) => ({
    urun_id: u.id, barkod: u.barkod, urun_adi: u.ad, firma: u.firma,
    mensei: u.mensei, etken_madde: u.etken_madde,
    depocu_fiyati_tl: u.depocu_fiyati_tl,
    indirimli_depocu_fiyati_tl: u.indirimli_depocu_fiyati_tl,
    adet: p.adet[i] ?? 100,
    marj_yuzde: p.marj + i,
  }));
  await iste(`/api/teklif/${tid}`, 'PUT', { satirlar, dahili_notlar: 'Demo kaydı' });

  if (p.durum !== 'Taslak') {
    await iste(`/api/teklif/${tid}/durum`, 'POST',
      { durum: p.durum, ...(p.kayip_nedeni ? { kayip_nedeni: p.kayip_nedeni } : {}) });
  }
  if (p.takip) await iste(`/api/teklif/${tid}/takip`, 'POST', p.takip);

  /* Tahsilat: bakiyenin bir kısmı yatırılır. Tutar portalın kendi
     hesabından okunur, burada elle hesaplanmaz. */
  if (p.tahsilat) {
    const tam = await iste(`/api/teklif/${tid}`);
    const borc = Number(tam.tahsilat_ozeti?.bakiye ?? 0);
    const pb = tam.teklif?.para_birimi || 'USD';
    if (borc > 0.005 && pb !== 'EUR') {
      const tutar = Math.round(borc * p.tahsilat * 100) / 100;
      await iste('/api/tahsilat', 'POST', {
        musteri_id: musteriler[p.m], tutar, para_birimi: pb, pazar, yontem: 'Havale',
        aciklama: 'Demo tahsilatı', dagitimlar: [{ teklif_id: tid, tutar }],
      });
      tahsilatSayisi++;
    } else if (borc > 0.005) {
      console.log(`  ! ${tno} ${pb} cinsinden, demo tahsilatı atlandı`);
    }
  }
  teklifSayisi++;
  console.log(`  + teklif ${tno} · ${pazar === 'IC' ? 'iç pazar' : 'ihracat'} · ${p.durum} · ${satirlar.length} kalem`);
}

for (const p of PLAN) await teklifKur(p, musteriId, 'IHRACAT');
for (const p of IC_PLAN) await teklifKur(p, icMusteriId, 'IC');

/* İleri aşama: bir sipariş tedarike aktarılır, tedarik girilir ve kısmi
   sevkiyat açılır. Tedarik ve Sevkiyat ekranları boş kalmasın; tanıtımda
   işin tamamı görünsün. */
async function ileriAsama() {
  const siparisler = await iste('/api/siparis?pazar=IHRACAT');
  const s = siparisler.find((x) => x.asama === 'yeni');
  if (!s) { console.log('  ! uygun sipariş yok, ileri aşama atlandı'); return; }

  await iste(`/api/siparis/${s.id}/tedarike-aktar`, 'POST', {});
  const tedarikci = await iste('/api/tedarikci', 'POST', { ad: 'Marmara Ecza Deposu' });

  const bekleyen = await iste('/api/sevk-bekleyen?pazar=IHRACAT');
  const kayit = bekleyen.find((b) => b.teklif.id === s.id);
  if (!kayit) return;

  /* Tedarik tam gelmez: ilk kalem eksik toplanır. Portalın eksik kapatma
     ve kısmi sevk davranışı tanıtımda görünsün. */
  await iste(`/api/tedarik/${s.id}`, 'POST', {
    kayitlar: kayit.satirlar.map((r, i) => ({
      teklif_satiri_id: r.teklif_satiri_id,
      tedarikci_id: tedarikci.id,
      adet: i === 0 ? Math.round(r.siparis_adet * 0.6) : r.siparis_adet,
      notlar: i === 0 ? 'Kalanı gelecek hafta' : '',
    })),
  });

  const taze = (await iste('/api/sevk-bekleyen?pazar=IHRACAT')).find((b) => b.teklif.id === s.id);
  const satirlar = taze.satirlar
    .map((r) => ({ teklif_id: s.id, teklif_satiri_id: r.teklif_satiri_id,
      sevk_adet: Math.min(r.sevk_edilebilir ?? r.kalan, r.kalan), birim_fiyat_usd: r.birim_fiyat_usd }))
    .filter((r) => r.sevk_adet > 0);
  if (!satirlar.length) { console.log('  ! sevk edilebilir kalem yok'); return; }

  const sv = await iste('/api/sevkiyat', 'POST', {
    satirlar, tasiyici: 'DHL Global Forwarding', takip_no: 'DEMO-4821907',
    varis_ulke: taze.teklif.musteri_unvan ? 'TURKMENISTAN' : '', tasima_sekli: 'Karayolu',
    kalkis: 'İstanbul', varis: 'Aşkabat', durum: 'Yolda',
  });
  console.log(`  + sevkiyat ${sv.sevkiyat?.sevkiyat_no || sv.sevkiyat_no || ''} · ${satirlar.length} kalem`);
}

await ileriAsama();

/* Görevler: kullanıcılar birbirine iş atar; demo ekranı boş açılmasın. */
const kisiler = await iste('/api/gorev/kisiler');
const kim = (kod) => (kisiler.find((k) => k.kod === kod) || {}).id;
const gun = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const GOREVLER = [
  { baslik: 'Revize teklifi müşteriyle görüş', atanan: 'satis', son: 1, oncelik: 'yuksek', m: musteriId[0] },
  { baslik: 'Proforma için banka bilgisini teyit et', atanan: 'ofis', son: 3, oncelik: 'normal' },
  { baslik: 'Sevkiyat için koli ölçülerini gir', atanan: 'tedarik', son: 2, oncelik: 'normal' },
  { baslik: 'Aylık satış raporunu hazırla', atanan: 'yonetici', son: -1, oncelik: 'normal' },
];
for (const g of GOREVLER) {
  if (!kim(g.atanan)) continue;
  await iste('/api/gorev', 'POST', { baslik: g.baslik, atanan_id: kim(g.atanan), son_tarih: gun(g.son),
    oncelik: g.oncelik, ...(g.m ? { musteri_id: g.m } : {}) });
  console.log(`  + görev ${g.baslik} → ${g.atanan}`);
}

console.log(`\n  Demo verisi hazır: ${musteriId.length + icMusteriId.length} müşteri, `
  + `${teklifSayisi} teklif, ${tahsilatSayisi} tahsilat.\n`);
