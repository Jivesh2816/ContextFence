# ContextFence progress log

Resumable record of what is built **and verified**. Specs: [PRD.md](PRD.md), [DESIGN.md](DESIGN.md).

| Phase | Status | Requirements |
|---|---|---|
| 1 Foundation | **Passed** | FR-01, FR-02 |
| 2 Consistency engine | **Passed** | FR-03, 04, 05, 07, 08 |
| 3 Reliability under concurrency | **Passed** | FR-06, 07, 09 |
| 4 Developer experience and demo | **Passed** | FR-10, 12 |
| 5 Core verification and delivery | **Passed** | FR-11 |
| 6 Agent context reliability | **Passed** | FR-15, 16 |
| 7 Observability and agent evaluation | **Passed** | FR-17 |
| 8 Release | **Verified locally and in CI** | FR-13, 14, 18, 19 deferred |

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
  queued parents first. The benchmark was rerun in Phase 8, after this fix.
- CI workflow written. First run on GitHub: see the release review.

## Phase 6: Agent context reliability

- **FR-16** `POST /context/revalidate` checks 1 to 32 exact revisions in one SQL statement. 10 integration tests: committed update
  before dispatch, rebuilt and replaced revisions, partial staleness, broken lineage, overlapping update, foreign handles, outage.
- **FR-15** `integrations/mcp`: four read-only tools over stdio. 9 protocol tests against a real server subprocess with a scripted API.
- `scripts/run-agent-demo.sh`: reject, discard, recompute, answer; abstain while PostgreSQL is stopped; recover. Uses real MCP and
  the real stack. Transcript: `docs/evidence/agent-demo.json`.
- Console: agent checks on the timeline page, built only from what the API observed.

## Phase 7: Observability and agent evaluation

- **FR-17** spans for update, dispatch, job attempt, processor, publication, read and revalidation. Queued work starts its own trace
  and links to its cause (migration V2). Recorded run: `docs/evidence/agent-trace.txt`.
- Tests cover the chain, no duplicate server spans, no content or credentials in spans, malformed trace headers and a stuck exporter.
  The agent demo also passed with the collector stopped.
- Agent evaluation (`benchmarks/results/agent`): with a forced update, 40 of 40 obsolete answers without revalidation, 0 of 40 with it.
  Updates during or after the check are outside the guarantee and reported separately.

Decisions: Micrometer for HTTP spans plus manual domain spans, not the Java agent, so nothing is recorded twice. Redis command spans
are switched off. Prometheus stays the only metrics path.

## Phase 8: Local release

Verified from a fresh clone with new volumes and a new Python environment:

| Check | Result |
|---|---|
| `cd backend && ./mvnw -B verify` | 12 unit + 64 integration tests, 0 failures |
| `pytest sdk/python integrations/mcp`, `pytest benchmarks`, `ruff check` | 30 and 7 passed, clean |
| `scripts/run-demo.sh`, `scripts/run-agent-demo.sh --trace`, `scripts/worker_crash_test.py` | passed |
| `scripts/run-benchmark.sh smoke` and `agent --repetitions 3` | passed |
| Console image build | passed. In the working copy: 12 tests, type check and lint |

### Benchmark runs

The published results come from commit b6deb5c with a clean working tree. They replace a run of commit 80640c4 that was labelled
`+uncommitted`, because the report formatter had been edited during it. Both runs measured the same strategies and settings:

| Dense graph | Obsolete, TTL | Obsolete, guarded | Current reads (TTL / everything / selective) | Runs per update (same order) | Recovery p95, selective |
|---|---:|---:|---:|---:|---:|
| 80640c4+uncommitted | 41.1% | 0 | 58.9 / 44.3 / 79.3% | 24.6 / 21.6 / 31.6 | 6.5 s |
| b6deb5c | 41.6% | 0 | 58.4 / 48.3 / 79.9% | 24.6 / 31.2 / 29.8 | 10.0 s |

Safety and availability agree. Processor runs and recovery time vary too much between runs to rank the two guarded strategies by them.

## Release review

- **History.** Before publication the commit history was filtered to remove a private email address and personal notes. The commits, their
  dates, messages and code are unchanged otherwise. Commit IDs quoted in files were translated to match.

- **Secrets and history.** gitleaks over all commits: one hit, the documented local default `local-demo-reader` in a README example.
- **Known vulnerabilities.** `npm audit` and the OSV database (188 Python and Java packages): none on 2026-12-30.
- **Fixed, security.** Request bodies had no overall limit, so even a read token could send an arbitrarily large one to the
  revalidation route. Now 2 MiB, also for chunked requests. A template could multiply its inputs without bound; processor output is
  now capped at 1 MiB. The console's demo controls also check for a loopback `Host`, which stops DNS rebinding.
- **Fixed, portability.** `mvnw` and all but one script were committed without the executable bit, so the quick start would have failed on
  Linux and macOS. One sequence diagram in DESIGN.md did not render.
