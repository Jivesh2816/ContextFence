# ContextFence

[![CI](https://github.com/Jivesh2816/ContextFence/actions/workflows/ci.yml/badge.svg)](https://github.com/Jivesh2816/ContextFence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Version-aware context reliability for AI applications. When a source document changes, ContextFence knows which summaries,
extractions and answers were derived from it, stops serving them at once, rebuilds only those, and keeps slow jobs from publishing
results built from the old text.

![A clinic changes its closing time from 8 PM to 9 PM. One AI app keeps answering 8 PM, the other blocks the old answer.](docs/images/home.png)

It is a Java and PostgreSQL backend with a Python client, read-only MCP tools for agents, and a web interface: a guided walkthrough for everyone and a console for engineers. It is not a chatbot or a vector database.

**Status:** version 0.1, a tested reference implementation. It has not run in production.
[Benchmark](#benchmark) · [Concepts](docs/CONCEPTS.md) · [Design](DESIGN.md) · [Security](SECURITY.md) · [Known limits](#known-limits)

## Try it

Needs Docker with Compose, Bash (Git Bash on Windows) and Python 3.11+. No API keys, no paid services, fictional documents only.

```bash
./scripts/run-demo.sh          # start the stack and run the race demo
./scripts/run-agent-demo.sh    # an agent over MCP discards an answer whose context went stale
docker compose up -d --build   # add the web interface at http://localhost:3000
```

The demo holds a worker that has pinned version 1 of a policy, commits version 2, and checks each claim against the live system:

```text
3. The source moves to version 2 while the dispatcher is paused
   ok  v2 committed
   ok  the very next read is STALE, before anything was invalidated or rebuilt
4. The late v1 worker finishes
   ok  its publication is rejected: STALE_INPUT
   ok  the v1 result never became readable
5. The dispatcher resumes and only affected artifacts are rebuilt
   ok  answer is FRESH again, built from v2
   ok  return-answer kept its revision: no unnecessary work
```

## The web interface

| Page | For | Needs the backend |
|---|---|---|
| `/` | What goes wrong without ContextFence, what it does, what was measured | no |
| `/walkthrough` | The story of one changed closing time in seven steps. *Illustration* is a drawn example, *Live system* sends real requests | only for *Live system* |
| `/demo` | Forcing the race yourself: what you do, what happens inside, why it matters, and the backend's own answer | yes |
| `/console` | Dependency graph, artifacts and revisions, jobs, rejected results, guarded reads, agent checks | yes |
| `/benchmark` | All recorded results with method and limits | no, reads the result files |
| `/learn` | Architecture and concepts, with links to the code | no |

| Guided walkthrough | Live demo |
|---|---|
| ![Step five: the late result of a slow worker is refused](docs/images/walkthrough.png) | ![A blocked read, reported by the backend, next to the dependency graph](docs/images/live-demo.png) |

![The engineering console in dark mode](docs/images/console.png)

Live results always come from the backend. When it is not running, the live pages say so and show no example data in its place. The buttons
that change something work only while `CONTEXTFENCE_DEMO_CONTROLS` is on, and only from the same computer, opened as `localhost`.
A frozen worker lets go by itself after 60 seconds.

To work on it: `cd console && npm ci && npm run dev`, with `CONTEXTFENCE_READ_TOKEN=local-demo-reader` set. For the demo buttons also set
`CONTEXTFENCE_ADMIN_TOKEN=local-demo-admin` and `CONTEXTFENCE_DEMO_CONTROLS=true`.

## Use it

```python
from contextfence import ContextFenceClient, Fresh

with ContextFenceClient("http://127.0.0.1:8080", workspace_id, token) as cf:
    result = cf.get_artifact(answer_id)
    if isinstance(result, Fresh):
        prompt_context = result.text          # built from result.source_versions
    else:
        decline(result)                       # Stale, Missing or Unavailable: there is no content to misuse
```

```bash
curl -H "Authorization: Bearer local-demo-reader" localhost:8080/api/v1/workspaces/$WS/artifacts/$ID
# 200 FRESH with payload | 409 STALE | 202 MISSING | 503 UNAVAILABLE, all without payload
```

The API is documented at http://localhost:8080/docs while the stack runs.

## Use it from an agent

A guarded read is only as good as the moment it happened. An agent may think for ten seconds, and the policy can change in those
ten seconds. So it keeps the handle (artifact and revision ID) of everything it read and checks exactly those handles right before
it answers:

```python
contexts = [cf.get_artifact(id) for id in needed]          # each one has to be Fresh
draft = model(contexts)
if isinstance(cf.revalidate_context(c.handle for c in contexts), Valid):
    answer(draft)
else:
    discard(draft)                                          # read again and prepare a new answer, or say you cannot
```

The same calls are available as four read-only MCP tools: `get_fresh_context`, `check_context_version`, `get_data_provenance` and
`revalidate_context`. Example client configuration:

```json
{
  "mcpServers": {
    "contextfence": {
      "command": "contextfence-mcp",
      "env": {
        "CONTEXTFENCE_API_URL": "http://127.0.0.1:8080",
        "CONTEXTFENCE_WORKSPACE_ID": "<workspace UUID>",
        "CONTEXTFENCE_READ_TOKEN": "local-demo-reader"
      }
    }
  }
}
```

Install it with `pip install -e sdk/python -e integrations/mcp`. Workspace and token belong to the server process. No tool accepts
them, so a model can neither see nor change them.

## How it works

```mermaid
flowchart LR
    Agent[AI agent] -->|stdio| MCP[MCP server, read-only]
    App[AI application] --> SDK[Python client]
    MCP --> SDK
    SDK -->|HTTP| API[API]
    Console[Web interface] --> API
    API -->|every freshness decision| PG[(PostgreSQL: the only authority)]
    API <-->|immutable bytes| R[(Redis)]
    W[Worker: dispatcher and executors] -->|jobs, guarded publication| PG
    W -.->|fills cache| R
    W --> P[Processor]
```

1. A source update commits the new version and an outbox event in one transaction.
2. From that commit on, reads of dependent artifacts are blocked. Every read ends with one SQL statement that compares the
   artifact's complete source-version manifest with the current versions.
3. The dispatcher turns the event into jobs for exactly the affected artifacts.
4. A worker pins its inputs in one snapshot, processes them without holding locks, and publishes in a short transaction that
   re-checks lease, generation and every source version.

[docs/CONCEPTS.md](docs/CONCEPTS.md) explains the reasoning in plain language. [DESIGN.md](DESIGN.md) is the full contract.

## What is guaranteed, and what is not

**Guaranteed:** a returned payload was built from the current version of every source it depends on, as of the database snapshot
that validated it. An outdated build cannot be published after a newer source version has committed.

**Not guaranteed:** that the source is true, that a model used the content correctly, or that nothing changes after the check. A
client that stores a payload and reuses it later without revalidating is outside the guarantee. A read that overlaps an update may see the state just
before it. The price is availability: affected artifacts are blocked until they are rebuilt.

Revalidation moves the check closer to the answer. It does not remove the last gap: a source can still change between the check and
the reply, and the service cannot know about inputs that an agent does not declare.

## Benchmark

<!-- results:start -->
| Graph | Strategy | Obsolete payloads | Reads answered with current data | Executions per update | Recovery p95 |
|---|---|---:|---:|---:|---:|
| [sparse](benchmarks/results/sparse/REPORT.md) | TTL cache, unguarded | 298 of 6,386 (4.7%) | 95.3% | 24.3 | n/a |
| [sparse](benchmarks/results/sparse/REPORT.md) | Guarded, rebuild everything | 0 of 3,054 (0.0%) | 91.0% | 21.2 | 15.0 s |
| [sparse](benchmarks/results/sparse/REPORT.md) | ContextFence, selective rebuild | 0 of 4,602 (0.0%) | 99.1% | 4.1 | 1.1 s |
| [dense](benchmarks/results/dense/REPORT.md) | TTL cache, unguarded | 2,649 of 6,366 (41.6%) | 58.4% | 24.6 | n/a |
| [dense](benchmarks/results/dense/REPORT.md) | Guarded, rebuild everything | 0 of 1,955 (0.0%) | 48.3% | 31.2 | 15.3 s |
| [dense](benchmarks/results/dense/REPORT.md) | ContextFence, selective rebuild | 0 of 3,185 (0.0%) | 79.9% | 29.8 | 10.0 s |

One laptop, 100 artifacts, simulated 20 ms processor, commit b6deb5c.

**The dense graph is the unfavourable case.** One update affects 34 of 100 artifacts there, so rebuilding selectively saves little or nothing: 29.8 processor runs per update, against 31.2 for rebuilding everything and 24.6 for the TTL cache. ContextFence also blocks 20% of reads until the rebuilds finish.
<!-- results:end -->

The order of the last two is not stable. An [earlier run](PROGRESS.md#benchmark-runs) of the same dense benchmark measured 31.6 runs for
ContextFence and 21.6 for rebuilding everything. A strategy that falls behind drops outdated jobs unrun, which makes it look cheaper.

These numbers compare strategies on one machine with synthetic data and a simulated processor. They do not predict production.
Rerun with `./scripts/run-benchmark.sh sparse dense` (about six minutes). Methods and limits are in each report.

<!-- agent:start -->
An agent that reads over MCP, with a source change forced between its read and its answer:

| Agent | Obsolete answers | Discarded and recovered | Answers with the database down | Added by the check, p50 / p95 |
|---|---:|---:|---:|---:|
| Trusts its first read | 40 of 40 | 0 | 3 of 3 | none |
| Revalidates before answering | 0 of 40 | 40 | 0 of 3 | 23 / 37 ms |

**The remaining race:** a change right *after* the check still gets through (20 of 20 answers were obsolete), and one *during* the check usually does (17 of 20). [Report](benchmarks/results/agent/REPORT.md).
<!-- agent:end -->

## Tracing

`./scripts/run-agent-demo.sh --trace` adds a local [Jaeger](https://www.jaegertracing.io/) (http://localhost:16686) and exports the
OpenTelemetry traces of the run. [This recorded run](docs/evidence/agent-trace.txt) shows both sides of the race:

```text
trace 6733bd0a   agent -> MCP tool -> HTTP -> contextfence.context.revalidate  STALE SOURCE_VERSION_CHANGED
trace ba43ce92   contextfence.source.update  intake-hours  v2
trace 72da3843   contextfence.dispatch                      ^ caused by contextfence.source.update
trace 0f2ab409   contextfence.job.attempt  hours  PUBLISHED ^ caused by contextfence.dispatch
trace a8470a1f   contextfence.artifact.publish  REJECTED STALE_INPUT
```

Tracing is off unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Spans carry IDs, versions and outcomes, never content. With the
collector down or hanging, spans are dropped and nothing else changes.

## Tests

| Command | Covers |
|---|---|
| `./scripts/test-backend.sh` | Unit and integration tests against real PostgreSQL and Redis: races at exact checkpoints, cut connections, crash recovery, a seeded concurrency run. Needs JDK 21. `cd backend && ./mvnw verify` does the same without the speed-ups. |
| `$(./scripts/python-env.sh) -m pytest sdk/python` | Python client |
| `$(./scripts/python-env.sh) -m pytest integrations/mcp` | MCP tools, through a real stdio session |
| `$(./scripts/python-env.sh) -m pytest benchmarks` | The judges of the benchmark and the agent evaluation |
| `$(./scripts/python-env.sh) scripts/worker_crash_test.py` | Kills a real worker container mid-build |
| `cd console && npm test && npm run build` | Web interface: logic, access rules of the demo route, build |
| `cd console && npm run test:ui` | After a build: every page in a browser without a backend, light and dark, desktop and phone, with accessibility checks. Once: `npx playwright install chromium` |
| `cd console && UI_LIVE_URL=http://localhost:3000 npm run test:ui` | Live demo, live walkthrough and console against the running stack |

## Prior art

Cache invalidation, lineage, incremental indexing and durable queues are established ideas.
[AWS Labs' incremental knowledge-base indexing](https://github.com/awslabs/unified-kg-rag-on-aws/blob/main/docs/design/incremental.md)
updates indexes incrementally, and [Graphiti](https://github.com/getzep/graphiti) builds temporal graphs with provenance.
ContextFence has a narrower goal: a small, testable contract for derived artifacts, enforced both when
they are published and when they are read.

## Known limits

- Not built, by choice: cloud deployment, a processor that calls a real model, and a classifier for the meaning of a change.
- Built and measured on one machine. No production deployment, high availability, backup or multi-region story.
- Two static roles (admin and reader), not user accounts. Read tokens can be limited to workspaces.
- Recipes are immutable; changing one means registering a new artifact. Sources cannot be deleted.
- The included processors are deterministic text transformations that stand in for model calls.
- Publications that share a source are serialized on that source's row.
- The `demo` worker profile has fault controls. They need the admin token and must stay out of shared deployments.

## Repository layout

| Path | Contents |
|---|---|
| `backend/` | Java 21 and Spring Boot service, one image that runs as API or worker |
| `sdk/python/`, `integrations/mcp/` | Python client and MCP server |
| `console/` | Next.js web interface: homepage, walkthrough, live demo, console, Learn |
| `examples/`, `scripts/` | Demos and the commands used above |
| `benchmarks/` | Benchmark, agent evaluation, raw results |
| `PRD.md`, `DESIGN.md`, `PROGRESS.md` | Requirements, design contract, record of what was built and verified |

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md). ContextFence is available under the [MIT license](LICENSE).
Dependencies keep their own licenses, listed in [THIRD_PARTY.md](THIRD_PARTY.md) where they differ from the usual permissive ones.
