# Benchmark: dense graph

Generated 2026-12-31T01:41:32+00:00 from commit `b6deb5c`. Do not edit; rerun `./scripts/run-benchmark.sh dense`.

## Results

| | TTL cache, unguarded | Guarded, rebuild everything | ContextFence, selective rebuild |
|---|---:|---:|---:|
| Obsolete payloads / eligible payloads | 2,649 / 6,366 (41.6%) | 0 / 1,955 (0.0%) | 0 / 3,185 (0.0%) |
| Reads answered with current data | 58.4% | 48.3% | 79.9% |
|   range over repetitions | 56.2%–62.7% | 45.4%–50.5% | 76.0%–84.9% |
| Reads blocked as stale | 0 of 6,370 | 2,108 of 4,075 | 815 of 4,057 |
| Missing or unavailable | 0 | 0 | 0 |
| Rebuilds requested per update | n/a | 100.0 | 34.2 |
| Processor executions per update | 24.6 | 31.2 | 29.8 |
| Commit to all affected fresh, p50 ms | n/a | 10,450 | 2,349 |
| Commit to all affected fresh, p95 ms | n/a | 15,343 | 10,042 |
| Late results rejected | 0 | 47 | 9 |
| Publications per second | 16.4 | 19.5 | 19.6 |

An update affected 34.2 of 100 artifacts on average. Rebuilding everything ran the processor 1.0 times as often as selective rebuild.

Executions can be lower than requests: a job whose generation is already outdated when a worker picks it up is dropped without running. A strategy that falls behind therefore *looks* cheaper per update while its artifacts stay blocked for longer. Read the execution row together with recovery and availability.

## Guarded read latency

Sequential HTTP requests for fresh artifacts, measured in the Python client.

| Cache state | Samples | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
| Redis warm | 1,000 | 11.89 | 27.63 | 37.85 |
| Redis emptied before each round | 1,000 | 10.38 | 26.1 | 43.5 |
| Redis stopped | 1,000 | 7.07 | 14.69 | 23.78 |

## Setup

- 20 sources, 100 artifacts in 3 levels, seed 20261230, 3 repetitions with rotated order and a new workspace each
- 8 source updates per run, one every 1.5 s; 4 readers, 20 ms pause between reads
- One unrecorded warm-up run before the first measurement
- 2 executor threads, 20 ms simulated cost per processor execution
- TTL baseline: 5 s time to live
- Intel64 Family 6 Model 154 Stepping 4, GenuineIntel, 12 logical CPUs, Windows 11; Docker 29.7.2 with 12 CPUs and 3.7 GiB

## How to read this

- A payload is *obsolete* if it contains an older source version than one whose update was acknowledged before the read started. The check reads the payload text itself, not the reported metadata.
- Payloads returned while a relevant update was in flight are ambiguous and excluded from that rate: 4 (ttl), 12 (global), 57 (selective).
- Blocked reads are the price of the guarantee. They are counted against availability, not hidden.
- Recovery is measured by polling every 50 ms. An overlapping later update extends it.
- The TTL baseline runs inside the benchmark process. Its latency is not comparable, and it cannot know when it is fresh, so recovery is n/a.
- One laptop, synthetic data, a simulated processor. This compares strategies; it does not predict production.
