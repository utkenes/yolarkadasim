# 🚙 Yol Arkadaşım — Zaman Pencereli Çok Kısıtlı Rota Optimizasyonu (PDPTW), Evrimsel Algoritmalar ve Oyun Teorisi Tabanlı Paylaşımlı Yolculuk Platformu

![React Native](https://img.shields.io/badge/Mobile-React%20Native%200.81%20%7C%20Expo%2054-FF9800?logo=expo&logoColor=white)
![TypeScript](https://img.shields.io/badge/Language-TypeScript%205.9-3178C6?logo=typescript&logoColor=white)
![PDPTW Solvers](https://img.shields.io/badge/PDPTW%20Solvers-NN%20%7C%202--Opt%20%7C%20SA%20%7C%20ACO%20%7C%20OX1--GA-10B981)
![Graph & Game Theory](https://img.shields.io/badge/Algorithms-A*%20%7C%20Kuhn--Munkres%20%7C%20Shapley%202%5Ek-7C3AED)
![Tests](https://img.shields.io/badge/Verification-15%2F15%20Unit%20Tests%20%7C%200%20Lint-16A34A)

<p align="center">
  <img src="./docs/assets/yolarkadasim_showcase.png" alt="YolArkadaşım Gerçek Mobil Uygulama Ekran Görüntüleri" width="100%" />
</p>

**Yol Arkadaşım**, hem **şehirler arası koridor bazlı koltuk paylaşımını** hem de **harita tabanlı gerçek zamanlı anlık sürüş eşleştirmesini** tek bir mobil mimaride birleştiren, React Native (Expo) ve Firebase tabanlı akıllı ulaşım platformudur.

Proje; klasik yolculuk paylaşımı uygulamalarından farklı olarak **Zaman Pencereli, Önce-Al-Sonra-Bırak ve Kapasite Kısıtlı Gezgin Satıcı Problemi (PDPTW)** için **5 farklı optimizasyon algoritmasını (`Greedy-NN`, `Croes 2-Opt`, `Simulated Annealing`, `OX1 Genetik Algoritma`, `Elitist ACO`)**, **Haversine sezgiselli `A*` en kısa yol aramasını**, **Kuhn-Munkres (Macar Algoritması) optimal sürücü–yolcu eşleştirmesini**, **Kooperatif Oyun Teorisi (Shapley Değeri) adil ücret bölüşümünü**, **OSRM gerçek karayolu geometrisini** ve **gerçek zamanlı Sürücü–Yolcu mesajlaşma & canlı ETA simülasyonunu** sunar.

---

## 1. Teknoloji Yığını (Tech Stack)

| Katman | Teknoloji | Kullanım Amacı |
| :--- | :--- | :--- |
| **Programlama Dili** | TypeScript `5.9` | Tip güvenli algoritma çekirdeği, servisler ve modüler bileşen mimarisi |
| **Mobil Çatı** | React Native `0.81` + Expo SDK `54` | iOS ve Android çapraz platform yerel performans (New Architecture) |
| **Harita & Karayolu Ağı** | `react-native-maps` + `expo-location` + `OSRM` | Canlı GPS takibi, gerçek sokak/otoyol GeoJSON `<Polyline>` çizimi ve ETA simülasyonu |
| **Kimlik Doğrulama** | Firebase Authentication + `AsyncStorage` | Rol doğrulamalı (`Yolcu` / `Sürücü`) kalıcı oturum yönetimi |
| **Gerçek Zamanlı Veritabanı** | Cloud Firestore (`v12.9`) | Anlık çağrı, canlı sohbet (`Messages`), koltuk kapasitesi, puan ve cüzdan senkronizasyonu |
| **Doğrulama & Kalite** | Node Test Runner (`node:test`) + ESLint `9` | 15+ algoritmik değişmez birim testi (`npm test`), sıfır tip ve lint uyarısı |

---

## 2. Temiz ve Modüler Proje Mimarisi

```text
yolarkadasim/
├── app/
│   ├── _layout.tsx                             # Ana Expo Router şablonu ve durum çubuğu
│   └── index.tsx                               # Kalıcı oturum (onAuthStateChanged) ve rol yönlendiricisi
├── src/
│   ├── algorithms/                             # Saf TypeScript Algoritma & Optimizasyon Çekirdeği
│   │   ├── geoGraph.ts                         # 20 il WGS84 koordinatları, Haversine ve karayolu grafı
│   │   ├── aStarRouting.ts                     # A* (A-Star) vs Dijkstra karşılaştırmalı en kısa yol motoru
│   │   ├── pdtspOptimizer.ts                   # 5 algoritmalı PDPTW motoru (Greedy-NN, 2-Opt, SA, OX1 GA, ACO)
│   │   ├── matchingAndPricing.ts               # Kuhn-Munkres (Macar) eşleştirme & Shapley Değeri fiyat motoru
│   │   └── index.ts                            # Algoritma modülü dışa aktarımları
│   ├── components/
│   │   ├── algorithms/
│   │   │   ├── AStarComparisonCard.tsx         # A* vs Dijkstra düğüm kazancı ve OSRM karayolu önizleme kartı
│   │   │   └── TspBenchmarkLab.tsx             # 5 algoritmalı PDPTW, SLA zaman çizelgesi, Shapley & canlı simülasyon lab'ı
│   │   ├── chat/
│   │   │   └── RideChatModal.tsx               # Sürücü–Yolcu gerçek zamanlı mesajlaşma ve hazır yanıt penceresi
│   │   ├── driver/
│   │   │   ├── DriverEarningsSection.tsx       # Şehirler arası + anlık sürüş birleşik kazanç raporu modülü
│   │   │   └── SwipeToggle.tsx                 # Animasyonlu PanResponder Çevrimiçi/Çevrimdışı sürücü anahtarı
│   │   ├── passenger/
│   │   │   ├── PassengerModals.tsx             # 1-5 yıldız değerlendirme ve sürücü profil/yorum inceleme modalları
│   │   │   └── PassengerWalletSection.tsx      # Canlı Firestore cüzdan bakiyesi ve hızlı yükleme modülü
│   │   └── profile/
│   │       └── UserProfileSection.tsx          # Ortak Sürücü/Yolcu profil yönetim ve değerlendirme modülü
│   ├── config/
│   │   └── firebase.ts                         # EXPO_PUBLIC_* destekli ve Fast-Refresh korumalı Firebase başlatıcı
│   ├── screens/
│   │   ├── AuthScreen.tsx                      # Rol doğrulamalı Kayıt / Giriş ekranı
│   │   ├── DriverDashboardScreen.tsx           # Sürücü sefer, PDPTW Lab, OSRM harita, canlı sohbet ve kazanç ekranı
│   │   └── PassengerDashboardScreen.tsx        # Yolcu koridor arama, Macar eşleştirmeli harita, bilet ve cüzdan ekranı
│   ├── services/
│   │   └── roadGeometryService.ts              # OSRM sokak ağı servisi, Bézier yedekleyici ve canlı ETA enterpolasyonu
│   └── utils/
│       ├── routing.ts                          # Şehirler arası yönlendirme adaptörü
│       └── pricing.ts                          # Dinamik fiyatlandırma ve Shapley adaptörü
├── tests/
│   ├── algorithms.test.ts                      # 15+ kural ve oyun teorisi aksiyomunu doğrulayan birim test paketi
│   └── run-tests.mjs                           # İzole TypeScript derleme ve Node test koşucusu
├── firestore.rules                             # 8 koleksiyon için üretim seviyesi Firestore güvenlik kuralları
├── .env.example                                # Ortam değişkenleri şablonu
└── app.json                                    # Android / iOS konum izinleri ve paket yapılandırması
```

---

## 3. Algoritmik Çekirdek ve Matematiksel Modelleme

### 3.1. Haversine Sezgiselli `A* (A-Star)` vs `Dijkstra` En Kısa Yol Motoru
Şehirler arası güzergâh planlamasında 20 önemli ulaşım düğümünü kapsayan ağırlıklı graf $G = (V, E, w)$ üzerinde klasik `Dijkstra` yerine hedef yönelimli **`A*` algoritması** çalıştırılır:

$$f(n) = g(n) + h_{\text{Haversine}}(n, t)$$

Burada $g(n)$ başlangıç düğümünden $n$ düğümüne kadar olan gerçek karayolu mesafesini, $h_{\text{Haversine}}(n, t)$ ise küresel büyük daire (kuş uçuşu) mesafesini ifade eder:

$$d_{\text{Haversine}}(a, b) = 2R \arcsin\left(\sqrt{\sin^2\left(\frac{\Delta\phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta\lambda}{2}\right)}\right)$$

- **Optimalite Garantisi (Admissibility & Consistency):** Graf üzerindeki her karayolu kenarı $w(u, v) \ge d_{\text{Haversine}}(u, v)$ koşulunu sağladığından $h(n)$ hiçbir zaman gerçek maliyeti aşmaz ($h(n) \le d^*(n, t)$). Böylece `A*`, optimal en kısa yolu `%100` garanti eder.
- **Deneysel Sonuç (380 Yönlü Şehir Çifti):** `A*`, tüm çiftlerde `Dijkstra` ile birebir aynı optimal mesafeyi bulurken **ortalama `%51.0` daha az düğüm** genişletmiştir.

---

### 3.2. Zaman Pencereli, Önce-Al-Sonra-Bırak ve Kapasite Kısıtlı TSP (`PDPTW`)
Paylaşımlı yolculukta sürücü başlangıç noktasından ($v_0$) çıkarak $k$ yolcuya ait $2k$ durağı ($P_i$: alış, $D_i$: bırakış) hem toplam yol mesafesini hem de yolcuların zaman penceresi (`[e_i, l_i]` SLA) gecikmelerini minimize edecek şekilde sıralar (Solomon, 1987):

$$\min_{\pi} \; J(\pi) = D(\pi) + \lambda_{\text{late}} \sum_{i=1}^{2k} \max(0, a_{\pi_i} - l_{\pi_i}) + \lambda_{\text{wait}} \sum_{i=1}^{2k} \max(0, e_{\pi_i} - a_{\pi_i})$$

**Zorunlu Kısıtlar:**
1. **Öncelik Kısıtı (Precedence):** Her yolcu $i \in \{1, \dots, k\}$ için biniş durağı, iniş durağından önce gelmelidir: $\text{pos}(P_i) < \text{pos}(D_i)$.
2. **Kapasite Kısıtı (Seat Capacity):** Her adımda araçtaki toplam yolcu yükü $Q_{\max}$ koltuk sınırını aşamaz: $0 \le \sum_{j=1}^{t} \Delta q(\pi_j) \le Q_{\max}$.
3. **Zaman Penceresi Kısıtı (Time Windows / SLA):** Her durakta varış zamanı $a_i < e_i$ ise araç $e_i - a_i$ kadar bekler; $a_i > l_i$ ise SLA gecikme cezası oluşur.

Uygulama içindeki **`⚡ TSP Lab`** sekmesinde aynı veri üzerinde yarışan **5 algoritma** yer alır:

| Algoritma | Tür | Zaman Karmaşıklığı | Uzay Karmaşıklığı | Temel Mekanizma |
| :--- | :--- | :--- | :--- | :--- |
| **1. Greedy Nearest Neighbor** | Açgözlü Kurucu | `O(n²)` | `O(n)` | Dinamik geçerli aday kümesinden $\mathcal{F}(u)$ en yakın durağı seçer (SLA pencerelerine karşı miyoptur) |
| **2. Croes 2-Opt** | Yerel Arama | `O(I · n²)` | `O(n)` | Kısıt koruyucu alt-dizi ters çevirmeleriyle kesişen kenarları açar |
| **3. Simulated Annealing (SA)** | Tek Çözümlü Metasezgisel | `O(K · n)` | `O(n)` | $P = \exp(-\Delta J / T)$ Boltzmann kabulü ve soğutma çizelgesiyle yerel minimumdan kaçar |
| **4. OX1 Genetik Algoritma (GA)** | Evrimsel Popülasyon | `O(G · P · n)` | `O(P · n)` | Turnuva seçilimi (`k=3`), elitizm, Davis `OX1` çaprazlama ve `O(n²)` topolojik/kapasite onarım operatörü (`repairToFeasiblePDTSPOrder`) |
| **5. Elitist Hybrid ACO** | Sürü Zekâsı Metasezgisel | `O(G · M · n²)` | `O(n²)` | Feromon $\tau_{uv}^\alpha$ ile mesafe + Solomon SLA aciliyet görünürlüğünü ($\eta_{uv}^\beta$) birleştirir |

#### Deneysel PDTSP / PDPTW Benchmark Sonuçları (`Q_max = 4`)

| Senaryo | Sıralı (Taban) | Greedy-NN | Croes 2-Opt | Simulated Annealing | OX1 Genetik Alg. | Elitist ACO | Mesafe Tasarrufu & SLA Kazanımı |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **İstanbul İki Yaka (Saf Mesafe)** | `88.39 km` | `75.84 km` | `52.68 km` | **`52.53 km`** | **`52.53 km`** | **`52.53 km`** | **`-%40.6 km`** (`SLA %60 → TW Açık: %80, -%78 gecikme`) |
| **Ankara Teknokent Ringi (PDPTW)** | `64.20 km` (`SLA %40`) | `45.75 km` (`SLA %80`) | **`23.38 km`** | **`23.38 km`** | **`23.38 km`** | **`23.38 km`** | **`-%63.6 km`** & **`%100 SLA (0 dk gecikme)`** |
| **İzmir Körfez Transferi (PDPTW)** | `82.38 km` (`SLA %37.5`) | `36.49 km` (`SLA %100`) | `35.50 km` (`TW Kapalı`) | **`36.28 km`** | **`36.28 km`** | **`36.28 km`** | **`-%56.0 km`** & **`%100 SLA (0 dk gecikme)`** |

---

### 3.3. Kuhn-Munkres (Macar Algoritması) ile Optimal Sürücü–Yolcu Eşleştirme
Harita tabanlı anlık sürüş modunda $m$ aktif sürücü ile $p$ yolcu talebi arasındaki eşleşme maliyeti; erişim mesafesi, marjinal sapma (detour) ve sürücü puanından oluşan genelleştirilmiş maliyet matrisi $C \in \mathbb{R}^{p \times m}$ ile modellenir:

$$C_{r,d} = 1.35\,d_{\text{pickup}}(d, r) + 0.90\,d_{\text{detour}}(d, r) - 0.60\,\max(0, \text{rating}_d - 4.0)$$

- **Kuhn-Munkres ($O(N^3)$)** dual potansiyel ve en kısa artırıcı yol yöntemiyle toplam sistem maliyetini global olarak minimize eder. Asimetrik çoklu talep testlerinde ilk-gelen-alır (Greedy FCFS) atamaya göre **sistem sapma maliyetini `%30.3` düşürmüştür**.

---

### 3.4. Kooperatif Oyun Teorisi — Shapley Değeri ile Adil Ücret Bölüşümü
Aynı aracı paylaşan $N = \{1, \dots, k\}$ yolcu kümesi için her alt-koalisyonun $S \subseteq N$ karakteristik rota maliyeti $v(S)$ optimum PDTSP mesafesinden hesaplanır ve her yolcunun ödeyeceği adil ücret **kesin Shapley Değeri** ile belirlenir:

$$\phi_i(v) = \sum_{S \subseteq N \setminus \{i\}} \frac{|S|!\,(|N| - |S| - 1)!}{|N|!} \Big(v(S \cup \{i\}) - v(S)\Big)$$

Sistem her hesaplamada oyun teorisi aksiyomlarını otomatik doğrular:
1. **Verimlilik (Efficiency):** $\sum_{i \in N} \phi_i(v) = v(N)$ (Paylaşımlı toplam maliyet kuruşu kuruşuna dağıtılır).
2. **Bireysel Rasyonellik (Individual Rationality):** $\forall i \in N, \; \phi_i(v) \le v(\{i\})$ (Hiçbir yolcu tekil sürüş ücretinden fazla ödemez).
3. **Simetri (Symmetry):** Özdeş biniş–iniş koridorunu paylaşan yolcular eşit ücret öder.

---

### 3.5. OSRM Gerçek Karayolu Geometrisi & Canlı Araç Yaklaşım / ETA Simülasyonu
- Harita üzerindeki tüm güzergâhlar (`A*` şehirler arası önizleme, `TSP Lab` çoklu durak rotaları ve canlı Sürücü–Yolcu eşleşmeleri), **OSRM (`router.project-osrm.org`)** servisi üzerinden gerçek otoyol ve sokak kıvrımlarıyla çizilir.
- Bellek içi LRU önbellek ve çevrimdışı durumlar için **Kuadratik Bézier kavisli koridor yedekleyicisi** (`buildCurvedCorridorPolyline`) sayesinde sıfır gecikmeli ve kesintisiz harita deneyimi sağlanır.
- Yay uzunluğu enterpolasyonu (`interpolateAlongPolyline`) ile araç harita üzerinde sokak kıvrımlarını takip ederek ilerlerken kalan mesafe (`km`) ve tahmini varış süresi (`ETA dk`) canlı olarak güncellenir.

---

## 4. Veritabanı (Cloud Firestore) Koleksiyon Şeması

1. **`Users`**: Kullanıcı kimliği, rolü (`Yolcu` / `Sürücü`), iletişim bilgileri, canlı `walletBalance`, dinamik `rating` ve `reviewCount`.
2. **`Trips`**: Şehirler arası seferler (`origin`, `destination`, `A*` ara durak dizisi `route`, `distance`, `price`, `totalSeats`, `availableSeats`, `status`).
3. **`Reservations`**: Yolcuların tam güzergâh veya ara durak kesiti (`tripInfo.origin ➔ tripInfo.destination`) rezervasyonları ve değerlendirme durumları.
4. **`Reviews`**: Tamamlanan seferler sonrası `1–5` yıldızlı puan ve yorumlar (otomatik `Users` ve `ActiveDrivers` puan senkronizasyonlu).
5. **`ActiveDrivers`**: Çevrimiçi sürücülerin gerçek zamanlı GPS koordinatları (`latitude`, `longitude`) ve anlık müsaitlik (`isAvailable`) durumu.
6. **`InstantRides`**: Harita üzerinden dinamik mesafe ücreti ve Macar algoritmasıyla oluşturulan anlık sürüş çağrıları.
7. **`WalletTransactions`**: Bakiye yükleme, bilet alımı ve sürücü sürüş gelirlerinin gerçek zamanlı muhasebe kayıtları.
8. **`Messages`**: Hem şehirler arası rezervasyonlar hem de anlık sürüşler için gerçek zamanlı Sürücü–Yolcu uygulama içi sohbet mesajları.

---

## 5. Kurulum, Test ve Doğrulama

```bash
# 1. Bağımlılıkları yükleyin
npm install

# 2. (İsteğe bağlı) Ortam değişkenlerini özelleştirin
cp .env.example .env

# 3. Algoritma birim test paketini çalıştırın (15+ algoritmik değişmez & aksiyom testi)
npm test

# 4. TypeScript tip ve ESLint kod kalitesi doğrulaması
npx tsc --noEmit
npm run lint

# 5. Geliştirme sunucusunu başlatın (Expo Go / Android Emülatör / iOS Simülatör)
npx expo start
```
