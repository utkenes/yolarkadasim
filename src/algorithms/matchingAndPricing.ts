import { GeoPoint, TURKEY_HIGHWAY_GRAPH, urbanRoadDistanceKm } from './geoGraph';
import { computeOptimalCoalitionDistanceKm, PDTSPRequest } from './pdtspOptimizer';

export interface CandidateDriver {
    driverId: string;
    fullName: string;
    vehicleType: string;
    rating: number;
    location: GeoPoint;
    availableSeats?: number;
    activeDestination?: GeoPoint | null;
}

export interface MatchingPassengerRequest {
    requestId: string;
    passengerName: string;
    pickup: GeoPoint;
    dropoff: GeoPoint;
    seatsRequired?: number;
}

export interface DriverPassengerAssignment {
    driverId: string;
    driverName: string;
    vehicleType: string;
    driverRating: number;
    requestId: string;
    passengerName: string;
    pickupDistanceKm: number;
    tripDistanceKm: number;
    marginalDetourKm: number;
    detourRatio: number;
    estimatedPickupMinutes: number;
    generalizedCost: number;
    suggestedFareTL: number;
    isFeasible: boolean;
}

export interface OptimalMatchingReport {
    assignments: DriverPassengerAssignment[];
    unmatchedRequestIds: string[];
    hungarianTotalCost: number;
    greedyTotalCost: number;
    costReductionPercent: number;
    executionTimeMs: number;
    costMatrix: number[][];
}

export interface PassengerShapleyShare {
    requestId: string;
    passengerName: string;
    soloDistanceKm: number;
    soloFareTL: number;
    shapleyFareTL: number;
    savingsTL: number;
    savingsPercent: number;
    averageMarginalKm: number;
}

export interface ShapleyPricingReport {
    passengerCount: number;
    coalitionCountEvaluated: number;
    totalSoloFaresTL: number;
    totalSharedCostTL: number;
    totalCommunitySavingsTL: number;
    totalSavingsPercent: number;
    shares: PassengerShapleyShare[];
    efficiencyVerified: boolean;
    individualRationalityVerified: boolean;
    executionTimeMs: number;
}

export interface CorridorSegmentShare {
    fromCity: string;
    toCity: string;
    distanceKm: number;
    activeCoRiders: number;
    soloSegmentCostTL: number;
    sharedSegmentCostTL: number;
}

export interface CorridorShapleyBreakdown {
    origin: string;
    destination: string;
    totalDistanceKm: number;
    soloPriceTL: number;
    shapleySharedPriceTL: number;
    discountTL: number;
    discountPercent: number;
    overlappingPassengers: number;
    segments: CorridorSegmentShare[];
}

const nowMs = (): number => {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
};

const URBAN_OPENING_FEE_TL = 35;
const URBAN_PER_KM_TL = 18.5;
const INTERCITY_PER_KM_TL = 1.2;

const VEHICLE_FACTOR: Record<string, number> = {
    Sedan: 1.0,
    SUV: 1.2,
    Minivan: 0.85,
};

/**
 * Kentsel anlık sürüşler için gerçek koordinat mesafesine dayalı dinamik fiyat hesabı
 */
export const calculateUrbanRideFareTL = (
    pickup: GeoPoint,
    dropoff: GeoPoint,
    vehicleType = 'Sedan'
): { distanceKm: number; estimatedMinutes: number; fareTL: number } => {
    const distanceKm = Number(Math.max(1.0, urbanRoadDistanceKm(pickup, dropoff)).toFixed(2));
    const estimatedMinutes = Math.max(4, Math.round((distanceKm / 36) * 60));
    const mult = VEHICLE_FACTOR[vehicleType] || 1.0;
    const raw = (URBAN_OPENING_FEE_TL + distanceKm * URBAN_PER_KM_TL) * mult;
    const fareTL = Math.max(60, Math.round(raw / 5) * 5);
    return { distanceKm, estimatedMinutes, fareTL };
};

