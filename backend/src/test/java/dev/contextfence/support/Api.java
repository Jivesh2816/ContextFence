package dev.contextfence.support;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Minimal HTTP client that sees what a real caller sees. */
public class Api {
    public static final String ADMIN = "test-admin-token";
    public static final String READER = "test-read-token";

    private static final JsonMapper JSON = JsonMapper.shared();
    private final HttpClient http = HttpClient.newHttpClient();
    private final String base;
    /** Sent with every request when set, the way a traced client does. */
    public String traceparent;

    public record Response(int status, JsonNode body, String raw, java.net.http.HttpHeaders headers) {}

    Api(int port) {
        base = "http://localhost:" + port;
    }

    public Response send(String method, String path, Object body, String token) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(base + path))
                .header("Content-Type", "application/json")
                .method(method, body == null
                        ? HttpRequest.BodyPublishers.noBody()
                        : HttpRequest.BodyPublishers.ofString(body instanceof String s ? s : JSON.writeValueAsString(body)));
        if (token != null) {
            request.header("Authorization", "Bearer " + token);
        }
        if (traceparent != null) {
            request.header("traceparent", traceparent).header("baggage", "note=smuggled");
        }
        try {
            HttpResponse<String> r = http.send(request.build(), HttpResponse.BodyHandlers.ofString());
            JsonNode json = r.body().startsWith("{") || r.body().startsWith("[") ? JSON.readTree(r.body()) : null;
            return new Response(r.statusCode(), json, r.body(), r.headers());
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError(e);
        }
    }

    public Response get(String path) {
        return send("GET", path, null, ADMIN);
    }

    public Response post(String path, Object body) {
        return send("POST", path, body, ADMIN);
    }

    public static String ws(UUID workspace) {
        return "/api/v1/workspaces/" + workspace;
    }

    public UUID createWorkspace(String slug) {
        return id(post("/api/v1/workspaces", Map.of("slug", slug)));
    }

    public UUID createSource(UUID workspace, String slug, String content) {
        return id(post(ws(workspace) + "/sources", Map.of("slug", slug, "content", content)));
    }

    public Response updateSource(UUID workspace, UUID source, long expected, String content) {
        return send("PATCH", ws(workspace) + "/sources/" + source,
                Map.of("expectedVersion", expected, "content", content), ADMIN);
    }

    public Response register(UUID workspace, String slug, String type, Map<String, ?> config,
            List<UUID> sources, List<UUID> parents) {
        return post(ws(workspace) + "/artifacts", Map.of(
                "slug", slug, "recipeType", type, "config", config, "sourceIds", sources, "artifactIds", parents));
    }

    public UUID template(UUID workspace, String slug, String template, List<UUID> sources, List<UUID> parents) {
        return id(register(workspace, slug, "TEMPLATE", Map.of("template", template), sources, parents));
    }

    public Response read(UUID workspace, UUID artifact) {
        return get(ws(workspace) + "/artifacts/" + artifact);
    }

    private static UUID id(Response response) {
        assertThat(response.status()).as(response.raw()).isEqualTo(201);
        return UUID.fromString(response.body().get("id").stringValue());
    }
}
