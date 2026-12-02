#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

NO_START=0
for arg in "$@"; do
  case "$arg" in
    --no-start) NO_START=1 ;;
    -h|--help)
      cat <<'EOT'
Установка C++ Solver на Linux.

  ./install.sh              проверить зависимости, установить их и запустить сервер
  ./install.sh --no-start   установить, но не запускать сервер

Скрипт использует sudo для пакетов и установки Ollama.
EOT
      exit 0
      ;;
    *)
      echo "Неизвестный аргумент: $arg" >&2
      exit 1
      ;;
  esac
done

if [ "$(id -u)" -eq 0 ]; then
  SUDO=()
else
  SUDO=(sudo)
fi

run_root() {
  if [ "${#SUDO[@]}" -gt 0 ]; then
    "${SUDO[@]}" "$@"
  else
    "$@"
  fi
}

PM="unknown"
if command -v pacman >/dev/null 2>&1; then
  PM="arch"
elif command -v apt-get >/dev/null 2>&1; then
  PM="debian"
elif command -v dnf >/dev/null 2>&1; then
  PM="fedora"
fi

node_major() {
  node -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo 0
}

ensure_node() {
  if command -v node >/dev/null 2>&1 && [ "$(node_major)" -ge 20 ]; then
    echo "Node.js: $(node -v)"
    return
  fi

  echo "Устанавливаю Node.js 20+…"
  case "$PM" in
    arch)
      run_root pacman -S --needed --noconfirm nodejs npm
      ;;
    debian)
      run_root apt-get update
      run_root apt-get install -y curl ca-certificates
      if [ "${#SUDO[@]}" -gt 0 ]; then
        curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
      else
        curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
      fi
      run_root apt-get install -y nodejs
      ;;
    fedora)
      run_root dnf install -y nodejs npm
      ;;
    *)
      echo "Не удалось определить пакетный менеджер." >&2
      echo "Установите Node.js 20+ вручную: https://nodejs.org/" >&2
      exit 1
      ;;
  esac

  if ! command -v node >/dev/null 2>&1 || [ "$(node_major)" -lt 20 ]; then
    echo "Node.js 20+ не установился. Установите вручную и повторите." >&2
    exit 1
  fi
  echo "Node.js: $(node -v)"
}

ensure_compiler() {
  if command -v g++ >/dev/null 2>&1 && command -v bwrap >/dev/null 2>&1; then
    echo "Проверка C++: g++ и bubblewrap найдены."
    return
  fi

  echo "Устанавливаю g++ и bubblewrap для проверки кода…"
  case "$PM" in
    arch) run_root pacman -S --needed --noconfirm gcc bubblewrap ;;
    debian) run_root apt-get install -y g++ bubblewrap ;;
    fedora) run_root dnf install -y gcc-c++ bubblewrap ;;
    *) echo "Установите g++ и bubblewrap вручную." ;;
  esac || true

  if command -v g++ >/dev/null 2>&1 && command -v bwrap >/dev/null 2>&1; then
    echo "Проверка C++ доступна."
  else
    echo "Внимание: g++/bubblewrap не установлены. Решение задач работает, проверка кода — нет." >&2
  fi
}

ensure_ollama() {
  if command -v ollama >/dev/null 2>&1; then
    echo "Ollama: $(ollama --version 2>/dev/null | head -1 || echo установлена)"
    return
  fi

  echo "Устанавливаю Ollama…"
  if ! command -v curl >/dev/null 2>&1; then
    case "$PM" in
      arch) run_root pacman -S --needed --noconfirm curl ;;
      debian) run_root apt-get update && run_root apt-get install -y curl ;;
      fedora) run_root dnf install -y curl ;;
      *) echo "Установите curl и Ollama вручную: https://ollama.com/download" >&2; exit 1 ;;
    esac
  fi

  curl -fsSL https://ollama.com/install.sh | sh

  if ! command -v ollama >/dev/null 2>&1; then
    echo "Ollama не установилась. Установите вручную: https://ollama.com/download" >&2
    exit 1
  fi
}

echo
echo "C++ Solver — установка"
echo "──────────────────────"
ensure_node
ensure_compiler
ensure_ollama

echo
echo "Проверяю и при необходимости скачиваю модель…"
./setup-model.sh

echo
echo "Установка завершена."
echo "Локальный адрес: http://localhost:8787"
if [ "$NO_START" -eq 1 ]; then
  echo "Запуск: ./start.sh"
  exit 0
fi

exec ./start.sh
