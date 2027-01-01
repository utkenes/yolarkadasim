import {
    BasePoolDriverContext,
    BasePoolPassengerRequest,
    createPoolProblemInstance,
    DEFAULT_HARD_CONSTRAINT_CONFIG,
    evaluateHardPDPTWRoute,
    extractPoolStopPoints,
    HardConstraintConfig,
    HardFeasibilityEvaluation,
    PoolProblemInstance,
} from './basePoolFeasibility';
import {
    CorridorCompatibilityConfig,
    DEFAULT_CORRIDOR_CONFIG,
    DiscretizedPassengerCorridor,
    discretizePassengerCorridor,
    evaluatePairwiseRouteCompatibility,
    PairwiseRouteCompatibility,
} from './corridorCompatibility';
import {
    applyTrafficMultiplierToMatrix,
    AsymmetricTravelMatrix,
    buildDirectedTravelMatrix,
    TravelMatrixBuildOptions,
} from './travelMatrix';

export interface PoolObjectiveWeights {
    /** Rota örtüşme kalitesi (varsayılan %25) */
    routeOverlap: number;
    /** Toplam ve bireysel sapma verimliliği (varsayılan %25) */
    detourCost: number;
    /** Zaman penceresi ve bekleme uyumluluğu (varsayılan %20) */
    timeCompatibility: number;
    /** Yolcu / araç km tasarrufu (varsayılan %15) */
    passengerSavings: number;
    /** Alış ve iniş durak dizilim verimliliği (varsayılan %10) */
    stopEfficiency: number;
    /** Sürücü erişim maliyeti (varsayılan %5) */
    driverAccess: number;
}

export const DEFAULT_POOL_OBJECTIVE_WEIGHTS: PoolObjectiveWeights = {
    routeOverlap: 0.25,
    detourCost: 0.25,
    timeCompatibility: 0.2,
    passengerSavings: 0.15,
    stopEfficiency: 0.1,
    driverAccess: 0.05,
};

export interface DynamicAdmissionPolicy {
    /** Tek bir havuzdaki maksimum yolcu talebi sayısı (varsayılan 3, tavan 4) */
    maxRequestsPerPool: number;
    /** Havuz birleşiminin gerçek paylaşım sayılması için minimum araç km tasarruf oranı (varsayılan 0.07 = %7) */
    minVehicleKmSavingsRatio: number;
    /** Yeni yolcunun havuzdaki en az bir yolcuyla sağlaması gereken minimum yönlü kapsama/örtüşme (varsayılan 0.22) */
    minPairwiseNestedOverlap: number;
    /** Havuzdaki en az bir yolcuyla minimum karşılıklı harmonik ortaklık (kısmi kesişim kalitesi için, varsayılan 0.14) */
    minPairwiseHarmonicOverlap: number;
    /** Yeni yolcu katıldığında mevcut HER BİR yolcuya eklenebilecek maksimum marjinal gecikme (dk, varsayılan 4.0) */
    maxMarginalExtraMinutesPerExistingRider: number;
    /** Yeni yolcu katıldığında mevcut TÜM yolculara eklenen toplam marjinal ek süre sınırı (dk, varsayılan 6.0) */
    maxAggregateMarginalExtraMinutes: number;
}

export const DEFAULT_DYNAMIC_ADMISSION_POLICY: DynamicAdmissionPolicy = {
    maxRequestsPerPool: 3,
    minVehicleKmSavingsRatio: 0.07,
    minPairwiseNestedOverlap: 0.22,
    minPairwiseHarmonicOverlap: 0.14,
    maxMarginalExtraMinutesPerExistingRider: 4.0,
    maxAggregateMarginalExtraMinutes: 6.0,
};

export interface BasePoolEngineConfig {
    hardConstraints: HardConstraintConfig;
    corridor: CorridorCompatibilityConfig;
    weights: PoolObjectiveWeights;
    admission: DynamicAdmissionPolicy;
    matrixOptions?: TravelMatrixBuildOptions;
}

export const DEFAULT_BASE_POOL_ENGINE_CONFIG: BasePoolEngineConfig = {
    hardConstraints: DEFAULT_HARD_CONSTRAINT_CONFIG,
    corridor: DEFAULT_CORRIDOR_CONFIG,
    weights: DEFAULT_POOL_OBJECTIVE_WEIGHTS,
    admission: DEFAULT_DYNAMIC_ADMISSION_POLICY,
};

export interface PoolQualityScoreBreakdown {
    isValid: boolean;
    /** Geçersizse -Infinity, geçerliyse [0..100] ağırlıklı kalite skoru */
    totalScore: number;
    routeOverlapScore: number;
    detourCostScore: number;
    timeCompatibilityScore: number;
    passengerSavingsScore: number;
    stopEfficiencyScore: number;
    driverAccessScore: number;
    /** Minimize edilecek birleşik operasyonel maliyet (Regret ve ALNS karşılaştırmaları için) */
    operationalGeneralizedCost: number;
}

export interface EvaluatedPoolCandidate {
    poolId: string;
    requests: BasePoolPassengerRequest[];
    driver: BasePoolDriverContext | null;
    stopOrder: number[];
    feasibility: HardFeasibilityEvaluation;
    quality: PoolQualityScoreBreakdown;
    pairwiseCompatibilities: PairwiseRouteCompatibility[];
}

export interface DynamicAdmissionDecision {
    accepted: boolean;
    rejectionReason?: string;
    beforePool: EvaluatedPoolCandidate;
    afterPool?: EvaluatedPoolCandidate;
    marginalExtraMinutesByExistingRider: Record<string, number>;
    aggregateMarginalExtraMinutes: number;
}

export type PoolReoptimizationEventType =
    | 'NEW_REQUEST_JOIN'
    | 'PASSENGER_CANCELLED'
    | 'TRAFFIC_DELAY_CHANGED'
    | 'DRIVER_CONTEXT_CHANGED';

export interface PoolReoptimizationEvent {
    type: PoolReoptimizationEventType;
    newRequest?: BasePoolPassengerRequest;
    cancelledRequestId?: string;
    newTrafficMultiplier?: number;
    updatedDriver?: BasePoolDriverContext | null;
}

export interface PoolReoptimizationResult {
    eventType: PoolReoptimizationEventType;
    acceptedChange: boolean;
    reason: string;
    updatedPool: EvaluatedPoolCandidate | null;
    displacedRequestIds: string[];
}

export const mergeEngineConfig = (
    partial?: Partial<BasePoolEngineConfig>
): BasePoolEngineConfig => ({
    hardConstraints: {
        ...DEFAULT_HARD_CONSTRAINT_CONFIG,
        ...(partial?.hardConstraints ?? {}),
    },
    corridor: {
        ...DEFAULT_CORRIDOR_CONFIG,
        ...(partial?.corridor ?? {}),
        buffersKm: {
            ...DEFAULT_CORRIDOR_CONFIG.buffersKm,
            ...(partial?.corridor?.buffersKm ?? {}),
        },
    },
    weights: {
        ...DEFAULT_POOL_OBJECTIVE_WEIGHTS,
        ...(partial?.weights ?? {}),
    },
    admission: {
        ...DEFAULT_DYNAMIC_ADMISSION_POLICY,
        ...(partial?.admission ?? {}),
    },
    matrixOptions: partial?.matrixOptions,
});

/**
 * Toplu eşleştirmede (batch matching) tekrar tekrar matris hesaplamamak için ana matrisi
 * bir kez üretip istenen alt-havuz (requests + opsiyonel driver) matrisini O(k^2) sürede dilimler.
 */
