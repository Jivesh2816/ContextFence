package dev.contextfence.queue;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

/**
 * Seeded load over many interleavings. Each payload spells out the source versions it was built from, so a
 * reader can compare what it got with what had definitely been committed before its request started.
 */
class ConcurrencyStressIT extends IntegrationTest {
    private static final long SEED = 20261230L;
    private static final int UPDATES_PER_SOURCE = 25;

    @Test
    void noReadStartedAfterACommitEverSeesAnOlderVersion() throws Exception {
        List<UUID> sources = new ArrayList<>();
        Map<Integer, Integer> committed = new ConcurrentHashMap<>();
        for (int i = 0; i < 3; i++) {
            sources.add(api.createSource(workspace, "s" + i, "1"));
            committed.put(i, 1);
        }
        UUID left = api.template(workspace, "left", "{{s0}},{{s1}}", sources.subList(0, 2), List.of());
        UUID right = api.template(workspace, "right", "{{s2}}", sources.subList(2, 3), List.of());
        UUID top = api.template(workspace, "top", "{{left}},{{right}}", List.of(), List.of(left, right));

        AtomicBoolean stop = new AtomicBoolean();
        AtomicInteger fresh = new AtomicInteger();
        ConcurrentLinkedQueue<String> violations = new ConcurrentLinkedQueue<>();
        try (ExecutorService pool = Executors.newFixedThreadPool(10)) {
            List<Future<?>> background = new ArrayList<>();
            for (int i = 0; i < 2; i++) {
                background.add(pool.submit(() -> loop(stop, () -> dispatcher.dispatchOnce().isPresent())));
            }
            for (int i = 0; i < 3; i++) {
                background.add(pool.submit(() -> loop(stop, () -> executor.runOnce().isPresent())));
            }
            for (int i = 0; i < 2; i++) {
                background.add(pool.submit(() -> loop(stop, () -> {
                    Map<Integer, Integer> before = Map.copyOf(committed);
                    Api.Response response = api.read(workspace, top);
                    if (response.status() == 200) {
                        fresh.incrementAndGet();
                        String text = response.body().get("payload").get("text").stringValue();
                        String[] seen = text.split(",");
                        for (int s = 0; s < 3; s++) {
                            if (Integer.parseInt(seen[s]) < before.get(s)) {
                                violations.add("read " + text + " after commit of " + before);
                            }
                        }
                    }
                    return true;
                })));
            }
            List<Future<?>> writers = new ArrayList<>();
            for (int s = 0; s < 3; s++) {
                int index = s;
                writers.add(pool.submit(() -> {
                    Random random = new Random(SEED + index);
                    for (int v = 1; v <= UPDATES_PER_SOURCE; v++) {
                        assertThat(api.updateSource(workspace, sources.get(index), v, String.valueOf(v + 1)).status()).isEqualTo(200);
                        committed.put(index, v + 1);
                        Thread.sleep(random.nextInt(120));
                    }
                    return null;
                }));
            }
            for (Future<?> writer : writers) {
                writer.get();
            }
            long deadline = System.nanoTime() + 20_000_000_000L;
            while (api.read(workspace, top).status() != 200) {
                assertThat(System.nanoTime()).as("system never became fresh again").isLessThan(deadline);
            }
            stop.set(true);
            for (Future<?> f : background) {
                f.get();
            }
        }

        assertThat(violations).isEmpty();
        assertThat(fresh.get()).as("the test must observe fresh reads to mean anything").isPositive();
        String last = String.valueOf(UPDATES_PER_SOURCE + 1);
        assertThat(api.read(workspace, top).body().get("payload").get("text").stringValue())
                .isEqualTo(last + "," + last + "," + last);
        assertThat(count("(select 1 from artifact_revisions group by artifact_id, generation having count(*) > 1) d")).isZero();
        assertThat(count("jobs where state = 'DEAD_LETTER'")).isZero();
        assertThat(count("outbox_events where processed_at is null")).isZero();
    }

    private static Void loop(AtomicBoolean stop, java.util.function.BooleanSupplier step) {
        while (!stop.get()) {
            if (!step.getAsBoolean()) {
                try {
                    Thread.sleep(5);
                } catch (InterruptedException e) {
                    return null;
                }
            }
        }
        return null;
    }
}
