# ContextFence progress log

Resumable record of what is built **and verified**. Specs: [PRD.md](PRD.md), [DESIGN.md](DESIGN.md).

| Phase | Status | Requirements |
|---|---|---|
| 1 Foundation | **Passed** | FR-01, FR-02 |
| 2 Consistency engine | **Passed** | FR-03, 04, 05, 07, 08 |
| 3 Reliability under concurrency | **Passed** | FR-06, 07, 09 |
| 4 Developer experience and demo | **Passed** | FR-10, 12 |
| 5 Core verification and delivery | **Passed**, benchmark to be rerun on final code | FR-11 |
| 6 Agent context reliability | In progress | FR-15, 16 |
| 7 Observability and agent evaluation | Not started | FR-17 |
| 8 Release | Not started | optional FR-13, 14, 18, 19 |

## Environment and versions

- Java 21 (Temurin), Spring Boot 4.2.1, springdoc 3.3.1 (built against Boot 4.2), Testcontainers 2.0.5,
  PostgreSQL 17, Redis 7.4, Python 3.13, Node 22.
- The backend needs `JAVA_HOME` to point to a JDK 21.
- `scripts/test-backend.sh` runs unit and integration tests in parallel, reuses the test containers between runs and
  builds outside the repository on Windows. CI uses plain `./mvnw verify`.

## Phase 1: Foundation

Verified: `scripts/test-backend.sh` → 11 unit + 10 integration tests, 0 failures.

- **FR-01** immutable revisions, monotonic versions, optimistic `expectedVersion`. Six concurrent writers: one 200, five 409.
- **FR-02** immutable recipes, persisted transitive closure (diamond deduplicated). Unknown, foreign, duplicate, empty and
  oversized inputs rejected with the graph unchanged.
- Minimal build runs through the real publication transaction, not a temporary shortcut.

Decisions and why:

- **Plain SQL (`JdbcClient`), no JPA.** The guarantees live in lock order and single-statement snapshots. An ORM decides when
  SQL runs, which hides exactly what must be reviewed. Cost: more hand-written SQL.
- **One SQL view, `artifact_revision_status`, defines freshness.** Every reader uses it, so the rule cannot drift.
- **The database enforces lineage shape.** Composite foreign keys stop a revision from naming an undeclared input or another
  workspace's data, and triggers reject updates to published rows. Application bugs then fail loudly.
- **Cycles cannot be expressed.** A recipe can only name artifacts that already exist, and recipes never change.
- **Checkpoints instead of sleeps.** Race tests stop a thread at a named point, so each interleaving is chosen, not hoped for.

Additions beyond the API table: `POST/GET /api/v1/workspaces` (something has to create workspaces; demos use a new one per run
instead of a destructive reset endpoint).

## Phase 2: Consistency engine

Verified: `scripts/test-backend.sh` → 12 unit + 29 integration tests, 0 failures.

- **FR-03** complete manifests plus direct inputs; an incomplete manifest is never served.
- **FR-04** version, pointer and event commit together. A crash injected before commit leaves none of them.
- **FR-05** only descendants rebuild; unaffected revision IDs and attempt counts are unchanged; an event dispatches once.
- **FR-07** a late v1 build is rejected both before dispatch (`STALE_INPUT`) and after it (`STALE_GENERATION`).
- **FR-08** an update that commits between fetching bytes and the final check still blocks the read.

Decisions and why:

- **Two independent write fences.** The generation says "a newer build is wanted", but it only moves when the dispatcher runs.
  The version check covers the gap between a source commit and its dispatch.
- **The final read check is one SQL statement.** Under READ COMMITTED every statement gets its own snapshot, so two statements
  could each look fine and still disagree. One statement cannot.
- **Processing holds no locks.** An LLM call can take seconds. Holding row locks that long would block source updates, so work
  runs unlocked and the short publication transaction re-checks everything.

Test-harness bug found and fixed: parallel test JVMs were silently sharing one database. Each JVM now uses a database named
after its process ID and holds a connection to it.

## Phase 3: Reliability under concurrency

Verified: `scripts/test-backend.sh` → 12 unit + 46 integration tests, 0 failures.

- **FR-06** parallel claims never overlap; an expired lease is taken over; the old token can neither publish nor change the new
  attempt; retries are bounded; a job that keeps killing workers is parked.
- **FR-07** a lease that expires *during* publication rolls the whole publication back.
- **FR-09** Redis warm, corrupted, emptied or cut off never yields an old payload. With PostgreSQL cut off, reads return 503 even
  when Redis has the bytes. Tests cut real TCP connections through a small proxy.

The tests were tested: removing the version fence, the lease fence or the read guard each made the suite fail. The first version of
the concurrency run did **not** notice the missing read guard (its readers saw only `MISSING`). It was rewritten and now does.

## Phase 4: Developer experience and demo

- **FR-10** job, event, graph and metrics endpoints; console on real state; race demo (about 4 s on an idle machine).
- **FR-12** Python client whose result types carry content only when fresh. 15 tests.
- `scripts/worker_crash_test.py` kills a real worker container: attempts end as `LEASE_LOST,SUCCEEDED`, one revision.
- Console: 8 tests, type check, lint and build pass. Checked in a browser in several states. Tokens stay on the server.

Decisions: demo pauses live in a `demo` Spring profile, not in the public API. Blocked reads reach the timeline through a small
asynchronous queue that drops entries under pressure, so logging can never slow or change a read.

## Phase 5: Core verification and delivery

- **FR-11** benchmark with sparse and dense graphs, 3 strategies, 3 repetitions, raw reads kept: `benchmarks/results/`.
- The first smoke run was discarded: client construction (768 ms each) and a cold JVM were inside the measured window.
- The numbers led to a fix: jobs were queued in random ID order, so children were often claimed before their parents. They are now
  queued parents first. **The recorded results predate this fix** and must be rerun.
- CI workflow written. It has **not** run on GitHub, because nothing has been pushed.
