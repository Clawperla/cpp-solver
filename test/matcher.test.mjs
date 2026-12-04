import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createMatcher, normalizeText, tokenize } from '../lib/matcher.mjs';

const data = JSON.parse(fs.readFileSync(new URL('../data/tasks.json', import.meta.url), 'utf8'));
const matcher = createMatcher(data.tasks);

test('нормализация приводит текст к нижнему регистру и убирает пунктуацию', () => {
  assert.equal(normalizeText('Даны ДВА числа, найдите сумму!'), 'даны два числа найдите сумму');
});

test('стоп-слова и окончания не мешают поиску', () => {
  const tokens = tokenize('Даны два целых числа. Найдите их сумму.');
  assert.ok(tokens.includes('два'));
  assert.ok(tokens.includes('сумм'));
  assert.ok(!tokens.includes('найдите'));
});

test('запрос про сумму находит задачу суммы', () => {
  const [best] = matcher.search('Даны два числа. Найдите их сумму.');
  assert.equal(best.id, 'sum-two');
  assert.ok(best.score > 0.3);
});

test('запрос про максимум трёх чисел находит нужную задачу', () => {
  const [best] = matcher.search('Максимум из трёх целых чисел');
  assert.equal(best.id, 'max-three');
  assert.ok(best.score > 0.5);
});

test('запрос про палиндром находит палиндром', () => {
  const [best] = matcher.search('Проверить, является ли строка палиндромом');
  assert.equal(best.id, 'palindrome');
});

test('неизвестная тема не даёт ложного точного совпадения', () => {
  const matches = matcher.search('Задача про драконов и подземелья');
  assert.equal(matches.length, 0);
});

test('в базе есть решения и тесты для всех задач', () => {
  assert.ok(data.tasks.length >= 10);
  for (const task of data.tasks) {
    assert.ok(task.solution.includes('int main'), `${task.id}: нет main`);
    assert.ok(task.solution.includes('std::'), `${task.id}: нет std::`);
    assert.ok(Array.isArray(task.tests) && task.tests.length > 0, `${task.id}: нет тестов`);
  }
});
