import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, loadEnv } from './config.mjs';
import { HTTPError } from './util.mjs';

loadEnv();

const DATA_DIR = process.env.BUILTIN_DATA_DIR
  ? path.resolve(process.env.BUILTIN_DATA_DIR)
  : path.join(ROOT, '.data');
const QUOTA_FILE = path.join(DATA_DIR, 'quota.json');
const CACHE_FILE = path.join(DATA_DIR, 'cache.json');

function plural(n, forms) {
  const value = Math.abs(Number(n)) % 100;
  if (value >= 11 && value <= 14) return forms[2];
  const last = value % 10;
  if (last === 1) return forms[0];
  if (last >= 2 && last <= 4) return forms[1];
  return forms[2];
}

const envInt = (name, fallback, min = 0, max = Number.MAX_SAFE_INTEGER) => {
  const value = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
};

export const BUILTIN = {
  enabled: process.env.BUILTIN_ENABLED !== '0',
  model: process.env.OLLAMA_MODEL?.trim() || 'qwen2.5-coder:3b',
  baseUrl: (process.env.OLLAMA_BASE_URL?.trim() || 'http://127.0.0.1:11434/v1').replace(/\/+$/, ''),
  dailyRequests: envInt('BUILTIN_DAILY_REQUESTS', 300, 0, 100000),
  perClientDaily: envInt('BUILTIN_PER_CLIENT_DAILY', 25, 0, 1000),
  perClientHourly: envInt('BUILTIN_PER_CLIENT_HOURLY', 10, 0, 1000),
  cooldownSec: envInt('BUILTIN_COOLDOWN_SEC', 5, 0, 3600),
  queueMax: envInt('BUILTIN_QUEUE_MAX', 3, 0, 20),
  timeoutMs: envInt('BUILTIN_TIMEOUT_MS', 180000, 10000, 600000),
  maxInputChars: envInt('BUILTIN_MAX_INPUT_CHARS', 8000, 100, 100000),
  maxOutputTokens: envInt('BUILTIN_MAX_OUTPUT_TOKENS', 2000, 200, 10000),
  autostart: process.env.BUILTIN_AUTOSTART !== '0',
  warmup: process.env.BUILTIN_WARMUP === '1',
  keepAlive: process.env.BUILTIN_KEEP_ALIVE?.trim() || '5m',
  cacheDays: envInt('BUILTIN_CACHE_DAYS', 7, 0, 365),
  cacheMax: envInt('BUILTIN_CACHE_MAX', 100, 0, 1000),
};

function ensureDataDir() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  } catch {
    // Если папка недоступна, куота будет жить только в памяти.
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, value) {
  ensureDataDir();
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    // Для демо-сервера отсутствие записи не должно ронять запрос.
  }
}

function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function localHour(date = new Date()) {
  return `${localDay(date)}T${String(date.getHours()).padStart(2, '0')}`;
}

function secondsUntilTomorrow() {
  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((tomorrow.getTime() - now.getTime()) / 1000));
}

function secondsUntilNextHour() {
  const now = new Date();
  const next = new Date(now);
  next.setMinutes(60, 0, 0);
  return Math.max(1, Math.ceil((next.getTime() - now.getTime()) / 1000));
}

let statusCache = { at: 0, value: null };

