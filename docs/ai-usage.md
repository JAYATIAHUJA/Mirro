# AI usage log

Mirro was built with AI coding assistants under human direction. This log records how.

## Tools

- **Factory Droid** (agentic coding assistant) for auditing the repository against the brief, implementing features, writing tests, running them locally and in CI, and drafting documentation.
- Runtime models are limited to open-weight releases: Qwen2.5 (Apache-2.0) through Ollama for the facilitator and Whisper tiny (MIT) through faster-whisper for voice. Without a model, the facilitator uses a deterministic rules engine; no hosted AI API is called.

## How it was used

1. **Audit.** The assistant read the brief and the codebase and wrote `docs/audit.md`, a gap list per scoring area.
2. **Implementation in small commits.** Each change (versions, Redis room bus, offline editing, export, templates, voice, critique, token links, demo seed, rules engine) landed as its own commit with tests.
3. **Verification.** Every claim in the README links to a test or benchmark that CI runs: PostgreSQL integration tests, a two-replica Redis test, a 2,000-object protocol benchmark, and a Chromium test with six signed-in browsers.
4. **Comparison.** Public submissions of the same brief were reviewed to find missing evaluator conveniences (token links, demo logins, offline AI fallback, screenshots).

## What was checked by hand

- Screenshots in `docs/screenshots/` were captured from a real Chromium session against a disposable stack (`node bench/screenshots.mjs`).
- Generated code was reviewed for authorization checks on every route and WebSocket message, and for prompt-injection handling in AI contexts (board text is passed as data and outputs are validated against strict contracts).

## Known limits of AI-assisted verification

- Live Qwen2.5 inference is covered by opt-in tests (`MIRRO_AI_LIVE_TEST=1`) that need a local Ollama; CI uses a mock inference server and the rules engine.
- Voice transcription was tested with a stub service, not a physical microphone.
