import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const PUBLIC_DIR = path.join(ROOT, 'public');
export const APP_VERSION = '0.11.0';

/**
 * Минимальный загрузчик .env без внешних зависимостей.
 * Уже заданные переменные окружения имеют приоритет.
 */
export function loadEnv(file = path.join(ROOT, '.env')) {
  if (process.env.SKIP_DOTENV === '1') return false;
  if (!fs.existsSync(file)) return false;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '');
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}

function intFromEnv(name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const parsed = Number.parseInt(process.env[name] ?? '', 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function getSettings() {
  const port = intFromEnv('PORT', 8787, { min: 0, max: 65535 });
  return {
    host: process.env.HOST?.trim() || '0.0.0.0',
    port,
    maxInputChars: intFromEnv('MAX_INPUT_CHARS', 20000, { min: 100, max: 100000 }),
    maxTestInputChars: intFromEnv('MAX_TEST_INPUT_CHARS', 32000, { min: 0, max: 100000 }),
    compileRateLimitMax: intFromEnv('COMPILE_RATE_LIMIT_MAX', 12, { min: 0, max: 10000 }),
    compileConcurrency: intFromEnv('COMPILE_CONCURRENCY', 1, { min: 1, max: 4 }),
    compileTimeoutMs: intFromEnv('COMPILE_TIMEOUT_MS', 15000, { min: 1000, max: 60000 }),
    runTimeoutMs: intFromEnv('RUN_TIMEOUT_MS', 3000, { min: 500, max: 10000 }),
    requestTimeoutMs: intFromEnv('REQUEST_TIMEOUT_MS', 120000, { min: 5000, max: 300000 }),
    rateLimitMax: intFromEnv('RATE_LIMIT_MAX', 40, { min: 0, max: 100000 }),
    requestRateLimit: intFromEnv('REQUEST_RATE_LIMIT', 300, { min: 10, max: 100000 }),
    maxConnections: intFromEnv('MAX_CONNECTIONS', 100, { min: 10, max: 2000 }),
    maxConnectionsPerIp: intFromEnv('MAX_CONNECTIONS_PER_IP', 20, { min: 2, max: 200 }),
    demoEnabled: process.env.DEMO_MODE !== '0',
    defaultProvider: process.env.DEFAULT_PROVIDER?.trim() || 'gemini',
    defaultModel: process.env.DEFAULT_MODEL?.trim() || '',
  };
}
