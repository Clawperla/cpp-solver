import { HTTPError } from './util.mjs';

export const EXPLANATION_LEVELS = ['brief', 'detailed', 'lines'];

const EXPLANATION_INSTRUCTIONS = {
  brief: `Объяснение — 2–3 коротких предложения. Только суть: идея, почему работает, сложность. Без списков и построчного разбора.`,
  detailed: `Объяснение — 2–4 небольших абзаца или список с маркерами «—». Что за идея/алгоритм, почему он работает, сложность по времени и памяти, важные крайние случаи.`,
  lines: `Объяснение — построчный/поблочный разбор кода. 5–12 пунктов, каждый начинается с маркера «—» и фрагмента кода в обратных кавычках, затем короткое объяснение. Разбирай смысловые строки и блоки, а не каждую скобку. Номера строк указывай только если уверен в них. В конце — сложность.`,
};

const EXPLANATION_LABELS = {
  brief: 'кратко',
  detailed: 'подробно',
  lines: 'построчный разбор',
};

const COMMON_EXPLANATION_RULES = `- Пиши простым русским языком. Без LaTeX, markdown-заголовков и блоков кода; отдельные фрагменты в обратных кавычках разрешены.
- В конце обязательно укажи сложность по времени и памяти.
- Если условие неполное или неоднозначное — выбери разумную трактовку и укажи её в начале объяснения.
- Не добавляй примеры запуска, тесты и рассуждения о процессе.`;

export const SYSTEM_PROMPT = `Ты — опытный преподаватель программирования и спортивного программирования на C++.
Твоя задача — решить учебную задачу и понятно объяснить решение по-русски.

ФОРМАТ ОТВЕТА — строго такой, без вступлений и текста вокруг:

<<<CODE>>>
\`\`\`cpp
...полный код...
\`\`\`
<<<EXPLANATION>>>
...объяснение...
<<<END>>>

ПРАВИЛА ДЛЯ КОДА:
1. Это законченная программа на C++17: необходимые #include, функция int main, чтение данных из stdin и вывод в stdout.
2. Строго соблюдай формат ввода и вывода из условия. Не добавляй подсказки вроде «Введите число:» — онлайн-системы этого не любят.
3. Используй только стандартную библиотеку C++. Код должен компилироваться командой g++ -std=c++17 -O2.
4. Если в условии явно просят только функцию или класс, всё равно добавь int main с примером использования, чтобы программу можно было собрать целиком.
5. Комментарии — короткие, на русском и только по делу.

Не используй маркеры <<<CODE>>>, <<<EXPLANATION>>> и <<<END>>> внутри кода или объяснения.
Не пиши ничего до <<<CODE>>> и после <<<END>>>.`;

export function normalizeExplanationLevel(value) {
  return EXPLANATION_LEVELS.includes(value) ? value : 'detailed';
}

export function buildMessages(problem, explanationLevel = 'detailed') {
  const level = normalizeExplanationLevel(explanationLevel);
  const system = `${SYSTEM_PROMPT}

ПРАВИЛА ДЛЯ ОБЪЯСНЕНИЯ (уровень: ${EXPLANATION_LABELS[level]}):
${EXPLANATION_INSTRUCTIONS[level]}

ОБЩИЕ ТРЕБОВАНИЯ К ОБЪЯСНЕНИЮ:
${COMMON_EXPLANATION_RULES}`;

  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `Реши эту учебную задачу по программированию на C++.\n\n<task>\n${problem}\n</task>`,
    },
  ];
}

