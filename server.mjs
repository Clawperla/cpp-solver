#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createMatcher } from './lib/matcher.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_FILE = path.join(ROOT, 'data', 'tasks.json');
const PORT = Number.parseInt(process.env.PORT || '8788', 10);
const HOST = process.env.HOST || '0.0.0.0';
const VERSION = '1.0.0';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

let catalog;
let matcher;
try {
  const raw = await fs.readFile(DATA_FILE, 'utf8');
  const parsed = JSON.parse(raw);
  if (!parsed || !Array.isArray(parsed.tasks) || !parsed.tasks.length) {
    throw new Error('В data/tasks.json нет массива tasks');
  }
  catalog = parsed.tasks;
  matcher = createMatcher(catalog);
} catch (error) {
  console.error(`Не удалось загрузить базу задач: ${error.message}`);
  process.exit(1);
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function publicTask(task) {
  return {
    id: task.id,
    title: task.title,
    statement: task.statement,
    input: task.input,
    output: task.output,
    examples: task.examples || [],
    tags: task.tags || [],
    difficulty: task.difficulty || 'easy',
    solution: task.solution,
    explanation: task.explanation,
    tests: task.tests || [],
  };
}

function taskSummary(task) {
  return {
    id: task.id,
    title: task.title,
    statement: task.statement,
    tags: task.tags || [],
    difficulty: task.difficulty || 'easy',
    example: task.examples?.[0] || null,
  };
}

async function readBody(req, limit = 32 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error('Слишком большой запрос');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Некорректный JSON');
    error.status = 400;
    throw error;
  }
}

async function serveStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`) && file !== PUBLIC_DIR) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  try {
    const data = await fs.readFile(file);
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'",
    });
    res.end(data);
  } catch (error) {
    if (error.code === 'ENOENT') res.writeHead(404).end('Not found');
    else res.writeHead(500).end('Internal error');
  }
}

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        name: 'cpp-task-db',
        version: VERSION,
        tasks: catalog.length,
        mode: 'database',
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/catalog') {
      const tags = [...new Set(catalog.flatMap((task) => task.tags || []))].sort((a, b) => a.localeCompare(b, 'ru'));
      sendJson(res, 200, {
        count: catalog.length,
        tags,
        difficulties: ['easy', 'medium', 'hard'],
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/tasks') {
      sendJson(res, 200, { tasks: catalog.map(taskSummary) });
      return;
    }

    const taskMatch = url.pathname.match(/^\/api\/tasks\/([a-z0-9-]+)$/);
    if (req.method === 'GET' && taskMatch) {
      const task = catalog.find((item) => item.id === taskMatch[1]);
      if (!task) {
        sendJson(res, 404, { error: 'Задача не найдена', code: 'NOT_FOUND' });
        return;
      }
      sendJson(res, 200, publicTask(task));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/search') {
      const body = await readBody(req);
      const query = String(body.query || '').trim();
      if (query.length < 2) {
        sendJson(res, 400, { error: 'Введите хотя бы два символа', code: 'QUERY_TOO_SHORT' });
        return;
      }
      if (query.length > 8000) {
        sendJson(res, 400, { error: 'Слишком длинное описание', code: 'QUERY_TOO_LONG' });
        return;
      }
      const matches = matcher.search(query, 6);
      sendJson(res, 200, {
        query,
        matches,
        best: matches[0] || null,
      });
      return;
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(res, url.pathname);
      return;
    }

    sendJson(res, 405, { error: 'Метод не поддерживается', code: 'METHOD_NOT_ALLOWED' });
  } catch (error) {
    const status = Number.isInteger(error.status) ? error.status : 500;
    if (status >= 500) console.error(error);
    if (!res.headersSent) {
      sendJson(res, status, {
        error: error.message || 'Внутренняя ошибка',
        code: status === 500 ? 'INTERNAL' : 'BAD_REQUEST',
      });
    }
  } finally {
    if (process.env.REQUEST_LOG !== '0') {
      console.log(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - startedAt}ms`);
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`C++ Task DB ${VERSION}: http://localhost:${PORT}`);
  console.log(`Задач в базе: ${catalog.length}. Нейросеть и внешние API не используются.`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
