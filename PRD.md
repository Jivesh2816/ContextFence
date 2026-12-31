# ContextFence — Product Requirements Document

**Version:** 1.2 · **Date:** 2026-12-30 · **Owner:** Jivesh Arora  
**Status:** Requirements as approved before implementation. P0 and FR-15/16/17 are implemented; see [PROGRESS.md](PROGRESS.md)  
**Companion:** [DESIGN.md](DESIGN.md)  
**Project type:** Open-source developer infrastructure  
**Target:** Complete the core MVP, prioritized agent integration, observability and release through sequential, acceptance-gated phases. No fixed development duration or calendar deadline; progress depends on implemented and verified outcomes.

**Revision 1.1:** Approved additions from the December 2026 AI industry review: MCP, pre-action context revalidation, OpenTelemetry, and optional Spring AI/Jev semantic change annotation. The P0 consistency contract is unchanged.

**Revision 1.2:** Replace calendar estimates with completion-based implementation phases and authorize continuous progress through the agreed local scope after each phase gate passes. No product or architecture scope change.

---

## 1. Executive summary

ContextFence is a source-version-aware consistency layer for AI applications. When a source document changes, it identifies derived AI artifacts that depend on it, blocks outdated results, and selectively rebuilds affected artifacts. It also prevents slow or retried background jobs from publishing results derived from superseded source versions.

**One-line pitch:** ContextFence is version-aware context reliability infrastructure for AI agents: it blocks outdated registered context, selectively refreshes affected artifacts, and lets an agent revalidate the exact context it used before returning a result or proposing an action.

**Tagline:** Keep AI agents grounded in current information.

The primary product is a reusable Java backend and developer API, not a chatbot. A small Python AI/agent integration and a web console demonstrate the engine. After the core is tested, a read-only MCP tool server and an agent-boundary revalidation demo show the integration in practice. Controlled benchmarks demonstrate correctness, performance and recovery.

### Why build this?

A retrieval system can update its source document store without updating every cached answer, generated summary, embedding or downstream workflow output at the same moment. Ordinary caching and asynchronous processing can amplify this problem. The difficult engineering is the interaction between dependency tracking, concurrent updates, durable processing and serving results—not simply calling an LLM.

AWS's September 2026 [AgentCore memory lifecycle guidance](https://aws.amazon.com/blogs/machine-learning/designing-lifecycle-policies-for-agentcore-memory/) describes obsolete agent context as an operational problem. ContextFence tackles a narrow, testable part of it: source-version consistency for registered artifacts rather than general-purpose memory consolidation.

## 2. Users and jobs to be done

| Persona | Job to be done |
|---|---|
| Applied AI engineer | Invalidate obsolete derived context after a knowledge-base update without rebuilding everything. |
| Backend/platform engineer | Safely retry jobs, diagnose stale results, and establish a measurable correctness contract. |
| Product/ops engineer in a regulated domain | See which version supported a result, and avoid confidently showing obsolete material. |
| Developer evaluating this project | Run a reproducible demo, inspect tests, understand architecture, and assess limitations. |

## 3. Demonstration and user journey

Use fictional documents only. The default demo is a healthcare administrative policy (not medical advice), plus a second commerce-return-policy example to establish transferability.

1. Start the stack locally with Docker Compose and seed an example workspace.
2. View two or more documents, each with an immutable current version. Example: a fictional clinic's referral intake hours and an administrative eligibility policy.
3. Run the initial build: a deterministic extraction artifact, a derived summary, and a user-facing answer artifact depend on source versions; an unrelated artifact depends on a different source.
4. Ask for or read the resulting answer. The API returns its provenance and a freshness status.
5. Start a deliberately delayed rebuild job pinned to version 1.
6. Update the source to version 2 while that job is in flight.
7. Before any asynchronous invalidation completes, eligible reads through the public API must not return the obsolete payload. They show a rebuilding/stale status instead.
8. Release the delayed worker. Its stale result is rejected, not published.
9. A new job captures version 2, rebuilds only affected descendants, and publishes a fresh artifact. Unaffected artifact revision IDs stay unchanged.
10. Inspect the dependency graph, event timeline, job history, rejection reason and benchmark results.

