package dev.contextfence.graph;

import dev.contextfence.web.Slug;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@Profile("api")
@RequestMapping("/api/v1/workspaces/{workspaceId}/artifacts")
class DefinitionController {
    private final DefinitionService service;

    DefinitionController(DefinitionService service) {
        this.service = service;
    }

    record RegisterArtifact(
            @Slug String slug, @NotBlank String recipeType, @NotNull JsonNode config,
            List<UUID> sourceIds, List<UUID> artifactIds) {}

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    DefinitionService.Registered register(@PathVariable UUID workspaceId, @Valid @RequestBody RegisterArtifact body) {
        return service.register(
                workspaceId, body.slug(), body.recipeType(), body.config(), body.sourceIds(), body.artifactIds());
    }

    @PostMapping("/{id}/rebuild")
    @ResponseStatus(HttpStatus.ACCEPTED)
    Map<String, Object> rebuild(@PathVariable UUID workspaceId, @PathVariable UUID id) {
        return Map.of("artifactId", id, "generation", service.requestRebuild(workspaceId, id));
    }
}
