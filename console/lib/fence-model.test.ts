import { expect, it } from "vitest";
import { INITIAL, step, type FenceAction } from "./fence-model";

const after = (...actions: FenceAction[]) => actions.reduce(step, INITIAL);

it("publishes when nothing moved", () => {
  expect(after("claim", "publish")).toMatchObject({ revision: 2, worker: null, last: { tone: "good" } });
});

it.each([
  ["STALE_INPUT", ["claim", "edit", "publish"]],
  ["STALE_GENERATION", ["claim", "request", "publish"]],
  ["LEASE_LOST", ["claim", "claim", "publish"]],
  // Same order as in PublicationService: lease, then generation, then versions.
  ["LEASE_LOST", ["claim", "edit", "request", "claim", "publish"]],
  ["STALE_GENERATION", ["claim", "edit", "request", "publish"]],
] as [string, FenceAction[]][])("refuses with %s after %j", (reason, actions) => {
  const state = after(...actions);
  expect(state.last.text).toContain(reason);
  expect(state.revision).toBe(1);
});
