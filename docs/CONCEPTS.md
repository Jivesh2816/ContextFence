# How ContextFence works, and how to explain it

For readers who know basic SQL. Each section names the code to open.

## The problem in one example

A clinic's policy says intake opens at 8 AM. An AI pipeline extracts the hours, writes a summary, and caches an answer. The clinic
changes the policy to 9 AM. The document is now right, and the cached answer is wrong. Worse: a slow job that read the *old*
document may finish *after* the change and overwrite a newer answer.

ContextFence guarantees one narrow thing: a payload it returns was built from the version of every source that was current at the
moment of a specific database check. It does not promise that the source is true or that a model used it well.

## Three numbers people mix up

| | Question it answers | Changes when | Code |
|---|---|---|---|
| **Source version** | Which text? | Somebody edits the source | `SourceService.update` |
| **Generation** | Which build of this artifact is wanted? | The dispatcher (or a manual rebuild) asks for a new one | `OutboxDispatcher` |
| **Lease token** | Which worker attempt owns this job right now? | Each claim | `JobQueue.claim` |

They fence off different mistakes. The version catches old *inputs*. The generation catches superseded *requests*. The token
catches a *worker* that was presumed dead and came back.

## Transactional outbox

"Save the new version, then send a message" has a gap: a crash in between loses the message. Instead the event is a row, written in
the same transaction as the version. Either both exist or neither does. The dispatcher reads rows later and marks them processed in
the same transaction that creates the jobs.

*Alternative:* Kafka. It adds a second system that cannot commit together with PostgreSQL, so an outbox would still be needed.

## Direct and transitive lineage

An answer built from a summary built from a document has one direct input and depends on the document transitively. Each revision
stores both: parents, to explain where it came from, and the full list of leaf source versions (the *manifest*), to check
freshness with one comparison instead of a walk up the graph. The set of expected leaves is computed once at registration, which
also turns "who is affected by this change?" into an index lookup.

## Why invalidating the cache is not enough

Invalidation is a message, and messages arrive late. Between the commit and the invalidation, a cache hit is wrong. After it, a slow
job can write the old value back. So the cache here is only allowed to answer "what are the bytes of revision R?". Those bytes never
change. "Is R current?" always goes to PostgreSQL. See `GuardedReadService` and `RedisPayloadCache`.

## Why the final check is one SQL statement

PostgreSQL's READ COMMITTED gives every *statement* its own snapshot. Checking the pointer in one statement and the versions in
another could combine two different moments into a state that never existed. One statement sees one moment. That moment is the
*linearization point*: the read behaves as if it happened exactly then.

A read that overlaps an update may see the state just before it. That is correct, not a bug: neither happened first.

## Why processing holds no locks, and what makes that safe

A model call can take seconds. Holding row locks that long would block source edits. So a worker pins its inputs in a short
snapshot, computes with no transaction open, and then publishes in a short transaction that locks sources, definition and job and
checks everything again. This is optimistic concurrency: work first, verify at the end, throw the result away if the world moved.

Locks are always taken in the same order (sources by ID, then definition, then job). Two transactions that take locks in opposite
orders can wait for each other forever. PostgreSQL would abort one, and `Tx.write` retries, but a fixed order avoids most of it.

## Leases, and why expiry alone is not a fence

If a worker dies, someone else must take its job, so ownership has a deadline and a heartbeat extends it. But a paused worker does
not know that its lease ran out. Checking the token and the deadline inside the publication transaction, on the database clock, is
what stops it. Processing is therefore *at least once*, and publication *at most once* per generation.

## What it costs

- **Availability.** After a change, dependent artifacts are blocked until rebuilt. The benchmark reports this next to safety.
- **A database query per read.** Redis saves loading bytes, not the check. With small payloads that saving is small.
- **Hot sources.** Publications that share a source take turns, because each locks the source row.

## Questions to expect

**Isn't this just cache invalidation?** Invalidation tells caches that something changed. This makes serving and publishing depend on
proof that nothing did.

**Exactly once?** No. A processor can run twice. The unique key on (artifact, generation) and the job lock make a second publication
impossible.

**What if PostgreSQL is down?** Reads return 503, even if Redis has the bytes. Without the authority there is no proof.

**What would you change at scale?** Partition by workspace, replace polling with `LISTEN/NOTIFY`, add read replicas only for
metadata (a replica may lag, so never for the freshness check), and measure before adding a broker.

**How do you know the tests work?** Each fence was removed on purpose to see the suite fail. That showed one stress test could not
fail, and it was fixed.
