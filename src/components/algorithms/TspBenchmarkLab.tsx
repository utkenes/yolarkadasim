import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import BasePoolV2BenchmarkView from './BasePoolV2BenchmarkView';
import {
    benchmarkPDTSP,
    calculateShapleyFares,
    GeoPoint,
    LabeledLocation,
    PDTSPAlgorithmId,
    PDTSPRequest,
    PRESET_PDTSP_SCENARIOS,
} from '../../algorithms';
import {
    interpolateAlongPolyline,
    useRoadGeometry,
} from '../../services/roadGeometryService';

interface TspBenchmarkLabProps {
    driverLocation?: GeoPoint | null;
    vehicleType?: string;
    liveInstantRides?: any[];
}

export default function TspBenchmarkLab({
    driverLocation,
    vehicleType = 'Sedan',
    liveInstantRides = [],
}: TspBenchmarkLabProps) {
    const [labMode, setLabMode] = useState<'pdptw' | 'base_pool_v2'>('base_pool_v2');
    const [selectedScenarioId, setSelectedScenarioId] = useState<string>(
        PRESET_PDTSP_SCENARIOS[0].id
    );
    const [capacityOverride, setCapacityOverride] = useState<number>(4);
    const [enforceTimeWindows, setEnforceTimeWindows] = useState<boolean>(true);
    const [seed, setSeed] = useState<number>(20261224);
    const [selectedAlgorithmId, setSelectedAlgorithmId] =
        useState<PDTSPAlgorithmId>('GeneticAlgorithm');
    const [showBaselinePolyline, setShowBaselinePolyline] = useState<boolean>(true);
    const [showOptimalPolyline, setShowOptimalPolyline] = useState<boolean>(true);
    const [showAllSteps, setShowAllSteps] = useState<boolean>(false);
    const [simRunning, setSimRunning] = useState<boolean>(false);
    const [simProgress, setSimProgress] = useState<number>(0);

    // Canlı InstantRides içinde koordinatlı en az 2 talep varsa canlı senaryo oluştur
    const liveRequests: PDTSPRequest[] = useMemo(() => {
        const valid = liveInstantRides.filter(
            (r) =>
                typeof r.passengerLat === 'number' &&
                typeof r.passengerLng === 'number' &&
                r.status !== 'rejected' &&
                r.status !== 'cancelled'
        );
        return valid.slice(0, 6).map((r, idx) => ({
            id: r.id || `live-${idx}`,
            passengerName: r.passengerName || `Yolcu ${idx + 1}`,
            seats: 1,
            pickup: {
                label: r.origin || `Alış #${idx + 1}`,
                latitude: r.passengerLat,
                longitude: r.passengerLng,
            },
            dropoff: {
                label: r.destination || `Hedef #${idx + 1}`,
                latitude:
                    typeof r.destinationLat === 'number'
                        ? r.destinationLat
                        : r.passengerLat + 0.025 + idx * 0.008,
                longitude:
                    typeof r.destinationLng === 'number'
                        ? r.destinationLng
                        : r.passengerLng + 0.018 - idx * 0.006,
            },
        }));
    }, [liveInstantRides]);

    const activeScenario = useMemo(() => {
        if (selectedScenarioId === 'live-rides' && liveRequests.length >= 2) {
            const start: LabeledLocation = driverLocation
                ? {
                      label: 'Mevcut Sürücü Konumu',
                      latitude: driverLocation.latitude,
                      longitude: driverLocation.longitude,
                  }
                : {
                      label: 'Merkez Başlangıç',
                      latitude: liveRequests[0].pickup.latitude - 0.01,
                      longitude: liveRequests[0].pickup.longitude - 0.01,
                  };
            return {
                id: 'live-rides',
                title: `Canlı Sürüş Talepleri (${liveRequests.length} Yolcu)`,
                city: 'Canlı',
                description:
                    'Firestore üzerindeki aktif anlık çağrıların gerçek zamanlı PDPTW optimizasyonu.',
                vehicleCapacity: capacityOverride,
                driverStart: start,
                requests: liveRequests,
            };
        }
        return (
            PRESET_PDTSP_SCENARIOS.find((s) => s.id === selectedScenarioId) ||
            PRESET_PDTSP_SCENARIOS[0]
        );
    }, [selectedScenarioId, liveRequests, driverLocation, capacityOverride]);

    const report = useMemo(
        () =>
            benchmarkPDTSP(
                activeScenario.driverStart,
                activeScenario.requests,
                capacityOverride,
                seed,
                enforceTimeWindows
            ),
        [activeScenario, capacityOverride, seed, enforceTimeWindows]
    );

    const shapleyReport = useMemo(
        () =>
            calculateShapleyFares(
                activeScenario.driverStart,
                activeScenario.requests,
                vehicleType,
                capacityOverride
            ),
        [activeScenario, vehicleType, capacityOverride]
    );

    const displayedSolution = useMemo(() => {
        const found = report.algorithms.find((a) => a.algorithmId === selectedAlgorithmId);
        return found || report.bestSolution;
    }, [report, selectedAlgorithmId]);

    const optimalRoadGeometry = useRoadGeometry(
        displayedSolution.polylineCoordinates,
        showOptimalPolyline && displayedSolution.polylineCoordinates.length >= 2
    );
    const baselineRoadGeometry = useRoadGeometry(
        report.baselineSequential.polylineCoordinates,
        showBaselinePolyline && report.baselineSequential.polylineCoordinates.length >= 2
    );

    useEffect(() => {
        setSimRunning(false);
        setSimProgress(0);
    }, [activeScenario.id, capacityOverride, enforceTimeWindows, displayedSolution.algorithmId]);

    useEffect(() => {
        if (!simRunning) return;
        const timer = setInterval(() => {
            setSimProgress((prev) => {
                if (prev >= 1) {
                    setSimRunning(false);
                    return 1;
                }
                return Math.min(1, prev + 0.025);
            });
        }, 260);
        return () => clearInterval(timer);
    }, [simRunning]);

    const simState = useMemo(
        () => interpolateAlongPolyline(optimalRoadGeometry.coordinates, simProgress),
        [optimalRoadGeometry.coordinates, simProgress]
    );

    const mapRegion = useMemo(() => {
        const pts = displayedSolution.polylineCoordinates;
        if (pts.length === 0) {
            return {
                latitude: 41.04,
                longitude: 29.02,
                latitudeDelta: 0.15,
                longitudeDelta: 0.15,
            };
        }
        let minLat = pts[0].latitude;
        let maxLat = pts[0].latitude;
        let minLng = pts[0].longitude;
        let maxLng = pts[0].longitude;

        pts.forEach((p) => {
            if (p.latitude < minLat) minLat = p.latitude;
            if (p.latitude > maxLat) maxLat = p.latitude;
            if (p.longitude < minLng) minLng = p.longitude;
            if (p.longitude > maxLng) maxLng = p.longitude;
        });

        return {
            latitude: (minLat + maxLat) / 2,
            longitude: (minLng + maxLng) / 2,
            latitudeDelta: Math.max(0.06, (maxLat - minLat) * 1.45),
            longitudeDelta: Math.max(0.06, (maxLng - minLng) * 1.45),
        };
    }, [displayedSolution]);

    const visibleSteps = showAllSteps
        ? displayedSolution.orderedSteps
        : displayedSolution.orderedSteps.slice(0, 6);

    return (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {/* Üst Mod Anahtarı: Base Pool Matching Engine v2 (8 Senaryo) vs Tek Araç PDPTW (5 Çözücü) */}
            <View
                style={{
                    flexDirection: 'row',
                    gap: 8,
                    marginBottom: 14,
                    backgroundColor: '#161920',
                    padding: 4,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: 'rgba(255, 255, 255, 0.08)',
                }}
            >
                <Pressable
                    style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: 6,
                        justifyContent: 'center',
                        alignItems: 'center',
                        backgroundColor:
                            labMode === 'base_pool_v2' ? 'rgba(0, 230, 118, 0.16)' : 'transparent',
                        borderWidth: labMode === 'base_pool_v2' ? 1 : 0,
                        borderColor: '#00E676',
                    }}
                    onPress={() => setLabMode('base_pool_v2')}
                >
                    <Text
                        style={{
                            color: labMode === 'base_pool_v2' ? '#00E676' : '#9AA3B2',
                            fontSize: 12,
                            fontWeight: '700',
                        }}
                    >
                        Base Pool v2 (8 Senaryo)
                    </Text>
                </Pressable>

                <Pressable
                    style={{
                        flex: 1,
                        minHeight: 36,
                        borderRadius: 6,
                        justifyContent: 'center',
                        alignItems: 'center',
                        backgroundColor:
                            labMode === 'pdptw' ? 'rgba(255, 152, 0, 0.16)' : 'transparent',
                        borderWidth: labMode === 'pdptw' ? 1 : 0,
                        borderColor: '#FF9800',
                    }}
                    onPress={() => setLabMode('pdptw')}
                >
                    <Text
                        style={{
                            color: labMode === 'pdptw' ? '#FF9800' : '#9AA3B2',
                            fontSize: 12,
                            fontWeight: '700',
                        }}
                    >
                        PDPTW (5 Çözücü)
                    </Text>
                </Pressable>
            </View>

            {labMode === 'base_pool_v2' ? (
                <BasePoolV2BenchmarkView />
            ) : (
                <>
            <View style={styles.titleHeader}>
                <View style={{ flex: 1 }}>
                    <Text style={styles.sectionTitle}>⚡ PDPTW & Oyun Teorisi Lab</Text>
                    <Text style={styles.sectionSubtitle}>
                        Öncelik + Koltuk Kapasitesi + Zaman Penceresi (SLA) Kısıtlı 5 Algoritmalı Optimizasyon
                    </Text>
                </View>
                <TouchableOpacity
                    style={styles.seedButton}
                    onPress={() => setSeed((prev) => prev + 137)}
                    activeOpacity={0.8}
                >
                    <Text style={styles.seedButtonText}>🎲 Yeniden Koştur</Text>
                </TouchableOpacity>
            </View>

            {/* Senaryo Seçici */}
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.scenarioChipScroll}
            >
                {PRESET_PDTSP_SCENARIOS.map((sc) => {
                    const active = activeScenario.id === sc.id;
                    return (
                        <TouchableOpacity
                            key={sc.id}
                            style={[styles.scenarioChip, active && styles.activeScenarioChip]}
                            onPress={() => {
                                setSelectedScenarioId(sc.id);
                                setCapacityOverride(sc.vehicleCapacity);
                            }}
                            activeOpacity={0.8}
                        >
                            <Text
                                style={[
                                    styles.scenarioChipText,
                                    active && styles.activeScenarioChipText,
                                ]}
                            >
                                📍 {sc.city} ({sc.requests.length} Yolcu)
                            </Text>
                        </TouchableOpacity>
                    );
                })}
                {liveRequests.length >= 2 && (
                    <TouchableOpacity
                        style={[
                            styles.scenarioChip,
                            activeScenario.id === 'live-rides' && styles.activeScenarioChip,
                        ]}
                        onPress={() => setSelectedScenarioId('live-rides')}
                        activeOpacity={0.8}
                    >
                        <Text
                            style={[
                                styles.scenarioChipText,
                                activeScenario.id === 'live-rides' &&
                                    styles.activeScenarioChipText,
                            ]}
                        >
                            📡 Canlı Çağrılar ({liveRequests.length})
                        </Text>
                    </TouchableOpacity>
                )}
            </ScrollView>

            {/* Senaryo Açıklaması, Canlı Kapasite & Zaman Penceresi (PDPTW) Kontrolü */}
            <View style={styles.card}>
                <Text style={styles.scenarioTitle}>{activeScenario.title}</Text>
                <Text style={styles.scenarioDesc}>{activeScenario.description}</Text>

                <View style={styles.capacityRow}>
                    <Text style={styles.capacityLabel}>💺 Araç Kapasite Kısıtı (Q_max):</Text>
                    <View style={styles.capacityPills}>
                        {[2, 3, 4, 6].map((cap) => (
                            <TouchableOpacity
                                key={`cap-${cap}`}
                                style={[
                                    styles.capPill,
                                    capacityOverride === cap && styles.activeCapPill,
                                ]}
                                onPress={() => setCapacityOverride(cap)}
                            >
                                <Text
                                    style={[
                                        styles.capPillText,
                                        capacityOverride === cap && styles.activeCapPillText,
                                    ]}
                                >
                                    {cap}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                </View>

                <View style={styles.twToggleRow}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={styles.capacityLabel}>⏱️ Zaman Penceresi Kısıtı (PDPTW):</Text>
                        <Text style={styles.twHintText}>
                            {enforceTimeWindows
                                ? 'Aktif: Mesafe + SLA gecikme cezası birlikte minimize edilir'
                                : 'Pasif: Yalnızca saf rota mesafesi (km) minimize edilir'}
                        </Text>
                    </View>
                    <TouchableOpacity
                        style={[
                            styles.twSwitchBtn,
                            enforceTimeWindows
                                ? styles.twSwitchBtnActive
                                : styles.twSwitchBtnInactive,
                        ]}
                        onPress={() => setEnforceTimeWindows((prev) => !prev)}
                        activeOpacity={0.85}
                    >
                        <Text
                            style={[
                                styles.twSwitchBtnText,
                                enforceTimeWindows
                                    ? styles.twSwitchTextActive
                                    : styles.twSwitchTextInactive,
                            ]}
                        >
                            {enforceTimeWindows ? '✓ AÇIK (SLA)' : '○ KAPALI'}
                        </Text>
                    </TouchableOpacity>
                </View>
            </View>

            {/* Canlı Polyline Harita Görselleştirmesi */}
            <View style={styles.mapCard}>
                <View style={styles.mapLegendBar}>
                    <TouchableOpacity
                        style={[
                            styles.legendToggle,
                            showBaselinePolyline && styles.legendToggleRedActive,
                        ]}
                        onPress={() => setShowBaselinePolyline(!showBaselinePolyline)}
                    >
                        <Text style={styles.legendRedText}>
                            {showBaselinePolyline ? '✓' : '○'} Sıralı ({report.baselineSequential.totalDistanceKm} km)
                        </Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={[
                            styles.legendToggle,
                            showOptimalPolyline && styles.legendToggleGreenActive,
                        ]}
                        onPress={() => setShowOptimalPolyline(!showOptimalPolyline)}
                    >
                        <Text style={styles.legendGreenText}>
                            {showOptimalPolyline ? '✓' : '○'} {displayedSolution.algorithmId} ({displayedSolution.totalDistanceKm} km)
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.osrmSimStrip}>
                    <Text style={styles.osrmSourceBadge}>
                        {optimalRoadGeometry.source === 'osrm'
                            ? '🛣️ Gerçek Sokak Ağı (OSRM)'
                            : '🛣️ Kavisli Koridor'}
                        {simProgress > 0
                            ? ` • Kalan ETA: ~${Math.max(
                                  0,
                                  Math.round(displayedSolution.estimatedMinutes * (1 - simProgress))
                              )} dk`
                            : ''}
                    </Text>
                    <TouchableOpacity
                        style={[styles.simPlayBtn, simRunning && styles.simPlayBtnActive]}
                        onPress={() => {
                            if (!simRunning && simProgress >= 1) {
                                setSimProgress(0);
                            }
                            setSimRunning((prev) => !prev);
                        }}
                    >
                        <Text style={styles.simPlayBtnText}>
                            {simRunning
                                ? '⏸ Durdur'
                                : simProgress > 0 && simProgress < 1
                                  ? '▶ Devam Et'
                                  : '▶ Canlı Rota Simülasyonu'}
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.mapContainer}>
                    <MapView
                        key={`${activeScenario.id}-${capacityOverride}-${enforceTimeWindows ? 'tw1' : 'tw0'}`}
                        style={styles.map}
                        initialRegion={mapRegion}
                    >
                        {showBaselinePolyline &&
                            baselineRoadGeometry.coordinates.length >= 2 && (
                                <Polyline
                                    coordinates={baselineRoadGeometry.coordinates}
                                    strokeColor="rgba(244, 67, 54, 0.72)"
                                    strokeWidth={2.5}
                                    lineDashPattern={[8, 6]}
                                />
                            )}

                        {showOptimalPolyline &&
                            optimalRoadGeometry.coordinates.length >= 2 && (
                                <Polyline
                                    coordinates={
                                        simProgress > 0 && simState.remainingCoordinates.length >= 2
                                            ? simState.remainingCoordinates
                                            : optimalRoadGeometry.coordinates
                                    }
                                    strokeColor="#00E676"
                                    strokeWidth={4.5}
                                />
                            )}

                        {/* Sürücü Başlangıç veya Canlı İlerleyen Simülasyon Aracı */}
                        <Marker
                            coordinate={
                                simProgress > 0 ? simState.position : activeScenario.driverStart
                            }
                            title={
                                simProgress > 0
                                    ? `Canlı Sürüş (%${Math.round(simProgress * 100)})`
                                    : 'Başlangıç (Sürücü)'
                            }
                            description={activeScenario.driverStart.label}
                        >
                            <View style={styles.driverStartMarker}>
                                <Text style={styles.driverStartMarkerText}>🚙</Text>
                            </View>
                        </Marker>

                        {/* Seçili Algoritmanın Ziyaret Sırasına Göre Numaralı Duraklar */}
                        {displayedSolution.orderedSteps.map((step) => {
                            const isPickup = step.stop.type === 'pickup';
                            return (
                                <Marker
                                    key={`${displayedSolution.algorithmId}-${step.stop.stopId}`}
                                    coordinate={{
                                        latitude: step.stop.latitude,
                                        longitude: step.stop.longitude,
                                    }}
                                    title={`#${step.stepNumber} ${isPickup ? 'YOLCU AL' : 'YOLCU BIRAK'}: ${step.stop.passengerName}`}
                                    description={`${step.stop.label} • Varış: ${step.arrivalMinute} dk (SLA: ${step.stop.earliestMinute}-${step.stop.latestMinute} dk) • Koltuk: ${step.loadAfterStop}/${capacityOverride}`}
                                >
                                    <View
                                        style={[
                                            styles.stopMarker,
                                            {
                                                backgroundColor: !step.isWithinWindow
                                                    ? '#EF5350'
                                                    : isPickup
                                                      ? '#2E7D32'
                                                      : '#0277BD',
                                            },
                                        ]}
                                    >
                                        <Text style={styles.stopMarkerText}>
                                            {step.stepNumber}
                                        </Text>
                                    </View>
                                </Marker>
                            );
                        })}
                    </MapView>
                </View>

                <View style={styles.ecoSummaryStrip}>
                    <View style={styles.ecoItem}>
                        <Text style={styles.ecoValue}>
                            -%{displayedSolution.improvementVsSequentialPercent}
                        </Text>
                        <Text style={styles.ecoLabel}>Mesafe Kazancı</Text>
                    </View>
                    <View style={styles.ecoItem}>
                        <Text
                            style={[
                                styles.ecoValue,
                                displayedSolution.slaCompliancePercent < 100 && {
                                    color: '#FFB74D',
                                },
                            ]}
                        >
                            %{displayedSolution.slaCompliancePercent}
                        </Text>
                        <Text style={styles.ecoLabel}>SLA Zamanında</Text>
                    </View>
                    <View style={styles.ecoItem}>
                        <Text style={styles.ecoValue}>
                            {displayedSolution.fuelSavedLiters} L
                        </Text>
                        <Text style={styles.ecoLabel}>Yakıt Tasarrufu</Text>
                    </View>
                    <View style={styles.ecoItem}>
                        <Text style={styles.ecoValue}>
                            {displayedSolution.co2SavedKg} kg
                        </Text>
                        <Text style={styles.ecoLabel}>CO₂ Azaltımı</Text>
                    </View>
                    <View style={styles.ecoItem}>
                        <Text style={styles.ecoValue}>
                            {displayedSolution.maxLoadObserved}/{capacityOverride}
                        </Text>
                        <Text style={styles.ecoLabel}>Maks. Koltuk</Text>
                    </View>
                </View>
            </View>

            {/* 5 Algoritma Karşılaştırma Tablosu */}
            <Text style={styles.subHeader}>
                📊 5 Algoritma Performans & SLA Kıyaslaması (Haritada Görmek İçin Seçin)
            </Text>

            <View style={styles.baselineBanner}>
                <Text style={styles.baselineText}>
                    Taban Çizgisi (Optimizasyonsuz Sıralı):{' '}
                    <Text style={{ color: '#EF5350', fontWeight: 'bold' }}>
                        {report.baselineSequential.totalDistanceKm} km
                    </Text>{' '}
                    ({report.baselineSequential.estimatedMinutes} dk) • SLA Uyum:{' '}
                    <Text style={{ color: '#FFB74D', fontWeight: 'bold' }}>
                        %{report.baselineSequential.slaCompliancePercent}
                    </Text>{' '}
                    (+{report.baselineSequential.totalLatenessMinutes} dk gecikme)
                </Text>
            </View>

            {report.algorithms.map((alg) => {
                const isSelected = displayedSolution.algorithmId === alg.algorithmId;
                const isBest = enforceTimeWindows
                    ? Math.abs(alg.objectiveCost - report.bestSolution.objectiveCost) < 0.05
                    : Math.abs(alg.totalDistanceKm - report.bestSolution.totalDistanceKm) < 0.01;
                const isGa = alg.algorithmId === 'GeneticAlgorithm';

                return (
                    <TouchableOpacity
                        key={alg.algorithmId}
                        style={[
                            styles.algCard,
                            isSelected && styles.selectedAlgCard,
                        ]}
                        onPress={() => setSelectedAlgorithmId(alg.algorithmId)}
                        activeOpacity={0.85}
                    >
                        <View style={styles.algTopRow}>
                            <View style={{ flex: 1, paddingRight: 8 }}>
                                <View
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        flexWrap: 'wrap',
                                        gap: 6,
                                    }}
                                >
                                    <Text style={styles.algName}>{alg.algorithmName}</Text>
                                    {isGa && (
                                        <View style={styles.gaBadge}>
                                            <Text style={styles.gaBadgeText}>🧬 OX1</Text>
                                        </View>
                                    )}
                                    {isBest && (
                                        <View style={styles.bestBadge}>
                                            <Text style={styles.bestBadgeText}>🏆 EN İYİ</Text>
                                        </View>
                                    )}
                                </View>
                                <Text style={styles.algComplexity}>
                                    {alg.complexity} • {alg.iterations} iterasyon •{' '}
                                    {alg.executionTimeMs} ms
                                    {enforceTimeWindows ? ` • Amaç J=${alg.objectiveCost}` : ''}
                                </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={styles.algDistance}>{alg.totalDistanceKm} km</Text>
                                <Text style={styles.algSaving}>
                                    -%{alg.improvementVsSequentialPercent} tasarruf
                                </Text>
                            </View>
                        </View>

                        <View style={styles.algFooterRow}>
                            <Text style={styles.algConstraintOk}>
                                {alg.isFeasible
                                    ? `✓ Kısıt Uygun (${alg.maxLoadObserved}/${alg.vehicleCapacity} Koltuk)`
                                    : '✕ Kısıt İhlali'}
                            </Text>
                            <Text
                                style={[
                                    styles.algSlaText,
                                    alg.totalLatenessMinutes > 0
                                        ? styles.algSlaWarnText
                                        : styles.algSlaPerfectText,
                                ]}
                            >
                                {alg.totalLatenessMinutes > 0
                                    ? `⏱ SLA %${alg.slaCompliancePercent} (+${alg.totalLatenessMinutes} dk gecikme)`
                                    : `⏱ SLA %100 (${alg.onTimeStopCount}/${alg.totalStopCount} Zamanında)`}
                            </Text>
                        </View>
                    </TouchableOpacity>
                );
            })}

            {/* Adım Adım Optimum Ziyaret Sırası, Zaman Penceresi & Koltuk Doluluk Takibi */}
            <View style={styles.card}>
                <Text style={styles.cardTitle}>
                    🧭 {displayedSolution.algorithmName} — Zaman Penceresi & Koltuk Çizelgesi
                </Text>
                {visibleSteps.map((step) => {
                    const isPickup = step.stop.type === 'pickup';
                    return (
                        <View key={`timeline-${step.stepNumber}`} style={styles.stepRow}>
                            <View
                                style={[
                                    styles.stepBadge,
                                    {
                                        backgroundColor: !step.isWithinWindow
                                            ? '#EF5350'
                                            : isPickup
                                              ? '#2E7D32'
                                              : '#0277BD',
                                    },
                                ]}
                            >
                                <Text style={styles.stepBadgeText}>{step.stepNumber}</Text>
                            </View>
                            <View style={{ flex: 1, marginHorizontal: 10 }}>
                                <Text style={styles.stepMainText}>
                                    {isPickup ? '🟢 AL:' : '🔵 BIRAK:'} {step.stop.passengerName}
                                </Text>
                                <Text style={styles.stepSubText}>
                                    {step.stop.label} (+{step.legDistanceKm} km)
                                </Text>
                                <View style={styles.stepTimeRow}>
                                    <Text style={styles.stepTimeWindowText}>
                                        🕒 Varış: {step.arrivalMinute} dk • Pencere: [
                                        {step.stop.earliestMinute}–{step.stop.latestMinute} dk]
                                        {step.waitingMinutes > 0
                                            ? ` (${step.waitingMinutes} dk bekleme)`
                                            : ''}
                                    </Text>
                                    <Text
                                        style={[
                                            styles.stepSlaChip,
                                            step.isWithinWindow
                                                ? styles.stepSlaOk
                                                : styles.stepSlaLate,
                                        ]}
                                    >
                                        {step.isWithinWindow
                                            ? '✓ Zamanında'
                                            : `⚠ +${step.latenessMinutes} dk`}
                                    </Text>
                                </View>
                            </View>
                            <View style={styles.loadPill}>
                                <Text style={styles.loadPillText}>
                                    💺 {step.loadAfterStop}/{capacityOverride}
                                </Text>
                            </View>
                        </View>
                    );
                })}

                {displayedSolution.orderedSteps.length > 6 && (
                    <TouchableOpacity
                        style={styles.expandBtn}
                        onPress={() => setShowAllSteps(!showAllSteps)}
                    >
                        <Text style={styles.expandBtnText}>
                            {showAllSteps
                                ? '▲ Daralt'
                                : `▼ Tüm ${displayedSolution.orderedSteps.length} Durağı Göster`}
                        </Text>
                    </TouchableOpacity>
                )}
            </View>

            {/* Oyun Teorisi - Shapley Değeri Adil Ücret Bölüşümü */}
            <View style={styles.card}>
                <View style={styles.shapleyHeader}>
                    <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>
                            ⚖️ Shapley Değeri (Oyun Teorisi) Adil Ücret Bölüşümü
                        </Text>
                        <Text style={styles.shapleySub}>
                            {shapleyReport.coalitionCountEvaluated} alt-koalisyon (2^k) marjinal sapma analizi •{' '}
                            {shapleyReport.executionTimeMs} ms
                        </Text>
                    </View>
                    <View style={styles.shapleySaveBadge}>
                        <Text style={styles.shapleySaveText}>
                            -%{shapleyReport.totalSavingsPercent}
                        </Text>
                    </View>
                </View>

                <View style={styles.axiomRow}>
                    <Text style={styles.axiomBadge}>
                        {shapleyReport.efficiencyVerified ? '✓' : '✕'} Verimlilik (∑φᵢ = v(N))
                    </Text>
                    <Text style={styles.axiomBadge}>
                        {shapleyReport.individualRationalityVerified ? '✓' : '✕'} Bireysel Rasyonellik (φᵢ ≤ Tekil)
                    </Text>
                </View>

                {shapleyReport.shares.map((share) => (
                    <View key={share.requestId} style={styles.shapleyRow}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.shapleyName}>{share.passengerName}</Text>
                            <Text style={styles.shapleyMeta}>
                                Marjinal Katkı: {share.averageMarginalKm} km (Tekil: {share.soloDistanceKm} km)
                            </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <Text style={styles.soloStrike}>₺{share.soloFareTL}</Text>
                                <Text style={styles.shapleyPrice}>₺{share.shapleyFareTL}</Text>
                            </View>
                            <Text style={styles.shapleyDiscount}>
                                %{share.savingsPercent} paylaşımlı indirim
                            </Text>
                        </View>
                    </View>
                ))}

                <View style={styles.shapleyTotalRow}>
                    <Text style={styles.shapleyTotalLabel}>Toplam Havuz Maliyeti:</Text>
                    <Text style={styles.shapleyTotalValue}>
                        ₺{shapleyReport.totalSoloFaresTL} yerine ₺{shapleyReport.totalSharedCostTL} (₺
                        {shapleyReport.totalCommunitySavingsTL} kazanç)
                    </Text>
                </View>
            </View>
                </>
            )}
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    scrollContent: {
        padding: 16,
        paddingBottom: 44,
    },
    titleHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 14,
    },
    sectionTitle: {
        fontSize: 19,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    sectionSubtitle: {
        fontSize: 12,
        color: '#9E9E9E',
        marginTop: 2,
    },
    seedButton: {
        backgroundColor: 'rgba(255, 152, 0, 0.16)',
        borderWidth: 1,
        borderColor: '#FF9800',
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderRadius: 10,
        marginLeft: 8,
    },
    seedButtonText: {
        color: '#FF9800',
        fontWeight: 'bold',
        fontSize: 12,
    },
    scenarioChipScroll: {
        marginBottom: 14,
    },
    scenarioChip: {
        backgroundColor: '#1E1E1E',
        borderWidth: 1,
        borderColor: '#333333',
        borderRadius: 20,
        paddingHorizontal: 14,
        paddingVertical: 8,
        marginRight: 8,
    },
    activeScenarioChip: {
        backgroundColor: 'rgba(255, 152, 0, 0.2)',
        borderColor: '#FF9800',
    },
    scenarioChipText: {
        color: '#AAAAAA',
        fontSize: 13,
        fontWeight: '600',
    },
    activeScenarioChipText: {
        color: '#FF9800',
        fontWeight: 'bold',
    },
    card: {
        backgroundColor: '#1E1E1E',
        borderRadius: 16,
        padding: 16,
        marginBottom: 16,
        borderWidth: 1,
        borderColor: '#2C2C2C',
    },
    scenarioTitle: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: 'bold',
        marginBottom: 4,
    },
    scenarioDesc: {
        color: '#AAAAAA',
        fontSize: 12,
        lineHeight: 18,
        marginBottom: 12,
    },
    capacityRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: '#2E2E2E',
    },
    capacityLabel: {
        color: '#CCCCCC',
        fontSize: 12,
        fontWeight: '600',
    },
    capacityPills: {
        flexDirection: 'row',
        gap: 6,
    },
    capPill: {
        backgroundColor: '#2C2C2C',
        paddingHorizontal: 11,
        paddingVertical: 5,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: '#3D3D3D',
    },
    activeCapPill: {
        backgroundColor: 'rgba(255, 152, 0, 0.2)',
        borderColor: '#FF9800',
    },
    capPillText: {
        color: '#AAAAAA',
        fontSize: 12,
        fontWeight: 'bold',
    },
    activeCapPillText: {
        color: '#FF9800',
    },
    twToggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 12,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: '#2E2E2E',
    },
    twHintText: {
        color: '#8E8E8E',
        fontSize: 11,
        marginTop: 2,
    },
    twSwitchBtn: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 10,
        borderWidth: 1,
    },
    twSwitchBtnActive: {
        backgroundColor: 'rgba(0, 230, 118, 0.16)',
        borderColor: '#00E676',
    },
    twSwitchBtnInactive: {
        backgroundColor: '#2A2A2A',
        borderColor: '#444444',
    },
    twSwitchBtnText: {
        fontSize: 12,
        fontWeight: 'bold',
    },
    twSwitchTextActive: {
        color: '#00E676',
    },
    twSwitchTextInactive: {
        color: '#9E9E9E',
    },
    mapCard: {
        backgroundColor: '#1E1E1E',
        borderRadius: 16,
        overflow: 'hidden',
        marginBottom: 16,
        borderWidth: 1,
        borderColor: '#2C2C2C',
    },
    mapLegendBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        padding: 10,
        gap: 8,
        backgroundColor: '#181818',
    },
    legendToggle: {
        flex: 1,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: '#252525',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#333333',
    },
    legendToggleRedActive: {
        borderColor: '#EF5350',
        backgroundColor: 'rgba(239, 83, 80, 0.12)',
    },
    legendToggleGreenActive: {
        borderColor: '#00E676',
        backgroundColor: 'rgba(0, 230, 118, 0.12)',
    },
    legendRedText: {
        color: '#EF5350',
        fontSize: 11,
        fontWeight: 'bold',
    },
    legendGreenText: {
        color: '#00E676',
        fontSize: 11,
        fontWeight: 'bold',
    },
    osrmSimStrip: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 10,
        paddingVertical: 7,
        backgroundColor: '#141A1D',
        borderTopWidth: 1,
        borderTopColor: '#263238',
    },
    osrmSourceBadge: {
        color: '#90CAF9',
        fontSize: 11,
        fontWeight: '600',
        flex: 1,
    },
    simPlayBtn: {
        backgroundColor: 'rgba(0, 230, 118, 0.14)',
        borderWidth: 1,
        borderColor: '#00E676',
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    simPlayBtnActive: {
        backgroundColor: 'rgba(255, 152, 0, 0.2)',
        borderColor: '#FF9800',
    },
    simPlayBtnText: {
        color: '#00E676',
        fontSize: 11,
        fontWeight: 'bold',
    },
    mapContainer: {
        height: 270,
        width: '100%',
    },
    map: {
        flex: 1,
    },
    driverStartMarker: {
        backgroundColor: '#FF9800',
        width: 30,
        height: 30,
        borderRadius: 15,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
        borderColor: '#FFFFFF',
    },
    driverStartMarkerText: {
        fontSize: 15,
    },
    stopMarker: {
        width: 24,
        height: 24,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: '#FFFFFF',
    },
    stopMarkerText: {
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: 'bold',
    },
    ecoSummaryStrip: {
        flexDirection: 'row',
        backgroundColor: '#161F18',
        paddingVertical: 10,
        paddingHorizontal: 6,
        borderTopWidth: 1,
        borderTopColor: 'rgba(76, 175, 80, 0.25)',
    },
    ecoItem: {
        flex: 1,
        alignItems: 'center',
    },
    ecoValue: {
        color: '#00E676',
        fontWeight: 'bold',
        fontSize: 13,
    },
    ecoLabel: {
        color: '#9E9E9E',
        fontSize: 9.5,
        marginTop: 2,
    },
    subHeader: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: 'bold',
        marginBottom: 8,
    },
    baselineBanner: {
        backgroundColor: 'rgba(239, 83, 80, 0.1)',
        borderWidth: 1,
        borderColor: 'rgba(239, 83, 80, 0.3)',
        borderRadius: 10,
        paddingVertical: 8,
        paddingHorizontal: 12,
        marginBottom: 10,
    },
    baselineText: {
        color: '#CCCCCC',
        fontSize: 12,
        lineHeight: 18,
    },
    algCard: {
        backgroundColor: '#1E1E1E',
        borderRadius: 14,
        padding: 14,
        marginBottom: 10,
        borderWidth: 1.5,
        borderColor: '#2E2E2E',
    },
    selectedAlgCard: {
        borderColor: '#00E676',
        backgroundColor: '#18241C',
    },
    algTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
    },
    algName: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: 'bold',
    },
    gaBadge: {
        backgroundColor: 'rgba(156, 39, 176, 0.22)',
        borderWidth: 1,
        borderColor: '#CE93D8',
        borderRadius: 6,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    gaBadgeText: {
        color: '#E1BEE7',
        fontSize: 10,
        fontWeight: 'bold',
    },
    bestBadge: {
        backgroundColor: 'rgba(255, 193, 7, 0.2)',
        borderWidth: 1,
        borderColor: '#FFC107',
        borderRadius: 6,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    bestBadgeText: {
        color: '#FFC107',
        fontSize: 10,
        fontWeight: 'bold',
    },
    algComplexity: {
        color: '#9E9E9E',
        fontSize: 11,
        marginTop: 4,
    },
    algDistance: {
        color: '#FFFFFF',
        fontSize: 17,
        fontWeight: 'bold',
    },
    algSaving: {
        color: '#00E676',
        fontSize: 12,
        fontWeight: 'bold',
        marginTop: 2,
    },
    algFooterRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
        marginTop: 10,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: 'rgba(255,255,255,0.08)',
    },
    algConstraintOk: {
        color: '#81C784',
        fontSize: 11,
        fontWeight: '600',
    },
    algSlaText: {
        fontSize: 11,
        fontWeight: 'bold',
    },
    algSlaPerfectText: {
        color: '#00E676',
    },
    algSlaWarnText: {
        color: '#FFB74D',
    },
    cardTitle: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: 'bold',
        marginBottom: 10,
    },
    stepRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: '#2A2A2A',
    },
    stepBadge: {
        width: 24,
        height: 24,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    stepBadgeText: {
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: 'bold',
    },
    stepMainText: {
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '600',
    },
    stepSubText: {
        color: '#9E9E9E',
        fontSize: 11,
        marginTop: 1,
    },
    stepTimeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
        marginTop: 4,
    },
    stepTimeWindowText: {
        color: '#B0BEC5',
        fontSize: 10.5,
    },
    stepSlaChip: {
        fontSize: 10,
        fontWeight: 'bold',
        paddingHorizontal: 6,
        paddingVertical: 1.5,
        borderRadius: 5,
    },
    stepSlaOk: {
        color: '#00E676',
        backgroundColor: 'rgba(0, 230, 118, 0.12)',
    },
    stepSlaLate: {
        color: '#FF8A80',
        backgroundColor: 'rgba(239, 83, 80, 0.16)',
    },
    loadPill: {
        backgroundColor: '#2C2C2C',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 8,
    },
    loadPillText: {
        color: '#FF9800',
        fontSize: 11,
        fontWeight: 'bold',
    },
    expandBtn: {
        marginTop: 10,
        paddingVertical: 8,
        alignItems: 'center',
    },
    expandBtnText: {
        color: '#FF9800',
        fontSize: 12,
        fontWeight: 'bold',
    },
    shapleyHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 8,
    },
    shapleySub: {
        color: '#9E9E9E',
        fontSize: 11,
        marginTop: -6,
        marginBottom: 6,
    },
    shapleySaveBadge: {
        backgroundColor: 'rgba(76, 175, 80, 0.2)',
        borderWidth: 1,
        borderColor: '#4CAF50',
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 4,
    },
    shapleySaveText: {
        color: '#4CAF50',
        fontWeight: 'bold',
        fontSize: 12,
    },
    axiomRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 10,
    },
    axiomBadge: {
        color: '#81C784',
        backgroundColor: 'rgba(76, 175, 80, 0.1)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        fontSize: 11,
        fontWeight: '600',
    },
    shapleyRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 9,
        borderBottomWidth: 1,
        borderBottomColor: '#2A2A2A',
    },
    shapleyName: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '600',
    },
    shapleyMeta: {
        color: '#9E9E9E',
        fontSize: 11,
        marginTop: 2,
    },
    soloStrike: {
        color: '#888888',
        fontSize: 13,
        textDecorationLine: 'line-through',
    },
    shapleyPrice: {
        color: '#4CAF50',
        fontSize: 16,
        fontWeight: 'bold',
    },
    shapleyDiscount: {
        color: '#FF9800',
        fontSize: 11,
        marginTop: 1,
    },
    shapleyTotalRow: {
        marginTop: 12,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: '#333333',
        flexDirection: 'row',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
    },
    shapleyTotalLabel: {
        color: '#AAAAAA',
        fontSize: 12,
        fontWeight: '600',
    },
    shapleyTotalValue: {
        color: '#FFFFFF',
        fontSize: 12,
        fontWeight: 'bold',
    },
});
