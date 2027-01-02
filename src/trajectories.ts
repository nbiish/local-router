/**
 * trajectories.ts — per-request trajectory capture, machine-bound PQC encrypted
 * persistence, and fallback-chain health analysis.
 *
 * Modeled on how the DeepSeek harness records its trajectories (~/.deepseek):
 * one inspectable record per request carrying the FULL ordered stage timeline
 * (every attempt, skip, and reason), metadata rollups (tokens, cost, duration,
 * TTFT, throughput, finishReason), and receipts with content-addressed spill so
 * a huge payload never bloats the log while staying retrievable by its `sha:`
 * handle.
 *
 * Storage security (2026-12-24):
 *   ~/.config/local-router/trajectories/trajectories.jsonl   (PQC envelopes, 0600)
 *   ~/.config/local-router/trajectories/spill/<sha256>.pqc   (gzip + PQC, 0600)
 *   ~/.config/local-router/trajectories/trace-dek.pqc.json   (ML-KEM-768 wrapped DEK, 0600)
 *
 * Zero plaintext prompt/response/thinking/tool-call strings are written to disk.
 * Decryption is transparent inside the authenticated local server and fails
 * closed if ciphertext, nonce, or `machineIdHash` AAD is tampered with or moved
 * to another machine. Explicit export defaults to redacted mode.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { machineConfigDir } from './config-paths';
import {
  decryptTraceEnvelope,
  encryptTraceEnvelope,
  isEncryptedTraceEnvelope,
  pruneTraceKeyring,
  scrubSensitiveText,
  TraceDecryptionError,
  type EncryptedTraceEnvelope
} from './trace-crypto';

export const TRAJECTORY_SCHEMA_VERSION = 4;

/**
 * Schema history:
 *   v1 — stage timeline, chain snapshot, winner, usage, cost, receipts.
 *   v2 — additive: `shedding` (explicit chain-alias shed marker) and a resolved
 *        `client` attribution. v1 records stay readable — every v2 field is
 *        optional, so a reader written for v1 keeps working unchanged.
 *   v3 — additive: `stages[i].outbound` (the EXACT body sent upstream),
 *        `stages[i].clampedTokens` (a ceiling the router imposed),
 *        `stages[i].droppedFields` (fields a strict surface would have
 *        rejected), `stages[i].reasoningDialDowngraded` and `requestedLevel` (a
 *        tier-2 acceptance that cannot honour the caller's level).
 *   v4 — additive: `ttftMs`, `tokensPerSecond`, normalized `finishReason`,
 *        `stages[i].reasoningCoerced`, and `chain.{fallbackRevision,
 *        advertisedServingModel, pqcBundleLoaded, pqcError}`. Every field is
 *        optional, so v1–v3 readers remain unaffected.
 */

export type NormalizedFinishReason =
  | 'stop'
  | 'length'
  | 'tool_calls'
  | 'content_filter'
  | 'stream_truncated'
  | 'error';

export function normalizeFinishReason(
  raw?: string | null,
  errorType?: string | null
): NormalizedFinishReason | undefined {
  if (errorType) {
    if (
      errorType === 'upstream_stream_error'
      || errorType === 'upstream_stream_reset'
      || errorType === 'upstream_stream_idle'
    ) {
      return 'stream_truncated';
    }
    return 'error';
  }
  const value = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!value) return undefined;
  if (value === 'stop' || value === 'end_turn' || value === 'stop_sequence' || value === 'completed' || value === 'eos') {
    return 'stop';
  }
  if (value === 'length' || value === 'max_tokens' || value === 'max_output_tokens' || value === 'incomplete') {
    return 'length';
  }
  if (value === 'tool_calls' || value === 'tool_use' || value === 'function_call') {
    return 'tool_calls';
  }
  if (value === 'content_filter' || value === 'safety' || value === 'recitation' || value === 'refusal') {
    return 'content_filter';
  }
  if (value === 'stream_truncated' || value === 'truncated' || value === 'aborted') {
    return 'stream_truncated';
  }
  if (value === 'error' || value === 'failed') {
    return 'error';
  }
  return undefined;
}

export interface TrajectoryShedding {
  /** The alias the client requested, e.g. `local-router/fallback-models`. */
  from: string;
  /** The concrete `provider/model` that actually served the request. */
  to: string;
  /** How many stage attempts were spent before the winner answered (0 = first). */
  attemptsBeforeAnswer: number;
  /** Configured members that were not even planned, keyed by count. */
  excludedCount: number;
}

/** Client attribution, with the provenance of how the name was derived. */
export type TrajectoryClientSource = 'header' | 'user-agent' | 'unknown';

export type TrajectoryStageOutcome = 'answered' | 'failed' | 'skipped';

export interface TrajectoryStage {
  /** Execution-plan stage label (`pass-N-step-M`), or `direct` for a direct call. */
  stage: string;
  targetModel: string;
  provider: string | null;
  actualModel: string | null;
  attempt: number;
  stageAttempts: number;
  outcome: TrajectoryStageOutcome;
  /** For skipped stages: why (preflight errorType or capability-filter reason). */
  skipReason?: string;
  /** Attempt made during the last-pass force-try despite an active cooldown (plan §4.2). */
  forced?: boolean;
  errorType?: string;
  status?: number | null;
  errorMessage?: string;
  providerErrorPreview?: string;
  waitBeforeRetrySeconds?: number;
  ms?: number;
  /** v4: milliseconds until first upstream content/thinking/tool-call token arrived. */
  ttftMs?: number;
  /** v4: output throughput in completion tokens per second for an answered stage. */
  tokensPerSecond?: number;
  /** v4: normalized finish reason for this stage. */
  finishReason?: NormalizedFinishReason;
  /**
   * v3: the exact JSON body the router sent upstream for this attempt.
   * Spilled compressed+encrypted to `spill/<sha>.pqc` whenever it exceeds the
   * inline preview and referenced by a `sha:` handle.
   */
  outbound?: TrajectoryReceipt;
  /** v3: an output ceiling the router imposed because the ask exceeded the model. */
  clampedTokens?: { requested: number; clamped: number };
  /** v3: fields dropped because the target's schema would have rejected them. */
  droppedFields?: string[];
  /**
   * v3: true when this stage answered a thinking request it could not honour,
   * because the model has no request dial.
   */
  reasoningDialDowngraded?: boolean;
  /** v3: the level the caller asked for, when it could not be expressed here. */
  requestedLevel?: string;
  /** v4: thinking level coercion applied for an always-on thinking model (e.g. zai/glm-5.4). */
  reasoningCoerced?: { from: string; to: string; reason: string };
  /** v4: in-situ cross-model context translation summary (non-zero deltas only). */
  contextTranslation?: Record<string, unknown>;
  /** v4: optional fields stripped/adapted during an in-situ recoverable schema-400 self-heal retry. */
  autoHealedFields?: string[];
}

export interface TrajectoryExcludedTarget {
  model: string;
  /** 'disabled_toggle' | 'no_configured_key' | capability-filter reason. */
  reason: string;
}

export interface TrajectoryAdvertisedServingModel {
  id: string;
  contextLength: number;
  maxOutputTokens: number;
  source: string;
}

export interface TrajectoryChain {
  routeId: string;
  /** Every configured step, in chain order — the operator's intent. */
  configuredTargets: string[];
  /** Configured steps that could not even be planned, with the reason. */
  excludedTargets: TrajectoryExcludedTarget[];
  eligibleTargets: string[];
  /**
   * v3: members reachable only as the tier-2 tail, because the caller chose a
   * thinking level they cannot be told.
   */
  degradedTargets?: string[];
  requiredContext: number;
  requiresMultimodal: boolean;
  requiresTools?: boolean;
  planStageCount: number;
  /** v4: `fallbackMeta.revision` active when this request entered. */
  fallbackRevision?: number;
  /** v4: serving model advertised on `/v1/models` when this request entered. */
  advertisedServingModel?: TrajectoryAdvertisedServingModel;
  /** v4: whether PQC secrets bundle was loaded when this request ran. */
  pqcBundleLoaded?: boolean;
  /** v4: scrubbed PQC load/sync error when PQC failed or `no_configured_key` occurred. */
  pqcError?: string | null;
}

export interface TrajectoryReceipt {
  sha: string;
  bytes: number;
  chars: number;
  /** Short inline copy (encrypted inside the trajectory envelope on disk). */
  preview: string;
}

export interface TrajectoryAttribution {
  scope: 'team' | 'subkey' | 'account' | 'device';
  teamId?: string;
  teamName?: string;
  teamSlug?: string;
  parentKeyPrefix?: string;
  subKeyId?: string;
  subKeyLabel?: string;
  roleTag?: string;
  keyPrefix?: string;
}

