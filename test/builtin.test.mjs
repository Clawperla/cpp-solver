import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cpp-builtin-test-'));

const CONTENT = `<<<CODE>>>
\`\`\`cpp
#include <bits/stdc++.h>
using namespace std;
int main() {
    long long a, b;
    cin >> a >> b;
    cout << a + b << '\\n';
    return 0;
}
\`\`\`
<<<EXPLANATION>>>
Читаем два числа и выводим сумму. Сложность O(1).
<<<END>>>`;

let stub;
let stubPort;
let appProcess;
let appOutput = '';
let baseUrl;
let modelRequests = 0;
let lastModelRequest = null;

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function waitForStartup(child) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Сервер не запустился за 8 секунд:\n${appOutput}`));
    }, 8000);
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off('data', onStdout);
      child.off('exit', onExit);
    };
    const onStdout = (chunk) => {
      buffer += chunk.toString();
      appOutput += chunk.toString();
      const match = buffer.match(/Локально:\s+http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
      if (match) {
        cleanup();
        resolve(Number(match[1]));
      }
    };
    const onExit = (code) => {
      cleanup();
      reject(new Error(`Сервер завершился с кодом ${code}:\n${appOutput}`));
    };
    child.stdout.on('data', onStdout);
    child.stderr.on('data', (chunk) => { appOutput += chunk.toString(); });
    child.once('exit', onExit);
  });
}

before(async () => {
  stub = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [{ name: 'test-local:latest' }] }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        modelRequests += 1;
        lastModelRequest = { headers: req.headers, body };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: CONTENT }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 40, completion_tokens: 50, total_tokens: 90 },
        }));
      });
      return;
    }
    res.writeHead(404).end();
  });
  stubPort = await listen(stub);

  appProcess = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      SKIP_DOTENV: '1',
      HOST: '127.0.0.1',
      PORT: '0',
      NO_COLOR: '1',
      RATE_LIMIT_MAX: '0',
      REQUEST_RATE_LIMIT: '1000',
      BUILTIN_ENABLED: '1',
      BUILTIN_DATA_DIR: DATA_DIR,
      OLLAMA_BASE_URL: `http://127.0.0.1:${stubPort}/v1`,
      OLLAMA_MODEL: 'test-local',
      BUILTIN_PER_CLIENT_HOURLY: '1',
      BUILTIN_PER_CLIENT_DAILY: '5',
      BUILTIN_DAILY_REQUESTS: '10',
      BUILTIN_COOLDOWN_SEC: '0',
      DEMO_MODE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const port = await waitForStartup(appProcess);
  baseUrl = `http://127.0.0.1:${port}`;
});

after(async () => {
  if (appProcess && appProcess.exitCode === null) {
    appProcess.kill('SIGTERM');
    await Promise.race([once(appProcess, 'exit'), new Promise((resolve) => setTimeout(resolve, 3000))]);
    if (appProcess.exitCode === null) appProcess.kill('SIGKILL');
  }
  if (stub) await new Promise((resolve) => stub.close(resolve));
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

async function configWithCookie() {
  const response = await fetch(`${baseUrl}/api/config`);
  const data = await response.json();
  const cookie = String(response.headers.get('set-cookie') || '').split(';')[0];
  return { response, data, cookie };
}

async function solve(payload, cookie) {
  const response = await fetch(`${baseUrl}/api/solve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  return { response, data };
}

test('встроенный доступ включён и выбран по умолчанию', async () => {
  const { response, data, cookie } = await configWithCookie();
  assert.equal(response.status, 200);
  assert.ok(cookie.startsWith('cpp_client='));
  assert.equal(data.defaultProvider, 'builtin');
  assert.equal(data.builtin.available, true);
  assert.equal(data.builtin.model, 'test-local:latest');
  const builtin = data.providers.find((provider) => provider.id === 'builtin');
  assert.ok(builtin);
  assert.equal(builtin.requiresKey, false);
  assert.equal(builtin.available, true);
});

test('решает без ключа через локальный OpenAI-совместимый endpoint', async () => {
  const { data: config, cookie } = await configWithCookie();
  const problem = `Сложите два числа. Проверка ${Date.now()}.`;
  const { response, data } = await solve({ problem, provider: 'builtin' }, cookie);

  assert.equal(response.status, 200);
  assert.equal(data.provider.id, 'builtin');
  assert.equal(data.mode, 'ai');
  assert.match(data.code, /int main/);
  assert.equal(data.cached, false);
  assert.equal(modelRequests, 1);
  assert.equal(lastModelRequest.headers.authorization, undefined);
  assert.match(lastModelRequest.body, /"model":"test-local:latest"/);
  assert.equal(config.builtin.quota.usedToday, 0);
});

test('повторная задача отдаётся из кэша и не съедает квоту', async () => {
  const { data: config, cookie } = await configWithCookie();
  const problem = `Сложите два числа. Кэш ${Date.now()}.`;
  const first = await solve({ problem, provider: 'builtin' }, cookie);
  assert.equal(first.response.status, 200);
  assert.equal(first.data.cached, false);
  const afterFirst = modelRequests;

  const second = await solve({ problem, provider: 'builtin' }, cookie);
  assert.equal(second.response.status, 200);
  assert.equal(second.data.cached, true);
  assert.equal(modelRequests, afterFirst);

  const after = await configWithCookie();
  assert.equal(after.data.builtin.quota.usedToday, config.builtin.quota.usedToday + 1);
});

test('лимит на браузер возвращает 429 и время повтора', async () => {
  const { cookie } = await configWithCookie();
  const problem = `Уникальная задача ${Date.now()}.`;
  const first = await solve({ problem, provider: 'builtin' }, cookie);
  assert.equal(first.response.status, 200);

  const second = await solve({ problem: `Другая задача ${Date.now()}.`, provider: 'builtin' }, cookie);
  assert.equal(second.response.status, 429);
  assert.equal(second.data.code, 'BUILTIN_QUOTA');
  assert.ok(second.data.retryAfter > 0);
  assert.match(second.data.error, /Слишком часто|лимит/i);
});
