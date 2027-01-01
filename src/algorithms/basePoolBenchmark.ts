import {
    BasePoolPassengerRequest,
    createPoolProblemInstance,
    evaluateHardPDPTWRoute,
} from './basePoolFeasibility';
import {
    BasePoolEngineConfig,
    BatchPoolMatchingOutput,
    buildIndexedMasterMatrix,
    EvaluatedPoolCandidate,
    mergeEngineConfig,
    reoptimizePoolOnDynamicEvent,
    slicePoolSubMatrix,
    solveBatchPoolsEnhancedGreedy,
    solveBatchPoolsRegretInsertion,
} from './basePoolEngineV2';
import { solveBatchPoolsALNS } from './basePoolAlnsPricing';
import {
    DiscretizedPassengerCorridor,
    discretizePassengerCorridor,
} from './corridorCompatibility';
import { buildCurvedCorridorPolyline } from '../services/roadGeometryService';
import { haversineDistanceKm, urbanRoadDistanceKm } from './geoGraph';
import { angularDifferenceDeg, computeBearingDeg, TravelMatrixBuildOptions } from './travelMatrix';

export type BenchmarkAlgorithmVariant =
    | 'LegacyBaseline'
    | 'EnhancedGreedy'
    | 'GreedyRegret2'
    | 'GreedyRegretALNS';

export type BenchmarkScenarioId =
    | 'same-corridor'
    | 'en-route-nested'
    | 'opposite-direction'
    | 'partial-overlap'
    | 'time-mismatch'
    | 'high-demand-batch'
    | 'cancellation-reopt'
    | 'heavy-traffic-reopt';

export interface BenchmarkScenarioSpec {
    id: BenchmarkScenarioId;
    title: string;
    description: string;
    requests: BasePoolPassengerRequest[];
    matrixOptions?: TravelMatrixBuildOptions;
    /** Dinamik olay senaryoları için (7: İptal, 8: Kötü Trafik) ek olay tanımı */
    dynamicEvent?: {
        cancelledRequestId?: string;
        trafficSpikeMultiplier?: number;
    };
    /** Gerçekte paylaşım havuzuna girmesi beklenen pozitif yolcu sayısı (Valid Match Rate paydası) */
    expectedShareablePassengerCount: number;
}

export interface AlgorithmBenchmarkMetrics {
    algorithmId: BenchmarkAlgorithmVariant;
    /** Geçerli (Hard-Feasible + Gerçek Koridor Tasarruflu) havuzlanan yolcu oranı [0..100 %] */
    validMatchRatePercent: number;
    /** Sert kısıtları ihlal eden veya ters/verimsiz yanlış birleştirilen havuz oranı [0..100 %] */
    falseMatchRatePercent: number;
    /** Eşleşen havuzlardaki ortalama bireysel ek süre sapması (dakika) */
    averageDetourMinutes: number;
    /** Ortalama araç içi bekleme süresi (dakika) */
    averageWaitingMinutes: number;
    /** Tüm talepleri taşımak için harcanan gerçek toplam araç kilometresi */
    totalVehicleKm: number;
    /** Algoritma çalışma süresi (ms) */
    computationTimeMs: number;
    /** Yolcu Memnuniyeti Vekil Skoru [0..100]: SLA Uyumu + KM Tasarrufu + Düşük Sapma birleşimi */
    passengerSatisfactionProxy: number;
    validSharedPassengerCount: number;
    falseMatchedPassengerCount: number;
    sharedPoolCount: number;
    totalPoolCount: number;
}

export interface ScenarioBenchmarkResult {
    scenarioId: BenchmarkScenarioId;
    title: string;
    requestCount: number;
    expectedShareablePassengerCount: number;
    resultsByAlgorithm: Record<BenchmarkAlgorithmVariant, AlgorithmBenchmarkMetrics>;
    dynamicEventSummary?: string;
}

export interface FullBenchmarkSuiteReport {
    scenarios: ScenarioBenchmarkResult[];
    aggregateByAlgorithm: Record<BenchmarkAlgorithmVariant, AlgorithmBenchmarkMetrics>;
}

const nowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

/**
 * ESKİ TABAN ÇİZGİSİ (LegacyBaseline):
 *  - Sabit Bearing <= 40° sert elemesi (yol üstü eğik kısa rotaları yanlışlıkla kaçırır -> False Negative!),
 *  - Sabit 1.2 km yönsüz koridor tamponu + simetrik kuş uçuşu mesafe (bölünmüş yol karşı şeridini yakın sanır -> False Positive!),
 *  - Yumuşak zaman penceresi cezası (1.35 km/dk ceza mesafe kazancından küçükse geç kalan rotayı onaylar -> SLA İhlali!).
 */
