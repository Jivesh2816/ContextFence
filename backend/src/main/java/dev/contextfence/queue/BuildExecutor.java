package dev.contextfence.queue;

import dev.contextfence.artifact.CapturedInputs;
import dev.contextfence.artifact.InputCapture;
import dev.contextfence.artifact.PayloadCodec;
import dev.contextfence.artifact.PublicationService;
import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.Tx;
import dev.contextfence.processor.Processor;
import dev.contextfence.processor.ProcessorRegistry;
import java.util.Optional;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

/** Runs one job attempt: claim, pin inputs, compute without any transaction open, then try to publish. */
@Component
public class BuildExecutor {
    private final JobQueue jobs;
    private final InputCapture capture;
    private final ProcessorRegistry processors;
    private final PublicationService publication;
    private final PayloadCodec codec;
    private final JsonMapper json;
    private final Checkpoints checkpoints;
    private final Tx tx;

    BuildExecutor(JobQueue jobs, InputCapture capture, ProcessorRegistry processors, PublicationService publication,
            PayloadCodec codec, JsonMapper json, Checkpoints checkpoints, Tx tx) {
        this.jobs = jobs;
        this.capture = capture;
        this.processors = processors;
        this.publication = publication;
        this.codec = codec;
        this.json = json;
        this.checkpoints = checkpoints;
        this.tx = tx;
    }

    public enum Outcome { PUBLISHED, REJECTED, SUPERSEDED, WAITING, FAILED }

    /** Empty when there was nothing to do. */
    public Optional<Outcome> runOnce() {
        return jobs.claim().map(this::execute);
    }

    public Outcome execute(ClaimedJob job) {
        return switch (capture.capture(job)) {
            case InputCapture.Result.Superseded s -> {
                jobs.supersede(job, "STALE_GENERATION");
                yield Outcome.SUPERSEDED;
            }
            case InputCapture.Result.DependencyNotReady(String reason) -> {
                tx.write(() -> jobs.deadLetterInTx(job, "FAILED", reason));
                yield Outcome.WAITING;
            }
            case InputCapture.Result.Ready(CapturedInputs inputs) -> build(job, inputs);
        };
    }

    private Outcome build(ClaimedJob job, CapturedInputs inputs) {
        checkpoints.reached(Checkpoints.Point.WORKER_AFTER_CAPTURE, job.artifactId());
        Processor processor = processors.find(job.recipeType()).orElseThrow();
        byte[] payload = codec.encode(processor.process(json.readTree(job.configJson()), inputs.inputs()));
        return publication.publish(job, inputs, payload) instanceof PublicationService.Result.Published
                ? Outcome.PUBLISHED
                : Outcome.REJECTED;
    }
}
