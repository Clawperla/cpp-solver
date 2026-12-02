# Windows

Приложение работает на Windows нативно: Node.js, Ollama и браузер. Docker не требуется.

## Установка

1. Скачайте репозиторий: **Code → Download ZIP** на GitHub.
2. Распакуйте, например в `C:\cpp-solver`.
3. Запустите `install.cmd`.

`install.cmd` вызывает `install.ps1`, который показывает, что уже установлено, и предлагает выбрать компоненты:

- Node.js 20+;
- Ollama;
- модель `qwen2.5-coder:3b`;
- запуск сервера после установки.

При необходимости компоненты устанавливаются через `winget`. Проверка C++ на Windows не устанавливается: для неё нужен WSL2.

Могут понадобиться права администратора и доступ в интернет. Модель занимает около 2,1 ГБ.

Автоматическая установка без вопросов:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Yes
```

Только модель, без запуска сервера:

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Components model -NoStart
```

Если `winget` недоступен, установите вручную:

- [Node.js 20 LTS](https://nodejs.org/);
- [Ollama for Windows](https://ollama.com/download).

Затем в PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-model.ps1
.\start.cmd
```

## Запуск и остановка

```powershell
.\start.cmd
```

Сервер откроется на **http://localhost:8787**.

Остановка — `Ctrl+C`. Модель выгружается из памяти. Если Ollama была запущена сервером, её процесс также останавливается. Если Ollama работает как отдельная служба, сервер её не завершает, но выгружает модель.

Модель загружается при первой задаче. Первый ответ может занять 20–40 секунд.

## Доступ по сети

Разрешите порт (PowerShell от администратора):

```powershell
.\allow-lan.ps1
```

Скрипт создаёт правило брандмауэра для TCP 8787 в частной сети и показывает IP-адреса.

Временный туннель:

```powershell
.\tunnel.ps1
```

Ссылка Pinggy действует около 60 минут.

## Проверка C++

На Windows проверка C++ недоступна: `bubblewrap` является Linux-инструментом, а запускать произвольный `.exe` без песочницы небезопасно. Решение задач работает без проверки.

Для проверки кода используйте WSL2:

```powershell
wsl --install
```

В Ubuntu:

```bash
sudo apt update
sudo apt install g++ bubblewrap
```

Запустите проект внутри WSL. Браузер на Windows откроет `http://localhost:8787`.

Docker для этой задачи не требуется. Он добавляет Docker Desktop, WSL2 и необходимость настраивать `bubblewrap` внутри контейнера.

## Ограничения

- Windows-скрипты рассчитаны на PowerShell 5.1+ и Windows 10/11.
- Для автоматической установки нужен `winget` (App Installer).
- Проверка C++ доступна только в Linux/WSL2.
- Приложение не предназначено для публичного хостинга.

## Диагностика

| Симптом | Действие |
|---|---|
| `ollama` не найдена | Перезапустите PowerShell; проверьте `where.exe ollama` |
| PowerShell блокирует скрипт | Запускайте с `-ExecutionPolicy Bypass` |
| Модель не загружается | `ollama list`; повторите `.\setup-model.ps1` |
| Телефон не открывает сайт | `.\allow-lan.ps1` от администратора; одна сеть; без гостевого Wi-Fi |
| Порт 8787 занят | `$env:PORT=8788; .\start.cmd` |
