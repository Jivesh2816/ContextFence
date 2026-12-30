package dev.contextfence.artifact;

import dev.contextfence.processor.Processor;
import java.util.List;
import java.util.Map;
import java.util.SortedMap;
import java.util.UUID;

/**
 * Everything one build may use, pinned in a single database snapshot.
 *
 * @param directSources source ID to version, for direct source inputs
 * @param directParents parent artifact ID to the exact parent revision ID that was read
 * @param manifest      source ID to version for every transitive leaf source
 */
public record CapturedInputs(
        List<Processor.Input> inputs,
        Map<UUID, Long> directSources,
        Map<UUID, UUID> directParents,
        SortedMap<UUID, Long> manifest) {}
