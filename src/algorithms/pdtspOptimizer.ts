import { GeoPoint, urbanRoadDistanceKm } from './geoGraph';

export interface LabeledLocation extends GeoPoint {
    label: string;
}

export interface PDTSPRequest {
    id: string;
    passengerName: string;
    seats: number;
    pickup: LabeledLocation;
    dropoff: LabeledLocation;
}

export interface PDTSPStop extends LabeledLocation {
    stopId: string;
    requestId: string;
    passengerName: string;
    type: 'pickup' | 'dropoff';
    deltaLoad: number;
    requestIndex: number;
    pairedStopIndex: number;
}

export interface OrderedStopStep {
    stepNumber: number;
    stop: PDTSPStop;
    legDistanceKm: number;
    cumulativeDistanceKm: number;
    loadAfterStop: number;
}

export type PDTSPAlgorithmId = 'Sequential' | 'Greedy-NN' | '2-Opt+' | 'SimulatedAnnealing' | 'ACO';

export interface PDTSPRouteResult {
    algorithmId: PDTSPAlgorithmId;
    algorithmName: string;
    complexity: string;
    totalDistanceKm: number;
    estimatedMinutes: number;
    executionTimeMs: number;
    iterations: number;
    maxLoadObserved: number;
    vehicleCapacity: number;
    isFeasible: boolean;
    improvementVsSequentialPercent: number;
    improvementVsGreedyPercent: number;
    fuelSavedLiters: number;
    co2SavedKg: number;
    orderedSteps: OrderedStopStep[];
    polylineCoordinates: GeoPoint[];
    convergenceHistoryKm: number[];
}

export interface PDTSPBenchmarkReport {
    driverStart: LabeledLocation;
    vehicleCapacity: number;
    requestCount: number;
    stopCount: number;
    baselineSequential: PDTSPRouteResult;
    algorithms: PDTSPRouteResult[];
    bestSolution: PDTSPRouteResult;
}

export interface PDTSPPresetScenario {
    id: string;
    title: string;
    city: string;
    description: string;
    vehicleCapacity: number;
    driverStart: LabeledLocation;
    requests: PDTSPRequest[];
}

const nowMs = (): number => {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
};

/**
 * Tekrarlanabilir metasezgisel testler için deterministik PRNG (Mulberry32)
 */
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

export const buildStopsAndDistanceMatrix = (
    driverStart: GeoPoint,
    requests: PDTSPRequest[]
): { stops: PDTSPStop[]; distMatrix: number[][] } => {
    const stops: PDTSPStop[] = [];

    requests.forEach((req, rIdx) => {
        const seats = Math.max(1, req.seats || 1);
        const pickupIndex = rIdx * 2;
        const dropoffIndex = rIdx * 2 + 1;

        stops.push({
            stopId: `${req.id}-P`,
            requestId: req.id,
            passengerName: req.passengerName,
            type: 'pickup',
            label: req.pickup.label,
            latitude: req.pickup.latitude,
            longitude: req.pickup.longitude,
            deltaLoad: seats,
            requestIndex: rIdx,
            pairedStopIndex: dropoffIndex,
        });

        stops.push({
            stopId: `${req.id}-D`,
            requestId: req.id,
            passengerName: req.passengerName,
            type: 'dropoff',
            label: req.dropoff.label,
            latitude: req.dropoff.latitude,
            longitude: req.dropoff.longitude,
            deltaLoad: -seats,
            requestIndex: rIdx,
            pairedStopIndex: pickupIndex,
        });
    });

    // Matris indeks 0 = driverStart, 1..2k = stops[0..2k-1]
    const allPoints: GeoPoint[] = [driverStart, ...stops];
    const m = allPoints.length;
    const distMatrix: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));

    for (let i = 0; i < m; i++) {
        for (let j = i + 1; j < m; j++) {
            const d = urbanRoadDistanceKm(allPoints[i], allPoints[j]);
            distMatrix[i][j] = d;
            distMatrix[j][i] = d;
        }
    }

    return { stops, distMatrix };
};

/**
 * Bir durak diziliminin (0..2k-1 permütasyonu) hem Öncelik (Pickup -> Dropoff)
 * hem de Araç Koltuk Kapasitesi (0 <= load <= capacity) kısıtlarını doğrulayan O(n) fonksiyon.
 */
