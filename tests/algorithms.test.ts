import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    benchmarkPDTSP,
    buildStopsAndDistanceMatrix,
    calculateCorridorShapleyBreakdown,
    calculateShapleyFares,
    compareRoutingAlgorithms,
    haversineDistanceKm,
    isValidPDTSPOrder,
    PDTSPRequest,
    PRESET_PDTSP_SCENARIOS,
    repairToFeasiblePDTSPOrder,
    solveOptimalDriverMatching,
    TURKEY_CITIES,
    TURKEY_HIGHWAY_GRAPH,
} from '../src/algorithms';
import {
    buildCurvedCorridorPolyline,
    interpolateAlongPolyline,
} from '../src/services/roadGeometryService';

describe('1. A* (Haversine) & Dijkstra Karayolu Grafı Doğrulaması', () => {
    it('graf üzerindeki tüm karayolu kenarları Haversine kuş uçuşu mesafesinden büyük veya eşittir (Admissible & Consistent Heuristic)', () => {
        for (const [cityA, neighbors] of Object.entries(TURKEY_HIGHWAY_GRAPH)) {
            const coordA = TURKEY_CITIES[cityA];
            assert.ok(coordA, `${cityA} koordinatı eksik`);
            for (const [cityB, roadKm] of Object.entries(neighbors)) {
                const coordB = TURKEY_CITIES[cityB];
                assert.ok(coordB, `${cityB} koordinatı eksik`);
                const directKm = haversineDistanceKm(coordA, coordB);
                assert.ok(
                    roadKm + 1e-6 >= directKm,
                    `Sezgisel kabul edilebilirlik ihlali: ${cityA}->${cityB} (${roadKm} < ${directKm})`
                );
            }
        }
    });

    it('tüm 380 yönlü şehir çiftinde A* ve Dijkstra birebir aynı optimal mesafeyi bulur (%100 Optimalite)', () => {
        const cities = Object.keys(TURKEY_HIGHWAY_GRAPH);
        assert.equal(cities.length, 20);

        let pairCount = 0;
        let totalReductionPercent = 0;

        for (const origin of cities) {
            for (const destination of cities) {
                if (origin === destination) continue;
                pairCount++;
                const cmp = compareRoutingAlgorithms(origin, destination);
                assert.equal(
                    cmp.isOptimalEqual,
                    true,
                    `${origin} -> ${destination} için A* (${cmp.aStar.distance}) != Dijkstra (${cmp.dijkstra.distance})`
                );
                assert.ok(cmp.aStar.distance > 0);
                assert.ok(cmp.aStar.visitedNodes <= cmp.dijkstra.visitedNodes);
                totalReductionPercent += cmp.nodeReductionPercent;
            }
        }

        assert.equal(pairCount, 380);
        const avgReduction = totalReductionPercent / pairCount;
        assert.ok(
            avgReduction >= 45,
            `Ortalama düğüm tarama kazancı beklentinin altında: %${avgReduction.toFixed(1)}`
        );
    });
});

