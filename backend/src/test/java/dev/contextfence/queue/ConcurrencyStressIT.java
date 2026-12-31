package dev.contextfence.queue;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * Seeded load over many interleavings. Each payload spells out the source versions it was built from, so a
 * reader can compare what it got with what had definitely been committed before its request started.
 */
class ConcurrencyStressIT extends IntegrationTest {
    private static final long SEED = 20261230L;
    private static final int UPDATES_PER_SOURCE = 25;
    private static final int BURST = 5;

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

        // Start from a published state: a reader that only ever sees MISSING would prove nothing.
        settle();

        AtomicBoolean stop = new AtomicBoolean();
        Set<String> freshTexts = ConcurrentHashMap.newKeySet();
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
                        String text = response.body().get("payload").get("text").stringValue();
                        freshTexts.add(text);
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
            // Writers race freely inside a burst; between bursts the system may catch up and serve fresh data.
            CyclicBarrier burstEnd = new CyclicBarrier(3, () -> awaitFresh(top));
            List<Future<?>> writers = new ArrayList<>();
            for (int s = 0; s < 3; s++) {
                int index = s;
                writers.add(pool.submit(() -> {
                    Random random = new Random(SEED + index);
                    for (int v = 1; v <= UPDATES_PER_SOURCE; v++) {
                        assertThat(api.updateSource(workspace, sources.get(index), v, String.valueOf(v + 1)).status()).isEqualTo(200);
                        committed.put(index, v + 1);
                        Thread.sleep(random.nextInt(40));
                        if (v % BURST == 0) {
                            burstEnd.await();
                        }
                    }
                    return null;
                }));
            }
            try {
                for (Future<?> writer : writers) {
                    writer.get();
                }
            } catch (Exception e) {
                // The first writer often only knows that the barrier broke. The reason sits in another writer, or in
                // a background loop that died. All writers end once the barrier is broken.
                Thread.sleep(500);
                Stream.concat(writers.stream(), background.stream()).filter(f -> f.state() == Future.State.FAILED)
                        .forEach(f -> e.addSuppressed(f.exceptionNow()));
                throw e;
            } finally {
                // Also after a failure, or closing the pool would wait forever and hide it.
                stop.set(true);
                writers.forEach(w -> w.cancel(true));
            }
            for (Future<?> f : background) {
                f.get();
            }
        }

        assertThat(violations).isEmpty();
        assertThat(freshTexts).as("readers must see several versions for this test to mean anything")
                .hasSizeGreaterThanOrEqualTo(UPDATES_PER_SOURCE / BURST);
        String last = String.valueOf(UPDATES_PER_SOURCE + 1);
        assertThat(api.read(workspace, top).body().get("payload").get("text").stringValue())
                .isEqualTo(last + "," + last + "," + last);
        assertThat(count("(select 1 from artifact_revisions group by artifact_id, generation having count(*) > 1) d")).isZero();
        assertThat(count("jobs where state = 'DEAD_LETTER'")).isZero();
        assertThat(count("outbox_events where processed_at is null")).isZero();
    }

    /** The whole test normally takes about 8 s. This limit only ends a stuck run, so it leaves room for a slow machine. */
    private void awaitFresh(UUID artifact) {
        long deadline = System.nanoTime() + 60_000_000_000L;
        Api.Response last;
        while ((last = api.read(workspace, artifact)).status() != 200) {
            if (System.nanoTime() > deadline) {
                throw new AssertionError("not fresh again within 60 s. Last answer " + last.status() + " " + last.raw()
                        + ", unfinished jobs " + jdbc.sql("""
                                select d.slug, j.generation, j.state, j.attempt_count, j.last_reason, j.next_run_at
                                from jobs j join artifact_defs d on d.id = j.artifact_id
                                where j.finished_at is null""").query().listOfRows()
                        + ", pending events " + count("outbox_events where processed_at is null"));
            }
        }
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
