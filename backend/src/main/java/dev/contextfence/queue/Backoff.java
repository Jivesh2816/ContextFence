package dev.contextfence.queue;

import java.time.Duration;

final class Backoff {
    private Backoff() {}

    /** base, 2*base, 4*base, ... capped at max. {@code attempt} starts at 1. */
    static Duration exponential(Duration base, int attempt, Duration max) {
        long factor = 1L << Math.min(Math.max(attempt - 1, 0), 20);
        Duration delay = base.multipliedBy(factor);
        return delay.compareTo(max) > 0 ? max : delay;
    }
}
