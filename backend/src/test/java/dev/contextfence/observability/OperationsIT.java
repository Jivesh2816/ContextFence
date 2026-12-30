package dev.contextfence.observability;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

class OperationsIT extends IntegrationTest {

    @Test
    void timelineJobsAndSummaryTellTheRaceWithoutLeakingContent() {
        UUID source = api.createSource(workspace, "s", "secret-v1");
        UUID artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        settle();
        api.post(Api.ws(workspace) + "/artifacts/" + artifact + "/rebuild", null);
        barriers.onNext(Point.WORKER_AFTER_CAPTURE, () -> api.updateSource(workspace, source, 1, "secret-v2"));
        executor.runOnce();
        assertThat(api.read(workspace, artifact).status()).isEqualTo(409);

        long deadline = System.nanoTime() + 5_000_000_000L;
        while (count("audit_events where type = 'READ_BLOCKED'") == 0) {
            assertThat(System.nanoTime()).as("blocked read was never recorded").isLessThan(deadline);
        }
        Api.Response events = api.get(Api.ws(workspace) + "/events");
        assertThat(types(events.body())).contains("SOURCE_CREATED", "ARTIFACT_REGISTERED", "REVISION_PUBLISHED",
                "SOURCE_UPDATED", "PUBLICATION_REJECTED", "READ_BLOCKED");
        assertThat(events.raw()).doesNotContain("secret");
        assertThat(types(api.get(Api.ws(workspace) + "/events?sourceId=" + source).body()))
                .containsExactly("SOURCE_UPDATED", "SOURCE_CREATED");
        Api.Response page = api.get(Api.ws(workspace) + "/events?limit=2");
        assertThat(page.body().get("items")).hasSize(2);
        assertThat(api.get(Api.ws(workspace) + "/events?limit=2&cursor=" + page.body().get("nextCursor").stringValue())
                .body().get("items")).hasSize(2);

        JsonNode job = api.get(Api.ws(workspace) + "/jobs?state=SUPERSEDED").body().get("items").get(0);
        assertThat(job.get("lastReason").stringValue()).isEqualTo("STALE_INPUT");
        assertThat(api.get(Api.ws(workspace) + "/jobs?state=nope").status()).isEqualTo(400);

        JsonNode summary = api.get(Api.ws(workspace) + "/metrics/summary").body();
        assertThat(summary.get("state").get("stale").asInt()).isOne();
        assertThat(summary.get("state").get("rejectedPublications").asInt()).isOne();
        assertThat(summary.get("state").get("undispatchedEvents").asInt()).isOne();
        assertThat(summary.get("thisProcess").get("readsByStatus").get("stale").asLong()).isPositive();
    }

    @Test
    void prometheusExposesDomainMetersWithoutIdentifiers() {
        UUID source = api.createSource(workspace, "s", "v1");
        UUID artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        settle();
        api.read(workspace, artifact);
        String text = api.get("/actuator/prometheus").raw();
        assertThat(text).contains("contextfence_reads_total{status=\"fresh\"}", "contextfence_job_attempts_total",
                "contextfence_queue_depth", "contextfence_cache_requests_total");
        assertThat(text).doesNotContain(artifact.toString()).doesNotContain(workspace.toString());
    }

    @Test
    void demoControlsDoNotExistOutsideTheDemoProfile() {
        assertThat(api.post("/demo/dispatcher/pause", null).status()).isEqualTo(404);
        assertThat(api.get("/v3/api-docs").status()).isEqualTo(200);
    }

    private static List<String> types(JsonNode page) {
        return page.get("items").valueStream().map(e -> e.get("type").stringValue()).toList();
    }
}
