import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface PqcPathOptions {
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  bundleDir?: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
}

export interface MacRemovableCheckOptions {
  platform?: NodeJS.Platform;
  lstat?: (p: string) => { isSymbolicLink: () => boolean };
  readlink?: (p: string) => string;
}

/**
 * Detect whether `targetPath` lies on a macOS removable/external volume
 * (`/Volumes/...`) — either directly OR through ANY symlinked ancestor
 * directory (e.g. `~/.gemini/antigravity/bin` when `~/.gemini` symlinks to
 * `/Volumes/<drive>/...`) — WITHOUT calling `stat`/`realpath`/`open` on the
 * `/Volumes/...` target.
 *
 * Walking ancestors with `lstatSync` + `readlinkSync` touches only the local
 * APFS root volume, avoiding macOS `kTCCServiceSystemPolicyRemovableVolumes`
 * permission prompts during path inspection.
 */
export function isPathOnMacRemovableVolumeNoTraverse(
  targetPath: string,
  opts: MacRemovableCheckOptions = {}
): boolean {
  const platform = opts.platform ?? process.platform;
  if (platform !== 'darwin') return false;
  const trimmed = String(targetPath || '').trim();
  if (!trimmed) return false;
  const normalized = path.posix.resolve(trimmed);
  if (/^\/Volumes(?:\/|$)/i.test(normalized)) return true;

  const lstatFn = opts.lstat ?? fs.lstatSync;
  const readlinkFn = opts.readlink ?? fs.readlinkSync;
  const parts = normalized.split('/').filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    try {
      const st = lstatFn(acc);
      if (st && typeof st.isSymbolicLink === 'function' && st.isSymbolicLink()) {
        const rawTarget = readlinkFn(acc);
        const resolvedTarget = path.posix.isAbsolute(rawTarget)
          ? path.posix.normalize(rawTarget)
          : path.posix.resolve(path.posix.dirname(acc), rawTarget);
        if (/^\/Volumes(?:\/|$)/i.test(resolvedTarget)) {
          return true;
        }
      }
    } catch (err: any) {
      const code = String(err?.code || '');
      // EPERM/EACCES on an unreadable component fails closed so we prefer
      // verified local-disk paths; ENOENT/ENOTDIR means the path isn't present.
      if (code === 'EPERM' || code === 'EACCES') return true;
      break;
    }
  }
  return false;
}

/**
 * Strip `/Volumes/...` and symlink-to-`/Volumes/...` directories from a POSIX
 * `PATH` string on macOS so spawned shells (`/bin/sh`, `/usr/bin/env`) and
 * helper CLIs never traverse removable drives during command lookup.
 */
export function stripMacRemovablePathEntries(
  rawPath: string | undefined,
  opts: MacRemovableCheckOptions = {}
): string {
  const platform = opts.platform ?? process.platform;
  const str = String(rawPath || '');
  if (platform !== 'darwin' || !str) return str;
  return str
    .split(':')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !isPathOnMacRemovableVolumeNoTraverse(entry, opts))
    .join(':');
}

/**
 * Resolve a platform-appropriate PATH for spawned PQC child processes.
 * Preserves the operator's PATH entries first, then appends standard user and
 * system tool directories when absent — GUI desktop launches (macOS
 * LaunchServices, Windows Start Menu, Linux desktop files) frequently inherit
 * a minimal PATH that omits `~/.local/bin`, `/opt/homebrew/bin`, or
 * `%LOCALAPPDATA%\local-router\bin` where `pqc-secrets` and `uv` live.
 */
export function defaultChildPathEnv(options: Pick<PqcPathOptions, 'env' | 'homeDir' | 'platform'> = {}): string {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const isWindows = platform === 'win32';
  const delimiter = isWindows ? ';' : ':';
  const home = options.homeDir || env.HOME || env.USERPROFILE || os.homedir();

  const existing = (env.PATH || '')
    .split(delimiter)
    .map((entry) => entry.trim())
    .filter((entry) => {
      if (!entry) return false;
      if (platform === 'darwin' && isPathOnMacRemovableVolumeNoTraverse(entry, { platform })) {
        return false;
      }
      return true;
    });

  const defaults = isWindows
    ? (() => {
        const root = env.SystemRoot || 'C:\\Windows';
        const localAppData = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
        return [
          path.win32.join(home, '.local', 'bin'),
          path.win32.join(localAppData, 'local-router', 'bin'),
          path.win32.join(home, '.cargo', 'bin'),
          `${root}\\System32`,
          root,
          `${root}\\System32\\Wbem`
        ];
      })()
    : [
        path.posix.join(home, '.local', 'bin'),
        path.posix.join(home, '.local', 'share', 'local-router', 'bin'),
        path.posix.join(home, '.cargo', 'bin'),
        '/opt/homebrew/bin',
        '/opt/homebrew/sbin',
        '/usr/local/bin',
        '/usr/bin',
        '/bin'
      ];

  const merged: string[] = [];
  const seen = new Set<string>();
  for (const dir of [...existing, ...defaults]) {
    if (!dir) continue;
    const key = isWindows ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(dir);
  }
  return merged.join(delimiter);
}

