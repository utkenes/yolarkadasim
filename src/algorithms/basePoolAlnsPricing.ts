import {
    BasePoolDriverContext,
    BasePoolPassengerRequest,
    createPoolProblemInstance,
    DEFAULT_HARD_CONSTRAINT_CONFIG,
    evaluateHardPDPTWRoute,
    HardConstraintConfig,
    HardFeasibilityEvaluation,
} from './basePoolFeasibility';
import {
    BasePoolEngineConfig,
    BatchPoolMatchingOutput,
    buildIndexedMasterMatrix,
    createSingletonPool,
    EvaluatedPoolCandidate,
    IndexedMasterMatrix,
    mergeEngineConfig,
    slicePoolSubMatrix,
    solveBatchPoolsRegretInsertion,
    solveOptimalSinglePoolOrder,
    summarizeBatchOutput,
    tryAdmitRequestToActivePool,
} from './basePoolEngineV2';
import {
    DiscretizedPassengerCorridor,
    discretizePassengerCorridor,
} from './corridorCompatibility';
import { haversineDistanceKm } from './geoGraph';
import { AsymmetricTravelMatrix } from './travelMatrix';

const createSeededRng = (seed: number): (() => number) => {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

const nowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

export interface AlnsHyperParameters {
    iterations: number;
    seed: number;
    /** Ayrı bir araç çıkarmanın sistem sabit eşdeğer maliyeti (km eşdeğeri) */
    vehicleDispatchFixedCostKm: number;
}

export const DEFAULT_ALNS_PARAMS: AlnsHyperParameters = {
    iterations: 42,
    seed: 20270101,
    vehicleDispatchFixedCostKm: 1.85,
};

const evaluateFleetObjectiveCost = (
    pools: EvaluatedPoolCandidate[],
    vehicleFixedCostKm: number
): number => {
    let total = 0;
    for (const p of pools) {
        if (!p.feasibility.isFeasible || !p.quality.isValid) return Infinity;
        total += vehicleFixedCostKm + p.quality.operationalGeneralizedCost;
    }
    return total;
};

const clonePools = (pools: EvaluatedPoolCandidate[]): EvaluatedPoolCandidate[] =>
    pools.map((p) => ({
        ...p,
        requests: [...p.requests],
        stopOrder: [...p.stopOrder],
    }));

const rouletteSelect = (weights: number[], rng: () => number): number => {
    const sum = weights.reduce((a, b) => a + b, 0);
    let r = rng() * sum;
    for (let i = 0; i < weights.length; i++) {
        r -= weights[i];
        if (r <= 0) return i;
    }
    return weights.length - 1;
};

/**
 * 3) GREEDY + REGRET-2 + ALNS (Adaptive Large Neighborhood Search — Ropke & Pisinger)
 *
 * Başlangıç çözümünü Regret-2 ile kurar, ardından adaptif ağırlıklı 3 Yıkım (Destroy:
 * Worst-Detour, Shaw-Relatedness, Random) ve 2 Onarım (Repair: Regret-2, Tightest-Window Greedy)
 * operatörüyle havuzlar arası yolcu atamasını ve durak sıralamasını global ölçekte iyileştirir.
 */
export const solveBatchPoolsALNS = (
    requests: BasePoolPassengerRequest[],
    partialConfig?: Partial<BasePoolEngineConfig>,
    partialAlns?: Partial<AlnsHyperParameters>,
    precomputedIndexed?: IndexedMasterMatrix,
    precomputedCorridors?: Map<string, DiscretizedPassengerCorridor>
): BatchPoolMatchingOutput => {
    const t0 = nowMs();
    const config = mergeEngineConfig(partialConfig);
    const alns: AlnsHyperParameters = { ...DEFAULT_ALNS_PARAMS, ...(partialAlns ?? {}) };
    const rng = createSeededRng(alns.seed);

    const indexed =
        precomputedIndexed ??
        buildIndexedMasterMatrix(requests, [], config.matrixOptions);
    const corridorMap = precomputedCorridors ?? new Map<string, DiscretizedPassengerCorridor>();

    for (const r of requests) {
        if (!corridorMap.has(r.id)) {
            corridorMap.set(r.id, discretizePassengerCorridor(r, undefined, config.corridor));
        }
    }

    // 1. Başlangıç Çözümü: Regret-2 Insertion
    const initial = solveBatchPoolsRegretInsertion(requests, config, indexed, corridorMap);
    if (initial.pools.length <= 1 || requests.length <= 2) {
        return {
            ...initial,
            algorithmId: 'GreedyRegretALNS',
            executionTimeMs: Number((nowMs() - t0).toFixed(2)),
        };
    }

    const soloCache = new Map<string, EvaluatedPoolCandidate>();
    for (const req of requests) {
        if (initial.infeasibleRequestIds.includes(req.id)) continue;
        const singleMat = slicePoolSubMatrix(indexed, [req], null);
        soloCache.set(req.id, createSingletonPool(`solo_${req.id}`, req, singleMat, null, config));
    }

    let currentPools = clonePools(initial.pools);
    let currentCost = evaluateFleetObjectiveCost(currentPools, alns.vehicleDispatchFixedCostKm);
    let bestPools = clonePools(currentPools);
    let bestCost = currentCost;

    // Destroy operatörleri: [0: Shaw Relatedness, 1: Worst Detour/Solo, 2: Random]
    const destroyWeights = [1.4, 1.3, 1.0];
    // Repair operatörleri: [0: Regret-2 Repair, 1: Tight-Window Best-Savings Repair]
    const repairWeights = [1.5, 1.1];

    let temperature = Math.max(0.8, currentCost * 0.06);
    const cooling = 0.92;
    const feasibleReqCount = requests.length - initial.infeasibleRequestIds.length;

    for (let iter = 0; iter < alns.iterations; iter++) {
        if (feasibleReqCount < 3) break;

        const destroyCount = Math.min(
            4,
            Math.max(2, Math.round(feasibleReqCount * (0.22 + rng() * 0.14)))
        );
        const dOp = rouletteSelect(destroyWeights, rng);
        const rOp = rouletteSelect(repairWeights, rng);

        // Mevcut havuzlardaki tüm aktif yolcuları düzleştir
        const activeEntries: { req: BasePoolPassengerRequest; detourMin: number; isSolo: boolean }[] = [];
        for (const p of currentPools) {
            const isSolo = p.requests.length === 1;
            for (const req of p.requests) {
                const pm = p.feasibility.passengerMetrics.find((m) => m.requestId === req.id);
                activeEntries.push({
                    req,
                    detourMin: pm?.extraDurationMinutes ?? 0,
                    isSolo,
                });
            }
        }

        const removedIds = new Set<string>();
        const removedRequests: BasePoolPassengerRequest[] = [];

        if (dOp === 0) {
            // Shaw Relatedness Destroy: Coğrafi ve zamansal olarak birbirine yakın talepleri birlikte sök
            const seedEntry = activeEntries[Math.floor(rng() * activeEntries.length)];
            removedIds.add(seedEntry.req.id);
            removedRequests.push(seedEntry.req);

            const scored = activeEntries
                .filter((e) => e.req.id !== seedEntry.req.id)
                .map((e) => {
                    const dPickup = haversineDistanceKm(seedEntry.req.pickup, e.req.pickup);
                    const dDrop = haversineDistanceKm(seedEntry.req.dropoff, e.req.dropoff);
                    const dTime =
                        Math.abs(
                            seedEntry.req.pickup.earliestMinute - e.req.pickup.earliestMinute
                        ) / 15;
                    const relatednessCost = dPickup + dDrop + dTime + rng() * 0.4;
                    return { req: e.req, relatednessCost };
                })
                .sort((a, b) => a.relatednessCost - b.relatednessCost);

            for (let k = 0; k < destroyCount - 1 && k < scored.length; k++) {
                removedIds.add(scored[k].req.id);
                removedRequests.push(scored[k].req);
            }
        } else if (dOp === 1) {
            // Worst Detour / Unmatched Solo Destroy: En yüksek sapmalı veya yalnız kalmış talepleri sök
            const scored = activeEntries
                .map((e) => ({
                    req: e.req,
                    badness: (e.isSolo ? 4.5 : 0) + e.detourMin + rng() * 1.2,
                }))
                .sort((a, b) => b.badness - a.badness);

            for (let k = 0; k < destroyCount && k < scored.length; k++) {
                removedIds.add(scored[k].req.id);
                removedRequests.push(scored[k].req);
            }
        } else {
            // Random Destroy
            const shuffled = [...activeEntries].sort(() => rng() - 0.5);
            for (let k = 0; k < destroyCount && k < shuffled.length; k++) {
                removedIds.add(shuffled[k].req.id);
                removedRequests.push(shuffled[k].req);
            }
        }

        // Sökülen yolcuları havuzlardan çıkar ve kalan havuzları yeniden optimize et
        const partialPools: EvaluatedPoolCandidate[] = [];
        let rebuildValid = true;

        for (const p of currentPools) {
            const hasRemoved = p.requests.some((r) => removedIds.has(r.id));
            if (!hasRemoved) {
                partialPools.push({
                    ...p,
                    requests: [...p.requests],
                    stopOrder: [...p.stopOrder],
                });
                continue;
            }

            const survivors = p.requests.filter((r) => !removedIds.has(r.id));
            if (survivors.length === 0) continue;

            if (survivors.length === 1) {
                partialPools.push({
                    ...soloCache.get(survivors[0].id)!,
                    poolId: p.poolId,
                });
            } else {
                const rebuilt = solveOptimalSinglePoolOrder(
                    p.poolId,
                    survivors,
                    indexed,
                    corridorMap,
                    p.driver,
                    config
                );
                if (!rebuilt) {
                    rebuildValid = false;
                    break;
                }
                partialPools.push(rebuilt);
            }
        }

        if (!rebuildValid) {
            temperature *= cooling;
            continue;
        }

        // Repair Aşaması: Sökülen yolcuları yeniden yerleştir
        const toInsert = [...removedRequests];
        if (rOp === 1) {
            // Dar zaman pencereli olanları önce yerleştir
            toInsert.sort(
                (a, b) =>
                    a.dropoff.latestMinute -
                    a.pickup.earliestMinute -
                    (b.dropoff.latestMinute - b.pickup.earliestMinute)
            );
        }

        while (toInsert.length > 0) {
            if (rOp === 0) {
                // Regret-2 Onarımı
                let pickIdx = 0;
                let bestChoice: { poolIdx: number; candidate: EvaluatedPoolCandidate; cost: number } | null =
                    null;
                let maxRegret = -Infinity;

                for (let u = 0; u < toInsert.length; u++) {
                    const req = toInsert[u];
                    const solo = soloCache.get(req.id)!;
                    const choices: {
                        poolIdx: number;
                        candidate: EvaluatedPoolCandidate;
                        cost: number;
                    }[] = [
                        {
                            poolIdx: -1,
                            candidate: { ...solo, poolId: `pool_alns_${iter}_${u}` },
                            cost:
                                alns.vehicleDispatchFixedCostKm +
                                solo.quality.operationalGeneralizedCost,
                        },
                    ];

                    for (let pIdx = 0; pIdx < partialPools.length; pIdx++) {
                        const targetPool = partialPools[pIdx];
                        const subMat = slicePoolSubMatrix(
                            indexed,
                            [...targetPool.requests, req],
                            targetPool.driver
                        );
                        const adm = tryAdmitRequestToActivePool(
                            targetPool,
                            req,
                            subMat,
                            corridorMap,
                            config
                        );
                        if (!adm.accepted || !adm.afterPool) continue;

                        const separateKm =
                            targetPool.feasibility.totalVehicleDistanceKm +
                            solo.feasibility.totalVehicleDistanceKm;
                        if (separateKm - adm.afterPool.feasibility.totalVehicleDistanceKm <= 0.2) {
                            continue;
                        }

                        const deltaCost =
                            adm.afterPool.quality.operationalGeneralizedCost -
                            targetPool.quality.operationalGeneralizedCost;
                        choices.push({
                            poolIdx: pIdx,
                            candidate: adm.afterPool,
                            cost: deltaCost,
                        });
                    }

                    choices.sort((a, b) => a.cost - b.cost);
                    const c1 = choices[0];
                    const c2 = choices[1] ?? c1;
                    const regret = (c1.poolIdx !== -1 ? 500 : 0) + (c2.cost - c1.cost);

                    if (regret > maxRegret) {
                        maxRegret = regret;
                        pickIdx = u;
                        bestChoice = c1;
                    }
                }

                toInsert.splice(pickIdx, 1);
                if (bestChoice) {
                    if (bestChoice.poolIdx === -1) {
                        partialPools.push(bestChoice.candidate);
                    } else {
                        partialPools[bestChoice.poolIdx] = bestChoice.candidate;
                    }
                }
            } else {
                // Best Marginal Cost Greedy Onarımı
                const req = toInsert.shift()!;
                const solo = soloCache.get(req.id)!;
                let bestPoolIdx = -1;
                let bestCand: EvaluatedPoolCandidate = {
                    ...solo,
                    poolId: `pool_alns_${iter}_${toInsert.length}`,
                };
                let bestCostDelta =
                    alns.vehicleDispatchFixedCostKm + solo.quality.operationalGeneralizedCost;

                for (let pIdx = 0; pIdx < partialPools.length; pIdx++) {
                    const targetPool = partialPools[pIdx];
                    const subMat = slicePoolSubMatrix(
                        indexed,
                        [...targetPool.requests, req],
                        targetPool.driver
                    );
                    const adm = tryAdmitRequestToActivePool(
                        targetPool,
                        req,
                        subMat,
                        corridorMap,
                        config
                    );
                    if (!adm.accepted || !adm.afterPool) continue;

                    const delta =
                        adm.afterPool.quality.operationalGeneralizedCost -
                        targetPool.quality.operationalGeneralizedCost;
                    if (delta < bestCostDelta) {
                        bestCostDelta = delta;
                        bestPoolIdx = pIdx;
                        bestCand = adm.afterPool;
                    }
                }

                if (bestPoolIdx === -1) {
                    partialPools.push(bestCand);
                } else {
                    partialPools[bestPoolIdx] = bestCand;
                }
            }
        }

        const candidateCost = evaluateFleetObjectiveCost(
            partialPools,
            alns.vehicleDispatchFixedCostKm
        );
        const delta = candidateCost - currentCost;

        if (delta < -1e-5 || rng() < Math.exp(-delta / Math.max(0.05, temperature))) {
            currentPools = partialPools;
            currentCost = candidateCost;

            if (candidateCost + 1e-5 < bestCost) {
                bestCost = candidateCost;
                bestPools = clonePools(partialPools);
                destroyWeights[dOp] = destroyWeights[dOp] * 0.85 + 0.15 * 2.4;
                repairWeights[rOp] = repairWeights[rOp] * 0.85 + 0.15 * 2.4;
            } else if (delta < 0) {
                destroyWeights[dOp] = destroyWeights[dOp] * 0.85 + 0.15 * 1.4;
                repairWeights[rOp] = repairWeights[rOp] * 0.85 + 0.15 * 1.4;
            }
        }

        temperature *= cooling;
    }

    // Havuz kimliklerini temiz numaralandır
    const finalizedPools = bestPools.map((p, idx) => ({
        ...p,
        poolId: `pool_${idx + 1}`,
    }));

    return summarizeBatchOutput(
        'GreedyRegretALNS',
        finalizedPools,
        initial.infeasibleRequestIds,
        nowMs() - t0
    );
};

// ============================================================================
// KATMAN 5: ÇOK BİLEŞENLİ TUTARLI SHAPLEY FİYATLANDIRMA MOTORU V2
// ============================================================================

export interface ShapleyV2TariffConfig {
    /** Araç açılış / sabit sefer başlangıç maliyeti (TL) */
    baseDispatchFeeTL: number;
    /** Kilometre başı sürüş maliyeti (TL / km) */
    perKmRateTL: number;
    /** Dakika başı operasyonel zaman / trafik / sapma maliyeti (TL / dk) */
    perMinuteRateTL: number;
    /** Her alış veya iniş durağının operasyonel dur-kalk maliyeti (TL / durak) */
    perStopHandlingFeeTL: number;
}

export const DEFAULT_SHAPLEY_V2_TARIFF: ShapleyV2TariffConfig = {
    baseDispatchFeeTL: 32.0,
    perKmRateTL: 14.5,
    perMinuteRateTL: 3.4,
    perStopHandlingFeeTL: 5.5,
};

export interface PassengerShapleyV2Breakdown {
    requestId: string;
    passengerName: string;
    soloFareTL: number;
    shapleyFareTL: number;
    savingsTL: number;
    savingsPercent: number;
    /** Bileşen 1: Paylaşılan açılış + marjinal mesafe katkısı (TL) */
    marginalDistanceComponentTL: number;
    /** Bileşen 2: Marjinal sürüş/sapma süresi katkısı (TL) */
    marginalDurationComponentTL: number;
    /** Bileşen 3: Ek alış/iniş durak maliyeti (TL) */
    stopHandlingComponentTL: number;
    /** Bileşen 4: Ortak koridor sinerjisiyle diğer yolcularla paylaşılan tasarruf (TL) */
    routeSynergySavingsTL: number;
    averageMarginalKm: number;
    averageMarginalMinutes: number;
}

export interface ShapleyV2PricingReport {
    passengerCount: number;
    coalitionsEvaluated: number;
    totalSoloFaresTL: number;
    totalPoolCostTL: number;
    totalSavingsTL: number;
    totalSavingsPercent: number;
    shares: PassengerShapleyV2Breakdown[];
    efficiencyVerified: boolean;
    individualRationalityVerified: boolean;
    executionTimeMs: number;
}

const FACTORIAL = [1, 1, 2, 6, 24, 120];

/**
 * Küçük alt-koalisyonlar (1..3 yolcu = 2..6 durak, en fazla 90 geçerli öncelik permütasyonu;
 * 4 yolcu için kısıtlı artımlı çözücü) üzerinde %100 SERT KISIT UYUMLU (Hard-Feasible PDPTW)
 * ve ASİMETRİK MATRİS tutarlı kesin minimum rota maliyetini bulur.
 * Sezgisel gürültüyü ortadan kaldırarak Shapley monotonluk ve simetri aksiyomlarını korur.
 */
const solveExactCoalitionRouteMetrics = (
    subset: BasePoolPassengerRequest[],
    subMatrix: AsymmetricTravelMatrix,
    driver: BasePoolDriverContext | null,
    hardConfig: HardConstraintConfig
): { feasible: boolean; distanceKm: number; driveDurationMinutes: number } => {
    const k = subset.length;
    if (k === 0) return { feasible: true, distanceKm: 0, driveDurationMinutes: 0 };

    const instance = createPoolProblemInstance(subset, subMatrix, driver);
    const n = instance.stops.length;

    // k <= 3 (n <= 6 durak -> tam olarak 1, 6 veya 90 öncelik-geçerli permütasyon!) için KESİN arama
    if (k <= 3) {
        const picked = new Uint8Array(k);
        const visited = new Uint8Array(n);
        const currentOrder = new Array<number>(n);
        let bestCost = Infinity;
        let bestFeas: HardFeasibilityEvaluation | null = null;

        const dfs = (depth: number, load: number) => {
            if (depth === n) {
                const feas = evaluateHardPDPTWRoute(currentOrder, instance, hardConfig);
                if (!feas.isFeasible) return;
                // Tutarlı karakteristik maliyet sıralaması: km + süre ağırlığı
                const costProxy =
                    feas.totalVehicleDistanceKm * 14.5 + feas.totalRouteDurationMinutes * 3.4;
                if (costProxy < bestCost) {
                    bestCost = costProxy;
                    bestFeas = feas;
                }
                return;
            }

            for (let s = 0; s < n; s++) {
                if (visited[s]) continue;
                const stop = instance.stops[s];
                if (stop.type === 'pickup') {
                    if (load + stop.deltaLoad > hardConfig.vehicleCapacity) continue;
                    visited[s] = 1;
                    picked[stop.requestIndex] = 1;
                    currentOrder[depth] = s;
                    dfs(depth + 1, load + stop.deltaLoad);
                    picked[stop.requestIndex] = 0;
                    visited[s] = 0;
                } else if (picked[stop.requestIndex]) {
                    visited[s] = 1;
                    currentOrder[depth] = s;
                    dfs(depth + 1, load + stop.deltaLoad);
                    visited[s] = 0;
                }
            }
        };

        dfs(0, driver?.initialOnboardSeats ?? 0);
        if (bestFeas) {
            const resolved: HardFeasibilityEvaluation = bestFeas;
            return {
                feasible: true,
                distanceKm: resolved.totalVehicleDistanceKm,
                driveDurationMinutes: resolved.totalRouteDurationMinutes,
            };
        }
        return { feasible: false, distanceKm: 0, driveDurationMinutes: 0 };
    }

    // k >= 4 için IndexedMasterMatrix + Greedy Pair Insertion + Local Search
    const indexed = buildIndexedMasterMatrix(
        subset,
        driver ? [driver] : [],
        {},
        subMatrix
    );
    const sol = solveOptimalSinglePoolOrder(
        'coalition',
        subset,
        indexed,
        new Map(),
        driver,
        { hardConstraints: hardConfig }
    );

    if (sol && sol.feasibility.isFeasible) {
        return {
            feasible: true,
            distanceKm: sol.feasibility.totalVehicleDistanceKm,
            driveDurationMinutes: sol.feasibility.totalRouteDurationMinutes,
        };
    }

    return { feasible: false, distanceKm: 0, driveDurationMinutes: 0 };
};

/**
 * ÇOK BİLEŞENLİ SHAPLEY FİYATLANDIRMA MOTORU V2
 *
 * Yalnızca kilometreye değil; yolcunun havuza eklediği:
 *  1) Marjinal mesafe (km),
 *  2) Marjinal sürüş / sapma süresi (dk),
 *  3) Alış/iniş duraklama yükü (durak sayısı),
 *  4) Ortak koridor verimliliği
 * bileşenlerini aynı asimetrik matris ve sert kısıtlı PDPTW çözücüsü üzerinden adil bölüştürür.
 */
export const calculateMultiComponentShapleyV2 = (
    poolRequests: BasePoolPassengerRequest[],
    poolMatrix: AsymmetricTravelMatrix,
    driver: BasePoolDriverContext | null = null,
    partialTariff?: Partial<ShapleyV2TariffConfig>,
    partialHardConfig?: Partial<HardConstraintConfig>
): ShapleyV2PricingReport => {
    const t0 = nowMs();
    const tariff: ShapleyV2TariffConfig = {
        ...DEFAULT_SHAPLEY_V2_TARIFF,
        ...(partialTariff ?? {}),
    };

    const activeRequests = poolRequests.slice(0, 5);
    const n = activeRequests.length;

    if (n === 0) {
        return {
            passengerCount: 0,
            coalitionsEvaluated: 0,
            totalSoloFaresTL: 0,
            totalPoolCostTL: 0,
            totalSavingsTL: 0,
            totalSavingsPercent: 0,
            shares: [],
            efficiencyVerified: true,
            individualRationalityVerified: true,
            executionTimeMs: 0,
        };
    }

    const indexed = buildIndexedMasterMatrix(
        activeRequests,
        driver ? [driver] : [],
        {},
        poolMatrix
    );

    const totalMasks = 1 << n;
    const coalitionTotalCost = new Float64Array(totalMasks);
    const coalitionDistCost = new Float64Array(totalMasks);
    const coalitionTimeCost = new Float64Array(totalMasks);
    const coalitionStopCost = new Float64Array(totalMasks);
    const coalitionKm = new Float64Array(totalMasks);
    const coalitionMin = new Float64Array(totalMasks);

    // 1. Her S alt-kümesi için tutarlı PDPTW rota maliyetini hesapla
    for (let mask = 1; mask < totalMasks; mask++) {
        const subset: BasePoolPassengerRequest[] = [];
        for (let i = 0; i < n; i++) {
            if ((mask & (1 << i)) !== 0) {
                subset.push(activeRequests[i]);
            }
        }

        const subMat = slicePoolSubMatrix(indexed, subset, driver);
        const solved = solveExactCoalitionRouteMetrics(subset, subMat, driver, {
            ...DEFAULT_HARD_CONSTRAINT_CONFIG,
            ...(partialHardConfig ?? {}),
        });

        if (solved.feasible) {
            const dCost = tariff.baseDispatchFeeTL + tariff.perKmRateTL * solved.distanceKm;
            const tCost = tariff.perMinuteRateTL * solved.driveDurationMinutes;
            const sCost = tariff.perStopHandlingFeeTL * (2 * subset.length);

            coalitionKm[mask] = solved.distanceKm;
            coalitionMin[mask] = solved.driveDurationMinutes;
            coalitionDistCost[mask] = dCost;
            coalitionTimeCost[mask] = tCost;
            coalitionStopCost[mask] = sCost;
            coalitionTotalCost[mask] = dCost + tCost + sCost;
        } else {
            // Tek araçta geçersiz alt-küme ayrı araçlarla taşınır (alt-toplamsallık tamamlaması aşağıda sıkılaştırılır)
            coalitionTotalCost[mask] = Infinity;
        }
    }

    // 2. Tüm alt-parçalanmalar (sub-partitions) üzerinde kesin Alt-Toplamsallık (Subadditivity) Koruması:
    // v(S) <= v(A) + v(S \ A) -> Hiçbir koalisyon ayrı araç çağırmaktan daha pahalı olamaz!
    for (let mask = 1; mask < totalMasks; mask++) {
        for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
            const comp = mask ^ sub;
            const splitTotal = coalitionTotalCost[sub] + coalitionTotalCost[comp];
            if (splitTotal + 1e-6 < coalitionTotalCost[mask]) {
                coalitionTotalCost[mask] = splitTotal;
                coalitionDistCost[mask] = coalitionDistCost[sub] + coalitionDistCost[comp];
                coalitionTimeCost[mask] = coalitionTimeCost[sub] + coalitionTimeCost[comp];
                coalitionStopCost[mask] = coalitionStopCost[sub] + coalitionStopCost[comp];
                coalitionKm[mask] = coalitionKm[sub] + coalitionKm[comp];
                coalitionMin[mask] = coalitionMin[sub] + coalitionMin[comp];
            }
        }
    }

    const fullMask = totalMasks - 1;
    const rawPoolTotal = coalitionTotalCost[fullMask];
    const shares: PassengerShapleyV2Breakdown[] = [];
    let sumPhiRaw = 0;
    let totalSoloFaresTL = 0;

    for (let i = 0; i < n; i++) {
        const bitI = 1 << i;
        let phiTotal = 0;
        let phiDistCost = 0;
        let phiTimeCost = 0;
        let phiStopCost = 0;
        let phiKm = 0;
        let phiMin = 0;

        for (let mask = 0; mask < totalMasks; mask++) {
            if ((mask & bitI) !== 0) continue;

            let sSize = 0;
            let tmp = mask;
            while (tmp > 0) {
                sSize += tmp & 1;
                tmp >>= 1;
            }

            const weight = (FACTORIAL[sSize] * FACTORIAL[n - sSize - 1]) / FACTORIAL[n];
            const withI = mask | bitI;

            phiTotal += weight * (coalitionTotalCost[withI] - coalitionTotalCost[mask]);
            phiDistCost += weight * (coalitionDistCost[withI] - coalitionDistCost[mask]);
            phiTimeCost += weight * (coalitionTimeCost[withI] - coalitionTimeCost[mask]);
            phiStopCost += weight * (coalitionStopCost[withI] - coalitionStopCost[mask]);
            phiKm += weight * (coalitionKm[withI] - coalitionKm[mask]);
            phiMin += weight * (coalitionMin[withI] - coalitionMin[mask]);
        }

        const soloRaw = coalitionTotalCost[bitI];
        const soloFareTL = Number(soloRaw.toFixed(2));
        const shapleyFareTL = Number(phiTotal.toFixed(2));
        const savingsTL = Number(Math.max(0, soloFareTL - shapleyFareTL).toFixed(2));
        const savingsPercent =
            soloFareTL > 0 ? Number(((savingsTL / soloFareTL) * 100).toFixed(1)) : 0;

        sumPhiRaw += phiTotal;
        totalSoloFaresTL += soloFareTL;

        shares.push({
            requestId: activeRequests[i].id,
            passengerName: activeRequests[i].passengerName,
            soloFareTL,
            shapleyFareTL,
            savingsTL,
            savingsPercent,
            marginalDistanceComponentTL: Number(phiDistCost.toFixed(2)),
            marginalDurationComponentTL: Number(phiTimeCost.toFixed(2)),
            stopHandlingComponentTL: Number(phiStopCost.toFixed(2)),
            routeSynergySavingsTL: savingsTL,
            averageMarginalKm: Number(phiKm.toFixed(3)),
            averageMarginalMinutes: Number(phiMin.toFixed(2)),
        });
    }

    const totalPoolCostTL = Number(rawPoolTotal.toFixed(2));
    totalSoloFaresTL = Number(totalSoloFaresTL.toFixed(2));
    const totalSavingsTL = Number(Math.max(0, totalSoloFaresTL - totalPoolCostTL).toFixed(2));
    const totalSavingsPercent =
        totalSoloFaresTL > 0 ? Number(((totalSavingsTL / totalSoloFaresTL) * 100).toFixed(1)) : 0;

    const efficiencyVerified = Math.abs(sumPhiRaw - rawPoolTotal) < 1e-3;
    const individualRationalityVerified = shares.every(
        (s) => s.shapleyFareTL <= s.soloFareTL + 1e-2
    );

    return {
        passengerCount: n,
        coalitionsEvaluated: totalMasks,
        totalSoloFaresTL,
        totalPoolCostTL,
        totalSavingsTL,
        totalSavingsPercent,
        shares,
        efficiencyVerified,
        individualRationalityVerified,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
    };
};