describe('2. PDPTW (Öncelik + Kapasite + Zaman Penceresi) & OX1 Genetik Algoritma', () => {
    it('isValidPDTSPOrder öncelik (iniş < biniş) ve koltuk kapasitesi aşımı ihlallerini yakalar', () => {
        const scenario = PRESET_PDTSP_SCENARIOS[0];
        const { stops } = buildStopsAndDistanceMatrix(scenario.driverStart, scenario.requests);

        const validSequential = Array.from({ length: stops.length }, (_, idx) => idx);
        assert.equal(isValidPDTSPOrder(validSequential, stops, 4), true);

        // İlk yolcunun inişini (1) binişinden (0) önceye koy -> Öncelik ihlali
        const precedenceBroken = [...validSequential];
        [precedenceBroken[0], precedenceBroken[1]] = [precedenceBroken[1], precedenceBroken[0]];
        assert.equal(isValidPDTSPOrder(precedenceBroken, stops, 4), false);

        // 5 yolcunun tamamını hiç indirmeden arka arkaya bindir (0,2,4,6,8) -> 4 koltuk kapasite aşımı!
        const capacityOverflow = [0, 2, 4, 6, 8, 1, 3, 5, 7, 9];
        assert.equal(isValidPDTSPOrder(capacityOverflow, stops, 4), false);
        assert.equal(isValidPDTSPOrder(capacityOverflow, stops, 5), true);
    });

    it('repairToFeasiblePDTSPOrder rastgele bozuk kromozomları %100 geçerli PDTSP rotalarına onarır', () => {
        for (const sc of PRESET_PDTSP_SCENARIOS) {
            const { stops } = buildStopsAndDistanceMatrix(sc.driverStart, sc.requests);
            for (let trial = 0; trial < 35; trial++) {
                const shuffled = Array.from({ length: stops.length }, (_, i) => i).sort(
                    (a, b) => ((a * 31 + trial * 17) % 19) - ((b * 29 + trial * 13) % 19)
                );
                const repaired = repairToFeasiblePDTSPOrder(shuffled, stops, 2);
                assert.equal(
                    isValidPDTSPOrder(repaired, stops, 2),
                    true,
                    `${sc.id} senaryosunda kapasite=2 onarımı başarısız`
                );
            }
        }
    });

    it('5 algoritmanın tamamı (Greedy-NN, 2-Opt+, SA, GeneticAlgorithm, ACO) tüm senaryo ve kapasitelerde kısıt uyumludur', () => {
        for (const sc of PRESET_PDTSP_SCENARIOS) {
            for (const cap of [2, 3, 4, 6]) {
                for (const tw of [false, true]) {
                    const report = benchmarkPDTSP(sc.driverStart, sc.requests, cap, 20261224, tw);
                    assert.equal(report.algorithms.length, 5);
                    for (const sol of report.algorithms) {
                        assert.equal(sol.isFeasible, true, `${sol.algorithmId} kısıt ihlali yaptı`);
                        assert.ok(sol.maxLoadObserved <= cap);
                        assert.equal(sol.orderedSteps.length, sc.requests.length * 2);
                    }
                }
            }
        }
    });

    it('metasezgisel çözücüler (SA, OX1 GA, ACO) sıralı sürüşe göre en az %35 mesafe tasarrufu sağlar', () => {
        for (const sc of PRESET_PDTSP_SCENARIOS) {
            const report = benchmarkPDTSP(sc.driverStart, sc.requests, 4, 20261224, false);
            for (const id of ['SimulatedAnnealing', 'GeneticAlgorithm', 'ACO'] as const) {
                const sol = report.algorithms.find((a) => a.algorithmId === id);
                assert.ok(sol);
                assert.ok(
                    sol.improvementVsSequentialPercent >= 35,
                    `${sc.id} - ${id} tasarruf oranı düşük: %${sol.improvementVsSequentialPercent}`
                );
            }
        }
    });

    it('İstanbul senaryosunda metasezgisel çözücüler Croes 2-Opt öncelik-tersleme yerel minimumundan kaçar', () => {
        const istanbul = PRESET_PDTSP_SCENARIOS[0];
        const report = benchmarkPDTSP(istanbul.driverStart, istanbul.requests, 4, 20261224, false);
        const twoOpt = report.algorithms.find((a) => a.algorithmId === '2-Opt+')!;
        const ga = report.algorithms.find((a) => a.algorithmId === 'GeneticAlgorithm')!;
        const sa = report.algorithms.find((a) => a.algorithmId === 'SimulatedAnnealing')!;
        const aco = report.algorithms.find((a) => a.algorithmId === 'ACO')!;

        assert.ok(ga.totalDistanceKm <= twoOpt.totalDistanceKm);
        assert.ok(sa.totalDistanceKm < twoOpt.totalDistanceKm);
        assert.ok(aco.totalDistanceKm < twoOpt.totalDistanceKm);
    });

    it('PDPTW zaman penceresi modu açıldığında SLA uyumu yükselir ve toplam yolcu gecikmesi düşer', () => {
        for (const sc of PRESET_PDTSP_SCENARIOS) {
            const offReport = benchmarkPDTSP(sc.driverStart, sc.requests, 4, 20261224, false);
            const onReport = benchmarkPDTSP(sc.driverStart, sc.requests, 4, 20261224, true);

            assert.ok(
                onReport.bestSolution.totalLatenessMinutes <=
                    offReport.bestSolution.totalLatenessMinutes,
                `${sc.id}: TW=ON gecikmesi (${onReport.bestSolution.totalLatenessMinutes}) > TW=OFF (${offReport.bestSolution.totalLatenessMinutes})`
            );
            assert.ok(
                onReport.bestSolution.slaCompliancePercent >=
                    offReport.bestSolution.slaCompliancePercent
            );
        }

        const izmirTw = benchmarkPDTSP(
            PRESET_PDTSP_SCENARIOS[2].driverStart,
            PRESET_PDTSP_SCENARIOS[2].requests,
            4,
            20261224,
            true
        );
        assert.equal(izmirTw.bestSolution.slaCompliancePercent, 100);
        assert.equal(izmirTw.bestSolution.totalLatenessMinutes, 0);
    });

    it('aynı PRNG tohumu (seed) ile çalıştırıldığında metasezgisel sonuçlar %100 tekrarlanabilirdir', () => {
        const sc = PRESET_PDTSP_SCENARIOS[0];
        const run1 = benchmarkPDTSP(sc.driverStart, sc.requests, 4, 987654, true);
        const run2 = benchmarkPDTSP(sc.driverStart, sc.requests, 4, 987654, true);

        run1.algorithms.forEach((alg, idx) => {
            assert.equal(alg.totalDistanceKm, run2.algorithms[idx].totalDistanceKm);
            assert.equal(alg.objectiveCost, run2.algorithms[idx].objectiveCost);
        });
    });
});