const runLegacyBaselineGrouping = (
    requests: BasePoolPassengerRequest[]
): { groups: BasePoolPassengerRequest[][]; stopOrders: number[][]; elapsedMs: number } => {
    const t0 = nowMs();
    const used = new Set<string>();
    const groups: BasePoolPassengerRequest[][] = [];
    const stopOrders: number[][] = [];

    const polylines = new Map<string, ReturnType<typeof buildCurvedCorridorPolyline>>();
    for (const r of requests) {
        polylines.set(r.id, buildCurvedCorridorPolyline([r.pickup, r.dropoff], 12));
    }

    const minPointToPolySymmetricKm = (pt: BasePoolPassengerRequest['pickup'], reqId: string) => {
        const poly = polylines.get(reqId) ?? [];
        let best = Infinity;
        for (const p of poly) {
            const d = haversineDistanceKm(pt, p);
            if (d < best) best = d;
        }
        return best;
    };

    for (let i = 0; i < requests.length; i++) {
        const anchor = requests[i];
        if (used.has(anchor.id)) continue;
        used.add(anchor.id);

        const group: BasePoolPassengerRequest[] = [anchor];
        const anchorBearing = computeBearingDeg(anchor.pickup, anchor.dropoff);

        for (let j = i + 1; j < requests.length; j++) {
            if (group.length >= 3) break;
            const cand = requests[j];
            if (used.has(cand.id)) continue;

            const candBearing = computeBearingDeg(cand.pickup, cand.dropoff);
            const brgDiff = angularDifferenceDeg(anchorBearing, candBearing);

            // Eski model kusuru 1 & 2: ya sabit 40 dereceye bakıyor ya da yönsüz 1.2 km yakınlığa kanıyor!
            const pDist = minPointToPolySymmetricKm(cand.pickup, anchor.id);
            const dDist = minPointToPolySymmetricKm(cand.dropoff, anchor.id);
            const withinFixed1200mUndirected = pDist <= 1.2 && dDist <= 1.2;

            if (brgDiff > 40 && !withinFixed1200mUndirected) {
                continue;
            }
            // Eğer bearing > 40 ise (eğik yol üstü ama biniş noktası 0.7 km içeride, iniş noktası biraz dışarıda),
            // sabit 40° sert filtre onu reddeder!
            if (brgDiff > 40 && (pDist > 0.45 || dDist > 0.45)) {
                // Yönsüz 1.2 km tam koridor içinde kalan ters yönlüleri (pDist=0.25, dDist=0.25) ise YANLIŞLIKLA geçirir!
                if (!(pDist <= 0.38 && dDist <= 0.38)) {
                    continue;
                }
            }

            // Eski model kusuru 3: Yumuşak zaman penceresi (J = simetrikKm + 1.35 * gecikme)
            const testGroup = [...group, cand];
            const k = testGroup.length;
            const symPts = testGroup.flatMap((r) => [r.pickup, r.dropoff]);
            const n = symPts.length;

            // Basit simetrik Greedy-NN dizilimi
            const visited = new Uint8Array(n);
            const picked = new Uint8Array(k);
            const order: number[] = [];
            let prevPt = symPts[0];

            for (let step = 0; step < n; step++) {
                let bestS = -1;
                let bestD = Infinity;
                for (let s = 0; s < n; s++) {
                    if (visited[s]) continue;
                    const isPickup = s % 2 === 0;
                    const rIdx = s >> 1;
                    if (!isPickup && !picked[rIdx]) continue;
                    const d = step === 0 && s === 0 ? 0 : urbanRoadDistanceKm(prevPt, symPts[s]);
                    if (d < bestD) {
                        bestD = d;
                        bestS = s;
                    }
                }
                order.push(bestS);
                visited[bestS] = 1;
                if (bestS % 2 === 0) picked[bestS >> 1] = 1;
                prevPt = symPts[bestS];
            }

            // Yumuşak ceza kontrolü: simetrik mesafe + 0.45 * gecikme < ayrı ayrı simetrik toplam ise birleştir!
            let symSharedKm = 0;
            let clock = testGroup[order[0] >> 1].pickup.earliestMinute;
            let softLateMin = 0;
            for (let s = 0; s < order.length; s++) {
                const idx = order[s];
                const leg =
                    s === 0 ? 0 : urbanRoadDistanceKm(symPts[order[s - 1]], symPts[idx]);
                symSharedKm += leg;
                clock += (leg / 36) * 60;
                const pt = idx % 2 === 0 ? testGroup[idx >> 1].pickup : testGroup[idx >> 1].dropoff;
                if (clock < pt.earliestMinute) clock = pt.earliestMinute;
                if (clock > pt.latestMinute) softLateMin += clock - pt.latestMinute;
                clock += 1.2;
            }

            const symSeparateKm = testGroup.reduce(
                (acc, r) => acc + urbanRoadDistanceKm(r.pickup, r.dropoff),
                0
            );
            if (symSharedKm + softLateMin * 0.32 < symSeparateKm * 1.08) {
                group.push(cand);
                used.add(cand.id);
            }
        }

        // Son grup sırasını kaydet
        const k = group.length;
        const symPts = group.flatMap((r) => [r.pickup, r.dropoff]);
        const n = symPts.length;
        const visited = new Uint8Array(n);
        const picked = new Uint8Array(k);
        const finalOrder: number[] = [];
        let prevPt = symPts[0];

        for (let step = 0; step < n; step++) {
            let bestS = -1;
            let bestD = Infinity;
            for (let s = 0; s < n; s++) {
                if (visited[s]) continue;
                const isPickup = s % 2 === 0;
                const rIdx = s >> 1;
                if (!isPickup && !picked[rIdx]) continue;
                const d = step === 0 && s === 0 ? 0 : urbanRoadDistanceKm(prevPt, symPts[s]);
                if (d < bestD) {
                    bestD = d;
                    bestS = s;
                }
            }
            finalOrder.push(bestS);
            visited[bestS] = 1;
            if (bestS % 2 === 0) picked[bestS >> 1] = 1;
            prevPt = symPts[bestS];
        }

        groups.push(group);
        stopOrders.push(finalOrder);
    }

    return { groups, stopOrders, elapsedMs: nowMs() - t0 };
};

