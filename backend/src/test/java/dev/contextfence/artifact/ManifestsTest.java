package dev.contextfence.artifact;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class ManifestsTest {
    private final UUID a = UUID.randomUUID();
    private final UUID b = UUID.randomUUID();

    @Test
    void deduplicatesASharedLeafAtTheSameVersion() {
        assertThat(Manifests.merge(List.of(Map.of(a, 1L, b, 4L), Map.of(b, 4L)))).isEqualTo(Map.of(a, 1L, b, 4L));
    }

    @Test
    void rejectsBranchesThatDisagreeOnAVersion() {
        assertThatThrownBy(() -> Manifests.merge(List.of(Map.of(a, 1L), Map.of(a, 2L))))
                .isInstanceOf(Manifests.ConflictException.class);
    }
}
