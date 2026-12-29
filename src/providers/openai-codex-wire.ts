/**
 * OpenAI ChatGPT / Codex subscription backend wire translator.
 *
 * When OpenAI is authenticated via a ChatGPT / Codex OAuth session (Plus, Pro,
 * Business, Enterprise), inference requests MUST target
 *   POST https://chatgpt.com/backend-api/codex/responses
 * using OpenAI's Responses API SSE format with a strict field allowlist:
 *   - `instructions` (required non-empty string)
 *   - `input` (Responses input items)
 *   - `store: false`
 *   - `stream: true` (required by the Codex backend)
 *   - optional: `tools`, `tool_choice`, `parallel_tool_calls`, `reasoning`,
 *     `prompt_cache_key`, `text`
 *
 * Standard Chat Completions fields (`max_tokens`, `max_completion_tokens`,
 * `temperature`, `top_p`, `stream_options`, `metadata`, `messages`) are
 * rejected by the Codex backend with HTTP 400 `Unsupported parameter`.
 *
 * This module translates incoming OpenAI Chat Completions bodies into strict
 * Codex Responses bodies and converts the returned Responses SSE stream back
 * into standard OpenAI Chat Completions responses (both `stream: true` SSE
 * chunks and `stream: false` JSON) so every Local Router ingress wire
 * (`/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/api/chat`,
 * `/api/generate`, and `local-router/fallback-models` stages) works uniformly.
 */

const DEFAULT_CODEX_INSTRUCTIONS = 'You are a helpful assistant.';

const ALLOWED_REASONING_EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh']);

function extractTextParts(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return content == null ? '' : String(content);
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === 'string') {
      parts.push(item);
    } else if (item && typeof item === 'object') {
      const part = item as Record<string, unknown>;
      if (typeof part.text === 'string') parts.push(part.text);
      else if (typeof part.input_text === 'string') parts.push(part.input_text);
      else if (typeof part.content === 'string') parts.push(part.content);
    }
  }
  return parts.join('\n');
}

function convertUserContentToResponsesParts(content: unknown): Array<Record<string, unknown>> {
  if (typeof content === 'string') {
    return [{ type: 'input_text', text: content }];
  }
  if (!Array.isArray(content)) {
    const text = content == null ? '' : String(content);
    return [{ type: 'input_text', text }];
  }
  const parts: Array<Record<string, unknown>> = [];
  for (const raw of content) {
    if (typeof raw === 'string') {
      parts.push({ type: 'input_text', text: raw });
      continue;
    }
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    if (item.type === 'text' || item.type === 'input_text') {
      parts.push({ type: 'input_text', text: String(item.text ?? '') });
    } else if (item.type === 'image_url') {
      const imageUrl = typeof item.image_url === 'string'
        ? item.image_url
        : (item.image_url && typeof item.image_url === 'object'
          ? String((item.image_url as Record<string, unknown>).url || '')
          : '');
      if (imageUrl) {
        const entry: Record<string, unknown> = { type: 'input_image', image_url: imageUrl };
        const detail = item.image_url && typeof item.image_url === 'object'
          ? (item.image_url as Record<string, unknown>).detail
          : undefined;
        if (typeof detail === 'string' && detail) entry.detail = detail;
        parts.push(entry);
      }
    } else if (item.type === 'input_image' && typeof item.image_url === 'string' && item.image_url) {
      parts.push({ type: 'input_image', image_url: item.image_url });
    } else if (item.type === 'image' && item.source && typeof item.source === 'object') {
      // Anthropic base64 image block translated into data URL.
      const src = item.source as Record<string, unknown>;
      if (src.type === 'base64' && typeof src.data === 'string' && src.data) {
        const mediaType = typeof src.media_type === 'string' && src.media_type ? src.media_type : 'image/png';
        parts.push({ type: 'input_image', image_url: `data:${mediaType};base64,${src.data}` });
      } else if (src.type === 'url' && typeof src.url === 'string' && src.url) {
        parts.push({ type: 'input_image', image_url: src.url });
      }
    }
  }
  if (parts.length === 0) {
    parts.push({ type: 'input_text', text: '' });
  }
  return parts;
}

