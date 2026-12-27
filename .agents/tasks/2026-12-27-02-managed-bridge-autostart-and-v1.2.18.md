# Task: Managed Bridge Auto-Resume, Status Sync, and v1.2.18 Release

- **Branch:** `fix/managed-bridge-autostart-v1218`
- **Plan:** `.agents/plans/2026-12-27-02-managed-bridge-autostart-and-v1.2.18.md`
- **Status:** Ready for PR & release
- **Scope:**
  - `src/bridge-tunnel.ts`: Added non-secret `bridge-state.json` (`0600`) `autoStart` preference, `publicUrl`/`tunnelHostname`/`inferenceEndpoint`/`autoStart` reporting in `getBridgeTunnelStatus()`, one-click lease refresh & ML-KEM-768 tunnel token provisioning inside `startBridgeTunnel()`, `bridgeActive: true/false` control-plane heartbeat sync, `stopBridgeTunnel({ preserveAutoStart })`, and `maybeAutoStartManagedBridge(port)`.
  - `src/index.ts`: Wired `maybeAutoStartManagedBridge(PORT)` on server boot and `stopBridgeTunnel({ preserveAutoStart: true, syncControlPlane: false })` in `installShutdown` `onDrain`.
  - `src/ui/pages/account.ts`: Displayed auto-resume status in Bridge & Tunnel card and refreshed Tied Machines on start/stop.
  - `tests/bridge-tunnel.test.mjs`: Added unit tests covering `bridge-state.json` persistence, graceful-shutdown preservation vs explicit stop, and status metadata.
  - Version bumped to `1.2.18` across `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and `.github/workflows/desktop-release.yml`.
- **Verification:** `npm run build` (`tsc`) exited 0; targeted 41-test suite (`bridge-tunnel`, `inbound-auth.integration`, `purpose-fallback-routes`, `team-scoped-subkeys`, `ui-page-scripts-parse`) passed 41/41.