export interface TrajectoryRecord {
  schema_version: number;
  id: string;
  timestamp: string;
  durationMs: number;
  client: string;
  /** v2: how `client` was derived — never silently 'unknown' without saying so. */
  clientSource?: TrajectoryClientSource;
  /** Raw User-Agent, kept so a future resolver can improve attribution retroactively. */
  userAgent?: string;
  /** v4: cryptographically verified team/organization & employee/agent sub-key attribution. */
  attribution?: TrajectoryAttribution;
  presentedModel: string;
  routeKind: 'direct' | 'fallback' | 'direct+cascade' | 'modality';
  routeId: string | null;
  /** v4: modality category for non-chat routes (`image`, `video`, `audio-tts`, `audio-stt`, `rerank`, `extraction`, `batch`). */
  modality?: string;
  /** v4: response payload size in bytes for binary/media modality calls. */
  bytesOut?: number;
  request: {
    stream: boolean;
    modalities: string[];
    toolCallsRequested: number;
    messageCount: number;
    promptHash: string;
  };
  chain: TrajectoryChain | null;
  stages: TrajectoryStage[];
  /**
   * v2: present exactly when a chain alias shed to a concrete member.
   */
  shedding?: TrajectoryShedding;
  result: {
    status: number;
    answeredBy: { provider: string; model: string } | null;
    errorType: string | null;
    errorMessage: string | null;
    /** v4: time-to-first-token in milliseconds. */
    ttftMs?: number;
    /** v4: completion tokens per second. */
    tokensPerSecond?: number;
    /** v4: normalized finish reason. */
    finishReason?: NormalizedFinishReason | null;
    usage: {
      promptTokens: number;
      completionTokens: number;
      cachedTokens: number;
      cacheWriteTokens: number;
    };
    cost: {
      total: number;
      prompt: number;
      completion: number;
      cached: number;
    };
  };
  receipts: {
    request?: TrajectoryReceipt;
    response?: TrajectoryReceipt;
    thinking?: TrajectoryReceipt;
    toolCalls?: TrajectoryReceipt;
  };
}

// ---------------------------------------------------------------------------
// Store (machine-bound PQC encrypted at rest)
// ---------------------------------------------------------------------------

const MAX_RECORDS = 2000;
const COMPACT_ABOVE = 2200;
const PREVIEW_CHARS = 400;
const DEFAULT_MAX_SPILL_MB = 100;
const SPILL_PQC_RE = /^[0-9a-f]{64}\.pqc$/;
const SPILL_TXT_RE = /^[0-9a-f]{64}\.txt$/;

function trajectoryLogEnabled(): boolean {
  return process.env.LOCAL_ROUTER_TRAJECTORY_LOG !== '0';
}

export function trajectoryDir(): string {
  return process.env.LOCAL_ROUTER_TRAJECTORY_DIR
    || path.join(machineConfigDir(), 'trajectories');
}

function maxSpillBudgetBytes(): number {
  const raw = process.env.LOCAL_ROUTER_TRAJECTORY_MAX_MB;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(1024, Math.floor(parsed * 1024 * 1024));
    }
  }
  return DEFAULT_MAX_SPILL_MB * 1024 * 1024;
}

function jsonlPath(): string {
  return path.join(trajectoryDir(), 'trajectories.jsonl');
}

function spillDir(): string {
  return path.join(trajectoryDir(), 'spill');
}

function ensureTrajectoryDir(): void {
  fs.mkdirSync(spillDir(), { recursive: true, mode: 0o700 });
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

function previewOf(text: string): string {
  return text.length <= PREVIEW_CHARS ? text : `${text.slice(0, PREVIEW_CHARS)}…`;
}

let lastDecryptionFailures = 0;

/** Number of encrypted trajectory frames that failed PQC/AAD verification on the last load. */
export function getTrajectoryDecryptionFailureCount(): number {
  return lastDecryptionFailures;
}

/** Collect every spill sha referenced by a single record (receipts + every stage.outbound). */
function collectRecordSpillShas(record: TrajectoryRecord): string[] {
  const shas: string[] = [];
  for (const receipt of Object.values(record.receipts || {})) {
    if (receipt && typeof receipt.sha === 'string') {
      shas.push(receipt.sha.replace(/^sha:/, ''));
    }
  }
  for (const stage of record.stages || []) {
    if (stage?.outbound && typeof stage.outbound.sha === 'string') {
      shas.push(stage.outbound.sha.replace(/^sha:/, ''));
    }
  }
  return shas;
}

function scrubRecordErrorsInPlace(record: TrajectoryRecord): TrajectoryRecord {
  if (record.result?.errorMessage) {
    record.result.errorMessage = scrubSensitiveText(record.result.errorMessage, PREVIEW_CHARS);
  }
  if (record.chain?.pqcError) {
    record.chain.pqcError = scrubSensitiveText(record.chain.pqcError, 260);
  }
  for (const stage of record.stages || []) {
    if (stage.errorMessage) {
      stage.errorMessage = scrubSensitiveText(stage.errorMessage, 240);
    }
    if (stage.providerErrorPreview) {
      stage.providerErrorPreview = scrubSensitiveText(stage.providerErrorPreview, 280);
    }
  }
  return record;
}

function writeSpillEncrypted(sha: string, plaintext: string): void {
  ensureTrajectoryDir();
  const dir = trajectoryDir();
  const pqcPath = path.join(spillDir(), `${sha}.pqc`);
  if (!fs.existsSync(pqcPath)) {
    const envelope = encryptTraceEnvelope({
      storeDir: dir,
      kind: 'spill',
      id: sha,
      plaintext,
      compress: true
    });
    const tmpPath = `${pqcPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(envelope), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, pqcPath);
  }
  // Remove any legacy plaintext copy of the same hash once encrypted exists.
  const legacyTxtPath = path.join(spillDir(), `${sha}.txt`);
  if (fs.existsSync(legacyTxtPath)) {
    try {
      fs.unlinkSync(legacyTxtPath);
    } catch {
      // Best-effort cleanup.
    }
  }
}

/**
 * Content-addressed spill (DeepSeek receipt pattern) with machine-bound PQC
 * encryption and gzip compression: full payloads live in `spill/<sha>.pqc`
 * (mode `0600`, zero plaintext bytes on disk) and are retrievable read-only
 * via `readReceiptPayload`.
 */
export function storeReceipt(text: string | undefined | null): TrajectoryReceipt | undefined {
  if (text == null) return undefined;
  const value = String(text);
  const sha = sha256Hex(value);
  const receipt: TrajectoryReceipt = {
    sha: `sha:${sha}`,
    bytes: Buffer.byteLength(value, 'utf8'),
    chars: value.length,
    preview: previewOf(value)
  };
  if (value.length > PREVIEW_CHARS) {
    writeSpillEncrypted(sha, value);
  }
  return receipt;
}

/**
 * Strict receipt reader: decrypts `spill/<sha>.pqc` and throws
 * `TraceDecryptionError` on tampered ciphertext, nonce, or `machineIdHash` AAD.
 */
export function readReceiptPayloadStrict(receipt: TrajectoryReceipt | undefined): string | null {
  if (!receipt) return null;
  const sha = receipt.sha.replace(/^sha:/, '');
  if (!/^[0-9a-f]{64}$/.test(sha)) return null;
  const dir = trajectoryDir();
  const pqcPath = path.join(spillDir(), `${sha}.pqc`);
  if (fs.existsSync(pqcPath)) {
    const raw = fs.readFileSync(pqcPath, 'utf8');
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new TraceDecryptionError('invalid_envelope', `Corrupt encrypted spill file ${sha}.pqc.`);
    }
    return decryptTraceEnvelope({
      storeDir: dir,
      envelope: parsed,
      expectedKind: 'spill',
      expectedId: sha
    });
  }
  // Legacy plaintext spill fallback: migrate once on read if present.
  const legacyTxtPath = path.join(spillDir(), `${sha}.txt`);
  if (fs.existsSync(legacyTxtPath)) {
    const legacyPlain = fs.readFileSync(legacyTxtPath, 'utf8');
    if (process.env.LOCAL_ROUTER_TRACE_LEGACY_ACTION === 'purge') {
      try { fs.unlinkSync(legacyTxtPath); } catch { /* ignore */ }
      return null;
    }
    try {
      writeSpillEncrypted(sha, legacyPlain);
    } catch {
      // Keep readable even if migration write fails.
    }
    return legacyPlain;
  }
  // Not spilled: the preview is the whole payload only when it fits.
  return receipt.chars <= PREVIEW_CHARS ? receipt.preview : null;
}

export function readReceiptPayload(receipt: TrajectoryReceipt | undefined): string | null {
  try {
    return readReceiptPayloadStrict(receipt);
  } catch (error) {
    if (error instanceof TraceDecryptionError) {
      console.warn(`[trajectories] spill decryption failed closed (${error.code}): ${error.message}`);
      return null;
    }
    return null;
  }
}

const migratedDirs = new Set<string>();

/**
 * One-time lossless migration of legacy plaintext `trajectories.jsonl` lines
 * and `spill/<sha>.txt` blobs into machine-bound PQC ciphertext.
 * Set `LOCAL_ROUTER_TRACE_LEGACY_ACTION=purge` to opt into purging legacy
 * plaintext records instead of encrypting them in place.
 */
export function migrateLegacyTracesIfNeeded(dir: string = trajectoryDir()): {
  migratedRecords: number;
  migratedSpills: number;
  purgedLegacy: boolean;
} {
  const resolved = path.resolve(dir);
  if (migratedDirs.has(resolved)) {
    return { migratedRecords: 0, migratedSpills: 0, purgedLegacy: false };
  }

  const purge = process.env.LOCAL_ROUTER_TRACE_LEGACY_ACTION === 'purge';
  let migratedRecords = 0;
  let migratedSpills = 0;

  const file = path.join(resolved, 'trajectories.jsonl');
  if (fs.existsSync(file)) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const lines = raw.split('\n').filter((line) => line.trim().length > 0);
      let hasPlaintext = false;
      const rewrittenLines: string[] = [];

      for (const line of lines) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(line);
        } catch {
          continue;
        }
        if (isEncryptedTraceEnvelope(parsed)) {
          rewrittenLines.push(line);
        } else if (parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).id === 'string') {
          hasPlaintext = true;
          if (!purge) {
            const scrubbed = scrubRecordErrorsInPlace(parsed as TrajectoryRecord);
            const env = encryptTraceEnvelope({
              storeDir: resolved,
              kind: 'trajectory',
              id: scrubbed.id,
              plaintext: JSON.stringify(scrubbed)
            });
            rewrittenLines.push(JSON.stringify(env));
            migratedRecords += 1;
          }
        }
      }

      if (hasPlaintext) {
        const tmpPath = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
        const content = rewrittenLines.length > 0 ? rewrittenLines.join('\n') + '\n' : '';
        fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
        fs.renameSync(tmpPath, file);
      }
    } catch (error) {
      console.error('[trajectories] legacy JSONL migration failed:', error);
      return { migratedRecords: 0, migratedSpills: 0, purgedLegacy: purge };
    }
  }

  const sDir = path.join(resolved, 'spill');
  if (fs.existsSync(sDir)) {
    try {
      for (const name of fs.readdirSync(sDir)) {
        if (!SPILL_TXT_RE.test(name)) continue;
        const sha = name.slice(0, -4);
        const txtPath = path.join(sDir, name);
        const pqcPath = path.join(sDir, `${sha}.pqc`);
        if (purge) {
          try { fs.unlinkSync(txtPath); } catch { /* best-effort */ }
          continue;
        }
        try {
          const plaintext = fs.readFileSync(txtPath, 'utf8');
          if (!fs.existsSync(pqcPath)) {
            const env = encryptTraceEnvelope({
              storeDir: resolved,
              kind: 'spill',
              id: sha,
              plaintext,
              compress: true
            });
            const tmpPath = `${pqcPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
            fs.writeFileSync(tmpPath, JSON.stringify(env), { encoding: 'utf8', mode: 0o600 });
            fs.renameSync(tmpPath, pqcPath);
          }
          // Verify read-back before deleting plaintext copy.
          const verifyEnv = JSON.parse(fs.readFileSync(pqcPath, 'utf8'));
          const roundTrip = decryptTraceEnvelope({
            storeDir: resolved,
            envelope: verifyEnv,
            expectedKind: 'spill',
            expectedId: sha
          });
          if (sha256Hex(roundTrip) === sha) {
            fs.unlinkSync(txtPath);
            migratedSpills += 1;
          }
        } catch (err) {
          console.warn(`[trajectories] failed to migrate legacy spill ${name}:`, err instanceof Error ? err.message : String(err));
        }
      }
    } catch (error) {
      console.error('[trajectories] legacy spill migration failed:', error);
    }
  }

  migratedDirs.add(resolved);
  return { migratedRecords, migratedSpills, purgedLegacy: purge };
}

