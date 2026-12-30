import type { Graph } from "./types";

export const NODE = { width: 196, height: 58, gapX: 84, gapY: 22 };

export interface Placed { id: string; x: number; y: number }
export interface Layout { nodes: Map<string, Placed>; width: number; height: number }

/** Layers by longest path from a source, then a few averaging sweeps to untangle the edges. */
export function layoutGraph(graph: Pick<Graph, "edges"> & { sources: { id: string }[]; artifacts: { id: string }[] }): Layout {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  for (const { from, to } of graph.edges) {
    parents.set(to, [...(parents.get(to) ?? []), from]);
    children.set(from, [...(children.get(from) ?? []), to]);
  }
  const depth = new Map<string, number>(graph.sources.map((s) => [s.id, 0]));
  const depthOf = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    const value = 1 + Math.max(0, ...(parents.get(id) ?? []).map(depthOf));
    depth.set(id, value);
    return value;
  };
  const layers: string[][] = [];
  for (const { id } of [...graph.sources, ...graph.artifacts]) (layers[depthOf(id)] ??= []).push(id);

  const row = new Map<string, number>();
  const number = (layer: string[]) => layer.forEach((id, i) => row.set(id, i - (layer.length - 1) / 2));
  layers.forEach(number);
  const sweep = (layer: string[], neighbours: Map<string, string[]>) => {
    const target = (id: string) => {
      const near = neighbours.get(id) ?? [];
      return near.length ? near.reduce((sum, n) => sum + (row.get(n) ?? 0), 0) / near.length : (row.get(id) ?? 0);
    };
    const wanted = new Map(layer.map((id) => [id, target(id)]));
    layer.sort((a, b) => wanted.get(a)! - wanted.get(b)!);
    number(layer);
  };
  for (let i = 0; i < 4; i++) {
    layers.slice(1).forEach((layer) => sweep(layer, parents));
    layers.slice(0, -1).reverse().forEach((layer) => sweep(layer, children));
  }

  const tallest = Math.max(1, ...layers.map((l) => l.length));
  const height = tallest * (NODE.height + NODE.gapY) - NODE.gapY;
  const nodes = new Map<string, Placed>();
  layers.forEach((layer, column) => {
    const used = layer.length * (NODE.height + NODE.gapY) - NODE.gapY;
    layer.forEach((id, i) =>
      nodes.set(id, {
        id, x: column * (NODE.width + NODE.gapX), y: (height - used) / 2 + i * (NODE.height + NODE.gapY),
      }));
  });
  return { nodes, width: Math.max(1, layers.length) * (NODE.width + NODE.gapX) - NODE.gapX, height };
}

/** The node itself plus everything it depends on and everything that depends on it. */
export function relatedTo(id: string, edges: Graph["edges"]): Set<string> {
  const related = new Set([id]);
  const walk = (from: "from" | "to", to: "from" | "to") => {
    const queue = [id];
    for (let current = queue.pop(); current; current = queue.pop()) {
      for (const edge of edges) {
        if (edge[from] === current && !related.has(edge[to])) {
          related.add(edge[to]);
          queue.push(edge[to]);
        }
      }
    }
  };
  walk("from", "to");
  walk("to", "from");
  return related;
}
