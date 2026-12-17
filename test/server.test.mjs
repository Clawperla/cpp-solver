import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

let stubServer;
let stubPort;
let stubMode = 'ok';
let stubRequests = [];
let appProcess;
let appOutput = '';
let baseUrl;

const GOOD_CONTENT = `<<<CODE>>>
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
Складываем два числа. Сложность O(1) по времени и памяти.
<<<END>>>`;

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
    child.stderr.on('data', (chunk) => {
      appOutput += chunk.toString();
    });
    child.once('exit', onExit);
  });
}

before(async () => {
  stubServer = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = null;
      }
      stubRequests.push({ url: req.url, headers: req.headers, body });

      if (stubMode === 'unauthorized') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Incorrect API key provided' } }));
        return;
      }
      if (stubMode === 'rate') {
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '30' });
        res.end(JSON.stringify({ error: { message: 'Rate limit exceeded' } }));
        return;
      }
      if (stubMode === 'garbage') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'Не могу решить.' } }] }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'stub',
          choices: [{ message: { role: 'assistant', content: GOOD_CONTENT }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 40, completion_tokens: 80, total_tokens: 120 },
        }),
      );
    });
  });
  stubPort = await listen(stubServer);

  appProcess = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      SKIP_DOTENV: '1',
      HOST: '127.0.0.1',
      PORT: '0',
      NO_COLOR: '1',
      RATE_LIMIT_MAX: '0',
      COMPILE_RATE_LIMIT_MAX: '0',
      COMPILE_CONCURRENCY: '1',
      COMPILE_TIMEOUT_MS: '15000',
      RUN_TIMEOUT_MS: '3000',
      DEMO_MODE: '1',
      BUILTIN_ENABLED: '0',
      DEFAULT_PROVIDER: 'gemini',
      DEFAULT_MODEL: '',
      GEMINI_API_KEY: 'server-key',
      GEMINI_BASE_URL: `http://127.0.0.1:${stubPort}/v1`,
      OPENROUTER_API_KEY: '',
      GROQ_API_KEY: '',
      OPENAI_API_KEY: '',
      DEEPSEEK_API_KEY: '',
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
  if (stubServer) await new Promise((resolve) => stubServer.close(resolve));
});

async function postSolve(payload, extraHeaders = {}) {
  const response = await fetch(`${baseUrl}/api/solve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(payload),
  });
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  return { response, data };
}

test('отдаёт конфигурацию без секретов и HTML-страницу', async () => {
  const configResponse = await fetch(`${baseUrl}/api/config`);
  assert.equal(configResponse.status, 200);
  assert.match(configResponse.headers.get('cache-control') || '', /no-store/);
  const configText = await configResponse.text();
  const config = JSON.parse(configText);
  assert.equal(config.defaultProvider, 'gemini');
  assert.equal(config.demoEnabled, true);
  assert.equal(typeof config.compile.available, 'boolean');
  assert.ok(config.compile.maxCodeChars > 0);
  const gemini = config.providers.find((provider) => provider.id === 'gemini');
  assert.ok(gemini);
  assert.equal(gemini.hasServerKey, true);
  assert.ok(!configText.includes('server-key'));
  assert.ok(!configText.includes('GEMINI_API_KEY'));

  const page = await fetch(`${baseUrl}/solver/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type') || '', /text\/html/);
  const html = await page.text();
  assert.match(html, /id="problem"/);
  assert.match(html, /Решить задачу/);
  assert.match(html, /id="settingsTitle">Настройки/);
});

