# Benchmark: sparse graph

Generated 2026-12-31T01:37:23+00:00 from commit `b6deb5c`. Do not edit; rerun `./scripts/run-benchmark.sh sparse`.

## Results

| | TTL cache, unguarded | Guarded, rebuild everything | ContextFence, selective rebuild |
|---|---:|---:|---:|
| Obsolete payloads / eligible payloads | 298 / 6,386 (4.7%) | 0 / 3,054 (0.0%) | 0 / 4,602 (0.0%) |
| Reads answered with current data | 95.3% | 91.0% | 99.1% |
|   range over repetitions | 93.6%–96.6% | 87.2%–93.1% | 98.7%–99.5% |
| Reads blocked as stale | 0 of 6,386 | 301 of 3,358 | 40 of 4,644 |
| Missing or unavailable | 0 | 0 | 0 |
| Rebuilds requested per update | n/a | 100.0 | 4.1 |
| Processor executions per update | 24.3 | 21.2 | 4.1 |
| Commit to all affected fresh, p50 ms | n/a | 7,786 | 424 |
| Commit to all affected fresh, p95 ms | n/a | 14,966 | 1,119 |
| Late results rejected | 0 | 38 | 0 |
| Publications per second | 16.2 | 13.1 | 2.7 |

An update affected 4.1 of 100 artifacts on average. Rebuilding everything ran the processor 5.2 times as often as selective rebuild.

Executions can be lower than requests: a job whose generation is already outdated when a worker picks it up is dropped without running. A strategy that falls behind therefore *looks* cheaper per update while its artifacts stay blocked for longer. Read the execution row together with recovery and availability.

## Guarded read latency

Sequential HTTP requests for fresh artifacts, measured in the Python client.

| Cache state | Samples | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
| Redis warm | 1,000 | 5.21 | 8.22 | 10.65 |
| Redis emptied before each round | 1,000 | 6.29 | 10.33 | 12.65 |
| Redis stopped | 1,000 | 4.81 | 9.9 | 18.02 |

## Setup

- 20 sources, 100 artifacts in 3 levels, seed 20261230, 3 repetitions with rotated order and a new workspace each
- 8 source updates per run, one every 1.5 s; 4 readers, 20 ms pause between reads
- One unrecorded warm-up run before the first measurement
- 2 executor threads, 20 ms simulated cost per processor execution
- TTL baseline: 5 s time to live
- Intel64 Family 6 Model 154 Stepping 4, GenuineIntel, 12 logical CPUs, Windows 11; Docker 29.7.2 with 12 CPUs and 3.7 GiB

## How to read this

- A payload is *obsolete* if it contains an older source version than one whose update was acknowledged before the read started. The check reads the payload text itself, not the reported metadata.
- Payloads returned while a relevant update was in flight are ambiguous and excluded from that rate: 0 (ttl), 3 (global), 2 (selective).
- Blocked reads are the price of the guarantee. They are counted against availability, not hidden.
- Recovery is measured by polling every 50 ms. An overlapping later update extends it.
- The TTL baseline runs inside the benchmark process. Its latency is not comparable, and it cannot know when it is fresh, so recovery is n/a.
- One laptop, synthetic data, a simulated processor. This compares strategies; it does not predict production.
