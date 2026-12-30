import { describe, expect, it } from "vitest";
import { layoutGraph, NODE, relatedTo } from "./graph-layout";

const ids = (...names: string[]) => names.map((id) => ({ id }));
const edge = (from: string, to: string) => ({ from, to, kind: "ARTIFACT" as const, outdated: false });
const graph = {
  sources: ids("a", "b", "c"),
  artifacts: ids("extract", "summary", "answer", "other"),
  edges: [edge("a", "extract"), edge("extract", "summary"), edge("b", "summary"), edge("summary", "answer"), edge("c", "other")],
};

describe("layoutGraph", () => {
  it("places every node right of all its inputs", () => {
    const { nodes } = layoutGraph(graph);
    expect(nodes.size).toBe(7);
    for (const { from, to } of graph.edges) expect(nodes.get(to)!.x).toBeGreaterThan(nodes.get(from)!.x);
  });

  it("never overlaps nodes", () => {
    const placed = [...layoutGraph(graph).nodes.values()];
    for (const a of placed) for (const b of placed) {
      if (a.id !== b.id && a.x === b.x) expect(Math.abs(a.y - b.y)).toBeGreaterThanOrEqual(NODE.height);
    }
  });

  it("handles an empty workspace", () => {
    expect(layoutGraph({ sources: [], artifacts: [], edges: [] }).nodes.size).toBe(0);
  });
});

describe("relatedTo", () => {
  it("follows ancestors and descendants but not siblings", () => {
    expect([...relatedTo("summary", graph.edges)].sort()).toEqual(["a", "answer", "b", "extract", "summary"]);
    expect([...relatedTo("a", graph.edges)].sort()).toEqual(["a", "answer", "extract", "summary"]);
  });
});
