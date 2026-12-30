"""Fictional documents only. Nothing here is medical advice or a real policy."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass, field

from contextfence import ContextFenceAdmin

API_URL = os.environ.get("CONTEXTFENCE_API_URL", "http://127.0.0.1:8080")
WORKER_URL = os.environ.get("CONTEXTFENCE_WORKER_URL", "http://127.0.0.1:8081")
ADMIN_TOKEN = os.environ.get("CONTEXTFENCE_ADMIN_TOKEN", "local-demo-admin")

HOURS_V1 = "Maple Clinic (fictional) referral desk.\nIntake hours: 8 AM to 4 PM, Monday to Friday\n"
HOURS_V2 = "Maple Clinic (fictional) referral desk.\nIntake hours: 9 AM to 5 PM, Monday to Friday\n"
ELIGIBILITY = "Referrals need a completed form. Forms are valid for 90 days. Walk-ins are not accepted."
RETURNS = "Birch Store (fictional) accepts returns within 30 days. A receipt is required."


@dataclass
class ClinicWorkspace:
    """intake-hours -> hours -> policy-summary -> intake-answer, with eligibility joining at the summary.
    return-policy -> return-answer is unrelated and must never be rebuilt by a clinic change."""

    admin: ContextFenceAdmin
    slug: str
    sources: dict[str, str] = field(default_factory=dict)
    artifacts: dict[str, str] = field(default_factory=dict)


def seed(prefix: str, **client_options) -> ClinicWorkspace:
    slug = f"{prefix}-{time.time_ns() // 1_000_000:x}"
    admin = ContextFenceAdmin.create_workspace(API_URL, slug, ADMIN_TOKEN, **client_options)
    ws = ClinicWorkspace(admin, slug)
    ws.sources["intake-hours"] = admin.create_source("intake-hours", HOURS_V1)
    ws.sources["eligibility"] = admin.create_source("eligibility", ELIGIBILITY)
    ws.sources["return-policy"] = admin.create_source("return-policy", RETURNS)
    ws.artifacts["hours"] = admin.register_artifact(
        "hours", "EXTRACT_FIELD", {"field": "Intake hours"}, sources=[ws.sources["intake-hours"]]
    )
    ws.artifacts["policy-summary"] = admin.register_artifact(
        "policy-summary",
        "TEMPLATE",
        {"template": "Open {{hours}}. {{eligibility}}"},
        sources=[ws.sources["eligibility"]],
        artifacts=[ws.artifacts["hours"]],
    )
    ws.artifacts["intake-answer"] = admin.register_artifact(
        "intake-answer", "SUMMARY", {"maxSentences": 2}, artifacts=[ws.artifacts["policy-summary"]]
    )
    ws.artifacts["return-answer"] = admin.register_artifact(
        "return-answer", "SUMMARY", {"maxSentences": 1}, sources=[ws.sources["return-policy"]]
    )
    return ws
