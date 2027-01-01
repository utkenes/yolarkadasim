import { GeoPoint, haversineDistanceKm } from './geoGraph';
import {
    RoadClassType,
    RoadGeometryResult,
    RoadStepSegmentMeta,
} from '../services/roadGeometryService';
import { BasePoolPassengerRequest } from './basePoolFeasibility';
import { angularDifferenceDeg, computeBearingDeg } from './travelMatrix';

export interface AdaptiveCorridorBuffersKm {
    /** Dar şehir içi (önerilen başlangıç: 0.25 - 0.40 km) */
    dense_urban: number;
    /** Ana arter / bulvar (önerilen başlangıç: 0.40 - 0.70 km) */
    arterial: number;
    /** Çevre yolu (önerilen başlangıç: 0.70 - 1.00 km) */
    ring_road: number;
    /** Otoyol (önerilen başlangıç: 1.00 - 1.50 km) */
    highway: number;
}

export interface CorridorCompatibilityConfig {
    /** Yol sınıfına göre adaptif koridor tampon yarıçapları (km) */
    buffersKm: AdaptiveCorridorBuffersKm;
    /** İki rota segmentinin "aynı yönde ilerliyor" sayılması için maksimum yerel açı farkı (derece) */
    maxSegmentDirectionDiffDeg: number;
    /** Yay uzunluğu ayrıklaştırma adımı (km, varsayılan 0.12 km = 120 m) */
    discretizationStepKm: number;
    /** Aday üretiminde açıkça imkânsız çiftleri budamak için maksimum zaman penceresi ayrıklığı (dk) */
    maxTemporalGapMinutes: number;
}

export const DEFAULT_CORRIDOR_CONFIG: CorridorCompatibilityConfig = {
    buffersKm: {
        dense_urban: 0.34,
        arterial: 0.58,
        ring_road: 0.88,
        highway: 1.25,
    },
    maxSegmentDirectionDiffDeg: 38,
    discretizationStepKm: 0.12,
    maxTemporalGapMinutes: 25,
};

export interface DirectedPolylineSegment {
    index: number;
    start: GeoPoint;
    end: GeoPoint;
    midpoint: GeoPoint;
    lengthKm: number;
    cumulativeKm: number;
    /** Birim teğet doğu/kuzey vektörü (cos(lat) ölçekli düzlemsel birim vektör) */
    unitDx: number;
    unitDy: number;
    bearingDeg: number;
    roadClass: RoadClassType;
    adaptiveBufferKm: number;
}

export interface DiscretizedPassengerCorridor {
    requestId: string;
    totalLengthKm: number;
    overallBearingDeg: number;
    dominantRoadClass: RoadClassType;
    segments: DirectedPolylineSegment[];
}

export interface PairwiseRouteCompatibility {
    requestAId: string;
    requestBId: string;
    /** A'nın yönlü ortak rota oranı: O_A = L_common_A / L_A */
    overlapRatioA: number;
    /** B'nin yönlü ortak rota oranı: O_B = L_common_B / L_B */
    overlapRatioB: number;
    /** Yol üstü / kapsama oranı: max(O_A, O_B) */
    nestedOverlapRatio: number;
    /** Karşılıklı dengeli ortaklık (harmonik ortalama): 2 * O_A * O_B / (O_A + O_B) */
    harmonicOverlapRatio: number;
    /** Yönlü ortak ilerlenen koridor uzunluğu (km) */
    commonDirectedLengthKm: number;
    /** Karşı yönde (paralel ama zıt akışlı) yakalanan uzunluk (km) - ters yön tespiti için */
    oppositeFlowLengthKm: number;
    /** Başlangıç-bitiş uçları arasındaki genel doğrultu farkı (yalnızca yumuşak sıralama sinyali!) */
    overallBearingDiffDeg: number;
    /** Yumuşak yön benzerliği [0..1] (hard constraint DEĞİL) */
    softDirectionalSimilarity01: number;
    /** Zaman pencereleri sürüş erişim süresiyle uyumlu mu? */
    isTemporallyReachable: boolean;
    /** Zaman penceresi kesişim kalitesi [0..1] */
    temporalCompatibility01: number;
    /** B'nin biniş/iniş uçlarının A koridoruna (veya A'nın B'ye) minimum yanal yakınlığı (km) */
    minEndpointToCorridorKm: number;
    /** Aday havuz üretimi için ön-uyumluluk sıralama skoru [0..100] */
    candidateRankingScore: number;
    /** Açıkça zıt / zamansal olarak erişilemez adayları erken budama bayrağı */
    isCandidateViable: boolean;
}

