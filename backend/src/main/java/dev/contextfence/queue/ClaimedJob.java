package dev.contextfence.queue;

import java.util.UUID;

/**
 * One worker's temporary ownership of a job. {@code generation} says which build is wanted;
 * {@code leaseToken} says which attempt currently owns it. They are different fences.
 */
public record ClaimedJob(
        UUID jobId, UUID artifactId, UUID workspaceId, long generation, int attemptNumber, int failures,
        UUID leaseToken, String recipeType, String configJson, String traceParent) {}