function convertToolsForResponses(tools: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(tools) || tools.length === 0) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const raw of tools) {
    if (!raw || typeof raw !== 'object') continue;
    const tool = raw as Record<string, unknown>;
    if (tool.type === 'function' && tool.function && typeof tool.function === 'object') {
      const fn = tool.function as Record<string, unknown>;
      if (typeof fn.name !== 'string' || !fn.name.trim()) continue;
      const converted: Record<string, unknown> = {
        type: 'function',
        name: fn.name.trim()
      };
      if (typeof fn.description === 'string' && fn.description) {
        converted.description = fn.description;
      }
      if (fn.parameters && typeof fn.parameters === 'object') {
        converted.parameters = fn.parameters;
      }
      if (typeof fn.strict === 'boolean') {
        converted.strict = fn.strict;
      }
      out.push(converted);
    } else if (tool.type === 'function' && typeof tool.name === 'string' && tool.name.trim()) {
      out.push({
        type: 'function',
        name: tool.name.trim(),
        ...(typeof tool.description === 'string' ? { description: tool.description } : {}),
        ...(tool.parameters && typeof tool.parameters === 'object' ? { parameters: tool.parameters } : {}),
        ...(typeof tool.strict === 'boolean' ? { strict: tool.strict } : {})
      });
    }
  }
  return out;
}

function convertToolChoiceForResponses(toolChoice: unknown): unknown {
  if (toolChoice === 'auto' || toolChoice === 'none' || toolChoice === 'required') {
    return toolChoice;
  }
  if (toolChoice && typeof toolChoice === 'object') {
    const tc = toolChoice as Record<string, unknown>;
    if (tc.type === 'function') {
      const fnName = typeof tc.name === 'string'
        ? tc.name
        : (tc.function && typeof tc.function === 'object'
          ? String((tc.function as Record<string, unknown>).name || '')
          : '');
      if (fnName) return { type: 'function', name: fnName };
    }
  }
  return undefined;
}

function convertResponseFormatToText(responseFormat: unknown): Record<string, unknown> | undefined {
  if (!responseFormat || typeof responseFormat !== 'object') return undefined;
  const rf = responseFormat as Record<string, unknown>;
  if (rf.type === 'json_object') {
    return { format: { type: 'json_object' } };
  }
  if (rf.type === 'json_schema' && rf.json_schema && typeof rf.json_schema === 'object') {
    const js = rf.json_schema as Record<string, unknown>;
    if (typeof js.name === 'string' && js.name && js.schema && typeof js.schema === 'object') {
      return {
        format: {
          type: 'json_schema',
          name: js.name,
          schema: js.schema,
          ...(typeof js.strict === 'boolean' ? { strict: js.strict } : {})
        }
      };
    }
  }
  return undefined;
}

function normalizeCodexEffort(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === 'none' || lower === 'off' || lower === 'disabled') return null;
  if (lower === 'max') return 'xhigh';
  return ALLOWED_REASONING_EFFORTS.has(lower) ? lower : 'medium';
}

/**
 * Translate a sanitized OpenAI Chat Completions body into a strict allowlist
 * request body accepted by `https://chatgpt.com/backend-api/codex/responses`.
 */
