#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js не найден. Установите Node.js 20 или новее: https://nodejs.org/"
  exit 1
fi

NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Нужен Node.js 20 или новее, сейчас $(node -v)."
  exit 1
fi

if [ ! -f .env ]; then
  echo "Подсказка: .env не найден — это нормально. Встроенная модель работает без ключа."
  echo "Если нужен серверный ключ: cp .env.example .env"
  echo
fi

if ! command -v ollama >/dev/null 2>&1; then
  echo "Подсказка: Ollama не найдена. Встроенный доступ будет недоступен."
  echo "Установите Ollama и выполните ./setup-model.sh"
  echo
fi

exec node server/index.mjs
