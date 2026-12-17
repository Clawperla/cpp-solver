#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';

import { APP_VERSION, PUBLIC_DIR, getSettings, loadEnv } from './config.mjs';
import {
  callModel,
  getDefaultProviderId,
  getProvider,
  isProviderEnabled,
  publicProviderList,
  resolveModel,
  serverKeyFor,
} from './providers.mjs';
import { buildMessages, demoSolution, normalizeExplanationLevel, parseSolution } from './solution.mjs';
import { compileAndRun, compilerStatus } from './compiler.mjs';
import {
  BUILTIN,
  builtinCacheKey,
  builtinProvider,
  builtinPublicConfig,
  ensureOllama,
  ollamaLifecycle,
  checkBuiltinQuota,
  getBuiltinStatus,
  getCachedSolution,
  markBuiltinUsed,
  recordBuiltinRequest,
  runBuiltinTask,
  setCachedSolution,
  stopOllama,
  warmupOllama,
} from './builtin.mjs';
import {
  HTTPError,
  clientId,
  clientIp,
  createRateLimiter,
  formatDuration,
  interfaceLabel,
  lanAddresses,
  mimeFor,
  readJsonBody,
  sendJson,
} from './util.mjs';

loadEnv();
const settings = getSettings();
const rateLimiter = createRateLimiter({ max: settings.rateLimitMax, windowMs: 10 * 60 * 1000 });
const compileLimiter = createRateLimiter({ max: settings.compileRateLimitMax, windowMs: 10 * 60 * 1000 });
const requestLimiter = createRateLimiter({ max: settings.requestRateLimit, windowMs: 60 * 1000 });
const compilerInfo = compilerStatus();
let compileInFlight = 0;

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const color = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);

function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-src 'self' http://*:8788; frame-ancestors 'self'; object-src 'none'",
  );
}

