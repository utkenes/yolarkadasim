import {
    addDoc,
    collection,
    doc,
    getDoc,
    onSnapshot,
    query,
    updateDoc,
    where,
} from 'firebase/firestore';
import {
    BasePoolPassengerRequest,
    buildDirectedTravelMatrix,
    buildIndexedMasterMatrix,
    calculateMultiComponentShapleyV2,
    createSingletonPool,
    DiscretizedPassengerCorridor,
    discretizePassengerCorridor,
    EvaluatedPoolCandidate,
    extractPoolStopPoints,
    GeoPoint,
    PassengerShapleyV2Breakdown,
    reoptimizePoolOnDynamicEvent,
    resolveAsymmetricTravelMatrix,
    solveOptimalSinglePoolOrder,
    tryAdmitRequestToActivePool,
} from '../algorithms';
import { db } from '../config/firebase';

export type SharedPoolLifecycleStatus =
    | 'pooling_open'
    | 'pool_matched'
    | 'driver_assigned'
    | 'active_multistop'
    | 'completed'
    | 'cancelled';

export interface PersistedPoolStopStep {
    sequenceNumber: number;
    stopId: string;
    requestId: string;
    passengerName: string;
    type: 'pickup' | 'dropoff';
    label: string;
    latitude: number;
    longitude: number;
    arrivalMinute: number;
    serviceStartMinute: number;
    slackMinutes: number;
    legDistanceKm: number;
    loadAfterStop: number;
    completed: boolean;
}

export interface SharedRidePoolRecord {
    id: string;
    status: SharedPoolLifecycleStatus;
    participantIds: string[];
    driverId: string | null;
    driverName: string | null;
    vehicleType: string;
    vehicleCapacity: number;
    bookedSeats: number;
    scheduledDepartureIso: string;
    departureOffsetMinutes: number;
    flexibilityMinutes: number;
    stopOrder: number[];
    currentStopCursor: number;
    requests: BasePoolPassengerRequest[];
    orderedSteps: PersistedPoolStopStep[];
    shapleyShares: PassengerShapleyV2Breakdown[];
    poolQualityScore: number;
    totalVehicleDistanceKm: number;
    totalRouteDurationMinutes: number;
    vehicleKmSaved: number;
    vehicleKmSavingsPercent: number;
    totalPoolPayoutTL: number;
    totalSoloReferenceTL: number;
    matrixSource: string;
    createdAt: string;
    updatedAt: string;
}

export interface CreateBasePoolInput {
    passengerId: string;
    passengerName: string;
    pickup: GeoPoint;
    pickupLabel: string;
    dropoff: GeoPoint;
    dropoffLabel: string;
    departureOffsetMinutes: number;
    flexibilityMinutes: number;
    seats: number;
}

export interface CandidateOpenPoolMatchPreview {
    pool: SharedRidePoolRecord;
    evaluatedCandidate: EvaluatedPoolCandidate;
    myEstimatedShapleyFareTL: number;
    mySoloReferenceFareTL: number;
    mySavingsPercent: number;
    overlapPercent: number;
    addedMarginalMinutesToExisting: number;
}

/**
 * Bir yolcu için haritada anlık Base Pool fiyat önizlemesini (Solo vs Base Plan Tavan vs Hedef Shapley) hesaplar.
 */
