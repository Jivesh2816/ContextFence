package dev.contextfence.processor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.contextfence.processor.Processor.Input;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

class DeterministicProcessorsTest {
    private final Processor extract = new DeterministicProcessors.ExtractField();
    private final Processor summary = new DeterministicProcessors.Summary();
    private final Processor template = new DeterministicProcessors.Template();

    private static JsonNode config(String json) {
        return JsonMapper.shared().readTree(json);
    }

    @Test
    void extractsANamedFieldIgnoringCase() {
        assertThat(extract.process(config("{\"field\":\"Intake hours\"}"),
                List.of(new Input("s", "Title\n intake HOURS: 9 AM: sharp \n")))).isEqualTo("9 AM: sharp");
    }

    @Test
    void missingFieldIsPermanent() {
        assertThatThrownBy(() -> extract.process(config("{\"field\":\"x\"}"), List.of(new Input("s", "y: 1"))))
                .isInstanceOf(Processor.PermanentFailure.class);
    }

    @Test
    void summaryKeepsLeadingSentencesOfEachInput() {
        assertThat(summary.process(config("{\"maxSentences\":2}"),
                List.of(new Input("a", "One. Two! Three."), new Input("b", "Only")))).isEqualTo("One. Two!\nOnly");
    }

    @Test
    void templateTreatsInputTextLiterally() {
        assertThat(template.process(config("{\"template\":\"<{{ a }}>\"}"), List.of(new Input("a", "$1 \\ {{b}}"))))
                .isEqualTo("<$1 \\ {{b}}>");
    }

    @Test
    void templateNamingAnUndeclaredInputFails() {
        assertThatThrownBy(() -> template.process(config("{\"template\":\"{{b}}\"}"), List.of(new Input("a", "x"))))
                .isInstanceOf(Processor.PermanentFailure.class);
    }

    @Test
    void templateCannotMultiplyAnInputWithoutBound() {
        String config = "{\"template\":\"" + "{{a}}".repeat(1_000) + "\"}";
        assertThatThrownBy(() -> template.process(config(config), List.of(new Input("a", "x".repeat(262_144)))))
                .isInstanceOf(Processor.PermanentFailure.class).hasMessage("OUTPUT_TOO_LARGE");
    }

    @Test
    void badConfigIsRejectedAtRegistration() {
        assertThatThrownBy(() -> extract.validate(config("{}"), 1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> summary.validate(config("{\"maxSentences\":0}"), 1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> template.validate(config("{\"template\":5}"), 1)).isInstanceOf(IllegalArgumentException.class);
    }
}
