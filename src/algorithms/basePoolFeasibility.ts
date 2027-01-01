import {
    AsymmetricTravelMatrix,
    buildDirectedTravelMatrix,
    DirectedNodePoint,
} from './travelMatrix';

export interface PoolStopWindowPoint extends DirectedNodePoint {
    label: string;
    /** Referans t=0 anından itibaren en erken servis başlangıç dakikası (e_i) */
    earliestMinute: number;
    /** Referans t=0 anından itibaren KESİN son servis/varış dakikası (l_i - Hard SLA) */
    latestMinute: number;
}

export interface BasePoolPassengerRequest {
    id: string;
    passengerName: string;
    seats: number;
    pickup: PoolStopWindowPoint;
    dropoff: PoolStopWindowPoint;
    /** Rota ana kavşak/köprü bükülme noktaları (OSRM çevrimdışıyken gerçek yol koridoru omurgasını temsil eder) */
    corridorWaypoints?: DirectedNodePoint[];
    /** Bireysel özel maksimum ek süre toleransı (tanımlı değilse global config kullanılır) */
    maxExtraMinutesOverride?: number;
    /** Bireysel özel maksimum sapma oranı (örn. 0.30 = +%30 ek süre) */
    maxDetourRatioOverride?: number;
}

export interface BasePoolDriverContext {
    driverId: string;
    location: DirectedNodePoint;
    vehicleCapacity: number;
    /** Sürücünün harekete geçebileceği en erken dakika */
    earliestAvailableMinute?: number;
    /** Sürücünün vardiyasının / kendi hedefinin en geç bitiş dakikası */
    latestShiftEndMinute?: number;
    /** Sürücünün halihazırda araçta taşıdığı yolcu koltuk yükü */
    initialOnboardSeats?: number;
}

export interface HardConstraintConfig {
    /** Araç toplam koltuk kapasitesi (varsayılan 4, paylaşımlı Base Pool tavanı genelde 3 veya 4) */
    vehicleCapacity: number;
    /** Durak başı indi-bindi servis süresi (dakika, varsayılan 1.2 dk) */
    stopDwellMinutes: number;
    /** Yolcunun solo sürüş süresine kıyasla izin verilen maksimum oransal ek süre (varsayılan 0.32 = %32) */
    maxRelativeDetourRatio: number;
    /** Uzun yolculuklarda bile aşılamayacak mutlak maksimum ek süre tavanı (varsayılan 10 dk) */
    maxAbsoluteExtraMinutes: number;
    /** Çok kısa (<5 dk) şehir içi yolculuklarda minimum sapma tolerans tabanı (varsayılan 2.8 dk) */
    minExtraMinutesAllowance: number;
    /** Yolcunun solo mesafesine kıyasla maksimum araç içi mesafe çarpanı (varsayılan 1.42) */
    maxDistanceDetourFactor: number;
    /** Araçta başka yolcu varken bir erken-varış durağında maksimum bekleme süresi (varsayılan 4.0 dk) */
    maxOnboardStopWaitMinutes: number;
    /** Bir yolcunun toplam araç içi bekleme üst sınırı (varsayılan 6.0 dk) */
    maxPassengerTotalWaitMinutes: number;
}

export const DEFAULT_HARD_CONSTRAINT_CONFIG: HardConstraintConfig = {
    vehicleCapacity: 4,
    stopDwellMinutes: 0.75,
    maxRelativeDetourRatio: 0.35,
    maxAbsoluteExtraMinutes: 12.0,
    minExtraMinutesAllowance: 4.5,
    maxDistanceDetourFactor: 1.45,
    maxOnboardStopWaitMinutes: 4.0,
    maxPassengerTotalWaitMinutes: 6.0,
};

export type HardViolationCode =
    | 'INVALID_PERMUTATION'
    | 'PRECEDENCE_VIOLATION'
    | 'CAPACITY_EXCEEDED'
    | 'TIME_WINDOW_LATE'
    | 'ONBOARD_WAITING_EXCEEDED'
    | 'INDIVIDUAL_TIME_DETOUR_EXCEEDED'
    | 'INDIVIDUAL_DISTANCE_DETOUR_EXCEEDED'
    | 'DRIVER_SHIFT_EXCEEDED';