**Core hero demo (P0):** in under two minutes, show v1 → update → stale result blocked → old job rejected → v2 available. A deterministic, scripted processor must support this story without an AI API key.

**Agent extension demo (P1):** a simulated agent or optional real model obtains a FRESH fictional clinic policy through MCP and records the exact revision handle; pause the agent while it prepares an answer. Commit v2, then resume. A revalidation call must reject v1 even if the agent already has the old bytes and rebuild has not started. The client discards the proposed response, waits within a bounded budget for fresh context, then prepares a new result and revalidates it. If freshness cannot be established, it abstains. No real healthcare action is taken. Show the correlated trace for the guarded read, update, rejection, rebuild and successful retry. This demonstrates a cooperative integration, not a guarantee that arbitrary agents cannot bypass it.

## 4. Goals and non-goals

### Goals

- Maintain a clear, enforceable freshness guarantee for registered artifacts served through ContextFence.
- Track direct and transitive dependencies from source versions to derived artifact versions.
- Handle duplicate deliveries, delayed jobs, worker failure, concurrency and cache outages.
- Provide reproducible experiments versus simpler approaches.
- Offer a small, well-documented API, Python client/example, and useful web monitoring console.
- Demonstrate real backend engineering: Java/Spring Boot, SQL transactions, asynchronous workers, cache, automated integration tests, CI and deployability.
- Demonstrate a standardized MCP tool integration and a second freshness check for already-retrieved context (P1).
- Explain an end-to-end failure and recovery with portable OpenTelemetry traces (P1).

### Explicit non-goals for MVP

- No healthcare staffing, voice calling, reference screening, model routing or candidate evaluations.
- No medical decision-making, personal health records, real insurance determinations, or clinical integration. Examples are fictional.
- No claim of HIPAA, GDPR, SOC 2 or other certification; no physical erasure of old versions or model unlearning.
- No full agent framework, general-purpose workflow language, complete vector database, distributed database or replacement for Redis.
- No exactly-once external side effects, universal consistency across third-party systems, multi-region replication, Kubernetes or enterprise tenancy. Pre-action revalidation is a snapshot check, not a transactional guarantee covering external actions or the time after validation.
- No model-based override of source-version freshness, generation fences, dependency coverage or affected-artifact rebuilds. Semantic classification is advisory only.
- No unsolicited activity against live APIs. All test faults target local or explicitly authorized demo components.
- No paid API dependency for the default demo. A real LLM/embedding provider is optional; mock/deterministic processors are the default.
- No full-blown auth system, SaaS billing, mobile app or motion-heavy UI.

## 5. Scope and functional requirements

Priority levels: **P0** = required to call the core MVP complete; **P1** = post-MVP enhancements, with FR-15/16/17 the prioritized delivery target; **P2** = optional stretch. FR-13/14 are secondary P1 goals subject to time, budget and credentials. All work should be traceable to these IDs.