export const estimateBasePoolUpfrontQuote = (
    pickup: GeoPoint,
    dropoff: GeoPoint,
    seats = 1
): {
    soloDistanceKm: number;
    soloDurationMinutes: number;
    soloFareTL: number;
    basePlanGuaranteedCapTL: number;
    projectedTwoRiderShapleyTL: number;
} => {
    const dummyReq: BasePoolPassengerRequest = {
        id: 'quote-self',
        passengerName: 'Yolcu',
        seats,
        pickup: {
            ...pickup,
            label: 'Alış',
            earliestMinute: 0,
            latestMinute: 15,
        },
        dropoff: {
            ...dropoff,
            label: 'Varış',
            earliestMinute: 5,
            latestMinute: 60,
        },
    };

    // İdeal yol üstü eşleşme projeksiyonu için koridorun orta %65 kesitini paylaşan referans eş-yolcu
    const coRiderRef: BasePoolPassengerRequest = {
        id: 'quote-corider',
        passengerName: 'Referans Eş-Yolcu',
        seats: 1,
        pickup: {
            latitude: pickup.latitude + (dropoff.latitude - pickup.latitude) * 0.2,
            longitude: pickup.longitude + (dropoff.longitude - pickup.longitude) * 0.2,
            label: 'Yol Üstü Alış',
            earliestMinute: 2,
            latestMinute: 20,
        },
        dropoff: {
            latitude: pickup.latitude + (dropoff.latitude - pickup.latitude) * 0.85,
            longitude: pickup.longitude + (dropoff.longitude - pickup.longitude) * 0.85,
            label: 'Yol Üstü İniş',
            earliestMinute: 6,
            latestMinute: 60,
        },
    };

    const soloMat = buildDirectedTravelMatrix([dummyReq.pickup, dummyReq.dropoff]);
    const soloShapley = calculateMultiComponentShapleyV2([dummyReq], soloMat);
    const soloFareTL = Math.max(65, Math.round((soloShapley.totalSoloFaresTL || 90) / 5) * 5);

    const pairMat = buildDirectedTravelMatrix(extractPoolStopPoints([dummyReq, coRiderRef]));
    const pairShapley = calculateMultiComponentShapleyV2([dummyReq, coRiderRef], pairMat);
    const myPairShare = pairShapley.shares.find((s) => s.requestId === 'quote-self');

    const basePlanGuaranteedCapTL = Math.max(
        55,
        Math.round((soloFareTL * 0.82) / 5) * 5
    );
    const projectedTwoRiderShapleyTL = myPairShare
        ? Math.min(
              basePlanGuaranteedCapTL - 5,
              Math.max(45, Math.round(myPairShare.shapleyFareTL / 5) * 5)
          )
        : Math.round((soloFareTL * 0.66) / 5) * 5;

    return {
        soloDistanceKm: Number(soloMat.distanceKm[0][1].toFixed(2)),
        soloDurationMinutes: Number(soloMat.durationMinutes[0][1].toFixed(1)),
        soloFareTL,
        basePlanGuaranteedCapTL,
        projectedTwoRiderShapleyTL,
    };
};

export const buildBasePoolRequestFromInput = (
    input: CreateBasePoolInput
): BasePoolPassengerRequest => {
    const tempMat = buildDirectedTravelMatrix([input.pickup, input.dropoff]);
    const soloMin = Math.max(4, tempMat.durationMinutes[0][1]);
    const flex = Math.max(5, input.flexibilityMinutes);
    const pEarliest = Math.max(0, input.departureOffsetMinutes);
    const pLatest = pEarliest + flex;
    const allowedDetour = Math.max(5, Math.min(soloMin * 0.35, 12));
    const dEarliest = pEarliest + Math.max(2, Math.floor(soloMin * 0.75));
    const dLatest = Number((pLatest + soloMin + allowedDetour + 2.5).toFixed(1));

    return {
        id: `req_${input.passengerId}_${Date.now().toString(36)}`,
        passengerName: input.passengerName,
        seats: Math.max(1, Math.min(2, input.seats)),
        pickup: {
            latitude: input.pickup.latitude,
            longitude: input.pickup.longitude,
            label: input.pickupLabel || 'Mevcut Konum',
            earliestMinute: pEarliest,
            latestMinute: pLatest,
        },
        dropoff: {
            latitude: input.dropoff.latitude,
            longitude: input.dropoff.longitude,
            label: input.dropoffLabel,
            earliestMinute: dEarliest,
            latestMinute: dLatest,
        },
    };
};

