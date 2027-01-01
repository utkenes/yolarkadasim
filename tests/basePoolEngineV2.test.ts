import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    BASE_POOL_BENCHMARK_SCENARIOS,
    BasePoolPassengerRequest,
    buildDirectedTravelMatrix,
    buildIndexedMasterMatrix,
    calculateMultiComponentShapleyV2,
    createPoolProblemInstance,
    discretizePassengerCorridor,
    evaluateHardPDPTWRoute,
    evaluatePairwiseRouteCompatibility,
    evaluatePoolQualityScore,
    extractPoolStopPoints,
    mergeEngineConfig,
    reoptimizePoolOnDynamicEvent,
    runFullBasePoolBenchmarkSuite,
    solveBatchPoolsALNS,
    solveBatchPoolsRegretInsertion,
    solveOptimalSinglePoolOrder,
    tryAdmitRequestToActivePool,
} from '../src/algorithms';

describe('5. P0 — Asimetrik Matris, Sert PDPTW Kısıtları & Yönlü Adaptif Koridor (O_A, O_B)', () => {
    it('bölünmüş yol ve şerit yönü (heading) varlığında mesafe/süre matrisi asimetriktir (D[i][j] != D[j][i])', () => {
        const eastboundLane = {
            latitude: 39.868,
            longitude: 33.462,
            headingDeg: 100,
            roadClass: 'arterial' as const,
        };
        const aheadSameLane = {
            latitude: 39.864,
            longitude: 33.478,
            headingDeg: 100,
            roadClass: 'arterial' as const,
        };

        const matrix = buildDirectedTravelMatrix([eastboundLane, aheadSameLane]);
        // İleri yönde akış doğrudan giderken, aynı şeritten geriye dönmek U-dönüş maliyeti içerir
        assert.ok(
            matrix.distanceKm[1][0] > matrix.distanceKm[0][1] + 0.5,
            `Geriye U-dönüş (${matrix.distanceKm[1][0]} km) ileri akıştan (${matrix.distanceKm[0][1]} km) uzun olmalı`
        );
        assert.ok(matrix.durationMinutes[1][0] > matrix.durationMinutes[0][1] + 1.0);
    });

    it('Hard Constraint Gate zaman penceresi gecikmesini, kapasite aşımını ve bireysel sapma sınırını kesin reddeder ve ağırlıklı skor geçersiz eşleşmeyi kurtaramaz', () => {
        const reqA: BasePoolPassengerRequest = {
            id: 'a',
            passengerName: 'Yolcu A',
            seats: 2,
            pickup: { label: 'P_A', latitude: 39.873, longitude: 33.453, earliestMinute: 0, latestMinute: 10 },
            dropoff: { label: 'D_A', latitude: 39.846, longitude: 33.515, earliestMinute: 6, latestMinute: 16 },
        };
        const reqB: BasePoolPassengerRequest = {
            id: 'b',
            passengerName: 'Yolcu B',
            seats: 2,
            pickup: { label: 'P_B', latitude: 39.895, longitude: 33.485, earliestMinute: 0, latestMinute: 10 },
            dropoff: { label: 'D_B', latitude: 39.845, longitude: 33.516, earliestMinute: 6, latestMinute: 15 },
        };

        const matrix = buildDirectedTravelMatrix(extractPoolStopPoints([reqA, reqB]));
        const instance = createPoolProblemInstance([reqA, reqB], matrix);

        // 1) Kapasite = 3 iken 2+2 = 4 koltuk binişi [0, 2, 1, 3] kapasite ihlali vermeli
        const capEval = evaluateHardPDPTWRoute([0, 2, 1, 3], instance, { vehicleCapacity: 3 });
        assert.equal(capEval.isFeasible, false);
        assert.ok(capEval.violations.some((v) => v.code === 'CAPACITY_EXCEEDED'));

        // Ağırlıklı skor geçersiz rotaya KESİNLİKLE -Infinity vermeli
        const quality = evaluatePoolQualityScore(instance, capEval, [], mergeEngineConfig());
        assert.equal(quality.isValid, false);
        assert.equal(quality.totalScore, -Infinity);
    });

    it('asimetrik ortak rota metrikleri (O_A != O_B) uzun rota üzerindeki kısa yol üstü rotayı doğru ayırt eder ve ters yönlü paralel rotaya 0 ortaklık verir', () => {
        const longReq: BasePoolPassengerRequest = {
            id: 'long-20km',
            passengerName: 'Uzun 20km',
            seats: 1,
            pickup: { label: 'Batı Uç', latitude: 39.88, longitude: 33.36, earliestMinute: 0, latestMinute: 15 },
            dropoff: { label: 'Doğu Uç', latitude: 39.845, longitude: 33.56, earliestMinute: 15, latestMinute: 45 },
        };
        const shortNestedReq: BasePoolPassengerRequest = {
            id: 'short-6km',
            passengerName: 'Kısa 6km Yol Üstü',
            seats: 1,
            pickup: { label: 'Yenişehir', latitude: 39.865, longitude: 33.45, earliestMinute: 5, latestMinute: 25 },
            dropoff: { label: 'Merkez', latitude: 39.854, longitude: 33.51, earliestMinute: 10, latestMinute: 35 },
        };
        const oppositeReq: BasePoolPassengerRequest = {
            id: 'opposite',
            passengerName: 'Ters Yön',
            seats: 1,
            pickup: { label: 'Merkez', latitude: 39.854, longitude: 33.51, earliestMinute: 5, latestMinute: 25 },
            dropoff: { label: 'Yenişehir', latitude: 39.865, longitude: 33.45, earliestMinute: 10, latestMinute: 35 },
        };

        const corLong = discretizePassengerCorridor(longReq);
        const corShort = discretizePassengerCorridor(shortNestedReq);
        const corOpp = discretizePassengerCorridor(oppositeReq);

        const nestedCompat = evaluatePairwiseRouteCompatibility(
            longReq,
            corLong,
            shortNestedReq,
            corShort
        );
        // Kısa rota için ortaklık oranı (O_B) yüksekken uzun rota için (O_A) daha düşüktür -> O_B > O_A
        assert.ok(
            nestedCompat.overlapRatioB > nestedCompat.overlapRatioA,
            `Beklenen O_B (${nestedCompat.overlapRatioB}) > O_A (${nestedCompat.overlapRatioA})`
        );
        assert.ok(nestedCompat.nestedOverlapRatio >= 0.65);
        assert.equal(nestedCompat.isCandidateViable, true);

        const oppCompat = evaluatePairwiseRouteCompatibility(
            shortNestedReq,
            corShort,
            oppositeReq,
            corOpp
        );
        assert.equal(oppCompat.commonDirectedLengthKm, 0);
        assert.equal(oppCompat.isCandidateViable, false);
    });
});

