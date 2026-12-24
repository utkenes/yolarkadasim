import {
     estimateTravelMinutes,
    GeoPoint,
    getCityCoordinates,
    haversineDistanceKm,
    TURKEY_CITIES,
    TURKEY_HIGHWAY_GRAPH,
} from './geoGraph';

export interface ShortestPathResult {
    algorithm: 'A*' | 'Dijkstra';
    distance: number;
    estimatedMinutes: number;
    path: string[];
    coordinates: GeoPoint[];
    visitedNodes: number;
    visitedOrder: string[];
    executionTimeMs: number;
    heuristicDirectKm: number;
}

export interface RoutingComparisonResult {
    aStar: ShortestPathResult;
    dijkstra: ShortestPathResult;
    nodeReductionPercent: number;
    nodesSaved: number;
    isOptimalEqual: boolean;
}

interface HeapItem {
    city: string;
    priority: number;
}

class MinPriorityQueue {
    private heap: HeapItem[] = [];

    get size(): number {
        return this.heap.length;
    }

    push(city: string, priority: number): void {
        this.heap.push({ city, priority });
        this.bubbleUp(this.heap.length - 1);
    }

    pop(): HeapItem | undefined {
        if (this.heap.length === 0) return undefined;
        const top = this.heap[0];
        const last = this.heap.pop()!;
        if (this.heap.length > 0) {
            this.heap[0] = last;
            this.sinkDown(0);
        }
        return top;
    }

    private bubbleUp(idx: number): void {
        while (idx > 0) {
            const parent = (idx - 1) >> 1;
            if (this.heap[parent].priority <= this.heap[idx].priority) break;
            [this.heap[parent], this.heap[idx]] = [this.heap[idx], this.heap[parent]];
            idx = parent;
        }
    }

    private sinkDown(idx: number): void {
        const len = this.heap.length;
        while (true) {
            let smallest = idx;
            const left = idx * 2 + 1;
            const right = idx * 2 + 2;

            if (left < len && this.heap[left].priority < this.heap[smallest].priority) {
                smallest = left;
            }
            if (right < len && this.heap[right].priority < this.heap[smallest].priority) {
                smallest = right;
            }
            if (smallest === idx) break;
            [this.heap[smallest], this.heap[idx]] = [this.heap[idx], this.heap[smallest]];
            idx = smallest;
        }
    }
}

const nowMs = (): number => {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
};

const reconstructPath = (
    origin: string,
    destination: string,
    previous: Record<string, string | null>
): string[] => {
    const path: string[] = [];
    let current: string | null = destination;
    while (current !== null) {
        path.unshift(current);
        current = previous[current] ?? null;
    }
    if (path[0] !== origin) return [];
    return path;
};

const mapPathToCoordinates = (path: string[]): GeoPoint[] =>
    path
        .map((city) => getCityCoordinates(city))
        .filter((coord): coord is GeoPoint => coord !== null);

/**
 * Klasik Dijkstra En Kısa Yol Algoritması — O((V + E) log V)
 * Hedef yönelimi olmadığı için f(n) = g(n) ile tüm yönlere eşit yayılır.
 */
export const runDijkstra = (
    origin: string,
    destination: string,
    graph: Record<string, Record<string, number>> = TURKEY_HIGHWAY_GRAPH
): ShortestPathResult => {
    const t0 = nowMs();
    const originCoord = TURKEY_CITIES[origin];
    const destCoord = TURKEY_CITIES[destination];
    const directKm =
        originCoord && destCoord ? Math.round(haversineDistanceKm(originCoord, destCoord)) : 0;

    if (origin === destination && graph[origin]) {
        const coords = mapPathToCoordinates([origin]);
        return {
            algorithm: 'Dijkstra',
            distance: 0,
            estimatedMinutes: 0,
            path: [origin],
            coordinates: coords,
            visitedNodes: 1,
            visitedOrder: [origin],
            executionTimeMs: Number((nowMs() - t0).toFixed(3)),
            heuristicDirectKm: 0,
        };
    }

    if (!graph[origin] || !graph[destination]) {
        return {
            algorithm: 'Dijkstra',
            distance: 0,
            estimatedMinutes: 0,
            path: [],
            coordinates: [],
            visitedNodes: 0,
            visitedOrder: [],
            executionTimeMs: Number((nowMs() - t0).toFixed(3)),
            heuristicDirectKm: directKm,
        };
    }

    const gScore: Record<string, number> = {};
    const previous: Record<string, string | null> = {};
    const closedSet = new Set<string>();
    const visitedOrder: string[] = [];
    const pq = new MinPriorityQueue();

    for (const city of Object.keys(graph)) {
        gScore[city] = Infinity;
        previous[city] = null;
    }
    gScore[origin] = 0;
    pq.push(origin, 0);

    while (pq.size > 0) {
        const current = pq.pop()!;
        if (closedSet.has(current.city)) continue;

        closedSet.add(current.city);
        visitedOrder.push(current.city);

        if (current.city === destination) break;

        const neighbors = graph[current.city] || {};
        for (const neighbor of Object.keys(neighbors)) {
            if (closedSet.has(neighbor)) continue;
            const tentativeG = gScore[current.city] + neighbors[neighbor];
            if (tentativeG < gScore[neighbor]) {
                gScore[neighbor] = tentativeG;
                previous[neighbor] = current.city;
                pq.push(neighbor, tentativeG);
            }
        }
    }

    const path = reconstructPath(origin, destination, previous);
    const distance = path.length > 0 ? gScore[destination] : 0;

    return {
        algorithm: 'Dijkstra',
        distance,
        estimatedMinutes: estimateTravelMinutes(distance),
        path,
        coordinates: mapPathToCoordinates(path),
        visitedNodes: visitedOrder.length,
        visitedOrder,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
        heuristicDirectKm: directKm,
    };
};

