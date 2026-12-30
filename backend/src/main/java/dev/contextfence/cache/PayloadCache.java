package dev.contextfence.cache;

import java.util.Optional;
import java.util.UUID;

/**
 * Optional copy of immutable revision bytes. It can answer "what are the bytes of revision R", never "is R
 * current". Implementations must not throw: every problem is a miss.
 */
public interface PayloadCache {
    record Key(UUID workspace, UUID artifact, UUID revision, String sha256) {
        @Override
        public String toString() {
            return "cf:v1:" + workspace + ":" + artifact + ":" + revision + ":" + sha256;
        }
    }

    Optional<byte[]> get(Key key);

    void put(Key key, byte[] payload);

    /** Used when caching is disabled. */
    class None implements PayloadCache {
        @Override
        public Optional<byte[]> get(Key key) {
            return Optional.empty();
        }

        @Override
        public void put(Key key, byte[] payload) {}
    }
}
