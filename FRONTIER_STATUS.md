# FRONTIER//26 SHIP — LocalPilot durum dosyası

_Son güncelleme: 12 Aralık 2026, 11:55 (TSİ)_

## Teslim durumu (12 Aralık)
- Repo herkese açık: https://github.com/simsekerenburak/LocalPilot
- Demo videosu: `LocalPilot_demo.mp4` (1:44, gerçek model, 3 paralel görev). YouTube'a yüklemeyi ve Devpost gönderimini Burak yapacak.
- 58/58 otomatik test geçiyor. Render'da barındırma yapılmadı (isteğe bağlı).
- Teslimden sonra: Cloudflare API token'ını yenile (Roll).

## Doğrulanmış yarışma bilgileri (10 Aralık'ta tekrar kontrol edildi)
| Konu | Kaynak | Durum |
|---|---|---|
| Son teslim (Rules) | frontier26.devpost.com/rules | **11 Aralık 2026 AoE** → 12 Aralık 14:59 TSİ. Güvenlik payı için **12 Aralık 14:00 TSİ** hedef |
| Son teslim (Dates/başlık) | frontier26.devpost.com/details/dates | 24 Aralık 23:45 EST (25 Aralık 07:45 TSİ) |
| Oylama / değerlendirme | Dates sayfası | 10–24 Ara oylama, 25 Ara–7 Oca değerlendirme. Rules: değerlendirme 12–25 Ara, sonuç 27 Ara. **Çelişkili** |
| Takım üst sınırı | Rules | Yazılı sınır yok ("organizatör duyurusuna tabi") |
| Video süresi | Rules | Şart yok; SHIP "demonstration materials" istiyor |
| Önceki proje | Rules | Serbest; etkinlik içindeki yeni katkı açıkça ayrılmalı |
| Üçüncü taraf / AI | Rules | Araçlar, veri, API, açık kaynak, AI çıktıları açıklanmalı |
| Sponsor teknolojisi | Rules | Zorunluluk yok |

**Karar:** Tarih çelişkisi çözülene kadar 12 Aralık 14:00 TSİ esas. Organizatöre gidecek doğrulama mesajı sohbette hazır; gönderimi Burak yapacak.

## Kullanıcı kararları (10 Aralık)
- Model: **Cloudflare Workers AI** (mevcut ücretsiz hesap, REST API, anahtar `.env`'de)
- Jüri erişimi: **demo videosu + GitHub reposu** (ev bilgisayarı internete açılmıyor)
- Taban: **BEŞ'in üstüne**. BEŞ'in `pc-agent`'ı (Node.js) taban alındı. `legacy/` altında anahtarı maskelenmiş olarak duruyor; yeni çekirdek aynı Node yığınında yazıldı. `bes-cloud` dosyalarına dokunulmadı.
- Süre: 11 Aralık staj günü. Kalan süre kısıtlı, bu yüzden kapsam dar tutuldu.

## Teknoloji seçimi
- Node.js ≥ 22 (BEŞ yığını). **npm bağımlılığı yok**: `node:http`, `node:sqlite`, `node:test`, `fetch`. Temiz kurulum = `node server.js`.
- SQLite (`data/localpilot.db`): görev, mesaj, adım, onay, olay, artefakt.
- Arayüz: bağımlılıksız HTML/JS (BEŞ web arayüzü gibi), SSE ile canlı akış.
- Model: `workersai` adaptörü (gerçek), `scripted` adaptörü (**yalnızca otomatik testler için**; arayüzde "TEST ADAPTÖRÜ — AI değil" etiketi gösterilir).

## MVP kapsamı
1. Doğal dilde görev → modelden JSON plan → araç döngüsü (list/read/search/propose_edit/run_tests/csv_summary/write_report)
2. Her görev kendi kopya çalışma alanında (`data/runs/<id>`); örnek dosyalar bozulmaz
3. Yazma işlemleri diff + onay olmadan yapılmaz; onay tek işleme bağlı (hash), dosya o arada değiştiyse uygulanmaz
4. Test komutu: çalışma alanının `localpilot.json` dosyasındaki allowlist, `shell:false`, timeout, çıktı sınırı, temizlenmiş ortam değişkenleri
5. Yeniden başlatmada yarım işler `failed (interrupted)` olur, onay bekleyenler korunur
6. Arayüz: Dashboard, görev sohbeti (canlı), Onaylar, Geçmiş/Artefaktlar, Ayarlar

## Riskler
- **Workers AI API token'ı Burak tarafından oluşturulmalı.** Gerçek-model uçtan uca testi bu olmadan yapılamaz (kabul kriteri 2).
- Küçük/ücretsiz modelin JSON tutarlılığı: ayrıştırma + 1 düzeltme denemesi + adım bütçesi.
- Windows'ta `python` komutu farklı olabilir (`py`): `LP_PYTHON` ile ayarlanır.
- Tarih çelişkisi.
- Git push / GitHub: kamuya açmadan önce `.env` olmadığı kontrol edilmeli (`.gitignore` var).

## Sıradaki işler
Bu dosyanın altındaki "İlerleme günlüğü"ne bak.

## İlerleme günlüğü
- 10 Ara: repo, BEŞ tabanı commit'i, durum dosyası
- 11 Ara 11:00: qwen3-30b Workers AI'da 20 Kas'ta kaldırılmış (HTTP 410). `npm run probe` ile 6 aday denendi; 5'i geçerli JSON verdi, gpt-oss-20b boş döndü. Varsayılan: llama-3.3-70b-instruct-fp8-fast (904 ms), yedek: mistral-small-3.1-24b (1135 ms).
- 11 Ara sabah: model adaptör testleri (32/32), ölçüm betiği (scripts/live-smoke.js), README, CONTRIBUTIONS, AI_DISCLOSURE, TEST_REPORT (gerçek-model bölümü bekliyor), DEMO_SCRIPT, DEVPOST_DRAFT
- 10 Ara: çekirdek (DB, policy, araçlar, diff+onay, Workers AI adaptörü, orchestrator, API) + arayüz (Panel, Görevler, Onaylar, Geçmiş, Ayarlar). 28 otomatik test geçiyor (test adaptörüyle; gerçek-model testi değil). Arayüz önizlemesi Playwright ile kontrol edildi, konsol hatası yok.

## Yarın sabah sırası (11 Ara)
1. **Burak:** Cloudflare panelinde Workers AI izinli API token oluştur; `.env` dosyasına `CF_ACCOUNT_ID` ve `CF_API_TOKEN` yaz (`.env.example`'dan kopyala).
2. Windows'ta `npm start` → http://127.0.0.1:7600 → iki demo görevini gerçek modelle çalıştır. Model JSON'da zorlanırsa `LP_MODEL` ile değiştir.
3. `scripts/live-smoke.js` (ölçüm betiği) yaz, N tekrar ile gerçek başarı oranı/süre ölç → TEST_REPORT.md
4. README, CONTRIBUTIONS.md, AI_DISCLOSURE.md, DEVPOST_DRAFT.md, DEMO_SCRIPT.md
5. Demo videosu, GitHub push (Burak yapar), Devpost gönderimi (Burak yapar). Hedef: 12 Ara 14:00 TSİ