export interface HardViolationDetail {
    code: HardViolationCode;
    requestId?: string;
    stopId?: string;
    message: string;
    observedValue: number;
    limitValue: number;
}

export interface PoolStopNode {
    stopIndex: number;
    stopId: string;
    requestId: string;
    requestIndex: number;
    passengerName: string;
    type: 'pickup' | 'dropoff';
    deltaLoad: number;
    pairedStopIndex: number;
    /** Matris içindeki satır/sütun indeksi */
    matrixNodeIndex: number;
    point: PoolStopWindowPoint;
}

export interface EvaluatedStopTimelineStep {
    sequenceNumber: number;
    stop: PoolStopNode;
    legDistanceKm: number;
    legTravelMinutes: number;
    cumulativeDistanceKm: number;
    arrivalMinute: number;
    waitingMinutes: number;
    serviceStartMinute: number;
    departureMinute: number;
    latenessMinutes: number;
    slackMinutes: number;
    loadBeforeStop: number;
    loadAfterStop: number;
}

export interface PassengerIndividualMetrics {
    requestId: string;
    passengerName: string;
    soloDistanceKm: number;
    soloDurationMinutes: number;
    pooledInVehicleDistanceKm: number;
    pooledInVehicleDurationMinutes: number;
    extraDurationMinutes: number;
    allowedExtraDurationMinutes: number;
    timeDetourRatio: number;
    distanceDetourFactor: number;
    inVehicleWaitingMinutes: number;
    pickupArrivalMinute: number;
    pickupServiceMinute: number;
    dropoffArrivalMinute: number;
    dropoffSlackMinutes: number;
    isHardFeasible: boolean;
}

export interface HardFeasibilityEvaluation {
    isFeasible: boolean;
    violations: HardViolationDetail[];
    optimalDepartureMinute: number;
    driverAccessDistanceKm: number;
    driverAccessMinutes: number;
    totalVehicleDistanceKm: number;
    totalRouteDurationMinutes: number;
    totalSumOfSoloDistanceKm: number;
    totalSumOfSoloDurationMinutes: number;
    vehicleKmSaved: number;
    vehicleKmSavingsRatio: number;
    totalWaitingMinutes: number;
    totalOnboardWaitingMinutes: number;
    maxLoadObserved: number;
    averageTimeDetourRatio: number;
    maxExtraMinutesObserved: number;
    averageSlackMinutes: number;
    steps: EvaluatedStopTimelineStep[];
    passengerMetrics: PassengerIndividualMetrics[];
}

export interface PoolProblemInstance {
    driver: BasePoolDriverContext | null;
    requests: BasePoolPassengerRequest[];
    stops: PoolStopNode[];
    matrix: AsymmetricTravelMatrix;
    hasDriverNodeInMatrix: boolean;
}

/**
 * Verilen sürücü (opsiyonel) ve yolcu talepleri için durak düğümlerini oluşturur.
 * Eğer driver mevcutsa matrix[0] = driver.location, matrix[1..2k] = stops[0..2k-1].
 * Eğer driver henüz atanmamışsa (ön-havuzlama aşaması) matrix[0..2k-1] = stops[0..2k-1].
 */
export const extractPoolStopPoints = (
    requests: BasePoolPassengerRequest[],
    driver: BasePoolDriverContext | null = null
): DirectedNodePoint[] => {
    const pts: DirectedNodePoint[] = [];
    if (driver) {
        pts.push(driver.location);
    }
    for (const req of requests) {
        pts.push(req.pickup);
        pts.push(req.dropoff);
    }
    return pts;
};