describe('6. P1 — Dinamik Havuz Marjinal Deneyim Koruması & Olay Güdümlü Re-Optimizasyon', () => {
    it('mevcut yolcuların deneyimini aşırı kötüleştiren (örn. yanal sapma ekleyen) yeni yolcu havuza kabul edilmez', () => {
        const reqA: BasePoolPassengerRequest = {
            id: 'p-a',
            passengerName: 'A',
            seats: 1,
            pickup: { label: 'Yahşihan', latitude: 39.873, longitude: 33.453, earliestMinute: 0, latestMinute: 15 },
            dropoff: { label: 'Merkez Doğu', latitude: 39.845, longitude: 33.525, earliestMinute: 8, latestMinute: 35 },
        };
        const reqB: BasePoolPassengerRequest = {
            id: 'p-b',
            passengerName: 'B',
            seats: 1,
            pickup: { label: 'Yenişehir', latitude: 39.87, longitude: 33.465, earliestMinute: 2, latestMinute: 16 },
            dropoff: { label: 'Merkez Meydan', latitude: 39.846, longitude: 33.515, earliestMinute: 8, latestMinute: 35 },
        };
        // D yolcusu ana koridordan kuzeye ciddi sapma yaptırıyor
        const reqDisruptive: BasePoolPassengerRequest = {
            id: 'p-disrupt',
            passengerName: 'D (Aşırı Sapma)',
            seats: 1,
            pickup: { label: 'Uzak Kuzey Mahalle', latitude: 39.915, longitude: 33.485, earliestMinute: 3, latestMinute: 20 },
            dropoff: { label: 'Güney Sanayi', latitude: 39.818, longitude: 33.505, earliestMinute: 10, latestMinute: 40 },
        };

        const corridors = new Map();
        const indexedAB = buildIndexedMasterMatrix([reqA, reqB]);
        const poolAB = solveOptimalSinglePoolOrder('pool_1', [reqA, reqB], indexedAB, corridors);
        assert.ok(poolAB);
        assert.equal(poolAB.feasibility.isFeasible, true);

        const combinedMat = buildDirectedTravelMatrix(
            extractPoolStopPoints([reqA, reqB, reqDisruptive])
        );
        const decision = tryAdmitRequestToActivePool(poolAB, reqDisruptive, combinedMat, corridors);
        assert.equal(decision.accepted, false);
    });

    it('ara yolcu iptal ettiğinde (PASSENGER_CANCELLED) havuz rotası dinamik olarak kısalır', () => {
        const reqA: BasePoolPassengerRequest = {
            id: 'c-a',
            passengerName: 'A',
            seats: 1,
            pickup: { label: 'Yahşihan', latitude: 39.874, longitude: 33.452, earliestMinute: 0, latestMinute: 15 },
            dropoff: { label: 'Merkez', latitude: 39.846, longitude: 33.516, earliestMinute: 8, latestMinute: 34 },
        };
        const reqB: BasePoolPassengerRequest = {
            id: 'c-b-detour',
            passengerName: 'B (Yanal Cep)',
            seats: 1,
            pickup: { label: 'Kuzey Cep', latitude: 39.869, longitude: 33.476, earliestMinute: 2, latestMinute: 18 },
            dropoff: { label: 'Sanayi Cep', latitude: 39.857, longitude: 33.502, earliestMinute: 8, latestMinute: 32 },
        };
        const reqC: BasePoolPassengerRequest = {
            id: 'c-c',
            passengerName: 'C',
            seats: 1,
            pickup: { label: 'Kampüs Doğu', latitude: 39.869, longitude: 33.465, earliestMinute: 2, latestMinute: 16 },
            dropoff: { label: 'Meydan', latitude: 39.845, longitude: 33.515, earliestMinute: 8, latestMinute: 34 },
        };

        const corridors = new Map();
        const indexed = buildIndexedMasterMatrix([reqA, reqB, reqC]);
        const pool3 = solveOptimalSinglePoolOrder('pool_c', [reqA, reqB, reqC], indexed, corridors);
        assert.ok(pool3);

        const reopt = reoptimizePoolOnDynamicEvent(
            pool3,
            { type: 'PASSENGER_CANCELLED', cancelledRequestId: 'c-b-detour' },
            corridors
        );
        assert.equal(reopt.acceptedChange, true);
        assert.ok(reopt.updatedPool);
        assert.equal(reopt.updatedPool.requests.length, 2);
        assert.ok(
            reopt.updatedPool.feasibility.totalVehicleDistanceKm <
                pool3.feasibility.totalVehicleDistanceKm,
            'İptal sonrası kalan araç mesafesi azalmalı'
        );
    });
});

