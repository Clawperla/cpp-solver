import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export class HTTPError extends Error {
  constructor(status, message, code = 'ERROR', extra = {}) {
    super(message);
    this.name = 'HTTPError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function sendJson(res, status, payload, headers = {}) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

/**
 * Читает JSON-тело запроса, не позволяя ему вырасти больше limit байт.
 * Тело всегда дочитывается до конца, чтобы клиент успел получить внятный ответ.
 */
export function readJsonBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let tooLarge = false;
    const chunks = [];

    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        tooLarge = true;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (tooLarge) {
        reject(new HTTPError(413, 'Условие слишком большое. Сократите текст.', 'BODY_TOO_LARGE'));
        return;
      }
      if (!chunks.length) {
        reject(new HTTPError(400, 'Пустой запрос.', 'EMPTY_BODY'));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HTTPError(400, 'Некорректный JSON в запросе.', 'BAD_JSON'));
      }
    });

    req.on('error', () => {
      reject(new HTTPError(400, 'Не удалось прочитать запрос.', 'REQUEST_ERROR'));
    });
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

export function mimeFor(filePath) {
  return MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/** Превращает имя интерфейса в понятную подпись для вывода в консоль. */
export function interfaceLabel(name) {
  if (/^(wl|wlan|wlp)/i.test(name)) return 'Wi-Fi';
  if (/^(en|eth|eno|enp|ens)/i.test(name)) return 'Ethernet';
  if (/^tun|^wg|^tailscale/i.test(name)) return 'VPN';
  return name;
}

/**
 * Возвращает IPv4-адреса, по которым к ноутбуку могут подключиться из локальной сети.
 * Домашние подсети идут первыми, виртуальные интерфейсы Docker — в конце.
 */
export function lanAddresses() {
  const found = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (/^(docker|br-|veth|virbr|vmnet|vboxnet)/i.test(name)) continue;
    for (const address of addresses || []) {
      if (address.family !== 'IPv4' || address.internal) continue;
      found.push({ name, address: address.address });
    }
  }

  const score = ({ name, address }) => {
    let value = 0;
    if (address.startsWith('192.168.')) value += 6;
    else if (address.startsWith('10.')) value += 5;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) value += 4;
    else if (/^(192|198)\./.test(address) === false) value += 2;
    if (/^(wl|wlan|wlp)/i.test(name)) value += 3;
    else if (/^(en|eth|eno|enp|ens)/i.test(name)) value += 2;
    else if (/^tun|^wg|^tailscale/i.test(name)) value += 1;
    return value;
  };

  found.sort((a, b) => score(b) - score(a));
  return found;
}

/** Простой лимитер в памяти: не даёт одному IP выжечь квоту бесплатного API. */
export function createRateLimiter({ max = 40, windowMs = 10 * 60 * 1000 } = {}) {
  const hits = new Map();

  function check(ip) {
    if (!max) return { ok: true, remaining: Infinity, retryAfter: 0 };
    const now = Date.now();
    const recent = (hits.get(ip) || []).filter((time) => now - time < windowMs);
    if (recent.length >= max) {
      const retryAfter = Math.max(1, Math.ceil((windowMs - (now - recent[0])) / 1000));
      hits.set(ip, recent);
      return { ok: false, remaining: 0, retryAfter };
    }
    recent.push(now);
    hits.set(ip, recent);
    return { ok: true, remaining: max - recent.length, retryAfter: 0 };
  }

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [ip, times] of hits) {
      const recent = times.filter((time) => now - time < windowMs);
      if (recent.length) hits.set(ip, recent);
      else hits.delete(ip);
    }
  }, windowMs);
  cleanup.unref?.();

  return { check };
}

export function clientIp(req) {
  const raw = req.socket?.remoteAddress || 'unknown';
  return raw.replace(/^::ffff:/, '');
}

export function formatDuration(ms) {
  if (ms < 1000) return `${Math.max(1, Math.round(ms))} мс`;
  return `${(ms / 1000).toFixed(1).replace('.', ',')} с`;
}


/** Стабильный идентификатор браузера для квот; хранится в HttpOnly-cookie. */
export function clientId(req, res) {
  const raw = String(req.headers.cookie || '');
  const match = raw.match(/(?:^|;\s*)cpp_client=([a-f0-9]{32})(?:;|$)/);
  if (match) return match[1];

  const id = crypto.randomBytes(16).toString('hex');
  if (!res.headersSent) {
    const secure = Boolean(req.socket?.encrypted);
    res.setHeader(
      'Set-Cookie',
      `cpp_client=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`,
    );
  }
  return id;
}
