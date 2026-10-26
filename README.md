# Vortex Portal

Teklif, sipariş, tedarik, sevkiyat ve tahsilat portalı. İç pazar ve ihracat ayrı
sekmelerde, tek ekrandan uçtan uca iş akışı.

## Kurulum

Önce [nodejs.org](https://nodejs.org) adresinden **Node.js LTS** sürümünü kurun
(22 ya da üstü). Sonra:

- **Windows:** `kurulum\kur-windows.cmd` dosyasına çift tıklayın.
- **macOS:** `kurulum/kur-mac.command` dosyasına çift tıklayın.

Kurulum programı portalı bilgisayar her açıldığında kendiliğinden çalışacak
şekilde ayarlar ve tarayıcıda açar.

**Zip dosyası olarak geldiyse:** önce zip'e sağ tıklayıp **Özellikler → Engellemeyi
kaldır** işaretini seçin, sonra çıkartın. Windows internetten gelen dosyaları
engeller; bu yapılmazsa kurulum dosyası çalışmaz.

Kurulumu başlatırken Windows "Bilinmeyen yayımcı" uyarısı verebilir:
**Ek bilgi → Yine de çalıştır**. Portal ağa açıldığında güvenlik duvarı izin sorar;
**özel ağlar** için izin verin, yoksa diğer bilgisayarlar bağlanamaz.

İlk açılışta **kurulum ekranı** gelir: şirket bilgileriniz, yönetici hesabı ve
yedek klasörü sorulur. Banka bilgileri, logo ve oranlar sonradan Ayarlar'dan
girilir.

## Nerede ne durur

| Ne | Nerede |
|---|---|
| Program ve veritabanı | Bu klasör, bilgisayarın yerel diski |
| Yedekler | Ayarlar'da seçtiğiniz klasör (bulut klasörü olabilir) |

**Veritabanı bulut klasöründen çalıştırılmaz.** Senkron sırasında dosya bozulur.
Doğru düzen: program yerel diskte, yedek bulutta.

## Ağdan erişim

Portal ofisteki tek bir bilgisayarda çalışır, diğerleri tarayıcıdan bağlanır.
Kurulum programı o bilgisayarın adresini ekrana yazar; personele o adresi verin.
Erişim yalnız yerel ağdan kabul edilir, internete açılmaz.

## Yedekleme

Yedeği portal kendisi alır. Ayarlar > Yedekleme: klasör, sıklık ve mesai
saatleri. Ekranın köşesinde son yedek zamanı görünür; yedek alınamıyorsa kırmızı
uyarı çıkar. Aynı ekrandan bir yedeğe geri dönülebilir.

## Kullanıcılar

Ayarlar > Kullanıcılar ve yetkiler: kullanıcı açma, rol verme ve yetkileri kişi
bazında açıp kapatma. PIN değiştirme: `node araclar/pin-degistir.mjs`.

## Sorun olursa

Sol alttaki **Geri bildirim** düğmesinden yazın. Beklenmeyen hatalar
kendiliğinden bildirilir.

## Teknik

Node.js, sıfır dış bağımlılık. Veritabanı tek dosya (`data/vortex.db`).

```
node server.mjs --port 7311 --ag
npm test
```
