package dev.contextfence.queue;

import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.Tx;
import dev.contextfence.graph.DefinitionRepository;
import dev.contextfence.observability.AuditLog;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/**
 * Turns one committed source change into rebuild jobs for exactly the artifacts that depend on it. Marking
 * the event processed commits together with the jobs, so a crash repeats the event and never loses or
 * doubles it. Freshness does not depend on this running promptly.
 */
@Component
public class OutboxDispatcher {
    private final JdbcClient jdbc;
    private final Tx tx;
    private final DefinitionRepository definitions;
    private final JobQueue jobs;
    private final AuditLog audit;
    private final Checkpoints checkpoints;

    OutboxDispatcher(JdbcClient jdbc, Tx tx, DefinitionRepository definitions, JobQueue jobs, AuditLog audit,
            Checkpoints checkpoints) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.definitions = definitions;
        this.jobs = jobs;
        this.audit = audit;
        this.checkpoints = checkpoints;
    }

    private record Event(UUID id, UUID sourceId, long sourceVersion, UUID workspaceId) {}

    /** @return number of artifacts scheduled, or empty when no event was pending */
    public OptionalInt dispatchOnce() {
        return tx.write(() -> {
            var next = jdbc.sql("""
                    select e.id, e.source_id, e.source_version, s.workspace_id
                    from outbox_events e join sources s on s.id = e.source_id
                    where e.processed_at is null order by e.seq limit 1 for update of e skip locked""")
                    .query(Event.class).optional();
            if (next.isEmpty()) {
                return OptionalInt.empty();
            }
            Event event = next.get();
            List<UUID> affected = checkpoints.dispatchWholeWorkspace()
                    ? definitions.lockAll(event.workspaceId())
                    : definitions.lockAffectedBy(event.sourceId());
            // Workers claim in insertion order. Parents first means children rarely have to wait for them.
            for (UUID artifact : definitions.inBuildOrder(affected)) {
                jobs.enqueue(artifact, definitions.advanceGeneration(artifact).orElseThrow());
            }
            jdbc.sql("update outbox_events set processed_at = clock_timestamp() where id = :id")
                    .param("id", event.id()).update();
            audit.source(event.workspaceId(), event.sourceId(), "EVENT_DISPATCHED",
                    Map.of("version", event.sourceVersion(), "affectedArtifacts", affected.size()));
            checkpoints.reached(Checkpoints.Point.DISPATCH_BEFORE_COMMIT, event.sourceId());
            return OptionalInt.of(affected.size());
        });
    }
}