export function chatBodyToCodexResponsesBody(body: Record<string, any>): Record<string, any> {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const instructionParts: string[] = [];
  const input: Array<Record<string, unknown>> = [];

  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== 'object') continue;
    const role = String(msg.role || '').toLowerCase();

    if (role === 'system' || role === 'developer') {
      const text = extractTextParts(msg.content).trim();
      if (text) instructionParts.push(text);
      continue;
    }

    if (role === 'user') {
      input.push({
        type: 'message',
        role: 'user',
        content: convertUserContentToResponsesParts(msg.content)
      });
      continue;
    }

    if (role === 'assistant') {
      const text = extractTextParts(msg.content);
      if (text) {
        input.push({
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text }]
        });
      }
      if (Array.isArray(msg.tool_calls)) {
        for (let t = 0; t < msg.tool_calls.length; t += 1) {
          const tc = msg.tool_calls[t];
          if (!tc || typeof tc !== 'object') continue;
          const callId = String(tc.id || `call_${i}_${t}`);
          const fn = tc.function && typeof tc.function === 'object' ? tc.function : {};
          const name = String(fn.name || tc.name || '').trim();
          if (!name) continue;
          const args = typeof fn.arguments === 'string'
            ? fn.arguments
            : JSON.stringify(fn.arguments ?? {});
          input.push({
            type: 'function_call',
            call_id: callId,
            name,
            arguments: args
          });
        }
      }
      continue;
    }

    if (role === 'tool') {
      const callId = String(msg.tool_call_id || msg.call_id || `call_${i}`);
      const output = typeof msg.content === 'string'
        ? msg.content
        : JSON.stringify(msg.content ?? '');
      input.push({
        type: 'function_call_output',
        call_id: callId,
        output
      });
    }
  }

  // Codex backend requires a non-empty `input` array.
  if (input.length === 0) {
    input.push({
      type: 'message',
      role: 'user',
      content: [{ type: 'input_text', text: '' }]
    });
  }

  const instructions = instructionParts.length > 0
    ? instructionParts.join('\n\n')
    : DEFAULT_CODEX_INSTRUCTIONS;

  const out: Record<string, any> = {
    model: String(body?.model || ''),
    instructions,
    input,
    store: false,
    stream: true
  };

  const tools = convertToolsForResponses(body?.tools);
  if (tools.length > 0) {
    out.tools = tools;
    const toolChoice = convertToolChoiceForResponses(body?.tool_choice);
    if (toolChoice !== undefined) out.tool_choice = toolChoice;
    if (typeof body?.parallel_tool_calls === 'boolean') {
      out.parallel_tool_calls = body.parallel_tool_calls;
    }
  }

  const rawEffort = body?.reasoning_effort ?? body?.reasoning?.effort;
  const effort = normalizeCodexEffort(rawEffort);
  if (effort) {
    out.reasoning = { effort, summary: 'auto' };
  }

  if (typeof body?.prompt_cache_key === 'string' && body.prompt_cache_key.trim()) {
    out.prompt_cache_key = body.prompt_cache_key.trim();
  }

  const textFormat = convertResponseFormatToText(body?.response_format);
  if (textFormat) {
    out.text = textFormat;
  }

  return out;
}

type ToolCallAccum = {
  index: number;
  id: string;
  name: string;
  arguments: string;
};

type ParsedUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  prompt_tokens_details?: { cached_tokens: number };
  completion_tokens_details?: { reasoning_tokens: number };
};

function parseResponsesUsage(raw: any): ParsedUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const inputTokens = Number(raw.input_tokens ?? raw.prompt_tokens) || 0;
  const outputTokens = Number(raw.output_tokens ?? raw.completion_tokens) || 0;
  const totalTokens = Number(raw.total_tokens) || (inputTokens + outputTokens);
  const cachedTokens = Number(raw.input_tokens_details?.cached_tokens ?? raw.prompt_tokens_details?.cached_tokens) || 0;
  const reasoningTokens = Number(raw.output_tokens_details?.reasoning_tokens ?? raw.completion_tokens_details?.reasoning_tokens) || 0;
  return {
    prompt_tokens: inputTokens,
    completion_tokens: outputTokens,
    total_tokens: totalTokens,
    ...(cachedTokens > 0 ? { prompt_tokens_details: { cached_tokens: cachedTokens } } : {}),
    ...(reasoningTokens > 0 ? { completion_tokens_details: { reasoning_tokens: reasoningTokens } } : {})
  };
}

