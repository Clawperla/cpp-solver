#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

NO_START=0
ASSUME_YES=0
COMPONENTS=""
MODEL_NAME="${OLLAMA_MODEL:-qwen2.5-coder:3b}"

for arg in "$@"; do
  case "$arg" in
    --no-start) NO_START=1 ;;
    -y|--yes) ASSUME_YES=1 ;;
    --components=*) COMPONENTS="${arg#*=}" ;;
    -h|--help)
      cat <<'EOT'
Установка C++ Solver.

  ./install.sh                         интерактивно выбрать компоненты
  ./install.sh --yes                   установить всё без вопросов
  ./install.sh --no-start              установить без запуска сервера
  ./install.sh --components=node,ollama,model,compiler,start
  ./install.sh --components=model      только модель

Компоненты: node, ollama, model, compiler, start.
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

has_node() {
  command -v node >/dev/null 2>&1 && [ "$(node_major)" -ge 20 ]
}

has_ollama() {
  command -v ollama >/dev/null 2>&1
}

has_compiler() {
  command -v g++ >/dev/null 2>&1 && command -v bwrap >/dev/null 2>&1
}

has_model() {
  command -v ollama >/dev/null 2>&1 || return 1
  ollama list 2>/dev/null | awk '{print $1}' | grep -Fxq "$MODEL_NAME"
}

print_status() {
  echo "Текущее состояние:"
  if has_node; then
    echo "  Node.js:       $(node -v)"
  else
    echo "  Node.js:       нет или версия ниже 20"
  fi
  if has_ollama; then
    echo "  Ollama:        установлена"
  else
    echo "  Ollama:        нет"
  fi
  if has_model; then
    echo "  Модель:        $MODEL_NAME установлена"
  else
    echo "  Модель:        $MODEL_NAME нет"
  fi
  if has_compiler; then
    echo "  Проверка C++:  доступна"
  else
    echo "  Проверка C++:  нет (g++/bubblewrap)"
  fi
  echo
}

DO_NODE=1
DO_OLLAMA=1
DO_MODEL=1
DO_COMPILER=1
DO_START=1

set_all() {
  DO_NODE=1
  DO_OLLAMA=1
  DO_MODEL=1
  DO_COMPILER=1
  DO_START=1
}

set_none() {
  DO_NODE=0
  DO_OLLAMA=0
  DO_MODEL=0
  DO_COMPILER=0
  DO_START=0
}

apply_components() {
  local raw="$1"
  local token
  if [ -z "$raw" ] || [ "$raw" = "all" ]; then
    set_all
    return
  fi
  set_none
  IFS=',' read -ra parts <<< "$raw"
  for token in "${parts[@]}"; do
    case "$token" in
      node) DO_NODE=1 ;;
      ollama) DO_OLLAMA=1 ;;
      model) DO_MODEL=1 ;;
      compiler|compile|cpp) DO_COMPILER=1 ;;
      start) DO_START=1 ;;
      "") ;;
      *) echo "Неизвестный компонент: $token" >&2; exit 1 ;;
    esac
  done
}

choose_components() {
  if [ "$ASSUME_YES" -eq 1 ]; then
    set_all
    return
  fi
  if [ -n "$COMPONENTS" ]; then
    apply_components "$COMPONENTS"
    return
  fi
  if [ ! -t 0 ]; then
    echo "Неинтерактивный запуск: выбираю все компоненты."
    set_all
    return
  fi

  print_status
  cat <<EOT
Что установить? Введите номера через пробел, Enter — всё:
  1) Node.js 20+                  $(has_node && echo '[уже есть]' || echo '[нужно]')
  2) Ollama                       $(has_ollama && echo '[уже есть]' || echo '[нужно]')
  3) Модель $MODEL_NAME (2,1 ГБ)  $(has_model && echo '[уже есть]' || echo '[нужно]')
  4) Проверка C++ (g++ + bubblewrap) $(has_compiler && echo '[уже есть]' || echo '[опционально]')
  5) Запустить сервер после установки [да]
  q) Выйти

