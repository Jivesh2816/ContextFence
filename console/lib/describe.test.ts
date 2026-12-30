import { expect, it } from "vitest";
import { describeEvent } from "./describe";
import type { TimelineEvent } from "./types";

const event = (type: string, metadata = {}): TimelineEvent => ({
  id: "1", seq: 1, type, subject: "hours", sourceId: null, artifactId: null, jobId: null, metadata, createdAt: "",
});

it("explains a fenced-off publication", () => {
  const { text, tone } = describeEvent(event("PUBLICATION_REJECTED", { reason: "STALE_INPUT" }));
  expect(text).toBe("Late result for hours rejected: a source changed after its inputs were pinned");
  expect(tone).toBe("critical");
});

it("keeps unknown event types visible", () => {
  expect(describeEvent(event("SOMETHING_NEW")).text).toBe("SOMETHING_NEW hours");
});
