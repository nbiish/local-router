# Local Router

![Local Router — One localhost port. Every model. Post-quantum key security.](docs/media/local-router-hero.jpg)

One localhost port. Every model. **Post-quantum secured for every provider.**

Local Router is a local Ollama-compatible and OpenAI-compatible model router for VS Code, Copilot Chat, Continue, Cline, Roo Code, Claude Code, Codex, Hermes, pi, and any AI tool that can point at `localhost`.

It runs on Ollama's default port (`http://127.0.0.1:11434`), proxies **9/9 discovered upstream modalities** (chat, responses, messages, completions, embeddings, decisions, batches, images, videos, and extractions) across **23+ providers**, and seals every provider API key inside a local **FIPS 203 ML-KEM-768 + AES-256-GCM** post-quantum vault — never plaintext in `.env`, git, or cloud servers.

> **Why it matters:** AI agents juggle dozens of provider keys across machines. With harvest-now, decrypt-later threats escalating in the post-quantum era, Local Router pairs **ML-KEM-768 + AES-256-GCM** key custody with **FIPS 204 ML-DSA-65** signed device leases and **SHA3-256** account binding — free on localhost forever, with optional zero-knowledge multi-device sync and managed HTTPS bridges at [local-router.com](https://local-router.com?utm_source=github-readme&utm_medium=readme&utm_campaign=pqc-2026-12&utm_content=top-banner).

<div align="center">
  <hr width="50%">
  <h3>Support This Project</h3>
  <table style="border: none; border-collapse: collapse;">
    <tr style="border: none;">
      <td align="center" style="border: none; vertical-align: middle; padding: 20px;">
        <h4>Stripe</h4>
        <img src="assets/qr-stripe-donation.png" alt="Scan to donate" width="180"/>
        <p><a href="https://raw.githubusercontent.com/nbiish/license-for-all-works/8e9b73b269add9161dc04bbdd79f818c40fca14e/qr-stripe-donation.png">Donate via Stripe</a></p>
      </td>
      <td align="center" style="border: none; vertical-align: middle; padding: 20px;">
        <a href="https://www.buymeacoffee.com/nbiish">
          <img src="assets/buy-me-a-coffee.svg" alt="Buy me a coffee" />
        </a>
      </td>
    </tr>
  </table>
  <hr width="50%">
</div>

## Vision

Local Router is an Ollama-compatible drop-in replacement proxy with open routing logic. The goal is not to copy Ollama's code or brand; the goal is to keep the same local-first ease: point tools at `http://127.0.0.1:11434`, keep your workflows, and let Local Router route across explicit provider models, fallback chains, and transparent local router policies.

The project identity should grow around an original cool, cutesy cyberpunk Anishinaabe character and visual language. The app still needs to stay practical and readable, but the project should have personality: memorable docs, friendly local setup, and routing tools that feel open enough for anyone to inspect, tune, and improve.

## Why

Most AI coding tools already know how to talk to Ollama or an OpenAI-compatible API. Local Router uses that compatibility layer as a universal local gateway:

- Replace an Ollama endpoint without replacing your tools.
- Route one tool surface across many hosted providers.
- Present readable model aliases instead of raw provider model IDs.
- Create `local-router/<name>` fallback chains and re-shape them live from the config UI.
- Keep provider keys in memory through the local config UI.
- Inspect and improve routing behavior through open local logic instead of opaque hosted router defaults.

## Endpoints

Default base URL:

```text
http://127.0.0.1:11434
```

OpenAI-compatible clients:

```text
http://127.0.0.1:11434/v1
```

Ollama-compatible clients:

```text
http://127.0.0.1:11434
```

Configuration UI:

```text
http://127.0.0.1:11434/config
```

## Decision Models (System One / Jev)

Local Router also proxies **typed decision models** — calibrated, structured
answers instead of generated prose. Three equivalent paths accept the TypeSafe
System One contract (`{model, state, questions}`) and answer `{model, answers,
usage}`:

```text
POST http://127.0.0.1:11434/api/alpha/decisions
POST http://127.0.0.1:11434/v1/decisions
POST http://127.0.0.1:11434/decisions
```

```bash
curl -s http://127.0.0.1:11434/api/alpha/decisions \
  -H 'Content-Type: application/json' \
  -d '{"model":"typesafe/jev-1.14","state":"file src/router.ts binds port 11434",
       "questions":{"needs_port":{"type":"noul","instructions":"Does this state bind a network port?",
       "criteria":{"true":"it binds a port","false":"no network binding"}}}}'
```

Decision-capable providers are resolved from your configured keys and tried in
order: **OpenRouter** (`/api/alpha/decisions`, full noul/choice/score) then
**ZenMux** (`/api/v1/decisions`, choice/score, with noul carried as a calibrated
two-option choice). Availability failures fail over between providers; contract
errors do not. Every response carries `provider`, `dialect`, and a
`local_router` provenance block with the attempt trail.

- `GET /api/decisions/status` — readiness, providers, advertised models, recent requests; `?probe=true` (or `POST /api/decisions/probe`) runs a live typed probe.
- `/v1/models` and `/api/tags` advertise `openrouter/jev-1.14` / `zenmux/jev-1.14` with `capabilities.decisions: true`. They are **pinned**: available whenever the provider key is set, no matter how the catalog is toggled, and their ids cannot be shadowed by a provider model. `openrouter-jev-router` remains a chat alias.
- Chat requests for a decision model return `400` pointing at the decisions route instead of answering with general-model prose.

Verify the whole transport in one command (exit code 0 = pass, 1 = fail):

```bash
npm run verify:decisions -- --json --out .agents/audit/decisions-verify.json
# live RAG integration (needs ainish-rag + an index):
npm run verify:decisions -- --rerank --out .agents/audit/decisions-verify.json
```

It checks discovery, pinned model advertising, a live typed probe, a
noul+choice+score batch (ranges, legend, normalized probabilities), the chat
guard, and provider-pinned failover — then writes a JSON receipt you can sign
with `ainish-rag audit sign`.

Full contract, dialect details, failover table, and configuration:
[docs/decisions.md](docs/decisions.md).

## Agent Harnesses (Claude Code & Codex CLI)

`/config/agents` is the single place that wires the two terminal agent harnesses to Local Router and proves the wiring:

- **Claude Code** — `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN` plus five model slots remapped on `POST /v1/messages`.
- **Codex CLI** — a managed `[model_providers.local-router]` table in `~/.codex/config.toml` and a `local-router` profile in `~/.codex/local-router.config.toml`; `bin/codex` selects it with `--profile local-router`.

`GET /api/agents-proxy/status` reports CLI discovery, interception state, env freshness, and Codex provider/profile state without spending tokens. `POST /api/agents-proxy/verify` (`{"harness":"claude"|"codex"}`) sends one 16-token request through the matching wire shape, so the page shows a measured round-trip instead of claiming success.

### Install the harnesses

Install both CLIs with npm on any supported OS (Windows, macOS, Linux, WSL):

```bash
npm install -g @anthropic-ai/claude-code @openai/codex
npm run setup          # installs/refreshes the Local Router shims
npm run agents:doctor  # readiness, no tokens spent
npm run agents:doctor -- --verify   # + one real round trip per harness
```

Shim placement keeps the real binaries untouched:

- **Windows** — `bin\claude.cmd` / `bin\codex.cmd`, with the repo `bin` kept first on the User PATH ahead of `%APPDATA%\npm`.
- **macOS / Linux / WSL** — `~/.local/share/local-router/bin/claude|codex`, prepended to PATH from `.zshrc` / `.bashrc` / `.profile`. A native install at `~/.local/bin/claude` or `~/.local/bin/codex` is never overwritten; the shim resolves it further down PATH.

On WSL, install the CLIs inside the distro (`npm install -g …` from the WSL shell). The Windows npm launchers that WSL appends to PATH are bound to the Windows Node and are ignored by CLI detection.

The doctor works on every platform and reports `OK` / `WARN` / `FAIL` per check, so a macOS or WSL machine can be validated without opening the web UI. `--json` is available for scripted checks.

## Standalone Desktop GUI & Browser Configuration

Local Router can be run either as a **standalone desktop application** or as a **headless background daemon** managed in any web browser:

1. **Native Desktop Application (Tauri v2 / Rust)**:
   - Full GUI window opening automatically on launch for managing providers, models, fallback chains, prompt/thinking injection, and token telemetry.
   - Corner system tray controls (bottom-right notification area on Windows, top-right menu bar extra on macOS, AppIndicator on Linux).
   - A single full-color tray icon (no duplicates): left-click opens the dashboard; the context menu carries the status line, Open Dashboard, Providers & Keys, Fallback Routes, Prompt & Thinking, Expert Logs, Restart Server, and Quit Local Router.
   - **Restart Server** actually restarts the router daemon (CLI `stop` + `start`, so it also restarts a daemon started outside the app) and refreshes the status line. **Quit Local Router** stops the daemon this app started — a daemon started from a terminal keeps running — and exits the app.
   - Closing the window minimizes to the tray to keep local proxy routing alive for all terminal agents and IDE extensions.
   - **Check for updates** is available in the tray menu, the in-app sidebar footer (stacked status + **Install** / **Check for updates** buttons with inline busy/error states), and via `local-router update` / `local-router check-update`. All three read the same signed release manifest (`https://local-router.com/updates/latest.json`) and verify downloads against the minisign Ed25519 public key embedded in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). Outside the desktop shell, the browser UI falls back to an honest "source checkout" check with no install button; running `local-router update` updates both the CLI/server and any installed desktop GUI (`--no-gui`, `--gui-only`, `--force-gui`).
   - **Theme switcher** in the sidebar footer (`Light` / `Dark` / `System`, following OS `prefers-color-scheme`) stays bidirectionally synced with the continuous **Color Scheme** slider on `/config/providers`.
   - Run in desktop mode: `npm run tauri:dev`
   - Build native release installers (`.msi`, `.exe`, `.dmg`, `.app`, `.AppImage`, `.deb`): `npm run tauri:build`
   - Install a desktop launcher: `npm run desktop:install` (add `--dry-run` to preview, `--skip-build` to reuse an existing release build). On macOS it installs `~/Applications/Local Router.app` (owner-marker protected, ad-hoc codesigned, atomic swap) and symlinks it onto `~/Desktop`; on Windows it creates Desktop and Start Menu shortcuts pointing at the release exe with the branded icon.

