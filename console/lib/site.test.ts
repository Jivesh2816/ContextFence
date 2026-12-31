import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FILES, PARTS } from "./architecture";
import { agentFindings, graphFindings } from "./findings";
import { isCurrentSection, source } from "./site";

const repo = path.join(import.meta.dirname, "..", "..");
const result = (name: string) => JSON.parse(readFileSync(path.join(repo, "benchmarks/results", name, "summary.json"), "utf8"));

it("links only to files that exist in the repository", () => {
  const files = [...Object.values(FILES), ...PARTS.flatMap((p) => p.files), "SECURITY.md", "LICENSE", "PROGRESS.md", "benchmarks/results/agent"];
  expect(files.filter((f) => !existsSync(path.join(repo, f)))).toEqual([]);
});

it("links to folders and files differently", () => {
  expect(source("LICENSE")).toMatch(/\/blob\/main\/LICENSE$/);
  expect(source("benchmarks/results/dense/")).toMatch(/\/tree\/main\/benchmarks\/results\/dense$/);
});

it("marks the console for its own pages, but not for the benchmarks", () => {
  expect(isCurrentSection("/artifacts/abc", "/console")).toBe(true);
  expect(isCurrentSection("/benchmark", "/console")).toBe(false);
  expect(isCurrentSection("/demo", "/console")).toBe(false);
});

describe("quoted measurements", () => {
  it("match the result files, including the unfavourable ones", () => {
    const dense = result("dense");
    const selective = dense.strategies.find((s: { id: string }) => s.id === "selective");
    expect(graphFindings(dense)).toMatchObject({ obsoleteAfter: selective.obsoleteRate, runs: selective.executionsPerUpdate, blocked: selective.blockedStale / selective.reads });
    const agent = result("agent");
    const after = agent.results.find((r: { scenario: string; strategy: string }) => r.scenario === "update_after_check" && r.strategy === "read_and_revalidate");
    expect(agentFindings(agent)?.after).toEqual({ obsolete: after.obsoleteAnswers, runs: after.runs });
  });

  it("are left out when a file is missing or incomplete", () => {
    expect(graphFindings(null)).toBeNull();
    expect(agentFindings(null)).toBeNull();
    expect(graphFindings({ ...result("sparse"), strategies: [] })).toBeNull();
    expect(agentFindings({ ...result("agent"), results: [] })).toBeNull();
  });
});