function parseJsonlLines(text: string, storeDir: string): {
  records: TrajectoryRecord[];
  decryptionFailures: number;
} {
  const records: TrajectoryRecord[] = [];
  let decryptionFailures = 0;

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // A torn write must never poison the whole log.
      continue;
    }
    if (isEncryptedTraceEnvelope(parsed)) {
      try {
        const plainJson = decryptTraceEnvelope({
          storeDir,
          envelope: parsed,
          expectedKind: 'trajectory'
        });
        const decoded = JSON.parse(plainJson);
        if (decoded && typeof decoded === 'object' && typeof decoded.id === 'string') {
          records.push(decoded as TrajectoryRecord);
        }
      } catch (err) {
        decryptionFailures += 1;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[trajectories] encrypted frame failed closed: ${msg}`);
      }
    } else if (parsed && typeof parsed === 'object' && typeof (parsed as Record<string, unknown>).id === 'string') {
      records.push(parsed as TrajectoryRecord);
    }
  }

  return { records, decryptionFailures };
}

export function loadTrajectories(): TrajectoryRecord[] {
  try {
    const dir = trajectoryDir();
    migrateLegacyTracesIfNeeded(dir);
    const file = jsonlPath();
    if (!fs.existsSync(file)) {
      lastDecryptionFailures = 0;
      return [];
    }
    const { records, decryptionFailures } = parseJsonlLines(fs.readFileSync(file, 'utf8'), dir);
    lastDecryptionFailures = decryptionFailures;
    return records;
  } catch (error) {
    console.error('[trajectories] failed to read log:', error);
    return [];
  }
}

/**
 * Redact a trajectory record for safe external sharing / bug reports.
 * Preserves routing decisions, stages, timing, tokens, cost, and error types;
 * replaces prompt/response/thinking/tool-call/outbound previews with `[REDACTED]`
 * while retaining sha handles & sizes, and scrubs upstream error previews.
 */
export function redactTrajectoryRecord(record: TrajectoryRecord): TrajectoryRecord {
  const redactReceipt = (receipt?: TrajectoryReceipt): TrajectoryReceipt | undefined => {
    if (!receipt) return undefined;
    return {
      sha: receipt.sha,
      bytes: receipt.bytes,
      chars: receipt.chars,
      preview: '[REDACTED]'
    };
  };

  return {
    ...record,
    chain: record.chain
      ? {
          ...record.chain,
          ...(record.chain.pqcError !== undefined
            ? { pqcError: record.chain.pqcError ? scrubSensitiveText(record.chain.pqcError, 260) : null }
            : {})
        }
      : null,
    stages: (record.stages || []).map((stage) => ({
      ...stage,
      ...(stage.errorMessage ? { errorMessage: scrubSensitiveText(stage.errorMessage, 240) } : {}),
      ...(stage.providerErrorPreview ? { providerErrorPreview: scrubSensitiveText(stage.providerErrorPreview, 280) } : {}),
      ...(stage.outbound ? { outbound: redactReceipt(stage.outbound) } : {})
    })),
    result: {
      ...record.result,
      errorMessage: record.result?.errorMessage ? scrubSensitiveText(record.result.errorMessage, 240) : null
    },
    receipts: {
      ...(record.receipts?.request ? { request: redactReceipt(record.receipts.request) } : {}),
      ...(record.receipts?.response ? { response: redactReceipt(record.receipts.response) } : {}),
      ...(record.receipts?.thinking ? { thinking: redactReceipt(record.receipts.thinking) } : {}),
      ...(record.receipts?.toolCalls ? { toolCalls: redactReceipt(record.receipts.toolCalls) } : {})
    }
  };
}

export type TrajectoryExportMode = 'redacted' | 'full';

/**
 * Explicit export boundary: returns NDJSON of decrypted trajectories.
 * Defaults to `mode: 'redacted'`; `mode: 'full'` includes full inline previews
 * (and optionally expanded receipts when `includePayloads: true`).
 */
export function exportTrajectories(options: {
  mode?: TrajectoryExportMode;
  includePayloads?: boolean;
  limit?: number;
} = {}): string {
  const mode: TrajectoryExportMode = options.mode === 'full' ? 'full' : 'redacted';
  let records = loadTrajectories();
  if (typeof options.limit === 'number' && Number.isFinite(options.limit) && options.limit > 0) {
    records = records.slice(-Math.floor(options.limit));
  }
  const lines = records.map((record) => {
    if (mode === 'redacted') {
      return JSON.stringify(redactTrajectoryRecord(record));
    }
    if (!options.includePayloads) {
      return JSON.stringify(record);
    }
    const expanded: Record<string, unknown> = { ...record };
    const payloads: Record<string, string> = {};
    for (const part of ['request', 'response', 'thinking', 'toolCalls'] as const) {
      const receipt = record.receipts?.[part];
      if (!receipt) continue;
      const payload = readReceiptPayload(receipt);
      if (payload != null) payloads[part] = payload;
    }
    if (Object.keys(payloads).length > 0) {
      expanded.payloads = payloads;
    }
    return JSON.stringify(expanded);
  });
  return lines.length > 0 ? lines.join('\n') + '\n' : '';
}

/** Backwards-compatible alias — defaults to redacted NDJSON export. */
export function readTrajectoryLogRaw(mode: TrajectoryExportMode = 'redacted'): string {
  return exportTrajectories({ mode });
}

let countedDir = '';
let recordCount = -1;

/** Lazy line count so appends stay O(1) until the compaction threshold. */
function ensureRecordCount(): void {
  const dir = trajectoryDir();
  if (recordCount >= 0 && countedDir === dir) return;
  countedDir = dir;
  try {
    const file = jsonlPath();
    recordCount = fs.existsSync(file)
      ? fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.trim()).length
      : 0;
  } catch {
    recordCount = 0;
  }
}

function spillDiskStats(dir: string): { totalBytes: number; sizes: Map<string, number> } {
  const sizes = new Map<string, number>();
  let totalBytes = 0;
  if (!fs.existsSync(dir)) return { totalBytes: 0, sizes };
  for (const name of fs.readdirSync(dir)) {
    if (!SPILL_PQC_RE.test(name) && !SPILL_TXT_RE.test(name)) continue;
    try {
      const st = fs.statSync(path.join(dir, name));
      if (!st.isFile()) continue;
      const sha = name.slice(0, -4);
      sizes.set(sha, (sizes.get(sha) || 0) + st.size);
      totalBytes += st.size;
    } catch {
      // Ignore transient unlink.
    }
  }
  return { totalBytes, sizes };
}

function unlinkSpillSha(sDir: string, sha: string): void {
  for (const ext of ['.pqc', '.txt']) {
    const p = path.join(sDir, `${sha}${ext}`);
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // Best-effort pruning.
      }
    }
  }
}

function compactLog(records: TrajectoryRecord[]): void {
  const dir = trajectoryDir();
  const sDir = spillDir();
  const keep = records.slice(-MAX_RECORDS);

  // Count how many retained records reference each spill hash across BOTH
  // top-level receipts AND every `stage.outbound` receipt (fixes the 2026-12-24
  // bug where `compactLog` deleted 99.2% of retained `stage.outbound` spills).
  const refCounts = new Map<string, number>();
  for (const record of keep) {
    const uniqueInRecord = new Set(collectRecordSpillShas(record));
    for (const sha of uniqueInRecord) {
      refCounts.set(sha, (refCounts.get(sha) || 0) + 1);
    }
  }

  // First drop orphan spill files not referenced by any retained record.
  if (fs.existsSync(sDir)) {
    for (const name of fs.readdirSync(sDir)) {
      if (!SPILL_PQC_RE.test(name) && !SPILL_TXT_RE.test(name)) continue;
      const sha = name.slice(0, -4);
      if (!refCounts.has(sha)) {
        try {
          fs.unlinkSync(path.join(sDir, name));
        } catch {
          // Best-effort pruning; an orphan spill file is not a failure.
        }
      }
    }
  }

  // Enforce configurable spill byte budget (`LOCAL_ROUTER_TRAJECTORY_MAX_MB`,
  // default 100 MB) by retiring oldest trajectory records + their exclusive
  // spills so newest records always retain complete receipts and outbound spills.
  const maxBytes = maxSpillBudgetBytes();
  const stats = spillDiskStats(sDir);
  let totalBytes = stats.totalBytes;
  while (totalBytes > maxBytes && keep.length > 1) {
    const dropped = keep.shift()!;
    const uniqueInDropped = new Set(collectRecordSpillShas(dropped));
    for (const sha of uniqueInDropped) {
      const nextCount = (refCounts.get(sha) || 1) - 1;
      if (nextCount <= 0) {
        refCounts.delete(sha);
        const bytes = stats.sizes.get(sha) || 0;
        unlinkSpillSha(sDir, sha);
        stats.sizes.delete(sha);
        totalBytes = Math.max(0, totalBytes - bytes);
      } else {
        refCounts.set(sha, nextCount);
      }
    }
  }

  // Re-write retained records as fresh encrypted envelopes atomically.
  const referencedTrajKeyIds = new Set<string>();
  const encryptedLines: string[] = [];
  for (const record of keep) {
    const env = encryptTraceEnvelope({
      storeDir: dir,
      kind: 'trajectory',
      id: record.id,
      plaintext: JSON.stringify(record)
    });
    referencedTrajKeyIds.add(env.keyId);
    encryptedLines.push(JSON.stringify(env));
  }

  ensureTrajectoryDir();
  const tmpPath = `${jsonlPath()}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const payload = encryptedLines.length > 0 ? encryptedLines.join('\n') + '\n' : '';
  fs.writeFileSync(tmpPath, payload, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, jsonlPath());
  recordCount = keep.length;
  countedDir = dir;

  // Prune unused DEKs from the keyring (trajectory DEKs only; spill DEKs are
  // scanned from surviving .pqc headers so existing spills stay decryptable).
  pruneTraceKeyring(dir, 'trajectory', referencedTrajKeyIds);
  if (fs.existsSync(sDir)) {
    const referencedSpillKeyIds = new Set<string>();
    for (const name of fs.readdirSync(sDir)) {
      if (!SPILL_PQC_RE.test(name)) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(sDir, name), 'utf8')) as Partial<EncryptedTraceEnvelope>;
        if (typeof parsed.keyId === 'string') referencedSpillKeyIds.add(parsed.keyId);
      } catch {
        // Ignore corrupt spill during keyring scan.
      }
    }
    pruneTraceKeyring(dir, 'spill', referencedSpillKeyIds);
  }
}