export const createPoolProblemInstance = (
    requests: BasePoolPassengerRequest[],
    matrix: AsymmetricTravelMatrix,
    driver: BasePoolDriverContext | null = null
): PoolProblemInstance => {
    const hasDriverNodeInMatrix = driver !== null;
    const offset = hasDriverNodeInMatrix ? 1 : 0;
    const stops: PoolStopNode[] = [];

    requests.forEach((req, rIdx) => {
        const seats = Math.max(1, req.seats || 1);
        const pStopIdx = rIdx * 2;
        const dStopIdx = rIdx * 2 + 1;

        stops.push({
            stopIndex: pStopIdx,
            stopId: `${req.id}-P`,
            requestId: req.id,
            requestIndex: rIdx,
            passengerName: req.passengerName,
            type: 'pickup',
            deltaLoad: seats,
            pairedStopIndex: dStopIdx,
            matrixNodeIndex: offset + pStopIdx,
            point: req.pickup,
        });

        stops.push({
            stopIndex: dStopIdx,
            stopId: `${req.id}-D`,
            requestId: req.id,
            requestIndex: rIdx,
            passengerName: req.passengerName,
            type: 'dropoff',
            deltaLoad: -seats,
            pairedStopIndex: pStopIdx,
            matrixNodeIndex: offset + dStopIdx,
            point: req.dropoff,
        });
    });

    return {
        driver,
        requests,
        stops,
        matrix: calibrateDirectCorridorPairsInMatrix(requests, stops, matrix),
        hasDriverNodeInMatrix,
    };
};

/**
 * Çevrimdışı koridor modunda bir talebin tanımlı kavşak/köprü omurgası (corridorWaypoints) varsa,
 * doğrudan P_i -> D_i matris hücresini dağ/deniz üzerinden kuş uçuşu kestirme yerine kendi gerçek
 * koridor omurgası toplamıyla tutarlı hale getirir.
 */
const calibrateDirectCorridorPairsInMatrix = (
    requests: BasePoolPassengerRequest[],
    stops: PoolStopNode[],
    matrix: AsymmetricTravelMatrix
): AsymmetricTravelMatrix => {
    if (
        matrix.source !== 'directed-corridor-fallback' ||
        !requests.some((r) => r.corridorWaypoints && r.corridorWaypoints.length > 0)
    ) {
        return matrix;
    }

    const distanceKm = matrix.distanceKm.map((row) => [...row]);
    const durationMinutes = matrix.durationMinutes.map((row) => [...row]);

    requests.forEach((req, rIdx) => {
        if (!req.corridorWaypoints || req.corridorWaypoints.length === 0) return;
        const chain: DirectedNodePoint[] = [req.pickup, ...req.corridorWaypoints, req.dropoff];
        const chainMat = buildDirectedTravelMatrix(chain, {
            trafficMultiplier: matrix.trafficMultiplier,
        });
        let sumKm = 0;
        let sumMin = 0;
        for (let k = 0; k < chain.length - 1; k++) {
            sumKm += chainMat.distanceKm[k][k + 1];
            sumMin += chainMat.durationMinutes[k][k + 1];
        }
        const pIdx = stops[rIdx * 2].matrixNodeIndex;
        const dIdx = stops[rIdx * 2 + 1].matrixNodeIndex;
        distanceKm[pIdx][dIdx] = Number(Math.max(distanceKm[pIdx][dIdx], sumKm).toFixed(3));
        durationMinutes[pIdx][dIdx] = Number(
            Math.max(durationMinutes[pIdx][dIdx], sumMin).toFixed(2)
        );
    });

    return {
        ...matrix,
        distanceKm,
        durationMinutes,
    };
};

/**
 * Yolcunun solo (doğrudan) sürüş süresine göre izin verilen maksimum ek süreyi (dk) hesaplar:
 * izin = max(minFloor, min(alpha * T_solo, deltaT_max))
 */
export const computeAllowedExtraMinutes = (
    soloDurationMinutes: number,
    req: BasePoolPassengerRequest,
    config: HardConstraintConfig
): number => {
    const ratio = req.maxDetourRatioOverride ?? config.maxRelativeDetourRatio;
    const absCap = req.maxExtraMinutesOverride ?? config.maxAbsoluteExtraMinutes;
    const proportional = soloDurationMinutes * ratio;
    return Number(
        Math.max(config.minExtraMinutesAllowance, Math.min(proportional, absCap)).toFixed(2)
    );
};

/**
 * Savelsbergh (1992) İleri Zaman Bolluğu (Forward Time Slack) prensibiyle,
 * hiçbir durağın latestMinute sınırını ihlal etmeden araç içi erken-varış beklemelerini
 * minimize eden optimal başlangıç kalkış dakikasını O(n) sürede bulur.
 */
