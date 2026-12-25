# 005 · Local CPU transcription

Accepted for phase 1. Benchmark self-hosted multilingual Faster Whisper with CTranslate2 on Linux ARM64. Try Tiny then Base with INT8 if available. Pin tested wheels, FFmpeg and model revision after verifying compatibility. Stage weights offline. Keep one model loaded, one thread initially and one active claim. No GPU, hosted speech API or runtime downloads.

Measure Hindi, English and mixed-language quality, timestamps, silence behavior and real-time factor under API load. Compute and storage use VM resources. There is no per-minute provider call. An unsupported wheel or poor throughput blocks rollout until evaluated. The Phase 3 queue process has no inference dependencies. Phase 4 supplies the speech adapter.