2. **Web Browser Management**:
   - Access `http://127.0.0.1:11434/config` in any web browser (Chrome, Safari, Firefox, Edge).
   - Full real-time synchronization: changes made in the desktop GUI or browser update the same underlying PQC secret bundles and `~/.config/local-router/` configuration files immediately.
   - **Cross-provider model search (`/config/providers`):** Use the search bar at the top of **Providers, Keys & Models** to filter models across every provider as you type (multi-token matching across provider slug/display name, model ID, display name, and upstream model ID). Click **Search** (or press Enter) to refresh live models across all connected providers (`POST /api/refresh-endpoint-models` with `{ "connectedOnly": true }`) before filtering so results reflect the latest upstream catalog without disturbing your curated serving selections.

## Portable fallback configuration

The fallback chain is the one piece of router configuration that is useful to carry between machines. On **/config/fallback** use **Export chain** to save a versioned `local-router-fallback/v1` JSON file, and **Import chain** to preview the exact step/route changes before applying them. Imports are dry runs by default: nothing is written until you confirm, and the previous bundle is returned so you can roll back. The same operations are available headlessly:

```sh
npm run config:export -- --out ~/local-router-fallback.json
npm run config:import -- ~/local-router-fallback.json --dry-run   # preview only
npm run config:import -- ~/local-router-fallback.json --apply     # write the chain
```

