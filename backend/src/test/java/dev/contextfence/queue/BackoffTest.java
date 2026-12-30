package dev.contextfence.queue;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import org.junit.jupiter.api.Test;

class BackoffTest {
    private static final Duration BASE = Duration.ofSeconds(1);
    private static final Duration MAX = Duration.ofSeconds(30);

    @Test
    void doublesUntilTheCap() {
        assertThat(Backoff.exponential(BASE, 1, MAX)).isEqualTo(Duration.ofSeconds(1));
        assertThat(Backoff.exponential(BASE, 3, MAX)).isEqualTo(Duration.ofSeconds(4));
        assertThat(Backoff.exponential(BASE, 6, MAX)).isEqualTo(MAX);
        assertThat(Backoff.exponential(BASE, 1_000_000, MAX)).isEqualTo(MAX);
    }
}
