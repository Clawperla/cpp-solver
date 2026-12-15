(() => {
  'use strict';

  const slides = [...document.querySelectorAll('.slide')];
  const stage = document.querySelector('#deckStage');
  const counter = document.querySelector('#slideCounter');
  const fill = document.querySelector('#progressFill');
  const notesPanel = document.querySelector('#notesPanel');
  const notesText = document.querySelector('#notesText');
  const notesBtn = document.querySelector('#notesBtn');
  const toast = document.querySelector('#deckToast');
  let index = 0;
  let toastTimer = 0;
  let touchStart = null;

  const ARCH_DETAILS = {
    browser: '<strong>Браузер.</strong> Интерфейс без сборки: условие, уровни объяснения, история, редактор, экспорт. Настройки и история хранятся в localStorage; в облаке — ещё и модель Pollinations.',
    node: '<strong>Node-сервер.</strong> Принимает условие, выбирает провайдера, собирает запрос, разбирает ответ по маркерам, проверяет наличие int main. В памяти — очередь и лимиты; тексты задач не пишутся в логи.',
    model: '<strong>Модель.</strong> Локальная Ollama по умолчанию; если её нет — бесплатный Pollinations. Другие облачные провайдеры подключаются по ключу. Модель не обучается на ваших задачах.',
    compiler: '<strong>Компилятор.</strong> Linux — g++ в bubblewrap; Windows — локальный g++ без bubblewrap; если локального нет — Judge0. Проверка возвращает stdout, stderr и код выхода.',
  };

  const MODE_DETAILS = {
    local: '<strong>Локальный режим.</strong> Условие обрабатывается на этом компьютере. API-ключ не нужен. Требуется установленная Ollama с моделью; после установки интернет не нужен.',
    cloud: '<strong>Pollinations.</strong> Бесплатный публичный API без ключа. Условие уходит на внешний сервер. Хороший резерв, но не для секретных задач.',
    byok: '<strong>Свой ключ.</strong> Gemini, OpenRouter, Groq и другие OpenAI-совместимые API. Ключ хранится в браузере или в .env; в клиентский код не вшивается.',
    demo: '<strong>Демо.</strong> Подготовленные примеры без вызова модели. Не решает произвольные условия, не расходует квоту и помечается как демо.',
  };

  const CHECK_DETAILS = {
    edit: '<strong>Редактирование.</strong> Мини-IDE с подсветкой синтаксиса, номерами строк и Tab-отступами. Изменённый код используется при копировании, скачивании, печати и проверке.',
    compile: '<strong>Компиляция.</strong> Полная программа на C++17. На Linux — изолированный bubblewrap, на Windows — нативный компилятор, на облачной странице — Judge0.',
    run: '<strong>Запуск.</strong> Входные данные уходят в stdin, результат возвращается в stdout/stderr. Лимиты времени и вывода защищают сервер от зависания.',
  };

  const PRIVACY_DETAILS = {
    local: '<strong>Локальная модель.</strong> Условие остаётся на компьютере. Если проверка тоже локальная, код никуда не отправляется. Ключи не используются.',
    pollinations: '<strong>Pollinations.</strong> Условие уходит на публичный внешний сервис. Ключ не нужен, но это не приватный режим. Не отправляйте пароли и секретные задачи.',
    judge0: '<strong>Judge0.</strong> При внешней проверке код и тестовый ввод уходят в Judge0. Локальный компилятор на Linux/Windows позволяет этого избежать.',
  };

  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.hidden = true; }, 1800);
  }

  function updateNotes() {
    const active = slides[index];
    const note = active?.querySelector('.slide-notes')?.textContent?.trim() || '';
    notesText.textContent = note;
  }

  function setSlide(nextIndex, { hash = true } = {}) {
    const bounded = Math.max(0, Math.min(slides.length - 1, nextIndex));
    index = bounded;
    slides.forEach((slide, i) => {
      const active = i === index;
      slide.classList.toggle('is-active', active);
      slide.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    counter.textContent = `${index + 1} / ${slides.length}`;
    fill.style.width = `${((index + 1) / slides.length) * 100}%`;
    updateNotes();
    stage.scrollTop = 0;
    if (hash) {
      try { history.replaceState(null, '', `#slide-${index + 1}`); } catch { /* ignore */ }
    }
  }

  function next() { setSlide(index + 1); }
  function prev() { setSlide(index - 1); }

  function initInteractive() {
    document.querySelectorAll('[data-arch]').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-arch]').forEach((item) => item.classList.toggle('is-selected', item === button));
        document.querySelector('#archDetail').innerHTML = ARCH_DETAILS[button.dataset.arch] || '';
      });
    });
    document.querySelectorAll('[data-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-mode]').forEach((item) => item.classList.toggle('is-selected', item === button));
        document.querySelector('#modeDetail').innerHTML = MODE_DETAILS[button.dataset.mode] || '';
      });
    });
    document.querySelectorAll('[data-check]').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-check]').forEach((item) => item.classList.toggle('is-active', item === button));
        document.querySelector('#checkDetail').innerHTML = CHECK_DETAILS[button.dataset.check] || '';
      });
    });
    document.querySelectorAll('[data-privacy]').forEach((button) => {
      button.addEventListener('click', () => {
        document.querySelectorAll('[data-privacy]').forEach((item) => item.classList.toggle('is-active', item === button));
        document.querySelector('#privacyDetail').innerHTML = PRIVACY_DETAILS[button.dataset.privacy] || '';
      });
    });
    document.querySelector('#archDetail').innerHTML = ARCH_DETAILS.browser;
    document.querySelector('#modeDetail').innerHTML = MODE_DETAILS.local;
    document.querySelector('#checkDetail').innerHTML = CHECK_DETAILS.edit;
    document.querySelector('#privacyDetail').innerHTML = PRIVACY_DETAILS.local;

    document.querySelectorAll('[data-demo-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        const name = button.dataset.demoTab;
        document.querySelectorAll('[data-demo-tab]').forEach((tab) => {
          const active = tab === button;
          tab.classList.toggle('is-active', active);
          tab.setAttribute('aria-selected', active ? 'true' : 'false');
        });
        document.querySelectorAll('[data-demo-panel]').forEach((panel) => {
          panel.classList.toggle('is-active', panel.dataset.demoPanel === name);
        });
      });
    });

    document.querySelector('#copyDemoBtn').addEventListener('click', async () => {
      const code = document.querySelector('#demoCode').textContent;
      let copied = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(code);
          copied = true;
        }
      } catch { copied = false; }
      if (!copied) {
        const area = document.createElement('textarea');
        area.value = code;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.append(area);
        area.select();
        try { copied = document.execCommand('copy'); } catch { copied = false; }
        area.remove();
      }
      showToast(copied ? 'Код скопирован' : 'Не удалось скопировать');
    });
  }

  function initControls() {
    document.querySelector('#prevBtn').addEventListener('click', prev);
    document.querySelector('#nextBtn').addEventListener('click', next);
    document.querySelector('#notesBtn').addEventListener('click', (event) => {
      const open = notesPanel.hidden;
      notesPanel.hidden = !open;
      notesBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      event.currentTarget.blur();
    });
    document.querySelector('#closeNotes').addEventListener('click', () => {
      notesPanel.hidden = true;
      notesBtn.setAttribute('aria-expanded', 'false');
    });
    document.querySelector('#themeBtn').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      applyTheme(next);
      localStorage.setItem('cpp.presentation.theme', next);
    });
    document.querySelector('#fullscreenBtn').addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
        else await document.exitFullscreen();
      } catch { showToast('Полноэкранный режим недоступен'); }
    });

    document.addEventListener('keydown', (event) => {
      const target = event.target;
      if (target && (target.closest('input, textarea, [contenteditable]') || target.isContentEditable)) return;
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
        document.querySelector('#fullscreenBtn').click();
      } else if (event.key.toLowerCase() === 'n') {
        notesBtn.click();
      } else if (event.key.toLowerCase() === 't') {
        document.querySelector('#themeBtn').click();
      } else if (event.key === 'Escape' && !notesPanel.hidden) {
        notesPanel.hidden = true;
        notesBtn.setAttribute('aria-expanded', 'false');
      }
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
    initInteractive();
    initControls();
    setSlide(initial, { hash: false });
    if (window.hljs) {
      try { window.hljs.highlightAll(); } catch { /* ignore */ }
    }
    document.documentElement.dataset.ready = 'true';
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