| ID | Priority | Requirement | Acceptance |
|---|---|---|---|
| FR-01 | P0 | Create logical sources and append immutable source revisions with monotonically increasing version numbers. | Update returns the committed version; optimistic expected-version conflict rejects a lost-update attempt. Prior versions remain inspectable in the demo. |
| FR-02 | P0 | Register artifact recipes in an acyclic directed graph, depending on one or more sources/other artifact recipes. | Missing dependencies, cycles, and cross-workspace references are rejected. MVP definitions are fixed after registration; changing a recipe requires a new definition. |
| FR-03 | P0 | Persist every artifact revision's direct input references plus its complete transitive source-version manifest. | A two-level derived artifact lists every expected leaf source and exact versions; missing/conflicting lineage cannot be published. |
| FR-04 | P0 | Commit source updates and a durable update event atomically. | On injected crash before commit, neither update nor event persists. After commit, the event remains deliverable on restart. |
| FR-05 | P0 | Dispatch invalidations and rebuild jobs only for affected descendants. | Updating source A changes A-dependent artifact revisions; B-only artifacts retain their versions. Duplicate event handling does not create duplicate logical jobs. |
| FR-06 | P0 | Execute jobs asynchronously with bounded concurrency, lease expiry, attempt fencing and retry. | Two workers do not publish the same logical build twice. Killing a worker after claim allows another to recover the job. |
| FR-07 | P0 | Pin immutable inputs before processing; reject publication if pinned source versions or job fence are stale. | Controlled v1 job finishes after source v2 update; v1 publication rejected with reason, not exposed as fresh. A job that has lost its lease cannot publish. |
| FR-08 | P0 | Serve payload only when the current artifact revision has complete lineage matching all current source versions; validate even if cache exists. | A read whose database validation begins after the update commits cannot return the outdated artifact. Stale/missing status returns no artifact payload. |
| FR-09 | P0 | Use Redis for immutable revision payload cache, not correctness authority. | Stale cache, Redis outage and cache loss do not allow outdated payloads; use PostgreSQL fallback or unavailable status. |
| FR-10 | P0 | Provide read-only state and event APIs, console and scripted race demo. | Operator can see current versions, job state, provenance, blocked reads, rejected publications and eventual recovery. |
| FR-11 | P0 | Include automated tests and controlled benchmark against TTL-only and full-rebuild baselines. | Tests are reproducible with a seed; report includes correctness, availability, latency and rebuild counts—not invented results. |
| FR-12 | P0 | Provide a lightweight Python client and documented API for third-party/AI applications. | Example imports the client, reads a fresh artifact, handles a stale response explicitly, and shows provenance. |
| FR-13 | P1 (secondary) | Deploy containerized demo or provide reproducible cloud deployment instructions. | Health checks and metrics visible; public deployment read-only by default, approved budget and access controls. |
| FR-14 | P1 (secondary) | Add one real provider integration (LLM summary or embeddings using user-supplied credentials). | Processor adapter can be swapped with deterministic processor; no secrets committed, failure explicit; no cost required for demo or CI. |
| FR-15 | P1 | Expose read-only MCP tools: get_fresh_context, check_context_version, get_data_provenance and revalidate_context. | A standard MCP client discovers and calls tools; FRESH payload only from guarded API; stale/missing/unavailable results contain no artifact payload; input schema and workspace access validated. No write, rebuild or fault controls exposed. |
| FR-16 | P1 | Revalidate the exact revision handles an agent used immediately before returning a response or proposing an action. | One authoritative database snapshot checks all submitted handles and manifests; a v1 response is discarded after a v2 commit, even before dispatch. Reject replaced, stale, unknown or unauthorized handles, and fail closed on DB failure. A retry obtains fresh context and recomputes; no silent substitution of v2 for a v1-derived response. |
| FR-17 | P1 | Instrument the API, worker and agent/MCP paths using OpenTelemetry, retaining existing metrics. | One recorded trace or linked trace chain shows source update, guarded read/revalidation, dispatch, processing, rejected publication and recovery; correlations include outcome/reason and relevant IDs, without payloads, prompts or credentials. Exporter outage cannot weaken freshness. |
| FR-18 | P2 | Optional Spring AI DecisionModel/Jev semantic-change annotation. | Compare previous/new fictional source text, return typed change label and model-estimated confidence; evaluate on labeled fixtures. Annotation failure or model disagreement never suppresses invalidation, changes deterministic decisions, or blocks an already committed source update. |
| FR-19 | P2 | Richer graph, alternative queue or vector-store adapter only if justified by measured need. | No scope expansion before prioritized P1 gates; all additions preserve the core contract. |

### Freshness semantics (product contract)

- **FRESH:** a validated current artifact revision is backed by the complete current source-version manifest at the authoritative PostgreSQL validation snapshot. Payload may be returned.
- **STALE:** a stored revision exists but at least one pinned source has advanced; payload is withheld.
- **MISSING:** no active revision has yet been published.
- **REBUILDING:** stale/missing with work queued or running. This is a UI/response detail, not a weaker freshness class.
- **UNAVAILABLE:** the service cannot perform authoritative validation. No fallback to an unverified cached answer.

The guarantee is source-version freshness, not factual correctness, medical accuracy or proof that an LLM obeyed its input. An overlapping read may legitimately reflect the database snapshot before an update commits. A client that bypasses ContextFence or independently caches a returned payload is outside the guarantee.

