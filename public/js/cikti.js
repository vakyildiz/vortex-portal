/* Vortex — PDF ve Excel çıktısı. v6.6 proforma düzeni korunur, şirket başlığı dinamiktir. */
import { bildir, kacis } from './cekirdek.js';

/* jsPDF'in yerleşik Helvetica'sı WinAnsi kodlamasındadır; İ ı Ş ş Ğ ğ taşımaz.
   İhracat belgesi İngilizce olduğundan Latin karşılık hem doğru hem okunaklıdır.
   (Excel çıktısı UTF-8'dir, orada Türkçe korunur.) */
const LATIN = { 'İ': 'I', 'ı': 'i', 'Ş': 'S', 'ş': 's', 'Ğ': 'G', 'ğ': 'g',
  'Ü': 'U', 'ü': 'u', 'Ö': 'O', 'ö': 'o', 'Ç': 'C', 'ç': 'c',
  'Â': 'A', 'â': 'a', 'Î': 'I', 'î': 'i', 'Û': 'U', 'û': 'u', '₺': 'TL', '€': 'EUR' };
const lat = (v) => String(v ?? '').replace(/[İıŞşĞğÜüÖöÇçÂâÎîÛû₺€]/g, (c) => LATIN[c] || c);

const hex = (h) => {
  const s = String(h || '#1E3A5F').replace('#', '');
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};
const p2 = (v) => (Number(v) || 0).toFixed(2);
const trTarih = (s) => {
  if (!s) return '';
  const d = new Date(String(s).length <= 10 ? s + 'T00:00:00' : s);
  return Number.isNaN(+d) ? String(s) : d.toLocaleDateString('tr-TR');
};
const enTarih = (s) => {
  if (!s) return '';
  const d = new Date(String(s).length <= 10 ? s + 'T00:00:00' : s);
  return Number.isNaN(+d) ? String(s)
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
/* EUR belgede EUR hesabı basılır; banka adı, şube ve SWIFT boşsa USD
   hesabındaki kullanılır (çoğu zaman aynı banka), IBAN ise her zaman ayrıdır. */
const bankaSatirlari = (sr, pb = 'USD') => (pb === 'TRY' ? [
  ['Banka:', sr.banka_adi], ['Sube:', sr.banka_sube], ['Sube kodu:', sr.sube_kodu],
  ['Hesap:', sr.hesap_sahibi], ['Hesap no:', sr.try_hesap_no], ['IBAN (TL):', sr.iban_try],
] : pb === 'EUR' ? [
  ['Bank:', sr.eur_banka_adi || sr.banka_adi], ['Branch:', sr.eur_banka_sube || sr.banka_sube],
  ['Branch Code:', sr.sube_kodu], ['Swift:', sr.eur_swift || sr.swift], ['Account:', sr.hesap_sahibi],
  ['Account No:', sr.eur_hesap_no], ['IBAN (EUR):', sr.iban_eur],
] : [
  ['Bank:', sr.banka_adi], ['Branch:', sr.banka_sube], ['Branch Code:', sr.sube_kodu], ['Swift:', sr.swift],
  ['Account:', sr.hesap_sahibi], ['Account No:', sr.hesap_no], ['IBAN (USD):', sr.iban_usd],
]).filter(([, v]) => v);
const paraKodu = (pb) => ({ EUR: 'EUR ', TRY: 'TL ' }[pb] || '$ ');
/** Kayıt iç pazara mı ait? Belge dili ve KDV satırı buna bağlı. */
const ic = (t) => String((t && t.pazar) || '').toUpperCase() === 'IC';
/* Belge, kendi para biriminin hesabı yoksa basılmaz: müşteri yanlış hesaba
   havale eder. USD hesabı zorunlu alan olduğundan yalnız EUR ve TL denetlenir. */
const IBAN_ALANI = { EUR: ['iban_eur', 'EUR'], TRY: ['iban_try', 'TL'] };
function eurIbanVarMi(sr, pb, goster) {
  const b = IBAN_ALANI[pb];
  if (!b || !goster || sr[b[0]]) return true;
  bildir(`${sr.ticari_ad || sr.unvan}: ${b[1]} IBAN girilmemiş. `
    + `Ayarlar > Şirketler'den ${b[1]} hesap bilgilerini girin.`, 'hata');
  return false;
}

/* ── PROFORMA PDF ────────────────────────────────────────────────────── */
export function pdfUret(T, hesap, sr) {
  if (!window.jspdf) { bildir('PDF kütüphanesi yüklenmedi', 'hata'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 13;
  const t = T.teklif;
  const pb = t.para_birimi || 'USD';
  const cs = paraKodu(pb);
  const icp = ic(t);
  if (!eurIbanVarMi(sr, pb, t.banka_goster)) return;
  /* İç pazar belgesi Türkçedir: aynı düzen, farklı dil ve KDV satırı. */
  const E = icp ? {
    baslik: 'PROFORMA FATURA', alanlar: ['No:', 'Tarih:', 'Gecerlilik:'],
    sutunlar: ['#', 'Urun Adi', 'Marka', 'Mensei', 'Etken Madde', 'Miktar', 'Birim Fiyat', 'Tutar'],
    toplamlar: 'TOPLAMLAR', araToplam: 'Ara Toplam:', navlun: 'Nakliye:', genel: 'GENEL TOPLAM:',
    banka: 'BANKA BILGILERI', notlar: 'NOTLAR:',
    teslim: 'Teslim: ', teslimYeri: 'Teslim yeri: ', odeme: 'Odeme: ',
    alici: 'FATURA EDILEN', gonderilen: 'TESLIM EDILEN', hazirlayan: 'Hazirlayan: ',
  } : {
    baslik: 'PROFORMA INVOICE', alanlar: ['PI No:', 'Date:', 'Validity:'],
    sutunlar: ['#', 'Product Name', 'Mark', 'Origin', 'Active Ingredient', 'Qty', 'Unit Price', 'Total'],
    toplamlar: 'TOTALS', araToplam: 'Sub Total:', navlun: 'Shipping:', genel: 'GRAND TOTAL:',
    banka: 'BANK DETAILS', notlar: 'NOTES:',
    teslim: 'Shipping: ', teslimYeri: 'Delivery: ', odeme: 'Payment: ',
    alici: 'BILL TO', gonderilen: 'SHIP TO', hazirlayan: 'Prepared by: ',
  };
  const gun = (v) => (icp ? trTarih(v) : enTarih(v));
  const ANA = hex(sr.renk);
  const SOLUK = [110, 128, 152];

  /* Başlık */
  doc.setFillColor(...ANA); doc.rect(M, M, W - 2 * M, 1.4, 'F');
  let logoW = 0;
  if (sr.logo_b64) {
    try { doc.addImage(sr.logo_b64, 'PNG', M, M + 3.5, 26, 20); logoW = 30; } catch { logoW = 0; }
  }
  const kW = 68, kX = W - M - kW, kY = M + 4, kH = 30;
  const solGenislik = kX - (M + logoW) - 5;   // sağ karta binmesin

  doc.setTextColor(...ANA); doc.setFont('helvetica', 'bold'); doc.setFontSize(17);
  doc.text(lat(sr.ticari_ad || sr.unvan).toUpperCase(), M + logoW, M + 11);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...SOLUK);
  if (sr.slogan) doc.text(lat(sr.slogan), M + logoW, M + 15.5);
  doc.setFontSize(6.4);
  let by = M + 19.5;
  const adres = lat([sr.adres, sr.sehir, sr.ulke].filter(Boolean).join(', '));
  if (adres) {
    doc.text(doc.splitTextToSize(adres, solGenislik), M + logoW, by);
    by += 3.4 * doc.splitTextToSize(adres, solGenislik).length;
  }
  // Resmi kayıt bilgileri: vergi dairesi, ticaret sicil, MERSİS
  const kayit = [
    sr.vergi_dairesi ? 'Tax Office: ' + sr.vergi_dairesi : null,
    sr.vergi_no ? 'VKN: ' + sr.vergi_no : null,
    sr.ticaret_sicil ? 'Trade Reg: ' + sr.ticaret_sicil : null,
  ].filter(Boolean).join('  |  ');
  if (kayit) { doc.text(lat(kayit), M + logoW, by); by += 3.4; }
  const kayit2 = [
    sr.mersis_no ? 'MERSIS: ' + sr.mersis_no : null,
    sr.telefon, sr.web,
  ].filter(Boolean).join('  |  ');
  if (kayit2) doc.text(lat(kayit2), M + logoW, by);

  /* Sağ kart */
  doc.setDrawColor(...ANA); doc.setLineWidth(0.5); doc.rect(kX, kY, kW, kH, 'S');
  doc.setTextColor(...ANA); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text(E.baslik, kX + kW / 2, kY + 7, { align: 'center' });
  doc.setDrawColor(205, 214, 226); doc.setLineWidth(0.2);
  doc.line(kX + 4, kY + 9.5, kX + kW - 4, kY + 9.5);
  doc.setFontSize(7); doc.setTextColor(...SOLUK); doc.setFont('helvetica', 'bold');
  E.alanlar.forEach((e, i) => doc.text(e, kX + 3, kY + 15 + i * 5.5));
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...ANA);
  [t.teklif_no, gun(t.tarih), t.gecerlilik || ''].forEach((v, i) =>
    doc.text(String(v), kX + kW - 3, kY + 15 + i * 5.5, { align: 'right' }));

  let y = M + 38;

  /* Koşullar */
  doc.setFillColor(246, 248, 250); doc.rect(M, y, W - 2 * M, 7, 'F');
  doc.setTextColor(40, 50, 62); doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5);
  const kosullar = [
    t.teslim_sekli ? E.teslim + lat(t.teslim_sekli) : null,
    t.teslim_yeri ? E.teslimYeri + lat(t.teslim_yeri) : null,
    t.odeme_kosulu ? E.odeme + lat(t.odeme_kosulu) : null,
  ].filter(Boolean);
  const kosulAdim = (W - 2 * M - 4) / Math.max(kosullar.length, 1);
  kosullar.forEach((k, i) => doc.text(k, M + 2 + i * kosulAdim, y + 4.6));
  y += 12;

  /* Bill / Ship */
  doc.setFontSize(8.5); doc.setTextColor(...ANA);
  doc.text(E.alici, M, y);
  const cx = M + (W - 2 * M) / 2 + 2;
  doc.text(E.gonderilen, cx, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.8); doc.setTextColor(40, 50, 62);
  const bill = [t.bill_unvan, t.bill_adres, t.bill_yetkili,
    t.bill_vergi_no ? 'VAT: ' + t.bill_vergi_no : null].filter(Boolean).map(lat);
  const ship = [t.ship_unvan, t.ship_adres, t.ship_yetkili].filter(Boolean).map(lat);
  const satirSay = Math.max(bill.length, ship.length);
  for (let i = 0; i < satirSay; i++) {
    if (bill[i]) doc.text(doc.splitTextToSize(String(bill[i]), 82), M, y + i * 4);
    if (ship[i]) doc.text(doc.splitTextToSize(String(ship[i]), 82), cx, y + i * 4);
  }
  y += satirSay * 4 + 5;

  /* Kalemler — MALİYET GÖSTERİLMEZ */
  const govde = T.satirlar.map((r, i) => {
    const c = hesap.satirlar[i] || {};
    return [i + 1, lat(r.urun_adi), lat(r.firma || ''), lat(r.mensei || ''), lat(r.etken_madde || ''),
      Number(r.adet), cs + p2(c.birimFiyatUSD), cs + p2(c.satirToplamiUSD)];
  });

  doc.autoTable({
    startY: y,
    head: [E.sutunlar],
    body: govde,
    styles: { fontSize: 7.2, cellPadding: 2, textColor: [44, 62, 80], overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: ANA, textColor: [255, 255, 255], fontSize: 7.2, fontStyle: 'bold', cellPadding: 2.4 },
    alternateRowStyles: { fillColor: [246, 249, 253] },
    columnStyles: {
      0: { cellWidth: 7, halign: 'center', textColor: SOLUK },
      1: { cellWidth: 50 }, 2: { cellWidth: 22 }, 3: { cellWidth: 16, halign: 'center' },
      4: { cellWidth: 30 }, 5: { cellWidth: 11, halign: 'right' },
      6: { cellWidth: 18, halign: 'right' },
      7: { cellWidth: 20, halign: 'right', fontStyle: 'bold', textColor: ANA },
    },
    margin: { left: M, right: M },
  });
  y = doc.lastAutoTable.finalY + 6;

  /* Banka + toplamlar */
  const colW = (W - 2 * M) / 2 - 2;
  if (t.banka_goster) {
    const bs = bankaSatirlari(sr, pb);
    if (bs.length) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8);
      // önce sarmalı satırları ölç, kutuyu ona göre çiz
      const cizilecek = bs.map(([e, v]) => [e, doc.splitTextToSize(lat(v), colW - 25)]);
      const satirSayisi = cizilecek.reduce((a, [, l]) => a + l.length, 0);
      const kutuY = 9 + satirSayisi * 3.6 + 4;
      doc.setFillColor(246, 248, 250); doc.rect(M, y, colW, kutuY, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.6); doc.setTextColor(...ANA);
      doc.text(E.banka, M + 2, y + 4.5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8); doc.setTextColor(60, 72, 88);
      let by = y + 9;
      cizilecek.forEach(([e, satirlar]) => {
        doc.text(e, M + 2, by);
        satirlar.forEach((sat, j) => doc.text(sat, M + 23, by + j * 3.6));
        by += satirlar.length * 3.6;
      });
      doc.setFontSize(6); doc.setTextColor(...SOLUK);
      doc.text(lat(sr.banka_notu || 'Bank charges are borne by the remitter.'), M + 2, by + 1.5);
    }
  }

  const tx = M + colW + 4;
  doc.setFillColor(...ANA); doc.rect(tx, y, colW, 7, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
  doc.text(`${E.toplamlar} (${pb})`, tx + 2, y + 5);
  doc.setTextColor(40, 50, 62); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
  let ty = y + 13;
  const toplamSatiri = (etiket, deger) => {
    doc.text(etiket, tx + 2, ty);
    doc.text(cs + p2(deger), tx + colW - 2, ty, { align: 'right' });
    ty += 5;
  };
  toplamSatiri(E.araToplam, hesap.toplam.araToplamUSD);
  toplamSatiri(E.navlun, hesap.toplam.navlunYansitilanUSD);
  /* İç pazarda KDV satış fiyatının üstüne biner ve belgede ayrı satırda
     durur; ihracat belgesinde KDV yoktur. */
  if (hesap.toplam.icPazar) {
    toplamSatiri(`KDV (%${(hesap.toplam.satisKdvOrani * 100).toFixed(0)}):`, hesap.toplam.satisKdvUSD);
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...ANA);
  doc.text(E.genel, tx + 2, ty + 3);
  doc.text(cs + p2(hesap.toplam.icPazar ? hesap.toplam.odenecekUSD : hesap.toplam.genelToplamUSD),
    tx + colW - 2, ty + 3, { align: 'right' });

  y = ty + 11;
  if (t.notlar) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2); doc.setTextColor(...ANA);
    doc.text(E.notlar, M, y);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 72, 88);
    const nl = doc.splitTextToSize(lat(t.notlar), W - 2 * M);
    doc.text(nl, M, y + 4);
    y += 4 + nl.length * 3.4;
  }
  if (t.hazirlayan || t.onaylayan) {
    doc.setFontSize(7); doc.setTextColor(...SOLUK);
    if (t.hazirlayan) doc.text(E.hazirlayan + lat(t.hazirlayan), M, Math.min(y + 8, H - 18));
    if (t.onaylayan) doc.text('Approved by: ' + lat(t.onaylayan), M + 70, Math.min(y + 8, H - 18));
  }

  doc.setFillColor(...ANA); doc.rect(0, H - 9, W, 9, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(6.2);
  const altbilgi = doc.splitTextToSize(
    lat(`${sr.unvan}  |  Proforma Invoice  |  ${t.teklif_no}`), W - 16)[0];
  doc.text(altbilgi, W / 2, H - 3.6, { align: 'center' });

  doc.save(`Proforma_${t.teklif_no}_${t.tarih}.pdf`);
  bildir('PDF indirildi', 'basari');
}

