package dev.contextfence.context;

import dev.contextfence.artifact.ActivityRecorder;
import dev.contextfence.context.ContextRevalidation.Handle;
import dev.contextfence.context.ContextRevalidation.Result;
import dev.contextfence.context.ContextRevalidation.Status;
import dev.contextfence.observability.Metrics;
import dev.contextfence.observability.Tracing;
import dev.contextfence.web.ApiException;
import io.opentelemetry.api.trace.Span;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/workspaces/{workspaceId}/context")
class ContextController {
    private static final Logger log = LoggerFactory.getLogger(ContextController.class);
    static final int MAX_HANDLES = 32;

    private final ContextRevalidation revalidation;
    private final Metrics metrics;
    private final ActivityRecorder activity;
    private final Tracing tracing;

    ContextController(ContextRevalidation revalidation, Metrics metrics, ActivityRecorder activity,
            Tracing tracing) {
        this.revalidation = revalidation;
        this.metrics = metrics;
        this.activity = activity;
        this.tracing = tracing;
    }

    record HeldRevision(@NotNull UUID artifactId, @NotNull UUID revisionId) {}

    record Revalidate(@NotNull @Size(min = 1, max = MAX_HANDLES) List<@NotNull @Valid HeldRevision> contexts) {}

    /**
     * Read-only; POST only carries the batch. 200 VALID, 409 STALE, 503 UNAVAILABLE, none with a payload. VALID
     * describes one database snapshot. It is not a lease and does not authorize an action.
     */
    @PostMapping("/revalidate")
    ResponseEntity<Result> revalidate(@PathVariable UUID workspaceId, @Valid @RequestBody Revalidate body) {
        long start = System.nanoTime();
        List<Handle> handles = body.contexts().stream()
                .map(c -> new Handle(c.artifactId(), c.revisionId())).distinct().toList();
        if (handles.stream().map(Handle::artifactId).distinct().count() != handles.size()) {
            throw ApiException.badRequest("CONFLICTING_CONTEXTS", "two different revisions of one artifact");
        }
        Result result = tracing.span("contextfence.context.revalidate", span -> check(workspaceId, handles, span));
        metrics.revalidation(result.status().name(), start);
        if (result.status() != Status.UNAVAILABLE) {
            activity.revalidated(workspaceId, result.status().name(), result.reason(), handles.size());
        }
        int status = switch (result.status()) {
            case VALID -> 200;
            case STALE -> 409;
            case UNAVAILABLE -> 503;
        };
        return ResponseEntity.status(status).body(result);
    }

    private Result check(UUID workspaceId, List<Handle> handles, Span span) {
        span.setAttribute("contextfence.context.size", handles.size());
        Result result;
        try {
            result = revalidation.check(workspaceId, handles);
        } catch (ContextRevalidation.UnknownHandle e) {
            throw ApiException.notFound("context");
        } catch (DataAccessException e) {
            log.warn("context could not be revalidated: {}", e.getClass().getSimpleName());
            result = new Result(Status.UNAVAILABLE, null, "VALIDATION_UNAVAILABLE", null, null);
        }
        span.setAttribute("contextfence.outcome", result.status().name());
        if (result.reason() != null) {
            span.setAttribute("contextfence.reason", result.reason());
        }
        if (result.invalidContexts() != null) {
            span.setAttribute("contextfence.context.invalid", result.invalidContexts().size());
        }
        return result;
    }
}