function sendHtml(res, status, html) {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function notFoundPage() {
  return `<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Страница не найдена · Решатель задач по C++</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f5f4ef;color:#16181d;font-family:system-ui,sans-serif}main{text-align:center;padding:24px}code{font-family:ui-monospace,monospace;background:#eceae3;padding:2px 6px;border-radius:6px}a{color:#2f5cff}</style>
</head>
<body><main><h1>404</h1><p>Такой страницы нет.</p><p><a href="/">Вернуться к решателю</a></p></main></body></html>`;
}

function logApi(req, pathname, res) {
  if (!pathname.startsWith('/api/')) return;
  const context = res.logContext || {};
  const duration = formatDuration(Date.now() - (res.logStartedAt || Date.now()));
  const model = context.provider
    ? ` ${color('90', `${context.provider}/${context.model || '—'}`)}`
    : '';
  console.log(
    `${color('90', new Date().toLocaleTimeString('ru-RU'))} ${req.method} ${pathname} ${res.statusCode} ${color('90', duration)}${model}`,
  );
}

function handleSolve(req, res) {
  return (async () => {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      throw new HTTPError(405, 'Используйте POST для этого адреса.', 'METHOD_NOT_ALLOWED');
    }
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      throw new HTTPError(415, 'Ожидается Content-Type: application/json.', 'UNSUPPORTED_MEDIA_TYPE');
    }

    const rawClientKey = req.headers['x-provider-key'];
    if (Array.isArray(rawClientKey)) {
      throw new HTTPError(400, 'Некорректный заголовок с ключом.', 'BAD_KEY_HEADER');
    }
    const clientKey = typeof rawClientKey === 'string' ? rawClientKey.trim() : '';
    if (clientKey.length > 512) {
      throw new HTTPError(400, 'Слишком длинный API-ключ.', 'BAD_KEY_HEADER');
    }

    const limit = rateLimiter.check(clientIp(req));
    if (!limit.ok) {
      res.setHeader('Retry-After', String(limit.retryAfter));
      throw new HTTPError(
        429,
        'Слишком много запросов подряд. Подождите немного и попробуйте снова.',
        'RATE_LIMITED',
        { retryAfter: limit.retryAfter },
      );
    }

    const body = await readJsonBody(req, 512 * 1024);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HTTPError(400, 'Некорректное тело запроса.', 'BAD_BODY');
    }

    const problem = typeof body.problem === 'string' ? body.problem.trim() : '';
    if (problem.length < 3) {
      throw new HTTPError(400, 'Вставьте условие задачи в поле ввода.', 'EMPTY_TASK');
    }
    if (problem.length > settings.maxInputChars) {
      throw new HTTPError(
        400,
        `Условие слишком длинное: максимум ${settings.maxInputChars.toLocaleString('ru-RU')} символов.`,
        'TASK_TOO_LONG',
      );
    }

    const explanationLevel = normalizeExplanationLevel(body.explanationLevel);
    const providerId =
      typeof body.provider === 'string' && body.provider.trim()
        ? body.provider.trim()
        : getDefaultProviderId(settings);

    if (providerId === 'demo') {
      if (!settings.demoEnabled) {
        throw new HTTPError(400, 'Демо-режим отключён на сервере.', 'DEMO_DISABLED');
      }
      const startedAt = Date.now();
      await new Promise((resolve) => setTimeout(resolve, 550));
      const demo = demoSolution(problem, explanationLevel);
      res.logContext = { provider: 'demo', model: 'пример' };
      return sendJson(res, 200, {
        code: demo.code,
        explanation: demo.explanation,
        explanationLevel: demo.explanationLevel,
        mode: 'demo',
        provider: { id: 'demo', label: 'Демо-режим', short: 'Демо' },
        model: 'подготовленный пример',
        elapsedMs: Date.now() - startedAt,
      });
    }

    if (providerId === 'builtin') {
      const browserId = clientId(req, res);
      return handleBuiltinSolve({ req, res, problem, explanationLevel, browserId });
    }

    const provider = getProvider(providerId);
    if (!provider) {
      throw new HTTPError(400, 'Неизвестный провайдер. Выберите его в настройках.', 'UNKNOWN_PROVIDER');
    }
    if (!isProviderEnabled(provider)) {
      throw new HTTPError(400, 'Этот провайдер отключён на сервере.', 'PROVIDER_DISABLED');
    }

    const model = resolveModel(provider, body.model, settings);
    const apiKey = clientKey || serverKeyFor(provider);
    if (!apiKey && provider.keyless !== true) {
      throw new HTTPError(
        400,
        `Для ${provider.label} не настроен API-ключ. Добавьте его в настройках на сайте (⚙) или в файле .env.`,
        'NO_KEY',
        { provider: provider.id, keyUrl: provider.keyUrl },
      );
    }

    const startedAt = Date.now();
    res.logContext = { provider: provider.id, model };

    // Если вкладку закрыли или нажали «Отменить», обрываем и запрос к API,
    // чтобы не тратить квоту на ответ, который уже никому не нужен.
    const clientAbort = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) clientAbort.abort();
    };
    res.on('close', onClose);
    let upstream;
    try {
      upstream = await callModel({
        provider,
        model,
        messages: buildMessages(problem, explanationLevel),
        apiKey,
        timeoutMs: settings.requestTimeoutMs,
        signal: clientAbort.signal,
      });
    } finally {
      res.off('close', onClose);
    }
    const solution = parseSolution(upstream.content);

    res.logContext.tokens = upstream.usage?.total_tokens;
    return sendJson(res, 200, {
      code: solution.code,
      explanation: solution.explanation,
      explanationLevel,
      mode: 'ai',
      provider: { id: provider.id, label: provider.label, short: provider.short },
      model,
      elapsedMs: Date.now() - startedAt,
      usage: upstream.usage
        ? { promptTokens: upstream.usage.prompt_tokens, completionTokens: upstream.usage.completion_tokens }
        : undefined,
    });
  })();
}

