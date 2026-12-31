import { describe, expect, it } from "vitest";
import { isLoopbackHost, isReadablePath } from "./proxy";

const ws = "11111111-2222-3333-4444-555555555555";

describe("isReadablePath", () => {
  it("allows the read-only console routes", () => {
    for (const path of ["workspaces", `workspaces/${ws}/graph`, `workspaces/${ws}/artifacts/${ws}/lineage`]) {
      expect(isReadablePath(path)).toBe(true);
    }
  });

  it("rejects everything else", () => {
    for (const path of [
      "", "../actuator/prometheus", "workspaces/x/graph", `workspaces/${ws}/artifacts/${ws}/rebuild`,
      `workspaces/${ws}/graph/../../../demo`, `workspaces/${ws}/graph?x`, `workspaces/${ws}/graph\n`,
    ]) {
      expect(isReadablePath(path)).toBe(false);
    }
  });
});

describe("isLoopbackHost", () => {
  it("accepts only names of this machine", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "localhost"]) expect(isLoopbackHost(host)).toBe(true);
    for (const host of [null, "", "attacker.example:3000", "localhost.attacker.example", "127.0.0.1.attacker.example:3000"]) {
      expect(isLoopbackHost(host)).toBe(false);
    }
  });
});