/** Explicitly compact the trajectory log and prune orphan/over-budget spills. */
export function compactTrajectories(): void {
  compactLog(loadTrajectories());
}

export function appendTrajectory(record: TrajectoryRecord): void {
  if (!trajectoryLogEnabled()) return;
  try {
    const dir = trajectoryDir();
    ensureTrajectoryDir();
    migrateLegacyTracesIfNeeded(dir);
    scrubRecordErrorsInPlace(record);
    const envelope = encryptTraceEnvelope({
      storeDir: dir,
      kind: 'trajectory',
      id: record.id,
      plaintext: JSON.stringify(record)
    });
    fs.appendFileSync(jsonlPath(), JSON.stringify(envelope) + '\n', { encoding: 'utf8', mode: 0o600 });
    ensureRecordCount();
    recordCount += 1;
    const overRecordCap = recordCount > COMPACT_ABOVE;
    const overSpillCap = spillDiskStats(spillDir()).totalBytes > maxSpillBudgetBytes();
    if (overRecordCap || overSpillCap) {
      compactLog(loadTrajectories());
    }
  } catch (error) {
    console.error('[trajectories] failed to append:', error);
  }
}

export function clearTrajectories(): void {
  try {
    const dir = trajectoryDir();
    const file = jsonlPath();
    if (fs.existsSync(file)) fs.unlinkSync(file);
    recordCount = 0;
    countedDir = dir;
    lastDecryptionFailures = 0;
    migratedDirs.delete(path.resolve(dir));
    const sDir = spillDir();
    if (fs.existsSync(sDir)) {
      for (const name of fs.readdirSync(sDir)) {
        if (SPILL_PQC_RE.test(name) || SPILL_TXT_RE.test(name)) {
          try {
            fs.unlinkSync(path.join(sDir, name));
          } catch {
            // Best-effort.
          }
        }
      }
    }
  } catch (error) {
    console.error('[trajectories] failed to clear:', error);
    throw error;
  }
}

export function getTrajectory(id: string): TrajectoryRecord | undefined {
  return loadTrajectories().find((record) => record.id === id);
}

export interface TrajectoryListOptions {
  limit?: number;
  route?: string;
  outcome?: 'success' | 'failure';
  since?: string;
  /** Filter by verified teamId or teamSlug. */
  team?: string;
  /** Filter by verified subKeyId or subKeyLabel (case-insensitive substring or exact id). */
  member?: string;
}

export interface TrajectorySummary {
  id: string;
  timestamp: string;
  durationMs: number;
  client: string;
  /** v2: how the client name was derived; absent on v1 records. */
  clientSource?: TrajectoryClientSource;
  /** v4: verified team/organization & employee/agent sub-key attribution. */
  attribution?: TrajectoryAttribution;
  presentedModel: string;
  /** v2: the concrete `provider/model` a chain alias shed to, if it shed. */
  shedTo?: string;
  routeKind: TrajectoryRecord['routeKind'];
  routeId: string | null;
  modality?: TrajectoryRecord['modality'];
  bytesOut?: number;
  status: number;
  answeredBy: TrajectoryRecord['result']['answeredBy'];
  errorType: string | null;
  /** v4: time-to-first-token in milliseconds, when recorded. */
  ttftMs?: number;
  /** v4: completion tokens per second, when recorded. */
  tokensPerSecond?: number;
  /** v4: normalized finish reason, when recorded. */
  finishReason?: NormalizedFinishReason | null;
  stageCount: number;
  failedStages: number;
  skippedStages: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  costTotal: number;
}

export function summarizeTrajectory(record: TrajectoryRecord): TrajectorySummary {
  let failedStages = 0;
  let skippedStages = 0;
  for (const stage of record.stages || []) {
    if (stage.outcome === 'failed') failedStages += 1;
    if (stage.outcome === 'skipped') skippedStages += 1;
  }
  return {
    id: record.id,
    timestamp: record.timestamp,
    durationMs: record.durationMs,
    client: record.client,
    ...(record.clientSource ? { clientSource: record.clientSource } : {}),
    ...(record.attribution ? { attribution: record.attribution } : {}),
    presentedModel: record.presentedModel,
    ...(record.shedding ? { shedTo: record.shedding.to } : {}),
    routeKind: record.routeKind,
    routeId: record.routeId,
    ...(record.modality ? { modality: record.modality } : {}),
    ...(typeof record.bytesOut === 'number' ? { bytesOut: record.bytesOut } : {}),
    status: record.result?.status ?? 0,
    answeredBy: record.result?.answeredBy ?? null,
    errorType: record.result?.errorType ?? null,
    ...(record.result?.ttftMs !== undefined ? { ttftMs: record.result.ttftMs } : {}),
    ...(record.result?.tokensPerSecond !== undefined ? { tokensPerSecond: record.result.tokensPerSecond } : {}),
    ...(record.result?.finishReason !== undefined ? { finishReason: record.result.finishReason } : {}),
    stageCount: (record.stages || []).length,
    failedStages,
    skippedStages,
    promptTokens: record.result?.usage?.promptTokens ?? 0,
    completionTokens: record.result?.usage?.completionTokens ?? 0,
    cachedTokens: record.result?.usage?.cachedTokens ?? 0,
    costTotal: record.result?.cost?.total ?? 0
  };
}

