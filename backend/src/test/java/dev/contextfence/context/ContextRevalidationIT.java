package dev.contextfence.context;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class ContextRevalidationIT extends IntegrationTest {
    private UUID source;
    private UUID artifact;
    private UUID other;
    private Map<String, UUID> held;
    private Map<String, UUID> heldOther;

    @BeforeEach
    void readContext() {
        source = api.createSource(workspace, "s", "v1");
        UUID t = api.createSource(workspace, "t", "t1");
        artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        other = api.template(workspace, "other", "{{t}}", List.of(t), List.of());
        settle();
        held = handleFromRead(artifact);
        heldOther = handleFromRead(other);
    }

    private Map<String, UUID> handleFromRead(UUID id) {
        Api.Response read = api.read(workspace, id);
        assertThat(read.status()).isEqualTo(200);
        return Map.of("artifactId", id, "revisionId", UUID.fromString(read.body().get("revisionId").stringValue()));
    }

    private Api.Response revalidate(UUID ws, List<?> contexts, String token) {
        return api.send("POST", Api.ws(ws) + "/context/revalidate", Map.of("contexts", contexts), token);
    }

    private Api.Response revalidate(Object... contexts) {
        return revalidate(workspace, List.of(contexts), Api.READER);
    }

    private static String reason(Api.Response response) {
        return response.body().get("reason").stringValue();
    }

    @Test
    void unchangedContextIsValidAndDuplicatesAreHarmless() {
        Api.Response response = revalidate(held, heldOther, held);
        assertThat(response.status()).isEqualTo(200);
        assertThat(response.body().get("status").stringValue()).isEqualTo("VALID");
        assertThat(response.body().get("checked").asInt()).isEqualTo(2);
        assertThat(response.headers().firstValue("Cache-Control")).contains("no-store");
    }

    @Test
    void heldContextIsRejectedRightAfterTheCommitWithoutAnyDispatch() {
        api.updateSource(workspace, source, 1, "v2");
        Api.Response response = revalidate(held);
        assertThat(response.status()).isEqualTo(409);
        assertThat(reason(response)).isEqualTo("SOURCE_VERSION_CHANGED");
        assertThat(response.raw()).doesNotContain("payload").doesNotContain("v1");
    }

    @Test
    void aRebuiltArtifactDoesNotRescueTheOldHandle() {
        api.updateSource(workspace, source, 1, "v2");
        settle();
        assertThat(reason(revalidate(held))).isEqualTo("SOURCE_VERSION_CHANGED");
        assertThat(revalidate(handleFromRead(artifact)).status()).isEqualTo(200);
    }

    @Test
    void replacementFromTheSameSourcesIsConservativelyRejected() {
        api.post(Api.ws(workspace) + "/artifacts/" + artifact + "/rebuild", null);
        settle();
        Api.Response response = revalidate(held);
        assertThat(response.status()).isEqualTo(409);
        assertThat(reason(response)).isEqualTo("REVISION_REPLACED");
    }

    @Test
    void oneStaleContextRejectsTheWholeSet() {
        api.updateSource(workspace, source, 1, "v2");
        Api.Response response = revalidate(heldOther, held);
        assertThat(response.status()).isEqualTo(409);
        assertThat(response.body().get("invalidContexts")).hasSize(1);
        assertThat(response.body().get("invalidContexts").get(0).get("artifactId").stringValue()).isEqualTo(artifact.toString());
    }

    @Test
    void incompleteLineageIsRejected() {
        jdbc.sql("delete from artifact_source_versions where artifact_id = :a").param("a", artifact).update();
        assertThat(reason(revalidate(held))).isEqualTo("MANIFEST_INCOMPLETE");
    }

    @Test
    void overlappingUncommittedUpdateMayStillValidateThePreviousState() {
        var gate = barriers.arm(Point.SOURCE_UPDATE_BEFORE_COMMIT);
        var update = CompletableFuture.supplyAsync(() -> api.updateSource(workspace, source, 1, "v2"));
        gate.awaitArrival();
        assertThat(revalidate(held).status()).isEqualTo(200);
        gate.release();
        assertThat(update.join().status()).isEqualTo(200);
        assertThat(revalidate(held).status()).isEqualTo(409);
    }

    @Test
    void unknownAndForeignHandlesLookTheSame() {
        UUID elsewhere = api.createWorkspace("other");
        Api.Response foreign = revalidate(elsewhere, List.of(held), Api.READER);
        Api.Response unknown = revalidate(held, Map.of("artifactId", UUID.randomUUID(), "revisionId", UUID.randomUUID()));
        Api.Response mismatched = revalidate(Map.of("artifactId", other, "revisionId", held.get("revisionId")));
        for (Api.Response response : List.of(foreign, unknown, mismatched)) {
            assertThat(response.status()).isEqualTo(404);
            assertThat(response.body().get("message").stringValue()).isEqualTo("context not found");
        }
    }

    @Test
    void malformedBatchesAreRejected() {
        List<Object> tooMany = new ArrayList<>();
        for (int i = 0; i < 33; i++) {
            tooMany.add(Map.of("artifactId", UUID.randomUUID(), "revisionId", UUID.randomUUID()));
        }
        assertThat(revalidate(workspace, tooMany, Api.READER).status()).isEqualTo(400);
        assertThat(revalidate().status()).isEqualTo(400);
        assertThat(revalidate(Map.of("artifactId", artifact)).status()).isEqualTo(400);
        assertThat(revalidate(Map.of("artifactId", "x", "revisionId", "y")).status()).isEqualTo(400);
        assertThat(revalidate(held, Map.of("artifactId", artifact, "revisionId", UUID.randomUUID())).status()).isEqualTo(400);
        assertThat(revalidate(workspace, List.of(held), "wrong").status()).isEqualTo(401);
    }

    @Test
    void databaseOutageFailsClosed() {
        databaseLink.cut();
        Api.Response response = revalidate(held);
        assertThat(response.status()).isEqualTo(503);
        assertThat(response.body().get("status").stringValue()).isEqualTo("UNAVAILABLE");
        databaseLink.restore();
        assertThat(revalidate(held).status()).isEqualTo(200);
    }
}
