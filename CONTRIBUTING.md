# Contributing

Bug reports with a failing test are the most useful contribution. For a larger change, please open an issue first.

## Setup

Docker, JDK 21, Node 22 and Python 3.11 or newer. The commands for each part are under *Tests* in the [README](README.md#tests).
CI runs all of them. On a machine with 8 GB of memory, run one heavy job at a time.

## Rules that keep the guarantee intact

1. PostgreSQL alone decides freshness. Redis, traces, metrics and clients never do.
2. The final read check and the revalidation stay one SQL statement each.
3. Locks are taken in one order: sources by ID, then the definition, then the job.
4. Processing holds no locks and no open transaction.
5. When the authority cannot be reached, the answer is "unavailable", never a guess.

A change to consistency code needs a test that forces the interleaving through a checkpoint, not through sleeps. Check that the test
fails without your change.

## Measurements

Files under `benchmarks/results` are generated. Do not edit them, and do not add numbers that no run produced. If a result makes
ContextFence look worse, it belongs in the report too.