export function listTrajectorySummaries(options: TrajectoryListOptions = {}): TrajectorySummary[] {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 500);
  let records = loadTrajectories();
  if (options.route) {
    records = records.filter((r) => (r.routeId || '(direct)') === options.route);
  }
  if (options.outcome) {
    records = records.filter((r) => {
      const ok = r.result?.status >= 200 && r.result.status < 300;
      return options.outcome === 'success' ? ok : !ok;
    });
  }
  if (options.since) {
    const sinceMs = Date.parse(options.since);
    if (Number.isFinite(sinceMs)) {
      records = records.filter((r) => Date.parse(r.timestamp) >= sinceMs);
    }
  }
  if (options.team) {
    const q = options.team.trim().toLowerCase();
    records = records.filter((r) => (
      r.attribution?.teamId?.toLowerCase() === q
      || r.attribution?.teamSlug?.toLowerCase() === q
    ));
  }
  if (options.member) {
    const q = options.member.trim().toLowerCase();
    records = records.filter((r) => (
      r.attribution?.subKeyId?.toLowerCase() === q
      || r.attribution?.subKeyLabel?.toLowerCase() === q
      || (q === 'team-parent' && r.attribution?.scope === 'team')
    ));
  }
  records = records.slice(-limit).reverse();
  return records.map(summarizeTrajectory);
}

export interface TeamMemberUsageSummary {
  memberKey: string;
  scope: 'team' | 'subkey';
  subKeyId: string | null;
  label: string;
  roleTag: string;
  keyPrefix: string | null;
  requests: number;
  succeeded: number;
  failed: number;
  successRate: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costTotal: number;
  avgDurationMs: number;
  lastActiveAt: string | null;
  topModels: Array<{ model: string; count: number }>;
}

export interface TeamUsageOverview {
  teamId: string;
  teamName: string;
  teamSlug: string;
  parentKeyPrefix: string | null;
  requests: number;
  succeeded: number;
  failed: number;
  successRate: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costTotal: number;
  avgDurationMs: number;
  lastActiveAt: string | null;
  memberCount: number;
  members: TeamMemberUsageSummary[];
}

export interface TeamTrajectoriesOverview {
  totalRecords: number;
  attributedRecords: number;
  unattributedRecords: number;
  teams: TeamUsageOverview[];
}

/**
 * Aggregate PQC-decrypted trajectories by verified Team/Organization pseudo-persona
 * and underneath each team by individual employee / agent / machine sub-key.
 * Exposes pure usage & reliability rollups (zero prompt/response content).
 */
export function analyzeTeamTrajectories(recordsInput?: TrajectoryRecord[]): TeamTrajectoriesOverview {
  const records = recordsInput ?? loadTrajectories();
  let attributedRecords = 0;
  let unattributedRecords = 0;

  type MemberAcc = {
    memberKey: string;
    scope: 'team' | 'subkey';
    subKeyId: string | null;
    label: string;
    roleTag: string;
    keyPrefix: string | null;
    requests: number;
    succeeded: number;
    failed: number;
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
    costTotal: number;
    durationTotalMs: number;
    lastActiveAt: string | null;
    modelCounts: Map<string, number>;
  };

  type TeamAcc = {
    teamId: string;
    teamName: string;
    teamSlug: string;
    parentKeyPrefix: string | null;
    requests: number;
    succeeded: number;
    failed: number;
    promptTokens: number;
    completionTokens: number;
    cachedTokens: number;
    costTotal: number;
    durationTotalMs: number;
    lastActiveAt: string | null;
    members: Map<string, MemberAcc>;
  };

  const teamMap = new Map<string, TeamAcc>();

  for (const r of records) {
    const attr = r.attribution;
    if (!attr || !attr.teamId) {
      unattributedRecords += 1;
      continue;
    }
    attributedRecords += 1;
    const ok = (r.result?.status ?? 0) >= 200 && (r.result?.status ?? 0) < 300;
    const promptTok = r.result?.usage?.promptTokens ?? 0;
    const compTok = r.result?.usage?.completionTokens ?? 0;
    const cachedTok = r.result?.usage?.cachedTokens ?? 0;
    const cost = r.result?.cost?.total ?? 0;
    const dur = Math.max(0, Number(r.durationMs || 0));
    const ts = r.timestamp || null;
    const modelLabel = r.result?.answeredBy
      ? `${r.result.answeredBy.provider}/${r.result.answeredBy.model}`
      : r.presentedModel;

    let tAcc = teamMap.get(attr.teamId);
    if (!tAcc) {
      tAcc = {
        teamId: attr.teamId,
        teamName: attr.teamName || attr.teamId,
        teamSlug: attr.teamSlug || attr.teamId,
        parentKeyPrefix: attr.parentKeyPrefix || null,
        requests: 0,
        succeeded: 0,
        failed: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        costTotal: 0,
        durationTotalMs: 0,
        lastActiveAt: null,
        members: new Map()
      };
      teamMap.set(attr.teamId, tAcc);
    }
    tAcc.requests += 1;
    if (ok) tAcc.succeeded += 1;
    else tAcc.failed += 1;
    tAcc.promptTokens += promptTok;
    tAcc.completionTokens += compTok;
    tAcc.cachedTokens += cachedTok;
    tAcc.costTotal += cost;
    tAcc.durationTotalMs += dur;
    if (ts && (!tAcc.lastActiveAt || ts > tAcc.lastActiveAt)) tAcc.lastActiveAt = ts;

    const isSub = attr.scope === 'subkey' && Boolean(attr.subKeyId || attr.subKeyLabel);
    const memberKey = isSub ? (attr.subKeyId || `label:${attr.subKeyLabel}`) : 'team-parent';
    let mAcc = tAcc.members.get(memberKey);
    if (!mAcc) {
      mAcc = {
        memberKey,
        scope: isSub ? 'subkey' : 'team',
        subKeyId: isSub ? (attr.subKeyId || null) : null,
        label: isSub ? (attr.subKeyLabel || attr.subKeyId || 'member') : `${tAcc.teamName} (Parent Key)`,
        roleTag: isSub ? (attr.roleTag || 'employee') : 'team-parent',
        keyPrefix: attr.keyPrefix || attr.parentKeyPrefix || null,
        requests: 0,
        succeeded: 0,
        failed: 0,
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        costTotal: 0,
        durationTotalMs: 0,
        lastActiveAt: null,
        modelCounts: new Map()
      };
      tAcc.members.set(memberKey, mAcc);
    }
    mAcc.requests += 1;
    if (ok) mAcc.succeeded += 1;
    else mAcc.failed += 1;
    mAcc.promptTokens += promptTok;
    mAcc.completionTokens += compTok;
    mAcc.cachedTokens += cachedTok;
    mAcc.costTotal += cost;
    mAcc.durationTotalMs += dur;
    if (ts && (!mAcc.lastActiveAt || ts > mAcc.lastActiveAt)) mAcc.lastActiveAt = ts;
    if (modelLabel) {
      mAcc.modelCounts.set(modelLabel, (mAcc.modelCounts.get(modelLabel) || 0) + 1);
    }
  }

  const teams: TeamUsageOverview[] = Array.from(teamMap.values())
    .map((t) => {
      const members: TeamMemberUsageSummary[] = Array.from(t.members.values())
        .map((m) => ({
          memberKey: m.memberKey,
          scope: m.scope,
          subKeyId: m.subKeyId,
          label: m.label,
          roleTag: m.roleTag,
          keyPrefix: m.keyPrefix,
          requests: m.requests,
          succeeded: m.succeeded,
          failed: m.failed,
          successRate: m.requests > 0 ? Math.round((m.succeeded / m.requests) * 1000) / 10 : 0,
          promptTokens: m.promptTokens,
          completionTokens: m.completionTokens,
          cachedTokens: m.cachedTokens,
          totalTokens: m.promptTokens + m.completionTokens,
          costTotal: Math.round(m.costTotal * 1e6) / 1e6,
          avgDurationMs: m.requests > 0 ? Math.round(m.durationTotalMs / m.requests) : 0,
          lastActiveAt: m.lastActiveAt,
          topModels: Array.from(m.modelCounts.entries())
            .sort((a, b) => b[1] - a[1])
            .slice(0, 3)
            .map(([model, count]) => ({ model, count }))
        }))
        .sort((a, b) => b.requests - a.requests || a.label.localeCompare(b.label));

      return {
        teamId: t.teamId,
        teamName: t.teamName,
        teamSlug: t.teamSlug,
        parentKeyPrefix: t.parentKeyPrefix,
        requests: t.requests,
        succeeded: t.succeeded,
        failed: t.failed,
        successRate: t.requests > 0 ? Math.round((t.succeeded / t.requests) * 1000) / 10 : 0,
        promptTokens: t.promptTokens,
        completionTokens: t.completionTokens,
        cachedTokens: t.cachedTokens,
        totalTokens: t.promptTokens + t.completionTokens,
        costTotal: Math.round(t.costTotal * 1e6) / 1e6,
        avgDurationMs: t.requests > 0 ? Math.round(t.durationTotalMs / t.requests) : 0,
        lastActiveAt: t.lastActiveAt,
        memberCount: members.length,
        members
      };
    })
    .sort((a, b) => b.requests - a.requests || a.teamName.localeCompare(b.teamName));

  return {
    totalRecords: records.length,
    attributedRecords,
    unattributedRecords,
    teams
  };
}

// ---------------------------------------------------------------------------
// Health analysis — "is a chain member dead or silently skipped?"
// ---------------------------------------------------------------------------

export type ErrorClass = 'key_rejected' | 'out_of_funds' | 'usage_limit' | 'usage_error' | 'other';