**Pre-action revalidation (P1):** a successful revalidation establishes that all originally submitted revision handles are still active and their complete manifests match current sources at a single PostgreSQL validation snapshot. A valid result is not a permit for an external side effect, proof of semantic correctness, or guarantee of freshness after the snapshot. The compliant demo client discards its prepared output on rejection and recomputes from new context; it cannot just swap revision IDs. Revalidation is read-only and returns metadata/status, never old artifact payloads. The same-source-manifest but replaced artifact case is conservatively rejected.

## 6. UX and product surfaces

### Developer workflow

- README quickstart with prerequisites, compose commands, seed/demo commands and a minimal curl/Python example.
- OpenAPI documented REST surface. API responses include stable state codes, revision/version lineage, and useful errors.
- One command runs the deterministic race demonstration and prints actual results.
- One command runs the benchmark and produces JSON plus CSV and a Markdown summary.
- P1: One command runs the MCP/agent revalidation scenario without a paid model, and opens or exports a correlated OpenTelemetry trace. Document how to attach a local MCP client; do not assume a proprietary client is required.

### Console screens

1. **Overview:** source count, fresh/stale/missing artifacts, queue depth, blocked reads, rejected publications, p95 safe-read latency. Label live or benchmark data clearly.
2. **Dependency view:** select a source or artifact; see directed connections, exact version labels and current freshness. Show transitive dependencies without a complicated graph editor.
3. **Artifact details:** current revision, source-version manifest, generation, status, reason and last build. Show payload only when validated fresh.
4. **Jobs and timeline:** job attempts, lease/retry state, event timestamps, source updates and rejected stale work. Filter by source/artifact/job ID.
5. **Benchmark:** baseline comparison based only on actual output; include run configuration, completed measurements and missing/failed measurements.
6. **Agent reliability (P1):** extend the existing timeline with a guarded context retrieval, pinned revision handle, failed pre-action revalidation, discard/retry and new validated result. Show trace IDs/link or local trace viewer and outcomes; never imply continuous freshness or display rejected artifact payload. No additional complex dashboard is required.

Demo controls (seed, update, pause/release worker) are local or protected by demo admin credentials. Public deployment must be read-only by default. Avoid decorative UI; prioritize the engineering story.

## 7. Non-functional requirements

- **Correctness first:** no stale payload served by the guarded API for tested post-update reads. No success claim without passing tests.
- **Durability:** persisted source revisions and jobs recover after process restart; retry is at least once with idempotent database publication.
- **Performance:** selectively invalidate dependent artifacts; cache immutable payloads; bounded worker and request concurrency.
- **Observability:** structured logs and counters for events, jobs, retries, stale-publication rejection, stale-read blocking, queue age, cache hits/misses/failures and latency. P1 adds OpenTelemetry trace/span correlation and revalidation outcomes; redact sensitive content, and make export best-effort and bounded.
- **Maintainability:** small cohesive modules, explicit boundaries, migrations, typed DTOs, deterministic test fixtures and documented invariants.
- **Security:** local-first, explicit write authorization for any exposed environment, parameterized SQL, bounded inputs, secret redaction, no real personal data, no provider key in the browser.
- **Cost:** local stack and deterministic processor run without paid APIs. Actual AWS cost depends on deployment; set budget alerts and tear down idle resources.

## 8. Evaluation plan and success criteria

Compare three strategies with equivalent workload and processor: TTL-only cache, whole-corpus safe rebuild, and ContextFence selective rebuild. Treat these as experimental baselines, not proxies for all existing systems.

