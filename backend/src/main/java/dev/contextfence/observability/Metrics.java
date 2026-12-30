package dev.contextfence.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import io.micrometer.core.instrument.distribution.ValueAtPercentile;
import java.time.Duration;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * All application meters in one place. Labels are small fixed sets; IDs belong in logs and the audit
 * timeline, because one time series per artifact would overwhelm a metrics store.
 */
@Component
public class Metrics {
    private static final String READS = "contextfence.reads";
    private static final String READ_LATENCY = "contextfence.read.latency";

    private final MeterRegistry registry;
    private final Timer readLatency;

    Metrics(MeterRegistry registry, JdbcClient jdbc) {
        this.registry = registry;
        this.readLatency = Timer.builder(READ_LATENCY).description("Guarded read, end to end inside the service")
                .publishPercentiles(0.5, 0.95, 0.99).publishPercentileHistogram().register(registry);
        gauge(jdbc, "contextfence.queue.depth", "Jobs that still have to finish",
                "select count(*) from jobs where state in ('QUEUED', 'RUNNING', 'WAITING_DEPENDENCY')");
        gauge(jdbc, "contextfence.outbox.pending", "Committed source changes not dispatched yet",
                "select count(*) from outbox_events where processed_at is null");
        gauge(jdbc, "contextfence.queue.oldest.age.seconds", "Age of the oldest unfinished job", """
                select coalesce(extract(epoch from clock_timestamp() - min(created_at)), 0) from jobs
                where state in ('QUEUED', 'RUNNING', 'WAITING_DEPENDENCY')""");
    }

    private void gauge(JdbcClient jdbc, String name, String description, String sql) {
        Supplier<Number> value = () -> {
            try {
                return jdbc.sql(sql).query(Double.class).single();
            } catch (RuntimeException e) {
                return Double.NaN;
            }
        };
        Gauge.builder(name, value).description(description).register(registry);
    }

    public void read(String status, long startNanos) {
        readLatency.record(System.nanoTime() - startNanos, TimeUnit.NANOSECONDS);
        registry.counter(READS, "status", lower(status)).increment();
    }

    public void revalidation(String status, long startNanos) {
        registry.timer("contextfence.context.revalidations", "status", lower(status))
                .record(System.nanoTime() - startNanos, TimeUnit.NANOSECONDS);
    }

    public void job(String outcome, String reason) {
        registry.counter("contextfence.job.attempts", "outcome", lower(outcome), "reason", lower(reason)).increment();
    }

    public void processing(Duration duration) {
        registry.timer("contextfence.processor.duration").record(duration);
    }

    /** From claim to committed publication. */
    public void rebuilt(Duration duration) {
        registry.timer("contextfence.build.duration").record(duration);
    }

    /** Null percentiles mean "nothing recorded yet", which is not the same as zero. */
    public record ProcessView(Map<String, Long> readsByStatus, Map<String, Long> cacheByResult,
            Double readP50Ms, Double readP95Ms) {}

    ProcessView view() {
        return new ProcessView(byTag(READS, "status"), byTag("contextfence.cache.requests", "result"),
                percentile(0.5), percentile(0.95));
    }

    private Map<String, Long> byTag(String name, String tag) {
        Map<String, Long> result = new TreeMap<>();
        for (Counter counter : registry.find(name).counters()) {
            result.merge(counter.getId().getTag(tag), (long) counter.count(), Long::sum);
        }
        return result;
    }

    private Double percentile(double wanted) {
        if (readLatency.count() == 0) {
            return null;
        }
        for (ValueAtPercentile v : readLatency.takeSnapshot().percentileValues()) {
            // Percentiles cover a sliding window. An idle window reports 0, which would look like a perfect result.
            if (v.percentile() == wanted && v.value() > 0) {
                return v.value(TimeUnit.MILLISECONDS);
            }
        }
        return null;
    }

    private static String lower(String s) {
        return s.toLowerCase(Locale.ROOT);
    }
}
