import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { Transform } from 'stream';
import { machineConfigDir } from './config-paths';
import { getProviderPricingEntry } from './provider-pricing';
import {
  decryptTraceEnvelope,
  encryptTraceEnvelope,
  isEncryptedTraceEnvelope,
  pruneTraceKeyring,
  scrubSensitiveText
} from './trace-crypto';
import { normalizeFinishReason, type NormalizedFinishReason } from './trajectories';

export interface ToolCallSummary {
  name: string;
  arguments: string;
}

export interface ExpertLog {
  id: string;
  timestamp: string;
  clientName: string;
  requestModel: string;
  presentedModel: string;
  selectedModel: string;
  provider: string;
  routeKind: 'router' | 'fallback' | 'direct';
  routerId: string;
  stream: boolean;
  status: number;
  durationMs: number;
  ttftMs?: number;
  finishReason?: NormalizedFinishReason | null;
  modalities: string[];
  isMultimodal: boolean;
  toolCallsRequested: number;
  toolCalls: ToolCallSummary[];
  thinking: string;
  content: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  cacheWriteTokens: number;
  costPrompt: number;
  costCompletion: number;
  costCached: number;
  costTotal: number;
  costWithoutCaching: number;
  savingsDollars: number;
  errorType?: string;
  errorMessage?: string;
  systemPromptMatch?: boolean;
  prefixMatchChars?: number;
  prefixMatchTokens?: number;
  cacheMissReason?: string;
  dynamicPatternsDetected?: string[];
}

export interface LogAnalysis {
  totalRequests: number;
  totalTokens: {
    prompt: number;
    completion: number;
    cached: number;
    total: number;
  };
  totalCostDollars: number;
  totalSavingsDollars: number;
  cachingSavingsPercent: number;
  modalitiesCount: Record<string, number>;
  modelUsage: Record<string, number>;
  providerUsage: Record<string, number>;
  errorCount: Record<string, number>;
  cacheMissReasons: Record<string, number>;
  averageLatencyMs: number;
  modalitiesVerification: Record<string, {
    success: number;
    failure: number;
    avgCachedTokens: number;
  }>;
}

let lastSystemPrompt = '';
let lastFullPrompt = '';

function getLongestCommonPrefixLength(a: string, b: string): number {
  const minLength = Math.min(a.length, b.length);
  let i = 0;
  while (i < minLength && a[i] === b[i]) {
    i++;
  }
  return i;
}

function scanDynamicPatterns(text: string): string[] {
  const patterns: Record<string, RegExp> = {
    uuid: /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    iso_timestamp: /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/gi,
    date_slash: /\d{4}\/\d{2}\/\d{2}/gi,
    git_hash: /\b[0-9a-f]{40}\b/gi,
    temp_file: /tmp\/[a-zA-Z0-9_\-.]+/gi
  };
  const result: string[] = [];
  for (const [name, regex] of Object.entries(patterns)) {
    if (regex.test(text)) {
      result.push(name);
    }
  }
  return result;
}

const MAX_LOGS_ENTRIES = 1000;
const COMPACT_LOGS_ABOVE = 1100;

function expertLogsDir(): string {
  return machineConfigDir();
}

function encryptedLogsFilePath(): string {
  return path.join(expertLogsDir(), 'expert-logs.pqc.jsonl');
}

function legacyPlaintextLogsFilePath(): string {
  return path.join(expertLogsDir(), 'expert-logs.json');
}

let expertLogs: ExpertLog[] = [];
let diskLineCount = 0;
let diskCountDir = '';