/**
 * Haversine Sezgiselli A* (A-Star) Algoritması — f(n) = g(n) + h_Haversine(n, goal)
 * Sezgisel fonksiyon admissible (h(n) <= gerçek yol) ve consistent olduğu için
 * optimal en kısa yolu çok daha az düğüm genişleterek bulur.
 */
export const runAStar = (
    origin: string,
    destination: string,
    graph: Record<string, Record<string, number>> = TURKEY_HIGHWAY_GRAPH
): ShortestPathResult => {
    const t0 = nowMs();
    const originCoord = TURKEY_CITIES[origin];
    const destCoord = TURKEY_CITIES[destination];
    const directKm =
        originCoord && destCoord ? Math.round(haversineDistanceKm(originCoord, destCoord)) : 0;

    if (origin === destination && graph[origin]) {
        const coords = mapPathToCoordinates([origin]);
        return {
            algorithm: 'A*',
            distance: 0,
            estimatedMinutes: 0,
            path: [origin],
            coordinates: coords,
            visitedNodes: 1,
            visitedOrder: [origin],
            executionTimeMs: Number((nowMs() - t0).toFixed(3)),
            heuristicDirectKm: 0,
        };
    }

    if (!graph[origin] || !graph[destination]) {
        return {
            algorithm: 'A*',
            distance: 0,
            estimatedMinutes: 0,
            path: [],
            coordinates: [],
            visitedNodes: 0,
            visitedOrder: [],
            executionTimeMs: Number((nowMs() - t0).toFixed(3)),
            heuristicDirectKm: directKm,
        };
    }

    const heuristic = (city: string): number => {
        const node = TURKEY_CITIES[city];
        if (!node || !destCoord) return 0;
        return haversineDistanceKm(node, destCoord);
    };

    const gScore: Record<string, number> = {};
    const previous: Record<string, string | null> = {};
    const closedSet = new Set<string>();
    const visitedOrder: string[] = [];
    const pq = new MinPriorityQueue();

    for (const city of Object.keys(graph)) {
        gScore[city] = Infinity;
        previous[city] = null;
    }
    gScore[origin] = 0;
    pq.push(origin, heuristic(origin));

    while (pq.size > 0) {
        const current = pq.pop()!;
        if (closedSet.has(current.city)) continue;

        closedSet.add(current.city);
        visitedOrder.push(current.city);

        if (current.city === destination) break;

        const neighbors = graph[current.city] || {};
        for (const neighbor of Object.keys(neighbors)) {
            if (closedSet.has(neighbor)) continue;
            const tentativeG = gScore[current.city] + neighbors[neighbor];
            if (tentativeG < gScore[neighbor]) {
                gScore[neighbor] = tentativeG;
                previous[neighbor] = current.city;
                const fScore = tentativeG + heuristic(neighbor);
                pq.push(neighbor, fScore);
            }
        }
    }

    const path = reconstructPath(origin, destination, previous);
    const distance = path.length > 0 ? gScore[destination] : 0;

    return {
        algorithm: 'A*',
        distance,
        estimatedMinutes: estimateTravelMinutes(distance),
        path,
        coordinates: mapPathToCoordinates(path),
        visitedNodes: visitedOrder.length,
        visitedOrder,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
        heuristicDirectKm: directKm,
    };
};

/**
 * Aynı güzergâh üzerinde A* ve Dijkstra algoritmalarını çalıştırıp
 * düğüm tarama tasarrufunu (% arama uzayı daralması) karşılaştırır.
 */
export const compareRoutingAlgorithms = (
    origin: string,
    destination: string
): RoutingComparisonResult => {
    const dijkstra = runDijkstra(origin, destination);
    const aStar = runAStar(origin, destination);

    const nodesSaved = Math.max(0, dijkstra.visitedNodes - aStar.visitedNodes);
    const nodeReductionPercent =
        dijkstra.visitedNodes > 0
            ? Number(((nodesSaved / dijkstra.visitedNodes) * 100).toFixed(1))
            : 0;

    return {
        aStar,
        dijkstra,
        nodeReductionPercent,
        nodesSaved,
        isOptimalEqual: aStar.distance === dijkstra.distance,
    };
};