const serializeCandidateToPayload = (
    evaluated: EvaluatedPoolCandidate,
    shapleyShares: PassengerShapleyV2Breakdown[],
    totalPoolPayoutTL: number,
    totalSoloReferenceTL: number,
    matrixSource: string,
    departureOffsetMinutes: number,
    flexibilityMinutes: number,
    existingPool?: Partial<SharedRidePoolRecord>
) => {
    const participantIds = Array.from(
        new Set(
            evaluated.requests.map((r) => {
                const parts = r.id.split('_');
                return parts.length >= 3 ? parts[1] : r.id;
            })
        )
    );

    const bookedSeats = evaluated.requests.reduce((acc, r) => acc + (r.seats || 1), 0);
    const orderedSteps: PersistedPoolStopStep[] = evaluated.feasibility.steps.map((st, idx) => ({
        sequenceNumber: idx + 1,
        stopId: st.stop.stopId,
        requestId: st.stop.requestId,
        passengerName: st.stop.passengerName,
        type: st.stop.type,
        label: st.stop.point.label,
        latitude: st.stop.point.latitude,
        longitude: st.stop.point.longitude,
        arrivalMinute: st.arrivalMinute,
        serviceStartMinute: st.serviceStartMinute,
        slackMinutes: st.slackMinutes,
        legDistanceKm: st.legDistanceKm,
        loadAfterStop: st.loadAfterStop,
        completed: false,
    }));

    const status: SharedPoolLifecycleStatus =
        existingPool?.driverId
            ? existingPool.status === 'active_multistop'
                ? 'active_multistop'
                : 'driver_assigned'
            : evaluated.requests.length >= 2
              ? 'pool_matched'
              : 'pooling_open';

    const scheduledDate = new Date(Date.now() + departureOffsetMinutes * 60 * 1000);

    return {
        status,
        participantIds,
        driverId: existingPool?.driverId ?? null,
        driverName: existingPool?.driverName ?? null,
        vehicleType: existingPool?.vehicleType ?? 'Sedan',
        vehicleCapacity: existingPool?.vehicleCapacity ?? 4,
        bookedSeats,
        scheduledDepartureIso:
            existingPool?.scheduledDepartureIso ?? scheduledDate.toISOString(),
        departureOffsetMinutes,
        flexibilityMinutes,
        stopOrder: evaluated.stopOrder,
        currentStopCursor: existingPool?.currentStopCursor ?? 0,
        requests: evaluated.requests,
        orderedSteps,
        shapleyShares,
        poolQualityScore: Number.isFinite(evaluated.quality.totalScore)
            ? evaluated.quality.totalScore
            : 75,
        totalVehicleDistanceKm: evaluated.feasibility.totalVehicleDistanceKm,
        totalRouteDurationMinutes: evaluated.feasibility.totalRouteDurationMinutes,
        vehicleKmSaved: evaluated.feasibility.vehicleKmSaved,
        vehicleKmSavingsPercent: Number(
            (evaluated.feasibility.vehicleKmSavingsRatio * 100).toFixed(1)
        ),
        totalPoolPayoutTL: Math.round(totalPoolPayoutTL),
        totalSoloReferenceTL: Math.round(totalSoloReferenceTL),
        matrixSource,
        updatedAt: new Date().toISOString(),
    };
};

const reconstructEvaluatedPool = (
    record: SharedRidePoolRecord,
    corridorMap: Map<string, DiscretizedPassengerCorridor>
): EvaluatedPoolCandidate | null => {
    if (!record.requests || record.requests.length === 0) return null;
    const indexed = buildIndexedMasterMatrix(record.requests);
    if (record.requests.length === 1) {
        const mat = buildDirectedTravelMatrix(extractPoolStopPoints(record.requests));
        return createSingletonPool(record.id, record.requests[0], mat);
    }
    return solveOptimalSinglePoolOrder(record.id, record.requests, indexed, corridorMap);
};

/**
 * Haritadaki açık havuzları tarayarak yolcunun yeni planıyla %100 sert kısıt + koridor uyumlu
 * olanları Base Pool Engine v2 ile puanlar ve en yüksek kaliteli eşleşmeleri sıralar.
 */
