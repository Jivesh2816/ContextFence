package dev.contextfence.observability;

import java.util.Map;
import org.springframework.data.redis.connection.RedisConnection;
import org.springframework.data.redis.connection.RedisConnectionFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Human-oriented health. The database decides the status; a lost cache only shows up as "degraded". */
@RestController
class HealthController {
    private final JdbcClient jdbc;
    private final RedisConnectionFactory redis;

    HealthController(JdbcClient jdbc, RedisConnectionFactory redis) {
        this.jdbc = jdbc;
        this.redis = redis;
    }

    @GetMapping("/health")
    ResponseEntity<Map<String, String>> health() {
        boolean database = succeeds(() -> jdbc.sql("select 1").query(Integer.class).single());
        boolean cache = succeeds(() -> {
            try (RedisConnection connection = redis.getConnection()) {
                connection.ping();
            }
        });
        String status = !database ? "UNAVAILABLE" : cache ? "UP" : "DEGRADED";
        return ResponseEntity.status(database ? 200 : 503)
                .body(Map.of("status", status, "database", database ? "UP" : "DOWN", "cache", cache ? "UP" : "DOWN"));
    }

    private static boolean succeeds(Runnable check) {
        try {
            check.run();
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }
}
