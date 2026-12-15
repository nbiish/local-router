# Memory: Providers Cross-Search & Connected-Only Live Refresh

- **Date (UTC):** 2026-12-15
- `POST /api/refresh-endpoint-models` accepts `{ connectedOnly: true }` to refresh only providers where `providerHasConfiguredKey(name)` is true (keyed static/custom providers, authenticated OAuth providers, Ollama, and local loopback services) without wiping curated selections or overwriting an existing cache section on transient upstream failure.
- `fetchProviderEndpointModels` must pass `{ includeCache: source !== 'live' }` to `providerRegistryModels` so live refreshes remove retired upstream models instead of re-injecting stale rows from `endpointModelsCache`.
- `src/providers/groq.ts` must read `LOCALROUTER_GROQ_API_KEY || GROQ_API_KEY` because UI/PQC key saves populate the `LOCALROUTER_`-prefixed env var.
- On Windows (`node --test`), integration test mock HTTP servers must send `Connection: close` and call `server.closeAllConnections?.()` before `close()`, attach `once(child, 'exit')` before `child.kill('SIGTERM')`, use `{ ref: false }` on teardown delays, and stub `setTimeout`/`setInterval` inside `vm.runInContext` blocks to prevent indefinite event-loop/teardown hangs.
- `ws` was bumped to `8.23.2` in `package-lock.json` (`d2723ad`) to fix `GHSA-37g9-w4hg-h9qr` (`npm audit --audit-level=high` clean).
