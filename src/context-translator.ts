/**
 * context-translator.ts — Deterministic, in-situ cross-model context translation
 * and recoverable schema-400 self-healing for multi-provider fallback routing.
 *
 * When an agentic harness (Claude Code, Codex, Hermes, Pi, Cursor, Cline) holds
 * a multi-turn conversation against `local-router/fallback-models` and switches
 * mid-session from Provider A to Provider B, subtle wire incompatibilities in
 * history or optional fields cause HTTP 400 interruptions:
 *   1. `role: "developer"` rejected by non-OpenAI upstreams (`zai`, `deepseek`,
 *      `nebius`, `xiaomi-mimo`, `wafer-serverless`, `modal`, etc.).
 *   2. Foreign `reasoning_content` / `reasoning` / `thinking` fields or
 *      Anthropic `{ type: "thinking", signature }` blocks echoed back in
 *      assistant history and rejected by a different provider.
 *   3. Non-portable `tool_call_id` values (`toolu_...`, `functions.x:0`, `|`,
 *      or > 40 chars) rejected by strict OpenAI-compatible / DeepSeek / Z.AI /
 *      Mistral / vLLM validators.
 *   4. Structured array `role: "tool"` contents or orphaned `role: "tool"`
 *      messages lacking a matching preceding `assistant.tool_calls` entry.
 *   5. `max_completion_tokens` sent to upstreams that only accept `max_tokens`.
 *   6. Optional request fields rejected by a strict upstream (`parallel_tool_calls`,
 *      `prompt_cache_key`, `stream_options`, `store`, `metadata`, `json_schema`).
 *
 * All transformations are pure, deterministic code (no LLM calls) and emit a
 * structured `ContextTranslationTrace` recorded on the v4 trajectory stage.
 */

import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';

export interface ContextTranslationTrace {
  remappedDeveloperRoles: number;
  strippedForeignReasoningMsgs: number;
  normalizedToolCallIds: number;
  normalizedAssistantToolNullContent: number;
  stringifiedToolResults: number;
  healedOrphanedToolResults: number;
  remappedMaxCompletionTokens: boolean;
  convertedAnthropicImageBlocks: number;
  autoHealedFields?: string[];
}

export interface ContextTranslationResult {
  body: any;
  /** Maps rewritten upstream tool_call_id -> original client tool_call_id. */
  toolCallIdReverseMap: Map<string, string>;
  trace: ContextTranslationTrace;
  changed: boolean;
}

/**
 * Providers that natively accept OpenAI's `role: "developer"` and
 * `max_completion_tokens`. All other OpenAI-compatible gateways/vLLM backends
 * receive `role: "system"` and `max_tokens` for zero-error portability.
 */
const NATIVE_OPENAI_SCHEMA_PROVIDERS = new Set([
  'openai',
  'github-copilot',
  'openrouter',
  'openrouter-presets',
  'cline',
  'kilo',
  'commandcode',
  'zenmux'
]);

/** Providers whose OpenAI-compat APIs reject or ignore `max_completion_tokens`. */
const PREFER_MAX_TOKENS_PROVIDERS = new Set([
  'zai',
  'deepseek',
  'moonshot',
  'wafer-serverless',
  'modal',
  'modal-proxy',
  'xiaomi-mimo',
  'ollama',
  'llama-cpp',
  'llama-local',
  'unsloth',
  'nebius',
  'nebius-us-north1',
  'nvidia-nim',
  'opencode-zen',
  'opencode-go',
  'nous-portal',
  'fastino',
  'antigravity'
]);

/** Portable tool_call_id pattern accepted across OpenAI, DeepSeek, Z.AI, vLLM, and Mistral. */
const PORTABLE_TOOL_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

function stablePortableToolId(originalId: string, usedIds: Set<string>): string {
  const hash = createHash('sha256').update(originalId).digest('hex');
  let candidate = `call_${hash.slice(0, 16)}`;
  let suffix = 0;
  while (usedIds.has(candidate)) {
    suffix += 1;
    candidate = `call_${hash.slice(0, 12)}_${suffix}`;
  }
  usedIds.add(candidate);
  return candidate;
}

function flattenContentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (content === null || content === undefined) return '';
  if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const part of content) {
      if (typeof part === 'string') {
        parts.push(part);
      } else if (part && typeof part === 'object') {
        const rec = part as Record<string, unknown>;
        if (typeof rec.text === 'string') parts.push(rec.text);
        else if (typeof rec.content === 'string') parts.push(rec.content);
        else {
          try { parts.push(JSON.stringify(rec)); } catch { /* ignore */ }
        }
      }
    }
    return parts.join('\n');
  }
  try {
    return JSON.stringify(content);
  } catch {
    return String(content);
  }
}

function hasAnyTranslationChange(t: ContextTranslationTrace): boolean {
  return (
    t.remappedDeveloperRoles > 0 ||
    t.strippedForeignReasoningMsgs > 0 ||
    t.normalizedToolCallIds > 0 ||
    t.normalizedAssistantToolNullContent > 0 ||
    t.stringifiedToolResults > 0 ||
    t.healedOrphanedToolResults > 0 ||
    t.remappedMaxCompletionTokens ||
    t.convertedAnthropicImageBlocks > 0 ||
    Boolean(t.autoHealedFields && t.autoHealedFields.length > 0)
  );
}

/**
 * Compact non-zero summary suitable for persisting on `TrajectoryStage`.
 * Returns `undefined` when no translation was needed so clean requests pay zero bytes.
 */
export function compactTranslationTrace(trace: ContextTranslationTrace): Partial<ContextTranslationTrace> | undefined {
  if (!hasAnyTranslationChange(trace)) return undefined;
  const out: Partial<ContextTranslationTrace> = {};
  if (trace.remappedDeveloperRoles > 0) out.remappedDeveloperRoles = trace.remappedDeveloperRoles;
  if (trace.strippedForeignReasoningMsgs > 0) out.strippedForeignReasoningMsgs = trace.strippedForeignReasoningMsgs;
  if (trace.normalizedToolCallIds > 0) out.normalizedToolCallIds = trace.normalizedToolCallIds;
  if (trace.normalizedAssistantToolNullContent > 0) out.normalizedAssistantToolNullContent = trace.normalizedAssistantToolNullContent;
  if (trace.stringifiedToolResults > 0) out.stringifiedToolResults = trace.stringifiedToolResults;
  if (trace.healedOrphanedToolResults > 0) out.healedOrphanedToolResults = trace.healedOrphanedToolResults;
  if (trace.remappedMaxCompletionTokens) out.remappedMaxCompletionTokens = true;
  if (trace.convertedAnthropicImageBlocks > 0) out.convertedAnthropicImageBlocks = trace.convertedAnthropicImageBlocks;
  if (trace.autoHealedFields && trace.autoHealedFields.length > 0) out.autoHealedFields = trace.autoHealedFields.slice();
  return out;
}

/**
 * Normalize request history & parameters for the specific target provider so
 * mid-session failover across heterogeneous models never triggers avoidable
 * HTTP 400 wire-format errors.
 */
