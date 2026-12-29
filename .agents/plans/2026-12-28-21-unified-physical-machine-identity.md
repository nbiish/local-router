# Plan: Physical Machine Identity Unification Across Terminal Environments (Windows / PowerShell / WSL / macOS / Linux)

- **Date (UTC):** `2026-12-28-21`
- **Branch:** `feat/unified-physical-machine-identity`
- **Base:** `origin/main`

## Threat Model
On a single Windows computer, running Local Router in PowerShell/Desktop App (`process.platform === 'win32'`) hashed Windows's `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid` and stored `device-pqc-identity.json` / `account-lease.json` under `%USERPROFILE%\.config\local-router`, whereas running `local-router` inside WSL (`process.platform === 'linux'`) hashed Linux's per-distro `/etc/machine-id` and stored a second identity under `~/.config/local-router`. That caused one physical PC to consume 2+ account machine slots (critical on Free's 3-machine and Pro's 10-machine limits) and left WSL with a stale/different tier lease.
Security invariants preserved:
- Raw hardware UUIDs (`MachineGuid`, `IOPlatformUUID`, `/etc/machine-id`) are NEVER written to disk, logged, or transmitted — only their one-way domain-separated SHA3-256 digest (`lr-hw-machine-v1|<id>`).
- Host interop is strictly opt-outtable (`LOCAL_ROUTER_HOST_INTEROP=0`) and automatically disabled when `LOCAL_ROUTER_CONFIG_DIR` or an overridden `HOME` isolates a test/sandbox process.
- All Windows host paths converted from `%USERPROFILE%` into WSL `/mnt/<drive>/...` are validated as existing absolute paths before reading or writing (zero shell interpolation, `spawnSync` with argv arrays only).

## Scope
1. **`src/pqc-entitlement.ts`:**
   - Add pure, testable environment & WSL host-interop helpers:
     - `detectWslFromSignals({ platform, env, procVersion, osRelease })` & `isRunningInWsl()`
     - `parseWindowsMachineGuid(regOutput)` & `readWindowsHostMachineGuidFromWsl()` (invokes `/mnt/c/Windows/System32/reg.exe` or `reg.exe` via argv array)
     - `windowsPathToWslMountPath(winPath, mountRoot)` & `resolveWindowsHostLocalRouterDirFromWsl()` (resolves `%USERPROFILE%\.config\local-router` without shell injection)
     - `resolveAccountIdentityDir()` (on WSL when not isolated and `LOCAL_ROUTER_HOST_INTEROP !== '0'`, prefers the shared Windows host `.config/local-router` dir whenever it already holds an identity/lease or when no local WSL lease exists yet — unifying Desktop App, PowerShell, CMD, Git Bash, and all WSL distros under ONE ML-KEM-768 keypair and ONE ML-DSA-65 lease)
     - `detectRuntimeEnvironment()` (`windows-desktop`, `windows-powershell`, `windows-cmd`, `windows-gitbash`, `wsl`, `macos-desktop`, `macos-cli`, `linux-desktop`, `linux-cli`) & canonical physical `defaultPlatformName()` (`'windows'` on WSL when Windows host interop is active)
     - `resetMachineIdentityCachesForTests()`
   - Harden `readRawHardwareMachineId()`: macOS tries `/usr/sbin/ioreg` + `ioreg`; Windows tries `%SystemRoot%\System32\reg.exe` + `reg`; WSL resolves Windows host `MachineGuid` first before falling back to `/etc/machine-id`; Linux falls back to `/sys/class/dmi/id/product_uuid` when `/etc/machine-id` is absent.
   - Expose `hostPlatform`, `runtimeEnvironment`, and `sharedHostIdentity` in `AccountLeaseStatus` (`evaluateAccountLeaseStatus()`).
2. **`src/routes/config-api.ts` & `bin/localrouter.js` & `src/ui/pages/account.ts`:**
   - Default `clientKind` in `/api/account/pair` to `'desktop'` when `LOCAL_ROUTER_BUNDLED_VERSION` is set (bundled Desktop App) and `'cli'` otherwise.
   - Surface `hostPlatform`, `runtimeEnvironment`, and `sharedHostIdentity` in `localrouter account status` and `/config/account` Tied Machines guidance (*"Counts physical machines — Desktop App, PowerShell, CMD, Git Bash, and WSL on the same computer share one slot."*).
3. **Tests (`tests/machine-identity-wsl-interop.test.mjs`):**
   - Prove byte-for-byte identical `machineIdHash` across Windows PowerShell, CMD, Git Bash, Desktop App, and WSL (both interactive and SSH/systemd without `WSL_DISTRO_NAME`).
   - Prove `windowsPathToWslMountPath` safely translates `C:\Users\...` and rejects invalid/traversal inputs.
   - Prove `resolveAccountIdentityDir` prefers shared host identity when present, falls back cleanly when `LOCAL_ROUTER_HOST_INTEROP=0` or `LOCAL_ROUTER_CONFIG_DIR` is pinned, and never breaks existing WSL-only leases.
   - Prove `detectRuntimeEnvironment` differentiates Desktop App, PowerShell, CMD, Git Bash, WSL, macOS, and Linux accurately while mapping all Windows environments to physical `hostPlatform: 'windows'`.

## Verification Plan
- `npm run build && npm run build:desktop-server`
- `node --test tests/machine-identity-wsl-interop.test.mjs tests/pqc-entitlement.test.mjs tests/ui-page-scripts-parse.test.mjs tests/desktop-bundle-smoke.test.mjs`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- Push branch and open PR to `main` (do not self-merge); verify CI passes.
