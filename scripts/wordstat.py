"""Run python scripts/wordstat.py DIRECTORY [--fetch N] [--region ID].
Plan is free. Fetch requires WORDSTAT_API_KEY and WORDSTAT_FOLDER_ID.
Use a new directory for each reporting period. Never publish raw queries.
"""
import argparse
import csv
import hashlib
import json
import os
import re
import time
from datetime import datetime, timezone
from itertools import zip_longest
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

LIB = Path(__file__).resolve().parents[1] / "src/lib"


def source(name):
    return (LIB / (name + ".ts")).read_text("utf-8")


def rotate(groups):
    for batch in zip_longest(*groups):
        yield from (item for item in batch if item is not None)


def plan():
    cities = re.findall(r'^\s*"([^"]+)": \{ latitude:', source("cities"), re.M)
    areas = re.findall(r'city: "([^"]+)"', source("fuel-target-regions"))
    regions = [a for a in areas if re.search("область|край|республика|округ", a, re.I)]
    regions += [name + " область" for name in (
        "Ленинградская Оренбургская Челябинская Самарская Саратовская Ульяновская Нижегородская "
        "Кировская Курганская Тюменская Новосибирская Омская Кемеровская Томская Иркутская "
        "Ростовская Волгоградская Астраханская Воронежская Белгородская Липецкая Рязанская "
        "Тульская Тамбовская Курская Пензенская Калужская Орловская Смоленская Брянская "
        "Тверская Ярославская Владимирская Костромская Ивановская Вологодская Новгородская "
        "Псковская Мурманская Архангельская Калининградская Амурская Сахалинская Магаданская"
    ).split()]
    regions += [name + " край" for name in (
        "Пермский Краснодарский Ставропольский Красноярский Алтайский Приморский "
        "Хабаровский Забайкальский Камчатский"
    ).split()]
    regions += ("Татарстан Башкирия Башкортостан Удмуртия Чувашия Мордовия Дагестан Карелия "
                "Коми Адыгея Ингушетия Чечня Кабардино-Балкария Карачаево-Черкесия "
                "Калмыкия Бурятия Якутия Тыва Хакасия ХМАО ЯНАО Чукотка").split()
    regions += ["Марий Эл", "Республика Алтай", "Северная Осетия", "Еврейская автономная область",
                "Ненецкий автономный округ"]
    towns = ["Чишмы", "Иглино", "Раевский", "Высокая Гора", "Богатые Сабы", "Кукмор", "Дюртюли"]
    towns += ["Красноусольский", "Месягутово", "Буздяк", "Толбазы", "Языково", "Кармаскалы",
              "Аскино", "Николо-Берёзовка", "Бураево", "Бакалы", "Актаныш", "Рыбная Слобода",
              "Пестрецы", "Балтаси", "Арск", "Камское Устье", "Сарманово", "Апастово"]
    parts = source("constants").split("export const PART_SUBCATEGORIES")[1].split("\n}")[0]
    units = re.findall(r'(\w+): \[([^\]]+)\]', parts)
    details = list(rotate([re.findall('"([^"]+)"', names) for key, names in units if key != "OTHER"]))
    brands = re.findall(r'name: "([^"]+)"[^{}]*?category: "cars"[^{}]*?models: \[([^\]]+)\]', source("catalog"))
    models = list(rotate([[brand.split(" (")[0]+" "+m for m in re.findall('"([^"]+)"', models)] for brand, models in brands]))
    if not all([cities, regions, details, models]):
        raise ValueError("Проверьте формат справочников")
    themes = [
        ("Доска", ["доска объявлений авто", "подать объявление о продаже авто", "продать машину", "объявления о продаже автомобилей"]),
        ("Местные запросы", [f"{term} в {where}" for where in
            ["уфе", "казани", "москве", "санкт-петербурге", "башкирии", "татарстане", "московской области", "ленинградской области"]
            for term in ["купить авто", "купить авто с пробегом", "купить бу авто", "продажа авто", "купить аккумулятор", "запчасти", "авто под заказ"]]),
        ("Авто", ["купить авто с пробегом", "купить бу авто", "купить новый автомобиль", "купить мотоцикл", "купить грузовик", "спецтехника", "купить лодку"]),
        ("Детали", ["подбор запчастей", "запчасти по вин", "подбор запчастей по vin", "автозапчасти", "аналоги по артикулу"] + ["купить "+d.lower() for d in details]),
        ("Импорт", ["авто под заказ", "авто из кореи под заказ", "авто из китая под заказ", "авто из японии под заказ", "растаможка авто", "доставка авто из кореи"]),
        ("Сервисы", ["проверить авто по госномеру", "проверка авто по vin", "цены на бензин", "карта азс", "очереди на заправках"]),
        ("Редакция", ["автоновости", "цены на автомобили", "как выбрать авто с пробегом", "как завести машину в мороз", "как выбрать аккумулятор"] + ["обзор "+m for m in models]),
        ("Модели", ["купить "+m for m in models]),
        ("Совместимость", ["запчасти "+m for m in models]),
    ]
    terms = ["купить авто", "автозапчасти", "авто под заказ", "доска объявлений авто", "цены на бензин", "проверка авто", "купить авто с пробегом", "подбор запчастей"]
    for label, places in [("Город", ["Уфа", "Казань"]+cities), ("Регион", regions), ("Населённый пункт", towns)]:
        places = list(dict.fromkeys(places))
        themes.append((label, [terms[(i+j) % len(terms)]+" "+place for j in range(len(terms)) for i, place in enumerate(places)]))
    seen = set()
    for item in rotate([[(label, q.lower()) for q in queries] for label, queries in themes]):
        if item[1] not in seen:
            seen.add(item[1])
            yield item


def collect(dest, limit, region):
    dest.mkdir(parents=True, exist_ok=True)
    pending = []
    with (dest / "plan.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(["Тема", "Гипотеза", "Регион API", "Вордстат без фильтра региона"])
        for label, phrase in plan():
            writer.writerow([label, phrase, region or "Все", "https://wordstat.yandex.ru/?"+urlencode({"pageType":"top-queries","query":phrase})])
            key = hashlib.sha256(json.dumps([phrase, region]).encode()).hexdigest()
            path = dest / (key+".json")
            if not path.exists():
                pending.append((path, phrase))
    print("В очереди", len(pending))
    for path, phrase in pending[:limit]:
        body = dict(phrase=phrase, numPhrases="2000", folderId=os.environ["WORDSTAT_FOLDER_ID"])
        if region:
            body["regions"] = [region]
        req = Request("https://searchapi.api.cloud.yandex.net/v2/wordstat/topRequests",
                      json.dumps(body).encode(), {"Content-Type": "application/json",
                      "Authorization": "Api-Key "+os.environ["WORDSTAT_API_KEY"]})
        with urlopen(req, timeout=40) as response:
            data = json.load(response)
        if "error" in data or not any(k in data for k in ("totalCount","results","associations")):
            raise ValueError("Unexpected Wordstat response")
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(dict(phrase=phrase, region=region, retrieved=datetime.now(timezone.utc).isoformat(), data=data), ensure_ascii=False), "utf-8")
        tmp.replace(path)
        time.sleep(1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--fetch", type=int, default=0)
    parser.add_argument("--region", default="")
    args = parser.parse_args()
    if args.fetch < 0 or (args.region and not args.region.isdecimal()):
        parser.error("Нужен неотрицательный лимит и числовой код региона")
    collect(args.directory, args.fetch, args.region)
