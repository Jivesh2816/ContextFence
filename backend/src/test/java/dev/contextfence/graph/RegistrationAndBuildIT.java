package dev.contextfence.graph;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.queue.BuildExecutor.Outcome;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

class RegistrationAndBuildIT extends IntegrationTest {

    @Test
    void persistsTheTransitiveClosureOfADiamond() {
        UUID a = api.createSource(workspace, "a", "A");
        UUID b = api.createSource(workspace, "b", "B");
        UUID left = api.template(workspace, "left", "{{a}}", List.of(a), List.of());
        UUID right = api.template(workspace, "right", "{{a}}{{b}}", List.of(a, b), List.of());
        UUID top = api.template(workspace, "top", "{{left}}{{right}}", List.of(), List.of(left, right));

        assertThat(jdbc.sql("select source_id from expected_sources where artifact_id = :id")
                .param("id", top).query(UUID.class).list()).containsExactlyInAnyOrder(a, b);
        assertThat(count("jobs where state = 'QUEUED' and generation = 1")).isEqualTo(3);
    }

    @Test
    void rejectsInvalidDependenciesAndLeavesTheGraphUnchanged() {
        UUID source = api.createSource(workspace, "a", "A");
        UUID foreign = api.createSource(api.createWorkspace("other"), "x", "X");
        Map<String, String> config = Map.of("template", "x");

        assertInvalid(List.of(), List.of(), config, "INVALID_DEPENDENCY");
        assertInvalid(List.of(foreign), List.of(), config, "INVALID_DEPENDENCY");
        assertInvalid(List.of(source, source), List.of(), config, "INVALID_DEPENDENCY");
        // A definition can only name artifacts that already exist, which is why a cycle cannot be expressed.
        assertInvalid(List.of(source), List.of(UUID.randomUUID()), config, "INVALID_DEPENDENCY");
        assertInvalid(IntStream.range(0, 17).mapToObj(i -> UUID.randomUUID()).toList(), List.of(), config, "LIMIT_EXCEEDED");
        assertInvalid(List.of(source), List.of(), Map.of(), "INVALID_CONFIG");
        assertThat(count("artifact_defs")).isZero();
        assertThat(count("jobs")).isZero();
    }

    private void assertInvalid(List<UUID> sources, List<UUID> parents, Map<String, ?> config, String code) {
        Api.Response response = api.register(workspace, "bad", "TEMPLATE", config, sources, parents);
        assertThat(response.status()).isEqualTo(400);
        assertThat(response.body().get("code").stringValue()).isEqualTo(code);
    }

    @Test
    void buildsThroughThePublicationBoundaryWithExactLineage() {
        UUID a = api.createSource(workspace, "a", "Hours: 8 AM");
        UUID b = api.createSource(workspace, "b", "B");
        UUID extract = UUID.fromString(api.register(workspace, "extract", "EXTRACT_FIELD", Map.of("field", "Hours"),
                List.of(a), List.of()).body().get("id").stringValue());
        UUID answer = api.template(workspace, "answer", "{{extract}}/{{b}}", List.of(b), List.of(extract));

        assertThat(executor.runOnce()).contains(Outcome.PUBLISHED);
        assertThat(executor.runOnce()).contains(Outcome.PUBLISHED);
        assertThat(executor.runOnce()).isEmpty();

        UUID revision = jdbc.sql("select active_revision_id from artifact_defs where id = :id")
                .param("id", answer).query(UUID.class).single();
        assertThat(jdbc.sql("select convert_from(payload, 'UTF8') from artifact_revisions where id = :id")
                .param("id", revision).query(String.class).single()).isEqualTo("{\"text\":\"8 AM/B\"}");
        assertThat(jdbc.sql("select source_id from artifact_source_versions where revision_id = :id and version = 1")
                .param("id", revision).query(UUID.class).list()).containsExactlyInAnyOrder(a, b);
        assertThat(jdbc.sql("select parent_artifact_id from artifact_revision_inputs where revision_id = :id")
                .param("id", revision).query(UUID.class).list()).containsExactly(extract);
        assertThat(jdbc.sql("select source_id from artifact_direct_source_inputs where revision_id = :id")
                .param("id", revision).query(UUID.class).list()).containsExactly(b);
        assertThat(count("jobs where state = 'SUCCEEDED'")).isEqualTo(2);
        assertThat(count("job_attempts where outcome = 'SUCCEEDED'")).isEqualTo(2);
    }
}
