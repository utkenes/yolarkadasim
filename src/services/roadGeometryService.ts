import { useEffect, useMemo, useState } from 'react';
import { GeoPoint, haversineDistanceKm } from '../algorithms/geoGraph';

export type GeometrySource = 'osrm' | 'curved-fallback';

export type RoadClassType = 'dense_urban' | 'arterial' | 'ring_road' | 'highway';

export interface RoadStepSegmentMeta {
    startCoord: GeoPoint;
    endCoord: GeoPoint;
    distanceKm: number;
    durationMinutes: number;
    speedKmh: number;
    roadClass: RoadClassType;
    roadName?: string;
}

export interface RoadGeometryResult {
    coordinates: GeoPoint[];
    source: GeometrySource;
    roadDistanceKm?: number;
    durationMinutes?: number;
    stepsMeta?: RoadStepSegmentMeta[];
}

export interface OsrmTableMatrixResult {
    distanceKm: number[][];
    durationMinutes: number[][];
    source: 'osrm-table';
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
    const url = `https://router.project-osrm.org/route/v1/driving/${coordQuery}?overview=full&geometries=geojson&steps=true`;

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

        const stepsMeta: RoadStepSegmentMeta[] = [];
        if (Array.isArray(route?.legs)) {
            for (const leg of route.legs) {
                if (!Array.isArray(leg?.steps)) continue;
                for (const st of leg.steps) {
                    const stCoords: [number, number][] | undefined = st?.geometry?.coordinates;
                    const distM = typeof st?.distance === 'number' ? st.distance : 0;
                    const durS = typeof st?.duration === 'number' ? st.duration : 0;
                    if (!Array.isArray(stCoords) || stCoords.length < 2 || distM < 15) continue;
                    const distKm = distM / 1000;
                    const durMin = Math.max(0.05, durS / 60);
                    const speedKmh = Math.min(130, Math.max(12, (distKm / durMin) * 60));
                    const refStr = typeof st?.ref === 'string' ? st.ref.toUpperCase() : '';
                    const roadClass = classifyRoadSegmentBySpeedAndRef(speedKmh, refStr);
                    const first = stCoords[0];
                    const last = stCoords[stCoords.length - 1];
                    stepsMeta.push({
                        startCoord: { latitude: first[1], longitude: first[0] },
                        endCoord: { latitude: last[1], longitude: last[0] },
                        distanceKm: Number(distKm.toFixed(3)),
                        durationMinutes: Number(durMin.toFixed(2)),
                        speedKmh: Number(speedKmh.toFixed(1)),
                        roadClass,
                        roadName: typeof st?.name === 'string' ? st.name : undefined,
                    });
                }
            }
        }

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
            stepsMeta: stepsMeta.length > 0 ? stepsMeta : undefined,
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

const tableMatrixCache = new Map<string, OsrmTableMatrixResult>();
const MAX_TABLE_CACHE_ENTRIES = 60;

export const classifyRoadSegmentBySpeedAndRef = (
    speedKmh: number,
    roadRef = ''
): RoadClassType => {
    if (roadRef.startsWith('O-') || roadRef.startsWith('E') || speedKmh >= 80) {
        return 'highway';
    }
    if (roadRef.startsWith('D') || speedKmh >= 55) {
        return 'ring_road';
    }
    if (speedKmh >= 32) {
        return 'arterial';
    }
    return 'dense_urban';
};

/**
 * OSRM Table API (/table/v1/driving/) üzerinden N nokta arasındaki N x N ASİMETRİK
 * gerçek karayolu mesafesi (km) ve sürüş süresi (dk) matrisini tek HTTP isteğiyle çeker.
 */
export const fetchOsrmTableMatrix = async (
    points: GeoPoint[],
    timeoutMs = 3500
): Promise<OsrmTableMatrixResult | null> => {
    if (points.length < 2) return null;

    const key = buildCacheKey(points);
    const cached = tableMatrixCache.get(key);
    if (cached) return cached;

    const coordQuery = points
        .map((p) => `${p.longitude.toFixed(5)},${p.latitude.toFixed(5)}`)
        .join(';');
    const url = `https://router.project-osrm.org/table/v1/driving/${coordQuery}?annotations=distance,duration`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
        const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
        if (!res.ok) return null;
        const data = await res.json();
        const rawDist: (number | null)[][] | undefined = data?.distances;
        const rawDur: (number | null)[][] | undefined = data?.durations;

        if (
            !Array.isArray(rawDist) ||
            !Array.isArray(rawDur) ||
            rawDist.length !== points.length ||
            rawDur.length !== points.length
        ) {
            return null;
        }

        const n = points.length;
        const distanceKm: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
        const durationMinutes: number[][] = Array.from({ length: n }, () =>
            new Array<number>(n).fill(0)
        );

        for (let r = 0; r < n; r++) {
            for (let c = 0; c < n; c++) {
                if (r === c) continue;
                const dMeters = rawDist[r]?.[c];
                const tSeconds = rawDur[r]?.[c];
                if (typeof dMeters !== 'number' || typeof tSeconds !== 'number') {
                    return null;
                }
                distanceKm[r][c] = Number((dMeters / 1000).toFixed(3));
                durationMinutes[r][c] = Number(Math.max(0.2, tSeconds / 60).toFixed(2));
            }
        }

        const result: OsrmTableMatrixResult = {
            distanceKm,
            durationMinutes,
            source: 'osrm-table',
        };

        if (tableMatrixCache.size >= MAX_TABLE_CACHE_ENTRIES) {
            const oldest = tableMatrixCache.keys().next().value;
            if (oldest) tableMatrixCache.delete(oldest);
        }
        tableMatrixCache.set(key, result);
        return result;
    } catch {
        return null;
    } finally {
        if (timer) clearTimeout(timer);
    }
};
