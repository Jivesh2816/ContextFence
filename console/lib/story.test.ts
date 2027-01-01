import { describe, expect, it } from "vitest";
import { ACTIONS, closingTime, explain, type Outcome, type StepResult } from "./live-demo";
import { liveScene, STORY } from "./story";

const artifacts = (status: "FRESH" | "STALE", generation = 1) => [
  ...["opening-hours", "patient-summary", "clinic-answer"].map((slug) => ({ slug, status, generation, rebuilding: false })),
  { slug: "store-answer", status: "FRESH" as const, generation: 1, rebuilding: false },
];
const result = (outcome: Outcome, state: StepResult["artifacts"]): StepResult => ({ workspace: "w", outcome, artifacts: state, calls: [] });
const versions = (version: number) => [{ slug: "clinic-policy", version }];
const seed = result({ action: "seed", read: { http: 200, status: "FRESH", text: "Open 9 AM to 8 PM, Monday to Friday.", sourceVersions: versions(1) } }, artifacts("FRESH"));
const hold = result({ action: "hold", gate: "HOLDING", generation: 2, holdSeconds: 60 }, artifacts("FRESH"));
const update = result({ action: "update", from: 1, to: 2 }, artifacts("STALE"));
const read = result({ action: "read", read: { http: 409, status: "STALE", mismatches: [{ slug: "clinic-policy", pinned: 1, current: 2 }] } }, artifacts("STALE"));

it("tells the same story in the illustration and on the live system", () => {
  expect(STORY.map((s) => s.id)).toEqual(ACTIONS.map((a) => a.id));
});

describe("liveScene", () => {
  it("starts empty instead of showing the illustration", () => {
    const scene = liveScene([]);
    expect(scene.policy.version).toBeNull();
    expect(scene.answer).toEqual({ state: "unknown", text: "Not created yet" });
  });

  it("shows a text only where a read returned one", () => {
    expect(liveScene([seed]).answer.text).toBe("Closes 8 PM");
    expect(liveScene([seed]).hours.text).toBe("Build 1");
  });

  it("closes the fence and hides the text once the source has moved on", () => {
    const scene = liveScene([seed, hold, update, read]);
    expect(scene).toMatchObject({ fence: "closed", policy: { version: 2 }, answer: { state: "blocked", text: "Text withheld" }, storeAnswer: { state: "current" } });
    expect(JSON.stringify([scene.hours, scene.summary, scene.answer, scene.app])).not.toContain("8 PM");
  });

  it("does not claim a refusal when the backend published the result", () => {
    const published = result({ action: "release", verdict: "PUBLISHED", generation: 2 }, artifacts("FRESH", 2));
    expect(liveScene([seed, hold, update, read, published]).worker.state).toBe("done");
  });

  it("marks only rebuilt pieces as rebuilt", () => {
    const now = [...artifacts("FRESH", 3).slice(0, 3), artifacts("FRESH")[3]!];
    const scene = liveScene([seed, hold, update, result({
      action: "resume", scheduled: 3, rebuilt: ["clinic-answer"], untouched: ["store-answer"],
      read: { http: 200, status: "FRESH", text: "Open 9 AM to 9 PM.", sourceVersions: versions(2) },
    }, now)]);
    expect(scene).toMatchObject({ fence: "open", answer: { state: "rebuilt", text: "Closes 9 PM" }, storeAnswer: { state: "current" } });
  });
});

describe("explain", () => {
  it("quotes the reported versions of a blocked read", () => {
    expect(explain(read.outcome).text).toBe("Blocked with status 409. Built from version 1 of clinic-policy, current is 2. No text was returned.");
  });

  it("says so when the backend did not do what the story expects", () => {
    const surprises: Outcome[] = [
      { action: "seed", read: { http: 202, status: "MISSING" } },
      { action: "read", read: { http: 200, status: "FRESH", text: "Open 9 AM to 8 PM." } },
      { action: "release", verdict: "PUBLISHED", generation: 2 },
      { action: "release", verdict: "NONE", generation: 2 },
      { action: "resume", scheduled: null, rebuilt: [], untouched: [], read: { http: 409, status: "STALE" } },
      { action: "recheck", old: { http: 200, status: "VALID" }, read: { http: 200, status: "FRESH" }, now: null },
    ];
    for (const surprise of surprises) expect(explain(surprise)).toMatchObject({ expected: false, tone: "critical" });
  });
});

it("finds the closing time only in a range", () => {
  expect(closingTime("9 AM to 9 PM, Monday to Friday")).toBe("9 PM");
  expect(closingTime("Closed today")).toBeNull();
  expect(closingTime(undefined)).toBeNull();
});
