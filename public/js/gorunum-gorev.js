/* Vortex — Görevler: kullanıcılar birbirine iş atar.
 *
 * Herkes kendine atanan ve kendi atadığı görevleri görür; kullanıcı yöneticisi
 * hepsini görür. Atanan kişi durumu ilerletir, içeriği atayan değiştirir.
 * Tedarik personeline müşteri bilgisi gelmez; o alan ona hiç gösterilmez.
 */
import { durum, api, kacis, bildir, pencere, onay, tarih, bugun } from './cekirdek.js';
import { yetkim } from './app.js';

let kapsam = 'bana', durumSuz = 'acik';
const DURUM_RENK = { 'Açık': 'et-mavi', 'Devam': 'et-amber', 'Tamamlandı': 'et-yesil', 'İptal': 'et-notr' };
const ONCELIK_AD = { dusuk: 'Düşük', normal: 'Normal', yuksek: 'Yüksek' };
const tedarikMi = () => durum.kullanici && durum.kullanici.rol === 'TEDARIK';

/** Menüdeki görev sayacını günceller: bana atanmış açık görev sayısı. */
export async function gorevSayaciniYenile() {
  const el = document.querySelector('[data-sayac="gorev"]');
  if (!el) return;
  try {
    const s = await api('/api/gorev/sayac');
    el.textContent = s.acik || '';
    el.classList.toggle('gizli', !s.acik);
    el.title = s.geciken ? `${s.geciken} görevin son tarihi geçti` : '';
  } catch { /* sayaç gösterilemezse menü yine çalışır */ }
}

export async function gorevGorunumu(kap) {
  const yonetici = yetkim('kullanici_yonet');
  if (kapsam === 'hepsi' && !yonetici) kapsam = 'bana';
  const liste = await api(`/api/gorev?kapsam=${kapsam}&durum=${durumSuz}`);
  const ben = durum.kullanici.id;
  const gun = bugun();
  const dugme = (ad, deger, secili, alan) =>
    `<button class="${secili ? 'aktif' : ''}" data-${alan}="${deger}">${ad}</button>`;

  kap.innerHTML = `
  <div class="ust-bar">
    <div><h1>Görevler</h1>
      <div class="alt">${liste.length} görev · ${kapsam === 'bana' ? 'bana atanan' : kapsam === 'atadigim' ? 'benim atadığım' : 'tüm kullanıcılar'}</div></div>
    <div class="sag"><button class="dg dg-ana" id="gv-yeni">＋ Yeni görev</button></div>
  </div>
  <div class="icerik">
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">
      <div class="bolumlu">${dugme('Bana atanan', 'bana', kapsam === 'bana', 'gkap')}${dugme('Atadıklarım', 'atadigim', kapsam === 'atadigim', 'gkap')}${
        yonetici ? dugme('Tümü', 'hepsi', kapsam === 'hepsi', 'gkap') : ''}</div>
      <div class="bolumlu">${dugme('Açık', 'acik', durumSuz === 'acik', 'gdur')}${dugme('Biten', 'kapali', durumSuz === 'kapali', 'gdur')}${dugme('Hepsi', 'hepsi', durumSuz === 'hepsi', 'gdur')}</div>
    </div>
    <div class="kart"><div class="kart-govde sıkı">${liste.length ? `<div class="tablo-sar"><table class="t">
      <thead><tr><th>Görev</th><th>Atayan → atanan</th><th>Son tarih</th><th>Öncelik</th><th>Durum</th><th></th></tr></thead>
      <tbody>${liste.map((g) => {
        const geciken = g.son_tarih && g.son_tarih < gun && ['Açık', 'Devam'].includes(g.durum);
        const atananBen = g.atanan_id === ben;
        const sahibi = g.atayan_id === ben || yonetici;
        return `<tr>
          <td style="max-width:420px"><b>${kacis(g.baslik)}</b>
            ${g.musteri_unvan ? `<span style="color:var(--metin-3)"> · ${kacis(g.musteri_unvan)}</span>` : ''}
            ${g.teklif_no ? `<span class="mono" style="color:var(--metin-3)"> · ${kacis(g.teklif_no)}</span>` : ''}
            ${g.aciklama ? `<div style="font-size:12px;color:var(--metin-2);white-space:pre-wrap">${kacis(g.aciklama)}</div>` : ''}</td>
          <td style="font-size:12.5px;white-space:nowrap">${kacis(g.atayan_ad)} → <b>${kacis(g.atanan_ad)}</b></td>
          <td style="white-space:nowrap;${geciken ? 'color:var(--kirmizi);font-weight:600' : ''}">${g.son_tarih ? tarih(g.son_tarih) : '—'}</td>
          <td>${g.oncelik === 'yuksek' ? '<span class="etiket et-kirmizi">Yüksek</span>' : kacis(ONCELIK_AD[g.oncelik] || g.oncelik)}</td>
          <td><span class="etiket ${DURUM_RENK[g.durum] || 'et-notr'}">${kacis(g.durum)}</span></td>
          <td class="sag" style="white-space:nowrap">
            ${(atananBen || sahibi) && g.durum === 'Açık' ? `<button class="dg dg-sade dg-k" data-gdurum="${g.id}" data-deger="Devam">Başla</button>` : ''}
            ${(atananBen || sahibi) && ['Açık', 'Devam'].includes(g.durum) ? `<button class="dg dg-ana dg-k" data-gdurum="${g.id}" data-deger="Tamamlandı">Tamamla</button>` : ''}
            ${(atananBen || sahibi) && ['Tamamlandı', 'İptal'].includes(g.durum) ? `<button class="dg dg-hayalet dg-k" data-gdurum="${g.id}" data-deger="Açık">Yeniden aç</button>` : ''}
            ${sahibi ? `<button class="dg dg-hayalet dg-k" data-gduz="${g.id}">Düzenle</button>
              <button data-gsil="${g.id}" style="color:var(--kirmizi);opacity:.5;padding:0 4px" title="Sil">✕</button>` : ''}
          </td></tr>`;
      }).join('')}</tbody></table></div>`
      : `<div style="padding:28px;text-align:center;color:var(--metin-3)">Bu seçimde görev yok.</div>`}
    </div></div>
  </div>`;

  const yenile = () => { gorevGorunumu(kap); gorevSayaciniYenile(); };
  kap.querySelector('#gv-yeni').onclick = () => gorevFormu(null, yenile);
  kap.querySelectorAll('[data-gkap]').forEach((b) => { b.onclick = () => { kapsam = b.dataset.gkap; gorevGorunumu(kap); }; });
  kap.querySelectorAll('[data-gdur]').forEach((b) => { b.onclick = () => { durumSuz = b.dataset.gdur; gorevGorunumu(kap); }; });
  kap.querySelectorAll('[data-gdurum]').forEach((b) => {
    b.onclick = async () => {
      try { await api('/api/gorev/' + b.dataset.gdurum, { method: 'PUT', govde: { durum: b.dataset.deger } }); }
      catch (e) { bildir(e.message, 'hata'); return; }
      bildir('Görev: ' + b.dataset.deger, 'basari'); yenile();
    };
  });
  kap.querySelectorAll('[data-gduz]').forEach((b) => {
    b.onclick = () => gorevFormu(liste.find((g) => g.id === Number(b.dataset.gduz)), yenile);
  });
  kap.querySelectorAll('[data-gsil]').forEach((b) => {
    b.onclick = async () => {
      if (!await onay('Bu görev silinecek.')) return;
      try { await api('/api/gorev/' + b.dataset.gsil, { method: 'DELETE' }); }
      catch (e) { bildir(e.message, 'hata'); return; }
      bildir('Görev silindi'); yenile();
    };
  });
}

