package dev.contextfence.observability;

import io.micrometer.observation.ObservationPredicate;
import io.opentelemetry.api.OpenTelemetry;
import io.opentelemetry.api.trace.Span;
import io.opentelemetry.api.trace.SpanBuilder;
import io.opentelemetry.api.trace.SpanContext;
import io.opentelemetry.api.trace.StatusCode;
import io.opentelemetry.api.trace.Tracer;
import io.opentelemetry.api.trace.propagation.W3CTraceContextPropagator;
import io.opentelemetry.context.Context;
import io.opentelemetry.context.Scope;
import io.opentelemetry.context.propagation.TextMapGetter;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.slf4j.MDC;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.observation.ServerRequestObservationContext;
import org.springframework.stereotype.Component;

/**
 * Domain spans. HTTP server spans come from Micrometer; everything below them is started here, so no step is
 * recorded twice. Attributes are IDs, versions and outcomes, never content. No code path may depend on a span:
 * with tracing off or the exporter down, everything behaves the same.
 */
@Component
public class Tracing {
    private static final String HEADER = "traceparent";
    private static final TextMapGetter<String> STORED = new TextMapGetter<>() {
        @Override
        public Iterable<String> keys(String traceparent) {
            return List.of(HEADER);
        }

        @Override
        public String get(String traceparent, String key) {
            return HEADER.equals(key) ? traceparent : null;
        }
    };

    private final Tracer tracer;

    Tracing(OpenTelemetry openTelemetry) {
        this.tracer = openTelemetry.getTracer("contextfence");
    }

    /** A step inside the current operation. */
    public <T> T span(String name, Function<Span, T> body) {
        return run(tracer.spanBuilder(name), body);
    }

    /**
     * Work picked up from a table. It starts its own trace and links to its cause: a job can wait for minutes or
     * run several times, and the request that caused it has long been answered.
     */
    public <T> T linkedSpan(String name, String cause, Function<Span, T> body) {
        SpanBuilder builder = tracer.spanBuilder(name).setNoParent();
        if (cause != null) {
            Context extracted = W3CTraceContextPropagator.getInstance().extract(Context.root(), cause, STORED);
            builder.addLink(Span.fromContext(extracted).getSpanContext());
        }
        return run(builder, body);
    }

    private static <T> T run(SpanBuilder builder, Function<Span, T> body) {
        Span span = builder.startSpan();
        try (Scope ignored = span.makeCurrent()) {
            return body.apply(span);
        } catch (RuntimeException | Error e) {
            // Only the type. A message may quote input.
            span.setStatus(StatusCode.ERROR).setAttribute("error.type", e.getClass().getSimpleName());
            throw e;
        } finally {
            span.end();
        }
    }

    /** What to store so that later work can link to the current span, or null without a sampled span. */
    public static String currentTraceparent() {
        Map<String, String> carrier = new HashMap<>();
        if (Span.current().getSpanContext().isSampled()) {
            W3CTraceContextPropagator.getInstance().inject(Context.current(), carrier, Map::put);
        }
        return carrier.get(HEADER);
    }

    /** Adds the IDs that connect a timeline entry with its request, agent run and trace. */
    public static void correlate(Map<String, Object> entry) {
        for (String key : List.of("requestId", "agentRun")) {
            if (MDC.get(key) != null) {
                entry.putIfAbsent(key, MDC.get(key));
            }
        }
        SpanContext span = Span.current().getSpanContext();
        if (span.isSampled()) {
            entry.putIfAbsent("traceId", span.getTraceId());
        }
    }

    @Configuration
    static class Config {
        /** Health checks and scrapes every few seconds would bury the interesting traces. */
        @Bean
        ObservationPredicate ignoreActuatorRequests() {
            return (name, context) -> !(context instanceof ServerRequestObservationContext request
                    && request.getCarrier().getRequestURI().startsWith("/actuator"));
        }
    }
}