const computeOptimalDepartureMinute = (
    order: number[],
    instance: PoolProblemInstance,
    dwellMinutes: number
): number => {
    if (order.length === 0) return 0;
    const { stops, matrix, driver, hasDriverNodeInMatrix } = instance;

    const firstStop = stops[order[0]];
    const accessMin = hasDriverNodeInMatrix
        ? matrix.durationMinutes[0][firstStop.matrixNodeIndex]
        : 0;
    const minStart = driver?.earliestAvailableMinute ?? Math.max(0, firstStop.point.earliestMinute - accessMin);

    // 1. Önce minStart ile ileri simülasyon yapıp erken beklemeleri ve son teslim bolluğunu (forward slack) ölç
    let clock = minStart;
    let totalShiftDesire = 0;
    let minForwardSlack = Infinity;

    for (let k = 0; k < order.length; k++) {
        const stop = stops[order[k]];
        const travel =
            k === 0
                ? accessMin
                : matrix.durationMinutes[stops[order[k - 1]].matrixNodeIndex][stop.matrixNodeIndex];

        const arrival = clock + travel;
        const wait = Math.max(0, stop.point.earliestMinute - arrival);
        const serviceStart = arrival + wait;
        const slack = stop.point.latestMinute - serviceStart;

        // Biriktirilen kaydırma isteği mevcut durağın kalan zaman bolluğunu aşamaz
        const feasibleExtraShift = Math.max(0, Math.min(wait, slack));
        if (wait > 0 && minForwardSlack > 0) {
            totalShiftDesire += Math.min(feasibleExtraShift, minForwardSlack);
        }

        minForwardSlack = Math.min(minForwardSlack, Math.max(0, slack - wait));
        clock = serviceStart + dwellMinutes;
    }

    const maxStartByFirstStop = Math.max(minStart, firstStop.point.latestMinute - accessMin);
    return Number(Math.min(maxStartByFirstStop, minStart + totalShiftDesire).toFixed(2));
};

/**
 * Base Pool Matching Engine v2 — SERT KISIT (HARD CONSTRAINT) DOĞRULAMA MOTORU
 *
 * Ağırlıklı skor ne olursa olsun aşağıdaki 6 sert kısıttan TEK BİRİ bile ihlal edilirse
 * isFeasible = false döndürür:
 *   1. Tam Permütasyon & Öncelik (Pickup_i -> Dropoff_i)
 *   2. Dinamik Araç Koltuk Kapasitesi (0 <= load <= capacity)
 *   3. Sert Zaman Penceresi (Her durakta varış <= latestMinute, lateness == 0)
 *   4. Araç İçi Maksimum Bekleme Süresi (Yolcu araçtayken erken durak beklemesi <= limit)
 *   5. Her Yolcu İçin Ayrı Bireysel Süre ve Mesafe Sapma Tavanı (Individual Detour Cap)
 *   6. Sürücü Vardiya / Müsaitlik Penceresi
 */