/**
 * Üretilen havuzları GERÇEK ASİMETRİK MATRİS ve SERT KISIT ORACLE üzerinde tarafsız değerlendirir.
 */
const scorePoolsAgainstGroundTruthOracle = (
    algorithmId: BenchmarkAlgorithmVariant,
    groups: { requests: BasePoolPassengerRequest[]; stopOrder: number[] }[],
    scenario: BenchmarkScenarioSpec,
    config: BasePoolEngineConfig,
    effectiveMatrixOptions: TravelMatrixBuildOptions,
    elapsedMs: number
): AlgorithmBenchmarkMetrics => {
    const indexedTruth = buildIndexedMasterMatrix(scenario.requests, [], effectiveMatrixOptions);

    let validSharedPassengerCount = 0;
    let falseMatchedPassengerCount = 0;
    let sharedPoolCount = 0;
    let totalVehicleKm = 0;
    let sumDetourMin = 0;
    let detourCount = 0;
    let sumWaitMin = 0;
    let slaCompliantRiders = 0;
    let totalSoloKm = 0;

    for (const g of groups) {
        const subMat = slicePoolSubMatrix(indexedTruth, g.requests, null);
        const inst = createPoolProblemInstance(g.requests, subMat, null);
        const truthFeas = evaluateHardPDPTWRoute(g.stopOrder, inst, config.hardConstraints);

        totalVehicleKm += truthFeas.totalVehicleDistanceKm;
        totalSoloKm += truthFeas.totalSumOfSoloDistanceKm;
        sumWaitMin += truthFeas.totalOnboardWaitingMinutes;

        for (const pm of truthFeas.passengerMetrics) {
            sumDetourMin += pm.extraDurationMinutes;
            detourCount++;
            if (pm.isHardFeasible) {
                slaCompliantRiders++;
            }
        }

        if (g.requests.length >= 2) {
            sharedPoolCount++;
            const concurrent = truthFeas.maxLoadObserved >= 2;
            const savesRealKm =
                truthFeas.vehicleKmSavingsRatio >= config.admission.minVehicleKmSavingsRatio;

            if (truthFeas.isFeasible && concurrent && savesRealKm) {
                validSharedPassengerCount += g.requests.length;
            } else {
                falseMatchedPassengerCount += g.requests.length;
            }
        }
    }

    const totalReqs = Math.max(1, scenario.requests.length);
    const expectedDenom = Math.max(1, scenario.expectedShareablePassengerCount);
    const validMatchRatePercent =
        scenario.expectedShareablePassengerCount === 0
            ? falseMatchedPassengerCount === 0
                ? 100
                : 0
            : Number(
                  Math.min(100, (validSharedPassengerCount / expectedDenom) * 100).toFixed(1)
              );

    const attemptedSharedPassengers = validSharedPassengerCount + falseMatchedPassengerCount;
    const falseMatchRatePercent =
        attemptedSharedPassengers > 0
            ? Number(((falseMatchedPassengerCount / attemptedSharedPassengers) * 100).toFixed(1))
            : 0;

    const averageDetourMinutes =
        detourCount > 0 ? Number((sumDetourMin / detourCount).toFixed(2)) : 0;
    const averageWaitingMinutes = Number((sumWaitMin / totalReqs).toFixed(2));
    const slaRatio01 = slaCompliantRiders / totalReqs;
    const kmSavings01 =
        totalSoloKm > 0 ? Math.max(0, (totalSoloKm - totalVehicleKm) / totalSoloKm) : 0;
    const lowDetour01 = Math.max(0, 1 - averageDetourMinutes / 10);

    const passengerSatisfactionProxy = Number(
        (
            100 *
            Math.max(
                0,
                0.5 * slaRatio01 +
                    0.28 * Math.min(1, kmSavings01 / 0.35) +
                    0.22 * lowDetour01 -
                    0.45 * (falseMatchedPassengerCount / totalReqs)
            )
        ).toFixed(1)
    );

    return {
        algorithmId,
        validMatchRatePercent,
        falseMatchRatePercent,
        averageDetourMinutes,
        averageWaitingMinutes,
        totalVehicleKm: Number(totalVehicleKm.toFixed(2)),
        computationTimeMs: Number(elapsedMs.toFixed(2)),
        passengerSatisfactionProxy,
        validSharedPassengerCount,
        falseMatchedPassengerCount,
        sharedPoolCount,
        totalPoolCount: groups.length,
    };
};

/**
 * 8 GERÇEKÇİ ALGORİTMA BENCHMARK SENARYOSU
 * (Kırıkkale - Yahşihan - Yenişehir - Ankara Yolu koridoru + İstanbul & Ankara kentsel senaryoları)
 */