export const isValidPDTSPOrder = (
    order: number[],
    stops: PDTSPStop[],
    vehicleCapacity: number,
    initialLoad = 0
): boolean => {
    const n = stops.length;
    if (order.length !== n) return false;

    const visited = new Uint8Array(n);
    const pickedUp = new Uint8Array(n >> 1);
    let load = initialLoad;

    for (let i = 0; i < n; i++) {
        const stopIdx = order[i];
        if (stopIdx < 0 || stopIdx >= n || visited[stopIdx]) return false;
        visited[stopIdx] = 1;

        const stop = stops[stopIdx];
        if (stop.type === 'pickup') {
            pickedUp[stop.requestIndex] = 1;
            load += stop.deltaLoad;
            if (load > vehicleCapacity) return false;
        } else {
            if (!pickedUp[stop.requestIndex]) return false;
            load += stop.deltaLoad; // negatif
            if (load < 0) return false;
        }
    }

    return true;
};

export const evaluateOrderDistance = (order: number[], distMatrix: number[][]): number => {
    if (order.length === 0) return 0;
    let total = distMatrix[0][order[0] + 1];
    for (let i = 0; i < order.length - 1; i++) {
        total += distMatrix[order[i] + 1][order[i + 1] + 1];
    }
    return total;
};

/**
 * Mevcut durumda ziyaret edilebilecek geçerli (kısıtları ihlal etmeyen) aday durakları döndürür.
 */
const getFeasibleNextStops = (
    stops: PDTSPStop[],
    visited: Uint8Array,
    pickedUp: Uint8Array,
    currentLoad: number,
    vehicleCapacity: number
): number[] => {
    const candidates: number[] = [];
    for (let i = 0; i < stops.length; i++) {
        if (visited[i]) continue;
        const stop = stops[i];
        if (stop.type === 'pickup') {
            if (currentLoad + stop.deltaLoad <= vehicleCapacity) {
                candidates.push(i);
            }
        } else if (pickedUp[stop.requestIndex]) {
            candidates.push(i);
        }
    }
    return candidates;
};

/**
 * 0. Taban Çizgisi: Optimize Edilmemiş Sıralı Sürüş (P1 -> D1 -> P2 -> D2 ...)
 */
const buildSequentialOrder = (stops: PDTSPStop[]): number[] =>
    Array.from({ length: stops.length }, (_, idx) => idx);

/**
 * 1. Kısıtlı En Yakın Komşu (Constrained Greedy Nearest Neighbor) — O(n^2)
 */
const runGreedyNearestNeighbor = (
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number
): { order: number[]; iterations: number; history: number[] } => {
    const n = stops.length;
    const visited = new Uint8Array(n);
    const pickedUp = new Uint8Array(n >> 1);
    const order: number[] = [];
    let currentMatrixNode = 0; // driverStart
    let currentLoad = 0;
    let iterations = 0;

    for (let step = 0; step < n; step++) {
        const candidates = getFeasibleNextStops(stops, visited, pickedUp, currentLoad, vehicleCapacity);
        let bestStop = candidates[0];
        let bestDist = Infinity;

        for (const cand of candidates) {
            iterations++;
            const d = distMatrix[currentMatrixNode][cand + 1];
            if (d < bestDist) {
                bestDist = d;
                bestStop = cand;
            }
        }

        order.push(bestStop);
        visited[bestStop] = 1;
        const chosen = stops[bestStop];
        if (chosen.type === 'pickup') {
            pickedUp[chosen.requestIndex] = 1;
        }
        currentLoad += chosen.deltaLoad;
        currentMatrixNode = bestStop + 1;
    }

    const dist = evaluateOrderDistance(order, distMatrix);
    return { order, iterations, history: [Number(dist.toFixed(2))] };
};

/**
 * 2. Klasik Kısıt Koruyucu 2-Opt Yerel Arama (Croes, 1958) — O(I * n^2)
 * Yalnızca geçerli alt-dizi ters çevirme (segment reversal) hareketleriyle kesişen kenarları açar.
 * PDTSP'de ters çevirme işlemi P_i -> D_i sırasını bozabildiği için yerel minimuma takılmaya açıktır.
 */
const runTwoOptOnlyLocalSearch = (
    initialOrder: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    maxPasses = 25
): { order: number[]; iterations: number; history: number[] } => {
    let bestOrder = [...initialOrder];
    let bestDist = evaluateOrderDistance(bestOrder, distMatrix);
    const history: number[] = [Number(bestDist.toFixed(2))];
    const n = bestOrder.length;
    let iterations = 0;

    for (let pass = 0; pass < maxPasses; pass++) {
        let improved = false;
        for (let i = 0; i < n - 1; i++) {
            for (let j = i + 1; j < n; j++) {
                iterations++;
                const candidate = [
                    ...bestOrder.slice(0, i),
                    ...bestOrder.slice(i, j + 1).reverse(),
                    ...bestOrder.slice(j + 1),
                ];

                if (!isValidPDTSPOrder(candidate, stops, vehicleCapacity)) continue;
                const candDist = evaluateOrderDistance(candidate, distMatrix);
                if (candDist + 1e-6 < bestDist) {
                    bestOrder = candidate;
                    bestDist = candDist;
                    history.push(Number(bestDist.toFixed(2)));
                    improved = true;
                }
            }
        }
        if (!improved) break;
    }

    return { order: bestOrder, iterations, history };
};