const DEG_TO_RAD = Math.PI / 180;

const inferSegmentRoadClass = (
    totalRouteKm: number,
    localTurnDeg: number,
    explicitClass?: RoadClassType
): RoadClassType => {
    if (explicitClass) return explicitClass;
    if (localTurnDeg > 28) return 'dense_urban';
    if (totalRouteKm >= 22 && localTurnDeg < 10) return 'highway';
    if (totalRouteKm >= 9 && localTurnDeg < 16) return 'ring_road';
    if (totalRouteKm >= 3.2) return 'arterial';
    return 'dense_urban';
};

const lookupStepRoadClass = (
    point: GeoPoint,
    stepsMeta?: RoadStepSegmentMeta[]
): RoadClassType | undefined => {
    if (!stepsMeta || stepsMeta.length === 0) return undefined;
    let bestClass: RoadClassType | undefined;
    let bestDist = 0.45; // 450 m eşik
    for (const st of stepsMeta) {
        const mid = {
            latitude: (st.startCoord.latitude + st.endCoord.latitude) * 0.5,
            longitude: (st.startCoord.longitude + st.endCoord.longitude) * 0.5,
        };
        const d = haversineDistanceKm(point, mid);
        if (d < bestDist) {
            bestDist = d;
            bestClass = st.roadClass;
        }
    }
    return bestClass;
};

/**
 * Bir yolcunun polyline güzergâhını eşit yay uzunluklu (arc-length), birim teğet vektörlü ve
 * yol sınıfına göre adaptif koridor yarıçaplı yönlü segmentlere ayrıştırır.
 */
