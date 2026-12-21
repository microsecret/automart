"""Prepare local Russian names from GeoNames RU + Russian alternate names.
Source https://download.geonames.org/export/dump/ (RU.zip, alternatenames/RU.zip).
GeoNames, CC BY 4.0 https://creativecommons.org/licenses/by/4.0/
"""
import argparse
import csv
from gzip import open as gzopen
from pathlib import Path
import re
from zipfile import ZipFile


def rows(path):
    with ZipFile(path) as archive, archive.open("RU.txt") as stream:
        for row in stream:
            yield row.decode().rstrip("\r\n").split("\t")


def prepare(folder):
    places = {}
    areas = {}
    for row in rows(folder / "points.zip"):
        if row[8] != "RU":
            continue
        if row[7] == "ADM1":
            areas[row[10]] = row[0]
        elif row[7] in {"PPL", "PPLA", "PPLA2", "PPLA3", "PPLA4", "PPLC"}:
            places[row[0]] = row[10]
    wanted = set(places).union(areas.values())
    names = {}
    for row in rows(folder / "names.zip"):
        if len(row) < 8 or row[1] not in wanted or row[2] != "ru" or row[6] or row[7]:
            continue
        name = " ".join(row[3].split())
        if not re.fullmatch(r"[А-Яа-яЁё0-9][А-Яа-яЁё0-9 .()’'-]{0,99}", name):
            continue
        score = (row[4] == "1", row[5] != "1", len(name))
        if row[1] not in names or names[row[1]][0] < score:
            names[row[1]] = score, name
    with gzopen(folder / "places.csv.gz", "wt", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, delimiter=";")
        writer.writerow(["GeoNames ID", "Название", "Регион"])
        for key, code in places.items():
            if key in names:
                region = names.get(areas.get(code), (None, ""))[1]
                writer.writerow([key, names[key][1], region])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    prepare(parser.parse_args().folder)
