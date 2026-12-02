#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

# Порт берём из окружения, затем из .env, затем стандартный 8787.
if [ -z "${PORT:-}" ] && [ -f .env ]; then
  PORT="$(sed -nE 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*([0-9]+).*/\1/p' .env | tail -n 1)"
fi
PORT="${PORT:-8787}"
PROVIDER="${TUNNEL_PROVIDER:-pinggy}"

if command -v curl >/dev/null 2>&1; then
  if ! curl -fsS --max-time 3 "http://127.0.0.1:${PORT}/api/health" >/dev/null; then
    echo "Локальный сервер не отвечает на http://127.0.0.1:${PORT}"
    echo "Сначала запустите его в другом терминале:  ./start.sh"
    exit 1
  fi
fi

case "$PROVIDER" in
  pinggy)
    if ! command -v ssh >/dev/null 2>&1; then
      echo "Не найден ssh. Установите openssh-client и повторите."
      exit 1
    fi
    cat <<EOF
Pinggy: временный HTTPS-туннель без регистрации.
Он работает через SSH-порт 443 и обычно доступен там, где Cloudflare режут.

Сервер: http://127.0.0.1:${PORT}
Ссылка (обычно две — подойдёт любая) появится ниже.
Бесплатный туннель живёт 60 минут. Остановить: Ctrl+C.

EOF
    mkdir -p .tools
    exec ssh -F /dev/null -T \
      -o StrictHostKeyChecking=accept-new \
      -o UserKnownHostsFile="$PWD/.tools/known_hosts" \
      -o ExitOnForwardFailure=yes \
      -o ServerAliveInterval=30 \
      -o ServerAliveCountMax=3 \
      -p 443 -R0:localhost:"${PORT}" a.pinggy.io
    ;;

  cloudflare)
    if [ -x .tools/cloudflared ]; then
      TUNNEL_BIN=".tools/cloudflared"
    elif command -v cloudflared >/dev/null 2>&1; then
      TUNNEL_BIN="$(command -v cloudflared)"
    else
      cat <<'EOF'
cloudflared не найден. Установите его одним из способов:

  Arch Linux:     sudo pacman -S cloudflared
  Debian/Ubuntu:  https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
  macOS:          brew install cloudflared

Либо положите исполняемый файл сюда: .tools/cloudflared
EOF
      exit 1
    fi

    cat <<EOF
Cloudflare Quick Tunnel для http://127.0.0.1:${PORT}
В России сервис может быть недоступен — это резервный вариант.

Ссылка вида https://что-то.trycloudflare.com появится ниже.
Остановить: Ctrl+C.

EOF
    ARGS=(tunnel --url "http://127.0.0.1:${PORT}" --no-autoupdate)
    if [ -n "${TUNNEL_PROTOCOL:-}" ]; then
      ARGS+=(--protocol "${TUNNEL_PROTOCOL}")
    fi
    exec "$TUNNEL_BIN" "${ARGS[@]}"
    ;;

  *)
    echo "Неизвестный TUNNEL_PROVIDER='${PROVIDER}'."
    echo "Доступные варианты: pinggy (по умолчанию), cloudflare."
    echo "Пример: TUNNEL_PROVIDER=cloudflare ./tunnel.sh"
    exit 1
    ;;
esac
