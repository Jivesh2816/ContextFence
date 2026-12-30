package dev.contextfence.workspace;

import dev.contextfence.web.ApiException;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

@Repository
public class WorkspaceRepository {
    private final JdbcClient jdbc;

    WorkspaceRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public record Workspace(UUID id, String slug) {}

    public Workspace create(UUID id, String slug) {
        try {
            jdbc.sql("insert into workspaces (id, slug) values (:id, :slug)")
                    .param("id", id).param("slug", slug).update();
        } catch (DuplicateKeyException e) {
            throw ApiException.conflict("SLUG_EXISTS", "a workspace with this slug already exists");
        }
        return new Workspace(id, slug);
    }

    public List<Workspace> list() {
        return jdbc.sql("select id, slug from workspaces order by created_at desc, id limit 200")
                .query(Workspace.class).list();
    }

    public void requireExists(UUID id) {
        if (jdbc.sql("select 1 from workspaces where id = :id").param("id", id).query(Integer.class).optional().isEmpty()) {
            throw ApiException.notFound("workspace");
        }
    }

    /** Serializes registrations in one workspace so per-workspace limits are exact under concurrency. */
    public void lockForRegistration(UUID id) {
        jdbc.sql("select id from workspaces where id = :id for no key update")
                .param("id", id).query(UUID.class).optional()
                .orElseThrow(() -> ApiException.notFound("workspace"));
    }
}
