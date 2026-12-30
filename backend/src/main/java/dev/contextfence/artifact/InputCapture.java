package dev.contextfence.artifact;

import dev.contextfence.config.Tx;
import dev.contextfence.processor.Processor;
import dev.contextfence.queue.ClaimedJob;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.SortedMap;
import java.util.TreeMap;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

/** Pins all inputs of a build in one REPEATABLE READ snapshot, so they are mutually consistent. */
@Component
public class InputCapture {
    private final JdbcClient jdbc;
    private final Tx tx;
    private final PayloadCodec codec;

    InputCapture(JdbcClient jdbc, Tx tx, PayloadCodec codec) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.codec = codec;
    }

    public sealed interface Result {
        record Ready(CapturedInputs inputs) implements Result {}

        record Superseded() implements Result {}

        record DependencyNotReady(String reason) implements Result {}
    }

    private record SourceRow(UUID id, String slug, long version, byte[] payload) {}

    private record ParentRow(UUID artifactId, String slug, UUID revisionId, byte[] payload, Boolean usable) {}

    private record Pin(UUID sourceId, long version) {}

    public Result capture(ClaimedJob job) {
        return tx.snapshot(() -> {
            long desired = jdbc.sql("select desired_generation from artifact_defs where id = :id")
                    .param("id", job.artifactId()).query(Long.class).single();
            if (desired != job.generation()) {
                return new Result.Superseded();
            }

            List<SourceRow> sources = jdbc.sql("""
                    select s.id, s.slug, r.version, r.payload
                    from recipe_source_dependencies d
                    join sources s on s.id = d.source_id
                    join source_revisions r on r.source_id = s.id and r.version = s.current_version
                    where d.artifact_id = :id""")
                    .param("id", job.artifactId()).query(SourceRow.class).list();
            List<ParentRow> parents = jdbc.sql("""
                    select p.id as artifact_id, p.slug, r.id as revision_id, r.payload,
                           (st.is_active and not st.manifest_incomplete and not st.source_changed) as usable
                    from recipe_artifact_dependencies d
                    join artifact_defs p on p.id = d.parent_artifact_id
                    left join artifact_revisions r on r.id = p.active_revision_id
                    left join artifact_revision_status st on st.artifact_id = p.id and st.revision_id = r.id
                    where d.artifact_id = :id""")
                    .param("id", job.artifactId()).query(ParentRow.class).list();

            for (ParentRow parent : parents) {
                if (parent.revisionId() == null) {
                    return new Result.DependencyNotReady("DEPENDENCY_MISSING");
                }
                if (!Boolean.TRUE.equals(parent.usable())) {
                    return new Result.DependencyNotReady("DEPENDENCY_STALE");
                }
            }

            Map<UUID, Long> directSources = new TreeMap<>();
            Map<UUID, UUID> directParents = new TreeMap<>();
            List<Processor.Input> inputs = new ArrayList<>();
            List<Map<UUID, Long>> manifests = new ArrayList<>();
            for (SourceRow source : sources) {
                directSources.put(source.id(), source.version());
                inputs.add(new Processor.Input(source.slug(), new String(source.payload(), StandardCharsets.UTF_8)));
            }
            manifests.add(directSources);
            for (ParentRow parent : parents) {
                directParents.put(parent.artifactId(), parent.revisionId());
                inputs.add(new Processor.Input(parent.slug(), codec.text(parent.payload())));
                manifests.add(manifestOf(parent.revisionId()));
            }
            inputs.sort(Comparator.comparing(Processor.Input::slug));

            // Every part was fresh in this one snapshot, so a conflict or gap means corrupt lineage, not a race.
            SortedMap<UUID, Long> manifest;
            try {
                manifest = Manifests.merge(manifests);
            } catch (Manifests.ConflictException e) {
                return new Result.DependencyNotReady("LINEAGE_CONFLICT");
            }
            Set<UUID> expected = Set.copyOf(jdbc.sql("select source_id from expected_sources where artifact_id = :id")
                    .param("id", job.artifactId()).query(UUID.class).list());
            if (!manifest.keySet().equals(expected)) {
                return new Result.DependencyNotReady("LINEAGE_INCOMPLETE");
            }
            return new Result.Ready(new CapturedInputs(List.copyOf(inputs), directSources, directParents, manifest));
        });
    }

    private Map<UUID, Long> manifestOf(UUID revision) {
        Map<UUID, Long> manifest = new HashMap<>();
        jdbc.sql("select source_id, version from artifact_source_versions where revision_id = :id")
                .param("id", revision).query(Pin.class).list()
                .forEach(pin -> manifest.put(pin.sourceId(), pin.version()));
        return manifest;
    }
}