/* ── EXCEL ───────────────────────────────────────────────────────────── */
/* ══════════════════════════════════════════════════════════════════════
   EXCEL ÇIKTISI
   İKİ AYRI DOSYA üretilir, tek dosyada iki sayfa DEĞİL:

   · Müşteri dosyası: yalnız proforma sayfası. Maliyet, marj, markup, iskonto,
     kur çarpanı, tedarikçi hiçbiri yoktur.
   · İç kullanım dosyası: maliyet analizi, şirket-aracı farkı, tahsilat.
     Dosya adında İÇ-KULLANIM geçer.

   Tek dosyada iki sayfa tutulursa müşteriye gönderilen dosyanın ikinci
   sayfasında maliyet gider. Ayırmak bunu imkânsız kılar.
   ══════════════════════════════════════════════════════════════════════ */

/**
 * Hücreye formül ekler. Hesaplanmış değer SİLİNMEZ, önbellek olarak kalır:
 * formül hücresi değersiz yazılırsa SheetJS hücreyi tümden atıyor. Excel
 * dosyayı açınca formülü yeniden hesaplar; başka bir programda açılırsa
 * da rakam görünür.
 */
function formul(ws, adres, f, bicim) {
  const h = ws[adres];
  if (!h) return;                         // hücre yoksa formül de yazılmaz
  h.t = 'n';
  h.f = f;
  if (bicim) h.z = bicim;
}

