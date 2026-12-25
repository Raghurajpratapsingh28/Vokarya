"""Summarize a bounded log sample without echoing any raw log lines."""

import json
import math
import sys
from collections import Counter

events = Counter()
latency = []
rtf = []
disk = {}
for line in sys.stdin:
    try:
        row = json.loads(line)
    except ValueError:
        continue
    if not isinstance(row, dict):
        continue
    if row.get("msg") == "request" and type(row.get("ms")) is int:
        latency.append(row["ms"])
        if type(row.get("status")) is int and row["status"] >= 400:
            events["errors"] += 1
    if row.get("event") == "speech_inference" and type(row.get("rtf")) in (float, int):
        rtf.append(row["rtf"])
    if row.get("event") == "ingestion_metrics":
        disk = {
            k: row[k]
            for k in ("usedBytes", "availableBytes", "uploadErrors", "cleanupFailures")
            if type(row.get(k)) is int
        }
    if row.get("event") in (
        "ai_worker_error",
        "queue_connection_error",
        "model_unavailable",
        "delivery_retry",
        "retention_retry",
    ):
        events[row["event"]] += 1


def p95(values):
    return sorted(values)[math.ceil(len(values) * 0.95) - 1] if values else None


print(
    json.dumps(
        {
            "sampled_requests": len(latency),
            "p95_ms": p95(latency),
            "sampled_inferences": len(rtf),
            "p95_inference_rtf": p95(rtf),
            "events": events,
            "disk": disk,
        }
    )
)
