# Memory: Providers Cross-Search & Connected-Only Live Refresh

- **Date (UTC):** 2026-12-15
- `POST /api/refresh-endpoint-models` accepts `{ connectedOnly: true }` to refresh only providers where `providerHasConfiguredKey(name)` is true (keyed static/custom providers, authenticated OAuth providers, Ollama, and local loopback services) without wiping curated selections or overwriting an existing cache section on transient upstream failure.
- `fetchProviderEndpointModels` must pass `{ includeCache: source !== 'live' }` to `providerRegistryModels` so live refreshes remove retired upstream models instead of re-injecting stale rows from `endpointModelsCache`.
- `src/providers/groq.ts` must read `LOCALROUTER_GROQ_API_KEY || GROQ_API_KEY` because UI/PQC key saves populate the `LOCALROUTER_`-prefixed env var.
