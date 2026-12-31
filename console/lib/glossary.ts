/** Plain-language explanations of the terms used in the console. */
export const GLOSSARY = {
  source: "An original document, such as a policy. Everything else is made from sources.",
  version: "Counts the edits of a source. Every edit adds one.",
  artifact: "Something prepared from sources or other artifacts and saved for reuse, such as a summary or an answer.",
  revision: "One saved result of an artifact. It never changes. A rebuild creates a new revision with a new ID.",
  generation: "Counts how often a build of this artifact was requested. Only the newest requested build may be saved.",
  fresh: "Built from the version of every source that was current at the moment of the check.",
  stale: "Built from at least one source version that has been replaced since. The text is withheld.",
  manifest: "The full list of source versions behind a revision, including those it got through other artifacts.",
  lease: "A worker's temporary right to a job. It runs out unless the worker keeps renewing it, so a crashed worker cannot keep a job forever.",
  attempt: "How often a worker picked up this job. More than one means a retry, a wait for an input or a takeover.",
  superseded: "The job is no longer needed, because its source or the requested build moved on.",
  deadLetter: "The job failed for good and will not be tried again by itself.",
  guardedRead: "A read that compares all source versions before returning any text.",
  revalidation: "A check of the exact revisions an agent has already read, right before it answers.",
  dispatcher: "Turns a saved source change into rebuild jobs for the affected artifacts.",
  recipe: "How an artifact is made: extracting a field, filling a template or shortening a text.",
  trace: "A timed record of one request or job, kept by OpenTelemetry when tracing is switched on.",
  p95: "95 of 100 measured values were at or below this one.",
} as const;

export type TermId = keyof typeof GLOSSARY;
