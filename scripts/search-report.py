"""Local SEO report. Run with output folder, optional --google and/or --yandex.
Place unmodified Wordstat xlsx or csv files in the folder. Use one folder per period.
Tokens are supplied via environment only. Never commit reports or tokens.
"""
import argparse
import csv
from datetime import date, timedelta
import json
import os
from pathlib import Path
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET
from zipfile import ZipFile


def fetch(url, auth, body=None):
    request = Request(url, json.dumps(body).encode() if body else None,
                      {"Authorization": auth, "Content-Type": "application/json"})
    with urlopen(request, timeout=45) as response:
        return json.load(response)


def google(start, end):
    site = quote("https://lewheel.ru/", safe="")
    url = f"https://www.googleapis.com/webmasters/v3/sites/{site}/searchAnalytics/query"
    offset = 0
    while True:
        data = fetch(url, "Bearer "+os.environ["GSC_ACCESS_TOKEN"],
                     dict(startDate=start, endDate=end, dimensions=["query", "page"],
                          rowLimit=25000, startRow=offset))
        rows = data.get("rows", [])
        for row in rows:
            yield (*row["keys"], row["impressions"], row["clicks"], row["position"])
        if len(rows) < 25000:
            return
        offset += len(rows)


def yandex(start, end):
    auth = "OAuth "+os.environ["YANDEX_WEBMASTER_TOKEN"]
    base = "https://api.webmaster.yandex.net/v4/user"
    user = fetch(base, auth)["user_id"]
    base += f"/{user}/hosts"
    host = next((h for h in fetch(base, auth)["hosts"]
                 if h["unicode_host_url"].rstrip("/") == "https://lewheel.ru" and h["verified"]), None)
    if not host:
        raise ValueError("Нет подтверждённого https://lewheel.ru/")
    url = base+"/"+quote(host["host_id"], safe=":")+"/search-queries/popular?"
    offset = 0
    while True:
        params = dict(order_by="TOTAL_SHOWS", date_from=start, date_to=end, limit=500, offset=offset,
                      query_indicator=["TOTAL_SHOWS", "TOTAL_CLICKS", "AVG_SHOW_POSITION"])
        data = fetch(url+urlencode(params, doseq=True), auth)
        rows = data["queries"]
        for row in rows:
            metrics = row["indicators"]
            yield (row["query_text"], "", metrics["TOTAL_SHOWS"], metrics.get("TOTAL_CLICKS"),
                   metrics.get("AVG_SHOW_POSITION"))
        offset += len(rows)
        if len(rows) < 500 or offset >= data.get("count", offset):
            return


def wordstat(path):
    if path.suffix == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as stream:
            reader = csv.reader(stream, delimiter=";")
            header = next(reader, [])
            if len(header) != 2 or header[1].strip() != "Число запросов":
                raise ValueError(f"Unexpected Wordstat columns in {path.name}")
            for row in reader:
                if row and row[0].strip():
                    yield row[0].strip(), int("".join(row[1].split()))
        return
    with ZipFile(path) as z:
        if sum(i.file_size for i in z.infolist()) > 32_000_000:
            raise ValueError("Слишком большой файл Вордстата")
        strings = ["".join(si.itertext()) for si in ET.fromstring(z.read("xl/sharedStrings.xml"))]
        sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
        for row in sheet.findall(".//{*}row")[1:]:
            a, b = row.findall("{*}c")
            yield strings[int(a.findtext("{*}v"))], int(b.findtext("{*}v"))


def safe(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'"+value
    return value


def report(dest, engines, end):
    dest.mkdir(parents=True, exist_ok=True)
    start = (end-timedelta(days=27)).isoformat()
    for engine in engines:
        results = list(engine(start, end.isoformat()))
        with (dest/f"{engine.__name__}-{end}.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream, delimiter=";")
            writer.writerow(["Запрос", "Страница", "Показы", "Клики", "CTR, %", "Позиция", "С", "По"])
            for query, page, shows, clicks, position in sorted(results, key=lambda r: -r[2]):
                ctr = round(100*clicks/shows, 3) if shows and clicks is not None else ""
                writer.writerow([safe(query), safe(page), shows, clicks, ctr, position, start, end])
    files = sorted(p for p in dest.glob("wordstat_*")
                   if p.suffix in {".csv", ".xlsx"} and p.name.startswith(("wordstat_top", "wordstat_similar")))
    if files:
        rows = [(path.name, phrase, count) for path in files for phrase, count in wordstat(path)]
        with (dest/"wordstat.csv").open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream, delimiter=";")
            writer.writerow(["Файл", "Тип", "Запрос", "Частотность"])
            for name, phrase, count in sorted(rows, key=lambda r: -r[2]):
                writer.writerow([name, "Похожие" if "similar" in name else "Популярные", safe(phrase), count])
        print(len(rows), len(set(row[1] for row in rows)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--end", type=date.fromisoformat, default=date.today()-timedelta(days=3))
    parser.add_argument("--google", action="store_true")
    parser.add_argument("--yandex", action="store_true")
    args = parser.parse_args()
    report(args.directory, ([google] if args.google else []) + ([yandex] if args.yandex else []), args.end)