export interface IndexedMasterMatrix {
    masterMatrix: AsymmetricTravelMatrix;
    pickupIndexByRequestId: Map<string, number>;
    dropoffIndexByRequestId: Map<string, number>;
    driverIndexByDriverId: Map<string, number>;
}

export const buildIndexedMasterMatrix = (
    allRequests: BasePoolPassengerRequest[],
    drivers: BasePoolDriverContext[] = [],
    options: TravelMatrixBuildOptions = {},
    precomputedMatrix?: AsymmetricTravelMatrix
): IndexedMasterMatrix => {
    const points = [];
    const driverIndexByDriverId = new Map<string, number>();
    const pickupIndexByRequestId = new Map<string, number>();
    const dropoffIndexByRequestId = new Map<string, number>();

    for (const drv of drivers) {
        driverIndexByDriverId.set(drv.driverId, points.length);
        points.push(drv.location);
    }
    for (const req of allRequests) {
        pickupIndexByRequestId.set(req.id, points.length);
        points.push(req.pickup);
        dropoffIndexByRequestId.set(req.id, points.length);
        points.push(req.dropoff);
    }

    const masterMatrix = precomputedMatrix ?? buildDirectedTravelMatrix(points, options);
    return {
        masterMatrix,
        pickupIndexByRequestId,
        dropoffIndexByRequestId,
        driverIndexByDriverId,
    };
};

export const slicePoolSubMatrix = (
    indexed: IndexedMasterMatrix,
    subRequests: BasePoolPassengerRequest[],
    driver: BasePoolDriverContext | null = null
): AsymmetricTravelMatrix => {
    const globalIndices: number[] = [];
    if (driver) {
        const dIdx = indexed.driverIndexByDriverId.get(driver.driverId);
        if (dIdx === undefined) {
            return buildDirectedTravelMatrix(extractPoolStopPoints(subRequests, driver), {
                trafficMultiplier: indexed.masterMatrix.trafficMultiplier,
            });
        }
        globalIndices.push(dIdx);
    }

    for (const req of subRequests) {
        const pIdx = indexed.pickupIndexByRequestId.get(req.id);
        const dIdx = indexed.dropoffIndexByRequestId.get(req.id);
        if (pIdx === undefined || dIdx === undefined) {
            return buildDirectedTravelMatrix(extractPoolStopPoints(subRequests, driver), {
                trafficMultiplier: indexed.masterMatrix.trafficMultiplier,
            });
        }
        globalIndices.push(pIdx, dIdx);
    }

    const m = globalIndices.length;
    const distanceKm: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const durationMinutes: number[][] = Array.from({ length: m }, () =>
        new Array<number>(m).fill(0)
    );
    const subPoints = globalIndices.map((g) => indexed.masterMatrix.points[g]);

    for (let r = 0; r < m; r++) {
        const gr = globalIndices[r];
        for (let c = 0; c < m; c++) {
            if (r === c) continue;
            const gc = globalIndices[c];
            distanceKm[r][c] = indexed.masterMatrix.distanceKm[gr][gc];
            durationMinutes[r][c] = indexed.masterMatrix.durationMinutes[gr][gc];
        }
    }

    return {
        points: subPoints,
        distanceKm,
        durationMinutes,
        source: indexed.masterMatrix.source,
        trafficMultiplier: indexed.masterMatrix.trafficMultiplier,
    };
};

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

/**
 * İki Katmanlı Çok Amaçlı Değerlendirme Modeli (Multi-Objective Pool Quality Score)
 *
 * Katman 1 (Hard Gate): feasibility.isFeasible === false ise skor KESİNLİKLE -Infinity döner.
 * Katman 2 (Soft Objectives): Geçerli bir havuzu 6 ağırlıklı bileşenle [0..100] aralığında puanlar.
 */
export const evaluatePoolQualityScore = (
    instance: PoolProblemInstance,
    feasibility: HardFeasibilityEvaluation,
    pairwiseCompatibilities: PairwiseRouteCompatibility[],
    config: BasePoolEngineConfig
): PoolQualityScoreBreakdown => {
    if (!feasibility.isFeasible) {
        return {
            isValid: false,
            totalScore: -Infinity,
            routeOverlapScore: 0,
            detourCostScore: 0,
            timeCompatibilityScore: 0,
            passengerSavingsScore: 0,
            stopEfficiencyScore: 0,
            driverAccessScore: 0,
            operationalGeneralizedCost: Infinity,
        };
    }

    const k = instance.requests.length;
    const { weights, hardConstraints, admission } = config;

    // Çoklu yolcu havuzunda gerçek paylaşım (en az 1 çiftte eşzamanlı araç paylaşımı + km tasarrufu) zorunluluğu:
    // İki yolcu art arda binip iniyorsa (P_A -> D_A -> P_B -> D_B: sıfır ortak biniş, sıfır km kazancı)
    // bu bir paylaşımlı havuz değil iki ayrı sıralı yolculuktur!
    if (k >= 2) {
        const hasConcurrentSharing = feasibility.steps.some((st) => st.loadAfterStop >= 2) ||
            feasibility.maxLoadObserved >= 2;
        if (
            !hasConcurrentSharing ||
            feasibility.vehicleKmSavingsRatio < admission.minVehicleKmSavingsRatio
        ) {
            return {
                isValid: false,
                totalScore: -Infinity,
                routeOverlapScore: 0,
                detourCostScore: 0,
                timeCompatibilityScore: 0,
                passengerSavingsScore: 0,
                stopEfficiencyScore: 0,
                driverAccessScore: 0,
                operationalGeneralizedCost: Infinity,
            };
        }
    }

    // 1. Rota Örtüşme Kalitesi (%25)
    let routeOverlap01 = 0;
    if (k === 1) {
        routeOverlap01 = 0.35; // Tekil açık havuz başlangıç referansı
    } else if (pairwiseCompatibilities.length > 0) {
        let sumPair = 0;
        let maxNested = 0;
        let maxHarmonic = 0;

        for (const c of pairwiseCompatibilities) {
            if (c.nestedOverlapRatio > maxNested) maxNested = c.nestedOverlapRatio;
            if (c.harmonicOverlapRatio > maxHarmonic) maxHarmonic = c.harmonicOverlapRatio;
            const pairGeo = 0.52 * c.nestedOverlapRatio + 0.48 * c.harmonicOverlapRatio;
            sumPair += pairGeo;
        }

        // Çoklu yolcu havuzunda hiçbir çift anlamlı koridor paylaşmıyorsa reddet (False Positive engeli!)
        if (
            maxNested < admission.minPairwiseNestedOverlap ||
            (maxHarmonic < admission.minPairwiseHarmonicOverlap && maxNested < 0.55)
        ) {
            return {
                isValid: false,
                totalScore: -Infinity,
                routeOverlapScore: 0,
                detourCostScore: 0,
                timeCompatibilityScore: 0,
                passengerSavingsScore: 0,
                stopEfficiencyScore: 0,
                driverAccessScore: 0,
                operationalGeneralizedCost: Infinity,
            };
        }

        routeOverlap01 = clamp01(sumPair / pairwiseCompatibilities.length / 0.82);
    }

    // 2. Toplam Sapma Verimliliği (%25)
    const relRatioNorm =
        feasibility.averageTimeDetourRatio / Math.max(0.05, hardConstraints.maxRelativeDetourRatio);
    const maxMinNorm =
        feasibility.maxExtraMinutesObserved /
        Math.max(1, hardConstraints.maxAbsoluteExtraMinutes);
    const detourCost01 = clamp01(1 - (0.55 * relRatioNorm + 0.45 * maxMinNorm));

    // 3. Zaman Uyumluluğu (%20)
    const waitPenalty01 = clamp01(
        feasibility.totalOnboardWaitingMinutes /
            Math.max(0.5, hardConstraints.maxOnboardStopWaitMinutes)
    );
    const slackHealth01 = clamp01(feasibility.averageSlackMinutes / 16);
    const timeCompatibility01 = clamp01(0.65 * (1 - waitPenalty01) + 0.35 * slackHealth01);

    // 4. Yolcu / Mesafe Tasarrufu (%15)
    const passengerSavings01 =
        k === 1 ? 0.2 : clamp01(feasibility.vehicleKmSavingsRatio / 0.42);

    // 5. Alış ve İniş Durak Verimliliği (%10)
    // Ardışık aynı tip durakların yakınlığı ve zikzak yapmama oranı
    let transitions = 0;
    let compactNeighborStops = 0;
    for (let i = 1; i < feasibility.steps.length; i++) {
        const prev = feasibility.steps[i - 1];
        const curr = feasibility.steps[i];
        if (prev.stop.type !== curr.stop.type) {
            transitions++;
        }
        if (curr.legDistanceKm <= 1.2) {
            compactNeighborStops++;
        }
    }
    const idealTransitions = 1; // Örn: P_A -> P_B -> D_B -> D_A yalnızca 1 geçiş içerir!
    const extraTransitions = Math.max(0, transitions - idealTransitions);
    const transitionSmoothness01 = clamp01(1 - extraTransitions / Math.max(2, k * 1.5));
    const clusterBonus01 =
        feasibility.steps.length > 1
            ? clamp01(compactNeighborStops / (feasibility.steps.length - 1))
            : 1;
    const stopEfficiency01 = clamp01(0.7 * transitionSmoothness01 + 0.3 * clusterBonus01);

    // 6. Sürücü Erişim Maliyeti (%5)
    const driverAccess01 = instance.hasDriverNodeInMatrix
        ? clamp01(1 - feasibility.driverAccessDistanceKm / 7.5)
        : 0.85;

    const routeOverlapScore = Number((routeOverlap01 * 100).toFixed(2));
    const detourCostScore = Number((detourCost01 * 100).toFixed(2));
    const timeCompatibilityScore = Number((timeCompatibility01 * 100).toFixed(2));
    const passengerSavingsScore = Number((passengerSavings01 * 100).toFixed(2));
    const stopEfficiencyScore = Number((stopEfficiency01 * 100).toFixed(2));
    const driverAccessScore = Number((driverAccess01 * 100).toFixed(2));

    const totalScore = Number(
        (
            weights.routeOverlap * routeOverlapScore +
            weights.detourCost * detourCostScore +
            weights.timeCompatibility * timeCompatibilityScore +
            weights.passengerSavings * passengerSavingsScore +
            weights.stopEfficiency * stopEfficiencyScore +
            weights.driverAccess * driverAccessScore
        ).toFixed(2)
    );

    // Minimize edilen operasyonel maliyet: toplam araç km + sapma cezası + araç içi bekleme + durak sabit maliyeti
    const sumExtraMin = feasibility.passengerMetrics.reduce(
        (acc, m) => acc + m.extraDurationMinutes,
        0
    );
    const operationalGeneralizedCost = Number(
        (
            feasibility.totalVehicleDistanceKm +
            0.42 * sumExtraMin +
            0.65 * feasibility.totalOnboardWaitingMinutes +
            0.35 * feasibility.driverAccessDistanceKm
        ).toFixed(3)
    );

    return {
        isValid: true,
        totalScore,
        routeOverlapScore,
        detourCostScore,
        timeCompatibilityScore,
        passengerSavingsScore,
        stopEfficiencyScore,
        driverAccessScore,
        operationalGeneralizedCost,
    };
};

