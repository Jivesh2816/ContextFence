package dev.contextfence.queue;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.artifact.InputCapture;
import dev.contextfence.artifact.PublicationService;
import dev.contextfence.artifact.PublicationService.Rejection;
import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.queue.BuildExecutor.Outcome;
import dev.contextfence.support.FlakyProcessor;
import dev.contextfence.support.IntegrationTest;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

class LeaseAndRetryIT extends IntegrationTest {
    @Autowired
    private JobQueue jobs;
    @Autowired
    private InputCapture capture;
    @Autowired
    private PublicationService publication;
    @Autowired
    private FlakyProcessor flaky;

    private UUID source;
    private UUID artifact;

    @BeforeEach
    void register() {
        source = api.createSource(workspace, "s", "v1");
        artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        flaky.failuresLeft.set(0);
    }

    private PublicationService.Result publishAs(ClaimedJob job) {
        var ready = (InputCapture.Result.Ready) capture.capture(job);
        return publication.publish(job, ready.inputs(), "{\"text\":\"x\"}".getBytes());
    }

    @Test
    void parallelWorkersNeverClaimTheSameJob() throws Exception {
        IntStream.range(0, 7).forEach(i -> api.template(workspace, "t" + i, "{{s}}", List.of(source), List.of()));
        CyclicBarrier start = new CyclicBarrier(8);
        try (var pool = Executors.newFixedThreadPool(8)) {
            Callable<Optional<ClaimedJob>> claim = () -> {
                start.await();
                return jobs.claim();
            };
            List<UUID> claimed = new java.util.ArrayList<>();
            for (var f : pool.invokeAll(java.util.Collections.nCopies(8, claim))) {
                f.get().ifPresent(j -> claimed.add(j.jobId()));
            }
            assertThat(claimed).doesNotHaveDuplicates().isNotEmpty();
            assertThat(count("job_attempts")).isEqualTo(claimed.size());
        }
    }

    @Test
    void aCrashedWorkersJobIsRecoveredAndItsOldTokenIsPowerless() {
        ClaimedJob crashed = jobs.claim().orElseThrow();
        assertThat(jobs.claim()).isEmpty();

        expireLeases();
        ClaimedJob successor = jobs.claim().orElseThrow();
        assertThat(successor.jobId()).isEqualTo(crashed.jobId());
        assertThat(successor.attemptNumber()).isEqualTo(2);
        assertThat(successor.leaseToken()).isNotEqualTo(crashed.leaseToken());

        // The "dead" worker wakes up and tries everything it could do.
        assertThat(publishAs(crashed)).isEqualTo(new PublicationService.Result.Rejected(Rejection.LEASE_LOST));
        assertThat(jobs.extendLease(crashed)).isFalse();
        assertThat(jobs.supersede(crashed, "x")).isFalse();
        jobs.retryLater(crashed, "x");
        jobs.deadLetter(crashed, "x");
        jobs.waitForDependency(crashed, "x");
        assertThat(count("jobs where state = 'RUNNING' and lease_token = '" + successor.leaseToken() + "'")).isOne();
        assertThat(count("job_attempts where attempt_number = 2 and finished_at is null")).isOne();
        assertThat(count("job_attempts where attempt_number = 1 and outcome = 'LEASE_LOST'")).isOne();

        assertThat(publishAs(successor)).isInstanceOf(PublicationService.Result.Published.class);
        assertThat(count("artifact_revisions")).isOne();
    }

    @Test
    void anExpiredLeaseCannotPublishEvenIfNobodyTookOver() {
        ClaimedJob slow = jobs.claim().orElseThrow();
        expireLeases();
        assertThat(publishAs(slow)).isEqualTo(new PublicationService.Result.Rejected(Rejection.LEASE_EXPIRED));
        assertThat(count("artifact_revisions")).isZero();
        assertThat(executor.runOnce()).contains(Outcome.PUBLISHED);
    }

    @Test
    void aLeaseThatExpiresDuringPublicationRollsEverythingBack() {
        ClaimedJob job = jobs.claim().orElseThrow();
        // Runs on the publishing thread and therefore inside its transaction.
        barriers.onNext(Point.PUBLISH_BEFORE_COMMIT, this::expireLeases);
        assertThat(publishAs(job)).isEqualTo(new PublicationService.Result.Rejected(Rejection.LEASE_EXPIRED));
        assertThat(count("artifact_revisions")).isZero();
        assertThat(count("artifact_source_versions")).isZero();
        assertThat(activeRevision(artifact)).isNull();
    }

    @Test
    void publishingTwiceCreatesOneRevision() {
        ClaimedJob job = jobs.claim().orElseThrow();
        assertThat(publishAs(job)).isInstanceOf(PublicationService.Result.Published.class);
        assertThat(publishAs(job)).isEqualTo(new PublicationService.Result.Rejected(Rejection.LEASE_LOST));
        assertThat(count("artifact_revisions")).isOne();
    }