export function errorClassFor(errorType: string | null | undefined): ErrorClass {
  switch (errorType) {
    case 'upstream_http_auth':
      return 'key_rejected';
    case 'upstream_http_payment_required':
      return 'out_of_funds';
    case 'upstream_http_quota':
    case 'upstream_http_rate_limit':
      return 'usage_limit';
    case 'upstream_http_invalid_request':
      return 'usage_error';
    default:
      return 'other';
  }
}

export interface ModelHealth {
  model: string;
  planned: number;
  answered: number;
  failed: number;
  skipped: number;
  skipReasons: Record<string, number>;
  errorTypes: Record<string, number>;
  /** Nonzero stable error-class counts over the window (§4.3). */
  errorClasses: Record<string, number>;
  answerRate: number;
  lastError: string | null;
  lastSeen: string | null;
  flags: string[];
}

export interface RouteHealth {
  routeId: string;
  trajectories: number;
  successes: number;
  successRate: number;
  winnerCounts: Record<string, number>;
  models: ModelHealth[];
}

export interface TrajectoryHealthReport {
  generatedAt: string;
  windowRecords: number;
  routes: RouteHealth[];
}

const MIN_OBSERVATIONS = 3;

export function analyzeTrajectories(records?: TrajectoryRecord[]): TrajectoryHealthReport {
  const window = (records ?? loadTrajectories()).slice(-200);

  const byRoute = new Map<string, TrajectoryRecord[]>();
  for (const record of window) {
    const key = record.routeId || '(direct)';
    const bucket = byRoute.get(key);
    if (bucket) bucket.push(record);
    else byRoute.set(key, [record]);
  }

  const routes: RouteHealth[] = [];
  for (const [routeId, group] of byRoute.entries()) {
    const winnerCounts: Record<string, number> = {};
    let successes = 0;

    interface Observation { at: number; outcome: 'answered' | 'failed' | 'skipped'; reason?: string; error?: string }
    const observations = new Map<string, Observation[]>();
    const configuredOrder: string[] = [];
    const everEligible = new Set<string>();

    const recordObs = (model: string, obs: Observation) => {
      const list = observations.get(model);
      if (list) list.push(obs);
      else observations.set(model, [obs]);
    };

    for (const record of group) {
      const ok = record.result?.status >= 200 && record.result.status < 300;
      if (ok) successes += 1;
      const winner = record.result?.answeredBy;
      if (winner) {
        const key = `${winner.provider}/${winner.model}`;
        winnerCounts[key] = (winnerCounts[key] || 0) + 1;
      }
      const at = Date.parse(record.timestamp) || 0;

      for (const model of record.chain?.configuredTargets || []) {
        if (!configuredOrder.includes(model)) configuredOrder.push(model);
      }
      for (const model of record.chain?.eligibleTargets || []) {
        everEligible.add(model);
      }
      for (const model of record.chain?.degradedTargets || []) {
        everEligible.add(model);
      }
      for (const excluded of record.chain?.excludedTargets || []) {
        recordObs(excluded.model, { at, outcome: 'skipped', reason: excluded.reason });
      }
      for (const stage of record.stages || []) {
        if (stage.outcome === 'answered') {
          recordObs(stage.targetModel, { at, outcome: 'answered' });
        } else if (stage.outcome === 'failed') {
          recordObs(stage.targetModel, {
            at,
            outcome: 'failed',
            error: stage.errorType || stage.errorMessage || 'unknown'
          });
        } else {
          recordObs(stage.targetModel, {
            at,
            outcome: 'skipped',
            reason: stage.skipReason || stage.errorType || 'unknown'
          });
        }
      }
    }

    const models: ModelHealth[] = [];
    for (const [model, obsList] of observations.entries()) {
      let answered = 0;
      let failed = 0;
      let skipped = 0;
      const skipReasons: Record<string, number> = {};
      const errorTypes: Record<string, number> = {};
      let lastError: string | null = null;
      let lastSeen: string | null = null;

      for (const obs of obsList) {
        if (obs.outcome === 'answered') answered += 1;
        else if (obs.outcome === 'failed') {
          failed += 1;
          const key = obs.error || 'unknown';
          errorTypes[key] = (errorTypes[key] || 0) + 1;
          lastError = key;
        } else {
          skipped += 1;
          const key = obs.reason || 'unknown';
          skipReasons[key] = (skipReasons[key] || 0) + 1;
        }
        if (!lastSeen || obs.at > Date.parse(lastSeen)) {
          lastSeen = obs.at > 0 ? new Date(obs.at).toISOString() : lastSeen;
        }
      }

      const attempted = answered + failed;
      const flags: string[] = [];

      const errorClasses: Record<string, number> = {};
      for (const key of Object.keys(errorTypes)) {
        const cls = errorClassFor(key);
        if (cls === 'other') continue;
        errorClasses[cls] = (errorClasses[cls] || 0) + errorTypes[key];
      }
      const lastErrorClass = errorClassFor(lastError);
      for (const cls of Object.keys(errorClasses)) {
        if (errorClasses[cls] >= 2 || cls === lastErrorClass) {
          flags.push(cls);
        }
      }

      if (attempted >= MIN_OBSERVATIONS && answered === 0) {
        flags.push('never_answers');
      }
      if (obsList.length >= MIN_OBSERVATIONS && skipped === obsList.length) {
        flags.push('always_skipped');
      }

      const attemptObs = obsList.filter((o) => o.outcome !== 'skipped');
      if (attemptObs.length >= 6) {
        const recent = attemptObs.slice(-20);
        const prior = attemptObs.slice(0, Math.max(0, attemptObs.length - recent.length));
        const recentRate = recent.filter((o) => o.outcome === 'failed').length / recent.length;
        const priorRate = prior.length >= 3
          ? prior.filter((o) => o.outcome === 'failed').length / prior.length
          : 0;
        if (recentRate >= 0.5 && recentRate >= Math.max(priorRate * 2, 0.5)) {
          flags.push('recent_error_spike');
        }
      }

      models.push({
        model,
        planned: obsList.length,
        answered,
        failed,
        skipped,
        skipReasons,
        errorTypes,
        errorClasses,
        answerRate: obsList.length > 0 ? Math.round((answered / obsList.length) * 1000) / 1000 : 0,
        lastError,
        lastSeen,
        flags
      });
    }

    for (const model of configuredOrder) {
      if (observations.has(model)) continue;
      models.push({
        model,
        planned: 0,
        answered: 0,
        failed: 0,
        skipped: 0,
        skipReasons: {},
        errorTypes: {},
        errorClasses: {},
        answerRate: 0,
        lastError: null,
        lastSeen: null,
        flags: everEligible.has(model) ? [] : ['missing_from_plan']
      });
    }

    models.sort((a, b) => {
      const ai = configuredOrder.indexOf(a.model);
      const bi = configuredOrder.indexOf(b.model);
      return (ai === -1 ? configuredOrder.length : ai) - (bi === -1 ? configuredOrder.length : bi);
    });

    routes.push({
      routeId,
      trajectories: group.length,
      successes,
      successRate: group.length > 0 ? Math.round((successes / group.length) * 1000) / 1000 : 0,
      winnerCounts,
      models
    });
  }

  routes.sort((a, b) => b.trajectories - a.trajectories);
  return {
    generatedAt: new Date().toISOString(),
    windowRecords: window.length,
    routes
  };
}

export interface PermanentModelErrorCandidate {
  routeId: string;
  model: string;
  consecutiveFailures: number;
  errorType: string;
  lastStatus: number | null;
  lastErrorPreview: string | null;
}

const PERMANENT_MODEL_ERROR_BODY_RE = /is not a valid model(?: id)?|requested model is not valid|model [^:]*not found|model .*does not exist|no such model|model_not_found|invalid[_\s-]?model/i;

function isPermanentModelFailureStage(stage: TrajectoryStage): boolean {
  if (stage.outcome !== 'failed') return false;
  if (stage.errorType === 'upstream_model_not_found' || stage.errorType === 'upstream_route_not_found') {
    return true;
  }
  const status = stage.status ?? 0;
  if (status === 404 || status === 400 || status === 422) {
    const text = `${stage.errorMessage || ''} ${stage.providerErrorPreview || ''}`;
    if (PERMANENT_MODEL_ERROR_BODY_RE.test(text)) return true;
  }
  return false;
}

/**
 * Detect chain members with `>= minFailures` consecutive permanent invalid-model
 * 400/404 failures and zero successes in the recent trajectory window, so
 * `/api/chain/recommendations` surfaces broken model IDs immediately without
 * waiting 24 hours.
 */
