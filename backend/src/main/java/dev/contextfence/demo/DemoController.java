package dev.contextfence.demo;

import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Fault controls of the worker process. They exist only with the {@code demo} profile and sit behind the
 * same bearer-token filter as everything else; POST requires the admin token.
 */
@RestController
@Profile("demo & worker")
@RequestMapping("/demo")
class DemoController {
    private final DemoGates gates;

    DemoController(DemoGates gates) {
        this.gates = gates;
    }

    @GetMapping
    Map<String, Object> state() {
        return Map.of("dispatcherPaused", gates.dispatcherPaused(),
                "workerGates", gates.gates().entrySet().stream()
                        .collect(Collectors.toMap(e -> e.getKey().toString(), e -> DemoGates.stateOf(e.getValue()))));
    }

    @PostMapping("/workers/{artifactId}/hold")
    Map<String, Object> hold(@PathVariable UUID artifactId) {
        gates.arm(artifactId);
        return state();
    }

    @PostMapping("/workers/{artifactId}/release")
    Map<String, Object> release(@PathVariable UUID artifactId) {
        gates.release(artifactId);
        return state();
    }

    @PostMapping("/dispatcher/pause")
    Map<String, Object> pause() {
        gates.pauseDispatcher(true);
        return state();
    }

    enum Scope { AFFECTED, WORKSPACE }

    @PostMapping("/dispatcher/scope/{scope}")
    Map<String, Object> scope(@PathVariable Scope scope) {
        gates.dispatchWholeWorkspace(scope == Scope.WORKSPACE);
        return state();
    }

    @PostMapping("/dispatcher/resume")
    Map<String, Object> resume() {
        gates.pauseDispatcher(false);
        return state();
    }
}