async function handleBuiltinSolve({ req, res, problem, explanationLevel, browserId }) {
  const startedAt = Date.now();
  if (problem.length > BUILTIN.maxInputChars) {
    throw new HTTPError(
      400,
      `Для встроенной модели условие слишком длинное: максимум ${BUILTIN.maxInputChars.toLocaleString('ru-RU')} символов.`,
      'BUILTIN_TOO_LONG',
    );
  }

  const status = await getBuiltinStatus();
  const cacheKey = builtinCacheKey(problem, explanationLevel, status.model);
  const cached = getCachedSolution(cacheKey);
  if (cached) {
    res.logContext = { provider: 'builtin', model: status.model };
    return sendJson(res, 200, {
      ...cached,
      mode: 'ai',
      provider: { id: 'builtin', label: 'Встроенный доступ', short: 'Встроенный' },
      elapsedMs: 0,
      builtin: builtinPublicConfig(status),
    });
  }

  if (!status.available) {
    throw new HTTPError(
      503,
      status.reason === 'model-missing'
        ? `Локальная модель ${status.model} не загружена. Запустите Ollama и загрузите модель через ./setup-model.sh.`
        : 'Ollama не запущена или недоступна на этом ноутбуке.',
      'BUILTIN_UNAVAILABLE',
      { provider: 'builtin', reason: status.reason },
    );
  }

  const clientAbort = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) clientAbort.abort();
  };
  res.on('close', onClose);

  try {
    const result = await runBuiltinTask(async () => {
      if (clientAbort.signal.aborted) {
        throw new HTTPError(499, 'Запрос отменён.', 'CANCELED');
      }

      const quota = checkBuiltinQuota(browserId);
      if (!quota.ok) {
        throw new HTTPError(429, quota.message, 'BUILTIN_QUOTA', {
          retryAfter: quota.retryAfter,
          reason: quota.reason,
        });
      }
      const quotaAfter = recordBuiltinRequest(browserId);

      const localProvider = {
        id: 'builtin',
        label: 'Встроенный доступ',
        short: 'Встроенный',
        baseUrl: BUILTIN.baseUrl,
        baseUrlEnv: 'OLLAMA_BASE_URL',
        keyEnv: '',
        keyUrl: '',
      };
      markBuiltinUsed();
      const upstream = await callModel({
        provider: localProvider,
        model: status.model,
        messages: buildMessages(problem, explanationLevel),
        apiKey: '',
        timeoutMs: BUILTIN.timeoutMs,
        maxTokens: BUILTIN.maxOutputTokens,
        keepAlive: BUILTIN.keepAlive,
        signal: clientAbort.signal,
      });
      const solution = parseSolution(upstream.content);
      setCachedSolution(cacheKey, {
        ...solution,
        explanationLevel,
        model: status.model,
      });
      return { solution, upstream, quotaAfter };
    });

    res.logContext = { provider: 'builtin', model: status.model };
    if (result.upstream.usage?.total_tokens) {
      res.logContext.tokens = result.upstream.usage.total_tokens;
    }
    return sendJson(res, 200, {
      code: result.solution.code,
      explanation: result.solution.explanation,
      explanationLevel,
      mode: 'ai',
      provider: { id: 'builtin', label: 'Встроенный доступ', short: 'Встроенный' },
      model: status.model,
      elapsedMs: Date.now() - startedAt,
      cached: false,
      builtin: {
        ...builtinPublicConfig(status),
        quota: result.quotaAfter,
      },
      usage: result.upstream.usage
        ? {
            promptTokens: result.upstream.usage.prompt_tokens,
            completionTokens: result.upstream.usage.completion_tokens,
          }
        : undefined,
    });
  } finally {
    res.off('close', onClose);
  }
}