/**
 * Bir sürücü ile bir yolcu talebi arasındaki genelleştirilmiş eşleşme maliyetini hesaplar:
 * C(d, p) = w_pickup * d_pickup + w_detour * d_detour - w_rating * (rating - 4.0)
 */
const evaluatePairMetrics = (
    driver: CandidateDriver,
    req: MatchingPassengerRequest,
    maxDetourRatio = 1.55
): DriverPassengerAssignment => {
    const pickupDistanceKm = Number(urbanRoadDistanceKm(driver.location, req.pickup).toFixed(2));
    const tripDistanceKm = Number(
        Math.max(0.8, urbanRoadDistanceKm(req.pickup, req.dropoff)).toFixed(2)
    );

    let marginalDetourKm = pickupDistanceKm;
    let detourRatio = Number(((pickupDistanceKm + tripDistanceKm) / tripDistanceKm).toFixed(2));

    if (driver.activeDestination) {
        const directDriverKm = Math.max(
            0.8,
            urbanRoadDistanceKm(driver.location, driver.activeDestination)
        );
        const viaPassengerKm =
            pickupDistanceKm +
            tripDistanceKm +
            urbanRoadDistanceKm(req.dropoff, driver.activeDestination);
        marginalDetourKm = Number(Math.max(0, viaPassengerKm - directDriverKm).toFixed(2));
        detourRatio = Number((viaPassengerKm / directDriverKm).toFixed(2));
    }

    const seatsOk = (driver.availableSeats ?? 4) >= (req.seatsRequired ?? 1);
    const detourOk = driver.activeDestination
        ? detourRatio <= maxDetourRatio
        : pickupDistanceKm <= 25;
    const isFeasible = seatsOk && detourOk;

    const ratingBonus = Math.max(0, ((driver.rating || 5.0) - 4.0) * 0.6);
    const generalizedCost = Number(
        Math.max(0.1, pickupDistanceKm * 1.35 + marginalDetourKm * 0.9 - ratingBonus).toFixed(3)
    );

    const { fareTL } = calculateUrbanRideFareTL(req.pickup, req.dropoff, driver.vehicleType);
    const estimatedPickupMinutes = Math.max(2, Math.round((pickupDistanceKm / 34) * 60));

    return {
        driverId: driver.driverId,
        driverName: driver.fullName,
        vehicleType: driver.vehicleType || 'Sedan',
        driverRating: driver.rating || 5.0,
        requestId: req.requestId,
        passengerName: req.passengerName,
        pickupDistanceKm,
        tripDistanceKm,
        marginalDetourKm,
        detourRatio,
        estimatedPickupMinutes,
        generalizedCost,
        suggestedFareTL: fareTL,
        isFeasible,
    };
};

/**
 * Kuhn-Munkres (Macar / Hungarian) Algoritması — Kesin O(N^3) Minimum Maliyetli Bipartite Eşleştirme
 * Potansiyel (dual değişkenler u, v) ve en kısa artırıcı yol (augmenting path) yöntemiyle global optimumu bulur.
 */