/**
 * Kısıt Koruyucu 2-Opt + Or-Opt (Relocate) Yerel Arama İyileştiricisi
 */
const polishWithFeasibleLocalSearch = (
    initialOrder: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    maxPasses = 30
): { order: number[]; iterations: number; history: number[] } => {
    let bestOrder = [...initialOrder];
    let bestDist = evaluateOrderDistance(bestOrder, distMatrix);
    const history: number[] = [Number(bestDist.toFixed(2))];
    const n = bestOrder.length;
    let iterations = 0;

    for (let pass = 0; pass < maxPasses; pass++) {
        let improved = false;

        // A) 2-Opt alt dizi ters çevirme hareketleri
        for (let i = 0; i < n - 1; i++) {
            for (let j = i + 1; j < n; j++) {
                iterations++;
                const candidate = [
                    ...bestOrder.slice(0, i),
                    ...bestOrder.slice(i, j + 1).reverse(),
                    ...bestOrder.slice(j + 1),
                ];

                if (!isValidPDTSPOrder(candidate, stops, vehicleCapacity)) continue;
                const candDist = evaluateOrderDistance(candidate, distMatrix);
                if (candDist + 1e-6 < bestDist) {
                    bestOrder = candidate;
                    bestDist = candDist;
                    history.push(Number(bestDist.toFixed(2)));
                    improved = true;
                }
            }
        }

        // B) Relocate (Or-Opt-1): tek bir durağı başka bir konuma taşıma
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                if (i === j) continue;
                iterations++;
                const candidate = [...bestOrder];
                const [moved] = candidate.splice(i, 1);
                candidate.splice(j, 0, moved);

                if (!isValidPDTSPOrder(candidate, stops, vehicleCapacity)) continue;
                const candDist = evaluateOrderDistance(candidate, distMatrix);
                if (candDist + 1e-6 < bestDist) {
                    bestOrder = candidate;
                    bestDist = candDist;
                    history.push(Number(bestDist.toFixed(2)));
                    improved = true;
                }
            }
        }

        if (!improved) break;
    }

    return { order: bestOrder, iterations, history };
};

/**
 * Simulated Annealing için geçerli komşu çözüm üretici (öncelik sınırlarına saygılı rastgele komşuluk)
 */
