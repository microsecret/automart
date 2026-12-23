# Семантика LeWheel: локальный конвейер

`scripts/seo-semantics.py` — обработка всего кандидатного корпуса
(`LeWheel-SEO/matrix.zip`, `LeWheel-SEO/wordstat.csv`) без внешних API, LLM
и без загрузки матрицы в веб-приложение. Всё считается локально, стандартной
библиотекой Python; состояние хранится в дисковом SQLite.

## Команды

```bash
# 1. Контрольный пересчёт входов
python scripts/seo-semantics.py audit \
  --matrix  ../LeWheel-SEO/matrix.zip \
  --wordstat ../LeWheel-SEO/wordstat.csv \
  --out     ../LeWheel-SEO/work/audit

# 2. Полная обработка корпуса: решения, кластеры, страницы
python scripts/seo-semantics.py build \
  --matrix ../LeWheel-SEO/matrix.zip \
  --wordstat ../LeWheel-SEO/wordstat.csv \
  --sitemap ../artifacts/sitemap.xml \
  --inventory ../LeWheel-SEO/work/inventory.json \
  --parts-total 0 \
  --out ../LeWheel-SEO/work/2026-12-23

# 3. Проверка фраз в видимом тексте публичных URL
python scripts/seo-semantics.py verify \
  --index ../LeWheel-SEO/work/2026-12-23/seo.sqlite \
  --sitemap ../artifacts/sitemap.xml \
  --out ../LeWheel-SEO/work/2026-12-23 \
  --types fuel,cars_city --workers 6

# 4. Отчёт
python scripts/seo-semantics.py report \
  --index ../LeWheel-SEO/work/2026-12-23/seo.sqlite \
  --out ../LeWheel-SEO/work/2026-12-23
```

`sitemap.xml` — снимок `https://lewheel.ru/sitemap.xml`; он нужен только как
реестр существующих публичных адресов. `inventory.json` — выгрузка
`Vehicle(model, location)` из рабочей БД (без персональных данных), нужна для
решения «есть ли предложения модели в городе».

## Решения

| Код | Значение |
|---|---|
| `COVERED` | фраза подтверждена в видимом тексте страницы (ставит только `verify`) |
| `IMPROVE` | страница есть, фразу можно дать ей естественно (например, раздел «Цены на бензин — Казань») |
| `MATERIAL` | нужен материал редакции (вопросы о моделях) |
| `DEFER` | отложить до появления предложений (нет запчастей/авто в городе) |
| `CHECK` | требует проверки (релевантные фразы Вордстата вне матрицы) |
| `EXCLUDE` | исключено: не автомобильная тематика |

Одно решение на строгий ключ. Сумма решений равна числу уникальных ключей.
Повторный `build` идемпотентен: ключ — нормализованный запрос, `INSERT OR IGNORE`.

## Артефакты запуска (`--out`)

`seo.sqlite`, `candidates.csv.gz`, `duplicates.csv`, `rejected.csv`,
`clusters.csv`, `pages.csv`, `editorial-backlog.csv`, `manifest.json`,
`audit.json`, `verify.json`, `evidence.csv.gz`, `unverified.csv`, `report.md`.

## Изменения на сайте (этот релиз)

- `src/app/services/fuel-map/[city]/page.tsx` — раздел «Цены на бензин — {город}»
  на городской странице АЗС (запрос «цены на бензин <город>»).
- `src/app/category/cars/[city]/page.tsx` — разделы «Купить авто с пробегом — {город}»,
  «Доска объявлений авто — {город}», «Авторынок — {город}» на городской странице авто.

## Автоматическое обновление

Ежедневный таймер `lewheel-seo.timer` (05:35 UTC) обновляет `wordstat.csv` и
`plan.csv` в `/var/lib/lewheel-seo`. После обновления выгрузки достаточно
повторить `build` и `verify` с новой датой в `--out` — веб-приложение при
этом не перезапускается (индекс локальный). Новая дата запуска не смешивается
со старой. Если источник недоступен — остаётся прошлый снимок.

Откат: изменения сайта откатываются `git revert` коммита релиза и штатным
деплоем; локальный индекс — удалением папки запуска. Резервная копия SQLite
делается до деплоя и проверяется `PRAGMA integrity_check`.
