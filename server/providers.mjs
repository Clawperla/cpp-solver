import { HTTPError } from './util.mjs';

/**
 * Все провайдеры общаются по OpenAI-совместимому протоколу
 * POST {baseUrl}/chat/completions. Поэтому для них достаточно одной функции.
 */
const PROVIDERS = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    short: 'Gemini',
    defaultModel: 'gemini-flash-latest',
    suggestedModels: ['gemini-flash-latest', 'gemini-3-flash-preview', 'gemini-flash-lite-latest'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    baseUrlEnv: 'GEMINI_BASE_URL',
    keyEnv: 'GEMINI_API_KEY',
    keyUrl: 'https://aistudio.google.com/apikey',
    free: true,
    note: 'Google AI Studio API',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    short: 'OpenRouter',
    defaultModel: 'openrouter/free',
    suggestedModels: ['openrouter/free', 'google/gemma-4-31b-it:free'],
    baseUrl: 'https://openrouter.ai/api/v1',
    baseUrlEnv: 'OPENROUTER_BASE_URL',
    keyEnv: 'OPENROUTER_API_KEY',
    keyUrl: 'https://openrouter.ai/settings/keys',
    free: true,
    note: 'OpenRouter API',
  },
  {
    id: 'groq',
    label: 'Groq',
    short: 'Groq',
    defaultModel: 'openai/gpt-oss-120b',
    suggestedModels: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b'],
    baseUrl: 'https://api.groq.com/openai/v1',
    baseUrlEnv: 'GROQ_BASE_URL',
    keyEnv: 'GROQ_API_KEY',
    keyUrl: 'https://console.groq.com/keys',
    free: true,
    note: 'Groq API',
  },
  {
    id: 'pollinations',
    label: 'Pollinations (бесплатно)',
    short: 'Pollinations',
    defaultModel: 'openai',
    suggestedModels: ['openai', 'openai-fast'],
    baseUrl: 'https://text.pollinations.ai/openai',
    baseUrlEnv: 'POLLINATIONS_BASE_URL',
    keyEnv: 'POLLINATIONS_API_KEY',
    keyUrl: 'https://pollinations.ai/',
    free: true,
    keyless: true,
    requiresKey: false,
    note: 'Публичный API без ключа; данные уходят в интернет',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    short: 'OpenAI',
    defaultModel: 'gpt-4.1-mini',
    suggestedModels: ['gpt-4.1-mini', 'gpt-4o-mini'],
    baseUrl: 'https://api.openai.com/v1',
    baseUrlEnv: 'OPENAI_BASE_URL',
    keyEnv: 'OPENAI_API_KEY',
    keyUrl: 'https://platform.openai.com/api-keys',
    free: false,
    note: 'OpenAI API',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    short: 'DeepSeek',
    defaultModel: 'deepseek-chat',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner'],
    baseUrl: 'https://api.deepseek.com/v1',
    baseUrlEnv: 'DEEPSEEK_BASE_URL',
    keyEnv: 'DEEPSEEK_API_KEY',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    free: false,
    note: 'DeepSeek API',
  },
];

const PROVIDER_BY_ID = new Map(PROVIDERS.map((provider) => [provider.id, provider]));

function providerEnabled(provider) {
  return provider.id !== 'pollinations' || process.env.POLLINATIONS_ENABLED !== '0';
}

export function isProviderEnabled(provider) {
  return providerEnabled(provider);
}

function activeProviders() {
  return PROVIDERS.filter(providerEnabled);
}

export function getProvider(id) {
  return PROVIDER_BY_ID.get(id);
}

export function getDefaultProviderId(settings) {
  const preferred = getProvider(settings.defaultProvider);
  if (preferred && providerEnabled(preferred) && (preferred.keyless || serverKeyFor(preferred))) {
    return preferred.id;
  }
  const withKey = activeProviders().find((provider) => provider.keyless || serverKeyFor(provider));
  if (withKey) return withKey.id;
  return preferred && providerEnabled(preferred) ? preferred.id : 'gemini';
}

export function serverKeyFor(provider) {
  return (process.env[provider.keyEnv] || '').trim();
}

export function baseUrlFor(provider) {
  const configured = process.env[provider.baseUrlEnv]?.trim();
  return (configured || provider.baseUrl).replace(/\/+$/, '');
}

export function publicProviderList(settings) {
  return activeProviders().map((provider) => ({
    id: provider.id,
    label: provider.label,
    short: provider.short,
    defaultModel:
      settings.defaultModel && settings.defaultProvider === provider.id
        ? settings.defaultModel
        : provider.defaultModel,
    suggestedModels: provider.suggestedModels,
    keyUrl: provider.keyUrl,
    free: provider.free,
    keyless: provider.keyless === true,
    requiresKey: provider.requiresKey !== false,
    available: provider.keyless === true ? true : undefined,
    note: provider.note,
    hasServerKey: Boolean(serverKeyFor(provider)),
  }));
}

