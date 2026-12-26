import { useEffect, useMemo, useState } from 'react';
import { GeoPoint, haversineDistanceKm } from '../algorithms/geoGraph';

export type GeometrySource = 'osrm' | 'curved-fallback';

export interface RoadGeometryResult {
    coordinates: GeoPoint[];
    source: GeometrySource;
    roadDistanceKm?: number;
    durationMinutes?: number;
}

export interface PolylineInterpolation {
    position: GeoPoint;
    remainingCoordinates: GeoPoint[];
    traveledKm: number;
    remainingKm: number;
    totalKm: number;
}

const geometryCache = new Map<string, RoadGeometryResult>();
const MAX_CACHE_ENTRIES = 80;

const buildCacheKey = (waypoints: GeoPoint[]): string =>
    waypoints.map((p) => `${p.latitude.toFixed(4)},${p.longitude.toFixed(4)}`).join('|');

/**
 * Çok uzun OSRM GeoJSON çıktılarını (örn. 3000+ nokta) harita FPS'ini koruyacak şekilde
 * uç noktaları kaybetmeden en fazla maxPoints noktaya seyreltir.
 */
const downsampleCoordinates = (coords: GeoPoint[], maxPoints = 220): GeoPoint[] => {
    if (coords.length <= maxPoints) return coords;
    const sampled: GeoPoint[] = [coords[0]];
    const step = (coords.length - 1) / (maxPoints - 1);
    for (let i = 1; i < maxPoints - 1; i++) {
        sampled.push(coords[Math.round(i * step)]);
    }
    sampled.push(coords[coords.length - 1]);
    return sampled;
};

/**
 * Çevrimdışı veya OSRM zaman aşımı durumunda düz kuş uçuşu çizgi yerine
 * doğal kavisli karayolu koridoru üreten deterministik Kuadratik Bézier yedekleyici.
 */
export const buildCurvedCorridorPolyline = (
    waypoints: GeoPoint[],
    subdivisionsPerLeg = 14
): GeoPoint[] => {
    if (waypoints.length <= 1) return waypoints;
    const result: GeoPoint[] = [];

    for (let idx = 0; idx < waypoints.length - 1; idx++) {
        const a = waypoints[idx];
        const b = waypoints[idx + 1];
        const dLat = b.latitude - a.latitude;
        const dLng = b.longitude - a.longitude;
        const chordLen = Math.hypot(dLat, dLng);

        if (chordLen < 1e-5) {
            if (idx === 0) result.push(a);
            continue;
        }

        // Dik vektör üzerinde deterministik yönlü hafif kavis (doğal yol kıvrımı)
        const sign = ((Math.round((a.latitude + b.longitude) * 1000) + idx) % 2 === 0 ? 1 : -1);
        const offsetFactor = 0.11 * sign;
        const midLat = (a.latitude + b.latitude) / 2 + (-dLng) * offsetFactor;
        const midLng = (a.longitude + b.longitude) / 2 + dLat * offsetFactor;

        const steps = Math.max(6, subdivisionsPerLeg);
        for (let s = 0; s < steps; s++) {
            const t = s / steps;
            const oneMinusT = 1 - t;
            const lat =
                oneMinusT * oneMinusT * a.latitude +
                2 * oneMinusT * t * midLat +
                t * t * b.latitude;
            const lng =
                oneMinusT * oneMinusT * a.longitude +
                2 * oneMinusT * t * midLng +
                t * t * b.longitude;
            result.push({ latitude: lat, longitude: lng });
        }
    }

    result.push(waypoints[waypoints.length - 1]);
    return result;
};

/**
 * Açık OSRM (Open Source Routing Machine) servisinden gerçek sokak/otoyol GeoJSON
 * geometrisini çeker; önbellekli ve zaman aşımı korumalıdır.
 */
export const fetchRoadPolyline = async (
    waypoints: GeoPoint[],
    timeoutMs = 3500
): Promise<RoadGeometryResult> => {
    if (waypoints.length < 2) {
        return { coordinates: waypoints, source: 'curved-fallback' };
    }

    const key = buildCacheKey(waypoints);
    const cached = geometryCache.get(key);
    if (cached) {
        return cached;
    }

    const coordQuery = waypoints
        .map((p) => `${p.longitude.toFixed(5)},${p.latitude.toFixed(5)}`)
        .join(';');
    const url = `https://router.project-osrm.org/route/v1/driving/${coordQuery}?overview=full&geometries=geojson`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
        const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) {
            throw new Error(`OSRM HTTP ${res.status}`);
        }
        const data = await res.json();
        const route = data?.routes?.[0];
        const rawCoords: [number, number][] | undefined = route?.geometry?.coordinates;

        if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
            throw new Error('Invalid OSRM geometry');
        }

        const mapped: GeoPoint[] = downsampleCoordinates(
            rawCoords.map(([lng, lat]) => ({ latitude: lat, longitude: lng }))
        );

        const result: RoadGeometryResult = {
            coordinates: mapped,
            source: 'osrm',
            roadDistanceKm:
                typeof route.distance === 'number'
                    ? Number((route.distance / 1000).toFixed(2))
                    : undefined,
            durationMinutes:
                typeof route.duration === 'number'
                    ? Math.max(1, Math.round(route.duration / 60))
                    : undefined,
        };

        if (geometryCache.size >= MAX_CACHE_ENTRIES) {
            const firstKey = geometryCache.keys().next().value;
            if (firstKey) geometryCache.delete(firstKey);
        }
        geometryCache.set(key, result);
        return result;
    } catch {
        const fallback: RoadGeometryResult = {
            coordinates: buildCurvedCorridorPolyline(waypoints),
            source: 'curved-fallback',
        };
        return fallback;
    } finally {
        if (timer) clearTimeout(timer);
    }
};