export function translateContextForTarget(
  body: any,
  options: {
    providerName: string;
    modelName?: string;
    isFailover?: boolean;
  }
): ContextTranslationResult {
  const trace: ContextTranslationTrace = {
    remappedDeveloperRoles: 0,
    strippedForeignReasoningMsgs: 0,
    normalizedToolCallIds: 0,
    normalizedAssistantToolNullContent: 0,
    stringifiedToolResults: 0,
    healedOrphanedToolResults: 0,
    remappedMaxCompletionTokens: false,
    convertedAnthropicImageBlocks: 0
  };
  const forwardIdMap = new Map<string, string>();
  const reverseIdMap = new Map<string, string>();

  if (!body || typeof body !== 'object') {
    return { body, toolCallIdReverseMap: reverseIdMap, trace, changed: false };
  }

  const provider = String(options.providerName || '').trim().toLowerCase();
  const next: any = { ...body };

  // 1. Remap `max_completion_tokens` -> `max_tokens` for providers that do not speak OpenAI o-series naming.
  if (
    PREFER_MAX_TOKENS_PROVIDERS.has(provider) &&
    typeof next.max_completion_tokens === 'number' &&
    Number.isFinite(next.max_completion_tokens)
  ) {
    if (next.max_tokens === undefined) {
      next.max_tokens = next.max_completion_tokens;
    }
    delete next.max_completion_tokens;
    trace.remappedMaxCompletionTokens = true;
  }

  if (!Array.isArray(next.messages)) {
    return { body: next, toolCallIdReverseMap: reverseIdMap, trace, changed: hasAnyTranslationChange(trace) };
  }

  const modelLower = String(options.modelName || next.model || '').trim().toLowerCase();
  const isOpenAiNativeTarget = provider === 'openai'
    || (NATIVE_OPENAI_SCHEMA_PROVIDERS.has(provider) && /(?:^|\/|-)(?:gpt-|o1(?:[-/]|$)|o3(?:[-/]|$)|o4(?:[-/]|$)|codex)/.test(modelLower));
  const shouldRemapDeveloper = !isOpenAiNativeTarget;
  const usedToolIds = new Set<string>();
  const declaredToolCallIds = new Set<string>();

  // Pass 1: collect existing portable IDs so generated IDs can never collide.
  for (const rawMsg of next.messages) {
    if (!rawMsg || typeof rawMsg !== 'object') continue;
    if (Array.isArray(rawMsg.tool_calls)) {
      for (const tc of rawMsg.tool_calls) {
        if (tc && typeof tc.id === 'string' && PORTABLE_TOOL_ID_RE.test(tc.id)) {
          usedToolIds.add(tc.id);
        }
      }
    }
  }

  const mapToolId = (rawId: unknown): string | undefined => {
    if (typeof rawId !== 'string' || !rawId.trim()) return undefined;
    const trimmed = rawId.trim();
    if (PORTABLE_TOOL_ID_RE.test(trimmed)) return trimmed;
    const existing = forwardIdMap.get(trimmed);
    if (existing) return existing;
    const portable = stablePortableToolId(trimmed, usedToolIds);
    forwardIdMap.set(trimmed, portable);
    reverseIdMap.set(portable, trimmed);
    trace.normalizedToolCallIds += 1;
    return portable;
  };

  const translatedMessages: any[] = [];

  for (const rawMsg of next.messages) {
    if (!rawMsg || typeof rawMsg !== 'object') {
      translatedMessages.push(rawMsg);
      continue;
    }
    const msg: any = { ...rawMsg };

    // 2. Role normalization: `developer` -> `system` on non-OpenAI upstreams.
    if (msg.role === 'developer' && shouldRemapDeveloper) {
      msg.role = 'system';
      trace.remappedDeveloperRoles += 1;
    }

    // 3. Cross-provider reasoning hygiene in historical assistant turns.
    // Foreign `reasoning_content` / `reasoning` / `thinking` / `reasoning_details`
    // echoed from Model A break Model B's validator or pollute Model B's scratchpad.
    // On failover (or whenever an assistant message carries foreign Anthropic
    // thinking blocks), strip them cleanly while preserving visible text & tool_calls.
    if (msg.role === 'assistant') {
      let strippedHere = false;
      const stripReasoningFields = Boolean(options.isFailover) || (
        provider !== 'deepseek' && provider !== 'zai' && provider !== 'moonshot'
      );
      if (stripReasoningFields) {
        for (const rKey of ['reasoning_content', 'reasoning', 'thinking', 'reasoning_details']) {
          if (rKey in msg) {
            delete msg[rKey];
            strippedHere = true;
          }
        }
      }
      if (Array.isArray(msg.content)) {
        const filtered = msg.content.filter((part: any) => {
          if (part && typeof part === 'object' && (part.type === 'thinking' || part.type === 'redacted_thinking')) {
            strippedHere = true;
            return false;
          }
          return true;
        });
        if (filtered.length !== msg.content.length) {
          msg.content = filtered.length > 0 ? filtered : (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0 ? null : '');
        }
      }
      if (strippedHere) trace.strippedForeignReasoningMsgs += 1;

      // Normalize assistant tool_calls IDs + empty-string content alongside tool_calls.
      if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
        msg.tool_calls = msg.tool_calls.map((tc: any) => {
          if (!tc || typeof tc !== 'object') return tc;
          const mappedId = mapToolId(tc.id);
          if (mappedId) declaredToolCallIds.add(mappedId);
          return mappedId && mappedId !== tc.id ? { ...tc, id: mappedId } : tc;
        });
        if (msg.content === '') {
          msg.content = null;
          trace.normalizedAssistantToolNullContent += 1;
        }
      }
    }

    // 4. Normalize Anthropic-style image blocks `{ type: 'image', source: { type: 'base64', media_type, data } }`
    // to OpenAI `image_url` blocks so any OpenAI-compat multimodal model can read them.
    if (Array.isArray(msg.content)) {
      msg.content = msg.content.map((part: any) => {
        if (
          part &&
          typeof part === 'object' &&
          part.type === 'image' &&
          part.source &&
          typeof part.source === 'object'
        ) {
          if (part.source.type === 'base64' && typeof part.source.data === 'string') {
            const mediaType = typeof part.source.media_type === 'string' ? part.source.media_type : 'image/png';
            trace.convertedAnthropicImageBlocks += 1;
            return {
              type: 'image_url',
              image_url: { url: `data:${mediaType};base64,${part.source.data}` }
            };
          }
          if (part.source.type === 'url' && typeof part.source.url === 'string') {
            trace.convertedAnthropicImageBlocks += 1;
            return {
              type: 'image_url',
              image_url: { url: part.source.url }
            };
          }
        }
        return part;
      });
    }

    // 5. Tool result message normalization + orphan healing.
    if (msg.role === 'tool') {
      if (Array.isArray(msg.content) || (msg.content !== null && typeof msg.content === 'object')) {
        msg.content = flattenContentToText(msg.content);
        trace.stringifiedToolResults += 1;
      } else if (msg.content === undefined || msg.content === null) {
        msg.content = '';
        trace.stringifiedToolResults += 1;
      }

      const mappedId = mapToolId(msg.tool_call_id);
      if (mappedId && mappedId !== msg.tool_call_id) {
        msg.tool_call_id = mappedId;
      }

      // Orphaned tool result (no matching assistant.tool_calls earlier in history):
      // Strict providers reject this with HTTP 400 (`tool_call_id not found`).
      // Preserve the tool output as a labeled user context note so the agent keeps
      // its data without crashing the turn.
      if (!mappedId || !declaredToolCallIds.has(mappedId)) {
        const label = typeof msg.name === 'string' && msg.name.trim() ? msg.name.trim() : 'tool';
        const bodyText = typeof msg.content === 'string' ? msg.content : flattenContentToText(msg.content);
        translatedMessages.push({
          role: 'user',
          content: `[Previous ${label} output]: ${bodyText}`
        });
        trace.healedOrphanedToolResults += 1;
        continue;
      }
    }

    translatedMessages.push(msg);
  }

  next.messages = translatedMessages;
  return {
    body: next,
    toolCallIdReverseMap: reverseIdMap,
    trace,
    changed: hasAnyTranslationChange(trace)
  };
}

