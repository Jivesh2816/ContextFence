package dev.contextfence.source;

import dev.contextfence.source.SourceRepository.RevisionView;
import dev.contextfence.source.SourceRepository.SourceView;
import dev.contextfence.web.ApiException;
import dev.contextfence.web.Page;
import dev.contextfence.web.Slug;
import dev.contextfence.workspace.WorkspaceRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/workspaces/{workspaceId}/sources")
class SourceController {
    private final SourceService service;
    private final SourceRepository sources;
    private final WorkspaceRepository workspaces;

    SourceController(SourceService service, SourceRepository sources, WorkspaceRepository workspaces) {
        this.service = service;
        this.sources = sources;
        this.workspaces = workspaces;
    }

    record CreateSource(@Slug String slug, @NotBlank String content) {}

    record UpdateSource(@NotNull @Positive Long expectedVersion, @NotBlank String content) {}

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    SourceView create(@PathVariable UUID workspaceId, @Valid @RequestBody CreateSource body) {
        return service.create(workspaceId, body.slug(), body.content());
    }

    @PatchMapping("/{id}")
    SourceView update(@PathVariable UUID workspaceId, @PathVariable UUID id, @Valid @RequestBody UpdateSource body) {
        return service.update(workspaceId, id, body.expectedVersion(), body.content());
    }

    @GetMapping
    Page<SourceView> list(@PathVariable UUID workspaceId, @RequestParam(defaultValue = "") String cursor,
            @RequestParam(defaultValue = "50") int limit) {
        Page.checkLimit(limit);
        workspaces.requireExists(workspaceId);
        return Page.of(sources.list(workspaceId, cursor, limit + 1), limit, SourceView::slug);
    }

    @GetMapping("/{id}/revisions")
    Page<RevisionView> revisions(@PathVariable UUID workspaceId, @PathVariable UUID id,
            @RequestParam(defaultValue = "" + Long.MAX_VALUE) long cursor, @RequestParam(defaultValue = "50") int limit) {
        Page.checkLimit(limit);
        sources.find(workspaceId, id).orElseThrow(() -> ApiException.notFound("source"));
        return Page.of(sources.revisions(id, cursor, limit + 1), limit, RevisionView::version);
    }
}