export const discretizePassengerCorridor = (
    req: BasePoolPassengerRequest,
    geometry?: RoadGeometryResult,
    partialConfig: Partial<CorridorCompatibilityConfig> = {}
): DiscretizedPassengerCorridor => {
    const config: CorridorCompatibilityConfig = {
        ...DEFAULT_CORRIDOR_CONFIG,
        ...partialConfig,
        buffersKm: {
            ...DEFAULT_CORRIDOR_CONFIG.buffersKm,
            ...(partialConfig.buffersKm ?? {}),
        },
    };

    // Gerçek OSRM sokak geometrisi mevcutsa onu kullan; çevrimdışı/deterministik modda
    // görsel amaçlı rastgele sağa/sola kavis veren Bézier yayları yerine gerçek jeodezik ekseni ayrıklaştır.
    const rawCoords =
        geometry && geometry.source === 'osrm' && geometry.coordinates.length >= 2
            ? geometry.coordinates
            : req.corridorWaypoints && req.corridorWaypoints.length > 0
              ? [req.pickup, ...req.corridorWaypoints, req.dropoff]
              : [req.pickup, req.dropoff];

    // Eşit yay uzunluklu (arc-length) yeniden örnekleme: uzun düz otoyol segmentlerinin
    // seyrek nokta yüzünden düşük ağırlık almasını önler.
    const stepKm = Math.max(0.05, config.discretizationStepKm);
    const resampled: GeoPoint[] = [rawCoords[0]];
    let totalRawKm = 0;

    for (let i = 0; i < rawCoords.length - 1; i++) {
        const a = rawCoords[i];
        const b = rawCoords[i + 1];
        const legKm = haversineDistanceKm(a, b);
        if (legKm < 1e-5) continue;
        totalRawKm += legKm;

        const subCount = Math.min(80, Math.max(1, Math.ceil(legKm / stepKm)));
        for (let s = 1; s <= subCount; s++) {
            const t = s / subCount;
            resampled.push({
                latitude: a.latitude + (b.latitude - a.latitude) * t,
                longitude: a.longitude + (b.longitude - a.longitude) * t,
            });
        }
    }

    // Çok uzun şehirler arası rotalarda segment sayısını üst sınırla koru (O(M*N) hız garantisi)
    const MAX_SEGMENTS = 180;
    let workingPts = resampled;
    if (workingPts.length - 1 > MAX_SEGMENTS) {
        const stride = (workingPts.length - 1) / MAX_SEGMENTS;
        const compacted: GeoPoint[] = [workingPts[0]];
        for (let k = 1; k < MAX_SEGMENTS; k++) {
            compacted.push(workingPts[Math.round(k * stride)]);
        }
        compacted.push(workingPts[workingPts.length - 1]);
        workingPts = compacted;
    }

    const rawBearings: number[] = [];
    for (let i = 0; i < workingPts.length - 1; i++) {
        rawBearings.push(computeBearingDeg(workingPts[i], workingPts[i + 1]));
    }

    const segments: DirectedPolylineSegment[] = [];
    const classLengthTotals: Record<RoadClassType, number> = {
        dense_urban: 0,
        arterial: 0,
        ring_road: 0,
        highway: 0,
    };

    let cumulativeKm = 0;
    for (let i = 0; i < workingPts.length - 1; i++) {
        const a = workingPts[i];
        const b = workingPts[i + 1];
        const lenKm = haversineDistanceKm(a, b);
        if (lenKm < 1e-5) continue;

        const mid: GeoPoint = {
            latitude: (a.latitude + b.latitude) * 0.5,
            longitude: (a.longitude + b.longitude) * 0.5,
        };

        const cosLat = Math.cos(mid.latitude * DEG_TO_RAD);
        const dx = (b.longitude - a.longitude) * cosLat;
        const dy = b.latitude - a.latitude;
        const norm = Math.hypot(dx, dy) || 1;

        const prevBrg = i > 0 ? rawBearings[i - 1] : rawBearings[i];
        const nextBrg = i + 1 < rawBearings.length ? rawBearings[i + 1] : rawBearings[i];
        const localTurnDeg =
            (angularDifferenceDeg(prevBrg, rawBearings[i]) +
                angularDifferenceDeg(rawBearings[i], nextBrg)) *
            0.5;

        const explicitHint =
            lookupStepRoadClass(mid, geometry?.stepsMeta) ??
            (i < 2 ? req.pickup.roadClass : undefined) ??
            (i >= workingPts.length - 3 ? req.dropoff.roadClass : undefined);

        const roadClass = inferSegmentRoadClass(totalRawKm, localTurnDeg, explicitHint);
        const adaptiveBufferKm = config.buffersKm[roadClass];

        cumulativeKm += lenKm;
        classLengthTotals[roadClass] += lenKm;

        segments.push({
            index: segments.length,
            start: a,
            end: b,
            midpoint: mid,
            lengthKm: lenKm,
            cumulativeKm,
            unitDx: dx / norm,
            unitDy: dy / norm,
            bearingDeg: rawBearings[i],
            roadClass,
            adaptiveBufferKm,
        });
    }

    const dominantRoadClass = (
        Object.entries(classLengthTotals) as [RoadClassType, number][]
    ).reduce((best, curr) => (curr[1] > best[1] ? curr : best))[0];

    return {
        requestId: req.id,
        totalLengthKm: Number(Math.max(0.1, cumulativeKm).toFixed(3)),
        overallBearingDeg: computeBearingDeg(req.pickup, req.dropoff),
        dominantRoadClass,
        segments,
    };
};

const minDistancePointToCorridorKm = (
    point: GeoPoint,
    corridor: DiscretizedPassengerCorridor
): { minDistanceKm: number; localBufferKm: number; alignedDot: number } => {
    let minDistanceKm = Infinity;
    let localBufferKm = 0.5;
    for (const seg of corridor.segments) {
        const d = haversineDistanceKm(point, seg.midpoint);
        if (d < minDistanceKm) {
            minDistanceKm = d;
            localBufferKm = seg.adaptiveBufferKm;
        }
    }
    return {
        minDistanceKm: Number.isFinite(minDistanceKm) ? minDistanceKm : 999,
        localBufferKm,
        alignedDot: 1,
    };
};

