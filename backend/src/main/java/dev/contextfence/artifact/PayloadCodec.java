package dev.contextfence.artifact;

import java.nio.charset.StandardCharsets;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Artifact payloads are stored as the UTF-8 bytes of {@code {"text":"..."}} with no extra whitespace. The
 * SHA-256 in every revision covers exactly these bytes.
 */
@Component
public class PayloadCodec {
    private final JsonMapper json;

    PayloadCodec(JsonMapper json) {
        this.json = json;
    }

    public byte[] encode(String text) {
        return json.writeValueAsString(json.createObjectNode().put("text", text)).getBytes(StandardCharsets.UTF_8);
    }

    public JsonNode decode(byte[] payload) {
        return json.readTree(payload);
    }

    String text(byte[] payload) {
        return decode(payload).get("text").stringValue();
    }
}
