package dev.contextfence.queue;

import dev.contextfence.config.ContextFenceProperties;
import dev.contextfence.config.Tx;
import dev.contextfence.observability.AuditLog;
import dev.contextfence.observability.Tracing;
import java.time.Duration;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * PostgreSQL-backed job queue. All times come from the database clock, so worker clock skew cannot extend a
 * lease. Every state change after a claim is guarded by the lease token: an attempt that lost its lease
 * matches zero rows and cannot disturb its successor.
 */
@Repository
public class JobQueue {
    private final JdbcClient jdbc;
    private final Tx tx;
    private final AuditLog audit;
    private final ContextFenceProperties.Worker config;

    JobQueue(JdbcClient jdbc, Tx tx, AuditLog audit, ContextFenceProperties properties) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.audit = audit;
        this.config = properties.worker();
    }

    /** Called inside the transaction that advanced the generation. */
    public void enqueue(UUID artifact, long generation) {
        jdbc.sql("insert into jobs (id, artifact_id, generation, state, trace_parent) values (:id, :a, :g, 'QUEUED', :trace)")
                .param("id", UUID.randomUUID()).param("a", artifact).param("g", generation)
                .param("trace", Tracing.currentTraceparent()).update();
    }

    /** Claims one eligible job, or takes over one whose lease expired. SKIP LOCKED lets workers claim in parallel. */
    public Optional<ClaimedJob> claim() {
        return tx.write(() -> {
            Optional<UUID> eligible = jdbc.sql("""
                    select id from jobs
                    where state in ('QUEUED', 'WAITING_DEPENDENCY') and next_run_at <= clock_timestamp()
                    order by next_run_at, seq limit 1 for update skip locked""")
                    .query(UUID.class).optional();
            if (eligible.isPresent()) {
                return Optional.of(start(eligible.get()));
            }
            Optional<UUID> expired = jdbc.sql("""
                    select id from jobs where state = 'RUNNING' and lease_expires_at <= clock_timestamp()
                    order by lease_expires_at limit 1 for update skip locked""")
                    .query(UUID.class).optional();
            return expired.flatMap(this::reclaim);
        });
    }

    /** The previous owner went silent: close its attempt and take over, unless this job keeps killing its workers. */
    private Optional<ClaimedJob> reclaim(UUID id) {
        ClaimedJob abandoned = jdbc.sql("""
                select j.id as job_id, j.artifact_id, d.workspace_id, j.generation, j.attempt_count as attempt_number,
                       j.failures, j.lease_token, d.recipe_type, d.config::text as config_json, j.trace_parent
                from jobs j join artifact_defs d on d.id = j.artifact_id where j.id = :id""")
                .param("id", id).query(ClaimedJob.class).single();
        if (abandoned.failures() >= config.maxRetries()) {
            deadLetterInTx(abandoned, "LEASE_LOST", "LEASE_EXPIRED_REPEATEDLY");
            return Optional.empty();
        }
        finishAttempt(abandoned, "LEASE_LOST", "LEASE_EXPIRED");
        jdbc.sql("update jobs set failures = failures + 1 where id = :id").param("id", id).update();
        audit.job(abandoned.workspaceId(), abandoned.artifactId(), id, "JOB_RECLAIMED",
                Map.of("generation", abandoned.generation(), "abandonedAttempt", abandoned.attemptNumber()));
        return Optional.of(start(id));
    }

    /** Extends a lease that is still valid. A false result means ownership is gone for good. */
    public boolean extendLease(ClaimedJob job) {
        return tx.write(() -> jdbc.sql("""
                update jobs set lease_expires_at = clock_timestamp() + cast(:lease as interval)
                where id = :id and state = 'RUNNING' and lease_token = :token and lease_expires_at > clock_timestamp()""")
                .param("lease", interval(config.lease())).param("id", job.jobId())
                .param("token", job.leaseToken()).update()) == 1;
    }

    /** Transient processing failure: try again later with growing, jittered delay, a bounded number of times. */
    public void retryLater(ClaimedJob job, String reason) {
        if (job.failures() >= config.maxRetries()) {
            deadLetter(job, "RETRIES_EXHAUSTED:" + reason);
            return;
        }
        Duration backoff = Backoff.exponential(config.retryBase(), job.failures() + 1, config.waitMax());
        Duration delay = backoff.plusMillis(ThreadLocalRandom.current().nextLong(backoff.toMillis() / 5 + 1));
        tx.write(() -> {
            int queued = jdbc.sql("""
                    update jobs set state = 'QUEUED', lease_token = null, lease_expires_at = null,
                                    failures = failures + 1, last_reason = :reason,
                                    next_run_at = clock_timestamp() + cast(:delay as interval)
                    where id = :id and state = 'RUNNING' and lease_token = :token""")
                    .param("reason", reason).param("delay", interval(delay))
                    .param("id", job.jobId()).param("token", job.leaseToken()).update();
            if (queued == 1) {
                finishAttempt(job, "FAILED", reason);
                audit.job(job.workspaceId(), job.artifactId(), job.jobId(), "JOB_RETRY_SCHEDULED",
                        Map.of("reason", reason, "attempt", job.attemptNumber(), "delayMs", delay.toMillis()));
            }
            return null;
        });
    }

    /** Permanent failure. An already published revision stays available if it is still fresh. */
    public void deadLetter(ClaimedJob job, String reason) {
        tx.write(() -> deadLetterInTx(job, "FAILED", reason));
    }

    private ClaimedJob start(UUID job) {
        UUID token = UUID.randomUUID();
        ClaimedJob claimed = jdbc.sql("""
                update jobs j
                set state = 'RUNNING', attempt_count = attempt_count + 1, lease_token = :token,
                    lease_expires_at = clock_timestamp() + cast(:lease as interval)
                from artifact_defs d
                where j.id = :id and d.id = j.artifact_id
                returning j.id as job_id, j.artifact_id, d.workspace_id, j.generation,
                          j.attempt_count as attempt_number, j.failures, j.lease_token,
                          d.recipe_type, d.config::text as config_json, j.trace_parent""")
                .param("id", job).param("token", token).param("lease", interval(config.lease()))
                .query(ClaimedJob.class).single();
        jdbc.sql("insert into job_attempts (id, job_id, attempt_number, lease_token) values (:id, :job, :n, :token)")
                .param("id", UUID.randomUUID()).param("job", job)
                .param("n", claimed.attemptNumber()).param("token", token).update();
        return claimed;
    }

    /** The desired generation moved on before this job did any work. */
    public boolean supersede(ClaimedJob job, String reason) {
        return tx.write(() -> supersedeInTx(job, "STALE_GENERATION", reason));
    }

    /**
     * A parent is not fresh yet. This is not a failure, so it does not use up retries, but it is bounded: after
     * the wait deadline the job goes to the dead letter state with the reason it was waiting for.
     */
    public void waitForDependency(ClaimedJob job, String reason) {
        Duration backoff = Backoff.exponential(config.waitBase(), job.attemptNumber(), config.waitMax());
        tx.write(() -> {
            int waiting = jdbc.sql("""
                    update jobs set state = 'WAITING_DEPENDENCY', lease_token = null, lease_expires_at = null,
                                    waiting_since = coalesce(waiting_since, clock_timestamp()),
                                    next_run_at = clock_timestamp() + cast(:backoff as interval), last_reason = :reason
                    where id = :id and state = 'RUNNING' and lease_token = :token
                      and (waiting_since is null or waiting_since > clock_timestamp() - cast(:deadline as interval))""")
                    .param("backoff", interval(backoff)).param("reason", reason).param("id", job.jobId())
                    .param("token", job.leaseToken()).param("deadline", interval(config.waitDeadline())).update();
            if (waiting == 1) {
                finishAttempt(job, "WAITING_DEPENDENCY", reason);
            } else {
                deadLetterInTx(job, "WAITING_DEPENDENCY", "WAIT_DEADLINE_EXCEEDED:" + reason);
            }
            return null;
        });
    }

    /** Optional speed-up after a publication: children waiting for this artifact need not sit out their backoff. */
    public void wakeDependents(UUID artifact) {
        tx.write(() -> jdbc.sql("""
                update jobs set next_run_at = clock_timestamp()
                where id in (select j.id from jobs j
                             join recipe_artifact_dependencies d on d.artifact_id = j.artifact_id
                             where d.parent_artifact_id = :id and j.state = 'WAITING_DEPENDENCY'
                             order by j.id for update of j skip locked)""")
                .param("id", artifact).update());
    }

    /** For callers that already hold the job row lock in their own transaction. */
    public boolean supersedeInTx(ClaimedJob job, String outcome, String reason) {
        return end(job, "SUPERSEDED", outcome, reason, true);
    }

    public boolean deadLetterInTx(ClaimedJob job, String outcome, String reason) {
        boolean owned = end(job, "DEAD_LETTER", outcome, reason, true);
        if (owned) {
            audit.job(job.workspaceId(), job.artifactId(), job.jobId(), "JOB_DEAD_LETTERED",
                    Map.of("reason", reason, "generation", job.generation(), "attempt", job.attemptNumber()));
        }
        return owned;
    }

    /** Returns false if the lease expired in the meantime; the caller must then roll everything back. */
    public boolean succeedInTx(ClaimedJob job) {
        return end(job, "SUCCEEDED", "SUCCEEDED", null, false);
    }

    private boolean end(ClaimedJob job, String state, String outcome, String reason, boolean allowExpired) {
        int updated = jdbc.sql("""
                update jobs set state = :state, lease_token = null, lease_expires_at = null,
                                finished_at = clock_timestamp(), last_reason = :reason
                where id = :id and state = 'RUNNING' and lease_token = :token
                  and (:allowExpired or lease_expires_at > clock_timestamp())""")
                .param("state", state).param("reason", reason).param("id", job.jobId())
                .param("token", job.leaseToken()).param("allowExpired", allowExpired).update();
        if (updated == 0) {
            return false;
        }
        finishAttempt(job, outcome, reason);
        return true;
    }

    private void finishAttempt(ClaimedJob job, String outcome, String reason) {
        jdbc.sql("""
                update job_attempts set finished_at = clock_timestamp(), outcome = :outcome, reason = :reason
                where job_id = :job and lease_token = :token and finished_at is null""")
                .param("outcome", outcome).param("reason", reason)
                .param("job", job.jobId()).param("token", job.leaseToken()).update();
    }

    private static String interval(Duration duration) {
        return duration.toMillis() + " milliseconds";
    }
}
