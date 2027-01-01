import { GeoPoint, haversineDistanceKm } from './geoGraph';
import { fetchOsrmTableMatrix, RoadClassType } from '../services/roadGeometryService';

export type TravelMatrixSource = 'osrm-table' | 'directed-corridor-fallback' | 'custom-network';

export interface DirectedNodePoint extends GeoPoint {
    /** Noktanın bulunduğu şeridin / caddenin ilerleme azimut açısı (0..360 derece, Kuzey=0, Doğu=90) */
    headingDeg?: number;
    /** Noktanın bulunduğu yol sınıfı (biliniyorsa U-dönüş ve kavşak gecikmesini kalibre eder) */
    roadClass?: RoadClassType;
}

export interface DividedHighwayBarrier {
    /** Bölünmüş bulvar / otoyol / nehir ekseni başlangıç noktası */
    axisStart: GeoPoint;
    /** Bölünmüş bulvar / otoyol / nehir ekseni bitiş noktası */
    axisEnd: GeoPoint;
    /** Refüjü aşmak veya karşı şeride dönmek için gereken ortalama kavşak/köprü ek mesafesi (km) */
    crossingDetourKm: number;
    /** Kavşak / U-dönüş ek zaman maliyeti (dakika) */
    crossingPenaltyMinutes: number;
}

export interface TravelMatrixBuildOptions {
    /** Yoğun trafik çarpanı (1.0 = normal akış, 1.45 = yoğun trafik) */
    trafficMultiplier?: number;
    /** Şehir içi temel yol kıvrım katsayısı (varsayılan 1.26) */
    baseRoadFactor?: number;
    /** Bölünmüş ana yollar veya doğal bariyerler (simetrik kuş uçuşu hatasını önler) */
    barriers?: DividedHighwayBarrier[];
}

export interface AsymmetricTravelMatrix {
    points: DirectedNodePoint[];
    /** distanceKm[i][j] = i noktasından j noktasına yönlü sürüş mesafesi (km) */
    distanceKm: number[][];
    /** durationMinutes[i][j] = i noktasından j noktasına yönlü sürüş süresi (dk) */
    durationMinutes: number[][];
    source: TravelMatrixSource;
    trafficMultiplier: number;
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * a noktasından b noktasına küresel azimut (bearing) açısını [0, 360) aralığında döndürür.
 */
export const computeBearingDeg = (a: GeoPoint, b: GeoPoint): number => {
    const dLon = (b.longitude - a.longitude) * DEG_TO_RAD;
    const lat1 = a.latitude * DEG_TO_RAD;
    const lat2 = b.latitude * DEG_TO_RAD;

    const y = Math.sin(dLon) * Math.cos(lat2);
    const x =
        Math.cos(lat1) * Math.sin(lat2) -
        Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);

    if (Math.abs(x) < 1e-12 && Math.abs(y) < 1e-12) return 0;
    const brng = Math.atan2(y, x) * RAD_TO_DEG;
    return (brng + 360) % 360;
};

/**
 * İki azimut açısı arasındaki en küçük mutlak açısal farkı [0, 180] aralığında hesaplar.
 */
export const angularDifferenceDeg = (degA: number, degB: number): number => {
    const diff = Math.abs((((degA - degB) % 360) + 540) % 360 - 180);
    return diff;
};

/**
 * İki boyutlu düzlemsel yaklaşımda [p1 -> p2] doğru parçasının [q1 -> q2] bariyer eksenini kesip kesmediğini kontrol eder.
 */
const segmentsIntersect = (p1: GeoPoint, p2: GeoPoint, q1: GeoPoint, q2: GeoPoint): boolean => {
    const ccw = (a: GeoPoint, b: GeoPoint, c: GeoPoint): number =>
        (c.latitude - a.latitude) * (b.longitude - a.longitude) -
        (b.latitude - a.latitude) * (c.longitude - a.longitude);

    const d1 = ccw(q1, q2, p1);
    const d2 = ccw(q1, q2, p2);
    const d3 = ccw(p1, p2, q1);
    const d4 = ccw(p1, p2, q2);

    return (
        ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) &&
        ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))
    );
};

const U_TURN_EXTRA_KM: Record<RoadClassType, number> = {
    dense_urban: 0.45,
    arterial: 1.15,
    ring_road: 2.1,
    highway: 3.6,
};

const U_TURN_EXTRA_MIN: Record<RoadClassType, number> = {
    dense_urban: 1.2,
    arterial: 2.2,
    ring_road: 2.8,
    highway: 3.8,
};

/**
 * Mesafe ölçeğine ve yol sınıfına göre gerçekçi şehir içi / çevre yolu hız tahmini (km/sa).
 * Kısa mahalle içi sürüşlerde kavşak/ışık gecikmesini, uzun arterlerde akıcı hızı yansıtır.
 */
export const estimateScaleAdaptiveSpeedKmh = (
    _roadKm: number,
    roadClass?: RoadClassType
): number => {
    if (roadClass === 'dense_urban') return 28;
    if (roadClass === 'arterial') return 44;
    if (roadClass === 'ring_road') return 66;
    if (roadClass === 'highway') return 88;
    // Sabit sürekli kentsel-arter hızı: aynı yol üzerindeki ara duraklarda üçgen eşitsizliğini (T_AB + T_BC >= T_AC) korur
    return 42;
};

/**
 * OSRM erişilemez olduğunda veya deterministik birim/benchmark testlerinde kullanılan,
 * şerit yönü (U-dönüşü cezası), bölünmüş bulvar bariyerleri ve trafik çarpanına duyarlı
 * ASİMETRİK (D[i][j] != D[j][i]) yol ve süre matrisi üreticisi.
 */
