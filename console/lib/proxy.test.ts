import { describe, expect, it } from "vitest";
import { isReadablePath } from "./proxy";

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
