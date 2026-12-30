"""The measuring instrument needs tests too: a judge that never says 'obsolete' would prove nothing."""

import time

from agent_eval import Facts, is_obsolete
from run import GroundTruth, percentile
from strategies import TtlCache
from workload import PROFILES, generate, versions_in

LEAVES = frozenset({"src-01"})


def updated(truth: GroundTruth, version: int) -> None:
    truth.finish("src-01", version, truth.begin("src-01"))
    time.sleep(0.001)


def test_judge_detects_obsolete_and_current_payloads():
    truth = GroundTruth()
    updated(truth, 2)
    now = time.monotonic()
    assert truth.judge(LEAVES, now, now, "src-01=v1") == "obsolete"
    assert truth.judge(LEAVES, now, now, "src-01=v2") == "ok"
    assert truth.judge(LEAVES, now, now, "") == "obsolete"
    assert truth.judge(frozenset({"src-02"}), now, now, "src-02=v1") == "ok"


def test_judge_excludes_overlapping_updates():
    truth = GroundTruth()
    started = time.monotonic()
    sent = truth.begin("src-01")
    assert truth.judge(LEAVES, started, time.monotonic(), "src-01=v1") == "overlap"
    truth.finish("src-01", 2, sent)
    assert truth.judge(LEAVES, started, time.monotonic(), "src-01=v1") == "overlap"


def test_a_payload_mixing_versions_counts_as_its_oldest():
    assert versions_in("src-01=v3 src-02=v1 src-01=v2") == {"src-01": 2, "src-02": 1}


def test_workload_is_reproducible_and_leaves_are_transitive():
    profile = PROFILES["sparse"]
    first, second = generate(profile, 1), generate(profile, 1)
    assert first == second
    assert generate(profile, 2) != first
    assert len(first.artifacts) == 100
    for artifact in first.artifacts:
        for parent in artifact.parents:
            assert first.leaves[parent] <= first.leaves[artifact.slug]


def test_ttl_baseline_really_serves_obsolete_data():
    profile = PROFILES["smoke"]
    workload = generate(profile, 1)
    cache = TtlCache(profile, workload)
    cache.warm_up()
    source = workload.updates[0]
    cache.update(source, 2)
    slug = next(iter(workload.affected_by(source)))
    assert versions_in(cache.reader()(slug).text)[source] == 1


def test_percentile_is_an_observed_value():
    assert percentile([], 0.5) is None
    assert percentile([5.0], 0.99) == 5.0
    assert percentile([float(i) for i in range(1, 101)], 0.95) == 95.0


def test_agent_answer_is_judged_by_the_versions_it_contains():
    committed = {"hours": 2, "returns": 1}
    current, old = Facts.text("hours", 2), Facts.text("hours", 1)
    assert is_obsolete(f"{Facts.text('returns', 1)} {old}", committed)
    assert not is_obsolete(f"{Facts.text('returns', 1)} {current}", committed)
    assert not is_obsolete(None, committed)