export function excelUret(T, hesap, sr, fark, { detayli = true } = {}) {
  const pb = T.teklif.para_birimi || 'USD';
  const SYM = pb === 'EUR' ? '€' : '$';
  if (!detayli && !eurIbanVarMi(sr, pb, T.teklif.banka_goster)) return;
  if (typeof XLSX === 'undefined') { bildir('Excel kütüphanesi yüklenmedi', 'hata'); return; }
  const t = T.teklif;
  const wb = XLSX.utils.book_new();

  /* 1 — Proforma (müşteriye gidebilir; maliyet YOK) */
  const pf = [
    [String(sr.ticari_ad || sr.unvan).toUpperCase()],
    [sr.unvan], [[sr.adres, sr.sehir].filter(Boolean).join(', ')], [],
    [ic(t) ? 'PROFORMA FATURA' : 'PROFORMA INVOICE', t.teklif_no],
    ['Date', t.tarih], ['Validity', t.gecerlilik || ''],
    ['Bill To', t.bill_unvan || ''], ['Address', t.bill_adres || ''],
    ['Ship To', t.ship_unvan || ''], ['Payment', t.odeme_kosulu || ''],
    ['Shipping', t.teslim_sekli || ''], [],
    ['#', 'Product Name', 'Mark', 'Origin', 'Active Ingredient', 'Qty', `Unit Price (${pb})`, `Total (${pb})`],
  ];
  T.satirlar.forEach((r, i) => {
    const c = hesap.satirlar[i] || {};
    pf.push([i + 1, r.urun_adi, r.firma || '', r.mensei || '', r.etken_madde || '',
      Number(r.adet), Number(c.birimFiyatUSD.toFixed(2)), Number(c.satirToplamiUSD.toFixed(2))]);
  });
  pf.push([], ['', 'SUB TOTAL', '', '', '', '', '', Number(hesap.toplam.araToplamUSD.toFixed(2))]);
  pf.push(['', 'SHIPPING', '', '', '', '', '', Number(hesap.toplam.navlunYansitilanUSD.toFixed(2))]);
  if (hesap.toplam.icPazar) {
    pf.push(['', `KDV (%${(hesap.toplam.satisKdvOrani * 100).toFixed(0)})`, '', '', '', '', '',
      Number(hesap.toplam.satisKdvUSD.toFixed(2))]);
  }
  pf.push(['', 'GRAND TOTAL', '', '', '', '', '',
    Number((hesap.toplam.icPazar ? hesap.toplam.odenecekUSD : hesap.toplam.genelToplamUSD).toFixed(2))]);
  if (t.banka_goster) {
    pf.push([], ['BANK DETAILS']);
    bankaSatirlari(sr, pb).forEach(([e, v]) => pf.push([e.replace(':', ''), v]));
    pf.push(['Note', sr.banka_notu || 'Bank charges are borne by the remitter.']);
  }
  const ws1 = XLSX.utils.aoa_to_sheet(pf);
  ws1['!cols'] = [{ wch: 5 }, { wch: 50 }, { wch: 16 }, { wch: 14 }, { wch: 26 }, { wch: 8 }, { wch: 16 }, { wch: 16 }];
  XLSX.utils.book_append_sheet(wb, ws1, 'Proforma');

  if (!detayli) {
    // Müşteri dosyası burada biter; maliyet sayfası hiç oluşturulmaz
    XLSX.writeFile(wb, `Proforma_${t.teklif_no}_${t.tarih}.xlsx`);
    bildir('Müşteri Excel dosyası indirildi', 'basari');
    return;
  }

  /* 2 — Maliyet analizi (İÇ KULLANIM) */
  const ma = [
    ['MALİYET ANALİZİ — İÇ KULLANIM', t.teklif_no],
    ['Katman', t.katman === 'ARACI' ? 'ARACI (aracı kârı eklenmiş)' : 'ŞİRKET'],
    [`Kur (₺/${SYM})`, Number(t.kur_snapshot)], ['Para birimi', pb], ['KDV oranı', Number(t.kdv_orani_snapshot)],
    ['Aracı oranı', Number(t.araci_orani_snapshot)],
    ['Toplam çarpan', Number(((1 + Number(t.kdv_orani_snapshot)) * (1 + Number(t.araci_orani_snapshot))).toFixed(4))],
    [],
    ['#', 'Ürün', 'Adet', 'İskonto', 'Temel fiyat ₺', 'Birim alış ₺', 'Birim alış ' + SYM,
     'Sevkiyat payı ' + SYM, 'Finansman ' + SYM, 'Landed maliyet ' + SYM, 'Fiyat ' + SYM, 'Satır tutarı ' + SYM,
     'Satır maliyeti ' + SYM, 'Kâr ' + SYM, 'Marj %', 'Markup %'],
  ];
  T.satirlar.forEach((r, i) => {
    const c = hesap.satirlar[i] || {};
    ma.push([i + 1, r.urun_adi, Number(r.adet), c.iskontoUygulandi ? 'EVET' : 'HAYIR',
      Number(c.temelFiyatTL.toFixed(4)), Number(c.birimAlisTL.toFixed(4)), Number(c.birimAlisUSD.toFixed(4)),
      Number(c.birimSevkiyatUSD.toFixed(4)), Number(c.birimFinansmanUSD.toFixed(4)),
      Number(c.birimMaliyetUSD.toFixed(4)), Number(c.birimFiyatUSD.toFixed(4)),
      Number(c.satirToplamiUSD.toFixed(2)), Number(c.satirMaliyetiUSD.toFixed(2)),
      Number(c.karUSD.toFixed(2)), Number(c.marjYuzde.toFixed(2)), Number(c.markupYuzde.toFixed(2))]);
  });
  const tp = hesap.toplam;
  ma.push([], ['TOPLAMLAR'],
    ['Ara toplam', Number(tp.araToplamUSD.toFixed(2))],
    ['Navlun (yansıtılan)', Number(tp.navlunYansitilanUSD.toFixed(2))],
    ['Genel toplam', Number(tp.genelToplamUSD.toFixed(2))],
    ['Toplam maliyet', Number(tp.toplamMaliyetUSD.toFixed(2))],
    ['Banka + komisyon', Number(tp.toplamKesintiUSD.toFixed(2))],
    ['Brüt kâr', Number(tp.brutKarUSD.toFixed(2))],
    ['Navlun (gerçek)', Number(tp.navlunGercekUSD.toFixed(2))],
    ['Navlun farkı', Number(tp.navlunFarkiUSD.toFixed(2))],
    ['NET KÂR', Number(tp.netKarUSD.toFixed(2))],
    ['Ortalama marj %', Number(tp.ortalamaMarjYuzde.toFixed(2))],
    ['Ortalama markup %', Number(tp.ortalamaMarkupYuzde.toFixed(2))],
    ['İskontolu satır', tp.iskontoluSatir], ['İskontosuz satır', tp.iskontosuzSatir]);
  const ws2 = XLSX.utils.aoa_to_sheet(ma);
  ws2['!cols'] = [{ wch: 5 }, { wch: 46 }, ...Array(14).fill({ wch: 15 })];

  /* Türetilen sütunlar formül olarak yazılır. Böylece adedi ya da fiyatı
     değiştirdiğinizde kâr ve marj Excel içinde yeniden hesaplanır; rakamı
     elle düzeltmek zorunda kalmazsınız. Satır 9'da başlık, 10'da ilk veri. */
  /* Başlık satırı: ma dizisinde 8. öğe (0 tabanlı 7), yani Excel'de 8. satır.
     Veri 9. satırda başlar. Kur 3., çarpan 6. satırdadır. */
  const ilk = 9;
  const kurH = 'B3', carpanH = 'B6';
  T.satirlar.forEach((_, i) => {
    const r = ilk + i;
    formul(ws2, 'F' + r, `E${r}*${carpanH}`, '#,##0.0000');        // birim alış ₺
    formul(ws2, 'G' + r, `F${r}/${kurH}`, '#,##0.0000');           // birim alış $
    formul(ws2, 'J' + r, `G${r}+H${r}+I${r}`, '#,##0.0000');       // landed maliyet $
    formul(ws2, 'L' + r, `K${r}*C${r}`, '#,##0.00');               // satır tutarı $
    formul(ws2, 'M' + r, `J${r}*C${r}`, '#,##0.00');               // satır maliyeti $
    formul(ws2, 'N' + r, `L${r}-M${r}`, '#,##0.00');               // kâr $
    formul(ws2, 'O' + r, `IF(L${r}=0,0,N${r}/L${r}*100)`, '#,##0.00');  // marj %
    formul(ws2, 'P' + r, `IF(M${r}=0,0,N${r}/M${r}*100)`, '#,##0.00');  // markup %
  });
  XLSX.utils.book_append_sheet(wb, ws2, 'Maliyet Analizi');

  /* 3 — Şirket ↔ Aracı farkı (yalnız aracı katmanında) */
  if (fark) {
    const fk = [['ŞİRKET ↔ ARACI KARŞILAŞTIRMASI'], [],
      ['#', 'Ürün', 'Adet', 'Şirket maliyeti ' + SYM, 'Şirket fiyatı ' + SYM, 'Şirket marjı %',
       'Aracı fiyatı ' + SYM, 'Birim fark ' + SYM, 'Satır farkı ' + SYM, 'Zam %']];
    fark.satirlar.forEach((s, i) => fk.push([i + 1, T.satirlar[i]?.urun_adi || '', Number(s.adet),
      Number(s.sirketMaliyetUSD.toFixed(4)), Number(s.sirketFiyatUSD.toFixed(2)),
      Number(s.sirketMarjYuzde.toFixed(2)), Number(s.araciFiyatUSD.toFixed(2)),
      Number(s.birimFarkUSD.toFixed(2)), Number(s.satirFarkUSD.toFixed(2)),
      Number(s.musteriyeOranYuzde.toFixed(2))]));
    const ft = fark.toplam;
    fk.push([], ['Şirket tahsilatı', Number(ft.sirketTahsilatUSD.toFixed(2))],
      ['Müşteri ödeyecek', Number(ft.araciTahsilatUSD.toFixed(2))],
      ['ARACI PAYI', Number(ft.farkUSD.toFixed(2))],
      ['Şirket net kârı', Number(ft.sirketNetKarUSD.toFixed(2))],
      ['Aracı net kârı', Number(ft.araciNetKarUSD.toFixed(2))],
      ['Birleşik kâr', Number(ft.birlesikKarUSD.toFixed(2))]);
    const ws3 = XLSX.utils.aoa_to_sheet(fk);
    ws3['!cols'] = [{ wch: 5 }, { wch: 46 }, ...Array(8).fill({ wch: 16 })];
    XLSX.utils.book_append_sheet(wb, ws3, 'Sirket-Araci Farki');
  }

  /* 4 — Tahsilat */
  if (T.tahsilatlar.length) {
    const th = [['TAHSİLAT — ' + (t.katman === 'ARACI' ? 'ARACI HESABI' : 'ŞİRKET HESABI')], [],
      ['Tarih', 'Yöntem', 'Açıklama', 'Tutar ' + SYM, 'Banka masrafı ' + SYM]];
    T.tahsilatlar.forEach((x) => th.push([x.tarih, x.yontem || '', x.aciklama || '',
      Number(x.tutar), Number(x.banka_masrafi)]));
    const toplam = T.tahsilatlar.reduce((a, x) => a + Number(x.tutar), 0);
    th.push([], ['Toplam tahsilat', '', '', Number(toplam.toFixed(2))],
      ['Kalan bakiye', '', '', Number((tp.genelToplamUSD - toplam).toFixed(2))]);
    const ws4 = XLSX.utils.aoa_to_sheet(th);
    ws4['!cols'] = [{ wch: 13 }, { wch: 12 }, { wch: 34 }, { wch: 14 }, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, ws4, 'Tahsilat');
  }

  XLSX.writeFile(wb,
    `${t.katman === 'ARACI' ? 'Araci_' : ''}Teklif_${t.teklif_no}_${t.tarih}_IC-KULLANIM.xlsx`);
  bildir('İç kullanım Excel dosyası indirildi', 'basari');
  bildir('Excel indirildi', 'basari');
}

