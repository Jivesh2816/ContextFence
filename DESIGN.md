# ContextFence — Technical Design

**Version:** 1.2 · **Date:** 2026-12-30 · **Owner:** Jivesh Arora  
**Status:** Design as approved before implementation, kept as the contract. For what is built and verified, see [PROGRESS.md](PROGRESS.md)  
**Companion:** [PRD.md](PRD.md)

This document is the implementation contract. Implement P0 incrementally, then FR-15/16/17 as the prioritized post-MVP extension. FR-13/14 are secondary P1; FR-18/19 are optional P2. Do not substitute a chatbot, generic vector search, or a model-routing product for the consistency engine. Revision 1.1 adds exact-context revalidation, a read-only MCP adapter, OpenTelemetry, and an optional advisory Spring AI/Jev experiment; the original core invariants and P0 acceptance criteria remain intact. Revision 1.2 removes all calendar estimates, uses acceptance-gated phases, and permits automatic transitions within the approved local scope.

## 1. Architecture and decisions

ContextFence controls publication and serving of registered, derived AI artifacts. Its central invariant is that a returned FRESH artifact has the complete current source-version manifest at the authoritative database validation snapshot, and a worker cannot publish an obsolete result after a newer source revision commits.

| Component | Choice | Rationale |
|---|---|---|
| Core API and workers | Java 21, Spring Boot, Maven wrapper | Typed backend, concurrency, transactions, production-style integration tests. Pin a supported compatible Spring Boot release. |
| Persistence | PostgreSQL, Flyway, Spring JDBC/JdbcClient | One transactional authority; SQL and locking are explicit and reviewable. |
| Durable queue | PostgreSQL outbox + jobs tables | One transaction boundary, crash recovery, no extra broker complexity. |
| Cache | Redis | Immutable revision payloads only; never decides freshness. |
| Processor | Java deterministic processor with interface | Reproducible and free default demo; actual provider adapter is P1. |
| Developer integration | Python package + example | Small typed HTTP client; AI applications can explicitly handle stale results. |
| MCP adapter (P1) | Official Python MCP SDK, thin adapter over existing Python HTTP client | Standard read-only agent tooling; keep all domain logic and authority in Java/PostgreSQL. Local stdio first, no new public server. |
| Exact-context revalidation (P1) | Same Java API, batch SQL read guard and immutable revision handles | A second authoritative check of original context before cooperative agent output; not an action authorization. |
| Console | Next.js, TypeScript, React | Technical monitoring and scripted demonstration; no business logic in frontend. |
| Testing | JUnit 5, Spring Boot integration tests, Testcontainers, pytest | Real DB/cache, explicit race orchestration and Python client contracts. |
| Observability | P0 Micrometer/Actuator and structured logs; P1 OpenTelemetry Java/Python tracing via OTLP; optional local trace viewer | Correlate a full request and async job lifecycle without making telemetry a correctness dependency. |
| Advisory decisions (P2) | Spring AI DecisionModel (2.1 API family reviewed Dec 2026), compatible Jev or local provider adapter | Typed semantic-change judgments; no model can change freshness or required rebuild coverage. Verify version compatibility before adding. |
| Delivery | Docker Compose, GitHub Actions; AWS deployment P1 | Reproducible local demo first. |

Do not add Kafka, Kubernetes, a vector DB, a separate agent framework, or a microservice per feature in P0. Use one codebase and independent API and worker runtime processes. No remote processor calls or Redis writes inside a database correctness transaction.

```mermaid
flowchart LR
    SDK[Python client / AI application] --> API[Spring Boot API]
    UI[Next.js operator console] --> API
    API --> PG[(PostgreSQL authority)]
    API <--> R[(Redis immutable payload cache)]
    W[Worker process: dispatcher + executor] --> PG
    W --> P[Deterministic processor]
    P --> W
    W -. optional cache fill after commit .-> R
    PG --- O[Outbox, jobs, source revisions, lineage]
    Agent[P1 cooperative agent] --> MCP[P1 local read-only MCP server]
    MCP --> SDK
    API -. P1 OTLP telemetry .-> T[P1 local trace viewer]
    W -. P1 OTLP telemetry .-> T
    MCP -. P1 OTLP telemetry .-> T
```

### Runtime boundaries

- API: validates input; writes source/recipe changes; reads artifact state and validated payload; serves job/metrics views.
- Dispatcher: polls durable source-change events, expands affected graph closure, creates new desired generations and jobs, atomically marks events processed.
- Executor: claims jobs, captures immutable input snapshot, processes outside transactions, attempts guarded publication.
- PostgreSQL: authoritative source pointers, manifests, generation/fence checks, queue and audit.
- Redis: optional performance optimization; bounded timeouts, cache miss and failure are normal.
- Processor: pure for the default fixture; accepts pinned input bytes and recipe config, never independently reads mutable source data.
- P1 MCP adapter: protocol/schema translation and scoped HTTP calls only. No direct DB access, no generation logic, no mutation tools.
- P1 cooperative agent harness: retains exact context revision handles, discards generated output on rejection, retries or abstains within bounded budget. Can use deterministic response processor without a paid model.
- P1 OTel exporter: asynchronous, bounded, best effort; audit tables and DB remain authoritative.
- P2 decision model: separate optional post-commit annotation path; no required queue routing or publication decision depends on it.

Run both API and worker from the same build artifact with different Spring profiles/entrypoints. Worker threads have bounded pool and connection usage. Start with one dispatcher and two executor threads; test multiple worker processes. All values configurable.

## 2. Domain and invariants

A source is a logical input with immutable revisions. An artifact definition is a fixed recipe; an artifact revision is an immutable produced output. A job is a logical attempt to build one artifact definition at a desired generation. A lease attempt is a single worker's ownership of a job, not a separate artifact generation.

Each definition has direct source and/or artifact dependencies. Directions are input -> dependent. Registration can reference already registered inputs only, so graph is acyclic by construction; reject self, missing, cross-workspace and empty-input definitions. If a future batch registration API is added, validate the entire graph topologically before commit. Recipes are immutable in MVP. Compute and persist its exact transitive set of distinct leaf source IDs on creation; reject empty closure. Source deletion and in-place graph edits are out of scope.

Example:

```mermaid
flowchart LR
    S1["Clinic intake hours (source A)"] --> E["Extract hours"]
    S2["Administrative eligibility (source B)"] --> S["Policy summary"]
    E --> S
    S --> Q["Intake answer"]
    S3["Commerce returns (source C)"] --> U["Return policy answer"]
```

Update A affects Extract hours, Policy summary, Intake answer, and nothing dependent only on C. The answer's complete manifest is {A, B}; direct parent revision is the summary revision. If two branches include the same source, they must pin the same version or the input snapshot is unusable.

### Required invariants

