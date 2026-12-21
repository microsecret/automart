# Населённые пункты для исследования запросов

Источник [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Выгрузка от 21 декабря 2026 года. Отобраны записи населённых пунктов RU с русскими названиями, без исторических и разговорных вариантов. Файл содержит идентификатор, название и регион. Покрытие зависит от полноты источника.

Для обновления сохраните [точки](https://download.geonames.org/export/dump/RU.zip) как points.zip и [названия](https://download.geonames.org/export/dump/alternatenames/RU.zip) как names.zip в отдельной папке. Запустите `python scripts/seo-places.py ПАПКА` и скопируйте places.csv.gz в scripts.