const generateFeasibleNeighbor = (
    currentOrder: number[],
    stops: PDTSPStop[],
    vehicleCapacity: number,
    rng: () => number
): number[] | null => {
    const n = currentOrder.length;
    if (n < 2) return [...currentOrder];

    for (let attempt = 0; attempt < 18; attempt++) {
        const candidate = [...currentOrder];
        const op = rng();

        if (op < 0.55) {
            // Öncelik aralığı içinde tek durak taşıma (Relocate)
            const fromPos = Math.floor(rng() * n);
            const stopIdx = candidate[fromPos];
            const stop = stops[stopIdx];
            const pairedPos = candidate.indexOf(stop.pairedStopIndex);

            let minPos = 0;
            let maxPos = n - 1;
            if (stop.type === 'pickup') {
                maxPos = Math.max(0, pairedPos - 1);
            } else {
                minPos = Math.min(n - 1, pairedPos + 1);
            }

            if (minPos <= maxPos) {
                const [removed] = candidate.splice(fromPos, 1);
                const newPairedPos = candidate.indexOf(stop.pairedStopIndex);
                const adjMin = stop.type === 'pickup' ? 0 : newPairedPos + 1;
                const adjMax = stop.type === 'pickup' ? newPairedPos : candidate.length;
                if (adjMin <= adjMax) {
                    const targetPos = adjMin + Math.floor(rng() * (adjMax - adjMin + 1));
                    candidate.splice(targetPos, 0, removed);
                    if (isValidPDTSPOrder(candidate, stops, vehicleCapacity)) {
                        return candidate;
                    }
                }
            }
        } else if (op < 0.8) {
            // İki durağın yerini değiştirme (Swap)
            const i = Math.floor(rng() * n);
            const j = Math.floor(rng() * n);
            if (i !== j) {
                [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
                if (isValidPDTSPOrder(candidate, stops, vehicleCapacity)) {
                    return candidate;
                }
            }
        } else {
            // Bir yolcunun hem biniş hem iniş noktasını yeni geçerli konumlara taşıma (Pair Relocate)
            const reqCount = n >> 1;
            const rIdx = Math.floor(rng() * reqCount);
            const pStop = rIdx * 2;
            const dStop = rIdx * 2 + 1;
            const filtered = candidate.filter((s) => s !== pStop && s !== dStop);
            const pInsert = Math.floor(rng() * (filtered.length + 1));
            filtered.splice(pInsert, 0, pStop);
            const dInsert = pInsert + 1 + Math.floor(rng() * (filtered.length - pInsert));
            filtered.splice(dInsert, 0, dStop);

            if (isValidPDTSPOrder(filtered, stops, vehicleCapacity)) {
                return filtered;
            }
        }
    }

    return null;
};

/**
 * 3. Tavlama Benzetimi (Simulated Annealing - SA) Metasezgisel PDTSP Çözücü
 * P(kabul) = exp(-DeltaE / T), T_{k+1} = alpha * T_k soğutma çizelgesi ile yerel minimumlardan kaçar.
 */
const runSimulatedAnnealing = (
    initialOrder: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    seed = 20261224
): { order: number[]; iterations: number; history: number[] } => {
    const rng = createSeededRng(seed);
    let currentOrder = [...initialOrder];
    let currentDist = evaluateOrderDistance(currentOrder, distMatrix);
    let bestOrder = [...currentOrder];
    let bestDist = currentDist;
    const history: number[] = [Number(bestDist.toFixed(2))];

    let temperature = Math.max(12, currentDist * 0.35);
    const minTemperature = 0.08;
    const coolingRate = 0.93;
    const stepsPerTemp = Math.max(16, stops.length * 3);
    let iterations = 0;

    while (temperature > minTemperature) {
        for (let step = 0; step < stepsPerTemp; step++) {
            iterations++;
            const neighbor = generateFeasibleNeighbor(currentOrder, stops, vehicleCapacity, rng);
            if (!neighbor) continue;

            const neighborDist = evaluateOrderDistance(neighbor, distMatrix);
            const delta = neighborDist - currentDist;

            if (delta < 0 || rng() < Math.exp(-delta / temperature)) {
                currentOrder = neighbor;
                currentDist = neighborDist;

                if (currentDist + 1e-6 < bestDist) {
                    bestOrder = [...currentOrder];
                    bestDist = currentDist;
                    history.push(Number(bestDist.toFixed(2)));
                }
            }
        }
        temperature *= coolingRate;
    }

    return {
        order: bestOrder,
        iterations,
        history,
    };
};

/**
 * 4. Elitist Hibrit Karınca Kolonisi Optimizasyonu (Ant Colony Optimization - ACO)
 * p_{uv} = (tau_{uv}^alpha * eta_{uv}^beta) / sum(tau_{uw}^alpha * eta_{uw}^beta)
 * Her karınca yalnızca dinamik geçerli aday kümesinden F_k(u) seçim yaptığı için %100 kısıt uyumludur.
 */
const runAntColonyOptimization = (
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    greedyDistance: number,
    seed = 424242
): { order: number[]; iterations: number; history: number[] } => {
    const rng = createSeededRng(seed);
    const n = stops.length;
    const m = n + 1; // 0 = driverStart, 1..n = stops

    const numAnts = Math.min(22, Math.max(12, n * 2));
    const generations = 28;
    const alpha = 1.0; // Feromon ağırlığı
    const beta = 2.6; // Görünürlük (1 / mesafe) ağırlığı
    const evaporation = 0.2; // Buharlaşma katsayısı (rho)
    const qConstant = Math.max(10, greedyDistance);

    const tau0 = 1.0 / Math.max(1, n * greedyDistance * 0.5);
    const pheromones: number[][] = Array.from({ length: m }, () =>
        new Array<number>(m).fill(tau0)
    );

    let globalBestOrder: number[] = [];
    let globalBestDist = Infinity;
    const history: number[] = [];
    let iterations = 0;

    for (let gen = 0; gen < generations; gen++) {
        let genBestOrder: number[] = [];
        let genBestDist = Infinity;

        for (let ant = 0; ant < numAnts; ant++) {
            iterations++;
            const visited = new Uint8Array(n);
            const pickedUp = new Uint8Array(n >> 1);
            const tour: number[] = [];
            let currMatrixIdx = 0;
            let currLoad = 0;

            for (let step = 0; step < n; step++) {
                const candidates = getFeasibleNextStops(
                    stops,
                    visited,
                    pickedUp,
                    currLoad,
                    vehicleCapacity
                );

                let chosenStop = candidates[0];
                if (candidates.length > 1) {
                    const weights: number[] = [];
                    let weightSum = 0;

                    for (const cand of candidates) {
                        const tau = Math.pow(pheromones[currMatrixIdx][cand + 1], alpha);
                        const dist = Math.max(0.05, distMatrix[currMatrixIdx][cand + 1]);
                        const eta = Math.pow(1.0 / dist, beta);
                        const w = tau * eta;
                        weights.push(w);
                        weightSum += w;
                    }

                    let r = rng() * weightSum;
                    chosenStop = candidates[candidates.length - 1];
                    for (let c = 0; c < candidates.length; c++) {
                        r -= weights[c];
                        if (r <= 0) {
                            chosenStop = candidates[c];
                            break;
                        }
                    }
                }

                tour.push(chosenStop);
                visited[chosenStop] = 1;
                const stopObj = stops[chosenStop];
                if (stopObj.type === 'pickup') {
                    pickedUp[stopObj.requestIndex] = 1;
                }
                currLoad += stopObj.deltaLoad;
                currMatrixIdx = chosenStop + 1;
            }

            const tourDist = evaluateOrderDistance(tour, distMatrix);
            if (tourDist < genBestDist) {
                genBestDist = tourDist;
                genBestOrder = tour;
            }
        }

        // Neslin en iyi karıncasına 2-Opt kenar açma cilası uygula
        const polishedGen = runTwoOptOnlyLocalSearch(
            genBestOrder,
            stops,
            distMatrix,
            vehicleCapacity,
            4
        );
        genBestOrder = polishedGen.order;
        genBestDist = evaluateOrderDistance(genBestOrder, distMatrix);
        iterations += polishedGen.iterations;

        if (genBestDist + 1e-6 < globalBestDist) {
            globalBestDist = genBestDist;
            globalBestOrder = [...genBestOrder];
            history.push(Number(globalBestDist.toFixed(2)));
        }

        // Feromon buharlaşması
        for (let i = 0; i < m; i++) {
            for (let j = 0; j < m; j++) {
                pheromones[i][j] = Math.max(tau0 * 0.1, pheromones[i][j] * (1 - evaporation));
            }
        }

        // Nesil en iyisi ve global en iyi (Elitist) feromon takviyesi
        const depositTour = (order: number[], dist: number, weight: number) => {
            if (order.length === 0 || dist <= 0) return;
            const deltaTau = (qConstant / dist) * weight;
            pheromones[0][order[0] + 1] += deltaTau;
            for (let k = 0; k < order.length - 1; k++) {
                pheromones[order[k] + 1][order[k + 1] + 1] += deltaTau;
            }
        };

        depositTour(genBestOrder, genBestDist, 1.0);
        depositTour(globalBestOrder, globalBestDist, 2.0);
    }

    return { order: globalBestOrder, iterations, history };
};

const formatSolution = (
    algorithmId: PDTSPAlgorithmId,
    algorithmName: string,
    complexity: string,
    order: number[],
    stops: PDTSPStop[],
    driverStart: GeoPoint,
    distMatrix: number[][],
    vehicleCapacity: number,
    executionTimeMs: number,
    iterations: number,
    convergenceHistoryKm: number[],
    sequentialDistanceKm: number,
    greedyDistanceKm: number
): PDTSPRouteResult => {
    const orderedSteps: OrderedStopStep[] = [];
    const polylineCoordinates: GeoPoint[] = [
        { latitude: driverStart.latitude, longitude: driverStart.longitude },
    ];

    let cumulative = 0;
    let load = 0;
    let maxLoad = 0;
    let prevMatrixIdx = 0;

    order.forEach((stopIdx, idx) => {
        const stop = stops[stopIdx];
        const leg = distMatrix[prevMatrixIdx][stopIdx + 1];
        cumulative += leg;
        load += stop.deltaLoad;
        if (load > maxLoad) maxLoad = load;
        prevMatrixIdx = stopIdx + 1;

        orderedSteps.push({
            stepNumber: idx + 1,
            stop,
            legDistanceKm: Number(leg.toFixed(2)),
            cumulativeDistanceKm: Number(cumulative.toFixed(2)),
            loadAfterStop: load,
        });

        polylineCoordinates.push({
            latitude: stop.latitude,
            longitude: stop.longitude,
        });
    });

    const totalDistanceKm = Number(cumulative.toFixed(2));
    // Şehir içi ortalama 36 km/sa hız + durak başı 1.5 dk yolcu indi-bindi süresi
    const estimatedMinutes = Math.round((totalDistanceKm / 36) * 60 + order.length * 1.5);

    const savedKmVsSeq = Math.max(0, sequentialDistanceKm - totalDistanceKm);
    const improvementVsSequentialPercent =
        sequentialDistanceKm > 0
            ? Number(((savedKmVsSeq / sequentialDistanceKm) * 100).toFixed(1))
            : 0;

    const improvementVsGreedyPercent =
        greedyDistanceKm > 0
            ? Number((((greedyDistanceKm - totalDistanceKm) / greedyDistanceKm) * 100).toFixed(1))
            : 0;

    // Ortalama binek araç 7.4 L / 100 km tüketim ve 2.31 kg CO2 / L benzin emisyon katsayısı
    const fuelSavedLiters = Number((savedKmVsSeq * 0.074).toFixed(2));
    const co2SavedKg = Number((fuelSavedLiters * 2.31).toFixed(2));

    return {
        algorithmId,
        algorithmName,
        complexity,
        totalDistanceKm,
        estimatedMinutes,
        executionTimeMs: Number(executionTimeMs.toFixed(2)),
        iterations,
        maxLoadObserved: maxLoad,
        vehicleCapacity,
        isFeasible: isValidPDTSPOrder(order, stops, vehicleCapacity),
        improvementVsSequentialPercent,
        improvementVsGreedyPercent,
        fuelSavedLiters,
        co2SavedKg,
        orderedSteps,
        polylineCoordinates,
        convergenceHistoryKm,
    };
};

/**
 * Verilen sürücü başlangıç noktası ve çoklu yolcu talepleri üzerinde
 * Sıralı (Baseline) + 4 Güncel TSP/PDTSP Algoritmasını koşturup tam karşılaştırma raporu üretir.
 */
export const benchmarkPDTSP = (
    driverStart: LabeledLocation,
    requests: PDTSPRequest[],
    vehicleCapacity = 4,
    seed = 20261224
): PDTSPBenchmarkReport => {
    const safeCapacity = Math.max(
        1,
        vehicleCapacity,
        ...requests.map((r) => r.seats || 1)
    );
    const { stops, distMatrix } = buildStopsAndDistanceMatrix(driverStart, requests);

    if (stops.length === 0) {
        const emptyResult = formatSolution(
            'Sequential',
            'Sıralı (Havuzsuz)',
            'O(n)',
            [],
            [],
            driverStart,
            distMatrix,
            safeCapacity,
            0,
            0,
            [0],
            0,
            0
        );
        return {
            driverStart,
            vehicleCapacity: safeCapacity,
            requestCount: 0,
            stopCount: 0,
            baselineSequential: emptyResult,
            algorithms: [],
            bestSolution: emptyResult,
        };
    }

    // 0. Sequential Baseline
    const tSeq0 = nowMs();
    const seqOrder = buildSequentialOrder(stops);
    const seqDist = evaluateOrderDistance(seqOrder, distMatrix);
    const tSeqMs = nowMs() - tSeq0;

    // 1. Greedy Nearest Neighbor
    const tGreedy0 = nowMs();
    const greedyRun = runGreedyNearestNeighbor(stops, distMatrix, safeCapacity);
    const tGreedyMs = nowMs() - tGreedy0;
    const greedyDist = evaluateOrderDistance(greedyRun.order, distMatrix);

    // 2. Klasik 2-Opt Local Search
    const tTwoOpt0 = nowMs();
    const twoOptRun = runTwoOptOnlyLocalSearch(
        greedyRun.order,
        stops,
        distMatrix,
        safeCapacity
    );
    const tTwoOptMs = nowMs() - tTwoOpt0;

    // 3. Simulated Annealing (Tavlama Benzetimi — Greedy başlangıçtan stokastik kaçış)
    const tSa0 = nowMs();
    const saRun = runSimulatedAnnealing(
        greedyRun.order,
        stops,
        distMatrix,
        safeCapacity,
        seed
    );
    const tSaMs = nowMs() - tSa0;

    // 4. Ant Colony Optimization (Karınca Kolonisi)
    const tAco0 = nowMs();
    const acoRun = runAntColonyOptimization(
        stops,
        distMatrix,
        safeCapacity,
        greedyDist,
        seed + 97
    );
    const tAcoMs = nowMs() - tAco0;

    const baselineSequential = formatSolution(
        'Sequential',
        'Sıralı (Optimizasyonsuz)',
        'O(n)',
        seqOrder,
        stops,
        driverStart,
        distMatrix,
        safeCapacity,
        tSeqMs,
        stops.length,
        [Number(seqDist.toFixed(2))],
        seqDist,
        greedyDist
    );

    const greedySolution = formatSolution(
        'Greedy-NN',
        'Greedy Nearest Neighbor',
        'O(n²)',
        greedyRun.order,
        stops,
        driverStart,
        distMatrix,
        safeCapacity,
        tGreedyMs,
        greedyRun.iterations,
        greedyRun.history,
        seqDist,
        greedyDist
    );

    const twoOptSolution = formatSolution(
        '2-Opt+',
        '2-Opt Yerel Arama (Croes)',
        'O(I·n²)',
        twoOptRun.order,
        stops,
        driverStart,
        distMatrix,
        safeCapacity,
        tGreedyMs + tTwoOptMs,
        greedyRun.iterations + twoOptRun.iterations,
        twoOptRun.history,
        seqDist,
        greedyDist
    );

    const saSolution = formatSolution(
        'SimulatedAnnealing',
        'Simulated Annealing (Tavlama)',
        'O(K·n)',
        saRun.order,
        stops,
        driverStart,
        distMatrix,
        safeCapacity,
        tSaMs,
        saRun.iterations,
        saRun.history,
        seqDist,
        greedyDist
    );

    const acoSolution = formatSolution(
        'ACO',
        'Karınca Kolonisi (Elitist ACO)',
        'O(G·M·n²)',
        acoRun.order,
        stops,
        driverStart,
        distMatrix,
        safeCapacity,
        tAcoMs,
        acoRun.iterations,
        acoRun.history,
        seqDist,
        greedyDist
    );

    const algorithms = [greedySolution, twoOptSolution, saSolution, acoSolution];
    const bestSolution = algorithms.reduce((best, curr) =>
        curr.totalDistanceKm < best.totalDistanceKm ? curr : best
    );

    return {
        driverStart,
        vehicleCapacity: safeCapacity,
        requestCount: requests.length,
        stopCount: stops.length,
        baselineSequential,
        algorithms,
        bestSolution,
    };
};

/**
 * Shapley alt-küme (koalisyon) maliyet hesabı için hızlı optimum rota mesafesi çözücü
 */
export const computeOptimalCoalitionDistanceKm = (
    driverStart: GeoPoint,
    requests: PDTSPRequest[],
    vehicleCapacity = 4
): number => {
    if (requests.length === 0) return 0;
    const { stops, distMatrix } = buildStopsAndDistanceMatrix(driverStart, requests);
    const safeCap = Math.max(1, vehicleCapacity, ...requests.map((r) => r.seats || 1));
    const greedy = runGreedyNearestNeighbor(stops, distMatrix, safeCap);
    const twoOpt = polishWithFeasibleLocalSearch(greedy.order, stops, distMatrix, safeCap, 15);
    return evaluateOrderDistance(twoOpt.order, distMatrix);
};

/**
 * Jüri / Hoca Sunumu için Gerçek Koordinatlı Hazır Çoklu Yolcu Senaryoları
 */
export const PRESET_PDTSP_SCENARIOS: PDTSPPresetScenario[] = [
    {
        id: 'istanbul-bogaz',
        title: 'İstanbul İki Yaka Çapraz Transfer (5 Yolcu / 4 Koltuk)',
        city: 'İstanbul',
        description:
            'Kadıköy çıkışlı 4 koltuklu araçla Anadolu ve Avrupa yakasındaki 5 yolcunun kapasite ve öncelik kısıtlarıyla taşınması.',
        vehicleCapacity: 4,
        driverStart: { label: 'Kadıköy Rıhtım (Sürücü)', latitude: 40.9909, longitude: 29.0233 },
        requests: [
            {
                id: 'ist-1',
                passengerName: 'Zeynep K.',
                seats: 1,
                pickup: { label: 'Acıbadem Metro', latitude: 41.0019, longitude: 29.0419 },
                dropoff: { label: 'Üsküdar İskele', latitude: 41.0266, longitude: 29.0151 },
            },
            {
                id: 'ist-2',
                passengerName: 'Mert A.',
                seats: 1,
                pickup: { label: 'Ataşehir Merkez', latitude: 40.9923, longitude: 29.1124 },
                dropoff: { label: 'Levent Plaza', latitude: 41.0772, longitude: 29.0131 },
            },
            {
                id: 'ist-3',
                passengerName: 'Elif S.',
                seats: 1,
                pickup: { label: 'Altunizade', latitude: 41.0221, longitude: 29.0385 },
                dropoff: { label: 'Topkapı / Cevizlibağ', latitude: 41.0182, longitude: 28.9189 },
            },
            {
                id: 'ist-4',
                passengerName: 'Burak T.',
                seats: 1,
                pickup: { label: 'Beşiktaş Meydan', latitude: 41.0420, longitude: 29.0067 },
                dropoff: { label: 'İTÜ Ayazağa', latitude: 41.1055, longitude: 29.0254 },
            },
            {
                id: 'ist-5',
                passengerName: 'Selin H.',
                seats: 1,
                pickup: { label: 'Şişli / Mecidiyeköy', latitude: 41.0669, longitude: 28.9956 },
                dropoff: { label: 'Maslak Teknokent', latitude: 41.1112, longitude: 29.0211 },
            },
        ],
    },
    {
        id: 'ankara-teknokent',
        title: 'Ankara Üniversite & Teknokent Ringi (5 Yolcu / 4 Koltuk Kısıtı!)',
        city: 'Ankara',
        description:
            '4 koltuklu Sedan araçla 5 yolcu taşınır: algoritma kapasite aşımını önlemek için ara yolcuyu indirip 5. yolcuyu alır.',
        vehicleCapacity: 4,
        driverStart: { label: 'Kızılay Meydan (Sürücü)', latitude: 39.9208, longitude: 32.8541 },
        requests: [
            {
                id: 'ank-1',
                passengerName: 'Ahmet Y.',
                seats: 1,
                pickup: { label: 'Sıhhiye', latitude: 39.9282, longitude: 32.8551 },
                dropoff: { label: 'Söğütözü AŞTİ', latitude: 39.9175, longitude: 32.8132 },
            },
            {
                id: 'ank-2',
                passengerName: 'Selin D.',
                seats: 1,
                pickup: { label: 'Bahçelievler 7. Cadde', latitude: 39.9231, longitude: 32.8256 },
                dropoff: { label: 'ODTÜ Kampüs', latitude: 39.8915, longitude: 32.7847 },
            },
            {
                id: 'ank-3',
                passengerName: 'Emre Ç.',
                seats: 1,
                pickup: { label: 'Ayrancı', latitude: 39.9035, longitude: 32.8588 },
                dropoff: { label: 'Bilkent Üniversitesi', latitude: 39.8687, longitude: 32.7487 },
            },
            {
                id: 'ank-4',
                passengerName: 'Derya B.',
                seats: 1,
                pickup: { label: 'Emek Metro', latitude: 39.9205, longitude: 32.8180 },
                dropoff: { label: 'ODTÜ Teknokent', latitude: 39.8962, longitude: 32.7764 },
            },
            {
                id: 'ank-5',
                passengerName: 'Caner Ö.',
                seats: 1,
                pickup: { label: 'Çukurambar', latitude: 39.9046, longitude: 32.8058 },
                dropoff: { label: 'Hacettepe Beytepe', latitude: 39.8672, longitude: 32.7344 },
            },
        ],
    },
    {
        id: 'izmir-korfez',
        title: 'İzmir Körfez Paylaşımlı Ulaşım (4 Yolcu / 8 Durak)',
        city: 'İzmir',
        description:
            'Konak çıkışlı sürücünün Alsancak, Bayraklı, Bornova ve Karşıyaka hattındaki 4 yolcuyu optimum sırayla dağıtması.',
        vehicleCapacity: 4,
        driverStart: { label: 'Konak Meydan (Sürücü)', latitude: 38.4189, longitude: 27.1287 },
        requests: [
            {
                id: 'izm-1',
                passengerName: 'Deniz P.',
                seats: 1,
                pickup: { label: 'Alsancak Gar', latitude: 38.4388, longitude: 27.1477 },
                dropoff: { label: 'Ege Üniversitesi Bornova', latitude: 38.4578, longitude: 27.2223 },
            },
            {
                id: 'izm-2',
                passengerName: 'Kaan M.',
                seats: 1,
                pickup: { label: 'Bayraklı Adliye', latitude: 38.4519, longitude: 27.1764 },
                dropoff: { label: 'Karşıyaka İskele', latitude: 38.4552, longitude: 27.1205 },
            },
            {
                id: 'izm-3',
                passengerName: 'Melis V.',
                seats: 1,
                pickup: { label: 'Halkapınar Aktarma', latitude: 38.4337, longitude: 27.1695 },
                dropoff: { label: 'Çiğli İAOSB', latitude: 38.4931, longitude: 27.0432 },
            },
            {
                id: 'izm-4',
                passengerName: 'Oğuzhan R.',
                seats: 1,
                pickup: { label: 'Bornova Merkez', latitude: 38.4651, longitude: 27.2186 },
                dropoff: { label: 'Mavişehir', latitude: 38.4748, longitude: 27.0752 },
            },
        ],
    },
];
