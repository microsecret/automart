<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Graph-first workflow

Before broad repository work, read `docs/PROJECT_GRAPH.md` and start from the
smallest relevant node. Use targeted `rg` queries only after selecting that
node. Update the graph whenever a source pipeline, API route, scheduled job or
major UI ownership boundary changes.

## Память проекта: проверка истории авто

- Начинай с узкого запроса Graphify с бюджетом 1000 по этому проекту и по `D:/Проекты/Проверка Авто`. Сверяй [карту направлений поиска](docs/VEHICLE_HISTORY_SOURCE_MAP.md), [источники отчёта](docs/VEHICLE_HISTORY_SOURCES.md) и старые `vehicle_checker.py`, `collection_graph.py`, `source_registry.py`, `source_catalog.py` и `bot/api`. Учитывай все российские ветки старого проекта, включая условные. США и зарубежные справочники не входят в российский отчёт.
- Для каждого источника сохраняй ключи поиска, выходные идентификаторы, покрытие, способ доступа, ссылку на первоисточник и результат последнего контроля. Отдельно отмечай работающий источник, пустую выдачу, неполную проверку, сетевую ошибку и доступ по договору. Проверяй все применимые подключённые источники, включая такси, торги, суды, страховые и регистрационные базы. Код региона на госномере не ограничивает поиск по другим региональным снимкам.
- Если ввели госномер, одновременно запусти все проверки, принимающие этот ключ. Полный VIN берётся из точной пары в одной записи. После однозначной находки продолжай запросы по VIN и исходному номеру. При поиске по VIN используй найденные датированные прежние номера для добора. К одному авто присоединяй факты по прежнему номеру только при совпадении полного VIN. Историческая пара имеет дату и источник. При конфликте VIN данные остаются раздельными. Маски и догадки VIN не заменяют.
- Все серверные обращения к внешним источникам проверки и загрузка внешних архивов проходят только через настроенный прокси. Используй HTTP CONNECT или SOCKS5 с учётом доступности конкретного источника и проверяй TLS. Если прокси нет или маршрут не ответил, покажи фактический статус. Публичные HTML-формы подходят, если автоматизация разрешена и ответ проверяем. Используй обычные сессионные cookies источника в рамках разрешённого сценария и документированный бесплатный API, когда он доступен. Платные или закрытые каналы требуют разрешённого доступа. Прохождение защит, использование чужих cookies и скрытых методов доступа не входят в сбор.
- По примеру Автокода сверяй регистрацию и смены собственников, ДТП и повреждения, страховые события, ОСАГО и каско, техосмотр, пробег, обслуживание, залоги, лизинг, такси, таможню, утильсбор, розыск, ограничения, объявления и фото. Собирай подтверждённые факты с датой и ссылкой в один отчёт. Различай полис, расчёт ремонта, судебное требование, присуждение и фактическую выплату. Считай только документированные периоды регистрации или подтверждённые смены собственника, без сопоставления ФИО. Для фото требуется подтверждённое происхождение и допустимость показа.
- Перед переносом источника подтверди его на положительном и отрицательном запросах, а для двусторонней связки проверь оба направления на одном авто. При отсутствии доступного позитивного контроля отметь это в карте. Сохраняй выводы и обновляй Graphify после изменений маршрутов.

## User preference: review, GitHub push, and production deployment

The user explicitly requires code review for every completed change before
push and deployment. Review the final scoped diff for correctness, security,
error states, data exposure and likely regressions; fix material findings and
run checks appropriate to the change. Report findings honestly and distinguish
self-review from an independent review. Do not claim a review tool was used if
it was unavailable.

After review and checks pass, commit the task changes, push them to GitHub,
deploy the pushed commit to production through the project's release workflow,
and verify the deployed revision and the affected behavior. Perform this
sequence for every completed update without waiting for a separate request.
Report the commit, deployment result, and any checks still pending.

## Рассылки LeWheel в Telegram

Для массовых рассылок через бота соблюдай общий предел в 5 сообщений за любую секунду. Выдерживай минимум 200 мс между началами отправок, учитывай неудачные попытки и соблюдай retry_after. Не запускай параллельные рассылки. Исключай заблокировавших бота и отписавшихся пользователей. Перед повторным запуском проверяй журнал, чтобы не дублировать рассылку.
