package dev.contextfence.cache;

import dev.contextfence.config.Hashing;
import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Optional;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.serializer.RedisSerializer;

final class RedisPayloadCache implements PayloadCache {
    private static final Logger log = LoggerFactory.getLogger(RedisPayloadCache.class);

    private final RedisTemplate<byte[], byte[]> redis = new RedisTemplate<>();
    private final MeterRegistry meters;
    private final Duration ttl;
    private final long pauseNanos;
    private volatile long pausedUntil = System.nanoTime();

    RedisPayloadCache(RedisConnectionFactory connections, MeterRegistry meters, Duration ttl, Duration pauseAfterError) {
        redis.setConnectionFactory(connections);
        redis.setDefaultSerializer(RedisSerializer.byteArray());
        redis.afterPropertiesSet();
        this.meters = meters;
        this.ttl = ttl;
        this.pauseNanos = pauseAfterError.toNanos();
    }

    @Override
    public Optional<byte[]> get(Key key) {
        return guarded(() -> {
            byte[] bytes = redis.opsForValue().get(raw(key));
            if (bytes == null) {
                count("miss");
                return Optional.<byte[]>empty();
            }
            if (!Hashing.sha256(bytes).equals(key.sha256())) {
                count("corrupt");
                redis.delete(raw(key));
                return Optional.<byte[]>empty();
            }
            count("hit");
            return Optional.of(bytes);
        }).orElse(Optional.empty());
    }

    @Override
    public void put(Key key, byte[] payload) {
        guarded(() -> {
            redis.opsForValue().set(raw(key), payload, ttl);
            return true;
        });
    }

    /** After a failure, skip Redis briefly so an outage costs one timeout per pause and not one per request. */
    private <T> Optional<T> guarded(Supplier<T> action) {
        if (System.nanoTime() - pausedUntil < 0) {
            count("skipped");
            return Optional.empty();
        }
        try {
            return Optional.of(action.get());
        } catch (RuntimeException e) {
            pausedUntil = System.nanoTime() + pauseNanos;
            count("error");
            log.warn("payload cache unavailable, using the database: {}", e.getClass().getSimpleName());
            return Optional.empty();
        }
    }

    private void count(String result) {
        meters.counter("contextfence.cache.requests", "result", result).increment();
    }

    private static byte[] raw(Key key) {
        return key.toString().getBytes(StandardCharsets.US_ASCII);
    }
}