describe('3. Kuhn-Munkres (Macar Algoritması) & Shapley Değeri Oyun Teorisi', () => {
    it('Kuhn-Munkres O(N^3) eşleştirmesi asimetrik taleplerde Greedy FCFS atamadan daha düşük sistem maliyeti bulur', () => {
        const drivers = [
            {
                driverId: 'd1',
                fullName: 'Sürücü 1',
                vehicleType: 'Sedan',
                rating: 4.9,
                location: { latitude: 41.0, longitude: 29.0 },
            },
            {
                driverId: 'd2',
                fullName: 'Sürücü 2',
                vehicleType: 'Sedan',
                rating: 4.9,
                location: { latitude: 41.004, longitude: 29.004 },
            },
        ];
        // Talep-1 d1'e çok yakın ama d2'ye de makul; Talep-2 yalnızca d1'e yakın, d2'ye çok uzak!
        // Greedy FCFS önce Talep-1'e d1'i verir ve Talep-2'yi uzak d2'ye mahkum eder; Macar algoritması tersini atar.
        const requests = [
            {
                requestId: 'r1',
                passengerName: 'Yolcu 1',
                pickup: { latitude: 41.001, longitude: 29.001 },
                dropoff: { latitude: 41.02, longitude: 29.02 },
            },
            {
                requestId: 'r2',
                passengerName: 'Yolcu 2',
                pickup: { latitude: 40.985, longitude: 28.985 },
                dropoff: { latitude: 41.01, longitude: 29.01 },
            },
        ];

        const matching = solveOptimalDriverMatching(drivers, requests);
        assert.equal(matching.assignments.length, 2);
        assert.ok(matching.hungarianTotalCost < matching.greedyTotalCost);
        assert.ok(matching.costReductionPercent > 0);
    });

    it('Shapley Değeri tüm senaryolarda Verimlilik ve Bireysel Rasyonellik aksiyomlarını doğrular', () => {
        for (const sc of PRESET_PDTSP_SCENARIOS) {
            const shapley = calculateShapleyFares(
                sc.driverStart,
                sc.requests,
                'Sedan',
                sc.vehicleCapacity
            );
            assert.equal(shapley.coalitionCountEvaluated, 1 << sc.requests.length);
            assert.equal(shapley.efficiencyVerified, true);
            assert.equal(shapley.individualRationalityVerified, true);
            assert.ok(shapley.totalSharedCostTL <= shapley.totalSoloFaresTL);
        }
    });

    it('Shapley Simetri Aksiyomu: aynı biniş ve iniş noktasına sahip iki özdeş yolcu eşit ücret öder', () => {
        const start = { latitude: 39.9208, longitude: 32.8541 };
        const twinRequests: PDTSPRequest[] = [
            {
                id: 'twin-1',
                passengerName: 'İkiz Yolcu 1',
                seats: 1,
                pickup: { label: 'Kızılay', latitude: 39.922, longitude: 32.855 },
                dropoff: { label: 'ODTÜ', latitude: 39.8915, longitude: 32.7847 },
            },
            {
                id: 'twin-2',
                passengerName: 'İkiz Yolcu 2',
                seats: 1,
                pickup: { label: 'Kızılay', latitude: 39.922, longitude: 32.855 },
                dropoff: { label: 'ODTÜ', latitude: 39.8915, longitude: 32.7847 },
            },
        ];

        const shapley = calculateShapleyFares(start, twinRequests, 'Sedan', 4);
        assert.equal(shapley.shares.length, 2);
        assert.equal(shapley.shares[0].shapleyFareTL, shapley.shares[1].shapleyFareTL);
        assert.ok(shapley.shares[0].shapleyFareTL < shapley.shares[0].soloFareTL);
    });

    it('Koridor Shapley paylaşımında ortak yolcu sayısı arttıkça kişi başı ücret monoton olarak düşer', () => {
        const route = ['İstanbul', 'Kocaeli', 'Bursa', 'İzmir'];
        const solo = calculateCorridorShapleyBreakdown(route, 'İstanbul', 'Bursa', 'Sedan', [], 600)!;
        const withOne = calculateCorridorShapleyBreakdown(
            route,
            'İstanbul',
            'Bursa',
            'Sedan',
            [{ origin: 'İstanbul', destination: 'İzmir' }],
            600
        )!;
        const withTwo = calculateCorridorShapleyBreakdown(
            route,
            'İstanbul',
            'Bursa',
            'Sedan',
            [
                { origin: 'İstanbul', destination: 'İzmir' },
                { origin: 'İstanbul', destination: 'Bursa' },
            ],
            600
        )!;

        assert.ok(withOne.shapleySharedPriceTL < solo.shapleySharedPriceTL);
        assert.ok(withTwo.shapleySharedPriceTL < withOne.shapleySharedPriceTL);
    });
});