1. Current source version advances monotonically; source revision bytes and hashes are immutable.
2. Every published artifact revision has an exact, complete expected source set with one pinned version per source, and pinned direct inputs.
3. Source update and durable change event commit atomically.
4. A publication is atomic with its manifest, active pointer, and job success; only a current, unexpired lease for the desired generation may publish.
5. Publication validates ALL pinned leaf sources at commit, not only direct inputs or the event that triggered the build.
6. Guarded read returns payload only after verifying the active revision and complete manifest against PostgreSQL. Redis is not authoritative.
7. At-least-once processor execution is allowed; at most one successful publication per logical artifact generation is allowed.
8. No guarantee of factual accuracy, semantic equivalence, prompt obedience, third-party cache freshness, or external exactly-once side effects. Source-version freshness alone is the contract. A parent revision replaced using the same source manifest does not by itself invalidate a child; recipe changes require a new definition.
9. P1: successful exact-context revalidation means ALL requested original revisions are still active with complete current source manifests in ONE authoritative DB snapshot; never silently substitute a newer revision or trust client-supplied lineage. No guarantee beyond that snapshot. A model's judgment, MCP tool path or telemetry failure cannot weaken invariants 1–8.

## 3. Repository layout

```text
contextfence/
  PRD.md
  DESIGN.md
  README.md
  PROGRESS.md
  backend/
    pom.xml
    mvnw, mvnw.cmd, .mvn/
    src/main/java/.../contextfence/
      source/           source/version APIs and SQL
      graph/            definitions, dependency closure
      artifact/         lineage, guarded read, publication
      queue/            outbox, dispatch, claim, retry, lease
      processor/        interface and deterministic implementation
      observability/    counters, logs, health; P1 trace spans/export
      context/          P1 exact-context revalidation (reuse artifact guard)
      annotation/       P2 advisory change classifier, if implemented
      config/
    src/main/resources/db/migration/
    src/test/java/      unit, integration, race, failure tests
  console/              Next.js + TS application
  sdk/python/           pyproject.toml, client, pytest; P1 revalidate method
  integrations/mcp/     P1 local stdio tool adapter and protocol tests
  examples/             fictional fixtures, race demo; P1 cooperative agent demo
  benchmarks/           runner, seeded workload, baseline implementations
  infra/                deployment instructions and optional IaC
  scripts/
  compose.yaml
  .github/workflows/ci.yml
  .env.example
```

Use one backend Maven module initially, organized by domain, then extract modules only if needed. Keep transaction orchestration in services, SQL in repositories, controllers thin, explicit DTOs separate from storage records. Flyway migrations are reviewed SQL; no Hibernate automatic schema generation. Pin dependency versions and document exact runtime versions in README.

## 4. PostgreSQL logical schema

Use UUID primary keys except source revision composite keys and other natural uniqueness constraints. Timestamps use timestamptz; use DB time for scheduling and leases. IDs are scoped by workspace. All FK references across definitions/revisions must enforce owner and workspace consistency (composite foreign keys or validated SQL inside the same transaction). Store bounded UTF-8 payload bytes plus SHA-256 for deterministic byte integrity. Do not expose old artifact payload through list/history endpoints.

| Table | Key columns / constraints |
|---|---|
| workspaces | id PK, slug UNIQUE |
| sources | id PK, workspace_id FK, slug, current_version bigint; UNIQUE(workspace_id, slug) |
| source_revisions | (source_id, version) PK, payload bytea, sha256, created_at; version positive |
| artifact_defs | id PK, workspace_id, slug, recipe_type, config jsonb, desired_generation bigint, active_revision_id nullable; UNIQUE(workspace_id, slug) |
| recipe_source_dependencies | (artifact_id, source_id) PK |
| recipe_artifact_dependencies | (artifact_id, parent_artifact_id) PK, CHECK distinct IDs |
| expected_sources | (artifact_id, source_id) PK; index (source_id, artifact_id) for selective fan-out |
| artifact_revisions | id PK, artifact_id, generation, payload bytea, sha256, created_at; UNIQUE(artifact_id, generation) |
| artifact_revision_inputs | (revision_id, parent_revision_id) PK; direct artifact input provenance |
| artifact_direct_source_inputs | (revision_id, source_id) PK, version FK to source_revisions; direct source provenance |
| artifact_source_versions | (revision_id, source_id) PK, version; composite FK to source_revisions; complete manifest |
| outbox_events | id PK, source_id, source_version, event_type, created_at, processed_at; UNIQUE(source_id, source_version, event_type) |
| jobs | id PK, artifact_id, generation, state, attempt_count, failures, lease_token nullable, lease_expires_at nullable, next_run_at, created_at, finished_at, last_reason; UNIQUE(artifact_id, generation) |
| job_attempts | id PK, job_id, attempt_number, lease_token, claimed_at, finished_at, outcome, reason; UNIQUE(job_id, attempt_number) |
| audit_events | id PK, workspace_id, source/artifact/job identifiers as applicable, type, metadata jsonb, created_at |

Additional constraints/indexes:
- Source current pointer references a valid source revision (use deferred FK or create both in one transaction with initial pointer procedure); artifact active pointer references a revision of its own definition.
- Index source revision FK, artifact revision lineage reverse lookup, jobs eligible states/next_run_at, lease expiry, outbox unprocessed and audit event time.
- Queue states: QUEUED, RUNNING, WAITING_DEPENDENCY, SUCCEEDED, SUPERSEDED, DEAD_LETTER. Enforce consistent lease fields for RUNNING. Attempt outcomes distinguish failure, wait, stale generation, stale input, lost lease, success.
- No mutation of source or published artifact revision payload. Old revisions retained for demo audit; no regulatory retention or deletion claims.
- Cap default source/payload bytes (e.g. 256 KiB), dependency fan-in (e.g. 16), artifact/source counts (e.g. 200/200 per workspace) and reasonable recipe config sizes. Also cap the raw request body before parsing (2 MiB, HTTP 413) and the processor output (1 MiB, permanent failure). Limits configurable and documented; benchmark may deliberately configure larger values.
- P1 needs no new authority table for context handles, which reference existing immutable revision IDs. Only if needed for asynchronous trace correlation, add nullable bounded W3C traceparent/tracestate metadata to outbox/jobs via a separate migration; never persist baggage/payload. Trace metadata is advisory and not part of the fencing predicate. P2 annotation storage, if implemented, is keyed by source revision pair and model/config version; it is not consulted by the guard or dispatcher.

## 5. Transaction and locking design

Use PostgreSQL READ COMMITTED for ordinary short transactions. Use one consistent query snapshot, or a short REPEATABLE READ transaction, during input capture. Read-only validation uses a single SQL statement. Do not rely on an application-memory generation map. Use database locks only for DB changes; acquire multiple source rows in deterministic sorted ID order, then artifact definition, then job. Acquire individual rows in sorted order if necessary to make order explicit.

### 5.1 Source update (FR-01, FR-04)