    @Test
    void heartbeatKeepsASlowAttemptAlive() {
        ClaimedJob job = jobs.claim().orElseThrow();
        jdbc.sql("update jobs set lease_expires_at = clock_timestamp() + interval '3 seconds'").update();
        OffsetDateTime before = leaseExpiry();
        LeaseHeartbeat heartbeat = new LeaseHeartbeat(jobs, Duration.ofMillis(20));
        try (var ignored = heartbeat.keepAlive(job)) {
            long deadline = System.nanoTime() + 10_000_000_000L;
            while (!leaseExpiry().isAfter(before)) {
                assertThat(System.nanoTime()).as("lease was never extended").isLessThan(deadline);
            }
        } finally {
            heartbeat.stop();
        }
        assertThat(publishAs(job)).isInstanceOf(PublicationService.Result.Published.class);
    }

    private OffsetDateTime leaseExpiry() {
        return jdbc.sql("select lease_expires_at from jobs").query(OffsetDateTime.class).single();
    }

    @Test
    void transientFailuresAreRetriedWithDelayThenSucceed() {
        drainJobs();
        UUID id = flakyArtifact();
        flaky.failuresLeft.set(2);
        assertThat(executor.runOnce()).contains(Outcome.FAILED);
        assertThat(executor.runOnce()).as("the retry must not be due immediately").isEmpty();
        makeWaitingJobsDue();
        assertThat(executor.runOnce()).contains(Outcome.FAILED);
        makeWaitingJobsDue();
        assertThat(executor.runOnce()).contains(Outcome.PUBLISHED);
        assertThat(api.read(workspace, id).status()).isEqualTo(200);
        assertThat(count("audit_events where type = 'JOB_RETRY_SCHEDULED'")).isEqualTo(2);
    }

    @Test
    void retriesAreBoundedAndEndInDeadLetter() {
        drainJobs();
        UUID id = flakyArtifact();
        flaky.failuresLeft.set(100);
        int attempts = 0;
        while (executor.runOnce().isPresent()) {
            attempts++;
            makeWaitingJobsDue();
        }
        assertThat(attempts).isEqualTo(4);
        assertThat(count("jobs where state = 'DEAD_LETTER' and last_reason like 'RETRIES_EXHAUSTED:%'")).isOne();
        assertThat(api.read(workspace, id).body().get("rebuilding").asBoolean()).isFalse();

        flaky.failuresLeft.set(0);
        api.updateSource(workspace, source, 1, "v2");
        settle();
        assertThat(api.read(workspace, id).status()).as("a new source version gets a new job").isEqualTo(200);
    }

    private UUID flakyArtifact() {
        return UUID.fromString(api.register(workspace, "flaky", "FLAKY", Map.of(), List.of(source), List.of())
                .body().get("id").stringValue());
    }

    @Test
    void permanentFailureIsNotRetried() {
        drainJobs();
        api.register(workspace, "bad", "EXTRACT_FIELD", Map.of("field", "Absent"), List.of(source), List.of());
        assertThat(executor.runOnce()).contains(Outcome.FAILED);
        assertThat(count("jobs where state = 'DEAD_LETTER' and last_reason = 'FIELD_NOT_FOUND' and attempt_count = 1")).isOne();
    }

    @Test
    void aJobThatKeepsKillingWorkersIsParked() {
        for (int i = 0; i < 4; i++) {
            assertThat(jobs.claim()).isPresent();
            expireLeases();
        }
        assertThat(jobs.claim()).isEmpty();
        assertThat(count("jobs where state = 'DEAD_LETTER' and last_reason = 'LEASE_EXPIRED_REPEATEDLY'")).isOne();
    }

    @Test
    void waitingForAParentIsNotAFailureButHasADeadline() {
        drainJobs();
        api.updateSource(workspace, source, 1, "v2");
        UUID child = api.template(workspace, "child", "{{answer}}", List.of(), List.of(artifact));
        assertThat(executor.runOnce()).contains(Outcome.WAITING);
        assertThat(count("jobs where state = 'WAITING_DEPENDENCY' and failures = 0 and last_reason = 'DEPENDENCY_STALE'")).isOne();

        settle();
        assertThat(api.read(workspace, child).status()).as("the parent's publication wakes the child").isEqualTo(200);

        api.updateSource(workspace, source, 2, "v3");
        UUID late = api.template(workspace, "late", "{{answer}}", List.of(), List.of(artifact));
        assertThat(executor.runOnce()).contains(Outcome.WAITING);
        jdbc.sql("update jobs set waiting_since = clock_timestamp() - interval '1 hour' where artifact_id = :id")
                .param("id", late).update();
        makeWaitingJobsDue();
        assertThat(executor.runOnce()).contains(Outcome.WAITING);
        assertThat(count("jobs where state = 'DEAD_LETTER' and last_reason = 'WAIT_DEADLINE_EXCEEDED:DEPENDENCY_STALE'")).isOne();
    }
}