/* ══════════════════════════════════════════════════════════════════════════
   SEVKİYAT BELGELERİ
   Sevkiyat fiziksel bir gönderidir; birden fazla siparişin kalemlerini
   taşıyabilir. Belgeler bu gerçeği yansıtır: tek liste, ama sipariş bazında
   alt toplam. İstenirse sipariş başına ayrı CI kesilir.
   ══════════════════════════════════════════════════════════════════════════ */

function belgeBasligi(doc, sr, sv, baslik, W, M, ANA, SOLUK) {
  doc.setFillColor(...ANA); doc.rect(M, M, W - 2 * M, 1.4, 'F');
  let logoW = 0;
  if (sr.logo_b64) { try { doc.addImage(sr.logo_b64, 'PNG', M, M + 3.5, 26, 20); logoW = 30; } catch { logoW = 0; } }

  const kW = 68, kX = W - M - kW, kY = M + 4, kH = 30;
  doc.setTextColor(...ANA); doc.setFont('helvetica', 'bold'); doc.setFontSize(17);
  doc.text(lat(sr.ticari_ad || sr.unvan).toUpperCase(), M + logoW, M + 11);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...SOLUK);
  if (sr.slogan) doc.text(lat(sr.slogan), M + logoW, M + 15.5);
  doc.setFontSize(6.4);
  let by = M + 19.5;
  const solG = kX - (M + logoW) - 5;
  const adres = lat([sr.adres, sr.sehir, sr.ulke].filter(Boolean).join(', '));
  if (adres) {
    const sat = doc.splitTextToSize(adres, solG);
    doc.text(sat, M + logoW, by); by += 3.4 * sat.length;
  }
  const kayit = [
    sr.vergi_dairesi ? 'Tax Office: ' + sr.vergi_dairesi : null,
    sr.vergi_no ? 'VKN: ' + sr.vergi_no : null,
    sr.ticaret_sicil ? 'Trade Reg: ' + sr.ticaret_sicil : null,
  ].filter(Boolean).join('  |  ');
  if (kayit) { doc.text(lat(kayit), M + logoW, by); by += 3.4; }
  const kayit2 = [sr.mersis_no ? 'MERSIS: ' + sr.mersis_no : null, sr.telefon, sr.web]
    .filter(Boolean).join('  |  ');
  if (kayit2) doc.text(lat(kayit2), M + logoW, by);

  doc.setDrawColor(...ANA); doc.setLineWidth(0.5); doc.rect(kX, kY, kW, kH, 'S');
  doc.setTextColor(...ANA); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
  doc.text(baslik, kX + kW / 2, kY + 7, { align: 'center' });
  doc.setDrawColor(205, 214, 226); doc.setLineWidth(0.2);
  doc.line(kX + 4, kY + 9.5, kX + kW - 4, kY + 9.5);
  doc.setFontSize(7); doc.setTextColor(...SOLUK); doc.setFont('helvetica', 'bold');
  ['No:', 'Date:', 'Shipment:'].forEach((e, i) => doc.text(e, kX + 3, kY + 15 + i * 5.5));
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(...ANA);
  [sv.ci_no || sv.sevkiyat_no, enTarih(sv.ci_tarihi || sv.sevk_tarihi), sv.sevkiyat_no]
    .forEach((v, i) => doc.text(lat(v || ''), kX + kW - 3, kY + 15 + i * 5.5, { align: 'right' }));

  return M + 38;
}

