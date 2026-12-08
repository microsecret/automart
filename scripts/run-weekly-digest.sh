#!/usr/bin/env bash
set -euo pipefail

# Cron запускает проверку каждую минуту. Раньше скрипт дополнительно
# пропускал шесть минут из семи, и волна в две с половиной тысячи человек
# растягивалась на сутки. Очередь и так ограничена: контакт получает не
# чаще раза в семь дней, а отправка держится на пяти сообщениях в секунду.
cd "$(dirname "$0")/.."
set -a
source ./.env
set +a

BASE_URL="${AUTOMART_INTERNAL_URL:-http://127.0.0.1:4001}"

echo "[$(date -Is)] Weekly digest"
curl --fail --silent --show-error --connect-timeout 10 --max-time 600 \
  -X POST \
  -H "x-telegram-bot-api-secret-token: ${TELEGRAM_WEBHOOK_SECRET}" \
  "${BASE_URL}/api/telegram/weekly-digest"
echo