export const computePoolPairwiseCompatibilities = (
    requests: BasePoolPassengerRequest[],
    corridorMap: Map<string, DiscretizedPassengerCorridor>,
    corridorConfig: CorridorCompatibilityConfig
): PairwiseRouteCompatibility[] => {
    const pairs: PairwiseRouteCompatibility[] = [];
    for (let i = 0; i < requests.length; i++) {
        const reqA = requests[i];
        const corA =
            corridorMap.get(reqA.id) ?? discretizePassengerCorridor(reqA, undefined, corridorConfig);
        corridorMap.set(reqA.id, corA);

        for (let j = i + 1; j < requests.length; j++) {
            const reqB = requests[j];
            const corB =
                corridorMap.get(reqB.id) ??
                discretizePassengerCorridor(reqB, undefined, corridorConfig);
            corridorMap.set(reqB.id, corB);

            pairs.push(evaluatePairwiseRouteCompatibility(reqA, corA, reqB, corB, corridorConfig));
        }
    }
    return pairs;
};

/**
 * Sert kısıtları koruyarak 2-Opt, Or-Opt (tek durak taşıma) ve 3-Opt (üçlü blok yeniden bağlama)
 * komşuluklarıyla mevcut geçerli bir havuz sırasını iyileştirir (Local Search Polish).
 */
export const polishPoolOrderWithLocalSearch = (
    initialOrder: number[],
    instance: PoolProblemInstance,
    pairwiseCompatibilities: PairwiseRouteCompatibility[],
    config: BasePoolEngineConfig,
    maxPasses = 8
): { order: number[]; feasibility: HardFeasibilityEvaluation; quality: PoolQualityScoreBreakdown } => {
    let bestOrder = [...initialOrder];
    let bestFeasibility = evaluateHardPDPTWRoute(bestOrder, instance, config.hardConstraints);
    let bestQuality = evaluatePoolQualityScore(
        instance,
        bestFeasibility,
        pairwiseCompatibilities,
        config
    );

    const n = bestOrder.length;
    if (n <= 2) {
        return { order: bestOrder, feasibility: bestFeasibility, quality: bestQuality };
    }

    const isStrictlyBetter = (
        candFeas: HardFeasibilityEvaluation,
        candQual: PoolQualityScoreBreakdown
    ): boolean => {
        if (!candFeas.isFeasible || !candQual.isValid) return false;
        if (!bestQuality.isValid) return true;
        if (candQual.totalScore > bestQuality.totalScore + 0.05) return true;
        if (
            Math.abs(candQual.totalScore - bestQuality.totalScore) <= 0.05 &&
            candQual.operationalGeneralizedCost + 1e-4 < bestQuality.operationalGeneralizedCost
        ) {
            return true;
        }
        return false;
    };

    for (let pass = 0; pass < maxPasses; pass++) {
        let improved = false;

        // 1. 2-Opt alt dizi ters çevirme
        for (let i = 0; i < n - 1; i++) {
            for (let j = i + 1; j < n; j++) {
                const candidate = [
                    ...bestOrder.slice(0, i),
                    ...bestOrder.slice(i, j + 1).reverse(),
                    ...bestOrder.slice(j + 1),
                ];
                const candFeas = evaluateHardPDPTWRoute(
                    candidate,
                    instance,
                    config.hardConstraints
                );
                if (!candFeas.isFeasible) continue;
                const candQual = evaluatePoolQualityScore(
                    instance,
                    candFeas,
                    pairwiseCompatibilities,
                    config
                );
                if (isStrictlyBetter(candFeas, candQual)) {
                    bestOrder = candidate;
                    bestFeasibility = candFeas;
                    bestQuality = candQual;
                    improved = true;
                }
            }
        }

        // 2. Or-Opt-1 (Relocate): tek bir durağı başka pozisyona kaydırma
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                if (i === j) continue;
                const candidate = [...bestOrder];
                const [moved] = candidate.splice(i, 1);
                candidate.splice(j, 0, moved);

                const candFeas = evaluateHardPDPTWRoute(
                    candidate,
                    instance,
                    config.hardConstraints
                );
                if (!candFeas.isFeasible) continue;
                const candQual = evaluatePoolQualityScore(
                    instance,
                    candFeas,
                    pairwiseCompatibilities,
                    config
                );
                if (isStrictlyBetter(candFeas, candQual)) {
                    bestOrder = candidate;
                    bestFeasibility = candFeas;
                    bestQuality = candQual;
                    improved = true;
                }
            }
        }

        // 3. 3-Opt (n <= 8 durak için blok yer değiştirme: [0..i) + [j..k) + [i..j) + [k..n))
        if (n >= 4 && n <= 8) {
            for (let i = 0; i < n - 2; i++) {
                for (let j = i + 1; j < n - 1; j++) {
                    for (let k = j + 1; k <= n; k++) {
                        const candidate = [
                            ...bestOrder.slice(0, i),
                            ...bestOrder.slice(j, k),
                            ...bestOrder.slice(i, j),
                            ...bestOrder.slice(k),
                        ];
                        const candFeas = evaluateHardPDPTWRoute(
                            candidate,
                            instance,
                            config.hardConstraints
                        );
                        if (!candFeas.isFeasible) continue;
                        const candQual = evaluatePoolQualityScore(
                            instance,
                            candFeas,
                            pairwiseCompatibilities,
                            config
                        );
                        if (isStrictlyBetter(candFeas, candQual)) {
                            bestOrder = candidate;
                            bestFeasibility = candFeas;
                            bestQuality = candQual;
                            improved = true;
                        }
                    }
                }
            }
        }

        if (!improved) break;
    }

    return { order: bestOrder, feasibility: bestFeasibility, quality: bestQuality };
};