function alicilar(doc, sv, y, W, M, ANA, sr) {
  const yariGenislik = (W - 2 * M) / 2 - 4;
  const cx = M + (W - 2 * M) / 2 + 2;

  // Satır 1: ihracatçı ve alıcı yan yana
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...ANA);
  doc.text('SHIPPER / EXPORTER', M, y);
  doc.text('CONSIGNEE', cx, y);
  y += 4.5;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6); doc.setTextColor(40, 50, 62);

  const ihracatci = (sr ? [
    sr.unvan,
    [sr.adres, sr.sehir].filter(Boolean).join(', '),
    sr.ulke,
    sr.vergi_dairesi ? 'Tax Office: ' + sr.vergi_dairesi : null,
    sr.vergi_no ? 'VKN: ' + sr.vergi_no : null,
    sr.telefon,
  ] : []).filter(Boolean).map(lat);

  const alici = [sv.musteri_unvan, sv.musteri_adres, sv.musteri_ulke,
    sv.musteri_yetkili ? 'Attn: ' + sv.musteri_yetkili : null].filter(Boolean).map(lat);

  let sy = y, ay = y;
  ihracatci.forEach((t) => {
    const sat = doc.splitTextToSize(t, yariGenislik);
    doc.text(sat, M, sy); sy += 3.7 * sat.length;
  });
  alici.forEach((t) => {
    const sat = doc.splitTextToSize(t, yariGenislik);
    doc.text(sat, cx, ay); ay += 3.7 * sat.length;
  });
  y = Math.max(sy, ay) + 3;

  // Satır 2: sevkiyat bilgileri tam genişlikte, iki sütun hâlinde
  const detay = [
    sv.teslim_sekli ? 'Incoterm: ' + sv.teslim_sekli : null,
    sv.tasima_sekli ? 'Mode: ' + sv.tasima_sekli : null,
    (sv.kalkis || sv.varis) ? `Route: ${sv.kalkis || ''} - ${sv.varis || ''}` : null,
    sv.tasiyici ? 'Carrier: ' + sv.tasiyici : null,
    sv.takip_no ? 'Tracking: ' + sv.takip_no : null,
    sv.mensei_ulke ? 'Country of Origin: ' + sv.mensei_ulke : null,
    sv.varis_ulke ? 'Country of Destination: ' + sv.varis_ulke : null,
  ].filter(Boolean).map(lat);

  if (detay.length) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(...ANA);
    doc.text('SHIPMENT DETAILS', M, y + 1);
    y += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.6); doc.setTextColor(40, 50, 62);
    const yarim = Math.ceil(detay.length / 2);
    detay.forEach((t, i) => {
      const sut = i < yarim ? M : cx;
      const sira = i < yarim ? i : i - yarim;
      doc.text(t, sut, y + sira * 3.9);
    });
    y += Math.ceil(detay.length / 2) * 3.9;
  }
  return y + 4;
}

