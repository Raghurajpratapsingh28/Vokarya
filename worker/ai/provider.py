"""No audio types, tools, file references, history, or server-side conversations."""

import json
import logging
import math
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from decimal import Decimal, ROUND_CEILING
from email.utils import parsedate_to_datetime
from typing import Mapping, Protocol

import httpx2
import openai

from ai.schema import FORMAT, PROMPT

OUTPUT_LIMIT = 3000
DEFAULT_MODEL = "gpt-6-luna"


@dataclass(frozen=True)
class Config:
    model: str
    limit: int
    warn: int
    rates: tuple[Decimal, ...]

    @classmethod
    def parse(cls, env: Mapping[str, str]) -> "Config":
        model = env.get("OPENAI_MODEL", DEFAULT_MODEL)
        if not re.fullmatch(r"[a-zA-Z0-9._-]{1,100}", model):
            raise ValueError("Invalid model name")

        def number(key: str, default: str) -> Decimal:
            value = env.get(key) or default
            if not re.fullmatch(r"\d{1,6}(?:\.\d{1,6})?", value) or not Decimal(value):
                raise ValueError(f"Invalid {key}")
            return Decimal(value)

        limit = int(number("AI_MONTHLY_BUDGET_INR", "100") * 1_000_000)
        warn = int(number("AI_WARN_PERCENT", "80"))
        fx = number("AI_INR_PER_USD", "100")
        rates = tuple(
            fx
            * number(
                "AI_" + k + "_USD_PER_M", default if model == DEFAULT_MODEL else ""
            )
            for k, default in zip(
                ("INPUT", "CACHED", "WRITE", "OUTPUT"),
                ("0.10", "0.01", "0.125", "0.50"),
            )
        )
        if not 1 <= warn <= 100:
            raise ValueError("Invalid warning threshold")
        return cls(model, limit, warn, rates)

    def cost(self, usage: "Usage") -> int:
        counts = (
            usage.inputs - usage.cached - usage.writes,
            usage.cached,
            usage.writes,
            usage.outputs,
        )
        if min(counts) < 0 or not 0 <= usage.reasoning <= usage.outputs:
            raise ValueError("Invalid token counts")
        return math.ceil(sum(rate * count for rate, count in zip(self.rates, counts)))

    def reserve(self, payload: str) -> int:
        bound = (
            len(payload.encode())
            + len(PROMPT.encode())
            + len(json.dumps(FORMAT).encode())
            + 1024
        )
        return int(
            (
                max(self.rates[:3]) * bound + self.rates[3] * OUTPUT_LIMIT
            ).to_integral_value(rounding=ROUND_CEILING)
        )


@dataclass(frozen=True)
class Usage:
    inputs: int
    outputs: int
    cached: int = 0
    writes: int = 0
    reasoning: int = 0


@dataclass(frozen=True)
class Reply:
    output: str
    usage: Usage
    model: str


class Unavailable(Exception):
    def __init__(
        self, delay: int = 0, *, rejected: bool = False, permanent: bool = False
    ):
        self.delay = delay
        self.rejected = rejected
        self.permanent = permanent


class Provider(Protocol):
    def extract(self, payload: str) -> Reply: ...


def retry_after(headers: Mapping[str, str]) -> int:
    values = [0.0]
    try:
        if "retry-after-ms" in headers:
            values.append(float(headers["retry-after-ms"]) / 1000)
        if "retry-after" in headers:
            try:
                values.append(float(headers["retry-after"]))
            except ValueError:
                values.append(
                    (
                        parsedate_to_datetime(headers["retry-after"])
                        - datetime.now(timezone.utc)
                    ).total_seconds()
                )
        for key in ("x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"):
            if headers.get(key.replace("reset", "remaining")) == "0":
                values.append(
                    sum(
                        float(x) * {"ms": 0.001, "s": 1, "m": 60, "h": 3600}[unit]
                        for x, unit in re.findall(
                            r"([\d.]+)(ms|s|m|h)", headers.get(key, "")
                        )
                    )
                )
    except (ValueError, TypeError, OverflowError):
        pass
    return math.ceil(min(86400, max(values)))


class OpenAIProvider:
    def __init__(
        self, key: str, model: str, *, transport: httpx2.BaseTransport | None = None
    ):
        if not key.strip():
            raise ValueError("OPENAI_API_KEY required")
        for name in ("openai", "httpx2", "httpcore2"):
            logging.getLogger(name).setLevel(logging.CRITICAL)
        self.model = model
        self.client = openai.OpenAI(
            api_key=key,
            base_url="https://api.openai.com/v1",
            max_retries=0,
            timeout=httpx2.Timeout(35, connect=5),
            http_client=httpx2.Client(
                follow_redirects=False, trust_env=False, transport=transport
            ),
        )

    def extract(self, payload: str) -> Reply:
        try:
            response = self.client.responses.create(
                model=self.model,
                instructions=PROMPT,
                input=payload,
                text={"format": FORMAT},
                store=False,
                service_tier="default",
                tools=[],
                tool_choice="none",
                reasoning={"effort": "low"},
                max_output_tokens=OUTPUT_LIMIT,
            )
        except openai.APIStatusError as err:
            retry = err.status_code in (408, 409, 429) or err.status_code >= 500
            raise Unavailable(
                retry_after(err.response.headers),
                rejected=err.status_code in (400, 401, 403, 404, 422, 429),
                permanent=not retry,
            ) from None
        except openai.APIError:
            raise Unavailable() from None
        u = response.usage
        if u is None:
            raise Unavailable()
        usage = Usage(
            u.input_tokens,
            u.output_tokens,
            getattr(u.input_tokens_details, "cached_tokens", 0) or 0,
            getattr(u.input_tokens_details, "cache_write_tokens", 0) or 0,
            getattr(u.output_tokens_details, "reasoning_tokens", 0) or 0,
        )
        messages = [m for m in response.output if m.type == "message"]
        valid = (
            response.status == "completed"
            and len(messages) == 1
            and len(messages[0].content) == 1
            and messages[0].content[0].type == "output_text"
            and all(m.type in {"message", "reasoning"} for m in response.output)
        )
        return Reply(response.output_text if valid else "", usage, response.model)
