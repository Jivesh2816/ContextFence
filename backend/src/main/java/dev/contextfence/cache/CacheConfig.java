package dev.contextfence.cache;

import dev.contextfence.config.ContextFenceProperties;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.redis.connection.RedisConnectionFactory;

@Configuration
class CacheConfig {
    @Bean
    PayloadCache payloadCache(ContextFenceProperties properties, RedisConnectionFactory connections, MeterRegistry meters) {
        ContextFenceProperties.Cache cache = properties.cache();
        return cache.enabled()
                ? new RedisPayloadCache(connections, meters, cache.ttl(), cache.pauseAfterError())
                : new PayloadCache.None();
    }
}
