"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TURKEY_HIGHWAY_GRAPH = exports.getCityCoordinates = exports.estimateTravelMinutes = exports.urbanRoadDistanceKm = exports.haversineDistanceKm = exports.CITY_NAMES = exports.TURKEY_CITIES = void 0;
/**
 * Türkiye'nin 20 önemli ulaşım düğümünün gerçek WGS84 merkez koordinatları
 */
exports.TURKEY_CITIES = {
    "İstanbul": { name: "İstanbul", region: "Marmara", latitude: 41.0082, longitude: 28.9784 },
    "Kocaeli": { name: "Kocaeli", region: "Marmara", latitude: 40.7654, longitude: 29.9408 },
    "Sakarya": { name: "Sakarya", region: "Marmara", latitude: 40.7731, longitude: 30.3948 },
    "Bolu": { name: "Bolu", region: "Karadeniz", latitude: 40.7350, longitude: 31.6061 },
    "Bursa": { name: "Bursa", region: "Marmara", latitude: 40.1885, longitude: 29.0610 },
    "Balıkesir": { name: "Balıkesir", region: "Marmara", latitude: 39.6484, longitude: 27.8826 },
    "İzmir": { name: "İzmir", region: "Ege", latitude: 38.4237, longitude: 27.1428 },
    "Manisa": { name: "Manisa", region: "Ege", latitude: 38.6191, longitude: 27.4289 },
    "Aydın": { name: "Aydın", region: "Ege", latitude: 37.8560, longitude: 27.8416 },
    "Muğla": { name: "Muğla", region: "Ege", latitude: 37.2153, longitude: 28.3636 },
    "Denizli": { name: "Denizli", region: "Ege", latitude: 37.7765, longitude: 29.0864 },
    "Eskişehir": { name: "Eskişehir", region: "İç Anadolu", latitude: 39.7767, longitude: 30.5206 },
    "Afyonkarahisar": { name: "Afyonkarahisar", region: "Ege", latitude: 38.7507, longitude: 30.5567 },
    "Ankara": { name: "Ankara", region: "İç Anadolu", latitude: 39.9334, longitude: 32.8597 },
    "Konya": { name: "Konya", region: "İç Anadolu", latitude: 37.8746, longitude: 32.4932 },
    "Antalya": { name: "Antalya", region: "Akdeniz", latitude: 36.8969, longitude: 30.7133 },
    "Kayseri": { name: "Kayseri", region: "İç Anadolu", latitude: 38.7312, longitude: 35.4787 },
    "Mersin": { name: "Mersin", region: "Akdeniz", latitude: 36.8121, longitude: 34.6415 },
    "Adana": { name: "Adana", region: "Akdeniz", latitude: 37.0000, longitude: 35.3213 },
    "Gaziantep": { name: "Gaziantep", region: "Güneydoğu Anadolu", latitude: 37.0662, longitude: 37.3833 }
};
exports.CITY_NAMES = Object.keys(exports.TURKEY_CITIES);
const DEG_TO_RAD = Math.PI / 180;
const EARTH_RADIUS_KM = 6371.0;
/**
 * İki WGS84 koordinatı arasındaki küresel büyük daire (Haversine) kuş uçuşu mesafesini (km) hesaplar.
 * A* algoritmasında kabul edilebilir (admissible) alt sınır sezgiseli h(n) olarak kullanılır.
 */
const haversineDistanceKm = (a, b) => {
    const dLat = (b.latitude - a.latitude) * DEG_TO_RAD;
    const dLon = (b.longitude - a.longitude) * DEG_TO_RAD;
    const lat1 = a.latitude * DEG_TO_RAD;
    const lat2 = b.latitude * DEG_TO_RAD;
    const sinHalfLat = Math.sin(dLat / 2);
    const sinHalfLon = Math.sin(dLon / 2);
    const h = sinHalfLat * sinHalfLat +
        Math.cos(lat1) * Math.cos(lat2) * sinHalfLon * sinHalfLon;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
};
exports.haversineDistanceKm = haversineDistanceKm;
/**
 * Şehir içi / kentsel sürüşlerde kuş uçuşu mesafeden gerçek yol mesafesi tahmini (detour çarpanı ~1.28)
 */