EOT

  local answer
  while true; do
    read -r -p "Номера: " answer
    if [ -z "$answer" ]; then
      set_all
      return
    fi
    if [ "$answer" = "q" ] || [ "$answer" = "Q" ] || [ "$answer" = "й" ]; then
      echo "Отменено."
      exit 0
    fi
    set_none
    local ok=1
    for token in $answer; do
      case "$token" in
        1) DO_NODE=1 ;;
        2) DO_OLLAMA=1 ;;
        3) DO_MODEL=1 ;;
        4) DO_COMPILER=1 ;;
        5) DO_START=1 ;;
        *) echo "Нет такого пункта: $token"; ok=0 ;;
      esac
    done
    [ "$ok" -eq 1 ] && return
  done
}

choose_components

if [ "$NO_START" -eq 1 ]; then
  DO_START=0
fi

# Модель не может быть установлена без Ollama.
if [ "$DO_MODEL" -eq 1 ] && ! has_ollama && [ "$DO_OLLAMA" -eq 0 ]; then
  echo "Модель требует Ollama — добавляю Ollama в установку."
  DO_OLLAMA=1
fi

install_node() {
  if has_node; then
    echo "Node.js уже установлен: $(node -v)"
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
      echo "Не удалось определить пакетный менеджер. Установите Node.js 20+ вручную: https://nodejs.org/" >&2
      return 1
      ;;
  esac

  if ! has_node; then
    echo "Node.js 20+ не установился. Установите вручную и повторите." >&2
    return 1
  fi
  echo "Node.js: $(node -v)"
}

install_compiler() {
  if has_compiler; then
    echo "Проверка C++ уже доступна."
    return
  fi

  echo "Устанавливаю g++ и bubblewrap…"
  case "$PM" in
    arch) run_root pacman -S --needed --noconfirm gcc bubblewrap ;;
    debian) run_root apt-get install -y g++ bubblewrap ;;
    fedora) run_root dnf install -y gcc-c++ bubblewrap ;;
    *) echo "Установите g++ и bubblewrap вручную." ;;
  esac || true

  if has_compiler; then
    echo "Проверка C++ доступна."
  else
    echo "Внимание: g++/bubblewrap не установлены. Решение задач работает, проверка кода — нет." >&2
  fi
}

install_ollama() {
  if has_ollama; then
    echo "Ollama уже установлена."
    return
  fi

  echo "Устанавливаю Ollama…"
  if ! command -v curl >/dev/null 2>&1; then
    case "$PM" in
      arch) run_root pacman -S --needed --noconfirm curl ;;
      debian) run_root apt-get update && run_root apt-get install -y curl ;;
      fedora) run_root dnf install -y curl ;;
      *) echo "Установите curl и Ollama вручную: https://ollama.com/download" >&2; return 1 ;;
    esac
  fi

  curl -fsSL https://ollama.com/install.sh | sh

  if ! has_ollama; then
    echo "Ollama не установилась. Установите вручную: https://ollama.com/download" >&2
    return 1
  fi
}

install_model() {
  if ! has_ollama; then
    echo "Для модели нужна Ollama. Установите её и повторите." >&2
    return 1
  fi
  echo "Проверяю модель $MODEL_NAME…"
  ./setup-model.sh
}

echo
echo "C++ Solver — установка"
echo "──────────────────────"

if [ "$DO_NODE" -eq 1 ]; then
  install_node || true
fi
if [ "$DO_COMPILER" -eq 1 ]; then
  install_compiler || true
fi
if [ "$DO_OLLAMA" -eq 1 ]; then
  install_ollama || true
fi
if [ "$DO_MODEL" -eq 1 ]; then
  install_model || true
fi

echo
if has_node; then
  echo "Node.js готов."
else
  echo "Node.js не установлен — сервер запустить нельзя."
fi
if [ "$DO_OLLAMA" -eq 1 ] && ! has_ollama; then
  echo "Ollama не установлена. Встроенный доступ будет недоступен."
fi
if [ "$DO_MODEL" -eq 1 ] && ! has_model; then
  echo "Модель не установлена. Встроенный доступ будет недоступен."
fi
if [ "$DO_MODEL" -eq 0 ]; then
  echo "Локальная модель не выбрана. Для облачного режима добавьте API-ключ в настройках или .env."
fi

if [ "$DO_START" -eq 0 ]; then
  echo "Запуск: ./start.sh"
  exit 0
fi

if ! has_node; then
  exit 1
fi

echo "Запускаю сервер: http://localhost:8787"
exec ./start.sh