/** Commercial Invoice — gerçekten sevk edilen adetlerle. */
export function ciUret(veri, sr, { teklifId = null } = {}) {
  if (!window.jspdf) { bildir('PDF kütüphanesi yüklenmedi', 'hata'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 13;
  const sv = veri.sevkiyat;
  const pb = sv.para_birimi || 'USD';
  const cs = paraKodu(pb);
  if (!eurIbanVarMi(sr, pb, true)) return;
  const ANA = hex(sr.renk), SOLUK = [110, 128, 152];

  const satirlar = teklifId
    ? veri.satirlar.filter((r) => r.teklif_id === teklifId)
    : veri.satirlar;
  if (!satirlar.length) { bildir('Bu belgede kalem yok', 'hata'); return; }

  let y = belgeBasligi(doc, sr, sv, 'COMMERCIAL INVOICE', W, M, ANA, SOLUK);

  doc.setFillColor(246, 248, 250); doc.rect(M, y, W - 2 * M, 7, 'F');
  doc.setTextColor(40, 50, 62); doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5);
  const ust = [
    sv.teslim_sekli ? 'Delivery: ' + lat(sv.teslim_sekli) : null,
    sv.odeme_kosulu ? 'Payment: ' + lat(sv.odeme_kosulu) : null,
    'Currency: ' + pb,
  ].filter(Boolean);
  const adim = (W - 2 * M - 4) / ust.length;
  ust.forEach((t, i) => doc.text(t, M + 2 + i * adim, y + 4.6));
  y += 12;

  y = alicilar(doc, sv, y, W, M, ANA, sr);

  // Sipariş numarası sütunu: hangi kalem hangi siparişten geldi
  const teklifNo = new Map(veri.gruplar.map((g) => [g.teklif.id, g.teklif.teklif_no]));
  const cokluSiparis = !teklifId && veri.gruplar.length > 1;

  const govde = satirlar.map((r, i) => {
    const satir = [i + 1, lat(r.urun_adi), lat(r.firma || ''), lat(r.mensei || ''),
      Number(r.sevk_adet), cs + p2(r.birim_fiyat_usd),
      cs + p2(r.sevk_adet * r.birim_fiyat_usd)];
    if (cokluSiparis) satir.splice(1, 0, lat(teklifNo.get(r.teklif_id) || ''));
    return satir;
  });

  const bas = ['#', 'Product Name', 'Mark', 'Origin', 'Qty', 'Unit Price', 'Amount'];
  if (cokluSiparis) bas.splice(1, 0, 'Order');

  const sutun = cokluSiparis
    ? { 0: { cellWidth: 7, halign: 'center', textColor: SOLUK }, 1: { cellWidth: 26 },
        2: { cellWidth: 66 }, 3: { cellWidth: 20 }, 4: { cellWidth: 16, halign: 'center' },
        5: { cellWidth: 12, halign: 'right' }, 6: { cellWidth: 18, halign: 'right' },
        7: { cellWidth: 19, halign: 'right', fontStyle: 'bold', textColor: ANA } }
    : { 0: { cellWidth: 7, halign: 'center', textColor: SOLUK }, 1: { cellWidth: 75 },
        2: { cellWidth: 26 }, 3: { cellWidth: 20, halign: 'center' },
        4: { cellWidth: 14, halign: 'right' }, 5: { cellWidth: 20, halign: 'right' },
        6: { cellWidth: 22, halign: 'right', fontStyle: 'bold', textColor: ANA } };

  doc.autoTable({
    startY: y, head: [bas], body: govde,
    styles: { fontSize: 7.2, cellPadding: 2, textColor: [44, 62, 80], overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: ANA, textColor: [255, 255, 255], fontSize: 7.2, fontStyle: 'bold', cellPadding: 2.4 },
    alternateRowStyles: { fillColor: [246, 249, 253] },
    columnStyles: sutun, margin: { left: M, right: M },
  });
  y = doc.lastAutoTable.finalY + 6;

  const toplam = satirlar.reduce((a, r) => a + r.sevk_adet * r.birim_fiyat_usd, 0);
  const colW = (W - 2 * M) / 2 - 2;

  // Sipariş bazında alt toplam: kutular birleşse de hesaplar ayrı görünür
  if (cokluSiparis) {
    doc.setFillColor(246, 248, 250); doc.rect(M, y, colW, 8 + veri.gruplar.length * 4.4, 'F');
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.6); doc.setTextColor(...ANA);
    doc.text('BREAKDOWN BY ORDER', M + 2, y + 4.5);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(60, 72, 88);
    const tumT = veri.satirlar.reduce((a, r) => a + r.sevk_adet * r.birim_fiyat_usd, 0);
    const nav = Number(sv.navlun_musteriye) || 0;
    veri.gruplar.forEach((g, i) => {
      const pay = tumT > 0 ? nav * (g.tutar / tumT) : 0;
      doc.text(lat(g.teklif.teklif_no), M + 2, y + 9.5 + i * 4.4);
      doc.text(cs + p2(g.tutar + pay), M + colW - 2, y + 9.5 + i * 4.4, { align: 'right' });
    });
  } else if (sv.banka_goster !== 0) {
    const bs = bankaSatirlari(sr, pb);
    if (bs.length) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8);
      const cizilecek = bs.map(([e, v]) => [e, doc.splitTextToSize(lat(v), colW - 25)]);
      const n = cizilecek.reduce((a, [, l]) => a + l.length, 0);
      doc.setFillColor(246, 248, 250); doc.rect(M, y, colW, 9 + n * 3.6 + 4, 'F');
      doc.setFont('helvetica', 'bold'); doc.setFontSize(7.6); doc.setTextColor(...ANA);
      doc.text('BANK DETAILS', M + 2, y + 4.5);
      doc.setFont('helvetica', 'normal'); doc.setFontSize(6.8); doc.setTextColor(60, 72, 88);
      let by = y + 9;
      cizilecek.forEach(([e, ln]) => {
        doc.text(e, M + 2, by);
        ln.forEach((t, j) => doc.text(t, M + 23, by + j * 3.6));
        by += ln.length * 3.6;
      });
    }
  }

  // Navlun, sevkiyatın tamamı için tanımlıdır; tek siparişlik CI'da payına düşen kadarı yansır
  const tumTutar = veri.satirlar.reduce((a, r) => a + r.sevk_adet * r.birim_fiyat_usd, 0);
  const navlunTum = Number(sv.navlun_musteriye) || 0;
  const navlun = teklifId && tumTutar > 0 ? navlunTum * (toplam / tumTutar) : navlunTum;
  const genelToplam = toplam + navlun;

  const tx = M + colW + 4;
  doc.setFillColor(...ANA); doc.rect(tx, y, colW, 7, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
  doc.text(`TOTALS (${pb})`, tx + 2, y + 5);
  doc.setTextColor(40, 50, 62); doc.setFont('helvetica', 'normal'); doc.setFontSize(8);

  let ty = y + 12.5;
  const satirYaz = (etiket, deger) => {
    doc.text(etiket, tx + 2, ty);
    doc.text(deger, tx + colW - 2, ty, { align: 'right' });
    ty += 5;
  };
  satirYaz('Total quantity:', String(satirlar.reduce((a, r) => a + Number(r.sevk_adet), 0)));
  // Koli detayı varsa kutu sayısı fiili kolilerden sayılır. Kalem başına
  // koli adedini toplamak karışık kolileri iki kez sayardı.
  const kutuSay = (() => {
    const kk = Array.isArray(veri.koliler) ? veri.koliler : [];
    if (!kk.length) return satirlar.reduce((a, r) => a + Number(r.koli_adedi || 0), 0);
    const idler = new Set(satirlar.map((r) => r.id));
    return kk.filter((k) => (k.icerik || []).some((c) => idler.has(c.sevkiyat_satiri_id))).length;
  })();
  satirYaz('Packages:', String(kutuSay));
  satirYaz('Sub Total:', cs + p2(toplam));
  satirYaz('Freight:', cs + p2(navlun));

  doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...ANA);
  doc.text('TOTAL AMOUNT:', tx + 2, ty + 3);
  doc.text(cs + p2(genelToplam), tx + colW - 2, ty + 3, { align: 'right' });

  y += Math.max(34, ty - y + 8);
  if (sv.notlar) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2); doc.setTextColor(...ANA);
    doc.text('NOTES:', M, y);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 72, 88);
    const nl = doc.splitTextToSize(lat(sv.notlar), W - 2 * M);
    doc.text(nl, M, y + 4);
  }

  doc.setFillColor(...ANA); doc.rect(0, H - 9, W, 9, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(6.2);
  doc.text(doc.splitTextToSize(lat(`${sr.unvan}  |  Commercial Invoice  |  ${sv.ci_no || sv.sevkiyat_no}`), W - 16)[0],
    W / 2, H - 3.6, { align: 'center' });

  const ek = teklifId ? '_' + lat(teklifNo.get(teklifId) || '') : '';
  doc.save(`CI_${sv.ci_no || sv.sevkiyat_no}${ek}.pdf`);
  bildir('Commercial Invoice indirildi', 'basari');
}

