package dev.contextfence.web;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.web.server.LocalServerPort;

class AccessControlIT extends IntegrationTest {
    @LocalServerPort
    int serverPort;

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

    @Test
    void oversizedBodiesAreRefusedBeforeParsing() throws Exception {
        String path = Api.ws(workspace) + "/context/revalidate";
        // Just over 2 MiB, inside a field that nothing else limits before parsing.
        String huge = "{\"contexts\":[{\"artifactId\":\"" + "a".repeat(2 * 1024 * 1024) + "\"}]}";
        Api.Response announced = api.send("POST", path, huge, Api.READER);
        assertThat(announced.status()).isEqualTo(413);
        assertThat(announced.body().get("code").stringValue()).isEqualTo("REQUEST_TOO_LARGE");

        // A chunked request has no Content-Length, so the bytes have to be counted.
        HttpRequest chunked = HttpRequest.newBuilder(URI.create("http://localhost:" + serverPort + path))
                .header("Content-Type", "application/json").header("Authorization", "Bearer " + Api.READER)
                .POST(HttpRequest.BodyPublishers.ofInputStream(
                        () -> new ByteArrayInputStream(huge.getBytes(StandardCharsets.UTF_8))))
                .build();
        try (HttpClient client = HttpClient.newHttpClient()) {
            HttpResponse<String> response = client.send(chunked, HttpResponse.BodyHandlers.ofString());
            assertThat(response.statusCode()).isEqualTo(413);
        }
        // The largest legal payload still fits, even when JSON has to escape every character of it.
        String escaped = "{\"slug\":\"big\",\"content\":\"" + "\\u0001".repeat(262_144) + "\"}";
        assertThat(api.send("POST", Api.ws(workspace) + "/sources", escaped, Api.ADMIN).status()).isEqualTo(201);
    }
}
