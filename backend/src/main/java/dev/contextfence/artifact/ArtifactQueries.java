package dev.contextfence.artifact;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import tools.jackson.databind.JavaType;
import tools.jackson.databind.json.JsonMapper;

@Repository
class ArtifactQueries {
    /** Work is under way for the wanted generation, or a committed source change is still to be dispatched. */
    private static final String REBUILDING = """
            (exists (select 1 from jobs j where j.artifact_id = d.id and j.generation = d.desired_generation
                       and j.state in ('QUEUED', 'RUNNING', 'WAITING_DEPENDENCY'))
             or exists (select 1 from expected_sources e join outbox_events o on o.source_id = e.source_id
                        where e.artifact_id = d.id and o.processed_at is null))""";

    /** Manifest with pinned and current versions; a declared source without a pin appears with pinned = null. */
    private static final String MANIFEST = """
            (select coalesce(json_agg(json_build_object('sourceId', s.id, 'slug', s.slug,
                                                        'pinned', m.version, 'current', s.current_version)
                                      order by s.slug), '[]')::text
             from expected_sources e join sources s on s.id = e.source_id
             left join artifact_source_versions m on m.revision_id = st.revision_id and m.source_id = e.source_id
             where e.artifact_id = d.id)""";

    private final JdbcClient jdbc;
    private final JsonMapper json;
    private final JavaType manifestType;

    ArtifactQueries(JdbcClient jdbc, JsonMapper json) {
        this.jdbc = jdbc;
        this.json = json;
        this.manifestType = json.getTypeFactory().constructCollectionType(List.class, ManifestEntry.class);
    }

    record ManifestEntry(UUID sourceId, String slug, Long pinned, long current) {
        boolean matches() {
            return pinned != null && pinned == current;
        }
    }

    record Candidate(UUID revisionId, String sha256) {}

    record Verdict(UUID activeRevisionId, Long generation, boolean fresh, boolean manifestIncomplete,
            boolean rebuilding, String manifestJson, OffsetDateTime validatedAt) {}

    record Summary(UUID id, String slug, String recipeType, FreshnessStatus status, boolean rebuilding,
            UUID activeRevisionId, Long generation, long desiredGeneration, OffsetDateTime publishedAt) {}

    record ParentPin(UUID artifactId, String slug, UUID revisionId, long generation) {}

    record SourcePin(UUID sourceId, String slug, long version) {}

    /** {@code outdated}: the active revision was built from an older version of this direct source. */
    record Edge(UUID from, UUID to, String kind, boolean outdated) {}

    record SourceNode(UUID id, String slug, long currentVersion) {}

    Optional<Candidate> candidate(UUID workspace, UUID artifact) {
        return jdbc.sql("""
                select r.id as revision_id, r.sha256 from artifact_defs d
                left join artifact_revisions r on r.id = d.active_revision_id
                where d.workspace_id = :ws and d.id = :id""")
                .param("ws", workspace).param("id", artifact).query(Candidate.class).optional();
    }

    byte[] payload(UUID revision) {
        return jdbc.sql("select payload from artifact_revisions where id = :id")
                .param("id", revision).query(byte[].class).single();
    }

    /**
     * The authoritative check. It is one statement on purpose: under READ COMMITTED one statement sees one
     * snapshot, so the pointer, the manifest and all current source versions are compared at the same instant.
     * That snapshot is the moment at which a successful read is known to be fresh.
     */
    Verdict validate(UUID workspace, UUID artifact, Candidate candidate) {
        return jdbc.sql("select d.active_revision_id, st.generation,"
                + " coalesce(st.is_active and not st.manifest_incomplete and not st.source_changed"
                + "          and st.sha256 = :sha, false) as fresh,"
                + " coalesce(st.manifest_incomplete, false) as manifest_incomplete, "
                + REBUILDING + " as rebuilding, " + MANIFEST + " as manifest_json, statement_timestamp() as validated_at"
                + " from artifact_defs d"
                + " left join artifact_revision_status st on st.artifact_id = d.id and st.revision_id = :rev"
                + " where d.workspace_id = :ws and d.id = :id")
                .param("ws", workspace).param("id", artifact)
                .param("rev", candidate.revisionId(), java.sql.Types.OTHER).param("sha", candidate.sha256())
                .query(Verdict.class).single();
    }

    List<ManifestEntry> manifest(Verdict verdict) {
        return json.readValue(verdict.manifestJson(), manifestType);
    }

    List<Summary> list(UUID workspace, String afterSlug, int limit) {
        return jdbc.sql("select d.id, d.slug, d.recipe_type,"
                + " case when st.revision_id is null then 'MISSING'"
                + "      when st.manifest_incomplete or st.source_changed then 'STALE' else 'FRESH' end as status, "
                + REBUILDING + " as rebuilding, d.active_revision_id, st.generation, d.desired_generation,"
                + " st.created_at as published_at from artifact_defs d"
                + " left join artifact_revision_status st on st.artifact_id = d.id and st.revision_id = d.active_revision_id"
                + " where d.workspace_id = :ws and d.slug > :after order by d.slug limit :limit")
                .param("ws", workspace).param("after", afterSlug).param("limit", limit).query(Summary.class).list();
    }

    List<ParentPin> parentPins(UUID revision) {
        return jdbc.sql("""
                select i.parent_artifact_id as artifact_id, p.slug, i.parent_revision_id as revision_id, r.generation
                from artifact_revision_inputs i
                join artifact_defs p on p.id = i.parent_artifact_id
                join artifact_revisions r on r.id = i.parent_revision_id
                where i.revision_id = :id order by p.slug""")
                .param("id", revision).query(ParentPin.class).list();
    }

    List<SourcePin> directSourcePins(UUID revision) {
        return jdbc.sql("""
                select i.source_id, s.slug, i.version from artifact_direct_source_inputs i
                join sources s on s.id = i.source_id where i.revision_id = :id order by s.slug""")
                .param("id", revision).query(SourcePin.class).list();
    }

    List<SourceNode> sourceNodes(UUID workspace) {
        return jdbc.sql("select id, slug, current_version from sources where workspace_id = :ws order by slug")
                .param("ws", workspace).query(SourceNode.class).list();
    }

    List<Edge> edges(UUID workspace) {
        return jdbc.sql("""
                select r.source_id, r.artifact_id, 'SOURCE', coalesce(i.version <> s.current_version, false)
                from recipe_source_dependencies r
                join sources s on s.id = r.source_id
                join artifact_defs d on d.id = r.artifact_id
                left join artifact_direct_source_inputs i on i.revision_id = d.active_revision_id and i.source_id = s.id
                where r.workspace_id = :ws
                union all
                select parent_artifact_id, artifact_id, 'ARTIFACT', false
                from recipe_artifact_dependencies where workspace_id = :ws""")
                .param("ws", workspace)
                .query((rs, n) -> new Edge(rs.getObject(1, UUID.class), rs.getObject(2, UUID.class), rs.getString(3), rs.getBoolean(4)))
                .list();
    }
}
