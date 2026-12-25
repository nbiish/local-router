import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { scrubbedEnv } from './test-env.mjs';

function wavBytes() {
  const buf = Buffer.alloc(44 + 80);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + 80, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(80, 40);
  return buf;
}

test('modality routes (audio TTS/STT multipart+JSON, rerank, image fallback, private-tee fail-closed & ZDR) and encrypted modality trajectories', async () => {
  const seenRequests = [];
  const mockServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBuf = Buffer.concat(chunks);
      const ct = String(req.headers['content-type'] || '');
      const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
      let jsonBody = {};
      if (ct.includes('application/json') || rawBuf.toString('utf8').trim().startsWith('{')) {
        try { jsonBody = JSON.parse(rawBuf.toString('utf8')); } catch { /* ignore */ }
      }
      seenRequests.push({
        method: req.method,
        pathname,
        contentType: ct,
        waferZdr: req.headers['wafer-zdr'] || null,
        body: jsonBody,
        rawText: ct.includes('multipart') ? rawBuf.toString('latin1') : ''
      });

      if (req.method === 'GET' && /\/models$/i.test(pathname)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (pathname.startsWith('/zai/')) {
          res.end(JSON.stringify({ data: [{ id: 'glm-5.4', object: 'model', context_length: 1000000, max_output_tokens: 131072 }] }));
          return;
        }
        if (pathname.startsWith('/wafer/')) {
          res.end(JSON.stringify({ data: [{ id: 'DeepSeek-V4.1-Flash', object: 'model', context_length: 1048576, max_output_tokens: 384000 }] }));
          return;
        }
        res.end(JSON.stringify({
          data: [
            { id: 'audio-tts-1', object: 'model', endpoints: ['/v1/audio/speech'] },
            { id: 'audio-tts-2', object: 'model', endpoints: ['/v1/audio/speech'] },
            { id: 'audio-stt-whisper', object: 'model', endpoints: ['/v1/audio/transcriptions', '/v1/audio/translations'] },
            { id: 'audio-stt-backup', object: 'model', endpoints: ['/v1/audio/transcriptions', '/v1/audio/translations'] },
            { id: 'rerank-down', object: 'model', endpoints: ['/v1/rerank'] },
            { id: 'rerank-up', object: 'model', endpoints: ['/v1/rerank'] },
            { id: 'img-down', object: 'model', endpoints: ['/v1/images/generations'] },
            { id: 'img-up', object: 'model', endpoints: ['/v1/images/generations'] }
          ]
        }));
        return;
      }

      if (/\/audio\/speech$/i.test(pathname)) {
        res.writeHead(200, { 'Content-Type': 'audio/wav' });
        res.end(wavBytes());
        return;
      }

      if (/\/audio\/(transcriptions|translations)$/i.test(pathname)) {
        assert.ok(ct.includes('multipart/form-data'), `expected multipart upstream content-type, got: ${ct}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ text: `TRANSCRIBED:${pathname.includes('translations') ? 'en' : 'orig'}` }));
        return;
      }

      if (/\/rerank$/i.test(pathname)) {
        if (String(jsonBody.model || '').includes('down')) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'reranker busy' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          results: (jsonBody.documents || []).map((d, i) => ({ index: i, relevance_score: 0.9 - i * 0.1 }))
        }));
        return;
      }

      if (/\/images/i.test(pathname)) {
        if (String(jsonBody.model || '').includes('down')) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'image backend overloaded' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ b64_json: 'AAAA' }] }));
        return;
      }

      if (/\/chat\/completions$/i.test(pathname)) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chat-private-tee',
          object: 'chat.completion',
          model: jsonBody.model,
          choices: [{
            index: 0,
            message: { role: 'assistant', content: `ZDR=${req.headers['wafer-zdr'] || 'none'}` },
            finish_reason: 'stop'
          }],
          usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
        }));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: `unexpected ${pathname}` }));
    });
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const mockPort = mockServer.address().port;
  const routerPort = String(29700 + Math.floor(Math.random() * 250));
  const baseUrl = `http://127.0.0.1:${routerPort}`;
  const testHome = mkdtempSync(join(tmpdir(), 'lr-mod-test-'));
  let child = null;

  try {
    child = spawn(process.execPath, ['build/index.js'], {
      cwd: process.cwd(),
      env: {
        ...scrubbedEnv(),
        HOME: testHome,
        USERPROFILE: testHome,
        LOCAL_ROUTER_CONFIG_DIR: join(testHome, '.config', 'local-router'),
        LOCAL_ROUTER_TRAJECTORY_DIR: join(testHome, '.config', 'local-router', 'trajectories'),
        PORT: routerPort,
        LOCAL_ROUTER_SKIP_PQC_LOAD: 'true',
        LOCAL_ROUTER_SKIP_OLLAMA_ENSURE: 'true',
        LOCAL_ROUTER_FALLBACK_BASE_RETRY_SECONDS: '0',
        LOCAL_ROUTER_DEV: 'true',
        LOCAL_ROUTER_PROVIDER_ZAI_BASE_URL: `http://127.0.0.1:${mockPort}/zai/v1`,
        LOCAL_ROUTER_PROVIDER_WAFER_SERVERLESS_BASE_URL: `http://127.0.0.1:${mockPort}/wafer/v1`
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    for (let i = 0; i < 80; i += 1) {
      try {
        if ((await fetch(`${baseUrl}/api/version`)).ok) break;
      } catch { /* wait */ }
      await delay(100);
    }

    // Set keys & register modality provider
    for (const provider of ['zai', 'wafer-serverless']) {
      const token = ['mod', provider, 'token', '01'].join('-');
      const r = await fetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, apiKey: token })
      });
      assert.equal(r.status, 200);
    }
    const addMod = await fetch(`${baseUrl}/api/providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'mod-mock',
        displayName: 'Mod Mock',
        endpoint: `http://127.0.0.1:${mockPort}/mod/v1`,
        apiKey: ['mod', 'custom', 'token', '02'].join('-')
      })
    });
    assert.equal(addMod.status, 201);
    const refreshMod = await fetch(`${baseUrl}/api/provider-models/mod-mock/refresh`, { method: 'POST' });
    assert.equal(refreshMod.status, 200);

    // 1. /api/model-endpoints modalities summary + /v1/audio/models + /v1/rerank/models
    const epMeta = await (await fetch(`${baseUrl}/api/model-endpoints`)).json();
    assert.ok(epMeta.modalities && typeof epMeta.modalities.audio === 'number');
    assert.ok(epMeta.modalities.audio >= 4);
    assert.ok(epMeta.modalities.rerank >= 2);

    const audioList = await (await fetch(`${baseUrl}/v1/audio/models`)).json();
    assert.ok(audioList.data.some((m) => m.id.includes('audio-tts-1')));

    const rerankList = await (await fetch(`${baseUrl}/v1/rerank/models`)).json();
    assert.ok(rerankList.data.some((m) => m.id.includes('rerank-up')));

    // 2. Unconfigured modality fallback route fails cleanly with HTTP 503
    const unconfRes = await fetch(`${baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'local-router/fallback-audio-tts', input: 'test' })
    });
    assert.equal(unconfRes.status, 503);

    // Configure modality fallback routes
    for (const def of [
      { id: 'fallback-audio-tts', models: ['mod-mock/audio-tts-1', 'mod-mock/audio-tts-2'] },
      { id: 'fallback-audio-stt', models: ['mod-mock/audio-stt-whisper', 'mod-mock/audio-stt-backup'] },
      { id: 'fallback-rerank', models: ['mod-mock/rerank-down', 'mod-mock/rerank-up'] },
      { id: 'fallback-image', models: ['mod-mock/img-down', 'mod-mock/img-up'] }
    ]) {
      const sv = await fetch(`${baseUrl}/api/fallback-models`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(def)
      });
      assert.equal(sv.status, 200);
    }

    // 3. Audio TTS binary response
    const ttsRes = await fetch(`${baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'local-router/fallback-audio-tts', input: 'hello', voice: 'alloy' })
    });
    assert.equal(ttsRes.status, 200);
    assert.ok((await ttsRes.arrayBuffer()).byteLength >= 44);

    // 4. Audio STT via JSON file_b64 -> multipart FormData
    const sttJsonRes = await fetch(`${baseUrl}/v1/audio/transcriptions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'local-router/fallback-audio-stt',
        file_b64: wavBytes().toString('base64'),
        filename: 'clip.wav',
        mime_type: 'audio/wav'
      })
    });
    assert.equal(sttJsonRes.status, 200);
    assert.equal((await sttJsonRes.json()).text, 'TRANSCRIBED:orig');

    // 5. Audio translations via raw multipart/form-data (verifying model field rewrite)
    const boundary = '----LocalRouterTestBoundary99';
    const mpPayload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\nlocal-router/fallback-audio-stt\r\n`),
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="clip.wav"\r\nContent-Type: audio/wav\r\n\r\n`),
      wavBytes(),
      Buffer.from(`\r\n--${boundary}--\r\n`)
    ]);
    const sttMpRes = await fetch(`${baseUrl}/v1/audio/translations`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      body: mpPayload
    });
    assert.equal(sttMpRes.status, 200);
    assert.equal((await sttMpRes.json()).text, 'TRANSCRIBED:en');
    const translationReq = seenRequests.find((r) => r.pathname.includes('/audio/translations'));
    assert.ok(translationReq && translationReq.rawText.includes('audio-stt-whisper'), 'expected model field rewritten in multipart upload');

    // 6. Rerank & Image modality failover (503/502 -> 200)
    const rerankRes = await fetch(`${baseUrl}/v1/rerank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'local-router/fallback-rerank', query: 'pqc', documents: ['a', 'b'] })
    });
    assert.equal(rerankRes.status, 200);
    assert.equal((await rerankRes.json()).results.length, 2);

    const imgRes = await fetch(`${baseUrl}/v1/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'local-router/fallback-image', prompt: 'cube' })
    });
    assert.equal(imgRes.status, 200);

    // 7. local-router/private-tee fails closed (503) when chain has ONLY non-TEE cloud models
    await fetch(`${baseUrl}/api/fallback-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'fallback-models', models: ['zai-glm-5.4', 'mod-mock/img-up'] })
    });
    const closedTee = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'local-router/private-tee', messages: [{ role: 'user', content: 'secret' }] })
    });
    assert.equal(closedTee.status, 503);
    assert.equal((await closedTee.json()).errorType, 'private_tee_unavailable');

    // 8. local-router/private-tee routes ONLY to Wafer ZDR model & forces Wafer-ZDR: required
    await fetch(`${baseUrl}/api/fallback-models`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'fallback-models', models: ['zai-glm-5.4', 'wafer-ai-deepseek-v4.1-flash'] })
    });
    const openTee = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'local-router/private-tee', messages: [{ role: 'user', content: 'private' }] })
    });
    assert.equal(openTee.status, 200);
    assert.equal((await openTee.json()).choices[0].message.content, 'ZDR=required');
    assert.equal(
      seenRequests.some((r) => r.pathname.startsWith('/zai/v1/chat')),
      false,
      'private-tee must NEVER send traffic to non-TEE/non-ZDR cloud models'
    );

    // 9. Verify encrypted modality trajectories were recorded
    await delay(120);
    const trajList = await (await fetch(`${baseUrl}/api/trajectories?limit=20`)).json();
    const modalityRecs = trajList.trajectories.filter((t) => t.routeKind === 'modality');
    assert.ok(modalityRecs.length >= 4, `expected >= 4 modality trajectories, got ${modalityRecs.length}`);
    assert.ok(modalityRecs.some((t) => t.modality === 'audio-tts' && t.bytesOut >= 44));
    assert.ok(modalityRecs.some((t) => t.modality === 'rerank'));
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      await once(child, 'exit').catch(() => undefined);
    }
    mockServer.close();
    rmSync(testHome, { recursive: true, force: true });
  }
});

