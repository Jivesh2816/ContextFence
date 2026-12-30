package dev.contextfence.queue;

import dev.contextfence.config.ContextFenceProperties;
import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Keeps the lease of a slow but healthy attempt alive, so that leases can be short and crashes are noticed
 * quickly. Losing the lease does not interrupt processing: publication rejects the attempt anyway, and that
 * check has to hold even for work that cannot be cancelled.
 */
@Component
class LeaseHeartbeat {
    private static final Logger log = LoggerFactory.getLogger(LeaseHeartbeat.class);

    private final JobQueue jobs;
    private final Duration interval;
    private final ScheduledExecutorService scheduler =
            Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon().name("lease-heartbeat").factory());

    @Autowired
    LeaseHeartbeat(JobQueue jobs, ContextFenceProperties properties) {
        this(jobs, properties.worker().heartbeat());
    }

    LeaseHeartbeat(JobQueue jobs, Duration interval) {
        this.jobs = jobs;
        this.interval = interval;
    }

    interface Handle extends AutoCloseable {
        @Override
        void close();
    }

    Handle keepAlive(ClaimedJob job) {
        long millis = interval.toMillis();
        ScheduledFuture<?> beat = scheduler.scheduleWithFixedDelay(() -> beat(job), millis, millis, TimeUnit.MILLISECONDS);
        return () -> beat.cancel(false);
    }

    private void beat(ClaimedJob job) {
        boolean extended;
        try {
            extended = jobs.extendLease(job);
        } catch (RuntimeException e) {
            // Must not escape: a scheduled task that throws is never run again.
            log.warn("heartbeat for job {} failed: {}", job.jobId(), e.getClass().getSimpleName());
            return;
        }
        if (!extended) {
            log.warn("job {} attempt {} lost its lease", job.jobId(), job.attemptNumber());
            throw new LeaseGone();
        }
    }

    /** Ends the periodic task. */
    private static class LeaseGone extends RuntimeException {
        LeaseGone() {
            super(null, null, false, false);
        }
    }

    @PreDestroy
    void stop() {
        scheduler.shutdownNow();
    }
}
