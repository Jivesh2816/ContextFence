package dev.contextfence.graph;

import dev.contextfence.config.ContextFenceProperties;
import dev.contextfence.config.Tx;
import dev.contextfence.observability.AuditLog;
import dev.contextfence.processor.Processor;
import dev.contextfence.processor.ProcessorRegistry;
import dev.contextfence.queue.JobQueue;
import dev.contextfence.web.ApiException;
import dev.contextfence.workspace.WorkspaceRepository;
import java.nio.charset.StandardCharsets;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;

@Service
public class DefinitionService {
    private final Tx tx;
    private final DefinitionRepository definitions;
    private final WorkspaceRepository workspaces;
    private final ProcessorRegistry processors;
    private final JobQueue jobs;
    private final AuditLog audit;
    private final ContextFenceProperties.Limits limits;

    DefinitionService(Tx tx, DefinitionRepository definitions, WorkspaceRepository workspaces,
            ProcessorRegistry processors, JobQueue jobs, AuditLog audit, ContextFenceProperties properties) {
        this.tx = tx;
        this.definitions = definitions;
        this.workspaces = workspaces;
        this.processors = processors;
        this.jobs = jobs;
        this.audit = audit;
        this.limits = properties.limits();
    }

    public record Registered(UUID id, String slug, String recipeType, long desiredGeneration, Set<UUID> expectedSources) {}

    /** Registers an immutable recipe and queues its first build in the same transaction. */
    public Registered register(UUID workspace, String slug, String recipeType, JsonNode config,
            List<UUID> sourceIds, List<UUID> artifactIds) {
        Set<UUID> sources = distinct(sourceIds);
        Set<UUID> parents = distinct(artifactIds);
        int fanIn = sources.size() + parents.size();
        if (fanIn == 0) {
            throw invalidDependency("at least one source or artifact input is required");
        }
        if (fanIn > limits.maxFanIn()) {
            throw ApiException.badRequest("LIMIT_EXCEEDED", "an artifact can have at most " + limits.maxFanIn() + " inputs");
        }
        String configJson = validateRecipe(recipeType, config, fanIn);
        UUID id = UUID.randomUUID();
        try {
            return tx.write(() -> {
                workspaces.lockForRegistration(workspace);
                if (definitions.count(workspace) >= limits.maxArtifacts()) {
                    throw ApiException.badRequest("LIMIT_EXCEEDED", "artifact limit reached for this workspace");
                }
                // Both lookups are workspace-scoped, so a foreign ID looks exactly like a missing one.
                if (!definitions.existingSources(workspace, sources).equals(sources)) {
                    throw invalidDependency("unknown source input");
                }
                Map<UUID, Set<UUID>> parentClosures = definitions.closures(workspace, parents);
                if (!parentClosures.keySet().equals(parents)) {
                    throw invalidDependency("unknown artifact input");
                }
                Set<UUID> expected = DependencyClosure.compute(sources, parentClosures);

                definitions.insert(workspace, id, slug, recipeType, configJson);
                sources.forEach(s -> definitions.insertSourceDependency(workspace, id, s));
                parents.forEach(p -> definitions.insertArtifactDependency(workspace, id, p));
                expected.forEach(s -> definitions.insertExpectedSource(workspace, id, s));
                jobs.enqueue(id, 1);
                audit.artifact(workspace, id, "ARTIFACT_REGISTERED", Map.of("recipeType", recipeType, "sources", expected.size()));
                return new Registered(id, slug, recipeType, 1, expected);
            });
        } catch (DuplicateKeyException e) {
            throw ApiException.conflict("SLUG_EXISTS", "an artifact with this slug already exists");
        }
    }

    /** Asks for a new build of the same recipe. Does not affect freshness and bypasses no check. */
    public long requestRebuild(UUID workspace, UUID artifact) {
        return tx.write(() -> {
            if (!definitions.exists(workspace, artifact)) {
                throw ApiException.notFound("artifact");
            }
            long generation = definitions.advanceGeneration(artifact).orElseThrow();
            jobs.enqueue(artifact, generation);
            audit.artifact(workspace, artifact, "REBUILD_REQUESTED", Map.of("generation", generation));
            return generation;
        });
    }

    private String validateRecipe(String recipeType, JsonNode config, int fanIn) {
        Processor processor = processors.find(recipeType)
                .orElseThrow(() -> ApiException.badRequest("UNKNOWN_RECIPE", "unknown recipeType"));
        if (config == null || !config.isObject()) {
            throw ApiException.badRequest("INVALID_CONFIG", "config must be a JSON object");
        }
        String text = config.toString();
        if (text.getBytes(StandardCharsets.UTF_8).length > limits.maxConfigBytes()) {
            throw ApiException.badRequest("INVALID_CONFIG", "config exceeds " + limits.maxConfigBytes() + " bytes");
        }
        try {
            processor.validate(config, fanIn);
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("INVALID_CONFIG", e.getMessage());
        }
        return text;
    }

    private static Set<UUID> distinct(Collection<UUID> ids) {
        if (ids == null) {
            return Set.of();
        }
        if (ids.stream().anyMatch(java.util.Objects::isNull)) {
            throw invalidDependency("input IDs must not be null");
        }
        Set<UUID> set = new TreeSet<>(ids);
        if (set.size() != ids.size()) {
            throw invalidDependency("duplicate input ID");
        }
        return set;
    }

    private static ApiException invalidDependency(String message) {
        return ApiException.badRequest("INVALID_DEPENDENCY", message);
    }
}
