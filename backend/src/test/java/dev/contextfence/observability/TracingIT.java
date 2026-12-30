package dev.contextfence.observability;

import static org.assertj.core.api.Assertions.assertThat;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import dev.contextfence.support.RecordingExporter;
import io.opentelemetry.api.common.AttributeKey;
import io.opentelemetry.api.trace.SpanKind;
import io.opentelemetry.sdk.trace.SdkTracerProvider;
import io.opentelemetry.sdk.trace.data.SpanData;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;

class TracingIT extends IntegrationTest {
    private static final String CLIENT_TRACE = "0af7651916cd43dd8448eb211c80319c";
    private static final String CLIENT_SPAN = "b7ad6b7169203331";

    @Autowired
    RecordingExporter exporter;

    @Autowired
    SdkTracerProvider provider;

    private UUID source;
    private UUID artifact;

    @BeforeEach
    void buildFirstRevision() {
        source = api.createSource(workspace, "s", "SECRET-ONE");
        artifact = api.template(workspace, "answer", "{{s}}", List.of(source), List.of());
        settle();
        flush();
        exporter.clear();
    }

    @AfterEach
    void recoverExporter() {
        exporter.recover();
        flush();
    }

    private void flush() {
        provider.forceFlush().join(10, TimeUnit.SECONDS);
    }

    private SpanData only(String name) {
        assertThat(exporter.named(name)).as(name).hasSize(1);
        return exporter.named(name).getFirst();
    }

    private static String attribute(SpanData span, String key) {
        return span.getAttributes().get(AttributeKey.stringKey("contextfence." + key));
    }

    private static void assertLinked(SpanData span, SpanData cause) {
        assertThat(span.getParentSpanContext().isValid()).as("starts its own trace").isFalse();
        assertThat(span.getLinks()).singleElement().satisfies(link -> {
            assertThat(link.getSpanContext().getTraceId()).isEqualTo(cause.getTraceId());
            assertThat(link.getSpanContext().getSpanId()).isEqualTo(cause.getSpanId());
        });
    }

    @Test
    void oneLinkedChainLeadsFromTheUpdateToTheRejectedAndTheRecoveredBuild() {
        String revision = api.read(workspace, artifact).body().get("revisionId").stringValue();
        api.post(Api.ws(workspace) + "/artifacts/" + artifact + "/rebuild", null);
        var gate = barriers.arm(Point.WORKER_AFTER_CAPTURE);
        var late = CompletableFuture.runAsync(() -> executor.runOnce());
        gate.awaitArrival();
        flush();
        exporter.clear();

        api.traceparent = "00-" + CLIENT_TRACE + "-" + CLIENT_SPAN + "-01";
        api.updateSource(workspace, source, 1, "SECRET-TWO");
        api.read(workspace, artifact);
        api.send("POST", Api.ws(workspace) + "/context/revalidate",
                Map.of("contexts", List.of(Map.of("artifactId", artifact, "revisionId", revision))), Api.READER);
        api.traceparent = null;
        gate.release();
        late.join();
        dispatcher.dispatchOnce();
        drainJobs();
        flush();

        SpanData update = only("contextfence.source.update");
        assertThat(update.getTraceId()).isEqualTo(CLIENT_TRACE);
        SpanData read = only("contextfence.artifact.read");
        assertThat(attribute(read, "outcome")).isEqualTo("STALE");
        assertThat(attribute(read, "reason")).isEqualTo("SOURCE_VERSION_CHANGED");
        assertThat(attribute(only("contextfence.context.revalidate"), "outcome")).isEqualTo("STALE");

        SpanData dispatch = only("contextfence.dispatch");
        assertLinked(dispatch, update);

        List<SpanData> publications = exporter.named("contextfence.artifact.publish");
        assertThat(publications).extracting(p -> attribute(p, "outcome")).containsExactlyInAnyOrder("REJECTED", "PUBLISHED");
        for (SpanData publish : publications) {
            SpanData attempt = exporter.named("contextfence.job.attempt").stream()
                    .filter(a -> a.getSpanId().equals(publish.getParentSpanId())).findFirst().orElseThrow();
            assertThat(exporter.named("contextfence.processor.run"))
                    .filteredOn(p -> p.getParentSpanId().equals(attempt.getSpanId())).hasSize(1);
            if (attribute(publish, "outcome").equals("PUBLISHED")) {
                assertLinked(attempt, dispatch);
            } else {
                assertThat(attribute(publish, "reason")).isEqualTo("STALE_INPUT");
            }
        }

        // Three client requests, three server spans: nothing is instrumented twice.
        assertThat(exporter.all()).filteredOn(s -> s.getKind() == SpanKind.SERVER).hasSize(3)
                .allSatisfy(s -> assertThat(s.getParentSpanId()).isEqualTo(CLIENT_SPAN));

        // The timeline names the same traces.
        assertThat(traceOf("SOURCE_UPDATED")).isEqualTo(CLIENT_TRACE);
        assertThat(traceOf("EVENT_DISPATCHED")).isEqualTo(dispatch.getTraceId());
    }

    private String traceOf(String event) {
        return jdbc.sql("select metadata->>'traceId' from audit_events where type = :t").param("t", event)
                .query(String.class).single();
    }

    @Test
    void spansCarryNoContentCredentialsOrBaggage() {
        api.traceparent = "00-" + CLIENT_TRACE + "-" + CLIENT_SPAN + "-01";
        api.updateSource(workspace, source, 1, "SECRET-TWO");
        settle();
        api.read(workspace, artifact);
        api.updateSource(workspace, source, 1, "SECRET-THREE"); // conflict, so a failed span is covered as well
        flush();

        assertThat(exporter.all()).isNotEmpty();
        assertThat(exporter.all().toString())
                .doesNotContain("SECRET").doesNotContain(Api.ADMIN).doesNotContain(Api.READER).doesNotContain("smuggled");
    }

    @Test
    void malformedTraceHeaderIsIgnored() {
        api.traceparent = "00-not-a-trace-id-01";
        assertThat(api.updateSource(workspace, source, 1, "v2").status()).isEqualTo(200);
        flush();
        assertThat(only("contextfence.source.update").getSpanContext().isValid()).isTrue();
    }

    /** The exporter stays stuck until the test is over, so anything that waited for it would never finish. */
    @Test
    @Timeout(90)
    void hangingExporterNeitherBlocksNorChangesTheProtocol() {
        exporter.hang();
        for (int i = 0; i < 10_000; i++) { // several times what the export queue holds
            provider.get("filler").spanBuilder("filler").startSpan().end();
        }
        assertThat(api.updateSource(workspace, source, 1, "v2").status()).isEqualTo(200);
        assertThat(api.read(workspace, artifact).status()).isEqualTo(409);
        settle();
        assertThat(api.read(workspace, artifact).status()).isEqualTo(200);
        assertThat(exporter.named("contextfence.source.update")).as("nothing was exported meanwhile").isEmpty();
    }
}
