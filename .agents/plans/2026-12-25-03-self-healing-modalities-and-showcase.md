# Plan: Self-Healing Cross-Model Context Translation, Full Dec 2026 Modality Parity, and Modality-as-Marketing Showcase

- **Date:** 2026-12-25
- **Branch:** `feat/self-healing-modalities-and-showcase`
- **Worktree:** `../local-router-worktrees/feat-self-healing-modalities-and-showcase`
- **Base:** `origin/main` (`68a2eec`, `v1.2.14`)

## Threat Model (Security-First Posture)

We are protecting (1) agentic session integrity and accuracy when Local Router transparently fails over between heterogeneous LLM providers mid-conversation, (2) customer privacy and zero-plaintext custody for API keys and local traces across all modalities (including audio, image, video, rerank, extraction, and `:tee`/ZDR private routing), and (3) publication hygiene so automated modality showcase artifacts never leak private prompts, secrets, emails, or personal endpoints. The worst realistic risks are: (a) silently corrupting tool-call IDs or dropping tool outputs when normalizing history across providers, (b) leaking a `local-router/private-tee` request to a non-TEE/non-ZDR cloud provider, (c) unbounded memory buffering in the pre-commit stream guard, or (d) incurring unexpected live spend or leaking private data in `scripts/modality-showcase.mjs`. Mitigations: deterministic bidirectional `tool_call_id` mapping with collision-free hashes; fail-closed `local-router/private-tee` eligibility (zero non-TEE/non-ZDR/non-local fallback); strict `64 KB` / `12s` pre-commit stream buffer ceiling; default `--mock` (\$0.00 spend) showcase mode with explicit `--live --max-budget-usd` gate, synthetic public-safe prompts only, `scrubSensitiveText()` sanitization, and full `opsec-gate` + `gitleaks` verification.

## Implementation Phases

### Phase 1 — Trace-Driven Self-Healing & Context Translation
1. **`src/context-translator.ts`:**
   - Per-target history & parameter normalization before upstream dispatch:
     - Remap `role: "developer"` → `role: "system"` for non-OpenAI upstreams.
     - Strip foreign `reasoning_content` / `reasoning` / `thinking` / `reasoning_details` and Anthropic `{type:"thinking"|"redacted_thinking"}` blocks on cross-provider switches.
     - Normalize `assistant` tool-call turns (`content: ""` → `null` where required), stringify structured array `role: "tool"` contents for string-only upstreams, heal orphaned `role: "tool"` results into explicit user context notes instead of triggering HTTP 400, and rewrite non-portable `tool_call_id` values deterministically with bidirectional response restoration.
     - Map `max_completion_tokens` → `max_tokens` on non-`max_completion_tokens` upstreams.
     - Deterministic recoverable schema-400 self-healing (`buildSelfHealedRetryBody`) for rejected optional fields (`parallel_tool_calls`, `prompt_cache_key`, `stream_options`, `store`, `metadata`, strict `json_schema` downgrade → `json_object`), executing at most 1 in-situ retry with `stage.autoHealedFields` trace attribution.
2. **Pre-Commit Stream Guard (`src/index.ts`):**
   - Upgrade `peekStreamForErrorFrame()` to `bufferStreamUntilCommit()` (capped at `64 KB` / `12s`): hold HTTP 200 commit until the first visible `content` or `tool_calls` delta (or cap reached); if upstream errors or ends with empty content/only reasoning before commit, fail over silently to the next fallback target with zero agent interruption.
