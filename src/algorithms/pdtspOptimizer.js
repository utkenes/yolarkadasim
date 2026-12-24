"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.PRESET_PDTSP_SCENARIOS = exports.computeOptimalCoalitionDistanceKm = exports.benchmarkPDTSP = exports.evaluateOrderDistance = exports.isValidPDTSPOrder = exports.buildStopsAndDistanceMatrix = void 0;
const geoGraph_1 = require("./geoGraph");
const nowMs = () => {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
};
/**
 * Tekrarlanabilir metasezgisel testler için deterministik PRNG (Mulberry32)
 */
const createSeededRng = (seed) => {
    let a = seed >>> 0;
    return () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};
const buildStopsAndDistanceMatrix = (driverStart, requests) => {
    const stops = [];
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
    const allPoints = [driverStart, ...stops];
    const m = allPoints.length;
    const distMatrix = Array.from({ length: m }, () => new Array(m).fill(0));
    for (let i = 0; i < m; i++) {
        for (let j = i + 1; j < m; j++) {
            const d = (0, geoGraph_1.urbanRoadDistanceKm)(allPoints[i], allPoints[j]);
            distMatrix[i][j] = d;
            distMatrix[j][i] = d;
        }
    }
    return { stops, distMatrix };
};
exports.buildStopsAndDistanceMatrix = buildStopsAndDistanceMatrix;
/**
 * Bir durak diziliminin (0..2k-1 permütasyonu) hem Öncelik (Pickup -> Dropoff)
 * hem de Araç Koltuk Kapasitesi (0 <= load <= capacity) kısıtlarını doğrulayan O(n) fonksiyon.
 */
const isValidPDTSPOrder = (order, stops, vehicleCapacity, initialLoad = 0) => {
    const n = stops.length;
    if (order.length !== n)
        return false;
    const visited = new Uint8Array(n);
    const pickedUp = new Uint8Array(n >> 1);
    let load = initialLoad;
    for (let i = 0; i < n; i++) {
        const stopIdx = order[i];
        if (stopIdx < 0 || stopIdx >= n || visited[stopIdx])
            return false;
        visited[stopIdx] = 1;
        const stop = stops[stopIdx];
        if (stop.type === 'pickup') {
            pickedUp[stop.requestIndex] = 1;
            load += stop.deltaLoad;
            if (load > vehicleCapacity)
                return false;
        }
        else {
            if (!pickedUp[stop.requestIndex])
                return false;
            load += stop.deltaLoad; // negatif
            if (load < 0)
                return false;
        }
    }
    return true;
};
exports.isValidPDTSPOrder = isValidPDTSPOrder;
const evaluateOrderDistance = (order, distMatrix) => {
    if (order.length === 0)
        return 0;
    let total = distMatrix[0][order[0] + 1];
    for (let i = 0; i < order.length - 1; i++) {
        total += distMatrix[order[i] + 1][order[i + 1] + 1];
    }
    return total;
};
exports.evaluateOrderDistance = evaluateOrderDistance;
/**
 * Mevcut durumda ziyaret edilebilecek geçerli (kısıtları ihlal etmeyen) aday durakları döndürür.
 */
const getFeasibleNextStops = (stops, visited, pickedUp, currentLoad, vehicleCapacity) => {
    const candidates = [];
    for (let i = 0; i < stops.length; i++) {
        if (visited[i])
            continue;
        const stop = stops[i];
        if (stop.type === 'pickup') {
            if (currentLoad + stop.deltaLoad <= vehicleCapacity) {
                candidates.push(i);
            }
        }
        else if (pickedUp[stop.requestIndex]) {
            candidates.push(i);
        }
    }
    return candidates;
};
/**
 * 0. Taban Çizgisi: Optimize Edilmemiş Sıralı Sürüş (P1 -> D1 -> P2 -> D2 ...)
 */
const buildSequentialOrder = (stops) => Array.from({ length: stops.length }, (_, idx) => idx);
/**
 * 1. Kısıtlı En Yakın Komşu (Constrained Greedy Nearest Neighbor) — O(n^2)
 */
const runGreedyNearestNeighbor = (stops, distMatrix, vehicleCapacity) => {
    const n = stops.length;
    const visited = new Uint8Array(n);
    const pickedUp = new Uint8Array(n >> 1);
    const order = [];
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
    const dist = (0, exports.evaluateOrderDistance)(order, distMatrix);
    return { order, iterations, history: [Number(dist.toFixed(2))] };
};
/**
 * Kısıt Koruyucu 2-Opt + Or-Opt (Relocate) Yerel Arama İyileştiricisi — O(I * n^2)
 */
