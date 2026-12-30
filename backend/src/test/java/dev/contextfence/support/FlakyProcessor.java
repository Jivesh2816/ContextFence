package dev.contextfence.support;

import dev.contextfence.processor.Processor;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import tools.jackson.databind.JsonNode;

/** Fails a chosen number of times, like a provider with a bad moment. */
public class FlakyProcessor implements Processor {
    public final AtomicInteger failuresLeft = new AtomicInteger();

    @Override
    public String recipeType() {
        return "FLAKY";
    }

    @Override
    public void validate(JsonNode config, int inputCount) {}

    @Override
    public String process(JsonNode config, List<Input> inputs) {
        if (failuresLeft.getAndUpdate(n -> Math.max(0, n - 1)) > 0) {
            throw new IllegalStateException("provider timeout");
        }
        return inputs.getFirst().text();
    }
}
