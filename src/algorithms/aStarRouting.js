"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.compareRoutingAlgorithms = exports.runAStar = exports.runDijkstra = void 0;
const geoGraph_1 = require("./geoGraph");
class MinPriorityQueue {
    heap = [];
    get size() {
        return this.heap.length;
    }
    push(city, priority) {
        this.heap.push({ city, priority });
        this.bubbleUp(this.heap.length - 1);
    }
    pop() {
        if (this.heap.length === 0)
            return undefined;
        const top = this.heap[0];
        const last = this.heap.pop();
        if (this.heap.length > 0) {
            this.heap[0] = last;
            this.sinkDown(0);
        }
        return top;
    }
    bubbleUp(idx) {
        while (idx > 0) {
            const parent = (idx - 1) >> 1;
            if (this.heap[parent].priority <= this.heap[idx].priority)
                break;
            [this.heap[parent], this.heap[idx]] = [this.heap[idx], this.heap[parent]];
            idx = parent;
        }
    }
    sinkDown(idx) {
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
            if (smallest === idx)
                break;
            [this.heap[smallest], this.heap[idx]] = [this.heap[idx], this.heap[smallest]];
            idx = smallest;
        }
    }
}
const nowMs = () => {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
        return performance.now();
    }
    return Date.now();
};
const reconstructPath = (origin, destination, previous) => {
    const path = [];
    let current = destination;
    while (current !== null) {
        path.unshift(current);
        current = previous[current] ?? null;
    }
    if (path[0] !== origin)
        return [];
    return path;
};
const mapPathToCoordinates = (path) => path
    .map((city) => (0, geoGraph_1.getCityCoordinates)(city))
    .filter((coord) => coord !== null);
/**
 * Klasik Dijkstra En Kısa Yol Algoritması — O((V + E) log V)
 * Hedef yönelimi olmadığı için f(n) = g(n) ile tüm yönlere eşit yayılır.
 */
const runDijkstra = (origin, destination, graph = geoGraph_1.TURKEY_HIGHWAY_GRAPH) => {
    const t0 = nowMs();
    const originCoord = geoGraph_1.TURKEY_CITIES[origin];
    const destCoord = geoGraph_1.TURKEY_CITIES[destination];
    const directKm = originCoord && destCoord ? Math.round((0, geoGraph_1.haversineDistanceKm)(originCoord, destCoord)) : 0;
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
    const gScore = {};
    const previous = {};
    const closedSet = new Set();
    const visitedOrder = [];
    const pq = new MinPriorityQueue();
    for (const city of Object.keys(graph)) {
        gScore[city] = Infinity;
        previous[city] = null;
    }
    gScore[origin] = 0;
    pq.push(origin, 0);
    while (pq.size > 0) {
        const current = pq.pop();
        if (closedSet.has(current.city))
            continue;
        closedSet.add(current.city);
        visitedOrder.push(current.city);
        if (current.city === destination)
            break;
        const neighbors = graph[current.city] || {};
        for (const neighbor of Object.keys(neighbors)) {
            if (closedSet.has(neighbor))
                continue;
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
        estimatedMinutes: (0, geoGraph_1.estimateTravelMinutes)(distance),
        path,
        coordinates: mapPathToCoordinates(path),
        visitedNodes: visitedOrder.length,
        visitedOrder,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
        heuristicDirectKm: directKm,
    };
};
exports.runDijkstra = runDijkstra;
/**
 * Haversine Sezgiselli A* (A-Star) Algoritması — f(n) = g(n) + h_Haversine(n, goal)
 * Sezgisel fonksiyon admissible (h(n) <= gerçek yol) ve consistent olduğu için
 * optimal en kısa yolu çok daha az düğüm genişleterek bulur.
 */
const runAStar = (origin, destination, graph = geoGraph_1.TURKEY_HIGHWAY_GRAPH) => {
    const t0 = nowMs();
    const originCoord = geoGraph_1.TURKEY_CITIES[origin];
    const destCoord = geoGraph_1.TURKEY_CITIES[destination];
    const directKm = originCoord && destCoord ? Math.round((0, geoGraph_1.haversineDistanceKm)(originCoord, destCoord)) : 0;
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
    const heuristic = (city) => {
        const node = geoGraph_1.TURKEY_CITIES[city];
        if (!node || !destCoord)
            return 0;
        return (0, geoGraph_1.haversineDistanceKm)(node, destCoord);
    };
    const gScore = {};
    const previous = {};
    const closedSet = new Set();
    const visitedOrder = [];
    const pq = new MinPriorityQueue();
    for (const city of Object.keys(graph)) {
        gScore[city] = Infinity;
        previous[city] = null;
    }
    gScore[origin] = 0;
    pq.push(origin, heuristic(origin));
    while (pq.size > 0) {
        const current = pq.pop();
        if (closedSet.has(current.city))
            continue;
        closedSet.add(current.city);
        visitedOrder.push(current.city);
        if (current.city === destination)
            break;
        const neighbors = graph[current.city] || {};
        for (const neighbor of Object.keys(neighbors)) {
            if (closedSet.has(neighbor))
                continue;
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
        estimatedMinutes: (0, geoGraph_1.estimateTravelMinutes)(distance),
        path,
        coordinates: mapPathToCoordinates(path),
        visitedNodes: visitedOrder.length,
        visitedOrder,
        executionTimeMs: Number((nowMs() - t0).toFixed(3)),
        heuristicDirectKm: directKm,
    };
};
exports.runAStar = runAStar;
/**
 * Aynı güzergâh üzerinde A* ve Dijkstra algoritmalarını çalıştırıp
 * düğüm tarama tasarrufunu (% arama uzayı daralması) karşılaştırır.
 */
const compareRoutingAlgorithms = (origin, destination) => {
    const dijkstra = (0, exports.runDijkstra)(origin, destination);
    const aStar = (0, exports.runAStar)(origin, destination);
    const nodesSaved = Math.max(0, dijkstra.visitedNodes - aStar.visitedNodes);
    const nodeReductionPercent = dijkstra.visitedNodes > 0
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
exports.compareRoutingAlgorithms = compareRoutingAlgorithms;