function isExecutableRegularFile(candidate: string, isWindows: boolean): boolean {
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return false;
    fs.accessSync(candidate, isWindows ? fs.constants.F_OK : fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function ensureBundledExecutableBits(candidate: string, isWindows: boolean): void {
  if (isWindows) return;
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isFile()) return;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
    } catch {
      fs.chmodSync(candidate, 0o755);
    }
    const nativeSibling = path.posix.join(path.posix.dirname(candidate), 'pqc-secrets.darwin-arm64');
    if (fs.existsSync(nativeSibling)) {
      try {
        fs.accessSync(nativeSibling, fs.constants.X_OK);
      } catch {
        fs.chmodSync(nativeSibling, 0o755);
      }
    }
  } catch {
    /* non-fatal: fall through to standard executability check */
  }
}

/**
 * Locate the pqc-secrets entry point, platform-aware.
 *
 * `bin/pqc-secrets` is a dispatch wrapper: it execs the native Rust binary
 * (`bin/pqc-secrets.darwin-arm64`) on macOS arm64 and otherwise delegates to the Python
 * engine (`.agents/skills/pqc-secrets/scripts/pqc_secrets.py`) via `uv run`. On Windows we
 * look for `bin/pqc-secrets.cmd` / `.bat` / `.exe` (then the extensionless name);
 * executability on Windows is determined by PATHEXT, not the POSIX exec bit, so we use F_OK
 * there. On POSIX we keep the X_OK check.
 *
 * Search order (all candidates must resolve to an existing regular file):
 *   1. Explicit `PQC_SECRETS_BIN` env override (absolute path only; fails closed if invalid).
 *   2. Repo / bundled server `bin/` directories (`../bin`, `./bin`, `<cwd>/bin`).
 *   3. Standard user tool directories (`~/.local/bin`, `~/.local/share/local-router/bin`,
 *      `~/.cargo/bin`, Windows `%LOCALAPPDATA%\local-router\bin`, Homebrew / `/usr/local/bin`)
 *      and absolute directories from `defaultChildPathEnv()` — required when running as a
 *      packaged desktop bundle (`local-router-server.cjs`) outside a repo checkout.
 */
export function getPqcBinPath(options: PqcPathOptions = {}): string {
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const isWindows = platform === 'win32';
  const pathLib = isWindows ? path.win32 : path.posix;
  const delimiter = isWindows ? ';' : ':';
  const home = options.homeDir || env.HOME || env.USERPROFILE || os.homedir();
  const bundleDir = options.bundleDir || __dirname;
  const cwd = options.cwd || process.cwd();

  const explicit = String(env.PQC_SECRETS_BIN || '').trim();
  if (explicit) {
    if (!pathLib.isAbsolute(explicit)) return '';
    return isExecutableRegularFile(explicit, isWindows) ? explicit : '';
  }

  const baseNames = isWindows
    ? ['pqc-secrets.cmd', 'pqc-secrets.bat', 'pqc-secrets.exe', 'pqc-secrets']
    : ['pqc-secrets'];

  const rawRoots: string[] = [
    pathLib.resolve(bundleDir, '..', 'bin'),
    pathLib.resolve(bundleDir, 'bin'),
    pathLib.resolve(cwd, 'bin'),
    pathLib.join(home, '.local', 'bin'),
    pathLib.join(home, '.local', 'share', 'local-router', 'bin'),
    pathLib.join(home, '.cargo', 'bin')
  ];
  if (isWindows) {
    const localAppData = env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local');
    rawRoots.push(path.win32.join(localAppData, 'local-router', 'bin'));
  }
  for (const dir of defaultChildPathEnv({ env, homeDir: home, platform }).split(delimiter)) {
    const trimmed = dir.trim();
    if (!trimmed || !pathLib.isAbsolute(trimmed)) continue;
    rawRoots.push(trimmed);
  }

  const bundledBinRoot = pathLib.resolve(bundleDir, 'bin');
  const seenRoots = new Set<string>();
  const deferredRemovableCandidates: string[] = [];
  for (const root of rawRoots) {
    const key = isWindows ? root.toLowerCase() : root;
    if (seenRoots.has(key)) continue;
    seenRoots.add(key);
    if (platform === 'darwin' && isPathOnMacRemovableVolumeNoTraverse(root, { platform })) {
      for (const base of baseNames) {
        deferredRemovableCandidates.push(pathLib.join(root, base));
      }
      continue;
    }
    for (const base of baseNames) {
      const candidate = pathLib.join(root, base);
      if (platform === 'darwin' && isPathOnMacRemovableVolumeNoTraverse(candidate, { platform })) {
        deferredRemovableCandidates.push(candidate);
        continue;
      }
      if (root === bundledBinRoot) {
        ensureBundledExecutableBits(candidate, isWindows);
      }
      if (isExecutableRegularFile(candidate, isWindows)) {
        return candidate;
      }
    }
  }
  for (const candidate of deferredRemovableCandidates) {
    if (isExecutableRegularFile(candidate, isWindows)) {
      return candidate;
    }
  }
  return '';
}
