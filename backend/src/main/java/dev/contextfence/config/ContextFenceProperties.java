package dev.contextfence.config;

import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties("contextfence")
public record ContextFenceProperties(Auth auth, Limits limits, Cache cache, Worker worker) {

    /** An empty {@code readTokenWorkspaces} list means the read token may read every workspace. */
    public record Auth(String adminToken, String readToken, List<String> readTokenWorkspaces) {}

    public record Limits(long maxRequestBytes, int maxPayloadBytes, int maxConfigBytes, int maxFanIn, int maxSources, int maxArtifacts) {}

    public record Cache(boolean enabled, Duration ttl, Duration pauseAfterError) {}

    public record Worker(
            int executorThreads,
            Duration pollInterval,
            Duration lease,
            Duration heartbeat,
            int maxRetries,
            Duration retryBase,
            Duration waitBase,
            Duration waitMax,
            Duration waitDeadline,
            Duration processingDelay) {
        public Worker {
            if (heartbeat.multipliedBy(2).compareTo(lease) > 0) {
                throw new IllegalArgumentException("worker.heartbeat must be at most half of worker.lease");
            }
        }
    }
}
