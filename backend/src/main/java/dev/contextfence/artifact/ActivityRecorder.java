package dev.contextfence.artifact;

import dev.contextfence.observability.AuditLog;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.annotation.PreDestroy;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;

/**
 * Puts blocked reads, context checks and the reads of identified agent runs on the operator timeline. Strictly best effort: writes happen on another thread after
 * the answer is decided, and entries are dropped when the small queue is full, so recording can neither slow
 * down nor change a read. Counters, not this timeline, are the place to count reads.
 */
@Component
public class ActivityRecorder {
    private static final Logger log = LoggerFactory.getLogger(ActivityRecorder.class);

    private final AuditLog audit;
    private final ThreadPoolExecutor writer;

    ActivityRecorder(AuditLog audit, MeterRegistry meters) {
        this.audit = audit;
        this.writer = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS, new ArrayBlockingQueue<>(256),
                Thread.ofPlatform().daemon().name("activity-recorder").factory(),
                (task, pool) -> meters.counter("contextfence.activity.dropped").increment());
    }

    void read(UUID workspace, ReadResult result) {
        if (result.status() == FreshnessStatus.STALE) {
            submit(workspace, result.artifactId(), "READ_BLOCKED", Map.of("status", "STALE", "reason", result.reason()));
        } else if (result.status() == FreshnessStatus.FRESH && MDC.get("agentRun") != null) {
            submit(workspace, result.artifactId(), "CONTEXT_READ", Map.of("revisionId", result.revisionId()));
        }
    }

    public void revalidated(UUID workspace, String status, String reason, int checked) {
        submit(workspace, null, "CONTEXT_REVALIDATED",
                reason == null ? Map.of("status", status, "checked", checked)
                        : Map.of("status", status, "checked", checked, "reason", reason));
    }

    private void submit(UUID workspace, UUID artifact, String type, Map<String, Object> metadata) {
        Map<String, Object> entry = new LinkedHashMap<>(metadata);
        for (String key : new String[] {"requestId", "agentRun"}) {
            if (MDC.get(key) != null) {
                entry.put(key, MDC.get(key));
            }
        }
        writer.execute(() -> {
            try {
                audit.artifact(workspace, artifact, type, entry);
            } catch (RuntimeException e) {
                log.debug("activity entry dropped: {}", e.getClass().getSimpleName());
            }
        });
    }

    @PreDestroy
    void stop() {
        writer.shutdownNow();
    }
}