| Measure | Definition | Target / interpretation |
|---|---|---|
| Stale payload rate | Obsolete returned payloads / eligible read requests | 0 in guarded deterministic tests; report numerator and denominator. |
| Fresh availability | Fresh payload responses / all reads | Report separately from safety; blocked responses are not successes. |
| Stale job rejection | Superseded attempts prevented from publishing / deliberately superseded attempts | All scheduled race tests; verify DB state, not just a log. |
| Rebuild amplification | Artifact processor executions per source update | Selective rebuild should reduce unnecessary work on sparse-dependency workloads; report measured ratio. |
| Recovery latency | Update commit to affected artifacts becoming fresh | p50/p95 and failure-case results. |
| Read latency | End-to-end guarded read duration | p50/p95/p99, with cache hit/miss and database-only cases. No fabricated SLA. |
| Worker throughput | Successful publications per second | Report workload/worker count; separate stale/retry attempts. |
| Durability | Jobs recovered after injected failures; duplicate published revisions | Verify zero duplicate logical publications in the test scenarios. |
| Test coverage | Passed deterministic invariants, concurrency and integration cases | Every P0 acceptance test passes in clean CI. |

Benchmark settings: fixed seed, reproducible dependency graph, documented hardware, identical worker count and compute delay, repeated runs, warmup, explicit event/race schedules and raw output. No production-scale or security guarantee inferred from a laptop benchmark.

**Agent extension evaluation (FR-15/16/17):** compare the same cooperative deterministic agent workflow with a guarded initial read alone vs. guarded initial read plus pre-action revalidation. Schedule update-before-revalidation, no-update, multiple-context dependency change, replaced revision with unchanged source versions, and unavailable DB cases. Record obsolete proposed responses detected/discarded, retry/recovery count, abstentions, valid result count and added revalidation latency; count any allowed overlapping snapshots separately. No claim of protection for external actions after validation. Verify MCP cannot serve stale bytes and OTel export failures leave the safety behavior unchanged.

**Optional model evaluation (FR-18):** use a small labeled synthetic set of formatting-only, factual, contradiction and other substantive source changes; evaluate class-level precision/recall, estimated confidence calibration if sufficient samples, and latency/cost. Compare simple text diff/heuristic baseline and optional decision model; report actual sample sizes and missed cases. No model output is used to skip the deterministic rebuild or guard.

## 9. Delivery phases and acceptance gates

Development is outcome-based, not time-based. Phases are sequential dependency gates, not calendar segments or separate sessions. Several phases may be completed in one session; move immediately into the next phase once its prerequisites, current acceptance criteria, regression tests and progress record are satisfied. Do not wait for a date or routine approval. Do not skip a gate or mark an untested feature complete.

| Phase | Focus | Requirements / exit criteria |
|---|---|---|
| Phase 1 — Foundation | Repo setup, Postgres schema, API, deterministic processor | FR-01/02 foundations: migrations, source creation/update, version conflict, immutable graph/closure and minimal artifact build tested. |
| Phase 2 — Consistency engine | Dependency manifests, guarded publication/read, durable outbox/jobs | FR-03/04/05/07/08: complete transitive lineage, atomic update/event, targeted rebuild and held stale read/publication guard tested. |
| Phase 3 — Reliability under concurrency | Version fences, leases/retries, concurrent workers, Redis | FR-06/07/09: late-worker rejection, duplicate events, retry/crash recovery, stale-cache and outage tests pass. |
| Phase 4 — Developer experience and demo | Python SDK, console and scripted race demo | FR-10/12: reproducible CLI and SDK flow, UI shows real API state, local demo blocks stale result. |
| Phase 5 — Core verification and delivery | Benchmark, CI, documentation, Docker and deployment instructions | FR-11 and P0 regression: real measured benchmark, reproducible commands, passing required P0 acceptance suite, documented limits and recorded core demo. Core MVP complete. |
| Phase 6 — Agent context reliability | P1 exact-context revalidation + read-only MCP | FR-15/16: real protocol-level MCP tests and deterministic agent scenario reject obsolete prepared response, then recompute or abstain; P0 regression passes. |
| Phase 7 — Observability and agent evaluation | P1 OpenTelemetry tracing and controlled agent eval | FR-17: correlated trace evidence, measured revalidation evaluation, exporter-failure regression test and P0/P1 regression passes. Enhanced release. |
| Phase 8 — Release and optional extensions | Local release, secondary P1 cloud/provider and optional P2 experiments | README, demo recording/script and documentation reflect verified results. FR-13/14/18/19 are optional; local instructions or an explicit deferment are acceptable as specified. Deploy/spend only with authorization; no untested feature or metric claimed. |

