package dev.contextfence.support;

import dev.contextfence.config.Checkpoints;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Lets a test stop another thread at an exact checkpoint, act, and then let it continue. */
public class Barriers implements Checkpoints {
    private final Map<Point, Gate> gates = new ConcurrentHashMap<>();
    private final Map<Point, Runnable> actions = new ConcurrentHashMap<>();

    public static final class Gate {
        private final CountDownLatch arrived = new CountDownLatch(1);
        private final CountDownLatch released = new CountDownLatch(1);

        public void awaitArrival() {
            await(arrived, "nobody reached the checkpoint");
        }

        public void release() {
            released.countDown();
        }

        private static void await(CountDownLatch latch, String problem) {
            try {
                if (!latch.await(10, TimeUnit.SECONDS)) {
                    throw new AssertionError(problem);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError(e);
            }
        }
    }

    /** The next thread to reach the point stops there until released. One shot. */
    public Gate arm(Point point) {
        Gate gate = new Gate();
        gates.put(point, gate);
        return gate;
    }

    /** The next thread to reach the point runs the action itself, for example to throw. One shot. */
    public void onNext(Point point, Runnable action) {
        actions.put(point, action);
    }

    public void reset() {
        gates.values().forEach(Gate::release);
        gates.clear();
        actions.clear();
    }

    @Override
    public void reached(Point point, UUID subjectId) {
        Runnable action = actions.remove(point);
        if (action != null) {
            action.run();
        }
        Gate gate = gates.remove(point);
        if (gate != null) {
            gate.arrived.countDown();
            Gate.await(gate.released, "checkpoint was never released");
        }
    }
}
