import React, { useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import { compareRoutingAlgorithms } from '../../algorithms';
import { useRoadGeometry } from '../../services/roadGeometryService';

interface AStarComparisonCardProps {
    origin: string;
    destination: string;
}

export default function AStarComparisonCard({ origin, destination }: AStarComparisonCardProps) {
    const [showMapPreview, setShowMapPreview] = useState(false);

    const comparison = useMemo(() => {
        if (!origin || !destination || origin === destination) return null;
        const result = compareRoutingAlgorithms(origin, destination);
        if (result.aStar.distance <= 0 || result.aStar.path.length < 2) return null;
        return result;
    }, [origin, destination]);

    const coordinates = useMemo(() => comparison?.aStar.coordinates ?? [], [comparison]);
    const roadGeometry = useRoadGeometry(coordinates, showMapPreview && coordinates.length >= 2);

    const initialRegion = useMemo(() => {
        if (coordinates.length === 0) {
            return {
                latitude: 39.0,
                longitude: 32.0,
                latitudeDelta: 6.0,
                longitudeDelta: 6.0,
            };
        }
        let minLat = coordinates[0].latitude;
        let maxLat = coordinates[0].latitude;
        let minLng = coordinates[0].longitude;
        let maxLng = coordinates[0].longitude;

        coordinates.forEach((c) => {
            if (c.latitude < minLat) minLat = c.latitude;
            if (c.latitude > maxLat) maxLat = c.latitude;
            if (c.longitude < minLng) minLng = c.longitude;
            if (c.longitude > maxLng) maxLng = c.longitude;
        });

        return {
            latitude: (minLat + maxLat) / 2,
            longitude: (minLng + maxLng) / 2,
            latitudeDelta: Math.max(1.2, (maxLat - minLat) * 1.6),
            longitudeDelta: Math.max(1.2, (maxLng - minLng) * 1.6),
        };
    }, [coordinates]);

    if (!comparison) return null;

    const { aStar, dijkstra, nodeReductionPercent, nodesSaved } = comparison;
    const hours = Math.floor(aStar.estimatedMinutes / 60);
    const mins = aStar.estimatedMinutes % 60;
    const durationText = hours > 0 ? `${hours} sa ${mins} dk` : `${mins} dk`;

    const dijkstraBarWidth = 100;
    const aStarBarWidth =
        dijkstra.visitedNodes > 0
            ? Math.max(12, Math.round((aStar.visitedNodes / dijkstra.visitedNodes) * 100))
            : 100;

    return (
        <View style={styles.container}>
            <View style={styles.headerRow}>
                <View style={{ flex: 1 }}>
                    <Text style={styles.badgeTitle}>🧭 A* (Haversine) En Kısa Rota Motoru</Text>
                    <Text style={styles.routePath}>{aStar.path.join(' ➔ ')}</Text>
                </View>
                {nodeReductionPercent > 0 && (
                    <View style={styles.savingsPill}>
                        <Text style={styles.savingsPillText}>-%{nodeReductionPercent} Düğüm</Text>
                    </View>
                )}
            </View>

            <View style={styles.metricsRow}>
                <View style={styles.metricBox}>
                    <Text style={styles.metricValue}>{aStar.distance} km</Text>
                    <Text style={styles.metricLabel}>Karayolu</Text>
                </View>
                <View style={styles.metricBox}>
                    <Text style={styles.metricValue}>{aStar.heuristicDirectKm} km</Text>
                    <Text style={styles.metricLabel}>Kuş Uçuşu h(n)</Text>
                </View>
                <View style={styles.metricBox}>
                    <Text style={styles.metricValue}>{durationText}</Text>
                    <Text style={styles.metricLabel}>Tahmini Süre</Text>
                </View>
            </View>

            {/* Dijkstra vs A* Düğüm Genişletme Kıyas Çubuğu */}
            <View style={styles.compareBox}>
                <View style={styles.barRow}>
                    <Text style={styles.barLabel}>Dijkstra f(n)=g(n)</Text>
                    <Text style={styles.barCount}>{dijkstra.visitedNodes} düğüm tarandı</Text>
                </View>
                <View style={styles.barTrack}>
                    <View
                        style={[
                            styles.barFill,
                            { width: `${dijkstraBarWidth}%`, backgroundColor: '#EF5350' },
                        ]}
                    />
                </View>

                <View style={[styles.barRow, { marginTop: 8 }]}>
                    <Text style={[styles.barLabel, { color: '#4CAF50', fontWeight: 'bold' }]}>
                        A* f(n)=g(n)+h(n)
                    </Text>
                    <Text style={[styles.barCount, { color: '#4CAF50', fontWeight: 'bold' }]}>
                        {aStar.visitedNodes} düğüm ({nodesSaved} düğüm kazanç)
                    </Text>
                </View>
                <View style={styles.barTrack}>
                    <View
                        style={[
                            styles.barFill,
                            { width: `${aStarBarWidth}%`, backgroundColor: '#4CAF50' },
                        ]}
                    />
                </View>
            </View>

            {coordinates.length >= 2 && (
                <TouchableOpacity
                    style={styles.mapToggleBtn}
                    onPress={() => setShowMapPreview(!showMapPreview)}
                    activeOpacity={0.8}
                >
                    <Text style={styles.mapToggleText}>
                        {showMapPreview ? '▲ Harita Önizlemesini Gizle' : '🗺️ Rotayı Haritada Çiz (Polyline)'}
                    </Text>
                </TouchableOpacity>
            )}

            {showMapPreview && coordinates.length >= 2 && (
                <View style={styles.mapWrapper}>
                    <View style={styles.geomBadge}>
                        <Text style={styles.geomBadgeText}>
                            {roadGeometry.source === 'osrm'
                                ? '🛣️ Gerçek Karayolu Geometrisi (OSRM)'
                                : '🛣️ Kavisli Koridor Geometrisi'}
                        </Text>
                    </View>
                    <MapView
                        key={`${origin}-${destination}`}
                        style={styles.map}
                        initialRegion={initialRegion}
                    >
                        <Polyline
                            coordinates={roadGeometry.coordinates}
                            strokeColor="#FF9800"
                            strokeWidth={4}
                        />
                        {aStar.path.map((city, idx) => {
                            const coord = coordinates[idx];
                            if (!coord) return null;
                            const isEndpoint = idx === 0 || idx === aStar.path.length - 1;
                            return (
                                <Marker
                                    key={`city-${city}-${idx}`}
                                    coordinate={coord}
                                    title={`${idx + 1}. ${city}`}
                                    description={
                                        idx === 0
                                            ? 'Kalkış Şehri'
                                            : idx === aStar.path.length - 1
                                              ? 'Varış Şehri'
                                              : 'Ara Durak'
                                    }
                                >
                                    <View
                                        style={[
                                            styles.cityMarker,
                                            {
                                                backgroundColor:
                                                    idx === 0
                                                        ? '#4CAF50'
                                                        : isEndpoint
                                                          ? '#FF9800'
                                                          : '#2196F3',
                                            },
                                        ]}
                                    >
                                        <Text style={styles.cityMarkerText}>{idx + 1}</Text>
                                    </View>
                                </Marker>
                            );
                        })}
                    </MapView>
                </View>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        backgroundColor: '#19222B',
        borderRadius: 14,
        padding: 14,
        marginBottom: 16,
        borderWidth: 1,
        borderColor: 'rgba(76, 175, 80, 0.35)',
    },
    headerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 10,
    },
    badgeTitle: {
        color: '#4CAF50',
        fontWeight: 'bold',
        fontSize: 13,
        marginBottom: 4,
    },
    routePath: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '600',
        lineHeight: 20,
    },
    savingsPill: {
        backgroundColor: 'rgba(76, 175, 80, 0.2)',
        borderWidth: 1,
        borderColor: '#4CAF50',
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 4,
        marginLeft: 8,
    },
    savingsPillText: {
        color: '#4CAF50',
        fontSize: 11,
        fontWeight: 'bold',
    },
    metricsRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        backgroundColor: 'rgba(0,0,0,0.25)',
        borderRadius: 10,
        paddingVertical: 8,
        paddingHorizontal: 10,
        marginBottom: 10,
    },
    metricBox: {
        flex: 1,
        alignItems: 'center',
    },
    metricValue: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 14,
    },
    metricLabel: {
        color: '#90A4AE',
        fontSize: 11,
        marginTop: 2,
    },
    compareBox: {
        backgroundColor: 'rgba(0,0,0,0.2)',
        borderRadius: 10,
        padding: 10,
    },
    barRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 4,
    },
    barLabel: {
        color: '#B0BEC5',
        fontSize: 11,
    },
    barCount: {
        color: '#B0BEC5',
        fontSize: 11,
    },
    barTrack: {
        height: 6,
        backgroundColor: '#263238',
        borderRadius: 3,
        overflow: 'hidden',
    },
    barFill: {
        height: 6,
        borderRadius: 3,
    },
    mapToggleBtn: {
        marginTop: 10,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: 'rgba(255, 152, 0, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(255, 152, 0, 0.4)',
        alignItems: 'center',
    },
    mapToggleText: {
        color: '#FF9800',
        fontSize: 12,
        fontWeight: 'bold',
    },
    mapWrapper: {
        marginTop: 10,
        height: 210,
        borderRadius: 12,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: '#37474F',
        position: 'relative',
    },
    geomBadge: {
        position: 'absolute',
        top: 8,
        left: 8,
        zIndex: 10,
        backgroundColor: 'rgba(18, 25, 33, 0.88)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'rgba(255, 152, 0, 0.45)',
    },
    geomBadgeText: {
        color: '#FFB74D',
        fontSize: 10,
        fontWeight: 'bold',
    },
    map: {
        flex: 1,
    },
    cityMarker: {
        width: 24,
        height: 24,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        borderColor: '#FFFFFF',
    },
    cityMarkerText: {
        color: '#FFFFFF',
        fontSize: 11,
        fontWeight: 'bold',
    },
});