The CLI talks only to the loopback router API and never writes the config file itself. The bundle contains **only** the fallback text and named routes — provider keys remain in each machine's PQC store and never travel. Model ids are validated against a strict charset, and unknown/unsupported fields are rejected.

## Platforms

Local Router is architecture-agnostic: the same Node.js code runs on **macOS**, **Linux**, and **Windows** (use an **Ubuntu terminal via WSL**). Every command in this README is shell-generic — run it as-is in zsh (macOS default), bash (Linux), or your WSL/Ubuntu shell (Windows). The only requirements are Node.js and npm.

## Install And Run

```bash
npm install
npm run build
npm run cli -- start
```

Direct CLI usage after package linking or install:

```bash
local-router start
local-router status
local-router stop
local-router check-update
local-router update                     # updates CLI/server + installed desktop GUI
local-router update --no-gui            # server/CLI only (headless)
local-router update --gui-only          # desktop GUI only (installs if missing)
```

Operator CLI (Ollama-parity, headless-friendly):

```bash
localrouter list --custom
localrouter list --all
localrouter keys list
localrouter keys set zenmux --env ZENMUX_API_KEY
localrouter verify --json
localrouter config --open
```

Optional Ollama shim:

```bash
local-router route set
local-router route status
local-router route unset
```

Custom local route:

```bash
local-router route custom localhost:11500
```

Custom route targets are restricted to `localhost` or `127.0.0.1`, ports `1024-65535`, and cannot use `11434` in custom mode.

## Model Names

Local Router routes use:

```text
local-router/<route-name>
```

Legacy `fvs-code/<route-name>` and `fallback/<route-name>` inputs still resolve as compatibility aliases, but new docs and APIs present `local-router/<route-name>`.

### Local backends (llama.cpp & Unsloth)

Local Router only **detects and proxies** local apps — it never starts, shims, or supervises them.

- **llama.cpp** (`llama-server`, `:8080`, `LLAMA_CPP_PORT`): models are listed while its `/v1/models` answers; an offline backend contributes no rows.
- **Unsloth** (`:8888`, `UNSLOTH_PORT`): your Unsloth Studio app stays yours. Models discovered while it is open are remembered and remain listed after you close it, and requests keep proxying to `http://127.0.0.1:8888/v1` — you get the app's own error if it is closed, never a launched substitute. Studio requires its bearer key (`sk-unsloth-…`); set it once (`LOCALROUTER_UNSLOTH_API_KEY` in the PQC store, or paste it on the provider card) and Local Router forwards it on probes and chat, leaving fields like `enable_tools`, `enabled_tools`, and `permission_mode` untouched.

## Fallback Chains

Routing is either a **direct provider model** (`zenmux-deepseek-v4-pro`) or a **fallback chain** (`local-router/<chain-id>`) — an ordered retry chain with backoff. When a chain exhausts, the request cascades into the system safety-net chain `local-router/fallback-models`.

