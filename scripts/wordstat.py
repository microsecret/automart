"""Generate Wordstat links offline. Run python scripts/wordstat.py DIRECTORY."""
import argparse
from collections import defaultdict
from datetime import date
import gzip
import csv
import re
from itertools import zip_longest
from pathlib import Path
from urllib.parse import urlencode

LIB = Path(__file__).resolve().parents[1] / "src/lib"


def source(name):
    return (LIB / (name + ".ts")).read_text("utf-8")


def rotate(groups):
    for batch in zip_longest(*groups):
        yield from (item for item in batch if item is not None)


def gazetteer():
    places = defaultdict(set)
    with gzip.open(LIB.parents[1] / "scripts/places.csv.gz", "rt", encoding="utf-8") as stream:
        reader = csv.reader(stream, delimiter=";")
        next(reader)
        for _, name, region in reader:
            places[name.lower()].add(region.lower())
    return sorted({(name+" "+area).strip() if len(areas)>1 else name
                   for name, areas in places.items() for area in areas})


def geo_terms():
    labels = source("constants").split("export const PART_TYPES =")[1].split("]")[0]
    groups = re.findall(r'value: "(\w+)", label: "([^"]+)"', labels)
    parts = source("constants").split("export const PART_SUBCATEGORIES")[1].split("\n}")[0]
    units = re.findall(r'(\w+): \[([^\]]+)\]', parts)
    patterns = ["запчасти", "автозапчасти", "купить запчасти", "запчасти б/у", "подбор запчастей по vin",
                "моторы", "купить мотор", "двс", "двигатель контрактный", "тормозная система", "тормозные колодки",
                "тормозные диски", "рулевая система", "рейка рулевая", "рулевой наконечник", "акб", "кпп",
                "передний бампер", "задний бампер", "масляный фильтр", "салонный фильтр", "зимние шины",
                "купить авто", "авто с пробегом", "купить машину", "продать автомобиль", "доска объявлений авто",
                "новые автомобили", "авто под заказ", "купить грузовик", "купить спецтехнику", "авторынок",
                "проверка авто", "автоновости", "авто из кореи", "авто из японии", "авто из китая"]
    patterns.extend(label.lower() + " авто" for key, label in groups if key != "OTHER")
    patterns.extend(d.lower() for key, names in units if key != "OTHER" for d in re.findall('"([^"]+)"', names))
    return list(dict.fromkeys(patterns))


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
    common = ("тормозные колодки|тормозные диски|фары|задний фонарь|амортизаторы|передний бампер|задний бампер|капот|зеркала|крыло переднее|лобовое стекло|салонный фильтр|размер шин|колёсные диски|коврики|подшипник ступицы|стойки стабилизатора|зимние шины|летние шины|щётки стеклоочистителя").split("|")
    questions = "сколько стоит|как выбрать|что проверить при покупке|цены на вторичном рынке|какой пробег у|новости|комплектации|сравнение поколений|размеры|цена с пробегом".split("|")
    local = "продать машину|подать объявление о продаже авто|купить мотоцикл|купить грузовик|купить спецтехнику|авто из кореи|авто из японии|авто из китая|купить аккумулятор|азс на карте|цена аи 92|цена аи 95|цена дизельного топлива".split("|")
    themes += [
        ("Деталь и модель", [part+" "+m for part in common for m in models]),
        ("Вопросы о модели", [q+" "+m for q in questions for m in models]),
        ("Детали по городам", [part+" "+city for part in common for city in cities]),
        ("Услуги и транспорт", [term+" "+city for term in local for city in cities]),
    ]
    terms = ["купить авто", "автозапчасти", "авто под заказ", "доска объявлений авто", "цены на бензин", "проверка авто", "купить авто с пробегом", "подбор запчастей"]
    for label, places in [("Город", ["Уфа", "Казань"]+cities), ("Регион", regions), ("Населённый пункт", towns)]:
        places = list(dict.fromkeys(places))
        themes.append((label, [terms[(i+j) % len(terms)]+" "+place for j in range(len(terms)) for i, place in enumerate(places)]))
    # Every cycle covers the core catalogue. Rotate a bounded additional batch daily.
    places = gazetteer()
    batch = 512
    start = (date.today().toordinal() % ((len(places)+batch-1)//batch))*batch
    locations = cities + towns + places[start:start+batch] + ["СПб", "Питер"]
    themes.append(("География каталога", [term+" "+place for term in geo_terms() for place in locations]))
    seen = set()
    for item in rotate([[(label, q.lower()) for q in queries] for label, queries in themes]):
        if item[1] not in seen:
            seen.add(item[1])
            yield item


def collect(dest):
    dest.mkdir(parents=True, exist_ok=True)
    with (dest / "plan.tmp").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(["Тема", "Гипотеза", "Вордстат без фильтра региона"])
        for label, phrase in plan():
            writer.writerow([label, phrase, "https://wordstat.yandex.ru/?"+urlencode({"pageType":"top-queries","query":phrase})])
    (dest / "plan.tmp").replace(dest / "plan.csv")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    collect(parser.parse_args().directory)