```text
BEGIN
  lock source row FOR UPDATE
  reject if expected_version != current_version (409 conflict)
  insert immutable source revision(current_version + 1, bytes, hash)
  update source current_version
  insert outbox SOURCE_UPDATED (unique source, version, type)
  insert audit event
COMMIT
```

Source creation is analogous with version 1; recipe registration separately initializes desired_generation = 1 and atomically inserts its first job. Source update does not wait for worker or Redis. This is why read and publish guards cannot rely on dispatcher timing.

### 5.2 Durable selective dispatch (FR-05)

In one short transaction, claim a pending event with SELECT ... FOR UPDATE SKIP LOCKED, enumerate affected definitions using expected_sources indexed by source_id, lock affected defs in ascending ID order, increment desired_generation and insert one job per new generation, mark event processed, then commit. No network calls. Retry on rollback. Duplicate delivery of the exact event is a no-op after processed_at. The same source version has one persisted event. Multiple different source updates may arrive out of order and cause redundant generations, but never permit stale results.

Definitions registered concurrently with an event must receive their initial generation and capture current source versions; initial builds do not depend on historical event delivery. Dispatcher does not lock existing jobs. Leave old jobs for claim/publication checks to supersede safely. A source update is O(number of affected artifact definitions), not a full rebuild.

Manual rebuild, if provided, locks one artifact definition and increments generation + enqueues in one transaction. Rebuild does not change source freshness and does not bypass validation.

### 5.3 Worker claim, capture, processing (FR-06, FR-07)

1. Claim an eligible QUEUED/WAITING_DEPENDENCY job or a RUNNING job with expired lease using row lock + SKIP LOCKED in a short transaction. On claim generate a fresh random lease_token, increment attempt_count, set RUNNING and lease_expires_at; record attempt. Close any abandoned attempt record on reclaim. Commit before reading inputs.
2. Capture desired generation, direct source revisions, direct parents' current active revisions, their complete lineage and expected sets in a read-only consistent snapshot. If generation is obsolete, mark job SUPERSEDED if token still owns it. Parent artifact must have a complete manifest matching current leaf sources in that snapshot. Merge all manifests; reject conflicts and require exact expected source set.
3. If a dependency has not produced a fresh revision, move to WAITING_DEPENDENCY with short backoff and no processing failure counted; expose reason. Bound waiting with configurable deadline/diagnostic; a missing dependency that cannot recover eventually reaches DEAD_LETTER. Recheck future generation/source events independently.
4. Process immutable bytes outside all database transactions. Do not re-read live source or parent pointers during processing. Deterministic processors may support controllable test barriers. A real provider must receive only captured inputs.
5. Heartbeat conditionally extends the lease using job ID, current token, RUNNING state and unexpired DB-clock lease. Use short default lease (e.g. 30s), heartbeat interval 10s; adjust for processor duration. A lost lease stops the attempt if possible but publication guard is mandatory even if computation cannot be cancelled.
6. On transient processing failure use token-guarded state transition to QUEUED with exponential backoff + bounded jitter (e.g. 1s, 2s, 4s; configurable 3 processing retries). Permanent error or exhausted retries -> DEAD_LETTER. Claim/retry counts and waiting are distinct. State transitions never mutate a newer attempt.

Job claim/reclaim locks only the selected job and releases before touching sources/definitions. Source update locks only the source then inserts new rows. Dispatcher locks event then definitions and inserts new jobs. Publication follows source -> definition -> job order. Avoid inversions by not calling publication from within claim transaction. Retry transient deadlocks/serialization failures with bounded backoff where transaction is safe to retry.

### 5.4 Guarded publication

```text
BEGIN
  lock each expected source row FOR UPDATE in ascending source ID
  lock artifact definition FOR UPDATE
  lock job row FOR UPDATE

  verify job is RUNNING and lease_token matches
  verify lease_expires_at > clock_timestamp() (database clock)
  verify job.generation == definition.desired_generation
  verify pinned source IDs == expected source IDs
  verify every pinned version == locked source.current_version
  verify immutable input refs belong to declared direct dependencies

  if rejected:
      do not insert or activate a revision
      if still owned and generation/source superseded:
          set job SUPERSEDED; record reason and audit in transaction
      if lease lost: never modify newer job/attempt ownership;
          record old-attempt outcome separately without overwriting terminal outcome
      if malformed manifest: fail owned attempt permanently with diagnostic
      COMMIT or rollback as appropriate; return rejection

  insert artifact revision (unique artifact + generation, output bytes/hash)
  insert direct input references and complete source version manifest
  update artifact definition active_revision_id
  mark job SUCCEEDED, clear lease, finish attempt and insert audit
COMMIT
  optionally fill Redis after successful commit
```

Recheck the lease using the DB clock at the success transition (not a transaction-start timestamp). Final transaction is intentionally short; no long-running operations inside it. Source locks prevent source updates from committing between validation and successful publication. A publication that commits before a source update may subsequently become stale, and the read guard will block it. A job computed from v1 that attempts publication after the v2 update has committed cannot succeed. A delayed outbox event may not have advanced the generation yet; version checking independently rejects that work and the committed event later creates a replacement job. The unique constraint protects against duplicate publication; do not blindly retry a success by inserting another revision.

No requirement for exactly-once processor calls. A crash after database commit but before HTTP/cache fill is safe. A lease expiry without another claim still prevents a late attempt from publishing when checked. Once a successful guarded publication holds the job lock, ownership cannot change mid-transaction.

### 5.5 Guarded read (FR-08, FR-09)

1. Read candidate active revision ID and expected hash from DB. If unknown definition -> 404.
2. If no active revision, validate current state and return MISSING (202) unless a concurrent publication now provides a candidate; retry once.
3. Fetch immutable revision bytes from Redis by workspace/artifact/revision/hash, or PostgreSQL on miss/error. Verify digest against candidate hash; corrupted cache entry is treated as miss. Use capped cache timeout and TTL (e.g. 15 minutes); TTL is an eviction policy, not a correctness policy.
4. Execute one authoritative SQL statement at READ COMMITTED to verify that the requested artifact's active_revision_id still equals the candidate ID, the expected and actual manifest source sets are identical, every actual version equals current source version, and expected hash equals the immutable revision's hash.
5. Return payload only if that statement succeeds; return safe status otherwise. If active pointer changed, retry with the new candidate at most once; if still racing return STALE/REBUILDING without a payload. DB failure -> UNAVAILABLE (503), even if Redis contains bytes.

A conceptual freshness predicate (parameterized SQL using EXISTS/NOT EXISTS, not executable migration):

```sql
active_revision_id = :candidate_revision
AND NOT EXISTS (expected source absent from revision manifest)
AND NOT EXISTS (manifest source absent from expected set)
AND NOT EXISTS (manifest version differs from current source version)
AND expected manifest is nonempty
AND revision.sha256 = :candidate_hash
```

