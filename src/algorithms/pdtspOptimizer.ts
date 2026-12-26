import { GeoPoint, urbanRoadDistanceKm } from './geoGraph';

export interface LabeledLocation extends GeoPoint {
    label: string;
    /** Kalkış anından (t = 0 dk) itibaren en erken servis başlangıç dakikası (e_i) */
    earliestMinute?: number;
    /** Kalkış anından (t = 0 dk) itibaren SLA son teslim/alış dakikası (l_i) */
    latestMinute?: number;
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
    earliestMinute: number;
    latestMinute: number;
    hasTimeWindow: boolean;
}

export interface OrderedStopStep {
    stepNumber: number;
    stop: PDTSPStop;
    legDistanceKm: number;
    cumulativeDistanceKm: number;
    loadAfterStop: number;
    arrivalMinute: number;
    serviceStartMinute: number;
    waitingMinutes: number;
    latenessMinutes: number;
    isWithinWindow: boolean;
}

export type PDTSPAlgorithmId =
    | 'Sequential'
    | 'Greedy-NN'
    | '2-Opt+'
    | 'SimulatedAnnealing'
    | 'GeneticAlgorithm'
    | 'ACO';

export interface PDTSPRouteResult {
    algorithmId: PDTSPAlgorithmId;
    algorithmName: string;
    complexity: string;
    totalDistanceKm: number;
    objectiveCost: number;
    estimatedMinutes: number;
    executionTimeMs: number;
    iterations: number;
    maxLoadObserved: number;
    vehicleCapacity: number;
    isFeasible: boolean;
    enforceTimeWindows: boolean;
    onTimeStopCount: number;
    totalStopCount: number;
    slaCompliancePercent: number;
    totalLatenessMinutes: number;
    totalWaitingMinutes: number;
    timeWindowPenaltyKm: number;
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
    enforceTimeWindows: boolean;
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

/** Şehir içi ortalama hız (36 km/sa = 0.6 km/dk) ve durak başı indi-bindi süresi */
const URBAN_SPEED_KMH = 36;
const STOP_DWELL_MINUTES = 1.5;
/** PDPTW esnek zaman penceresi (soft time-window) ceza katsayıları (km eşdeğeri / dk) */
const LATENESS_PENALTY_KM_PER_MIN = 1.35;
const WAITING_PENALTY_KM_PER_MIN = 0.12;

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

        const directToPickupKm = urbanRoadDistanceKm(driverStart, req.pickup);
        const directRideKm = urbanRoadDistanceKm(req.pickup, req.dropoff);
        const directToPickupMin = (directToPickupKm / URBAN_SPEED_KMH) * 60;
        const directRideMin = (directRideKm / URBAN_SPEED_KMH) * 60;

        const pEarliest =
            typeof req.pickup.earliestMinute === 'number' ? Math.max(0, req.pickup.earliestMinute) : 0;
        const pLatest =
            typeof req.pickup.latestMinute === 'number'
                ? Math.max(pEarliest + 5, req.pickup.latestMinute)
                : Math.round(directToPickupMin * 2.1 + 16);