Configure chains live: open `http://localhost:11434/config` → **Providers & Models** and click **+ Fallback** on any catalog model to stage it into the `local-router/fallback-models` chain without leaving your search or scroll position, then reorder or author additional chains on the **Fallback Routes** page (`/config/fallback`) — changes save immediately.

**Out-of-box recommendation:** point your tools at `local-router/performance` (subscriptions and prepaid credits first) or `local-router/free` (no-cost models only). The system fallback chain `local-router/fallback-models` is bootstrapped automatically and catches failures when providers are missing or upstream calls fail.

### Preset Chains (built-in)
4 built-in preset chains are auto-bootstrapped on first startup (system chain + 3 named presets):
- `local-router/fallback-models` — system safety net, 24 curated steps spanning free → subscription → paid.
- `local-router/free` — 21 no-cost models across providers, quality-first; maximizes free-tier usage before any paid hop.
- `local-router/performance` — 18 subscription/credit models, quality-first; spends already-paid capacity before metered billing.
- `local-router/multimodal` — 15 vision-capable models.

### Universal Prompt Caching Policy
Local Router enforces maximum caching and savings across all providers and models automatically, preventing any IDE/client tool from disabling it:
- **Universal Caching:** Active across all providers and models, with no input/output token length restrictions.
- **Max Caching Length:** Non-OpenAI models use max TTL (`cache_control: { type: "ephemeral", ttl: "1h" }`) injected on the system message and conversation history.
- **Max Caching Retention:** OpenAI family models use max retention (`prompt_cache_retention: "24h"`).
- **Sticky Routing Keys:** Automatically injects conversation-specific hashes as `prompt_cache_key` for Kimi/Moonshot and OpenAI models to pin traffic to the same cache servers.
- **Cache Safeguards:** Automatically strips cache-disabling flags (`cache: false`, `use_cache: false`, etc.) sent by client IDEs, and removes `provider.order` for OpenRouter requests to preserve sticky routing.

## Configuration Storage

Local Router splits its files by lifetime:

```text
<checkout>/router-settings.json      fallback chains — travels with the repository
~/.config/local-router               credentials, catalogs, logs, health, backups — per machine
```

The chain file lives in the checkout because that is the unit people sync (git clone, rsync, a
desktop-to-laptop copy): after a sync both machines read the same chain instead of booting with
their own. It is gitignored, so a chain save never dirties the worktree or blocks `git pull`. The
machine directory holds everything that is genuinely this box's state — provider API keys are never
written to either JSON file.