The final query's PostgreSQL snapshot is the freshness linearization point for successful reads. If validation begins after a source update committed, a v1 payload cannot be returned. A request overlapping the commit may return v1 if its final validation snapshot precedes the commit; this is expressly permitted. Do not imply freshness at HTTP response arrival, or for a client independently caching the response. Set Cache-Control: no-store on payload endpoints and disable CDN caching. No direct Redis or raw artifact bytes endpoint exists.

### 5.6 Hero race sequence

```mermaid
sequenceDiagram
    participant U as Operator
    participant A as API
    participant D as PostgreSQL
    participant W as Old worker
    U->>A: Start rebuild of v1
    W->>D: Claim and capture v1
    Note over W: Test barrier pauses processing
    U->>A: Update source expected v1
    A->>D: Commit v2 + outbox event
    U->>A: Read existing artifact
    A->>D: Validate manifest against v2
    A-->>U: STALE, no payload
    Note over W: Release barrier
    W->>D: Attempt publication of v1
    D-->>W: Reject stale input or generation
    Note over D: Dispatcher schedules affected v2 jobs
    W->>D: Capture v2 and publish fresh revision
    U->>A: Read again
    A-->>U: FRESH, v2 lineage and payload
```

Implement a deterministic test harness controlling dispatcher and worker barriers; test both orders (dispatcher paused and dispatcher already advanced generation). The production/public API must not expose unprotected pause/release hooks.

### 5.7 Exact-context revalidation (FR-16, P1)

An ordinary guarded read establishes the currentness of a payload at its final DB validation snapshot, but a model may generate a response from that payload after the source changes. Revalidation checks the exact original context, not the latest available artifact. This is deliberately a cooperative pre-response/proposed-action boundary, not a general external execution guard.

- On each FRESH read, the existing response provides artifactId and immutable revisionId; workspace ID is the authenticated request scope. Together these are a revision handle, not a bearer token, permission or freshness lease. Optionally expose a typed contextHandle object containing the same IDs; do not sign or add a new database table unnecessarily.
- A client collects the handles for **every registered artifact used** to prepare a response. The contract cannot verify that an arbitrary agent accurately declares all its inputs. Deduplicate identical handles; reject empty requests, conflicting revisions for the same artifact, malformed IDs and more than a bounded number (default 32).
- POST /context/revalidate is a read-only check despite using POST to send a bounded batch. Server derives workspace scope from the path/auth context and validates all handles. In a single parameterized, set-oriented READ COMMITTED statement (e.g. CTE of submitted pairs), join exact artifact/revision ownership and active pointer, compare expected and actual source sets in both directions, and verify every pinned version equals the current source row version. Reject missing/empty manifests; reuse the same manifest predicate as guarded read. Aggregate to one all-or-nothing outcome. Do not call one HTTP/SQL check per artifact, as different snapshots could collectively miss an inconsistent multi-artifact state.
- Return VALID only if every original revision matches and all manifests are current. Return STALE with bounded metadata/reason if a source version advanced, the original revision ceased to be active (including a same-manifest replacement), or invalid lineage is found. Unknown or unauthorized handle: return generic 404 or appropriate auth failure without exposing resource existence or another workspace. Malformed batch: 400. DB/query failure: 503 UNAVAILABLE. No Redis lookup or fallback, no payload in any revalidation response. Fail closed if any item fails.
- The single DB statement snapshot is the success point. No long-lived lock, token-based expiry guarantee, or automatic external side effect. If a commit overlaps the statement, validation can legitimately see the prior state. Another update between validation and a response/external action is still possible. Actual atomic DB-owned action would require validating and committing that action in the same transaction; external effects require separate protocols and remain out of scope.

```mermaid
sequenceDiagram
    participant G as Cooperative agent
    participant M as MCP tool adapter
    participant A as Spring API
    participant D as PostgreSQL
    G->>M: get_fresh_context
    M->>A: Guarded read
    A->>D: Final freshness snapshot
    A-->>G: Context v1 and original revision handle
    Note over G: Prepare response from v1, pause at barrier
    Note over D: Source update v2 commits plus outbox
    G->>M: revalidate_context original handle(s)
    M->>A: POST context/revalidate
    A->>D: One snapshot for all original revisions
    A-->>G: STALE, no payload
    Note over G: Discard response, retry or abstain
    Note over D: Affected v2 artifacts rebuilt
    G->>M: Acquire fresh context v2, prepare new response
    G->>M: Revalidate new handles
    M->>A: POST context/revalidate
    A->>D: Complete guarded validation
    A-->>G: VALID at snapshot
    Note over G: Return proposed result, no real action
```

The deterministic example runs a bounded loop: fetch all required FRESH artifacts, generate from those exact bytes, revalidate the collected handles, and only on VALID permit the simulated output. On STALE discard all prepared output and refresh/recompute; on missing/unavailable, bounded delay/retry or abstain. Never simply swap a new handle onto an output generated from v1. Do not log prepared stale payloads. Use test barriers to commit updates before revalidation, including while outbox dispatch is paused. No real medical, financial or external write action.

## 6. API and integration contract

Prefix /api/v1/workspaces/{workspaceId}. JSON request/response. All scope checks on backend; no workspace authorization is implied by UUID secrecy. Use structured error codes and request IDs. Source/admin writes authorized in any exposed environment; local-only demo may use configured demo token. Publish OpenAPI spec with examples and response schemas.

| Method / relative path | Behavior |
|---|---|
| POST /sources | Create source + immutable v1; 201 |
| PATCH /sources/{id} | expectedVersion + content, version increment; 409 on conflict |
| GET /sources | Source metadata/current versions only, paginated |
| GET /sources/{id}/revisions | Version history metadata, no personal data; local-only source payload inspection |
| POST /artifacts | Register recipe and fixed direct dependencies; initial build queued; 201 |
| GET /artifacts | Metadata/status only, paginated; evaluate freshness in set-oriented DB query |
| GET /artifacts/{id} | Guarded artifact payload read, provenance and status |
| POST /artifacts/{id}/rebuild | Optional explicit new generation; admin only; 202 |
| GET /artifacts/{id}/lineage | Direct revision IDs, complete manifest, version comparison; no old payload |
| POST /context/revalidate (P1) | Read-only validation of exact original revision handle batch; 200 VALID, 409 STALE, 400 malformed, 404 unknown/inaccessible, 503 UNAVAILABLE. No artifact payload. |
| GET /graph | Definition nodes/edges and version metadata |
| GET /jobs | Filter artifact, state, cursor; include lease/retry and rejection reason |
| GET /events | Paginated audit timeline |
| GET /metrics/summary | Real aggregated counters/state for console; never fake metrics |
| GET /health | API liveness, readiness; Redis degraded separately if DB healthy |

