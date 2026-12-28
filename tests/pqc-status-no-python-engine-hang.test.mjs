import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

test('src/index.ts gates Python-only pqc-secrets calls on hasExternalPqcPythonEngine and bounds list/store timeouts', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src/index.ts'), 'utf8');
  assert.match(src, /function hasExternalPqcPythonEngine\(/);
  assert.match(src, /if \(!hasExternalPqcPythonEngine\(bin\)\) \{\s*const output = execPqcBin\(\['export'\]/);
  assert.match(src, /if \(externalBin && hasExternalPqcPythonEngine\(externalBin\)\)/);
  assert.match(src, /if \(hasExternalPqcPythonEngine\(bin\)\)/);
  assert.doesNotMatch(src, /execPqcBin\(\['list'\], \{ env: \{ PQC_CONFIG_DIR: dir \}, timeout: 60000 \}\)/);
});

test('bin/pqc-secrets fails fast without spawning python3 when packaged without pqc_secrets.py', { skip: process.platform === 'win32' }, () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lr-pqc-nopy-'));
  try {
    const binDir = path.join(tmpDir, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const wrapperDst = path.join(binDir, 'pqc-secrets');
    fs.copyFileSync(path.join(process.cwd(), 'bin/pqc-secrets'), wrapperDst);
    fs.chmodSync(wrapperDst, 0o755);

    // Put a poison python3 earlier on PATH that would hang if invoked.
    const fakeBin = path.join(tmpDir, 'fake-bin');
    fs.mkdirSync(fakeBin, { recursive: true });
    const fakePy = path.join(fakeBin, 'python3');
    fs.writeFileSync(fakePy, '#!/bin/sh\necho "POISON_PYTHON_CALLED" >&2\nsleep 30\n', 'utf8');
    fs.chmodSync(fakePy, 0o755);

    const env = { ...process.env, PATH: `${fakeBin}:${process.env.PATH || ''}`, PQC_CONFIG_DIR: path.join(tmpDir, 'empty-store') };
    const t0 = Date.now();
    const res = spawnSync('bash', [wrapperDst, 'store', '--json'], { encoding: 'utf8', timeout: 5000, env });
    const elapsedMs = Date.now() - t0;

    assert.equal(res.status, 2, `expected exit 2, got ${res.status} (${res.stderr})`);
    assert.match(res.stderr, /Python engine not found/);
    assert.doesNotMatch(res.stderr, /POISON_PYTHON_CALLED/);
    assert.ok(elapsedMs < 2000, `expected fast fail (<2000ms), took ${elapsedMs}ms`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