        const dEarliest =
            typeof req.dropoff.earliestMinute === 'number'
                ? Math.max(pEarliest, req.dropoff.earliestMinute)
                : Math.max(pEarliest + 4, Math.round((directToPickupMin + directRideMin) * 0.75));
        const dLatest =
            typeof req.dropoff.latestMinute === 'number'
                ? Math.max(dEarliest + 5, req.dropoff.latestMinute)
                : Math.round((directToPickupMin + directRideMin) * 2.25 + 24);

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
            earliestMinute: pEarliest,
            latestMinute: pLatest,
            hasTimeWindow: true,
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
            earliestMinute: dEarliest,
            latestMinute: dLatest,
            hasTimeWindow: true,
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

export interface OrderScheduleMetrics {
    totalDistanceKm: number;
    totalLatenessMinutes: number;
    totalWaitingMinutes: number;
    onTimeStopCount: number;
    timeWindowPenaltyKm: number;
    objectiveCost: number;
    totalDurationMinutes: number;
}

/**
 * Solomon (1987) PDPTW zaman çizelgesi ve amaç fonksiyonu değerlendiricisi — O(n)
 * J(pi) = Mesafe(km) + lambda_late * ToplamGecikme(dk) + lambda_wait * ToplamBekleme(dk)
 */
export const evaluateOrderSchedule = (
    order: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    enforceTimeWindows: boolean
): OrderScheduleMetrics => {
    if (order.length === 0) {
        return {
            totalDistanceKm: 0,
            totalLatenessMinutes: 0,
            totalWaitingMinutes: 0,
            onTimeStopCount: 0,
            timeWindowPenaltyKm: 0,
            objectiveCost: 0,
            totalDurationMinutes: 0,
        };
    }

    let totalDistanceKm = 0;
    let currentClock = 0;
    let totalLatenessMinutes = 0;
    let totalWaitingMinutes = 0;
    let onTimeStopCount = 0;
    let prevMatrixIdx = 0;

    for (let i = 0; i < order.length; i++) {
        const stopIdx = order[i];
        const stop = stops[stopIdx];
        const legKm = distMatrix[prevMatrixIdx][stopIdx + 1];
        totalDistanceKm += legKm;
        prevMatrixIdx = stopIdx + 1;

        const travelMin = (legKm / URBAN_SPEED_KMH) * 60;
        const arrivalMin = currentClock + travelMin;
        const waitingMin = enforceTimeWindows
            ? Math.max(0, stop.earliestMinute - arrivalMin)
            : 0;
        const serviceStartMin = arrivalMin + waitingMin;
        const latenessMin = Math.max(0, arrivalMin - stop.latestMinute);

        if (latenessMin <= 1e-6) {
            onTimeStopCount++;
        }

        totalWaitingMinutes += waitingMin;
        totalLatenessMinutes += latenessMin;
        currentClock = serviceStartMin + STOP_DWELL_MINUTES;
    }

    const timeWindowPenaltyKm = enforceTimeWindows
        ? totalLatenessMinutes * LATENESS_PENALTY_KM_PER_MIN +
          totalWaitingMinutes * WAITING_PENALTY_KM_PER_MIN
        : 0;

    return {
        totalDistanceKm,
        totalLatenessMinutes,
        totalWaitingMinutes,
        onTimeStopCount,
        timeWindowPenaltyKm,
        objectiveCost: totalDistanceKm + timeWindowPenaltyKm,
        totalDurationMinutes: currentClock,
    };
};

const evaluateOrderObjective = (
    order: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    enforceTimeWindows: boolean
): number => {
    if (!enforceTimeWindows) {
        return evaluateOrderDistance(order, distMatrix);
    }
    return evaluateOrderSchedule(order, stops, distMatrix, true).objectiveCost;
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
 * Herhangi bir ham durak permütasyonunu (örn. OX1 Çaprazlama çıktısı) genlerin bağıl sırasını
 * azami ölçüde koruyarak %100 geçerli bir PDTSP dizilimine dönüştüren O(n^2) Kısıt Onarım Operatörü.
 */
export const repairToFeasiblePDTSPOrder = (
    rawGenes: number[],
    stops: PDTSPStop[],
    vehicleCapacity: number
): number[] => {
    const n = stops.length;
    const seen = new Uint8Array(n);
    const queue: number[] = [];

    for (const g of rawGenes) {
        if (g >= 0 && g < n && !seen[g]) {
            seen[g] = 1;
            queue.push(g);
        }
    }
    for (let i = 0; i < n; i++) {
        if (!seen[i]) queue.push(i);
    }

    const repaired: number[] = [];
    const pickedUp = new Uint8Array(n >> 1);
    let currentLoad = 0;

    while (queue.length > 0) {
        let progressed = false;
        for (let idx = 0; idx < queue.length; idx++) {
            const stopIdx = queue[idx];
            const stop = stops[stopIdx];
            const canVisit =
                stop.type === 'pickup'
                    ? currentLoad + stop.deltaLoad <= vehicleCapacity
                    : pickedUp[stop.requestIndex] === 1;

            if (canVisit) {
                queue.splice(idx, 1);
                repaired.push(stopIdx);
                if (stop.type === 'pickup') {
                    pickedUp[stop.requestIndex] = 1;
                }
                currentLoad += stop.deltaLoad;
                progressed = true;
                break;
            }
        }

        if (!progressed) {
            break;
        }
    }

    return repaired;
};

/**
 * 0. Taban Çizgisi: Optimize Edilmemiş Sıralı Sürüş (P1 -> D1 -> P2 -> D2 ...)
 */
const buildSequentialOrder = (stops: PDTSPStop[]): number[] =>
    Array.from({ length: stops.length }, (_, idx) => idx);

/**
 * 1. Kısıtlı En Yakın Komşu (Constrained Greedy Nearest Neighbor) — O(n^2)
 * Yalnızca anlık en yakın öklid/yol komşusunu seçer (zaman pencerelerine karşı miyoptur).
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
 * Erken Teslim Tarihi Öncelikli (EDF / Solomon Urgency) Geçerli Tohum Üretici — GA başlangıç çeşitliliği için
 */
const buildEarliestDeadlineSeed = (
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number
): number[] => {
    const n = stops.length;
    const visited = new Uint8Array(n);
    const pickedUp = new Uint8Array(n >> 1);
    const order: number[] = [];
    let currentMatrixNode = 0;
    let currentLoad = 0;
    let currentClock = 0;

    for (let step = 0; step < n; step++) {
        const candidates = getFeasibleNextStops(stops, visited, pickedUp, currentLoad, vehicleCapacity);
        let bestStop = candidates[0];
        let bestScore = Infinity;

        for (const cand of candidates) {
            const stop = stops[cand];
            const legKm = distMatrix[currentMatrixNode][cand + 1];
            const arrival = currentClock + (legKm / URBAN_SPEED_KMH) * 60;
            const slack = Math.max(0, stop.latestMinute - arrival);
            const score = legKm * 0.65 + slack * 0.35;
            if (score < bestScore) {
                bestScore = score;
                bestStop = cand;
            }
        }

        const legKm = distMatrix[currentMatrixNode][bestStop + 1];
        const arrival = currentClock + (legKm / URBAN_SPEED_KMH) * 60;
        currentClock = Math.max(arrival, stops[bestStop].earliestMinute) + STOP_DWELL_MINUTES;
        order.push(bestStop);
        visited[bestStop] = 1;
        if (stops[bestStop].type === 'pickup') {
            pickedUp[stops[bestStop].requestIndex] = 1;
        }
        currentLoad += stops[bestStop].deltaLoad;
        currentMatrixNode = bestStop + 1;
    }

    return order;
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
    enforceTimeWindows = false,
    maxPasses = 25
): { order: number[]; iterations: number; history: number[] } => {
    let bestOrder = [...initialOrder];
    let bestObj = evaluateOrderObjective(bestOrder, stops, distMatrix, enforceTimeWindows);
    const history: number[] = [Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2))];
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
                const candObj = evaluateOrderObjective(
                    candidate,
                    stops,
                    distMatrix,
                    enforceTimeWindows
                );
                if (candObj + 1e-6 < bestObj) {
                    bestOrder = candidate;
                    bestObj = candObj;
                    history.push(Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2)));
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
    enforceTimeWindows = false,
    maxPasses = 30
): { order: number[]; iterations: number; history: number[] } => {
    let bestOrder = [...initialOrder];
    let bestObj = evaluateOrderObjective(bestOrder, stops, distMatrix, enforceTimeWindows);
    const history: number[] = [Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2))];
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
                const candObj = evaluateOrderObjective(
                    candidate,
                    stops,
                    distMatrix,
                    enforceTimeWindows
                );
                if (candObj + 1e-6 < bestObj) {
                    bestOrder = candidate;
                    bestObj = candObj;
                    history.push(Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2)));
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
                const candObj = evaluateOrderObjective(
                    candidate,
                    stops,
                    distMatrix,
                    enforceTimeWindows
                );
                if (candObj + 1e-6 < bestObj) {
                    bestOrder = candidate;
                    bestObj = candObj;
                    history.push(Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2)));
                    improved = true;
                }
            }
        }

        if (!improved) break;
    }

    return { order: bestOrder, iterations, history };
};

