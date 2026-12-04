(() => {
  'use strict';

  const DIFFICULTY_LABELS = { easy: 'легко', medium: 'средне', hard: 'сложно' };
  const state = {
    tasks: [],
    query: '',
    lastView: 'catalog',
    activeTag: '',
    selectedTask: null,
    toastTimer: null,
  };

  const els = {
    form: document.querySelector('#searchForm'),
    query: document.querySelector('#query'),
    searchBtn: document.querySelector('#searchBtn'),
    resultsSection: document.querySelector('#resultsSection'),
    resultsList: document.querySelector('#resultsList'),
    resultsQuery: document.querySelector('#resultsQuery'),
    resultsEmpty: document.querySelector('#resultsEmpty'),
    clearSearch: document.querySelector('#clearSearch'),
    taskSection: document.querySelector('#taskSection'),
    taskContent: document.querySelector('#taskContent'),
    backToResults: document.querySelector('#backToResults'),
    catalogList: document.querySelector('#catalogList'),
    tagFilters: document.querySelector('#tagFilters'),
    taskCount: document.querySelector('#taskCount'),
    toast: document.querySelector('#toast'),
  };

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, 2200);
  }

  function difficultyBadge(value) {
    return make('span', `difficulty ${value || 'easy'}`, DIFFICULTY_LABELS[value] || value || 'легко');
  }

  function tagNodes(tags) {
    return (tags || []).map((tag) => make('span', 'tag', tag));
  }

  async function fetchJson(url, options) {
    const response = await fetch(url, options);
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new Error(data?.error || `Сервер вернул HTTP ${response.status}`);
    }
    return data;
  }

  function setSearching(busy) {
    els.searchBtn.disabled = busy;
    els.searchBtn.querySelector('span').textContent = busy ? 'Ищу…' : 'Найти похожие';
    els.query.readOnly = busy;
  }

  function renderResults(data) {
    state.query = data.query;
    state.lastView = 'results';
    els.resultsSection.hidden = false;
    els.taskSection.hidden = true;
    els.resultsList.replaceChildren();
    els.resultsEmpty.hidden = data.matches.length > 0;

    const query = make('span');
    query.textContent = `Запрос: «${data.query}»`;
    const count = document.createTextNode(` · найдено: ${data.matches.length}`);
    const strong = make('strong');
    strong.append(query);
    els.resultsQuery.replaceChildren(strong, count);

    for (const match of data.matches) {
      const card = make('button', 'result-card');
      card.type = 'button';
      card.dataset.taskId = match.id;

      const body = make('div');
      body.append(
        make('h3', '', match.title),
        make('p', '', match.statement),
      );
      const meta = make('div', 'result-meta');
      meta.append(difficultyBadge(match.difficulty), ...tagNodes(match.tags));
      body.append(meta);

      const score = make('div', 'score');
      const percent = Math.max(1, Math.round(match.score * 100));
      score.append(
        make('span', 'score-value', `${percent}%`),
        make('span', 'score-label', `похожесть · ${match.confidence}`),
      );
      const bar = document.createElement('progress');
      bar.className = 'score-bar';
      bar.max = 100;
      bar.value = percent;
      score.append(bar);

      card.append(body, score);
      els.resultsList.append(card);
    }

    els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function search(query) {
    const text = String(query || '').trim();
    if (text.length < 2) {
      showToast('Введите хотя бы два символа');
      els.query.focus();
      return;
    }
    setSearching(true);
    try {
      const data = await fetchJson('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: text }),
      });
      renderResults(data);
    } catch (error) {
      showToast(error.message || 'Не удалось выполнить поиск');
    } finally {
      setSearching(false);
    }
  }

  function exampleCard(label, value) {
    const card = make('div', 'example-card');
    card.append(make('h4', '', label));
    const pre = make('pre');
    pre.textContent = value;
    card.append(pre);
    return card;
  }

  function renderTask(task) {
    state.selectedTask = task;
    els.taskSection.hidden = false;
    els.resultsSection.hidden = true;
    els.taskContent.replaceChildren();

    const head = make('div');
    head.append(make('h2', 'task-title', task.title));
    head.append(make('p', 'task-statement', task.statement));
    const tags = make('div', 'task-tags');
    tags.append(difficultyBadge(task.difficulty), ...tagNodes(task.tags));
    head.append(tags);
    els.taskContent.append(head);

    const io = make('div', 'io-grid');
    const input = make('div', 'io-card');
    input.append(make('h3', '', 'Входные данные'), make('p', '', task.input));
    const output = make('div', 'io-card');
    output.append(make('h3', '', 'Выходные данные'), make('p', '', task.output));
    io.append(input, output);
    els.taskContent.append(io);

    if (task.examples?.length) {
      const subhead = make('div', 'subhead');
      subhead.append(make('h3', '', 'Примеры'), make('span', '', `${task.examples.length}`));
      els.taskContent.append(subhead);
      const grid = make('div', 'example-grid');
      task.examples.forEach((example) => {
        const card = make('div', 'example-card');
        card.append(make('h4', '', 'Пример'));
        const pre = make('pre');
        pre.textContent = `Ввод:\n${example.input}\n\nВывод:\n${example.output}`;
        card.append(pre);
        grid.append(card);
      });
      els.taskContent.append(grid);
    }

    const explanationHead = make('div', 'subhead');
    explanationHead.append(make('h3', '', 'Объяснение'));
    els.taskContent.append(explanationHead, make('p', 'explanation', task.explanation));

    const codeHead = make('div', 'subhead');
    codeHead.append(make('h3', '', 'Решение'), make('span', '', 'C++17'));
    els.taskContent.append(codeHead);

    const figure = make('figure', 'code-card');
    const bar = make('div', 'code-bar');
    bar.append(make('span', '', 'solution.cpp'));
    const copy = make('button', '', 'Скопировать');
    copy.type = 'button';
    copy.dataset.copy = 'saved-solution';
    bar.append(copy);
    const pre = make('pre');
    const code = make('code');
    code.textContent = task.solution;
    pre.append(code);
    figure.append(bar, pre);
    els.taskContent.append(figure);

    if (task.tests?.length) {
      const testsHead = make('div', 'subhead');
      testsHead.append(make('h3', '', 'Тесты'), make('span', '', `${task.tests.length}`));
      els.taskContent.append(testsHead);
      const list = make('ol', 'tests');
      task.tests.forEach((test, index) => {
        const row = make('li', 'test-row');
        row.append(make('span', 'test-num', String(index + 1)));
        const inputCell = make('div', 'test-cell');
        inputCell.append(make('label', '', 'ввод'));
        const inPre = make('pre');
        inPre.textContent = test.input || '—';
        inputCell.append(inPre);
        const expectedCell = make('div', 'test-cell');
        expectedCell.append(make('label', '', 'ожидаемый вывод'));
        const outPre = make('pre');
        outPre.textContent = test.expected || '—';
        expectedCell.append(outPre);
        row.append(inputCell, expectedCell);
        list.append(row);
      });
      els.taskContent.append(list);
    }

    els.taskSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function openTask(id) {
    try {
      const task = await fetchJson(`/api/tasks/${encodeURIComponent(id)}`);
      renderTask(task);
    } catch (error) {
      showToast(error.message || 'Не удалось открыть задачу');
    }
  }

  function renderCatalog() {
    els.catalogList.replaceChildren();
    const filtered = state.activeTag
      ? state.tasks.filter((task) => (task.tags || []).includes(state.activeTag))
      : state.tasks;

    for (const task of filtered) {
      const card = make('button', 'catalog-card');
      card.type = 'button';
      card.dataset.taskId = task.id;
      card.append(make('h3', '', task.title), make('p', '', task.statement));

      const foot = make('div', 'card-foot');
      foot.append(difficultyBadge(task.difficulty));
      const firstTag = task.tags?.[0];
      if (firstTag) foot.append(make('span', 'tag', firstTag));
      card.append(foot);
      els.catalogList.append(card);
    }
  }

  function renderTagFilters(tags) {
    els.tagFilters.replaceChildren();
    const all = make('button', 'filter-chip', 'Все');
    all.type = 'button';
    all.dataset.tag = '';
    all.classList.toggle('is-active', !state.activeTag);
    els.tagFilters.append(all);

    for (const tag of tags) {
      const button = make('button', 'filter-chip', tag);
      button.type = 'button';
      button.dataset.tag = tag;
      button.classList.toggle('is-active', state.activeTag === tag);
      els.tagFilters.append(button);
    }
  }

  function goBack() {
    if (state.lastView === 'results') {
      els.taskSection.hidden = true;
      els.resultsSection.hidden = false;
      els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      els.taskSection.hidden = true;
      document.querySelector('#catalog').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // fallback below
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let copied = false;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    return copied;
  }

  function bind() {
    els.form.addEventListener('submit', (event) => {
      event.preventDefault();
      search(els.query.value);
    });

    document.querySelectorAll('[data-example]').forEach((button) => {
      button.addEventListener('click', () => {
        els.query.value = button.dataset.example;
        search(button.dataset.example);
      });
    });

    els.resultsList.addEventListener('click', (event) => {
      const card = event.target.closest('[data-task-id]');
      if (card) openTask(card.dataset.taskId);
    });

    els.catalogList.addEventListener('click', (event) => {
      const card = event.target.closest('[data-task-id]');
      if (card) openTask(card.dataset.taskId);
    });

    els.tagFilters.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tag]');
      if (!button) return;
      state.activeTag = button.dataset.tag;
      renderTagFilters([...new Set(state.tasks.flatMap((task) => task.tags || []))]);
      renderCatalog();
    });

    els.clearSearch.addEventListener('click', () => {
      els.query.value = '';
      state.query = '';
      els.resultsSection.hidden = true;
      els.taskSection.hidden = true;
      document.querySelector('#search').scrollIntoView({ behavior: 'smooth', block: 'start' });
      els.query.focus();
    });

    els.backToResults.addEventListener('click', goBack);
    els.taskContent.addEventListener('click', async (event) => {
      const button = event.target.closest('[data-copy]');
      if (!button || !state.selectedTask) return;
      const copied = await copyText(state.selectedTask.solution);
      showToast(copied ? 'Решение скопировано' : 'Не удалось скопировать');
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !els.taskSection.hidden) goBack();
    });
  }

  async function boot() {
    bind();
    try {
      const [catalog, tasks] = await Promise.all([
        fetchJson('/api/catalog'),
        fetchJson('/api/tasks'),
      ]);
      state.tasks = tasks.tasks;
      els.taskCount.textContent = String(catalog.count);
      renderTagFilters(catalog.tags);
      renderCatalog();
      document.documentElement.dataset.ready = 'true';
    } catch (error) {
      showToast(error.message || 'Не удалось загрузить базу задач');
    }
  }

  boot();
})();
