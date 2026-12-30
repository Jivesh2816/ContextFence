package dev.contextfence.workspace;

import dev.contextfence.web.Slug;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/workspaces")
class WorkspaceController {
    private final WorkspaceRepository workspaces;

    WorkspaceController(WorkspaceRepository workspaces) {
        this.workspaces = workspaces;
    }

    record CreateWorkspace(@Slug String slug) {}

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    WorkspaceRepository.Workspace create(@Valid @RequestBody CreateWorkspace body) {
        return workspaces.create(UUID.randomUUID(), body.slug());
    }

    @GetMapping
    @SuppressWarnings("unchecked")
    List<WorkspaceRepository.Workspace> list(HttpServletRequest request) {
        List<String> allowed = (List<String>) request.getAttribute("contextfence.allowedWorkspaces");
        return workspaces.list().stream()
                .filter(w -> allowed == null || allowed.stream().anyMatch(w.id().toString()::equalsIgnoreCase))
                .toList();
    }
}