export function resolveModel(provider, requested, settings) {
  const fromRequest = typeof requested === 'string' ? requested.trim() : '';
  const fromEnv =
    settings.defaultProvider === provider.id && settings.defaultModel ? settings.defaultModel : '';
  const model = fromRequest || fromEnv || provider.defaultModel;

  if (!/^[A-Za-z0-9][A-Za-z0-9._:/@+\-[\]]{0,159}$/.test(model)) {
    throw new HTTPError(
      400,
      'Название модели содержит недопустимые символы. Проверьте его в настройках.',
      'BAD_MODEL',
    );
  }
  return model;
}

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        return typeof part?.text === 'string' ? part.text : '';
      })
      .join('');
  }
  return '';
}

function upstreamMessage(raw) {
  if (!raw) return '';
  try {
    const data = JSON.parse(raw);
    const candidates = [
      data?.error?.message,
      data?.error?.detail,
      data?.message,
      data?.detail,
      typeof data?.error === 'string' ? data.error : '',
    ];
    const found = candidates.find((value) => typeof value === 'string' && value.trim());
    if (found) return found.trim();
  } catch {
    // Ниже вернём сырой текст — он может быть HTML от прокси.
  }
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
}

function upstreamError(status, raw, retryAfter) {
  const detail = upstreamMessage(raw);
  const lower = detail.toLowerCase();
  let mapped;

  if (status === 429) {
    mapped = new HTTPError(
      429,
      'Лимит запросов исчерпан. Подождите немного или выберите другую модель.',
      'RATE_LIMITED',
      retryAfter ? { retryAfter } : {},
    );
  } else if (status === 401) {
    mapped = new HTTPError(
      401,
      'API-ключ не принят. Проверьте ключ в настройках.',
      'INVALID_KEY',
    );
  } else if (status === 403) {
    mapped = new HTTPError(
      403,
      'Доступ запрещён. Проверьте ключ и доступ к выбранной модели.',
      'ACCESS_DENIED',
    );
  } else if (status === 402) {
    mapped = new HTTPError(
      402,
      'На счёте API закончились средства. Пополните баланс или смените провайдера.',
      'NO_CREDITS',
    );
  } else if (
    status === 400 &&
    /(api[_ -]?key|credential|unauthenticated|invalid key)/i.test(lower)
  ) {
    mapped = new HTTPError(
      401,
      'API-ключ не принят. Проверьте ключ в настройках.',
      'INVALID_KEY',
    );
  } else if (
    status === 404 ||
    /model.*(not found|does not exist|unknown|invalid|not available)/i.test(lower)
  ) {
    mapped = new HTTPError(
      400,
      'Модель не найдена. Проверьте название модели в настройках.',
      'MODEL_NOT_FOUND',
    );
  } else if (status === 400) {
    mapped = new HTTPError(
      400,
      'API отклонил запрос. Проверьте название модели в настройках.',
      'BAD_REQUEST',
    );
  } else if (status >= 500) {
    mapped = new HTTPError(
      502,
      'API провайдера временно недоступен. Попробуйте ещё раз через минуту.',
      'UPSTREAM_UNAVAILABLE',
    );
  } else {
    mapped = new HTTPError(
      502,
      'API вернул неожиданную ошибку. Попробуйте ещё раз.',
      'UPSTREAM_ERROR',
    );
  }

  mapped.upstreamStatus = status;
  mapped.upstreamMessage = detail;
  return mapped;
}

/**
 * Отправляет запрос в выбранный API и возвращает текст ответа модели.
 * Ключ никогда не пишется в логи и не попадает в сообщение об ошибке.
 */
export async function callModel({
  provider,
  model,
  messages,
  apiKey,
  timeoutMs = 120000,
  fetchImpl = fetch,
  signal = null,
  maxTokens = null,
  keepAlive = null,
}) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (provider.id === 'openrouter') headers['X-Title'] = 'C++ solver';

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const requestSignal =
    signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([timeoutSignal, signal])
      : signal || timeoutSignal;

  let response;
  let raw;
  try {
    response = await fetchImpl(`${baseUrlFor(provider)}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        ...(maxTokens ? { max_tokens: maxTokens } : {}),
        ...(keepAlive !== null ? { keep_alive: keepAlive } : {}),
      }),
      signal: requestSignal,
    });
    raw = await response.text();
  } catch (error) {
    if (signal?.aborted) {
      throw new HTTPError(499, 'Запрос отменён.', 'CANCELED');
    }
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new HTTPError(
        504,
        'Модель не ответила за отведённое время. Попробуйте ещё раз или выберите другую модель.',
        'TIMEOUT',
      );
    }
    const network = new HTTPError(
      502,
      'Не удалось связаться с API. Проверьте интернет на ноутбуке.',
      'NETWORK',
    );
    network.upstreamMessage = String(error?.message || error);
    throw network;
  }

  if (!response.ok) {
    const retryAfter = Number.parseInt(response.headers.get('retry-after') || '', 10) || 0;
    throw upstreamError(response.status, raw, retryAfter);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new HTTPError(
      502,
      'API вернул ответ в неожиданном формате. Попробуйте ещё раз.',
      'BAD_UPSTREAM_JSON',
    );
  }

  const content = contentToText(data?.choices?.[0]?.message?.content).trim();
  if (!content) {
    throw new HTTPError(
      502,
      'Модель вернула пустой ответ. Попробуйте ещё раз или выберите другую модель.',
      'EMPTY_RESPONSE',
    );
  }

  return {
    content,
    usage: data.usage || null,
    finishReason: data?.choices?.[0]?.finish_reason || null,
  };
}