function ensureConfigDir(): void {
  const dir = expertLogsDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

/**
 * Strip duplicate prompt/response/thinking/tool-call bodies before persisting
 * expert logs to disk. Full payloads already live compressed and PQC-encrypted
 * inside the trajectory store (`spill/<sha>.pqc`), so duplicating them in
 * `expert-logs` wastes disk and causes multi-megabyte rewrites.
 */
export function redactExpertLog(log: ExpertLog): ExpertLog {
  return {
    ...log,
    content: '',
    thinking: '',
    toolCalls: [],
    ...(log.errorMessage ? { errorMessage: scrubSensitiveText(log.errorMessage, 240) } : {})
  };
}

function appendEncryptedExpertLogLine(log: ExpertLog): void {
  try {
    ensureConfigDir();
    const dir = expertLogsDir();
    const persisted = redactExpertLog(log);
    const envelope = encryptTraceEnvelope({
      storeDir: dir,
      kind: 'expert-log',
      id: persisted.id,
      plaintext: JSON.stringify(persisted)
    });
    fs.appendFileSync(encryptedLogsFilePath(), JSON.stringify(envelope) + '\n', { encoding: 'utf8', mode: 0o600 });
    if (diskCountDir !== dir) {
      diskCountDir = dir;
      diskLineCount = expertLogs.length;
    } else {
      diskLineCount += 1;
    }
    if (diskLineCount > COMPACT_LOGS_ABOVE) {
      saveExpertLogs();
    }
  } catch (error) {
    console.error('Failed to append expert log:', error);
  }
}

function migrateLegacyExpertLogsIfNeeded(): void {
  const legacyPath = legacyPlaintextLogsFilePath();
  if (!fs.existsSync(legacyPath)) return;
  try {
    const raw = fs.readFileSync(legacyPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const legacyEntries = parsed
        .filter((item): item is ExpertLog => Boolean(item && typeof item === 'object' && typeof (item as Record<string, unknown>).id === 'string'))
        .slice(0, MAX_LOGS_ENTRIES)
        .map(redactExpertLog);

      if (process.env.LOCAL_ROUTER_TRACE_LEGACY_ACTION !== 'purge' && legacyEntries.length > 0) {
        const dir = expertLogsDir();
        ensureConfigDir();
        const existing = readEncryptedExpertLogsFromDisk();
        const merged = [...existing, ...legacyEntries].slice(0, MAX_LOGS_ENTRIES);
        writeEncryptedExpertLogsFile(dir, merged);
        // Verify encrypted file decrypts cleanly before deleting plaintext copy.
        const verified = readEncryptedExpertLogsFromDisk();
        if (verified.length >= merged.length) {
          fs.unlinkSync(legacyPath);
        }
      } else {
        fs.unlinkSync(legacyPath);
      }
    }
  } catch (error) {
    console.error('Failed to migrate legacy expert-logs.json:', error);
  }
}

function readEncryptedExpertLogsFromDisk(): ExpertLog[] {
  const dir = expertLogsDir();
  const encPath = encryptedLogsFilePath();
  if (!fs.existsSync(encPath)) return [];
  const raw = fs.readFileSync(encPath, 'utf8');
  const loaded: ExpertLog[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (isEncryptedTraceEnvelope(parsed)) {
        const plain = decryptTraceEnvelope({
          storeDir: dir,
          envelope: parsed,
          expectedKind: 'expert-log'
        });
        const decoded = JSON.parse(plain);
        if (decoded && typeof decoded === 'object' && typeof decoded.id === 'string') {
          loaded.push(decoded as ExpertLog);
        }
      }
    } catch (err) {
      console.warn('[expert-logs] encrypted frame failed closed:', err instanceof Error ? err.message : String(err));
    }
  }
  // File is append-only oldest->newest; return newest-first to match getExpertLogs().
  return loaded.reverse().slice(0, MAX_LOGS_ENTRIES);
}

