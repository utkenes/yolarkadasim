# 🚙 Yol Arkadaşım — Çok Kısıtlı Rota Optimizasyonu (PDTSP) ve Oyun Teorisi Tabanlı Paylaşımlı Yolculuk Platformu

**Yol Arkadaşım**, hem **şehirler arası koridor bazlı koltuk paylaşımını** hem de **harita tabanlı gerçek zamanlı anlık sürüş eşleştirmesini** tek bir mobil mimaride birleştiren, React Native (Expo) ve Firebase tabanlı akıllı ulaşım platformudur.

Proje; klasik yolculuk paylaşımı uygulamalarından farklı olarak **Önce-Al-Sonra-Bırak ve Kapasite Kısıtlı Gezgin Satıcı Problemi (PDTSP)** için 4 farklı optimizasyon algoritmasını, **Haversine sezgiselli `A*` en kısa yol aramasını**, **Kuhn-Munkres (Macar Algoritması) optimal sürücü–yolcu eşleştirmesini** ve **Kooperatif Oyun Teorisi (Shapley Değeri) adil ücret bölüşümünü** gerçek zamanlı harita `<Polyline>` görselleştirmesiyle sunar.

---

## 1. Teknoloji Yığını (Tech Stack)

| Katman | Teknoloji | Kullanım Amacı |
| :--- | :--- | :--- |
| **Programlama Dili** | TypeScript `5.9` | Tip güvenli algoritma çekirdeği ve bileşen mimarisi |
| **Mobil Çatı** | React Native `0.81` + Expo SDK `54` | iOS ve Android çapraz platform yerel performans (New Architecture) |
| **Harita & Konum** | `react-native-maps` + `expo-location` | Canlı GPS takibi, çift katmanlı `<Polyline>` rota çizimi ve hedef seçimi |
| **Kimlik Doğrulama** | Firebase Authentication + `AsyncStorage` | Rol doğrulamalı (`Yolcu` / `Sürücü`) kalıcı oturum yönetimi |
| **Gerçek Zamanlı Veritabanı** | Cloud Firestore (`v12.9`) | Anlık çağrı, koltuk kapasitesi, değerlendirme ve cüzdan senkronizasyonu |

---

## 2. Proje Klasör Mimarisi