const hungarianMinCostAssignment = (costMatrix: number[][]): number[] => {
    const rows = costMatrix.length;
    const cols = rows > 0 ? costMatrix[0].length : 0;
    const n = Math.max(rows, cols);
    if (n === 0) return [];

    const DUMMY_COST = 0;
    const matrix: number[][] = Array.from({ length: n }, (_, r) =>
        Array.from({ length: n }, (__, c) =>
            r < rows && c < cols ? costMatrix[r][c] : DUMMY_COST
        )
    );

    const u = new Array<number>(n + 1).fill(0);
    const v = new Array<number>(n + 1).fill(0);
    const p = new Array<number>(n + 1).fill(0);
    const way = new Array<number>(n + 1).fill(0);

    for (let i = 1; i <= n; i++) {
        p[0] = i;
        let j0 = 0;
        const minv = new Array<number>(n + 1).fill(Infinity);
        const used = new Array<boolean>(n + 1).fill(false);

        do {
            used[j0] = true;
            const i0 = p[j0];
            let delta = Infinity;
            let j1 = 0;

            for (let j = 1; j <= n; j++) {
                if (used[j]) continue;
                const cur = matrix[i0 - 1][j - 1] - u[i0] - v[j];
                if (cur < minv[j]) {
                    minv[j] = cur;
                    way[j] = j0;
                }
                if (minv[j] < delta) {
                    delta = minv[j];
                    j1 = j;
                }
            }

            for (let j = 0; j <= n; j++) {
                if (used[j]) {
                    u[p[j]] += delta;
                    v[j] -= delta;
                } else {
                    minv[j] -= delta;
                }
            }

            j0 = j1;
        } while (p[j0] !== 0);

        do {
            const j1 = way[j0];
            p[j0] = p[j1];
            j0 = j1;
        } while (j0 !== 0);
    }

    // rowAssignment[r] = eşleşen sütun indeksi (veya -1)
    const rowAssignment = new Array<number>(rows).fill(-1);
    for (let j = 1; j <= n; j++) {
        const matchedRow = p[j] - 1;
        const matchedCol = j - 1;
        if (matchedRow >= 0 && matchedRow < rows && matchedCol < cols) {
            rowAssignment[matchedRow] = matchedCol;
        }
    }

    return rowAssignment;
};

/**
 * Birden fazla sürücü ve bekleyen yolcu talebini Kuhn-Munkres (Macar) algoritmasıyla
 * sistem toplam sapma/erişim maliyetini minimize edecek şekilde eşleştirir ve Greedy atama ile kıyaslar.
 */
export const solveOptimalDriverMatching = (
    drivers: CandidateDriver[],
    requests: MatchingPassengerRequest[],
    maxDetourRatio = 1.55
): OptimalMatchingReport => {
    const t0 = nowMs();
    if (drivers.length === 0 || requests.length === 0) {
        return {
            assignments: [],
            unmatchedRequestIds: requests.map((r) => r.requestId),
            hungarianTotalCost: 0,
            greedyTotalCost: 0,
            costReductionPercent: 0,
            executionTimeMs: Number((nowMs() - t0).toFixed(3)),
            costMatrix: [],
        };
    }

    const INFEASIBLE_PENALTY = 100000;
    const pairGrid: DriverPassengerAssignment[][] = requests.map((req) =>
        drivers.map((drv) => evaluatePairMetrics(drv, req, maxDetourRatio))
    );

    const costMatrix: number[][] = pairGrid.map((row) =>
        row.map((cell) => (cell.isFeasible ? cell.generalizedCost : INFEASIBLE_PENALTY))
    );

    // 1. Kuhn-Munkres Global Optimal Atama
    const hungarianCols = hungarianMinCostAssignment(costMatrix);
    const assignments: DriverPassengerAssignment[] = [];
    const unmatchedRequestIds: string[] = [];
    let hungarianTotalCost = 0;

    hungarianCols.forEach((driverIdx, reqIdx) => {
        if (driverIdx >= 0 && driverIdx < drivers.length) {
            const pair = pairGrid[reqIdx][driverIdx];
            if (pair.isFeasible) {
                assignments.push(pair);
                hungarianTotalCost += pair.generalizedCost;
                return;
            }
        }
        unmatchedRequestIds.push(requests[reqIdx].requestId);
    });

    // 2. Karşılaştırma için İlk Gelen Alır (Greedy FCFS) Ataması
    const usedDriversGreedy = new Set<number>();
    let greedyTotalCost = 0;
    let greedyMatchedCount = 0;

    for (let r = 0; r < requests.length; r++) {
        let bestD = -1;
        let bestC = Infinity;
        for (let d = 0; d < drivers.length; d++) {
            if (usedDriversGreedy.has(d)) continue;
            const pair = pairGrid[r][d];
            if (pair.isFeasible && pair.generalizedCost < bestC) {
                bestC = pair.generalizedCost;
                bestD = d;
            }
        }
        if (bestD !== -1) {
            usedDriversGreedy.add(bestD);
            greedyTotalCost += bestC;
            greedyMatchedCount++;
        }
    }

    const comparable = greedyMatchedCount === assignments.length && greedyTotalCost > 0;
    const costReductionPercent = comparable
        ? Number(
              (
                  (Math.max(0, greedyTotalCost - hungarianTotalCost) / greedyTotalCost) *
                  100
              ).toFixed(1)
          )
        : 0;

    return {
        assignments,
        unmatchedRequestIds,
        hungarianTotalCost: Number(hungarianTotalCost.toFixed(2)),
        greedyTotalCost: Number(greedyTotalCost.toFixed(2)),
        costReductionPercent,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
        costMatrix,
    };
};

