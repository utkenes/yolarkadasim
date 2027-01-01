import React, { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import {
    BASE_POOL_BENCHMARK_SCENARIOS,
    BenchmarkAlgorithmVariant,
    BenchmarkScenarioId,
    buildDirectedTravelMatrix,
    calculateMultiComponentShapleyV2,
    extractPoolStopPoints,
    runFullBasePoolBenchmarkSuite,
    solveBatchPoolsALNS,
} from '../../algorithms';
import { buildCurvedCorridorPolyline } from '../../services/roadGeometryService';

const ALGO_LABELS: Record<BenchmarkAlgorithmVariant, string> = {
    LegacyBaseline: 'Eski Model (40° + Soft TW)',
    EnhancedGreedy: 'Geliştirilmiş Greedy (P0)',
    GreedyRegret2: 'Greedy + Regret-2 (P1)',
    GreedyRegretALNS: 'Greedy + Regret + ALNS (P2)',
};

const POOL_PALETTE = ['#00E676', '#29B6F6', '#FFB74D', '#AB47BC', '#26A69A'];

export default function BasePoolV2BenchmarkView() {
    const [selectedScenarioId, setSelectedScenarioId] =
        useState<BenchmarkScenarioId>('en-route-nested');

    const fullSuite = useMemo(() => runFullBasePoolBenchmarkSuite(), []);

    const activeScenarioSpec = useMemo(
        () =>
            BASE_POOL_BENCHMARK_SCENARIOS.find((s) => s.id === selectedScenarioId) ??
            BASE_POOL_BENCHMARK_SCENARIOS[0],
        [selectedScenarioId]
    );

    const activeScenarioResult = useMemo(
        () =>
            fullSuite.scenarios.find((s) => s.scenarioId === selectedScenarioId) ??
            fullSuite.scenarios[0],
        [fullSuite, selectedScenarioId]
    );

    const activeAlnsPools = useMemo(() => {
        const effectiveRequests = activeScenarioSpec.dynamicEvent?.cancelledRequestId
            ? activeScenarioSpec.requests.filter(
                  (r) => r.id !== activeScenarioSpec.dynamicEvent?.cancelledRequestId
              )
            : activeScenarioSpec.requests;
        return solveBatchPoolsALNS(effectiveRequests, {
            matrixOptions: activeScenarioSpec.matrixOptions,
        });
    }, [activeScenarioSpec]);

    const firstSharedPoolShapley = useMemo(() => {
        const shared = activeAlnsPools.sharedPools[0];
        if (!shared) return null;
        const mat = buildDirectedTravelMatrix(
            extractPoolStopPoints(shared.requests),
            activeScenarioSpec.matrixOptions
        );
        return calculateMultiComponentShapleyV2(shared.requests, mat);
    }, [activeAlnsPools, activeScenarioSpec]);

    const mapRegion = useMemo(() => {
        const pts = activeScenarioSpec.requests.flatMap((r) => [r.pickup, r.dropoff]);
        if (pts.length === 0) {
            return {
                latitude: 39.865,
                longitude: 33.485,
                latitudeDelta: 0.08,
                longitudeDelta: 0.08,
            };
        }
        let minLat = pts[0].latitude;
        let maxLat = pts[0].latitude;
        let minLng = pts[0].longitude;
        let maxLng = pts[0].longitude;
        for (const p of pts) {
            if (p.latitude < minLat) minLat = p.latitude;
            if (p.latitude > maxLat) maxLat = p.latitude;
            if (p.longitude < minLng) minLng = p.longitude;
            if (p.longitude > maxLng) maxLng = p.longitude;
        }
        return {
            latitude: (minLat + maxLat) / 2,
            longitude: (minLng + maxLng) / 2,
            latitudeDelta: Math.max(0.035, (maxLat - minLat) * 1.55),
            longitudeDelta: Math.max(0.035, (maxLng - minLng) * 1.55),
        };
    }, [activeScenarioSpec]);

    const variants: BenchmarkAlgorithmVariant[] = [
        'LegacyBaseline',
        'EnhancedGreedy',
        'GreedyRegret2',
        'GreedyRegretALNS',
    ];

    return (
        <View style={styles.container}>
            {/* 1. Sekiz Senaryo Toplam Özet Tablosu */}
            <View style={styles.panelFrame}>
                <Text style={styles.panelHeading}>
                    8 Senaryo Genel Karşılaştırma Özeti
                </Text>
                <View style={styles.tableHeaderRow}>
                    <Text style={[styles.thCell, styles.colAlgo]}>Algoritma</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Geçerli</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Yanlış</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Sapma</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Araç KM</Text>
                </View>
                {variants.map((alg, idx) => {
                    const m = fullSuite.aggregateByAlgorithm[alg];
                    const isBest = alg === 'GreedyRegretALNS';
                    return (
                        <View
                            key={alg}
                            style={[
                                styles.tableDataRow,
                                isBest && styles.tableDataRowBest,
                                idx === variants.length - 1 && styles.rowNoBorder,
                            ]}
                        >
                            <Text
                                style={[
                                    styles.tdAlgo,
                                    styles.colAlgo,
                                    isBest && styles.textHighlight,
                                ]}
                                numberOfLines={1}
                            >
                                {ALGO_LABELS[alg]}
                            </Text>
                            <Text style={[styles.tdNum, styles.colNum]}>
                                %{m.validMatchRatePercent}
                            </Text>
                            <Text
                                style={[
                                    styles.tdNum,
                                    styles.colNum,
                                    m.falseMatchRatePercent > 0
                                        ? styles.textDanger
                                        : styles.textHighlight,
                                ]}
                            >
                                %{m.falseMatchRatePercent}
                            </Text>
                            <Text style={[styles.tdNum, styles.colNum]}>
                                {m.averageDetourMinutes} dk
                            </Text>
                            <Text style={[styles.tdNum, styles.colNum]}>{m.totalVehicleKm}</Text>
                        </View>
                    );
                })}
            </View>

            {/* 2. Senaryo Seçici */}
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.scenarioScroll}
            >
                {BASE_POOL_BENCHMARK_SCENARIOS.map((sc) => {
                    const active = sc.id === selectedScenarioId;
                    return (
                        <Pressable
                            key={sc.id}
                            style={[styles.scenarioChip, active && styles.scenarioChipActive]}
                            onPress={() => setSelectedScenarioId(sc.id)}
                        >
                            <Text
                                style={[
                                    styles.scenarioChipText,
                                    active && styles.scenarioChipTextActive,
                                ]}
                            >
                                {sc.title.split(' (')[0]}
                            </Text>
                        </Pressable>
                    );
                })}
            </ScrollView>

            {/* 3. Seçili Senaryo Haritası ve ALNS Havuz Çıktısı */}
            <View style={styles.panelFrame}>
                <Text style={styles.panelHeading}>{activeScenarioSpec.title}</Text>
                <Text style={styles.scenarioDesc}>{activeScenarioSpec.description}</Text>

                <View style={styles.mapFrame}>
                    <MapView key={activeScenarioSpec.id} style={styles.map} region={mapRegion}>
                        {activeAlnsPools.pools.map((pool, pIdx) => {
                            const color =
                                pool.requests.length >= 2
                                    ? POOL_PALETTE[pIdx % POOL_PALETTE.length]
                                    : '#78909C';
                            const pts = pool.feasibility.steps.map((st) => ({
                                latitude: st.stop.point.latitude,
                                longitude: st.stop.point.longitude,
                            }));
                            return (
                                <React.Fragment key={pool.poolId}>
                                    {pts.length >= 2 && (
                                        <Polyline
                                            coordinates={buildCurvedCorridorPolyline(pts, 10)}
                                            strokeColor={color}
                                            strokeWidth={pool.requests.length >= 2 ? 4 : 2.5}
                                            lineDashPattern={
                                                pool.requests.length >= 2 ? undefined : [6, 4]
                                            }
                                        />
                                    )}
                                    {pool.feasibility.steps.map((st) => (
                                        <Marker
                                            key={st.stop.stopId}
                                            coordinate={{
                                                latitude: st.stop.point.latitude,
                                                longitude: st.stop.point.longitude,
                                            }}
                                            title={`${st.sequenceNumber}. ${st.stop.type === 'pickup' ? 'Alış' : 'İniş'} · ${st.stop.passengerName}`}
                                            description={st.stop.point.label}
                                        >
                                            <View
                                                style={[
                                                    styles.mapPin,
                                                    { backgroundColor: color },
                                                ]}
                                            >
                                                <Text style={styles.mapPinText}>
                                                    {st.sequenceNumber}
                                                </Text>
                                            </View>
                                        </Marker>
                                    ))}
                                </React.Fragment>
                            );
                        })}
                    </MapView>
                </View>

                <Text style={styles.poolSummaryLine}>
                    ALNS Çıktısı: {activeAlnsPools.sharedPools.length} paylaşımlı havuz ·{' '}
                    {activeAlnsPools.soloFallbackPools.length} ayrık tekil araç · Toplam{' '}
                    {activeAlnsPools.totalVehicleDistanceKm} km (Solo referans:{' '}
                    {activeAlnsPools.totalSoloBaselineDistanceKm} km)
                </Text>

                {activeScenarioResult.dynamicEventSummary && (
                    <View style={styles.eventNoticeBox}>
                        <Text style={styles.eventNoticeText}>
                            Dinamik Olay: {activeScenarioResult.dynamicEventSummary}
                        </Text>
                    </View>
                )}

                {/* Seçili Senaryo 4 Algoritma Tablosu */}
                <View style={[styles.tableHeaderRow, { marginTop: 10 }]}>
                    <Text style={[styles.thCell, styles.colAlgo]}>Senaryo Sonucu</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Geçerli</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Yanlış</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Memnun.</Text>
                    <Text style={[styles.thCell, styles.colNum]}>Süre</Text>
                </View>
                {variants.map((alg, idx) => {
                    const m = activeScenarioResult.resultsByAlgorithm[alg];
                    return (
                        <View
                            key={`sc_${alg}`}
                            style={[
                                styles.tableDataRow,
                                idx === variants.length - 1 && styles.rowNoBorder,
                            ]}
                        >
                            <Text style={[styles.tdAlgo, styles.colAlgo]} numberOfLines={1}>
                                {ALGO_LABELS[alg]}
                            </Text>
                            <Text style={[styles.tdNum, styles.colNum]}>
                                %{m.validMatchRatePercent}
                            </Text>
                            <Text
                                style={[
                                    styles.tdNum,
                                    styles.colNum,
                                    m.falseMatchRatePercent > 0
                                        ? styles.textDanger
                                        : styles.textHighlight,
                                ]}
                            >
                                %{m.falseMatchRatePercent}
                            </Text>
                            <Text style={[styles.tdNum, styles.colNum]}>
                                {m.passengerSatisfactionProxy}
                            </Text>
                            <Text style={[styles.tdNum, styles.colNum]}>
                                {m.computationTimeMs} ms
                            </Text>
                        </View>
                    );
                })}
            </View>

            {/* 4. Çok Bileşenli Shapley v2 Kırılımı (Paylaşımlı Havuz Oluştuysa) */}
            {firstSharedPoolShapley && (
                <View style={styles.panelFrame}>
                    <Text style={styles.panelHeading}>
                        Çok Bileşenli Shapley v2 Maliyet Bölüşümü (-%
                        {firstSharedPoolShapley.totalSavingsPercent} Topluluk Tasarrufu)
                    </Text>
                    {firstSharedPoolShapley.shares.map((sh, idx) => (
                        <View
                            key={sh.requestId}
                            style={[
                                styles.shapleyRow,
                                idx === firstSharedPoolShapley.shares.length - 1 &&
                                    styles.rowNoBorder,
                            ]}
                        >
                            <View style={styles.flex1}>
                                <Text style={styles.shapleyName}>{sh.passengerName}</Text>
                                <Text style={styles.shapleySub}>
                                    Mesafe ₺{Math.round(sh.marginalDistanceComponentTL)} · Süre ₺
                                    {Math.round(sh.marginalDurationComponentTL)} · Durak ₺
                                    {Math.round(sh.stopHandlingComponentTL)}
                                </Text>
                            </View>
                            <View style={styles.alignRight}>
                                <Text style={styles.soloStrike}>
                                    ₺{Math.round(sh.soloFareTL)}
                                </Text>
                                <Text style={styles.shapleyFinal}>
                                    ₺{Math.round(sh.shapleyFareTL)}
                                </Text>
                            </View>
                        </View>
                    ))}
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        marginTop: 4,
    },
    flex1: {
        flex: 1,
    },
    alignRight: {
        alignItems: 'flex-end',
    },
    panelFrame: {
        backgroundColor: '#1A1D24',
        borderRadius: 10,
        padding: 12,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        marginBottom: 12,
    },
    panelHeading: {
        color: '#ECEFF4',
        fontSize: 14,
        fontWeight: '700',
        marginBottom: 6,
        fontVariant: ['tabular-nums'],
    },
    scenarioDesc: {
        color: '#9AA3B2',
        fontSize: 12,
        lineHeight: 17,
        marginBottom: 10,
    },
    scenarioScroll: {
        marginBottom: 12,
    },
    scenarioChip: {
        minHeight: 36,
        paddingHorizontal: 12,
        borderRadius: 6,
        backgroundColor: '#1A1D24',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.09)',
        justifyContent: 'center',
        marginRight: 8,
    },
    scenarioChipActive: {
        backgroundColor: 'rgba(0, 230, 118, 0.15)',
        borderColor: '#00E676',
    },
    scenarioChipText: {
        color: '#B8C0CC',
        fontSize: 12,
        fontWeight: '600',
    },
    scenarioChipTextActive: {
        color: '#00E676',
        fontWeight: '700',
    },
    mapFrame: {
        height: 210,
        borderRadius: 8,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        marginBottom: 8,
    },
    map: {
        flex: 1,
    },
    mapPin: {
        minWidth: 22,
        height: 22,
        paddingHorizontal: 5,
        borderRadius: 5,
        borderWidth: 1.5,
        borderColor: '#121417',
        justifyContent: 'center',
        alignItems: 'center',
    },
    mapPinText: {
        color: '#121417',
        fontSize: 10,
        fontWeight: '800',
        fontVariant: ['tabular-nums'],
    },
    poolSummaryLine: {
        color: '#C5CCD6',
        fontSize: 11,
        fontVariant: ['tabular-nums'],
    },
    eventNoticeBox: {
        marginTop: 8,
        padding: 8,
        borderRadius: 6,
        backgroundColor: 'rgba(255, 152, 0, 0.12)',
        borderLeftWidth: 3,
        borderLeftColor: '#FF9800',
    },
    eventNoticeText: {
        color: '#FFB74D',
        fontSize: 11,
        fontVariant: ['tabular-nums'],
    },
    tableHeaderRow: {
        flexDirection: 'row',
        paddingVertical: 6,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255, 255, 255, 0.12)',
    },
    tableDataRow: {
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: 36,
        paddingVertical: 6,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    },
    tableDataRowBest: {
        backgroundColor: 'rgba(0, 230, 118, 0.07)',
    },
    rowNoBorder: {
        borderBottomWidth: 0,
    },
    colAlgo: {
        flex: 2.1,
        paddingRight: 4,
    },
    colNum: {
        flex: 1,
        textAlign: 'right',
    },
    thCell: {
        color: '#9AA3B2',
        fontSize: 10,
        fontWeight: '700',
    },
    tdAlgo: {
        color: '#ECEFF4',
        fontSize: 11,
        fontWeight: '600',
    },
    tdNum: {
        color: '#C5CCD6',
        fontSize: 11,
        fontVariant: ['tabular-nums'],
    },
    textHighlight: {
        color: '#00E676',
        fontWeight: '700',
    },
    textDanger: {
        color: '#EF5350',
        fontWeight: '700',
    },
    shapleyRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    },
    shapleyName: {
        color: '#ECEFF4',
        fontSize: 12,
        fontWeight: '600',
    },
    shapleySub: {
        color: '#9AA3B2',
        fontSize: 11,
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    soloStrike: {
        color: '#7A828E',
        fontSize: 11,
        textDecorationLine: 'line-through',
        fontVariant: ['tabular-nums'],
    },
    shapleyFinal: {
        color: '#00E676',
        fontSize: 15,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
});
