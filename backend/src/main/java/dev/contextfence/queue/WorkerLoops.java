package dev.contextfence.queue;

import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.ContextFenceProperties;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.SmartLifecycle;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** One dispatcher thread and a fixed number of executor threads, each polling PostgreSQL. */
@Component
@Profile("worker")
@ConditionalOnProperty(name = "contextfence.worker.autostart", matchIfMissing = true)
class WorkerLoops implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(WorkerLoops.class);
    private static final long ERROR_PAUSE_MS = 1_000;

    private final OutboxDispatcher dispatcher;
    private final BuildExecutor executor;
    private final ContextFenceProperties.Worker config;
    private final Checkpoints checkpoints;
    private final List<Thread> threads = new ArrayList<>();
    private volatile boolean running;

    WorkerLoops(OutboxDispatcher dispatcher, BuildExecutor executor, ContextFenceProperties properties,
            Checkpoints checkpoints) {
        this.dispatcher = dispatcher;
        this.executor = executor;
        this.config = properties.worker();
        this.checkpoints = checkpoints;
    }

    @Override
    public void start() {
        running = true;
        threads.add(Thread.ofPlatform().name("dispatcher").start(() -> loop(() -> !checkpoints.dispatcherPaused() && dispatcher.dispatchOnce().isPresent())));
        for (int i = 1; i <= config.executorThreads(); i++) {
            threads.add(Thread.ofPlatform().name("executor-" + i).start(() -> loop(() -> executor.runOnce().isPresent())));
        }
    }

    private void loop(BooleanSupplier step) {
        while (running) {
            try {
                if (!step.getAsBoolean()) {
                    Thread.sleep(config.pollInterval());
                }
            } catch (InterruptedException e) {
                return;
            } catch (RuntimeException e) {
                // Typically the database being away. State is durable, so wait and carry on.
                log.warn("worker iteration failed, pausing", e);
                try {
                    Thread.sleep(ERROR_PAUSE_MS);
                } catch (InterruptedException interrupted) {
                    return;
                }
            }
        }
    }

    /** Lets current attempts finish briefly; anything longer is recovered through lease expiry. */
    @Override
    public void stop() {
        running = false;
        long deadline = System.nanoTime() + 10_000_000_000L;
        for (Thread thread : threads) {
            try {
                thread.join(Math.max(1, (deadline - System.nanoTime()) / 1_000_000));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            thread.interrupt();
        }
        threads.clear();
    }

    @Override
    public boolean isRunning() {
        return running;
    }
}
