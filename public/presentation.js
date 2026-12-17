(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const slides = $$('.slide');
  const stage = $('#deckStage');
  const notesPanel = $('#notesPanel');
  const notesBtn = $('#notesBtn');
  const notesText = $('#notesText');
  const toast = $('#deckToast');
  const slideCounter = $('#slideCounter');
  const progressFill = $('#progressFill');
  let index = 0;
  let toastTimer = 0;
  let touchStart = null;

  const SUM_CODE = `#include <iostream>

int main() {
    long long a, b;
    if (std::cin >> a >> b)
        std::cout << a + b << '\\n';
    return 0;
}`;

  const PALINDROME_CODE = `#include <iostream>
#include <string>
#include <algorithm>

int main() {
    std::string s;
    if (std::cin >> s) {
        std::string r = s;
        std::reverse(r.begin(), r.end());
        std::cout << (s == r ? "YES" : "NO") << '\\n';
    }
    return 0;
}`;

  const GCD_CODE = `#include <iostream>

int main() {
    long long a, b;
    if (std::cin >> a >> b) {
        while (b != 0) {
            long long t = a % b;
            a = b;
            b = t;
        }
        std::cout << a << '\\n';
    }
    return 0;
}`;

  const DEMO_TASKS = {
    sum: { problem: 'Даны два целых числа. Найдите их сумму.', code: SUM_CODE },
    palindrome: { problem: 'Проверьте, является ли слово палиндромом.', code: PALINDROME_CODE },
    gcd: { problem: 'Найдите наибольший общий делитель двух чисел.', code: GCD_CODE },
  };

  const ARCH_DETAILS = {
    browser: '<strong>Браузер.</strong> Интерфейс без сборки: условие, уровни объяснения, история, редактор, экспорт. Настройки и история — в localStorage; в облаке там же хранится выбранная модель Pollinations.',
    node: '<strong>Node-сервер.</strong> Принимает условие, выбирает провайдера, собирает запрос, разбирает ответ по маркерам, проверяет наличие <code>int main</code>. В памяти — очередь и лимиты; тексты задач не пишутся в логи.',
    model: '<strong>Модель.</strong> Локальная Ollama по умолчанию; если её нет — бесплатный Pollinations. Другие облачные провайдеры подключаются по ключу. Модель не обучается на ваших задачах.',
    compiler: '<strong>Компилятор.</strong> Linux — g++ в bubblewrap; Windows — локальный g++ без bubblewrap; если локального нет — Judge0. Возвращаются stdout, stderr и код выхода.',
  };

  const PRIVACY_DETAILS = {
    local: '<strong>Локальная модель.</strong> Условие остаётся на компьютере. Если проверка тоже локальная, код никуда не отправляется. Ключи не используются.',
    pollinations: '<strong>Pollinations.</strong> Условие уходит на публичный внешний сервис. Ключ не нужен, но это не приватный режим. Не отправляйте пароли и секретные задачи.',
    judge0: '<strong>Judge0.</strong> При внешней проверке код и тестовый ввод уходят в Judge0. Локальный компилятор на Linux/Windows позволяет этого избежать.',
  };

  const PLATFORM_DETAILS = {
    linux: '<strong>Linux.</strong> Установка — <code>./install.sh</code>, модель — <code>./setup-model.sh</code>, запуск — <code>./start.sh</code>. Компилятор: <code>g++</code> в <code>bubblewrap</code>. WSL и Docker не нужны; Judge0 используется только как резерв, если локального компилятора нет.',
    windows: '<strong>Windows.</strong> Установка — <code>powershell -ExecutionPolicy Bypass -File .\\install.ps1</code>, модель — <code>.\\setup-model.ps1</code>, запуск — <code>.\\start.cmd</code>. Node.js, Ollama и <code>w64devkit</code> работают нативно, без WSL2 и Docker. Компилятор — нативный <code>g++</code> без bubblewrap; без него проверка уходит в Judge0.',
  };

  const PROVIDER_DEFAULTS = {
    local: { model: 'qwen2.5-coder:3b', note: 'Локальная модель: условие остаётся на компьютере, ключ не нужен.' },
    pollinations: { model: 'openai', note: 'Бесплатно и без ключа. Условие уходит на внешний сервис Pollinations.' },
    byok: { model: 'gemini-2.5-flash', note: 'Свой API-ключ. Ключ сохраняется только в этом браузере.' },
    demo: { model: 'демо', note: 'Подготовленные примеры без модели и без ключа.' },
  };

  const TUTORIAL_TEXT = {
    novice: { count: '1 / 18', title: 'Как пользоваться', text: 'Короткий тур: куда нажать, что такое условие, примеры и где появится код.' },
    basic: { count: '1 / 18', title: 'Как пользоваться', text: 'Тур по основным кнопкам: ввод условия, объяснение, запуск, история и настройки.' },
    confident: { count: '1 / 18', title: 'Как пользоваться', text: 'Короткий тур по сайту: условие, примеры, объяснение, запуск решения, доступ, история и настройки.' },
    advanced: { count: '1 / 21', title: 'Как пользоваться', text: 'Тур по основным функциям плюс технические шаги: архитектура, данные, лимиты и отладка.' },
    developer: { count: '1 / 21', title: 'Как пользоваться', text: 'Тур по интерфейсу и архитектуре: API, провайдеры, компиляция, хранение данных, лимиты.' },
    expert: { count: '1 / 21', title: 'Как пользоваться', text: 'Тур по всем уровням: UX, маршрутизация запросов, приватность, sandbox и эксплуатация.' },
  };

  const HISTORY_DATA = [
    { id: 'sum', title: 'Сумма двух чисел', meta: 'A + B · сегодня, 12:40', code: SUM_CODE, explanation: 'Читаем два числа и выводим их сумму.' },
    { id: 'palindrome', title: 'Палиндром', meta: 'Строки · вчера, 18:15', code: PALINDROME_CODE, explanation: 'Разворачиваем строку и сравниваем с исходной.' },
    { id: 'gcd', title: 'НОД двух чисел', meta: 'Алгоритм Евклида · вчера, 18:02', code: GCD_CODE, explanation: 'Пока второе число не ноль, заменяем пару остатком.' },
  ];

  const DB_TASKS = [
    { id: 'sum', title: 'Сумма двух чисел', text: 'Даны два целых числа. Найдите их сумму.', score: 76, code: SUM_CODE },
    { id: 'palindrome', title: 'Палиндром', text: 'Проверьте, является ли слово палиндромом.', score: 64, code: PALINDROME_CODE },
    { id: 'gcd', title: 'НОД двух чисел', text: 'Найдите наибольший общий делитель.', score: 61, code: GCD_CODE },
  ];

  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 1900);
  }

  function copyText(text, okMessage) {
    const fallback = () => {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch { copied = false; }
      area.remove();
      return copied;
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(okMessage)).catch(() => {
        if (fallback()) showToast(okMessage);
        else showToast('Не удалось скопировать');
      });
    } else if (fallback()) showToast(okMessage);
    else showToast('Не удалось скопировать');
  }

  function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function highlight(element) {
    if (!window.hljs || !element) return;
    try {
      element.removeAttribute('data-highlighted');
      window.hljs.highlightElement(element);
    } catch { /* ignore */ }
  }

  function updateNotes() {
    const active = slides[index];
    notesText.textContent = active?.querySelector('.slide-notes')?.textContent?.trim() || '';
  }

  function setSlide(nextIndex, { hash = true } = {}) {
    const bounded = Math.max(0, Math.min(slides.length - 1, nextIndex));
    const previous = index;
    const direction = bounded >= previous ? 'forward' : 'back';
    index = bounded;
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.classList.toggle('is-active', active);
      slide.classList.remove('enter-forward', 'enter-back');
      if (active && i !== previous) slide.classList.add(direction === 'forward' ? 'enter-forward' : 'enter-back');
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    slideCounter.textContent = `${index + 1} / ${slides.length}`;
    progressFill.style.width = `${((index + 1) / slides.length) * 100}%`;
    updateNotes();
    stage.scrollTop = 0;
    if (slides[index]) slides[index].scrollTop = 0;
    setTimeout(() => { if (slides[index]) slides[index].scrollTop = 0; }, 300);
    if (hash) {
      try { history.replaceState(null, '', `#slide-${index + 1}`); } catch { /* ignore */ }
    }
  }

  const next = () => setSlide(index + 1);
  const prev = () => setSlide(index - 1);

  function initArchitecture() {
    $$('[data-arch]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('[data-arch]').forEach((item) => item.classList.toggle('is-selected', item === button));
        $('#archDetail').innerHTML = ARCH_DETAILS[button.dataset.arch] || '';
      });
    });
    $('#archDetail').innerHTML = ARCH_DETAILS.browser;
  }

  function initOverview() {
    $$('[data-goto]').forEach((button) => {
      button.addEventListener('click', () => {
        const target = slides.findIndex((slide) => slide.dataset.title === button.dataset.goto);
        if (target >= 0) setSlide(target);
      });
    });
  }

  function initComposer() {
    const problem = $('#mockProblem');
    const result = $('#mockResult');
    const placeholder = $('#mockPlaceholder');
    const code = $('#mockCode');
    const solve = $('#mockSolveBtn');
    const editorWrap = $('#mockEditorWrap');
    const editor = $('#mockEditor');
    const compile = $('#mockCompile');
    const editBtn = $('#mockEditBtn');
    let task = 'sum';

    $$('[data-mock-example]').forEach((button) => {
      button.addEventListener('click', () => {
        task = button.dataset.mockExample;
        problem.value = DEMO_TASKS[task].problem;
        result.hidden = true;
        placeholder.hidden = false;
      });
    });
    $$('[data-mock-level]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('[data-mock-level]').forEach((item) => item.classList.toggle('is-active', item === button));
      });
    });

    solve.addEventListener('click', () => {
      if (!problem.value.trim()) problem.value = DEMO_TASKS.sum.problem;
      const key = /палиндром/i.test(problem.value) ? 'palindrome' : /НОД|делител/i.test(problem.value) ? 'gcd' : 'sum';
      task = key;
      solve.disabled = true;
      solve.textContent = 'Решаю…';
      result.hidden = true;
      placeholder.hidden = false;
      editorWrap.hidden = true;
      compile.hidden = true;
      setTimeout(() => {
        code.textContent = DEMO_TASKS[task].code;
        highlight(code);
        result.hidden = false;
        placeholder.hidden = true;
        solve.disabled = false;
        solve.innerHTML = 'Решить задачу <span>→</span>';
        editBtn.textContent = 'Редактировать';
      }, 420);
    });

    editBtn.addEventListener('click', () => {
      const editing = editorWrap.hidden;
      if (editing) {
        editor.value = code.textContent;
        editorWrap.hidden = false;
        editBtn.textContent = 'Готово';
        editor.focus();
      } else {
        code.textContent = editor.value;
        highlight(code);
        editorWrap.hidden = true;
        editBtn.textContent = 'Редактировать';
      }
    });

    $('#mockDoneBtn').addEventListener('click', () => {
      code.textContent = editor.value;
      highlight(code);
      editorWrap.hidden = true;
      editBtn.textContent = 'Редактировать';
    });
    $('#mockCopyBtn').addEventListener('click', () => copyText(code.textContent, 'Код скопирован'));
    $('#mockDownloadBtn').addEventListener('click', () => {
      downloadText('solution.cpp', code.textContent);
      showToast('solution.cpp скачан');
    });
    $('#mockPrintBtn').addEventListener('click', () => showToast('На сайте откроется печатный отчёт'));
    $('#mockCheckBtn').addEventListener('click', () => {
      compile.hidden = false;
      compile.textContent = 'Проверка в макете: на сайте код отправится в локальный g++ или Judge0.';
    });
  }

  function initSettings() {
    if (!$('#mockProvider')) return;
    const provider = $('#mockProvider');
    const model = $('#mockModel');
    const keyField = $('#mockKeyField');
    const note = $('#mockProviderNote');
    const preview = $('#settingsMockPreview');
    const storeKey = 'cpp.presentation.settings.v1';

    const refreshProvider = () => {
      const data = PROVIDER_DEFAULTS[provider.value];
      note.textContent = data.note;
      keyField.hidden = provider.value !== 'byok';
    };
    const refreshPreview = () => {
      preview.dataset.previewStyle = $$('[data-mock-style]').find((b) => b.classList.contains('is-active'))?.dataset.mockStyle || 'classic';
      preview.dataset.previewTheme = $$('[data-mock-theme]').find((b) => b.classList.contains('is-active'))?.dataset.mockTheme || 'light';
    };

    provider.addEventListener('change', () => {
      model.value = PROVIDER_DEFAULTS[provider.value].model;
      refreshProvider();
    });
    $$('[data-mock-style]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('[data-mock-style]').forEach((item) => item.classList.toggle('is-active', item === button));
        refreshPreview();
      });
    });
    $$('[data-mock-theme]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('[data-mock-theme]').forEach((item) => item.classList.toggle('is-active', item === button));
        refreshPreview();
      });
    });

    try {
      const saved = JSON.parse(localStorage.getItem(storeKey) || 'null');
      if (saved?.provider && PROVIDER_DEFAULTS[saved.provider]) {
        provider.value = saved.provider;
        model.value = saved.model || PROVIDER_DEFAULTS[saved.provider].model;
        const style = saved.style || 'classic';
        const theme = saved.theme || 'light';
        $$('[data-mock-style]').forEach((item) => item.classList.toggle('is-active', item.dataset.mockStyle === style));
        $$('[data-mock-theme]').forEach((item) => item.classList.toggle('is-active', item.dataset.mockTheme === theme));
      }
    } catch { /* ignore */ }
    refreshProvider();
    refreshPreview();
    $('#mockSettingsSave').addEventListener('click', () => {
      const data = {
        provider: provider.value,
        model: model.value.trim(),
        style: $$('[data-mock-style]').find((b) => b.classList.contains('is-active'))?.dataset.mockStyle || 'classic',
        theme: $$('[data-mock-theme]').find((b) => b.classList.contains('is-active'))?.dataset.mockTheme || 'light',
      };
      try { localStorage.setItem(storeKey, JSON.stringify(data)); } catch { /* ignore */ }
      showToast('Провайдер и модель сохранены в браузере');
    });
  }

  function initEditor() {
    if (!$('#editorMockCode')) return;
    const code = $('#editorMockCode');
    const numbers = $('#editorMockNumbers');
    const input = $('#editorMockInput');
    const toggle = $('#editorMockToggle');
    const reset = $('#editorMockReset');
    const status = $('#editorMockStatus');
    const initial = SUM_CODE;
    let current = initial;

    const render = () => {
      code.textContent = current;
      highlight(code);
      numbers.textContent = current.split('\n').map((_, i) => i + 1).join('\n');
      input.value = current;
    };
    render();
    toggle.addEventListener('click', () => {
      const editing = input.hidden;
      input.hidden = !editing;
      if (editing) {
        input.value = current;
        toggle.textContent = 'Готово';
        input.focus();
      } else {
        current = input.value;
        render();
        toggle.textContent = 'Редактировать';
      }
    });
    reset.addEventListener('click', () => {
      current = initial;
      render();
      input.hidden = true;
      toggle.textContent = 'Редактировать';
      status.textContent = 'Исходный пример восстановлен. Подсветка синтаксиса снова включена.';
    });
    input.addEventListener('input', () => {
      current = input.value;
      code.textContent = current;
      highlight(code);
      numbers.textContent = current.split('\n').map((_, i) => i + 1).join('\n');
      input.value = current;
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        const start = input.selectionStart;
        const end = input.selectionEnd;
        input.value = `${input.value.slice(0, start)}    ${input.value.slice(end)}`;
        input.selectionStart = input.selectionEnd = start + 4;
        input.dispatchEvent(new Event('input'));
      }
    });
  }

  function initCompile() {
    if (!$('#compileInput')) return;
    const input = $('#compileInput');
    const output = $('#compileOutput');
    const stdout = $('#compileStdout');
    const meta = $('#compileMeta');
    const button = $('#compileRun');
    const modeNote = $('#compileModeNote');
    const modeMap = {
      linux: 'Linux: g++ внутри bubblewrap. Локальный запуск и изоляция.',
      windows: 'Windows: нативный g++, без bubblewrap. Judge0 — резерв.',
      judge0: 'Judge0: внешний сервис. Код и тестовый ввод уходят наружу.',
    };
    const refreshMode = () => {
      const active = $$('[data-compile-mode]').find((b) => b.classList.contains('is-active'));
      modeNote.textContent = modeMap[active?.dataset.compileMode] || modeMap.linux;
    };
    $$('[data-compile-mode]').forEach((buttonMode) => {
      buttonMode.addEventListener('click', () => {
        $$('[data-compile-mode]').forEach((item) => item.classList.toggle('is-active', item === buttonMode));
        refreshMode();
      });
    });
    refreshMode();
    button.addEventListener('click', () => {
      button.disabled = true;
      button.textContent = 'Запуск…';
      setTimeout(() => {
        const values = input.value.trim().split(/\s+/).map(Number);
        const ok = values.length >= 2 && values.every(Number.isFinite);
        stdout.textContent = ok ? String(values[0] + values[1]) : 'Введите два целых числа';
        meta.textContent = ok ? 'exit code 0 · stdout · имитация локального запуска' : 'exit code 1 · неверный ввод · имитация';
        output.hidden = false;
        button.disabled = false;
        button.textContent = 'Скомпилировать и запустить';
      }, 280);
    });
  }

  function initHistory() {
    if (!$('#historyMockList')) return;
    const list = $('#historyMockList');
    const detail = $('#historyMockDetail');
    let activeId = HISTORY_DATA[0]?.id;

    const renderDetail = (item) => {
      detail.replaceChildren();
      const title = document.createElement('strong');
      title.textContent = item.title;
      const meta = document.createElement('span');
      meta.className = 'micro';
      meta.textContent = item.meta;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.className = 'language-cpp';
      code.textContent = item.code;
      pre.append(code);
      const explanation = document.createElement('p');
      explanation.textContent = item.explanation;
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'mock-save';
      action.textContent = 'Восстановить';
      action.addEventListener('click', () => showToast(`«${item.title}» восстановлено (макет)`));
      detail.append(title, meta, pre, explanation, action);
      highlight(code);
    };

    const render = () => {
      list.replaceChildren();
      if (!HISTORY_DATA.length) {
        const empty = document.createElement('p');
        empty.className = 'micro';
        empty.textContent = 'История пуста. Новые решения появятся здесь.';
        list.append(empty);
        detail.innerHTML = '<p>Очищено. В реальном сайте останется только текущая задача.</p>';
        return;
      }
      if (!HISTORY_DATA.some((item) => item.id === activeId)) activeId = HISTORY_DATA[0].id;
      HISTORY_DATA.forEach((item) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `history-item${item.id === activeId ? ' is-active' : ''}`;
        button.dataset.historyId = item.id;
        button.innerHTML = `<strong>${item.title}</strong><span>${item.meta}</span>`;
        button.addEventListener('click', () => {
          activeId = item.id;
          render();
        });
        list.append(button);
      });
      renderDetail(HISTORY_DATA.find((item) => item.id === activeId));
    };
    $('#historyClearMock').addEventListener('click', () => {
      HISTORY_DATA.length = 0;
      render();
      showToast('История очищена (макет)');
    });
    render();
  }

  function initExport() {
    if (!$('#exportCode')) return;
    const code = $('#exportCode');
    const explanation = 'Программа читает два числа и выводит сумму. long long защищает от переполнения.';
    $('#exportCopyCode').addEventListener('click', () => copyText(code.textContent, 'Код скопирован'));
    $('#exportCopyExplanation').addEventListener('click', () => copyText(explanation, 'Объяснение скопировано'));
    $('#exportDownload').addEventListener('click', () => {
      downloadText('solution.cpp', code.textContent);
      showToast('solution.cpp скачан');
    });
    $('#exportPrint').addEventListener('click', () => {
      $('#exportPreview').hidden = false;
      showToast('Предпросмотр отчёта готов');
    });
    $('#exportPrintNow').addEventListener('click', () => showToast('На сайте откроется диалог печати / PDF'));
  }

  function initTutorial() {
    const count = $('#tutPreviewCount');
    const title = $('#tutPreviewTitle');
    const text = $('#tutPreviewText');
    const titles = { novice: 'Почти не пользуюсь', basic: 'Базово', confident: 'Уверенный', advanced: 'Продвинутый', developer: 'Разработчик', expert: 'IT-специалист' };
    $$('[data-tut-skill]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('[data-tut-skill]').forEach((item) => item.classList.toggle('is-active', item === button));
        const data = TUTORIAL_TEXT[button.dataset.tutSkill];
        count.textContent = `${data.count} · уровень: ${titles[button.dataset.tutSkill].toLowerCase()}`;
        title.textContent = data.title;
        text.textContent = data.text;
      });
    });
  }

  function initPrivacy() {
    $$('[data-privacy]').forEach((button) => {
      button.addEventListener('click', () => {
        $$('[data-privacy]').forEach((item) => item.classList.toggle('is-active', item === button));
        $('#privacyDetail').innerHTML = PRIVACY_DETAILS[button.dataset.privacy] || '';
      });
    });
    $('#privacyDetail').innerHTML = PRIVACY_DETAILS.local;
  }

  function initPlatform() {
    const detail = $('#platformDetail');
    const buttons = $$('[data-platform]');
    if (!detail || !buttons.length) return;
    const refresh = (name) => {
      buttons.forEach((button) => button.classList.toggle('is-active', button.dataset.platform === name));
      detail.innerHTML = PLATFORM_DETAILS[name] || PLATFORM_DETAILS.linux;
    };
    buttons.forEach((button) => button.addEventListener('click', () => refresh(button.dataset.platform)));
    refresh('linux');
  }

  function initOffline() {
    const status = $('#offlineStatus');
    const refresh = () => {
      const ollama = $('[data-offline="ollama"]').checked;
      const model = $('[data-offline="model"]').checked;
      const compiler = $('[data-offline="compiler"]').checked;
      const missing = [];
      if (!ollama) missing.push('Ollama');
      if (!model) missing.push('модель');
      if (!compiler) missing.push('локальный g++');
      if (!missing.length) {
        status.innerHTML = '<strong>Готово к офлайну.</strong> Ollama + модель + локальный g++ — интернет не нужен.';
      } else {
        const internet = !model || !ollama ? 'Без модели останется Pollinations (нужен интернет) или демо.' : '';
        const judge = !compiler ? 'Проверка уйдёт в Judge0 (нужен интернет).' : '';
        status.innerHTML = `<strong>Не хватает: ${missing.join(', ')}.</strong> ${internet} ${judge}`.trim();
      }
    };
    $$('[data-offline]').forEach((checkbox) => checkbox.addEventListener('change', refresh));
    refresh();
  }

  function initDb() {
    const query = $('#dbQuery');
    const results = $('#dbResults');
    let activeId = null;

    const search = () => {
      const text = query.value.trim().toLowerCase();
      const words = text.split(/\s+/).filter((word) => word.length > 2);
      let list = DB_TASKS.filter((task) => {
        const haystack = `${task.title} ${task.text}`.toLowerCase();
        return !words.length || words.some((word) => haystack.includes(word));
      });
      if (!list.length) list = DB_TASKS;
      results.replaceChildren();
      list.forEach((task) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `db-result${task.id === activeId ? ' is-active' : ''}`;
        button.innerHTML = `<strong>${task.title}</strong><span>${task.text}</span><small>${task.score}% похожести · демо-поиск</small>`;
        button.addEventListener('click', () => {
          activeId = task.id;
          renderDetail(task);
          $$('.db-result', results).forEach((item) => item.classList.toggle('is-active', item === button));
        });
        results.append(button);
      });
      if (list[0]) {
        activeId = list[0].id;
        renderDetail(list[0]);
      }
    };

    const renderDetail = (task) => {
      let detail = $('#dbResultDetail');
      if (!detail) {
        detail = document.createElement('div');
        detail.id = 'dbResultDetail';
        detail.className = 'db-detail';
        results.after(detail);
      }
      detail.replaceChildren();
      const strong = document.createElement('strong');
      strong.textContent = task.title;
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.className = 'language-cpp';
      code.textContent = task.code;
      pre.append(code);
      detail.append(strong, pre);
      highlight(code);
    };

    $('#dbSearch').addEventListener('click', search);
    query.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') search();
    });
    search();
  }

  function initLocalAi() {
    if (!$('#localAiCheck')) return;
    const button = $('#localAiCheck');
    const status = $('#localAiStatus');
    button.addEventListener('click', () => {
      button.disabled = true;
      button.textContent = 'Проверяю Ollama…';
      status.textContent = 'Спрашиваю локальный Ollama и модель qwen2.5-coder:3b…';
      setTimeout(() => {
        status.innerHTML = '<strong>Ollama на связи.</strong> Модель qwen2.5-coder:3b загружена. Это имитация проверки; на сайте используется реальный health-запрос.';
        button.disabled = false;
        button.textContent = 'Проверить снова';
      }, 550);
    });
  }

  function isFieldTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(target.closest('input, textarea, select, [contenteditable]') || target.isContentEditable);
  }

  function handleDeckKey(event) {
    if (isFieldTarget(event.target)) return;
    if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
      event.preventDefault();
      next();
    } else if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
      event.preventDefault();
      prev();
    } else if (event.key === 'Home') {
      event.preventDefault();
      setSlide(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setSlide(slides.length - 1);
    } else if (event.key.toLowerCase() === 'f') {
      $('#fullscreenBtn').click();
    } else if (event.key.toLowerCase() === 'n') {
      notesBtn.click();
    } else if (event.key.toLowerCase() === 't') {
      $('#themeBtn').click();
    } else if (event.key === 'Escape' && !notesPanel.hidden) {
      notesPanel.hidden = true;
      notesBtn.setAttribute('aria-expanded', 'false');
    }
  }

  function bindFrameKeys(frame) {
    try {
      const doc = frame.contentDocument;
      if (!doc || !doc.documentElement || doc.documentElement.dataset.deckKeys) return;
      doc.documentElement.dataset.deckKeys = 'true';
      doc.addEventListener('keydown', handleDeckKey, true);
      const keepTop = () => {
        const active = slides[index];
        if (active) active.scrollTop = 0;
      };
      doc.addEventListener('focusin', keepTop, true);
      setTimeout(keepTop, 250);
      setTimeout(keepTop, 1200);
    } catch {
      // Cross-origin iframe (local task DB) forwards keys via postMessage.
    }
  }

  function initSiteFrames() {
    if (location.port === '8787') {
      $$('iframe[data-view="db"]').forEach((frame) => {
        frame.src = `${location.protocol}//${location.hostname}:8788/`;
      });
    }
    $$('iframe.site-frame__iframe').forEach((frame) => {
      bindFrameKeys(frame);
      frame.addEventListener('load', () => bindFrameKeys(frame));
    });
  }

  function initControls() {
    $('#prevBtn').addEventListener('click', prev);
    $('#nextBtn').addEventListener('click', next);
    notesBtn.addEventListener('click', (event) => {
      const open = notesPanel.hidden;
      notesPanel.hidden = !open;
      notesBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      event.currentTarget.blur();
    });
    $('#closeNotes').addEventListener('click', () => {
      notesPanel.hidden = true;
      notesBtn.setAttribute('aria-expanded', 'false');
    });
    $('#themeBtn').addEventListener('click', () => {
      const nextTheme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      applyTheme(nextTheme);
      try { localStorage.setItem('cpp.presentation.theme', nextTheme); } catch { /* ignore */ }
    });
    $('#fullscreenBtn').addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
        else await document.exitFullscreen();
      } catch { showToast('Полноэкранный режим недоступен'); }
    });

    document.addEventListener('keydown', handleDeckKey);
    window.addEventListener('message', (event) => {
      if (!event.data || event.data.type !== 'cpp-solver-deck-key') return;
      const fromFrame = $$('iframe.site-frame__iframe').some((frame) => {
        try { return frame.contentWindow === event.source; } catch { return false; }
      });
      if (!fromFrame) return;
      handleDeckKey({ key: event.data.key, target: null, preventDefault() {} });
    });

    stage.addEventListener('touchstart', (event) => {
      const touch = event.changedTouches[0];
      touchStart = { x: touch.clientX, y: touch.clientY };
    }, { passive: true });
    stage.addEventListener('touchend', (event) => {
      if (!touchStart) return;
      const touch = event.changedTouches[0];
      const dx = touch.clientX - touchStart.x;
      const dy = touch.clientY - touchStart.y;
      touchStart = null;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) next(); else prev();
      }
    }, { passive: true });
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme === 'light' ? 'light' : 'dark';
  }

  function boot() {
    const hashMatch = location.hash.match(/^#slide-(\d+)$/);
    const initial = hashMatch ? Number(hashMatch[1]) - 1 : 0;
    applyTheme(localStorage.getItem('cpp.presentation.theme') || 'dark');
    if (window.hljs) {
      try { window.hljs.highlightAll(); } catch { /* ignore */ }
    }
    initArchitecture();
    initOverview();
    initLocalAi();
    initComposer();
    initSettings();
    initEditor();
    initCompile();
    initHistory();
    initExport();
    initTutorial();
    initPrivacy();
    initSiteFrames();
    initPlatform();
    initOffline();
    initDb();
    initControls();
    setSlide(initial, { hash: false });
    document.documentElement.dataset.ready = 'true';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