Use 200 FRESH (payload present); 409 STALE (payload omitted); 202 MISSING (known artifact but not published, payload omitted); 503 UNAVAILABLE (validation failed, payload omitted); 404 unknown resource. Include rebuilding boolean and reason for known stale/missing, not a substitute for status. Unavailable details must not reveal secrets or unvalidated bytes.

Fresh example (illustrative fixture, not actual run):

```json
{
  "artifactId": "example-answer",
  "status": "FRESH",
  "revisionId": "example-rev-2",
  "generation": 3,
  "sourceVersions": [{"sourceId": "intake-hours", "version": 2}],
  "payload": {"text": "The fictional clinic intake desk opens at 9 AM."},
  "validatedAt": "2026-12-30T15:00:00Z"
}
```

Stale example:

```json
{
  "artifactId": "example-answer",
  "status": "STALE",
  "rebuilding": true,
  "reason": "SOURCE_VERSION_CHANGED",
  "mismatches": [{"sourceId": "intake-hours", "pinned": 1, "current": 2}]
}
```

Actual API uses UUIDs; sample identifiers are human-readable placeholders. Document response encoding and deterministic hash computation for canonical payload bytes. Use request validation and bounded page sizes. Python client exposes typed get_artifact result and explicitly maps fresh/stale/missing/unavailable; optional wait_for_fresh uses bounded timeout/backoff, no automatic infinite polling and no unguarded fallback. Test with local API and mock HTTP failure. Example AI workflow: call approved ContextFence read tool, if fresh use payload as context; otherwise decline or defer response. No claim of model reasoning or multi-agent autonomy.

### 6.1 Exact-context API response and Python method (P1)

Example request (illustrative UUID placeholders; real requests use valid UUIDs):

```json
{
  "contexts": [
    {"artifactId": "example-answer", "revisionId": "example-rev-1"},
    {"artifactId": "example-summary", "revisionId": "example-summary-rev-1"}
  ]
}
```

Example failure:

```json
{
  "status": "STALE",
  "reason": "SOURCE_VERSION_CHANGED",
  "invalidContexts": [
    {"artifactId": "example-answer", "revisionId": "example-rev-1",
     "reason": "SOURCE_VERSION_CHANGED"}
  ],
  "validatedAt": "2026-12-30T15:00:00Z"
}
```

VALID response: status, checked count, and validation timestamp metadata (not an expiry or promise of continuous freshness). Use stable reason codes such as SOURCE_VERSION_CHANGED, REVISION_REPLACED, MANIFEST_INCOMPLETE and VALIDATION_UNAVAILABLE. The timestamp is diagnostic only; the query snapshot defines the guarantee. Include Cache-Control: no-store. Python SDK revalidate_context(handles) maps the structured states and errors, not exceptions interpreted by an LLM. A single-handle check is a convenience wrapper on the same method.

### 6.2 MCP adapter (FR-15, P1)

Implement a narrow local stdio server using the official Python MCP SDK and the existing SDK HTTP client. Pin and verify compatible SDK/protocol versions at start of Phase 6; do not introduce a second consistency implementation. Keep workspace and API credentials in local server configuration, not model-generated args or browser code. If exposing MCP remotely later, revisit auth, transport, origin and rate limiting; remote MCP is not required.

| Tool | Input schema | Mapping / result |
|---|---|---|
| get_fresh_context | artifactId UUID | GET artifact; FRESH payload and exact revision handle/provenance only after guard. Other statuses structured and payload-free. |
| check_context_version | artifactId UUID, revisionId UUID | One-handle call to the batch revalidation endpoint; VALID or safe failure, no payload. |
| get_data_provenance | artifactId UUID | GET lineage metadata and version comparison; clearly label stale state, never retrieve old payload. |
| revalidate_context | contexts array of artifactId/revisionId pairs, 1–32 entries | Same batch revalidation; all-or-nothing, no payload. |

Use typed input/output schemas and structured results; represent known domain states explicitly, transport errors safely, apply bounded timeout, reject invalid UUIDs/batches, prevent cross-workspace requests, and do not fallback to an unguarded cache. Read-only tool annotations are hints, not authorization; underlying service enforces security. No mutation, fault-control, auth management or direct SQL tools; the tool server cannot run external actions. A standard local MCP client discovers all tools, calls a FRESH artifact, sees stale rejection after source update, and sees revalidation failure for an earlier held handle. Include transcript or CLI output from a real local protocol run, with fictional payloads and no secrets. The deterministic agent example calls the tools directly via MCP rather than simulating protocol responses.

### 6.3 Optional Spring AI/Jev semantic annotation (FR-18, P2)

After Phases 6 and 7 pass, as an optional Phase 8 experiment, implement a small independent SemanticChangeClassifier interface. Use a deterministic diff/heuristic baseline; optionally use Spring AI's DecisionModel abstraction with a Jev/TypeSafe provider or supported local decision model. Verify Java/Spring Boot/Spring AI compatibility in a separate branch or optional profile and use official documentation. Do not upgrade a stable backend purely to add a speculative model. If hosted model credentials or compatibility are unavailable, defer; never silently switch provider or incur costs.

Input: immutable previous and newly committed source revision text from fictional/public non-sensitive fixtures, minimized to relevant text. Output: typed class FORMATTING_ONLY, FACTUAL_CHANGE, CONTRADICTION, OTHER_SUBSTANTIVE, or UNKNOWN; model/version, estimated confidence, classifier configuration and timing/cost metadata. Unknown, low confidence, malformed response or failure produces UNKNOWN, not a safety decision. Calibrate/evaluate on labeled examples; confidence is not a correctness certificate.

Run annotation asynchronously after commit, outside source-update/dispatch/publication transactions, using an isolated optional task or post-hoc command, with bounded timeouts/retries and a small explicit call budget. Persist optional annotation keyed by revision pair and version/config only if useful. Show as a labeled advisory event on the timeline; it never alters the expected source set, version increment, outbox event, generation, job eligibility, publication or read/revalidation decisions. Do not suppress rebuilds even for formatting-only changes. Any future optional prioritization would require separate starvation and safety tests; no prioritization is required for revision 1.1. Mock or disable remote integration in CI; no actual patient records, secrets or provider key in UI.

## 7. Console design

A restrained, desktop-first engineering console (responsive down to tablet/mobile). Dark navy or light neutral surfaces with clear status colors; use text/icon plus color. The graph and race timeline are primary visual elements. No unrelated dashboard filler or polished-but-fake numbers.