export async function getBuiltinStatus(force = false) {
  if (!BUILTIN.enabled) {
    return { enabled: false, available: false, model: BUILTIN.model, reason: 'disabled', models: [] };
  }
  if (!force && statusCache.value && Date.now() - statusCache.at < 5000) {
    return statusCache.value;
  }

  let status;
  try {
    const origin = new URL(BUILTIN.baseUrl).origin;
    const response = await fetch(`${origin}/api/tags`, {
      signal: AbortSignal.timeout(1800),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const models = Array.isArray(data?.models) ? data.models.map((item) => item.name).filter(Boolean) : [];
    const exact = models.find((name) => name === BUILTIN.model);
    const latest = models.find((name) => name === `${BUILTIN.model}:latest`);
    const prefixed = models.find((name) => name.startsWith(`${BUILTIN.model}:`));
    const resolved = exact || latest || prefixed || null;
    status = {
      enabled: true,
      available: Boolean(resolved),
      model: resolved || BUILTIN.model,
      configuredModel: BUILTIN.model,
      reason: resolved ? 'ok' : 'model-missing',
      models,
    };
  } catch (error) {
    status = {
      enabled: true,
      available: false,
      model: BUILTIN.model,
      configuredModel: BUILTIN.model,
      reason: 'ollama-unavailable',
      models: [],
      detail: String(error?.message || error),
    };
  }

  statusCache = { at: Date.now(), value: status };
  return status;
}

let ownedOllama = null;
let ensurePromise = null;
let modelUsed = false;
let lifecycle = { mode: 'unknown', autostart: BUILTIN.autostart, keepAlive: BUILTIN.keepAlive };

function ollamaOrigin() {
  return new URL(BUILTIN.baseUrl).origin;
}

async function pingOllama(timeoutMs = 1400) {
  try {
    const response = await fetch(`${ollamaOrigin()}/api/tags`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    });
    return response.ok;
  } catch {
    return false;
  }
}

function ollamaBinary() {
  if (process.env.OLLAMA_BIN?.trim()) return process.env.OLLAMA_BIN.trim();
  return process.platform === 'win32' ? 'ollama.exe' : 'ollama';
}

export function markBuiltinUsed() {
  modelUsed = true;
}

export function ollamaLifecycle() {
  return { ...lifecycle, owned: Boolean(ownedOllama), pid: ownedOllama?.pid || null };
}

/**
 * Поднимает Ollama, если она установлена, но не запущена.
 * Если Ollama уже работает (системный сервис), сервер её не присваивает:
 * при остановке он только выгрузит свою модель, но не будет убивать чужой сервис.
 */
export async function ensureOllama() {
  if (!BUILTIN.enabled) {
    lifecycle = { mode: 'disabled', autostart: false, keepAlive: BUILTIN.keepAlive };
    return lifecycle;
  }
  if (await pingOllama()) {
    lifecycle = { mode: 'external', autostart: BUILTIN.autostart, keepAlive: BUILTIN.keepAlive };
    return lifecycle;
  }
  if (!BUILTIN.autostart) {
    lifecycle = { mode: 'unavailable', autostart: false, keepAlive: BUILTIN.keepAlive };
    return lifecycle;
  }
  if (ensurePromise) return ensurePromise;

  ensurePromise = (async () => {
    try {
      const url = new URL(BUILTIN.baseUrl);
      if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)) {
        lifecycle = { mode: 'unavailable', autostart: true, keepAlive: BUILTIN.keepAlive };
        return lifecycle;
      }
      ensureDataDir();
      const host = `${url.hostname}:${url.port || (url.protocol === 'https:' ? '443' : '80')}`;
      const logPath = path.join(DATA_DIR, 'ollama.log');
      const log = fs.createWriteStream(logPath, { flags: 'a' });
      console.log(`  Запускаю Ollama (${ollamaBinary()})…`);
      const child = spawn(ollamaBinary(), ['serve'], {
        env: {
          ...process.env,
          OLLAMA_HOST: host,
          OLLAMA_KEEP_ALIVE: BUILTIN.keepAlive,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      ownedOllama = child;
      child.stdout?.pipe(log);
      child.stderr?.pipe(log);
      child.once('exit', (code, signal) => {
        if (ownedOllama === child) ownedOllama = null;
        lifecycle = { ...lifecycle, mode: 'unavailable' };
        console.log(`  Ollama остановилась (код ${code ?? '—'}, сигнал ${signal ?? '—'}).`);
      });
      child.once('error', (error) => {
        if (ownedOllama === child) ownedOllama = null;
        console.log(`  Не удалось запустить Ollama: ${error.message}`);
      });

      for (let i = 0; i < 40; i += 1) {
        if (await pingOllama(800)) {
          lifecycle = { mode: 'owned', autostart: true, keepAlive: BUILTIN.keepAlive };
          console.log(`  Ollama запущена, лог: ${logPath}`);
          return lifecycle;
        }
        if (!ownedOllama) break;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }

      if (ownedOllama === child) {
        ownedOllama = null;
        child.kill('SIGTERM');
      }
      lifecycle = { mode: 'unavailable', autostart: true, keepAlive: BUILTIN.keepAlive };
      console.log('  Ollama не успела запуститься. Встроенный доступ будет недоступен.');
      return lifecycle;
    } catch (error) {
      lifecycle = { mode: 'unavailable', autostart: true, keepAlive: BUILTIN.keepAlive };
      console.log(`  Ollama не запущена: ${error?.message || error}`);
      return lifecycle;
    } finally {
      ensurePromise = null;
    }
  })();

  return ensurePromise;
}

async function unloadConfiguredModel() {
  try {
    await fetch(`${ollamaOrigin()}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: BUILTIN.model,
        prompt: '',
        keep_alive: 0,
        stream: false,
      }),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Ollama могла уже остановиться — это нормально.
  }
}

/** Выгружает модель и останавливает Ollama, если её запустил этот сервер. */
export async function stopOllama() {
  if (ownedOllama) {
    const child = ownedOllama;
    ownedOllama = null;
    try {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolve) => child.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
    } catch {
      // ignore
    }
    lifecycle = { mode: 'stopped', autostart: BUILTIN.autostart, keepAlive: BUILTIN.keepAlive };
    return;
  }
  if (BUILTIN.enabled && modelUsed) {
    // API-выгрузка не блокирует event loop и работает одинаково на Windows/Linux.
    await unloadConfiguredModel();
  }
  lifecycle = { mode: 'unloaded', autostart: BUILTIN.autostart, keepAlive: BUILTIN.keepAlive };
}

/** Необязательный прогрев: загрузить веса сразу при старте сервера. */
export async function warmupOllama() {
  if (!BUILTIN.warmup || !BUILTIN.enabled) return false;
  try {
    const response = await fetch(`${ollamaOrigin()}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: BUILTIN.model,
        prompt: ' ',
        keep_alive: BUILTIN.keepAlive,
        stream: false,
      }),
      signal: AbortSignal.timeout(120000),
    });
    if (response.ok) modelUsed = true;
    return response.ok;
  } catch {
    return false;
  }
}