describe('7. P2 — Çok Bileşenli Shapley v2 Adalet ve Aksiyom Testleri', () => {
    it('eşit mesafeli iki yolcudan ana rotadan sapma (ek süre + km) yaptıran yolcu Shapley v2 modelinde daha yüksek pay öder', () => {
        const anchorLong: BasePoolPassengerRequest = {
            id: 'sh-anchor',
            passengerName: 'Ana Koridor Yolcusu',
            seats: 1,
            pickup: { label: 'Başlangıç', latitude: 39.875, longitude: 33.445, earliestMinute: 0, latestMinute: 15 },
            dropoff: { label: 'Bitiş', latitude: 39.845, longitude: 33.525, earliestMinute: 10, latestMinute: 40 },
        };
        const cleanOnRoute: BasePoolPassengerRequest = {
            id: 'sh-clean',
            passengerName: 'A (Tam Yol Üstü - Sıfır Sapma)',
            seats: 1,
            pickup: { label: 'Koridor Üstü Alış', latitude: 39.866, longitude: 33.469, earliestMinute: 2, latestMinute: 20 },
            dropoff: { label: 'Koridor Üstü İniş', latitude: 39.854, longitude: 33.501, earliestMinute: 6, latestMinute: 35 },
        };
        const sideDetourRider: BasePoolPassengerRequest = {
            id: 'sh-detour',
            passengerName: 'B (Yan Sokak Sapmalı)',
            seats: 1,
            pickup: {
                label: 'Yan Mahalle (Yavaş Sokak)',
                latitude: 39.876,
                longitude: 33.474,
                roadClass: 'dense_urban',
                earliestMinute: 2,
                latestMinute: 22,
            },
            dropoff: {
                label: 'Güney Yan Sokak',
                latitude: 39.844,
                longitude: 33.496,
                roadClass: 'dense_urban',
                earliestMinute: 8,
                latestMinute: 38,
            },
        };

        const reqs = [anchorLong, cleanOnRoute, sideDetourRider];
        const mat = buildDirectedTravelMatrix(extractPoolStopPoints(reqs));
        const report = calculateMultiComponentShapleyV2(reqs, mat);

        assert.equal(report.efficiencyVerified, true);
        assert.equal(report.individualRationalityVerified, true);

        const shareClean = report.shares.find((s) => s.requestId === 'sh-clean')!;
        const shareDetour = report.shares.find((s) => s.requestId === 'sh-detour')!;

        assert.ok(
            shareDetour.shapleyFareTL > shareClean.shapleyFareTL,
            `Sapma yaratan B (${shareDetour.shapleyFareTL} TL) tam yol üstü A'dan (${shareClean.shapleyFareTL} TL) fazla ödemeli`
        );
        assert.ok(
            shareDetour.marginalDurationComponentTL > shareClean.marginalDurationComponentTL
        );
    });
});