- Overview: top row of live status totals, blocked-read count, queue lag, p95 when available; freshness state table and recent events. Distinguish not recorded from zero.
- Graph: source nodes show current version; artifact nodes show FRESH/STALE/MISSING and active revision; selecting a node opens side detail with direct inputs, pinned/current source versions, mismatch flags. Use simple layered DAG or lightweight graph library; no editing UI.
- Artifact detail: active revision ID, generation, reason, last publication, manifest table; show payload only from the guarded endpoint on FRESH. When status changes clear previous payload. Read-time freshness only; do not claim a live display cannot age.
- Jobs/timeline: state badges, attempt number, age, outcome and timestamps; highlight stale generation/input rejections.
- Demo: local authenticated controls for reset/seed, update, start/release deliberately delayed worker. Provide a CLI alternative in CI. Public demo uses a recorded actual run or read-only workspace.
- Benchmark: chart measured results loaded from generated summary JSON, run details, raw file links; empty state until benchmark exists. Clearly separate live metrics from historical experiment.
- P1 agent reliability: extend existing timeline, not a separate complex app. Show context revision handles (metadata), revalidation outcome/reason, discard/retry/abstain and eventual valid result. Link trace ID or exported trace if present. An output generated from a rejected handle is never displayed as valid; trace and timeline must not expose rejected payload. P2 optional annotation is explicitly labeled probabilistic/advisory.

Use polling with capped frequency and pause when hidden; no WebSocket needed. Authorization token must not be bundled into browser JS; any privileged UI uses server-side proxy or stays local. Avoid displaying secrets, raw prompt logs or old artifact payloads.

## 8. Observability, failure handling and security

Metrics with low-cardinality labels: read outcome counts, read latency histogram, cache hit/miss/error counts, job outcomes and retry counts, stale-publication rejection reasons, queue depth/oldest age, rebuild latency, processor duration. No source/workspace UUID labels in Prometheus. Correlate identifiers in structured logs, omit payload, credentials and sensitive input. Persist essential event/audit records; process metrics may reset on restart (document). Use readiness based on DB; Redis failure degrades cache not correctness. Worker reports heartbeat/queue lag; no liveness dependence on remote provider.

### 8.1 OpenTelemetry instrumentation (FR-17, P1)

Retain Micrometer/Actuator metrics and structured logs. Add OpenTelemetry tracing once core tests pass. Prefer compatible Java agent or Spring/Micrometer OTel bridge plus targeted manual spans for domain work; choose one instrumentation path to avoid duplicate spans. Use Python OTel SDK for MCP client/server and cooperative demo. Export with bounded OTLP batching, disabled or local by default; optional Docker Compose observability profile with collector/local trace viewer (e.g. Jaeger) or local JSON span export. No paid telemetry provider required.

| Operation | Suggested span and useful attributes |
|---|---|
| HTTP/MCP tool | HTTP instrumentation + MCP/tool span; tool name, request ID, status, duration |
| Guarded read | contextfence.artifact.read; cache outcome, validation outcome, revision ID, rejection reason |
| Revalidation | contextfence.context.revalidate; batch size, result, invalid count, low-cardinality reason |
| Source update/outbox | contextfence.source.update; source ID/version, event ID, transaction outcome |
| Dispatch/job | contextfence.dispatch and contextfence.job.attempt; event/job/artifact IDs, generation, attempt number and outcome |
| Processor/publish | contextfence.processor.run and contextfence.artifact.publish; processor name, publish decision, rejection reason |
| Optional actual AI provider | GenAI semantic conventions for model invocation/tool use and token counts where available; verify current convention/version and avoid prompt/output content |

Propagate standard W3C trace context through HTTP and MCP harness where supported. For durable async work, optionally persist bounded traceparent/tracestate when creating the outbox/job and use span links or short, linked traces on dispatcher/worker; do not hold spans or transactions open while work waits. For fan-in, relate source event, job and artifact IDs; use trace links rather than pretending all activities are synchronous children of one request. Correlate request/trace IDs with audit events in logs/console. The acceptance criterion is a coherent linked trace chain, not necessarily a single trace. Use deterministic always-on local test sampling; document sampling behavior otherwise. Strip untrusted baggage; validate inbound trace headers. Avoid payloads, prompt content, API keys, health data and PII in spans/logs. Identifiers may appear in access-controlled traces, not high-cardinality metric labels.

Metrics add revalidation counts by status and latency, MCP tool outcome counts, retry/abstention counts from the controlled agent demo and optional exporter errors. Exporter outages must not block DB commits or weaken read/publish/revalidation; limit queue/timeouts and drop telemetry when necessary. Never gate freshness on a trace, classifier, metric or dashboard. Instrumentation tests inspect exported spans/links and ensure redaction, failure tolerance and no duplicate spans.

| Failure | Required handling |
|---|---|
| API dies before source update commit | Source pointer + revision + event roll back. |
| Process dies after committed update | Unprocessed outbox survives; reads already block stale artifacts. |
| Dispatcher dies in transaction | Event remains pending, generated jobs roll back. |
| Worker dies after claim | DB lease expires, another attempt claims; old token cannot publish. |
| Duplicate event / retry | Unique event and job generation; no duplicate published revision. |
| Concurrent update while worker processing | Guard rejects outdated manifest regardless of dispatcher. |
| Redis unavailable or corrupt | Fall back to DB payload; final validation mandatory. |
| PostgreSQL unavailable | Fail closed with 503; no cached answer. |
| Dependency missing or stale | Wait/retry within deadline; no partial lineage publication. |
| Provider fails | Bounded retries, terminal diagnostic; existing valid output may still be served. |
| Agent uses obsolete held context | Exact-context revalidation rejects after observed source commit; compliant demo discards prepared response, refreshes/recomputes or abstains. No claim for actions after check. |
| MCP/API unavailable | Payload-free safe failure; no unvalidated fallback, bounded client retry or abstention. |
| Trace exporter unavailable | Drop/export retry within telemetry limits; core DB operations and guards unchanged. |
| Optional decision model wrong/unavailable | UNKNOWN/advisory result; mandatory dispatch, publication and read checks unaffected. |

Use parameterized SQL, strict workspace scope, body/rate bounds, bounded thread pools, timeouts, safe errors and explicit CORS. Bind local development endpoints to localhost. Public deployment: read-only, protect writes with server-side auth, disable reset/fault injection, use TLS, private DB/Redis, secrets from environment/secret store, no real health data. Never imply HIPAA/SOC 2/GDPR compliance or deploy publicly before these controls are reviewed. Out-of-scope production hardening: comprehensive tenancy and authorization, data lifecycle, backup/restore and disaster recovery, multi-region, SLOs, adversarial security assessment.

## 9. Test strategy and benchmark

Unit tests cover deterministic processing, manifest union/conflict, DAG closure, DTO validation, status mapping, hash verification and retry rules. Integration tests use real PostgreSQL plus Redis Testcontainers, Flyway migrations from scratch and transaction isolation/lock behavior. Tests use CountDownLatch/barriers, controlled DB lease expiry and explicit transaction orchestration; sleeps alone are not sufficient. Add test-only barriers via injectable collaborators or profiles absent from public deploys.