const urbanRoadDistanceKm = (a, b, roadFactor = 1.28) => {
    return (0, exports.haversineDistanceKm)(a, b) * roadFactor;
};
exports.urbanRoadDistanceKm = urbanRoadDistanceKm;
/**
 * Mesafe (km) ve ortalama hıza (km/sa) göre tahmini sürüş süresi (dakika)
 */
const estimateTravelMinutes = (distanceKm, avgSpeedKmh = 82) => {
    if (distanceKm <= 0 || avgSpeedKmh <= 0)
        return 0;
    return Math.round((distanceKm / avgSpeedKmh) * 60);
};
exports.estimateTravelMinutes = estimateTravelMinutes;
const getCityCoordinates = (cityName) => {
    const city = exports.TURKEY_CITIES[cityName];
    if (!city)
        return null;
    return { latitude: city.latitude, longitude: city.longitude };
};
exports.getCityCoordinates = getCityCoordinates;
/**
 * Çift yönlü gerçekçi Türkiye karayolu bağlantı kenarları [ŞehirA, ŞehirB, KarayoluKm].
 * Her kenar için KarayoluKm >= HaversineKm koşulu sağlanır; böylece A* sezgiseli %100 admissible & consistent olur.
 */
const HIGHWAY_EDGES = [
    ["İstanbul", "Kocaeli", 104],
    ["İstanbul", "Bursa", 154],
    ["Kocaeli", "Sakarya", 48],
    ["Kocaeli", "Bursa", 132],
    ["Sakarya", "Bolu", 115],
    ["Sakarya", "Eskişehir", 185],
    ["Bolu", "Ankara", 190],
    ["Bursa", "Balıkesir", 151],
    ["Bursa", "Eskişehir", 152],
    ["Balıkesir", "Manisa", 142],
    ["Balıkesir", "İzmir", 178],
    ["Manisa", "İzmir", 38],
    ["Manisa", "Afyonkarahisar", 285],
    ["İzmir", "Aydın", 112],
    ["Aydın", "Muğla", 99],
    ["Aydın", "Denizli", 126],
    ["Muğla", "Denizli", 145],
    ["Muğla", "Antalya", 310],
    ["Denizli", "Afyonkarahisar", 222],
    ["Denizli", "Antalya", 220],
    ["Eskişehir", "Ankara", 235],
    ["Eskişehir", "Afyonkarahisar", 144],
    ["Afyonkarahisar", "Konya", 225],
    ["Afyonkarahisar", "Antalya", 290],
    ["Afyonkarahisar", "Ankara", 258],
    ["Ankara", "Konya", 262],
    ["Ankara", "Kayseri", 318],
    ["Ankara", "Adana", 490],
    ["Konya", "Antalya", 298],
    ["Konya", "Mersin", 348],
    ["Konya", "Adana", 352],
    ["Konya", "Kayseri", 304],
    ["Antalya", "Mersin", 468],
    ["Kayseri", "Adana", 332],
    ["Kayseri", "Gaziantep", 365],
    ["Mersin", "Adana", 72],
    ["Adana", "Gaziantep", 218]
];
const buildHighwayGraph = () => {
    const graph = {};
    for (const city of exports.CITY_NAMES) {
        graph[city] = {};
    }
    for (const [u, v, rawKm] of HIGHWAY_EDGES) {
        const uNode = exports.TURKEY_CITIES[u];
        const vNode = exports.TURKEY_CITIES[v];
        const minAdmissibleKm = uNode && vNode ? Math.ceil((0, exports.haversineDistanceKm)(uNode, vNode)) : rawKm;
        const safeKm = Math.max(rawKm, minAdmissibleKm);
        graph[u][v] = safeKm;
        graph[v][u] = safeKm;
    }
    return graph;
};
exports.TURKEY_HIGHWAY_GRAPH = buildHighwayGraph();
