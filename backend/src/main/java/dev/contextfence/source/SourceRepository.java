package dev.contextfence.source;

import dev.contextfence.observability.Tracing;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class SourceRepository {
    private final JdbcClient jdbc;

    SourceRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public record SourceView(UUID id, String slug, long currentVersion, OffsetDateTime createdAt, OffsetDateTime updatedAt) {}

    public record RevisionView(long version, String sha256, int sizeBytes, OffsetDateTime createdAt, boolean current) {}

    void insertSource(UUID workspace, UUID id, String slug) {
        jdbc.sql("insert into sources (id, workspace_id, slug, current_version) values (:id, :ws, :slug, 1)")
                .param("id", id).param("ws", workspace).param("slug", slug).update();
    }

    void insertRevision(UUID source, long version, byte[] payload, String sha256) {
        jdbc.sql("insert into source_revisions (source_id, version, payload, sha256) values (:id, :v, :payload, :sha)")
                .param("id", source).param("v", version).param("payload", payload).param("sha", sha256).update();
    }

    int count(UUID workspace) {
        return jdbc.sql("select count(*) from sources where workspace_id = :ws")
                .param("ws", workspace).query(Integer.class).single();
    }

    Optional<Long> lockCurrentVersion(UUID workspace, UUID source) {
        return jdbc.sql("select current_version from sources where workspace_id = :ws and id = :id for update")
                .param("ws", workspace).param("id", source).query(Long.class).optional();
    }

    void advanceTo(UUID source, long version) {
        jdbc.sql("update sources set current_version = :v, updated_at = clock_timestamp() where id = :id")
                .param("id", source).param("v", version).update();
    }

    void insertUpdateEvent(UUID source, long version) {
        jdbc.sql("insert into outbox_events (id, source_id, source_version, event_type, trace_parent) values (:id, :s, :v, 'SOURCE_UPDATED', :trace)")
                .param("id", UUID.randomUUID()).param("s", source).param("v", version)
                .param("trace", Tracing.currentTraceparent()).update();
    }

    Optional<SourceView> find(UUID workspace, UUID source) {
        return jdbc.sql("""
                select id, slug, current_version, created_at, updated_at from sources
                where workspace_id = :ws and id = :id""")
                .param("ws", workspace).param("id", source).query(SourceView.class).optional();
    }

    List<SourceView> list(UUID workspace, String afterSlug, int limit) {
        return jdbc.sql("""
                select id, slug, current_version, created_at, updated_at from sources
                where workspace_id = :ws and slug > :after order by slug limit :limit""")
                .param("ws", workspace).param("after", afterSlug).param("limit", limit).query(SourceView.class).list();
    }

    List<RevisionView> revisions(UUID source, long beforeVersion, int limit) {
        return jdbc.sql("""
                select r.version, r.sha256, length(r.payload) as size_bytes, r.created_at,
                       r.version = s.current_version as current
                from source_revisions r join sources s on s.id = r.source_id
                where r.source_id = :id and r.version < :before order by r.version desc limit :limit""")
                .param("id", source).param("before", beforeVersion).param("limit", limit)
                .query(RevisionView.class).list();
    }
}
