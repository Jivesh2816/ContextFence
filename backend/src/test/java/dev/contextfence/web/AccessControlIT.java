package dev.contextfence.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class AccessControlIT extends IntegrationTest {

    @Test
    void requiresATokenAndSeparatesReadersFromWriters() {
        String sources = Api.ws(workspace) + "/sources";
        Map<String, String> body = Map.of("slug", "s", "content", "c");
        assertThat(api.send("GET", sources, null, null).status()).isEqualTo(401);
        assertThat(api.send("GET", sources, null, "wrong").status()).isEqualTo(401);
        assertThat(api.send("GET", sources, null, Api.READER).status()).isEqualTo(200);
        assertThat(api.send("POST", sources, body, Api.READER).status()).isEqualTo(403);
        assertThat(api.send("POST", sources, body, Api.ADMIN).status()).isEqualTo(201);
        assertThat(api.send("GET", "/actuator/prometheus", null, null).status()).isEqualTo(401);
        assertThat(api.send("GET", "/actuator/health/readiness", null, null).status()).isEqualTo(200);
    }

    @Test
    void resourcesAreInvisibleFromAnotherWorkspace() {
        UUID source = api.createSource(workspace, "s", "c");
        UUID other = api.createWorkspace("other");
        assertThat(api.updateSource(other, source, 1, "x").status()).isEqualTo(404);
        assertThat(api.get(Api.ws(other) + "/sources/" + source + "/revisions").status()).isEqualTo(404);
    }
}
