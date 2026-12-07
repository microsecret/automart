#!/usr/bin/env bash
set -euo pipefail

# Рекламная рассылка карты АЗС по личным чатам бота.
#
# База — около двух с половиной тысяч человек, и одним запросом столько
# сообщений не отправить: Telegram ограничивает темп, а маршрут живёт
# минуты. Скрипт идёт пачками, пока маршрут не скажет, что получатели
# закончились. Каждый вызов — свой журнал в админке.
cd "$(dirname "$0")/.."
set -a
# The production .env is managed on the server and is never committed.
source ./.env
set +a

: "${PARSER_TOKEN:?PARSER_TOKEN must be configured on the server}"
BASE_URL="${AUTOMART_INTERNAL_URL:-http://127.0.0.1:4001}"
# Пачка в 900 человек при паузе около полусекунды между сообщениями —
# примерно десять минут, с запасом до таймаута маршрута. Медленный темп
# выбран намеренно: Telegram ограничивает ботов за частые рассылки, а
# жалобы получателей ускоряют блокировку.
BATCH="${BATCH:-900}"
START_SKIP="${START_SKIP:-0}"
MAX_ROUNDS="${MAX_ROUNDS:-8}"

# Продолжение прерванной волны: первые START_SKIP уже получили сообщение.
SKIP=$START_SKIP
ROUND=0
TOTAL=0
DELIVERED=0
BLOCKED=0
FAILED=0

echo "[$(date -Is)] Приглашение в карту АЗС: рассылка по ${BATCH} за вызов"

while (( ROUND < MAX_ROUNDS )); do
  ROUND=$((ROUND + 1))
  PAYLOAD="$(python3 - "$SKIP" "$BATCH" <<'PY'
import json, sys
print(json.dumps({"skip": int(sys.argv[1]), "limit": int(sys.argv[2])}))
PY
)"

  RESPONSE="$(curl --fail --silent --show-error --connect-timeout 10 --max-time 900 \
    -X POST -H "Authorization: Bearer ${PARSER_TOKEN}" -H "Content-Type: application/json" \
    --data "${PAYLOAD}" "${BASE_URL}/api/parser/fuel/referral")"

  read -r P_TOTAL P_DELIVERED P_BLOCKED P_FAILED P_DONE <<<"$(printf '%s' "${RESPONSE}" | python3 -c '
import json, sys
data = json.load(sys.stdin)
print(
    data.get("total", 0),
    data.get("delivered", 0),
    data.get("blocked", 0),
    data.get("failed", 0),
    1 if data.get("done") else 0,
)
')"

  TOTAL=$((TOTAL + P_TOTAL))
  DELIVERED=$((DELIVERED + P_DELIVERED))
  BLOCKED=$((BLOCKED + P_BLOCKED))
  FAILED=$((FAILED + P_FAILED))

  echo "[$(date -Is)] пачка ${ROUND}: обработано ${P_TOTAL}, доставлено ${P_DELIVERED}, заблокировали ${P_BLOCKED}, ошибок ${P_FAILED}"

  # Пустая пачка — получатели закончились.
  if (( P_TOTAL == 0 )); then break; fi
  if (( P_DONE == 1 )); then break; fi

  SKIP=$((SKIP + P_TOTAL))
done

echo "[$(date -Is)] Итог: доставлено ${DELIVERED} из ${TOTAL}, заблокировали ${BLOCKED}, ошибок ${FAILED}"

if (( FAILED > 0 )); then
  echo "[$(date -Is)] Часть сообщений не ушла — смотрите журнал в админке" >&2
  exit 1
fi
