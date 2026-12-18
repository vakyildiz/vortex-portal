#!/usr/bin/env python3
"""
Vortex — Katalog aktarıcı
Ürün listesi Excel dosyasının "AKTİF ÜRÜN. LİST." sayfasını data/katalog.jsonl dosyasına çevirir.

Değişmez kural (spec KARAR 5): HAM alanlar saklanır. KDV ve aracı oranı burada
UYGULANMAZ; çalışma anında parametre tablosundan uygulanır.

Kullanım:  python3 docs/katalog_aktar.py "<xlsx yolu>"
"""
import sys, json, re, datetime, os

try:
    import openpyxl
except ImportError:
    sys.exit("openpyxl gerekli:  pip3 install openpyxl")

VARSAYILAN = ""  # ürün listesi Excel dosyasının yolu, parametre olarak verilir
SAYFA = 'AKTİF ÜRÜN. LİST. '

# Sütun indeksleri (0 tabanlı) — kaynak dosyanın 2. satırındaki başlıklara göre
C = dict(barkod=0, firma=1, ad=2, etken=3, etken_miktar=4, etken_birim=5,
         ambalaj=8, atc=9, atc_ad=10, form=12, imal_ithal=13,
         recete=23, piyasa=28, kaynak_ulke=29, kaynak_fiyat_eur=32,
         fsf=37, depocu=41, eczaci=42, perakende=43,
         gecerlilik=46, guncel_barkod=47, indirimli=48, kamu_iskonto=49)

def s(v):
    if v is None: return None
    t = str(v).replace('\n', ' ').strip()
    t = re.sub(r'\s+', ' ', t)
    return t or None

def f(v):
    if v is None or v == '': return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return n if n > 0 else None

def d(v):
    if isinstance(v, datetime.datetime): return v.date().isoformat()
    if isinstance(v, datetime.date): return v.isoformat()
    return None

def main():
    yol = sys.argv[1] if len(sys.argv) > 1 else VARSAYILAN
    if not os.path.exists(yol):
        sys.exit(f"Dosya bulunamadı: {yol}")

    wb = openpyxl.load_workbook(yol, read_only=True, data_only=True)
    ws = wb[SAYFA] if SAYFA in wb.sheetnames else wb.worksheets[0]

    basliklar = list(ws.iter_rows(min_row=1, max_row=2, values_only=True))
    liste_versiyonu = s(basliklar[0][0]) or 'bilinmiyor'
    ilac_kuru = None
    for h in basliklar[1]:
        m = re.search(r'GÜNCEL KURA \(([\d.,]+) TL\)', str(h or ''))
        if m:
            ilac_kuru = float(m.group(1).replace('.', '').replace(',', '.'))

    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'data')
    os.makedirs(out_dir, exist_ok=True)
    hedef = os.path.join(out_dir, 'katalog.jsonl')

    n = eski = fiyatsiz = ind = duz = 0
    with open(hedef, 'w', encoding='utf-8') as fh:
        fh.write(json.dumps({'_meta': {
            'liste_versiyonu': liste_versiyonu, 'ilac_kuru': ilac_kuru,
            'kaynak_dosya': os.path.basename(yol),
            'aktarim_tarihi': datetime.date.today().isoformat(),
        }}, ensure_ascii=False) + '\n')

        for r in ws.iter_rows(min_row=3, values_only=True):
            if not r or r[C['barkod']] in (None, ''):
                continue
            n += 1
            gb = s(r[C['guncel_barkod']]) or ''
            eski_barkod = (gb.upper().startswith('LİSTEDE ESKİ') or gb.upper().startswith('LISTEDE ESKI'))
            if eski_barkod: eski += 1

            depocu = f(r[C['depocu']])
            indirimli = f(r[C['indirimli']])
            if indirimli: ind += 1
            elif depocu: duz += 1
            else: fiyatsiz += 1

            fh.write(json.dumps({
                'barkod': s(r[C['barkod']]),
                'ad': s(r[C['ad']]),
                'firma': s(r[C['firma']]),
                'etken_madde': s(r[C['etken']]),
                'etken_miktar': s(r[C['etken_miktar']]),
                'etken_birim': s(r[C['etken_birim']]),
                'ambalaj_miktari': s(r[C['ambalaj']]),
                'atc_kodu': s(r[C['atc']]),
                'atc_adi': s(r[C['atc_ad']]),
                'farmasotik_form': s(r[C['form']]),
                'imal_ithal': s(r[C['imal_ithal']]),
                'recete_turu': s(r[C['recete']]),
                'piyasa_durumu': s(r[C['piyasa']]),
                'mensei': s(r[C['kaynak_ulke']]),
                'kaynak_fiyat_eur': f(r[C['kaynak_fiyat_eur']]),
                'fsf_tl': f(r[C['fsf']]),
                'depocu_fiyati_tl': depocu,
                'indirimli_depocu_fiyati_tl': indirimli,
                'eczaci_fiyati_tl': f(r[C['eczaci']]),
                'perakende_fiyati_tl': f(r[C['perakende']]),
                'kamu_iskonto_orani': f(r[C['kamu_iskonto']]),
                'gecerlilik_tarihi': d(r[C['gecerlilik']]),
                'eski_barkod': 1 if eski_barkod else 0,
            }, ensure_ascii=False) + '\n')

    print(f"✓ {hedef}")
    print(f"  liste     : {liste_versiyonu}")
    print(f"  ilaç kuru : {ilac_kuru}")
    print(f"  kayıt     : {n}   (eski barkod: {eski})")
    print(f"  iskontolu : {ind}   iskontosuz: {duz}   fiyatsız: {fiyatsiz}")

if __name__ == '__main__':
    main()