/**
 * Koli bazlı packing list. Her satır bir koli içeriğidir; koli numarası
 * yalnız kolinin ilk satırında yazılır, aynı kutunun içindekiler bir arada
 * okunur. Karışık koli (bir kutuda birden fazla ürün) doğal olarak çıkar.
 */
function koliBazliPackingList(doc, veri, sr, y, W, H, M, ANA, SOLUK, teklifNo, coklu) {
  const sv = veri.sevkiyat;
  const satirAd = new Map(veri.satirlar.map((r) => [r.id, r]));

  const govde = [];
  for (const k of veri.koliler) {
    const ic = k.icerik || [];
    if (!ic.length) {
      govde.push([lat(k.koli_no), '(empty)', '', '', '', '', '', lat(k.olculer || '')]);
      continue;
    }
    ic.forEach((c, i) => {
      const r = satirAd.get(c.sevkiyat_satiri_id) || {};
      const ilk = i === 0;
      const sat = [
        ilk ? lat(k.koli_no) : '',
        lat(r.urun_adi || ''),
        lat(c.parti_no || r.parti_no || ''),
        lat(c.miad || r.miad || ''),
        Number(c.adet) || 0,
        ilk ? (Number(k.net_agirlik) || 0).toFixed(2) : '',
        ilk ? (Number(k.brut_agirlik) || 0).toFixed(2) : '',
        ilk ? lat(k.olculer || '') : '',
      ];
      if (coklu) sat.splice(2, 0, lat(teklifNo.get(r.teklif_id) || ''));
      govde.push(sat);
    });
  }

  const bas = ['Carton', 'Product Name', 'Batch', 'Expiry', 'Qty', 'Net kg', 'Gross kg', 'Dimensions'];
  if (coklu) bas.splice(2, 0, 'Order');

  const sutun = coklu
    ? { 0: { cellWidth: 18, halign: 'center', fontStyle: 'bold' }, 1: { cellWidth: 78 },
        2: { cellWidth: 26 }, 3: { cellWidth: 26 }, 4: { cellWidth: 22 },
        5: { cellWidth: 20, halign: 'right' }, 6: { cellWidth: 22, halign: 'right' },
        7: { cellWidth: 22, halign: 'right' }, 8: { cellWidth: 39 } }
    : { 0: { cellWidth: 18, halign: 'center', fontStyle: 'bold' }, 1: { cellWidth: 96 },
        2: { cellWidth: 28 }, 3: { cellWidth: 26 }, 4: { cellWidth: 22, halign: 'right' },
        5: { cellWidth: 22, halign: 'right' }, 6: { cellWidth: 24, halign: 'right' },
        7: { cellWidth: 37 } };

  doc.autoTable({
    startY: y, head: [bas], body: govde,
    styles: { fontSize: 7, cellPadding: 1.8, textColor: [44, 62, 80], overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: ANA, textColor: [255, 255, 255], fontSize: 7, fontStyle: 'bold', cellPadding: 2.2 },
    alternateRowStyles: { fillColor: [250, 251, 253] },
    columnStyles: sutun, margin: { left: M, right: M },
  });
  y = doc.lastAutoTable.finalY + 6;

  const o = veri.ozet;
  doc.setFillColor(...ANA); doc.rect(M, y, W - 2 * M, 7, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
  doc.text('TOTALS', M + 2, y + 5);
  const kutular = [
    ['Line items', String(o.satir_sayisi)],
    ['Total quantity', String(o.toplam_adet)],
    ['Total cartons', String(veri.koliler.length)],
    ['Net weight', (veri.koliler.reduce((a, k) => a + (Number(k.net_agirlik) || 0), 0)).toFixed(2) + ' kg'],
    ['Gross weight', (veri.koliler.reduce((a, k) => a + (Number(k.brut_agirlik) || 0), 0)).toFixed(2) + ' kg'],
  ];
  const solPay = 26, alan = W - 2 * M - solPay - 4, genislik = alan / kutular.length;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
  kutular.forEach(([e, v], i) => {
    const x = M + solPay + i * genislik;
    doc.setTextColor(220, 232, 245); doc.text(e + ':', x, y + 5);
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold');
    doc.text(v, x + doc.getTextWidth(e + ': ') + 1, y + 5);
    doc.setFont('helvetica', 'normal');
  });
  y += 13;

  if (sv.notlar) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.2); doc.setTextColor(...ANA);
    doc.text('NOTES:', M, y);
    doc.setFont('helvetica', 'normal'); doc.setTextColor(60, 72, 88);
    doc.text(doc.splitTextToSize(lat(sv.notlar), W - 2 * M), M, y + 4);
  }

  doc.setFillColor(...ANA); doc.rect(0, H - 9, W, 9, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(6.2);
  doc.text(doc.splitTextToSize(lat(`${sr.unvan}  |  Packing List  |  ${sv.sevkiyat_no}`), W - 16)[0],
    W / 2, H - 3.6, { align: 'center' });

  doc.save(`PackingList_${sv.sevkiyat_no}.pdf`);
  bildir('Packing List indirildi', 'basari');
}

