#!/usr/bin/env node
/**
 * setup-platform.mjs — Universal setup and CLI installer for Windows, macOS, Linux, and WSL.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { installAgentShims } from "./lib/agent-shims.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, "..");
const isWin = process.platform === "win32";
const isWSL = !isWin && fs.existsSync("/proc/version") && fs.readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");

console.log("==================================================");
console.log(" Local Router — Cross-Platform Environment Setup");
console.log(" Platform: " + process.platform + (isWSL ? " (WSL)" : "") + " | Arch: " + process.arch);
console.log("==================================================\n");

// 1. Build TypeScript source
console.log("[1/6] Building TypeScript source...");
try {
  execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit", shell: isWin });
  console.log("✓ Build complete.\n");
} catch (err) {
  console.error("✗ Build failed:", err.message);
  process.exit(1);
}

// 2. Ensure config directories
console.log("[2/6] Ensuring config directories...");
const homeDir = os.homedir();
const localRouterConfigDir = path.join(homeDir, ".config", "local-router");
const pqcConfigDir = path.join(homeDir, ".config", "pqc-secrets");
fs.mkdirSync(localRouterConfigDir, { recursive: true });
fs.mkdirSync(pqcConfigDir, { recursive: true });
console.log("✓ Config directories initialized at ~/.config/local-router and ~/.config/pqc-secrets.\n");

// 3. Initialize PQC secrets keypair if not present
console.log("[3/6] Checking Post-Quantum (ML-KEM-768) keypair...");
const pubkeyPath = path.join(pqcConfigDir, "recipient.pub");
if (fs.existsSync(pubkeyPath)) {
  console.log("✓ Existing ML-KEM-768 public key verified at " + pubkeyPath + "\n");
} else {
  try {
    const scriptPath = path.join(root, ".agents", "skills", "pqc-secrets", "scripts", "pqc_secrets.py");
    execFileSync("uv", ["run", scriptPath, "keygen"], {
      cwd: root,
      stdio: "inherit",
      shell: isWin,
      env: { ...process.env, PQC_CONFIG_DIR: pqcConfigDir }
    });
    console.log("✓ Generated new ML-KEM-768 keypair.\n");
  } catch (err) {
    console.log("ℹ uv not found in PATH; keygen can be run later via bin/pqc-secrets keygen.\n");
  }
}

// 4. Generate Desktop Application Icon Assets
console.log("[4/6] Generating Desktop and System Tray multi-resolution icons...");
try {
  execFileSync("node", [path.join(root, "scripts", "generate-icons.mjs")], { cwd: root, stdio: "inherit", shell: isWin });
  console.log("✓ Desktop icons generated in src-tauri/icons/\n");
} catch (err) {
  console.log("ℹ Icon generation skipped: " + err.message);
}

// 5. Install CLI shims and binaries to User PATH
console.log("[5/6] Configuring CLI entry points (local-router, localrouter, ollama, pqc-secrets, claude, codex)...");
const binDir = path.join(root, "bin");

if (isWin) {
  const ollamaCmd = path.join(binDir, "ollama.cmd");
  const localRouterCmd = path.join(binDir, "local-router.cmd");

  if (!fs.existsSync(localRouterCmd)) {
    fs.writeFileSync(localRouterCmd, `@echo off\r\nnode "%~dp0local-router.js" %*\r\n`, "utf8");
  }
  if (!fs.existsSync(ollamaCmd)) {
    fs.writeFileSync(ollamaCmd, `@echo off\r\nnode "%~dp0local-router.js" %*\r\n`, "utf8");
  }
  const claudeCmd = path.join(binDir, "claude.cmd");
  if (!fs.existsSync(claudeCmd)) {
    fs.writeFileSync(claudeCmd, `@echo off\r\nnode "%~dp0lib\\claude-runner.js" %*\r\n`, "utf8");
  }
  const codexCmd = path.join(binDir, "codex.cmd");
  if (!fs.existsSync(codexCmd)) {
    fs.writeFileSync(codexCmd, `@echo off\r\nnode "%~dp0lib\\codex-runner.js" %*\r\n`, "utf8");
  }

  console.log("✓ Windows batch wrappers ready in " + binDir);
  try {
    const userShimDir = path.join(homeDir, ".local", "bin");
    fs.mkdirSync(userShimDir, { recursive: true });
    const cargoBin = path.join(homeDir, ".cargo", "bin");
    const currentPath = execFileSync("powershell", ["-NoProfile", "-Command", `[Environment]::GetEnvironmentVariable("Path", "User")`], { encoding: "utf8" }).trim();
    const parts = currentPath.split(";").map((entry) => entry.trim()).filter(Boolean);
    const samePath = (left, right) => left.replace(/[\\/]+$/, "").toLowerCase() === right.replace(/[\\/]+$/, "").toLowerCase();
    // Local Router's bin MUST precede %APPDATA%\npm so the claude/codex shims
    // win over the real binaries npm installs there. Presence alone is not
    // enough; a stale late entry silently disables interception.
    const agentPathPrefix = [userShimDir, binDir];
    const rest = parts.filter((entry) => !agentPathPrefix.some((dir) => samePath(entry, dir)));
    const cargo = fs.existsSync(cargoBin) && !rest.some((entry) => samePath(entry, cargoBin)) ? [cargoBin] : [];
    const newParts = [...agentPathPrefix, ...rest, ...cargo];
    const newPath = newParts.join(";");
    if (newPath !== parts.join(";")) {
      const psLiteral = newPath.replace(/'/g, "''");
      execFileSync("powershell", ["-NoProfile", "-Command", `[Environment]::SetEnvironmentVariable('Path', '${psLiteral}', 'User')`], { stdio: "ignore" });
      console.log("✓ Windows User PATH: Local Router shims now precede npm-global and Ollama.\n");
    } else {
      console.log("✓ Windows User PATH already puts Local Router shims first.\n");
    }
  } catch {}
} else {
  const userBin = path.join(homeDir, ".local", "bin");
  fs.mkdirSync(userBin, { recursive: true });

  for (const b of ["local-router", "localrouter", "pqc-secrets"]) {
    const targetLink = path.join(userBin, b);
    const sourceBin = b === "local-router"
      ? path.join(binDir, "local-router.js")
      : (b === "localrouter" ? path.join(binDir, "localrouter.js") : path.join(binDir, b));
    try {
      if (fs.existsSync(targetLink)) fs.unlinkSync(targetLink);
      fs.symlinkSync(sourceBin, targetLink);
      fs.chmodSync(sourceBin, 0o755);
      console.log("✓ Linked " + b + " -> " + targetLink);
    } catch {}
  }

  // Agent shims live in their own directory so a real harness binary at
  // ~/.local/bin/claude or ~/.local/bin/codex (the default install target of
  // both native installers on macOS/Linux) is never overwritten.
  const agentShims = installAgentShims({ homeDir, binDir, log: console.log });
  if (agentShims.failed.length > 0) {
    console.log("ℹ Some agent shims could not be linked: " + agentShims.failed.map((entry) => entry.name).join(", "));
  }
  console.log("");
}

// Same contract on Windows, WSL, Linux, and macOS: ollama shim + ensure
// watchdog. route set does not set LOCAL_ROUTER_BIND_ALL, so the listener
// stays on loopback unless the operator opted in.
try {
  execFileSync("node", [path.join(binDir, "local-router.js"), "route", "set"], { cwd: root, stdio: "inherit" });
} catch (err) {
  console.log("ℹ Note: route set can be run later via local-router route set: " + err.message);
}

// 6. Auto-export environment variables for external AI tools (respecting per-harness toggles!)
console.log("[6/6] Configuring client API environment (scoped to enabled CLI agent shims)...");

// OLLAMA_HOST is not a client URL. The desktop app reads it and binds there.
// route set pins that value to 127.0.0.1:11435 on every OS so the app is the
// backend. Non-serve `ollama` commands reach the router through the shim.
//
// Only export OPENAI_* / ANTHROPIC_* when the corresponding CLI harness shim
// is enabled in agent-proxy-config.json so disabled harnesses never hijack
// native ChatGPT/Codex or Claude Pro/Max subscriptions.
let savedAgentConfig = { claudeCode: { enabled: false }, codex: { enabled: false } };
try {
  const agentCfgPath = path.join(localRouterConfigDir, "agent-proxy-config.json");
  if (fs.existsSync(agentCfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(agentCfgPath, "utf8"));
    if (parsed && typeof parsed === "object") savedAgentConfig = parsed;
  }
} catch {}

const envScriptPath = path.join(localRouterConfigDir, "env.sh");
const existingEnvText = fs.existsSync(envScriptPath) ? fs.readFileSync(envScriptPath, "utf8") : "";
if (!existingEnvText.includes("OLLAMA_API_BASE=")) {
  const seed = existingEnvText
    ? `${existingEnvText.replace(/\s+$/, "")}\nexport OLLAMA_API_BASE="http://127.0.0.1:11434"\n`
    : 'export OLLAMA_API_BASE="http://127.0.0.1:11434"\n';
  fs.writeFileSync(envScriptPath, seed, { encoding: "utf8", mode: 0o600 });
}

try {
  const { createRequire } = await import("node:module");
  const requireCjs = createRequire(import.meta.url);
  const { syncSystemAgentEnv } = requireCjs(path.join(root, "build", "agent-env-sync.js"));
  const syncRes = syncSystemAgentEnv({
    homeDir,
    baseUrl: "http://127.0.0.1:11434",
    claudeEnabled: Boolean(savedAgentConfig?.claudeCode?.enabled),
    codexEnabled: Boolean(savedAgentConfig?.codex?.enabled)
  });
  if (syncRes.ok) {
    console.log(
      "✓ Environment file synchronized at " +
      syncRes.envScriptPath +
      ` (claude=${Boolean(savedAgentConfig?.claudeCode?.enabled) ? "on" : "off"}, codex=${Boolean(savedAgentConfig?.codex?.enabled) ? "on" : "off"})\n`
    );
  } else {
    console.log("ℹ Environment sync warning: " + (syncRes.error || "unknown error") + "\n");
  }
} catch (err) {
  console.log("ℹ Could not run harness-aware env sync: " + (err?.message || String(err)) + "\n");
}

if (isWin) {
  try {
    execFileSync("powershell", ["-NoProfile", "-Command", `[Environment]::SetEnvironmentVariable("OLLAMA_API_BASE", "http://127.0.0.1:11434", "User")`], { stdio: "ignore" });
  } catch {}
  console.log("  OLLAMA_HOST stays 127.0.0.1:11435 so the Ollama app does not take port 11434.\n");
}

console.log("==================================================");
console.log(" Setup Complete! Local Router is ready to run.");
console.log(" Start server:   node bin/local-router.js start");
console.log(" Web Dashboard:  http://127.0.0.1:11434/config");
console.log(" Desktop App:    npm run tauri:dev (or native release binary)");
console.log("==================================================\n");