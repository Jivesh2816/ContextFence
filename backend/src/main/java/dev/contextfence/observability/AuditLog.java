package dev.contextfence.observability;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.json.JsonMapper;

/** Appends to the audit timeline inside the caller's transaction. Never put payload content in metadata. */
@Repository
public class AuditLog {
    private final JdbcClient jdbc;
    private final JsonMapper json;

    AuditLog(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    public void source(UUID workspace, UUID source, String type, Map<String, ?> metadata) {
        append(workspace, source, null, null, type, metadata);
    }

    public void artifact(UUID workspace, UUID artifact, String type, Map<String, ?> metadata) {
        append(workspace, null, artifact, null, type, metadata);
    }

    public void job(UUID workspace, UUID artifact, UUID job, String type, Map<String, ?> metadata) {
        append(workspace, null, artifact, job, type, metadata);
    }

    public void workspace(UUID workspace, String type, Map<String, ?> metadata) {
        append(workspace, null, null, null, type, metadata);
    }

    private void append(UUID workspace, UUID source, UUID artifact, UUID job, String type, Map<String, ?> metadata) {
        Map<String, Object> entry = new LinkedHashMap<>(metadata);
        Tracing.correlate(entry);
        jdbc.sql("""
                insert into audit_events (id, workspace_id, source_id, artifact_id, job_id, type, metadata)
                values (:id, :workspace, :source, :artifact, :job, :type, cast(:metadata as jsonb))
                """)
                .param("id", UUID.randomUUID())
                .param("workspace", workspace)
                .param("source", source, java.sql.Types.OTHER)
                .param("artifact", artifact, java.sql.Types.OTHER)
                .param("job", job, java.sql.Types.OTHER)
                .param("type", type)
                .param("metadata", json.writeValueAsString(entry))
                .update();
    }
}
