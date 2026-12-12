# Fısıltı Tasarım Sistemi

Metafor: gece yazılan mektup. Kâğıt yüzeyler, mürekkep yazı, balmumu mühür (gizli ve kilitli olan her şey), bilet koçanı (kupon). Tansiyon tek renkle taşınır: mühür kırmızısı.

## Katmanlar
1. **Ham palet** (`tokens.css` üstü): `--ink-*`, `--paper-*`, `--wax-*`, `--rose-*`, `--ember-*`, `--sage-*`, `--gold-*`. Bileşenler bunları kullanmaz.
2. **Anlamsal token'lar**: `--bg`, `--surface`, `--surface-sunk`, `--surface-raised`, `--text*`, `--strong`, `--wax*`, `--ok*`, `--lv1..3(-soft)`. Koyu tema (gece mürekkebi) yalnız bu katmanı değiştirir.
3. **Bileşenler** (`components.css`): yalnız anlamsal token.

## Token'lar
| Grup | Değerler |
|---|---|
| Font | Başlık/soru: Fraunces (italik soru metni) · Gövde: DM Sans 400/500/600. İkisi de Türkçe harflerin hepsini içerir |
| Yazı boyu | 12 · 14 · 16 · 18 · 22 · 28 · 34 |
| Boşluk | 4pt ızgara: 4 · 8 · 12 · 16 · 20 · 24 · 32 |
| Yerleşim | Yan boşluk 16 · bloklar arası 16 · blok iç boşluğu 20 · kontrol 48 |
| Köşe | Dış bloklar 20, iç öğeler 12, hap şekli |
| Gölge | Kâğıt gölgesi: ince alt çizgi + yumuşak aşağı gölge |

## Ateş seviyeleri
Tatlı (gül, çiçek ikonu) · Flörtöz (köz, ateş ikonu) · Cesur (mühür kırmızısı, biber ikonu). Her seviyenin kendi rengi ve yumuşak zemini var; çip, şablon ve kupon koçanı bunları kullanır.

## Bileşenler
- **letter**: günün sorusu. Ateş çipi + tarih, italik soru, kesikli çizginin altında gece yarısı sayacı. Son 2 saatte cevap yoksa sayaç kırmızıya döner.
- **wax-seal**: düzensiz kenarlı balmumu mühür, içinde kilit. Mühürlü cevap ve mühürlü kupon.
- **answer**: cevap kutusu; altında kesikli çizgiyle ayrılmış tahmin ve Bildi/Bilemedi.
- **ticket**: kupon. Solda gövde, sağda seviye renkli koçan; arada delikli çizgi ve iki çentik. Kullanılan ve süresi dolan kupon kesikli çerçeveye ve üstü çizili başlığa döner.
- **attach**: cevaba iliştirilen kupon; yaldız (`--foil`) kesikli çerçeveli şerit.
- **streak**: seri satırı; seri sürüyorsa flörtöz (köz) zemini.
- **segmented**, **chip**, **btn / --ghost / --wax / --ok / --sm**, **link**, **sheet** (alt sayfa), **tabbar**, **toast**, **banner**, **switch**.

## Kurallar
- Bloklar arası boşluğu yalnız ebeveynin `gap`'i verir; bileşen dışa margin vermez, HTML'de satır içi stil yok.
- Her dış blok aynı sol ve sağ kenarda başlar ve biter. Teslimden önce tarayıcıda ölçülür.
- Mühür kırmızısı (`--wax`) yalnız gizli, mühürlü, ceza ve "senden bir şey bekleniyor" anlamında kullanılır.
- İkonlar: Phosphor duotone (MIT). Arayüzde emoji yok; emoji yalnız bildirim metinlerinde.

## Veri
Olaylar telefonda (IndexedDB) birikir, ntfy.sh üzerinden şifreli (ECDH + AES-GCM) taşınır. Ayrıntı `store.js` başında.

## Soru ve kupon bağı
- **Ödül:** tahmini "Bildi" diye işaretlenen, karşı taraftan ödül kuponu kazanır (seviye günün sorusundan).
- **İliştirme:** cevaba eklenen kupon mühür açılınca karşı tarafa geçer; o pas geçer ya da cevaplamazsa yanar.
- **Seri:** ikiniz 7 gün üst üste cevaplayınca ortak kupon; biriniz kullanır, diğeriniz "Yaptık" der.
- **Ceza ve pas:** cevapsız kalan ceza kuponu, pas geçen "Neden?" kuponu borçlanır.