/**
 * Tek yolculu başlangıç (anchor) havuzu oluşturur.
 */
export const createSingletonPool = (
    poolId: string,
    request: BasePoolPassengerRequest,
    matrix: AsymmetricTravelMatrix,
    driver: BasePoolDriverContext | null = null,
    partialConfig?: Partial<BasePoolEngineConfig>
): EvaluatedPoolCandidate => {
    const config = mergeEngineConfig(partialConfig);
    const instance = createPoolProblemInstance([request], matrix, driver);
    const stopOrder = [0, 1];
    const feasibility = evaluateHardPDPTWRoute(stopOrder, instance, config.hardConstraints);
    const quality = evaluatePoolQualityScore(instance, feasibility, [], config);

    return {
        poolId,
        requests: [request],
        driver,
        stopOrder,
        feasibility,
        quality,
        pairwiseCompatibilities: [],
    };
};

/**
 * GREEDY FEASIBLE PAIR INSERTION — O(n^2)
 * Mevcut bir havuzun durak sırasını bozmadan yeni yolcunun (P_new, D_new) duraklarını
 * olası tüm 0 <= pPos < dPos <= n+1 konumlarına dener, Hard Gate + Local Search uygular.
 */
export const findBestGreedyPairInsertion = (
    existingPool: EvaluatedPoolCandidate,
    newRequest: BasePoolPassengerRequest,
    combinedMatrix: AsymmetricTravelMatrix,
    corridorMap: Map<string, DiscretizedPassengerCorridor>,
    partialConfig?: Partial<BasePoolEngineConfig>,
    enableLocalPolish = true
): EvaluatedPoolCandidate | null => {
    const config = mergeEngineConfig(partialConfig);
    if (existingPool.requests.length >= config.admission.maxRequestsPerPool) {
        return null;
    }
    if (existingPool.requests.some((r) => r.id === newRequest.id)) {
        return null;
    }

    const combinedRequests = [...existingPool.requests, newRequest];
    const pairwiseCompatibilities = computePoolPairwiseCompatibilities(
        combinedRequests,
        corridorMap,
        config.corridor
    );

    // Yeni yolcu mevcut havuzdaki en az bir yolcuyla aday uyumluluğu sağlamalı
    const newRiderPairs = pairwiseCompatibilities.filter(
        (c) => c.requestAId === newRequest.id || c.requestBId === newRequest.id
    );
    if (newRiderPairs.length > 0 && !newRiderPairs.some((c) => c.isCandidateViable)) {
        return null;
    }

    const instance = createPoolProblemInstance(
        combinedRequests,
        combinedMatrix,
        existingPool.driver
    );
    const baseOrder = existingPool.stopOrder;
    const pStopIdx = (combinedRequests.length - 1) * 2;
    const dStopIdx = pStopIdx + 1;
    const baseLen = baseOrder.length;

    let bestOrder: number[] | null = null;
    let bestFeasibility: HardFeasibilityEvaluation | null = null;
    let bestQuality: PoolQualityScoreBreakdown | null = null;

    for (let pPos = 0; pPos <= baseLen; pPos++) {
        const withPickup = [
            ...baseOrder.slice(0, pPos),
            pStopIdx,
            ...baseOrder.slice(pPos),
        ];

        for (let dPos = pPos + 1; dPos <= baseLen + 1; dPos++) {
            const candidateOrder = [
                ...withPickup.slice(0, dPos),
                dStopIdx,
                ...withPickup.slice(dPos),
            ];

            const feas = evaluateHardPDPTWRoute(candidateOrder, instance, config.hardConstraints);
            if (!feas.isFeasible) continue;

            const qual = evaluatePoolQualityScore(
                instance,
                feas,
                pairwiseCompatibilities,
                config
            );
            if (!qual.isValid) continue;

            if (
                !bestQuality ||
                qual.totalScore > bestQuality.totalScore + 0.05 ||
                (Math.abs(qual.totalScore - bestQuality.totalScore) <= 0.05 &&
                    qual.operationalGeneralizedCost < bestQuality.operationalGeneralizedCost)
            ) {
                bestOrder = candidateOrder;
                bestFeasibility = feas;
                bestQuality = qual;
            }
        }
    }

    if (!bestOrder || !bestFeasibility || !bestQuality) {
        return null;
    }

    if (enableLocalPolish) {
        const polished = polishPoolOrderWithLocalSearch(
            bestOrder,
            instance,
            pairwiseCompatibilities,
            config,
            5
        );
        bestOrder = polished.order;
        bestFeasibility = polished.feasibility;
        bestQuality = polished.quality;
    }

    return {
        poolId: existingPool.poolId,
        requests: combinedRequests,
        driver: existingPool.driver,
        stopOrder: bestOrder,
        feasibility: bestFeasibility,
        quality: bestQuality,
        pairwiseCompatibilities,
    };
};

/**
 * Mevcut bir havuzdaki yolcuların marjinal deneyimini bozup bozmadığını denetleyen
 * DİNAMİK KABUL KORUMASI (Dynamic Pool Marginal Admission Guard).
 */