export function findPermanentModelErrors(
  records?: TrajectoryRecord[],
  minFailures = 3,
  clearedAtFor?: (routeId: string, model: string) => number | null
): PermanentModelErrorCandidate[] {
  const window = (records ?? loadTrajectories()).slice(-200);
  const threshold = Math.max(1, minFailures);
  const stateByKey = new Map<string, {
    routeId: string;
    model: string;
    consecutivePermanent: number;
    everSucceeded: boolean;
    errorType: string;
    lastStatus: number | null;
    lastErrorPreview: string | null;
  }>();

  for (const record of window) {
    const routeId = record.routeId || '(direct)';
    const recordTs = record.timestamp ? Date.parse(record.timestamp) : NaN;
    for (const stage of record.stages || []) {
      if (stage.outcome === 'skipped') continue;
      if (clearedAtFor && Number.isFinite(recordTs)) {
        const watermark = clearedAtFor(routeId, stage.targetModel);
        if (typeof watermark === 'number' && Number.isFinite(watermark) && recordTs <= watermark) {
          continue;
        }
      }
      const key = `${routeId}::${stage.targetModel}`;
      const cur = stateByKey.get(key) || {
        routeId,
        model: stage.targetModel,
        consecutivePermanent: 0,
        everSucceeded: false,
        errorType: 'upstream_model_not_found',
        lastStatus: null,
        lastErrorPreview: null
      };
      if (stage.outcome === 'answered') {
        cur.consecutivePermanent = 0;
        cur.everSucceeded = true;
      } else if (isPermanentModelFailureStage(stage)) {
        cur.consecutivePermanent += 1;
        cur.errorType = stage.errorType || 'upstream_model_not_found';
        cur.lastStatus = stage.status ?? null;
        cur.lastErrorPreview = stage.providerErrorPreview || stage.errorMessage || null;
      } else {
        // Non-permanent failure does not reset permanent failure history if
        // model never answered, nor does it increment permanent count.
      }
      stateByKey.set(key, cur);
    }
  }

  const results: PermanentModelErrorCandidate[] = [];
  for (const entry of stateByKey.values()) {
    if (!entry.everSucceeded && entry.consecutivePermanent >= threshold) {
      results.push({
        routeId: entry.routeId,
        model: entry.model,
        consecutiveFailures: entry.consecutivePermanent,
        errorType: entry.errorType,
        lastStatus: entry.lastStatus,
        lastErrorPreview: entry.lastErrorPreview
      });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------
// Tracker — built beside the request, flushed once via LogEntryTracker.onFinish
// ---------------------------------------------------------------------------

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

export function summarizeRequestBody(body: unknown): {
  requestJson: string;
  stream: boolean;
  modalities: string[];
  toolCallsRequested: number;
  messageCount: number;
  promptHash: string;
} {
  const record = asRecord(body) ?? {};
  const messages: unknown[] = Array.isArray(record.messages) ? record.messages : [];

  const sanitized = messages.map((msg) => {
    const msgRecord = asRecord(msg);
    const role = msgRecord && 'role' in msgRecord ? msgRecord.role : undefined;
    const content = msgRecord && 'content' in msgRecord ? msgRecord.content : undefined;
    if (typeof content === 'string') return { role, content };
    if (Array.isArray(content)) {
      return {
        role,
        content: content.map((part) => {
          const partRecord = asRecord(part);
          if (!partRecord || !('type' in partRecord)) return { omitted: true };
          const type = String(partRecord.type || '');
          if (type === 'text') {
            const text = 'text' in partRecord ? partRecord.text : undefined;
            return typeof text === 'string' ? { type: 'text', text } : { type: 'text', omitted: true };
          }
          return { type, omitted: true };
        })
      };
    }
    return { role, content };
  });

  const toolDeclarations: unknown[] = Array.isArray(record.tools) ? record.tools : [];
  const tools = toolDeclarations
    .map((tool) => {
      const toolRecord = asRecord(tool);
      const fn = toolRecord && 'function' in toolRecord ? asRecord(toolRecord.function) : null;
      const name = (fn && 'name' in fn ? fn.name : undefined)
        ?? (toolRecord && 'name' in toolRecord ? toolRecord.name : undefined);
      return typeof name === 'string' && name ? name : null;
    })
    .filter((name): name is string => name !== null);

  const requestJson = JSON.stringify({
    model: record.model,
    stream: Boolean(record.stream),
    tools,
    messages: sanitized
  });

  const modalities = new Set<string>(['text']);
  for (const msg of messages) {
    const msgRecord = asRecord(msg);
    const content = msgRecord && 'content' in msgRecord ? msgRecord.content : undefined;
    if (Array.isArray(content)) {
      for (const part of content) {
        const partRecord = asRecord(part);
        const type = String((partRecord && 'type' in partRecord ? partRecord.type : '') || '').toLowerCase();
        const mime = String((partRecord && 'mime_type' in partRecord ? partRecord.mime_type : '') || '').toLowerCase();
        if (type.includes('image')) modalities.add('image');
        else if (type.includes('audio')) modalities.add('audio');
        else if (type.includes('video')) modalities.add('video');
        else if (type === 'document' || mime.includes('pdf')) modalities.add('pdf');
      }
    }
  }

  return {
    requestJson,
    stream: Boolean(record.stream),
    modalities: Array.from(modalities),
    toolCallsRequested: tools.length,
    messageCount: messages.length,
    promptHash: sha256Hex(requestJson).slice(0, 16)
  };
}

/** Structural finish input — a finished `ExpertLog` is assignable to this. */
export interface TrajectoryFinishInput {
  timestamp?: string;
  durationMs?: number;
  ttftMs?: number;
  finishReason?: NormalizedFinishReason | null;
  status: number;
  errorType?: string;
  errorMessage?: string;
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  cacheWriteTokens?: number;
  costTotal?: number;
  costPrompt?: number;
  costCompletion?: number;
  costCached?: number;
  content?: string;
  thinking?: string;
  toolCalls?: { name: string; arguments: string }[];
}

function firstHeader(value: string | string[] | undefined): string {
  const single = Array.isArray(value) ? value[0] : value;
  return typeof single === 'string' ? single.trim() : '';
}

function headerLookup(
  headers: Record<string, string | string[] | undefined> | undefined,
  ...names: string[]
): string {
  if (!headers) return '';
  for (const name of names) {
    const direct = firstHeader(headers[name]);
    if (direct) return direct;
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) {
        const val = firstHeader(v);
        if (val) return val;
      }
    }
  }
  return '';
}

function normalizeClientLabel(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 64);
}

function clientFromReferer(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const firstSeg = parsed.pathname.split('/').filter(Boolean)[0];
    if (host === 'github.com' && firstSeg) {
      const secondSeg = parsed.pathname.split('/').filter(Boolean)[1];
      return normalizeClientLabel(secondSeg ? `${firstSeg}/${secondSeg}` : firstSeg);
    }
    return normalizeClientLabel(host);
  } catch {
    return normalizeClientLabel(trimmed);
  }
}

const GENERIC_SDK_PRODUCTS = new Set([
  'openai',
  'anthropic',
  'python-httpx',
  'python-requests',
  'httpx',
  'aiohttp',
  'node-fetch',
  'undici',
  'axios',
  'go-http-client'
]);

/**
 * Resolve who made this request.
 *
 * Priority order:
 *   1. `x-local-router-client` explicit header
 *   2. `X-Title` / `X-OpenRouter-Title` / `X-Client-Name` / `X-App-Name`
 *   3. `HTTP-Referer` / `Referer` (when present)
 *   4. Specific `User-Agent` product token (`pi`, `ainish-rag`, `curl`, ...)
 *   5. For generic SDK UAs (`OpenAI/Python 2.54.0`), enrich with `X-Stainless-*`
 *      headers when available so distinct runtimes don't collapse into bare `openai`.
 */
export function resolveTrajectoryClient(
  headerValue: string | string[] | undefined,
  userAgent: string | undefined,
  extraHeaders?: Record<string, string | string[] | undefined>
): { client: string; clientSource: TrajectoryClientSource; userAgent?: string } {
  const ua = typeof userAgent === 'string' ? userAgent.trim() : '';
  const uaField = ua ? { userAgent: ua } : {};

  const trimmedHeader = firstHeader(headerValue);
  if (trimmedHeader) {
    return { client: normalizeClientLabel(trimmedHeader), clientSource: 'header', ...uaField };
  }

  const titleHeader = headerLookup(
    extraHeaders,
    'x-title',
    'x-openrouter-title',
    'x-client-name',
    'x-app-name'
  );
  if (titleHeader) {
    return { client: normalizeClientLabel(titleHeader), clientSource: 'header', ...uaField };
  }

  const refererHeader = headerLookup(extraHeaders, 'http-referer', 'referer');
  if (refererHeader) {
    const label = clientFromReferer(refererHeader);
    if (label) {
      return { client: label, clientSource: 'header', ...uaField };
    }
  }

  if (ua) {
    const product = (/^([^\s/()]+)/.exec(ua) || [])[1];
    if (product) {
      const lowerProduct = product.toLowerCase();
      if (GENERIC_SDK_PRODUCTS.has(lowerProduct) && extraHeaders) {
        const stainlessLang = headerLookup(extraHeaders, 'x-stainless-lang').toLowerCase();
        const stainlessRuntime = headerLookup(extraHeaders, 'x-stainless-runtime').toLowerCase();
        const stainlessPkg = headerLookup(extraHeaders, 'x-stainless-package-version');
        if (stainlessLang) {
          const suffix = stainlessRuntime && stainlessRuntime !== stainlessLang
            ? `${stainlessLang}/${stainlessRuntime}`
            : stainlessLang;
          const label = stainlessPkg
            ? `${lowerProduct}-${suffix}/${stainlessPkg}`
            : `${lowerProduct}-${suffix}`;
          return { client: normalizeClientLabel(label), clientSource: 'header', userAgent: ua };
        }
      }
      return { client: lowerProduct, clientSource: 'user-agent', userAgent: ua };
    }
  }
  return { client: 'unknown', clientSource: 'unknown', ...uaField };
}

