package dev.contextfence.cache;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import io.micrometer.core.instrument.MeterRegistry;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.redis.core.StringRedisTemplate;

/** Redis may lie, forget or disappear. PostgreSQL may disappear. None of it may produce an outdated payload. */
class OutageIT extends IntegrationTest {
    @Autowired
    private StringRedisTemplate redis;
    @Autowired
    private MeterRegistry meters;

    private UUID source;
    private UUID artifact;

    @BeforeEach
    void build() {
        awaitCacheReachable();
        source = api.createSource(workspace, "s", "v1");
        artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        settle();
    }

    /** The cache pauses itself after an error, so let that pause from an earlier test run out. */
    private void awaitCacheReachable() {
        long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
        while (cacheCount("miss") == missesAfterProbe()) {
            assertThat(System.nanoTime()).isLessThan(deadline);
            Thread.onSpinWait();
        }
    }

    @Autowired
    private PayloadCache cache;

    private double missesAfterProbe() {
        double before = cacheCount("miss");
        cache.get(new PayloadCache.Key(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), "0"));
        return cacheCount("miss") > before ? -1 : before;
    }

    private double cacheCount(String result) {
        return meters.counter("contextfence.cache.requests", "result", result).count();
    }

    private String key() {
        return redis.keys("cf:v1:" + workspace + ":" + artifact + ":*").iterator().next();
    }

    @Test
    void publicationWarmsTheCacheAndReadsUseIt() {
        double hits = cacheCount("hit");
        assertThat(api.read(workspace, artifact).status()).isEqualTo(200);
        assertThat(cacheCount("hit")).isEqualTo(hits + 1);
    }

    @Test
    void aWarmCacheNeverMakesAnOldRevisionReadable() {
        assertThat(redis.hasKey(key())).isTrue();
        api.updateSource(workspace, source, 1, "v2");
        Api.Response response = api.read(workspace, artifact);
        assertThat(response.status()).isEqualTo(409);
        assertThat(response.raw()).doesNotContain("v1");
    }

    @Test
    void corruptedAndLostEntriesFallBackToTheDatabase() {
        redis.opsForValue().set(key(), "{\"text\":\"forged\"}");
        assertThat(text()).isEqualTo("v1");
        assertThat(redis.opsForValue().get(key())).isEqualTo("{\"text\":\"v1\"}");
        redis.delete(key());
        assertThat(text()).isEqualTo("v1");
    }

    private String text() {
        return api.read(workspace, artifact).body().get("payload").get("text").stringValue();
    }

    @Test
    void redisOutageOnlyDegrades() {
        redisLink.cut();
        assertThat(text()).isEqualTo("v1");
        api.updateSource(workspace, source, 1, "v2");
        assertThat(api.read(workspace, artifact).status()).isEqualTo(409);
        settle();
        assertThat(text()).isEqualTo("v2");
        Api.Response health = api.get("/health");
        assertThat(health.status()).isEqualTo(200);
        assertThat(health.body().get("status").stringValue()).isEqualTo("DEGRADED");
        assertThat(api.get("/actuator/health/readiness").status()).isEqualTo(200);
    }

    @Test
    void databaseOutageFailsClosedEvenWithAWarmCache() {
        assertThat(api.read(workspace, artifact).status()).isEqualTo(200);
        databaseLink.cut();
        Api.Response response = api.read(workspace, artifact);
        assertThat(response.status()).isEqualTo(503);
        assertThat(response.body().get("status").stringValue()).isEqualTo("UNAVAILABLE");
        assertThat(response.raw()).doesNotContain("v1").doesNotContain("payload");
        assertThat(api.get("/health").status()).isEqualTo(503);

        databaseLink.restore();
        awaitRecovery(() -> api.read(workspace, artifact));
        assertThat(text()).isEqualTo("v1");
    }
}
