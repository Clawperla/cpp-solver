(() => {
  'use strict';

  const STORAGE_KEY = 'cpp.solve.settings.v1';
  const HISTORY_KEY = 'cpp.solve.history.v1';
  const ONBOARDING_KEY = 'cpp.solve.onboarding.v1';
  const HISTORY_MAX = 30;
  const DEFAULT_MAX_INPUT = 20000;
  const nf = new Intl.NumberFormat('ru-RU');

  const EXAMPLES = {
    sum: `Даны два целых числа a и b (−10^9 ≤ a, b ≤ 10^9). Выведите их сумму.

Формат ввода: одна строка, два числа.
Формат вывода: одно число — сумма.`,
    palindrome: `Дана строка s из строчных латинских букв (1 ≤ |s| ≤ 1000). Определите, является ли она палиндромом.

Формат ввода: одна строка s.
Формат вывода: YES, если строка читается одинаково в обе стороны, иначе NO.`,
    gcd: `Даны два целых числа a и b (−10^9 ≤ a, b ≤ 10^9). Найдите их наибольший общий делитель.

Формат ввода: два числа.
Формат вывода: одно число — НОД.`,
  };

  const LOADING_MESSAGES = [
    'Анализирую условие…',
    'Подбираю подходящий алгоритм…',
    'Пишу код на C++…',
    'Проверяю крайние случаи…',
    'Формулирую объяснение…',
  ];

  function pluralRu(n, forms) {
    const value = Math.abs(Number(n)) % 100;
    if (value >= 11 && value <= 14) return forms[2];
    const last = value % 10;
    if (last === 1) return forms[0];
    if (last >= 2 && last <= 4) return forms[1];
    return forms[2];
  }

  const ERROR_TITLES = {
    NO_KEY: 'Нужен API-ключ',
    INVALID_KEY: 'Ключ не подошёл',
    ACCESS_DENIED: 'Нет доступа',
    MODEL_NOT_FOUND: 'Модель не найдена',
    BAD_MODEL: 'Проверьте модель',
    BAD_REQUEST: 'API отклонил запрос',
    RATE_LIMITED: 'Слишком много запросов',
    TIMEOUT: 'Модель не ответила',
    NETWORK: 'Нет связи с сервером',
    EMPTY_TASK: 'Пустое условие',
    TASK_TOO_LONG: 'Условие слишком длинное',
    INTERNAL: 'Ошибка на сервере',
    UPSTREAM_UNAVAILABLE: 'API недоступен',
    UPSTREAM_ERROR: 'Ошибка API',
    NO_CREDITS: 'Закончились средства API',
    EMPTY_RESPONSE: 'Пустой ответ модели',
    BAD_MODEL_OUTPUT: 'Не удалось разобрать решение',
    INCOMPLETE_CODE: 'Неполный код в ответе',
    BUILTIN_UNAVAILABLE: 'Модель не запущена',
    BUILTIN_QUOTA: 'Лимит встроенного доступа',
    BUILTIN_BUSY: 'Сервер занят',
  };

  const state = {
    config: null,
    settings: { provider: '', model: '', keys: {}, style: 'classic', theme: 'system', themeChosen: false, explanationLevel: 'detailed' },
    busy: false,
    controller: null,
    abortReason: '',
    currentCode: '',
    originalCode: '',
    editingCode: false,
    currentProblem: '',
    currentExplanation: '',
    elapsedTimer: null,
    statusTimer: null,
    timeoutTimer: null,
    loadStartedAt: 0,
    toastTimer: null,
    copyTimer: null,
    editorHighlightTimer: null,
    draft: null,
    compileBusy: false,
    compileController: null,
    compileAvailable: false,
    compileSeq: 0,
    tour: { active: false, index: 0, target: null, previousFocus: null, renderToken: 0 },
    history: [],
    onboarding: { skillAsked: false, skillLevel: 'unknown', autoTourShown: false },
    skillDialogMode: 'onboarding',
  };

  let els = null;

  function $(selector) {
    return document.querySelector(selector);
  }

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }

  function formatNumber(value) {
    return nf.format(value);
  }

  function formatSeconds(ms) {
    if (!Number.isFinite(ms)) return '—';
    if (ms < 1000) return `${Math.max(1, Math.round(ms))} мс`;
    const seconds = ms / 1000;
    const digits = seconds < 10 ? 1 : 0;
    return `${seconds.toFixed(digits).replace('.', ',')} с`;
  }

  function formatWait(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return '';
    if (seconds < 60) return `Повторить можно примерно через ${Math.ceil(seconds)} сек.`;
    return `Повторить можно примерно через ${Math.ceil(seconds / 60)} мин.`;
  }

  function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  const TOUR_STEPS = [
    {
      title: 'Как пользоваться',
      text: 'Короткий тур по сайту: условие, примеры, объяснение, запуск решения, доступ, история и настройки. Можно пропустить и вернуться позже.',
      beginnerText: 'Сейчас я покажу по шагам. Ничего устанавливать не нужно. Если устали — нажмите «Пропустить».',
      powerText: 'Обзор интерфейса: ввод, шаблоны, уровни объяснения, провайдер, история, настройки и проверка.',
      target: null,
    },
    {
      title: 'Условие задачи',
      text: 'Вставьте условие целиком: формат ввода, формат вывода и ограничения. Чем точнее текст, тем лучше результат.',
      beginnerText: 'Это поле для текста задачи. Нажмите на него, вставьте условие и при необходимости пример ввода и вывода.',
      powerText: 'Условие передаётся целиком; формат ввода/вывода и ограничения улучшают результат.',
      target: '#problem',
    },
    {
      title: 'Примеры',
      text: 'Готовые примеры подставляют условие одним нажатием. Удобно, чтобы быстро проверить интерфейс.',
      beginnerText: 'Это готовые примеры. Нажмите на любую кнопку — условие появится само.',
      powerText: 'Шаблоны подставляют примеры; удобно для быстрой проверки интерфейса.',
      target: '.examples',
    },
    {
      title: 'Объяснение',
      text: 'Выберите, насколько подробно объяснять решение: кратко, подробно или по строкам.',
      beginnerText: 'Здесь выберите, как объяснять. Для первого раза лучше «Подробно».',
      powerText: 'Уровень детализации влияет на промпт объяснения.',
      target: '.level-picker',
    },
    {
      title: 'Запуск решения',
      text: 'Нажмите «Решить задачу». Первый ответ может занять 20–40 секунд: локальная модель загружается в память.',
      beginnerText: 'Нажмите эту кнопку. Ответ может идти до минуты — подождите, страницу закрывать не нужно.',
      powerText: 'Запрос уходит в локальную Ollama или облачный провайдер; первый вызов грузит модель.',
      cloudText: 'В облаке запрос уходит напрямую в Pollinations; время ответа зависит от внешнего сервиса.',
      target: '#solveBtn',
    },
    {
      title: 'Провайдер и ключ',
      text: 'Локальная модель и Pollinations работают без API-ключа. Выбранный провайдер и имя модели сохраняются в этом браузере и не сбрасываются после перезагрузки. Ключ нужен только другим облачным API.',
      beginnerText: 'Ключ обычно не нужен: есть локальная модель и бесплатный Pollinations. Твой выбор сохранится в браузере.',
      powerText: 'Pollinations и локальная модель не требуют ключа; провайдер и модель хранятся в localStorage. Ключ нужен только другим облачным API.',
      cloudText: 'В облаке используется Pollinations без ключа; выбранная модель сохраняется в этом браузере и не сбрасывается после перезагрузки.',
      target: '#keyStatus',
    },
    {
      title: 'Куда уходит задача',
      text: 'Если выбран Pollinations или другой облачный API, условие задачи уходит в интернет. Проверка кода идёт в Judge0, если нет локального компилятора. Не вводите пароли и секретные данные.',
      beginnerText: 'Запомните: Pollinations и другие онлайн-сервисы получают условие по интернету. Не пишите сюда пароли.',
      powerText: 'Если выбран облачный провайдер, условие уходит на его сервер; Pollinations — публичный внешний сервис. Judge0 получает код только при внешней проверке. Секреты в условие не вставляйте.',
      cloudText: 'В облачной версии условие задачи всегда отправляется в Pollinations, а код при проверке — в Judge0. Это публичные внешние сервисы; не вводите пароли и секретные данные.',
      target: '#privacyBanner',
    },
    {
      title: 'История',
      text: 'Здесь сохраняются последние решения. Нажмите на запись, чтобы вернуть задачу и код. История остаётся только в этом браузере.',
      beginnerText: 'Кнопка «История» покажет прошлые задачи. Нажмите на запись, чтобы вернуть код.',
      powerText: 'История — localStorage, последние 30 записей.',
      target: '#historyBtn',
    },
    {
      title: 'Настройки',
      text: 'Здесь выбираются провайдер, модель, стиль сайта и тема. Выбор провайдера и модели сохраняется в браузере; для Pollinations ключ не нужен.',
      beginnerText: 'В настройках можно поменять модель и оформление. Выбор сохранится.',
      powerText: 'Провайдер, модель, стиль и тема сохраняются в localStorage; ключ нужен только внешним API.',
      cloudText: 'В облаке доступен Pollinations без ключа; выбранная модель и тема сохраняются в браузере.',
      target: '#openSettings',
    },
    {
      title: 'Демо-режим',
      text: 'Кнопка «Демо» показывает заранее подготовленный пример и не вызывает модель. Это не решение произвольной задачи: набор примеров ограничен, квота не расходуется, результат помечен как демо.',
      beginnerText: '«Демо» — это готовый пример для знакомства с сайтом. Он не решает любую задачу и не вызывает модель.',
      powerText: 'Демо-режим отдаёт подготовленные примеры (сумма, палиндром, НОД) без обращения к модели и без квоты. Произвольные условия он не решает; результат помечается как демо.',
      cloudText: 'В облачной версии «Демо» — подготовленный пример. Оно не обращается к Pollinations, не тратит внешний запрос и не решает произвольное условие.',
      target: '#footerDemo',
    },
    {
      title: 'Результат',
      text: 'После ответа появятся код, объяснение, копирование и проверка C++. Кнопка «Проверить» компилирует решение — локально или через Judge0.',
      beginnerText: 'После ответа появится код. Его можно скопировать, скачать или проверить; для правок нажмите «Редактировать».',
      powerText: 'Результат: подсветка, редактор с номерами строк, экспорт, печать и проверка.',
      prepare: ensureTourDemo,
      target: () => (!els || els.resultSection.hidden ? null : document.querySelector('.result-head')),
    },
    {
      title: 'Редактор',
      text: 'Кнопка «Редактировать» открывает код в мини-редакторе. В нём есть номера строк, Tab-отступы и кнопка «Сбросить».',
      beginnerText: 'Нажмите «Редактировать» — код станет обычным текстом, его можно исправить. Кнопка «Готово» сохранит правку, «Сбросить» вернёт исходный код.',
      powerText: 'Редактор — textarea с номерами строк и Tab; правки уходят в copy/download/print/compile.',
      target: '#editCodeBtn',
    },
    {
      title: 'Копирование',
      text: 'Кнопка «Скопировать код» кладёт текущий код в буфер обмена — уже с вашими правками.',
      beginnerText: 'Нажмите «Скопировать код». Код попадёт в буфер обмена, и его можно вставить в редактор или отправить преподавателю.',
      powerText: 'Clipboard API или fallback execCommand; копируется state.currentCode.',
      target: '#copyBtn',
    },
    {
      title: 'Скачать .cpp',
      text: 'Кнопка «Скачать .cpp» сохраняет текущий код отдельным файлом на компьютер.',
      beginnerText: 'Нажмите «Скачать .cpp» — на компьютер сохранится файл с кодом. Его можно открыть в блокноте или среде разработки.',
      powerText: 'Blob + <a download>; имя файла содержит дату и время.',
      target: '#downloadBtn',
    },
    {
      title: 'Печать и PDF',
      text: 'Кнопка «Печать / PDF» открывает печать отчёта: условие, код и объяснение. В диалоге можно выбрать «Сохранить как PDF».',
      beginnerText: 'Нажмите «Печать / PDF». Откроется окно печати; там можно распечатать или выбрать «Сохранить как PDF».',
      powerText: 'Печатный отчёт собирается отдельно; @media print скрывает интерфейс.',
      target: '#printBtn',
    },
    {
      title: 'Проверка C++',
      text: 'Кнопка «Проверить» компилирует текущий код и запускает его с тестовым вводом. Результат появится под кодом.',
      beginnerText: 'Нажмите «Проверить» — программа попробует собрать и запустить код. Ошибки появятся внизу; их можно исправить в редакторе.',
      powerText: 'Компиляция g++/Judge0, stdin, stdout/stderr, лимиты времени и вывода.',
      target: '#checkBtn',
    },
    {
      title: 'Копировать объяснение',
      text: 'Маленькая кнопка «Копировать» рядом с объяснением копирует только текст объяснения — без кода.',
      beginnerText: 'Кнопка «Копировать» у заголовка объяснения копирует только объяснение, без кода.',
      powerText: 'Копирует state.currentExplanation отдельно от кода.',
      target: '#copyExplanationBtn',
    },
    {
      title: 'Готово',
      text: 'Тур закончен. Версия 0.11.1. Его можно открыть снова кнопкой «Туториал» в шапке сайта.',
      beginnerText: 'Готово! Это версия 0.11.1. Если что-то забыли — нажмите «Туториал» в шапке.',
      powerText: 'Повторный тур — «Туториал»; настройки сохраняются. Версия 0.11.1.',
      cloudText: 'Версия 0.11.1. Облачная версия; полная локальная версия — в GitHub. Тур можно открыть снова.',
      target: null,
    },
  ];

  const DEVELOPER_NOTES = {
    'Как пользоваться': 'Технически это одностраничное приложение без сборки: интерфейс на обычном JavaScript, сервер на Node.',
    'Условие задачи': 'Условие целиком передаётся модели вместе с выбранной подробностью объяснения.',
    'Примеры': 'Примеры — это готовые заготовки условий; сами по себе они никуда не отправляются.',
    'Объяснение': 'Выбранный уровень объяснения меняет инструкции, которые получает модель.',
    'Запуск решения': 'Локальный режим работает через Ollama на этом компьютере, облачный — через выбранного провайдера. Очередь и лимиты считает сервер.',
    'Провайдер и ключ': 'Провайдер и модель хранятся в localStorage; ключи — там же или в серверном .env; в логи не попадают.',
    'История': 'История лежит только в браузере: последние 30 задач, без отправки на сервер.',
    'Настройки': 'Провайдер, модель, стиль и тема хранятся в браузере; ключи (если есть) и тексты задач не пишутся в логи.',
    'Результат': 'После ответа сервер отделяет код от объяснения и проверяет, что программа полная.',
    'Редактор': 'Изменённый код хранится в текущем состоянии страницы и используется при копировании, скачивании, печати и проверке.',
    'Копирование': 'Используется системный буфер обмена; если он недоступен, срабатывает запасной способ.',
    'Скачать .cpp': 'Файл создаётся прямо в браузере, без сервера.',
    'Печать и PDF': 'Для печати собирается отдельный отчёт, а интерфейс на печать не попадает.',
    'Проверка C++': 'На Linux проверка идёт в изолированной среде; на Windows используется локальный компилятор без такой изоляции; если его нет — внешний Judge0.',
    'Копировать объяснение': 'Объяснение копируется отдельно от кода.',
    'Куда уходит задача': 'Провайдер и компилятор определяют маршрут данных: localhost, облачный API, Pollinations или Judge0. Ключи и тексты задач не пишутся в логи.',
    'Демо-режим': 'Демо — статический подготовленный ответ, не вызов модели; набор примеров ограничен и не подходит для проверки произвольных задач.',
    'Готово': 'Настройки и пройденный онбординг остаются в браузере. Версия 0.11.1.',
  };

  const CLOUD_STATIC = Boolean(window.__CLOUD_STATIC__);

  const CLOUD_DEVELOPER_NOTES = {
    'Как пользоваться': 'Облачная версия — статическая страница на GitHub Pages: без Node-сервера, Ollama и серверных лимитов.',
    'Условие задачи': 'Условие собирается в браузере и отправляется напрямую в Pollinations; ограничение длины задано настройками страницы.',
    'Примеры': 'Примеры — статические заготовки, без запросов.',
    'Объяснение': 'Уровень объяснения меняет инструкции для модели, как и в полной версии.',
    'Запуск решения': 'В облаке нет локальной модели: запрос идёт напрямую в Pollinations; серверной истории и квот нет.',
    'Провайдер и ключ': 'Pollinations не требует ключа; провайдер и модель хранятся в localStorage. Задача уходит на внешний сервис.',
    'История': 'История хранится только в этом браузере, последние 30 задач.',
    'Настройки': 'Настройки и оформление хранятся в браузере; серверных настроек в статической сборке нет.',
    'Результат': 'Ответ Pollinations разбирается прямо в браузере и проверяется на полноту программы.',
    'Редактор': 'Редактор работает в браузере; правки используются при копировании, скачивании, печати и проверке.',
    'Копирование': 'Используется системный буфер обмена; если он недоступен, срабатывает запасной способ.',
    'Скачать .cpp': 'Файл создаётся в браузере.',
    'Печать и PDF': 'Для печати собирается отдельный отчёт, интерфейс скрывается.',
    'Проверка C++': 'Код уходит напрямую в Judge0 из браузера; это внешний сервис, без локальной песочницы.',
    'Копировать объяснение': 'Объяснение копируется отдельно от кода.',
    'Куда уходит задача': 'В облаке условие идёт в Pollinations, код при проверке — в Judge0; локальной модели и серверных квот нет.',
    'Демо-режим': 'В облаке демо — локальный подготовленный пример, без запроса к Pollinations и без внешнего лимита.',
    'Готово': 'Тур можно открыть снова; полная локальная версия — в GitHub. Версия 0.11.1.',
  };

  const CLOUD_TECH_TOUR_STEPS = [
    {
      title: 'Как устроена облачная версия',
      text: 'Это статическая страница на GitHub Pages: сервера, Ollama и локальной модели здесь нет. Браузер сам собирает запрос, отправляет его в Pollinations и разбирает ответ. Проверка кода идёт напрямую в Judge0. История и настройки остаются в браузере. Поэтому в облаке нет серверной очереди и лимитов, а всё, что связано с Ollama, доступно только в полной версии на GitHub.',
      target: null,
    },
    {
      title: 'Данные и внешние сервисы',
      text: 'Задача и код уходят в Pollinations, а при проверке код уходит в Judge0. Это публичные внешние сервисы, поэтому не отправляйте туда секретные задачи. В облачной версии нет ключей и серверных квот: ограничения задаёт сам Pollinations. История остаётся в браузере. Для приватности и офлайна используйте полную версию с Ollama и локальным компилятором.',
      target: '#keyStatus',
    },
    {
      title: 'Отладка в статике',
      text: 'Ctrl+Enter запускает решение, Esc закрывает тур или диалог, Tab в редакторе добавляет отступ. Если что-то не работает, откройте инструменты разработчика в браузере и посмотрите сетевые запросы к Pollinations и Judge0. Ошибки доступа и ограничения частоты приходят от внешних сервисов. В полной версии дополнительно есть серверная диагностика, локальная модель и компилятор.',
      target: '#problem',
    },
  ];

  const TECH_TOUR_STEPS = [
    {
      title: 'Под капотом',
      text: 'Это сервер на Node и обычный фронтенд без сборки. Браузер отправляет условие на сервер, сервер выбирает локальную модель, облачного провайдера или бесплатный Pollinations, собирает запрос, отделяет код от объяснения и возвращает ответ. Проверка идёт через изолированный компилятор на Linux, локальный компилятор на Windows или внешний Judge0. История и настройки остаются в браузере, а очередь и квоты считает сервер. Модель не обучается на ваших задачах — это обычный вывод уже обученной модели.',
      target: null,
    },
    {
      title: 'Данные, режимы и лимиты',
      text: 'Локальная модель остаётся на этом компьютере. Облачные провайдеры получают задачу, Pollinations — публичный внешний сервис, а Judge0 получает только код при проверке. В логах нет ключей и текстов задач. Локальные лимиты: 300 запросов в день суммарно, 25 в день и 10 в час на браузер, пауза 5 секунд и очередь из 3 задач. Для офлайна нужны Ollama с моделью и локальный компилятор. Бесплатный резерв можно отключить настройкой сервера.',
      target: '#keyStatus',
    },
    {
      title: 'Отладка и клавиатура',
      text: 'Ctrl+Enter запускает решение, Esc закрывает тур, диалог или возвращает из задачи. В редакторе Tab добавляет четыре пробела, а кнопка «Сбросить» возвращает исходный ответ модели. При проверке смотрите вывод программы и сообщения об ошибках; на Windows нет полноценной песочницы, поэтому не запускайте недоверенный код. Диагностика и сведения о сборке находятся в разделе «О системе».',
      target: '#problem',
    },
  ];

  function onboardingFamily(skill) {
    if (skill === 'novice' || skill === 'basic') return 'beginner';
    if (skill === 'advanced') return 'power';
    if (skill === 'developer' || skill === 'expert') return 'developer';
    return 'confident';
  }

  function getTourSteps() {
    const skill = state.onboarding.skillLevel;
    if (!['advanced', 'developer', 'expert'].includes(skill)) return TOUR_STEPS;
    const technical = CLOUD_STATIC ? CLOUD_TECH_TOUR_STEPS : TECH_TOUR_STEPS;
    return [...TOUR_STEPS.slice(0, -1), ...technical, TOUR_STEPS[TOUR_STEPS.length - 1]];
  }

  function cacheElements() {
    els = {
      serverStatus: $('#serverStatus'),
      serverStatusText: $('#serverStatusText'),
      privacyText: $('#privacyText'),
      privacyBanner: $('#privacyBanner'),
      openSettings: $('#openSettings'),
      problem: $('#problem'),
      charCountWrap: $('#charCountWrap'),
      charCount: $('#charCount'),
      charLimit: $('#charLimit'),
      keyStatus: $('#keyStatus'),
      keyStatusText: $('#keyStatusText'),
      solveHint: $('#solveHint'),
      solveBtn: $('#solveBtn'),
      solveBtnText: $('#solveBtnText'),
      setupBar: $('#setupBar'),
      setupText: $('#setupText'),
      setupSettingsBtn: $('#setupSettingsBtn'),
      setupDemoBtn: $('#setupDemoBtn'),
      footerDemo: $('#footerDemo'),
      errorBox: $('#errorBox'),
      loadingSection: $('#loadingSection'),
      loadingStatus: $('#loadingStatus'),
      loadingTime: $('#loadingTime'),
      cancelBtn: $('#cancelBtn'),
      resultSection: $('#resultSection'),
      resultProvider: $('#resultProvider'),
      resultModel: $('#resultModel'),
      resultTime: $('#resultTime'),
      demoBadge: $('#demoBadge'),
      demoNote: $('#demoNote'),
      demoNoteSettings: $('#demoNoteSettings'),
      copyBtn: $('#copyBtn'),
      copyText: $('#copyText'),
      copyExplanationBtn: $('#copyExplanationBtn'),
      downloadBtn: $('#downloadBtn'),
      printBtn: $('#printBtn'),
      aboutBtn: $('#aboutBtn'),
      aboutDialog: $('#aboutDialog'),
      aboutList: $('#aboutList'),
      closeAbout: $('#closeAbout'),
      closeAboutBtn: $('#closeAboutBtn'),
      checkBtn: $('#checkBtn'),
      checkBtnText: $('#checkBtnText'),
      compileDescription: $('#compileDescription'),
      compileLimits: $('#compileLimits'),
      compileSection: $('#compileSection'),
      compileBadge: $('#compileBadge'),
      testInput: $('#testInput'),
      compileBtn: $('#compileBtn'),
      compileBtnText: $('#compileBtnText'),
      compileOutput: $('#compileOutput'),
      compileStatus: $('#compileStatus'),
      compilerBlock: $('#compilerBlock'),
      compilerLog: $('#compilerLog'),
      runDetails: $('#runDetails'),
      runMeta: $('#runMeta'),
      programStdout: $('#programStdout'),
      programStderr: $('#programStderr'),
      compileOutputNote: $('#compileOutputNote'),
      runTimeoutLabel: $('#runTimeoutLabel'),
      disclaimerText: $('#disclaimerText'),
      explanationTitle: $('#explanationTitle'),
      explanationLevelButtons: document.querySelectorAll('[data-explanation-level]'),
      solutionCode: $('#solutionCode'),
      solutionPre: $('#solutionPre'),
      codeEditorWrap: $('#codeEditorWrap'),
      codeEditor: $('#codeEditor'),
      codeHighlight: $('#codeHighlight'),
      codeHighlightCode: $('#codeHighlightCode'),
      codeLineNumbers: $('#codeLineNumbers'),
      editCodeBtn: $('#editCodeBtn'),
      resetCodeBtn: $('#resetCodeBtn'),
      explanation: $('#explanation'),
      dialog: $('#settingsDialog'),
      settingsForm: $('#settingsForm'),
      closeSettings: $('#closeSettings'),
      cancelSettings: $('#cancelSettings'),
      providerSelect: $('#providerSelect'),
      apiKeyField: $('#apiKeyField'),
      modelField: $('#modelField'),
      themeField: $('#themeField'),
      localNote: $('#localNote'),
      settingsKeyNote: $('#settingsKeyNote'),
      apiKey: $('#apiKey'),
      toggleKey: $('#toggleKey'),
      serverKeyHint: $('#serverKeyHint'),
      keyHelp: $('#keyHelp'),
      modelInput: $('#modelInput'),
      modelSuggestions: $('#modelSuggestions'),
      forgetKey: $('#forgetKey'),
      saveSettings: $('#saveSettings'),
      footerSettings: $('#footerSettings'),
      toast: $('#toast'),
      skillDialog: $('#skillDialog'),
      skillSkip: $('#skillSkip'),
      skillTitle: $('#skillTitle'),
      skillText: $('#skillText'),
      historyBtn: $('#historyBtn'),
      historyDialog: $('#historyDialog'),
      historyList: $('#historyList'),
      closeHistory: $('#closeHistory'),
      closeHistoryBtn: $('#closeHistoryBtn'),
      clearHistory: $('#clearHistory'),
      tourBtn: $('#tourBtn'),
      tourLayer: $('#tourLayer'),
      tourCatcher: $('#tourCatcher'),
      tourSpotlight: $('#tourSpotlight'),
      tourCard: $('#tourCard'),
      tourStepLabel: $('#tourStepLabel'),
      tourProgressFill: $('#tourProgressFill'),
      tourTitle: $('#tourTitle'),
      tourText: $('#tourText'),
      tourPrev: $('#tourPrev'),
      tourNext: $('#tourNext'),
      tourSkip: $('#tourSkip'),
    };
  }

  function loadStoredSettings() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (typeof data.provider === 'string') state.settings.provider = data.provider;
      if (typeof data.model === 'string') state.settings.model = data.model.slice(0, 160);
      if (['light', 'dark', 'system'].includes(data.theme)) {
        // Старые версии сохраняли light автоматически, даже если пользователь
        // ничего не выбирал. Такие настройки переводим на системную тему.
        if (data.themeChosen === true) state.settings.theme = data.theme;
        else if (data.theme === 'dark' || data.theme === 'system') state.settings.theme = data.theme;
        else state.settings.theme = 'system';
      }
      state.settings.themeChosen = data.themeChosen === true;
      if (['classic', 'terminal', 'paper', 'contrast'].includes(data.style)) {
        state.settings.style = data.style;
      }
      if (['brief', 'detailed', 'lines'].includes(data.explanationLevel)) {
        state.settings.explanationLevel = data.explanationLevel;
      }
      if (data.keys && typeof data.keys === 'object' && !Array.isArray(data.keys)) {
        for (const [id, key] of Object.entries(data.keys)) {
          if (typeof key === 'string' && key) state.settings.keys[id] = key.slice(0, 512);
        }
      }
    } catch {
      // localStorage может быть недоступен в приватном режиме — работаем без него.
    }
  }

  function normalizeHistoryItem(item) {
    if (!item || typeof item !== 'object') return null;
    const problem = String(item.problem || '').trim().slice(0, 12000);
    const code = String(item.code || '').trim().slice(0, 60000);
    if (!problem || !code) return null;
    const provider = item.provider && typeof item.provider === 'object'
      ? {
          id: String(item.provider.id || 'history').slice(0, 40),
          label: String(item.provider.label || 'История').slice(0, 60),
          short: String(item.provider.short || item.provider.label || 'История').slice(0, 30),
        }
      : { id: 'history', label: 'История', short: 'История' };
    return {
      problem,
      code,
      explanation: String(item.explanation || '').slice(0, 20000),
      explanationLevel: ['brief', 'detailed', 'lines'].includes(item.explanationLevel)
        ? item.explanationLevel
        : 'detailed',
      provider,
      model: String(item.model || '').slice(0, 160),
      mode: item.mode === 'demo' ? 'demo' : 'ai',
      createdAt: Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0
        ? Number(item.createdAt)
        : Date.now(),
    };
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      state.history = parsed
        .map(normalizeHistoryItem)
        .filter(Boolean)
        .slice(0, HISTORY_MAX);
    } catch {
      state.history = [];
    }
  }

  function loadOnboarding() {
    try {
      const raw = localStorage.getItem(ONBOARDING_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (data.autoTourShown === true) state.onboarding.autoTourShown = true;
      if (data.skillAsked === true) state.onboarding.skillAsked = true;
      if (['novice', 'basic', 'confident', 'advanced', 'developer', 'expert', 'unknown'].includes(data.skillLevel)) {
        state.onboarding.skillLevel = data.skillLevel;
      }
      applyOnboardingTone();
    } catch {
      // ignore
    }
  }

  function persistOnboarding() {
    try {
      localStorage.setItem(ONBOARDING_KEY, JSON.stringify(state.onboarding));
    } catch {
      // ignore
    }
  }

  function applyOnboardingTone() {
    document.documentElement.dataset.skillLevel = state.onboarding.skillLevel;
  }

  function closeSkillDialog() {
    if (typeof els.skillDialog.close === 'function' && els.skillDialog.open) els.skillDialog.close();
    else els.skillDialog.removeAttribute('open');
    document.documentElement.classList.remove('dialog-open');
  }

  function showSkillPrompt(mode = 'onboarding') {
    if (!state.config || els.skillDialog.open) return;
    if (mode === 'onboarding' && state.onboarding.skillAsked) return;
    state.skillDialogMode = mode;
    if (mode === 'replay') {
      els.skillTitle.textContent = 'Как провести этот тур?';
      els.skillText.textContent = 'Можно выбрать другой уровень — текст и техническая глубина тура изменятся. Группа сохранится в браузере.';
    } else {
      els.skillTitle.textContent = 'Насколько уверенно вы владеете компьютером?';
      els.skillText.textContent = 'Выберите ближайший уровень — от него зависит подробность и техническая глубина туториала. Ответ хранится только в браузере и спрашивается один раз.';
    }
    if (typeof els.skillDialog.showModal === 'function') els.skillDialog.showModal();
    else els.skillDialog.setAttribute('open', '');
    document.documentElement.classList.add('dialog-open');
    setTimeout(() => document.querySelector('button[data-skill-level="confident"]')?.focus(), 50);
  }

  function finishOnboarding() {
    if (state.onboarding.autoTourShown) return;
    state.onboarding.autoTourShown = true;
    persistOnboarding();
    setTimeout(openTour, 220);
  }

  function completeSkill(skillLevel) {
    const replay = state.skillDialogMode === 'replay';
    state.onboarding.skillAsked = true;
    state.onboarding.skillLevel = ['novice', 'basic', 'confident', 'advanced', 'developer', 'expert']
      .includes(skillLevel)
      ? skillLevel
      : state.onboarding.skillLevel;
    state.skillDialogMode = 'onboarding';
    applyOnboardingTone();
    persistOnboarding();
    closeSkillDialog();
    if (replay) {
      openTour();
      return;
    }
    finishOnboarding();
  }

  function tourStepText(step) {
    if (CLOUD_STATIC && step.cloudText) return step.cloudText;
    const family = onboardingFamily(state.onboarding.skillLevel);
    if (family === 'beginner') return step.beginnerText || step.text;
    if (family === 'power') return step.powerText || step.text;
    if (family === 'developer') {
      const notes = CLOUD_STATIC ? CLOUD_DEVELOPER_NOTES : DEVELOPER_NOTES;
      return [step.powerText || step.text, notes[step.title]].filter(Boolean).join(' ');
    }
    return step.text;
  }

  function maybeShowOnboarding() {
    if (!state.config) return;
    if (!state.onboarding.skillAsked) {
      setTimeout(showSkillPrompt, 300);
      return;
    }
    if (!state.onboarding.autoTourShown) {
      state.onboarding.autoTourShown = true;
      persistOnboarding();
      setTimeout(openTour, 300);
    }
  }

  function persistHistory() {
    const items = state.history.slice(0, HISTORY_MAX);
    while (items.length >= 0) {
      try {
        localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
        state.history = items;
        return true;
      } catch {
        if (!items.length) return false;
        items.pop();
      }
    }
    return false;
  }

  function addHistory(data) {
    const item = normalizeHistoryItem(data);
    if (!item) return;
    state.history = [item, ...state.history].slice(0, HISTORY_MAX);
    if (!persistHistory()) {
      showToast('Не удалось сохранить историю в браузере');
      return;
    }
    if (els.historyDialog.open) renderHistory();
  }

  function formatHistoryDate(timestamp) {
    try {
      return new Date(timestamp).toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }

  function renderHistory() {
    if (!els.historyList) return;
    els.historyList.replaceChildren();
    if (!state.history.length) {
      const empty = document.createElement('p');
      empty.className = 'history-empty';
      empty.textContent = 'История пока пуста. Решите задачу — решение сохранится здесь.';
      els.historyList.append(empty);
      els.clearHistory.disabled = true;
      return;
    }
    els.clearHistory.disabled = false;
    for (const item of state.history) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'history-item';
      button.setAttribute('aria-label', `Открыть решение от ${formatHistoryDate(item.createdAt)}`);

      const head = document.createElement('div');
      head.className = 'history-item-head';
      const date = document.createElement('span');
      date.textContent = formatHistoryDate(item.createdAt);
      const meta = document.createElement('span');
      meta.className = 'history-item-meta';
      const level = { brief: 'Кратко', detailed: 'Подробно', lines: 'Построчно' }[item.explanationLevel] || 'Подробно';
      meta.textContent = [item.provider.short, item.model, level].filter(Boolean).join(' · ');
      head.append(date, meta);

      const task = document.createElement('div');
      task.className = 'history-item-task';
      task.textContent = item.problem.replace(/\s+/g, ' ').slice(0, 220);

      button.append(head, task);
      button.addEventListener('click', () => restoreHistory(item));
      els.historyList.append(button);
    }
  }

  function openHistory() {
    renderHistory();
    if (typeof els.historyDialog.showModal === 'function') {
      if (!els.historyDialog.open) els.historyDialog.showModal();
    } else {
      els.historyDialog.setAttribute('open', '');
    }
    document.documentElement.classList.add('dialog-open');
    setTimeout(() => els.closeHistory.focus(), 50);
  }

  function closeHistory() {
    if (typeof els.historyDialog.close === 'function' && els.historyDialog.open) {
      els.historyDialog.close();
    } else {
      els.historyDialog.removeAttribute('open');
    }
    document.documentElement.classList.remove('dialog-open');
  }

  function restoreHistory(item) {
    if (state.busy) {
      showToast('Дождитесь завершения текущего запроса');
      return;
    }
    closeHistory();
    state.currentProblem = item.problem;
    els.problem.value = item.problem;
    updateCharCount();
    hideError();
    renderResult({
      code: item.code,
      explanation: item.explanation,
      explanationLevel: item.explanationLevel,
      mode: item.mode,
      provider: item.provider,
      model: item.model,
      elapsedMs: undefined,
      history: true,
    });
  }

  function clearHistory() {
    if (!state.history.length) return;
    if (!window.confirm('Очистить всю историю решений?')) return;
    state.history = [];
    try { localStorage.removeItem(HISTORY_KEY); } catch {}
    renderHistory();
    showToast('История очищена');
  }

  function persistSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.settings));
      return true;
    } catch {
      showToast('Не удалось сохранить настройки в браузере');
      return false;
    }
  }

  function resolveTheme(preference) {
    if (preference === 'system') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return preference === 'dark' ? 'dark' : 'light';
  }

  const STYLE_VALUES = ['classic', 'terminal', 'paper', 'contrast'];
  const STYLE_THEME = { classic: null, terminal: 'dark', paper: 'light', contrast: 'dark' };
  const STYLE_COLOR = { classic: null, terminal: '#050805', paper: '#f2ecdf', contrast: '#000000' };

  function normalizeStyle(value) {
    return STYLE_VALUES.includes(value) ? value : 'classic';
  }

  function updateStyleButtons(style = state.settings.style) {
    const safe = normalizeStyle(style);
    document.querySelectorAll('[data-style-choice]').forEach((button) => {
      const active = button.dataset.styleChoice === safe;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function applyStyle(style = state.settings.style) {
    const safe = normalizeStyle(style);
    const root = document.documentElement;
    if (safe === 'classic') {
      delete root.dataset.style;
      applyTheme(state.settings.theme);
    } else {
      root.dataset.style = safe;
      root.dataset.theme = STYLE_THEME[safe];
      root.dataset.themePreference = safe;
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.content = STYLE_COLOR[safe];
      updateThemeButtons(state.settings.theme);
    }
    updateStyleButtons(safe);
  }

  function updateThemeButtons(preference) {
    document.querySelectorAll('[data-explanation-level]').forEach((button) => {
      button.addEventListener('click', () => {
        const level = button.dataset.explanationLevel;
        if (!['brief', 'detailed', 'lines'].includes(level)) return;
        state.settings.explanationLevel = level;
        persistSettings();
        updateExplanationButtons(level);
      });
    });
    document.querySelectorAll('[data-theme-choice]').forEach((button) => {
      const active = button.dataset.themeChoice === preference;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function applyTheme(preference = state.settings.theme) {
    if (normalizeStyle(state.settings.style) !== 'classic') return;
    const theme = resolveTheme(preference);
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.themePreference = preference;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#0b0d12' : '#f5f4ef';
    updateThemeButtons(preference);
  }

  const EXPLANATION_TITLES = {
    brief: 'Коротко о решении',
    detailed: 'Как это работает',
    lines: 'Разбор по строкам',
  };

  function updateExplanationButtons(level = state.settings.explanationLevel) {
    document.querySelectorAll('[data-explanation-level]').forEach((button) => {
      const active = button.dataset.explanationLevel === level;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function setServerStatus(mode) {
    els.serverStatus.classList.remove('is-ok', 'is-error', 'is-checking');
    if (mode === 'ok') {
      els.serverStatus.classList.add('is-ok');
      els.serverStatusText.textContent = CLOUD_STATIC ? 'облачная версия' : 'сервер на связи';
    } else if (mode === 'error') {
      els.serverStatus.classList.add('is-error');
      els.serverStatusText.textContent = CLOUD_STATIC ? 'облачная версия недоступна' : 'сервер недоступен';
    } else {
      els.serverStatus.classList.add('is-checking');
      els.serverStatusText.textContent = CLOUD_STATIC ? 'загружаю…' : 'проверяю сервер';
    }
  }

  function updatePrivacyNotice() {
    if (!els.privacyText || !els.privacyBanner) return;
    const provider = getProvider();
    const compile = state.config?.compile;
    const externalModel = CLOUD_STATIC || Boolean(provider && provider.id !== 'builtin');
    const externalCompile = compile?.remote === true;
    const show = externalModel || externalCompile;
    els.privacyBanner.hidden = !show;
    if (!show) return;

    const compileText = externalCompile
      ? 'проверка кода идёт во внешнем Judge0'
      : compile?.available
        ? 'проверка кода выполняется локально'
        : 'проверка кода недоступна';

    if (CLOUD_STATIC) {
      els.privacyText.textContent = `В облачной версии условие задачи всегда отправляется в Pollinations; ${compileText}. Не вводите пароли и секретные данные.`;
      return;
    }
    if (externalModel) {
      const providerText = provider.keyless
        ? 'Сейчас выбрана Pollinations: условие задачи уходит на внешний сервер'
        : `Сейчас выбран внешний API ${provider.short}: условие уходит провайдеру`;
      els.privacyText.textContent = `${providerText}; ${compileText}. Не вводите пароли и секретные данные.`;
      return;
    }
    els.privacyText.textContent = 'Проверка кода идёт во внешнем Judge0. Не запускайте недоверенный код и не вводите секретные данные.';
  }

  function getProvider(id = state.settings.provider) {
    return state.config?.providers.find((provider) => provider.id === id) || null;
  }

  function hasKeyFor(provider) {
    if (!provider) return false;
    if (provider.keyless) return true;
    if (provider.requiresKey === false) return Boolean(provider.available);
    return Boolean((state.settings.keys[provider.id] || '').trim()) || Boolean(provider.hasServerKey);
  }

  function currentInputLimit() {
    const provider = getProvider();
    if (provider?.id === 'builtin') {
      return state.config?.builtin?.limits?.maxInputChars || 12000;
    }
    return state.config?.maxInputChars || DEFAULT_MAX_INPUT;
  }

  function updateInputLimit() {
    if (!els) return;
    const max = currentInputLimit();
    els.problem.maxLength = max;
    els.charLimit.textContent = formatNumber(max);
    updateCharCount();
  }

  function updateCharCount() {
    if (!els) return;
    const max = currentInputLimit();
    const length = els.problem.value.length;
    els.charCount.textContent = formatNumber(length);
    els.charLimit.textContent = formatNumber(max);
    els.charCountWrap.classList.toggle('near-limit', length > max * 0.9);
  }

  function updateKeyUi() {
    if (!state.config || !els) return;
    const provider = getProvider();
    if (!provider) return;

    const localKey = Boolean((state.settings.keys[provider.id] || '').trim());
    const isBuiltin = provider.id === 'builtin';
    const isKeyless = provider.keyless === true;
    const ready = hasKeyFor(provider);
    const builtinReason = state.config?.builtin?.reason || '';

    els.keyStatus.classList.toggle('is-ready', ready);
    if (isBuiltin) {
      els.keyStatusText.textContent = provider.available
        ? `Встроенный доступ · ${provider.defaultModel}`
        : builtinReason === 'model-missing'
          ? 'Встроенный доступ · нет модели'
          : 'Встроенный доступ · недоступен';
      els.keyStatus.setAttribute(
        'aria-label',
        provider.available ? 'Встроенная локальная модель готова' : 'Встроенная модель не запущена',
      );
    } else if (isKeyless) {
      els.keyStatusText.textContent = `${provider.short} · бесплатно`;
      els.keyStatus.setAttribute(
        'aria-label',
        'Бесплатный внешний API без ключа; задача уходит в интернет',
      );
      els.keyStatus.title = 'Бесплатный внешний API без ключа; задача уходит в интернет';
    } else if (ready) {
      els.keyStatusText.textContent = `${provider.short} · ${localKey ? 'ключ сохранён' : 'ключ на сервере'}`;
      els.keyStatus.setAttribute('aria-label', `Настройки: ${provider.label}, ключ готов`);
    } else {
      els.keyStatusText.textContent = `${provider.short} · нужен ключ`;
      els.keyStatus.setAttribute('aria-label', `Настройки: ${provider.label}, ключ не настроен`);
    }

    els.solveHint.textContent = ready
      ? isBuiltin
        ? 'Локальная модель'
        : isKeyless
          ? 'Бесплатный API'
          : 'Время зависит от модели'
      : isBuiltin
        ? builtinReason === 'model-missing'
          ? 'Модель не установлена'
          : 'Модель не запущена'
        : 'Сначала добавьте ключ';
    els.setupBar.hidden = ready || state.busy;
    if (!ready) {
      els.setupText.textContent = isBuiltin
        ? builtinReason === 'model-missing'
          ? 'Модель qwen2.5-coder:3b не импортирована. Запустите setup-model.sh (или setup-model.ps1), затем обновите страницу.'
          : 'Встроенная модель не запущена. Запустите Ollama, выберите Pollinations или добавьте свой ключ.'
        : 'Для решения задач выберите провайдера или добавьте API-ключ.';
    }
    els.setupDemoBtn.hidden = !state.config.demoEnabled;
    updatePrivacyNotice();
    updateInputLimit();
  }

  function setBusy(busy) {
    state.busy = busy;
    els.solveBtn.disabled = busy;
    els.solveBtn.classList.toggle('is-loading', busy);
    els.solveBtnText.textContent = busy ? 'Решаю…' : 'Решить задачу';
    els.problem.readOnly = busy;
    els.explanationLevelButtons.forEach((button) => {
      button.disabled = busy;
    });
    els.setupBar.hidden = busy || hasKeyFor(getProvider());
  }

  function showToast(message) {
    if (!els?.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      els.toast.classList.remove('is-visible');
    }, 2700);
  }

  function hideError() {
    if (!els) return;
    els.errorBox.hidden = true;
    els.errorBox.replaceChildren();
  }

  function showError(message, { title = 'Не получилось решить', code = 'ERROR', retryAfter = 0, actions = [] } = {}) {
    hideError();
    const card = make('div', 'error-card');
    const mark = make('span', 'error-mark', '!');
    mark.setAttribute('aria-hidden', 'true');
    const content = make('div', 'error-content');
    const heading = make('h3', '', title);
    const text = make('p', '', message);
    content.append(heading, text);

    const waitHint = ['RATE_LIMITED', 'BUILTIN_QUOTA', 'BUILTIN_BUSY'].includes(code)
      ? formatWait(Number(retryAfter))
      : '';
    if (waitHint) content.append(make('p', 'error-hint', waitHint));

    if (actions.length) {
      const row = make('div', 'error-actions');
      for (const action of actions) {
        if (!action || typeof action.onClick !== 'function') continue;
        const button = make('button', 'text-button', action.label);
        button.type = 'button';
        button.addEventListener('click', action.onClick);
        row.append(button);
      }
      if (row.childElementCount) content.append(row);
    }

    card.append(mark, content);
    els.errorBox.replaceChildren(card);
    els.errorBox.hidden = false;
    els.errorBox.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'nearest',
    });
  }

  function retryActions() {
    return [{ label: 'Попробовать снова', onClick: () => solve() }];
  }

  function errorActionsFor(code) {
    const actions = [];
    if (
      [
        'NO_KEY',
        'INVALID_KEY',
        'ACCESS_DENIED',
        'MODEL_NOT_FOUND',
        'BAD_MODEL',
        'NO_CREDITS',
        'BUILTIN_UNAVAILABLE',
        'BUILTIN_QUOTA',
      ].includes(code)
    ) {
      actions.push({ label: 'Открыть настройки', onClick: openSettings });
    }
    if (!['NO_KEY', 'EMPTY_TASK', 'TASK_TOO_LONG', 'BUILTIN_QUOTA', 'BUILTIN_UNAVAILABLE'].includes(code)) {
      actions.push({ label: 'Попробовать снова', onClick: () => solve() });
    }
    if (['NO_KEY', 'BUILTIN_QUOTA', 'BUILTIN_UNAVAILABLE'].includes(code) && state.config?.demoEnabled) {
      actions.push({ label: 'Демо', onClick: handleDemo });
    }
    return actions;
  }

  async function loadConfig() {
    setServerStatus('checking');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('/api/config', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const config = await response.json();
      if (!config || !Array.isArray(config.providers) || !config.providers.length) {
        throw new Error('Пустой список провайдеров');
      }

      state.config = config;
      if (Number.isFinite(config.maxInputChars)) {
        els.problem.maxLength = config.maxInputChars;
      }

      state.compileAvailable = Boolean(config.compile?.available);
      if (config.compile?.compiler) {
        const match = String(config.compile.compiler).match(/(\d+\.\d+(?:\.\d+)?)/);
        const version = match ? `g++ ${match[1]}` : 'g++';
        els.compileBadge.textContent = `${version} · C++17`;
        els.compileBadge.title = [config.compile.compiler, config.compile.sandbox].filter(Boolean).join(' · ');
      }
      if (Number.isFinite(config.compile?.runTimeoutMs)) {
        els.runTimeoutLabel.textContent = String(Math.round(config.compile.runTimeoutMs / 1000));
      }
      if (config.compile?.native) {
        els.compileDescription.textContent =
          'Локальный g++ на Windows. Проверка работает без интернета, но без bubblewrap: изоляция ограничена.';
        els.compileLimits.textContent = 'Лимиты: время компиляции и запуска, размер вывода. Не запускайте недоверенный код.';
      } else if (config.compile?.remote) {
        els.compileDescription.textContent =
          'Проверка выполняется на внешнем сервере Judge0. Код покидает ноутбук — не отправляйте секретные данные.';
        els.compileLimits.textContent = 'Judge0: внешний сервис, нужен интернет. Лимиты времени и памяти задаёт Judge0.';
      } else {
        els.compileDescription.textContent =
          'Компиляция g++ и запуск в изолированной среде — без сети и доступа к домашней папке.';
        els.compileLimits.innerHTML = `Лимиты: <span id="runTimeoutLabel">${Math.round((config.compile?.runTimeoutMs || 3000) / 1000)}</span> с и 512 МБ на запуск, выход в сеть запрещён.`;
        els.runTimeoutLabel = document.querySelector('#runTimeoutLabel');
      }

      const providers = config.providers;
      const savedProvider = providers.find((item) => item.id === state.settings.provider);
      const builtinProvider = providers.find((item) => item.id === 'builtin' && item.available);
      const savedUsable = Boolean(
        savedProvider &&
          (savedProvider.keyless ||
            (savedProvider.requiresKey === false
              ? savedProvider.available
              : savedProvider.hasServerKey || (state.settings.keys[savedProvider.id] || '').trim())),
      );

      let provider;
      if (builtinProvider && (!savedProvider || !savedUsable)) {
        provider = builtinProvider;
      } else if (savedProvider && (savedProvider.keyless || savedProvider.requiresKey !== false || savedProvider.available)) {
        provider = savedProvider;
      } else {
        provider =
          providers.find((item) => item.id === config.defaultProvider) ||
          providers.find((item) => item.id === 'builtin' && item.available) ||
          providers[0];
      }
      state.settings.provider = provider.id;

      // Не тащим модель от другого провайдера; для локальной — всегда её модель.
      if (!savedProvider || savedProvider.id !== provider.id || provider.id === 'builtin') {
        state.settings.model = provider.defaultModel;
      }
      if (!state.settings.model) state.settings.model = provider.defaultModel;

      for (const id of Object.keys(state.settings.keys)) {
        if (!providers.some((item) => item.id === id)) delete state.settings.keys[id];
      }

      persistSettings();
      updateInputLimit();
      updateKeyUi();
      els.solveBtn.disabled = false;
      hideError();
      setServerStatus('ok');
    } catch (error) {
      setServerStatus('error');
      els.solveBtn.disabled = true;
      els.keyStatusText.textContent = 'Сервер недоступен';
      els.setupBar.hidden = true;
      const timedOut = error?.name === 'AbortError';
      showError(
        timedOut
          ? 'Сервер не ответил за 8 секунд. Проверьте, что он запущен, и попробуйте ещё раз.'
          : 'Не удалось получить настройки с локального сервера. Проверьте, что он запущен, и обновите страницу.',
        {
          title: timedOut ? 'Сервер не ответил' : 'Сервер не отвечает',
          code: 'SERVER_DOWN',
          actions: [
            { label: 'Повторить', onClick: () => loadConfig() },
            { label: 'Обновить страницу', onClick: () => window.location.reload() },
          ],
        },
      );
      console.error(error);
    } finally {
      clearTimeout(timeout);
    }
  }

  function populateProviderSelect() {
    els.providerSelect.replaceChildren();
    for (const provider of state.config.providers) {
      const option = document.createElement('option');
      option.value = provider.id;
      option.textContent =
        provider.requiresKey === false && !provider.available
          ? `${provider.label} (недоступен)`
          : provider.label;
      option.disabled = provider.requiresKey === false && !provider.available;
      els.providerSelect.append(option);
    }
  }

  function updateKeyHelp(provider) {
    els.keyHelp.replaceChildren();
    const link = document.createElement('a');
    link.href = provider.keyUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = provider.keyless ? 'О сервисе ↗' : 'Где взять ключ ↗';
    els.keyHelp.append(link);
  }

  function syncDialogFields() {
    if (!state.draft) return;
    const provider = getProvider(state.draft.provider);
    if (!provider) return;

    const isLocal = provider.id === 'builtin';
    const isKeyless = provider.keyless === true;
    const style = normalizeStyle(state.draft.style);
    els.providerSelect.value = provider.id;
    els.themeField.hidden = style !== 'classic';
    updateStyleButtons(style);
    els.apiKeyField.hidden = isLocal || isKeyless;
    els.modelField.hidden = isLocal;
    els.localNote.hidden = !(isLocal || isKeyless);
    els.settingsKeyNote.hidden = isLocal || isKeyless;
    const builtinLimit = Number(state.config?.builtin?.limits?.perClientDaily) || 0;
    els.localNote.textContent = isLocal
      ? provider.available
        ? `Локальная модель: ${provider.defaultModel}. API-ключ не нужен.${
            builtinLimit
              ? ` Лимит: ${builtinLimit} ${pluralRu(builtinLimit, ['запрос', 'запроса', 'запросов'])} в день на браузер.`
              : ''
          }`
        : `Локальная модель ${provider.defaultModel} не запущена. Запустите Ollama и обновите страницу.`
      : isKeyless
        ? 'Бесплатный публичный API Pollinations. Ключ не нужен, но задача уходит на внешний сервер. Провайдер и модель сохраняются в браузере; для приватности используйте локальную модель.'
        : '';

    els.apiKey.value = state.draft.keys[provider.id] || '';
    els.apiKey.placeholder = provider.hasServerKey
      ? 'Можно оставить пустым — ключ уже на сервере'
      : 'Вставьте ключ';
    els.modelInput.value = state.draft.model || provider.defaultModel;
    els.modelInput.placeholder = provider.defaultModel;

    els.serverKeyHint.hidden = isLocal || isKeyless || !provider.hasServerKey;
    if (provider.hasServerKey && !isLocal) {
      els.serverKeyHint.textContent = `На сервере уже задан ключ для ${provider.label}. Можно оставить поле пустым.`;
    }

    els.forgetKey.hidden = isLocal;
    els.forgetKey.disabled = isLocal || !(state.draft.keys[provider.id] || '').trim();
    updateThemeButtons(state.draft.theme || 'light');
    if (!isLocal) updateKeyHelp(provider);

    els.modelSuggestions.replaceChildren();
    for (const model of provider.suggestedModels || []) {
      const option = document.createElement('option');
      option.value = model;
      els.modelSuggestions.append(option);
    }
  }

  function resetKeyVisibility() {
    els.apiKey.type = 'password';
    els.toggleKey.setAttribute('aria-pressed', 'false');
    els.toggleKey.setAttribute('aria-label', 'Показать ключ');
  }

  function openSettings() {
    if (!state.config) return;
    state.draft = {
      provider: state.settings.provider,
      model: state.settings.model,
      keys: { ...state.settings.keys },
      style: state.settings.style,
      theme: state.settings.theme,
      themeChosen: state.settings.themeChosen,
    };
    populateProviderSelect();
    resetKeyVisibility();
    syncDialogFields();

    if (typeof els.dialog.showModal === 'function') {
      if (!els.dialog.open) els.dialog.showModal();
    } else {
      els.dialog.setAttribute('open', '');
    }
    document.documentElement.classList.add('dialog-open');

    setTimeout(() => {
      if (!els.dialog.open) return;
      const provider = getProvider(state.draft?.provider);
      const hasLocalKey = Boolean((state.draft?.keys[provider?.id] || '').trim());
      if (provider?.requiresKey === false) els.providerSelect.focus();
      else if (!hasLocalKey && !provider?.hasServerKey) els.apiKey.focus();
      else els.providerSelect.focus();
    }, 60);
  }

  function closeSettings() {
    if (typeof els.dialog.close === 'function' && els.dialog.open) els.dialog.close();
    else els.dialog.removeAttribute('open');
    document.documentElement.classList.remove('dialog-open');
    state.draft = null;
    resetKeyVisibility();
  }

  function saveSettings() {
    if (!state.draft) return;
    const provider = getProvider(state.draft.provider);
    if (!provider) return;

    if (provider.requiresKey !== false && !provider.keyless) {
      const key = els.apiKey.value.trim();
      if (key) state.draft.keys[provider.id] = key;
      else delete state.draft.keys[provider.id];
    }

    const model = provider.id === 'builtin'
      ? provider.defaultModel
      : els.modelInput.value.trim() || provider.defaultModel;
    state.settings.provider = provider.id;
    state.settings.model = model;
    state.settings.keys = { ...state.draft.keys };
    state.settings.style = normalizeStyle(state.draft.style);
    state.settings.theme = ['light', 'dark', 'system'].includes(state.draft.theme)
      ? state.draft.theme
      : 'system';
    state.settings.themeChosen = Boolean(state.draft.themeChosen || state.settings.themeChosen);

    persistSettings();
    applyStyle(state.settings.style);
    updateKeyUi();
    hideError();
    closeSettings();

    if (provider.requiresKey === false && !provider.available) {
      showToast('Настройки сохранены. Локальная модель не запущена.');
    } else if (!hasKeyFor(provider)) {
      showToast('Настройки сохранены. Ключ не задан.');
    } else {
      showToast('Настройки сохранены');
    }
  }

  function fillExample(name) {
    if (state.busy) return;
    const text = EXAMPLES[name];
    if (!text) return;
    els.problem.value = text;
    updateCharCount();
    hideError();
    els.problem.focus();
    els.problem.setSelectionRange(text.length, text.length);
  }

  function renderInline(value) {
    let html = escapeHtml(value);
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    return html;
  }

  function renderExplanation(value) {
    const text = String(value ?? '').trim();
    if (!text) {
      return '<p class="explanation-empty">Модель не приложила объяснение, но код можно проверить и запустить.</p>';
    }

    const chunks = [];
    let paragraph = [];
    let list = null;

    const flushParagraph = () => {
      if (!paragraph.length) return;
      chunks.push(`<p>${renderInline(paragraph.join(' '))}</p>`);
      paragraph = [];
    };
    const flushList = () => {
      if (!list) return;
      chunks.push(`<ul>${list.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`);
      list = null;
    };

    for (const rawLine of text.split(/\r?\n/)) {
      let line = rawLine.trim();
      if (!line) {
        flushParagraph();
        flushList();
        continue;
      }

      const heading = line.match(/^#{1,6}\s+(.+)$/);
      if (heading) {
        flushParagraph();
        flushList();
        chunks.push(`<p><strong>${renderInline(heading[1])}</strong></p>`);
        continue;
      }

      const bullet = line.match(/^(?:[—–-]|•|\*)\s+(.+)$/);
      const numbered = line.match(/^\d+[.)]\s+(.+)$/);
      if (bullet || numbered) {
        flushParagraph();
        if (!list) list = [];
        list.push((bullet || numbered)[1]);
        continue;
      }

      flushList();
      line = line.replace(/^Решени[ея]\s*:\s*/i, '');
      paragraph.push(line);
    }

    flushParagraph();
    flushList();
    return chunks.join('');
  }

  function resetCopyButton() {
    els.copyBtn.classList.remove('is-copied');
    els.copyText.textContent = 'Скопировать код';
    clearTimeout(state.copyTimer);
  }

  function resetCompilePanel() {
    state.compileSeq += 1;
    if (state.compileController) {
      state.compileController.abort();
      state.compileController = null;
    }
    state.compileBusy = false;
    els.checkBtn.setAttribute('aria-expanded', 'false');
    els.compileSection.hidden = true;
    els.compileOutput.hidden = true;
    els.compilerBlock.hidden = true;
    els.runDetails.hidden = true;
    els.compileOutputNote.hidden = true;
    els.compileOutputNote.textContent = '';
    els.compileStatus.className = 'compile-status';
    els.compileStatus.textContent = '';
    els.compilerLog.textContent = '';
    els.programStdout.textContent = '';
    els.programStderr.textContent = '';
    els.programStdout.classList.remove('is-empty');
    els.programStderr.classList.remove('is-empty');
    els.runMeta.replaceChildren();
    els.testInput.value = '';
    els.testInput.readOnly = false;
    setCompileBusy(false);
  }

  function setCompileBusy(busy) {
    els.compileBtn.disabled = busy;
    els.compileBtn.classList.toggle('is-loading', busy);
    els.compileBtnText.textContent = busy ? 'Проверяю…' : 'Скомпилировать и запустить';
    els.testInput.readOnly = busy;
  }

  function addRunChip(text, variant = '') {
    const chip = make('span', `run-chip${variant ? ` ${variant}` : ''}`, text);
    els.runMeta.append(chip);
  }

  function renderCompileError(message) {
    els.compileOutput.hidden = false;
    els.compileStatus.className = 'compile-status is-error';
    els.compileStatus.textContent = 'Не удалось проверить код';
    els.compilerBlock.hidden = true;
    els.runDetails.hidden = true;
    els.compileOutputNote.hidden = false;
    els.compileOutputNote.className = 'compile-output-note is-error';
    els.compileOutputNote.textContent = message;
  }

  function renderCompileResult(data) {
    els.compileOutput.hidden = false;
    els.compilerBlock.hidden = true;
    els.runDetails.hidden = true;
    els.compileOutputNote.hidden = true;
    els.compileOutputNote.textContent = '';

    const compiled = Boolean(data?.compiled);
    const ran = Boolean(data?.ran);
    const run = data?.run;
    const timedOut = Boolean(run?.timedOut);
    const failedRun = Boolean(run && (run.exitCode !== 0 || run.signal || timedOut));

    if (!compiled) {
      els.compileStatus.className = 'compile-status is-error';
      els.compileStatus.textContent = 'Ошибка компиляции';
    } else if (ran && failedRun) {
      els.compileStatus.className = 'compile-status is-warn';
      els.compileStatus.textContent = timedOut
        ? 'Скомпилировано, но программа остановлена по лимиту времени'
        : 'Скомпилировано, но программа завершилась с ошибкой';
    } else if (ran) {
      els.compileStatus.className = 'compile-status is-ok';
      els.compileStatus.textContent = 'Компиляция прошла, программа выполнена';
    } else {
      els.compileStatus.className = 'compile-status is-ok';
      els.compileStatus.textContent = 'Компиляция прошла';
    }

    const log = String(data?.compilerOutput || '').trim();
    if (log) {
      els.compilerBlock.hidden = false;
      els.compilerLog.textContent = log;
    }

    if (!compiled || !ran || !run) return;

    els.runDetails.hidden = false;
    els.runMeta.replaceChildren();
    const exitText = timedOut
      ? 'таймаут'
      : run.exitCode === 0
        ? 'код 0'
        : `код ${run.exitCode ?? '—'}`;
    addRunChip(exitText, run.exitCode === 0 && !timedOut ? 'is-ok' : 'is-warn');
    addRunChip(formatSeconds(Number(run.durationMs)));
    if (run.truncated) addRunChip('вывод обрезан', 'is-warn');

    const stdout = String(run.stdout || '');
    const stderr = String(run.stderr || '');
    els.programStdout.textContent = stdout || '(пусто)';
    els.programStderr.textContent = stderr || '(пусто)';
    els.programStdout.classList.toggle('is-empty', !stdout);
    els.programStderr.classList.toggle('is-empty', !stderr);

    const notes = [];
    if (timedOut) {
      notes.push(`Программа остановлена по лимиту времени (${Math.round((data.limits?.runTimeoutMs || 3000) / 1000)} с).`);
    } else if (run.signal) {
      notes.push(`Программа завершена сигналом ${run.signal}.`);
    } else if (run.exitCode !== 0) {
      notes.push(`Программа завершилась с кодом ${run.exitCode}.`);
    }
    if (run.truncated) notes.push('Вывод программы обрезан после 100 КБ.');
    if (notes.length) {
      els.compileOutputNote.hidden = false;
      els.compileOutputNote.className = 'compile-output-note';
      els.compileOutputNote.textContent = notes.join(' ');
    }
  }

  async function runCompile() {
    if (!state.currentCode || state.compileBusy) return;
    if (!state.compileAvailable) {
      els.compileSection.hidden = false;
      renderCompileError(
        'Проверка кода недоступна: на сервере не найдены g++ и/или bubblewrap. Установите их и перезапустите сервер.',
      );
      return;
    }

    const seq = ++state.compileSeq;
    state.compileBusy = true;
    setCompileBusy(true);
    els.compileOutput.hidden = false;
    els.compilerBlock.hidden = true;
    els.runDetails.hidden = true;
    els.compileOutputNote.hidden = true;
    els.compileStatus.className = 'compile-status is-busy';
    els.compileStatus.textContent = 'Компилирую и запускаю…';

    const controller = new AbortController();
    state.compileController = controller;
    const timer = setTimeout(() => controller.abort(), 30000);

    try {
      const response = await fetch('/api/compile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: state.currentCode,
          input: els.testInput.value,
          run: true,
        }),
        signal: controller.signal,
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (seq !== state.compileSeq) return;
      if (!response.ok) {
        const error = new Error(data?.error || `Сервер проверки ответил кодом ${response.status}`);
        error.code = data?.code;
        throw error;
      }
      if (!data || typeof data.compiled !== 'boolean') {
        throw new Error('Сервер вернул некорректный результат проверки.');
      }
      renderCompileResult(data);
    } catch (error) {
      if (seq !== state.compileSeq) return;
      if (error.name === 'AbortError') {
        renderCompileError('Проверка заняла слишком много времени и была прервана.');
      } else if (error instanceof TypeError) {
        renderCompileError('Нет связи с сервером проверки. Проверьте, что локальный сервер запущен.');
      } else {
        renderCompileError(error.message || 'Неизвестная ошибка проверки.');
      }
    } finally {
      clearTimeout(timer);
      if (seq === state.compileSeq) {
        state.compileController = null;
        state.compileBusy = false;
        setCompileBusy(false);
      }
    }
  }

  function handleCheckClick() {
    if (!state.currentCode) return;
    const opening = els.compileSection.hidden;
    els.compileSection.hidden = false;
    els.checkBtn.setAttribute('aria-expanded', 'true');
    if (opening) {
      els.compileSection.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      });
      runCompile();
    } else {
      els.compileSection.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }

  function highlightSolutionCode(code) {
    if (window.hljs) {
      try {
        els.solutionCode.innerHTML = window.hljs.highlight(code, {
          language: 'cpp',
          ignoreIllegals: true,
        }).value;
      } catch {
        els.solutionCode.textContent = code;
      }
    } else {
      els.solutionCode.textContent = code;
    }
  }

  function updateCodeLineNumbers() {
    const count = Math.max(1, els.codeEditor.value.split('\n').length);
    els.codeLineNumbers.textContent = Array.from({ length: count }, (_, index) => String(index + 1)).join('\n');
    syncCodeEditorScroll();
  }

  function syncCodeEditorScroll() {
    els.codeLineNumbers.scrollTop = els.codeEditor.scrollTop;
    if (els.codeHighlight) {
      els.codeHighlight.scrollTop = els.codeEditor.scrollTop;
      els.codeHighlight.scrollLeft = els.codeEditor.scrollLeft;
    }
  }

  function refreshEditorHighlight() {
    if (!els.codeHighlightCode) return;
    const code = els.codeEditor.value;
    const display = code.endsWith('\n') ? `${code} ` : code;
    if (window.hljs) {
      try {
        els.codeHighlightCode.innerHTML = window.hljs.highlight(display, {
          language: 'cpp',
          ignoreIllegals: true,
        }).value;
      } catch {
        els.codeHighlightCode.textContent = display;
      }
    } else {
      els.codeHighlightCode.textContent = display;
    }
    syncCodeEditorScroll();
  }

  function scheduleEditorHighlight() {
    clearTimeout(state.editorHighlightTimer);
    state.editorHighlightTimer = setTimeout(refreshEditorHighlight, 45);
  }

  function resetCodeEditor(code) {
    state.editingCode = false;
    state.originalCode = code;
    state.currentCode = code;
    els.codeEditor.value = code;
    els.codeEditorWrap.hidden = true;
    els.solutionPre.hidden = false;
    els.editCodeBtn.textContent = 'Редактировать';
    els.editCodeBtn.classList.remove('is-active');
    els.editCodeBtn.setAttribute('aria-pressed', 'false');
    els.resetCodeBtn.hidden = true;
    updateCodeLineNumbers();
    refreshEditorHighlight();
  }

  function startCodeEdit() {
    if (!state.currentCode || state.editingCode) return;
    state.editingCode = true;
    els.codeEditor.value = state.currentCode;
    els.solutionPre.hidden = true;
    els.codeEditorWrap.hidden = false;
    els.editCodeBtn.textContent = 'Готово';
    els.editCodeBtn.classList.add('is-active');
    els.editCodeBtn.setAttribute('aria-pressed', 'true');
    els.resetCodeBtn.hidden = false;
    updateCodeLineNumbers();
    refreshEditorHighlight();
    els.codeEditor.focus({ preventScroll: true });
  }

  function finishCodeEdit() {
    if (!state.editingCode) return;
    state.editingCode = false;
    state.currentCode = els.codeEditor.value;
    highlightSolutionCode(state.currentCode);
    els.codeEditorWrap.hidden = true;
    els.solutionPre.hidden = false;
    els.editCodeBtn.textContent = 'Редактировать';
    els.editCodeBtn.classList.remove('is-active');
    els.editCodeBtn.setAttribute('aria-pressed', 'false');
    els.resetCodeBtn.hidden = true;
  }

  function resetCodeEdit() {
    if (!state.originalCode) return;
    state.currentCode = state.originalCode;
    els.codeEditor.value = state.originalCode;
    updateCodeLineNumbers();
    refreshEditorHighlight();
    highlightSolutionCode(state.originalCode);
    showToast('Изменения сброшены');
  }

  function onCodeEditorInput() {
    state.currentCode = els.codeEditor.value;
    updateCodeLineNumbers();
    scheduleEditorHighlight();
  }

  function onCodeEditorKeydown(event) {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    const editor = els.codeEditor;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    editor.value = `${editor.value.slice(0, start)}    ${editor.value.slice(end)}`;
    editor.selectionStart = editor.selectionEnd = start + 4;
    onCodeEditorInput();
  }

  function renderResult(data) {
    state.currentCode = data.code;
    state.currentExplanation = data.explanation || '';
    els.resultSection.hidden = false;

    els.resultProvider.textContent = data.provider?.label || 'Нейросеть';
    els.resultModel.textContent = data.model || '';
    els.resultModel.title = data.model || '';
    els.resultTime.textContent = formatSeconds(Number(data.elapsedMs));
    const isDemo = data.mode === 'demo';
    els.demoBadge.hidden = !isDemo;
    els.demoNote.hidden = !isDemo;
    const explanationLevel = ['brief', 'detailed', 'lines'].includes(data.explanationLevel)
      ? data.explanationLevel
      : state.settings.explanationLevel;
    els.explanationTitle.textContent = EXPLANATION_TITLES[explanationLevel] || EXPLANATION_TITLES.detailed;
    els.disclaimerText.textContent = 'Проверьте код и граничные случаи перед использованием.';

    resetCopyButton();
    resetCompilePanel();
    els.checkBtn.hidden = false;

    highlightSolutionCode(data.code);
    resetCodeEditor(data.code);
    els.explanation.innerHTML = renderExplanation(data.explanation);
    setServerStatus('ok');
    els.resultSection.scrollIntoView({
      behavior: state.tour.active || prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  }

  function startLoading() {
    state.loadStartedAt = Date.now();
    let messageIndex = 0;
    els.loadingSection.hidden = false;
    els.loadingStatus.textContent = LOADING_MESSAGES[0];
    els.loadingTime.textContent = '0:00';
    els.cancelBtn.disabled = false;
    els.cancelBtn.textContent = 'Отменить';

    clearInterval(state.statusTimer);
    clearInterval(state.elapsedTimer);

    state.statusTimer = setInterval(() => {
      messageIndex = Math.min(messageIndex + 1, LOADING_MESSAGES.length - 1);
      els.loadingStatus.textContent = LOADING_MESSAGES[messageIndex];
    }, 5000);

    const updateElapsed = () => {
      const seconds = Math.floor((Date.now() - state.loadStartedAt) / 1000);
      els.loadingTime.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    };
    state.elapsedTimer = setInterval(updateElapsed, 500);

    setTimeout(() => {
      els.loadingSection.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }, 60);
  }

  function stopLoadingTimers() {
    clearInterval(state.statusTimer);
    clearInterval(state.elapsedTimer);
    clearTimeout(state.timeoutTimer);
    state.statusTimer = null;
    state.elapsedTimer = null;
    state.timeoutTimer = null;
  }

  function hideLoading() {
    els.loadingSection.hidden = true;
    els.cancelBtn.disabled = false;
    els.cancelBtn.textContent = 'Отменить';
  }

  function cancelSolve() {
    if (!state.busy || !state.controller) return;
    state.abortReason = 'user';
    els.cancelBtn.disabled = true;
    els.cancelBtn.textContent = 'Отменяю…';
    els.loadingStatus.textContent = 'Отменяю запрос…';
    state.controller.abort();
  }

  function extractError(response, data) {
    const error = new Error(data?.error || `Сервер ответил кодом ${response.status}`);
    error.code = data?.code || 'HTTP_ERROR';
    error.retryAfter = data?.retryAfter || 0;
    error.status = response.status;
    return error;
  }

  async function solve({ demo = false } = {}) {
    if (state.busy || !state.config) return;

    const problem = els.problem.value.trim();
    if (problem.length < 3) {
      els.problem.focus();
      showError('Вставьте условие задачи — хотя бы пару слов или пример ввода.', {
        title: 'Пока нечего решать',
        code: 'EMPTY_TASK',
        actions: [],
      });
      return;
    }

    let provider = null;
    if (!demo) {
      provider = getProvider();
      if (!provider) {
        showError('Не удалось определить провайдера. Откройте настройки и выберите его.', {
          title: 'Нет провайдера',
          actions: [{ label: 'Открыть настройки', onClick: openSettings }],
        });
        return;
      }
      if (provider.id === 'builtin') {
        if (!provider.available) {
          showError(
            'Локальная модель не запущена. Запустите Ollama, проверьте модель в настройках или добавьте свой API-ключ.',
            {
              title: 'Модель не запущена',
              code: 'BUILTIN_UNAVAILABLE',
              actions: [
                { label: 'Настройки', onClick: openSettings },
                { label: 'Демо', onClick: handleDemo },
              ],
            },
          );
          return;
        }
      } else if (!hasKeyFor(provider)) {
        openSettings();
        showToast('Сначала добавьте API-ключ');
        return;
      }
    }

    hideError();
    els.resultSection.hidden = true;
    state.currentCode = '';
    state.originalCode = '';
    state.editingCode = false;
    state.currentProblem = problem;
    state.currentExplanation = '';
    resetCompilePanel();
    setBusy(true);
    startLoading();

    const controller = new AbortController();
    state.controller = controller;
    state.abortReason = '';

    const baseTimeout = provider?.id === 'builtin'
      ? (Number(state.config.builtin?.limits?.timeoutMs) || 180000) * 3
      : Number(state.config.requestTimeoutMs) || 120000;
    const timeoutMs = Math.min(600000, Math.max(30000, baseTimeout + 15000));
    state.timeoutTimer = setTimeout(() => {
      state.abortReason = 'timeout';
      controller.abort();
    }, timeoutMs);

    const headers = { 'Content-Type': 'application/json' };
    if (!demo) {
      const localKey = (state.settings.keys[provider.id] || '').trim();
      if (localKey) headers['X-Provider-Key'] = localKey;
    }

    const payload = {
      problem,
      provider: demo ? 'demo' : provider.id,
      model: demo ? undefined : state.settings.model || provider.defaultModel,
      explanationLevel: state.settings.explanationLevel,
    };

    try {
      const response = await fetch('/api/solve', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok) throw extractError(response, data);
      if (!data || typeof data.code !== 'string' || !data.code.trim()) {
        throw Object.assign(new Error('Сервер вернул пустое решение. Попробуйте ещё раз.'), {
          code: 'EMPTY_RESPONSE',
        });
      }

      stopLoadingTimers();
      hideLoading();
      renderResult(data);
      addHistory({
        ...data,
        problem,
        explanationLevel: data.explanationLevel || state.settings.explanationLevel,
      });
    } catch (error) {
      stopLoadingTimers();
      hideLoading();

      if (error.name === 'AbortError') {
        if (state.abortReason === 'timeout') {
          showError(
            'Запрос выполнялся слишком долго. Модель могла не успеть ответить — попробуйте ещё раз или выберите более быструю модель.',
            { title: 'Превышено время ожидания', code: 'TIMEOUT', actions: retryActions() },
          );
        } else {
          showToast('Запрос отменён');
        }
      } else if (error instanceof TypeError) {
        setServerStatus('error');
        showError(
          'Похоже, локальный сервер перестал отвечать. Проверьте терминал, где запущен ./start.sh, и попробуйте снова.',
          { title: 'Нет связи с сервером', code: 'NETWORK', actions: retryActions() },
        );
      } else {
        const code = error.code || 'ERROR';
        showError(error.message || 'Неизвестная ошибка. Попробуйте ещё раз.', {
          title: ERROR_TITLES[code] || 'Не получилось решить',
          code,
          retryAfter: error.retryAfter,
          actions: errorActionsFor(code),
        });
      }
    } finally {
      state.controller = null;
      setBusy(false);
      updateKeyUi();
    }
  }

  function handleDemo() {
    if (!state.config?.demoEnabled) {
      showToast('Демо-режим отключён на сервере');
      return;
    }
    if (!els.problem.value.trim()) {
      els.problem.value = EXAMPLES.sum;
      updateCharCount();
    }
    solve({ demo: true });
  }

  async function copyTextToClipboard(text) {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.append(area);
      area.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
      area.remove();
    }
    return copied;
  }

  async function copySolution() {
    const code = state.currentCode;
    if (!code) return;
    const copied = await copyTextToClipboard(code);
    if (!copied) {
      showToast('Не удалось скопировать. Выделите код вручную.');
      return;
    }
    els.copyBtn.classList.add('is-copied');
    els.copyText.textContent = 'Скопировано';
    clearTimeout(state.copyTimer);
    state.copyTimer = setTimeout(resetCopyButton, 2200);
    showToast('Код скопирован');
  }

  async function copyExplanation() {
    const text = state.currentExplanation;
    if (!text) return;
    const copied = await copyTextToClipboard(text);
    showToast(copied ? 'Объяснение скопировано' : 'Не удалось скопировать объяснение');
  }

  function downloadSolution() {
    const code = state.currentCode;
    if (!code) return;
    const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `cpp-solution-${stamp}.cpp`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Файл .cpp скачан');
  }

  function printReport() {
    if (!state.currentCode) return;
    document.querySelector('.print-report')?.remove();

    const report = document.createElement('article');
    report.className = 'print-report';
    const title = document.createElement('h1');
    title.textContent = 'Решение задачи по C++';
    const meta = document.createElement('p');
    meta.className = 'print-meta';
    meta.textContent = [
      els.resultProvider.textContent,
      els.resultModel.textContent,
      new Date().toLocaleString('ru-RU'),
    ].filter(Boolean).join(' · ');

    const taskTitle = document.createElement('h2');
    taskTitle.textContent = 'Условие задачи';
    const task = document.createElement('pre');
    task.className = 'print-text';
    task.textContent = state.currentProblem || els.problem.value.trim();

    const codeTitle = document.createElement('h2');
    codeTitle.textContent = 'Код';
    const code = document.createElement('pre');
    code.className = 'print-code';
    code.textContent = state.currentCode;

    const explanationTitle = document.createElement('h2');
    explanationTitle.textContent = 'Объяснение';
    const explanation = document.createElement('p');
    explanation.className = 'print-text';
    explanation.textContent = state.currentExplanation;

    const footer = document.createElement('p');
    footer.className = 'print-footer';
    footer.textContent = 'C++ Solver · GPL-3.0-or-later';

    report.append(title, meta, taskTitle, task, codeTitle, code, explanationTitle, explanation, footer);
    document.body.append(report);
    document.body.classList.add('printing');

    const cleanup = () => {
      report.remove();
      document.body.classList.remove('printing');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
    setTimeout(cleanup, 60000);
  }

  function addAboutRow(label, value) {
    const row = document.createElement('div');
    row.className = 'about-row';
    const key = document.createElement('span');
    key.className = 'about-label';
    key.textContent = label;
    const val = document.createElement('strong');
    val.className = 'about-value';
    val.textContent = String(value);
    row.append(key, val);
    els.aboutList.append(row);
  }

  function openAbout() {
    const provider = getProvider();
    const builtin = state.config?.builtin;
    const compile = state.config?.compile;
    const lifecycle = builtin?.lifecycle?.mode;
    const lifecycleText = {
      external: 'внешняя служба',
      owned: 'запущена сервером',
      unavailable: 'недоступна',
      disabled: 'выключена',
      stopped: 'остановлена',
      unloaded: 'модель выгружена',
    }[lifecycle] || 'неизвестно';

    els.aboutList.replaceChildren();
    addAboutRow('Версия приложения', state.config?.version || '—');
    addAboutRow(CLOUD_STATIC ? 'Страница' : 'Сервер', els.serverStatusText.textContent || '—');
    addAboutRow('Адрес', window.location.host || 'локальный файл');
    addAboutRow('Провайдер', provider?.label || 'не выбран');
    addAboutRow('Модель', state.settings.model || provider?.defaultModel || '—');
    addAboutRow('Встроенный доступ', builtin?.available ? 'доступен' : 'недоступен');
    addAboutRow('Ollama', CLOUD_STATIC ? 'не используется (облако)' : lifecycleText);
    addAboutRow('Проверка C++', compile?.available ? `${compile.compiler} + ${compile.sandbox}` : 'недоступна');
    addAboutRow('Запросов на браузер', builtin?.limits?.perClientDaily ?? '—');
    addAboutRow('Запросов всего в день', builtin?.limits?.dailyRequests ?? '—');
    addAboutRow('История', `${state.history.length} из ${HISTORY_MAX}`);
    addAboutRow('Лицензия', 'GPL-3.0-or-later');

    if (typeof els.aboutDialog.showModal === 'function') {
      if (!els.aboutDialog.open) els.aboutDialog.showModal();
    } else {
      els.aboutDialog.setAttribute('open', '');
    }
    document.documentElement.classList.add('dialog-open');
    setTimeout(() => els.closeAbout.focus(), 50);
  }

  function closeAbout() {
    if (typeof els.aboutDialog.close === 'function' && els.aboutDialog.open) {
      els.aboutDialog.close();
    } else {
      els.aboutDialog.removeAttribute('open');
    }
    document.documentElement.classList.remove('dialog-open');
  }

  const TUTORIAL_DEMO = {
    problem: 'Даны два целых числа. Найдите их сумму.',
    code: '#include <iostream>\n\nint main() {\n    long long a, b;\n    if (!(std::cin >> a >> b)) return 0;\n    std::cout << a + b << "\\n";\n    return 0;\n}\n',
    explanation: 'Программа читает два целых числа, складывает их и выводит сумму. Тип long long защищает от переполнения на больших значениях.',
    provider: { id: 'demo', label: 'Демо-режим', short: 'Демо' },
    model: 'подготовленный пример',
    mode: 'demo',
    explanationLevel: 'detailed',
    elapsedMs: 0,
  };

  function ensureTourDemo() {
    if (!els.resultSection.hidden) return;
    state.currentProblem = TUTORIAL_DEMO.problem;
    renderResult(TUTORIAL_DEMO);
  }

  function openTourFromButton() {
    if (state.tour.active) return;
    if (els.dialog.open) closeSettings();
    showSkillPrompt('replay');
  }

  function openTour() {
    if (state.tour.active) return;
    if (els.dialog.open) closeSettings();
    state.tour.active = true;
    window.addEventListener('scroll', syncTourPosition, { capture: true, passive: true });
    window.addEventListener('resize', syncTourPosition, { passive: true });
    state.tour.steps = getTourSteps();
    state.tour.index = 0;
    state.tour.previousFocus = document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : els.tourBtn;
    state.tour.renderToken += 1;
    els.tourLayer.hidden = false;
    document.documentElement.classList.add('tour-open');
    renderTourStep();
    requestAnimationFrame(() => els.tourNext.focus({ preventScroll: true }));
  }

  function closeTour() {
    if (!state.tour.active) return;
    state.tour.active = false;
    window.removeEventListener('scroll', syncTourPosition, { capture: true });
    window.removeEventListener('resize', syncTourPosition);
    state.tour.renderToken += 1;
    state.tour.target = null;
    if (els.tourLayer) els.tourLayer.hidden = true;
    if (els.tourSpotlight) els.tourSpotlight.hidden = true;
    document.documentElement.classList.remove('tour-open');
    const previous = state.tour.previousFocus;
    state.tour.previousFocus = null;
    if (previous && typeof previous.focus === 'function') previous.focus();
  }

  let tourSyncFrame = 0;

  function syncTourPosition() {
    if (!state.tour.active || !state.tour.target) return;
    if (tourSyncFrame) return;
    tourSyncFrame = requestAnimationFrame(() => {
      tourSyncFrame = 0;
      if (!state.tour.active || !state.tour.target) return;
      positionTourSpotlight(state.tour.target);
      positionTourCard(state.tour.target);
    });
  }

  function renderTourStep() {
    if (!state.tour.active) return;
    const steps = state.tour.steps || TOUR_STEPS;
    const step = steps[state.tour.index];
    if (!step) return;
    if (typeof step.prepare === 'function') step.prepare();
    const token = ++state.tour.renderToken;
    const target = typeof step.target === 'function'
      ? step.target()
      : step.target
        ? document.querySelector(step.target)
        : null;
    state.tour.target = target && target.offsetParent !== null ? target : null;

    els.tourTitle.textContent = step.title;
    els.tourText.textContent = tourStepText(step);
    els.tourStepLabel.textContent = `${state.tour.index + 1} / ${steps.length}`;
    els.tourProgressFill.style.width = `${((state.tour.index + 1) / steps.length) * 100}%`;
    els.tourPrev.disabled = state.tour.index === 0;
    els.tourNext.textContent = state.tour.index === steps.length - 1 ? 'Готово' : 'Далее';
    if (!prefersReducedMotion() && typeof els.tourCard.animate === 'function') {
      els.tourCard.animate(
        [{ opacity: 0.55 }, { opacity: 1 }],
        { duration: 170, easing: 'ease-out' },
      );
    }

    if (!state.tour.target) {
      els.tourLayer.dataset.mode = 'center';
      els.tourSpotlight.hidden = true;
      els.tourCard.style.top = '';
      els.tourCard.style.bottom = '';
      requestAnimationFrame(() => {
        if (state.tour.active && token === state.tour.renderToken) {
          els.tourNext.focus({ preventScroll: true });
        }
      });
      return;
    }

    els.tourLayer.dataset.mode = 'target';
    els.tourSpotlight.hidden = false;
    const targetRect = state.tour.target.getBoundingClientRect();
    const distance = Math.abs(targetRect.top + targetRect.height / 2 - window.innerHeight / 2);
    const scrollBehavior = prefersReducedMotion() || distance > 700 ? 'auto' : 'smooth';
    state.tour.target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: scrollBehavior });
    requestAnimationFrame(() => {
      if (state.tour.active && token === state.tour.renderToken) {
        positionTourSpotlight(state.tour.target);
        positionTourCard(state.tour.target);
        els.tourNext.focus({ preventScroll: true });
        setTimeout(() => {
          if (state.tour.active && token === state.tour.renderToken) {
            positionTourSpotlight(state.tour.target);
            positionTourCard(state.tour.target);
          }
        }, 120);
      }
    });
  }

  function positionTourSpotlight(target) {
    if (!target || !state.tour.active) {
      if (els.tourSpotlight) els.tourSpotlight.hidden = true;
      return;
    }
    const rect = target.getBoundingClientRect();
    if (!rect.width && !rect.height) {
      els.tourSpotlight.hidden = true;
      return;
    }
    const pad = 8;
    const left = Math.max(4, rect.left - pad);
    const top = Math.max(4, rect.top - pad);
    const right = Math.min(window.innerWidth - 4, rect.right + pad);
    const bottom = Math.min(window.innerHeight - 4, rect.bottom + pad);
    els.tourSpotlight.hidden = false;
    els.tourSpotlight.style.left = '0';
    els.tourSpotlight.style.top = '0';
    els.tourSpotlight.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    els.tourSpotlight.style.width = `${Math.max(0, right - left)}px`;
    els.tourSpotlight.style.height = `${Math.max(0, bottom - top)}px`;
  }

  function positionTourCard(target) {
    if (!target || !state.tour.active) {
      els.tourCard.style.top = '';
      els.tourCard.style.bottom = '';
      return;
    }
    const rect = target.getBoundingClientRect();
    const cardHeight = els.tourCard.offsetHeight;
    const gap = 16;
    const edge = window.innerWidth <= 700 ? 12 : 24;
    const spaceBelow = window.innerHeight - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    if (spaceBelow >= cardHeight + gap) {
      els.tourCard.style.top = '';
      els.tourCard.style.bottom = `${edge}px`;
    } else if (spaceAbove >= cardHeight + gap) {
      els.tourCard.style.bottom = 'auto';
      els.tourCard.style.top = `${Math.max(edge, rect.top - cardHeight - gap)}px`;
    } else {
      els.tourCard.style.top = '';
      els.tourCard.style.bottom = `${edge}px`;
    }
  }

  function onTourKeydown(event) {
    if (!state.tour.active) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeTour();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = Array.from(
      els.tourCard.querySelectorAll('button:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'),
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    } else if (!els.tourCard.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    }
  }

  function bindEvents() {
    document.querySelectorAll('button[data-skill-level]').forEach((button) => {
      button.addEventListener('click', () => completeSkill(button.dataset.skillLevel));
    });
    els.skillSkip.addEventListener('click', () => {
      if (state.skillDialogMode === 'replay') {
        state.skillDialogMode = 'onboarding';
        closeSkillDialog();
        openTour();
        return;
      }
      completeSkill('unknown');
    });
    els.skillDialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      if (state.skillDialogMode === 'replay') {
        state.skillDialogMode = 'onboarding';
        closeSkillDialog();
        return;
      }
      completeSkill('unknown');
    });
    els.skillDialog.addEventListener('close', () => {
      document.documentElement.classList.remove('dialog-open');
    });
    els.historyBtn.addEventListener('click', openHistory);
    els.closeHistory.addEventListener('click', closeHistory);
    els.closeHistoryBtn.addEventListener('click', closeHistory);
    els.clearHistory.addEventListener('click', clearHistory);
    els.historyDialog.addEventListener('close', () => {
      document.documentElement.classList.remove('dialog-open');
      els.historyBtn.focus();
    });
    els.tourBtn.addEventListener('click', openTourFromButton);
    els.tourSkip.addEventListener('click', closeTour);
    els.tourPrev.addEventListener('click', () => {
      if (!state.tour.active) return;
      if (state.tour.index > 0) {
        state.tour.index -= 1;
        renderTourStep();
      }
    });
    els.tourNext.addEventListener('click', () => {
      if (!state.tour.active) return;
      const steps = state.tour.steps || TOUR_STEPS;
      if (state.tour.index >= steps.length - 1) {
        closeTour();
      } else {
        state.tour.index += 1;
        renderTourStep();
      }
    });
    els.tourCatcher.addEventListener('click', () => {
      // Клик по затемнённой области не закрывает тур случайно.
    });
    document.addEventListener('keydown', onTourKeydown);
    window.addEventListener('resize', () => {
      if (state.tour.active) {
        positionTourSpotlight(state.tour.target);
        positionTourCard(state.tour.target);
      }
    });

    // Composer
    els.solveBtn.addEventListener('click', () => solve());
    els.problem.addEventListener('input', () => {
      updateCharCount();
      if (!els.errorBox.hidden) hideError();
    });
    els.problem.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        solve();
      }
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        if (els.dialog.open || state.tour.active || event.target.closest?.('dialog')) return;
        event.preventDefault();
        solve();
      }
    });

    document.querySelectorAll('[data-example]').forEach((button) => {
      button.addEventListener('click', () => fillExample(button.dataset.example));
    });

    els.keyStatus.addEventListener('click', openSettings);
    els.openSettings.addEventListener('click', openSettings);
    els.footerSettings.addEventListener('click', openSettings);
    els.setupSettingsBtn.addEventListener('click', openSettings);
    els.setupDemoBtn.addEventListener('click', handleDemo);
    els.footerDemo.addEventListener('click', handleDemo);
    els.demoNoteSettings.addEventListener('click', openSettings);
    els.cancelBtn.addEventListener('click', cancelSolve);
    els.copyBtn.addEventListener('click', copySolution);
    els.editCodeBtn.addEventListener('click', () => (state.editingCode ? finishCodeEdit() : startCodeEdit()));
    els.resetCodeBtn.addEventListener('click', resetCodeEdit);
    els.codeEditor.addEventListener('input', onCodeEditorInput);
    els.codeEditor.addEventListener('keydown', onCodeEditorKeydown);
    els.codeEditor.addEventListener('scroll', syncCodeEditorScroll, { passive: true });
    els.copyExplanationBtn.addEventListener('click', copyExplanation);
    els.downloadBtn.addEventListener('click', downloadSolution);
    els.printBtn.addEventListener('click', printReport);
    els.aboutBtn.addEventListener('click', openAbout);
    els.closeAbout.addEventListener('click', closeAbout);
    els.closeAboutBtn.addEventListener('click', closeAbout);
    els.aboutDialog.addEventListener('close', () => {
      document.documentElement.classList.remove('dialog-open');
      els.aboutBtn.focus();
    });
    els.checkBtn.addEventListener('click', handleCheckClick);
    els.compileBtn.addEventListener('click', runCompile);

    // Settings dialog
    els.closeSettings.addEventListener('click', closeSettings);
    els.cancelSettings.addEventListener('click', closeSettings);
    els.settingsForm.addEventListener('submit', (event) => {
      event.preventDefault();
      saveSettings();
    });
    els.dialog.addEventListener('click', (event) => {
      if (event.target === els.dialog) closeSettings();
    });
    els.dialog.addEventListener('close', () => {
      document.documentElement.classList.remove('dialog-open');
      state.draft = null;
      resetKeyVisibility();
    });
    els.providerSelect.addEventListener('change', () => {
      if (!state.draft) return;
      const provider = getProvider(els.providerSelect.value);
      if (!provider) return;
      state.draft.provider = provider.id;
      state.draft.model = provider.defaultModel;
      resetKeyVisibility();
      syncDialogFields();
    });
    els.apiKey.addEventListener('input', () => {
      if (!state.draft) return;
      const id = state.draft.provider;
      const value = els.apiKey.value.trim();
      if (value) state.draft.keys[id] = els.apiKey.value;
      else delete state.draft.keys[id];
      els.forgetKey.disabled = !value;
    });
    els.modelInput.addEventListener('input', () => {
      if (state.draft) state.draft.model = els.modelInput.value;
    });
    els.toggleKey.addEventListener('click', () => {
      const show = els.apiKey.type === 'password';
      els.apiKey.type = show ? 'text' : 'password';
      els.toggleKey.setAttribute('aria-pressed', String(show));
      els.toggleKey.setAttribute('aria-label', show ? 'Скрыть ключ' : 'Показать ключ');
    });
    document.querySelectorAll('[data-explanation-level]').forEach((button) => {
      button.addEventListener('click', () => {
        const level = button.dataset.explanationLevel;
        if (!['brief', 'detailed', 'lines'].includes(level)) return;
        state.settings.explanationLevel = level;
        persistSettings();
        updateExplanationButtons(level);
      });
    });
    document.querySelectorAll('[data-theme-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        if (!state.draft) return;
        state.draft.theme = button.dataset.themeChoice;
        state.draft.themeChosen = true;
        updateThemeButtons(state.draft.theme);
      });
    });
    document.querySelectorAll('[data-style-choice]').forEach((button) => {
      button.addEventListener('click', () => {
        if (!state.draft) return;
        state.draft.style = normalizeStyle(button.dataset.styleChoice);
        updateStyleButtons(state.draft.style);
        els.themeField.hidden = state.draft.style !== 'classic';
      });
    });
    els.forgetKey.addEventListener('click', () => {
      if (!state.draft) return;
      delete state.draft.keys[state.draft.provider];
      els.apiKey.value = '';
      els.forgetKey.disabled = true;
      showToast('Ключ будет удалён после сохранения');
    });
  }

  const EMBED_HISTORY = [
    {
      problem: TUTORIAL_DEMO.problem,
      code: TUTORIAL_DEMO.code,
      explanation: TUTORIAL_DEMO.explanation,
      provider: { id: 'demo', label: 'Демо-режим', short: 'Демо' },
      model: 'подготовленный пример',
      mode: 'demo',
      explanationLevel: 'detailed',
      createdAt: Date.now() - 12 * 60 * 1000,
    },
    {
      problem: 'Проверьте, является ли слово палиндромом.',
      code: '#include <iostream>\n#include <string>\n#include <algorithm>\n\nint main() {\n    std::string s;\n    if (std::cin >> s) {\n        std::string r = s;\n        std::reverse(r.begin(), r.end());\n        std::cout << (s == r ? "YES" : "NO") << \'\\n\';\n    }\n    return 0;\n}\n',
      explanation: 'Разворачиваем строку и сравниваем с исходной.',
      provider: { id: 'builtin', label: 'Встроенный доступ', short: 'Встроенный' },
      model: 'qwen2.5-coder:3b',
      mode: 'ai',
      explanationLevel: 'brief',
      createdAt: Date.now() - 2 * 60 * 60 * 1000,
    },
    {
      problem: 'Найдите наибольший общий делитель двух чисел.',
      code: '#include <iostream>\n\nint main() {\n    long long a, b;\n    if (std::cin >> a >> b) {\n        while (b != 0) {\n            long long t = a % b;\n            a = b;\n            b = t;\n        }\n        std::cout << a << "\\n";\n    }\n    return 0;\n}\n',
      explanation: 'Алгоритм Евклида: заменяем пару остатком, пока второе число не станет нулём.',
      provider: { id: 'builtin', label: 'Встроенный доступ', short: 'Встроенный' },
      model: 'qwen2.5-coder:3b',
      mode: 'ai',
      explanationLevel: 'detailed',
      createdAt: Date.now() - 4 * 60 * 60 * 1000,
    },
  ];

  function initEmbed(view) {
    document.documentElement.classList.add('embed-mode');
    document.documentElement.dataset.embedView = view;

    if (view === 'solution') {
      fillExample('sum');
      return;
    }
    if (view === 'settings' || view === 'local') {
      openSettings();
      if (view === 'local' && state.draft) {
        const builtin = getProvider('builtin');
        if (builtin) {
          state.draft.provider = 'builtin';
          state.draft.model = builtin.defaultModel;
          syncDialogFields();
        }
      }
      return;
    }
    if (view === 'history') {
      state.history = EMBED_HISTORY.map(normalizeHistoryItem).filter(Boolean);
      openHistory();
      return;
    }
    if (view === 'tutorial') {
      openTourFromButton();
      return;
    }
    if (['editor', 'check', 'export', 'result'].includes(view)) {
      ensureTourDemo();
      if (view === 'editor') startCodeEdit();
      if (view === 'check') handleCheckClick();
    }
  }

  async function init() {
    cacheElements();
    loadStoredSettings();
    loadHistory();
    loadOnboarding();
    applyOnboardingTone();
    applyStyle();
    const themeMedia = window.matchMedia('(prefers-color-scheme: dark)');
    themeMedia.addEventListener?.('change', () => {
      if (state.settings.style === 'classic' && state.settings.theme === 'system') applyTheme('system');
    });
    bindEvents();
    updateExplanationButtons();
    updateCharCount();
    await loadConfig();
    const embedView = new URLSearchParams(window.location.search).get('embed');
    if (embedView) {
      initEmbed(embedView);
      return;
    }
    maybeShowOnboarding();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