/**
 * İki yolcu talebi arasındaki:
 *  1) Zaman penceresi erişilebilirliğini,
 *  2) Yol sınıfına duyarlı adaptif koridor + yönlü teğet akış uyumunu (cos <= maxDiff),
 *  3) Çift yönlü asimetrik ortak rota oranlarını (O_A = L_common / L_A ve O_B = L_common / L_B),
 *  4) Yumuşak yön benzerliğini (hard cutoff olmadan!) hesaplar.
 */
const pairwiseCompatCache = new Map<string, PairwiseRouteCompatibility>();
const MAX_COMPAT_CACHE = 800;

const buildPairCompatCacheKey = (
    reqA: BasePoolPassengerRequest,
    reqB: BasePoolPassengerRequest,
    config: CorridorCompatibilityConfig
): string =>
    `${reqA.id}:${reqA.pickup.latitude.toFixed(4)},${reqA.pickup.longitude.toFixed(4)}->${reqA.dropoff.latitude.toFixed(4)},${reqA.dropoff.longitude.toFixed(4)}[${reqA.pickup.earliestMinute},${reqA.dropoff.latestMinute}]|` +
    `${reqB.id}:${reqB.pickup.latitude.toFixed(4)},${reqB.pickup.longitude.toFixed(4)}->${reqB.dropoff.latitude.toFixed(4)},${reqB.dropoff.longitude.toFixed(4)}[${reqB.pickup.earliestMinute},${reqB.dropoff.latestMinute}]|` +
    `${config.buffersKm.dense_urban},${config.buffersKm.arterial},${config.maxSegmentDirectionDiffDeg}`;