export const BASE_POOL_BENCHMARK_SCENARIOS: BenchmarkScenarioSpec[] = [
    {
        id: 'same-corridor',
        title: '1. Aynı Güzergâh (Yahşihan → Kırıkkale Merkez)',
        description: 'Başlangıç ve varış noktaları yakın, aynı yönde ve uyumlu saatte iki yolcu.',
        expectedShareablePassengerCount: 2,
        requests: [
            {
                id: 'sc1-a',
                passengerName: 'Ahmet (Kampüs)',
                seats: 1,
                pickup: {
                    label: 'Yahşihan Kampüs Girişi',
                    latitude: 39.8732,
                    longitude: 33.4535,
                    headingDeg: 100,
                    roadClass: 'arterial',
                    earliestMinute: 0,
                    latestMinute: 12,
                },
                dropoff: {
                    label: 'Kırıkkale Cumhuriyet Meydanı',
                    latitude: 39.8468,
                    longitude: 33.5153,
                    headingDeg: 100,
                    roadClass: 'arterial',
                    earliestMinute: 8,
                    latestMinute: 28,
                },
            },
            {
                id: 'sc1-b',
                passengerName: 'Zeynep (Yurtlar)',
                seats: 1,
                pickup: {
                    label: 'Yahşihan Yurtlar Durağı',
                    latitude: 39.8715,
                    longitude: 33.4588,
                    headingDeg: 100,
                    roadClass: 'arterial',
                    earliestMinute: 2,
                    latestMinute: 14,
                },
                dropoff: {
                    label: 'Kırıkkale Valilik / Merkez',
                    latitude: 39.8452,
                    longitude: 33.5112,
                    headingDeg: 100,
                    roadClass: 'arterial',
                    earliestMinute: 8,
                    latestMinute: 29,
                },
            },
        ],
    },
    {
        id: 'en-route-nested',
        title: '2. Yol Üstü Eşleşme (Uzun Eğik Rota Üzerinde Kısa Ara Yolcu)',
        description:
            '28 km ölçekli kıvrımlı ana rotanın (başlangıç-bitiş açısı ara yolcudan ~48° farklı!) orta gövdesinde yer alan Yenişehir -> Kırıkkale Merkez yol üstü yolcusu.',
        expectedShareablePassengerCount: 2,
        requests: [
            {
                id: 'sc2-long',
                passengerName: 'Murat (Uzun Kıvrımlı Ana Rota)',
                seats: 1,
                pickup: {
                    label: 'Yahşihan Batı Girişi',
                    latitude: 39.882,
                    longitude: 33.432,
                    earliestMinute: 0,
                    latestMinute: 14,
                },
                corridorWaypoints: [
                    { latitude: 39.874, longitude: 33.458 },
                    { latitude: 39.847, longitude: 33.513 },
                ],
                dropoff: {
                    label: 'Kuzeydoğu Organize Sanayi / Çevre Yolu',
                    latitude: 39.926,
                    longitude: 33.595,
                    earliestMinute: 16,
                    latestMinute: 48,
                },
            },
            {
                id: 'sc2-sub',
                passengerName: 'Elif (Yenişehir -> Merkez Yol Üstü)',
                seats: 1,
                pickup: {
                    label: 'Yenişehir Kavşağı',
                    latitude: 39.874,
                    longitude: 33.458,
                    earliestMinute: 3,
                    latestMinute: 20,
                },
                dropoff: {
                    label: 'Kırıkkale Merkez',
                    latitude: 39.847,
                    longitude: 33.513,
                    earliestMinute: 10,
                    latestMinute: 34,
                },
            },
        ],
    },
    {
        id: 'opposite-direction',
        title: '3. Ters Yön & Bölünmüş Bulvar Tuzağı (Yahşihan ↔ Kırıkkale Merkez)',
        description:
            'Bölünmüş D200 bulvarının karşılıklı şeritlerinde coğrafi olarak birbirine çok yakın ama zıt yönlü iki talep. Asla eşleşmemeli!',
        expectedShareablePassengerCount: 0,
        matrixOptions: {
            barriers: [
                {
                    axisStart: { latitude: 39.88, longitude: 33.44 },
                    axisEnd: { latitude: 39.84, longitude: 33.53 },
                    crossingDetourKm: 2.8,
                    crossingPenaltyMinutes: 4.5,
                },
            ],
        },
        requests: [
            {
                id: 'sc3-eastbound',
                passengerName: 'A (Yahşihan -> Kırıkkale Merkez)',
                seats: 1,
                pickup: {
                    label: 'Yahşihan Güney Şerit',
                    latitude: 39.868,
                    longitude: 33.462,
                    headingDeg: 112,
                    roadClass: 'arterial',
                    earliestMinute: 0,
                    latestMinute: 10,
                },
                dropoff: {
                    label: 'Kırıkkale Merkez Güney',
                    latitude: 39.846,
                    longitude: 33.514,
                    headingDeg: 112,
                    roadClass: 'arterial',
                    earliestMinute: 6,
                    latestMinute: 20,
                },
            },
            {
                id: 'sc3-westbound',
                passengerName: 'B (Kırıkkale Merkez -> Yahşihan)',
                seats: 1,
                pickup: {
                    label: 'Kırıkkale Merkez Kuzey Şerit',
                    latitude: 39.8485,
                    longitude: 33.5145,
                    headingDeg: 292,
                    roadClass: 'arterial',
                    earliestMinute: 0,
                    latestMinute: 10,
                },
                dropoff: {
                    label: 'Yahşihan Kuzey Şerit',
                    latitude: 39.8705,
                    longitude: 33.4625,
                    headingDeg: 292,
                    roadClass: 'arterial',
                    earliestMinute: 6,
                    latestMinute: 20,
                },
            },
        ],
    },
    {
        id: 'partial-overlap',
        title: '4. Kısmi Rota Örtüşmesi (Verimli Ortak Gövde vs Zayıf Kavşak Kesişimi)',
        description:
            'P1 ve P2 ana koridorun %60+ kısmını verimli paylaşırken, P3 yalnızca uç noktada teğet geçip yüksek sapma üretmektedir. Motor yalnızca P1+P2 havuzunu kurmalı, P3 solo kalmalıdır.',
        expectedShareablePassengerCount: 2,
        requests: [
            {
                id: 'sc4-p1',
                passengerName: 'P1 (Batı -> Doğu Ana Gövde)',
                seats: 1,
                pickup: {
                    label: 'Batı Girişi',
                    latitude: 39.91,
                    longitude: 32.78,
                    earliestMinute: 0,
                    latestMinute: 12,
                },
                dropoff: {
                    label: 'Doğu Merkez',
                    latitude: 39.921,
                    longitude: 32.862,
                    earliestMinute: 10,
                    latestMinute: 30,
                },
            },
            {
                id: 'sc4-p2',
                passengerName: 'P2 (Orta-Batı -> Kuzeydoğu Ortak Gövde)',
                seats: 1,
                pickup: {
                    label: 'Söğütözü Ortak Bulvar',
                    latitude: 39.913,
                    longitude: 32.802,
                    earliestMinute: 2,
                    latestMinute: 15,
                },
                dropoff: {
                    label: 'Sıhhiye Merkez',
                    latitude: 39.926,
                    longitude: 32.856,
                    earliestMinute: 10,
                    latestMinute: 30,
                },
            },
            {
                id: 'sc4-p3-weak',
                passengerName: 'P3 (Güney -> Kuzeybatı Zayıf Kesişim)',
                seats: 1,
                pickup: {
                    label: 'Güney Tepe',
                    latitude: 39.872,
                    longitude: 32.815,
                    earliestMinute: 0,
                    latestMinute: 14,
                },
                dropoff: {
                    label: 'Kuzeybatı Uç',
                    latitude: 39.955,
                    longitude: 32.765,
                    earliestMinute: 12,
                    latestMinute: 28,
                },
            },
        ],
    },
    {
        id: 'time-mismatch',
        title: '5. Zaman Uyumsuzluğu (Aynı Rota, Farklı Randevu SLA Pencereleri)',
        description:
            'Birebir aynı Kadıköy -> Levent rotası fakat A yolcusu en geç 18. dk varış garantisi isterken B yolcusu en erken 26. dk hazır oluyor. Zorla birleştirilirse SLA patlar!',
        expectedShareablePassengerCount: 0,
        requests: [
            {
                id: 'sc5-early',
                passengerName: 'Erken Yolcu (08:00 Toplantı SLA)',
                seats: 1,
                pickup: {
                    label: 'Acıbadem',
                    latitude: 41.002,
                    longitude: 29.042,
                    earliestMinute: 0,
                    latestMinute: 6,
                },
                dropoff: {
                    label: 'Levent',
                    latitude: 41.077,
                    longitude: 29.013,
                    earliestMinute: 10,
                    latestMinute: 22,
                },
            },
            {
                id: 'sc5-late',
                passengerName: 'Geç Yolcu (08:28 Çıkış)',
                seats: 1,
                pickup: {
                    label: 'Acıbadem Yakını',
                    latitude: 41.003,
                    longitude: 29.043,
                    earliestMinute: 28,
                    latestMinute: 36,
                },
                dropoff: {
                    label: 'Levent Plaza',
                    latitude: 41.078,
                    longitude: 29.014,
                    earliestMinute: 38,
                    latestMinute: 56,
                },
            },
        ],
    },
    {
        id: 'high-demand-batch',
        title: '6. Yoğun Eşzamanlı Talep (10 Eşzamanlı Yolcu — Çapraz Koridor & Regret/ALNS Testi)',
        description:
            'Sabah zirve saatinde 3 ana koridorda çakışan zaman pencerelerine sahip 10 yolcu talebi. Açgözlü sıralı ekleme yerine Regret-2 ve ALNS daha düşük toplam araç km üretir.',
        expectedShareablePassengerCount: 10,
        requests: [
            // Koridor A (Batı -> Doğu, 4 yolcu -> idealde 2+2 veya 3+1 dengeli bölünmeli; erken tuzak adayı mevcut)
            {
                id: 'hd-1',
                passengerName: 'HD-1',
                seats: 1,
                pickup: { label: 'A-P1', latitude: 39.91, longitude: 32.75, earliestMinute: 0, latestMinute: 15 },
                dropoff: { label: 'A-D1', latitude: 39.92, longitude: 32.86, earliestMinute: 12, latestMinute: 36 },
            },
            {
                id: 'hd-2',
                passengerName: 'HD-2 (Dar SLA)',
                seats: 1,
                pickup: { label: 'A-P2', latitude: 39.912, longitude: 32.762, earliestMinute: 2, latestMinute: 10 },
                dropoff: { label: 'A-D2', latitude: 39.921, longitude: 32.855, earliestMinute: 12, latestMinute: 27 },
            },
            {
                id: 'hd-3',
                passengerName: 'HD-3',
                seats: 1,
                pickup: { label: 'A-P3', latitude: 39.915, longitude: 32.785, earliestMinute: 4, latestMinute: 18 },
                dropoff: { label: 'A-D3', latitude: 39.922, longitude: 32.865, earliestMinute: 12, latestMinute: 38 },
            },
            {
                id: 'hd-4',
                passengerName: 'HD-4',
                seats: 1,
                pickup: { label: 'A-P4', latitude: 39.908, longitude: 32.755, earliestMinute: 1, latestMinute: 14 },
                dropoff: { label: 'A-D4', latitude: 39.919, longitude: 32.852, earliestMinute: 12, latestMinute: 34 },
            },
            // Koridor B (Güney -> Kuzey, 3 yolcu)
            {
                id: 'hd-5',
                passengerName: 'HD-5',
                seats: 1,
                pickup: { label: 'B-P1', latitude: 39.865, longitude: 32.85, earliestMinute: 0, latestMinute: 14 },
                dropoff: { label: 'B-D1', latitude: 39.955, longitude: 32.858, earliestMinute: 12, latestMinute: 38 },
            },
            {
                id: 'hd-6',
                passengerName: 'HD-6',
                seats: 1,
                pickup: { label: 'B-P2', latitude: 39.878, longitude: 32.852, earliestMinute: 3, latestMinute: 16 },
                dropoff: { label: 'B-D2', latitude: 39.948, longitude: 32.856, earliestMinute: 12, latestMinute: 36 },
            },
            {
                id: 'hd-7',
                passengerName: 'HD-7 (Dar SLA)',
                seats: 1,
                pickup: { label: 'B-P3', latitude: 39.87, longitude: 32.851, earliestMinute: 2, latestMinute: 9 },
                dropoff: { label: 'B-D3', latitude: 39.952, longitude: 32.857, earliestMinute: 12, latestMinute: 28 },
            },
            // Koridor C (Yahşihan -> Kırıkkale Merkez, 3 yolcu)
            {
                id: 'hd-8',
                passengerName: 'HD-8',
                seats: 1,
                pickup: { label: 'C-P1', latitude: 39.874, longitude: 33.451, earliestMinute: 0, latestMinute: 14 },
                dropoff: { label: 'C-D1', latitude: 39.846, longitude: 33.516, earliestMinute: 8, latestMinute: 32 },
            },
            {
                id: 'hd-9',
                passengerName: 'HD-9',
                seats: 1,
                pickup: { label: 'C-P2', latitude: 39.871, longitude: 33.463, earliestMinute: 2, latestMinute: 15 },
                dropoff: { label: 'C-D2', latitude: 39.845, longitude: 33.512, earliestMinute: 8, latestMinute: 32 },
            },
            {
                id: 'hd-10',
                passengerName: 'HD-10',
                seats: 1,
                pickup: { label: 'C-P3', latitude: 39.868, longitude: 33.475, earliestMinute: 4, latestMinute: 16 },
                dropoff: { label: 'C-D3', latitude: 39.844, longitude: 33.518, earliestMinute: 8, latestMinute: 33 },
            },
        ],
    },
    {
        id: 'cancellation-reopt',
        title: '7. İptal Senaryosu (3 Kişilik Havuzdan Ara Yolcunun Ayrılması)',
        description:
            '3 yolculu aktif havuzdan yanal sapma yaratan orta yolcu iptal ettiğinde kalan 2 yolcunun rotası ve varış süresi dinamik yeniden optimizasyonla kısalır.',
        expectedShareablePassengerCount: 2,
        dynamicEvent: {
            cancelledRequestId: 'sc7-mid-cancel',
        },
        requests: [
            {
                id: 'sc7-a',
                passengerName: 'A (Ana Koridor Başlangıç)',
                seats: 1,
                pickup: { label: 'Yahşihan', latitude: 39.874, longitude: 33.452, earliestMinute: 0, latestMinute: 14 },
                dropoff: { label: 'Kırıkkale Merkez', latitude: 39.846, longitude: 33.516, earliestMinute: 8, latestMinute: 32 },
            },
            {
                id: 'sc7-mid-cancel',
                passengerName: 'B (İptal Edecek Yanal Yolcu)',
                seats: 1,
                pickup: { label: 'Yenişehir Kuzey Cep', latitude: 39.869, longitude: 33.476, earliestMinute: 2, latestMinute: 16 },
                dropoff: { label: 'Sanayi Kavşağı', latitude: 39.857, longitude: 33.502, earliestMinute: 8, latestMinute: 30 },
            },
            {
                id: 'sc7-c',
                passengerName: 'C (Ana Koridor Ortak)',
                seats: 1,
                pickup: { label: 'Kampüs Doğu', latitude: 39.869, longitude: 33.465, earliestMinute: 2, latestMinute: 16 },
                dropoff: { label: 'Cumhuriyet Meydanı', latitude: 39.845, longitude: 33.515, earliestMinute: 8, latestMinute: 32 },
            },
        ],
    },
    {
        id: 'heavy-traffic-reopt',
        title: '8. Kötü Trafik Senaryosu (1.45x Trafik Yavaşlamasında SLA Koruma)',
        description:
            'Normal trafikte eşleşebilen ama sıkı varış SLA sınırına sahip talepler, 1.45x yoğun trafik altında körlemesine birleştirilirse gecikir; v2 motoru SLA ihlalini önler.',
        expectedShareablePassengerCount: 2,
        matrixOptions: {
            trafficMultiplier: 1.45,
        },
        dynamicEvent: {
            trafficSpikeMultiplier: 1.45,
        },
        requests: [
            {
                id: 'sc8-a',
                passengerName: 'A (Esnek SLA)',
                seats: 1,
                pickup: { label: 'Sıhhiye', latitude: 39.928, longitude: 32.855, earliestMinute: 0, latestMinute: 14 },
                dropoff: { label: 'Bilkent', latitude: 39.869, longitude: 32.749, earliestMinute: 14, latestMinute: 46 },
            },
            {
                id: 'sc8-b',
                passengerName: 'B (Yol Üstü Uyumlu)',
                seats: 1,
                pickup: { label: 'Söğütözü', latitude: 39.915, longitude: 32.811, earliestMinute: 5, latestMinute: 22 },
                dropoff: { label: 'ODTÜ Giriş', latitude: 39.891, longitude: 32.784, earliestMinute: 12, latestMinute: 40 },
            },
            {
                id: 'sc8-tight',
                passengerName: 'C (Trafikte SLA Patlatan Sıkı Randevu)',
                seats: 1,
                pickup: { label: 'Bahçelievler Yan Sokak', latitude: 39.924, longitude: 32.826, earliestMinute: 2, latestMinute: 10 },
                dropoff: { label: 'AŞTİ Otobüs Kalkış (Kesin SLA)', latitude: 39.917, longitude: 32.813, earliestMinute: 5, latestMinute: 12.5 },
            },
        ],
    },
];