export const tryAdmitRequestToActivePool = (
    existingPool: EvaluatedPoolCandidate,
    newRequest: BasePoolPassengerRequest,
    combinedMatrix: AsymmetricTravelMatrix,
    corridorMap: Map<string, DiscretizedPassengerCorridor>,
    partialConfig?: Partial<BasePoolEngineConfig>
): DynamicAdmissionDecision => {
    const config = mergeEngineConfig(partialConfig);
    const candidatePool = findBestGreedyPairInsertion(
        existingPool,
        newRequest,
        combinedMatrix,
        corridorMap,
        config,
        true
    );

    if (!candidatePool || !candidatePool.feasibility.isFeasible || !candidatePool.quality.isValid) {
        return {
            accepted: false,
            rejectionReason:
                'Sert kısıtlar (zaman penceresi, kapasite, bireysel sapma) veya minimum rota ortaklığı sağlanamadı.',
            beforePool: existingPool,
            marginalExtraMinutesByExistingRider: {},
            aggregateMarginalExtraMinutes: 0,
        };
    }

    const beforeExtraById = new Map<string, number>();
    for (const pm of existingPool.feasibility.passengerMetrics) {
        beforeExtraById.set(pm.requestId, pm.extraDurationMinutes);
    }

    const marginalExtraByRider: Record<string, number> = {};
    let aggregateMarginalExtra = 0;

    for (const existingReq of existingPool.requests) {
        const prevExtra = beforeExtraById.get(existingReq.id) ?? 0;
        const afterMetric = candidatePool.feasibility.passengerMetrics.find(
            (m) => m.requestId === existingReq.id
        );
        const newExtra = afterMetric?.extraDurationMinutes ?? prevExtra;
        const deltaExtra = Number(Math.max(0, newExtra - prevExtra).toFixed(2));
        marginalExtraByRider[existingReq.id] = deltaExtra;
        aggregateMarginalExtra += deltaExtra;

        if (deltaExtra > config.admission.maxMarginalExtraMinutesPerExistingRider + 1e-4) {
            return {
                accepted: false,
                rejectionReason: `Mevcut yolcu (${existingReq.passengerName}) deneyimi aşırı kötüleşiyor (+${deltaExtra} dk ek gecikme > +${config.admission.maxMarginalExtraMinutesPerExistingRider} dk sınır).`,
                beforePool: existingPool,
                afterPool: candidatePool,
                marginalExtraMinutesByExistingRider: marginalExtraByRider,
                aggregateMarginalExtraMinutes: Number(aggregateMarginalExtra.toFixed(2)),
            };
        }
    }

    aggregateMarginalExtra = Number(aggregateMarginalExtra.toFixed(2));
    if (aggregateMarginalExtra > config.admission.maxAggregateMarginalExtraMinutes + 1e-4) {
        return {
            accepted: false,
            rejectionReason: `Mevcut havuz toplam ek gecikme artışı (+${aggregateMarginalExtra} dk) izin verilen tavanı (+${config.admission.maxAggregateMarginalExtraMinutes} dk) aşıyor.`,
            beforePool: existingPool,
            afterPool: candidatePool,
            marginalExtraMinutesByExistingRider: marginalExtraByRider,
            aggregateMarginalExtraMinutes: aggregateMarginalExtra,
        };
    }

    return {
        accepted: true,
        beforePool: existingPool,
        afterPool: candidatePool,
        marginalExtraMinutesByExistingRider: marginalExtraByRider,
        aggregateMarginalExtraMinutes: aggregateMarginalExtra,
    };
};

/**
 * Verilen küçük bir yolcu kümesi (1..4 yolcu) için sıfırdan en iyi geçerli havuz dizilimini üretir.
 * k <= 3 (en fazla 6 durak = 90 öncelik-geçerli permütasyon) için %100 kesin (exact) global optimumu
 * < 0.25 ms sürede bulur; k >= 4 için çoklu başlangıçlı artımlı ekleme + yerel arama çalıştırır.
 */
export const solveOptimalSinglePoolOrder = (
    poolId: string,
    requests: BasePoolPassengerRequest[],
    indexedMatrix: IndexedMasterMatrix,
    corridorMap: Map<string, DiscretizedPassengerCorridor>,
    driver: BasePoolDriverContext | null = null,
    partialConfig?: Partial<BasePoolEngineConfig>
): EvaluatedPoolCandidate | null => {
    const config = mergeEngineConfig(partialConfig);
    if (requests.length === 0) return null;

    const subMat = slicePoolSubMatrix(indexedMatrix, requests, driver);
    if (requests.length === 1) {
        const single = createSingletonPool(poolId, requests[0], subMat, driver, config);
        return single.feasibility.isFeasible ? single : null;
    }

    const pairwiseCompatibilities = computePoolPairwiseCompatibilities(
        requests,
        corridorMap,
        config.corridor
    );
    const instance = createPoolProblemInstance(requests, subMat, driver);
    const k = requests.length;
    const n = instance.stops.length;

    if (k <= 3) {
        const picked = new Uint8Array(k);
        const visited = new Uint8Array(n);
        const workingOrder = new Array<number>(n);
        let bestOrder: number[] | null = null;
        let bestFeas: HardFeasibilityEvaluation | null = null;
        let bestQual: PoolQualityScoreBreakdown | null = null;

        const dfs = (depth: number, load: number) => {
            if (depth === n) {
                const feas = evaluateHardPDPTWRoute(
                    workingOrder,
                    instance,
                    config.hardConstraints
                );
                if (!feas.isFeasible) return;
                const qual = evaluatePoolQualityScore(
                    instance,
                    feas,
                    pairwiseCompatibilities,
                    config
                );
                if (!qual.isValid) return;

                if (
                    !bestQual ||
                    qual.totalScore > bestQual.totalScore + 0.05 ||
                    (Math.abs(qual.totalScore - bestQual.totalScore) <= 0.05 &&
                        qual.operationalGeneralizedCost < bestQual.operationalGeneralizedCost)
                ) {
                    bestOrder = [...workingOrder];
                    bestFeas = feas;
                    bestQual = qual;
                }
                return;
            }

            for (let s = 0; s < n; s++) {
                if (visited[s]) continue;
                const stop = instance.stops[s];
                if (stop.type === 'pickup') {
                    if (load + stop.deltaLoad > config.hardConstraints.vehicleCapacity) continue;
                    visited[s] = 1;
                    picked[stop.requestIndex] = 1;
                    workingOrder[depth] = s;
                    dfs(depth + 1, load + stop.deltaLoad);
                    picked[stop.requestIndex] = 0;
                    visited[s] = 0;
                } else if (picked[stop.requestIndex]) {
                    visited[s] = 1;
                    workingOrder[depth] = s;
                    dfs(depth + 1, load + stop.deltaLoad);
                    visited[s] = 0;
                }
            }
        };

        dfs(0, driver?.initialOnboardSeats ?? 0);
        if (!bestOrder || !bestFeas || !bestQual) return null;

        return {
            poolId,
            requests,
            driver,
            stopOrder: bestOrder,
            feasibility: bestFeas,
            quality: bestQual,
            pairwiseCompatibilities,
        };
    }

    // k >= 4 için en uzun koridorlu yolcuyu çapa alıp artımlı yerleştirme
    const sorted = [...requests].sort((a, b) => {
        const corA = corridorMap.get(a.id)?.totalLengthKm ?? 1;
        const corB = corridorMap.get(b.id)?.totalLengthKm ?? 1;
        return corB - corA;
    });

    let currentPool = createSingletonPool(
        poolId,
        sorted[0],
        slicePoolSubMatrix(indexedMatrix, [sorted[0]], driver),
        driver,
        config
    );
    if (!currentPool.feasibility.isFeasible) return null;

    for (let i = 1; i < sorted.length; i++) {
        const nextReq = sorted[i];
        const nextSubMat = slicePoolSubMatrix(
            indexedMatrix,
            [...currentPool.requests, nextReq],
            driver
        );
        const inserted = findBestGreedyPairInsertion(
            currentPool,
            nextReq,
            nextSubMat,
            corridorMap,
            config,
            true
        );
        if (!inserted) return null;
        currentPool = inserted;
    }

    return currentPool;
};

