# Product requirements

[AI Pendant Software PRD v1.0, 25 December 2026](../AI_Pendant_Software_PRD.md) is the canonical, unmodified specification. This page links to it to avoid maintaining competing copies.

The repository covers the backend boundary in sections 4–11. Authentication, ingestion, durable jobs and local speech inference are implemented. The [AI worker](AI.md) and journal projection are available with external calls gated. Real extraction accuracy remains unverified. Roadmap phase 1 quality and capacity gates remain open. See the [initial benchmark](TESTING.md#speech-benchmark). Product requirements and diagrams in the original describe the intended MVP. See [progress](PROGRESS.md) for what is running, [architecture](ARCHITECTURE.md) for the boundary and [testing](TESTING.md) for release gates. The initial environment targets Oracle ARM64, 1 OCPU and 6 GB. On-host processing speed, accuracy and cost assumptions still require measurement.