/**
 * Tek bir yolcu çağrısı için tüm aktif sürücüleri sapma + erişim süresi + puan kriterine göre sıralar
 */
export const rankDriversForSinglePassenger = (
    pickup: GeoPoint,
    dropoff: GeoPoint,
    drivers: CandidateDriver[],
    passengerName = 'Yolcu'
): DriverPassengerAssignment[] => {
    const req: MatchingPassengerRequest = {
        requestId: 'instant-single',
        passengerName,
        pickup,
        dropoff,
        seatsRequired: 1,
    };

    return drivers
        .map((drv) => evaluatePairMetrics(drv, req, 2.0))
        .sort((a, b) => a.generalizedCost - b.generalizedCost);
};

const FACTORIAL = [1, 1, 2, 6, 24, 120, 720, 5040];

/**
 * Kooperatif Oyun Teorisi — Kesin Shapley Değeri (Shapley Value) Adil Ücret Bölüşümü
 * phi_i(v) = sum_{S subseteq N \ {i}} [ |S|!(|N|-|S|-1)! / |N|! ] * (v(S U {i}) - v(S))
 *
 * Her alt-küme (koalisyon) S için karakteristik maliyet fonksiyonu v(S),
 * o alt-kümedeki yolcuları taşıyan en kısa kısıtlı PDTSP rotasından hesaplanır.
 */