test('scripts/modality-showcase.mjs --mock generates 10/10 scorecard, valid SVG waterfall, and OpSec-clean markdown', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'lr-showcase-test-'));
  try {
    execFileSync(process.execPath, ['scripts/modality-showcase.mjs', '--mock', '--quiet', '--out', outDir], {
      cwd: process.cwd(),
      stdio: 'pipe',
      timeout: 60000
    });

    const jsonPath = join(outDir, 'showcase-report.json');
    const svgPath = join(outDir, 'failover-waterfall.svg');
    const mdPath = join(outDir, 'showcase.md');
    assert.ok(existsSync(jsonPath));
    assert.ok(existsSync(svgPath));
    assert.ok(existsSync(mdPath));

    const report = JSON.parse(readFileSync(jsonPath, 'utf8'));
    assert.equal(report.mode, 'mock');
    assert.equal(report.estimatedSpendUsd, 0);
    assert.equal(report.summary.passed, 10);
    assert.equal(report.summary.total, 10);
    assert.equal(report.summary.droppedTurns, 0);
    assert.equal(report.summary.plaintextKeysOnDisk, 0);
    assert.equal(report.summary.plaintextTracesOnDisk, 0);
    assert.ok(report.failoverTimeline.stages.length >= 3);

    const svg = readFileSync(svgPath, 'utf8');
    assert.ok(svg.startsWith('<svg '));
    assert.ok(svg.trim().endsWith('</svg>'));
    assert.ok(svg.includes('0 DROPPED TURNS'));

    const md = readFileSync(mdPath, 'utf8');
    assert.ok(md.includes('**10 / 10** (100%)'));

    // OpSec check: no local absolute filesystem paths in any generated artifact
    for (const content of [readFileSync(jsonPath, 'utf8'), svg, md]) {
      assert.equal(/\/(?:Volumes|Users|home)\//.test(content), false, 'generated showcase artifact leaked a local path');
    }
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