test('решает задачу через серверный ключ и возвращает разобранный код', async () => {
  stubMode = 'ok';
  stubRequests = [];

  const { response, data } = await postSolve({
    problem: 'Даны два числа. Выведите их сумму.',
    provider: 'gemini',
  });

  assert.equal(response.status, 200);
  assert.equal(data.mode, 'ai');
  assert.equal(data.provider.id, 'gemini');
  assert.equal(data.model, 'gemini-flash-latest');
  assert.match(data.code, /#include <bits\/stdc\+\+\.h>/);
  assert.match(data.code, /int main/);
  assert.match(data.explanation, /Складываем два числа/);
  assert.ok(!data.code.includes('```'));

  assert.equal(stubRequests.length, 1);
  assert.equal(stubRequests[0].url, '/v1/chat/completions');
  assert.equal(stubRequests[0].headers.authorization, 'Bearer server-key');
  assert.equal(stubRequests[0].body.model, 'gemini-flash-latest');
  assert.equal(stubRequests[0].body.messages[0].role, 'system');
  assert.match(stubRequests[0].body.messages[1].content, /Выведите их сумму/);
  assert.ok(!JSON.stringify(data).includes('server-key'));
});

test('ключ из браузера имеет приоритет и модель можно переопределить', async () => {
  stubMode = 'ok';
  stubRequests = [];

  const { response, data } = await postSolve(
    {
      problem: 'Сложите два числа.',
      provider: 'gemini',
      model: 'custom-model',
    },
    { 'X-Provider-Key': 'browser-secret' },
  );

  assert.equal(response.status, 200);
  assert.equal(data.model, 'custom-model');
  assert.equal(stubRequests.length, 1);
  assert.equal(stubRequests[0].headers.authorization, 'Bearer browser-secret');
  assert.equal(stubRequests[0].body.model, 'custom-model');
});

test('понятно сообщает об отсутствии ключа', async () => {
  stubRequests = [];
  const { response, data } = await postSolve({
    problem: 'Простая задача.',
    provider: 'openai',
  });

  assert.equal(response.status, 400);
  assert.equal(data.code, 'NO_KEY');
  assert.match(data.error, /не настроен API-ключ/);
  assert.equal(stubRequests.length, 0);
});

test('отдаёт демо без обращения к API', async () => {
  stubRequests = [];
  const { response, data } = await postSolve({
    problem: 'Проверьте, является ли строка палиндромом.',
    provider: 'demo',
  });

  assert.equal(response.status, 200);
  assert.equal(data.mode, 'demo');
  assert.match(data.code, /palindrome/);
  assert.match(data.explanation, /Два указателя/);
  assert.equal(stubRequests.length, 0);
});

test('передаёт выбранный уровень объяснения в промпт и ответ', async () => {
  stubMode = 'ok';
  stubRequests = [];

  const ai = await postSolve({
    problem: 'Сложите два числа.',
    provider: 'gemini',
    explanationLevel: 'lines',
  });
  assert.equal(ai.response.status, 200);
  assert.equal(ai.data.explanationLevel, 'lines');
  assert.match(stubRequests[0].body.messages[0].content, /построчн/i);

  const demo = await postSolve({
    problem: 'Сложите два числа.',
    provider: 'demo',
    explanationLevel: 'brief',
  });
  assert.equal(demo.response.status, 200);
  assert.equal(demo.data.explanationLevel, 'brief');
  assert.ok(demo.data.explanation.length < 400);
});

test('валидирует пустое и слишком длинное условие', async () => {
  const empty = await postSolve({ problem: '   ', provider: 'demo' });
  assert.equal(empty.response.status, 400);
  assert.equal(empty.data.code, 'EMPTY_TASK');

  const long = await postSolve({ problem: 'а'.repeat(20001), provider: 'demo' });
  assert.equal(long.response.status, 400);
  assert.equal(long.data.code, 'TASK_TOO_LONG');
});

test('отклоняет неизвестного провайдера', async () => {
  const { response, data } = await postSolve({
    problem: 'Задача.',
    provider: 'unknown',
  });
  assert.equal(response.status, 400);
  assert.equal(data.code, 'UNKNOWN_PROVIDER');
});

test('превращает ошибки API в понятные сообщения', async () => {
  stubMode = 'unauthorized';
  const unauthorized = await postSolve({
    problem: 'Задача.',
    provider: 'gemini',
  });
  assert.equal(unauthorized.response.status, 401);
  assert.equal(unauthorized.data.code, 'INVALID_KEY');

  stubMode = 'rate';
  const limited = await postSolve({
    problem: 'Задача.',
    provider: 'gemini',
  });
  assert.equal(limited.response.status, 429);
  assert.equal(limited.data.code, 'RATE_LIMITED');
  assert.equal(limited.data.retryAfter, 30);

  stubMode = 'garbage';
  const garbage = await postSolve({
    problem: 'Задача.',
    provider: 'gemini',
  });
  assert.equal(garbage.response.status, 502);
  assert.equal(garbage.data.code, 'BAD_MODEL_OUTPUT');

  stubMode = 'ok';
});

test('не принимает запрос без JSON Content-Type', async () => {
  const response = await fetch(`${baseUrl}/api/solve`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: 'hello',
  });
  assert.equal(response.status, 415);
});


const compilerAvailable =
  spawnSync('bwrap', ['--version'], { stdio: 'ignore' }).status === 0 &&
  spawnSync('g++', ['--version'], { stdio: 'ignore' }).status === 0;

test('компилирует и запускает C++ в изолированной среде', { skip: !compilerAvailable }, async () => {
  const code = String.raw`#include <iostream>
int main() {
    long long a, b;
    std::cin >> a >> b;
    std::cout << a + b << '\n';
}`;

  const response = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, input: '2 3\n' }),
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.compiled, true);
  assert.equal(data.ran, true);
  assert.equal(data.run.exitCode, 0);
  assert.equal(data.run.stdout, '5\n');
  assert.match(data.sandbox, /bubblewrap/);
  assert.equal(data.compilerOutput, '');
});

test('показывает ошибку компиляции', { skip: !compilerAvailable }, async () => {
  const response = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'int main() { this is not C++; }' }),
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.compiled, false);
  assert.equal(data.ran, false);
  assert.match(data.compilerOutput, /error/i);
});

test('не выпускает программу к домашней папке и /etc', { skip: !compilerAvailable }, async () => {
  const code = String.raw`#include <fstream>
#include <iostream>
int main() {
    std::ifstream etc("/etc/passwd");
    std::ifstream home("/home/kir/.bashrc");
    std::cout << (etc ? "read" : "blocked") << "/" << (home ? "read" : "blocked") << '\n';
}`;

  const response = await fetch(`${baseUrl}/api/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.compiled, true);
  assert.equal(data.run.stdout.trim(), 'blocked/blocked');
});