3. **Live Trace Defect Fixes:**
   - Classify Xiaomi `"quota exhausted"` / `"type": "limitation"` and equivalent quota exhaustion phrases as `upstream_http_quota` (30m cooldown) in `src/usage-policy.ts` and `src/index.ts`.
   - Pre-exclude `:batch` models in `filterEligibleFallbackModels()` (`src/routing-capabilities.ts`) with reason `batch_only_model` on synchronous chat routes.
   - Cap inflated gateway `max_output_tokens` (`0.9 * ctx` / `out === ctx`) against authoritative `src/model-specs.json` ceilings and add `glm-latest` spec (1M ctx, 131K out, tools+vision+reasoning) so `openrouter-glm-latest-free` and `opencode-zen-glm-5.3-flash` report accurate `vision` and `131,072` output limits.
   - Surface unmapped catalog aliases (`unmapped_model_alias`) immediately in `GET /api/chain/recommendations` with closest live catalog suggestions.

### Phase 2 — Full Dec 24, 2026 Modality Parity & Encrypted Modality Trajectories
1. **New Modality Routes & Purpose Fallback Chains:**
   - `POST /v1/audio/speech` (TTS, binary audio output + `local-router/fallback-audio-tts`).
   - `POST /v1/audio/transcriptions` and `POST /v1/audio/translations` (STT, raw multipart pass-through or JSON `file_b64` + `local-router/fallback-audio-stt`).
   - `POST /v1/rerank` (RAG reranking, Cohere/Jina/vLLM/ZenMux format + `local-router/fallback-rerank`).
   - Modality fallback execution for `local-router/fallback-image` (`/v1/images`, `/v1/images/generations`, `/v1/images/edits`) and `local-router/fallback-video` (`/v1/videos`).
   - **`local-router/private-tee`** fail-closed privacy chat route: filters `fallback-models` strictly to verified `:tee` confidential enclave models, Wafer ZDR-eligible models (with `Wafer-ZDR: required` forced), or local backends (`ollama`, `llama-cpp`, `unsloth`).
   - **Encrypted `v4` Modality Trajectories:** Record `/v1/images`, `/v1/videos`, `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/rerank`, `/v1/extractions`, and `/v1/batches` into the machine-bound PQC-encrypted trajectory log (`routeKind: 'modality'`).
   - Extend `GET /api/model-endpoints` (`src/model-metadata.ts`) to detect and report `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/rerank`, and `:tee` confidential enclave coverage.

### Phase 3 — Modality-Testing-as-Marketing Showcase Engine
1. **`scripts/modality-showcase.mjs` (`npm run showcase:modalities`):**
   - Dual-purpose verification + marketing proof generator supporting `--mock` (default, \$0.00 spend, deterministic local mock upstreams) and `--live --max-budget-usd <cap>` (opt-in live synthetic verification).
   - Verifies all 10 pillars (Zero-Drop Failover + Context Translation, Vision, Embeddings, Rerank, Image, Video, Audio TTS+STT, Extraction, Private `:tee`/ZDR, Built-in FIPS 203 PQC Zero-Plaintext Custody).
   - Emits scrubbed, OpSec-clean `showcase-report.json`, vector `failover-waterfall.svg`, and `showcase.md`.

## Todo Checklist

- [x] Implement `src/context-translator.ts` and integrate into `proxyModelAttempt()` + `TrajectoryStage`
- [x] Upgrade `peekStreamForErrorFrame()` to bounded `bufferStreamUntilCommit()` + recoverable schema-400 self-heal
- [x] Fix Xiaomi quota classification, `:batch` sync pre-exclusion, `max_output_tokens` / `glm-latest` vision metadata, and unmapped-alias recommendations
- [x] Add `/v1/audio/speech`, `/v1/audio/transcriptions`, `/v1/audio/translations`, `/v1/rerank`, modality fallback chains, `local-router/private-tee`, and encrypted modality trajectory logging
- [x] Build `scripts/modality-showcase.mjs` (`npm run showcase:modalities`) with SVG waterfall + JSON scorecard + Markdown proof card
- [x] Add `tests/context-translator.test.mjs` and `tests/modality-routes-and-showcase.test.mjs`, wire into `package.json`
- [x] Run full build, desktop bundle, test suite, `opsec:check`, `check-english-only`, and `gitleaks`, then open PR #84