(`~` is your macOS/Linux home directory, or your Ubuntu/WSL home on Windows.) It reads legacy
`~/.config/fvs-code` files when the new files do not exist yet. Resolution order: a
`LOCAL_ROUTER_CONFIG_DIR` pin (tests, CI, isolated installs) → a checkout root (a `.git` directory
next to this project's `package.json`) → `~/.config/local-router`. An overridden `HOME`/`USERPROFILE`
is treated as an isolated environment and keeps config inside that home, and a packaged build with no
`.git` uses `~/.config/local-router`. The first boot of a build that knows about the checkout copy
seeds it from the old machine file, so an existing chain is never dropped by the move.

## Security Notes

- **Recommended:** Store all API keys in the PQC-encrypted secrets bundle (`~/.config/pqc-secrets/secrets.bundle.json`) using ML-KEM-768 + AES-256-GCM. Keys load automatically at server startup. Use `bin/pqc-secrets pack` to add keys — see `AGENTS.md` for the full lifecycle.

### PQC secrets bootstrap (fresh machine)

The bundle and keypair are **machine-local** — a clone brings neither (by design: **keys are never transported, pushed, or synced between machines**). One command after pulling the repo, run in any POSIX shell (Terminal on macOS, any shell on Linux, or the Ubuntu/WSL terminal on Windows):

```bash
./bin/pqc-secrets setup
```

`setup` installs `uv` (pinned version, sha256-verified download — never curl-to-bash) when missing, runs `keygen` when no keypair exists on this machine, and prints the key-packing sequence:

```bash
# Pack keys Local Router will use — LOCALROUTER_ namespace only:
printf 'LOCALROUTER_KILO_API_KEY=...\nLOCALROUTER_ZAI_API_KEY=...\n' | ./bin/pqc-secrets pack

# Inspect what is set (names only — values are never printed):
./bin/pqc-secrets list

# Rename an existing name instead of re-packing (value kept, bundle backed up):
./bin/pqc-secrets rename KILO_API_KEY LOCALROUTER_KILO_API_KEY

# Optional: inject the bundle into the current shell for other LOCAL tools:
eval "$(./bin/pqc-secrets export)"
```

Local Router reads **only** `LOCALROUTER_<KEY_ENV_VAR>` names for provider keys — plainly-named ambient variables for other tools are invisible to it by design; see `llms.txt` § PQC Key Management. There is deliberately no export-to-file, sync, or push path anywhere in this tooling.

- Provider keys are process-local unless supplied by the environment.
- No prompts, responses, API keys, auth headers, local paths, or provider secrets are persisted.
- Chain definitions store model IDs and ordering metadata only.
- New environment variables use `LOCAL_ROUTER_*`; legacy `FVS_*` names are accepted only as compatibility fallback.

### Public exposure (tunnel) access control

The router is designed loopback-first: requests from `127.0.0.1` (desktop app, VS Code, agent CLIs, the real `ollama` CLI) are never gated and need no configuration. When the router is reachable from beyond loopback — a Cloudflare Tunnel such as `inference.local-router.com`, or `LOCAL_ROUTER_BIND_ALL=true` — a transport-level gate (src/inbound-auth.ts, 2026-11-25) classifies every request and enforces three rules:

1. **Loopback stays open.** No `cf-connecting-ip` header and a loopback socket address (`127.*`, `::1`, `::ffff:` forms) → everything works exactly as before, key or not.
2. **Public clients get inference only, with a key.** A request carrying `cf-connecting-ip` (always set by Cloudflare) or arriving on a non-loopback socket may only reach the inference allowlist — `/v1/*` (OpenAI/Anthropic/decisions shapes) and the ollama-style routes (`/api/chat`, `/api/generate`, `/api/tags`, `/api/show`, `/api/ps`, `/api/embed`, `/api/embeddings`, `/api/version`) — and only with a valid `Authorization: Bearer <key>` (or `x-api-key:` for Anthropic-style clients), compared timing-safe. Wrong/missing key → `401 {"error":"invalid or missing access key"}`.
3. **The dashboard and admin API are never public.** `/config*`, `/api/router-settings`, `/api/config/*`, key resolution, sync, logs — anything not on the allowlist — answer `403 {"error":"local access only"}` to public requests **regardless of key validity**, including unknown paths (deny by default). The same gate covers the `/v1/responses` WebSocket upgrade.

**Supply the key at runtime** (never in code or committed files) — precedence:

```bash
# 1) Environment (highest precedence):
export LOCAL_ROUTER_ACCESS_KEY='choose-a-long-random-value'

# 2) Or provision it into the PQC bundle like a provider key (operator-run):
pqc-secrets gen --env LOCALROUTER_ACCESS_KEY | pqc-secrets set --stdin
```

If **no** key is configured, public inference requests fail closed with `503 {"error":"access key not configured"}` — exposure without a key is deliberately useless. A desktop-app-started daemon inherits `LOCAL_ROUTER_ACCESS_KEY` from the app environment (`src-tauri/src/daemon.rs`).

CORS is hardened the same way: public responses carry **no** CORS headers at all (AI tooling is server-side; a wildcard only helps abusive webpages), and loopback responses reflect the request origin only when it is the router's own `http://127.0.0.1:PORT` / `http://localhost:PORT` / `http://[::1]:PORT` origin — no credentials, ever. A malicious webpage can no longer read loopback admin JSON from the operator's browser.

Tunnel example:

```bash
cloudflared tunnel --url http://127.0.0.1:11434   # clients must send the key
curl https://your-tunnel.example/v1/models -H "Authorization: Bearer $LOCAL_ROUTER_ACCESS_KEY"
```

## Development

### Quick Start

```bash
npm install
npm run dev
```

**Windows drives via WSL (or other filesystems without symlink support):** npm cannot
create `node_modules/.bin` symlinks there and a plain `npm install` fails with
`EPERM: operation not permitted, symlink`. Use:

```bash
npm install --no-bin-links
```

The `postinstall` hook (`scripts/setup-bin-shims.mjs`) then writes executable
`.bin` shims so `npm run` scripts work normally.

`npm run dev` starts the server with **hot reload** via `tsx watch` — edit TypeScript files and the server restarts automatically.

### Dev Server (Hot Reload)

For contributor convenience, set `LOCAL_ROUTER_DEV=true` in your environment. The server will log a `[DEV]` banner on startup with helpful URLs:

```bash
# Run the dev server with hot reload on the default port
LOCAL_ROUTER_DEV=true npm run dev

# Or run alongside production Ollama on a different port
LOCAL_ROUTER_DEV=true PORT=11435 npm run dev
```

The `LOCAL_ROUTER_DEV` flag enables:
- `[DEV]` startup banner with config UI URL and port hints
- Full hot reload via `tsx watch` (file changes trigger automatic restart)

### Dev Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start dev server with hot reload (`tsx watch`) |
| `npm run dev:once` | Start dev server without watch (`tsx src/index.ts`) |
| `npm run build` | Compile TypeScript to `build/` |
| `npm run build:watch` | Watch TypeScript files and recompile on change |
| `npm run test:integration` | Run integration test suite |
| `npm run test` | Alias for test:integration |
| `npm run review:build` | Regenerate the work-review site data (`build/review-site/`) |
| `npm run review:site` | Generate and serve the work-review site at `http://127.0.0.1:8777/` |
| `npm run cli -- start` | Start the built server via CLI |

### Running Alongside Production Ollama

If Ollama is already running on port `11434`, start the dev server on an alternate port:

```bash
PORT=11435 LOCAL_ROUTER_DEV=true npm run dev
```

VS Code and other tools can then point at `http://127.0.0.1:11435/v1`.

### Port Contract (11434 = Local Router, 11435 = Ollama)

Local Router owns `11434` and keeps real Ollama available as its backend on `11435`. Enforce the contract anywhere with:

```bash
local-router ensure
```

`ensure` is idempotent and safe to call repeatedly (boot services, shell profiles, shims):

- Router already on `11434` → no-op (backend on `11435` is also verified/revived).
- Foreign **ollama** server squatting `11434` → its process tree is stopped
  supervisor-first (so Ollama.app cannot instantly respawn it), then Local
  Router starts and spawns the ollama backend on `11435` automatically.
- Any other kind of server on `11434` → left untouched (refuses to evict
  non-ollama processes). Pass `--no-evict` to report without evicting.

`local-router route set` installs the contract machinery for the current
platform:

| Platform | Enforcement |
|---|---|
| macOS | `com.localrouter.daemon` LaunchAgent runs `ensure` at load and every 2 min; `com.localrouter.ollama-host` LaunchAgent re-asserts `OLLAMA_HOST=127.0.0.1:11435` at every GUI login (persistent, survives reboot); `launchctl setenv` covers the live session |
| Windows | `OLLAMA_HOST=127.0.0.1:11435` User env var (Ollama desktop app binds 11435); Startup-folder VBS runs `ensure` at logon; `LocalRouterEnsure` scheduled task re-enforces every 5 min |
| Linux / WSL | `~/.config/environment.d/ollama.conf`; systemd user timer `local-router-ensure.timer` (boot + every 5 min); XDG autostart fallback for non-systemd WSL |

Ollama remains fully usable throughout: `ollama list/run/pull` (via the
installed shim) talk to Local Router on `11434`, `ollama serve` runs the real
binary as the router's backend on `11435`, and `LOCAL_ROUTER_NO_SHIM=1`
bypasses the routing entirely.

## Branch Model

Two long-lived branches with mandatory two-hop promotion:

- **`develop` — integration & verification.** All worktree branches merge here first. Cross-feature integration, build gates, smoke tests, and operator verification run on `develop` before any release promotion.
- **`main` — release.** Production-facing canonical state. Receives only verified, integrated work from `develop`.

Promotion path:

```text
feature worktree → develop (integrate + verify) → main (release)
```

No feature work ships to `main` without passing through `develop`. `staging` and `production` are not used.

Primary implementation files:

- `src/index.ts`: server, routing, persistence, and compatibility surfaces.
- `src/routes/config-api.ts` + `src/ui/pages/`: configuration API and UI.
- `bin/local-router.js`: CLI lifecycle and Ollama route shim.
- `ROUTER.md`: fallback-chain design notes and maintainer guide.
- `BRAND.md`: product identity and character brief for the original cyberpunk Anishinaabe guide concept.

## Hosted control plane

The router is free and self-hostable forever. If you want built-in **FIPS 203 ML-KEM-768 + AES-256-GCM** multi-device `fallback-models` sync (zero extra passphrase, last-write-wins by most recently updated machine, zero plaintext on the server), PQC-secured custody & access keys (`/config/account`, `/api/pqc/custody`, `/api/account/sync/*`), and an HTTPS bridge for tools that refuse localhost, there is a hosted control plane:

[local-router.com](https://local-router.com?utm_source=github-readme&utm_medium=readme&utm_campaign=gtm-2026-11&utm_content=hosted-section) — your local models, behind real HTTPS.

### v1.2.10 Highlights

- **Direct DeepSeek provider (`DEEPSEEK_API_KEY`)** — added built-in `deepseek` (`https://api.deepseek.com/v1`) with active V4 models (`deepseek-flash`, `deepseek-v4-pro`, 1M ctx / 384K out), automatic disk context caching docs (`docs/caching/deepseek.txt`), `reasoning_effort` policy, and off-peak baseline pricing.
- **Orchestrated account `lrk_` API key & ★ Primary routing (`/config/account` + CLI)** — generate, rotate, and revoke your account-wide `lrk_` API key and select your ★ Primary serving machine directly from Local Router or `localrouter account api-key` / `localrouter account primary`, with automatic ML-DSA-65 lease refresh and zero plaintext persisted to disk.
- **Resilient PQC cloud sync & desktop polish** — serialized device/blob discovery to stop Cloudflare KV rate-limit write collisions with a single retry on transient `502`/`503`/`504`, fixed Tauri `.on_new_window` external browser links, and delegated `account`/`bridge-key`/`bridge` subcommands in `bin/local-router.js`.
- **Canonical OFSL 1.0.0 & tribal sovereignty IP sync** — shipped byte-identical `LICENSE`, `LICENSE-OPEN-FAIR-SHARE.md`, `CONTRIBUTING-OPEN.md`, `critical.md`, and `.github/workflows/license-sync.yml` (`LicenseRef-OFSL-1.0`).

### v1.2.9 Highlights

- **End-to-end `lrk_` account API key verification (`src/inbound-auth.ts`, `src/pqc-entitlement.ts`)** — verifies the control plane's `accountInferenceKeyHash` embedded inside your machine's signed ML-DSA-65 lease (timing-safe SHA3-256 compare, gated on `remoteBridgeEntitled`), so Warp CLI, Cursor, Cline, Continue, and OpenAI SDKs connect to `https://inference.local-router.com/v1` with your dashboard `lrk_` key without manually copying it into `LOCAL_ROUTER_ACCESS_KEY`.
- **Clearer Free-tier & lease refresh guidance** — distinguishes `remote_bridge_not_entitled` on validly paired Free-tier leases and adds a reminder on `/config/account` to click **Refresh Tier & Lease** after generating or rotating an `lrk_` key.
- **PQC hero media & README polish** — added seamless pulse hero media and sharp post-quantum key-custody positioning.

### v1.2.8 Highlights

- **Full-modality provider aggregator (9/9 discovered endpoints proxied)** — added SSRF-safe proxy routes for `/v1/batches`, `/v1/images` (`/generations`, `/edits`, `/models`), `/v1/videos` (`/models`, `/:id`, `/:id/content` binary MP4), and `/v1/extractions` (`/api/alpha/extractions`), alongside dynamic endpoint discovery (`GET /api/model-endpoints` + `endpoint_urls` in `GET /v1/models`).
- **Clear model suffix labels & search-section legend** — explained `:tee` as **Confidential Enclave (TEE)** (encrypted, zero-retention, separate paid rate — not `:free`), labeled `:batch` as **Batch API only**, fixed Kilo/Cline decimal & brand casing, widened provider cards, and added a compact suffix glossary + live endpoint census right under `#catalogSearchForm`.
- **Non-cascading batch guard** — direct synchronous `/v1/chat/completions` calls to batch-only models return HTTP `400` pointing straight to the upstream batch endpoint URL instead of cascading.

#### Live-verified full-modality routes (`127.0.0.1:11434`)

| Modality | Route(s) | Notes |
|---|---|---|
| **Batches (async)** | `POST /v1/batches`, `GET /v1/batches/:id?provider=<slug>`, `POST /v1/batches/:id/cancel?provider=<slug>` | Pass `model` (e.g. `openrouter-deepseek-v4.1-flash-1214-batch`) and inline `requests`. Expect `202` → `in_progress` → `completed`. |
| **Images** | `GET /v1/images/models[?provider=<slug>]`, `POST /v1/images` (`/generations`, `/edits`) | Returns JSON (`b64_json` + `media_type`) or image binary pass-through. |
| **Videos (async)** | `GET /v1/videos/models[?provider=<slug>]`, `POST /v1/videos`, `GET /v1/videos/:id?provider=<slug>`, `GET /v1/videos/:id/content?provider=<slug>` | Some models (e.g. `tbc/mischief-1`) require `frame_images` (`image_url` data URL / URL) for image-to-video; `/content` streams `video/mp4`. |
| **Extractions** | `POST /v1/extractions` (alias: `/api/alpha/extractions`) | Legacy alpha route expects `{ model, state, fields: { ... } }` (not `input`/`schema`). Prefer `POST /v1/decisions` (Value Questions) for new integrations. |
| **Endpoint census** | `GET /api/model-endpoints` | Dynamic list of every endpoint path advertised by any cached provider (`proxySupported`, counts, offering providers). |

> **Provider caveat:** Nous Portal mirrors OpenRouter's `/v1/models` `endpoints` array verbatim, but live probes confirmed `https://inference-api.nousresearch.com/v1/batches` and `/v1/images` currently return `HTTP 404 Not Found`.

### v1.2.7 Highlights

- **Multi-device encrypted `fallback-models` sync (`src/fallback-cloud-sync.ts`)** — pairs each machine's ML-KEM-768 public key with your account to encrypt and sync your fallback chain end-to-end across macOS, Windows, and Linux within your tier quota (Free: 3 devices / 64 KiB, Pro: 10 / 256 KiB, Business: 50 / 1 MiB).
- **`fallback-models` reset fixes** — added `fallbackMeta` tracking, serialized UI saves + `/api/fallback-chain/reorder`, non-destructive retention of unresolved steps on boot, loop-free file watching, and split-brain detection across checkout vs `~/.config/local-router/router-settings.json`.
- **Product PQC custody & vault tooling** — exposed `/api/pqc/custody` and `/config/account` & `/config/fallback` sync controls, plus `pqc-secrets vault rekey [--no-mirror]` and eval-free bootstrap.
- **Modal `DeepSeek-V4.1-Flash-1214` template & fail-closed PR OpSec CI** — `modal-proxy` ships template-only defaults (`MODAL_PROXY_ENDPOINT` + proxy tokens) and every PR runs the fail-closed OpSec/privacy/security gate with past-PR crawler feedback.

## Support

Local Router is governed by the dual-tier **[Open Fair-Share License (OFSL 1.0.0)](./LICENSE-OPEN-FAIR-SHARE.md)** (`LicenseRef-OFSL-1.0`, free at or below **$50,000/year** revenue; Fair-Share Crossover Exhibit A above that threshold funding the Waabanimikii-Kinawaabakizi Legacy Trust) and the **[Comprehensive Restricted Use License for Indigenous Creations](./LICENSE)** (Master License), with contributions under the **[Open Contribution Agreement (OCA 1.0.0)](./CONTRIBUTING-OPEN.md)**. Canonical source: [`nbiish/license-for-all-works`](https://github.com/nbiish/license-for-all-works).

[![GitHub Sponsors](https://img.shields.io/github/sponsors/nbiish?style=flat-square)](https://github.com/sponsors/nbiish?utm_source=github-readme&utm_medium=readme&utm_campaign=gtm-2026-11&utm_content=readme)

- [GitHub Sponsors](https://github.com/sponsors/nbiish?utm_source=github-readme&utm_medium=readme&utm_campaign=gtm-2026-11&utm_content=readme) — recurring, tiers below
- [Ko-fi](https://ko-fi.com/nbiish?utm_source=github-readme&utm_medium=readme&utm_campaign=gtm-2026-11&utm_content=readme) — one-time tips

| Tier | Perk |
|---|---|
| $5/mo — Backer | Sponsor badge on the supporters wall |
| $15/mo — Early access | Pre-release builds and changelogs before public |
| $50/mo — Priority support | Priority issue triage + a direct support channel |

Sponsoring never unlocks features — everything stays free on localhost under OFSL 1.0.0 (≤ $50,000/yr revenue).

## License & Citation

```bibtex
@misc{local-router2026,
  author/creator/steward = {ᓂᐲᔥ ᐙᐸᓂᒥᑮ-ᑭᓇᐙᐸᑭᓯ (Nbiish Waabanimikii-Kinawaabakizi), also known legally as JUSTIN PAUL KENWABIKISE, professionally documented as Nbiish-Justin Paul Kenwabikise, Anishinaabek Dodem (Anishinaabe Clan): Animikii (Thunder), descendant of Chief ᑭᓇᐙᐸᑭᓯ (Kinwaabakizi) of the Beaver Island Band and enrolled member of the sovereign Grand Traverse Band of Ottawa and Chippewa Indians},
  title/description = {local-router},
  type_of_work = {Indigenous digital creation/software incorporating traditional knowledge and cultural expressions},
  year = {2026},
  publisher/source/event = {GitHub repository under tribal sovereignty protections},
  howpublished = {\url{https://github.com/nbiish/local-router}},
  note = {Authored and stewarded by ᓂᐲᔥ ᐙᐸᓂᒥᑮ-ᑭᓇᐙᐸᑭᓯ (Nbiish Waabanimikii-Kinawaabakizi), also known legally as JUSTIN PAUL KENWABIKISE, professionally documented as Nbiish-Justin Paul Kenwabikise, Anishinaabek Dodem (Anishinaabe Clan): Animikii (Thunder), descendant of Chief ᑭᓇᐙᐸᑭᓯ (Kinwaabakizi) of the Beaver Island Band and enrolled member of the sovereign Grand Traverse Band of Ottawa and Chippewa Indians. This work embodies Indigenous intellectual property, traditional knowledge systems (TK), traditional cultural expressions (TCEs), and associated data protected under tribal law, federal Indian law, treaty rights, Indigenous Data Sovereignty principles, and international indigenous rights frameworks including UNDRIP. All usage, benefit-sharing, and data governance are governed by the COMPREHENSIVE RESTRICTED USE LICENSE FOR INDIGENOUS CREATIONS WITH TRIBAL SOVEREIGNTY, DATA SOVEREIGNTY, AND WEALTH RECLAMATION PROTECTIONS.}
}
```

## Copyright

Copyright © 2026 ᓂᐲᔥ ᐙᐸᓂᒥᑮ-ᑭᓇᐙᐸᑭᓯ (Nbiish Waabanimikii-Kinawaabakizi), also known legally as JUSTIN PAUL KENWABIKISE, professionally documented as Nbiish-Justin Paul Kenwabikise, Anishinaabek Dodem (Anishinaabe Clan): Animikii (Thunder), a descendant of Chief ᑭᓇᐙᐸᑭᓯ (Kinwaabakizi) of the Beaver Island Band, and an enrolled member of the sovereign Grand Traverse Band of Ottawa and Chippewa Indians. This work embodies Traditional Knowledge and Traditional Cultural Expressions. All rights reserved.
