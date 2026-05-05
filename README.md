# Sinav Kampi Otomasyonu

Bu proje `https://sinavkampi.com.tr/login` uzerinden giris yapip:

- `Egitimlerim` altindaki egitimleri bulur
- her egitim icin klasor acar
- egitim iceriklerini ders bazli klasorler halinde ayirir
- ders sayfalarindaki dokuman linklerini JSON icinde saklar
- video oynatici acildiginda yakalanan `.m3u8` linklerini `txt` dosyalarina yazar

## Kurulum

```powershell
cmd /c npm install
npx playwright install chromium
```

`.env.example` dosyasini `.env` olarak kopyalayip gerekli bilgileri girin:

```env
SINAV_KAMPI_EMAIL=serkancan.kaya1999@gmail.com
SINAV_KAMPI_PASSWORD=your-password-here
HEADLESS=false
SLOW_MO=100
VIDEO_LOAD_TIMEOUT_MS=65000
VIDEO_RETRY_CLICKS=2
MAX_COURSES=1
MAX_LESSONS_PER_COURSE=3
```

PowerShell icinde ortam degiskeni vererek de calistirabilirsiniz:

```powershell
$env:SINAV_KAMPI_EMAIL="serkancan.kaya1999@gmail.com"
$env:SINAV_KAMPI_PASSWORD="sifreniz"
cmd /c npm start
```

## Cikti Yapisi

Script tamamlaninca `output/` altinda su tipte bir yapi olusur:

```text
output/
  tum-video-linkleri.txt
  tum-video-linkleri-detay.txt
  tum-video-linkleri-detay.json
  tum-egitimler-detayli.json
  YDS-YOKDIL-YKSDIL HAZIRLIK DERSLERI-HAKKI HOCA/
    icerik-listesi.json
    icerik-video-listesi.json
    video-linkleri.txt
    video-linkleri-detay.txt
    video-linkleri-detay.json
    001 - 1 1 - General View -1/
      metadata.json
      video-linkleri.txt
      video-linkleri-detay.txt
      video-linkleri-detay.json
```

## Notlar

- Site DOM yapisi degisirse `src/index.js` icindeki selector listelerini guncellemeniz gerekebilir.
- Ilk deneme icin `MAX_COURSES=1` ve `MAX_LESSONS_PER_COURSE=3` kullanip kucuk bir test calistirabilirsiniz.
- `m3u8` linkleri network yanitlarindan ve sayfa HTML iceriginden yakalanir.
- Bu sitede dersler `.video-link`, dokumanlar ise `dokuman-data` attribute'u uzerinden okunacak sekilde gercek DOM'a gore ayarlanmistir.
