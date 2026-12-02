import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMessages, demoSolution, parseSolution } from '../server/solution.mjs';

const CPP = `#include <bits/stdc++.h>
using namespace std;

int main() {
    int a, b;
    cin >> a >> b;
    cout << a + b << '\\n';
    return 0;
}
`;

test('разбирает основной формат с маркерами', () => {
  const raw = `<<<CODE>>>
\`\`\`cpp
${CPP}\`\`\`
<<<EXPLANATION>>>
Складываем два числа. Сложность O(1).
<<<END>>>`;

  const result = parseSolution(raw);
  assert.equal(result.format, 'markers');
  assert.equal(result.code, `${CPP.trim()}\n`);
  assert.ok(!result.code.includes('```'));
  assert.equal(result.explanation, 'Складываем два числа. Сложность O(1).');
});

test('понимает JSON и markdown-обёртку', () => {
  const raw = `\`\`\`json
${JSON.stringify({ code: CPP, explanation: 'Идея: сложение.' })}
\`\`\``;

  const result = parseSolution(raw);
  assert.equal(result.format, 'json');
  assert.match(result.code, /int main/);
  assert.equal(result.explanation, 'Идея: сложение.');
});

test('достаёт код из обычного fenced-блока и очищает пояснения', () => {
  const raw = `Вот решение:
\`\`\`cpp
${CPP}\`\`\`

Объяснение: просто складываем числа.`;

  const result = parseSolution(raw);
  assert.equal(result.format, 'fence');
  assert.match(result.code, /#include <bits\/stdc\+\+\.h>/);
  assert.equal(result.explanation, 'просто складываем числа.');
});

test('принимает голый код без оформления', () => {
  const result = parseSolution(CPP);
  assert.equal(result.format, 'raw');
  assert.equal(result.explanation, '');
  assert.match(result.code, /return 0;/);
});

test('не пропускает ответ без полной программы', () => {
  assert.throws(
    () => parseSolution('Извините, я не могу решить эту задачу.'),
    (error) => error.code === 'BAD_MODEL_OUTPUT' && error.status === 502,
  );
  assert.throws(
    () => parseSolution('```cpp\n#include <iostream>\n// только фрагмент\n```'),
    (error) => error.code === 'BAD_MODEL_OUTPUT',
  );
});

test('не пропускает пустой ответ', () => {
  assert.throws(() => parseSolution('   '), (error) => error.code === 'EMPTY_RESPONSE');
});

test('собирает сообщения с условием задачи и уровнем объяснения', () => {
  const messages = buildMessages('Найдите сумму двух чисел.');
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /<<<CODE>>>/);
  assert.match(messages[1].content, /Найдите сумму двух чисел/);

  const brief = buildMessages('Задача.', 'brief');
  assert.match(brief[0].content, /2–3 коротких предложения/);

  const lines = buildMessages('Задача.', 'lines');
  assert.match(lines[0].content, /построчн/i);
  assert.match(lines[0].content, /фрагмента кода/);

  const fallback = buildMessages('Задача.', 'unknown');
  assert.match(fallback[0].content, /2–4 небольших абзаца/);
});

test('демо подбирает пример под ключевое слово', () => {
  const palindrome = demoSolution('Проверьте, является ли строка палиндромом');
  assert.equal(palindrome.demo, true);
  assert.match(palindrome.code, /palindrome/);
  assert.ok(!palindrome.explanation.includes('Демо-режим'));
  assert.equal(palindrome.explanationLevel, 'detailed');

  const brief = demoSolution('Проверьте строку на палиндром', 'brief');
  const lines = demoSolution('Проверьте строку на палиндром', 'lines');
  assert.equal(brief.explanationLevel, 'brief');
  assert.equal(lines.explanationLevel, 'lines');
  assert.match(lines.explanation, /Разбор по смысловым блокам/);
  assert.match(lines.explanation, /— `getline/);
  assert.ok(brief.explanation.length < lines.explanation.length);

  const gcd = demoSolution('Найдите НОД двух чисел');
  assert.match(gcd.code, /std::gcd/);

  const sum = demoSolution('Даны два числа');
  assert.match(sum.code, /a \+ b/);
  for (const demo of [palindrome, gcd, sum, brief, lines]) {
    assert.match(demo.code, /int main/);
    assert.ok(demo.explanation.length > 40);
  }
});
