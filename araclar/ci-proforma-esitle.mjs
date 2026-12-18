#!/usr/bin/env node
/* Vortex — geriye dönük CI → proforma eşitleme (15.12.2026).
   Kesinleşmiş şirket CI'larında olup proformada eksik kalan navlun, data
   logger ve cold chain box tutarlarını listeler; --uygula ile proformayı
   CI'ya yükseltir (önceki proforma arşivlenir, revizyon ilerler, aracı
   kopyası navlun kuralıyla izler). Tahsilat ve dağıtımlara dokunmaz.

   Kullanım (sunucuda, kurulum klasöründe, ÖNCE YEDEK ALIN):
     node araclar/ci-proforma-esitle.mjs                    # yalnız liste
     node araclar/ci-proforma-esitle.mjs ORN-2026-0014      # tek sipariş, liste
     node araclar/ci-proforma-esitle.mjs ORN-2026-0014 --uygula
     node araclar/ci-proforma-esitle.mjs --uygula           # hepsi

   Not: Dağıtım sınırı artık CI'yı da gördüğü için avansı dağıtmak bu betiği
   gerektirmez; betik yalnız proforma belgesini CI ile aynı yapmak içindir. */
import { ciProformaFarklari } from '../lib/api.mjs';

const arg = process.argv.slice(2);
const uygula = arg.includes('--uygula');
const teklifNo = arg.find((a) => !a.startsWith('--')) || null;
const liste = ciProformaFarklari({ uygula, teklifNo });
if (!liste.length) { console.log('Fark yok: proformalar kesin CI ile uyumlu.'); process.exit(0); }
for (const x of liste) {
  console.log(`${x.teklif_no} (${x.durum}): ` + x.kalemler.map((k) => `${k.kalem} ${k.eski} → ${k.yeni}`).join(', ')
    + (uygula ? ` · uygulandı${x.revizyon_no ? ' RVZ' + x.revizyon_no : ''}` : ''));
}
console.log(uygula ? `${liste.length} proforma güncellendi.` : `${liste.length} proforma farklı. Uygulamak için --uygula ekleyin.`);
