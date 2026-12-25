"""Only fixed synthetic cases. Aggregate output never includes text or credentials."""

import json
import os

from pydantic import ValidationError

from ai.provider import Config, OpenAIProvider, Provider, Unavailable
from ai.schema import Unsupported, normalized, packet, validate
from tests.ai_cases import CASES, DeterministicProvider, replay, source


def evaluate(provider: Provider, config: Config) -> dict:
    tp = fp = fn = unsupported = invalid = decisions = unavailable = cost = 0
    for case in CASES:
        rows = [source(case.text)]
        facts = []
        accepted = False
        try:
            reply = provider.extract(packet(rows))
            cost += config.cost(reply.usage)
            facts = validate(reply.output, rows)
            accepted = True
        except Unsupported:
            unsupported += 1
        except ValidationError:
            invalid += 1
        except Unavailable as exc:
            unavailable += 1
            if exc.delay or exc.permanent:
                # Stop an opt-in evaluation on throttling or credentials rejection.
                raise SystemExit(
                    "Provider declined the evaluation. Check limits before retrying."
                ) from None
        commitments = [f for f in facts if f.get("kind") == "commitment"]
        hit = case.label == "commitment" and any(
            normalized(f["text"]) == normalized(case.action)
            and normalized(f["owner"]) == normalized(case.owner)
            and f["timing"] == case.timing
            for f in commitments
        )
        tp += hit
        fp += len(commitments) - hit
        fn += case.label == "commitment" and not hit
        decisions += accepted and any(f["category"] == "decisions" for f in facts) == (
            case.label == "decision"
        )
    return dict(
        cases=len(CASES),
        tp=tp,
        fp=fp,
        fn=fn,
        precision=tp / (tp + fp) if tp + fp else None,
        recall=tp / (tp + fn),
        unsupportedEvidence=unsupported,
        malformed=invalid,
        unavailable=unavailable,
        decisionLabelsCorrect=decisions,
        measuredMicros=cost,
    )


if __name__ == "__main__":
    live = os.getenv("AI_LIVE_EVAL") == "authorize-synthetic-60"
    config = Config.parse(os.environ if live else {})
    if live:
        total = sum(config.reserve(packet([source(c.text)])) for c in CASES)
        if os.getenv("EXTERNAL_AI_ENABLED") != "true" or total > config.limit:
            raise SystemExit(
                "Live evaluation disabled or exceeds explicit evaluation budget"
            )
        adapter = OpenAIProvider(os.environ["OPENAI_API_KEY"], config.model)
    else:
        adapter = DeterministicProvider(replay)
    result = evaluate(adapter, config)
    if not live:
        result.pop("measuredMicros")
    print(
        json.dumps(
            {
                "mode": "live synthetic"
                if live
                else "mock label replay — no model accuracy",
                **result,
            }
        )
    )
    if not live and (
        result["tp"] != 24
        or result["decisionLabelsCorrect"] != 60
        or result["unsupportedEvidence"]
    ):
        raise SystemExit(1)