async function handleCompile(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    throw new HTTPError(405, 'Используйте POST для этого адреса.', 'METHOD_NOT_ALLOWED');
  }
  const contentType = String(req.headers['content-type'] || '').toLowerCase();
  if (!contentType.startsWith('application/json')) {
    throw new HTTPError(415, 'Ожидается Content-Type: application/json.', 'UNSUPPORTED_MEDIA_TYPE');
  }
  if (!compilerInfo.available) {
    throw new HTTPError(
      503,
      compilerInfo.platform === 'win32'
        ? 'Проверка кода недоступна: включите внешний Judge0 или запустите проект в WSL2 с g++ и bubblewrap.'
        : 'Проверка кода недоступна: нужны g++ и bubblewrap либо включённый внешний Judge0.',
      'COMPILER_UNAVAILABLE',
    );
  }

  const limit = compileLimiter.check(clientIp(req));
  if (!limit.ok) {
    res.setHeader('Retry-After', String(limit.retryAfter));
    throw new HTTPError(
      429,
      'Слишком много запусков проверки. Подождите немного.',
      'RATE_LIMITED',
      { retryAfter: limit.retryAfter },
    );
  }
  if (compileInFlight >= settings.compileConcurrency) {
    throw new HTTPError(
      429,
      'Сервер уже проверяет другой код. Подождите пару секунд и повторите.',
      'COMPILER_BUSY',
    );
  }

  compileInFlight += 1;
  try {
    const body = await readJsonBody(req, 256 * 1024);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HTTPError(400, 'Некорректное тело запроса.', 'BAD_BODY');
    }

    const code = typeof body.code === 'string' ? body.code.trim() : '';
    if (!code) {
      throw new HTTPError(400, 'Нет кода для проверки.', 'EMPTY_CODE');
    }
    if (code.length > 50000) {
      throw new HTTPError(400, 'Код слишком длинный для проверки: максимум 50 000 символов.', 'CODE_TOO_LONG');
    }
    const input = typeof body.input === 'string' ? body.input : '';
    if (input.length > settings.maxTestInputChars) {
      throw new HTTPError(
        400,
        `Тестовый ввод слишком длинный: максимум ${settings.maxTestInputChars.toLocaleString('ru-RU')} символов.`,
        'INPUT_TOO_LONG',
      );
    }
    const shouldRun = body.run !== false;

    res.logContext = { provider: 'compiler', model: shouldRun ? 'g++/run' : 'g++' };
    const result = await compileAndRun({
      code,
      input,
      run: shouldRun,
      compileTimeoutMs: settings.compileTimeoutMs,
      runTimeoutMs: settings.runTimeoutMs,
    });
    return sendJson(res, 200, {
      ...result,
      limits: {
        runTimeoutMs: settings.runTimeoutMs,
        compileTimeoutMs: settings.compileTimeoutMs,
      },
    });
  } finally {
    compileInFlight -= 1;
  }
}

async function handleApi(req, res, pathname) {
  res.setHeader('Cache-Control', 'no-store');

  if (pathname === '/api/health' && req.method === 'GET') {
    res.logContext = { provider: 'server', model: 'health' };
    return sendJson(res, 200, {
      ok: true,
      name: 'cpp-solver',
      version: APP_VERSION,
      uptimeSec: Math.round(process.uptime()),
      demoEnabled: settings.demoEnabled,
    });
  }

  if (pathname === '/api/config' && req.method === 'GET') {
    res.logContext = { provider: 'server', model: 'config' };
    const builtinStatus = await getBuiltinStatus();
    const builtinConfig = builtinPublicConfig(builtinStatus);
    const providers = publicProviderList(settings);
    if (builtinConfig.enabled) providers.unshift(builtinProvider(builtinStatus));
    clientId(req, res);
    return sendJson(res, 200, {
      version: APP_VERSION,
      defaultProvider: builtinStatus.available ? 'builtin' : getDefaultProviderId(settings),
      providers,
      builtin: builtinConfig,
      demoEnabled: settings.demoEnabled,
      maxInputChars: settings.maxInputChars,
      requestTimeoutMs: settings.requestTimeoutMs,
      compile: {
        available: compilerInfo.available,
        mode: compilerInfo.mode,
        remote: compilerInfo.mode === 'remote',
        native: Boolean(compilerInfo.native),
        compiler: compilerInfo.compiler,
        sandbox: compilerInfo.sandbox,
        maxCodeChars: 50000,
        maxInputChars: settings.maxTestInputChars,
        runTimeoutMs: settings.runTimeoutMs,
      },
    });
  }

  if (pathname === '/api/solve') return handleSolve(req, res);
  if (pathname === '/api/compile') return handleCompile(req, res);

  throw new HTTPError(404, 'Такого API-метода нет.', 'NOT_FOUND');
}