const polishWithFeasibleLocalSearch = (initialOrder, stops, distMatrix, vehicleCapacity, maxPasses = 30) => {
    let bestOrder = [...initialOrder];
    let bestDist = (0, exports.evaluateOrderDistance)(bestOrder, distMatrix);
    const history = [Number(bestDist.toFixed(2))];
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
                if (!(0, exports.isValidPDTSPOrder)(candidate, stops, vehicleCapacity))
                    continue;
                const candDist = (0, exports.evaluateOrderDistance)(candidate, distMatrix);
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
                if (i === j)
                    continue;
                iterations++;
                const candidate = [...bestOrder];
                const [moved] = candidate.splice(i, 1);
                candidate.splice(j, 0, moved);
                if (!(0, exports.isValidPDTSPOrder)(candidate, stops, vehicleCapacity))
                    continue;
                const candDist = (0, exports.evaluateOrderDistance)(candidate, distMatrix);
                if (candDist + 1e-6 < bestDist) {
                    bestOrder = candidate;
                    bestDist = candDist;
                    history.push(Number(bestDist.toFixed(2)));
                    improved = true;
                }
            }
        }
        if (!improved)
            break;
    }
    return { order: bestOrder, iterations, history };
};
/**
 * Simulated Annealing için geçerli komşu çözüm üretici (öncelik sınırlarına saygılı rastgele komşuluk)
 */