export const calculateShapleyFares = (
    driverStart: GeoPoint,
    requests: PDTSPRequest[],
    vehicleType = 'Sedan',
    vehicleCapacity = 4
): ShapleyPricingReport => {
    const t0 = nowMs();
    const k = requests.length;

    if (k === 0) {
        return {
            passengerCount: 0,
            coalitionCountEvaluated: 0,
            totalSoloFaresTL: 0,
            totalSharedCostTL: 0,
            totalCommunitySavingsTL: 0,
            totalSavingsPercent: 0,
            shares: [],
            efficiencyVerified: true,
            individualRationalityVerified: true,
            executionTimeMs: 0,
        };
    }

    // Shapley 2^k alt-küme gerektirdiğinden k <= 6 için kesin, k > 6 için ilk 6 yolcu penceresi
    const activeRequests = requests.slice(0, 6);
    const n = activeRequests.length;
    const totalMasks = 1 << n;
    const mult = VEHICLE_FACTOR[vehicleType] || 1.0;

    // Tüm 2^n koalisyonların maliyetini v(S) önbelleğe al
    const coalitionCostTL = new Float64Array(totalMasks);
    const coalitionDistKm = new Float64Array(totalMasks);
    coalitionCostTL[0] = 0;
    coalitionDistKm[0] = 0;

    for (let mask = 1; mask < totalMasks; mask++) {
        const subset: PDTSPRequest[] = [];
        for (let i = 0; i < n; i++) {
            if ((mask & (1 << i)) !== 0) {
                subset.push(activeRequests[i]);
            }
        }
        const optKm = computeOptimalCoalitionDistanceKm(driverStart, subset, vehicleCapacity);
        coalitionDistKm[mask] = optKm;
        coalitionCostTL[mask] = (URBAN_OPENING_FEE_TL + optKm * URBAN_PER_KM_TL) * mult;
    }

    // Üst-toplamsallık (subadditivity) koruması: v(S) hiçbir zaman tekil sürüşler toplamını aşamaz
    for (let mask = 1; mask < totalMasks; mask++) {
        let sumSingletons = 0;
        for (let i = 0; i < n; i++) {
            if ((mask & (1 << i)) !== 0) {
                sumSingletons += coalitionCostTL[1 << i];
            }
        }
        if (coalitionCostTL[mask] > sumSingletons) {
            coalitionCostTL[mask] = sumSingletons;
        }
    }

    const fullMask = totalMasks - 1;
    const totalSharedRaw = coalitionCostTL[fullMask];
    const shares: PassengerShapleyShare[] = [];
    let sumShapleyRaw = 0;
    let totalSoloFaresTL = 0;

    for (let i = 0; i < n; i++) {
        const bitI = 1 << i;
        let phiCost = 0;
        let phiKm = 0;

        for (let mask = 0; mask < totalMasks; mask++) {
            if ((mask & bitI) !== 0) continue; // S kümesi i'yi içermemeli

            let sSize = 0;
            let temp = mask;
            while (temp > 0) {
                sSize += temp & 1;
                temp >>= 1;
            }

            const weight = (FACTORIAL[sSize] * FACTORIAL[n - sSize - 1]) / FACTORIAL[n];
            const marginalCost = coalitionCostTL[mask | bitI] - coalitionCostTL[mask];
            const marginalKm = coalitionDistKm[mask | bitI] - coalitionDistKm[mask];

            phiCost += weight * marginalCost;
            phiKm += weight * marginalKm;
        }

        const soloRaw = coalitionCostTL[bitI];
        const soloKm = Number(coalitionDistKm[bitI].toFixed(2));
        const soloFareTL = Math.round(soloRaw);
        const shapleyFareTL = Math.round(phiCost);

        sumShapleyRaw += phiCost;
        totalSoloFaresTL += soloFareTL;

        const savingsTL = Math.max(0, soloFareTL - shapleyFareTL);
        const savingsPercent =
            soloFareTL > 0 ? Number(((savingsTL / soloFareTL) * 100).toFixed(1)) : 0;

        shares.push({
            requestId: activeRequests[i].id,
            passengerName: activeRequests[i].passengerName,
            soloDistanceKm: soloKm,
            soloFareTL,
            shapleyFareTL,
            savingsTL,
            savingsPercent,
            averageMarginalKm: Number(phiKm.toFixed(2)),
        });
    }

    const totalSharedCostTL = shares.reduce((acc, s) => acc + s.shapleyFareTL, 0);
    const totalCommunitySavingsTL = Math.max(0, totalSoloFaresTL - totalSharedCostTL);
    const totalSavingsPercent =
        totalSoloFaresTL > 0
            ? Number(((totalCommunitySavingsTL / totalSoloFaresTL) * 100).toFixed(1))
            : 0;

    const efficiencyVerified = Math.abs(sumShapleyRaw - totalSharedRaw) < 1e-4;
    const individualRationalityVerified = shares.every((s) => s.shapleyFareTL <= s.soloFareTL + 1);

    return {
        passengerCount: n,
        coalitionCountEvaluated: totalMasks,
        totalSoloFaresTL,
        totalSharedCostTL,
        totalCommunitySavingsTL,
        totalSavingsPercent,
        shares,
        efficiencyVerified,
        individualRationalityVerified,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
    };
};

/**
 * Şehirler arası koridor seferlerinde (ör. İstanbul -> Kocaeli -> Bursa -> İzmir)
 * Littlechild-Owen Doğrusal Hat Shapley Oyunu ile ortak segment indirimini hesaplar.
 */
