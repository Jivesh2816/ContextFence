package dev.contextfence.graph;

import java.util.Collection;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;

/**
 * Computes the distinct leaf sources behind an artifact. Parents are already registered and immutable, so
 * their own closures are final: one union is enough, no recursive walk is needed. The same rule makes
 * cycles impossible, because a definition can only point at definitions that existed before it.
 */
final class DependencyClosure {
    private DependencyClosure() {}

    static Set<UUID> compute(Collection<UUID> directSources, Map<UUID, Set<UUID>> parentClosures) {
        TreeSet<UUID> leaves = new TreeSet<>(directSources);
        parentClosures.forEach((parent, closure) -> {
            if (closure.isEmpty()) {
                throw new IllegalStateException("registered artifact " + parent + " has an empty source closure");
            }
            leaves.addAll(closure);
        });
        if (leaves.isEmpty()) {
            throw new IllegalArgumentException("an artifact needs at least one source, directly or through a parent");
        }
        return Collections.unmodifiableSet(leaves);
    }
}