/**
 * Restore any rewritten portable tool_call_ids in a JSON completion response
 * back to the client's original IDs (no-op when map is empty).
 */
export function restoreToolCallIdsInText(text: string, reverseMap: Map<string, string>): string {
  if (!reverseMap || reverseMap.size === 0 || !text) return text;
  let out = text;
  for (const [portableId, originalId] of reverseMap.entries()) {
    if (out.includes(portableId)) {
      out = out.split(portableId).join(originalId);
    }
  }
  return out;
}

/** Pass-through transform restoring rewritten tool_call_ids on streamed SSE responses. */
export function createToolCallIdRestoreTransform(reverseMap: Map<string, string>): Transform | null {
  if (!reverseMap || reverseMap.size === 0) return null;
  let carry = '';
  const maxKeyLen = Math.max(...Array.from(reverseMap.keys(), (k) => k.length));
  return new Transform({
    transform(chunk: Buffer, _enc, callback) {
      const combined = carry + chunk.toString('utf8');
      if (combined.length <= maxKeyLen) {
        carry = combined;
        callback();
        return;
      }
      const splitAt = combined.length - maxKeyLen;
      const safe = combined.slice(0, splitAt);
      carry = combined.slice(splitAt);
      callback(null, Buffer.from(restoreToolCallIdsInText(safe, reverseMap), 'utf8'));
    },
    flush(callback) {
      if (carry) {
        callback(null, Buffer.from(restoreToolCallIdsInText(carry, reverseMap), 'utf8'));
        carry = '';
      } else {
        callback();
      }
    }
  });
}

