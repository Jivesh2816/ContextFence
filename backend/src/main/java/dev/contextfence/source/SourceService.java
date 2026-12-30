package dev.contextfence.source;

import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.ContextFenceProperties;
import dev.contextfence.config.Hashing;
import dev.contextfence.config.Tx;
import dev.contextfence.observability.AuditLog;
import dev.contextfence.observability.Tracing;
import dev.contextfence.source.SourceRepository.SourceView;
import dev.contextfence.web.ApiException;
import dev.contextfence.workspace.WorkspaceRepository;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

@Service
public class SourceService {
    private final Tx tx;
    private final SourceRepository sources;
    private final WorkspaceRepository workspaces;
    private final AuditLog audit;
    private final ContextFenceProperties.Limits limits;
    private final Checkpoints checkpoints;
    private final Tracing tracing;

    SourceService(Tx tx, SourceRepository sources, WorkspaceRepository workspaces, AuditLog audit,
            ContextFenceProperties properties, Checkpoints checkpoints, Tracing tracing) {
        this.tx = tx;
        this.sources = sources;
        this.workspaces = workspaces;
        this.audit = audit;
        this.limits = properties.limits();
        this.checkpoints = checkpoints;
        this.tracing = tracing;
    }

    public SourceView create(UUID workspace, String slug, String content) {
        byte[] payload = bytes(content);
        UUID id = UUID.randomUUID();
        try {
            return tx.write(() -> {
                workspaces.lockForRegistration(workspace);
                if (sources.count(workspace) >= limits.maxSources()) {
                    throw ApiException.badRequest("LIMIT_EXCEEDED", "source limit reached for this workspace");
                }
                sources.insertSource(workspace, id, slug);
                sources.insertRevision(id, 1, payload, Hashing.sha256(payload));
                audit.source(workspace, id, "SOURCE_CREATED", Map.of("version", 1));
                return sources.find(workspace, id).orElseThrow();
            });
        } catch (DuplicateKeyException e) {
            throw ApiException.conflict("SLUG_EXISTS", "a source with this slug already exists");
        }
    }

    /**
     * The new revision, the current pointer and the durable event commit together or not at all. From the
     * moment this commits every guarded read rejects older artifacts, whether or not the dispatcher has run.
     */
    public SourceView update(UUID workspace, UUID source, long expectedVersion, String content) {
        byte[] payload = bytes(content);
        return tracing.span("contextfence.source.update", span -> {
            SourceView updated = updateInTx(workspace, source, expectedVersion, payload);
            span.setAttribute("contextfence.source.id", source.toString())
                    .setAttribute("contextfence.source.version", updated.currentVersion());
            return updated;
        });
    }

    private SourceView updateInTx(UUID workspace, UUID source, long expectedVersion, byte[] payload) {
        return tx.write(() -> {
            long current = sources.lockCurrentVersion(workspace, source)
                    .orElseThrow(() -> ApiException.notFound("source"));
            if (current != expectedVersion) {
                throw ApiException.conflict("VERSION_CONFLICT",
                        "expected version " + expectedVersion + " but current version is " + current);
            }
            long next = current + 1;
            sources.insertRevision(source, next, payload, Hashing.sha256(payload));
            sources.advanceTo(source, next);
            sources.insertUpdateEvent(source, next);
            audit.source(workspace, source, "SOURCE_UPDATED", Map.of("version", next, "previousVersion", current));
            checkpoints.reached(Checkpoints.Point.SOURCE_UPDATE_BEFORE_COMMIT, source);
            return sources.find(workspace, source).orElseThrow();
        });
    }

    private byte[] bytes(String content) {
        byte[] payload = content.getBytes(StandardCharsets.UTF_8);
        if (payload.length > limits.maxPayloadBytes()) {
            throw ApiException.badRequest("PAYLOAD_TOO_LARGE", "content exceeds " + limits.maxPayloadBytes() + " bytes");
        }
        return payload;
    }
}
