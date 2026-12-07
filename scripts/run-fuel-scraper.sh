#!/usr/bin/env bash
set -euo pipefail

# Один прогон сбора АЗС с внешних источников. Скрейпер обходит целевые
# регионы последовательно с паузой, чтобы не упереться в защиту источника.
cd "$(dirname "$0")/.."
set -a
# The production .env is managed on the server and is never committed.
source ./.env
set +a

: "${PARSER_TOKEN:?PARSER_TOKEN must be configured on the server}"
BASE_URL="${AUTOMART_INTERNAL_URL:-http://127.0.0.1:4001}"
# Приложение может перезапускаться ровно в момент cron. Повторы — только к
# loopback-API и не увеличивают частоту обращений к источникам.
CURL=(curl --fail --silent --show-error --connect-timeout 10 --max-time 300
  --retry 2 --retry-all-errors --retry-delay 5 --retry-max-time 30
  -H "Authorization: Bearer ${PARSER_TOKEN}" -H "Content-Type: application/json")

FAILED_STAGES=0

# Минута запуска фиксируется до первого прогона.
#
# Проверять `date +%M` после ГдеБЕНЗ нельзя: cron стартует в 00:00, обход
# городов занимает пару минут, и к моменту проверки на часах уже 00:02 —
# условие «минута 00» не выполнится никогда, а Т-Банк так и не запустится.
RUN_MINUTE="$(date +%M)"

run_source() {
  local label="$1"
  local payload="$2"
  echo "[$(date -Is)] ${label}"
  if ! "${CURL[@]}" -X POST "${BASE_URL}/api/parser/fuel/sync" --data "${payload}"; then
    echo
    echo "[$(date -Is)] ERROR: ${label} failed; continuing" >&2
    FAILED_STAGES=$((FAILED_STAGES + 1))
  fi
  echo
}

# ГдеБЕНЗ — цены и наличие по целевым городам и областям. Каждые 15 минут:
# это основной источник цен на карте.
run_source "Fuel: GdeBenz" '{"source":"GDEBENZ"}'

# Тяжёлые и редкие источники — раз в час.
#
# ГдеЗаправка: домен источника сломан на уровне делегирования, и запрос
# не разрешается вовсе. Скрейпер отвечает на это одной проверкой
# доступности, а не обходом тринадцати регионов, но гонять её каждые
# пятнадцать минут всё равно незачем — раз в час достаточно, чтобы
# заметить возвращение источника.
#
# Т-Банк: наличие по оплатам меняется не мгновенно, а обход городов
# занимает минуты. Чаще раза в час он не нужен, зато именно он даёт
# «есть / мало / нет» там, где водители ничего не отмечали.
#
# «Где бензин?»: краудсорсинговая карта с отметками наличия и цены по
# одной марке. Дополняет Т-Банк там, где оплат не было.
if [ "$RUN_MINUTE" = "00" ]; then
  run_source "Fuel: GdeZapravka" '{"source":"GDEZAPRAVKA"}'
  run_source "Fuel: T-Bank (наличие)" '{"source":"TBANK","regions":["moscow","ekaterinburg","ufa","kazan","naberezhnye-chelny","nizhnekamsk","ishimbay","sterlitamak"]}'
  run_source "Fuel: Gde benzin (наличие)" '{"source":"BENZINSTATUS","regions":["moscow","ekaterinburg","ufa","kazan","naberezhnye-chelny","nizhnekamsk","ishimbay","sterlitamak"]}'
fi

echo "[$(date -Is)] Fuel scraper completed"

if (( FAILED_STAGES > 0 )); then
  echo "[$(date -Is)] Fuel scraper completed with ${FAILED_STAGES} failed stage(s)" >&2
  exit 1
fi
