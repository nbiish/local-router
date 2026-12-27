#!/usr/bin/env node
/**
 * Bundle the compiled Local Router Node server into a single self-contained
 * CommonJS file inside `src-tauri/resources/server/local-router-server.cjs`.
 *
 * Every signed desktop installer (Windows x64, macOS Universal arm64+x64,
 * Linux x64) ships this byte-identical bundle in its Tauri resources so
 * upgrading the desktop app always upgrades the running UI and API server on
 * every architecture — no drift against stale git checkouts or PATH shims.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const version = String(pkg.version || '0.0.0').trim();
const outIdx = process.argv.indexOf('--out');
const outDir = outIdx >= 0 && process.argv[outIdx + 1]
  ? path.resolve(process.argv[outIdx + 1])
  : path.join(rootDir, 'src-tauri', 'resources', 'server');
const outFile = path.join(outDir, 'local-router-server.cjs');

fs.mkdirSync(outDir, { recursive: true });

const esbuild = require('esbuild');
esbuild.buildSync({
  entryPoints: [path.join(rootDir, 'src', 'index.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: outFile,
  legalComments: 'none',
  define: {
    'process.env.LOCAL_ROUTER_BUNDLED_VERSION': JSON.stringify(version)
  }
});

// Fail-closed bundle integrity check: esbuild can rewrite `new Response(...)`
// into `new import_express.Response(...)` if `Response` is imported as a value
// from `'express'` instead of `import type`. Express has no `Response`
// constructor, so that silently breaks every streaming request in the desktop
// binary even when `tsc` + `npm test` pass.
const bundledText = fs.readFileSync(outFile, 'utf8');
const badExpressCtor = bundledText.match(/\b(?:new\s+)?\w*express\w*\.(?:Response|Request)\b/);
if (badExpressCtor) {
  throw new Error(
    `[desktop-bundle] Refusing broken bundle: found "${badExpressCtor[0]}" in ${path.relative(rootDir, outFile)}. ` +
    'Use `import type { Request, Response } from "express"` and `new globalThis.Response(...)`.'
  );
}

// Bundle the canonical FIPS 203 `pqc-secrets` dispatcher + darwin/arm64 native
// Rust engine inside `<outDir>/bin/` so packaged desktop apps unlock existing
// `vault.pqc` stores directly from the app bundle on the internal SSD instead
// of following `~/.local/bin/pqc-secrets` symlinks onto removable volumes
// (where macOS TCC blocks `__open()` indefinitely on unsigned/updated builds).
const bundledBinDir = path.join(outDir, 'bin');
fs.mkdirSync(bundledBinDir, { recursive: true });
const pqcBinAssets = [
  { name: 'pqc-secrets', mode: 0o755 },
  { name: 'pqc-secrets.cmd', mode: 0o644 },
  { name: 'pqc-secrets.darwin-arm64', mode: 0o755 }
];
for (const asset of pqcBinAssets) {
  const srcPath = path.join(rootDir, 'bin', asset.name);
  if (!fs.existsSync(srcPath)) {
    throw new Error(`[desktop-bundle] Missing required PQC runtime asset: ${path.relative(rootDir, srcPath)}`);
  }
  const destPath = path.join(bundledBinDir, asset.name);
  fs.copyFileSync(srcPath, destPath);
  if (process.platform !== 'win32') {
    fs.chmodSync(destPath, asset.mode);
  }
}

// Marker manifest alongside the bundle (deliberately no `.git` entry so
// `src/config-paths.ts` always resolves config to the user's machine root
// `~/.config/local-router` instead of the read-only application bundle).
fs.writeFileSync(
  path.join(outDir, 'bundle-manifest.json'),
  `${JSON.stringify({ app: 'local-router', version }, null, 2)}\n`,
  'utf8'
);

const stat = fs.statSync(outFile);
console.log(`[desktop-bundle] Built ${path.relative(rootDir, outFile)} (${(stat.size / (1024 * 1024)).toFixed(2)} MB, v${version}) + ${pqcBinAssets.length} bundled PQC helper(s)`);
