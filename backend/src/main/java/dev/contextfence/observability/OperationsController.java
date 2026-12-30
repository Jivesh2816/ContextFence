package dev.contextfence.observability;

import dev.contextfence.web.ApiException;
import dev.contextfence.web.Page;
import dev.contextfence.workspace.WorkspaceRepository;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Read-only operator views. */
@RestController
@Profile("api")
@RequestMapping("/api/v1/workspaces/{workspaceId}")
class OperationsController {
    private static final Set<String> STATES =
            Set.of("QUEUED", "RUNNING", "WAITING_DEPENDENCY", "SUCCEEDED", "SUPERSEDED", "DEAD_LETTER");

    private final OperationsQueries queries;
    private final Metrics metrics;
    private final WorkspaceRepository workspaces;

    OperationsController(OperationsQueries queries, Metrics metrics, WorkspaceRepository workspaces) {
        this.queries = queries;
        this.metrics = metrics;
        this.workspaces = workspaces;
    }

    @GetMapping("/jobs")
    Page<OperationsQueries.JobView> jobs(@PathVariable UUID workspaceId, @RequestParam(required = false) UUID artifactId,
            @RequestParam(required = false) String state, @RequestParam(defaultValue = "" + Long.MAX_VALUE) long cursor,
            @RequestParam(defaultValue = "50") int limit) {
        Page.checkLimit(limit);
        if (state != null && !STATES.contains(state)) {
            throw ApiException.badRequest("INVALID_REQUEST", "unknown job state");
        }
        workspaces.requireExists(workspaceId);
        return Page.of(queries.jobs(workspaceId, artifactId, state, cursor, limit + 1), limit, OperationsQueries.JobView::seq);
    }

    @GetMapping("/events")
    Page<OperationsQueries.EventView> events(@PathVariable UUID workspaceId,
            @RequestParam(required = false) UUID sourceId, @RequestParam(required = false) UUID artifactId,
            @RequestParam(required = false) UUID jobId, @RequestParam(defaultValue = "" + Long.MAX_VALUE) long cursor,
            @RequestParam(defaultValue = "50") int limit) {
        Page.checkLimit(limit);
        workspaces.requireExists(workspaceId);
        return Page.of(queries.events(workspaceId, sourceId, artifactId, jobId, cursor, limit + 1), limit,
                OperationsQueries.EventView::seq);
    }

    record Summary(OperationsQueries.State state, Metrics.ProcessView thisProcess) {}

    /** {@code state} is durable and workspace-scoped; {@code thisProcess} counts since this API process started. */
    @GetMapping("/metrics/summary")
    Summary summary(@PathVariable UUID workspaceId) {
        workspaces.requireExists(workspaceId);
        return new Summary(queries.state(workspaceId), metrics.view());
    }
}