/** Packing List — koli, ağırlık, parti ve miad bilgisiyle. */
export function packingListUret(veri, sr) {
  if (!window.jspdf) { bildir('PDF kütüphanesi yüklenmedi', 'hata'); return; }
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const W = 297, H = 210, M = 12;
  const sv = veri.sevkiyat;
  const ANA = hex(sr.renk), SOLUK = [110, 128, 152];

  let y = belgeBasligi(doc, sr, sv, 'PACKING LIST', W, M, ANA, SOLUK);
  y = alicilar(doc, sv, y, W, M, ANA, sr);

  const teklifNo = new Map(veri.gruplar.map((g) => [g.teklif.id, g.teklif.teklif_no]));
  const coklu = veri.gruplar.length > 1;

  // Koli detayı girilmişse belge koli koli basılır: gümrük ve müşteri hangi
  // kutuda ne olduğunu görür. Detay yoksa eski özet düzeni korunur.
  if (Array.isArray(veri.koliler) && veri.koliler.length) {
    return koliBazliPackingList(doc, veri, sr, y, W, H, M, ANA, SOLUK, teklifNo, coklu);
  }

  const govde = veri.satirlar.map((r, i) => {
    const s = [i + 1, lat(r.urun_adi), lat(r.parti_no || ''), lat(r.miad || ''),
      Number(r.sevk_adet), lat(r.koli_no || ''), Number(r.koli_adedi || 0),
      Number(r.koli_basina_adet || 0),
      (Number(r.net_agirlik) || 0).toFixed(1), (Number(r.brut_agirlik) || 0).toFixed(1),
      lat(r.olculer || '')];
    if (coklu) s.splice(1, 0, lat(teklifNo.get(r.teklif_id) || ''));
    return s;
  });

  const bas = ['#', 'Product Name', 'Batch', 'Expiry', 'Qty', 'Carton No', 'Cartons', 'Qty/Carton', 'Net kg', 'Gross kg', 'Dimensions'];
  if (coklu) bas.splice(1, 0, 'Order');

  doc.autoTable({
    startY: y, head: [bas], body: govde,
    styles: { fontSize: 7, cellPadding: 1.8, textColor: [44, 62, 80], overflow: 'linebreak', lineColor: [226, 232, 240], lineWidth: 0.15 },
    headStyles: { fillColor: ANA, textColor: [255, 255, 255], fontSize: 7, fontStyle: 'bold', cellPadding: 2.2 },
    alternateRowStyles: { fillColor: [246, 249, 253] },
    columnStyles: coklu
      ? { 0: { cellWidth: 7, halign: 'center' }, 1: { cellWidth: 26 }, 2: { cellWidth: 67 },
          3: { cellWidth: 22 }, 4: { cellWidth: 18 }, 5: { cellWidth: 15, halign: 'right' },
          6: { cellWidth: 20 }, 7: { cellWidth: 17, halign: 'right' }, 8: { cellWidth: 20, halign: 'right' },
          9: { cellWidth: 17, halign: 'right' }, 10: { cellWidth: 19, halign: 'right' }, 11: { cellWidth: 25 } }
      : { 0: { cellWidth: 7, halign: 'center' }, 1: { cellWidth: 77 }, 2: { cellWidth: 24 },
          3: { cellWidth: 20 }, 4: { cellWidth: 16, halign: 'right' }, 5: { cellWidth: 22 },
          6: { cellWidth: 18, halign: 'right' }, 7: { cellWidth: 22, halign: 'right' },
          8: { cellWidth: 19, halign: 'right' }, 9: { cellWidth: 20, halign: 'right' }, 10: { cellWidth: 28 } },
    margin: { left: M, right: M },
  });
  y = doc.lastAutoTable.finalY + 6;

  const o = veri.ozet;
  doc.setFillColor(...ANA); doc.rect(M, y, W - 2 * M, 7, 'F');
  doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
  doc.text('TOTALS', M + 2, y + 5);
  const kutular = [
    ['Line items', String(o.satir_sayisi)],
    ['Total quantity', String(o.toplam_adet)],
    ['Total cartons', String(o.koli_toplam)],
    ['Net weight', o.net_toplam.toFixed(1) + ' kg'],
    ['Gross weight', o.brut_toplam.toFixed(1) + ' kg'],
  ];
  const solPay = 26;                                  // "TOTALS" başlığına ayrılan yer
  const alan = W - 2 * M - solPay - 4;
  const genislik = alan / kutular.length;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
  kutular.forEach(([e, v], i) => {
    const x = M + solPay + i * genislik;
    doc.setTextColor(220, 232, 245);
    doc.text(e + ':', x, y + 5);
    doc.setTextColor(255, 255, 255); doc.setFont('helvetica', 'bold');
    doc.text(v, x + doc.getTextWidth(e + ': ') + 1, y + 5);
    doc.setFont('helvetica', 'normal');
  });

  y += 12;
  if (coklu) {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...ANA);
    doc.text('BREAKDOWN BY ORDER', M, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(60, 72, 88);
    veri.gruplar.forEach((g, i) => {
      doc.text(`${lat(g.teklif.teklif_no)}:  ${g.adet} pcs  ·  ${g.satir_sayisi} line(s)`, M, y + 4.5 + i * 4);
    });
  }

  doc.setFillColor(...ANA); doc.rect(0, H - 9, W, 9, 'F');
  doc.setTextColor(255, 255, 255); doc.setFontSize(6.2);
  doc.text(doc.splitTextToSize(lat(`${sr.unvan}  |  Packing List  |  ${sv.sevkiyat_no}`), W - 16)[0],
    W / 2, H - 3.6, { align: 'center' });

  doc.save(`PackingList_${sv.sevkiyat_no}.pdf`);
  bildir('Packing List indirildi', 'basari');
}

/* ══════════════════════════════════════════════════════════════════════
   TABLO RAPORU
   Panellerdeki listeleri Excel'e çıkarmak için ortak yardımcı. Başlıklar
   ve satırlar verilir, sütun genişlikleri içeriğe göre hesaplanır.
   ══════════════════════════════════════════════════════════════════════ */
export function excelTablo({ dosya, sayfalar }) {
  if (typeof XLSX === 'undefined') { bildir('Excel kütüphanesi yüklenmedi', 'hata'); return; }
  const wb = XLSX.utils.book_new();

  for (const sf of sayfalar) {
    const veri = [...(sf.ustBilgi || []), ...(sf.ustBilgi ? [[]] : []), sf.basliklar, ...sf.satirlar];
    const ws = XLSX.utils.aoa_to_sheet(veri);
    // Sütun genişliği en uzun hücreye göre, 8 ile 52 arasında
    ws['!cols'] = sf.basliklar.map((b, i) => {
      const en = Math.max(String(b).length,
        ...sf.satirlar.map((r) => String(r[i] ?? '').length));
      return { wch: Math.min(Math.max(en + 2, 8), 52) };
    });
    // Başlık satırı donduruldu: uzun listede sütun adları kayıp gitmesin
    ws['!freeze'] = { xSplit: 0, ySplit: (sf.ustBilgi ? sf.ustBilgi.length + 1 : 0) + 1 };
    XLSX.utils.book_append_sheet(wb, ws, String(sf.ad).slice(0, 31));
  }

  XLSX.writeFile(wb, dosya);
  bildir(dosya + ' indirildi', 'basari');
}

/** Rapor başlığı: hangi kayıt, ne zaman, kim aldı. */
export function raporUstBilgi(baslik, satirlar = []) {
  return [[baslik], ...satirlar,
    ['Alınma tarihi', new Date().toLocaleString('tr-TR')]];
}
