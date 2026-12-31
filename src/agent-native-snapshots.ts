import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/**
 * Reversible native-configuration snapshots for Local Router's managed CLI
 * harnesses (Codex CLI, Hermes Agent, pi CLI).
 *
 * Security invariant: this store records ONLY non-secret routing identifiers
 * (provider name, model id, non-secret base_url/api_mode). API keys, OAuth
 * tokens, cookies, and headers are NEVER persisted here.
 */

export type CodexNativeSnapshot = {
  hadModelProvider: boolean;
  modelProvider: string | null;
  hadModel: boolean;
  model: string | null;
  capturedAt: string;
};

export type HermesModelSnapshot = {
  hadModelBlock: boolean;
  provider: string | null;
  defaultModel: string | null;
  baseUrl: string | null;
  apiMode: string | null;
  capturedAt: string;
};

export type PiNativeSnapshot = {
  hadDefaultProvider: boolean;
  defaultProvider: string | null;
  hadDefaultModel: boolean;
  defaultModel: string | null;
  capturedAt: string;
};

export type HarnessNativeSnapshots = {
  version: 1;
  codex?: CodexNativeSnapshot;
  hermes?: {
    root?: HermesModelSnapshot;
    profiles?: Record<string, HermesModelSnapshot>;
  };
  pi?: PiNativeSnapshot;
};

const SNAPSHOT_FILENAME = 'harness-native-snapshots.json';
const ISOLATED_SNAPSHOT_FILENAME = '.local-router-native-snapshot.json';

/**
 * Resolve where snapshots live.
 *
 * In production (no isolated harness directory override), snapshots live under
 * `~/.config/local-router/harness-native-snapshots.json` so harness config
 * folders (`~/.codex`, `~/.hermes`, `~/.pi/agent`) stay completely free of
 * extra metadata files. When a caller passes an isolated harness directory
 * (e.g. a temp dir in unit tests) without `homeDir` or `snapshotPath`, keep
 * the snapshot inside that isolated dir so tests never touch the operator's
 * real `~/.config/local-router`.
 */
export function resolveNativeSnapshotPath(opts?: {
  snapshotPath?: string;
  homeDir?: string;
  isolatedDir?: string;
}): string {
  if (opts?.snapshotPath && opts.snapshotPath.trim()) {
    return path.resolve(opts.snapshotPath);
  }
  if (opts?.homeDir && opts.homeDir.trim()) {
    return path.join(path.resolve(opts.homeDir), '.config', 'local-router', SNAPSHOT_FILENAME);
  }
  if (opts?.isolatedDir && opts.isolatedDir.trim()) {
    return path.join(path.resolve(opts.isolatedDir), ISOLATED_SNAPSHOT_FILENAME);
  }
  return path.join(os.homedir(), '.config', 'local-router', SNAPSHOT_FILENAME);
}

export function loadNativeSnapshots(snapshotFilePath: string): HarnessNativeSnapshots {
  try {
    if (!fs.existsSync(snapshotFilePath)) {
      return { version: 1 };
    }
    const raw = fs.readFileSync(snapshotFilePath, 'utf8');
    if (!raw.trim()) return { version: 1 };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { version: 1 };
    }
    return {
      version: 1,
      ...(parsed.codex && typeof parsed.codex === 'object' ? { codex: parsed.codex } : {}),
      ...(parsed.hermes && typeof parsed.hermes === 'object' ? { hermes: parsed.hermes } : {}),
      ...(parsed.pi && typeof parsed.pi === 'object' ? { pi: parsed.pi } : {})
    };
  } catch {
    return { version: 1 };
  }
}

export function saveNativeSnapshots(snapshotFilePath: string, data: HarnessNativeSnapshots): void {
  const hasAny = Boolean(
    data.codex ||
    data.pi ||
    (data.hermes && (data.hermes.root || (data.hermes.profiles && Object.keys(data.hermes.profiles).length > 0)))
  );
  if (!hasAny) {
    try {
      if (fs.existsSync(snapshotFilePath)) {
        fs.rmSync(snapshotFilePath, { force: true });
      }
    } catch {
      // Non-fatal if already removed.
    }
    return;
  }

  fs.mkdirSync(path.dirname(snapshotFilePath), { recursive: true, mode: 0o700 });
  const tmpPath = `${snapshotFilePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, snapshotFilePath);
  try {
    fs.chmodSync(snapshotFilePath, 0o600);
  } catch {
    // Windows NTFS ignores POSIX mode bits.
  }
}