const generateFeasibleNeighbor = (currentOrder, stops, vehicleCapacity, rng) => {
    const n = currentOrder.length;
    if (n < 2)
        return [...currentOrder];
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
            }
            else {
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
                    if ((0, exports.isValidPDTSPOrder)(candidate, stops, vehicleCapacity)) {
                        return candidate;
                    }
                }
            }
        }
        else if (op < 0.8) {
            // İki durağın yerini değiştirme (Swap)
            const i = Math.floor(rng() * n);
            const j = Math.floor(rng() * n);
            if (i !== j) {
                [candidate[i], candidate[j]] = [candidate[j], candidate[i]];
                if ((0, exports.isValidPDTSPOrder)(candidate, stops, vehicleCapacity)) {
                    return candidate;
                }
            }
        }
        else {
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
            if ((0, exports.isValidPDTSPOrder)(filtered, stops, vehicleCapacity)) {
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
const runSimulatedAnnealing = (initialOrder, stops, distMatrix, vehicleCapacity, seed = 20261224) => {
    const rng = createSeededRng(seed);
    let currentOrder = [...initialOrder];
    let currentDist = (0, exports.evaluateOrderDistance)(currentOrder, distMatrix);
    let bestOrder = [...currentOrder];
    let bestDist = currentDist;
    const history = [Number(bestDist.toFixed(2))];
    let temperature = Math.max(12, currentDist * 0.35);
    const minTemperature = 0.08;
    const coolingRate = 0.93;
    const stepsPerTemp = Math.max(16, stops.length * 3);
    let iterations = 0;
    while (temperature > minTemperature) {
        for (let step = 0; step < stepsPerTemp; step++) {
            iterations++;
            const neighbor = generateFeasibleNeighbor(currentOrder, stops, vehicleCapacity, rng);
            if (!neighbor)
                continue;
            const neighborDist = (0, exports.evaluateOrderDistance)(neighbor, distMatrix);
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
    // Son aşamada bulunan en iyi havzayı yerel arama ile keskinleştir
    const polished = polishWithFeasibleLocalSearch(bestOrder, stops, distMatrix, vehicleCapacity, 8);
    if ((0, exports.evaluateOrderDistance)(polished.order, distMatrix) + 1e-6 < bestDist) {
        bestOrder = polished.order;
        history.push(...polished.history.slice(1));
    }
    return {
        order: bestOrder,
        iterations: iterations + polished.iterations,
        history,
    };
};
/**
 * 4. Elitist Hibrit Karınca Kolonisi Optimizasyonu (Ant Colony Optimization - ACO)
 * p_{uv} = (tau_{uv}^alpha * eta_{uv}^beta) / sum(tau_{uw}^alpha * eta_{uw}^beta)
 * Her karınca yalnızca dinamik geçerli aday kümesinden F_k(u) seçim yaptığı için %100 kısıt uyumludur.
 */
const runAntColonyOptimization = (stops, distMatrix, vehicleCapacity, greedyDistance, seed = 424242) => {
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
    const pheromones = Array.from({ length: m }, () => new Array(m).fill(tau0));
    let globalBestOrder = [];
    let globalBestDist = Infinity;
    const history = [];
    let iterations = 0;
    for (let gen = 0; gen < generations; gen++) {
        let genBestOrder = [];
        let genBestDist = Infinity;
        for (let ant = 0; ant < numAnts; ant++) {
            iterations++;
            const visited = new Uint8Array(n);
            const pickedUp = new Uint8Array(n >> 1);
            const tour = [];
            let currMatrixIdx = 0;
            let currLoad = 0;
            for (let step = 0; step < n; step++) {
                const candidates = getFeasibleNextStops(stops, visited, pickedUp, currLoad, vehicleCapacity);
                let chosenStop = candidates[0];
                if (candidates.length > 1) {
                    const weights = [];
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
            const tourDist = (0, exports.evaluateOrderDistance)(tour, distMatrix);
            if (tourDist < genBestDist) {
                genBestDist = tourDist;
                genBestOrder = tour;
            }
        }
        // Neslin en iyi karıncasına hafif yerel arama cilası (Memetic ACO)
        const polishedGen = polishWithFeasibleLocalSearch(genBestOrder, stops, distMatrix, vehicleCapacity, 3);
        genBestOrder = polishedGen.order;
        genBestDist = (0, exports.evaluateOrderDistance)(genBestOrder, distMatrix);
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
        const depositTour = (order, dist, weight) => {
            if (order.length === 0 || dist <= 0)
                return;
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
const formatSolution = (algorithmId, algorithmName, complexity, order, stops, driverStart, distMatrix, vehicleCapacity, executionTimeMs, iterations, convergenceHistoryKm, sequentialDistanceKm, greedyDistanceKm) => {
    const orderedSteps = [];
    const polylineCoordinates = [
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
        if (load > maxLoad)
            maxLoad = load;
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
    const improvementVsSequentialPercent = sequentialDistanceKm > 0
        ? Number(((savedKmVsSeq / sequentialDistanceKm) * 100).toFixed(1))
        : 0;
    const improvementVsGreedyPercent = greedyDistanceKm > 0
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
        isFeasible: (0, exports.isValidPDTSPOrder)(order, stops, vehicleCapacity),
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
const benchmarkPDTSP = (driverStart, requests, vehicleCapacity = 4, seed = 20261224) => {
    const safeCapacity = Math.max(1, vehicleCapacity, ...requests.map((r) => r.seats || 1));
    const { stops, distMatrix } = (0, exports.buildStopsAndDistanceMatrix)(driverStart, requests);
    if (stops.length === 0) {
        const emptyResult = formatSolution('Sequential', 'Sıralı (Havuzsuz)', 'O(n)', [], [], driverStart, distMatrix, safeCapacity, 0, 0, [0], 0, 0);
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
    const seqDist = (0, exports.evaluateOrderDistance)(seqOrder, distMatrix);
    const tSeqMs = nowMs() - tSeq0;
    // 1. Greedy Nearest Neighbor
    const tGreedy0 = nowMs();
    const greedyRun = runGreedyNearestNeighbor(stops, distMatrix, safeCapacity);
    const tGreedyMs = nowMs() - tGreedy0;
    const greedyDist = (0, exports.evaluateOrderDistance)(greedyRun.order, distMatrix);
    // 2. 2-Opt + Or-Opt Local Search
    const tTwoOpt0 = nowMs();
    const twoOptRun = polishWithFeasibleLocalSearch(greedyRun.order, stops, distMatrix, safeCapacity);
    const tTwoOptMs = nowMs() - tTwoOpt0;
    // 3. Simulated Annealing (Tavlama Benzetimi)
    const tSa0 = nowMs();
    const saRun = runSimulatedAnnealing(seqOrder, stops, distMatrix, safeCapacity, seed);
    const tSaMs = nowMs() - tSa0;
    // 4. Ant Colony Optimization (Karınca Kolonisi)
    const tAco0 = nowMs();
    const acoRun = runAntColonyOptimization(stops, distMatrix, safeCapacity, greedyDist, seed + 97);
    const tAcoMs = nowMs() - tAco0;
    const baselineSequential = formatSolution('Sequential', 'Sıralı (Optimizasyonsuz)', 'O(n)', seqOrder, stops, driverStart, distMatrix, safeCapacity, tSeqMs, stops.length, [Number(seqDist.toFixed(2))], seqDist, greedyDist);
    const greedySolution = formatSolution('Greedy-NN', 'Greedy Nearest Neighbor', 'O(n²)', greedyRun.order, stops, driverStart, distMatrix, safeCapacity, tGreedyMs, greedyRun.iterations, greedyRun.history, seqDist, greedyDist);
    const twoOptSolution = formatSolution('2-Opt+', '2-Opt + Or-Opt Yerel Arama', 'O(I·n²)', twoOptRun.order, stops, driverStart, distMatrix, safeCapacity, tGreedyMs + tTwoOptMs, greedyRun.iterations + twoOptRun.iterations, twoOptRun.history, seqDist, greedyDist);
    const saSolution = formatSolution('SimulatedAnnealing', 'Simulated Annealing (Tavlama)', 'O(K·n)', saRun.order, stops, driverStart, distMatrix, safeCapacity, tSaMs, saRun.iterations, saRun.history, seqDist, greedyDist);
    const acoSolution = formatSolution('ACO', 'Karınca Kolonisi (Elitist ACO)', 'O(G·M·n²)', acoRun.order, stops, driverStart, distMatrix, safeCapacity, tAcoMs, acoRun.iterations, acoRun.history, seqDist, greedyDist);
    const algorithms = [greedySolution, twoOptSolution, saSolution, acoSolution];
    const bestSolution = algorithms.reduce((best, curr) => curr.totalDistanceKm < best.totalDistanceKm ? curr : best);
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
exports.benchmarkPDTSP = benchmarkPDTSP;
/**
 * Shapley alt-küme (koalisyon) maliyet hesabı için hızlı optimum rota mesafesi çözücü
 */
const computeOptimalCoalitionDistanceKm = (driverStart, requests, vehicleCapacity = 4) => {
    if (requests.length === 0)
        return 0;
    const { stops, distMatrix } = (0, exports.buildStopsAndDistanceMatrix)(driverStart, requests);
    const safeCap = Math.max(1, vehicleCapacity, ...requests.map((r) => r.seats || 1));
    const greedy = runGreedyNearestNeighbor(stops, distMatrix, safeCap);
    const twoOpt = polishWithFeasibleLocalSearch(greedy.order, stops, distMatrix, safeCap, 15);
    return (0, exports.evaluateOrderDistance)(twoOpt.order, distMatrix);
};
exports.computeOptimalCoalitionDistanceKm = computeOptimalCoalitionDistanceKm;
/**
 * Jüri / Hoca Sunumu için Gerçek Koordinatlı Hazır Çoklu Yolcu Senaryoları
 */
exports.PRESET_PDTSP_SCENARIOS = [
    {
        id: 'istanbul-bogaz',
        title: 'İstanbul Boğaz & Kampüs Transferi (4 Yolcu / 8 Durak)',
        city: 'İstanbul',
        description: 'Anadolu yakasından Avrupa yakası iş ve kampüs merkezlerine giden 4 yolcunun 4 koltuklu araçta birleştirilmesi.',
        vehicleCapacity: 4,
        driverStart: { label: 'Kadıköy Rıhtım (Sürücü)', latitude: 40.9909, longitude: 29.0233 },
        requests: [
            {
                id: 'ist-1',
                passengerName: 'Zeynep K.',
                seats: 1,
                pickup: { label: 'Üsküdar Meydan', latitude: 41.0266, longitude: 29.0151 },
                dropoff: { label: 'Levent Metro', latitude: 41.0772, longitude: 29.0131 },
            },
            {
                id: 'ist-2',
                passengerName: 'Mert A.',
                seats: 1,
                pickup: { label: 'Altunizade Metrobüs', latitude: 41.0221, longitude: 29.0385 },
                dropoff: { label: 'İTÜ Ayazağa Kampüsü', latitude: 41.1055, longitude: 29.0254 },
            },
            {
                id: 'ist-3',
                passengerName: 'Elif S.',
                seats: 1,
                pickup: { label: 'Beşiktaş İskele', latitude: 41.0420, longitude: 29.0067 },
                dropoff: { label: 'Maslak Plaza', latitude: 41.1112, longitude: 29.0211 },
            },
            {
                id: 'ist-4',
                passengerName: 'Burak T.',
                seats: 1,
                pickup: { label: 'Mecidiyeköy Meydan', latitude: 41.0669, longitude: 28.9956 },
                dropoff: { label: 'Sarıyer Hacıosman', latitude: 41.1401, longitude: 29.0308 },
            },
        ],
    },
    {
        id: 'ankara-teknokent',
        title: 'Ankara Üniversite & Teknokent Ringi (5 Yolcu / 4 Koltuk Kısıtı!)',
        city: 'Ankara',
        description: '4 koltuklu Sedan araçla 5 yolcu taşınır: algoritma kapasite aşımını önlemek için ara yolcuyu indirip 5. yolcuyu alır.',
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
        description: 'Konak çıkışlı sürücünün Alsancak, Bayraklı, Bornova ve Karşıyaka hattındaki 4 yolcuyu optimum sırayla dağıtması.',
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