/**
 * OLAY GÜDÜMLÜ DİNAMİK HAVUZ YENİDEN OPTİMİZASYONU (Event-Driven Dynamic Pool Re-Optimization)
 *
 * Ham GPS sinyallerinde değil; yalnızca anlamlı olaylarda tetiklenir:
 *  - NEW_REQUEST_JOIN: Marjinal deneyim korumasıyla yeni yolcu ekleme
 *  - PASSENGER_CANCELLED: Ayrılan yolcunun duraklarını çıkarıp kalan rotayı anında kısaltma
 *  - TRAFFIC_DELAY_CHANGED: Yeni trafik katsayısıyla SLA denetimi, gerekirse durak yeniden sıralama veya son eklenen uyumsuz talebi ayırma
 *  - DRIVER_CONTEXT_CHANGED: Sürücü konumu/kapasitesi değiştiğinde rotayı yeniden doğrulama
 */
export const reoptimizePoolOnDynamicEvent = (
    currentPool: EvaluatedPoolCandidate,
    event: PoolReoptimizationEvent,
    corridorMap: Map<string, DiscretizedPassengerCorridor>,
    currentPoolMatrix?: AsymmetricTravelMatrix,
    partialConfig?: Partial<BasePoolEngineConfig>
): PoolReoptimizationResult => {
    const config = mergeEngineConfig(partialConfig);
    const baseMatrix =
        currentPoolMatrix ??
        buildDirectedTravelMatrix(
            extractPoolStopPoints(currentPool.requests, currentPool.driver),
            config.matrixOptions
        );

    if (event.type === 'NEW_REQUEST_JOIN') {
        if (!event.newRequest) {
            return {
                eventType: event.type,
                acceptedChange: false,
                reason: 'Eklenecek yeni yolcu talebi belirtilmedi.',
                updatedPool: currentPool,
                displacedRequestIds: [],
            };
        }

        const combinedMatrix = buildDirectedTravelMatrix(
            extractPoolStopPoints([...currentPool.requests, event.newRequest], currentPool.driver),
            {
                ...config.matrixOptions,
                trafficMultiplier: baseMatrix.trafficMultiplier,
            }
        );

        const decision = tryAdmitRequestToActivePool(
            currentPool,
            event.newRequest,
            combinedMatrix,
            corridorMap,
            config
        );

        return {
            eventType: event.type,
            acceptedChange: decision.accepted,
            reason: decision.accepted
                ? `${event.newRequest.passengerName} havuza kabul edildi (toplam marjinal ek süre: +${decision.aggregateMarginalExtraMinutes} dk).`
                : decision.rejectionReason ?? 'Yeni yolcu havuz kalitesini düşürdüğü için reddedildi.',
            updatedPool: decision.accepted && decision.afterPool ? decision.afterPool : currentPool,
            displacedRequestIds: decision.accepted ? [] : [event.newRequest.id],
        };
    }

    if (event.type === 'PASSENGER_CANCELLED') {
        const remaining = currentPool.requests.filter((r) => r.id !== event.cancelledRequestId);
        if (remaining.length === 0) {
            return {
                eventType: event.type,
                acceptedChange: true,
                reason: 'Son yolcu iptal etti; havuz kapatıldı.',
                updatedPool: null,
                displacedRequestIds: [],
            };
        }

        const indexed = buildIndexedMasterMatrix(
            remaining,
            currentPool.driver ? [currentPool.driver] : [],
            {
                ...config.matrixOptions,
                trafficMultiplier: baseMatrix.trafficMultiplier,
            }
        );

        const rebuilt = solveOptimalSinglePoolOrder(
            currentPool.poolId,
            remaining,
            indexed,
            corridorMap,
            currentPool.driver,
            config
        );

        return {
            eventType: event.type,
            acceptedChange: rebuilt !== null,
            reason: rebuilt
                ? `İptal sonrası havuz yeniden optimize edildi: yeni mesafe ${rebuilt.feasibility.totalVehicleDistanceKm} km.`
                : 'Kalan yolcular tek başına yeniden planlandı.',
            updatedPool: rebuilt,
            displacedRequestIds: [],
        };
    }

    if (event.type === 'TRAFFIC_DELAY_CHANGED') {
        const newMult = Math.max(0.5, event.newTrafficMultiplier ?? 1.35);
        const slowedMatrix = applyTrafficMultiplierToMatrix(baseMatrix, newMult);
        const instance = createPoolProblemInstance(
            currentPool.requests,
            slowedMatrix,
            currentPool.driver
        );

        // 1. Önce mevcut veya yerel-iyileştirilmiş sıra yeni trafikte hâlâ %100 SLA uyumlu mu bak
        const polished = polishPoolOrderWithLocalSearch(
            currentPool.stopOrder,
            instance,
            currentPool.pairwiseCompatibilities,
            config,
            8
        );

        if (polished.feasibility.isFeasible && polished.quality.isValid) {
            return {
                eventType: event.type,
                acceptedChange: true,
                reason: `Trafik artışı (${newMult}x) sonrası durak sırası SLA ihlali olmadan yeniden dengelendi.`,
                updatedPool: {
                    ...currentPool,
                    stopOrder: polished.order,
                    feasibility: polished.feasibility,
                    quality: polished.quality,
                },
                displacedRequestIds: [],
            };
        }

        // 2. Yoğun trafik mevcut çoklu havuzda SLA aşımı yaratıyorsa en fazla sapma üreten yolcuyu ayırıp ayrı araca yönlendir
        if (currentPool.requests.length >= 2) {
            const indexedSlow = buildIndexedMasterMatrix(
                currentPool.requests,
                currentPool.driver ? [currentPool.driver] : [],
                {
                    ...config.matrixOptions,
                    trafficMultiplier: newMult,
                }
            );

            let bestReducedPool: EvaluatedPoolCandidate | null = null;
            let bestDisplacedId = '';

            for (let dropIdx = currentPool.requests.length - 1; dropIdx >= 0; dropIdx--) {
                const subset = currentPool.requests.filter((_, idx) => idx !== dropIdx);
                const candidate = solveOptimalSinglePoolOrder(
                    currentPool.poolId,
                    subset,
                    indexedSlow,
                    corridorMap,
                    currentPool.driver,
                    config
                );
                if (
                    candidate &&
                    candidate.feasibility.isFeasible &&
                    (!bestReducedPool ||
                        candidate.quality.totalScore > bestReducedPool.quality.totalScore)
                ) {
                    bestReducedPool = candidate;
                    bestDisplacedId = currentPool.requests[dropIdx].id;
                }
            }

            if (bestReducedPool) {
                return {
                    eventType: event.type,
                    acceptedChange: true,
                    reason: `Yoğun trafik (${newMult}x) SLA koruması: ${bestDisplacedId} talebi gecikmeyi önlemek için ayrı havuza aktarıldı.`,
                    updatedPool: bestReducedPool,
                    displacedRequestIds: [bestDisplacedId],
                };
            }
        }

        return {
            eventType: event.type,
            acceptedChange: false,
            reason: `Ağır trafik (${newMult}x) altında zaman penceresi aşıldı.`,
            updatedPool: currentPool,
            displacedRequestIds: [],
        };
    }

    // DRIVER_CONTEXT_CHANGED
    const nextDriver = event.updatedDriver !== undefined ? event.updatedDriver : currentPool.driver;
    const indexed = buildIndexedMasterMatrix(
        currentPool.requests,
        nextDriver ? [nextDriver] : [],
        {
            ...config.matrixOptions,
            trafficMultiplier: baseMatrix.trafficMultiplier,
        }
    );
    const reEvaluated = solveOptimalSinglePoolOrder(
        currentPool.poolId,
        currentPool.requests,
        indexed,
        corridorMap,
        nextDriver,
        config
    );

    return {
        eventType: event.type,
        acceptedChange: reEvaluated !== null,
        reason: reEvaluated
            ? 'Sürücü güncellemesi sonrası havuz rotası doğrulandı.'
            : 'Yeni sürücü kısıtları mevcut havuz SLA penceresiyle uyuşmadı.',
        updatedPool: reEvaluated ?? currentPool,
        displacedRequestIds: [],
    };
};

