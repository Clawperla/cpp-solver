#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Поддержать локальный .env с путём к хранилищу Ollama (например, вне home).
if [ -z "${OLLAMA_MODELS:-}" ] && [ -f .env ]; then
  ENV_OLLAMA_MODELS="$(sed -n 's/^OLLAMA_MODELS=//p' .env | tail -n 1)"
  if [ -n "$ENV_OLLAMA_MODELS" ]; then
    export OLLAMA_MODELS="$ENV_OLLAMA_MODELS"
  fi
fi

MODEL_NAME="${OLLAMA_MODEL:-qwen2.5-coder:3b}"
MODEL_FILE="${MODEL_FILE:-.tools/models/qwen2.5-coder-3b-instruct-q4_k_m.gguf}"
MODEL_URL="${MODEL_URL:-https://modelscope.cn/models/Qwen/Qwen2.5-Coder-3B-Instruct-GGUF/resolve/master/qwen2.5-coder-3b-instruct-q4_k_m.gguf}"
EXPECTED_SIZE="${EXPECTED_SIZE:-2104932800}"

if ! command -v ollama >/dev/null 2>&1; then
  echo "Ollama не найдена. Установите её: https://ollama.com/download"
  exit 1
fi

if ! curl -fsS --max-time 2 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  echo "Ollama не запущена, запускаю её в фоне…"
  mkdir -p .tools
  if command -v nohup >/dev/null 2>&1; then
    nohup ollama serve > .tools/ollama-setup.log 2>&1 &
  else
    ollama serve > .tools/ollama-setup.log 2>&1 &
  fi
  for _ in $(seq 1 40); do
    if curl -fsS --max-time 1 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
      break
    fi
    sleep 0.5
  done
  if ! curl -fsS --max-time 2 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
    echo "Ollama не запустилась. Лог: .tools/ollama-setup.log"
    echo "Запустите вручную: ollama serve"
    exit 1
  fi
fi

if ollama list 2>/dev/null | awk '{print $1}' | grep -Fxq "$MODEL_NAME"; then
  echo "Модель $MODEL_NAME уже установлена."
  ollama list | grep "$MODEL_NAME" || true
  exit 0
fi

mkdir -p "$(dirname "$MODEL_FILE")"

current_size=0
if [ -f "$MODEL_FILE" ]; then
  current_size="$(stat -c%s "$MODEL_FILE")"
fi

if [ "$current_size" -ne "$EXPECTED_SIZE" ]; then
  cat <<EOT
Скачиваю модель с ModelScope (это обход блокировки реестра Ollama):
  $MODEL_URL

Файл: $MODEL_FILE
Ожидаемый размер: $EXPECTED_SIZE байт.
Можно прервать и запустить скрипт снова — загрузка продолжится.
EOT
  curl -L -C - --retry 5 --retry-delay 5 --max-time 5400 -# \
    -o "$MODEL_FILE" "$MODEL_URL"
fi

actual_size="$(stat -c%s "$MODEL_FILE")"
if [ "$actual_size" -ne "$EXPECTED_SIZE" ]; then
  echo "Размер файла не совпал: $actual_size вместо $EXPECTED_SIZE."
  echo "Удалите $MODEL_FILE и запустите скрипт снова."
  exit 1
fi

MODEL_FILE_ABS="$(realpath "$MODEL_FILE")"
MODELFILE="$(mktemp)"
trap 'rm -f "$MODELFILE"' EXIT
cat > "$MODELFILE" <<EOT
FROM $MODEL_FILE_ABS

TEMPLATE """{{- range .Messages }}
<|im_start|>{{ .Role }}
{{ .Content }}<|im_end|>
{{ end }}<|im_start|>assistant
"""

PARAMETER num_ctx 8192
PARAMETER temperature 0.2
PARAMETER stop "<|im_end|>"
EOT

echo "Импортирую модель в Ollama…"
ollama create "$MODEL_NAME" -f "$MODELFILE"

echo
echo "Готово:"
ollama list | grep "$MODEL_NAME" || ollama list
echo
echo "Проверка:"
echo "  ollama run $MODEL_NAME \"Напиши на C++ сумму двух чисел\""
