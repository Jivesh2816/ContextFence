package dev.contextfence.artifact;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.contextfence.config.Checkpoints.Point;
import dev.contextfence.support.Api;
import dev.contextfence.support.IntegrationTest;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** Sources a and b feed extract -> summary -> answer; source c feeds an unrelated artifact. */
class ConsistencyIT extends IntegrationTest {
    private UUID a;
    private UUID b;
    private UUID extract;
    private UUID summary;
    private UUID answer;
    private UUID unrelated;

    @BeforeEach
    void graph() {
        a = api.createSource(workspace, "a", "a1");
        b = api.createSource(workspace, "b", "b1");
        UUID c = api.createSource(workspace, "c", "c1");
        extract = api.template(workspace, "extract", "{{a}}", List.of(a), List.of());
        summary = api.template(workspace, "summary", "{{extract}}+{{b}}", List.of(b), List.of(extract));
        answer = api.template(workspace, "answer", "[{{summary}}]", List.of(), List.of(summary));
        unrelated = api.template(workspace, "unrelated", "{{c}}", List.of(c), List.of());
    }

    @Test
    void missingBeforeTheFirstBuildThenFreshWithCompleteLineage() {
        Api.Response missing = api.read(workspace, answer);
        assertThat(missing.status()).isEqualTo(202);
        assertThat(missing.body().get("status").stringValue()).isEqualTo("MISSING");
        assertThat(missing.body().get("rebuilding").asBoolean()).isTrue();
        assertThat(missing.body().has("payload")).isFalse();

        settle();
        Api.Response fresh = api.read(workspace, answer);
        assertThat(fresh.status()).isEqualTo(200);
        assertThat(fresh.body().get("payload").get("text").stringValue()).isEqualTo("[a1+b1]");
        assertThat(fresh.body().get("sourceVersions").valueStream().map(v -> v.get("slug").stringValue() + v.get("version")))
                .containsExactly("a1", "b1");
        assertThat(fresh.headers().firstValue("Cache-Control")).contains("no-store");
        assertThat(api.read(workspace, UUID.randomUUID()).status()).isEqualTo(404);
    }

    @Test
    void readsAreBlockedAsSoonAsTheUpdateCommitsEvenIfNothingWasDispatched() {
        settle();
        api.updateSource(workspace, a, 1, "a2");

        Api.Response stale = api.read(workspace, answer);
        assertThat(stale.status()).isEqualTo(409);
        assertThat(stale.body().get("status").stringValue()).isEqualTo("STALE");
        assertThat(stale.body().get("reason").stringValue()).isEqualTo("SOURCE_VERSION_CHANGED");
        assertThat(stale.body().get("rebuilding").asBoolean()).isTrue();
        assertThat(stale.body().get("mismatches")).hasSize(1);
        assertThat(stale.body().get("mismatches").get(0).get("pinned").asLong()).isEqualTo(1);
        assertThat(stale.body().get("mismatches").get(0).get("current").asLong()).isEqualTo(2);
        assertThat(stale.raw()).doesNotContain("a1+b1").doesNotContain("payload");
        assertThat(api.read(workspace, unrelated).status()).isEqualTo(200);
    }

    @Test
    void rebuildsOnlyAffectedDescendants() {
        settle();
        UUID unrelatedBefore = activeRevision(unrelated);
        UUID extractBefore = activeRevision(extract);
        UUID answerBefore = activeRevision(answer);

        api.updateSource(workspace, b, 1, "b2");
        assertThat(dispatcher.dispatchOnce()).hasValue(2);
        drainJobs();

        assertThat(api.read(workspace, answer).body().get("payload").get("text").stringValue()).isEqualTo("[a1+b2]");
        assertThat(activeRevision(answer)).isNotEqualTo(answerBefore);
        assertThat(activeRevision(extract)).isEqualTo(extractBefore);
        assertThat(activeRevision(unrelated)).isEqualTo(unrelatedBefore);
        assertThat(count("job_attempts t join jobs j on j.id = t.job_id where j.artifact_id = '" + unrelated + "'")).isOne();
    }

    @Test
    void jobsAreQueuedParentsFirstSoNoChildHasToWait() {
        settle();
        api.updateSource(workspace, a, 1, "a2");
        dispatcher.dispatchOnce();
        assertThat(jdbc.sql("select artifact_id from jobs where generation = 2 order by seq").query(UUID.class).list())
                .containsExactly(extract, summary, answer);
        drainJobs();
        assertThat(count("job_attempts where outcome = 'WAITING_DEPENDENCY'")).isZero();
    }

