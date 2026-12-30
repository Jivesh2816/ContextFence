package dev.contextfence.artifact;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.contextfence.artifact.ArtifactQueries.Candidate;
import dev.contextfence.artifact.ArtifactQueries.Edge;
import dev.contextfence.artifact.ArtifactQueries.ParentPin;
import dev.contextfence.artifact.ArtifactQueries.SourceNode;
import dev.contextfence.artifact.ArtifactQueries.SourcePin;
import dev.contextfence.artifact.ArtifactQueries.Summary;
import dev.contextfence.artifact.ArtifactQueries.Verdict;
import dev.contextfence.config.Tx;
import dev.contextfence.observability.Metrics;
import dev.contextfence.web.ApiException;
import dev.contextfence.web.Page;
import dev.contextfence.workspace.WorkspaceRepository;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/workspaces/{workspaceId}")
class ArtifactController {
    private static final Logger log = LoggerFactory.getLogger(ArtifactController.class);

    private final GuardedReadService reads;
    private final ArtifactQueries queries;
    private final WorkspaceRepository workspaces;
    private final Tx tx;
    private final Metrics metrics;
    private final ActivityRecorder activity;

    ArtifactController(GuardedReadService reads, ArtifactQueries queries, WorkspaceRepository workspaces, Tx tx,
            Metrics metrics, ActivityRecorder activity) {
        this.reads = reads;
        this.queries = queries;
        this.workspaces = workspaces;
        this.tx = tx;
        this.metrics = metrics;
        this.activity = activity;
    }

    @GetMapping("/artifacts/{id}")
    ResponseEntity<ReadResult> read(@PathVariable UUID workspaceId, @PathVariable UUID id) {
        long start = System.nanoTime();
        ReadResult result;
        try {
            result = reads.read(workspaceId, id);
        } catch (DataAccessException e) {
            log.warn("guarded read could not be validated: {}", e.getClass().getSimpleName());
            result = ReadResult.unavailable(id);
        }
        metrics.read(result.status().name(), start);
        activity.read(workspaceId, result);
        int status = switch (result.status()) {
            case FRESH -> 200;
            case STALE -> 409;
            case MISSING -> 202;
            case UNAVAILABLE -> 503;
        };
        return ResponseEntity.status(status).body(result);
    }

    @GetMapping("/artifacts")
    Page<Summary> list(@PathVariable UUID workspaceId, @RequestParam(defaultValue = "") String cursor,
            @RequestParam(defaultValue = "50") int limit) {
        Page.checkLimit(limit);
        workspaces.requireExists(workspaceId);
        return Page.of(queries.list(workspaceId, cursor, limit + 1), limit, Summary::slug);
    }

    record ManifestLine(UUID sourceId, String slug, Long pinned, long current, boolean matches) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Lineage(UUID artifactId, FreshnessStatus status, UUID revisionId, Long generation,
            List<SourcePin> directSources, List<ParentPin> directArtifacts, List<ManifestLine> manifest) {}

    /** Provenance only. A stale revision's versions may be inspected, its content may not. */
    @GetMapping("/artifacts/{id}/lineage")
    Lineage lineage(@PathVariable UUID workspaceId, @PathVariable UUID id) {
        return tx.snapshot(() -> {
            Candidate candidate = queries.candidate(workspaceId, id).orElseThrow(() -> ApiException.notFound("artifact"));
            Verdict verdict = queries.validate(workspaceId, id, candidate);
            List<ManifestLine> manifest = queries.manifest(verdict).stream()
                    .map(m -> new ManifestLine(m.sourceId(), m.slug(), m.pinned(), m.current(), m.matches())).toList();
            if (candidate.revisionId() == null) {
                return new Lineage(id, FreshnessStatus.MISSING, null, null, List.of(), List.of(), manifest);
            }
            return new Lineage(id, verdict.fresh() ? FreshnessStatus.FRESH : FreshnessStatus.STALE,
                    candidate.revisionId(), verdict.generation(), queries.directSourcePins(candidate.revisionId()),
                    queries.parentPins(candidate.revisionId()), manifest);
        });
    }

    record Graph(List<SourceNode> sources, List<Summary> artifacts, List<Edge> edges) {}

    @GetMapping("/graph")
    Graph graph(@PathVariable UUID workspaceId) {
        workspaces.requireExists(workspaceId);
        return tx.snapshot(() -> new Graph(queries.sourceNodes(workspaceId),
                queries.list(workspaceId, "", 1_000), queries.edges(workspaceId)));
    }
}