export function builtinProvider(status) {
  return {
    id: 'builtin',
    label: 'Встроенный доступ',
    short: 'Встроенный',
    defaultModel: status.model || BUILTIN.model,
    suggestedModels: [status.model || BUILTIN.model],
    keyUrl: '',
    free: false,
    note: 'Локальная модель',
    hasServerKey: false,
    requiresKey: false,
    available: Boolean(status.available),
    kind: 'local',
  };
}

let quota = null;

function freshQuota(day) {
  return { date: day, global: 0, clients: {} };
}

function loadQuota() {
  if (!quota) {
    const saved = readJson(QUOTA_FILE, null);
    quota = saved && typeof saved === 'object' && saved.clients ? saved : freshQuota(localDay());
  }
  const today = localDay();
  if (quota.date !== today) quota = freshQuota(today);
  return quota;
}

function pruneClients(state) {
  const now = Date.now();
  const entries = Object.entries(state.clients);
  if (entries.length <= 500) return;
  entries
    .sort((a, b) => (b[1]?.lastAt || 0) - (a[1]?.lastAt || 0))
    .slice(500)
    .forEach(([id]) => delete state.clients[id]);
  for (const [id, client] of Object.entries(state.clients)) {
    if (now - (client.lastAt || 0) > 7 * 24 * 60 * 60 * 1000) delete state.clients[id];
  }
}

