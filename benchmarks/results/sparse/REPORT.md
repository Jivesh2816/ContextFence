# Benchmark: sparse graph

Generated 2026-12-30T23:32:30+00:00 from commit `80640c4+uncommitted`. Do not edit; rerun `./scripts/run-benchmark.sh sparse`.

## Results

| | TTL cache, unguarded | Guarded, rebuild everything | ContextFence, selective rebuild |
|---|---:|---:|---:|
| Obsolete payloads / eligible payloads | 292 / 6,414 (4.6%) | 0 / 3,107 (0.0%) | 0 / 4,389 (0.0%) |
| Reads answered with current data | 95.4% | 90.5% | 99.1% |
|   range over repetitions | 93.7%–96.8% | 87.0%–92.4% | 98.2%–99.7% |
| Reads blocked as stale | 0 of 6,414 | 327 of 3,439 | 39 of 4,430 |
| Missing or unavailable | 0 | 0 | 0 |
| Rebuilds requested per update | n/a | 100.0 | 4.1 |
| Processor executions per update | 24.3 | 23.4 | 4.1 |
| Commit to all affected fresh, p50 ms | n/a | 7,446 | 386 |
| Commit to all affected fresh, p95 ms | n/a | 14,405 | 925 |
| Late results rejected | 0 | 33 | 0 |
| Publications per second | 16.2 | 14.7 | 2.7 |

An update affected 4.1 of 100 artifacts on average. Rebuilding everything ran the processor 5.7 times as often as selective rebuild.

Executions can be lower than requests: a job whose generation is already outdated when a worker picks it up is dropped without running. A strategy that falls behind therefore *looks* cheaper per update while its artifacts stay blocked for longer. Read the execution row together with recovery and availability.

## Guarded read latency

Sequential HTTP requests for fresh artifacts, measured in the Python client.

| Cache state | Samples | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
| Redis warm | 1,000 | 6.7 | 10.78 | 17.42 |
| Redis emptied before each round | 1,000 | 11.2 | 19.71 | 35.15 |
| Redis stopped | 1,000 | 9.87 | 20.92 | 110.22 |

## Setup

- 20 sources, 100 artifacts in 3 levels, seed 20261230, 3 repetitions with rotated order and a new workspace each
- 8 source updates per run, one every 1.5 s; 4 readers, 20 ms pause between reads
- One unrecorded warm-up run before the first measurement
- 2 executor threads, 20 ms simulated cost per processor execution
- TTL baseline: 5 s time to live
- Intel64 Family 6 Model 154 Stepping 4, GenuineIntel, 12 logical CPUs, Windows 11; Docker 29.7.2 with 12 CPUs and 3.7 GiB

## How to read this

- A payload is *obsolete* if it contains an older source version than one whose update was acknowledged before the read started. The check reads the payload text itself, not the reported metadata.
- Payloads returned while a relevant update was in flight are ambiguous and excluded from that rate: 0 (ttl), 5 (global), 2 (selective).
- Blocked reads are the price of the guarantee. They are counted against availability, not hidden.
- Recovery is measured by polling every 50 ms. An overlapping later update extends it.
- The TTL baseline runs inside the benchmark process. Its latency is not comparable, and it cannot know when it is fresh, so recovery is n/a.
- One laptop, synthetic data, a simulated processor. This compares strategies; it does not predict production.