export const evaluatePairwiseRouteCompatibility = (
    reqA: BasePoolPassengerRequest,
    corridorA: DiscretizedPassengerCorridor,
    reqB: BasePoolPassengerRequest,
    corridorB: DiscretizedPassengerCorridor,
    partialConfig: Partial<CorridorCompatibilityConfig> = {}
): PairwiseRouteCompatibility => {
    const config: CorridorCompatibilityConfig = {
        ...DEFAULT_CORRIDOR_CONFIG,
        ...partialConfig,
        buffersKm: {
            ...DEFAULT_CORRIDOR_CONFIG.buffersKm,
            ...(partialConfig.buffersKm ?? {}),
        },
    };

    const cacheKey = buildPairCompatCacheKey(reqA, reqB, config);
    const cached = pairwiseCompatCache.get(cacheKey);
    if (cached) return cached;

    // 1. Zaman Penceresi Erişilebilirliği (A -> B veya B -> A alış sırası)
    const airPickupGapKm = haversineDistanceKm(reqA.pickup, reqB.pickup) * 1.28;
    const estPickupTravelMin = (airPickupGapKm / 38) * 60;

    const aThenBSlack = reqB.pickup.latestMinute - (reqA.pickup.earliestMinute + estPickupTravelMin);
    const bThenASlack = reqA.pickup.latestMinute - (reqB.pickup.earliestMinute + estPickupTravelMin);
    const bestPickupWindowSlack = Math.max(aThenBSlack, bThenASlack);

    // Ayrıca ilk binen yolcunun son iniş SLA'sı, diğer yolcunun en erken binişinden önce bitmiş olamaz
    const dropoffOverlapValid =
        (aThenBSlack >= -1e-3 && reqA.dropoff.latestMinute >= reqB.pickup.earliestMinute) ||
        (bThenASlack >= -1e-3 && reqB.dropoff.latestMinute >= reqA.pickup.earliestMinute);

    const isTemporallyReachable = bestPickupWindowSlack >= 0 && dropoffOverlapValid;
    const temporalCompatibility01 = isTemporallyReachable
        ? Number(Math.min(1, Math.max(0.05, bestPickupWindowSlack / 22)).toFixed(3))
        : 0;

    // 2. Adaptif Koridor & Yönlü Vektör Örtüşme Analizi (O_A ve O_B ayrı ayrı!)
    const minCosSameFlow = Math.cos(config.maxSegmentDirectionDiffDeg * DEG_TO_RAD);
    const maxCosOppositeFlow = -Math.cos(48 * DEG_TO_RAD);

    let matchedLenA = 0;
    let oppositeLenA = 0;

    for (const segA of corridorA.segments) {
        let isSameFlowMatched = false;
        let isOppositeFlowNear = false;

        for (const segB of corridorB.segments) {
            // Adaptif tampon: dar şehir içi çiftlerde ~340m, arter+çevre yolu birleşiminde ortalama geçiş yarıçapı, otoyolda ~1250m
            const pairAdaptiveBufferKm = 0.5 * (segA.adaptiveBufferKm + segB.adaptiveBufferKm);
            const distKm = haversineDistanceKm(segA.midpoint, segB.midpoint);

            if (distKm <= pairAdaptiveBufferKm) {
                const dot = segA.unitDx * segB.unitDx + segA.unitDy * segB.unitDy;
                if (dot >= minCosSameFlow) {
                    isSameFlowMatched = true;
                    break;
                }
                if (dot <= maxCosOppositeFlow) {
                    isOppositeFlowNear = true;
                }
            }
        }

        if (isSameFlowMatched) {
            matchedLenA += segA.lengthKm;
        } else if (isOppositeFlowNear) {
            oppositeLenA += segA.lengthKm;
        }
    }

    let matchedLenB = 0;
    for (const segB of corridorB.segments) {
        for (const segA of corridorA.segments) {
            const pairAdaptiveBufferKm = 0.5 * (segA.adaptiveBufferKm + segB.adaptiveBufferKm);
            const distKm = haversineDistanceKm(segB.midpoint, segA.midpoint);
            if (distKm <= pairAdaptiveBufferKm) {
                const dot = segA.unitDx * segB.unitDx + segA.unitDy * segB.unitDy;
                if (dot >= minCosSameFlow) {
                    matchedLenB += segB.lengthKm;
                    break;
                }
            }
        }
    }

    const overlapRatioA = Number(
        Math.min(1, matchedLenA / Math.max(0.1, corridorA.totalLengthKm)).toFixed(4)
    );
    const overlapRatioB = Number(
        Math.min(1, matchedLenB / Math.max(0.1, corridorB.totalLengthKm)).toFixed(4)
    );
    const nestedOverlapRatio = Number(Math.max(overlapRatioA, overlapRatioB).toFixed(4));
    const harmonicOverlapRatio =
        overlapRatioA + overlapRatioB > 1e-6
            ? Number(((2 * overlapRatioA * overlapRatioB) / (overlapRatioA + overlapRatioB)).toFixed(4))
            : 0;
    const commonDirectedLengthKm = Number((0.5 * (matchedLenA + matchedLenB)).toFixed(3));

    // 3. Yumuşak Doğrultu Benzerliği (Hard Constraint DEĞİL — 30 km ana rota üstündeki 8 km eğik ara rotayı korur)
    const overallBearingDiffDeg = Number(
        angularDifferenceDeg(corridorA.overallBearingDeg, corridorB.overallBearingDeg).toFixed(1)
    );
    const softDirectionalSimilarity01 = Number(
        Math.max(0, (1 + Math.cos(overallBearingDiffDeg * DEG_TO_RAD)) * 0.5).toFixed(3)
    );

    // 4. Yol Üstü Uç Nokta Yakınlığı (B'nin biniş/inişi A koridorunun üstünde mi veya tam tersi?)
    const pBtoA = minDistancePointToCorridorKm(reqB.pickup, corridorA);
    const dBtoA = minDistancePointToCorridorKm(reqB.dropoff, corridorA);
    const pAtoB = minDistancePointToCorridorKm(reqA.pickup, corridorB);
    const dAtoB = minDistancePointToCorridorKm(reqA.dropoff, corridorB);

    const bAlongAKm = Math.max(pBtoA.minDistanceKm, dBtoA.minDistanceKm);
    const aAlongBKm = Math.max(pAtoB.minDistanceKm, dAtoB.minDistanceKm);
    const minEndpointToCorridorKm = Number(Math.min(bAlongAKm, aAlongBKm).toFixed(3));

    // 5. Açıkça Uyumsuz Adayları Erken Budama (yalnızca gerçekten zıt yönlü veya sıfır ilişkili olanlar)
    const clearlyOppositeDirection =
        overallBearingDiffDeg > 125 &&
        nestedOverlapRatio < 0.08 &&
        oppositeLenA >= matchedLenA;

    const spatiallyDisjoint =
        nestedOverlapRatio < 0.05 && minEndpointToCorridorKm > 3.2;

    const isCandidateViable =
        isTemporallyReachable && !clearlyOppositeDirection && !spatiallyDisjoint;

    // 6. Aday Sıralama Skoru (Candidate Ranking Score: Geometri asıl belirleyici, yön açısı yumuşak destek)
    const geometryScore01 = Math.min(
        1,
        0.52 * nestedOverlapRatio +
            0.33 * harmonicOverlapRatio +
            0.15 * Math.max(0, 1 - minEndpointToCorridorKm / 2.5)
    );

    const rawScore =
        100 *
        (0.58 * geometryScore01 +
            0.27 * temporalCompatibility01 +
            0.15 * softDirectionalSimilarity01);

    const candidateRankingScore = isCandidateViable
        ? Number(Math.min(100, Math.max(0, rawScore)).toFixed(2))
        : 0;

    const result: PairwiseRouteCompatibility = {
        requestAId: reqA.id,
        requestBId: reqB.id,
        overlapRatioA,
        overlapRatioB,
        nestedOverlapRatio,
        harmonicOverlapRatio,
        commonDirectedLengthKm,
        oppositeFlowLengthKm: Number(oppositeLenA.toFixed(3)),
        overallBearingDiffDeg,
        softDirectionalSimilarity01,
        isTemporallyReachable,
        temporalCompatibility01,
        minEndpointToCorridorKm,
        candidateRankingScore,
        isCandidateViable,
    };

    if (pairwiseCompatCache.size >= MAX_COMPAT_CACHE) {
        const oldest = pairwiseCompatCache.keys().next().value;
        if (oldest) pairwiseCompatCache.delete(oldest);
    }
    pairwiseCompatCache.set(cacheKey, result);
    return result;
};