/** Optional fields that are safe to strip/downgrade on an explicit schema-400 self-heal retry. */
const RECOVERABLE_OPTIONAL_FIELDS = [
  'parallel_tool_calls',
  'prompt_cache_key',
  'prompt_cache_retention',
  'stream_options',
  'store',
  'metadata',
  'service_tier',
  'prediction',
  'logprobs',
  'top_logprobs',
  'seed',
  'user',
  'logit_bias'
] as const;

/**
 * Deterministic in-situ self-healing for recoverable upstream HTTP 400 schema
 * rejections. Parses the upstream error body for specific rejected optional
 * fields or unsupported `json_schema` strictness, strips/adapts ONLY what was
 * rejected, and returns a retry body — or `null` if the 400 is not safely
 * recoverable (e.g., invalid model ID, auth failure, context too large).
 */
export function buildSelfHealedRetryBody(
  outboundBody: any,
  httpStatus: number,
  errorText: string
): { body: any; healedFields: string[] } | null {
  if ((httpStatus !== 400 && httpStatus !== 422) || !outboundBody || typeof outboundBody !== 'object') {
    return null;
  }
  const lower = String(errorText || '').toLowerCase();
  if (!lower) return null;

  // Never attempt schema self-heal on permanent model/auth/context errors.
  if (/not a valid model|model.*not found|invalid_model|context.*length|maximum context|too many tokens|unauthorized|invalid api key/.test(lower)) {
    return null;
  }

  const next: any = { ...outboundBody };
  const healedFields: string[] = [];

  // 1. Check explicitly mentioned optional fields in the error body.
  for (const field of RECOVERABLE_OPTIONAL_FIELDS) {
    if (field in next && lower.includes(field)) {
      delete next[field];
      healedFields.push(field);
    }
  }

  // 2. Downgrade `response_format: { type: "json_schema" }` -> `{ type: "json_object" }`
  // when upstream explicitly rejects `json_schema` / `strict` / `response_format`.
  if (
    next.response_format &&
    typeof next.response_format === 'object' &&
    next.response_format.type === 'json_schema' &&
    /json_schema|response_format|strict/.test(lower)
  ) {
    next.response_format = { type: 'json_object' };
    healedFields.push('response_format:json_schema->json_object');
  }

  // 3. Strip `strict: true` inside tool function definitions if upstream rejects `strict`.
  if (Array.isArray(next.tools) && /\bstrict\b/.test(lower)) {
    let strippedStrict = false;
    next.tools = next.tools.map((tool: any) => {
      if (tool?.function && typeof tool.function === 'object' && 'strict' in tool.function) {
        strippedStrict = true;
        const { strict, ...fnRest } = tool.function;
        return { ...tool, function: fnRest };
      }
      return tool;
    });
    if (strippedStrict) healedFields.push('tools[].function.strict');
  }

  // 4. Remap `max_completion_tokens` -> `max_tokens` if upstream explicitly complains about it.
  if ('max_completion_tokens' in next && lower.includes('max_completion_tokens')) {
    if (next.max_tokens === undefined) next.max_tokens = next.max_completion_tokens;
    delete next.max_completion_tokens;
    healedFields.push('max_completion_tokens->max_tokens');
  }

  // 5. DeepSeek thinking-mode `reasoning_content` requirement on multi-turn tool calls:
  // when a conversation fails over from another provider (so earlier assistant turns lack
  // `reasoning_content`), DeepSeek returns HTTP 400:
  //   "The `reasoning_content` in the thinking mode must be passed back to the API."
  // Backfill `reasoning_content: ""` on assistant messages lacking it so thinking mode
  // succeeds in-situ; if already populated, disable thinking for this failover turn.
  if (
    lower.includes('reasoning_content') &&
    /must be passed|required|missing|thinking mode/.test(lower)
  ) {
    let backfilled = false;
    if (Array.isArray(next.messages)) {
      next.messages = next.messages.map((m: any) => {
        if (m && typeof m === 'object' && m.role === 'assistant' && m.reasoning_content === undefined) {
          backfilled = true;
          return { ...m, reasoning_content: '' };
        }
        return m;
      });
    }
    if (backfilled) {
      healedFields.push('messages[assistant].reasoning_content');
    } else if (next.thinking && typeof next.thinking === 'object' && next.thinking.type !== 'disabled') {
      next.thinking = { type: 'disabled' };
      healedFields.push('thinking:disabled');
    }
  }

  if (healedFields.length === 0) return null;
  return { body: next, healedFields };
}
