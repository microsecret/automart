"""Export vehicle identifiers and selected fields from public auction and dealer snapshots."""

import argparse
import json
import math
import re
import sqlite3
from contextlib import closing
from pathlib import Path
from urllib.parse import urlsplit


PUBLIC_LINKS = {
    "auction_house": ("auction-house.ru", r"/catalog/dvizhimoe/transport/[a-z-]+/[a-zA-Z0-9_-]+/?"),
    "sberbank_ast": ("utp.sberbank-ast.ru", r"/Catalog/NBT/GoodsView/(?:[a-zA-Z0-9_-]+/){3}[a-zA-Z0-9_-]+"),
    "torgi_gov": ("torgi.gov.ru", r"/new/public/lots/lot/\d{10,32}_\d{1,10}"),
    "alfaleasing": ("alfaleasing.ru", r"/rasprodazha-avto-s-probegom/[a-z-]+/"),
    "avilon": ("avilon.ru", r"/catalog/cars/used/[a-zA-Z0-9_-]+/?"),
    "rolf": ("www.rolf.ru", r"/cars/used/[a-zA-Z0-9_-]+/?"),
}
VIN = re.compile(r"(?=.*[A-Z])(?=.*\d)[A-HJ-NPR-Z0-9]{17}")
PLATE = re.compile(r"[АВЕКМНОРСТУХ]\d{3}[АВЕКМНОРСТУХ]{2}\d{2,3}")
PLATE_TRANSLATION = str.maketrans("ABEKMHOPCTYX", "АВЕКМНОРСТУХ")
PLATE_IN_TEXT = re.compile(r"(?<!\w)([АВЕКМНОРСТУХABEKMHOPCTYX]\s*\d{3}\s*"
                           r"[АВЕКМНОРСТУХABEKMHOPCTYX]\s*[АВЕКМНОРСТУХABEKMHOPCTYX]\s*[/–-]?\s*\d{2,3})(?!\w)", re.I)
VIN_IN_TEXT = re.compile(r"(?<!\w)([A-HJ-NPR-Z0-9]{17})(?!\w)", re.I)
PLATE_LABEL = re.compile(r"(?<!\w)(?:грз|гос\.?\s*номер|государственный\s+(?:регистрационный\s+)?(?:номер|знак))\s*[:№#-]{0,2}\s*$", re.I)
VIN_LABEL = re.compile(r"(?<!\w)(?:идентификационный\s+номер\s*)?(?:\(\s*(?:vin|вин)\s*\)|vin|вин)\s*[:№#-]?\s*$", re.I)
VEHICLE_LABEL = re.compile(r"[A-Za-zА-Яа-яЁё0-9][A-Za-zА-Яа-яЁё0-9 .()/-]{0,47}")


def public_url(source, value):
    if source not in PUBLIC_LINKS or not isinstance(value, str) or len(value) > 512:
        return None
    host, path = PUBLIC_LINKS[source]
    try:
        parsed = urlsplit(value)
    except ValueError:
        return None
    suffix = parsed.path + ("?" + parsed.query if parsed.query else "")
    if parsed.scheme == "https" and parsed.netloc == host and not parsed.fragment and re.fullmatch(path, suffix):
        return f"https://{host}{suffix}"
    return None


def normalize_plate(value):
    value = re.sub(r"\s+", "", (value or "").upper()).translate(PLATE_TRANSLATION)
    value = re.sub(r"([А-Я])[/–-](?=\d{2,3}$)", r"\1", value)
    return value if PLATE.fullmatch(value) else None


def normalize_vin(value):
    value = (value or "").strip().upper()
    return value if VIN.fullmatch(value) else None


def explicit_identifier(text, pattern, label, normalize):
    matches = [(normalize(m[1]), m.start()) for m in pattern.finditer(text)]
    candidates = {value for value, _ in matches if value}
    if len(candidates) == 1 and any(value in candidates and label.search(text[max(0, pos - 75):pos]) for value, pos in matches):
        return next(iter(candidates))
    return None


def pair_from_description(description, vin, plate):
    if not description or bool(vin) == bool(plate):
        return vin, plate
    text_vin = explicit_identifier(description, VIN_IN_TEXT, VIN_LABEL, normalize_vin)
    text_plate = explicit_identifier(description, PLATE_IN_TEXT, PLATE_LABEL, normalize_plate)
    if text_vin and text_plate and (vin == text_vin or plate == text_plate):
        return text_vin, text_plate
    return vin, plate


def amount(value, minimum, maximum):
    if isinstance(value, (int, float)) and math.isfinite(value) and minimum <= value <= maximum:
        return round(value)
    return None


def records(db_path, query):
    with closing(sqlite3.connect(db_path.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        for source, vin, plate, url, indexed, description, make, model, year, mileage, price in db.execute(query):
            url = public_url(source, url)
            if not url:
                continue
            vin, plate = pair_from_description(description, normalize_vin(vin), normalize_plate(plate))
            if (vin or plate) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", (indexed or "")[:10]):
                vehicle = {key: " ".join(value.split()) for key, value in {"make": make, "model": model}.items()
                           if isinstance(value, str) and VEHICLE_LABEL.fullmatch(" ".join(value.split()))}
                vehicle.update({key: value for key, value in {
                    "year": amount(year, 1900, 2099), "mileage": amount(mileage, 0, 9_999_999),
                    "price": amount(price, 1, 999_999_999),
                }.items() if value is not None})
                yield {"source": source, "vin": vin, "plate": plate, "url": url, "indexedOn": indexed[:10],
                       **({"vehicle": vehicle} if vehicle else {})}


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("data_dir", type=Path)
    args.add_argument("output", type=Path)
    paths = args.parse_args()
    rows = [
        *records(paths.data_dir / "lots.db", "SELECT source, vin, plate, url, updated_at, lot_name, NULL, NULL, NULL, NULL, price FROM lots ORDER BY updated_at DESC"),
        *records(paths.data_dir / "leasing.db", "SELECT source, vin, NULL, url, updated_at, NULL, brand, model, year, mileage, price FROM leasing_lots ORDER BY updated_at DESC"),
    ]
    with paths.output.open("x", encoding="utf-8") as output:
        json.dump(rows, output, ensure_ascii=False, separators=(",", ":"))
    print(f"Exported {len(rows)} public records from {len({row['source'] for row in rows})} sources")


if __name__ == "__main__":
    main()