/**
 * Bir hedef yolcu talebi için bekleyen tüm talepler arasından zamansal ve geometrik
 * olarak aday olabilecekleri yüksekten düşüğe sıralı döndürür (1. Katman: Candidate Generation).
 */
export const generateRankedPoolCandidates = (
    anchorRequest: BasePoolPassengerRequest,
    candidateRequests: BasePoolPassengerRequest[],
    corridorMap: Map<string, DiscretizedPassengerCorridor>,
    maxCandidates = 15,
    partialConfig: Partial<CorridorCompatibilityConfig> = {}
): PairwiseRouteCompatibility[] => {
    const anchorCorridor =
        corridorMap.get(anchorRequest.id) ??
        discretizePassengerCorridor(anchorRequest, undefined, partialConfig);

    const compatible: PairwiseRouteCompatibility[] = [];

    for (const cand of candidateRequests) {
        if (cand.id === anchorRequest.id) continue;
        const candCorridor =
            corridorMap.get(cand.id) ??
            discretizePassengerCorridor(cand, undefined, partialConfig);

        const compat = evaluatePairwiseRouteCompatibility(
            anchorRequest,
            anchorCorridor,
            cand,
            candCorridor,
            partialConfig
        );

        if (compat.isCandidateViable) {
            compatible.push(compat);
        }
    }

    return compatible
        .sort((a, b) => b.candidateRankingScore - a.candidateRankingScore)
        .slice(0, maxCandidates);
};
