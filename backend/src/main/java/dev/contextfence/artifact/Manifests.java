package dev.contextfence.artifact;

import java.util.Collection;
import java.util.Collections;
import java.util.Map;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.UUID;

/** Pure manifest rules, kept apart from SQL so they can be tested exhaustively. */
public final class Manifests {
    private Manifests() {}

    /** Two inputs were built from different versions of the same source, so they cannot be combined. */
    public static class ConflictException extends RuntimeException {
        ConflictException(UUID source, long a, long b) {
            super("source " + source + " pinned at both " + a + " and " + b);
        }
    }

    public static SortedMap<UUID, Long> merge(Collection<? extends Map<UUID, Long>> parts) {
        TreeMap<UUID, Long> merged = new TreeMap<>();
        for (Map<UUID, Long> part : parts) {
            part.forEach((source, version) -> {
                Long existing = merged.putIfAbsent(source, version);
                if (existing != null && !existing.equals(version)) {
                    throw new ConflictException(source, existing, version);
                }
            });
        }
        return Collections.unmodifiableSortedMap(merged);
    }
}