| Case | Required assertions |
|---|---|
| Basic v1 build + read | All lineage complete, payload and exact current versions present. |
| Concurrent expectedVersion updates | Exactly one accepted, one 409, one new source revision and event. |
| Registration invalid dependencies | Reject missing/cross-workspace/self/invalid closure; graph unchanged. |
| Diamond graph/multiple sources | Leaf set deduplicated, conflicting branch versions rejected. |
| Update before dispatch | Post-commit read blocked even with warm Redis and paused dispatcher. |
| Late v1 finish (dispatcher paused) | Version fence prevents publication before generation advances. |
| Late v1 finish (dispatcher active) | Generation/source fence rejects; new revision cannot be overwritten. |
| Final validation race | Pause read before final check; commit update; no stale payload. Also exercise allowed overlapping pre-commit snapshot. |
| Simultaneous source updates | Coherent pinned snapshot and complete manifest; eventual fresh rebuild. |
| Unrelated artifact | Revision ID, manifest and processor execution count unchanged. |
| Missing manifest row / corrupted cache | Cannot serve as fresh; cache corruption fallback or safe fail. |
| Worker crash/reclaim | Take over expired lease; old token cannot publish or modify new attempt. |
| Duplicate event + restart | Exactly one logical dispatch per event; unique publication per generation. |
| DB fail / Redis fail | DB unavailable fails closed; Redis outage still reads validated DB result. |
| Processor failure/dependency wait | Bounded retry, explicit reason, dead-letter; no partial result. |
| Source update rollback | Version and event atomic; no false update. |
| Publication rollback | Active pointer, manifest, revision, success all atomic. |
| SDK | Handles fresh, stale, missing, timeout/unavailable explicitly. |
| P1 held context after commit, dispatcher paused | Agent read v1 succeeds, source v2 commits, exact original handle is rejected; prepared output discarded even with warm Redis. |
| P1 unchanged and replaced revision | Unchanged exact handle validates; same-source-manifest replacement rejects old handle conservatively. New prepared output must use new handle. |
| P1 multi-context batch | No partial acceptance when one handle stale/missing; one snapshot for all requested handles; malformed/cross-workspace batch safely rejected. |
| P1 revalidation race / outage | Controlled pre-check commit rejects; overlapping pre-commit validation allowed and documented; DB outage yields UNAVAILABLE, no payload. |
| P1 actual MCP protocol | Discover four tools via real local MCP client; validate schemas/statuses; get_fresh_context blocks stale; provenance metadata only; no writes. |
| P1 cooperative demo | Discard old prepared result, acquire v2, recompute, revalidate and return fictional result; bounded retries/abstain on outage. |
| P1 OpenTelemetry | Inspect correlated spans/links for read, source update, dispatch, stale publish/revalidation and recovery; no payload/secret attributes; exporter failure leaves core results unchanged. |
| P2 semantic annotation | Labeled evaluation, malformed/unavailable provider fallback, and intentionally wrong formatting-only classification; every affected job still rebuilt, and all guards pass. |

For a real process-kill test, claim in a separate worker container, kill it after observed claim, explicitly expire lease in test fixture, start replacement and verify DB. For repeated races use controlled schedules and seeded random variation; report tested interleavings, not a mathematical proof of all implementation behaviors.

### Controlled benchmark (FR-11)

Three experimental strategies share fixture, worker count, deterministic processor cost, source update/read schedule, initial data and machine:
1. TTL-only unguarded cache (document TTL; obsolete responses are measured).
2. Safe global rebuild (same authoritative read/publication guarantee, rebuild every registered artifact after each source update).
3. ContextFence selective rebuild (same guards, affected descendants only).

Use separate isolated run state per strategy. Suggested first workload: 20 sources, 100 artifacts, 2–3 DAG levels, sparse dependency graph with 2 executor workers; repeat dense graph as sensitivity check. Adjust sizes only via documented config. Seed deterministic IDs and fixture content; use fixed processor delay or comparable real controlled compute; warm up, run at least three measured repetitions, preserve scheduling metadata. For throughput/latency tests document concurrency, data size, cache state, machine/CPU/memory, versions, TTL and run count. Include per-operation errors and sample counts. Safe baselines may block while rebuilding; count blocked reads separately, not as stale successes.

For correctness rates use explicit post-commit read scheduling and ground-truth source versions observed at the intended validation point. Exclude overlapping ambiguous reads from strict stale denominator (report excluded count); use controlled schedules for race tests. For availability count all reads. Record:
- stale payload count and rate; fresh availability and blocked/missing/unavailable counts
- processor executions per source update and affected/unaffected rebuilds
- update-to-fresh recovery p50/p95
- guarded read end-to-end p50/p95/p99, warm/cold/cache unavailable
- successful publications per second and error/retry counts
- actual stale-attempt rejections and failure recovery outcomes

Output run configuration + raw CSV/JSON + generated Markdown summary and UI-friendly JSON. Report arithmetic honestly, include uncertainty and workload limitations. If the selective method is slower or blocking more, report that too. Never add illustrative numbers to the final benchmark report as measured results.

### 9.1 Agent-boundary evaluation (FR-15/16/17, P1)

Run two controlled client strategies on identical fixture/schedules: initial guarded read only, vs. initial guarded read + exact-context revalidation immediately before returning the simulated response. Use test barriers for deterministic updates after retrieval but before output/revalidation. Include no-update, pre-check committed source update, same-manifest replacement, multi-context partial stale, unavailable DB, and a permitted overlapping validation snapshot. Use a deterministic response generator which encodes version-specific fictional values; optionally test a real model separately and label its accuracy as model behavior, not DB safety.

Report obsolete proposed responses in eligible scheduled scenarios, revalidation rejection/discard count, valid output count, retry/recovery, abstentions, response/revalidation p50/p95, and excluded ambiguous overlapping cases. Inspect final status and actual prepared/recomputed result in tests, rather than trusting log messages. Do not include real external actions; separate a post-check update scenario demonstrating the guarantee boundary. Export raw results and a representative correlated OTel trace, with no sensitive content. Run at least one protocol-level MCP end-to-end test instead of assuming direct REST calls prove MCP works.

### 9.2 Optional semantic-classifier experiment (FR-18, P2)

Use a labeled small fictional source-change dataset with examples from all classes, held-out test examples and a simple text-diff/heuristic baseline. Compare per-class precision/recall, confusion matrix, abstention and latency/cost; if sample size allows, report calibration (e.g. reliability bins or Brier score for well-defined probabilities), otherwise explicitly state the limitation. Record provider, model version, configuration, counts and API cost from actual usage; do not assume vendor confidence is calibrated on this workload. Check a deliberately wrong classification cannot suppress dispatch or relax safety. Keep this separate from the core benchmark.

## 10. Delivery phases and acceptance gates

No phase has a fixed duration or calendar target. A phase is complete only when its stated output and tests have been verified and documented; multiple phases may be completed in a single coding session. Proceed immediately to the next approved phase, rather than asking for routine permission. If a required test cannot run, record the exact blocker and do not falsely mark that phase passed.