describe('8. P3 — 8 Senaryolu Base Pool Benchmark Engine & 4 Algoritma Kıyaslaması', () => {
    it('8/8 senaryonun tamamında v2 motorları %0 False Match üretir ve ALNS en düşük toplam araç km ile en yüksek memnuniyeti sağlar', () => {
        const suite = runFullBasePoolBenchmarkSuite();
        assert.equal(suite.scenarios.length, 8);

        const legacy = suite.aggregateByAlgorithm.LegacyBaseline;
        const greedy = suite.aggregateByAlgorithm.EnhancedGreedy;
        const regret = suite.aggregateByAlgorithm.GreedyRegret2;
        const alns = suite.aggregateByAlgorithm.GreedyRegretALNS;

        // 1) Eski algoritma ters yön / zaman uyumsuzluğu tuzaklarında False Match üretirken v2 motorları %0 False Match üretir!
        assert.ok(
            legacy.falseMatchRatePercent > 0,
            `LegacyBaseline tuzak senaryolarda false match üretmeliydi (${legacy.falseMatchRatePercent}%)`
        );
        assert.equal(greedy.falseMatchRatePercent, 0);
        assert.equal(regret.falseMatchRatePercent, 0);
        assert.equal(alns.falseMatchRatePercent, 0);

        // 2) Yol üstü (Senaryo 2), Ters Yön (Senaryo 3) ve Zaman Uyumsuzluğu (Senaryo 5) doğrulaması
        const scEnRoute = suite.scenarios.find((s) => s.scenarioId === 'en-route-nested')!;
        assert.equal(scEnRoute.resultsByAlgorithm.GreedyRegretALNS.validMatchRatePercent, 100);

        const scOpposite = suite.scenarios.find((s) => s.scenarioId === 'opposite-direction')!;
        assert.equal(scOpposite.resultsByAlgorithm.GreedyRegretALNS.falseMatchedPassengerCount, 0);
        assert.equal(scOpposite.resultsByAlgorithm.GreedyRegretALNS.sharedPoolCount, 0);

        const scTimeMismatch = suite.scenarios.find((s) => s.scenarioId === 'time-mismatch')!;
        assert.equal(scTimeMismatch.resultsByAlgorithm.GreedyRegretALNS.falseMatchedPassengerCount, 0);

        // 3) Yoğun talep ve genel toplamda ALNS <= Regret-2 <= EnhancedGreedy araç km sıralaması
        assert.ok(
            alns.totalVehicleKm <= regret.totalVehicleKm + 1e-3,
            `ALNS km (${alns.totalVehicleKm}) <= Regret-2 km (${regret.totalVehicleKm}) olmalı`
        );
        assert.ok(
            regret.totalVehicleKm <= greedy.totalVehicleKm + 1e-3,
            `Regret-2 km (${regret.totalVehicleKm}) <= Greedy km (${greedy.totalVehicleKm}) olmalı`
        );
        assert.ok(
            alns.passengerSatisfactionProxy > legacy.passengerSatisfactionProxy,
            `ALNS memnuniyet (${alns.passengerSatisfactionProxy}) > Legacy (${legacy.passengerSatisfactionProxy}) olmalı`
        );

        // 4) Hesaplama süresi tüm 8 senaryo toplamında makul (< 500 ms) kalmalı
        assert.ok(
            alns.computationTimeMs < 500,
            `ALNS toplam çalışma süresi çok yüksek: ${alns.computationTimeMs} ms`
        );
    });

    it('yoğun talep (Senaryo 6) altında Regret/ALNS eşleştirmesi tamamı geçerli paylaşımlı havuzlarla solo sürüşe göre ciddi km tasarrufu sağlar', () => {
        const hdSpec = BASE_POOL_BENCHMARK_SCENARIOS.find(
            (s) => s.id === 'high-demand-batch'
        )!;
        const regretOut = solveBatchPoolsRegretInsertion(hdSpec.requests);
        const alnsOut = solveBatchPoolsALNS(hdSpec.requests);

        assert.ok(alnsOut.sharedPools.length >= 3);
        assert.ok(alnsOut.totalVehicleDistanceKm <= regretOut.totalVehicleDistanceKm + 1e-3);
        assert.ok(
            alnsOut.totalVehicleDistanceKm < alnsOut.totalSoloBaselineDistanceKm * 0.72,
            `Yoğun talepte en az %28 km tasarrufu bekleniyordu (${alnsOut.totalVehicleDistanceKm} vs ${alnsOut.totalSoloBaselineDistanceKm})`
        );
    });
});
