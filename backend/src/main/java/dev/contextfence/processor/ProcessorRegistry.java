package dev.contextfence.processor;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.stereotype.Component;

@Component
public class ProcessorRegistry {
    private final Map<String, Processor> byType;

    ProcessorRegistry(List<Processor> processors) {
        byType = processors.stream().collect(Collectors.toUnmodifiableMap(Processor::recipeType, Function.identity()));
    }

    public Optional<Processor> find(String recipeType) {
        return Optional.ofNullable(byType.get(recipeType));
    }
}