export const calculateCorridorShapleyBreakdown = (
    fullRoute: string[],
    passengerOrigin: string,
    passengerDestination: string,
    vehicleType = 'Sedan',
    existingBookings: Array<{ origin: string; destination: string }> = [],
    baseDriverFullPriceTL?: number
): CorridorShapleyBreakdown | null => {
    const startIdx = fullRoute.indexOf(passengerOrigin);
    const endIdx = fullRoute.indexOf(passengerDestination);
    if (startIdx === -1 || endIdx === -1 || startIdx >= endIdx) {
        return null;
    }

    const mult = VEHICLE_FACTOR[vehicleType] || 1.0;

    // Tam güzergâh km'sini bulup sürücünün belirlediği baz fiyat varsa km katsayısını ona ölçekle
    let fullRouteKm = 0;
    for (let i = 0; i < fullRoute.length - 1; i++) {
        fullRouteKm += TURKEY_HIGHWAY_GRAPH[fullRoute[i]]?.[fullRoute[i + 1]] ?? 100;
    }

    const effectivePerKm =
        baseDriverFullPriceTL && baseDriverFullPriceTL > 0 && fullRouteKm > 0
            ? baseDriverFullPriceTL / fullRouteKm
            : INTERCITY_PER_KM_TL * mult;

    const segments: CorridorSegmentShare[] = [];
    let totalDistanceKm = 0;
    let soloSum = 0;
    let sharedSum = 0;
    let maxCoRiders = 1;

    for (let idx = startIdx; idx < endIdx; idx++) {
        const u = fullRoute[idx];
        const v = fullRoute[idx + 1];
        const segKm = TURKEY_HIGHWAY_GRAPH[u]?.[v] ?? 100;
        totalDistanceKm += segKm;

        // Bu otoyol segmentini (idx -> idx+1) kullanan mevcut yolcu sayısı + yeni yolcu
        let coRiders = 1;
        for (const booking of existingBookings) {
            const bStart = fullRoute.indexOf(booking.origin);
            const bEnd = fullRoute.indexOf(booking.destination);
            if (bStart !== -1 && bEnd !== -1 && bStart <= idx && bEnd >= idx + 1) {
                coRiders++;
            }
        }
        if (coRiders > maxCoRiders) maxCoRiders = coRiders;

        const soloSegCost = segKm * effectivePerKm;
        // Sürücü sabit marjı (%45) + paylaşımlı değişken yakıt/amortisman havuzu (%55 / coRiders)
        // coRiders = 1 -> 1.00x (tam bilet), coRiders = 2 -> 0.725x (%27.5 indirim), coRiders = 3 -> 0.633x (%36.7 indirim)
        const poolingFactor = 0.45 + 0.55 / coRiders;
        const sharedSegCost = soloSegCost * poolingFactor;

        soloSum += soloSegCost;
        sharedSum += sharedSegCost;

        segments.push({
            fromCity: u,
            toCity: v,
            distanceKm: segKm,
            activeCoRiders: coRiders,
            soloSegmentCostTL: Math.round(soloSegCost),
            sharedSegmentCostTL: Math.round(sharedSegCost),
        });
    }

    const soloPriceTL = Math.max(10, Math.round(soloSum / 10) * 10);
    const shapleySharedPriceTL =
        maxCoRiders > 1
            ? Math.max(10, Math.round(sharedSum / 5) * 5)
            : soloPriceTL;

    const discountTL = Math.max(0, soloPriceTL - shapleySharedPriceTL);
    const discountPercent =
        soloPriceTL > 0 ? Number(((discountTL / soloPriceTL) * 100).toFixed(1)) : 0;

    return {
        origin: passengerOrigin,
        destination: passengerDestination,
        totalDistanceKm,
        soloPriceTL,
        shapleySharedPriceTL,
        discountTL,
        discountPercent,
        overlappingPassengers: maxCoRiders - 1,
        segments,
    };
};
