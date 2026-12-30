package dev.contextfence.processor;

import java.util.List;
import tools.jackson.databind.JsonNode;

/**
 * Turns pinned input text into output text. Implementations receive everything they may use as arguments and
 * must not look up live sources: publication checks the pinned versions, so an input fetched on the side
 * would escape the freshness guarantee.
 */
public interface Processor {
    /** One pinned input. {@code slug} identifies the source or parent artifact it came from. */
    record Input(String slug, String text) {}

    String recipeType();

    /** @throws IllegalArgumentException if the recipe config is not usable with this many inputs */
    void validate(JsonNode config, int inputCount);

    String process(JsonNode config, List<Input> inputs);

    /** Retrying the same pinned inputs cannot succeed. Any other exception is treated as transient. */
    class PermanentFailure extends RuntimeException {
        public PermanentFailure(String message) {
            super(message);
        }
    }
}
