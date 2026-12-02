#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [ -z "${PORT:-}" ] && [ -f .env ]; then
  PORT="$(sed -nE 's/^[[:space:]]*PORT[[:space:]]*=[[:space:]]*([0-9]+).*/\1/p' .env | tail -n 1)"
fi
PORT="${PORT:-8787}"

IP="$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for (i=1; i<=NF; i++) if ($i=="src") { print $(i+1); exit }}')"
if [ -z "$IP" ]; then
  IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
fi
if [ -z "$IP" ]; then
  echo "Не удалось определить IPv4-адрес локальной сети."
  exit 1
fi

BASE="${IP%.*}"
SUBNET="${BASE}.0/24"

if ! command -v ufw >/dev/null 2>&1; then
  cat <<EOF
UFW не найден. Если у вас firewalld, откройте порт так:

  sudo firewall-cmd --permanent --add-port=${PORT}/tcp
  sudo firewall-cmd --reload

Адрес для телефона: http://${IP}:${PORT}
EOF
  exit 0
fi

echo "Открываю TCP-порт ${PORT} только для локальной сети ${SUBNET}."
echo "Для этого потребуется пароль администратора."
echo
sudo ufw allow from "${SUBNET}" to any port "${PORT}" proto tcp
echo
sudo ufw status | sed -n '1,20p'

echo
echo "Готово. С телефона откройте:  http://${IP}:${PORT}"
echo "Важно: именно http://, а не https://."
echo
echo "Если не открывается:"
echo "  1. Выключите Wi-Fi на ноутбуке, если он подключён к тому же роутеру по Ethernet."
echo "  2. Проверьте, что телефон в основной Wi-Fi-сети, а не в гостевой."
echo "  3. В настройках роутера отключите AP / Client Isolation."

SAME_SUBNET="$(ip -4 -o addr show scope global 2>/dev/null | awk -v base="${BASE}." '$4 ~ "^"base {print $2 "=" $4}')"
COUNT="$(printf '%s\n' "$SAME_SUBNET" | sed '/^$/d' | wc -l)"
if [ "$COUNT" -gt 1 ]; then
  echo
  echo "Внимание: в подсети ${BASE}.x несколько интерфейсов:"
  printf '  %s\n' "$SAME_SUBNET"
  echo "Для телефона лучше оставить только один — обычно Ethernet, а Wi-Fi выключить."
fi