function stripCodeFence(value) {
  let code = String(value ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (!code) return '';

  // Если модель завернула код в ```cpp ... ```, берём только содержимое блока,
  // даже когда перед ним осталась пояснительная фраза.
  const fenced = code.match(/```[ \t]*[A-Za-z0-9_+.-]*[ \t]*\n([\s\S]*?)```/);
  if (fenced) code = fenced[1];

  code = code
    .replace(/^```[A-Za-z0-9_+.-]*[ \t]*\n?/, '')
    .replace(/\n?```[ \t]*$/, '')
    .trim();

  return code;
}

function normalizeCode(value) {
  let code = stripCodeFence(value);

  // Если перед кодом остался пояснительный текст, начинаем с первого #include.
  if (!/^\s*(?:#|\/\/|\/\*|using\b|namespace\b|int\s+main\b|auto\s+main\b)/.test(code)) {
    const includeAt = code.indexOf('#include');
    if (includeAt > 0) code = code.slice(includeAt);
  }

  code = code
    .replace(/\n?```[ \t]*$/, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trim();

  if (!code) return '';
  if (code.length > 50000) {
    throw new HTTPError(
      502,
      'Модель вернула слишком длинный код. Попробуйте ещё раз или выберите другую модель.',
      'CODE_TOO_LONG',
    );
  }

  return `${code}\n`;
}

function looksLikeCpp(code) {
  return /\b(?:int|auto)\s+main\s*\(/.test(code) && code.length >= 20;
}

function cleanExplanation(value) {
  let text = String(value ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) return '';

  text = text
    .replace(/^```[A-Za-z0-9_+.-]*[ \t]*\n?/, '')
    .replace(/\n?```[ \t]*$/, '')
    .replace(/^<<<END>>>$/gim, '')
    .trim();

  text = text
    .replace(/^(?:вот[ \t]+)?(?:готовое[ \t]+)?(?:решение|код|ответ)[ \t]*[:.]?[ \t]*\n+/i, '')
    .replace(/^(?:\*\*)?(?:объяснение|пояснение)(?:\*\*)?\s*[:：-]\s*/i, '')
    .replace(/^(?:\*\*)?explanation(?:\*\*)?\s*[:：-]\s*/i, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (text.length > 6000) text = `${text.slice(0, 6000).trimEnd()}…`;
  return text;
}

function firstString(object, keys) {
  for (const key of keys) {
    const value = object?.[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return '';
}

function parseJsonFallback(text) {
  const candidates = [text.trim()];
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(text.slice(first, last + 1));

  for (const candidate of candidates) {
    let data;
    try {
      data = JSON.parse(candidate.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''));
    } catch {
      continue;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;

    const nested =
      data.solution && typeof data.solution === 'object' && !Array.isArray(data.solution)
        ? data.solution
        : null;
    const code = firstString(data, ['code', 'cpp', 'cpp_code', 'source']) ||
      firstString(nested, ['code', 'cpp', 'cpp_code', 'source']);
    const explanation =
      firstString(data, ['explanation', 'explain', 'description', 'comment']) ||
      firstString(nested, ['explanation', 'explain', 'description', 'comment']);
    if (!code) continue;

    const normalized = normalizeCode(code);
    if (normalized && looksLikeCpp(normalized)) {
      return { code: normalized, explanation: cleanExplanation(explanation), format: 'json' };
    }
  }
  return null;
}

function parseFencedFallback(text) {
  const fence = /```[ \t]*(?:cpp|c\+\+|cxx|cc|)[ \t]*\n([\s\S]*?)```/i.exec(text);
  if (!fence) return null;

  const code = normalizeCode(fence[1]);
  if (!looksLikeCpp(code)) return null;

  const before = text.slice(0, fence.index);
  const after = text.slice(fence.index + fence[0].length);
  const explanation = cleanExplanation(`${before}\n${after}`);
  return { code, explanation, format: 'fence' };
}

/**
 * Достаёт код и объяснение из свободного ответа модели.
 * Основной формат — маркеры, но на всякий случай поддерживаются JSON и обычный
 * markdown-блок: бесплатные модели иногда игнорируют инструкции.
 */
export function parseSolution(raw) {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (!text) {
    throw new HTTPError(502, 'Модель вернула пустой ответ.', 'EMPTY_RESPONSE');
  }

  const marker = /<<<\s*CODE\s*>>>\s*([\s\S]*?)(?:\s*<<<\s*EXPLANATION\s*>>>\s*([\s\S]*?))?(?:\s*<<<\s*END\s*>>>|$)/i.exec(text);
  if (marker) {
    const code = normalizeCode(marker[1]);
    if (looksLikeCpp(code)) {
      return {
        code,
        explanation: cleanExplanation(marker[2] || ''),
        format: 'markers',
      };
    }
  }

  const fromJson = parseJsonFallback(text);
  if (fromJson) return fromJson;

  const fromFence = parseFencedFallback(text);
  if (fromFence) return fromFence;

  const rawCode = normalizeCode(text);
  if (looksLikeCpp(rawCode)) {
    return { code: rawCode, explanation: '', format: 'raw' };
  }

  throw new HTTPError(
    502,
    'Не удалось разобрать ответ модели: в нём нет полной программы на C++. Попробуйте ещё раз или смените модель.',
    'BAD_MODEL_OUTPUT',
  );
}

const DEMO_SUM = {
  code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    long long a, b;
    if (!(cin >> a >> b)) return 0;

    cout << a + b << '\\n';
    return 0;
}
`,
  summary: 'Читаем два числа, складываем и выводим результат. `long long` защищает от переполнения.',
  complexity: 'O(1) по времени и O(1) по памяти',
  detailed: `Программа читает два целых числа и выводит их сумму. Тип \`long long\` защищает от переполнения, если числа близки к границам \`int\`.

Сложность — O(1) по времени и O(1) по памяти.`,
  lineNotes: [
    '`#include <bits/stdc++.h>` — подключает стандартные библиотеки C++.',
    '`using namespace std;` — позволяет писать `cin` и `cout` без `std::`.',
    '`int main()` — точка входа в программу.',
    '`ios::sync_with_stdio(false);` и `cin.tie(nullptr);` — ускоряют ввод-вывод.',
    '`long long a, b;` — 64-битный тип, чтобы сумма не переполнила `int`.',
    '`if (!(cin >> a >> b)) return 0;` — проверяет, что оба числа прочитаны.',
    "`cout << a + b << '\\n';` — выводит сумму и перевод строки.",
    '`return 0;` — сообщает об успешном завершении.',
  ],
};

const DEMO_PALINDROME = {
  code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    string s;
    getline(cin, s);

    size_t l = 0, r = s.size();
    while (l < r && isspace(static_cast<unsigned char>(s[l]))) ++l;
    while (r > l && isspace(static_cast<unsigned char>(s[r - 1]))) --r;

    bool palindrome = true;
    for (size_t i = l, j = r; i < j; ++i, --j) {
        if (s[i] != s[j - 1]) {
            palindrome = false;
            break;
        }
    }

    cout << (palindrome ? "YES" : "NO") << '\\n';
    return 0;
}
`,
  summary: 'Строка читается целиком, пробелы по краям отбрасываются, а два указателя сравнивают символы с концов.',
  complexity: 'O(n) по времени и O(1) дополнительной памяти',
  detailed: `Строка читается целиком, пробелы по краям отбрасываются. Два указателя идут с начала и конца: если символы не совпали, строка не палиндром.

Сложность — O(n) по времени и O(1) дополнительной памяти.`,
  lineNotes: [
    '`getline(cin, s)` — читает строку целиком, включая пробелы.',
    '`size_t l = 0, r = s.size();` — ставит указатели на начало и конец.',
    '`while (l < r && isspace(...))` — пропускает пробелы слева.',
    '`while (r > l && isspace(...))` — пропускает пробелы справа.',
    '`for (size_t i = l, j = r; i < j; ++i, --j)` — сравнивает пары символов с концов.',
    '`if (s[i] != s[j - 1])` — несовпадение означает, что это не палиндром.',
    "`cout << (palindrome ? \"YES\" : \"NO\") << '\\n';` — выводит ответ.",
    '`isspace(static_cast<unsigned char>(...))` — безопасно проверяет пробельные символы.',
  ],
};

const DEMO_GCD = {
  code: `#include <bits/stdc++.h>
using namespace std;

int main() {
    ios::sync_with_stdio(false);
    cin.tie(nullptr);

    long long a, b;
    if (!(cin >> a >> b)) return 0;

    a = llabs(a);
    b = llabs(b);
    cout << std::gcd(a, b) << '\\n';
    return 0;
}
`,
  summary: 'Используется алгоритм Евклида через `std::gcd`; модули чисел нужны, чтобы корректно работать с отрицательными значениями.',
  complexity: 'O(log min(a, b)) по времени и O(1) по памяти',
  detailed: `Используется алгоритм Евклида через \`std::gcd\` из C++17. Модули чисел нужны, чтобы корректно работать с отрицательными значениями.

Сложность — O(log min(a, b)) по времени и O(1) по памяти.`,
  lineNotes: [
    '`long long a, b;` — хранит числа в 64-битном типе.',
    '`if (!(cin >> a >> b)) return 0;` — проверяет, что оба числа прочитаны.',
    '`a = llabs(a); b = llabs(b);` — берёт модули, чтобы НОД не зависел от знака.',
    '`std::gcd(a, b)` — алгоритм Евклида из C++17.',
    "`cout << std::gcd(a, b) << '\\n';` — выводит НОД и перевод строки.",
    '`return 0;` — сообщает об успешном завершении.',
  ],
};

function buildDemoExplanation(demo, level) {
  if (level === 'brief') {
    return `${demo.summary} Сложность — ${demo.complexity}.`;
  }
  if (level === 'lines') {
    const notes = demo.lineNotes.map((note) => `— ${note}`).join('\n');
    return `${demo.summary}\n\nРазбор по смысловым блокам:\n${notes}\n\nСложность — ${demo.complexity}.`;
  }
  return demo.detailed;
}

export function demoSolution(problem, explanationLevel = 'detailed') {
  const level = normalizeExplanationLevel(explanationLevel);
  const text = problem.toLowerCase();
  let demo = DEMO_SUM;

  if (/палиндром/.test(text)) demo = DEMO_PALINDROME;
  else if (/(нод|gcd|наибольш\w* общ\w* делител)/.test(text)) demo = DEMO_GCD;

  return {
    code: demo.code,
    explanation: buildDemoExplanation(demo, level),
    format: 'demo',
    demo: true,
    explanationLevel: level,
  };
}