function saveQuota() {
  if (quota) {
    pruneClients(quota);
    writeJson(QUOTA_FILE, quota);
  }
}

export function builtinQuotaInfo() {
  const state = loadQuota();
  return {
    dailyLimit: BUILTIN.dailyRequests,
    usedToday: state.global,
    remainingToday: Math.max(0, BUILTIN.dailyRequests - state.global),
    perClientDaily: BUILTIN.perClientDaily,
    perClientHourly: BUILTIN.perClientHourly,
    cooldownSec: BUILTIN.cooldownSec,
  };
}

export function checkBuiltinQuota(clientId) {
  const state = loadQuota();
  const now = Date.now();
  const client = state.clients[clientId] || {
    day: 0,
    hourKey: localHour(),
    hour: 0,
    lastAt: 0,
  };
  const hourKey = localHour();

  if (BUILTIN.dailyRequests > 0 && state.global >= BUILTIN.dailyRequests) {
    return {
      ok: false,
      reason: 'global-daily',
      retryAfter: secondsUntilTomorrow(),
      message: 'Дневной лимит встроенного доступа исчерпан. Попробуйте завтра или добавьте свой API-ключ.',
    };
  }
  if (BUILTIN.perClientDaily > 0 && client.day >= BUILTIN.perClientDaily) {
    return {
      ok: false,
      reason: 'client-daily',
      retryAfter: secondsUntilTomorrow(),
      message: `На сегодня исчерпан лимит для этого браузера (${BUILTIN.perClientDaily} ${plural(BUILTIN.perClientDaily, ['запрос', 'запроса', 'запросов'])}).`,
    };
  }
  if (client.hourKey !== hourKey) {
    client.hourKey = hourKey;
    client.hour = 0;
  }
  if (BUILTIN.perClientHourly > 0 && client.hour >= BUILTIN.perClientHourly) {
    return {
      ok: false,
      reason: 'client-hourly',
      retryAfter: secondsUntilNextHour(),
      message: `Слишком часто: не больше ${BUILTIN.perClientHourly} ${plural(BUILTIN.perClientHourly, ['запроса', 'запросов', 'запросов'])} в час.`,
    };
  }
  if (BUILTIN.cooldownSec > 0 && now - (client.lastAt || 0) < BUILTIN.cooldownSec * 1000) {
    return {
      ok: false,
      reason: 'cooldown',
      retryAfter: Math.ceil((BUILTIN.cooldownSec * 1000 - (now - client.lastAt)) / 1000),
      message: `Подождите ${BUILTIN.cooldownSec} секунд перед следующим запросом.`,
    };
  }

  return {
    ok: true,
    remainingGlobal: Math.max(0, BUILTIN.dailyRequests - state.global),
    remainingClient: Math.max(0, BUILTIN.perClientDaily - client.day),
  };
}

export function recordBuiltinRequest(clientId) {
  const state = loadQuota();
  const now = Date.now();
  const hourKey = localHour();
  const client = state.clients[clientId] || {
    day: 0,
    hourKey,
    hour: 0,
    lastAt: 0,
  };
  if (client.hourKey !== hourKey) {
    client.hourKey = hourKey;
    client.hour = 0;
  }
  state.global += 1;
  client.day += 1;
  client.hour += 1;
  client.lastAt = now;
  state.clients[clientId] = client;
  saveQuota();
  return builtinQuotaInfo();
}

export function builtinCacheKey(problem, explanationLevel, model) {
  const normalized = String(problem).trim().replace(/\s+/g, ' ');
  return crypto
    .createHash('sha256')
    .update(`${model}\n${explanationLevel}\n${normalized}`)
    .digest('hex');
}

let cache = null;

