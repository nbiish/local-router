# Managed Bridge Auto-Resume, Status Sync, and v1.2.18 Release

## Objective
Fix four real-world Business/Pro HTTPS bridge lifecycle gaps caught during live E2E verification of `https://inference.local-router.com/v1`:
1. **Auto-resume on launch/update:** Persist a non-secret `autoStart` flag in `bridge-state.json` (`0600`) when a managed `named-token` bridge starts (cleared on explicit stop, preserved on graceful process shutdown) and auto-start it on server boot when PQC lease & saved token allow.
2. **One-click auto-provision on `POST /api/bridge/start`:** When paired and no `cloudflared-bridge.token` is saved yet (and `mode !== 'quick'`), refresh the ML-DSA-65 lease first so `local-router.com` auto-provisions the dedicated Cloudflare Tunnel and unwraps `wrappedTunnelToken` before spawning `cloudflared`.
3. **Sync `bridgeActive: true/false` to `local-router.com`:** Best-effort lease refresh after `POST /api/bridge/start` and `POST /api/bridge/stop` (and on auto-start) so `/dashboard` and `/config/account` reflect real-time online bridge state.
4. **Surface `publicUrl` + `tunnelHostname` + `autoStart` in `GET /api/bridge/status`:** Populate `publicUrl` (`inferenceEndpoint` or `https://<tunnelHostname>`) for `named-token` mode and show auto-resume status in `/config/account`.
5. **Release `v1.2.18`:** Bump package, Tauri, Cargo, and release workflow default version to `1.2.18`.

## Threat Model
We are protecting the operator's `cloudflared` tunnel connector token (`0600`, never placed in argv or logs), PQC lease validation (fail closed on free tier, revoked devices, or cloned hardware hashes), and loopback-only admin surface. `bridge-state.json` stores only `{ autoStart: boolean, updatedAt: string }` (zero secrets). Auto-start runs strictly through `canStartRemoteBridge()` and skips under `NODE_ENV=test` or `LOCAL_ROUTER_DISABLE_BRIDGE_AUTOSTART=1`.

## Verification Plan
- `npm run build`
- `node --test tests/bridge-tunnel.test.mjs tests/cli-auto-bridge.test.mjs tests/team-scoped-subkeys.test.mjs tests/pqc-entitlement.test.mjs`
- Isolated full test suite check (`HOME` temp dir) + CI green on PR + release `v1.2.18` installed and live-verified over `https://inference.local-router.com/v1`.
