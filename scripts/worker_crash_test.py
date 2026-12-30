"""Kills a real worker process in the middle of a build and checks that another one recovers the job.

Needs the running compose stack (./scripts/run-demo.sh starts it).
"""

from __future__ import annotations

import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "examples"))

from contextfence import Fresh  # noqa: E402
from fixtures import seed  # noqa: E402
from race_demo import WorkerControls, check, eventually  # noqa: E402


def compose(*args: str) -> str:
    done = subprocess.run(["docker", "compose", *args], cwd=ROOT, capture_output=True, text=True, timeout=90)
    if done.returncode:
        raise SystemExit(f"docker compose {' '.join(args)} failed:\n{done.stderr}")
    return done.stdout


def sql(statement: str) -> str:
    psql = ["psql", "-U", "contextfence", "-d", "contextfence", "-Atc", statement]
    return compose("exec", "-T", "postgres", *psql).strip()


def main() -> None:
    ws = seed("crash-test")
    cf, hours = ws.admin, ws.artifacts["hours"]
    check(isinstance(cf.wait_for_fresh(ws.artifacts["intake-answer"], timeout=30), Fresh), "initial build is fresh")

    controls = WorkerControls()
    controls.hold(hours)
    generation = cf.rebuild(hours)
    eventually("claim", lambda: controls.is_holding(hours))
    job = cf.list_jobs(artifactId=hours, state="RUNNING")[0]["id"]
    compose("kill", "-s", "SIGKILL", "worker")
    check(sql(f"select state from jobs where id = '{job}'") == "RUNNING", "worker killed, its job still says RUNNING")

    sql(f"update jobs set lease_expires_at = clock_timestamp() - interval '1 second' where id = '{job}'")
    compose("up", "-d", "worker")
    eventually("recovery", lambda: sql(f"select state from jobs where id = '{job}'") == "SUCCEEDED", timeout=60)
    attempts = sql(f"select string_agg(outcome, ',' order by attempt_number) from job_attempts where job_id = '{job}'")
    check(attempts == "LEASE_LOST,SUCCEEDED", f"a new worker process recovered the job: {attempts}")
    published = f"artifact_id = '{hours}' and generation = {generation}"
    revisions = sql(f"select count(*) from artifact_revisions where {published}")
    check(revisions == "1", "exactly one revision was published for that generation")
    check(isinstance(cf.get_artifact(hours), Fresh), "the artifact is readable")
    print("PASSED")


if __name__ == "__main__":
    main()