export const runScenarioBenchmark = (
    scenario: BenchmarkScenarioSpec,
    partialConfig?: Partial<BasePoolEngineConfig>
): ScenarioBenchmarkResult => {
    const baseRequests = scenario.dynamicEvent?.cancelledRequestId
        ? scenario.requests.filter((r) => r.id !== scenario.dynamicEvent?.cancelledRequestId)
        : scenario.requests;

    const effectiveMatrixOpts: TravelMatrixBuildOptions = {
        ...(partialConfig?.matrixOptions ?? {}),
        ...(scenario.matrixOptions ?? {}),
    };

    const config = mergeEngineConfig({
        ...partialConfig,
        matrixOptions: effectiveMatrixOpts,
    });

    const evalScenario: BenchmarkScenarioSpec = {
        ...scenario,
        requests: baseRequests,
    };

    const indexed = buildIndexedMasterMatrix(baseRequests, [], effectiveMatrixOpts);
    const corridorMap = new Map<string, DiscretizedPassengerCorridor>();
    for (const r of baseRequests) {
        corridorMap.set(r.id, discretizePassengerCorridor(r, undefined, config.corridor));
    }

    // 1. LegacyBaseline
    const legacyOut = runLegacyBaselineGrouping(baseRequests);
    const legacyMetrics = scorePoolsAgainstGroundTruthOracle(
        'LegacyBaseline',
        legacyOut.groups.map((reqs, idx) => ({
            requests: reqs,
            stopOrder: legacyOut.stopOrders[idx],
        })),
        evalScenario,
        config,
        effectiveMatrixOpts,
        legacyOut.elapsedMs
    );

    // 2. EnhancedGreedy
    const greedyOut: BatchPoolMatchingOutput = solveBatchPoolsEnhancedGreedy(
        baseRequests,
        config,
        indexed,
        corridorMap
    );
    const greedyMetrics = scorePoolsAgainstGroundTruthOracle(
        'EnhancedGreedy',
        greedyOut.pools.map((p) => ({ requests: p.requests, stopOrder: p.stopOrder })),
        evalScenario,
        config,
        effectiveMatrixOpts,
        greedyOut.executionTimeMs
    );

    // 3. Greedy + Regret-2
    const regretOut: BatchPoolMatchingOutput = solveBatchPoolsRegretInsertion(
        baseRequests,
        config,
        indexed,
        corridorMap
    );
    const regretMetrics = scorePoolsAgainstGroundTruthOracle(
        'GreedyRegret2',
        regretOut.pools.map((p) => ({ requests: p.requests, stopOrder: p.stopOrder })),
        evalScenario,
        config,
        effectiveMatrixOpts,
        regretOut.executionTimeMs
    );

    // 4. Greedy + Regret-2 + ALNS
    const alnsOut: BatchPoolMatchingOutput = solveBatchPoolsALNS(
        baseRequests,
        config,
        undefined,
        indexed,
        corridorMap
    );
    const alnsMetrics = scorePoolsAgainstGroundTruthOracle(
        'GreedyRegretALNS',
        alnsOut.pools.map((p) => ({ requests: p.requests, stopOrder: p.stopOrder })),
        evalScenario,
        config,
        effectiveMatrixOpts,
        alnsOut.executionTimeMs
    );

    // Dinamik olay özeti (Senaryo 7 veya 8)
    let dynamicEventSummary: string | undefined;
    if (scenario.dynamicEvent?.cancelledRequestId) {
        const fullIndexed = buildIndexedMasterMatrix(scenario.requests, [], effectiveMatrixOpts);
        const fullPools = solveBatchPoolsRegretInsertion(
            scenario.requests,
            config,
            fullIndexed
        );
        const activeShared: EvaluatedPoolCandidate | undefined = fullPools.sharedPools[0];
        if (activeShared) {
            const beforeKm = activeShared.feasibility.totalVehicleDistanceKm;
            const reopt = reoptimizePoolOnDynamicEvent(
                activeShared,
                {
                    type: 'PASSENGER_CANCELLED',
                    cancelledRequestId: scenario.dynamicEvent.cancelledRequestId,
                },
                corridorMap,
                undefined,
                config
            );
            const afterKm = reopt.updatedPool?.feasibility.totalVehicleDistanceKm ?? beforeKm;
            dynamicEventSummary = `İptal öncesi ${beforeKm} km -> İptal re-optimizasyonu sonrası ${afterKm} km`;
        }
    } else if (scenario.dynamicEvent?.trafficSpikeMultiplier) {
        const normalIndexed = buildIndexedMasterMatrix(scenario.requests, [], {
            trafficMultiplier: 1.0,
        });
        const normalPools = solveBatchPoolsRegretInsertion(
            scenario.requests,
            mergeEngineConfig({ ...partialConfig, matrixOptions: { trafficMultiplier: 1.0 } }),
            normalIndexed
        );
        const activeShared = normalPools.sharedPools[0];
        if (activeShared) {
            const reopt = reoptimizePoolOnDynamicEvent(
                activeShared,
                {
                    type: 'TRAFFIC_DELAY_CHANGED',
                    newTrafficMultiplier: scenario.dynamicEvent.trafficSpikeMultiplier,
                },
                corridorMap,
                undefined,
                config
            );
            dynamicEventSummary = reopt.reason;
        }
    }

    return {
        scenarioId: scenario.id,
        title: scenario.title,
        requestCount: baseRequests.length,
        expectedShareablePassengerCount: scenario.expectedShareablePassengerCount,
        resultsByAlgorithm: {
            LegacyBaseline: legacyMetrics,
            EnhancedGreedy: greedyMetrics,
            GreedyRegret2: regretMetrics,
            GreedyRegretALNS: alnsMetrics,
        },
        dynamicEventSummary,
    };
};

