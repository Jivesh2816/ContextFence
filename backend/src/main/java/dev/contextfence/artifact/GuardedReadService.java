package dev.contextfence.artifact;

import dev.contextfence.artifact.ArtifactQueries.Candidate;
import dev.contextfence.artifact.ArtifactQueries.ManifestEntry;
import dev.contextfence.artifact.ArtifactQueries.Verdict;
import dev.contextfence.cache.PayloadCache;
import dev.contextfence.config.Checkpoints;
import dev.contextfence.config.Hashing;
import dev.contextfence.observability.Tracing;
import dev.contextfence.web.ApiException;
import io.opentelemetry.api.trace.Span;
import java.util.List;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

/**
 * The read-side fence. Bytes are fetched first and validated last: whatever happened while fetching, the
 * payload leaves only if one final database snapshot says this exact revision is still current.
 */
@Service
class GuardedReadService {
    private static final Logger log = LoggerFactory.getLogger(GuardedReadService.class);
    private static final int MAX_CANDIDATES = 2;

    private final ArtifactQueries queries;
    private final PayloadCodec codec;
    private final PayloadCache cache;
    private final Checkpoints checkpoints;
    private final Tracing tracing;

    GuardedReadService(ArtifactQueries queries, PayloadCodec codec, PayloadCache cache, Checkpoints checkpoints,
            Tracing tracing) {
        this.queries = queries;
        this.codec = codec;
        this.cache = cache;
        this.checkpoints = checkpoints;
        this.tracing = tracing;
    }

    ReadResult read(UUID workspace, UUID artifact) {
        return tracing.span("contextfence.artifact.read", span -> {
            span.setAttribute("contextfence.artifact.id", artifact.toString());
            ReadResult result = read(workspace, artifact, span);
            span.setAttribute("contextfence.outcome", result.status().name());
            if (result.reason() != null) {
                span.setAttribute("contextfence.reason", result.reason());
            }
            if (result.revisionId() != null) {
                span.setAttribute("contextfence.revision.id", result.revisionId().toString());
            }
            return result;
        });
    }

    private ReadResult read(UUID workspace, UUID artifact, Span span) {
        Verdict verdict = null;
        for (int i = 0; i < MAX_CANDIDATES; i++) {
            Candidate candidate = queries.candidate(workspace, artifact).orElseThrow(() -> ApiException.notFound("artifact"));
            byte[] payload = null;
            if (candidate.revisionId() != null) {
                var key = new PayloadCache.Key(workspace, artifact, candidate.revisionId(), candidate.sha256());
                payload = cache.get(key).orElse(null);
                span.setAttribute("contextfence.cache.hit", payload != null);
                if (payload == null) {
                    payload = queries.payload(candidate.revisionId());
                    if (!Hashing.sha256(payload).equals(candidate.sha256())) {
                        log.error("stored payload of revision {} does not match its hash", candidate.revisionId());
                        return ReadResult.unavailable(artifact);
                    }
                    cache.put(key, payload);
                }
            }
            checkpoints.reached(Checkpoints.Point.READ_BEFORE_VALIDATION, artifact);

            verdict = queries.validate(workspace, artifact, candidate);
            List<ManifestEntry> manifest = queries.manifest(verdict);
            if (verdict.fresh()) {
                return ReadResult.fresh(artifact, candidate.revisionId(), verdict.generation(),
                        manifest.stream().map(m -> new ReadResult.SourceVersion(m.sourceId(), m.slug(), m.pinned())).toList(),
                        codec.decode(payload), verdict.validatedAt());
            }
            if (verdict.activeRevisionId() == null) {
                return ReadResult.blocked(artifact, FreshnessStatus.MISSING, verdict.rebuilding(), "NOT_PUBLISHED",
                        null, verdict.validatedAt());
            }
            if (verdict.activeRevisionId().equals(candidate.revisionId())) {
                return ReadResult.blocked(artifact, FreshnessStatus.STALE, verdict.rebuilding(),
                        verdict.manifestIncomplete() ? "MANIFEST_INCOMPLETE" : "SOURCE_VERSION_CHANGED",
                        manifest.stream().filter(m -> !m.matches())
                                .map(m -> new ReadResult.Mismatch(m.sourceId(), m.slug(), m.pinned(), m.current())).toList(),
                        verdict.validatedAt());
            }
            // A newer revision was published while we were reading. Try that one, but only once.
        }
        return ReadResult.blocked(artifact, FreshnessStatus.STALE, verdict.rebuilding(), "REVISION_REPLACED",
                null, verdict.validatedAt());
    }
}
