package dev.contextfence.graph;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DependencyClosureTest {
    private final UUID a = UUID.randomUUID();
    private final UUID b = UUID.randomUUID();
    private final UUID parent1 = UUID.randomUUID();
    private final UUID parent2 = UUID.randomUUID();

    @Test
    void unionsDirectAndInheritedLeavesOnce() {
        assertThat(DependencyClosure.compute(List.of(a), Map.of(parent1, Set.of(a, b), parent2, Set.of(b))))
                .containsExactlyInAnyOrder(a, b);
    }

    @Test
    void rejectsArtifactsWithoutAnySource() {
        assertThatThrownBy(() -> DependencyClosure.compute(List.of(), Map.of())).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void treatsAnEmptyParentClosureAsCorruption() {
        assertThatThrownBy(() -> DependencyClosure.compute(List.of(a), Map.of(parent1, Set.of())))
                .isInstanceOf(IllegalStateException.class);
    }
}
