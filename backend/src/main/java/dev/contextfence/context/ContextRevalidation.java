package dev.contextfence.context;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Answers "is every one of these exact revisions still current?" for context that a client already holds. It
 * never suggests a newer revision: output prepared from the old text would stay wrong under a new handle.
 */
@Repository
class ContextRevalidation {
    private final JdbcClient jdbc;

    ContextRevalidation(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    record Handle(UUID artifactId, UUID revisionId) {}

    enum Status { VALID, STALE, UNAVAILABLE }

    record InvalidContext(UUID artifactId, UUID revisionId, String reason) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Result(Status status, Integer checked, String reason, List<InvalidContext> invalidContexts,
            OffsetDateTime validatedAt) {}

    /** Thrown for unknown revisions and for revisions of another workspace alike. */
    static class UnknownHandle extends RuntimeException {}

    private record Row(UUID artifactId, UUID revisionId, boolean known, boolean active, boolean manifestIncomplete,
            boolean sourceChanged, OffsetDateTime validatedAt) {
        String problem() {
            // The most useful reason first: after a rebuild an old revision is both outdated and replaced.
            return sourceChanged ? "SOURCE_VERSION_CHANGED"
                    : manifestIncomplete ? "MANIFEST_INCOMPLETE"
                    : active ? null : "REVISION_REPLACED";
        }
    }

    /**
     * One statement for the whole batch. Checking handles one by one would compare them at different moments, and
     * a set that was never valid as a whole could pass.
     */
    Result check(UUID workspace, List<Handle> handles) {
        List<Row> rows = jdbc.sql("""
                with held as (
                    select * from unnest(cast(:artifacts as uuid[]), cast(:revisions as uuid[])) as h (artifact_id, revision_id))
                select h.artifact_id, h.revision_id, st.revision_id is not null as known,
                       coalesce(st.is_active, false) as active,
                       coalesce(st.manifest_incomplete, false) as manifest_incomplete,
                       coalesce(st.source_changed, false) as source_changed,
                       statement_timestamp() as validated_at
                from held h
                left join artifact_revision_status st
                       on st.workspace_id = :ws and st.artifact_id = h.artifact_id and st.revision_id = h.revision_id""")
                .param("ws", workspace)
                .param("artifacts", array(handles.stream().map(Handle::artifactId).toList()))
                .param("revisions", array(handles.stream().map(Handle::revisionId).toList()))
                .query(Row.class).list();
        if (rows.size() != handles.size() || rows.stream().anyMatch(r -> !r.known())) {
            throw new UnknownHandle();
        }
        List<InvalidContext> invalid = rows.stream().filter(r -> r.problem() != null)
                .map(r -> new InvalidContext(r.artifactId(), r.revisionId(), r.problem())).toList();
        OffsetDateTime at = rows.getFirst().validatedAt();
        return invalid.isEmpty()
                ? new Result(Status.VALID, rows.size(), null, null, at)
                : new Result(Status.STALE, rows.size(), invalid.getFirst().reason(), invalid, at);
    }

    private static String array(List<UUID> ids) {
        return ids.stream().map(UUID::toString).collect(Collectors.joining(",", "{", "}"));
    }
}