Prioritize the complete, correct P0 engine; then FR-15/16/17. Keep paid hosting, real provider and Jev secondary or optional. If a prerequisite is unavailable, try an approved local alternative, record the blocker and continue safe non-dependent work where useful; do not pass the blocked gate until verified. No calendar estimates and no shortcuts in correctness testing.

## 10. Definition of done

- All P0 requirements and acceptance scenarios implemented and tested.
- Enhanced target: FR-15/16/17 implemented and tested, with real MCP calls, a deterministic revalidation demo and correlated tracing evidence. Label any deferred P1/P2 feature honestly; the core MVP may be complete without the extension.
- A clean checkout can start the system, seed data, execute the race demo and benchmark using documented commands.
- Tests run against real PostgreSQL (and real Redis for cache integration tests) with deterministic failure/race orchestration—not sleeps alone.
- README includes architecture diagram, user workflow, consistency boundaries, API example, prior art and measured benchmark report.
- UI does not simulate fake live metrics, results, or demo functionality.
- Source code reviewed; the documentation explains lock ordering, dependency closure, outbox, leases, idempotency, cache trade-offs, failure modes, read vs. revalidation snapshot guarantees, model judgments vs. deterministic rules, and traces vs. authoritative state.
- No invented results. Report metrics only after experiments run.
- Keep a public repository with an appropriate license (MIT), and a short demo video or GIF after the MVP works.

## 11. Positioning and risks

| Risk | Mitigation |
|---|---|
| Project mistaken for generic RAG chatbot | Make the backend consistency API, race demo and benchmark the centerpiece; no chat-first interface. |
| Scope explosion or framework collecting | Java core, PostgreSQL queue and Redis first; add narrow MCP adapter and OTel after P0, no new agent framework or Kafka/Kubernetes until measured need. |
| Agent ignores result or external state changes after check | Demonstrate a cooperative client that discards old output; document snapshot boundary, fail closed, do not claim arbitrary external action atomicity. |
| Decision model wrong, expensive or unavailable | Advisory-only P2 feature; evaluate calibration, cost and errors on fixtures. No model controls freshness or mandatory rebuild coverage. |
| Existing similar products | Acknowledge incremental indexing and cache invalidation prior art. Differentiate with transitive artifact lineage, guarded publication/read and repeatable adversarial tests. |
| AI-generated code hides correctness bugs | Implement in acceptance-gated phases; review migrations/transactions; run contract and race tests before adding UI. |
| Excessive blocking | Measure safe-read availability, recovery latency, and DB validation overhead; do not hide availability trade-offs. |
| Sensitive healthcare data | Fictional administrative examples only; public demo read-only. |
| Public deployment cost | Local first; bounded cloud deployment after tests with budget controls. |

### Prior art and positioning

The concepts of cache invalidation, data lineage, incremental indexing and durable work queues are established. For example, [AWS Labs incremental knowledge-base indexing](https://github.com/awslabs/unified-kg-rag-on-aws/blob/main/docs/design/incremental.md) performs incremental updates. ContextFence is an original implementation with a deliberately narrow, testable contract across registered derived artifacts. [Graphiti](https://github.com/getzep/graphiti) also builds temporal context graphs with evolving facts and provenance. ContextFence differs in its chosen product boundary: deterministic transactional source-version checks, selective asynchronous rebuild, fenced publication, and cooperative exact-context revalidation. It is not a claim of first invention, novelty patent or production readiness.

**Industry reading (December 2026 review):** [AWS AgentCore memory lifecycle](https://aws.amazon.com/blogs/machine-learning/designing-lifecycle-policies-for-agentcore-memory/), [Anthropic context engineering](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents), [Google scaling agent systems](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/), [MCP](https://modelcontextprotocol.io/), [OpenTelemetry GenAI observability](https://opentelemetry.io/blog/2026/genai-observability/), [Spring AI DecisionModel API](https://spring.io/blog/2026/11/26/spring-ai-decision-models-guardrails-judges/), [TypeSafe AI](https://typesafe.ai/). These motivate feature choices; they do not claim that our implementation is equivalent to commercial products.
