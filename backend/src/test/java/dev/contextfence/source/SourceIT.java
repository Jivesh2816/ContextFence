package dev.contextfence.source;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import org.junit.jupiter.api.Test;

class SourceIT extends IntegrationTest {

    @Test
    void updateAppendsAnImmutableRevisionAndOneEvent() {
        UUID source = api.createSource(workspace, "hours", "v1");
        Api.Response updated = api.updateSource(workspace, source, 1, "v2");

        assertThat(updated.status()).isEqualTo(200);
        assertThat(updated.body().get("currentVersion").asLong()).isEqualTo(2);
        assertThat(count("source_revisions")).isEqualTo(2);
        assertThat(count("outbox_events where source_version = 2 and processed_at is null")).isOne();
        assertThatThrownBy(() -> jdbc.sql("update source_revisions set payload = 'x'").update())
                .hasMessageContaining("immutable");

        Api.Response revisions = api.get(Api.ws(workspace) + "/sources/" + source + "/revisions");
        assertThat(revisions.body().get("items")).hasSize(2);
        assertThat(revisions.body().get("items").get(0).get("current").asBoolean()).isTrue();
    }

    @Test
    void concurrentUpdatesWithTheSameExpectedVersionLetExactlyOneWin() throws Exception {
        UUID source = api.createSource(workspace, "hours", "v1");
        CyclicBarrier start = new CyclicBarrier(6);
        try (var pool = Executors.newFixedThreadPool(6)) {
            Callable<Integer> update = () -> {
                start.await();
                return api.updateSource(workspace, source, 1, "from " + Thread.currentThread().getName()).status();
            };
            List<Integer> statuses = new java.util.ArrayList<>();
            for (var f : pool.invokeAll(java.util.Collections.nCopies(6, update))) {
                statuses.add(f.get());
            }
            assertThat(statuses).containsOnlyOnce(200).filteredOn(s -> s != 200).hasSize(5).containsOnly(409);
        }
        assertThat(count("source_revisions")).isEqualTo(2);
        assertThat(count("outbox_events")).isOne();
    }

    @Test
    void crashBeforeCommitLeavesNeitherVersionNorEvent() {
        UUID source = api.createSource(workspace, "hours", "v1");
        barriers.onNext(Point.SOURCE_UPDATE_BEFORE_COMMIT, () -> {
            throw new IllegalStateException("injected crash");
        });
        assertThat(api.updateSource(workspace, source, 1, "v2").status()).isEqualTo(500);
        assertThat(count("source_revisions")).isOne();
        assertThat(count("outbox_events")).isZero();
        assertThat(count("sources where current_version = 1")).isOne();
    }

    @Test
    void validatesInput() {
        String path = Api.ws(workspace) + "/sources";
        assertThat(api.post(path, Map.of("slug", "Bad Slug", "content", "x")).status()).isEqualTo(400);
        assertThat(api.post(path, Map.of("slug", "ok", "content", "x".repeat(262_145))).status()).isEqualTo(400);
        assertThat(api.post(path, "{not json").status()).isEqualTo(400);
        assertThat(api.get(path + "?limit=5000").status()).isEqualTo(400);
        api.createSource(workspace, "dup", "x");
        assertThat(api.post(path, Map.of("slug", "dup", "content", "x")).status()).isEqualTo(409);
        assertThat(api.updateSource(workspace, UUID.randomUUID(), 1, "x").status()).isEqualTo(404);
    }

    @Test
    void listsWithKeysetPagination() {
        for (String slug : List.of("a", "b", "c")) {
            api.createSource(workspace, slug, slug);
        }
        Api.Response first = api.get(Api.ws(workspace) + "/sources?limit=2");
        assertThat(first.body().get("nextCursor").stringValue()).isEqualTo("b");
        Api.Response second = api.get(Api.ws(workspace) + "/sources?limit=2&cursor=b");
        assertThat(second.body().get("items")).hasSize(1);
        assertThat(second.body().get("nextCursor").isNull()).isTrue();
    }
}
