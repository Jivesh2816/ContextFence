package dev.contextfence.graph;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class DefinitionRepository {
    private final JdbcClient jdbc;

    DefinitionRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    int count(UUID workspace) {
        return jdbc.sql("select count(*) from artifact_defs where workspace_id = :ws")
                .param("ws", workspace).query(Integer.class).single();
    }

    Set<UUID> existingSources(UUID workspace, Collection<UUID> ids) {
        return ids.isEmpty() ? Set.of() : new TreeSet<>(
                jdbc.sql("select id from sources where workspace_id = :ws and id in (:ids)")
                        .param("ws", workspace).param("ids", ids).query(UUID.class).list());
    }

    /** Leaf sources of each parent that exists in this workspace; unknown parents are simply absent. */
    Map<UUID, Set<UUID>> closures(UUID workspace, Collection<UUID> parents) {
        Map<UUID, Set<UUID>> result = new HashMap<>();
        if (parents.isEmpty()) {
            return result;
        }
        jdbc.sql("""
                select d.id, e.source_id from artifact_defs d
                left join expected_sources e on e.artifact_id = d.id
                where d.workspace_id = :ws and d.id in (:ids)""")
                .param("ws", workspace).param("ids", parents)
                .query(rs -> {
                    Set<UUID> leaves = result.computeIfAbsent(rs.getObject("id", UUID.class), k -> new TreeSet<>());
                    UUID leaf = rs.getObject("source_id", UUID.class);
                    if (leaf != null) {
                        leaves.add(leaf);
                    }
                });
        return result;
    }

    void insert(UUID workspace, UUID id, String slug, String recipeType, String configJson) {
        jdbc.sql("""
                insert into artifact_defs (id, workspace_id, slug, recipe_type, config, desired_generation)
                values (:id, :ws, :slug, :type, cast(:config as jsonb), 1)""")
                .param("id", id).param("ws", workspace).param("slug", slug)
                .param("type", recipeType).param("config", configJson).update();
    }

    // Ascending ID order everywhere: foreign-key checks take row locks, and a fixed order avoids deadlocks.

    void insertSourceDependency(UUID workspace, UUID artifact, UUID source) {
        insertEdge("recipe_source_dependencies", "source_id", workspace, artifact, source);
    }

    void insertArtifactDependency(UUID workspace, UUID artifact, UUID parent) {
        insertEdge("recipe_artifact_dependencies", "parent_artifact_id", workspace, artifact, parent);
    }

    void insertExpectedSource(UUID workspace, UUID artifact, UUID source) {
        insertEdge("expected_sources", "source_id", workspace, artifact, source);
    }

    private void insertEdge(String table, String column, UUID workspace, UUID artifact, UUID target) {
        jdbc.sql("insert into " + table + " (workspace_id, artifact_id, " + column + ") values (:ws, :a, :t)")
                .param("ws", workspace).param("a", artifact).param("t", target).update();
    }

    /** Every definition whose lineage includes the source, locked in ascending ID order. */
    public List<UUID> lockAffectedBy(UUID source) {
        return jdbc.sql("""
                select d.id from artifact_defs d
                where d.id in (select artifact_id from expected_sources where source_id = :s)
                order by d.id for update""")
                .param("s", source).query(UUID.class).list();
    }

    /** Parents before children: a definition can only name parents that were registered before it. */
    public List<UUID> inBuildOrder(List<UUID> artifacts) {
        return artifacts.isEmpty() ? artifacts
                : jdbc.sql("select id from artifact_defs where id in (:ids) order by created_at, id")
                        .param("ids", artifacts).query(UUID.class).list();
    }

    /** Only used by the benchmark's global-rebuild baseline. */
    public List<UUID> lockAll(UUID workspace) {
        return jdbc.sql("select id from artifact_defs where workspace_id = :ws order by id for update")
                .param("ws", workspace).query(UUID.class).list();
    }

    public Optional<Long> advanceGeneration(UUID artifact) {
        return jdbc.sql("""
                update artifact_defs set desired_generation = desired_generation + 1
                where id = :id returning desired_generation""")
                .param("id", artifact).query(Long.class).optional();
    }

    public boolean exists(UUID workspace, UUID artifact) {
        return jdbc.sql("select 1 from artifact_defs where workspace_id = :ws and id = :id")
                .param("ws", workspace).param("id", artifact).query(Integer.class).optional().isPresent();
    }
}