```text
yolarkadasim/
├── app/
│   ├── _layout.tsx                         # Ana Expo Router şablonu ve durum çubuğu
│   └── index.tsx                           # Kalıcı oturum (onAuthStateChanged) ve rol yönlendiricisi
├── src/
│   ├── algorithms/                         # Saf TypeScript Algoritma & Optimizasyon Çekirdeği
│   │   ├── geoGraph.ts                     # 20 il WGS84 koordinatları, Haversine ve karayolu grafı
│   │   ├── aStarRouting.ts                 # A* (A-Star) vs Dijkstra karşılaştırmalı en kısa yol motoru
│   │   ├── pdtspOptimizer.ts               # Kısıtlı TSP çözücüleri (Greedy-NN, 2-Opt, SA, Elitist ACO)
│   │   ├── matchingAndPricing.ts           # Kuhn-Munkres (Macar) eşleştirme & Shapley Değeri fiyat motoru
│   │   └── index.ts                        # Algoritma modülü dışa aktarımları
│   ├── components/
│   │   └── algorithms/
│   │       ├── AStarComparisonCard.tsx     # A* vs Dijkstra düğüm kazancı ve Polyline harita kartı
│   │       └── TspBenchmarkLab.tsx         # İnteraktif 4 algoritmalı TSP Benchmark & Shapley laboratuvarı
│   ├── config/
│   │   └── firebase.ts                     # EXPO_PUBLIC_* destekli ve Fast-Refresh korumalı Firebase başlatıcı
│   ├── screens/
│   │   ├── AuthScreen.tsx                  # Rol doğrulamalı Kayıt / Giriş ekranı
│   │   ├── DriverDashboardScreen.tsx       # Sürücü sefer, TSP Lab, canlı harita, talepler ve birleşik kazanç paneli
│   │   └── PassengerDashboardScreen.tsx    # Yolcu koridor arama, Macar eşleştirmeli harita, bilet ve canlı cüzdan paneli
│   └── utils/
│       ├── routing.ts                      # Şehirler arası yönlendirme adaptörü
│       └── pricing.ts                      # Dinamik fiyatlandırma ve Shapley adaptörü
├── firestore.rules                         # 7 koleksiyon için üretim seviyesi Firestore güvenlik kuralları
├── .env.example                            # Ortam değişkenleri şablonu
└── app.json                                # Android / iOS izin ve paket yapılandırması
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

### 3.2. Önce-Al-Sonra-Bırak ve Kapasite Kısıtlı TSP (PDTSP / Dial-a-Ride)
Klasik TSP'den farklı olarak paylaşımlı yolculukta sürücü başlangıç noktasından ($v_0$) çıkarak $k$ yolcuya ait $2k$ durağı ($P_i$: alış, $D_i$: bırakış) toplam yol mesafesini minimize edecek şekilde sıralamalıdır:

$$\min_{\pi} \; d(v_0, \pi_1) + \sum_{t=1}^{2k-1} d(\pi_t, \pi_{t+1})$$

**Zorunlu Kısıtlar:**
1. **Öncelik Kısıtı (Precedence Constraint):** Her yolcu $i \in \{1, \dots, k\}$ için biniş durağı, iniş durağından önce gelmelidir: $\text{pos}(P_i) < \text{pos}(D_i)$.
2. **Kapasite Kısıtı (Capacity Constraint):** Her adımda araçtaki toplam yolcu yükü $Q_{\max}$ koltuk sınırını aşamaz: $0 \le \sum_{j=1}^{t} \Delta q(\pi_j) \le Q_{\max}$.

Uygulama içindeki **`⚡ TSP Lab`** modülünde aynı veri üzerinde yarışan **4 algoritma** yer alır:

| Algoritma | Tür | Zaman Karmaşıklığı | Uzay Karmaşıklığı | Temel Mekanizma |
| :--- | :--- | :--- | :--- | :--- |
| **Greedy Nearest Neighbor** | Açgözlü Kurucu | `O(n²)` | `O(n)` | Dinamik geçerli aday kümesinden $\mathcal{F}(u)$ en yakın durağı seçer |
| **Croes 2-Opt** | Yerel Arama | `O(I · n²)` | `O(n)` | Öncelik ve kapasite kısıtlarını koruyan alt-dizi ters çevirmeleriyle kesişen yolları açar |
| **Simulated Annealing (SA)** | Tek Çözümlü Metasezgisel | `O(K · n)` | `O(n)` | $P = \exp(-\Delta E / T)$ Metropolis kriteri ve geometrik soğutma ($T_{k+1} = \alpha T_k$) ile yerel minimumdan kaçar |
| **Elitist Hybrid ACO** | Popülasyon Tabanlı Metasezgisel | `O(G · M · n²)` | `O(n²)` | Feromon matrisi $\tau_{uv}^\alpha$ ve görünürlük $\eta_{uv}^\beta$ olasılığıyla karınca turları kurup elitist takviye uygular |

#### Deneysel PDTSP Benchmark Sonuçları

| Senaryo | Yolcu / Durak | Koltuk Kısıtı | Sıralı (Taban) | Greedy-NN | Croes 2-Opt | Simulated Annealing | Elitist ACO | Net Mesafe Tasarrufu |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **İstanbul İki Yaka Çapraz** | 5 / 10 | `4 Koltuk` | `88.39 km` | `75.84 km` | `52.68 km` | **`52.53 km`** (`3.8 ms`) | **`52.53 km`** (`8.7 ms`) | **`%40.6`** |
| **Ankara Teknokent Ringi** | 5 / 10 | `4 Koltuk` | `64.20 km` | `45.75 km` | **`23.38 km`** | **`23.38 km`** (`2.4 ms`) | **`23.38 km`** (`9.2 ms`) | **`%63.6`** |
| **İzmir Körfez Transferi** | 4 / 8 | `4 Koltuk` | `82.38 km` | `36.49 km` | **`35.50 km`** | **`35.50 km`** (`1.6 ms`) | **`35.50 km`** (`5.1 ms`) | **`%56.9`** |

---

### 3.3. Kuhn-Munkres (Macar Algoritması) ile Optimal Sürücü–Yolcu Eşleştirme
Harita tabanlı anlık sürüş modunda $m$ aktif sürücü ile $p$ yolcu talebi arasındaki eşleşme maliyeti; erişim mesafesi, marjinal sapma (detour) ve sürücü puanından oluşan genelleştirilmiş maliyet matrisi $C \in \mathbb{R}^{p \times m}$ ile modellenir:

$$C_{r,d} = 1.35\,d_{\text{pickup}}(d, r) + 0.90\,d_{\text{detour}}(d, r) - 0.60\,\max(0, \text{rating}_d - 4.0)$$

- **Kuhn-Munkres ($O(N^3)$)** dual potansiyel ve en kısa artırıcı yol yöntemiyle toplam sistem maliyetini global olarak minimize eder. Asimetrik çoklu talep testlerinde ilk-gelen-alır (Greedy FCFS) atamaya göre **sistem sapma maliyetini `%30.3` düşürmüştür**.

---

### 3.4. Kooperatif Oyun Teorisi — Shapley Değeri ile Adil Ücret Bölüşümü
Aynı aracı paylaşan $N = \{1, \dots, k\}$ yolcu kümesi için her alt-koalisyonun $S \subseteq N$ karakteristik rota maliyeti $v(S)$ optimum PDTSP mesafesinden hesaplanır ve her yolcunun ödeyeceği adil ücret **kesin Shapley Değeri** ile belirlenir:

$$\phi_i(v) = \sum_{S \subseteq N \setminus \{i\}} \frac{|S|!\,(|N| - |S| - 1)!}{|N|!} \Big(v(S \cup \{i\}) - v(S)\Big)$$

Sistem her hesaplamada iki temel oyun teorisi aksiyomunu doğrular:
1. **Verimlilik (Efficiency):** $\sum_{i \in N} \phi_i(v) = v(N)$ (Paylaşımlı toplam maliyet kuruşu kuruşuna dağıtılır).
2. **Bireysel Rasyonellik (Individual Rationality):** $\forall i \in N, \; \phi_i(v) \le v(\{i\})$ (Hiçbir yolcu tek başına yapacağı yolculuktan daha fazla ödemez; aracı saptıran yolcu marjinal sapması kadar öderken ortak koridor yolcuları `%55+` indirim kazanır).

---

## 4. Veritabanı (Cloud Firestore) Koleksiyon Şeması

1. **`Users`**: Kullanıcı kimliği, rolü (`Yolcu` / `Sürücü`), iletişim bilgileri, canlı `walletBalance`, dinamik `rating` ve `reviewCount`.
2. **`Trips`**: Şehirler arası seferler (`origin`, `destination`, `A*` ara durak dizisi `route`, `distance`, `price`, `totalSeats`, `availableSeats`, `status`).
3. **`Reservations`**: Yolcuların tam güzergâh veya ara durak kesiti (`tripInfo.origin ➔ tripInfo.destination`) rezervasyonları ve değerlendirme durumları.
4. **`Reviews`**: Tamamlanan seferler sonrası `1–5` yıldızlı puan ve yorumlar (otomatik `Users` ve `ActiveDrivers` puan senkronizasyonlu).
5. **`ActiveDrivers`**: Çevrimiçi sürücülerin gerçek zamanlı GPS koordinatları (`latitude`, `longitude`) ve anlık müsaitlik (`isAvailable`) durumu.
6. **`InstantRides`**: Harita üzerinden dinamik mesafe ücreti ve Macar algoritmasıyla oluşturulan anlık sürüş çağrıları.
7. **`WalletTransactions`**: Bakiye yükleme, bilet alımı ve sürücü sürüş gelirlerinin gerçek zamanlı muhasebe kayıtları.

---

## 5. Kurulum ve Çalıştırma

```bash
# 1. Bağımlılıkları yükleyin
npm install

# 2. (İsteğe bağlı) Ortam değişkenlerini özelleştirin
cp .env.example .env

# 3. Geliştirme sunucusunu başlatın (Expo Go / Android Emülatör / iOS Simülatör)
npx expo start

# 4. Tip doğrulaması
npx tsc --noEmit
```