export const rankCompatibleOpenPoolsForInput = (
    input: CreateBasePoolInput,
    openPools: SharedRidePoolRecord[]
): CandidateOpenPoolMatchPreview[] => {
    const myReq = buildBasePoolRequestFromInput(input);
    const corridorMap = new Map<string, DiscretizedPassengerCorridor>();
    corridorMap.set(myReq.id, discretizePassengerCorridor(myReq));

    const results: CandidateOpenPoolMatchPreview[] = [];

    for (const pool of openPools) {
        if (pool.status !== 'pooling_open' && pool.status !== 'pool_matched') continue;
        if (pool.participantIds.includes(input.passengerId)) continue;
        if (pool.bookedSeats + input.seats > (pool.vehicleCapacity || 4)) continue;

        const baseEval = reconstructEvaluatedPool(pool, corridorMap);
        if (!baseEval) continue;

        const combinedReqs = [...baseEval.requests, myReq];
        const combinedMat = buildDirectedTravelMatrix(extractPoolStopPoints(combinedReqs));
        const decision = tryAdmitRequestToActivePool(
            baseEval,
            myReq,
            combinedMat,
            corridorMap
        );

        if (!decision.accepted || !decision.afterPool) continue;

        const shapley = calculateMultiComponentShapleyV2(combinedReqs, combinedMat);
        const myShare = shapley.shares.find((s) => s.requestId === myReq.id);
        if (!myShare) continue;

        const myPairs = decision.afterPool.pairwiseCompatibilities.filter(
            (c) => c.requestAId === myReq.id || c.requestBId === myReq.id
        );
        const bestOverlap = myPairs.reduce(
            (mx, c) => Math.max(mx, c.nestedOverlapRatio),
            0
        );

        results.push({
            pool,
            evaluatedCandidate: decision.afterPool,
            myEstimatedShapleyFareTL: Math.round(myShare.shapleyFareTL),
            mySoloReferenceFareTL: Math.round(myShare.soloFareTL),
            mySavingsPercent: myShare.savingsPercent,
            overlapPercent: Math.round(bestOverlap * 100),
            addedMarginalMinutesToExisting: decision.aggregateMarginalExtraMinutes,
        });
    }

    return results.sort(
        (a, b) =>
            b.evaluatedCandidate.quality.totalScore -
            a.evaluatedCandidate.quality.totalScore
    );
};

/**
 * Yolcunun seçtiği açık havuza katılmasını veya uyumlu havuz yoksa yeni bir Base Pool açmasını sağlar.
 * Gerçek OSRM /table/v1/driving/ asimetrik matrisini çeker (çevrimdışıysa yönlü koridora düşer).
 */