describe('4. Kavisli Karayolu Koridoru & Canlı ETA Polyline Enterpolasyonu', () => {
    it('buildCurvedCorridorPolyline başlangıç/bitiş koordinatlarını korur ve ara kavis noktaları üretir', () => {
        const pts = [
            { latitude: 40.9909, longitude: 29.0233 },
            { latitude: 41.042, longitude: 29.0067 },
            { latitude: 41.1055, longitude: 29.0254 },
        ];
        const curved = buildCurvedCorridorPolyline(pts, 12);
        assert.ok(curved.length > pts.length * 4);
        assert.deepEqual(curved[0], pts[0]);
        assert.deepEqual(curved[curved.length - 1], pts[pts.length - 1]);
    });

    it('interpolateAlongPolyline [0 -> 0.5 -> 1] ilerlemesinde kalan mesafeyi monoton azaltır', () => {
        const poly = buildCurvedCorridorPolyline([
            { latitude: 39.9208, longitude: 32.8541 },
            { latitude: 39.8915, longitude: 32.7847 },
        ]);
        const s0 = interpolateAlongPolyline(poly, 0);
        const sMid = interpolateAlongPolyline(poly, 0.5);
        const sEnd = interpolateAlongPolyline(poly, 1);

        assert.equal(s0.traveledKm, 0);
        assert.ok(s0.remainingKm > sMid.remainingKm);
        assert.equal(sEnd.remainingKm, 0);
        assert.deepEqual(sEnd.position, poly[poly.length - 1]);
    });
});
