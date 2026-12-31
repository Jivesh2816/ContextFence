package dev.contextfence.processor;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;

/** Free, reproducible stand-ins for LLM steps: same pinned bytes in, same bytes out. */
final class DeterministicProcessors {
    private DeterministicProcessors() {}

    private static String requiredText(JsonNode config, String field) {
        JsonNode value = config.get(field);
        if (value == null || !value.isString() || value.stringValue().isBlank()) {
            throw new IllegalArgumentException("config." + field + " must be a non-empty string");
        }
        return value.stringValue();
    }

    /** {@code {"field": "Intake hours"}} returns the value of the first line {@code Intake hours: ...}. */
    @Component
    static class ExtractField implements Processor {
        @Override
        public String recipeType() {
            return "EXTRACT_FIELD";
        }

        @Override
        public void validate(JsonNode config, int inputCount) {
            requiredText(config, "field");
        }

        @Override
        public String process(JsonNode config, List<Input> inputs) {
            String prefix = requiredText(config, "field").toLowerCase() + ":";
            return inputs.stream()
                    .flatMap(input -> input.text().lines())
                    .map(String::strip)
                    .filter(line -> line.toLowerCase().startsWith(prefix))
                    .map(line -> line.substring(prefix.length()).strip())
                    .findFirst()
                    .orElseThrow(() -> new PermanentFailure("FIELD_NOT_FOUND"));
        }
    }

    /** {@code {"maxSentences": 2}} keeps the first sentences of each input, in slug order. */
    @Component
    static class Summary implements Processor {
        private static final Pattern SENTENCE_END = Pattern.compile("(?<=[.!?])\\s+|\\R+");

        @Override
        public String recipeType() {
            return "SUMMARY";
        }

        @Override
        public void validate(JsonNode config, int inputCount) {
            JsonNode max = config.get("maxSentences");
            if (max == null || !max.isIntegralNumber() || max.asInt() < 1 || max.asInt() > 50) {
                throw new IllegalArgumentException("config.maxSentences must be an integer from 1 to 50");
            }
        }

        @Override
        public String process(JsonNode config, List<Input> inputs) {
            int max = config.get("maxSentences").asInt();
            return inputs.stream()
                    .map(input -> SENTENCE_END.splitAsStream(input.text().strip()).limit(max).collect(Collectors.joining(" ")))
                    .collect(Collectors.joining("\n"));
        }
    }

    /** {@code {"template": "Opens at {{intake-hours}}."}} substitutes input text by slug. */
    @Component
    static class Template implements Processor {
        private static final Pattern PLACEHOLDER = Pattern.compile("\\{\\{\\s*([a-z0-9-]+)\\s*}}");

        @Override
        public String recipeType() {
            return "TEMPLATE";
        }

        @Override
        public void validate(JsonNode config, int inputCount) {
            requiredText(config, "template");
        }

        @Override
        public String process(JsonNode config, List<Input> inputs) {
            List<String> missing = new ArrayList<>();
            long[] expanded = {0};
            String result = PLACEHOLDER.matcher(requiredText(config, "template")).replaceAll(match -> {
                String slug = match.group(1);
                String text = inputs.stream().filter(i -> i.slug().equals(slug)).findFirst()
                        .map(Input::text)
                        .orElseGet(() -> {
                            missing.add(slug);
                            return "";
                        });
                // Checked while expanding: afterwards the memory would already be gone.
                if ((expanded[0] += text.length()) > MAX_OUTPUT_BYTES) {
                    throw new PermanentFailure("OUTPUT_TOO_LARGE");
                }
                return Matcher.quoteReplacement(text);
            });
            if (!missing.isEmpty()) {
                throw new PermanentFailure("TEMPLATE_INPUT_NOT_DECLARED");
            }
            return result;
        }
    }
}