function writeEncryptedExpertLogsFile(dir: string, logsNewestFirst: ExpertLog[]): void {
  ensureConfigDir();
  const encPath = path.join(dir, 'expert-logs.pqc.jsonl');
  const tmpPath = `${encPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  // Store oldest->newest so subsequent appends preserve chronological order.
  const ordered = logsNewestFirst.slice(0, MAX_LOGS_ENTRIES).reverse();
  const referencedKeyIds = new Set<string>();
  const lines = ordered.map((entry) => {
    const persisted = redactExpertLog(entry);
    const envelope = encryptTraceEnvelope({
      storeDir: dir,
      kind: 'expert-log',
      id: persisted.id,
      plaintext: JSON.stringify(persisted)
    });
    referencedKeyIds.add(envelope.keyId);
    return JSON.stringify(envelope);
  });
  fs.writeFileSync(tmpPath, lines.length > 0 ? lines.join('\n') + '\n' : '', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, encPath);
  diskCountDir = dir;
  diskLineCount = ordered.length;
  pruneTraceKeyring(dir, 'expert-log', referencedKeyIds);
}

export function loadExpertLogs(): void {
  try {
    ensureConfigDir();
    migrateLegacyExpertLogsIfNeeded();
    expertLogs = readEncryptedExpertLogsFromDisk();
    diskCountDir = expertLogsDir();
    diskLineCount = expertLogs.length;
  } catch (error) {
    console.error('Failed to load expert logs:', error);
  }
}

export function saveExpertLogs(): void {
  try {
    writeEncryptedExpertLogsFile(expertLogsDir(), expertLogs);
  } catch (error) {
    console.error('Failed to save expert logs:', error);
  }
}

export function getExpertLogs(): ExpertLog[] {
  return expertLogs;
}

export function exportExpertLogs(options: { mode?: 'redacted' | 'full' } = {}): ExpertLog[] {
  const mode = options.mode === 'full' ? 'full' : 'redacted';
  return mode === 'full' ? expertLogs.slice() : expertLogs.map(redactExpertLog);
}

export function clearExpertLogs(): void {
  expertLogs = [];
  diskLineCount = 0;
  try {
    const encPath = encryptedLogsFilePath();
    if (fs.existsSync(encPath)) fs.unlinkSync(encPath);
    const legacyPath = legacyPlaintextLogsFilePath();
    if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath);
  } catch (error) {
    console.error('Failed to delete expert logs file:', error);
  }
}

export function importExpertLogs(logs: unknown): { success: boolean; count: number; error?: string } {
  if (!Array.isArray(logs)) {
    return { success: false, count: 0, error: 'Logs payload must be an array.' };
  }

  const validLogs: ExpertLog[] = [];
  for (const item of logs) {
    if (item && typeof item === 'object' && 'id' in item && 'timestamp' in item) {
      validLogs.push(item as ExpertLog);
    }
  }

  expertLogs = [...validLogs, ...expertLogs].slice(0, MAX_LOGS_ENTRIES);
  saveExpertLogs();
  return { success: true, count: validLogs.length };
}

export function detectModalities(body: unknown): string[] {
  const result = new Set<string>();
  if (!body || typeof body !== 'object') {
    return ['text'];
  }

  const record = body as Record<string, unknown>;
  const messages = record.messages;

  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (msg && typeof msg === 'object') {
        const content = (msg as Record<string, unknown>).content;
        if (typeof content === 'string') {
          result.add('text');
        } else if (Array.isArray(content)) {
          for (const part of content) {
            if (part && typeof part === 'object') {
              const partObj = part as Record<string, unknown>;
              const partType = String(partObj.type || '').toLowerCase();
              const mime = String(partObj.mime_type || '').toLowerCase();

              if (partType === 'text') {
                result.add('text');
              } else if (partType === 'image_url' || partType === 'image' || mime.startsWith('image/')) {
                result.add('image');
              } else if (partType === 'video_url' || partType === 'video' || mime.startsWith('video/')) {
                result.add('video');
              } else if (partType === 'input_audio' || partType === 'audio' || mime.startsWith('audio/')) {
                result.add('audio');
              } else if (partType === 'document' || mime === 'application/pdf') {
                result.add('pdf');
              }
            }
          }
        }

        const images = (msg as Record<string, unknown>).images;
        if (Array.isArray(images) && images.length > 0) {
          result.add('image');
        }
      }
    }
  }

  if (result.size === 0) {
    result.add('text');
  }

  return Array.from(result);
}

export function analyzeLogs(): LogAnalysis {
  let totalPrompt = 0;
  let totalCompletion = 0;
  let totalCached = 0;
  let totalCost = 0;
  let totalSavings = 0;
  let totalLatency = 0;
  const modalitiesCount: Record<string, number> = {};
  const modelUsage: Record<string, number> = {};
  const providerUsage: Record<string, number> = {};
  const errorCount: Record<string, number> = {};
  const cacheMissReasons: Record<string, number> = {};

  const modVerifyMap = new Map<string, { success: number; failure: number; cachedSum: number }>();

  for (const log of expertLogs) {
    totalPrompt += log.promptTokens;
    totalCompletion += log.completionTokens;
    totalCached += log.cachedTokens;
    totalCost += log.costTotal;
    totalSavings += log.savingsDollars;
    totalLatency += log.durationMs;

    for (const mod of log.modalities) {
      modalitiesCount[mod] = (modalitiesCount[mod] || 0) + 1;
    }

    if (log.requestModel) {
      modelUsage[log.requestModel] = (modelUsage[log.requestModel] || 0) + 1;
    }
    if (log.provider) {
      providerUsage[log.provider] = (providerUsage[log.provider] || 0) + 1;
    }
    if (log.errorType) {
      errorCount[log.errorType] = (errorCount[log.errorType] || 0) + 1;
    }
    if (log.cacheMissReason) {
      cacheMissReasons[log.cacheMissReason] = (cacheMissReasons[log.cacheMissReason] || 0) + 1;
    }

    const modKey = log.modalities.slice().sort().join('+') || 'text';
    const entry = modVerifyMap.get(modKey) || { success: 0, failure: 0, cachedSum: 0 };
    if (log.status >= 200 && log.status < 300) {
      entry.success++;
    } else {
      entry.failure++;
    }
    entry.cachedSum += log.cachedTokens;
    modVerifyMap.set(modKey, entry);
  }

  const modalitiesVerification: Record<string, { success: number; failure: number; avgCachedTokens: number }> = {};
  for (const [key, value] of modVerifyMap.entries()) {
    const total = value.success + value.failure;
    modalitiesVerification[key] = {
      success: value.success,
      failure: value.failure,
      avgCachedTokens: total > 0 ? Math.round(value.cachedSum / total) : 0
    };
  }

  const count = expertLogs.length;
  const avgLatency = count > 0 ? totalLatency / count : 0;
  const baseCost = totalCost + totalSavings;
  const savingsPercent = baseCost > 0 ? (totalSavings / baseCost) * 100 : 0;

  return {
    totalRequests: count,
    totalTokens: {
      prompt: totalPrompt,
      completion: totalCompletion,
      cached: totalCached,
      total: totalPrompt + totalCompletion
    },
    totalCostDollars: Math.round(totalCost * 10000) / 10000,
    totalSavingsDollars: Math.round(totalSavings * 10000) / 10000,
    cachingSavingsPercent: Math.round(savingsPercent * 10) / 10,
    modalitiesCount,
    modelUsage,
    providerUsage,
    errorCount,
    cacheMissReasons,
    averageLatencyMs: Math.round(avgLatency),
    modalitiesVerification
  };
}

export class LogEntryTracker {
  public log: ExpertLog;
  /** Completion hook (e.g. trajectory capture) — invoked once, after the expert log is persisted. */
  public onComplete: ((log: ExpertLog) => void) | null = null;
  private streamingToolCalls = new Map<number, { id?: string; name?: string; arguments: string }>();
  private finished = false;
  private attemptStartedAt: number;

  constructor(
    clientName: string,
    requestModel: string,
    routeKind: 'router' | 'fallback' | 'direct',
    routerId?: string
  ) {
    const now = new Date();
    this.attemptStartedAt = now.getTime();
    this.log = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      timestamp: now.toISOString(),
      clientName: clientName || 'unknown',
      requestModel: requestModel || 'unknown',
      presentedModel: requestModel || 'unknown',
      selectedModel: 'unknown',
      provider: 'unknown',
      routeKind,
      routerId: routerId || '',
      stream: false,
      status: 0,
      durationMs: 0,
      modalities: [],
      isMultimodal: false,
      toolCallsRequested: 0,
      toolCalls: [],
      thinking: '',
      content: '',
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
      cacheWriteTokens: 0,
      costPrompt: 0,
      costCompletion: 0,
      costCached: 0,
      costTotal: 0,
      costWithoutCaching: 0,
      savingsDollars: 0,
      systemPromptMatch: false,
      prefixMatchChars: 0,
      prefixMatchTokens: 0,
      cacheMissReason: '',
      dynamicPatternsDetected: []
    };
  }

  /** Reset the TTFT clock to the start of the winning upstream attempt. */
  public markAttemptStart(atMs: number = Date.now()): void {
    this.attemptStartedAt = atMs;
  }

  /** Record time-to-first-token (idempotent — only the first token wins). */
  public markFirstToken(atMs: number = Date.now()): void {
    if (this.log.ttftMs !== undefined) return;
    this.log.ttftMs = Math.max(0, Math.round(atMs - this.attemptStartedAt));
  }

  public setRequestDetails(body: unknown): void {
    this.log.modalities = detectModalities(body);
    this.log.isMultimodal = this.log.modalities.some((m) => m !== 'text');
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      this.log.stream = Boolean(record.stream);
      if (Array.isArray(record.tools)) {
        this.log.toolCallsRequested = record.tools.length;
      }
    }

    let systemPrompt = '';
    let fullPrompt = '';
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>;
      const messages = record.messages;
      if (Array.isArray(messages)) {
        for (const msg of messages) {
          if (msg && typeof msg === 'object') {
            const msgObj = msg as Record<string, unknown>;
            const role = String(msgObj.role || '');
            const content = msgObj.content;
            let textPart = '';
            if (typeof content === 'string') {
              textPart = content;
            } else if (Array.isArray(content)) {
              for (const part of content) {
                if (part && typeof part === 'object' && typeof (part as Record<string, unknown>).text === 'string') {
                  textPart += (part as Record<string, unknown>).text;
                }
              }
            }
            if (role === 'system') {
              systemPrompt += textPart;
            }
            fullPrompt += `${role}: ${textPart}\n`;
          }
        }
      }
    }

    this.log.systemPromptMatch = (systemPrompt === lastSystemPrompt);
    this.log.prefixMatchChars = getLongestCommonPrefixLength(fullPrompt, lastFullPrompt);
    this.log.prefixMatchTokens = Math.round(this.log.prefixMatchChars / 4);
    this.log.dynamicPatternsDetected = scanDynamicPatterns(fullPrompt);

    lastSystemPrompt = systemPrompt;
    lastFullPrompt = fullPrompt;
  }

  public onSuccess(providerName: string, actualModel: string, status: number): void {
    this.log.provider = providerName || 'unknown';
    this.log.selectedModel = actualModel || 'unknown';
    this.log.status = status;
  }

  public onFailure(status: number, errorType: string, errorMessage?: string): void {
    this.log.status = status || 500;
    this.log.errorType = errorType;
    if (errorMessage) {
      this.log.errorMessage = errorMessage;
    }
    const normalized = normalizeFinishReason(undefined, errorType);
    if (normalized) {
      this.log.finishReason = normalized;
    }
  }

  public onUsage(data: unknown): void {
    if (!data || typeof data !== 'object') {
      return;
    }

    const payload = data as Record<string, unknown>;

    // Capture Anthropic/Ollama top-level finish/stop reasons
    if (typeof payload.stop_reason === 'string') {
      const normalized = normalizeFinishReason(payload.stop_reason);
      if (normalized) this.log.finishReason = normalized;
    } else if (typeof payload.done_reason === 'string') {
      const normalized = normalizeFinishReason(payload.done_reason);
      if (normalized) this.log.finishReason = normalized;
    }

    const usage = payload.usage;
    if (usage && typeof usage === 'object') {
      const u = usage as Record<string, unknown>;
      if (typeof u.prompt_tokens === 'number') this.log.promptTokens = u.prompt_tokens;
      if (typeof u.completion_tokens === 'number') this.log.completionTokens = u.completion_tokens;
      if (typeof u.input_tokens === 'number') this.log.promptTokens = u.input_tokens;
      if (typeof u.output_tokens === 'number') this.log.completionTokens = u.output_tokens;

      const details = u.prompt_tokens_details;
      if (details && typeof details === 'object') {
        const d = details as Record<string, unknown>;
        if (typeof d.cached_tokens === 'number') {
          this.log.cachedTokens = d.cached_tokens;
        }
      }
      if (typeof u.cached_tokens === 'number') {
        this.log.cachedTokens = u.cached_tokens;
      }
      if (typeof u.cache_read_input_tokens === 'number') {
        this.log.cachedTokens = u.cache_read_input_tokens;
      }
      if (typeof u.cache_write_tokens === 'number') {
        this.log.cacheWriteTokens = u.cache_write_tokens;
      }
      if (typeof u.cache_creation_input_tokens === 'number') {
        this.log.cacheWriteTokens = u.cache_creation_input_tokens;
      }
      const inputDetails = u.input_tokens_details as Record<string, unknown> | undefined;
      if (inputDetails && typeof inputDetails.cached_tokens === 'number') {
        this.log.cachedTokens = inputDetails.cached_tokens;
      }
    }

    const usageMetadata = payload.usage_metadata;
    if (usageMetadata && typeof usageMetadata === 'object') {
      const um = usageMetadata as Record<string, unknown>;
      if (typeof um.cached_content_token_count === 'number') {
        this.log.cachedTokens = um.cached_content_token_count;
      }
    }

    if (typeof payload.cached_tokens === 'number') {
      this.log.cachedTokens = payload.cached_tokens;
    }
    if (typeof payload.cache_write_tokens === 'number') {
      this.log.cacheWriteTokens = payload.cache_write_tokens;
    }

    // Ollama streaming/non-streaming NDJSON frames
    if (typeof payload.response === 'string' && payload.response.length > 0) {
      this.markFirstToken();
      this.log.content += payload.response;
    }
    const ollamaMsg = payload.message;
    if (ollamaMsg && typeof ollamaMsg === 'object' && !Array.isArray(payload.choices)) {
      const om = ollamaMsg as Record<string, unknown>;
      if (typeof om.content === 'string' && om.content.length > 0) {
        this.markFirstToken();
        this.log.content += om.content;
      }
      if (typeof om.thinking === 'string' && om.thinking.length > 0) {
        this.markFirstToken();
        this.log.thinking += om.thinking;
      }
    }

    const choices = payload.choices;
    if (Array.isArray(choices) && choices[0]) {
      const choice = choices[0] as Record<string, unknown>;

      if (typeof choice.finish_reason === 'string' && choice.finish_reason) {
        const normalized = normalizeFinishReason(choice.finish_reason);
        if (normalized) this.log.finishReason = normalized;
      }

      // 1. Non-streaming message
      const message = choice.message;
      if (message && typeof message === 'object') {
        const msg = message as Record<string, unknown>;

        if (typeof msg.content === 'string') {
          if (msg.content.length > 0) this.markFirstToken();
          this.log.content = msg.content;
        }

        const thinkingKeys = ['reasoning_content', 'reasoningContent', 'thinking', 'reasoning'];
        for (const tk of thinkingKeys) {
          if (typeof msg[tk] === 'string' && msg[tk]) {
            this.markFirstToken();
            this.log.thinking = msg[tk] as string;
            break;
          }
        }

        if (Array.isArray(msg.tool_calls)) {
          if (msg.tool_calls.length > 0) this.markFirstToken();
          this.log.toolCalls = msg.tool_calls
            .map((tc) => {
              if (tc && typeof tc === 'object') {
                const tcObj = tc as Record<string, unknown>;
                const fn = tcObj.function as Record<string, unknown> | undefined;
                return {
                  name: String(fn?.name || tcObj.name || ''),
                  arguments: String(fn?.arguments || tcObj.arguments || '')
                };
              }
              return null;
            })
            .filter((x): x is ToolCallSummary => x !== null);
        }
      }

      // 2. Streaming delta
      const delta = choice.delta;
      if (delta && typeof delta === 'object') {
        const d = delta as Record<string, unknown>;

        if (typeof d.content === 'string') {
          if (d.content.length > 0) this.markFirstToken();
          this.log.content += d.content;
        }

        const thinkingKeys = ['reasoning_content', 'reasoningContent', 'thinking', 'reasoning'];
        for (const tk of thinkingKeys) {
          if (typeof d[tk] === 'string' && d[tk]) {
            this.markFirstToken();
            this.log.thinking += d[tk] as string;
            break;
          }
        }

        if (Array.isArray(d.tool_calls)) {
          if (d.tool_calls.length > 0) this.markFirstToken();
          for (const tc of d.tool_calls) {
            if (tc && typeof tc === 'object') {
              const tcObj = tc as Record<string, unknown>;
              const index = typeof tcObj.index === 'number' ? tcObj.index : 0;
              const existing = this.streamingToolCalls.get(index) || { arguments: '' };

              if (typeof tcObj.id === 'string') {
                existing.id = tcObj.id;
              }
              const fn = tcObj.function as Record<string, unknown> | undefined;
              if (fn) {
                if (typeof fn.name === 'string') {
                  existing.name = fn.name;
                }
                if (typeof fn.arguments === 'string') {
                  existing.arguments += fn.arguments;
                }
              }
              this.streamingToolCalls.set(index, existing);
            }
          }
        }
      }
    }
  }

  public onFinish(durationMs: number): void {
    if (this.finished) return;
    this.finished = true;
    this.log.durationMs = durationMs;

    if (this.streamingToolCalls.size > 0) {
      this.log.toolCalls = Array.from(this.streamingToolCalls.values()).map((tc) => ({
        name: tc.name || '',
        arguments: tc.arguments
      }));
    }

    const pricing = getProviderPricingEntry(this.log.selectedModel) || getProviderPricingEntry(this.log.presentedModel);
    if (pricing) {
      const inputPricePerM = pricing.inputPricePerM;
      const outputPricePerM = pricing.outputPricePerM;
      const cacheReadPricePerM = pricing.cacheReadPricePerM ?? (inputPricePerM * 0.5);

      const promptUncached = Math.max(0, this.log.promptTokens - this.log.cachedTokens);

      this.log.costPrompt = (promptUncached * inputPricePerM) / 1000000;
      this.log.costCached = (this.log.cachedTokens * cacheReadPricePerM) / 1000000;
      this.log.costCompletion = (this.log.completionTokens * outputPricePerM) / 1000000;
      this.log.costTotal = this.log.costPrompt + this.log.costCached + this.log.costCompletion;

      this.log.costWithoutCaching = (this.log.promptTokens * inputPricePerM + this.log.completionTokens * outputPricePerM) / 1000000;
      this.log.savingsDollars = Math.max(0, this.log.costWithoutCaching - this.log.costTotal);
    }

    if (this.log.status >= 200 && this.log.status < 300) {
      if (this.log.cachedTokens > 0) {
        this.log.cacheMissReason = 'none';
      } else {
        const isCachingSupported = pricing ? pricing.cacheReadPricePerM !== undefined : true;
        if (!isCachingSupported) {
          this.log.cacheMissReason = 'unsupported';
        } else if (this.log.systemPromptMatch === false) {
          this.log.cacheMissReason = 'system_prompt_changed';
        } else if (typeof this.log.prefixMatchChars === 'number' && this.log.prefixMatchChars < 200) {
          this.log.cacheMissReason = 'prefix_drift';
        } else if (this.log.dynamicPatternsDetected && this.log.dynamicPatternsDetected.length > 0) {
          this.log.cacheMissReason = 'dynamic_patterns_detected';
        } else {
          this.log.cacheMissReason = 'cold_start_or_eviction';
        }
      }
    }

    // Keep in-memory ring for active session callers, persist metadata-only
    // PQC-encrypted single line (O(1), zero duplicate bodies on disk).
    expertLogs = [this.log, ...expertLogs].slice(0, MAX_LOGS_ENTRIES);
    appendEncryptedExpertLogLine(this.log);
    if (this.onComplete) {
      this.onComplete(this.log);
    }
  }
}

export function createUsageSpyStream(onUsage: (data: unknown) => void): Transform {
  let buffer = '';
  return new Transform({
    transform(chunk: Buffer | string, _encoding: string, callback: () => void) {
      const text = chunk.toString();
      this.push(chunk);
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        let payload = line.trim();
        if (payload.startsWith('data:')) {
          payload = payload.slice(5).trim();
        }
        if (payload && payload !== '[DONE]') {
          try {
            const parsed: unknown = JSON.parse(payload);
            onUsage(parsed);
          } catch {
            // Ignore JSON parse errors for incomplete chunks
          }
        }
      }
      callback();
    },
    flush(callback: () => void) {
      let payload = buffer.trim();
      if (payload.startsWith('data:')) {
        payload = payload.slice(5).trim();
      }
      if (payload && payload !== '[DONE]') {
        try {
          const parsed: unknown = JSON.parse(payload);
          onUsage(parsed);
        } catch {
          // Ignore
        }
      }
      callback();
    }
  });
}
