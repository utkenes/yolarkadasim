import {
    compareRoutingAlgorithms,
    RoutingComparisonResult,
    runAStar,
    ShortestPathResult,
} from '../algorithms/aStarRouting';
import { CITY_NAMES, GeoPoint, TURKEY_HIGHWAY_GRAPH } from '../algorithms/geoGraph';

export { CITY_NAMES, TURKEY_HIGHWAY_GRAPH, compareRoutingAlgorithms };
export type { RoutingComparisonResult, ShortestPathResult };

export interface RouteResult {
    distance: number;
    path: string[];
    coordinates?: GeoPoint[];
    visitedNodes?: number;
    estimatedMinutes?: number;
}

/**
 * İki şehir arasındaki en kısa yolu ve mesafeyi Haversine sezgiselli A* (A-Star)
 * algoritmasıyla hesaplar. Geriye dönük uyumluluk için RouteResult arayüzünü korur.
 */
export const calculateRoute = (origin: string, destination: string): RouteResult => {
    const result = runAStar(origin, destination);
    return {
        distance: result.distance,
        path: result.path,
        coordinates: result.coordinates,
        visitedNodes: result.visitedNodes,
        estimatedMinutes: result.estimatedMinutes,
    };
};