function parseSseDataBlocks(
  buffer: string,
  flush: boolean
): { events: Array<{ eventName: string; data: any }>; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const rawBlocks = normalized.split('\n\n');
  const rest = flush ? '' : (rawBlocks.pop() || '');
  const events: Array<{ eventName: string; data: any }> = [];

  for (const block of rawBlocks) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    let eventName = '';
    const dataLines: string[] = [];
    for (const line of trimmed.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    const rawData = dataLines.join('\n').trim();
    if (!rawData || rawData === '[DONE]') continue;
    try {
      const parsed = JSON.parse(rawData);
      events.push({
        eventName: eventName || String(parsed?.type || ''),
        data: parsed
      });
    } catch {
      // Skip malformed SSE JSON frames.
    }
  }

  return { events, rest };
}

function extractFailureMessage(data: any): { message: string; code?: string } {
  const err = data?.response?.error || data?.error || data;
  const message = typeof err?.message === 'string' && err.message.trim()
    ? err.message.trim()
    : (typeof data?.detail === 'string' && data.detail.trim()
      ? data.detail.trim()
      : 'OpenAI Codex upstream stream failed.');
  const code = typeof err?.code === 'string' ? err.code : undefined;
  return { message, code };
}

/**
 * Convert an SSE `Response` returned by `chatgpt.com/backend-api/codex/responses`
 * into a standard OpenAI Chat Completions `Response` (`text/event-stream` when
 * `stream: true`, `application/json` when `stream: false`).
 */