/**
 * Verilen durak dizisi için ilk anda sıfır gecikmeyle kavisli koridor döndüren,
 * arka planda gerçek OSRM karayolu geometrisi geldiğinde otomatik güncelleyen React Hook.
 */
export const useRoadGeometry = (
    waypoints: GeoPoint[],
    enabled = true
): RoadGeometryResult => {
    const key = useMemo(() => (enabled ? buildCacheKey(waypoints) : ''), [waypoints, enabled]);

    const fallbackResult = useMemo<RoadGeometryResult>(() => {
        if (!enabled || waypoints.length < 2) {
            return { coordinates: waypoints, source: 'curved-fallback' };
        }
        const cached = geometryCache.get(key);
        if (cached) return cached;
        return {
            coordinates: buildCurvedCorridorPolyline(waypoints),
            source: 'curved-fallback',
        };
    }, [waypoints, enabled, key]);

    const [resolved, setResolved] = useState<RoadGeometryResult>(fallbackResult);

    useEffect(() => {
        setResolved(fallbackResult);
        if (!enabled || waypoints.length < 2) return;

        const cached = geometryCache.get(key);
        if (cached) {
            setResolved(cached);
            return;
        }

        let cancelled = false;
        fetchRoadPolyline(waypoints).then((res) => {
            if (!cancelled) {
                setResolved(res);
            }
        });

        return () => {
            cancelled = true;
        };
    }, [fallbackResult, waypoints, key, enabled]);

    return resolved;
};

/**
 * Canlı araç yaklaşım ve ETA simülasyonu için bir Polyline üzerindeki [0..1] ilerleme
 * oranına karşılık gelen anlık GPS koordinatını ve kalan rota çizgisini hesaplar.
 */
export const interpolateAlongPolyline = (
    polyline: GeoPoint[],
    progress01: number
): PolylineInterpolation => {
    if (polyline.length === 0) {
        const zero = { latitude: 41.0082, longitude: 28.9784 };
        return {
            position: zero,
            remainingCoordinates: [],
            traveledKm: 0,
            remainingKm: 0,
            totalKm: 0,
        };
    }
    if (polyline.length === 1) {
        return {
            position: polyline[0],
            remainingCoordinates: [polyline[0]],
            traveledKm: 0,
            remainingKm: 0,
            totalKm: 0,
        };
    }

    const clamped = Math.max(0, Math.min(1, progress01));
    const segLengths: number[] = [];
    let totalKm = 0;

    for (let i = 0; i < polyline.length - 1; i++) {
        const d = haversineDistanceKm(polyline[i], polyline[i + 1]);
        segLengths.push(d);
        totalKm += d;
    }

    if (totalKm <= 1e-6) {
        return {
            position: polyline[polyline.length - 1],
            remainingCoordinates: [polyline[polyline.length - 1]],
            traveledKm: 0,
            remainingKm: 0,
            totalKm: 0,
        };
    }

    const targetKm = totalKm * clamped;
    let acc = 0;

    for (let i = 0; i < segLengths.length; i++) {
        const segKm = segLengths[i];
        if (acc + segKm >= targetKm || i === segLengths.length - 1) {
            const localT = segKm > 1e-8 ? Math.min(1, Math.max(0, (targetKm - acc) / segKm)) : 1;
            const a = polyline[i];
            const b = polyline[i + 1];
            const position: GeoPoint = {
                latitude: a.latitude + (b.latitude - a.latitude) * localT,
                longitude: a.longitude + (b.longitude - a.longitude) * localT,
            };
            const remainingCoordinates: GeoPoint[] = [position, ...polyline.slice(i + 1)];
            return {
                position,
                remainingCoordinates,
                traveledKm: Number(targetKm.toFixed(2)),
                remainingKm: Number(Math.max(0, totalKm - targetKm).toFixed(2)),
                totalKm: Number(totalKm.toFixed(2)),
            };
        }
        acc += segKm;
    }

    const last = polyline[polyline.length - 1];
    return {
        position: last,
        remainingCoordinates: [last],
        traveledKm: Number(totalKm.toFixed(2)),
        remainingKm: 0,
        totalKm: Number(totalKm.toFixed(2)),
    };
};
