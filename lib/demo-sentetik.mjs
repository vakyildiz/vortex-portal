/* Uydurma demo kaydı: araclar/demo-kayit.json yoksa demo kurulumu bununla
   açılır. Hiçbir alan gerçek bir şirkete, kişiye ya da hesaba ait değildir;
   IBAN biçimce geçersizdir. Demo PIN'leri giriş ekranında herkese gösterilir. */
export const DEMO_SENTETIK = {
  sirketler: [{
    kod: 'ORN', unvan: 'Örnek Medikal Ticaret A.Ş.', ticari_ad: 'Örnek Medikal',
    slogan: 'Demo kurulumu — veriler uydurmadır', adres: 'Demo Cad. No:1', sehir: 'İstanbul',
    ulke: 'Türkiye', telefon: '+90 000 000 00 00', banka_adi: 'Demo Bankası',
    banka_sube: 'Merkez', sube_kodu: '000', hesap_sahibi: 'Örnek Medikal Ticaret A.Ş.',
    hesap_no: '0000000', iban_usd: 'TR00 0000 0000 0000 0000 0000 00', swift: 'DEMOTRXX',
    renk: '#1f6feb', teklif_onek: 'ORN', sira: 1,
  }],
  kullanicilar: [
    { kod: 'yonetici', ad: 'Yönetici Demo', rol: 'SIRKET', pin: '111111' },
    { kod: 'satis', ad: 'Satış Demo', rol: 'SIRKET', pin: '222222' },
    { kod: 'ofis', ad: 'Ofis Demo', rol: 'OFIS', pin: '333333' },
    { kod: 'tedarik', ad: 'Tedarik Demo', rol: 'TEDARIK', pin: '444444' },
  ],
};