function loadCache() {
  if (!cache) {
    const data = readJson(CACHE_FILE, null);
    cache = data && typeof data === 'object' && data.entries ? data : { entries: {} };
  }
  const ttl = BUILTIN.cacheDays * 24 * 60 * 60 * 1000;
  const now = Date.now();
  for (const [key, entry] of Object.entries(cache.entries)) {
    if (!entry || !entry.createdAt || now - entry.createdAt > ttl) delete cache.entries[key];
  }
  return cache;
}

export function getCachedSolution(key) {
  if (BUILTIN.cacheDays <= 0) return null;
  const entries = loadCache().entries;
  const entry = entries[key];
  if (!entry) return null;
  return {
    code: entry.code,
    explanation: entry.explanation,
    explanationLevel: entry.explanationLevel,
    model: entry.model,
    cached: true,
    createdAt: entry.createdAt,
  };
}

export function setCachedSolution(key, solution) {
  if (BUILTIN.cacheDays <= 0 || BUILTIN.cacheMax <= 0) return;
  const state = loadCache();
  state.entries[key] = {
    createdAt: Date.now(),
    code: solution.code,
    explanation: solution.explanation,
    explanationLevel: solution.explanationLevel,
    model: solution.model,
  };
  const entries = Object.entries(state.entries);
  if (entries.length > BUILTIN.cacheMax) {
    entries
      .sort((a, b) => (a[1]?.createdAt || 0) - (b[1]?.createdAt || 0))
      .slice(0, entries.length - BUILTIN.cacheMax)
      .forEach(([oldKey]) => delete state.entries[oldKey]);
  }
  writeJson(CACHE_FILE, state);
}

const queue = [];
let running = false;

export function builtinQueueLength() {
  return queue.length + (running ? 1 : 0);
}

export function runBuiltinTask(task) {
  return new Promise((resolve, reject) => {
    if (queue.length >= BUILTIN.queueMax && (running || queue.length > 0)) {
      reject(
        new HTTPError(
          429,
          'Сервер занят другой задачей. Подождите немного и повторите.',
          'BUILTIN_BUSY',
          { retryAfter: 15 },
        ),
      );
      return;
    }
    queue.push({ task, resolve, reject });
    pump();
  });
}

async function pump() {
  if (running) return;
  const item = queue.shift();
  if (!item) return;
  running = true;
  try {
    item.resolve(await item.task());
  } catch (error) {
    item.reject(error);
  } finally {
    running = false;
    pump();
  }
}

export function builtinPublicConfig(status) {
  return {
    enabled: BUILTIN.enabled,
    available: Boolean(status?.available),
    model: status?.model || BUILTIN.model,
    reason: status?.reason || 'unknown',
    lifecycle: ollamaLifecycle(),
    warmup: BUILTIN.warmup,
    limits: {
      dailyRequests: BUILTIN.dailyRequests,
      perClientDaily: BUILTIN.perClientDaily,
      perClientHourly: BUILTIN.perClientHourly,
      cooldownSec: BUILTIN.cooldownSec,
      queueMax: BUILTIN.queueMax,
      timeoutMs: BUILTIN.timeoutMs,
      maxInputChars: BUILTIN.maxInputChars,
      maxOutputTokens: BUILTIN.maxOutputTokens,
    },
    quota: builtinQuotaInfo(),
  };
}

process.once('exit', () => {
  if (ownedOllama) {
    try { ownedOllama.kill('SIGTERM'); } catch {}
    return;
  }
  if (!BUILTIN.enabled || !modelUsed) return;
  try {
    const url = new URL(BUILTIN.baseUrl);
    const localDefault =
      ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname) &&
      String(url.port || '11434') === '11434';
    if (localDefault) {
      spawnSync(ollamaBinary(), ['stop', BUILTIN.model], {
        timeout: 2000,
        stdio: 'ignore',
        windowsHide: true,
      });
    }
  } catch {
    // Best-effort cleanup; процесс уже завершается.
  }
});