- `scripts/test-backend.sh` afterwards: 13 unit + 65 integration tests, 0 failures.
- **GitHub Actions**, first run (in the private development repository), all four jobs passed: 13 + 65 backend, 13 console, 30 client and MCP, 7 benchmark tests,
  then the race demo, worker kill, traced agent demo, smoke benchmark and short agent evaluation on Linux.

### The stuck concurrency test

One full run on a machine with almost no free memory ended with `ConcurrencyStressIT` hanging. The test then hid its own reason.

- **Evidence kept from that run.** All 45 updates up to the end of the third burst had committed, none after it. Every job later
  finished, with no dead letter. So the writers stopped at the point where the test waits for the system to catch up (at most 20 s
  then). The log shows Redis timeouts for minutes and a failed database connection in the same period.
- **Reproduced.** With PostgreSQL and Redis limited to 0.05 CPU the same wait runs out. The test now prints why: reads were still
  correctly blocked as `STALE`, all three rebuilds were `RUNNING` on their first attempt, no event was pending. At 0.3 CPU it passes
  in 44 s, and unthrottled it passed 12 of 12 times at about 8 s each.
- **Conclusion.** Very likely a time limit in the test that a starved machine cannot meet, not a consistency error or a lost job. This is
  **not proven for the original run**, because its exception was never recorded.
- **Changed.** The limit is 60 s, and a failure reports the errors of all threads, the last answer and the unfinished jobs.

## Web interface upgrade

Branch `feature/product-experience`. The backend, SDK, MCP server, benchmarks and their results are unchanged.

| Phase | Result |
|---|---|
| 1 Foundation | Tailwind CSS 4, shadcn/ui, Lucide, GSAP. One set of color, type and status tokens for light and dark. |
| 2 Homepage | Interactive before/after comparison, causes, protections, measured results next to their limits, what is not promised. |
| 3 Walkthrough | Seven steps with an animated dependency diagram. Illustration and live mode share the picture, not the data. |
| 4 Live demo | Seven real actions, each with purpose, mechanism, reason and the backend's answer including raw responses. |
| 5 Console | All views kept. New: artifact list, revisions, rejected results, guarded reads, agent checks, expandable details, explained terms. |
| 6 Learn | Architecture diagram, change sequence, version/generation/lease model to try, storage roles, workers, agents, the remaining gap. |
| 7 Validation | See below. |

Decisions:

- **URLs.** `/graph`, `/activity`, `/artifacts/{id}`, `/demo` and `/benchmark` are unchanged. The overview moved from `/` to `/console`;
  `/?ws=...` redirects there.
- **No Vanta.js.** It would add three.js and a permanent WebGL animation that explains nothing.
- **GSAP is not open source.** Its license is free of charge and fits this use. It is listed in THIRD_PARTY.md.
- **Live mode never falls back to the illustration.** Without a backend it says so. An answer that does not fit the story is shown as unexpected.
- **The demo has its own scenario.** It uses closing time 8 PM to 9 PM. The Python demos keep their fixtures.
- **New demo actions use existing API routes.** Reading and revalidating use the read token, as an application would. The update step refuses to
  run if the worker is no longer frozen, because the race would not happen.
- **Not shown, because the API does not return it:** lease tokens, the list of attempts, and revisions older than the last 200 events of an artifact.

Found and fixed on the way:

- One live step failed when a single poll ran into its 5 s limit on a machine short of memory, although the backend had recorded the rejection.
  Waiting now survives a lost answer, and errors appear next to the button.
- The accessibility checks found labels that did not match the visible text, tables that could not be scrolled by keyboard, and low contrast.

Verified on 2026-12-31:

| Check | Result |
|---|---|
| Console unit tests, type check, lint, production and container build | 43 passed, clean |
| Browser tests without a backend (12 pages, light and dark, 1280 and 375 px, loading, empty, unknown and failing states) | 36 passed |
| Browser tests against the running containers | 3 passed |
| `scripts/test-backend.sh` | 13 unit + 65 integration tests, 0 failures |
| Python client, MCP and benchmark tests, `ruff check` | 21 + 9 + 7 passed, clean |
| Race demo, worker kill, agent demo, smoke benchmark, short agent evaluation | all five passed |

The browser tests ran in Microsoft Edge here; CI runs them in Chromium. The first CI run passed the backend, console and Python jobs. The
end-to-end job stopped before its browser tests, because the console container had no health check and the first request came too early.
It has one now, and CI waits for it.
Firefox, Safari and screen readers were not tested.

## Open points

- In another run a request right after a simulated outage got a 503. That is fail-closed and correct (the pool can still hand out a
  dead connection), so the outage tests now require recovery within 10 s instead of a perfect first request.
- FR-13 (cloud), FR-14 (real processor), FR-18 (semantic classifier) and FR-19 (more adapters) are deferred. The first three need
  accounts or money.
- On a machine with 8 GB of RAM, run one heavy job at a time. Otherwise timeouts and slow builds appear that are not product bugs.
- The original cause of the stuck concurrency run is inferred, not proven (see above).