export async function codexResponsesStreamToChatResponse(
  upstreamResponse: globalThis.Response,
  opts: { stream: boolean; model: string }
): Promise<globalThis.Response> {
  const created = Math.floor(Date.now() / 1000);
  const fallbackId = `chatcmpl-codex-${Date.now()}`;

  if (!opts.stream) {
    const rawText = await upstreamResponse.text();
    const { events } = parseSseDataBlocks(rawText, true);

    let completionId = fallbackId;
    let resolvedModel = opts.model;
    let text = '';
    let reasoning = '';
    let finishReason: string = 'stop';
    let usage: ParsedUsage | undefined;
    let failedError: { message: string; code?: string } | null = null;
    const toolCallsByItemId = new Map<string, ToolCallAccum>();
    let nextToolIndex = 0;

    for (const { eventName, data } of events) {
      const type = eventName || String(data?.type || '');
      if (type === 'response.created' || type === 'response.in_progress') {
        if (data?.response?.id) completionId = String(data.response.id);
        if (data?.response?.model) resolvedModel = String(data.response.model);
      } else if (type === 'response.output_text.delta') {
        if (typeof data?.delta === 'string') text += data.delta;
      } else if (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') {
        if (typeof data?.delta === 'string') reasoning += data.delta;
      } else if (type === 'response.output_item.added' && data?.item?.type === 'function_call') {
        const item = data.item;
        const key = String(item.id || item.call_id || `fc_${nextToolIndex}`);
        if (!toolCallsByItemId.has(key)) {
          toolCallsByItemId.set(key, {
            index: nextToolIndex++,
            id: String(item.call_id || item.id || `call_${nextToolIndex}`),
            name: String(item.name || ''),
            arguments: typeof item.arguments === 'string' ? item.arguments : ''
          });
        }
      } else if (type === 'response.function_call_arguments.delta') {
        const key = String(data?.item_id || '');
        const entry = toolCallsByItemId.get(key);
        if (entry && typeof data?.delta === 'string') {
          entry.arguments += data.delta;
        }
      } else if (type === 'response.function_call_arguments.done') {
        const key = String(data?.item_id || '');
        const entry = toolCallsByItemId.get(key);
        if (entry && typeof data?.arguments === 'string') {
          entry.arguments = data.arguments;
        }
      } else if (type === 'response.output_item.done' && data?.item) {
        const item = data.item;
        if (item.type === 'function_call') {
          const key = String(item.id || item.call_id || '');
          const existing = toolCallsByItemId.get(key);
          if (existing) {
            if (typeof item.name === 'string' && item.name) existing.name = item.name;
            if (typeof item.call_id === 'string' && item.call_id) existing.id = item.call_id;
            if (typeof item.arguments === 'string' && item.arguments) existing.arguments = item.arguments;
          } else {
            toolCallsByItemId.set(key || `fc_${nextToolIndex}`, {
              index: nextToolIndex++,
              id: String(item.call_id || item.id || `call_${nextToolIndex}`),
              name: String(item.name || ''),
              arguments: typeof item.arguments === 'string' ? item.arguments : ''
            });
          }
        } else if (item.type === 'message' && !text && Array.isArray(item.content)) {
          for (const part of item.content) {
            if (part && typeof part.text === 'string') text += part.text;
          }
        }
      } else if (type === 'response.completed' || type === 'response.incomplete') {
        const resp = data?.response || {};
        if (resp.id) completionId = String(resp.id);
        if (resp.model) resolvedModel = String(resp.model);
        const parsedUsage = parseResponsesUsage(resp.usage);
        if (parsedUsage) usage = parsedUsage;
        if (type === 'response.incomplete' || resp.status === 'incomplete') {
          finishReason = 'length';
        }
        // Recover content/tool_calls from terminal response if deltas were absent.
        if (Array.isArray(resp.output)) {
          for (const item of resp.output) {
            if (item?.type === 'message' && !text && Array.isArray(item.content)) {
              for (const part of item.content) {
                if (typeof part?.text === 'string') text += part.text;
              }
            } else if (item?.type === 'function_call') {
              const key = String(item.id || item.call_id || '');
              if (key && !toolCallsByItemId.has(key)) {
                toolCallsByItemId.set(key, {
                  index: nextToolIndex++,
                  id: String(item.call_id || item.id || `call_${nextToolIndex}`),
                  name: String(item.name || ''),
                  arguments: typeof item.arguments === 'string' ? item.arguments : ''
                });
              }
            }
          }
        }
      } else if (type === 'response.failed' || type === 'error') {
        failedError = extractFailureMessage(data);
      }
    }

    if (failedError) {
      return new globalThis.Response(
        JSON.stringify({
          error: {
            message: failedError.message,
            type: 'upstream_error',
            ...(failedError.code ? { code: failedError.code } : {})
          }
        }),
        { status: 502, headers: { 'content-type': 'application/json' } }
      );
    }

    const toolCalls = [...toolCallsByItemId.values()]
      .sort((a, b) => a.index - b.index)
      .map((tc) => ({
        id: tc.id,
        type: 'function',
        function: { name: tc.name, arguments: tc.arguments }
      }));

    if (toolCalls.length > 0 && finishReason === 'stop') {
      finishReason = 'tool_calls';
    }

    const message: Record<string, any> = {
      role: 'assistant',
      content: toolCalls.length > 0 && !text ? null : text
    };
    if (reasoning) message.reasoning_content = reasoning;
    if (toolCalls.length > 0) message.tool_calls = toolCalls;

    const payload: Record<string, any> = {
      id: completionId,
      object: 'chat.completion',
      created,
      model: resolvedModel,
      choices: [
        {
          index: 0,
          message,
          finish_reason: finishReason
        }
      ],
      ...(usage ? { usage } : {})
    };

    return new globalThis.Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // Streaming path: incrementally translate Codex Responses SSE events into
  // OpenAI `chat.completion.chunk` SSE frames.
  const reader = upstreamResponse.body?.getReader();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  const readable = new ReadableStream<Uint8Array>({
    async start(controller) {
      let buffer = '';
      let completionId = fallbackId;
      let resolvedModel = opts.model;
      let sentRole = false;
      let sawToolCall = false;
      let finishEmitted = false;
      const toolCallsByItemId = new Map<string, ToolCallAccum>();
      let nextToolIndex = 0;

      const emitChunk = (chunkObj: Record<string, any>) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunkObj)}\n\n`));
      };

      const ensureRole = () => {
        if (sentRole) return;
        sentRole = true;
        emitChunk({
          id: completionId,
          object: 'chat.completion.chunk',
          created,
          model: resolvedModel,
          choices: [{ index: 0, delta: { role: 'assistant' }, finish_reason: null }]
        });
      };

      const handleEvent = (eventName: string, data: any) => {
        const type = eventName || String(data?.type || '');
        if (type === 'response.created' || type === 'response.in_progress') {
          if (data?.response?.id) completionId = String(data.response.id);
          if (data?.response?.model) resolvedModel = String(data.response.model);
          return;
        }
        if (type === 'response.output_text.delta' && typeof data?.delta === 'string' && data.delta.length > 0) {
          ensureRole();
          emitChunk({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: resolvedModel,
            choices: [{ index: 0, delta: { content: data.delta }, finish_reason: null }]
          });
          return;
        }
        if (
          (type === 'response.reasoning_summary_text.delta' || type === 'response.reasoning_text.delta') &&
          typeof data?.delta === 'string' &&
          data.delta.length > 0
        ) {
          ensureRole();
          emitChunk({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: resolvedModel,
            choices: [{ index: 0, delta: { reasoning_content: data.delta }, finish_reason: null }]
          });
          return;
        }
        if (type === 'response.output_item.added' && data?.item?.type === 'function_call') {
          const item = data.item;
          const key = String(item.id || item.call_id || `fc_${nextToolIndex}`);
          if (!toolCallsByItemId.has(key)) {
            const entry: ToolCallAccum = {
              index: nextToolIndex++,
              id: String(item.call_id || item.id || `call_${nextToolIndex}`),
              name: String(item.name || ''),
              arguments: ''
            };
            toolCallsByItemId.set(key, entry);
            sawToolCall = true;
            ensureRole();
            emitChunk({
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model: resolvedModel,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: entry.index,
                        id: entry.id,
                        type: 'function',
                        function: { name: entry.name, arguments: '' }
                      }
                    ]
                  },
                  finish_reason: null
                }
              ]
            });
          }
          return;
        }
        if (type === 'response.function_call_arguments.delta' && typeof data?.delta === 'string' && data.delta.length > 0) {
          const key = String(data?.item_id || '');
          const entry = toolCallsByItemId.get(key);
          if (entry) {
            entry.arguments += data.delta;
            emitChunk({
              id: completionId,
              object: 'chat.completion.chunk',
              created,
              model: resolvedModel,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: entry.index,
                        function: { arguments: data.delta }
                      }
                    ]
                  },
                  finish_reason: null
                }
              ]
            });
          }
          return;
        }
        if (type === 'response.completed' || type === 'response.incomplete') {
          const resp = data?.response || {};
          if (resp.id) completionId = String(resp.id);
          if (resp.model) resolvedModel = String(resp.model);
          const usage = parseResponsesUsage(resp.usage);
          const finishReason = (type === 'response.incomplete' || resp.status === 'incomplete')
            ? 'length'
            : (sawToolCall ? 'tool_calls' : 'stop');
          finishEmitted = true;
          emitChunk({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: resolvedModel,
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
            ...(usage ? { usage } : {})
          });
          return;
        }
        if (type === 'response.failed' || type === 'error') {
          const err = extractFailureMessage(data);
          finishEmitted = true;
          emitChunk({
            error: {
              message: err.message,
              type: 'upstream_error',
              ...(err.code ? { code: err.code } : {})
            }
          });
        }
      };

      try {
        if (reader) {
          // eslint-disable-next-line no-constant-condition
          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const { events, rest } = parseSseDataBlocks(buffer, false);
            buffer = rest;
            for (const ev of events) handleEvent(ev.eventName, ev.data);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          const { events } = parseSseDataBlocks(buffer, true);
          for (const ev of events) handleEvent(ev.eventName, ev.data);
        }
        if (!finishEmitted) {
          emitChunk({
            id: completionId,
            object: 'chat.completion.chunk',
            created,
            model: resolvedModel,
            choices: [{ index: 0, delta: {}, finish_reason: sawToolCall ? 'tool_calls' : 'stop' }]
          });
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (err) {
        controller.error(err);
      } finally {
        try {
          reader?.releaseLock();
        } catch {
          /* ignore */
        }
      }
    }
  });

  return new globalThis.Response(readable, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' }
  });
}