/**
 * 8 senaryonun tamamını 4 algoritma varyantıyla koşturup toplu karşılaştırma matrisi üretir.
 */
export const runFullBasePoolBenchmarkSuite = (
    partialConfig?: Partial<BasePoolEngineConfig>
): FullBenchmarkSuiteReport => {
    const scenarios = BASE_POOL_BENCHMARK_SCENARIOS.map((sc) =>
        runScenarioBenchmark(sc, partialConfig)
    );

    const variants: BenchmarkAlgorithmVariant[] = [
        'LegacyBaseline',
        'EnhancedGreedy',
        'GreedyRegret2',
        'GreedyRegretALNS',
    ];

    const aggregateByAlgorithm = {} as Record<BenchmarkAlgorithmVariant, AlgorithmBenchmarkMetrics>;

    for (const alg of variants) {
        let sumValidRate = 0;
        let totalValidShared = 0;
        let totalFalseShared = 0;
        let sumDetour = 0;
        let sumWait = 0;
        let sumKm = 0;
        let sumTimeMs = 0;
        let sumSatisfaction = 0;
        let sumSharedPools = 0;
        let sumTotalPools = 0;

        for (const sc of scenarios) {
            const m = sc.resultsByAlgorithm[alg];
            sumValidRate += m.validMatchRatePercent;
            totalValidShared += m.validSharedPassengerCount;
            totalFalseShared += m.falseMatchedPassengerCount;
            sumDetour += m.averageDetourMinutes;
            sumWait += m.averageWaitingMinutes;
            sumKm += m.totalVehicleKm;
            sumTimeMs += m.computationTimeMs;
            sumSatisfaction += m.passengerSatisfactionProxy;
            sumSharedPools += m.sharedPoolCount;
            sumTotalPools += m.totalPoolCount;
        }

        const count = Math.max(1, scenarios.length);
        const totalAttemptedShared = totalValidShared + totalFalseShared;

        aggregateByAlgorithm[alg] = {
            algorithmId: alg,
            validMatchRatePercent: Number((sumValidRate / count).toFixed(1)),
            falseMatchRatePercent:
                totalAttemptedShared > 0
                    ? Number(((totalFalseShared / totalAttemptedShared) * 100).toFixed(1))
                    : 0,
            averageDetourMinutes: Number((sumDetour / count).toFixed(2)),
            averageWaitingMinutes: Number((sumWait / count).toFixed(2)),
            totalVehicleKm: Number(sumKm.toFixed(2)),
            computationTimeMs: Number(sumTimeMs.toFixed(2)),
            passengerSatisfactionProxy: Number((sumSatisfaction / count).toFixed(1)),
            validSharedPassengerCount: totalValidShared,
            falseMatchedPassengerCount: totalFalseShared,
            sharedPoolCount: sumSharedPools,
            totalPoolCount: sumTotalPools,
        };
    }

    return {
        scenarios,
        aggregateByAlgorithm,
    };
};
