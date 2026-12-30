package dev.contextfence.artifact;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import tools.jackson.databind.JsonNode;

/** Response of a guarded read. {@code payload} is present if and only if the status is FRESH. */
@JsonInclude(JsonInclude.Include.NON_NULL)
record ReadResult(
        UUID artifactId, FreshnessStatus status, UUID revisionId, Long generation, Boolean rebuilding, String reason,
        List<SourceVersion> sourceVersions, List<Mismatch> mismatches, JsonNode payload, OffsetDateTime validatedAt) {

    record SourceVersion(UUID sourceId, String slug, long version) {}

    record Mismatch(UUID sourceId, String slug, Long pinned, long current) {}

    static ReadResult fresh(UUID artifact, UUID revision, long generation, List<SourceVersion> versions,
            JsonNode payload, OffsetDateTime at) {
        return new ReadResult(artifact, FreshnessStatus.FRESH, revision, generation, null, null, versions, null, payload, at);
    }

    static ReadResult blocked(UUID artifact, FreshnessStatus status, boolean rebuilding, String reason,
            List<Mismatch> mismatches, OffsetDateTime at) {
        return new ReadResult(artifact, status, null, null, rebuilding, reason, null, mismatches, null, at);
    }

    static ReadResult unavailable(UUID artifact) {
        return new ReadResult(artifact, FreshnessStatus.UNAVAILABLE, null, null, null, "VALIDATION_UNAVAILABLE",
                null, null, null, null);
    }
}