export const buildDirectedTravelMatrix = (
    points: DirectedNodePoint[],
    options: TravelMatrixBuildOptions = {}
): AsymmetricTravelMatrix => {
    const n = points.length;
    const trafficMultiplier = Math.max(0.5, options.trafficMultiplier ?? 1.0);
    const baseRoadFactor = Math.max(1.05, options.baseRoadFactor ?? 1.26);
    const barriers = options.barriers ?? [];

    const distanceKm: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    const durationMinutes: number[][] = Array.from({ length: n }, () =>
        new Array<number>(n).fill(0)
    );

    for (let i = 0; i < n; i++) {
        for (let j = 0; j < n; j++) {
            if (i === j) continue;

            const from = points[i];
            const to = points[j];
            const airKm = haversineDistanceKm(from, to);
            if (airKm < 1e-5) {
                distanceKm[i][j] = 0;
                durationMinutes[i][j] = 0;
                continue;
            }

            let directedKm = airKm * baseRoadFactor;
            let extraTurnMinutes = 0.2; // temel kavşak geçiş payı

            const travelBearing = computeBearingDeg(from, to);

            // 1. Çıkış noktasının şerit yönüne ters hareket ediliyorsa U-dönüş / kavşak maliyeti ekle (Asimetri!)
            if (typeof from.headingDeg === 'number') {
                const departureTurn = angularDifferenceDeg(from.headingDeg, travelBearing);
                if (departureTurn > 105) {
                    const cls = from.roadClass ?? (airKm > 6 ? 'ring_road' : 'arterial');
                    const severity = (departureTurn - 105) / 75; // 0..1
                    directedKm += U_TURN_EXTRA_KM[cls] * (0.55 + 0.45 * severity);
                    extraTurnMinutes += U_TURN_EXTRA_MIN[cls] * (0.55 + 0.45 * severity);
                }
            }

            // 2. Varış noktası karşı şeritte kalıyorsa (hedef şerit yönü ile geliş açısı zıtsa) karşı şeride geçiş maliyeti ekle
            if (typeof to.headingDeg === 'number') {
                const arrivalTurn = angularDifferenceDeg(travelBearing, to.headingDeg);
                if (arrivalTurn > 110) {
                    const cls = to.roadClass ?? (airKm > 6 ? 'ring_road' : 'arterial');
                    const severity = (arrivalTurn - 110) / 70;
                    directedKm += U_TURN_EXTRA_KM[cls] * 0.65 * (0.5 + 0.5 * severity);
                    extraTurnMinutes += U_TURN_EXTRA_MIN[cls] * 0.65 * (0.5 + 0.5 * severity);
                }
            }

            // 3. Bölünmüş yol / nehir / otoyol refüj bariyeri kesişimi kontrolü
            for (const barrier of barriers) {
                if (segmentsIntersect(from, to, barrier.axisStart, barrier.axisEnd)) {
                    directedKm += barrier.crossingDetourKm;
                    extraTurnMinutes += barrier.crossingPenaltyMinutes;
                }
            }

            const effectiveClass = from.roadClass ?? to.roadClass;
            const speedKmh = estimateScaleAdaptiveSpeedKmh(directedKm, effectiveClass);
            const rawMinutes = (directedKm / speedKmh) * 60 + extraTurnMinutes;

            distanceKm[i][j] = Number(directedKm.toFixed(3));
            durationMinutes[i][j] = Number((rawMinutes * trafficMultiplier).toFixed(2));
        }
    }

    return {
        points,
        distanceKm,
        durationMinutes,
        source: 'directed-corridor-fallback',
        trafficMultiplier,
    };
};

/**
 * Mevcut bir matrise anlık trafik katsayısı (örn. kötü trafik simülasyonu) uygular.
 */
export const applyTrafficMultiplierToMatrix = (
    matrix: AsymmetricTravelMatrix,
    newTrafficMultiplier: number
): AsymmetricTravelMatrix => {
    const safeMult = Math.max(0.5, newTrafficMultiplier);
    const ratio = safeMult / Math.max(0.5, matrix.trafficMultiplier);
    return {
        ...matrix,
        trafficMultiplier: safeMult,
        durationMinutes: matrix.durationMinutes.map((row, r) =>
            row.map((val, c) => (r === c ? 0 : Number((val * ratio).toFixed(2))))
        ),
    };
};

/**
 * Önce gerçek OSRM /table/v1/driving/ servisinden N x N asimetrik yol mesafesi ve sürüş süresi
 * matrisini tek istekte çekmeyi dener; zaman aşımı veya çevrimdışı durumda yön cezalı asimetrik
 * koridor matrisine (buildDirectedTravelMatrix) kesintisiz düşer.
 */
export const resolveAsymmetricTravelMatrix = async (
    points: DirectedNodePoint[],
    options: TravelMatrixBuildOptions = {},
    timeoutMs = 3500
): Promise<AsymmetricTravelMatrix> => {
    if (points.length <= 1) {
        return buildDirectedTravelMatrix(points, options);
    }

    const trafficMult = Math.max(0.5, options.trafficMultiplier ?? 1.0);
    const osrmTable = await fetchOsrmTableMatrix(points, timeoutMs);

    if (osrmTable) {
        return {
            points,
            distanceKm: osrmTable.distanceKm,
            durationMinutes: osrmTable.durationMinutes.map((row, r) =>
                row.map((val, c) => (r === c ? 0 : Number((val * trafficMult).toFixed(2))))
            ),
            source: 'osrm-table',
            trafficMultiplier: trafficMult,
        };
    }

    return buildDirectedTravelMatrix(points, options);
};