export const createOrJoinBasePool = async (
    input: CreateBasePoolInput,
    openPools: SharedRidePoolRecord[],
    explicitTargetPoolId?: string
): Promise<{ poolId: string; joinedExisting: boolean }> => {
    const myReq = buildBasePoolRequestFromInput(input);
    const corridorMap = new Map<string, DiscretizedPassengerCorridor>();
    corridorMap.set(myReq.id, discretizePassengerCorridor(myReq));

    const candidates = explicitTargetPoolId
        ? openPools.filter((p) => p.id === explicitTargetPoolId)
        : openPools.filter(
              (p) =>
                  (p.status === 'pooling_open' || p.status === 'pool_matched') &&
                  !p.participantIds.includes(input.passengerId)
          );

    // 1. Önce OSRM asimetrik matrisiyle gerçek zamanlı aday havuz doğrulaması yap
    let bestTarget: {
        pool: SharedRidePoolRecord;
        afterPool: EvaluatedPoolCandidate;
        shapley: ReturnType<typeof calculateMultiComponentShapleyV2>;
        matrixSource: string;
    } | null = null;

    for (const pool of candidates) {
        if (pool.bookedSeats + input.seats > (pool.vehicleCapacity || 4)) continue;
        const baseEval = reconstructEvaluatedPool(pool, corridorMap);
        if (!baseEval) continue;

        const combinedReqs = [...baseEval.requests, myReq];
        const asymMat = await resolveAsymmetricTravelMatrix(
            extractPoolStopPoints(combinedReqs),
            {},
            2800
        );

        const decision = tryAdmitRequestToActivePool(
            baseEval,
            myReq,
            asymMat,
            corridorMap
        );
        if (!decision.accepted || !decision.afterPool) continue;

        if (
            !bestTarget ||
            decision.afterPool.quality.totalScore > bestTarget.afterPool.quality.totalScore
        ) {
            const shapley = calculateMultiComponentShapleyV2(combinedReqs, asymMat);
            bestTarget = {
                pool,
                afterPool: decision.afterPool,
                shapley,
                matrixSource: asymMat.source,
            };
        }
    }

    if (bestTarget) {
        const payload = serializeCandidateToPayload(
            bestTarget.afterPool,
            bestTarget.shapley.shares,
            bestTarget.shapley.totalPoolCostTL,
            bestTarget.shapley.totalSoloFaresTL,
            bestTarget.matrixSource,
            bestTarget.pool.departureOffsetMinutes,
            bestTarget.pool.flexibilityMinutes,
            bestTarget.pool
        );
        await updateDoc(doc(db, 'SharedRidePools', bestTarget.pool.id), payload);
        return { poolId: bestTarget.pool.id, joinedExisting: true };
    }

    // 2. Uygun mevcut havuz yoksa yolcu için yeni bir Base Pool başlat
    const soloMat = await resolveAsymmetricTravelMatrix(
        extractPoolStopPoints([myReq]),
        {},
        2500
    );
    const soloEval = createSingletonPool('new_pool', myReq, soloMat);
    const soloShapley = calculateMultiComponentShapleyV2([myReq], soloMat);

    // Tek kişilik başlangıçta yolcuya Base Plan tavan fiyat garantisi (-%18) uygula
    const baseCapTL = Math.max(55, Math.round((soloShapley.totalSoloFaresTL * 0.82) / 5) * 5);
    const initialShares: PassengerShapleyV2Breakdown[] = soloShapley.shares.map((s) => ({
        ...s,
        shapleyFareTL: baseCapTL,
        savingsTL: Math.max(0, s.soloFareTL - baseCapTL),
        savingsPercent:
            s.soloFareTL > 0
                ? Number((((s.soloFareTL - baseCapTL) / s.soloFareTL) * 100).toFixed(1))
                : 18,
    }));

    const payload = {
        ...serializeCandidateToPayload(
            soloEval,
            initialShares,
            baseCapTL,
            soloShapley.totalSoloFaresTL,
            soloMat.source,
            input.departureOffsetMinutes,
            input.flexibilityMinutes
        ),
        createdAt: new Date().toISOString(),
    };

    const createdRef = await addDoc(collection(db, 'SharedRidePools'), payload);
    return { poolId: createdRef.id, joinedExisting: false };
};

/**
 * Tek cihazda canlı sunum/test için açık bir havuza aynı güzergâh (yol üstü) üzerinde
 * gerçekçi bir 2. veya 3. eş-yolcu talebi üretip Base Pool Engine v2 ile birleştirir.
 */
