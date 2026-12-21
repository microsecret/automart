"""Build a compact offline keyword matrix. No external requests or publishing.
Run python scripts/search-matrix.py DIRECTORY. Optional wordstat.csv from search-report.py.
"""
import argparse
import csv
import io
from pathlib import Path
import re
import sqlite3
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

from wordstat import geo_terms, plan, source


def normalize(s):
    return " ".join(s.lower().replace("ё", "е").split())


def safe(s):
    return "'" + s if s.lstrip().startswith(("=", "+", "-", "@")) else s


def datasets():
    cities = re.findall(r'^\s*"([^"]+)": \{ latitude:', source("cities"), re.M)
    models = [re.sub(r" \([^()]+\)$", "", q.removeprefix("купить "))
              for label, q in plan() if label == "Модели"]
    if not cities or not models:
        raise ValueError("Пустой справочник")
    yield "01-cars", (("купить "+model+" "+city, city, model, "/category/cars")
                      for city in cities for model in models)
    yield "02-parts", (("запчасти "+model+" "+city, city, model, "/parts-finder")
                       for city in cities for model in models)
    terms = geo_terms()
    for_city = [(t, "/parts-finder") for t in terms[:terms.index("купить авто")] + terms[terms.index("авто из китая")+1:]]
    yield "03-components", ((term+" "+city, city, term, route)
                            for city in cities for term, route in for_city)
    yield "04-editorial", ((q+" "+model, "", model, "/news")
                           for model in models for q in [
                               "как выбрать", "сколько стоит", "как проверить при покупке",
                               "обзор", "комплектации", "что проверить перед покупкой",
                               "размер шин", "как подобрать запчасти на"])
    yield "05-local", ((q+" "+city, city, q, route) for city in cities
                        for q, route in [("авторынок", "/category/cars"), ("купить авто с пробегом", "/category/cars"),
                        ("доска объявлений авто", "/category/cars"), ("авто под заказ", "/auctions"),
                        ("купить трактор", "/category/special"), ("купить грузовик", "/category/trucks"),
                        ("купить экскаватор", "/category/special"), ("купить тягач", "/category/trucks"),
                        ("автозапчасти рядом", "/parts-finder"), ("цены на бензин", "/services/fuel-map") ])


def build(folder):
    folder.mkdir(exist_ok=True, parents=True)
    stats = {}
    if (folder / "wordstat.csv").exists():
        with (folder / "wordstat.csv").open(encoding="utf-8-sig") as stream:
            for row in csv.DictReader(stream, delimiter=";"):
                stats.setdefault(normalize(row["Запрос"]), set()).add(int(row["Частотность"]))
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        archive = Path(tmp) / "matrix.zip"
        db = sqlite3.connect(Path(tmp) / "seen.db")
        try:
            db.execute("create table seen (q text primary key) without rowid")
            with ZipFile(archive, "w", ZIP_DEFLATED, compresslevel=2) as z:
                z.writestr("README.txt", ("LeWheel. Кандидаты для исследования спроса. Раздел обозначает направление, наличие товаров не проверено. "
                           "Частотности указаны лишь для совпадений с файлами Вордстата, без сложения. "
                           "Нормализация учитывает регистр, пробелы и ё/е. Город в тексте не означает регион аудитории. "
                           "Пустое значение означает отсутствие замера, а не нулевой спрос.").encode("utf-8-sig"))
                for name, rows in datasets():
                    count = matched = 0
                    with z.open(name+".csv", "w") as raw, io.TextIOWrapper(raw, encoding="utf-8-sig", newline="") as stream:
                        writer = csv.writer(stream, delimiter=";")
                        writer.writerow(["Запрос", "Город", "Модель или тема", "Раздел", "Частотности Вордстата", "Статус"])
                        for phrase, city, subject, section in rows:
                            key = normalize(phrase)
                            if not db.execute("insert or ignore into seen values (?)", (key,)).rowcount:
                                continue
                            observed = stats.get(key)
                            writer.writerow([safe(phrase.lower()), safe(city), safe(subject), section,
                                             ", ".join(map(str, sorted(observed or []))),
                                             "Вордстат" if observed else "Гипотеза"])
                            count += 1
                            matched += int(bool(observed))
                    print(name, count, matched)
            print("Unique", db.execute("select count(*) from seen").fetchone()[0])
        finally:
            db.close()
        archive.replace(folder / "matrix.zip")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    build(parser.parse_args().directory)