/** Yeni görev ya da düzenleme penceresi. */
async function gorevFormu(mevcut, sonra) {
  const [kisiler, musteriler] = await Promise.all([
    api('/api/gorev/kisiler'),
    tedarikMi() ? Promise.resolve([]) : api('/api/musteri').catch(() => []),
  ]);
  const g = mevcut || { atanan_id: durum.kullanici.id, oncelik: 'normal' };
  pencere({
    baslik: mevcut ? 'Görevi düzenle' : 'Yeni görev',
    genis: true,
    govde: `
      <div class="alan"><label>Başlık *</label><input id="gf-baslik" maxlength="200" value="${kacis(g.baslik || '')}"></div>
      <div class="alan"><label>Açıklama</label><textarea id="gf-aciklama" rows="3" maxlength="4000">${kacis(g.aciklama || '')}</textarea></div>
      <div class="izgara iz-3">
        <div class="alan"><label>Atanan</label><select id="gf-atanan">${kisiler.map((k) =>
          `<option value="${k.id}" ${k.id === g.atanan_id ? 'selected' : ''}>${kacis(k.ad)}${k.id === durum.kullanici.id ? ' (ben)' : ''}</option>`).join('')}</select></div>
        <div class="alan"><label>Son tarih</label><input id="gf-son" type="date" value="${kacis(g.son_tarih || '')}"></div>
        <div class="alan"><label>Öncelik</label><select id="gf-oncelik">${Object.entries(ONCELIK_AD).map(([k, ad]) =>
          `<option value="${k}" ${k === g.oncelik ? 'selected' : ''}>${ad}</option>`).join('')}</select></div>
      </div>
      ${tedarikMi() ? '' : `<div class="alan"><label>Müşteri (isteğe bağlı)</label><select id="gf-musteri">
        <option value="">—</option>${(Array.isArray(musteriler) ? musteriler : musteriler.liste || []).map((m) =>
          `<option value="${m.id}" ${m.id === g.musteri_id ? 'selected' : ''}>${kacis(m.unvan)}</option>`).join('')}</select></div>`}
      <div class="yardim">Atanan kişinin e-posta adresi tanımlıysa görev ona e-postayla da bildirilir.</div>`,
    dugmeler: [
      { ad: 'Vazgeç', sinif: 'dg-hayalet' },
      { ad: mevcut ? 'Kaydet' : 'Görevi ata', sinif: 'dg-ana', tik: async () => {
        const v = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : undefined; };
        const govde = { baslik: v('gf-baslik'), aciklama: v('gf-aciklama'), atanan_id: Number(v('gf-atanan')),
          son_tarih: v('gf-son') || null, oncelik: v('gf-oncelik') };
        if (!tedarikMi()) govde.musteri_id = Number(v('gf-musteri')) || null;
        if (!govde.baslik) { bildir('Görev başlığı gerekli', 'hata'); return false; }
        try {
          await api(mevcut ? '/api/gorev/' + mevcut.id : '/api/gorev', { method: mevcut ? 'PUT' : 'POST', govde });
        } catch (e) { bildir(e.message, 'hata'); return false; }
        bildir(mevcut ? 'Görev kaydedildi' : 'Görev atandı', 'basari');
        sonra();
        return true;
      } },
    ],
  });
}
