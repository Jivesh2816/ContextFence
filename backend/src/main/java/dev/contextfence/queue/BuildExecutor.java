package dev.contextfence.queue;

import dev.contextfence.artifact.CapturedInputs;
import dev.contextfence.artifact.InputCapture;
import dev.contextfence.artifact.PayloadCodec;
import dev.contextfence.artifact.PublicationService;
import dev.contextfence.cache.PayloadCache;
import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.ContextFenceProperties;
import dev.contextfence.observability.Metrics;
import dev.contextfence.observability.Tracing;
import dev.contextfence.processor.Processor;
import dev.contextfence.processor.ProcessorRegistry;
import java.time.Duration;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/** Runs one job attempt: claim, pin inputs, compute without any transaction open, then try to publish. */
@Component
public class BuildExecutor {
    private static final Logger log = LoggerFactory.getLogger(BuildExecutor.class);

    private final JobQueue jobs;
    private final InputCapture capture;
    private final ProcessorRegistry processors;
    private final PublicationService publication;
    private final PayloadCodec codec;
    private final JsonMapper json;
    private final Checkpoints checkpoints;
    private final LeaseHeartbeat heartbeat;
    private final PayloadCache cache;
    private final Metrics metrics;
    private final Tracing tracing;
    /** Stands in for the cost of a real model call in demos and benchmarks. */
    private final Duration processingDelay;

    BuildExecutor(JobQueue jobs, InputCapture capture, ProcessorRegistry processors, PublicationService publication,
            PayloadCodec codec, JsonMapper json, Checkpoints checkpoints,
            LeaseHeartbeat heartbeat, PayloadCache cache, Metrics metrics, Tracing tracing,
            ContextFenceProperties properties) {
        this.jobs = jobs;
        this.capture = capture;
        this.processors = processors;
        this.publication = publication;
        this.codec = codec;
        this.json = json;
        this.checkpoints = checkpoints;
        this.heartbeat = heartbeat;
        this.cache = cache;
        this.metrics = metrics;
        this.tracing = tracing;
        this.processingDelay = properties.worker().processingDelay();
    }

    public enum Outcome { PUBLISHED, REJECTED, SUPERSEDED, WAITING, FAILED }

    /** Empty when there was nothing to do. */
    public Optional<Outcome> runOnce() {
        return jobs.claim().map(this::execute);
    }

    public Outcome execute(ClaimedJob job) {
        long start = System.nanoTime();
        Result result = tracing.linkedSpan("contextfence.job.attempt", job.traceParent(), span -> {
            span.setAttribute("contextfence.job.id", job.jobId().toString())
                    .setAttribute("contextfence.artifact.id", job.artifactId().toString())
                    .setAttribute("contextfence.job.generation", job.generation())
                    .setAttribute("contextfence.job.attempt", job.attemptNumber());
            Result ended = attempt(job);
            span.setAttribute("contextfence.outcome", ended.outcome().name())
                    .setAttribute("contextfence.reason", ended.reason());
            return ended;
        });
        metrics.job(result.outcome().name(), result.reason());
        if (result.outcome() == Outcome.PUBLISHED) {
            metrics.rebuilt(Duration.ofNanos(System.nanoTime() - start));
        }
        return result.outcome();
    }

    private record Result(Outcome outcome, String reason) {}

    private Result attempt(ClaimedJob job) {
        return switch (capture.capture(job)) {
            case InputCapture.Result.Superseded s -> {
                jobs.supersede(job, "STALE_GENERATION");
                yield new Result(Outcome.SUPERSEDED, "STALE_GENERATION");
            }
            case InputCapture.Result.DependencyNotReady(String reason) -> {
                jobs.waitForDependency(job, reason);
                yield new Result(Outcome.WAITING, reason);
            }
            case InputCapture.Result.Ready(CapturedInputs inputs) -> build(job, inputs);
        };
    }

    private Result build(ClaimedJob job, CapturedInputs inputs) {
        byte[] payload;
        // Only processing failures are handled here. If the database fails, the lease expires and the job is reclaimed.
        try (LeaseHeartbeat.Handle ignored = heartbeat.keepAlive(job)) {
            checkpoints.reached(Checkpoints.Point.WORKER_AFTER_CAPTURE, job.artifactId());
            payload = tracing.span("contextfence.processor.run", span -> {
                span.setAttribute("contextfence.processor", job.recipeType());
                return process(job, inputs);
            });
        } catch (Processor.PermanentFailure e) {
            jobs.deadLetter(job, e.getMessage());
            return new Result(Outcome.FAILED, "PERMANENT");
        } catch (RuntimeException e) {
            log.warn("processing job {} attempt {} failed", job.jobId(), job.attemptNumber(), e);
            jobs.retryLater(job, "PROCESSOR_ERROR:" + e.getClass().getSimpleName());
            return new Result(Outcome.FAILED, "TRANSIENT");
        }
        return switch (publication.publish(job, inputs, payload)) {
            case PublicationService.Result.Published(UUID revision, String sha256) -> {
                cache.put(new PayloadCache.Key(job.workspaceId(), job.artifactId(), revision, sha256), payload);
                jobs.wakeDependents(job.artifactId());
                yield new Result(Outcome.PUBLISHED, "NONE");
            }
            case PublicationService.Result.Rejected(PublicationService.Rejection reason) ->
                    new Result(Outcome.REJECTED, reason.name());
        };
    }

    private byte[] process(ClaimedJob job, CapturedInputs inputs) {
        Processor processor = processors.find(job.recipeType())
                .orElseThrow(() -> new Processor.PermanentFailure("UNKNOWN_RECIPE"));
        long start = System.nanoTime();
        if (processingDelay.isPositive()) {
            try {
                Thread.sleep(processingDelay);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("interrupted", e);
            }
        }
        try {
            byte[] payload = codec.encode(processor.process(json.readTree(job.configJson()), inputs.inputs()));
            if (payload.length > Processor.MAX_OUTPUT_BYTES) {
                throw new Processor.PermanentFailure("OUTPUT_TOO_LARGE");
            }
            return payload;
        } finally {
            metrics.processing(Duration.ofNanos(System.nanoTime() - start));
        }
    }
}