async function serveStatic(req, res, pathname) {
  res.logStartedAt = Date.now();
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    throw new HTTPError(405, 'Метод не поддерживается.', 'METHOD_NOT_ALLOWED');
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
    res.end();
    return;
  }

  let relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  if (relative.endsWith('/')) relative += 'index.html';
  if (!relative || relative.includes('\0')) {
    throw new HTTPError(400, 'Некорректный путь.', 'BAD_PATH');
  }

  const filePath = path.resolve(PUBLIC_DIR, relative);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    throw new HTTPError(403, 'Доступ запрещён.', 'FORBIDDEN');
  }

  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    if (pathname.startsWith('/api/')) throw new HTTPError(404, 'Не найдено.', 'NOT_FOUND');
    sendHtml(res, 404, notFoundPage());
    return;
  }
  if (!stat.isFile()) {
    sendHtml(res, 404, notFoundPage());
    return;
  }

  const extension = path.extname(filePath).toLowerCase();
  const longCache = ['.woff2', '.woff', '.svg'].includes(extension);
  const cacheControl = longCache ? 'public, max-age=86400' : 'no-cache';

  res.writeHead(200, {
    'Content-Type': mimeFor(filePath),
    'Content-Length': stat.size,
    'Cache-Control': cacheControl,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath)
    .on('error', () => {
      if (!res.headersSent) sendHtml(res, 500, 'Ошибка чтения файла.');
      else res.destroy();
    })
    .pipe(res);
  void stat;
}

async function handle(req, res) {
  res.logStartedAt = Date.now();
  setSecurityHeaders(res);

  let pathname;
  let url;
  try {
    url = new URL(req.url || '/', 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    throw new HTTPError(400, 'Некорректный адрес запроса.', 'BAD_URL');
  }

  const flood = requestLimiter.check(clientIp(req));
  if (!flood.ok) {
    res.setHeader('Retry-After', String(flood.retryAfter));
    if (pathname.startsWith('/api/')) {
      return sendJson(res, 429, {
        error: 'Слишком много запросов. Подождите немного.',
        code: 'RATE_LIMITED',
        retryAfter: flood.retryAfter,
      });
    }
    res.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Слишком много запросов. Подождите немного.');
  }

  if (pathname.startsWith('/api/')) {
    res.on('finish', () => logApi(req, pathname, res));
    return handleApi(req, res, pathname);
  }
  return serveStatic(req, res, pathname);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    const known = error instanceof HTTPError;
    const status = known ? error.status : 500;
    if (status >= 500) {
      console.error(`\n[ошибка] ${req.method} ${req.url}`);
      if (known) {
        console.error(`  ${error.code}: ${error.message}`);
        if (error.upstreamStatus) {
          console.error(`  upstream ${error.upstreamStatus}: ${String(error.upstreamMessage || '').slice(0, 400)}`);
        }
      } else {
        console.error(error);
      }
    }

    if (res.headersSent || res.writableEnded || res.destroyed) return;
    if (known && error.extra?.retryAfter) {
      res.setHeader('Retry-After', String(error.extra.retryAfter));
    }
    const payload = known
      ? { error: error.message, code: error.code, ...error.extra }
      : { error: 'Внутренняя ошибка сервера. Загляните в терминал.', code: 'INTERNAL' };
    sendJson(res, status, payload);
  });
});

server.maxConnections = settings.maxConnections;
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
server.maxRequestsPerSocket = 100;
server.maxHeadersCount = 100;

const activeConnections = new Map();
server.on('connection', (socket) => {
  const ip = String(socket.remoteAddress || 'unknown').replace(/^::ffff:/, '');
  const current = activeConnections.get(ip) || 0;
  if (current >= settings.maxConnectionsPerIp) {
    socket.destroy();
    return;
  }
  activeConnections.set(ip, current + 1);
  socket.once('close', () => {
    const left = (activeConnections.get(ip) || 1) - 1;
    if (left <= 0) activeConnections.delete(ip);
    else activeConnections.set(ip, left);
  });
});

server.on('clientError', (error, socket) => {
  if (!socket.writable) {
    socket.destroy();
    return;
  }
  socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
});

