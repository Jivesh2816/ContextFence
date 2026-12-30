package dev.contextfence.observability;

import com.fasterxml.jackson.annotation.JsonRawValue;
import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
class OperationsQueries {
    private final JdbcClient jdbc;

    OperationsQueries(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    record JobView(UUID id, long seq, UUID artifactId, String artifactSlug, long generation, String state,
            int attemptCount, int failures, String lastReason, OffsetDateTime leaseExpiresAt, OffsetDateTime nextRunAt,
            OffsetDateTime createdAt, OffsetDateTime finishedAt) {}

    record EventView(UUID id, long seq, String type, UUID sourceId, UUID artifactId, UUID jobId, String subject,
            @JsonRawValue String metadata, OffsetDateTime createdAt) {}

    record State(int sources, int fresh, int stale, int missing, int queuedJobs, int runningJobs, int waitingJobs,
            int deadLetterJobs, int undispatchedEvents, Long oldestPendingMs, int publishedRevisions,
            int rejectedPublications) {}

    List<JobView> jobs(UUID workspace, UUID artifact, String state, long before, int limit) {
        return jdbc.sql("""
                select j.id, j.seq, j.artifact_id, d.slug as artifact_slug, j.generation, j.state, j.attempt_count,
                       j.failures, j.last_reason, j.lease_expires_at, j.next_run_at, j.created_at, j.finished_at
                from jobs j join artifact_defs d on d.id = j.artifact_id
                where d.workspace_id = :ws and j.seq < :before
                  and (cast(:artifact as uuid) is null or j.artifact_id = :artifact)
                  and (cast(:state as text) is null or j.state = :state)
                order by j.seq desc limit :limit""")
                .param("ws", workspace).param("before", before).param("artifact", artifact, Types.OTHER)
                .param("state", state, Types.VARCHAR).param("limit", limit).query(JobView.class).list();
    }

    List<EventView> events(UUID workspace, UUID source, UUID artifact, UUID job, long before, int limit) {
        return jdbc.sql("""
                select e.id, e.seq, e.type, e.source_id, e.artifact_id, e.job_id, coalesce(d.slug, s.slug) as subject,
                       e.metadata::text as metadata, e.created_at
                from audit_events e
                left join artifact_defs d on d.id = e.artifact_id
                left join sources s on s.id = e.source_id
                where e.workspace_id = :ws and e.seq < :before
                  and (cast(:source as uuid) is null or e.source_id = :source)
                  and (cast(:artifact as uuid) is null or e.artifact_id = :artifact)
                  and (cast(:job as uuid) is null or e.job_id = :job)
                order by e.seq desc limit :limit""")
                .param("ws", workspace).param("before", before).param("source", source, Types.OTHER)
                .param("artifact", artifact, Types.OTHER).param("job", job, Types.OTHER)
                .param("limit", limit).query(EventView.class).list();
    }

    State state(UUID workspace) {
        return jdbc.sql("""
                with a as (
                    select st.revision_id is null as missing,
                           coalesce(st.manifest_incomplete or st.source_changed, false) as stale
                    from artifact_defs d
                    left join artifact_revision_status st on st.artifact_id = d.id and st.revision_id = d.active_revision_id
                    where d.workspace_id = :ws),
                j as (
                    select j.state, j.created_at from jobs j join artifact_defs d on d.id = j.artifact_id
                    where d.workspace_id = :ws),
                o as (
                    select o.created_at from outbox_events o join sources s on s.id = o.source_id
                    where s.workspace_id = :ws and o.processed_at is null),
                pending as (
                    select created_at from o
                    union all select created_at from j where state in ('QUEUED', 'RUNNING', 'WAITING_DEPENDENCY'))
                select (select count(*) from sources where workspace_id = :ws) as sources,
                       (select count(*) from a where not missing and not stale) as fresh,
                       (select count(*) from a where stale) as stale,
                       (select count(*) from a where missing) as missing,
                       (select count(*) from j where state = 'QUEUED') as queued_jobs,
                       (select count(*) from j where state = 'RUNNING') as running_jobs,
                       (select count(*) from j where state = 'WAITING_DEPENDENCY') as waiting_jobs,
                       (select count(*) from j where state = 'DEAD_LETTER') as dead_letter_jobs,
                       (select count(*) from o) as undispatched_events,
                       (select cast(extract(epoch from clock_timestamp() - min(created_at)) * 1000 as bigint)
                        from pending) as oldest_pending_ms,
                       (select count(*) from artifact_revisions r join artifact_defs d on d.id = r.artifact_id
                        where d.workspace_id = :ws) as published_revisions,
                       (select count(*) from audit_events where workspace_id = :ws
                        and type = 'PUBLICATION_REJECTED') as rejected_publications""")
                .param("ws", workspace).query(State.class).single();
    }
}