/**
 * Simulated Annealing ve GA Mutasyonu için geçerli komşu çözüm üretici (öncelik sınırlarına saygılı)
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
 * 3. Tavlama Benzetimi (Simulated Annealing - SA) Metasezgisel PDPTW Çözücü — O(K * n)
 * P(kabul) = exp(-DeltaJ / T), T_{k+1} = alpha * T_k soğutma çizelgesi ile yerel minimumlardan kaçar.
 */
const runSimulatedAnnealing = (
    initialOrder: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    enforceTimeWindows = false,
    seed = 20261224
): { order: number[]; iterations: number; history: number[] } => {
    const rng = createSeededRng(seed);
    let currentOrder = [...initialOrder];
    let currentObj = evaluateOrderObjective(currentOrder, stops, distMatrix, enforceTimeWindows);
    let bestOrder = [...currentOrder];
    let bestObj = currentObj;
    const history: number[] = [Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2))];

    let temperature = Math.max(12, currentObj * 0.35);
    const minTemperature = 0.08;
    const coolingRate = 0.93;
    const stepsPerTemp = Math.max(16, stops.length * 3);
    let iterations = 0;

    while (temperature > minTemperature) {
        for (let step = 0; step < stepsPerTemp; step++) {
            iterations++;
            const neighbor = generateFeasibleNeighbor(currentOrder, stops, vehicleCapacity, rng);
            if (!neighbor) continue;

            const neighborObj = evaluateOrderObjective(
                neighbor,
                stops,
                distMatrix,
                enforceTimeWindows
            );
            const delta = neighborObj - currentObj;

            if (delta < 0 || rng() < Math.exp(-delta / temperature)) {
                currentOrder = neighbor;
                currentObj = neighborObj;

                if (currentObj + 1e-6 < bestObj) {
                    bestOrder = [...currentOrder];
                    bestObj = currentObj;
                    history.push(Number(evaluateOrderDistance(bestOrder, distMatrix).toFixed(2)));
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
 * Order Crossover (OX1 - Davis, 1985) + Topolojik/Kapasite Kısıt Onarım Operatörü
 * Ebeveyn-1'den rastgele bir alt kromozom kesiti alır, kalan genleri Ebeveyn-2'nin bağıl
 * sırasıyla doldurur ve repairToFeasiblePDTSPOrder ile %100 geçerli yavru birey üretir.
 */
const orderCrossoverWithFeasibleRepair = (
    parent1: number[],
    parent2: number[],
    stops: PDTSPStop[],
    vehicleCapacity: number,
    rng: () => number
): number[] => {
    const n = parent1.length;
    if (n <= 2) return [...parent1];

    let cutA = Math.floor(rng() * n);
    let cutB = Math.floor(rng() * n);
    if (cutA > cutB) {
        [cutA, cutB] = [cutB, cutA];
    }

    const childRaw = new Array<number>(n).fill(-1);
    const inSlice = new Uint8Array(n);

    for (let i = cutA; i <= cutB; i++) {
        const gene = parent1[i];
        childRaw[i] = gene;
        inSlice[gene] = 1;
    }

    let writePos = (cutB + 1) % n;
    for (let idx = 0; idx < n; idx++) {
        const candidateGene = parent2[(cutB + 1 + idx) % n];
        if (!inSlice[candidateGene]) {
            childRaw[writePos] = candidateGene;
            writePos = (writePos + 1) % n;
        }
    }

    return repairToFeasiblePDTSPOrder(childRaw, stops, vehicleCapacity);
};

/**
 * 4. Evrimsel Genetik Algoritma (OX1 Crossover + Feasible Topological Repair) — O(G * P * n)
 * Turnuva seçilimi (k=3), Elitizm (en iyi 2 birey), OX1 sırasal çaprazlama ve kısıt koruyucu
 * mutasyon operatörleriyle hem mesafe hem de PDPTW zaman penceresi SLA uyumunu optimize eder.
 */
const runGeneticAlgorithmPDPTW = (
    greedySeedOrder: number[],
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    enforceTimeWindows = false,
    seed = 20261226
): { order: number[]; iterations: number; history: number[] } => {
    const rng = createSeededRng(seed);
    const n = stops.length;
    const populationSize = Math.min(30, Math.max(20, n * 3));
    const generations = 34;
    const crossoverRate = 0.88;
    const mutationRate = 0.36;
    const eliteCount = 2;

    interface Individual {
        order: number[];
        cost: number;
    }

    const buildRandomFeasibleOrder = (): number[] => {
        const visited = new Uint8Array(n);
        const pickedUp = new Uint8Array(n >> 1);
        const tour: number[] = [];
        let load = 0;

        for (let step = 0; step < n; step++) {
            const cands = getFeasibleNextStops(stops, visited, pickedUp, load, vehicleCapacity);
            const chosen = cands[Math.floor(rng() * cands.length)];
            tour.push(chosen);
            visited[chosen] = 1;
            if (stops[chosen].type === 'pickup') {
                pickedUp[stops[chosen].requestIndex] = 1;
            }
            load += stops[chosen].deltaLoad;
        }
        return tour;
    };

    let iterations = 0;
    const evalInd = (order: number[]): Individual => {
        iterations++;
        return {
            order,
            cost: evaluateOrderObjective(order, stops, distMatrix, enforceTimeWindows),
        };
    };

    const population: Individual[] = [evalInd([...greedySeedOrder])];
    const edfSeed = buildEarliestDeadlineSeed(stops, distMatrix, vehicleCapacity);
    population.push(evalInd(edfSeed));

    while (population.length < populationSize) {
        if (population.length < Math.floor(populationSize * 0.45)) {
            const mutated =
                generateFeasibleNeighbor(greedySeedOrder, stops, vehicleCapacity, rng) ||
                buildRandomFeasibleOrder();
            population.push(evalInd(mutated));
        } else {
            population.push(evalInd(buildRandomFeasibleOrder()));
        }
    }

    population.sort((a, b) => a.cost - b.cost);
    let globalBest: Individual = {
        order: [...population[0].order],
        cost: population[0].cost,
    };
    const history: number[] = [
        Number(evaluateOrderDistance(globalBest.order, distMatrix).toFixed(2)),
    ];

    const tournamentSelect = (pop: Individual[]): Individual => {
        let best = pop[Math.floor(rng() * pop.length)];
        for (let t = 1; t < 3; t++) {
            const contender = pop[Math.floor(rng() * pop.length)];
            if (contender.cost < best.cost) {
                best = contender;
            }
        }
        return best;
    };

    for (let gen = 0; gen < generations; gen++) {
        const nextPop: Individual[] = [];

        // Elitizm: En iyi bireyleri doğrudan yeni nesle aktar
        for (let e = 0; e < eliteCount && e < population.length; e++) {
            nextPop.push({
                order: [...population[e].order],
                cost: population[e].cost,
            });
        }

        while (nextPop.length < populationSize) {
            const p1 = tournamentSelect(population);
            const p2 = tournamentSelect(population);

            let childOrder =
                rng() < crossoverRate
                    ? orderCrossoverWithFeasibleRepair(
                          p1.order,
                          p2.order,
                          stops,
                          vehicleCapacity,
                          rng
                      )
                    : [...p1.order];

            if (rng() < mutationRate) {
                const mutated = generateFeasibleNeighbor(
                    childOrder,
                    stops,
                    vehicleCapacity,
                    rng
                );
                if (mutated) {
                    childOrder = mutated;
                }
            }

            nextPop.push(evalInd(childOrder));
        }

        nextPop.sort((a, b) => a.cost - b.cost);

        // Memetik Elit Cilası: Her 8 nesilde bir en iyi bireye 1 geçişli kısıtlı yerel düzeltme uygula
        if (gen % 8 === 7 || gen === generations - 1) {
            const polished = polishWithFeasibleLocalSearch(
                nextPop[0].order,
                stops,
                distMatrix,
                vehicleCapacity,
                enforceTimeWindows,
                1
            );
            iterations += polished.iterations;
            const polishedCost = evaluateOrderObjective(
                polished.order,
                stops,
                distMatrix,
                enforceTimeWindows
            );
            if (polishedCost + 1e-6 < nextPop[0].cost) {
                nextPop[0] = { order: polished.order, cost: polishedCost };
            }
        }

        population.splice(0, population.length, ...nextPop);

        if (population[0].cost + 1e-6 < globalBest.cost) {
            globalBest = {
                order: [...population[0].order],
                cost: population[0].cost,
            };
            history.push(Number(evaluateOrderDistance(globalBest.order, distMatrix).toFixed(2)));
        }
    }

    return {
        order: globalBest.order,
        iterations,
        history,
    };
};

/**
 * 5. Elitist Hibrit Karınca Kolonisi Optimizasyonu (Ant Colony Optimization - ACO) — O(G * M * n^2)
 * p_{uv} = (tau_{uv}^alpha * eta_{uv}^beta) / sum(tau_{uw}^alpha * eta_{uw}^beta)
 * PDPTW modunda görünürlük (eta), mesafe ile birlikte Solomon zaman penceresi aciliyetini (slack) içerir.
 */
const runAntColonyOptimization = (
    stops: PDTSPStop[],
    distMatrix: number[][],
    vehicleCapacity: number,
    greedyDistance: number,
    enforceTimeWindows = false,
    seed = 424242
): { order: number[]; iterations: number; history: number[] } => {
    const rng = createSeededRng(seed);
    const n = stops.length;
    const m = n + 1; // 0 = driverStart, 1..n = stops

    const numAnts = Math.min(22, Math.max(12, n * 2));
    const generations = 28;
    const alpha = 1.0; // Feromon ağırlığı
    const beta = 2.6; // Görünürlük ağırlığı
    const evaporation = 0.2; // Buharlaşma katsayısı (rho)
    const qConstant = Math.max(10, greedyDistance);

    const tau0 = 1.0 / Math.max(1, n * greedyDistance * 0.5);
    const pheromones: number[][] = Array.from({ length: m }, () =>
        new Array<number>(m).fill(tau0)
    );

    let globalBestOrder: number[] = [];
    let globalBestObj = Infinity;
    const history: number[] = [];
    let iterations = 0;

    for (let gen = 0; gen < generations; gen++) {
        let genBestOrder: number[] = [];
        let genBestObj = Infinity;

        for (let ant = 0; ant < numAnts; ant++) {
            iterations++;
            const visited = new Uint8Array(n);
            const pickedUp = new Uint8Array(n >> 1);
            const tour: number[] = [];
            let currMatrixIdx = 0;
            let currLoad = 0;
            let currClock = 0;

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
                        let heuristicScore = 1.0 / dist;

                        if (enforceTimeWindows) {
                            const candStop = stops[cand];
                            const arrival = currClock + (dist / URBAN_SPEED_KMH) * 60;
                            const wait = Math.max(0, candStop.earliestMinute - arrival);
                            const remainingSlack = Math.max(
                                1.5,
                                candStop.latestMinute - arrival
                            );
                            const urgencyBoost = 1 + 12 / (remainingSlack + wait * 0.5 + 4);
                            heuristicScore *= urgencyBoost;
                        }

                        const eta = Math.pow(heuristicScore, beta);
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

                const legDist = distMatrix[currMatrixIdx][chosenStop + 1];
                const arrivalMin = currClock + (legDist / URBAN_SPEED_KMH) * 60;
                const serviceStart = enforceTimeWindows
                    ? Math.max(arrivalMin, stops[chosenStop].earliestMinute)
                    : arrivalMin;
                currClock = serviceStart + STOP_DWELL_MINUTES;

                tour.push(chosenStop);
                visited[chosenStop] = 1;
                const stopObj = stops[chosenStop];
                if (stopObj.type === 'pickup') {
                    pickedUp[stopObj.requestIndex] = 1;
                }
                currLoad += stopObj.deltaLoad;
                currMatrixIdx = chosenStop + 1;
            }

            const tourObj = evaluateOrderObjective(
                tour,
                stops,
                distMatrix,
                enforceTimeWindows
            );
            if (tourObj < genBestObj) {
                genBestObj = tourObj;
                genBestOrder = tour;
            }
        }

        // Neslin en iyi karıncasına kısıtlı yerel iyileştirme cilası uygula
        const polishedGen = enforceTimeWindows
            ? polishWithFeasibleLocalSearch(
                  genBestOrder,
                  stops,
                  distMatrix,
                  vehicleCapacity,
                  true,
                  2
              )
            : runTwoOptOnlyLocalSearch(
                  genBestOrder,
                  stops,
                  distMatrix,
                  vehicleCapacity,
                  false,
                  4
              );
        genBestOrder = polishedGen.order;
        genBestObj = evaluateOrderObjective(
            genBestOrder,
            stops,
            distMatrix,
            enforceTimeWindows
        );
        iterations += polishedGen.iterations;

        if (genBestObj + 1e-6 < globalBestObj) {
            globalBestObj = genBestObj;
            globalBestOrder = [...genBestOrder];
            history.push(Number(evaluateOrderDistance(globalBestOrder, distMatrix).toFixed(2)));
        }

        // Feromon buharlaşması
        for (let i = 0; i < m; i++) {
            for (let j = 0; j < m; j++) {
                pheromones[i][j] = Math.max(tau0 * 0.1, pheromones[i][j] * (1 - evaporation));
            }
        }

        // Nesil en iyisi ve global en iyi (Elitist) feromon takviyesi
        const depositTour = (order: number[], objCost: number, weight: number) => {
            if (order.length === 0 || objCost <= 0) return;
            const deltaTau = (qConstant / objCost) * weight;
            pheromones[0][order[0] + 1] += deltaTau;
            for (let k = 0; k < order.length - 1; k++) {
                pheromones[order[k] + 1][order[k + 1] + 1] += deltaTau;
            }
        };

        depositTour(genBestOrder, genBestObj, 1.0);
        depositTour(globalBestOrder, globalBestObj, 2.0);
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
    enforceTimeWindows: boolean,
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
    let currentClock = 0;
    let onTimeStopCount = 0;
    let totalLatenessMinutes = 0;
    let totalWaitingMinutes = 0;

    order.forEach((stopIdx, idx) => {
        const stop = stops[stopIdx];
        const leg = distMatrix[prevMatrixIdx][stopIdx + 1];
        cumulative += leg;
        load += stop.deltaLoad;
        if (load > maxLoad) maxLoad = load;
        prevMatrixIdx = stopIdx + 1;

        const travelMin = (leg / URBAN_SPEED_KMH) * 60;
        const arrivalMin = currentClock + travelMin;
        const waitingMin = enforceTimeWindows
            ? Math.max(0, stop.earliestMinute - arrivalMin)
            : 0;
        const serviceStartMin = arrivalMin + waitingMin;
        const latenessMin = Math.max(0, arrivalMin - stop.latestMinute);
        const isWithinWindow = latenessMin <= 1e-6;

        if (isWithinWindow) {
            onTimeStopCount++;
        }
        totalWaitingMinutes += waitingMin;
        totalLatenessMinutes += latenessMin;
        currentClock = serviceStartMin + STOP_DWELL_MINUTES;

        orderedSteps.push({
            stepNumber: idx + 1,
            stop,
            legDistanceKm: Number(leg.toFixed(2)),
            cumulativeDistanceKm: Number(cumulative.toFixed(2)),
            loadAfterStop: load,
            arrivalMinute: Number(arrivalMin.toFixed(1)),
            serviceStartMinute: Number(serviceStartMin.toFixed(1)),
            waitingMinutes: Number(waitingMin.toFixed(1)),
            latenessMinutes: Number(latenessMin.toFixed(1)),
            isWithinWindow,
        });

        polylineCoordinates.push({
            latitude: stop.latitude,
            longitude: stop.longitude,
        });
    });

    const totalDistanceKm = Number(cumulative.toFixed(2));
    const timeWindowPenaltyKm = enforceTimeWindows
        ? Number(
              (
                  totalLatenessMinutes * LATENESS_PENALTY_KM_PER_MIN +
                  totalWaitingMinutes * WAITING_PENALTY_KM_PER_MIN
              ).toFixed(2)
          )
        : 0;
    const objectiveCost = Number((totalDistanceKm + timeWindowPenaltyKm).toFixed(2));
    const estimatedMinutes = Math.round(currentClock);

    const totalStopCount = order.length;
    const slaCompliancePercent =
        totalStopCount > 0
            ? Number(((onTimeStopCount / totalStopCount) * 100).toFixed(1))
            : 100;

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
        objectiveCost,
        estimatedMinutes,
        executionTimeMs: Number(executionTimeMs.toFixed(2)),
        iterations,
        maxLoadObserved: maxLoad,
        vehicleCapacity,
        isFeasible: isValidPDTSPOrder(order, stops, vehicleCapacity),
        enforceTimeWindows,
        onTimeStopCount,
        totalStopCount,
        slaCompliancePercent,
        totalLatenessMinutes: Number(totalLatenessMinutes.toFixed(1)),
        totalWaitingMinutes: Number(totalWaitingMinutes.toFixed(1)),
        timeWindowPenaltyKm,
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
 * Sıralı (Baseline) + 5 Güncel TSP / PDPTW Algoritmasını (Greedy-NN, 2-Opt, SA, OX1 Genetik Algoritma, ACO)
 * koşturup hem mesafe hem de zaman penceresi (SLA) karşılaştırma raporu üretir.
 */
export const benchmarkPDTSP = (
    driverStart: LabeledLocation,
    requests: PDTSPRequest[],
    vehicleCapacity = 4,
    seed = 20261224,
    enforceTimeWindows = true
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
            enforceTimeWindows,
            0,
            0,
            [0],
            0,
            0
        );
        return {
            driverStart,
            vehicleCapacity: safeCapacity,
            enforceTimeWindows,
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
        safeCapacity,
        enforceTimeWindows
    );
    const tTwoOptMs = nowMs() - tTwoOpt0;

    // 3. Simulated Annealing (Tavlama Benzetimi)
    const tSa0 = nowMs();
    const saRun = runSimulatedAnnealing(
        greedyRun.order,
        stops,
        distMatrix,
        safeCapacity,
        enforceTimeWindows,
        seed
    );
    const tSaMs = nowMs() - tSa0;

    // 4. Genetic Algorithm (OX1 Crossover + Feasible Topological/Capacity Repair)
    const tGa0 = nowMs();
    const gaRun = runGeneticAlgorithmPDPTW(
        greedyRun.order,
        stops,
        distMatrix,
        safeCapacity,
        enforceTimeWindows,
        seed + 41
    );
    const tGaMs = nowMs() - tGa0;

    // 5. Ant Colony Optimization (Elitist Karınca Kolonisi)
    const tAco0 = nowMs();
    const acoRun = runAntColonyOptimization(
        stops,
        distMatrix,
        safeCapacity,
        greedyDist,
        enforceTimeWindows,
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
        enforceTimeWindows,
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
        enforceTimeWindows,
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
        enforceTimeWindows,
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
        enforceTimeWindows,
        tSaMs,
        saRun.iterations,
        saRun.history,
        seqDist,
        greedyDist
    );

    const gaSolution = formatSolution(
        'GeneticAlgorithm',
        'Genetik Algoritma (OX1 + Repair)',
        'O(G·P·n)',
        gaRun.order,
        stops,
        driverStart,
        distMatrix,
        safeCapacity,
        enforceTimeWindows,
        tGaMs,
        gaRun.iterations,
        gaRun.history,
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
        enforceTimeWindows,
        tAcoMs,
        acoRun.iterations,
        acoRun.history,
        seqDist,
        greedyDist
    );

    const algorithms = [
        greedySolution,
        twoOptSolution,
        saSolution,
        gaSolution,
        acoSolution,
    ];
    const bestSolution = algorithms.reduce((best, curr) => {
        if (enforceTimeWindows) {
            if (Math.abs(curr.objectiveCost - best.objectiveCost) > 0.01) {
                return curr.objectiveCost < best.objectiveCost ? curr : best;
            }
        }
        return curr.totalDistanceKm < best.totalDistanceKm ? curr : best;
    });

    return {
        driverStart,
        vehicleCapacity: safeCapacity,
        enforceTimeWindows,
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
    const twoOpt = polishWithFeasibleLocalSearch(greedy.order, stops, distMatrix, safeCap, false, 15);
    return evaluateOrderDistance(twoOpt.order, distMatrix);
};

/**
 * Jüri / Hoca Sunumu için Gerçek Koordinatlı & Zaman Pencereli (PDPTW) Çoklu Yolcu Senaryoları
 */
export const PRESET_PDTSP_SCENARIOS: PDTSPPresetScenario[] = [
    {
        id: 'istanbul-bogaz',
        title: 'İstanbul İki Yaka Çapraz Transfer (5 Yolcu / PDPTW)',
        city: 'İstanbul',
        description:
            'Kadıköy çıkışlı 4 koltuklu araçla Anadolu ve Avrupa yakasındaki 5 yolcunun kapasite, öncelik ve vapur/mesai zaman pencereleriyle taşınması.',
        vehicleCapacity: 4,
        driverStart: { label: 'Kadıköy Rıhtım (Sürücü)', latitude: 40.9909, longitude: 29.0233 },
        requests: [
            {
                id: 'ist-1',
                passengerName: 'Zeynep K.',
                seats: 1,
                pickup: {
                    label: 'Acıbadem Metro',
                    latitude: 41.0019,
                    longitude: 29.0419,
                    earliestMinute: 0,
                    latestMinute: 16,
                },
                dropoff: {
                    label: 'Üsküdar İskele (Vapur)',
                    latitude: 41.0266,
                    longitude: 29.0151,
                    earliestMinute: 6,
                    latestMinute: 27,
                },
            },
            {
                id: 'ist-2',
                passengerName: 'Mert A.',
                seats: 1,
                pickup: {
                    label: 'Ataşehir Merkez',
                    latitude: 40.9923,
                    longitude: 29.1124,
                    earliestMinute: 5,
                    latestMinute: 35,
                },
                dropoff: {
                    label: 'Levent Plaza',
                    latitude: 41.0772,
                    longitude: 29.0131,
                    earliestMinute: 24,
                    latestMinute: 88,
                },
            },
            {
                id: 'ist-3',
                passengerName: 'Elif S.',
                seats: 1,
                pickup: {
                    label: 'Altunizade',
                    latitude: 41.0221,
                    longitude: 29.0385,
                    earliestMinute: 4,
                    latestMinute: 34,
                },
                dropoff: {
                    label: 'Topkapı / Cevizlibağ',
                    latitude: 41.0182,
                    longitude: 28.9189,
                    earliestMinute: 20,
                    latestMinute: 108,
                },
            },
            {
                id: 'ist-4',
                passengerName: 'Burak T.',
                seats: 1,
                pickup: {
                    label: 'Beşiktaş Meydan',
                    latitude: 41.042,
                    longitude: 29.0067,
                    earliestMinute: 15,
                    latestMinute: 60,
                },
                dropoff: {
                    label: 'İTÜ Ayazağa',
                    latitude: 41.1055,
                    longitude: 29.0254,
                    earliestMinute: 32,
                    latestMinute: 98,
                },
            },
            {
                id: 'ist-5',
                passengerName: 'Selin H.',
                seats: 1,
                pickup: {
                    label: 'Şişli / Mecidiyeköy',
                    latitude: 41.0669,
                    longitude: 28.9956,
                    earliestMinute: 18,
                    latestMinute: 68,
                },
                dropoff: {
                    label: 'Maslak Teknokent',
                    latitude: 41.1112,
                    longitude: 29.0211,
                    earliestMinute: 34,
                    latestMinute: 105,
                },
            },
        ],
    },
    {
        id: 'ankara-teknokent',
        title: 'Ankara Üniversite & Teknokent Ringi (5 Yolcu / 4 Koltuk + Sınav SLA)',
        city: 'Ankara',
        description:
            '4 koltuklu araçla 5 yolcu taşınır: AŞTİ otobüs ve ODTÜ sınav teslim pencerelerini kaçırmamak için algoritma kapasite ve zaman pencerelerini birlikte çözer.',
        vehicleCapacity: 4,
        driverStart: { label: 'Kızılay Meydan (Sürücü)', latitude: 39.9208, longitude: 32.8541 },
        requests: [
            {
                id: 'ank-1',
                passengerName: 'Ahmet Y.',
                seats: 1,
                pickup: {
                    label: 'Sıhhiye',
                    latitude: 39.9282,
                    longitude: 32.8551,
                    earliestMinute: 0,
                    latestMinute: 12,
                },
                dropoff: {
                    label: 'Söğütözü AŞTİ (Terminal)',
                    latitude: 39.9175,
                    longitude: 32.8132,
                    earliestMinute: 8,
                    latestMinute: 25,
                },
            },
            {
                id: 'ank-2',
                passengerName: 'Selin D.',
                seats: 1,
                pickup: {
                    label: 'Bahçelievler 7. Cadde',
                    latitude: 39.9231,
                    longitude: 32.8256,
                    earliestMinute: 4,
                    latestMinute: 24,
                },
                dropoff: {
                    label: 'ODTÜ Kampüs (Sınav)',
                    latitude: 39.8915,
                    longitude: 32.7847,
                    earliestMinute: 14,
                    latestMinute: 44,
                },
            },
            {
                id: 'ank-3',
                passengerName: 'Emre Ç.',
                seats: 1,
                pickup: {
                    label: 'Ayrancı',
                    latitude: 39.9035,
                    longitude: 32.8588,
                    earliestMinute: 2,
                    latestMinute: 24,
                },
                dropoff: {
                    label: 'Bilkent Üniversitesi',
                    latitude: 39.8687,
                    longitude: 32.7487,
                    earliestMinute: 20,
                    latestMinute: 58,
                },
            },
            {
                id: 'ank-4',
                passengerName: 'Derya B.',
                seats: 1,
                pickup: {
                    label: 'Emek Metro',
                    latitude: 39.9205,
                    longitude: 32.818,
                    earliestMinute: 5,
                    latestMinute: 26,
                },
                dropoff: {
                    label: 'ODTÜ Teknokent',
                    latitude: 39.8962,
                    longitude: 32.7764,
                    earliestMinute: 16,
                    latestMinute: 46,
                },
            },
            {
                id: 'ank-5',
                passengerName: 'Caner Ö.',
                seats: 1,
                pickup: {
                    label: 'Çukurambar',
                    latitude: 39.9046,
                    longitude: 32.8058,
                    earliestMinute: 10,
                    latestMinute: 36,
                },
                dropoff: {
                    label: 'Hacettepe Beytepe',
                    latitude: 39.8672,
                    longitude: 32.7344,
                    earliestMinute: 22,
                    latestMinute: 62,
                },
            },
        ],
    },
    {
        id: 'izmir-korfez',
        title: 'İzmir Körfez Paylaşımlı Ulaşım (4 Yolcu / 8 Durak PDPTW)',
        city: 'İzmir',
        description:
            'Konak çıkışlı sürücünün Alsancak, Bayraklı Adliye, Ege Üniversitesi ve Karşıyaka hattındaki 4 yolcuyu duruşma/ders pencerelerine uygun dağıtması.',
        vehicleCapacity: 4,
        driverStart: { label: 'Konak Meydan (Sürücü)', latitude: 38.4189, longitude: 27.1287 },
        requests: [
            {
                id: 'izm-1',
                passengerName: 'Deniz P.',
                seats: 1,
                pickup: {
                    label: 'Alsancak Gar',
                    latitude: 38.4388,
                    longitude: 27.1477,
                    earliestMinute: 0,
                    latestMinute: 14,
                },
                dropoff: {
                    label: 'Ege Üniversitesi Bornova',
                    latitude: 38.4578,
                    longitude: 27.2223,
                    earliestMinute: 12,
                    latestMinute: 38,
                },
            },
            {
                id: 'izm-2',
                passengerName: 'Kaan M.',
                seats: 1,
                pickup: {
                    label: 'Bayraklı Adliye',
                    latitude: 38.4519,
                    longitude: 27.1764,
                    earliestMinute: 5,
                    latestMinute: 26,
                },
                dropoff: {
                    label: 'Karşıyaka İskele',
                    latitude: 38.4552,
                    longitude: 27.1205,
                    earliestMinute: 18,
                    latestMinute: 56,
                },
            },
            {
                id: 'izm-3',
                passengerName: 'Melis V.',
                seats: 1,
                pickup: {
                    label: 'Halkapınar Aktarma',
                    latitude: 38.4337,
                    longitude: 27.1695,
                    earliestMinute: 3,
                    latestMinute: 22,
                },
                dropoff: {
                    label: 'Çiğli İAOSB',
                    latitude: 38.4931,
                    longitude: 27.0432,
                    earliestMinute: 24,
                    latestMinute: 80,
                },
            },
            {
                id: 'izm-4',
                passengerName: 'Oğuzhan R.',
                seats: 1,
                pickup: {
                    label: 'Bornova Merkez',
                    latitude: 38.4651,
                    longitude: 27.2186,
                    earliestMinute: 10,
                    latestMinute: 36,
                },
                dropoff: {
                    label: 'Mavişehir',
                    latitude: 38.4748,
                    longitude: 27.0752,
                    earliestMinute: 24,
                    latestMinute: 76,
                },
            },
        ],
    },
];