**Phase 1 — Foundation (FR-01/02 foundations):** Scaffold backend, Flyway, Compose PostgreSQL, source create/update and immutable revisions, immutable graph registration/closure, initial job creation, deterministic processor and minimal build using the same eventual publication boundary. Exit: migrations, source conflict, graph and minimal build tests pass. Do not claim guarded service complete yet.

**Phase 2 — Consistency engine (FR-03/04/05/07/08):** Complete manifests, outbox/dispatcher, asynchronous job state, guarded publication/read. Exit: integration tests cover complete multi-source lineage, atomic source update plus event, selective rebuild and pre-dispatch obsolete read; minimal curl demo works before UI.

**Phase 3 — Reliability under concurrency (FR-06/07/09):** Leases and fenced attempts, retries, concurrent workers, Redis immutable payload cache, restart/duplicate delivery and both late-worker race variants. Exit: late worker cannot publish, retries/recovery and cache failure tests pass; freeze core protocol once verified.

**Phase 4 — Developer experience and demo (FR-10/12):** Python SDK/example, CLI race demo, console real endpoints. Keep UI simple; CI executes deterministic demo without provider credentials. Exit: a real end-to-end demo through the API and SDK, fresh/stale UI behavior with real backend state, and tests.

**Phase 5 — Core verification and delivery (FR-11, all P0):** Core benchmark, documentation, CI checks, Docker images, reproducible quickstart, known limitations. Record core demo. Exit: complete P0 acceptance suite, actual measured benchmark and reproducibility evidence; only then mark core MVP complete.

**Phase 6 — Agent context reliability (prioritized P1 FR-15/16):** Implement exact-context batch revalidation and Python client method first; add the local read-only MCP server and protocol tests. Build the deterministic cooperative agent scenario, including update while processing, safe discard and recompute or abstention. Exit: real MCP protocol, revalidation race and P0 regression tests pass.

**Phase 7 — Observability and agent evaluation (prioritized P1 FR-17):** Add OpenTelemetry spans/propagation/links and optional local exporter/viewer. Run the agent evaluation, exporter-outage test and check actual trace evidence. Update README, dashboard timeline and demo. Exit: correlated trace, measured evaluation, exporter-failure and P0/P1 regression tests; this is the enhanced release.

**Phase 8 — Release and optional extensions:** Polish demo/video and documentation; secondary P1 FR-13/14 AWS reproducible deployment (private DB/cache, TLS, approved budget) and optional real processor adapter; P2 FR-18 Jev advisory experiment, FR-19 further adapters only if justified. Exit: local clean-checkout verification and documentation, honest measured results and explicit optional-feature status; no AWS resources/spend, external publication or hosted model spend without the owner's agreement. Prefer a complete verified Phase 6/7 over an unfinished cloud/model experiment. Optional paid or external work may be deferred without blocking the local release.

Suggested command interface (to be implemented and verified, not presented as already available): docker compose up --build; backend ./mvnw verify; console npm test / npm run build; Python pytest; ./scripts/run-demo.sh; ./scripts/run-benchmark.sh. Reproducibility beats ambitious scope. CI runs backend integration tests on Docker-enabled runner, frontend lint/build and SDK tests; secrets not required for P0 or the prioritized P1 deterministic demo. P1 suggested additional commands: ./scripts/run-agent-demo.sh, local MCP integration test command, and the optional Compose observability profile; implement/verify exact commands and document them.

## 11. Implementation protocol

Before edits: read both specs, inspect environment and existing repository, record a concise implementation plan mapped to phase and FR IDs, identify assumptions and versions, then begin Phase 1 immediately. Do not scaffold unrelated products. Keep user changes intact. Use small, reviewable changes; commit local checkpoints if the repository is initialized and permitted, never push or publish without authorization.

At each phase:
1. Explain design and transaction choices before implementing complex behavior.
2. Implement the current phase's scope; tests are part of the feature. Verify prerequisites and do not implement the whole stack in a single unverified change.
3. Run relevant unit/integration/contract/race tests and prior applicable regression tests. Show exact commands and outcomes; identify skipped/unrun tests. Fix defects and rerun.
4. Review invariants and known failure modes; never hide failing tests, mock away the critical race, fabricate benchmarks or relax the implementation contract to pass.
5. Update PROGRESS.md before advancing: phase status, FR IDs verified, files changed, commands/results, explanation of important decisions and trade-offs in plain language, open issues and next concrete task. Keep a resumable checklist.
6. When the phase gate is met, transition automatically into the next approved phase, without waiting for a calendar date or routine authorization. Continue within tool/session limits. If interrupted, checkpoint and resume from the log; if a prerequisite is blocked, try safe approved alternatives and work on independent tasks where useful while keeping the affected gate open.
7. Pause for a genuine material ambiguity, scope/correctness/security change, unresolved environment blocker, unapproved external/deployment/credential/cost action, or destructive operation. Planned local dependencies and routine steps in the specifications can proceed autonomously. Ask before introducing material unplanned dependencies. Optional integrations requiring user input or cost may be deferred and recorded so local delivery can finish.

The documentation should explain: source version vs generation vs lease token, outbox atomicity, direct vs transitive lineage, why cache invalidation alone is unsafe, why final DB snapshot matters, why processing outside locks needs a publication fence, the performance/availability trade-off, why checking an exact set of original handles differs from fetching latest context, why MCP is an adapter not the safety mechanism, and why telemetry and model judgments cannot be correctness authorities. Discuss the remaining check-to-use race honestly.

## 12. References

These are implementation references, not copied designs:
- PostgreSQL transaction isolation and statement snapshots: https://www.postgresql.org/docs/current/transaction-iso.html
- PostgreSQL row-level locks/deadlocks: https://www.postgresql.org/docs/current/explicit-locking.html
- PostgreSQL SELECT / SKIP LOCKED queue semantics: https://www.postgresql.org/docs/current/sql-select.html
- Spring Boot Testcontainers integration: https://docs.spring.io/spring-boot/reference/testing/testcontainers.html
- MCP tool specification: https://modelcontextprotocol.io/specification/2026-07-28/server/tools
- OpenTelemetry GenAI observability: https://opentelemetry.io/blog/2026/genai-observability/
- Spring AI DecisionModel API (November 2026): https://spring.io/blog/2026/11/26/spring-ai-decision-models-guardrails-judges/
- TypeSafe AI model overview and API documentation: https://typesafe.ai/ and https://api.typesafe.ai/docs
- AWS AgentCore memory lifecycle and Anthropic context engineering: see PRD for research motivation, prior art and product positioning. Confirm dependency compatibility and current official docs at implementation time.

No architecture or benchmark has been executed yet. Validate correctness with the tests above and revise this document transparently if implementation uncovers a flaw.