    @Test
    void anEventIsDispatchedExactlyOnce() {
        settle();
        api.updateSource(workspace, a, 1, "a2");
        assertThat(dispatcher.dispatchOnce()).hasValue(3);
        assertThat(dispatcher.dispatchOnce()).isEmpty();
        assertThat(count("jobs where generation = 2")).isEqualTo(3);
        assertThatThrownBy(() -> jdbc.sql("""
                insert into outbox_events (id, source_id, source_version, event_type)
                select gen_random_uuid(), source_id, source_version, event_type from outbox_events""").update())
                .isInstanceOf(org.springframework.dao.DuplicateKeyException.class);
    }

    @Test
    void dispatcherCrashKeepsTheEventAndCreatesNoJobs() {
        settle();
        api.updateSource(workspace, a, 1, "a2");
        barriers.onNext(Point.DISPATCH_BEFORE_COMMIT, () -> {
            throw new IllegalStateException("injected crash");
        });
        assertThatThrownBy(() -> dispatcher.dispatchOnce()).hasMessage("injected crash");
        assertThat(count("outbox_events where processed_at is null")).isOne();
        assertThat(count("jobs where generation = 2")).isZero();

        settle();
        assertThat(api.read(workspace, answer).body().get("payload").get("text").stringValue()).isEqualTo("[a2+b1]");
    }

    @Test
    void severalSourceUpdatesConverge() {
        settle();
        api.updateSource(workspace, a, 1, "a2");
        api.updateSource(workspace, b, 1, "b2");
        api.updateSource(workspace, a, 2, "a3");
        settle();
        assertThat(api.read(workspace, answer).body().get("payload").get("text").stringValue()).isEqualTo("[a3+b2]");
        assertThat(count("artifact_revisions r join artifact_defs d on d.active_revision_id = r.id")).isEqualTo(4);
    }

    @Test
    void lineageListAndGraphShowVersionsButNeverStaleContent() {
        settle();
        api.updateSource(workspace, a, 1, "a2");
        String base = Api.ws(workspace);

        Api.Response lineage = api.get(base + "/artifacts/" + summary + "/lineage");
        assertThat(lineage.body().get("status").stringValue()).isEqualTo("STALE");
        assertThat(lineage.body().get("directArtifacts").get(0).get("revisionId").stringValue())
                .isEqualTo(activeRevision(extract).toString());
        assertThat(lineage.body().get("manifest")).hasSize(2);
        assertThat(lineage.raw()).doesNotContain("a1+b1");

        Api.Response list = api.get(base + "/artifacts");
        assertThat(list.body().get("items").valueStream().map(i -> i.get("slug").stringValue() + "=" + i.get("status").stringValue()))
                .containsExactly("answer=STALE", "extract=STALE", "summary=STALE", "unrelated=FRESH");
        Api.Response graph = api.get(base + "/graph");
        assertThat(graph.body().get("edges")).hasSize(5);
        assertThat(graph.body().get("sources")).hasSize(3);
        assertThat(graph.body().get("edges").valueStream().filter(e -> e.get("outdated").asBoolean())
                .map(e -> e.get("from").stringValue())).as("only the changed source").containsExactly(a.toString());
    }

    @Test
    void manualRebuildPublishesANewRevisionWithoutTouchingFreshness() {
        settle();
        UUID before = activeRevision(extract);
        assertThat(api.post(Api.ws(workspace) + "/artifacts/" + extract + "/rebuild", null).status()).isEqualTo(202);
        assertThat(api.read(workspace, extract).status()).isEqualTo(200);
        drainJobs();
        assertThat(activeRevision(extract)).isNotEqualTo(before);
        // The child still names the replaced parent revision, but every source version is unchanged, so it stays fresh.
        assertThat(api.read(workspace, answer).status()).isEqualTo(200);
    }

    @Test
    void foreignWorkspaceCannotReadOrRebuild() {
        settle();
        UUID other = api.createWorkspace("other");
        assertThat(api.read(other, answer).status()).isEqualTo(404);
        assertThat(api.get(Api.ws(other) + "/artifacts/" + answer + "/lineage").status()).isEqualTo(404);
        assertThat(api.post(Api.ws(other) + "/artifacts/" + answer + "/rebuild", null).status()).isEqualTo(404);
    }
}
