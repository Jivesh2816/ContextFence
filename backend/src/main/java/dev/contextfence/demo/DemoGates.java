package dev.contextfence.demo;

import dev.contextfence.config.Checkpoints;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/**
 * Lets the scripted demo hold a worker right after it pinned its inputs, and hold the dispatcher. Exists only
 * in the {@code demo} profile. A forgotten gate opens by itself so that a demo cannot wedge a worker.
 */
@Component
@Profile("demo")
class DemoGates implements Checkpoints {
    private static final Logger log = LoggerFactory.getLogger(DemoGates.class);
    private static final long MAX_HOLD_SECONDS = 60;

    enum GateState { ARMED, HOLDING }

    static final class Gate {
        private final CountDownLatch opened = new CountDownLatch(1);
        private volatile GateState state = GateState.ARMED;
    }

    private final Map<UUID, Gate> workerGates = new ConcurrentHashMap<>();
    private volatile boolean dispatcherPaused;
    private volatile boolean wholeWorkspace;

    void arm(UUID artifact) {
        Gate previous = workerGates.put(artifact, new Gate());
        if (previous != null) {
            previous.opened.countDown();
        }
    }

    boolean release(UUID artifact) {
        Gate gate = workerGates.remove(artifact);
        if (gate != null) {
            gate.opened.countDown();
        }
        return gate != null;
    }

    Map<UUID, Gate> gates() {
        return workerGates;
    }

    static GateState stateOf(Gate gate) {
        return gate.state;
    }

    void pauseDispatcher(boolean paused) {
        dispatcherPaused = paused;
    }

    @Override
    public boolean dispatcherPaused() {
        return dispatcherPaused;
    }

    void dispatchWholeWorkspace(boolean whole) {
        wholeWorkspace = whole;
    }

    @Override
    public boolean dispatchWholeWorkspace() {
        return wholeWorkspace;
    }

    @Override
    public void reached(Point point, UUID subject) {
        if (point != Point.WORKER_AFTER_CAPTURE) {
            return;
        }
        Gate gate = workerGates.get(subject);
        if (gate == null || gate.state == GateState.HOLDING) {
            return;
        }
        gate.state = GateState.HOLDING;
        log.info("demo gate holds the build of {}", subject);
        try {
            if (!gate.opened.await(MAX_HOLD_SECONDS, TimeUnit.SECONDS)) {
                workerGates.remove(subject, gate);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