export interface BatchPoolMatchingOutput {
    algorithmId: 'EnhancedGreedy' | 'GreedyRegret2' | 'GreedyRegretALNS';
    pools: EvaluatedPoolCandidate[];
    sharedPools: EvaluatedPoolCandidate[];
    soloFallbackPools: EvaluatedPoolCandidate[];
    infeasibleRequestIds: string[];
    totalVehicleDistanceKm: number;
    totalSoloBaselineDistanceKm: number;
    executionTimeMs: number;
}

const nowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

/**
 * 1) ENHANCED GREEDY INSERTION (Sıralı en iyi geçerli havuza ekleme)
 */
export const solveBatchPoolsEnhancedGreedy = (
    requests: BasePoolPassengerRequest[],
    partialConfig?: Partial<BasePoolEngineConfig>,
    precomputedIndexed?: IndexedMasterMatrix,
    precomputedCorridors?: Map<string, DiscretizedPassengerCorridor>
): BatchPoolMatchingOutput => {
    const t0 = nowMs();
    const config = mergeEngineConfig(partialConfig);
    const indexed =
        precomputedIndexed ??
        buildIndexedMasterMatrix(requests, [], config.matrixOptions);
    const corridorMap = precomputedCorridors ?? new Map<string, DiscretizedPassengerCorridor>();

    for (const r of requests) {
        if (!corridorMap.has(r.id)) {
            corridorMap.set(r.id, discretizePassengerCorridor(r, undefined, config.corridor));
        }
    }

    // Erken kalkış penceresine göre kronolojik sıralama
    const orderedReqs = [...requests].sort(
        (a, b) => a.pickup.earliestMinute - b.pickup.earliestMinute
    );

    const activePools: EvaluatedPoolCandidate[] = [];
    const infeasibleRequestIds: string[] = [];

    for (const req of orderedReqs) {
        const singleMat = slicePoolSubMatrix(indexed, [req], null);
        const soloCandidate = createSingletonPool(
            `pool_${activePools.length + 1}`,
            req,
            singleMat,
            null,
            config
        );

        if (!soloCandidate.feasibility.isFeasible) {
            infeasibleRequestIds.push(req.id);
            continue;
        }

        let bestPoolIdx = -1;
        let bestUpdatedPool: EvaluatedPoolCandidate | null = null;
        let bestMarginalSavingKm = 0.25; // En az 250m net sistem km tasarrufu şartı

        for (let pIdx = 0; pIdx < activePools.length; pIdx++) {
            const pool = activePools[pIdx];
            const subMat = slicePoolSubMatrix(indexed, [...pool.requests, req], pool.driver);
            const decision = tryAdmitRequestToActivePool(pool, req, subMat, corridorMap, config);
            if (!decision.accepted || !decision.afterPool) continue;

            const separateKm =
                pool.feasibility.totalVehicleDistanceKm +
                soloCandidate.feasibility.totalVehicleDistanceKm;
            const mergedKm = decision.afterPool.feasibility.totalVehicleDistanceKm;
            const netSavedKm = separateKm - mergedKm;

            if (netSavedKm > bestMarginalSavingKm) {
                bestMarginalSavingKm = netSavedKm;
                bestPoolIdx = pIdx;
                bestUpdatedPool = decision.afterPool;
            }
        }

        if (bestPoolIdx !== -1 && bestUpdatedPool) {
            activePools[bestPoolIdx] = bestUpdatedPool;
        } else {
            activePools.push(soloCandidate);
        }
    }

    return summarizeBatchOutput('EnhancedGreedy', activePools, infeasibleRequestIds, nowMs() - t0);
};

/**
 * 2) GREEDY + REGRET-2 / REGRET-3 INSERTION
 * Her adımda en iyi havuz seçeneği ile 2./3. en iyi seçeneği arasındaki fırsat kaybı (Regret)
 * en yüksek olan zor yolcuyu önceliklendirerek yerel açgözlü tuzakları önler.
 */