export const evaluateHardPDPTWRoute = (
    order: number[],
    instance: PoolProblemInstance,
    partialConfig: Partial<HardConstraintConfig> = {}
): HardFeasibilityEvaluation => {
    const config: HardConstraintConfig = {
        ...DEFAULT_HARD_CONSTRAINT_CONFIG,
        ...(instance.driver ? { vehicleCapacity: instance.driver.vehicleCapacity } : {}),
        ...partialConfig,
    };

    const { stops, requests, matrix, driver, hasDriverNodeInMatrix } = instance;
    const n = stops.length;
    const violations: HardViolationDetail[] = [];

    if (n === 0) {
        return {
            isFeasible: true,
            violations: [],
            optimalDepartureMinute: 0,
            driverAccessDistanceKm: 0,
            driverAccessMinutes: 0,
            totalVehicleDistanceKm: 0,
            totalRouteDurationMinutes: 0,
            totalSumOfSoloDistanceKm: 0,
            totalSumOfSoloDurationMinutes: 0,
            vehicleKmSaved: 0,
            vehicleKmSavingsRatio: 0,
            totalWaitingMinutes: 0,
            totalOnboardWaitingMinutes: 0,
            maxLoadObserved: 0,
            averageTimeDetourRatio: 0,
            maxExtraMinutesObserved: 0,
            averageSlackMinutes: 0,
            steps: [],
            passengerMetrics: [],
        };
    }

    // 1. Permütasyon, Öncelik (Pickup -> Dropoff) ve Kapasite Doğrulaması
    if (order.length !== n) {
        violations.push({
            code: 'INVALID_PERMUTATION',
            message: `Durak sayısı uyuşmuyor: beklenen ${n}, gelen ${order.length}`,
            observedValue: order.length,
            limitValue: n,
        });
    }

    const visited = new Uint8Array(n);
    const pickedUp = new Uint8Array(requests.length);
    let loadCheck = driver?.initialOnboardSeats ?? 0;

    for (let k = 0; k < order.length; k++) {
        const sIdx = order[k];
        if (sIdx < 0 || sIdx >= n || visited[sIdx]) {
            violations.push({
                code: 'INVALID_PERMUTATION',
                message: `Geçersiz veya mükerrer durak indeksi: ${sIdx}`,
                observedValue: sIdx,
                limitValue: n - 1,
            });
            break;
        }
        visited[sIdx] = 1;
        const stop = stops[sIdx];

        if (stop.type === 'pickup') {
            pickedUp[stop.requestIndex] = 1;
            loadCheck += stop.deltaLoad;
            if (loadCheck > config.vehicleCapacity) {
                violations.push({
                    code: 'CAPACITY_EXCEEDED',
                    requestId: stop.requestId,
                    stopId: stop.stopId,
                    message: `${stop.passengerName} binişinde koltuk kapasitesi aşıldı (${loadCheck}/${config.vehicleCapacity})`,
                    observedValue: loadCheck,
                    limitValue: config.vehicleCapacity,
                });
            }
        } else {
            if (!pickedUp[stop.requestIndex]) {
                violations.push({
                    code: 'PRECEDENCE_VIOLATION',
                    requestId: stop.requestId,
                    stopId: stop.stopId,
                    message: `${stop.passengerName} alış (pickup) yapılmadan iniş (dropoff) yapılamaz`,
                    observedValue: k,
                    limitValue: -1,
                });
            }
            loadCheck += stop.deltaLoad;
        }
    }

    if (violations.some((v) => v.code === 'INVALID_PERMUTATION')) {
        return {
            isFeasible: false,
            violations,
            optimalDepartureMinute: 0,
            driverAccessDistanceKm: 0,
            driverAccessMinutes: 0,
            totalVehicleDistanceKm: 0,
            totalRouteDurationMinutes: 0,
            totalSumOfSoloDistanceKm: 0,
            totalSumOfSoloDurationMinutes: 0,
            vehicleKmSaved: 0,
            vehicleKmSavingsRatio: 0,
            totalWaitingMinutes: 0,
            totalOnboardWaitingMinutes: 0,
            maxLoadObserved: loadCheck,
            averageTimeDetourRatio: 0,
            maxExtraMinutesObserved: 0,
            averageSlackMinutes: 0,
            steps: [],
            passengerMetrics: [],
        };
    }

    // 2. Optimal Kalkış Zamanı (Savelsbergh Forward Time Slack) ve Kronolojik Simülasyon
    const optimalDepartureMinute = computeOptimalDepartureMinute(
        order,
        instance,
        config.stopDwellMinutes
    );

    const steps: EvaluatedStopTimelineStep[] = [];
    const pickupStepByReq = new Array<number>(requests.length).fill(-1);
    const dropoffStepByReq = new Array<number>(requests.length).fill(-1);

    let currentClock = optimalDepartureMinute;
    let currentLoad = driver?.initialOnboardSeats ?? 0;
    let maxLoadObserved = currentLoad;
    let cumulativeDistanceKm = 0;
    let totalWaitingMinutes = 0;
    let totalOnboardWaitingMinutes = 0;
    let sumSlackMinutes = 0;

    const firstStop = stops[order[0]];
    const driverAccessDistanceKm = hasDriverNodeInMatrix
        ? matrix.distanceKm[0][firstStop.matrixNodeIndex]
        : 0;
    const driverAccessMinutes = hasDriverNodeInMatrix
        ? matrix.durationMinutes[0][firstStop.matrixNodeIndex]
        : 0;

    for (let k = 0; k < order.length; k++) {
        const stop = stops[order[k]];
        const legDistanceKm =
            k === 0
                ? driverAccessDistanceKm
                : matrix.distanceKm[stops[order[k - 1]].matrixNodeIndex][stop.matrixNodeIndex];
        const legTravelMinutes =
            k === 0
                ? driverAccessMinutes
                : matrix.durationMinutes[stops[order[k - 1]].matrixNodeIndex][stop.matrixNodeIndex];

        cumulativeDistanceKm += legDistanceKm;
        const arrivalMinute = currentClock + legTravelMinutes;
        const waitingMinutes = Math.max(0, stop.point.earliestMinute - arrivalMinute);
        const serviceStartMinute = arrivalMinute + waitingMinutes;
        const departureMinute =
            k === order.length - 1 ? serviceStartMinute : serviceStartMinute + config.stopDwellMinutes;

        // SERT KISIT 3: Zaman Penceresi Son Teslim / Alış (Lateness == 0 Zorunluluğu)
        const latenessMinutes = Math.max(0, arrivalMinute - stop.point.latestMinute);
        if (latenessMinutes > 1e-4) {
            violations.push({
                code: 'TIME_WINDOW_LATE',
                requestId: stop.requestId,
                stopId: stop.stopId,
                message: `${stop.passengerName} (${stop.type}) zaman penceresi aşıldı (+${latenessMinutes.toFixed(1)} dk gecikme)`,
                observedValue: Number(arrivalMinute.toFixed(2)),
                limitValue: stop.point.latestMinute,
            });
        }

        // SERT KISIT 4: Araçta Başka Yolcu Varken Durakta Erken Varış Beklemesi
        const loadBeforeStop = currentLoad;
        if (loadBeforeStop > 0 && waitingMinutes > config.maxOnboardStopWaitMinutes + 1e-4) {
            violations.push({
                code: 'ONBOARD_WAITING_EXCEEDED',
                requestId: stop.requestId,
                stopId: stop.stopId,
                message: `Araçta yolcu varken ${stop.point.label} durağında bekleme sınırı aşıldı (${waitingMinutes.toFixed(1)} dk)`,
                observedValue: Number(waitingMinutes.toFixed(2)),
                limitValue: config.maxOnboardStopWaitMinutes,
            });
        }

        totalWaitingMinutes += waitingMinutes;
        if (loadBeforeStop > 0) {
            totalOnboardWaitingMinutes += waitingMinutes;
        }

        const loadAfterStop = loadBeforeStop + stop.deltaLoad;
        if (loadAfterStop > maxLoadObserved) {
            maxLoadObserved = loadAfterStop;
        }

        const slackMinutes = Math.max(0, stop.point.latestMinute - serviceStartMinute);
        sumSlackMinutes += slackMinutes;

        steps.push({
            sequenceNumber: k + 1,
            stop,
            legDistanceKm: Number(legDistanceKm.toFixed(3)),
            legTravelMinutes: Number(legTravelMinutes.toFixed(2)),
            cumulativeDistanceKm: Number(cumulativeDistanceKm.toFixed(3)),
            arrivalMinute: Number(arrivalMinute.toFixed(2)),
            waitingMinutes: Number(waitingMinutes.toFixed(2)),
            serviceStartMinute: Number(serviceStartMinute.toFixed(2)),
            departureMinute: Number(departureMinute.toFixed(2)),
            latenessMinutes: Number(latenessMinutes.toFixed(2)),
            slackMinutes: Number(slackMinutes.toFixed(2)),
            loadBeforeStop,
            loadAfterStop,
        });

        if (stop.type === 'pickup') {
            pickupStepByReq[stop.requestIndex] = k;
        } else {
            dropoffStepByReq[stop.requestIndex] = k;
        }

        currentLoad = loadAfterStop;
        currentClock = departureMinute;
    }

    // SERT KISIT 6: Sürücü Vardiya / Son Bitiş Zamanı Kısıtı
    if (
        driver?.latestShiftEndMinute !== undefined &&
        currentClock > driver.latestShiftEndMinute + 1e-4
    ) {
        violations.push({
            code: 'DRIVER_SHIFT_EXCEEDED',
            message: `Havuz bitiş zamanı (${currentClock.toFixed(1)}) sürücü müsaitlik sonunu (${driver.latestShiftEndMinute}) aşıyor`,
            observedValue: Number(currentClock.toFixed(2)),
            limitValue: driver.latestShiftEndMinute,
        });
    }

    // 3. SERT KISIT 5: Her Yolcu İçin Ayrı Bireysel Süre & Mesafe Sapma (Individual Detour) Hesabı
    const passengerMetrics: PassengerIndividualMetrics[] = [];
    let totalSumOfSoloDistanceKm = 0;
    let totalSumOfSoloDurationMinutes = 0;
    let sumDetourRatio = 0;
    let maxExtraMinutesObserved = 0;

    for (let rIdx = 0; rIdx < requests.length; rIdx++) {
        const req = requests[rIdx];
        const pStopNode = stops[rIdx * 2];
        const dStopNode = stops[rIdx * 2 + 1];

        const soloDist = Math.max(
            0.25,
            matrix.distanceKm[pStopNode.matrixNodeIndex][dStopNode.matrixNodeIndex]
        );
        const soloDur = Math.max(
            1.0,
            matrix.durationMinutes[pStopNode.matrixNodeIndex][dStopNode.matrixNodeIndex]
        );

        totalSumOfSoloDistanceKm += soloDist;
        totalSumOfSoloDurationMinutes += soloDur;

        const pStepIdx = pickupStepByReq[rIdx];
        const dStepIdx = dropoffStepByReq[rIdx];

        if (pStepIdx === -1 || dStepIdx === -1 || pStepIdx >= dStepIdx) {
            continue;
        }

        const pStep = steps[pStepIdx];
        const dStep = steps[dStepIdx];

        const pooledInVehicleDistanceKm = Number(
            Math.max(0, dStep.cumulativeDistanceKm - pStep.cumulativeDistanceKm).toFixed(3)
        );
        // Yolcu biniş servisi tamamlanıp araç kalktığı andan (pStep.departureMinute veya pStep.serviceStartMinute)
        // kendi iniş durağına varışına kadar geçen süre:
        const pooledInVehicleDurationMinutes = Number(
            Math.max(0, dStep.arrivalMinute - pStep.departureMinute).toFixed(2)
        );

        let inVehicleWaitingMinutes = 0;
        for (let mid = pStepIdx + 1; mid <= dStepIdx; mid++) {
            inVehicleWaitingMinutes += steps[mid].waitingMinutes;
        }

        const extraDurationMinutes = Number(
            Math.max(0, pooledInVehicleDurationMinutes - soloDur).toFixed(2)
        );
        const allowedExtraDurationMinutes = computeAllowedExtraMinutes(soloDur, req, config);
        const timeDetourRatio = Number((extraDurationMinutes / soloDur).toFixed(3));
        const distanceDetourFactor = Number((pooledInVehicleDistanceKm / soloDist).toFixed(3));

        if (extraDurationMinutes > maxExtraMinutesObserved) {
            maxExtraMinutesObserved = extraDurationMinutes;
        }
        sumDetourRatio += timeDetourRatio;

        let passengerFeasible = true;

        if (extraDurationMinutes > allowedExtraDurationMinutes + 1e-4) {
            passengerFeasible = false;
            violations.push({
                code: 'INDIVIDUAL_TIME_DETOUR_EXCEEDED',
                requestId: req.id,
                message: `${req.passengerName} bireysel süre sapması aşıldı (+${extraDurationMinutes.toFixed(1)} dk > izin verilen +${allowedExtraDurationMinutes.toFixed(1)} dk)`,
                observedValue: extraDurationMinutes,
                limitValue: allowedExtraDurationMinutes,
            });
        }

        // Çok kısa (<2.5 km) sürüşlerde +1.1 km ek mesafe toleransı tanı, uzunlarda oransal sınırı uygula
        const allowedMaxPooledKm = Math.max(
            soloDist + 1.1,
            soloDist * config.maxDistanceDetourFactor
        );
        if (pooledInVehicleDistanceKm > allowedMaxPooledKm + 1e-3) {
            passengerFeasible = false;
            violations.push({
                code: 'INDIVIDUAL_DISTANCE_DETOUR_EXCEEDED',
                requestId: req.id,
                message: `${req.passengerName} bireysel mesafe sapması aşıldı (${pooledInVehicleDistanceKm.toFixed(2)} km > ${allowedMaxPooledKm.toFixed(2)} km)`,
                observedValue: pooledInVehicleDistanceKm,
                limitValue: Number(allowedMaxPooledKm.toFixed(2)),
            });
        }

        if (inVehicleWaitingMinutes > config.maxPassengerTotalWaitMinutes + 1e-4) {
            passengerFeasible = false;
            violations.push({
                code: 'ONBOARD_WAITING_EXCEEDED',
                requestId: req.id,
                message: `${req.passengerName} araç içi toplam bekleme süresi aşıldı (${inVehicleWaitingMinutes.toFixed(1)} dk)`,
                observedValue: Number(inVehicleWaitingMinutes.toFixed(2)),
                limitValue: config.maxPassengerTotalWaitMinutes,
            });
        }

        if (dStep.latenessMinutes > 1e-4 || pStep.latenessMinutes > 1e-4) {
            passengerFeasible = false;
        }

        passengerMetrics.push({
            requestId: req.id,
            passengerName: req.passengerName,
            soloDistanceKm: Number(soloDist.toFixed(3)),
            soloDurationMinutes: Number(soloDur.toFixed(2)),
            pooledInVehicleDistanceKm,
            pooledInVehicleDurationMinutes,
            extraDurationMinutes,
            allowedExtraDurationMinutes,
            timeDetourRatio,
            distanceDetourFactor,
            inVehicleWaitingMinutes: Number(inVehicleWaitingMinutes.toFixed(2)),
            pickupArrivalMinute: pStep.arrivalMinute,
            pickupServiceMinute: pStep.serviceStartMinute,
            dropoffArrivalMinute: dStep.arrivalMinute,
            dropoffSlackMinutes: dStep.slackMinutes,
            isHardFeasible: passengerFeasible,
        });
    }

    const totalVehicleDistanceKm = Number(cumulativeDistanceKm.toFixed(3));
    const totalRouteDurationMinutes = Number((currentClock - optimalDepartureMinute).toFixed(2));
    const vehicleKmSaved = Number(
        Math.max(0, totalSumOfSoloDistanceKm - totalVehicleDistanceKm).toFixed(3)
    );
    const vehicleKmSavingsRatio =
        totalSumOfSoloDistanceKm > 0
            ? Number((vehicleKmSaved / totalSumOfSoloDistanceKm).toFixed(4))
            : 0;

    return {
        isFeasible: violations.length === 0,
        violations,
        optimalDepartureMinute,
        driverAccessDistanceKm: Number(driverAccessDistanceKm.toFixed(3)),
        driverAccessMinutes: Number(driverAccessMinutes.toFixed(2)),
        totalVehicleDistanceKm,
        totalRouteDurationMinutes,
        totalSumOfSoloDistanceKm: Number(totalSumOfSoloDistanceKm.toFixed(3)),
        totalSumOfSoloDurationMinutes: Number(totalSumOfSoloDurationMinutes.toFixed(2)),
        vehicleKmSaved,
        vehicleKmSavingsRatio,
        totalWaitingMinutes: Number(totalWaitingMinutes.toFixed(2)),
        totalOnboardWaitingMinutes: Number(totalOnboardWaitingMinutes.toFixed(2)),
        maxLoadObserved,
        averageTimeDetourRatio:
            requests.length > 0 ? Number((sumDetourRatio / requests.length).toFixed(4)) : 0,
        maxExtraMinutesObserved,
        averageSlackMinutes:
            steps.length > 0 ? Number((sumSlackMinutes / steps.length).toFixed(2)) : 0,
        steps,
        passengerMetrics,
    };
};