function printBanner(actualPort) {
  const host = settings.host;
  const localHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  const lines = [];
  lines.push('');
  lines.push(`  ${color('1;36', 'C++ решатель')}  ${color('90', '· учебные задачи')}`);
  lines.push(`  ${color('90', '────────────────────────────────────────────')}`);
  lines.push(`  Локально:  ${color('4;36', `http://${localHost}:${actualPort}`)}`);

  if (host === '0.0.0.0' || host === '::') {
    const addresses = lanAddresses();
    for (const { name, address } of addresses.slice(0, 3)) {
      lines.push(
        `  В сети:    ${color('4;36', `http://${address}:${actualPort}`)}  ${color('90', `(${interfaceLabel(name)})`)}`,
      );
    }
    if (!addresses.length) {
      lines.push(`  В сети:    ${color('90', 'не найден IPv4-адрес локальной сети')}`);
    }

    const subnets = new Map();
    for (const item of addresses) {
      const key = item.address.split('.').slice(0, 3).join('.');
      if (!subnets.has(key)) subnets.set(key, []);
      subnets.get(key).push(item);
    }
    const shared = [...subnets.values()].find((items) => items.length > 1);
    if (shared) {
      lines.push('');
      lines.push(
        `  ${color('33', '!')} ${color('33', 'Несколько адресов в одной подсети.')} Для телефона оставьте один интерфейс:`,
      );
      lines.push(
        `    ${color('90', shared.map((item) => `${item.address} (${interfaceLabel(item.name)})`).join(' · '))}`,
      );
    }
  }

  lines.push('');
  const compileLine = compilerInfo.available
    ? compilerInfo.mode === 'remote'
      ? 'Judge0 (внешний) — нужен интернет'
      : compilerInfo.native
        ? 'Windows g++ — без сети, без bubblewrap'
        : `${compilerInfo.compiler} + ${compilerInfo.sandbox}`
    : compilerInfo.platform === 'win32'
      ? 'недоступна — включите Judge0 или используйте WSL2'
      : 'недоступна — установите g++ и bubblewrap либо включите Judge0';
  lines.push(`  ${color('90', 'Проверка:  ')}${color(compilerInfo.available ? '36' : '33', compileLine)}`);
  lines.push(`  ${color('90', 'Ключ API:  ⚙ «Настройки» на сайте или файл .env')}`);
  const ollama = ollamaLifecycle();
  const ollamaLabel = ollama.mode === 'owned'
    ? 'запущена сервером'
    : ollama.mode === 'external'
      ? 'внешняя'
      : ollama.mode === 'disabled'
        ? 'выключена'
        : 'недоступна';
  lines.push(`  Модель:    ${color('90', `${BUILTIN.model} · Ollama: ${ollamaLabel}`)}`);
  lines.push(`  ${color('90', 'Туннель:   ./tunnel.sh  (Pinggy, 60 минут)')}`);
  lines.push(`  ${color('90', 'Cloudflare: TUNNEL_PROVIDER=cloudflare ./tunnel.sh')}`);
  lines.push(`  ${color('90', 'Телефон не открывает? ./allow-lan.sh — откроет порт в UFW')}`);
  lines.push('');
  console.log(lines.join('\n'));
}

server.on('error', (error) => {
  if (error?.code === 'EADDRINUSE') {
    console.error(`\nПорт ${settings.port} уже занят. Запустите с другим портом, например: PORT=8788 ./start.sh\n`);
  } else {
    console.error('\nНе удалось запустить сервер:', error);
  }
  process.exitCode = 1;
});

await ensureOllama();
if (BUILTIN.warmup) {
  console.log(`  Прогреваю модель ${BUILTIN.model}…`);
  const warmed = await warmupOllama();
  console.log(warmed ? '  Модель загружена.' : '  Прогрев не удался; модель загрузится при первом запросе.');
}

server.listen(settings.port, settings.host, () => {
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : settings.port;
  printBanner(actualPort);
});

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\nПолучен ${signal}, останавливаю сервер…`);
  const force = setTimeout(() => process.exit(1), 5000);
  force.unref();
  server.close();
  await stopOllama();
  clearTimeout(force);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