export const simulateEnRouteCoRiderJoin = async (
    pool: SharedRidePoolRecord
): Promise<{ accepted: boolean; message: string }> => {
    if (!pool.requests || pool.requests.length === 0) {
        return { accepted: false, message: 'Havuzda temel yolcu bulunamadı.' };
    }
    if (pool.requests.length >= 3) {
        return { accepted: false, message: 'Havuz maksimum 3 yolcu sınırına ulaştı.' };
    }

    const anchor = pool.requests[0];
    const idx = pool.requests.length;
    const tStart = idx === 1 ? 0.22 : 0.14;
    const tEnd = idx === 1 ? 0.84 : 0.72;
    const lateralJitter = idx === 1 ? 0.0014 : -0.0012;

    const demoNames = ['Elif K. (Yol Üstü)', 'Mert A. (Koridor)', 'Zeynep T.'];
    const coRiderReq: BasePoolPassengerRequest = {
        id: `req_simcorider${idx}_${Date.now().toString(36)}`,
        passengerName: demoNames[(idx - 1) % demoNames.length],
        seats: 1,
        pickup: {
            latitude:
                anchor.pickup.latitude +
                (anchor.dropoff.latitude - anchor.pickup.latitude) * tStart +
                lateralJitter,
            longitude:
                anchor.pickup.longitude +
                (anchor.dropoff.longitude - anchor.pickup.longitude) * tStart -
                lateralJitter,
            label: idx === 1 ? 'Yol Üstü Bulvar Durağı' : 'Ara Kavşak Durağı',
            earliestMinute: anchor.pickup.earliestMinute + 2,
            latestMinute: anchor.pickup.latestMinute + 8,
        },
        dropoff: {
            latitude:
                anchor.pickup.latitude +
                (anchor.dropoff.latitude - anchor.pickup.latitude) * tEnd +
                lateralJitter * 0.5,
            longitude:
                anchor.pickup.longitude +
                (anchor.dropoff.longitude - anchor.pickup.longitude) * tEnd,
            label: idx === 1 ? 'Merkez Ana Arter İniş' : 'Koridor Çıkış Durağı',
            earliestMinute: anchor.pickup.earliestMinute + 5,
            latestMinute: anchor.dropoff.latestMinute + 4,
        },
    };

    const corridorMap = new Map<string, DiscretizedPassengerCorridor>();
    const baseEval = reconstructEvaluatedPool(pool, corridorMap);
    if (!baseEval) {
        return { accepted: false, message: 'Mevcut havuz durumu çözümlenemedi.' };
    }

    const combinedReqs = [...baseEval.requests, coRiderReq];
    const asymMat = await resolveAsymmetricTravelMatrix(
        extractPoolStopPoints(combinedReqs),
        {},
        2800
    );

    const decision = tryAdmitRequestToActivePool(
        baseEval,
        coRiderReq,
        asymMat,
        corridorMap
    );

    if (!decision.accepted || !decision.afterPool) {
        return {
            accepted: false,
            message: decision.rejectionReason ?? 'Aday yolcu sert kısıtları sağlayamadı.',
        };
    }

    const shapley = calculateMultiComponentShapleyV2(combinedReqs, asymMat);
    const payload = serializeCandidateToPayload(
        decision.afterPool,
        shapley.shares,
        shapley.totalPoolCostTL,
        shapley.totalSoloFaresTL,
        asymMat.source,
        pool.departureOffsetMinutes,
        pool.flexibilityMinutes,
        pool
    );

    await updateDoc(doc(db, 'SharedRidePools', pool.id), payload);
    return {
        accepted: true,
        message: `${coRiderReq.passengerName} havuza eklendi; Shapley v2 ücretleri ve çok duraklı OSRM rotası güncellendi.`,
    };
};

/**
 * Yolcunun havuzdan ayrılması: PASSENGER_CANCELLED dinamik yeniden optimizasyonunu tetikler,
 * kalan yolcuların durak sırasını ve Shapley ücretlerini anında kısaltıp günceller.
 */
export const leaveOrCancelBasePool = async (
    pool: SharedRidePoolRecord,
    passengerId: string
): Promise<void> => {
    const targetReq = pool.requests.find((r) => r.id.includes(`_${passengerId}_`));
    if (!targetReq || pool.requests.length <= 1) {
        await updateDoc(doc(db, 'SharedRidePools', pool.id), {
            status: 'cancelled',
            updatedAt: new Date().toISOString(),
        });
        return;
    }

    const corridorMap = new Map<string, DiscretizedPassengerCorridor>();
    const baseEval = reconstructEvaluatedPool(pool, corridorMap);
    if (!baseEval) return;

    const reopt = reoptimizePoolOnDynamicEvent(
        baseEval,
        {
            type: 'PASSENGER_CANCELLED',
            cancelledRequestId: targetReq.id,
        },
        corridorMap
    );

    if (!reopt.updatedPool) {
        await updateDoc(doc(db, 'SharedRidePools', pool.id), {
            status: 'cancelled',
            updatedAt: new Date().toISOString(),
        });
        return;
    }

    const remReqs = reopt.updatedPool.requests;
    const asymMat = await resolveAsymmetricTravelMatrix(
        extractPoolStopPoints(remReqs),
        {},
        2500
    );
    const shapley = calculateMultiComponentShapleyV2(remReqs, asymMat);

    const payload = serializeCandidateToPayload(
        reopt.updatedPool,
        shapley.shares,
        shapley.totalPoolCostTL,
        shapley.totalSoloFaresTL,
        asymMat.source,
        pool.departureOffsetMinutes,
        pool.flexibilityMinutes,
        pool
    );

    await updateDoc(doc(db, 'SharedRidePools', pool.id), payload);
};

