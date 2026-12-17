import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APP_VERSION } from '../server/config.mjs';

const root = new URL('../', import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), 'utf8');
const html = read('public/index.html');
const app = read('public/app.js');
const readme = read('README.md');
const docs = read('docs/ARCHITECTURE.md');

test('версия синхронизирована в server, HTML, README и package', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, APP_VERSION);
  assert.match(html, new RegExp(`<meta name="application-version" content="${APP_VERSION}">`));
  assert.match(html, new RegExp(`footer-version">v${APP_VERSION}<`));
  assert.match(readme, new RegExp(`Актуальная версия:\\*\\* \`${APP_VERSION}\``));
  assert.match(docs, new RegExp(`Версия: \\*\\*${APP_VERSION}\\*\\*`));
});

test('в статическом HTML и README есть явное предупреждение о Pollinations и Judge0', () => {
  assert.match(html, /id="privacyBanner"[^>]*hidden/);
  assert.match(html, /embed-init\.js/);
  assert.match(read('public/styles.css'), /html\.embed-mode/);
  assert.match(html, /id="privacyText"/);
  assert.match(html, /Pollinations/);
  assert.match(html, /Judge0/);
  assert.match(readme, /Конфиденциальность/);
  assert.match(readme, /Pollinations/);
  assert.match(readme, /Judge0/);
  assert.match(readme, /Демо-режим/);
  assert.match(readme, /18–21/);
});

test('в основном клиенте нет старых фраз про обязательный API-ключ', () => {
  assert.doesNotMatch(html, /presentation\.html/);
  assert.doesNotMatch(html, /Для решения задач нужен API-ключ/);
  assert.doesNotMatch(html, /Данные не отправляются наружу/);
  assert.match(app, /updatePrivacyNotice/);
  assert.match(app, /Куда уходит задача/);
  assert.match(app, /Демо-режим/);
});

test('в клиентском коде нет зашитых ключей', () => {
  const client = [html, app].join('\n');
  assert.doesNotMatch(client, /sk-[A-Za-z0-9_-]{20,}/);
  assert.doesNotMatch(client, /AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(client, /gsk_[A-Za-z0-9]{20,}/);
});


test('интерактивная презентация синхронизирована и содержит приватность/заметки', () => {
  const presentation = read('public/presentation.html');
  const script = read('public/presentation.js');
  assert.match(presentation, new RegExp(`content="${APP_VERSION}"`));
  assert.match(presentation, /Slide|slide|Заметки/);
  assert.match(presentation, /Pollinations/);
  assert.match(presentation, /Judge0/);
  assert.match(presentation, /notesPanel/);
  assert.match(script, /data-arch/);
  assert.match(script, /notesPanel/);
  assert.match(script, /mockSolveBtn/);
  assert.match(presentation, /site-frame__iframe/);
  assert.match(script, /initSiteFrames/);
  assert.equal((presentation.match(/<section class="slide/g) || []).length, 15);
  assert.match(presentation, /data-title="Встроенная модель и настройки"/);
  assert.match(presentation, /data-title="Результат: редактор, проверка и экспорт"/);
});


test('портал ведёт на облачные сайты, презентацию, базу задач и локальные версии', () => {
  const hub = read('public/sites/index.html');
  assert.match(hub, /https:\/\/clawperla\.github\.io\//);
  assert.match(hub, /https:\/\/clawperla\.github\.io\/presentation\.html/);
  assert.match(hub, /https:\/\/clawperla\.github\.io\/tasks\//);
  assert.match(hub, /http:\/\/localhost:8787\//);
  assert.match(hub, /http:\/\/localhost:8788\//);
  assert.match(hub, /application-version" content="0\.16\.0"/);
});