export const solveBatchPoolsRegretInsertion = (
    requests: BasePoolPassengerRequest[],
    partialConfig?: Partial<BasePoolEngineConfig>,
    precomputedIndexed?: IndexedMasterMatrix,
    precomputedCorridors?: Map<string, DiscretizedPassengerCorridor>
): BatchPoolMatchingOutput => {
    const t0 = nowMs();
    const config = mergeEngineConfig(partialConfig);
    const indexed =
        precomputedIndexed ??
        buildIndexedMasterMatrix(requests, [], config.matrixOptions);
    const corridorMap = precomputedCorridors ?? new Map<string, DiscretizedPassengerCorridor>();

    for (const r of requests) {
        if (!corridorMap.has(r.id)) {
            corridorMap.set(r.id, discretizePassengerCorridor(r, undefined, config.corridor));
        }
    }

    const soloPoolById = new Map<string, EvaluatedPoolCandidate>();
    const unassigned: BasePoolPassengerRequest[] = [];
    const infeasibleRequestIds: string[] = [];

    requests.forEach((req, idx) => {
        const singleMat = slicePoolSubMatrix(indexed, [req], null);
        const solo = createSingletonPool(`pool_${idx + 1}`, req, singleMat, null, config);
        if (solo.feasibility.isFeasible) {
            soloPoolById.set(req.id, solo);
            unassigned.push(req);
        } else {
            infeasibleRequestIds.push(req.id);
        }
    });

    const activePools: EvaluatedPoolCandidate[] = [];
    const VEHICLE_FIXED_DISPATCH_KM = 1.85;

    // 1. Farklı (birbiriyle örtüşmeyen) ana koridorlardan bağımsız başlangıç çapaları (parallel corridor seeds) seç
    // Böylece paralel Regret-2 gerçek anlamda birden fazla aktif havuz seçeneğini kıyaslayabilir.
    const sortedForAnchors = [...unassigned].sort((a, b) => {
        const kmA = soloPoolById.get(a.id)!.feasibility.totalVehicleDistanceKm;
        const kmB = soloPoolById.get(b.id)!.feasibility.totalVehicleDistanceKm;
        return kmB - kmA;
    });

    const anchorIds = new Set<string>();
    for (const cand of sortedForAnchors) {
        const corCand = corridorMap.get(cand.id)!;
        let overlapsWithExistingAnchor = false;
        for (const existingPool of activePools) {
            const anchorReq = existingPool.requests[0];
            const corAnchor = corridorMap.get(anchorReq.id)!;
            const compat = evaluatePairwiseRouteCompatibility(
                anchorReq,
                corAnchor,
                cand,
                corCand,
                config.corridor
            );
            if (compat.isCandidateViable && compat.nestedOverlapRatio >= 0.18) {
                overlapsWithExistingAnchor = true;
                break;
            }
        }
        if (!overlapsWithExistingAnchor) {
            activePools.push({
                ...soloPoolById.get(cand.id)!,
                poolId: `pool_${activePools.length + 1}`,
            });
            anchorIds.add(cand.id);
        }
    }

    for (let i = unassigned.length - 1; i >= 0; i--) {
        if (anchorIds.has(unassigned[i].id)) {
            unassigned.splice(i, 1);
        }
    }

    // 2. Paralel Regret-2 / Regret-3 Yerleştirme Döngüsü (atanmamış diğer yolcularla yeni çift kurma seçeneği dahil!)
    while (unassigned.length > 0) {
        interface RegretOption {
            kind: 'join_active' | 'pair_unassigned' | 'open_solo';
            poolIdx: number;
            partnerUnassignedIdx?: number;
            updatedPool: EvaluatedPoolCandidate;
            marginalFleetKmCost: number;
        }

        let chosenUnassignedIdx = -1;
        let chosenBestOption: RegretOption | null = null;
        let highestRegretPriority = -Infinity;

        for (let uIdx = 0; uIdx < unassigned.length; uIdx++) {
            const req = unassigned[uIdx];
            const soloPool = soloPoolById.get(req.id)!;
            const soloKm = soloPool.feasibility.totalVehicleDistanceKm;

            const options: RegretOption[] = [
                {
                    kind: 'open_solo',
                    poolIdx: -1,
                    updatedPool: {
                        ...soloPool,
                        poolId: `pool_${activePools.length + 1}`,
                    },
                    marginalFleetKmCost: VEHICLE_FIXED_DISPATCH_KM + soloKm,
                },
            ];

            // A) Mevcut aktif havuzlara katılma seçenekleri
            for (let pIdx = 0; pIdx < activePools.length; pIdx++) {
                const pool = activePools[pIdx];
                const subMat = slicePoolSubMatrix(indexed, [...pool.requests, req], pool.driver);
                const decision = tryAdmitRequestToActivePool(
                    pool,
                    req,
                    subMat,
                    corridorMap,
                    config
                );
                if (!decision.accepted || !decision.afterPool) continue;

                const deltaKm =
                    decision.afterPool.feasibility.totalVehicleDistanceKm -
                    pool.feasibility.totalVehicleDistanceKm;
                if (soloKm - deltaKm <= 0.25) continue;

                options.push({
                    kind: 'join_active',
                    poolIdx: pIdx,
                    updatedPool: decision.afterPool,
                    marginalFleetKmCost: deltaKm,
                });
            }

            // B) Henüz atanmamış başka bir yolcuyla yeni bir 2'li paylaşımlı havuz kurma seçenekleri
            // (Açgözlü ilk-gelen-alır tuzağını tam olarak bu paralel çift bakışı kırar!)
            for (let partnerIdx = 0; partnerIdx < unassigned.length; partnerIdx++) {
                if (partnerIdx === uIdx) continue;
                const partner = unassigned[partnerIdx];
                const corReq = corridorMap.get(req.id)!;
                const corPartner = corridorMap.get(partner.id)!;
                const compat = evaluatePairwiseRouteCompatibility(
                    req,
                    corReq,
                    partner,
                    corPartner,
                    config.corridor
                );
                if (!compat.isCandidateViable || compat.nestedOverlapRatio < config.admission.minPairwiseNestedOverlap) {
                    continue;
                }

                const pairPool = solveOptimalSinglePoolOrder(
                    `pool_${activePools.length + 1}`,
                    [req, partner],
                    indexed,
                    corridorMap,
                    null,
                    config
                );
                if (!pairPool || !pairPool.feasibility.isFeasible || !pairPool.quality.isValid) {
                    continue;
                }

                const partnerSoloKm =
                    soloPoolById.get(partner.id)!.feasibility.totalVehicleDistanceKm;
                if (soloKm + partnerSoloKm - pairPool.feasibility.totalVehicleDistanceKm <= 0.3) {
                    continue;
                }

                // İki kişi için 1 araç açıldığından bu yolcuya düşen marjinal filo maliyeti:
                const marginalShareKm =
                    pairPool.feasibility.totalVehicleDistanceKm -
                    partnerSoloKm +
                    0.5 * VEHICLE_FIXED_DISPATCH_KM;

                options.push({
                    kind: 'pair_unassigned',
                    poolIdx: -1,
                    partnerUnassignedIdx: partnerIdx,
                    updatedPool: pairPool,
                    marginalFleetKmCost: marginalShareKm,
                });
            }

            options.sort((a, b) => a.marginalFleetKmCost - b.marginalFleetKmCost);
            const best = options[0];
            const second = options[1] ?? best;
            const third = options[2] ?? second;

            const regret =
                second.marginalFleetKmCost -
                best.marginalFleetKmCost +
                0.45 * (third.marginalFleetKmCost - best.marginalFleetKmCost);

            const matchableBonus = best.kind !== 'open_solo' ? 1000 : 0;
            // Dar zaman pencereli sıkışık taleplere eşitlik bozucu öncelik
            const windowWidth = Math.max(1, req.dropoff.latestMinute - req.pickup.earliestMinute);
            const urgencyBonus = 18 / windowWidth;
            const priority = matchableBonus + regret + urgencyBonus - best.marginalFleetKmCost * 0.08;

            if (priority > highestRegretPriority) {
                highestRegretPriority = priority;
                chosenUnassignedIdx = uIdx;
                chosenBestOption = best;
            }
        }

        if (chosenUnassignedIdx === -1 || !chosenBestOption) {
            break;
        }

        if (
            chosenBestOption.kind === 'pair_unassigned' &&
            chosenBestOption.partnerUnassignedIdx !== undefined
        ) {
            const hi = Math.max(chosenUnassignedIdx, chosenBestOption.partnerUnassignedIdx);
            const lo = Math.min(chosenUnassignedIdx, chosenBestOption.partnerUnassignedIdx);
            unassigned.splice(hi, 1);
            unassigned.splice(lo, 1);
            activePools.push({
                ...chosenBestOption.updatedPool,
                poolId: `pool_${activePools.length + 1}`,
            });
        } else {
            unassigned.splice(chosenUnassignedIdx, 1);
            if (chosenBestOption.kind === 'open_solo') {
                activePools.push({
                    ...chosenBestOption.updatedPool,
                    poolId: `pool_${activePools.length + 1}`,
                });
            } else {
                activePools[chosenBestOption.poolIdx] = chosenBestOption.updatedPool;
            }
        }
    }

    return summarizeBatchOutput('GreedyRegret2', activePools, infeasibleRequestIds, nowMs() - t0);
};

export const summarizeBatchOutput = (
    algorithmId: BatchPoolMatchingOutput['algorithmId'],
    pools: EvaluatedPoolCandidate[],
    infeasibleRequestIds: string[],
    executionTimeMs: number
): BatchPoolMatchingOutput => {
    const sharedPools = pools.filter((p) => p.requests.length >= 2);
    const soloFallbackPools = pools.filter((p) => p.requests.length === 1);

    let totalVehicleDistanceKm = 0;
    let totalSoloBaselineDistanceKm = 0;

    for (const p of pools) {
        totalVehicleDistanceKm += p.feasibility.totalVehicleDistanceKm;
        totalSoloBaselineDistanceKm += p.feasibility.totalSumOfSoloDistanceKm;
    }

    return {
        algorithmId,
        pools,
        sharedPools,
        soloFallbackPools,
        infeasibleRequestIds,
        totalVehicleDistanceKm: Number(totalVehicleDistanceKm.toFixed(3)),
        totalSoloBaselineDistanceKm: Number(totalSoloBaselineDistanceKm.toFixed(3)),
        executionTimeMs: Number(executionTimeMs.toFixed(2)),
    };
};