export const claimSharedPoolByDriver = async (
    poolId: string,
    driverId: string,
    driverName: string,
    vehicleType: string
): Promise<void> => {
    await updateDoc(doc(db, 'SharedRidePools', poolId), {
        driverId,
        driverName,
        vehicleType,
        status: 'driver_assigned',
        updatedAt: new Date().toISOString(),
    });
};

export const advanceSharedPoolStopByDriver = async (
    pool: SharedRidePoolRecord
): Promise<{ isCompleted: boolean }> => {
    const nextCursor = Math.min(pool.orderedSteps.length, (pool.currentStopCursor || 0) + 1);
    const updatedSteps = pool.orderedSteps.map((st, idx) => ({
        ...st,
        completed: idx < nextCursor,
    }));

    const isCompleted = nextCursor >= pool.orderedSteps.length;
    await updateDoc(doc(db, 'SharedRidePools', pool.id), {
        currentStopCursor: nextCursor,
        orderedSteps: updatedSteps,
        status: isCompleted ? 'completed' : 'active_multistop',
        updatedAt: new Date().toISOString(),
    });

    if (isCompleted) {
        await settleSharedPoolPayments(pool, pool.driverId);
    }

    return { isCompleted };
};

const settleSharedPoolPayments = async (
    pool: SharedRidePoolRecord,
    driverId: string | null
): Promise<void> => {
    const nowIso = new Date().toISOString();

    for (const share of pool.shapleyShares) {
        const parts = share.requestId.split('_');
        const paxUid = parts.length >= 3 ? parts[1] : null;
        if (!paxUid || paxUid.startsWith('simcorider')) continue;

        try {
            const paxRef = doc(db, 'Users', paxUid);
            const paxSnap = await getDoc(paxRef);
            if (paxSnap.exists()) {
                const bal = Number(paxSnap.data().walletBalance ?? 0);
                const amount = Math.round(share.shapleyFareTL);
                if (bal >= amount) {
                    await updateDoc(paxRef, { walletBalance: bal - amount });
                }
                await addDoc(collection(db, 'WalletTransactions'), {
                    userId: paxUid,
                    type: 'debit',
                    title: `Base Pool Paylaşımlı Sürüş (-%${share.savingsPercent} Shapley)`,
                    amount,
                    createdAt: nowIso,
                });
            }
        } catch (err) {
            console.error('Base Pool yolcu mahsuplaşma hatası:', err);
        }
    }

    if (driverId) {
        try {
            const drvRef = doc(db, 'Users', driverId);
            const drvSnap = await getDoc(drvRef);
            const payout = Math.round(pool.totalPoolPayoutTL);
            if (drvSnap.exists()) {
                const bal = Number(drvSnap.data().walletBalance ?? 0);
                await updateDoc(drvRef, { walletBalance: bal + payout });
            }
            await addDoc(collection(db, 'WalletTransactions'), {
                userId: driverId,
                type: 'credit',
                title: `Base Pool Havuz Geliri (${pool.requests.length} Yolcu • ${pool.totalVehicleDistanceKm} km)`,
                amount: payout,
                createdAt: nowIso,
            });
        } catch (err) {
            console.error('Base Pool sürücü mahsuplaşma hatası:', err);
        }
    }
};

export const subscribeToActiveSharedPools = (
    onPoolsChanged: (pools: SharedRidePoolRecord[]) => void
): (() => void) => {
    const q = query(
        collection(db, 'SharedRidePools'),
        where('status', 'in', [
            'pooling_open',
            'pool_matched',
            'driver_assigned',
            'active_multistop',
        ])
    );

    return onSnapshot(
        q,
        (snap) => {
            const list: SharedRidePoolRecord[] = [];
            snap.forEach((d) => {
                list.push({ id: d.id, ...(d.data() as Omit<SharedRidePoolRecord, 'id'>) });
            });
            list.sort(
                (a, b) =>
                    new Date(b.updatedAt || b.createdAt).getTime() -
                    new Date(a.updatedAt || a.createdAt).getTime()
            );
            onPoolsChanged(list);
        },
        (err) => {
            console.error('SharedRidePools dinleyici hatası:', err);
        }
    );
};
