# ContextFence progress log

Resumable record of what is built **and verified**. Specs: [PRD.md](PRD.md), [DESIGN.md](DESIGN.md).

| Phase | Status | Requirements |
|---|---|---|
| 1 Foundation | **Passed** | FR-01, FR-02 |
| 2 Consistency engine | In progress | FR-03, 04, 05, 07, 08 |
| 3 Reliability under concurrency | Not started | FR-06, 07, 09 |
| 4 Developer experience and demo | Not started | FR-10, 12 |
| 5 Core verification and delivery | Not started | FR-11 |
| 6 Agent context reliability | Not started | FR-15, 16 |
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
