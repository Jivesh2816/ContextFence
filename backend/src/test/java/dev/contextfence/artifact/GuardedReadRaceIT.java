package dev.contextfence.artifact;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The conflicting action runs exactly between fetching the payload and the final freshness check. */
class GuardedReadRaceIT extends IntegrationTest {
    private UUID source;
    private UUID artifact;

    @BeforeEach
    void build() {
        source = api.createSource(workspace, "s", "v1");
        artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        settle();
    }

    @Test
    void updateCommittedBeforeTheFinalCheckBlocksTheAlreadyFetchedPayload() {
        barriers.onNext(Point.READ_BEFORE_VALIDATION, () -> api.updateSource(workspace, source, 1, "v2"));
        Api.Response response = api.read(workspace, artifact);
        assertThat(response.status()).isEqualTo(409);
        assertThat(response.raw()).doesNotContain("v1");
    }

    @Test
    void revisionReplacedDuringTheReadIsRetriedAndServesTheNewOne() {
        barriers.onNext(Point.READ_BEFORE_VALIDATION, () -> {
            api.updateSource(workspace, source, 1, "v2");
            settle();
        });
        Api.Response response = api.read(workspace, artifact);
        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body().get("payload").get("text").stringValue()).isEqualTo("v2");
    }

    @Test
    void overlappingReadMayReflectTheSnapshotBeforeTheCommit() {
        Barrier update = pausedUpdate();
        // The update is written but not committed. v1 is still the current version for everyone else.
        assertThat(api.read(workspace, artifact).status()).isEqualTo(200);
        update.commit();
        assertThat(api.read(workspace, artifact).status()).isEqualTo(409);
    }

    private record Barrier(dev.contextfence.support.Barriers.Gate gate, CompletableFuture<Api.Response> update) {
        void commit() {
            gate.release();
            assertThat(update.join().status()).isEqualTo(200);
        }
    }

    private Barrier pausedUpdate() {
        var gate = barriers.arm(Point.SOURCE_UPDATE_BEFORE_COMMIT);
        var update = CompletableFuture.supplyAsync(() -> api.updateSource(workspace, source, 1, "v2"));
        gate.awaitArrival();
        return new Barrier(gate, update);
    }

    @Test
    void incompleteManifestIsNeverServed() {
        jdbc.sql("delete from artifact_source_versions").update();
        Api.Response response = api.read(workspace, artifact);
        assertThat(response.status()).isEqualTo(409);
        assertThat(response.body().get("reason").stringValue()).isEqualTo("MANIFEST_INCOMPLETE");
        assertThat(response.body().has("payload")).isFalse();
    }
}
