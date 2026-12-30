package dev.contextfence.artifact;

import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.Hashing;
import dev.contextfence.config.Tx;
import dev.contextfence.observability.AuditLog;
import dev.contextfence.observability.Tracing;
import dev.contextfence.queue.ClaimedJob;
import dev.contextfence.queue.JobQueue;
import java.util.Map;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * The write-side fence. Processing happens without locks, so by the time a result arrives the world may have
 * moved on. This transaction locks sources, then the definition, then the job (always in that order), checks
 * that nothing moved, and only then makes the result visible.
 */
@Service
public class PublicationService {
    private final JdbcClient jdbc;
    private final Tx tx;
    private final JobQueue jobs;
    private final AuditLog audit;
    private final Checkpoints checkpoints;
    private final Tracing tracing;

    PublicationService(JdbcClient jdbc, Tx tx, JobQueue jobs, AuditLog audit, Checkpoints checkpoints, Tracing tracing) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.jobs = jobs;
        this.audit = audit;
        this.checkpoints = checkpoints;
        this.tracing = tracing;
    }

    public enum Rejection {
        /** Another attempt owns the job, or it already ended. */
        LEASE_LOST,
        /** The lease ran out, even if nobody has taken over yet. */
        LEASE_EXPIRED,
        /** A newer build of this artifact is wanted. */
        STALE_GENERATION,
        /** At least one pinned source has a newer version. */
        STALE_INPUT,
        /** The lineage does not cover exactly the expected sources. */
        INVALID_MANIFEST
    }

    public sealed interface Result {
        record Published(UUID revisionId, String sha256) implements Result {}

        record Rejected(Rejection reason) implements Result {}
    }

    /** Rolls back the whole transaction when the lease expires between the first check and the commit. */
    private static class LeaseExpiredAtCommit extends RuntimeException {
        LeaseExpiredAtCommit() {
            super(null, null, false, false);
        }
    }

    private record JobRow(String state, UUID leaseToken, boolean leaseValid) {}

    public Result publish(ClaimedJob job, CapturedInputs captured, byte[] payload) {
        return tracing.span("contextfence.artifact.publish", span -> {
            Result result = publishOrReject(job, captured, payload);
            switch (result) {
                case Result.Published p -> span.setAttribute("contextfence.outcome", "PUBLISHED")
                        .setAttribute("contextfence.revision.id", p.revisionId().toString());
                case Result.Rejected r -> span.setAttribute("contextfence.outcome", "REJECTED")
                        .setAttribute("contextfence.reason", r.reason().name());
            }
            return result;
        });
    }

    private Result publishOrReject(ClaimedJob job, CapturedInputs captured, byte[] payload) {
        String sha256 = Hashing.sha256(payload);
        Result result;
        try {
            result = tx.write(() -> publishInTx(job, captured, payload, sha256));
        } catch (LeaseExpiredAtCommit e) {
            result = tx.write(() -> reject(job, Rejection.LEASE_EXPIRED));
        }
        return result;
    }

    private Result publishInTx(ClaimedJob job, CapturedInputs captured, byte[] payload, String sha256) {
        SortedMap<UUID, Long> currentVersions = lockExpectedSources(job.artifactId());
        long desiredGeneration = jdbc.sql("select desired_generation from artifact_defs where id = :id for update")
                .param("id", job.artifactId()).query(Long.class).single();
        JobRow row = jdbc.sql("""
                select state, lease_token, coalesce(lease_expires_at > clock_timestamp(), false) as lease_valid
                from jobs where id = :id for update""")
                .param("id", job.jobId()).query(JobRow.class).single();

        if (!"RUNNING".equals(row.state()) || !job.leaseToken().equals(row.leaseToken())) {
            return reject(job, Rejection.LEASE_LOST);
        }
        if (!row.leaseValid()) {
            return reject(job, Rejection.LEASE_EXPIRED);
        }
        if (job.generation() != desiredGeneration) {
            return reject(job, Rejection.STALE_GENERATION);
        }
        if (currentVersions.isEmpty() || !captured.manifest().keySet().equals(currentVersions.keySet())) {
            return reject(job, Rejection.INVALID_MANIFEST);
        }
        // All leaves, not just the one that triggered this build. This also covers the window in which a source
        // update has committed but the dispatcher has not advanced the generation yet.
        if (!captured.manifest().equals(currentVersions)) {
            return reject(job, Rejection.STALE_INPUT);
        }

        UUID revision = UUID.randomUUID();
        insertRevision(job, captured, revision, payload, sha256);
        jdbc.sql("update artifact_defs set active_revision_id = :r where id = :id")
                .param("r", revision).param("id", job.artifactId()).update();
        audit.job(job.workspaceId(), job.artifactId(), job.jobId(), "REVISION_PUBLISHED",
                Map.of("revisionId", revision, "generation", job.generation(), "attempt", job.attemptNumber()));
        checkpoints.reached(Checkpoints.Point.PUBLISH_BEFORE_COMMIT, job.artifactId());
        if (!jobs.succeedInTx(job)) {
            throw new LeaseExpiredAtCommit();
        }
        return new Result.Published(revision, sha256);
    }

    /** Row locks stop any source update from committing between this check and our commit. */
    private SortedMap<UUID, Long> lockExpectedSources(UUID artifact) {
        TreeMap<UUID, Long> versions = new TreeMap<>();
        jdbc.sql("""
                select s.id, s.current_version from sources s
                where s.id in (select source_id from expected_sources where artifact_id = :id)
                order by s.id for update""")
                .param("id", artifact)
                .query(rs -> {
                    versions.put(rs.getObject("id", UUID.class), rs.getLong("current_version"));
                });
        return versions;
    }

    private Result reject(ClaimedJob job, Rejection reason) {
        switch (reason) {
            case STALE_GENERATION, STALE_INPUT -> jobs.supersedeInTx(job, reason.name(), reason.name());
            case INVALID_MANIFEST -> jobs.deadLetterInTx(job, reason.name(), reason.name());
            // Not our job any more: whoever owns or reclaims it decides its state. Only leave a trace.
            case LEASE_LOST, LEASE_EXPIRED -> { }
        }
        audit.job(job.workspaceId(), job.artifactId(), job.jobId(), "PUBLICATION_REJECTED",
                Map.of("reason", reason.name(), "generation", job.generation(), "attempt", job.attemptNumber()));
        return new Result.Rejected(reason);
    }

    private void insertRevision(ClaimedJob job, CapturedInputs captured, UUID revision, byte[] payload, String sha256) {
        jdbc.sql("""
                insert into artifact_revisions (id, artifact_id, generation, payload, sha256)
                values (:id, :a, :g, :payload, :sha)""")
                .param("id", revision).param("a", job.artifactId()).param("g", job.generation())
                .param("payload", payload).param("sha", sha256).update();
        // Foreign keys reject any input that is not a declared direct dependency of this recipe.
        captured.directParents().forEach((parent, parentRevision) -> jdbc.sql("""
                insert into artifact_revision_inputs (revision_id, artifact_id, parent_artifact_id, parent_revision_id)
                values (:r, :a, :p, :pr)""")
                .param("r", revision).param("a", job.artifactId())
                .param("p", parent).param("pr", parentRevision).update());
        captured.directSources().forEach((source, version) ->
                insertPin("artifact_direct_source_inputs", revision, job.artifactId(), source, version));
        captured.manifest().forEach((source, version) ->
                insertPin("artifact_source_versions", revision, job.artifactId(), source, version));
    }

    private void insertPin(String table, UUID revision, UUID artifact, UUID source, long version) {
        jdbc.sql("insert into " + table + " (revision_id, artifact_id, source_id, version) values (:r, :a, :s, :v)")
                .param("r", revision).param("a", artifact).param("s", source).param("v", version).update();
    }
}