export function deriveShedding(
  presentedModel: string,
  answeredBy: { provider: string; model: string } | null,
  stages: TrajectoryStage[],
  chain: TrajectoryChain | null
): TrajectoryShedding | undefined {
  if (!answeredBy || !chain) return undefined;
  const winners = stages.filter((stage) => stage.outcome === 'answered');
  if (winners.length === 0) return undefined;
  const concrete = `${answeredBy.provider}/${answeredBy.model}`;
  const isAliasAnswer = presentedModel !== concrete
    && concrete !== `${answeredBy.provider}/${presentedModel}`;
  if (!isAliasAnswer) return undefined;
  return {
    from: presentedModel,
    to: concrete,
    attemptsBeforeAnswer: stages.filter(
      (stage) => stage.outcome !== 'answered' && stage.outcome !== 'skipped'
    ).length,
    excludedCount: chain.excludedTargets?.length ?? 0
  };
}

function computeTokensPerSecond(completionTokens: number, generationMs: number): number | undefined {
  if (!Number.isFinite(completionTokens) || completionTokens <= 0) return undefined;
  if (!Number.isFinite(generationMs) || generationMs <= 0) return undefined;
  const tps = completionTokens / (generationMs / 1000);
  if (!Number.isFinite(tps) || tps <= 0) return undefined;
  return Math.round(tps * 10) / 10;
}

export class TrajectoryTracker {
  private stages: TrajectoryStage[] = [];
  private chain: TrajectoryChain | null = null;
  private requestMeta: TrajectoryRecord['request'];
  private requestJson = '';
  private finished = false;
  constructor(
    private meta: {
      client: string;
      /** v2: where `client` came from. Defaults to 'header' for existing callers. */
      clientSource?: TrajectoryClientSource;
      /** v2: raw User-Agent for retroactive attribution. */
      userAgent?: string;
      /** v4: verified team/organization & employee/agent sub-key attribution. */
      attribution?: TrajectoryAttribution;
      presentedModel: string;
      routeKind: TrajectoryRecord['routeKind'];
      routeId?: string | null;
    },
    requestBody?: unknown
  ) {
    const summary = summarizeRequestBody(requestBody ?? {});
    this.requestJson = summary.requestJson;
    this.requestMeta = {
      stream: summary.stream,
      modalities: summary.modalities,
      toolCallsRequested: summary.toolCallsRequested,
      messageCount: summary.messageCount,
      promptHash: summary.promptHash
    };
  }

  public setChain(chain: TrajectoryChain | null): void {
    this.chain = chain;
  }

  /** A direct model attempt failed and the request cascaded into a fallback route. */
  public markCascade(routeId: string): void {
    this.meta.routeKind = 'direct+cascade';
    this.meta.routeId = routeId;
  }

  public addStage(stage: TrajectoryStage): void {
    this.stages.push(stage);
  }

  /** Flatten the tracker's view for debugging and tests. */
  public getStages(): TrajectoryStage[] {
    return this.stages.slice();
  }

  public finish(log: TrajectoryFinishInput): TrajectoryRecord | null {
    if (this.finished) return null;
    this.finished = true;

    const answered = this.stages.find((s) => s.outcome === 'answered');
    const answeredBy = answered
      ? { provider: answered.provider || 'unknown', model: answered.actualModel || answered.targetModel }
      : null;

    const durationMs = log.durationMs || 0;
    const completionTokens = log.completionTokens || 0;
    const ttftMs = typeof log.ttftMs === 'number' && Number.isFinite(log.ttftMs) && log.ttftMs >= 0
      ? Math.round(log.ttftMs)
      : undefined;
    const genWindowMs = ttftMs !== undefined && durationMs > ttftMs
      ? durationMs - ttftMs
      : durationMs;
    const tokensPerSecond = answered
      ? computeTokensPerSecond(completionTokens, genWindowMs > 0 ? genWindowMs : (answered.ms || 0))
      : undefined;
    const finishReason = log.finishReason !== undefined
      ? log.finishReason
      : (normalizeFinishReason(undefined, log.errorType) ?? (answered && log.status >= 200 && log.status < 300 ? 'stop' : null));

    if (answered) {
      if (ttftMs !== undefined) answered.ttftMs = ttftMs;
      if (tokensPerSecond !== undefined) answered.tokensPerSecond = tokensPerSecond;
      if (finishReason) answered.finishReason = finishReason;
      if (durationMs > 0 && (answered.ms === undefined || durationMs > answered.ms)) {
        answered.ms = durationMs;
      }
    }

    const record: TrajectoryRecord = {
      schema_version: TRAJECTORY_SCHEMA_VERSION,
      id: `traj-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
      timestamp: log.timestamp || new Date().toISOString(),
      durationMs,
      client: this.meta.client,
      clientSource: this.meta.clientSource ?? 'header',
      ...(this.meta.userAgent ? { userAgent: this.meta.userAgent } : {}),
      ...(this.meta.attribution ? { attribution: this.meta.attribution } : {}),
      presentedModel: this.meta.presentedModel,
      routeKind: this.meta.routeKind,
      routeId: this.meta.routeId ?? this.chain?.routeId ?? null,
      request: this.requestMeta,
      chain: this.chain,
      stages: this.stages,
      shedding: deriveShedding(this.meta.presentedModel, answeredBy, this.stages, this.chain),
      result: {
        status: log.status || 0,
        answeredBy,
        errorType: log.errorType || null,
        errorMessage: log.errorMessage ? scrubSensitiveText(log.errorMessage, PREVIEW_CHARS) : null,
        ...(ttftMs !== undefined ? { ttftMs } : {}),
        ...(tokensPerSecond !== undefined ? { tokensPerSecond } : {}),
        ...(finishReason !== undefined ? { finishReason } : {}),
        usage: {
          promptTokens: log.promptTokens || 0,
          completionTokens,
          cachedTokens: log.cachedTokens || 0,
          cacheWriteTokens: log.cacheWriteTokens || 0
        },
        cost: {
          total: log.costTotal || 0,
          prompt: log.costPrompt || 0,
          completion: log.costCompletion || 0,
          cached: log.costCached || 0
        }
      },
      receipts: {}
    };

    const requestReceipt = storeReceipt(this.requestJson);
    if (requestReceipt) record.receipts.request = requestReceipt;
    if (log.content) {
      const responseReceipt = storeReceipt(log.content);
      if (responseReceipt) record.receipts.response = responseReceipt;
    }
    if (log.thinking) {
      const thinkingReceipt = storeReceipt(log.thinking);
      if (thinkingReceipt) record.receipts.thinking = thinkingReceipt;
    }
    if (log.toolCalls && log.toolCalls.length > 0) {
      const toolCallsReceipt = storeReceipt(JSON.stringify(log.toolCalls, null, 2));
      if (toolCallsReceipt) record.receipts.toolCalls = toolCallsReceipt;
    }

    appendTrajectory(record);
    return record;
  }
}

export interface ModalityTrajectoryInput {
  modality: 'image' | 'video' | 'audio-tts' | 'audio-stt' | 'rerank' | 'extraction' | 'batch';
  endpointPath: string;
  presentedModel: string;
  routeId?: string | null;
  client: string;
  clientSource?: TrajectoryClientSource;
  userAgent?: string;
  attribution?: TrajectoryAttribution;
  status: number;
  durationMs: number;
  bytesOut?: number;
  answeredBy?: { provider: string; model: string } | null;
  errorType?: string | null;
  errorMessage?: string | null;
  stages: TrajectoryStage[];
}

/**
 * Record an encrypted v4 trajectory for non-chat modality endpoints
 * (`/v1/images`, `/v1/videos`, `/v1/audio/*`, `/v1/rerank`, `/v1/extractions`,
 * `/v1/batches`). Stores metadata and scrubbed errors only — never raw binary
 * media bytes or secret headers.
 */
export function recordModalityTrajectory(input: ModalityTrajectoryInput): TrajectoryRecord {
  const durationMs = Math.max(0, Math.round(input.durationMs || 0));
  const ok = input.status >= 200 && input.status < 300;
  const record: TrajectoryRecord = {
    schema_version: TRAJECTORY_SCHEMA_VERSION,
    id: `traj-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    timestamp: new Date().toISOString(),
    durationMs,
    client: input.client || 'unknown',
    clientSource: input.clientSource ?? 'unknown',
    ...(input.userAgent ? { userAgent: input.userAgent } : {}),
    ...(input.attribution ? { attribution: input.attribution } : {}),
    presentedModel: input.presentedModel || input.endpointPath,
    routeKind: 'modality',
    routeId: input.routeId ?? null,
    modality: input.modality,
    ...(typeof input.bytesOut === 'number' && input.bytesOut >= 0 ? { bytesOut: input.bytesOut } : {}),
    request: {
      stream: false,
      modalities: [input.modality],
      toolCallsRequested: 0,
      messageCount: 0,
      promptHash: crypto.createHash('sha256').update(`${input.modality}|${input.endpointPath}|${input.presentedModel}`).digest('hex').slice(0, 16)
    },
    chain: null,
    stages: input.stages,
    result: {
      status: input.status,
      answeredBy: input.answeredBy ?? null,
      errorType: ok ? null : (input.errorType || 'modality_upstream_error'),
      errorMessage: input.errorMessage ? scrubSensitiveText(input.errorMessage, PREVIEW_CHARS) : null,
      finishReason: ok ? 'stop' : 'error',
      usage: {
        promptTokens: 0,
        completionTokens: 0,
        cachedTokens: 0,
        cacheWriteTokens: 0
      },
      cost: {
        total: 0,
        prompt: 0,
        completion: 0,
        cached: 0
      }
    },
    receipts: {}
  };
  appendTrajectory(record);
  return record;
}
