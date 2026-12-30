package dev.contextfence.queue;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.queue.BuildExecutor.Outcome;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** A slow build pinned to v1 tries to publish after v2 was committed. */
class PublicationFenceIT extends IntegrationTest {
    private UUID source;
    private UUID other;
    private UUID artifact;

    @BeforeEach
    void register() {
        source = api.createSource(workspace, "s", "v1");
        other = api.createSource(workspace, "t", "t1");
        artifact = api.template(workspace, "answer", "{{s}}{{t}}", List.of(source, other), List.of());
    }

    @Test
    void lateBuildIsRejectedByVersionWhileTheDispatcherIsPaused() {
        barriers.onNext(Point.WORKER_AFTER_CAPTURE, () -> api.updateSource(workspace, source, 1, "v2"));
        assertThat(executor.runOnce()).contains(Outcome.REJECTED);
        assertRejected("STALE_INPUT");
    }

    @Test
    void lateBuildIsRejectedByGenerationAfterTheDispatcherRan() {
        barriers.onNext(Point.WORKER_AFTER_CAPTURE, () -> {
            api.updateSource(workspace, source, 1, "v2");
            dispatcher.dispatchOnce();
        });
        assertThat(executor.runOnce()).contains(Outcome.REJECTED);
        assertRejected("STALE_GENERATION");
    }

    @Test
    void everyLeafIsCheckedNotOnlyTheOneThatTriggeredTheBuild() {
        settle();
        api.updateSource(workspace, source, 1, "v2");
        dispatcher.dispatchOnce();
        barriers.onNext(Point.WORKER_AFTER_CAPTURE, () -> api.updateSource(workspace, other, 1, "t2"));
        assertThat(executor.runOnce()).contains(Outcome.REJECTED);
        settle();
        assertThat(text()).isEqualTo("v2t2");
    }

    private void assertRejected(String reason) {
        assertThat(count("artifact_revisions")).isZero();
        assertThat(activeRevision(artifact)).isNull();
        assertThat(count("jobs where state = 'SUPERSEDED' and generation = 1 and last_reason = '" + reason + "'")).isOne();
        assertThat(count("job_attempts where outcome = '" + reason + "'")).isOne();
        assertThat(count("audit_events where type = 'PUBLICATION_REJECTED' and metadata->>'reason' = '" + reason + "'")).isOne();
        settle();
        assertThat(text()).isEqualTo("v2t1");
    }

    @Test
    void lateOldBuildCannotOverwriteANewerRevision() {
        barriers.onNext(Point.WORKER_AFTER_CAPTURE, () -> {
            api.updateSource(workspace, source, 1, "v2");
            settle();
        });
        assertThat(executor.runOnce()).contains(Outcome.REJECTED);
        assertThat(text()).isEqualTo("v2t1");
        assertThat(count("artifact_revisions")).isOne();
    }

    @Test
    void sourceUpdateWaitsForAPublicationThatAlreadyPassedItsChecks() {
        var gate = barriers.arm(Point.PUBLISH_BEFORE_COMMIT);
        var build = CompletableFuture.supplyAsync(() -> executor.runOnce());
        gate.awaitArrival();
        var update = CompletableFuture.supplyAsync(() -> api.updateSource(workspace, source, 1, "v2"));
        awaitBlockedOnLock();
        assertThat(update).isNotDone();

        gate.release();
        assertThat(build.join()).contains(Outcome.PUBLISHED);
        assertThat(update.join().status()).isEqualTo(200);
        // Published first, outdated right after. The read fence takes over from here.
        assertThat(api.read(workspace, artifact).status()).isEqualTo(409);
    }

    @Test
    void publicationIsAllOrNothing() {
        barriers.onNext(Point.PUBLISH_BEFORE_COMMIT, () -> {
            throw new Error("injected crash");
        });
        assertThatThrownBy(() -> executor.runOnce()).hasMessage("injected crash");
        assertThat(count("artifact_revisions")).isZero();
        assertThat(count("artifact_source_versions")).isZero();
        assertThat(count("audit_events where type = 'REVISION_PUBLISHED'")).isZero();
        assertThat(count("jobs where state = 'RUNNING'")).isOne();
        assertThat(api.read(workspace, artifact).status()).isEqualTo(202);
    }

    private String text() {
        Api.Response response = api.read(workspace, artifact);
        assertThat(response.status()).as(response.raw()).isEqualTo(200);
        return response.body().get("payload").get("text").stringValue();
    }
}
