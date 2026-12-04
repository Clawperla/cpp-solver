const STOPWORDS = new Set([
  'и', 'в', 'во', 'на', 'с', 'со', 'по', 'для', 'что', 'это', 'как', 'из',
  'не', 'или', 'а', 'к', 'у', 'о', 'об', 'от', 'до', 'за', 'же', 'бы',
  'мы', 'вы', 'они', 'оно', 'она', 'дан', 'дана', 'дано', 'даны', 'данный',
  'задан', 'задана', 'задано', 'заданы', 'нужно', 'требуется', 'найти',
  'найдите', 'вывести', 'выведите', 'который', 'которая', 'которые', 'при',
  'если', 'то', 'также', 'все', 'всё', 'его', 'её', 'их', 'этот', 'эта',
]);

const NUMBER_WORDS = new Map([
  ['два', '2'], ['две', '2'], ['двух', '2'], ['двум', '2'], ['двумя', '2'],
  ['три', '3'], ['трех', '3'], ['трёх', '3'], ['трем', '3'], ['тремя', '3'],
  ['четыре', '4'], ['четырех', '4'], ['четырёх', '4'],
]);

const SUFFIXES = [
  'иями', 'ями', 'ами', 'ией', 'иям', 'ием', 'иях', 'ыми', 'ими',
  'ого', 'его', 'ому', 'ему', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие',
  'ой', 'ей', 'ый', 'ий', 'ов', 'ев', 'ам', 'ям', 'ах', 'ях',
  'а', 'я', 'о', 'е', 'ы', 'и', 'у', 'ю', 'ь',
];

export function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^a-zа-я0-9]+/gi, ' ')
    .trim();
}

export function stem(word) {
  let result = word;
  for (const suffix of SUFFIXES) {
    if (result.length - suffix.length >= 3 && result.endsWith(suffix)) {
      result = result.slice(0, -suffix.length);
      break;
    }
  }
  return result;
}

export function tokenize(value) {
  const tokens = normalizeText(value).split(/\s+/).filter(Boolean);
  const result = [];
  for (const token of tokens) {
    if (token.length < 2 || STOPWORDS.has(token)) continue;
    const normalized = NUMBER_WORDS.get(token) || stem(token);
    result.push(normalized);
  }
  return result;
}

function documentText(task) {
  const examples = Array.isArray(task.examples)
    ? task.examples.map((example) => `${example.input} ${example.output}`).join(' ')
    : '';
  return [
    task.title,
    task.title,
    task.statement,
    task.input,
    task.output,
    (task.tags || []).join(' '),
    (task.tags || []).join(' '),
    examples,
  ].join(' ');
}

function buildVector(tokens, idf) {
  const tf = new Map();
  for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
  const vector = new Map();
  let norm = 0;
  for (const [token, count] of tf) {
    const weight = (1 + Math.log(count)) * (idf.get(token) || 1);
    vector.set(token, weight);
    norm += weight * weight;
  }
  return { vector, norm: Math.sqrt(norm) || 1 };
}

function cosine(left, right) {
  let dot = 0;
  const [small, large] = left.vector.size <= right.vector.size
    ? [left.vector, right.vector]
    : [right.vector, left.vector];
  for (const [token, weight] of small) {
    const other = large.get(token);
    if (other) dot += weight * other;
  }
  return dot / (left.norm * right.norm) || 0;
}

function confidenceFor(score) {
  if (score >= 0.55) return 'высокая';
  if (score >= 0.28) return 'средняя';
  return 'низкая';
}

function publicTask(task) {
  return {
    id: task.id,
    title: task.title,
    statement: task.statement,
    tags: task.tags || [],
    difficulty: task.difficulty || 'easy',
    example: task.examples?.[0] || null,
  };
}

export function createMatcher(tasks) {
  if (!Array.isArray(tasks) || !tasks.length) {
    throw new Error('Нужен непустой массив задач');
  }

  const documents = tasks.map((task) => {
    const tokens = tokenize(documentText(task));
    const tf = new Map();
    for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
    return { task, tokens, tf, normalized: normalizeText(documentText(task)) };
  });

  const documentFrequency = new Map();
  for (const document of documents) {
    for (const token of new Set(document.tokens)) {
      documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
    }
  }
  const idf = new Map();
  for (const [token, count] of documentFrequency) {
    idf.set(token, Math.log((documents.length + 1) / (count + 1)) + 1);
  }
  for (const document of documents) {
    document.tokens = document.tokens;
    document.vector = buildVector(document.tokens, idf);
  }

  function search(query, limit = 5) {
    const text = String(query ?? '').trim();
    if (!text) return [];
    const queryTokens = tokenize(text);
    if (!queryTokens.length) return [];
    const queryVector = buildVector(queryTokens, idf);
    const normalizedQuery = normalizeText(text);

    return documents
      .map((document) => {
        let score = cosine(queryVector, document.vector);
        const title = normalizeText(document.task.title);
        if (normalizedQuery.includes(title) || title.includes(normalizedQuery)) score += 0.25;
        const titleTokens = new Set(tokenize(document.task.title));
        const querySet = new Set(queryTokens);
        let titleOverlap = 0;
        for (const token of querySet) if (titleTokens.has(token)) titleOverlap += 1;
        if (titleOverlap / Math.max(1, querySet.size) >= 0.5) score += 0.12;
        for (const tag of document.task.tags || []) {
          const normalizedTag = normalizeText(tag);
          if (normalizedQuery.includes(normalizedTag)) score += 0.04;
        }
        score = Math.min(0.99, Math.round(score * 1000) / 1000);
        return {
          ...publicTask(document.task),
          score,
          confidence: confidenceFor(score),
        };
      })
      .filter((match) => match.score > 0.02)
      .sort((left, right) => right.score - left.score)
      .slice(0, limit);
  }

  return { search, publicTask };
}
